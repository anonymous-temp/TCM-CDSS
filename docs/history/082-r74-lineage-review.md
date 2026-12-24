### 12/6 round 74: the lineage library reviewed end to end, its gaps closed, lineage on by default in production (2026-12-06)

**What the user asked.** Finish round 73's gaps; check whether the entry library still has gaps, whether it was parsed correctly, whether every parsed field is used, and whether calls are triggered as intended; decide with data whether decision RAG, an inverted index, reranking, vector retrieval or a decision model should be added; review every technical point and fix what is rough; then ship with lineage on by default (customer calls with `unrestricted` must not change). Material: `~/runlogs/r1018/work/r1095/` (`PLAN.md`; `probe/` — `lib-audit.py`, `pick-debug.mjs`, `vector-recall.mjs`, `dump-prompts.mjs` (preload that writes every model request and response); `cp/cp.py` + `snap.sh`; `arm.sh`; `sets/`; `judge/`; `deploy/`). Arm outputs, memos and logs are in `/var/tmp/r1094x` (root disk). Suite `test:r1095-lineage-review` (27 checks; 40 mutations in `cp/cp.py`, all caught).

**Library audit (what was parsed wrong, by class).**
- **A transcription error in the source corpora.** The local classical corpora were converted to simplified characters with OpenCC's Taiwan/Hong Kong phrase tables, which turned 「脚气」 into 「香港脚」; GB/T 15657 lists 「香港脚」 as an alias of 脚湿气 (tinea pedis), so leg-oedema passages were normalised to tinea. 363 places in the library, 33 catalog indications, 1,068 classic-evidence excerpts. One table (`classical-text-transcription-fixes.source.json`) and one function (`classical-text-transcription.ts`) now serve the library build, the classic-evidence index and its full-scan cross-check; the Python catalog build reads the same table. Modern standards and raw corpora are untouched.
- **Quotes** kept corpus line breaks and format marks (「属性：」, `\x`); `displayQuote` strips them. Works carry `sourceType` (`classic`/`commentary`/`cases`/`compilation`/`critique`/`cited`); critiques (《医贯砭》, 《景岳全书发挥》) are labelled.
- **Negative conditions** (「无汗」「不恶寒」「阳明证不见」「无外感可据」) are stored in their positive form (`lineageNegativeTerm`; suffix lists in `lineage-entry-recall-lexicon.source.json`).
- **Rebuttals** (role 相反) no longer count as identification statements; the prompt labels speakers (转引《X》, 注家) and rebuttals.
- **Formulas discussed under many diseases** are split into entries by disease (up to 16 groups), so a statement such as 丹溪 「劳嗽，宜四物汤加竹沥、姜汁」 is no longer cut by the 14-statement cap; disease-only statements take the disease as their condition; single-formula case narratives in the school's own books become identification statements (东垣 半夏白术天麻汤 from the 范天騋 case).
- **Formula identity by book.** An entry whose book has its own catalog row for a formula now points to that row (东垣 润肠丸 → 「润肠丸〔《脾胃论》·肠燥便秘〕」; 清暑益气汤《内外伤辨惑论》). Full names guessed by adding a suffix are not linked (《温疫论》「养荣」 is not 《三因方》人参养荣汤). `registry/book-eras.json` dates six later anthologies that are catalog sources but not ingested texts (《杂病源流犀烛》/《沈氏尊生书》 1773, 《医方集解》 1682 …); the chronology rule uses those dates only when the earlier book has its own catalog row (《东垣试效方》's 润肠丸 had been filed under the Qing 沈氏 formula). A first version applied the dates generally and stripped the catalog identity from 100+ positions whose formula 《医方集解》 merely reprints; narrowed.

**Field usefulness.** Read at runtime: `title`, `formulas`, `diseases`, `patterns`, `signs`, `positions`, `aspect`, `tier`, `support`, `tags`; per position `part`, `says`, `signs`, `neg`, `when`, `except`, `quote`, `book`, `sec`, `spk`, `role`. Build-time or traceability only: `methods`, `cases`, `kind`, `act` (the action is already in `says`/`quote`), `origin`, `workId`, `line`.

**Calls and triggers.** `lineage_entry_pick` telemetry now carries pair outcomes (literal / paraphrase / conflict / sign not in entry / quote not in record …), `lineage_entry_question_hint` and `lineage_formula_advice` record whether hints and M04 advice were produced. M02 prefetches only the index read (it used to run the full pick, which needs the facts layer). A pick whose JSON failed to parse is removed from the model-call memo instead of being replayed. The lexical channel cost 0.7–1.3 s per call in uncached disease normalisation and synonym lookups; a bounded memo brings it to tens of milliseconds.

**Retrieval techniques, measured rather than assumed.**
- **Vector retrieval:** DashScope `text-embedding-v4` over the six schools' formula index lines, 48 fit cases: gold formula in the top 8 / 16 / 32 = 16 / 26 / 29, against 40 for the model's index read; the union adds nothing (40). Not adopted.
- **Inverted index:** the linear scan was not the cost (normalisation was); not needed.
- **Decision RAG:** the pipeline already is one (model reads the index → model picks with pairs of [sign, verbatim quote] → server verifies → closed-set lock). The losses were in verification and data coverage, fixed above.
- **Learned reranker or decision model:** needs labelled data and training; not done.

**Lock and prescription.**
- A school formula whose warmth/coldness opposes the signed syndrome, or a formula without any exterior-releasing herb for an exterior syndrome, is not locked (`lineageFormulaOpposesSignedSyndrome`).
- M04 accepts the signed lineage lock instead of re-checking catalog indications (潜阳丹 had been stripped to 自拟方 at prescribing).
- Among several matching entries the school's own formulas come first; 「所治即主诉」 needs one matching quote from the chief complaint or the first sentence of the present history.
- **Book-qualified lock.** When the bare name resolves to another book's same-name formula but the entry's book has its own catalog row, the lock is written 「润肠丸（《脾胃论》）」; the M04 baseline and `formulaNames` binding resolve by that book, and display fields drop the book (`formulaNameWithoutBook`, `withoutBookQualifiedLockNamesInDisplay`). The prescription then uses 东垣's herbs (大黄、当归、羌活、桃仁、火麻仁) where it used to use 沈氏's. **Left:** the prescription stage still re-checks coverage by bare name in `restoreGovernedFormulaIdentity`, so such a prescription is delivered as 「润肠丸加减」 with source 《脾胃论》 but as a declassified (reference-formula) candidate, not a locked one.

**Two rough spots outside the library.**
- **「策略身份」 in every structured prompt.** Since round 47 `structuredSystemPrompt` appended a hash of seven governed data files. Any change to one of them (this round: the lineage card file) changed every M03/M04 prompt and made the model-call memo miss, so every record redrew after a release. Removed from prompts; it stays in the stage-result fingerprint.
- **Herb evidence labels.** Herbs of a formula whose source is `classic_text` (national classic catalog or the original book) were labelled 「病例内推理」 because the round-15 rule read only `kb_entry`; 22 of 72 lineage prescriptions, 173 herbs. They now carry the formula's source.

**Measured** (local route harness, customer request shape).
- **Unrestricted requests (customer 10 + held-out 32), production code vs this round, replaying the same model calls** (the production copy had the prompt-identity line removed too, so prompts are comparable): disease, syndrome, secondary syndrome, Western name and lock identical 42/42; 治法 41/42; formula name 41/42; herb set 38/42; doses 35/42. The differences come from 11 calls the first run had not stored, which were drawn again. With identical inputs the M02 prompts are byte-identical between the versions (`dump-prompts.mjs`).
- **72-case lineage set** (same set as round 73): gold formula in the prescription 28 → 27 of 48 (new5 → this round; noise level), in the M03 direction 29 → 29; non-fit cases judged not applicable 9 → 7, partial 15 → 17; all 72 dosed. 东垣 润肠丸 now prescribed with 东垣's herbs (the round-73 "hit" was 沈氏's same-name formula).
- qwen4-max lineage judge (v2 panel): fit cases passing all five items 32/48 (new5) → 30/48 (this round), school formula 33 → 30, reading 43 → 43; non-fit cases passing all three items 23 → 22/24, honest about fit 24/24. Within the judge's ±2 variance.
- Gate: 384 suites, lint, typecheck, fresh-artifact suites green.

**In production.** Not deployed on its own; it went out with round 75 as 5176f34b (next section).

**Left as is** (the first three were done in round 75).
- Identity binding of book-qualified locks through M04 (`restoreGovernedFormulaIdentity` and the coverage re-checks resolve by bare name).
- 半夏白术天麻汤《脾胃论》 has no catalog row, so 东垣's version cannot be locked; the textbook 《医学心悟》 version is delivered.
- 姜桂汤 (two herbs) is still rewritten by the M04 model into a self-devised formula in some draws.
- One 景岳 entry for 润肠丸 is still filed under 《杂病源流犀烛》 through the card's local formula map.

