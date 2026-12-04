import test from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "./config.js";

test("parses a comma-separated CORS allowlist and security limits", () => {
    const config = loadConfig({
        ALLOWED_ORIGIN: "https://agos.example, https://admin.example",
        TRUST_PROXY_HOPS: "2",
        API_RATE_LIMIT: "75",
        CHAT_DAILY_RATE_LIMIT: "25",
    });

    assert.deepEqual(config.corsOrigins, ["https://agos.example", "https://admin.example"]);
    assert.equal(config.trustProxyHops, 2);
    assert.equal(config.apiRateLimit, 75);
    assert.equal(config.chatDailyRateLimit, 25);
});

test("refuses an unset, wildcard, or malformed production CORS configuration", () => {
    for (const value of [undefined, "*", "https://agos.example,*", "not-an-origin"]) {
        assert.throws(
            () => loadConfig({ NODE_ENV: "production", ALLOWED_ORIGIN: value }),
            /ALLOWED_ORIGIN/,
        );
    }
});
