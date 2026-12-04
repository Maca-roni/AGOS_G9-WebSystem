import { describe, expect, it } from "vitest";
import {
    distanceBetweenMeters,
    findAvoidingRoute,
    findNearestSafeDestination,
    generateViaPointCandidates,
    isPointInsideReport,
    isReportOnRoute,
    ROUTE_AVOIDANCE_BUFFER_METERS,
} from "./routeAvoidance";

const report = { id: "alert-1", lat: 0, lng: 0, radiusMeters: 100, level: "Alert" };
const latitudeAtMeters = (meters) => meters / 6371000 * 180 / Math.PI;

function routeAtOffset(meters) {
    const latitude = latitudeAtMeters(meters);
    return {
        geometry: {
            coordinates: [
                [-0.002, latitude],
                [0.002, latitude],
            ],
        },
    };
}

describe("route hazard geometry", () => {
    it("detects a route passing through a report circle", () => {
        expect(isReportOnRoute(routeAtOffset(0), report)).toBe(true);
    });

    it("treats a tangent as an intersection but allows a nearby miss", () => {
        expect(isReportOnRoute(routeAtOffset(100), report)).toBe(true);
        expect(isReportOnRoute(routeAtOffset(110), report)).toBe(false);
    });

    it("applies the configurable safety buffer to route checks", () => {
        expect(isReportOnRoute(routeAtOffset(150), report)).toBe(false);
        expect(isReportOnRoute(routeAtOffset(150), report, ROUTE_AVOIDANCE_BUFFER_METERS)).toBe(true);
    });

    it("generates via-points on both sides at 1.25 times the buffered radius", () => {
        const bufferedRadius = report.radiusMeters + ROUTE_AVOIDANCE_BUFFER_METERS;
        const candidates = generateViaPointCandidates(routeAtOffset(0), report, bufferedRadius);
        expect(candidates.map(({ side }) => side)).toEqual(["left", "right"]);
        expect(candidates[0].coordinate[0]).toBeGreaterThan(0);
        expect(candidates[1].coordinate[0]).toBeLessThan(0);
        expect(distanceBetweenMeters([report.lat, report.lng], candidates[0].coordinate))
            .toBeCloseTo(bufferedRadius * 1.25, 0);
    });

    it("uses a snapped via-point when OSRM alternatives still cross the hazard", async () => {
        const detour = routeAtOffset(250);
        const candidates = generateViaPointCandidates(routeAtOffset(0), report, 200);
        let routeRequests = 0;
        let nearestRequests = 0;
        const fetchImpl = async (url) => {
            if (url.includes("/nearest/")) {
                const { coordinate: [latitude, longitude] } = candidates[nearestRequests];
                nearestRequests += 1;
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({
                        code: "Ok",
                        waypoints: [{
                            location: [longitude, latitude],
                        }],
                    }),
                };
            }

            routeRequests += 1;
            return {
                ok: true,
                status: 200,
                json: async () => ({
                    code: "Ok",
                    routes: [routeRequests === 1 ? routeAtOffset(0) : detour],
                }),
            };
        };
        const result = await findAvoidingRoute({
            origin: [0, -0.003],
            destination: [0, 0.003],
            route: routeAtOffset(0),
            reports: [{ ...report, id: "mocked-route-detour" }],
            fetchImpl,
        });

        expect(result.kind).toBe("success");
        expect(result.requestCount).toBe(5);
        expect(nearestRequests).toBe(2);
        expect(routeRequests).toBe(3);
        expect(isReportOnRoute(result.route, report, ROUTE_AVOIDANCE_BUFFER_METERS)).toBe(false);
    });

    it("never exceeds eight OSRM requests when handling multiple circles", async () => {
        const route = {
            geometry: {
                coordinates: [[-0.002, 0], [0.002, 0]],
            },
        };
        const reports = [-0.0012, 0, 0.0012].map((longitude, index) => ({
            ...report,
            id: `blocking-${index}`,
            lng: longitude,
            radiusMeters: 30,
        }));
        let requestCount = 0;
        const fetchImpl = async (url) => {
            requestCount += 1;
            const nearestPath = url.includes("/nearest/")
                ? url.split("/driving/")[1].split("?")[0]
                : null;
            if (nearestPath) expect(nearestPath.split(";")).toHaveLength(1);
            const nearestCoordinate = nearestPath ? nearestPath.split(",").map(Number) : null;
            return {
                ok: true,
                status: 200,
                json: async () => (url.includes("/nearest/")
                    ? { code: "Ok", waypoints: [{ location: nearestCoordinate }] }
                    : { code: "Ok", routes: [route] }),
            };
        };
        const result = await findAvoidingRoute({
            origin: [0, -0.003],
            destination: [0, 0.003],
            route,
            reports,
            fetchImpl,
        });

        expect(result.kind).toBe("no-route");
        expect(requestCount).toBeLessThanOrEqual(8);
        expect(result.requestCount).toBe(requestCount);
    });

    it("detects a destination inside a report and recommends the nearest safe center", async () => {
        const destinations = [
            { id: "inside", position: [latitudeAtMeters(30), 0] },
            { id: "near-safe", position: [0, 0.003] },
            { id: "far-safe", position: [0, 0.01] },
        ];
        expect(isPointInsideReport(destinations[0].position, report)).toBe(true);
        expect(findNearestSafeDestination(destinations, [0, 0], [report])).toEqual(destinations[1]);

        const result = await findAvoidingRoute({
            origin: [0, -0.003],
            destination: destinations[0].position,
            route: routeAtOffset(0),
            reports: [report],
            fetchImpl: () => {
                throw new Error("Destination containment should not request a route.");
            },
        });
        expect(result.kind).toBe("destination-inside");
        expect(result.requestCount).toBe(0);
    });

    it("ignores the circle containing the user's starting position", async () => {
        const result = await findAvoidingRoute({
            origin: [0, 0],
            destination: [0, 0.003],
            route: routeAtOffset(0),
            reports: [report],
            fetchImpl: () => {
                throw new Error("A hazard containing the origin should not be routed around.");
            },
        });

        expect(result.kind).toBe("no-blocking-hazards");
        expect(result.originInsideReports).toEqual([report]);
        expect(result.requestCount).toBe(0);
    });
});
