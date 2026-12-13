// G1 接口契约：逐条调用真实路由处理函数，取回响应原样（不起 Next 服务、不发网络请求、不调模型）。
//
// 用法（库）：const { probeRoutes } = await import("./g1-route-probe.mjs"); const probes = await probeRoutes();
// 用法（命令行，调试用）：node scripts/quality/g1-route-probe.mjs [--only=red-flags,collect] [--out probes.json]
//
// 约束：
//   · 全部病例是脱敏合成样例（写在本文件里），不读任何真实病历、不读 .env*、不读密钥目录；
//   · globalThis.fetch 被替换成立即抛错的桩：任何需要模型或外部证据的路径都会走它自己的失败兜底，
//     这本身就是对外接口的一部分（例如 M03 的有限结果、M02 的服务端兜底问题），照样记录形状；
//   · 运行时数据（客户登记、库存、审计、阶段结果、请求留存）一律指到本次新建的临时目录，结束时删除；
//   · 管线口径由调用方的 CDSS_PIPELINE 决定（v1 / v2），本文件不改它。
//
// 返回：[{ id, method, path, variant, status, contentType, kind: "json"|"ndjson"|"empty"|"text",
//          body?, frames?, structured?, headers?, error? }]
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const PROBE_TOKEN = "g1-contract-probe-token-at-least-32-characters";
export const PROBE_CUSTOMER = "g1-customer";

/** 脱敏合成病例：不对应任何真实患者。 */
export const SYNTHETIC_CASES = {
  ordinary: {
    id: "g1-synthetic-ordinary",
    chiefComplaint: "咳嗽3天",
    patient: { sex: "女", age: 35 },
    symptoms: { 现病史: "3天前受凉后咳嗽，咳少量白痰，伴鼻塞流清涕，无发热，无胸痛。", 既往史: "否认慢性病史", 过敏史: "否认药物过敏" },
    tongue: "舌淡红苔薄白",
    pulse: "脉浮",
    vitals: { T: "36.6", P: "78", R: "18", BP: "118/76" },
  },
  critical: {
    id: "g1-synthetic-critical",
    chiefComplaint: "突发胸痛1小时",
    patient: { sex: "男", age: 60 },
    symptoms: { 现病史: "1小时前突发胸骨后压榨样疼痛，伴大汗。" },
    vitals: { T: "36.5", P: "130", R: "28", BP: "70/40", SpO2: "85%" },
  },
};

function setProbeEnvironment(runtimeRoot) {
  Object.assign(process.env, {
    NODE_ENV: "test",
    CDSS_REQUIRE_API_AUTH: "true",
    CDSS_API_TOKEN: PROBE_TOKEN,
    CDSS_API_CLIENT_ID: "g1-client",
    CDSS_API_CUSTOMER_IDS: PROBE_CUSTOMER,
    CDSS_DEFAULT_CUSTOMER_ID: PROBE_CUSTOMER,
    CDSS_CUSTOMER_ID: PROBE_CUSTOMER,
    CDSS_CUSTOMER_JIT_ENABLED: "true",
    CDSS_CLINICAL_FACTS_BACKSTOP: "false",
    REASONING_CONTRACT_SIGNING_KEY: "g1-contract-probe-reasoning-key-at-least-32-chars",
    CASE_SNAPSHOT_ENCRYPTION_KEY: "g1-contract-probe-snapshot-key-at-least-32-characters",
    CDSS_STAGE_RESULT_REUSE: "false",
    CDSS_REQUEST_ARCHIVE: "false",
    CDSS_MODEL_CALL_MEMO: "false",
    CDSS_CUSTOMER_REGISTRY_PATH: join(runtimeRoot, "customer-registry.json"),
    CDSS_TENANT_AUDIT_PATH: join(runtimeRoot, "tenant-audit.ndjson"),
    CDSS_DRUG_INVENTORY_PATH: join(runtimeRoot, "drug-inventory"),
    CDSS_STAGE_RESULT_STORE_PATH: join(runtimeRoot, "stage-results"),
    CDSS_REQUEST_ARCHIVE_PATH: join(runtimeRoot, "request-archive"),
    CDSS_MODEL_CALL_MEMO_PATH: join(runtimeRoot, "model-calls"),
  });
  // 模型与外部证据的凭证一律不给：失败兜底是被测对象，不是被绕开的东西。
  for (const key of Object.keys(process.env)) {
    if (/(_API_KEY|_BASE_URL)$/.test(key) && !key.startsWith("CDSS_")) delete process.env[key];
  }
}

function headerObject(response) {
  const keep = ["content-type", "x-cdss-stage-result", "x-cdss-customer-id", "set-cookie", "retry-after"];
  const out = {};
  for (const name of keep) {
    const value = response.headers.get(name);
    if (value !== null) out[name] = name === "set-cookie" ? "<present>" : value;
  }
  return out;
}

/** 把一条 NDJSON 响应拆成帧，并按 §3.6 取出结构化结论。 */
export function parseNdjson(raw) {
  const frames = [];
  let content = "";
  let ended = false;
  const errors = [];
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    let frame;
    try { frame = JSON.parse(line); } catch { frames.push({ __nonJson: true }); continue; }
    frames.push(frame);
    if (typeof frame.error === "string") errors.push(frame.error);
    if (frame.type || typeof frame.content !== "string") continue;
    if (frame.content === "[END]") ended = true; else content += frame.content;
  }
  const marker = "<<<CDSS_STREAM_FINAL>>>";
  const at = content.lastIndexOf(marker);
  const visible = at >= 0 ? content.slice(at + marker.length) : content;
  let structured;
  for (const match of visible.matchAll(/<!-- DIAGNOSIS_JSON_START -->([\s\S]*?)<!-- DIAGNOSIS_JSON_END -->/g)) {
    try { const value = JSON.parse(match[1]); if (value && typeof value === "object") structured = value; } catch { /* 解析不出按无 */ }
  }
  const typedFrames = frames.filter((frame) => frame && typeof frame.type === "string");
  return { frames, typedFrames, ended, errors, structured, visibleLength: visible.length };
}

async function capture(id, method, path, variant, call) {
  const entry = { id, method, path, variant };
  try {
    const response = await call();
    entry.status = response.status;
    entry.headers = headerObject(response);
    const contentType = response.headers.get("content-type") || "";
    entry.contentType = contentType.split(";")[0].trim();
    const raw = await response.text();
    if (!raw) entry.kind = "empty";
    else if (/ndjson/.test(contentType) || /^\{"content"|^\{"type"/.test(raw.trimStart()) && raw.includes("\n")) {
      entry.kind = "ndjson";
      const parsed = parseNdjson(raw);
      entry.ended = parsed.ended;
      entry.streamErrors = parsed.errors;
      entry.typedFrames = parsed.typedFrames;
      entry.structured = parsed.structured ?? null;
      entry.frameKeys = [...new Set(parsed.frames.flatMap((frame) => Object.keys(frame)))].sort();
      entry.frameSignatures = [...new Set(parsed.frames.map((frame) => JSON.stringify({ type: typeof frame.type === "string" ? frame.type : null, keys: Object.keys(frame).sort() })))].sort().map((text) => JSON.parse(text));
    } else {
      try { entry.body = JSON.parse(raw); entry.kind = "json"; } catch { entry.kind = "text"; entry.textLength = raw.length; }
    }
  } catch (error) {
    entry.error = String(error?.stack || error?.message || error).split("\n").slice(0, 3).join(" | ");
  }
  return entry;
}

function jsonRequest(path, body, { method = "POST", headers = {}, query = "" } = {}) {
  return new Request(`http://localhost${path}${query}`, {
    method,
    headers: {
      "content-type": "application/json",
      "x-cdss-api-token": PROBE_TOKEN,
      "x-cdss-customer-id": PROBE_CUSTOMER,
      ...headers,
    },
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
}

/**
 * 调用一遍全部可在本机无模型调用的路由，返回响应原样。
 * @param {{ only?: string[], fixtures?: { m03?: object, m04?: object } }} [options]
 */
export async function probeRoutes(options = {}) {
  const only = options.only ? new Set(options.only) : null;
  const want = (id) => !only || only.has(id);
  const runtimeRoot = mkdtempSync(join(tmpdir(), "g1-contract-probe-"));
  const realFetch = globalThis.fetch;
  setProbeEnvironment(runtimeRoot);
  globalThis.fetch = async () => { throw new Error("g1 probe: network disabled"); };
  const { createJiti } = await import("jiti");
  const jiti = createJiti(import.meta.url, { alias: {
    "@": `${ROOT}/src`,
    "server-only": `${ROOT}/node_modules/next/dist/compiled/server-only/empty.js`,
  } });
  const route = async (rel) => jiti.import(`${ROOT}/src/app/api/${rel}/route.ts`);
  const results = [];
  const push = async (...args) => { results.push(await capture(...args)); return results.at(-1); };
  try {
    if (want("auth-access")) {
      const { POST } = await route("auth/access");
      await push("auth-access", "POST", "/api/auth/access", "ok", () => POST(jsonRequest("/api/auth/access", { token: PROBE_TOKEN, customerId: PROBE_CUSTOMER })));
      await push("auth-access", "POST", "/api/auth/access", "token_only", () => POST(jsonRequest("/api/auth/access", { token: PROBE_TOKEN })));
      await push("auth-access", "POST", "/api/auth/access", "wrong_token", () => POST(jsonRequest("/api/auth/access", { token: "wrong-token-for-g1-probe-0000000000" })));
    }
    if (want("collect")) {
      const { POST } = await route("diagnosis/collect");
      await push("collect", "POST", "/api/diagnosis/collect", "text_only", () => POST(jsonRequest("/api/diagnosis/collect", { userInput: "咳嗽3天，咳少量白痰，鼻塞流清涕。舌淡红苔薄白，脉浮。", patientSex: "女" })));
      await push("collect", "POST", "/api/diagnosis/collect", "missing_input", () => POST(jsonRequest("/api/diagnosis/collect", { patientSex: "女" })));
    }
    if (want("question")) {
      const { POST } = await route("diagnosis/question");
      await push("question", "POST", "/api/diagnosis/question", "no_model", () => POST(jsonRequest("/api/diagnosis/question", { caseState: { ...SYNTHETIC_CASES.ordinary, phase: "question", questionRounds: 0, conversation: [] } })));
      await push("question", "POST", "/api/diagnosis/question", "missing_chief_complaint", () => POST(jsonRequest("/api/diagnosis/question", { caseState: { ...SYNTHETIC_CASES.ordinary, chiefComplaint: "", phase: "question", questionRounds: 0 } })));
      await push("question", "POST", "/api/diagnosis/question", "wrong_phase", () => POST(jsonRequest("/api/diagnosis/question", { caseState: { ...SYNTHETIC_CASES.ordinary, phase: "diagnose", questionRounds: 1 } })));
    }
    let criticalGate;
    if (want("red-flags") || want("emergency-clearance")) {
      const { POST } = await route("diagnosis/red-flags");
      await push("red-flags", "POST", "/api/diagnosis/red-flags", "ordinary", () => POST(jsonRequest("/api/diagnosis/red-flags", { caseState: SYNTHETIC_CASES.ordinary })));
      const critical = await push("red-flags", "POST", "/api/diagnosis/red-flags", "critical_vitals", () => POST(jsonRequest("/api/diagnosis/red-flags", { caseState: SYNTHETIC_CASES.critical })));
      criticalGate = critical.body?.safetyGate;
    }
    if (want("emergency-clearance")) {
      const { POST } = await route("diagnosis/emergency-clearance");
      const findings = (criticalGate?.redFlagFindings || []).map((finding) => ({
        ruleId: finding.ruleId, message: finding.message, disposition: "referred_and_handed_over",
        basis: "已转急诊并完成交接，急诊复测生命体征并完成心电图检查",
      }));
      const caseState = { ...SYNTHETIC_CASES.critical, safetyGate: criticalGate };
      await push("emergency-clearance", "POST", "/api/diagnosis/emergency-clearance", "ok", () => POST(jsonRequest("/api/diagnosis/emergency-clearance", {
        caseState, assessmentSummary: "患者已转急诊并完成交接，急诊复测生命体征与心电图后接手处置", findings,
      })));
      await push("emergency-clearance", "POST", "/api/diagnosis/emergency-clearance", "missing_summary", () => POST(jsonRequest("/api/diagnosis/emergency-clearance", { caseState })));
    }
    if (want("drug-catalog")) {
      const { GET } = await route("tcm-knowledge/drug-catalog");
      const herb = await push("drug-catalog", "GET", "/api/tcm-knowledge/drug-catalog", "herb_page", () => GET(jsonRequest("/api/tcm-knowledge/drug-catalog", undefined, { method: "GET", query: "?type=herb&limit=3" })));
      await push("drug-catalog", "GET", "/api/tcm-knowledge/drug-catalog", "patent_page", () => GET(jsonRequest("/api/tcm-knowledge/drug-catalog", undefined, { method: "GET", query: "?type=patent&limit=2" })));
      await push("drug-catalog", "GET", "/api/tcm-knowledge/drug-catalog", "overview", () => GET(jsonRequest("/api/tcm-knowledge/drug-catalog", undefined, { method: "GET" })));
      const version = herb.body?.catalogVersion;
      if (version) await push("drug-catalog", "GET", "/api/tcm-knowledge/drug-catalog", "not_modified", () => GET(jsonRequest("/api/tcm-knowledge/drug-catalog", undefined, { method: "GET", query: `?type=herb&since=${encodeURIComponent(version)}` })));
    }
    if (want("customers-register")) {
      const { POST } = await route("customers/register");
      const headers = { "x-cdss-customer-id": "g1-new-clinic", "idempotency-key": "g1-register-0001" };
      await push("customers-register", "POST", "/api/customers/register", "created", () => POST(jsonRequest("/api/customers/register", undefined, { headers })));
      await push("customers-register", "POST", "/api/customers/register", "replay", () => POST(jsonRequest("/api/customers/register", undefined, { headers })));
      await push("customers-register", "POST", "/api/customers/register", "key_conflict", () => POST(jsonRequest("/api/customers/register", undefined, { headers: { ...headers, "idempotency-key": "g1-register-0002" } })));
    }
    if (want("drug-inventory") || want("drug-inventory-availability")) {
      const inventory = await route("drug-inventory");
      const items = [
        { name: "甘草", kind: "herb", available: true, specification: "饮片 1kg", goodsId: "G1-HERB-0001" },
        { name: "陈皮", kind: "herb", available: false, specification: "饮片 1kg", goodsId: "G1-HERB-0002" },
        { name: "逍遥丸", kind: "patent", available: true, specification: "每8丸相当于原生药3g", goodsId: "G1-PATENT-0001" },
      ];
      await push("drug-inventory", "POST", "/api/drug-inventory", "import", () => inventory.POST(jsonRequest("/api/drug-inventory", { source: "g1-synthetic", items, kinds: ["herb", "patent"] }, { headers: { "idempotency-key": "g1-inventory-0001" } })));
      await push("drug-inventory", "POST", "/api/drug-inventory", "missing_idempotency_key", () => inventory.POST(jsonRequest("/api/drug-inventory", { items })));
      await push("drug-inventory", "GET", "/api/drug-inventory", "snapshot", () => inventory.GET(jsonRequest("/api/drug-inventory", undefined, { method: "GET" })));
    }
    if (want("drug-inventory-availability")) {
      const { POST } = await route("drug-inventory/availability");
      await push("drug-inventory-availability", "POST", "/api/drug-inventory/availability", "loaded", () => POST(jsonRequest("/api/drug-inventory/availability", { items: [
        { name: "甘草", kind: "herb" }, { name: "陈皮", kind: "herb" }, { name: "黄连", kind: "herb" }, { name: "逍遥丸", kind: "patent" }, { name: "阿莫西林胶囊", kind: "western" },
      ] })));
    }
    if (want("tenant-audit")) {
      const { GET } = await route("tenant-audit");
      await push("tenant-audit", "GET", "/api/tenant-audit", "list", () => GET(jsonRequest("/api/tenant-audit", undefined, { method: "GET", query: "?limit=5" })));
    }
    if (want("health")) {
      const { GET } = await route("diagnosis/health");
      await push("health", "GET", "/api/diagnosis/health", "non_strict", () => GET(jsonRequest("/api/diagnosis/health", undefined, { method: "GET" })));
    }
    // M03/M04/M05/HIS：需要模型的主路径在本机只能走失败兜底；正常结论的形状由 g1-interface-contract.mjs 用夹具与双臂输出核对。
    if (want("diagnose")) {
      const { POST } = await route("diagnosis/diagnose");
      await push("diagnose", "POST", "/api/diagnosis/diagnose", "missing_chief_complaint", () => POST(jsonRequest("/api/diagnosis/diagnose", { caseState: { ...SYNTHETIC_CASES.ordinary, chiefComplaint: "" } })));
      if (options.slowStages) await push("diagnose", "POST", "/api/diagnosis/diagnose", "no_model", () => POST(jsonRequest("/api/diagnosis/diagnose", { caseState: SYNTHETIC_CASES.ordinary })));
    }
    if (want("prescribe")) {
      const { POST } = await route("diagnosis/prescribe");
      await push("prescribe", "POST", "/api/diagnosis/prescribe", "missing_reasoning", () => POST(jsonRequest("/api/diagnosis/prescribe", { caseState: SYNTHETIC_CASES.ordinary })));
    }
    if (want("assess")) {
      const { POST } = await route("diagnosis/assess");
      await push("assess", "POST", "/api/diagnosis/assess", "missing_reasoning", () => POST(jsonRequest("/api/diagnosis/assess", { caseState: SYNTHETIC_CASES.ordinary })));
      const { m03, m04 } = options.fixtures || {};
      if (m03 && m04 && options.slowStages) {
        await push("assess", "POST", "/api/diagnosis/assess", "fixture_chain", () => POST(jsonRequest("/api/diagnosis/assess", { caseState: { ...SYNTHETIC_CASES.ordinary, reasoningDiagnose: m03, reasoningPrescribe: m04 } })));
      }
    }
    if (want("his-scheme")) {
      const { POST } = await route("diagnosis/his-scheme");
      await push("his-scheme", "POST", "/api/diagnosis/his-scheme", "diagnose_missing", () => POST(jsonRequest("/api/diagnosis/his-scheme", { caseState: SYNTHETIC_CASES.ordinary })));
      const { m03, m04 } = options.fixtures || {};
      if (m03 && m04 && options.slowStages) {
        await push("his-scheme", "POST", "/api/diagnosis/his-scheme", "fixture_chain", () => POST(jsonRequest("/api/diagnosis/his-scheme", { caseState: { ...SYNTHETIC_CASES.ordinary, reasoningDiagnose: m03, reasoningPrescribe: m04 } })));
      }
    }
  } finally {
    globalThis.fetch = realFetch;
    rmSync(runtimeRoot, { recursive: true, force: true });
  }
  return results;
}

/** 读仓库里既有的 M03/M04 出参夹具（已在仓库内、非本工具新增）。 */
export function readRepoFixtures() {
  const read = (rel) => JSON.parse(readFileSync(join(ROOT, rel), "utf8"));
  return {
    m03: read("scripts/fixtures/chief-complaint-primacy/prod-20260804-postpartum-headache.m03.json"),
    m04: read("scripts/fixtures/chief-complaint-primacy/prod-20260804-postpartum-headache.m04.json"),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const onlyArg = process.argv.find((arg) => arg.startsWith("--only="));
  const outAt = process.argv.indexOf("--out");
  const probes = await probeRoutes({
    only: onlyArg ? onlyArg.slice(7).split(",") : undefined,
    slowStages: process.argv.includes("--slow"),
    fixtures: process.argv.includes("--slow") ? readRepoFixtures() : undefined,
  });
  const summary = probes.map((p) => ({ id: p.id, variant: p.variant, method: p.method, status: p.status, kind: p.kind, error: p.error,
    keys: p.body && typeof p.body === "object" ? Object.keys(p.body) : p.structured ? Object.keys(p.structured) : p.frameKeys }));
  if (outAt > 0) (await import("node:fs")).writeFileSync(process.argv[outAt + 1], JSON.stringify(probes, null, 2), { mode: 0o600 });
  console.log(JSON.stringify(summary, null, 1));
}
