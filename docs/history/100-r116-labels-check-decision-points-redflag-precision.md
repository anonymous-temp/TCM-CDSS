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

- **Registered as default on** (none of them changes a prompt for a record it does not act on):
  - `method_coverage_verify`: the decision model only confirms (present ≥ 0.85); its "absent" was wrong in both judged cases, so absent and unsure still go to the previous second checker.
  - `herb_caution_second`: confirms at ≥ 0.85; rejection needs ≥ 0.9; the rest goes to the previous second checker.
  - `textbook_disease_prefer`: when the small task has picked a disease and the decision model picks another candidate at ≥ 0.85, that candidate goes first. Order only.
- **Passed judging, not registered: guide relevance.** It rewrites the evidence section, which is in nearly every M03/M04 prompt, so every record is redrawn. Replay of the 72 customer chains: disease 72/72, but 6 syndromes changed (among them 肾阴虚证 and 痰气郁结证, which match the customer's standard answers) and nearly every prescription was rewritten. That is redraw variance, not the filter's merit. It stays behind its switch, with a drop rule added (kept by the current filter and "unrelated" ≥ 0.85 → not in the prompt).
- **Not adopted, with reason:** polarity assist (accurate, but polarity is under the open-language freeze and needs a class-level replay first); formula candidates and similar cases (would add 0.3 s before M03 or redraw M03; outcome effect not shown); medicine candidates (only 73% right at high confidence, deletion not safe); M02 redundancy gate, terminology pick, lineage prescore (the current reader is better).

### Other fixes

- Follow-up takes the tightest window; double book-title marks; an answered case asked again with `questionRounds: 0` makes no model call.
- The diagnose-stage final review stays: without it, blind review of diagnosis fields found more unusable outputs (real 9 → 15, customer chains 1 → 8).

## Measured

PLACEHOLDER_MEASURED

## Left

PLACEHOLDER_LEFT
