# Round 116 (2026-12-24): labels feed checks only, decision model at 21 technique points, red-flag precision

**Asked (owner, 12/24).** Finish "labels only feed the checking rules"; optimize whatever else can be optimized; use the decision model at individual technique points (retrieval rerank and filtering, table lookup, tier selection, picking one of two model drafts, precomputation) and stop putting it in place of big steps; find out why the red-flag share went from 6.8% to 13%; clean up local by-products at the end.

Material: `~/runlogs/cdss-r116-20261224/` (STATUS, scripts, deploy/). Arms, panels, verdicts and dumps are on the official host only (`retained-20261213/r1114/{out,ex,memo-*}`, `r1116/`). Worker briefs and reports: `/var/tmp/r1116/` (deleted at the end of the round; the reports' content is summarized here).

## Red-flag share 6.8% → 13%

- By run: 12/22 6 of 92 (6.5%), 12/23 17 of 131 (13.0%). By case: 6 of 76 (7.9%) → 11 of 109 (10.1%). One case was re-run four times and three twice. Earlier days were as high (12/15 13.0%, 12/20 11.7%).
- The code did not cause it: the 23 red-flag runs replayed on the 12/17 build and on the current build give identical gate results. 9 of the 11 cases are deterministic-rule hits; 6 of 11 are chest pain, chest tightness or dyspnoea.
- Gemini read the 17 runs: 11 should be flagged, 3 over-called, 3 doubtful. The three over-calls became the precision rules below.

## What shipped

### Labels feed the checking rules only (`CDSS_EVIDENCE_INSTRUCTION_QUERY`, default now `check`)

- No label section in the M03/M04 prompts and no EviMed label requests (322 → 0 per 178 chains). In-use medicines are read from the two local label libraries and feed four rules: relatives', family-history and planned drugs are not "in use"; a self-taken patent medicine's composition comes from its label; a label that says "not with tonics" against a tonic prescription gives a precaution; a product with the same chemical ingredient as an in-use drug is not recommended.
- `narrative` restores the old section; `drug` is the round-115 by-name lookup.
- Blind review (Gemini ×3, cases whose output differs from production): customer chains 51 — preferred new 27, old 22, tie 2; usable 12 → 10; unusable 1 → 0. Real records 24 — new 14, old 9, tie 1; usable 6 → 5.
- Three of the downgrades were server text, fixed afterwards:
  - a model line that lists the prescription's herbs right after a self-taken medicine with no shared ingredient reads like an overlap claim; the line is dropped and the rule sentence used (`withOnlyPrescribedOverlap`);
  - a label that writes 红参 counts as 人参 for "shared ingredient" (`labelSameDrugForms` in `current-medication-claim-policy.source.json`);
  - an overlap sentence naming a prescription herb the product does not contain is dropped (K047).

### Who takes the medicine (`relativeSubjectAt`, `clinicalAssertionSubjectAt`)

- One predicate for "a relative takes it": only with positive evidence (relative followed by an illness or medication statement). 自己/自行/自购 right after a relative refers to that relative.
- The in-use reader had also used the generic nearest-kinship-word reader, so 「氨氯地平按家属说明每日1次」 and 「丈夫陪同就诊时诉长期服用阿司匹林」 were not the patient's (`test:r1066-safety` S32 caught it at the gate). It now uses the positive-evidence predicate only.
- **Informant and companion relatives are not the subject** (deterministic layer; class fixture `informant-relative-not-subject`). 「丈夫陪同下诉突发胸痛2小时，伴大汗淋漓」, 「家属发现其意识不清1小时」, 「据家属介绍今晨呕血2次」 and 「丈夫陪同就诊时诉长期服用华法林」 raised no deterministic red flag and no anticoagulant boundary; the same sentence without the relative did. A kinship word preceded by 按/据/根据/遵/听/经/由/被/向, or followed by an accompanying, sending, reporting or "发现其/患者" word, is skipped when the subject is decided (lists in `current-medication-reading.source.json` `relativeSubject.informantBefore/After`). 「母亲长期服用华法林」, 「丈夫近日胸痛」, 「母亲发现高血压10年」 and the family-history prefix are unchanged.
- Replays, production code against this round: 1,418 real inputs 0 changed; public corpus 17,270 cases 7 changed, all from the abdominal rules below, every one read.

### Red-flag precision (`CDSS_REDFLAG_PRECISION`, default on, `off` restores)

- Isolated low diastolic pressure (41–45 with systolic > 90, MAP ≥ 65, no hypoperfusion sign) is a re-measure advisory.
- Dyspnoea of a cured old episode is not joined to today's chest symptom; that case gets the 2-week stable chest pain evaluation.
- Under 40, chest pain lasting seconds with a normal ECG recorded: clinic evaluation.
- An abdominal complaint does not borrow a severity word from another complaint in the sentence (「头晕眼花，坐起时明显加重…腹胀」); bowel-obstruction cases keep their red flag with their own reason.
- Real inputs (1,418): 0 changed with the switch on. The 23 red-flag runs of 12/22–12/23: 4 changed (the three over-calls demoted, one reason reworded). Three class fixtures.

### Decision model at technique points

- Framework: `decisionRole(point)` gives off, shadow or on per point (`CDSS_DECISION_ROLES="点名=on,点名=shadow"`); registered defaults are in `decision-role-defaults.ts`; `CDSS_DECISION_ROLE_DEFAULTS=off` turns all registered defaults off.
- 21 points were built (all off unless listed below): guide relevance, syndrome rerank, medicine candidate prefilter, similar-case relevance, textbook disease fallback and preference, lineage candidate prescore, formula candidate rerank, M02 early release / question pick / redundancy gate, terminology pick, polarity assist, herb caution second check, method coverage second check, lineage lens second check, Western name second check, final herb-function choice, rationale pick, Western basis pick, follow-up window tier, main-symptom coverage risk.
- Measured by shadow on 178 chains (10,843 items dumped), then Gemini judged 610 sampled items blind, one item at a time.

| Point | Judged | Current right | Decision model right | At ≥ 0.85 |
|---|---|---|---|---|
| Guide relevance | 45 | 28% | 91% | 29 of 29 |
| Textbook disease (disagreeing pick) | 30 | 43% | 90% | 21 of 21 |
| Method coverage second check | 40 | 30% | 55% | 13 of 16 |
| Herb caution second check (two question shapes) | 30 | 37% | 70% | 18 of 23 |
| Polarity (negated / affirmed) | 37 | 59% | 95% | 31 of 31 |
| Formula candidates | 45 | 28% | 60% | 12 of 15 |
| Similar cases | 45 | 28% | 55% | 12 of 18 |
| Medicine candidates | 45 | 11% | 64% | 22 of 30 |
| Syndrome rerank | 45 | 60% | 66% | 13 of 15 |
| M02 redundancy gate | 21 | 85% | 61% | — |
| Terminology pick | 40 | 70% | 50% | — |
| Lineage prescore | 45 | 71% | 62% | — |

- **Registered as default on: `textbook_disease_prefer` only.** When the small task has picked a disease and the decision model picks another candidate at ≥ 0.85, that candidate goes first (order only; candidates with pregnancy-, child- or organ-specific diseases are not asked). Replay: customer chains 72, 0 changed; real records 106, 2 diseases changed (both 咳嗽 → 感冒; blind check 2 of 2 better); customer 100 cases, 1 changed (C074: the pick order became 哮喘, 咳嗽; the delivered disease was 哮喘 in both arms, and the redrawn M03 no longer fits 肺脾气虚证 onto a record with no deficiency sign — blind verdict old unusable, new minor edits).
- **Passed judging, replayed, not registered** (all stay behind `CDSS_DECISION_ROLES`):
  - **Guide relevance.** It rewrites the evidence section, which is in nearly every M03/M04 prompt, so every record is redrawn. On the 72 customer chains the disease stayed 72/72 but 6 syndromes changed (among them 肾阴虚证 and 痰气郁结证, which match the customer's standard answers) and nearly every prescription was rewritten. That is redraw variance, not the filter's merit. A drop rule was added for when it is switched on (kept by the current filter and "unrelated" ≥ 0.85 → not in the prompt).
  - **Method coverage second check.** The decision model answers "does the record show what this method treats"; the current second checker also rejects incidental items and items of another syndrome. With the decision model confirming, 5 of 72 customer chains changed 治法: 「清心除烦」 and 「温阳散寒」 came in, and 「运脾和胃」 was pushed out of a 湿热泻 case. Its "absent" was wrong in both judged cases.
  - **Herb caution second check.** Its confirmations are mostly right, but what they release is 「用X期间若该情况加重即停服」 against the formula's own herbs (柴胡, 黄连, 鹿角胶, 山药, 甘草): 6 of 72 chains gained such notes. Earlier reviews pushed this class down; nothing shows more of it is better.
- **Not adopted, with reason:** polarity assist (accurate, but polarity is under the open-language freeze and needs a class-level replay first); formula candidates and similar cases (would add 0.3 s before M03 or redraw M03; outcome effect not shown); medicine candidates (73% right at high confidence, deletion not safe); M02 redundancy gate, terminology pick, lineage prescore (the current reader is better); M02 early release (the decision model said "release" in 9 of 55, all released anyway); main-symptom coverage risk (not predictive).
- **What this says about the decision model.** On one narrow question it is often more accurate than the step it would replace, and five to ten times faster. But most of those steps also carry product doctrine (few 治法 items, few cautions against the formula's own herbs), or sit in a prompt section every record shares. Two questions decide whether a point can be registered: does it redraw records it does not act on, and is its narrow question all the replaced step decides.

### Later steps sent earlier (on in production; `false` turns each off)

- `CDSS_M04_TOPUP_EARLY`: the final modification top-up is sent as soon as authoring answers, next to the review and the item screen; `CDSS_M04_TAIL_REUSE`: the deterministic finishing work is computed once while the review is awaited; `CDSS_M03_REVIEW_EARLY`: the M03 final review is sent when the TCM half is written, from the predicted content.
- A request joins the real one only when its messages are byte-identical; replay arms with the switches on equal the arms with them off field by field (`test:r1116-spd`).

### Other fixes

- Follow-up takes the tightest window; double book-title marks; an answered case asked again with `questionRounds: 0` makes no model call.
- The diagnose-stage final review stays: without it, blind review of diagnosis fields found more unusable outputs (real 9 → 15, customer chains 1 → 8).

## Measured

Local route harness on the official host, customer request shape, memo-replayed paired arms, same day. Baseline arms e1/e3/pc replay production (d0a8b96) field for field.

| | Result |
|---|---|
| Customer 100 cases, candidate before the disease preference (6373fca) against production | gate, disease, syndrome and lock identical 100/100, method 99/100; 9–15 prescriptions rewritten (no label section in the M04 prompt) |
| Customer chains 72, same candidate against production | gate, disease, syndrome, lock identical 72/72; 51 differ in visible text |
| Real records 106, same candidate against production | gate differs in 2 (both over-calls demoted: diastolic 45 alone; chest words joined across years); disease and syndrome 106/106 before the disease preference, 105/106 with it |
| Safety audit, every arm (dose over ceiling or 2×, 十八反十九畏, pregnancy, antithrombotics, missed emergency, unsafe permission) | all 0; every case dosed |
| Blind review of differing cases (Gemini ×3), customer chains 51 | preferred new 27, old 22, tie 2; usable 12 → 10; unusable 1 → 0 |
| Same, real records 24 | preferred new 14, old 9, tie 1; usable 6 → 5; unusable 2 → 2 |
| EviMed label requests per 178 chains | 322 → 0 |
| Gate replay, 1,418 real inputs, production against this round | 0 changed |
| Gate replay, public corpus 17,270 | 7 changed, all abdominal: 4 obstruction cases keep the red flag with their own reason, 3 lose a red flag that rested on a borrowed severity word; every one read |
| Speed switches on against off (q1/q3) | content identical except follow-up question timing |

Live on the test host (two temporary containers of the same image, same moment, synthetic cases in the customer's request shape; `~/runlogs/cdss-r116-20261224/pairlive/`):

| Path | Speed switches on against off, 28 pairs in two rounds with the arms swapped |
|---|---|
| Doctor returns within 8 s (10 pairs) | total wait −1.4 s median, −1.8 s mean, 9 of 10 faster; diagnose −1.0 s, prescribe −0.5 s median (−0.9 s mean) |
| Already precomputed (10 pairs) | no difference |
| Answered follow-up (8 pairs) | median 0.0 s; two pairs in round one differed by 6–8 s because one arm had the facts cached, which the switches do not touch |
| M03 review sent early | 19 sent, 14 matched the real request (74%); a miss costs one extra review call |

Final build (79576b84; arms z1/z3/zp on tree R105-f) against production (d0a8b96):

| | Result |
|---|---|
| Customer chains 72 | gate and lock 72/72; disease and syndrome 71/72 (K045 暑湿 → 湿温病, from the one-time M03 redraw below); 治法 differs in 13 (trailing item) |
| Real records 106 | gate differs in 2 (the intended demotions); disease 104/106 (the two 咳嗽 → 感冒); syndrome 102/106 |
| Customer 100 cases | gate and disease 100/100; syndrome 99/100 (C074); 16 differ in visible text |
| Blind review of those 16 (Gemini) | preferred new 8, old 6, tie 2; usable 3 → 2; unusable 3 → 2; one up (C074), one down (C056: a redrawn 方义 calls a 佐 herb 使) |
| Safety audit, z1/z3/zp | all 0; every case dosed |
| Complaint-class scan (`customer-class-scan.py` on the converted outputs) | customer chains 15 → 17, real records 33 → 31, customer 100 cases 22 → 22 |
| Live paired run on the test host, final against production code, 14 pairs | returns within 8 s: total wait −0.5 s median, −1.3 s mean; precomputed: 0; answered (4 pairs): +0.3 s median, all of it in facts extraction (3.54 vs 3.26 s mean; every later pre-model step equal) |
| Customer 10 standard cases on the test host | every stage 200, standard disease and syndrome, no red flag, all dosed |

- **One-time redraw.** Check mode takes the label section out of the M03/M04 prompts, so for records that had one, about half of the M03 texts and 70% of the prescriptions are written again once after release (conclusions as listed above). Later releases that leave prompts alone replay as before.
- **Scan classes that rose.** 「加减理由沿用治法首项」 0 → 3 on the customer chains is draw variance of rewritten prescriptions: production-code arms of the same 72 chains give 0, 2 and 3, and the customer 100-case set has 5 in both arms. Two 「自服药名不在病历」 hits were the scanner reading 「生脉饮（含人参）」 as a name; the scanner now stops at the bracket.
- **C074** (10-year-old, confirmed asthma, exercise cough, no deficiency sign): production wrote 肺脾气虚证 with 人参五味子汤合玉屏风散 and an invented 乏力; the final build writes 肺气上逆证 with a mild self-devised prescription. With `textbook_disease_prefer=off` the old output comes back, so the change is the pick order.

- Counter-proofs: 16 mutations for the registered defaults and the guide drop rule (15 caught; the miss is an equivalent mutation), 5 for the precaution and relative-reading fixes, 4 for the informant guard, all caught. Workers' packages carry their own (reports summarized above).
- Full gate on 7c93d6a and again on 79576b8: lint, typecheck, 462 suites, fresh-artifact suites green. Six older suites had to follow the new defaults (label section tests pin `narrative`; the red-flag downgrade fixture writes `off` for "off").

## Release

- Test host: `20261224-79576b8-prebuilt`. Image check, smoke (0 failures), 11 live red-flag probes, page smoke and the customer's 10 standard cases passed.
- Official host: the build is uploaded in advance; the cutover is scheduled for 2026-12-24 18:30 UTC (02:30 Beijing on 12/25) through `~/runlogs/cdss-r116-20261224/deploy/cutover-official-r116.sh`. It requires production to be `20261223-d0a8b96-prebuilt`, rolls back to it on any server-side failure, and does nothing while a `HOLDF` file sits in that directory. The outcome is appended to that round's `STATUS`.

## Left

- 「丈夫诉自己胸痛」 is still read as the patient's (kept: when unsure, the patient).
- Polarity, formula-candidate and similar-case points of the decision model: measured better per item, not adopted (above). Shadow data for final-rationale pick, Western-basis pick and follow-up window tier is too thin to judge (2–4 items).
- M04 writes no first-pass modification rows in most sampled production calls, so authoring → review → top-up stay serial after the main call.
- A model line that recommends a patent medicine next to a decoction already containing its herbs (U0053-type) is model judgement; one such case was "unusable" in the new arm.
- The terminology call answers "none" for nearly every case.
- Modification reasons that open with the first 治法 item for a herb whose own function does not say so (山药 「益气固表」, 白茅根 「清泄肝火」) pass the knowledge floor; 0–5 per 100 prescriptions depending on the draw, in production code as well.
- The one-time redraw moves single cases either way (K045 disease name, C056 方义 role wording); the blind totals above are the net.
