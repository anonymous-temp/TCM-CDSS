### 12/17 round 110: Bailian decision model, "the first problem of the chief complaint", self-devised prescriptions, M04 tail started during the main call (2026-12-17)

The user asked for all remaining gaps in one round, with the decision model wired in ("it has been used on this machine many times, find the access"), reply quality reviewed on real cases, the two-answer precompute left undecided until real answer rates are known, and the official switch prepared for the night. Material: `~/runlogs/cdss-r110-20261217/` (`probe/`, `cp/`, `deploy/`); real-case arms, panels and verdicts on the official host only (`retained-20261213/r1110/`). Suite `test:r1110-main` (40 groups; every mutation in `cp/` is caught); interface doc V2.88.

**Decision model (`decision-model.server.ts`).**
- **Access:** `POST https://trial.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/systemone`, model `decision-model`, our `BAILIAN_QWEN_API_KEY` (found in two other projects on this machine). It returns a probability per option, in about 0.15 s, with no text. Default on in production, off in tests and local (`CDSS_DECISION_MODEL=on|off`). Failure, timeout or pause returns `undefined` and the caller takes its old path.
- **Quality, measured on 427 items from 302 real outputs, judged blind by another vendor:** one item per request, three options: AUC 0.92 disease name, 0.89 "main symptom has a herb", 0.86 modifications, 0.85 Western, 0.69 differentials, 0.68 patent medicines, 0.64 treatment cards. Thirty yes/no questions in one request fell to 0.6–0.8. DeepSeek's "not ok" confirmed by the decision model kept 36 items, 32 truly not ok; confirmed by qwen3.8-flash 53 items, 41 truly not ok, and six times slower.
- **What it must not do:** it does not check premises, cannot do arithmetic or dates, answers "no" to almost every negatively framed safety question, and gives no quotes. It is not in the safety layer and never deletes content alone.
- **Used for:**
  - `visit-lead-problem.server.ts`: does the diagnosis explain the **first** problem of the chief complaint (see below);
  - `clinical-item-screen.server.ts`: modifications, patent medicines and TCM differentials, one by one; dropped only when the decision model gives P(bad) ≥ 0.2 **and** deepseek-flash also says minor or bad. Differentials are topped up again and put back if fewer than two would remain. It also replaces the qwen check of topped-up modifications, which had answered "right" 40 times out of 40 and cost 1.6–2.8 s at the very end of M04.

**The first problem of the chief complaint.** In 303 real cases the Western primary explained a later problem in 21 and the TCM disease in about 18 (「手部疼痛、麻木10天，咽痛2天」 → 急性上呼吸道感染). The two old checks let it pass by rule ("explaining one of several counts").
- The Western name is replaced by the symptom-level name of the first problem (the old name stays in the differentials), unless the old name addresses something more urgent.
- The TCM disease is corrected **at pick time** (`withLeadProblemDiseaseFirst`), because a redraw after generation costs about ten seconds; the check after generation stays as the fallback.
- Three traps, each found by reading the changed cases: one illness that explains all problems counts as explaining (without that sentence 感冒 for 「腹痛、干呕伴流涕1天」 became 腹痛, 8 cases); a disease that the textbook defines as chronic is not a candidate when the course is at most 30 days (虚劳 for 「乏力伴咳嗽3天」); two similar diseases split the vote, so the test is 1 − P(none), not the winner's own probability.

**Self-devised prescriptions (`general-formula-base.ts`, `tcm-general-formulas.source.json`).** 143 of 303 prescriptions were self-devised and 33 of those stacked four or more qi herbs. Cause: our own prompt rules pulled against each other (neutral syndrome → method only 理气; "8–14 herbs"; "every herb in the direction of the method"; a list of some 25 qi herbs). Cases without a locked or textbook formula now get 23 general formulas whose books state they treat the disease in general (止嗽散, 芍药甘草汤…, every quote verified), an order of composition, five example herbs per direction instead of the full list, and no unrelated retrieved formulas. When the syndrome names a mechanism (痰湿, 虚, 热…) the chief herb follows it; otherwise it comes from the herbs for the main symptom. `CDSS_M04_GENERAL_FORMULA_BASE=false` restores the old prompt.

**M04 latency.** A cold real prescription spent 2.2 s waiting for evidence, 9 s in the main call and 12 s in serial small tasks after it.
- Evidence is prefetched when the M03 content is prepared, not after signing (the caller asks 20 ms after M03 arrives).
- **The tasks that only read herbs and modification rows start while the main call is still writing the care section** (`onInitialM04Rows`, `CDSS_M04_ROW_WARMUP`): the partial proposal goes through the same deterministic chain, and the real requests join the in-flight ones through the model-call memo. `test:r1108-m04-parallel` P7 pins identical content and identical request counts.
- Two-vendor checks whose first answer already settles the result no longer wait for the second (`settles`).

**Syndrome names with no evidence in the record (`m03-thermal-support.server.ts`).** The blind review failed the same class in both arms: 「手部疼痛、麻木10天」 → 风寒湿痹阻证 with 麻黄 and 桂枝, 「耳部瘙痒2天」 → 风热血热证 with 石膏. The prompt already asked for a neutral name; the model wrote the textbook's first row in about one case in twenty. The decision model is asked whether the record holds any sign of 寒, 热 or (for 肺气上逆证) cough or wheeze. At P(no) ≥ 0.9 it hit 13 of 303, all true. The TCM half is redrawn once with a governed neutral name; 12 of 12 were adopted and the prescriptions became mild ones. Not asked on red flags.

**The Western basis had stopped working since round 62.** `western_basis_authoring` telemetry on the official host: 4 of 78 accepted, 54 refused by `duration_not_bound_to_fact`, which wanted the model to copy "finding + duration" verbatim into two places. So the customer kept getting the symptom list they had complained about on 10/12.
- The duration check now compares the sentence with the record (`misplacedCourse` in `record-course-span.ts`): the duration must be recorded and must not belong to another finding.
- A 「X待查」 name (half of the real cases) has no met criterion to list, so none is required.
- A clause that talks about the record, or says both "can be diagnosed" and "still lacks a test", is dropped whole; before, the whole sentence was refused.
- The final consistency review rewrote this sentence in 28% of cases, unchecked, and put 「病历未记录…」 back; its version now has to pass the same checks (`reviewedWesternBasis`).
- The first full arm then turned 13 colds and gastroenteritis cases into 「待查」, because a sentence saying 「尚不能确诊」 now reached the name. `basisCertainty`: a disease the criteria table calls clinically diagnosable, with no required test and no course threshold, is written as established, and the 「未查…／尚不能确诊」 clauses are dropped.
- In the pipeline 209 of 300 are accepted (before: 35 of 296), 「病历未记录」 in the delivered basis went from 60 to 2 cases, and pending names from 178 to 165.
- Accepted offline 59 → 225 of 303. Blind review of 105 pairs (Gemini 4 Neon): new better 66, old 36, tie 3; score 1.83 vs 1.57.
- **Read the acceptance rate of every optional step after each release.** This one was silent for three weeks because a refusal falls back to the model's own sentence.

**Other defects the review found, all server-side.**
- The male-patient filter deleted the marker of the per-herb caution block together with its first 「孕期慎用」 clause, so 麻黄's 「心血管病、老年人慎用」 was lost (`herb-boundary-marker.ts`).
- JSON fragments (「details:[]」) were accepted as locations and natures.
- Weakly related differentials were dropped after the top-up had already run, leaving the column empty; they are put back when fewer than two remain.
- Pediatric tuina sections went to a 13-year-old (limit now 12).
- 「四肢温暖」 in the efficacy line without any limb finding in the record.

**Red flags and doses.** Dark-coloured stool together with cold sweat, syncope or pallor is a red flag (class fixture `dark-stool-with-perfusion-signs`); dark stool alone is not. New chest discomfort (age 40+, at most 3 days, no ECG recorded) gets a 24 h ECG evaluation, not a red flag. An adult registered as age 0 is no longer read as a child because of 「患儿」 in our own question. 制川乌/制草乌 are not dosed by the system when the patient's record has hypertension, heart disease or reduced renal function. Herbs the textbook gives only as pills or powder (苏合香, 冰片…) stay out of decoctions. 霍乱 stays a TCM differential of 泄泻. Gate replay: 557 real inputs, 4 changed (all intended); 17,270 public cases, 0 changed.

**Follow-up answers.** 591 real cases 12/11–12/17: 21% answered, 71% skipped, 8% carried no conversation. Computing both answers in advance would cost about twice the model calls to help one case in five, so it was not built.

**Blind review of the whole output** (167 of 303 real cases whose visible output differs from round 109; seven Gemini 4 Neon reviewers, sanitized panels): preferred new 104, old 57, tie 6; fails 104 → 74; cases without a fail 109 → 118; 配伍 15 → 3, 选方 14 → 7. The syndrome-name and Western-basis fixes came after this review, so the final code was reviewed again on 80 random differing cases: preferred new 53, old 22, tie 5; fails 27 → 26, minors 96 → 75, no new red line (the 「剂量超标」 ones are judge errors: 枇杷叶 6–10 g and 北沙参 5–12 g in ChP 2020). Safety audit on the final arm (303 cases): every count 0, 303 dosed; gate results 4 of 557 changed.

**What the 26 remaining fails of the final review led to (same day, second build).** Each verdict was read again and traced; the server-written ones were fixed (`test:r1110-main` 9.1–9.6, counter-proofs S01–S16, all caught):
- **「典型表现」 was blank in 149 of 603 TCM disease differentials.** Round 51 replaced the model's line with the textbook's main-symptom phrase and delivered nothing when the definition has none (乳蛾, 肺炎喘嗽, 喉喑, 月经过多…). The model had written a line in 126 of the 149. It is now kept when the textbook has no phrase (`modelTypicalManifestation`), and the top-up task may write one: 149 → 1 empty. Another vendor judged the 134 distinct lines: 102 right, 13 minor, 19 wrong; 14 of the 19 are the textbook's own differential wording (风温, 背痛, 喉瘤, 急喉喑), so 5 are really inaccurate (喉痈 ×2, 癣, 骨痹, 面痛). Found because one verdict mentioned it; **count empty delivered fields after each release** (`emp.py`-style walk over the structured outputs).
- 「胃镜提示浅表性胃炎…目前依据尚不足以确诊」: when the basis cites a recorded result that names the disease, the "not established" and echoed 「X待查」 clauses are dropped and the name is definite; without such a result, 「不足以确诊」 now makes the name 待查. The first version turned this very case into 待查, and the second dropped 「尚缺喉镜检查确认」 from three symptom-level names; both were found by replaying the saved outputs, not by the unit test.
- 「排查糖尿病」 in a check-up report's advice was read as the patient's diabetes (「继续控制血糖」 for raised triglycerides).
- The per-herb caution printed 「孕期/妊娠禁用」 for herbs the pharmacopoeia marks 慎用 (附子, 桃仁, 红花) or does not mention (苦杏仁: only its toxic-herb category default said 禁用), while the precaution on the same page said 慎用. Display only; the rules that keep such herbs from pregnant patients are unchanged.
- 「未诉气喘…，暂不能排除肺炎喘嗽」 in a TCM differential loses its second half; 「未行心电图，不能排除」 stays.
- 「今日晨起咳少量痰」 and 「晨起咳少量痰」 count as one modification condition.
- Replay of the 303 real cases on this build (V110 vs Q110): every conclusion, formula name and herb list that was replayed is unchanged except in redrawn small tasks; safety audit all 0; gate 557/557 identical.

**Left as is.**
- A 70-year-old with 「平素言语费力，近2天较平素明显」 gets a 24 h evaluation, not a red flag (both arms).
- 经方思路 with a later formula when no classical pattern fits.
- Patent medicines for a neutral syndrome (六神胶囊 for 气滞咽喉证).
- A 62-year-old with coronary disease, nausea, palpitation and left axillary pain gets an evaluation, not a red flag (both arms).
- Three-item records such as 「鼻部不适」 get the complaint itself as the disease name.

**Optional steps, read once over the 303 cases** (`telemetry` of the replay arm): no other step is silently dead. `western_primary_reselect` never applied (303 of 303 `applied: false`, no model call) and can be deleted; 28 of 303 primary syndromes are not governed names, mostly neutral names for sparse records.

**Gate and test host.** Gate on b5d6527e (Tencent QA tree): lint, typecheck, 432 suites (two timed out while other projects loaded the host and passed when rerun alone), fresh-artifact suites. Tencent host: 9ef51ce1 at 12:15 Beijing, then b5d6527e (tag `20261217-b5d6527-prebuilt`) at 14:42. `verify:deployed-image` passed both times; `regress:prod-smoke` 0 failures (M03 P95 7.1 s, M04 P95 7.6 s, partly memo replays); customer 10: 10 of 10 standard disease and syndrome, all dosed, no red flag; real-browser smoke complete with no errors. Rollback there: image `tcm-cdss:20261216-1dfd753-prebuilt`.

**Latency on the test host, idle** (16 measured synthetic chains in the customer's request shape, 20 s think time, mean / p90 in s; round 109 in brackets): M02 1.8 / 2.3 (2.5 / 3.7); skip path M03 0.4 / 1.0 (1.0) and M04 1.1 / 2.3 (2.3); answered path about 11 and 14 s, one sample. Decision-model calls in the container: 457 in 80 minutes, p50 0.19 s, 5 failed or aborted.

**Official host.** The build is pre-uploaded and the switch is a scheduled task at 02:30 Beijing on 12/18 (`deploy/cutover-official.sh`: deploy, verify, smoke, customer 10, browser smoke; a server-side failure rolls back to `20261216-16d1ba3-prebuilt`; a `deploy/HOLD` file stops it).

**In production on the official host (b5d6527e, tag `20261217-b5d6527-prebuilt`, switched 2026-12-17 18:33 UTC = 12/18 02:33 Beijing by the scheduled task; script exit 0, about 6 minutes).**
- **Verification.**
  - `verify:deployed-image` passed (commit, source digest, strictReady, qwen and deepseek live).
  - `regress:prod-smoke` had 0 failures (M03 P95 12.3 s, M04 P95 8.1 s).
- **Customer's 10 standard cases on hospital-b** (forced regeneration): every stage 200, all dosed, no red flag, disease and syndrome as the standard answers (病历10 阳盛血热证, as before). 病历7 proceeds without a question. M03 5.0–11.6 s and M04 4.3–8.3 s each.
- **Browser smoke:** complete, load 4.5 s, run 17.3 s, no console or API errors.
- **Container log after the run:**
  - `decision-model` 105 of 105 calls `ok` (p50 0.28 s, p90 0.84 s);
  - 6 `aborted` calls, all the losing half of the `m03_final_rationale` race (by design);
  - no error lines; nginx shows only 200s on the API since the switch.
- **Rollback.** Image `tcm-cdss:20261216-16d1ba3-prebuilt`, with the compose backup in the new release directory, and point `/data/tcm-cdss/current` back to `releases/20261216-16d1ba3-prebuilt`. The pre-switch container log is `/data/tcm-cdss/telemetry-archive/container-pre-b5d6527-20261217T183349Z.log.gz`.
- **Round 111 (471ed4b) is not on the official host;** it waits for the user.

