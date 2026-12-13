#!/usr/bin/env node
// G1 接口契约（冻结）：对外接口文档 × 真实路由响应 × 冻结基线，三方对账。
//
// 查什么（全部只看路径、类型、状态码与封闭取值，不看临床内容）：
//   A 路由清单：§2 总表与附录的每个 METHOD+路径，都有对应的 route.ts 导出该方法；仓库里另有的 API 路由列为「文档未列」并冻结名单。
//   B 文档→实现：各节出参表的每个字段，在真实响应（或仓库既有 M03/M04 夹具、M05 帧）里取得到；类型与表里一致；
//     表里写了取值集合的字符串字段，实际取值在集合内。条件出现的字段取不到不算错；所在数组为空记「未观测」。
//   C 实现→文档：出参表完整的接口，响应顶层每个键都在表里；已文档化对象下的未登记子键计数并冻结。
//   D 错误码：探到的每个错误响应，状态码在 §3.7 或本节错误码表里；带 code 的，code 在文档里登记过且状态码一致；
//     本节表里写了确切响应体的，键与非占位值一致。
//   E NDJSON 协议（§3.5）：每帧是对象且只用 content / error / type；成功流以 [END] 收尾；M05 的随访时间轴是首帧；M01 纯文本的结构化结论是 {}。
//   F 冻结：每个（路由，用例）的状态码、内容类型、形状（路径→类型）与基线比；删路径、改类型、改状态码 = 不兼容；
//     新增路径记 additive（--strict 时也算失败）；当前的文档/实现不一致清单与基线比，只许减少。
//
// 用法：
//   node scripts/quality/g1-interface-contract.mjs --check   [--baseline scripts/quality/g1-contract-baseline.json] [--strict] [--json out.json]
//   node scripts/quality/g1-interface-contract.mjs --write-baseline [path]
//   node scripts/quality/g1-interface-contract.mjs --report  （只报告，不比基线，退出码恒 0）
// 管线口径跟随环境变量 CDSS_PIPELINE（v1 缺省 / v2），两种口径应得到同一份基线。
// 运行环境：单进程、无网络、无模型；约 20 秒、峰值约 0.7 GB。
import { readFileSync, writeFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join, resolve, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parseDocContract, parseRouteTable, splitRow, DEFAULT_DOC } from "./g1-doc-contract.mjs";
import { shapeOf, serializeShape, deserializeShape, diffShapes, checkFieldsAgainstDoc } from "./g1-shape.mjs";

export { checkFieldsAgainstDoc };

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const DEFAULT_BASELINE = "scripts/quality/g1-contract-baseline.json";

/** 文档小节 → 用哪些观测核对。completeTop：本节出参表是否列全了顶层（决定 C 查不查）。 */
export const SECTION_SOURCES = {
  "4.1": { probes: [["auth-access", "ok"]], completeTop: true },
  "4.3": { probes: [["question", "no_model"]], from: "structured", arm: "question", completeTop: true },
  // M03/M04 正常结论要模型才能产出；本机探测只能走失败兜底。它们的出参由 g1-arm-shape.mjs 用两臂真实输出核对，
  // 或本工具加 --arm <dir> 时并入。仓库既有夹具是 2026-08-04 的旧形状（加减写成「加川芎」），不当现行形状用。
  "4.4": { arm: "diagnose", completeTop: true },
  "4.5": { arm: "prescribe", completeTop: true },
  "4.6": { probes: [["assess", "fixture_chain"]], from: "followup_timeline", completeTop: true },
  "4.7": { probes: [["red-flags", "ordinary"], ["red-flags", "critical_vitals"]], completeTop: true },
  "4.8": { probes: [["emergency-clearance", "ok"]], completeTop: true },
  "4.9": { probes: [["drug-catalog", "herb_page"]], completeTop: true },
  "4.10": { probes: [["drug-inventory", "import"], ["drug-inventory", "snapshot"]], completeTop: true, extraTop: ["inventoryLoaded", "stale", "ageDays"] },
  "4.10.1": { probes: [["drug-inventory-availability", "loaded"]], completeTop: true },
  "4.12": { probes: [["customers-register", "created"], ["customers-register", "replay"]], prose: "register", completeTop: true },
  "4.13": { probes: [["tenant-audit", "list"]], prose: "tenantAudit", completeTop: true },
  "A.1": { probes: [["his-scheme", "diagnose_missing"]], completeTop: false },
};

/** 只反映「本机没配模型」的用例：冻结其形状，但不按文档错误码核对（线上配了模型不会出现）。 */
export const ENVIRONMENT_VARIANTS = new Set(["diagnose/no_model"]);

/** 文档里以行文而非表格写的出参（§4.12、§4.13），从原句解析，原句改了这里会解析不到而报错。 */
function proseFields(kind, sectionText) {
  if (kind === "register") {
    const literal = sectionText.match(/`201 \{([^`]*)\}`/)?.[1];
    if (!literal) return { error: "§4.12 找不到「`201 {…}`」原句" };
    return { fields: literal.split(",").map((part) => {
      const [key, value] = part.split(":").map((s) => s.trim());
      const enumValue = value?.match(/^"(.*)"$/)?.[1];
      return { path: key, types: value === undefined ? undefined : enumValue !== undefined ? ["string"] : /^(true|false)$/.test(value) ? ["boolean"] : undefined, enum: undefined, optional: false, line: 0, enumNote: enumValue };
    }) };
  }
  if (kind === "tenantAudit") {
    const literal = sectionText.match(/字段包括\s*`([^`]+)`/)?.[1];
    if (!literal) return { error: "§4.13 找不到「字段包括 `…`」原句" };
    return { fields: literal.split("/").map((name) => ({ path: `events[].${name.replace(/\?$/, "")}`, optional: name.endsWith("?"), line: 0 })) };
  }
  return { fields: [] };
}

/** §3.7 通用错误码：可出现的状态码与 code→状态码。 */
function generalErrors(docText) {
  const start = docText.indexOf("### 3.7");
  const section = docText.slice(start, docText.indexOf("\n### ", start + 5));
  const statuses = new Set();
  const codes = new Map();
  for (const line of section.split("\n")) {
    if (!line.startsWith("| `")) continue;
    const cells = splitRow(line);
    const status = cells[0].match(/^`(\d{3})`$/)?.[1];
    if (status) statuses.add(Number(status));
    const code = cells[0].match(/^`([a-z_]+)`$/)?.[1];
    const codeStatus = cells[1]?.match(/^`(\d{3})`$/)?.[1];
    if (code && codeStatus) codes.set(code, Number(codeStatus));
  }
  return { statuses, codes, text: section };
}

function sectionText(docText, sectionId) {
  const heading = new RegExp(`^### ${sectionId.replace(".", "\\.")} `, "m");
  const at = docText.search(heading);
  if (at < 0) return "";
  const next = docText.indexOf("\n### ", at + 5);
  const nextTop = docText.indexOf("\n## ", at + 5);
  const end = [next, nextTop].filter((n) => n > 0).sort((a, b) => a - b)[0] ?? docText.length;
  return docText.slice(at, end);
}

function routeFiles() {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (name === "route.ts") {
        const text = readFileSync(full, "utf8");
        const methods = [...text.matchAll(/export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE)\b|export\s+const\s+(GET|POST|PUT|PATCH|DELETE)\s*=/g)].map((m) => m[1] || m[2]);
        out.push({ path: `/${relative(join(ROOT, "src/app"), dir)}`, methods: [...new Set(methods)].sort() });
      }
    }
  };
  walk(join(ROOT, "src/app/api"));
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

/** §3.5 帧模板：`{"type":"x","a":…}` → type → 允许的键；无 type 的帧只许 content 或 error。 */
export function documentedFrames(docText) {
  const start = docText.indexOf("### 3.5");
  const section = docText.slice(start, docText.indexOf("\n### ", start + 5));
  const typed = new Map();
  const untyped = [];
  for (const match of section.matchAll(/`(\{"[^`]*\})`/g)) {
    const keys = [...match[1].matchAll(/"([A-Za-z_]+)":/g)].map((m) => m[1]);
    const type = match[1].match(/"type":"([a-z_]+)"/)?.[1];
    if (type) typed.set(type, new Set(keys));
    else untyped.push(new Set(keys));
  }
  return { typed, untyped };
}

/** NDJSON 协议检查（§3.5）。 */
export function checkNdjsonProbe(probe, frames) {
  const findings = [];
  if (probe.kind !== "ndjson") return findings;
  const label = `${probe.id}/${probe.variant}`;
  for (const signature of probe.frameSignatures || []) {
    if (signature.type === null) {
      const ok = frames.untyped.some((allowed) => signature.keys.length > 0 && signature.keys.every((key) => allowed.has(key)));
      if (!ok) findings.push(`E-frame ${label} 无 type 的帧用了未约定的键 ${signature.keys.join(",")}`);
      continue;
    }
    const allowed = frames.typed.get(signature.type);
    if (!allowed) { findings.push(`E-frame-type ${label} 帧类型 ${signature.type} §3.5 未列`); continue; }
    const extra = signature.keys.filter((key) => !allowed.has(key));
    if (extra.length > 0) findings.push(`E-frame ${label} ${signature.type} 帧多出 §3.5 模板没有的键 ${extra.join(",")}`);
  }
  if (probe.status === 200 && !probe.ended && (probe.streamErrors || []).length === 0) findings.push(`E-no-end ${label} 成功流没有 [END] 收尾`);
  return findings;
}

/** 错误响应检查。 */
export function checkErrorProbe(probe, route, general, sectionBody) {
  const findings = [];
  if (!(probe.status >= 300)) return findings;
  const label = `${probe.id}/${probe.variant}`;
  const routeStatuses = new Set((route?.errors || []).map((row) => row.status));
  if (!general.statuses.has(probe.status) && !routeStatuses.has(probe.status) && probe.status !== 500) {
    findings.push(`D-status ${label} 状态码 ${probe.status} 文档未列`);
  }
  if (probe.status === 500) findings.push(`D-500 ${label} 返回 500：${JSON.stringify(probe.body?.error || "").slice(0, 60)}`);
  const code = probe.body?.code;
  if (typeof code === "string") {
    const pinned = general.codes.get(code) ?? (route?.errors || []).find((row) => row.code === code)?.status;
    const mentioned = pinned !== undefined || sectionBody.includes(code) || general.text.includes(code);
    if (!mentioned) findings.push(`D-code ${label} code=${code} 文档未登记`);
    else if (pinned !== undefined && pinned !== probe.status) findings.push(`D-code-status ${label} code=${code} 文档写 ${pinned}，实际 ${probe.status}`);
  }
  const rows = (route?.errors || []).filter((row) => row.status === probe.status && row.body);
  if (rows.length === 1 && probe.body) {
    let documented;
    try { documented = JSON.parse(rows[0].body); } catch { documented = undefined; }
    if (documented) {
      for (const [key, value] of Object.entries(documented)) {
        if (!(key in probe.body)) findings.push(`D-body ${label} 文档响应体有 ${key}，实际没有`);
        else if (value !== "..." && typeof value === "string" && probe.body[key] !== value) findings.push(`D-body ${label} ${key} 文档为 ${JSON.stringify(value)}，实际 ${JSON.stringify(String(probe.body[key]).slice(0, 40))}`);
      }
    }
  }
  return findings;
}

/** 汇总：返回 { report, baselineView } 。 */
export async function runContract({ docPath = DEFAULT_DOC, probes, arms } = {}) {
  const docText = readFileSync(resolve(ROOT, docPath), "utf8");
  const contract = parseDocContract(docText);
  const table = parseRouteTable(docText);
  const general = generalErrors(docText);
  const frames = documentedFrames(docText);
  const findings = [];
  const coverage = {};
  const undocumentedNested = {};

  // A 路由清单
  const files = routeFiles();
  const documentedEndpoints = new Map();
  for (const row of table) documentedEndpoints.set(`${row.method} ${row.path}`, `§2 #${row.no}`);
  for (const route of contract.routes) for (const endpoint of route.endpoints) if (!documentedEndpoints.has(`${endpoint.method} ${endpoint.path}`)) documentedEndpoints.set(`${endpoint.method} ${endpoint.path}`, `§${route.section}`);
  for (const [endpoint, where] of documentedEndpoints) {
    const [method, path] = endpoint.split(" ");
    const file = files.find((f) => f.path === path);
    if (!file) findings.push(`A-no-route ${endpoint}（${where}）：仓库里没有这个路由`);
    else if (!file.methods.includes(method)) findings.push(`A-no-method ${endpoint}（${where}）：route.ts 未导出 ${method}`);
  }
  const undocumentedRoutes = files.flatMap((f) => f.methods.filter((m) => !documentedEndpoints.has(`${m} ${f.path}`)).map((m) => `${m} ${f.path}`));

  // B/C 字段
  const probeById = (id, variant) => probes.find((p) => p.id === id && p.variant === variant);
  for (const route of contract.routes) {
    const config = SECTION_SOURCES[route.section];
    if (!config) continue;
    const sources = [];
    for (const [id, variant] of config.probes || []) {
      const probe = probeById(id, variant);
      if (!probe) { findings.push(`B-no-probe §${route.section} ${id}/${variant}：本次未探到（${probe?.error || "未运行"}）`); continue; }
      if (probe.error) { findings.push(`B-probe-error §${route.section} ${id}/${variant}：${probe.error.slice(0, 120)}`); continue; }
      if (config.from === "structured") sources.push(probe.structured);
      else if (config.from === "followup_timeline") sources.push((probe.typedFrames || []).find((frame) => frame.type === "followup_timeline"));
      else sources.push(probe.body);
    }
    if (config.arm) {
      const armValues = (arms || []).flatMap((arm) => arm.entries.map((entry) => entry[config.arm]).filter(Boolean));
      if (armValues.length === 0 && !(config.probes || []).length) { coverage[`§${route.section}`] = { documented: route.fields.length, skipped: "需 --arm 或 g1-arm-shape.mjs" }; continue; }
      sources.push(...armValues);
    }
    let fields = route.fields;
    if (config.prose) {
      const prose = proseFields(config.prose, sectionText(docText, route.section));
      if (prose.error) { findings.push(`B-prose §${route.section} ${prose.error}`); continue; }
      fields = [...fields, ...prose.fields];
    }
    const present = sources.filter((source) => source && typeof source === "object");
    if (present.length === 0) { findings.push(`B-no-source §${route.section}：没有可核对的响应`); continue; }
    const result = checkFieldsAgainstDoc(route.section, fields, present, config);
    findings.push(...result.findings);
    coverage[`§${route.section}`] = { ...result.coverage, sources: present.length };
    undocumentedNested[`§${route.section}`] = result.undocumentedNested;
  }

  // D/E 错误码与协议
  const routeForPath = (method, path) => contract.routes.find((route) => route.endpoints.some((e) => e.method === method && e.path === path));
  for (const probe of probes) {
    if (probe.error) continue;
    if (ENVIRONMENT_VARIANTS.has(`${probe.id}/${probe.variant}`)) continue;
    const route = routeForPath(probe.method, probe.path);
    findings.push(...checkErrorProbe(probe, route, general, route ? sectionText(docText, route.section) : ""));
    findings.push(...checkNdjsonProbe(probe, frames));
  }
  const collect = probeById("collect", "text_only");
  if (collect && !collect.error && JSON.stringify(collect.structured) !== "{}") findings.push("E-collect-structured collect/text_only 纯文本的结构化结论不是 {}（§4.2）");
  const assessChain = probeById("assess", "fixture_chain");
  if (assessChain && !assessChain.error && assessChain.typedFrames?.length && assessChain.typedFrames[0].type !== "followup_timeline") findings.push("E-assess-order assess 首个结构化帧不是 followup_timeline（§4.6）");

  // F 形状快照
  const probeShapes = {};
  for (const probe of probes) {
    const key = `${probe.method} ${probe.path} :: ${probe.variant}`;
    const payload = probe.kind === "ndjson" ? { structured: probe.structured ?? null, frames: probe.typedFrames || [] } : probe.body;
    probeShapes[key] = {
      status: probe.status ?? null, kind: probe.kind ?? null, contentType: probe.contentType ?? null,
      error: probe.error ? "probe_error" : undefined,
      shape: payload === undefined ? {} : serializeShape(shapeOf(payload)),
    };
  }

  const report = {
    tool: "g1-interface-contract", docVersion: contract.version, pipeline: (process.env.CDSS_PIPELINE || "v1").toLowerCase(),
    routeTableRows: table.length, documentedEndpoints: [...documentedEndpoints.keys()].sort(), undocumentedRoutes,
    probedEndpoints: [...new Set(probes.filter((p) => !p.error).map((p) => `${p.method} ${p.path}`))].sort(),
    probeCount: probes.length, probeErrors: probes.filter((p) => p.error).map((p) => `${p.id}/${p.variant}: ${p.error.slice(0, 120)}`),
    coverage, findings: [...new Set(findings)].sort(), undocumentedNested, probeShapes,
  };
  return report;
}

/** 当前报告 × 冻结基线。 */
export function compareWithBaseline(report, baseline, { strict = false } = {}) {
  const failures = [];
  const notes = [];
  const known = new Set(baseline.findings || []);
  for (const finding of report.findings) if (!known.has(finding)) failures.push(`新增不一致：${finding}`);
  for (const finding of baseline.findings || []) if (!report.findings.includes(finding)) notes.push(`已消除：${finding}`);
  for (const route of report.undocumentedRoutes) if (!(baseline.undocumentedRoutes || []).includes(route)) failures.push(`新增文档未列的路由：${route}`);
  for (const [section, paths] of Object.entries(report.undocumentedNested)) {
    const before = new Set(baseline.undocumentedNested?.[section] || []);
    for (const path of paths) if (!before.has(path)) (strict ? failures : notes).push(`${section} 已文档化对象下新增未登记子键 ${path}`);
  }
  for (const [key, base] of Object.entries(baseline.probeShapes || {})) {
    const now = report.probeShapes[key];
    if (!now) { failures.push(`基线用例本次没有：${key}`); continue; }
    if (now.error) { failures.push(`用例探测出错：${key}`); continue; }
    for (const attr of ["status", "kind", "contentType"]) if (base[attr] !== now[attr]) failures.push(`${key} ${attr} ${base[attr]} → ${now[attr]}`);
    const diff = diffShapes(deserializeShape(base.shape), deserializeShape(now.shape));
    for (const path of diff.removed) failures.push(`${key} 删了路径 ${path}`);
    for (const change of diff.changed) failures.push(`${key} 类型变了 ${change.path}：${change.baseline} → ${change.current}`);
    for (const path of diff.added) (strict ? failures : notes).push(`${key} 新增路径 ${path}`);
    for (const path of diff.unobserved) notes.push(`${key} 本次未观测（父数组为空）${path}`);
  }
  for (const key of Object.keys(report.probeShapes)) if (!baseline.probeShapes?.[key]) notes.push(`基线外的新用例：${key}`);
  return { failures, notes };
}

export function baselineFromReport(report) {
  const { probeShapes, findings, undocumentedRoutes, undocumentedNested, docVersion, documentedEndpoints } = report;
  return {
    note: "G1 接口契约冻结基线。由 g1-interface-contract.mjs --write-baseline 生成；findings 是冻结时已知的文档/实现不一致，只许减少。",
    docVersion, documentedEndpoints, undocumentedRoutes, findings, undocumentedNested, probeShapes,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const valueOf = (flag) => { const at = args.indexOf(flag); return at >= 0 && args[at + 1] && !args[at + 1].startsWith("--") ? args[at + 1] : undefined; };
  const { probeRoutes, readRepoFixtures } = await import("./g1-route-probe.mjs");
  const fixtures = readRepoFixtures();
  // 探测期间路由会打印遥测到 stdout/stderr；报告只走文件与最后一行汇总。
  const silence = !args.includes("--verbose");
  const original = { log: console.log, info: console.info, warn: console.warn, error: console.error };
  if (silence) for (const name of Object.keys(original)) console[name] = () => {};
  let probes;
  try {
    probes = await probeRoutes({ slowStages: true, fixtures });
  } finally {
    if (silence) Object.assign(console, original);
  }
  const armDirs = args.flatMap((arg, i) => (args[i - 1] === "--arm" ? [arg] : []));
  const { loadArm } = await import("./g1-arm-shape.mjs");
  const arms = armDirs.map((dir) => ({ dir, entries: loadArm(dir) }));
  const report = await runContract({ docPath: valueOf("--doc") || DEFAULT_DOC, probes, fixtures, arms });
  if (arms.length > 0 && args.includes("--write-baseline")) { console.error("--write-baseline 不并入 --arm：基线只存合成探测的形状，不存来自病历的任何东西"); process.exit(2); }
  const jsonOut = valueOf("--json");
  if (args.includes("--write-baseline")) {
    const target = valueOf("--write-baseline") || DEFAULT_BASELINE;
    writeFileSync(join(ROOT, target), `${JSON.stringify(baselineFromReport(report), null, 1)}\n`);
    console.log(JSON.stringify({ tool: "g1-interface-contract", wrote: target, probes: probes.length, findings: report.findings.length }));
    return;
  }
  if (args.includes("--report") || !args.includes("--check")) {
    if (jsonOut) writeFileSync(jsonOut, JSON.stringify(report, null, 1), { mode: 0o600 });
    console.log(JSON.stringify({ tool: "g1-interface-contract", mode: "report", docVersion: report.docVersion, pipeline: report.pipeline, probes: probes.length, probeErrors: report.probeErrors.length, findings: report.findings, coverage: report.coverage, undocumentedRoutes: report.undocumentedRoutes }, null, 1));
    return;
  }
  const baselinePath = valueOf("--baseline") || DEFAULT_BASELINE;
  if (!existsSync(join(ROOT, baselinePath))) { console.error(`基线不存在：${baselinePath}；先 --write-baseline`); process.exit(2); }
  const baseline = JSON.parse(readFileSync(join(ROOT, baselinePath), "utf8"));
  const { failures, notes } = compareWithBaseline(report, baseline, { strict: args.includes("--strict") });
  if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ report, failures, notes }, null, 1), { mode: 0o600 });
  const summary = { tool: "g1-interface-contract", mode: "check", docVersion: report.docVersion, pipeline: report.pipeline, probes: probes.length, failures: failures.length, notes: notes.length };
  if (failures.length > 0) {
    console.error("G1 接口契约 FAILED:");
    for (const failure of failures) console.error(` - ${failure}`);
    console.log(JSON.stringify(summary));
    process.exit(1);
  }
  for (const note of notes.slice(0, 40)) console.log(` · ${note}`);
  console.log(JSON.stringify(summary));
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
