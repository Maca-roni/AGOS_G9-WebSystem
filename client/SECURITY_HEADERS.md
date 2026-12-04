# Client security headers

The Report-Only CSP in `vercel.json` is intentionally a monitoring policy, not an enforcement policy. Review browser violation reports before changing it to an enforcing `Content-Security-Policy`.

| Origin or source | Directive | Reason |
| --- | --- | --- |
| `'self'` | all applicable directives | AGOS application assets, its API routes, and service worker. |
| `https://agos-g9-websystem.onrender.com` | `img-src`, `connect-src` | Default `API_URL`: chat, health, and flood raster API. If `VITE_API_URL` changes, update this CSP origin too. |
| `https://nkczvnxzzibfjxsgkqeh.supabase.co` | `img-src`, `connect-src` | Configured Supabase project REST/auth APIs and signed report-photo URLs. |
| `wss://nkczvnxzzibfjxsgkqeh.supabase.co` | `connect-src` | Supabase Realtime websocket subscriptions used by client services. |
| `https://tile.openstreetmap.org`, `https://*.tile.openstreetmap.org` | `img-src` | Base map tiles used by the flood and transportation maps. |
| `https://api.rainviewer.com` | `connect-src` | RainViewer radar-frame metadata. |
| `https://tilecache.rainviewer.com` | `img-src` | Radar image tiles referenced by RainViewer metadata. |
| `https://geoserver.gfm.eodc.eu` | `img-src`, `connect-src` | GFM WMS capabilities and satellite flood-map tiles. |
| `https://api.open-meteo.com`, `https://flood-api.open-meteo.com`, `https://marine-api.open-meteo.com` | `connect-src` | Forecast, river-discharge, and marine readings. |
| `https://router.project-osrm.org` | `connect-src` | Route and travel-time calculations. |
| `https://fonts.googleapis.com` | `style-src` | Google Fonts stylesheet loaded by the application. |
| `https://fonts.gstatic.com` | `font-src` | Font files served by Google Fonts. |
| `https://fcm.googleapis.com`, `https://updates.push.services.mozilla.com`, `https://push.services.mozilla.com`, `https://web.push.apple.com` | `connect-src` | Browser push-service origins supported by the push-subscription flow. |

`data:` and `blob:` are limited to image/font/worker directives where the client needs inline image data, local image previews, or worker support. The policy does not allow external scripts or frames.
