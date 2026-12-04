import { describe, expect, it, vi } from "vitest";

vi.mock("../../lib/supabaseClient", () => ({ supabase: {} }));
vi.mock("./auditService", () => ({ recordAudit: vi.fn() }));

import { validateEvacuationCenter } from "./evacuationCentersService";
import { validateHotline } from "./hotlinesService";

describe("resource directory validation", () => {
    it("accepts phone numbers with ordinary parentheses and separators", () => {
        expect(validateHotline({
            name: "City DRRMO",
            number: "(043) 700-0000",
            active: true,
        })).toEqual({
            name: "City DRRMO",
            number: "(043) 700-0000",
            category: "",
            active: true,
        });
    });

    it("rejects malformed hotline numbers", () => {
        expect(() => validateHotline({
            name: "City DRRMO",
            number: "call us",
        })).toThrow("Enter a valid phone number");
    });

    it("requires coordinates and non-over-capacity occupancy", () => {
        const valid = {
            name: "Covered Court",
            address: "Batangas City",
            latitude: "13.75",
            longitude: "121.05",
            capacity: "100",
            occupied: "80",
            status: "open",
        };
        expect(validateEvacuationCenter(valid)).toMatchObject({
            latitude: 13.75,
            longitude: 121.05,
            capacity: 100,
            occupied: 80,
            status: "open",
        });
        expect(() => validateEvacuationCenter({
            ...valid,
            occupied: "101",
        })).toThrow("Occupancy must be a whole number");
        expect(() => validateEvacuationCenter({
            ...valid,
            latitude: "",
        })).toThrow("Enter a valid latitude");
        expect(() => validateEvacuationCenter({
            ...valid,
            occupied: "",
        })).toThrow("Occupancy must be a whole number");
    });
});
