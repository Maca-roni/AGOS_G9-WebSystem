import { createServer } from "node:http";
import { createHash, randomUUID } from "node:crypto";
import * as webPush from "web-push";
import { loadConfig } from "./config.js";
import { getChatReply } from "./chat.js";
import { listActiveFloodReports, readFloodReports, writeFloodReports } from "./floodReportsStore.js";
import { createCache } from "./cache.js";
import { createPushRateLimiter, createPushSendHandler, createPushSender } from "./push.js";
import { createSupabaseHeaders } from "./supabaseHeaders.js";
import { startFloodRasterScheduler } from "./floodRaster/scheduler.js";

const config = loadConfig();
const floodRasterScheduler = startFloodRasterScheduler(config);
const MAX_BODY_LENGTH = 100000;
const MAX_CHAT_MESSAGE_LENGTH = 500;
const MAX_HISTORY_MESSAGES = 8;
const MAX_HISTORY_MESSAGE_LENGTH = 1200;
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 20;
const rateLimitBuckets = new Map();
const adminAuthCache = createCache({ ttlMs: 60 * 1000, maxEntries: 500 });
const FLOOD_LEVELS = ["Evacuate", "Alert", "Monitor"];
const BATANGAS_BOUNDS = {
    minLat: 13.60,
    maxLat: 13.90,
    minLng: 120.90,
    maxLng: 121.20,
};
const MAX_TEXT_LENGTHS = {
    locationName: 160,
    note: 1000,
    source: 160,
};

// Keeps the last few turns so Agos can answer follow-up questions.
// History is untrusted client input: only user/assistant text is accepted,
// it is truncated, and it must start with a user message.
function sanitizeHistory(history) {
    if (!Array.isArray(history)) return [];

    const cleaned = history
        .filter((item) => item
            && ["user", "assistant"].includes(item.role)
            && typeof item.content === "string"
            && item.content.trim())
        .slice(-MAX_HISTORY_MESSAGES)
        .map((item) => ({
            role: item.role,
            content: item.content.trim().slice(0, MAX_HISTORY_MESSAGE_LENGTH),
        }));

    while (cleaned.length && cleaned[0].role !== "user") cleaned.shift();

    // Providers expect alternating roles, so merge consecutive same-role turns.
    return cleaned.reduce((merged, item) => {
        const last = merged.at(-1);
        if (last && last.role === item.role) {
            last.content = `${last.content}\n${item.content}`;
        } else {
            merged.push({ ...item });
        }
        return merged;
    }, []);
}

function sendJson(response, status, body) {
    response.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Access-Control-Allow-Origin": config.corsOrigin,
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
        "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
    });
    response.end(JSON.stringify(body));
}

async function serveFloodRaster(response, filename, contentType) {
    try {
        await floodRasterScheduler.ready;
        const raster = floodRasterScheduler.getLatestRaster();
        if (!raster) throw new Error("Estimated flood raster is not ready.");
        const contents = filename === "latest.json"
            ? Buffer.from(JSON.stringify(raster.manifest))
            : raster.png;
        response.writeHead(200, {
            "Content-Type": contentType,
            "Access-Control-Allow-Origin": config.corsOrigin,
            "Access-Control-Allow-Headers": "Content-Type, Authorization",
            "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
            "Cache-Control": "public, max-age=300",
        });
        response.end(contents);
    } catch (error) {
        if (error.code !== "ENOENT") console.error(`Unable to read flood raster ${filename}.`, error);
        response.writeHead(503, {
            "Content-Type": "application/json; charset=utf-8",
            "Access-Control-Allow-Origin": config.corsOrigin,
            "Access-Control-Allow-Headers": "Content-Type, Authorization",
            "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
            "Cache-Control": "no-store",
        });
        response.end(JSON.stringify({ error: "Estimated flood layer is unavailable." }));
    }
}

function getClientIp(request) {
    return (request.headers["x-forwarded-for"] || request.socket.remoteAddress || "unknown")
        .split(",")[0]
        .trim();
}

function enforceChatRateLimit(request) {
    const now = Date.now();
    const clientIp = getClientIp(request);
    for (const [ip, timestamps] of rateLimitBuckets) {
        const recent = timestamps.filter((timestamp) => now - timestamp < RATE_LIMIT_WINDOW_MS);
        if (recent.length) rateLimitBuckets.set(ip, recent);
        else rateLimitBuckets.delete(ip);
    }

    const recentRequests = rateLimitBuckets.get(clientIp) || [];

    if (recentRequests.length >= RATE_LIMIT_MAX_REQUESTS) {
        const error = new Error("Too many chat requests. Please try again in a minute.");
        error.status = 429;
        throw error;
    }

    recentRequests.push(now);
    rateLimitBuckets.set(clientIp, recentRequests);
}

async function readBody(request) {
    let body = "";
    for await (const chunk of request) {
        body += chunk;
        if (body.length > MAX_BODY_LENGTH) throw new Error("Request body is too large.");
    }
    return JSON.parse(body || "{}");
}

function getBearerToken(request) {
    const header = request.headers.authorization || "";
    return header.startsWith("Bearer ") ? header.slice(7).trim() : "";
}

async function requireAdmin(request) {
    const token = getBearerToken(request);
    if (!token) {
        const error = new Error("Authentication is required.");
        error.status = 401;
        throw error;
    }
    if (!config.supabaseUrl || !config.supabaseKey) {
        const error = new Error("Server authentication is not configured.");
        error.status = 503;
        throw error;
    }

    const tokenHash = createHash("sha256").update(token).digest("hex");
    const cachedUser = adminAuthCache.get(tokenHash);
    if (cachedUser) return cachedUser;

    const userResponse = await fetch(`${config.supabaseUrl}/auth/v1/user`, {
        headers: {
            apikey: config.supabaseKey,
            Authorization: `Bearer ${token}`,
        },
    });
    if (!userResponse.ok) {
        const error = new Error("The access token is invalid or expired.");
        error.status = 401;
        throw error;
    }
    const user = await userResponse.json();
    const profileResponse = await fetch(
        `${config.supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}&select=role&limit=1`,
        {
            headers: createSupabaseHeaders({
                serviceRoleKey: config.supabaseServiceRoleKey,
                apiKey: config.supabaseKey,
                userToken: token,
            }),
        },
    );
    if (!profileResponse.ok) {
        const error = new Error("Unable to verify administrator access.");
        error.status = 403;
        throw error;
    }
    const profiles = await profileResponse.json();
    if (String(profiles[0]?.role || "").toLowerCase() !== "admin") {
        const error = new Error("Administrator access is required.");
        error.status = 403;
        throw error;
    }

    adminAuthCache.set(tokenHash, user);
    return user;
}

function validateText(value, field, required = true) {
    if (typeof value !== "string") {
        if (!required && (value === undefined || value === null || value === "")) return "";
        throw new Error(`${field} is required.`);
    }
    const normalized = value.trim();
    if (required && !normalized) throw new Error(`${field} is required.`);
    if (normalized.length > MAX_TEXT_LENGTHS[field]) {
        throw new Error(`${field} must be ${MAX_TEXT_LENGTHS[field]} characters or fewer.`);
    }
    return normalized;
}

function validateFloodReport(body, user) {
    if (!body || typeof body !== "object") throw new Error("A flood report object is required.");
    const errors = {};
    if (!FLOOD_LEVELS.includes(body.level)) errors.level = "Level must be Evacuate, Alert, or Monitor.";

    const lat = Number(body.lat);
    const lng = Number(body.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)
        || lat < BATANGAS_BOUNDS.minLat || lat > BATANGAS_BOUNDS.maxLat
        || lng < BATANGAS_BOUNDS.minLng || lng > BATANGAS_BOUNDS.maxLng) {
        errors.location = "The location must be inside the Batangas City area.";
    }

    const radiusMeters = Number(body.radiusMeters);
    if (!Number.isInteger(radiusMeters) || radiusMeters < 50 || radiusMeters > 5000) {
        errors.radiusMeters = "Radius must be an integer from 50 to 5,000 meters.";
    }

    let depthCm;
    if (body.depthCm !== undefined && body.depthCm !== null && body.depthCm !== "") {
        depthCm = Number(body.depthCm);
        if (!Number.isFinite(depthCm) || depthCm < 0 || depthCm > 1000) {
            errors.depthCm = "Depth must be between 0 and 1,000 cm.";
        }
    }

    const expiresAt = new Date(body.expiresAt);
    if (!body.expiresAt || Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()) {
        errors.expiresAt = "Expiry must be a future date.";
    }
    if (expiresAt.getTime() > Date.now() + 24 * 60 * 60 * 1000) {
        errors.expiresAt = "Expiry cannot be more than 24 hours from now.";
    }

    for (const field of ["locationName", "source"]) {
        try {
            validateText(body[field], field);
        } catch (error) {
            errors[field] = error.message;
        }
    }
    try {
        validateText(body.note, "note", false);
    } catch (error) {
        errors.note = error.message;
    }
    if (Object.keys(errors).length > 0) {
        const error = new Error("Flood report validation failed.");
        error.status = 400;
        error.fields = errors;
        throw error;
    }

    return {
        id: randomUUID(),
        locationName: validateText(body.locationName, "locationName"),
        lat,
        lng,
        level: body.level,
        radiusMeters,
        ...(depthCm === undefined ? {} : { depthCm }),
        note: validateText(body.note, "note", false),
        source: validateText(body.source, "source"),
        enteredBy: user.email || user.id,
        createdAt: new Date().toISOString(),
        expiresAt: expiresAt.toISOString(),
        resolved: false,
    };
}

// Legacy local JSON API; the client accesses flood reports through Supabase directly.
async function handleFloodReportRequest(request, response, url) {
    if (request.method === "GET" && url.pathname === "/api/flood-reports") {
        sendJson(response, 200, { reports: await listActiveFloodReports() });
        return true;
    }
    if (!url.pathname.startsWith("/api/flood-reports")) return false;

    const match = url.pathname.match(/^\/api\/flood-reports(?:\/([^/]+))?(?:\/resolve)?$/);
    const id = match?.[1];
    const isResolve = url.pathname.endsWith("/resolve");
    const user = await requireAdmin(request);

    if (request.method === "POST" && url.pathname === "/api/flood-reports") {
        const report = validateFloodReport(await readBody(request), user);
        const reports = await readFloodReports();
        reports.push(report);
        await writeFloodReports(reports);
        sendJson(response, 201, report);
        return true;
    }

    if (!id) {
        sendJson(response, 404, { error: "Flood report not found." });
        return true;
    }

    const reports = await readFloodReports();
    const reportIndex = reports.findIndex((report) => report.id === id);
    if (reportIndex === -1) {
        sendJson(response, 404, { error: "Flood report not found." });
        return true;
    }

    if (request.method === "PATCH" && isResolve) {
        reports[reportIndex] = { ...reports[reportIndex], resolved: true };
        await writeFloodReports(reports);
        sendJson(response, 200, reports[reportIndex]);
        return true;
    }

    if (request.method === "DELETE" && !isResolve) {
        const [deleted] = reports.splice(reportIndex, 1);
        await writeFloodReports(reports);
        sendJson(response, 200, deleted);
        return true;
    }

    sendJson(response, 405, { error: "Method not allowed." });
    return true;
}

const handlePushSend = createPushSendHandler({
    requireAdmin,
    readBody,
    sendJson,
    rateLimit: createPushRateLimiter(),
    deliver: createPushSender({ config, webPush }),
});

const server = createServer(async (request, response) => {
    const startedAt = Date.now();
    let requestPath = "/";
    try {
        requestPath = new URL(request.url, `http://${request.headers.host || "localhost"}`).pathname;
    } catch {
        requestPath = String(request.url || "/").split("?", 1)[0];
    }

    response.on("finish", () => {
        const time = new Date().toLocaleTimeString("en-US", {
            hour: "numeric",
            minute: "2-digit",
            second: "2-digit",
        });
        const durationMs = Date.now() - startedAt;
        console.log(`${time} ${request.method} ${requestPath} ${response.statusCode} ${durationMs}ms`);
    });

    if (request.method === "OPTIONS") {
        sendJson(response, 204, {});
        return;
    }

    try {
        const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);
        if (request.method === "GET" && ["/health", "/healthz"].includes(url.pathname)) {
            sendJson(response, 200, { status: "ok" });
            return;
        }
        if (request.method === "GET" && url.pathname === "/api/flood-raster/latest.json") {
            await serveFloodRaster(response, "latest.json", "application/json; charset=utf-8");
            return;
        }
        if (request.method === "GET" && url.pathname === "/api/flood-raster/latest.png") {
            await serveFloodRaster(response, "latest.png", "image/png");
            return;
        }
        if (request.method === "POST" && url.pathname === "/api/push/send") {
            await handlePushSend(request, response);
            return;
        }
        if (await handleFloodReportRequest(request, response, url)) return;
        if (request.method !== "POST" || url.pathname !== "/api/chat") {
            sendJson(response, 404, { error: "Not found" });
            return;
        }
        enforceChatRateLimit(request);
        const body = await readBody(request);
        if (typeof body.message !== "string" || !body.message.trim()) {
            sendJson(response, 400, { error: "A message is required." });
            return;
        }
        const message = body.message.trim();
        if (message.length > MAX_CHAT_MESSAGE_LENGTH) {
            sendJson(response, 400, {
                error: `Message must be ${MAX_CHAT_MESSAGE_LENGTH} characters or fewer.`,
            });
            return;
        }
        const history = sanitizeHistory(body.history);
        const result = await getChatReply([...history, { role: "user", content: message }]);
        sendJson(response, 200, { reply: result.reply });
    } catch (error) {
        sendJson(response, error.status || 400, {
            error: error.message || "Invalid request.",
            ...(error.fields ? { fields: error.fields } : {}),
        });
    }
});

server.listen(config.port, () => {
    console.log(`AGOS chat server listening on http://localhost:${config.port}`);
});