import { API_URL } from "../config/api";

const SERVER_CURRENT_ENDPOINT = `${API_URL}/api/weather/current`;
const SERVER_HOURLY_ENDPOINT = `${API_URL}/api/weather/hourly`;
const WEATHER_ENDPOINT =
    "https://api.open-meteo.com/v1/forecast?latitude=13.7565&longitude=121.0583&current=temperature_2m,relative_humidity_2m,precipitation,weather_code,wind_speed_10m&hourly=precipitation_probability&forecast_hours=1&timezone=Asia%2FManila";

const REQUEST_TIMEOUT_MS = 8000;
const inFlightRequests = new Map();
const CACHE_MAX_AGE = 10 * 60 * 1000;
const CACHE_MAX_STALE_AGE = 6 * 60 * 60 * 1000;
const COOLDOWN_DURATION = 15 * 60 * 1000;
const COOLDOWN_KEY = "agos:om:cooldown";

const fetchWithTimeout = async (url) => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
        return await fetch(url, { signal: controller.signal });
    } finally {
        clearTimeout(timeoutId);
    }
};

const readSessionValue = (key) => {
    try {
        const value = sessionStorage.getItem(key);
        return value ? JSON.parse(value) : null;
    } catch {
        return null;
    }
};

const writeSessionValue = (key, value) => {
    try {
        sessionStorage.setItem(key, JSON.stringify(value));
    } catch {
        return;
    }
};

const cachedJson = (key, serverUrl, directUrl) => {
    const inFlightRequest = inFlightRequests.get(key);
    if (inFlightRequest) return inFlightRequest;

    const cacheEntry = readSessionValue(`agos:om:${key}`);
    const savedAt = cacheEntry?.savedAt;
    const hasCachedData =
        Number.isFinite(savedAt) && cacheEntry.data !== undefined;
    const cacheAge = hasCachedData ? Date.now() - savedAt : Infinity;
    const cachedResponse = () => ({
        data: cacheEntry.data,
        savedAt,
        fromCache: true,
    });
    const canUseStaleCache = () => {
        const age = Date.now() - savedAt;
        return hasCachedData && age >= 0 && age <= CACHE_MAX_STALE_AGE;
    };
    const isCooldownActive = () => {
        const cooldownUntil = readSessionValue(COOLDOWN_KEY);
        return Number.isFinite(cooldownUntil) && cooldownUntil > Date.now();
    };

    if (isCooldownActive()) {
        if (canUseStaleCache()) return Promise.resolve(cachedResponse());
        return Promise.reject(new Error("Open-Meteo is rate limited"));
    }

    if (cacheAge >= 0 && cacheAge < CACHE_MAX_AGE) {
        return Promise.resolve(cachedResponse());
    }

    const request = (async () => {
        let response;
        let shouldFallback = false;
        try {
            response = await fetchWithTimeout(serverUrl);
            if (response.status >= 500) {
                shouldFallback = true;
            }
        } catch {
            shouldFallback = true;
        }

        if (shouldFallback) {
            if (isCooldownActive()) {
                if (canUseStaleCache()) return cachedResponse();
                throw new Error("Open-Meteo is rate limited");
            }
            try {
                response = await fetchWithTimeout(directUrl);
            } catch {
                writeSessionValue(COOLDOWN_KEY, Date.now() + COOLDOWN_DURATION);
                if (canUseStaleCache()) return cachedResponse();
                throw new Error("Open-Meteo is rate limited");
            }
        }

        if (response.status === 429) {
            writeSessionValue(COOLDOWN_KEY, Date.now() + COOLDOWN_DURATION);
            if (canUseStaleCache()) return cachedResponse();
            throw new Error("Open-Meteo is rate limited");
        }

        if (!response.ok) {
            throw new Error(
                `Open-Meteo request failed with status ${response.status}.`,
            );
        }

        const data = await response.json();
        const fetchedAt = Date.now();
        writeSessionValue(`agos:om:${key}`, { savedAt: fetchedAt, data });
        return { data, savedAt: fetchedAt, fromCache: false };
    })();

    let trackedRequest;
    trackedRequest = request.finally(() => {
        if (inFlightRequests.get(key) === trackedRequest) {
            inFlightRequests.delete(key);
        }
    });
    inFlightRequests.set(key, trackedRequest);
    return trackedRequest;
};

const weatherConditions = {
    0: "Clear",
    1: "Mainly clear",
    2: "Partly cloudy",
    3: "Overcast",
    45: "Foggy",
    48: "Rime fog",
    51: "Light drizzle",
    53: "Drizzle",
    55: "Heavy drizzle",
    56: "Freezing drizzle",
    57: "Heavy freezing drizzle",
    61: "Light rain",
    63: "Rain",
    65: "Heavy rain",
    66: "Freezing rain",
    67: "Heavy freezing rain",
    71: "Light snow",
    73: "Snow",
    75: "Heavy snow",
    77: "Snow grains",
    80: "Light showers",
    81: "Showers",
    82: "Heavy showers",
    85: "Snow showers",
    86: "Heavy snow showers",
    95: "Thunderstorm",
    96: "Thunderstorm with hail",
    99: "Heavy thunderstorm with hail",
};

const getHomeWeather = async () => {
    const { data: payload } = await cachedJson(
        "home",
        SERVER_CURRENT_ENDPOINT,
        WEATHER_ENDPOINT,
    );
    const current = payload.current;
    const rainChance = payload.hourly?.precipitation_probability?.[0];

    if (
        !current ||
        typeof current.temperature_2m !== "number" ||
        typeof current.relative_humidity_2m !== "number" ||
        typeof current.precipitation !== "number" ||
        typeof current.weather_code !== "number" ||
        typeof current.wind_speed_10m !== "number" ||
        typeof rainChance !== "number"
    ) {
        throw new Error("Open-Meteo returned an invalid weather response.");
    }

    const now = new Date();
    const dateFormatter = new Intl.DateTimeFormat("en-PH", {
        weekday: "short",
        month: "long",
        day: "numeric",
        timeZone: "Asia/Manila",
    });
    const timeFormatter = new Intl.DateTimeFormat("en-PH", {
        hour: "numeric",
        minute: "2-digit",
        hour12: true,
        timeZone: "Asia/Manila",
    });

    return {
        temperature: `${Math.round(current.temperature_2m)}°C`,
        condition: weatherConditions[current.weather_code] || "Unknown",
        location: "Batangas City",
        date: dateFormatter.format(now),
        time: timeFormatter.format(now),
        humidity: `${Math.round(current.relative_humidity_2m)}%`,
        wind: `${Math.round(current.wind_speed_10m)} km/h`,
        rainfall: `${current.precipitation.toFixed(1)} mm`,
        rainChance: `${Math.round(rainChance)}%`,
    };
};

const WEATHER_ENDPOINT_FOR_MAP =
    "https://api.open-meteo.com/v1/forecast?latitude=13.7565&longitude=121.0583&hourly=precipitation&past_hours=24&forecast_hours=6&timezone=Asia%2FManila";

export async function getWeather() {
    const { data: payload, savedAt, fromCache } = await cachedJson(
        "map",
        SERVER_HOURLY_ENDPOINT,
        WEATHER_ENDPOINT_FOR_MAP,
    );
    const precipitation = payload.hourly?.precipitation;
    if (!Array.isArray(precipitation) || precipitation.length === 0) {
        throw new Error("Open-Meteo returned no hourly precipitation data.");
    }

    const rainfall = precipitation.map(Number).filter(Number.isFinite);
    if (rainfall.length === 0) throw new Error("Open-Meteo returned invalid precipitation data.");
    const pastRainfall = precipitation
        .slice(0, 24)
        .map(Number)
        .filter(Number.isFinite);

    return {
        lat: 13.7565,
        lng: 121.0583,
        total24h: pastRainfall.reduce((total, value) => total + value, 0),
        peakRainfall: Math.max(...rainfall),
        lastUpdated: fromCache ? new Date(savedAt) : new Date(),
    };
}

export { getHomeWeather };
