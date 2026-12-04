export function getClientIp(request, trustProxyHops = 1) {
    const remoteAddress = request.socket?.remoteAddress || "unknown";
    if (!trustProxyHops) return remoteAddress;

    const forwardedFor = request.headers["x-forwarded-for"];
    if (typeof forwardedFor !== "string" || !forwardedFor.trim()) return remoteAddress;

    const addresses = forwardedFor.split(",").map((address) => address.trim()).filter(Boolean);
    if (!addresses.length) return remoteAddress;
    return addresses[Math.max(0, addresses.length - trustProxyHops)];
}

export function createCorsHeaders(request, allowedOrigins) {
    const origin = request.headers.origin;
    if (typeof origin !== "string" || !origin) return {};
    if (!allowedOrigins.includes(origin) && !allowedOrigins.includes("*")) return {};

    return {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
        "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
        Vary: "Origin",
    };
}

export function createRateLimiter({ limit, windowMs, now = Date.now }) {
    const buckets = new Map();

    function prune(timestamp) {
        for (const [key, timestamps] of buckets) {
            const recent = timestamps.filter((entry) => timestamp - entry < windowMs);
            if (recent.length) buckets.set(key, recent);
            else buckets.delete(key);
        }
    }

    function check(key) {
        const timestamp = now();
        prune(timestamp);
        const recent = buckets.get(key) || [];
        if (recent.length >= limit) {
            const error = new Error("Too many requests.");
            error.status = 429;
            error.retryAfterSeconds = Math.max(
                1,
                Math.ceil((recent[0] + windowMs - timestamp) / 1000),
            );
            throw error;
        }
        recent.push(timestamp);
        buckets.set(key, recent);
    }

    return {
        check,
        prune: () => prune(now()),
        get size() {
            return buckets.size;
        },
    };
}
