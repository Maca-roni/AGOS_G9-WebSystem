import test from "node:test";
import assert from "node:assert/strict";
import { createProviderRequests } from "./providers.js";

test("provider errors preserve the Retry-After cooldown duration", async () => {
    const config = {
        keys: { groq: "test-key" },
        models: { groq: "test-model" },
        providerTimeoutMs: 100,
    };
    const providers = createProviderRequests({
        config,
        fetchImpl: async () => ({
            ok: false,
            status: 429,
            headers: { get: (name) => (name === "retry-after" ? "120" : null) },
            json: async () => ({ error: { message: "rate limited" } }),
        }),
    });

    await assert.rejects(providers.groq([{ role: "user", content: "Question?" }]), (error) => {
        assert.equal(error.status, 429);
        assert.equal(error.retryAfterMs, 120_000);
        return true;
    });
});
