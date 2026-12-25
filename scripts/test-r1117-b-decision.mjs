// 第一一七轮 B1：三个决策模型点位的 on 档（缺省都关），和两处影子的订正。模型全部打桩、不外联。
//
//   P 极性（polarity_assist）：off 一次决策请求都不发；on 逐分句采用高把握结论，全部有结论时不发现行那一次；没把握、不问的分句、
//     失败、超时都回到现行那一次（请求与 off 逐字节相同），现行也失败就是确定性层且不进缓存；阳性方向出不了受治理闭集；
//     结论不进 affirmed_or_uncertain；on 与 off 的缓存互不相通；遥测不带病历文字。
//   F 方名候选（formula_candidate_rerank）：只换召回池内的先后，高把握相应的可锁定方往前、高把握不合的往后，不可锁定的不往前、
//     讲特定人群的留在原位；有一题没答、没有要换的都照原序；提示词短名单里的方只会来自同一次召回；off 与没登记时逐字相同。
//   S 相似医案（similar_case_relevance）：上一阶段预取把逐例判断先问一遍，本阶段同一份材料不再发请求；off、shadow 不预取。
//   D 两处影子：评估时限每一项记它自己的档与依据；两稿取一不评选时 shadow 档也记原因。
// 反证清单见 docs/history 第一一七轮记录。用法：node --max-old-space-size=1536 scripts/test-r1117-b-decision.mjs [--only=P2,F3]
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createJiti } from "jiti";

const origin = process.cwd();
const scratch = mkdtempSync(path.join(os.tmpdir(), "r1117-b-"));
Object.assign(process.env, {
  NODE_ENV: "test", AI_TEXT_PROVIDER: "openai-compatible", OPENAI_API_KEY: "stub", OPENAI_BASE_URL: "https://api.deepseek.com",
  OPENAI_MODEL: "deepseek-flash", CONTROLLED_TERMINOLOGY_MODEL: "deepseek-flash", BAILIAN_QWEN_API_KEY: "stub",
  CDSS_SMALL_TASK_MEMO: "false", CDSS_MODEL_CALL_MEMO: "false", CDSS_MODEL_CALL_MEMO_PATH: path.join(scratch, "memo"),
  CDSS_DECISION_MODEL: "on", CDSS_DECISION_ROLE_DEFAULTS: "off", CDSS_DECISION_SHADOW: "on", CDSS_DECISION_MODEL_FAILURE_WINDOW_MS: "0",
  CASE_SNAPSHOT_ENCRYPTION_KEY: "synthetic-r1117-snapshot-key-0123456789",
});
delete process.env.CDSS_DECISION_ROLES;
delete process.env.POLARITY_NEGATION_ASSIST;

const jiti = createJiti(import.meta.url, { alias: { "@": `${origin}/src`, "server-only": `${origin}/node_modules/next/dist/compiled/server-only/empty.js` } });
const lib = (name) => jiti.import(`${origin}/src/lib/${name}.ts`);
const decision = await lib("decision-model.server");
const shadow = await lib("decision-shadow.server");
const defaults = await lib("decision-role-defaults");
const retrieval = await lib("decision-retrieval.server");
const polarityDecision = await lib("polarity-decision-shadow.server");
const assist = await lib("polarity-negation-assist.server");
const polarity = await lib("clinical-polarity");
const vocabulary = await lib("clinical-vocabulary");
const indications = await lib("tcm-formula-indications");
const similar = await lib("modern-case-exemplars.server");
const draftPick = await lib("decision-draft-pick.server");
const followup = await lib("decision-followup-window.server");
const safety = await lib("diagnosis-safety");
const memo = await lib("model-call-memo.server");

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let decisionDelay = 0, decisionReply = () => ({}), polarityReply = () => "none";
const decided = [], chatted = [];
globalThis.fetch = async (url, init) => {
  const body = JSON.parse(init.body);
  if (String(url).endsWith("/systemone")) {
    const q = body.questions.q;
    const entry = { state: body.state, q, at: Date.now(), done: 0 };
    decided.push(entry);
    const reply = decisionReply(body.state, q);
    if (reply === "hang") await wait(2_000);
    else if (decisionDelay) await wait(decisionDelay);
    entry.done = Date.now();
    if (reply === "fail") return new Response("{}", { status: 500 });
    const keys = Object.keys(q.criteria), given = reply === "hang" ? {} : reply, rest = keys.filter((key) => !(key in given));
    const left = 1 - Object.values(given).reduce((sum, value) => sum + value, 0);
    return Response.json({ model: "decision-model", answers: { q: { type: "choice", probabilities: { ...given, ...Object.fromEntries(rest.map((key) => [key, left / rest.length])) } } }, usage: { input_tokens: 1 } });
  }
  const system = body.messages?.[0]?.content || "", user = body.messages?.at(-1)?.content || "";
  chatted.push({ system, user, raw: init.body, at: Date.now() });
  const content = polarityReply(system, user);
  if (content === "fail") return new Response("{}", { status: 500 });
  return Response.json({ choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }] });
};

const logs = [];
const print = console.log;
console.info = console.warn = (...args) => { logs.push(args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(" ")); };
const lines = (kind) => logs.filter((line) => line.startsWith(`[tcm-cdss:telemetry] ${kind} `)).map((line) => JSON.parse(line.slice(line.indexOf("{"))));
const unhandled = [];
process.on("unhandledRejection", (error) => unhandled.push(String(error)));
const waitFor = async (predicate, what) => { const until = Date.now() + 5_000; while (!predicate() && Date.now() < until) await wait(10); assert.ok(predicate(), `等待超时：${what}`); };
const reset = () => {
  decision.resetDecisionModelForTests(); shadow.resetDecisionShadowForTests(); assist.resetAssistedPolarityCache(); indications.resetFormulaCandidateOrdersForTests();
  decided.length = chatted.length = logs.length = 0; decisionDelay = 0;
};
const role = async (roles, run) => {
  if (roles) process.env.CDSS_DECISION_ROLES = roles; else delete process.env.CDSS_DECISION_ROLES;
  try { const value = await run(); await wait(25); return value; } finally { delete process.env.CDSS_DECISION_ROLES; }
};
const HAN = /[\u4e00-\u9fff]/u;

const only = process.argv.find((item) => item.startsWith("--only="))?.slice(7).split(",");
let failures = 0, passed = 0;
const check = async (name, run) => {
  if (only && !only.some((key) => name.startsWith(key))) return;
  reset(); polarityReply = () => "none"; decisionReply = () => ({});
  try { await run(); passed += 1; print(`✓ ${name}`); } catch (error) { failures += 1; print(`✗ ${name}\n   ${error?.stack?.split("\n").slice(0, 4).join("\n   ") || error}`); }
};

let serial = 0;
const record = (presentHistory, overrides = {}) => ({
  id: `r1117-${(serial += 1)}`, phase: "diagnose", patient: { sex: "女", age: 46 }, chiefComplaint: "头晕", tongue: "", pulse: "", faceNote: "",
  symptoms: { presentHistory }, conversation: [], ...overrides,
});
const picks = (decisions) => ({ negated: [...decisions.negated].sort(), affirmed: [...decisions.affirmed].sort() });
/** 现行小模型按分句文字答序号：numbered 是它收到的编号清单。 */
const pickByText = (words) => (_system, user) => {
  const numbers = user.split("\n").flatMap((line) => { const [, index, text] = line.match(/^(\d+)\. ([^　]*)/u) || []; return index && words.some((word) => text === word) ? [index] : []; });
  return numbers.length ? numbers.join(",") : "none";
};
const byClause = (table, fallback = {}) => (state) => table[state.分句] ?? fallback;

// ── 0 登记与常量 ─────────────────────────────────────────────────────────────
await check("C1 三个点位都没有登记缺省（不写开关就是 off）；阈值与时限", () => {
  for (const point of ["polarity_assist", "formula_candidate_rerank", "similar_case_relevance"]) {
    assert.equal(defaults.DECISION_ROLE_DEFAULTS[point], undefined, point);
    assert.equal(shadow.decisionRole(point), "off", point);
  }
  assert.deepEqual(Object.keys(defaults.DECISION_ROLE_DEFAULTS), ["textbook_disease_prefer"]);
  assert.equal(polarityDecision.POLARITY_DECISION_MIN, 0.85);
  assert.equal(retrieval.FORMULA_RERANK_MIN, 0.85);
  assert.equal(polarityDecision.POLARITY_DECISION_BUDGET_MS, retrieval.DECISION_STEP_BUDGET_MS);
  assert.equal(indications.FORMULA_DECISION_POOL, 10);
});

// ── P 极性 ───────────────────────────────────────────────────────────────────
const COLLOQUIAL = "胸口不疼，哪有什么胸痛，没精神，夜里睡不踏实";
await check("P1 off：一次决策请求都不发，结果是现行小模型的；候选分句只来自病历", async () => {
  assert.deepEqual(assist.colloquialNegationCandidates(record(COLLOQUIAL)), ["胸口不疼", "哪有什么胸痛", "没精神", "夜里睡不踏实"]);
  polarityReply = pickByText(["胸口不疼", "哪有什么胸痛"]);
  const out = await role("", () => assist.assistedPolarityDecisions(record(COLLOQUIAL)));
  assert.deepEqual(picks(out).negated, ["哪有什么胸痛", "胸口不疼"]);
  assert.equal(decided.length, 0);
  assert.equal(chatted.length, 1);
  assert.equal(lines("polarity_decision").length, 0);
});

await check("P2 on 全部分句都有高把握结论：采用决策模型的，不发现行那一次，结果算定论（进缓存，再问不发任何请求）", async () => {
  // 现行小模型若被问到会答错（把「没精神」也判成否认、漏掉「哪有什么胸痛」）。
  polarityReply = pickByText(["胸口不疼", "没精神"]);
  decisionReply = byClause({ 胸口不疼: { picked: 0.97 }, 哪有什么胸痛: { picked: 0.9 }, 没精神: { other: 0.96 }, 夜里睡不踏实: { other: 0.88 } });
  const state = record(COLLOQUIAL);
  const out = await role("polarity_assist=on", async () => {
    const first = await assist.assistedPolarityDecisions(state);
    assert.equal(decided.length, 4); assert.equal(chatted.length, 0, "全部有结论时不发现行那一次");
    const again = await assist.assistedPolarityDecisions({ ...state, id: "another-id" });
    assert.equal(decided.length, 4, "同一份病历文字读缓存"); assert.equal(chatted.length, 0);
    assert.deepEqual(picks(again), picks(first));
    return first;
  });
  assert.deepEqual(picks(out).negated, ["哪有什么胸痛", "胸口不疼"]);
  for (const entry of decided) assert.deepEqual(Object.keys(entry.state).sort(), ["分句", "原文"].sort());
  const [log] = lines("polarity_decision");
  assert.deepEqual({ direction: log.direction, candidates: log.candidates, decided: log.decided, picked: log.picked, other: log.other, current: log.current },
    { direction: "negated", candidates: 4, decided: 4, picked: 2, other: 2, current: "skipped" });
  // 下游：否认的分句不再算阳性事实，症状本身照旧。
  const text = polarity.affirmedClinicalText(COLLOQUIAL, "affirmed", out) || "";
  assert.ok(!text.includes("胸口不疼") && !text.includes("哪有什么胸痛") && text.includes("没精神"), text);
});

await check("P3 on 中间区：没把握的分句听现行那一次（请求与 off 逐字节相同），有把握的分句不被现行改掉", async () => {
  polarityReply = pickByText(["胸口不疼", "没精神", "夜里睡不踏实"]);
  const state = record(COLLOQUIAL);
  await role("", () => assist.assistedPolarityDecisions(state));
  const offRequest = chatted[0].raw;
  reset();
  // 胸口不疼：0.84 差一点到阈值 → 听现行（判否认）；没精神：高把握是症状 → 现行说否认也不采；夜里睡不踏实：0.6/0.4 → 听现行（判否认）；哪有什么胸痛：高把握否认。
  decisionReply = byClause({ 胸口不疼: { picked: 0.84 }, 哪有什么胸痛: { picked: 0.93 }, 没精神: { other: 0.9 }, 夜里睡不踏实: { picked: 0.6 } });
  const out = await role("polarity_assist=on", () => assist.assistedPolarityDecisions(state));
  assert.deepEqual(picks(out).negated, ["哪有什么胸痛", "夜里睡不踏实", "胸口不疼"]);
  assert.equal(chatted.length, 1);
  assert.equal(chatted[0].raw, offRequest, "回退用的就是 off 档那一次请求");
  const [log] = lines("polarity_decision");
  assert.deepEqual({ decided: log.decided, current: log.current }, { decided: 2, current: "answered" });
});

await check("P4 on 不问决策模型的分句（数值、病程、孕产、年龄段）：不发给它，现行那一次与决策模型同时发、不串行等", async () => {
  const text = "胸口不疼，这3天没怎么咳，妊娠期间不吐";
  const candidates = assist.colloquialNegationCandidates(record(text));
  assert.deepEqual(candidates, ["胸口不疼", "这3天没怎么咳", "妊娠期间不吐"]);
  polarityReply = pickByText(["这3天没怎么咳"]);
  decisionReply = () => ({ picked: 0.95 });
  decisionDelay = 300;
  const out = await role("polarity_assist=on", () => assist.assistedPolarityDecisions(record(text)));
  assert.deepEqual(decided.map((entry) => entry.state.分句), ["胸口不疼"]);
  assert.deepEqual(picks(out).negated, ["胸口不疼", "这3天没怎么咳"]);
  assert.equal(chatted.length, 1);
  assert.ok(chatted[0].at < decided[0].done, "现行那一次应在决策模型答完之前就发出");
  assert.deepEqual({ excluded: lines("polarity_decision")[0].excluded, decided: lines("polarity_decision")[0].decided }, { excluded: 2, decided: 1 });
});

await check("P5 on 决策模型失败或超时：全部分句回到现行那一次，结果与 off 相同；等待不超过时限加一次现行调用", async () => {
  polarityReply = pickByText(["胸口不疼", "哪有什么胸痛"]);
  const off = picks(await role("", () => assist.assistedPolarityDecisions(record(COLLOQUIAL))));
  for (const [name, reply, ceiling] of [["失败", () => "fail", 600], ["超时", () => "hang", polarityDecision.POLARITY_DECISION_BUDGET_MS + 500]]) {
    reset(); decisionReply = reply;
    const startedAt = Date.now();
    const out = await role("polarity_assist=on", () => assist.assistedPolarityDecisions(record(COLLOQUIAL)));
    const elapsed = Date.now() - startedAt;
    assert.deepEqual(picks(out), off, name);
    assert.equal(chatted.length, 1, name);
    assert.ok(elapsed < ceiling, `${name}：实际 ${elapsed}ms`);
    assert.deepEqual({ decided: lines("polarity_decision")[0].decided, current: lines("polarity_decision")[0].current }, { decided: 0, current: "answered" }, name);
    // 超时后迟到的答案不得改动已经交出去的结论。
    if (name === "超时") { await wait(900); assert.deepEqual(picks(out), off); }
  }
});

await check("P6 on 决策模型与现行那一次都失败：没结论的分句维持确定性层的判断，不算定论、不进缓存；决策模型已有的高把握结论照用", async () => {
  polarityReply = () => "fail";
  decisionReply = () => "fail";
  const state = record(COLLOQUIAL);
  await role("polarity_assist=on", async () => {
    const out = await assist.assistedPolarityDecisions(state);
    assert.deepEqual(picks(out), { negated: [], affirmed: [] });
    // 决策模型连续失败后这一环节暂停一分钟（熔断），所以看现行那一次有没有重发。
    const before = chatted.length;
    await assist.assistedPolarityDecisions(state);
    assert.ok(chatted.length > before, "没有定论的结果不进缓存，下次重新问");
  });
  assert.equal(lines("polarity_decision")[0].current, "unavailable");
  reset(); polarityReply = () => "fail";
  decisionReply = byClause({ 胸口不疼: { picked: 0.95 } }, { picked: 0.5 });
  const partial = await role("polarity_assist=on", () => assist.assistedPolarityDecisions(state));
  assert.deepEqual(picks(partial).negated, ["胸口不疼"]);
});

const SIGNS = "恶寒发热，无汗，头痛身痛，不恶寒反恶热，无汗而喘";
const REVIEW = "无汗出、无心悸、无胸闷";
await check("P7 阳性方向：四诊里的无汗、不渴、小便不利采为体征；逐项否认里的不采；都不发现行那一次", async () => {
  const signs = assist.affirmativeNegationCandidates(record(SIGNS));
  // 候选只有确定性层判成否定、又含受治理词的分句（「口不渴」「小便不利」确定性层本来就不判否定，不用救）。
  assert.ok(signs.includes("无汗") && signs.length >= 2, JSON.stringify(signs));
  for (const clause of signs) assert.ok(vocabulary.affirmativeNegationFormsIn(clause).length > 0 && polarity.clinicalClausePolarity(clause) === "negative", clause);
  decisionReply = (state, q) => (/确有这个体征/u.test(q.criteria.picked) ? { picked: 0.94 } : { other: 0.95 });
  const out = await role("polarity_assist=on", () => assist.assistedPolarityDecisions(record(SIGNS)));
  assert.deepEqual(picks(out).affirmed, [...signs].sort());
  assert.equal(chatted.length, 0);
  const read = polarity.affirmedClinicalText(SIGNS, "affirmed", out) || "";
  for (const sign of signs) assert.ok(read.includes(sign), `${sign}：${read}`);
  // 「无汗」判成体征后，逗号后面的「头痛身痛」不再跟着被当成否认。
  assert.ok(read.includes("头痛身痛"), read);
  assert.ok(!(polarity.affirmedClinicalText(SIGNS, "affirmed") || "").includes("无汗"), "前提：确定性层单独读不到无汗");

  reset();
  const review = assist.affirmativeNegationCandidates(record(REVIEW));
  assert.ok(review.length > 0, "前提：逐项否认里也有含受治理词的分句");
  decisionReply = (state, q) => (/确有这个体征/u.test(q.criteria.picked) ? { other: 0.96 } : { other: 0.95 });
  const denied = await role("polarity_assist=on", () => assist.assistedPolarityDecisions(record(REVIEW)));
  assert.deepEqual(picks(denied).affirmed, []);
  assert.equal(chatted.length, 0);
  assert.equal(polarity.affirmedClinicalText(REVIEW, "affirmed", denied), polarity.affirmedClinicalText(REVIEW, "affirmed"));
});

await check("P8 闭集与作用域（性质）：决策模型一律答「是」时，阳性方向的每一条仍含受治理词且原本判否定，否定方向的每一条仍是候选；affirmed_or_uncertain 不受任何结论影响", async () => {
  const pieces = ["无汗", "不渴", "不恶寒", "小便不利", "无胸闷", "否认发热", "无心悸", "胸口不疼", "没胃口", "头痛", "未见皮疹", "无恶心", "口不渴", "不得卧", "无咳嗽", "夜尿多", "既往无汗证"];
  decisionReply = () => ({ picked: 0.99 });
  polarityReply = (system, user) => user.split("\n").map((_, index) => index + 1).join(",");
  let affirmedSeen = 0;
  for (let seed = 0; seed < 40; seed += 1) {
    const sample = Array.from({ length: 3 + (seed % 5) }, (_, index) => pieces[(seed * 7 + index * 5) % pieces.length]);
    const text = sample.join(seed % 2 ? "，" : "、");
    const state = record(text);
    const negatedPool = new Set(assist.colloquialNegationCandidates(state)), affirmedPool = new Set(assist.affirmativeNegationCandidates(state));
    reset();
    const out = await role("polarity_assist=on", () => assist.assistedPolarityDecisions(state));
    for (const clause of out.affirmed) {
      assert.ok(vocabulary.affirmativeNegationFormsIn(clause).length > 0, `${text} → ${clause}`);
      assert.equal(polarity.clinicalClausePolarity(clause), "negative", clause);
      assert.ok(affirmedPool.has(clause), clause);
      affirmedSeen += 1;
    }
    for (const clause of out.negated) assert.ok(negatedPool.has(clause) && polarity.clinicalClausePolarity(clause) !== "negative", `${text} → ${clause}`);
    // 发给决策模型的分句只会是候选分句；问「是不是体征」的那道题，分句必含受治理词（闭集在候选生成处就把住，采纳处再校验一次）。
    for (const entry of decided) {
      assert.ok(negatedPool.has(entry.state.分句) || affirmedPool.has(entry.state.分句), entry.state.分句);
      if (/确有这个体征/u.test(entry.q.criteria.picked)) assert.ok(vocabulary.affirmativeNegationFormsIn(entry.state.分句).length > 0, `不含受治理词的分句被拿去问：${entry.state.分句}`);
    }
    assert.equal(polarity.affirmedClinicalText(text, "affirmed_or_uncertain", out), polarity.affirmedClinicalText(text, "affirmed_or_uncertain"), text);
  }
  assert.ok(affirmedSeen > 20, `阳性方向样例 ${affirmedSeen}`);
  // 候选生成处的闭集：否认胸闷、否认发热不含受治理词，不是候选。
  assert.deepEqual(assist.affirmativeNegationCandidates(record("无胸闷，否认发热，无汗，未见皮疹")), ["无汗"]);
});

await check("P9 缓存互不相通：on 档的结论切回 off 读不到，off 档的结论切到 on 也读不到；shadow 与 off 共用", async () => {
  const state = record(COLLOQUIAL);
  polarityReply = pickByText(["没精神"]);
  decisionReply = byClause({ 胸口不疼: { picked: 0.97 } }, { other: 0.95 });
  const on = picks(await role("polarity_assist=on", () => assist.assistedPolarityDecisions(state)));
  assert.deepEqual(on.negated, ["胸口不疼"]);
  const off = picks(await role("", () => assist.assistedPolarityDecisions(state)));
  assert.deepEqual(off.negated, ["没精神"], "off 档读到了 on 档的缓存");
  const asked = decided.length, chats = chatted.length;
  assert.deepEqual(picks(await role("polarity_assist=on", () => assist.assistedPolarityDecisions(state))), on, "on 档读到了 off 档的缓存");
  assert.deepEqual(picks(await role("polarity_assist=shadow", () => assist.assistedPolarityDecisions(state))), off);
  assert.equal(decided.length, asked, "两档各读各的缓存，不再发请求"); assert.equal(chatted.length, chats);
  // shadow 档不采用：一份没问过的病历，决策模型高把握地与现行相反，结果仍是现行的。
  reset();
  polarityReply = pickByText(["没精神"]);
  decisionReply = byClause({ 胸口不疼: { picked: 0.97 } }, { other: 0.95 });
  const fresh = record(`${COLLOQUIAL}，口干`);
  assert.deepEqual(picks(await role("polarity_assist=shadow", () => assist.assistedPolarityDecisions(fresh))).negated, ["没精神"]);
  assert.equal(chatted.length, 1);
  assert.equal(lines("polarity_decision").length, 0);
});

await check("P10 遥测不带病历文字；POLARITY_NEGATION_ASSIST=false 时 on 档也什么都不做", async () => {
  decisionReply = () => ({ picked: 0.95 });
  await role("polarity_assist=on", () => assist.assistedPolarityDecisions(record(`${COLLOQUIAL}，${SIGNS}`)));
  const telemetry = logs.filter((line) => /polarity_decision|decision_model/u.test(line));
  assert.ok(telemetry.length > 0);
  for (const line of telemetry) assert.ok(!HAN.test(line), line);
  reset();
  process.env.POLARITY_NEGATION_ASSIST = "false";
  try {
    const out = await role("polarity_assist=on", () => assist.assistedPolarityDecisions(record(COLLOQUIAL)));
    assert.deepEqual(picks(out), { negated: [], affirmed: [] });
    assert.equal(decided.length + chatted.length, 0);
  } finally { delete process.env.POLARITY_NEGATION_ASSIST; }
});

// ── F 方名候选 ───────────────────────────────────────────────────────────────
const pool10 = (overrides = {}) => Array.from({ length: 10 }, (_, index) => ({
  name: `方${index}`, indications: [`胃脘胀痛${index}`], syndromeTags: ["肝胃不和"], identityLockEligible: true, ...(overrides[index] || {}),
}));
const byFormula = (table, fallback = { partial: 0.8 }) => (state) => table[state.方名] ?? fallback;
const rerankPool = (pool) => role("formula_candidate_rerank=on", () => retrieval.rerankFormulaCandidatesByDecision("胃脘胀痛，嗳气", pool));

await check("F1 只按高把握结论换先后：高把握相应的可锁定方往前、高把握不合的往后，其余相对先后不变", async () => {
  decisionReply = byFormula({ 方7: { fits: 0.9 }, 方1: { mismatch: 0.92 }, 方3: { fits: 0.84 }, 方5: { mismatch: 0.8 } });
  assert.deepEqual(await rerankPool(pool10()), [7, 0, 2, 3, 4, 5, 6, 8, 9, 1].map((index) => `方${index}`));
  const log = lines("decision_retrieval").at(-1);
  assert.deepEqual({ point: log.point, adopted: log.adopted, asked: log.asked, answered: log.answered, rescued: log.rescued, dropped: log.dropped },
    { point: "formula_candidate_rerank", adopted: true, asked: 10, answered: 10, rescued: 1, dropped: 1 });
  assert.equal(decided.length, 10);
  assert.deepEqual(Object.keys(decided[0].state).sort(), ["病历已记录的表现", "方名", "主治要点", "目录证候"].sort());
});

await check("F2 不可锁定的方不往前排；讲特定人群的方不问、留在原位；没有要换的返回 undefined", async () => {
  decisionReply = byFormula({ 方7: { fits: 0.95 }, 方8: { fits: 0.95 }, 方9: { fits: 0.95 } });
  const pool = pool10({ 7: { syndromeTags: [] }, 8: { identityLockEligible: false }, 2: { indications: ["小儿食积，妊娠恶阻"] } });
  assert.deepEqual(await rerankPool(pool), [9, 0, 2, 1, 3, 4, 5, 6, 7, 8].map((index) => `方${index}`));
  assert.ok(!decided.some((entry) => entry.state.方名 === "方2"), "讲特定人群的不问");
  reset();
  decisionReply = () => ({ partial: 0.9 });
  assert.equal(await rerankPool(pool10()), undefined);
  assert.equal(lines("decision_retrieval").at(-1).adopted, false);
  reset();
  // 高把握相应的本来就在最前：没有要换的。
  decisionReply = byFormula({ 方0: { fits: 0.95 } });
  assert.equal(await rerankPool(pool10()), undefined);
});

await check("F3 有一题没答（失败、超时）就照原序；结果永远是池内方名的一个排列（性质）", async () => {
  decisionReply = byFormula({ 方4: "fail", 方7: { fits: 0.95 } });
  assert.equal(await rerankPool(pool10()), undefined);
  assert.equal(lines("decision_retrieval").at(-1).adopted, false);
  reset();
  decisionReply = byFormula({ 方4: "hang", 方7: { fits: 0.95 } });
  const startedAt = Date.now();
  assert.equal(await rerankPool(pool10()), undefined);
  assert.ok(Date.now() - startedAt < retrieval.DECISION_STEP_BUDGET_MS + 500);
  await wait(900);
  for (let seed = 1; seed <= 30; seed += 1) {
    reset();
    const pool = pool10(Object.fromEntries(Array.from({ length: 10 }, (_, index) => [index, (seed + index) % 4 === 0 ? { syndromeTags: [] } : (seed * index) % 7 === 3 ? { indications: ["老年体虚便秘"] } : {}])));
    decisionReply = (state) => { const n = (Number(state.方名.slice(1)) * 31 + seed * 17) % 10; return n < 3 ? { fits: 0.9 } : n < 6 ? { mismatch: 0.9 } : { partial: 0.7 }; };
    const order = await rerankPool(pool);
    if (!order) continue;
    assert.deepEqual([...order].sort(), pool.map((item) => item.name).sort(), `seed ${seed}`);
    // 没问的留在原位。
    pool.forEach((item, index) => { if (/老年/u.test(item.indications[0])) assert.equal(order[index], item.name, `seed ${seed}`); });
  }
});

const HEART_SPLEEN = record("入睡困难多梦，心悸健忘，神疲乏力，食少便溏，面色萎黄。", { chiefComplaint: "失眠2年", tongue: "舌淡，苔薄白", pulse: "脉细弱" });
const shortlist = (state = HEART_SPLEEN) => {
  const context = indications.buildTcmFormulaIndicationContext(state, 5);
  const pool = indications.retrieveTcmFormulaIndicationCandidates(state, 10).map((item) => item.name);
  return { context, shown: pool.filter((name) => context.includes(name)).sort((left, right) => context.indexOf(left) - context.indexOf(right)), pool };
};

await check("F4 提示词短名单：登记了先后就按它排前五首；off、没登记、登记对不上这次召回都与原来逐字相同", async () => {
  const base = shortlist();
  assert.equal(base.pool.length, 10, "前提：本例召回池有 10 首");
  assert.deepEqual(base.shown.slice(0, 5), base.pool.slice(0, 5));
  const facts = indications.positiveCaseFacts(HEART_SPLEEN);
  const order = [base.pool[7], base.pool[0], ...base.pool.slice(2, 7), base.pool[8], base.pool[9], base.pool[1]];
  await role("formula_candidate_rerank=on", async () => {
    assert.equal(indications.buildTcmFormulaIndicationContext(HEART_SPLEEN, 5), base.context, "没登记时与 off 逐字相同");
    indications.rememberFormulaCandidateOrder(["别的病历事实"], base.pool, order);
    indications.rememberFormulaCandidateOrder(facts, [...base.pool.slice(0, 9), "不在池里的方"], order);
    indications.rememberFormulaCandidateOrder(facts, base.pool, [...order.slice(0, 9), "不在池里的方"]);
    indications.rememberFormulaCandidateOrder(facts, base.pool, [...order.slice(0, 9), order[0]]);
    assert.equal(indications.buildTcmFormulaIndicationContext(HEART_SPLEEN, 5), base.context, "对不上的登记不用");
    indications.rememberFormulaCandidateOrder(facts, base.pool, order);
    const reordered = indications.buildTcmFormulaIndicationContext(HEART_SPLEEN, 5);
    const shown = base.pool.filter((name) => reordered.includes(`${name}`)).sort((left, right) => reordered.indexOf(left) - reordered.indexOf(right));
    assert.deepEqual(shown.slice(0, 5), order.slice(0, 5), "前五首按登记的先后");
    assert.ok(!reordered.includes(base.pool[1]) || reordered.indexOf(base.pool[1]) > reordered.indexOf(order[4]), "被排到后面的不在前五首里领衔");
  });
  // 角色关着：登记还在也不读。
  assert.equal(indications.buildTcmFormulaIndicationContext(HEART_SPLEEN, 5), base.context);
  assert.equal(await role("formula_candidate_rerank=shadow", () => indications.buildTcmFormulaIndicationContext(HEART_SPLEEN, 5)), base.context);
});

await check("F5 整步：召回池逐首问，登记后短名单换先后；短名单里的方只来自同一次召回；off 不问不算；一题没答与原来逐字相同", async () => {
  const base = shortlist();
  const pool = indications.retrieveTcmFormulaIndicationCandidates(HEART_SPLEEN, 10);
  const promote = pool.findIndex((item, index) => index >= 5 && item.identityLockEligible && item.syndromeTags.length > 0);
  assert.ok(promote >= 5, "前提：第六名以后有可锁定的方");
  await role("", () => retrieval.prepareFormulaCandidateOrder(HEART_SPLEEN, "", undefined, []));
  assert.equal(decided.length, 0, "off 不问");
  assert.equal(indications.buildTcmFormulaIndicationContext(HEART_SPLEEN, 5), base.context);

  decisionReply = byFormula({ [pool[promote].name]: { fits: 0.93 }, [pool[0].name]: { mismatch: 0.9 } });
  const context = await role("formula_candidate_rerank=on", async () => {
    await retrieval.prepareFormulaCandidateOrder(HEART_SPLEEN, "", undefined, []);
    return indications.buildTcmFormulaIndicationContext(HEART_SPLEEN, 5);
  });
  assert.ok(decided.length >= 8 && decided.length <= 10, `问了 ${decided.length} 首`);
  assert.notEqual(context, base.context);
  assert.ok(context.includes(pool[promote].name), "高把握相应的方进了短名单");
  assert.ok(!context.includes(`${pool[0].name}`) || context.indexOf(pool[0].name) > context.indexOf(pool[promote].name), "高把握不合的方不再领衔");
  // 短名单里出现的受控方名都在同一次召回里。
  const all = indications.retrieveTcmFormulaIndicationCandidates(HEART_SPLEEN, 60).map((item) => item.name);
  const listed = all.filter((name) => context.includes(name));
  for (const name of listed) assert.ok(base.pool.includes(name) || base.pool.some((member) => member.includes(name)), `${name} 不在召回池里`);

  const askedNames = decided.map((entry) => entry.state.方名);
  const failing = pool.map((item) => item.name).find((name) => name !== pool[promote].name && name !== pool[0].name && askedNames.some((asked) => name.startsWith(asked)));
  reset();
  decisionReply = byFormula({ [pool[promote].name]: { fits: 0.93 }, [failing.slice(0, 30)]: "fail" });
  const failed = await role("formula_candidate_rerank=on", async () => {
    await retrieval.prepareFormulaCandidateOrder(HEART_SPLEEN, "", undefined, []);
    return indications.buildTcmFormulaIndicationContext(HEART_SPLEEN, 5);
  });
  assert.equal(failed, base.context, "有一题没答：照原序");
});

await check("F6 流派偏好：池内换先后后，流派补位仍只从前五名之外、该流派可锁定的方里取；遥测不带病历文字与方名", async () => {
  const state = { ...HEART_SPLEEN, tcmLineagePreference: "jingfang" };
  const base = indications.buildTcmFormulaIndicationContext(state, 5);
  const pool = indications.retrieveTcmFormulaIndicationCandidates(state, 10);
  decisionReply = byFormula({ [pool[6].name]: { fits: 0.95 } });
  const context = await role("formula_candidate_rerank=on", async () => {
    await retrieval.prepareFormulaCandidateOrder(state, "", undefined, []);
    return indications.buildTcmFormulaIndicationContext(state, 5);
  });
  const lockable = pool[6].identityLockEligible && pool[6].syndromeTags.length > 0;
  if (lockable) assert.ok(context.includes(pool[6].name)); else assert.equal(context, base);
  const telemetry = logs.filter((line) => /decision_retrieval|decision_model/u.test(line));
  assert.ok(telemetry.length > 0);
  for (const line of telemetry) assert.ok(!HAN.test(line), line);
});

await check("F7 接线：证候重排一出来就开始排方名先后（与流派条目并行），写提示词前等它；追问阶段预取同一步；缺省不登记", () => {
  const route = readFileSync(`${origin}/src/app/api/diagnosis/diagnose/route.ts`, "utf8");
  // 证候重排一结束就放行（syndromeRerankSettled），在流派条目那项任务开始时接上（那里才拿得到方名召回改写），不等流派条目挑完。
  const settled = route.indexOf("preModelMark(\"syndromeRerank\"); syndromeRerankSettled(value); return value;");
  const insideRerank = route.indexOf("rerank: (negations) => rerankSyndromeHypothesesForFormulaRecall(safeState, negations, signal)");
  const lineage = route.indexOf("lineagePicks: (hint, picks, negations) => {");
  const started = route.indexOf("syndromeRerankReady\n        .then((rerank) => prepareFormulaCandidateOrder(safeState, hint, negations, rerank, signal))");
  const lineageCall = route.indexOf("return pickLineageEntriesForDiagnose(safeState, hint, picks, negations, signal, lineageTrace);");
  const awaited = route.indexOf("await formulaCandidateOrderReady;"), prompt = route.indexOf("const originalDiagnoseBasePrompt = buildDiagnosePrompt(");
  assert.ok(insideRerank > 0 && settled > insideRerank && lineage > settled && started > lineage && lineageCall > started, "要接在证候重排的结果上，不等流派条目挑完");
  // 第一批四项任务的写法不动（test:r1020-jingfang 钉着）。
  assert.ok(route.includes("formulaRecall: () => normalizeCaseTextForFormulaRecall(safeState, signal),"));
  assert.ok(awaited > started && awaited < prompt && prompt - awaited < 80, "写提示词前等登记完");
  assert.ok(route.indexOf("await similarCasesReady()") < awaited, "不排在别的等待前面");
  const prefetch = readFileSync(`${origin}/src/lib/stage-prefetch.server.ts`, "utf8");
  assert.match(prefetch, /prepareFormulaCandidateOrder\(safeState, hint, negations, await rerankSyndromeHypothesesForFormulaRecall\(safeState, negations\)\)/u);
  assert.match(prefetch, /prefetchSimilarModernCaseDecisions\(safeState, "diagnose"\)/u);
  assert.match(prefetch, /prefetchSimilarModernCaseDecisions\(safeState, "prescribe"\)/u);
  // 短名单只在一处读登记，登记只在一处写。
  const source = readFileSync(`${origin}/src/lib/tcm-formula-indications.ts`, "utf8");
  assert.equal(source.match(/withFormulaDecisionOrder[<(]/gu).length, 2, "定义一处、短名单用一次");
  assert.equal(readFileSync(`${origin}/src/lib/decision-retrieval.server.ts`, "utf8").match(/rememberFormulaCandidateOrder\(/gu).length, 1);
});

// ── S 相似医案 ───────────────────────────────────────────────────────────────
const STOMACH = record("情绪波动后胃脘胀痛加重，嗳气频作，食欲差。", { chiefComplaint: "胃脘胀痛半月", tongue: "舌红，苔薄白", pulse: "脉弦", patient: { sex: "女", age: 40 } });
await check("S1 上一阶段预取：on 档把逐例判断先问一遍，本阶段同一份材料直接回放、不再发请求，结果与不预取相同；off、shadow 不预取", async () => {
  decisionReply = () => ({ usable: 0.9 });
  for (const value of ["", "similar_case_relevance=shadow"]) {
    await role(value, async () => { similar.prefetchSimilarModernCaseDecisions(STOMACH, "diagnose"); await wait(60); });
    assert.equal(decided.length, 0, value || "off");
  }
  const direct = await role("similar_case_relevance=on", () => similar.startSimilarModernCases(STOMACH, "diagnose")());
  const pool = decided.length;
  assert.ok(pool >= 3, `前提：逐例问了 ${pool} 例`);
  reset();
  process.env.CDSS_MODEL_CALL_MEMO = "true";
  try {
    await role("similar_case_relevance=on", async () => {
      // 两次请求各有各的记忆作用域（临床路由入口 runWithModelCallMemo）：前一个是追问阶段的预取，后一个是辨证。
      memo.runWithModelCallMemo({}, () => similar.prefetchSimilarModernCaseDecisions(STOMACH, "diagnose"));
      await waitFor(() => decided.length === pool && decided.every((entry) => entry.done), "预取发出并答完");
      await wait(50);
      decisionDelay = 400;
      const startedAt = Date.now();
      const replayed = await memo.runWithModelCallMemo({}, () => similar.startSimilarModernCases(STOMACH, "diagnose")());
      assert.equal(decided.length, pool, "本阶段不再发请求");
      assert.ok(Date.now() - startedAt < 300, `回放不等决策模型，实际 ${Date.now() - startedAt}ms`);
      assert.deepEqual(replayed, direct);
    });
  } finally { process.env.CDSS_MODEL_CALL_MEMO = "false"; }
});

await check("S2 两个路由都在写前并行批次之前开始相似医案、之后才取结果（不在串行关键路径上）", () => {
  for (const [stage, batch] of [["diagnose", "await runM03PreModelTasks("], ["prescribe", "] = await Promise.all(["]]) {
    const source = readFileSync(`${origin}/src/app/api/diagnosis/${stage}/route.ts`, "utf8");
    const started = source.indexOf(`startSimilarModernCases(safeState, "${stage}", signal)`), taken = source.indexOf("await similarCasesReady()");
    assert.ok(started > 0 && taken > started, stage);
    const batchAt = source.indexOf(batch, started);
    assert.ok(batchAt > started && batchAt < taken, `${stage}：先开始、再等并行批次、最后取结果`);
  }
});

// ── D 两处影子 ───────────────────────────────────────────────────────────────
const followupState = (items) => ({
  id: "r1117-followup", patient: { sex: "女", age: 52 }, chiefComplaint: "尿中带血3天，伴腰部酸胀", symptoms: {}, conversation: [], vitals: {},
  clinicalFacts: {
    semanticStatus: "checked", reviewStatus: "single_pass", redFlags: [],
    disposition: { setting: "urgent_specialist", mustNotMiss: items.map(([condition, timeWindow, quote]) => ({ condition, plausibility: "likely", evidenceQuotes: [quote], timeWindow })), rationale: "x" },
  },
});
await check("D1 评估时限影子：每一项记事实层给它自己的档与它自己的原文依据，不再都记成最紧的一档", async () => {
  const state = followupState([["间质性膀胱炎", "within_3d", "腰部酸胀"], ["肾盂旁囊肿", "within_48h", "尿中带血"]]);
  for (const [name] of [["间质性膀胱炎"], ["肾盂旁囊肿"]]) assert.equal(safety.guidelineEvaluationWindow(name), undefined, `前提：指南时限表里没有${name}`);
  decisionReply = () => ({ within_24h: 0.9 });
  await role("followup_window_tier=shadow", async () => {
    followup.shadowFollowupWindow(state);
    await waitFor(() => lines("decision_shadow").filter((line) => line.task === "followup_window_tier").length === 2, "两项各一道");
  });
  const asked = Object.fromEntries(decided.map((entry) => [entry.state.要排除的情况, entry.state.病历依据]));
  assert.deepEqual(asked, { 间质性膀胱炎: "腰部酸胀", 肾盂旁囊肿: "尿中带血" });
  const current = lines("decision_shadow").filter((line) => line.task === "followup_window_tier").map((line) => line.current).sort();
  assert.deepEqual(current, ["within_3d", "within_48h"]);
});

await check("D1b 评估时限影子（交叉复核 P2-2）：前缀相同的两项（「颈部囊肿继发感染」与「颈部囊肿」）按精确条件名各记各的档与依据，不子串错配", async () => {
  const state = {
    id: "r1117-followup-exact", patient: { sex: "女", age: 48 }, chiefComplaint: "颈部包块2月，局部红肿热痛2天", symptoms: {}, conversation: [], vitals: {},
    clinicalFacts: {
      semanticStatus: "checked", reviewStatus: "single_pass", redFlags: [],
      disposition: {
        setting: "urgent_specialist",
        mustNotMiss: [
          { condition: "颈部囊肿继发感染", plausibility: "likely", evidenceQuotes: ["局部红肿热痛2天"], timeWindow: "within_24h" },
          { condition: "颈部囊肿", plausibility: "possible", evidenceQuotes: ["颈部包块2月"], timeWindow: "within_2w" },
        ],
        rationale: "x",
      },
    },
  };
  decisionReply = () => ({ within_2w: 0.9 });
  await role("followup_window_tier=shadow", async () => {
    followup.shadowFollowupWindow(state);
    await waitFor(() => lines("decision_shadow").filter((line) => line.task === "followup_window_tier").length === 2, "两项各一道");
  });
  const shadowLines = lines("decision_shadow").filter((line) => line.task === "followup_window_tier");
  const byCond = Object.fromEntries(decided.map((entry, idx) => [entry.state.要排除的情况, { quote: entry.state.病历依据, current: shadowLines[idx]?.current }]));
  assert.deepEqual(byCond["颈部囊肿"], { quote: "颈部包块2月", current: "within_2w" });
  assert.deepEqual(byCond["颈部囊肿继发感染"], { quote: "局部红肿热痛2天", current: "within_24h" });
  // 复核 P2-3：「需排除X」前缀剥除对称，且既往引文（「既往颈部囊肿已愈」）不采用、不借另一项的 target.quote
  reset();
  const state2 = {
    id: "r1117-followup-resolved", patient: { sex: "女", age: 48 }, chiefComplaint: "颈部包块2月，局部红肿热痛2天；既往颈部囊肿已愈", symptoms: {}, conversation: [], vitals: {},
    clinicalFacts: {
      semanticStatus: "checked", reviewStatus: "single_pass", redFlags: [],
      disposition: {
        setting: "urgent_specialist",
        mustNotMiss: [
          { condition: "应排除颈部囊肿继发感染", plausibility: "likely", evidenceQuotes: ["局部红肿热痛2天"], timeWindow: "within_24h" },
          { condition: "除外：颈部囊肿", plausibility: "possible", evidenceQuotes: ["颈部囊肿已愈", "颈部包块2月"], timeWindow: "within_2w" },
        ],
        rationale: "x",
      },
    },
  };
  decisionReply = () => ({ within_2w: 0.9 });
  await role("followup_window_tier=shadow", async () => {
    followup.shadowFollowupWindow(state2);
    await waitFor(() => lines("decision_shadow").filter((line) => line.task === "followup_window_tier").length === 2, "两项各一道");
  });
  const shadowLines2 = lines("decision_shadow").filter((line) => line.task === "followup_window_tier");
  const byCond2 = Object.fromEntries(decided.map((entry, idx) => [entry.state.要排除的情况, { quote: entry.state.病历依据, current: shadowLines2[idx]?.current }]));
  assert.deepEqual(byCond2["颈部囊肿"], { quote: "颈部包块2月", current: "within_2w" }, "需排除前缀应匹配自己的时限，且跳过既往已愈引文、不借他项引文");
});

await check("B2b 方名候选重排（交叉复核 P2-1）：全部可锁方高把握不合时，不可锁方也不得顶进前面把可锁方全挤出前 5", async () => {
  const pool = [
    ...Array.from({ length: 5 }, (_, i) => ({ name: `可锁方${i + 1}`, indications: ["胃痛"], syndromeTags: ["脾虚证"], identityLockEligible: true })),
    ...Array.from({ length: 5 }, (_, i) => ({ name: `参考方${i + 1}`, indications: ["胃痛"], syndromeTags: [], identityLockEligible: false })),
  ];
  decisionReply = ({ 方名 }) => 方名.startsWith("可锁方") ? { fits: 0.02, partial: 0.03, mismatch: 0.95 } : { fits: 0.4, partial: 0.5, mismatch: 0.1 };
  const order = await role("formula_candidate_rerank=on", () => retrieval.rerankFormulaCandidatesByDecision("胃痛", pool));
  assert.equal(order, undefined, `不可锁方不得顶到可锁方前面：${JSON.stringify(order)}`);
});

await check("D2 两稿取一：不评选时 shadow 档也记原因（缺一稿、两稿相同、数值人群写法不同）；off 不记；能评选时照发两道影子", async () => {
  const input = (oldDraft, newDraft) => ({ point: "final_rationale_pick", facts: { 病历: "胃脘痛3天" }, oldDraft, newDraft });
  assert.equal(draftPick.draftPickIneligibleReason(input("", "乙")), "missing_draft");
  assert.equal(draftPick.draftPickIneligibleReason(input("甲稿。", "甲稿。")), "same_draft");
  assert.equal(draftPick.draftPickIneligibleReason(input("胃脘痛3天。", "胃脘痛两周。")), "unfit_difference");
  assert.equal(draftPick.draftPickIneligibleReason(input("胃脘痛3天，偶有嗳气。", "胃脘痛3天，嗳气时作。")), undefined);
  assert.equal(await role("", () => draftPick.pickNewDraft(input("胃脘痛3天。", "胃脘痛两周。"), "diagnose")), false);
  assert.equal(lines("decision_role").length, 0);
  assert.equal(await role("final_rationale_pick=shadow", () => draftPick.pickNewDraft(input("胃脘痛3天。", "胃脘痛两周。"), "diagnose")), false);
  assert.deepEqual(lines("decision_role").map(({ point, adopted, reason, why, role: mode }) => ({ point, adopted, reason, why, mode })),
    [{ point: "final_rationale_pick", adopted: false, reason: "not_eligible", why: "unfit_difference", mode: "shadow" }]);
  assert.equal(decided.length, 0);
  await role("final_rationale_pick=shadow", async () => {
    assert.equal(await draftPick.pickNewDraft(input("胃脘痛3天，偶有嗳气。", "胃脘痛3天，嗳气时作。"), "diagnose"), false);
    await waitFor(() => lines("decision_shadow").filter((line) => line.task === "final_rationale_pick").length === 2, "正反两序");
  });
  for (const line of logs.filter((item) => /decision_role/u.test(item))) assert.ok(!HAN.test(line), line);
});

await wait(100);
if (unhandled.length) { failures += 1; print(`✗ 未处理的拒绝：${unhandled.join("；")}`); }
rmSync(scratch, { recursive: true, force: true });
print(`\nr1117-b-decision: ${passed} 通过, ${failures} 失败`);
process.exit(failures ? 1 : 0);
