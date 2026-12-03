import test from "node:test";
import assert from "node:assert/strict";
import { createCache } from "./cache.js";

test("cache returns values until their TTL expires", () => {
    let currentTime = 100;
    const cache = createCache({ ttlMs: 50, maxEntries: 2, now: () => currentTime });

    cache.set("key", "value");
    assert.equal(cache.get("key"), "value");
    currentTime = 150;
    assert.equal(cache.get("key"), undefined);
});

test("cache entries can be invalidated and the cache stays bounded", () => {
    const cache = createCache({ ttlMs: 100, maxEntries: 2, now: () => 100 });
    cache.set("first", 1);
    cache.set("second", 2);
    cache.set("third", 3);

    assert.equal(cache.get("first"), undefined);
    assert.equal(cache.delete("second"), true);
    assert.equal(cache.get("second"), undefined);
    assert.equal(cache.get("third"), 3);
});
