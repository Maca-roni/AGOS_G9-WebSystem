import test from "node:test";
import assert from "node:assert/strict";
import { validateFloodReportInput } from "./floodReportsStore.js";

const now = Date.parse("2026-01-01T00:00:00.000Z");
const validReport = {
    level: "Alert",
    lat: 13.75,
    lng: 121.05,
    radiusMeters: 500,
    depthCm: 20,
    expiresAt: new Date(now + 60 * 60 * 1000).toISOString(),
    locationName: "Be\u0007ach Road",
    source: "Resident",
    note: "Flood\u001fwater",
};

test("validates flood report types and strips control characters from text", () => {
    const report = validateFloodReportInput(validReport, { id: "user-1" }, now);
    assert.equal(report.locationName, "Beach Road");
    assert.equal(report.note, "Floodwater");
    assert.equal(report.enteredBy, "user-1");

    assert.throws(
        () => validateFloodReportInput({ ...validReport, lat: "13.75" }, { id: "user-1" }, now),
        (error) => error.status === 400 && Boolean(error.fields.location),
    );
    assert.throws(
        () => validateFloodReportInput({ ...validReport, radiusMeters: 5001 }, { id: "user-1" }, now),
        (error) => error.status === 400 && Boolean(error.fields.radiusMeters),
    );
});

test("rejects unknown fields, unsupported levels, out-of-area coordinates, and oversized text", () => {
    for (const invalid of [
        { ...validReport, admin: true },
        { ...validReport, level: "Extreme" },
        { ...validReport, lat: 14.1 },
        { ...validReport, source: "s".repeat(161) },
    ]) {
        assert.throws(
            () => validateFloodReportInput(invalid, { id: "user-1" }, now),
            (error) => error.status === 400 && Boolean(error.fields),
        );
    }
});
