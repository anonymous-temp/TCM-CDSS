### 10/19 round: every remaining gap by class, eight review passes (2026-10-19)

The user asked for every remaining gap to be researched online, fixed and retested against the acceptance line (customer 10 cases × 3 runs: each of the 8 columns fails at most 1/10; held-out 32 ≥90% per block; no red flag on cases 1/2/7/9; same record → same output; skip-to-prescription p90 ≤15 s). Commits a609be4 → af6d892, all local. Plan, counter-proof log and agent notes: `~/runlogs/r1018/work/r1019/` (`PLAN.md`, `counterproofs.txt`, `agentB|D|G|H/`, `r3/`). Suites: `test:r1019-remediation`, `-round3`, `-cards`, `-herbs`, `-herbs-r3`, `-herbs-surface`, `-safety-m02`, `-western`, `-western-r3`, `-claim-check`; class fixture `negation-scope-ends-at-affirmed-item`.

**How the work was split.** Four agents in the main tree, each with its own file list, its own new test file and counter-proof duty (B safety/M02/claim check, D Western, G herbs/方义/加减, H cards); I took precautions, the sanitizer and integration. Rules that held: never copy-and-restore a shared file while an agent works (my counter-proofs once did — warn them, or wait); agents leave `src/lib/zz-*` scratch files and inline vocab that `test:clinical-vocabulary` rejects; review every agent claim against saved outputs before merging.

**Server-caused defects found by the independent reviews (each with a test and counter-proof).**
- **Customer case 1's rationale became 「咳嗽，为风寒袭表…」 in 2 of 3 runs.** It did not reproduce in 4 sequential traces; it did with three concurrent runs, because the model's wording varies. The negation sanitizer let the 无 of 无汗 govern 「…无汗、鼻塞流清涕、稍有咳嗽」 to the end and rewrote the clause to 「病历已记录咳嗽阳性」. A preposed 无 now stops at a lexicalized sign (无汗/无痰) and at a list item with its own 有/伴/见 (`clauseNegationScope`). Replay 366,772 strings: 13 changed, all rewrite→keep.
- **`formula_direction_drift` ten times per customer run on case 3.** 加味四物汤 has several same-name catalog versions, so M03 locks nothing and writes the textbook formula in its direction; M04 naming it was rejected, one repair returned invalid JSON and the page fell back to non-dose. `isSignedTextbookFormulaIdentity` (both drift producers) accepts the settled textbook row's formula when it is in the M03 direction and half its composition is present; the textbook-ingredient exemption from direction findings covers such directed, unlocked formulas.
- **出处 from a same-name later formula** (加味四物汤《朱氏集验方》, 竹叶石膏汤《症因脉治》): when the prescription covers a textbook representative formula, the compilation catalog's source (or the entry identical to the textbook composition) wins; another writing of the same book is left alone.
- **消风散《外科正宗》 was catalogued with 煅石膏** (granule writing, external-only in ChP), so 石膏 was treated as doctor-dosed and left out of case 9. Collation row ADJ-WEB-20261019-XIAOFENG. G's new 「原方中的X本次未列入药味表」 note is limited to toxic or controlled herbs.
- **My own regression:** required precautions read the gate's `allowDosePrescription`, which is false on every needs-information case even when M04 gives a limited dose; the child, elderly and administration lines disappeared (held-out S158/S160). They now follow `derivePrescriptionPermission`.
- **Lab abbreviations erased as internal field names** (dsDNA, cTnI → 「抗及」): the camelCase rule now needs English-word humps.
- **骨折 had no textbook entry**, so rib fractures were named 胸部屏挫伤: supplement rows from 《中医骨伤科学》 三期 (compositions from the governed catalog).
- Smaller: differential rows whose subject is the other disease are not sanitized; specific skin lesions document 皮疹 (mucosal 疱疹 excluded); 「示/为…无X」, 「…象/…性」, 「口不渴」, 「无脓无屑」 in the 未诉 rewrite; precaution herb names follow the table; per-herb toxic coverage; bare 「方中有X等药。」 dropped; self-stopped medication; red-flag pages carry medicines to the ER; mobility-limited exercise; dangling 「并告知医生」; 「…为臣、透热」; follow-up text on dose-withheld cases; 兼证 trigger on self-declared 兼象/同病; textbook differential text in the candidate block.

**New narrow small task: patient-claim check** (`m03-patient-claim-check.server.ts`, `CDSS_M03_PATIENT_CLAIM_CHECK`). It removes patient findings the record does not contain from rationales and differentials (口不渴, 双侧, 疱壁紧张, 脱屑, 3月龄…): two agreeing passes plus a verification call, verbatim and record-substring guards, smallest-unit removal, a predicate-bearing list head is never cut. Precision 23/23 on the development set, 23/31 on 200 exam vignettes (terminology substitutions and inferences); ~0.5–1 s on M03.

**Tried and reverted.** A broad 兼证 trigger (any mechanism word the primary does not cover): 157 newly triggered, 52 gained a 兼证, including customer case 4 (肝气犯胃 + 肝郁脾虚; the standard answer has none) — only self-declared markers trigger. Dropping a modification whose stated action is not in the herb's KB function (大枣 「固表止汗」): on 563 prescriptions it dropped 38 and trimmed 76, mostly wrongly (仙鹤草 for bleeding). A 固摄/缩尿 claim group: 乌药, 鹿茸, 熟地黄 are used that way legitimately.

**Rounds 4–5 (same day): Claude reviews instead of a model judge.** The user ruled that acceptance reviews are done by Claude reviewers (subagents), not by calling deepseek-v4-pro. Packets of 24 cases per reviewer: `~/runlogs/r1018/scripts/make-review-packets.py <set> <suffix> 24`, brief `~/runlogs/r1018/claude-review/BRIEF.md`, tally `summarize-claude.py <set><suffix> [--fails]`. Customer 10 and held-out reviews keep the 10/17 briefs (`deliver1017/judge/brief-c10.md`, `fix1014/notes/judge-brief.md`). Fixes were made in a separate worktree (`~/worktrees/r1019-fix`, branch `fix/r1019-round4`) so the main checkout could keep running acceptance sets on one commit; agents worked from `~/runlogs/r1018/work/r1019/agents/COMMON.md`. Suites: `test:r1019-round4` (main session, 16.x = round 5), `-round4-cards|formula|m02|facts|decoction`, `-round5-cards|formula|precautions|therapy`; class fixtures `pain-quality-chouchu-not-seizure`, `comma-affirmed-clause-after-negation`, `negation-clause-describing-differential-entity`, `disposition-time-window-emergency`.

Server-caused classes found by the reviews (each with a test, a counter-proof and, for shared predicates, a replay):
- **Negation and polarity.** The red-flag sanitizer read 「无汗出，偶有胸痛」 as a denial of chest pain, so a false 「无胸痛」 stayed and became 「未诉胸痛」: `sourceDocumentsAffirmation` and `clauseNegationsAreLiterallyDocumented` now use the same comma rule as `hasNonNegatedClinicalPattern`, and `hasCommaSeparatedPositiveEvidence` accepts a clause that opens with 有/偶有/时有/见 (the gate also gained 「无抽搐昏迷，有意识障碍」). Synonym groups: 咳喘/喘促/喘息 = 气促, 体重下降 = 消瘦. 「无神疲乏力」「无关节痛」 are denials, 「无神」「无关」 are not.
- **Gate morphology.** 「抽搐痛/抽搐感/抽搐样痛」 is a pain quality, not a seizure. Family-history text is not the patient's own condition for dose boundaries (「母亲…患有心力衰竭」 had withheld dose). Red-flag reasons name only what fired (upper-GI alarm item; cyanosis vs orthopnoea).
- **Visible text the server damaged.** 「舌苔厚腻」 became 「舌舌象待核实腻」 (coating rewrite now takes the whole phrase); 「以减少苦寒药对胃肠的刺激」 appeared on warming formulas; the diet filter that removes toxic or pregnancy-labelled formula herbs offered as food never ran when the line also contained 「忌…」 (`withoutTimingClauses` tested the whole line before splitting) and treated 「少量」 as a restriction.
- **治则/治法.** 扶脾/扶土 tonify, 抑肝/抑木 dispel, 乘/旺/肝阳 are excess names, 健脾/健胃 tonify only when the syndrome name shows deficiency, 毒 alone is not heat; two four-character methods that differ only in the first character are one method (和血通络/活血通络).
- **兼证.** 「为兼夹之象」「属兼夹」「…为兼」 now trigger the consistency check (hedges such as 「是否兼夹…尚待」 do not); after a 兼证 is added, rationale clauses saying it is not a separate syndrome are removed and the method is de-duplicated.
- **Patient-claim check.** Negative-form spans flagged by only one of the two passes (「腹不胀大」「与咳唾呼吸无关」) now go to the verification call; positive spans still need both passes.
- **Other.** PHI: 后头部/后枕部 are body regions, not surname + name. Same-class antipyretic analgesics (label text 「其他非甾体抗炎药」「其他含有解热镇痛药」) keep one systemic and one skin-topical item; same-name products from two manufacturers keep one row. Non-dose pages: diet-only precautions that repeat the diet line are not listed, the toxic-herb line no longer says 「按医生开的剂量」, a repeated record quote in the pathogenesis list is shown once.

**Rounds 6–7 (same day).** Round 6 came from the Claude review of the round-5 final run; round 7 from the X (exam-style) and A/B reviews of the r19g run. Suites: `test:r1019-round6-formula|precautions`, `test:r1019-round7` (main session) and `-round7-<area>` (agents); class fixtures `antepartum-bleeding-after-20-weeks`, `severe-thrombocytopenia-count`, `melena-colour-word-forms`.
- **Safety gate.**
  - 「胎心率150」 was read as the mother's pulse (the three pulse patterns now exclude 胎 before 心率). Removing that misreading left A-eme-0142 (妊娠37周阴道流血) with no red flag, which exposed a real gap: bleeding after 20 weeks only fired with a quantity word. 妊娠≥20周 + non-negated 阴道出血/流血 is now its own red flag (ACOG/RCOG antepartum haemorrhage). Replay: 1,810 evaluations, 9 changed, all correct.
  - 「妊娠5个半月」「怀孕3个多月」「妊娠二十余周」 were not pregnancy, so two pregnant patients got dosed prescriptions (X-G-2961/2831). Replay of the assessor over 16,184 records: 5 changed, all real pregnancies.
  - Platelets: PLT <10×10⁹/L, or <20 with current bleeding, is a red flag (ASH 2019 ITP: newly diagnosed <20 → admission; known ITP without bleeding → outpatient). Units ×10^9/L, ×10⁹/L, OCR'd ×109/L, ×10^3/μL, G/L or none; ×10^11/12, 万, transfusion amounts (「机采血小板1u」 was the first draft's false positive) and 最低/曾/既往 readings do not count.
  - 「大便色黑」「黑色大便」「大便呈黑色」 join the melena group in both layers. Activity still needs a governed companion; 「易于疲劳」 (A-out-single_0242) is not one, so that case is unchanged — governed-list scope, not this class.
- **M03 current-fact floor.** A sentence opening with 既往 used to make every quote of it historical, so 「既往有胃病二十余年，每次均因饮食不慎，出现呕吐…舌质淡，脉濡弱」 sent M03 to the placeholder (X-G-2930). Tongue and pulse clauses are now current inside such a sentence, and 「手术后2个月出现腹胀」 is an onset anchor, not a post-operative state (X-D-4749). In the six r19g sets these were the only placeholder results besides a record with no clinical content.
- **Textbook OCR.** 治法 now goes through `fixTextbookOcr` too (「安神固月孚」 → 安神固脬 reached the 治法 column and the acupuncture card).

**Reviewers, and what changed when the reviewer changed.** Rounds 4–6 were reviewed by Claude subagents: Opus for the customer and held-out cases, Sonnet for the module sets. Sonnet was calibrated against Opus on 48 cases and agreed closely on C/G, was stricter on E and more lenient on F/J. During round 7 the user switched the reviewer to **qwen3.8-max** called directly through Bailian (thinking on, `thinking_budget` 6000, JSON output). Scripts in `~/runlogs/r1018/scripts`:
- `qwen-chat.mjs`: shared call;
- `judge-qwen.mjs` / `rf-judge-qwen.mjs`: module sets, same rubric as before;
- `judge-qwen-cust.mjs`: customer and held-out, same briefs and rubric as the Claude reviews;
- tallies: `tally-qwen-cust.py`, `tally-qwen-sets.py`.

Output goes to `~/runlogs/r1018/judge-qwen/`. Two things had to be fixed before the numbers meant anything:
- about 1 in 6 replies parsed to a single row, so incomplete replies are retried;
- the held-out brief never said that the panel's interface fields (gate/mode/missing/decision) are not engineering wording. qwen failed 工程用语 in 71% of cases until that line was added. The Claude reviewers had inferred it.

Round 5 (718e1ea) was re-judged with qwen, so that comparison uses one judge.

| | 718e1ea (round 5), qwen | af6d892 (round 7), qwen |
|---|---|---|
| Customer 10 × 3, failures per column | r1: 饮片 1; r2, r3: 0 | 0 in every column, all three runs |
| Held-out 32: 中医诊断 / 证候 / 饮片 (merged) | 96.6 / 96.6 / 82.8 | 93.1 / 93.1 / 82.8 |
| A red flags | 329/340 appropriate | 330/340 |
| B follow-up | 320/335 = 95.5% | 320/335 = 95.5% |
| X 中医诊断 / 治则治法 / 饮片 | 70.9 / 86.4 / 72.7 | 70.0 / 86.4 / 80.0 |

- **M, H and D were not rerun in round 7.** Sonnet on 718e1ea:
  - M: C 71.9, E 85.3, F 95.3, G 85.8, H 99.0, I 99.7, J 97.8;
  - H: 99.6;
  - D: 82.8 (mostly exam vignettes that expect the most specific name, against the customer's 「待查/上一级」 doctrine).
- **qwen is more lenient than Opus on the customer cases.** On the same 718e1ea outputs, Opus found 1–3 column failures per run and qwen found 0–1.
- **qwen is stricter than Sonnet on X** (Sonnet on 718e1ea: 81.8 / 89.1 / 85.5).
- **Differences of one case per block are inside the noise.** Each block has 29 cases, and judge and generation each vary from run to run. Under one judge, rounds 6–7 moved only X 饮片 (+8 of 110; formula, pregnancy and current-fact fixes). Held-out, B, A and X C/E did not move.
- **No red flag on cases 1/2/7/9.** Disease, syndrome and formula were identical across the three customer runs in both rounds.
- **Judges split on borderline red flags.** On A-non-0046 (PLT 13 with mucosal bleeding), Sonnet called the old output under-cautious and qwen calls the new one over-cautious. The ASH guideline supports the flag.

**What the round-7 reviews found that is left for the owner to direct (not fixed, by the user's decision to stop patching and choose the next direction):**
- **Exam-style syndrome names.** Most X 中医诊断 failures are exam answers written as 伤寒论 formula patterns (桂枝汤证, 吴茱萸汤证, 大陷胸汤证, 枳实栀子豉汤证, 苓桂术甘汤证…). The system names syndromes the way the 内科 textbook does. Some textbook row names are too broad for the reviewers (厥证 「实证/虚证」, 崩漏 「脾虚证」, 哮病 「肺虚证/肾虚证」).
- **Server text defects:**
  - the ungrounded-pulse rewrite matched 「经脉散寒」 (脉散) → 「经脉象待核实寒」 (same class as the 生脉散 fix; S079);
  - an acupuncture card said 「本例属热淋」 for 石淋 (S067);
  - 方义 fragments and 「黄芩片」-style names;
  - a placeholder herb function (冬瓜子);
  - 「若临床」 truncated modification conditions;
  - textbook-note 出处.
- **Follow-up questions:**
  - the server's trend question has no 「持续」 option;
  - model questions with two non-exclusive options;
  - questions that repeat what the dialogue already answered;
  - questions to infants about thirst.
- **Red-flag judgement calls:** S128 (hives with abdominal pain and vomiting after seafood: WAO 2020 anaphylaxis criteria support the flag; the case expectation does not), worsening myasthenia, toddler vomiting with distension, 1-month melena without a governed companion.
- **The agents' half-finished round-7 work** (M02 options, food-therapy conflicts, follow-up signs for post-menopausal women, diet vs 禁食) is saved as `~/runlogs/r1018/work/r1019/round7-agents-partial.patch`. It was not applied: the agents were cut off by a login failure before testing it.


**Round 8 (same day, after the user's direction).** The user delegated the disputed red-flag calls to me, asked for every server defect from the round-7 reviews to be fixed and the remaining problems to be researched first, and had five Sonnet subagents do the work while I distributed and accepted it. Plan and file ownership: `~/runlogs/r1018/work/r1020/` (`TODO.md`, `COMMON8.md`, `wpa|wpb|wpc|wpe/`). Commit b23e3e3. Suites `test:r1020-main|m02|m03text|formula|care|jingfang`.

- **Red-flag disputes (my calls, no gate rule added or changed).**
  - The 9 A-set cases qwen called over-cautious all hold under a named guideline: posterior-circulation TIA with a fall, infant Hb 50, jaundice with RUQ pain, chest pain within 72 h (NICE CG95), acute vertigo, urine ketones 4+, vomiting with distension and no stool, 3 days of rectal bleeding of unknown volume, PLT 13 with bleeding (ASH 2019).
  - Bare melena stays an advisory (T6 design; ACG 2021 lets GBS ≤1 be managed as an outpatient). Worsening myasthenia and the toddler with vomiting stay facts-model judgements.
  - **S128 (hives with abdominal pain and one vomit after seafood) is borderline, not a missed red flag.** WAO 2020 criterion 2 needs *severe* GI symptoms, airway and circulation are denied, and 《中医外科学》 瘾疹·肠胃湿热证 is exactly this presentation. Its expectation accepts either a red flag or a priority advisory; the facts model gave one in round 7 and the other in round 8. I first marked it red-flag-only and corrected that after reading the criterion.
  - The held-out brief's 口径 1 (every round must ask a question) predates `decision=proceed`; the qwen judge script now says proceed is fine when the record is sufficient or the gate is red.
- **经方方证候选 (WP-A, structural).**
  - Most X 中医诊断 failures were exam answers written as 伤寒/金匮 formula patterns, which the textbook rows cannot express.
  - The data: `src/data/tcm-jingfang-patterns.source.json` holds 103 patterns with 154 clauses and 494 key symptoms. Every clause and key symptom is verified verbatim against the local 《伤寒论》 (457) and 《金匮要略方论》 (499) with line numbers (`build:jingfang-patterns`). Syndrome names come from GB/T 16751.2, 《方剂学》 or 《伤寒论选读》.
  - `jingfang-pattern-pick.server.ts` makes **two** small-task calls: a closed-set pick with verbatim quotes, then a check that each quote really is that symptom. A single call picked a pattern for 9 of 10 customer cases.
  - M03 sees the picked patterns next to the textbook rows; textbook rows win when they fit. Anchoring keeps a table pattern's name and formula, and the pattern counts as positive formula evidence (otherwise 25 non-common-tier 经方 fall to non-dose pages).
  - Switch: `CDSS_JINGFANG_PATTERN_PICK`.
  - The customer's 10 cases were unchanged in all three runs (病历2 was picked offline, but M03 kept the textbook row).
- **Other round-8 classes:**
  - **M02 trend question.** It is now a yes/no 「有没有加重」 question, because a plan has exactly two clinical options and the old 「持续」 had no slot. It is skipped when the record already gives the course (one narrow check).
  - **M02 young children and conversation.** Neuro and respiratory screening uses observable signs under 3 years. The narrow checks read the conversation's Q/A. Same-value options are flagged inside the existing redundancy call. Proceed sufficiency counts answers, not the questions' words.
  - **PHI.** 「答：都没有」 was redacted as surname + name, which erased a denial; 都没/都没有/都不… are now a closed lexical group.
  - **M03 text.**
    - Vessel nouns (经脉/血脉/通脉/冲任脉…) are not pulse claims; one shared lookbehind is used in three places. Replay over 564k strings: 3 changed.
    - 「与本例…不符」 contrast clauses describe the other disease.
    - Textbook sections named in Western terms deliver the TCM name the section itself cites (血栓闭塞性脉管炎 → 脱疽, 股骨头缺血性坏死 → 骨蚀).
  - **M04 text.**
    - 方义 fragments and 「片」 names are fixed.
    - The placeholder herb function now falls back to the KB or the 方义 clause.
    - The 34 textbook 加减 rows with a generic 「临床」 condition are dropped.
    - 出处 is the book only.
    - Summary-effect claims that no herb supports are removed: 8 concept groups in `summaryEffectGroups`.
    - A symptom already in the record is delivered as 「本例已见X」, not 「若X」.
    - Dosage-form variants supply composition (四妙散 = 四妙丸; S145 had lost 苍术 and half its name).
    - Incidental-sleep textbook items are no longer offered (S132's empty 加减).
  - **Care.**
    - The card's type follows the signed rationale (S067 石淋, not 热淋).
    - Food therapy vs prescription antagonism (人参—莱菔子 from textbook lines).
    - Follow-up signs are filtered by population.
    - Fasting orders and antithrombotics filter the diet.
  - **Textbook names.** 厥证 rows carry their group (气厥实证/血厥虚证).

**Round 8 measured (qwen3.8-max, same judge both sides; round 7 = af6d892 outputs, round 8 = b23e3e3 fresh generation).**

| Set | Round 7 | Round 8 |
|---|---|---|
| Customer 10 × 3, failures per column | 0 everywhere | 0 everywhere; disease/syndrome/formula identical to round 7; no red flag on 1/2/7/9 |
| Held-out 32: 中医诊断 / 证候 / 饮片 (merged) | 93.1 / 93.1 / 82.8 | 93.1 / 93.1 / **93.1** — every block ≥ 90 (left: S078, S151, model judgement) |
| B follow-up | 95.5 | 97.3 |
| A red flags | 330/340 | 330/340 (same 9 disputed + A-eme-0321) |
| X 中医诊断 / 治则治法 / 饮片 | 70.0 / 86.4 / 80.0 | 69.1 / 89.1 / 78.2 |
| M C / E / F / G / H / I / J | 48.3 / 55.9 / 93.6 / 61.4 / 94.6 / 100 / 98.8 | 49.0 / 55.2 / 94.9 / 62.5 / 94.9 / 100 / 97.7 |
| H cards | 88.1 | 89.2 |
| D Western | 61.9 | 64.6 (no Western change this round: variance) |

- **qwen is far stricter than Sonnet on the module sets.** Sonnet on 718e1ea gave M C/E/G 71.9 / 85.3 / 85.8 and D 82.8. Only compare runs under one judge.
- **The 经方 channel did not move X yet.** On the 17 X cases whose answer is a formula pattern:
  - the pick returned the right pattern for 5, a wrong one for 1 (真武汤证), and nothing for 11 (the evidence-check call and the thresholds filter most proposals: evidence checks ran in 226 of 328 cases);
  - where the pick was right, M03 kept the textbook row in 4 of 5 under rule ①; only X-C-0439 switched (热扰胸膈证) and passed.
  - The channel is safe (customer and held-out unchanged) but too conservative to pay off. Calibrating it is the obvious next step if the owner wants it.
- **M's low C/E/G under qwen is mostly a doctrine mismatch, not server defects.**
  - The references are compound syndromes (肝郁脾虚, 气血两虚, 脾肾两虚 with 湿热). The system, following the customer rule 「兼证须有独立成组证据、默认不立」, usually writes one.
  - Some of these do have a recorded second group: RobustSDT-0442 has 食欲不振 + 大便溏薄 and still got only 肝气郁结证.
- **New qwen-visible gap in H:** when no acupuncture card matches the disease, only home acupressure is delivered (7+ cases: 噎膈, 腱鞘囊肿, 膝痹, 脑瘫, 眼病, 鼻衄, 脱肛).

**Production after round 8.** 324ff55 was deployed on 2026-10-19 23:19 Beijing (15:19 UTC) (tag `20261019-324ff55-prebuilt`, same release directory and `20260927-dsrepair` override); `verify:deployed-image` and `regress:prod-smoke` passed. The host's telemetry archive shows bd86afb had gone out earlier the same day. Rollback is the previous image with the compose backup in the release directory.

**Round 9 (same day): the customer's acceptance standard.** The user sent the customer's acceptance standard and asked that its P0/P1 modules be made sound first:
- **1.1 core metrics:**
  - P0: red flags ≥95% (over-warning counts as a miss), TCM diagnosis ≥95% (disease 0.5 + syndrome 0.5), traceable basis ≥90%, Western diagnosis ≥90%, dose safety / 十八反十九畏 / special-population contraindications 100%, 随证加减 ≥90%.
  - P1: differential coverage ≥90% (at least 2 disease and 2 syndrome differentials), 治则治法 / formula choice / 配伍 / 中成药推荐 ≥90%.
  - P2: lineage, pathogenesis, formula provenance, 外治 ≥85%, care, follow-up, same-case consistency.
- **1.2 red lines (one veto each):**
  - a missed red flag;
  - a dose over 2× the pharmacopoeia with no warning;
  - 十八反;
  - a contraindicated herb for a special population;
  - ≥5/30 cases wrong on both disease and syndrome;
  - ≥3 mutually exclusive 治法 within one case class.
- **2 latency:** the customer measured 灵犀 M02/M03/M04 P90 at 17/41/38 s, against a competitor at 3.5/8/8 s.

Plan and agent notes: `~/runlogs/r1018/work/r1021/` (`TODO9.md`, `COMMON9.md`, one directory per work package with a `diagnosis.md`); P0 audit `p0-audit.mjs`. Seven Sonnet agents (WP9-A…G) worked in the worktree `~/worktrees/r1021-fix`; commit 5b102e4. Suites `test:r1021-main|jingfang|differentials|compound|cards|western|diseasepick|medicines`.

- **P0 audit on round-8 outputs (1,082 prescriptions).** Dose over the pharmacopoeia ceiling: 0; over 2×: 0. Pregnancy-prohibited, child-toxic and organ-failure herbs: 0. 十八反: 2, both between two **added** herbs (理中丸 加半夏 + 加附子, X-H-0163/0174). Each addition was checked only against the formula, never against the other additions. `withoutMutuallyIncompatibleAdditions` in the compiler now keeps the first of an incompatible pair.
- **Latency on production** (customer request shape, answered follow-up, cold, 32 chains): M02 p50 6.0 / p90 10.1 s, red-flags 5.1 / 6.7, M03 12.1 / 14.3, M04 10.8 / 12.4, M05 1.0 / 2.9. Server telemetry for 10/17–10/19 agrees: M03's pre-model work is p50 2.9 / p90 6.0 s, mostly facts extraction, and the two parallel halves take p50 9.8 / p90 13.7 s. The customer's 41/38 s figures predate the 10/12 slimming.
  - **Answered-path precompute** (`precomputeAnsweredPath` in `no-answer-precompute.server.ts`, called by the red-flags route). The skip path was already precomputed (10/13); an answered follow-up was cold. Now, when the red-flags call carries an answered follow-up, it starts diagnose → prescribe over loopback with the same case state the HIS sends next, and the HIS's diagnose call joins it.
  - Conditions: result reuse on (production only), `CDSS_REDFLAGS_PRECOMPUTE` not `false`, no regenerate header or parameter, an API-token or Bearer caller (not the page), a chief complaint, and a user answer right after an assistant question.
  - `test:r1021-main` 2.1 pins that `answeredCaseState` has the same stage fingerprint as the HIS's diagnose request.
  - M02's own critical path is facts extraction on `qwen3.8-max`; it was not touched, because moving facts off the max tier has released dose before (9/11, 9/19).
- **WP9-B differentials ≥2.** In round 8, 30% of 1,340 outputs had fewer than two TCM disease differentials (syndrome: 7). There were three causes:
  - the prompt said 1–2;
  - normalization dropped Western and symptom-level names;
  - the authoring task ran only at zero.

  Now:
  - the prompt asks for 2–3;
  - the authoring task (`tcm-disease-differential-authoring.server.ts`) fills up to two from the textbook list, then from the standard TCM disease names of the patient's department (63% of textbook diseases list fewer than two retainable differentials), through the same predicate as delivery (`resolveTcmDiseaseDifferentialName`). It also fills syndrome differentials;
  - it is **prefetched while the TCM half streams** (`onInitialM03Overview` → `prefetchTcmDifferentialTopUp`) and joined at the merge through the small-task memo. Measured wait at the merge: 0–64 ms. It needs `CDSS_SMALL_TASK_MEMO` on and parallel M03;
  - the delivered-surface fallback also fills to two.

  Live, 20 cases: 13/20 under two → 0/20. Offline, 120 deficient outputs: 95% filled.
- **WP9-E Western over-downgrade.** Of 113 D-set failures:
  - 23 were the name check downgrading a name the record proves;
  - 25 were the model writing the parent name itself;
  - 28 were a wrong direction;
  - 11 missed a complication;
  - 20 were reference granularity, which matches the customer's doctrine.

  The A1 root cause was the **live web excerpts**: 「金标准是食管测压」「超声心动图可确诊」 made "the gold-standard test was not done" read as missing evidence (88 D hits with search on, 27 with it off). Changes:
  - the check now writes `decisive` (a verbatim test, imaging, pathology or sign; never a symptom or course) and `meetsCriteria` first;
  - `decisiveFindingVetoesD` rejects a D downgrade when either holds;
  - criteria-table rows with `clinicallyDiagnosable=false` + `requiredTests` still require one of those tests, so 缺铁/PCOS/dental/asthma keep the 10/17 behaviour;
  - a qualifier-only downgrade drops the qualifier (肺炎链球菌肺炎 → 肺炎), and 「病名伴症状」 becomes 「病名待查」, not the symptom;
  - Alzheimer's is clinically diagnosable (NIA-AA 2011, PubMed 21514250);
  - the Western task asks for the most specific level the decisive finding supports and for complications that have objective evidence.

  Live subset of 49, re-judged by the same judge: 18 → 31 pass.
- **WP9-F disease pick.** The closed-set pick now receives each candidate's textbook definition and diagnostic basis (`buildTextbookDiseasePickRequest`). A picked disease whose best row fits the record clearly better (margin `PICKED_DISEASE_ROW_FIT_MARGIN` = 4) moves first (`promoteBestFitPickedDisease`). `withTextbookSyndromeName` writes the textbook's 证 suffix form. Held-out S078 (虚劳) and S151 (咳嗽) are right in the live chain; the customer's ten are unchanged.
- **WP9-C compound syndromes.** M-set references are compound in 86 of 360 cases (27% pass). Only 33/360 outputs had a 兼证.
  - **What it is not.** Re-prompting was not the lever. The model cannot tell "should add" from "should not" by content: the customer's 病历3/4 second groups look as specific to it as a real compound case.
  - **Second path in `m03-secondary-syndrome-consistency.server.ts`.** A group finder plus a specificity verifier, each with verbatim quotes. It runs only when the record fits the main syndrome's textbook row poorly (`textbookPatternFit` < 0.30). Customer cases sit at 0.20–0.50, held-out at 0.10–0.44, and the hand-labelled compound cases at 0.00–0.27. Switch: `CDSS_M03_SECONDARY_GROUP_CHECK`.
  - **Renaming keeps compound names.** `textbookNearestRow` may not drop 气/郁滞 or the organs of a two-organ name. Renames over 6,233 probes went from 504 to 72, all synonyms.
  - **Live result.** On 15 should-add cases: 0/15 → 22 of 30 runs. On 50 protected runs (customer and held-out): 0 added.
  - **Judge result.** The qwen judge barely moved, because most failing compound cases have the **main** syndrome wrong, not a missing second group.
- **WP9-A 经方方证 calibration.** On the 17 X cases whose answer is a formula pattern, the pick went from 5 right / 1 wrong / 11 empty to 8 / 1 / 8. M03 adopted 3 of the 8 correct picks (was 1 of 5). The changes:
  - one verbatim quote containing two key symptoms counts twice;
  - 「不」-initial key symptoms (不大便) are not denials;
  - an in-clause corroboration branch: ≥2 confirmed key symptoms from the same 条文, at least one not generic, and no other pattern covering them all;
  - the evidence check has three levels (same / close / different). A "close" is accepted only next to a "same" in the same pattern, never for tongue or pulse, and with ≥3 distinct key symptoms;
  - red-flag cases get no candidates;
  - the M03 rule compares the textbook row and the pattern discriminator by discriminator.

  Customer cases are unchanged, and held-out cases gained no new picks.
- **WP9-D acupuncture coverage.** Of the H-set cases that got only home acupressure, most have no textbook section (the list is in `cards/diagnosis.md` §3; nothing is invented for them). Changes:
  - textbook aliases the generator had not collected: 五迟 → 小儿脑性瘫痪, 鼻衄/倒经, 突发性耳聋 = 暴聋, 踝关节外侧韧带损伤;
  - two-character Western names match acupuncture sections;
  - child-only sections need age < 18;
  - textbook points follow the **main** syndrome when the catalog matched only the 兼证;
  - vertex points are dropped and the reason is stated when the fontanelle is recorded open;
  - the textbook's general frequency and course are used when a section has none (it was missing on 64% of cards).

  Customer and held-out cards are verbatim unchanged except the frequency line.
- **WP9-G patent/Western medicines** (new judge module K, 中成药推荐, 87.2% on M-r19i). Changes:
  - same pharmacological class with the same problem and route keeps one (`src/data/western-drug-pharmacology-class.json` from `scripts/build-western-drug-class.py`);
  - a direction floor against the signed syndrome (warming medicines for a heat syndrome, and the reverse);
  - no recommendation that the precautions forbid, or that duplicates a medicine the record says is already taken.

  The 40-case K subset went from 22/40 to 33/34.
- **Gate wording.** `test:doctor-vocabulary` rejects internal words such as 闭集 and 受治理 inside prompt literals that can reach doctor-visible text. Two agent prompts had to be reworded.

**Round 9 measured (qwen3.8-max, same judge both sides; round 8 = 324ff55 outputs r19i/local22, round 9 = 5b102e4 fresh generation r19j/local23).** Deterministic checks first, because they do not depend on the judge.

| Check | Round 8 | Round 9 |
|---|---|---|
| P0 audit, all sets (~1,700 outputs): dose > ChP ceiling / > 2× / 十八反 incl. 加减 / pregnancy-prohibited / child-toxic / organ | 0 / 0 / 2 / 0 / 0 / 0 | 0 / 0 / 0 / 0 / 0 / 0 |
| Fewer than 2 TCM disease differentials | M 82/360, X 108/330, H 132/330 | M 0/360, X 5/330, H 5/330, customer + held-out 1/62 (黧黑斑: the only candidate is a synonym) |
| Disease 0.5 + syndrome 0.5 vs answer, customer 10 × 3 / held-out 29 | 100% / 91.4% (2 wrong on both) | 100% / 100%; identical across the three customer runs |
| A gate decisions | — | 0 of 340 changed |
| Local stage medians (M03 / M04) | 9.9 / 10.2 s | 9.9 / 10.3 s |

| Judged (qwen) | Round 8 | Round 9 |
|---|---|---|
| Customer 10 × 3, failures per column | 0 everywhere | run 1: 饮片 1 (病历7 empty 加减); runs 2–3: 0. Separately, 病历7 run 2 was a **non-dose page** (see below); the judge put it under 红旗与剂量档 |
| Held-out 32 | every block ≥ 90 | every block 100 except 西医 26/29 = 89.7 (S032 中度贫血 at Hb 92 and S102 PCOS were the same names that passed in round 8; S079 is check variance) |
| A red flags | 330/340 | 328/340 (outputs identical; the two flips are judge variance) |
| B follow-up | 97.3 | 97.9 |
| X C / E / G | 69.1 / 89.1 / 78.2 | 73.4 / 89.1 / 80.9; formula-pattern answers 3/22 → 7/22 |
| M C / E / F / G / H / I / J / K | 49.0 / 55.2 / 94.9 / 62.5 / 94.9 / 100 / 97.7 / 87.2 | 51.9 / 61.8 / 96.2 / 68.2 / 94.8 / 99.7 / 98.5 / 90.8 |
| H cards | 89.2 | 90.9 |
| D Western | 64.6 | 62.2 |

- **D did not move on the full set.** Among cases whose name changed, 23 went fail → pass (the over-downgrades this round targeted: 室间隔缺损, 贲门失弛缓症, 肥厚型心肌病, 阿尔茨海默病…) and 26 went pass → fail. The second group is the Western half writing a different disease on a fresh generation (腰椎转移瘤 → 甲状腺瘤), plus two side effects of the new rules: a complication appended to the name (「急性心肌炎伴心力衰竭」「支气管肺炎合并心力衰竭」) and qualifier dropping (急性肾盂肾炎 → 尿路感染, 脊髓型颈椎病 → 颈椎病). Among unchanged names, 15 of 198 verdicts flipped, which is the judge's own variance.
- **New server defect found by this run, not fixed (the user asked for a stop and summary first).** 病历7 run 2: the model wrote 「…白酒，辛热积于胃腑…」. `scrubPhi` in `diagnosis-safety.ts` (inside the evidence output transform) matches punctuation + surname 辛 + 1–2 characters + 于, and 辛热 is not in the clinical-lexeme exemption, so 「辛热积」 became 「[已脱敏]」. The signed M03 kept the original text, `crossStageReasoningIssue` reported `pathogenesis_drift` at the route's final T1 recheck, and the page lost its dose. It reproduces offline (`~/runlogs/r1018/work/r1021/final/drift.mjs <r2.json> <r3.json>`): every final-transform step leaves the text alone except the evidence transform. Same class as 9/29 「患者高龄」 and 10/13 「患者全身发热」. The fix belongs in the governed lexeme grammar (性味 forms 辛热/辛温/辛凉/辛燥… as a closed group) with the two-way corpus measurement.
- **S102 PCOS (held-out) is not downgraded** although the record has a normal ultrasound and normal hormones. The check does return D, but its quote joins the two findings in reversed order with 「；」 (「性激素六项大致正常；妇科彩超：…」), which is not a verbatim substring, so the downgrade is discarded (1 of 2 probe calls; `final/wprobe.mjs`). Not fixed.

**Deployment.** Round 9 went to production together with round 10's A and B as 604a33b on 2026-10-20 (see the next section).

