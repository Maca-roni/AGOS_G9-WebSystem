const EARTH_RADIUS_METERS = 6371000;
const DEGREES_TO_RADIANS = Math.PI / 180;
const RADIANS_TO_DEGREES = 180 / Math.PI;
const OSRM_BASE_URL = "https://router.project-osrm.org";
const RESULT_CACHE_LIMIT = 40;

export const ROUTE_AVOIDANCE_BUFFER_METERS = 100;
export const MAX_OSRM_REQUESTS_PER_DETOUR = 8;

const routeResultCache = new Map();

export function distanceBetweenMeters(first, second) {
    const latitude = (first[0] + second[0]) / 2 * DEGREES_TO_RADIANS;
    const latitudeDelta = (second[0] - first[0]) * DEGREES_TO_RADIANS;
    const longitudeDelta = (second[1] - first[1]) * DEGREES_TO_RADIANS;
    const x = Math.cos(latitude) * longitudeDelta * EARTH_RADIUS_METERS;
    const y = latitudeDelta * EARTH_RADIUS_METERS;
    return Math.hypot(x, y);
}

export function pointToSegmentDistanceMeters(point, start, end) {
    const latitude = point[0] * DEGREES_TO_RADIANS;
    const project = ([pointLatitude, pointLongitude]) => [
        Math.cos(latitude) * (pointLongitude - point[1]) * DEGREES_TO_RADIANS * EARTH_RADIUS_METERS,
        (pointLatitude - point[0]) * DEGREES_TO_RADIANS * EARTH_RADIUS_METERS,
    ];
    const projectedStart = project(start);
    const projectedEnd = project(end);
    const segmentX = projectedEnd[0] - projectedStart[0];
    const segmentY = projectedEnd[1] - projectedStart[1];
    const segmentLengthSquared = segmentX ** 2 + segmentY ** 2;
    if (!segmentLengthSquared) return Math.hypot(...projectedStart);

    const ratio = Math.max(0, Math.min(1, -(
        projectedStart[0] * segmentX + projectedStart[1] * segmentY
    ) / segmentLengthSquared));
    return Math.hypot(
        projectedStart[0] + ratio * segmentX,
        projectedStart[1] + ratio * segmentY,
    );
}

function reportRadius(report, bufferMeters = 0) {
    const radius = Number(report?.radiusMeters);
    if (!Number.isFinite(radius) || radius < 0) return null;
    return radius + bufferMeters;
}

export function isPointInsideReport(point, report, bufferMeters = 0) {
    const center = [Number(report?.lat), Number(report?.lng)];
    const radius = reportRadius(report, bufferMeters);
    if (!Number.isFinite(point?.[0]) || !Number.isFinite(point?.[1])
        || !Number.isFinite(center[0]) || !Number.isFinite(center[1])
        || radius === null) return false;
    return distanceBetweenMeters(point, center) <= radius;
}

export function isReportOnRoute(route, report, bufferMeters = 0) {
    const coordinates = route?.geometry?.coordinates || [];
    const point = [Number(report?.lat), Number(report?.lng)];
    const radius = reportRadius(report, bufferMeters);
    if (!Number.isFinite(point[0]) || !Number.isFinite(point[1]) || radius === null) return false;
    if (coordinates.length === 1) {
        return distanceBetweenMeters([coordinates[0][1], coordinates[0][0]], point) <= radius;
    }

    return coordinates.some((coordinate, index) => {
        const current = [coordinate[1], coordinate[0]];
        if (distanceBetweenMeters(current, point) <= radius) return true;
        const nextCoordinate = coordinates[index + 1];
        if (!nextCoordinate) return false;
        const next = [nextCoordinate[1], nextCoordinate[0]];
        return pointToSegmentDistanceMeters(point, current, next) <= radius;
    });
}

function projectFromCenter(position, center) {
    const centerLatitude = center[0] * DEGREES_TO_RADIANS;
    return [
        Math.cos(centerLatitude) * (position[1] - center[1]) * DEGREES_TO_RADIANS * EARTH_RADIUS_METERS,
        (position[0] - center[0]) * DEGREES_TO_RADIANS * EARTH_RADIUS_METERS,
    ];
}

function unprojectFromCenter(point, center) {
    const centerLatitude = center[0] * DEGREES_TO_RADIANS;
    const longitudeScale = Math.cos(centerLatitude) * EARTH_RADIUS_METERS;
    return [
        center[0] + point[1] / EARTH_RADIUS_METERS * RADIANS_TO_DEGREES,
        center[1] + point[0] / longitudeScale * RADIANS_TO_DEGREES,
    ];
}

function getCircleCrossings(route, report, radiusMeters) {
    const coordinates = route?.geometry?.coordinates || [];
    const center = [Number(report.lat), Number(report.lng)];
    const points = coordinates.map(([longitude, latitude]) => projectFromCenter([latitude, longitude], center));
    const crossings = [];

    for (let index = 0; index < points.length - 1; index += 1) {
        const start = points[index];
        const end = points[index + 1];
        const deltaX = end[0] - start[0];
        const deltaY = end[1] - start[1];
        const a = deltaX ** 2 + deltaY ** 2;
        if (!a) continue;

        const b = 2 * (start[0] * deltaX + start[1] * deltaY);
        const c = start[0] ** 2 + start[1] ** 2 - radiusMeters ** 2;
        const discriminant = b ** 2 - 4 * a * c;
        if (discriminant < -1e-6) continue;

        const root = Math.sqrt(Math.max(0, discriminant));
        [(-b - root) / (2 * a), (-b + root) / (2 * a)]
            .filter((ratio) => ratio >= 0 && ratio <= 1)
            .forEach((ratio) => crossings.push([
                start[0] + ratio * deltaX,
                start[1] + ratio * deltaY,
            ]));
    }

    return crossings;
}

export function generateViaPointCandidates(route, report, bufferedRadiusMeters) {
    const radius = Number(bufferedRadiusMeters);
    if (!Number.isFinite(radius) || radius <= 0) return [];

    const center = [Number(report?.lat), Number(report?.lng)];
    if (!Number.isFinite(center[0]) || !Number.isFinite(center[1])) return [];

    const crossings = getCircleCrossings(route, report, radius);
    let direction;
    if (crossings.length >= 2) {
        direction = [
            crossings[crossings.length - 1][0] - crossings[0][0],
            crossings[crossings.length - 1][1] - crossings[0][1],
        ];
    } else {
        const coordinates = route?.geometry?.coordinates || [];
        if (coordinates.length < 2) return [];
        const first = projectFromCenter([coordinates[0][1], coordinates[0][0]], center);
        const lastCoordinate = coordinates[coordinates.length - 1];
        const last = projectFromCenter([lastCoordinate[1], lastCoordinate[0]], center);
        direction = [last[0] - first[0], last[1] - first[1]];
    }

    const length = Math.hypot(direction[0], direction[1]);
    if (!length) return [];

    const offset = radius * 1.25;
    const perpendicular = [-direction[1] / length, direction[0] / length];
    return [
        {
            side: "left",
            coordinate: unprojectFromCenter(
                [perpendicular[0] * offset, perpendicular[1] * offset],
                center,
            ),
        },
        {
            side: "right",
            coordinate: unprojectFromCenter(
                [-perpendicular[0] * offset, -perpendicular[1] * offset],
                center,
            ),
        },
    ];
}

export function findNearestSafeDestination(destinations, position, reports, bufferMeters = 0) {
    return destinations
        .filter((destination) => reports.every(
            (report) => !isPointInsideReport(destination.position, report, bufferMeters),
        ))
        .map((destination) => ({
            destination,
            distance: position ? distanceBetweenMeters(position, destination.position) : 0,
        }))
        .sort((first, second) => first.distance - second.distance)[0]?.destination ?? null;
}

function reportsHash(reports) {
    return reports
        .map((report, index) => [
            report.id ?? index,
            Number(report.lat),
            Number(report.lng),
            Number(report.radiusMeters),
            report.level,
            report.createdAt,
        ])
        .map((report) => JSON.stringify(report))
        .sort()
        .join("|");
}

function cacheKey(origin, destination, reports, bufferMeters) {
    const roundPosition = (position) => position.map((value) => Number(value).toFixed(5)).join(",");
    return `${roundPosition(origin)}>${roundPosition(destination)}:${bufferMeters}:${reportsHash(reports)}`;
}

function cacheResult(key, result) {
    routeResultCache.set(key, result);
    if (routeResultCache.size > RESULT_CACHE_LIMIT) {
        routeResultCache.delete(routeResultCache.keys().next().value);
    }
    return result;
}

function routeCoordinates(points) {
    return points.map(([latitude, longitude]) => `${longitude},${latitude}`).join(";");
}

function routesFromResponse(data) {
    if (data.code === "NoRoute") return [];
    if (data.code !== "Ok" || !Array.isArray(data.routes)) {
        throw new Error(data.message || `The routing service returned ${data.code || "an invalid response"}.`);
    }
    return data.routes;
}

function sortedRoutes(routes) {
    return [...routes].sort((first, second) => first.duration - second.duration);
}

function routeIsClear(route, reports, bufferMeters) {
    return reports.every((report) => !isReportOnRoute(route, report, bufferMeters));
}

function countIntersectingReports(route, reports, bufferMeters) {
    return reports.filter((report) => isReportOnRoute(route, report, bufferMeters)).length;
}

function makeRouteUrl(points, alternatives) {
    return `${OSRM_BASE_URL}/route/v1/driving/${routeCoordinates(points)}?overview=full&geometries=geojson&alternatives=${alternatives}`;
}

function makeNearestUrl(point) {
    return `${OSRM_BASE_URL}/nearest/v1/driving/${routeCoordinates([point])}?number=1`;
}

export async function findAvoidingRoute({
    origin,
    destination,
    route,
    reports,
    signal,
    fetchImpl = globalThis.fetch,
    bufferMeters = ROUTE_AVOIDANCE_BUFFER_METERS,
}) {
    const key = cacheKey(origin, destination, reports, bufferMeters);
    if (routeResultCache.has(key)) return { ...routeResultCache.get(key), fromCache: true };

    const originInsideReports = reports.filter((report) => isPointInsideReport(origin, report));
    const destinationInsideReports = reports.filter(
        (report) => isPointInsideReport(destination, report, bufferMeters),
    );
    if (destinationInsideReports.length) {
        return cacheResult(key, {
            kind: "destination-inside",
            route: null,
            originInsideReports,
            destinationInsideReports,
            requestCount: 0,
        });
    }

    const blockingReports = reports.filter(
        (report) => !originInsideReports.includes(report) && isReportOnRoute(route, report),
    );
    if (!blockingReports.length) {
        return {
            kind: "no-blocking-hazards",
            route: null,
            originInsideReports,
            destinationInsideReports: [],
            requestCount: 0,
        };
    }

    const avoidanceReports = reports.filter(
        (report) => !originInsideReports.includes(report)
            && (blockingReports.includes(report) || report.level === "Evacuate"),
    );
    let requestCount = 0;

    async function requestJson(url) {
        if (requestCount >= MAX_OSRM_REQUESTS_PER_DETOUR) {
            throw new Error("The detour request limit was reached. Please try again or choose another evacuation center.");
        }
        requestCount += 1;

        let response;
        try {
            response = await fetchImpl(url, { signal });
        } catch (error) {
            if (error.name === "AbortError") throw error;
            throw new Error("Unable to reach the routing service. Check your connection and try again.");
        }
        if (response.status === 429) {
            throw new Error("The routing service is busy. Please try again in a moment.");
        }
        if (!response.ok) {
            throw new Error(`The routing service returned HTTP ${response.status}. Please try again.`);
        }

        try {
            return await response.json();
        } catch {
            throw new Error("The routing service returned an invalid response. Please try again.");
        }
    }

    const alternativeData = await requestJson(makeRouteUrl([origin, destination], 3));
    const safeAlternatives = sortedRoutes(routesFromResponse(alternativeData))
        .filter((candidate) => routeIsClear(candidate, avoidanceReports, bufferMeters));
    if (safeAlternatives.length) {
        return cacheResult(key, {
            kind: "success",
            route: safeAlternatives[0],
            originInsideReports,
            destinationInsideReports: [],
            requestCount,
        });
    }

    const candidates = blockingReports.flatMap((report) => (
        generateViaPointCandidates(route, report, Number(report.radiusMeters) + bufferMeters)
            .map((candidate) => ({ ...candidate, report }))
    ));
    if (!candidates.length) {
        return cacheResult(key, {
            kind: "no-route",
            route: null,
            originInsideReports,
            destinationInsideReports: [],
            requestCount,
        });
    }

    let selectedVias = [];
    let bestRoute = route;
    for (const report of blockingReports.slice(0, 3)) {
        const reportCandidates = candidates.filter((candidate) => candidate.report === report);
        const routeOptions = [];
        for (const candidate of reportCandidates) {
            if (requestCount + 2 > MAX_OSRM_REQUESTS_PER_DETOUR) break;

            const nearestData = await requestJson(makeNearestUrl(candidate.coordinate));
            if (nearestData.code === "NoSegment") continue;
            if (nearestData.code !== "Ok" || !Array.isArray(nearestData.waypoints)) {
                throw new Error(nearestData.message || "The routing service could not snap a detour point to a nearby road.");
            }
            const location = nearestData.waypoints[0]?.location;
            if (!Array.isArray(location) || location.length < 2) continue;
            const snappedCoordinate = [Number(location[1]), Number(location[0])];
            if (isPointInsideReport(snappedCoordinate, report, bufferMeters)) continue;

            const waypointRouteData = await requestJson(makeRouteUrl(
                [origin, ...selectedVias, snappedCoordinate, destination],
                3,
            ));
            const options = routesFromResponse(waypointRouteData);
            options.forEach((option) => {
                if (routeIsClear(option, avoidanceReports, bufferMeters)) {
                    routeOptions.push({ route: option, vias: [...selectedVias, snappedCoordinate] });
                } else {
                    routeOptions.push({
                        route: option,
                        vias: [...selectedVias, snappedCoordinate],
                        remaining: countIntersectingReports(option, avoidanceReports, bufferMeters),
                    });
                }
            });
        }

        const clearOptions = sortedRoutes(routeOptions
            .filter((option) => !option.remaining)
            .map((option) => option.route));
        if (clearOptions.length) {
            return cacheResult(key, {
                kind: "success",
                route: clearOptions[0],
                originInsideReports,
                destinationInsideReports: [],
                requestCount,
            });
        }

        const nextBest = routeOptions
            .filter((option) => option.route)
            .sort((first, second) => first.remaining - second.remaining
                || first.route.duration - second.route.duration)[0];
        if (!nextBest || nextBest.remaining > countIntersectingReports(bestRoute, avoidanceReports, bufferMeters)) {
            continue;
        }
        bestRoute = nextBest.route;
        selectedVias = nextBest.vias;
    }

    if (routeIsClear(bestRoute, avoidanceReports, bufferMeters)) {
        return cacheResult(key, {
            kind: "success",
            route: bestRoute,
            originInsideReports,
            destinationInsideReports: [],
            requestCount,
        });
    }

    return cacheResult(key, {
        kind: "no-route",
        route: null,
        originInsideReports,
        destinationInsideReports: [],
        requestCount,
    });
}
