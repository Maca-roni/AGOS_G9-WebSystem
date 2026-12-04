import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import pngjs from "pngjs";
import { startFloodRasterScheduler } from "./scheduler.js";

const { PNG } = pngjs;

async function createSource(directory) {
    const sourcePath = path.join(directory, "noah.geojson");
    await writeFile(sourcePath, JSON.stringify({
        type: "FeatureCollection",
        features: [{
            type: "Feature",
            properties: { hazard_level: "high" },
            geometry: {
                type: "Polygon",
                coordinates: [[[121, 13], [121.002, 13], [121.002, 13.002], [121, 13.002], [121, 13]]],
            },
        }],
    }));
    return sourcePath;
}

async function waitForRaster(scheduler, predicate) {
    for (let attempt = 0; attempt < 100; attempt += 1) {
        const raster = scheduler.getLatestRaster();
        if (raster && predicate(raster)) return raster;
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.fail("Timed out waiting for the flood raster to refresh.");
}

test("startup prepares missing NOAH inputs and immediately publishes a raster", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "agos-flood-raster-"));
    const sourcePath = await createSource(directory);
    const outputDir = path.join(directory, "output");
    const scheduler = startFloodRasterScheduler({ floodRasterIntervalMs: 60 * 60 * 1000 }, {
        outputDir,
        sourcePath,
        fetchRainfallImpl: async ({ bbox }) => ({
            sampleGrid: {
                bbox,
                width: 2,
                height: 2,
                stepLongitude: (bbox.east - bbox.west),
                stepLatitude: (bbox.north - bbox.south),
            },
            peakSamples: new Float32Array(4),
            totalSamples: new Float32Array(4),
        }),
        now: () => new Date("2026-01-01T00:00:00.000Z"),
    });

    try {
        await scheduler.ready;
        const raster = await waitForRaster(scheduler, (current) => current.manifest.status !== "no-rain-data");
        assert.ok(raster);
        assert.equal(raster.manifest.type, "estimated");
        assert.ok((await readFile(path.join(outputDir, "susceptibility.bin"))).length > 0);
        assert.ok((await readFile(path.join(outputDir, "grid-meta.json"))).length > 0);
        assert.deepEqual(await readFile(path.join(outputDir, "latest.png")), raster.png);
        assert.equal(JSON.parse(await readFile(path.join(outputDir, "latest.json"), "utf8")).generatedAt, raster.manifest.generatedAt);
    } finally {
        await scheduler.stop();
        await rm(directory, { recursive: true, force: true });
    }
});

test("startup publishes a transparent in-memory raster when rainfall is unavailable", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "agos-flood-raster-"));
    const sourcePath = await createSource(directory);
    const outputDir = path.join(directory, "output");
    const scheduler = startFloodRasterScheduler({ floodRasterIntervalMs: 60 * 60 * 1000 }, {
        outputDir,
        sourcePath,
        fetchRainfallImpl: async () => {
            throw new Error("Open-Meteo is rate limited.");
        },
        now: () => new Date("2026-01-01T00:00:00.000Z"),
    });

    try {
        await scheduler.ready;
        const raster = scheduler.getLatestRaster();
        assert.equal(raster.manifest.type, "estimated");
        assert.equal(raster.manifest.status, "no-rain-data");
        assert.deepEqual(await readFile(path.join(outputDir, "latest.png")), raster.png);
        const image = PNG.sync.read(raster.png);
        assert.ok(image.data.every((value, index) => index % 4 !== 3 || value === 0));
    } finally {
        await scheduler.stop();
        await rm(directory, { recursive: true, force: true });
    }
});
