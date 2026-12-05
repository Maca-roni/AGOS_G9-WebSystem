import { supabase } from "../../lib/supabaseClient";
import { getReportMatchSummary, reportsMatch } from "../../lib/adminRules";
import { getWeather } from "../weatherService";
import { listFloodReports } from "../floodReportsService";
import { listAlerts } from "./communicationsService";
import { listReports } from "./reportsService";
import { listAudit } from "./auditService";

const floodLevelSeverity = {
    Evacuate: "evacuate",
    Alert: "affected",
    Monitor: "monitor",
};

export function filterActiveAlerts(alerts) {
    return (alerts || [])
        .filter((alert) => alert.status === "active")
        .sort((first, second) => (
            new Date(second.createdAt || second.created_at || second.startsAt || second.starts_at).getTime()
            - new Date(first.createdAt || first.created_at || first.startsAt || first.starts_at).getTime()
        ));
}

export function mapFloodConditionReports(reports) {
    return (reports || []).map((report) => ({
        ...report,
        latitude: Number(report.lat),
        longitude: Number(report.lng),
        severity: floodLevelSeverity[report.level] || "monitor",
        barangays: { name: report.locationName || "Unknown location" },
    }));
}

function mapPendingReports(rows) {
    const pendingReports = (rows || []).filter(
        (report) => report.status === "pending",
    );
    const summary = getReportMatchSummary(pendingReports);
    return {
        summary,
        total: pendingReports.length,
        reports: pendingReports.slice(0, 3).map((report) => {
            const related = pendingReports.filter(
                (item) => reportsMatch(report, item),
            );
            return {
                ...report,
                matchSummary: getReportMatchSummary(related),
            };
        }),
    };
}

export async function getOverview() {
    const results = await Promise.allSettled([
        listReports({ status: "pending" }),
        listAlerts(),
        listFloodReports(),
        listAudit(),
        getWeather(),
    ]);
    const [reportsResult, alertsResult, conditionsResult, auditResult, weatherResult] = results;
    const supabaseHealthy = results
        .slice(0, 4)
        .every((result) => result.status === "fulfilled");
    const weatherHealthy = weatherResult.status === "fulfilled";

    if (!supabaseHealthy && !weatherHealthy) {
        throw new Error("Supabase and weather data are unavailable.");
    }

    const pending = reportsResult.status === "fulfilled"
        ? mapPendingReports(reportsResult.value)
        : { total: 0, reports: [], summary: { distinctReporters: 0, conflicts: 0 } };
    const allActiveAlerts = alertsResult.status === "fulfilled"
        ? filterActiveAlerts(alertsResult.value)
        : [];
    const alerts = allActiveAlerts.slice(0, 3);
    const conditions = conditionsResult.status === "fulfilled"
        ? mapFloodConditionReports(conditionsResult.value)
        : [];
    const activity = auditResult.status === "fulfilled" ? auditResult.value.slice(0, 5) : [];
    const sourceFailures = [
        !supabaseHealthy && "Supabase",
        !weatherHealthy && "Weather",
    ].filter(Boolean);

    return {
        reports: {
            pending: pending.total,
            items: pending.reports,
            matchSummary: pending.summary,
        },
        // Counts use the full lists; only the preview lists are limited to 3 items.
        activeAlerts: allActiveAlerts.length,
        immediateActionAlerts: allActiveAlerts.filter((alert) => alert.severity === "evacuate").length,
        alerts,
        conditions,
        affectedLocations: new Set(conditions
            .filter((condition) => ["affected", "evacuate"].includes(condition.severity))
            .map((condition) => condition.barangays?.name || condition.id)).size,
        activities: activity,
        weather: weatherResult.status === "fulfilled" ? weatherResult.value : null,
        connectedSources: Number(supabaseHealthy) + Number(weatherHealthy),
        sourceFailures,
    };
}

export function subscribeToOverview(onChange) {
    const channel = supabase
        .channel("admin-overview")
        .on("postgres_changes", { event: "*", schema: "public", table: "reports" }, onChange)
        .on("postgres_changes", { event: "*", schema: "public", table: "alerts" }, onChange)
        .on("postgres_changes", { event: "*", schema: "public", table: "flood_reports" }, onChange)
        .on("postgres_changes", { event: "*", schema: "public", table: "audit_events" }, onChange)
        .subscribe();

    const timer = window.setInterval(onChange, 30000);
    const handleVisibility = () => {
        if (document.visibilityState === "visible") onChange();
    };
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
        window.clearInterval(timer);
        document.removeEventListener("visibilitychange", handleVisibility);
        supabase.removeChannel(channel);
    };
}