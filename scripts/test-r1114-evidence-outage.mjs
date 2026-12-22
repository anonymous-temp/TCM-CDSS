#!/usr/bin/env node
/**
 * 第一一四轮：外部检索有一个来源整个不应答时，病例不等它，也不因为它丢掉已经返回的来源。
 *
 * 2026-12-22 上午起 EviMed 文献接口对每次查询都返回 500。失败不缓存、每次重试到底，冷的辨证次次等满 2.5 秒的软等待上限，
 * 已经到手的指南也跟着整段作废（当天 90 次辨证里 68 次）。
 */
import assert from "node:assert/strict";
import { createJiti } from "jiti";

for (const name of ["EVIMED_API_KEY", "EVIMED_EVIDENCE_API_KEY", "CDSS_EVIDENCE_OUTAGE_SKIP", "CDSS_EVIDENCE_RELEVANCE_FILTER", "EVIDENCE_RERANK_ENABLED"]) delete process.env[name];
Object.assign(process.env, {
  NODE_ENV: "test", CDSS_EVIDENCE_FETCH_CACHE: "true", EVIMED_EVIDENCE_RETRY_ATTEMPTS: "1",
  EVIMED_GUIDE_API_URL: "https://stub.evimed.com/guide", EVIMED_GUIDE_API_KEY: "test-only-placeholder",
  EVIMED_LITERATURE_API_URL: "https://stub.evimed.com/literature", EVIMED_LITERATURE_API_KEY: "test-only-placeholder",
  EVIMED_INSTRUCTION_API_URL: "", EVIMED_INSTRUCTION_API_KEY: "",
});
const jiti = createJiti(import.meta.url, { alias: { "@": `${process.cwd()}/src`, "server-only": "/dev/null" } });
const evimed = await jiti.import("../src/lib/evimed-guide.ts");
const { buildCdssEvidenceContext } = await jiti.import("../src/lib/cdss-evidence-context.ts");

const GUIDE = "咳嗽中医诊疗指南", PAPER = "咳嗽的临床研究";
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
const found = { guide: () => json({ code: 200, data: { list: [{ title: GUIDE, publisher: "示例学会", year: "2022" }] } }), literature: () => json({ code: 200, data: { paper: [{ title: PAPER, journal: "示例杂志", year: "2023" }] } }) };
const broken = () => json({ msg: "synthetic outage" }, 500);
const hang = () => new Promise(() => {});
let answer, sent;
globalThis.fetch = async (url) => { const kind = new URL(url).pathname.slice(1); sent[kind] += 1; return answer[kind](); };

const realNow = Date.now; let shift = 0; Date.now = () => realNow() + shift;
const notes = []; const info = console.info; console.info = (...parts) => { notes.push(parts); };
const noted = (label) => notes.filter(([name]) => name === label).map(([, detail]) => detail);
const settle = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));
const timed = async (run) => { const from = realNow(); const value = await run(); return { value, ms: realNow() - from }; };
const ask = (query, opts) => timed(() => evimed.fetchExternalEvidence("literature", query, opts));
const state = { id: "r1114-outage", phase: "diagnose", patient: { sex: "女", age: 40 }, chiefComplaint: "咳嗽3天", symptoms: { presentHistory: "咳嗽3天，咽痒。" }, conversation: [] };
const reset = () => { evimed.resetExternalEvidenceCacheForTests(); answer = { ...found }; sent = { guide: 0, literature: 0 }; notes.length = 0; shift = 0; };
/** 文献接口断开：两次查询都没有应答。 */
const cutLiterature = async () => { reset(); answer.literature = broken; await Promise.all([ask("甲"), ask("乙")]); sent.literature = 0; };

let passed = 0; const failures = [];
const check = async (name, fn) => { reset(); try { await fn(); passed += 1; } catch (error) { failures.push(`${name}\n    ${String(error?.message || error).split("\n").slice(0, 8).join("\n    ")}`); } };

await check("1 连续两次没有应答就断开：下一次立即返回、不发请求，别的来源照常", async () => {
  answer.literature = broken;
  const first = await ask("甲");
  assert.deepEqual([first.value.ok, sent.literature], [false, 2], "第一次照常重试到底");
  await ask("乙");
  assert.equal(sent.literature, 4, "只失败一次时不断开");
  const skipped = await ask("丙");
  assert.deepEqual([skipped.value.ok, skipped.value.list, sent.literature], [false, [], 4]);
  assert.ok(skipped.ms < 100, `等了 ${skipped.ms} 毫秒`);
  assert.deepEqual(noted("[tcm-cdss:telemetry] evidence_source_outage"), [{ kind: "literature", state: "down" }]);
  assert.deepEqual(noted("[tcm-cdss:timing] evidence_fetch").at(-1), { kind: "literature", durationMs: 0, reason: "source_down", source: "skipped" });
  assert.equal((await evimed.fetchExternalEvidence("guide", "丙")).ok, true);
});

await check("2 断开满 30 秒后由到来的查询发一次后台试探，调用方不等；有应答即恢复", async () => {
  await cutLiterature();
  let open; answer.literature = () => new Promise((resolve) => { open = () => resolve(found.literature()); });
  await ask("丙");
  assert.equal(sent.literature, 0, "不满 30 秒不试探");
  shift = 31_000;
  const probing = await ask("丙");
  assert.deepEqual([probing.value.ok, sent.literature], [false, 1]);
  assert.ok(probing.ms < 100, `等了试探 ${probing.ms} 毫秒`);
  await ask("丁");
  assert.equal(sent.literature, 1, "试探没回来之前不再发");
  open(); await settle();
  assert.deepEqual(noted("[tcm-cdss:telemetry] evidence_source_outage").at(-1), { kind: "literature", state: "recovered" });
  answer.literature = found.literature;
  assert.deepEqual([(await ask("丙")).value.ok, sent.literature], [true, 1], "试探的结果直接可用");
  assert.deepEqual([(await ask("戊")).value.ok, sent.literature], [true, 2]);
});

await check("3 试探失败：只发一次不重试，仍断开，再过 30 秒才试下一次", async () => {
  await cutLiterature();
  shift = 31_000; await ask("丙"); await settle(400);
  assert.equal(sent.literature, 1);
  shift = 50_000; await ask("丁");
  assert.equal(sent.literature, 1);
  shift = 62_000; await ask("丁"); await settle();
  assert.equal(sent.literature, 2);
});

await check("4 中间有一次应答就从头数，没有命中也算应答", async () => {
  answer.literature = broken; await ask("甲");
  answer.literature = () => json({ code: 200, data: { paper: [] } }); assert.equal((await ask("乙")).value.reason, "no_hits");
  answer.literature = broken; await ask("丙"); sent.literature = 0;
  await ask("丁");
  assert.equal(sent.literature, 2);
});

await check("5 只数没有应答：其余 4xx 不算；429、业务码 5xx、连接失败算", async () => {
  const downAfter = async (reply) => { reset(); answer.literature = reply; await ask("甲"); await ask("乙"); sent.literature = 0; await ask("丙"); return sent.literature === 0; };
  assert.equal(await downAfter(() => json({}, 400)), false);
  assert.equal(await downAfter(() => json({ code: 403, msg: "synthetic" })), false);
  assert.equal(await downAfter(() => new Response("<html>", { headers: { "content-type": "application/json" } })), false);
  assert.equal(await downAfter(() => json({}, 429)), true);
  assert.equal(await downAfter(() => json({ code: 503, msg: "synthetic" })), true);
  assert.equal(await downAfter(() => { throw new Error("synthetic transport failure"); }), true);
});

await check("6 断开时已缓存的结果照用", async () => {
  assert.equal((await ask("甲")).value.ok, true);
  answer.literature = broken; await ask("乙"); await ask("丙"); sent.literature = 0;
  assert.deepEqual([(await ask("甲")).value.ok, sent.literature], [true, 0]);
});

await check("7 断开时健康检查仍真的去问，问到即恢复", async () => {
  await cutLiterature(); answer.literature = found.literature;
  const probe = await evimed.probeExternalEvidenceSources();
  assert.deepEqual([probe.sources.find((source) => source.kind === "literature").ok, sent.literature], [true, 1]);
  assert.deepEqual([(await ask("丙")).value.ok, sent.literature], [true, 2]);
});

await check("8 关掉开关：照旧每次都问", async () => {
  await cutLiterature(); process.env.CDSS_EVIDENCE_OUTAGE_SKIP = "false";
  try { await ask("丙"); assert.equal(sent.literature, 2); } finally { delete process.env.CDSS_EVIDENCE_OUTAGE_SKIP; }
});

await check("9 到点只带已经返回的来源", async () => {
  answer.literature = hang;
  const { value, ms } = await timed(() => evimed.buildExternalEvidenceContext(state, "diagnose", undefined, 250));
  assert.ok(value.includes(GUIDE) && !value.includes("文献/全文证据检索"), value);
  assert.ok(ms >= 200 && ms < 1_000, `用了 ${ms} 毫秒`);
  assert.deepEqual(noted("[tcm-cdss:timing] external_evidence_soft_deadline"), [{ stage: "diagnose", softDeadlineMs: 250, missing: "literature" }]);
});

await check("10 到点一个都没返回：整段不出，与原来一致", async () => {
  answer = { guide: hang, literature: hang };
  assert.equal(await evimed.buildExternalEvidenceContext(state, "diagnose", undefined, 60), "");
});

await check("11 都按时返回：与不设上限逐字相同，也不等到上限；已缓存的来源上限为 0 也带上", async () => {
  const full = await evimed.buildExternalEvidenceContext(state, "diagnose");
  assert.ok(full.includes(GUIDE) && full.includes(PAPER));
  reset();
  const { value, ms } = await timed(() => evimed.buildExternalEvidenceContext(state, "diagnose", undefined, 3_000));
  assert.equal(value, full);
  assert.ok(ms < 1_000, `用了 ${ms} 毫秒`);
  assert.equal(await evimed.buildExternalEvidenceContext(state, "diagnose", undefined, 0), full);
  assert.deepEqual(noted("[tcm-cdss:timing] external_evidence_soft_deadline"), []);
});

await check("12 来源断开时整段检索不等它", async () => {
  await cutLiterature();
  const { value, ms } = await timed(() => evimed.buildExternalEvidenceContext(state, "diagnose", undefined, 2_500));
  assert.ok(value.includes(GUIDE) && !value.includes(PAPER));
  assert.ok(ms < 500, `用了 ${ms} 毫秒`);
  assert.equal(sent.literature, 0);
});

await check("13 某个来源组装出错只少那一段，不让整次调用失败", async () => {
  const faulty = { ...state, get hisRecord() { throw new Error("synthetic"); } };
  assert.equal(typeof await evimed.buildExternalEvidenceContext(faulty, "diagnose", undefined, 250), "string");
});

await check("14 证据总段把上限传下去，院内资料照常带", async () => {
  answer.literature = hang;
  const { value, ms } = await timed(() => buildCdssEvidenceContext(state, "diagnose", undefined, undefined, { externalSoftDeadlineMs: 250 }));
  assert.ok(value.includes(GUIDE) && !value.includes(PAPER) && value.includes("## 官方基础依据"));
  assert.ok(ms < 5_000, `用了 ${ms} 毫秒`);
});

console.info = info; Date.now = realNow;
if (failures.length) { console.error(`r1114 evidence outage: ${passed} passed, ${failures.length} failed\n\n${failures.join("\n")}`); process.exit(1); }
console.log(`r1114 evidence outage: ${passed} checks passed`);
process.exit(0);
