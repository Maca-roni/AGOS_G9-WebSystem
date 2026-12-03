function visitCoordinates(coordinates, visit) {
    if (!Array.isArray(coordinates)) return;
    if (typeof coordinates[0] === "number" && typeof coordinates[1] === "number") {
        visit(coordinates[0], coordinates[1]);
        return;
    }
    coordinates.forEach((child) => visitCoordinates(child, visit));
}

export function getGeoJsonBounds(geoJson) {
    const bounds = {
        west: Infinity,
        south: Infinity,
        east: -Infinity,
        north: -Infinity,
    };

    for (const feature of geoJson.features || []) {
        if (!feature.geometry?.coordinates) continue;
        visitCoordinates(feature.geometry.coordinates, (longitude, latitude) => {
            bounds.west = Math.min(bounds.west, longitude);
            bounds.south = Math.min(bounds.south, latitude);
            bounds.east = Math.max(bounds.east, longitude);
            bounds.north = Math.max(bounds.north, latitude);
        });
    }

    if (!Object.values(bounds).every(Number.isFinite)
        || bounds.east <= bounds.west
        || bounds.north <= bounds.south) {
        throw new Error("The NOAH GeoJSON does not contain valid polygon bounds.");
    }

    return bounds;
}

export function createGrid(bounds, requestedCellSize = 0.0005, maxDimension = 2048) {
    const values = [bounds.west, bounds.south, bounds.east, bounds.north, requestedCellSize, maxDimension];
    if (!values.every(Number.isFinite)
        || bounds.east <= bounds.west
        || bounds.north <= bounds.south
        || requestedCellSize <= 0
        || maxDimension < 1) {
        throw new Error("Invalid flood raster bounds or cell size.");
    }

    const longitudeRange = bounds.east - bounds.west;
    const latitudeRange = bounds.north - bounds.south;
    const longestRange = Math.max(longitudeRange, latitudeRange);
    const cellSize = Math.max(requestedCellSize, longestRange / maxDimension * (1 + Number.EPSILON * 4));
    const width = Math.max(1, Math.ceil(longitudeRange / cellSize));
    const height = Math.max(1, Math.ceil(latitudeRange / cellSize));
    const cellSizeLongitude = longitudeRange / width;
    const cellSizeLatitude = latitudeRange / height;

    return {
        bbox: { ...bounds },
        width,
        height,
        cellSize: Math.max(cellSizeLongitude, cellSizeLatitude),
        cellSizeLongitude,
        cellSizeLatitude,
    };
}

function getFeatureBounds(feature) {
    const bounds = {
        west: Infinity,
        south: Infinity,
        east: -Infinity,
        north: -Infinity,
    };
    visitCoordinates(feature.geometry.coordinates, (longitude, latitude) => {
        bounds.west = Math.min(bounds.west, longitude);
        bounds.south = Math.min(bounds.south, latitude);
        bounds.east = Math.max(bounds.east, longitude);
        bounds.north = Math.max(bounds.north, latitude);
    });
    return bounds;
}

function clampIndex(index, length) {
    return Math.max(0, Math.min(length - 1, index));
}

export function rasterizeSusceptibility(geoJson, grid, booleanPointInPolygon) {
    if (typeof booleanPointInPolygon !== "function") {
        throw new Error("A point-in-polygon function is required.");
    }

    const { bbox, width, height } = grid;
    const binCount = Math.max(32, Math.min(512, Math.ceil(Math.max(width, height) / 4)));
    const bins = Array.from({ length: binCount * binCount }, () => []);
    const levelValues = { low: 1, medium: 2, high: 3 };
    const polygons = [];

    for (const feature of geoJson.features || []) {
        if (!feature.geometry?.coordinates) continue;
        const level = String(feature.properties?.hazard_level || "").toLowerCase();
        const susceptibility = levelValues[level] || 0;
        if (susceptibility === 0) continue;

        const components = feature.geometry.type === "MultiPolygon"
            ? feature.geometry.coordinates.map((coordinates) => ({
                type: "Feature",
                properties: feature.properties,
                geometry: { type: "Polygon", coordinates },
            }))
            : [feature];

        for (const component of components) {
            const componentBounds = getFeatureBounds(component);
            const polygonIndex = polygons.push({
                feature: component,
                bounds: componentBounds,
                susceptibility,
            }) - 1;
            const minColumn = clampIndex(Math.floor((componentBounds.west - bbox.west) / (bbox.east - bbox.west) * binCount), binCount);
            const maxColumn = clampIndex(Math.floor((componentBounds.east - bbox.west) / (bbox.east - bbox.west) * binCount), binCount);
            const minRow = clampIndex(Math.floor((bbox.north - componentBounds.north) / (bbox.north - bbox.south) * binCount), binCount);
            const maxRow = clampIndex(Math.floor((bbox.north - componentBounds.south) / (bbox.north - bbox.south) * binCount), binCount);

            for (let row = minRow; row <= maxRow; row += 1) {
                for (let column = minColumn; column <= maxColumn; column += 1) {
                    bins[row * binCount + column].push(polygonIndex);
                }
            }
        }
    }

    const susceptibility = new Uint8Array(width * height);
    for (let row = 0; row < height; row += 1) {
        const latitude = bbox.north - (row + 0.5) * grid.cellSizeLatitude;
        const binRow = clampIndex(Math.floor((bbox.north - latitude) / (bbox.north - bbox.south) * binCount), binCount);

        for (let column = 0; column < width; column += 1) {
            const longitude = bbox.west + (column + 0.5) * grid.cellSizeLongitude;
            const binColumn = clampIndex(Math.floor((longitude - bbox.west) / (bbox.east - bbox.west) * binCount), binCount);
            const candidates = bins[binRow * binCount + binColumn];
            let highest = 0;

            for (const polygonIndex of candidates) {
                const polygon = polygons[polygonIndex];
                if (polygon.susceptibility <= highest
                    || longitude < polygon.bounds.west
                    || longitude > polygon.bounds.east
                    || latitude < polygon.bounds.south
                    || latitude > polygon.bounds.north) continue;
                if (booleanPointInPolygon([longitude, latitude], polygon.feature)) {
                    highest = polygon.susceptibility;
                }
            }

            susceptibility[row * width + column] = highest;
        }
    }

    return susceptibility;
}
