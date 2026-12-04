#!/usr/bin/env node

const required = ["BACKEND_URL", "FRONTEND_URL", "SUPABASE_URL", "SUPABASE_ANON_KEY"];
const missing = required.filter((name) => !process.env[name]);

if (missing.length) {
    console.log(`FAIL | Configuration | Missing: ${missing.join(", ")}`);
    process.exit(1);
}

const backendUrl = process.env.BACKEND_URL.replace(/\/+$/, "");
const frontendUrl = process.env.FRONTEND_URL.replace(/\/+$/, "");
const supabaseUrl = process.env.SUPABASE_URL.replace(/\/+$/, "");
let failures = 0;

async function check(name, run) {
    try {
        const evidence = await run();
        console.log(`PASS | ${name} | ${evidence}`);
    } catch (error) {
        failures += 1;
        console.log(`FAIL | ${name} | ${error.message || "check failed"}`);
    }
}

for (const [method, path] of [
    ["POST", "/api/flood-reports"],
    ["PATCH", "/api/flood-reports"],
    ["DELETE", "/api/flood-reports"],
    ["POST", "/api/push/send"],
]) {
    await check(`Unauthenticated ${method} ${path} returns 401`, async () => {
        const response = await fetch(`${backendUrl}${path}`, {
            method,
            headers: { "Content-Type": "application/json" },
            body: method === "DELETE" ? undefined : "{}",
            redirect: "manual",
        });
        if (response.status !== 401) throw new Error(`expected 401, received ${response.status}`);
        return `HTTP ${response.status}`;
    });
}

await check("Disallowed Origin receives no matching or wildcard CORS origin", async () => {
    const evilOrigin = "https://evil.example";
    const response = await fetch(`${backendUrl}/healthz`, {
        headers: { Origin: evilOrigin },
        redirect: "manual",
    });
    const allowedOrigin = response.headers.get("access-control-allow-origin");
    if (allowedOrigin === evilOrigin || allowedOrigin === "*") {
        throw new Error(`unexpected Access-Control-Allow-Origin: ${allowedOrigin}`);
    }
    return allowedOrigin ? `non-matching origin: ${allowedOrigin}` : "no Access-Control-Allow-Origin";
});

await check("Frontend has required security headers", async () => {
    const response = await fetch(frontendUrl, { redirect: "follow" });
    const expected = {
        "x-content-type-options": "nosniff",
        "x-frame-options": "DENY",
        "referrer-policy": "strict-origin-when-cross-origin",
    };
    const missingHeaders = Object.entries(expected)
        .filter(([name, value]) => response.headers.get(name)?.toLowerCase() !== value.toLowerCase())
        .map(([name]) => name);
    if (missingHeaders.length) throw new Error(`missing or incorrect: ${missingHeaders.join(", ")}`);
    return "nosniff, DENY, strict-origin-when-cross-origin";
});

for (const table of ["profiles", "reports", "report_media", "report_reviews", "audit_events"]) {
    await check(`Anonymous GET ${table} returns no rows`, async () => {
        const url = `${supabaseUrl}/rest/v1/${table}?select=*&limit=1`;
        const response = await fetch(url, {
            headers: {
                apikey: process.env.SUPABASE_ANON_KEY,
                Authorization: `Bearer ${process.env.SUPABASE_ANON_KEY}`,
                Accept: "application/json",
            },
            redirect: "manual",
        });
        if (response.status === 401 || response.status === 403) {
            return `HTTP ${response.status} (access denied)`;
        }
        if (!response.ok) throw new Error(`expected an empty result or access denial, received HTTP ${response.status}`);
        const rows = await response.json();
        if (!Array.isArray(rows) || rows.length !== 0) {
            throw new Error("expected an empty row array");
        }
        return "HTTP 200, zero rows";
    });
}

for (const path of ["/.env", "/.git/config"]) {
    await check(`Frontend ${path} is not publicly accessible`, async () => {
        const response = await fetch(`${frontendUrl}${path}`, { redirect: "manual" });
        if (response.status === 200) throw new Error("received HTTP 200");
        return `HTTP ${response.status}`;
    });
}

process.exitCode = failures ? 1 : 0;
