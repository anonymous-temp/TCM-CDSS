#!/usr/bin/env node
/**
 * 第一一四轮：外部检索有一个来源整个不应答时，病例不等它，也不因为它丢掉已经返回的来源。
 *
 * 2026-12-22 上午起 EviMed 文献接口对每次查询都返回 500。失败不缓存、每次重试到底，冷的辨证次次等满 2.5 秒的软等待上限，
 * 已经到手的指南也跟着整段作废（当天 90 次辨证里 68 次）。
 * 断不断由一条固定的查询说了算，不数病例查询失败了几次（独立复核跑出的三种误断：同一例并发的几条一起失败、同一条坏查询失败两次、
 * 中断前发出的旧请求在恢复后才失败）。
 */
import assert from "node:assert/strict";
import { createJiti } from "jiti";

for (const name of ["EVIMED_API_KEY", "EVIMED_EVIDENCE_API_KEY", "CDSS_EVIDENCE_OUTAGE_SKIP", "CDSS_EVIDENCE_RELEVANCE_FILTER", "EVIDENCE_RERANK_ENABLED"]) delete process.env[name];
Object.assign(process.env, {
  // 第一一五轮起文献检索缺省不查；本套件用文献来源演示「一个来源整个不应答」，所以把开关打开（机制对三个来源相同）。
  CDSS_EVIDENCE_LITERATURE: "on",
  NODE_ENV: "test", CDSS_EVIDENCE_FETCH_CACHE: "true", EVIMED_EVIDENCE_RETRY_ATTEMPTS: "1",
  EVIMED_GUIDE_API_URL: "https://stub.evimed.com/guide", EVIMED_GUIDE_API_KEY: "test-only-placeholder",
  EVIMED_LITERATURE_API_URL: "https://stub.evimed.com/literature", EVIMED_LITERATURE_API_KEY: "test-only-placeholder",
  EVIMED_INSTRUCTION_API_URL: "", EVIMED_INSTRUCTION_API_KEY: "",
});
const jiti = createJiti(import.meta.url, { alias: { "@": `${process.cwd()}/src`, "server-only": "/dev/null" } });
const evimed = await jiti.import("../src/lib/evimed-guide.ts");
const { buildCdssEvidenceContext } = await jiti.import("../src/lib/cdss-evidence-context.ts");

const GUIDE = "咳嗽中医诊疗指南", PAPER = "咳嗽的临床研究", FIXED = "阿司匹林 心血管 临床研究";
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
const found = { guide: () => json({ code: 200, data: { list: [{ title: GUIDE, publisher: "示例学会", year: "2022" }] } }), literature: () => json({ code: 200, data: { paper: [{ title: PAPER, journal: "示例杂志", year: "2023" }] } }) };
const broken = () => json({ msg: "synthetic outage" }, 500);
const hang = () => new Promise(() => {});
const after = (ms, reply) => () => new Promise((resolve) => setTimeout(() => resolve(reply()), ms));
let answer, sent;
globalThis.fetch = async (url, init) => { const kind = new URL(url).pathname.slice(1), { query } = JSON.parse(init.body); sent[kind].push(query); return answer[kind](query); };

// 30 秒后的再次核实由测试触发，不真等。
const plainSetTimeout = globalThis.setTimeout; let recheck = [];
globalThis.setTimeout = (run, ms, ...rest) => ms === 30_000 ? (recheck.push(run), { unref() {} }) : plainSetTimeout(run, ms, ...rest);
const notes = []; const info = console.info; console.info = (...parts) => { notes.push(parts); };
const noted = (label) => notes.filter(([name]) => name === label).map(([, detail]) => detail);
const outages = () => noted("[tcm-cdss:telemetry] evidence_source_outage").map(({ kind, state }) => `${kind} ${state}`);
const settle = (ms = 20) => new Promise((resolve) => plainSetTimeout(resolve, ms));
const timed = async (run) => { const from = Date.now(); const value = await run(); return { value, ms: Date.now() - from }; };
const ask = (query, opts) => timed(() => evimed.fetchExternalEvidence("literature", query, opts));
const state = { id: "r1114-outage", phase: "diagnose", patient: { sex: "女", age: 40 }, chiefComplaint: "咳嗽3天", symptoms: { presentHistory: "咳嗽3天，咽痒。" }, conversation: [] };
const reset = () => { evimed.resetExternalEvidenceCacheForTests(); answer = { ...found }; sent = { guide: [], literature: [] }; notes.length = 0; recheck = []; };
/** 核实（重试一次，间隔 250 毫秒）跑完。 */
const checkedOut = () => settle(330);
/** 文献接口断开并已核实。 */
const cutLiterature = async () => { answer.literature = broken; await ask("甲"); await checkedOut(); assert.deepEqual(outages(), ["literature down"]); sent.literature = []; };

let passed = 0; const failures = [];
const check = async (name, fn) => { reset(); try { await fn(); passed += 1; } catch (error) { failures.push(`${name}\n    ${String(error?.message || error).split("\n").slice(0, 8).join("\n    ")}`); } };

await check("1 有查询没有应答，固定查询也没有应答：断开，之后的查询立即返回、不发请求，别的来源照常", async () => {
  answer.literature = broken;
  assert.equal((await ask("甲")).value.ok, false);
  await checkedOut();
  assert.deepEqual(sent.literature, ["甲", "甲", FIXED, FIXED], "照常重试到底，再用固定查询核实，核实也照常重试");
  const skipped = await ask("乙");
  assert.deepEqual([skipped.value.ok, skipped.value.list, sent.literature.length], [false, [], 4]);
  assert.ok(skipped.ms < 100, `等了 ${skipped.ms} 毫秒`);
  assert.deepEqual(outages(), ["literature down"]);
  assert.deepEqual(noted("[tcm-cdss:timing] evidence_fetch").at(-1), { kind: "literature", durationMs: 0, reason: "source_down", source: "skipped" });
  assert.equal((await evimed.fetchExternalEvidence("guide", "乙")).ok, true);
});

await check("2 个别查询自身报错、并发的几条被限流：来源还应答，不断开", async () => {
  answer.literature = (query) => query.startsWith("坏") ? broken() : found.literature();
  await ask("坏一"); await ask("坏一"); await Promise.all([ask("坏二"), ask("坏三"), ask("坏四")]); await settle();
  answer.literature = (query) => query === FIXED || query === "丙" ? found.literature() : json({}, 429);
  await Promise.all([ask("丁"), ask("戊"), ask("己")]); await settle();
  assert.deepEqual([outages(), (await ask("丙")).value.ok], [[], true]);
  // 限流不分查询：核实的头一次也撞上，重试时已经过去。
  let fixed = 0; answer.literature = (query) => query === FIXED && ++fixed > 1 ? found.literature() : json({}, 429);
  await Promise.all([ask("庚"), ask("辛")]); await checkedOut();
  assert.deepEqual([outages(), fixed], [[], 2]);
});

await check("3 断开后每 30 秒在后台再核实一次，同时只有一条在排；有应答即恢复，恢复后的第一例就用得上", async () => {
  let fail; const late = new Promise((resolve) => { fail = resolve; });
  answer.literature = (query) => query === "迟" ? late.then(broken) : broken();
  const old = ask("迟"); await Promise.all([ask("甲"), ask("乙"), ask("丙")]); await settle(600);
  const checks = () => sent.literature.filter((query) => query === FIXED).length;
  assert.deepEqual([checks(), recheck.length], [2, 1], "几条一起失败只核实一回");
  fail(); await old; await checkedOut();
  assert.deepEqual([checks(), recheck.length], [2, 1], "已经排着下一次，再有失败也不另起一条");
  recheck.shift()(); await checkedOut();
  assert.deepEqual([outages(), checks(), recheck.length], [["literature down"], 3, 1], "断开以后只问一次；仍没有应答就接着排下一次");
  answer.literature = found.literature;
  assert.equal((await ask("丁")).value.ok, false, "还没核实到恢复之前照旧跳过");
  recheck.shift()(); await settle();
  assert.deepEqual([outages(), recheck.length, (await ask("丁")).value.ok], [["literature down", "literature recovered"], 0, true]);
});

await check("4 中断前发出的旧请求在恢复后才失败：不再打断", async () => {
  let fail; const late = new Promise((resolve) => { fail = resolve; });
  answer.literature = (query) => query === "旧" ? late.then(broken) : broken();
  const old = ask("旧"); await ask("甲"); await checkedOut();
  answer.literature = (query) => query === "旧" ? broken() : found.literature();
  recheck.shift()(); await settle();
  fail(); await old; await settle(400);
  assert.deepEqual([outages(), (await ask("乙")).value.ok], [["literature down", "literature recovered"], true]);
});

await check("5 只有没有应答才去核实：超时、连接失败、5xx、429、业务码 5xx 是；没有命中、格式不对、其余 4xx 不是", async () => {
  const checked = async (reply) => { reset(); answer.literature = (query) => query === FIXED ? found.literature() : reply(); await ask("甲"); await settle(); return sent.literature.includes(FIXED); };
  const fail = (name) => () => { throw Object.assign(new Error("synthetic"), { name }); };
  for (const [name, reply] of [["超时", fail("AbortError")], ["连接失败", fail("TypeError")], ["500", broken], ["429", () => json({}, 429)], ["业务码 503", () => json({ code: 503 })]]) assert.equal(await checked(reply), true, name);
  for (const [name, reply] of [["没有命中", () => json({ code: 200, data: { paper: [] } })], ["400", () => json({}, 400)], ["业务码 403", () => json({ code: 403 })], ["格式不对", () => new Response("<html>", { headers: { "content-type": "application/json" } })]]) assert.equal(await checked(reply), false, name);
  reset(); answer.literature = fail("AbortError"); await ask("甲"); await checkedOut();
  assert.deepEqual(outages(), ["literature down"], "固定查询也超时就断开");
});

await check("6 断开时已缓存的结果照用", async () => {
  assert.equal((await ask("旧例")).value.ok, true);
  await cutLiterature();
  assert.deepEqual([(await ask("旧例")).value.ok, sent.literature], [true, []]);
});

await check("7 健康检查不看缓存、断开时也真的去问", async () => {
  assert.equal((await ask(FIXED, { count: 1 })).value.ok, true);
  await cutLiterature();
  const probe = await evimed.probeExternalEvidenceSources();
  assert.deepEqual([probe.sources.find((source) => source.kind === "literature").ok, sent.literature], [false, [FIXED, FIXED]]);
});

await check("8 关掉开关：不核实、不断开，照旧每次都问", async () => {
  process.env.CDSS_EVIDENCE_OUTAGE_SKIP = "false";
  try {
    answer.literature = broken; await ask("甲"); await ask("乙"); await checkedOut();
    assert.deepEqual([sent.literature, outages()], [["甲", "甲", "乙", "乙"], []]);
  } finally { delete process.env.CDSS_EVIDENCE_OUTAGE_SKIP; }
});

await check("9 到点只带已经返回的来源；没返回的照常跑完进缓存", async () => {
  answer.literature = after(400, found.literature);
  const { value, ms } = await timed(() => evimed.buildExternalEvidenceContext(state, "diagnose", undefined, 150));
  assert.ok(value.includes(GUIDE) && !value.includes("文献/全文证据检索"), value);
  assert.ok(ms >= 120 && ms < 390, `用了 ${ms} 毫秒`);
  assert.deepEqual(noted("[tcm-cdss:timing] external_evidence_soft_deadline"), [{ stage: "diagnose", softDeadlineMs: 150, missing: "literature" }]);
  await settle(450); const before = sent.literature.length;
  const next = await evimed.buildExternalEvidenceContext(state, "diagnose", undefined, 0);
  assert.deepEqual([next.includes(PAPER), sent.literature.length], [true, before]);
});

await check("10 到点一个都没返回：整段不出，与原来一致", async () => {
  answer = { guide: hang, literature: hang };
  assert.equal(await evimed.buildExternalEvidenceContext(state, "diagnose", undefined, 60), "");
});

await check("11 都按时返回：与不设上限逐字相同，也不等到上限", async () => {
  const full = await evimed.buildExternalEvidenceContext(state, "diagnose");
  assert.ok(full.includes(GUIDE) && full.includes(PAPER));
  reset();
  const { value, ms } = await timed(() => evimed.buildExternalEvidenceContext(state, "diagnose", undefined, 3_000));
  assert.equal(value, full);
  assert.ok(ms < 1_000, `用了 ${ms} 毫秒`);
  assert.deepEqual(noted("[tcm-cdss:timing] external_evidence_soft_deadline"), []);
});

await check("12 反正要等的那一步没结束前，到了上限也接着等；它结束就不再等", async () => {
  answer.literature = after(250, found.literature);
  const whole = await timed(() => evimed.buildExternalEvidenceContext(state, "diagnose", undefined, 50, settle(900)));
  assert.ok(whole.value.includes(PAPER) && whole.ms < 800, `${whole.ms}`);
  reset(); answer.literature = after(500, found.literature);
  const part = await timed(() => evimed.buildExternalEvidenceContext(state, "diagnose", undefined, 50, settle(200)));
  assert.ok(part.value.includes(GUIDE) && !part.value.includes(PAPER) && part.ms >= 150 && part.ms < 480, `${part.ms}`);
  reset(); answer.literature = after(500, found.literature);
  assert.ok((await timed(() => evimed.buildExternalEvidenceContext(state, "diagnose", undefined, 200, Promise.resolve()))).ms >= 180, "那一步先结束，仍等到上限");
  await settle(400); // 迟到的那次进了缓存，别带进下一组
});

await check("13 来源断开时整段检索不等它", async () => {
  await cutLiterature();
  const { value, ms } = await timed(() => evimed.buildExternalEvidenceContext(state, "diagnose", undefined, 2_500));
  assert.ok(value.includes(GUIDE) && !value.includes(PAPER));
  assert.ok(ms < 500, `用了 ${ms} 毫秒`);
  assert.deepEqual(sent.literature, []);
});

await check("14 某个来源组装出错只少那一段，不让整次调用失败", async () => {
  const faulty = { ...state, get hisRecord() { throw new Error("synthetic"); } };
  assert.equal(typeof await evimed.buildExternalEvidenceContext(faulty, "diagnose", undefined, 250), "string");
});

await check("15 证据总段把上限与那一步都传下去，院内资料照常带", async () => {
  answer.literature = after(300, found.literature);
  const wait = (options) => buildCdssEvidenceContext(state, "diagnose", undefined, undefined, options);
  const part = await wait({ externalSoftDeadlineMs: 100 });
  assert.ok(part.includes(GUIDE) && !part.includes(PAPER) && part.includes("## 官方基础依据"));
  await settle(350); reset(); answer.literature = after(300, found.literature);
  assert.ok((await wait({ externalSoftDeadlineMs: 100, externalWhileWaitingFor: settle(600) })).includes(PAPER));
});

console.info = info; globalThis.setTimeout = plainSetTimeout;
if (failures.length) { console.error(`r1114 evidence outage: ${passed} passed, ${failures.length} failed\n\n${failures.join("\n")}`); process.exit(1); }
console.log(`r1114 evidence outage: ${passed} checks passed`);
process.exit(0);
