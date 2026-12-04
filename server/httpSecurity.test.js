import test from "node:test";
import assert from "node:assert/strict";
import { createCorsHeaders, createRateLimiter, getClientIp } from "./httpSecurity.js";

test("client IP trusts only the configured rightmost proxy hops", () => {
    const request = {
        headers: { "x-forwarded-for": "forged, 198.51.100.10, 203.0.113.20" },
        socket: { remoteAddress: "10.0.0.8" },
    };
    assert.equal(getClientIp(request), "203.0.113.20");
    assert.equal(getClientIp(request, 2), "198.51.100.10");
    assert.equal(getClientIp(request, 0), "10.0.0.8");
    assert.equal(getClientIp({ headers: {}, socket: request.socket }), "10.0.0.8");
});

test("CORS echoes only an allowed origin and varies matching responses", () => {
    const allowlist = ["https://agos.example", "https://admin.example"];
    assert.deepEqual(
        createCorsHeaders({ headers: { origin: "https://agos.example" } }, allowlist),
        {
            "Access-Control-Allow-Origin": "https://agos.example",
            "Access-Control-Allow-Headers": "Content-Type, Authorization",
            "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
            Vary: "Origin",
        },
    );
    assert.deepEqual(
        createCorsHeaders({ headers: { origin: "https://attacker.example" } }, allowlist),
        {},
    );
});

test("rate limits include Retry-After and prune expired IP buckets", () => {
    let timestamp = 10_000;
    const limiter = createRateLimiter({ limit: 1, windowMs: 60_000, now: () => timestamp });
    limiter.check("first");
    assert.throws(() => limiter.check("first"), (error) => {
        assert.equal(error.status, 429);
        assert.equal(error.retryAfterSeconds, 60);
        return true;
    });

    timestamp += 60_000;
    limiter.check("second");
    assert.equal(limiter.size, 1);
});
