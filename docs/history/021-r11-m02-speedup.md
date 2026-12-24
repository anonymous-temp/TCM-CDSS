### 10/20 round 11: P0 deployed, M02 speedup, cleanup (2026-10-20)

The user chose A (free space and deploy the P0 population fix) and D (M02 latency), then push, deploy, and clean up historical images, caches, process files and temp files. Commits d070936 + dbcca5d; **production runs dbcca5d** (tag `20261020-dbcca5d-prebuilt`), which also puts round 10's C/ABC (7090d85) into production for the first time. `origin/main` and `origin/fix/eval1014-followup` = dbcca5d. Rollback: image `tcm-cdss:20261020-d070936-prebuilt` with `docker-compose.yml.pre-dbcca5d` in the release directory. Notes: `~/runlogs/r1018/work/r1023/`.

**A.** The host had 10.1 GB free (other projects kept writing; it fell to 4.1 GB). Only unused or superseded items were removed; the list is in `~/telemetry-archive/cleanup-20261020.txt` on the host:
- ours: old tcm-cdss images and build contexts, build logs and scripts from June–August, compose backups older than the rollback;
- others': 10/18–10/19 rxai delivery caches whose images were already gone, a tarball next to its extracted directory, two `open-science-*` CI images no container used, and the finished fresh-install test container and volume of the superseded rxai 1c9ba91 delivery (its image and cache kept for their rollback);
- journal vacuum and apt cache.
Volumes, backups, `hecrs-*` state/releases and anything dated today were left alone. After the final deploy the host has 22 GB free. ea33d20 went out first (verify ok, smoke 0 failures); the 8 S-set pregnancy/lactation/warfarin records that had been dosed are now non-dose on production (rechecked again on dbcca5d).

**D: M02 no longer waits for the whole facts extraction.**
- **Where the time went.** Production telemetry: the facts extraction (qwen3.8-max) is decode-bound at about 50 tok/s, so 154–675 output tokens took 3.7–14.2 s. The speculative question chain (question model ~3.3 s + parallel narrow checks ~0.9 s) usually finished first, and M02 then waited for the facts.
- **Streamed facts, early red-flag segment** (`earlyClinicalFactsFromPartial` in `clinical-facts.ts`). The extractor writes disposition → redFlags → affirmedSymptoms → encounterScope (30/30 records). The gate and M02 read only the first two, so the question route compares footprints as soon as the redFlags array closes. The early view is returned only when its conclusion must equal the full one: disposition before redFlags, parse ok, and grounding drops nothing (a drop would trigger the quote-repair round). It goes through the same assembly and signature as the full result and stays in memory; the full result is still parsed, grounded, signed and cached. The extraction is streamed only when a caller asks for early facts (`onEarlyRedFlags`); other routes and the repair phase are unchanged. Measured on 30 records: red-flag segment done at p50 3.4 s / p90 5.2 s against 5.4 / 7.6 s for the whole output.
- **Edge cases left to the full result.** If the JSON breaks after the red-flag segment, or the stream dies and the extraction retries, M02 has already used the early view; every later stage (red-flags, diagnose, prescribe) reads the final facts.
- **The question route no longer binds the extraction to its own abort signal.** red-flags and the no-answer precompute join the same extraction, so M02 returning early must not cancel it (same rule as `stage-prefetch`). Telemetry `m02_facts_overlap` (`factsSource`, `adopted`, `factsWaitMs`). Switch `CDSS_M02_EARLY_FACTS=false`.
- **Routine facts no longer enter M02** (`isM02PromptRedFlagFact`, shared by the prompt's `redFlagSemanticFacts` and `m02ClinicalFactsFootprint`). 12 of 42 speculative questions were discarded offline, 4 of them only because a positive finding graded `routine` was listed (customer cases 3 and 4). The M02 rules already treat routine findings as ordinary symptoms. The screening and priority-evaluation readers are unchanged; negative + urgent still changes the footprint because the screening reader keys on urgency.
- **Measured.**
  - Local paired A/B, same window: held-out 32 M02 p50 6.8 → 4.3 s, p90 12.5 → 10.5 s; customer 10 × 2 p50 5.9 → 4.4 s, p90 9.2 → 7.9 s.
  - Production on dbcca5d, 42 records, one at a time: p50 5.0 s, p90 10.2 s, mean 5.6 s. 36 of 42 used the early segment and adopted the speculative question (average wait 2.8 s).
  - The tail is the 6 records whose facts carry clarify/urgent findings: their red-flag segment is long (~7.4 s) and the question is regenerated with the facts.
  - Two parallel load generators on production made every model call slower (question model 3.3 → 4.1 s, M02 p50 8 s); measure latency one chain at a time.
- **Rejected.** Letting the M02 model skip server-owned fields (schemaVersion, ids, the unknown option) saves about 55 of ~480 output tokens (~0.3 s), and `recordValue` is not always equal to `answer`, so it is not worth a contract change.
- **Tests:** `test:r1023-m02-latency` (14 checks; counter-proofs in `work/r1023/counterproofs.txt`). One old assertion in `test:latency-prefetch-caches` moved possible + routine from "must change the footprint" to "not read".

**Cleanup.**
- **Local:** evaluation outputs, judge results, review packets, gate/deploy/prebuild logs, old output archives, 107 ignored `artifacts/` eval-output directories (the `.md` lists and `artifacts/runtime/` kept), our temp directories in `/tmp`, the npm cache, prebuilt directories after each deploy, and the local `deploy/r10-p0` branch.
- **Kept:** scripts, evaluation sets and cases, review briefs, research and notes, and the dataset archive.
- **Not touched:** other projects on this machine (including their local docker).
- **Measurement secrets** are regenerated from the production container with `~/runlogs/fix1012/scripts/mk-env.mjs` (it reads `/tmp/cdss-measure-secret/prod.env`) and shredded at the end.

