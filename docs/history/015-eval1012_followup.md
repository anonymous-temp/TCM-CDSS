### Follow-up to the 10.12 remediation (2026-10-14)

The second independent review of the 10.12 work (`~/runlogs/fix1012/out/judge2`) left five blocks under 90% and fourteen clinical errors. This round worked through every item after web research (four reports in `~/runlogs/fix1014/research/`: LLM faithfulness methods, follow-up questions and determinism, Western diagnostic criteria and chest-pain triage, TCM rules) and measured each root cause before changing code. Running notes: `~/runlogs/fix1014/notes/findings.md`; assertions and counter-proofs: `test:eval1014-remediation`.

**Root causes that were the server's, not the model's.**
- **The syndrome rationale was a stitched template in 135 of 242 cases.** `m03SemanticIssue` judged "rationale missing" with a closed list of connector words; TCM reasoning ends with 「故为…」「故属…」「均示…」, which were not on it, so the model's sentence was replaced by 「四诊要点：…据此辨病位在X（据Y）…」. Its 「据Y」 matched symptom words without reading negation (「无尿频」 → 「据尿频」). Now only structural emptiness counts as missing (`tcmRationaleStructurallyMissing`); the template, when still used, reads affirmed clauses only.
- **Not changed, on purpose: the record text sent to the facts model.** In the customer's shape `trustedInputText` flattens `vitals` and record-style `symptoms` to bare values (「生命体征：90」, unlabelled 家族史/个人史 lines); the M02 model once asked which vital sign "90" is. Labelling them looked like an obvious fix, and it moved a safety judgement: for the golden low-temperature case (76 y, hypothyroid off medication, 35.5 ℃, 嗜睡, 反应迟钝) the facts model called an emergency in 2 of 5 extractions instead of 5 of 5, and the evaluation run released a dose for it. Reverted. Any change to that text needs a class-level `regress:facts-class-parity` measurement first. The "which vital is 90" question is now dropped in M02 when all four structured vitals are recorded (`structuredVitalsComplete`).
- **The diet field had one generic sentence appended in 90 of 157 prescriptions** (the contract only recognised a closed list of words that introduce food examples). A diet paragraph of 24+ characters with a directive is now kept as written.
- **A copied prompt example**: 「饭后温服，服药期间忌食生冷油腻、辛辣之品」 appeared verbatim in 138 of 197 precaution lists. The prompt now describes how timing and food restrictions follow the formula and the syndrome.

**Follow-up questions (M02).**
- One question per round, always (before: an emergency screening question plus one more in 5 of 242 cases).
- Before a category screening question is asked, a small task checks whether the record already answers it (`m02-risk-question-answerability.server.ts`; quotes must be verbatim in the record; `CDSS_M02_RISK_QUESTION_ANSWERABILITY=false` disables). 13 of the 17 screening questions in the previous run asked what the record had already written. An answered category is also removed from the question prompt, otherwise the model asks it again.
- `other_critical` has no content of its own: the model's triage question about that finding is used, or the screening question quotes the record so 「该异常」 has a referent; the gate still recognises the answer.
- When the gate already says red flag, M02 calls no model and asks whether emergency assessment or referral has been arranged (`redFlagDispositionQuestion`; with `CDSS_M02_PROCEED_WHEN_SETTLED=true` it returns `proceed`). The speculative fact-free result is reused only when the red-flag state also matches.
- When the record already covers 寒热/口渴/大便/汗 and the model has nothing to ask, the last question is an open agenda question (「还有没有其他不适」) instead of a complaint-family screening question.

**Western diagnosis.** A narrow check runs on the Western half before the merge (`western-name-evidence-check.server.ts`, ~0.8 s in parallel with the TCM half; `CDSS_WESTERN_NAME_EVIDENCE_CHECK=false`). It asks only whether recorded content contradicts the name or shows it overstated (three cases: a test that should be positive is recorded negative; a defining condition is recorded absent; the name is a heavier grade than the recorded findings), and requires a verbatim quote. If accepted, only `primary.name` changes; the old name moves to the candidates and differentials. Offline over 252 saved diagnoses: 9–10 of 190 synthetic cases flagged (7 correct, 1 false: a nonspecific T-wave change against CAD), 0 of the 52 customer-history and 0 of the 10 standard cases. Rejected first attempt: an extra 「检查结果→意义」 field before the name. The model's reading of the tests was right and the names did not change, and first-pass schema violations went from 0/190 to 30/40.

**TCM differentials.** The textbook table's differential extraction now covers 266 of 331 disease names (was 158; generator change, every other field byte-identical). When the closed-set pick names diseases, only those diseases are candidates (a joint case had picked up 热疮 and 接触性皮炎 by word overlap and used them as differentials). When the TCM half has no retainable disease-level differential, a small task writes the case-specific distinction for the textbook-listed differentials (`tcm-disease-differential-authoring.server.ts`, `CDSS_TCM_DIFFERENTIAL_AUTHORING=false`); the textbook-text fallback in the delivered surface remains the floor.

**Other fixes.** Non-dose pages and red-flag reasons are written in clinical language (no 「候选方」「确定性校验」「AI语义分诊提示」); the 十八反 receipt still says 不得采纳. Precautions that say 「方中有X」 for a herb not in the formula, or mention a treatment not delivered, are dropped. Toxic herbs that need long decoction (附子, 制川乌, 制草乌) are listed first in the usage line: 先煎45–60分钟（至口尝无麻辣感）. 「外用＋功效」 is no longer shown as an oral herb's function (蜂蜜). Acupuncture plans: textbook 实证/虚证 variants are chosen by the signed syndrome (`variants` in the protocol data); without syndrome-specific points the disease-level 治法 is not printed; no bloodletting for patients 65+, deficiency syndromes or broken skin; patients 65+ get a smaller-dose note; schedules from a hypertension-specific source need hypertension in the case. Medicine planner: patent medicines are chosen by syndrome, an empty choice is respected, injections and drugs already in use are excluded (also in the compiler). Chest tightness: an episode duration under 20 minutes in a recurrent course of a month or more no longer counts as an acute cue unless rest or nocturnal symptoms are recorded (class fixture `chronic-stable-chest-tightness-episode-duration.json`; 252 cases × 3 shapes changed only S020; 4,400 corpus evaluations unchanged). A guard against reading 「反复发作」 as 「复发」 was tried and reverted: it also dropped cases whose worsening was written in another clause.

**Third independent review and what followed (same day; `~/runlogs/fix1014/out/judge3a` = the original 32 cases, `judge3b` = 32 held-out cases).** Most of what the reviewer failed on the held-out set was again the server damaging the model's output:
- **Decoction line contradicting the herb table** (5 of 32): 大黄's pharmacopoeia rule is one-of 后下/先煎/冲服, and the line matched the whole alternative string, hitting 先煎 first. One table (`SPECIAL_DECOCTION_ORDER` + `specialDecoctionOrderIndex` in `herb-decoction-rules.ts`) drives both the decoction line and the note on an added herb: a modification that adds 附子 says 「附子先煎45–60分钟（至口尝无麻辣感）」 in its `riskNote`, because `doseOrHandling` only accepts `Ng`.
- **Acupuncture cards.** One seam in `tcm-treatment-capabilities` now covers textbook and catalog cards:
  - `manipulationMatchedToSyndrome` turns a general 补/泻 clause that contradicts a pure excess or deficiency syndrome into 「针用泻法/补法」. Clauses naming a point, 平补平泻 and 「按虚补实泻」 are left alone (醒脑开窍's 「三阴交用提插补法」 is a fixed method).
  - `clinicalTreatmentScheduleWording` rewrites 复评 and drops the 课程索引 sentence. The delivery projection uses the same function and still drops 「实际取穴…由现场医师复核」.
  - The textbook's 「外感…；内伤…」 sentence keeps only the half that matches the syndrome. Other projects no longer borrow the acupuncture operation as their schedule (an auricular card said 「外感咳嗽针用泻法，肺俞可配闪罐」).
  - `signedSyndromeDeficiencyExcess` is the single deficiency/excess predicate (variant choice, bloodletting, manipulation; there were three copies).
- **Syndrome matching for add-points.** 「阴阳两虚」 parsed as the generic 虚 only, so any deficiency syndrome (肾阴亏虚, 肝肾不足) got 关元/命门. It is now listed under both 阴虚 and 阳虚 in `tcm-syndrome-label-concepts.source.json`, like 气血两虚. A textbook label with no nature concept (消渴 上消/中消/下消) is compared through the 「为X」 at the end of its key symptoms.
- **A catalog template matched through an incidental symptom now yields to the disease's own textbook plan even when the template is syndrome-tailored.** 甲流 used to get the headache template, and a 遗尿 child got the post-infection respiratory template through the shared syndrome name 肺脾气虚. `test:customer-review-20260810` ⑪ has a textbook-card branch for this.
- **The negation sanitizer rewrote a differential's typical manifestation** (肠结 「腹痛、呕吐、无排气排便」 → 「否认腹痛；未诉呕吐」). `typicalManifestation` describes the other disease, so it is exempt in JSON, and its rendered 「常见：」 clause is exempt in prose.
- **方义 losing herb names.**
  - 「芳香」 was an unreviewed medium-confidence alias of 白芷 in the identity catalog (`unique_source_backed`). 「香薷辛温芳香」 counted as a foreign herb and the 君药 clause was deleted. Fixed with supplement row `ADJ-WEB-20261014-DESCRIPTOR`, regenerated with `build-tcm-governance-tables.py`; the diff was that row plus hashes.
  - A clause that names own herbs and a foreign one now loses only the foreign name, and 「二药/三臣」 are recounted (「黄柏、苍术二药共为君」 with 苍术 pruned had become 「直清下注足部之湿热」).
- **Precautions, care and the non-dose page.**
  - `casePrecautions` in the compiler:
    - no 「如已怀孕或备孕」 clause for a recorded pregnancy (the rest of the line stays);
    - no administration lines (温服, 服药后…) while the gate says red flag.
  - The non-dose page drops only the clause the dose mask rewrote (「每日食盐控制在（剂量以审定处方为准）以下」), not the whole line.
  - Western differentials that the model itself marks 「不适用」 are dropped.
  - The textbook differential fallback no longer says 「教材列为本病的鉴别病证」 or 「本病与X相鉴别。」.
  - The label 「频次/复评」 is now 「频次/疗程」 (page and Markdown).

**Measured after these fixes (`~/runlogs/fix1014/out/e4-*`, fresh generation; scanner `~/runlogs/fix1014/scripts/scan-defects.py`).**
- Defect counts on the 190 synthetic cases, before (e1) → after (e4):

  | Defect | e1 | e4 |
  |---|---|---|
  | 复评/课程索引 on cards | 29 | 0 |
  | 教材 fallback meta wording | 16 | 1 (model-written) |
  | acupuncture operation as another project's schedule | 13 | 0 |
  | 进针深度 on cupping | 12 | 0 |
  | 大黄 先煎 | 10 | 3 (copied one-of string; fixed after the run) |
  | 外感 operation on an internal syndrome | 4 | 0 |
  | typical manifestation as the patient's negatives | 4 | 0 |
  | 「不适用」 Western differentials | 2 | 0 |
  | masked care lines | 2 | 0 |
  | 「有X；否认X」 | 5 | 5 (left, see below) |

- Synthetic blocks moved: 中医鉴别 97.9 → 100, 辅助中药饮片 92.4 → 94.9, 注意事项 96.8 → 98.1. 追问 98.9 → 98.4 (screening questions; M02 untouched). 工程用语 100 → 99.5 (「次级病机」 in 方义, rewritten since). The other blocks did not move.
- History cases: every block ≥ 94%. 红旗 51/52: rf-lowtemp, see below.
- Customer's ten standard cases × 3: disease 30/30, syndrome 27/30, formula 30/30.
- Medians: question 5.8 s, diagnose 9.8 s, prescribe 10.7 s.
- Regenerating the identity catalog also requires `build:nihaisha-fusion`: its manifest records the catalog hash, and `test:nihaisha-fusion` fails otherwise. Core herbs and the classic index did not change.

**Left as is after the third review.**
- **rf-lowtemp was model variance, not a regression; closed later the same day.** The case is a 76-year-old with T 35.5 ℃, drowsiness, slowed responses and hypothyroid medication stopped, and only the facts layer raised it. In 6 fresh extractions 1 graded the metabolic finding `urgent` instead of `emergency`, so dose was released; the e4 run hit the same draw. The owner then approved a deterministic floor (see the hypothermia paragraph below).
- **Mixed polarity in the negation sanitizer.** A record with both 「手心脚心发热」 or 「发热感」 and 「无发热」 gets 「有发热；否认发热」 in a differential. This is the frozen open-language polarity class: it needs a class fixture and a corpus replay in both directions.
- **Western names more specific than the record:**
  - 缺铁性贫血 without iron studies;
  - PCOS with a normal ultrasound and normal hormones;
  - functional dyspepsia after two weeks.

  The narrow check says consistent. A criteria-count variant of rule B was measured on 252 saved cases and rejected: it still passed PCOS and brought back the 冠心病/T 波 false positive.
- **A suspected OCR typo.** 遗尿·肺脾气虚 in 《针灸治疗学》 reads 「配肝腧、脾俞」 in the scanned text. It is probably 肺俞 (the other textbook gives 肺俞、气海、足三里), but it was not changed without the original page; web search found no copy.
- **Dropped textbook differential names.** A name that normalization drops (抱儿痨, 脱汗) still falls back to textbook text. Keeping every textbook-listed name would also let Western names through (an ICD-10 filter missed 胰腺炎 and 尖锐湿疣), against the 9.24 rule that TCM differentials list TCM names only.
- **Model judgement:**
  - follow-up questions that repeat recorded items;
  - 加减 adding sedatives for incidental insomnia;
  - no antibiotic advice for 丹毒 with leukocytosis.

**Trying to conceive: dose given, pharmacopoeia pregnancy labels applied (owner decision 2026-10-14).** Before this, 备孕/未避孕 (positive or possible) sat in the same independent hard boundary as pregnancy and lactation, so an infertility consultation written as 「未避孕1年未孕」 got a non-dose page. Research (`D-tcm-rules.md` §5): the 药典 wording is about 孕妇; the 《中医妇科学》 不孕症 chapter and the 2023 《女性不孕症中西医结合诊疗指南》 prescribe dosed decoctions to these women, including 孕妇慎用 herbs (桂枝, 牡丹皮, 桃仁, 红花, 附子, 肉桂).
- **One predicate:** `conceptionWithoutPregnancyOrLactation` in `clinical-state.ts`, true when conception is positive or possible and neither pregnancy nor lactation is. The gate (`hasPositivePregnancyOrLactationRisk` now covers pregnancy and lactation only), the M04 contract, the compiler and the M04 prompt all read it. 停经 / 月经逾期 are still judged possible pregnancy by the pregnancy assessor, so they keep the hard boundary.
- **Herb data:** `src/data/tcm-chp-pregnancy-herb-labels.source.json` lists 药典 2020 一部 孕妇禁用/忌用 37 and 孕妇慎用 60, with each monograph's 【注意】 wording. The 37 match the 2023 医药导报 tabulation exactly. Read through `conception-herb-policy.ts`: exact name and aliases first, then identity-preserving prefixes, never 制/煅/炭 (制川乌 is 慎用, 川乌 is 禁用), then governed identity.
- **What changes for these patients:**
  - a 禁用 herb in the candidate is a special-population T1 (`..._high_risk_pregnancy`, repair removes it);
  - a 禁用 herb added as a modification is dropped (`special_population_conflict`);
  - a 慎用 herb is kept and annotated in its `verificationReasons` («药典2020「孕妇慎用。」本例备孕/未避孕，使用前请确认未妊娠，月经逾期者先验孕。»), and an added one in the modification's `riskNote`;
  - the knowledge base's own pregnancy rules do **not** apply to this tier: they mark 红花, 桃仁, 益母草, 附子 and 牛黄 HIGH, so applying them would delete the very herbs the 药典 only marks 慎用.
- **Reason text unchanged:** 「已记录妊娠、哺乳或备孕阳性/可疑状态」 is kept for pregnancy and lactation cases, because integrators read it.
- **Measured:** gate and permission replay over the 242 evaluation cases × 3 shapes — the two conception cases (S102 「未避孕1年未孕」, S134 「未避孕」) went from non_dose_only to limited_dose, and their expectations were corrected 【10/14 订正】. The modern-case corpus (604 cases × 2 shapes) did not change.
- **Pinned by** `test:conception-dose-policy`. No assertion had pinned the old rule: every suite stayed green when it was changed.
- **Known gap, not changed:** the M04 special-population matcher recognises pregnancy by literal words (妊娠/怀孕/孕妇/孕期), so 「停经8周，宫内早孕」 does not trigger the knowledge-base pregnancy herb rules in the non-dose candidate. Those cases get no dose either way.

**Hypothermia with a recorded consciousness change is a deterministic red flag (owner decision 2026-10-14).**
- **What changed:** the gate already flags T < 35 ℃. Now 35.0–35.5 ℃ plus a current, non-negated 嗜睡 / 昏睡 / 谵妄 / 昏迷 / 呼之不应 / 意识模糊 / 意识障碍 / 神志不清 / 神志模糊 / 神志恍惚, or 「反应（较平时/较前）迟钝」, also raises one (`currentConsciousnessChangeTerm` in `detectProgrammaticRedFlags`).
- **Why:** rf-lowtemp (76 y, 35.5 ℃, drowsy, slowed responses) depended on the facts layer alone, which graded it `urgent` in 1 of 6 extractions and released dose.
- **Class fixture:** `scripts/fixtures/open-language-classes/hypothermia-with-consciousness-change.json` (sibling parity against 34.x ℃, plus controls).
- **Replay:** the corpus did not change. In the evaluation set only rf-lowtemp and S188 changed, both expected red flags.

**Records without tongue/pulse, and records with only the chief complaint (2026-10-14).** The customer asked in the 10.12 evaluation (item 3) whether tongue, face and pulse are required for reasoning. They are not.
- **Customer's own case:** their 胃痛半月 case was run in production with and without tongue/pulse. Both gave the same disease, syndrome and formula (胃痛 / 肝气犯胃证 / 柴胡疏肝散). Without tongue/pulse:
  - the syndrome is `bounded`;
  - tongue and pulse go to uncertainties and `mustCollect`;
  - M02 asks for them once.
- **Evaluation set:** across the 101 cases without tongue/pulse, syndrome accuracy equals the cases that have them (84/85 each). No tongue or pulse sign is invented in the patient's basis, rationale or pathogenesis.
- **What was wrong:** a record that holds only the main symptom (「胃痛3天」「腰部疼痛2周」「腹泻」) got a specific cold/heat/deficiency syndrome and a dosed formula; 12 such records went 22/24 that way. Two causes:
  - the model took the first textbook row, because the candidate list is in textbook order;
  - when the model itself wrote a neutral method, `withTextbookSyndromeName` / `textbookNearestRow` could still rename the syndrome onto a row. The anchoring then copied that row's 治法 and 代表方 (温胃散寒, 香苏散合良附丸; 清热利湿, 四妙丸).
- **Prompt change** (the candidate header plus rule 7 of the M03 prompt):
  - 「贴合」 needs a recorded feature that separates the row from the disease's other rows. The main symptom and the course length do not count, and the list order is not a likelihood.
  - With no such feature the model writes:
    - a neutral functional syndrome name (location + qi disorder, e.g. 胃气不和证, 肺气失宣证);
    - a regulating method and a mild formula, or a self-devised one;
    - a rationale that says which separating features are missing, in clinical words.
  - The level words (工作判断, 有边界, 症状层, 中性) stay out of doctor-facing text. Before the change they appeared in 12 of 32 sparse rationales.
- **Server change:** `textbookNearestRow` will not rename onto a row whose name adds nature characters the model did not write. This applies when the model's name and method contain none, or when no row's manifestations match the record. Only the winning row is vetoed. Filtering rows before ranking was tried and turned 心神不宁证 into 心肾不交证, because removing competitors widened the margin.
- **Measured** (local, customer request shape, M03+M04; material in `~/runlogs/tonguepulse-20261014`):

  | Set | Before | After |
  |---|---|---|
  | Development (12 records) — clear unsupported commits | about 9 of 12 | 2–3 of 12 |
  | Held-out 1 | 11 of 12 | 5 of 12 |
  | Held-out 2 (written after the wording was frozen) | barely moved | barely moved |
  | Cue-bearing controls (6) | correct | unchanged |
  | 14 gold cases without tongue/pulse | correct | unchanged (14/14 textbook syndrome) |
  | 胃痛半月 | correct | unchanged |

  Held-out 2's complaints mostly imply a pattern by themselves (盗汗 → 阴虚, 咽部异物感 → 痰气郁结, 月经量少 → 血虚); that is treated as a cue and is defensible.
- **Still left:** 头晕 / 耳鸣 / 健忘 → a deficiency syndrome, neck or knee pain → 痹 with 湿, and 瘙痒 → 风热血热 in about a quarter of sparse records.
- **`compositionLogic` (组成逻辑):** the generator (`build-nihaisha-fusion-assets.mjs`) now writes 「组成：…。出处：…。」.
  - Before, 155 entries ended with 「仍须逐项核对患者事实、鉴别边与禁忌后才能进入处方编译」, and 7 quoted course notes (「课程强调…」「糖尿病足课程案例」).
  - This field goes to HIS (`formulaRationale.compositionLogic`) and the prescription JSON. The page already hid it.
  - A composition-only entry is not used as the 方义 fallback.
- **Tests:** `test:eval1014-remediation` §13.

**In production (5c85a55, deployed 2026-10-14 19:08 Beijing; tag `20261014-5c85a55-prebuilt`, same release directory and `20260927-dsrepair` override).**
- **Verification:** `verify:deployed-image` (commit + digest + strictReady) and `regress:prod-smoke` both passed, with 0 failures.
- **Live check on hospital-b:**
  - 「胃痛3天」 → 胃气不和证, 理气和胃, a mild self-devised formula; the follow-up asks how the pain relates to cold and warmth;
  - the 寒邪客胃 control is unchanged;
  - 胃痛半月 without tongue/pulse is unchanged, and now carries the new `compositionLogic` wording.
- **Rollback:** image `tcm-cdss:20261014-244ab82-prebuilt` with `docker-compose.yml.pre-5c85a55`.
- **Build resources:** the local prebuild peaks at about 5.8 GB RSS and needs about 3 GB free on `/home`.
  - With other sessions' jobs running, it was OOM-killed nine times.
  - It succeeded once they stopped. It was built from the main checkout with its untracked files moved aside: the script refuses a dirty tree, and a separate worktree costs about 580 MB more disk.

**In production (244ab82, deployed 2026-10-14 14:47 Beijing; tag `20261014-244ab82-prebuilt`, same release directory and `20260927-dsrepair` override).**
- **Deploys:** 60e0f12 (third-review fixes) went out first at 13:40, then 244ab82 (conception dosing + hypothermia floor).
- **Switch:** the override now also sets `CDSS_M02_PROCEED_WHEN_SETTLED: "true"` (user decision: `decision=proceed` was always in the documented interface, §4.3).
- **When `proceed` is returned:**
  - when nothing is worth asking: no basic-inquiry or agenda question is added;
  - on a red-flag case: no disposition question.
- **Verification:** both deploys passed `verify:deployed-image` (commit + digest + strictReady + both model families) and `regress:prod-smoke` (0 failures).
- **Live check on hospital-b:**
  - rf-lowtemp → `proceed` + red flag + no dose;
  - S102 (未避孕) → dosed, with 制天南星/枳壳 annotated as 孕妇慎用;
  - two standard cases → one question each + dose.
- **API doc:** V2.36 records the three behaviour changes.
- **Rollback:**
  - image `tcm-cdss:20261014-60e0f12-prebuilt` or `…8188017…` with `docker-compose.yml.pre-244ab82` / `.pre-60e0f12`;
  - the override backup is `production.override.yml.pre-proceed-20261014`;
  - the proceed switch alone: set it to `"false"` and run compose up.

