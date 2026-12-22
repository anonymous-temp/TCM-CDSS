#!/usr/bin/env node
/**
 * 第一一四轮第二批：病性栏不再是空的。
 *
 * 真实病历 461 份里 69 份交付的病性栏是空的，69 份模型都写了：写成「气机失调」「气机不畅」「肺气上逆」这类机理句的被当成填错栏删掉，
 * 只写「气滞」而病历没有胀痛的被撤掉。现在：
 *  1 说得出病性的机理句换成病性词（气机…→气滞，上逆→气逆），不整条删；
 *  2 撤证素撤到整栏为空时，气滞、气逆照留；带寒热虚实的照撤；
 *  3 交付前三栏仍空而证名说的是气机失常的，按证名写回，按有界交付并说明还缺哪几项定寒热；
 *  4 已有病性的栏不加东西。
 * 另：辨证依据里流派眼目那一句（「经方思路看六经归属…本例仅见…，未见恶寒发热、汗出、脉浮紧等六经表证眼目」）不逐项改成
 * 「病历尚未确认X是否存在」「未诉脉浮紧」；眼目句以外的否认照旧核对，与病历相反的照删。
 */
import assert from "node:assert/strict";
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
check("3.2 证名没说气机失常的不补；外感表证照旧写外邪", () => {
  const blank = m03({ syndrome: "心神不宁证", items: [], branch: [], basis: "" });
  visible.withAxisBookkeepingFromFinalContent(blank, RECORD);
  assert.deepEqual(blank.pathogenesis.natureDifferentiation.items, []);
  const exterior = m03({ syndrome: "外邪犯肺证", items: [], branch: [], basis: "" });
  visible.withAxisBookkeepingFromFinalContent(exterior, RECORD);
  assert.deepEqual(exterior.pathogenesis.natureDifferentiation.items, ["外邪"]);
});
check("4.1 已有病性的栏不加气滞、气逆", () => {
  const record = "主诉：咳嗽3天。现病史：咳嗽3天，恶寒，无汗，流清涕。";
  const nature = deliver({ syndrome: "风寒袭肺、肺气上逆证", items: ["风寒"], basis: "恶寒；无汗；流清涕" }, record);
  assert.ok(!nature.items.includes("气逆"), JSON.stringify(nature.items));
  assert.ok(nature.items.some((item) => /寒/u.test(item)));
});
const closure = await lib("m03-syndrome-element-closure.server");
const excess = await lib("analysis-element-closure");
check("2.1 撤证素：整栏只剩气滞时照留；带寒热虚实的照撤", () => {
  const applied = (items, types) => {
    const reasoning = m03({ syndrome: "脾胃不和证", items, branch: items });
    const out = closure.applyElementSupportDecision(JSON.stringify(reasoning), { protectedByPrimary: false, context: { recordText: RECORD },
      elements: types.map((type) => ({ unit: { type, organs: [], sources: [], entryName: "", label: type, method: "" }, verdict: { verdict: "fail", distinct: 0, strict: true, observedQuotes: [] } })) });
    return JSON.parse(out).pathogenesis.natureDifferentiation.items;
  };
  const damp = excess.EXCESS_ELEMENTS.find((row) => row.label === "湿").id, stasis = excess.EXCESS_ELEMENTS.find((row) => row.label === "血瘀").id;
  assert.deepEqual(applied(["气滞"], ["qi-stagnation"]), ["气滞"]);
  assert.deepEqual(applied(["气滞", "湿"], ["qi-stagnation"]), ["湿"], "还有别的病性时照撤");
  assert.deepEqual(applied(["气滞", "湿"], ["qi-stagnation", damp]), ["气滞"], "两条都撤时留气滞，与先后无关");
  assert.deepEqual(applied(["气滞", "湿"], [damp, "qi-stagnation"]), ["气滞"], "两条都撤时留气滞，与先后无关");
  assert.deepEqual(applied(["血瘀"], [stasis]), [], "对不上病历的血瘀照撤");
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
check("5.1 流派眼目句原样保留", () => {
  for (const lens of [LENS, "从卫气营血看，本例无高热、口渴、舌绛，未见营血分征象，以下按常规辨证处理。", "扶阳学派看阴阳实据，本例未见畏寒肢冷、脉沉微；无阳虚阴盛的实据。"]) {
    assert.equal(lensCase(`流涕、咳嗽为肺失宣肃。${lens}`), `流涕、咳嗽为肺失宣肃。${lens}`);
  }
});
check("5.2 眼目句以外的否认照旧核对", () => {
  const out = lensCase(`流涕、咳嗽，无胸痛，为肺失宣肃。${LENS}`);
  assert.doesNotMatch(out, /，无胸痛/u, out);
  assert.ok(out.endsWith(LENS), out);
});
check("5.3 眼目句里与病历相反的否认照删", () => {
  const out = lensCase(`流涕、咳嗽为肺失宣肃。经方思路看六经归属，本例未见恶寒，未见汗出，以下按常规辨证处理。`, "流涕，咳嗽，恶寒明显。");
  assert.doesNotMatch(out, /未见恶寒/u, out);
  assert.match(out, /未见汗出/u, out);
});

if (failures.length) { console.error(`r1114 nature: ${passed} passed, ${failures.length} failed\n\n${failures.join("\n")}`); process.exit(1); }
console.log(`r1114 nature: ${passed} checks passed`);
