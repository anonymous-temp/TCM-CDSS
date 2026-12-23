// 对外接口文档与真实出参的字段一致性。
//
// 立这道闸的直接原因：上一版文档把中成药候选写成顶层 `patentMedicines`，**实现中无此路径**，
// 甲方照文档取值必然取到空，而文档里没有任何东西会因此变红。同一类错这轮又犯了两次——
// 随证加减写成 `formula.candidates[].modifications[]`（实际在 `formula.modifications[]`）、
// M05 一节凭空写了 `riskAssessment` / `followupTimeline` 两个根本不存在的字段。
// 三次都是「写完没实取」，靠人肉核对拦不住。
//
// 判据：文档里出现的每一条**字段路径**，都必须能在真实归档出参里取到值，
// 或被显式登记为可选（那些字段只在特定条件下出现，取不到属正常）。
// 反向也查一遍：真实出参里的顶层内容若文档完全没提，说明文档漏了能力。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CONDITIONAL, documentedPaths as documentedPathsIn, valueAt } from "./lib/api-doc-field-paths.mjs";

const DOC = "docs/中医CDSS-对外接口文档.md";
const M03 = "scripts/fixtures/chief-complaint-primacy/prod-20260804-postpartum-headache.m03.json";
const M04 = "scripts/fixtures/chief-complaint-primacy/prod-20260804-postpartum-headache.m04.json";

const doc = readFileSync(DOC, "utf8");
const m03 = JSON.parse(readFileSync(M03, "utf8"));
const m04 = JSON.parse(readFileSync(M04, "utf8"));

const documentedPaths = () => documentedPathsIn(doc);
const failures = [];
function check(name, fn) {
  try {
    fn();
  } catch (error) {
    failures.push(`${name}: ${error.message}`);
  }
}

check("DOC-01 文档里的每条字段路径都能在真实出参里取到（或已登记为可选）", () => {
  const missing = [];
  for (const path of documentedPaths()) {
    if (CONDITIONAL.has(path)) continue;
    if (valueAt(m04, path) !== undefined) continue;
    if (valueAt(m03, path) !== undefined) continue;
    missing.push(path);
  }
  assert.deepEqual(
    missing,
    [],
    `以下路径写进了文档，但真实 M03/M04 出参里取不到——集成方照此取值会取到 undefined：\n  ${missing.join("\n  ")}`,
  );
});

check("DOC-02 每个「可选」字段必须在文档里写明触发条件", () => {
  const undocumented = [];
  for (const [path] of CONDITIONAL) {
    // 路径本身要出现在文档里，且同一行（或紧邻行）要出现「可选」「仅」「为 null」之一。
    const leaf = path.replace(/\[\]$/, "").split(".").pop();
    const lines = doc.split("\n").filter((line) => line.includes(`\`${path}\``) || line.includes(`\`${leaf}\``));
    if (lines.length === 0) continue; // 文档没提这个字段，不属于本条约束
    // 类型列写了 `/ null` 或说明里写了「空数组」，同样属于已告知集成方「可能取不到」。
    if (!lines.some((line) => /可选|仅当|仅在|仅出现|恒为|null|空数组/.test(line))) undocumented.push(path);
  }
  assert.deepEqual(
    undocumented,
    [],
    `以下字段只在特定条件下出现，文档却没写触发条件，集成方取不到时会当成故障：\n  ${undocumented.join("\n  ")}`,
  );
});

check("DOC-03 真实出参里的一级能力，文档不得漏登记", () => {
  const missing = [];
  for (const [payload, label] of [[m03, "M03"], [m04, "M04"]]) {
    for (const key of Object.keys(payload)) {
      if (["schemaVersion", "stage", "clinicalReview", "completeness", "contractSignature", "contractSignatureVersion", "retrieval", "medicineCandidateStatus"].includes(key)) continue;
      if (!doc.includes(`\`${key}`)) missing.push(`${label}.${key}`);
    }
  }
  assert.deepEqual(missing, [], `真实出参里有这些顶层内容，文档整篇没提：\n  ${missing.join("\n  ")}`);
});

check("DOC-04 字段表必须带中文名列（甲方反馈：字段名太长且无中文说明）", () => {
  // 出参字段表统一为「字段 | 中文名 | 类型 | 说明」或「字段 | 中文名 | 类型」。
  const headers = [...doc.matchAll(/^\| 字段 \|([^\n]*)$/gm)].map((m) => m[1]);
  assert.ok(headers.length >= 8, `只找到 ${headers.length} 张字段表，文档结构疑似被改动`);
  const withoutChinese = headers.filter((h) => !h.includes("中文名"));
  assert.deepEqual(
    withoutChinese.map((h) => `| 字段 |${h}`),
    [],
    "以下字段表缺少「中文名」列",
  );
});

check("DOC-05 长路径不得再逐行重复（甲方反馈：字段名太长）", () => {
  // 字段表内的路径深度超过 2 段即为「没有按对象分组」，例如
  // `formula.candidates[].herbs[].name` 应写成组标题 `formula.candidates[].herbs[]` + 字段 `name`。
  const offenders = [];
  for (const line of doc.split("\n")) {
    if (!line.startsWith("| `")) continue;
    const token = line.match(/^\| `([^`]+)`/)?.[1];
    if (!token) continue;
    const depth = token.split(".").length;
    if (depth >= 4) offenders.push(token);
  }
  assert.deepEqual(offenders, [], `以下字段表行仍在逐行重复长路径，应按对象分组：\n  ${offenders.join("\n  ")}`);
});

check("DOC-06 完整链路示例里的 JSON 必须可解析且非占位", () => {
  const section = doc.slice(doc.indexOf("### 6.1 完整链路"), doc.indexOf("### 6.2"));
  const blocks = [...section.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1]);
  assert.ok(blocks.length >= 2, `完整链路示例里只有 ${blocks.length} 段 JSON，M03 与 M04 响应示例应各有一段`);
  for (const [index, block] of blocks.entries()) {
    let parsed;
    assert.doesNotThrow(() => { parsed = JSON.parse(block); }, `第 ${index + 1} 段响应示例不是合法 JSON`);
    assert.ok(Object.keys(parsed).length >= 4, `第 ${index + 1} 段响应示例字段过少，不足以说明结构`);
  }
});

// ── 红旗筛查（§4.7）：出参表与真实路由响应对账 ──
// 2026-10-29：§4.7 自 8/07 起列着顶层 `redFlags` / `advisories`，响应里从来没有（只在 `safetyGate` 下）；甲方按「命中红旗项」
// 取到的是 `clinicalFacts.redFlags`（语义复核记下的否认项也在里面），否认「疫区旅居史」就报了红色横幅。本套件原先只对 M03/M04 夹具，
// 这个接口不在里面——「文档写了实现里没有的路径」第四次。这里直接调真实路由（事实层关掉，不发网络请求），按文档表逐行取值。
Object.assign(process.env, {
  NODE_ENV: "test", CDSS_REQUIRE_API_AUTH: "true", CDSS_API_TOKEN: "doc-parity-redflags-token",
  CDSS_API_CLIENT_ID: "doc-parity-client", CDSS_API_CUSTOMER_IDS: "doc-parity-customer",
  CDSS_DEFAULT_CUSTOMER_ID: "doc-parity-customer", CDSS_CUSTOMER_ID: "doc-parity-customer",
  CDSS_CUSTOMER_JIT_ENABLED: "false", CDSS_CLINICAL_FACTS_BACKSTOP: "false",
  REASONING_CONTRACT_SIGNING_KEY: "doc-parity-reasoning-key-at-least-32-characters",
  CDSS_STAGE_RESULT_REUSE: "false", CDSS_REQUEST_ARCHIVE: "false",
});
globalThis.fetch = async () => { throw new Error("doc parity: unexpected network call"); };
const { createJiti } = await import("jiti");
const jiti = createJiti(import.meta.url, { alias: {
  "@": `${process.cwd()}/src`, "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js`,
} });
const { POST: redFlagsRoute } = await jiti.import("../src/app/api/diagnosis/red-flags/route.ts");
async function redFlagsResponse(caseState) {
  const response = await redFlagsRoute(new Request("http://localhost/api/diagnosis/red-flags", {
    method: "POST", headers: { "content-type": "application/json", "x-cdss-customer-id": "doc-parity-customer" },
    body: JSON.stringify({ caseState }),
  }));
  assert.equal(response.status, 200, `red-flags 路由返回 ${response.status}`);
  return response.json();
}
const ordinaryRedFlags = await redFlagsResponse({ id: "doc-parity-rf-1", chiefComplaint: "发热、头昏、胸闷、恶心1天",
  patient: { sex: "女", age: 35 }, symptoms: { 现病史: "1天前于高温环境工作后出现发热，伴恶心欲呕。", 个人史: "否认疫区旅居史" },
  vitals: { T: "37.8", P: "80", R: "20", BP: "118/75" } });
const criticalRedFlags = await redFlagsResponse({ id: "doc-parity-rf-2", chiefComplaint: "突发胸痛1小时",
  patient: { sex: "男", age: 60 }, symptoms: { 现病史: "1小时前突发胸痛，伴大汗" }, vitals: { T: "36.5", P: "130", R: "28", BP: "70/40", SpO2: "85%" } });

/** §4.7 两张出参表（顶层与 `safetyGate`）第一列的字段名。 */
function redFlagsDocumentedFields() {
  const section = doc.slice(doc.indexOf("### 4.7 红旗筛查"), doc.indexOf("### 4.8"));
  const output = section.slice(section.indexOf("**出参**"));
  const gateAt = output.indexOf("**`safetyGate`**");
  const rows = (text) => [...text.matchAll(/^\| `([A-Za-z][A-Za-z0-9_]*)` \|/gm)].map((match) => match[1]);
  return { top: rows(gateAt >= 0 ? output.slice(0, gateAt) : output), gate: gateAt >= 0 ? rows(output.slice(gateAt).split("\n\n**")[0]) : [] };
}

check("DOC-07 红旗筛查出参表的每个字段都在真实响应里，真实响应的每个顶层字段都在表里", () => {
  const { top, gate } = redFlagsDocumentedFields();
  assert.ok(top.includes("redFlags") && top.includes("safetyGate") && gate.includes("status"), `§4.7 出参表结构疑似被改动：${top.join(",")} / ${gate.join(",")}`);
  for (const [label, payload] of [["一般病例", ordinaryRedFlags], ["危急生命体征（跳过语义复核）", criticalRedFlags]]) {
    const missing = [...top.filter((key) => payload[key] === undefined), ...gate.filter((key) => payload.safetyGate?.[key] === undefined).map((key) => `safetyGate.${key}`)];
    assert.deepEqual(missing, [], `${label}：文档列了、响应里取不到：${missing.join("、")}`);
    const undocumented = Object.keys(payload).filter((key) => !top.includes(key));
    assert.deepEqual(undocumented, [], `${label}：响应顶层有、§4.7 出参表没列：${undocumented.join("、")}`);
  }
});

check("DOC-08 红旗筛查顶层 redFlags / advisories 与 safetyGate 同一份内容", () => {
  for (const payload of [ordinaryRedFlags, criticalRedFlags]) {
    assert.deepEqual(payload.redFlags, payload.safetyGate.redFlags);
    assert.deepEqual(payload.advisories, payload.safetyGate.advisories || []);
  }
  assert.equal(criticalRedFlags.safetyGate.status, "red_flag", "危急生命体征对照必须真的命中红旗，否则上面一条测不到非空的情形");
  assert.ok(criticalRedFlags.redFlags.length > 0);
});

if (failures.length > 0) {
  console.error("接口文档字段一致性 FAILED:");
  for (const failure of failures) console.error(` - ${failure}`);
  process.exit(1);
}
console.log(JSON.stringify({ suite: "api-doc-field-parity", documentedPaths: documentedPaths().length, failures: 0 }));
