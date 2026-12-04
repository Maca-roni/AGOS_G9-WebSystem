import test from "node:test";
import assert from "node:assert/strict";
import { createWeatherCache } from "./weather.js";

test("concurrent calls share one upstream fetch", async () => {
    let fetches = 0;
    let resolveFetch;
    const weatherCache = createWeatherCache({
        now: () => 1_000,
        fetchImpl: () => {
            fetches += 1;
            return new Promise((resolve) => {
                resolveFetch = () => resolve({
                    ok: true,
                    status: 200,
                    json: async () => ({ current: { temperature_2m: 30 } }),
                });
            });
        },
    });

    const firstCall = weatherCache.get("current");
    const secondCall = weatherCache.get("current");
    assert.equal(fetches, 1);

    resolveFetch();
    const [first, second] = await Promise.all([firstCall, secondCall]);
    assert.deepEqual(first, {
        data: { current: { temperature_2m: 30 } },
        cachedAt: 1_000,
        stale: false,
    });
    assert.deepEqual(second, first);
    assert.equal(fetches, 1);
});

test("serves stale data on 429 and skips upstream fetches during cooldown", async () => {
    let currentTime = 1_000;
    let fetches = 0;
    const weatherCache = createWeatherCache({
        ttlMs: 10 * 60 * 1000,
        staleMs: 6 * 60 * 60 * 1000,
        cooldownMs: 15 * 60 * 1000,
        now: () => currentTime,
        fetchImpl: async () => {
            fetches += 1;
            if (fetches === 1) {
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({ hourly: { precipitation: [1.5] } }),
                };
            }
            return {
                ok: false,
                status: 429,
                body: { cancel: async () => {} },
            };
        },
    });

    const fresh = await weatherCache.get("hourly");
    assert.equal(fresh.stale, false);
    assert.equal(fetches, 1);

    currentTime += 11 * 60 * 1000;
    const staleAfter429 = await weatherCache.get("hourly");
    assert.deepEqual(staleAfter429, {
        data: { hourly: { precipitation: [1.5] } },
        cachedAt: 1_000,
        stale: true,
    });
    assert.equal(fetches, 2);

    currentTime += 5 * 60 * 1000;
    const staleInCooldown = await weatherCache.get("hourly");
    assert.deepEqual(staleInCooldown, staleAfter429);
    assert.equal(fetches, 2);
});

test("throws on 429 when no stale data exists and stays in cooldown", async () => {
    let currentTime = 1_000;
    let fetches = 0;
    const weatherCache = createWeatherCache({
        cooldownMs: 15 * 60 * 1000,
        now: () => currentTime,
        fetchImpl: async () => {
            fetches += 1;
            return {
                ok: false,
                status: 429,
                body: { cancel: async () => {} },
            };
        },
    });

    await assert.rejects(() => weatherCache.get("current"), /429/);
    assert.equal(fetches, 1);

    currentTime += 5 * 60 * 1000;
    await assert.rejects(() => weatherCache.get("current"), /unavailable/);
    assert.equal(fetches, 1);
});
