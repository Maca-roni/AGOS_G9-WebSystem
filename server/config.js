const PROVIDERS = ["gemini", "groq", "openrouter"];

function positiveNumber(value, fallback) {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? number : fallback;
}

function parseCorsOrigins(value, nodeEnv) {
    const rawOrigins = String(value || "")
        .split(",")
        .map((origin) => origin.trim())
        .filter(Boolean);

    if (nodeEnv === "production" && (!rawOrigins.length || rawOrigins.includes("*"))) {
        throw new Error("ALLOWED_ORIGIN must be a comma-separated origin allowlist in production.");
    }

    const origins = rawOrigins.map((origin) => {
        if (origin === "*") return origin;
        let parsed;
        try {
            parsed = new URL(origin);
        } catch {
            throw new Error(`ALLOWED_ORIGIN contains an invalid origin: ${origin}`);
        }
        if (!["http:", "https:"].includes(parsed.protocol) || parsed.origin !== origin) {
            throw new Error(`ALLOWED_ORIGIN contains an invalid origin: ${origin}`);
        }
        return origin;
    });

    return [...new Set(origins)];
}

export function loadConfig(env = process.env) {
    const trustProxyHops = Number(env.TRUST_PROXY_HOPS);
    const corsOrigins = parseCorsOrigins(env.ALLOWED_ORIGIN, env.NODE_ENV);
    const providerOrder = (env.PROVIDER_ORDER || "groq,gemini,openrouter")
        .split(",")
        .map((provider) => provider.trim().toLowerCase())
        .filter((provider, index, values) => PROVIDERS.includes(provider) && values.indexOf(provider) === index);

    return {
        providerOrder,
        models: {
            gemini: env.GEMINI_MODEL || "gemini-3.8-flash",
            groq: env.GROQ_MODEL || "openai/gpt-oss-20b",
            openrouter: env.OPENROUTER_MODEL || "qwen/qwen3.8-27b:free",
        },
        keys: {
            gemini: (env.GEMINI_API_KEY || env.GEMINI_API)?.trim(),
            groq: (env.API_KEY || env.GROQ_API_KEY || env.GROQ_API)?.trim(),
            openrouter: (env.OPENROUTER_API_KEY || env.OPEN_ROUTER_API || env.OPENROUTER_API)?.trim(),
        },
        hotline: env.HOTLINE_PLACEHOLDER || "your local DRRM hotline",
        port: Number(env.PORT) || 3001,
        corsOrigins,
        trustProxyHops: Number.isInteger(trustProxyHops) && trustProxyHops >= 0 ? trustProxyHops : 1,
        apiRateLimit: positiveNumber(env.API_RATE_LIMIT, 120),
        chatRateLimit: positiveNumber(env.CHAT_RATE_LIMIT, 20),
        chatDailyRateLimit: positiveNumber(env.CHAT_DAILY_RATE_LIMIT, 100),
        rateLimitWindowMs: positiveNumber(env.RATE_LIMIT_WINDOW_MS, 60 * 1000),
        providerTimeoutMs: Number(env.PROVIDER_TIMEOUT_MS) || 8000,
        supabaseUrl: env.SUPABASE_URL?.trim().replace(/\/$/, ""),
        supabaseKey: (env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY || env.SUPABASE_SERVICE_ROLE_KEY)?.trim(),
        supabaseServiceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY?.trim(),
        vapidPublicKey: env.VAPID_PUBLIC_KEY?.trim(),
        vapidPrivateKey: env.VAPID_PRIVATE_KEY?.trim(),
        vapidSubject: env.VAPID_SUBJECT?.trim(),
        floodRasterIntervalMs: positiveNumber(env.FLOOD_RASTER_INTERVAL_MS, 60 * 60 * 1000),
        floodRasterCellSize: positiveNumber(env.FLOOD_RASTER_CELL_SIZE, 0.0005),
        weatherContactEmail: env.WEATHER_CONTACT_EMAIL?.trim(),
        weatherUserAgent: env.WEATHER_USER_AGENT?.trim(),
    };
}