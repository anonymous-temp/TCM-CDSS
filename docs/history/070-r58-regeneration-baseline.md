### 11/23 round 58: forced regeneration takes the previous output as its baseline (2026-11-23)

The user forwarded an audit finding, 「强制重生成时方名和药味仍有变化」, and proposed two things: constrain generation so the main formula and core herbs stay, and, if that is not enough, pass the previous result back to the model as background. The sentence quoted (12/11/10 herbs, name flip) was round 54's measurement from before that round's lock fix. The audit that prompted it ran on production d2f33807 the same day (request archive, case ids `AUDIT-20261123070227-*`, hospital-a): record 13 with the same signed M03, prescribe forced twice → name stable, herbs 14/14/13 (龟甲 dropped, 龙骨/牡蛎 → 煅), doses and roles shifting, modifications 2/4/4. Material: `~/runlogs/r1018/work/r1076/` (`regen-probe.mjs` local probe, `regen-probe-http.mjs` production probe, `regen-stats.py`, `sets/regen20.json`, `out/base|new|new2|dbg*`, `cp/cp.py` 54 mutations, `gate.sh`, `deploy/`). Suite `test:r1076-main` (21 checks).

**Why a forced regeneration varied.** `force` put the model-call memo in `fresh` mode for every call. A chain makes about 30 model calls; facts, disease pick, planner, evidence snapshot, narrow checks, modification authoring and the final review were each redrawn, the main generation's prompt changed with them, and the downstream checks were then redrawn on the new text. Most of the difference was not the main generation's own.

**What changed.**
- **Only the stage's main generation is redrawn** (`freshAppliesTo` in `model-call-memo.server.ts`). Calls made by the stream layer (`fetchWithConnectTimeout` in `diagnosis-api.ts`: first pass, same-model redraw, strict fallback, repair rounds, the parallel M03 halves, the M02 question) are marked `primaryGeneration`. SDK small tasks (`observedModelFetch`) and the external-evidence snapshot (`memoizedScopeText`) replay as in a normal request. `CDSS_REGENERATE_FRESH_SCOPE=all` restores "redraw everything" (measurement only, not in compose).
- **Call-level baseline.** When a main-generation call is redrawn and the memo holds the previous response for the same request key, that response's text is appended to the last user message (`previousOutputRegenerationSection`: "write the previous output again as is — conclusions unchanged, prose reused, no polishing"). The new response is stored back under the original key, so a later normal request replays the latest version and the next forced one takes it as the baseline. A forced tool call (the strict retry after an M03 half fails the schema) has no content, so its arguments are the previous output (`assistantTextFromModelResponse`). No exception clause is given to the model: the deterministic safety layer and the narrow checks run again on whatever it writes.
- **Record-keyed prescription baseline** (`regeneration-anchor.server.ts`). Each reusable prescription leaves a compact copy of its decisions (name, herbs with dose and role, modifications, medicines, and the M03 conclusions it was written under) in a sidecar of the stage store, keyed by tenant + record content + build (`stageRecordFingerprint`; `onReusableResult` hook of `coalesceStageResponse`). On a forced prescribe the route reads it and, when disease, primary syndrome, secondary syndromes and locked formulas are unchanged, hands it to the memo layer as the fallback section (`setRegenerationFallbackSection`). It is used only when the request has no previous output of its own, i.e. when a regenerated M03 changed its wording and with it the M04 prompt. The diagnose copy is kept for comparison only.
- **Not done on purpose:** feeding delivered M03 conclusions back to the model. Delivered names are post-processed (composite syndrome names, subtype suffixes, 待查, textbook anchoring), so writing them back as raw output is not idempotent.
- **Switch:** `CDSS_REGENERATION_ANCHOR=false` turns both layers off (forced regeneration becomes an independent draw of the main generation again); forwarded by compose, default on. The record-keyed store follows `stageResultReuseEnabled()` (production only by default).
- **Telemetry:** `regeneration_reference` (`source: previous_output | record_anchor | none`, then `reproduced` with character counts) and `regeneration_anchor` (per stage: which decisions differ from the previous delivered result; counts only).

**Two versions were measured.** The first kept an exception clause ("change an item only if it contradicts the record or the output format") and had no baseline for tool-call retries. In 4 of 20 records the first forced M03 was reworded: the Western half had failed the schema (`/westernDiagnosis/candidates/N/name minLength`), the accepted output came from the strict tool retry, and that call had nothing to copy. The shipped version anchors the retry on its own arguments and drops the clause.

**Measured** (local route harness in production configuration: stage reuse, memo, final rationale, modification authoring and final review on; 20 records = round 54's 15 + five more customer standard cases; each record: normal diagnose + prescribe, then prescribe forced ×3 on the same M03, then diagnose + prescribe forced ×2; base = production code 05e3f63e, same day).

| Compared with the first result | Production code | This round |
|---|---|---|
| Same M03, prescribe forced: formula name | 51/60 | 60/60 |
| herbs / doses / roles | 33 / 23 / 14 of 60 | 60 / 60 / 60 |
| modifications / patent medicines | 11 / 50 of 60 | 60 / 59 |
| 方义 text identical | 0/60 | 59/60 |
| Whole chain forced, M03: disease / syndrome / lock | 39 / 38 / 38 of 40 | 40 / 40 / 40 |
| 治法 / Western name / rationale text | 15 / 29 / 0 of 40 | 40 / 40 / 36 |
| Whole chain forced, M04: name / herbs / modifications | 28 / 16 / 3 of 40 | 40 / 38 / 40 |
| Forced stage time, median (diagnose / prescribe) | 16.0 / 14.7 s | 5.8 / 6.4 s |

- 184 main-generation calls were redrawn with a previous output; 172 came back byte-identical. The other 12 differed by 1–40 characters: the model dropped an extra `}` or a stray key (`decoctionNote`, `herbsNote`) its previous output had. The server's normalization makes the parsed result the same; a six-record rerun with three such cases was identical in every delivered field (78 forced stages).
- **What still differed.** Small tasks that timed out in one run and answered in the next (the arms ran next to the counter-proof suite): two records' rationale wording at the first forced M03, one patent medicine dropped. In the fallback path (6 uses) one prescription wrote 土白术 for 土炒白术 and moved 党参 from 佐 to 臣.
- Counter-proofs: 54 mutations, all caught (two first missed: a malformed stored baseline, and an exception in the reusable-result hook, which hangs the response stream — the test now reads with a time limit).

**Measuring after this round.**
- `x-cdss-regenerate: force` on production is no longer an independent draw. To measure generation variance, run locally with `CDSS_REGENERATION_ANCHOR=false` (plus `CDSS_REGENERATE_FRESH_SCOPE=all` for the old everything-redrawn behaviour), or with the memo off.
- Repeated runs of one record inside a `force` arm that shares a memo directory (customer 10 × 3) are anchored on the first run for the same reason.
- A paired "production arm with `force` on an empty memo directory" is unchanged: nothing is stored yet, so nothing is anchored.

**In production (31eca7e0, tag `20261123-31eca7e-prebuilt`, deployed 2026-11-23 09:44 UTC; same release directory and `20260927-dsrepair` override, final review still on).**
- **Gate and verification.** Lint, 355 suites, fresh-artifact suites and typecheck were green on 31eca7e0. `verify:deployed-image` passed (commit, digest, strictReady, qwen and deepseek live). `regress:prod-smoke` had 0 failures (M03 P95 12.3 s, M04 P95 17.9 s).
- **Regeneration probe on hospital-b** (`regen-probe-http.mjs`; record 13 and seven others; per record: normal diagnose + prescribe, prescribe forced ×3 on the same M03, then the whole chain forced ×2):
  - same M03, prescribe forced: 24 of 24 identical to the first result in name, herbs, doses, roles, modifications, medicines and 方义 text;
  - whole chain forced: 16 of 16 identical in every compared M03 field (disease, syndrome, 兼证, 治法, lock, Western name, rationale text) and every M04 field;
  - record 13: 「菟丝子散合桑螵蛸散加减」, the same 10 herbs with the same doses and roles, and the same 3 modifications, in the first result and all five forced ones;
  - forced stage medians: diagnose 6.3 s, prescribe 9.2 s (first generation 12.3 s and 18.2 s).
- **Container log for that window:** 129 main-generation calls took a previous output as baseline, 116 came back byte-identical and 13 differed in length by 1–38 characters (the probe's delivered results were identical all the same); the record-keyed fallback was used twice; 10 calls had no stored baseline. No compile rejection, salvage or error line.
- **Customer 10 on hospital-a (forced):** every stage 200, all dosed, no red flag, disease and syndrome as the standard answers (病历10 阳盛血热证, as before).
- **The first result still depends on the draw.** Record 13's first prescription here had 10 herbs; round 54's production run on hospital-a had 14. The M04 prompt carries the clinic's inventory and the build's knowledge text, so another tenant or a build that changes the prompt draws again. What this round fixes is that a regeneration of the same record reproduces what was delivered.
- **Rollback.** Image `tcm-cdss:20261123-d2f3380-prebuilt` with the compose backup in the release directory; the new behaviour alone: `CDSS_REGENERATION_ANCHOR=false` in the override, no rebuild. Container log before the replacement: `~/telemetry-archive/container-pre-31eca7e-20261123T093133Z.log.gz` on the host. Host 13 GB free.
- **Local build:** about two minutes with a temporary 3 GB zram swap (removed afterwards); lowest /home free 2.9 GB.

