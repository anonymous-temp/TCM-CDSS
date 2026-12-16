import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createJiti } from "jiti";
import { routeFixture } from "./fixtures/r1064-m04/route-fixture.mjs";
import { pipelineRewriteCalls } from "./lib/pipeline-rewrite-calls.mjs";

Object.assign(process.env, {
  AI_TEXT_PROVIDER: "deepseek",
  OPENAI_API_KEY: "test-only",
  BAILIAN_QWEN_API_KEY: "test-only",
  PRIMARY_STRUCTURED_FALLBACK_MODEL: "qwen3.8-flash",
  OPENAI_BASE_URL: "https://api.deepseek.com/v1",
  PRIMARY_DIAGNOSE_MODEL: "deepseek-flash",
  REASONING_CONTRACT_SIGNING_KEY: "test-only-orch-rationale-signing-key",
  CDSS_MODEL_CALL_MEMO: "false",
  CDSS_SMALL_TASK_MEMO: "false",
  CDSS_DELIVERY_GATES: "off",
  CDSS_CLINICAL_FACTS_BACKSTOP: "false",
  CDSS_DEFAULT_CUSTOMER_ID: "orch-test",
  CDSS_API_CLIENT_ID: "orch-test-client",
  CDSS_API_CUSTOMER_IDS: "orch-test",
  CDSS_REQUIRE_API_AUTH: "false",
  CDSS_API_TOKEN: "",
  CDSS_REQUEST_ARCHIVE: "false",
  CDSS_STAGE_RESULT_REUSE: "false",
  PRIMARY_PRESCRIBE_MODEL: "deepseek-flash", M03_PARALLEL_GENERATION: "true",
  CDSS_M03_FINAL_RATIONALE: "on", CDSS_FINAL_CONSISTENCY_REVIEW: "on",
  CDSS_M04_MODIFICATION_AUTHORING: "on", CDSS_M05_PREFETCH: "false",
  CDSS_M03_TCM_TWO_PASS: "false", CONTROLLED_TERMINOLOGY_NORMALIZATION: "false",
});
globalThis.fetch = async () => { throw new Error("Unexpected network request outside the test transport"); };

const jiti = createJiti(import.meta.url, { alias: {
  "@": `${process.cwd()}/src`,
  "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js`,
} });
const lib = (name) => jiti.import(`../src/lib/${name}.ts`);

const { registeredRewriteRules } = await lib("pipeline-policy");
const rules = registeredRewriteRules().map(({ ruleId }) => ruleId);
// Set on the call side only. A rule may guard several calls, never appear twice in the registry.
assert.deepEqual([...pipelineRewriteCalls()].sort(), rules.sort(), "missing, unused or duplicate rewrite rule");

const { ReasoningV2Schema, normalizeCaseStateInput } = await lib("diagnosis-types");
const { withSafetyGate, derivePrescriptionPermission } = await lib("diagnosis-safety");
const { POST: diagnose } = await jiti.import("../src/app/api/diagnosis/diagnose/route.ts");
const { POST: prescribe } = await jiti.import("../src/app/api/diagnosis/prescribe/route.ts");
const { proposal, state, western, diagnosisFor } = routeFixture(ReasoningV2Schema, normalizeCaseStateInput);
const { medicinePlannerTestHooks } = await lib("medicine-candidate-planner.server");
async function run() {
  // 规划有独立的十分钟缓存。保留每臂内部的预取复用，不允许后测的版本少算一次规划。
  medicinePlannerTestHooks.resetCompleted();
  let requests = 0;
  const diagnosis = diagnosisFor();
  const tasks = new Set();
  const originalInfo = console.info;
  console.info = (tag, value) => {
    if (tag === "[tcm-cdss:telemetry] model_task") tasks.add(value.task);
    // 无 usage 的主模型响应不记 model_task，四种重抽共用此时序事件。
    if (tag === "[tcm-cdss:timing] m03_tcm_half_redraw") tasks.add("diagnose_tcm_half_redraw");
  };
  const post = async (route, caseState) => {
    // 与 test-r1067-rationale 同样在进程内接管所有 fetch，主生成以外均给空 JSON。
    globalThis.fetch = async (_url, init) => {
      if (typeof init?.body !== "string") return new Response(null, { status: 404 });
      const request = JSON.parse(init.body);
      requests++;
      const last = request.messages?.at(-1)?.content || "";
      if (!request.stream) {
        const result = /并行分工·西医半|西医诊断与临床管理模块/u.test(last + request.messages?.[0]?.content) ? western : {};
        return Response.json({ choices: [{ message: { content: JSON.stringify(result) }, finish_reason: "stop" }] });
      }
      const value = route === diagnose ? diagnosis : proposal;
      return new Response(
        `data: ${JSON.stringify({ choices: [{ delta: { content: JSON.stringify(value) } }] })}\n\n` +
        'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
        { headers: { "Content-Type": "text/event-stream" } },
      );
    };
    const stage = route === diagnose ? "diagnose" : "prescribe";
    const response = await route(new Request("http://localhost/api/diagnosis/" + stage, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ caseState }),
    }));
    const body = await response.text();
    assert.equal(response.status, 200, body);
    const content = body.trim().split("\n").map(line => JSON.parse(line)).findLast(frame => frame.content?.includes("<!-- DIAGNOSIS_JSON_START -->"))?.content;
    assert.ok(content, "missing structured result for " + stage);
    const result = JSON.parse(content.match(/<!-- DIAGNOSIS_JSON_START -->([\s\S]*?)<!-- DIAGNOSIS_JSON_END -->/u)[1]);
    assert.equal(result.stage, stage);
    return ReasoningV2Schema.parse(result);
  };
  try {
    const reasoningDiagnose = await post(diagnose, state);
    const reasoningPrescribe = await post(prescribe, { ...state, reasoningDiagnose });
    // 两个路由交付签名推理，安全门与采纳权限由服务端按交付后的病例重算。
    const gated = withSafetyGate({ ...state, reasoningDiagnose, reasoningPrescribe });
    const { candidates, modifications } = reasoningPrescribe.formula;
    const safety = {
      safetyGate: gated.safetyGate,
      prescriptionPermission: derivePrescriptionPermission(gated),
      doses: candidates.flatMap(row => row.herbs.map(({ name, dose }) => [name, dose])),
      modificationDoses: modifications.map(({ herbName, doseOrHandling }) => [herbName, doseOrHandling]),
    };
    return { tasks: [...tasks].sort(), safety, requests };
  } finally {
    console.info = originalInfo;
  }
}

// 0907f488, same synthetic case and model responses. Parallel scheduling may reorder calls.
const baseline = JSON.parse(readFileSync(new URL("./fixtures/pipeline-v2/orchestration-v1.json", import.meta.url), "utf8"));
const v1 = await run();
assert.deepEqual(v1.tasks, baseline, "model task set changed");
assert.deepEqual(v1.safety.doses, proposal.candidate.herbs.map(({ name, dose }) => [name, dose]));
assert.deepEqual(v1.safety.modificationDoses, proposal.modifications.map(({ herbName, dose }) => [herbName, dose]));
assert.equal(v1.safety.prescriptionPermission.formalAdoption, "eligible_after_doctor_confirmation");
console.log(`pipeline orchestration: ${rules.length} registered, ${v1.tasks.length} tasks`);
