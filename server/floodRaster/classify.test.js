import test from "node:test";
import assert from "node:assert/strict";
import { classifyCell, classifyRaster, getRainTier } from "./classify.js";

test("rainfall tiers use the hourly and 24-hour thresholds", () => {
    assert.deepEqual([
        getRainTier(7.49, 29.99),
        getRainTier(7.5, 0),
        getRainTier(15, 0),
        getRainTier(30, 0),
        getRainTier(30.01, 0),
        getRainTier(0, 100),
        getRainTier(0, 100.01),
    ], [0, 1, 2, 2, 3, 2, 3]);
});

test("dry day and cells outside NOAH susceptibility remain transparent", () => {
    assert.equal(classifyCell(3, 0, 0), 0);
    assert.equal(classifyCell(0, 45, 120), 0);
});

test("susceptibility and rainfall tiers combine into discrete risk classes", () => {
    assert.deepEqual([
        classifyCell(1, 7.5, 0),
        classifyCell(1, 15, 0),
        classifyCell(2, 15, 0),
        classifyCell(3, 7.5, 0),
        classifyCell(3, 30.01, 0),
    ], [1, 1, 2, 2, 3]);
});

test("classifies arrays into a byte raster and rejects mismatched grids", () => {
    assert.deepEqual(
        [...classifyRaster(new Uint8Array([0, 1, 3]), new Float32Array([50, 7.5, 0]), new Float32Array([0, 0, 0]))],
        [0, 1, 0],
    );
    assert.throws(() => classifyRaster([1], [], []), /same number of cells/);
});
