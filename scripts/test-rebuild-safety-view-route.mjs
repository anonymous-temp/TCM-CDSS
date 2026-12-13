#!/usr/bin/env node
// /api/diagnosis/safety-view 路由与确定性安全层逐项相同（加载 diagnosis-safety，约 0.8–1GB 内存；不调模型、不发网络）。
//
// 证明：
//   A. 合成病例（就绪、红旗、妊娠、稀疏、不含剂量页、有限诊断）上，路由回答与直接调用 diagnosis-safety 逐项相同，
//      且页面解析器接受这些真实响应（摘要 = 页面自己发出那份状态的 SHA-256）；
//   B. 请求摘要与病例不符 → 400；缺 caseState → 400；
//   C. 经 src/proxy.ts：无凭据 401，跨站 cookie 403；
//   D. 不发网络（fetch 被替换为抛错），不调模型。
//
// 用法：node --max-old-space-size=1536 scripts/test-rebuild-safety-view-route.mjs

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { NextRequest } from "next/server.js";
import { createJiti } from "jiti";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "src");
process.env.CDSS_API_TOKEN = "test-safety-view-token-at-least-32-characters-long";
process.env.CDSS_REQUIRE_API_AUTH = "true";
process.env.CDSS_API_CUSTOMER_IDS = "test-hospital";
process.env.CDSS_API_CLIENT_ID = "test-client";
process.env.CDSS_CUSTOMER_JIT_ENABLED = "false";
delete process.env.CDSS_DEFAULT_CUSTOMER_ID;
globalThis.fetch = async () => { throw new Error("unexpected network request"); };
const jiti = createJiti(import.meta.url, { alias: {
  "@": SRC,
  "server-only": join(ROOT, "node_modules/next/dist/compiled/server-only/empty.js"),
} });
const lib = (name) => jiti.import(join(SRC, "lib", `${name}.ts`));

let failures = 0;
async function check(name, body) {
  try { await body(); console.log(`ok - ${name}`); }
  catch (error) { failures += 1; console.log(`not ok - ${name}\n  ${String(error?.stack || error).split("\n").slice(0, 6).join("\n  ")}`); }
}

const route = await jiti.import(join(SRC, "app/api/diagnosis/safety-view/route.ts"));
const sv = await lib("safety-view");
const safety = await lib("diagnosis-safety");
const { createInitialCaseState, normalizeCaseStateInput } = await lib("diagnosis-types");

const base = (over) => ({ ...createInitialCaseState(), id: "synthetic-safety-view", phase: "question",
  patient: { sex: "女", age: 40 }, ...over });
const states = {
  ready: base({ chiefComplaint: "胃脘胀痛3天", symptoms: { presentHistory: "胃脘胀痛3天，嗳气，纳差，二便调" },
    tongue: "舌淡红，苔薄白", pulse: "脉弦", vitals: { temperature: "36.6", pulse: "76", respiration: "18", bloodPressure: "120/78" } }),
  redFlag: base({ chiefComplaint: "呕血伴黑便1天", symptoms: { presentHistory: "今日呕血2次，量约200ml，黑便，头晕乏力" } }),
  pregnancy: base({ chiefComplaint: "咳嗽5天", symptoms: { presentHistory: "妊娠12周，咳嗽5天，痰白" } }),
  sparse: base({ chiefComplaint: "头痛" }),
  limited: base({ chiefComplaint: "腰痛2周", diagnosis: "## 本次分析结论\n辨证信息完整度不足，建议先补充舌脉后再辨证" }),
  nonDose: base({ chiefComplaint: "腹痛1天", prescription: safety.buildSafetyLimitedPrescription(safety.evaluateSafetyGate(base({ chiefComplaint: "腹痛1天" }))) }),
};

const digestOf = (state) => createHash("sha256").update(sv.safetyViewStateKey(state), "utf8").digest("hex");
const post = (body, headers = {}) => route.POST(new Request("https://cdss.example/api/diagnosis/safety-view", {
  method: "POST", headers: { "content-type": "application/json", "x-cdss-customer-id":"test-hospital", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body),
}));

await check("A route answers exactly what the deterministic safety layer answers, and the page accepts it", async () => {
  for (const [label, raw] of Object.entries(states)) {
    const response = await post({ caseState: raw, stateDigest: digestOf(raw) });
    assert.equal(response.status, 200, label);
    assert.match(response.headers.get("cache-control") || "", /no-store/, label);
    const body = await response.json();
    const view = sv.parseSafetyView(body, digestOf(raw));
    assert.ok(view, `${label}: page parser accepts the genuine response`);
    const state = normalizeCaseStateInput(raw);
    const gated = safety.withSafetyGate(state);
    assert.deepEqual(view.safetyGate, JSON.parse(JSON.stringify(gated.safetyGate)), `${label}: gate`);
    assert.deepEqual(view.completeness, gated.completeness, `${label}: completeness`);
    const permission = safety.derivePrescriptionPermission(gated);
    assert.equal(view.permission.candidateMode, permission.candidateMode, `${label}: candidateMode`);
    assert.equal(view.permission.formalAdoption, permission.formalAdoption, `${label}: formalAdoption`);
    assert.deepEqual(view.permission.reasons, permission.reasons, `${label}: reasons`);
    assert.equal(view.safetyLocked, safety.deriveSafetyLocked(gated), `${label}: lock`);
    assert.deepEqual(view.programmaticRedFlags, safety.detectProgrammaticRedFlags(state), `${label}: programmatic red flags`);
    assert.equal(view.diagnosis.actionable, safety.hasActionableM03Diagnosis(state.diagnosis), `${label}: actionable`);
    assert.equal(view.diagnosis.limited, safety.isLimitedDiagnosisText(state.diagnosis), `${label}: limited`);
    assert.equal(view.prescription.nonDose, safety.isNonDosePrescriptionText(state.prescription), `${label}: nonDose`);
    assert.equal(view.limitedPrescription, safety.buildSafetyLimitedPrescription(gated.safetyGate), `${label}: limited page`);
  }
  const red = sv.parseSafetyView(await (await post({ caseState: states.redFlag })).json(), digestOf(states.redFlag));
  assert.equal(red.safetyGate.status, "red_flag", "呕血病例必须是红旗");
  assert.equal(red.permission.formalAdoption, "blocked");
  assert.equal(red.safetyLocked, true);
});

await check("B digest mismatch and missing caseState are rejected", async () => {
  assert.equal((await post({ caseState: states.ready }, { "x-cdss-customer-id":"" })).status, 400);
  assert.equal((await post({ caseState: { ...states.ready, customerId:"another-hospital" } })).status, 409);
  assert.equal((await post({ caseState: states.ready, stateDigest: digestOf(states.sparse) })).status, 400);
  assert.equal((await post({ stateDigest: digestOf(states.ready) })).status, 400);
  assert.ok((await post("{not json")).status >= 400);
});

await check("C proxy gates the route (401 anonymous, 403 cross-site cookie)", async () => {
  const { proxy } = await jiti.import(join(SRC, "proxy.ts"));
  const url = "https://cdss.example/api/diagnosis/safety-view";
  const anonymous = await proxy(new NextRequest(url, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }));
  assert.equal(anonymous.status, 401);
  const { cdssUiCookieValue, CDSS_UI_COOKIE } = await lib("cdss-auth");
  const cookie = `${CDSS_UI_COOKIE}=${await cdssUiCookieValue(process.env.CDSS_API_TOKEN)}`;
  const crossSite = await proxy(new NextRequest(url, { method: "POST", body: "{}",
    headers: { "content-type": "application/json", cookie, origin: "https://evil.example", "sec-fetch-site": "cross-site" } }));
  assert.equal(crossSite.status, 403);
});

console.log(failures === 0 ? "all safety-view route checks passed" : `${failures} safety-view route check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
