// 重做 G7（2026-12-13）：开方阶段（M04）自身的模型调用减量。单进程、模型全部打桩（不外联、不调模型）。
//
// 减量只在 v2 且 CDSS_M04_V2_CALL_BUDGET 未关时生效（m04-v2-policy.ts）。这里核三件事：
//   A 教材【使用注意】会话：没有可并的条目时请求与原来逐字相同；同一条件只问一次；主方与新加味合成一批；
//     两家都判适用且引文落在病历上才算命中（双模型与逐字核对的要求不变）；没答出来的不记结论。
//   B 专写加减 / 补位的「按需复核」：对新行的全部复核结论组合逐一穷举，交付结果与全部复核逐字相同，请求只少不多。
//   C 路由整链（合成病例，三种情形）：v2 开/关减量交付内容相同、调用数下降；v1 调用序列不变。
// 用法：JITI_FS_CACHE=false node --max-old-space-size=1536 scripts/test-rebuild-g7-m04-call-budget.mjs [--report]
// 反证：scripts/test-rebuild-g7-m04-call-budget.cp.mjs
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { channel } from "node:diagnostics_channel";
import { createJiti } from "jiti";
import { wireFixture } from "./fixtures/r1064-m04/wire-fixture.mjs";

Object.assign(process.env, {
  AI_TEXT_PROVIDER: "deepseek",
  OPENAI_API_KEY: "test-only",
  OPENAI_BASE_URL: "https://api.deepseek.com/v1",
  BAILIAN_QWEN_API_KEY: "test-only",
  PRIMARY_STRUCTURED_FALLBACK_MODEL: "qwen3.8-flash",
  PRIMARY_PRESCRIBE_MODEL: "deepseek-flash",
  PRIMARY_DIAGNOSE_MODEL: "deepseek-flash",
  CONTROLLED_TERMINOLOGY_MODEL: "deepseek-flash",
  REASONING_CONTRACT_SIGNING_KEY: "test-only-g7-m04-signing-key-0123456789",
  CDSS_MODEL_CALL_MEMO: "false",
  CDSS_SMALL_TASK_MEMO: "false",
  CDSS_DELIVERY_GATES: "off",
  CDSS_CLINICAL_FACTS_BACKSTOP: "false",
  CDSS_DEFAULT_CUSTOMER_ID: "g7-m04",
  CDSS_API_CLIENT_ID: "g7-m04-client",
  CDSS_API_CUSTOMER_IDS: "g7-m04",
  CDSS_REQUIRE_API_AUTH: "false",
  CDSS_API_TOKEN: "",
  CDSS_REQUEST_ARCHIVE: "false",
  CDSS_STAGE_RESULT_REUSE: "false",
  CDSS_M04_MODIFICATION_AUTHORING: "on",
  CDSS_M05_PREFETCH: "false",
  CDSS_M04_FINAL_CANDIDATE_M05_PREFETCH: "false",
  CDSS_LINEAGE_ENTRIES: "off",
  CONTROLLED_TERMINOLOGY_NORMALIZATION: "false",
});
const REPORT = process.argv.includes("--report");
const ONLY = process.argv.find((arg) => arg.startsWith("--only="))?.slice(7).split(",");
globalThis.fetch = async () => { throw new Error("unexpected network request"); };
// 遥测与告警行不进测试输出（每次模型调用一条，穷举时有上万条）。
for (const level of ["info", "warn"]) {
  const original = console[level].bind(console);
  console[level] = (...args) => {
    const tag = typeof args[0] === "string" && args[0].startsWith("[tcm-cdss:") ? args[0] : "";
    // G7_M04_SHOW=contract,model 这类前缀可临时放出某一类（排查夹具用）。
    if (tag && !(process.env.G7_M04_SHOW || "").split(",").filter(Boolean).some((kind) => tag.startsWith(`[tcm-cdss:${kind}`))) return;
    original(...args);
  };
}
// 会话里等待合批的定时器不拦进程退出（unref）；测试进程自己留一个活的定时器，等它们到时。
const keepAlive = setInterval(() => {}, 1_000);

const jiti = createJiti(import.meta.url, { alias: {
  "@": `${process.cwd()}/src`,
  "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js`,
} });
const lib = (name) => jiti.import(`../src/lib/${name}.ts`);

let failures = 0;
const check = async (name, run) => {
  if (ONLY && !ONLY.some((id) => name.startsWith(id))) return;
  try {
    await run();
    console.log(`✓ ${name}`);
  } catch (error) {
    failures += 1;
    console.error(`✗ ${name}\n  ${error instanceof Error ? error.stack || error.message : String(error)}`);
  }
};
const TOUCHED = ["CDSS_PIPELINE", "CDSS_M04_V2_CALL_BUDGET", "CDSS_M04_CAUTION_MERGE_WAIT_MS"];
async function withEnv(values, run) {
  const saved = Object.fromEntries(TOUCHED.map((key) => [key, process.env[key]]));
  for (const key of TOUCHED) delete process.env[key];
  Object.assign(process.env, values);
  try { return await run(); } finally {
    for (const key of TOUCHED) { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; }
  }
}
const V1 = { CDSS_PIPELINE: "v1" };
const V2_ON = { CDSS_PIPELINE: "v2" };
const V2_OFF = { CDSS_PIPELINE: "v2", CDSS_M04_V2_CALL_BUDGET: "off" };

const START = "<!-- DIAGNOSIS_JSON_START -->";
const END = "<!-- DIAGNOSIS_JSON_END -->";
const sentinel = (value) => `${START}\n${JSON.stringify(value, null, 2)}\n${END}`;
const parse = (content) => JSON.parse(content.slice(content.lastIndexOf(START) + START.length, content.indexOf(END, content.lastIndexOf(START))));

const { ReasoningV2Schema, normalizeCaseStateInput } = await lib("diagnosis-types");
const caution = await lib("herb-caution-check.server");
const policy = await lib("m04-v2-policy");
const { estimatePromptTokens } = await lib("m04-prompt-v2");
const authoring = await lib("m04-modification-authoring.server");
const fit = await lib("m04-modification-fit.server");
const withoutHitId = (hit) => {
  const fields = { ...hit };
  delete fields.id;
  return fields;
};
const compiler = await lib("m04-proposal-compiler");
const { clinicalGroundingText } = await lib("diagnosis-safety");

// ---------------------------------------------------------------------------------------------
// 合成病例：脾胃虚弱证；病历里有四个可作加减条件的伴随表现。
// ---------------------------------------------------------------------------------------------
const { prior: wirePrior, proposal: wireProposal } = wireFixture(ReasoningV2Schema);
const caseState = normalizeCaseStateInput({
  id: "synthetic-g7-m04", patient: { age: 42, sex: "男" },
  chiefComplaint: "食少便溏两周",
  symptoms: { presentHistory: "食少倦怠，大便溏薄，餐后腹胀，时有嗳气，口淡无味，夜间多汗。" },
  tongue: "舌淡白，苔薄白", pulse: "脉细弱", medicationHistory: "否认用药", allergyHistory: "否认过敏",
});
const recordText = clinicalGroundingText(caseState);
const evidence = { evidenceLevel: "model_inference", source: "本例四诊资料", confidence: "中" };
const prior = ReasoningV2Schema.parse({
  ...wirePrior,
  // wireFixture 的空方药对象用于编译器测试，辨证签名的输入必须明确尚未开方。
  formula: null,
  overview: { ...wirePrior.overview, tcmDiseaseName: "泄泻", primarySyndromeResolution: "resolved",
    primarySyndromeBasis: ["食少倦怠", "大便溏薄"], tcmDiseaseRationale: "大便溏薄两周，属泄泻。",
    tcmDifferentials: [
      { syndrome: "肾阳虚证", reason: "同见便溏", distinguishingPoints: "需核实畏寒", typicalManifestation: "", nextCheck: null },
      { syndrome: "肝郁脾虚证", reason: "同见餐后腹胀", distinguishingPoints: "需核实情志关联", typicalManifestation: "", nextCheck: null },
    ],
    tcmDiseaseDifferentials: [
      { diseaseName: "痢疾", reason: "同见便次异常", distinguishingPoints: "需核实里急后重", nextCheck: null },
      { diseaseName: "腹痛", reason: "同见便溏", distinguishingPoints: "需核实腹痛是否为主诉", nextCheck: null },
    ],
    tcmDiagnosticRationale: "食少倦怠，大便溏薄，舌淡白，脉细弱，合参属脾胃虚弱证。",
    overallTherapy: "健脾益气，化湿和中", recommendedFormulaDirection: "健脾化湿", evidence },
  pathogenesis: { ...wirePrior.pathogenesis, summary: "脾胃虚弱，运化无力",
    uncertainties: [{ item: "腹痛情况", reason: "尚待问诊", affects: "病性" }],
    locationDifferentiation: { items: ["脾"], details: [{ location: "脾", basis: "食少倦怠" }], resolution: "resolved", evidence },
    natureDifferentiation: { items: ["气虚"], resolution: "resolved", evidence } },
  westernDiagnosis: { primary: { name: "腹泻", status: "考虑", confidence: "中", supportingFacts: ["大便溏薄"],
    clinicalRationale: "食少便溏两周，大便溏薄，考虑腹泻。", limitations: [], suggestedChecks: [], evidence }, differentials: [] },
  management: { followupSafetyNet: "如症状持续或加重及时复诊。" },
});
const basePrescription = (modifications = []) => ({
  schemaVersion: "tcm-cdss-reasoning-v2", stage: "prescribe",
  overview: { tcmDiseaseName: "泄泻", primarySyndrome: "脾胃虚弱证" },
  therapy: { overallMethod: "健脾益气，化湿和中" },
  formula: { candidates: [{ ...structuredClone(wireProposal.candidate) }], patentAndWestern: [], modifications },
  nonPharma: structuredClone(wireProposal.nonPharma),
});

// ---------------------------------------------------------------------------------------------
// A. 教材【使用注意】会话
// ---------------------------------------------------------------------------------------------
/** 桩：按条件名决定两家各自的回答。applies[条件] = { quote, mention, second?: false, plan? }；记下每次请求。 */
function cautionTask(applies = {}, options = {}) {
  const calls = [];
  const task = async (namespace, stage, messages, opts, parseContent, signal) => {
    const user = JSON.parse(messages[1].content);
    calls.push({ namespace, stage, system: messages[0].content, user, opts, rows: user.rows.map((row) => row.condition) });
    if (options.delayMs) await new Promise((resolve) => setTimeout(resolve, options.delayMs));
    if (signal?.aborted) return undefined;
    if (options.fail?.(calls.length)) return undefined;
    const answer = (second) => parseContent(JSON.stringify({ applies: user.rows.flatMap((row) => {
      const hit = applies[row.condition];
      if (!hit || (second && hit.second === false)) return [];
      return [{ id: row.id, quote: hit.quote, mention: hit.mention, ...(hit.plan ? { plan: hit.plan } : {}) }];
    }) }));
    const first = answer(false), second = answer(true);
    return first && second ? [first, second] : undefined;
  };
  return { task, calls };
}
const modsOnly = (rows) => sentinel({ formula: { candidates: [], modifications: rows.map((row) => ({ action: "加", ...row })) } });
// 本例病历肯定写到的原话，供桩作引文。
const QUOTE = { quote: "大便溏薄", mention: "便溏" };

await check("A1 没有可并的条目时，会话发出的请求与原来的单次核对逐字相同，命中也相同", async () => {
  const content = sentinel(basePrescription([{ action: "加", trigger: "本例已见餐后腹胀", herbName: "陈皮", doseOrHandling: "6g" }]));
  const applies = { 阴虚内热: QUOTE, 舌赤少津: { ...QUOTE, plan: { action: "keep", observe: "口干咽燥加重" } } };
  const legacy = cautionTask(applies);
  const legacyHits = await caution.checkHerbCautions(content, { recordText }, undefined, legacy.task);
  const stub = cautionTask(applies);
  const session = caution.createHerbCautionSession({ recordText }, stub.task);
  const hits = await session.check(content);
  assert.equal(legacy.calls.length, 1);
  assert.equal(stub.calls.length, 1);
  assert.deepEqual(stub.calls[0].user, legacy.calls[0].user, "请求正文");
  assert.equal(stub.calls[0].system, legacy.calls[0].system, "系统提示");
  assert.deepEqual(stub.calls[0].opts, legacy.calls[0].opts, "token 上限与超时");
  assert.ok(legacyHits.length >= 2, `夹具应有命中：${JSON.stringify(legacyHits.map((hit) => hit.item.condition))}`);
  const sortKey = (hit) => `${hit.herb}|${hit.item.condition}|${hit.population || ""}`;
  const sorted = (list) => [...list].sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
  assert.deepEqual(sorted(hits).map(withoutHitId), sorted(legacyHits).map(withoutHitId), "命中内容（不计先后）");
  // 应用到处方上的结果逐字相同（提示写进药味、加减行剔除）。
  const order = (hit) => hits.findIndex((other) => sortKey(other) === sortKey(hit));
  const legacyInSessionOrder = [...legacyHits].sort((a, b) => order(a) - order(b));
  assert.equal(caution.applyHerbCautionHits(content, hits), caution.applyHerbCautionHits(content, legacyInSessionOrder));
});

await check("A2 主方先攒着、专写的新加味一到就合成一个请求（原来两次请求、四次模型调用变成一次请求、两次调用）", async () => {
  const base = sentinel(basePrescription());
  const newRows = modsOnly([{ trigger: "本例已见餐后腹胀", herbName: "陈皮" }, { trigger: "本例已见时有嗳气", herbName: "砂仁" }]);
  const applies = { 阴虚内热: QUOTE, 阴虚血燥: QUOTE };
  // 原来：各问各的。
  const legacy = cautionTask(applies);
  const legacyBase = await caution.checkHerbCautions(base, { recordText }, undefined, legacy.task);
  const legacyNew = await caution.checkHerbCautions(newRows, { recordText }, undefined, legacy.task);
  assert.equal(legacy.calls.length, 2);
  // 会话：主方 defer，新加味到了一起发。
  const stub = cautionTask(applies);
  const session = caution.createHerbCautionSession({ recordText }, stub.task);
  const basePromise = session.check(base, undefined, { deferMs: 5_000 });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(stub.calls.length, 0, "主方那一批在等");
  const newHits = await session.check(newRows);
  const baseHits = await basePromise;
  assert.equal(stub.calls.length, 1, "合成一个请求");
  assert.deepEqual(new Set(stub.calls[0].rows), new Set([...legacy.calls[0].rows, ...legacy.calls[1].rows]), "条目是两批的并集，一条不少");
  assert.deepEqual(stub.calls[0].user.record, legacy.calls[0].user.record);
  assert.equal(stub.calls[0].user.therapy, legacy.calls[0].user.therapy, "治法取主方那一份");
  const strip = (list) => list.map(withoutHitId).sort((a, b) => `${a.herb}${a.item.condition}`.localeCompare(`${b.herb}${b.item.condition}`));
  assert.deepEqual(strip(baseHits), strip(legacyBase), "主方命中不变");
  assert.deepEqual(strip(newHits), strip(legacyNew), "新加味命中不变");
  assert.ok(newHits.some((hit) => hit.herb === "砂仁"), "新加味的条件确实问到了");
  assert.equal(session.stats().requests, 1);
});

await check("A3 同一条件问过不再问：重复核对零请求；修复轮药表变了，只重问受影响、需要取舍建议的条件", async () => {
  const applies = { 阴虚内热: { ...QUOTE, plan: { action: "keep", observe: "口干咽燥加重" } } };
  const stub = cautionTask(applies);
  const session = caution.createHerbCautionSession({ recordText }, stub.task);
  const withChenpi = (dose) => {
    const value = basePrescription();
    value.formula.candidates[0].herbs.push({ name: "陈皮", dose, role: "佐", targetRef: "P2", function: "理气健脾", processing: null, isToxic: false, decoctionRequirement: null });
    return sentinel(value);
  };
  const first = await session.check(withChenpi("6g"));
  assert.equal(stub.calls.length, 1);
  const again = await session.check(withChenpi("6g"));
  assert.equal(stub.calls.length, 1, "同一份内容不再发请求");
  assert.deepEqual(again, first);
  // 陈皮改量：陈皮的两条都是「慎」，但都不适用（结论与药表无关），不重问；白术没变，也不重问。
  const changedDose = await session.check(withChenpi("9g"));
  assert.equal(stub.calls.length, 1, "不适用的条件不因药表变化重问");
  assert.deepEqual(changedDose.map((hit) => hit.item.condition), first.map((hit) => hit.item.condition));
  // 新加一味当归（教材两条「忌」）：只问新条件。
  const next = basePrescription();
  next.formula.candidates[0].herbs.push({ name: "当归", dose: "9g", role: "佐", targetRef: "P2", function: "养血", processing: null, isToxic: false, decoctionRequirement: null });
  await session.check(sentinel(next));
  assert.equal(stub.calls.length, 2);
  assert.deepEqual(new Set(stub.calls[1].rows), new Set(["湿盛中满", "大便溏泻"]), "只问没问过的条件");
});

await check("A4 取舍建议与药表有关：适用且为「慎」的条目，药表里这味药变了才为它重问；结论不撤销", async () => {
  const applies = { 内有实热: { ...QUOTE, plan: { action: "keep", observe: "口干咽燥加重" } } };
  const stub = cautionTask(applies);
  const session = caution.createHerbCautionSession({ recordText }, stub.task);
  const withChenpi = (dose) => {
    const value = basePrescription();
    value.formula.candidates[0].herbs.push({ name: "陈皮", dose, role: "佐", targetRef: "P2", function: "理气健脾", processing: null, isToxic: false, decoctionRequirement: null });
    return sentinel(value);
  };
  const first = await session.check(withChenpi("6g"));
  assert.equal(first.find((hit) => hit.item.condition === "内有实热")?.plan?.action, "keep");
  const second = await session.check(withChenpi("9g"));
  assert.equal(stub.calls.length, 2, "药表变了，为取舍建议重问");
  assert.deepEqual(stub.calls[1].rows, ["内有实热"], "只重问这一条");
  assert.equal(second.find((hit) => hit.item.condition === "内有实热")?.plan?.action, "keep");
  // 只作为加减新加味出现时不需要取舍建议：直接复用结论，不发请求。
  const asAddition = await session.check(modsOnly([{ trigger: "本例已见餐后腹胀", herbName: "陈皮" }]));
  assert.equal(stub.calls.length, 2);
  assert.ok(asAddition.some((hit) => hit.item.condition === "内有实热"), "结论复用");
  // 两家都判过适用的，再问一次没命中也不撤销（只是这一口径下没有取舍建议）。
  delete applies.内有实热;
  const third = await session.check(withChenpi("12g"));
  assert.equal(stub.calls.length, 3);
  const kept = third.find((hit) => hit.item.condition === "内有实热");
  assert.ok(kept, "已判适用的不撤销");
  assert.equal(kept.plan, undefined);
});

await check("A5 双模型与逐字核对不变：只有一家说适用、或引文不在病历里，都不算命中", async () => {
  const content = modsOnly([{ trigger: "本例已见餐后腹胀", herbName: "陈皮" }]);
  for (const [name, hit] of [
    ["第二家不认", { ...QUOTE, second: false }],
    ["引文不在病历", { quote: "舌红少津", mention: "少津" }],
    ["引文是否认句", { quote: "否认用药", mention: "用药" }],
  ]) {
    const stub = cautionTask({ 内有实热: hit });
    const hits = await caution.createHerbCautionSession({ recordText }, stub.task).check(content);
    assert.equal(stub.calls.length, 1, name);
    assert.deepEqual(hits, [], name);
    assert.deepEqual(await caution.checkHerbCautions(content, { recordText }, undefined, cautionTask({ 内有实热: hit }).task), [], `${name}（原单次核对同样不算）`);
  }
});

await check("A6 没答出来的不记结论：下一次照问；并进别人那一批而那一批失败时自己再问一次", async () => {
  const content = modsOnly([{ trigger: "本例已见餐后腹胀", herbName: "陈皮" }]);
  const stub = cautionTask({ 内有实热: QUOTE }, { fail: (n) => n === 1 });
  const session = caution.createHerbCautionSession({ recordText }, stub.task);
  assert.deepEqual(await session.check(content), [], "失败按没有命中（与单次核对相同）");
  const retry = await session.check(content);
  assert.equal(stub.calls.length, 2, "失败的结论没有留下，照问");
  assert.equal(retry.length, 1);
  // 并入在途批次：第一批失败，后来的那一步自己问。
  const slow = cautionTask({ 内有实热: QUOTE }, { fail: (n) => n === 1, delayMs: 30 });
  const joined = caution.createHerbCautionSession({ recordText }, slow.task);
  const a = joined.check(content);
  await new Promise((resolve) => setTimeout(resolve, 5));
  const b = joined.check(content);
  assert.deepEqual(await a, []);
  assert.equal((await b).length, 1, "并进去的那一步在那一批失败后自己问到了");
  assert.equal(slow.calls.length, 2);
});

await check("A7 等待有上限：没有新加味来时到时自己发；release 立即发；不带 defer 的空核对也会放行", async () => {
  const base = sentinel(basePrescription());
  const stub = cautionTask({});
  const session = caution.createHerbCautionSession({ recordText }, stub.task);
  const started = Date.now();
  await session.check(base, undefined, { deferMs: 60 });
  assert.equal(stub.calls.length, 1);
  assert.ok(Date.now() - started >= 50, "等到了时限");
  assert.ok(Date.now() - started < 1_500, "到时就发，不多等");
  const released = caution.createHerbCautionSession({ recordText }, stub.task);
  const pending = released.check(base, undefined, { deferMs: 5_000 });
  released.release();
  const t = Date.now();
  await pending;
  assert.ok(Date.now() - t < 1_000, "release 后不再等");
  const emptied = caution.createHerbCautionSession({ recordText }, stub.task);
  const waiting = emptied.check(base, undefined, { deferMs: 5_000 });
  assert.deepEqual(await emptied.check(modsOnly([{ trigger: "本例已见口淡无味", herbName: "莲子" }])), [], "新加味没有教材条件");
  const t2 = Date.now();
  await waiting;
  assert.ok(Date.now() - t2 < 1_000, "没有条目的核对也放行攒着的那一批");
});

await check("A10 条件名相同、教材原句不同的是两条（白术与干姜的「阴虚内热」各问各的原句），不并成一条", async () => {
  const value = basePrescription();
  value.formula.candidates[0].herbs.push({ name: "干姜", dose: "6g", role: "佐", targetRef: "P2", function: "温中", processing: null, isToxic: false, decoctionRequirement: null });
  const stub = cautionTask({});
  await caution.createHerbCautionSession({ recordText }, stub.task).check(sentinel(value));
  const yinRows = stub.calls[0].user.rows.filter((row) => row.condition === "阴虚内热");
  assert.equal(yinRows.length, 2);
  assert.notEqual(yinRows[0].raw, yinRows[1].raw);
  assert.deepEqual(yinRows.map((row) => row.herbs), [["白术"], ["干姜"]]);
});

await check("A8 会话按「已签名辨证对象 + 病历正文」归属：同一请求共用，换病历或换对象各开各的", async () => {
  const owner = {};
  const session = caution.herbCautionSessionFor(owner, recordText);
  assert.equal(caution.herbCautionSessionFor(owner, recordText), session);
  assert.notEqual(caution.herbCautionSessionFor(owner, `${recordText}。`), session);
  assert.notEqual(caution.herbCautionSessionFor({}, recordText), session);
});

await check("A9 开关：只在 v2 生效；CDSS_M04_V2_CALL_BUDGET=off 与 v1 都关；等待时长可配、0 为不等", async () => {
  assert.equal(policy.m04V2CallBudgetEnabled({ CDSS_PIPELINE: "v2" }), true);
  assert.equal(policy.m04V2CallBudgetEnabled({ CDSS_PIPELINE: "v2", CDSS_M04_V2_CALL_BUDGET: "off" }), false);
  assert.equal(policy.m04V2CallBudgetEnabled({ CDSS_PIPELINE: "v1" }), false);
  assert.equal(policy.m04V2CallBudgetEnabled({}), false);
  assert.equal(policy.m04CautionMergeWaitMs({}), 5_000);
  assert.equal(policy.m04CautionMergeWaitMs({ CDSS_M04_CAUTION_MERGE_WAIT_MS: "0" }), 0);
  assert.equal(policy.m04CautionMergeWaitMs({ CDSS_M04_CAUTION_MERGE_WAIT_MS: "99999" }), 7_000);
});

await check("A11 同一请求按键只算一次：算出来的复用、正在算的并进去；没算出来或失败的不留，下次照算", async () => {
  const { onceInRequest } = await lib("m04-request-once");
  const memo = new Map();
  let runs = 0;
  const value = { reviewed: true };
  const compute = async () => { runs += 1; await new Promise((resolve) => setTimeout(resolve, 5)); return value; };
  const [a, b] = await Promise.all([onceInRequest(memo, "cards-1", compute), onceInRequest(memo, "cards-1", compute)]);
  assert.equal(runs, 1, "正在算的并进去");
  assert.equal(a, value); assert.equal(b, value);
  assert.equal(await onceInRequest(memo, "cards-1", compute), value);
  assert.equal(runs, 1, "算出来的复用");
  await onceInRequest(memo, "cards-2", compute);
  assert.equal(runs, 2, "内容不同各算各的");
  // 没算出来：不留。
  let empty = 0;
  const none = async () => { empty += 1; return undefined; };
  assert.equal(await onceInRequest(memo, "cards-3", none), undefined);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(await onceInRequest(memo, "cards-3", none), undefined);
  assert.equal(empty, 2, "没算出来的下次照算");
  // 失败：照样抛给调用方，不留，也不产生未处理的拒绝。
  let failed = 0;
  const boom = async () => { failed += 1; throw new Error("review failed"); };
  await assert.rejects(onceInRequest(memo, "cards-4", boom));
  await new Promise((resolve) => setTimeout(resolve, 0));
  await assert.rejects(onceInRequest(memo, "cards-4", boom));
  assert.equal(failed, 2, "失败的下次照算");
  const route = (await import("node:fs")).readFileSync("src/app/api/diagnosis/prescribe/route.ts", "utf8");
  assert.match(route, /return callBudget \? onceInRequest\(cardReviewsByCards, JSON\.stringify\(cards\), review\) : review\(\);/u, "只在调用减量开着时复用，键是项目内容");
});

// ---------------------------------------------------------------------------------------------
// B. 专写加减 / 补位：按需复核与全部复核逐字等价（穷举）
// ---------------------------------------------------------------------------------------------
// 四条候选新行：都得过编译判据才有意义（B0 先核夹具）。
const NEW_ROWS = [
  { purpose: "uncovered", trigger: "餐后腹胀", herbName: "陈皮", dose: "6g", indication: "脾胃气滞", reason: "理气健脾", symptomPathogenesis: "脾虚气滞" },
  { purpose: "uncovered", trigger: "时有嗳气", herbName: "砂仁", dose: "3g", indication: "脾胃气滞", reason: "行气和胃", symptomPathogenesis: "胃气上逆" },
  { purpose: "uncovered", trigger: "口淡无味", herbName: "白扁豆", dose: "10g", indication: "脾虚", reason: "健脾化湿", symptomPathogenesis: "脾虚湿困" },
  { purpose: "uncovered", trigger: "夜间多汗", herbName: "浮小麦", dose: "15g", indication: "自汗盗汗", reason: "固表止汗", symptomPathogenesis: "气虚不固" },
];
const authoringContext = { recordText, prior, caseState };
const authoringContent = sentinel(basePrescription());
const compiledNames = [];

await check("B0 夹具：四条候选新行都过得了编译判据（否则后面的穷举没有意义）", async () => {
  await withEnv(V2_OFF, async () => {
    const rejected = [];
    for (const row of NEW_ROWS) {
      const compiled = compiler.topUpModificationRow(row, { prior, caseState, candidateHerbNames: wireProposal.candidate.herbs.map((herb) => herb.name),
        baseHerbNames: wireProposal.candidate.herbs.map((herb) => herb.name), existingTriggers: [], authored: true, reviewedIndependentFinding: true,
        onReject: (code) => rejected.push(`${row.herbName}:${code}`) });
      if (compiled) compiledNames.push(row.herbName);
    }
    assert.deepEqual(rejected, [], "被编译判据拦下的行");
    assert.equal(compiledNames.length, NEW_ROWS.length);
  });
});

/** 跑一次专写。verdict[药名] = true | false（复核说错，写作那家确认）| "reverse"（复核说错，写作那家不认）| undefined（没答出来）。 */
async function runAuthoring(env, verdict, cautioned, rows = NEW_ROWS, existing = [], selection) {
  const log = { reviews: [], rechecks: [], cautionCalls: 0 };
  const draft = basePrescription(existing);
  if (selection?.precautions) draft.nonPharma.precautions = selection.precautions;
  const content = existing.length || selection ? sentinel(draft) : authoringContent;
  const fitted = structuredClone(draft);
  if (selection?.fitted) fitted.formula.modifications = selection.fitted;
  const result = await withEnv(env, () => authoring.authorModificationsInContent(content, authoringContext, undefined, {
    ...(selection ? { selection: { fitted: Promise.resolve(sentinel(fitted)), conflicts: selection.conflicts } } : {}),
    author: async (_ns, _stage, _messages, _opts, parseContent) => parseContent(JSON.stringify({
      findings: rows.map((row) => ({ text: row.trigger, coveredBy: "", kind: "accompany" })),
      keep: existing.map((_, index) => index), drop: [], rows,
    })),
    review: async (namespace, messages) => {
      const herb = JSON.parse(messages[1].content).row.herb;
      log.reviews.push(`${namespace.endsWith("_retry") ? "retry:" : ""}${herb}`);
      const value = verdict[herb];
      if (value === undefined) return undefined;
      return value === true ? { confirmed: true, why: "对症" } : { confirmed: false, why: "药症不符" };
    },
    recheck: async (_namespace, messages) => {
      const herb = JSON.parse(messages[1].content).row.herb;
      log.rechecks.push(herb);
      return verdict[herb] === "reverse" ? false : true;
    },
    cautions: async (wrapped) => {
      log.cautionCalls += 1;
      const names = parse(wrapped).formula.modifications.map((row) => row.herbName);
      return names.filter((name) => cautioned.includes(name)).flatMap((name) => caution.herbCautionTargets(modsOnly([{ trigger: "x", herbName: name }]))
        .slice(0, 1).map((target) => ({ ...target, quote: "大便溏薄", mention: "便溏" })));
    },
  }));
  return { result, log };
}

await check("B1 专写新行按需复核：81 种复核结论 × 各种使用注意命中，交付与全部复核逐字相同；复核请求只少不多", async () => {
  const values = [true, false, undefined];
  const names = NEW_ROWS.map((row) => row.herbName);
  // 只有带教材条件的药才可能被使用注意拦下。
  const cautionable = names.filter((name) => caution.herbCautionTargets(modsOnly([{ trigger: "x", herbName: name }])).length > 0);
  const subsets = Array.from({ length: 2 ** cautionable.length }, (_, mask) => cautionable.filter((_, bit) => mask & (1 << bit)));
  let combos = 0, saved = 0, eagerCalls = 0, lazyCalls = 0, lessEvery = true;
  for (const a of values) for (const b of values) for (const c of values) for (const d of values) for (const cautioned of subsets) {
    const verdict = Object.fromEntries(names.map((name, index) => [name, [a, b, c, d][index]]));
    const eager = await runAuthoring(V2_OFF, verdict, cautioned);
    const lazy = await runAuthoring(V2_ON, verdict, cautioned);
    assert.equal(lazy.result, eager.result, `交付不同：${JSON.stringify({ verdict, cautioned })}`);
    const count = (log) => log.reviews.length + log.rechecks.length;
    if (count(lazy.log) > count(eager.log)) lessEvery = false;
    assert.ok(lazy.log.reviews.every((entry) => eager.log.reviews.includes(entry)), "按需复核不问全部复核没问过的行");
    eagerCalls += count(eager.log); lazyCalls += count(lazy.log);
    saved += count(eager.log) - count(lazy.log);
    combos += 1;
  }
  assert.ok(lessEvery, "任何一种组合下复核请求都不比原来多");
  assert.ok(saved > 0, "确有减少");
  if (REPORT) console.log(`    专写复核：${combos} 种组合，全部复核 ${eagerCalls} 次 → 按需 ${lazyCalls} 次（均值 ${(eagerCalls / combos).toFixed(2)} → ${(lazyCalls / combos).toFixed(2)}）`);
});

await check("B2 专写：四条都过复核时只问会交付的两条；第一条没过，补问接替它的第三条", async () => {
  const names = NEW_ROWS.map((row) => row.herbName);
  const allTrue = Object.fromEntries(names.map((name) => [name, true]));
  const eager = await runAuthoring(V2_OFF, allTrue, []);
  const lazy = await runAuthoring(V2_ON, allTrue, []);
  assert.equal(eager.log.reviews.length, 4, "原来四条都问");
  assert.deepEqual(lazy.log.reviews, names.slice(0, 2), "只问会交付的两条");
  assert.equal(parse(lazy.result).formula.modifications.length, 2);
  const firstFails = { ...allTrue, [names[0]]: false };
  const refill = await runAuthoring(V2_ON, firstFails, []);
  assert.deepEqual(refill.log.reviews, [names[0], names[1], names[2]], "第一条没过才补问第三条");
  assert.deepEqual(parse(refill.result).formula.modifications.map((row) => row.herbName), [names[1], names[2]]);
  // 绝对口径（不靠两臂互比）：复核没答出来的行不进；被教材使用注意拦下的行不进；两种做法都一样。
  for (const env of [V2_ON, V2_OFF]) {
    const noAnswer = await runAuthoring(env, { ...allTrue, [names[0]]: undefined }, []);
    assert.deepEqual(parse(noAnswer.result).formula.modifications.map((row) => row.herbName), [names[1], names[2]], "没答出来的行不进");
    assert.ok(noAnswer.log.reviews.includes(`retry:${names[0]}`), "没答出来时再问一次");
    const cautioned = await runAuthoring(env, allTrue, [names[0]]);
    assert.deepEqual(parse(cautioned.result).formula.modifications.map((row) => row.herbName), [names[1], names[2]], "使用注意命中的行不进");
    assert.equal(cautioned.log.cautionCalls, 1, "新行的使用注意核对照做");
    const reversed = await runAuthoring(env, { ...allTrue, [names[0]]: "reverse" }, []);
    assert.deepEqual(parse(reversed.result).formula.modifications.map((row) => row.herbName), [names[0], names[1]], "复核说错而写作那家不认：照进");
    assert.deepEqual(reversed.log.rechecks, [names[0]]);
  }
  // v1 不受影响：全部复核。
  const v1 = await runAuthoring(V1, allTrue, []);
  assert.equal(v1.log.reviews.length, 4);
  assert.equal(v1.result, eager.result);
});

await check("B3 专写：补强行（reinforce）与已有首轮行在场时同样等价", async () => {
  const rows = [{ ...NEW_ROWS[0] }, { ...NEW_ROWS[1], purpose: "reinforce" }, { ...NEW_ROWS[2] }, { ...NEW_ROWS[3], purpose: "reinforce" }];
  const names = rows.map((row) => row.herbName);
  for (const pattern of [[true, true, true, true], [false, true, true, true], [true, false, true, true], [undefined, undefined, true, true], [false, false, false, true], ["reverse", true, false, true]]) {
    const verdict = Object.fromEntries(names.map((name, index) => [name, pattern[index]]));
    const eager = await runAuthoring(V2_OFF, verdict, [], rows);
    const lazy = await runAuthoring(V2_ON, verdict, [], rows);
    assert.equal(lazy.result, eager.result, JSON.stringify(pattern));
    assert.ok(lazy.log.reviews.length <= eager.log.reviews.length);
  }
});

await check("B7 专写与并行核对取交集，先删再计数，歧义和未复核行不补位", async () => {
  await import("./test-rebuild-g7-m04-selection.mjs");
});

await check("B8 实际编译与一致性扫描：冲突只删对应行，核对否决的原行不再占用名额", async () => {
  const { m04ContentConsistencyFindings } = await lib("m04-v2-revision.server");
  const conflicts = content => m04ContentConsistencyFindings(content, prior).filter(item => item.code === "modification_against_precaution");
  const all = Object.fromEntries(NEW_ROWS.map(row => [row.herbName, true]));
  const [a, b, c, d] = NEW_ROWS;
  const existing = { trigger: "本例已见" + a.trigger, herbName: a.herbName, action: "加", doseOrHandling: a.dose, reason: a.reason };
  const cases = [
    { plan: [a,c,b,d], previous: [], options: { precautions: ["服药期间不宜滋补，饮食清淡。"] }, expected: [a,b], reviewed: [a,b] },
    { plan: [b,c,d], previous: [existing], options: { fitted: [] }, expected: [b,c], reviewed: [b,c] },
    { plan: [b,c,d], previous: [existing], options: { fitted: [existing] }, expected: [a,b], reviewed: [b] },
  ];
  for (const {plan, previous, options, expected, reviewed} of cases) {
    const run = env => runAuthoring(env, all, [], plan, previous, { ...options, conflicts });
    const lazy = await run(V2_ON), eager = await run(V2_OFF);
    assert.ok(lazy.result);
    assert.equal(lazy.result, eager.result);
    assert.deepEqual(conflicts(lazy.result), []);
    assert.deepEqual(parse(lazy.result).formula.modifications.map(r => r.herbName), expected.map(r => r.herbName));
    assert.deepEqual(lazy.log.reviews, reviewed.map(r => r.herbName));
  }
});

// 补位（topUpModificationConditions）走真实的提名/复核通道：桩在 fetch 上，按系统提示认任务。
const ok = (content) => new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { headers: { "Content-Type": "application/json" } });
function topUpFetch(proposals, verdict, cautioned, log) {
  return async (_url, init) => {
    const body = JSON.parse(init.body);
    const system = body.messages[0].content;
    const user = body.messages[1]?.content || "";
    if (system.includes("现在为本例补写随证加减")) {
      log.propose += 1;
      return ok(JSON.stringify({ rows: body.temperature ? proposals.second : proposals.first }));
    }
    if (system.includes("下面这条随证加减针对本例病历里已有的一个表现")) {
      const herb = JSON.parse(user).row.herbName;
      log.verify.push(herb);
      // 穷举故障组合时仍真实走 SDK 的首次请求和两次重试。用上游响应头指定 1ms 间隔，
      // 免去每组调用各自的随机退避。路由级超时和延迟用例继续使用原来的时钟及错误响应。
      return verdict[herb] === undefined
        ? new Response("{}", { status: 500, headers: { "retry-after-ms": "1" } })
        : ok(JSON.stringify({ confirmed: verdict[herb] }));
    }
    if (system.includes("只核对教材【使用注意】")) {
      const payload = JSON.parse(user);
      log.caution.push({ model: body.model, rows: payload.rows.map((row) => `${row.herbs.join("+")}:${row.condition}`) });
      return ok(JSON.stringify({ applies: payload.rows.filter((row) => row.herbs.some((herb) => cautioned.includes(herb)))
        .map((row) => ({ id: row.id, quote: "大便溏薄", mention: "便溏" })) }));
    }
    log.other.push(system.slice(0, 24));
    return new Response("{}", { status: 500 });
  };
}
async function runTopUp(env, proposals, verdict, cautioned, existing = []) {
  const log = { propose: 0, verify: [], caution: [], other: [] };
  const saved = globalThis.fetch;
  globalThis.fetch = topUpFetch(proposals, verdict, cautioned, log);
  try {
    // 每次用新的 prior 对象：会话按它归属，穷举的各次互不串。
    const result = await withEnv(env, () => fit.topUpModificationConditions(sentinel(basePrescription(existing)), { recordText, prior: structuredClone(prior), caseState }));
    return { result, log };
  } finally { globalThis.fetch = saved; }
}
const TOP_UP_ROWS = NEW_ROWS.map(({ trigger, herbName, dose, reason, symptomPathogenesis }) => ({ trigger, herbName, dose, reason, symptomPathogenesis }));
// 过不了编译判据的提名：条件不在病历、药已在方中。
const DEAD_ROWS = [
  { trigger: "胁肋胀痛", herbName: "香附", dose: "9g", reason: "疏肝理气" },
  { trigger: "口淡无味", herbName: "白术", dose: "9g", reason: "健脾" },
];

await check("B4 补位按需复核：24 种复核结论 × 使用注意命中，交付与全部复核逐字相同；提名两次照旧，复核与使用注意请求只少不多", async () => {
  const proposals = { first: [TOP_UP_ROWS[0], DEAD_ROWS[0], TOP_UP_ROWS[1], TOP_UP_ROWS[2]], second: [TOP_UP_ROWS[1], DEAD_ROWS[1], TOP_UP_ROWS[3]] };
  const names = TOP_UP_ROWS.map((row) => row.herbName);
  const dead = DEAD_ROWS.map((row) => row.herbName);
  const cautionable = names.filter((name) => caution.herbCautionTargets(modsOnly([{ trigger: "x", herbName: name }])).length > 0);
  const subsets = [[], ...cautionable.map((name) => [name]), cautionable];
  let combos = 0, eagerCalls = 0, lazyCalls = 0;
  for (const a of [true, false, undefined]) for (const b of [true, false]) for (const c of [true, false]) for (const d of [true, false]) for (const cautioned of subsets) {
    const verdict = { ...Object.fromEntries(names.map((name, index) => [name, [a, b, c, d][index]])), [dead[0]]: true, [dead[1]]: true };
    const eager = await runTopUp(V2_OFF, proposals, verdict, cautioned);
    const lazy = await runTopUp(V2_ON, proposals, verdict, cautioned);
    assert.equal(lazy.result, eager.result, `交付不同：${JSON.stringify({ verdict, cautioned })}`);
    assert.equal(eager.log.propose, 2);
    assert.equal(lazy.log.propose, 2, "两次提名照旧");
    if (a === undefined) {
      for (const { log } of [eager, lazy]) {
        assert.equal(log.verify.filter(herb => herb === names[0]).length, 3, "故障首项须走完两次重试");
      }
    }
    assert.ok(lazy.log.verify.length <= eager.log.verify.length && lazy.log.caution.length <= eager.log.caution.length, "请求只少不多");
    assert.ok(lazy.log.verify.every((herb) => !dead.includes(herb)), "过不了编译判据的提名不送复核");
    assert.ok(lazy.log.caution.every((call) => call.rows.every((row) => !dead.some((herb) => row.startsWith(`${herb}:`) || row.includes(`+${herb}`)))), "也不送使用注意核对");
    // 使用注意仍是两家各问。
    if (lazy.log.caution.length) assert.deepEqual(new Set(lazy.log.caution.map((call) => call.model)), new Set(["deepseek-flash", "qwen3.8-flash"]));
    const count = (log) => log.propose + log.verify.length + log.caution.length;
    eagerCalls += count(eager.log); lazyCalls += count(lazy.log);
    combos += 1;
  }
  assert.ok(lazyCalls < eagerCalls);
  if (REPORT) console.log(`    补位：${combos} 种组合，原来 ${eagerCalls} 次调用 → 按需 ${lazyCalls} 次（均值 ${(eagerCalls / combos).toFixed(2)} → ${(lazyCalls / combos).toFixed(2)}）`);
});

await check("B5 补位：提名全都过不了编译判据时不再发复核与使用注意请求；v1 调用不变", async () => {
  const proposals = { first: DEAD_ROWS, second: DEAD_ROWS };
  const verdict = Object.fromEntries(DEAD_ROWS.map((row) => [row.herbName, true]));
  const eager = await runTopUp(V2_OFF, proposals, verdict, []);
  const lazy = await runTopUp(V2_ON, proposals, verdict, []);
  assert.equal(lazy.result, eager.result);
  assert.ok(eager.log.verify.length >= 1, "原来照问");
  assert.deepEqual(lazy.log.verify, []);
  assert.deepEqual(lazy.log.caution, []);
  const v1 = await runTopUp(V1, proposals, verdict, []);
  assert.deepEqual(v1.log, eager.log, "v1 的调用序列与关掉减量的 v2 相同");
  assert.equal(v1.result, eager.result);
});

await check("B6 补位：主方那一批问过的条件，补位提名不再问（同一请求共用会话）", async () => {
  const log = { propose: 0, verify: [], caution: [], other: [] };
  const saved = globalThis.fetch;
  const proposals = { first: [TOP_UP_ROWS[0]], second: [TOP_UP_ROWS[0]] };
  globalThis.fetch = topUpFetch(proposals, { 陈皮: true }, [], log);
  try {
    await withEnv(V2_ON, async () => {
      const owner = structuredClone(prior);
      const withChenpiRow = sentinel(basePrescription([{ action: "加", trigger: "本例已见夜间多汗", herbName: "陈皮", doseOrHandling: "6g" }]));
      // 主方那一批（含一条已有的陈皮加味）先问过。
      await caution.herbCautionSessionFor(owner, recordText).check(withChenpiRow);
      const before = log.caution.length;
      assert.equal(before, 2, "两家各一次");
      await fit.topUpModificationConditions(sentinel(basePrescription()), { recordText, prior: owner, caseState });
      assert.equal(log.caution.length, before, "陈皮的条件已问过，不再问");
      assert.deepEqual(log.verify, ["陈皮"]);
    });
  } finally { globalThis.fetch = saved; }
});

// ---------------------------------------------------------------------------------------------
// C. 路由整链
// ---------------------------------------------------------------------------------------------
const { POST: prescribe } = await jiti.import("../src/app/api/diagnosis/prescribe/route.ts");
const { signDiagnoseReasoning, buildDiagnoseContractSignatureContext } = await lib("reasoning-contract-signature");
const { m03SafetyContractIssue } = await lib("diagnosis-stage-contract");
const { isSafetyRejection } = await lib("diagnosis-rejection-tiers");
const { withSafetyGate } = await lib("diagnosis-safety");

await check("C0 夹具：合成的已签名辨证结果过得了开方路由的复检（否则整链测不到开方）", async () => {
  assert.equal(m03SafetyContractIssue(prior, clinicalGroundingText(withSafetyGate(caseState)), isSafetyRejection) || "", "");
});

const TASKS = [
  ["main", (body) => body.stream === true],
  ["planner", (_b, system) => system.includes("门诊用药候选规划器")],
  ["acupoint", (_b, system) => system.includes("挑选回家自己按揉的保健穴位")],
  ["caution", (_b, system) => system.includes("只核对教材【使用注意】")],
  ["author", (_b, system) => system.includes("现在为这位患者写随证加减")],
  ["author_review", (_b, system) => system.includes("你是审方的中医主治医师")],
  ["author_recheck", (_b, system) => system.includes("审方医生认为下面这条随证加减有明确的错误")],
  ["fit", (_b, system) => system.includes("逐行核对随证加减")],
  ["fit_verify", (_b, system) => system.includes("有人认为下面这条随证加减不该留给本例")],
  ["topup", (_b, system) => system.includes("现在为本例补写随证加减")],
  ["topup_verify", (_b, system) => system.includes("下面这条随证加减针对本例病历里已有的一个表现")],
  ["revision", (_b, system) => system.includes("你在修一份中药候选处方里自相矛盾的几处文字")],
  ["cards", (_b, system) => system.includes("逐张核对治疗项目")],
];
const sse = (value) => new Response(
  `data: ${JSON.stringify({ choices: [{ delta: { content: JSON.stringify(value) } }] })}\n\n` +
  'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', { headers: { "Content-Type": "text/event-stream" } });

/**
 * 跑一次开方路由。scenario：
 *  mainRows：主生成自带的加减行；author：专写返回的新行（undefined = 专写不可用）；reviewFalse：复核说错的药；topUp：补位提名。
 */
async function runRoute(env, scenario) {
  const calls = [];
  const receipts = [];
  const supplementary = [];
  const topUpReceipts = [];
  const drafts = [];
  const mainPrompts = [];
  const authored = [];
  const adoption = channel("cdss.audit.model-adoption");
  const capture = (entry) => {
    if (entry.part === "prescribe") receipts.push(entry);
    if (entry.part === "authored_modifications") supplementary.push(entry);
    if (entry.part === "topup_modifications") topUpReceipts.push(entry);
  };
  adoption.subscribe(capture);
  const saved = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    if (typeof init?.body !== "string") return new Response(null, { status: 404 });
    const body = JSON.parse(init.body);
    const system = String(body.messages?.[0]?.content || "");
    const user = String(body.messages?.at(-1)?.content || "");
    const task = TASKS.find(([, match]) => match(body, system))?.[0] || `other:${system.slice(0, 18)}`;
    calls.push({ task, model: body.model, tokens: estimatePromptTokens(body.messages.map((message) => String(message.content || "")).join("\n")) });
    if (scenario.delays?.[task]) await new Promise((resolve) => setTimeout(resolve, scenario.delays[task]));
    if (task === "main") {
      mainPrompts.push(user);
      const proposal = structuredClone(wireProposal);
      proposal.modifications = structuredClone(scenario.mainRows || []);
      drafts.push(createHash("sha256").update(JSON.stringify(proposal)).digest("hex"));
      return sse(proposal);
    }
    if (task === "author") {
      if (!scenario.author) return new Response("{}", { status: scenario.authorError || 400 });
      const existing = JSON.parse(user).existing || [];
      const bodyText = JSON.stringify({ findings: scenario.author.map((row) => ({ text: row.trigger, coveredBy: "", kind: "accompany" })),
        keep: existing.map((row) => row.index), drop: [], rows: scenario.author });
      authored.push(createHash("sha256").update(bodyText).digest("hex"));
      return ok(bodyText);
    }
    if (task === "author_review") {
      const herb = JSON.parse(user).row.herb;
      return ok(JSON.stringify((scenario.reviewFalse || []).includes(herb) ? { why: "药症不符", confirmed: false } : { why: "对症", confirmed: true }));
    }
    if (task === "author_recheck") return ok(JSON.stringify({ check: "属实", confirmed: true }));
    if (task === "fit") return ok(JSON.stringify({ rows: [] }));
    if (task === "topup") return ok(JSON.stringify({ rows: scenario.topUp || [] }));
    if (task === "topup_verify") return ok(JSON.stringify({ confirmed: true }));
    if (task === "caution") {
      const payload = JSON.parse(user);
      return ok(JSON.stringify({ applies: payload.rows.filter((row) => (scenario.cautionApplies || []).includes(row.condition))
        .map((row) => ({ id: row.id, quote: "大便溏薄", mention: "便溏" })) }));
    }
    // 未参与减量的任务使用不可重试的失败，既不写入跨臂规划缓存，也不让无关任务的退避污染合批计时。
    return new Response("{}", { status: 400 });
  };
  try {
    return await withEnv(env, async () => {
      const state = { ...structuredClone(caseState), id: `synthetic-g7-m04-${scenario.name}` };
      const reasoningDiagnose = signDiagnoseReasoning(structuredClone(prior), buildDiagnoseContractSignatureContext(state));
      const started = Date.now();
      const response = await prescribe(new Request("http://localhost/api/diagnosis/prescribe", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ caseState: { ...state, reasoningDiagnose } }),
      }));
      const body = await response.text();
      assert.equal(response.status, 200, body.slice(0, 400));
      const content = body.trim().split("\n").map((line) => JSON.parse(line)).findLast((frame) => frame.content?.includes(START))?.content;
      assert.ok(content, `${scenario.name}: 没有结构化处方：${body.slice(0, 600)}`);
      await new Promise((resolve) => setTimeout(resolve, 50));
      const result = parse(content);
      assert.ok(drafts.length, "须实际走主生成");
      for (const prompt of mainPrompts) {
        if (env.CDSS_PIPELINE === "v2") {
          assert.match(prompt, /汤药服法写「(?:饭前空腹|空腹|饭后)?温服」，不另定或更改服药时间/u);
          assert.ok(!prompt.includes("按本方煎服法写饭前或饭后、温服"));
        } else {
          assert.ok(prompt.includes("按本方煎服法写饭前或饭后、温服"));
          assert.ok(!prompt.includes("不另定或更改服药时间"));
        }
      }
      assert.deepEqual(receipts, [{ part: "prescribe", digest: drafts[0] }], "采纳回执只记录原稿摘要，不能把补位或编译稿当主生成");
      const hash = row => createHash("sha256").update(JSON.stringify([row.trigger, row.herbName, row.dose, row.reason, row.symptomPathogenesis ?? ""])).digest("hex");
      const proposals = scenario.topUp || [];
      const proposalHash = createHash("sha256").update(JSON.stringify({ rows: proposals })).digest("hex");
      for (const receipt of topUpReceipts) {
        assert.equal(receipt.digest, proposalHash);
        assert.equal(receipt.fields.length, 1);
        assert.ok(proposals.some(row => hash(row) === receipt.fields[0]));
      }
      for (const source of proposals.filter(row => result.formula?.modifications?.some(mod => mod.herbName === row.herbName))) {
        assert.ok(topUpReceipts.some(entry => entry.fields.includes(hash(source))), "最终保留的补位行必须能回查原始回复");
      }
      if (!proposals.length) assert.equal(topUpReceipts.length, 0);
      for (const receipt of supplementary) {
        assert.ok(authored.includes(receipt.digest));
        assert.ok(receipt.fields.length && receipt.fields.every(id => scenario.author.some(row => hash(row) === id)));
      }
      if (scenario.author?.length && authored.length && !scenario.mainRows?.length &&
          result.formula?.modifications?.some(row => scenario.author.some(source => source.herbName === row.herbName))) {
        assert.ok(supplementary.length, "留下的专写行必须能回查原始回复");
      }
      const count = (task) => calls.filter((call) => call.task === task).length;
      return {
        ms: Date.now() - started, result, calls,
        counts: Object.fromEntries([...new Set(calls.map((call) => call.task))].sort().map((task) => [task, count(task)])),
        total: calls.length, tokens: calls.reduce((sum, call) => sum + call.tokens, 0),
      };
    });
  } finally { adoption.unsubscribe(capture); globalThis.fetch = saved; }
}
/** 交付内容里与本次请求时刻、编号无关的部分。 */
const delivered = (result) => ({
  candidates: result.formula.candidates.map(({ name, herbs, formulaAnalysis, decoction, applicable, notApplicable }) => ({ name, herbs, formulaAnalysis, decoction, applicable, notApplicable })),
  modifications: result.formula.modifications, modificationReview: result.formula.modificationReview,
  patentAndWestern: result.formula.patentAndWestern, nonPharma: result.nonPharma,
});
const mainRow = (row) => ({ trigger: row.trigger, herbName: row.herbName, actionType: "add", dose: row.dose, targetRef: "P1", reason: row.reason, symptomPathogenesis: row.symptomPathogenesis });
// expect：开着减量时这几类请求的次数（绝对口径，不靠两臂互比）。caution 2 = 一个请求、两家各一次。
const SCENARIOS = [
  // 最常见：主生成只带一条（或不带）加减 → 专写四条新行、都过复核。
  { name: "author-4-rows", mainRows: [], author: NEW_ROWS, topUp: [], expect: { caution: 2, author: 1, author_review: 2, topup: 0 } },
  { name: "author-1-existing", mainRows: [mainRow(NEW_ROWS[0])], author: NEW_ROWS.slice(1), topUp: [], expect: { caution: 2, author: 1, author_review: 1, topup: 0 } },
  // 专写第一条被复核与写作两家否掉：补问后面的备选。
  { name: "author-first-rejected", mainRows: [], author: NEW_ROWS, reviewFalse: [NEW_ROWS[0].herbName], topUp: [], expect: { caution: 2, author: 1, author_review: 3, author_recheck: 1, topup: 0 } },
  // 专写不可用 → 交回最后的补位。
  { name: "author-unavailable-topup", mainRows: [], author: undefined, topUp: TOP_UP_ROWS, expect: { author: 1, topup: 2, topup_verify: 3 } },
  // 模拟可重试的上游故障，物理调用包含初次请求和两次重试。
  { name: "author-retry-topup", mainRows: [], author: undefined, authorError: 500, topUp: TOP_UP_ROWS, expect: { author: 3, topup: 2, topup_verify: 3 } },
  // 专写没写出新行 → 补位。
  { name: "author-empty-topup", mainRows: [], author: [], topUp: [TOP_UP_ROWS[0], DEAD_ROWS[0], TOP_UP_ROWS[1], TOP_UP_ROWS[2], TOP_UP_ROWS[3]], expect: { author: 1, topup: 2, topup_verify: 3 } },
  // 主生成已有两个条件：不专写。
  { name: "main-2-conditions", mainRows: [mainRow(NEW_ROWS[0]), mainRow(NEW_ROWS[1])], author: NEW_ROWS, topUp: [], expect: { caution: 2, author: 0, author_review: 0, topup: 0 } },
  // 使用注意命中：主方白术的条件适用（只写提示），专写的陈皮被拦下。
  { name: "caution-hits", mainRows: [], author: NEW_ROWS, cautionApplies: ["阴虚内热", "内有实热"], topUp: [], expect: { caution: 2, author: 1 } },
];
const routeRows = [];
for (const scenario of SCENARIOS) {
  await check(`C ${scenario.name}：v2 开/关减量交付相同、调用不增；双模型的使用注意两家都问到`, async () => {
    const off = await runRoute(V2_OFF, scenario);
    const on = await runRoute(V2_ON, scenario);
    assert.deepEqual(delivered(on.result), delivered(off.result), "交付内容");
    assert.ok(on.total <= off.total, `调用数 ${off.total} → ${on.total}`);
    for (const [task, n] of Object.entries(on.counts)) assert.ok(n <= (off.counts[task] || 0), `${task}: ${off.counts[task] || 0} → ${n}`);
    for (const required of ["main", "planner", "caution"]) assert.ok(on.counts[required] >= 1, `${required} 仍在`);
    const cautionModels = new Set(on.calls.filter((call) => call.task === "caution").map((call) => call.model));
    assert.deepEqual(cautionModels, new Set(["deepseek-flash", "qwen3.8-flash"]), "使用注意两家各问");
    assert.equal(on.calls.filter((call) => call.task === "caution" && call.model === "deepseek-flash").length,
      on.calls.filter((call) => call.task === "caution" && call.model === "qwen3.8-flash").length, "两家次数相同");
    routeRows.push({ scenario: scenario.name, off, on });
    for (const [task, n] of Object.entries(scenario.expect || {})) assert.equal(on.counts[task] || 0, n, `开着减量时 ${task} 的次数（${JSON.stringify(on.counts)}）`);
    if (scenario.name === "caution-hits") {
      const herbs = on.result.formula.candidates[0].herbs;
      assert.ok(herbs.find((herb) => herb.name.includes("白术"))?.verificationReasons?.some((note) => note.includes("使用注意")), "主方命中只写提示、药照留");
      assert.ok(!on.result.formula.modifications.some((row) => row.herbName === "陈皮"), "新加味命中的不加");
    }
  });
}

await check("C v1 不受影响：调用序列与关掉减量的 v2 无关，开关对 v1 无作用", async () => {
  const scenario = SCENARIOS[0];
  const a = await runRoute(V1, scenario);
  const b = await runRoute({ CDSS_PIPELINE: "v1", CDSS_M04_V2_CALL_BUDGET: "off" }, scenario);
  assert.deepEqual(a.counts, b.counts);
  assert.deepEqual(delivered(a.result), delivered(b.result));
});

await check("C 合批不拖慢关键路径：专写回来之前主方那一批不发，专写一回来（有无新行）立即发", async () => {
  // 专写 300ms 回来、没有新行：主方那一批在专写回来时发出，而不是等满 5 秒。
  const slow = await runRoute(V2_ON, { name: "defer-release", mainRows: [], author: [], topUp: [], delays: { author: 300 } });
  assert.ok(slow.ms < 4_000, `整链 ${slow.ms}ms：没有等满合批时限`);
  // 专写不可用（请求失败）：同样立即放行。
  const failed = await runRoute(V2_ON, { name: "defer-release-failed", mainRows: [], author: undefined, topUp: [], delays: { author: 300 } });
  assert.ok(failed.ms < 4_000, `专写失败时整链 ${failed.ms}ms：没有等满合批时限`);
  assert.equal(failed.counts.caution, 2, "主方那一批照发");
  // 等待时长配成 0：主方那一批不等，交付相同。
  const noWait = await runRoute({ ...V2_ON, CDSS_M04_CAUTION_MERGE_WAIT_MS: "0" }, SCENARIOS[0]);
  const merged = await runRoute(V2_ON, SCENARIOS[0]);
  assert.deepEqual(delivered(noWait.result), delivered(merged.result));
  assert.ok(noWait.counts.caution >= merged.counts.caution, "不等时使用注意请求不会更少");
});

// 只在 --report 下输出、不作断言：按生产中位耗时给桩加延迟（专写 4.3 秒、复核 1 秒、使用注意 2.2 秒…），
// 看「主方那一批等专写合批」对整链耗时的影响。三种情形 × 关 / 开（等 5 秒）/ 开（不等，只做同条件复用）。
if (REPORT && (!ONLY || ONLY.includes("T"))) {
  const delays = { author: 4_300, author_review: 1_000, author_recheck: 1_000, caution: 2_200, fit: 1_500, topup: 1_500, topup_verify: 1_000, acupoint: 1_500 };
  // 新行没有教材使用注意条目的两味药（白扁豆、莲子）。
  const plainRows = [NEW_ROWS[2], { purpose: "uncovered", trigger: "夜间多汗", herbName: "莲子", dose: "10g", indication: "脾虚", reason: "补脾止泻", symptomPathogenesis: "脾虚不固" }];
  const timing = [
    { name: "新加味带教材条件（合批生效）", mainRows: [], author: NEW_ROWS.slice(0, 2), topUp: [] },
    { name: "新加味没有教材条件", mainRows: [], author: plainRows, topUp: [] },
    { name: "专写没有写出新行（随后补位）", mainRows: [], author: [], topUp: TOP_UP_ROWS.slice(0, 2) },
  ];
  console.log("\n耗时对照（合成桩加延迟，毫秒；不是生产实测）：");
  for (const scenario of timing) {
    const off = await runRoute(V2_OFF, { ...scenario, name: `t-off-${timing.indexOf(scenario)}`, delays });
    const on = await runRoute(V2_ON, { ...scenario, name: `t-on-${timing.indexOf(scenario)}`, delays });
    const noWait = await runRoute({ ...V2_ON, CDSS_M04_CAUTION_MERGE_WAIT_MS: "0" }, { ...scenario, name: `t-nowait-${timing.indexOf(scenario)}`, delays });
    console.log(`  ${scenario.name}: 关 ${off.ms}ms/${off.total}次 → 开 ${on.ms}ms/${on.total}次；开且不等 ${noWait.ms}ms/${noWait.total}次`);
  }
}
if (REPORT && routeRows.length) {
  console.log("\n路由整链（合成桩；token 为本仓 estimatePromptTokens 对请求正文的估计，不是供应商回执）：");
  for (const { scenario, off, on } of routeRows) {
    console.log(`  ${scenario}: 调用 ${off.total} → ${on.total}，输入 token 估计 ${off.tokens} → ${on.tokens}`);
    console.log(`    关 ${JSON.stringify(off.counts)}`);
    console.log(`    开 ${JSON.stringify(on.counts)}`);
  }
}
clearInterval(keepAlive);
if (failures) { console.error(`${failures} failed`); process.exit(1); }
console.log("test-rebuild-g7-m04-call-budget: all passed");
