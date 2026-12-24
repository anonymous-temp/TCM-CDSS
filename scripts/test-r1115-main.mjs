#!/usr/bin/env node
/**
 * 第一一五轮（主会话）：EviMed 文献检索缺省不查；证据段里「拿病例叙述去搜说明书」那一节加了开关（缺省照旧查）。
 *
 * 业主 2026-12-23 定：文献检索先拿掉；说明书先用本机库，本机没有的再去 EviMed；指南留着。
 * 正式机回放 106 份真实病历：文献进辨证提示词 3 份、开方 40 份，拿掉后盲评 47 份与带文献的分不出高下（18:16，平 13）。
 * 说明书那一节每份发 3 次请求、82% 查不到，但关掉后有差别的 25 份盲评是带这一节的略好（两位评审 13:7、11:8），所以先留着、只备开关。
 * 这里钉住：文献关着时不查、不探活、不计入发布就绪；哪一节关着，留底的旧证据段取用时就去掉哪一节；
 * 说明书来源始终算配置好（用药规划按药名的检索在用）；开关在 compose 里透传、在 .env.example 里有说明。
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { createJiti } from "jiti";

for (const name of ["EVIMED_API_KEY", "EVIMED_EVIDENCE_API_KEY", "CDSS_EVIDENCE_LITERATURE", "CDSS_EVIDENCE_INSTRUCTION_SECTION", "CDSS_EVIDENCE_RELEVANCE_FILTER", "EVIDENCE_RERANK_ENABLED", "CDSS_EVIDENCE_OUTAGE_SKIP"]) delete process.env[name];
// 本套件测的是说明书一节进提示词的旧档（narrative）；缺省已是 check（第一一六轮，说明书只喂核对规则）。
Object.assign(process.env, { CDSS_EVIDENCE_INSTRUCTION_QUERY: "narrative" });
Object.assign(process.env, {
  NODE_ENV: "test", CDSS_EVIDENCE_FETCH_CACHE: "true", EVIMED_EVIDENCE_RETRY_ATTEMPTS: "1",
  EVIMED_GUIDE_API_URL: "https://stub.evimed.com/guide", EVIMED_GUIDE_API_KEY: "test-only-placeholder",
  EVIMED_LITERATURE_API_URL: "https://stub.evimed.com/literature", EVIMED_LITERATURE_API_KEY: "test-only-placeholder",
  EVIMED_INSTRUCTION_API_URL: "https://stub.evimed.com/instruction", EVIMED_INSTRUCTION_API_KEY: "test-only-placeholder",
});
const jiti = createJiti(import.meta.url, { alias: { "@": `${process.cwd()}/src`, "server-only": "/dev/null" } });
const evimed = await jiti.import("../src/lib/evimed-guide.ts");
const { buildCdssEvidenceContext } = await jiti.import("../src/lib/cdss-evidence-context.ts");

const GUIDE = "咳嗽中医诊疗指南", PAPER = "咳嗽的临床研究", LABEL = "示例止咳片";
const json = (value) => new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } });
const reply = {
  guide: () => json({ code: 200, data: { list: [{ title: GUIDE, publisher: "示例学会", year: "2022" }] } }),
  literature: () => json({ code: 200, data: { paper: [{ title: PAPER, journal: "示例杂志", year: "2023" }] } }),
  instruction: () => json({ code: 200, data: { nmpa: [{ genericNames: LABEL, enterpriseName: "示例药企", approvalNumber: "国药准字H12345678", specifications: "10mg", indication: "用于缓解咳嗽", usageDosage: "口服，一次1片，一日3次" }], fda: [], ema: [], pmda: [] } }),
};
let sent;
globalThis.fetch = async (url) => { const kind = new URL(url).pathname.slice(1); sent[kind] += 1; return reply[kind](); };
const info = console.info; console.info = () => {};
const state = { id: "r1115-literature", phase: "diagnose", patient: { sex: "女", age: 40 }, chiefComplaint: "咳嗽3天", symptoms: { presentHistory: "咳嗽3天，咽痒。" }, conversation: [] };
const reset = (literature, instructionSection) => {
  if (literature === undefined) delete process.env.CDSS_EVIDENCE_LITERATURE; else process.env.CDSS_EVIDENCE_LITERATURE = literature;
  if (instructionSection === undefined) delete process.env.CDSS_EVIDENCE_INSTRUCTION_SECTION; else process.env.CDSS_EVIDENCE_INSTRUCTION_SECTION = instructionSection;
  evimed.resetExternalEvidenceCacheForTests(); sent = { guide: 0, literature: 0, instruction: 0 };
};
const source = (kind) => evimed.getEvimedEvidenceStatus().sources.find((item) => item.kind === kind);
/** 健康检查路由（src/app/api/diagnosis/health/route.ts）判「来源没配置」的同一条件。 */
const notConfiguredReasons = () => evimed.getEvimedEvidenceStatus().sources.filter((item) => item.requiredForRelease && !item.configured).map((item) => `evidence_${item.kind}_not_configured`);

let passed = 0; const failures = [];
const check = async (name, fn) => { try { await fn(); passed += 1; } catch (error) { failures.push(`${name}\n    ${String(error?.message || error).split("\n").slice(0, 8).join("\n    ")}`); } };

await check("1.1 缺省：文献来源按没有配置处理，不计入发布就绪；指南、说明书照旧", async () => {
  reset(undefined);
  assert.equal(evimed.literatureSearchEnabled(), false);
  assert.deepEqual([source("literature").configured, source("literature").requiredForRelease, source("literature").disabledReason], [false, false, "evimed_literature_search_off"]);
  assert.deepEqual([source("guide").configured, source("guide").requiredForRelease, source("guide").disabledReason], [true, true, undefined]);
  assert.deepEqual([source("instruction").configured, source("instruction").requiredForRelease], [true, true]);
  assert.deepEqual(notConfiguredReasons(), [], "关着的文献来源不能让健康检查报 evidence_literature_not_configured");
});

await check("1.2 缺省：辨证与开方的外部证据不发文献请求，指南照常进提示词", async () => {
  reset(undefined);
  const diagnose = await evimed.buildExternalEvidenceContext(state, "diagnose");
  assert.ok(diagnose.includes(GUIDE), "指南条目应在");
  assert.ok(!diagnose.includes(PAPER) && !diagnose.includes("EVID-PAPER"), "不应出现文献条目");
  await evimed.buildExternalEvidenceContext({ ...state, phase: "prescribe" }, "prescribe");
  assert.equal(sent.literature, 0, `文献接口被调用了 ${sent.literature} 次`);
  assert.ok(sent.guide > 0);
});

await check("1.3 缺省：直接调用文献检索立即返回「未配置」，不发请求；探活也不问文献", async () => {
  reset(undefined);
  const direct = await evimed.fetchExternalEvidence("literature", "咳嗽 临床研究", { count: 5 });
  assert.deepEqual([direct.ok, direct.reason, direct.list], [false, "not_configured", []]);
  const live = await evimed.fetchExternalEvidence("literature", "咳嗽 临床研究", { count: 1, live: true });
  assert.deepEqual([live.ok, live.reason], [false, "not_configured"]);
  const probe = await evimed.probeExternalEvidenceSources();
  assert.deepEqual(probe.sources.map((item) => item.kind).sort(), ["guide", "instruction"]);
  assert.equal(sent.literature, 0);
});

await check("1.4 开关打开（on / true）：与以前一样查文献、计入发布就绪", async () => {
  for (const value of ["on", "true", "ON"]) {
    reset(value);
    assert.equal(evimed.literatureSearchEnabled(), true, value);
    assert.deepEqual([source("literature").configured, source("literature").requiredForRelease, source("literature").disabledReason], [true, true, undefined]);
    const diagnose = await evimed.buildExternalEvidenceContext(state, "diagnose");
    assert.ok(diagnose.includes(PAPER) && diagnose.includes(GUIDE), value);
    assert.ok(sent.literature > 0, value);
  }
  // 其余取值一律按关处理（off / false / 空 / 拼错）。
  for (const value of ["off", "false", "", "1", "yes"]) { reset(value); assert.equal(evimed.literatureSearchEnabled(), false, JSON.stringify(value)); }
});

await check("1.5 开着但文献来源真没配置：照旧报未配置（开关不掩盖配置缺失）", async () => {
  reset("on");
  const status = evimed.getEvimedEvidenceStatus().sources.map((item) => ({ ...item }));
  assert.equal(status.find((item) => item.kind === "literature").requiredForRelease, true);
  // 同一判据，换成「没配置」的来源：requiredForRelease 且 !configured 就报。
  const fake = status.map((item) => item.kind === "literature" ? { ...item, configured: false } : item);
  assert.deepEqual(fake.filter((item) => item.requiredForRelease && !item.configured).map((item) => item.kind), ["literature"]);
});

await check("1.7 按病历留底的旧证据段带着文献一节：关着时取用即去掉，别的一字不动；没有文献一节的留底逐字不变", async () => {
  const head = "## 外部证据检索支持\n\n以下为模型可引用的外部证据上下文；硬安全边界由确定性门控负责，检索结果不得作为自动放行依据。";
  const guide = `## EviMed 指南检索\n检索词：咳嗽\n命中证据摘要：\n[EVID-GUIDE-001] ${GUIDE}（示例学会，2022）`;
  const paper = `## EviMed 文献/全文证据检索\n检索词：咳嗽 临床研究\n命中证据摘要：\n[EVID-PAPER-001] ${PAPER}（示例杂志，2023）`;
  const stored = `${head}\n\n${guide}\n\n\n\n${paper}`;
  reset(undefined);
  assert.equal(evimed.evidenceContextForCurrentSources(stored), `${head}\n\n${guide}`);
  assert.equal(evimed.evidenceContextForCurrentSources(`${head}\n\n${paper}`), head, "只有文献一节时剩公共抬头");
  const noPaper = `${head}\n\n${guide}\n\n\n\n`;
  assert.equal(evimed.evidenceContextForCurrentSources(noPaper), noPaper, "没有文献一节的留底必须逐字不变");
  assert.equal(evimed.evidenceContextForCurrentSources(""), "");
  // 文献后面还跟着别的二级标题时只去掉文献一节。
  assert.equal(evimed.evidenceContextForCurrentSources(`${head}\n\n${paper}\n\n${guide}`), `${head}\n\n${guide}`);
  const context = await buildCdssEvidenceContext(state, "diagnose", undefined, undefined, { externalEvidenceMemo: async () => stored });
  assert.ok(context.includes(GUIDE) && !context.includes(PAPER) && !context.includes("EVID-PAPER"), "留底经证据上下文取用后不应再带文献");
  assert.equal(sent.literature + sent.guide, 0, "走留底时不发请求");
  reset("on");
  assert.equal(evimed.evidenceContextForCurrentSources(stored), stored, "开着时留底原样返回");
  assert.ok((await buildCdssEvidenceContext(state, "diagnose", undefined, undefined, { externalEvidenceMemo: async () => stored })).includes(PAPER));
});

await check("2.1 说明书一节关掉（off）：证据段不再拿病例叙述去搜说明书；说明书来源照旧算配置好、计入发布就绪，按药名的检索照发", async () => {
  reset(undefined, "off");
  assert.equal(evimed.instructionEvidenceSectionEnabled(), false);
  const diagnose = await evimed.buildExternalEvidenceContext(state, "diagnose");
  const prescribe = await evimed.buildExternalEvidenceContext({ ...state, phase: "prescribe" }, "prescribe");
  assert.ok(diagnose.includes(GUIDE) && prescribe.includes(GUIDE));
  assert.ok(!diagnose.includes("EviMed 说明书检索") && !prescribe.includes("EviMed 说明书检索") && !prescribe.includes(LABEL));
  assert.equal(sent.instruction, 0, `证据段发了 ${sent.instruction} 次说明书请求`);
  assert.deepEqual([source("instruction").configured, source("instruction").requiredForRelease, source("instruction").disabledReason], [true, true, undefined]);
  const byName = await evimed.fetchExternalEvidence("instruction", LABEL, { count: 6 });
  assert.deepEqual([byName.ok, byName.list.length, sent.instruction], [true, 1, 1], "用药规划按药名查说明书不受影响");
  const probe = await evimed.probeExternalEvidenceSources();
  assert.ok(probe.sources.some((item) => item.kind === "instruction"), "探活照旧问说明书来源");
});

await check("2.2 缺省（以及 on / true）：证据段里有说明书一节", async () => {
  for (const value of [undefined, "on", "true", ""]) {
    reset(undefined, value);
    assert.equal(evimed.instructionEvidenceSectionEnabled(), true);
    const prescribe = await evimed.buildExternalEvidenceContext({ ...state, phase: "prescribe" }, "prescribe");
    assert.ok(prescribe.includes("## EviMed 说明书检索") && prescribe.includes(LABEL), String(value));
    assert.ok(sent.instruction > 0);
  }
  for (const value of ["off", "false", "OFF"]) { reset(undefined, value); assert.equal(evimed.instructionEvidenceSectionEnabled(), false, JSON.stringify(value)); }
});

await check("2.3 留底的旧证据段里夹着说明书一节：哪一节关着，取用时就去掉哪一节，其余一字不动", async () => {
  const head = "## 外部证据检索支持\n\n以下为模型可引用的外部证据上下文；硬安全边界由确定性门控负责，检索结果不得作为自动放行依据。";
  const guide = `## EviMed 指南/共识检索\n检索词：咳嗽\n命中证据摘要：\n[EVID-GUIDE-001] ${GUIDE}（示例学会，2022）`;
  const label = `## EviMed 说明书检索\n检索词：咳嗽\n命中证据摘要：\n[EVID-INST-001] ${LABEL}`;
  const paper = `## EviMed 文献/全文证据检索\n检索词：咳嗽 临床研究\n命中证据摘要：\n[EVID-PAPER-001] ${PAPER}（示例杂志，2023）`;
  const stored = `${head}\n\n${guide}\n\n${label}\n\n${paper}`;
  reset(undefined, "off");
  assert.equal(evimed.evidenceContextForCurrentSources(stored), `${head}\n\n${guide}`);
  reset("on", "off");
  assert.equal(evimed.evidenceContextForCurrentSources(stored), `${head}\n\n${guide}\n\n${paper}`, "文献开着、说明书一节关着：只去掉中间那一节");
  reset(undefined);
  assert.equal(evimed.evidenceContextForCurrentSources(stored), `${head}\n\n${guide}\n\n${label}`, "缺省：只去掉文献一节");
  reset("on");
  assert.equal(evimed.evidenceContextForCurrentSources(stored), stored);
  reset(undefined, "off");
  const context = await buildCdssEvidenceContext(state, "diagnose", undefined, undefined, { externalEvidenceMemo: async () => stored });
  assert.ok(context.includes(GUIDE) && !context.includes("EVID-INST-001") && !context.includes("EVID-PAPER"));
  reset(undefined);
  const kept = await buildCdssEvidenceContext(state, "diagnose", undefined, undefined, { externalEvidenceMemo: async () => stored });
  assert.ok(kept.includes("EVID-INST-001") && !kept.includes("EVID-PAPER"), "缺省：留底里的说明书一节照旧带上");
});

await check("1.6 开关在 compose 里透传、缺省 off；.env.example 有说明", async () => {
  const compose = fs.readFileSync("docker-compose.yml", "utf8");
  assert.match(compose, /^\s+CDSS_EVIDENCE_LITERATURE: \$\{CDSS_EVIDENCE_LITERATURE:-off\}$/m);
  const example = fs.readFileSync(".env.example", "utf8");
  assert.match(example, /^CDSS_EVIDENCE_LITERATURE=off$/m);
  assert.match(compose, /^\s+CDSS_EVIDENCE_INSTRUCTION_SECTION: \$\{CDSS_EVIDENCE_INSTRUCTION_SECTION:-on\}$/m);
  assert.match(example, /^CDSS_EVIDENCE_INSTRUCTION_SECTION=on$/m);
});

console.info = info;
if (failures.length) { console.error(`r1115 main: ${passed} passed, ${failures.length} failed\n` + failures.map((item) => `  ✗ ${item}`).join("\n")); process.exit(1); }
console.log(`r1115 main: ${passed} checks passed`);
