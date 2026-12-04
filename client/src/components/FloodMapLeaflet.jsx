import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useUserLocation } from "../contexts/LocationContext";
import { API_URL } from "../config/api";
import { getFloodRiskLevel } from "../lib/floodRisk";
import formatPhtTimestamp from "../lib/formatPht";
import LegendCard from "./LegendCard";
import { getWeather } from "../services/weatherService";
import { floodMapConfig } from "../config/mapConfig";

const ESTIMATED_RASTER_ERROR = "Estimated flood layer is unavailable.";
const ESTIMATED_RASTER_WARMING = "Estimated layer is warming up; try again in a minute.";
const FLOOD_RASTER_REFRESH_MS = 10 * 60 * 1000;
const GFM_WMS_URL = "https://geoserver.gfm.eodc.eu/geoserver/gfm/wms";
const GFM_CAPABILITIES_URL = `${GFM_WMS_URL}?service=WMS&request=GetCapabilities`;
const hazardStyles = {
    low: { color: "#ca8a04", fillColor: "#facc15" },
    medium: { color: "#ea580c", fillColor: "#f97316" },
    high: { color: "#991b1b", fillColor: "#991b1b" },
};

async function fetchFloodRaster(url, options) {
    let response;
    try {
        response = await fetch(url, options);
    } catch (error) {
        console.error(`Flood raster request failed with a network error: ${url}`, error);
        throw error;
    }
    if (!response.ok) {
        const error = new Error(`Flood raster request failed with status ${response.status}: ${url}`);
        error.status = response.status;
        console.error(error.message);
        throw error;
    }
    return response;
}

function getLayerText(layer, tagName) {
    return layer.getElementsByTagNameNS("*", tagName)[0]?.textContent?.trim() || "";
}

function getGfmMetadata(xmlText) {
    const document = new DOMParser().parseFromString(xmlText, "text/xml");
    const layers = [...document.getElementsByTagNameNS("*", "Layer")];
    const layer = layers.find((candidate) => {
        const name = getLayerText(candidate, "Name").toLowerCase().replace(/_/g, " ");
        const title = getLayerText(candidate, "Title").toLowerCase().replace(/_/g, " ");
        return (name.includes("observed flood extent") || title.includes("observed flood extent"))
            && !name.includes("group");
    });
    if (!layer) throw new Error("GFM GetCapabilities did not expose an Observed Flood Extent layer.");

    const name = getLayerText(layer, "Name");
    const timeNode = [...layer.getElementsByTagNameNS("*", "Dimension"), ...layer.getElementsByTagNameNS("*", "Extent")]
        .find((node) => node.getAttribute("name")?.toLowerCase() === "time");
    const times = (timeNode?.textContent || "").split(",").map((value) => value.trim()).filter(Boolean);
    if (!name || times.length === 0) throw new Error("GFM Observed Flood Extent has no TIME values.");

    const latestTime = times.slice().sort().at(-1);
    return {
        layerName: name,
        times,
        latestTime,
        latestDate: latestTime.slice(0, 10),
    };
}

function getTimeForDate(metadata, date) {
    return metadata.times.find((time) => time.slice(0, 10) === date);
}

function addPopupField(root, label, value) {
    const field = document.createElement("p");
    const labelElement = document.createElement("strong");
    labelElement.textContent = `${label}: `;
    field.append(labelElement, document.createTextNode(value));
    root.appendChild(field);
}

function createReportPopup(report) {
    const root = document.createElement("div");
    addPopupField(root, "Location", report.locationName);
    addPopupField(root, "Level", report.level);
    if (report.depthCm !== undefined) addPopupField(root, "Depth", `${report.depthCm} cm`);
    addPopupField(root, "Note", report.note || "None");
    addPopupField(root, "Source", report.source);
    addPopupField(root, "Entered", `${formatPht(report.createdAt)} PHT`);
    addPopupField(root, "Expires", `${formatPht(report.expiresAt)} PHT`);
    const confirmation = document.createElement("strong");
    confirmation.textContent = "Admin-confirmed";
    root.appendChild(confirmation);
    return root;
}

function createFacilityPopup(facility) {
    const root = document.createElement("div");
    const title = document.createElement("strong");
    title.textContent = facility.name;
    root.appendChild(title);

    if (facility.address) addPopupField(root, "Address", facility.address);
    if (facility.status) {
        const isFull = Number.isFinite(facility.capacity)
            && Number.isFinite(facility.occupied)
            && facility.capacity > 0
            && facility.occupied >= facility.capacity;
        const status = isFull ? "Full" : facility.status;
        const capacityUnknown = !Number.isFinite(facility.capacity)
            || !Number.isFinite(facility.occupied);
        addPopupField(
            root,
            "Status",
            capacityUnknown ? `${status} · capacity not reported` : status,
        );
    }
    if (Number.isFinite(facility.capacity) && Number.isFinite(facility.occupied)) {
        addPopupField(root, "Occupancy", `${facility.occupied} / ${facility.capacity}`);
    }

    return root;
}

function formatPht(value) {
    return new Intl.DateTimeFormat("en-PH", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "Asia/Manila",
    }).format(new Date(value));
}

function isValidRasterManifest(manifest) {
    return manifest
        && manifest.type === "estimated"
        && Number.isInteger(manifest.width)
        && manifest.width > 0
        && Number.isInteger(manifest.height)
        && manifest.height > 0
        && Number.isFinite(Date.parse(manifest.generatedAt))
        && Array.isArray(manifest.bounds)
        && manifest.bounds.length === 2
        && manifest.bounds.every((coordinate) => Array.isArray(coordinate)
            && coordinate.length === 2
            && coordinate.every(Number.isFinite));
}

function readRasterPixels(image, width, height) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("Unable to create a flood raster canvas.");
    context.drawImage(image, 0, 0, width, height);
    return context.getImageData(0, 0, width, height).data;
}

function getEstimatedRiskLabel(pixels, width, column, row) {
    const offset = (row * width + column) * 4;
    if (!pixels[offset + 3]) return "No estimated flooding";

    const [red, green, blue] = pixels.slice(offset, offset + 3);
    if (red === 0xfa && green === 0xcc && blue === 0x15) return "Estimated risk: Low";
    if (red === 0xf9 && green === 0x73 && blue === 0x16) return "Estimated risk: Medium";
    if (red === 0xdc && green === 0x26 && blue === 0x26) return "Estimated risk: High";
    return "Estimated risk unavailable";
}

function formatWeatherPopup(weather) {
    const rainfall = Number.isFinite(weather.peakRainfall)
        ? `${weather.peakRainfall.toFixed(1)} mm/hr peak estimated rainfall${weather.partial ? " (partial)" : ""}`
        : "Weather data temporarily unavailable";
    return `<strong>Batangas City</strong><br>${rainfall}`;
}

function getHazardStyle(feature, risk) {
    const level = String(feature?.properties?.hazard_level || "low").toLowerCase();
    const style = hazardStyles[level] || hazardStyles.low;
    const fillOpacity = {
        safe: 0.25,
        low: 0.4,
        moderate: 0.5,
        high: 0.6,
    }[risk] || 0.25;
    return {
        ...style,
        fillOpacity,
        opacity: level === "high" ? 0.95 : 0.8,
        weight: 1,
    };
}

function FloodMapLeaflet({
    weatherData = [],
    facilityData = [],
    floodReports = [],
    onSatelliteDateChange,
    onNoahVisibilityChange,
    preview = false,
    previewLocation = null,
}) {
    const { coords } = useUserLocation();
    const mapElement = useRef(null);
    const mapInstance = useRef(null);
    const userLocationLayers = useRef({ marker: null, accuracy: null });
    const weatherMarkers = useRef([]);
    const reportMarkers = useRef([]);
    const reportCircles = useRef([]);
    const radarLayer = useRef(null);
    const radarVisibleRef = useRef(true);
    const noahLoaded = useRef(false);
    const facilityMarkers = useRef([]);
    const gfmLayer = useRef(null);
    const gfmMetadata = useRef(null);
    const gfmTileLoaded = useRef(false);
    const hazardLayerRef = useRef(null);
    const hazardDataRef = useRef(null);
    const hazardLoading = useRef(false);
    const estimatedRasterLayerRef = useRef(null);
    const estimatedRasterManifestRef = useRef(null);
    const estimatedRasterPixelsRef = useRef(null);
    const [mapError, setMapError] = useState("");
    const [radarVisible, setRadarVisible] = useState(true);
    const [noahVisible, setNoahVisible] = useState(false);
    const [estimatedRasterVisible, setEstimatedRasterVisible] = useState(true);
    const [layersOpen, setLayersOpen] = useState(false);
    const [legendOpen, setLegendOpen] = useState(false);
    const [noahStatus, setNoahStatus] = useState("idle");
    const [gfmDate, setGfmDate] = useState("");
    const [gfmRange, setGfmRange] = useState({ min: "", max: "" });
    const [gfmStatus, setGfmStatus] = useState("loading");
    const [estimatedRasterUpdatedAt, setEstimatedRasterUpdatedAt] = useState(null);
    const [estimatedRasterStale, setEstimatedRasterStale] = useState(false);
    const [estimatedRasterPartial, setEstimatedRasterPartial] = useState(false);
    const [estimatedRasterStatus, setEstimatedRasterStatus] = useState("loading");
    const [statusVisible, setStatusVisible] = useState(true);
    const [currentWeather, setCurrentWeather] = useState(weatherData[0] || null);
    const estimatedRisk = getFloodRiskLevel(currentWeather || {});
    const estimatedRiskRef = useRef(estimatedRisk);
    estimatedRiskRef.current = estimatedRisk;
    const estimatedRasterVisibleRef = useRef(true);

    const riskLabel = `${estimatedRisk[0].toUpperCase()}${estimatedRisk.slice(1)}`;
    const statusMessage = mapError
        ? { text: mapError, persistent: true }
        : estimatedRasterStatus === "warming"
            ? { text: ESTIMATED_RASTER_WARMING, persistent: true }
            : estimatedRasterStatus === "unavailable"
                ? { text: ESTIMATED_RASTER_ERROR, persistent: true }
                : estimatedRasterStatus === "no-rain-data"
                    ? { text: "Estimated layer has no recent rainfall data.", persistent: true }
                    : noahVisible && noahStatus === "loading"
                        ? { text: "Loading NOAH flood-prone areas…", persistent: false }
                        : gfmStatus === "loading"
                            ? { text: "Loading satellite data…", persistent: false }
                            : gfmStatus === "empty"
                                ? {
                                    text: `No satellite flooding detected for ${gfmDate || "the selected date"}.`,
                                    persistent: false,
                                }
                            : estimatedRasterStatus === "loading"
                                ? { text: "Loading estimated layer…", persistent: false }
                                : estimatedRasterUpdatedAt
                                    ? {
                                        text: `Today's estimated risk: ${riskLabel} · Updated ${formatPhtTimestamp(estimatedRasterUpdatedAt)}${estimatedRasterPartial ? " · partial rainfall data" : ""}${estimatedRasterStale ? " · may be outdated" : ""}`,
                                        persistent: false,
                                    }
                                    : null;
    const statusText = statusMessage?.text;
    const statusPersistent = statusMessage?.persistent;

    useEffect(() => {
        setStatusVisible(true);
        if (!statusText || statusPersistent) return undefined;
        const timer = window.setTimeout(() => setStatusVisible(false), 4000);
        return () => window.clearTimeout(timer);
    }, [
        statusText,
        statusPersistent,
        gfmStatus,
        gfmDate,
        estimatedRasterStatus,
        estimatedRasterPartial,
        estimatedRasterStale,
        noahStatus,
    ]);

    useEffect(() => {
        setCurrentWeather(weatherData[0] || null);
    }, [weatherData]);

    useEffect(() => {
        if (preview) return undefined;

        let cancelled = false;

        async function refreshWeather() {
            try {
                const nextWeather = await getWeather();
                if (!cancelled) setCurrentWeather(nextWeather);
            } catch (error) {
                if (!cancelled) console.error("Unable to refresh flood map weather.", error);
            }
        }

        refreshWeather();
        const weatherInterval = window.setInterval(refreshWeather, 10 * 60 * 1000);
        return () => {
            cancelled = true;
            window.clearInterval(weatherInterval);
        };
    }, [preview]);

    useEffect(() => {
        const layer = hazardLayerRef.current;
        const data = hazardDataRef.current;
        if (!layer || !data || !mapInstance.current?.hasLayer(layer)) return;

        layer.clearLayers();
        layer.addData(data);
    }, [estimatedRisk]);

    useEffect(() => {
        if (!mapElement.current) return undefined;

        const map = L.map(mapElement.current, {
            center: floodMapConfig.center,
            zoom: floodMapConfig.zoom,
            minZoom: floodMapConfig.minZoom,
            maxZoom: floodMapConfig.maxZoom,
            maxBounds: floodMapConfig.maxBounds,
            maxBoundsViscosity: 0.75,
            zoomControl: true,
            preferCanvas: true,
            scrollWheelZoom: true,
            dragging: true,
            doubleClickZoom: true,
            boxZoom: true,
            touchZoom: true,
            keyboard: true,
            attributionControl: true,
        });
        if (preview) map.attributionControl.setPosition("bottomleft");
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
        const tiles = L.tileLayer(floodMapConfig.tileUrl, {
            attribution: floodMapConfig.tileAttribution,
            minZoom: floodMapConfig.minZoom,
            maxZoom: floodMapConfig.maxZoom,
        }).addTo(map);
        const estimatedRasterPane = map.createPane("estimatedFloodRisk");
        estimatedRasterPane.style.zIndex = "430";
        const reportCirclePane = map.createPane("floodReportCircles");
        reportCirclePane.style.zIndex = "440";
        const noahPane = map.createPane("noahHazards");
        noahPane.style.zIndex = "450";
        const hazardLayer = L.geoJSON(null, {
            pane: "noahHazards",
            style: (feature) => getHazardStyle(feature, estimatedRiskRef.current),
            onEachFeature: (feature, layer) => {
                const properties = feature.properties || {};
                const hazardLevel = String(properties.hazard_level || "Unknown");
                layer.bindPopup(
                    `<strong>Flood susceptibility: ${hazardLevel} · 25-year return period · Source: Project NOAH</strong>`,
                );
            },
        });
        hazardLayerRef.current = hazardLayer;
        const renderNoahHazards = () => {
            if (!map.hasLayer(hazardLayer) || !hazardDataRef.current) return;
            hazardLayer.clearLayers();
            hazardLayer.addData(hazardDataRef.current);
        };
        const loadNoahHazards = () => {
            if (noahLoaded.current) {
                renderNoahHazards();
                return;
            }
            if (hazardLoading.current) return;
            setNoahStatus("loading");
            hazardLoading.current = true;
            fetch(floodMapConfig.hazardDataPath)
                .then((response) => {
                    if (!response.ok) throw new Error(`Flood hazard request failed with status ${response.status}.`);
                    return response.json();
                })
                .then((data) => {
                    hazardDataRef.current = data;
                    noahLoaded.current = true;
                    renderNoahHazards();
                    setNoahStatus("loaded");
                    setMapError((currentError) => currentError === "Project NOAH flood hazard data is unavailable." ? "" : currentError);
                })
                .catch((error) => {
                    console.error("Unable to load flood hazard data.", error);
                    map.removeLayer(hazardLayer);
                    setNoahVisible(false);
                    onNoahVisibilityChange?.(false);
                    setNoahStatus("error");
                    setMapError("Project NOAH flood hazard data is unavailable.");
                })
                .finally(() => {
                    hazardLoading.current = false;
                });
        };
        const handleNoahAdd = ({ layer }) => {
            if (layer !== hazardLayer) return;
            setNoahVisible(true);
            onNoahVisibilityChange?.(true);
            loadNoahHazards();
        };
        const handleNoahRemove = ({ layer }) => {
            if (layer !== hazardLayer) return;
            setNoahVisible(false);
            onNoahVisibilityChange?.(false);
        };
        // "overlayadd"/"overlayremove" only fire from L.control.layers, which this
        // map doesn't use (custom Layers panel). "layeradd"/"layerremove" fire on
        // every map.addLayer()/removeLayer(), so the NOAH toggle actually works.
        map.on("layeradd", handleNoahAdd);
        map.on("layerremove", handleNoahRemove);

        let cancelled = false;
        if (!preview) L.control.scale({ imperial: false }).addTo(map);
        let rasterRequestId = 0;
        let rasterRetryTimer = null;
        const rasterObjectUrls = new Set();
        function scheduleRasterRefresh(delay, isWarmupRetry = false) {
            window.clearTimeout(rasterRetryTimer);
            rasterRetryTimer = window.setTimeout(
                () => refreshEstimatedRaster(isWarmupRetry),
                delay,
            );
        }
        async function refreshEstimatedRaster(isWarmupRetry = false) {
            const requestId = ++rasterRequestId;
            try {
                const manifestUrl = `${API_URL}/api/flood-raster/latest.json`;
                const response = await fetchFloodRaster(manifestUrl, { cache: "no-store" });
                const manifest = await response.json();
                if (!isValidRasterManifest(manifest)) throw new Error("Flood raster manifest is invalid.");
                if (cancelled) return;

                const imageUrl = `${API_URL}/api/flood-raster/latest.png?v=${encodeURIComponent(manifest.generatedAt)}`;
                const imageResponse = await fetchFloodRaster(imageUrl, { cache: "no-store" });
                const objectUrl = URL.createObjectURL(await imageResponse.blob());
                rasterObjectUrls.add(objectUrl);
                const revokeObjectUrl = () => {
                    if (!rasterObjectUrls.delete(objectUrl)) return;
                    URL.revokeObjectURL(objectUrl);
                };
                const candidate = L.imageOverlay(objectUrl, manifest.bounds, {
                    pane: "estimatedFloodRisk",
                    opacity: 0.55,
                    crossOrigin: true,
                    className: "flood-risk-pixels",
                });
                candidate.on("load", () => {
                    if (cancelled || requestId !== rasterRequestId) {
                        candidate.remove();
                        revokeObjectUrl();
                        return;
                    }

                    let pixels;
                    try {
                        pixels = readRasterPixels(candidate.getElement(), manifest.width, manifest.height);
                    } catch (error) {
                        console.error("Unable to read estimated flood raster pixels.", error);
                        candidate.remove();
                        revokeObjectUrl();
                        setMapError(ESTIMATED_RASTER_ERROR);
                        if (!estimatedRasterLayerRef.current) setEstimatedRasterStatus("unavailable");
                        scheduleRasterRefresh(FLOOD_RASTER_REFRESH_MS);
                        return;
                    }

                    revokeObjectUrl();
                    const previousLayer = estimatedRasterLayerRef.current;
                    const wasVisible = estimatedRasterVisibleRef.current;
                    if (previousLayer) {
                        previousLayer.remove();
                    }
                    estimatedRasterLayerRef.current = candidate;
                    estimatedRasterManifestRef.current = manifest;
                    estimatedRasterPixelsRef.current = pixels;
                    if (wasVisible) candidate.setOpacity(0.55);
                    else candidate.remove();

                    setEstimatedRasterUpdatedAt(manifest.generatedAt);
                    setEstimatedRasterStale(Date.now() - Date.parse(manifest.generatedAt) > 2 * 60 * 60 * 1000);
                    setEstimatedRasterPartial(Boolean(manifest.partial));
                    setEstimatedRasterStatus(manifest.status === "no-rain-data" ? "no-rain-data" : "loaded");
                    setMapError((currentError) => [
                        ESTIMATED_RASTER_ERROR,
                        ESTIMATED_RASTER_WARMING,
                    ].includes(currentError) ? "" : currentError);
                    scheduleRasterRefresh(FLOOD_RASTER_REFRESH_MS);
                });
                candidate.on("error", (error) => {
                    if (requestId !== rasterRequestId) return;
                    console.error(`Unable to load estimated flood raster image: ${imageUrl}`, error);
                    candidate.remove();
                    revokeObjectUrl();
                    setMapError(ESTIMATED_RASTER_ERROR);
                    if (!estimatedRasterLayerRef.current) setEstimatedRasterStatus("unavailable");
                    scheduleRasterRefresh(FLOOD_RASTER_REFRESH_MS);
                });
                candidate.addTo(map);
            } catch (error) {
                if (cancelled) return;
                console.error("Unable to load estimated flood raster.", error);
                const isWarming = error.status === 503 && !isWarmupRetry;
                setMapError(isWarming ? ESTIMATED_RASTER_WARMING : ESTIMATED_RASTER_ERROR);
                if (!estimatedRasterLayerRef.current) {
                    setEstimatedRasterStatus(isWarming ? "warming" : "unavailable");
                }
                scheduleRasterRefresh(
                    isWarming ? 15 * 1000 : FLOOD_RASTER_REFRESH_MS,
                    isWarming,
                );
            }
        }

        const handleEstimatedRasterClick = (event) => {
            const manifest = estimatedRasterManifestRef.current;
            const pixels = estimatedRasterPixelsRef.current;
            const layer = estimatedRasterLayerRef.current;
            if (!manifest || !pixels || !layer || !map.hasLayer(layer)) return;

            const [[south, west], [north, east]] = manifest.bounds;
            const { lat, lng } = event.latlng;
            if (lat < south || lat > north || lng < west || lng > east) return;

            const column = Math.min(manifest.width - 1, Math.max(0, Math.floor((lng - west) / (east - west) * manifest.width)));
            const row = Math.min(manifest.height - 1, Math.max(0, Math.floor((north - lat) / (north - south) * manifest.height)));
            map.openPopup(L.popup().setLatLng(event.latlng).setContent(
                getEstimatedRiskLabel(pixels, manifest.width, column, row),
            ));
        };
        map.on("click", handleEstimatedRasterClick);
        setEstimatedRasterStatus("loading");
        if (!preview) refreshEstimatedRaster();

        async function refreshRadar() {
            if (preview) return;
            try {
                const response = await fetch("https://api.rainviewer.com/public/weather-maps.json");
                if (!response.ok) throw new Error(`RainViewer request failed with status ${response.status}.`);
                const data = await response.json();
                const latestFrame = data.radar?.past?.at(-1);
                if (!latestFrame?.path || !data.host) throw new Error("RainViewer returned no radar frame.");
                if (cancelled) return;

                radarLayer.current?.remove();
                radarLayer.current = L.tileLayer(
                    `${data.host}${latestFrame.path}/256/{z}/{x}/{y}/2/1_1.png`,
                    {
                        attribution: "Radar: RainViewer",
                        opacity: 0.6,
                        maxNativeZoom: 7,
                        maxZoom: floodMapConfig.maxZoom,
                    },
                );
                if (!cancelled && radarVisibleRef.current) radarLayer.current.addTo(map);
            } catch (error) {
                if (cancelled) return;
                console.error("Unable to load RainViewer radar.", error);
                radarLayer.current?.remove();
                radarLayer.current = null;
            }
        }

        if (!preview) {
            refreshRadar();
        }
        const radarInterval = preview
            ? null
            : window.setInterval(refreshRadar, 10 * 60 * 1000);
        async function loadGfm() {
            if (preview) return;
            try {
                const response = await fetch(GFM_CAPABILITIES_URL);
                if (!response.ok) throw new Error(`GFM GetCapabilities failed with status ${response.status}.`);
                const metadata = getGfmMetadata(await response.text());
                if (cancelled) return;
                gfmMetadata.current = metadata;
                setGfmDate(metadata.latestDate);
                setGfmRange({ min: metadata.times[0].slice(0, 10), max: metadata.latestDate });
                onSatelliteDateChange?.(metadata.latestDate);
                const layer = L.tileLayer.wms(GFM_WMS_URL, {
                    layers: metadata.layerName,
                    format: "image/png",
                    transparent: true,
                    opacity: 0.65,
                    time: metadata.latestTime,
                    attribution: "Satellite flood extent: GFM",
                });
                gfmLayer.current = layer;
                gfmTileLoaded.current = false;
                layer.on("tileload", () => {
                    gfmTileLoaded.current = true;
                    setGfmStatus("loaded");
                    setMapError((currentError) => currentError === "Satellite flood data is unavailable." ? "" : currentError);
                });
                layer.on("tileerror", (error) => {
                    console.error("Unable to load GFM WMS tile.", error);
                    if (!gfmTileLoaded.current) setGfmStatus("empty");
                });
                layer.addTo(map);
                window.setTimeout(() => {
                    if (!gfmTileLoaded.current && !cancelled) setGfmStatus("empty");
                }, 10000);
            } catch (error) {
                console.error("Unable to load GFM flood data.", error);
                if (!cancelled) {
                    setGfmStatus("empty");
                    setMapError("Satellite flood data is unavailable.");
                }
            }
        }
        loadGfm();

        const handleTileError = () => setMapError("Base map tiles are unavailable.");
        const handleTileLoad = () => setMapError((currentError) => (
            currentError === "Base map tiles are unavailable." ? "" : currentError
        ));
        tiles.on("tileerror", handleTileError);
        tiles.on("tileload", handleTileLoad);
        invalidateMapSize();

        return () => {
            cancelled = true;
            resizeObserver.disconnect();
            if (resizeFrame !== null) window.cancelAnimationFrame(resizeFrame);
            tiles.off("tileerror", handleTileError);
            tiles.off("tileload", handleTileLoad);
            map.off("layeradd", handleNoahAdd);
            map.off("layerremove", handleNoahRemove);
            map.off("click", handleEstimatedRasterClick);
            window.clearTimeout(rasterRetryTimer);
            rasterObjectUrls.forEach((url) => URL.revokeObjectURL(url));
            rasterObjectUrls.clear();
            if (radarInterval) window.clearInterval(radarInterval);
            radarLayer.current?.remove();
            radarLayer.current = null;
            estimatedRasterLayerRef.current?.remove();
            estimatedRasterLayerRef.current = null;
            estimatedRasterManifestRef.current = null;
            estimatedRasterPixelsRef.current = null;
            gfmLayer.current?.remove();
            gfmLayer.current = null;
            hazardLayerRef.current = null;
            hazardDataRef.current = null;
            noahLoaded.current = false;
            hazardLoading.current = false;
            facilityMarkers.current.forEach((marker) => marker.remove());
            facilityMarkers.current = [];
            userLocationLayers.current.marker?.remove();
            userLocationLayers.current.accuracy?.remove();
            userLocationLayers.current = { marker: null, accuracy: null };
            weatherMarkers.current.forEach((marker) => marker.remove());
            reportMarkers.current.forEach((marker) => marker.remove());
            reportCircles.current.forEach((circle) => circle.remove());
            map.remove();
        };
    }, [onNoahVisibilityChange, onSatelliteDateChange, preview]);

    useEffect(() => {
        const map = mapInstance.current;
        if (!map) return;

        const facilityIcon = L.divIcon({
            className: "flood-facility-marker",
            html: "<span>⌂</span>",
            iconSize: [28, 28],
            iconAnchor: [14, 14],
        });
        facilityMarkers.current.forEach((marker) => marker.remove());
        facilityMarkers.current = facilityData.map((facility) => L.marker(facility.position, { icon: facilityIcon })
            .addTo(map)
            .bindPopup(createFacilityPopup(facility)));

        return () => {
            facilityMarkers.current.forEach((marker) => marker.remove());
            facilityMarkers.current = [];
        };
    }, [facilityData]);

    useEffect(() => {
        const map = mapInstance.current;
        if (!map) return undefined;

        const location = preview ? previewLocation : coords;
        const updateMarker = () => {
            userLocationLayers.current.marker?.remove();
            userLocationLayers.current.accuracy?.remove();
            userLocationLayers.current = { marker: null, accuracy: null };
            const position = location && [location.latitude, location.longitude];
            if (!position || (preview && !map.getBounds().contains(position))) return;

            userLocationLayers.current.marker = L.circleMarker(position, {
                radius: 8,
                color: "#fff",
                weight: 3,
                fillColor: "#2563eb",
                fillOpacity: 1,
            }).addTo(map).bindPopup(preview ? "You are here" : "Your location");
            if (!preview && location.accuracy > 0) {
                userLocationLayers.current.accuracy = L.circle(position, {
                    radius: location.accuracy,
                    color: "#2563eb",
                    fillColor: "#2563eb",
                    fillOpacity: 0.12,
                    weight: 1,
                }).addTo(map);
            }
        };
        updateMarker();
        map.on("moveend", updateMarker);
        return () => {
            map.off("moveend", updateMarker);
            userLocationLayers.current.marker?.remove();
            userLocationLayers.current.accuracy?.remove();
            userLocationLayers.current = { marker: null, accuracy: null };
        };
    }, [coords, preview, previewLocation]);

    useEffect(() => {
        const metadata = gfmMetadata.current;
        const layer = gfmLayer.current;
        const time = metadata && getTimeForDate(metadata, gfmDate);
        if (!metadata || !layer || !time) return;
        gfmTileLoaded.current = false;
        setGfmStatus("loading");
        layer.setParams({ time });
        onSatelliteDateChange?.(gfmDate);
    }, [gfmDate, onSatelliteDateChange]);

    useEffect(() => {
        if (!mapInstance.current) return;
        weatherMarkers.current.forEach((marker) => marker.remove());
        const weatherIcon = L.divIcon({
            className: "flood-weather-marker",
            html: '<span>⌂</span>',
            iconSize: [26, 26],
            iconAnchor: [13, 13],
        });
        weatherMarkers.current = (currentWeather ? [currentWeather] : []).map((weather) => L.marker([weather.lat, weather.lng], { icon: weatherIcon })
            .addTo(mapInstance.current)
            .bindPopup(formatWeatherPopup(weather)));
    }, [currentWeather]);

    useEffect(() => {
        if (!mapInstance.current) return;
        reportMarkers.current.forEach((marker) => marker.remove());
        reportCircles.current.forEach((circle) => circle.remove());
        const colors = {
            Evacuate: "#dc2626",
            Alert: "#f97316",
            Monitor: "#facc15",
        };
        reportMarkers.current = floodReports.map((report) => {
            const icon = L.divIcon({
                className: `flood-report-marker flood-report-marker--${report.level.toLowerCase()}`,
                iconSize: [28, 28],
                iconAnchor: [14, 14],
            });
            return L.marker([report.lat, report.lng], { icon }) 
                .setZIndexOffset(report.level === "Evacuate" ? 300 : report.level === "Alert" ? 200 : 0)
                .addTo(mapInstance.current)
                .bindPopup(createReportPopup(report));
        });
        reportCircles.current = floodReports.map((report) => L.circle(
            [report.lat, report.lng],
            {
                pane: "floodReportCircles",
                radius: report.radiusMeters,
                color: colors[report.level],
                fillColor: colors[report.level],
                fillOpacity: 0.2,
                weight: 2,
            },
        ).addTo(mapInstance.current).bindPopup(createReportPopup(report)));
    }, [floodReports]);

    function toggleRadar(visible) {
        radarVisibleRef.current = visible;
        setRadarVisible(visible);
        if (!radarLayer.current || !mapInstance.current) return;
        if (visible) radarLayer.current.addTo(mapInstance.current);
        else radarLayer.current.remove();
    }

    function toggleEstimatedRaster(visible) {
        estimatedRasterVisibleRef.current = visible;
        setEstimatedRasterVisible(visible);
        const layer = estimatedRasterLayerRef.current;
        if (!layer || !mapInstance.current) return;
        if (visible) layer.addTo(mapInstance.current);
        else layer.remove();
    }

    function toggleNoah(visible) {
        const map = mapInstance.current;
        const layer = hazardLayerRef.current;
        if (!map || !layer) return;
        if (visible) map.addLayer(layer);
        else map.removeLayer(layer);
    }

    return (
        <div className={`relative h-full overflow-hidden bg-slate-200 ${preview ? "min-h-0 flood-map-preview" : "min-h-[24rem] flood-map-full"}`}>
            <div ref={mapElement} className={`h-full w-full ${preview ? "min-h-0" : "min-h-[24rem]"}`} aria-label={`${preview ? "Preview of" : "Interactive"} Batangas City flood hazard map`} />
            {!preview && <div className="flood-map-layers absolute right-3 top-3 z-[650]">
                <button
                    type="button"
                    className="flood-map-panel-button"
                    aria-expanded={layersOpen}
                    aria-controls="flood-map-layers-panel"
                    onClick={() => setLayersOpen((open) => !open)}
                >
                    Layers
                </button>
                {layersOpen && <div id="flood-map-layers-panel" className="flood-map-panel">
                    <label className="flood-map-layer-option">
                        <input type="checkbox" checked={radarVisible} onChange={(event) => toggleRadar(event.target.checked)} />
                        <span>Rain radar</span>
                    </label>
                    <label className="flood-map-layer-option">
                        <input
                            type="checkbox"
                            checked={estimatedRasterVisible}
                            onChange={(event) => toggleEstimatedRaster(event.target.checked)}
                        />
                        <span>Estimated flood risk</span>
                    </label>
                    <label className="flood-map-layer-option">
                        <input type="checkbox" checked={noahVisible} onChange={(event) => toggleNoah(event.target.checked)} />
                        <span>Flood-prone areas (NOAH)</span>
                    </label>
                    <label className="flood-map-date-control">
                        <span>Satellite date</span>
                        <input
                            type="date"
                            value={gfmDate}
                            min={gfmRange.min}
                            max={gfmRange.max}
                            onChange={(event) => setGfmDate(event.target.value)}
                            disabled={!gfmMetadata.current}
                            aria-label="Satellite date"
                        />
                    </label>
                </div>}
            </div>}
            {!preview && <div className="flood-map-legend absolute bottom-3 left-3 z-[650]">
                {legendOpen && <div id="flood-map-legend-panel" className="flood-map-panel flood-map-legend-panel">
                    <p className="font-semibold">Estimated flood risk</p>
                    <div className="flood-map-legend-classes">
                        <LegendCard variant="estimated-low" label="Low" />
                        <LegendCard variant="estimated-medium" label="Medium" />
                        <LegendCard variant="estimated-high" label="High" />
                    </div>
                    <div className="flood-map-legend-symbols">
                        <span><i className="flood-map-symbol flood-map-symbol-report">!</i> Flood report</span>
                        <span><i className="flood-map-symbol flood-map-symbol-evacuation">⌂</i> Evacuation center</span>
                        <span><i className="flood-map-symbol flood-map-symbol-satellite" /> Satellite flood data</span>
                    </div>
                    <p className="flood-map-legend-note">Estimated from rainfall — not observed flooding.</p>
                </div>}
                <button
                    type="button"
                    className="flood-map-panel-button"
                    aria-expanded={legendOpen}
                    aria-controls="flood-map-legend-panel"
                    onClick={() => setLegendOpen((open) => !open)}
                >
                    Legend
                </button>
            </div>}
            {!preview && statusMessage && statusVisible && (
                <p
                    role={statusMessage.persistent ? "alert" : "status"}
                    className={`flood-map-status absolute left-1/2 z-[650] -translate-x-1/2 ${statusMessage.persistent ? "flood-map-status-error" : ""}`}
                >
                    {statusMessage.text}
                </p>
            )}
        </div>
    );
}

export default FloodMapLeaflet;