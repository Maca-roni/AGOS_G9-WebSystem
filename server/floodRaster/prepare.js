import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { booleanPointInPolygon } from "@turf/boolean-point-in-polygon";
import { loadConfig } from "../config.js";
import { createGrid, getGeoJsonBounds, rasterizeSusceptibility } from "./grid.js";

const SERVER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_SOURCE = path.resolve(SERVER_DIR, "../client/public/data/batangas-flood-25yr.geojson");
const DEFAULT_OUTPUT = path.resolve(SERVER_DIR, "data/flood-raster");
const config = loadConfig();

async function writeAtomically(destination, contents) {
    const temporaryPath = `${destination}.${process.pid}.tmp`;
    try {
        await writeFile(temporaryPath, contents);
        await rename(temporaryPath, destination);
    } catch (error) {
        await rm(temporaryPath, { force: true });
        throw error;
    }
}

export async function buildPreparedRaster({
    sourcePath = DEFAULT_SOURCE,
    cellSize = config.floodRasterCellSize,
} = {}) {
    const geoJson = JSON.parse(await readFile(sourcePath, "utf8"));
    if (!Array.isArray(geoJson.features)) throw new Error("The NOAH GeoJSON must be a FeatureCollection.");
    const bbox = getGeoJsonBounds(geoJson);
    const grid = createGrid(bbox, cellSize);
    const susceptibility = rasterizeSusceptibility(geoJson, grid, booleanPointInPolygon);

    return {
        metadata: {
            bbox,
            width: grid.width,
            height: grid.height,
            cellSize: grid.cellSize,
            cellSizeLongitude: grid.cellSizeLongitude,
            cellSizeLatitude: grid.cellSizeLatitude,
        },
        susceptibility: Buffer.from(susceptibility),
    };
}

export async function persistPreparedRaster(preparedRaster, outputDir = DEFAULT_OUTPUT) {
    await mkdir(outputDir, { recursive: true });
    await writeAtomically(path.join(outputDir, "susceptibility.bin"), preparedRaster.susceptibility);
    await writeAtomically(
        path.join(outputDir, "grid-meta.json"),
        `${JSON.stringify(preparedRaster.metadata, null, 2)}\n`,
    );
}

export async function prepareRaster({
    sourcePath = DEFAULT_SOURCE,
    outputDir = DEFAULT_OUTPUT,
    cellSize = config.floodRasterCellSize,
} = {}) {
    const preparedRaster = await buildPreparedRaster({ sourcePath, cellSize });
    await persistPreparedRaster(preparedRaster, outputDir);
    return preparedRaster.metadata;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    try {
        const metadata = await prepareRaster();
        console.log(`Prepared ${metadata.width}x${metadata.height} NOAH susceptibility cells.`);
    } catch (error) {
        console.error("Unable to prepare the NOAH susceptibility raster.", error);
        process.exitCode = 1;
    }
}
