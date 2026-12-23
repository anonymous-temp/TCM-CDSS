// 第一一〇轮（2026-12-17）：决策模型接入（主诉对位、条目筛查）、没锁方时的通治底方与组方次序、新发胸部不适、0 岁误登、制川乌边界。
// 每条断言的反证记在 ~/runlogs/cdss-r110-20261217/cp/。
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { createJiti } from "jiti";
import { answerNonModelRequest } from "./lib/local-model-endpoint.mjs";

let chat = () => ({}); let judge = () => ({}); let slow = 0; const asked = []; const decided = [];
const server = createServer(async (req, res) => {
  if (req.method === "POST" && req.url.endsWith("/systemone")) {
    let body = ""; for await (const chunk of req) body += chunk;
    const request = JSON.parse(body); decided.push(request);
    const reply = judge(request.state, request.questions.q);
    if (reply === "fail") { res.writeHead(500); res.end("{}"); return; }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(typeof reply === "string" ? reply : JSON.stringify({ model: "decision-model", answers: { q: { type: "choice", choice: "x", confidence: 1, probabilities: reply } }, usage: { input_tokens: 10 } }));
    return;
  }
  if (await answerNonModelRequest(req, res)) return;
  let body = ""; for await (const chunk of req) body += chunk;
  const parsed = JSON.parse(body); const user = parsed.messages.at(-1).content; asked.push({ model: parsed.model, user });
  if (slow && parsed.model !== "deepseek-flash") await new Promise((done) => setTimeout(done, slow));
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ id: "x", object: "chat.completion", created: 1, model: "stub", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(chat(user, parsed)) } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const base = `http://127.0.0.1:${server.address().port}/v1`;
Object.assign(process.env, {
  NODE_ENV: "test", AI_TEXT_PROVIDER: "bailian-qwen", BAILIAN_QWEN_API_KEY: "stub", BAILIAN_QWEN_BASE_URL: base, BAILIAN_QWEN_MODEL: "qwen3.8-flash",
  OPENAI_API_KEY: "stub", OPENAI_BASE_URL: base, CONTROLLED_TERMINOLOGY_MODEL: "deepseek-flash", CDSS_TEXT_MODEL_ALLOWED_HOSTS: "127.0.0.1",
  CDSS_SMALL_TASK_MEMO: "false", CDSS_MODEL_CALL_MEMO: "false", CDSS_DECISION_MODEL: "on", CDSS_DECISION_MODEL_FAILURE_WINDOW_MS: "50", CDSS_DECISION_MODEL_BASE_URL: base,
  REASONING_CONTRACT_SIGNING_KEY: "synthetic-r1110-reasoning-key-at-least-32-characters",
});
const jiti = createJiti(import.meta.url, { alias: { "@": `${process.cwd()}/src`, "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js` } });
const lib = (name) => jiti.import(`../src/lib/${name}`);
const decision = await lib("decision-model.server.ts"), western = await lib("western-visit-reason-check.server.ts"), tcm = await lib("m03-visit-reason-check.server.ts");
const screen = await lib("clinical-item-screen.server.ts"), general = await lib("general-formula-base.ts"), safety = await lib("diagnosis-safety.ts");
const thermal = await lib("m03-thermal-support.server.ts");
const normalization = await lib("tcm-disease-differential-normalization.ts"), basis = await lib("western-basis-authoring.server.ts"), course = await lib("record-course-span.ts"), nondrug = await lib("tcm-nondrug-textbook-plan.server.ts"), followup = await lib("m05-followup-authoring.server.ts"), merge = await lib("m03-parallel-merge.ts");
const prompts = await lib("diagnosis-prompts.ts"), terminology = await lib("reasoning-terminology.server.ts"), modSafety = await lib("m04-modification-safety.ts");
const textbook = await lib("tcm-textbook-syndromes.ts"), surface = await lib("delivered-surface.ts"), testClaims = await lib("recorded-test-claims.ts"), boundary = await lib("candidate-boundary-text.ts"), compiler = await lib("m04-proposal-compiler.ts");
const herbs = await lib("tcm-knowledge.ts"), differential = await lib("tcm-disease-differential-authoring.server.ts");

let cases = 0; const only = process.argv.find((item) => item.startsWith("--only="))?.slice(7);
const check = async (name, run) => {
  if (only && !name.startsWith(only)) return;
  cases += 1; asked.length = decided.length = 0; chat = () => ({}); judge = () => "fail"; decision.resetDecisionModelForTests();
  const saved = [console.warn, console.info, console.error]; console.warn = console.info = () => {};
  try { await run(); } catch (error) { saved[2](`✗ ${name}\n  ${error instanceof Error ? error.stack || error.message : String(error)}`); process.exitCode = 1; } finally { [console.warn, console.info, console.error] = saved; }
};
const QUESTION = { instructions: "选一项", criteria: { a: "甲", b: "乙" } };
const ask = () => decision.decide("t", "diagnose", { 病历: `${Math.random()}` }, QUESTION);

await check("1.1 决策模型：返回各选项概率；选项对不上、概率不合规、模型名不对都不要", async () => {
  judge = () => ({ a: 0.9, b: 0.1 }); assert.deepEqual({ ...(await ask()) }, { a: 0.9, b: 0.1 });
  for (const bad of [{ a: 1 }, { a: 0.9, c: 0.1 }, { a: 0.9, b: 0.9 }, { a: 1.2, b: -0.2 }, JSON.stringify({ model: "other", answers: { q: { type: "choice", probabilities: { a: 0.9, b: 0.1 } } } })]) {
    decision.resetDecisionModelForTests(); judge = () => bad; assert.equal(await ask(), undefined, JSON.stringify(bad));
  }
});
await check("1.2 连续失败就停一会儿，不让每个请求都去等；恢复后照常", async () => {
  // 同一阵里并发失败的只算一次，不会因此停用。
  await Promise.all(Array.from({ length: 8 }, ask)); judge = () => ({ a: 1, b: 0 }); assert.equal((await ask())?.a, 1);
  judge = () => "fail";
  for (let index = 0; index < 5; index += 1) { assert.equal(await ask(), undefined); await new Promise((done) => setTimeout(done, 60)); }
  const before = decided.length; judge = () => ({ a: 1, b: 0 });
  assert.equal(await ask(), undefined); assert.equal(decided.length, before, "停用期间不发请求");
  decision.resetDecisionModelForTests(); assert.equal((await ask()).a, 1);
});
await check("1.3 缺省：测试和本地不开，生产开；生产只认百炼域名的 https 地址", () => {
  const saved = { ...process.env };
  try {
    delete process.env.CDSS_DECISION_MODEL; assert.equal(decision.decisionModelEnabled(), false);
    process.env.NODE_ENV = "production"; assert.equal(decision.decisionModelEnabled(), false, "本机地址在生产不认");
    process.env.CDSS_DECISION_MODEL_BASE_URL = "https://maas.aliyuncs.com.evil.example/v1"; assert.equal(decision.decisionModelEnabled(), false);
    delete process.env.CDSS_DECISION_MODEL_BASE_URL; assert.equal(decision.decisionModelEnabled(), true);
    process.env.CDSS_DECISION_MODEL = "off"; assert.equal(decision.decisionModelEnabled(), false);
  } finally { for (const key of ["NODE_ENV", "CDSS_DECISION_MODEL", "CDSS_DECISION_MODEL_BASE_URL"]) process.env[key] = saved[key]; }
});

const WESTERN = JSON.stringify({ westernDiagnosis: { primary: { name: "急性上呼吸道感染", supportingFacts: [] }, candidates: [{ name: "急性上呼吸道感染" }, { name: "颈椎病待查" }], differentials: [] } });
const HAND = { chiefComplaint: "手部疼痛、麻木10天，咽痛2天", recordText: "主诉：手部疼痛、麻木10天，咽痛2天。现病史：手部疼痛、麻木，夜间明显。" };
const explainsHand = (state) => (/上呼吸道/u.test(state.诊断) ? { explains: 0.02, other: 0.97, unclear: 0.01 } : { explains: 0.95, other: 0.04, unclear: 0.01 });
await check("2.1 西医主诊断只对着后面的伴随问题：换成最前面问题的症状名，原诊断留在鉴别", async () => {
  judge = explainsHand; chat = () => ({ why: "", urgent: false, betterName: "颈椎病待查", symptomName: "手部麻木疼痛待查" });
  const result = await western.westernVisitReasonDecision(WESTERN, HAND);
  assert.equal(result.name, "手部麻木疼痛待查"); assert.equal(decided[0].state.主诉最前面的问题, "手部疼痛、麻木");
  assert.match(decided[0].questions.q.criteria.explains, /同一次起病、这个诊断能把它们一起解释时也算/u);
  const applied = JSON.parse(western.applyWesternVisitReasonDecision(WESTERN, result)).westernDiagnosis;
  assert.equal(applied.primary.name, "手部麻木疼痛待查"); assert.ok(applied.differentials.some((item) => item.name === "急性上呼吸道感染"));
  // 并行的病名核对给原诊断加了「待查」，仍是同一个诊断，照换。
  const withPending = WESTERN.replace('"primary":{"name":"急性上呼吸道感染"', '"primary":{"name":"急性上呼吸道感染待查"');
  assert.equal(JSON.parse(western.applyWesternVisitReasonDecision(withPending, result)).westernDiagnosis.primary.name, "手部麻木疼痛待查");
});
await check("2.2 现诊断针对更急的问题时不换；解释得了时一个大模型调用都不发", async () => {
  judge = explainsHand; chat = () => ({ why: "咯血更急", urgent: true, betterName: "", symptomName: "手部麻木疼痛待查" });
  assert.equal(await western.westernVisitReasonDecision(WESTERN, HAND), undefined);
  asked.length = 0; judge = () => ({ explains: 0.99, other: 0.005, unclear: 0.005 });
  assert.equal(await western.westernVisitReasonDecision(WESTERN, HAND), undefined); assert.equal(asked.length, 0);
});
await check("2.3 决策模型不可用时回到原来的核对；红旗病例不核", async () => {
  chat = (_user, request) => (request.model === "deepseek-flash" ? { relation: "无关", explains: false, betterName: "颈椎病待查" } : { why: "", confirmed: true });
  assert.equal((await western.westernVisitReasonDecision(WESTERN, HAND)).name, "颈椎病待查");
  decided.length = asked.length = 0;
  assert.equal(await western.westernVisitReasonDecision(WESTERN, { ...HAND, redFlag: true }), undefined); assert.equal(decided.length + asked.length, 0);
});

const VISIT = { chiefComplaint: "睡眠减少5年，腰背酸痛3天", presentHistory: "睡眠减少，腰背酸痛。", disease: "腰痛", picks: ["腰痛", "不寐"], leadProblem: "睡眠减少", recordText: "睡眠减少5年，腰背酸痛3天。" };
await check("2.4 中医病名对着后面的问题：选病第一个也要核，候选里有对得上的才要求重写", async () => {
  judge = (_state, question) => ("d0" in question.criteria ? { d0: 0.95, none: 0.05 } : { explains: 0.02, other: 0.97, unclear: 0.01 });
  const verdict = await tcm.checkDiseaseExplainsVisitReason(VISIT);
  assert.equal(verdict.status, "not_covered"); assert.equal(verdict.better, "不寐");
  judge = (_state, question) => ("d0" in question.criteria ? { d0: 0.3, none: 0.7 } : { explains: 0.02, other: 0.97, unclear: 0.01 });
  assert.equal((await tcm.checkDiseaseExplainsVisitReason(VISIT)).status, "covered", "没有更合适的病就不动");
  judge = (_state, question) => ("d0" in question.criteria ? { d0: 0.55, none: 0.45 } : { explains: 0.02, other: 0.97, unclear: 0.01 });
  assert.equal((await tcm.checkDiseaseExplainsVisitReason(VISIT)).status, "covered", "拿不准也不动");
  judge = (_state, question) => ("d0" in question.criteria ? ("d1" in question.criteria ? { d0: 0.48, d1: 0.3, none: 0.22 } : { d0: 0.5, none: 0.5 }) : { explains: 0.02, other: 0.97, unclear: 0.01 });
  assert.equal((await tcm.checkDiseaseExplainsVisitReason({ ...VISIT, picks: ["腰痛", "不寐", "郁病"] })).better, "不寐", "两个相近的病分票，取第一个");
  let called = 0; judge = (_state, question) => ("d1" in question.criteria ? { d0: 0.02, d1: 0.95, none: 0.03 } : { explains: 0.02, other: 0.97, unclear: 0.01 });
  const own = await tcm.checkDiseaseExplainsVisitReason({ ...VISIT, pickForLead: async () => { called += 1; return ["郁病"]; } });
  assert.equal(own.better, "郁病"); assert.equal(called, 1);
  called = 0; judge = () => ({ explains: 0.97, other: 0.02, unclear: 0.01 });
  assert.equal((await tcm.checkDiseaseExplainsVisitReason({ ...VISIT, pickForLead: async () => { called += 1; return []; } })).status, "covered"); assert.equal(called, 0);
});

await check("2.5 主诉只有几天的，教材定义写明是慢性的病（虚劳）不作候选；病程长的照常", async () => {
  judge = (_state, question) => ("none" in question.criteria ? Object.fromEntries(Object.keys(question.criteria).map((key, index, all) => [key, index === 0 ? (all.length > 1 ? 0.9 : 1) : key === "none" ? 0.1 : 0])) : { explains: 0.02, other: 0.97, unclear: 0.01 });
  const tired = { chiefComplaint: "全身乏力伴咳嗽3天", disease: "咳嗽", picks: ["虚劳", "咳嗽"], leadProblem: "全身乏力", recordText: "全身乏力伴咳嗽3天。" };
  assert.equal((await tcm.checkDiseaseExplainsVisitReason(tired)).status, "covered");
  assert.equal((await tcm.checkDiseaseExplainsVisitReason({ ...tired, chiefComplaint: "全身乏力1年，咳嗽3天" })).better, "虚劳");
});
await check("2.7 选病时就核主诉：第一个对着伴随问题时，把对着最前面问题的病提到最前；只有一个问题的、解释得了的不动", async () => {
  const pick = await lib("textbook-disease-pick.server.ts");
  const two = { id: "p", chiefComplaint: "睡眠减少5年，腰背酸痛3天", patient: { sex: "女", age: 50 }, symptoms: { 现病史: "睡眠减少，腰背酸痛。" }, conversation: [] };
  chat = (user) => ({ diseases: /腰背/u.test(user) ? ["腰痛", "不寐"] : ["不寐"] });
  judge = (_state, question) => ("none" in question.criteria ? { ...Object.fromEntries(Object.keys(question.criteria).map((key) => [key, 0])), d0: 0.95, none: 0.05 } : { explains: 0.02, other: 0.97, unclear: 0.01 });
  assert.deepEqual((await pick.pickTextbookDiseasesForCase(two)).slice(0, 2), ["不寐", "腰痛"]);
  judge = () => ({ explains: 0.97, other: 0.02, unclear: 0.01 }); assert.equal((await pick.pickTextbookDiseasesForCase(two))[0], "腰痛");
  decided.length = 0; assert.equal((await pick.pickTextbookDiseasesForCase({ ...two, chiefComplaint: "腰背酸痛3天" }))[0], "腰痛"); assert.equal(decided.length, 0);
});
await check("2.8 证名写了寒或热、病历里一条支持的表现都没有：点出来；有依据的、拿不准的、寒热错杂和虚热的不动", async () => {
  const half = (primarySyndrome, secondarySyndromes = []) => JSON.stringify({ overview: { tcmDiseaseName: "痹证", primarySyndrome, secondarySyndromes } });
  judge = (state, question) => (/支持“寒”/u.test(question.instructions) ? { yes: 0.02, no: 0.98 } : { yes: 0.97, no: 0.03 });
  const hit = await thermal.unsupportedThermalPole(half("风寒湿痹阻证"), "主诉：手部疼痛、麻木10天。");
  assert.deepEqual([hit?.word, hit?.syndrome], ["寒", "风寒湿痹阻证"]); assert.match(decided[0].state.病历, /手部疼痛/u);
  assert.equal((await thermal.unsupportedThermalPole(half("气虚证", ["风寒束表证"]), "主诉：乏力2天。"))?.syndrome, "风寒束表证", "兼证也核");
  assert.equal((await thermal.unsupportedThermalPole(half("风热犯表证"), "主诉：咽痛2天。")), undefined, "有依据的不动");
  judge = () => ({ yes: 0.15, no: 0.85 }); assert.equal(await thermal.unsupportedThermalPole(half("风寒袭肺证"), "主诉：咳白痰。"), undefined, "拿不准的不动");
  judge = () => ({ yes: 0.01, no: 0.99 }); const before = decided.length;
  for (const name of ["寒热错杂证", "虚热证", "虚火上炎证", "气滞血瘀证"]) assert.equal(await thermal.unsupportedThermalPole(half(name), "主诉：胃脘不适。"), undefined, name);
  assert.equal(decided.length, before, "这些证名不问");
  assert.equal(await thermal.unsupportedThermalPole("不是 JSON", "主诉：咳嗽。"), undefined); judge = () => "fail"; assert.equal(await thermal.unsupportedThermalPole(half("风寒束表证"), "主诉：咳嗽。"), undefined, "问不到就不动");
  judge = () => ({ yes: 0.02, no: 0.98 });
  assert.equal((await thermal.unsupportedThermalPole(half("肺气上逆证"), "主诉：咽痛、全身酸痛2天。"))?.word, "肺气上逆"); assert.match(decided.at(-1).questions.q.instructions, /肺气上逆/u);
  const text = thermal.unsupportedPoleRedrawInstruction(hit); assert.match(text, /都不写“寒”/u); assert.match(text, /风寒湿痹阻证/u);
});
await check("2.6 教材只给丸散的药（苏合香、冰片）不进汤剂；没药、青黛照旧", async () => {
  const decoction = await lib("herb-decoction-rules.ts"); const banned = (name) => Boolean(decoction.decoctionRuleForHerb(name)?.prohibited.includes("同煎"));
  for (const name of ["苏合香", "冰片", "马钱子"]) assert.ok(banned(name), name);
  for (const name of ["没药", "皂荚", "青黛", "琥珀", "三七", "沉香"]) assert.ok(!banned(name), name);
});

const CONTEXT = { recordText: "主诉：咳嗽3天。", conclusion: "咳嗽·风寒袭肺证；治法 疏风散寒" };
const ITEMS = [{ kind: "modification", judged: "咽痒加金沸草" }, { kind: "modification", judged: "流涕加辛夷" }];
await check("3.1 条目筛查：决策模型和小模型都说不合适才去掉；任一家认可、失败都留", async () => {
  const suspicious = (state) => (/金沸草/u.test(state.待判) ? { ok: 0.5, minor: 0.2, bad: 0.3 } : { ok: 0.95, minor: 0.04, bad: 0.01 });
  judge = suspicious; chat = () => ({ why: "不对症", v: "bad" });
  assert.deepEqual([...(await screen.unfitClinicalItems("prescribe", CONTEXT, ITEMS))], [0]); assert.equal(asked.length, 1, "只有被点名的那条去问小模型");
  chat = () => ({ why: "可以", v: "ok" }); assert.equal((await screen.unfitClinicalItems("prescribe", CONTEXT, ITEMS)).size, 0);
  chat = () => ({ nothing: 1 }); assert.equal((await screen.unfitClinicalItems("prescribe", CONTEXT, ITEMS)).size, 0);
  judge = () => "fail"; chat = () => ({ v: "bad" }); assert.equal((await screen.unfitClinicalItems("prescribe", CONTEXT, ITEMS)).size, 0);
});
const FINAL = { overview: { tcmDiseaseName: "闭经", primarySyndrome: "肾阴虚证", secondarySyndromes: [] }, therapy: { overallMethod: "滋肾养阴" }, formula: {
  candidates: [{ name: "左归丸加减", herbs: [{ name: "熟地黄", dose: "12g" }] }],
  modifications: [{ trigger: "盗汗", action: "加", herbName: "浮小麦", doseOrHandling: "15g", reason: "止汗" }, { trigger: "精神差", action: "加", herbName: "防风", doseOrHandling: "6g", reason: "" }],
  patentAndWestern: [{ type: "中成药", name: "二至丸", correspondingProblem: "闭经" }, { type: "西药", name: "阿司匹林肠溶片", correspondingProblem: "" }],
} };
await check("3.2 定稿处方：加减和中成药逐条筛，西药不问，去掉的只是那一条", async () => {
  judge = (state) => (/防风|二至丸/u.test(state.待判) ? { ok: 0.1, minor: 0.2, bad: 0.7 } : { ok: 0.95, minor: 0.04, bad: 0.01 }); chat = () => ({ v: "minor" });
  const result = await screen.withoutUnfitPrescriptionItems(structuredClone(FINAL), { recordText: "主诉：月经停闭1月余。盗汗。", prior: FINAL });
  assert.deepEqual(result.formula.modifications.map((row) => row.herbName), ["浮小麦"]); assert.deepEqual(result.formula.patentAndWestern.map((row) => row.name), ["阿司匹林肠溶片"]);
  assert.equal(decided.length, 3); assert.ok(decided.some((item) => /说明书功能主治：.{6}/u.test(item.state.待判)), "带说明书主治");
  judge = () => ({ ok: 1, minor: 0, bad: 0 }); const same = structuredClone(FINAL);
  assert.equal(await screen.withoutUnfitPrescriptionItems(same, { recordText: "主诉：月经停闭1月余。", prior: FINAL }), same);
});
await check("3.3 中医鉴别：筛掉的那条由补写补上，不会又补回同一个病", async () => {
  const overview = { tcmDiseaseName: "咳嗽", primarySyndrome: "风寒袭肺证", tcmDiseaseDifferentials: [
    { diseaseName: "喘证", reason: "同见咳嗽", distinguishingPoints: "本例无喘息", typicalManifestation: "喘促" }, { diseaseName: "肺痨", reason: "久咳", distinguishingPoints: "本例病程短", typicalManifestation: "咳血潮热" }], tcmDifferentials: [] };
  judge = (state) => (/肺痨/u.test(state.待判) ? { ok: 0.1, minor: 0.1, bad: 0.8 } : { ok: 0.97, minor: 0.02, bad: 0.01 });
  // 补写写得出时换掉；写不出、不足两项时把筛掉的放回（至少两项）。
  let topUp = ""; chat = (user) => { if (/待判/u.test(user)) return { v: "bad" }; topUp ||= user; return {}; };
  const kept = JSON.parse(await differential.completeTcmDiseaseDifferentials(JSON.stringify({ overview: structuredClone(overview) }), { recordText: "主诉：咳嗽3天。现病史：咳嗽，痰白。", patient: { sex: "男", age: 40 } }));
  assert.deepEqual(kept.overview.tcmDiseaseDifferentials.map((row) => row.diseaseName), ["喘证", "肺痨"], "补不出时不减少条数");
  chat = (user) => {
    if (/待判/u.test(user)) return { v: "bad" };
    let request = {}; try { request = JSON.parse(user); } catch { return {}; }
    const name = (request.textbookDifferentials || []).map((item) => item.diseaseName).find((item) => item !== "肺痨") || "感冒";
    return { differentials: [{ diseaseName: name, reason: "同见咳嗽", distinguishingPoints: "本例咳嗽、痰白，病程3天，未诉恶寒发热", typicalManifestation: "", nextCheck: "" }] };
  };
  const out = JSON.parse(await differential.completeTcmDiseaseDifferentials(JSON.stringify({ overview }), { recordText: "主诉：咳嗽3天。现病史：咳嗽，痰白。", patient: { sex: "男", age: 40 } }));
  assert.ok(!out.overview.tcmDiseaseDifferentials.some((row) => row.diseaseName === "肺痨")); assert.equal(out.overview.tcmDiseaseDifferentials.length, 2); assert.ok(topUp, "不足两项时发补写"); assert.doesNotMatch(topUp, /"name":"肺痨"/u);
});

await check("3.4 泄泻的教材鉴别「霍乱」是中医病名：留下，不改成「疫霍乱」；教材没列它的病照旧归一", async () => {
  const names = await lib("tcm-disease-differential-normalization.ts");
  assert.deepEqual(names.resolveTcmDiseaseDifferentialName("霍乱", "泄泻"), { action: "keep", name: "霍乱" });
  assert.notEqual(names.resolveTcmDiseaseDifferentialName("霍乱", "感冒").name, "霍乱");
});

const small = await lib("cross-model-small-task.server.ts");
const MESSAGES = [{ role: "system", content: "只输出 JSON。" }, { role: "user", content: "{}" }];
const json = (content) => (typeof content === "string" ? JSON.parse(content) : content);
const parseV = (content) => json(content)?.v;
await check("3.5 两家都说有才算数的核对：第一家说没有就不等第二家；第一家说有照旧等第二家", async () => {
  const late = { v: "有" };
  chat = (_user, request) => (request.model === "deepseek-flash" ? { v: "没有" } : late);
  slow = 600; const started = Date.now();
  const settled = await small.crossModelJsonTask("t35", "prescribe", MESSAGES, { maxTokens: 50, timeoutMs: 3_000, settles: (first) => first === "没有" }, parseV);
  assert.deepEqual(settled, ["没有", "没有"]); assert.ok(Date.now() - started < 500, `不等第二家 ${Date.now() - started}ms`);
  chat = () => ({ v: "有" }); const again = Date.now();
  assert.deepEqual(await small.crossModelJsonTask("t35b", "prescribe", MESSAGES, { maxTokens: 50, timeoutMs: 3_000, settles: (first) => first === "没有" }, parseV), ["有", "有"]);
  assert.ok(Date.now() - again >= 590, "第一家说有，要等第二家"); slow = 0;
});
await check("3.7 相似处写得弱的鉴别：补写之后仍不足两项时放回来，不留空栏；够两项时照旧去掉", () => {
  const wrap = (rows) => `<!-- DIAGNOSIS_JSON_START -->${JSON.stringify({ stage: "diagnose", overview: { tcmDiseaseName: "牙痛", tcmDiseaseDifferentials: rows } })}<!-- DIAGNOSIS_JSON_END -->`;
  const names = (rows) => JSON.parse(normalization.normalizeM03TcmDiseaseDifferentialNames(wrap(rows), "主诉：右下牙痛3天\n现病史：右侧下牙及牙龈疼痛，口渴喜冷饮。").split("START -->")[1].split("<!--")[0]).overview.tcmDiseaseDifferentials.map((row) => row.diseaseName);
  const weak = { diseaseName: "头痛", reason: "胃火可上攻头面致痛", distinguishingPoints: "本例疼痛局限于右侧下牙及牙龈，未诉头痛" }, good = { diseaseName: "口疮", reason: "同有口渴喜冷饮", distinguishingPoints: "本例未诉口腔溃疡" }, other = { diseaseName: "喉痹", reason: "同有口渴喜冷饮", distinguishingPoints: "本例疼痛在牙龈，未诉咽痛" };
  assert.deepEqual(names([weak, good, other]), ["口疮", "喉痹"]); assert.deepEqual(names([weak, good]), ["口疮", "头痛"]); assert.deepEqual(names([weak]), ["头痛"]);
});
await check("3.6 提名后的复核可以换成逐条筛查：按筛查结果留去；筛查不可用时回到逐条问第二家", async () => {
  chat = (user) => (/复核/u.test(user) ? { confirmed: false } : { items: ["甲", "乙"] });
  const propose = { messages: MESSAGES, maxTokens: 50, parse: (content) => json(content)?.items };
  const verify = (item) => ({ messages: [MESSAGES[0], { role: "user", content: `复核${item}` }], maxTokens: 50, parse: (content) => json(content)?.confirmed });
  const run = (verifyAll) => small.proposeTwiceThenVerifyAll("t36", "prescribe", propose, (item) => item, verify, 5, 3_000, undefined, { verifyAll });
  assert.deepEqual(await run(async (items) => items.map((item) => item === "甲")), ["甲"]); assert.ok(!asked.some((item) => /复核/u.test(item.user)), "不再逐条问第二家");
  assert.deepEqual(await run(async () => undefined), []); assert.ok(asked.some((item) => /复核/u.test(item.user)));
});

const prior = (disease, syndrome, direction = "按本例病机与治法自拟组方") => ({ schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose",
  overview: { tcmDiseaseName: disease, primarySyndrome: syndrome, primarySyndromeResolution: "bounded", secondarySyndromes: [], recommendedFormulaDirection: direction, recommendedFormulaNames: [], tcmDifferentials: [], tcmDiseaseDifferentials: [] },
  westernDiagnosis: { primary: { name: "头痛待查", supportingFacts: [] }, candidates: [], differentials: [] }, therapy: { overallPrinciple: "调理阴阳", overallMethod: "理气止痛", subTherapies: [] },
  pathogenesis: { chain: [{ nodeId: "P1", patientFact: "腹痛", syndromeEvidence: "腹痛", pathogenesis: "气机不畅", therapyDirection: "理气止痛" }], uncertainties: [] } });
const state = (extra = {}) => terminology.normalizeCaseStateInput({ id: "r1110", chiefComplaint: "腹痛3天", patient: { sex: "女", age: 40 }, symptoms: { 现病史: "腹部隐痛3天。" }, conversation: [], ...extra });
const promptFor = (value, extra = {}) => prompts.buildPrescribePrompt({ ...state(extra), reasoningDiagnose: value });
await check("4.1 没有锁定方：提示词给通治底方和组方次序；有锁定方、教材代表方时不给", () => {
  const text = promptFor(prior("腹痛", "气机郁滞证"));
  assert.match(text, /没有锁定成方时怎样组方/u); assert.match(text, /芍药甘草汤（《幼幼集成》「此方无论寒热虚实，一切腹痛，服之神效。」）/u); assert.match(text, /同一类药（理气、活血、止咳、祛湿各算一类）不超过三味/u);
  assert.doesNotMatch(promptFor(prior("感冒", "风寒束表证", "荆防败毒散加减")), /没有锁定成方时怎样组方/u);
  const textbook = promptFor(prior("感冒", "风寒束表证")); assert.match(textbook, /教材/u); assert.doesNotMatch(textbook, /没有锁定成方时怎样组方/u, "教材有代表方可承接的，照教材");
  assert.doesNotMatch(promptFor(prior("腹痛", "气机郁滞证", "柴胡疏肝散加减")), /没有锁定成方时怎样组方/u, "辨证写了方名的照那首方，不换底方");
});
await check("4.2 证名写明了寒热虚实的不列通治方，没有通治方的病只给次序；选了味数时不写 6–10 味", () => {
  assert.doesNotMatch(general.generalFormulaBaseContext("腹痛", "寒凝气滞证"), /芍药甘草汤/u);
  const none = general.generalFormulaBaseContext("耳鸣耳聋", "气机失调证"); assert.match(none, /耳病要有通耳窍的药/u); assert.match(none, /没有合适的通治方作底/u);
  assert.match(none, /全方 6–10 味/u); assert.doesNotMatch(general.generalFormulaBaseContext("咳嗽", "肺气上逆证", { herbCountPreference: "between_10_15" }), /6–10 味/u);
  assert.match(none, /主症有药直接管，君药就从这一步里出/u);
  for (const syndrome of ["痰湿内扰证", "心肾阴虚证", "寒凝气滞证"]) assert.match(general.generalFormulaBaseContext("不寐", syndrome), /君药对着已定证候的主要病机/u, syndrome);
  process.env.CDSS_M04_GENERAL_FORMULA_BASE = "false";
  try { assert.doesNotMatch(promptFor(prior("腹痛", "气机郁滞证")), /没有锁定成方时怎样组方/u); } finally { delete process.env.CDSS_M04_GENERAL_FORMULA_BASE; }
});
await check("4.4 没锁方时药味名单只举例、不列不相干的检索方；锁了方的照旧给全名单和检索记录", () => {
  const self = promptFor(prior("腹痛", "气机郁滞证")); const line = (text) => /君臣佐使均可选[^\n]*/u.exec(text)?.[0] || "";
  assert.match(self, /每个方向只举了几味作例子/u); assert.doesNotMatch(self, /仅可作臣佐使配伍，不得为君[^\n]*：/u); assert.doesNotMatch(self, /M03后方剂精确检索记录/u);
  process.env.CDSS_M04_GENERAL_FORMULA_BASE = "false";
  try { const full = promptFor(prior("腹痛", "气机郁滞证")); assert.ok(line(full).length > line(self).length * 2, `${line(full).length} / ${line(self).length}`); assert.match(full, /M03后方剂精确检索记录/u); } finally { delete process.env.CDSS_M04_GENERAL_FORMULA_BASE; }
  assert.match(promptFor(prior("感冒", "风寒束表证", "荆防败毒散加减")), /M03后方剂精确检索记录/u);
});
await check("4.5 没锁方时举的例子：按教材代表方里的使用频次排，理气只举三味，有毒的、教材方里没用过的不举", () => {
  const withMethod = (method, syndrome = "气机失调证", disease = "腹痛") => { const value = prior(disease, syndrome); value.therapy.overallMethod = method; value.pathogenesis.chain[0].therapyDirection = method; return promptFor(value); };
  const listed = (text, direction) => (new RegExp(`- ${direction}方向（君臣佐使均可选）：([^\\n]*)`, "u").exec(text)?.[1] || "").replace(/\[[^\]]*\]/gu, "").split("、").filter(Boolean);
  assert.deepEqual(listed(withMethod("理气和胃"), "理气"), ["陈皮", "枳壳", "香附"]);
  const blood = listed(withMethod("活血通络", "经络痹阻证", "痹证"), "活血"); assert.equal(blood[0], "川芎"); assert.equal(blood.length, 5); assert.ok(!blood.includes("水蛭"), blood.join());
  const calm = listed(withMethod("宁心安神", "心神不宁证", "不寐"), "安神"); assert.ok(calm.includes("酸枣仁") && !calm.includes("朱砂"), calm.join());
  assert.ok(!listed(withMethod("润肠通便", "肠腑气滞证", "便秘"), "泻下").includes("芜花"));
  const uses = textbook.textbookHerbUseCount; assert.ok(uses("陈皮") > uses("枳壳") && uses("枳壳") > 0 && uses("水蛭") === 0);
  process.env.CDSS_M04_GENERAL_FORMULA_BASE = "false";
  try { assert.ok(listed(withMethod("理气和胃"), "理气").length > 5, "锁了方的、旧写法的名单不动"); } finally { delete process.env.CDSS_M04_GENERAL_FORMULA_BASE; }
});
await check("4.3 通治方表：每首的药都在库里、有剂量依据，引文与书名齐全", () => {
  const table = JSON.parse(readFileSync("src/data/tcm-general-formulas.source.json", "utf8")).formulas;
  assert.ok(table.length >= 20);
  for (const row of table) {
    assert.ok(row.quote && /^《.+》/u.test(row.book) && row.diseases.length > 0, row.formula);
    for (const herb of row.herbs) assert.ok(herbs.getTcmHerbDoseLimit(herb), `${row.formula} ${herb} 没有剂量依据`);
  }
});

const gate = (extra) => safety.evaluateSafetyGate(state(extra));
const CHEST = { chiefComplaint: "胸部不适伴咳嗽2天", patient: { sex: "男", age: 75 }, symptoms: { 现病史: "患者2天前出现胸部不适，伴间断咳嗽。无胸闷、心悸。发病以来未行心电图检查。" } };
await check("5.1 中老年新发胸部不适：24 小时内做心电图，不报红旗、照常给剂量", () => {
  const result = gate(CHEST); const target = safety.priorityEvaluationFollowupTarget({ ...state(CHEST), safetyGate: result });
  assert.equal(result.status === "red_flag", false); assert.equal(target?.pathway, "new_chest_discomfort"); assert.equal(target?.window, "within_24h");
  const other = { ...CHEST, chiefComplaint: "胸部不适2天，高血压10年" }; assert.equal(safety.priorityEvaluationFollowupTarget({ ...state(other), safetyGate: gate(other) })?.pathway, "new_chest_discomfort");
  for (const other of [{ ...CHEST, patient: { sex: "男", age: 22 } }, { ...CHEST, chiefComplaint: "咳嗽2天", symptoms: { 现病史: "咳嗽2天，无胸部不适。" } },
    { ...CHEST, chiefComplaint: "胸部不适3月", symptoms: { 现病史: "胸部不适3月。" } },
    { ...CHEST, chiefComplaint: "胸部不适3年", symptoms: { 现病史: "胸部不适3年，近2天胸部不适仍有。" } },
    { ...CHEST, chiefComplaint: "心前区不适近10年", symptoms: { 现病史: "心前区不适已经持续了近10年。阵发性心前区不适，伴有打嗝，每晚睡3到5小时。" } }, { ...CHEST, symptoms: { 现病史: "2天前出现胸部不适，外院心电图正常。" } }]) {
    assert.notEqual(safety.priorityEvaluationFollowupTarget({ ...state(other), safetyGate: gate(other) })?.pathway, "new_chest_discomfort", JSON.stringify(other));
  }
});
await check("5.2 登记 0 岁、病历是成人：追问里系统自己写的「患儿」不算病历说的；病历本身写患儿的照旧", () => {
  const adult = { chiefComplaint: "右季肋部疼痛3天", patient: { sex: "男", age: 0 }, vitals: { BP: "123/80" }, symptoms: { 现病史: "3天前出现右季肋部疼痛。", 个人史: "不饮酒" },
    conversation: [{ role: "assistant", content: "患儿目前吃奶或进食情况如何？" }, { role: "user", content: "患儿吃奶或进食与平时相仿" }] };
  assert.ok(!JSON.stringify(gate(adult).missingItemCodes || gate(adult)).includes("pediatric_age_unknown"));
  const child = { ...adult, patient: { sex: "男" }, conversation: [], symptoms: { 现病史: "患儿3天前出现腹痛。" } };
  assert.ok(JSON.stringify(gate(child)).includes("pediatric_age_unknown"));
});

await check("5.3 大便颜色变深又出冷汗、晕厥或面色苍白：报红旗；只有颜色变深、循环表现被否认的不报；已写黑便的不重复报", () => {
  const seen = (text) => gate({ patient: { sex: "女", age: 40 }, chiefComplaint: "头痛3天", symptoms: { 现病史: text }, vitals: { BP: "120/70" } }).redFlags.filter((item) => /消化道出血/u.test(item));
  assert.equal(seen("近2-3天大便色深、黏滞。大便色深时伴头晕、心慌或出冷汗。").length, 1);
  for (const text of ["近2天大便颜色偏深、黏滞，胃脘隐痛。", "大便颜色偏深，否认冷汗、晕厥。", "昨日出冷汗。近2天大便颜色偏深。"]) assert.equal(seen(text).length, 0, text);
  assert.equal(seen("近2天黑便，大便色深，伴头晕、出冷汗。").length, 1);
});

const ACONITE = (record) => {
  const content = `<!-- DIAGNOSIS_JSON_START -->${JSON.stringify({ stage: "prescribe", overview: { primarySyndrome: "寒湿痹阻证" }, formula: { candidates: [{ name: "本例辨证组方", formulaNames: [], herbs: [
    { name: "桂枝", dose: "9g", role: "君" }, { name: "制川乌", dose: "3g", role: "臣" }, { name: "白芍", dose: "9g", role: "臣" }, { name: "白术", dose: "9g", role: "佐" }, { name: "炙甘草", dose: "6g", role: "使" }], decoction: { method: "" } }] } })}<!-- DIAGNOSIS_JSON_END -->`;
  return modSafety.dropSafetyConflictingM04CandidateHerbs(content, record);
};
await check("6.1 记有高血压、心脏病或肾功能减退的，制川乌不由系统定量；家里人有病、没有这些病的照旧", () => {
  assert.doesNotMatch(ACONITE("患者年龄：78岁。既往史：高血压。"), /"name": ?"制川乌"/u); assert.match(ACONITE("患者年龄：78岁。既往史：高血压。"), /病历记有高血压、心脏病或肾功能减退/u);
  assert.doesNotMatch(ACONITE("患者年龄：58岁。既往史：肾功能下降。"), /"name": ?"制川乌"/u);
  assert.match(ACONITE("患者年龄：45岁。既往史：否认高血压。家族史：母亲高血压。"), /"name": ?"制川乌"/u);
});

const BASIS = (over) => ({ summary: "急性起病的咽部不适", criteria: [{ point: "上呼吸道卡他症状", quote: "咽痛2天" }], negatives: [], established: "yes", hypotheses: [], supportedName: "", establishmentQuote: "", level: "依据上呼吸道症状即可诊断", exclude: ["流行性感冒"],
  text: "急性起病的咽痛2天，伴流涕，符合急性上呼吸道感染的上呼吸道症状，依据症状即可诊断，需与流行性感冒鉴别。", ...over });
const URTI = { name: "急性上呼吸道感染", recordText: "患者年龄：30岁。主诉：咽痛2天，伴流涕。现病史：2天前受凉后出现咽痛、流涕。既往史：高血压10年。", listedNames: [] };
await check("7.1 病程核对看病历：时长和它说的事对得上就算对（换了说法也算），安到另一件事上、病历里没有的才不行", () => {
  for (const text of ["咽痛2天", "近2天咽痛流涕", "咽喉疼痛2天", "起病2天，以咽痛流涕为主"]) assert.equal(course.misplacedCourse(text, URTI.recordText, ""), false, text);
  assert.equal(course.misplacedCourse("咽痛流涕10年", URTI.recordText, ""), true, "高血压的10年安到咽痛上"); assert.equal(course.misplacedCourse("咽痛5天", URTI.recordText, ""), true, "病历没有5天");
  assert.equal(course.misplacedCourse("病程未满8周", URTI.recordText, "8周"), false, "诊断标准里的门槛"); assert.equal(course.misplacedCourse("手部疼痛10天，咽痛2天", "主诉：手部疼痛、麻木10天，咽痛2天，牙痛1天", ""), false);
  assert.equal(course.misplacedCourse("头晕5天", URTI.recordText, ""), true, "病历没有的时长");
  assert.equal(course.misplacedCourse("咽痛1天", "主诉：手部疼痛、麻木10天，咽痛2天，牙痛1天", ""), true, "1天说的是牙痛");
  assert.equal(course.misplacedCourse("牙痛10天", "主诉：手部疼痛、麻木10天，咽痛2天，牙痛1天", ""), true);
});
await check("7.2 待查的西医名：不要求列满足了哪条要点，成句说的是同一件事即可；确诊名照旧要求", () => {
  const pending = { name: "排尿困难待查", recordText: "患者年龄：70岁。主诉：排尿不畅半年。现病史：排尿等待、排尿不畅半年。", listedNames: [] };
  const text = "老年男性排尿等待、排尿不畅半年，病因尚不明确，尚缺前列腺超声及尿流率检查，需排除前列腺增生。".replace("男性", "患者");
  const proposal = BASIS({ criteria: [], established: "no", level: "尚缺前列腺超声及尿流率检查", exclude: ["前列腺增生"], text });
  assert.equal(basis.westernBasisIssue(proposal, pending), undefined); assert.equal(basis.westernBasisIssue({ ...proposal, text: text.replaceAll("排尿", "睡眠") }, pending), "text_misses_name");
  assert.equal(basis.westernBasisIssue({ ...proposal, text: `${text}暂作胃部不适待查。` }, pending), "text_misses_name", "另立了一个待查");
  assert.equal(basis.westernBasisIssue(BASIS({ text: BASIS({}).text.replace("符合急性上呼吸道感染的", "符合") }), URTI), "text_misses_name"); assert.equal(basis.westernBasisIssue(BASIS({ text: BASIS({}).text.replace("符合急性上呼吸道感染的", "符合上呼吸道感染的") }), URTI), undefined, "急性写在前面就行");
  assert.equal(basis.westernBasisIssue(BASIS({}), URTI), undefined); assert.equal(basis.westernBasisIssue(BASIS({ criteria: [] }), URTI), "no_grounded_criteria");
});
await check("7.3 成句里不合适的分句整个去掉、其余照用：讲病历本身的；已确立又说尚缺检查的；待查又说可以诊断的", async () => {
  assert.equal(basis.tidiedWesternBasisText("咽痛流涕2天，符合上呼吸道感染表现，肺部体征未记录，可临床诊断；尚缺血象确认，需与流感鉴别。", "established"), "咽痛流涕2天，符合上呼吸道感染表现，可临床诊断，需与流感鉴别。".replace("诊断，需", "诊断；需"));
  assert.equal(basis.tidiedWesternBasisText("头晕数日，可临床诊断，尚缺头颅影像检查。", "pending"), "头晕数日，尚缺头颅影像检查。");
  assert.equal(basis.tidiedWesternBasisText("反酸烧心，尚缺胃镜确认。", "other"), "反酸烧心，尚缺胃镜确认。", "还没确立的要说清缺什么");
  const western = JSON.stringify({ westernDiagnosis: { primary: { name: URTI.name, clinicalRationale: "原句" }, candidates: [{ name: URTI.name }] } });
  const out = JSON.parse(await basis.withAuthoredWesternBasis(western, { recordText: URTI.recordText, chiefComplaint: "咽痛2天" }, Promise.resolve({ name: URTI.name, proposal: BASIS({ text: BASIS({}).text.replace("依据症状即可诊断，", "依据症状即可诊断；尚缺血象及咽部体征确认，") }) })));
  assert.match(out.westernDiagnosis.primary.clinicalRationale, /依据症状即可诊断；需与流行性感冒鉴别/u);
  const kept = JSON.parse(basis.withNameMatchingBasisCertainty(JSON.stringify({ westernDiagnosis: { primary: { name: "急性上呼吸道感染待查", clinicalRationale: "咳嗽2天伴发热1天，表现符合急性上呼吸道感染，但病历未记录咽痛、流涕等伴随症状，需与社区获得性肺炎、流行性感冒鉴别。" }, candidates: [] } }), "主诉：咳嗽2天，发热1天"));
  assert.doesNotMatch(kept.westernDiagnosis.primary.clinicalRationale, /病历/u, "用模型原句时也去掉"); assert.match(kept.westernDiagnosis.primary.clinicalRationale, /需与社区获得性肺炎/u);
  // 凭症状就能诊断的病（要点表没有必需检查和病程门槛）：没查血常规不等于不能确诊，病名不改成待查；要靠检查的照旧待查。
  const named = (name, text) => JSON.parse(basis.withNameMatchingBasisCertainty(JSON.stringify({ westernDiagnosis: { primary: { name, clinicalRationale: text }, candidates: [] } }), "主诉：咳嗽2天，发热1天")).westernDiagnosis.primary;
  const flu = named("急性上呼吸道感染", "咳嗽2天伴发热1天，表现符合急性上呼吸道感染，未查咽部及血常规，尚不能确诊；需与社区获得性肺炎、流行性感冒鉴别。");
  assert.equal(flu.name, "急性上呼吸道感染"); assert.doesNotMatch(flu.clinicalRationale, /不能确诊|未查/u);
  assert.match(basis.tidiedWesternBasisText("腹胀2月，病程未满6个月，尚不能确诊。", "other"), /尚不能确诊/u);
  for (const [name, established, want] of [["急性上呼吸道感染", false, "established"], ["急性上呼吸道感染待查", true, "pending"], ["功能性消化不良", false, "other"], ["社区获得性肺炎", false, "other"], ["社区获得性肺炎", true, "established"]]) assert.equal(basis.basisCertainty(name, established), want, `${name} ${established}`);
  assert.equal(named("社区获得性肺炎", "咳嗽2天伴发热1天，考虑社区获得性肺炎，未查胸部影像，尚不能确诊；需与急性支气管炎、流行性感冒鉴别。").name, "社区获得性肺炎待查");
  assert.equal(basis.examFindingNotInRecord("目前缺乏神经系统体征及影像检查，需排除脑梗死。", "头晕3天"), false); assert.equal(basis.examFindingNotInRecord("肺部无异常体征，符合上感。", "咽痛2天"), true);
  assert.equal(basis.examFindingNotInRecord("肺部无异常体征，尚缺血象检查。", "咽痛2天"), true, "后半句说没查，不给前半句的查体开脱");
});
await check("7.4 定稿通读改写依据：过同一套核对才采用，讲病历本身的分句去掉；编了查体、病程、年龄的保留原句", () => {
  const record = "患者年龄：6岁。主诉：腹痛1小时。现病史：早餐后腹痛1小时。";
  const said = (text) => basis.reviewedWesternBasis(text, "腹痛待查", record);
  assert.equal(said("早餐后腹痛1小时，病历未记录呕吐、腹泻，尚缺腹部查体及血常规检查，需排除急性阑尾炎、肠套叠。"), "早餐后腹痛1小时，尚缺腹部查体及血常规检查，需排除急性阑尾炎、肠套叠。");
  for (const text of ["早餐后腹痛3天，尚缺腹部查体及血常规检查，需排除急性阑尾炎、肠套叠等外科急腹症。", "腹部无压痛等阳性体征，早餐后腹痛1小时，需排除急性阑尾炎、肠套叠等外科急腹症。", "男性患儿早餐后腹痛1小时，尚缺腹部查体及血常规，需排除急性阑尾炎、肠套叠等。", "腹痛待查。"]) assert.equal(said(text), undefined, text);
  const review = readFileSync("src/lib/final-consistency-review.server.ts", "utf8"); assert.match(review, /const basis = context\.recordText \? reviewedWesternBasis\(value/u);
});
await check("8.1 逐味人群提示这一段净化器不动：男性病人第一味是「孕期慎用」时，后面麻黄、川芎的提示不跟着丢", () => {
  const state = { patient: { sex: "男", age: 78 }, chiefComplaint: "手部疼痛10天", symptoms: {}, vitals: {}, conversation: [] };
  const wrap = (text) => `<!-- DIAGNOSIS_JSON_START -->\n${JSON.stringify({ stage: "prescribe", formula: { candidates: [{ notApplicable: text }] } })}\n<!-- DIAGNOSIS_JSON_END -->`;
  const out = safety.sanitizeUngroundedRedFlagNegations(wrap("孕妇不宜用本方。按本例情况已去除：制川乌（病历记有心血管病）；各药毒性与特殊人群提示：薏苡仁（孕期/妊娠慎用）；麻黄（心血管病、老年人慎用）；川芎（出血倾向/月经期/抗凝状态慎用）。"), state);
  assert.match(out, /各药毒性与特殊人群提示：薏苡仁（孕期\/妊娠慎用）；麻黄（心血管病、老年人慎用）；川芎（出血倾向\/月经期\/抗凝状态慎用）。/u); assert.doesNotMatch(out, /孕妇不宜/u, "这一段之前的照旧按男性去掉");
});
await check("8.2 教材只写「患儿」操作的推拿节给 12 岁以下用；13 岁不给", () => {
  const plan = (patientAgeYears) => nondrug.textbookTreatmentPlan({ projectCode: "tuina", diseaseNames: ["咳嗽"], westernNames: [], signedSyndromeText: "肺气上逆证", currentFacts: "咳嗽、咳痰", patientAgeYears });
  assert.ok(plan(5)); assert.equal(plan(13), undefined);
});
await check("8.3 疗效评价里的「四肢转暖」：病历没提过手脚冷暖的不写", () => {
  assert.doesNotMatch(followup.efficacyCriteriaForRecord("咳嗽减轻，四肢温暖、精力恢复。", "主诉：咳嗽3天"), /四肢/u); assert.match(followup.efficacyCriteriaForRecord("咳嗽减轻，四肢温暖、精力恢复。", "主诉：咳嗽3天，手脚凉"), /四肢温暖/u);
});
await check("8.4 病位、病性里混进的 JSON 碎片不算条目", () => {
  const half = merge.parseM03TcmHalf(JSON.stringify({ pathogenesis: { locationDifferentiation: { items: ["details:[]", "resolution:", "unresolved", "经络"] }, natureDifferentiation: { items: ["气滞", "bounded"] } } }));
  assert.deepEqual([half.pathogenesis.locationDifferentiation.items, half.pathogenesis.natureDifferentiation.items], [["经络"], ["气滞"]]);
});

await check("9.1 教材取不出主症时保留模型写的典型表现；写到本例、整段定义、只讲病因的不用；教材有主症的用教材", async () => {
  for (const [value, want] of [["气喘、咳嗽、痰壅、发热", "气喘、咳嗽、痰壅、发热"], ["本例咳嗽伴发热", ""], ["是感受暑热病邪引起的一种急性外感热病", ""], ["头痛", ""], ["为胸胁胀痛，持续不解", "胸胁胀痛，持续不解"], ["声".repeat(61), ""], [undefined, ""]]) assert.equal(textbook.modelTypicalManifestation(value), want);
  assert.equal(textbook.textbookDiseaseTypicalManifestation("肺炎喘嗽"), "");
  const payload = (stage) => ({ schemaVersion: "tcm-cdss-reasoning-v2", stage, westernDiagnosis: { primary: { name: "急性支气管炎", clinicalRationale: "" }, candidates: [], differentials: [] }, pathogenesis: {}, therapy: {}, overview: { tcmDiseaseName: "咳嗽", primarySyndrome: "风寒袭肺证", tcmDifferentials: [], tcmDiseaseDifferentials: [
    { diseaseName: "肺炎喘嗽", reason: "同有咳嗽", distinguishingPoints: "本例未诉气喘", typicalManifestation: "气喘、咳嗽、痰壅、发热", nextCheck: null },
    { diseaseName: "哮病", reason: "同有咳嗽", distinguishingPoints: "本例无哮鸣", typicalManifestation: "模型随手写的一句", nextCheck: null }] } });
  const rows = surface.projectDeliveredReasoning(payload("diagnose"), { recordText: "主诉：咳嗽3天" }).overview.tcmDiseaseDifferentials;
  assert.equal(rows.find((row) => row.diseaseName === "肺炎喘嗽").typicalManifestation, "气喘、咳嗽、痰壅、发热");
  const fromBook = textbook.textbookDiseaseTypicalManifestation("哮病"); assert.ok(fromBook.length >= 4); assert.equal(rows.find((row) => row.diseaseName === "哮病").typicalManifestation, fromBook);
  const parsed = differential.parseAuthoredTcmDiseaseDifferentials(JSON.stringify({ differentials: [{ diseaseName: "肺炎喘嗽", reason: "同有咳嗽", distinguishingPoints: "本例咳嗽为主，未诉气喘发热", typicalManifestation: "气喘、咳嗽、痰壅、发热", nextCheck: "" }] }), (name) => name, 2, "主诉：咳嗽3天");
  assert.equal(parsed[0].typicalManifestation, "气喘、咳嗽、痰壅、发热", "补写的鉴别同样处理");
});
await check("9.2 依据引的检查已点出这个病名：「目前依据尚不足以确诊」那一小句不留、病名不带待查；检查没做的照旧待查", () => {
  const record = "主诉：上腹部灼热反复3年。现病史：上腹灼热、口干。胃镜提示浅表性胃炎。";
  const text = "反复上腹灼热伴口干，胃镜提示浅表性胃炎，目前依据尚不足以确诊，需与消化性溃疡鉴别。";
  assert.deepEqual({ ...testClaims.settleWesternDiagnosisBasis("慢性浅表性胃炎", text, record) }, { name: "慢性浅表性胃炎", basis: "反复上腹灼热伴口干，胃镜提示浅表性胃炎，需与消化性溃疡鉴别。" });
  // 依据句把「X待查」又说一遍（真实病例回放：模型写「…；目前依据尚不足以确诊，慢性浅表性胃炎待查」）：同样按检查结果算已确立，这两小句都不留。
  const echoed = "反复上腹灼热伴口干，胃镜提示浅表性胃炎；目前依据尚不足以确诊，慢性浅表性胃炎待查，需与消化性溃疡鉴别。";
  for (const name of ["慢性浅表性胃炎", "慢性浅表性胃炎待查"]) assert.deepEqual({ ...testClaims.settleWesternDiagnosisBasis(name, echoed, record) }, { name: "慢性浅表性胃炎", basis: "反复上腹灼热伴口干，胃镜提示浅表性胃炎；需与消化性溃疡鉴别。" });
  // 病史里写着同一个症状不等于查清了：症状待查的名字和「尚缺喉镜检查确认」照留（回放抓到三份被误删）。
  const hoarse = testClaims.settleWesternDiagnosisBasis("声音嘶哑待查", "声音嘶哑、咽干2月，尚缺喉镜检查确认，需排除喉癌。", "主诉：声音嘶哑、咽干2月。现病史：患者2月前出现声音嘶哑。既往史：高血压病史。");
  assert.equal(hoarse.name, "声音嘶哑待查"); assert.match(hoarse.basis, /尚缺喉镜检查确认/u);
  assert.equal(testClaims.settleWesternDiagnosisBasis("偏头痛", "头痛反复3天，目前依据尚不足以确诊，需与紧张性头痛鉴别。", "主诉：头痛3天").name, "偏头痛待查", "没有检查点名的，依据说不足以确诊就待查");
  assert.equal(basis.tidiedWesternBasisText("咽痛2天，可临床诊断，尚不足以确诊，需与流感鉴别。", "established"), "咽痛2天，可临床诊断，需与流感鉴别。", "凭症状就能诊断的病照旧去掉这一小句");
});
await check("9.3 「排查糖尿病」是检查建议，不算患者有糖尿病；写着病史的照旧算", () => {
  const state = (text) => ({ chiefComplaint: "头晕", symptoms: { 现病史: text }, vitals: {}, conversation: [] });
  for (const text of ["体检甘油三酯5.8，建议排查糖尿病、脂肪肝等代谢相关问题", "警惕糖尿病"]) assert.equal(safety.diabetesRecorded(state(text)), false, text);
  for (const text of ["糖尿病史5年", "既往高血压、2型糖尿病", "平素血糖控制欠佳", "已排查甲亢，糖尿病10年"]) assert.equal(safety.diabetesRecorded(state(text)), true, text);
});
await check("9.4 孕期提示按药典分档：药典写慎用的不写禁用，只凭类别带上的写慎用；药典禁用的照写禁用", () => {
  const note = (name) => boundary.herbBoundaryNote(herbs.getTcmHerbGenerationSafetyProfile(name));
  for (const name of ["附子", "桃仁", "苦杏仁"]) { assert.match(note(name), /孕期\/妊娠[^；]*慎用/u, name); assert.doesNotMatch(note(name), /孕期\/妊娠[^；]*禁用/u, name); }
  for (const name of ["莪术", "藜芦"]) assert.match(note(name), /孕期\/妊娠禁用/u, name);
  assert.match(note("附子"), /哺乳期禁用/u, "哺乳期一档不动");
  assert.ok(herbs.getTcmHerbGenerationSafetyProfile("附子").populationRules.some((rule) => rule.population === "孕期/妊娠" && rule.severity === "HIGH"), "已孕患者不进方的规则不变");
});
await check("9.5 鉴别要点里「未诉某表现，暂不能排除」去掉后半句；检查没做所以不能排除的照留", () => {
  const tidy = normalization.withoutTcmDifferentialDeferral;
  assert.equal(tidy("本例以咳嗽为主，未诉气喘、痰壅、发热，暂不能排除"), "本例以咳嗽为主，未诉气喘、痰壅、发热");
  assert.equal(tidy("本例病程3天，未诉喘息气促，暂不能据此排除肺胀。"), "本例病程3天，未诉喘息气促。");
  assert.equal(tidy("未诉气喘、发热，暂不能排除肺炎喘嗽，需结合听诊及必要检查鉴别"), "未诉气喘、发热");
  for (const text of ["本例无胸闷心悸；但未行心电图及心肌标志物，不能排除。", "目前未诉胸闷；但无心电图及心肌标志物，不能排除", "有性生活史，经量减少，仍不能排除"]) assert.equal(tidy(text), text);
});
await check("9.6 「今日晨起咳少量痰」与「晨起咳少量痰」是同一个加减条件", () => {
  assert.equal(compiler.distinctModificationConditions([{ trigger: "晨起咳少量痰" }, { trigger: "本例已见今日晨起咳少量痰" }]), 1);
  assert.equal(compiler.distinctModificationConditions([{ trigger: "昨日发热" }, { trigger: "咳嗽" }]), 2);
});

await new Promise((done) => server.close(done));
if (process.exitCode) console.error("test:r1110-main 失败"); else console.log(`test:r1110-main 通过（${cases} 组）`);
