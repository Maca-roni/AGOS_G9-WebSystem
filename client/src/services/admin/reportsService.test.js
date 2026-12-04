import { beforeEach, describe, expect, it, vi } from "vitest";

const { supabaseMock } = vi.hoisted(() => ({
    supabaseMock: {
        auth: { getUser: vi.fn() },
        from: vi.fn(),
    },
}));

vi.mock("../../lib/supabaseClient", () => ({ supabase: supabaseMock }));

import { aggregateReports, listReports } from "./reportsService";

function makeQuery(result) {
    const query = {
        select: vi.fn(() => query),
        eq: vi.fn(() => query),
        order: vi.fn(() => query),
        single: vi.fn(() => Promise.resolve(result)),
        then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
    };
    return query;
}

describe("community report moderation queue", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        supabaseMock.auth.getUser.mockResolvedValue({
            data: { user: { id: "admin-user" } },
            error: null,
        });

        const profileQuery = makeQuery({
            data: { id: "admin-user", role: "admin" },
            error: null,
        });
        const reportsQuery = makeQuery({
            data: [{
                id: "expired-pending",
                report_type: "flooded_road",
                location_text: "Current location",
                status: "pending",
                created_at: "2020-01-01T00:00:00.000Z",
                expires_at: "2020-01-01T06:00:00.000Z",
                report_reviews: [],
                report_media: [],
            }],
            error: null,
        });
        supabaseMock.from.mockImplementation((table) => (
            table === "profiles" ? profileQuery : reportsQuery
        ));
    });

    it("keeps an expired report in the pending moderation filter", async () => {
        const reports = await listReports({ status: "pending" });

        expect(reports).toHaveLength(1);
        expect(reports[0].status).toBe("pending");
        expect(aggregateReports(reports)).toMatchObject({
            pending: 1,
            expired: 1,
        });
    });
});
