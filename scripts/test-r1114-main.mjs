#!/usr/bin/env node
/**
 * 第一一四轮第一批（2026-12-22）：甲方真实流量 461 份的审查结论落地。
 *
 *  1 「无明显诱因」一类说的是起病没有诱因，不是否认——安全门、事实层、分句极性三层共用一份写法（NO_TRIGGER_PHRASE_SOURCE）。
 *  2 起病时间写「1天前突发X」「1天前X」与「1天前出现X」同判。
 *  3 证名没写病机时不按证名反查锁方；合同的「漏锁」检查读同一个判断。
 *  4–9 改坏多于改对的改写环节关掉（V1_DISABLED_REWRITES），其中「甲方当初提过意见」的那一半照旧。
 *  10 复诊计划里病历已有的表现改写成「原有的X加重或持续不缓解」，不再整句删掉。
 *  11 病历写着的查体所见不当作「没做过」。
 *  12 追问理由写清两种回答各指向什么的留模型原文；写出方名的仍换。
 *  13 改写环节的开关进阶段指纹：翻开关以后不回放旧结果。
 *
 * 每条都有反证（~/runlogs/cdss-r114-20261222/cp/）。
 */
import assert from "node:assert/strict";
import { createJiti } from "jiti";

for (const key of ["CDSS_V1_REWRITE_OFF", "CDSS_V1_REWRITE_ON", "CDSS_PIPELINE"]) delete process.env[key];
const root = process.cwd();
const jiti = createJiti(import.meta.url, { alias: { "@": `${root}/src`, "server-only": "/dev/null" } });
const lib = (name) => jiti.import(`../src/lib/${name}.ts`);
const polarity = await lib("clinical-polarity");
const facts = await lib("clinical-facts");
const safety = await lib("diagnosis-safety");
const visible = await lib("diagnosis-visible-summary");
const surface = await lib("delivered-surface");
const indications = await lib("tcm-formula-indications");
const base = await lib("general-formula-base");
const columns = await lib("pathogenesis-columns");
const { V1_DISABLED_REWRITES } = await lib("pipeline-mode");

let passed = 0;
const failures = [];
const check = (name, fn) => {
  try { fn(); passed += 1; } catch (error) { failures.push(`${name}\n    ${String(error?.message || error).split("\n").slice(0, 12).join("\n    ")}`); }
};
/** 回退开关打开某条规则时的行为，用完复原。 */
const withRule = (rule, fn) => {
  process.env.CDSS_V1_REWRITE_ON = rule;
  try { return fn(); } finally { delete process.env.CDSS_V1_REWRITE_ON; }
};
const wrap = (reasoning) => `<!-- DIAGNOSIS_JSON_START -->\n${JSON.stringify(reasoning)}\n<!-- DIAGNOSIS_JSON_END -->`;
const unwrap = (content) => JSON.parse(content.match(/<!-- DIAGNOSIS_JSON_START -->\s*([\s\S]*?)\s*<!-- DIAGNOSIS_JSON_END -->/u)[1]);

// ── 1. 「无（明显/明确/特殊…）诱因」不是否认 ─────────────────────────────────────────────
const HEADS = ["无明显诱因", "无明确诱因", "无特殊诱因", "无任何诱因", "无诱因", "无明显原因", "无明确原因", "没有明显的诱因", "无明显诱发因素", "未见明确诱因"];
const EVENTS = [
  { event: "剧烈胸痛2小时，伴大汗", quote: "剧烈胸痛2小时", category: "cardiac", term: "胸痛", flagged: true },
  { event: "全身抽搐1次", quote: "全身抽搐1次", category: "neuro", term: "抽搐", flagged: true },
  { event: "黑便3次，头晕心慌", quote: "黑便3次", category: "gi_bleed", term: "黑便", flagged: true },
  { event: "呕血1次，量约200ml", quote: "呕血1次", category: "gi_bleed", term: "呕血", flagged: false },
  { event: "晕厥1次", quote: "晕厥1次", category: "syncope", term: "晕厥", flagged: false },
];
const gateOf = (hpi) => safety.evaluateSafetyGate({ id: "t", patient: { sex: "男", age: "50" }, chiefComplaint: "不适1天", symptoms: { 现病史: hpi }, vitals: {} });
const factsKept = (text, category, quote) => {
  const parsed = facts.parseClinicalFacts({ redFlags: [{ category, status: "positive", urgency: "urgent", quote, subject: "patient", triageBasis: "urgent_review" }], affirmedSymptoms: [] });
  assert.ok(parsed, `事实对象不合约：${category}/${quote}`);
  return facts.groundClinicalFacts(parsed, text).redFlags.length;
};
for (const { event, quote, category, term, flagged } of EVENTS) {
  for (const verb of ["出现", "后出现", "突发", ""]) {
    const plain = `患者1天前${verb.replace("后", "")}${event}。`;
    const control = gateOf(plain);
    check(`1.0 对照本身有结论：${plain}`, () => {
      assert.equal(factsKept(plain, category, quote), 1, "事实层对照应落地");
      if (flagged && verb) assert.equal(control.status, "red_flag", "安全门对照应报红旗");
    });
    for (const head of HEADS) {
      const text = `患者1天前${head}${verb}${event}。`;
      check(`1.1 安全门与对照同判：${text}`, () => {
        const gate = gateOf(text);
        assert.deepEqual([gate.status, gate.redFlags, gate.advisories], [control.status, control.redFlags, control.advisories]);
      });
      check(`1.2 事实层引文落地：${text}`, () => assert.equal(factsKept(text, category, quote), 1));
      check(`1.3 病历读法为肯定：${text}`, () => assert.equal(safety.recordedFindingReading(text, term), "affirmed"));
    }
  }
}
check("1.4 句首带这个短语的整句是肯定（「患者无明显诱因出现胃脘胀痛」）", () => {
  for (const head of HEADS) for (const tail of ["出现胃脘胀痛", "下出现头痛", "突发腰痛", "胃脘隐痛2天"]) {
    assert.equal(polarity.clinicalClausePolarity(`${head}${tail}`), "affirmed", `${head}${tail}`);
    assert.equal(polarity.clinicalClausePolarity(`现病史：${head}${tail}`), "affirmed", `现病史：${head}${tail}`);
  }
  assert.deepEqual(polarity.affirmedClinicalSourceClauses("无明显诱因出现胃脘胀痛，无反酸。"), ["无明显诱因出现胃脘胀痛"]);
});
check("1.5 单写这个短语、后面并列否认项、真的否认，照旧是否认", () => {
  for (const text of ["无明显诱因", "无明显诱因及发热", "无明显诱因、发热", "无胸痛", "否认胸痛", "无明显胸痛"]) assert.equal(polarity.clinicalClausePolarity(text), "negative", text);
  assert.equal(factsKept("无明确诱因，否认呕血、黑便。", "gi_bleed", "呕血"), 0);
  assert.equal(factsKept("无明确诱因，未见黑便。", "gi_bleed", "黑便"), 0);
  assert.equal(gateOf("近1天无明确诱因，否认胸痛、呕血、黑便、抽搐。").redFlags.length, 0);
  assert.equal(safety.recordedFindingReading("无明确诱因，否认胸痛。", "胸痛"), "denied");
});
check("1.6 遮蔽等长、下标不变", () => {
  for (const head of HEADS) {
    const text = `患者${head}出现头痛`;
    const masked = polarity.maskNoTriggerPhrases(text);
    assert.equal(masked.length, text.length);
    assert.equal(masked.indexOf("出现头痛"), text.indexOf("出现头痛"));
    assert.ok(!/无|没有|未见/u.test(masked), masked);
  }
});

// ── 2. 近期起病：突发/突然与省动词写法 ──────────────────────────────────────────────────
check("2.1 「N天前突发/突然X」与「N天前出现X」在安全门同判", () => {
  for (const event of ["全身抽搐1次", "剧烈头痛，言语不清", "黑便3次，头晕心慌"]) for (const lead of ["1天前", "3天前", "1周前"]) {
    const sibling = gateOf(`患者${lead}出现${event}。`);
    assert.equal(sibling.status, "red_flag", `对照：${lead}出现${event}`);
    for (const verb of ["突发", "突然", "骤发"]) {
      const gate = gateOf(`患者${lead}${verb}${event}。`);
      assert.equal(gate.status, "red_flag", `${lead}${verb}${event}`);
      // 「突发剧烈头痛」另有更具体的理由（蛛网膜下腔出血），其余与对照逐字相同。
      if (!/头痛/u.test(event)) assert.deepEqual(gate.redFlags, sibling.redFlags, `${lead}${verb}${event}`);
    }
  }
});
check("2.2 超过两周、按月按年的照旧算既往", () => {
  for (const lead of ["15天前", "3周前", "2个月前", "半年前", "3年前"]) assert.equal(gateOf(`患者${lead}突发全身抽搐1次。`).redFlags.length, 0, lead);
});
check("2.3 事实层：两周内的「N天前X」不再当既往丢掉，更早的、已缓解的、否认的照旧丢", () => {
  assert.equal(factsKept("1天前呕血1次，量约200ml。", "gi_bleed", "呕血"), 1);
  assert.equal(factsKept("2天前晕厥一次。", "syncope", "晕厥"), 1);
  assert.equal(factsKept("昨天全身抽搐1次。", "neuro", "抽搐"), 1);
  for (const text of ["3周前晕厥一次。", "15天前晕厥一次。", "半年前晕厥一次。", "既往晕厥一次。", "2天前否认晕厥。"]) assert.equal(factsKept(text, "syncope", "晕厥"), 0, text);
  assert.equal(factsKept("2天前呕血1次，现已缓解。", "gi_bleed", "呕血1次"), 0);
  assert.equal(factsKept("2天前就诊，既往晕厥一次。", "syncope", "晕厥"), 0, "逗号后的既往不借前一小句的时间");
});
check("2.5 安全门：省动词、昨日前天的写法与「1天前出现X」同判；更早的、既往的不报", () => {
  for (const event of ["黑便3次，伴头晕、心慌", "全身抽搐1次", "呕吐咖啡色液体1次，伴头晕"]) {
    const sibling = gateOf(`患者1天前出现${event}。`);
    assert.equal(sibling.status, "red_flag", `对照：${event}`);
    for (const lead of ["1天前", "昨日", "昨天", "前天", "昨日出现", "前日出现", "2天前"]) assert.deepEqual(gateOf(`患者${lead}${event}。`).redFlags, sibling.redFlags, `${lead}${event}`);
    for (const lead of ["3周前", "15天前", "半年前", "既往", "去年"]) assert.equal(gateOf(`患者${lead}${event}。`).redFlags.length, 0, `${lead}${event}`);
  }
});
check("2.4 胸痛的省动词写法带程度词也算近期起病", () => {
  assert.equal(gateOf("患者1天前剧烈胸痛2小时，伴大汗。").status, "red_flag");
  assert.equal(gateOf("患者3年前剧烈胸痛2小时，伴大汗。").redFlags.length, 0);
});

// ── 3. 证名没写病机时不反查锁方 ───────────────────────────────────────────────────────
const m03 = ({ disease, syndrome, pathogenesis, therapy, names = [], direction = "按已锁定病机与治法辨证组方" }) => ({
  schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose",
  overview: { tcmDiseaseName: disease, primarySyndrome: syndrome, primarySyndromeResolution: "bounded", overallPathogenesis: pathogenesis, overallTherapy: therapy,
    recommendedFormulaNames: names, formulaSelectionMode: names.length ? "single" : "self_devised", recommendedFormulaDirection: direction },
  pathogenesis: { summary: pathogenesis, chain: [], locationDifferentiation: { items: [] }, natureDifferentiation: { items: [] } },
  therapy: { overallMethod: therapy, overallPrinciple: therapy, subTherapies: [] }, terminologyMappings: [],
});
const lockOf = (reasoning) => unwrap(indications.enforceRetrievedM03FormulaSelection(wrap(reasoning), [], "")).overview;
const COUGH = m03({ disease: "咳嗽", syndrome: "肺气上逆证", pathogenesis: "肺失宣降，肺气上逆", therapy: "宣肺止咳，降气化痰" });
const COLD = m03({ disease: "感冒", syndrome: "风热犯表证", pathogenesis: "风热之邪犯于肺卫，卫表失和", therapy: "辛凉解表，清热解毒" });
const SLEEP = m03({ disease: "不寐", syndrome: "心脾两虚证", pathogenesis: "脾虚气血生化不足，心神失养", therapy: "补益心脾，养血安神" });
check("3.1 肺气上逆证：回退开关下仍会锁上（对照），缺省不锁、方向与自拟标记不动", () => {
  const locked = withRule("fi.neutralReverseLock", () => lockOf(COUGH));
  assert.ok(locked.recommendedFormulaNames.length > 0, "对照：旧行为应锁出方来，否则这条断言空转");
  const now = lockOf(COUGH);
  assert.deepEqual(now.recommendedFormulaNames, []);
  assert.equal(now.formulaSelectionMode, "self_devised");
  assert.equal(now.recommendedFormulaDirection, "按已锁定病机与治法辨证组方");
});
check("3.2 证名写明病机的照锁", () => {
  assert.ok(lockOf(COLD).recommendedFormulaNames.length > 0, "风热犯表证");
  assert.ok(lockOf(SLEEP).recommendedFormulaNames.includes("归脾汤"), "心脾两虚证");
});
check("3.3 合同的漏锁检查同一口径：没写病机不报，写了的照报；回退开关下照报", () => {
  assert.deepEqual(indications.missedLockableFormulaCandidates(COUGH), []);
  assert.ok(withRule("fi.neutralReverseLock", () => indications.missedLockableFormulaCandidates(COUGH)).length > 0, "对照");
  assert.ok(indications.missedLockableFormulaCandidates(SLEEP).includes("归脾汤"));
});
check("3.4 哪些证名算写明了病机", () => {
  for (const name of ["肺气上逆证", "脾胃不和证", "气滞证", "经络气血痹阻证", "肝胃不和证", "清窍失养证", ""]) assert.equal(base.syndromeStatesMechanism(name), false, name);
  for (const name of ["气血两虚证", "心气不足证", "肾精亏损证", "风寒束表证", "痰湿蕴肺证", "热扰心神证", "心阳欲脱证", "食滞胃脘证", "血瘀证"]) assert.equal(base.syndromeStatesMechanism(name), true, name);
});

// ── 4. 西医鉴别要点的「无X」留原文，与病历相反的仍删 ──────────────────────────────────────
const RECORD = "主诉：咳嗽、咽痛2天。现病史：咳嗽，咽痛，咳痰，无胸痛。查体：咽部充血。";
const withDifferential = (points, extra = {}) => wrap({ schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose", overview: {}, westernDiagnosis: { primary: { name: "急性上呼吸道感染" }, differentials: [{ name: "肺炎", reason: "同有咳嗽", distinguishingPoints: points }] }, ...extra });
const pointsOf = (content) => unwrap(content).westernDiagnosis.differentials[0].distinguishingPoints;
check("4.1 病历没写到的否认留模型原文，不改成「未诉…」「病历未记录…」", () => {
  const points = "本例无肺部听诊及胸片记录，无高热、寒战";
  assert.equal(pointsOf(visible.groundDifferentialNegativeAssertions(withDifferential(points), RECORD)), points);
  assert.notEqual(withRule("vs.westernNegativeAssertions", () => pointsOf(visible.groundDifferentialNegativeAssertions(withDifferential(points), RECORD))), points, "对照：旧行为会改写");
});
check("4.2 病历肯定写着、这里却写成「无」的仍删", () => {
  const out = pointsOf(visible.groundDifferentialNegativeAssertions(withDifferential("本例病程短，无咳痰，无寒战"), RECORD));
  assert.ok(!/无咳痰|未诉咳痰/u.test(out), out);
  assert.ok(/病程短/u.test(out), out);
});
check("4.3 中医鉴别照旧核对", () => {
  const content = wrap({ schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose", overview: { tcmDiseaseDifferentials: [{ diseaseName: "肺痈", reason: "同有咳嗽", distinguishingPoints: "本例无脓血腥臭痰" }] }, westernDiagnosis: {} });
  const now = unwrap(visible.groundDifferentialNegativeAssertions(content, RECORD)).overview.tcmDiseaseDifferentials[0].distinguishingPoints;
  assert.notEqual(now, "本例无脓血腥臭痰");
});
check("4.4 整篇否定净化器同一口径：西医鉴别要点不动，别的栏照旧", () => {
  const body = { schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose", overview: { tcmDiagnosticRationale: "咳嗽咽痛，无发热、呕血，属风邪犯肺。" },
    westernDiagnosis: { primary: { name: "急性上呼吸道感染" }, differentials: [{ name: "肺炎", distinguishingPoints: "本例无发热、呼吸困难" }] } };
  const state = { id: "t", patient: { sex: "女", age: "40" }, chiefComplaint: "咳嗽、咽痛2天", symptoms: { 现病史: "咳嗽，咽痛，咳痰，无胸痛。查体：咽部充血。" }, vitals: {} };
  const run = () => unwrap(safety.sanitizeUngroundedRedFlagNegations(wrap(body), state));
  assert.equal(run().westernDiagnosis.differentials[0].distinguishingPoints, "本例无发热、呼吸困难");
  assert.notEqual(withRule("vs.westernNegativeAssertions", run).westernDiagnosis.differentials[0].distinguishingPoints, "本例无发热、呼吸困难", "对照");
  assert.notEqual(run().overview.tcmDiagnosticRationale, body.overview.tcmDiagnosticRationale, "辨证依据照旧核对");
  body.westernDiagnosis.differentials[0].distinguishingPoints = "血氧正常，暂不支持重症";
  assert.match(run().westernDiagnosis.differentials[0].distinguishingPoints, /病历未记录本次血氧结果/u, "没有记录的检查结论照旧核对");
});

// ── 5. 「X待查」不换成「X症状」 ─────────────────────────────────────────────────────
check("5.1 眩晕待查、头晕乏力待查原样保留；裸症状名照旧规范", () => {
  const nameOf = (name, record) => unwrap(visible.normalizeDiagnoseConfidenceAndLabels(wrap({ schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose", overview: {}, westernDiagnosis: { primary: { name, status: "考虑", confidence: "中" }, differentials: [] } }), record)).westernDiagnosis;
  const record = "主诉：头晕、乏力3天。现病史：头晕，乏力。";
  for (const name of ["眩晕待查", "头晕乏力待查"]) {
    const out = nameOf(name, record);
    assert.equal(out.primary.name, name);
    assert.equal(out.differentials.length, 0, "不往鉴别里塞原名");
  }
  assert.notEqual(withRule("vs.pendingSymptomLabel", () => nameOf("眩晕待查", record)).primary.name, "眩晕待查", "对照：旧行为会换名");
});
check("5.2 说的不是主诉那个主症的「X待查」照旧按主诉主症改", () => {
  const nameOf = (name, record) => unwrap(visible.normalizeDiagnoseConfidenceAndLabels(wrap({ schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose", overview: {}, westernDiagnosis: { primary: { name, status: "考虑", confidence: "中" }, differentials: [] } }), record)).westernDiagnosis.primary.name;
  assert.equal(nameOf("腹胀待查", "主诉：大便老解不出来，四五天一次，肚子还胀"), "便秘症状");
  assert.equal(nameOf("劳力性呼吸困难待查", "主诉：一跑快了就胸口呼呼响，晚上有时憋醒"), "喘息症状");
  assert.equal(nameOf("乏力待查", "主诉：头晕、乏力3天。"), "头晕症状");
  assert.equal(nameOf("劳力性呼吸困难待查", "主诉：快走后气短，感觉气不够用"), "劳力性呼吸困难待查", "气短与呼吸困难是同一主症");
});

// ── 6. 病机链两栏同文不借别条顶替；7. 不插服务端自己的边界说明 ────────────────────────────
const chainCase = () => ({
  schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose",
  overview: { tcmDiseaseName: "腹痛", primarySyndrome: "气滞证", primarySyndromeResolution: "bounded", primarySyndromeResolutionReason: "证据维度有限", primarySyndromeBasis: ["左侧下腹痛1小时", "左下腹无压痛"], tcmDiagnosticRationale: "左侧下腹痛1小时，属气滞。" },
  pathogenesis: { summary: "气机阻滞", locationDifferentiation: { items: ["腹"], details: [] }, natureDifferentiation: { items: ["气滞"] }, uncertainties: [{ item: "是否伴发热", reason: "影响寒热判断", affects: "治法" }],
    chain: [{ nodeId: "P1", patientFact: "左侧下腹痛1小时", syndromeEvidence: "左侧下腹痛1小时", pathogenesis: "气机阻滞", therapyDirection: "理气止痛" }] },
  westernDiagnosis: { primary: { name: "腹痛待查" } }, therapy: { overallMethod: "理气止痛", subTherapies: [] },
});
const CHAIN_RECORD = "主诉：左侧下腹痛1小时。现病史：左侧下腹痛1小时，左下腹无压痛。";
check("6.1 节点证候依据与患者事实同文时照留，不换成「左下腹无压痛」", () => {
  const run = () => unwrap(visible.applyM03AdvisoryQualityBoundaries(wrap(chainCase()), CHAIN_RECORD)).pathogenesis.chain[0].syndromeEvidence;
  assert.equal(run(), "左侧下腹痛1小时");
  assert.notEqual(withRule("vs.chainEvidenceSubstitute", run), "左侧下腹痛1小时", "对照：旧行为会顶替");
});
check("7.1 待核实栏：服务端那一条照插（盲评 93:52 好于不插），模型写的照留；开关关掉时不插", () => {
  const run = () => unwrap(visible.applyM03AdvisoryQualityBoundaries(wrap(chainCase()), CHAIN_RECORD)).pathogenesis.uncertainties.map((row) => row.item);
  assert.ok(run().includes("是否伴发热"));
  assert.ok(run().some((item) => /边界/u.test(item)));
  process.env.CDSS_V1_REWRITE_OFF = "vs.selfBoundaryRows";
  try { assert.deepEqual(run(), ["是否伴发热"], "对照：关掉时只剩模型写的"); } finally { delete process.env.CDSS_V1_REWRITE_OFF; }
});

// ── 8. 病性栏空着不再删分析句 ────────────────────────────────────────────────────────
check("8.1 本虚栏空、正文说到虚：分析句与病机链照留；回退开关下会删（对照）", () => {
  const reasoning = () => ({
    overview: { tcmDiseaseName: "胁痛", primarySyndrome: "气滞证", tcmDiagnosticRationale: "胁部胀痛，为气滞。素体阳虚，运化无力。", overallPathogenesis: "气滞不畅。阳虚失于温运。" },
    pathogenesis: { natureDifferentiation: { items: ["气滞"], rootDeficiency: [], branchExcess: ["气滞"], basis: "" }, locationDifferentiation: { items: ["肝"], details: [] },
      chain: [{ nodeId: "P1", patientFact: "胁部胀痛", syndromeEvidence: "胁部胀痛", pathogenesis: "气滞不畅", therapyDirection: "理气止痛" }, { nodeId: "P2", patientFact: "胁部胀痛", syndromeEvidence: "胁部胀痛", pathogenesis: "阳虚失于温运", therapyDirection: "温阳" }] },
    therapy: { overallMethod: "理气止痛，温阳", subTherapies: [] },
  });
  const record = "主诉：胁部胀痛2天。";
  const now = reasoning(); columns.reconcileEmptyNatureAssertions(now, record);
  assert.equal(now.overview.tcmDiagnosticRationale, "胁部胀痛，为气滞。素体阳虚，运化无力。");
  assert.equal(now.overview.overallPathogenesis, "气滞不畅。阳虚失于温运。");
  assert.equal(now.pathogenesis.chain.length, 2);
  const before = reasoning(); withRule("pc.emptyNatureCuts", () => columns.reconcileEmptyNatureAssertions(before, record));
  assert.doesNotMatch(before.overview.tcmDiagnosticRationale, /阳虚/u, "对照：旧行为会删");
  assert.equal(before.pathogenesis.chain.length, 1, "对照：节点也会删");
});
check("8.2 病历有依据的病性照旧补回空栏", () => {
  const reasoning = { overview: { primarySyndrome: "气滞证", tcmDiagnosticRationale: "胁部胀痛，为气滞。畏寒肢冷，为阳虚。", overallPathogenesis: "气滞，兼阳虚。", primarySyndromeBasis: ["胁部胀痛", "畏寒肢冷"] },
    pathogenesis: { natureDifferentiation: { items: ["气滞"], rootDeficiency: [], branchExcess: ["气滞"], basis: "胁部胀痛" }, chain: [] } };
  columns.reconcileEmptyNatureAssertions(reasoning, "胁部胀痛，畏寒肢冷");
  assert.ok(reasoning.pathogenesis.natureDifferentiation.rootDeficiency.includes("阳虚"));
});

// ── 9. 中医三栏只删对不上的数字病程 ──────────────────────────────────────────────────
check("9.1 起病缓急、部位不裁；病历没有的天数照删", () => {
  const record = "主诉：腹痛XXX天。现病史：胃脘以下疼痛。";
  const numbers = (text) => surface.withoutUnrecordedCourseAndLocation(text, record, undefined, { numbersOnly: true });
  assert.equal(numbers("以腹部胃脘以下疼痛为主症，起病急，属腹痛。"), "以腹部胃脘以下疼痛为主症，起病急，属腹痛。");
  assert.doesNotMatch(numbers("以腹痛为主症，病程3天，属腹痛。"), /3天/u);
  const known = "主诉：腹痛5天。";
  assert.equal(surface.withoutUnrecordedCourseAndLocation("腹痛，病程5天，属腹痛。", known, undefined, { numbersOnly: true }), "腹痛，病程5天，属腹痛。");
  assert.doesNotMatch(surface.withoutUnrecordedCourseAndLocation("腹痛，病程3个月，属腹痛。", known, undefined, { numbersOnly: true }), /3个月/u);
});
check("9.2 交付面按开关走：缺省不裁「起病急」，西医依据照旧裁", () => {
  const reasoning = () => ({ schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose",
    overview: { tcmDiseaseName: "感冒", primarySyndrome: "风寒束表证", tcmDiseaseRationale: "恶寒发热、鼻塞流涕，起病急骤，属感冒。", tcmDiagnosticRationale: "恶寒重、无汗，属风寒束表证。" },
    pathogenesis: { locationDifferentiation: { items: [] }, natureDifferentiation: { items: [] }, chain: [], uncertainties: [] },
    westernDiagnosis: { primary: { name: "急性上呼吸道感染" } }, therapy: { overallMethod: "辛温解表" } });
  const options = { recordText: "主诉：恶寒发热、鼻塞流涕。现病史：恶寒发热，鼻塞流涕，无汗。" };
  assert.match(surface.projectDeliveredReasoning(reasoning(), options).overview.tcmDiseaseRationale, /起病急骤/u);
  assert.doesNotMatch(withRule("ds.tcmRecordAssertions", () => surface.projectDeliveredReasoning(reasoning(), options)).overview.tcmDiseaseRationale, /起病急骤/u, "对照：旧行为会裁");
});

// ── 10. 复诊警示：病历已有的表现写成「原有的X加重或持续不缓解」 ─────────────────────────────
check("10.1 不再把整句警示删掉；没记录的照写；已写变化的不动；幂等", () => {
  const record = "患者年龄：56岁\n胸痛2天\n患者2天前出现胸痛，伴头晕，低热，无呼吸困难。";
  const run = (text) => { const once = surface.withoutRecordedFutureConditions(text, record); assert.equal(surface.withoutRecordedFutureConditions(once, record), once, `不幂等：${once}`); return once; };
  assert.equal(run("请服完本次的药后复诊。若出现胸痛，请立即就医。"), "请服完本次的药后复诊。若原有的胸痛加重或持续不缓解，请立即就医。");
  assert.equal(run("若出现呼吸困难、胸痛，请立即就医。"), "若出现呼吸困难，或原有的胸痛加重或持续不缓解，请立即就医。");
  assert.equal(run("若出现胸痛加重、大汗淋漓，请立即呼叫急救。"), "若出现胸痛加重、大汗淋漓，请立即呼叫急救。");
  assert.equal(run("若出现高热，请立即就医。"), "若出现高热，请立即就医。", "病历是低热，高热照旧是将来的警示");
  assert.equal(run("若出现呼吸困难，请立即就医。"), "若出现呼吸困难，请立即就医。");
  // 「牙龈或皮肤出血」拆开后的「牙龈」只是部位，不写成「原有的牙龈加重」（盲评 256 份里 3 份）。
  const bleeding = "患者年龄：56岁\n牙龈出血2天，背部疼痛，心悸3天。";
  assert.equal(surface.withoutRecordedFutureConditions("若出现牙龈或皮肤出血，请立即就医。", bleeding), "若出现牙龈或皮肤出血，请立即就医。");
  assert.equal(surface.withoutRecordedFutureConditions("若出现背部及胸部剧痛，请立即就医。", bleeding), "若出现背部及胸部剧痛，请立即就医。");
  assert.equal(surface.withoutRecordedFutureConditions("若出现心悸，请立即就医。", bleeding), "若原有的心悸加重或持续不缓解，请立即就医。");
  const worsened = "患者3天前出现胸痛，近1天胸痛加重。";
  assert.equal(surface.withoutRecordedFutureConditions("若胸痛加重，请立即就医。", worsened), "若胸痛加重，请立即就医。", "已经写着加重的不再套一层");
});

// ── 11. 病历写着的查体所见 ─────────────────────────────────────────────────────────
check("11.1 病历写了体征就算查过，除非写着没查；病名里的「心律」不算", () => {
  const run = (text, record) => safety.sanitizeUngroundedPhysicalExamClaims(text, record).text;
  const reflex = "双侧跟腱反射对称减弱，为久病入络";
  assert.notEqual(run(reflex, "双足麻木2年"), reflex, "对照：病历没有这项查体时会改写，否则这条断言空转");
  assert.equal(run(reflex, "双侧足部远端痛觉、触觉减退，双侧跟腱反射减弱"), reflex);
  assert.notEqual(run("腹软，无压痛", "现病史：腹痛2天。未行腹部查体"), "腹软，无压痛");
  assert.notEqual(run("心律正常，无杂音", "既往心律失常5年"), "心律正常，无杂音");
  assert.notEqual(run("双肺未闻及啰音", "咳嗽3天"), "双肺未闻及啰音");
});

// ── 12. 追问理由 ──────────────────────────────────────────────────────────────────
const m02 = await lib("m02-question-review.server");
const contract = await lib("m02-question-contract");
check("12.1 写清两种回答各指向什么的留原文；写出方名、时间说反、空泛的仍换", () => {
  const plan = (reason, question = "怕冷明显还是怕热明显？", impact = "区分寒热。") => contract.ensureQuestionStructuredEnvelope(JSON.stringify({ completeness: { level: "B" }, m02Plan: {
    schemaVersion: "tcm-cdss-m02-plan-v1", decision: "ask", rationale: "寒热未分。", questions: [{ id: "q1", question, reason, targetField: "xianbingshi", decisionBranch: "syndrome", expectedDecisionImpact: impact, informationGain: 0.86, sourceEvidence: ["咳嗽3天"],
      options: [{ id: "a", label: "怕冷", answer: "怕冷明显", kind: "clinical_fact", recordValue: "怕冷明显" }, { id: "b", label: "怕热", answer: "怕热明显", kind: "clinical_fact", recordValue: "怕热明显" }, { id: "unknown", label: "本次未取得", answer: "本次未取得该信息", kind: "unknown" }] }] } }), "咳嗽3天");
  const reasonOf = (reason, question, impact) => contract.parseM02PlanFromContent(m02.reviewM02QuestionPlan(plan(reason, question, impact), "主诉：咳嗽3天。")).questions[0].reason;
  const directional = "怕冷明显指向风寒，怕热明显指向风热，决定用辛温还是辛凉的治法。";
  assert.equal(reasonOf(directional), directional);
  assert.notEqual(withRule("m2.directionalRationale", () => reasonOf(directional)), directional, "对照：旧行为会换成模板");
  assert.doesNotMatch(reasonOf("怕冷无汗指向麻黄汤，有汗指向桂枝汤，决定用哪首方。"), /麻黄汤|桂枝汤/u);
  assert.notEqual(reasonOf("了解一下。"), "了解一下。");
  assert.notEqual(reasonOf(directional, undefined, "据此选用麻黄汤或桑菊饮。"), directional, "方名写在预期影响栏里也换");
});

// ── 13. 开关进阶段指纹 ─────────────────────────────────────────────────────────────
const coalescing = await lib("stage-result-coalescing.server");
check("13.1 翻改写开关后指纹改变；没设开关时与原来一致", () => {
  const fingerprint = () => coalescing.stageRequestFingerprint("diagnose", { clientId: "c", customerId: "t" }, { id: "x", chiefComplaint: "咳嗽3天" });
  const plain = fingerprint();
  assert.equal(fingerprint(), plain);
  assert.notEqual(withRule("fi.neutralReverseLock", fingerprint), plain);
  process.env.CDSS_V1_REWRITE_OFF = "vs.nonexistent-for-test";
  try { assert.notEqual(fingerprint(), plain, "OFF 也算"); } finally { delete process.env.CDSS_V1_REWRITE_OFF; }
  assert.equal(fingerprint(), plain);
});
check("13.2 本轮关掉的七条都登记在代码缺省关闭表里，照插的那条不在表里", () => {
  for (const id of ["vs.westernNegativeAssertions", "vs.pendingSymptomLabel", "vs.chainEvidenceSubstitute", "ds.tcmRecordAssertions", "pc.emptyNatureCuts", "m2.directionalRationale", "fi.neutralReverseLock"]) assert.ok(V1_DISABLED_REWRITES.has(id), id);
  assert.ok(!V1_DISABLED_REWRITES.has("vs.selfBoundaryRows"));
});

if (failures.length) {
  console.error(`r1114 main: ${passed} passed, ${failures.length} failed\n\n${failures.slice(0, 30).join("\n")}`);
  process.exit(1);
}
console.log(`r1114 main: ${passed} checks passed`);
