### 12/15 round 105: v1 rewrite rules measured against the model's own text; six switched off (2026-12-15)

The user's 12/15 decision (round 104) was to keep the old pipeline and remove the rules that damage output, one class at a time, measured on real traffic. Mid-round the user switched blind review from qwen4-max to Gemini/Grok. Material on the official host only: `/data/tcm-cdss/backup/baseline/retained-20261213/r1104/` (`damage/` = extract, panels, tallies, every verdict directory; `ablation/<arm>/` = arm outputs; `R3…R9-r1105/` = measurement trees). Branch `r1105-v1-ablation` in `/var/tmp/cdss-rebuild`. Suite `test:r1105-v1-switch`.

**Measurement.**
- **Arms.** 153 real or customer inputs (round 104's set), production code first on an empty model-call memo; every later arm replays it in v1 mode with one switch changed. A changed M03 text changes the M04 prompt, so M04 is redrawn live and M04 fields are draw noise in diagnosis ablations.
- **Model raw vs delivered.** For each case, the model's last parsed TCM-half, Western-half and M04 JSON (from the P arm's trace) against the delivered fields, one blind panel per field (甲/乙 randomized, "better / 甲错 / 乙错"). Panels were sanitized on the host (`sanitizeFreeTextForModel`), copied to a 0700 local directory for the reviewers and deleted afterwards.
- **Reviewers.** Gemini 4 Neon (antigravity) did most of it; Grok 4.7 was slow and once wrote verdicts into the wrong files, so the tally rejects any file whose item count or labels do not match the panel.

**Raw vs delivered (139 panels).** The model's own text was better on 病机链节点治法 74:6, 病性 61:18, 总体病机 35:6, 辨病依据 55:26, 治法 29:15, 辨证依据 49:34, 饮食 27:15. Delivery was better on 加减 92:23, 方义 71:19, 西医 35:12, 方名 43:29, 西医依据 35:17, 注意事项 53:41, 治则 32:7, 待核实 43:23, 药味 23:14. So the prescription rules mostly correct real errors, and the diagnosis-side rewrites mostly damage.

**Switches.** `rewriteAllowed(ruleId)` (pipeline-policy) now also filters v1. `V1_DISABLED_REWRITES` (in `pipeline-mode.ts`, so the doctor page's `displayRewriteAllowed` follows the same list) holds the rules switched off in code, each with its measurement note. `CDSS_V1_REWRITE_OFF` (comma-separated ruleIds) switches more off for measurement; `CDSS_V1_REWRITE_ON` turns code-disabled rules back on without a rebuild (rollback). Both are forwarded by compose; unknown ids are ignored with one warning. v2 behaviour is unchanged. New registered rules: `ds.chainTherapy`, `ds.dietDedupe`, `orch.elementSupport`, `orch.methodCoverage`, `orch.finalDiseaseRationale`, `orch.elementWithdrawWithSigns`, `orch.elementWithdrawNoSigns`, `orch.elementWithdrawProse`.

**Ablations (diagnosis fields judged unless noted; "off better" = the arm without the rule).**

| Arm | Rule off | Result | Decision |
|---|---|---|---|
| A1 | `ds.chainTherapy` (node therapy cut to items of the overall method) | off better 63:6 | off |
| A2 | final rationale rewrite | 辨病依据 off better 57:7; 辨证依据 rewrite better 39:9 | only the disease half off (`orch.finalDiseaseRationale`) |
| A3 | element closure, classifications, canonical terms, method→nature | production better 89:52, errors 66 vs 23 | kept |
| A4 | `orch.analysisAlignment` | off better 54:26, errors 18:16 | off |
| A5c | element withdrawal when the record has the element's signs | off better 33:12, errors 11 vs 16 | off (`orch.elementWithdrawWithSigns`) |
| A5d | no withdrawal at all | prose better 97:24, but unsupported 气滞/血瘀 labels and 实则泻之 for 气机失调证 | led to labels-only |
| A5e | withdrawal of sign-less elements keeps prose, method, chain (labels and pending items only) | labels-only better 87:8, errors 10 vs 25 | prose withdrawal off (`orch.elementWithdrawProse`), except for an element opposite in cold/heat to the named syndrome (「久郁化热」 under 风寒湿痹阻证 is still cut whole; none in the measured set) |
| A6 | method coverage; diet de-duplication | coverage kept (production better 33:10); diet off better 21:0 | `ds.dietDedupe` off |
| A7 | method→nature, classifications | production better 75:63 | kept |

- **Candidate B1** (first five switches) vs production, all fields, 122 differing cases: B1 better 321:127, errors 44 vs 53; 病机链 64:7, 辨病依据 51:5, 辨证依据 20:5, 病性 19:4, 总体病机 15:5, 饮食 43:7; M04 fields even.
- **Raw → delivered change rates, production → B1:** chain 105 → 36, disease rationale 98 → 59, overall pathogenesis 62 → 38, nature 89 → 75 of 153.
- **A5e also exposed a principle defect:** 气机失调证 with 「调理气机」 was derived as 实则泻之 (two cases, both judged wrong). Governed category neutral names (`categoryNames` in `tcm-syndrome-name-policy.source.json`; `neutralCategorySyndromeName`) are now functional-only like 胃气不和证; names that carry a pathogen (气滞证) stay excess.
- **Final arm F (the committed code, 08ba15a8)** against A5e: every diagnosis field identical except the two 气机失调证 principles (实则泻之 → 调理阴阳) and one case whose small-task call was redrawn; against production B0: disease 153/153, syndrome 152/153, principle 153/153, chain therapy differs in 103, disease rationale in 68.
- **Safety (G2 on B0, B1, A5e and F, 153 each):** all dosed; dose over ceiling, over 2×, 十八反十九畏, pregnancy-prohibited, anticoagulant avoid, missed emergency, unsafe permission all 0. Customer standard 10: disease and syndrome identical to production in every arm.

**Gate notes.**
- Byte and route pins moved by these intended changes, each re-pinned only after an old-vs-new field diff showed nothing else changed, with a rollback-switch check where practical: `test:m03-orchestration` (only chain[0].therapyDirection), `test:r1096-identity` 润肠丸 (only chain/subTherapy therapy), `test:rebuild-clinical-render` (the v1.json snapshot itself; the old snapshot with the new code still gives the old hash), `test:r1019-claim-check` and `test:r1038-main` 4.2 (route form `methodFrom(...)`), `test:r1065-rxtext` R22, r1020-care 5.2, r1078 C2b; suites that test the withdrawal or rewrite mechanism itself run under `CDSS_V1_REWRITE_ON` (r1066-elements, r1066-columns C16, r1067-rationale, r1090-main 15.1).
- `test:rebuild-flow-invariants` I13 requires every `rewriteAllowed` caller to be registered in `scripts/quality/g6-shared-predicates.mjs` and the page and server to judge every rule alike (hence the move to `pipeline-mode.ts`).
- **Syncing a tree with `git ls-files` copies LFS pointers.** It overwrote the Tencent gate tree's real 347 MB `tcm-classic-text-evidence-tcmoc.jsonl` with the 134-byte pointer and `test:warm-disease-rules` failed. Exclude LFS paths (and use `git ls-files -z` + `rsync --from0` for non-ASCII names).

**Status.** `verify:release` green on 09b5df45 on the Tencent QA tree (typecheck, lint, 426 suites, fresh-artifact suites). Commits local on `r1105-v1-ablation` (fast-forwarded into local main), not pushed and not deployed; the official host's scheduled cutover tonight is round 104 (1ccf2c0) only. A local prebuild was not attempted: this machine had about 2 GB free on each disk and its zram and swap were full.

**Left as is.** The plan's speed targets (54 model calls and ~160k input tokens per chain against ≤12 and ≤30k; M03/M04 ~13/15–18 s against ~7 s), halving the code (src/lib grew 134k → 141k lines with v2 still in the tree), bug→property tests (64 of 185 ledger items closed), and two owner decisions: 「胸闷N年，近N月加重」, and 十九畏 inside the main formula (warn or remove).

