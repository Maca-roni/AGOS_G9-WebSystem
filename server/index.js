import { createServer } from "node:http";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import * as webPush from "web-push";
import { loadConfig } from "./config.js";
import { getChatReply } from "./chat.js";
import {
    listActiveFloodReports,
    readFloodReports,
    validateFloodReportInput,
    writeFloodReports,
} from "./floodReportsStore.js";
import { createCache } from "./cache.js";
import {
    createPushRateLimiter,
    createPushSendHandler,
    createPushSender,
    getPushConfigStatus,
} from "./push.js";
import { createSupabaseHeaders } from "./supabaseHeaders.js";
import { createWeatherCache } from "./weather.js";
import { startFloodRasterScheduler } from "./floodRaster/scheduler.js";
import { createCorsHeaders, createRateLimiter, getClientIp } from "./httpSecurity.js";

const config = loadConfig();
const SERVER_VERSION = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")).version || "1.0.0";
const HEALTH_INFO = {
    status: "ok",
    version: SERVER_VERSION,
    commit: process.env.RENDER_GIT_COMMIT || null,
    build: "weather-fallback-v1",
    push: getPushConfigStatus(config),
};
const weatherCache = createWeatherCache({
    contactEmail: config.weatherContactEmail,
    userAgent: config.weatherUserAgent,
});
const floodRasterScheduler = startFloodRasterScheduler(config, { weatherCache });
const MAX_BODY_LENGTH = 100000;
const MAX_CHAT_MESSAGE_LENGTH = 500;
const MAX_HISTORY_MESSAGES = 8;
const MAX_HISTORY_MESSAGE_LENGTH = 1200;
const apiRateLimiter = createRateLimiter({
    limit: config.apiRateLimit,
    windowMs: config.rateLimitWindowMs,
});
const chatRateLimiter = createRateLimiter({
    limit: config.chatRateLimit,
    windowMs: config.rateLimitWindowMs,
});
const chatDailyRateLimiter = createRateLimiter({
    limit: config.chatDailyRateLimit,
    windowMs: 24 * 60 * 60 * 1000,
});
const adminAuthCache = createCache({ ttlMs: 60 * 1000, maxEntries: 500 });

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

function sendJson(response, status, body, cacheControl = "no-store", extraHeaders = {}) {
    response.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": cacheControl,
        ...extraHeaders,
    });
    response.end(JSON.stringify(body));
}

async function serveWeather(response, kind, requestId) {
    try {
        const { data, stale, source } = await weatherCache.get(kind);
        sendJson(
            response,
            200,
            { ...data, stale, source },
            "public, max-age=300",
            { "X-Weather-Source": source },
        );
    } catch (error) {
        console.error(`Request ${requestId} could not load ${kind} weather.`, error);
        sendJson(response, 503, { error: "Weather data is temporarily unavailable." });
    }
}

async function serveFloodRaster(response, filename, contentType, requestId) {
    try {
        await floodRasterScheduler.ready;
        const raster = floodRasterScheduler.getLatestRaster();
        if (!raster) throw new Error("Estimated flood raster is not ready.");
        const contents = filename === "latest.json"
            ? Buffer.from(JSON.stringify(raster.manifest))
            : raster.png;
        response.writeHead(200, {
            "Content-Type": contentType,
            "Cache-Control": "public, max-age=300",
        });
        response.end(contents);
    } catch (error) {
        if (error.code !== "ENOENT") {
            console.error(`Request ${requestId} could not read flood raster ${filename}.`, error);
        }
        response.writeHead(503, {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store",
        });
        response.end(JSON.stringify({ error: "Estimated flood layer is unavailable." }));
    }
}

async function readBody(request) {
    const chunks = [];
    let length = 0;
    for await (const chunk of request) {
        length += chunk.length;
        if (length > MAX_BODY_LENGTH) {
            const error = new Error("Request body is too large.");
            error.status = 413;
            request.destroy();
            throw error;
        }
        chunks.push(chunk);
    }
    try {
        return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    } catch {
        const error = new Error("Invalid JSON request body.");
        error.status = 400;
        throw error;
    }
}

function requireJsonContentType(request) {
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers["content-type"] || "")) {
        const error = new Error("Content-Type must be application/json.");
        error.status = 415;
        throw error;
    }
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
    const missingAuth = [
        !config.supabaseUrl && "SUPABASE_URL",
        !config.supabaseKey && "SUPABASE_PUBLISHABLE_KEY",
    ].filter(Boolean);
    if (missingAuth.length) {
        const error = new Error(
            `Server authentication is not configured (missing: ${missingAuth.join(", ")}).`,
        );
        error.status = 503;
        throw error;
    }

    const tokenHash = createHash("sha256").update(token).digest("hex");
    const cachedUser = adminAuthCache.get(tokenHash);
    if (cachedUser) return cachedUser;

    let userResponse;
    try {
        userResponse = await fetch(`${config.supabaseUrl}/auth/v1/user`, {
            headers: {
                apikey: config.supabaseKey,
                Authorization: `Bearer ${token}`,
            },
        });
    } catch (cause) {
        console.error("Supabase auth request failed. Check SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY.", cause);
        const error = new Error("Unable to reach Supabase to verify the session (check SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY).");
        error.status = 502;
        throw error;
    }
    if (userResponse.status >= 500) {
        const error = new Error(`Unable to verify session (Supabase ${userResponse.status}).`);
        error.status = 502;
        throw error;
    }
    if (!userResponse.ok) {
        const error = new Error("The access token is invalid or expired.");
        error.status = 401;
        throw error;
    }
    let user;
    try {
        user = await userResponse.json();
    } catch (cause) {
        console.error("Supabase auth returned invalid JSON.", cause);
        const error = new Error("Unable to verify session (invalid Supabase response).");
        error.status = 502;
        throw error;
    }
    let profileResponse;
    try {
        profileResponse = await fetch(
            `${config.supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}&select=role&limit=1`,
            {
                headers: createSupabaseHeaders({
                    serviceRoleKey: config.supabaseServiceRoleKey,
                    apiKey: config.supabaseKey,
                    userToken: token,
                }),
            },
        );
    } catch (cause) {
        console.error("Supabase profile request failed. Check SUPABASE_SERVICE_ROLE_KEY for stray quotes or line breaks.", cause);
        const error = new Error("Unable to verify administrator access (check SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY).");
        error.status = 502;
        throw error;
    }
    if (profileResponse.status >= 500 || profileResponse.status === 401) {
        const error = new Error(`Unable to verify administrator access (Supabase ${profileResponse.status}).`);
        error.status = 502;
        throw error;
    }
    if (!profileResponse.ok) {
        const error = new Error("Unable to verify administrator access.");
        error.status = 403;
        throw error;
    }
    let profiles;
    try {
        profiles = await profileResponse.json();
    } catch (cause) {
        console.error("Supabase profile lookup returned invalid JSON.", cause);
        const error = new Error("Unable to verify administrator access (invalid Supabase response).");
        error.status = 502;
        throw error;
    }
    if (String(profiles[0]?.role || "").toLowerCase() !== "admin") {
        const error = new Error("Administrator access is required.");
        error.status = 403;
        throw error;
    }

    adminAuthCache.set(tokenHash, user);
    return user;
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
        const report = validateFloodReportInput(await readBody(request), user);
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
    const requestId = randomUUID();
    request.requestId = requestId;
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
        console.log(`${time} ${requestId} ${request.method} ${requestPath} ${response.statusCode} ${durationMs}ms`);
    });

    response.setHeader("X-Request-Id", requestId);
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("Cross-Origin-Resource-Policy", "same-site");
    if (request.headers.origin) response.setHeader("Vary", "Origin");
    for (const [name, value] of Object.entries(createCorsHeaders(request, config.corsOrigins))) {
        response.setHeader(name, value);
    }

    try {
        const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);
        const clientIp = getClientIp(request, config.trustProxyHops);

        if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
            apiRateLimiter.check(clientIp);
        }
        if (request.method === "OPTIONS") {
            sendJson(response, 204, {});
            return;
        }
        if (["POST", "PATCH"].includes(request.method)) {
            requireJsonContentType(request);
        }
        if (request.method === "GET" && ["/health", "/healthz"].includes(url.pathname)) {
            sendJson(response, 200, HEALTH_INFO);
            return;
        }
        if (request.method === "GET" && url.pathname === "/api/flood-raster/latest.json") {
            await serveFloodRaster(response, "latest.json", "application/json; charset=utf-8", requestId);
            return;
        }
        if (request.method === "GET" && url.pathname === "/api/flood-raster/latest.png") {
            await serveFloodRaster(response, "latest.png", "image/png", requestId);
            return;
        }
        if (request.method === "GET" && url.pathname === "/api/weather/current") {
            await serveWeather(response, "current", requestId);
            return;
        }
        if (request.method === "GET" && url.pathname === "/api/weather/hourly") {
            await serveWeather(response, "hourly", requestId);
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
        chatRateLimiter.check(clientIp);
        chatDailyRateLimiter.check(clientIp);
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
        if (response.destroyed || response.headersSent) return;
        const status = error.status || (error instanceof SyntaxError ? 400 : 500);
        if (status >= 500) {
            console.error(`Request ${requestId} failed unexpectedly.`, error);
        }
        if (error.retryAfterSeconds) {
            response.setHeader("Retry-After", String(error.retryAfterSeconds));
        }
        const exposeMessage = status < 500 || status === 502 || status === 503;
        sendJson(response, status, {
            error: exposeMessage ? error.message : "An unexpected error occurred.",
            ...(error.fields ? { fields: error.fields } : {}),
        });
    }
});

server.headersTimeout = 10_000;
server.requestTimeout = 30_000;
server.keepAliveTimeout = 5_000;

server.listen(config.port, () => {
    console.log(`AGOS chat server listening on http://localhost:${config.port}`);
});