// Legacy JSON storage used only by the server's deprecated flood-report API.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const storePath = resolve(dirname(fileURLToPath(import.meta.url)), "data", "flood-reports.json");
const FLOOD_LEVELS = ["Evacuate", "Alert", "Monitor"];
const BATANGAS_BOUNDS = {
    minLat: 13.60,
    maxLat: 13.90,
    minLng: 120.90,
    maxLng: 121.20,
};
const MAX_TEXT_LENGTHS = {
    locationName: 160,
    note: 1000,
    source: 160,
};
const FLOOD_REPORT_FIELDS = new Set([
    "level",
    "lat",
    "lng",
    "radiusMeters",
    "depthCm",
    "expiresAt",
    "locationName",
    "source",
    "note",
]);

function validationError(message, fields) {
    const error = new Error(message);
    error.status = 400;
    if (fields) error.fields = fields;
    return error;
}

function validateText(value, field, required = true) {
    if (typeof value !== "string") {
        if (!required && value === undefined) return "";
        throw new Error(`${field} must be a string.`);
    }
    const normalized = value.replace(/[\u0000-\u001f\u007f-\u009f]/g, "").trim();
    if (required && !normalized) throw new Error(`${field} is required.`);
    if (normalized.length > MAX_TEXT_LENGTHS[field]) {
        throw new Error(`${field} must be ${MAX_TEXT_LENGTHS[field]} characters or fewer.`);
    }
    return normalized;
}

export function validateFloodReportInput(body, user, now = Date.now()) {
    if (!body || typeof body !== "object" || Array.isArray(body)) {
        throw validationError("A flood report object is required.");
    }

    const unknownFields = Object.keys(body).filter((field) => !FLOOD_REPORT_FIELDS.has(field));
    if (unknownFields.length) {
        throw validationError("Flood report contains unsupported fields.", {
            unknownFields: `Unsupported fields: ${unknownFields.join(", ")}.`,
        });
    }

    const errors = {};
    if (!FLOOD_LEVELS.includes(body.level)) {
        errors.level = "Level must be Evacuate, Alert, or Monitor.";
    }

    if (typeof body.lat !== "number" || typeof body.lng !== "number"
        || !Number.isFinite(body.lat) || !Number.isFinite(body.lng)
        || body.lat < BATANGAS_BOUNDS.minLat || body.lat > BATANGAS_BOUNDS.maxLat
        || body.lng < BATANGAS_BOUNDS.minLng || body.lng > BATANGAS_BOUNDS.maxLng) {
        errors.location = "The location must be inside the Batangas City area.";
    }

    if (typeof body.radiusMeters !== "number" || !Number.isInteger(body.radiusMeters)
        || body.radiusMeters < 50 || body.radiusMeters > 5000) {
        errors.radiusMeters = "Radius must be an integer from 50 to 5,000 meters.";
    }

    let depthCm;
    if (body.depthCm !== undefined && body.depthCm !== null && body.depthCm !== "") {
        if (typeof body.depthCm !== "number" || !Number.isFinite(body.depthCm)
            || body.depthCm < 0 || body.depthCm > 1000) {
            errors.depthCm = "Depth must be between 0 and 1,000 cm.";
        } else {
            depthCm = body.depthCm;
        }
    }

    const expiresAt = typeof body.expiresAt === "string" ? new Date(body.expiresAt) : null;
    if (!expiresAt || Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= now) {
        errors.expiresAt = "Expiry must be a future date.";
    } else if (expiresAt.getTime() > now + 24 * 60 * 60 * 1000) {
        errors.expiresAt = "Expiry cannot be more than 24 hours from now.";
    }

    const text = {};
    for (const field of ["locationName", "source", "note"]) {
        try {
            text[field] = validateText(body[field], field, field !== "note");
        } catch (error) {
            errors[field] = error.message;
        }
    }
    if (Object.keys(errors).length) {
        throw validationError("Flood report validation failed.", errors);
    }

    return {
        id: randomUUID(),
        locationName: text.locationName,
        lat: body.lat,
        lng: body.lng,
        level: body.level,
        radiusMeters: body.radiusMeters,
        ...(depthCm === undefined ? {} : { depthCm }),
        note: text.note,
        source: text.source,
        enteredBy: user.email || user.id,
        createdAt: new Date(now).toISOString(),
        expiresAt: expiresAt.toISOString(),
        resolved: false,
    };
}

async function ensureStore() {
    await mkdir(dirname(storePath), { recursive: true });
    try {
        await readFile(storePath, "utf8");
    } catch (error) {
        if (error.code !== "ENOENT") throw error;
        await writeFile(storePath, "[]\n", "utf8");
    }
}

export async function readFloodReports() {
    await ensureStore();
    const contents = await readFile(storePath, "utf8");
    const reports = JSON.parse(contents);
    if (!Array.isArray(reports)) throw new Error("Flood report store must contain an array.");
    return reports;
}

export async function writeFloodReports(reports) {
    if (!Array.isArray(reports)) throw new Error("Flood reports must be an array.");
    await ensureStore();
    await writeFile(storePath, `${JSON.stringify(reports, null, 2)}\n`, "utf8");
}

export async function listActiveFloodReports(now = Date.now()) {
    const reports = await readFloodReports();
    return reports.filter((report) => !report.resolved && new Date(report.expiresAt).getTime() > now);
}
