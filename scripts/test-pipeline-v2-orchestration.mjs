import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createJiti } from "jiti";
import { wireFixture } from "./fixtures/r1064-m04/wire-fixture.mjs";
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

const { stageRequestFingerprint, stageRecordFingerprint } = await lib("stage-result-coalescing.server");
for (const fingerprint of [stageRequestFingerprint, stageRecordFingerprint]) {
  for (const stage of ["question", "diagnose", "prescribe"]) {
    process.env.CDSS_PIPELINE = "v1";
    const key = fingerprint(stage, {}, {});
    process.env.CDSS_PIPELINE = "v2";
    const v2Key = fingerprint(stage, {}, {});
    assert.notEqual(v2Key, key, stage + " must not replay v1 in v2");
    for (const flag of stage === "question" ? ["CDSS_M02_FALLBACK_REVIEW", "CDSS_M02_QUESTION_CONSENSUS", "CDSS_M02_NARROW_CHECKS"] : ["CDSS_V2_M03_SLIM_PROMPT", "CDSS_V2_M03_CLOSED_SCHEMA", "CDSS_V2_M03_REVIEW", "CDSS_V2_M03_RETRIEVAL_TRIM", "CDSS_V2_M03_RETRIEVAL_MERGE", "CDSS_M04_V2_PROMPT", "CDSS_M04_V2_REVISION", "CDSS_M04_MODIFICATION_AUTHORING"]) {
      const old = process.env[flag];
      process.env[flag] = old === "off" ? "on" : "off";
      assert.notEqual(fingerprint(stage, {}, {}), v2Key, flag + " must partition the final result cache");
      if (old === undefined) delete process.env[flag];
      else process.env[flag] = old;
    }
  }
}

const { ReasoningV2Schema, normalizeCaseStateInput } = await lib("diagnosis-types");
const { withSafetyGate, derivePrescriptionPermission } = await lib("diagnosis-safety");
const { POST: diagnose } = await jiti.import("../src/app/api/diagnosis/diagnose/route.ts");
const { POST: prescribe } = await jiti.import("../src/app/api/diagnosis/prescribe/route.ts");
// 在共享夹具中加入一行触发适配核对，并保留一个补位空缺。避免 v1 炮制更名掩盖逐味比较。
const { prior, proposal } = wireFixture(ReasoningV2Schema);
proposal.candidate.herbs[1].name = "莲子";
proposal.candidate.herbs[1].function = "补脾止泻";
proposal.modifications.push({ trigger: "餐后腹胀", herbName: "陈皮", actionType: "add", dose: "6g", targetRef: "P1", reason: "理气健脾，缓解餐后腹胀" });
proposal.candidate.formulaAnalysis = proposal.candidate.formulaAnalysis.replace("白术燥湿", "莲子补脾");
const state = normalizeCaseStateInput({
  id: "synthetic-orch", patient: { age: 42, sex: "男" },
  chiefComplaint: "食少便溏两周", symptoms: { presentHistory: "食少倦怠，大便溏薄，餐后腹胀。" },
  tongue: "舌淡白，苔薄白", pulse: "脉细弱", medicationHistory: "否认用药", allergyHistory: "否认过敏",
});
const evidence = { evidenceLevel: "model_inference", source: "本例四诊资料", confidence: "中" };
const western = {
  westernDiagnosis: { primary: { name: "腹泻", status: "考虑", confidence: "中", supportingFacts: ["大便溏薄"],
    clinicalRationale: "食少便溏两周，大便溏薄，考虑腹泻。", limitations: [], suggestedChecks: [], evidence }, differentials: [] },
  management: { followupSafetyNet: "如症状持续或加重及时复诊。" },
};
const tcm = {
  stage: "diagnose", schemaVersion: prior.schemaVersion, therapy: prior.therapy,
  overview: { ...prior.overview, tcmDiseaseName: "泄泻", primarySyndromeResolution: "resolved",
    primarySyndromeBasis: ["食少倦怠", "大便溏薄"], tcmDiseaseRationale: "大便溏薄两周，属泄泻。",
    tcmDifferentials: [{ syndrome: "肾阳虚证", reason: "同见便溏", distinguishingPoints: "需核实畏寒", typicalManifestation: "", nextCheck: null }],
    tcmDiseaseDifferentials: [{ diseaseName: "痢疾", reason: "同见便次异常", distinguishingPoints: "需核实里急后重", nextCheck: null }],
    tcmDiagnosticRationale: "食少倦怠，大便溏薄，舌淡白，脉细弱，合参属脾胃虚弱证。",
    overallTherapy: "健脾益气，化湿和中", recommendedFormulaDirection: "健脾化湿", evidence },
  pathogenesis: { ...prior.pathogenesis, summary: "脾胃虚弱，运化无力",
    uncertainties: [{ item: "腹痛情况", reason: "尚待问诊", affects: "病性" }],
    locationDifferentiation: { items: ["脾"], details: [{ location: "脾", basis: "食少倦怠" }], resolution: "resolved", evidence },
    natureDifferentiation: { items: ["气虚"], resolution: "resolved", evidence } },
};
const { medicinePlannerTestHooks } = await lib("medicine-candidate-planner.server");
async function run(mode, retrieval = "off") {
  // 规划有独立的十分钟缓存。保留每臂内部的预取复用，不允许后测的版本少算一次规划。
  medicinePlannerTestHooks.resetCompleted();
  process.env.CDSS_V2_M03_RETRIEVAL_MERGE = retrieval;
  let requests = 0;
  process.env.CDSS_PIPELINE = mode;
  const diagnosis = structuredClone(tcm);
  // 旧臂检验鉴别补位；新臂的模型直接写两条，闭集校验另有缺项反证。
  if (mode === "v2") {
    diagnosis.overview.tcmDifferentials.push({ syndrome: "肝郁脾虚证", reason: "同见餐后腹胀", distinguishingPoints: "需核实情志关联", typicalManifestation: "", nextCheck: null });
    diagnosis.overview.tcmDiseaseDifferentials.push({ diseaseName: "腹痛", reason: "同见便溏", distinguishingPoints: "需核实腹痛是否为主诉", nextCheck: null });
  }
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
    assert.ok(content, mode + " missing structured result for " + stage);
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
const v1 = await run("v1");
assert.deepEqual(v1.tasks, baseline, "v1 model task set changed");
const v2 = await run("v2");
assert.deepEqual(v2.tasks, [
  "formula_recall_normalize", "herb_caution_check", "jingfang_pattern_pick", "m04_home_acupoint_authoring",
  "m04_modification_authoring", "m04_modification_fit", "m04_modification_fit_second",
  "m04_modification_top_up", "m04_modification_top_up_second",
  "medicine_candidate_plan", "syndrome_rerank", "textbook_disease_pick",
], "v2 retained model tasks");
assert.deepEqual(v1.safety.doses, proposal.candidate.herbs.map(({ name, dose }) => [name, dose]));
assert.deepEqual(v1.safety.modificationDoses, proposal.modifications.map(({ herbName, dose }) => [herbName, dose]));
assert.equal(v1.safety.prescriptionPermission.formalAdoption, "eligible_after_doctor_confirmation");
assert.deepEqual(v2.safety, v1.safety, "safety gate, permission including formal adoption, and doses must match");
const joint = await run("v2", "joint");
const joined = ["formula_recall_normalize", "jingfang_pattern_pick", "syndrome_rerank", "textbook_disease_pick"];
assert.deepEqual(joint.tasks, [...v2.tasks.filter(task => !joined.includes(task)), "m03_retrieval_joint"].sort());
assert.equal(joint.requests, v2.requests - 3, "四项写前检索合并后整条链应少发三次");
assert.deepEqual(joint.safety, v2.safety, "同一组模型回答下，合并检索不得改变授权、剂量或闸门");
console.log("synthetic route requests", { separate: v2.requests, joint: joint.requests });
console.log(`pipeline orchestration: ${rules.length} registered, ${v1.tasks.length} → ${v2.tasks.length} tasks`);
