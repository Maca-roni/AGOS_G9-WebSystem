export const MAX_REPORT_IMAGES = 5;
export const MAX_REPORT_IMAGE_SIZE = 5 * 1024 * 1024;

export async function detectReportImageType(file) {
    if (!file || file.size < 12 || file.size > MAX_REPORT_IMAGE_SIZE) return null;

    const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    const isJpeg = header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
    const isPng = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
        .every((byte, index) => header[index] === byte);
    const isWebp = String.fromCharCode(...header.slice(0, 4)) === "RIFF"
        && String.fromCharCode(...header.slice(8, 12)) === "WEBP";

    if (isJpeg) return "image/jpeg";
    if (isPng) return "image/png";
    if (isWebp) return "image/webp";
    return null;
}
