### 12/16 round 109: the long tail is one event loop, inventory reads timing out, leaner M02 output, lineage data merged, the v2 pipeline deleted; "check the model's formula first" measured and rejected (2026-12-16)

The user asked for the whole next round to be carried out and put on the Tencent host only, plus a separate reply on the customer's two issues (response time; repeated follow-up questions). Material: `~/runlogs/cdss-r109-20261216/` (`probe/`, `cp/` counter-proofs, `deploy/`, `rejected/`, `甲方两项问题回复.md`); real-case arms on the official host only (`retained-20261213/r1107/out/{F108,C109,D109}`, `r1108m/out-lin/{LM,LN}`, `r1109/`). Suite `test:r1109-speed`; interface doc V2.87.

**Root cause of the long tail: one Node process, one event loop.** After the model returns, prescribe ran about 2 s of pure computation and diagnose about 0.9 s without a break, and the no-answer/answered precompute runs in the same process. Every other clinic's request waits: a timeline probe showed a 1.6 s block from one case's precomputed prescription delaying another case's follow-up question. On the official host about half of the customer's requests overlap with another one.
- **Same input, computed once.** Memos (`boundedStringMemo`) on formula/herb name resolution, treatment-method extraction, herb-function clauses, pregnancy/lactation/conception readers, PHI scrub, allergen reading, label lookups; per-state caches for `evaluateSafetyGate` (key = hour + registered-text version + permission policy + full state JSON; returns a clone), `normalizeReasoningV2` (by JSON, returns a clone) and the negation sanitizer (by record and sentence; replays the denial-callback count). `CDSS_PURE_MEMO=false` turns them off.
- **Yields** (`event-loop-yield.ts`) between the steps of M03/M04 finalization, so queued I/O runs in between.
- **The warm-up's preparation is reused** by `applyM04FinalContent` when the content has not changed.
- Replay with every model call cached (12 synthetic chains, Tencent): diagnose 896 → 530 ms, prescribe 2,029 → 1,390 ms, longest block ~1.5 → 0.7 s.

**Inventory read timeouts.** The 300 ms budget timer fired while the read callback was queued behind someone else's computation: 232 of 1,032 prescriptions on the official host were written as "no inventory". `loadForClinicalUse` now gives the read 12 × 4 ms after the timer before giving up, the inventory name resolver is memoized, and diagnose warms the clinic's inventory. A grace of 12 `setImmediate` turns was tried first and was flaky: open/read/close need real thread-pool round trips.

**M02 writes only what it decides** (`CDSS_M02_LEAN_OUTPUT`, default on; `m02-provider-plan.ts` fills the rest). Version, question id, option ids and kinds, `informationGain`, `expectedDecisionImpact`, the "本次未取得" option and `recordValue` are server-written. 404 archived outputs: these fields were a third of the output, and the server already overwrote `reason`/`expectedDecisionImpact` with neutral wording in about 90% of cases. Output 375 → 200 tokens; the question call p50 2.3 → 1.6 s. Two blind reviews (Gemini 4 Neon, 60 pairs each from 164 real requests): v1 (impact still written) 17:19 with 24 ties; v2 (shipped) better 22, old 12, tie 26, hard errors 0 vs 6. The delivered shape is unchanged.

**Lineage data merged** (`r1108-lin`, plus one sentence in `lineageAdaptationGuidance`: a formula that does not come from the chosen school's own books makes the fit at most `partial`). 137 paired cases: gold school formula 40 → 43 of 56; the two non-fit 经方 cases that had turned `applicable` are `partial` again and say why (「该方出自《内外伤辨惑论》，非仲景经方」). Unrestricted prompts are unchanged.

**Measured and not adopted: keep the model's named formula after a cross-vendor check.** Of 139 prescriptions delivered as 自拟方 (303 real cases), the model itself had written a named formula in 39 (当归四逆汤 for blood-deficiency cold, 六磨汤 for intestinal qi stagnation, 止嗽散 for cough); two literal rules strip them (the catalog indications must contain the disease or complaint wording; functions and method must share a controlled term). A qwen3.8-flash check admitted 30 of 36 and cut 自拟方 to 108. Blind review of the 35 changed prescriptions: new better 14, old better 19, tie 2, hard errors 2 vs 4. No gain, so the code was removed (patch in `rejected/`). Why it lost: M04 delivers a locked formula almost unchanged, so cough or joint pain outside the formula is covered worse than by a self-devised prescription. The lever is how M04 tailors a locked formula, not the lock.

**Also collected, not used:** 38 general-treatment formulas with verified quotes (`~/runlogs/cdss-r109-20261216/tongzhi/`).

**Pins moved by these changes:** prompt-byte suites compare the old M02 contract with `CDSS_M02_LEAN_OUTPUT=false`; `test:m02-contract` ignores the retrieval prefetch calls (they now finish before the response on a fast machine); `test:r1081-latency` waits for the previous stage's background prefetch; `g5-closed-templates.py` looks up `sanitizeUngroundedNegationTextUncached`. A JSON fixture in `scripts/fixtures/` that looks like a stage result is picked up by the projection invariants and needs a frozen counterpart: reuse an existing fixture instead.
**Page bundle:** a module-level `boundedStringMemo(...)` in a file the page also loads is a side effect and pulls unused predicates into the bundle (+8 KB, over the 512 KB budget). Mark it `/* @__PURE__ */`.

**Live latency on the Tencent host** (16 measured synthetic chains in the customer's request shape, 20 s think time, `probe/lat-live.mjs`; same cases, fresh ages; mean / p50 / p90 in s):

| | 16d1ba3 (round 108) | 7e1a2a7 (this round) |
|---|---|---|
| M02 | 4.0 / 4.1 / 5.6 | 2.5 / 2.2 / 3.7 |
| M03 | 4.0 / 1.1 / 13.2 | 3.8 / 1.0 / 12.6 |
| M04 | 7.8 / 7.4 / 13.9 | 4.5 / 2.4 / 11.8 |

Skip path M03 1.0 s and M04 2.3 s on average; answered path still about 12 s and 11 s, because nothing can be computed before the answer arrives. The customer's own gateway on the old build (official nginx log, 12/11–12/16): M02 about 4.3–5.2 s mean, M04 14–16 s mean with p90 22–28 s.

**303 real cases, replayed with the same model calls** (C109 vs F108): gate 303/303 identical, diagnosis conclusions 303/303 (5 differ only in `terminologyMappings`), prescriptions 284 identical; the other 19 changed because the old arm had timed out reading the inventory, so the prompt's stock section differed. The complaint scanner finds 300 hits against 307.

**The v2 pipeline is gone** (f4e901b3, merged in 1dfd753d; a Claude Sonnet worker wrote it, the main session reviewed the diff). 18 `src/lib` modules, one table, 13 scripts and 49 unreferenced exports: `src/lib` 144,233 → 139,119 lines, `scripts` 215,317 → 207,015. `CDSS_PIPELINE=v2` logs one warning and runs v1; `rewriteAllowed` and `CDSS_V1_REWRITE_OFF/ON` stay. Suites named `pipeline-v2-*` and `v2-safety-invariants` now test v1 and kept their names. `m03-element-closure-v2` is a v1 module.
- **Replay on the 303 real cases:** red-flag results 303/303. Diagnoses differ from C109 in 32, all lineage cases (the data merge changed their prompts), plus one `terminologyMappings` cache field. Prescriptions differ in those 32 and in 17 others. The 50 were replayed on the pre-slim code of the same commit (E109): 47 gave the same conclusions, and the last 3 (an aborted small task in one arm) were byte-identical when the slim code replayed them after E109. The 17 came from C109 itself: that arm still had 54 inventory read timeouts, the later arms 0.
- **Not deleted:** the G4/G5/G6 fixed-set replay tools (`g6-fixed-replay.mjs` …) only read v2 recordings that can no longer be produced.

**Deploy notes.**
- The sync step's `while read f; do ssh … rm` loop deleted only the first file, because ssh reads the loop's stdin. The digest check caught it. Send the list through one ssh.
- A paired arm must have the same inventory behaviour as its baseline, or prompt differences in the stock section look like code differences.

**On the Tencent test host (1dfd753d, tag `20261216-1dfd753-prebuilt`).** Deployed 2026-12-16 15:47 UTC, after 7e1a2a7 (the same content without the v2 removal, on which the latency table was measured). Gate on 1dfd753d: lint, typecheck, 431 suites, the fresh-artifact suites. `verify:deployed-image` passed (commit, digest, strictReady, both families); `regress:prod-smoke` 0 failures (M03 P95 11.3 s, M04 P95 6.7 s, partly memo replays); customer 10 on hospital-b all stages 200, standard disease and syndrome, no red flag, all dosed; real-browser page smoke complete with no errors. Rollback: image `tcm-cdss:20261216-7e1a2a7-prebuilt` or `…16d1ba3…` with the compose backups in the release directory. **The official host is not on this round:** its night cutover is round 108 (16d1ba3).

**Left as is.**
- **Answered path:** about 12 s for diagnose and 11 s for prescribe. The only lever left is computing both answer options in advance, about twice the extra model cost per case (owner decision).
- **自拟方 in 139 of 303 real cases:** see the rejected check above; the next step is how M04 tailors a locked formula.
- **Decision model:** needs the Bailian workspace ID.
- **Customer's side (the user is asking):** whether the panel auto-skips a question, why re-running calls M02 without the earlier Q&A, and why some ages arrive as 0.


