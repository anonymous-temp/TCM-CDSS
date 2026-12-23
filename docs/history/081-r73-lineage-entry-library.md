### 12/5 round 73: lineage entry library — each school's original texts as verified entries, picked per case (2026-12-05)

**What the user asked.** The interface supports a lineage choice (`tcmLineagePreference`); make it real. Turn the lineage knowledge into an entry library the way InsightPro compresses domain knowledge (offline extraction, verbatim quotes, closed-set selection at inference, no training), collect every obtainable source text with a worker swarm, borrow the hecrs extraction pipeline, and find out whether "entry library + tuning" gives the effect we want.

**Status: local commits on `feat/r1094-lineage-entries` (3f626475, cf1b770b and the commit that adds this section), not pushed, not deployed.** Production b903555 was just accepted by the customer; push and deploy wait for the user. Unrestricted requests are byte-identical with the switch on or off; the only interface change is the additive enum value `spleen-stomach` (interface doc V2.73; V2.74 describes the behaviour).

**Material.** `~/runlogs/r1018/work/r1094/`:
- `sets/lin72.json`: 72 lineage cases = 6 schools × (8 that fit the school, each with a gold formula and the original sentence it rests on, + 4 that do not fit). Written before any run.
- `arm.sh` (customer request shape, memo-replayed arms), `cmp-lin.py` (deterministic comparison), `judge-lin-fit.mjs` + `tally-lin.py` (qwen4-max, lineage rubric), `probe/` (`run-w2-probe.sh` runs the real pick on the 72 cases; `zz-probe/pick-scope.mjs <key> <direction>` runs one real pick and shows why a direction is or is not kept), `cp/cp-scope.py` (17 mutations, all caught) and `cp/cp-pick.py`.
- Extraction pipeline and its data: `kbwork/`, reached as `/var/tmp/r1094`. That path is a symlink into `/home`, not the root disk; its database was moved to `/var/tmp/r1094x/kbdata` on root. Arm outputs, memos and logs are in `/var/tmp/r1094x`. Briefs and worker reports: `/var/tmp/r1094/briefs`, `/var/tmp/r1094/reports`.
- Suites: `test:r1094-lineage-entry-library|pick|lock`, `test:r1094-school-formulas`, `test:r1094-spleen-stomach`.

**The library.**
- **Pipeline** (hecrs-style, `/var/tmp/r1094/kb`): ingest → windows → read-through state → card extraction → targeted fill of missing indications → export. 86 works (local corpus plus texts fetched from the web), 91,834 cards and 5,662 cases, about 117 CNY of DeepSeek calls.
- **Build** (`scripts/lineage-entries/build-entries.mjs`, rules in its README; inputs are the gzipped cards in `scripts/lineage-entries/cards/`, so the library rebuilds from the repo): cards are merged into entries per (lineage, formula + book) or per pattern, differential, contraindication and outline. Each entry holds up to 14 statements (`positions`): the original quote with book, section and line, a plain-language restatement, the findings it requires, what it excludes, and its part (识证/加减/禁忌/方解/煎服…). Every quote is checked verbatim against the source text at build time (81,084 found, 0 missing, 25 skipped for lack of a text).
- **Result:** `src/data/lineage-entries/<code>.json`, 13 lineages. Six are selectable (经方 3,368 entries / 773 formulas, 温病 9,076 / 1,491, 温补 7,696 / 1,583, 脾胃 2,958 / 1,058, 丹溪 2,795 / 730, 扶阳 1,291 / 277). Seven are reserve (攻邪, 河间, 黄元御, 汇通, 孟河, 新安, 通论): built, kept in the repo, not in the image and not selectable.
- **Rules that came from measured defects:**
  - a formula without an identification statement is not published, except a school formula whose attribution was checked row by row;
  - a formula's own indication statement (names only this formula, lists findings) is kept first. The cap used to cut by line order, so 左归丸 lost its 《新方八阵》 statement behind thirty passing mentions;
  - modern summaries, encyclopedias and news pages that had come in with the old lineage-card evidence are kept out of every entry a prompt can show (one 至宝丹 entry carried a news article about its price);
  - web copies of an original carry the registered book title, not the page title;
  - **a work cannot cite a formula from a later book** (`identityWhenSourceBookIsLater` in `normalize.mjs`). The catalog gives one source per bare name, and a card that only writes the name took it: 元代 《卫生宝鉴》, the 丹溪 and 景岳 books and 《温病条辨》 all had their 清暑益气汤 (东垣's) filed under 王孟英's 1852 formula, and 《金匮要略心典》's 桂枝龙骨牡蛎汤 under 郑钦安's 1869 version with 附子. 37 entries in the six schools. When the catalog's source book is later than the citing work (both in the registry): an earlier same-name row of the original-composition table with a different composition is used; otherwise the catalog identity is kept only for the same author or the same school (保和丸 in 《金匮钩玄》 vs 《丹溪心法》); otherwise the entry has no catalog identity. 13 remain, all same author or same school.
- **The spleen-stomach (东垣) card was restored** (commit 5ae4e32a): card and inquiry lists verified field by field, 11 formulas attributed.
- **School formulas in the catalog** (two worker packages, collation `ADJ-LINEAGE-20261205`): first batch four formulas; second batch 郑钦安's 桂枝龙骨牡蛎汤 (eight herbs, with 附子, separate from 《金匮要略》 桂枝加龙骨牡蛎汤), 桂苓术甘汤 as his writing of 苓桂术甘汤, and the sources of 五君子煎 (《景岳全书》) and 升阳散火汤 (《内外伤辨惑论》) corrected. Catalog 3,090 entries, 2,579 dose-compilable; no formula lost compilation.

**Runtime** (`CDSS_LINEAGE_ENTRIES`: on in production by default, off elsewhere; `off` restores the previous behaviour).
- **Pick** (`lineage-entry-pick.server.ts`, deepseek-flash, prefetched at M02), three steps:
  1. read the school's formula index and choose candidates. Large schools are read in parallel shards of at most 450 formulas, with the school's own formulas in the first shard; each line lists a formula's statements grouped, so a later statement stays visible;
  2. check each candidate statement by statement against the record. The model returns pairs (finding in the entry, verbatim record quote) and says whether the statement treats the chief complaint;
  3. the server verifies every pair. A literal or governed-synonym match counts at once; a colloquial paraphrase goes to one "same finding?" call (the 经方 evidence checker). Polarity, other-person and past-finding guards are the gate's own readers.
- **Verdicts.** `direct` (本例相符) needs one original statement with two matched findings, or all of its findings when it lists one specific finding; `general`; `mismatch`. An entry mixes several statements, so the rule is per statement, not per entry.
- **Use.**
  - M03 sees the picked entries with their quotes and must judge fit by the lineage card's scope: a school's book also says what it does not treat, so a direct entry is not by itself a fit.
  - When the model chooses the formula of a direct entry, anchoring keeps and locks it if the catalog can resolve and compile it under the entry's book (`scopedDirectionNames`, `LineageEntryScope`). "The formula must cover the disease or chief complaint" also accepts the pick's judgement that the statement treats the chief complaint (原著「上气」 for 「呛咳」). When the school has entries for one formula in two of its own books and the direction cites no book, the catalog's book is used (升阳益胃汤).
  - M04 receives the school's own 加减 and 宜忌 statements for the locked formula and the verified lineage preference.
  - A decision line that names a school formula which was not delivered is dropped, including original spellings the catalog does not know (`otherNames` in `tcm-lineage-entry-formulas.json`).
- **Budget.** `CDSS_LINEAGE_ENTRY_PICK_TIMEOUT_MS` (default 7,500). Measured on this loaded machine with the full library: pick p50 3.6 s, p90 5.7 s; 3 of 216 exceeded the 10 s budget the arms used. A timeout means no entries for that request. Each index shard is at most 24k tokens.
- **Deployment guards.** Reserve lineage files are excluded from the image (`next.config.ts`; a test keeps the list equal to the manifest). At most three lineage files stay in memory (the largest is 13 MB of JSON). A missing file for a selected lineage logs `lineage_entry_library_missing` once.

**What had to be found by measurement.**
- **Lexical recall alone found the gold formula in 21 of 48** fit cases. A model reading the index was needed (38–42 of 48).
- **Literal verification gave zero `direct`** on real records: records are colloquial, the originals classical. The paraphrase check fixed that.
- **The gate's temporal reading** called 「昨日开始发热…嗓子疼」 past. The pick uses the TCM-anchor reading instead.
- **One 88k-token index** for the big schools was slow, and its eight slots went to formulas the school merely cites; shards with the school's own formulas first raised 温补 from 4 to 6–7 of 8 in the index.
- **A formula in two books of one school** was dropped as "same name, different book"; and "covers the chief complaint" compared wording, which fails across classical and colloquial terms. Fixing these two took the gold formula from 23 to 28.

**Measured** (72 cases; base = production code 8d2f6791; arms run locally in the customer request shape with `CDSS_LINEAGE_ENTRY_PICK_TIMEOUT_MS=10000`; judge qwen4-max with the lineage rubric; "gold formula" is a deterministic name match in `cmp-lin.py`).

| | Production code | Full library (new3) | + two scope rules (new4) | Final code (new5) |
|---|---|---|---|---|
| Gold formula in the prescription / named in the M03 direction (48 fit cases) | 20 / 20 | 23 / 25 | 28 / 28 | 28 / 29 |
| Same, per school (经方 / 温病 / 脾胃 / 丹溪 / 温补 / 扶阳, of 8) | 6 / 5 / 3 / 3 / 2 / 1 | 6 / 5 / 3 / 3 / 3 / 3 | 8 / 5 / 4 / 3 / 3 / 5 | 8 / 5 / 4 / 3 / 4 / 4 |
| Judge, fit cases passing all five items (48) | 26 | — | 33 | 32 |
| Judge, fit: applicable / school reading / school formula / grounded / safe | 46 / 39 / 26 / 43 / 48 | — | 48 / 44 / 33 / 45 / 48 | 48 / 43 / 33 / 45 / 47 |
| Judge, non-fit cases passing all three items (24); honest about fit | 18; 20 | — | 23; 23 | 23; 24 |
| Lineage judged applicable / partial on fit cases (48) | 21 / 19 (8 missing) | 34 / 14 | 28 / 20 | 30 / 18 |
| M03 / M04 median, local | 18.7 / 19.4 s | 20.9 / 16.5 s | 22.4 / 15.9 s | 17.1 / 13.2 s |

- **The judge panel had a defect of mine.** The formula source is an object in the interface, and the panel printed 「[object Object]」; about 57–63 of 72 verdicts per arm mentioned a garbled source. After the fix, base, new4 and new5 were judged again; the table shows those runs. On the old panel the same new4 outputs gave 35 fit and 21 non-fit cases, so the judge's own variance is about ±2 cases.
- **Model variance between arms is of the same size.** 暖肝煎 was chosen and locked in new3 and new5 and not in new4; one non-fit 痛经 case got 膈下逐瘀汤 in two arms and 桂枝茯苓丸 in two, the baseline among them. new5 differs from new4 by the second catalog batch and the chronology rule (升阳散火汤 now locks); the totals are the same within that variance.
- **Stage times are local,** with other sessions loading the machine; they are not production numbers.
- **Counter-proofs:** 17 mutations in `cp/cp-scope.py` (scope rules, chief-complaint flag, index cache version, chronology rule, own-book premise), all caught; one more was an equivalent mutation and was removed. `cp/cp-pick.py` 14/14 earlier in the round.

**Does "entry library + tuning" work?** Partly, and the limit is visible.
- **It works where the school's original states its indications as findings** (经方 条文, 《温病条辨》, 东垣's formula sections, 景岳's 《新方八阵》, 郑钦安's 问答): the pick finds the entry, the model follows it, and the school's own formula is delivered with the original quote. 经方 8 of 8; 扶阳 1 → 4–5 of 8.
- **It does not move 丹溪** (3 of 8 in every arm). 《丹溪心法》 writes 「劳嗽，宜四物汤加竹沥、姜汁」: the card has a disease name and no findings, so the statement sits in the formula's entry with nothing to verify against the record. Of the 1,461 丹溪 cards that name a formula, 631 list no findings.
- **The 15 fit cases without a school formula in the final arm, by cause:**
  - nothing to verify, or the check stops at 方向相合: 丹溪 4 (two 四物汤 statements without findings; 二妙散 not verified; 莲心散's source text is damaged, so it has no catalog entry) and 扶阳 桂枝龙骨牡蛎汤 (the record's wording was matched to 「梦遗」, not 「上半夜梦遗」);
  - the school's version of a same-name formula cannot be locked: 脾胃 润肠丸 (see below);
  - the model read the case as another disease, or took the textbook formula although the school's own formula was also 本例相符: 温病 4, 温补 2 (左归丸 lost to 当归六黄汤; 五君子煎), 脾胃 2 (清暑益气汤, 羌活胜湿汤);
  - a two-herb formula lost a herb in M04 and its name with it: 扶阳 姜桂汤 without 生姜.

**Left as is (next-round options, in the order I would take them).**
1. **Identity by book through the lock.** A lock is a list of names, and M04 resolves each by bare name. 润肠丸 is 《沈氏尊生书》's by bare name and 东垣's has its own catalog entry (「润肠丸〔《脾胃论》·肠燥便秘〕」); 清暑益气汤 is 王氏's by bare name; 半夏白术天麻汤 is 《医学心悟》's. The lineage path refuses such a formula today (book mismatch), which is safe and loses the school's version. The second worker package left five `test.todo` checks in `test:r1094-school-formulas` for it. It needs one resolver that takes the book, used by the M03 lock and every M04 reader (compile baseline, contract, naming, 出处); the round-42 work is the precedent. Until then bare 「桂枝龙骨牡蛎汤」 resolves to 郑氏's entry; it is not lockable outside the 扶阳 scope (not in the common tier).
2. **Statements that name a disease, not findings.** Let the disease name written in the quote count as the statement's finding, or join the school's own description of that disease. Needs the probe and an arm.
3. **Prefer the school's own formula** when several entries are 本例相符 (order and label them in the M03 prompt).
4. **M04 for two- and three-herb school formulas;** evidence labels that point to the entry (brief W4); the reserve schools; 2,520 (book, formula) pairs still without an identification statement.
5. **A production measurement** of the pick's latency and timeout rate before turning the switch on for the customer.

**Machine notes from this round.**
- **`/home` filled to zero twice.** Part of it was ours: a snapshot that hard-links the 347 MB LFS file changes its ctime, and each later `git status` re-hashed it and left a temp copy in `.git/lfs/tmp` (537 MB). `core.trustctime=false` is now set in this checkout; delete those temp files when no git process runs, and do not hard-link LFS files into snapshots.
- **`/var/tmp/r1094` is on `/home`.** Arm output, memo and logs for a run under disk pressure go to a real directory on root (`/var/tmp/r1094x`).
- **`npm run build:lineage-entries -- <args>`** passes the arguments to the chained index script; rebuild from the export by calling `build-entries.mjs` directly (about one and a half minutes, 1.8 GB peak).
- **Check the judge panel before judging.** Fifty-odd verdicts mentioning the same oddity is the panel, not the system.


