import pngjs from "pngjs";

const { PNG } = pngjs;
const CLASS_COLORS = {
    1: [0xfa, 0xcc, 0x15],
    2: [0xf9, 0x73, 0x16],
    3: [0xdc, 0x26, 0x26],
};

export function encodeRiskPng(classes, width, height, opacity = 153) {
    if (classes.length !== width * height) {
        throw new Error("Flood risk classes do not match the PNG dimensions.");
    }

    const png = new PNG({ width, height, filterType: PNG.FILTER_NONE });
    for (let index = 0; index < classes.length; index += 1) {
        const pixelOffset = index * 4;
        const color = CLASS_COLORS[classes[index]];
        if (!color) {
            png.data[pixelOffset + 3] = 0;
            continue;
        }
        png.data[pixelOffset] = color[0];
        png.data[pixelOffset + 1] = color[1];
        png.data[pixelOffset + 2] = color[2];
        png.data[pixelOffset + 3] = opacity;
    }

    return PNG.sync.write(png);
}
