import { defaultHomeData } from "../data/homeData";
import { listActiveHotlines } from "./resourceDirectoryService";
import {
    listPublicCommunications,
    subscribeToPublicCommunications,
} from "./publicCommunicationsService";
import { getHomeWeather, getWeather } from "./weatherService";
import { getFloodRiskLevel } from "../lib/floodRisk";

const mapHotlineNumbers = (hotline) => {
    const value = hotline.number ?? hotline.numbers ?? "";

    if (Array.isArray(value)) {
        return value.flatMap((number) =>
            String(number)
                .split(/[,/]/)
                .map((item) => item.trim())
                .filter(Boolean),
        );
    }

    return String(value)
        .split(/[,/]/)
        .map((number) => number.trim())
        .filter(Boolean);
};

const getHotlines = async () => {
    const hotlines = await listActiveHotlines();
    return hotlines.map((hotline) => ({
        id: hotline.id,
        name: hotline.name,
        numbers: mapHotlineNumbers(hotline),
    }));
};

const getHomeDashboard = async () => {
    const [
        weatherResult,
        hotlinesResult,
        communicationsResult,
        floodWeatherResult,
    ] =
        await Promise.allSettled([
            getHomeWeather(),
            getHotlines(),
            listPublicCommunications(),
            getWeather(),
        ]);

    if (
        weatherResult.status === "rejected" &&
        hotlinesResult.status === "rejected"
    ) {
        throw new Error("Unable to load weather and hotline data.");
    }

    const alert =
        communicationsResult.status === "fulfilled"
            ? communicationsResult.value.alerts[0]
            : null;

    if (hotlinesResult.status === "rejected") {
        console.error("Unable to load public hotline directory.", hotlinesResult.reason);
    }

    if (weatherResult.status === "rejected") {
        console.error("Unable to load current weather.", weatherResult.reason);
    }
    if (floodWeatherResult.status === "rejected") {
        console.error("Unable to load flood rainfall weather.", floodWeatherResult.reason);
    }

    const floodRisk =
        floodWeatherResult.status === "fulfilled"
            ? getFloodRiskLevel(floodWeatherResult.value)
            : null;
    const isPartialFloodWeather =
        floodWeatherResult.status === "fulfilled" && Boolean(floodWeatherResult.value.partial);

    return {
        ...defaultHomeData,
        weather:
            weatherResult.status === "fulfilled"
                ? weatherResult.value
                : defaultHomeData.weather,
        hotlines:
            hotlinesResult.status === "fulfilled"
                ? hotlinesResult.value
                : [],
        hotlineDirectoryError:
            hotlinesResult.status === "rejected"
                ? "Emergency hotline data is unavailable."
                : "",
        floodStatus:
            floodRisk
                ? {
                      risk: floodRisk,
                      level: `${floodRisk.replace(/^./, (letter) => letter.toUpperCase())} Risk`,
                      location: "Batangas City",
                      updatedAt: floodWeatherResult.value.lastUpdated.toLocaleString(),
                      partial: isPartialFloodWeather,
                      source: isPartialFloodWeather
                          ? "AGOS weather estimate (partial)"
                          : "AGOS weather estimate",
                  }
                : defaultHomeData.floodStatus,
        activeAlert: alert
            ? {
                  title: alert.title,
                  description: alert.description,
                  type: "rainfall",
                  severity:
                      alert.severity === "safe"
                          ? "safe"
                          : alert.severity === "monitor"
                            ? "moderate"
                            : "high",
                  updatedAt: alert.startsAt
                      ? new Date(alert.startsAt).toLocaleString()
                      : "Just now",
                  source: alert.source,
              }
            : {
                  ...defaultHomeData.activeAlert,
                  title: "No active alerts",
              },
    };
};

export { getHomeDashboard, subscribeToPublicCommunications };
