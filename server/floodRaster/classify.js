const HOURLY_THRESHOLDS = [7.5, 15, 30];
const TOTAL_24H_THRESHOLDS = [30, 60, 100];

function metricTier(value, thresholds) {
    if (!Number.isFinite(value) || value < thresholds[0]) return 0;
    if (value < thresholds[1]) return 1;
    if (value <= thresholds[2]) return 2;
    return 3;
}

// Keep these thresholds aligned with client/src/lib/floodRisk.js.
export function getRainTier(peakRainfall, total24h) {
    return Math.max(
        metricTier(peakRainfall, HOURLY_THRESHOLDS),
        metricTier(total24h, TOTAL_24H_THRESHOLDS),
    );
}

export function classifyCell(susceptibility, peakRainfall, total24h) {
    const rainTier = getRainTier(peakRainfall, total24h);
    if (susceptibility <= 0 || rainTier === 0) return 0;

    const score = susceptibility + rainTier;
    if (score >= 5) return 3;
    if (score >= 4) return 2;
    if (score >= 2) return 1;
    return 0;
}

export function classifyRaster(susceptibility, peakRainfall, total24h) {
    if (susceptibility.length !== peakRainfall.length || susceptibility.length !== total24h.length) {
        throw new Error("Raster inputs must have the same number of cells.");
    }

    const classes = new Uint8Array(susceptibility.length);
    for (let index = 0; index < classes.length; index += 1) {
        classes[index] = classifyCell(susceptibility[index], peakRainfall[index], total24h[index]);
    }
    return classes;
}
