#!/usr/bin/env node
/**
 * 第一一五轮：证据段的说明书一节改成「先定患者在用的药名，再按药名查」（业主 2026-12-23：「查说明书，哪有拿着全部病历去查的」）。
 * 开关 CDSS_EVIDENCE_INSTRUCTION_QUERY，缺省 narrative（与此前逐字相同），drug 为新做法。
 *
 * N 缺省与 narrative：请求和证据段逐字不变
 * D drug：药名怎么定（照抄病历、否认/他人/已停/致敏/打算用的不取）、按什么次序查、查到的写成什么样
 * F 失败退路：小任务不可用、检索超时、到了等待上限
 * W 接线：两个阶段与 HIS 导出、预取、留底、裁剪、开关透传
 * 模型、EviMed、联网检索全部打桩；病历都是合成句。
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createJiti } from "jiti";

for (const name of ["CDSS_EVIDENCE_INSTRUCTION_QUERY", "CDSS_EVIDENCE_INSTRUCTION_SECTION", "CDSS_EVIDENCE_LITERATURE", "CDSS_WEB_SEARCH", "CDSS_LOCAL_WESTERN_LABELS", "EVIDENCE_RERANK_ENABLED"]) delete process.env[name];
Object.assign(process.env, {
  NODE_ENV: "test", AI_TEXT_PROVIDER: "openai-compatible", OPENAI_API_KEY: "test-only-placeholder", OPENAI_BASE_URL: "https://models.invalid/v1", OPENAI_MODEL: "deepseek-flash",
  CONTROLLED_TERMINOLOGY_MODEL: "deepseek-flash", CDSS_TEXT_MODEL_ALLOWED_HOSTS: "models.invalid", CDSS_DECISION_MODEL: "off", CDSS_MODEL_CALL_MEMO: "false",
  CDSS_EVIDENCE_FETCH_CACHE: "true", EVIMED_EVIDENCE_RETRY_ATTEMPTS: "0", CDSS_EVIDENCE_OUTAGE_SKIP: "false",
  EVIMED_GUIDE_API_URL: "https://stub.evimed.com/guide", EVIMED_GUIDE_API_KEY: "test-only-placeholder",
  EVIMED_INSTRUCTION_API_URL: "https://stub.evimed.com/instruction", EVIMED_INSTRUCTION_API_KEY: "test-only-placeholder",
});
const jiti = createJiti(import.meta.url, { alias: { "@": `${process.cwd()}/src`, "server-only": "/dev/null" } });
const evimed = await jiti.import("../src/lib/evimed-guide.ts");
const { buildCdssEvidenceContext } = await jiti.import("../src/lib/cdss-evidence-context.ts");
const labels = await jiti.import("../src/lib/in-use-medicine-labels.server.ts");
const binding = await jiti.import("../src/lib/evidence-source-validation.ts");
const { instructionRecordPoolFromText } = await jiti.import("../src/lib/instruction-record-pool.ts");
const { compactEvidenceContextForPrompt } = await jiti.import("../src/lib/prompt-budget.ts");
const { medicineCandidateExcludedForCase } = await jiti.import("../src/lib/medicine-candidate-exclusion.ts");
const { resetSmallTaskMemoForTests } = await jiti.import("../src/lib/small-task-memo.server.ts");

const HEADER = "## 在用药物说明书要点";
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
const nmpa = (genericNames, extra = {}) => ({ genericNames, enterpriseName: "示例药企", approvalNumber: "国药准字H12345678", specifications: "10mg", indication: "用于示例适应证", contraindications: "对本品过敏者禁用。", drugInteractions: "与示例药合用须监测。", ...extra });
let sent; let logs; let model; let instruction; let web;
globalThis.fetch = async (url, init) => {
  const target = String(url instanceof Request ? url.url : url);
  const body = JSON.parse(String(init?.body || "{}"));
  if (target.includes("/guide")) { sent.guide.push(body); return json({ code: 200, data: { list: [{ title: "咳嗽中医诊疗指南", publisher: "示例学会", year: "2022" }] } }); }
  if (target.includes("/instruction")) { sent.instruction.push(body); return instruction(body); }
  if (target.includes("/tools/search")) { sent.web.push(body); return json({ results: web(body) }); }
  if (target.includes("/chat/completions")) {
    sent.model.push(body);
    const content = await model(body);
    return content === undefined ? json({ error: { message: "stub" } }, 400) : json({ id: "s", object: "chat.completion", created: 1, model: "deepseek-flash", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
  }
  throw new Error(`未打桩的请求：${target}`);
};
const realInfo = console.info;
console.info = (...args) => { logs.push(args); };
const names = (...medicines) => () => JSON.stringify({ medicines });
const RAW_UNSET = Symbol("unset");
const reset = (mode, over = {}) => {
  // 第一一六轮起代码缺省改为 check：本套件里 reset(undefined) 一直表示 narrative 那一档，显式写出；RAW_UNSET 才是「没设」。
  if (mode === RAW_UNSET) delete process.env.CDSS_EVIDENCE_INSTRUCTION_QUERY; else process.env.CDSS_EVIDENCE_INSTRUCTION_QUERY = mode === undefined ? "narrative" : mode;
  evimed.resetExternalEvidenceCacheForTests(); resetSmallTaskMemoForTests();
  sent = { guide: [], instruction: [], web: [], model: [] }; logs = [];
  model = over.model || names(); instruction = over.instruction || (() => json({ code: 200, data: { nmpa: [] } })); web = over.web || (() => []);
};
const caseOf = (presentHistory, extra = {}) => ({ id: "r1115-label2", phase: "diagnose", patient: { sex: "女", age: 56 }, chiefComplaint: "咳嗽3天", symptoms: { presentHistory }, conversation: [], ...extra });
const section = (state, options, stage = "diagnose") => labels.buildInUseMedicineLabelSection(state, stage, options);
const medicines = (text) => [...text.matchAll(/药名：([^｜\n]+)/gu)].map((match) => match[1]);
const telemetry = () => logs.filter(([tag]) => tag === "[tcm-cdss:telemetry] instruction_evidence").map(([, value]) => value);

let passed = 0; const failures = [];
const check = async (name, fn) => { try { await fn(); passed += 1; } catch (error) { failures.push(`${name}\n    ${String(error?.message || error).split("\n").slice(0, 10).join("\n    ")}`); } };

// ── N 缺省与 narrative ───────────────────────────────────────────────────────
const NARRATIVE_CASE = caseOf("咳嗽3天，咽痒。长期口服地高辛片。");
const narrativeReply = () => json({ code: 200, data: { nmpa: [nmpa("示例止咳片")] } });
await check("N1 缺省常量（第一一六轮起是 check）：没设、留空、拼错都按缺省常量；narrative 明写才是；只有 drug 出在用药一节；说明书一节关掉时也不出", () => {
  assert.equal(evimed.DEFAULT_INSTRUCTION_EVIDENCE_QUERY, "check");
  for (const value of [RAW_UNSET, "", "Drugs"]) { reset(value); assert.equal(evimed.instructionEvidenceQueryMode(), "check", String(value)); assert.equal(evimed.inUseMedicineLabelSectionEnabled(), false); }
  reset("narrative"); assert.equal(evimed.instructionEvidenceQueryMode(), "narrative"); assert.equal(evimed.inUseMedicineLabelSectionEnabled(), false);
  for (const value of ["drug", " DRUG "]) { reset(value); assert.equal(evimed.inUseMedicineLabelSectionEnabled(), true, value); }
  process.env.CDSS_EVIDENCE_INSTRUCTION_SECTION = "off";
  try { assert.equal(evimed.inUseMedicineLabelSectionEnabled(), false); } finally { delete process.env.CDSS_EVIDENCE_INSTRUCTION_SECTION; }
});
await check("N2 narrative：检索词、请求和证据段与此前逐字相同，接了新一节的入口也不多一个字、不多一次请求", async () => {
  for (const stage of ["diagnose", "prescribe"]) {
    reset(undefined, { instruction: narrativeReply });
    const plain = await buildCdssEvidenceContext(NARRATIVE_CASE, stage);
    const before = structuredClone(sent);
    reset(undefined, { instruction: narrativeReply });
    const wired = await buildCdssEvidenceContext(NARRATIVE_CASE, stage, undefined, undefined, { inUseMedicineLabels: () => section(NARRATIVE_CASE, {}, stage) });
    assert.equal(wired, plain);
    assert.deepEqual(sent, before);
    assert.equal(sent.model.length + sent.web.length, 0);
    assert.deepEqual(sent.instruction, [{ query: evimed.buildEvidenceQuery(NARRATIVE_CASE, stage, "instruction"), count: 6 }]);
    assert.match(sent.instruction[0].query, /^中成药 西药 说明书 适应证 禁忌 用法用量 咳嗽3天 咳嗽3天，咽痒。长期口服地高辛片。$/u);
    // 外部证据段后面照旧紧接本地诊断依据，不因新一节多出空行。
    if (stage === "diagnose") assert.match(wired.slice(wired.indexOf("条目指纹：")), /^[^\n]+\n\n## 诊断参考依据/u);
    assert.ok(wired.includes("## EviMed 说明书检索\n检索词：中成药 西药 说明书") && wired.includes("[EVID-INST-001] 药名：示例止咳片") && !wired.includes(HEADER));
  }
});

// ── D drug ───────────────────────────────────────────────────────────────────
await check("D1 没有在用药：不出这一节，EviMed 说明书与联网都不查", async () => {
  reset("drug");
  const state = caseOf("咳嗽3天，咽痒，无发热。");
  const context = await buildCdssEvidenceContext(state, "diagnose", undefined, undefined, { inUseMedicineLabels: () => section(state) });
  assert.ok(!context.includes(HEADER) && !context.includes("EviMed 说明书检索") && context.includes("咳嗽中医诊疗指南"));
  assert.deepEqual([sent.instruction.length, sent.web.length, sent.guide.length > 0], [0, 0, true]);
  assert.deepEqual([telemetry()[0].names, telemetry()[0].source], [0, "none"]);
});
await check("D2 本机库有（中成药、西药各一）：不发 EviMed 请求；写出适应证与禁忌、注意，标明来源，不带用法用量", async () => {
  reset("drug", { model: names("地高辛片", "藿香正气水") });
  const text = await section(caseOf("心悸。长期口服地高辛片。就诊前自服藿香正气水2天。"));
  assert.deepEqual(medicines(text).sort(), ["地高辛片", "藿香正气水"].sort());
  assert.deepEqual([sent.instruction.length, sent.web.length], [0, 0]);
  for (const line of text.split("\n").filter((item) => item.startsWith("["))) {
    assert.match(line, /^\[EVID-INST-00[12]\] 药名：.+｜适应证：.+｜禁忌\/注意：.+｜条目指纹：sha256:[a-f0-9]{64}.*｜来源：药品说明书库$/u);
    assert.ok(line.includes("用法用量：本次检索摘要未返回完整字段，不得生成剂量医嘱"));
    assert.ok(line.length < 1200, `一条 ${line.length} 字`);
  }
  assert.deepEqual([telemetry()[0].local_patent, telemetry()[0].local_western, telemetry()[0].evimed, telemetry()[0].missed], [1, 1, 0, 0]);
});
await check("D3 本机库没有：只发「药名 说明书」，不带病历文字；名称对不上的条目不要", async () => {
  reset("drug", { model: names("拜新同"), instruction: () => json({ code: 200, data: { nmpa: [nmpa("示例无关片"), nmpa("拜新同")] } }) });
  const text = await section(caseOf("头晕1周，夜寐差。平素服用拜新同，血压可。"));
  assert.deepEqual(sent.instruction, [{ query: "拜新同 说明书", count: 6 }]);
  assert.deepEqual(medicines(text), ["拜新同"]);
  assert.ok(text.includes("来源：EviMed 药品说明书") && !text.includes("示例无关片"));
  assert.equal(sent.web.length, 0);
  reset("drug", { model: names("拜新同"), instruction: () => json({ code: 200, data: { nmpa: [nmpa("示例无关片")] } }) });
  process.env.CDSS_WEB_SEARCH = "false";
  try { assert.equal(await section(caseOf("平素服用拜新同，血压可。")), ""); } finally { delete process.env.CDSS_WEB_SEARCH; }
  assert.equal(sent.web.length, 0, "CDSS_WEB_SEARCH=false 时不联网");
});
await check("D4 名称核对：盐类可省，不做包含匹配（可的松不是氢化可的松）", async () => {
  reset("drug", { model: names("奥美沙坦"), instruction: () => json({ code: 200, data: { nmpa: [nmpa("氢化奥美沙坦片"), nmpa("盐酸奥美沙坦片")] } }) });
  assert.deepEqual(medicines(await section(caseOf("长期口服奥美沙坦。"))), ["盐酸奥美沙坦片"]);
});
await check("D5 模型给出病历里没有的药名：丢弃；超过 4 个只取 4 个", async () => {
  reset("drug", { model: names("阿司匹林肠溶片", "华法林钠片") });
  assert.equal(await section(caseOf("咳嗽3天，咽痒。")), "");
  assert.equal(sent.instruction.length + sent.web.length, 0);
  assert.equal(telemetry()[0].names, 0);
  reset("drug", { model: names() });
  const many = await section(caseOf("长期口服地高辛片、阿司匹林肠溶片、华法林、二甲双胍、孟鲁司特、布洛芬混悬液。"));
  assert.equal(medicines(many).length, 4);
});
await check("D6 模型补上确定性读法没读到的写法；两路读到同一个药只留一条", async () => {
  const state = caseOf("咳嗽3天，家里备的连花清瘟这两天在吃。");
  reset("drug", { model: names() });
  assert.equal(await section(state), "", "这句确定性读法读不到（读得到时换一句）");
  reset("drug", { model: names("连花清瘟") });
  assert.deepEqual(medicines(await section(state)), ["连花清瘟胶囊"]);
  reset("drug", { model: names("地高辛") });
  assert.deepEqual(medicines(await section(caseOf("长期口服地高辛片。"))), ["地高辛片"]);
});
await check("D7 否认、他人、假设、已停、致敏、打算用、药类说法、单味饮片：即使模型列了也不取，不发请求", async () => {
  for (const [presentHistory, ...listed] of [
    ["否认服用华法林、阿司匹林。", "华法林", "阿司匹林"],
    ["咳嗽3天。母亲长期服用华法林。", "华法林"],
    ["咳嗽3天。父亲患高血压，长期口服硝苯地平。", "硝苯地平"],
    ["咳嗽3天。父亲患高血压、房颤，长期口服地高辛片，阿司匹林肠溶片。", "地高辛片", "阿司匹林肠溶片"],
    ["胸闷1周，外院嘱如有胸痛发作，舌下含服硝酸甘油片。", "硝酸甘油片"],
    ["2月前停用氯吡格雷。", "氯吡格雷"],
    ["曾服用泼尼松，已停药半年。", "泼尼松"],
    ["阿莫西林过敏，咳嗽3天。", "阿莫西林"],
    ["手足麻木，外院建议服用甲钴胺。", "甲钴胺"],
    ["长期口服降压药、抗抑郁药、抗癫痫药。", "降压药", "抗抑郁药", "抗癫痫药"],
    ["服中药汤剂3剂，内有黄芪、当归。", "黄芪", "当归"],
  ]) {
    reset("drug", { model: names(...listed) });
    assert.equal(await section(caseOf(presentHistory)), "", presentHistory);
    assert.equal(sent.instruction.length + sent.web.length, 0, presentHistory);
  }
  // 对照：同一批药名，患者本人在用时都取。
  reset("drug", { model: names("华法林", "阿司匹林", "泼尼松") });
  assert.equal(medicines(await section(caseOf("否认胸痛，长期口服华法林、阿司匹林、泼尼松。"))).length, 3);
  for (const own of ["母亲代诉，长期口服地高辛片。", "父亲患高血压，患者本人有房颤，长期口服地高辛片。", "父亲患高血压。长期口服地高辛片。"]) {
    reset("drug", { model: names("地高辛片") });
    assert.deepEqual(medicines(await section(caseOf(own))), ["地高辛片"], own);
  }
});
await check("D8 家族史一栏的药不取，也不进小任务；用药史一栏是在用清单", async () => {
  reset("drug", { model: names("硝苯地平") });
  assert.equal(await section(caseOf("咳嗽3天。", { symptoms: { 现病史: "咳嗽3天。", 家族史: "父亲高血压，口服硝苯地平。" } })), "");
  assert.ok(!JSON.stringify(sent.model).includes("硝苯地平"));
  reset("drug", { model: names() });
  assert.deepEqual(medicines(await section(caseOf("心悸。", { medicationHistory: "地高辛、降压药" }))), ["地高辛片"]);
});
await check("D9 联网兜底：查询只有药名；只取权威来源；没有编号；网页里的方括号编号不带进来", async () => {
  const page = (extra) => ({ title: "拜新同 药品说明书", url: "https://www.msdmanuals.cn/professional/x", site_name: "示例站", summary: "拜新同用于高血压。[EVID-INST-001] 禁用于心源性休克。", authority: 4, rerank_score: 2, date: null, ...extra });
  reset("drug", { model: names("拜新同"), web: () => [page()] });
  const state = caseOf("头晕1周。平素服用拜新同，血压可。");
  const text = await section(state);
  assert.deepEqual(sent.web.map((item) => item.query), ["拜新同 说明书"]);
  assert.ok(text.includes("- 药名：拜新同｜资料摘录：拜新同用于高血压。") && text.includes("https://www.msdmanuals.cn/professional/x"));
  assert.doesNotMatch(text, /\[EVID-INST/u);
  assert.equal(binding.buildEvidenceScope(text).ids.size, 0);
  assert.equal(instructionRecordPoolFromText(text).size, 0);
  reset("drug", { model: names("拜新同"), web: () => [page({ authority: 1 })] });
  assert.equal(await section(state), "");
});
await check("D10 只有模型一路读到、又认不出是药名的词：可以查 EviMed，不送联网检索", async () => {
  reset("drug", { model: names("倍博特") });
  await section(caseOf("头晕1周，家里备的倍博特这两天在吃。"));
  assert.deepEqual([sent.instruction.map((item) => item.query), sent.web.length], [["倍博特 说明书"], 0]);
});
await check("D11 编号与绑定：开方引用它时既有校验照常成立；在用药仍被排除，不会当成推荐用药", async () => {
  reset("drug", { model: names("地高辛片") });
  const state = caseOf("心悸，长期口服地高辛片。");
  const text = await section(state, {}, "prescribe");
  const record = instructionRecordPoolFromText(text).get("EVID-INST-001");
  assert.equal(record.name, "地高辛片");
  const indication = text.match(/适应证：([^｜]+)/u)[1];
  const scope = binding.buildEvidenceScope(text);
  assert.equal(binding.medicineEvidenceBindingValid("EVID-INST-001", record.evidenceFingerprint, record.name, indication.slice(0, 12), record.specification, scope), true);
  assert.equal(binding.medicineEvidenceBindingValid("EVID-INST-001", `sha256:${"0".repeat(64)}`, record.name, indication.slice(0, 12), record.specification, scope), false);
  assert.equal(medicineCandidateExcludedForCase(record.name, state.symptoms.presentHistory), "already_in_use");
});
await check("D12 小任务的请求：温度 0、输出不超过 120、json_object；提示词写明照抄、不推荐", async () => {
  reset("drug", { model: names() });
  await section(caseOf("长期口服地高辛片。"));
  assert.equal(sent.model.length, 1);
  assert.deepEqual([sent.model[0].model, sent.model[0].temperature, sent.model[0].max_tokens, sent.model[0].response_format.type], ["deepseek-flash", 0, 120, "json_object"]);
  assert.ok(sent.model[0].messages[0].content.includes("逐字照抄病历"));
});
await check("D13 遥测只有计数：药名与病历文字都不进日志", async () => {
  reset("drug", { model: names("拜新同"), instruction: () => json({ code: 200, data: { nmpa: [nmpa("拜新同")] } }) });
  await section(caseOf("头晕1周。平素服用拜新同，血压可。"));
  const [row] = telemetry();
  assert.deepEqual([row.names, row.evimed, row.missed, typeof row.ms], [1, 1, 0, "number"]);
  assert.ok(!JSON.stringify(logs).includes("拜新同") && !JSON.stringify(logs).includes("头晕"), JSON.stringify(logs));
});

// ── F 失败退路 ───────────────────────────────────────────────────────────────
await check("F1 小任务报错或返回不成形：只用确定性读到的药名", async () => {
  for (const reply of [() => undefined, () => "不是 JSON", () => '{"medicines":"地高辛片"}']) {
    reset("drug", { model: reply });
    assert.deepEqual(medicines(await section(caseOf("长期口服地高辛片。"))), ["地高辛片"]);
    assert.equal(telemetry()[0].model, "unavailable");
  }
});
await check("F2 到了等待上限：先交本机库查得到的，不等没应答的；调用方还在等别的步骤时接着等", async () => {
  const state = caseOf("长期口服地高辛片。平素服用拜新同，血压可。");
  const slow = async () => { await new Promise((resolve) => setTimeout(resolve, 300)); return json({ code: 200, data: { nmpa: [nmpa("拜新同")] } }); };
  reset("drug", { model: names("拜新同"), instruction: slow });
  const startedAt = Date.now();
  assert.deepEqual(medicines(await section(state, { softDeadlineMs: 60 })), ["地高辛片"]);
  assert.ok(Date.now() - startedAt < 280);
  assert.ok(logs.some(([tag]) => tag === "[tcm-cdss:timing] instruction_evidence_soft_deadline"));
  await new Promise((resolve) => setTimeout(resolve, 350));
  reset("drug", { model: names("拜新同"), instruction: slow });
  assert.equal(medicines(await section(state, { softDeadlineMs: 60, whileWaitingFor: new Promise((resolve) => setTimeout(resolve, 700)) })).length, 2);
});
await check("F3 EviMed 报错：这个药没有内容，其余照出", async () => {
  reset("drug", { model: names(), instruction: () => json({}, 500) });
  assert.deepEqual(medicines(await section(caseOf("长期口服地高辛片。平素服用拜新同，血压可。"))), ["地高辛片"]);
  assert.equal(telemetry()[0].missed, 1);
});

// ── W 接线 ───────────────────────────────────────────────────────────────────
const HEAD = "## 外部证据检索支持\n\n以下为模型可引用的外部证据上下文；硬安全边界由确定性门控负责，检索结果不得作为自动放行依据。";
const GUIDE = "## EviMed 指南/共识检索\n检索词：咳嗽\n命中证据摘要：\n[EVID-GUIDE-001] 咳嗽中医诊疗指南（示例学会，2022）";
const OLD = "## EviMed 说明书检索\n检索词：咳嗽\n命中证据摘要：\n[EVID-INST-001] 药名：旧留底片";
await check("W1 留底里的旧一节：drug 下去掉、换成新一节，指南一字不动；narrative 下留底原样", async () => {
  const stored = `${HEAD}\n\n${GUIDE}\n\n${OLD}`;
  reset("drug", { model: names("地高辛片") });
  assert.equal(evimed.evidenceContextForCurrentSources(stored), `${HEAD}\n\n${GUIDE}`);
  const state = caseOf("长期口服地高辛片。");
  const context = await buildCdssEvidenceContext(state, "diagnose", undefined, undefined, { externalEvidenceMemo: async () => stored, inUseMedicineLabels: () => section(state) });
  assert.ok(!context.includes("旧留底片") && context.includes("咳嗽中医诊疗指南") && context.includes(HEADER));
  assert.equal(context.match(/\[EVID-INST-001\]/gu).length, 1);
  reset(undefined);
  assert.equal(evimed.evidenceContextForCurrentSources(stored), stored);
});
await check("W2 随访阶段不带这一节，也不去算", async () => {
  reset("drug", { model: names("地高辛片") });
  let asked = 0;
  await buildCdssEvidenceContext(caseOf("长期口服地高辛片。"), "assess", undefined, undefined, { inUseMedicineLabels: async () => { asked += 1; return HEADER; } });
  assert.equal(asked, 0);
});
await check("W3 证据超预算时：先裁通用索引，再从这一节段尾裁；命中的方剂出处不受影响", () => {
  const lines = Array.from({ length: 4 }, (_, index) => `[EVID-INST-00${index + 1}] ${"说".repeat(300)}`);
  const source = ["## 官方基础依据", "依据", HEADER, "用途：核对", ...lines, "## 本地方剂出处库", "出处".repeat(100)].join("\n");
  const result = compactEvidenceContextForPrompt(source, 900);
  assert.ok(result.truncated && result.text.includes("出处".repeat(100)) && result.text.includes("[EVID-INST-001]") && !result.text.includes("[EVID-INST-004]"));
  assert.ok(result.text.includes("本段其余条目已按预算省略"), "按段裁剪，不退回掐头去尾");
});
await check("W4 辨证、开方、HIS 导出三处都接了同一个入口，两处预取都接了；页面会打包的证据模块不引入服务端模块", () => {
  const read = (file) => readFileSync(file, "utf8");
  for (const [file, stage] of [["src/app/api/diagnosis/diagnose/route.ts", "diagnose"], ["src/app/api/diagnosis/prescribe/route.ts", "prescribe"], ["src/app/api/diagnosis/his-scheme/route.ts", "prescribe"]]) {
    assert.match(read(file), new RegExp(`inUseMedicineLabels: \\(\\) => buildInUseMedicineLabelSection\\(\\w+, "${stage}"`), file);
  }
  const prefetch = read("src/lib/stage-prefetch.server.ts");
  for (const stage of ["diagnose", "prescribe"]) assert.ok(prefetch.includes(`prefetchInUseMedicineLabels(safeState, "${stage}")`), stage);
  for (const file of ["src/lib/evimed-guide.ts", "src/lib/cdss-evidence-context.ts"]) assert.doesNotMatch(read(file), /from "[^"]+\.server"/u, file);
});
await check("W5 预取跑过之后，正式调用不再发小任务与检索请求；narrative 下预取什么也不发", async () => {
  const state = caseOf("平素服用拜新同，血压可。");
  reset("drug", { model: names("拜新同"), instruction: () => json({ code: 200, data: { nmpa: [nmpa("拜新同")] } }) });
  labels.prefetchInUseMedicineLabels(state, "diagnose");
  await new Promise((resolve) => setTimeout(resolve, 100));
  const before = [sent.model.length, sent.instruction.length];
  assert.deepEqual(before, [1, 1]);
  assert.deepEqual(medicines(await section(state)), ["拜新同"]);
  assert.deepEqual([sent.model.length, sent.instruction.length], before);
  reset(undefined);
  labels.prefetchInUseMedicineLabels(state, "diagnose");
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(sent.model.length + sent.instruction.length, 0);
});
await check("W6 开关透传：compose 不写死缺省（缺省只在代码常量一处），.env.example 有说明", () => {
  assert.match(readFileSync("docker-compose.yml", "utf8"), /^\s+CDSS_EVIDENCE_INSTRUCTION_QUERY: \$\{CDSS_EVIDENCE_INSTRUCTION_QUERY:-\}$/m);
  assert.match(readFileSync(".env.example", "utf8"), /^CDSS_EVIDENCE_INSTRUCTION_QUERY=$/m);
});

console.info = realInfo;
if (failures.length) { console.error(`r1115 label2: ${passed} passed, ${failures.length} failed\n` + failures.map((item) => `  ✗ ${item}`).join("\n")); process.exit(1); }
console.log(`r1115 label2: ${passed} checks passed`);
