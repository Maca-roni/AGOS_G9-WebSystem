import test from "node:test";
import assert from "node:assert/strict";
import { createSupabaseHeaders } from "./supabaseHeaders.js";

test("sends new Supabase secret keys as apikey only", () => {
    assert.deepEqual(createSupabaseHeaders({
        serviceRoleKey: "sb_secret_test",
        apiKey: "sb_publishable_test",
        userToken: "user-jwt",
    }), {
        apikey: "sb_secret_test",
    });
});

test("preserves Bearer authentication for legacy service-role JWTs", () => {
    assert.deepEqual(createSupabaseHeaders({
        serviceRoleKey: "legacy-service-role-jwt",
        apiKey: "publishable-key",
    }), {
        apikey: "publishable-key",
        Authorization: "Bearer legacy-service-role-jwt",
    });
});

test("uses the signed-in user token when no service-role key is configured", () => {
    assert.deepEqual(createSupabaseHeaders({
        apiKey: "publishable-key",
        userToken: "user-jwt",
        includeContentType: true,
    }), {
        apikey: "publishable-key",
        Authorization: "Bearer user-jwt",
        "Content-Type": "application/json",
    });
});
