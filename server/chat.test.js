import test from "node:test";
import assert from "node:assert/strict";
import { clearChatCaches, getChatReply } from "./chat.js";
import { ProviderError } from "./providers.js";

const config = {
    providerOrder: ["groq", "gemini", "openrouter"],
    keys: { gemini: "test", groq: "test", openrouter: "test" },
    hotline: "123-4567",
};

const messages = [{ role: "user", content: "What should I do before a typhoon?" }];

test.beforeEach(() => {
    clearChatCaches();
});

test("falls back to Gemini after Groq temporary failures", async () => {
    let groqAttempts = 0;
    const result = await getChatReply(messages, {
        config,
        sleep: async () => {},
        providers: {
            groq: async () => {
                groqAttempts += 1;
                throw new ProviderError("groq", 503, "unavailable", true);
            },
            gemini: async () => "Prepare a go-bag and follow official advisories.",
        },
    });

    assert.equal(groqAttempts, 2);
    assert.deepEqual(result, {
        reply: "Prepare a go-bag and follow official advisories.",
        provider: "gemini",
    });
});

test("returns a friendly configured message when all providers fail", async () => {
    const result = await getChatReply(messages, {
        config,
        sleep: async () => {},
        providers: {
            groq: async () => { throw new ProviderError("groq", 503, "unavailable", true); },
            gemini: async () => { throw new ProviderError("gemini", 401, "bad key"); },
            openrouter: async () => { throw new ProviderError("openrouter", 400, "bad request"); },
        },
    });

    assert.equal(result.provider, "local-safety-guide");
    assert.match(result.reply, /go-bag|PAGASA/);
});

test("puts a rate-limited provider on cooldown for subsequent chats", async () => {
    let groqCalls = 0;
    let geminiCalls = 0;
    const providers = {
        groq: async () => {
            groqCalls += 1;
            throw new ProviderError("groq", 429, "rate limited", true, 60_000);
        },
        gemini: async () => {
            geminiCalls += 1;
            return `reply ${geminiCalls}`;
        },
    };

    await getChatReply(messages, { config, providers, sleep: async () => {} });
    await getChatReply([{ role: "user", content: "A different question?" }], {
        config,
        providers,
        sleep: async () => {},
    });

    assert.equal(groqCalls, 1);
    assert.equal(geminiCalls, 2);
});

test("puts quota-failing providers on cooldown", async () => {
    let groqCalls = 0;
    const providers = {
        groq: async () => {
            groqCalls += 1;
            throw new ProviderError("groq", 403, "Quota exceeded");
        },
        gemini: async () => "Available fallback.",
    };

    await getChatReply(messages, { config, providers, sleep: async () => {} });
    await getChatReply([{ role: "user", content: "Another question?" }], {
        config,
        providers,
        sleep: async () => {},
    });

    assert.equal(groqCalls, 1);
});

test("caches single-message AI replies by normalized message", async () => {
    let calls = 0;
    const providers = {
        groq: async () => {
            calls += 1;
            return "A cached answer.";
        },
    };

    const first = await getChatReply([{ role: "user", content: "  How   deep is it? " }], {
        config,
        providers,
    });
    const second = await getChatReply([{ role: "user", content: "how deep IS IT?" }], {
        config,
        providers,
    });

    assert.deepEqual(second, first);
    assert.equal(calls, 1);
});

test("does not cache multi-turn or local fallback replies", async () => {
    let calls = 0;
    const providers = {
        groq: async () => {
            calls += 1;
            if (calls === 1) throw new ProviderError("groq", 401, "bad key");
            return "Fresh AI answer.";
        },
    };
    const conversation = [
        { role: "user", content: "There is heavy rain." },
        { role: "assistant", content: "Stay informed." },
    ];

    const singleProviderConfig = { ...config, providerOrder: ["groq"] };
    const fallback = await getChatReply(conversation, { config: singleProviderConfig, providers });
    const result = await getChatReply(conversation, { config: singleProviderConfig, providers });

    assert.equal(fallback.provider, "local-safety-guide");
    assert.equal(result.reply, "Fresh AI answer.");
    assert.equal(calls, 2);
});
