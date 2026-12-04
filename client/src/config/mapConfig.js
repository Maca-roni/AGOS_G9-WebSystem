export const floodMapConfig = {
    center: [13.7565, 121.0583],
    zoom: 13,
    minZoom: 11,
    maxZoom: 18,
    maxBounds: [
        [13.62, 120.9],
        [13.9, 121.22],
    ],
    // OSM public tiles are for light use. Move this URL to a hosted provider such as MapTiler for real traffic.
    tileUrl: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    tileAttribution: '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors</a>',
    hazardDataPath: "/data/batangas-flood-25yr.geojson",
};

export const safetyDestinations = [
    {
        id: "batangas-city-sports-coliseum",
        name: "Batangas City Sports Coliseum",
        type: "evacuation",
        position: [13.7569, 121.0583],
    },
    {
        id: "batangas-medical-center",
        name: "Batangas Medical Center",
        type: "hospital",
        position: [13.7682, 121.0612],
    },
    {
        id: "batangas-city-hall",
        name: "Batangas City Hall",
        type: "safe-zone",
        position: [13.7561, 121.0589],
    },
    {
        id: "batangas-state-university-alangilan",
        name: "Batangas State University - Alangilan",
        type: "evacuation",
        position: [13.7828, 121.0722],
    },
    {
        id: "batangas-city-grand-terminal",
        name: "Batangas City Grand Terminal",
        type: "safe-zone",
        position: [13.7724, 121.0647],
    },
    {
        id: "university-of-batangas",
        name: "University of Batangas",
        type: "evacuation",
        position: [13.7528, 121.0581],
    },
    {
        id: "batangas-national-high-school",
        name: "Batangas National High School",
        type: "evacuation",
        position: [13.7564, 121.0628],
    },
    {
        id: "diversion-road-covered-court",
        name: "Diversion Road Covered Court",
        type: "evacuation",
        position: [13.7652, 121.0733],
    },
    {
        id: "batangas-port",
        name: "Batangas Port Passenger Terminal",
        type: "safe-zone",
        position: [13.7459, 121.0481],
    },
    {
        id: "lpu-batangas",
        name: "Lyceum of the Philippines University - Batangas",
        type: "evacuation",
        position: [13.7705, 121.0615],
    },
    {
        id: "diversion-road-medical-center",
        name: "Mary Mediatrix Medical Center",
        type: "hospital",
        position: [13.7701, 121.0665],
    },
    {
        id: "metro-pacific-batangas",
        name: "Metro Antipolo Hospital and Medical Center - Batangas",
        type: "hospital",
        position: [13.7667, 121.0642],
    },
    {
        id: "sta-rita-covered-court",
        name: "Sta. Rita Covered Court",
        type: "evacuation",
        position: [13.7418, 121.0627],
    },
];

export const hazardStyles = {
    low: { color: "#D97706", fillColor: "#FACC15" },
    medium: { color: "#C2410C", fillColor: "#F97316" },
    high: { color: "#B91C1C", fillColor: "#DC2626" },
};

export function getHazardStyle(feature) {
    const level = String(feature?.properties?.Var || feature?.properties?.hazard_level || "1");
    const styleKey = { "1": "low", "2": "medium", "3": "high" }[level] || level.toLowerCase();
    return {
        ...hazardStyles[styleKey] || hazardStyles.low,
        fillOpacity: 0.28,
        opacity: 0.9,
        weight: 1.5,
    };
}