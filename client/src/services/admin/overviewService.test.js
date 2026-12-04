import { describe, expect, it, vi } from "vitest";

vi.mock("../../lib/supabaseClient", () => ({ supabase: {} }));
vi.mock("../weatherService", () => ({ getWeather: vi.fn() }));
vi.mock("../floodReportsService", () => ({ listFloodReports: vi.fn() }));
vi.mock("./communicationsService", () => ({ listAlerts: vi.fn() }));
vi.mock("./reportsService", () => ({ listReports: vi.fn() }));
vi.mock("./auditService", () => ({ listAudit: vi.fn() }));

import { getWeather } from "../weatherService";
import { listFloodReports } from "../floodReportsService";
import { listAlerts } from "./communicationsService";
import { listReports } from "./reportsService";
import { listAudit } from "./auditService";
import {
    filterActiveAlerts,
    getOverview,
    mapFloodConditionReports,
} from "./overviewService";

describe("admin dashboard overview data", () => {
    it("matches the communications page's active-status definition", () => {
        const alerts = [
            { id: "active", status: "active", startsAt: "2026-12-03T23:00:00.000Z", expiresAt: "2026-12-04T01:00:00.000Z" },
            { id: "scheduled", status: "active", startsAt: "2026-12-04T02:00:00.000Z", expiresAt: "2026-12-04T03:00:00.000Z" },
            { id: "expired", status: "active", startsAt: "2026-12-03T21:00:00.000Z", expiresAt: "2026-12-03T22:00:00.000Z" },
            { id: "draft", status: "draft", startsAt: "2026-12-03T21:00:00.000Z", expiresAt: "2026-12-04T22:00:00.000Z" },
        ];

        expect(filterActiveAlerts(alerts).map(({ id }) => id)).toEqual([
            "scheduled",
            "active",
            "expired",
        ]);
    });

    it("maps admin flood reports into dashboard map and risk levels", () => {
        const conditions = mapFloodConditionReports([
            { id: "one", lat: "13.75", lng: "121.05", level: "Evacuate", locationName: "Sta. Rita" },
            { id: "two", lat: 13.76, lng: 121.06, level: "Alert", locationName: "Alangilan" },
            { id: "three", lat: 13.77, lng: 121.07, level: "Monitor", locationName: "Cuta" },
        ]);

        expect(conditions.map(({ latitude, longitude, severity, barangays }) => ({
            latitude,
            longitude,
            severity,
            name: barangays.name,
        }))).toEqual([
            { latitude: 13.75, longitude: 121.05, severity: "evacuate", name: "Sta. Rita" },
            { latitude: 13.76, longitude: 121.06, severity: "affected", name: "Alangilan" },
            { latitude: 13.77, longitude: 121.07, severity: "monitor", name: "Cuta" },
        ]);
    });

    it("includes expired reports that are still pending moderation", async () => {
        vi.mocked(listReports).mockResolvedValue([
            {
                id: "expired-pending",
                type: "Flooded road",
                status: "pending",
                createdAt: "2026-11-25T13:06:03.000Z",
                expiresAt: "2026-11-25T19:06:03.000Z",
            },
        ]);
        vi.mocked(listAlerts).mockResolvedValue([]);
        vi.mocked(listFloodReports).mockResolvedValue([]);
        vi.mocked(listAudit).mockResolvedValue([]);
        vi.mocked(getWeather).mockResolvedValue(null);

        const overview = await getOverview();

        expect(overview.reports.pending).toBe(1);
        expect(overview.reports.items[0].id).toBe("expired-pending");
    });
});
