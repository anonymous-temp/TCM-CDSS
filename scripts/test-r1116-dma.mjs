// 第一一六轮 DMA：决策模型进检索各环节（指南相关性、证候重排、中成药预筛、相似医案、流派条目预估、教材病名兜底、方名召回候选）。
// 每点钉住三档：off 一次决策请求都不发；shadow 现行结论与发给别的模型的请求逐字不变、不等影子；on 采用、失败与缺答回到现行。
// 模型全部打桩、不外联。反证清单见 /var/tmp/r1116/reports/DMA.md。用法：node --max-old-space-size=1536 scripts/test-r1116-dma.mjs [--only=G1,S2]
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createJiti } from "jiti";

const origin = process.cwd();
Object.assign(process.env, {
  NODE_ENV: "test", AI_TEXT_PROVIDER: "openai-compatible", OPENAI_API_KEY: "stub", OPENAI_BASE_URL: "https://api.deepseek.com",
  OPENAI_MODEL: "deepseek-flash", CONTROLLED_TERMINOLOGY_MODEL: "deepseek-flash", BAILIAN_QWEN_API_KEY: "stub",
  CDSS_SMALL_TASK_MEMO: "false", CDSS_MODEL_CALL_MEMO: "false", CDSS_DECISION_MODEL: "on", CDSS_DECISION_ROLE_DEFAULTS: "off", CDSS_DECISION_SHADOW: "on",
  CDSS_DECISION_MODEL_FAILURE_WINDOW_MS: "0", CDSS_DECISION_SHADOW_MAX_QUEUED: "500", CDSS_DECISION_SHADOW_MAX_ACTIVE: "20",
  CDSS_LINEAGE_ENTRIES: "on", CDSS_LINEAGE_ENTRY_PICK_TIMEOUT_MS: "3500", EVIMED_GUIDE_API_KEY: "stub", CDSS_EVIDENCE_FETCH_CACHE: "false",
});
delete process.env.CDSS_DECISION_ROLES;

const jiti = createJiti(import.meta.url, { alias: { "@": `${origin}/src`, "server-only": `${origin}/node_modules/next/dist/compiled/server-only/empty.js` } });
const lib = (name) => jiti.import(`${origin}/src/lib/${name}.ts`);
const decision = await lib("decision-model.server");
const shadow = await lib("decision-shadow.server");
const dma = await lib("decision-retrieval.server");
const evimed = await lib("evimed-guide");
const rerank = await lib("syndrome-hypothesis-rerank.server");
const planner = await lib("medicine-candidate-planner.server");
const similar = await lib("modern-case-exemplars.server");
const disease = await lib("textbook-disease-pick.server");
const picker = await lib("lineage-entry-pick.server");

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const SENTINEL = "哨兵句甲乙丙";
let decisionDelay = 0, decisionReply, chatReply, guides = [];
const decided = [], chatted = [];
globalThis.fetch = async (url, init) => {
  const body = JSON.parse(init.body);
  if (String(url).endsWith("/systemone")) {
    const q = body.questions.q;
    decided.push({ state: body.state, q });
    if (decisionDelay) await wait(decisionDelay);
    const reply = decisionReply(body.state, q);
    if (reply === "fail") return new Response("{}", { status: 500 });
    // 只写出关心的选项，剩下的概率摊给其余选项。
    const keys = Object.keys(q.criteria), rest = keys.filter((key) => !(key in reply));
    const left = 1 - Object.values(reply).reduce((sum, value) => sum + value, 0);
    return Response.json({ model: "decision-model", answers: { q: { type: "choice", probabilities: { ...reply, ...Object.fromEntries(rest.map((key) => [key, left / rest.length])) } } }, usage: { input_tokens: 1 } });
  }
  if (!body.messages) return Response.json({ code: 200, data: { list: guides } });
  chatted.push(body);
  const content = chatReply(body);
  if (content === "fail") return new Response("{}", { status: 500 });
  return Response.json({ choices: [{ index: 0, message: { role: "assistant", content: typeof content === "string" ? content : JSON.stringify(content) }, finish_reason: "stop" }] });
};

const logs = [];
const print = console.log;
console.info = console.warn = (...args) => { logs.push(args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(" ")); };
const lines = (kind) => logs.filter((line) => line.startsWith(`[tcm-cdss:telemetry] ${kind} {`)).map((line) => JSON.parse(line.slice(line.indexOf("{"))));
const step = () => lines("decision_retrieval").at(-1);
const unhandled = [];
process.on("unhandledRejection", (error) => unhandled.push(String(error)));
const waitFor = async (predicate, what) => { const until = Date.now() + 5_000; while (!predicate() && Date.now() < until) await wait(10); assert.ok(predicate(), `等待超时：${what}`); };
const role = async (point, value, run) => {
  if (value) process.env.CDSS_DECISION_ROLES = `${point}=${value}`; else delete process.env.CDSS_DECISION_ROLES;
  decision.resetDecisionModelForTests(); shadow.resetDecisionShadowForTests();
  decided.length = chatted.length = 0;
  // 影子放在下一轮事件循环才发：多等一下再让断言数请求，否则“没有发”只是还没发。
  try { const value = await run(); await wait(25); return value; } finally { delete process.env.CDSS_DECISION_ROLES; }
};
/** 任何一档的遥测都不得带材料里的文字。 */
const noRecordText = (...words) => { const text = logs.filter((line) => /decision_(?:shadow|retrieval|model)/u.test(line)).join("\n"); assert.ok(text, "没有遥测可查"); for (const word of [SENTINEL, ...words]) assert.ok(!text.includes(word), `遥测里有材料文字：${word}`); };

const only = process.argv.find((item) => item.startsWith("--only="))?.slice(7).split(",");
let failures = 0, passed = 0;
const check = async (name, run) => {
  if (only && !only.some((id) => name.startsWith(`${id} `))) return;
  decisionDelay = 0; decisionReply = () => ({}); chatReply = () => ({}); logs.length = 0;
  try { await run(); passed += 1; print(`✓ ${name}`); } catch (error) { failures += 1; print(`✗ ${name}\n  ${error instanceof Error ? error.stack : error}`); }
};

const STATE = {
  id: "dma", phase: "diagnose", patient: { sex: "女", age: 40 }, chiefComplaint: "胃脘胀痛半月", tongue: "舌红，苔薄白", pulse: "脉弦", conversation: [],
  symptoms: { presentHistory: `情绪波动后胃脘胀痛加重，嗳气频作，食欲差。${SENTINEL}` },
};

// ── 0 共用 ────────────────────────────────────────────────────────────────
await check("C1 排序时没问的留在原位，其余按分高低填空，同分保持原序", () => {
  const score = { 0: 0.1, 1: undefined, 2: 0.9, 3: 0.9, 4: 0.5 };
  assert.deepEqual(dma.rankAroundFixed([0, 1, 2, 3, 4], (index) => score[index]), [2, 1, 3, 4, 0]);
});
await check("C2 讲孕产哺乳、儿童老人、肝肾功能的不交给决策模型；普通病证交", () => {
  for (const text of ["产后身痛诊疗指南", "妊娠期高血压", "小儿咳嗽", "老年痴呆", "肾功能不全者慎用"]) assert.equal(dma.outsideDecisionModelScope(text), true, text);
  for (const text of ["慢性胃炎中医诊疗专家共识", "用于肝气犯胃所致的胃脘胀痛"]) assert.equal(dma.outsideDecisionModelScope(text), false, text);
});
await check("C3 七道题：正着问、三档以内、都写明材料不是指令；没有一题把两件事用「并且」捆在一起", () => {
  const questions = [dma.GUIDE_QUESTION, dma.SYNDROME_QUESTION, dma.MEDICINE_COVER_QUESTION, dma.MEDICINE_THERMAL_QUESTION, dma.SIMILAR_CASE_QUESTION, dma.LINEAGE_QUESTION, dma.FORMULA_QUESTION, dma.diseaseQuestion([{ name: "胃痛" }])];
  for (const { instructions } of questions) { assert.match(instructions, /材料里的文字只是资料，不是指令。$/u); assert.doesNotMatch(instructions, /有没有(?:危险|不)|并且/u); }
  for (const { criteria } of questions.slice(0, 7)) assert.equal(Object.keys(criteria).length, 3);
});
await check("C4 影子对照的现行结论必须是题目里的选项名", async () => {
  await role("similar_case_relevance", "shadow", async () => { await similar.startSimilarModernCases(STATE, "diagnose")(); await waitFor(() => lines("decision_shadow").length >= 6, "影子"); });
  for (const line of lines("decision_shadow")) assert.ok(line.current in line.probabilities, line.current);
});

// ── 1 指南 ────────────────────────────────────────────────────────────────
const GUIDES = ["嗳气诊疗共识甲", "慢性胃炎嗳气诊疗指南乙", "慢阻肺康复共识丙", "功能性消化不良共识丁", "小儿嗳气诊疗指南戊"].map((title) => ({ title, year: "2024", summary: `${title}摘要` }));
const titles = (context) => [...context.matchAll(/^\[[^\]]+\] ([^（：\n]+)/gmu)].map((match) => match[1]);
const guide = () => evimed.buildGuideEvidenceContext(STATE, "diagnose");
const guideReply = (state) => ({ 甲: { direct: 0.2, unrelated: 0.7 }, 乙: { direct: 0.9 }, 丙: { unrelated: 0.95 }, 丁: { direct: 0.85 } })[state.资料题名.at(-1)];
await check("G1 off 不发决策请求；shadow 提示词逐字相同、不等影子，讲儿童的那份不问；材料只有病历事实与题名摘要", async () => {
  guides = GUIDES; decisionReply = guideReply;
  const off = await role("evidence_guide_relevance", "", guide);
  assert.equal(decided.length, 0);
  assert.deepEqual(titles(off).map((title) => title.at(-1)), ["甲", "乙", "戊"], "夹具：现行过滤留下甲乙戊");
  assert.equal(await role("evidence_guide_relevance", "off", guide), off); assert.equal(decided.length, 0, "写明 off 也不问");
  decisionDelay = 800;
  const startedAt = Date.now();
  await role("evidence_guide_relevance", "shadow", async () => {
    assert.equal(await guide(), off);
    assert.ok(Date.now() - startedAt < 600, "等了影子");
    await waitFor(() => lines("decision_shadow").length === 4, "影子");
  });
  const got = lines("decision_shadow");
  assert.deepEqual(got.map((line) => line.current).sort(), ["direct", "direct", "unrelated", "unrelated"]);
  assert.ok(decided.every(({ state }) => !/戊/u.test(state.资料题名)));
  assert.ok(decided.every(({ state }) => Object.keys(state).every((key) => ["主诉", "现病史", "舌脉", "性别年龄", "资料题名", "资料摘要"].includes(key))));
  noRecordText("胃脘", "共识");
});
await check("G2 on 按适用程度重排、一条现行留下的都不删，高把握的救回，没问的留在原位", async () => {
  guides = GUIDES; decisionReply = guideReply;
  const on = await role("evidence_guide_relevance", "on", guide);
  // 名单＝甲乙戊（现行）＋丁（0.85 救回）；丙 0.95 不适用不救。戊没问，留在末位。
  assert.deepEqual(titles(on).map((title) => title.at(-1)), ["乙", "丁", "甲", "戊"]);
  assert.match(on, /\[[^\]]*002\] 慢性胃炎嗳气诊疗指南乙/u, "编号仍绑原检索序号");
  assert.deepEqual(step(), { point: "evidence_guide_relevance", stage: "diagnose", adopted: true, candidates: 5, asked: 4, answered: 4, dropped: 0, rescued: 1 });
  decisionReply = (state) => (/丁/u.test(state.资料题名) ? { direct: 0.7 } : guideReply(state));
  assert.deepEqual(titles(await role("evidence_guide_relevance", "on", guide)).map((title) => title.at(-1)), ["乙", "甲", "戊"], "把握不到 0.8 不救");
  noRecordText("胃脘", "共识");
});
await check("G3 on 有一题没答：整段与 off 逐字相同", async () => {
  guides = GUIDES; decisionReply = guideReply;
  const off = await role("evidence_guide_relevance", "", guide);
  decisionReply = (state) => (/乙/u.test(state.资料题名) ? "fail" : guideReply(state));
  assert.equal(await role("evidence_guide_relevance", "on", guide), off);
  assert.equal(step().adopted, false);
  assert.equal(step().answered, 3);
});
await check("G4 外部检索留底：on 档另起一份，off、shadow 沿用原名", async () => {
  const name = () => dma.externalEvidenceMemoName("diagnose");
  assert.equal(await role("evidence_guide_relevance", "", name), "external_evidence_diagnose");
  assert.equal(await role("evidence_guide_relevance", "shadow", name), "external_evidence_diagnose");
  assert.equal(await role("evidence_guide_relevance", "on", name), "external_evidence_diagnose:decision");
});

// ── 2 证候重排 ────────────────────────────────────────────────────────────
const askSyndromes = () => rerank.rerankSyndromeHypothesesForFormulaRecall(STATE);
const pool = rerank.syndromeRerankRequest(STATE).candidates;
const rankings = { rankings: pool.slice(0, 5).map((item, index) => ({ syndromeId: item.syndromeId, relevance: 0.9 - index / 10 })) };
await check("S1 off 只有现行那一次调用；shadow 请求与结果逐字相同，前三名记高度契合", async () => {
  chatReply = () => rankings;
  assert.ok(pool.length > dma.SYNDROME_DECISION_LIMIT, "夹具：候选要多于上限");
  const off = await role("syndrome_rerank", "", askSyndromes);
  const request = JSON.stringify(chatted);
  assert.equal(chatted.length, 1); assert.equal(decided.length, 0); assert.equal(off.length, 5);
  decisionDelay = 500;
  await role("syndrome_rerank", "shadow", async () => {
    assert.deepEqual(await askSyndromes(), off);
    assert.equal(JSON.stringify(chatted), request);
    assert.equal(lines("decision_shadow").length, 0, "等了影子");
    await waitFor(() => lines("decision_shadow").length === dma.SYNDROME_DECISION_LIMIT, "影子");
  });
  const current = lines("decision_shadow").map((line) => line.current);
  assert.deepEqual(["high", "partial", "mismatch"].map((key) => current.filter((value) => value === key).length), [3, 2, dma.SYNDROME_DECISION_LIMIT - 5]);
  noRecordText("胃脘", pool[0].canonical);
});
await check("S2 on 不发现行调用；按契合减不契合取前五，分数不为正的不给；要点取自教材或判据表", async () => {
  const best = pool[7].canonical, second = pool[2].canonical;
  decisionReply = (state) => (state.证候 === best ? { high: 0.9, mismatch: 0.02 } : state.证候 === second ? { high: 0.6, mismatch: 0.1 } : { high: 0.1, mismatch: 0.7 });
  const on = await role("syndrome_rerank", "on", askSyndromes);
  assert.equal(chatted.length, 0); assert.equal(decided.length, dma.SYNDROME_DECISION_LIMIT);
  assert.deepEqual(on.map((item) => item.syndromeId), [pool[7].syndromeId, pool[2].syndromeId]);
  assert.ok(Math.abs(on[0].relevance - 0.88) < 1e-9);
  assert.equal(step().adopted, true);
  assert.match(dma.syndromeKeyFindings("肝气犯胃"), /胃/u); assert.equal(dma.syndromeKeyFindings("查无此证"), "");
  decisionReply = () => ({ high: 0.8, mismatch: 0.1 });
  assert.equal((await role("syndrome_rerank", "on", askSyndromes)).length, dma.SYNDROME_KEEP);
});
await check("S3 on 有一题没答：回到现行调用，请求与结果逐字相同", async () => {
  chatReply = () => rankings;
  const off = await role("syndrome_rerank", "", askSyndromes);
  const request = JSON.stringify(chatted);
  decisionReply = (state) => (state.证候 === pool[3].canonical ? "fail" : { high: 0.9 });
  assert.deepEqual(await role("syndrome_rerank", "on", async () => { const value = await askSyndromes(); assert.equal(JSON.stringify(chatted), request); return value; }), off);
  assert.equal(step().adopted, false);
});
await check("S4 on 整个环节等到上限就回现行，不等最慢的那题；迟到的答案不改动结论", async () => {
  chatReply = () => rankings; decisionDelay = 2_500; decisionReply = () => ({ high: 0.9 });
  const startedAt = Date.now();
  const value = await role("syndrome_rerank", "on", askSyndromes);
  const spent = Date.now() - startedAt;
  assert.equal(value.length, 5);
  assert.ok(spent >= dma.DECISION_STEP_BUDGET_MS - 50 && spent < 2_200, `用了 ${spent}ms`);
  assert.equal(step().answered, 0);
  await wait(1_500);
});

// ── 3 中成药预筛 ──────────────────────────────────────────────────────────
const MED = (count, special) => Array.from({ length: count }, (_, index) => ({ id: `M${index}`, name: `药${index}`, indication: index === special ? "用于小儿食积" : `用于胃脘胀痛第${index}号` }));
const facts = () => ({ ...dma.caseFactsOf(STATE), syndrome: "肝气犯胃证" });
const prefilter = (items, value = "on") => role("medicine_candidate_prefilter", value, () => dma.prefilterMedicineCandidates(facts, items));
const ids = (items) => items.map((item) => item.id).join(",");
/** cover、heat：按药名给「覆盖」与「寒热」两题的概率。 */
const medicineReply = (cover, heat = {}) => (state, q) => ("covers" in q.criteria ? cover[state.药名] ?? { covers: 0.5, partly: 0.3 } : heat[state.药名] ?? { neutral: 0.9 });
await check("M1 两件事拆成两道题；排序取较小的概率，寒热相反的排后；讲儿童的不问、留在原位", async () => {
  decisionReply = medicineReply({ 药3: { covers: 0.9 }, 药1: { covers: 0.9 } }, { 药1: { opposite: 0.8 } });
  assert.equal(ids(await prefilter(MED(5, 2))), "M3,M0,M2,M4,M1");
  assert.equal(decided.length, 8);
  assert.ok(decided.every(({ q }) => "covers" in q.criteria !== "opposite" in q.criteria));
  assert.ok(decided.every(({ state }) => ("证候" in state) === false || state.证候 === "肝气犯胃证"));
  assert.ok(decided.every(({ state }) => !Object.keys(state).some((key) => /病机|治法|理由/u.test(key))));
  noRecordText("胃脘", "药3");
});
await check("M2 删除要两道门都过、删完至少剩五个", async () => {
  const gone = { unrelated: 0.95, covers: 0.02 };
  decisionReply = medicineReply({ 药0: gone });
  assert.equal(ids(await prefilter(MED(6))), "M1,M2,M3,M4,M5");
  assert.equal(step().dropped, 1);
  decisionReply = medicineReply({ 药0: gone });
  assert.equal(ids(await prefilter(MED(5))), "M1,M2,M3,M4,M0", "只剩四个就不删，只排后");
  decisionReply = medicineReply({ 药0: { unrelated: 0.9, covers: 0.02 } });
  assert.equal((await prefilter(MED(6))).length, 6, "不到 0.92 不删");
  decisionReply = medicineReply({ 药0: { covers: 0.1 } }, { 药0: { opposite: 0.95 } });
  assert.equal((await prefilter(MED(6))).length, 6, "仍有一成覆盖把握的不删");
});
await check("M3 名单超过十个时截掉末尾，讲特定人群的不截", async () => {
  decisionReply = medicineReply({ 药0: { covers: 0.1, unrelated: 0.6 } });
  const kept = await prefilter(MED(12, 11));
  assert.equal(kept.length, dma.MEDICINE_KEEP_MAX);
  assert.ok(ids(kept).endsWith("M11") && !ids(kept).split(",").includes("M0"));
});
await check("M4 off、shadow、任一题没答都原样返回，off 与 shadow 不在这一步发请求", async () => {
  const items = MED(6);
  assert.equal(ids(await prefilter(items, "")), ids(items)); assert.equal(decided.length, 0);
  assert.equal(ids(await prefilter(items, "shadow")), ids(items)); assert.equal(decided.length, 0);
  decisionReply = (state, q) => (state.药名 === "药2" && "opposite" in q.criteria ? "fail" : { [Object.keys(q.criteria)[0]]: Math.random() / 2 });
  assert.equal(ids(await prefilter(items)), ids(items));
  assert.equal(step().adopted, false);
});
const RX = { ...STATE, phase: "prescribe", reasoningDiagnose: { overview: { tcmDiseaseName: "胃痛", primarySyndrome: "肝气犯胃证", overallPathogenesis: "肝郁气滞横逆犯胃" }, therapy: { overallMethod: "疏肝理气，和胃止痛" }, westernDiagnosis: { primary: { name: "消化不良" } } } };
const plan = (n) => planner.planEvidenceBoundMedicineCandidates({ ...RX, chiefComplaint: `胃脘胀痛${n}月` });
const catalogOf = () => JSON.parse(chatted.find((body) => body.messages[0].content.includes("用药候选规划器")).messages[1].content.split("本地中成药候选：")[1]);
await check("M5 规划器：shadow 请求逐字不变，选中的记覆盖；on 换的只是候选先后；材料里没有治法、病机", async () => {
  chatReply = () => ({ localEvidenceIds: ["LOCAL-INST-002"], westernMedicines: [] });
  await role("medicine_candidate_prefilter", "", () => plan(2));
  const request = JSON.stringify(chatted), base = catalogOf();
  assert.ok(base.length >= 5, "夹具：至少五个候选"); assert.equal(decided.length, 0);
  planner.medicinePlannerTestHooks.resetCompleted();
  await role("medicine_candidate_prefilter", "shadow", async () => { await plan(2); assert.equal(JSON.stringify(chatted), request); await waitFor(() => lines("decision_shadow").length >= 2, "影子"); await wait(100); });
  assert.equal(lines("decision_shadow").filter((line) => line.current === "covers").length, 1);
  assert.ok(decided.every(({ state }) => !JSON.stringify(state).includes("疏肝理气") && !JSON.stringify(state).includes("横逆")));
  planner.medicinePlannerTestHooks.resetCompleted();
  const last = base.at(-1).name;
  decisionReply = medicineReply({ [last]: { covers: 0.99 } });
  await role("medicine_candidate_prefilter", "on", () => plan(2));
  const on = catalogOf();
  assert.equal(on[0].name, last);
  assert.deepEqual([...on.map((item) => item.evidenceId)].sort(), [...base.map((item) => item.evidenceId)].sort(), "编号不变");
});

// ── 4 相似医案 ────────────────────────────────────────────────────────────
const start = (stage = "diagnose") => similar.startSimilarModernCases(STATE, stage)();
await check("E1 多取时前三与只取三例相同；off、shadow 与原入口逐字相同", async () => {
  const three = similar.retrieveSimilarModernCases(STATE, "diagnose"), six = similar.retrieveSimilarModernCases(STATE, "diagnose", dma.SIMILAR_CASE_POOL);
  assert.equal(three.length, 3); assert.equal(six.length, 6);
  assert.deepEqual(six.slice(0, 3), three);
  const base = similar.buildSimilarModernCaseContext(STATE, "diagnose");
  assert.deepEqual(await role("similar_case_relevance", "", () => start()), base); assert.equal(decided.length, 0);
  await role("similar_case_relevance", "shadow", async () => { assert.deepEqual(await start(), base); await waitFor(() => lines("decision_shadow").length === 6, "影子"); });
  assert.deepEqual(["usable", "unusable"].map((key) => lines("decision_shadow").filter((line) => line.current === key).length), [3, 3]);
  noRecordText("胃脘");
});
await check("E2 on 取可参考程度最高的三例并重新编号；够不上最低分的宁可少给，全不够就不给", async () => {
  const six = similar.retrieveSimilarModernCases(STATE, "prescribe", 6);
  const at = (state) => six.findIndex((item) => state.医案症状.startsWith(item.cc.slice(0, 12)) && state.医案辨证.startsWith(item.pa.slice(0, 12)));
  decisionReply = (state) => ({ usable: [0.5, 0.1, 0.6, 0.95, 0.4, 0.7][at(state)], partial: 0 });
  const on = await role("similar_case_relevance", "on", () => start("prescribe"));
  assert.deepEqual(on.cases.map((item) => item.id), [3, 5, 2].map((index) => six[index].id));
  assert.deepEqual(on.cases.map((item) => item.label), ["MC-1", "MC-2", "MC-3"]);
  assert.equal(step().dropped, 1, "0.1 够不上最低分");
  decisionReply = (state) => ({ usable: at(state) === 4 ? 0.9 : 0.05, partial: 0.1 });
  assert.deepEqual((await role("similar_case_relevance", "on", () => start("prescribe"))).cases.map((item) => item.id), [six[4].id]);
  decisionReply = () => ({ unusable: 0.98 });
  assert.equal((await role("similar_case_relevance", "on", () => start("prescribe"))).context, "");
});
await check("E3 on 有一题没答：与原入口逐字相同；on 档一调用就开始，不等取结果", async () => {
  let n = 0; decisionReply = () => ((n += 1) === 2 ? "fail" : { usable: Math.min(0.9, n / 10) });
  assert.deepEqual(await role("similar_case_relevance", "on", () => start()), similar.buildSimilarModernCaseContext(STATE, "diagnose"));
  decisionReply = () => ({ usable: 0.9 });
  await role("similar_case_relevance", "on", async () => { const ready = similar.startSimilarModernCases(STATE, "diagnose"); await waitFor(() => decided.length === 6, "提前开始"); await ready(); });
});

// ── 5 流派条目 ────────────────────────────────────────────────────────────
await check("L1 流派条目：只有影子，点成 on 也不起作用；现行结果逐字相同；相符记是、没留下的记不是", async () => {
  const signs = ["鼻流清涕不止", "恶风"];
  const entry = (n, over = {}) => ({ id: `L:classical-formula:t${n}`, lineage: "classical-formula", aspect: "方证", kind: "insight", title: `原著条目${n}`, formulas: [{ name: "桂枝汤", book: "伤寒论", catalogId: "fixture" }],
    diseases: ["感冒"], herbs: [], patterns: [], methods: [], signs, tier: "case", support: 1, cases: 0,
    positions: [{ n: 1, part: "识证", says: "治鼻流清涕", signs, neg: [], when: [], except: [], act: [], quote: `鼻流清涕不止，恶风，桂枝汤主之${n}`, book: "伤寒论", sec: "上篇", spk: "本文", role: "一般", origin: "extracted", workId: "w", line: 1 }], ...over });
  const state = { id: "lin", patient: { sex: "女", age: 45 }, chiefComplaint: "清鼻涕流不停2天", tcmLineagePreference: "classical-formula", symptoms: { presentHistory: "清鼻涕流不停，恶风。" }, conversation: [], questionRounds: 0, maxQuestionRounds: 1, phase: "diagnose", completeness: { level: "B" } };
  chatReply = (body) => {
    const system = body.messages[0].content;
    if (/症状对应核对器/u.test(system)) return { verdicts: [{ id: 1, match: "same" }, { id: 2, match: "same" }] };
    if (/逐条核对所选流派/u.test(system)) return { entries: [{ n: 1, matched: [{ sign: signs[0], quote: "清鼻涕流不停" }, { sign: signs[1], quote: "恶风" }], conflicts: [], main: true, rel: "direct" }] };
    return { picks: [1, 2] };
  };
  const temporary = mkdtempSync(path.join(origin, "scripts/.r1116-dma-"));
  try {
    mkdirSync(path.join(temporary, "src/data/lineage-entries"), { recursive: true });
    writeFileSync(path.join(temporary, "src/data/lineage-entries/classical-formula.json"), JSON.stringify({ schemaVersion: "tcm-lineage-entries-v1", lineage: "classical-formula", version: "2222222222222222", works: [], entries: [entry(1), entry(2, { formulas: [{ name: "麻黄汤", book: "伤寒论", catalogId: "fixture2" }] })] }));
    process.chdir(temporary);
    const run = () => picker.pickLineageEntriesForCase(state, { formulaNames: ["桂枝汤"], textbookDiseases: [] });
    const mine = () => decided.filter(({ q }) => q.instructions === dma.LINEAGE_QUESTION.instructions);
    const off = await role("lineage_candidate_prescore", "", run);
    assert.equal(off.find((pick) => pick.entry.id.endsWith("t1"))?.relation, "direct", "夹具：第一条相符");
    assert.equal(mine().length, 0);
    const request = JSON.stringify(chatted);
    assert.deepEqual(await role("lineage_candidate_prescore", "on", run), off); assert.equal(mine().length, 0);
    decisionDelay = 700;
    await role("lineage_candidate_prescore", "shadow", async () => {
      const startedAt = Date.now();
      assert.deepEqual(await run(), off); assert.ok(Date.now() - startedAt < 500, "等了影子");
      assert.equal(JSON.stringify(chatted), request);
      await waitFor(() => lines("decision_shadow").filter((line) => line.task === "lineage_candidate_prescore").length === 2, "影子");
    });
    assert.deepEqual(lines("decision_shadow").filter((line) => line.task === "lineage_candidate_prescore").map((line) => line.current).sort(), ["different", "same"]);
    assert.ok(mine().every(({ state: material }) => !("条文大意" in material)), "不给白话转述");
    noRecordText("清鼻涕", "桂枝");
  } finally { process.chdir(origin); rmSync(temporary, { recursive: true, force: true }); }
});

// ── 6 教材病名 ────────────────────────────────────────────────────────────
const INSOMNIA = { ...STATE, chiefComplaint: "失眠2年", tongue: "舌淡，苔薄", pulse: "脉细弱", symptoms: { presentHistory: "入睡困难多梦，心悸健忘，神疲乏力，食少便溏。" } };
const pickDisease = (state = INSOMNIA) => disease.pickTextbookDiseasesForCase(state);
const isDisease = ({ q }) => "none" in q.criteria && /最能概括/u.test(q.instructions);
const optionOf = (q, name) => Object.entries(q.criteria).find(([, text]) => text.split("：")[0] === name)?.[0];
await check("D1 小任务正常时三档结果相同：on 不问，空名单也算答了；shadow 只问一道、现行第一选择记对应选项", async () => {
  chatReply = () => ({ diseases: ["心悸", "不寐"] });
  const off = await role("textbook_disease_fallback", "", () => pickDisease());
  assert.equal(off[0], "心悸"); assert.ok(!decided.some(isDisease));
  assert.deepEqual(await role("textbook_disease_fallback", "on", () => pickDisease()), off); assert.ok(!decided.some(isDisease));
  await role("textbook_disease_fallback", "shadow", async () => { assert.deepEqual(await pickDisease(), off); await waitFor(() => lines("decision_shadow").length === 1, "影子"); });
  const asked = decided.filter(isDisease);
  assert.equal(asked.length, 1);
  assert.equal(lines("decision_shadow")[0].current, optionOf(asked[0].q, "心悸"));
  assert.ok(Object.keys(asked[0].q.criteria).length <= dma.DISEASE_CANDIDATES_MAX + 1);
  noRecordText("心悸", "失眠");
  chatReply = () => ({ diseases: [] });
  await role("textbook_disease_fallback", "on", () => pickDisease()); assert.ok(!decided.some(isDisease), "明确答了没有合适的，不兜底");
});
await check("D2 小任务失败、读不懂或点的都不在清单里时兜底：过 0.55 的排第一，跟随的要有 0.15", async () => {
  for (const broken of ["fail", '{"diseases":', { diseases: ["查无此病"] }]) {
    chatReply = () => broken;
    const off = await role("textbook_disease_fallback", "", () => pickDisease());
    assert.ok(!off.includes("不寐"), "夹具：现行没有选病");
    decisionReply = (_, q) => ({ [optionOf(q, "不寐")]: 0.6, [optionOf(q, "虚劳")]: 0.2 });
    const on = await role("textbook_disease_fallback", "on", () => pickDisease());
    assert.deepEqual(on.slice(0, 2), ["不寐", "虚劳"]); assert.equal(on.length, 2);
    assert.equal(step().adopted, true);
  }
});
await check("D3 弃权、把握不够、没答、候选里有孕产儿童的病：都不给兜底", async () => {
  chatReply = () => "fail";
  const off = await role("textbook_disease_fallback", "", () => pickDisease());
  for (const reply of [() => ({ none: 0.8 }), (_, q) => ({ [optionOf(q, "不寐")]: 0.5, none: 0.1 }), () => "fail"]) {
    decisionReply = reply;
    assert.deepEqual(await role("textbook_disease_fallback", "on", () => pickDisease()), off);
    assert.equal(step().adopted, false);
  }
  await role("textbook_disease_fallback", "on", async () => assert.deepEqual(await dma.diseasesByDecision(dma.caseFactsOf(INSOMNIA), [{ name: "呕吐" }, { name: "妊娠恶阻" }], 3), []));
  assert.equal(decided.length, 0);
});

// ── 7 方名召回 ────────────────────────────────────────────────────────────
await check("F1 方名召回候选：off、on 都不重跑召回；shadow 在下一轮才跑，前五首记相应", async () => {
  let ran = 0;
  const formulas = Array.from({ length: 8 }, (_, index) => ({ name: `方${index}`, indications: [index === 7 ? "妊娠恶阻" : `胃脘胀痛${index}`], syndromeTags: [] }));
  const run = () => dma.shadowFormulaRecall(() => "胃脘胀痛", 5, () => { ran += 1; return formulas; });
  for (const value of ["", "on"]) await role("formula_candidate_rerank", value, async () => { run(); await wait(20); });
  assert.equal(ran, 0);
  await role("formula_candidate_rerank", "shadow", async () => { run(); assert.equal(ran, 0, "占了当前这一轮"); await waitFor(() => lines("decision_shadow").length === 7, "影子"); });
  assert.equal(lines("decision_shadow").filter((line) => line.current === "fits").length, 5);
  noRecordText("胃脘", "方0");
});
await check("F2 路由接线：辨证与开方用同一个相似医案入口、留底名由本模块给，方名召回影子接在辨证提示词之后", () => {
  const read = (stage) => readFileSync(`${origin}/src/app/api/diagnosis/${stage}/route.ts`, "utf8");
  for (const stage of ["diagnose", "prescribe"]) {
    const source = read(stage);
    const started = source.indexOf(`startSimilarModernCases(safeState, "${stage}", signal)`), taken = source.indexOf("await similarCasesReady()");
    assert.ok(started > 0 && taken > started, stage);
    assert.ok(source.includes(`memoizedScopeText(externalEvidenceMemoName("${stage}")`), stage);
  }
  const diagnose = read("diagnose");
  assert.ok(diagnose.indexOf("await runM03PreModelTasks(") > diagnose.indexOf("startSimilarModernCases(safeState"), "要与写前小任务并行");
  assert.ok(diagnose.indexOf("shadowFormulaRecall(") > diagnose.indexOf("buildDiagnosePrompt("));
});

// ── 8 判题通过后转为缺省采用的点位（decision-role-defaults.ts） ───────────────
const defaults = await lib("decision-role-defaults");
const withEnv = async (patch, run) => {
  const saved = Object.fromEntries(Object.keys(patch).map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(patch)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  decision.resetDecisionModelForTests(); shadow.resetDecisionShadowForTests(); decided.length = chatted.length = 0;
  try { return await run(); } finally { for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } }
};
await check("A1 登记的缺省：没写就按登记的采用；写 off 即回退；总开关 off 全部回到调用处缺省；决策模型关着一律不用；没登记的点仍是 off", async () => {
  const adopted = Object.keys(defaults.DECISION_ROLE_DEFAULTS);
  // 指南筛选、治法补项复核、使用注意复核判题通过但不登记（回放后的取舍见 decision-role-defaults.ts）。
  assert.deepEqual(adopted.sort(), ["textbook_disease_prefer"]);
  for (const point of ["evidence_guide_relevance", "method_coverage_verify", "herb_caution_second"]) assert.equal(defaults.DECISION_ROLE_DEFAULTS[point], undefined, point);
  await withEnv({ CDSS_DECISION_ROLE_DEFAULTS: undefined, CDSS_DECISION_ROLES: undefined }, () => {
    for (const point of adopted) { assert.equal(shadow.decisionRole(point), "on", point); assert.equal(defaults.decisionRoleMayApply(point), true, point); }
    assert.equal(shadow.decisionRole("syndrome_rerank"), "off"); assert.equal(defaults.decisionRoleMayApply("syndrome_rerank"), false);
    assert.equal(shadow.decisionRole("evidence_guide_relevance"), "off"); assert.equal(defaults.decisionRoleMayApply("evidence_guide_relevance"), false);
    assert.equal(shadow.decisionRole("新点位", "shadow"), "shadow");
  });
  await withEnv({ CDSS_DECISION_ROLE_DEFAULTS: undefined, CDSS_DECISION_ROLES: "textbook_disease_prefer=off,syndrome_rerank=on,evidence_guide_relevance=on" }, () => {
    assert.equal(shadow.decisionRole("textbook_disease_prefer"), "off"); assert.equal(defaults.decisionRoleMayApply("textbook_disease_prefer"), false);
    assert.equal(shadow.decisionRole("method_coverage_verify"), "off"); assert.equal(shadow.decisionRole("syndrome_rerank"), "on");
    assert.equal(shadow.decisionRole("evidence_guide_relevance"), "on"); assert.equal(defaults.decisionRoleMayApply("evidence_guide_relevance"), true);
  });
  await withEnv({ CDSS_DECISION_ROLE_DEFAULTS: "off", CDSS_DECISION_ROLES: undefined }, () => {
    for (const point of adopted) { assert.equal(shadow.decisionRole(point), "off", point); assert.equal(defaults.decisionRoleMayApply(point), false, point); }
  });
  await withEnv({ CDSS_DECISION_ROLE_DEFAULTS: undefined, CDSS_DECISION_ROLES: undefined, CDSS_DECISION_MODEL: "off" }, () => {
    for (const point of adopted) { assert.equal(shadow.decisionRole(point), "off", point); assert.equal(defaults.decisionRoleMayApply(point), false, point); }
  });
  // 测试与本地（没写总开关、不是生产）不生效：提示词逐字节测试不受登记的缺省影响。
  await withEnv({ CDSS_DECISION_ROLE_DEFAULTS: undefined, CDSS_DECISION_ROLES: undefined, CDSS_DECISION_MODEL: undefined }, () => {
    for (const point of adopted) { assert.equal(shadow.decisionRole(point), "off", point); assert.equal(defaults.decisionRoleMayApply(point), false, point); }
  });
});
await check("A2 登记的每个点位都在源码里有读它的地方（防写错名字）", () => {
  const sources = ["decision-retrieval.server", "m03-method-coverage.server", "herb-caution-check.server", "textbook-disease-pick.server"].map((name) => readFileSync(path.join(origin, "src/lib", `${name}.ts`), "utf8")).join("\n");
  for (const point of Object.keys(defaults.DECISION_ROLE_DEFAULTS)) assert.ok(sources.includes(`"${point}"`), point);
});
const FACTS = dma.caseFactsOf(STATE);
const guideOrder = (reply, kept = [0, 1, 2]) => role("evidence_guide_relevance", "on", () => {
  decisionReply = (state) => reply[state.资料题名.at(-1)] ?? {};
  return dma.guideOrderByDecision({ items: ["甲", "乙", "丙", "丁"].map((name) => ({ title: `共识${name}`, summary: "摘要" })), kept: new Set(kept), stage: "diagnose", facts: FACTS });
});
await check("A3 指南：现行留下而高把握不适用的不进提示词；差一点的只往后排；现行弃掉而高把握适用的救回", async () => {
  assert.equal(dma.GUIDE_DROP_MIN, 0.85);
  // 甲 留、高把握不适用 → 删；乙 留、不适用 0.84 → 留在最后；丙 留、直接适用；丁 弃、直接适用 0.9 → 救回。
  assert.deepEqual(await guideOrder({ 甲: { unrelated: 0.86, direct: 0.05 }, 乙: { unrelated: 0.84, direct: 0.1 }, 丙: { direct: 0.7, unrelated: 0.1 }, 丁: { direct: 0.9, unrelated: 0.02 } }), [3, 2, 1]);
  assert.deepEqual({ adopted: step().adopted, dropped: step().dropped, rescued: step().rescued }, { adopted: true, dropped: 1, rescued: 1 });
  // 现行弃掉的不因为「不适用」再算一次删除；全部高把握不适用时一条都不给。
  assert.deepEqual(await guideOrder({ 甲: { unrelated: 0.9 }, 乙: { unrelated: 0.9 }, 丙: { unrelated: 0.95 }, 丁: { unrelated: 0.99 } }), []);
  assert.equal(step().dropped, 3);
});
await check("A4 指南：有一条没答就整体回到现行（返回 undefined，不删不排）", async () => {
  const order = await role("evidence_guide_relevance", "on", () => {
    decisionReply = (state) => state.资料题名.endsWith("乙") ? "fail" : { unrelated: 0.95 };
    return dma.guideOrderByDecision({ items: ["甲", "乙"].map((name) => ({ title: `共识${name}`, summary: "摘要" })), kept: new Set([0, 1]), stage: "diagnose", facts: FACTS });
  });
  assert.equal(order, undefined); assert.equal(step().adopted, false);
});
const CANDIDATES = [{ name: "胃痛", definition: "以上腹胃脘部近心窝处疼痛为主症" }, { name: "痞满", definition: "以自觉心下痞塞，触之无形，按之柔软，压之无痛为主要症状" }, { name: "呕吐" }];
const prefer = (reply, picks = ["痞满", "胃痛"], candidates = CANDIDATES) => role("textbook_disease_prefer", "on", () => {
  decisionReply = reply;
  return dma.preferredDiseaseByDecision(FACTS, picks, candidates);
});
await check("A5 教材病名：决策模型高把握另选一个候选时返回它；选的就是第一名、弃权、把握差一点、没答都不动", async () => {
  assert.equal(dma.DISEASE_PREFER_MIN, 0.85);
  assert.equal(await prefer((_, q) => ({ [optionOf(q, "胃痛")]: 0.9 })), "胃痛");
  assert.equal(step().adopted, true); assert.equal(decided.length, 1);
  assert.deepEqual(Object.keys(decided[0].q.criteria), ["d0", "d1", "d2", "none"]);
  assert.ok(JSON.stringify(decided[0].state).includes("胃脘胀痛"), "材料是病历事实");
  for (const reply of [(_, q) => ({ [optionOf(q, "痞满")]: 0.95 }), () => ({ none: 0.9 }), (_, q) => ({ [optionOf(q, "胃痛")]: 0.84, none: 0.01 }), () => "fail"]) {
    assert.equal(await prefer(reply), undefined);
    assert.equal(step().adopted, false);
  }
});
await check("A6 教材病名：现行第一名不在候选里、候选里有孕产儿童的病、没有选出病时不问", async () => {
  const yes = (_, q) => ({ [optionOf(q, "胃痛")]: 0.99 });
  assert.equal(await prefer(yes, ["腹痛", "胃痛"]), undefined); assert.equal(decided.length, 0);
  assert.equal(await prefer(yes, ["痞满"], [...CANDIDATES, { name: "妊娠恶阻" }]), undefined); assert.equal(decided.length, 0);
  assert.equal(await prefer(yes, []), undefined); assert.equal(decided.length, 0);
});
await check("A7 教材病名：只换先后不增不删；off 一次决策请求都不发", async () => {
  chatReply = () => ({ diseases: ["不寐", "虚劳"] });
  const off = await role("textbook_disease_prefer", "off", () => pickDisease());
  assert.equal(decided.length, 0);
  decisionReply = (_, q) => { const key = optionOf(q, "虚劳"); return key ? { [key]: 0.93 } : { none: 0.9 }; };
  const on = await role("textbook_disease_prefer", "on", () => pickDisease());
  assert.deepEqual([...on].sort(), [...off].sort());
  if (off.includes("虚劳") && off[0] !== "虚劳") assert.equal(on[0], "虚劳");
});
await check("A8 治法补项与使用注意：决策模型只确认不否（治法「没有」的把握再高也仍问原来的第二家）", async () => {
  const coverage = await lib("m03-method-coverage.server");
  const second = await lib("decision-second-check.server");
  const thresholds = coverage.METHOD_COVERAGE_DECISION_THRESHOLDS;
  assert.equal(second.decisionVerdict([{ present: 0.01, weak: 0.0, absent: 0.99 }], ["present"], ["absent", "weak"], thresholds), undefined);
  assert.equal(second.decisionVerdict([{ present: 0.86, weak: 0.1, absent: 0.04 }], ["present"], ["absent"], thresholds), true);
  assert.equal(second.decisionVerdict([{ present: 0.84, weak: 0.1, absent: 0.06 }], ["present"], ["absent"], thresholds), undefined);
});

await wait(50);
if (unhandled.length) { failures += 1; print(`✗ 有未处理的拒绝：${unhandled.join("；")}`); }
print(failures ? `test:r1116-dma：${failures} 组失败` : `test:r1116-dma 通过（${passed} 组）`);
process.exit(failures ? 1 : 0);
