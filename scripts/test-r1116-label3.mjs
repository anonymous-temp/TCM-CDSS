#!/usr/bin/env node
/**
 * 第一一六轮 L3：说明书只喂核对规则，不进生成提示词（CDSS_EVIDENCE_INSTRUCTION_QUERY=check；缺省 narrative、drug 两档不变）。
 *
 * P 提示词：三档各自带什么、发什么请求
 * R 在用药读法：家属在用、已停、只是建议用的不算；必备项与推荐用药判重读的是同一份
 * T 说明书写明不宜同服滋补类中药的一条
 * I 推荐用药与在用药同一化学药成份的不推荐
 * W 开关登记
 * 模型与检索全部打桩；病历都是合成句。
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createJiti } from "jiti";

for (const name of ["CDSS_EVIDENCE_INSTRUCTION_QUERY", "CDSS_EVIDENCE_INSTRUCTION_SECTION", "CDSS_EVIDENCE_LITERATURE", "CDSS_WEB_SEARCH", "CDSS_LOCAL_WESTERN_LABELS", "EVIDENCE_RERANK_ENABLED", "CDSS_DOSE_CONSISTENCY"]) delete process.env[name];
Object.assign(process.env, {
  NODE_ENV: "test", AI_TEXT_PROVIDER: "openai-compatible", OPENAI_API_KEY: "test-only-placeholder", OPENAI_BASE_URL: "https://models.invalid/v1", OPENAI_MODEL: "deepseek-flash",
  CONTROLLED_TERMINOLOGY_MODEL: "deepseek-flash", CDSS_TEXT_MODEL_ALLOWED_HOSTS: "models.invalid", CDSS_DECISION_MODEL: "off", CDSS_MODEL_CALL_MEMO: "false",
  EVIMED_EVIDENCE_RETRY_ATTEMPTS: "0", CDSS_EVIDENCE_OUTAGE_SKIP: "false",
  EVIMED_GUIDE_API_URL: "https://stub.evimed.com/guide", EVIMED_GUIDE_API_KEY: "test-only-placeholder",
  EVIMED_INSTRUCTION_API_URL: "https://stub.evimed.com/instruction", EVIMED_INSTRUCTION_API_KEY: "test-only-placeholder",
});
const jiti = createJiti(import.meta.url, { alias: { "@": `${process.cwd()}/src`, "server-only": "/dev/null" } });
const evimed = await jiti.import("../src/lib/evimed-guide.ts");
const { buildCdssEvidenceContext } = await jiti.import("../src/lib/cdss-evidence-context.ts");
const labels = await jiti.import("../src/lib/in-use-medicine-labels.server.ts");
const reader = await jiti.import("../src/lib/in-use-medicines.server.ts");
const required = await jiti.import("../src/lib/required-precautions.server.ts");
const duplication = await jiti.import("../src/lib/patent-medicine-duplication.server.ts");
const { medicineCandidateExcludedForCase } = await jiti.import("../src/lib/medicine-candidate-exclusion.ts");
const { labelConcurrentTonicWarning } = await jiti.import("../src/lib/local-patent-medicine-candidates.ts");
const { projectDeliveredReasoning } = await jiti.import("../src/lib/delivered-surface.ts");
const { compileM04Proposal } = await jiti.import("../src/lib/m04-proposal-compiler.ts");
const { ReasoningV2Schema } = await jiti.import("../src/lib/diagnosis-types.ts");
const { stageRequestFingerprint } = await jiti.import("../src/lib/stage-result-coalescing.server.ts");
const { resetSmallTaskMemoForTests } = await jiti.import("../src/lib/small-task-memo.server.ts");

const sent = { guide: 0, instruction: 0, web: 0, model: 0 };
const json = (value) => new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } });
globalThis.fetch = async (url) => {
  const target = String(url instanceof Request ? url.url : url);
  if (target.includes("/guide")) { sent.guide += 1; return json({ code: 200, data: { list: [{ title: "咳嗽中医诊疗指南", publisher: "示例学会", year: "2022" }] } }); }
  if (target.includes("/instruction")) { sent.instruction += 1; return json({ code: 200, data: { nmpa: [{ genericNames: "示例止咳片", enterpriseName: "示例药企", approvalNumber: "国药准字H12345678", specifications: "10mg", indication: "用于咳嗽", contraindications: "对本品过敏者禁用。" }] } }); }
  if (target.includes("/tools/search")) { sent.web += 1; return json({ results: [] }); }
  if (target.includes("/chat/completions")) { sent.model += 1; return json({ id: "s", object: "chat.completion", created: 1, model: "deepseek-flash", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: '{"medicines":["地高辛片"]}' } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }); }
  throw new Error(`未打桩的请求：${target}`);
};
const realInfo = console.info;
console.info = () => {};
// 第一一六轮起代码缺省是 check：本套件里 mode(undefined) 一直表示「narrative 那一档」，所以显式写成 narrative；要测「没设」用 rawMode。
const rawMode = (value) => {
  if (value === undefined) delete process.env.CDSS_EVIDENCE_INSTRUCTION_QUERY; else process.env.CDSS_EVIDENCE_INSTRUCTION_QUERY = value;
  evimed.resetExternalEvidenceCacheForTests(); resetSmallTaskMemoForTests();
  Object.assign(sent, { guide: 0, instruction: 0, web: 0, model: 0 });
};
const mode = (value) => {
  process.env.CDSS_EVIDENCE_INSTRUCTION_QUERY = value === undefined ? "narrative" : value;
  evimed.resetExternalEvidenceCacheForTests(); resetSmallTaskMemoForTests();
  Object.assign(sent, { guide: 0, instruction: 0, web: 0, model: 0 });
};
const caseOf = (presentHistory, extra = {}) => ({ id: "r1116-label3", phase: "diagnose", patient: { sex: "女", age: 46 }, chiefComplaint: "咳嗽3天", symptoms: { presentHistory }, conversation: [], ...extra });
const context = (state, stage) => buildCdssEvidenceContext(state, stage, undefined, undefined, { inUseMedicineLabels: () => labels.buildInUseMedicineLabelSection(state, stage) });
const priorOf = (method, syndrome = "肺脾气虚证") => ({ stage: "diagnose", overview: { primarySyndrome: syndrome }, therapy: { overallMethod: method } });
const items = (state, method = "") => required.requiredPrecautionsForCase(state, method ? priorOf(method) : undefined);
const of = (list, kind) => list.filter((item) => item.kind === kind);
const listedNames = (state) => items(state).flatMap((item) => item.kind === "self_medication" ? [item.name] : item.kind === "current_medications" ? item.names : item.kind === "drug_condition_caution" ? [item.drug] : []);

let passed = 0; const failures = [];
const check = async (name, fn) => { try { await fn(); passed += 1; } catch (error) { failures.push(`${name}\n    ${String(error?.message || error).split("\n").slice(0, 10).join("\n    ")}`); } finally { mode(undefined); } };

// ── P 提示词 ─────────────────────────────────────────────────────────────────
const DIGOXIN = caseOf("咳嗽3天，咽痒。长期口服地高辛片。");
await check("P1 三档各带什么：narrative 按叙述查一节；drug 在用药要点一节；check 两节都没有、没有一条 EVID-INST，指南照查", async () => {
  for (const stage of ["diagnose", "prescribe"]) {
    mode(undefined);
    const narrative = await context(DIGOXIN, stage);
    assert.ok(narrative.includes("## EviMed 说明书检索\n检索词：中成药 西药 说明书") && narrative.includes("[EVID-INST-001] 药名：示例止咳片") && !narrative.includes(labels.IN_USE_MEDICINE_SECTION_HEADER), stage);
    assert.deepEqual([sent.instruction, sent.model], [1, 0], stage);
    mode("drug");
    const drug = await context(DIGOXIN, stage);
    assert.ok(drug.includes(labels.IN_USE_MEDICINE_SECTION_HEADER) && drug.includes("[EVID-INST-001] 药名：地高辛片") && !drug.includes("## EviMed 说明书检索"), stage);
    assert.deepEqual([sent.instruction, sent.model], [0, 1], stage);
    mode("check");
    const checked = await context(DIGOXIN, stage);
    assert.doesNotMatch(checked, /EVID-INST|EviMed 说明书检索|在用药物说明书要点/u, stage);
    assert.ok(checked.includes("咳嗽中医诊疗指南"), stage);
    // 除了那一节，证据段其余逐字与 narrative 相同。
    const at = narrative.indexOf("\n\n## EviMed 说明书检索\n"), end = narrative.indexOf("[EVID-INST-001]");
    assert.equal(checked, narrative.slice(0, at) + narrative.slice(narrative.indexOf("\n", end) < 0 ? narrative.length : narrative.indexOf("\n", end)), stage);
  }
});
await check("P2 check 档不发说明书检索、不调药名小任务、不联网：证据段、两处预取、本机库查不到的药都一样", async () => {
  mode("check");
  const state = caseOf("头晕1周。平素服用拜新同、示例无名片，血压可。");
  for (const stage of ["diagnose", "prescribe"]) {
    await context(state, stage);
    labels.prefetchInUseMedicineLabels(state, stage);
  }
  items(state, "益气健脾");
  duplication.selfTakenMedicationCompositions(state);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.deepEqual([sent.instruction, sent.model, sent.web], [0, 0, 0]);
  assert.ok(sent.guide > 0);
});
await check("P3 留底里按叙述查的旧一节：check 档去掉，指南一字不动", () => {
  const head = "## 外部证据检索支持\n\n说明。\n\n## EviMed 指南/共识检索\n[EVID-GUIDE-001] 咳嗽中医诊疗指南";
  mode("check");
  assert.equal(evimed.evidenceContextForCurrentSources(`${head}\n\n## EviMed 说明书检索\n[EVID-INST-001] 药名：旧留底片`), head);
});
await check("P4 取值：大小写与空白不敏感，没设、空串、拼错按缺省 check；narrative 要明写；只有 check 打开核对规则", () => {
  for (const [value, expected] of [[undefined, "check"], ["", "check"], ["checks", "check"], ["drug", "drug"], ["check", "check"], [" CHECK ", "check"], ["narrative", "narrative"], [" Narrative ", "narrative"]]) {
    rawMode(value);
    assert.equal(evimed.instructionEvidenceQueryMode(), expected, String(value));
    assert.equal(evimed.instructionLabelChecksEnabled(), expected === "check", String(value));
  }
  assert.equal(evimed.DEFAULT_INSTRUCTION_EVIDENCE_QUERY, "check");
});

// ── R 在用药读法 ─────────────────────────────────────────────────────────────
await check("R1 家属在用（承接前一分句的主语、家族史一栏）三档都不列为患者在用（第一一六轮 FIX 把现成读法一并改了，判据只有 relativeSubjectAt 一处）；只是建议用的：check 档不列，narrative、drug 档照旧", () => {
  for (const [state, name] of [
    [caseOf("咳嗽3天。父亲患高血压，长期口服硝苯地平。"), "硝苯地平"],
    [caseOf("咳嗽3天。母亲长期服用华法林。"), "华法林"],
    [caseOf("咳嗽3天。", { symptoms: { 现病史: "咳嗽3天。", 家族史: "父亲长期服用华法林3mg每日1次" } }), "华法林"],
  ]) for (const each of ["check", undefined, "drug"]) { mode(each); assert.ok(!listedNames(state).includes(name), `${name} ${each}`); }
  const planned = caseOf("手足麻木，外院建议服用甲钴胺。");
  mode("check"); assert.ok(!listedNames(planned).includes("甲钴胺"));
  for (const other of [undefined, "drug"]) { mode(other); assert.ok(listedNames(planned).includes("甲钴胺"), `甲钴胺 ${other}`); }
});
await check("R2 患者本人在用的照列：代诉、写明患者、另起一句；「考虑支气管炎予阿莫西林」是已经给了药；停用后又开始服的补上", () => {
  mode("check");
  for (const [text, name] of [
    ["母亲代诉，长期口服硝苯地平。", "硝苯地平"], ["父亲患高血压，患者本人长期口服硝苯地平。", "硝苯地平"], ["父亲患高血压。长期口服硝苯地平。", "硝苯地平"],
    ["外院考虑支气管炎予阿莫西林口服。", "阿莫西林"], ["经期腹痛，需服用布洛芬片止痛。", "布洛芬片"], ["停用阿司匹林后重新开始服用阿司匹林100mg每日1次。", "阿司匹林"],
  ]) assert.ok(listedNames(caseOf(text)).some((item) => item.includes(name)), `${text} → ${listedNames(caseOf(text))}`);
  assert.ok(!listedNames(caseOf("手足麻木，外院考虑予甲钴胺。")).includes("甲钴胺"), "考虑予＝还没给");
});
await check("R3 自服中成药的组成：check 档取说明书成份，方剂目录没有的也认得出与本方重复；narrative 档仍只看方剂目录", () => {
  const state = caseOf("咳嗽3天，自服急支糖浆2天。");
  mode(undefined);
  const [before] = of(items(state), "self_medication");
  assert.deepEqual([before.composition, "compositionFromLabel" in before], [[], false]);
  mode("check");
  const [after] = of(items(state), "self_medication");
  assert.ok(after.compositionFromLabel && after.composition.includes("麻黄") && after.composition.includes("前胡"), JSON.stringify(after));
  assert.match(required.requiredPrecautionsPromptSection([after]), /患者已自服急支糖浆（说明书成份含[^）]*麻黄/u);
  // 方剂目录有的药，提示词写法不变。
  mode(undefined);
  assert.match(required.requiredPrecautionsPromptSection(items(caseOf("牙痛3天，自服黄连上清丸。"))), /患者已自服黄连上清丸（方剂目录组成含/u);
});
await check("R4 推荐用药判重读的是同一份：家属在用的药不排除推荐，患者自服的照排除", () => {
  mode("check");
  const relative = duplication.selfTakenMedicationCompositions(caseOf("失眠1月。母亲长期服用归脾丸。"));
  assert.deepEqual(relative.map((item) => item.name), []);
  assert.deepEqual(duplication.selfTakenMedicationCompositions(caseOf("失眠1月。母亲自服归脾丸。")), []);
  const own = duplication.selfTakenMedicationCompositions(caseOf("失眠1月，自服归脾丸。"));
  assert.equal(duplication.patentMedicineDuplication({ type: "中成药", name: "人参归脾丸" }, [], own)?.reason, "self_medication");
});

// ── T 不宜同服滋补类中药 ─────────────────────────────────────────────────────
const ON_COLD_MEDICINE = caseOf("咳嗽3天，乏力，就诊前自服感冒清热颗粒2天。");
const TONIC_HERBS = ["黄芪", "党参", "白术", "茯苓", "甘草"], RELEASE_HERBS = ["荆芥", "防风", "紫苏叶", "桔梗", "甘草"];
const rx = (precautions, herbs) => ({ schemaVersion: "tcm-cdss-reasoning-v2", stage: "prescribe", overview: { primarySyndrome: "肺脾气虚证" }, therapy: { overallMethod: "益气健脾" }, pathogenesis: { chain: [] },
  formula: { candidates: [{ name: "自拟方", herbs: herbs.map((name, index) => ({ name, role: index === 0 ? "君" : "佐", dose: "6g" })), decoction: { method: "水煎服，饭后温服" } }], patentAndWestern: [], modifications: [] }, nonPharma: { precautions, diet: "饮食清淡。" } });
const deliver = (state, herbs, precautions = ["饮食清淡。"]) => projectDeliveredReasoning(rx(precautions, herbs), { requiredPrecautions: items(state, "益气健脾，固表止咳"), recordText: state.symptoms.presentHistory });
await check("T1 说明书写明、治法补益、方中确有补益药：补一条，引说明书原句，点到方中补益药，请患者先告诉医生；再投影一次不变", () => {
  mode("check");
  const [item] = of(items(ON_COLD_MEDICINE, "益气健脾，固表止咳"), "in_use_label_tonic");
  assert.deepEqual([item.drug, item.warmOnly], ["感冒清热颗粒", false]);
  assert.match(item.sentence, /^不宜在服(?:药|本品)期间同时服用滋补性中(?:成)?药$/u);
  assert.match(required.requiredPrecautionsPromptSection([item]), /感冒清热颗粒，它的说明书写明「不宜在服/u);
  const once = deliver(ON_COLD_MEDICINE, TONIC_HERBS);
  const lines = once.nonPharma.precautions.filter((line) => line.includes("感冒清热颗粒"));
  assert.deepEqual(lines, [`感冒清热颗粒说明书写明“${item.sentence}”，本方含黄芪、党参、白术补益药：如仍在服用感冒清热颗粒，请在服本方前告诉医生，由医生决定先后或错开。`]);
  const twice = projectDeliveredReasoning(once, { requiredPrecautions: items(ON_COLD_MEDICINE, "益气健脾，固表止咳"), recordText: ON_COLD_MEDICINE.symptoms.presentHistory });
  assert.deepEqual(twice.nonPharma.precautions, once.nonPharma.precautions);
});
await check("T2 不该出的不出：治法不补益、方中没有补益药、说明书没这句话、家属在用、已停、只写药类、narrative 与 drug 档", () => {
  mode("check");
  const count = (state, method = "益气健脾，固表止咳") => of(items(state, method), "in_use_label_tonic").length;
  assert.equal(count(ON_COLD_MEDICINE, "辛温解表，宣肺止咳"), 0);
  assert.equal(count(ON_COLD_MEDICINE, "滋补肝肾"), 1, "「滋补」写在治法里也算");
  const released = deliver(ON_COLD_MEDICINE, RELEASE_HERBS).nonPharma.precautions;
  assert.ok(!released.some((line) => line.includes("滋补")) && released.some((line) => line.includes("感冒清热颗粒")), JSON.stringify(released));
  assert.equal(count(DIGOXIN), 0);
  assert.equal(count(caseOf("乏力1月。丈夫患感冒，正在服用感冒清热颗粒。")), 0);
  // 「丈夫感冒，正在服用…」（亲属后面直接跟病名、没有「患/有」）共用判据仍按患者本人在用读：安全层宁可多读，这里跟随同一判据。
  assert.equal(count(caseOf("乏力1月。丈夫感冒，正在服用感冒清热颗粒。")), 1);
  assert.equal(count(caseOf("乏力1月。服用感冒清热颗粒后腹泻，已停用感冒清热颗粒。")), 0);
  assert.equal(count(caseOf("乏力1月。", { medicationHistory: "感冒药" })), 0);
  for (const other of [undefined, "drug"]) { mode(other); assert.equal(count(ON_COLD_MEDICINE), 0, String(other)); }
});
await check("T2b 说重复的那句点了成份里没有的药：整句不用，由规则按「成份∩本方」补写（甲方评测链 K047：安神补脑液成份无人参）", async () => {
  const { withOnlyPrescribedOverlap } = await jiti.import("../src/lib/delivered-surface.ts");
  const item = { kind: "self_medication", name: "安神补脑液", base: "安神补脑", composition: ["鹿茸", "何首乌", "淫羊藿", "干姜", "甘草", "大枣"], compositionFromLabel: true, alcoholWarning: false };
  const rx = new Set(["人参", "甘草", "黄芪", "当归"]);
  assert.equal(withOnlyPrescribedOverlap("您曾自服安神补脑液，与本方均含人参、炙甘草，请先确认现在是否仍用。", item, rx), undefined);
  // 对照：只点成份里确有且方中也有的药，照留；没说重复的句子不受影响；成份未知时不核（与此前相同）。
  assert.ok(withOnlyPrescribedOverlap("您曾自服安神补脑液，与本方均含炙甘草，请先确认现在是否仍用。", item, rx)?.includes("炙甘草"));
  assert.ok(withOnlyPrescribedOverlap("您曾自服安神补脑液，如仍在服用请告知医生；本方含人参，不宜同食萝卜。", item, rx)?.includes("人参"));
  assert.ok(withOnlyPrescribedOverlap("您曾自服安神补脑液，与本方均含人参，请先确认。", { ...item, composition: [] }, rx)?.includes("人参"));
});
await check("T2c 成药与本方没有同含的药、模型却把本方药味列在它后面：整句不用（甲方评测链 K011、K022）；有同含的、另起一句说本方的照留", async () => {
  const { withOnlyPrescribedOverlap } = await jiti.import("../src/lib/delivered-surface.ts");
  const item = { kind: "self_medication", name: "感冒灵颗粒", base: "感冒灵", composition: ["三叉苦", "野菊花", "岗梅"], compositionFromLabel: true, alcoholWarning: false };
  const rx = new Set(["荆芥", "防风", "桔梗", "甘草"]);
  assert.equal(withOnlyPrescribedOverlap("您已自服感冒灵颗粒，本方含荆芥、防风、桔梗、甘草等，请先确认现在是否仍用，如需继续合用，先由医生或药师核对。", item, rx), undefined);
  // 对照一：没有列本方药味的照留。
  assert.ok(withOnlyPrescribedOverlap("您已自服感冒灵颗粒，请先确认现在是否仍用，如需继续合用，先由医生或药师核对。", item, rx));
  // 对照二：本方药味写在另一句（不带这个成药）里的照留。
  assert.ok(withOnlyPrescribedOverlap("您已自服感冒灵颗粒，如仍在服用请告知医生；本方含荆芥，宜温服。", item, rx)?.includes("荆芥"));
  // 对照二b：说明书「不宜同服滋补性中药」那条规则句点本方补益药是它的内容，照留。
  assert.ok(withOnlyPrescribedOverlap("感冒灵颗粒说明书写明“不宜在服药期间同时服用滋补性中药”，本方含荆芥、防风补益药：如仍在服用感冒灵颗粒，请在服本方前告诉医生。", item, rx));
  // 对照三：确有同含的药时不走这条（按重叠药核对那条处理）。
  assert.ok(withOnlyPrescribedOverlap("您已自服感冒灵颗粒，与本方同含野菊花，请先确认现在是否仍用。", item, new Set([...rx, "野菊花"]))?.includes("野菊花"));
});
await check("T2d 说明书写的规格名按同一味饮片算：生脉饮（红参方）与本方人参算同含；党参、西洋参不算人参", async () => {
  mode("check");
  const policy = JSON.parse(readFileSync("src/data/current-medication-claim-policy.source.json", "utf8"));
  assert.deepEqual(policy.labelSameDrugForms.forms, { 红参: "人参", 生晒参: "人参" });
  const state = caseOf("乏力气短1月，自服生脉饮2周。");
  const self = items(state, "益气养阴").find((item) => item.kind === "self_medication");
  if (self?.compositionFromLabel) assert.ok(!self.composition.includes("红参") && (self.composition.includes("人参") || self.composition.includes("党参")), JSON.stringify(self.composition));
});
await check("T3 只说「温补」的说明书：方子偏温才出，偏凉的补阴方不出", () => {
  mode("check");
  const item = { kind: "in_use_label_tonic", drug: "金嗓子喉片", base: "金嗓子喉", sentence: "不宜在服药期间同时服用温补性中药", warmOnly: true };
  const lines = (herbs) => projectDeliveredReasoning(rx(["饮食清淡。"], herbs), { requiredPrecautions: [item] }).nonPharma.precautions.filter((line) => line.includes("金嗓子喉片"));
  assert.equal(lines(["附子", "干姜", "党参", "白术"]).length, 1);
  assert.equal(lines(["麦冬", "北沙参", "玉竹", "桑叶"]).length, 0);
  const label = (precaution) => labelConcurrentTonicWarning({ precaution, contraindication: "", interaction: "" });
  assert.deepEqual(label("1.忌烟酒。2.不宜在服药期间同时服用温补性中药。"), { sentence: "不宜在服药期间同时服用温补性中药", warmOnly: true });
  assert.deepEqual(label("忌烟、酒及辛辣食物，不宜在服药期间同时服用滋补性中药。"), { sentence: "不宜在服药期间同时服用滋补性中药", warmOnly: false });
  for (const other of ["不宜在服药期间同时服用止泻药。", "脾虚便溏者慎用滋补之品。", "服药期间不宜进食温补性食物。", "如与其他药物同时使用可能会发生药物相互作用。"]) assert.equal(label(other), undefined, other);
});
await check("T4 不重复说同一个药：已有这一条时不另补「如仍在服用请告知医生」；自服药与本方同含的药味照补", () => {
  mode("check");
  const plain = [{ kind: "self_medication", name: "示例感冒颗粒", base: "示例感冒", composition: [], alcoholWarning: false }, { kind: "in_use_label_tonic", drug: "示例感冒颗粒", base: "示例感冒", sentence: "不宜在服药期间同时服用滋补性中药", warmOnly: false }];
  const lines = (list) => projectDeliveredReasoning(rx(["饮食清淡。"], TONIC_HERBS), { requiredPrecautions: list, recordText: "自服示例感冒颗粒" }).nonPharma.precautions.filter((line) => line.includes("示例感冒颗粒"));
  assert.equal(lines(plain).length, 1);
  const overlap = lines([{ ...plain[0], composition: ["茯苓"] }, plain[1]]);
  assert.ok(overlap.length === 2 && overlap.some((line) => line.includes("同含茯苓")), JSON.stringify(overlap));
  const others = lines([{ kind: "current_medications", names: ["示例感冒颗粒", "氨氯地平"] }, plain[1]]);
  assert.equal(others.length, 1);
  const both = projectDeliveredReasoning(rx(["饮食清淡。"], TONIC_HERBS), { requiredPrecautions: [{ kind: "current_medications", names: ["示例感冒颗粒", "氨氯地平"] }, plain[1]], recordText: "服用示例感冒颗粒、氨氯地平" }).nonPharma.precautions;
  assert.ok(both.some((line) => line.startsWith("正在服用的氨氯地平请告知医生")), JSON.stringify(both));
});

// ── I 同成份 ─────────────────────────────────────────────────────────────────
await check("I1 同一化学药成份的不推荐：在服感冒灵颗粒（含对乙酰氨基酚）不再推荐对乙酰氨基酚片、维C银翘片；成份不同的、外用的照推", () => {
  mode("check");
  const text = "头痛2天，正在服用感冒灵颗粒。";
  const inUse = duplication.selfTakenMedicationCompositions(caseOf(text));
  const verdict = (name, list = inUse) => medicineCandidateExcludedForCase(name, text, duplication.sameIngredientEvidence(name, list));
  assert.equal(verdict("对乙酰氨基酚片"), "same_ingredient_in_use");
  assert.equal(verdict("维C银翘片"), "same_ingredient_in_use");
  assert.equal(verdict("感冒灵颗粒"), "already_in_use");
  assert.equal(verdict("布洛芬片"), undefined);
  const ibuprofen = duplication.selfTakenMedicationCompositions(caseOf("腰痛2天，正在服用布洛芬缓释胶囊。"));
  assert.equal(verdict("布洛芬乳膏", ibuprofen), undefined, "外用与内服不互比");
  assert.deepEqual(reader.medicineChemicalIngredients("马来酸氯苯那敏片"), ["氯苯那敏"]);
  assert.deepEqual(reader.medicineChemicalIngredients("归脾丸"), []);
});
await check("I2 narrative、drug 档不判成份：没有成份依据，结论与此前相同", () => {
  const text = "头痛2天，正在服用感冒灵颗粒。";
  for (const other of [undefined, "drug"]) {
    mode(other);
    const inUse = duplication.selfTakenMedicationCompositions(caseOf(text));
    assert.ok(inUse.length > 0 && inUse.every((item) => !("chemicals" in item)));
    assert.equal(duplication.sameIngredientEvidence("对乙酰氨基酚片", inUse), undefined);
    assert.equal(medicineCandidateExcludedForCase("对乙酰氨基酚片", text), undefined);
  }
});
await check("I3 与病情相抵、另写一条提示的在用药也算在用：判同成份时一并看", () => {
  mode("check");
  const state = caseOf("喘息2天，正在服用阿司匹林肠溶片、布洛芬缓释胶囊。既往服阿司匹林后出现喘息，支气管哮喘。", { allergyHistory: "阿司匹林过敏，服后喘息" });
  assert.ok(of(items(state), "drug_condition_caution").some((item) => item.drug.includes("布洛芬")), JSON.stringify(items(state).map((item) => item.kind)));
  assert.ok(duplication.selfTakenMedicationCompositions(state).some((item) => item.chemicals?.includes("布洛芬")));
});
await check("I4 开方编译走同一个判据：check 档去掉同成份的那一行，narrative 档照旧", () => {
  const prior = ReasoningV2Schema.parse({ schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose",
    overview: { tcmDiseaseName: "感冒", primarySyndrome: "风寒束表证", overallPathogenesis: "风寒束表，卫阳被遏", recommendedFormulaNames: [], formulaSelectionMode: "self_devised" },
    westernDiagnosis: { primary: { name: "急性上呼吸道感染" } },
    pathogenesis: { chain: [{ nodeId: "P1", patientFact: "头痛2天", syndromeEvidence: "头痛2天", pathogenesis: "风寒束表", therapyDirection: "辛温解表" }] },
    therapy: { overallPrinciple: "实则泻之", overallMethod: "辛温解表", subTherapies: [{ therapy: "辛温解表", targetPathogenesis: "风寒束表", priority: "主要" }] },
    formula: { candidates: [], patentAndWestern: [], modifications: [] } });
  const herb = (name, dose, role, fn) => ({ name, dose, role, function: fn, targetKind: "pathogenesis_node", targetRef: "P1", structureRole: null, processing: null, isToxic: false, decoctionRequirement: null });
  const medicine = { type: "西药", name: "对乙酰氨基酚片", specification: "0.5g", evidenceId: "EVID-INST-101", evidenceFingerprint: `sha256:${"a".repeat(64)}`, correspondingProblem: "头痛", positioning: "短期对症", usageBoundary: "头痛明显时短期使用。", relationship: "与汤剂分开服用。", riskNote: "按说明书使用。" };
  const names = () => compileM04Proposal({
    candidate: { name: "自拟方", applicable: "风寒头痛。", notApplicable: "热证不用。", herbs: [herb("荆芥", "9g", "君", "解表散风"), herb("防风", "9g", "臣", "祛风解表"), herb("川芎", "6g", "佐", "祛风止痛"), herb("白芷", "6g", "佐", "解表散寒")],
      formulaAnalysis: "荆芥解表散风为君，防风祛风解表为臣，川芎、白芷祛风止痛为佐。", decoction: { doseCount: "3剂", dosesPerDay: 1, administrationTimesPerDay: 2, method: "每日一剂，水煎服", followUpNode: "3日复诊" } },
    patentAndWestern: [medicine], modifications: [], nonPharma: { diet: "清淡饮食。", lifestyle: "规律作息。", emotion: "调畅情志。", precautions: [], tcmTreatments: [] },
  }, prior, caseOf("头痛2天，怕冷，正在服用感冒灵颗粒。", { chiefComplaint: "头痛2天" }), [medicine])?.formula.patentAndWestern.map((item) => item.name);
  mode(undefined); assert.deepEqual(names(), ["对乙酰氨基酚片"]);
  mode("check"); assert.deepEqual(names(), []);
});

await check("I5 已经停用的药不按成份挡推荐", () => {
  mode("check");
  const inUse = duplication.selfTakenMedicationCompositions(caseOf("头痛2天，服用感冒灵颗粒后胃痛，已停用感冒灵颗粒。"));
  assert.ok(inUse.some((item) => item.name === "感冒灵颗粒") && inUse.every((item) => !item.chemicals?.length), JSON.stringify(inUse));
});

// ── W 登记 ───────────────────────────────────────────────────────────────────
await check("W1 .env.example 与开关登记表写明 check；compose 不写死缺省；规划器与编译器都把成份依据交给同一个判据", () => {
  assert.match(readFileSync(".env.example", "utf8"), /\/ check（辨证、开方提示词里都不带说明书[^]*?\nCDSS_EVIDENCE_INSTRUCTION_QUERY=\n/u);
  assert.match(JSON.parse(readFileSync("scripts/audit/env-switch-registry.json", "utf8")).emptyDefault.CDSS_EVIDENCE_INSTRUCTION_QUERY, /narrative \/ drug \/ check/u);
  assert.match(readFileSync("docker-compose.yml", "utf8"), /^\s+CDSS_EVIDENCE_INSTRUCTION_QUERY: \$\{CDSS_EVIDENCE_INSTRUCTION_QUERY:-\}$/m);
  for (const file of ["src/lib/medicine-candidate-planner.server.ts", "src/lib/m04-proposal-compiler.ts"]) assert.match(readFileSync(file, "utf8"), /medicineCandidateExcludedForCase\([^\n]*sameIngredientEvidence\([^\n]*selfMedications\)/u, file);
});

await check("W2 阶段结果复用：check 与另两档指纹不同（翻档不回放另一档算出的结果）；narrative、drug 是原来的指纹；没设＝check", () => {
  const print = (value) => { rawMode(value); return stageRequestFingerprint("prescribe", { clientId: "c", customerId: "t" }, DIGOXIN); };
  const base = print("narrative");
  assert.equal(print("drug"), base);
  assert.notEqual(print("check"), base);
  assert.equal(print(undefined), print("check"));
});

console.info = realInfo;
if (failures.length) { console.error(`r1116 label3: ${passed} passed, ${failures.length} failed\n` + failures.map((item) => `  ✗ ${item}`).join("\n")); process.exit(1); }
console.log(`r1116 label3: ${passed} checks passed`);
