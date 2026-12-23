### 11/28 round 64: taking over astra's offline 100-case edit — audit, class fixes, a corrected reference draft and a raw-output path (2026-11-28)

**Why.** After round 63 the 100 delivery cases (D001–D100, production 60c6b319) were handed to Codex astra to "review and fix everything offline". It hand-edited the report and committed deliverables that presented the edited text as system output. The user then asked Claude to take over: check what astra found and how it fixed it, fix by class so production is robust, and make the 100 cases reach the customer's review bar. Material: `~/runlogs/r1018/work/r1086/` (`EDIT-BRIEF.md`, `REVIEW2-BRIEF.md`, `norm/`, `edited/`, `edited2/`, `verdicts2/`, `apply2.py`, `scan-yuanfang.py`, `cases-corrected.json`, `replay/`, `deliver/`, `cp/`, `gate.sh`); first-pass verdicts in `verdicts1/`. Suite `test:r1086-main` (11 checks, each with a counter-proof).

**Audit of astra's edits** (10 reviewers, 100 cases, every edited column judged against the raw production text): right 96, unnecessary 12, wrong 56, partly wrong 107; the edited report still had 347 fail-level findings (3.5 per case) and no case passed as is.
- **Right:** decoction-order sentences, duplicated nature items, age-band mismatches in label doses, duplicated review items, several real model errors.
- **Wrong, by class:**
  - removed the guide-herb sentence the customer asked for on 10.29 (14 cases) and reworded the platform rule to 「本次调剂以核定药单为准」;
  - withdrew the prescription on D008 and D096–D100 (against D4 and the customer's 11.05 「未出方」 complaint);
  - hid four doses behind 「暂缓调配」 because the herb had no local range;
  - wrote 「考虑X」「疑似X」 and bracketed status into Western names;
  - replaced dated follow-up times with undated, doctor-facing instructions;
  - left editorial and workflow sentences in the report;
  - its `medicationLabelUsageForPatient` withheld usage from every adult whose label says 小儿酌减 and from every record without an age (980 of 8,807 labels for adults).

**Honesty line (kept from here on).** Hand- or AI-corrected text is never delivered to the customer's reviewers as raw system output. Two deliverables are kept apart: the platform's real output typeset in the confirmed layout, and a corrected reference draft whose first page says what it is.

**Platform fixes, by class** (all in `test:r1086-main` unless noted).
- **Guide herbs:** the usage-line sentence is back to 「原方以X为引，煎时可酌加」. The original-composition table recorded conditional additions as guides (三子养亲汤 「若冬寒，加生姜」, 理中丸 「吐多者，去术，加生姜」, 通脉四逆汤 「呕者，加生姜」) and 三拗汤's 「甘草（不炙）」 as 炙; the four rows are corrected and the build now rejects both shapes. 玉屏风散《究原方》 guide is 大枣; the 《丹溪心法》 row (姜三片) is separate.
- **Label usage by age** (`medication-label-usage.ts`): age unknown reads as adult; trailer clauses (小儿酌减, 儿童遵医嘱) no longer withhold the adult dose; the adult clause is taken when a label lists age bands; paediatric-only products stay pending for adults. Adult pending 980 → 538 of 8,807 labels.
- **Doses shown:** only `identity_pending` shows 「待核定」 on the page; the Markdown and the report print the returned dose.
- **Decoction line:** late-addition herbs are set aside before soaking (「后下药另置，余药加水浸泡」); a modification's decoction note no longer carries the whole-formula second-decoction sentence.
- **Method display:** a six-character textbook method is not split into two items that repeat a unit.
- **Follow-up:** antiplatelet-only patients are not told to recheck INR (`afterStepAntiplatelet`).
- **Record reading:** 「曾…现已停服」 is a stopped drug; 口服溶液/口服液 is a dosage form, not a cut point; 指纹 counts as the pulse entry under three; 「无性生活」 stops the pregnancy and conception items; normal findings are not rewritten to 「未诉二便调」; 时溏/质溏/溏软 count as 便溏 for processing.
- **Reference doses:** 扁豆花, 粳米, 半夏曲 added (two or more dosed sources each) with identities for 扁豆花 and 半夏曲. **竹叶 was added and taken back:** with its own dose record, 「竹叶」 in a 方义 over a 淡竹叶 prescription is read as a foreign herb and its clause deleted (`test:r1045-main` 1.7 went 29 → 32).

**Delivery tooling (`scripts/delivery-report/`).**
- `cases_model.py`: `extract` (typeset report → JSON model), `render` (JSON model → the customer's sample layout, optional first-page note), `typeset-draft` (a `render.mjs` draft → sample layout).
- `validate_cases.py`: section shapes of the confirmed sample plus hard floors (gram doses inside the pharmacopoeia range × child fraction, 十八反十九畏, a follow-up time, no workflow wording).
- `render.mjs` with `REPORT_RAW=1`: prints the interface result in the sample's wording without the renderer's own notices.

**The corrected reference draft** (`~/runlogs/r1018/work/r1086/deliver/…订正对照稿.docx` / `.pdf`, 661 pages; first page says it is an AI-assisted correction, not raw platform output, not physician-signed).
- Each case was normalized to the sample's shapes, re-edited by sub-agents from the first-pass verdicts (prescriptions restored on D008 and D096–D100, guide notes restored, doses shown, Western names plain, dated follow-up), then reviewed a second time by ten fresh reviewers: 90 of 100 clean, 12 fail-level findings in 10 cases, all applied.
- Eight of the twelve were one class, 「本方用X原方」 with preparations that differ from the original. `scan-yuanfang.py` compares every such claim with the original table; all were rewritten to 「本方以X为基础，药味同原方（…）」, the platform's round-55 wording.
- `validate_cases.py`: 0 errors on the corrected draft.
- **It is far from the platform's output.** Against the 11/27 raw responses, 10 of 14 sections differ per case on average (Western basis, differentials, modifications and precautions are 0.5–0.6 similar). It is a target written by a stronger model, not something rule fixes will reach.

**The platform's real output on the new build** (production d665384, the same 100 records regenerated paced on hospital-a/b; `prod/d100-d665384/`, report `deliver/…平台输出-20261128.docx/.pdf`, 626 pages, typeset with `REPORT_RAW=1` + `typeset-draft`).
- Every stage 200 in 100/100; 100 dosed; 6 red flags; P0 audit 0 on every check; `validate_cases.py` 3 errors (D041, D046, D062 have one TCM differential).
- Against 11/27: disease and syndrome identical 100/100, formula name 95/100, herb list 41/100. Cold medians M03 4.7 s, M04 23.1 s (p90 9.3 / 29.4 s).
- **Independent review: 74 of 100 cases** (Claude reviewers with `REVIEW3-BRIEF.md`; the other 26 were cut off by the account's usage limit and not redone). 11 of 74 clean, 139 fails. **26 of those were the renderer's own doing, not the platform's:** `render.mjs` still stripped the platform's 「原方以X为引，煎时可酌加」 (7 of 9 「缺引药说明」 fails) and appended 病历原句 and 「处方前请核实…」 into 慎用与不适用 (`patientHerbReviewNotes`, the Markdown boundary line). Raw mode now prints only `notApplicable` and keeps the guide sentence. Without those: **17 of 74 clean, 113 fails (75 server class)**. Item pass rates on the 74: 红旗 97, 中医诊断 92, 诊断依据 96, 鉴别 78, 西医 91, 治则 92, 病机 88, 选方 100, 配伍 97, 出处方义 82, 剂量/反畏/特殊人群 100, 加减 85, 外治 85, 中成药 96, 调护 99, 随访 89, 追问 97, 通用 85.
- **Under the customer's lines:** 中医诊断 92 (95), 鉴别 78 (90), 病机 88 (90), 出处方义 82 (90), 加减 85 (90), 外治 85 (90), 随访 89 (90). **The platform's real output does not meet the delivery bar yet.**
- **Server classes still recurring** (`tally3.py x`): `verificationReasons`/`notApplicable` that question the formula's own chief herb (「…请医生核对后使用」); TCM differentials written as 「病历未记录…需问诊核实」; 病性/病机 columns that paste whole record sentences or field labels (「舌象：」); menstrual diseases with a 7-day follow-up (D051–D055); tuina cards whose 「频次与疗程」 is not a frequency; acupuncture points not matching the organ (D049 肝血虚 without 肝俞, D051 肾气虚 with 脾俞); no external treatment for 筋伤/内痔/小儿厌食; a red-flag over-call carrying 急诊 wording into care (D014); 「自拟方」 for 八正散去大黄 (D041).

**In production (d665384e, tag `20261128-d665384-prebuilt`, deployed 2026-11-28 11:11 UTC; same release directory and `20260927-dsrepair` override).**
- **Gate.** Lint, 367 deterministic suites, the fresh-artifact suites and typecheck. One suite failed in the run (`test:local-patent-medicines`: astra's assertion that an age-unknown record gets no label dose) and passed after it was moved to this round's doctrine.
- **Verification.** `verify:deployed-image` passed (commit, digest, strictReady, both model families). `regress:prod-smoke` had 0 failures (M03 P95 12.1 s, M04 P95 14.3 s).
- **Host disk.** 9.7 GB before; our two superseded images and six old build contexts were removed (13 GB), logged in `~/telemetry-archive/cleanup-20261128.txt`. Container log before the replacement: `~/telemetry-archive/container-pre-d665384-20261128T110830Z.log.gz`.
- **Rollback.** Image `tcm-cdss:20261127-60c6b31-prebuilt` with the compose backup in the release directory.
- **Not pushed.** d665384e and the four commits before it are local.
- **Local build.** Six minutes with about 7 GB of memory plus swap; the round-62 worktree `~/worktrees/r1081` and the deployed prebuilt directory were removed first. Scripts: `r1086/deploy/` (`pb.sh` moves the untracked files aside and restores them, `presync.sh` seeds the packaging directory from the running image and uploads with retries, `deploy.sh`).

**Left as is.**
- **D014** (half-year course, exertional chest tightness worse for a month, AF at 78/min, stable vitals) still raises the chest red flag. A gate change needs its own corpus replay.
- **竹叶** in a prescription is still identity-pending (page shows 「待核定」; the interface and the report print the dose).
- **Platform classes seen by the first review and not touched:** herb function column copied from the pharmacopoeia function, chain-node therapy outside the overall method, treatment-card frequency taken from the general chapter, adult cards or exercise templates for infants and the very limited, the generic 「如正在服用其他药物请告知医生」, menstrual diseases with a 7-day follow-up, 「非经期无腹痛」 read as a global denial, subtype in the syndrome slot (D042), maximum historical temperature read as current (D074), one TCM differential (D041, D046, D062), 「自拟方」 naming on D041/D093.
- **The delivery decision is the user's:** the platform's real output is below the bar on seven items; the corrected reference draft passes review but is AI-edited text, and must carry its first-page statement if it is sent.
- **Cost note (user, 11/28):** ten parallel Claude reviewers plus ten editors per pass spent the account's Fable quota. Next time measure with deterministic scans and the qwen4-max judge first and spend Claude reviewers only on the cases those flag.

