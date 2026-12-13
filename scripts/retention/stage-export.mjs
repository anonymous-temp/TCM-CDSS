// Run only inside the owning service container. Never supply or export the archive key.
import { createDecipheriv, createHash, createHmac } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { once } from "node:events";

const dir = process.env.CDSS_STAGE_RESULT_STORE_PATH;
const secret = process.env.CASE_SNAPSHOT_ENCRYPTION_KEY;
const since = Date.parse(process.argv[2]);
if (!dir || !secret || !Number.isFinite(since)) throw new Error("missing stage export configuration");
const key = createHmac("sha256", createHash("sha256").update(secret).digest()).update("tcm-cdss-stage-result-v1").digest();
const summary = { exported: 0, failed: 0, otherKey: 0, files: 0 };
const stages = readdirSync(dir);
for (const stage of ["question", "diagnose", "prescribe"]) {
  if (!stages.includes(stage)) continue;
  for (const shard of readdirSync(join(dir, stage), { withFileTypes: true })) {
    if (!shard.isDirectory()) continue;
    const folder = join(dir, stage, shard.name);
    for (const name of readdirSync(folder)) {
      if (!name.endsWith(".bin")) continue;
      const path = join(folder, name);
      const info = statSync(path);
      if (info.mtimeMs < since) continue;
      summary.files++;
      const cacheKey = name.slice(0, -4);
      try {
        const raw = readFileSync(path);
        const d = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
        d.setAAD(Buffer.from(stage + "|" + cacheKey, "utf8"));
        d.setAuthTag(raw.subarray(12, 28));
        const stored = JSON.parse(gunzipSync(Buffer.concat([d.update(raw.subarray(28)), d.final()])).toString("utf8"));
        if (!Array.isArray(stored.lines)) throw new Error("missing stage frames");
        const row = { stage, key: cacheKey, mtime: info.mtime.toISOString(), finishedAt: stored.finishedAt, lines: stored.lines };
        if (!process.stdout.write(JSON.stringify(row) + "\n")) await once(process.stdout, "drain");
        summary.exported++;
      } catch { summary.failed++; }
    }
  }
}
console.error(JSON.stringify(summary));
if (summary.failed) process.exitCode = 1;
