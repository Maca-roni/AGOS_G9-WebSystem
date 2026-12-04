const ALLOWED_PROTOCOLS = new Set(["https:", "http:", "tel:", "mailto:"]);

export function safeUrl(value) {
    if (typeof value !== "string") return "";
    const candidate = value.trim();
    if (!candidate) return "";

    try {
        const baseUrl = globalThis.location?.href || "https://safe-url.invalid/";
        const url = new URL(candidate, baseUrl);
        return ALLOWED_PROTOCOLS.has(url.protocol) ? candidate : "";
    } catch {
        return "";
    }
}
