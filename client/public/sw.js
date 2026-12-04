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
    const url = typeof payload.url === "string"
        && payload.url.startsWith("/")
        && !payload.url.startsWith("//")
        ? payload.url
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
