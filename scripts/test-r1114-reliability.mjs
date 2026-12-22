// 第一一四轮（2026-12-22）可靠性三项。模型端点一律用本进程内的 fetch 桩，不发网络请求。
//
//   D1 共用的事实抽取不绑任何调用方的取消信号：第一个请求断开时，并入的请求仍拿到完成的筛查，结果照常进缓存；
//      各调用方按自己的信号各自离开；早到红旗段回调只给还在场的发起方。
//   D2 事实抽取实际尝试过但没做完（超时、无效、模型不可用）时，追问/辨证/开方的阶段结果不复用；
//      追问用早到红旗段先出题、整份事后才失败的，也在事后撤掉留存；红旗病例有意跳过抽取的照常。
//   D3 读不懂的 JSON 不记忆：模型调用记忆（仅非主生成的 json_object 请求）与各小任务的进程内缓存；合法的空结果照常存。

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";
import { wireFixture } from "./fixtures/r1064-m04/wire-fixture.mjs";

const tenant = "r1114-clinic";
Object.assign(process.env, {
  NODE_ENV: "test",
  CDSS_REQUIRE_API_AUTH: "true", CDSS_API_TOKEN: "synthetic-r1114-access-token",
  CDSS_API_CLIENT_ID: "r1114-client", CDSS_API_CUSTOMER_IDS: tenant, CDSS_DEFAULT_CUSTOMER_ID: tenant,
  CDSS_CUSTOMER_ID: tenant, CDSS_CUSTOMER_JIT_ENABLED: "false",
  CDSS_REQUEST_ARCHIVE: "false",
  CASE_SNAPSHOT_ENCRYPTION_KEY: "synthetic-r1114-snapshot-key-0123456789",
  REASONING_CONTRACT_SIGNING_KEY: "synthetic-r1114-reasoning-key-at-least-32-characters",
  AI_TEXT_PROVIDER: "openai-compatible",
  OPENAI_API_KEY: "synthetic-key", OPENAI_BASE_URL: "https://models.invalid/v1", OPENAI_MODEL: "deepseek-flash",
  BAILIAN_QWEN_API_KEY: "synthetic-key", BAILIAN_QWEN_BASE_URL: "https://bailian.invalid/v1",
  CDSS_TEXT_MODEL_ALLOWED_HOSTS: "models.invalid,bailian.invalid",
  // 事实抽取用单独的模型名，桩按模型名认出它。
  CLINICAL_FACTS_MODEL: "qwen3.8-max",
  CDSS_DECISION_MODEL: "off", CDSS_WEB_SEARCH: "false", CDSS_MODEL_CALL_MEMO: "false",
  CDSS_M02_PRECOMPUTE_NO_ANSWER: "false", CDSS_FOLLOWUP_MEMORY: "false", CDSS_M02_PROCEED_WHEN_SETTLED: "true",
  CDSS_LINEAGE_ENTRIES: "off", CDSS_M05_PREFETCH: "false",
});
for (const key of ["CDSS_STAGE_RESULT_STORE_PATH", "CDSS_MODEL_CALL_MEMO_PATH", "CDSS_STAGE_RESULT_REUSE", "CDSS_CLINICAL_FACTS_BACKSTOP"]) delete process.env[key];

const jiti = createJiti(import.meta.url, {
  alias: {
    "@": `${process.cwd()}/src`,
    "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js`,
  },
});

let cases = 0;
const check = async (name, run) => {
  cases += 1;
  try {
    await quiet(run);
  } catch (error) {
    process.stderr.write(`✗ ${name}\n  ${error instanceof Error ? error.stack || error.message : String(error)}\n`);
    process.exitCode = 1;
  }
};
const logs = [];
async function quiet(run) {
  const saved = [console.warn, console.info, console.error];
  console.warn = console.error = () => {};
  console.info = (...args) => logs.push(args);
  try { return await run(); } finally { [console.warn, console.info, console.error] = saved; }
}
const telemetry = (name) => logs.filter((args) => args[0] === `[tcm-cdss:telemetry] ${name}`).map((args) => args[1]);
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const within = (promise, ms = 1500) => Promise.race([promise, delay(ms).then(() => "未在时限内返回")]);
async function waitFor(condition, what, ms = 3000) {
  const deadline = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`等不到：${what}`);
    await delay(5);
  }
}

const runtime = await jiti.import("../src/lib/clinical-facts-runtime.ts");
const coalesce = await jiti.import("../src/lib/stage-result-coalescing.server.ts");
const memo = await jiti.import("../src/lib/model-call-memo.server.ts");
const small = await jiti.import("../src/lib/small-task-memo.server.ts");

// ── fetch 桩 ─────────────────────────────────────────────────────────────────
const json = (content, status = 200) => new Response(status === 200
  ? JSON.stringify({ choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })
  : JSON.stringify({ error: { message: "synthetic failure" } }), { status, headers: { "content-type": "application/json" } });
const frame = (value) => `data: ${JSON.stringify(value)}\n\n`;
const sse = (content) => new Response(
  frame({ choices: [{ index: 0, delta: { content } }] }) + frame({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] }) + "data: [DONE]\n\n",
  { status: 200, headers: { "content-type": "text/event-stream" } });
const reply = (body, content) => (body.stream ? sse(content) : json(content));

const facts = { calls: 0, signals: [], handler: (body) => reply(body, calmFacts) };
let otherHandler = (body) => reply(body, "{}");
let otherCalls = 0;
globalThis.fetch = async (_input, init) => {
  if (typeof init?.body !== "string") return new Response(null, { status: 404 });
  const body = JSON.parse(init.body);
  if (body.model === "qwen3.8-max") {
    facts.calls += 1;
    facts.signals.push(init.signal);
    return facts.handler(body, facts.calls, init);
  }
  otherCalls += 1;
  return otherHandler(body, init);
};

const calmFacts = JSON.stringify({
  disposition: { setting: "outpatient_ok", mustNotMiss: [], rationale: "无时间敏感危险" },
  redFlags: [],
  affirmedSymptoms: [{ term: "胃痛", quote: "胃脘胀痛" }],
  encounterScope: { status: "active_current_target", quote: "胃脘胀痛3天" },
});
const calmCase = (tag) => ({
  id: `r1114-${tag}`, customerId: tenant, chiefComplaint: "胃脘胀痛3天", patient: { sex: "女", age: 40 },
  symptoms: { 现病史: `3天前进食后出现胃脘胀痛，嗳气。（病例${tag}）` }, conversation: [], phase: "question",
  questionRounds: 0, maxQuestionRounds: 1,
});
const resetAll = () => {
  runtime.resetClinicalFactsServerCache();
  coalesce.resetStageResultCacheForTests();
  memo.resetModelCallMemoForTests();
  small.resetSmallTaskMemoForTests();
  facts.calls = 0;
  facts.signals = [];
  facts.handler = (body) => reply(body, calmFacts);
  otherHandler = (body) => reply(body, "{}");
  otherCalls = 0;
  logs.length = 0;
};
/** 抽取请求停在半路，放行后返回给定回答。 */
function heldFacts(answer = calmFacts) {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  facts.handler = async (body, _n, init) => {
    await gate;
    if (init.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    return reply(body, answer);
  };
  return release;
}

// ── D1 ───────────────────────────────────────────────────────────────────────
await check("1.1 发起方断开：它立刻拿到 aborted，抽取不被掐、并入方拿到完成的结果", async () => {
  resetAll();
  const release = heldFacts();
  const controller = new AbortController();
  const origin = runtime.maybeAttachClinicalFactsBackstop(calmCase("a1"), undefined, controller.signal);
  await waitFor(() => facts.calls === 1, "抽取请求发出");
  const joiner = runtime.maybeAttachClinicalFactsBackstop(calmCase("a1"));
  await delay(20);
  controller.abort();
  const left = await within(origin);
  assert.notEqual(left, "未在时限内返回", "发起方自己断开后应立刻返回，不等抽取");
  assert.equal(left.clinicalFacts.semanticStatus, "unavailable");
  assert.equal(left.clinicalFacts.unavailableReason, "aborted");
  assert.equal(left.clinicalFacts.resultSource, "failure");
  assert.ok(left.clinicalFacts.sourceFingerprint);
  assert.equal(facts.signals[0].aborted, false, "共享抽取请求的信号不能随发起方中止");
  release();
  const joined = await joiner;
  assert.equal(joined.clinicalFacts.semanticStatus, "checked");
  assert.equal(facts.calls, 1, "并入方不另发");
});

await check("1.2 发起方走开后，抽取结果照常进缓存", async () => {
  resetAll();
  const release = heldFacts();
  const controller = new AbortController();
  const origin = runtime.maybeAttachClinicalFactsBackstop(calmCase("a2"), undefined, controller.signal);
  await waitFor(() => facts.calls === 1, "抽取请求发出");
  controller.abort();
  assert.notEqual(await within(origin), "未在时限内返回");
  release();
  await waitFor(() => runtime.clinicalFactsServerCacheSize() === 1, "缓存写入");
  const next = await runtime.maybeAttachClinicalFactsBackstop(calmCase("a2"));
  assert.equal(next.clinicalFacts.resultSource, "cache");
  assert.equal(next.clinicalFacts.semanticStatus, "checked");
  assert.equal(facts.calls, 1);
});

await check("1.3 并入方断开：它立刻离开，发起方照常拿到结果", async () => {
  resetAll();
  const release = heldFacts();
  const origin = runtime.maybeAttachClinicalFactsBackstop(calmCase("a3"));
  await waitFor(() => facts.calls === 1, "抽取请求发出");
  const controller = new AbortController();
  const joiner = runtime.maybeAttachClinicalFactsBackstop(calmCase("a3"), undefined, controller.signal);
  await delay(20);
  controller.abort();
  const left = await within(joiner);
  assert.notEqual(left, "未在时限内返回", "并入方自己断开后应立刻返回");
  assert.equal(left.clinicalFacts.unavailableReason, "aborted");
  release();
  assert.equal((await origin).clinicalFacts.semanticStatus, "checked");
});

await check("1.4 进来时已经断开：不发任何模型请求", async () => {
  resetAll();
  const controller = new AbortController();
  controller.abort();
  const result = await runtime.maybeAttachClinicalFactsBackstop(calmCase("a4"), undefined, controller.signal);
  assert.equal(result.clinicalFacts.unavailableReason, "aborted");
  await delay(50);
  assert.equal(facts.calls, 0);
  assert.equal(otherCalls, 0, "红旗判别小任务也不发");
});

/** 流式抽取：红旗段与后两段分开放行。 */
function heldStreamingFacts() {
  const split = calmFacts.indexOf('"affirmedSymptoms":') + '"affirmedSymptoms":'.length;
  const gates = [0, 1].map(() => { let open; const wait = new Promise((resolve) => { open = resolve; }); return { open, wait }; });
  const encoder = new TextEncoder();
  let fail = false;
  facts.handler = (body, n) => {
    // 流中途断掉后应用层会重试一次，重试直接给失败。
    if (n > 1) return json("", 400);
    return new Response(new ReadableStream({
      async start(controller) {
        await gates[0].wait;
        controller.enqueue(encoder.encode(frame({ choices: [{ index: 0, delta: { content: calmFacts.slice(0, split) } }] })));
        await gates[1].wait;
        if (fail) return controller.error(new Error("synthetic stream failure"));
        controller.enqueue(encoder.encode(frame({ choices: [{ index: 0, delta: { content: calmFacts.slice(split) } }] })));
        controller.enqueue(encoder.encode(frame({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] }) + "data: [DONE]\n\n"));
        controller.close();
      },
    }), { status: 200, headers: { "content-type": "text/event-stream" } });
  };
  return { emitRedFlags: gates[0].open, finish: () => gates[1].open(), failRest: () => { fail = true; gates[1].open(); } };
}

await check("1.5 早到红旗段回调：在场时回调一次，发起方断开后不回调", async () => {
  for (const aborted of [false, true]) {
    resetAll();
    const stream = heldStreamingFacts();
    const controller = new AbortController();
    const seen = [];
    const origin = runtime.maybeAttachClinicalFactsBackstop(calmCase(`a5-${aborted}`), undefined, controller.signal, {
      onEarlyRedFlags: (state) => seen.push(state),
    });
    await waitFor(() => facts.calls === 1, "抽取请求发出");
    if (aborted) { controller.abort(); await origin; }
    stream.emitRedFlags();
    await delay(100);
    stream.finish();
    await waitFor(() => runtime.clinicalFactsServerCacheSize() === 1, "整份写完进缓存");
    assert.equal(seen.length, aborted ? 0 : 1, aborted ? "断开后仍被回调" : "夹具应能触发早到回调");
  }
});

await check("1.6 共享抽取失败时并入方拿同一份结果、不另发", async () => {
  resetAll();
  facts.handler = async () => { await delay(50); return json("", 400); };
  const origin = runtime.maybeAttachClinicalFactsBackstop(calmCase("a6"));
  await waitFor(() => facts.calls >= 1, "抽取请求发出");
  const joiner = runtime.maybeAttachClinicalFactsBackstop(calmCase("a6"));
  const [first, second] = await Promise.all([origin, joiner]);
  assert.equal(first.clinicalFacts.unavailableReason, "model_error");
  assert.equal(second.clinicalFacts.unavailableReason, "model_error");
  assert.equal(facts.calls, 2, "一次计算、应用层重试一次");
});

await check("1.7 注入抽取函数的非共享路径仍随调用方信号中止", async () => {
  resetAll();
  const controller = new AbortController();
  let seen;
  await runtime.maybeAttachClinicalFactsBackstop(calmCase("a7"), async (_s, _u, signal) => {
    seen = signal;
    return calmFacts;
  }, controller.signal);
  controller.abort();
  assert.equal(seen.aborted, true);
});

// ── D2 ───────────────────────────────────────────────────────────────────────
await check("2.1 判据：做过但没做完才算；主动关闭、完成、没有都不算", () => {
  const incomplete = runtime.clinicalFactsScreenIncomplete;
  for (const reason of ["timeout", "invalid_output", "model_error", "aborted", "signing_unavailable"]) {
    assert.equal(incomplete({ redFlags: [], semanticStatus: "unavailable", unavailableReason: reason }), true, reason);
  }
  assert.equal(incomplete({ redFlags: [], semanticStatus: "unavailable", unavailableReason: "disabled" }), false);
  assert.equal(incomplete({ redFlags: [], semanticStatus: "checked" }), false);
  assert.equal(incomplete(undefined), false);
});

const api = (route, caseState) => new Request(`http://localhost/api/diagnosis/${route}`, {
  method: "POST",
  headers: { "content-type": "application/json", "x-cdss-api-token": process.env.CDSS_API_TOKEN, "x-cdss-customer-id": tenant },
  body: JSON.stringify({ caseState }),
});
const redFlagCase = (tag) => ({
  id: `r1114-rf-${tag}`, chiefComplaint: "呕血1小时", patient: { sex: "男", age: 55 },
  symptoms: { 现病史: `1小时前呕吐鲜血约200ml，伴头晕、心慌。（病例${tag}）` }, conversation: [], phase: "question",
  questionRounds: 0, maxQuestionRounds: 1,
});
const factsForRedFlag = JSON.stringify({
  disposition: { setting: "outpatient_ok", mustNotMiss: [], rationale: "无" },
  redFlags: [],
  affirmedSymptoms: [{ term: "呕血", quote: "呕吐鲜血约200ml" }],
  encounterScope: { status: "active_current_target", quote: "呕血1小时" },
});
const safety = await jiti.import("../src/lib/diagnosis-safety.ts");
const types = await jiti.import("../src/lib/diagnosis-types.ts");
await check("2.0 夹具：红旗病例确实被确定性层判红旗", () => {
  assert.equal(safety.evaluateSafetyGate(types.normalizeCaseStateInput(redFlagCase("self"))).status, "red_flag");
});
const questionRoute = await jiti.import("../src/app/api/diagnosis/question/route.ts");
async function withReuse(run) {
  process.env.CDSS_STAGE_RESULT_REUSE = "true";
  try { return await run(); } finally { delete process.env.CDSS_STAGE_RESULT_REUSE; }
}
const ask = async (caseState) => {
  const response = await questionRoute.POST(api("question", caseState));
  assert.equal(response.status, 200);
  await response.text();
  return response.headers.get("x-cdss-stage-result");
};

await check("2.2 追问：抽取失败的那次不复用，下一次重新抽取；抽取完成的照常复用（对照）", () => withReuse(async () => {
  for (const ok of [false, true]) {
    resetAll();
    facts.handler = (body) => (ok ? reply(body, factsForRedFlag) : json("", 400));
    assert.equal(await ask(redFlagCase(`q-${ok}`)), null);
    await delay(50);
    const before = facts.calls;
    const second = await ask(redFlagCase(`q-${ok}`));
    if (ok) {
      assert.equal(second, "reused", "对照：抽取完成应复用");
      assert.equal(facts.calls, before);
    } else {
      assert.equal(second, null, "抽取失败的结果被复用了");
      assert.ok(facts.calls > before, "应重新抽取");
      assert.deepEqual(telemetry("stage_result_facts_incomplete")[0], { stage: "question", reason: "model_error" });
    }
  }
}));

await check("2.3 追问：早到红旗段先出题，整份事后失败——题照常即时交付，但不留存", () => withReuse(async () => {
  for (const fail of [true, false]) {
    resetAll();
    const split = factsForRedFlag.indexOf('"affirmedSymptoms":') + '"affirmedSymptoms":'.length;
    let finish;
    const gate = new Promise((resolve) => { finish = resolve; });
    const encoder = new TextEncoder();
    facts.handler = (body, n) => {
      if (n > 1) return json("", 400);
      return new Response(new ReadableStream({
        async start(controller) {
          controller.enqueue(encoder.encode(frame({ choices: [{ index: 0, delta: { content: factsForRedFlag.slice(0, split) } }] })));
          await gate;
          if (fail) return controller.error(new Error("synthetic stream failure"));
          controller.enqueue(encoder.encode(frame({ choices: [{ index: 0, delta: { content: factsForRedFlag.slice(split) } }] })));
          controller.enqueue(encoder.encode(frame({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] }) + "data: [DONE]\n\n"));
          controller.close();
        },
      }), { status: 200, headers: { "content-type": "text/event-stream" } });
    };
    const first = await within(ask(redFlagCase(`early-${fail}`)));
    assert.equal(first, null, "整份事实没回来也应即时交付");
    finish();
    await delay(150);
    const second = await ask(redFlagCase(`early-${fail}`));
    assert.equal(second, fail ? null : "reused", fail ? "整份事后失败的题被复用了" : "对照：整份成功应复用");
  }
}));

// 请求自带的失败快照（带本租户绑定哈希，才过得了入口）：红旗病例有意跳过抽取，不能被它当成「这次没做完」。
const staleSnapshot = {
  redFlags: [], semanticStatus: "unavailable", resultSource: "failure", unavailableReason: "timeout",
  customerBindingHash: createHash("sha256").update(`${process.env.CDSS_API_CLIENT_ID}\0${tenant}`).digest("hex"),
};
const diagnoseRoute = await jiti.import("../src/app/api/diagnosis/diagnose/route.ts");
const prescribeRoute = await jiti.import("../src/app/api/diagnosis/prescribe/route.ts");
const factsIncompleteStages = () => telemetry("stage_result_facts_incomplete").map((item) => item.stage);
const drain = async (response) => { await response.text(); await delay(20); };

await check("2.4 辨证路由：抽取失败会标记；红旗病例有意跳过抽取时不标记（即使请求带着失败快照）", async () => {
  resetAll();
  facts.handler = () => json("", 400);
  otherHandler = () => json("", 400);
  await drain(await diagnoseRoute.POST(api("diagnose", { ...calmCase("d1"), phase: "diagnose" })));
  assert.deepEqual(factsIncompleteStages(), ["diagnose"]);
  logs.length = 0;
  await drain(await diagnoseRoute.POST(api("diagnose", {
    ...redFlagCase("d2"), phase: "diagnose", clinicalFacts: staleSnapshot,
  })));
  assert.deepEqual(factsIncompleteStages(), []);
});

const signatures = await jiti.import("../src/lib/reasoning-contract-signature.ts");
const { ReasoningV2Schema } = await jiti.import("../src/lib/diagnosis-types.ts");
// 一份可签名、非有限结论的 M03（与其他开方路由套件共用同一个合成夹具）。
const wire = wireFixture(ReasoningV2Schema).prior;
const evidence = { evidenceLevel: "model_inference", source: "本例四诊资料", confidence: "中" };
const m03 = ReasoningV2Schema.parse({
  ...wire, formula: null,
  overview: { ...wire.overview, tcmDiseaseName: "胃痛", primarySyndromeResolution: "resolved",
    primarySyndromeBasis: ["胃脘胀痛", "嗳气"], tcmDiagnosticRationale: "胃脘胀痛，嗳气，合参属胃气不和证。", evidence },
  pathogenesis: { ...wire.pathogenesis, summary: "胃失和降" },
  westernDiagnosis: { primary: { name: "消化不良", status: "考虑", confidence: "中", supportingFacts: ["胃脘胀痛"],
    clinicalRationale: "胃脘胀痛3天，考虑消化不良。", limitations: [], suggestedChecks: [], evidence }, differentials: [] },
  management: { followupSafetyNet: "如症状持续或加重及时复诊。" },
});
await check("2.5 开方路由：抽取失败会标记；红旗病例有意跳过抽取时不标记", async () => {
  const state = { ...calmCase("m04"), tongue: "舌淡红，苔薄白", pulse: "脉弦", phase: "prescribe", questionRounds: 1 };
  for (const red of [false, true]) {
    resetAll();
    facts.handler = () => json("", 400);
    otherHandler = () => json("", 400);
    const record = red ? { ...redFlagCase("m04"), phase: "prescribe", questionRounds: 1, clinicalFacts: staleSnapshot } : state;
    const reasoningDiagnose = signatures.signDiagnoseReasoning(structuredClone(m03), signatures.buildDiagnoseContractSignatureContext(record));
    const response = await prescribeRoute.POST(api("prescribe", { ...record, reasoningDiagnose }));
    assert.equal(response.status, 200);
    await drain(response);
    assert.deepEqual(factsIncompleteStages(), red ? [] : ["prescribe"], red ? "红旗病例不该标记" : "开方路由没有标记");
  }
});

const outcomes = await jiti.import("../src/lib/stage-generation-outcome.server.ts");
const coalescing = await jiti.import("../src/lib/stage-result-coalescing.server.ts");
await check("2.6 只因筛查没做完而不留存时，这一次用过的模型调用记忆照留；内容本身降级时照旧作废", () => withReuse(async () => {
  process.env.CDSS_MODEL_CALL_MEMO = "true";
  try {
    for (const [name, mark, sound, expected] of [
      ["筛查没做完", () => outcomes.skipStageResultStore(), true, 1],
      ["主生成降级", () => outcomes.markStageGenerationNonReusable(), true, 2],
      ["筛查没做完，且交付的是有限结果", () => outcomes.skipStageResultStore(), false, 2],
      ["事后才知道筛查没做完", () => outcomes.deferStageReuseDecision(Promise.resolve().then(() => outcomes.skipStageResultStore())), true, 1],
    ]) {
      resetAll();
      let calls = 0;
      otherHandler = () => { calls += 1; return json("{\"ok\":true}"); };
      const requestBody = JSON.stringify({ model: "deepseek-flash", messages: [{ role: "user", content: `同一份病历·${name}` }], stream: false });
      let computed = 0;
      const once = () => memo.runWithModelCallMemo({}, async () => {
        const response = await coalescing.coalesceStageResponse({
          key: `r1114-26-${name}`, stage: "diagnose", signal: undefined, cacheable: () => sound,
          compute: async () => {
            computed += 1;
            await (await memo.memoizedModelFetch("https://models.invalid/v1/chat/completions", { method: "POST", body: requestBody }, undefined, { primaryGeneration: true })).text();
            await delay(20);
            mark();
            return new Response('{"content":"结果"}\n{"content":"[END]"}\n', { status: 200, headers: { "content-type": "application/x-ndjson" } });
          },
        });
        await response.text();
        await delay(40);
      });
      await once();
      await once();
      assert.equal(computed, 2, `${name}：阶段结果都不该留存`);
      assert.equal(calls, expected, `${name}：真实模型请求次数`);
    }
  } finally { process.env.CDSS_MODEL_CALL_MEMO = "false"; }
}));

// ── D3 ───────────────────────────────────────────────────────────────────────
const URL_ = "https://models.invalid/v1/chat/completions";
const body = (extra = {}) => JSON.stringify({ model: "deepseek-flash", temperature: 0, stream: false, max_tokens: 50, response_format: { type: "json_object" }, messages: [{ role: "user", content: "病历" }], ...extra });
const call = async (requestBody, options) => (await memo.memoizedModelFetch(URL_, { method: "POST", body: requestBody }, undefined, options)).text();
/** 在记忆作用域里连调两次，返回真实请求数。 */
async function realCallsForTwo(answer, requestBody, options) {
  resetAll();
  process.env.CDSS_MODEL_CALL_MEMO = "true";
  let calls = 0;
  otherHandler = (parsed) => { calls += 1; return reply(parsed, answer); };
  try {
    await memo.runWithModelCallMemo({}, () => call(requestBody, options));
    await delay(20);
    await memo.runWithModelCallMemo({}, () => call(requestBody, options));
    await delay(20);
  } finally {
    process.env.CDSS_MODEL_CALL_MEMO = "false";
  }
  return calls;
}

await check("3.1 模型调用记忆：小任务读不懂的 JSON 不存（非流式与流式），遥测只带模型名", async () => {
  for (const stream of [false, true]) {
    assert.equal(await realCallsForTwo('{"items":[', body({ stream })), 2, `stream=${stream}`);
    const events = telemetry("model_call_memo_unparseable");
    assert.equal(events.length, 2);
    assert.deepEqual(events[0], { model: "deepseek-flash" });
  }
});

await check("3.2 合法的空结果与带代码围栏的 JSON 照常存", async () => {
  for (const answer of ["{}", "[]", '{"items":[]}', '```json\n{"items":[]}\n```']) {
    assert.equal(await realCallsForTwo(answer, body()), 1, answer);
  }
});

await check("3.3 主生成与不要 json_object 的请求不受影响", async () => {
  assert.equal(await realCallsForTwo('{"items":[', body(), { primaryGeneration: true }), 1, "主生成");
  assert.equal(await realCallsForTwo("词甲、词乙", body({ response_format: undefined })), 1, "非 JSON 请求");
});

await check("3.4 读不懂时并入的人各自重发", async () => {
  resetAll();
  process.env.CDSS_MODEL_CALL_MEMO = "true";
  let calls = 0;
  otherHandler = async () => { calls += 1; await delay(30); return json("{坏"); };
  try {
    await Promise.all([0, 1].map(() => memo.runWithModelCallMemo({}, () => call(body()))));
  } finally {
    process.env.CDSS_MODEL_CALL_MEMO = "false";
  }
  assert.equal(calls, 2);
});

await check("3.5 小任务共用判据", () => {
  for (const good of ["{}", "[]", '{"items":[]}', " {} \n"]) assert.equal(small.parsesAsJson(good), true, good);
  for (const bad of ["", "{", '{"a":1,}', "好的", undefined, null]) assert.equal(small.parsesAsJson(bad), false, String(bad));
});

const westernCheck = await jiti.import("../src/lib/western-name-evidence-check.server.ts");
const riskCheck = await jiti.import("../src/lib/m02-risk-question-answerability.server.ts");
const redundancy = await jiti.import("../src/lib/m02-question-redundancy.server.ts");
const contract = await jiti.import("../src/lib/m02-question-contract.ts");
const diseasePick = await jiti.import("../src/lib/textbook-disease-pick.server.ts");
const claimCheck = await jiti.import("../src/lib/m04-formula-analysis-claim-check.server.ts");
const rerank = await jiti.import("../src/lib/syndrome-hypothesis-rerank.server.ts");
const reselect = await jiti.import("../src/lib/western-primary-reselect.server.ts");
const jingfang = await jiti.import("../src/lib/jingfang-pattern-pick.server.ts");

const recordText = "主诉：咳嗽3天。现病史：3天前受凉后出现咳嗽，痰白稀，鼻塞，流清涕，恶寒，无汗，头痛，周身酸楚。舌苔薄白，脉浮紧。";
const smallCase = {
  id: "r1114-small", chiefComplaint: "咳嗽3天", patient: { sex: "女", age: 30 }, conversation: [], phase: "diagnose",
  symptoms: { presentHistory: "3天前受凉后出现咳嗽，痰白稀，鼻塞，流清涕，恶寒，无汗，头痛，周身酸楚。" }, tongue: "舌淡红，苔薄白", pulse: "脉浮紧",
};
const plan = contract.ensureQuestionStructuredEnvelope(contract.redFlagDispositionQuestion(["胸痛伴大汗"]));
const riskCase = {
  ...smallCase,
  clinicalFacts: { redFlags: [{ category: "cardiac", subject: "patient", status: "positive", urgency: "urgent", triageBasis: "time_sensitive_cardiovascular_event", quote: "胸闷" }] },
};
const sites = {
  "西医病名核对": () => westernCheck.westernNameCheckOutcome({ recordText, diagnosisName: "急性上呼吸道感染" }),
  "追问急症题已答核对": () => riskCheck.riskCategoryRecordStatus(riskCase, recordText),
  "追问复述与单问点核对": () => redundancy.questionIdsFailingNarrowChecks(plan, recordText, ""),
  "教材病名闭集选择": () => diseasePick.pickTextbookDiseasesForCase(smallCase),
  "方义说法核对": () => claimCheck.suspectedFormulaAnalysisClaims({ formulaName: "荆防败毒散", herbs: ["荆芥", "防风"], analysis: "荆芥、防风发散风寒。" }),
  "证候假设重排": () => rerank.rerankSyndromeHypothesesForFormulaRecall(smallCase),
  "西医主诊断重选": () => reselect.westernPrimaryReselectionForRecord({ recordText, currentName: "急性支气管炎", listedNames: ["上呼吸道感染", "流行性感冒"] }),
  "经方方证选择首问": () => jingfang.pickJingfangPatternsForCase(smallCase),
};
async function twice(answer, invoke) {
  resetAll();
  let calls = 0;
  otherHandler = (parsed) => { calls += 1; return reply(parsed, answer); };
  await invoke();
  const first = calls;
  await invoke();
  return { first, total: calls };
}
for (const [name, invoke] of Object.entries(sites)) {
  await check(`3.6 ${name}：读不懂的回答不缓存，合法空结果照常缓存`, async () => {
    const broken = await twice('{"verdict":', invoke);
    assert.ok(broken.first > 0, "夹具应发出请求");
    assert.equal(broken.total, broken.first * 2, "坏结果被缓存了");
    const empty = await twice("{}", invoke);
    assert.ok(empty.first > 0);
    assert.equal(empty.total, empty.first, "合法的空结果应缓存");
  });
}

await check("3.7 经方方证核对一步读不懂：同样不缓存", async () => {
  const state = { ...smallCase, chiefComplaint: "发热3天", symptoms: { presentHistory: "3天前起发热，汗出，恶风。" } };
  const picked = JSON.stringify({ patterns: [{ pattern: "桂枝汤证", evidence: ["汗出", "恶风"].map((symptom) => ({ quote: symptom, symptom })) }] });
  const run = async (checkAnswer) => {
    resetAll();
    let calls = 0;
    otherHandler = (parsed) => {
      calls += 1;
      return reply(parsed, calls % 2 === 1 ? picked : checkAnswer);
    };
    await jingfang.pickJingfangPatternsForCase(state);
    const first = calls;
    await jingfang.pickJingfangPatternsForCase(state);
    return { first, total: calls };
  };
  const broken = await run('{"verdicts":[');
  assert.equal(broken.first, 2, "夹具应走到核对一步");
  assert.equal(broken.total, 4, "核对读不懂的结果被缓存了");
  const fine = await run('{"verdicts":[]}');
  assert.equal(fine.total, 2);
});

// 复核解析器读不懂时返回 false（不是 undefined），单独钉共用的小任务入口。
const secondaryPath = fileURLToPath(new URL("../src/lib/m03-secondary-syndrome-consistency.server.ts", import.meta.url));
const secondary = jiti.evalModule(readFileSync(secondaryPath, "utf8").replace("async function smallJsonTask<T>(", "export async function smallJsonTask<T>("), { filename: secondaryPath });
await check("3.8 兼证复核：读不懂的回答解析成否决，但不缓存", async () => {
  const invoke = () => secondary.smallJsonTask("m03_secondary_group_verify", [{ role: "user", content: "病历" }], 200, secondary.parseGroupVerifierVerdict);
  const broken = await twice('{"verdict":', invoke);
  assert.equal(broken.total, 2);
  const reject = await twice('{"verdict":"reject"}', invoke);
  assert.equal(reject.total, 1, "读得懂的否决照常缓存");
});

if (process.exitCode) console.error("test:r1114-reliability FAILED");
else console.log(`test:r1114-reliability ok（${cases} 组）`);
