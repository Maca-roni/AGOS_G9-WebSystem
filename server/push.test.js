import test from "node:test";
import assert from "node:assert/strict";
import {
    createPushRateLimiter,
    createPushSendHandler,
    createPushSender,
    getPushConfigStatus,
    validatePushPayload,
} from "./push.js";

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

test("push send handler exposes 502/503 messages and masks unexpected 500 errors", async () => {
    const response503 = createResponse();
    const handler503 = createHandler({
        requireAdmin: async () => ({ id: "admin-id" }),
        payload: { title: "Alert", body: "Message" },
        deliver: async () => {
            const error = new Error("Push notifications are not configured on the server (missing: VAPID_PRIVATE_KEY).");
            error.status = 503;
            throw error;
        },
    });
    await handler503({ headers: {} }, response503);
    assert.equal(response503.status, 503);
    assert.match(response503.body.error, /VAPID_PRIVATE_KEY/);

    const response502 = createResponse();
    const handler502 = createHandler({
        requireAdmin: async () => ({ id: "admin-id" }),
        payload: { title: "Alert", body: "Message" },
        deliver: async () => {
            const error = new Error("Unable to read push data (Supabase 401).");
            error.status = 502;
            throw error;
        },
    });
    await handler502({ headers: {} }, response502);
    assert.equal(response502.status, 502);
    assert.equal(response502.body.error, "Unable to read push data (Supabase 401).");

    const response500 = createResponse();
    const handler500 = createHandler({
        requireAdmin: async () => ({ id: "admin-id" }),
        payload: { title: "Alert", body: "Message" },
        deliver: async () => {
            throw new Error("internal database password leaked");
        },
    });
    await handler500({ headers: {} }, response500);
    assert.equal(response500.status, 500);
    assert.equal(response500.body.error, "An unexpected error occurred.");
});

test("getPushConfigStatus and createPushSender report missing setting names without leaking values", async () => {
    const partialConfig = {
        supabaseUrl: "https://secret-project.supabase.co",
        supabaseServiceRoleKey: "super-secret-service-role-value",
        vapidPublicKey: "secret-vapid-public-value",
        vapidPrivateKey: "",
        vapidSubject: "",
    };

    const status = getPushConfigStatus(partialConfig);
    assert.deepEqual(status, {
        configured: false,
        missing: ["VAPID_PRIVATE_KEY", "VAPID_SUBJECT"],
    });

    const deliver = createPushSender({
        config: partialConfig,
        webPush: { setVapidDetails: () => {} },
    });

    await assert.rejects(
        () => deliver({ title: "Test", body: "Body", url: "/announcements", severity: "info" }, { id: "admin-id" }),
        (error) => {
            assert.equal(error.status, 503);
            assert.match(error.message, /VAPID_PRIVATE_KEY, VAPID_SUBJECT/);
            assert.doesNotMatch(error.message, /super-secret-service-role-value/);
            assert.doesNotMatch(error.message, /secret-vapid-public-value/);
            assert.doesNotMatch(error.message, /secret-project\.supabase\.co/);
            return true;
        },
    );
});

test("createPushSender wraps Supabase fetch failures as 502", async () => {
    const deliver = createPushSender({
        config: {
            supabaseUrl: "https://project.supabase.co",
            supabaseServiceRoleKey: "service-role",
            vapidPublicKey: "pub",
            vapidPrivateKey: "priv",
            vapidSubject: "mailto:admin@example.com",
        },
        webPush: { setVapidDetails: () => {} },
        fetchImpl: async () => ({ ok: false, status: 401 }),
    });

    await assert.rejects(
        () => deliver({ title: "Test", body: "Body", url: "/announcements", severity: "info" }, { id: "admin-id" }),
        (error) => {
            assert.equal(error.status, 502);
            assert.equal(error.message, "Unable to read push data (Supabase 401).");
            return true;
        },
    );
});
