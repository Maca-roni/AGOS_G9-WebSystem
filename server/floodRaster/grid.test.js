import test from "node:test";
import assert from "node:assert/strict";
import { createGrid, getGeoJsonBounds, rasterizeSusceptibility } from "./grid.js";

test("computes GeoJSON bounds and an adaptive grid within the maximum dimension", () => {
    const geoJson = {
        features: [{
            geometry: {
                coordinates: [[[120, 13], [121, 13], [121, 14], [120, 14], [120, 13]]],
            },
        }],
    };
    const bounds = getGeoJsonBounds(geoJson);
    assert.deepEqual(bounds, { west: 120, south: 13, east: 121, north: 14 });

    const grid = createGrid(bounds, 0.0001, 100);
    assert.equal(Math.max(grid.width, grid.height), 100);
    assert.ok(grid.cellSize >= 0.01);
    assert.equal(grid.width * grid.cellSizeLongitude, 1);
    assert.equal(grid.height * grid.cellSizeLatitude, 1);
});

test("rasterizes polygon centers and keeps the highest susceptibility", () => {
    const geoJson = {
        features: [
            {
                type: "Feature",
                properties: { hazard_level: "low" },
                geometry: { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]] },
            },
            {
                type: "Feature",
                properties: { hazard_level: "high" },
                geometry: { type: "Polygon", coordinates: [[[0.5, 0], [1, 0], [1, 1], [0.5, 1], [0.5, 0]]] },
            },
        ],
    };
    const grid = createGrid({ west: 0, south: 0, east: 1, north: 1 }, 0.5);
    const contains = (point, feature) => {
        const ring = feature.geometry.coordinates[0];
        return point[0] >= Math.min(...ring.map((coord) => coord[0]))
            && point[0] <= Math.max(...ring.map((coord) => coord[0]))
            && point[1] >= Math.min(...ring.map((coord) => coord[1]))
            && point[1] <= Math.max(...ring.map((coord) => coord[1]));
    };
    assert.deepEqual([...rasterizeSusceptibility(geoJson, grid, contains)], [1, 3, 1, 3]);
});
