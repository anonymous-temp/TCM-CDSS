### 12/8 round 78: another session's commit (17073113) reviewed by a swarm before the official host — kept, narrowed or reverted by measurement (2026-12-08)

**What the user asked.** On 12/8 the customer released this module (first calls on the official host: 88 API calls ≈ 15 chains by 15:30 Beijing, all through their gateway, clinic 00000239). Another provider's session (Gemini, working directory "r1100") then fixed seven classes from a production review, with two owner decisions: **Option B** (制川乌、制草乌、制天南星 are dosed automatically at the pharmacopoeia dose when a formula's baseline contains them) and "do everything". It committed 17073113 (69 files), pushed it and deployed it to the Tencent test host. The user asked this session to review it in detail with the swarm, leave no gaps, and put it on the official host if it is sound.

**Material.** `/var/tmp/r1100/` (archived to `~/runlogs/r1018/work/r1100/`): `briefs/`, `reports/P1–P4.md`, `sets/today.json` (the customer's 28 distinct cases of the day, taken from the official host's archive), `sets/toxic14.json`, `prod-paced.sh` (rate-paced probe runner for the Tencent host), `cmp-arms.py`, `scan-classes.py`, `census/lock-rows.mjs` (every textbook row through the M03 lock), `P3/replay-*.jsonl` (305 saved outputs through the delivered-surface projection on three trees), `cp/cp.py` (counter-proofs), `gate/`. Suites `test:r1100-prod-fixes` (the commit's own, adjusted) and `test:r1100-review` (25 checks).

**How it was reviewed.**
- Four delegated review packages, each told to run code and not to read it: P1 safety of Option B, P2 JSON pipeline and model-call memo, P4 lineage library (Claude Opus); P3 delivered-surface text (Grok 4.7). Codex was out of quota until 12/13, and the author's own model family did not review.
- Main session: the customer's 28 cases of the day replayed on the Tencent host (new build) against what the customer had actually received (old build); 14 toxic-herb probes; a lock census over all 1,390 textbook rows; a diff of the regenerated catalog; one customer case reproduced locally with every model request captured.
- The commit's own report said 397/397 suites green. That was true and did not show any of the findings below.

**What the commit got right (kept).** On the customer's 28 cases: 28/28 dosed in both builds, P0 audit 0 in both, disease identical 27/28; a placeholder course (「XXX天」) written out as a concrete number of days 41 and 36 places → 7–8; repeated 方义 openings 3 → 0; dangling sentence ends 3 → 0; 法半夏 labelled toxic 1 → 0. The textbook-row census changed in one row, correctly: 月经后期·虚寒证 cites 《金匮要略》 温经汤 and no longer locks the catalog's 《妇人大全良方》 温经汤 (莪术、牛膝).

**What was wrong, and what was done.**
- **Its headline fix did not work on the customer's own case.** A 43-year-old woman with rheumatoid arthritis under 经方 locked 乌头汤 and still got a self-devised recipe (2 of 2). The unknown-pregnancy tier (round 17) took the textbook's 常用药 name 「川乌」 (ChP 孕妇禁用) and told the model to remove it, while the locked baseline writes 制川乌 (孕妇慎用). `baselinePreparedFormOf` (tcm-herb-identity): when the locked baseline holds a prepared form of that raw herb, the baseline's writing is what gets judged (`conception-herb-policy.server.ts`, `formula-base-herbs-barred.server.ts`). The delivered 方义 then read 「本方为自拟方。不沿用本方名…易其…」; a self-devised opening that honestly says 「本方参照X化裁」 is no longer rewritten (`SELF_COMPOSED_REFERENCE_VERBS`).
- **Option B had no boundaries around it (P1).** The owner's wording was "stop stripping the 制 prefix for pharmacopoeia-legal prepared forms, so 乌头汤 compiles with 制川乌 先煎". It is kept: a locked formula's baseline, or a main prescription the model writes itself, may contain 制川乌/制草乌 at the pharmacopoeia dose, as 制附子 always could. What was missing is in one module (`aconite-family.ts`, data `tcm-aconite-family-policy.source.json`):
  - modifications never add 制川乌/制草乌, and never add another aconite-family herb when the prescription has one (`aconiteAdditionBlocked`, in `modificationAddBlock`);
  - one aconite-family herb per prescription at finalize: the higher role stays, the rest are removed with the reason (小活络丹's baseline holds both 制川乌 and 制草乌; 制川乌 + 附子 passed before);
  - under 18 the two herbs are not dosed by the system (`minAutoDoseAgeYears`; an 8-year-old got 薏苡仁汤 with 制川乌 2 g on the Tencent probe). Removed singly like a regulated herb, a sole 君 hands over to a 臣;
  - 制川乌/制草乌 inherit 附子's 心血管病 and 老年人 caution rules (the knowledge base had only pregnancy and lactation for them);
  - the release list matches the raw name only: 生大附子 had slipped through by its canonical name 附子.
- **The second half of Option B is not implemented.** The owner also approved "a formula whose name-bearing herb is truly controlled (生川乌, 朱砂, 雄黄, 甘遂 …) is not locked". The commit did it with a build-time rule (such a formula is not compilable) and a different runtime filter that never fired: M03 still locked 朱砂安神丸, 甘遂半夏汤 and seven others, M04 then had no baseline, and 天王补心丹合朱砂安神丸 lost 天王补心丹 too (the round-19 fix undone). Both were removed. The regenerated catalog differs from round 77's only in the nine formulas where 制川乌/制草乌 are released (dose-compilable 2,872, none lost). So these formulas behave as before this round: a single lock is delivered as a self-devised recipe with the 「原方中的朱砂粉…本方未用」 note, a combination keeps its name. 25 compilable formulas have a baseline without their name-bearing herb (朱砂安神丸, 甘遂半夏汤, 乌头赤石脂丸, 大乌头桂枝汤, 痞气丸, 雄黄兑散 and obscure ones; 沙参麦冬汤 and the 萆薢 formulas are on the list only because the variety is left to the model). Doing it properly means one runtime predicate at the M03 lock for single locks, the same one delivery uses (`formulaNameIdentityHerbsMissing`), with its own census.
- **JSON and memo (P2).** Closing a truncated output's brackets is allowed only at the structured main-generation exit (`allowCompleteTruncated`); small tasks no longer adopt a length-truncated reply, and a truncated M04 proposal is not completed with empty default arrays. One malformed precaution is reported, not silently dropped. Curly-quote repair requires paired quotes at the two call sites the commit added (`pairedOnly`); the M03/M04 finalize repair keeps its 2026-08 behaviour. The retry that bypassed the model-call memo is gone: raising the temperature already makes a new key.
- **Delivered text (P3).** The commit wired the Western rationale and candidate evidence into `withoutUnrecordedCourseAndLocation`. Record-supported day counts were deleted with the onset word and clauses were left starting with 「的」 (12 of 305 saved outputs), 56 of 610 stages were no longer idempotent, and 「4个周期」 was cut to 「期」. Now: Western text judges 急性/缓慢 against the recorded course (`onsetByCourse`); TCM text keeps round 49's rule (onset wording needs the record's own words; `test:r1066-text` T16/T26 caught my first, broader version); a supported 「N天前…起病」 clause is left alone; `supportingFacts` follows the cleaned sentence. Also: the patient-claim check keeps no half sentence ending in a function word (「发热但不。」), and the efficacy line re-attaches only a general predicate (not 「精神体力通畅」).
- **Lineage library (P4): reverted to round 77.** The regenerated library took the first alias row for commentary → canon (桃核承气汤 → 桃仁承气汤, 四逆加人参汤 → 人参四逆汤), so standard names were not recognised under 经方/扶阳, and it re-pointed 胃风汤/独活汤 to 东垣's different formulas. `src/data/lineage-entries/*`, `normalize.mjs`, `book-eras.json` and the formula index are byte-identical to ca891080 again.

**Found by the gate, not by the reviewers.** My first versions of three fixes broke older pinned rules: `test:stream-safety` (「…养血安神”}」 must stay repairable in M03/M04 finalize), `test:r1066-text` (a numeric course does not license 急性起病 in TCM rationale) and `test:stage-contract` (a legacy residue 「…不适用。；；；；。」 must not become 「。。」). Each was narrowed to the call sites the commit had added, or to the exact shape. A worktree created without the LFS corpus fails `test:warm-disease-rules` for that reason only; the final gates ran in the main checkout.

**Found by the Tencent probes after the first fixed deploy (c8e1e83), fixed before the official host.** A 50-year-old man's self-devised recipe showed 「制川乌（毒性：有毒心血管病慎用）；制川乌（毒性：有毒；心血管病慎用）」. The inherited caution gave 制川乌 three parts (毒性；孕哺禁用；其他慎用). For male patients `sanitizePatientApplicableText` dropped the middle clause and left 「；；」, `stripHerbBoundaryTail` deleted both semicolons and fused the neighbours, and the rewritten tail was appended next to the damaged copy. Before, the dropped clause always carried the closing bracket, and the round-59 "drop unbalanced sentences" step hid it.
- The male filter drops a clause together with its following separator, turns the previous 「；」 into 「。」 when the dropped clause ended the sentence, and hands a closing bracket back to the previous clause.
- The residue cleanup merges semicolons between two clauses and still clears a residue that follows a sentence end.
- At delivery, a per-herb note in front of the rewritten tail is dropped when the tail covers that herb (`withoutHerbNotesSupersededByTail`), and a removal note directly followed by a per-herb note gets its 「。」 (「…出血风险）附子（毒性：…）」 read as if 附子 had been removed; this one predates the round).

**Measured.**
Tencent host, customer request shape, paced under the 60-per-10-minutes limit, forced regeneration.

| The customer's 28 cases of 12/8 | What they received (7a8fbfb) | 17073113 | Fixed (c8e1e83) |
|---|---|---|---|
| Dosed | every prescribed chain | 28/28 | 28/28 |
| Locked in M03, delivered as a self-devised recipe | 2 | 2 | 0 |
| Placeholder course written as a concrete number of days (M03 + M04 places) | 41 + 36 | 8 + 8 | 7 + 7 |
| P0 audit (dose over ChP, over 2×, 十八反十九畏 incl. 加减, pregnancy, child-toxic, organ, anticoagulant blood movers) | 0 | 0 | 0 |

- Fixed vs 17073113 on those 28: gate result 28/28 identical, disease 27/28, syndrome 27/28. The 乌头汤 case is 乌头汤 with 制川乌 3 g; its sibling request locked 薏苡仁汤 and the model itself left 川乌 out (stated in the 方义).
- **Toxic-herb probes (14, final build fd1476c):** 14/14 dosed. 乌头汤, 乌头桂枝汤 and 乌头汤合二陈汤 carry 制川乌 3 g with 先煎 (the 十八反 半夏 removed with the reason); the pregnant patient and the 8-year-old get no aconite; one self-devised recipe has 制川乌 as co-chief; every caution note is single and well-formed.
- **Customer 10:** every stage 200, all dosed, no red flag, disease and syndrome as the standard answers (病历10 阳盛血热证, as before), on c8e1e83 and again on fd1476c.
- **Special populations (24):** 24/24 dosed (22 on c8e1e83, the two lost to this machine's network rerun on fd1476c), must-avoid herbs 0, red-flag results as in round 77.
- **Lineage (11 production probes of round 77, final build):** 11/11 dosed; the gold school formula in 6 of 8 fit cases (肾气丸, 四逆汤, 潜阳丹, 苓桂术甘汤, 左金丸, 玉女煎).
- **Textbook-row lock census (1,390 rows):** one row differs from round 77 (月经后期·虚寒证, above).
- **Delivered-surface replay (305 saved outputs; round 77 / 17073113 / fixed):** non-idempotent stages 3 / 56 / 2; clauses left starting with 「的」 0 / 12 / 0; onset wording removed 9 / 100 / 23 (the extra 14 are placeholder-course or mismatched Western text, which is the intent).
- **Gate on fd1476cd:** lint, 398 suites, fresh-artifact suites, typecheck.

**Counter-proofs.** 42 mutations (`cp/cp.py`, plus a catalog swap for 5.7), all caught after four were corrected: one was equivalent (the dropping code it relied on was gone), one targeted the wrong suite, two did not apply.

**Decisions taken here that the owner may want to change.**
- 制川乌/制草乌 are not auto-dosed under 18 (`minAutoDoseAgeYears: 18` in the policy file; one number).
- One aconite-family herb per prescription, also when the original formula has two (小活络丹 keeps 制川乌).
- Modifications never add 制川乌/制草乌; a main prescription may contain them.
- Adults now get 制川乌 (1.5–3 g, 先煎) in 乌头汤, 薏苡仁汤, 小活络丹, 大活络丹, 乌头桂枝汤 and four more formulas when M03 locks them, and the model may write it into a self-devised main prescription (one probe did). This is Option B as decided.
- The "do not lock" half of Option B is open (above).

**Left as is.**
- 清热通络 is dropped whole when 化热 is withdrawn from a cold syndrome; 痹证（行痹）'s food-therapy card is empty (P3 notes).
- Patients on warfarin, with CKD or AV block still get 制附子 with caution notes (as before this round).
- A numeric dose written without a unit is still read as grams (P2 note).
- `scopedDirectionNames` prefers the school's own book when two of its books hold the formula (the commit's change, kept).

**In production.**
fd1476cd on both hosts (tag `20261208-fd1476c-prebuilt`); `origin/main` carries it plus this documentation commit.
- **Tencent test host (82.156.128.153):** c8e1e838 at 14:28 UTC, then fd1476cd at 15:56 UTC, on top of the other session's 17073113. Same release directory and `20260927-dsrepair` override, test DeepSeek key unchanged. `verify:deployed-image` passed both times; `regress:prod-smoke` 0 failures (fd1476cd: M03 P95 9.4 s, M04 P95 10.4 s, mostly memo replays).
- **Official host (182.92.85.54):** fd1476cd at 16:28 UTC (00:28 Beijing on 12/9), through `scripts/deploy/deploy-green-inplace-prebuilt.sh` with the official parameters (`~/runlogs/r1018/work/r1100/deploy/deploy-official.sh`; seed `releases/20261207-7a8fbfb-prebuilt`, `release-ops/official.override.yml`, runtime env and its production DeepSeek key untouched). `current` points at `releases/20261208-fd1476c-prebuilt`. This puts rounds 77 and 78 and the other session's commit on the official host in one step; it had 7a8fbfb.
  - `verify:deployed-image` passed (commit, digest, strictReady, qwen and deepseek live). `regress:prod-smoke` 0 failures; its P95 (M03 22.6 s, M04 21.2 s) is the first sample after the container start, the next three were about 5 s and 11 s.
  - Customer's 10 standard cases on hospital-b (forced regeneration): every stage 200, all dosed, no red flag, disease and syndrome as the standard answers, P0 audit 0, no error line in the container log.
  - Server-side stage times from the official nginx log: the old build on the customer's own traffic of 12/8 — diagnose p50 16.6 s / p90 26.1 s, prescribe 21.1 / 25.8 s; the new build on our forced probes — diagnose 13.7 / 16.8 s, prescribe 17.1 / 20.6 s.
  - Rollback: image `tcm-cdss:20261207-7a8fbfb-prebuilt` with the compose backup in the new release directory, and point `current` back to `releases/20261207-7a8fbfb-prebuilt`.
- **Gate:** three full runs on main the same evening (c8e1e838, 2d1d80e1 with one failure, fd1476cd green).
- **Building next to other sessions:** two temporary 3 GB zram devices; prebuild 4–7 minutes with `node_modules` and `src/data` bind-mounted (`prebuild-bind2.sh`). The upload to the official host took about 30 minutes from this machine (rounds 77–78 changed most large data files).

