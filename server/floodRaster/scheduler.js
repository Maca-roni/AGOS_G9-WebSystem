import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildPreparedRaster, persistPreparedRaster } from "./prepare.js";
import { classifyRaster } from "./classify.js";
import { fetchRainfall, interpolateToRaster } from "./rainfall.js";
import { encodeRiskPng } from "./render.js";

const FLOOD_RASTER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../data/flood-raster");
const FLOOD_RASTER_SOURCE = path.resolve(FLOOD_RASTER_DIR, "../../../client/public/data/batangas-flood-25yr.geojson");

async function writeAtomically(destination, contents) {
    const temporaryPath = `${destination}.${process.pid}.${randomUUID()}.tmp`;
    try {
        await writeFile(temporaryPath, contents);
        await rename(temporaryPath, destination);
    } catch (error) {
        await rm(temporaryPath, { force: true }).catch(() => {});
        throw error;
    }
}

async function persistRaster(outputDir, raster) {
    await mkdir(outputDir, { recursive: true });
    await writeAtomically(path.join(outputDir, "latest.png"), raster.png);
    await writeAtomically(
        path.join(outputDir, "latest.json"),
        `${JSON.stringify(raster.manifest, null, 2)}\n`,
    );
}

async function readLatestRaster(outputDir) {
    const [manifestContent, png] = await Promise.all([
        readFile(path.join(outputDir, "latest.json"), "utf8"),
        readFile(path.join(outputDir, "latest.png")),
    ]);
    const manifest = JSON.parse(manifestContent);
    if (manifest.type !== "estimated" || !Buffer.isBuffer(png)) {
        throw new Error("Stored estimated flood raster is invalid.");
    }
    return { manifest, png };
}

async function readPreparedRaster(outputDir) {
    const [metadataContent, susceptibility] = await Promise.all([
        readFile(path.join(outputDir, "grid-meta.json"), "utf8"),
        readFile(path.join(outputDir, "susceptibility.bin")),
    ]);
    const metadata = JSON.parse(metadataContent);
    const cellCount = metadata.width * metadata.height;
    if (!Number.isInteger(cellCount) || cellCount < 1 || susceptibility.length !== cellCount) {
        throw new Error("Prepared susceptibility raster does not match its grid metadata.");
    }
    return { metadata, susceptibility };
}

function createNoRainRaster(preparedRaster, now) {
    const { metadata } = preparedRaster;
    const manifest = {
        generatedAt: now().toISOString(),
        bounds: [
            [metadata.bbox.south, metadata.bbox.west],
            [metadata.bbox.north, metadata.bbox.east],
        ],
        width: metadata.width,
        height: metadata.height,
        source: "Project NOAH susceptibility; rainfall data unavailable",
        type: "estimated",
        status: "no-rain-data",
    };
    return {
        manifest,
        png: encodeRiskPng(new Uint8Array(metadata.width * metadata.height), metadata.width, metadata.height),
    };
}

export async function generateLatestRaster({
    outputDir = FLOOD_RASTER_DIR,
    preparedRaster = null,
    fetchRainfallImpl = fetchRainfall,
    weatherCache = null,
    now = () => new Date(),
} = {}) {
    const prepared = preparedRaster || await readPreparedRaster(outputDir);
    const { metadata: grid, susceptibility } = prepared;
    const rainfall = await fetchRainfallImpl({ bbox: grid.bbox, weatherCache });
    const interpolated = interpolateToRaster(
        rainfall.sampleGrid,
        rainfall.peakSamples,
        rainfall.totalSamples,
        grid,
    );
    const classes = classifyRaster(susceptibility, interpolated.peakRainfall, interpolated.total24h);
    const sourceLabel = rainfall.source === "met.no"
        ? "MET Norway rainfall + Project NOAH susceptibility"
        : rainfall.stale
            ? "Cached rainfall + Project NOAH susceptibility"
            : "Open-Meteo rainfall + Project NOAH susceptibility";
    const manifest = {
        generatedAt: now().toISOString(),
        bounds: [
            [grid.bbox.south, grid.bbox.west],
            [grid.bbox.north, grid.bbox.east],
        ],
        width: grid.width,
        height: grid.height,
        source: sourceLabel,
        type: "estimated",
        ...(rainfall.partial ? { partial: true } : {}),
    };

    return { manifest, png: encodeRiskPng(classes, grid.width, grid.height) };
}

export function startFloodRasterScheduler(config, {
    outputDir = FLOOD_RASTER_DIR,
    sourcePath = FLOOD_RASTER_SOURCE,
    fetchRainfallImpl = fetchRainfall,
    weatherCache = null,
    now = () => new Date(),
} = {}) {
    let latestRaster = null;
    let preparedRaster = null;
    let running = false;
    let refreshPromise = null;
    let stopped = false;
    const intervalMs = config.floodRasterIntervalMs || 60 * 60 * 1000;

    async function publishRaster(raster) {
        latestRaster = raster;
        try {
            await persistRaster(outputDir, raster);
        } catch (error) {
            console.error("Unable to persist estimated flood raster; serving the in-memory copy.", error);
        }
    }

    async function loadPrepared() {
        try {
            preparedRaster = await readPreparedRaster(outputDir);
            return;
        } catch (error) {
            if (error.code !== "ENOENT") {
                console.warn("Prepared flood raster is missing or invalid; rebuilding from the NOAH GeoJSON.", error);
            }
        }

        preparedRaster = await buildPreparedRaster({ sourcePath });
        try {
            await persistPreparedRaster(preparedRaster, outputDir);
        } catch (error) {
            console.error("Unable to persist prepared flood raster; retaining the in-memory copy.", error);
        }
    }

    function refresh() {
        if (running || stopped || !preparedRaster) return refreshPromise;
        running = true;
        refreshPromise = (async () => {
            try {
                const raster = await generateLatestRaster({
                    preparedRaster,
                    fetchRainfallImpl,
                    weatherCache,
                    now,
                });
                await publishRaster(raster);
                console.log(`Estimated flood raster generated at ${raster.manifest.generatedAt}.`);
            } catch (error) {
                console.error("Unable to refresh estimated flood raster; serving the last good raster.", error);
                if (!latestRaster) await publishRaster(createNoRainRaster(preparedRaster, now));
            } finally {
                running = false;
                refreshPromise = null;
            }
        })();
        return refreshPromise;
    }

    const ready = (async () => {
        try {
            try {
                latestRaster = await readLatestRaster(outputDir);
            } catch (error) {
                if (error.code !== "ENOENT") {
                    console.warn("Unable to load the previous estimated flood raster.", error);
                }
            }
            await loadPrepared();
            if (!latestRaster) await publishRaster(createNoRainRaster(preparedRaster, now));
            void refresh();
        } catch (error) {
            console.error("Unable to initialize the estimated flood raster.", error);
        }
    })();

    const interval = setInterval(() => {
        void ready.then(refresh);
    }, intervalMs);

    return {
        ready,
        getLatestRaster: () => latestRaster,
        stop: async () => {
            stopped = true;
            clearInterval(interval);
            await refreshPromise;
        },
    };
}
