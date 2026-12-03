import { loadConfig } from "./config.js";
import { createProviderRequests, ProviderError } from "./providers.js";
import { getLocalReply } from "./localReply.js";
import { createCache } from "./cache.js";

const MAX_MESSAGES = 20;
const MAX_MESSAGE_LENGTH = 4000;
const MAX_TOTAL_LENGTH = 20000;
const RETRIES_PER_PROVIDER = 1;
const CHAT_REPLY_TTL_MS = 10 * 60 * 1000;
const DEFAULT_PROVIDER_COOLDOWN_MS = 60 * 1000;
const chatReplyCache = createCache({ ttlMs: CHAT_REPLY_TTL_MS, maxEntries: 200 });
const providerCooldowns = createCache({ ttlMs: DEFAULT_PROVIDER_COOLDOWN_MS, maxEntries: 3 });

function providerCooldownMs(error) {
    const quotaError = /quota|resource[_\s-]*exhausted|rate[\s_-]*limit/i.test(error.message);
    if (error.status !== 429 && !quotaError) return 0;
    return Math.max(1, error.retryAfterMs ?? DEFAULT_PROVIDER_COOLDOWN_MS);
}

function chatCacheKey(messages) {
    if (messages.length !== 1) return null;
    const normalizedMessage = messages[0].content.toLowerCase().replace(/\s+/g, " ").trim();
    return normalizedMessage ? `single:${normalizedMessage}` : null;
}

export function clearChatCaches() {
    chatReplyCache.clear();
    providerCooldowns.clear();
}

export function normalizeMessages(messages) {
    if (!Array.isArray(messages) || messages.length === 0 || messages.length > MAX_MESSAGES) {
        throw new Error("Conversation must contain between 1 and 20 messages.");
    }

    let totalLength = 0;
    const normalized = messages.map((message) => {
        if (!message || !["user", "assistant"].includes(message.role) || typeof message.content !== "string") {
            throw new Error("Each message must have a user or assistant role and text content.");
        }

        const content = message.content.trim();
        if (!content || content.length > MAX_MESSAGE_LENGTH) {
            throw new Error(`Each message must be between 1 and ${MAX_MESSAGE_LENGTH} characters.`);
        }

        totalLength += content.length;
        return { role: message.role, content };
    });

    if (totalLength > MAX_TOTAL_LENGTH) {
        throw new Error(`Conversation must be shorter than ${MAX_TOTAL_LENGTH} characters.`);
    }

    return normalized.slice(-MAX_MESSAGES);
}

function wait(milliseconds) {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export async function getChatReply(messages, options = {}) {
    const config = options.config || loadConfig();
    const normalizedMessages = normalizeMessages(messages);
    const providers = options.providers || createProviderRequests({ config });
    const sleep = options.sleep || wait;
    const cacheKey = chatCacheKey(normalizedMessages);
    const cachedReply = cacheKey && chatReplyCache.get(cacheKey);
    if (cachedReply) return cachedReply;

    for (const provider of config.providerOrder) {
        if (!config.keys[provider] && !options.providers?.[provider]) continue;
        if (providerCooldowns.get(provider)) continue;

        for (let attempt = 0; attempt <= RETRIES_PER_PROVIDER; attempt += 1) {
            try {
                const reply = await providers[provider](normalizedMessages);
                const result = { reply, provider };
                if (cacheKey) chatReplyCache.set(cacheKey, result);
                return result;
            } catch (error) {
                const providerError = error instanceof ProviderError
                    ? error
                    : new ProviderError(
                        provider,
                        error.status || 0,
                        error.message || "Unexpected provider error",
                        error.retryable !== false,
                        error.retryAfterMs,
                    );
                const cooldownMs = providerCooldownMs(providerError);
                if (cooldownMs > 0) {
                    providerCooldowns.set(provider, true, cooldownMs);
                    break;
                }
                const shouldRetry = providerError.retryable && attempt < RETRIES_PER_PROVIDER;

                if (shouldRetry) {
                    await sleep(1000 * (2 ** attempt));
                } else {
                    console.error(`[${provider}] request failed (${providerError.status || "network"}); moving to the next provider.`);
                    break;
                }
            }
        }
    }

    return { reply: getLocalReply(normalizedMessages, config.hotline), provider: "local-safety-guide" };
}