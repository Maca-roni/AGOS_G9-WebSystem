const CACHE = "agos-v1";
const rootUrl = new URL("/", self.location.origin).href;

self.addEventListener("install", (event) => {
    event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
    event.waitUntil((async () => {
        const cacheNames = await caches.keys();
        await Promise.all(
            cacheNames
                .filter((name) => name !== CACHE)
                .map((name) => caches.delete(name)),
        );
        await self.clients.claim();
    })());
});

self.addEventListener("fetch", (event) => {
    const request = event.request;
    if (request.method !== "GET") return;

    const url = new URL(request.url);
    if (
        url.origin !== self.location.origin ||
        url.pathname === "/api" ||
        url.pathname.startsWith("/api/")
    ) {
        return;
    }

    if (request.mode === "navigate") {
        event.respondWith((async () => {
            const cache = await caches.open(CACHE);
            try {
                const response = await fetch(request);
                if (response.status === 200) {
                    try {
                        await cache.put(request, response.clone());
                        if (url.href !== rootUrl) {
                            await cache.put(rootUrl, response.clone());
                        }
                    } catch (error) {
                        console.error("Unable to cache navigation response.", error);
                    }
                }
                return response;
            } catch {
                return (await cache.match(rootUrl)) || Response.error();
            }
        })());
        return;
    }

    if (!/\.(?:js|css|png|webp|woff2|svg)$/i.test(url.pathname)) return;

    const cachePromise = caches.open(CACHE);
    const revalidationPromise = cachePromise.then((cache) =>
        fetch(request).then(async (response) => {
            if (response.status === 200) {
                try {
                    await cache.put(request, response.clone());
                } catch (error) {
                    console.error("Unable to cache asset response.", error);
                }
            }
            return response;
        }),
    );

    event.waitUntil(
        revalidationPromise.then(() => undefined).catch((error) => {
            console.warn("Unable to refresh cached asset.", error);
        }),
    );
    event.respondWith(cachePromise.then(async (cache) =>
        (await cache.match(request)) || revalidationPromise,
    ));
});

self.addEventListener("push", (event) => {
    let payload = {};
    try {
        payload = event.data ? event.data.json() : {};
    } catch {
        payload = { body: event.data?.text() || "" };
    }

    const title = typeof payload.title === "string" && payload.title.trim()
        ? payload.title.trim()
        : "AGOS";
    const body = typeof payload.body === "string" ? payload.body : "";
    const rawUrl = typeof payload.data?.url === "string" ? payload.data.url : payload.url;
    const url = typeof rawUrl === "string"
        && rawUrl.startsWith("/")
        && !rawUrl.startsWith("//")
        ? rawUrl
        : "/announcements";

    event.waitUntil(self.registration.showNotification(title, {
        body,
        icon: "/agos-push-icon.png",
        tag: typeof payload.tag === "string" ? payload.tag.slice(0, 100) : "agos-notification",
        data: { url },
    }));
});

self.addEventListener("notificationclick", (event) => {
    event.notification.close();
    const path = event.notification.data?.url;
    const targetUrl = typeof path === "string"
        && path.startsWith("/")
        && !path.startsWith("//")
        ? new URL(path, self.location.origin)
        : new URL("/announcements", self.location.origin);

    event.waitUntil((async () => {
        const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
        for (const client of windows) {
            if (new URL(client.url).origin !== self.location.origin) continue;
            await client.focus();
            if (client.navigate) await client.navigate(targetUrl.href);
            return;
        }
        await self.clients.openWindow(targetUrl.href);
    })());
});
