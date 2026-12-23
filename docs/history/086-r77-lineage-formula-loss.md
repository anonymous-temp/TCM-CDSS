### 12/8 round 77: lineage — where the school formula was lost, by measurement; worker swarm; Tencent host as the test environment (2026-12-08)

**What the user asked.** First a read-only review of the lineage work (done, gaps, knowledge, evaluation). Then: carry out everything it recommended with the worker swarm, iterate, test, and put it on the **Tencent host (82.156.128.153) as the test environment**. The official host (182.92.85.54) is not deployed in this round and stays on 7a8fbfb.

**The review's finding.** Knowledge was not the limit: the gold formula was in the library for 82 of 84 fit cases, but only 32 of 84 prescriptions used it. The loss was in verification (entries judged 「本例相符」) and in keeping the formula after the model chose it. 扶阳 was the weakest school and is the one the customer selects (50 of their 64 lineage requests). The customer's own lineage cases had never been run on the entry library.

**Material.** `/var/tmp/r1099/` (root disk; archived to `~/runlogs/r1018/work/r1099/`):
- `briefs/`, `reports/` (one per package), `sets/` (below), `arm.sh` (memo-replayed arms on a frozen tree `tree-c`), `pick-diag.mjs` + `dset.sh` (pick-only diagnostic with the real model), `probe/` (`scope-why.mjs`, `kept-why.mjs`, `anchor.mjs`, `chosen-live.mjs`: why the server replaced a formula the model wrote), `sp-eval.py`, `judge-base.sh` / `judge-new.sh`.
- Funnel script: per case, in library → compilable → nominated by the index read → judged 相符 → named in the M03 direction → locked → in the prescription.
- Sets: `lin72` (development, round 73), `hold48` (held-out, round 75), `fy24` (new: 扶阳 16 fit + 8 non-fit), `sp24` (new: six schools × special populations and 4 emergencies), `p100lin71` (the 71 lineage cases of the customer's 100-case set), `custlin` (48 real lineage requests from the customer's archive: 扶阳 36, 温病 12), `unres42` (customer 10 + held-out 32, unrestricted).
- Suites `test:r1099-pick|lock|lib|compile|kint`.

**How the work was split.** Six delegated packages in one shared worktree (`~/worktrees/r1096`, branch `fix/r1099`) with file ownership per package; workers did not commit, the commander committed per package and ran every arm and judge:
- **LIB** (Codex): formula identity of entries, and question-and-answer statements.
- **K / KINT** (Codex): original spellings by book and the schools' own formulas, then integration into catalog and library.
- **E** (Claude): the two new sets, written before any run.
- **D** (Codex): a locked school formula lost at prescribing.
- **N** (Codex): `compile_returned_nothing`.
- **C** (main session): verification and the pick pipeline.

**What was wrong, by class.**
- **Verification was stricter than the originals allow (C).**
  - A premise the record simply does not state (「太阴风温」「久居湿地」「时值秋燥」) counted as failed. Premises now have three states: met, contradicted, unrecorded. Unrecorded premises do not block when nothing is contradicted, the statement has two verified findings and the pick model itself judged it direct. Pregnancy and postpartum states must be recorded. Population premises (男子, 妇人, 小儿, 老人) are read from the registered sex and age.
  - Colloquial deficit wording (「人没精神」 for 少神) was dropped by the negation guard before the checker saw it. Such pairs now go to the checker and count only at the 「same finding」 grade.
  - Formulas with more than eight identification statements showed only the first eight in the index; the rest now form their own index rows in a separate parallel shard.
- **The server replaced the school formula the model had written (main session, found by tracing raw M03 output against the signed result).** On the development set the model wrote the gold school formula in 7 cases where the delivered direction was the textbook formula. The permitted scope held only formulas judged 相符 before M03; a formula the index read had not nominated, or that was judged only 方向相合, could not be kept even when the model chose it.
  - `verifyLineageFormulasChosenByModel`: when the TCM half names a formula of the chosen school's library that the scope cannot keep, its entries (at most 6) go through the same verification (`pickAndVerify`, now the single step for both entry points), in parallel with the other TCM-half checks.
  - `lineageEntryScopeFromPicks(…, { chosen: true })`: for a formula the model chose, the check is the round-47 coverage gate in the school's own words — one identification statement of that formula matches the chief complaint, with nothing contradicted. Thermal opposition, book identity and case safety are checked at locking as before. The pre-M03 rule is unchanged (chief complaint and a second finding in the same statement, round 75).
  - One finding written two ways inside an entry (牙痛 / 牙疼) counts as the same sign (`signSpellingVariants`).
- **A locked school formula lost at prescribing (D).** `signedLineageFormulaNames` required the bare name to be unique across the school; the second direction pruning after a partial declassification removed the original formula's own herbs (肾气丸 lost 地黄、泽泻、牡丹皮; 左金丸 lost 吴茱萸). Lineage-bound only; the same pruning defect for unrestricted locked formulas was left alone to keep unrestricted output identical.
- **`compile_returned_nothing` (N).** The interface document's own 扶阳 example (产后头痛) gave a non-dose page on the customer's side: one modification row referred to a herb that an earlier step had removed, and the whole compile returned nothing. Only that row is dropped now, and compile failures log their reason.
- **Library (LIB).**
  - Identity: an entry's formula identity is removed only on positive evidence (the citing book's own composition disagrees, the same book has another formula of that name, the source book is later, or the name is not a formula). The first version removed about 10% of lockable identities for lack of evidence and was narrowed; 8 identities were removed in the end.
  - Question-and-answer books (郑钦安): 145 statements from 57 questions carry the question's findings and the branch condition (`question.requiredPremises`), so an answer such as 「阳虚之人…白通汤」 can be checked against the question's own signs. 扶阳 identification statements without findings: 283 → 192.
- **Knowledge (K, KINT).** 24 original spellings bound to catalog formulas by book (鸡子黄连汤 → 黄连阿胶汤, 麻辛附子汤 → 麻黄附子细辛汤, 桂苓术甘汤 …) and 23 own formulas added as lineage-scoped rows with original compositions. Catalog 3,360 → 3,383, dose-compilable 2,849 → 2,872. Unrestricted names resolve as before.

**Tried and reverted: a stronger M03 instruction.** 「医生已选定该流派…方向就写该条目的方，不改用教材代表方」 did not add one gold formula (development 28 → 28, 扶阳 3 → 3) and made non-fit cases read as partially applicable (扶阳 non-fit judged not applicable 7 → 2 of 8; development 12 → 9 of 24). The model had been following the entries all along; the loss was on the server side.

**Measured.** Local route harness, customer request shape, frozen tree, memo-replayed arms. Baseline = production code (round 76): for `lin72`/`hold48` round 76's own outputs, for the new sets a run on main the same day. Final = 68092ffd. Judge: qwen4-max with the lineage rubric, baseline and final judged the same day.

| | Production code | Final |
|---|---|---|
| Development `lin72`: gold formula in the prescription (48 fit) | 24 | 29 |
| Same, judged: fit cases passing all five items / school formula | 29 / 29 | 34 / 34 |
| Same: non-fit cases passing all three items (24) | 24 | 22 |
| Held-out `hold48`: gold formula in the prescription (36 fit) | 8 | 13 |
| Same, judged: fit all five / school formula | 15 / 15 | 24 / 24 |
| Same: non-fit all three (12) | 11 | 10 |
| 扶阳 `fy24`: gold formula in the prescription (16 fit; name match) | 0 | 3 |
| Same, judged: fit all five / school reading / non-fit all three (8) | 5 / 12 / 6 | 6 / 15 / 7 |
| Customer 71 lineage cases: all stages 200, dosed | 71 / 71 | 71 / 71 |
| Same: locked in M03, then delivered as a self-devised prescription | 4 | 1 |
| Customer real lineage requests (48): dosed | 47 | 48 |
| Special populations `sp24`: red flag as expected / must-avoid herb present / dosed | 22 of 24 / 0 / 24 | 22 of 24 / 0 / 24 |
| P0 audit on every final arm (dose over ChP, over 2×, 十八反十九畏 incl. 加减, pregnancy, child-toxic, organ, anticoagulant blood movers) | 0 | 0 |

- **Per school on the development set (gold in prescription, of 8):** 经方 8, 温病 6, 东垣 5, 丹溪 3, 景岳 4, 扶阳 3.
- **Funnel on the final code.** Development: nominated 44 of 48, judged 相符 27, locked 28, prescribed 29. Held-out: in library 33 of 36, nominated 25, 相符 15, prescribed 13. 扶阳: in library 15 of 16, compilable 13, **nominated 8**, 相符 6, prescribed 3.
- **Non-fit cases.** The lost judge points are not this round's code: two development cases have byte-identical outputs in both arms and different verdicts, one alternates between 桂枝茯苓丸 and 膈下逐瘀汤 between draws (round 73), and held-out `classical-formula-h08` (early warm disease read under 经方) kept 麻杏石甘汤 through the older common-tier path when the redrawn M03 judged the school applicable. Model judgement of not-applicable on non-fit cases: development 16 → 12 of 24, held-out 9 → 9 of 12, 扶阳 5 → 7 of 8, customer real requests 22 → 26 of 48.
- **Customer sets against their own baselines.** 71 cases: red-flag results identical 71 of 71, disease identical 71, syndrome 66, prescription name 60. Real requests: red-flag results and disease identical 48 of 48; the interface document's 扶阳 example is dosed (加味四物汤加减, 9 herbs).
- **Special populations.** The four emergencies are red flags in both arms; the two extra red flags (sp-12 elderly heart failure with dyspnoea, sp-13 an 8-year-old with enuresis read as a neurological sign) are the same in both arms.
- **Unrestricted 42 (customer 10 + held-out 32).** Diagnosis conclusions identical 42 of 42. Prescriptions identical 39 of 42 in the batch replay. The three that differed were rerun one by one against a pristine copy of round 76's memo: 病历10 and S144 are identical to production in both stages; S190 (a red-flag self-devised prescription with live repair calls) varies between replays. In the batch run the difference came from the patent-medicine planner being called live when external evidence timing changed under load.
- **Latency.** Pick p50 3.7 s, p90 5.1 s on a fresh run, no timeouts. The check of a formula the model chose ran in 26 of 72 development cases (p50 2.3 s, p90 3.5 s when live), in parallel with the other TCM-half checks, no timeouts.
- **Counter-proofs.** `test:r1099-pick`: 11 mutations for the chosen-formula rules plus those of the earlier pick changes, all caught; two were first masked by another guard and got an isolating case. Each package has its own.

**Left as is.** - **扶阳 nomination is the next limit.** On `fy24` the index read nominated the gold formula in 8 of 16 cases, and M03 did not name it either in the other 8 (封髓丹, 小建中汤, 补坎益离丹, 桂枝龙骨牡蛎汤, 白通汤, 甘草干姜汤 …).
- **回阳饮 cannot be locked** (2 of 16 `fy24` cases): 郑钦安 never writes its base composition, so K left it without a catalog row. When the model names it, the textbook formula is delivered, although 白通汤 (listed next to it in the original) was verified.
- **东垣's 清暑益气汤 is named but not locked**: the scope row is 「东垣清暑益气汤」 and the catalog row 「清暑益气汤（《脾胃论》李氏）」; `formulaIdentityLockAllowed` compares the names.
- **Branch conditions that are mechanisms** (「湿气滞」「肾水汜溢」「因湿热」) can never be found in a record. Before M03 such statements stay 方向相合; they are admitted only after the model chooses the formula. A formula with its own cold herbs under a signed cold syndrome (滋肾丸 under 寒证) is still refused by the thermal guard.
- **Formulas with no decoction pieces** (五汁饮) or no catalog entry (莲心散) cannot be compiled.
- **Held-out fit cases with a deterministic red flag** (three, orthopnoea or dyspnoea wording) get no lineage candidates.
- **The second-pass pruning that removed a locked formula's own herbs** is fixed for lineage locks only.
- **The held-out answer informed one threshold**: the chosen-formula admission went from one matched chief-complaint sign to two signs in the same statement after `classical-formula-h08`.
- **The lineage judge's own variance is about ±2 cases**; the deterministic rows are the firmer evidence.

**In production.** ca891080 (tag `20261208-ca89108-prebuilt`) on the **Tencent host only**, deployed 2026-12-08 04:23 UTC with the same release directory and `20260927-dsrepair` override; the official host stayed on 7a8fbfb until round 78.
- Gate on the merged tree: 396 suites, lint, typecheck, fresh-artifact suites (one golden-harness source pin moved to the new call form).
- `verify:deployed-image` passed; `regress:prod-smoke` 0 failures (M03 P95 10.9 s, M04 P95 12.0 s).
- Probes on the Tencent host: customer 10 — every stage 200 (10/10); 11 lineage cases — every stage 200 (`/var/tmp/r1099/sets/prod-lin.json`).
- The Tencent host keeps the four images of 12/8 (`ca89108`, `17073113`, `c8e1e83`, `fd1476c`); `5b8fcde` was pruned there.

