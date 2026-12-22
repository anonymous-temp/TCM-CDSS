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
 * 第一批盲评抓到的几类服务端残句（两版都有）：自拟方方义里的参考方名换成「本方」、西医鉴别理由被误判成「与病历记录不一致，未予采纳」、
 * 改换西医主诊断时的系统话、「X：病历尚未记明该表现」、男性的急诊提示写着阴道出血。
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
  const herbs = ["陈皮", "茯苓", "白术"].map((name) => ({ name, dose: "9g", role: "佐", function: "健脾" }));
  assert.doesNotMatch(selfDevised("本方为自拟方，以桔梗汤为底方加减，陈皮为君，理气健脾。", herbs).delivered.formulaAnalysis, /桔梗汤/u);
  assert.match(selfDevised("本方为自拟方，以桔梗汤为底方加减，桔梗为君，宣肺利咽。").delivered.formulaAnalysis, /桔梗汤/u);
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
    for (const [sex, age] of [["男", "62"], ["女", "62"]]) {
      followup.resetAuthoredFollowupCache();
      const authored = await followup.authorFollowupClinicalContent(types.normalizeCaseStateInput({ id: `r1114-${sex}`, patient: { sex, age }, chiefComplaint: "腹痛3天", symptoms: { 现病史: "腹痛3天，无发热。" } }), { syndrome: "气滞腹痛", herbs: ["木香", "陈皮"] });
      signs[sex] = authored?.urgentSigns;
    }
  } finally { globalThis.fetch = realFetch; console.info = info; followup.resetAuthoredFollowupCache(); }
  check("9.2 随访入口按登记性别去掉：男性没有阴道出血，女性照留", () => {
    assert.deepEqual(signs.男, ["腹痛剧烈难忍", "高热不退"]);
    assert.deepEqual(signs.女, reply.urgentSigns);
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
    assert.equal(moved.nextCheck, "肺部听诊、神经系统查体");
    assert.equal(differential("急性支气管炎咳嗽常较突出，本次病历未记录肺部听诊结果，需现场补充。", null).nextCheck, "肺部听诊");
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
  for (const kept of ["本例病程短，无高热及全身酸痛记录。", "本例无腰膝酸软、局部发凉、喜温喜按记录", "但无吸烟史、哮鸣音及肺功能检查，暂不支持"]) assert.equal(rewrite(kept), kept);
  assert.equal(rewrite("本例病程短，无高热及全身酸痛。"), "本例病程短，未诉高热及全身酸痛。");
  assert.match(rewrite("本例无高热、乏力，肺部听诊尚无记录。"), /未诉高热/u);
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
  const settle = (disease, syndrome) => {
    const reasoning = { overview: { tcmDiseaseName: disease, primarySyndrome: syndrome, secondarySyndromes: [], tcmDiagnosticRationale: `流涕咽痛，故属${syndrome}。` }, pathogenesis: {}, therapy: {} };
    surface.withGovernedSyndromeNames(reasoning, `主诉：${disease}3天。现病史：流涕、咽痛3天。`);
    return [reasoning.overview.primarySyndrome, reasoning.overview.tcmDiagnosticRationale];
  };
  check("12.3 不规范写法换成规范名并同步依据；写了寒热的、久咳的功能名、别的病都不动", () => {
    assert.deepEqual(settle("感冒", "肺卫表证"), ["风邪袭表证", "流涕咽痛，故属风邪袭表证。"]);
    assert.deepEqual(settle("咳嗽", "外邪犯肺证"), ["风邪犯肺证", "流涕咽痛，故属风邪犯肺证。"]);
    for (const [disease, syndrome] of [["感冒", "风热犯表证"], ["咳嗽", "肺气上逆证"], ["咳嗽", "痰湿蕴肺证"]]) assert.equal(settle(disease, syndrome)[0], syndrome);
    assert.notEqual(settle("鼻鼽", "肺卫表证")[0], "风邪袭表证");
  });
  check("12.4 开方照「没有分寒热」对待，说法与证名相符；写了寒热的不附", () => {
    const restraint = (disease, syndrome) => prompts.m04CaseFormulaRestraintContext({ patient: { sex: "女", age: 34 }, chiefComplaint: `${disease}3天`, symptoms: {}, conversation: [], reasoningDiagnose: m03({ syndrome, items: ["风"] }) });
    assert.match(restraint("感冒", "风邪袭表证"), /「风邪袭表证」只定了外感风邪，没有定寒热虚实/u);
    assert.match(restraint("咳嗽", "肺气上逆证"), /「肺气上逆证」只定了病位与功能失常，没有定寒热虚实/u);
    assert.equal(restraint("感冒", "风热犯表证"), "");
    assert.deepEqual(["风邪犯肺证", "气滞证", "风寒袭肺证"].map(terms.syndromeWithoutColdHeat), [true, true, false]);
  });
}

// ── 13. 药名后面的服药时长、前面的片数不是药名 ─────────────────────────────────────────
{
  const polarity = await lib("clinical-polarity");
  const recorded = (text) => polarity.recordedMedicationMentions(text).names, self = (text) => polarity.selfTakenMedicationMentions(text);
  check("13.1 汉字写的时长与片数不进药名，三处读法同判；只写了时长的不算写了药名", () => {
    for (const [text, name] of [["长期服用阿司匹林半年", "阿司匹林"], ["口服二甲双胍两年", "二甲双胍"], ["自服头孢三天", "头孢"], ["服用布洛芬一次", "布洛芬"], ["每晚口服一片阿托伐他汀", "阿托伐他汀"]]) {
      assert.deepEqual(recorded(text), [name], text);
      assert.deepEqual(self(text), [name], text);
    }
    for (const text of ["服用一段时间", "口服三个月"]) { assert.deepEqual(recorded(text), [], text); assert.deepEqual(self(text), [], text); }
    assert.equal(polarity.cleanedMedicationNameCandidate("阿司匹林半年"), "阿司匹林");
  });
  check("13.2 药名本身带数字词、年月字的不动", () => {
    for (const name of ["三七片", "六味地黄丸", "千金片", "百令胶囊", "复方丹参滴丸", "维生素B12"]) {
      assert.deepEqual(recorded(`长期服用${name}`), [name], name);
      assert.equal(polarity.cleanedMedicationNameCandidate(name), name);
    }
  });
}

// ── 14. 复诊警示里只剩部位的一项 ──────────────────────────────────────────────────────
check("14.1 「牙龈」「背部」是部位，不写成「原有的牙龈加重」；完整的表现照改写", () => {
  const record = "患者年龄：30岁\n牙龈冷热刺激痛3天\n牙龈冷热刺激痛3天，伴恶心出汗、背部酸胀、口苦。", run = (text) => surface.withoutRecordedFutureConditions(text, record);
  for (const kept of ["若出现牙龈或面部肿胀，请立即就医。", "若出现背部及胸部剧痛，请立即就医。"]) assert.equal(run(kept), kept);
  assert.equal(run("若出现恶心，请立即就医。"), "若原有的恶心加重或持续不缓解，请立即就医。");
  assert.equal(run("若出现口苦，请及时复诊。"), "若原有的口苦加重或持续不缓解，请及时复诊。");
});

// ── 15. 没记脉象时，说「核实了有什么用」「还缺哪些眼目」的脉名不换成「脉象待核实」 ─────────────────────
{
  const safety = await lib("diagnosis-safety"), types = await lib("diagnosis-types");
  const state = types.normalizeCaseStateInput({ patient: { sex: "女", age: 40 }, chiefComplaint: "咳嗽3天", symptoms: { 现病史: "咳嗽3天，流涕，咽痛，头痛。" }, conversation: [] });
  const run = (text) => safety.sanitizeUngroundedRedFlagNegations(text, state);
  check("15.1 四种写法照留", () => {
    for (const text of ["脉细或细数可区分风燥与阴虚", "脉滑或滑数影响虚实寒热判断", "脉滑或濡数可助定风痰与湿热", "但无汗出、恶寒、脉浮紧等方证眼目，尚不能锁定具体经方", "本例尿黄臭、便溏次多，非舌淡脉细之虚象"]) assert.equal(run(text), text);
  });
  check("15.2 对本例的断言照旧换掉（「无汗、脉浮紧」的无汗是体征）", () => {
    for (const [text, expected] of [["脉弦为肝郁之征", "脉象待核实为肝郁之征"], ["本例无汗、脉浮紧等为表实之象", "本例无汗、脉象待核实等为表实之象"], ["脉浮紧，为风寒束表", "脉象待核实，为风寒束表"], ["咳嗽、脉浮等为表证", "咳嗽、脉象待核实等为表证"]]) assert.equal(run(text), expected);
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
});

if (failures.length) { console.error(`r1114 nature: ${passed} passed, ${failures.length} failed\n\n${failures.join("\n")}`); process.exit(1); }
console.log(`r1114 nature: ${passed} checks passed`);
