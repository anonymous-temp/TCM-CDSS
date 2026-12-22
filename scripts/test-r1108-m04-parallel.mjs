// 第一〇八轮（2026-12-16）：开方首轮之后串行小任务的提前并行（CDSS_M04_FINAL_PARALLEL，缺省开；false 回到原串行）。
//
// 首轮之后原来三段串行：候选变换（加减专写、方义核对、使用注意核对…）→ 定稿通读 → 终表逐味功效。这一轮在候选变换开始时按
// 「变换不改通读、功效读的字段」预测交付前处方，把通读与功效的请求先发出；通读开始时再按真实的通读前处方预发一次功效请求。
// 只写小任务缓存，真正调用时发给模型的消息逐字相同才并入，不同照常现发。这里用路由整链（模型全部打桩、不外联）钉住：
//   P1 预测命中：开/关两臂交付内容逐字节相同，每类小任务收到的请求（完整请求体）逐字节相同、次数相同；
//   P2 通读改了方义（功效预发落空）：交付逐字节相同；关着时的请求全部原样出现，开着时只多出功效那一份；
//   P3 方义核对删了一句（通读、功效两份预发都落空）：交付逐字节相同；只多出通读与功效各一份；
//   P4 带延迟的桩：并行后整链墙钟时间下降（各小任务桩 300ms）；
//   P5 开关：缺省开、false 关；小任务缓存关着或定稿通读关着时不预发（请求与原串行完全相同，预测落空也不多发）。
// 用法：JITI_FS_CACHE=false node --max-old-space-size=1536 scripts/test-r1108-m04-parallel.mjs [--report]
import assert from "node:assert/strict";
import { createJiti } from "jiti";
import { wireFixture } from "./fixtures/r1064-m04/wire-fixture.mjs";

Object.assign(process.env, {
  NODE_ENV: "test",
  AI_TEXT_PROVIDER: "deepseek",
  OPENAI_API_KEY: "test-only",
  OPENAI_BASE_URL: "https://api.deepseek.com/v1",
  BAILIAN_QWEN_API_KEY: "test-only",
  PRIMARY_STRUCTURED_FALLBACK_MODEL: "qwen3.8-flash",
  PRIMARY_PRESCRIBE_MODEL: "deepseek-flash",
  PRIMARY_DIAGNOSE_MODEL: "deepseek-flash",
  CONTROLLED_TERMINOLOGY_MODEL: "deepseek-flash",
  REASONING_CONTRACT_SIGNING_KEY: "test-only-r1108-m04-signing-key-0123456789",
  CDSS_PIPELINE: "v1",
  CDSS_MODEL_CALL_MEMO: "false",
  CDSS_SMALL_TASK_MEMO: "true",
  CDSS_FINAL_CONSISTENCY_REVIEW: "on",
  CDSS_M04_FUNCTION_CHOICE: "true",
  CDSS_DELIVERY_GATES: "off",
  CDSS_CLINICAL_FACTS_BACKSTOP: "false",
  CDSS_DEFAULT_CUSTOMER_ID: "r1108-m04",
  CDSS_API_CLIENT_ID: "r1108-m04-client",
  CDSS_API_CUSTOMER_IDS: "r1108-m04",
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
delete process.env.CDSS_PREFETCH_FINAL_FUNCTIONS;
delete process.env.CDSS_M04_FINAL_PARALLEL;
const REPORT = process.argv.includes("--report");
const ONLY = process.argv.find((arg) => arg.startsWith("--only="))?.slice(7).split(",");
globalThis.fetch = async () => { throw new Error("unexpected network request"); };
for (const level of ["info", "warn"]) {
  const original = console[level].bind(console);
  console[level] = (...args) => {
    const tag = typeof args[0] === "string" && args[0].startsWith("[tcm-cdss:") ? args[0] : "";
    if (tag && !(process.env.R1108_SHOW || "").split(",").filter(Boolean).some((kind) => tag.startsWith(`[tcm-cdss:${kind}`))) return;
    original(...args);
  };
}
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
const TOUCHED = ["CDSS_MODEL_CALL_MEMO", "CDSS_MODEL_CALL_MEMO_PATH", "CDSS_M04_ROW_WARMUP", "CDSS_M04_FINAL_PARALLEL", "CDSS_SMALL_TASK_MEMO", "CDSS_FINAL_CONSISTENCY_REVIEW", "CDSS_PREFETCH_FINAL_FUNCTIONS", "CDSS_DRAFT_PAIR"];
async function withEnv(values, run) {
  const saved = Object.fromEntries(TOUCHED.map((key) => [key, process.env[key]]));
  Object.assign(process.env, values);
  try { return await run(); } finally {
    for (const key of TOUCHED) { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; }
  }
}
const SERIAL = { CDSS_M04_FINAL_PARALLEL: "false" };
const PARALLEL = { CDSS_M04_FINAL_PARALLEL: "true" };

const START = "<!-- DIAGNOSIS_JSON_START -->";
const END = "<!-- DIAGNOSIS_JSON_END -->";
const parse = (content) => JSON.parse(content.slice(content.lastIndexOf(START) + START.length, content.indexOf(END, content.lastIndexOf(START))));

const { ReasoningV2Schema, normalizeCaseStateInput } = await lib("diagnosis-types");
const { clinicalGroundingText } = await lib("diagnosis-safety");
const { resetSmallTaskMemoForTests } = await lib("small-task-memo.server");
const { resetModelCallMemoForTests } = await lib("model-call-memo.server");
const { m04FinalParallelEnabled } = await lib("m04-final-content-policy");

// 合成病例（与 test:rebuild-g7-m04-call-budget 同一份）：脾胃虚弱证，病历里有四个可作加减条件的伴随表现。
const { prior: wirePrior, proposal: wireProposal } = wireFixture(ReasoningV2Schema);
const caseState = normalizeCaseStateInput({
  id: "synthetic-r1108-m04", patient: { age: 42, sex: "男" },
  chiefComplaint: "食少便溏两周",
  symptoms: { presentHistory: "食少倦怠，大便溏薄，餐后腹胀，时有嗳气，口淡无味，夜间多汗。" },
  tongue: "舌淡白，苔薄白", pulse: "脉细弱", medicationHistory: "否认用药", allergyHistory: "否认过敏",
});
const evidence = { evidenceLevel: "model_inference", source: "本例四诊资料", confidence: "中" };
const prior = ReasoningV2Schema.parse({
  ...wirePrior,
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
const NEW_ROWS = [
  { purpose: "uncovered", trigger: "餐后腹胀", herbName: "陈皮", dose: "6g", indication: "脾胃气滞", reason: "理气健脾", symptomPathogenesis: "脾虚气滞" },
  { purpose: "uncovered", trigger: "时有嗳气", herbName: "砂仁", dose: "3g", indication: "脾胃气滞", reason: "行气和胃", symptomPathogenesis: "胃气上逆" },
];
// 方义核对场景（P3）用的首轮方义：多一句「茯苓泄肝火」，方义核对确定性核实后删掉这一句（变换改了通读读的方义）。
const CLAIM_ANALYSIS = "党参补脾益气以改善食少倦怠，白术燥湿、茯苓渗湿兼顾便溏，茯苓泄肝火，炙甘草补脾和胃。";

const { POST: prescribe } = await jiti.import("../src/app/api/diagnosis/prescribe/route.ts");
const { signDiagnoseReasoning, buildDiagnoseContractSignatureContext } = await lib("reasoning-contract-signature");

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
  ["claims", (_b, system) => system.includes("方义（方解）里药物功效说法的核对器")],
  ["review", (_b, system) => system.includes("在门诊辅助诊疗结果交给医生之前做最后一遍通读")],
  ["functions", (_b, system) => system.includes("逐味读病历、证候与方义中这一味的配伍分工")],
  ["cards", (_b, system) => system.includes("逐张核对治疗项目")],
  ["draft_choice", (_b, system) => system.includes("看同一份病历的两张处方")],
];
const ok = (content) => new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { headers: { "Content-Type": "application/json" } });
const sse = (value) => new Response(
  `data: ${JSON.stringify({ choices: [{ delta: { content: JSON.stringify(value) } }] })}\n\n` +
  'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', { headers: { "Content-Type": "text/event-stream" } });
/** 首轮分两段流出：先写到加减行，隔 pause 毫秒再写调护（P7）。 */
const sseInTwo = (value, pause) => {
  const text = JSON.stringify(value); const at = text.indexOf('"nonPharma"') + '"nonPharma"'.length; const encoder = new TextEncoder();
  const chunk = (content) => encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`);
  return new Response(new ReadableStream({ async start(controller) {
    controller.enqueue(chunk(text.slice(0, at))); await new Promise((resolve) => setTimeout(resolve, pause));
    controller.enqueue(chunk(text.slice(at))); controller.enqueue(encoder.encode('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n')); controller.close();
  } }), { headers: { "Content-Type": "text/event-stream" } });
};
const BASE_DELAY_MS = 15;
/** 第二稿：同一结构，佐药换成山药，前面多一个只供模型想的 compositionPlan。 */
const secondProposal = () => {
  const proposal = structuredClone(wireProposal);
  Object.assign(proposal.candidate.herbs[2], { name: "山药", function: "补脾养胃，止泻" });
  proposal.candidate.formulaAnalysis = "党参补脾益气以改善食少倦怠，白术燥湿、山药补脾止泻兼顾便溏，炙甘草补脾和胃。";
  return { compositionPlan: { manage: [{ finding: "大便溏薄", herbs: ["白术", "山药"], why: "健脾止泻" }], sameClass: "补气3", unused: "" }, ...proposal };
};

/**
 * 跑一次开方路由（同一病例、同一组桩回复）。scenario：
 *  reviewPatch：通读改方义（P2）；claim：首轮方义带一句错说法、方义核对报出（P3）；delays：各类任务的桩延迟（P4）。
 * 返回最终交付内容（最后一帧带结构化载荷的正文）、每类任务收到的完整请求体、墙钟耗时。
 */
async function runRoute(env, scenario = {}) {
  resetSmallTaskMemoForTests();
  resetModelCallMemoForTests();
  const requests = [];
  const saved = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    if (typeof init?.body !== "string") return new Response(null, { status: 404 });
    const body = JSON.parse(init.body);
    const system = String(body.messages?.[0]?.content || "");
    const user = String(body.messages?.at(-1)?.content || "");
    const task = TASKS.find(([, match]) => match(body, system))?.[0] || `other:${system.slice(0, 18)}`;
    requests.push({ task, body: init.body, at: Date.now() });
    // 每份请求至少 15ms（模拟网络往返）：桩若立即回复，整条流都在微任务里跑完，事件循环到交付之后才轮到预发（生产上有真实网络等待）。
    await new Promise((resolve) => setTimeout(resolve, scenario.delays?.[task] ?? BASE_DELAY_MS));
    if (task === "main") {
      const proposal = structuredClone(wireProposal);
      if (user.includes('"compositionPlan"')) {
        if (scenario.secondFails) return new Response("{}", { status: 500 });
        return sse(secondProposal());
      }
      if (scenario.firstBroken) return sse({ candidate: { name: "半截" } });
      if (scenario.claim) proposal.candidate.formulaAnalysis = CLAIM_ANALYSIS;
      return scenario.pause ? sseInTwo(proposal, scenario.pause) : sse(proposal);
    }
    if (task === "draft_choice") {
      // 第二稿的药味表里有山药：哪一位写着山药，哪一位就是第二稿。
      const secondAtA = user.indexOf("山药") < user.indexOf("【乙】");
      return ok(JSON.stringify({ 甲: {}, 乙: {}, better: (scenario.prefer === "second") === secondAtA ? "甲" : "乙" }));
    }
    if (task === "author") {
      const existing = JSON.parse(user).existing || [];
      return ok(JSON.stringify({ findings: NEW_ROWS.map((row) => ({ text: row.trigger, coveredBy: "", kind: "accompany" })),
        keep: existing.map((row) => row.index), drop: [], rows: NEW_ROWS }));
    }
    if (task === "author_review") return ok(JSON.stringify({ why: "对症", confirmed: true }));
    if (task === "author_recheck") return ok(JSON.stringify({ check: "属实", confirmed: true }));
    if (task === "fit") return ok(JSON.stringify({ rows: [] }));
    if (task === "topup") return ok(JSON.stringify({ rows: [] }));
    if (task === "topup_verify") return ok(JSON.stringify({ confirmed: true }));
    if (task === "caution") return ok(JSON.stringify({ applies: [] }));
    if (task === "claims") {
      const payload = JSON.parse(user);
      return ok(JSON.stringify({ claims: scenario.claim && payload.analysis.includes("茯苓泄肝火")
        ? [{ herb: "茯苓", clause: "茯苓泄肝火", claim: "泄肝火", reason: "茯苓无此功效" }] : [] }));
    }
    if (task === "review") {
      if (!scenario.reviewPatch) return ok(JSON.stringify({ review: [], patch: {} }));
      const draft = JSON.parse(user.slice(user.indexOf("【结果草稿 JSON】") + "【结果草稿 JSON】".length).trim());
      const analysis = `${draft.方义}诸药合用，共奏健脾益气之效。`;
      return ok(JSON.stringify({ review: [{ field: "方义", kind: "②", evidence: draft.方义.slice(0, 20), problem: "方义未总括" }], patch: { 方义: analysis } }));
    }
    if (task === "functions") {
      const payload = JSON.parse(user);
      const table = { 党参: "补脾益气", 白术: "健脾燥湿", 茯苓: "健脾渗湿", 炙甘草: "补脾和中" };
      return ok(JSON.stringify({ rows: payload.herbs.filter((herb) => table[herb.name]).map((herb) => ({ name: herb.name, function: table[herb.name] })) }));
    }
    // 其余任务（用药规划、穴位、治疗卡片…）两臂一律同样失败，不影响比较。
    return new Response("{}", { status: 400 });
  };
  try {
    return await withEnv(env, async () => {
      const state = { ...structuredClone(caseState), id: "synthetic-r1108-m04" };
      const base = structuredClone(prior);
      // 两稿只用在没有锁定成方、教材也没有代表方可承接的病例：证名换成只说功能失常的，教材就没有对应的行。
      if (scenario.unlocked) Object.assign(base.overview, { tcmDiseaseName: "泄泻", primarySyndrome: "脾胃不和证", recommendedFormulaDirection: "健脾化湿，辨证组方" });
      const reasoningDiagnose = signDiagnoseReasoning(base, buildDiagnoseContractSignatureContext(state));
      const started = Date.now();
      const response = await prescribe(new Request("http://localhost/api/diagnosis/prescribe", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ caseState: { ...state, reasoningDiagnose } }),
      }));
      const text = await response.text();
      const ms = Date.now() - started;
      assert.equal(response.status, 200, text.slice(0, 400));
      const content = text.trim().split("\n").map((line) => JSON.parse(line)).findLast((frame) => frame.content?.includes(START))?.content;
      assert.ok(content, `没有结构化处方：${text.slice(0, 600)}`);
      // 预发落空时那一份请求在交付之后才可能收尾；等它落地再统计请求。
      await new Promise((resolve) => setTimeout(resolve, 80 + Math.max(BASE_DELAY_MS, ...Object.values(scenario.delays || {}))));
      const byTask = {};
      for (const { task, body } of requests) (byTask[task] ||= []).push(body);
      for (const list of Object.values(byTask)) list.sort();
      return { content, result: parse(content), byTask, ms, requests };
    });
  } finally { globalThis.fetch = saved; }
}
/** 交付里与请求时刻有关的字段（签名时刻、请求编号）先抹掉；其余逐字节比较。 */
const VOLATILE = /"(?:signedAt|issuedAt|generatedAt|createdAt|updatedAt|timestamp|requestId|attemptId|reviewedAt|nonce)"\s*:\s*"[^"]*"/gu;
const stable = (content) => content.replace(VOLATILE, (match) => match.replace(/:\s*"[^"]*"$/u, ':"*"'));
const counts = (byTask) => Object.fromEntries(Object.entries(byTask).map(([task, list]) => [task, list.length]).sort());
/** a 的每份请求都原样出现在 b 里，返回 b 多出来的（按任务）。 */
function extraRequests(a, b) {
  const extra = {};
  for (const [task, list] of Object.entries(b)) {
    const left = [...(a[task] || [])];
    for (const body of list) {
      const at = left.indexOf(body);
      if (at >= 0) left.splice(at, 1); else (extra[task] ||= []).push(body);
    }
    assert.deepEqual(left, [], `关着时的 ${task} 请求在开着时没有原样出现`);
  }
  for (const task of Object.keys(a)) assert.ok(b[task], `开着时缺少 ${task} 请求`);
  return extra;
}

await check("P0 夹具：关着时整链确实走到定稿通读与逐味功效（各一份请求），功效写回了交付的药味", async () => {
  const serial = await runRoute(SERIAL);
  assert.equal(serial.byTask.review?.length, 1, JSON.stringify(counts(serial.byTask)));
  assert.equal(serial.byTask.functions?.length, 1, JSON.stringify(counts(serial.byTask)));
  assert.ok(serial.byTask.author?.length >= 1 && serial.byTask.claims?.length >= 1, "候选变换里的小任务都走到了");
  const herbs = serial.result.formula.candidates[0].herbs;
  assert.equal(herbs.find((herb) => herb.name === "党参")?.function, "补脾益气", "功效选择的结果确实写进了交付");
});

const firstAt = (run, task) => Math.min(...run.requests.filter((r) => r.task === task).map((r) => r.at));
const lastAt = (run, task) => Math.max(...run.requests.filter((r) => r.task === task).map((r) => r.at));
await check("P1 预测命中：开/关两臂交付逐字节相同；每类小任务的请求体逐字节相同、次数相同（预发与真正调用并成一份）", async () => {
  // 专写慢一点（200ms），候选变换期间有足够空档让预发先出去。
  const slowAuthor = { delays: { author: 200 } };
  const serial = await runRoute(SERIAL, slowAuthor);
  const parallel = await runRoute(PARALLEL, slowAuthor);
  // 开着时唯一的那份通读、功效请求是变换期间预发的（专写复核还没发出），真正调用并进了它；关着时要等变换结束。
  assert.ok(firstAt(parallel, "review") < firstAt(parallel, "author_review"), "开着时通读在变换期间预发");
  assert.ok(firstAt(parallel, "functions") < firstAt(parallel, "author_review"), "开着时功效在变换期间预发");
  assert.ok(firstAt(serial, "review") > lastAt(serial, "author_review"), "关着时通读在变换之后才发");
  assert.equal(stable(parallel.content), stable(serial.content), "交付内容");
  assert.deepEqual(counts(parallel.byTask), counts(serial.byTask), "各类请求次数");
  for (const [task, list] of Object.entries(serial.byTask)) assert.deepEqual(parallel.byTask[task], list, `${task} 请求体`);
});

await check("P2 通读改了方义（功效预发落空）：交付逐字节相同；关着时的请求全部原样出现，开着时只多一份功效请求", async () => {
  const serial = await runRoute(SERIAL, { reviewPatch: true });
  const parallel = await runRoute(PARALLEL, { reviewPatch: true });
  assert.match(serial.result.formula.candidates[0].formulaAnalysis, /诸药合用，共奏健脾益气之效/u, "夹具：通读的改动确实交付");
  assert.equal(stable(parallel.content), stable(serial.content), "交付内容");
  const extra = extraRequests(serial.byTask, parallel.byTask);
  assert.deepEqual(Object.keys(extra), ["functions"], `多出来的请求：${JSON.stringify(Object.keys(extra))}`);
  assert.equal(extra.functions.length, 1);
});

await check("P3 方义核对删了一句（通读、功效预发都落空）：交付逐字节相同；只多出通读与功效各一份", async () => {
  const serial = await runRoute(SERIAL, { claim: true, delays: { author: 200, review: 300 } });
  const parallel = await runRoute(PARALLEL, { claim: true, delays: { author: 200, review: 300 } });
  assert.ok(!serial.result.formula.candidates[0].formulaAnalysis.includes("泄肝火"), "夹具：方义核对确实删掉了那一句");
  assert.equal(stable(parallel.content), stable(serial.content), "交付内容");
  const extra = extraRequests(serial.byTask, parallel.byTask);
  assert.ok(firstAt(parallel, "review") < firstAt(parallel, "author_review"), "多出的那份通读是变换期间按预测发的");
  assert.deepEqual(Object.keys(extra).sort(), ["functions", "review"], `多出来的请求：${JSON.stringify(Object.keys(extra))}`);
  assert.equal(extra.review.length, 1);
  assert.equal(extra.functions.length, 1);
  // 变换期间的预测落空，但通读没改方义：通读开始时按真实的通读前处方预发的功效请求命中，与通读重叠（关着时要等通读答完 300ms）。
  const sentAt = (run, body) => run.requests.find((r) => r.task === "functions" && r.body === body).at;
  const realFunctions = serial.byTask.functions[0];
  assert.ok(sentAt(parallel, realFunctions) - lastAt(parallel, "review") < 200, "开着时功效与通读同时发出");
  assert.ok(sentAt(serial, realFunctions) - lastAt(serial, "review") >= 280, "关着时功效等通读答完才发");
});

const DELAYS = Object.fromEntries(["author", "author_review", "author_recheck", "fit", "fit_verify", "topup", "topup_verify", "caution", "claims", "review", "functions", "acupoint", "planner", "cards"].map((task) => [task, 300]));
const timing = [];
await check("P4 带延迟的桩（各小任务 300ms）：并行后整链墙钟时间下降至少 400ms，交付仍逐字节相同", async () => {
  // 两臂各跑两次取较快的一次，减少本机负载抖动。
  const best = async (env) => {
    const a = await runRoute(env, { delays: DELAYS });
    const b = await runRoute(env, { delays: DELAYS });
    return a.ms <= b.ms ? a : b;
  };
  const serial = await best(SERIAL);
  const parallel = await best(PARALLEL);
  timing.push({ serial: serial.ms, parallel: parallel.ms });
  // 并行确实发生在候选变换期间：开着时通读、功效请求在加减专写的复核发出之前就已发出；关着时通读要等复核答完（桩 300ms）之后才发。
  assert.ok(firstAt(parallel, "review") < firstAt(parallel, "author_review"), "开着时通读在变换期间就已发出");
  assert.ok(firstAt(parallel, "functions") < firstAt(parallel, "author_review"), "开着时功效在变换期间就已发出");
  assert.ok(firstAt(serial, "review") >= lastAt(serial, "author_review") + 250, "关着时通读在变换之后才发");
  assert.equal(stable(parallel.content), stable(serial.content), "交付内容");
  assert.deepEqual(counts(parallel.byTask), counts(serial.byTask), "各类请求次数");
  assert.ok(serial.ms - parallel.ms >= 400, `串行 ${serial.ms}ms → 并行 ${parallel.ms}ms`);
});

await check("P5 开关：缺省开、false 关；小任务缓存关着或定稿通读关着时不预发，请求与原串行逐字相同（预测落空也不多发）", async () => {
  assert.equal(m04FinalParallelEnabled({}), true, "缺省开");
  assert.equal(m04FinalParallelEnabled({ CDSS_M04_FINAL_PARALLEL: "false" }), false);
  assert.equal(m04FinalParallelEnabled({ CDSS_M04_FINAL_PARALLEL: "true" }), true);
  for (const [label, env] of [["小任务缓存关", { CDSS_SMALL_TASK_MEMO: "false" }], ["定稿通读关", { CDSS_FINAL_CONSISTENCY_REVIEW: "off" }]]) {
    const serial = await runRoute({ ...SERIAL, ...env }, { claim: true, reviewPatch: true });
    const parallel = await runRoute({ ...PARALLEL, ...env }, { claim: true, reviewPatch: true });
    assert.equal(stable(parallel.content), stable(serial.content), `${label}：交付内容`);
    assert.deepEqual(counts(parallel.byTask), counts(serial.byTask), `${label}：各类请求次数（${JSON.stringify(counts(parallel.byTask))}）`);
    for (const [task, list] of Object.entries(serial.byTask)) assert.deepEqual(parallel.byTask[task], list, `${label}：${task} 请求体`);
  }
});

await check("P7 首轮还在写调护时先发加减专写、方义核对、使用注意：正式执行并入同一份，交付与各类请求次数不变，专写提前约一个「写调护」的时间", async () => {
  const { mkdtempSync } = await import("node:fs"); const { tmpdir } = await import("node:os"); const { join } = await import("node:path");
  const memo = () => ({ ...PARALLEL, CDSS_MODEL_CALL_MEMO: "true", CDSS_MODEL_CALL_MEMO_PATH: mkdtempSync(join(tmpdir(), "r1110-row-")) });
  const slow = { pause: 700, delays: { author: 300 } };
  await runRoute({ ...memo(), CDSS_M04_ROW_WARMUP: "false" }, slow); // 先跑一遍，冷启动的加载与编译不算进下面的时间
  const before = await runRoute({ ...memo(), CDSS_M04_ROW_WARMUP: "false" }, slow);
  const warmed = await runRoute(memo(), slow);
  const gap = (run) => firstAt(run, "author") - firstAt(run, "main");
  assert.ok(gap(before) >= 650, `关着时专写等首轮写完（${gap(before)}ms）`);
  assert.ok(gap(warmed) <= gap(before) - 350, `开着时首轮写调护期间就发出（${gap(warmed)}ms / ${gap(before)}ms）`);
  assert.equal(stable(warmed.content), stable(before.content), "交付内容");
  assert.deepEqual(counts(warmed.byTask), counts(before.byTask), "各类请求次数");
  for (const [task, list] of Object.entries(before.byTask)) assert.deepEqual(warmed.byTask[task], list, `${task} 请求体`);
});

await check("P8 两稿选一（第一一四轮）：没有锁定成方时多写一稿；选中第二稿就交付第二稿、想法键不进结果；选中第一稿时交付与只写一稿逐字节相同", async () => {
  const PAIR = { CDSS_DRAFT_PAIR: "prescribe" };
  const names = (run) => run.result.formula.candidates[0].herbs.map((herb) => herb.name).join("、");
  const single = await runRoute({}, { unlocked: true });
  assert.equal(single.byTask.main.length, 1, "关着时只写一稿");
  assert.equal((await runRoute(PAIR, { prefer: "second" })).byTask.main.length, 1, "教材有代表方可承接时只写一稿");
  const second = await runRoute(PAIR, { unlocked: true, prefer: "second" });
  assert.equal(second.byTask.main.length, 2, JSON.stringify(counts(second.byTask)));
  assert.equal(second.byTask.draft_choice.length, 2, "正反两个次序各问一遍");
  assert.ok(names(second).includes("山药") && !names(second).includes("茯苓"), names(second));
  assert.doesNotMatch(second.content, /compositionPlan/u);
  const first = await runRoute(PAIR, { unlocked: true, prefer: "first" });
  assert.equal(stable(first.content), stable(single.content), "选中第一稿时与只写一稿相同");
});

await check("P9 第二稿没写成照用第一稿；第一稿不合结构时直接用第二稿，不再走重生成", async () => {
  const PAIR = { CDSS_DRAFT_PAIR: "prescribe" };
  const names = (run) => run.result.formula.candidates[0].herbs.map((herb) => herb.name).join("、");
  const single = await runRoute({}, { unlocked: true });
  const failed = await runRoute(PAIR, { unlocked: true, prefer: "second", secondFails: true });
  assert.equal(stable(failed.content), stable(single.content));
  assert.equal(failed.byTask.draft_choice, undefined, "没有第二稿就不问");
  const rescued = await runRoute(PAIR, { unlocked: true, prefer: "first", firstBroken: true });
  assert.ok(names(rescued).includes("山药"), names(rescued));
  assert.equal(rescued.byTask.main.length, 2, "没有第三次整份生成");
  assert.equal(Object.keys(rescued.byTask).filter((task) => task.startsWith("other:")).length, Object.keys(single.byTask).filter((task) => task.startsWith("other:")).length);
});

await check("P6 通读预热函数本身：小任务缓存关着时一份请求也不发；开着时发一份，随后同样输入的真正通读不再发请求、拿到同一结论", async () => {
  const { warmFinalConsistencyReview, finalConsistencyReview } = await lib("final-consistency-review.server");
  const reasoning = { stage: "prescribe", formula: { candidates: [{ name: "四君子汤", herbs: [{ name: "党参", dose: "12g", role: "君", function: "补脾益气" }],
    formulaAnalysis: "党参补脾益气。" }], patentAndWestern: [] } };
  const context = { recordText: clinicalGroundingText(caseState), redFlag: false, prior, timeoutMs: 5_000 };
  const saved = globalThis.fetch;
  const sent = [];
  globalThis.fetch = async (_url, init) => {
    sent.push(init.body);
    await new Promise((resolve) => setTimeout(resolve, 60));
    return ok(JSON.stringify({ review: [{ field: "方义", kind: "②", evidence: "党参补脾益气", problem: "未总括" }], patch: { 方义: "党参补脾益气，为君。" } }));
  };
  try {
    await withEnv({ CDSS_SMALL_TASK_MEMO: "false" }, async () => {
      resetSmallTaskMemoForTests();
      warmFinalConsistencyReview("prescribe", reasoning, context);
      await new Promise((resolve) => setTimeout(resolve, 80));
      assert.equal(sent.length, 0, "缓存关着时预热不发");
    });
    resetSmallTaskMemoForTests();
    warmFinalConsistencyReview("prescribe", reasoning, context);
    await new Promise((resolve) => setTimeout(resolve, 10)); // 桩 60ms 才回复：此时预热那一份仍在途
    assert.equal(sent.length, 1, "预热发出一份");
    const result = await finalConsistencyReview("prescribe", reasoning, context);
    assert.equal(sent.length, 1, "真正通读并入了预热那一份");
    assert.equal(result?.reasoning.formula.candidates[0].formulaAnalysis, "党参补脾益气，为君。", "拿到的是同一结论");
  } finally { globalThis.fetch = saved; resetSmallTaskMemoForTests(); }
});

// 只在 --report 下输出、不作断言：按生产中位耗时的 1/10 给桩加延迟（专写 340、复核 100、使用注意 220、方义核对 200、
// 加减核对 150、通读 450、功效 320ms），看三段串行改提前并行后的整链耗时。
if (REPORT && (!ONLY || ONLY.includes("T"))) {
  const scaled = { author: 340, author_review: 100, author_recheck: 100, caution: 220, claims: 200, fit: 150, fit_verify: 100, topup: 150, topup_verify: 100, review: 450, functions: 320 };
  const serial = await runRoute(SERIAL, { delays: scaled });
  const parallel = await runRoute(PARALLEL, { delays: scaled });
  const missed = await runRoute(PARALLEL, { delays: scaled, reviewPatch: true });
  const missedSerial = await runRoute(SERIAL, { delays: scaled, reviewPatch: true });
  console.log(`\n按生产中位耗时 1/10 缩放的桩：命中 串行 ${serial.ms}ms → 并行 ${parallel.ms}ms；通读改方义（功效预发落空）串行 ${missedSerial.ms}ms → 并行 ${missed.ms}ms`);
}
if (REPORT && timing.length) console.log(`\n墙钟耗时（合成桩，各小任务 300ms；不是生产实测）：串行 ${timing[0].serial}ms → 并行 ${timing[0].parallel}ms`);
clearInterval(keepAlive);
if (failures) { console.error(`${failures} failed`); process.exit(1); }
console.log("test-r1108-m04-parallel: all passed");
