import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createWeatherCache } from "./weather.js";
import { fetchRainfall } from "./floodRaster/rainfall.js";

function createMetNoPayload(timeIso, {
    temp = 29.4,
    humidity = 78,
    windMs = 5,
    precip = 1.2,
    symbol = "heavyrainshowers_day",
    prob,
} = {}) {
    return {
        properties: {
            timeseries: [
                {
                    time: timeIso,
                    data: {
                        instant: {
                            details: {
                                air_temperature: temp,
                                relative_humidity: humidity,
                                wind_speed: windMs,
                            },
                        },
                        next_1_hours: {
                            summary: { symbol_code: symbol },
                            details: {
                                precipitation_amount: precip,
                                ...(prob !== undefined ? { probability_of_precipitation: prob } : {}),
                            },
                        },
                    },
                },
                {
                    time: new Date(Date.parse(timeIso) + 60 * 60 * 1000).toISOString(),
                    data: {
                        instant: {
                            details: {
                                air_temperature: temp,
                                relative_humidity: humidity,
                                wind_speed: windMs,
                            },
                        },
                        next_1_hours: {
                            summary: { symbol_code: "lightrain_day" },
                            details: { precipitation_amount: 0.4 },
                        },
                    },
                },
            ],
        },
    };
}

test("concurrent calls share one upstream fetch", async () => {
    let fetches = 0;
    let resolveFetch;
    const weatherCache = createWeatherCache({
        dataDir: null,
        now: () => 1_000,
        fetchImpl: () => {
            fetches += 1;
            return new Promise((resolve) => {
                resolveFetch = () => resolve({
                    ok: true,
                    status: 200,
                    json: async () => ({ current: { temperature_2m: 30 } }),
                });
            });
        },
    });

    const firstCall = weatherCache.get("current");
    const secondCall = weatherCache.get("current");
    assert.equal(fetches, 1);

    resolveFetch();
    const [first, second] = await Promise.all([firstCall, secondCall]);
    assert.deepEqual(first, {
        data: { current: { temperature_2m: 30 } },
        cachedAt: 1_000,
        stale: false,
        source: "open-meteo",
    });
    assert.deepEqual(second, first);
    assert.equal(fetches, 1);
});

test("falls back to MET Norway on Open-Meteo 429 and normalizes output", async () => {
    const nowMs = Date.parse("2026-12-04T12:00:00Z");
    const calls = [];
    const weatherCache = createWeatherCache({
        dataDir: null,
        contactEmail: "team@agos.example",
        now: () => nowMs,
        fetchImpl: async (url, options = {}) => {
            calls.push({ url, headers: options.headers || {} });
            if (url.includes("api.open-meteo.com")) {
                return { ok: false, status: 429, headers: new Headers(), body: { cancel: async () => {} } };
            }
            return {
                ok: true,
                status: 200,
                json: async () => createMetNoPayload("2026-12-04T12:00:00Z"),
            };
        },
    });

    const current = await weatherCache.get("current");
    assert.equal(current.source, "met.no");
    assert.equal(current.stale, false);
    assert.equal(current.data.current.temperature_2m, 29.4);
    assert.equal(current.data.current.relative_humidity_2m, 78);
    assert.equal(current.data.current.precipitation, 1.2);
    assert.equal(current.data.current.weather_code, 82);
    assert.equal(current.data.current.wind_speed_10m, 18);
    assert.equal(typeof current.data.hourly.precipitation_probability[0], "number");
    assert.match(calls[1].headers["User-Agent"], /AGOS-G9\/1\.0.*team@agos\.example/);

    const hourly = await weatherCache.get("hourly");
    assert.equal(hourly.source, "met.no");
    assert.equal(hourly.data.partial, true);
    assert.deepEqual(hourly.data.hourly.time, ["2026-12-04T20:00", "2026-12-04T21:00"]);
    assert.deepEqual(hourly.data.hourly.precipitation, [1.2, 0.4]);
    assert.equal(calls.filter((c) => c.url.includes("api.open-meteo.com")).length, 1);
});

test("serves stale cache when both Open-Meteo and MET Norway fail", async () => {
    let currentTime = Date.parse("2026-12-04T12:00:00Z");
    let failAll = false;
    const weatherCache = createWeatherCache({
        dataDir: null,
        ttlMs: 30 * 60 * 1000,
        staleMs: 6 * 60 * 60 * 1000,
        now: () => currentTime,
        fetchImpl: async () => {
            if (!failAll) {
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({ hourly: { time: ["2026-12-04T20:00"], precipitation: [2.5] } }),
                };
            }
            return { ok: false, status: 503, headers: new Headers(), body: { cancel: async () => {} } };
        },
    });

    const fresh = await weatherCache.get("hourly");
    assert.equal(fresh.source, "open-meteo");

    failAll = true;
    currentTime += 31 * 60 * 1000;
    const stale = await weatherCache.get("hourly");
    assert.deepEqual(stale, {
        data: { hourly: { time: ["2026-12-04T20:00"], precipitation: [2.5] } },
        cachedAt: Date.parse("2026-12-04T12:00:00Z"),
        stale: true,
        source: "cache",
    });
});

test("throws when both providers fail and no stale cache exists", async () => {
    const weatherCache = createWeatherCache({
        dataDir: null,
        now: () => 1_000,
        fetchImpl: async () => ({
            ok: false,
            status: 429,
            headers: new Headers(),
            body: { cancel: async () => {} },
        }),
    });

    await assert.rejects(() => weatherCache.get("current"), /429|failed/i);
});

test("persists 48h precipitation history and cache across restarts", async () => {
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "agos-weather-"));
    try {
        let currentTime = Date.parse("2026-12-04T12:00:00Z");
        const pastTimes = Array.from({ length: 10 }, (_, idx) => {
            const ts = currentTime - (9 - idx) * 60 * 60 * 1000;
            return new Date(ts + 8 * 60 * 60 * 1000).toISOString().slice(0, 16);
        });
        const pastPrecip = Array.from({ length: 10 }, (_, idx) => idx * 0.5);

        const firstInstance = createWeatherCache({
            dataDir,
            ttlMs: 30 * 60 * 1000,
            staleMs: 6 * 60 * 60 * 1000,
            now: () => currentTime,
            fetchImpl: async () => ({
                ok: true,
                status: 200,
                json: async () => ({
                    utc_offset_seconds: 28800,
                    hourly: { time: pastTimes, precipitation: pastPrecip },
                }),
            }),
        });

        await firstInstance.get("hourly");

        currentTime += 60 * 60 * 1000;
        const restarted = createWeatherCache({
            dataDir,
            ttlMs: 30 * 60 * 1000,
            staleMs: 6 * 60 * 60 * 1000,
            now: () => currentTime,
            fetchImpl: async (url) => {
                if (url.includes("api.open-meteo.com")) {
                    return { ok: false, status: 429, headers: new Headers(), body: { cancel: async () => {} } };
                }
                return {
                    ok: true,
                    status: 200,
                    json: async () => createMetNoPayload("2026-12-04T13:00:00Z", { precip: 3.1 }),
                };
            },
        });

        const rebuilt = await restarted.get("hourly");
        assert.equal(rebuilt.source, "met.no");
        assert.equal(rebuilt.data.partial, true);
        assert.equal(rebuilt.data.pastHours, 11);
        assert.equal(rebuilt.data.hourly.precipitation.length, 12);
        assert.equal(rebuilt.data.hourly.precipitation[0], 0);
        assert.equal(rebuilt.data.hourly.precipitation[10], 3.1);
        assert.equal(rebuilt.data.hourly.precipitation[11], 0.4);
    } finally {
        await rm(dataDir, { recursive: true, force: true });
    }
});

test("honors Retry-After cooldown across weatherCache and fetchRainfall", async () => {
    let currentTime = Date.parse("2026-12-04T12:00:00Z");
    const openMeteoUrls = [];
    const metNoUrls = [];
    const fetchImpl = async (url) => {
        if (url.includes("api.open-meteo.com")) {
            openMeteoUrls.push(url);
            return {
                ok: false,
                status: 429,
                headers: new Headers({ "Retry-After": "120" }),
                body: { cancel: async () => {} },
            };
        }
        metNoUrls.push(url);
        return {
            ok: true,
            status: 200,
            json: async () => createMetNoPayload("2026-12-04T12:00:00Z", { precip: 2.0 }),
        };
    };

    const weatherCache = createWeatherCache({
        dataDir: null,
        ttlMs: 30 * 60 * 1000,
        now: () => currentTime,
        fetchImpl,
    });

    const first = await weatherCache.get("current");
    assert.equal(first.source, "met.no");
    assert.equal(openMeteoUrls.length, 1);

    currentTime += 60 * 1000;
    assert.equal(weatherCache.isOpenMeteoCoolingDown(), true);

    const rainfall = await fetchRainfall({
        bbox: { west: 121, south: 13, east: 121.01, north: 13.01 },
        spacing: 0.05,
        now: currentTime,
        fetchImpl,
        weatherCache,
    });
    assert.equal(openMeteoUrls.length, 1);
    assert.equal(metNoUrls.length, 2);
    assert.equal(rainfall.partial, true);
    assert.equal(rainfall.source, "met.no");
    assert.equal(rainfall.peakSamples[0], 2);
});
