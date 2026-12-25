# Round 117 (2026-12-25): modification reason grounding, patent-medicine duplication gaps, relative self-report boundary, and switch-gated decision points

**Goal.** Close the concrete leftovers from Round 116 and live production telemetry: stop modification reasons from copying the overall therapy method (`53_mod_reason_copies_method`); close remaining patent-medicine duplication gaps beside a decoction; settle the relative self-report boundary (`丈夫诉自己胸痛` / `母亲说自己一直吃华法林`) with strict patient-safe guards; wire telemetry and switch-gated `on` paths for `CDSS_M04_TOPUP_SKIP_SETTLED`, `CDSS_TERMINOLOGY_CONCEPT_TARGETS=backstop`, `polarity_assist`, `formula_candidate_rerank`, and `similar_case_relevance`; improve `CDSS_M03_REVIEW_EARLY` hit rate; and audit live R116 watch items (`western_basis_authoring`, `prescribe_repair`, `m04_modification_authoring`).

Material: `~/runlogs/cdss-r117-20261225/` (`STATUS`, corpus gate replay scripts, `deploy/`). Official-host replay arms, blind keys, and safety dumps stay on `tcm-official` (`retained-20261213/r1114/{out,ex,memo-*}`, `r1104/R110-f`). Release build: `4f438dc9` (`20261225-4f438dc-prebuilt`, live on test host `evimed`).

## What shipped (always-on deterministic / prompt-clean changes)

### A1 — Modification reasons do not copy the overall therapy method (`CDSS_V1_REWRITE_OFF=mc.borrowedTherapyReason`)

- **Cause:** `TOP_UP_SYSTEM` previously told the model to use the wording of `overallMethod`; the deterministic floor grouped `固表` with `益气` and lacked a check for `清泄肝火`; and kept first-pass / top-up rows never reached the floor.
- **Change:** `src/data/herb-therapy-claims.source.json` + `src/lib/modification-reason-grounding.ts` (`reasonWithoutBorrowedTherapy`, `groundedModificationReason`, `textbookClauseForTrigger`). A claim is dropped as a whole item only when it appears in the case's `overallMethod` and the herb's own textbook text does not support it (including `脾气虚` / `中气` support for `黄芪` `健脾`, avoiding false stripping on K051/K052). When nothing remains, surviving non-borrowed claim words act as `supportedClaimHint` into `textbookClauseForTrigger` (e.g., `生地黄` `滋阴补肾` → `养阴生津`, not `清热凉血`). Runs identically at first-pass compile, authoring/top-up, and post-review reason settling; `kb_entry` textbook rows are kept. `TOP_UP_SYSTEM` no longer asks the model to reuse `overallMethod`.
- **Result:** `53_mod_reason_copies_method` dropped **9 → 0** across all 278 customer/real cases (`z3→w3b` 3→0, `z1→w1b` 1→0, `zp→wpb` 5→0).

### A3 — Patent medicine duplicating the decoction (`local-patent-medicine-candidates.ts`, `patent-medicine-duplication.server.ts`)

- **Lookup & identity gaps closed:** `src/data/patent-label-ingredient-variants.source.json` maps label misspellings; `红参` maps to `人参` (including `namesake`); bracketed dosage forms try bracket-unwrapped before bracket-stripped so `生脉饮(党参方)` resolves to the `党参` formula rather than `红参` `生脉饮`; brand prefixes, `浓缩丸`/`水蜜丸`, and classical granules without label ingredient lists now resolve.
- **Rule gaps closed:**
  - `替代方案` is exempt only when the product is the same formula stem or covers ≥ 50% of comparable decoction herbs plus an emperor herb (allowing `人参↔党参` substitution in `substitutesDecoction` only, so `香砂六君子汤`/`六君子汤`/`四君子汤`/`异功散`/`参苓白术散` keep their legitimate substitute pills while `三黄片` and `附子理中丸` without the emperor herb are still blocked).
  - Same-stem formulas (`理中汤`/`理中丸`) sharing ≥ 1 comparable herb (or missing composition) count as `same_formula` duplicates across all 5 filter call sites (`m04-proposal-compiler.ts`, `m04-modification-authoring.server.ts`, `m04-modification-fit.server.ts`, `delivered-surface.ts`).
  - `口服或外用` counts as internal; external products (`外用` or external dosage form) are dropped only against an exact-form same-product self-medication (never against oral self-medications like `云南白药胶囊`/`大活络丸`/`牛黄解毒片`).

### A4 — M03 early final review (`CDSS_M03_REVIEW_EARLY`)

- Skips sending when `claimsRemoved` is already known; sends a second `settled` draft when M03 small checks settle while `visit_lead` / `diagnosis_points` are still in flight. Misses log `changed` field names only; late second sends log to a separate event `m03_review_early_settled` so existing `m03_review_early` streams and `test:r1116-spd` stay untouched.
- Live test-host paired benchmark: hit rate improved from 57% (`4/7` on R116) to **75% (`6/8` on R117)**.

### B2 — Relative self-report boundary (`clinical-polarity.ts`, `current-medication-reading.source.json`)

- **Morphological rule (`relativeSelfReportEnd`):** only `sectionLabel? + adverb* + (患者|病人|患儿|其|我)的?` + specific kinship term (never generic `家属/家人/亲属`) + adjacent `reportVerbs` + `adverb*` + `自己/自身` (never `本人`, which routinely refers to the patient).
- **Strict patient-safe boundaries (hardened through 3 adversarial cross-review passes by Claude Opus):**
  - `splitMedicationClauseItems`: across **every** delimiter (`和/与/、/及/以及`), never splits before a real relative when the right side is a companion (`一起/一同`) or listener/reporter (`女儿说自己…`, `女儿、丈夫说自己…`), or when the left side lacks a positive medication cue; `RELATIVE_GIVER_AFTER` keeps `母亲给的华法林` as the patient's.
  - `relativeOwnedClauses`: self-reports carry into subsequent comma clauses **only** for complete disease statements (`RELATIVE_SELF_REPORT_DISEASE`, ending at the condition word/duration/list, excluding monitoring/measuring/surgery scheduling); medication-use clauses (`RELATIVE_SELF_REPORT_USE`, excluding `使用/应用` and non-medical idioms like `服侍/吃住`) apply to their own clause only and never carry across commas.
  - Non-self-report informant verbs (`表示`, `反映`) now align symmetrically between `clinicalAssertionSubjectAt` and `relativeOwnedClauses`.
- **Dual-corpus gate replay (`4f438dc9` vs live R116 `79576b84`):**
  - 1,418 real production inputs: **0 changed, 0 errors**.
  - 17,270 public medical cases: **0 changed, 0 errors**.

## Feature switches built, measured, and kept default OFF

Every switch below is wired, tested, and registered in `scripts/audit/env-switch-registry.json`, with safety audit `g2` = **all 0** across all 178 replayed cases (`c72` 72 chains + `u106` 106 real records, `CONC=3`, `R110-f` `4f438dc9`). None earned default-on under Round 116's two criteria (no mass redraw of untouched cases; narrow question covers full doctrine):

| Switch | Arm | Measured on 178 cases + live test host | Decision |
|---|---|---|---|
| `CDSS_TERMINOLOGY_CONCEPT_TARGETS=backstop` | `wtrm3`/`wtrm1` + `pairlive3` | Replay: `called=false` 6→22/72 and 0→25/106 (26.4%), dropped cached `suggested` concepts on 23/72 (5/178 minor M04 redraws). **Live cold-cache `pairlive3` (14 pairs):** `terminology_call` `ms_p50` **851 ms vs 833 ms** (0 ms speedup — `tcm_syndrome`/`icd10` still call 16/16), while `always` accepted concepts on **39% (13/33)** of live calls. | **Keep default `always`** |
| `CDSS_M04_TOPUP_SKIP_SETTLED=true` | `wtop3`/`wtop1` | Real 106: skipped 28 calls (27/28 zero diff, 1 dropped 3→1 rows). Customer 72: skipped 3 (`K006`, `K028`, `K058`), all 3 dropped from 2–3 rows to 1 row (`加减≥2` 69→66). Telemetry `submitted`/`compileDropped`/`m04_topup_decision` stays on (warm-up path marked `warmUp: true`). | **Keep default `false`** |
| `polarity_assist=on` | `wpol3`/`wpol1` | Safety 0; skipped 76/153 (~50%) `deepseek-flash` calls; 178/178 identical gate/disease/syndrome/lock; 13/178 differing cases blind-judged by Claude Fable: **ON 3 / OFF 5 / TIE 5** (usability tied 7/6 vs 7/6, 0 unusable). | **Keep default `off`** |
| `formula_candidate_rerank=on` | `wfrm3`/`wfrm1` | Adopted 93% of diagnose batches; redrew **66/72 (92%)** customer chains and **82/106 (77%)** real records; flipped 5 customer syndromes & 3 locks (`K053–K055` 半夏厚朴汤→柴胡疏肝散) and 12 real syndromes. | **Keep default `off`** |
| `similar_case_relevance=on` | `wsim3`/`wsim1` | Redrew **71/72 (98.6%)** customer chains and **106/106 (100%)** real records; flipped 5 customer syndromes / 4 locks and 20 real syndromes / 14 locks. Prefetch wiring remains in place when enabled. | **Keep default `off`** |

Also fixed two shadow telemetry bugs (no output change): `followup_window_tier` now matches per-condition window and current affirmed quote via shared `stripDispositionExcludePrefix` without borrowing `target.quote`; `final_rationale_pick` / `western_basis_pick` log `decision_role` `why` when ineligible. Audited R116 watch items (`western_basis_authoring`, `prescribe_repair`): no R116 regression found.

## Measured (final release candidate `4f438dc9` vs live R116 `79576b84`)

| Check | Result |
|---|---|
| Full QA deterministic gate (`evimed`) | **`LINT_OK`, `TYPECHECK_OK`, `DET_EXIT=0`, `FRESH_EXIT=0`, 467/467 pass, 0 fail** |
| Dual-corpus gate replay (`4f438dc9` vs `79576b84`) | 1,418 real inputs **0 changed (0 err)**; 17,270 public cases **0 changed (0 err)** |
| Safety audit (`g2`) across all 1,168 chains (Stage 1 + all 5 Batch 2 arms) | All red lines **0** (overMax, over2x, incompat, pregnancy, antithrombotic, missedEmergency, unsafePermission); 100% dosed |
| Customer chains 72 (`w3b` vs `z3`, `CONC=3`) | Gate/disease/syndrome/lock/therapy/formula/herbs/doses/precautions **72/72 identical**; 8 A1 mod fixes, 2 A3 duplicate patent removals (`K042/K043`) |
| Real records 106 (`w1b` vs `z1`, `CONC=3`) | Gate/disease/syndrome/lock/therapy/formula/herbs/doses/precautions **106/106 identical**; 19 A1 mod fixes (`加减行` 150→149) |
| Customer 100 cases (`wpb` vs `zp`, `CONC=3`) | Gate/disease/syndrome/lock/Western dx/formula **100/100 identical**; 33 A1 mod refinements |
| Customer complaint-class scan (`53_mod_reason_copies_method`) | **9 → 0** (`c72` 3→0, `u106` 1→0, `p100` 5→0); zero regressions in any other class |
| Cross-family blind review (Claude Fable, all 102 differing cases across 278) | **NEW 45 / OLD 24 / TIE 33** (`c72` 11/2/4; `u106` 17/7/9; `p100` 17/15/20); directly usable **49 → 54 (+5)**; unusable **0 → 0** |
| Test host `evimed` live verification (`20261225-4f438dc-prebuilt`) | `verify:deployed-image` pass (`strictReady=true`, Qwen + DeepSeek live); red-flag probes **11/11**; prod-smoke **0 fail**; page-smoke `complete`, dosed, **0 errors** (12.2 s); standard 10 cases **10/10 match gold**, no red flags, all dosed |
| Test host live paired latency (`pairlive3`, 28 pairs in 2 swapped rounds vs `79576b8`) | `skip8` (n=10): total p50 13.68→11.65 s (Δp50 **−788 ms**); `answer` (n=8): 22.55→22.26 s (Δp50 **−382 ms**); `skip26` (n=10): M03/M04 flat (8/18 ms); ALL (n=28): 13.29→11.96 s (Δp50 +28 ms, no regression) |

Note on replay concurrency: cache-warm replays at `CONC=7` on a 2.4-CPU container starved the Node event loop and triggered artificial 1.2 s `textbook_disease_prefer` and 4.0 s `topUp` timeouts (confirmed via `CONC=1` probes on `U0061`/`U0095`/`C004`/`C032`/`C052`); `CONC=3` eliminated the distortion.

## Counter-proofs (mutate → expect failure → restore)

- **A1 / A3 (`test:r1117-rx-text`, 11 mutations, all red):** disable `mc.borrowedTherapyReason` guard; restore `固表` into `益气` group; drop `清泄肝火` check; skip grounding in first-pass compile / `topUpModificationRow` / `modificationReasonText`; strip `kb_entry` bypass; revert `红参→人参` identity mapping; remove `substitutesDecoction` emperor/coverage check; remove `same_formula` check; skip `口服或外用` internal rule.
- **A2 / A4 (`test:r1117-flow`, 8 mutations, all red):** default `CDSS_M04_TOPUP_SKIP_SETTLED` on; ignore `settled` flag; allow warm-up call to write `final: true`; skip `m04_topup_decision` log; send first early review when `claimsRemoved` is known; omit second `settled` early review send; omit `changed` field names on miss; emit `m03_review_early` `late` on second send (caught by `test:r1116-spd` D3).
- **B1 (`test:r1117-b-decision`, 30 mutations, 29/30 caught — adoption-side closed set masked by candidate-side by design, removing both caught):** register any of the 3 points default-on; bypass closed-set check; apply polarity to `affirmed_or_uncertain`; share `on`/`off` cache key; cache failed dual-model polarity; let non-lockable formula jump ahead of lockable formula; skip prefetch; match `followup_window_tier` by substring or steal `target.quote` or accept `historical` quote.
- **B2 (`test:r1117-b-relative` + `open-language-classes`, 12+ mutations, all red):** allow generic `家属` in `relativeSelfReportEnd`; re-add `本人` to `reflexives`; restore blacklist prefix instead of `SELF_REPORT_ALLOWED_PREFIX`; restore 6-char wildcard in self-report statement; split at `、` / `及` before listener relatives; carry `RELATIVE_SELF_REPORT_USE` across commas; allow monitoring/surgery phrases in `RELATIVE_SELF_REPORT_DISEASE`; omit `RELATIVE_GIVER_AFTER`; omit `!INFORMANT_AFTER_RELATIVE` in `relativeOwnedClauses`.
- **B3 (`test:r1117-b-terminology`, 8 mutations, all red):** default `CDSS_TERMINOLOGY_CONCEPT_TARGETS` to `backstop`; omit `terminology_call` telemetry; skip `tcm_syndrome`/`icd10` under `backstop`; treat negated concept word as stated; skip concept targets when record states no concept.
