### Deploy, and proving what's actually running

This exists because of a real failure mode: local regressions were green while production behaved the opposite way, and there was no way to tell "the fix is wrong" from "the fix never shipped." The chain that makes that decidable:

```bash
node scripts/build-source-digest.mjs      # npm run build:source-digest → DIGEST
scripts/deploy/prebuild-local.sh <clean-worktree> <TAG> <COMMIT> <DIGEST> <STAMP>   # compiles HERE, not on the host
# optional, any time before the deploy (e.g. while a review runs): upload only, nothing on the host changes
DEPLOY_UPLOAD_ONLY=1 IMAGE_TAG=<TAG> PREBUILT_DIR=… DEPLOY_REMOTE_DIR=… DEPLOY_OVERRIDE_REL=… scripts/deploy/deploy-green-inplace-prebuilt.sh
IMAGE_TAG=<TAG> PREBUILT_DIR=~/build-prebuilt/<TAG> DEPLOY_REMOTE_DIR=<release dir> \
  DEPLOY_OVERRIDE_REL=<release-ops/production.override.yml> scripts/deploy/deploy-green-inplace-prebuilt.sh
BASE_URL=https://host/tcm-cdss CDSS_API_TOKEN=… npm run verify:deployed-image
BASE_URL=… CDSS_API_TOKEN=… npm run regress:prod-smoke
```

- `build-source-digest.mjs` hashes only **clinical-behavior** files — `src/lib`, `src/app/api`, `src/data` — deliberately excluding docs/tests, so editing this file doesn't move the digest but editing one line of safety logic does. It's baked in at build time via `CDSS_BUILD_COMMIT` / `CDSS_BUILD_SOURCE_DIGEST` / `CDSS_BUILD_TIMESTAMP` build args and echoed back by `/api/diagnosis/health`.
- `verify:deployed-image` recomputes the digest locally and compares. **Non-zero exit means the deploy failed, including "couldn't prove it"** — don't debug source until it's zero.
- **Production is the green container `tcm-cdss-deepseek-green-20260911` (port 3020) replaced in place**, not `-p tcm-cdss-prod`; the old `scripts/deploy-prod.sh` hard-coded the latter and "deployed" a container nginx never routes to, so it was deleted (2026-09-25). `scripts/deploy/` holds the real path, moved in from an out-of-repo `~/runlogs/` copy (a `/tmp` copy of the deploy script was lost once before): `prebuild-local.sh` compiles locally because `next build` needs ~6GB and building on the shared host took it offline twice; `deploy-green-inplace-prebuilt.sh` only packages the runtime layer on the host. Its header lists the load-bearing checks (prebuilt meta = commit + digest; runtime env digest before/after sync; whitelist rsync from `common.sh`, shared with prebuild; `env -i` + `--env-file` compose; token three-way match + 0600 baseline; count-based prune + disk floor; image existence re-checked after a tail-truncated build; compose backup for rollback). `IMAGE_TAG`, `PREBUILT_DIR`, `DEPLOY_REMOTE_DIR` and `DEPLOY_OVERRIDE_REL` are required because each stale default has already bitten (cold 481MB sync; wrong override silently changes the production model tiers). `test:deploy-runtime-env-protection` drives the real script through fake ssh/rsync to every refusal gate. Read the header before editing.
- **Since 2026-11-30 the deploy script also does what each round's private wrapper used to do:**
  - **Upload.** The runtime layer is seeded from the running image, then uploaded with `rsync --partial` and retried automatically (`DEPLOY_UPLOAD_TRIES`, default 30). This machine's uplink is about 46 KB/s, and a 51 MB client chunk broke the pipe three times in round 63.
  - **Upload ahead.** `DEPLOY_UPLOAD_ONLY=1` uploads in advance without touching the release directory, the image or the container. The real deploy of the same tag then reuses that directory (`.seed-complete` marker; `--checksum --delete` still makes it byte-equal to the local build).
  - **Log archive.** Before the cutover, the old container's log goes to `~/telemetry-archive/container-pre-<commit>-<time>.log.gz` on the host (0600, checked with `gzip -t`). A failed archive stops the deploy. Manual archiving was forgotten in rounds 41, 43 and 53.
  - **One SSH connection.** All remote calls share one multiplexed connection with keepalives (about 0.3 s per call).
  - **Context pruning.** Build contexts of other tags older than 12 h are removed during the prune step (about 370 MB each). The tag and the context root are validated before any `rm -rf`.
  - **Verified on the real host** without a cutover: archive, seed, then reuse. The first real deploy through this version is the next round's.

