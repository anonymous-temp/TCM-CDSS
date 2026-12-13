#!/usr/bin/env node
// 医生页面安全核对结果的绑定层（src/lib/safety-view.ts）与浏览器侧接线（safety-view-case.ts、
// followup-display-state-browser.ts、warning-display-storage-browser.ts）的独立测试。
// 不调模型、不发网络、不加载 diagnosis-safety；约 200MB 内存。
//
// 证明：
//   A. 未核对一律最保守：PENDING_SAFETY_VIEW 不允许辨证、不允许剂量、不可正式采纳、上锁、处方按不含剂量处理；
//   B. 严格解析：版本、字段集合、摘要（必须等于页面自己发出那份病例状态的 SHA-256）、枚举、自洽关系任一不符即丢弃；
//   C. 旧请求不套新状态：病例状态 A 的结果只记在 A 名下，状态 B 仍是「未核对」；摘要回显成别的状态的也丢弃；
//   D. 失败、超时、中止、HTTP 非 2xx、抛错一律返回 undefined 且不写缓存；
//   E. 页面侧闭包不含 diagnosis-safety、*.server.* 与 node 内置模块（本模块可以进浏览器）；
//   F. 反证：每条守卫拆掉后对应检查确实失败（同进程内对解析器做最小变异）。
//   G. 浏览器侧接线（2026-12-13 第五步，页面不再引入 diagnosis-safety）：
//      G1 未核对不写结论：不写闸门、不写锁，完整度写最低档；显示用的闸门是不放行的固定闸门；
//      G2 先核对再转换：核对结果取回后重算，多步转换逐步核对；取不到、已中止时仍是未核对且不落缓存；
//      G3 旧请求不套新状态：A 的结果不给 B 用；写回闸门不改变键，其余任何字段变化（含安全锁）都是另一份状态；
//      G4 恢复不永久锁：持久化的旧闸门一律不信；未核对时不写锁；结果到达后按同一顺序重做恢复，与服务端口径的恢复逐字相同；
//      G5 服务端与浏览器共用同一状态转换：同一组（任意的）安全判定下，三个转换在两边算出逐字相同的病例；
//      G6 存储回执：存储视图核对不到就不挂回执；
//      G7 新进页面闭包的模块都不含 diagnosis-safety、*.server.* 与 node 内置模块；
//   H. 反证：对浏览器侧接线做最小变异（未核对写锁、键里带上闸门字段、失败也算核对过、恢复沿用旧锁），对应检查失败。
//
// 用法：node scripts/test-rebuild-safety-view.mjs

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, existsSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "src");
globalThis.fetch = async () => { throw new Error("unexpected network request"); };
const jiti = createJiti(import.meta.url, { alias: { "@": SRC } });
const sv = await jiti.import(join(SRC, "lib/safety-view.ts"));

let failures = 0;
async function check(name, body) {
  try { await body(); console.log(`ok - ${name}`); }
  catch (error) { failures += 1; console.log(`not ok - ${name}\n  ${String(error?.stack || error).split("\n").slice(0, 5).join("\n  ")}`); }
}

const digestOf = (state) => createHash("sha256").update(sv.safetyViewStateKey(state), "utf8").digest("hex");
const stateA = { id: "synthetic-a", phase: "question", patient: { sex: "女", age: 40 }, chiefComplaint: "胃脘胀痛3天" };
const stateB = { ...stateA, chiefComplaint: "胃脘胀痛4天" };

function wire(digest, over = {}) {
  return {
    version: sv.SAFETY_VIEW_VERSION,
    stateDigest: digest,
    completeness: { level: "C", redFlag: 0.8, infoGain: 0.7, managementImpact: 0.7, answerability: 0.7 },
    safetyGate: { status: "ready", allowDiagnosis: true, allowDosePrescription: true, candidateMode: "full_dose",
      action: "proceed", missingItems: [], missingItemCodes: [], redFlags: [], advisories: [], reasons: ["可进入辅助推理"] },
    permission: { candidateMode: "full_dose", formalAdoption: "eligible_after_doctor_confirmation", reasons: [] },
    safetyLocked: false,
    programmaticRedFlags: [],
    redFlagRuleId: "",
    diagnosis: { actionable: true, limited: false },
    prescription: { nonDose: false },
    limitedPrescription: "## 当前结论\n不含剂量",
    restoredSafetyLocked: false,
    truncatedPrescription: "## 当前结论\n候选方药未完整生成",
    riskFollowup: { markdown: "## 随访建议\n3日后复诊", timelineItems: [{ time: "第3日", action: "复诊", indicators: ["症状变化"], triggers: [] }] },
    medicationRiskNotes: [{ source: "孕妇禁用；忌生冷", visible: "忌生冷" }],
    ...over,
  };
}
const transportOf = (fn) => async (body, signal) => fn(JSON.parse(body), signal);

await check("A pending view never permits diagnosis, dose, adoption, or an unlocked state", () => {
  const p = sv.PENDING_SAFETY_VIEW;
  assert.equal(p.verified, false);
  assert.equal(p.safetyGate.allowDiagnosis, false);
  assert.equal(p.safetyGate.allowDosePrescription, false);
  assert.ok(!["full_dose", "limited_dose"].includes(p.safetyGate.candidateMode));
  assert.ok(!["full_dose", "limited_dose"].includes(p.permission.candidateMode));
  assert.equal(p.permission.formalAdoption, "blocked");
  assert.equal(p.safetyLocked, true);
  assert.equal(p.diagnosis.actionable, false);
  assert.equal(p.prescription.nonDose, true);
  assert.equal(p.limitedPrescription, undefined, "未核对时页面不得自造临床正文");
  assert.equal(p.restoredSafetyLocked, true);
  assert.equal(p.truncatedPrescription, undefined, "未核对时页面不得自造截断说明");
  assert.ok(!p.riskFollowup, "未核对时没有确定性随访");
  assert.deepEqual(p.medicationRiskNotes ?? [], []);
  assert.ok(Object.isFrozen(p) && Object.isFrozen(p.safetyGate) && Object.isFrozen(p.permission));
  sv.resetSafetyViewForTest();
  assert.equal(sv.safetyViewFor(stateA), sv.PENDING_SAFETY_VIEW);
});

await check("B strict parse accepts the exact shape and rejects every deviation", () => {
  const d = digestOf(stateA);
  assert.ok(sv.parseSafetyView(wire(d), d));
  const bad = {
    "wrong version": wire(d, { version: "v0" }),
    "digest of another state": wire(digestOf(stateB)),
    "digest not hex": wire("x".repeat(64)),
    "extra key": { ...wire(d), extra: 1 },
    "missing key": (() => { const w = wire(d); delete w.redFlagRuleId; return w; })(),
    "verified echoed by server": { ...wire(d), verified: true },
    "status enum": wire(d, { safetyGate: { ...wire(d).safetyGate, status: "ok" } }),
    "allowDosePrescription not boolean": wire(d, { safetyGate: { ...wire(d).safetyGate, allowDosePrescription: "true" } }),
    "candidateMode enum": wire(d, { permission: { ...wire(d).permission, candidateMode: "any" } }),
    "formalAdoption enum": wire(d, { permission: { ...wire(d).permission, formalAdoption: "yes" } }),
    "permission extra key": wire(d, { permission: { ...wire(d).permission, allow: true } }),
    "gate/permission mode mismatch": wire(d, { permission: { ...wire(d).permission, candidateMode: "limited_dose" } }),
    "blocked adoption but unlocked": wire(d, { permission: { ...wire(d).permission, formalAdoption: "blocked" } }),
    "no diagnosis but unlocked": wire(d, { safetyGate: { ...wire(d).safetyGate, allowDiagnosis: false } }),
    "completeness out of range": wire(d, { completeness: { ...wire(d).completeness, redFlag: 2 } }),
    "nonDose not boolean": wire(d, { prescription: { nonDose: 0 } }),
    "diagnosis extra key": wire(d, { diagnosis: { actionable: true, limited: false, ok: true } }),
    "red flag finding without emergency severity": wire(d, { safetyGate: { ...wire(d).safetyGate,
      redFlagFindings: [{ ruleId: "x", severity: "low", sourceQuote: "q", ruleExplanation: "r", message: "m" }] } }),
    "restoredSafetyLocked missing": (() => { const w = wire(d); delete w.restoredSafetyLocked; return w; })(),
    "restoredSafetyLocked not boolean": wire(d, { restoredSafetyLocked: "false" }),
    "no dose but restored unlocked": wire(d, { safetyGate: { ...wire(d).safetyGate, allowDosePrescription: false, candidateMode: "non_dose_only" },
      permission: { ...wire(d).permission, candidateMode: "non_dose_only" }, restoredSafetyLocked: false }),
    "truncatedPrescription missing": (() => { const w = wire(d); delete w.truncatedPrescription; return w; })(),
    "riskFollowup missing": (() => { const w = wire(d); delete w.riskFollowup; return w; })(),
    "riskFollowup extra key": wire(d, { riskFollowup: { ...wire(d).riskFollowup, html: "<b>" } }),
    "riskFollowup timeline not a list": wire(d, { riskFollowup: { markdown: "x", timelineItems: "第3日" } }),
    "riskFollowup timeline item without action": wire(d, { riskFollowup: { markdown: "x", timelineItems: [{ time: "第3日", indicators: [], triggers: [] }] } }),
    "medicationRiskNotes missing": (() => { const w = wire(d); delete w.medicationRiskNotes; return w; })(),
    "medicationRiskNotes entry extra key": wire(d, { medicationRiskNotes: [{ source: "a", visible: "b", hide: true }] }),
    "medicationRiskNotes identical projection": wire(d, { medicationRiskNotes: [{ source: "a", visible: "a" }] }),
    "medicationRiskNotes duplicate source": wire(d, { medicationRiskNotes: [{ source: "a", visible: "b" }, { source: "a", visible: "c" }] }),
    "array body": [wire(d)],
    "null": null,
  };
  for (const [label, value] of Object.entries(bad)) assert.equal(sv.parseSafetyView(value, d), undefined, label);
});

await check("C a result is bound to the state it was requested for (no stale reuse)", async () => {
  sv.resetSafetyViewForTest();
  const view = await sv.requestSafetyView(stateA, transportOf((body) => ({ ok: true, body: wire(body.stateDigest) })));
  assert.ok(view && view.verified === true);
  assert.equal(sv.safetyViewFor(stateA), view);
  assert.equal(sv.safetyViewFor(stateB), sv.PENDING_SAFETY_VIEW, "状态 B 不得读到状态 A 的结果");
  assert.equal(sv.safetyViewFor({ ...stateA, chiefComplaint: "胃脘胀痛3天 " }), sv.PENDING_SAFETY_VIEW, "尾部空格也是另一份状态");
  // 规范化：键顺序不同、值为 undefined 的键，是同一份状态。
  assert.equal(sv.safetyViewFor({ chiefComplaint: stateA.chiefComplaint, patient: { age: 40, sex: "女" }, phase: "question", id: "synthetic-a", note: undefined }), view);
  // 服务端回显成别的状态的摘要（如串号、缓存错配）：丢弃。
  sv.resetSafetyViewForTest();
  const crossed = await sv.requestSafetyView(stateB, transportOf(() => ({ ok: true, body: wire(digestOf(stateA)) })));
  assert.equal(crossed, undefined);
  assert.equal(sv.safetyViewFor(stateB), sv.PENDING_SAFETY_VIEW);
  // 请求体里的摘要就是规范化状态的 SHA-256，病例状态逐字节原样发出。
  let seen;
  await sv.requestSafetyView(stateA, transportOf((body) => { seen = body; return { ok: false, body: null }; }));
  assert.equal(seen.stateDigest, digestOf(stateA));
  assert.equal(sv.safetyViewStateKey(seen.caseState), sv.safetyViewStateKey(stateA));
});

await check("C3 the gate's own two output fields are not part of the binding; every other field is", () => {
  const stamped = { ...stateA, completeness: wire("").completeness, safetyGate: wire("").safetyGate };
  assert.equal(sv.safetyViewStateKey(stamped), sv.safetyViewStateKey(stateA), "写回闸门与完整度以后仍是同一份状态");
  assert.equal(digestOf(stamped), digestOf(stateA));
  assert.deepEqual(Object.keys(sv.safetyViewInput(stamped)).sort(), Object.keys(stateA).sort());
  for (const [label, other] of Object.entries({
    safetyLocked: { ...stateA, safetyLocked: true }, phase: { ...stateA, phase: "done" },
    emergencyClearance: { ...stateA, emergencyClearance: { confirmedAt: "2026-12-13T00:00:00.000Z" } },
    customerId: { ...stateA, customerId: "other" }, lastError: { ...stateA, lastError: { phase: "assess", message: "x" } },
  })) assert.notEqual(sv.safetyViewStateKey(other), sv.safetyViewStateKey(stateA), `${label} 是绑定的一部分`);
  assert.equal(sv.parseSafetyView(wire(digestOf(stateA), { riskFollowup: null }), digestOf(stateA))?.riskFollowup, null, "服务端没有确定性随访时为 null");
});

await check("C2 write and export must recheck, even after a successful preview", async () => {
  sv.resetSafetyViewForTest();
  const ok = transportOf(() => ({ok:true, body:wire(digestOf(stateA))}));
  const unavailable = transportOf(() => ({ok:false, body:null}));
  assert.ok(await sv.requestSafetyView(stateA, ok));
  assert.equal(await sv.requestSafetyView(stateA, unavailable, {fresh:true}), undefined);
  const controller = new AbortController();
  controller.abort();
  assert.equal(await sv.requestSafetyView(stateA, ok, {signal:controller.signal}), undefined);
  sv.resetSafetyViewForTest();
  assert.ok(await sv.requestSafetyView(stateA, ok, {fresh:true}));
  assert.equal(sv.safetyViewFor(stateA), sv.PENDING_SAFETY_VIEW);
});
await check("D failure, timeout, abort, non-2xx, throw and garbage stay unverified and uncached", async () => {
  const cases = {
    "http error": transportOf(() => ({ ok: false, body: wire(digestOf(stateA)) })),
    "throws": async () => { throw new Error("offline"); },
    "garbage": transportOf(() => ({ ok: true, body: "<html>" })),
    "timeout": () => new Promise(() => {}),
  };
  for (const [label, transport] of Object.entries(cases)) {
    sv.resetSafetyViewForTest();
    const view = await sv.requestSafetyView(stateA, transport, { timeoutMs: 30 });
    assert.equal(view, undefined, label);
    assert.equal(sv.safetyViewFor(stateA), sv.PENDING_SAFETY_VIEW, label);
  }
  sv.resetSafetyViewForTest();
  const controller = new AbortController();
  const late = sv.requestSafetyView(stateA, transportOf(async (body) => {
    controller.abort();
    return { ok: true, body: wire(body.stateDigest) };
  }), { signal: controller.signal });
  assert.equal(await late, undefined, "中止后到达的结果不得采用");
  assert.equal(sv.safetyViewFor(stateA), sv.PENDING_SAFETY_VIEW);
});

function clientClosure(entry) {
  const seen = new Set([entry]);
  const queue = [entry];
  const problems = [];
  while (queue.length) {
    const file = queue.shift();
    if (file.endsWith(".json")) continue;
    const code = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    for (const m of code.matchAll(/(?:^|\n)\s*(import|export)\s+(type\s+)?[^;"']*?from\s*["']([^"']+)["']|(?:^|\n)\s*import\s*["']([^"']+)["']/g)) {
      if (m[2]) continue;
      const spec = m[3] || m[4];
      if (spec === "server-only" || spec.startsWith("node:")) { problems.push(`${spec} in ${file}`); continue; }
      if (!spec.startsWith(".") && !spec.startsWith("@/")) continue;
      const base = spec.startsWith("@/") ? join(SRC, spec.slice(2)) : resolve(dirname(file), spec);
      const hit = [base, `${base}.ts`, `${base}.tsx`, `${base}.json`, join(base, "index.ts")].find((c) => existsSync(c) && statSync(c).isFile());
      if (!hit) { problems.push(`unresolved ${spec} in ${file}`); continue; }
      if (!seen.has(hit)) { seen.add(hit); queue.push(hit); }
    }
  }
  return { files: [...seen], problems };
}

await check("E the browser module stays out of the safety layer and server modules", () => {
  const { files, problems } = clientClosure(join(SRC, "lib/safety-view.ts"));
  assert.deepEqual(problems, []);
  const rel = files.map((f) => f.slice(ROOT.length + 1));
  assert.ok(!rel.some((f) => /diagnosis-safety\.ts$|\.server\./.test(f)), rel.join(", "));
  const server = readFileSync(join(SRC, "lib/safety-view.server.ts"), "utf8");
  assert.match(server, /^import "server-only";/, "服务端构建器必须标 server-only");
  for (const fn of ["withSafetyGate", "derivePrescriptionPermission", "deriveSafetyLocked", "detectProgrammaticRedFlags",
    "hasActionableM03Diagnosis", "isLimitedDiagnosisText", "isNonDosePrescriptionText", "redFlagRuleIdForMessage", "buildSafetyLimitedPrescription",
    "reconcileRestoredCaseState", "buildDeterministicRiskFollowupPayload", "clinicianVisibleMedicationRiskNote"]) {
    assert.match(server, new RegExp(`\\b${fn}\\(`), `服务端必须调用确定性层自己的 ${fn}，不得复制`);
  }
  const route = readFileSync(join(SRC, "app/api/diagnosis/safety-view/route.ts"), "utf8");
  assert.match(route, /readCustomerBoundCaseStateRequest\(req\)/, "病例必须经认证客户绑定");
  assert.doesNotMatch(route, /fetch\(|callDiagnosisStream|console\./, "路由不调模型、不外联、不打印内容");
  const archive = readFileSync(join(SRC, "lib/request-archive.server.ts"), "utf8");
  assert.doesNotMatch(archive, /safety-view/, "安全核对请求不进临床留存闭集（只是页面状态的确定性函数）");
  const proxy = readFileSync(join(SRC, "proxy.ts"), "utf8");
  assert.doesNotMatch(proxy.match(/const MODEL_API_PATHS = new Set\(\[[\s\S]*?\]\)/)?.[0] || "", /safety-view/, "不调模型，不进模型限流名单");
  const classification = readFileSync(join(SRC, "lib/api-route-classification.ts"), "utf8");
  assert.match(classification, /CUSTOMER_BOUND_API_ROUTES[\s\S]*"src\/app\/api\/diagnosis\/safety-view\/route\.ts"/);
});

await check("F counter-proofs: removing each guard makes the matching check fail", async () => {
  const source = readFileSync(join(SRC, "lib/safety-view.ts"), "utf8");
  const mutations = [
    ["digest binding", "|| row.stateDigest !== requestedDigest", "", (m) => m.parseSafetyView(wire(digestOf(stateB)), digestOf(stateA)) !== undefined],
    ["exact top keys", "!exactKeys(row, TOP_KEYS) || ", "", (m) => m.parseSafetyView({ ...wire(digestOf(stateA)), extra: 1 }, digestOf(stateA)) !== undefined],
    ["lock definition", '&& row.safetyLocked !== true) return undefined;', '&& false) return undefined;',
      (m) => m.parseSafetyView(wire(digestOf(stateA), { permission: { ...wire("").permission, formalAdoption: "blocked" } }), digestOf(stateA)) !== undefined],
    ["restored lock definition", '&& row.restoredSafetyLocked !== true) return undefined;', '&& false) return undefined;',
      (m) => m.parseSafetyView(wire(digestOf(stateA), { safetyGate: { ...wire("").safetyGate, allowDosePrescription: false, candidateMode: "non_dose_only" },
        permission: { ...wire("").permission, candidateMode: "non_dose_only" }, restoredSafetyLocked: false }), digestOf(stateA)) !== undefined],
    ["pending dose", 'allowDosePrescription: false,\n    candidateMode: "non_dose_only"', 'allowDosePrescription: true,\n    candidateMode: "non_dose_only"',
      (m) => m.PENDING_SAFETY_VIEW.safetyGate.allowDosePrescription !== false],
    ["abort after response", "if (!response || !response.ok || options.signal?.aborted) return undefined;", "if (!response || !response.ok) return undefined;",
      async (m) => {
        const controller = new AbortController();
        const view = await m.requestSafetyView(stateA, transportOf(async (body) => {
          controller.abort();
          return { ok: true, body: wire(body.stateDigest) };
        }), { signal: controller.signal });
        return view !== undefined;
      }],
  ];
  for (const [label, from, to, probe] of mutations) {
    assert.ok(source.includes(from), `mutation anchor missing: ${label}`);
    const mutated = source.replace(from, to);
    const m = jiti.evalModule(mutated, { filename: join(SRC, "lib/safety-view.mutant.ts"), async: false });
    assert.ok(await probe(m), `counter-proof did not bite: ${label}`);
  }
});

// ─── G. 浏览器侧接线 ─────────────────────────────────────────────────────────────
// 用一组「任意但确定」的安全判定当服务端（不加载 diagnosis-safety）：核对结果由它算出、经真实的严格解析器进缓存，
// 浏览器侧只读缓存。两边绑定的是同一段状态转换（followup-display-state-core.ts）。真实规则下的逐项相同见
// test-rebuild-safety-view-route（加载 diagnosis-safety）。
const kernelPath = join(SRC, "lib/safety-view-case.ts");
const kernel = await jiti.import(kernelPath);
const core = await jiti.import(join(SRC, "lib/followup-display-state-core.ts"));
const browserFollowup = await jiti.import(join(SRC, "lib/followup-display-state-browser.ts"));
const storageCore = await jiti.import(join(SRC, "lib/warning-display-storage-core.ts"));
const browserStorage = await jiti.import(join(SRC, "lib/warning-display-storage-browser.ts"));
const binding = await jiti.import(join(SRC, "lib/warning-display-binding.ts"));
const { createInitialCaseState } = await jiti.import(join(SRC, "lib/diagnosis-types.ts"));

// 服务端一侧的替身：闸门只看病历（主诉、舌象、病例里的显式标记），不看 completeness / safetyGate。
const fakeGate = (state) => {
  const red = /呕血|胸痛/.test(state.chiefComplaint || "");
  const noDiagnosis = !(state.chiefComplaint || "").trim();
  const needs = !state.tongue;
  const candidateMode = noDiagnosis ? "blocked" : red ? "limited_dose" : needs ? "limited_dose" : "full_dose";
  return {
    status: red ? "red_flag" : noDiagnosis || needs ? "needs_information" : "ready",
    allowDiagnosis: !noDiagnosis, allowDosePrescription: !noDiagnosis && !/妊娠/.test(state.pastHistory || ""),
    candidateMode, action: red ? "refer_or_emergency" : needs ? "complete_before_prescription" : "proceed",
    missingItems: needs ? ["舌象"] : [], missingItemCodes: [], redFlags: red ? ["需先排除急危重情况"] : [], advisories: [],
    reasons: [red ? "存在急危重线索" : "可进入辅助推理"],
  };
};
const fakeCompleteness = (state) => ({ level: state.tongue ? "C" : "B", redFlag: 0.8, infoGain: state.tongue ? 0.7 : 0.5, managementImpact: 0.6, answerability: 0.7 });
const fakePermission = (state) => {
  const gate = fakeGate(state);
  return { candidateMode: gate.candidateMode, formalAdoption: gate.status === "red_flag" || !gate.allowDiagnosis ? "blocked" : "eligible_after_doctor_confirmation",
    reasons: gate.redFlags };
};
const serverPort = {
  withSafetyGate: (state) => ({ ...state, completeness: fakeCompleteness(state), safetyGate: fakeGate(state) }),
  reconcileRestoredCaseState: (state) => {
    const gated = serverPort.withSafetyGate(state);
    const gate = gated.safetyGate;
    return { ...gated, safetyLocked: !gate.allowDiagnosis || !gate.allowDosePrescription ? true : state.safetyLocked === true, lastError: state.lastError };
  },
  formalAdoptionBlocked: (state) => fakePermission(state).formalAdoption === "blocked",
};
const serverReducers = core.createFollowupDisplayReducers(serverPort);
const fakeServerView = (state, digest) => {
  const gate = fakeGate(state);
  const permission = fakePermission(state);
  return {
    version: sv.SAFETY_VIEW_VERSION, stateDigest: digest, completeness: fakeCompleteness(state), safetyGate: gate, permission,
    safetyLocked: !gate.allowDiagnosis || permission.formalAdoption === "blocked",
    restoredSafetyLocked: serverPort.reconcileRestoredCaseState(state).safetyLocked === true,
    programmaticRedFlags: gate.redFlags, redFlagRuleId: gate.redFlags.length ? "acute-cardiac-event" : "",
    diagnosis: { actionable: Boolean(state.diagnosis), limited: false }, prescription: { nonDose: false },
    limitedPrescription: "## 当前结论\n不含剂量", truncatedPrescription: "## 当前结论\n候选方药未完整生成",
    riskFollowup: { markdown: `## 随访建议\n${state.chiefComplaint || "未采集"}：3日后复诊`, timelineItems: [{ time: "第3日", action: "复诊", indicators: ["症状变化"], triggers: [] }] },
    medicationRiskNotes: [{ source: "孕妇禁用；忌生冷", visible: "忌生冷" }],
  };
};
let serverUp = true;
let serverCalls = 0;
const fakeServer = async (body) => {
  serverCalls += 1;
  if (!serverUp) return { ok: false, body: null };
  const request = JSON.parse(body);
  return { ok: true, body: fakeServerView(request.caseState, request.stateDigest) };
};
const freshKernel = () => { sv.resetSafetyViewForTest(); serverUp = true; serverCalls = 0; kernel.installSafetyViewTransport(fakeServer); };
const caseOf = (over) => ({ ...createInitialCaseState(), id: "synthetic-kernel", phase: "assess", patient: { sex: "女", age: 40 },
  chiefComplaint: "胃脘胀痛3天", tongue: "舌淡红", prescription: "## 候选方药\n陈皮 6g", ...over });
const same = (left, right, label) => assert.equal(binding.stableWarningJson(left), binding.stableWarningJson(right), label);

await check("G1 an unverified case carries no gate conclusion and no lock; what is shown is the non-permitting gate", () => {
  freshKernel();
  for (const state of [caseOf({}), caseOf({ chiefComplaint: "突发胸痛1小时" }), caseOf({ safetyLocked: true })]) {
    const written = kernel.withSafetyGate(state);
    assert.equal(written.safetyGate, undefined, "未核对不写闸门");
    assert.equal(written.completeness.level, "A", "完整度写最低档");
    assert.equal(written.safetyLocked, state.safetyLocked, "未核对不改锁");
    assert.equal(kernel.caseSafetyVerified(written), false);
    assert.equal(kernel.deriveSafetyLocked(state), false, "未核对不写安全锁（等待状态不进病例）");
    assert.equal(kernel.deriveSafetyLocked(state, { truncated: true }), true, "页面自己的附加锁照常生效");
    const shown = kernel.evaluateSafetyGate(state);
    assert.equal(kernel.isPendingSafetyGate(shown), true);
    assert.equal(shown.allowDiagnosis, false);
    assert.equal(shown.allowDosePrescription, false);
    assert.equal(kernel.derivePrescriptionPermission(state).formalAdoption, "blocked");
    assert.deepEqual(kernel.detectProgrammaticRedFlags(state), []);
    assert.equal(kernel.diagnosisTextExecutable({ ...state, diagnosis: "诊断：气滞证" }), false);
    assert.equal(kernel.deterministicRiskFollowup(state), undefined, "未核对时没有随访正文，页面不自造");
    assert.equal(kernel.truncatedPrescriptionNotice(state), undefined);
    assert.equal(kernel.visibleMedicationRiskNote("孕妇禁用；忌生冷", state), "孕妇禁用；忌生冷", "未核对时不隐藏任何说明书条款");
    const restored = kernel.reconcileRestoredCaseState(state);
    assert.equal(restored.safetyGate, undefined);
    assert.equal(restored.safetyLocked, state.safetyLocked);
  }
  assert.equal(serverCalls, 0, "同步读不发请求");
});

await check("G2 verify first, then transform: the result equals the server-side step; failure and abort stay unverified and uncached", async () => {
  freshKernel();
  const lockStep = (port, lock) => (state) => { const gated = port.withSafetyGate(state); return { ...gated, safetyLocked: lock(gated) }; };
  const serverStep = lockStep(serverPort, (gated) => !gated.safetyGate.allowDiagnosis || serverPort.formalAdoptionBlocked(gated));
  const browserStep = lockStep(kernel, (gated) => kernel.deriveSafetyLocked(gated));
  for (const state of [caseOf({ safetyLocked: false }), caseOf({ chiefComplaint: "突发胸痛1小时", safetyLocked: false }), caseOf({ chiefComplaint: "", safetyLocked: false })]) {
    const result = await kernel.verifiedCaseSafety(() => browserStep(state));
    assert.equal(result.verified, true);
    same(result.value, serverStep(state), `候选方药完成那一步（闸门 + 安全锁）：${state.chiefComplaint}`);
    assert.equal(kernel.caseSafetyVerified(result.value), true);
  }
  assert.equal((await kernel.verifiedCaseSafety(() => browserStep(caseOf({ chiefComplaint: "突发胸痛1小时", safetyLocked: false })))).value.safetyLocked, true, "红旗一步上锁");
  const before = serverCalls;
  assert.equal((await kernel.verifiedCaseSafety(() => browserStep(caseOf({ safetyLocked: false })))).verified, true);
  assert.equal(serverCalls, before, "已核对过的同一份状态不重复请求");
  // 取不到：未核对，不写结论，不落缓存；结果之后到达可补核。
  serverUp = false;
  const down = caseOf({ chiefComplaint: "头痛2天", safetyLocked: false });
  const failed = await kernel.verifiedCaseSafety(() => browserStep(down), { retries: 0 });
  assert.equal(failed.verified, false);
  assert.equal(failed.value.safetyGate, undefined);
  assert.equal(failed.value.safetyLocked, false);
  assert.equal(kernel.settleCaseSafety(failed.value, "derive"), undefined, "结果未到不能补核");
  serverUp = true;
  const controller = new AbortController();
  controller.abort();
  assert.equal((await kernel.verifiedCaseSafety(() => browserStep(down), { signal: controller.signal })).verified, false, "已中止的运行不取、不采用");
  assert.equal(kernel.isPendingSafetyGate(kernel.evaluateSafetyGate(down)), true);
  assert.ok(await kernel.requestCaseSafetyView(failed.value));
  same(kernel.settleCaseSafety(failed.value, "derive"), serverStep(down), "补核连同安全锁一起补写，与当时核对到的结果相同");
  same(kernel.settleCaseSafety(failed.value), { ...serverPort.withSafetyGate(down), safetyLocked: false }, "只补闸门时不动锁");
});

await check("G3 a result is never applied to another state; writing the gate back keeps the key, any other change does not", async () => {
  freshKernel();
  const a = caseOf({});
  const gatedA = (await kernel.verifiedCaseSafety(() => kernel.withSafetyGate(a))).value;
  assert.equal(gatedA.safetyGate.status, "ready");
  assert.equal(kernel.evaluateSafetyGate(gatedA).status, "ready", "带着闸门的同一份病例仍读到同一结果");
  for (const [label, other] of Object.entries({
    record: { ...a, chiefComplaint: "突发胸痛1小时" }, lock: { ...gatedA, safetyLocked: true },
    phase: { ...gatedA, phase: "done" }, result: { ...gatedA, riskAssessment: "## 随访\n复诊" },
  })) {
    assert.equal(kernel.isPendingSafetyGate(kernel.evaluateSafetyGate(other)), true, `${label}：另一份状态读不到 A 的结果`);
    assert.equal(kernel.settleCaseSafety(other), undefined, `${label}：不能用 A 的结果补核`);
    assert.equal(kernel.withSafetyGate(other).safetyGate, undefined, label);
  }
  // 慢请求：A 的结果在页面已经换成 B 之后才到，只记在 A 名下。
  sv.resetSafetyViewForTest();
  let release;
  kernel.installSafetyViewTransport(async (body) => { await new Promise((resolve) => { release = resolve; }); return fakeServer(body); });
  const slow = kernel.requestCaseSafetyView(a);
  for (let i = 0; !release && i < 50; i += 1) await new Promise((resolve) => setTimeout(resolve, 2));
  const b = { ...a, chiefComplaint: "突发胸痛1小时" };
  release();
  assert.ok(await slow);
  assert.equal(kernel.isPendingSafetyGate(kernel.evaluateSafetyGate(b)), true, "迟到的旧结果不套到新状态");
  assert.equal(kernel.evaluateSafetyGate(a).status, "ready");
  kernel.installSafetyViewTransport(fakeServer);
});

await check("G4 restore never trusts a persisted gate, never locks for good while unverified, and redoes the same restore once verified", async () => {
  freshKernel();
  const obsolete = { status: "ready", allowDiagnosis: true, allowDosePrescription: true, action: "proceed", missingItems: [], redFlags: [], reasons: [] };
  const payloads = {
    "old ready gate on a red-flag record": caseOf({ phase: "done", chiefComplaint: "突发胸痛1小时", safetyGate: obsolete, safetyLocked: false, riskAssessment: "## 随访\n复诊" }),
    "provenance lock survives": caseOf({ phase: "done", safetyGate: obsolete, safetyLocked: true, riskAssessment: "## 随访\n复诊" }),
    "pending-shaped gate was saved": caseOf({ phase: "done", safetyGate: sv.PENDING_SAFETY_VIEW.safetyGate, safetyLocked: false }),
    "interrupted run": caseOf({ phase: "prescribe", safetyGate: obsolete, prescription: undefined }),
  };
  for (const [label, payload] of Object.entries(payloads)) {
    sv.resetSafetyViewForTest();
    const raw = JSON.parse(JSON.stringify(payload));
    const runningPhase = label === "interrupted run" ? "prescribe" : undefined;
    const provisional = browserFollowup.restoreWarningDisplayCase(raw, runningPhase);
    assert.equal(provisional.safetyGate, undefined, `${label}: 持久化的闸门不被采信`);
    assert.equal(provisional.safetyLocked === true, payload.safetyLocked === true, `${label}: 未核对时不新写锁`);
    assert.equal(kernel.caseSafetyVerified(provisional), false);
    serverUp = false;
    assert.equal(await browserFollowup.verifiedRestoredCase(provisional, { retries: 0 }), undefined, `${label}: 取不到就保持未核对`);
    serverUp = true;
    const restored = await browserFollowup.verifiedRestoredCase(provisional);
    assert.ok(restored && kernel.caseSafetyVerified(restored), label);
    same(restored, serverReducers.restoreWarningDisplayCase(JSON.parse(JSON.stringify(payload)), runningPhase), `${label}: 与服务端口径的恢复逐字相同`);
    assert.equal(await browserFollowup.verifiedRestoredCase(restored), restored, "已核对的病例原样返回");
  }
  const red = await browserFollowup.verifiedRestoredCase(browserFollowup.restoreWarningDisplayCase(JSON.parse(JSON.stringify(payloads["old ready gate on a red-flag record"]))));
  assert.equal(red.safetyGate.status, "red_flag", "旧的 ready 闸门按当前规则重算成红旗");
  const unlocked = await browserFollowup.verifiedRestoredCase(browserFollowup.restoreWarningDisplayCase(JSON.parse(JSON.stringify(payloads["pending-shaped gate was saved"]))));
  assert.equal(unlocked.safetyLocked, false, "即使存进去的是等待状态的闸门，恢复后也不会永久锁住");
  assert.equal(unlocked.safetyGate.status, "ready");
  assert.equal(await browserFollowup.verifiedRestoredCase({ ...unlocked, safetyGate: undefined }), undefined, "不是本模块恢复出来的未核对病例不重做");
});

await check("G5 server and browser run the same transitions: identical cases for M05 completion, accepted prescription and restore", async () => {
  freshKernel();
  const reasoning = { schemaVersion: "tcm-cdss-reasoning-v2", stage: "prescribe",
    formula: { candidates: [{ name: "二陈汤", herbs: [{ name: "陈皮", dose: "6g", role: "君" }, { name: "半夏", dose: "9g", role: "臣" }],
      formulaAnalysis: "陈皮理气，半夏燥湿化痰。", decoction: { doseCount: "7剂", method: "水煎服，日一剂，分两次温服", course: "7日", followUpNode: "服完复诊" } }], modifications: [] } };
  const accepted = (locked) => ({ caseId: "synthetic-kernel", reasoning, auditSection: "## 处方安全总评\n未见配伍禁忌", followupSection: "## 随访建议\n3日后复诊",
    followupTimeline: [{ time: "第3日", action: "复诊", indicators: ["症状变化"], triggers: [] }], serverSafetyLocked: locked,
    revision: { source: "herb_workbench", candidateIndex: 0, herbHash: "sha256-test", auditedAt: "2026-12-13T00:00:00.000Z", auditResult: "PASS" } });
  const m05 = { content: "## 处方安全总评\n未见配伍禁忌\n\n## 随访建议\n3日后复诊", followupTimeline: [{ time: "第3日", action: "复诊", indicators: ["症状变化"], triggers: [] }] };
  let compared = 0;
  for (const state of [caseOf({ customerId: "tenant-a" }), caseOf({ chiefComplaint: "突发胸痛1小时" }), caseOf({ tongue: undefined }), caseOf({ pastHistory: "妊娠12周" }),
    caseOf({ safetyLocked: true, safetyGate: fakeGate(caseOf({})), completeness: fakeCompleteness(caseOf({})) })]) {
    const steps = {
      "M05 completion": [() => serverReducers.applyCompletedM05DisplayResult(state, m05), () => browserFollowup.applyCompletedM05DisplayResult(state, m05)],
      "accepted (edited)": [() => serverReducers.applyAcceptedPrescriptionDisplayResult(state, accepted(false), false), () => browserFollowup.applyAcceptedPrescriptionDisplayResult(state, accepted(false), false)],
      "accepted (committed)": [() => serverReducers.applyAcceptedPrescriptionDisplayResult(state, accepted(false)), () => browserFollowup.applyAcceptedPrescriptionDisplayResult(state, accepted(false))],
      "accepted (server lock)": [() => serverReducers.applyAcceptedPrescriptionDisplayResult(state, accepted(true)), () => browserFollowup.applyAcceptedPrescriptionDisplayResult(state, accepted(true))],
      "restore": [() => serverReducers.restoreWarningDisplayCase(JSON.parse(JSON.stringify(state))), () => browserFollowup.restoreStoredWarningDisplayCase(JSON.parse(JSON.stringify(state)))],
    };
    for (const [label, [onServer, inBrowser]] of Object.entries(steps)) {
      const result = await kernel.verifiedCaseSafety(inBrowser);
      assert.equal(result.verified, true, label);
      same(result.value, onServer(), `${label}（${state.chiefComplaint}）`);
      compared += 1;
    }
  }
  assert.equal(compared, 25);
  // 没核对到时：同一转换的其余字段照写，只是不带闸门结论。
  serverUp = false;
  sv.resetSafetyViewForTest();
  const unverified = await kernel.verifiedCaseSafety(() => browserFollowup.applyCompletedM05DisplayResult(caseOf({ chiefComplaint: "眩晕1周" }), m05), { retries: 0 });
  assert.equal(unverified.verified, false);
  assert.equal(unverified.value.phase, "done");
  assert.equal(unverified.value.safetyGate, undefined);
  same({ ...unverified.value, completeness: undefined }, { ...serverReducers.applyCompletedM05DisplayResult(caseOf({ chiefComplaint: "眩晕1周" }), m05), completeness: undefined, safetyGate: undefined },
    "除闸门的两个输出字段外与服务端一致");
  serverUp = true;
});

await check("G6 a snapshot gets the stored receipt only when its stored view was verified", async () => {
  freshKernel();
  const payload = { caseState: caseOf({ phase: "done", riskAssessment: "## 随访\n复诊" }), runningPhase: undefined };
  const stored = await kernel.verifiedCaseSafety(() => storageCore.storedWarningCaseWith(browserFollowup.restoreStoredWarningDisplayCase, payload));
  assert.equal(stored.verified, true);
  same(stored.value, storageCore.storedWarningCaseWith(serverReducers.restoreWarningDisplayCase, payload), "存储视图与服务端复算的相同");
  // 没有已安装的回执：不发请求，直接不挂。
  const calls = serverCalls;
  assert.equal(await browserStorage.matchingWarningStorageReceipt(payload, payload.caseState, undefined, () => true), undefined);
  assert.equal(await browserStorage.matchingWarningStorageReceipt(payload, payload.caseState, null, () => true), undefined);
  assert.equal(serverCalls, calls);
  assert.equal(await browserStorage.matchingWarningStorageReceipt(payload, payload.caseState, { receipt: {} }, () => false), undefined, "页面已变化");
});

await check("G7 every module the page now reaches for safety stays out of diagnosis-safety, server modules and node built-ins", () => {
  for (const entry of ["safety-view-case", "followup-display-state-browser", "followup-display-state-core", "warning-display-storage-browser",
    "warning-display-storage-core", "diagnosis-safety-text"]) {
    const { files, problems } = clientClosure(join(SRC, "lib", `${entry}.ts`));
    assert.deepEqual(problems, [], entry);
    const rel = files.map((f) => f.slice(ROOT.length + 1));
    assert.ok(!rel.some((f) => /\/diagnosis-safety\.ts$|\.server\./.test(f)), `${entry}: ${rel.filter((f) => /diagnosis-safety\.ts$|\.server\./.test(f)).join(", ")}`);
  }
  // 服务端入口仍绑定确定性安全层自己的函数（与浏览器入口共用 core）。
  const serverEntry = readFileSync(join(SRC, "lib/followup-display-state.ts"), "utf8");
  assert.match(serverEntry, /from "\.\/diagnosis-safety"/);
  assert.match(serverEntry, /createFollowupDisplayReducers\(/);
  const browserEntry = readFileSync(join(SRC, "lib/followup-display-state-browser.ts"), "utf8");
  assert.match(browserEntry, /createFollowupDisplayReducers\(browserCaseSafetyPort\)/);
  const page = readFileSync(join(SRC, "app/diagnosis/DiagnosisClient.tsx"), "utf8");
  assert.doesNotMatch(page, /from "@\/lib\/(?:diagnosis-safety|followup-display-state|warning-display-storage|patient-relevant-medication-risk)"/,
    "页面只引浏览器入口");
});

await check("H counter-proofs on the browser wiring: each minimal mutation is caught", async () => {
  const source = readFileSync(kernelPath, "utf8");
  const probeState = caseOf({ chiefComplaint: "耳鸣1月", safetyLocked: false });
  const mutations = [
    ["unverified must not write a lock", "return Boolean((isVerifiedSafetyView(view) && view.safetyLocked) ||", "return Boolean(!isVerifiedSafetyView(view) || view.safetyLocked ||",
      async (m) => { sv.resetSafetyViewForTest(); return m.deriveSafetyLocked(probeState) !== false; }],
    ["unverified must not write a gate", "return { ...state, completeness: UNVERIFIED_COMPLETENESS, safetyGate: undefined };",
      "return { ...state, completeness: UNVERIFIED_COMPLETENESS, safetyGate: PENDING_SAFETY_VIEW.safetyGate };",
      async (m) => { sv.resetSafetyViewForTest(); return m.withSafetyGate(probeState).safetyGate !== undefined; }],
    ["a failed request is not a verification", "if (views.some((view) => !view)) break;", "if (views.some((view) => !view)) return { value: attempt.value, verified: true };",
      async (m) => {
        sv.resetSafetyViewForTest(); m.installSafetyViewTransport(async () => ({ ok: false, body: null }));
        return (await m.verifiedCaseSafety(() => m.withSafetyGate(probeState), { retries: 0 })).verified !== false;
      }],
    ["restore must take the server's restore lock", "safetyLocked: view.restoredSafetyLocked, lastError: state.lastError }", "safetyLocked: state.safetyLocked, lastError: state.lastError }",
      async (m) => {
        sv.resetSafetyViewForTest(); m.installSafetyViewTransport(fakeServer);
        const pregnant = caseOf({ pastHistory: "妊娠12周", safetyLocked: false });
        const result = await m.verifiedCaseSafety(() => m.reconcileRestoredCaseState(pregnant));
        return result.verified && result.value.safetyLocked !== true;
      }],
    ["settle only with the exact view", "if (!isVerifiedSafetyView(view)) return undefined;\n  return {\n    ...state, completeness: view.completeness, safetyGate: view.safetyGate,",
      "return {\n    ...state, completeness: view.completeness, safetyGate: view.safetyGate,",
      async (m) => { sv.resetSafetyViewForTest(); return m.settleCaseSafety(probeState) !== undefined; }],
  ];
  for (const [label, from, to, probe] of mutations) {
    assert.ok(source.includes(from), `mutation anchor missing: ${label}`);
    const mutant = jiti.evalModule(source.replace(from, to), { filename: join(SRC, "lib/safety-view-case.mutant.ts"), async: false });
    assert.ok(await probe(mutant), `counter-proof did not bite: ${label}`);
  }
  // 键里带上闸门字段（safety-view.ts 的 safetyViewInput 失效）时，写回闸门的病例就读不到自己的结果了。
  const viewSource = readFileSync(join(SRC, "lib/safety-view.ts"), "utf8");
  const keyAnchor = "return stableWarningJson(safetyViewInput(state));";
  assert.ok(viewSource.includes(keyAnchor), "mutation anchor missing: key ignores gate fields");
  const mutantView = jiti.evalModule(viewSource.replace(keyAnchor, "return stableWarningJson(state);"), { filename: join(SRC, "lib/safety-view.mutant2.ts"), async: false });
  const stamped = { ...stateA, completeness: wire("").completeness, safetyGate: wire("").safetyGate };
  assert.notEqual(mutantView.safetyViewStateKey(stamped), mutantView.safetyViewStateKey(stateA), "counter-proof did not bite: key ignores gate fields");
  sv.resetSafetyViewForTest();
  kernel.installSafetyViewTransport(undefined);
});

console.log(failures === 0 ? "all safety-view checks passed" : `${failures} safety-view check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
