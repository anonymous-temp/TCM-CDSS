### 12/17 round 111: why the wait did not drop, facts model swap measured, precompute hits, small-task prompt order measured (2026-12-17)

The user asked: can facts extraction move from qwen3.8-max to deepseek-flash or qwen4-max; have Gemini review the half-cost/half-time plan and converge; do the A items, then the B items one by one, without breaking current results; re-check every customer-raised issue; and explain why the customer still sees 33 s and "十几秒" after so many latency rounds. Material: `~/runlogs/cdss-r111-20261217/` (`STATUS`, `REPORT-draft.md`, `probe/` incl. `arch-lat.py` latency by path from the official archive, `fx-cmp.py`, `pick-ab.mjs`/`jf-ab.mjs`, `pv-cmp.mjs`, `r111-live.mjs`; `cp/`; `deploy/`); measurement data on the official host only (`retained-20261213/r1111/`, arms `r1104/ablation/{K111,PV,N111b}`). Gemini 4 Neon's code-level review: `~/runlogs/cdss-r111-20261217/gemini-review.md`. Suites `test:r1111-main`, `test:r1111-prompt-order`.

**Why the wait did not drop (official archive, by path).** Since the r108 deploy (12/16 evening), 67 chains:

| Path (share) | before r108: diagnose / prescribe p50 | after r108 |
|---|---|---|
| follow-up skipped (~72%) | 0.0 / 14.0 s | 0.0 / 9.7 s (p90 20.4) |
| M02 said "enough", no question (~16%) | 10.3 / 20.3 s | 14.7 / 20.6 s |
| follow-up answered (~12%) | 13.3 / 20.4 s | 16.5 / 17.6 s |

- The customer's "33 s" is the cold diagnose + prescribe of the last two paths; "十几秒" is the skip path waiting for the background precompute, which runs M03 then M04 in series (r108: about 18–20 s + 15–20 s) while doctors come back after a median of about 26 s (a quarter within 4 s).
- The "1–2 s" quoted in rounds 107–110 was measured on the idle Tencent host with a fixed 20 s pause on r109/r110 code; the official host got r107/r108 only on 12/16 evening and r109/r110 at the 12/18 02:30 cutover. Report official-archive numbers by path, not Tencent fixed-pause numbers.
- 12/16 onwards 63 of 67 chains choose 经方: the lineage pick (about 2.5 s) runs after facts extraction (about 4.3 s) before M03 starts (`m03_pre_model`: promptReady p50 7.2 s).

**Facts extraction stays on qwen3.8-max (measured).** 503 inputs (real 303 + the customer's 100 + 100 simulated), same gate code. deepseek-flash: invalid output 15–22/503 (qwen3.8-max 1/503); on the same 220 real cases the red-flag status differs from qwen in 4.2–4.3% (qwen vs itself 1.8%; DeepSeek misses 3 red flags qwen raises both times), follow-up window 19% (noise 8%), disposition 22% (noise 4.5%). qwen4-max: 13 of 16 probes invalid. Neither passes.

**Gemini review, converged.** Do: precompute hits (A2), static-first prompts in batches (A1), EviMed trim without touching the planner's per-drug label lookups (B1, waiting on EviMed billing), M04 post-step warm-up miss fixes (A4, needs production telemetry first). Don't: split M04 care (B2), split differentials/pending items (B3). "Start M04 when M03 conclusions settle" (B5): measure first. One disagreement: Gemini suggested dropping `diagnosis` from the prescribe fingerprint; `evimed-guide.ts`, `tcm-knowledge.ts` and `diagnosis-safety.ts` read `caseState.diagnosis`, so it stays (the customer does not send it anyway).

**Shipped (all with tests and counter-proofs, no change to any model input).**
- **Herb-count preference memory persisted** (`precompute-hints/herb-count-by-tenant.json` under `CDSS_STAGE_RESULT_STORE_PATH`, 0600, clinic id → value only), and a clinic never seen gets the most common value among known clinics. Official archive: clinics that send a preference had their first prescription after a restart precomputed with the wrong value 5 of 5 times; 79 clinics: 40 always send the same value, 19 never, 20 mixed.
- **No "no-answer" prescription after an answer.** When an answered red-flags request arrives for the same tenant + case id, the no-answer precompute stops after its diagnose (`skippedAnswered` in `no_answer_precompute` telemetry).
- **Changed chief complaint, same case: asked questions are not asked again.** Round 108 keyed the memory by tenant + case id + chief complaint; on the official host 2 of 13 reruns after r108 repeated the same question, both after a chief-complaint edit. Asked questions are now also kept per tenant + case id (record treated as changed, so M02 still asks, just not the same question); answers stay keyed by chief complaint.
- **M03/M04 public-prefix boundary** (`diagnosis-prompts.ts`): the lineage-dependent example no longer sits inside the M03 public prefix, and M04's static structure note moved into its prefix; the final prompt strings are byte-identical for every lineage (pinned by sha256 of the old code's output). Only Bailian explicit caching benefits.

**Measured and not shipped.**
- **Small tasks must not be reordered for caching.** Moving the long static list before the record raised DeepSeek cache hits (jingfang pick 36% → 86%, textbook disease pick 35% → 83%) but changed the model's judgement; same 154 cases, each order drawn twice (same order agrees with itself 145–152/154): jingfang pick gave candidates in 56 → 22 cases (30 stable flips to none); textbook pick changed the first disease in 8 (喉痹→感冒 2, 厌食→积滞 2, 咳嗽→感冒, 高热→感冒, 腹痛→泄泻, 痹证→腰痛); red-flag discriminator, held-out set ×5: 「怀疑感染」 premise missed 5/5 (old order 0/5). All reverted; `test:r1111-prompt-order` pins the original order of all four small tasks. The saving would have been about 0.01–0.02 元 per chain.
- **B5, start M04 at the M03 "prepared" checkpoint:** the M04 decision view at that point equals the delivered one in 33 of 153 cases (22%, Western basis excluded); direction 53, Western name 41, nature 38, method 36 still change in projection. Threshold was 80%.

**Customer issues re-checked.** Ledger 185 items: of 140 the scanner implements, 119 have no hit on tonight's code (153 customer evaluation records + 303 real); the other 21 classes have the same counts as the production arm (151 vs 156) and are scanner wording, decided doctrine, or model judgement (two real 「头晕待查」 not linked to recorded hypertension; a partial lineage without its lens sentence). The customer's standard 10, the 11 of 10.26 and the 17 of 11.05 match their standard answers case by case on tonight's code and on r111. Reruns after r108: same question 42/135 → 2/13 (both fixed above).

**Found, not fixed.** Red-flag discriminator per-item recall on the synthetic regression (production code, RUNS 2–5): status-epilepticus, does-not-wake and chest-indrawing are missed in every run (round 21: 38/38 and 14/14); each case still has another red concept, so the case-level flag holds. One replayed real case hit the 180 s M03 deadline when a live call stalled (rerun alone 17 s; production limited M03 1/668 since 12/13).

**On the Tencent host (471ed4bf, tag `20261217-471ed4b-prebuilt`).** Gate (Tencent QA tree): typecheck, lint, 434 suites, fresh-artifact suites. `verify:deployed-image` passed; `regress:prod-smoke` 0 failures; customer 10 all stages 200, standard disease and syndrome, all dosed; page smoke complete, no errors. Live probes: answered case → `no_answer_precompute { skippedAnswered: true }`; chief complaint edited → a different question; preference file written. The official host goes to b5d6527 tonight; r111 waits for the user's nod.

**Process.** The local worktree carries the real 347 MB LFS corpus, so its source digest differs from the build tree (pointer); verify from a pointer checkout (`/var/tmp/r1111/deploytree`). A lint warning in a test file is caught only by the full gate's lint step.

