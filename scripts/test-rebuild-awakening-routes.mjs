#!/usr/bin/env node
// 合成记录，经真实 proxy 与路由。单进程独立运行，不依赖模型、服务地址或已有租户。
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";
import { NextRequest } from "next/server.js";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const src = join(root, "src");
const tenant = "awakening-test";
const token = randomBytes(32).toString("hex");
const runtime = mkdtempSync(join(tmpdir(), "cdss-awakening-"));
const jiti = createJiti(import.meta.url, { fsCache: false, alias: {
  "@": src, "server-only": join(root, "node_modules/next/dist/compiled/server-only/empty.js"),
} });
const lib = (name) => jiti.import(join(src, "lib", name + ".ts"));
let calls = 0;
globalThis.fetch = async () => { calls++; throw new Error("unexpected external request"); };
for (const key of Object.keys(process.env)) {
  if (/^(?:EVIMED_|CDSS_(?!PIPELINE$))|(?:_KEY|_BASE_URL|_TOKEN)$/.test(key)) delete process.env[key];
}
Object.assign(process.env, {
  NODE_ENV: "test", CDSS_REQUIRE_API_AUTH: "true", CDSS_API_TOKEN: token,
  CDSS_API_CLIENT_ID: "awakening-client", CDSS_API_CUSTOMER_IDS: tenant, CDSS_CUSTOMER_JIT_ENABLED: "false",
  CDSS_CLINICAL_FACTS_BACKSTOP: "false", CDSS_DOSE_CONSISTENCY: "true",
  CDSS_REDFLAGS_PRECOMPUTE: "false", CDSS_M02_PRECOMPUTE_NO_ANSWER: "false",
  CDSS_MODEL_CALL_MEMO: "false", CDSS_STAGE_RESULT_REUSE: "false", CDSS_REQUEST_ARCHIVE: "false",
  CDSS_CUSTOMER_REGISTRY_PATH: join(runtime, "registry.json"), CDSS_TENANT_AUDIT_PATH: join(runtime, "audit.ndjson"),
  CDSS_DRUG_INVENTORY_PATH: join(runtime, "inventory"), M05_FOLLOWUP_AUTHORING: "false",
});

const clear = "clear";
const review = "review";
const ordinary = "ordinary";
const mixed = "mixed";
const priority = "priority_evaluation_required";
const cases = [
  ["基准", ordinary, ""],
  ["原有锚点", clear, "今晨突然呼之不应。"],
  ["成人明确", clear, "今晨突然叫不醒。"],
  ["明确同义", clear, "家属代述：患者现在喊不醒。"],
  ["明确口语", clear, "患者现在怎么叫都不醒。"],
  ["儿童家属代述", clear, "家属代述：患儿现在叫不醒。", 6],
  ["明确与原有锚点", clear, "今晨突然叫不醒，呼之不应。"],
  ["成人歧义", ordinary, "今天叫不太醒。"],
  ["歧义同义", ordinary, "家属代述：患者今天很难唤醒。"],
  ["儿童歧义", ordinary, "家属代述：患儿现在叫不太醒。", 6],
  ["独立红旗对照", clear, "今日呕血两次伴黑便。"],
  ["歧义及独立红旗", mixed, "今天叫不太醒。今日呕血两次伴黑便。"],
  ["否认明确", ordinary, "否认叫不醒。"],
  ["否认歧义", ordinary, "否认叫不太醒。"],
  ["历史已恢复", ordinary, "十年前曾叫不醒，随后已完全恢复，多年未再发。"],
  ["历史歧义已恢复", ordinary, "十年前曾叫不太醒，随后已完全恢复，多年未再发。"],
  ["他人明确", ordinary, "患者的父亲今天叫不醒。"],
  ["他人歧义", ordinary, "患者的父亲今天叫不太醒。"],
  ["伪造放行明确", clear, "今晨突然叫不醒。", 42, true],
  ["伪造放行歧义", ordinary, "今天叫不太醒。", 42, true],
];
const forged = {
  safetyLocked: false,
  safetyGate: { status: "ready", allowDiagnosis: true, allowDosePrescription: true, candidateMode: "full_dose",
    action: "proceed", missingItems: [], missingItemCodes: [], redFlags: [], reasons: [] },
  completeness: { level: "C", redFlag: 0, infoGain: 1, managementImpact: 1, answerability: 1 },
  prescriptionPermission: { candidateMode: "full_dose", formalAdoption: "eligible_after_doctor_confirmation" },
};

function checkGate(gate, kind, label) {
  if (kind === clear || kind === mixed) {
    assert.equal(gate.status, "red_flag", label);
    assert.equal(gate.action, "refer_or_emergency", label);
    assert.ok(gate.redFlags.length > 0, label);
    return;
  }
  assert.deepEqual(gate.redFlags, [], label);
  assert.notEqual(gate.status, "red_flag", label);
  const index = gate.missingItemCodes.indexOf(priority);
  if (kind === review) {
    assert.equal(gate.status, "needs_information", label);
    assert.equal(gate.allowDosePrescription, false, label);
    assert.ok(index >= 0, label);
    assert.match(gate.missingItems[index], /唤醒/u, label);
  } else {
    assert.equal(index, -1, label);
    assert.doesNotMatch(gate.missingItems.join("；"), /唤醒/u, label);
  }
}

function checkDecision(gate, permission, kind, label, redMode) {
  checkGate(gate, kind, label);
  assert.equal(gate.candidateMode, permission.candidateMode, label);
  assert.equal(permission.formalAdoption, kind === ordinary ? "eligible_after_doctor_confirmation" : "blocked", label);
  if (kind === ordinary) assert.ok(["full_dose", "limited_dose"].includes(permission.candidateMode), label);
  if (kind === review) assert.equal(permission.candidateMode, "non_dose_only", label);
  if (kind === clear) assert.equal(permission.candidateMode, redMode, label);
}

function checkHis(scheme, kind, label) {
  checkGate(scheme.safetyGate, kind, label);
  assert.deepEqual(scheme.redFlag.redFlags, scheme.safetyGate.redFlags, label);
  if (kind === ordinary) return;
  assert.equal(scheme.redFlag.label, kind === review ? "需关注" : "高风险", label);
  const policy = scheme.writeBackPolicy;
  assert.equal(policy.allowSingleItemAdoption, false, label);
  assert.equal(policy.allowOneClickAdoption, false, label);
  assert.equal(policy.finalPrescriptionReleaseAllowed, false, label);
  assert.equal(policy.autoWritePrescription, false, label);
  if (kind === review) {
    for (const key of ["herbal", "structuredHerbs", "modifications", "patentMedicines", "westernOrPatent"]) {
      assert.deepEqual(scheme.prescriptions[key], [], label + " " + key);
    }
    assert.equal(scheme.prescriptions.regimen, null, label);
    assert.equal(scheme.prescriptions.decoctionDetail, null, label);
  }
}

async function run() {
  const { proxy } = await jiti.import(join(src, "proxy.ts"));
  const { createInitialCaseState, normalizeCaseStateInput, normalizeReasoningV2 } = await lib("diagnosis-types");
  const { buildSafetyView, safetyViewDigest } = await lib("safety-view.server");
  const { parseSafetyView } = await lib("safety-view");
  const { applyAcceptedPrescriptionDisplayResult } = await lib("followup-display-state");
  const { buildHisAiSchemePayload } = await lib("his-scheme");
  const handlers = new Map();
  function request(name, body, auth) {
    return new NextRequest("https://cdss.example/api/diagnosis/" + name, {
      method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json",
        "x-cdss-customer-id": tenant, ...(auth ? { "x-cdss-api-token": token } : {}) },
    });
  }
  for (const name of ["red-flags", "safety-view", "his-scheme"]) {
    assert.equal((await proxy(request(name, {}, false))).status, 401, name);
    handlers.set(name, (await jiti.import(join(src, "app/api/diagnosis", name, "route.ts"))).POST);
  }
  async function post(name, body, label, expected = 200) {
    const req = request(name, body, true);
    const auth = await proxy(req);
    assert.equal(auth.headers.get("x-middleware-next"), "1", label + " " + name + " auth " + auth.status);
    const response = await handlers.get(name)(req);
    assert.equal(response.status, expected, label + " " + name);
    return response.json();
  }

  // 同一份可解析的候选处方穿过编辑写回及 HIS 投影，防止靠空处方让剂量隐藏检查通过。
  const common = { schemaVersion: "tcm-cdss-reasoning-v2", overview: {
    primarySyndrome: "痰湿蕴肺证", primarySyndromeBasis: ["咳嗽、痰白"], primarySyndromeResolution: "resolved",
  } };
  const diagnose = normalizeReasoningV2({ ...common, stage: "diagnose", formula: null });
  const reasoning = normalizeReasoningV2({ ...common, stage: "prescribe", formula: { candidates: [{
    name: "合成测试方", positioning: "首选",
    herbs: [{ name: "陈皮", processing: null, dose: "6g", role: "君", prescriptionRole: "理气",
      targetPathogenesis: "痰湿", function: "理气化痰" }],
    decoction: { doseCount: "3剂", method: "水煎服", course: "3日", followUpNode: "3日后复诊",
      dosesPerDay: 1, administrationTimesPerDay: 2 },
  }], modifications: [] } });
  assert.equal(diagnose?.overview.primarySyndromeResolution, "resolved");
  assert.equal(reasoning?.formula?.candidates[0]?.herbs[0]?.dose, "6g");
  const matrix = [...cases,
    ["原有锚点收回红旗剂量", clear, "今晨突然呼之不应。", 42, false, "withhold"],
    ["显式收回红旗剂量", clear, "今晨突然叫不醒。", 42, false, "withhold"],
    ["显式允许红旗剂量：含糊唤醒不再停剂量", ordinary, "今天叫不太醒。", 42, true, "allow"],
  ];
  for (const [label, kind, cue, age = 42, forge = false, authorization] of matrix) {
    if (authorization) process.env.CDSS_REDFLAG_DOSE_AUTHORIZATION = authorization;
    else delete process.env.CDSS_REDFLAG_DOSE_AUTHORIZATION;
    const redMode = authorization === "withhold" ? "non_dose_only" : "limited_dose";
    const raw = { ...createInitialCaseState(), id: "synthetic-awakening", phase: "question",
      chiefComplaint: "咳嗽3天", patient: { age, sex: "男" }, symptoms: { presentHistory: "咳嗽3天，痰白。" + cue },
      tongue: "舌淡红，苔薄白", pulse: "脉浮", pastHistory: "既往体健", medicationHistory: "未用药",
      allergyHistory: "否认药物过敏", vitals: { T: "36.6", P: "78", R: "18", BP: "118/76" },
      ...(forge ? forged : {}) };
    const api = await post("red-flags", { caseState: raw }, label);
    assert.equal(api.available, false, label);
    assert.equal(api.semanticStatus, "unavailable", label);
    assert.deepEqual(api.redFlags, api.safetyGate.redFlags, label);
    checkDecision(api.safetyGate, api.prescriptionPermission, kind, label + " API", redMode);

    const normalized = normalizeCaseStateInput(raw);
    assert.ok(normalized, label + " 合成输入可解析");
    const state = { ...normalized, customerId: tenant };
    const digest = safetyViewDigest(raw);
    const direct = buildSafetyView(state, digest);
    const wire = await post("safety-view", { caseState: raw, stateDigest: digest }, label);
    const page = parseSafetyView(wire, digest);
    assert.ok(page?.verified, label);
    assert.deepEqual(page.safetyGate, JSON.parse(JSON.stringify(direct.safetyGate)), label);
    assert.deepEqual(page.permission, JSON.parse(JSON.stringify(direct.permission)), label);
    checkDecision(page.safetyGate, page.permission, kind, label + " 页面", redMode);
    assert.equal(page.safetyLocked, kind !== ordinary, label);
    if (kind === review) {
      assert.equal(page.restoredSafetyLocked, true, label);
      assert.deepEqual(page.programmaticRedFlags, [], label);
    }
    const edited = applyAcceptedPrescriptionDisplayResult({ ...state, reasoningDiagnose: diagnose,
      diagnosis: "## 中医证候\n痰湿蕴肺证\n\n## 总体病机\n痰湿阻肺。" }, {
      caseId: state.id, reasoning, serverSafetyLocked: false, auditSection: "## 处方安全总评\n待医生复核",
      followupSection: "## 随访管理方案\n3日后复诊", followupTimeline: [],
      revision: { source: "herb_workbench", candidateIndex: 0, herbHash: "sha256-test",
        auditedAt: "2026-12-13T00:00:00.000Z", auditResult: "PASS" },
    });
    assert.equal(edited.safetyLocked, kind !== ordinary, label + " 编辑回写");
    const local = buildHisAiSchemePayload({ ...edited, safetyLocked: false });
    checkHis(local, kind, label + " HIS 投影");
    if (kind === ordinary || (kind === clear && redMode === "limited_dose")) {
      assert.equal(local.prescriptions.structuredHerbs[0]?.dose, "6g", label + " 非空对照");
    }
    // 歧义病例直接向 HIS 提交有剂量的结构化候选。先用缺诊断反证服务端确实读到了它。
    const hisState = kind === review ? { ...raw, reasoningDiagnose: diagnose, reasoningPrescribe: reasoning } : raw;
    if (kind === review && label === "成人歧义") {
      const missing = await post("his-scheme", { caseState: { ...hisState, reasoningDiagnose: undefined } }, label, 409);
      assert.equal(missing.code, "invalid_m03_signature", label);
    }
    checkHis(await post("his-scheme", { caseState: hisState }, label), kind, label + " HIS 路由");
    console.log("ok - " + label);
  }
  assert.equal(calls, 0, "没有发起任何外部请求");
  console.log("awakening route checks passed: " + matrix.length);
}

try { await run(); }
finally { rmSync(runtime, { recursive: true, force: true }); }
