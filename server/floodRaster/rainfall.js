const OPEN_METEO_URL = "https://api.open-meteo.com/v1/forecast";
const HOUR_MS = 60 * 60 * 1000;

function positiveNumber(value, fallback) {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? number : fallback;
}

function parseUtcTime(value) {
    if (typeof value !== "string") return NaN;
    return Date.parse(/[zZ]|[+-]\d{2}:\d{2}$/.test(value) ? value : `${value}Z`);
}

function getRetryDelay(response, attempt) {
    const retryAfter = response.headers?.get("retry-after");
    const seconds = Number(retryAfter);
    const retryAt = Date.parse(retryAfter || "");
    const requestedDelay = Number.isFinite(seconds)
        ? seconds * 1000
        : Number.isFinite(retryAt)
            ? retryAt - Date.now()
            : 1000 * (attempt + 1);
    return Math.max(1000, Math.min(60 * 1000, requestedDelay));
}

async function fetchBatch(url, fetchImpl, sleepImpl) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
        const response = await fetchImpl(url, { signal: AbortSignal.timeout(20000) });
        if (response.status !== 429 || attempt === 2) return response;
        const delay = getRetryDelay(response, attempt);
        await response.body?.cancel();
        await sleepImpl(delay);
    }
}

export function computeRainMetrics(hourly, now = Date.now()) {
    const times = hourly?.time;
    const precipitation = hourly?.precipitation;
    if (!Array.isArray(times) || !Array.isArray(precipitation) || times.length !== precipitation.length) {
        throw new Error("Open-Meteo returned invalid hourly precipitation data.");
    }

    const values = times.map((time, index) => ({
        timestamp: parseUtcTime(time),
        value: precipitation[index],
    })).filter((item) => item.value !== null
        && Number.isFinite(item.timestamp)
        && Number.isFinite(item.value));
    const past24Hours = values.filter((item) => item.timestamp <= now).slice(-24);
    if (past24Hours.length < 24) {
        throw new Error("Open-Meteo returned fewer than 24 recent hourly precipitation values.");
    }
    const nextHour = values.filter((item) => item.timestamp > now && item.timestamp <= now + HOUR_MS * 1.5);
    const peakRainfall = Math.max(...past24Hours.map((item) => item.value), ...nextHour.map((item) => item.value));

    return {
        peakRainfall,
        total24h: past24Hours.reduce((sum, item) => sum + item.value, 0),
    };
}

export function createSampleGrid(bbox, spacing = 0.05) {
    const step = positiveNumber(spacing, 0.05);
    const width = Math.max(2, Math.ceil((bbox.east - bbox.west) / step) + 1);
    const height = Math.max(2, Math.ceil((bbox.north - bbox.south) / step) + 1);

    return {
        bbox: { ...bbox },
        width,
        height,
        stepLongitude: (bbox.east - bbox.west) / (width - 1),
        stepLatitude: (bbox.north - bbox.south) / (height - 1),
    };
}

export function interpolateBilinear(values, width, height, x, y) {
    if (values.length !== width * height || width < 1 || height < 1) {
        throw new Error("Invalid sample grid for bilinear interpolation.");
    }
    const clampedX = Math.max(0, Math.min(width - 1, x));
    const clampedY = Math.max(0, Math.min(height - 1, y));
    const x0 = Math.floor(clampedX);
    const y0 = Math.floor(clampedY);
    const x1 = Math.min(width - 1, x0 + 1);
    const y1 = Math.min(height - 1, y0 + 1);
    const xWeight = clampedX - x0;
    const yWeight = clampedY - y0;
    const topLeft = values[y0 * width + x0];
    const topRight = values[y0 * width + x1];
    const bottomLeft = values[y1 * width + x0];
    const bottomRight = values[y1 * width + x1];
    const top = topLeft + (topRight - topLeft) * xWeight;
    const bottom = bottomLeft + (bottomRight - bottomLeft) * xWeight;
    return top + (bottom - top) * yWeight;
}

export function interpolateToRaster(sampleGrid, peakSamples, totalSamples, rasterGrid) {
    const { bbox, width, height, stepLongitude, stepLatitude } = sampleGrid;
    const peakRainfall = new Float32Array(rasterGrid.width * rasterGrid.height);
    const total24h = new Float32Array(rasterGrid.width * rasterGrid.height);

    for (let row = 0; row < rasterGrid.height; row += 1) {
        const latitude = rasterGrid.bbox.north - (row + 0.5) * rasterGrid.cellSizeLatitude;
        const y = (bbox.north - latitude) / stepLatitude;
        for (let column = 0; column < rasterGrid.width; column += 1) {
            const longitude = rasterGrid.bbox.west + (column + 0.5) * rasterGrid.cellSizeLongitude;
            const x = (longitude - bbox.west) / stepLongitude;
            const index = row * rasterGrid.width + column;
            peakRainfall[index] = interpolateBilinear(peakSamples, width, height, x, y);
            total24h[index] = interpolateBilinear(totalSamples, width, height, x, y);
        }
    }

    return { peakRainfall, total24h };
}

export async function fetchRainfall({
    bbox,
    spacing = 0.05,
    batchSize = 200,
    fetchImpl = globalThis.fetch,
    sleepImpl = (delay) => new Promise((resolve) => setTimeout(resolve, delay)),
    now = Date.now(),
} = {}) {
    if (typeof fetchImpl !== "function") throw new Error("Fetch is not available for Open-Meteo requests.");
    const sampleGrid = createSampleGrid(bbox, spacing);
    const coordinates = [];

    for (let row = 0; row < sampleGrid.height; row += 1) {
        const latitude = bbox.north - row * sampleGrid.stepLatitude;
        for (let column = 0; column < sampleGrid.width; column += 1) {
            coordinates.push({
                latitude,
                longitude: bbox.west + column * sampleGrid.stepLongitude,
            });
        }
    }

    const peakSamples = new Float32Array(coordinates.length);
    const totalSamples = new Float32Array(coordinates.length);
    const safeBatchSize = Math.floor(positiveNumber(batchSize, 40));

    for (let offset = 0; offset < coordinates.length; offset += safeBatchSize) {
        const batch = coordinates.slice(offset, offset + safeBatchSize);
        const params = new URLSearchParams({
            latitude: batch.map((point) => point.latitude.toFixed(5)).join(","),
            longitude: batch.map((point) => point.longitude.toFixed(5)).join(","),
            hourly: "precipitation",
            past_hours: "24",
            forecast_hours: "1",
            timezone: "GMT",
        });
        const response = await fetchBatch(`${OPEN_METEO_URL}?${params}`, fetchImpl, sleepImpl);
        if (!response.ok) throw new Error(`Open-Meteo request failed with status ${response.status}.`);
        const payload = await response.json();
        const locations = Array.isArray(payload) ? payload : [payload];
        if (locations.length !== batch.length) {
            throw new Error("Open-Meteo returned an unexpected number of locations.");
        }

        locations.forEach((location, index) => {
            const metrics = computeRainMetrics(location.hourly, now);
            peakSamples[offset + index] = metrics.peakRainfall;
            totalSamples[offset + index] = metrics.total24h;
        });
    }

    return { sampleGrid, peakSamples, totalSamples };
}
