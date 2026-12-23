#!/usr/bin/env node
/**
 * 第一一四轮合并批（2026-12-23）：辨证的会诊意见（consult-opinion.server.ts）与「有没有人在等」（stage-attention.ts）。
 * 模型与决策接口都用本机桩，不发外网请求。反证见 ~/runlogs/cdss-r114-20261222/cp/。
 */
import assert from "node:assert/strict";
import { createJiti } from "jiti";

Object.assign(process.env, { NODE_ENV: "test", OPENAI_API_KEY: "test", OPENAI_BASE_URL: "https://api.deepseek.com/v1", OPENAI_MODEL: "deepseek-flash", AI_TEXT_PROVIDER: "openai-compatible",
  CONTROLLED_TERMINOLOGY_MODEL: "deepseek-flash", CDSS_MODEL_CALL_MEMO: "false", CDSS_SMALL_TASK_MEMO: "true" });
for (const key of ["CDSS_CONSULT_OPINION", "CDSS_DRAFT_PAIR", "CDSS_DRAFT_PAIR_WAIT_MS"]) delete process.env[key];
console.info = () => undefined;
const jiti = createJiti(import.meta.url, { alias: { "@": `${process.cwd()}/src`, "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js` } });
const lib = (name) => jiti.import(`../src/lib/${name}.ts`);
const consult = await lib("consult-opinion.server");
const prompts = await lib("diagnosis-prompts");
const second = await lib("second-draft-prompts");
const { stageAttention, withinAttention } = await lib("stage-attention");
const { startDraftPair } = await lib("draft-pair.server");
const { completedM03Conclusion } = await lib("diagnosis-stream-module-drafts");
const { runWithModelCallMemo, resetModelCallMemoForTests } = await lib("model-call-memo.server");
const coalescing = await lib("stage-result-coalescing.server");
const { resetSmallTaskMemoForTests } = await lib("small-task-memo.server");
const { normalizeCaseStateInput } = await lib("diagnosis-types");

let passed = 0, failed = 0;
const check = async (name, run) => { try { await run(); passed += 1; } catch (error) { failed += 1; process.stderr.write(`✗ ${name}\n  ${error?.stack || error}\n`); } };
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const state = normalizeCaseStateInput({ id: "t1", patient: { sex: "女", age: 34 }, chiefComplaint: "咳嗽3天", symptoms: { 现病史: "3天前受凉后咳嗽，痰白，无发热。" }, vitals: {}, conversation: [], tongue: "舌淡红，苔薄白", pulse: "脉浮" });
const answer = { 病名: "咳嗽", 证名: "风寒袭肺证", 兼证: "无", 寒热: "寒", 虚实: "实", 关键依据: ["受凉后咳嗽", "痰白"], 治法: "疏风散寒，宣肺止咳", 主药方向: "三拗汤、止嗽散类", 不选: "风热犯肺，无黄痰口渴", 先办: "" };

await check("1.1 开关：缺省只在生产、两稿选一开着时开；显式 on/off 优先", () => {
  assert.equal(consult.consultOpinionEnabled(), false);
  process.env.NODE_ENV = "production"; assert.equal(consult.consultOpinionEnabled(), true);
  process.env.CDSS_DRAFT_PAIR = "off"; assert.equal(consult.consultOpinionEnabled(), false, "没有第二稿可写，意见没处用");
  process.env.CDSS_DRAFT_PAIR = "prescribe"; assert.equal(consult.consultOpinionEnabled(), false);
  delete process.env.CDSS_DRAFT_PAIR; process.env.CDSS_CONSULT_OPINION = "off"; assert.equal(consult.consultOpinionEnabled(), false);
  process.env.NODE_ENV = "test"; process.env.CDSS_CONSULT_OPINION = "on"; assert.equal(consult.consultOpinionEnabled(), true);
});

await check("1.2 请求内容：与辨证提示词同一段病历写法，不带整份规范；未确认的追问不进意见（追问时预取的才能命中）", () => {
  const messages = consult.consultMessages(state, ["咳嗽"]);
  const record = prompts.m03PatientSections(state, false);
  assert.ok(prompts.buildDiagnosePrompt(state).includes(record), "两处同一份写法");
  assert.ok(messages[1].content.startsWith(record));
  assert.match(messages[1].content, /【教材病证候选】/u);
  assert.ok(messages[0].content.length + messages[1].content.length < 9_000, String(messages[1].content.length));
  const asked = { ...state, unconfirmedFollowupQuestions: [{ question: "口渴吗" }] };
  assert.equal(consult.consultMessages(asked, ["咳嗽"])[1].content, messages[1].content);
  assert.match(prompts.m03PatientSections(asked), /本次未确认的事项/u);
});

await check("1.3 读意见：病名、证名都要有；超长截断；写「无」认得出", () => {
  assert.deepEqual(JSON.parse(consult.parseConsultOpinion(JSON.stringify(answer))), answer);
  assert.equal(consult.parseConsultOpinion(JSON.stringify({ ...answer, 证名: "" })), undefined);
  assert.equal(consult.parseConsultOpinion("不是 JSON"), undefined);
  assert.equal(consult.parseConsultOpinion(undefined), undefined);
  const long = JSON.parse(consult.parseConsultOpinion(JSON.stringify({ ...answer, 治法: "长".repeat(400), 关键依据: Array(9).fill("据".repeat(200)), 多余: "不要" })));
  assert.deepEqual([long.治法.length, long.关键依据.length, long.关键依据[0].length, "多余" in long], [120, 4, 80, false]);
  assert.equal(consult.consultFoundNoComplaint(consult.parseConsultOpinion(JSON.stringify({ 病名: "无", 证名: "无" }))), true);
  assert.equal(consult.consultFoundNoComplaint(JSON.stringify(answer)), false);
});

const stubbed = async (reply, run) => {
  const saved = globalThis.fetch, bodies = [];
  globalThis.fetch = async (_url, init) => { const body = JSON.parse(typeof init?.body === "string" ? init.body : await new Response(init.body).text()); bodies.push(body); return reply(body); };
  resetSmallTaskMemoForTests();
  try { return { value: await run(), bodies }; } finally { globalThis.fetch = saved; }
};
await check("1.4 调用：低档思考、JSON、不带温度；同一份病历并行两次只发一次；失败当没有、不进记忆", async () => {
  const ok = () => Response.json({ choices: [{ message: { content: JSON.stringify(answer), reasoning_content: "想了想" }, finish_reason: "stop" }], usage: {} });
  const { value, bodies } = await stubbed(ok, () => Promise.all([consult.consultOpinionForDiagnose(state, ["咳嗽"]), consult.consultOpinionForDiagnose(state, ["咳嗽"])]));
  assert.deepEqual(value.map((item) => JSON.parse(item).证名), ["风寒袭肺证", "风寒袭肺证"]);
  assert.equal(bodies.length, 1);
  assert.deepEqual([bodies[0].thinking?.type, bodies[0].reasoning_effort, bodies[0].response_format?.type, "temperature" in bodies[0]], ["enabled", "low", "json_object", false]);
  const failed = await stubbed(() => new Response("{}", { status: 400 }), async () => [await consult.consultOpinionForDiagnose(state, ["咳嗽"]), await consult.consultOpinionForDiagnose(state, ["咳嗽"])]);
  assert.deepEqual(failed.value, [undefined, undefined]);
  assert.ok(failed.bodies.length >= 2, "失败的不留，下次再问");
  process.env.CDSS_CONSULT_OPINION = "off";
  const off = await stubbed(ok, () => consult.consultOpinionForDiagnose(state, ["咳嗽"]));
  assert.deepEqual([off.value, off.bodies.length], [undefined, 0]);
  process.env.CDSS_CONSULT_OPINION = "on";
});

await check("1.5 第二稿提示词：第一稿一字不动，意见附在最后", () => {
  const made = second.consultTcmHalfPrompt("规范与病历", JSON.stringify(answer));
  assert.ok(made.startsWith("规范与病历\n\n【另一位主任医师的会诊意见】\n"));
  assert.match(made, /不要在输出里提到会诊/u);
  assert.doesNotMatch(made, /会诊医师没有看过/u);
  // 所选流派有核对过「本例相符」的方证：意见没看过流派依据，方向仍按条目写；只有「方向相合」的不提。
  for (const label of ["（本例相符）", "（本例相符；本派方）"]) assert.match(second.consultTcmHalfPrompt(`【所选流派的原著依据】\nE1 黄芩汤${label}`, "{}"), /标着「本例相符」、又与本例主证一致的方证，用药方向仍按条目写该方/u, label);
  assert.doesNotMatch(second.consultTcmHalfPrompt("【所选流派的原著依据】\nE1 黄芩汤（方向相合、依据不足）\n有「本例相符」的方证且与本例主证一致时", "{}"), /会诊医师没有看过/u);
});

await check("2.1 等多久看有没有人在等：没人时等得久，中途来人只再等短的那一段", async () => {
  const slow = wait(400).then(() => "到了");
  assert.equal(await withinAttention(slow, stageAttention(true), 60, 2_000), undefined, "有人在等，60 毫秒不到就不等了");
  assert.equal(await withinAttention(slow, stageAttention(false), 60, 2_000), "到了", "没人在等，等得到");
  const attention = stageAttention(false);
  const started = Date.now();
  setTimeout(() => attention.arrive(), 100);
  assert.equal(await withinAttention(new Promise(() => undefined), attention, 80, 5_000), undefined);
  assert.ok(Date.now() - started >= 170 && Date.now() - started < 400, String(Date.now() - started));
  assert.equal(attention.waiting(), true);
  assert.equal(await withinAttention(slow, undefined, 600, 0), "到了", "没有给出时按有人在等");
});

const overview = (disease, syndrome) => ({ tcmDiseaseName: disease, primarySyndrome: syndrome, secondarySyndromes: [], recommendedFormulaDirection: "止嗽散加减" });
const half = (disease, syndrome) => JSON.stringify({ pathogenesis: { locationDifferentiation: { items: ["肺"] } }, overview: overview(disease, syndrome), therapy: { overallMethod: "疏风止咳" } });
const FIRST = half("咳嗽", "肺气上逆证"), PLAIN = half("咳嗽", "风邪犯肺证"), BY_OPINION = half("咳嗽", "风寒袭肺证");
const sameNames = (a, b) => a.overview.primarySyndrome === b.overview.primarySyndrome;
function pairing({ opinionMs, opinion = "意见", attention, writeMs = 30, byOpinion = BY_OPINION, key = "k", contested, keepFirst, choose = async () => ({ side: "first", basis: "decision", flash: 0 }) }) {
  const seen = { choose: 0, wrote: [] };
  const pair = startDraftPair({
    stage: "diagnose", recordText: "主诉：咳嗽3天", signal: new AbortController().signal, afterFirst: true, body: completedM03Conclusion, same: sameNames, attention,
    render: (body) => body.overview.primarySyndrome, contested, keepFirst,
    opinion: { answer: opinionMs === undefined ? Promise.resolve(undefined) : wait(opinionMs).then(() => opinion), key },
    write: async (onPartial, _signal, text) => { seen.wrote.push(text ?? "plain"); const content = text ? byOpinion : PLAIN; await wait(writeMs); onPartial(content); return content; },
    choose: async (...args) => { seen.choose += 1; return choose(...args); },
  });
  return { pair, seen };
}
await check("3.1 意见赶上了：第二稿照意见写，结论不同直接用它，不再选", async () => {
  const { pair, seen } = pairing({ opinionMs: 20, attention: stageAttention(true) });
  pair.observe(FIRST);
  assert.equal(await pair.settle(true), BY_OPINION);
  assert.deepEqual([seen.wrote, seen.choose], [["意见"], 0]);
});
await check("3.2 照意见写出来结论与第一稿相同：用第一稿", async () => {
  const { pair, seen } = pairing({ opinionMs: 5, attention: stageAttention(true), byOpinion: FIRST });
  pair.observe(FIRST);
  assert.equal(await pair.settle(true), undefined);
  assert.equal(seen.choose, 0);
});
await check("3.2b 两稿在同一个病下各定了一个教材证型：不直接用意见那一稿，附上两行教材原文交给比较环节；比不出来用第一稿", async () => {
  const selection = await lib("draft-pair-selection.server"); const at = (disease, syndrome) => ({ overview: overview(disease, syndrome) });
  const lines = selection.contestedTextbookRows(at("郁证", "痰气郁结证"), at("郁证", "肝气郁结证"));
  assert.match(lines[0], /教材「郁证·痰气郁结证」的表现：.*咽中如有/u); assert.match(lines[1], /教材「郁证·肝气郁结证」的表现：/u); assert.doesNotMatch(lines[1], /咽中/u);
  // 一边不是教材证型（笼统证型对更贴病情的写法）、两边同名、不同的病：照旧直接用意见。
  for (const [one, other] of [[at("咳嗽", "肺气上逆证"), at("咳嗽", "风寒袭肺证")], [at("郁证", "肝气郁结证"), at("郁证", "肝气郁结证")], [at("感冒", "风寒束表证"), at("咳嗽", "风寒袭肺证")], [at("郁证", ""), at("郁证", "肝气郁结证")]])
    assert.equal(selection.contestedTextbookRows(one, other), undefined, JSON.stringify([one, other]));
  const COLD = half("咳嗽", "风寒袭肺证"), HEAT = half("咳嗽", "风热犯肺证"), dispute = { lines: ["教材甲", "教材乙"], note: "说明" };
  for (const [side, want] of [["first", undefined], ["second", HEAT]]) {
    const asked = []; const { pair, seen } = pairing({ opinionMs: 5, attention: stageAttention(true), byOpinion: HEAT, contested: () => dispute, choose: async (...args) => { asked.push(args); return { side, basis: "flash", flash: 1 }; } });
    pair.observe(COLD); assert.equal(await pair.settle(true), want, side); assert.equal(seen.choose, 1);
    assert.deepEqual([asked[0][2], asked[0][3], asked[0][5]], ["风寒袭肺证\n教材甲", "风热犯肺证\n教材乙", "说明"]);
  }
  const plain = pairing({ opinionMs: 5, attention: stageAttention(true), byOpinion: HEAT, contested: () => undefined }); plain.pair.observe(COLD); assert.equal(await plain.pair.settle(true), HEAT); assert.equal(plain.seen.choose, 0);
});
await check("3.2c 红旗病例里第一稿写了脱证、闭证而照意见写的那稿没有：用第一稿，不问；第二稿也写了的照旧用意见", async () => {
  const { draftLosesCriticalSyndrome: loses } = await lib("m03-critical-syndrome");
  const at = (syndrome, secondary = []) => ({ overview: { ...overview("虚脱", syndrome), secondarySyndromes: secondary } });
  for (const [one, other, want] of [[at("气脱证", ["风毒犯表证"]), at("风邪袭表证"), true], [at("风热犯表证", ["阳气虚脱证"]), at("风热犯表证"), true], [at("心阳欲脱证"), at("心血瘀阻证"), true], [at("痰热内闭心窍证"), at("风痰阻络证"), true],
    [at("气脱证"), at("风邪袭表证", ["气脱证"]), false], [at("气脱证"), at("亡阳证"), false], [at("风邪袭表证"), at("气脱证"), false], [at("肺气郁闭证"), at("痰热闭肺证"), false], [at("气虚脱肛证"), at("脾气虚证"), false], [undefined, at("气脱证"), false]])
    assert.equal(loses(one, other), want, JSON.stringify([one, other]));
  const COLLAPSE = half("虚脱", "气脱证"), SKIN = half("瘾疹", "风邪袭表证");
  let compared = 0; const kept = pairing({ opinionMs: 5, attention: stageAttention(true), byOpinion: SKIN, keepFirst: loses, contested: () => { compared += 1; return undefined; } });
  kept.pair.observe(COLLAPSE); assert.equal(await kept.pair.settle(true), undefined); assert.deepEqual([kept.seen.choose, compared], [0, 0]);
  const free = pairing({ opinionMs: 5, attention: stageAttention(true), byOpinion: SKIN }); free.pair.observe(COLLAPSE); assert.equal(await free.pair.settle(true), SKIN, "没有红旗时照旧");
  const upgraded = pairing({ opinionMs: 5, attention: stageAttention(true), byOpinion: COLLAPSE, keepFirst: loses }); upgraded.pair.observe(SKIN); assert.equal(await upgraded.pair.settle(true), COLLAPSE, "意见更重的照用");
});
await check("3.2d 病名写成「西医病名（中医病名）」：取中医病名，不当西医病名重抽；病名带分型的不动", async () => {
  const { tcmNameOfBilingualDisease: name, canonicalTcmDiseaseName } = await lib("clinical-terminology"); const { withTcmDiseaseName } = await lib("m03-visit-reason-check.server"); const { tcmDiseaseFieldHoldsWesternName: western } = await lib("tcm-disease-differential-normalization");
  for (const [written, want] of [["骨关节炎（膝痹）", "膝痹"], ["膝痹（骨关节炎）", "膝痹"], ["急性阑尾炎(肠痈)", "肠痈"], ["糖尿病（消渴）", "消渴"], ["痹证（项痹）", undefined], ["血证（鼻衄）", undefined], ["咳嗽（感冒）", undefined], ["郁证（不寐）", undefined], ["骨关节炎", undefined], ["骨关节炎（待查）", undefined], ["膝骨关节炎（骨关节炎）", undefined], ["", undefined]]) assert.equal(name(written), want, written);
  assert.equal(canonicalTcmDiseaseName("骨关节炎（膝痹）", { overview: { primarySyndrome: "肝肾亏损证" } }), "膝痹");
  assert.equal(western("骨关节炎（膝痹）"), true); const fixed = JSON.parse(withTcmDiseaseName(half("骨关节炎（膝痹）", "肝肾亏损证"))); assert.equal(fixed.overview.tcmDiseaseName, "膝痹"); assert.equal(fixed.overview.primarySyndrome, "肝肾亏损证"); assert.equal(western(fixed.overview.tcmDiseaseName), false);
  const same = half("痹证（项痹）", "风寒湿痹阻证"); assert.equal(withTcmDiseaseName(same), same); assert.equal(withTcmDiseaseName("不是 JSON"), "不是 JSON");
});
await check("3.3 有人在等、意见没赶上：第一稿起笔后等 2 秒就照旧先写要点、再选", async () => {
  const { pair, seen } = pairing({ opinionMs: 6_000, attention: stageAttention(true), choose: async () => ({ side: "second", basis: "decision", flash: 0 }) });
  const started = Date.now();
  pair.observe(FIRST);
  assert.equal(await pair.settle(true), PLAIN);
  assert.ok(Date.now() - started > 1_900 && Date.now() - started < 2_600, String(Date.now() - started));
  assert.deepEqual([seen.wrote, seen.choose], [["plain"], 1]);
});
await check("3.4 没人在等：多等几秒也照意见写；中途有人来了，最多再等 2 秒", async () => {
  const quiet = pairing({ opinionMs: 3_000, attention: stageAttention(false) });
  quiet.pair.observe(FIRST);
  assert.equal(await quiet.pair.settle(true), BY_OPINION);
  const attention = stageAttention(false);
  const hurried = pairing({ opinionMs: 9_000, attention, choose: async () => ({ side: "second", basis: "decision", flash: 0 }) });
  const started = Date.now();
  hurried.pair.observe(FIRST);
  setTimeout(() => attention.arrive(), 300);
  assert.equal(await hurried.pair.settle(true), PLAIN);
  assert.ok(Date.now() - started > 2_200 && Date.now() - started < 3_100, String(Date.now() - started));
});
await check("3.5 没答出意见：马上照旧，不干等", async () => {
  const { pair, seen } = pairing({ attention: stageAttention(false) });
  const started = Date.now();
  pair.observe(FIRST);
  await pair.settle(true);
  assert.ok(Date.now() - started < 400, String(Date.now() - started));
  assert.deepEqual(seen.wrote, ["plain"]);
});
await check("3.6 照意见写的第二稿晚起笔：第一稿写完以后等它写完；不合格照用第一稿", async () => {
  const { pair } = pairing({ opinionMs: 700, writeMs: 3_200, attention: stageAttention(true) });
  pair.observe(FIRST);
  assert.equal(await pair.settle(true), BY_OPINION, "共 3.9 秒，在 6 秒之内");
  const bad = pairing({ opinionMs: 5, attention: stageAttention(true) });
  bad.pair.observe(FIRST);
  assert.equal(await bad.pair.settle(true, () => false), undefined);
});
await check("3.7 上次有没有用上意见按病历内容记住：首次没赶上，回放时意见现成也照首次的做法", async () => {
  process.env.CDSS_MODEL_CALL_MEMO = "true";
  resetModelCallMemoForTests();
  const once = (options) => runWithModelCallMemo({}, async () => { const run = pairing({ attention: stageAttention(true), key: "同一份病历", choose: async () => ({ side: "second", basis: "decision", flash: 0 }), ...options }); run.pair.observe(FIRST); return { content: await run.pair.settle(true), wrote: run.seen.wrote }; });
  try {
    assert.deepEqual((await once({ opinionMs: 6_000 })).wrote, ["plain"]);
    await wait(20);
    assert.deepEqual(await once({ opinionMs: 1 }), { content: PLAIN, wrote: ["plain"] });
    const other = await once({ opinionMs: 1, key: "另一份病历" });
    assert.deepEqual(other.wrote, ["意见"]);
    await wait(20);
    assert.deepEqual((await once({ opinionMs: 50, key: "另一份病历" })).wrote, ["意见"]);
  } finally { process.env.CDSS_MODEL_CALL_MEMO = "false"; resetModelCallMemoForTests(); }
});

await check("4.1 有人并进没人在等的预先计算：告诉那次计算；预先计算并进来的不算人", async () => {
  process.env.CDSS_STAGE_RESULT_REUSE = "true";
  const line = (content) => new TextEncoder().encode(`${JSON.stringify({ content })}\n`);
  const run = (key, attention, hold) => coalescing.coalesceStageResponse({ stage: "diagnose", key, attention, cacheable: () => false,
    compute: async () => new Response(new ReadableStream({ async start(controller) { controller.enqueue(line("甲")); await hold; controller.enqueue(line("[END]")); controller.close(); } }), { status: 200 }) });
  try {
    let release; const hold = new Promise((resolve) => { release = resolve; });
    const quiet = stageAttention(false);
    const first = await run("k-attention", quiet, hold);
    const again = await run("k-attention", stageAttention(false), hold);
    assert.equal(quiet.waiting(), false, "另一次预先计算并进来，仍没有人在等");
    const caller = await run("k-attention", stageAttention(true), hold);
    assert.equal(caller.headers.get("x-cdss-stage-result"), "joined");
    assert.equal(quiet.waiting(), true);
    release();
    await Promise.all([first.text(), again.text(), caller.text()]);
  } finally { delete process.env.CDSS_STAGE_RESULT_REUSE; }
});

if (failed) { console.error(`✗ ${failed} 条失败（通过 ${passed}）`); process.exit(1); }
console.log(`✓ test-r1114-consult：${passed} 条全过`);
process.exit(0);
