export function createCache({ ttlMs, maxEntries, now = Date.now }) {
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
        throw new Error("Cache TTL must be a positive number.");
    }
    if (!Number.isInteger(maxEntries) || maxEntries <= 0) {
        throw new Error("Cache size must be a positive integer.");
    }

    const entries = new Map();

    function removeExpired() {
        const currentTime = now();
        for (const [key, entry] of entries) {
            if (entry.expiresAt <= currentTime) entries.delete(key);
        }
    }

    function touch(key, entry) {
        entries.delete(key);
        entries.set(key, entry);
    }

    return {
        get(key) {
            removeExpired();
            const entry = entries.get(key);
            if (!entry) return undefined;
            touch(key, entry);
            return entry.value;
        },
        set(key, value, entryTtlMs = ttlMs) {
            if (!Number.isFinite(entryTtlMs) || entryTtlMs <= 0) {
                entries.delete(key);
                return;
            }
            removeExpired();
            entries.delete(key);
            while (entries.size >= maxEntries) {
                entries.delete(entries.keys().next().value);
            }
            entries.set(key, { value, expiresAt: now() + entryTtlMs });
        },
        delete(key) {
            return entries.delete(key);
        },
        clear() {
            entries.clear();
        },
        get size() {
            removeExpired();
            return entries.size;
        },
    };
}
