import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createJiti } from "jiti";
import { buildFormulaIndex } from "./lineage-entries/build-formula-index.mjs";

const jiti = createJiti(import.meta.url, {
  alias: { "@": `${process.cwd()}/src`, "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js` },
});
const provenance = await jiti.import("../src/lib/tcm-formula-provenance.ts");
const indications = await jiti.import("../src/lib/tcm-formula-indications.ts");
const formulas = await jiti.import("../src/lib/lineage-entry-formulas.ts");
const affinity = await jiti.import("../src/lib/tcm-formula-lineage-affinity.ts");
const tier = await jiti.import("../src/lib/tcm-formula-tier.ts");
const safety = await jiti.import("../src/lib/diagnosis-stage-contract.ts");
const { lineageWordingMatchingDirection } = await jiti.import("../src/lib/lineage-formula-wording.ts");

const catalog = JSON.parse(readFileSync("src/data/tcm-formula-governed-catalog.json", "utf8")).entries;
const base = JSON.parse(readFileSync("scripts/fixtures/r1030-c001-diagnose.json", "utf8"));
const lineage = "support-yang";
const original = catalog.find((row) => row.name === "潜阳丹");
const formula = { name: original.name, book: "医理真传", catalogId: original.id };
const scope = { lineage, formulas: [formula], entryIds: ["fixture"] };
const record = "主诉：头面浮肿，身重欲寐\n现病史：面色青白，身重欲寐，闭目觉身飘扬。";
const makeReasoning = (options = {}) => {
  const reasoning = structuredClone(base);
  Object.assign(reasoning.overview, {
    tcmDiseaseName: options.disease ?? "水肿",
    primarySyndrome: options.syndrome ?? "脾阳虚衰证",
    secondarySyndromes: options.secondary ?? [],
    recommendedFormulaDirection: options.direction ?? "潜阳丹（《医理真传》）加减",
    recommendedFormulaNames: [],
  });
  reasoning.therapy.overallMethod = options.method ?? "健脾利水，通窍止痒";
  reasoning.overview.overallTherapy = reasoning.therapy.overallMethod;
  Object.assign(reasoning.lineageAdaptation, { lineageCode: lineage, applicable: options.applicable ?? "applicable" });
  return reasoning;
};
const anchor = (reasoning, picked = scope, caseSafety, preference = lineage, clinical = record) =>
  provenance.withDeterministicFormulaReferences(reasoning, clinical, preference, caseSafety, picked ?? undefined);
const names = (reasoning) => reasoning.overview.recommendedFormulaNames;
const wrap = (reasoning) => `<!-- DIAGNOSIS_JSON_START -->\n${JSON.stringify(reasoning)}\n<!-- DIAGNOSIS_JSON_END -->`;
process.env.CDSS_LINEAGE_ENTRIES = "on";

const fixture = buildFormulaIndex([{
  lineage: "sample", works: [{ title: "甲书" }, { title: "乙书" }],
  entries: [
    { id: "entry-a", aspect: "方证", formulas: [{ name: "甲方", book: "甲书" }], support: 1, tier: "case", positions: [{ origin: "curated" }] },
    { id: "entry-b", aspect: "方证", formulas: [{ name: "甲方", book: "甲书", catalogId: "T8-A" }], support: 2, tier: "domain", positions: [{ origin: "extracted" }] },
    { id: "entry-c", aspect: "方证", formulas: [{ name: "甲方", book: "乙书" }], support: 1, tier: "case", positions: [{ origin: "extracted" }] },
    { id: "entry-d", aspect: "禁忌", formulas: [{ name: "乙方", book: "乙书" }], support: 1, tier: "case", positions: [{ origin: "curated" }] },
  ],
}]);
assert.deepEqual(fixture.sample.books, ["乙书", "甲书"].sort());
assert.deepEqual(fixture.sample.formulas.find((row) => row.book === "甲书"),
  { name: "甲方", book: "甲书", catalogId: "T8-A", entryIds: ["entry-a", "entry-b"], support: 2, tier: "domain", curated: true });
assert.deepEqual(fixture.sample.formulas.find((row) => row.book === "乙书"),
  { name: "甲方", book: "乙书", catalogId: undefined, entryIds: ["entry-c"], support: 1, tier: "case", curated: false });
assert.equal(fixture.sample.formulas.length, 2);
assert.ok(formulas.lineageHasFormulaEntry(lineage, { name: "潜阳丹", book: "《医理真传》卷二" }));
assert.equal(formulas.lineageHasFormulaEntry(lineage, { name: "潜阳丹", book: "甲书" }), false);
assert.equal(affinity.lineageAffinitiesForFormula(formula.name, formula.book)
  .find((item) => item.lineageCode === lineage && item.basis === "entry_library")?.adjudicated, true);

const namedLineages = [lineage, "warm-disease", "classical-formula", "spleen-stomach", "warm-tonify", "nourish-yin-danxi"];
const unreviewedEntry = namedLineages.flatMap((code) => formulas.lineageEntryFormulaKeys(code).map((row) => ({ ...row, code })))
  .find((row) => row.tier === "case" && !row.curated);
assert.ok(unreviewedEntry);
assert.equal(affinity.lineageAffinitiesForFormula(unreviewedEntry.name, unreviewedEntry.book)
  .find((item) => item.lineageCode === unreviewedEntry.code && item.basis === "entry_library")?.adjudicated, false);

assert.equal(tier.formulaInCommonTier(original), false);
assert.equal(tier.formulaIdentityLockAllowed(original), false);
assert.equal(tier.formulaIdentityLockAllowed(original, scope), true);
assert.equal(tier.formulaIdentityLockAllowed({ ...original, identityLockEligible: false }, scope), false);
assert.equal(tier.formulaIdentityLockAllowed(original, { ...scope, formulas: [{ ...formula, catalogId: "another" }] }), false);

const choice = makeReasoning();
const kept = anchor(choice);
assert.deepEqual(names(kept), [formula.name]);
assert.equal(kept.overview.recommendedFormulaDirection, choice.overview.recommendedFormulaDirection);
assert.equal(kept.lineageAdaptation.applicable, "applicable");
assert.deepEqual(names(anchor(makeReasoning({ applicable: "partial" }))), [formula.name]);
assert.deepEqual(anchor(kept), kept);
assert.deepEqual([...indications.lineageFormulaSyndromeSupportedNames(choice, [formula.name], record, { lineagePreference: lineage, lineageEntryScope: scope })], [formula.name]);
const scopedContent = provenance.applyScopedM03FormulaReferences(wrap(choice), record, lineage, scope);
assert.ok(scopedContent);
assert.deepEqual(names(JSON.parse(scopedContent.split("<!-- DIAGNOSIS_JSON_START -->")[1].split("<!-- DIAGNOSIS_JSON_END -->")[0])), [formula.name]);

const cinnamon = catalog.find((row) => row.name === "桂枝汤" && row.identityLockEligible);
const cinnamonScope = { ...scope, formulas: [{ name: cinnamon.name, book: cinnamon.source, catalogId: cinnamon.id }] };
const cinnamonCase = makeReasoning({ disease: "感冒", syndrome: "风寒束表证", direction: "桂枝汤加减", method: "辛温解表，宣肺散寒，通窍止痒" });
const cinnamonRecord = "主诉：恶寒发热伴鼻塞2日\n现病史：汗出恶风。";
const cinnamonKept = anchor(cinnamonCase, cinnamonScope, undefined, lineage, cinnamonRecord);
assert.equal(cinnamonKept.therapy.overallMethod, "解肌发表，调和营卫，通窍止痒");
assert.equal(cinnamonKept.overview.overallTherapy, cinnamonKept.therapy.overallMethod);

// 第一一四轮：按流派留下的方就是本证教材那一行的代表方时，治法照教材写，不换成目录功效里的原典套话（七福饮「收复神气」，甲方 100 例 C086）。
const qifu = catalog.find((row) => row.name === "七福饮" && row.identityLockEligible);
const qifuScope = { lineage: "warm-tonify", formulas: [{ name: qifu.name, book: "景岳全书", catalogId: qifu.id }], entryIds: ["fixture"] };
const qifuCase = (method, over = {}) => {
  const reasoning = makeReasoning({ disease: "痴呆", syndrome: "髓海不足证", direction: "七福饮加减", method, ...over });
  reasoning.lineageAdaptation.lineageCode = "warm-tonify";
  return anchor(reasoning, qifuScope, undefined, "warm-tonify", "主诉：记忆减退2年\n现病史：反应迟钝，腰膝酸软，头晕耳鸣，懒言思卧。");
};
assert.deepEqual(names(qifuCase("滋补肝肾，生精养髓")), ["七福饮"]);
assert.equal(qifuCase("滋补肝肾，生精养髓").therapy.overallMethod, "滋补肝肾，生精养髓");
assert.doesNotMatch(qifuCase("补肾填精，养心安神").therapy.overallMethod, /收复神气/u);

const baseline = anchor(choice, null);
assert.deepEqual(names(baseline), ["实脾饮"]);
const inapplicable = makeReasoning({ applicable: "not-applicable" });
assert.deepEqual(anchor(inapplicable), anchor(inapplicable, null));
assert.deepEqual(anchor(choice, { ...scope, formulas: [] }), baseline);
assert.deepEqual(anchor(choice, { ...scope, lineage: "warm-disease" }), baseline);
assert.deepEqual(anchor(choice, scope, undefined, "unrestricted"), anchor(choice, null, undefined, "unrestricted"));
const homonym = makeReasoning({ direction: "潜阳丹（《乙书》）加减" });
assert.deepEqual(anchor(homonym), anchor(homonym, null));
const unresolved = makeReasoning();
unresolved.overview.primarySyndromeResolution = "unresolved";
assert.deepEqual(anchor(unresolved), anchor(unresolved, null));
const uncovered = makeReasoning({ disease: "耳鸣", syndrome: "虚阳上浮证" });
assert.deepEqual(anchor(uncovered, scope, undefined, lineage, "主诉：耳鸣，头晕。"),
  anchor(uncovered, null, undefined, lineage, "主诉：耳鸣，头晕。"));
const secondary = makeReasoning({ secondary: ["湿热内蕴证"] });
assert.deepEqual(anchor(secondary), anchor(secondary, null));
// 挑选时核对过主诉主症的方证条目（coversComplaint）：目录主治对不上病名与主诉时仍保留该方；有兼证时不再要求目录功用与治法同类。
// 标记必须落在方向所指的那本书的条目上，同名异书的标记不算。
const verified = { ...scope, formulas: [{ ...formula, coversComplaint: true }] };
assert.ok(names(anchor(uncovered, verified, undefined, lineage, "主诉：耳鸣，头晕。")).includes("潜阳丹"), "条目核对过主诉主症时保留该方");
assert.ok(names(anchor(secondary, verified)).includes("潜阳丹"), "有兼证时以核对过的条目为准");
// 第七十四轮独立审查：方的寒温、表里与证候明确相反时，条目核对过主诉也不锁（风寒束表证不锁潜阳丹，方里没有解表药）。
const exteriorCase = makeReasoning({ disease: "感冒", syndrome: "风寒束表证" });
assert.equal(names(anchor(exteriorCase, verified, undefined, lineage, "主诉：恶寒发热，鼻塞。")).includes("潜阳丹"), false, "表证不锁无解表药的方");
const otherBookVerified = { ...scope, formulas: [formula, { name: "潜阳丹", book: "乙书", coversComplaint: true }] };
assert.deepEqual(anchor(uncovered, otherBookVerified, undefined, lineage, "主诉：耳鸣，头晕。"),
  anchor(uncovered, null, undefined, lineage, "主诉：耳鸣，头晕。"), "同名异书条目的标记不算");
// 同一首方在本派两部书里都有条目、方向没写书名：取目录所记那一部的条目（它核对过主诉就保留）；此前一律按同名异书放弃。
const bothBooks = { ...scope, formulas: [{ ...formula, coversComplaint: true }, { name: "潜阳丹", book: "乙书" }] };
const unnamedBook = makeReasoning({ disease: "耳鸣", syndrome: "虚阳上浮证", direction: "潜阳丹加减" });
assert.ok(names(anchor(unnamedBook, bothBooks, undefined, lineage, "主诉：耳鸣，头晕。")).includes("潜阳丹"), "两部书都有条目时取目录所记的那一部");
// 目录所记那一部须是本派自己的书：《伤寒论》不是扶阳书目里的书，同名两书的条目照旧按同名异书放弃（别派书名下可能是另一首方）。
{
  const cassia = catalog.find((row) => row.name === "桂枝汤" && row.identityLockEligible);
  const cassiaCase = makeReasoning({ disease: "感冒", syndrome: "风寒束表证", direction: "桂枝汤加减", method: "辛温解表，宣肺散寒，通窍止痒" });
  const own = { name: cassia.name, book: cassia.source, catalogId: cassia.id, coversComplaint: true };
  const context = (formulasInScope) => ({ lineagePreference: lineage, lineageEntryScope: { ...scope, formulas: formulasInScope } });
  const text = "主诉：恶寒发热伴鼻塞2日\n现病史：汗出恶风。";
  assert.equal(formulas.lineageOwnsBook(lineage, "《医理真传》"), true);
  assert.equal(formulas.lineageOwnsBook(lineage, cassia.source), false);
  assert.deepEqual(provenance.scopedDirectionNames(cassiaCase, "桂枝汤加减", context([own]), text), ["桂枝汤"]);
  assert.deepEqual(provenance.scopedDirectionNames(cassiaCase, "桂枝汤加减", context([own, { name: cassia.name, book: "乙书" }]), text), []);
}
// 目录所记那一部不在范围内时照旧放弃。
assert.deepEqual(anchor(unnamedBook, { ...scope, formulas: [{ name: "潜阳丹", book: "乙书", coversComplaint: true }, { name: "潜阳丹", book: "丙书" }] }, undefined, lineage, "主诉：耳鸣，头晕。"),
  anchor(unnamedBook, null, undefined, lineage, "主诉：耳鸣，头晕。"));
assert.deepEqual(anchor(inapplicable, verified), anchor(inapplicable, null), "模型判不适配时，条目核对过主诉也不保留");
process.env.CDSS_LINEAGE_ENTRIES = "off";
assert.deepEqual(anchor(choice), baseline);
assert.equal(tier.formulaIdentityLockAllowed(original, scope), false);
process.env.CDSS_LINEAGE_ENTRIES = "on";

const reference = anchor(choice, { ...scope, formulas: [{ ...formula, catalogId: "another" }] });
assert.deepEqual(names(reference), []);
assert.equal(reference.overview.recommendedFormulaDirection, choice.overview.recommendedFormulaDirection);

const barred = { activeBleeding: false, barredHerb: (herb) => ["附子", "砂仁"].includes(herb) };
assert.equal(names(anchor(choice, scope, barred)).includes(formula.name), false);
const blood = catalog.find((row) => row.name === "血府逐瘀汤" && row.identityLockEligible);
const bloodScope = { ...scope, formulas: [{ name: blood.name, book: blood.source, catalogId: blood.id }] };
const bloodChoice = makeReasoning({ disease: "胸痹", syndrome: "心血瘀阻证", direction: "血府逐瘀汤加减", method: "活血化瘀" });
const bloodRecord = "主诉：胸部刺痛。\n现病史：胸痛如刺，固定不移。";
assert.deepEqual(names(anchor(bloodChoice, bloodScope, undefined, lineage, bloodRecord)), [blood.name]);
assert.deepEqual(names(anchor(bloodChoice, bloodScope, { ...barred, activeBleeding: true }, lineage, bloodRecord)), []);
assert.ok(safety.m04GenerationSpecialPopulationIssue([{ name: "红花" }], "性别：女\n年龄：28\n孕12周。"));

const pregnancyRecord = `${bloodRecord}\n性别：女\n年龄：28\n患者孕12周。`;
const pregnancy = { activeBleeding: false, barredHerb: (herb) => safety.herbBarredForCase(herb, pregnancyRecord) };
assert.ok(pregnancy.barredHerb("红花"));
assert.equal(names(anchor(bloodChoice, bloodScope, pregnancy, lineage, pregnancyRecord)).includes(blood.name), false);

const unsigned = structuredClone(kept);
assert.match(indications.namedFormulaPositiveSufficiencyIssue(unsigned, [formula.name], record), /named_formula_positive_sufficiency_missing/u);
formulas.bindVerifiedLineagePreference(kept, lineage);
assert.equal(JSON.stringify(kept), JSON.stringify(unsigned));
assert.equal(indications.namedFormulaPositiveSufficiencyIssue(kept, [formula.name], record), undefined);
assert.equal(indications.namedFormulaPositiveSufficiencyIssue({ ...kept }, [formula.name], record), undefined);
// 开方阶段认签名里的流派锁方，不再按目录主治重算覆盖（第七十四轮：辨证锁潜阳丹、开方按目录主治判不覆盖，方名被剥成自拟方）。
// 换一份目录主治对不上的病历：签名锁方照样认，未签名的照旧不认。
const uncoveredRecord = "主诉：腹泻3天。";
assert.equal(indications.formulaNamesCoveringCase(kept, [formula.name], uncoveredRecord).size, 0, "前提：目录主治覆盖不到这份病历");
assert.equal(indications.namedFormulaPositiveSufficiencyIssue(kept, [formula.name], uncoveredRecord), undefined);
assert.match(indications.buildTcmFormulaReasoningContext({ ...kept }, 5, lineage, record), /M03 已锁定方：潜阳丹（已按辨证结果核对方证依据）/u);
for (const [applicable, preference, direction] of [
  ["not-applicable", lineage, choice.overview.recommendedFormulaDirection],
  ["applicable", "unrestricted", choice.overview.recommendedFormulaDirection],
  ["applicable", "warm-disease", choice.overview.recommendedFormulaDirection],
  ["applicable", lineage, "潜阳丹（《乙书》）加减"],
  ["applicable", lineage, "辨证组方"],
]) {
  const prior = structuredClone(unsigned);
  prior.lineageAdaptation.applicable = applicable;
  prior.overview.recommendedFormulaDirection = direction;
  formulas.bindVerifiedLineagePreference(prior, preference);
  assert.match(indications.namedFormulaPositiveSufficiencyIssue(prior, [formula.name], record), /named_formula_positive_sufficiency_missing/u);
}
const m04 = {
  stage: "prescribe",
  formula: { candidates: [{
    name: "潜阳丹加减", formulaNames: [], constructionType: "classic_formula",
    herbs: ["砂仁", "附子", "龟甲", "甘草"].map((name) => ({ name })),
  }] },
};
const projected = provenance.withDeterministicFormulaReferences(m04, record, undefined, undefined, undefined, kept);
assert.deepEqual(projected.formula.candidates[0].formulaNames, [formula.name]);
assert.equal(provenance.formulaCompilationContractIssue(projected, kept, false, false, undefined, record), undefined);
const wrongBook = structuredClone(projected);
wrongBook.formula.candidates[0].name = "潜阳丹（《乙书》）加减";
assert.equal(provenance.formulaCompilationContractIssue(wrongBook, kept, false, false, undefined, record), "formula_direction_drift");

const withoutEntry = structuredClone(unsigned);
const unmatchedName = "越婢加术汤";
const unmatchedBook = "《金匮要略》";
const unmatchedLineage = namedLineages.find((code) => !formulas.lineageHasFormulaEntry(code, { name: unmatchedName, book: unmatchedBook }));
assert.ok(unmatchedLineage);
withoutEntry.lineageAdaptation.lineageCode = unmatchedLineage;
withoutEntry.overview.recommendedFormulaDirection = `${unmatchedName}（${unmatchedBook}）加减`;
withoutEntry.overview.recommendedFormulaNames = [unmatchedName];
withoutEntry.therapy.overallMethod = "开窍醒神";
assert.ok(indications.formulaCoversDiseaseOrComplaint(withoutEntry, unmatchedName, record));
const withoutEntryIssue = indications.namedFormulaPositiveSufficiencyIssue(withoutEntry, [unmatchedName], record);
assert.match(withoutEntryIssue, /named_formula_positive_sufficiency_missing/u);
formulas.bindVerifiedLineagePreference(withoutEntry, unmatchedLineage);
assert.equal(indications.namedFormulaPositiveSufficiencyIssue(withoutEntry, [unmatchedName], record), withoutEntryIssue);

const lens = makeReasoning();
const own = "按《医理真传》看阳虚表现。";
const foreign = "按《温病条辨》看津液表现。";
lens.overview.tcmDiagnosticRationale = `头面浮肿。${own}${foreign}`;
lens.lineageAdaptation.influencedDecisions = [own, foreign].map((detail) => ({ aspect: "辨证视角", detail }));
assert.equal(provenance.withoutForeignLineageLensSentence(lens, lineage).overview.tcmDiagnosticRationale, `头面浮肿。${own}`);
// 不限定流派时与条目库上线前逐字相同（第七十四轮独立审查：开关打开后不限定请求里引书的视角句被删）。
const unrestrictedOn = provenance.withoutForeignLineageLensSentence(lens, "unrestricted").overview.tcmDiagnosticRationale;
process.env.CDSS_LINEAGE_ENTRIES = "off";
assert.equal(unrestrictedOn, provenance.withoutForeignLineageLensSentence(lens, "unrestricted").overview.tcmDiagnosticRationale);
process.env.CDSS_LINEAGE_ENTRIES = "on";
assert.deepEqual(provenance.lineageDecisionsMatchingDirection(lens, "", lineage).lineageAdaptation.influencedDecisions.map(({ detail }) => detail), [own]);
assert.deepEqual(lineageWordingMatchingDirection(lens).lineageAdaptation.influencedDecisions.map(({ detail }) => detail), [own]);
// 说明里点了本派原著的方名写法，交付的却是别的方：这条说明去掉；交付的正是它、或说的是「未用」时保留。
const named = makeReasoning();
const chose = { aspect: "方源选择", detail: "据《医理真传》吐清水条选桂苓术甘汤" };
const view = { aspect: "辨证视角", detail: "从阳虚阴盛、肾水泛溢看本例" };
named.lineageAdaptation.influencedDecisions = [view, chose];
const decisions = (direction, preference = lineage) =>
  provenance.lineageDecisionsMatchingDirection(named, direction, preference).lineageAdaptation.influencedDecisions.map(({ detail }) => detail);
assert.deepEqual(decisions("香砂六君子汤加减"), [view.detail]);
assert.deepEqual(decisions("桂苓术甘汤加减"), [view.detail, chose.detail]);
named.lineageAdaptation.influencedDecisions = [view, { aspect: "方源选择", detail: "本例未用桂苓术甘汤" }];
assert.equal(decisions("香砂六君子汤加减").length, 2);
// 参枣汤仍仅见于本派名录，继续用它检验跨派与关闭条目库两种边界。
const schoolOnly = { aspect: "方源选择", detail: "据《医理真传》梦遗条选参枣汤" };
named.lineageAdaptation.influencedDecisions = [view, schoolOnly];
assert.deepEqual(decisions("香砂六君子汤加减"), [view.detail]);
assert.deepEqual(decisions("参枣汤加减"), [view.detail, schoolOnly.detail]);
assert.equal(decisions("香砂六君子汤加减", "nourish-yin-danxi").length, 2);
process.env.CDSS_LINEAGE_ENTRIES = "off";
assert.equal(decisions("香砂六君子汤加减").length, 2);
process.env.CDSS_LINEAGE_ENTRIES = "on";
console.log("流派方证、锁方、用药安全、开方复核、辨证视角检查通过");
