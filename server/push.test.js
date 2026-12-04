import test from "node:test";
import assert from "node:assert/strict";
import { createPushRateLimiter, createPushSendHandler, validatePushPayload } from "./push.js";

function createResponse() {
    return {
        status: null,
        body: null,
        write(status, body) {
            this.status = status;
            this.body = body;
        },
    };
}

function createHandler({ requireAdmin, payload = {}, deliver = async () => ({ sent: 1, failed: 0, removed: 0 }) }) {
    return createPushSendHandler({
        requireAdmin,
        readBody: async () => payload,
        sendJson: (response, status, body) => response.write(status, body),
        rateLimit: () => {},
        deliver,
    });
}

test("push send endpoint rejects requests without an authenticated admin", async () => {
    const response = createResponse();
    const handler = createHandler({
        requireAdmin: async () => {
            const error = new Error("Authentication is required.");
            error.status = 401;
            throw error;
        },
    });

    await handler({ headers: {} }, response);

    assert.equal(response.status, 401);
    assert.match(response.body.error, /Authentication/);
});

test("push send endpoint rejects authenticated non-admins", async () => {
    const response = createResponse();
    const handler = createHandler({
        requireAdmin: async () => {
            const error = new Error("Administrator access is required.");
            error.status = 403;
            throw error;
        },
    });

    await handler({ headers: {} }, response);

    assert.equal(response.status, 403);
    assert.match(response.body.error, /administrator/i);
});

test("push send endpoint validates required text before delivery", async () => {
    const response = createResponse();
    let deliveryCalled = false;
    const handler = createHandler({
        requireAdmin: async () => ({ id: "admin-id" }),
        payload: { title: " ", body: "Flood warning" },
        deliver: async () => {
            deliveryCalled = true;
            return { sent: 0, failed: 0, removed: 0 };
        },
    });

    await handler({ headers: {} }, response);

    assert.equal(response.status, 400);
    assert.match(response.body.error, /title is required/i);
    assert.equal(deliveryCalled, false);
});

test("push payload enforces size, target shape, and same-site URLs", () => {
    assert.throws(
        () => validatePushPayload({ title: "x".repeat(121), body: "Notice" }),
        /120 characters or fewer/,
    );
    assert.throws(
        () => validatePushPayload({ title: "Notice", body: "Message", target: "Batangas" }),
        /target must contain/,
    );
    assert.throws(
        () => validatePushPayload({ title: "Notice", body: "Message", url: "https://example.com" }),
        /same-site path/,
    );
});

test("push rate limits expose the remaining delay for Retry-After", () => {
    let timestamp = 10_000;
    const limiter = createPushRateLimiter({
        limit: 1,
        windowMs: 60_000,
        now: () => timestamp,
    });
    limiter("admin-id");

    assert.throws(() => limiter("admin-id"), (error) => {
        assert.equal(error.status, 429);
        assert.equal(error.retryAfterSeconds, 60);
        return true;
    });

    timestamp += 60_000;
    assert.doesNotThrow(() => limiter("admin-id"));
});
