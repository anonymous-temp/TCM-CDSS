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
// 目标（PLAN：主页面业务脚本 ≤0.5MB）尚未达到，见末行「target」；--strict 把它当硬检查。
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
// 再降就把这个数往下改，不许往上改。
const PAGE_CEILING_KIB = 1_540; // 约 2% 余量给并行改动；只许往下调
// 压缩后的业务脚本估算（逐文件去类型+压缩求和，JSON 按紧凑序列化计，不含 react/next 框架）。
// 第五次拆分前实测 1,407.0 KiB，拆分后 762.4 KiB；中医治疗项目改读显示索引后 680.0 KiB。
// 棘轮：只许往下调；目标 TARGET_KIB。
const MINIFIED_CEILING_KIB = 694; // 约 2% 余量给并行改动；只许往下调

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
