import FloodYellow from "../assets/flood-warning-icons/flood-yellow.png";
import FloodRed from "../assets/flood-warning-icons/flood-red.png";
import FloodGreen from "../assets/flood-warning-icons/flood-green.png";
import FloodOrange from "../assets/flood-warning-icons/flood-orange.png";
import GreenRainfall from "../assets/rainfall-icons/green-rainfall.png";
import OrangeRainfall from "../assets/rainfall-icons/orange-rainfall.png";
import RainRed from "../assets/rainfall-icons/red-rainfall.png";
import YellowRainfall from "../assets/rainfall-icons/yellow-rainfall.png";

const floodStatusIcons = {
    high: FloodRed,
    moderate: FloodOrange,
    low: FloodYellow,
    safe: FloodGreen,
};

const rainfallIcons = {
    safe: GreenRainfall,
    low: YellowRainfall,
    moderate: OrangeRainfall,
    high: RainRed,
};

export const getFloodStatusIcon = (risk) =>
    floodStatusIcons[risk] || null;

export const getAlertIcon = (type, severity) => {
    if (type === "rainfall") {
        return rainfallIcons[severity] || rainfallIcons.moderate;
    }

    return null;
};


export const defaultHomeData = {
    weather: {
        temperature: "—",
        condition: "Weather data temporarily unavailable",
        location: "Batangas City",
        date: "—",
        time: "—",
    },
    floodStatus: {
        location: "Weather data temporarily unavailable",
        level: "No data",
        risk: "unknown",
    },
    activeAlert: {
        title: "Flood safety advisory",
        description:
            "Avoid low-lying areas. Check the flood map before travelling.",
        type: "rainfall",
        severity: "moderate",
        updatedAt: "Today, 4:48 PM",
        source: "AGOS System Monitoring",
    },
    hotlines: [],
};
