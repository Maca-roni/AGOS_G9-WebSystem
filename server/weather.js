import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_DATA_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "data");
const HOUR_MS = 60 * 60 * 1000;
const MANILA_OFFSET_MS = 8 * HOUR_MS;
const HISTORY_RETENTION_MS = 48 * HOUR_MS;
const DEFAULT_USER_AGENT = "AGOS-G9/1.0 (https://github.com/elaizaespartinez/AGOS_G9-WebSystem)";

const WEATHER_URLS = {
    current: "https://api.open-meteo.com/v1/forecast?latitude=13.7565&longitude=121.0583&current=temperature_2m,relative_humidity_2m,precipitation,weather_code,wind_speed_10m&hourly=precipitation_probability&forecast_hours=1&timezone=Asia%2FManila",
    hourly: "https://api.open-meteo.com/v1/forecast?latitude=13.7565&longitude=121.0583&hourly=precipitation&past_hours=24&forecast_hours=6&timezone=Asia%2FManila",
};

const MET_NO_URL = "https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=13.7565&lon=121.0583";

const MET_SYMBOL_TO_WMO = {
    clearsky: 0,
    fair: 1,
    partlycloudy: 2,
    cloudy: 3,
    fog: 45,
    lightrain: 61,
    rain: 63,
    heavyrain: 65,
    lightsleet: 66,
    sleet: 67,
    heavysleet: 67,
    lightsnow: 71,
    snow: 73,
    heavysnow: 75,
    lightrainshowers: 80,
    rainshowers: 81,
    heavyrainshowers: 82,
    lightsleetshowers: 80,
    sleetshowers: 81,
    heavysleetshowers: 82,
    lightsnowshowers: 85,
    snowshowers: 86,
    heavysnowshowers: 86,
};

export function buildWeatherUserAgent({ userAgent, contactEmail } = {}) {
    if (typeof userAgent === "string" && userAgent.trim()) return userAgent.trim();
    if (typeof contactEmail === "string" && contactEmail.trim()) {
        return `AGOS-G9/1.0 (${contactEmail.trim()})`;
    }
    return DEFAULT_USER_AGENT;
}

function floorHourMs(timestampMs) {
    return Math.floor(timestampMs / HOUR_MS) * HOUR_MS;
}

function formatManilaHour(timestampMs) {
    return new Date(timestampMs + MANILA_OFFSET_MS).toISOString().slice(0, 16);
}

function parseTimeMs(value, utcOffsetSeconds = 0) {
    if (typeof value !== "string" || !value) return NaN;
    if (/[zZ]|[+-]\d{2}:\d{2}$/.test(value)) return Date.parse(value);
    const parsed = Date.parse(`${value}Z`);
    return Number.isFinite(parsed) ? parsed - utcOffsetSeconds * 1000 : NaN;
}

function getRetryDelayMs(response, fallbackMs, currentTime) {
    const retryAfter = response?.headers?.get?.("retry-after");
    if (!retryAfter) return fallbackMs;
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds >= 0) {
        return Math.max(1000, Math.min(24 * HOUR_MS, seconds * 1000));
    }
    const retryAt = Date.parse(retryAfter);
    if (Number.isFinite(retryAt)) {
        return Math.max(1000, Math.min(24 * HOUR_MS, retryAt - currentTime));
    }
    return fallbackMs;
}

function mapMetSymbolToWmoCode(symbolCode) {
    const base = String(symbolCode || "").replace(/_(day|night|polartwilight)$/, "");
    if (base.includes("thunder")) return 95;
    if (Object.hasOwn(MET_SYMBOL_TO_WMO, base)) return MET_SYMBOL_TO_WMO[base];
    if (base.includes("shower")) return 80;
    if (base.includes("rain")) return 63;
    return 3;
}

function derivePrecipitationProbability(entry, precipitation, baseSymbol) {
    const next1h = entry?.data?.next_1_hours;
    const next6h = entry?.data?.next_6_hours;
    const rawProbability = next1h?.details?.probability_of_precipitation
        ?? next6h?.details?.probability_of_precipitation;
    if (Number.isFinite(rawProbability)) {
        return Math.max(0, Math.min(100, Math.round(rawProbability)));
    }
    if (baseSymbol.includes("thunder") || baseSymbol.includes("heavy") || precipitation >= 2.5) return 85;
    if (precipitation >= 0.5 || baseSymbol.includes("rain") || baseSymbol.includes("sleet")) return 70;
    if (precipitation > 0) return 45;
    if (baseSymbol === "cloudy") return 20;
    if (baseSymbol === "partlycloudy" || baseSymbol === "fog") return 10;
    if (baseSymbol === "fair") return 5;
    return 0;
}

function extractMetPrecipitation(entry) {
    const next1h = entry?.data?.next_1_hours?.details?.precipitation_amount;
    if (Number.isFinite(next1h)) return next1h;
    const next6h = entry?.data?.next_6_hours?.details?.precipitation_amount;
    if (Number.isFinite(next6h)) return Number((next6h / 6).toFixed(2));
    return null;
}

function selectCurrentEntry(timeseries, currentTime) {
    let bestPastOrCurrent = null;
    let earliestFuture = null;
    for (const entry of timeseries) {
        const entryMs = Date.parse(entry?.time || "");
        if (!Number.isFinite(entryMs)) continue;
        if (entryMs <= currentTime) {
            bestPastOrCurrent = entry;
        } else if (!earliestFuture) {
            earliestFuture = entry;
        }
    }
    return bestPastOrCurrent || earliestFuture || timeseries[0];
}

function normalizeMetNoCurrent(metPayload, currentTime) {
    const timeseries = metPayload?.properties?.timeseries;
    if (!Array.isArray(timeseries) || timeseries.length === 0) {
        throw new Error("MET Norway returned no forecast timeseries.");
    }

    const entry = selectCurrentEntry(timeseries, currentTime);
    const instant = entry?.data?.instant?.details;
    if (!instant
        || typeof instant.air_temperature !== "number"
        || typeof instant.relative_humidity !== "number"
        || typeof instant.wind_speed !== "number") {
        throw new Error("MET Norway returned incomplete current weather data.");
    }

    const precipitation = extractMetPrecipitation(entry) ?? 0;
    const symbolCode = entry.data?.next_1_hours?.summary?.symbol_code
        || entry.data?.next_6_hours?.summary?.symbol_code
        || entry.data?.next_12_hours?.summary?.symbol_code
        || "cloudy";
    const baseSymbol = String(symbolCode).replace(/_(day|night|polartwilight)$/, "");
    const entryMs = Date.parse(entry.time) || currentTime;

    return {
        latitude: 13.7565,
        longitude: 121.0583,
        utc_offset_seconds: 28800,
        timezone: "Asia/Manila",
        current: {
            time: formatManilaHour(entryMs),
            temperature_2m: instant.air_temperature,
            relative_humidity_2m: instant.relative_humidity,
            precipitation,
            weather_code: mapMetSymbolToWmoCode(baseSymbol),
            wind_speed_10m: Number((instant.wind_speed * 3.6).toFixed(1)),
        },
        hourly: {
            time: [formatManilaHour(entryMs)],
            precipitation_probability: [derivePrecipitationProbability(entry, precipitation, baseSymbol)],
        },
    };
}

async function writeAtomically(destination, contents) {
    await mkdir(path.dirname(destination), { recursive: true });
    const temporaryPath = `${destination}.${process.pid}.${randomUUID()}.tmp`;
    try {
        await writeFile(temporaryPath, contents, "utf8");
        await rename(temporaryPath, destination);
    } catch (error) {
        await rm(temporaryPath, { force: true }).catch(() => {});
        throw error;
    }
}

function readJsonSyncSafe(filePath) {
    if (!filePath) return null;
    try {
        return JSON.parse(readFileSync(filePath, "utf8"));
    } catch {
        return null;
    }
}

export function createWeatherCache({
    fetchImpl = fetch,
    ttlMs = 30 * 60 * 1000,
    staleMs = 6 * 60 * 60 * 1000,
    cooldownMs = 15 * 60 * 1000,
    now = Date.now,
    dataDir = DEFAULT_DATA_DIR,
    userAgent,
    contactEmail,
} = {}) {
    const cache = new Map();
    const history = new Map();
    const inFlight = new Map();
    let inFlightMetNo = null;
    let openMeteoCooldownUntil = 0;
    let metNoCooldownUntil = 0;

    const resolvedUserAgent = buildWeatherUserAgent({ userAgent, contactEmail });
    const cachePath = dataDir ? path.join(dataDir, "weather-cache.json") : null;
    const historyPath = dataDir ? path.join(dataDir, "weather-history.json") : null;

    const initialCache = readJsonSyncSafe(cachePath);
    if (initialCache && typeof initialCache === "object") {
        if (Number.isFinite(initialCache.openMeteoCooldownUntil)) {
            openMeteoCooldownUntil = initialCache.openMeteoCooldownUntil;
        }
        if (Number.isFinite(initialCache.metNoCooldownUntil)) {
            metNoCooldownUntil = initialCache.metNoCooldownUntil;
        }
        for (const kind of ["current", "hourly"]) {
            const entry = initialCache.entries?.[kind];
            if (entry && entry.data !== undefined && Number.isFinite(entry.cachedAt)) {
                cache.set(kind, { data: entry.data, cachedAt: entry.cachedAt });
            }
        }
    }

    const initialHistory = readJsonSyncSafe(historyPath);
    if (initialHistory && typeof initialHistory === "object") {
        const cutoff = now() - HISTORY_RETENTION_MS;
        for (const [key, value] of Object.entries(initialHistory.hours || {})) {
            const ts = Number(key);
            if (Number.isFinite(ts) && Number.isFinite(value) && ts >= cutoff) {
                history.set(ts, value);
            }
        }
    }

    async function persistCache() {
        if (!cachePath) return;
        const payload = {
            openMeteoCooldownUntil,
            metNoCooldownUntil,
            entries: Object.fromEntries(cache.entries()),
        };
        try {
            await writeAtomically(cachePath, `${JSON.stringify(payload, null, 2)}\n`);
        } catch (error) {
            console.error("Unable to persist weather cache.", error);
        }
    }

    async function persistHistory(currentTime) {
        const cutoff = currentTime - HISTORY_RETENTION_MS;
        for (const ts of history.keys()) {
            if (ts < cutoff) history.delete(ts);
        }
        if (!historyPath) return;
        const sortedHours = Object.fromEntries(
            [...history.entries()].sort((a, b) => a[0] - b[0]),
        );
        try {
            await writeAtomically(historyPath, `${JSON.stringify({ hours: sortedHours }, null, 2)}\n`);
        } catch (error) {
            console.error("Unable to persist weather history.", error);
        }
    }

    async function recordHourlyHistory(payload, currentTime = now()) {
        const times = payload?.hourly?.time;
        const precipitation = payload?.hourly?.precipitation;
        if (!Array.isArray(times) || !Array.isArray(precipitation)) return;
        const offsetSeconds = Number.isFinite(payload?.utc_offset_seconds)
            ? payload.utc_offset_seconds
            : 0;
        let updated = false;
        for (let index = 0; index < times.length && index < precipitation.length; index += 1) {
            const ts = parseTimeMs(times[index], offsetSeconds);
            const value = Number(precipitation[index]);
            if (Number.isFinite(ts) && Number.isFinite(value) && ts <= currentTime) {
                history.set(floorHourMs(ts), value);
                updated = true;
            }
        }
        if (updated) await persistHistory(currentTime);
    }

    async function recordHistoryFromMetNo(metPayload, currentTime) {
        const timeseries = metPayload?.properties?.timeseries;
        if (!Array.isArray(timeseries) || timeseries.length === 0) return;
        const currentEntry = selectCurrentEntry(timeseries, currentTime);
        const precip = extractMetPrecipitation(currentEntry);
        const entryMs = Date.parse(currentEntry?.time || "");
        if (Number.isFinite(entryMs) && Number.isFinite(precip)) {
            history.set(floorHourMs(entryMs), precip);
            await persistHistory(currentTime);
        }
    }

    function normalizeMetNoHourly(metPayload, currentTime) {
        const timeseries = metPayload?.properties?.timeseries;
        if (!Array.isArray(timeseries) || timeseries.length === 0) {
            throw new Error("MET Norway returned no forecast timeseries.");
        }

        const currentHourMs = floorHourMs(currentTime);
        const pastCutoff = currentTime - 24 * HOUR_MS;
        const pastEntries = [...history.entries()]
            .filter(([ts]) => ts >= pastCutoff && ts <= currentHourMs)
            .sort((a, b) => a[0] - b[0])
            .slice(-24)
            .map(([ts, precipitation]) => ({ ts, precipitation }));

        const partial = pastEntries.length < 24;
        const seenHours = new Set(pastEntries.map((item) => item.ts));
        const forecastEntries = [];
        const forecastCutoff = currentHourMs + 6 * HOUR_MS;

        for (const entry of timeseries) {
            const entryMs = Date.parse(entry?.time || "");
            if (!Number.isFinite(entryMs)) continue;
            const hourMs = floorHourMs(entryMs);
            if (hourMs < currentHourMs || hourMs > forecastCutoff || seenHours.has(hourMs)) continue;
            const precip = extractMetPrecipitation(entry);
            if (!Number.isFinite(precip)) continue;
            seenHours.add(hourMs);
            forecastEntries.push({ ts: hourMs, precipitation: precip });
        }

        const combined = [...pastEntries, ...forecastEntries];
        if (combined.length === 0) {
            throw new Error("MET Norway returned no usable hourly precipitation data.");
        }

        return {
            latitude: 13.7565,
            longitude: 121.0583,
            utc_offset_seconds: 28800,
            timezone: "Asia/Manila",
            pastHours: pastEntries.length,
            ...(partial ? { partial: true } : {}),
            hourly: {
                time: combined.map((item) => formatManilaHour(item.ts)),
                precipitation: combined.map((item) => item.precipitation),
            },
        };
    }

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

    async function fetchMetNo() {
        if (inFlightMetNo) return inFlightMetNo;
        const currentTime = now();
        if (metNoCooldownUntil > currentTime) {
            throw new Error("MET Norway is in cooldown.");
        }

        const promise = (async () => {
            let response;
            try {
                response = await fetchImpl(MET_NO_URL, {
                    headers: {
                        "User-Agent": resolvedUserAgent,
                        Accept: "application/json",
                    },
                    signal: AbortSignal.timeout(10_000),
                });
            } catch (error) {
                metNoCooldownUntil = now() + cooldownMs;
                await persistCache();
                throw error;
            }

            if (response.status === 429 || !response.ok) {
                const failedAt = now();
                metNoCooldownUntil = failedAt + (
                    response.status === 429
                        ? getRetryDelayMs(response, cooldownMs, failedAt)
                        : cooldownMs
                );
                await response.body?.cancel?.();
                await persistCache();
                throw new Error(`MET Norway request failed with status ${response.status}.`);
            }

            const payload = await response.json();
            await recordHistoryFromMetNo(payload, now());
            return payload;
        })().finally(() => {
            if (inFlightMetNo === promise) inFlightMetNo = null;
        });

        inFlightMetNo = promise;
        return promise;
    }

    async function recordOpenMeteoFailure(response) {
        const failedAt = now();
        const delayMs = response?.status === 429
            ? getRetryDelayMs(response, cooldownMs, failedAt)
            : cooldownMs;
        openMeteoCooldownUntil = Math.max(openMeteoCooldownUntil, failedAt + delayMs);
        await persistCache();
    }

    async function fetchOpenMeteo(kind) {
        const currentTime = now();
        if (openMeteoCooldownUntil > currentTime) {
            throw new Error("Open-Meteo is in cooldown.");
        }
        let response;
        try {
            response = await fetchImpl(WEATHER_URLS[kind], { signal: AbortSignal.timeout(10_000) });
        } catch (error) {
            await recordOpenMeteoFailure(null);
            throw error;
        }

        if (response.status === 429 || !response.ok) {
            await response.body?.cancel?.();
            await recordOpenMeteoFailure(response);
            throw new Error(`Open-Meteo request failed with status ${response.status}.`);
        }

        const data = await response.json();
        const fetchedAt = now();
        if (kind === "hourly") {
            await recordHourlyHistory(data, fetchedAt);
        }
        return data;
    }

    async function get(kind) {
        if (!Object.hasOwn(WEATHER_URLS, kind)) {
            throw new Error(`Unsupported weather kind: ${kind}`);
        }

        const currentTime = now();
        const entry = cache.get(kind);
        if (isFresh(entry, currentTime)) {
            return { data: entry.data, cachedAt: entry.cachedAt, stale: false, source: "cache" };
        }

        if (inFlight.has(kind)) {
            return inFlight.get(kind);
        }

        const promise = (async () => {
            try {
                let data;
                let source;
                try {
                    data = await fetchOpenMeteo(kind);
                    source = "open-meteo";
                } catch {
                    const metPayload = await fetchMetNo();
                    const completedAt = now();
                    data = kind === "current"
                        ? normalizeMetNoCurrent(metPayload, completedAt)
                        : normalizeMetNoHourly(metPayload, completedAt);
                    source = "met.no";
                }

                const cachedAt = now();
                cache.set(kind, { data, cachedAt });
                await persistCache();
                return { data, cachedAt, stale: false, source };
            } catch (error) {
                const failedAt = now();
                const staleEntry = cache.get(kind);
                if (isStaleUsable(staleEntry, failedAt)) {
                    return {
                        data: staleEntry.data,
                        cachedAt: staleEntry.cachedAt,
                        stale: true,
                        source: "cache",
                    };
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

    return {
        get,
        isOpenMeteoCoolingDown: () => openMeteoCooldownUntil > now(),
        recordOpenMeteoFailure,
        recordHourlyHistory,
    };
}
