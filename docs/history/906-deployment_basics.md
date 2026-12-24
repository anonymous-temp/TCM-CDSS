## Deployment basics

- `next.config.ts` sets `output: "standalone"` and global security headers (CSP/HSTS/X-Frame-Options …).
- `Dockerfile` (node:24-alpine, multi-stage) + `docker-compose.yml`; image tags must be immutable `IMAGE_TAG`s. The container refuses to start if `NEXT_PUBLIC_BASE_PATH` / `NEXT_PUBLIC_ENABLE_BROWSER_CASE_PERSISTENCE` differ from build time — changing them needs a rebuild.
- Compose binds `127.0.0.1:3000` by default (`APP_BIND_IP`/`APP_PORT`); production sits behind a TLS-terminating reverse proxy (ties in with `CDSS_TRUST_PROXY_HEADERS`). The real production deploy path is in "Deploy, and proving what's actually running" above; `docs/部署运行手册-20260713.md` predates the green container.

