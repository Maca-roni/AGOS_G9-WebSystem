import { createSupabaseHeaders } from "./supabaseHeaders.js";

const MAX_TITLE_LENGTH = 120;
const MAX_BODY_LENGTH = 2000;
const MAX_TARGETS = 100;
const PUSH_ENDPOINT_HOSTS = new Set([
    "fcm.googleapis.com",
    "updates.push.services.mozilla.com",
    "push.services.mozilla.com",
    "web.push.apple.com",
]);
const PUSH_ENDPOINT_HOST_SUFFIXES = [".notify.windows.com"];
const PAGE_SIZE = 1000;
const DELIVERY_BATCH_SIZE = 10;

function httpError(message, status = 400) {
    const error = new Error(message);
    error.status = status;
    return error;
}

function normalizeText(value, field, maxLength) {
    if (typeof value !== "string" || !value.trim()) {
        throw httpError(`${field} is required.`);
    }
    const normalized = value.trim();
    if (normalized.length > maxLength) {
        throw httpError(`${field} must be ${maxLength} characters or fewer.`);
    }
    return normalized;
}

function normalizeTargets(value, field) {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.length > MAX_TARGETS) {
        throw httpError(`target.${field} must be an array of up to ${MAX_TARGETS} names.`);
    }
    const names = value.map((name) => {
        if (typeof name !== "string" || !name.trim() || name.trim().length > 160) {
            throw httpError(`target.${field} contains an invalid location name.`);
        }
        return name.trim();
    });
    return [...new Set(names)];
}

function validateUrl(value) {
    const url = value === undefined ? "/announcements" : value;
    if (typeof url !== "string" || !url.startsWith("/") || url.startsWith("//") || url.includes("\\")) {
        throw httpError("url must be a same-site path.");
    }
    try {
        if (new URL(url, "https://agos.invalid").origin !== "https://agos.invalid") {
            throw httpError("url must be a same-site path.");
        }
    } catch {
        throw httpError("url must be a same-site path.");
    }
    return url;
}

export function validatePushPayload(body) {
    if (!body || typeof body !== "object" || Array.isArray(body)) {
        throw httpError("A push notification object is required.");
    }

    const title = normalizeText(body.title, "title", MAX_TITLE_LENGTH);
    const message = normalizeText(body.body, "body", MAX_BODY_LENGTH);
    const url = validateUrl(body.url);
    const severity = body.severity === undefined ? "info" : normalizeText(body.severity, "severity", 30);
    if (!["safe", "monitor", "affected", "evacuate", "low", "moderate", "high", "info"].includes(severity)) {
        throw httpError("severity is not supported.");
    }
    if (body.testOnly !== undefined && typeof body.testOnly !== "boolean") {
        throw httpError("testOnly must be a boolean.");
    }

    if (body.target !== undefined
        && (!body.target || typeof body.target !== "object" || Array.isArray(body.target))) {
        throw httpError("target must contain city and barangay name arrays.");
    }
    const target = body.target === undefined ? undefined : {
        cities: normalizeTargets(body.target.cities, "cities"),
        barangays: normalizeTargets(body.target.barangays, "barangays"),
    };

    return {
        title,
        body: message,
        url,
        severity,
        ...(target ? { target } : {}),
        ...(body.testOnly ? { testOnly: true } : {}),
    };
}

export function createPushRateLimiter({ limit = 5, windowMs = 60_000, now = Date.now } = {}) {
    const buckets = new Map();
    return (userId) => {
        const timestamp = now();
        for (const [id, timestamps] of buckets) {
            const recent = timestamps.filter((entry) => timestamp - entry < windowMs);
            if (recent.length) buckets.set(id, recent);
            else buckets.delete(id);
        }

        const recent = buckets.get(userId) || [];
        if (recent.length >= limit) {
            const error = httpError("Too many push notifications. Please try again in a minute.", 429);
            error.retryAfterSeconds = Math.max(1, Math.ceil((recent[0] + windowMs - timestamp) / 1000));
            throw error;
        }
        recent.push(timestamp);
        buckets.set(userId, recent);
    };
}

export function createPushSendHandler({ requireAdmin, readBody, sendJson, rateLimit, deliver }) {
    return async (request, response) => {
        try {
            const admin = await requireAdmin(request);
            rateLimit(admin.id);
            const payload = validatePushPayload(await readBody(request));
            const result = await deliver(payload, admin);
            sendJson(response, 200, result);
        } catch (error) {
            const status = error.status || 500;
            if (status >= 500) {
                console.error(`Request ${request.requestId || "unknown"} failed unexpectedly.`, error);
            }
            if (error.retryAfterSeconds) {
                response.setHeader?.("Retry-After", String(error.retryAfterSeconds));
            }
            const exposeMessage = status < 500 || status === 502 || status === 503;
            sendJson(response, status, {
                error: exposeMessage ? error.message : "An unexpected error occurred.",
            });
        }
    };
}

function postgrestQuoted(value) {
    return `"${String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function postgrestIn(values) {
    return `in.(${values.map(postgrestQuoted).join(",")})`;
}

function validPushSubscription(subscription) {
    if (typeof subscription?.endpoint !== "string" || typeof subscription?.p256dh !== "string" || typeof subscription?.auth !== "string") {
        return false;
    }
    try {
        const endpoint = new URL(subscription.endpoint);
        return endpoint.protocol === "https:"
            && !endpoint.username
            && !endpoint.password
            && !endpoint.port
            && (PUSH_ENDPOINT_HOSTS.has(endpoint.hostname)
                || PUSH_ENDPOINT_HOST_SUFFIXES.some((suffix) => endpoint.hostname.endsWith(suffix)));
    } catch {
        return false;
    }
}

export function getPushConfigStatus(config = {}) {
    const missing = [
        !config.supabaseUrl && "SUPABASE_URL",
        !config.supabaseServiceRoleKey && "SUPABASE_SERVICE_ROLE_KEY",
        !config.vapidPublicKey && "VAPID_PUBLIC_KEY",
        !config.vapidPrivateKey && "VAPID_PRIVATE_KEY",
        !config.vapidSubject && "VAPID_SUBJECT",
    ].filter(Boolean);

    return {
        configured: missing.length === 0,
        missing,
    };
}

export function createPushSender({ config, webPush, fetchImpl = fetch }) {
    async function fetchRows(table, filters = {}) {
        const rows = [];
        for (let offset = 0; ; offset += PAGE_SIZE) {
            const params = new URLSearchParams(filters);
            params.set("limit", String(PAGE_SIZE));
            params.set("offset", String(offset));
            let response;
            try {
                response = await fetchImpl(
                    `${config.supabaseUrl}/rest/v1/${table}?${params.toString()}`,
                    { headers: supabaseHeaders() },
                );
            } catch (cause) {
                console.error(`Supabase request for ${table} failed.`, cause);
                throw httpError("Unable to reach Supabase to read push data.", 502);
            }
            if (!response.ok) {
                console.error(`Supabase returned ${response.status} for ${table}.`);
                throw httpError(`Unable to read push data (Supabase ${response.status}).`, 502);
            }
            let page;
            try {
                page = await response.json();
            } catch (cause) {
                console.error(`Supabase returned invalid JSON for ${table}.`, cause);
                throw httpError("Unable to read push data (invalid Supabase response).", 502);
            }
            if (!Array.isArray(page)) throw httpError("Unable to read push data (invalid Supabase response).", 502);
            rows.push(...page);
            if (page.length < PAGE_SIZE) return rows;
        }
    }

    function supabaseHeaders() {
        return createSupabaseHeaders({
            serviceRoleKey: config.supabaseServiceRoleKey,
            apiKey: config.supabaseServiceRoleKey,
            includeContentType: true,
        });
    }

    async function removeSubscription(id) {
        const response = await fetchImpl(
            `${config.supabaseUrl}/rest/v1/push_subscriptions?id=eq.${encodeURIComponent(id)}`,
            { method: "DELETE", headers: supabaseHeaders() },
        );
        if (!response.ok) throw httpError("Unable to remove an expired push subscription.", 502);
    }

    async function getTargetUserIds(target) {
        const locationQueries = [];
        for (const [table, names] of [
            ["cities_municipalities", target.cities],
            ["barangays", target.barangays],
        ]) {
            if (!names.length) continue;
            const rows = await fetchRows(table, {
                select: "psgc_code",
                name: postgrestIn(names),
            });
            const codes = [...new Set(rows.map(({ psgc_code }) => psgc_code).filter(Boolean))];
            if (codes.length) {
                const field = table === "cities_municipalities" ? "city_id" : "barangay_id";
                locationQueries.push(`${field}.${postgrestIn(codes)}`);
            }
        }
        if (!locationQueries.length) return new Set();

        const profiles = await fetchRows("profiles", {
            select: "id",
            or: `(${locationQueries.join(",")})`,
        });
        return new Set(profiles.map(({ id }) => id));
    }

    return async (payload, admin) => {
        const pushStatus = getPushConfigStatus(config);
        if (!pushStatus.configured) {
            throw httpError(
                `Push notifications are not configured on the server (missing: ${pushStatus.missing.join(", ")}).`,
                503,
            );
        }

        try {
            webPush.setVapidDetails(
                config.vapidSubject,
                config.vapidPublicKey,
                config.vapidPrivateKey,
            );
        } catch {
            throw httpError(
                "Invalid VAPID configuration (check VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, and VAPID_SUBJECT).",
                503,
            );
        }

        const rows = await fetchRows("push_subscriptions", {
            select: "id,user_id,endpoint,p256dh,auth",
        });
        let subscriptions = rows;
        if (payload.testOnly) {
            subscriptions = rows.filter(({ user_id }) => user_id === admin.id);
        } else if (payload.target) {
            const targetUserIds = await getTargetUserIds(payload.target);
            subscriptions = rows.filter(({ user_id }) => user_id && targetUserIds.has(user_id));
        }

        const notification = JSON.stringify({
            title: payload.title,
            body: payload.body,
            icon: "/agos-push-icon.png",
            tag: `agos-${payload.severity}`,
            data: { url: payload.url },
        });
        let sent = 0;
        let failed = 0;
        let removed = 0;

        for (let offset = 0; offset < subscriptions.length; offset += DELIVERY_BATCH_SIZE) {
            const batch = subscriptions.slice(offset, offset + DELIVERY_BATCH_SIZE);
            const outcomes = await Promise.all(batch.map(async (subscription) => {
                if (!validPushSubscription(subscription)) {
                    if (!subscription.id) return { failed: 1, removed: 0 };
                    try {
                        await removeSubscription(subscription.id);
                        return { failed: 1, removed: 1 };
                    } catch {
                        return { failed: 1, removed: 0 };
                    }
                }

                try {
                    await webPush.sendNotification({
                        endpoint: subscription.endpoint,
                        keys: { p256dh: subscription.p256dh, auth: subscription.auth },
                    }, notification);
                    return { sent: 1, failed: 0, removed: 0 };
                } catch (error) {
                    if (error.statusCode === 404 || error.statusCode === 410) {
                        try {
                            await removeSubscription(subscription.id);
                            return { sent: 0, failed: 0, removed: 1 };
                        } catch {
                            return { sent: 0, failed: 1, removed: 0 };
                        }
                    }
                    return { sent: 0, failed: 1, removed: 0 };
                }
            }));

            for (const outcome of outcomes) {
                sent += outcome.sent || 0;
                failed += outcome.failed || 0;
                removed += outcome.removed || 0;
            }
        }

        return { sent, failed, removed };
    };
}
