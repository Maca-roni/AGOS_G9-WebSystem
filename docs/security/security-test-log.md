# Security test log

| Test | Tool/method | Result | Fix | Evidence |
| --- | --- | --- | --- | --- |
| Unauthenticated POST `/api/flood-reports` returns 401 | | | | |
| Unauthenticated PATCH `/api/flood-reports` returns 401 | | | | |
| Unauthenticated DELETE `/api/flood-reports` returns 401 | | | | |
| Unauthenticated POST `/api/push/send` returns 401 | | | | |
| Disallowed Origin receives no matching or wildcard CORS origin | | | | |
| Frontend has required security headers | | | | |
| Anonymous GET `profiles` returns no rows | | | | |
| Anonymous GET `reports` returns no rows | | | | |
| Anonymous GET `report_media` returns no rows | | | | |
| Anonymous GET `report_reviews` returns no rows | | | | |
| Anonymous GET `audit_events` returns no rows | | | | |
| Frontend `/.env` is not publicly accessible | | | | |
| Frontend `/.git/config` is not publicly accessible | | | | |
