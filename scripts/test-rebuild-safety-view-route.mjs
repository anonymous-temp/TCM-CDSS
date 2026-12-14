#!/usr/bin/env node
// /api/diagnosis/safety-view 路由与确定性安全层逐项相同（加载 diagnosis-safety，约 0.8–1GB 内存；不调模型、不发网络）。
//
// 证明：
//   A. 合成病例（就绪、红旗、妊娠、稀疏、不含剂量页、有限诊断）上，路由回答与直接调用 diagnosis-safety 逐项相同，
//      且页面解析器接受这些真实响应（摘要 = 页面自己发出那份状态的 SHA-256）；
//   B. 请求摘要与病例不符 → 400；缺 caseState → 400；
//   C. 经 src/proxy.ts：无凭据 401，跨站 cookie 403；
//   D. 不发网络（fetch 被替换为抛错），不调模型。
//   A2. 请求里带不带闸门自己的两个输出字段（completeness、safetyGate），回答都一样——伪造一个 ready 闸门发上来不起作用；
//       页面实际发出的请求体（规范化文本，不含这两个字段）得到同一回答。
//   E. 2026-12-13 第五步（页面不再引入 diagnosis-safety）：浏览器侧接线经本路由取核对结果后，候选方药完成那一步、
//      审方随访完成、采纳编辑后处方、恢复本地快照、存储视图复算这几个状态转换，与服务端直接调用确定性安全层算出的
//      病例逐字相同（同一段转换代码 followup-display-state-core.ts，各绑各的安全判定）；说明书风险提示的可见投影、
//      确定性随访、截断说明与服务端函数的结果相同。
//
// 用法：node --max-old-space-size=1536 scripts/test-rebuild-safety-view-route.mjs

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { NextRequest } from "next/server.js";
import { createJiti } from "jiti";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "src");
// 分进程顺序核对，不共享认证环境、桩或模块缓存。任一脚本缺失、异常或失败即停。
for (const name of ["test-rebuild-awakening.mjs", "test-rebuild-awakening-routes.mjs"]) {
  execFileSync(process.execPath, ["--max-old-space-size=1536", join(ROOT, "scripts", name)], { cwd: ROOT, stdio: "inherit" });
}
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
    assert.equal(view.restoredSafetyLocked, safety.reconcileRestoredCaseState(state).safetyLocked === true, `${label}: restore lock`);
    assert.equal(view.truncatedPrescription, safety.buildSafetyLimitedPrescription(sv.TRUNCATED_PRESCRIPTION_GATE), `${label}: truncated page`);
    const followup = safety.buildDeterministicRiskFollowupPayload(gated);
    assert.deepEqual(view.riskFollowup, JSON.parse(JSON.stringify({ markdown: followup.markdown, timelineItems: followup.timelineItems })),
      `${label}: deterministic follow-up reaches the page unchanged`);
    assert.deepEqual(view.medicationRiskNotes, [], `${label}: no label notes in this case`);
  }
  const red = sv.parseSafetyView(await (await post({ caseState: states.redFlag })).json(), digestOf(states.redFlag));
  assert.equal(red.safetyGate.status, "red_flag", "呕血病例必须是红旗");
  assert.equal(red.permission.formalAdoption, "blocked");
  assert.equal(red.safetyLocked, true);
});

await check("A2 the gate's own output fields in the request change nothing (a forged ready gate is ignored)", async () => {
  const forgedGate = { status: "ready", allowDiagnosis: true, allowDosePrescription: true, candidateMode: "full_dose",
    action: "proceed", missingItems: [], redFlags: [], reasons: [] };
  const forgedCompleteness = { level: "C", redFlag: 1, infoGain: 1, managementImpact: 1, answerability: 1 };
  for (const [label, raw] of Object.entries(states)) {
    const stamped = { ...raw, completeness: forgedCompleteness, safetyGate: forgedGate };
    assert.equal(digestOf(stamped), digestOf(raw), `${label}: same binding`);
    const plain = await (await post({ caseState: raw, stateDigest: digestOf(raw) })).json();
    assert.deepEqual(await (await post({ caseState: stamped, stateDigest: digestOf(stamped) })).json(), plain, `${label}: forged gate`);
    // 页面实际发出的请求体：规范化文本本身，不含这两个字段。
    const wireBody = `{"caseState":${sv.safetyViewStateKey(stamped)},"stateDigest":${JSON.stringify(digestOf(stamped))}}`;
    const wireResponse = await post(wireBody);
    assert.equal(wireResponse.status, 200, `${label}: the page's own wire body is accepted`);
    assert.deepEqual(await wireResponse.json(), plain, `${label}: the page's own wire body`);
    const state = normalizeCaseStateInput(raw);
    assert.deepEqual(safety.withSafetyGate({ ...state, completeness: forgedCompleteness, safetyGate: forgedGate }), safety.withSafetyGate(state),
      `${label}: withSafetyGate recomputes both fields from the record`);
  }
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

await check("E the browser wiring reproduces the server's state transitions byte for byte (real safety layer behind the route)", async () => {
  const kernel = await lib("safety-view-case");
  const viewServer = await lib("safety-view.server");
  const followupServer = await lib("followup-display-state");
  const followupBrowser = await lib("followup-display-state-browser");
  const storageServer = await lib("warning-display-storage");
  const storageCore = await lib("warning-display-storage-core");
  const { stableWarningJson } = await lib("warning-display-binding");
  const medicationRisk = await lib("patient-relevant-medication-risk");
  sv.resetSafetyViewForTest();
  let calls = 0;
  kernel.installSafetyViewTransport(async (body) => {
    calls += 1;
    const response = await post(body);
    return { ok: response.ok, body: await response.json().catch(() => null) };
  });
  const same = (left, right, label) => assert.equal(stableWarningJson(left), stableWarningJson(right), label);
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const reasoning = { schemaVersion: "tcm-cdss-reasoning-v2", stage: "prescribe",
    formula: { candidates: [{ name: "二陈汤", herbs: [{ name: "陈皮", dose: "6g", role: "君" }, { name: "半夏", dose: "9g", role: "臣" }],
      formulaAnalysis: "陈皮理气，半夏燥湿化痰。", decoction: { doseCount: "7剂", method: "水煎服，日一剂，分两次温服", course: "7日", followUpNode: "服完复诊" } }], modifications: [] } };
  const accepted = (locked) => ({ caseId: "synthetic-safety-view", reasoning, auditSection: "## 处方安全总评\n未见配伍禁忌", followupSection: "## 随访管理方案\n3日后复诊",
    followupTimeline: [{ time: "第3日", action: "复诊", indicators: ["症状变化"], triggers: [] }], serverSafetyLocked: locked,
    revision: { source: "herb_workbench", candidateIndex: 0, herbHash: "sha256-test", auditedAt: "2026-12-13T00:00:00.000Z", auditResult: "PASS" } });
  const m05 = { content: "## 处方安全总评\n未见配伍禁忌\n\n## 随访管理方案\n3日后复诊", followupTimeline: [{ time: "第3日", action: "复诊", indicators: ["症状变化"], triggers: [] }] };

  for (const [label, raw] of Object.entries(states)) {
    // 与路由的认证客户绑定一致：病例带着本租户编号。
    const state = { ...normalizeCaseStateInput(raw), customerId: "test-hospital", phase: "assess", prescription: raw.prescription || "## 候选方药\n陈皮 6g", safetyLocked: false };
    const steps = {
      "M04 completion (gate + lock)": [
        () => { const gated = safety.withSafetyGate(state); return { ...gated, safetyLocked: safety.deriveSafetyLocked(gated) }; },
        () => { const gated = kernel.withSafetyGate(state); return { ...gated, safetyLocked: kernel.deriveSafetyLocked(gated) }; }],
      "M05 completion": [() => followupServer.applyCompletedM05DisplayResult(state, m05), () => followupBrowser.applyCompletedM05DisplayResult(state, m05)],
      "accepted (edited)": [() => followupServer.applyAcceptedPrescriptionDisplayResult(state, accepted(false), false),
        () => followupBrowser.applyAcceptedPrescriptionDisplayResult(state, accepted(false), false)],
      "accepted (committed)": [() => followupServer.applyAcceptedPrescriptionDisplayResult(state, accepted(false)),
        () => followupBrowser.applyAcceptedPrescriptionDisplayResult(state, accepted(false))],
      "restore": [() => followupServer.restoreWarningDisplayCase(clone(state)), () => followupBrowser.restoreStoredWarningDisplayCase(clone(state))],
      "stored view": [() => storageServer.storedWarningCase({ caseState: clone(state) }),
        () => storageCore.storedWarningCaseWith(followupBrowser.restoreStoredWarningDisplayCase, { caseState: clone(state) })],
    };
    for (const [step, [onServer, inBrowser]] of Object.entries(steps)) {
      const result = await kernel.verifiedCaseSafety(inBrowser);
      assert.equal(result.verified, true, `${label} / ${step}: verified through the route`);
      same(result.value, onServer(), `${label} / ${step}`);
    }
    // 恢复：先显示未核对的病例（不带闸门、不新写锁），结果到达后重做，与服务端相同。
    sv.resetSafetyViewForTest();
    const provisional = followupBrowser.restoreWarningDisplayCase(clone({ ...state, safetyGate: { status: "ready", allowDiagnosis: true,
      allowDosePrescription: true, action: "proceed", missingItems: [], redFlags: [], reasons: [] } }));
    assert.equal(provisional.safetyGate, undefined, `${label}: a persisted gate is not trusted`);
    assert.equal(provisional.safetyLocked, false, `${label}: no lock is written while unverified`);
    same(await followupBrowser.verifiedRestoredCase(provisional), followupServer.restoreWarningDisplayCase(clone(state)), `${label}: restore redone after verification`);
    // 同步读到的各项就是确定性安全层对这份病例的回答。
    const gated = safety.withSafetyGate(state);
    assert.ok(await kernel.requestCaseSafetyView(state), label);
    assert.deepEqual(kernel.evaluateSafetyGate(state), clone(gated.safetyGate), `${label}: gate`);
    assert.equal(kernel.derivePrescriptionPermission(state).formalAdoption, safety.derivePrescriptionPermission(gated).formalAdoption, `${label}: adoption`);
    assert.equal(kernel.deriveSafetyLocked(state), safety.deriveSafetyLocked(gated), `${label}: lock`);
    assert.deepEqual(kernel.detectProgrammaticRedFlags(state), safety.detectProgrammaticRedFlags(state), `${label}: programmatic red flags`);
    assert.equal(kernel.redFlagRuleIdForCase(state), safety.redFlagRuleIdForMessage(gated.safetyGate.redFlags.join("；")), `${label}: rule id`);
    assert.equal(kernel.diagnosisTextExecutable(state), safety.hasActionableM03Diagnosis(state.diagnosis) && !safety.isLimitedDiagnosisText(state.diagnosis), `${label}: legacy diagnosis text`);
    const followup = safety.buildDeterministicRiskFollowupPayload(gated);
    assert.deepEqual(kernel.deterministicRiskFollowup(state), clone({ markdown: followup.markdown, timelineItems: followup.timelineItems }), `${label}: deterministic follow-up`);
    assert.equal(kernel.truncatedPrescriptionNotice(state), safety.buildSafetyLimitedPrescription(sv.TRUNCATED_PRESCRIPTION_GATE), `${label}: truncated notice`);
  }
  assert.ok(calls > 0, "the browser wiring went through the route");

  // 说明书风险提示：78 岁女性不显示孕妇条款，其余条款原样；与服务端函数逐条相同。未列出的照显原文。
  const elderly = { ...normalizeCaseStateInput(base({ chiefComplaint: "咳嗽5天", patient: { sex: "女", age: 78 }, pastHistory: "已绝经多年" })), customerId: "test-hospital" };
  const notes = ["孕妇及肝肾功能不全者禁用", "孕妇禁用", "忌生冷油腻食物"];
  const withMedicines = { ...elderly, reasoningPrescribe: { formula: { patentAndWestern: notes.map((riskNote) => ({ riskNote })) } } };
  const view = viewServer.buildSafetyView(withMedicines, digestOf(withMedicines));
  assert.ok(sv.parseSafetyView(clone(viewServer.safetyViewWireBody(view)), digestOf(withMedicines)), "the page parser accepts a view with label notes");
  const expected = notes.map((source) => ({ source, visible: medicationRisk.clinicianVisibleMedicationRiskNote(source, withMedicines) }))
    .filter((note) => note.visible !== note.source);
  assert.deepEqual(view.medicationRiskNotes, expected);
  assert.ok(expected.some((note) => note.source === "孕妇及肝肾功能不全者禁用" && note.visible === "肝肾功能不全者禁用"), JSON.stringify(expected));
  assert.ok(!expected.some((note) => note.source === "忌生冷油腻食物"), "an unchanged note is not listed; the page shows the source text");
  kernel.installSafetyViewTransport(undefined);
  sv.resetSafetyViewForTest();
});

await check("F doctor restore, stale response, retry, export and herb edits through the two routes", async () => {
  const {checkDoctorSafetyRoundtrip}=await import("./quality/doctor-safety-roundtrip.mjs");
  const herb=await jiti.import(join(SRC,"app/api/tcm-knowledge/herb-safety-facts/route.ts"));
  const result=await checkDoctorSafetyRoundtrip(lib,async (path,body)=>{
    assert.ok(["/api/diagnosis/safety-view","/api/tcm-knowledge/herb-safety-facts"].includes(path));
    const res=path===sv.SAFETY_VIEW_PATH ? await post(body)
      : await herb.POST(new Request("https://cdss.example"+path,{method:"POST",headers:{"content-type":"application/json"},body}));
    assert.equal(res.status,200);
    assert.match(res.headers.get("cache-control")||"",/no-store/);
    return res.json();
  });
  assert.ok(result.passed && result.caseCalls>=5 && result.herbCalls===2);
});

console.log(failures === 0 ? "all safety-view route checks passed" : `${failures} safety-view route check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
