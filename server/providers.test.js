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

    test("Gemini API keys are sent in the supported header instead of the URL", async () => {
        let requestUrl;
        let requestOptions;
        const config = {
            keys: { gemini: "sensitive-test-key" },
            models: { gemini: "test-model" },
            providerTimeoutMs: 100,
        };
        const providers = createProviderRequests({
            config,
            fetchImpl: async (url, options) => {
                requestUrl = url;
                requestOptions = options;
                return {
                    ok: true,
                    status: 200,
                    headers: { get: () => null },
                    json: async () => ({
                        candidates: [{ content: { parts: [{ text: "A safe reply." }] } }],
                    }),
                };
            },
        });

        await providers.gemini([{ role: "user", content: "Question?" }]);

        assert.equal(requestUrl, "https://generativelanguage.googleapis.com/v1beta/models/test-model:generateContent");
        assert.equal(requestOptions.headers["x-goog-api-key"], "sensitive-test-key");
        assert.equal(requestUrl.includes("sensitive-test-key"), false);
    });

    await assert.rejects(providers.groq([{ role: "user", content: "Question?" }]), (error) => {
        assert.equal(error.status, 429);
        assert.equal(error.retryAfterMs, 120_000);
        return true;
    });
});
