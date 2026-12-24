### Clinical request archive — `src/lib/request-archive.server.ts` (2026-10-12)

Until 10/12 the server kept no request bodies (nginx logs time/IP/path/status/bytes; container logs carry telemetry codes only), so a customer case could only be reverse-engineered from byte counts. The owner decided to keep request content server-side, with no time limit (compliance confirmed).
- **One capture point:** `readJsonRequest` in `diagnosis-request.ts`, which every clinical route reads its body through. It is fire-and-forget: never awaited, and failures leave only a reason code (`[tcm-cdss:telemetry] request_archive`).
- **Closed route set:** `ARCHIVED_ROUTES` (collect / question / interpret / red-flags / diagnose / prescribe / assess / post-prescription-risk / his-scheme / emergency-clearance / terminology). Login (the body is the API token), inventory, knowledge search and snapshot are never archived.
- **Encryption:** AES-256-GCM with a key HMAC-derived from `CASE_SNAPSHOT_ENCRYPTION_KEY`. Plaintext holds only the time and route, which are bound as AAD. **Rotating that key makes older archive lines undecryptable**; every line carries a `kid`.
- **Storage:** one file per Beijing date, `requests-YYYYMMDD.ndjson`, under `/app/runtime-data/request-archive` (the persistent volume). Nothing is deleted by age. Above `CDSS_REQUEST_ARCHIVE_MAX_BYTES` (4GB) writes pause and nothing is deleted.
- **Switch:** the code default is off; `docker-compose.yml` turns it on.
- **Responses (since 2026-10-26, round 22):** the same 11 routes' response bodies are archived next to their requests (`kind: "response"`, linked by `exchangeId`; 4 MB cap; caller aborts kept as `aborted`). Before that, M05 and red-flags outputs were not archived; M02/M03/M04 outputs can be recovered from the stage-result store (`~/runlogs/customer-cases/dump-store.mjs`) or from the next request's `reasoningDiagnose`/`reasoningPrescribe`.
- **The customer's cases are kept long term** only on the official host under `/data/tcm-cdss/retention/daily-review` (owner instruction 2026-12-13). Keep all review work on that volume. See [retention operations](scripts/retention/README.md).
- **Reading:** `ssh evimed "docker exec -i <container> node --input-type=module - [--since=ISO] [--route=prescribe] [--summary]" < scripts/request-archive-export.mjs`. The key never leaves the container. Keep exported files outside the repo with 0600 permissions; they are patient records.
- **Tests:** `test:request-archive` pins all of the above.

