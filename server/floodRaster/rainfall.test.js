import test from "node:test";
import assert from "node:assert/strict";
import { computeRainMetrics, createSampleGrid, fetchRainfall, interpolateBilinear, interpolateToRaster } from "./rainfall.js";

test("bilinearly interpolates between four sample values", () => {
    assert.equal(interpolateBilinear([0, 10, 20, 30], 2, 2, 0.5, 0.5), 15);
    assert.equal(interpolateBilinear([0, 10, 20, 30], 2, 2, 0, 1), 20);
});

test("interpolates rainfall over raster cell centers", () => {
    const sampleGrid = {
        bbox: { west: 0, south: 0, east: 1, north: 1 },
        width: 2,
        height: 2,
        stepLongitude: 1,
        stepLatitude: 1,
    };
    const rasterGrid = {
        bbox: { west: 0, south: 0, east: 1, north: 1 },
        width: 1,
        height: 1,
        cellSizeLongitude: 1,
        cellSizeLatitude: 1,
    };
    const interpolated = interpolateToRaster(sampleGrid, [0, 10, 20, 30], [40, 50, 60, 70], rasterGrid);
    assert.equal(interpolated.peakRainfall[0], 15);
    assert.equal(interpolated.total24h[0], 55);
});

test("computes the latest 24-hour sum and includes the next hour in the peak", () => {
    const now = Date.parse("2026-01-01T12:30:00Z");
    const time = Array.from({ length: 26 }, (_, index) => {
        const hour = new Date(now - 24 * 60 * 60 * 1000 + index * 60 * 60 * 1000);
        return hour.toISOString().slice(0, 16);
    });
    const metrics = computeRainMetrics({
        time,
        precipitation: [...Array(24).fill(1), 1, 9],
    }, now);
    assert.equal(metrics.total24h, 24);
    assert.equal(metrics.peakRainfall, 9);
});

test("requests hourly precipitation in batches and reads multi-location responses", async () => {
    const now = Date.parse("2026-01-01T12:30:00Z");
    const time = Array.from({ length: 26 }, (_, index) => (
        new Date(now - 24 * 60 * 60 * 1000 + index * 60 * 60 * 1000).toISOString().slice(0, 16)
    ));
    let requestUrl;
    const result = await fetchRainfall({
        bbox: { west: 121, south: 13, east: 121.01, north: 13.01 },
        spacing: 0.05,
        batchSize: 4,
        now,
        fetchImpl: async (url) => {
            requestUrl = new URL(url);
            return {
                ok: true,
                json: async () => Array.from({ length: 4 }, () => ({
                    hourly: { time, precipitation: [...Array(24).fill(1), 1, 9] },
                })),
            };
        },
    });

    assert.equal(requestUrl.searchParams.get("hourly"), "precipitation");
    assert.equal(requestUrl.searchParams.get("past_hours"), "24");
    assert.equal(requestUrl.searchParams.get("forecast_hours"), "1");
    assert.equal(requestUrl.searchParams.get("latitude").split(",").length, 4);
    assert.equal(result.peakSamples.length, 4);
    assert.equal(result.totalSamples[0], 24);
    assert.equal(result.peakSamples[0], 9);
});

test("respects Open-Meteo Retry-After when a batch is rate limited", async () => {
    let requests = 0;
    const delays = [];
    const result = await fetchRainfall({
        bbox: { west: 121, south: 13, east: 121.01, north: 13.01 },
        spacing: 0.05,
        batchSize: 4,
        now: Date.parse("2026-01-01T12:30:00Z"),
        sleepImpl: async (delay) => delays.push(delay),
        fetchImpl: async () => {
            requests += 1;
            if (requests === 1) {
                return {
                    status: 429,
                    headers: { get: () => "0" },
                    body: { cancel: async () => {} },
                };
            }
            const now = Date.parse("2026-01-01T12:30:00Z");
            const time = Array.from({ length: 26 }, (_, index) => (
                new Date(now - 24 * 60 * 60 * 1000 + index * 60 * 60 * 1000).toISOString().slice(0, 16)
            ));
            return {
                status: 200,
                ok: true,
                json: async () => Array.from({ length: 4 }, () => ({
                    hourly: { time, precipitation: [...Array(24).fill(0), 0, 0] },
                })),
            };
        },
    });

    assert.equal(requests, 2);
    assert.deepEqual(delays, [1000]);
    assert.equal(result.peakSamples.length, 4);
});

test("createSampleGrid defaults to 0.05 degree spacing", () => {
    const grid = createSampleGrid({ west: 0, south: 0, east: 0.2, north: 0.2 });
    assert.equal(grid.width, 5);
    assert.equal(grid.height, 5);
});

test("computeRainMetrics allows partial history without throwing", () => {
    const now = Date.parse("2026-01-01T12:30:00Z");
    const metrics = computeRainMetrics({
        time: ["2026-01-01T12:00", "2026-01-01T13:00"],
        precipitation: [2, 6],
    }, now);
    assert.equal(metrics.partial, true);
    assert.equal(metrics.total24h, 2);
    assert.equal(metrics.peakRainfall, 6);
});
