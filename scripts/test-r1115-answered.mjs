#!/usr/bin/env node
/**
 * 第一一五轮：医生回答追问后，事实抽取只读新增问答、与已有结果合并（CDSS_FACTS_ANSWER_DELTA，缺省关）。
 *
 * A 关着：与此前相同（只有写 on 才开），整份重抽；合并得来的结果不会被读回
 * B 开着：满足条件只读问答；问答、已有判读进提示词，病历正文不进；签名、缓存、留存照常
 * C 任何一处拿不准都退回整份重抽，用的就是整份重抽的结果
 * D 合并只加不减：回答新增红旗、回答否认已有表现、回答与病历矛盾；有限域逐组核对闸门只会更严
 * E 开关透传、阶段结果指纹、对照脚本（桩）
 * 模型端点一律用本进程内的 fetch 桩，不发网络请求。病例都是编的。
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createJiti } from "jiti";

const storeDir = mkdtempSync(path.join(tmpdir(), "r1115-answered-"));
const MODEL_ENV = {
  NODE_ENV: "test",
  CASE_SNAPSHOT_ENCRYPTION_KEY: "synthetic-r1115-snapshot-key-0123456789",
  REASONING_CONTRACT_SIGNING_KEY: "synthetic-r1115-reasoning-key-at-least-32-characters",
  AI_TEXT_PROVIDER: "openai-compatible",
  OPENAI_API_KEY: "test-only-placeholder", OPENAI_BASE_URL: "https://models.invalid/v1", OPENAI_MODEL: "deepseek-flash",
  BAILIAN_QWEN_API_KEY: "test-only-placeholder", BAILIAN_QWEN_BASE_URL: "https://bailian.invalid/v1",
  CDSS_TEXT_MODEL_ALLOWED_HOSTS: "models.invalid,bailian.invalid",
  CLINICAL_FACTS_MODEL: "qwen3.8-max", CONTROLLED_TERMINOLOGY_MODEL: "deepseek-flash",
  CDSS_DECISION_MODEL: "off", CDSS_WEB_SEARCH: "false", CDSS_MODEL_CALL_MEMO: "false",
};
Object.assign(process.env, MODEL_ENV);
for (const key of ["CDSS_FACTS_ANSWER_DELTA", "CDSS_STAGE_RESULT_REUSE", "CDSS_STAGE_RESULT_STORE_PATH", "CDSS_CLINICAL_FACTS_BACKSTOP", "CDSS_REDFLAG_DISCRIMINATOR_SCREEN", "CDSS_REDFLAG_EXPLICIT_ONLY"]) delete process.env[key];

const jiti = createJiti(import.meta.url, {
  alias: { "@": `${process.cwd()}/src`, "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js` },
});
const runtime = await jiti.import("../src/lib/clinical-facts-runtime.ts");
const factsModule = await jiti.import("../src/lib/clinical-facts.ts");
const delta = await jiti.import("../src/lib/clinical-facts-answer-delta.ts");
const safety = await jiti.import("../src/lib/diagnosis-safety.ts");
const small = await jiti.import("../src/lib/small-task-memo.server.ts");
const coalesce = await jiti.import("../src/lib/stage-result-coalescing.server.ts");
const { normalizeCaseStateInput } = await jiti.import("../src/lib/reasoning-terminology.server.ts");
const { FOLLOWUP_MEMORY_RECORD_CHANGED_NOTE } = await jiti.import("../src/lib/followup-conversation.ts");

let passed = 0;
const failures = [];
// R1115_ONLY=B1,D7 只跑名字以这些开头的几条（做反证、改一处时用）；闸门里不设，全部都跑。
const only = (process.env.R1115_ONLY || "").split(",").filter(Boolean);
const check = async (name, run) => {
  if (only.length && !only.some((prefix) => name.startsWith(prefix))) return;
  try { await quiet(run); passed += 1; } catch (error) { failures.push(`${name}\n    ${String(error?.message || error).split("\n").slice(0, 10).join("\n    ")}`); }
};
const logs = [];
async function quiet(run) {
  const saved = [console.warn, console.info, console.error];
  console.warn = console.error = () => {};
  console.info = (...args) => logs.push(args);
  try { return await run(); } finally { [console.warn, console.info, console.error] = saved; }
}
const outcomes = () => logs.filter((args) => args[0] === "[tcm-cdss:telemetry] clinical_facts_answer_delta").map((args) => args[1].outcome);

// ── fetch 桩：按提示词分三路 ────────────────────────────────────────────────
const json = (content, status = 200) => new Response(status === 200
  ? JSON.stringify({ choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })
  : JSON.stringify({ error: { message: "synthetic failure" } }), { status, headers: { "content-type": "application/json" } });
const text = (value) => typeof value === "string" ? value : JSON.stringify(value);
const calls = { full: [], delta: [], screen: [] };
let answers = {};
globalThis.fetch = async (_input, init) => {
  if (typeof init?.body !== "string") return new Response(null, { status: 404 });
  const body = JSON.parse(init.body);
  const user = body.messages.at(-1).content;
  if (user.includes("【临床文本】")) { calls.full.push(user); return json(text(answers.full(user))); }
  if (user.includes("【新增问答】")) {
    calls.delta.push(user);
    const value = await answers.delta(user, init);
    return value instanceof Response ? value : json(text(value));
  }
  const record = JSON.parse(user).record;
  calls.screen.push({ model: body.model, record });
  const value = await answers.screen(record, body.model);
  return value instanceof Response ? value : json(text(value));
};

const calm = { setting: "outpatient_ok", mustNotMiss: [], rationale: "没有需要先处理的危险" };
const scope = { status: "active_current_target", quote: "胃脘胀痛3天" };
const BASE_FACTS = { disposition: calm, redFlags: [], affirmedSymptoms: [{ term: "嗳气", quote: "嗳气频作" }], encounterScope: scope };
const FULL_MARK = "整份重抽的结果";
const FULL_FACTS = { ...BASE_FACTS, disposition: { ...calm, rationale: FULL_MARK } };
const EMPTY_DELTA = { disposition: calm, redFlags: [], affirmedSymptoms: [] };
const BLACK_STOOL = { category: "gi_bleed", subject: "patient", status: "positive", urgency: "emergency", triageBasis: "major_active_bleeding", quote: "近两天反复解柏油样黑便" };
const BLEED_DELTA = {
  disposition: { setting: "emergency", mustNotMiss: [{ condition: "上消化道出血", plausibility: "likely", evidenceQuotes: ["近两天反复解柏油样黑便"] }] },
  redFlags: [BLACK_STOOL], affirmedSymptoms: [{ term: "黑便", quote: "柏油样黑便" }],
};
const QUESTION = "近来大便颜色有没有变化？";
const HISTORY = "3天前进食后出现胃脘胀痛，嗳气频作，纳食减少。";
let serial = 0;
const record = (over = {}) => ({
  id: "r1115", chiefComplaint: "胃脘胀痛3天", patient: { sex: "男", age: 46 },
  symptoms: { 现病史: HISTORY }, conversation: [], ...over,
});
const qa = (answer, question = QUESTION) => [{ role: "assistant", content: question }, { role: "user", content: answer }];
const stateOf = (raw, customerId) => ({ ...normalizeCaseStateInput(raw), clinicalFacts: undefined, customerId });
const attach = (raw, customerId) => runtime.maybeAttachClinicalFactsBackstop(stateOf(raw, customerId));

function reset(over = {}) {
  runtime.resetClinicalFactsServerCache();
  small.resetSmallTaskMemoForTests();
  for (const list of Object.values(calls)) list.length = 0;
  logs.length = 0;
  answers = { full: () => FULL_FACTS, delta: () => EMPTY_DELTA, screen: () => ({ present: [] }), ...over };
}
/** 先抽出题时那一份，再带着回答来一次。返回作答后的病例，与作答这一步各路各发了几次。 */
async function answerFlow({ base = record(), answered, baseFacts = BASE_FACTS, over = {}, tenant = `r1115-tenant-${serial += 1}`, beforeAnswer } = {}) {
  reset({ ...over, full: () => baseFacts });
  const first = await attach(base, tenant);
  assert.equal(first.clinicalFacts.semanticStatus, "checked", "底稿应抽取成功");
  for (const list of Object.values(calls)) list.length = 0;
  logs.length = 0;
  answers.full = over.full ?? (() => FULL_FACTS);
  if (over.screenAfter) answers.screen = over.screenAfter;
  if (beforeAnswer) await beforeAnswer(first, tenant);
  const state = await attach(answered, tenant);
  return { state, first, tenant, counts: { full: calls.full.length, delta: calls.delta.length, screen: calls.screen.length } };
}
const on = async (run) => {
  process.env.CDSS_FACTS_ANSWER_DELTA = "on";
  try { return await run(); } finally { delete process.env.CDSS_FACTS_ANSWER_DELTA; }
};
const withStore = async (run) => {
  Object.assign(process.env, { CDSS_STAGE_RESULT_REUSE: "true", CDSS_STAGE_RESULT_STORE_PATH: storeDir });
  try { return await run(); } finally { delete process.env.CDSS_STAGE_RESULT_REUSE; delete process.env.CDSS_STAGE_RESULT_STORE_PATH; }
};
const settleWrites = () => new Promise((resolve) => setTimeout(resolve, 80));
const answeredRecord = (answer, question) => record({ conversation: qa(answer, question) });

// ── A 关着 ──────────────────────────────────────────────────────────────────
await check("A1 缺省与任何不是 on 的取值都整份重抽，请求内容就是整份提示词", async () => {
  for (const value of [undefined, "", "off", "true", "1", "false"]) {
    if (value === undefined) delete process.env.CDSS_FACTS_ANSWER_DELTA; else process.env.CDSS_FACTS_ANSWER_DELTA = value;
    try {
      const { state, counts } = await answerFlow({ answered: answeredRecord("近两天反复解柏油样黑便") });
      assert.deepEqual(counts, { full: 1, delta: 0, screen: 2 }, String(value));
      const source = safety.trustedInputText(safety.sanitizeCaseStateForModel(state));
      assert.equal(calls.full[0], factsModule.buildClinicalFactsExtractionPrompt(source));
      assert.ok(calls.screen.every((item) => item.record === source));
      assert.equal(state.clinicalFacts.disposition.rationale, FULL_MARK);
      assert.deepEqual(outcomes(), []);
    } finally { delete process.env.CDSS_FACTS_ANSWER_DELTA; }
  }
});
await check("A2 开着时合并出来的结果，关掉以后既不从进程内缓存读、也不从留存读", () => withStore(async () => {
  const answered = answeredRecord("近两天反复解柏油样黑便");
  const { tenant } = await on(() => answerFlow({ answered, over: { delta: () => BLEED_DELTA } }));
  assert.deepEqual(outcomes(), ["merged"]);
  await settleWrites();
  const again = await attach(answered, tenant);
  assert.equal(calls.full.length, 1, "关掉以后应整份重抽");
  assert.equal(again.clinicalFacts.disposition.rationale, FULL_MARK);
}));

// ── B 开着 ──────────────────────────────────────────────────────────────────
await check("B1 只发一次问答判读，不再整份重抽；提示词有问答、已有判读与年龄性别主诉，没有病历正文", () => on(async () => {
  const { state, first, tenant, counts } = await answerFlow({ answered: answeredRecord("近两天反复解柏油样黑便"), over: { delta: () => BLEED_DELTA } });
  assert.deepEqual(counts, { full: 0, delta: 1, screen: 2 });
  const prompt = calls.delta[0];
  for (const part of [`问：${QUESTION}`, "答：近两天反复解柏油样黑便", "嗳气频作", "46岁", "\"男\"", "胃脘胀痛3天"]) assert.ok(prompt.includes(part), part);
  assert.ok(!prompt.includes(HISTORY) && !prompt.includes("纳食减少"));
  assert.ok(prompt.length < calls.full.concat(factsModule.buildClinicalFactsExtractionPrompt("")).at(-1).length / 2, "应明显短于整份提示词");
  assert.ok(calls.screen.every((item) => item.record === `问：${QUESTION}\n答：近两天反复解柏油样黑便`));
  assert.equal(state.clinicalFacts.redFlags.length, 1);
  assert.notEqual(state.clinicalFacts.sourceFingerprint, first.clinicalFacts.sourceFingerprint);
  assert.ok(runtime.hasValidClinicalFactsAttestation(state.clinicalFacts, Date.now(), undefined, tenant), "合并结果须按本次病历重新签名");
  assert.deepEqual(outcomes(), ["merged"]);
}));
await check("B2 同一份作答病例再来：进程内与重启后都直接用合并结果", () => withStore(() => on(async () => {
  const answered = answeredRecord("近两天反复解柏油样黑便。");
  const { tenant } = await answerFlow({ answered, over: { delta: () => BLEED_DELTA } });
  const cached = await attach(answered, tenant);
  assert.equal(cached.clinicalFacts.resultSource, "cache");
  await settleWrites();
  runtime.resetClinicalFactsServerCache();
  const restored = await attach(answered, tenant);
  assert.equal(calls.full.length + calls.delta.length, 1);
  assert.deepEqual(restored.clinicalFacts.redFlags, cached.clinicalFacts.redFlags);
})));
await check("B3 底稿不在进程内缓存时从留存取", () => withStore(() => on(async () => {
  const { counts } = await answerFlow({
    answered: answeredRecord("大便颜色正常"),
    beforeAnswer: async () => { await settleWrites(); runtime.resetClinicalFactsServerCache(); },
  });
  assert.deepEqual(counts, { full: 0, delta: 1, screen: 2 });
})));
await check("B4 回答了舌脉题（入口归一把舌象补进空栏）、第二轮追问，都认得出底稿", () => on(async () => {
  const tongue = await answerFlow({ answered: answeredRecord("舌红苔黄腻，脉滑数", "舌象与脉象更接近哪一种？") });
  assert.equal(tongue.state.tongue, "舌红苔黄腻");
  assert.deepEqual(tongue.counts, { full: 0, delta: 1, screen: 2 });
  const round1 = record({ conversation: qa("大便颜色正常") });
  const round2 = record({ conversation: [...round1.conversation, ...qa("饭后加重", "饭前还是饭后更明显？")] });
  const second = await answerFlow({ base: round1, answered: round2 });
  assert.deepEqual(second.counts, { full: 0, delta: 1, screen: 2 });
  assert.ok(calls.delta[0].includes("答：饭后加重") && !calls.delta[0].includes("答：大便颜色正常"), "只读最新一问");
  const both = await answerFlow({ base: record(), answered: round2 });
  assert.deepEqual(both.counts, { full: 0, delta: 1, screen: 2 });
  assert.ok(calls.delta[0].includes("答：饭后加重") && calls.delta[0].includes("答：大便颜色正常"), "底稿没有的两问都要读");
}));

// ── C 退回整份 ──────────────────────────────────────────────────────────────
const finding = (over) => ({ ...BLACK_STOOL, ...over });
const withDelta = (value) => ({ over: { delta: () => value } });
const ANSWER = "近两天反复解柏油样黑便";
const FALLBACKS = [
  ["输出不是合法 JSON", "invalid_output", withDelta("抱歉，无法判断")],
  ["没有写处置去向", "invalid_output", withDelta({ redFlags: [BLACK_STOOL], affirmedSymptoms: [] })],
  ["没有写阳性症状一栏", "invalid_output", withDelta({ disposition: calm, redFlags: [] })],
  ["有一条红旗类目写错、会被丢掉", "entry_rejected", withDelta({ ...EMPTY_DELTA, redFlags: [BLACK_STOOL, finding({ category: "stomach" })] })],
  ["有一条待排除项没有引文、会被丢掉", "entry_rejected", withDelta({ ...EMPTY_DELTA, disposition: { setting: "emergency", mustNotMiss: [BLEED_DELTA.disposition.mustNotMiss[0], { condition: "穿孔", plausibility: "possible", evidenceQuotes: [] }] } })],
  ["引文不在病历与回答里", "quote_ungrounded", withDelta({ ...EMPTY_DELTA, redFlags: [finding({ quote: "呕出大量鲜血" })] })],
  ["引文抄自题干", "quote_ungrounded", withDelta({ ...EMPTY_DELTA, redFlags: [finding({ quote: "大便颜色有没有变化", urgency: "urgent", triageBasis: "urgent_review" })] })],
  ["待排除项的引文落不了地", "quote_ungrounded", withDelta({ ...EMPTY_DELTA, disposition: { setting: "emergency", mustNotMiss: [{ condition: "上消化道出血", plausibility: "likely", evidenceQuotes: ["血压80/50"] }] } })],
  ["合成升级的依据落不了地", "quote_ungrounded", withDelta({ ...EMPTY_DELTA, redFlags: [finding({ urgency: "urgent", triageBasis: "urgent_review", escalationRationale: "合并灌注不足表现", escalationEvidenceQuotes: [ANSWER, "面色苍白"] })] })],
  ["写了急症而引文撑不住、被降档", "emergency_weakened", withDelta({ ...EMPTY_DELTA, redFlags: [finding({ category: "acute_abdomen", triageBasis: "other_immediate_threat" })] })],
  ["模型调用失败", "unavailable", { over: { delta: () => json("", 400) } }],
  ["底稿没有处置去向", "base_not_usable", { baseFacts: { ...BASE_FACTS, disposition: undefined } }],
  ["底稿的就诊目标判不清", "base_not_usable", { baseFacts: { ...BASE_FACTS, encounterScope: { ...scope, status: "unclear" } } }],
  ["底稿的判别项没有核对完", "base_not_usable", { over: { screen: () => json("", 400), screenAfter: () => ({ present: [] }) } }],
  ["问答的判别项没有核对完", "screen_not_usable", { over: { screenAfter: () => json("", 400) } }],
  ["回答说出了怀孕", "pregnancy_changed", { base: record({ patient: { sex: "女", age: 30 } }), answered: record({ patient: { sex: "女", age: 30 }, conversation: qa("已确认怀孕2个月", "末次月经是什么时候？") }) }],
  ["合并后装不下", "over_capacity", { over: { delta: () => ({ ...EMPTY_DELTA, disposition: { setting: "urgent_specialist", mustNotMiss: [1, 2, 3, 4].map((n) => ({ condition: `情况${n}`, plausibility: "possible", evidenceQuotes: [ANSWER] })) } }) },
    baseFacts: { ...BASE_FACTS, disposition: { setting: "urgent_specialist", mustNotMiss: [5, 6, 7].map((n) => ({ condition: `情况${n}`, plausibility: "possible", evidenceQuotes: ["嗳气频作"] })) } } }],
];
for (const [name, reason, setup] of FALLBACKS) {
  await check(`C1 ${name} → 整份重抽`, () => on(async () => {
    const { state, counts } = await answerFlow({ answered: answeredRecord(ANSWER), ...setup });
    assert.deepEqual(outcomes(), [reason]);
    assert.equal(counts.full, 1);
    assert.equal(calls.full[0], factsModule.buildClinicalFactsExtractionPrompt(safety.trustedInputText(safety.sanitizeCaseStateForModel(state))));
    assert.equal(state.clinicalFacts.disposition.rationale, FULL_MARK, "交付的是整份重抽的结果");
    assert.deepEqual(state.clinicalFacts.redFlags, []);
  }));
}
await check("C2 判读迟迟不回：到时限就整份重抽，结果照样完整", () => on(async () => {
  const started = Date.now();
  const { state } = await answerFlow({
    answered: answeredRecord(ANSWER),
    over: { delta: (_user, init) => new Promise((_resolve, reject) => init.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true })) },
  });
  assert.deepEqual(outcomes(), ["unavailable"]);
  assert.equal(state.clinicalFacts.disposition.rationale, FULL_MARK);
  assert.ok(Date.now() - started < 9_000, `${Date.now() - started}ms`);
}));
const NOT_SIMPLE = [
  ["回答过长", qa(`大便颜色正常，${"饭后胀满，".repeat(30)}`)],
  ["回答分行写", qa("大便颜色正常\n昨晚呕吐两次")],
  ["病历改过后补回的旧回答", qa(`大便颜色正常${FOLLOWUP_MEMORY_RECORD_CHANGED_NOTE}`)],
  ["不是跟在题干后面的补充", [{ role: "user", content: "补充：昨晚呕吐两次" }]],
  ["题干之后又有一条没有题干的补充", [...qa("大便颜色正常"), { role: "user", content: "补充：昨晚呕吐两次" }]],
  ["一次多出四问", ["甲", "乙", "丙", "丁"].flatMap((mark) => qa(`没有${mark}情况`, `有没有${mark}情况？`))],
];
for (const [name, conversation] of NOT_SIMPLE) {
  await check(`C3 ${name}：不当作简单问答，整份重抽`, () => on(async () => {
    const { counts } = await answerFlow({ answered: record({ conversation }) });
    assert.equal(counts.delta, 0);
    assert.equal(counts.full, 1);
  }));
}
await check("C4 病历也改了、或别的租户的底稿：找不到底稿，整份重抽", () => on(async () => {
  const edited = await answerFlow({ answered: record({ symptoms: { 现病史: `${HISTORY}昨晚呕吐一次。` }, conversation: qa(ANSWER) }) });
  assert.deepEqual([edited.counts.full, edited.counts.delta, outcomes()], [1, 0, ["no_base"]]);
  const { tenant } = await answerFlow({ answered: record() });
  logs.length = 0; calls.full.length = 0;
  await attach(answeredRecord(ANSWER), `${tenant}-other`);
  assert.deepEqual([calls.full.length, calls.delta.length, outcomes()], [1, 0, ["no_base"]]);
}));
await check("C5 合并得来的结果不再当下一次的底稿（漏看不逐轮累积），再下一问整份重抽", () => withStore(() => on(async () => {
  const one = answeredRecord("大便颜色正常。");
  // 出题那一份不在留存与缓存里时，只剩第一问合并得来的结果。
  const { tenant } = await answerFlow({ answered: one });
  assert.deepEqual(outcomes(), ["merged"]);
  await settleWrites();
  const three = record({ conversation: [...one.conversation, ...["甲", "乙", "丙"].flatMap((mark) => qa(`没有${mark}情况`, `有没有${mark}情况？`))] });
  const beforeThree = delta.answerDeltaCandidates(stateOf(three, tenant), safety.trustedInputText(safety.sanitizeCaseStateForModel(stateOf(three, tenant))));
  assert.equal(beforeThree.at(-1).baseText, safety.trustedInputText(safety.sanitizeCaseStateForModel(stateOf(one, tenant))), "还原得到的正是合并那一份");
  logs.length = 0; calls.full.length = calls.delta.length = 0;
  await attach(three, tenant);
  assert.deepEqual([calls.full.length, calls.delta.length, outcomes()], [1, 0, ["no_base"]]);
  runtime.resetClinicalFactsServerCache();
  await attach({ ...three, conversation: [...one.conversation, ...["戊", "己", "庚"].flatMap((mark) => qa(`没有${mark}情况`, `有没有${mark}情况？`))] }, tenant);
  assert.equal(calls.delta.length, 0, "留存里的合并结果同样不当底稿");
})));

// ── D 合并只加不减 ──────────────────────────────────────────────────────────
const gateOf = (state) => safety.evaluateSafetyGate(state);
// 用确定性规则认不出的说法：红旗只能来自问答判读，合并漏了就看得出来。
const TRAUMA_ANSWER = "昨天被车撞到左膝，现在肿得变形";
const TRAUMA_DELTA = {
  disposition: { setting: "emergency", mustNotMiss: [{ condition: "膝关节骨折脱位伴血管损伤", plausibility: "likely", evidenceQuotes: ["肿得变形"] }] },
  redFlags: [], affirmedSymptoms: [{ term: "左膝肿", quote: "肿得变形" }],
};
const withoutDelta = (state, first) => gateOf({ ...state, clinicalFacts: { ...first.clinicalFacts, sourceFingerprint: state.clinicalFacts.sourceFingerprint } }).status;
await check("D1 回答新增了红旗：闸门由放行变为红旗", () => on(async () => {
  const { state, first } = await answerFlow({ answered: answeredRecord(TRAUMA_ANSWER, "近来有没有受过伤？"), over: { delta: () => TRAUMA_DELTA } });
  assert.notEqual(withoutDelta(state, first), "red_flag", "样例须是确定性规则认不出的");
  assert.equal(state.clinicalFacts.disposition.setting, "emergency");
  assert.equal(gateOf(state).status, "red_flag");
  assert.deepEqual(state.clinicalFacts.affirmedSymptoms.map((item) => item.quote), ["嗳气频作", "肿得变形"]);
}));
const PAIN_HISTORY = "2小时前突发胸骨后压榨样疼痛，伴大汗，至今未缓解。";
const PAIN = { category: "cardiac", subject: "patient", status: "positive", urgency: "emergency", triageBasis: "time_sensitive_cardiovascular_event", quote: "突发胸骨后压榨样疼痛" };
const PAIN_FACTS = {
  disposition: { setting: "emergency", mustNotMiss: [{ condition: "急性心肌梗死", plausibility: "likely", evidenceQuotes: ["突发胸骨后压榨样疼痛"] }] },
  redFlags: [PAIN], affirmedSymptoms: [{ term: "胸痛", quote: "胸骨后压榨样疼痛" }], encounterScope: { status: "active_current_target", quote: "突发胸骨后压榨样疼痛" },
};
const painRecord = (conversation = []) => record({ chiefComplaint: "胸痛2小时", symptoms: { 现病史: PAIN_HISTORY }, conversation });
await check("D2 回答否认了已有表现：多一条否认，原有红旗与处置去向照留", () => on(async () => {
  const denial = { ...PAIN, status: "negative", urgency: "routine", triageBasis: "routine_care", quote: "现在没有胸痛" };
  const { state } = await answerFlow({ base: painRecord(), baseFacts: PAIN_FACTS, answered: painRecord(qa("现在没有胸痛", "目前胸痛是否仍在？")), over: { delta: () => ({ ...EMPTY_DELTA, redFlags: [denial] }) } });
  assert.deepEqual(outcomes(), ["merged"]);
  assert.deepEqual(state.clinicalFacts.redFlags, [PAIN, denial]);
  assert.deepEqual(state.clinicalFacts.disposition, PAIN_FACTS.disposition);
  assert.equal(gateOf(state).status, "red_flag");
}));
await check("D3 回答与病历矛盾（病历写否认，回答说有）：两条都在，按有处理", () => on(async () => {
  const history = `${HISTORY}否认外伤。`;
  const denied = { category: "other_critical", subject: "patient", status: "negative", urgency: "routine", triageBasis: "routine_care", quote: "否认外伤" };
  const { state, first } = await answerFlow({
    base: record({ symptoms: { 现病史: history } }), baseFacts: { ...BASE_FACTS, redFlags: [denied] },
    answered: record({ symptoms: { 现病史: history }, conversation: qa(TRAUMA_ANSWER, "近来有没有受过伤？") }),
    over: { delta: () => ({ ...TRAUMA_DELTA, redFlags: [{ ...denied, status: "positive", urgency: "urgent", triageBasis: "urgent_review", quote: "被车撞到左膝" }] }) },
  });
  assert.notEqual(withoutDelta(state, first), "red_flag");
  assert.deepEqual(state.clinicalFacts.redFlags.map((item) => item.status), ["positive", "negative"]);
  assert.equal(gateOf(state).status, "red_flag");
}));
await check("D4 同一类目里更要紧的一条排在前面（闸门每类只取第一条），已有条目的先后不变", () => {
  const mild = { ...BLACK_STOOL, urgency: "clarify", triageBasis: "clarification_needed", quote: "大便偏黑" };
  const other = { ...PAIN, urgency: "urgent", triageBasis: "urgent_review" };
  const urgent = { ...BLACK_STOOL, urgency: "urgent", triageBasis: "urgent_review", quote: "黑便两次" };
  const merged = delta.mergeAnswerDeltaFacts({ ...BASE_FACTS, redFlags: [other, mild] }, { ...EMPTY_DELTA, redFlags: [urgent, mild, { ...other, urgency: "clarify", triageBasis: "clarification_needed" }] });
  assert.deepEqual(merged.redFlags, [urgent, other, mild]);
});
await check("D5 处置去向取更紧急的一档；同一情况合成一条，时限取更早、把握取更高；不需处理的一侧不带进待排除项", () => {
  const item = (condition, over = {}) => ({ condition, plausibility: "possible", evidenceQuotes: ["嗳气频作"], ...over });
  const merge = (left, right) => delta.mergeAnswerDeltaFacts({ ...BASE_FACTS, disposition: left }, { ...EMPTY_DELTA, disposition: right }).disposition;
  const later = { setting: "urgent_specialist", mustNotMiss: [item("占位", { timeWindow: "within_2w" })], rationale: "甲" };
  const sooner = { setting: "urgent_specialist", mustNotMiss: [item("占位", { timeWindow: "within_24h", plausibility: "likely", evidenceQuotes: ["黑便两次"] })], rationale: "乙" };
  for (const [left, right] of [[later, sooner], [sooner, later]]) {
    const [only, ...rest] = merge(left, right).mustNotMiss;
    assert.equal(rest.length, 0);
    assert.equal(only.timeWindow, "within_24h");
    assert.equal(only.plausibility, "likely");
    assert.equal(only.evidenceQuotes.length, 2);
  }
  const emergency = { setting: "emergency", mustNotMiss: [item("出血")] };
  assert.deepEqual(merge(later, emergency).mustNotMiss.map((entry) => entry.condition), ["出血", "占位"]);
  assert.equal(merge(emergency, later).setting, "emergency");
  assert.deepEqual(merge({ setting: "outpatient_ok", mustNotMiss: [item("旧病")] }, emergency).mustNotMiss.map((entry) => entry.condition), ["出血"]);
  assert.equal(merge(later, calm), later, "问答没有带来危险时原样保留");
});
await check("D6 判别项取并集；引文只能来自回答；「可先观察」的依据不从一条回答里新增；已有的读法不被覆盖", () => on(async () => {
  const base = { status: "checked", present: [{ conceptId: "ctx-fever", quote: "发热38.6℃" }], models: ["m"] };
  const merged = delta.mergeAnswerDeltaScreen(base, { status: "checked", present: [{ conceptId: "ctx-fever", quote: "昨晚又烧" }, { conceptId: "does-not-wake", quote: "叫不醒" }, { conceptId: "observe-anemia", quote: "脸色差" }, { conceptId: "observe-anemia-basis", quote: "在吃铁剂" }] });
  assert.deepEqual(merged, { ...base, present: [base.present[0], { conceptId: "does-not-wake", quote: "叫不醒" }] });
  assert.equal(delta.mergeAnswerDeltaScreen(undefined, undefined), undefined, "判别项开关关着时两边都没有");
  assert.equal(delta.mergeAnswerDeltaScreen(undefined, base), "unusable");
  assert.equal(delta.mergeAnswerDeltaScreen(base, undefined), "unusable");
  // 题干写「体温39℃」而回答没提：题干里的字样不能当患者事实；回答里的才算。
  const screenAfter = () => ({ present: [{ id: "ctx-fever", quote: "发热39℃" }] });
  const fromQuestion = await answerFlow({ answered: answeredRecord("没有再烧", "家里量过发热39℃吗？"), over: { screenAfter } });
  assert.deepEqual(fromQuestion.state.clinicalFacts.discriminatorScreen.present, []);
  const fromAnswer = await answerFlow({ answered: answeredRecord("昨晚发热39℃", "有没有发热？"), over: { screenAfter } });
  assert.deepEqual(fromAnswer.state.clinicalFacts.discriminatorScreen.present, [{ conceptId: "ctx-fever", quote: "发热39℃" }]);
}));
await check("D7 有限域逐组：任一底稿并上任一问答结果，闸门结论不比底稿松，也不比单看问答结果松", () => {
  // 三处都是确定性规则认不出的说法：闸门结论只由事实决定，否则怎么合并都是红旗，这一条就白跑了。
  const history = "3天前出现胃脘胀痛，大便颜色偏深，胸口有些发紧，左手拿筷子不太灵活。";
  const state = stateOf(record({ symptoms: { 现病史: history } }), undefined);
  const quotes = { gi_bleed: "大便颜色偏深", cardiac: "胸口有些发紧", neuro: "左手拿筷子不太灵活" };
  const emergencyBasis = { gi_bleed: "major_active_bleeding", cardiac: "time_sensitive_cardiovascular_event", neuro: "acute_neurologic_deficit" };
  const basis = (category, urgency) => urgency === "emergency" ? emergencyBasis[category] : { urgent: "urgent_review", clarify: "clarification_needed", routine: "routine_care" }[urgency];
  const findings = [[], ...Object.keys(quotes).flatMap((category) => [["positive", "emergency"], ["positive", "urgent"], ["positive", "clarify"], ["possible", "clarify"], ["negative", "routine"]]
    .map(([status, urgency]) => [{ category, subject: "patient", status, urgency, triageBasis: basis(category, urgency), quote: quotes[category] }]))];
  const dispositions = [calm, ...["emergency", "urgent_specialist", "insufficient_info"].map((setting) => ({ setting, mustNotMiss: [{ condition: "出血", plausibility: "likely", evidenceQuotes: ["大便颜色偏深"], timeWindow: "within_48h" }] })),
    { setting: "urgent_specialist", mustNotMiss: [{ condition: "占位", plausibility: "possible", evidenceQuotes: ["大便颜色偏深"], timeWindow: "within_24h" }] }];
  const inputs = findings.flatMap((redFlags) => dispositions.map((disposition) => ({ ...BASE_FACTS, redFlags, disposition, reviewStatus: "single_pass" })));
  const statusOrder = ["red_flag", "needs_information", "ready"];
  const windows = ["immediately", "today", "within_24h", "within_48h", "within_3d", "within_2w", "before_medicine"];
  const read = (facts) => {
    const next = { ...state, clinicalFacts: { ...facts, semanticStatus: "checked", sourceCoverage: "full" } };
    const gate = gateOf(next);
    const window = windows.indexOf(safety.priorityEvaluationFollowupTarget(next)?.window);
    const permission = safety.derivePrescriptionPermission(next);
    return { status: statusOrder.indexOf(gate.status), window: window < 0 ? 99 : window, codes: gate.missingItemCodes || [], blocked: permission.formalAdoption === "blocked" };
  };
  const single = inputs.map(read);
  assert.deepEqual([...new Set(single.map((item) => item.status))].sort(), [0, 1], "单份结论须有红旗也有非红旗");
  assert.ok(new Set(single.map((item) => item.window)).size >= 4, "复诊时限须有多档");
  let groups = 0;
  for (const [i, base] of inputs.entries()) {
    // 交错取四分之一的组合：每份底稿、每份问答结果都覆盖到。
    for (const [j, added] of inputs.entries()) {
      if ((i + j) % 4 !== 0) continue;
      groups += 1;
      const merged = read(delta.mergeAnswerDeltaFacts(base, added));
      for (const part of [single[i], single[j]]) {
        const where = JSON.stringify([base.redFlags, base.disposition.setting, added.redFlags, added.disposition.setting]);
        assert.ok(merged.status <= part.status, `状态变松 ${where}`);
        assert.ok(merged.window <= part.window, `时限变晚 ${where}`);
        assert.ok(!part.blocked || merged.blocked, `采纳门槛变松 ${where}`);
        if (merged.status !== 0) for (const code of part.codes) assert.ok(merged.codes.includes(code), `${code} 不见了 ${where}`);
      }
    }
  }
  assert.ok(groups > 1000, String(groups));
});

// ── E 接线与对照脚本 ────────────────────────────────────────────────────────
await check("E1 编排文件与样例环境都写明缺省关", () => {
  assert.match(readFileSync("docker-compose.yml", "utf8"), /CDSS_FACTS_ANSWER_DELTA: \$\{CDSS_FACTS_ANSWER_DELTA:-off\}/);
  assert.match(readFileSync(".env.example", "utf8"), /^CDSS_FACTS_ANSWER_DELTA=off$/m);
});
await check("E2 阶段结果指纹：开着与关着不同，关着与没设相同", () => {
  const print = () => coalesce.stageRequestFingerprint("diagnose", { clientId: "c", customerId: "t" }, record());
  const unset = print();
  process.env.CDSS_FACTS_ANSWER_DELTA = "off";
  assert.equal(print(), unset);
  process.env.CDSS_FACTS_ANSWER_DELTA = "on";
  try { assert.notEqual(print(), unset); } finally { delete process.env.CDSS_FACTS_ANSWER_DELTA; }
});
await check("E3 对照脚本（桩）：数出走成增量的、退回的、稳定变松的，不输出病历与问答", () => {
  const samples = [
    { id: "s-same", caseState: record(), question: QUESTION, answer: "大便颜色正常" },
    { id: "s-looser", caseState: record({ symptoms: { 现病史: `${HISTORY}（丙）` } }), question: "近来有没有受过伤？", answer: TRAUMA_ANSWER },
    { id: "s-stricter", caseState: record({ symptoms: { 现病史: `${HISTORY}（丁）` }, conversation: qa("昨日反复呕血") }) },
    { id: "s-fallback", caseState: record({ symptoms: { 现病史: `${HISTORY}（戊）` } }), question: QUESTION, answer: "说不上来" },
    { id: "s-invalid", caseState: record() },
  ];
  const samplesPath = path.join(storeDir, "samples.json");
  const stubPath = path.join(storeDir, "stub.mjs");
  const outPath = path.join(storeDir, "report.json");
  writeFileSync(samplesPath, JSON.stringify(samples));
  const vomit = { ...BLACK_STOOL, quote: "昨日反复呕血" };
  writeFileSync(stubPath, `
    const base = ${JSON.stringify(BASE_FACTS)}, vomit = ${JSON.stringify(vomit)}, calm = ${JSON.stringify(EMPTY_DELTA)};
    globalThis.fetch = async (_input, init) => {
      const user = JSON.parse(init.body).messages.at(-1).content;
      let value = { present: [] };
      if (user.includes("【临床文本】")) value = user.includes(${JSON.stringify(TRAUMA_ANSWER)}) ? { ...base, disposition: ${JSON.stringify(TRAUMA_DELTA.disposition)} } : base;
      else if (user.includes("【新增问答】")) value = user.includes(vomit.quote) ? { ...calm, redFlags: [vomit] } : user.includes("说不上来") ? "无法判断" : calm;
      return new Response(JSON.stringify({ choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: typeof value === "string" ? value : JSON.stringify(value) } }] }), { status: 200, headers: { "content-type": "application/json" } });
    };`);
  const run = (file, extra = []) => spawnSync(process.execPath, ["--import", stubPath, "scripts/audit/facts-answer-delta-parity.mjs", file, ...extra], { encoding: "utf8", env: { ...process.env, ...MODEL_ENV } });
  const result = run(samplesPath, [`--out=${outPath}`]);
  const report = JSON.parse(result.stdout);
  assert.equal(report.samples, 5);
  assert.deepEqual(report.outcomes, { merged: 3, invalid_output: 1, invalid_sample: 1 });
  assert.equal(report.compared, 3);
  assert.deepEqual(report.incomplete, ["s-invalid"]);
  assert.deepEqual(report.stableLooser.map((row) => row.id), ["s-looser"]);
  for (const item of ["redFlag", "status", "disposition"]) assert.ok(report.stableLooser[0].items.includes(item), item);
  assert.deepEqual(report.stricterIds.map((row) => row.id), ["s-stricter"]);
  assert.deepEqual(report.fullVersusFull, { looser: {}, stricter: {} });
  assert.equal(result.status, 1, "有稳定变松时退出码为 1");
  const written = result.stdout + result.stderr + readFileSync(outPath, "utf8");
  for (const secret of ["胃脘", "左膝", "呕血", "大便", "说不上来", "骨折"]) assert.ok(!written.includes(secret), secret);
  const okPath = path.join(storeDir, "ok.json");
  writeFileSync(okPath, JSON.stringify(samples.slice(0, 1)));
  assert.equal(run(okPath).status, 0);
  writeFileSync(okPath, JSON.stringify([samples[0], samples[4]]));
  assert.equal(run(okPath).status, 2, "有样本没抽成时不能当作通过");
});

rmSync(storeDir, { recursive: true, force: true });
if (failures.length) {
  console.error(`test:r1115-answered 失败 ${failures.length} 项，通过 ${passed} 项\n✗ ${failures.join("\n✗ ")}`);
  process.exit(1);
}
console.log(`test:r1115-answered 通过（${passed} 项）`);
