import { describe, expect, it } from "vitest";
import { detectReportImageType } from "./imageValidation";

describe("detectReportImageType", () => {
    it("recognizes JPEG, PNG, and WebP signatures", async () => {
        const jpeg = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0, 0, 0, 0, 0, 0, 0, 0, 0])]);
        const png = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])]);
        const webp = new Blob(["RIFF", new Uint8Array([0, 0, 0, 0]), "WEBP"]);

        await expect(detectReportImageType(jpeg)).resolves.toBe("image/jpeg");
        await expect(detectReportImageType(png)).resolves.toBe("image/png");
        await expect(detectReportImageType(webp)).resolves.toBe("image/webp");
    });

    it("rejects unsupported signatures and files over the size limit", async () => {
        const unsupported = new Blob(["not an image"]);
        const oversized = {
            size: 5 * 1024 * 1024 + 1,
            slice: () => new Blob(),
        };

        await expect(detectReportImageType(unsupported)).resolves.toBeNull();
        await expect(detectReportImageType(oversized)).resolves.toBeNull();
    });
});
