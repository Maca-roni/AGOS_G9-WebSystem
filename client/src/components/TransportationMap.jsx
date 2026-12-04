import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { LocateFixed } from "lucide-react";
import { useUserLocation } from "../contexts/LocationContext";
import {
    distanceBetweenMeters,
    findAvoidingRoute,
    findNearestSafeDestination,
    isPointInsideReport,
    isReportOnRoute,
    ROUTE_AVOIDANCE_BUFFER_METERS,
} from "../lib/routeAvoidance";

const EMPTY_DESTINATIONS = [];

const destinationIcon = L.divIcon({
    className: "transport-destination-marker",
    html: '<span style="display:grid;place-items:center;width:28px;height:28px;border:3px solid white;border-radius:999px;background:#2e9eac;color:white;font-size:16px;font-weight:700;box-shadow:0 2px 6px rgba(0,0,0,.35)">⌂</span>',
    iconSize: [28, 28],
    iconAnchor: [14, 14],
});

const recommendedDestinationIcon = L.divIcon({
    className: "transport-destination-marker transport-destination-marker-recommended",
    html: '<span style="display:grid;place-items:center;width:32px;height:32px;border:3px solid white;border-radius:999px;background:#16a34a;color:white;font-size:17px;font-weight:700;box-shadow:0 0 0 3px #16a34a,0 2px 6px rgba(0,0,0,.35)">⌂</span>',
    iconSize: [32, 32],
    iconAnchor: [16, 16],
});

function formatPht(value) {
    return new Intl.DateTimeFormat("en-PH", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "Asia/Manila",
    }).format(new Date(value));
}

function createRoutePopup(route) {
    const root = document.createElement("div");
    const title = document.createElement("strong");
    title.textContent = `${route.code} · ${route.name}`;
    root.appendChild(title);
    const addField = (label, value) => {
        const field = document.createElement("p");
        const labelElement = document.createElement("strong");
        labelElement.textContent = `${label}: `;
        field.append(labelElement, document.createTextNode(value));
        root.appendChild(field);
    };
    addField("Type", route.routeType);
    addField("Status", route.effectiveStatus);
    addField("Reason", route.effectiveReason);
    addField("Updated", `${formatPht(route.updatedAt)} PHT`);
    return root;
}

const routeColors = {
    safe: "#16a34a",
    monitor: "#eab308",
    affected: "#f97316",
    evacuate: "#dc2626",
};

const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_PREFIX = "transport_routes_";

function getDestinationSignature(destinations) {
    return JSON.stringify(
        destinations
            .map(({ id, position }) => [id, position[0], position[1]])
            .sort((first, second) => String(first[0]).localeCompare(String(second[0]))),
    );
}

function getCacheKey(position, destinations) {
    const lat = Number(position[0]).toFixed(3);
    const lng = Number(position[1]).toFixed(3);
    return `${lat},${lng}_${getDestinationSignature(destinations)}`;
}

function saveSortedCache(position, centers, sortedDestinations) {
    if (typeof sessionStorage === "undefined") return;
    try {
        const key = `${CACHE_PREFIX}${getCacheKey(position, centers)}`;
        const payload = JSON.stringify({
            timestamp: Date.now(),
            position,
            destinationSignature: getDestinationSignature(centers),
            destinations: sortedDestinations,
            data: sortedDestinations,
        });
        sessionStorage.setItem(key, payload);
        sessionStorage.setItem("transport_last_pos_key", key);
    } catch {
        // Ignore potential sessionStorage quota errors
    }
}

function getCachedSorted(position, centers) {
    if (typeof sessionStorage === "undefined") return null;
    try {
        const key = `${CACHE_PREFIX}${getCacheKey(position, centers)}`;
        const raw = sessionStorage.getItem(key);
        if (!raw) return null;
        const entry = JSON.parse(raw);
        if (
            !entry ||
            Date.now() - entry.timestamp > CACHE_TTL_MS ||
            entry.destinationSignature !== getDestinationSignature(centers)
        ) {
            sessionStorage.removeItem(key);
            return null;
        }
        return entry.destinations || entry.data || null;
    } catch {
        return null;
    }
}

function createDestinationPopup(destination) {
    const root = document.createElement("div");
    const title = document.createElement("strong");
    title.textContent = destination.name;
    root.appendChild(title);
    if (destination.address) {
        const address = document.createElement("p");
        address.textContent = destination.address;
        root.appendChild(address);
    }
    if (Number.isFinite(destination.capacity) && Number.isFinite(destination.occupied)) {
        const capacity = document.createElement("p");
        capacity.textContent = `Occupancy: ${destination.occupied} / ${destination.capacity}`;
        root.appendChild(capacity);
    }
    return root;
}

function createFloodReportPopup(report) {
    const root = document.createElement("div");
    const addField = (label, value) => {
        const field = document.createElement("p");
        const labelElement = document.createElement("strong");
        labelElement.textContent = `${label}: `;
        field.append(labelElement, document.createTextNode(value));
        root.appendChild(field);
    };
    addField("Location", report.locationName);
    addField("Level", report.level);
    if (report.depthCm !== undefined && report.depthCm !== null) addField("Depth", `${report.depthCm} cm`);
    addField("Note", report.note || "None");
    addField("Source", report.source);
    addField("Updated", `${formatPht(report.createdAt)} PHT`);
    return root;
}

function reportKey(report) {
    return report.id ?? `${report.lat},${report.lng},${report.radiusMeters},${report.level}`;
}

function getRouteStatus(route, floodReports, ignoredReports = []) {
    const ignoredReportKeys = new Set(ignoredReports.map(reportKey));
    const intersectingReports = floodReports
        .filter((report) => !ignoredReportKeys.has(reportKey(report)) && isReportOnRoute(route, report))
        .sort((first, second) => {
            const severity = { Evacuate: 2, Alert: 1, Monitor: 1 };
            return (severity[second.level] || 0) - (severity[first.level] || 0)
                || new Date(second.createdAt) - new Date(first.createdAt);
        });
    const worst = intersectingReports[0];
    if (!worst) {
        return {
            status: "Safe",
            duration: route?.duration ?? null,
            distance: route?.distance ?? null,
            report: null,
            reports: [],
        };
    }
    return {
        status: worst.level === "Evacuate" ? "Suspended" : "Affected",
        duration: route.duration,
        distance: route.distance,
        report: worst,
        reports: intersectingReports,
    };
}

function TransportationMap({
    destinations = EMPTY_DESTINATIONS,
    onDestinationsSorted,
    requestedDestinationId,
    onDestinationSelected,
    floodReports = [],
    onRouteStatusChange,
    localRoutes = [],
    requestedLocalRouteId,
    highlightedDestinationId,
}) {
    const {
        coords,
        status: userLocationStatus,
        requestLocation,
    } = useUserLocation();
    const mapElement = useRef(null);
    const mapInstance = useRef(null);
    const locationMarker = useRef(null);
    const accuracyCircle = useRef(null);
    const routeLine = useRef(null);
    const originalRouteLine = useRef(null);
    const destinationMarkers = useRef(new Map());
    const userPosition = useRef(null);
    const selectedDestination = useRef(null);
    const routeRequestId = useRef(0);
    const routeAbortController = useRef(null);
    const detourAbortController = useRef(null);
    const routeData = useRef(new Map());
    const floodReportsRef = useRef(floodReports);
    const floodReportCircles = useRef([]);
    const localRouteLayers = useRef(new Map());
    const locationUpdateTimer = useRef(null);
    const lastRoutedPosition = useRef(null);
    const isFirstFix = useRef(true);
    const baseRoute = useRef(null);
    const displayedRoute = useRef(null);
    const detourInfo = useRef({
        isDetour: false,
        detourLoading: false,
        detourMessage: "",
        warning: "",
        detourCost: "",
        showOriginalRoute: false,
        recommendedDestination: null,
        ignoredReports: [],
    });
    const [locationStatus, setLocationStatus] = useState("");

    useEffect(() => {
        floodReportsRef.current = floodReports;
    }, [floodReports]);

    async function fetchRoadRoute(position, destination, signal) {
        const [latitude, longitude] = position;
        const [destinationLatitude, destinationLongitude] = destination.position;
        const response = await fetch(`https://router.project-osrm.org/route/v1/driving/${longitude},${latitude};${destinationLongitude},${destinationLatitude}?overview=full&geometries=geojson`, { signal });
        const data = await response.json();
        if (!response.ok || data.code !== "Ok" || !data.routes?.[0]) throw new Error(`No road route was found to ${destination.name}.`);
        return data.routes[0];
    }

    async function fetchRoadTable(position, signal) {
        const [latitude, longitude] = position;
        const coordinates = [
            `${longitude},${latitude}`,
            ...destinations.map((d) => `${d.position[1]},${d.position[0]}`),
        ].join(";");
        const response = await fetch(
            `https://router.project-osrm.org/table/v1/driving/${coordinates}?sources=0&annotations=duration,distance`,
            { signal }
        );
        const data = await response.json();
        if (!response.ok || data.code !== "Ok") throw new Error("Unable to fetch road travel time table.");
        return data;
    }

    function clearRoute() {
        routeLine.current?.remove();
        routeLine.current = null;
        displayedRoute.current = null;
    }

    function clearOriginalRoute() {
        originalRouteLine.current?.remove();
        originalRouteLine.current = null;
    }

    function drawRoute(route) {
        clearRoute();
        const positions = route.geometry.coordinates.map(([routeLongitude, routeLatitude]) => [routeLatitude, routeLongitude]);
        routeLine.current = L.polyline(positions, { color: "#1d4ed8", weight: 5, opacity: 0.9 }).addTo(mapInstance.current);
        displayedRoute.current = route;
        mapInstance.current.fitBounds(routeLine.current.getBounds(), { padding: [40, 40] });
    }

    function updateRouteStatus(route) {
        const status = getRouteStatus(
            route,
            floodReportsRef.current,
            detourInfo.current.ignoredReports,
        );
        onRouteStatusChange?.({
            ...status,
            ...detourInfo.current,
            canReroute: !detourInfo.current.isDetour
                && ["Affected", "Suspended"].includes(status.status)
                && Boolean(route),
            onReroute: rerouteAroundHazards,
            onRestoreRoute: restoreOriginalRoute,
            onToggleOriginalRoute: toggleOriginalRoute,
        });
    }

    function resetDetour(route = null) {
        detourAbortController.current?.abort();
        detourAbortController.current = null;
        clearOriginalRoute();
        detourInfo.current = {
            isDetour: false,
            detourLoading: false,
            detourMessage: "",
            warning: "",
            detourCost: "",
            showOriginalRoute: false,
            recommendedDestination: null,
            ignoredReports: [],
        };
        baseRoute.current = route;
        if (route) drawRoute(route);
        else clearRoute();
        updateRouteStatus(route);
    }

    function setOriginalRouteVisibility(visible) {
        if (visible && !originalRouteLine.current && baseRoute.current) {
            const positions = baseRoute.current.geometry.coordinates
                .map(([longitude, latitude]) => [latitude, longitude]);
            originalRouteLine.current = L.polyline(positions, {
                color: "#64748b",
                weight: 3,
                opacity: 0.85,
                dashArray: "6 8",
            }).addTo(mapInstance.current);
            routeLine.current?.bringToFront();
        } else if (!visible) {
            clearOriginalRoute();
        }

        if (visible && originalRouteLine.current && routeLine.current) {
            mapInstance.current.fitBounds(
                routeLine.current.getBounds().extend(originalRouteLine.current.getBounds()),
                { padding: [40, 40] },
            );
        } else if (routeLine.current) {
            mapInstance.current.fitBounds(routeLine.current.getBounds(), { padding: [40, 40] });
        }
    }

    function toggleOriginalRoute() {
        const visible = !detourInfo.current.showOriginalRoute;
        setOriginalRouteVisibility(visible);
        detourInfo.current = { ...detourInfo.current, showOriginalRoute: visible };
        updateRouteStatus(displayedRoute.current);
    }

    function restoreOriginalRoute() {
        const route = baseRoute.current;
        if (!route) return;
        detourAbortController.current?.abort();
        detourAbortController.current = null;
        detourInfo.current = {
            isDetour: false,
            detourLoading: false,
            detourMessage: "",
            warning: "",
            detourCost: "",
            showOriginalRoute: false,
            recommendedDestination: null,
            ignoredReports: [],
        };
        clearOriginalRoute();
        drawRoute(route);
        updateRouteStatus(route);
    }

    function formatDetourCost(originalRoute, detourRoute) {
        const durationChange = Math.round((detourRoute.duration - originalRoute.duration) / 60);
        const distanceChange = (detourRoute.distance - originalRoute.distance) / 1000;
        const formatChange = (value, digits = 0) => {
            const sign = value >= 0 ? "+" : "-";
            return `${sign}${Math.abs(value).toFixed(digits)}`;
        };
        return `${formatChange(durationChange)} min · ${formatChange(distanceChange, 1)} km`;
    }

    function getDetourMessage(result, destination) {
        if (result.kind === "destination-inside") {
            const recommendedDestination = findNearestSafeDestination(
                destinations,
                userPosition.current,
                floodReportsRef.current,
                ROUTE_AVOIDANCE_BUFFER_METERS,
            );
            detourInfo.current = {
                ...detourInfo.current,
                detourLoading: false,
                detourMessage: `The destination, ${destination.name}, is inside or too close to a reported hazard. Choose an unaffected evacuation center.`,
                recommendedDestination,
                ignoredReports: result.originInsideReports,
                warning: result.originInsideReports.length
                    ? "You are currently inside an affected area."
                    : "",
            };
            updateRouteStatus(baseRoute.current);
            return true;
        }
        return false;
    }

    async function rerouteAroundHazards() {
        if (detourInfo.current.detourLoading || detourInfo.current.isDetour) return;
        const originalRoute = baseRoute.current;
        const destination = destinations.find(
            (item) => item.id === selectedDestination.current,
        );
        const origin = userPosition.current;
        if (!originalRoute || !destination || !origin) {
            detourInfo.current = {
                ...detourInfo.current,
                detourMessage: "Unable to calculate a detour without a current route and location.",
            };
            updateRouteStatus(originalRoute);
            return;
        }

        const startInsideReports = floodReportsRef.current.filter(
            (report) => isPointInsideReport(origin, report),
        );
        const destinationInsideReports = floodReportsRef.current.filter(
            (report) => isPointInsideReport(
                destination.position,
                report,
                ROUTE_AVOIDANCE_BUFFER_METERS,
            ),
        );
        if (destinationInsideReports.length) {
            const recommendedDestination = findNearestSafeDestination(
                destinations,
                origin,
                floodReportsRef.current,
                ROUTE_AVOIDANCE_BUFFER_METERS,
            );
            detourInfo.current = {
                ...detourInfo.current,
                detourLoading: false,
                detourMessage: `The destination, ${destination.name}, is inside or too close to a reported hazard. Choose an unaffected evacuation center.`,
                recommendedDestination,
                ignoredReports: startInsideReports,
                warning: startInsideReports.length
                    ? "You are currently inside an affected area."
                    : "",
            };
            updateRouteStatus(originalRoute);
            return;
        }

        detourAbortController.current?.abort();
        const controller = new AbortController();
        detourAbortController.current = controller;
        detourInfo.current = {
            ...detourInfo.current,
            detourLoading: true,
            detourMessage: "",
            warning: startInsideReports.length ? "You are currently inside an affected area." : "",
            recommendedDestination: null,
        };
        updateRouteStatus(displayedRoute.current || originalRoute);

        try {
            const result = await findAvoidingRoute({
                origin,
                destination: destination.position,
                route: originalRoute,
                reports: floodReportsRef.current,
                signal: controller.signal,
            });
            if (controller.signal.aborted || selectedDestination.current !== destination.id) return;
            if (getDetourMessage(result, destination)) return;

            if (result.kind === "no-blocking-hazards") {
                detourInfo.current = {
                    ...detourInfo.current,
                    detourLoading: false,
                    detourMessage: "",
                    warning: result.originInsideReports.length
                        ? "You are currently inside an affected area."
                        : "",
                    ignoredReports: result.originInsideReports,
                };
                updateRouteStatus(originalRoute);
                return;
            }

            if (result.kind !== "success" || !result.route) {
                detourInfo.current = {
                    ...detourInfo.current,
                    detourLoading: false,
                    detourMessage: "No route found that avoids the affected area. Please proceed with caution or choose another evacuation center.",
                    ignoredReports: result.originInsideReports,
                };
                updateRouteStatus(originalRoute);
                return;
            }

            detourInfo.current = {
                ...detourInfo.current,
                isDetour: true,
                detourLoading: false,
                detourMessage: "",
                detourCost: formatDetourCost(originalRoute, result.route),
                showOriginalRoute: false,
                ignoredReports: result.originInsideReports,
            };
            drawRoute(result.route);
            updateRouteStatus(result.route);
        } catch (error) {
            if (error.name === "AbortError") return;
            console.error("Unable to calculate a hazard-avoiding route.", error);
            detourInfo.current = {
                ...detourInfo.current,
                detourLoading: false,
                detourMessage: error.message || "Unable to calculate a detour. Please try again.",
                ignoredReports: startInsideReports,
            };
            updateRouteStatus(originalRoute);
        }
    }

    function isCurrentRouteRequest(requestId) {
        return requestId === routeRequestId.current;
    }

    async function refreshRoutes(position, destinationId = selectedDestination.current) {
        if (!destinations.length) {
            onDestinationsSorted?.([]);
            resetDetour();
            return;
        }

        routeAbortController.current?.abort();
        const controller = new AbortController();
        routeAbortController.current = controller;
        const requestId = routeRequestId.current + 1;
        routeRequestId.current = requestId;

        try {
            let sortedDestinations = getCachedSorted(position, destinations);

            if (!sortedDestinations) {
                const tableData = await fetchRoadTable(position, controller.signal);
                if (!isCurrentRouteRequest(requestId)) return;

                const destinationsWithRoad = destinations.map((destination, index) => ({
                    ...destination,
                    routeDistance: tableData.distances?.[0]?.[index + 1] ?? null,
                    routeDuration: tableData.durations?.[0]?.[index + 1] ?? null,
                }));

                sortedDestinations = [...destinationsWithRoad].sort((first, second) => {
                    if (first.routeDuration === null) return 1;
                    if (second.routeDuration === null) return -1;
                    return (
                        first.routeDuration - second.routeDuration ||
                        (first.routeDistance ?? 0) - (second.routeDistance ?? 0)
                    );
                });

                saveSortedCache(position, destinations, sortedDestinations);
            }

            if (!isCurrentRouteRequest(requestId)) return;

            onDestinationsSorted?.(sortedDestinations);

            const selected = destinations.find((destination) => destination.id === destinationId)
                || sortedDestinations.find((destination) => destination.routeDuration !== null)
                || sortedDestinations[0];

            if (!selected) {
                resetDetour();
                return;
            }

            if (selectedDestination.current !== selected.id) {
                selectedDestination.current = selected.id;
                onDestinationSelected(selected.id);
            }
            destinationMarkers.current.get(selected.id)?.openPopup();

            const hasMoved = !lastRoutedPosition.current || distanceBetweenMeters(lastRoutedPosition.current, position) >= 30;
            if (hasMoved) {
                resetDetour();
                routeData.current.clear();
            }

            let selectedRoute = routeData.current.get(selected.id);
            if (!selectedRoute) {
                selectedRoute = await fetchRoadRoute(position, selected, controller.signal);
                if (!isCurrentRouteRequest(requestId)) return;
                routeData.current.set(selected.id, selectedRoute);
            }

            baseRoute.current = selectedRoute;
            drawRoute(selectedRoute);
            updateRouteStatus(selectedRoute);
            lastRoutedPosition.current = position;
        } catch (error) {
            if (error.name !== "AbortError" && isCurrentRouteRequest(requestId)) {
                console.error("Unable to calculate transportation routes.", error);
            }
        }
    }

    function selectDestination(destination) {
        if (selectedDestination.current !== destination.id) resetDetour();
        selectedDestination.current = destination.id;
        onDestinationSelected(destination.id);
        destinationMarkers.current.get(destination.id)?.openPopup();
        if (userPosition.current) refreshRoutes(userPosition.current, destination.id);
    }

    function scheduleRouteRefresh(position) {
        if (lastRoutedPosition.current && distanceBetweenMeters(lastRoutedPosition.current, position) < 30) return;
        window.clearTimeout(locationUpdateTimer.current);
        if (isFirstFix.current) {
            isFirstFix.current = false;
            setLocationStatus("Sorting by road travel time...");
            refreshRoutes(position);
            return;
        }
        locationUpdateTimer.current = window.setTimeout(() => {
            setLocationStatus("Sorting by road travel time...");
            refreshRoutes(position);
        }, 5000);
    }

    function applyUserLocation(userCoords) {
        const map = mapInstance.current;
        if (!map) return;

        const position = [userCoords.latitude, userCoords.longitude];
        userPosition.current = position;
        locationMarker.current?.remove();
        accuracyCircle.current?.remove();
        locationMarker.current = L.circleMarker(position, { radius: 8, color: "#fff", weight: 3, fillColor: "#1687d9", fillOpacity: 1 }).addTo(map);
        accuracyCircle.current = L.circle(position, { radius: userCoords.accuracy, color: "#1687d9", fillColor: "#1687d9", fillOpacity: 0.15, weight: 1 }).addTo(map);
        map.setView(position, Math.max(map.getZoom(), 12));
        setLocationStatus("Location found.");

        const straightSorted = destinations
            .map((destination) => ({
                ...destination,
                routeDistance: distanceBetweenMeters(position, destination.position),
                routeDuration: null,
            }))
            .sort((first, second) => (first.routeDistance ?? 0) - (second.routeDistance ?? 0));
        onDestinationsSorted?.(straightSorted);

        scheduleRouteRefresh(position);
    }

    function locateUser() {
        if (coords) {
            applyUserLocation(coords);
            return;
        }
        setLocationStatus("Finding your location...");
        requestLocation();
    }

    useEffect(() => {
        const map = L.map(mapElement.current, { center: [13.772, 121.06], zoom: 14, zoomControl: false });
        mapInstance.current = map;
        let resizeFrame = null;
        const invalidateMapSize = () => {
            if (resizeFrame !== null) window.cancelAnimationFrame(resizeFrame);
            resizeFrame = window.requestAnimationFrame(() => {
                resizeFrame = null;
                map.invalidateSize({ pan: false });
            });
        };
        const resizeObserver = new ResizeObserver(invalidateMapSize);
        resizeObserver.observe(mapElement.current);
        L.control.zoom({ position: "bottomright" }).addTo(map);
        L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { attribution: "&copy; OpenStreetMap contributors" }).addTo(map);
        invalidateMapSize();
        return () => {
            resizeObserver.disconnect();
            if (resizeFrame !== null) window.cancelAnimationFrame(resizeFrame);
            locationMarker.current?.remove();
            accuracyCircle.current?.remove();
            window.clearTimeout(locationUpdateTimer.current);
            routeAbortController.current?.abort();
            detourAbortController.current?.abort();
            clearRoute();
            clearOriginalRoute();
            floodReportCircles.current.forEach((circle) => circle.remove());
            floodReportCircles.current = [];
            localRouteLayers.current.forEach((layer) => layer.remove());
            localRouteLayers.current.clear();
            destinationMarkers.current.clear();
            map.remove();
        };
    }, []);

    // Destination changes trigger marker and route refresh; the callbacks below use this render's current values.
    useEffect(() => {
        const map = mapInstance.current;
        if (!map) return;

        destinationMarkers.current.forEach((marker) => marker.remove());
        destinationMarkers.current.clear();
        destinations.forEach((destination) => {
            const tooltip = document.createElement("span");
            tooltip.textContent = destination.name;
            const marker = L.marker(destination.position, { icon: destinationIcon, title: destination.name })
                .addTo(map)
                .bindTooltip(tooltip, { direction: "top", offset: [0, -14] })
                .bindPopup(createDestinationPopup(destination))
                .on("click", () => selectDestination(destination));
            destinationMarkers.current.set(destination.id, marker);
        });

        const selectedStillAvailable = destinations.some(
            (destination) => destination.id === selectedDestination.current,
        );
        if (selectedDestination.current && !selectedStillAvailable) {
            selectedDestination.current = null;
            onDestinationSelected(null);
        }
        routeAbortController.current?.abort();
        routeData.current.clear();
        resetDetour(null);

        if (destinations.length && userPosition.current) {
            refreshRoutes(
                userPosition.current,
                selectedStillAvailable ? selectedDestination.current : undefined,
            );
        } else if (!destinations.length) {
            selectedDestination.current = null;
            onDestinationsSorted?.([]);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [destinations]);

    useEffect(() => {
        destinationMarkers.current.forEach((marker, destinationId) => {
            const isRecommended = destinationId === highlightedDestinationId;
            marker.setIcon(isRecommended ? recommendedDestinationIcon : destinationIcon);
            marker.setZIndexOffset(isRecommended ? 1000 : 0);
        });
    }, [highlightedDestinationId]);

    useEffect(() => {
        if (coords) {
            applyUserLocation(coords);
        } else if (userLocationStatus === "requesting") {
            setLocationStatus("Finding your location...");
        } else if (userLocationStatus === "denied") {
            setLocationStatus("Location permission was denied.");
        } else if (userLocationStatus === "unavailable") {
            setLocationStatus("Your location is currently unavailable.");
        }
    }, [coords, userLocationStatus]);

    useEffect(() => {
        if (!requestedDestinationId) return;
        const destination = destinations.find((item) => item.id === requestedDestinationId);
        if (destination && selectedDestination.current !== destination.id) selectDestination(destination);
    }, [requestedDestinationId, destinations]);

    // Report updates reset detours using the latest route refs without retriggering on render callbacks.
    useEffect(() => {
        const selectedRoute = selectedDestination.current && routeData.current.get(selectedDestination.current);
        resetDetour(selectedRoute || null);
        // This effect intentionally runs only when reports change.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [floodReports]);

    useEffect(() => {
        if (!mapInstance.current) return;
        localRouteLayers.current.forEach((layer) => layer.remove());
        localRouteLayers.current.clear();
        // Only draw a local route after it is picked from the sidebar list.
        if (!requestedLocalRouteId) return;
        const route = localRoutes.find((item) => item.id === requestedLocalRouteId);
        if (!route || !(route.geometry?.length > 1)) return;
        const line = L.polyline(route.geometry, {
            color: routeColors[route.effectiveStatus] || routeColors.safe,
            weight: 5,
            opacity: 0.8,
        })
            .addTo(mapInstance.current)
            .bindPopup(createRoutePopup(route));
        localRouteLayers.current.set(route.id, line);
        line.openPopup();
        mapInstance.current.fitBounds(line.getBounds(), { padding: [40, 40] });
    }, [localRoutes, requestedLocalRouteId]);

    useEffect(() => {
        if (!mapInstance.current) return;
        floodReportCircles.current.forEach((circle) => circle.remove());
        const colors = {
            Evacuate: "#dc2626",
            Alert: "#f97316",
            Monitor: "#facc15",
        };
        floodReportCircles.current = floodReports
            .filter((report) => Number.isFinite(Number(report.lat)) && Number.isFinite(Number(report.lng)))
            .map((report) => L.circle([report.lat, report.lng], {
                radius: Number(report.radiusMeters),
                color: colors[report.level] || "#64748b",
                fillColor: colors[report.level] || "#64748b",
                fillOpacity: 0.22,
                weight: 2,
            }).addTo(mapInstance.current).bindPopup(createFloodReportPopup(report)));
    }, [floodReports]);

    return (
        <div className="relative h-full min-h-0 shadow-elevated">
            <div ref={mapElement} className="transport-map" aria-label="Interactive Batangas transportation map" />
            <button type="button" onClick={locateUser} className="transport-location-button" disabled={locationStatus === "Finding your location..." || userLocationStatus === "requesting"}>
                <LocateFixed size={15} /> {locationStatus === "Finding your location..." || userLocationStatus === "requesting" ? "Locating..." : "My location"}
            </button>
        </div>
    );
}

export default TransportationMap;
