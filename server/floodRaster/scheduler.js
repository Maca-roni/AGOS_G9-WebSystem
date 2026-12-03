import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { classifyRaster } from "./classify.js";
import { interpolateToRaster, fetchRainfall } from "./rainfall.js";
import { encodeRiskPng } from "./render.js";

const FLOOD_RASTER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../data/flood-raster");

async function writeAtomically(destination, contents) {
    const temporaryPath = `${destination}.${process.pid}.${randomUUID()}.tmp`;
    try {
        await writeFile(temporaryPath, contents);
        await rename(temporaryPath, destination);
    } catch (error) {
        await rm(temporaryPath, { force: true });
        throw error;
    }
}

export async function generateLatestRaster({
    outputDir = FLOOD_RASTER_DIR,
    fetchRainfallImpl = fetchRainfall,
    now = () => new Date(),
} = {}) {
    const [metaContent, susceptibility] = await Promise.all([
        readFile(path.join(outputDir, "grid-meta.json"), "utf8"),
        readFile(path.join(outputDir, "susceptibility.bin")),
    ]);
    const grid = JSON.parse(metaContent);
    const cellCount = grid.width * grid.height;
    if (!Number.isInteger(cellCount) || cellCount < 1 || susceptibility.length !== cellCount) {
        throw new Error("Prepared susceptibility raster does not match its grid metadata.");
    }

    const rainfall = await fetchRainfallImpl({ bbox: grid.bbox });
    const interpolated = interpolateToRaster(
        rainfall.sampleGrid,
        rainfall.peakSamples,
        rainfall.totalSamples,
        grid,
    );
    const classes = classifyRaster(susceptibility, interpolated.peakRainfall, interpolated.total24h);
    const png = encodeRiskPng(classes, grid.width, grid.height);
    const generatedAt = now().toISOString();
    const manifest = {
        generatedAt,
        bounds: [
            [grid.bbox.south, grid.bbox.west],
            [grid.bbox.north, grid.bbox.east],
        ],
        width: grid.width,
        height: grid.height,
        source: "Open-Meteo rainfall + Project NOAH susceptibility",
        type: "estimated",
    };

    await mkdir(outputDir, { recursive: true });
    await writeAtomically(path.join(outputDir, "latest.png"), png);
    await writeAtomically(path.join(outputDir, "latest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
    return manifest;
}

export function startFloodRasterScheduler(config, options = {}) {
    let running = false;
    const intervalMs = config.floodRasterIntervalMs || 30 * 60 * 1000;
    const run = async () => {
        if (running) return;
        running = true;
        try {
            const manifest = await generateLatestRaster(options);
            console.log(`Estimated flood raster generated at ${manifest.generatedAt}.`);
        } catch (error) {
            console.error("Unable to generate estimated flood raster; keeping the last good output.", error);
        } finally {
            running = false;
        }
    };

    void run();
    const interval = setInterval(run, intervalMs);
    return () => clearInterval(interval);
}
