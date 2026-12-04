import { describe, expect, it } from "vitest";
import { safeUrl } from "./safeUrl";

describe("safeUrl", () => {
    it("allows HTTP, HTTPS, telephone, and email links", () => {
        expect(safeUrl("https://example.com")).toBe("https://example.com");
        expect(safeUrl("http://example.com")).toBe("http://example.com");
        expect(safeUrl("tel:+123456789")).toBe("tel:+123456789");
        expect(safeUrl("mailto:help@example.com")).toBe("mailto:help@example.com");
    });

    it("rejects unsafe and malformed schemes", () => {
        expect(safeUrl("javascript:alert(1)")).toBe("");
        expect(safeUrl("data:text/html,test")).toBe("");
        expect(safeUrl("blob:https://example.com/id")).toBe("");
        expect(safeUrl("http://[")).toBe("");
    });

    it("keeps relative in-app URLs and rejects non-string values", () => {
        expect(safeUrl("/profile")).toBe("/profile");
        expect(safeUrl("#report-form")).toBe("#report-form");
        expect(safeUrl(null)).toBe("");
    });
});
