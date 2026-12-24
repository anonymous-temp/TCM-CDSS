// 第一一五轮（2026-12-23）决策模型用法：客户端纪律与影子对照。模型全部打桩、不外联。反证记录在 /var/tmp/r1115/dm2/counterproofs.md。
//  A 熔断按环节分开；每次调用记题目指纹、选项概率、耗时，不带病历文字；失败原因只记固定几类。
//  B 影子对照（使用注意第二家、经方与流派的同一表现核对）：开关关着一次影子请求都不发；开着时现行结论与交付逐字相同、主流程不等影子；
//    遥测不带病历文字；材料只给相关原句；同一条目只问一次；前台忙时影子让路、排满丢弃。
//  C 离线统计脚本的计数。
//  D 开方路由整段：影子题 5 秒才返回时，阶段耗时不变、交付逐字相同。
// 用法：node --max-old-space-size=1536 scripts/test-r1115-dm.mjs [--only=A1,B2]
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createJiti } from "jiti";

const origin = process.cwd();
Object.assign(process.env, {
  NODE_ENV: "test", AI_TEXT_PROVIDER: "openai-compatible", OPENAI_API_KEY: "stub", OPENAI_BASE_URL: "https://api.deepseek.com",
  OPENAI_MODEL: "deepseek-flash", CONTROLLED_TERMINOLOGY_MODEL: "deepseek-flash", BAILIAN_QWEN_API_KEY: "stub",
  CDSS_SMALL_TASK_MEMO: "false", CDSS_MODEL_CALL_MEMO: "false", CDSS_DECISION_MODEL: "on", CDSS_DECISION_ROLE_DEFAULTS: "off",
  CDSS_DECISION_MODEL_FAILURE_WINDOW_MS: "0", CDSS_LINEAGE_ENTRIES: "on", CDSS_LINEAGE_ENTRY_PICK_TIMEOUT_MS: "3500",
});
delete process.env.CDSS_DECISION_SHADOW;

const jiti = createJiti(import.meta.url, { alias: { "@": `${origin}/src`, "server-only": `${origin}/node_modules/next/dist/compiled/server-only/empty.js` } });
const lib = (name) => jiti.import(`${origin}/src/lib/${name}.ts`);
const decision = await lib("decision-model.server");
const shadow = await lib("decision-shadow.server");
const caution = await lib("herb-caution-check.server");
const jingfang = await lib("jingfang-pattern-pick.server");
const picker = await lib("lineage-entry-pick.server");
const visitLead = await lib("visit-lead-problem.server");
const { resetSmallTaskMemoForTests } = await lib("small-task-memo.server");
const { resetModelCallMemoForTests, runWithModelCallMemo } = await lib("model-call-memo.server");

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const SENTINEL = "哨兵句甲乙丙";

// ── 打桩 ──────────────────────────────────────────────────────────────────
let decisionDelay = 0;
let decisionReply = () => ({});
let chatReply = () => ({});
const decided = [];
const chatted = [];
globalThis.fetch = async (url, init) => {
  const body = JSON.parse(init.body);
  if (String(url).endsWith("/systemone")) {
    const entry = { body, at: Date.now() };
    decided.push(entry);
    if (decisionDelay) await wait(decisionDelay);
    const reply = decisionReply(body.state, body.questions.q);
    if (reply instanceof Response) return reply;
    if (reply === "fail") return new Response("{}", { status: 500 });
    if (reply === "throw") throw new Error(`boom ${SENTINEL}`);
    const keys = Object.keys(body.questions.q.criteria);
    const probabilities = reply && Object.keys(reply).length ? reply : Object.fromEntries(keys.map((key, index) => [key, index === 0 ? 0.9 : 0.1 / (keys.length - 1)]));
    entry.done = Date.now();
    return Response.json({ model: "decision-model", answers: { q: { type: "choice", probabilities } }, usage: { input_tokens: 1 } });
  }
  chatted.push(body);
  const content = chatReply(body);
  return Response.json({ choices: [{ index: 0, message: { role: "assistant", content: typeof content === "string" ? content : JSON.stringify(content) }, finish_reason: "stop" }] });
};

const logs = [];
const saved = { info: console.info, warn: console.warn, log: console.log };
console.info = console.warn = (...args) => { logs.push(args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(" ")); };
const logLines = (kind) => logs.filter((line) => line.startsWith(`[tcm-cdss:telemetry] ${kind} {`)).map((line) => JSON.parse(line.slice(line.indexOf("{"))));
const unhandled = [];
process.on("unhandledRejection", (error) => unhandled.push(String(error)));

const only = process.argv.find((item) => item.startsWith("--only="))?.slice(7).split(",");
let failures = 0;
let passed = 0;
const check = async (name, run) => {
  if (only && !only.some((id) => name.startsWith(`${id} `))) return;
  decisionDelay = 0; decisionReply = () => ({}); chatReply = () => ({});
  decided.length = chatted.length = logs.length = 0;
  decision.resetDecisionModelForTests(); shadow.resetDecisionShadowForTests(); resetSmallTaskMemoForTests(); resetModelCallMemoForTests();
  try { await run(); passed += 1; saved.log(`✓ ${name}`); } catch (error) { failures += 1; saved.log(`✗ ${name}\n  ${error instanceof Error ? error.stack || error.message : String(error)}`); }
};
const QUESTION = { instructions: "选一项", criteria: { a: "甲", b: "乙" } };
const ask = (task, state = { 病历: `${Math.random()}` }, meta) => decision.decide(task, "diagnose", state, QUESTION, undefined, meta);
/** 变异下本该返回的调用可能永远不返回：限时，免得整套挂住而不是报错。 */
const within = (promise, ms = 2_000) => Promise.race([promise, wait(ms).then(() => { throw new Error(`超过 ${ms}ms 没返回`); })]);
const waitFor = async (predicate, ms = 8_000) => { const until = Date.now() + ms; while (!predicate() && Date.now() < until) await wait(20); assert.ok(predicate(), "等待超时"); };

// ── A 客户端纪律 ──────────────────────────────────────────────────────────
await check("A1 熔断按环节分开：一个环节连续失败只停它自己，别的环节照发", async () => {
  decisionReply = (state) => (state.坏 ? "fail" : { a: 1, b: 0 });
  for (let index = 0; index < 4; index += 1) assert.equal(await ask("task_a", { 坏: true, n: index }), undefined);
  const before = decided.length;
  assert.equal(await ask("task_a"), undefined);
  assert.equal(decided.length, before, "停用的环节不再发请求");
  assert.equal((await ask("task_b")).a, 1, "别的环节不受影响");
  assert.equal(decided.length, before + 1);
  assert.ok(logs.some((line) => line.includes("decision_model_paused")));
});

await check("A2 每次调用记单行遥测：环节、指纹、概率 3 位小数、耗时；不带病历文字", async () => {
  decisionReply = () => ({ a: 0.123456, b: 0.876544 });
  assert.equal((await ask("task_c", { 病历: SENTINEL })).a, 0.123456, "交给调用方的概率不舍入");
  const [line] = logLines("decision_model");
  assert.equal(line.task, "task_c");
  assert.equal(line.stage, "diagnose");
  assert.match(line.template, /^[0-9a-f]{12}$/u);
  assert.deepEqual(line.probabilities, { a: 0.123, b: 0.877 });
  assert.ok(Number.isInteger(line.ms) && line.ms >= 0);
  assert.equal(line.cached, false);
  assert.ok(!logs.join("\n").includes(SENTINEL), "病历文字进了日志");
});

await check("A3 失败原因只记固定几类，响应正文与异常消息不进日志", async () => {
  const garbage = new Response(`<html>${SENTINEL}</html>`, { status: 200 });
  decisionReply = () => garbage;
  assert.equal(await ask("task_d"), undefined);
  decisionReply = () => "fail";
  assert.equal(await ask("task_d"), undefined);
  decisionReply = () => "throw";
  assert.equal(await ask("task_d"), undefined);
  decisionReply = () => Response.json({ model: "other", answers: {} });
  assert.equal(await ask("task_d"), undefined);
  assert.deepEqual(logLines("decision_model").map((line) => line.reason), ["transport", "http_500", "transport", "invalid"]);
  assert.ok(logs.some((line) => line.includes("decision_model_paused")), "第四次失败停用本环节");
  assert.ok(!logs.join("\n").includes(SENTINEL), "响应正文或异常消息进了日志");
});

await check("A4 指纹只随题目、选项、门槛变化；病例材料不同指纹相同（候选病名走固定模板）", async () => {
  const gate = { flagMin: 0.2 };
  const fp = (question, limits) => decision.decisionTemplateFingerprint(question, limits);
  assert.equal(fp(QUESTION, gate), fp({ instructions: "选一项", criteria: { a: "甲", b: "乙" } }, { flagMin: 0.2 }));
  assert.notEqual(fp(QUESTION, gate), fp(QUESTION, { flagMin: 0.3 }), "门槛改了");
  assert.notEqual(fp(QUESTION, gate), fp({ ...QUESTION, instructions: "另一问" }, gate), "题干改了");
  assert.notEqual(fp(QUESTION, gate), fp({ ...QUESTION, criteria: { a: "甲", b: "丙" } }, gate), "选项改了");
  decisionReply = () => ({ d0: 0.9, none: 0.1 });
  await visitLead.diseaseForLeadProblem("手部麻木", [{ name: "痹证" }], "主诉：手部麻木。");
  decisionReply = () => ({ d0: 0.9, d1: 0.05, none: 0.05 });
  await visitLead.diseaseForLeadProblem("腰痛", [{ name: "腰痛" }, { name: "虚劳" }], "主诉：腰痛。");
  const [first, second] = logLines("decision_model");
  assert.equal(first.task, "visit_lead_disease");
  assert.equal(first.template, second.template, "候选病名不同，指纹应相同");
  assert.ok(!logs.join("\n").includes("手部麻木"));
});

await check("A5 记忆回放的调用标 cached，且不重复发请求", async () => {
  process.env.CDSS_MODEL_CALL_MEMO = "true";
  try {
    await runWithModelCallMemo({}, async () => {
      decisionReply = () => ({ a: 1, b: 0 });
      await ask("task_e", { 病历: "固定" });
      await ask("task_e", { 病历: "固定" });
    });
  } finally { process.env.CDSS_MODEL_CALL_MEMO = "false"; }
  assert.equal(decided.length, 1);
  assert.deepEqual(logLines("decision_model").map((line) => line.cached), [false, true]);
});

// ── B 影子对照 ────────────────────────────────────────────────────────────
const RECORD = `现病史：纳食减少。食少，大便溏薄。${SENTINEL}。舌淡。`;
const PROPOSAL = (herbs) => `<!-- DIAGNOSIS_JSON_START -->\n${JSON.stringify({ therapy: { overallMethod: "健脾和胃" }, formula: { candidates: [{ name: "本例辨证组方", herbs }], modifications: [] } })}\n<!-- DIAGNOSIS_JSON_END -->`;
const HERBS = [{ name: "熟地黄", role: "君", dose: "12g", function: "滋阴" }, { name: "黄连", role: "臣", dose: "3g", function: "清热" }];
/** 第一家两条都说适用；第二家（qwen）只同意食少便溏那一条。 */
const cautionChat = (body) => {
  const rows = JSON.parse(body.messages.at(-1).content).rows;
  const apply = rows.filter((row) => row.condition === "食少便溏" || (row.condition === "脾胃虚寒" && row.herbs.includes("黄连")))
    .filter((row) => String(body.model).startsWith("deepseek") || row.condition === "食少便溏")
    .map((row) => ({ id: row.id, quote: "食少，大便溏薄", mention: "大便溏薄" }));
  return { applies: apply };
};
const runCaution = async () => {
  const content = PROPOSAL(HERBS);
  const hits = await caution.checkHerbCautions(content, { recordText: RECORD });
  return { hits, delivered: caution.applyHerbCautionHits(content, hits) };
};
const shadowRequests = () => decided.filter((entry) => /使用注意|同一个表现/u.test(entry.body.questions.q.instructions));
const withShadow = async (value, run) => {
  if (value === undefined) delete process.env.CDSS_DECISION_SHADOW; else process.env.CDSS_DECISION_SHADOW = value;
  try { return await run(); } finally { delete process.env.CDSS_DECISION_SHADOW; }
};

await check("B1 开关：生产缺省开、其余缺省关；off 与决策模型关着都不发", () => {
  const env = { ...process.env };
  try {
    assert.equal(shadow.decisionShadowEnabled(), false, "测试环境缺省关");
    process.env.NODE_ENV = "production"; assert.equal(shadow.decisionShadowEnabled(), true, "生产缺省开");
    process.env.CDSS_DECISION_SHADOW = "off"; assert.equal(shadow.decisionShadowEnabled(), false);
    process.env.CDSS_DECISION_SHADOW = "on"; assert.equal(shadow.decisionShadowEnabled(), true);
    process.env.CDSS_DECISION_MODEL = "off"; assert.equal(shadow.decisionShadowEnabled(), false, "决策模型关着");
  } finally { for (const key of ["NODE_ENV", "CDSS_DECISION_SHADOW", "CDSS_DECISION_MODEL"]) { if (env[key] === undefined) delete process.env[key]; else process.env[key] = env[key]; } }
});

await check("B2 使用注意：影子关着一次影子请求都不发", async () => {
  chatReply = cautionChat;
  for (const value of [undefined, "off"]) {
    await withShadow(value, runCaution);
    await wait(50);
    assert.equal(decided.length, 0, `CDSS_DECISION_SHADOW=${value}`);
  }
  assert.equal(logLines("decision_shadow").length, 0);
});

await check("B3 使用注意：影子开着、决策题 5 秒才返回，现行提示与交付逐字相同、主流程不等", async () => {
  chatReply = cautionChat;
  const off = await withShadow("off", runCaution);
  decisionDelay = 5_000;
  decisionReply = () => ({ applies: 0.8, not_applies: 0.15, unsure: 0.05 });
  const startedAt = Date.now();
  const on = await withShadow("on", runCaution);
  const elapsed = Date.now() - startedAt;
  assert.ok(elapsed < 2_000, `等了影子：${elapsed}ms`);
  assert.deepEqual(on.hits, off.hits);
  assert.equal(on.delivered, off.delivered);
  assert.equal(off.hits.length > 0, true, "夹具里应有现行提示");
  await waitFor(() => logLines("decision_shadow").length === 2);
});

await check("B4 使用注意：题目、材料与遥测——只给相关原句，记现行结论与是否一致，不带病历文字", async () => {
  chatReply = cautionChat;
  decisionReply = (state) => (state.人群或病情 === "食少便溏" ? { applies: 0.9, not_applies: 0.06, unsure: 0.04 } : { applies: 0.1, not_applies: 0.2, unsure: 0.7 });
  await withShadow("on", runCaution);
  await waitFor(() => logLines("decision_shadow").length === 2);
  assert.equal(shadowRequests().length, 2);
  for (const { body } of shadowRequests()) {
    assert.deepEqual(body.questions.q.criteria, shadow.CAUTION_SHADOW_QUESTION.criteria);
    assert.equal(body.questions.q.instructions, shadow.CAUTION_SHADOW_QUESTION.instructions);
    assert.ok(body.state.使用注意 && body.state.病历原句.includes("大便溏薄"));
    assert.ok(!JSON.stringify(body.state).includes(SENTINEL), "给了无关原句");
  }
  const lines = logLines("decision_shadow");
  assert.deepEqual(lines.map((line) => [line.task, line.current, line.top, line.agree]).sort((a, b) => a[1].localeCompare(b[1])), [
    ["shadow_herb_caution", "applies", "applies", true],
    ["shadow_herb_caution", "not_applies", "unsure", false],
  ]);
  for (const line of lines) { assert.match(line.template, /^[0-9a-f]{12}$/u); assert.match(line.item, /^[0-9a-f]{12}$/u); assert.ok(Number.isInteger(line.ms)); }
  const text = logs.join("\n");
  for (const forbidden of [SENTINEL, "大便溏薄", "脾胃虚寒", "食少便溏", "黄连", "熟地黄"]) assert.ok(!text.includes(forbidden), `日志里有病历或药名文字：${forbidden}`);
});

await check("B5 同一条目本进程只问一次", async () => {
  chatReply = cautionChat;
  await withShadow("on", runCaution);
  await waitFor(() => logLines("decision_shadow").length === 2);
  await withShadow("on", runCaution);
  await wait(100);
  assert.equal(shadowRequests().length, 2);
});

await check("B6 影子失败、超时、请求中止都静默，现行结论不变，也不拖停现行环节", async () => {
  chatReply = cautionChat;
  const off = await withShadow("off", runCaution);
  for (const mode of ["fail", "throw"]) {
    shadow.resetDecisionShadowForTests(); decisionReply = () => mode;
    const controller = new AbortController();
    const content = PROPOSAL(HERBS);
    const hits = await withShadow("on", () => caution.checkHerbCautions(content, { recordText: RECORD }, controller.signal));
    controller.abort();
    assert.deepEqual(hits, off.hits);
  }
  await waitFor(() => logLines("decision_shadow").length === 4);
  assert.ok(logLines("decision_shadow").every((line) => ["http_500", "transport"].includes(line.reason) && line.agree === undefined));
  assert.equal(unhandled.length, 0, unhandled.join(";"));
  // 影子环节连续失败停用的只是影子环节。
  decisionReply = () => ({ a: 1, b: 0 }); assert.equal((await ask("item_screen_modification")).a, 1);
});

const PATTERN_STATE = { id: "p", chiefComplaint: "发热怕风2天", patient: { sex: "女", age: 30 }, symptoms: { presentHistory: "发热，汗出，怕风，头痛。" }, conversation: [], safetyGate: { status: "ready" } };
const jingfangChat = (body) => {
  if (/症状对应核对器/u.test(body.messages[0].content)) return { verdicts: [{ id: 1, match: "same" }, { id: 2, match: "close" }, { id: 3, match: "different" }] };
  return { patterns: [{ pattern: "桂枝汤证", evidence: [{ quote: "发热", symptom: "发热" }, { quote: "汗出", symptom: "汗出" }, { quote: "怕风", symptom: "恶风" }] }] };
};

await check("B7 经方方证核对：影子关着不发；开着且 5 秒才回时入选方证逐字相同、不等；三档定义取自现行提示词", async () => {
  chatReply = jingfangChat;
  const off = await withShadow("off", () => jingfang.pickJingfangPatternsForCase(PATTERN_STATE));
  assert.equal(decided.length, 0);
  decisionDelay = 5_000;
  // 按症状给三种结论：发热=same、汗出=close、恶风=different，与打桩的现行核对一一对应。
  decisionReply = (state) => ({ 发热: { same: 0.8, close: 0.1, different: 0.1 }, 汗出: { same: 0.1, close: 0.8, different: 0.1 }, 恶风: { same: 0.1, close: 0.1, different: 0.8 } })[state.症状];
  const startedAt = Date.now();
  const on = await withShadow("on", () => jingfang.pickJingfangPatternsForCase(PATTERN_STATE));
  assert.ok(Date.now() - startedAt < 2_000);
  assert.equal(JSON.stringify(on), JSON.stringify(off));
  await waitFor(() => logLines("decision_shadow").length === 3);
  const lines = logLines("decision_shadow");
  assert.deepEqual(lines.map((line) => `${line.current}/${line.top}/${line.agree}`).sort(), ["close/close/true", "different/different/true", "same/same/true"]);
  assert.ok(lines.every((line) => line.task === "shadow_jingfang_evidence"));
  const system = jingfang.buildJingfangEvidenceCheckMessages([])[0].content.split("\n");
  for (const { body } of shadowRequests()) {
    for (const key of ["same", "close", "different"]) assert.equal(body.questions.q.criteria[key], system.find((line) => line.startsWith(`${key}：`)).slice(key.length + 1).trim());
    assert.deepEqual(Object.keys(body.state), ["病历原话", "症状"]);
  }
  assert.ok(!logs.join("\n").includes("怕风"));
});

await check("B8 经方方证：核对答复解析不了时没有现行结论，不发影子", async () => {
  chatReply = (body) => (/症状对应核对器/u.test(body.messages[0].content) ? "不是 JSON" : jingfangChat(body));
  await withShadow("on", () => jingfang.pickJingfangPatternsForCase(PATTERN_STATE));
  await wait(100);
  assert.equal(decided.length, 0);
});

const criteria = ["鼻流清涕不止", "恶风"];
const position = { n: 1, part: "识证", signs: criteria, quote: "鼻流清涕不止，恶风", says: "清涕不止而恶风", neg: [], when: [], except: [], act: [], book: "伤寒论", sec: "辨太阳病", spk: "本文", workId: "fixture", line: 1, role: "一般", origin: "curated" };
const lineageEntry = { id: "L:classical-formula:test", lineage: "classical-formula", aspect: "方证", kind: "insight", title: "原著条目", formulas: [{ name: "桂枝汤", book: "伤寒论", catalogId: "fixture" }], diseases: ["感冒"], herbs: [], patterns: [], methods: [], signs: criteria, tier: "case", support: 1, cases: 0, positions: [position] };
const LINEAGE_STATE = { id: "lineage-test", patient: { sex: "女", age: 45 }, chiefComplaint: "清鼻涕流不停2天", tcmLineagePreference: "classical-formula", symptoms: { presentHistory: "清鼻涕流不停，恶风。" }, conversation: [], questionRounds: 0, maxQuestionRounds: 1, phase: "diagnose", completeness: { level: "B" } };
const lineageChat = (body) => {
  const system = body.messages[0].content;
  if (system.includes("【方证索引】")) return '{"picks":[1]}';
  if (system.includes("症状对应核对器")) return { verdicts: JSON.parse(body.messages[1].content).pairs.map((pair) => ({ id: pair.id, match: "same" })) };
  const input = JSON.parse(body.messages[1].content);
  return { entries: [{ n: input.条目[0].n, rel: "direct", main: true, matched: [{ sign: "鼻流清涕不止", quote: "清鼻涕流不停" }, { sign: "恶风", quote: "恶风" }], conflicts: [] }] };
};

await check("B9 流派条目核对：影子关着不发；开着且 5 秒才回时挑选结果逐字相同、不等；题干带肯否口径", async () => {
  const temporary = mkdtempSync(path.join(origin, "scripts/.r1115-dm-"));
  try {
    mkdirSync(path.join(temporary, "src/data/lineage-entries"), { recursive: true });
    writeFileSync(path.join(temporary, "src/data/lineage-entries/classical-formula.json"), JSON.stringify({ schemaVersion: "tcm-lineage-entries-v1", lineage: "classical-formula", version: "1111111111111111", works: [], entries: [lineageEntry] }));
    process.chdir(temporary);
    chatReply = lineageChat;
    const run = () => picker.pickLineageEntriesForCase(LINEAGE_STATE, { formulaNames: ["桂枝汤"], textbookDiseases: [] });
    const off = await withShadow("off", run);
    assert.equal(off.length > 0, true, "夹具应挑出条目");
    assert.ok(chatted.some((body) => body.messages[0].content.includes("症状对应核对器")), "夹具应走到同一表现核对");
    assert.equal(decided.length, 0);
    decisionDelay = 5_000;
    decisionReply = () => ({ same: 0.1, close: 0.1, different: 0.8 });
    const startedAt = Date.now();
    const on = await withShadow("on", run);
    assert.ok(Date.now() - startedAt < 2_000);
    assert.equal(JSON.stringify(on), JSON.stringify(off));
    await waitFor(() => logLines("decision_shadow").length >= 1);
    const [line] = logLines("decision_shadow");
    assert.equal(line.task, "shadow_lineage_evidence");
    assert.deepEqual([line.current, line.top, line.agree], ["same", "different", false]);
    assert.match(shadowRequests()[0].body.questions.q.instructions, /肯否要一致/u);
  } finally {
    process.chdir(origin);
    rmSync(temporary, { recursive: true, force: true });
  }
});

await check("B10 影子通道：最多 4 个在途、排满丢弃，前台照常、不排在影子后面", async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { if (JSON.parse(init.body).state?.影子) await gate; return realFetch(url, init); };
  try {
    const outcomes = Array.from({ length: 60 }, (_, index) => decision.decideInShadow("shadow_x", "diagnose", { 影子: index + 1 }, QUESTION));
    await wait(50);
    assert.equal(decided.length, 0, "影子都在门后");
    const dropped = await within(Promise.all(outcomes.slice(52)));
    assert.ok(dropped.every((outcome) => outcome.reason === "queue_full"), JSON.stringify(dropped.map((outcome) => outcome.reason)));
    decisionReply = () => ({ a: 1, b: 0 });
    const startedAt = Date.now();
    assert.equal((await within(ask("foreground"))).a, 1);
    assert.ok(Date.now() - startedAt < 500, "前台被影子堵住");
    release();
    const rest = await within(Promise.all(outcomes.slice(0, 52)), 8_000);
    assert.ok(rest.every((outcome) => outcome.answer), "放行后排队的影子应答完");
  } finally { release(); globalThis.fetch = realFetch; }
});

await check("B11 前台在途过半时影子让路，前台结束后再发", async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { if (JSON.parse(init.body).state?.前台) await gate; return realFetch(url, init); };
  try {
    decisionReply = () => ({ a: 1, b: 0 });
    const foreground = Array.from({ length: 12 }, (_, index) => ask("busy", { 前台: index + 1 }));
    await wait(30);
    const behind = decision.decideInShadow("shadow_y", "diagnose", { 影子: 1 }, QUESTION);
    await wait(100);
    assert.equal(decided.length, 0, "前台在途过半时不发影子");
    release();
    await Promise.all(foreground);
    assert.ok((await behind).answer, "前台结束后影子发出");
  } finally { release(); globalThis.fetch = realFetch; }
});

// ── C 统计脚本 ────────────────────────────────────────────────────────────
await check("C1 统计脚本：一致率、分歧方向、判不了、重复、未答与调用统计只输出计数", () => {
  const line = (value, prefix = "") => `${prefix}[tcm-cdss:telemetry] decision_shadow ${JSON.stringify(value)}`;
  const herb = (current, top, item, applies) => ({ task: "shadow_herb_caution", template: "aaaaaaaaaaaa", current, top, item,
    probabilities: { applies, not_applies: 1 - applies, unsure: 0 }, agree: top === current, ms: 100 });
  const input = [
    line(herb("applies", "applies", "000000000001", 0.95), "2026-12-23T00:00:00.000Z "),
    line(herb("applies", "not_applies", "000000000002", 0.2)),
    line(herb("not_applies", "applies", "000000000003", 0.6)),
    line(herb("applies", "unsure", "000000000004", 0.3)),
    line(herb("applies", "applies", "000000000001", 0.95)),
    line({ task: "shadow_herb_caution", template: "aaaaaaaaaaaa", current: "applies", reason: "timeout", item: "000000000005", ms: 3000 }),
    `[tcm-cdss:telemetry] decision_model ${JSON.stringify({ task: "visit_lead_tcm", template: "b", ms: 150, cached: false, probabilities: { explains: 1 } })}`,
    `[tcm-cdss:telemetry] decision_model ${JSON.stringify({ task: "visit_lead_tcm", template: "b", ms: 9, cached: true, probabilities: { explains: 1 } })}`,
    `[tcm-cdss:telemetry] decision_model ${JSON.stringify({ task: "visit_lead_tcm", template: "b", ms: 3000, cached: false, reason: "timeout" })}`,
    "无关日志 含有 秘密内容",
  ].join("\n");
  const run = spawnSync("node", ["scripts/audit/decision-shadow-agreement.mjs", "--json"], { input, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const [group] = JSON.parse(run.stdout).shadow;
  assert.deepEqual([group.total, group.duplicates, group.answered, group.agree, group.unsure, group.unanswered], [5, 1, 4, 1, 1, { timeout: 1 }]);
  assert.deepEqual(group.divergence, [
    { current: "applies", answered: 3, shadow: { applies: 1, not_applies: 1, unsure: 1 } },
    { current: "not_applies", answered: 1, shadow: { applies: 1 } },
  ]);
  const [at9] = group.appliesAtThreshold.filter((row) => row.threshold === 0.9);
  assert.deepEqual(at9.byCurrent, { applies: "1/3", not_applies: "0/1" });
  assert.deepEqual(JSON.parse(run.stdout).calls, [{ task: "visit_lead_tcm", calls: 3, cached: 1, failed: { timeout: 1 }, p50ms: 150, p90ms: 150 }]);
  assert.ok(!run.stdout.includes("秘密内容"));
  const text = spawnSync("node", ["scripts/audit/decision-shadow-agreement.mjs"], { input, encoding: "utf8" });
  assert.match(text.stdout, /一致 1\/4（25\.0%）/u);
});

// ── D 开方路由整段 ────────────────────────────────────────────────────────
await check("D1 开方路由：影子题 5 秒才返回时，阶段耗时不变、交付逐字相同；关着时一次影子请求都不发", async () => {
  const { createRig, productionShapedEnv, stable } = await import("./lib/r1115-m04-route.mjs");
  const stubbed = globalThis.fetch;
  const env = { ...process.env };
  try {
    productionShapedEnv();
    const rig = await createRig();
    const reply = (task, user) => {
      if (task !== "caution") return undefined;
      const rows = JSON.parse(user).rows;
      return { applies: rows.length ? [{ id: rows[0].id, quote: "大便溏薄", mention: "大便溏薄" }] : [] };
    };
    // 关掉首轮写药味时的提前核对：让使用注意核对落在开方返回前的关键路径上，现行流程要是等影子就量得出来。
    const options = { reply, assess: false, delays: { shadow_caution: 5_000 } };
    process.env.CDSS_M04_ROW_WARMUP = "false";
    await rig.run(rig.wireCase, { reply, assess: false }); // 冷启动不算
    const off = await rig.run(rig.wireCase, { ...options, env: { CDSS_DECISION_SHADOW: "off" } });
    assert.ok(off.byTask.caution?.length, "夹具应走到使用注意核对");
    assert.equal(off.byTask.shadow_caution, undefined);
    assert.ok(off.content, "开方应有内容");
    const on = await rig.run(rig.wireCase, { ...options, env: { CDSS_DECISION_SHADOW: "on" } });
    assert.ok(on.byTask.shadow_caution?.length, "影子应发出");
    assert.equal(stable(on.content), stable(off.content), "交付内容");
    assert.ok(on.ms < off.ms + 2_000, `阶段耗时变长：关 ${off.ms}ms，开 ${on.ms}ms`);
    saved.log(`  开方耗时：影子关 ${off.ms}ms，影子开 ${on.ms}ms`);
  } finally {
    globalThis.fetch = stubbed;
    for (const key of Object.keys(process.env)) if (!(key in env)) delete process.env[key];
    Object.assign(process.env, env);
  }
});

console.info = saved.info; console.warn = saved.warn;
saved.log(failures ? `test:r1115-dm：${failures} 组失败` : `test:r1115-dm 通过（${passed} 组）`);
process.exit(failures ? 1 : 0);
