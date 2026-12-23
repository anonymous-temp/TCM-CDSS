### 11/29 round 66: the plan to stop patching — what each part measured, what shipped (2026-11-29)

**Why this round.** The user's direction after round 65:
- frequent patching keeps bringing new problems, so solve by structure and AI;
- the D001–D100 simulated set is not rerun routinely;
- the customer's historical records and the real records collected from the web are the main test material;
- whatever only a stronger or trained model can fix is reported, not patched. Training is a separate, later item.

The plan had five parts: (0) a bounded thinking-effort test, (A) no prescription redraw on wording-only releases, (B) offline textbook tables the model chooses from, (C) one judgment generating the pathogenesis columns, (D) removals and speedups. Material: `~/runlogs/r1018/work/r1088/` (`sets/` dev and sealed sets, `arm.sh`, `judge.sh`, `mods-metrics.mjs`, `probe/`, `cp/`, `out/`, `judge/`); worker briefs and logs `/var/tmp/r1088/`. Suites `test:r1088-main|b1|b2`.

**Test sets (`sets/build-sets.py`, seed 20261129).** Customer history: evaluation/standard/retest 90, real outpatient 65, API archive 161, their 100-case set 100. Web real: 144 primary-care + 40 public cases, de-duplicated against customer records. Sealed (not opened before release): one third of the web real records (61, red flags stratified) + 20 of the customer's real outpatient records. Development core `dev-core.json` = evaluation 90 + real 45 + web 123.

**0 — thinking effort: measured, not adopted.** DeepSeek has no adaptive mode and no reasoning-token cap (`none/low/high/max` only). An experimental switch put `low` on the TCM half's first DeepSeek call only. On 24 hard dev records (reviewer-flagged TCM diagnosis errors): diagnosis median 17.6 → 58.1 s, P90 22 → 71 s (reasoning 3–12k tokens even at `low`), no extra format failures; qwen4-max: 中医诊断 fails 16 → 10, 诊断依据 8 → 5, 病机 19 → 15. The quality gain is real; the latency is far over the +4–5 s acceptance line, so the switch was removed. This is the measured evidence for "the model's judgment, not the code, is the limit" on hard cases.

**A — the prescription prompt carries the diagnosis's conclusions, not its prose (`m04-prompt-decision-view.ts`).**
- The M03 block in the M04 prompt is now disease, syndrome, secondary, locked formula and direction, principle and method, sub-therapies, location/nature items, chain (node id, patient fact, pathogenesis, therapy direction), lineage, Western name and its facts. Rationales, differentials, pending items, axis reasons/basis, overall pathogenesis, management are no longer in it.
- The derived blocks that must match the contract (high-impact directions, KB shortlist, formula retrieval, treatment candidates) still read the full signed M03. The prescribe-time formula retrieval no longer recalls by differential syndromes (they are not this patient's syndrome).
- Measured on round 65's paired arms: in 440 of 548 records the disease/syndrome/secondary/lock were identical and the herbs still changed in 277. On the dev records, wording-only edits to the signed M03 changed the M04 prompt in 100% of records on the old code and 0% on the new.
- `model_call_memo_miss` telemetry: on a primary-generation miss, the prompt is split into its 【…】 sections and compared with the last call for the same record (record inputs only, no build); the log names the sections that changed (HMAC digests, no content). Routes register the record via `setModelCallMemoRecordRef`.

**B2 — 《中药学》【应用】 as structured evidence for modifications (`tcm-herb-application-indications.json`, `herb-application-indications.ts`, `herb-application-fit.ts`, `m04-modification-authoring.server.ts`).**
- A worker split the applications of 430 herbs into 1,210 entries and 2,291 「证候 + 主治表现」 uses, every string verbatim with its line.
- The modification author gets a candidate list per recorded finding (herbs whose textbook use names that finding under a pattern compatible with the case; toxic, in-formula and dose-less herbs excluded), and each existing row and each new row sent to the cross-vendor review carries the herb's uses as 「证候：主治」 lines. `CDSS_M04_MODIFICATION_TEXTBOOK_GROUNDING=false` turns it off.
- **Main symptoms with no herb aimed at them count as addable** (rule 2b of the author prompt). The largest 随症加减 failure class in every arm was "empty or fewer than two" (about 21 of 27 judge failures on the 135 customer records), e.g. 银翘散 with nothing for a recorded 头痛. The customer's 10.26 note and precedent 9 count reinforcing a main symptom as right and "addable findings but no row" as wrong; the old rule only allowed a main-symptom row when the first method item was weak.
- **No server verdicts.** Replaying the literal check over round 65's 913 delivered rows: 69% "not mentioned" (mostly wording: 纳差／食少, 大便溏薄／溏泻) and most of the 95 "wrong pattern" rows were literal misses (胃热／胃火, 脾胃虚弱／脾胃气滞). A hard block would have removed many correct rows, so the model judges with the evidence.

**Measured and not adopted.**
- **C, pathogenesis columns written in the same call as the rationale** (columns block in the final-rationale outline, server-validated). On 200 saved outputs the columns were valid for 69 of 79 adopted rationales, but a blind qwen4-max A/B on the 35 that differed preferred the existing columns 30 to 1 (errors 90 vs 39): governed-location checks dropped 卫表 and 膝, the element check dropped 脾虚/津亏 that the rationale states, and one quote per item was thinner than today's basis. Code removed.
- **B1, textbook syndrome mechanisms in the rationale writer** (`tcm-syndrome-mechanisms.json`: 996 of 2,495 rows from row analyses and 《中医食疗学》【证机概要】, 112 of 121 《中医诊断学》 syndromes). Blind A/B on 89 differing rationale pairs: 38 vs 30 with 21 ties, errors 246 vs 250, invalid JSON 2 → 8. Not wired; the table and lookup module stay (tested, unused at runtime).
- **B3, differential typical manifestations from the textbook's own differential paragraphs**: only 24 of 1,310 paragraphs split cleanly into "the other disease … 而本病 …", some splits come out reversed. Not done.
- **C2, Western 待查 vs basis**: 9 inconsistencies in 551 outputs by a rough scan, several defensible. Not changed.
- **D speedups**: the final review and the final function selection both write herb function text; running them in parallel saves about 2 s but the projection renames herbs between the two, so name-keyed choices no longer match. Not done.

**Also found and fixed:** the final-rationale prompt carried the server's snapshot key (it hashes the case id and the signing context), so a new case id or any code change rewrote both rationales; on the paired arms, pathogenesis and method were identical and the rationales differed in 36 of 43. The key is no longer sent to the model (`test:r1088-main` 6.1).

**Measured (local route harness, customer request shape, memo-replayed paired arms on the same day; qwen4-max with `r1069/judge-accept.mjs`, minor counted as pass).**
- Development core 258 (customer evaluation/standard/retest 90 + real outpatient 45 + web real 123), production code vs this round:
  - P0 audit 0 on every check in every arm; dosed 257 → 258 (e05-08 had timed out to no candidate).
  - Modifications: textbook-indicated rows (literal check, offline only) 13.4% → 21.3% with A + B2, 17.8% with 2b; customer-named incidental sedatives 14 → 9; class scan total 103 → 95.
- qwen on the 135 customer records: total failures 130 (production code) / 124 (A only) / 126 (A + B2) / **121 (A + B2 + 2b)**; records with no failure 60 / 62 / 61 / **66**; 随症加减 27 / 26 / 29 / 27; 出处方义 12 / 6 / 5 / 6.
- **Judge noise on identical text is about ±6 failures per item at n = 135** (TCM differentials 10 / 7 / 4 and pathogenesis 28 / 34 / 34 on diagnosis output that is byte-identical across the arms). Differences smaller than that are not results.
- Sealed set (81, not opened before this point), production code / A + B2 / A + B2 + 2b (the shipped code):
  - total failures 136 / 140 / 142, records with no failure 21 / 20 / 21; 随症加减 22 / 29 / 22; prescriptions with fewer than two modification conditions 33 → 29, with none 26 → 20;
  - P0 audit 0 on every check, 80/81 dosed in every arm (W-w40 is a non-dose page in all three);
  - **the M03 conclusions (disease, syndrome, secondary, Western name) were identical in all 81 records across the three arms**, so 中医诊断 20 / 19 / 22 and 诊断依据 8 / 10 / 11 are the judge;
  - the M04 items moved because the prompt change redraws M04 once: 出处方义 9 / 9 / 14, 配伍 6 / 4 / 8, 选方 5 / 5 / 2. The new 出处方义 failures read as model-written 方义 claims (a 固冲摄血 claim with no such herb, wrong herb properties, 茯苓 「固摄」), plus one older wording class: the 「去桔梗：《中药学》…」 removal note for a herb taken out of the draft reads as if the base formula had it.
- **Conclusion: on the judge this round is neutral** (development 130 → 121, sealed 136 → 142, both inside the noise). What shipped is structural: wording-only releases no longer redraw prescriptions, misses are attributed, and modifications see textbook evidence and fill main symptoms the formula leaves uncovered. The thinking experiment is the evidence that the remaining diagnosis errors on hard records need a stronger model, not more rules.

**In production (b2588bf9, tag `20261129-b2588bf-prebuilt`, deployed 2026-11-29 14:47 UTC; same release directory and `20260927-dsrepair` override).**
- **Gate and verification.** On b2588bf9: lint, 374 deterministic suites (incl. `test:r1088-main|b1|b2`), fresh-artifact suites and typecheck green; 18 counter-proofs in `r1088/cp/`, all caught (M4 is caught by 1.3; M19/M20 were run one by one). `verify:deployed-image` passed (commit, digest, strictReady, both families); `regress:prod-smoke` 0 failures (M03 P95 13.8 s, M04 P95 22.0 s).
- **Customer 10 on hospital-b** (follow-up skipped): every stage 200, all dosed, no red flag, disease and syndrome as the standard answers (病历10 阳盛血热证, as before), 2–3 modification conditions in every case. M04 median 24.8 s (19–29 s; 病历9 70 s with a repair round).
- `model_call_memo_miss` lines appear in the container log as designed (first visits report `firstSeen: true`).
- **Rollback.** Image `tcm-cdss:20261129-6f9198b-prebuilt` with the compose backup in the release directory; the modification evidence alone: `CDSS_M04_MODIFICATION_TEXTBOOK_GROUNDING=false` in the override. Container log before the replacement: `~/telemetry-archive/container-pre-b2588bf-*.log.gz` on the host.
- **Not pushed.** b2588bf9 and the round-65 commits before it are local.
- **Local build.** About three minutes on the root filesystem with a temporary 3 GB zram device (removed afterwards); the tracked tree must be clean, so a CLAUDE.md edit has to wait until after the prebuild.

**Left as is.**
- Hard-record TCM diagnosis (single-element names where the analysis shows two, 外感风邪证 for sparse colds, wrong disease on unusual records): the thinking experiment shows a stronger model fixes part of it; rules do not.
- 病机 stays the weakest judged item (about 75% on the customer records, 55% on the sealed set).
- M04 latency is above the 15 s working target; the serial small tasks after the main call (final review, modification authoring, final herb functions) make up most of it.
- The 「去X：《中药学》…」 removal note wording reads as if the base formula had the herb.
- The acceptance-endpoint draft (`r1073/验收终点建议（草稿，供用户定）.md`) is still the user's to raise with the customer.

