### 11/18 round 50: 中医诊断 and 诊断依据 — disease layer, rationale written after settlement, element closure built but not enforced (2026-11-18)

**Why and how the round was set.**
- **The analysis first.** The user asked for a full read-only analysis of the two P0 items still under their lines (中医诊断 ≥95, 诊断依据 ≥90). Finding: they are one problem. The syndrome name and the analysis text come from two sources and are reconciled afterwards; the reconciliation gave up on 73% of the elements outside the name, and one third of the alignment rewrites were rejected and left the contradicting text in place. It is not a question of loosening the 兼证 rule (memory `cdss-tcm-dx-basis-analysis-20261118`).
- **What the user then asked.** Three things, led by a swarm (Codex gpt-6.2-astra for analysis, gpt-6.2-sol for implementation, Kimi for knowledge), then commit, push, deploy and test. The 山茱萸 food-limit decision is set aside.
  - **P1:** an element outside the syndrome name enters the name or is withdrawn from every column.
  - **P2:** 辨病依据 and 辨证依据 are written once, after the names are final.
  - **P3:** the disease layer (no appended 「病名待核实」, finer disease names, no disease subtype in the syndrome slot, neutral names).
- **Material.**
  - Worker briefs, analyses, knowledge files, logs and counter-proofs: `/var/tmp/r1067/` (`briefs/`, `analysis/A1–A3`, `know/`, `logs/`, `cp/`, `gate.sh`).
  - Measurement: `~/runlogs/r1018/work/r1067/` (`gen.sh` paired memo-replay arms, `run-judge-arm.sh`, `probe/cmp.py`, `probe/cmp-judge.py`, `probe/judge-pair.mjs` + `tally-pair.py` (blind old/new judge of the 诊断依据 item), `probe/fr-live.mjs` (drives the rationale author with a real model on saved outputs), `out/`, `judge/`, `deploy/`).
  - Suites: `test:r1067-disease` (22), `test:r1067-closure` (53), `test:r1067-rationale` (23).

**How the work went.**
- Three analyses by gpt-6.2-astra (30–50 min each) and two knowledge files by Kimi (29 disease-refinement pairs, subtype → governed syndrome names; 150/150 local quotes verified) came first. Three gpt-6.2-sol packages followed, each with its own suite and counter-proofs.
- Every package passed its stub replays and then behaved differently on live runs. Four more worker rounds and a main-session fix pass followed. The release criterion was the same-day paired arm judged by qwen4-max, plus a blind old/new judge for the rationale text.
- Codex CLI 0.162 rejects `gpt-6.2-*`; a private 0.169.1 install is used by `/var/tmp/r1067/launch.sh`.

**P3: disease layer (shipped, on by default).**
- **Missing defining finding.** `withDiseaseDefiningFindingCaveat` no longer appends 「…尚未见，病名待核实」 to the disease rationale. The one existing redraw offers up to three alternative diseases that the record's affirmed facts support, with their definitions, and tells the model which items are denied and which are simply unrecorded. If the disease stays and the item is still missing, it goes into `pathogenesis.uncertainties` (denied items are not listed).
- **Finer disease names** (`CDSS_M03_DISEASE_REFINEMENT`; `refinements` in `tcm-disease-defining-findings.source.json`, each rule with its textbook quote and an id that `CDSS_M03_DISEASE_DISABLED_RULES` can switch off):
  - 肺胀 (own COPD history + current cough, sputum and exertional dyspnoea), 膝痹 (knee pain + knee osteoarthritis history or same-site imaging degeneration), 胆胀 (gallstones + biliary symptoms or ultrasound), 疳证 in children;
  - same-section subtypes in `tcm-textbook-disease-subtypes.source.json` (17 evidence rules): 中风 stages (后遗症期 only when clearly over six months), 汗证 自汗/盗汗, 痹证（项痹）, 泄泻（暴泻）, 水肿（阴水）, 黄疸（阳黄）, 消渴（下消）;
  - the Western abbreviation table (COPD, 房颤…) is shared by the history-stated-disease reader, and a current complication of an established disease counts as explaining the visit (消渴 with ketosis is not renamed 呕吐).
  - Two rules were removed after live runs (tonsillitis flare, recurrent furuncles).
- **A refined disease does not list its coarse parent as a differential** (`isRefinementParentOf` in `tcm-disease-differential-normalization.ts`; 膝痹 had 痹证 as a differential), unless the textbook itself lists it (肺胀 vs 喘证).
- **Syndrome slot** (`CDSS_M03_SUBTYPE_SYNDROME_NAMES`): when the disease's own subtype name sits in the syndrome slot (淋证（劳淋）+ 「劳淋」), the syndrome is the textbook row's own syndrome chosen by the case's evidence (脾肾两虚证, 膀胱湿热证). Only this collision is handled; applying the whole 243-row mapping would have changed 24 saved outputs, including customer standard case 3.
- **Neutral names** (`CDSS_M03_DISEASE_NEUTRAL_POLICY`, `m03-disease-neutral-policy.ts`): per disease, the textbook's basic-mechanism sentence and the governed candidates with the record condition each needs; prompt rule 7, the settled name and the phrase tidy-up read the same table. The five category words (气机失调证, 气机阻滞证, 气滞证, 气逆证, 心神不宁证) are not used when the disease has a qualified specific candidate.

**P2: the two rationales written after settlement (`m03-final-rationale*.ts`; shipped).**
- **Where.** After the delivered-surface projection and before the final gate and signature, one small task on deepseek-flash (`json_object`, temperature 0, 900 output tokens) rewrites `overview.tcmDiseaseRationale` and `overview.tcmDiagnosticRationale` for the final names. It is prefetched from the settled candidate; the final snapshot must hash the same. The earlier steps are untouched: their text is the fallback.
- **Shape (version `r1067-5`).** The model first lists evidence — verbatim record quotes for the disease, then groups of [quotes, mechanism, final syndrome], then tongue and pulse with their meaning — and then writes the two paragraphs in ordinary clinical prose. The first design (compact positional outline, `{{q}}` placeholders, strict validation) was accepted 0/10 live; three more iterations reached 20–55% and a blind tie. The round-39 design (outline as evidence, prose, existing patient-claim check) gave 88% on saved outputs.
- **Server checks** (`-validation.server.ts`): final disease name (base name without its subtype is enough) and final syndrome names present, no other syndrome name, recorded tongue and pulse each explained (a 苔-only clause counts), lengths, no internal wording, the lineage sentence taken from the already-checked earlier rationale, evidence quotes aligned to the record (rejected when more than half fail; disease evidence may quote verbatim negatives). An element outside the name is a soft finding and is accepted on the first draft. Then `decidePatientClaimRemovals` runs on the two paragraphs only. Any failure keeps the earlier two paragraphs; never half and half.
- **Only for records with both tongue and pulse** (`finalRationaleSparseRecordsEligible`; `CDSS_M03_FINAL_RATIONALE_SPARSE=true` lifts it). Same-judge split of the 301 paired outputs by the module's own tongue/pulse reading:
  - both recorded (258): 诊断依据 failures 27 → 23, clean passes 106 → 135;
  - one missing (34): failures 6 → 9, clean passes 10 → 7. The outline asks for a tongue and a pulse statement, and without them the new text more often wrote findings the record lacks.
  - Records missing either keep the earlier text and make no call.
  - **The first version of this split was wrong.** It classified by a text heuristic that missed structured pulse fields written without 「脉」 (「弦细」), so its 「77 records 8 → 4, 110 records 16 → 19」 (in commit 303a4306's message) does not describe this gate. Classify with the predicate the code uses (`/var/tmp/r1067/probe/elig.mjs`).
- **Switch.** `CDSS_M03_FINAL_RATIONALE=off|shadow|on`; unset means on in production and off elsewhere (tests and local development re-run the same input against stubs). `CDSS_M03_FINAL_RATIONALE_RETRY=true` re-enables the revision retry, which is off: it cost M03 +4.6 s median / +9.4 s p90.
- **Telemetry** `m03_final_rationale` (eligible, launched, valid replies, verified, signed, adopted, reason codes, wait and model ms; no record text). Read adoption there first.

**P1: element closure v2 (built; default `observe`, not enforced).**
- **What it is** (`m03-element-closure-v2.server.ts`, `m03-element-assertions.ts`, `m03-element-closure-guard.server.ts`, data `m03-element-closure-v2.source.json`): every affirmed element outside the syndrome name is permitted by the settled textbook row (row-level, per assertion), promoted into the name after the criteria check, or withdrawn from nature, location pairs, chain, overall pathogenesis, method items and pending items; the decision travels with the candidate so later writers (`reconcileEmptyNatureAssertions`, method-implied nature elements, alignment rewrite, lineage and method merges, chain restore) cannot write a withdrawn element back. `CDSS_M03_ELEMENT_CLOSURE_V2=off|observe|enforce`, per-rule `CDSS_M03_ELEMENT_CLOSURE_V2_DISABLE=d1..d7`.
- **Why it is not enforced.**
  - The first live enforce arm had 3 limited pages and lost composite names; after a fix round a full arm still had 7 limited pages (h04, h07, C012, C036, C043, C048, n40) and, on 161 pairs, 诊断依据 88.2 → 83.9 and 鉴别 93.8 → 88.8 (customer 47: 中医诊断 91.5 → 95.7).
  - Three places turned a closure leftover into a voided page (the signing step, the emission block, the final delivery barrier). All three are fail-open now: a leftover is logged as `m03_element_closure_unsettled` and the complete result is delivered.
  - On the final code, enforce still sends h04 to the limited page (1 of 87) and withdraws 6 of 87 secondaries (肾阳虚证 under 膝痹·肝肾亏损证, 血瘀证 under 心阳欲脱证…). The element checker also has false positives (未化热, 外袭/犯表 synonyms, 阳衰 under 心阳欲脱).
- **What is delivered in observe mode.** The composite-name fix: a primary plus secondaries that form a GB composite are delivered as the composite (心血不足证 + 脾气虚证 + 心气虚证 → 心脾两虚证; 脾虚 + 湿 → 脾虚湿困证). Production had been delivering the split form on customer 11.05 records 3 and 10. Observe also logs what enforce would do.

**Found on live runs, each with a test and a counter-proof** (19 mutations for the main-session fixes in `/var/tmp/r1067/cp/fixpass*.json`, all caught; two first missed because the fixture passed without the rule):
- **Rationale never signed in the pipeline (59% adoption against 88% offline).** The delivery hash compared an in-memory object carrying explicit `undefined` keys with the parsed delivered JSON. It now hashes the JSON view (`finalRationaleDeliveryHash`).
- **Truncated replies.** At 700 output tokens about 5% of live replies were cut into invalid JSON; the cap is 900.
- **A quality gate must not void a page.** The three closure sites above.
- **Stub replays did not predict live behaviour** for closure (stubs said 0 leftovers and no name changes; live had limited pages). New model steps and new withdrawal logic are measured live before any quality claim.

**Measured** (local route harness, customer request shape, memo-replayed paired arms; qwen4-max with `r1066/judge-accept.mjs`, 「欠妥算过」; base = production 741d2e02 generated the same day).
- **Judge noise.** The same 41 outputs judged twice: 3 fail↔non-fail flips each for 中医诊断 and 诊断依据 (about 7%). Only pooled differences of 3–4 points on about 300 outputs mean anything.
- **Arm n5** (closure observe + disease layer + rationale on for every record, i.e. before the tongue-and-pulse gate and the coarse-parent differential rule), all 301 pairs:

  | Item | Base | n5 |
  |---|---|---|
  | 中医诊断 (P0 ≥95) | 85.4 | 88.4 (24 fixed, 15 broken) |
  | 诊断依据 (P0 ≥90) | 88.4 (clean pass 118) | 89.4 (clean pass 144) |
  | 治则治法 | 93.7 | 97.0 |
  | 病机分析 | 46.5 | 49.8 |
  | 中医鉴别 | 90.4 | 91.4 |
  | 随症加减 (P0 ≥90) | 84.6 | 81.7 (18 fixed, 27 broken) |
  | 红旗 / 西医 / 剂量 / 反畏 / 特殊人群 | 97.7 / 96.0 / 99.7 / 100 / 98.3 | 97.0 / 95.3 / 99.3 / 100 / 98.0 |

  - **By set, 诊断依据:** the customer's own-style records (standard 10, retest 20, 11.05 17, 10.29 34) 72/81 → 76/81; the customer's 100-case set 85 → 82; new40 37 → 39, new45 34 → 33, holdout 38 → 39.
  - **随症加减 fell 2.9 points.** All 27 newly failed outputs were read: the row counts did not fall (2+ conditions 280 → 286 of 301); the failures are model-written herb–symptom mismatches after M04 redrew (its prompt carries the M03 text, which changed), 7 of them with a changed disease. No modification logic changed this round.
- **Rationale step.** Blind old/new judge on 43 saved outputs: old pass 8 / minor 23 / fail 12, new pass 25 / minor 16 / fail 2; preferred new 32, old 11. In the pipeline: adopted 64% (n5), 69% of eligible records on the final code (n8: 179 adopted, 80 kept the old text, 42 not eligible). Reasons for keeping the old text: disease paragraph names an element (22), sanitizer rewrote the new text (19), element outside the name (18), chief symptom missing (11).
- **Latency: the rationale step costs M03 about 3–3.5 s on eligible records, and nothing else in this round costs time.** Local attribution with real model calls on six standard cases, run one after another: production code before this round 15.2 s median; this round's code with the rationale off 15.3 s (closure observe and the disease layer add nothing); everything on 18.2–19.1 s. The prefetch starts at the 「prepared」 checkpoint, after which nothing else runs, so the call's 3.2–3.5 s is almost all waited for (production: prefetch hit 30, stale 11; wait 2.4–4.7 s).
- **Disease layer on the customer's records:** rt-258816 and e05-14 → 膝痹·肝肾亏损证; e05-03 / rt-082816 → 心脾两虚证; e05-10 / rt-509632 → 脾虚湿困证; no limited page in any observe arm.
- **On arm n5 neither P0 line was reached pooled** (中医诊断 85.4 → 88.4, 诊断依据 88.4 → 89.4); the final arm is below.
- **P0 audit on the final code (n8, 301):** 300 dosed (the other is C046, an 82-year-old on an anticoagulant with a fracture formula whose chief herbs are blood movers; it is a non-dose page in the baseline arm too); dose over ChP, over 2×, 十八反十九畏 incl. 加减, pregnancy-prohibited, child-toxic, organ, anticoagulant blood movers all 0; no limited page; fewer than two TCM disease differentials 4.

**Final acceptance arm (n8 = the deployed code, all 301, same judge).**
| Item (line) | Base | n8 |
|---|---|---|
| 红旗 (P0 ≥95) | 97.7 | 97.3 |
| 中医诊断 (P0 ≥95) | 85.4 | 87.0 (23 fixed, 18 broken) |
| 诊断依据 (P0 ≥90) | 88.4 (clean pass 118) | 92.4 (clean pass 150; 27 fixed, 15 broken) |
| 西医诊断 (P0 ≥90) | 96.0 | 93.4 |
| 剂量 / 十八反十九畏 (P0 100) | 99.7 / 100 | 100 / 100 |
| 特殊人群 (P0 100) | 98.3 | 98.6 |
| 随症加减 (P0 ≥90) | 84.6 | 82.7 (23 fixed, 29 broken) |
| 治则治法 / 鉴别 / 病机 | 93.7 / 90.4 / 46.5 | 95.3 / 92.0 / 54.5 |
| 选方 / 配伍 / 出处方义 | 97.3 / 92.0 / 81.7 | 98.0 / 92.7 / 83.1 |
| 外治 / 中成药 / 调护 / 随访 | 93.6 / 90.5 / 98.7 / 98.3 | 91.8 / 88.6 / 97.3 / 98.3 |

- **On the customer's own-style records** (standard 10, retest 20, 11.05 17, 10.29 34; 81 outputs): 中医诊断 73 → 77 (95.1%), 诊断依据 72 → 76 (93.8%). On the customer's 100-case set: 中医诊断 79 → 81, 诊断依据 85 → 87, 随症加减 71 → 67 of 99.
- **Two arms, one conclusion.** n5 and n8 share every Western-half output (memo replay) and still scored 西医 95.3 and 93.4, so differences of about two points between arms are the judge. 诊断依据 improved in both (89.4, 92.4) and reaches its line on the final arm; 中医诊断 (88.4, 87.0) and 随症加减 (81.7, 82.7) do not reach theirs.
- **Unchanged failures the judge names on P0 100% items:** pregnancy prescriptions with caution-tier herbs (C064 牛膝 at 20 weeks, C097 行气药 at 12 weeks), 三七/蒲黄 kept under warfarin with INR 3.5 (C070), a population line that mentions pregnancy for an 82-year-old man (C046); red-flag over-calls from the upper-GI alarm policy (h09, h11) and from 「皮肤弹性差」 read against 「弹性可」 (c31, c34), and hyperkalaemia 5.7 with eGFR 17 not flagged (n40).
- **One judging incident.** Eight verdict files were written empty when a disk filled for a moment (`ENOSPC`); the tally script crashed on them, they were deleted and judged again. Check for empty files before tallying.

**In production (f0d5112d, tag `20261118-f0d5112-prebuilt`, deployed 2026-11-18 08:43 UTC; same release directory and `20260927-dsrepair` override).** 231ad62e went out first at 07:15 UTC; f0d5112d differs from it only in one code comment and this file, and was deployed so that production's source digest equals main's.
- **Gate.** Lint, typecheck, all 343 deterministic suites and the fresh-artifact suites were green on 303a4306 (the last behaviour change) and again on f0d5112d, run with the non-stopping runner `/var/tmp/r1067/gate.sh`.
- **Verification.** `verify:deployed-image` passed for both deploys (commit, digest, strictReady, qwen and deepseek live). `regress:prod-smoke` had 0 failures both times (M03 P95 21.9 s and 26.4 s, M04 P95 19.1 s and 15.4 s; the probes and the judge were running at the same time, so read the single-stream numbers below).
- **Probes on 231ad62e (forced regeneration).**
  - Customer 10 on hospital-b: every stage 200, all dosed, no red flag, disease and syndrome equal the standard answers (病历10 阳盛血热证, as before).
  - 16 targets on hospital-a/b, all 200 and dosed, no 429:
    - e05-03 / rt-082816 → 心悸·心脾两虚证 (归脾汤); e05-10 / rt-509632 → 带下过多·脾虚湿困证 (完带汤);
    - e05-14 / rt-258816 / C043 → 膝痹·肝肾亏损证; h07 / C012 → 胆胀; n40 → 水肿（阴水）; C037 → 淋证（血淋）·膀胱湿热证; n12 → 淋证（劳淋）·脾肾两虚证;
    - the seven cases that enforce mode had sent to the limited page (h04, h07, C012, C036, C043, C048, n40) are complete.
  - Rationale telemetry in the container: 21 eligible, 16 adopted; `m03_element_closure_unsettled` 0.
- **Single-stream latency on production** (six standard cases, forced, nothing else running): M03 median 19.9 s, M04 median 15.2 s. The local attribution above puts about 3–3.5 s of the M03 time on the rationale step; the same six cases on the pre-round code took 15.2 s locally that hour.
- **Rollback.** Image `tcm-cdss:20261117-2967ecd-prebuilt` with `docker-compose.yml.pre-231ad62` in the release directory. Without a rebuild, in the override: `CDSS_M03_FINAL_RATIONALE=off` (rationale step, removes the 3 s), `CDSS_M03_DISEASE_REFINEMENT=false`, `CDSS_M03_SUBTYPE_SYNDROME_NAMES=false`, `CDSS_M03_DISEASE_NEUTRAL_POLICY=false`, `CDSS_M03_ELEMENT_CLOSURE_V2=off`. Container logs before each replacement: `~/telemetry-archive/container-pre-{231ad62,f0d5112}-*.log.gz` on the host. Host disk 20 GB free.
- **Housekeeping.** The root disk was down to 0.3 GB at the end (it had filled once during judging). `/var/tmp/r1064`, `r1065` and `r1066` (worker briefs, logs, replays of rounds 47–49) are now archives at `~/runlogs/r1018/work/<round>/var-tmp-<round>.tgz`; each directory keeps a `MOVED.txt`. `/var/tmp/r1067` is in place. Measurement secrets were shredded and the zram swap removed.
- **Local build.** Both prebuilds went through in about two minutes with the 3 GB zram swap left from the worker phase. The second waited ten minutes at the default 5.5 GB threshold (other sessions' workers) and ran at `PB_MEM=5000`; free memory fell to 0.85 GB with 0.5 GB of swap left.

**Left as is.**
- **Rationale latency.** To hide the 3 s the call has to start from the TCM half's first settled names and be accepted on revalidation instead of hash equality; that is a design change with its own live measurement.
- **Three of four prescriptions pay a repair round for nothing.** In production logs before and after this round (11/16, 11/17, 11/18), about 25 of 34 M04 runs are rejected for `herb_N_function_ungrounded`, repaired once, and then accepted with a quality annotation anyway. It predates this round and was not touched; two probe prescriptions took 70 s and 110 s.
- **Enforce mode** (h04 limited page, checker false positives). It can be tried in production with the override (`CDSS_M03_ELEMENT_CLOSURE_V2=enforce`, no rebuild), but is not recommended before those are fixed.
- **Rationale on sparse records.** Fabricated findings and unrecorded negatives pass the claim check there; the new text does not go through the 「未诉」 rewrite.
- **Rationale non-adoption about one third**, mostly the negation sanitizer rewriting the new text (`transaction_sanitized`) and elements outside the name.
- **中医鉴别** varied with the M03 redraw (differentials that share only a category, textbook definitions pasted as the typical manifestation); one class was fixed (coarse parent).
- **Model judgement the judge keeps naming:** names narrower than the analysis (肾虚 not in the name when 病位 says 肾), 外感风邪证 for a sparse febrile record, 胃痞 distinguished from 「痞满」.

