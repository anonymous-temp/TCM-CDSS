#!/usr/bin/env node
// 医生页面安全核对结果的绑定层（src/lib/safety-view.ts）独立测试。不调模型、不发网络、不加载 diagnosis-safety；约 150MB 内存。
//
// 证明：
//   A. 未核对一律最保守：PENDING_SAFETY_VIEW 不允许辨证、不允许剂量、不可正式采纳、上锁、处方按不含剂量处理；
//   B. 严格解析：版本、字段集合、摘要（必须等于页面自己发出那份病例状态的 SHA-256）、枚举、自洽关系任一不符即丢弃；
//   C. 旧请求不套新状态：病例状态 A 的结果只记在 A 名下，状态 B 仍是「未核对」；摘要回显成别的状态的也丢弃；
//   D. 失败、超时、中止、HTTP 非 2xx、抛错一律返回 undefined 且不写缓存；
//   E. 页面侧闭包不含 diagnosis-safety、*.server.* 与 node 内置模块（本模块可以进浏览器）；
//   F. 反证：每条守卫拆掉后对应检查确实失败（同进程内对解析器做最小变异）。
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
  assert.ok(!rel.some((f) => /diagnosis-safety|\.server\./.test(f)), rel.join(", "));
  const server = readFileSync(join(SRC, "lib/safety-view.server.ts"), "utf8");
  assert.match(server, /^import "server-only";/, "服务端构建器必须标 server-only");
  for (const fn of ["withSafetyGate", "derivePrescriptionPermission", "deriveSafetyLocked", "detectProgrammaticRedFlags",
    "hasActionableM03Diagnosis", "isLimitedDiagnosisText", "isNonDosePrescriptionText", "redFlagRuleIdForMessage", "buildSafetyLimitedPrescription"]) {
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

console.log(failures === 0 ? "all safety-view checks passed" : `${failures} safety-view check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
