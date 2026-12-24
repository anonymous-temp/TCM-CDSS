// 第一一六轮 DMB（2026-12-24）：决策模型做第二家复核、闭集挑一项、两稿取一，全部 off / shadow / on 三档，缺省 off。
// 模型全部打桩、不外联。反证记录在 /var/tmp/r1116/reports/DMB.md。
//  A off 档：八个场景发给模型的请求与返回值同改动前（指纹在改动前的代码上录得），且不发决策模型请求。
//  B shadow 档：交付与现行一致、主流程不等影子。
//  C–H 各点 on 档的采纳、否决、没把握、失败回退；I、J 只做影子的两点；K 材料适用判据与三区判定。
// 用法：node --max-old-space-size=2048 scripts/test-r1116-dmb.mjs [--only=A1,B2]
import assert from "node:assert/strict";
import { createJiti } from "jiti";
import {
  SCENARIO_ENV, installFetchStub, requestDigest, runScenarios, runRationale, runBasis, basisProposal, BASIS_OLD, BASIS_NEW,
  herbContent, herbReply, HERB_RECORD, coverageContent, coverageReply, COVERAGE_RECORD, lensContent, lensReply, LENS_RECORD,
  nameReply, NAME_SAMPLE, FUNCTION_REASONING, FUNCTION_PATIENT, functionReply, rationaleRoot,
} from "./lib/r1116-dmb-scenarios.mjs";

const origin = process.cwd();
Object.assign(process.env, SCENARIO_ENV);
delete process.env.CDSS_DECISION_ROLES;
delete process.env.CDSS_DECISION_SHADOW;

const jiti = createJiti(import.meta.url, { alias: { "@": `${origin}/src`, "server-only": `${origin}/node_modules/next/dist/compiled/server-only/empty.js` } });
const lib = (name) => jiti.import(`${origin}/src/lib/${name}.ts`);
const decision = await lib("decision-model.server");
const shadow = await lib("decision-shadow.server");
const caution = await lib("herb-caution-check.server");
const coverage = await lib("m03-method-coverage.server");
const lens = await lib("m03-lens-consistency.server");
const western = await lib("western-name-standard.server");
const review = await lib("final-consistency-review.server");
const functionChoice = await lib("decision-function-choice.server");
const followup = await lib("decision-followup-window.server");
const mainSymptom = await lib("decision-main-symptom.server");
const draftPick = await lib("decision-draft-pick.server");
const secondCheck = await lib("decision-second-check.server");
const unfit = await lib("decision-unfit");
const safety = await lib("diagnosis-safety");
const { normalizeCaseStateInput } = await lib("diagnosis-types");
const { resetSmallTaskMemoForTests } = await lib("small-task-memo.server");
const { resetModelCallMemoForTests } = await lib("model-call-memo.server");

// 改动前（HEAD aafc0741）录得的指纹：八个场景发给模型的请求与返回值。
const BASELINE = {
  herb: "8f7af6268c51e40c", coverage: "fff1c4927360870c", lens: "f4487a8d6b5bd33e", name: "850b25df62c3ac18",
  functions: "19041072e86ae3e1", rationale: "4762cb7e045a98cb", basis: "c247c2b525b2f8ce",
};

const logs = [];
const saved = { log: console.log };
console.info = console.warn = (...args) => { logs.push(args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(" ")); };
const logLines = (kind) => logs.filter((line) => line.startsWith(`[tcm-cdss:telemetry] ${kind} {`)).map((line) => JSON.parse(line.slice(line.indexOf("{"))));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const waitFor = async (predicate, ms = 8_000) => { const until = Date.now() + ms; while (!predicate() && Date.now() < until) await wait(20); assert.ok(predicate(), "等待超时"); };

const only = process.argv.find((item) => item.startsWith("--only="))?.slice(7).split(",");
let failures = 0;
let passed = 0;
const check = async (name, run) => {
  if (only && !only.some((id) => name.startsWith(`${id} `))) return;
  delete process.env.CDSS_DECISION_ROLES;
  delete process.env.CDSS_DECISION_SHADOW;
  process.env.CDSS_DECISION_MODEL = "on"; process.env.CDSS_DECISION_ROLE_DEFAULTS = "off";
  logs.length = 0;
  decision.resetDecisionModelForTests(); shadow.resetDecisionShadowForTests(); resetSmallTaskMemoForTests(); resetModelCallMemoForTests();
  try { await run(); passed += 1; saved.log(`✓ ${name}`); } catch (error) { failures += 1; saved.log(`✗ ${name}\n  ${error instanceof Error ? error.stack || error.message : String(error)}`); }
};

const roles = (value) => { process.env.CDSS_DECISION_ROLES = value; };
const uniform = (question, top, share = 0.97) => {
  const keys = Object.keys(question.criteria);
  return Object.fromEntries(keys.map((key) => [key, key === top ? share : (1 - share) / (keys.length - 1)]));
};
const chatCalls = (calls) => calls.filter((call) => call.kind === "chat");
const decisionCalls = (calls) => calls.filter((call) => call.kind === "decision");
const qwen = (calls) => chatCalls(calls).filter((call) => call.model === "qwen3.8-flash");

// ── A off ─────────────────────────────────────────────────────────────────

await check("A1 缺省（没配角色）：八个场景的请求与返回值同改动前，不发决策模型请求", async () => {
  const results = await runScenarios(lib, {});
  for (const [name, { result, calls }] of Object.entries(results)) {
    assert.equal(requestDigest(calls, result), BASELINE[name], `${name} 与改动前不一致`);
    assert.equal(decisionCalls(calls).length, 0, `${name} 发了决策模型请求`);
  }
});

await check("A2 显式配成 off：同样逐字节一致", async () => {
  roles(["herb_caution_second", "method_coverage_verify", "lens_consistency_verify", "western_name_standard_second",
    "final_function_choice", "final_rationale_pick", "western_basis_pick", "followup_window_tier", "main_symptom_coverage_risk"]
    .map((name) => `${name}=off`).join(","));
  process.env.CDSS_DECISION_SHADOW = "on";
  const results = await runScenarios(lib, {}, ["coverage", "lens", "name", "functions", "rationale", "basis"]);
  for (const [name, { result, calls }] of Object.entries(results)) {
    assert.equal(requestDigest(calls, result), BASELINE[name], `${name} 与改动前不一致`);
    assert.equal(decisionCalls(calls).length, 0, `${name} 发了决策模型请求`);
  }
});

// ── B shadow ──────────────────────────────────────────────────────────────

const ALL_SHADOW = "herb_caution_second=shadow,method_coverage_verify=shadow,lens_consistency_verify=shadow,western_name_standard_second=shadow,final_function_choice=shadow,final_rationale_pick=shadow,western_basis_pick=shadow";

await check("B1 shadow 档：交付与改动前一致，决策模型另问一次（主流程请求不变）", async () => {
  process.env.CDSS_DECISION_SHADOW = "on";
  roles(ALL_SHADOW);
  const results = await runScenarios(lib, { decision: (_, question) => uniform(question, Object.keys(question.criteria)[0]) });
  // 影子只发不等，请求可能落到下一个场景的桩上，所以按遥测点名核对，不按场景数请求。
  const expected = ["method_coverage_verify", "lens_consistency_verify", "western_name_standard_second", "final_function_choice", "final_rationale_pick", "western_basis_pick", "herb_caution_second"];
  await waitFor(() => expected.every((task) => logLines("decision_shadow").some((line) => line.task === task)));
  for (const [name, { result, calls }] of Object.entries(results)) {
    const chat = chatCalls(calls);
    assert.equal(requestDigest(chat, result), BASELINE[name], `${name} shadow 档改了主流程`);
  }
  const tasks = new Set(logLines("decision_shadow").map((line) => line.task));
  for (const task of expected) {
    assert.ok(tasks.has(task), `缺影子遥测 ${task}`);
  }
});

await check("B2 shadow 档只发不等：决策模型 3 秒才答，现行结论照常返回", async () => {
  process.env.CDSS_DECISION_SHADOW = "on";
  roles(ALL_SHADOW);
  const started = Date.now();
  const results = await runScenarios(lib, { delay: (call) => (call.kind === "decision" ? 3_000 : 0), decision: (_, question) => uniform(question, Object.keys(question.criteria)[0]) });
  assert.ok(Date.now() - started < 2_500, `影子拖慢了主流程：${Date.now() - started}ms`);
  assert.equal(Object.keys(results).length, 7);
});

// ── C 使用注意第二家 ──────────────────────────────────────────────────────

const herbOn = async ({ decisionReply, chat = herbReply(), content = herbContent(), record = HERB_RECORD, delay } = {}) => {
  roles("herb_caution_second=on");
  const calls = installFetchStub({ chat, decision: decisionReply, delay });
  const hits = await caution.checkHerbCautions(content, { recordText: record });
  return { hits, calls };
};

await check("C1 高把握「明确存在」：不等第二家，结论沿用第一家摘录", async () => {
  const started = Date.now();
  const { hits, calls } = await herbOn({
    decisionReply: (_, question) => uniform(question, "present"),
    delay: (call) => (call.model === "qwen3.8-flash" ? 4_000 : 0),
  });
  assert.ok(Date.now() - started < 3_000, `等了第二家 ${Date.now() - started}ms`);
  assert.ok(hits.length >= 1);
  assert.ok(hits.every((hit) => hit.quote === "食少便溏"));
  assert.ok(decisionCalls(calls).length >= 1);
});

await check("C2 高把握「明确不存在」：第二家说适用也不采纳", async () => {
  const { hits } = await herbOn({ decisionReply: (_, question) => uniform(question, "absent") });
  assert.equal(hits.length, 0);
});

await check("C3 否决门槛比采纳高：absent 0.87 算没把握，仍由第二家定", async () => {
  const { hits } = await herbOn({ decisionReply: (_, question) => uniform(question, "absent", 0.87) });
  assert.ok(hits.length >= 1, "absent 0.87 不该直接否决");
});

await check("C4 没把握与决策模型失败：回到第二家的结论", async () => {
  for (const reply of [(_, question) => uniform(question, "unclear"), () => "fail"]) {
    decision.resetDecisionModelForTests(); resetSmallTaskMemoForTests();
    const yes = await herbOn({ decisionReply: reply });
    assert.ok(yes.hits.length >= 1);
    const no = await herbOn({ decisionReply: reply, chat: herbReply({ second: "none" }) });
    assert.equal(no.hits.length, 0, "第二家说不适用时应照第二家");
  }
});

await check("C5 数值、人群条目不问决策模型；材料只给病历与条款，不带第一家摘录", async () => {
  const { calls } = await herbOn({ decisionReply: (_, question) => uniform(question, "present"), content: herbContent(["大黄", "黄连"]) });
  const asked = decisionCalls(calls);
  assert.ok(asked.length >= 1);
  for (const call of asked) {
    assert.deepEqual(Object.keys(call.body.state).sort(), ["条款原文", "病历", "限制条件"].sort());
    assert.ok(!/孕|哺乳|月经|岁/u.test(call.body.state.限制条件 + call.body.state.条款原文), "人群条目不该问");
  }
  assert.ok(logLines("decision_role").some((line) => line.point === "herb_caution_second" && line.reason === "not_eligible"), "人群条目应记为不适用");
});

await check("C6 on 档不再发第二家对照影子", async () => {
  process.env.CDSS_DECISION_SHADOW = "on";
  await herbOn({ decisionReply: (_, question) => uniform(question, "present") });
  await wait(200);
  assert.equal(logLines("decision_shadow").length, 0);
});

// ── D 治法覆盖复核 ────────────────────────────────────────────────────────

const coverageOn = async (decisionReply, chat = coverageReply()) => {
  roles("method_coverage_verify=on");
  const calls = installFetchStub({ chat, decision: decisionReply });
  const content = await coverage.completeMethodCoverage(coverageContent, { recordText: COVERAGE_RECORD, chiefComplaint: "咳嗽3天" });
  return { method: JSON.parse(content).therapy.overallMethod, calls };
};
const verifyCalls = (calls) => qwen(calls).filter((call) => /默认答 true/u.test(call.body.messages[0].content));

await check("D1 高把握有依据：补上这一项，不问第二家", async () => {
  const { method, calls } = await coverageOn((_, question) => uniform(question, "present"));
  assert.match(method, /燥湿化痰/u);
  assert.equal(verifyCalls(calls).length, 0);
});

await check("D2 高把握没有依据：决策模型不单独否（判题里它说没有的两条都错了），仍问原来的第二家，由它定", async () => {
  const { method, calls } = await coverageOn((_, question) => uniform(question, "absent"), coverageReply({ verify: false }));
  assert.doesNotMatch(method, /燥湿化痰/u);
  assert.ok(verifyCalls(calls).filter((call) => call.model === "qwen3.8-flash").length >= 1, "要问千问");
  decision.resetDecisionModelForTests(); resetSmallTaskMemoForTests();
  const kept = await coverageOn((_, question) => uniform(question, "absent"), coverageReply({ verify: true }));
  assert.match(kept.method, /燥湿化痰/u, "第二家说有就补上");
});

await check("D3 没把握与失败：问第二家；材料不带提名方的理由与摘录", async () => {
  const unsure = await coverageOn((_, question) => uniform(question, "weak", 0.6));
  assert.match(unsure.method, /燥湿化痰/u);
  assert.ok(verifyCalls(unsure.calls).length > 0);
  assert.deepEqual(Object.keys(decisionCalls(unsure.calls)[0].body.state).sort(), ["拟补治法", "病历", "证型"].sort());
  decision.resetDecisionModelForTests(); resetSmallTaskMemoForTests();
  const failed = await coverageOn(() => "fail", coverageReply({ verify: false }));
  assert.doesNotMatch(failed.method, /燥湿化痰/u, "失败时应照第二家（不补）");
});

// ── E 流派视角复核 ────────────────────────────────────────────────────────

const lensOn = async (decisionReply, chat = lensReply()) => {
  roles("lens_consistency_verify=on");
  const calls = installFetchStub({ chat, decision: decisionReply });
  const content = await lens.checkLineageLensInContent(lensContent, { recordText: LENS_RECORD, lineage: "warm-disease" });
  return { rationale: JSON.parse(content).overview.tcmDiagnosticRationale, calls };
};

await check("E1 高把握直接反驳：删那一分句，不问第二家", async () => {
  const { rationale, calls } = await lensOn((_, question) => uniform(question, "contradicts"), lensReply({ verify: false }));
  assert.doesNotMatch(rationale, /津液未伤/u);
  assert.equal(qwen(calls).length, 0);
});

await check("E2 高把握不反驳：不删，第二家说 true 也不删", async () => {
  const { rationale } = await lensOn((_, question) => uniform(question, "consistent"));
  assert.match(rationale, /津液未伤/u);
});

await check("E3 没把握与失败：问第二家", async () => {
  const unsure = await lensOn((_, question) => uniform(question, "partial", 0.6));
  assert.doesNotMatch(unsure.rationale, /津液未伤/u);
  assert.ok(qwen(unsure.calls).length > 0);
  decision.resetDecisionModelForTests(); resetSmallTaskMemoForTests();
  const failed = await lensOn(() => "fail", lensReply({ verify: false }));
  assert.match(failed.rationale, /津液未伤/u);
});

// ── F 西医规范名第二家 ────────────────────────────────────────────────────

const nameOn = async (decisionReply, chat = nameReply({ second: "other" }), name = NAME_SAMPLE, delay) => {
  roles("western_name_standard_second=on");
  const calls = installFetchStub({ chat, decision: decisionReply, delay });
  return { result: await western.standardIcdSynonym(name), calls };
};

await check("F1 高把握同一种病：采纳第一家，不等第二家", async () => {
  const started = Date.now();
  const { result } = await nameOn((_, question) => uniform(question, "same"), nameReply({ second: "other" }), NAME_SAMPLE, (call) => (call.model === "qwen3.8-flash" ? 4_000 : 0));
  assert.equal(result, "胃肠功能紊乱");
  assert.ok(Date.now() - started < 3_000);
});

await check("F2 高把握不是同一种病：不改名，第二家同意也不改", async () => {
  const { result } = await nameOn((_, question) => uniform(question, "different"), nameReply({ second: "same" }));
  assert.equal(result, undefined);
});

await check("F3 没把握与失败：两家各挑且一致才改；分级分型病名不问决策模型", async () => {
  assert.equal((await nameOn((_, question) => uniform(question, "scope", 0.6), nameReply())).result, "胃肠功能紊乱");
  decision.resetDecisionModelForTests(); resetSmallTaskMemoForTests();
  assert.equal((await nameOn(() => "fail")).result, undefined);
  decision.resetDecisionModelForTests(); resetSmallTaskMemoForTests();
  const graded = await nameOn((_, question) => uniform(question, "same"), nameReply(), "功能性胃肠紊乱II期");
  assert.equal(decisionCalls(graded.calls).length, 0);
});

await check("F4 第一家没挑出：直接不改，不问决策模型", async () => {
  const { result, calls } = await nameOn((_, question) => uniform(question, "same"), () => ({ same: null }));
  assert.equal(result, undefined);
  assert.equal(decisionCalls(calls).length, 0);
});

// ── G 终表功效挑句 ────────────────────────────────────────────────────────

const functionsOn = async (decisionReply, delay) => {
  roles("final_function_choice=on");
  const calls = installFetchStub({ chat: functionReply(), decision: decisionReply, delay });
  const map = await review.selectFinalHerbFunctions(structuredClone(FUNCTION_REASONING), FUNCTION_PATIENT);
  return { map: Object.fromEntries(map), calls };
};
const askedHerbs = (calls) => chatCalls(calls).map((call) => JSON.parse(call.body.messages.at(-1).content).herbs.map((herb) => herb.name));
const clauseKey = (question, text) => Object.entries(question.criteria).find(([, value]) => value === text)[0];

await check("G1 全部高把握：采用所选分句，不再问小任务", async () => {
  const { map, calls } = await functionsOn((state, question) => uniform(question, clauseKey(question, state.药名 === "柴胡" ? "疏肝解郁" : "柔肝止痛")));
  assert.deepEqual(map, { 柴胡: "疏肝解郁", 白芍: "柔肝止痛" });
  assert.equal(chatCalls(calls).length, 0);
  assert.equal(decisionCalls(calls).length, 2);
});

await check("G2 一味没把握或选「都不贴合」：小任务只问那一味，另一味用决策模型的", async () => {
  for (const [weak, share] of [["none", 0.95], [null, 0.6]]) {
    decision.resetDecisionModelForTests(); resetSmallTaskMemoForTests(); resetModelCallMemoForTests();
    const { map, calls } = await functionsOn((state, question) => (state.药名 === "白芍"
      ? uniform(question, weak || clauseKey(question, "柔肝止痛"), share)
      : uniform(question, clauseKey(question, "疏肝解郁"))));
    assert.deepEqual(askedHerbs(calls), [["白芍"]]);
    assert.equal(map.柴胡, "疏肝解郁");
    assert.equal(map.白芍, "柔肝止痛");
  }
});

await check("G3 决策模型全部失败或超时：小任务请求与 off 档逐字节一致，且不多等", async () => {
  const failed = await functionsOn(() => "fail");
  assert.equal(requestDigest(chatCalls(failed.calls), Object.entries(failed.map)), BASELINE.functions);
  decision.resetDecisionModelForTests(); resetSmallTaskMemoForTests(); resetModelCallMemoForTests();
  const started = Date.now();
  const slow = await functionsOn((_, question) => uniform(question, "c1"), (call) => (call.kind === "decision" ? 2_900 : 0));
  assert.ok(Date.now() - started < 2_600, `超过等待上限 ${Date.now() - started}ms`);
  assert.deepEqual(askedHerbs(slow.calls), [["柴胡", "白芍"]]);
});

await check("G4 材料不带方义、病机靶点与小任务文字；选项是该药分句加「都不贴合」，毒性标识不作选项", async () => {
  const { calls } = await functionsOn((_, question) => uniform(question, "c1"));
  for (const call of decisionCalls(calls)) {
    const state = JSON.stringify(call.body.state);
    assert.ok(!state.includes("柴胡疏肝解郁，白芍柔肝") && !state.includes("肝体失养") && !state.includes("肝郁气滞\""), "带进了生成模型写的话");
    assert.deepEqual(Object.keys(call.body.state).sort(), ["治法", "病历", "病名", "药名", "角色", "证型"].sort());
    const values = Object.values(call.body.questions.q.criteria);
    assert.ok(values.at(-1).includes("都不贴合"));
  }
  const toxic = functionChoice.functionChoiceAsk({ name: "半夏", role: "臣", sources: [
    { id: "a", text: "燥湿化痰" }, { id: "b", text: "有毒" },
  ] }, { disease: "咳嗽", syndrome: "痰湿蕴肺证", therapy: "燥湿化痰", recordText: "咳嗽" }, {});
  assert.deepEqual(toxic.clauses.map((clause) => clause.text), ["燥湿化痰"]);
});

await check("G5 分句超过六条、含孕产人群分句的药不问", async () => {
  const many = { name: "黄芪", role: "君", sources: Array.from({ length: 7 }, (_, index) => ({ id: String(index), text: `功效${"甲乙丙丁戊己庚"[index]}` })) };
  const context = { disease: "虚劳", syndrome: "气虚证", therapy: "补气", recordText: "乏力" };
  assert.equal(functionChoice.functionChoiceAsk(many, context, {}), undefined);
  assert.ok(functionChoice.functionChoiceAsk({ ...many, sources: many.sources.slice(0, 6) }, context, {}));
  assert.equal(functionChoice.functionChoiceAsk({ name: "某药", role: "臣", sources: [{ id: "x", text: "月经不调" }] }, context, {}), undefined);
});

// ── H 定稿依据两稿取一 ────────────────────────────────────────────────────

const isNew = (text) => text.includes("合看心神仍难濡养");
const preferNew = (state, question) => uniform(question, isNew(state.甲稿) ? "jia" : "yi", 0.9);
const rationaleOn = async ({ reply = preferNew, outline = { soft: true }, claim } = {}) => {
  roles("final_rationale_pick=on");
  const calls = installFetchStub({ chat: () => "fail", decision: reply });
  const run = await runRationale(lib, { outline, claim });
  return { ...run, calls };
};

await check("H1 软原因被拒、决策模型正反两序都选新稿：采纳新稿，正反两序各问一次", async () => {
  const { pair, claims, calls } = await rationaleOn();
  assert.ok(pair && isNew(pair.tcmDiagnosticRationale), "应采纳新稿");
  assert.equal(claims, 1);
  const asked = decisionCalls(calls);
  assert.equal(asked.length, 2);
  const [first, second] = asked.map((call) => call.body.state);
  assert.equal(first.甲稿, second.乙稿);
  assert.equal(first.乙稿, second.甲稿);
});

await check("H2 两序不一致、平均不够高、失败：沿用旧稿", async () => {
  for (const reply of [(_, question) => uniform(question, "jia", 0.9), (state, question) => uniform(question, isNew(state.甲稿) ? "jia" : "yi", 0.6),
    (_, question) => uniform(question, "same"), () => "fail"]) {
    decision.resetDecisionModelForTests(); resetModelCallMemoForTests();
    const { pair, claims } = await rationaleOn({ reply });
    assert.equal(pair, null);
    assert.equal(claims, 0, "不采纳时不该跑核对");
  }
});

await check("H3 硬原因（证名不符、内部用语）不问决策模型", async () => {
  for (const outline of [{ soft: true, hard: "syndrome" }, { soft: true, extraY: "按模型输出，心神难安。" }, { soft: true, extraY: "亦见心肾不交证之象，心火偏扰。" }]) {
    decision.resetDecisionModelForTests(); resetModelCallMemoForTests();
    const { pair, calls } = await rationaleOn({ outline });
    assert.equal(pair, null);
    assert.equal(decisionCalls(calls).length, 0, "硬原因不该评选");
  }
});

await check("H4 选中新稿后，病历事实核对做不成或删改出新的硬伤：仍沿用旧稿", async () => {
  const unavailable = await rationaleOn({ claim: () => undefined });
  assert.equal(unavailable.pair, null, "核对没做成不该采纳");
  decision.resetDecisionModelForTests(); resetModelCallMemoForTests();
  const removed = await rationaleOn({ claim: () => [{ field: "tcmDiagnosticRationale", span: "故属心血虚证" }] });
  assert.equal(removed.pair, null, "删掉定稿证名后应沿用旧稿");
  decision.resetDecisionModelForTests(); resetModelCallMemoForTests();
  const harmless = await rationaleOn({ claim: () => [{ field: "tcmDiagnosticRationale", span: "舌质与血少相应" }] });
  assert.ok(harmless.pair && !harmless.pair.tcmDiagnosticRationale.includes("舌质与血少相应"), "无害删改后仍应采纳新稿");
});

await check("H5 合格首稿不问决策模型", async () => {
  const { pair, calls } = await rationaleOn({ outline: {} });
  assert.ok(pair);
  assert.equal(decisionCalls(calls).length, 0);
});

await check("H6 两稿数值不同不问决策模型", async () => {
  assert.equal(draftPick.draftPickEligible({ point: "final_rationale_pick", facts: {}, oldDraft: "胃脘痛3天。", newDraft: "胃脘痛两周。" }), false);
  assert.equal(draftPick.draftPickEligible({ point: "final_rationale_pick", facts: {}, oldDraft: "胃脘痛3天，偶有嗳气。", newDraft: "胃脘痛3天，嗳气时作。" }), true);
});

// ── I 西医依据两稿取一 ────────────────────────────────────────────────────

const isNewBasis = (text) => text.includes("病因尚需进一步明确");
const preferNewBasis = (state, question) => uniform(question, isNewBasis(state.甲稿) ? "jia" : "yi", 0.9);
const basisOn = async ({ reply = preferNewBasis, proposal, claim, record } = {}) => {
  roles("western_basis_pick=on");
  const calls = installFetchStub({ chat: () => "fail", decision: reply });
  return { ...(await runBasis(lib, { proposal, claim, record })), calls };
};

await check("I1 软原因被拒、两序都选新稿：采用新依据并过病历事实核对", async () => {
  const run = await basisOn();
  assert.equal(run.rationale, BASIS_NEW);
  assert.equal(run.claims, 1);
  assert.equal(decisionCalls(run.calls).length, 2);
});

await check("I2 两序不一致或失败：沿用模型原句", async () => {
  for (const reply of [(_, question) => uniform(question, "jia", 0.9), () => "fail"]) {
    decision.resetDecisionModelForTests(); resetModelCallMemoForTests();
    assert.equal((await basisOn({ reply })).rationale, BASIS_OLD);
  }
});

await check("I3 硬原因（提到中医证候、病历没有的数字、矛盾确立）不评选", async () => {
  for (const text of ["本例以起身时头晕乏力为主，属气血两虚证所致，病因尚需进一步明确，需排除贫血。", "本例以起身时头晕并乏力为主，血红蛋白80g，病因尚需进一步明确。"]) {
    decision.resetDecisionModelForTests();
    const run = await basisOn({ proposal: basisProposal({ text }) });
    assert.equal(run.rationale, BASIS_OLD);
    assert.equal(decisionCalls(run.calls).length, 0, text);
  }
});

await check("I4 选中后病历事实核对删到过短：沿用旧依据", async () => {
  const run = await basisOn({ claim: async () => [{ field: "primary.clinicalRationale", span: BASIS_NEW.slice(5, 40) }] });
  assert.equal(run.claims, 1);
  assert.equal(run.rationale, BASIS_OLD);
});

// ── J 复诊时限（只做影子） ─────────────────────────────────────────────────

const followupState = (window, condition = "间质性膀胱炎") => normalizeCaseStateInput({
  patient: { age: 45, sex: "女" }, chiefComplaint: "尿频2周",
  symptoms: { presentHistory: "尿频尿急2周，尿中带血，无发热。" },
  clinicalFacts: {
    semanticStatus: "checked", reviewStatus: "single_pass", redFlags: [],
    disposition: { setting: "urgent_specialist", mustNotMiss: [{ condition, plausibility: "likely", evidenceQuotes: ["尿中带血"], timeWindow: window }], rationale: "x" },
  },
});

await check("J1 影子：指南表里没有的情况另问一次，current 是事实模型的档；现行结果不变", async () => {
  process.env.CDSS_DECISION_SHADOW = "on";
  roles("followup_window_tier=shadow");
  const calls = installFetchStub({ decision: (_, question) => uniform(question, "within_24h") });
  const state = followupState("within_3d");
  state.clinicalFacts = followupState("within_3d").clinicalFacts;
  const before = JSON.stringify(safety.priorityEvaluationFollowupTarget(state) ?? null);
  followup.shadowFollowupWindow(state);
  const followupLines = () => logLines("decision_shadow").filter((line) => line.task === "followup_window_tier");
  await waitFor(() => followupLines().length > 0);
  const [line] = followupLines();
  assert.equal(line.current, "within_3d");
  assert.equal(line.top, "within_24h");
  const asked = () => decisionCalls(calls).find((call) => call.body.state.要排除的情况 !== undefined);
  assert.equal(asked().body.state.要排除的情况, "间质性膀胱炎");
  assert.equal(JSON.stringify(safety.priorityEvaluationFollowupTarget(state) ?? null), before);
});

await check("J2 指南表里有的情况、off 档：一次不问；配成 on 也只做影子", async () => {
  process.env.CDSS_DECISION_SHADOW = "on";
  const covered = safety.guidelineEvaluationWindow("短暂性脑缺血发作");
  assert.ok(covered, "指南表应有短暂性脑缺血发作");
  let calls = installFetchStub({ decision: (_, question) => uniform(question, "within_24h") });
  roles("followup_window_tier=shadow");
  followup.shadowFollowupWindow(followupState("within_3d", "短暂性脑缺血发作"));
  roles("followup_window_tier=off");
  followup.shadowFollowupWindow(followupState("within_3d"));
  await wait(200);
  assert.equal(calls.length, 0);
  roles("followup_window_tier=on");
  const before = JSON.stringify(safety.priorityEvaluationFollowupTarget(followupState("within_3d")) ?? null);
  followup.shadowFollowupWindow(followupState("within_3d"));
  await waitFor(() => logLines("decision_shadow").some((line) => line.task === "followup_window_tier"));
  assert.equal(JSON.stringify(safety.priorityEvaluationFollowupTarget(followupState("within_3d")) ?? null), before);
});

// ── K 主诉症状有没有药管（只做影子） ───────────────────────────────────────

const finalContent = `<!-- DIAGNOSIS_JSON_START -->\n${JSON.stringify({
  ...rationaleRoot(), stage: "prescribe",
  formula: {
    candidates: [{ name: "二陈汤", positioning: "首选", herbs: ["陈皮", "半夏"].map((name) => ({ name, dose: "9g", role: "臣", function: "化痰", targetPathogenesis: "痰湿", prescriptionRole: "化痰" })), formulaAnalysis: "燥湿化痰。", decoction: { doseCount: "7剂", method: "水煎", course: "7天", followUpNode: "7天后", dosesPerDay: 1, administrationTimesPerDay: 2 } }],
    modifications: [{ action: "加", herbName: "杏仁", trigger: "本例已见胸闷", doseOrHandling: "9g", reason: "宣肺", targetPathogenesis: "痰气壅肺", riskNote: "无", evidence: { evidenceLevel: "model_inference", source: "本例资料", confidence: "中" } }],
  },
})}\n<!-- DIAGNOSIS_JSON_END -->`;

await check("K1 影子：逐个主诉症状问有没有药管，current 按最终加减行记，材料只有症状主诉药味", async () => {
  process.env.CDSS_DECISION_SHADOW = "on";
  roles("main_symptom_coverage_risk=shadow");
  const calls = installFetchStub({ decision: (_, question) => uniform(question, "none") });
  assert.deepEqual(mainSymptom.firstPassHerbNames(finalContent), ["陈皮", "半夏"]);
  mainSymptom.shadowMainSymptomCoverage({ chiefComplaint: "咳嗽3天，胸闷", firstPassHerbs: ["陈皮", "半夏"], finalContent });
  const symptomLines = () => logLines("decision_shadow").filter((line) => line.task === "main_symptom_coverage_risk");
  await waitFor(() => symptomLines().length >= 2);
  const lines = symptomLines();
  assert.deepEqual(lines.map((line) => line.current).sort(), ["added", "not_added"]);
  const symptomCall = decisionCalls(calls).find((call) => call.body.state.症状 !== undefined);
  assert.deepEqual(Object.keys(symptomCall.body.state).sort(), ["主诉", "症状", "药味"].sort());
});

await check("K2 off 档、首轮没有药味：一次不问", async () => {
  process.env.CDSS_DECISION_SHADOW = "on";
  const calls = installFetchStub({ decision: (_, question) => uniform(question, "none") });
  mainSymptom.shadowMainSymptomCoverage({ chiefComplaint: "咳嗽3天", firstPassHerbs: ["陈皮"], finalContent });
  roles("main_symptom_coverage_risk=shadow");
  mainSymptom.shadowMainSymptomCoverage({ chiefComplaint: "咳嗽3天", firstPassHerbs: [], finalContent });
  await wait(200);
  assert.equal(calls.length, 0);
});

// ── L 判据 ────────────────────────────────────────────────────────────────

await check("L1 数值、年龄、孕产、肝肾功能与指标、病程一律不给决策模型；证候症状类照给", async () => {
  for (const text of ["血糖升高", "肝肾功能不全者慎用", "孕妇禁用", "小儿慎用", "老年人慎用", "超过3天", "两周以上", "月经期慎用"]) assert.equal(unfit.decisionUnfitText(text), true, text);
  for (const text of ["脾胃虚寒者忌用", "阴虚津伤者慎用", "肝肾阴虚证", "燥湿化痰", "气滞痰多"]) assert.equal(unfit.decisionUnfitText(text), false, text);
});

await check("L2 三区判定：多道原子题成立取较小、不成立取较大；缺一题即没把握", async () => {
  const thresholds = { confirmMin: 0.85, rejectMin: 0.85 };
  const verdict = (...answers) => secondCheck.decisionVerdict(answers, ["yes"], ["no"], thresholds);
  assert.equal(verdict({ yes: 0.9, no: 0.05 }, { yes: 0.95, no: 0 }), true);
  assert.equal(verdict({ yes: 0.9, no: 0.05 }, { yes: 0.6, no: 0 }), undefined);
  assert.equal(verdict({ yes: 0.9, no: 0.05 }, { yes: 0.05, no: 0.9 }), false);
  assert.equal(verdict({ yes: 0.9, no: 0.05 }, undefined), undefined);
  assert.equal(verdict(), undefined);
});

await check("L3 on 档每次记遥测 decision_role（点名、采用与否），不带病历文字", async () => {
  await coverageOn((_, question) => uniform(question, "present"));
  const lines = logLines("decision_role");
  assert.ok(lines.length > 0);
  assert.ok(lines.every((line) => line.point === "method_coverage_verify" && typeof line.adopted === "boolean"));
  assert.ok(!logs.join("\n").includes("量多易咯"), "病历文字进了日志");
});

process.on("exit", () => saved.log(`\n${passed} passed, ${failures} failed`));
if (failures) process.exitCode = 1;
