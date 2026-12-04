const WEATHER_URLS = {
    current: "https://api.open-meteo.com/v1/forecast?latitude=13.7565&longitude=121.0583&current=temperature_2m,relative_humidity_2m,precipitation,weather_code,wind_speed_10m&hourly=precipitation_probability&forecast_hours=1&timezone=Asia%2FManila",
    hourly: "https://api.open-meteo.com/v1/forecast?latitude=13.7565&longitude=121.0583&hourly=precipitation&past_hours=24&forecast_hours=6&timezone=Asia%2FManila",
};

export function createWeatherCache({
    fetchImpl = fetch,
    ttlMs = 10 * 60 * 1000,
    staleMs = 6 * 60 * 60 * 1000,
    cooldownMs = 15 * 60 * 1000,
    now = Date.now,
} = {}) {
    const cache = new Map();
    const inFlight = new Map();
    let cooldownUntil = 0;

    function isFresh(entry, timestamp) {
        if (!entry) return false;
        const age = timestamp - entry.cachedAt;
        return age >= 0 && age < ttlMs;
    }

    function isStaleUsable(entry, timestamp) {
        if (!entry) return false;
        const age = timestamp - entry.cachedAt;
        return age >= 0 && age <= staleMs;
    }

    async function get(kind) {
        const url = WEATHER_URLS[kind];
        if (!url) {
            throw new Error(`Unsupported weather kind: ${kind}`);
        }

        const currentTime = now();
        const entry = cache.get(kind);
        if (isFresh(entry, currentTime)) {
            return { data: entry.data, cachedAt: entry.cachedAt, stale: false };
        }

        if (inFlight.has(kind)) {
            return inFlight.get(kind);
        }

        if (cooldownUntil > currentTime) {
            if (isStaleUsable(entry, currentTime)) {
                return { data: entry.data, cachedAt: entry.cachedAt, stale: true };
            }
            throw new Error("Weather data is temporarily unavailable.");
        }

        const promise = (async () => {
            try {
                const response = await fetchImpl(url, { signal: AbortSignal.timeout(10_000) });
                if (response.status === 429 || !response.ok) {
                    await response.body?.cancel?.();
                    throw new Error(`Open-Meteo request failed with status ${response.status}.`);
                }
                const data = await response.json();
                const cachedAt = now();
                cache.set(kind, { data, cachedAt });
                return { data, cachedAt, stale: false };
            } catch (error) {
                const failedAt = now();
                cooldownUntil = failedAt + cooldownMs;
                const staleEntry = cache.get(kind);
                if (isStaleUsable(staleEntry, failedAt)) {
                    return { data: staleEntry.data, cachedAt: staleEntry.cachedAt, stale: true };
                }
                throw error;
            } finally {
                if (inFlight.get(kind) === promise) {
                    inFlight.delete(kind);
                }
            }
        })();

        inFlight.set(kind, promise);
        return promise;
    }

    return { get };
}
