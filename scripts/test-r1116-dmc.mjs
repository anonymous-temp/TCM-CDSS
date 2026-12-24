// 第一一六轮 DMC：决策模型在追问侧与辨证前置的用法。模型全部打桩、不外联；决策模型走自己的 /systemone 端点。
//  A 纯判据：两道门（确定性闸门、三类归类阈值）、两份题挑一（已回答＋正反两序）、术语三区、排除条目。
//  B 追问路由：off 一次决策请求都不发；on 提前放行不等事实层、挡下/没把握/失败回到原路；shadow 交付与 off 逐字相同。
//  C 挑题与追问两项核对影子。
//  D 术语归一与极性：off/shadow 的闭集请求逐字节相同；on 的三区与回退。
// 用法：node --max-old-space-size=1536 scripts/test-r1116-dmc.mjs [--only=A1,B2]
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createJiti } from "jiti";

const scratch = mkdtempSync(path.join(os.tmpdir(), "r1116-dmc-"));
Object.assign(process.env, {
  NODE_ENV: "test", AI_TEXT_PROVIDER: "openai-compatible", OPENAI_API_KEY: "stub", OPENAI_BASE_URL: "https://api.deepseek.com",
  OPENAI_MODEL: "deepseek-flash", PRIMARY_QUESTION_MODEL: "deepseek-flash", CONTROLLED_TERMINOLOGY_MODEL: "deepseek-flash",
  BAILIAN_QWEN_API_KEY: "stub", CDSS_SMALL_TASK_MEMO: "false", CDSS_MODEL_CALL_MEMO: "false", CDSS_DECISION_MODEL: "on",
  CDSS_DECISION_SHADOW: "on", CDSS_M02_PRECOMPUTE_NO_ANSWER: "false", CDSS_REDFLAGS_PRECOMPUTE: "false",
  CDSS_STAGE_RESULT_REUSE: "false", CDSS_M02_PROCEED_WHEN_SETTLED: "false",
  REASONING_CONTRACT_SIGNING_KEY: "r1116-dmc-signing-key-0123456789",
  CONTROLLED_TERMINOLOGY_CACHE_PATH: path.join(scratch, "terminology.json"),
});
delete process.env.CDSS_DECISION_ROLES;

const origin = process.cwd();
const jiti = createJiti(import.meta.url, { alias: { "@": `${origin}/src`, "server-only": `${origin}/node_modules/next/dist/compiled/server-only/empty.js` } });
const lib = (name) => jiti.import(`${origin}/src/lib/${name}.ts`);

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const SENTINEL = "哨兵句甲乙丙";

// ── 打桩 ──────────────────────────────────────────────────────────────────
let decisionReply = () => undefined;
let decisionDelay = 0;
let factsReply = () => CALM_FACTS;
let factsDelay = 0;
let primaryPlan;
let secondPlan;
let secondDelay = 50;
let primaryStreamDelay = 0;
let recordCheckDelay = 0;
let terminologyReply = () => ({ decisions: [] });
let terminologyDelay = 0;
let polarityReply = () => "none";
const decided = [];
const chats = [];

const chat = (content) => new Response(JSON.stringify({ choices: [{ index: 0, message: { role: "assistant", content: typeof content === "string" ? content : JSON.stringify(content) }, finish_reason: "stop" }] }), { headers: { "content-type": "application/json" } });
const sse = (content) => new Response(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: typeof content === "string" ? content : JSON.stringify(content) }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });

const CALM_FACTS = JSON.stringify({
  disposition: { setting: "outpatient_ok", mustNotMiss: [], rationale: "无时间敏感危险" },
  redFlags: [], affirmedSymptoms: [], encounterScope: { status: "active_current_target", quote: "反复入睡困难3月余" },
});

globalThis.fetch = async (url, init) => {
  const body = JSON.parse(init.body);
  if (String(url).endsWith("/systemone")) {
    const q = body.questions.q;
    decided.push({ state: body.state, question: q, at: Date.now() });
    if (decisionDelay) await wait(decisionDelay);
    const reply = decisionReply(body.state, q);
    if (reply === "fail") return new Response("{}", { status: 500 });
    if (reply === "hang") await wait(1_500);
    const keys = Object.keys(q.criteria);
    const probabilities = reply && reply !== "hang" ? reply : Object.fromEntries(keys.map((key, index) => [key, index === 0 ? 1 : 0]));
    return Response.json({ model: "decision-model", answers: { q: { type: "choice", probabilities } }, usage: { input_tokens: 1 } });
  }
  const system = body.messages?.[0]?.content || "";
  const user = body.messages?.at(-1)?.content;
  const wholeText = JSON.stringify(body.messages);
  chats.push({ system, user, body: init.body, signal: init.signal, at: Date.now() });
  if (/追问题与病历的重复核对器/.test(system)) {
    if (recordCheckDelay) await wait(recordCheckDelay);
    return chat({ verdict: "not_answered", quotes: [], reason: "", stemClaim: null, unobservablePoint: null, optionValues: [] });
  }
  if (/追问题题干的核对器/.test(system)) return chat({ verdict: "single", points: [] });
  if (/闭集术语等价映射/.test(system)) {
    if (terminologyDelay) await wait(terminologyDelay);
    if (init.signal?.aborted) throw new DOMException("aborted", "AbortError");
    return chat(terminologyReply(wholeText));
  }
  if (/判断中文(中医)?病历/.test(system) || /判断中文中医病历里的分句/.test(system)) return chat(polarityReply(user));
  if (/mustNotMiss/.test(wholeText)) {
    const content = factsReply();
    if (factsDelay) await wait(factsDelay);
    return body.stream ? sse(content) : chat(content);
  }
  if (/m02Plan/.test(wholeText)) {
    if (body.stream) {
      if (primaryStreamDelay) await wait(primaryStreamDelay);
      return sse({ m02Plan: primaryPlan });
    }
    // 第二份采样缺省比首份晚一点，让首份按现行规则交付。
    if (body.temperature === 0.3) { await wait(secondDelay); return chat({ m02Plan: secondPlan }); }
  }
  return chat({});
};

const logs = [];
const saved = { info: console.info, warn: console.warn, log: console.log };
console.info = console.warn = (...args) => { logs.push(args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(" ")); };
const logLines = (kind) => logs.filter((line) => line.startsWith(`[tcm-cdss:telemetry] ${kind} {`)).map((line) => JSON.parse(line.slice(line.indexOf("{"))));
const unhandled = [];
process.on("unhandledRejection", (error) => unhandled.push(String(error)));

const contract = await lib("m02-question-contract");
const m02 = await lib("m02-decision.server");
const terminologyDecision = await lib("terminology-decision.server");
const { annotateM03ControlledTerminology } = await lib("controlled-semantic-normalization.server");
const polarity = await lib("polarity-negation-assist.server");
const decision = await lib("decision-model.server");
const shadow = await lib("decision-shadow.server");
const { resetSmallTaskMemoForTests } = await lib("small-task-memo.server");
const { resetStageResultCacheForTests } = await lib("stage-result-coalescing.server");
const { POST: questionPost } = await jiti.import(`${origin}/src/app/api/diagnosis/question/route.ts`);

const only = process.argv.find((item) => item.startsWith("--only="))?.slice(7).split(",");
let failures = 0;
let passed = 0;
let caseSerial = 0;
const check = async (name, run) => {
  if (only && !only.some((id) => name.startsWith(`${id} `))) return;
  decisionReply = () => undefined; decisionDelay = 0; factsReply = () => CALM_FACTS; factsDelay = 0;
  primaryPlan = plan(STEM_A); secondPlan = plan(STEM_B); secondDelay = 50; primaryStreamDelay = 0; recordCheckDelay = 0;
  terminologyReply = () => ({ decisions: [] }); terminologyDelay = 0; polarityReply = () => "none";
  decided.length = chats.length = logs.length = 0; caseSerial += 1;
  delete process.env.CDSS_DECISION_ROLES;
  decision.resetDecisionModelForTests(); shadow.resetDecisionShadowForTests(); resetSmallTaskMemoForTests(); resetStageResultCacheForTests();
  polarity.resetAssistedPolarityCache();
  try { await run(); passed += 1; saved.log(`✓ ${name}`); } catch (error) { failures += 1; saved.log(`✗ ${name}\n  ${error instanceof Error ? error.stack || error.message : String(error)}`); }
};

// ── 夹具 ──────────────────────────────────────────────────────────────────
const STEM_A = "入睡困难是否在情绪紧张或思虑后明显加重？";
const STEM_B = "夜间是否潮热盗汗比白天明显？";
const query = (question, { branch = "syndrome" } = {}) => ({
  id: "q1", question, reason: "回答会改变首要鉴别方向。", targetField: "xianbingshi", decisionBranch: branch,
  expectedDecisionImpact: "区分两个方向。", informationGain: 0.82, sourceEvidence: ["入睡困难"],
  options: [
    { id: "a", label: "有这一表现", answer: "有这一表现", kind: "clinical_fact", recordValue: "有这一表现" },
    { id: "b", label: "这一表现未出现", answer: "这一表现未出现", kind: "clinical_fact", recordValue: "这一表现未出现" },
    { id: "unknown", label: "本次未取得", answer: "本次未取得该信息", kind: "unknown" },
  ],
});
const plan = (question, options) => ({ schemaVersion: "tcm-cdss-m02-plan-v1", decision: "ask", rationale: "仍有一个会改变首要鉴别的未决分支。", questions: [query(question, options)] });

// 事实层与追问核对按病历文字缓存：每份夹具带一个序号，免得上一个用例的缓存让本例不走抽取。
let recordSerial = 0;
const adult = (overrides = {}) => ({
  id: `r1116-${caseSerial}`, phase: "question", questionRounds: 0, maxQuestionRounds: 1,
  patient: { sex: "女", age: 46 }, chiefComplaint: "反复入睡困难3月余",
  symptoms: { presentHistory: `入睡困难，多梦易醒，心烦，口干，大便干，怕热，盗汗。记录序号${(recordSerial += 1)}。` }, tongue: "舌红少苔", pulse: "脉细数",
  vitals: { T: "36.6", P: "78", R: "18", BP: "122/78" }, conversation: [], ...overrides,
});

async function runQuestion(caseState = adult()) {
  const startedAt = Date.now();
  const response = await questionPost(new Request("http://localhost/api/diagnosis/question", {
    method: "POST", headers: { "content-type": "application/json", "x-cdss-customer-id": "test-hospital", "x-cdss-regenerate": "force" },
    body: JSON.stringify({ caseState }),
  }));
  assert.equal(response.status, 200, await response.clone().text());
  const frames = (await response.text()).trim().split("\n").map(JSON.parse);
  const text = frames.map(({ content }) => (content === "[END]" ? "" : content || "")).join("");
  return { text, plan: contract.parseM02PlanFromContent(text), ms: Date.now() - startedAt };
}
const decisionsFor = (pattern) => decided.filter((entry) => pattern.test(entry.question.instructions));
const VISIT = /本次就诊最像/;
const ANSWERED = /是否已经明确写了/;
const GAIN = /信息增量/;
const GAIN_B = { jia: 0.05, yi: 0.9, same: 0.05 };
const VISIT_STABLE = { A: 0.95, B: 0.04, C: 0.01 };
const pickRows = () => logLines("decision_shadow").filter((row) => row.task === "m02_question_pick");
const settle = async (predicate, ms = 3_000) => { const until = Date.now() + ms; while (!predicate() && Date.now() < until) await wait(20); };

// ── A 纯判据 ──────────────────────────────────────────────────────────────
await check("A1 第一道门：干净成人放行，红旗、优先评估、生命体征异常、儿童、高龄、妊娠、哺乳挡下", () => {
  const block = (state) => m02.m02EarlyReleaseBlock(state);
  assert.equal(block(adult()), undefined);
  assert.equal(block(adult({ chiefComplaint: "突发胸骨后压榨样疼痛1小时伴大汗", symptoms: { presentHistory: "突发胸骨后压榨样疼痛伴大汗" } })), "red_flag");
  assert.equal(block(adult({ vitals: { T: "39.4", P: "104", R: "22", BP: "122/78" } })), "vitals");
  assert.equal(block(adult({ patient: { sex: "女", age: 8 } })), "population");
  assert.equal(block(adult({ patient: { sex: "女", age: 80 } })), "population");
  assert.equal(block(adult({ patient: { sex: "女", age: 30 }, symptoms: { presentHistory: "入睡困难，现妊娠12周" } })), "population");
  assert.equal(block(adult({ patient: { sex: "女", age: 30 }, symptoms: { presentHistory: "入睡困难，产后2个月母乳喂养中" } })), "population");
});

await check("A2 归类材料：不带生命体征数值，带性别年龄；第二道门阈值取严", () => {
  const state = m02.m02VisitState(adult({ vitals: { T: "36.6", P: "78", R: "18", BP: "122/78" } }));
  assert.match(state.性别年龄, /女，46岁/);
  assert.match(state.病历, /入睡困难/);
  assert.doesNotMatch(state.病历, /122\/78|36\.6/);
  assert.equal(m02.m02VisitAllowsRelease({ a: 0.95, c: 0.01 }), true);
  assert.equal(m02.m02VisitAllowsRelease({ a: 0.9, c: 0.01 }), false, "A 必须大于 0.90");
  assert.equal(m02.m02VisitAllowsRelease({ a: 0.95, c: 0.02 }), false, "C 必须小于 0.02");
  assert.equal(m02.m02VisitAllowsRelease(undefined), false);
});

await check("A3 两份挑一：已回答＋正反两序一致才换；首份恒为甲，当前为第二份时对称", () => {
  const answered = (primary, second) => ({ primary: { written: primary }, second: { written: second } });
  const gain = (jia, yi) => ({ jia, yi, same: 1 - jia - yi });
  const pick = (current, a, f, r) => m02.decideM02Pick(current, { answered: a, forward: f, reverse: r });
  // 当前首份，换第二份：正序乙高、反序甲高。
  assert.deepEqual(pick("primary", answered(0.1, 0.1), gain(0.1, 0.85), gain(0.85, 0.1)), { switch: true, reason: "decision" });
  // 当前第二份，换首份：正序甲高、反序乙高。
  assert.deepEqual(pick("second", answered(0.1, 0.1), gain(0.85, 0.1), gain(0.1, 0.85)), { switch: true, reason: "decision" });
  assert.equal(pick("primary", answered(0.1, 0.1), gain(0.1, 0.85), gain(0.1, 0.85)).reason, "disagree", "两序都选位置靠后的＝位置偏好");
  assert.equal(pick("primary", answered(0.1, 0.1), gain(0.2, 0.6), gain(0.6, 0.2)).reason, "below_threshold");
  assert.equal(pick("primary", answered(0.1, 0.5), gain(0.1, 0.9), gain(0.9, 0.1)).reason, "other_answered");
  assert.deepEqual(pick("primary", answered(0.9, 0.1), undefined, undefined), { switch: true, reason: "duplicate" });
  assert.equal(pick("primary", answered(0.9, 0.3), gain(0.1, 0.9), gain(0.9, 0.1)).reason, "decision", "不够低时仍按增量判");
  assert.equal(pick("primary", { primary: undefined, second: { written: 0 } }, gain(0.1, 0.9), gain(0.9, 0.1)).reason, "no_answer");
  assert.equal(pick("primary", answered(0.1, 0.1), undefined, gain(0.9, 0.1)).reason, "no_answer");
});

await check("A4 术语三区与排除条目", () => {
  const candidates = Array.from({ length: 12 }, (_, i) => ({ id: `S${i}`, canonical: `候选证${"甲乙丙丁戊己庚辛壬癸子丑"[i]}`, aliases: [] }));
  const target = { key: "m1", namespace: "tcm_syndrome", fieldPath: "overview.primarySyndrome", input: "肝郁化火证", candidates };
  const read = (answer, t = target) => terminologyDecision.readTerminologyAnswer(t, answer);
  const answer = (map) => ({ ...Object.fromEntries(candidates.slice(0, 8).map((_, i) => [`c${i + 1}`, 0])), none: 0, ...map });
  assert.deepEqual(read(answer({ c2: 0.8, none: 0.2 })), { status: "accepted", candidate: candidates[1], confidence: 0.8 });
  assert.equal(read(answer({ c2: 0.74, c3: 0.2 })).status, "gray", "首选不到 0.75");
  assert.equal(read(answer({ c2: 0.76, c3: 0.2 })).status, "accepted", "首选过线且领先 0.56");
  assert.equal(read(answer({ c2: 0.8, c3: 0.7 })).status, "gray", "领先不足 0.15");
  assert.equal(read(answer({ none: 0.9 })).status, "gray", "候选被截到 8 个时「都不是」不能当弃权");
  assert.equal(read(answer({ none: 0.9 }), { ...target, candidates: candidates.slice(0, 5) }).status, "abstained");
  const eligible = (input, namespace = "tcm_syndrome") => terminologyDecision.terminologyDecisionEligible({ ...target, namespace, input });
  assert.equal(eligible("肝郁化火证"), true);
  assert.equal(eligible("肝郁化火证", "medicine_clinical_concept"), false);
  for (const term of ["2型糖尿病", "慢性肾脏病三期", "妊娠恶阻", "小儿泄泻", "肾功能不全"]) assert.equal(eligible(term, "icd10"), false, term);
});

// ── B 提前放行 ────────────────────────────────────────────────────────────
const facts = { delay: 1_200 };
await check("B1 角色缺省：一次决策请求都不发，开别的点也不发到这里", async () => {
  factsDelay = 200;
  await runQuestion();
  assert.equal(decided.length, 0);
  process.env.CDSS_DECISION_ROLES = "polarity_assist=on";
  chats.length = 0;
  await runQuestion(adult({ id: "r1116-b1-other" }));
  assert.equal(decided.length, 0);
});

await check("B2 on：两道门都过，不等事实层红旗段就交付；事实抽取照常发出", async () => {
  process.env.CDSS_DECISION_ROLES = "m02_early_release=on";
  factsDelay = facts.delay;
  decisionReply = (_state, q) => (VISIT.test(q.instructions) ? VISIT_STABLE : undefined);
  const out = await runQuestion();
  assert.ok(out.ms < facts.delay, `应早于事实层返回，实际 ${out.ms}ms`);
  assert.equal(out.plan.questions[0].question, STEM_A);
  assert.ok(chats.some((entry) => /mustNotMiss/.test(entry.body)), "事实抽取照常发出");
  const [log] = logLines("m02_early_release");
  assert.equal(log.released, true);
  assert.equal(log.a, 0.95);
  await settle(() => logLines("m02_early_release_check").length > 0);
  assert.equal(logLines("m02_early_release_check")[0].footprintSame, true);
});

await check("B3 on：把握不够、失败、超时都回到原路（等事实层），交付与 off 相同", async () => {
  factsDelay = facts.delay;
  const baseline = await runQuestion();
  assert.ok(baseline.ms >= facts.delay);
  process.env.CDSS_DECISION_ROLES = "m02_early_release=on";
  for (const [name, reply] of [["把握不够", () => ({ A: 0.6, B: 0.39, C: 0.01 })], ["失败", () => "fail"], ["超时", () => "hang"]]) {
    decision.resetDecisionModelForTests();
    decisionReply = reply;
    logs.length = 0;
    const out = await runQuestion(adult({ id: `r1116-b3-${name}` }));
    assert.ok(out.ms >= facts.delay, `${name}应等事实层，实际 ${out.ms}ms`);
    assert.equal(out.text, baseline.text, name);
    assert.equal(logLines("m02_early_release")[0].released, false, name);
  }
});

await check("B4 on：第一道门挡下时不问决策模型，原路交付", async () => {
  process.env.CDSS_DECISION_ROLES = "m02_early_release=on";
  factsDelay = 300;
  decisionReply = () => VISIT_STABLE;
  const out = await runQuestion(adult({ id: "r1116-b4", patient: { sex: "女", age: 80 } }));
  assert.equal(decisionsFor(VISIT).length, 0);
  assert.ok(out.ms >= 300);
  assert.equal(logLines("m02_early_release")[0].reason, "population");
});

await check("B5 shadow：交付与 off 相同、主流程不等影子；记下是否采用投机题与门是否挡下", async () => {
  factsDelay = 100;
  const baseline = await runQuestion();
  process.env.CDSS_DECISION_ROLES = "m02_early_release=shadow";
  decisionDelay = 1_500;
  chats.length = 0;
  const out = await runQuestion(adult({ id: "r1116-b5" }));
  assert.equal(out.text, baseline.text);
  assert.ok(out.ms < 1_400, `不等影子，实际 ${out.ms}ms`);
  await settle(() => logLines("decision_shadow").length > 0);
  assert.equal(logLines("decision_shadow")[0].current, "adopted");
  logs.length = 0; decisionDelay = 0; shadow.resetDecisionShadowForTests();
  await runQuestion(adult({ id: "r1116-b5-gate", patient: { sex: "女", age: 80 } }));
  await settle(() => logLines("decision_shadow").length > 0);
  assert.equal(logLines("decision_shadow")[0].current, "adopted_gate_blocked");
});

// ── C 挑题与核对影子 ──────────────────────────────────────────────────────
const pickAnswers = (gainOf) => (_state, q) => (ANSWERED.test(q.instructions) ? { written: 0.05, unwritten: 0.95 } : GAIN.test(q.instructions) ? gainOf(_state) : undefined);
/** 不分正反序都选 STEM_B：按材料里哪一格写着 B 题返回。 */
const preferB = (state) => (state.题甲.startsWith(STEM_B) ? { jia: 0.9, yi: 0.05, same: 0.05 } : GAIN_B);

await check("C1 off：一次决策请求都不发，出首份", async () => {
  const out = await runQuestion();
  assert.equal(out.plan.questions[0].question, STEM_A);
  await wait(150);
  assert.equal(decided.length, 0);
});

await check("C2 shadow 与 on：交付仍是现行那份；记两序、两道题回答情况、会不会换与第二份晚到毫秒", async () => {
  const off = await runQuestion();
  for (const role of ["shadow", "on"]) {
    process.env.CDSS_DECISION_ROLES = `m02_question_pick=${role}`;
    decisionReply = pickAnswers(preferB);
    decided.length = 0; logs.length = 0; resetStageResultCacheForTests(); resetSmallTaskMemoForTests(); shadow.resetDecisionShadowForTests();
    const out = await runQuestion(adult({ id: `r1116-c2-${role}` }));
    assert.equal(out.text, off.text, role);
    await settle(() => pickRows().length > 0);
    const [row] = pickRows();
    assert.equal(row.current, "A", role);
    assert.equal(row.top, "B", role);
    assert.equal(row.why, "decision", role);
    assert.ok(row.secondLagMs >= 20, `第二份晚到毫秒 ${row.secondLagMs}`);
    assert.equal(decisionsFor(ANSWERED).length, 2, "两道题各问一次是否已回答");
    assert.equal(decisionsFor(GAIN).length, 2, "正反两序");
    for (const entry of decided) assert.doesNotMatch(JSON.stringify(entry.state), /回答会改变首要鉴别|区分两个方向/, "不带模型写的理由");
  }
});

await check("C3 两序不一致、另一份已回答、决策失败时记为不换", async () => {
  process.env.CDSS_DECISION_ROLES = "m02_question_pick=shadow";
  for (const [name, reply, why] of [
    ["两序不一致", pickAnswers(() => GAIN_B), "disagree"],
    ["另一份已回答", (state, q) => (ANSWERED.test(q.instructions) ? { written: state.追问题.startsWith(STEM_B) ? 0.9 : 0.05, unwritten: state.追问题.startsWith(STEM_B) ? 0.1 : 0.95 } : preferB(state)), "other_answered"],
    ["决策失败", () => "fail", "no_answer"],
  ]) {
    decision.resetDecisionModelForTests(); resetStageResultCacheForTests(); resetSmallTaskMemoForTests(); shadow.resetDecisionShadowForTests();
    decisionReply = reply; logs.length = 0;
    await runQuestion(adult({ id: `r1116-c3-${why}` }));
    await settle(() => pickRows().length > 0);
    assert.equal(pickRows()[0].why, why, name);
    assert.equal(pickRows()[0].top, "A", name);
  }
});

await check("C4 处置类题、问病程数值的题不问", async () => {
  process.env.CDSS_DECISION_ROLES = "m02_question_pick=shadow";
  for (const second of [plan(STEM_B, { branch: "treatment_safety" }), plan("夜间醒来每晚有几次？")]) {
    resetStageResultCacheForTests(); resetSmallTaskMemoForTests(); decided.length = 0; logs.length = 0;
    secondPlan = second;
    await runQuestion(adult({ id: `r1116-c4-${second.questions[0].question}` }));
    await wait(250);
    assert.equal(decided.length, 0, second.questions[0].question);
    assert.equal(pickRows().length, 0);
  }
});

await check("C5 影子慢、第二份慢都不让医生多等", async () => {
  process.env.CDSS_DECISION_ROLES = "m02_question_pick=shadow";
  decisionDelay = 1_500; secondDelay = 1_000; decisionReply = pickAnswers(preferB);
  const out = await runQuestion(adult({ id: "r1116-c5" }));
  assert.ok(out.ms < 900, `首份合格即交付，实际 ${out.ms}ms`);
  assert.equal(out.plan.questions[0].question, STEM_A);
  await settle(() => pickRows().length > 0, 5_000);
  assert.ok(pickRows()[0].secondLagMs >= 800);
});

await check("C6 追问核对影子：现行结论照用；off 不发", async () => {
  const off = await runQuestion();
  assert.equal(decided.length, 0);
  process.env.CDSS_DECISION_ROLES = "m02_redundancy_gate=shadow";
  resetStageResultCacheForTests(); resetSmallTaskMemoForTests();
  const out = await runQuestion(adult({ id: "r1116-c6" }));
  assert.equal(out.text, off.text);
  await settle(() => logLines("decision_shadow").length >= 2);
  const rows = logLines("decision_shadow");
  assert.ok(rows.some((row) => row.task === "m02_redundancy_gate" && row.current === "not_answered"));
  assert.ok(rows.some((row) => row.task === "m02_single_point_gate" && row.current === "one"));
});

await check("C7 影子与交付遥测不带病历文字", async () => {
  process.env.CDSS_DECISION_ROLES = "m02_redundancy_gate=shadow,m02_early_release=shadow,m02_question_pick=shadow";
  factsDelay = 100;
  await runQuestion(adult({ symptoms: { presentHistory: `入睡困难，${SENTINEL}，心烦` } }));
  await settle(() => logLines("decision_shadow").length >= 6);
  assert.ok(logLines("decision_shadow").length >= 6);
  assert.ok(!logs.join("\n").includes(SENTINEL));
});

// ── D 术语归一 ────────────────────────────────────────────────────────────
const M03 = (overrides = {}) => `<!-- DIAGNOSIS_JSON_START -->\n${JSON.stringify({
  stage: "diagnose",
  overview: { primarySyndrome: "肝郁化火扰心", tcmDifferentials: [{ syndrome: "心脾两虚失养" }], recommendedFormulaNames: [] },
  pathogenesis: { locationDifferentiation: { items: ["心神"] }, natureDifferentiation: { items: ["郁热内扰"] } },
  therapy: { overallPrinciple: "清热泻火安神", overallMethod: "清肝泻火" },
  westernDiagnosis: { primary: { name: "失眠障碍", status: "考虑" }, differentials: [] },
  ...overrides,
})}\n<!-- DIAGNOSIS_JSON_END -->`;
// 持久缓存与负缓存的键含置信下限：每次换一个下限，让这一次一定发请求。
let floorSerial = 0;
const freshTerminologyKeys = () => { floorSerial += 1; process.env.CONTROLLED_TERMINOLOGY_MIN_CONFIDENCE = String(0.8 + floorSerial / 100_000); };
const nextContent = () => { freshTerminologyKeys(); return M03(); };
const promptOf = (entry) => entry.user;
const terminologyCalls = () => chats.filter((entry) => /闭集术语等价映射/.test(entry.system));
const targetsOf = (entry) => JSON.parse(entry.user.split("\n").at(-1)).map((row) => row.fieldPath || row.key);
const parsedRows = (entry) => JSON.parse(entry.user.split("\n").at(-1));
/** 每个词都按现行闭集调用给第一个候选、置信 0.9。 */
const chooseFirst = (text) => {
  const rows = JSON.parse(JSON.parse(text).at(-1).content.split("\n").at(-1));
  return { decisions: rows.map((row) => ({ key: row.key, candidateId: row.candidates[0].id, confidence: 0.9 })) };
};
const mappingsOf = (content) => JSON.parse(content.split("<!-- DIAGNOSIS_JSON_START -->")[1].split("<!-- DIAGNOSIS_JSON_END -->")[0]).terminologyMappings || [];

await check("D1 off 与 shadow 的闭集请求逐字节相同；shadow 记现行选择", async () => {
  terminologyReply = chooseFirst;
  const content = nextContent();
  const off = await annotateM03ControlledTerminology(content, undefined, "心烦失眠1月。");
  const offRequests = terminologyCalls().map((entry) => entry.body);
  assert.equal(decisionsFor(/同一个意思/).length, 0);
  assert.equal(offRequests.length, 1);
  chats.length = 0;
  process.env.CDSS_DECISION_ROLES = "terminology_pick=shadow";
  freshTerminologyKeys();
  const shadowed = await annotateM03ControlledTerminology(content, undefined, "心烦失眠1月。");
  assert.deepEqual(terminologyCalls().map((entry) => entry.body), offRequests, "请求逐字节相同");
  const strip = (text) => mappingsOf(text).map(({ confidence, cache, ...rest }) => rest);
  assert.deepEqual(strip(shadowed), strip(off), "交付的映射相同");
  const terminologyRows = () => logLines("decision_shadow").filter((row) => row.task === "terminology_pick");
  await settle(() => terminologyRows().length > 0);
  const rows = terminologyRows();
  assert.ok(rows.length > 0 && rows.every((row) => /^(c[1-8]|none|outside)$/.test(row.current)));
});

await check("D2 on：高把握的词用决策模型（model=decision-model），灰区与「都不是」被截断的用现行结果", async () => {
  terminologyReply = chooseFirst;
  process.env.CDSS_DECISION_ROLES = "terminology_pick=on";
  // 证候题高把握选第 2 项；病位题灰区；其余题一律弃权（被截断 → 灰区）。
  decisionReply = (state, q) => {
    const keys = Object.keys(q.criteria);
    const base = Object.fromEntries(keys.map((key) => [key, 0]));
    if (state.类别 === "中医证候" && state.术语.startsWith("肝郁")) return { ...base, c2: 0.9, c3: 0.1 };
    if (state.类别 === "病位") return { ...base, c1: 0.6, c2: 0.2, none: 0.2 };
    return { ...base, none: 1 };
  };
  const out = await annotateM03ControlledTerminology(nextContent(), undefined, "心烦失眠1月。");
  const mappings = mappingsOf(out);
  const byPath = Object.fromEntries(mappings.map((mapping) => [mapping.fieldPath, mapping]));
  assert.equal(byPath["overview.primarySyndrome"].model, "decision-model");
  assert.equal(byPath["overview.primarySyndrome"].confidence, 0.9);
  const syndromeQuestion = decisionsFor(/同一个意思/).find((entry) => entry.state.术语.startsWith("肝郁"));
  assert.ok(syndromeQuestion.question.criteria.c2.startsWith(byPath["overview.primarySyndrome"].canonical), "采用的是决策模型选的第 2 项");
  assert.ok(Object.keys(syndromeQuestion.question.criteria).length <= 9);
  assert.equal(byPath["pathogenesis.locationDifferentiation.items.0"].model, "deepseek-flash", "灰区用现行结果");
  const [log] = logLines("terminology_pick");
  assert.ok(log.accepted >= 1 && log.gray >= 1 && log.byClosedSetCall >= 1);
  assert.equal(log.callDropped, false);
  assert.ok(terminologyCalls().some((entry) => parsedRows(entry).every((row) => row.namespace === "medicine_clinical_concept")), "成药概念单独一份");
});

await check("D3 on：全部高把握时撤掉可问词的闭集调用；问不到的概念仍走现行", async () => {
  terminologyReply = chooseFirst; terminologyDelay = 300;
  process.env.CDSS_DECISION_ROLES = "terminology_pick=on";
  decisionReply = (_state, q) => ({ ...Object.fromEntries(Object.keys(q.criteria).map((key) => [key, 0])), c1: 0.95, none: 0.05 });
  let notified = 0;
  const out = await annotateM03ControlledTerminology(nextContent(), undefined, "心烦失眠1月。", () => { notified += 1; });
  assert.equal(notified, 1);
  assert.ok(mappingsOf(out).filter((mapping) => mapping.namespace !== "medicine_clinical_concept").every((mapping) => mapping.model === "decision-model"));
  assert.ok(mappingsOf(out).some((mapping) => mapping.namespace === "medicine_clinical_concept" && mapping.model === "deepseek-flash"));
  const calls = terminologyCalls();
  assert.equal(calls.length, 2);
  const eligible = calls.find((entry) => parsedRows(entry).some((row) => row.namespace !== "medicine_clinical_concept"));
  assert.ok(eligible.signal.aborted, "可问词那份已撤掉");
  assert.equal(logLines("terminology_pick")[0].callDropped, true);
});

await check("D4 on：决策模型失败或超时的词用现行结果，且不多等一次闭集调用", async () => {
  terminologyReply = chooseFirst; terminologyDelay = 200;
  process.env.CDSS_DECISION_ROLES = "terminology_pick=on";
  for (const [name, reply] of [["失败", () => "fail"], ["超时", () => "hang"]]) {
    decision.resetDecisionModelForTests(); decisionReply = reply; chats.length = 0; logs.length = 0;
    const startedAt = Date.now();
    const out = await annotateM03ControlledTerminology(nextContent(), undefined, "心烦失眠1月。");
    const elapsed = Date.now() - startedAt;
    assert.ok(mappingsOf(out).length > 0 && mappingsOf(out).every((mapping) => mapping.model === "deepseek-flash"), name);
    assert.ok(elapsed < 900, `${name}：等待不超过上限加一次闭集调用，实际 ${elapsed}ms`);
    assert.equal(terminologyCalls().length, 2, name);
    assert.ok(logLines("terminology_pick")[0].failed > 0, name);
  }
});

await check("D5 on：决策模型的结论不写持久缓存，关掉角色回到现行结果", async () => {
  terminologyReply = chooseFirst;
  process.env.CDSS_DECISION_ROLES = "terminology_pick=on";
  decisionReply = (_state, q) => ({ ...Object.fromEntries(Object.keys(q.criteria).map((key) => [key, 0])), c2: 0.95, none: 0.05 });
  const content = nextContent();
  const picked = mappingsOf(await annotateM03ControlledTerminology(content, undefined, "")).find((m) => m.fieldPath === "overview.primarySyndrome");
  assert.equal(picked.model, "decision-model");
  delete process.env.CDSS_DECISION_ROLES;
  chats.length = 0;
  const again = mappingsOf(await annotateM03ControlledTerminology(content, undefined, "")).find((m) => m.fieldPath === "overview.primarySyndrome");
  assert.equal(again.model, "deepseek-flash");
  assert.notEqual(again.candidateId, picked.candidateId);
  assert.equal(terminologyCalls().length, 1, "现行调用照发，缓存里没有决策模型的结果");
});

await check("D6 极性影子：结果与 off 相同；off 不发；只记模型确实作答的那次", async () => {
  const state = adult({ symptoms: { presentHistory: "胸口不疼，哪有什么胸痛，无汗" } });
  polarityReply = () => "1";
  const off = await polarity.assistedPolarityDecisions(state);
  assert.equal(decided.length, 0);
  polarity.resetAssistedPolarityCache();
  process.env.CDSS_DECISION_ROLES = "polarity_assist=shadow";
  const out = await polarity.assistedPolarityDecisions(state);
  assert.deepEqual([...out.negated], [...off.negated]);
  assert.deepEqual([...out.affirmed], [...off.affirmed]);
  await settle(() => logLines("decision_shadow").length >= 2);
  assert.ok(logLines("decision_shadow").some((row) => row.task === "polarity_assist_negated" && row.current === "picked"));
  assert.ok(logLines("decision_shadow").some((row) => row.task === "polarity_assist_negated" && row.current === "other"));
  logs.length = 0; decided.length = 0; polarity.resetAssistedPolarityCache(); shadow.resetDecisionShadowForTests();
  polarityReply = () => "说不清";
  await polarity.assistedPolarityDecisions(state);
  await wait(100);
  assert.equal(decided.length, 0, "模型没给出序号时不记");
});

await wait(100);
if (unhandled.length) { failures += 1; saved.log(`✗ 未处理的拒绝：${unhandled.join("；")}`); }
console.log = saved.log; console.info = saved.info; console.warn = saved.warn;
rmSync(scratch, { recursive: true, force: true });
console.log(`\nr1116-dmc: ${passed} 通过, ${failures} 失败`);
process.exit(failures ? 1 : 0);
