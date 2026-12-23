#!/usr/bin/env node
/**
 * 第一一四轮第二批：病性栏不再是空的。
 *
 * 真实病历 461 份里 69 份交付的病性栏是空的，69 份模型都写了：写成「气机失调」「气机不畅」「肺气上逆」这类机理句的被当成填错栏删掉，
 * 只写「气滞」而病历没有胀痛的被撤掉。现在：
 *  1 说得出病性的机理句换成病性词（气机不畅→气滞，上逆→气逆），不整条删；「气机失调」「经络不通」没有主张哪一种病性，只在三栏都没有
 *    具体病性时写气滞；
 *  2 撤证素撤到整栏为空、证名也没有别的病性可写时，气滞、气逆照留；合写条目里已判不成立的痰、瘀不带回来；
 *  3 交付前三栏仍空而证名只说了气机失常的，按证名写回，按有界交付；证名没定寒热的说明还缺哪几项定寒热；
 *  4 已有病性的栏不加东西。
 * 另：辨证依据里流派眼目那一句（「经方思路看六经归属…本例仅见…，未见恶寒发热、汗出、脉浮紧等六经表证眼目」）说「未见哪几项」的小句不逐项改成
 * 「病历尚未确认X是否存在」「脉象待核实」；同一句里的阳性所见、化验、别的否认照旧核对。
 * 第一批盲评抓到的几类服务端残句（两版都有）：自拟方方义里的参考方名换成「本方」、西医鉴别理由被误判成「与病历记录不一致，未予采纳」、
 * 改换西医主诊断时的系统话、「X：病历尚未记明该表现」、男性的急诊提示写着阴道出血。
 * 2026-12-22 两份独立代码复核（Fable 5.2、Gemini Neon）各给出 10、11 条「比线上差」的具体输入，标「复核」的就是这些反例。
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createJiti } from "jiti";
for (const key of ["CDSS_V1_REWRITE_OFF", "CDSS_V1_REWRITE_ON"]) delete process.env[key];
const jiti = createJiti(import.meta.url, { alias: { "@": `${process.cwd()}/src`, "server-only": "/dev/null" } });
const lib = (name) => jiti.import(`../src/lib/${name}.ts`);
const columns = await lib("nature-column-classification");
const visible = await lib("diagnosis-visible-summary");
const contract = await lib("diagnosis-stage-contract");
let passed = 0; const failures = [];
const check = (name, fn) => { try { fn(); passed += 1; } catch (error) { failures.push(`${name}\n    ${String(error?.message || error).split("\n").slice(0, 14).join("\n    ")}`); } };
const wrap = (reasoning) => `<!-- DIAGNOSIS_JSON_START -->\n${JSON.stringify(reasoning)}\n<!-- DIAGNOSIS_JSON_END -->`;
const unwrap = (content) => JSON.parse(content.match(/<!-- DIAGNOSIS_JSON_START -->\s*([\s\S]*?)\s*<!-- DIAGNOSIS_JSON_END -->/u)[1]);
const evidence = () => ({ evidenceLevel: "model_inference", source: "本例四诊", confidence: "中" });
const m03 = ({ syndrome, items, root = [], branch = items, basis = "咳嗽3天" }) => ({
  schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose",
  overview: { tcmDiseaseName: "咳嗽", primarySyndrome: syndrome, primarySyndromeResolution: "bounded", primarySyndromeBasis: ["咳嗽3天"], secondarySyndromes: [], tcmDiagnosticRationale: `咳嗽3天，属${syndrome}。`, overallPathogenesis: "气机不畅。", evidence: evidence() },
  pathogenesis: { locationDifferentiation: { items: ["肺"], details: [{ location: "肺", basis: "咳嗽3天" }], resolution: "resolved", evidence: evidence() },
    natureDifferentiation: { items, rootDeficiency: root, branchExcess: branch, basis, resolution: "bounded", evidence: evidence() }, chain: [], uncertainties: [] },
  therapy: { overallMethod: "宣肺止咳", overallPrinciple: "调理阴阳", subTherapies: [] },
});
const RECORD = "主诉：咳嗽3天。现病史：咳嗽3天，无发热。";
const deliver = (input, record = RECORD) => {
  const reasoning = unwrap(visible.sanitizeOptionalPathogenesisClassifications(wrap(m03(input)), record));
  visible.withAxisBookkeepingFromFinalContent(reasoning, record);
  const again = structuredClone(reasoning); visible.withAxisBookkeepingFromFinalContent(again, record);
  assert.deepEqual(again, reasoning, "交付前收口应幂等");
  return reasoning.pathogenesis.natureDifferentiation;
};

check("1.1 机理句换成病性词，不整条删", () => {
  for (const [written, label] of [["气机失调", "气滞"], ["气机不畅", "气滞"], ["气机郁滞", "气滞"], ["气机失常", "气滞"], ["肺气上逆", "气逆"], ["胃气上逆", "气逆"], ["经脉气机不畅", "气滞"], ["络脉不和", "气滞"], ["经络气血痹阻", "气滞"]]) {
    assert.deepEqual(columns.natureItemsWithoutMechanismPhrases([written]), [label], written);
    assert.ok(!contract.NATURE_MECHANISM_PHRASE.test(label), label);
  }
  assert.deepEqual(columns.natureItemsWithoutMechanismPhrases(["气滞", "湿阻"]), ["气滞", "湿阻"]);
  assert.deepEqual(columns.natureItemsWithoutMechanismPhrases(["外邪袭表"]), ["外邪"], "原有映射不变");
  assert.deepEqual(columns.natureItemsWithoutMechanismPhrases(["湿郁化热"]).sort(), ["湿", "热"].sort(), "原有映射不变");
});
check("1.2 模型写「气机失调」的中性证名：病性交付气滞，有界，说明还缺哪几项", () => {
  for (const syndrome of ["气机失调证", "肺气上逆证", "经脉不和证"]) {
    const nature = deliver({ syndrome, items: [syndrome === "肺气上逆证" ? "肺气上逆" : "气机失调"] });
    assert.deepEqual(nature.items, [syndrome === "肺气上逆证" ? "气逆" : "气滞"], syndrome);
    assert.equal(nature.resolution === "unresolved", false, syndrome);
    assert.deepEqual(nature.rootDeficiency, []);
  }
  // 证名没说气机失常的，靠的是换词这一步，不是交付前按证名写回。
  assert.deepEqual(deliver({ syndrome: "脾胃不和证", items: ["气机失调"], branch: [] }).items, ["气滞"], "脾胃不和证＋气机失调");
});
check("1.3 「经络不通」「气机失调」旁边有具体病性时不列，三栏同判；说明里的词就是栏里的词（复核）", () => {
  const joint = (items, root, branch) => { const nature = { items: [...items], rootDeficiency: [...root], branchExcess: [...branch] }; columns.natureColumnsWithoutMechanismPhrases(nature); return [nature.items, nature.rootDeficiency, nature.branchExcess]; };
  assert.deepEqual(joint(["寒", "湿", "经络不通"], [], ["寒", "湿"]), [["寒", "湿"], [], ["寒", "湿"]]);
  assert.deepEqual(joint(["气虚", "血瘀"], ["气虚"], ["络脉痹阻"]), [["气虚", "血瘀"], ["气虚"], []]);
  assert.deepEqual(joint(["气机失调"], [], ["气机失调"]), [["气滞"], [], ["气滞"]]);
  const record = "主诉：关节冷痛1月。现病史：关节冷痛重着，遇寒加重，得温则减。舌苔白腻，脉沉迟。";
  const nature = deliver({ syndrome: "风寒湿痹阻证", items: ["寒", "湿", "经络不通"], basis: "关节冷痛重着；遇寒加重；舌苔白腻" }, record);
  assert.ok(!nature.items.includes("气滞") && !/气滞|经络/u.test(nature.resolutionReason || ""), JSON.stringify(nature));
  const both = deliver({ syndrome: "脾胃虚寒证", items: ["阳虚", "寒", "气机不畅"], root: ["阳虚"], branch: ["寒", "气机不畅"], basis: "喜温喜按；畏寒肢冷" }, "主诉：胃痛1月。现病史：胃痛喜温喜按，畏寒肢冷。舌淡，脉沉。");
  assert.doesNotMatch(both.resolutionReason || "", /气机不畅/u); assert.ok((both.resolutionReason || "").split("气滞").length <= 2, both.resolutionReason);
});
check("1.4 合写的机理句拆开时不丢瘀（复核）", () => {
  for (const [item, expected] of [["痰瘀痹阻", ["痰", "血瘀"]], ["痰瘀壅滞", ["痰", "血瘀"]], ["风痰瘀痹阻", ["风", "痰", "血瘀"]], ["寒瘀阻滞", ["寒", "血瘀"]], ["瘀血阻滞", ["血瘀"]], ["痰热壅滞", ["热", "痰"]]])
    assert.deepEqual([...columns.natureItemsWithoutMechanismPhrases([item])].sort(), [...expected].sort(), item);
});
check("3.1 三栏都被删空而证名说的是气机失常：按证名写回，有界，说明写得出还缺什么", () => {
  const reasoning = m03({ syndrome: "气机郁滞证", items: [], branch: [], basis: "" });
  reasoning.pathogenesis.natureDifferentiation.resolution = "unresolved";
  visible.withAxisBookkeepingFromFinalContent(reasoning, RECORD);
  const nature = reasoning.pathogenesis.natureDifferentiation;
  assert.deepEqual(nature.items, ["气滞"]);
  assert.deepEqual(nature.branchExcess, ["气滞"]);
  assert.equal(nature.resolution, "bounded");
  assert.match(nature.resolutionReason, /寒热/u);
  assert.equal(contract.m03SafetyContractIssue?.({ ...reasoning }, RECORD)?.startsWith?.("nature_") || false, false);
});
check("3.2 证名没说气机失常的不补；另写着别的病性的不只补半边（复核）；外感表证照旧写外邪", () => {
  const blank = (syndrome) => { const reasoning = m03({ syndrome, items: [], branch: [], basis: "" }); visible.withAxisBookkeepingFromFinalContent(reasoning, RECORD); return reasoning.pathogenesis.natureDifferentiation; };
  assert.deepEqual(blank("心神不宁证").items, []);
  assert.deepEqual(blank("脾虚气滞证").items, [], "脾虚气滞证");
  assert.deepEqual(blank("气滞血阻证").items, ["血瘀"], "气滞血阻证");
  assert.deepEqual(blank("气机逆乱证").items, ["气逆"], "气机逆乱证");
  assert.deepEqual(blank("外邪犯肺证").items, ["外邪"]);
});
check("3.3 只有证名没定寒热的才写「寒热尚需结合…」；肝气犯胃证本来就不分寒热（复核）", () => {
  const reason = (syndrome) => { const reasoning = m03({ syndrome, items: ["气滞"], basis: "" }); reasoning.pathogenesis.natureDifferentiation.resolution = "unresolved";
    visible.withAxisBookkeepingFromFinalContent(reasoning, RECORD); return reasoning.pathogenesis.natureDifferentiation.resolutionReason; };
  assert.match(reason("气机失调证"), /寒热尚需结合/u);
  for (const syndrome of ["肝气犯胃证", "肝气郁结证"]) assert.equal(reason(syndrome), undefined, syndrome);
});
check("4.1 已有病性的栏不加气滞、气逆", () => {
  const record = "主诉：咳嗽3天。现病史：咳嗽3天，恶寒，无汗，流清涕。";
  const nature = deliver({ syndrome: "风寒袭肺、肺气上逆证", items: ["风寒"], basis: "恶寒；无汗；流清涕" }, record);
  assert.ok(!nature.items.includes("气逆"), JSON.stringify(nature.items));
  assert.ok(nature.items.some((item) => /寒/u.test(item)));
});
const closure = await lib("m03-syndrome-element-closure.server");
const excess = await lib("analysis-element-closure");
const applied = (items, types, syndrome = "脾胃不和证") => {
  const reasoning = m03({ syndrome, items, branch: items });
  const out = closure.applyElementSupportDecision(JSON.stringify(reasoning), { protectedByPrimary: false, context: { recordText: RECORD },
    elements: types.map((type) => ({ unit: { type, organs: [], sources: [], entryName: "", label: type, method: "" }, verdict: { verdict: "fail", distinct: 0, strict: true, observedQuotes: [] } })) });
  return JSON.parse(out).pathogenesis.natureDifferentiation.items;
};
check("2.1 撤证素：整栏只剩气滞时照留；带寒热虚实的照撤", () => {
  const damp = excess.EXCESS_ELEMENTS.find((row) => row.label === "湿").id, stasis = excess.EXCESS_ELEMENTS.find((row) => row.label === "血瘀").id;
  assert.deepEqual(applied(["气滞"], ["qi-stagnation"]), ["气滞"]);
  assert.deepEqual(applied(["气滞", "湿"], ["qi-stagnation"]), ["湿"], "还有别的病性时照撤");
  assert.deepEqual(applied(["气滞", "湿"], ["qi-stagnation", damp]), ["气滞"], "两条都撤时留气滞，与先后无关");
  assert.deepEqual(applied(["气滞", "湿"], [damp, "qi-stagnation"]), ["气滞"], "两条都撤时留气滞，与先后无关");
  assert.deepEqual(applied(["血瘀"], [stasis]), [], "对不上病历的血瘀照撤");
});
check("2.2 合写条目里已判不成立的痰、瘀、寒、火不带回来；证名自带病性的不留气滞（复核）", () => {
  const damp = excess.EXCESS_ELEMENTS.find((row) => row.label === "湿").id, stasis = excess.EXCESS_ELEMENTS.find((row) => row.label === "血瘀").id, phlegm = excess.EXCESS_ELEMENTS.find((row) => row.label === "痰").id;
  for (const [item, types] of [["气滞血瘀", ["qi-stagnation", stasis]], ["气滞痰阻", ["qi-stagnation", phlegm]], ["气滞湿阻", ["qi-stagnation", damp]], ["痰气郁结", ["qi-stagnation", phlegm]]]) assert.deepEqual(applied([item], types), [], item);
  for (const syndrome of ["风寒袭肺证", "风热犯肺证", "肺气虚证"]) assert.deepEqual(applied(["气滞"], ["qi-stagnation"], syndrome), [], syndrome);
  assert.deepEqual(applied(["气滞"], ["qi-stagnation"], "胃气不和证"), ["气滞"]);
});

const safety = await lib("diagnosis-safety");
const LENS = "经方思路看六经归属与方证眼目，本例仅见流涕、咳嗽，未见恶寒发热、汗出、脉浮紧或浮数等六经表证眼目，尚不能锁定具体经方方证。";
const lensCase = (rationale, record = "流涕，咳嗽，咳痰。") => {
  const reasoning = { ...m03({ syndrome: "肺气上逆证", items: ["气逆"], basis: "咳嗽" }) };
  reasoning.overview = { ...reasoning.overview, tcmDiagnosticRationale: rationale, tcmDiseaseRationale: "流涕、咳嗽，属咳嗽。" };
  reasoning.westernDiagnosis = { primary: { name: "急性上呼吸道感染" }, differentials: [] };
  const state = { id: "t", patient: { sex: "女", age: "30" }, chiefComplaint: "咳嗽3天", symptoms: { 现病史: record }, vitals: {} };
  const sanitized = safety.sanitizeUngroundedRedFlagNegations(wrap(reasoning), state);
  return unwrap(visible.applyM03AdvisoryQualityBoundaries(sanitized, `主诉：咳嗽3天。现病史：${record}`)).overview.tcmDiagnosticRationale;
};
check("5.1 眼目句里「未见哪几项」的小句原样保留", () => {
  for (const lens of [LENS, "扶阳学派看阴阳实据，本例未见畏寒肢冷、脉沉微；尚缺阳虚阴盛的实据。", "经方思路看六经归属，本例以咳嗽为主，但无汗出、恶寒、脉浮紧等方证眼目，尚不能锁定具体经方。"]) {
    assert.equal(lensCase(`流涕、咳嗽为肺失宣肃。${lens}`), `流涕、咳嗽为肺失宣肃。${lens}`);
  }
});
check("5.2 眼目句以外的否认照旧核对", () => {
  const out = lensCase(`流涕、咳嗽，无胸痛，为肺失宣肃。${LENS}`);
  assert.doesNotMatch(out, /，无胸痛/u, out);
  assert.ok(out.endsWith(LENS), out);
});
check("5.3 眼目句里与病历相反的「未见」不护，照删", () => {
  const out = lensCase(`流涕、咳嗽为肺失宣肃。经方思路看六经归属，本例未见恶寒，未见汗出，以下按常规辨证处理。`, "流涕，咳嗽，恶寒明显。");
  assert.doesNotMatch(out, /未见恶寒/u, out);
  assert.match(out, /未见汗出/u, out);
});
check("5.4 病历没有舌脉时，眼目句里替本例写的阳性舌脉、化验、红旗否认照旧换掉（复核）", () => {
  const fabricated = lensCase("流涕、咳嗽为肺失宣肃。经方思路看六经归属，本例见流涕、咳嗽、脉浮紧、舌苔薄白，合太阳伤寒证。");
  assert.doesNotMatch(fabricated, /脉浮紧|苔薄白/u, fabricated);
  const signs = lensCase("流涕、咳嗽为肺失宣肃。经方思路看六经归属，本例无汗、恶寒、脉浮紧等太阳伤寒方证俱备。");
  assert.doesNotMatch(signs, /脉浮紧/u, signs);
  const recorded = lensCase("流涕、咳嗽为肺失宣肃。经方思路看六经归属，本例无汗、恶寒、脉浮紧等太阳伤寒见证。");
  assert.doesNotMatch(recorded, /脉浮紧/u, recorded);
  const bare = lensCase("流涕、咳嗽为肺失宣肃。经方思路看六经归属，本例无恶寒、脉浮紧，属太阳。");
  assert.doesNotMatch(bare, /脉浮紧/u, bare);
  const denied = lensCase("流涕、咳嗽为肺失宣肃。经方思路看六经归属，本例无咯血、胸痛，未见恶寒而血常规正常。");
  assert.doesNotMatch(denied, /无咯血|血常规正常/u, denied);
  const ordinary = lensCase("流涕、咳嗽，未见咯血、呼吸困难，为肺失宣肃。");
  assert.doesNotMatch(ordinary, /未见咯血/u, ordinary);
  for (const plain of ["从四诊看，流涕、咳嗽，无咯血、无黑便，血常规正常，舌红苔黄，脉浮数。", "流涕、咳嗽，无呼吸困难，血常规正常，舌红苔黄，脉滑数，未见六经典型眼目，以下按常规辨证处理。"]) {
    const out = lensCase(plain); assert.doesNotMatch(out, /无咯血|无黑便|无呼吸困难|血常规正常|舌红苔黄|脉浮数|脉滑数/u, out);
  }
});

// ── 6. 自拟方照留参考方名 ───────────────────────────────────────────────────────────
const provenance = await lib("tcm-formula-provenance");
const surface = await lib("delivered-surface");
const HERBS = ["柴胡", "枳壳", "白芍", "陈皮", "香附", "川芎", "炙甘草", "桔梗", "百部"].map((name) => ({ name, dose: "9g", role: "佐", function: "理气" }));
const selfDevised = (analysis, herbs = HERBS) => {
  const reasoning = { stage: "prescribe", schemaVersion: "tcm-cdss-reasoning-v2", overview: { tcmDiseaseName: "咳嗽", primarySyndrome: "气机失调证", recommendedFormulaNames: [] }, pathogenesis: { chain: [] }, therapy: {},
    formula: { candidates: [{ name: "自拟方", formulaNames: [], constructionType: "self_devised", herbs, formulaAnalysis: analysis, therapyMatch: "取柴胡疏肝散疏肝理气之意", applicable: "", notApplicable: "" }], patentAndWestern: [], modifications: [] }, nonPharma: {} };
  const enriched = provenance.enrichReasoning(structuredClone(reasoning), "主诉：咳嗽3天。现病史：咳嗽3天，胁胀。").reasoning;
  return { enriched: enriched.formula.candidates[0], delivered: surface.projectDeliveredReasoning(enriched).formula.candidates[0] };
};
check("6.1 参考方名照留：为底、之意、合用几种写法都不换成「本方」", () => {
  for (const [written, expected] of [
    ["本方以柴胡疏肝散为底方加减，柴胡为君，疏肝理气。", /^本方为自拟方，参照柴胡疏肝散化裁，柴胡为君/u],
    ["本方为自拟方，以柴胡疏肝散与止嗽散之意化裁，柴胡为君，疏肝理气。", /^本方为自拟方，以柴胡疏肝散与止嗽散之意化裁，柴胡为君/u],
    ["本方即柴胡疏肝散，柴胡为君，疏肝理气。", /^本方为自拟方，参照柴胡疏肝散化裁，柴胡为君/u],
  ]) {
    const { enriched, delivered } = selfDevised(written);
    assert.equal(enriched.constructionType, "self_devised");
    assert.equal(delivered.name, "自拟方");
    assert.match(delivered.formulaAnalysis, expected, written);
    assert.doesNotMatch(delivered.formulaAnalysis, /以本方|与本方|本方案|本方之意/u, written);
  }
});
check("6.2 对照：打开旧改写时方名被换成占位", () => {
  process.env.CDSS_V1_REWRITE_ON = "fp.selfDevisedPlaceholders";
  try { assert.match(selfDevised("本方为自拟方，以柴胡疏肝散与止嗽散之意化裁，柴胡为君，疏肝理气。").enriched.formulaAnalysis, /本方案/u); } finally { delete process.env.CDSS_V1_REWRITE_ON; }
});
check("6.3 参考方的承载药一味都不在处方里时不提它", () => {
  const herbs = ["陈皮", "茯苓", "白术", "炙甘草"].map((name) => ({ name, dose: "9g", role: "佐", function: "健脾" }));
  assert.doesNotMatch(selfDevised("本方为自拟方，以桔梗汤为底方加减，陈皮为君，理气健脾。", herbs).delivered.formulaAnalysis, /桔梗汤/u);
  assert.match(selfDevised("本方为自拟方，以桔梗汤为底方加减，桔梗为君，宣肺利咽。").delivered.formulaAnalysis, /桔梗汤/u);
});
check("6.5 参考方名不带药名时按组成核：处方里没有它三分之一的药就不提；真含了大半的照提（复核）", () => {
  const herbs = ["桑叶", "南沙参", "麦冬", "甘草"].map((name) => ({ name, dose: "9g", role: "佐", function: "清润" })), tail = "，桑叶疏风，南沙参养阴，麦冬生津，甘草调和诸药。";
  for (const opening of ["本方即四君子汤", "本方以补中益气汤为底方加减", "本方取半夏厚朴汤行气散结之意", "本方为自拟方，以四君子汤合二陈汤之意化裁", "本方为自拟方，全方实寓麻黄汤发汗解表之义"])
    assert.equal(selfDevised(`${opening}${tail}`, herbs).delivered.formulaAnalysis, `本方为自拟方${tail}`, opening);
  assert.equal(selfDevised("本方为自拟方，疏风润燥，全方实寓麻黄汤发汗解表之义，桑叶疏风，南沙参养阴，麦冬生津，甘草调和诸药。", herbs).delivered.formulaAnalysis, `本方为自拟方，疏风润燥${tail}`, "句中的「实寓X之义」");
  const four = ["党参", "白术", "茯苓", "炙甘草", "陈皮"].map((name) => ({ name, dose: "9g", role: "佐", function: "健脾" }));
  assert.match(selfDevised("本方以四君子汤为底方加减，党参为君，健脾益气，白术、茯苓为臣，陈皮理气，炙甘草调和。", four).delivered.formulaAnalysis, /^本方为自拟方，参照四君子汤化裁/u);
  assert.match(selfDevised("本方参照乌头汤化裁，因药典孕妇禁用川乌，去川乌，以桑叶易其祛风之任，南沙参、麦冬养阴，甘草调和诸药。", herbs).delivered.formulaAnalysis, /参照乌头汤化裁/u, "模型写明为什么去掉的不动");
});
check("6.4 编译补的「原方中的朱砂粉毒性较大，本方未用」在自拟方里照旧去掉", () => {
  assert.doesNotMatch(selfDevised("本方以柴胡疏肝散为基础加减。原方中的朱砂粉毒性较大，本方未用。柴胡为君，疏肝理气。").delivered.formulaAnalysis, /朱砂|未用/u);
});

// ── 7. 西医鉴别理由 ───────────────────────────────────────────────────────────────
const westernReason = (reason, record) => {
  const reasoning = m03({ syndrome: "气机失调证", items: ["气滞"] });
  reasoning.pathogenesis.chain = [{ nodeId: "P1", patientFact: "头晕3天", syndromeEvidence: "头晕3天", pathogenesis: "气机不畅", therapyDirection: "理气" }];
  reasoning.westernDiagnosis = { primary: { name: "头晕待查", supportingFacts: ["头晕3天"], status: "考虑", confidence: "中" }, differentials: [{ name: "后循环缺血", reason, distinguishingPoints: "步态不稳", nextCheck: "头颅影像" }] };
  return unwrap(visible.groundStructuredPatientFacts(wrap(reasoning), record)).westernDiagnosis.differentials[0].reason;
};
check("7.1 说某一类患者的理由照留；断言本例而与病历相反、病历没有的照旧不采纳", () => {
  const record = "主诉：头晕3天\n现病史：头晕3天，否认反酸烧心\n既往史：高血压10年";
  for (const reason of ["老年高血压患者需排除中枢性病因", "高龄患者心悸需排除房颤", "年轻患者血压升高需排查继发因素"]) assert.equal(westernReason(reason, record), reason);
  assert.match(westernReason("本例存在明显反酸烧心", record), /未予采纳/u);
  assert.match(westernReason("患者反酸烧心明显", record), /未予采纳/u);
  // 复核：前面隔着连词、介词的「患者」说的仍是本例。
  for (const lead of ["但", "而", "且", "因", "因为", "由于", "鉴于", "结合", "考虑到", "既然", "目前", "该", "56岁"]) assert.match(westernReason(`${lead}患者存在明显反酸烧心`, record), /未予采纳/u, lead);
});

// ── 8. 换西医主诊断、定义性表现 ─────────────────────────────────────────────────────
const visit = await lib("western-visit-reason-check.server");
const defining = await lib("tcm-disease-defining-findings");
check("8.1 换主诊断后的依据与鉴别行说临床话", () => {
  const out = JSON.parse(visit.applyWesternVisitReasonDecision(JSON.stringify({ westernDiagnosis: { primary: { name: "过敏性鼻炎", clinicalRationale: "x" }, candidates: [], differentials: [] } }), { checkedName: "过敏性鼻炎", name: "肌肉拉伤", lead: "右小腿肌肉拉伤" })).westernDiagnosis;
  assert.equal(out.primary.clinicalRationale, "本次主诉为右小腿肌肉拉伤，考虑肌肉拉伤；过敏性鼻炎不能解释这一主诉，列入鉴别。");
  assert.equal(out.differentials[0].name, "过敏性鼻炎");
  assert.doesNotMatch(JSON.stringify(out), /主诉之外另记录|解释不了|单独考虑/u);
});
check("8.2 头顶疼痛就是头痛；真没有写明的说清关系到什么", () => {
  const caveat = (disease, record) => { const pathogenesis = { uncertainties: [] }; defining.withDiseaseDefiningFindingCaveat({ tcmDiseaseName: disease }, record, pathogenesis); return pathogenesis.uncertainties; };
  assert.deepEqual(caveat("头痛", "主诉：头顶部疼痛3天。现病史：头顶部疼痛3天。"), []);
  assert.deepEqual(caveat("头痛", "主诉：面部疼痛3天。现病史：面部疼痛3天。").map((row) => row.reason), ["病历没有写明有无此项，关系到是否按头痛考虑"]);
});

// ── 9. 男性的急诊提示 ─────────────────────────────────────────────────────────────
const boundary = await lib("candidate-boundary-text");
check("9.1 男性不写阴道出血；绝经后女性照留", () => {
  const signs = ["腹痛剧烈", "腹痛伴阴道异常出血", "便血"];
  assert.deepEqual(boundary.signListForPopulation(signs, { reproductive: false, pregnancy: false, ageYears: 62, male: true }), ["腹痛剧烈", "便血"]);
  assert.deepEqual(boundary.signListForPopulation(signs, { reproductive: false, pregnancy: false, ageYears: 66, male: false }), signs);
});

{
  // 入口：按登记性别传进去（桩回复，不发真实请求）。
  const followup = await lib("m05-followup-authoring.server"), types = await lib("diagnosis-types");
  Object.assign(process.env, { AI_TEXT_PROVIDER: "openai-compatible", OPENAI_API_KEY: "test-only-placeholder", OPENAI_BASE_URL: "https://api.deepseek.com", OPENAI_MODEL: "deepseek-flash", CONTROLLED_TERMINOLOGY_MODEL: "deepseek-flash", });
  const reply = { reviewFocus: "复诊时医生会重点了解腹痛的程度和发作次数有没有减少，并查看舌象和脉象；请您服药期间留意并记下这些变化。", efficacyCriteria: "腹痛逐渐减轻、发作次数减少，说明治疗有效。",
    lifestyle: "饮食清淡，少吃油腻、甜食和辛辣；避免久坐久站，腹部注意保暖；作息规律，不熬夜。", dimensions: ["睡眠", "食欲", "小便"], monitoringIndicators: ["腹痛程度", "腹痛发作次数", "活动是否受限"],
    urgentSigns: ["腹痛剧烈难忍", "腹痛伴阴道异常出血", "高热不退"], timeline: [] };
  const realFetch = globalThis.fetch, info = console.info; console.info = () => {};
  globalThis.fetch = async () => new Response(JSON.stringify({ id: "x", object: "chat.completion", created: 0, model: "deepseek-flash", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(reply) } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }), { headers: { "content-type": "application/json" } });
  const signs = {};
  try {
    for (const [name, patient, history] of [["男", { sex: "男", age: "62" }, "腹痛3天，无发热。"], ["女", { sex: "女", age: "62" }, "腹痛3天，无发热。"], ["未登记", { age: "62" }, "绝经12年，男性家属代诉，腹痛3天，无发热。"]]) {
      followup.resetAuthoredFollowupCache();
      const authored = await followup.authorFollowupClinicalContent(types.normalizeCaseStateInput({ id: `r1114-${name}`, patient, chiefComplaint: "腹痛3天", symptoms: { 现病史: history } }), { syndrome: "气滞腹痛", herbs: ["木香", "陈皮"] });
      signs[name] = authored?.urgentSigns;
    }
  } finally { globalThis.fetch = realFetch; console.info = info; followup.resetAuthoredFollowupCache(); }
  check("9.2 随访入口按登记性别去掉：男性没有阴道出血，女性照留", () => {
    assert.deepEqual(signs.男, ["腹痛剧烈难忍", "高热不退"]);
    assert.deepEqual(signs.女, reply.urgentSigns);
    assert.deepEqual(signs.未登记, reply.urgentSigns, "没登记性别时不从「男性家属代诉」猜（复核）");
  });
}

// ── 10. 西医鉴别要点里的查体占位句 ─────────────────────────────────────────────────
{
  const differential = (points, nextCheck) => {
    const reasoning = m03({ syndrome: "风热犯肺证", items: ["风热"] });
    reasoning.westernDiagnosis = { primary: { name: "急性上呼吸道感染", clinicalRationale: "咳嗽3天，符合急性上呼吸道感染。", supportingFacts: ["咳嗽3天"] }, candidates: [], differentials: [{ name: "急性支气管炎", reason: "咳嗽相似", distinguishingPoints: points, nextCheck }] };
    return surface.projectDeliveredReasoning(reasoning, { recordText: "主诉：咳嗽3天。现病史：咳嗽3天。" }).westernDiagnosis.differentials[0];
  };
  check("10.1 占位句移到建议检查，已写的检查不重复", () => {
    const moved = differential("急性支气管炎咳嗽常较突出；本例病程短，本次病历未记录肺部听诊、神经系统查体结果，需现场补充。", "肺部听诊");
    assert.equal(moved.distinguishingPoints, "急性支气管炎咳嗽常较突出；本例病程短。");
    assert.equal(moved.nextCheck, "肺部听诊；神经系统查体");
    assert.equal(differential("急性支气管炎咳嗽常较突出，本次病历未记录肺部听诊结果，需现场补充。", null).nextCheck, "肺部听诊");
  });
  check("10.3 占位句前面的标签、主语一并去掉，前面有内容的照留（复核）", () => {
    for (const [points, expected] of [
      ["查体鉴别：本次病历未记录心脏听诊结果，需现场补充，必要时行心脏超声。", "必要时行心脏超声。"],
      ["本例本次病历未记录腹部查体结果，需现场补充，既往有反流病史。", "既往有反流病史。"],
      ["肺炎多伴湿啰音，但本次病历未记录肺部听诊结果，需现场补充，需胸片鉴别。", "肺炎多伴湿啰音，需胸片鉴别。"],
      ["肺炎多伴湿啰音而本次病历未记录肺部听诊结果，需现场补充。", "肺炎多伴湿啰音。"],
    ]) assert.equal(differential(points, "胸片").distinguishingPoints, expected, points);
    assert.equal(differential("肺炎多伴湿啰音，本次病历未记录肺部听诊结果，需现场补充。", "建议完善胸部X线检查以明确").nextCheck, "建议完善胸部X线检查以明确；肺部听诊");
  });
  check("10.2 只有这一句时照留，没有这一句的不动", () => {
    const only = "本次病历未记录肺部听诊结果，需现场补充。";
    assert.equal(differential(only, "胸片").distinguishingPoints, only);
    const plain = differential("急性支气管炎咳嗽常较突出。", "胸片");
    assert.deepEqual([plain.distinguishingPoints, plain.nextCheck], ["急性支气管炎咳嗽常较突出。", "胸片"]);
  });
}

// ── 11. 「无 A 及 B 记录」说的是没有记录，不是没有问到 ─────────────────────────────────
check("11.1 列举末尾是「记录」的整串不动；没有「记录」的照旧写未诉", () => {
  const record = "主诉：咳嗽3天。现病史：咳嗽3天，少量白痰。", rewrite = (text) => visible.unrecordedNegativesAsNotReported(text, record);
  for (const kept of ["本例病程短，无高热及全身酸痛记录。", "本例无腰膝酸软、局部发凉、喜温喜按记录", "无发热及体重下降等报警表现记载，属咳嗽。"]) assert.equal(rewrite(kept), kept);
  assert.equal(rewrite("本例病程短，无高热及全身酸痛。"), "本例病程短，未诉高热及全身酸痛。");
  assert.match(rewrite("本例无高热、乏力，肺部听诊尚无记录。"), /未诉高热/u);
  // 复核：症状后面接的是「需检查」「及资料」的，症状仍是没问到的阴性。
  for (const text of ["本例无恶寒发热故需进一步检查。", "本例无黄痰咯血提示需进一步检查。", "本例无潮热盗汗及完整查体资料。", "本例无黑便、呕血及胃镜检查，暂按气滞论治。", "本例无黄痰咯血故需补充记录。"]) assert.match(rewrite(text), /^本例未诉/u, text);
});

// ── 12. 外感而寒热分不清时的规范名 ───────────────────────────────────────────────────
{
  const neutral = await lib("m03-disease-neutral-policy"), terms = await lib("clinical-terminology"), governance = await lib("clinical-governance-tables");
  const prompts = await lib("diagnosis-prompts");
  const policy = JSON.parse(readFileSync(new URL("../src/data/tcm-syndrome-name-policy.source.json", import.meta.url), "utf8")).diseaseNeutralPolicy;
  const own = Object.entries(policy).filter(([, item]) => item.undifferentiated).map(([disease, item]) => [disease, item.undifferentiated]);
  check("12.1 名与编号照国标，不规范写法都不是规范名", () => {
    assert.deepEqual(own.map(([disease, item]) => [disease, item.name]).sort(), [["咳嗽", "风邪犯肺证"], ["感冒", "风邪袭表证"]].sort());
    for (const [, item] of own) {
      const entry = governance.resolveTcmSyndromeTerm(item.name).entry;
      assert.deepEqual([governance.resolveNationalStandardTcmSyndromeTerm(item.name)?.standardTerm, entry?.standardNumber], [item.name, item.standardRef]);
      assert.ok(item.guidance.includes(item.name) && item.sourceRef.quote.length > 12);
      for (const form of item.ungovernedForms) assert.equal(terms.governedSyndromeName(form), false, form);
    }
  });
  check("12.2 只有候选里有本病时才附这一段", () => {
    const record = "主诉：咳嗽3天。现病史：咳嗽3天，流涕。";
    assert.match(neutral.diseaseNeutralPrompt(["咳嗽"], record), /咳嗽｜[^\n]*风邪犯肺证[^\n]*止嗽散加减/u);
    assert.match(neutral.diseaseNeutralPrompt(["感冒"], record), /感冒｜[^\n]*风邪袭表证/u);
    assert.doesNotMatch(neutral.diseaseNeutralPrompt(["眩晕", "胃痛", "腰痛"], record), /规范名|风邪/u);
  });
  const settle = (disease, syndrome, { items = ["外邪"], because = "流涕咽痛", locked = [], record = `主诉：${disease}3天。现病史：流涕、咽痛3天。` } = {}) => {
    const reasoning = { overview: { tcmDiseaseName: disease, primarySyndrome: syndrome, secondarySyndromes: [], tcmDiagnosticRationale: `${because}，故属${syndrome}。`, recommendedFormulaNames: locked, recommendedFormulaDirection: locked.length ? `${locked[0]}加减` : "" },
      pathogenesis: { natureDifferentiation: { items, rootDeficiency: [], branchExcess: [] } }, therapy: { overallMethod: "疏风宣肺，止咳化痰" } };
    surface.withGovernedSyndromeNames(reasoning, record);
    return [reasoning.overview.primarySyndrome, reasoning.overview.tcmDiagnosticRationale];
  };
  check("12.3 不规范写法换成规范名并同步依据；写了寒热的、久咳的功能名、别的病都不动", () => {
    assert.deepEqual(settle("感冒", "肺卫表证"), ["风邪袭表证", "流涕咽痛，故属风邪袭表证。"]);
    assert.deepEqual(settle("咳嗽", "外邪犯肺证"), ["风邪犯肺证", "流涕咽痛，故属风邪犯肺证。"]);
    for (const [disease, syndrome] of [["感冒", "风热犯表证"], ["咳嗽", "肺气上逆证"], ["咳嗽", "痰湿蕴肺证"]]) assert.equal(settle(disease, syndrome)[0], syndrome);
    assert.notEqual(settle("鼻鼽", "肺卫表证")[0], "风邪袭表证");
  });
  check("12.5 分析里没有外感邪气、或本虚的不换；换了会让已锁定的方剂失效的不换（复核）", () => {
    const chronic = { items: ["气逆"], because: "咳嗽反复3年，为肺失宣降、肺气上逆", record: "主诉：反复咳嗽3年。现病史：反复咳嗽3年，无鼻塞流涕。" };
    assert.equal(settle("咳嗽", "肺卫失宣证", chronic)[0], "肺卫失宣证");
    assert.equal(settle("咳嗽", "肺卫失宣证", { ...chronic, because: "无外感征象，为肺失宣降" })[0], "肺卫失宣证", "「无外感征象」不算写了外感");
    assert.equal(settle("感冒", "肺卫不和证", { items: ["气虚"], because: "自汗畏风乏力，外邪易袭，为肺气不足、卫表不固" })[0], "肺卫不和证");
    assert.equal(settle("咳嗽", "肺卫失宣证", { because: "受凉后咳嗽，为风邪犯肺、肺失宣肃" })[0], "风邪犯肺证");
    const record = "主诉：咳嗽3天\n现病史：患者3天前受凉后出现咳嗽，咽痒，咯少量痰，流涕。";
    assert.equal(settle("咳嗽", "外邪犯肺证", { because: "咳嗽咽痒，为外邪犯于肺卫，肺失宣肃", locked: ["止嗽散"], record })[0], "外邪犯肺证", "止嗽散在新证名下核不过，留原名");
    assert.equal(settle("咳嗽", "外邪犯肺证", { because: "咳嗽咽痒，为外邪犯于肺卫，肺失宣肃", record })[0], "风邪犯肺证");
  });
  check("12.4 开方照「没有分寒热」对待，说法与证名相符；写了寒热的不附", () => {
    const restraint = (disease, syndrome) => prompts.m04CaseFormulaRestraintContext({ patient: { sex: "女", age: 34 }, chiefComplaint: `${disease}3天`, symptoms: {}, conversation: [], reasoningDiagnose: m03({ syndrome, items: ["风"] }) });
    assert.match(restraint("感冒", "风邪袭表证"), /「风邪袭表证」只定了外感风邪，没有定寒热虚实/u);
    assert.match(restraint("咳嗽", "肺气上逆证"), /「肺气上逆证」只定了病位与功能失常，没有定寒热虚实/u);
    assert.equal(restraint("感冒", "风热犯表证"), "");
    assert.deepEqual(["风邪犯肺证", "气滞证", "风寒袭肺证"].map(terms.syndromeWithoutColdHeat), [true, true, false]);
  });
}

// ── 13. 药名后面的服药时长不是药名 ─────────────────────────────────────────
{
  const polarity = await lib("clinical-polarity");
  const recorded = (text) => polarity.recordedMedicationMentions(text).names, self = (text) => polarity.selfTakenMedicationMentions(text);
  check("13.1 汉字写的时长不进药名，三处读法同判；只写了时长的不算写了药名", () => {
    for (const [text, name] of [["长期服用阿司匹林半年", "阿司匹林"], ["口服二甲双胍两年", "二甲双胍"], ["自服头孢三天", "头孢"], ["服用布洛芬一次", "布洛芬"]]) {
      assert.deepEqual(recorded(text), [name], text);
      assert.deepEqual(self(text), [name], text);
    }
    for (const text of ["服用一段时间", "口服三个月"]) { assert.deepEqual(recorded(text), [], text); assert.deepEqual(self(text), [], text); }
    assert.equal(polarity.cleanedMedicationNameCandidate("阿司匹林半年"), "阿司匹林");
  });
  check("13.2 药名本身带数字词、年月字的不动", () => {
    for (const name of ["三七片", "六味地黄丸", "千金片", "百令胶囊", "复方丹参滴丸", "维生素B12", "五粒回春丸"]) {
      assert.deepEqual(recorded(`长期服用${name}`), [name], name);
      assert.equal(polarity.cleanedMedicationNameCandidate(name), name);
    }
    for (const name of ["五粒回春丸", "一粒止痛丸", "一片天祛风止痛片"]) assert.deepEqual(self(`自服${name}`), [name], name);
  });
}

// ── 14. 复诊警示里只剩部位的一项 ──────────────────────────────────────────────────────
check("14.1 「牙龈」「背部」是部位，不写成「原有的牙龈加重」；完整的表现照改写", () => {
  const record = "患者年龄：30岁\n牙龈冷热刺激痛3天\n牙龈冷热刺激痛3天，伴恶心出汗、背部酸胀、口苦。", run = (text) => surface.withoutRecordedFutureConditions(text, record);
  for (const kept of ["若出现牙龈或面部肿胀，请立即就医。", "若出现背部及胸部剧痛，请立即就医。"]) assert.equal(run(kept), kept);
  assert.equal(run("若出现恶心，请立即就医。"), "若原有的恶心加重或持续不缓解，请立即就医。");
  assert.equal(run("若出现口苦，请及时复诊。"), "若原有的口苦加重或持续不缓解，请及时复诊。");
  // 复核：带着部位字的完整病症照改写，不对已有气胸的病人写「若出现气胸」。
  for (const [finding, history] of [["气胸", "右侧自发性气胸2天，伴胸闷。"], ["板状腹", "腹部压痛明显，呈板状腹。"], ["干眼", "双眼干眼1个月。"], ["脑供血不足", "脑供血不足，头晕3天。"], ["缺乳", "产后缺乳5天。"], ["垂腕", "右臂外伤后垂腕3天。"]])
    assert.equal(surface.withoutRecordedFutureConditions(`若出现${finding}，请立即就医。`, `主诉：${history}`), `若原有的${finding}加重或持续不缓解，请立即就医。`, finding);
});

// ── 15. 没记舌脉时，模型写的舌脉一律换掉；并列的两个脉名一起换 ─────────────────────────────────────
{
  const types = await lib("diagnosis-types");
  const state = types.normalizeCaseStateInput({ patient: { sex: "女", age: 40 }, chiefComplaint: "咳嗽3天", symptoms: { 现病史: "咳嗽3天，流涕，咽痛，头痛，无发热。" }, conversation: [] });
  const run = (text) => safety.sanitizeUngroundedRedFlagNegations(text, state);
  check("15.1 「脉细或细数」整个换掉，不剩「或细数」；说查了有什么用的只写「脉象」（第三批）", () => {
    assert.equal(run("脉细或细数可区分风燥与阴虚"), "脉象可区分风燥与阴虚");
    assert.equal(run("脉滑或濡数可助定风痰与湿热"), "脉象可助定风痰与湿热");
  });
  check("15.2 说「有助于、可区分、非…之、方证眼目」的句子里替本例写的舌脉照旧换掉（复核）", () => {
    for (const [text, expected] of [["脉弦为肝郁之征", "脉象待核实为肝郁之征"], ["本例无汗、脉浮紧等为表实之象", "本例无汗、脉象待核实等为表实之象"], ["脉浮紧，为风寒束表", "脉象待核实，为风寒束表"], ["咳嗽、脉浮等为表证", "咳嗽、脉象待核实等为表证"],
      ["舌红少苔有助于明确燥热伤肺", "舌象待核实"], ["本例脉浮数合银翘散方证眼目", "本例脉象待核实合银翘散方证眼目"], ["本例无发热而见脉浮数之热象", "本例无发热而见脉象待核实之热象"], ["非外感风寒而属脉沉细之里虚", "非外感风寒而属脉象待核实之里虚"]]) assert.equal(run(text), expected);
  });
}

// ── 16. 流派眼目句只有句末标点不同时不再接一遍 ─────────────────────────────────────────
{
  const coverage = await lib("m03-rationale-coverage.server");
  const lens = "经方思路看本例入睡困难、口干，属虚热扰神之虚烦不得眠，故取养血清热安神之方";
  const input = { rationale: `入睡困难为虚热扰神。${lens}。`, findings: ["入睡困难", "口干", "腰酸"], missing: ["口干", "腰酸"], primary: "阴虚火旺证", secondary: [] };
  const body = "入睡困难、心烦为阴虚火旺、虚热扰神；口干为阴津不足、不能上承；腰酸为肾阴亏虚、腰府失养；舌红少苔为阴虚内热之象。";
  check("16.1 重写稿把这一句放在末尾、没写句号：只留一遍；真漏了的照旧接回", () => {
    const count = (text) => text.split("经方思路看").length - 1;
    const kept = coverage.acceptedRationaleRewrite(`${body}${lens}`, input), appended = coverage.acceptedRationaleRewrite(body, input);
    assert.equal(count(kept), 1, kept); assert.equal(count(appended), 1, appended); assert.ok(appended.endsWith(`${lens}。`));
  });
}

// ── 17. 待核实的理由被删空的整条不交付 ────────────────────────────────────────────────
check("17.1 理由只剩与已明确病机相反的话：整条不交付；理由里还有别的话的照留", () => {
  const rows = (reason) => {
    const reasoning = m03({ syndrome: "风寒束表证", items: ["风", "寒"], basis: "恶寒、无汗" });
    reasoning.pathogenesis.natureDifferentiation.resolution = "resolved";
    reasoning.pathogenesis.uncertainties = [{ item: "脉浮数而畏寒无汗", reason, affects: "随证加减" }];
    return surface.projectDeliveredReasoning(reasoning, { recordText: "主诉：咳嗽2天。现病史：咳嗽2天，恶寒、无汗，流清涕。舌苔薄白，脉浮数。" }).pathogenesis.uncertainties;
  };
  assert.deepEqual(rows("寒热属性难定，尚待核实"), []);
  assert.deepEqual(rows("寒热属性难定，另需了解小便黄赤与否").map((row) => [row.item, /小便黄赤/u.test(row.reason)]), [["脉浮数而畏寒无汗", true]]);
  // 复核：理由只是「病历未记录」「尚待核实」这类套话的，条目（过敏史、胸片、肝肾功能）照留。
  const kept = (settled) => { const reasoning = m03({ syndrome: settled ? "风热犯肺证" : "肺气上逆证", items: settled ? ["风", "热"] : ["气逆"], basis: "咳嗽" }); if (settled) reasoning.pathogenesis.natureDifferentiation.resolution = "resolved";
    reasoning.pathogenesis.uncertainties = [["既往药物过敏史", "尚待核实"], ["胸部影像学检查", "待核实"], ["肝肾功能", "病历未记录"]].map(([item, reason]) => ({ item, reason, affects: "用药安全" }));
    return surface.projectDeliveredReasoning(reasoning, { recordText: settled ? "主诉：咳嗽3天。现病史：咳嗽3天，黄痰。舌红苔黄，脉浮数。" : RECORD }).pathogenesis.uncertainties.map((row) => row.item); };
  for (const settled of [true, false]) assert.deepEqual(kept(settled), ["既往药物过敏史", "胸部影像学检查", "肝肾功能"], String(settled));
});

if (failures.length) { console.error(`r1114 nature: ${passed} passed, ${failures.length} failed\n\n${failures.join("\n")}`); process.exit(1); }
console.log(`r1114 nature: ${passed} checks passed`);
