### Lineage (流派) — `tcm-lineages.ts`, `tcm-formula-lineage-affinity.ts` (2026-10-12)

Seven cards (`unrestricted` + six schools; 脾胃〔东垣〕 was restored on 2026-12-05). A lineage reaches the output through the four channels below, and since round 73 through a fifth: the lineage entry library (each school's original texts as verified entries, picked per case; see "12/5 round 73"). The four older channels:
- card text in the M03/M04 prompts — weak; the 9/27 measurement showed passive prompt knowledge is barely used;
- three M02 strategy lists (`inquiryFocus` / `syndromeAnchors` / `contraindicationBoundaries`). The strategy `templates` have **no runtime consumer**;
- the model-written `lineageAdaptation`;
- a capped **+2 display-order bonus** inside one positive-sufficiency × dose-compilable stratum. This never takes part in admission, locking or dose.

**What changed on 10/12, and the ratchets that hold it:**
- **Cards.** The school cards were rewritten field by field from local originals (`中医补充数据/TCM-Ancient-Books-master`, byte-identical to github.com/xiaopangxia/TCM-Ancient-Books) and web textbooks. Before, the 扶阳 card's four representative formulas were all 仲景/宋 formulas, and only one of 丹溪's four was a 丹溪 formula. `src/data/tcm-lineage-card-evidence.source.json` holds every field's value and sources. `test:lineage-governance` pins card text == evidence value, representative formulas in the catalog and never a 「A合B」 form, and reviewer metadata saying 「无执业医师签字」. The old fictitious 2026-07-12 reviewer roles are gone.
- **Two attribution paths.**
  - The **source-book rule** (`bookRules` × `formulaAdjudications`) can give a formula only one lineage, so 扶阳 had **0** rankable formulas.
  - **`schoolUsage`** rows bind a catalog (name, source) pair to a lineage, with a quote from that school's original text. A formula can therefore belong to several lineages; 四逆汤 is both 经方 and 扶阳.
  - `test:lineage-affinity` has a coverage floor per lineage: 经方 120 / 温病 37 / 丹溪 8 / 温补 29 / 扶阳 5 common-tier formulas.
- **Catalog source class.** 68 仲景 formulas plus 景岳 新方 and 封髓丹 had a later anthology as their source (《绛雪园古方选注》《医方考》《古今名医方论》…). That emptied the 经方/扶阳 attribution and put wrong 出处 into HIS. They were restored through the collation channel (`ADJ-WEB-20261012-JINGFANG`), and keyed side tables were re-keyed. 50 missing internal-use 伤寒/金匮 formulas and 5 school-own formulas (潜阳丹…, 壮原汤) were added.
- **Catalog ratchets.** `tcm-jingfang-canonical.source.json` (113 + 184 formulas) backs `test:kb-gap-ratchets` 7.x: same name + same composition ⇒ the source must be the original book, and no original internal-use formula may go missing except a listed set. Rewrite `indications` **replace** the existing ones (build line ~1944), so keep the old ones when adding a school's documented uses.

