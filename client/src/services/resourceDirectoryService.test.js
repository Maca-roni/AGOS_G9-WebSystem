import { describe, expect, it, vi } from "vitest";

vi.mock("../lib/supabaseClient", () => ({ supabase: {} }));

import {
    hasEvacuationCenterSpace,
    mapActiveHotlineRow,
    mapEvacuationCenterRow,
} from "./resourceDirectoryService";

describe("public resource directory models", () => {
    it("maps active hotlines to the public contact shape", () => {
        expect(mapActiveHotlineRow({
            id: "hotline-1",
            name: "City DRRMO",
            number: "(043) 700-0000",
            category: null,
            active: true,
        })).toMatchObject({
            id: "hotline-1",
            label: "City DRRMO",
            number: "(043) 700-0000",
            category: "",
            active: true,
        });
    });

    it("maps center coordinates and unknown capacity without inventing occupancy", () => {
        const center = mapEvacuationCenterRow({
            id: "center-1",
            name: "City Hall",
            address: "Batangas City",
            latitude: "13.75",
            longitude: "121.05",
            capacity: null,
            occupied: null,
            status: "open",
        });

        expect(center.position).toEqual([13.75, 121.05]);
        expect(center.capacity).toBeNull();
        expect(center.occupied).toBeNull();
        expect(center.status).toBe("open");
    });

    it("only routes to open centers with confirmed remaining capacity", () => {
        expect(hasEvacuationCenterSpace({
            status: "open",
            capacity: 100,
            occupied: 75,
        })).toBe(true);
        expect(hasEvacuationCenterSpace({
            status: "open",
            capacity: null,
            occupied: null,
        })).toBe(false);
        expect(hasEvacuationCenterSpace({
            status: "open",
            capacity: 100,
            occupied: 100,
        })).toBe(false);
        expect(hasEvacuationCenterSpace({
            status: "closed",
            capacity: 100,
            occupied: 50,
        })).toBe(false);
    });
});
