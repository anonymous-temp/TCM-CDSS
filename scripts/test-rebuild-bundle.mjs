#!/usr/bin/env node
// 医生页面前端包的静态依赖与体积守卫（2026-12-13 重做，方案 artifacts/rebuild-brief/PLAN.md §4.1「页面脚本体积」）。
//
// 不编译、不调模型、内存很小：从 src/app 下每个 "use client" 入口出发，沿静态（非 type-only）
// import 图走一遍——与打包器同样的可达性——统计会进浏览器的源码与 JSON。
//
// 硬检查（现在必须过，防回退）：
//   1. 客户端闭包里没有 *.server.* 模块、"server-only"、node 内置模块、解析不到的 import；
//   2. 已经切出前端包的知识表（CUT_TABLES：方剂目录、医案索引、流派条目方…）不得再被引入；
//   3. 32 KiB 以上的 JSON 只能是 KNOWN_REMAINING 里登记过的（每条写明是哪条客户端逻辑在用）——新增一张就失败；
//      表切出去以后必须从 KNOWN_REMAINING 删掉（防止名单只增不减）；
//   4. 页面闭包总字节（源码+JSON，未压缩）不得超过 PAGE_CEILING_KIB（棘轮：只许往下调）；
//   5. 已经切出前端包的模块（CUT_MODULES：安全闸门 diagnosis-safety 及绑定它的服务端入口）不得再被引入；
//   6. 压缩后的业务脚本估算不得超过 MINIFIED_CEILING_KIB（棘轮：只许往下调；用 next 自带 swc 逐文件估算）；
//   7. 反证：守卫本身不是空转——从开方合同出发的闭包必须被判出 CUT_TABLES，
//      从服务端入口 followup-display-state.ts 出发的闭包必须被判出 CUT_MODULES。
//
// 这里逐文件估算。含第三方业务依赖的整图检查在 test:rebuild-clinical-render 中单独执行。
//
// 用法：
//   node scripts/test-rebuild-bundle.mjs                 硬检查
//   node scripts/test-rebuild-bundle.mjs --report        最重的模块与外部包
//   node scripts/test-rebuild-bundle.mjs --holders       哪些模块直接引 JSON、引了多少
//   node scripts/test-rebuild-bundle.mjs --direct        页面每个直接依赖各自带进多少
//   node scripts/test-rebuild-bundle.mjs --why=src/lib/x.ts   入口到某文件的一条引用链
//   node scripts/test-rebuild-bundle.mjs --minified      同硬检查（压缩估算现在默认就做；保留此开关以兼容旧用法）
//   node scripts/test-rebuild-bundle.mjs --strict        额外要求压缩后 ≤ 512 KiB（目标；当前不过）

import { readFileSync, existsSync, statSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { builtinModules, createRequire } from "node:module";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "src");
const PAGE_ENTRY = join(SRC, "app/diagnosis/DiagnosisClient.tsx");
const TARGET_KIB = 512; // 主页面业务脚本（压缩后，不含 react/next 框架）
const JSON_MAX_BYTES = 32 * 1024;
// 棘轮：2026-12-13 拆分后实测 25,271 KiB（拆分前 67,774 KiB）；同日第二次拆分（浏览器不再重做术语归一、
// 治法教材出处改读服务端正文）后实测 13,865 KiB；第三次拆分（药名身份与十八反改读服务端核对结果、
// 必填字段标签不再整份读治理词表）后实测 3,848 KiB；第四次（十八反核对结果、显示回执）后 2,873 KiB；
// 第五次（安全闸门改读服务端 safety-view 核对结果，diagnosis-safety 出包）后实测 1,643 KiB；
// 同日中医治疗项目改读精简显示索引（tcm-treatment-display-index）后实测 1,508 KiB。
// 第六次（事实对象改结构读取 clinical-facts-shape、流派代码 tcm-lineage-codes、事实去重 clinical-fact-unique，
// clinical-facts / clinical-polarity / tcm-lineages / clinical-fact-source 出包）后实测 1,165.6 KiB。
// 再降就把这个数往下改，不许往上改。
const PAGE_CEILING_KIB = 1_190; // 约 2% 余量给并行改动；只许往下调
// 压缩后的业务脚本估算（逐文件去类型+压缩求和，JSON 按紧凑序列化计，不含 react/next 框架）。
// 第五次拆分前实测 1,407.0 KiB，拆分后 762.4 KiB；中医治疗项目改读显示索引后 680.0 KiB；第六次拆分后 506.0 KiB。
// 棘轮：只许往下调；目标 TARGET_KIB。
const MINIFIED_CEILING_KIB = 512; // 已到目标线，棘轮即目标（实测 506.0，余量约 1%）；只许往下调

// 已经切出前端包的表：客户端逻辑不需要它们，重新引入就是回退。
const CUT_TABLES = [
  "src/data/clinical-vocabulary-derived.json",
  "src/data/tcm-nondrug-treatment-evidence-catalog.json",
  "src/data/tcm-formula-sources.json",
  "src/data/tcm-formula-governed-catalog.json",
  "src/data/tcm-modern-case-formula-index.json",
  "src/data/tcm-verified-formula-supplements.json",
  "src/data/tcm-formula-core-herbs.json",
  "src/data/tcm-formula-retrieval-index.json",
  "src/data/tcm-lineage-entry-formulas.json",
  "src/data/tcm-textbook-formula-sources.json",
  "src/data/tcm-formula-lineage-affinity.source.json",
  "src/data/tcm-antithrombotic-herb-avoid.json",
  // 2026-12-13 第二次拆分：术语归一只在服务端做（reasoning-terminology.server.ts），页面读签名结果；
  // 治法的教材出处由服务端写进辨病辨证正文，页面读那两行（treatment-method-delivered.ts）。
  "src/data/tcm-textbook-syndrome-formula-table.json",
  "src/data/tcm-textbook-syndrome-supplement.source.json",
  "src/data/tcm-disease-lexicon.json",
  "src/data/tcm-diagnostics-syndrome-criteria.json",
  "src/data/tcm-jingfang-patterns.json",
  "src/data/tcm-textbook-disease-subtypes.source.json",
  "src/data/tcm-textbook-section-names.source.json",
  "src/data/tcm-textbook-emergency-overrides.source.json",
  "src/data/tcm-emergency-redflag-map.source.json",
  "src/data/tcm-formula-original-compositions.json",
  "src/data/tcm-fangjixue-formula-citations.json",
  "src/data/tcm-differentiation-rules.json",
  "src/data/tcm-formula-composition-rules.json",
  "src/data/tcm-formula-discrimination-graph.json",
  // 2026-12-13 第三次拆分：药名身份归一与十八反配对改读服务端与药名清单逐字绑定的核对结果
  // （/api/tcm-knowledge/herb-safety-facts，herb-safety-facts.ts）；必填字段标签不再整份读治理词表。
  "src/data/tcm-herb-identity-catalog.json",
  "src/data/tcm-knowledge.json",
  "src/data/tcm-herb-textbook-references.json",
  "src/data/tcm-herb-verified-functions.json",
  "src/data/tcm-herb-function-supplements.source.json",
  "src/data/tcm-herb-function-corrections.source.json",
  "src/data/tcm-herb-dose-clinician-policy.source.json",
  "src/data/tcm-herb-nonpharmacopoeia-dose.source.json",
  "src/data/tcm-syndrome-lexicon.json",
  "src/data/tcm-treatment-principle-lexicon.json",
  // 2026-12-13 第五次拆分：安全闸门不在浏览器里运行，页面读服务端对当前病例状态逐字绑定的核对结果
  // （/api/diagnosis/safety-view，safety-view-case.ts）。闸门的判别表随之出包。
  "src/data/drug-condition-contraindications.json",
  "src/data/priority-evaluation-windows.source.json",
  "src/data/redflag-discriminators.json",
  "src/data/western-disease-care.source.json",
  // 2026-12-13 第六次拆分：病例里的语义事实对象在页面只做结构读取（clinical-facts-shape.ts），事实判定留在服务端；
  // 分诊词表、胸痛构词式、引文对齐表、必填字段表与概括回答词表随 clinical-facts / clinical-polarity / clinical-fact-source 出包。
  "src/data/redflag-triage-lexicon.json",
  "src/data/cardiac-pressure-forms.source.json",
  "src/data/record-quote-alignment.source.json",
  "src/data/clinical-required-field-matrix.json",
  "src/data/clinical-vocabulary-blanket-answers.json",
];

// 已经切出前端包的模块：重新被页面（直接或间接）引入就是回退。
// 页面的同名能力在各自的浏览器入口（*-browser.ts / safety-view-case.ts / diagnosis-safety-text.ts）。
const CUT_MODULES = [
  ["src/lib/diagnosis-safety.ts", "安全闸门：页面读 safety-view 核对结果（safety-view-case.ts）"],
  ["src/lib/followup-display-state.ts", "服务端入口（绑定 diagnosis-safety）：页面用 followup-display-state-browser.ts"],
  ["src/lib/warning-display-storage.ts", "服务端入口：页面用 warning-display-storage-browser.ts"],
  ["src/lib/warning-display-observation.ts", "服务端入口：页面用 warning-display-observation-browser.ts"],
  ["src/lib/patient-relevant-medication-risk.ts", "说明书风险提示的患者相关投影：页面读核对结果里的 medicationRiskNotes"],
  ["src/lib/pediatric-dose-rule.ts", "儿童剂量规则：只在服务端安全层与开方合同里用"],
  // 2026-12-13 第六次拆分
  ["src/lib/clinical-facts.ts", "事实抽取、接地与分诊判据：页面用 clinical-facts-shape.ts 做结构读取"],
  ["src/lib/clinical-polarity.ts", "极性与时序判定：只在服务端事实层、安全层与病历事实分组里用"],
  ["src/lib/cardiac-pain-lexicon.ts", "胸痛构词式：只在服务端事实层与安全层里用"],
  ["src/lib/source-quote-alignment.ts", "引文对齐：只在服务端接地与核对里用"],
  ["src/lib/clinical-fact-source.ts", "病历事实出处与西医依据分组：页面只用去重，在 clinical-fact-unique.ts"],
  ["src/lib/tcm-lineages.ts", "流派卡片全文、追问策略与各派判据：页面用 tcm-lineage-codes.ts（代码、选项、适配段展示）"],
];

// 仍在前端包里的大表与原因：这些是客户端当前真在用的逻辑，要切掉必须把那段逻辑改成读服务端结果
// （逐条见交付报告），不能用空桩或懒加载充数。表变少时从这里删；新增一张不在表里的大 JSON 即失败。
const KNOWN_REMAINING = new Map([
  ["src/data/phi-clinical-lexemes.json", "浏览器端本地病例脱敏（phi-sanitizer）"],
]);

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const whyArg = args.find((a) => a.startsWith("--why="))?.slice(6);

const NODE_BUILTINS = new Set(builtinModules.flatMap((m) => [m, `node:${m}`]));
const EXTS = [".ts", ".tsx", ".js", ".mjs", ".jsx", ".json"];

function stripComments(code) {
  let out = "";
  let i = 0;
  const n = code.length;
  let quote = null;
  while (i < n) {
    const c = code[i];
    if (quote) {
      out += c;
      if (c === "\\") { out += code[i + 1] ?? ""; i += 2; continue; }
      if (c === quote) quote = null;
      i += 1;
      continue;
    }
    if (c === "/" && code[i + 1] === "*") { const end = code.indexOf("*/", i + 2); i = end < 0 ? n : end + 2; continue; }
    if (c === "/" && code[i + 1] === "/") { const end = code.indexOf("\n", i + 2); i = end < 0 ? n : end; continue; }
    if (c === '"' || c === "'" || c === "`") quote = c;
    out += c;
    i += 1;
  }
  return out;
}

/** 静态 import / re-export / 副作用 import / require；返回 [{ spec, typeOnly }]。 */
function staticImports(code) {
  const text = stripComments(code);
  const found = [];
  const re = /(^|[;\n}])\s*(import|export)\s+(type\s+)?([^;"'`]*?)\s*from\s*["']([^"']+)["']|(^|[;\n}])\s*import\s*["']([^"']+)["']|\brequire\(\s*["']([^"']+)["']\s*\)/g;
  let m;
  while ((m = re.exec(text))) {
    if (m[7]) { found.push({ spec: m[7], typeOnly: false }); continue; }
    if (m[8]) { found.push({ spec: m[8], typeOnly: false }); continue; }
    let typeOnly = Boolean(m[3]);
    const clause = m[4] ?? "";
    if (!typeOnly) {
      const braces = clause.match(/^\{([\s\S]*)\}$/);
      if (braces) {
        const items = braces[1].split(",").map((s) => s.trim()).filter(Boolean);
        typeOnly = items.length > 0 && items.every((s) => /^type\s/.test(s));
      }
    }
    found.push({ spec: m[5], typeOnly });
  }
  return found;
}

function resolveSpec(spec, fromFile) {
  let base;
  if (spec.startsWith("@/")) base = join(SRC, spec.slice(2));
  else if (spec.startsWith(".")) base = resolve(dirname(fromFile), spec);
  else return { external: spec };
  for (const c of [base, ...EXTS.map((e) => base + e), ...EXTS.map((e) => join(base, "index" + e))]) {
    if (existsSync(c) && statSync(c).isFile()) return { file: c };
  }
  return { missing: base };
}

const packageName = (spec) => (spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0]);

function measure(entry) {
  const parent = new Map([[entry, null]]);
  const queue = [entry];
  const files = [];
  const externals = new Set();
  const problems = [];
  while (queue.length) {
    const file = queue.shift();
    files.push(file);
    if (extname(file) === ".json") continue;
    const rel = relative(ROOT, file);
    if (/\.server\.(ts|tsx|js|mjs)$/.test(file)) problems.push(`server module in client closure: ${rel}`);
    for (const { spec, typeOnly } of staticImports(readFileSync(file, "utf8"))) {
      if (typeOnly) continue;
      if (spec === "server-only") { problems.push(`imports "server-only": ${rel}`); continue; }
      if (NODE_BUILTINS.has(spec) || NODE_BUILTINS.has(spec.split("/")[0])) { problems.push(`node built-in "${spec}": ${rel}`); continue; }
      const r = resolveSpec(spec, file);
      if (r.external) { externals.add(packageName(r.external)); continue; }
      if (r.missing) { problems.push(`unresolved "${spec}" from ${rel}`); continue; }
      if (!parent.has(r.file)) { parent.set(r.file, file); queue.push(r.file); }
    }
  }
  const sized = files.map((f) => ({ file: f, bytes: statSync(f).size }));
  const total = sized.reduce((s, x) => s + x.bytes, 0);
  const json = sized.filter((x) => extname(x.file) === ".json");
  return { files, externals, problems, parent, sized, total, json };
}

function chain(parent, target) {
  const out = [];
  for (let cur = target; cur; cur = parent.get(cur)) out.unshift(relative(ROOT, cur));
  return out;
}

function walk(dir, acc = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, acc);
    else if (/\.(tsx?|jsx?)$/.test(e.name)) acc.push(p);
  }
  return acc;
}

const clientEntries = () => walk(join(SRC, "app"))
  .filter((f) => /^\s*["']use client["']/.test(stripComments(readFileSync(f, "utf8"))));

const kib = (bytes) => (bytes / 1024).toFixed(1);
const page = measure(PAGE_ENTRY);

if (whyArg) {
  const target = resolve(ROOT, whyArg);
  console.log(page.parent.has(target) ? chain(page.parent, target).join("\n  -> ") : `not reached: ${whyArg}`);
  process.exit(0);
}

if (flag("--report")) {
  console.log(`page closure: ${page.files.length} files, ${kib(page.total)} KiB (src+json); json ${page.json.length} files ${kib(page.json.reduce((s, x) => s + x.bytes, 0))} KiB`);
  for (const x of [...page.sized].sort((a, b) => b.bytes - a.bytes).slice(0, 40)) console.log(`  ${kib(x.bytes).padStart(9)} KiB  ${relative(ROOT, x.file)}`);
  console.log(`  externals: ${[...page.externals].sort().join(", ")}`);
}

if (flag("--holders")) {
  for (const f of page.files) {
    if (extname(f) === ".json") continue;
    const names = [];
    let bytes = 0;
    for (const { spec, typeOnly } of staticImports(readFileSync(f, "utf8"))) {
      const r = typeOnly ? {} : resolveSpec(spec, f);
      if (r.file && extname(r.file) === ".json") { const b = statSync(r.file).size; bytes += b; names.push(`${relative(SRC, r.file)}:${kib(b)}`); }
    }
    if (bytes) console.log(`${kib(bytes).padStart(9)} KiB  ${relative(ROOT, f)}\n           ${names.join(" ")}`);
  }
}

if (flag("--direct")) {
  const direct = [...new Set(staticImports(readFileSync(PAGE_ENTRY, "utf8")).filter((i) => !i.typeOnly)
    .map((i) => resolveSpec(i.spec, PAGE_ENTRY).file).filter(Boolean))];
  for (const r of direct.map((f) => ({ f, ...measure(f) })).sort((a, b) => b.total - a.total)) {
    console.log(`  ${kib(r.total).padStart(10)} KiB ${String(r.files.length).padStart(4)} files  ${relative(ROOT, r.f)}`);
  }
}

let minifiedBytes;
{
  // 逐文件去类型+压缩后求和（无 tree-shaking，偏保守的上界）；JSON 按紧凑序列化计。框架（react/next）不计。
  const require = createRequire(join(ROOT, "package.json"));
  const swc = require("next/dist/build/swc");
  await swc.loadBindings();
  minifiedBytes = 0;
  let jsonBytes = 0;
  for (const file of page.files) {
    const code = readFileSync(file, "utf8");
    if (extname(file) === ".json") { const b = Buffer.byteLength(JSON.stringify(JSON.parse(code))); minifiedBytes += b; jsonBytes += b; continue; }
    const t = await swc.transform(code, {
      filename: file,
      jsc: { parser: { syntax: "typescript", tsx: file.endsWith("x") }, target: "es2020", transform: { react: { runtime: "automatic" } } },
      module: { type: "es6" },
    });
    minifiedBytes += Buffer.byteLength((await swc.minify(t.code, { compress: true, mangle: true, module: true })).code);
  }
  console.log(`minified business script estimate: ${kib(minifiedBytes)} KiB (code ${kib(minifiedBytes - jsonBytes)} KiB + json ${kib(jsonBytes)} KiB; target ${TARGET_KIB} KiB)`);
}

let failures = 0;
function check(name, fn) {
  try { fn(); console.log(`ok - ${name}`); }
  catch (e) { failures += 1; console.log(`not ok - ${name}\n  ${String(e.message).split("\n").join("\n  ")}`); }
}

check("scanner: value, type-only, re-export, side-effect, require, multi-line and commented imports", () => {
  const sample = [
    'import a from "./a";',
    'import type { T } from "./t";',
    'import { type U, type V } from "./u";',
    'import { type W, x } from "./w";',
    'export { y } from "./y";',
    'export type { Z } from "./z";',
    'export * from "./star";',
    'import "server-only";',
    'import "./side";',
    'const r = require("./req");',
    'import {\n  m1,\n  m2,\n} from "./multi";',
    '// import c from "./comment";',
    '/* import d from "./block"; */',
  ].join("\n");
  const got = staticImports(sample).filter((i) => !i.typeOnly).map((i) => i.spec).sort();
  assert.deepEqual(got, ["./a", "./multi", "./req", "./side", "./star", "./w", "./y", "server-only"]);
});

check("counter-proof: a closure that starts at the M04 contract is caught by CUT_TABLES", () => {
  const contract = measure(join(SRC, "lib/diagnosis-stage-contract.ts"));
  const hit = CUT_TABLES.filter((f) => contract.parent.has(join(ROOT, f)));
  assert.ok(hit.length >= 3, `expected the guard to fire on diagnosis-stage-contract.ts, got ${hit.join(", ") || "nothing"}`);
});

const entries = clientEntries();
check("client entries found (diagnosis page included)", () => {
  assert.ok(entries.includes(PAGE_ENTRY), `"use client" entries: ${entries.map((e) => relative(ROOT, e)).join(", ")}`);
});

for (const entry of entries) {
  const rel = relative(ROOT, entry);
  const m = entry === PAGE_ENTRY ? page : measure(entry);
  check(`${rel}: no server modules, server-only, node built-ins or unresolved imports`, () => {
    assert.deepEqual(m.problems, []);
  });
  check(`${rel}: tables already cut from the browser bundle stay out`, () => {
    const hit = CUT_TABLES.filter((f) => m.parent.has(join(ROOT, f)))
      .map((f) => `${f} via ${chain(m.parent, join(ROOT, f)).slice(1, -1).join(" <- ")}`);
    assert.deepEqual(hit, []);
  });
  check(`${rel}: every JSON over ${JSON_MAX_BYTES / 1024} KiB is a registered remaining dependency`, () => {
    const unknown = m.json.filter((x) => x.bytes > JSON_MAX_BYTES && !KNOWN_REMAINING.has(relative(ROOT, x.file)))
      .map((x) => `${relative(ROOT, x.file)} (${kib(x.bytes)} KiB) via ${chain(m.parent, x.file).slice(1, -1).join(" <- ")}`);
    assert.deepEqual(unknown, []);
  });
}

check("counter-proof: the server entry followup-display-state.ts still reaches the safety gate (CUT_MODULES is not vacuous)", () => {
  const server = measure(join(SRC, "lib/followup-display-state.ts"));
  assert.ok(server.parent.has(join(SRC, "lib/diagnosis-safety.ts")), "the server entry is expected to bind diagnosis-safety");
});

for (const entry of entries) {
  const rel = relative(ROOT, entry);
  const m = entry === PAGE_ENTRY ? page : measure(entry);
  check(`${rel}: modules already cut from the browser bundle stay out (safety gate and its server entries)`, () => {
    const hit = CUT_MODULES.filter(([f]) => m.parent.has(join(ROOT, f)))
      .map(([f, why]) => `${f}（${why}） via ${chain(m.parent, join(ROOT, f)).slice(1, -1).join(" <- ")}`);
    assert.deepEqual(hit, []);
  });
}

// ─── 第六次拆分（2026-12-13）：页面侧纯模块与服务端原文的源码级一致 ─────────────────────────────────
//
// 共用结构解析的唯一实现，对照拆分前源码。显式列出依赖注入与急症引文保留规则。
const preSplitFacts = execFileSync("git", ["show", "b284e503:src/lib/clinical-facts.ts"], { cwd: ROOT, encoding: "utf8" });

const readRel = (rel) => readFileSync(join(ROOT, rel), "utf8");
const squash = (text) => stripComments(text).replace(/\s+/g, " ").trim();

/** 从 marker 起取一个声明的原文：函数/接口取到配平的 }，const 取到配平后的第一个分号。找不到返回 undefined。 */
function declaration(text, marker) {
  const at = text.indexOf(marker);
  if (at < 0) return undefined;
  const isConst = /^(?:export\s+)?const\s/.test(marker);
  let depth = 0;
  let started = false;
  for (let i = at; i < text.length; i += 1) {
    const c = text[i];
    if (c === "{" || c === "(" || c === "[") { depth += 1; started = true; }
    else if (c === "}" || c === ")" || c === "]") depth -= 1;
    if (!started || depth !== 0) continue;
    if (isConst) { const semi = text.indexOf(";", i); return semi < 0 ? undefined : text.slice(at, semi + 1); }
    if (c === "}") return text.slice(at, i + 1);
  }
  return undefined;
}

// 两份里逐字相同的声明（shape 里不带 export 的，marker 取不含 export 的那一段）。
const SHAPE_VERBATIM = [
  "const EMERGENCY_TRIAGE_BASES: ReadonlySet<TriageBasis> = new Set([",
  "const CATEGORY_EMERGENCY_BASES: Record<BackstopRedFlagCategory, ReadonlySet<TriageBasis>> = {",
  "const DISPOSITION_SETTINGS = [",
  "const PRIORITY_EVALUATION_WINDOWS = [",
  "const VALID_STATUSES: ReadonlySet<string> = new Set([",
  "const VALID_URGENCIES: ReadonlySet<string> = new Set([",
  "const VALID_SUBJECTS: ReadonlySet<string> = new Set([",
  "function boundedString(value: unknown, maxLength: number): string | undefined {",
  "function memberOf<const T extends readonly string[]>(value: unknown, values: T): T[number] | undefined {",
  "function safeJsonParse(text: string): unknown {",
  "function parseDiscriminatorScreen(raw: unknown): DiscriminatorScreen | undefined {",
  "function parseClinicalDisposition(raw: unknown): ClinicalDisposition | undefined {",
  "export function encounterScopeAwaitingConfirmation(",
];
// parseClinicalFacts → parseClinicalFactsWith 登记在册的五处替换；每处在原文里必须恰好出现一次。
const SHAPE_PARSE_SUBSTITUTIONS = [
  ["export function parseClinicalFacts(raw: unknown): ClinicalFacts | null {",
    "export function parseClinicalFactsWith(raw: unknown, evidenceFloor?: EmergencyEvidenceFloor): ClinicalFacts | null {"],
  ["(category in BACKSTOP_RED_FLAG_CATEGORIES)", "Object.hasOwn(RED_FLAG_CATEGORY_KEYS, category)"],
  ["triageBasis in TRIAGE_BASIS", "Object.hasOwn(TRIAGE_BASIS_KEYS, triageBasis)"],
  ['quote: quote.trim().slice(0, 200),', 'quote: parsedUrgency === "emergency" && evidenceFloorSatisfied ? quote.trim() : quote.trim().slice(0, 200),'],
  ["emergencyEvidenceFloorSatisfied(", "!evidenceFloor || evidenceFloor("],
];
const objectKeys = (text) => (text ? [...stripComments(text).matchAll(/^\s{2}([a-z_]+):/gm)].map((m) => m[1]) : []);

function clinicalFactsShapeProblems(factsSource, shapeSource) {
  const problems = [];
  const bridge = declaration(factsSource, SHAPE_PARSE_SUBSTITUTIONS[0][0]);
  if (!bridge || squash(bridge) !== SHAPE_PARSE_SUBSTITUTIONS[0][0] + " return parseClinicalFactsWith(raw, emergencyEvidenceFloorSatisfied); }") {
    problems.push("服务端必须在共享解析中核对急症证据");
  }
  for (const marker of SHAPE_VERBATIM) {
    if (declaration(factsSource, marker)) problems.push("服务端重复定义 " + marker);
    const original = declaration(preSplitFacts, marker);
    const copy = declaration(shapeSource, marker);
    if (!original || !copy) problems.push(`找不到声明（${original ? "clinical-facts-shape.ts" : "clinical-facts.ts"}）：${marker}`);
    else if (squash(original) !== squash(copy)) problems.push(`与 clinical-facts.ts 原文不同：${marker}`);
  }
  let expected = declaration(preSplitFacts, SHAPE_PARSE_SUBSTITUTIONS[0][0]);
  if (!expected) problems.push("clinical-facts.ts 里找不到 parseClinicalFacts");
  else {
    for (const [from, to] of SHAPE_PARSE_SUBSTITUTIONS) {
      if (expected.split(from).length !== 2) problems.push(`parseClinicalFacts 原文里「${from}」应恰好出现一次`);
      expected = expected.replace(from, to);
    }
    const actual = declaration(shapeSource, SHAPE_PARSE_SUBSTITUTIONS[0][1]);
    if (!actual) problems.push("clinical-facts-shape.ts 里找不到 parseClinicalFactsWith");
    else if (squash(expected) !== squash(actual)) problems.push("parseClinicalFactsWith 与 parseClinicalFacts 原文不同（登记的五处替换之外）");
  }
  for (const [original, copy, label] of [
    ["export const BACKSTOP_RED_FLAG_CATEGORIES = {", "const RED_FLAG_CATEGORY_KEYS: Record<BackstopRedFlagCategory, true> = {", "红旗类目键"],
    ["export const TRIAGE_BASIS = {", "const TRIAGE_BASIS_KEYS: Record<TriageBasis, true> = {", "分诊依据键"],
  ]) {
    const want = objectKeys(declaration(factsSource, original));
    const got = objectKeys(declaration(shapeSource, copy));
    if (want.length < 10) problems.push(`${label}：clinical-facts.ts 里只读到 ${want.length} 个，读法失效`);
    if (JSON.stringify(want) !== JSON.stringify(got)) problems.push(`${label}与 clinical-facts.ts 不同：${want.filter((k) => !got.includes(k)).concat(got.filter((k) => !want.includes(k))).join("、") || "顺序不同"}`);
  }
  // 不传下限的结构读取只有这一个入口；shape 不得引入任何运行时依赖（只许 import type）。
  if (!/export function readClinicalFactsShape\(raw: unknown\): ClinicalFacts \| null \{\s*return parseClinicalFactsWith\(raw\);\s*\}/.test(shapeSource)) {
    problems.push("readClinicalFactsShape 应是 parseClinicalFactsWith(raw)（不传下限）");
  }
  const runtimeImports = staticImports(shapeSource).filter((i) => !i.typeOnly).map((i) => i.spec);
  if (runtimeImports.length) problems.push(`clinical-facts-shape.ts 不应有运行时依赖：${runtimeImports.join(", ")}`);
  return problems;
}

const FACTS_REL = "src/lib/clinical-facts.ts";
const SHAPE_REL = "src/lib/clinical-facts-shape.ts";
check("clinical-facts-shape.ts shares one structural parser with server and matches pre-split rules (five registered substitutions)", () => {
  assert.deepEqual(clinicalFactsShapeProblems(readRel(FACTS_REL), readRel(SHAPE_REL)), []);
});

check("counter-proof: drift on either side of the clinical-facts / clinical-facts-shape pair is caught", () => {
  const facts = readRel(FACTS_REL);
  const shape = readRel(SHAPE_REL);
  const mutate = (text, from, to) => { assert.ok(text.includes(from), `反证的前提不成立，源码里没有：${from}`); return text.replace(from, to); };
  const cases = [
    ["shape 少一个类目键", facts, mutate(shape, "  gi_alarm: true,\n", "")],
    ["shape 的状态枚举少一个值", facts, mutate(shape, '"negative", "historical", "unknown",', '"negative", "unknown",')],
    ["shape 的类目急症依据表多放行一项", facts, mutate(shape, 'gi_alarm: new Set(["major_active_bleeding", "shock_or_anaphylaxis"]),', 'gi_alarm: new Set(["major_active_bleeding", "shock_or_anaphylaxis", "other_immediate_threat"]),')],
    ["shape 的解析少校验一项", facts, mutate(shape, "if (typeof subject !== \"string\" || !VALID_SUBJECTS.has(subject)) continue;", "")],
    ["shape 把下限改成恒通过", facts, mutate(shape, "!evidenceFloor || evidenceFloor(", "true || evidenceFloor(")],
    ["服务端漏传证据判据", mutate(facts, "parseClinicalFactsWith(raw, emergencyEvidenceFloorSatisfied)", "parseClinicalFactsWith(raw)"), shape],
    ["服务端重复声明结构表", facts + '\nconst VALID_STATUSES: ReadonlySet<string> = new Set([]);', shape],
    ["回传时截断急症依据", facts, mutate(shape, 'parsedUrgency === "emergency" && evidenceFloorSatisfied ? quote.trim() : quote.trim().slice(0, 200)', 'quote.trim().slice(0, 200)')],
    ["clinical-facts.ts 新增一个类目而 shape 没跟", mutate(facts, "export const BACKSTOP_RED_FLAG_CATEGORIES = {\n", "export const BACKSTOP_RED_FLAG_CATEGORIES = {\n  new_category: \"x\",\n"), shape],
    ["共享模块的就诊范围判据漂移", facts, mutate(shape, 'if (facts?.encounterScope?.status !== "unclear") return false;', 'if (facts?.encounterScope?.status === "active_current_target") return false;')],
    ["shape 带上了运行时依赖", facts, mutate(shape, 'import type { ClinicalStateStatus } from "./clinical-state";', 'import { containsUnknownClinicalCue } from "./clinical-state";\nimport type { ClinicalStateStatus } from "./clinical-state";')],
  ];
  for (const [name, factsSource, shapeSource] of cases) {
    assert.ok(clinicalFactsShapeProblems(factsSource, shapeSource).length > 0, `没有抓到：${name}`);
  }
});

check("server reads case facts with the full parser; the page closure never calls it", () => {
  const wrapper = readRel("src/lib/reasoning-terminology.server.ts");
  assert.ok(staticImports(wrapper).some((i) => !i.typeOnly && i.spec === "./clinical-facts"), "reasoning-terminology.server.ts 应引 clinical-facts");
  assert.match(stripComments(wrapper), /return normalizeCaseStateInputShape\(value, terminology, parseClinicalFacts\);/,
    "服务端读入病例必须把 parseClinicalFacts 传给 normalizeCaseStateInput（否则服务端不再做急症证据下限）");
  const types = stripComments(readRel("src/lib/diagnosis-types.ts"));
  assert.match(types, /readClinicalFacts: ClinicalFactsReader = readClinicalFactsShape,/, "diagnosis-types 的缺省读法应是结构读取");
  assert.match(types, /clinicalFacts: readClinicalFacts\(input\.clinicalFacts\) \|\| undefined,/);
  const callers = page.files.filter((f) => extname(f) !== ".json" && /\bparseClinicalFacts\s*\(/.test(stripComments(readFileSync(f, "utf8"))));
  assert.deepEqual(callers.map((f) => relative(ROOT, f)), [], "页面闭包里不应再调用 parseClinicalFacts");
});

check("counter-proof: the server entries still reach what the page no longer loads (the new CUT_MODULES are not vacuous)", () => {
  const wrapper = measure(join(SRC, "lib/reasoning-terminology.server.ts"));
  for (const rel of ["src/lib/clinical-facts.ts", "src/lib/clinical-polarity.ts", "src/data/redflag-triage-lexicon.json"]) {
    assert.ok(wrapper.parent.has(join(ROOT, rel)), `服务端读入入口应带着 ${rel}`);
  }
  assert.ok(measure(join(SRC, "lib/tcm-lineages.ts")).parent.has(join(SRC, "lib/tcm-lineage-codes.ts")), "tcm-lineages.ts 应从 tcm-lineage-codes.ts 再导出");
  assert.ok(measure(join(SRC, "lib/clinical-fact-source.ts")).parent.has(join(SRC, "lib/clinical-fact-unique.ts")), "clinical-fact-source.ts 应从 clinical-fact-unique.ts 再导出");
  for (const rel of ["src/lib/clinical-facts-shape.ts", "src/lib/tcm-lineage-codes.ts", "src/lib/clinical-fact-unique.ts"]) {
    assert.ok(page.parent.has(join(ROOT, rel)), `页面应引 ${rel}`);
  }
});

/** 流派代码索引与卡片的四个身份字段逐张相同（运行时另有 tcm-lineages.ts 加载时的断言；这里钉住断言还在、定义只有一份）。 */
function lineageSplitProblems(lineagesSource, codesSource) {
  const problems = [];
  const cards = [...lineagesSource.matchAll(/^ {4}code: ("[^"]+"),\n {4}label: ([^\n]+),\n {4}group: ("[^"]+"),[\s\S]*?^ {4}aliases: (\[[^\]]*\]),/gm)];
  const spleenLabel = lineagesSource.match(/^const SPLEEN_STOMACH_LABEL = ("[^"]+");/m)?.[1];
  const expected = cards.map((m) => `{ code: ${m[1]}, label: ${m[2] === "SPLEEN_STOMACH_LABEL" ? spleenLabel : m[2]}, group: ${m[3]}, aliases: ${m[4]} },`);
  const index = (declaration(codesSource, "export const LINEAGE_CODE_INDEX: readonly LineageCodeEntry[] = [") || "")
    .split("\n").map((line) => line.trim()).filter((line) => line.startsWith("{ code:"));
  if (cards.length < 6) problems.push(`tcm-lineages.ts 里只读到 ${cards.length} 张卡，读法失效`);
  if (JSON.stringify(expected) !== JSON.stringify(index)) problems.push("LINEAGE_CODE_INDEX 与 LINEAGE_CARDS 的 code/label/group/aliases 不一致");
  const lineages = stripComments(lineagesSource);
  if (!/^assertLineageCodeIndexMatchesCards\(LINEAGE_CARDS\);$/m.test(lineages)) problems.push("tcm-lineages.ts 加载时应调用 assertLineageCodeIndexMatchesCards(LINEAGE_CARDS)");
  for (const name of ["resolveLineageCode", "lineageLabel", "displayableLineageAdaptation"]) {
    if (new RegExp(String.raw`function\s+${name}\s*\(`).test(lineages)) problems.push(`tcm-lineages.ts 里又定义了一份 ${name}`);
    if (!new RegExp(String.raw`export \{[^}]*\b${name}\b[^}]*\} from "\./tcm-lineage-codes\.ts";`).test(lineages)) problems.push(`tcm-lineages.ts 应从 tcm-lineage-codes.ts 再导出 ${name}`);
  }
  if (/const\s+LINEAGE_OPTIONS\s*=/.test(lineages)) problems.push("tcm-lineages.ts 里又定义了一份 LINEAGE_OPTIONS");
  return problems;
}

check("lineage codes and the fact de-duplication have one definition each (page modules re-exported by the server-side modules)", () => {
  assert.deepEqual(lineageSplitProblems(readRel("src/lib/tcm-lineages.ts"), readRel("src/lib/tcm-lineage-codes.ts")), []);
  const source = stripComments(readRel("src/lib/clinical-fact-source.ts"));
  assert.ok(!/function\s+uniqueClinicalFacts\s*\(/.test(source), "clinical-fact-source.ts 里又定义了一份 uniqueClinicalFacts");
  assert.match(source, /import \{ uniqueClinicalFacts \} from "\.\/clinical-fact-unique";/);
  assert.match(source, /export \{ uniqueClinicalFacts \};/);
  assert.deepEqual(staticImports(readRel("src/lib/clinical-fact-unique.ts")).map((i) => i.spec), [], "clinical-fact-unique.ts 不应有依赖");
});

check("counter-proof: a lineage card whose identity fields differ from the page index, or a second definition, is caught", () => {
  const lineages = readRel("src/lib/tcm-lineages.ts");
  const codes = readRel("src/lib/tcm-lineage-codes.ts");
  const mutate = (text, from, to) => { assert.ok(text.includes(from), `反证的前提不成立，源码里没有：${from}`); return text.replace(from, to); };
  assert.ok(lineageSplitProblems(mutate(lineages, 'aliases: ["温病", "卫气营血", "三焦辨证"],', 'aliases: ["温病", "卫气营血", "三焦辨证", "新别名"],'), codes).length > 0, "卡片多了一个别名没有抓到");
  assert.ok(lineageSplitProblems(lineages, mutate(codes, 'label: "经方思路"', 'label: "经方"')).length > 0, "索引标签改了没有抓到");
  assert.ok(lineageSplitProblems(mutate(lineages, "assertLineageCodeIndexMatchesCards(LINEAGE_CARDS);\n", ""), codes).length > 0, "去掉加载时核对没有抓到");
  assert.ok(lineageSplitProblems(`${lineages}\nexport function resolveLineageCode(raw?: string): string { return raw || ""; }\n`, codes).length > 0, "第二份 resolveLineageCode 没有抓到");
});

check("KNOWN_REMAINING has no stale entries (remove a table once it is out of the page)", () => {
  const stale = [...KNOWN_REMAINING.keys()].filter((f) => !page.parent.has(join(ROOT, f)));
  assert.deepEqual(stale, []);
});

check(`diagnosis page closure ≤ ${PAGE_CEILING_KIB} KiB (ratchet; src + json before minification)`, () => {
  assert.ok(page.total / 1024 <= PAGE_CEILING_KIB, `page closure is ${kib(page.total)} KiB over ${page.files.length} files`);
});

check(`diagnosis page minified business script ≤ ${MINIFIED_CEILING_KIB} KiB (ratchet; per-file swc estimate)`, () => {
  assert.ok(minifiedBytes / 1024 <= MINIFIED_CEILING_KIB, `minified estimate is ${kib(minifiedBytes)} KiB`);
});

if (flag("--strict")) {
  check(`target: minified business script ≤ ${TARGET_KIB} KiB`, () => {
    assert.ok(minifiedBytes / 1024 <= TARGET_KIB, `minified estimate ${kib(minifiedBytes)} KiB`);
  });
}

console.log(`target: page closure ${kib(page.total)} KiB raw (${page.files.length} files, ${page.json.filter((x) => x.bytes > JSON_MAX_BYTES).length} large JSON); ` +
  `goal ≤ ${TARGET_KIB} KiB minified business script${minifiedBytes == null ? " (run --minified to measure)" : `, now ${kib(minifiedBytes)} KiB`}`);
if (failures) {
  console.log(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("\nall bundle checks passed");
