#!/usr/bin/env node
// 前端包第二次拆分（2026-12-13）的等价性与边界测试。不调模型、不发网络；约 0.6GB 内存、一分钟以内。
//
// 拆分做了两件事：
//   1. 术语归一（clinical-terminology.withCanonicalClinicalTerminology）不再写死在 diagnosis-types 里：服务端经
//      reasoning-terminology.server.ts 的同名函数传入，浏览器不再把服务端已归一并签名的结果重做一遍；
//   2. 页面「总治法 / 治法说明」不再在浏览器里用教材表重算，改读服务端写进辨病辨证正文的那两行
//      （treatment-method-delivered.ts）。服务端照旧用 treatment-method-display 算并写进正文。
//
// 本测试证明：
//   A. 结构：服务端凡是读推理、病例或阶段正文的调用都经 reasoning-terminology.server.ts；浏览器闭包里与服务端
//      直接用不带归一版本的地方逐个登记理由。新增调用不登记即失败（反证：造一个违规文件，必须被抓到）。
//   B. 服务端不变：三个函数与拆分前原文（基线提交的 diagnosis-types / diagnosis-parse）在约 3,600 条术语语料上
//      逐字节相同（v1、v2 两种管线口径各跑一遍）；语料里约一半确实被归一改动过（反证：不传归一时必须不同）。
//   C. 浏览器等价：签名后的载荷（服务端签名路径至少归一两次）在浏览器里不归一，与旧页面再归一一次的结果相同，
//      也就是页面显示的正是签名结果；签名在浏览器往返后照常校验通过。归一一次就停的载荷会不同（反证，
//      说明「至少两次」这一条承重；签名路径的两次由 C2 用真实签名函数钉住）。
//   D. 归一只改登记的几处字段：方剂、非药物、治法、调护、流派从不被改动——本地处方核对（local-prescription-checks，
//      只读方剂候选）可以直接用不带归一的解析。
//   E. 页面治法两行：全部教材证型行（约 2,600 行 × 若干写法）走服务端真实渲染、交付清理与签名，页面显示的就是服务端
//      写进正文的那两行（按 SummaryLine 的可展示口径比）。与拆分前页面不同的只有一类：服务端渲染正文时病名只归一过一次，
//      签名前又被归一改写（如「胆石症→胆胀→胆胀病」），旧页面拿签名病名重算查不到教材行而不出出处，服务端正文、新页面出；
//      其余逐例相同。有限结果页、附未签名草稿的有限结果页、正文与本页结果不是同一次交付时，都不显示别处的教材出处
//      （反证：只读字段原文、或全文找第一行的读法会失败）。
//   F. 第六次拆分（同日）：病例里的语义事实对象在页面只做结构读取（clinical-facts-shape.ts），流派代码与事实去重各迁到一份
//      纯模块。两种读法在全部枚举组合上只差「急症证据下限」一步；服务端读入病例照旧用完整解析，与拆分前逐字节相同（F9）；
//      流派与去重是原样迁出、同一个函数对象，与拆分前原文在语料上相同。细目见 F 节开头。
//
// 用法：node --max-old-space-size=1536 scripts/test-rebuild-signed-display.mjs
//      node scripts/test-rebuild-signed-display.mjs --split6      只跑 A 与 F 的轻量部分（约 0.3GB、几秒；F9 不在其中）

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "src");
// 拆分前最后一个提交：其中的 diagnosis-types.ts / diagnosis-parse.ts 是拆分前的原文。
const BASELINE = "e455c7a7";

Object.assign(process.env, {
  CDSS_MODEL_CALL_MEMO: "false",
  CDSS_SMALL_TASK_MEMO: "false",
  CDSS_REQUEST_ARCHIVE: "false",
  CDSS_STAGE_RESULT_REUSE: "false",
  // 只用于本进程里调用签名函数；不是部署密钥。
  REASONING_CONTRACT_SIGNING_KEY: "test-only-signing-key-for-signed-display-0123456789",
});
delete process.env.CDSS_PIPELINE;
globalThis.fetch = async () => { throw new Error("unexpected network request"); };

const jiti = createJiti(import.meta.url, { alias: {
  "@": SRC,
  "server-only": join(ROOT, "node_modules/next/dist/compiled/server-only/empty.js"),
} });
const lib = (name) => jiti.import(join(SRC, "lib", `${name}.ts`));

let failures = 0;
async function check(name, body) {
  const started = Date.now();
  try { await body(); console.log(`ok - ${name}${Date.now() - started > 3000 ? `（${((Date.now() - started) / 1000).toFixed(1)}s）` : ""}`); }
  catch (error) { failures += 1; console.log(`not ok - ${name}\n  ${String(error?.message || error).split("\n").join("\n  ")}`); }
}

const stable = (value) => JSON.stringify(value, (_key, item) => item && typeof item === "object" && !Array.isArray(item)
  ? Object.fromEntries(Object.keys(item).sort().filter((key) => item[key] !== undefined).map((key) => [key, item[key]]))
  : item);
const roundTrip = (value) => JSON.parse(JSON.stringify(value));
const readJson = (path) => JSON.parse(readFileSync(join(ROOT, path), "utf8"));

// ─── A. 结构 ────────────────────────────────────────────────────────────────────────────────

function stripComments(code) {
  let out = "";
  let quote = null;
  for (let i = 0; i < code.length;) {
    const c = code[i];
    if (quote) {
      out += c;
      if (c === "\\") { out += code[i + 1] ?? ""; i += 2; continue; }
      if (c === quote) quote = null;
      i += 1;
      continue;
    }
    if (c === "/" && code[i + 1] === "*") { const end = code.indexOf("*/", i + 2); i = end < 0 ? code.length : end + 2; continue; }
    if (c === "/" && code[i + 1] === "/") { const end = code.indexOf("\n", i + 2); i = end < 0 ? code.length : end; continue; }
    if (c === '"' || c === "'" || c === "`") quote = c;
    out += c;
    i += 1;
  }
  return out;
}

/** 静态 import / re-export：[{ spec, names: [{ imported, local, typeOnly }], typeOnly }]。 */
function importClauses(code) {
  const text = stripComments(code);
  const found = [];
  const re = /(^|[;\n}])\s*(import|export)\s+(type\s+)?([^;"'`]*?)\s*from\s*["']([^"']+)["']|(^|[;\n}])\s*import\s*["']([^"']+)["']/g;
  let m;
  while ((m = re.exec(text))) {
    if (m[7]) { found.push({ spec: m[7], names: [], typeOnly: false }); continue; }
    const clauseTypeOnly = Boolean(m[3]);
    const braces = (m[4] || "").match(/\{([\s\S]*)\}/);
    const names = braces ? braces[1].split(",").map((s) => s.trim()).filter(Boolean).map((item) => {
      const typeOnly = clauseTypeOnly || /^type\s/.test(item);
      const [imported, local] = item.replace(/^type\s+/, "").split(/\s+as\s+/).map((s) => s.trim());
      return { imported, local: local || imported, typeOnly };
    }) : [];
    const typeOnly = clauseTypeOnly || (names.length > 0 && names.every((n) => n.typeOnly) && !/^[A-Za-z_$*]/.test((m[4] || "").trim()));
    found.push({ spec: m[5], names, typeOnly });
  }
  return found;
}

function resolveSpec(spec, fromFile) {
  let base;
  if (spec.startsWith("@/")) base = join(SRC, spec.slice(2));
  else if (spec.startsWith(".")) base = resolve(dirname(fromFile), spec);
  else return undefined;
  for (const candidate of [base, ...[".ts", ".tsx", ".js", ".mjs", ".json"].map((ext) => base + ext)]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return undefined;
}

function pageClosure(entry) {
  const seen = new Set([entry]);
  const queue = [entry];
  while (queue.length) {
    const file = queue.shift();
    if (file.endsWith(".json")) continue;
    for (const clause of importClauses(readFileSync(file, "utf8"))) {
      if (clause.typeOnly) continue;
      const target = resolveSpec(clause.spec, file);
      if (target && !seen.has(target)) { seen.add(target); queue.push(target); }
    }
  }
  return seen;
}

const walk = (dir, acc = []) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path, acc);
    else if (/\.(tsx?|mjs|js)$/.test(entry.name)) acc.push(path);
  }
  return acc;
};

const NORMALIZERS = ["normalizeReasoningV2", "normalizeCaseStateInput", "parseReasoningV2"];
const SERVER_MODULE = /(?:^|\/)reasoning-terminology\.server$/;

/** 浏览器闭包里调用不带归一版本的地方与理由。 */
const PAGE_CALLERS = new Map([
  ["src/lib/diagnosis-types.ts", "定义处（normalizeCaseStateInput 把 terminology 原样传给 normalizeReasoningV2）"],
  ["src/lib/diagnosis-parse.ts", "定义处（parseReasoningV2 把 terminology 原样传下去）"],
  ["src/app/diagnosis/DiagnosisClient.tsx", "医生页面：显示服务端签名结果本身（C 节证明与旧页面相同）"],
  // 2026-12-13：状态转换主体迁到 followup-display-state-core.ts（服务端与页面共用同一段代码，各绑各的安全判定）。
  ["src/lib/followup-display-state-core.ts", "restoreWarningDisplayCase 的实现：浏览器恢复本地快照（A3 另查服务端只在复算存储视图时用它）"],
  ["src/lib/diagnosis-engine.ts", "只取归一后的 .tongueDx（A 节另查）"],
  ["src/lib/warning-display-binding.ts", "浏览器与服务端共用同一份显示材料，两边必须同口径；C 节证明对签名结果与归一版相同"],
]);
/** 服务端（不在浏览器闭包里）可以直接用不带归一版本的地方与理由。 */
const SERVER_DIRECT_CALLERS = new Map([
  // 2026-12-13：安全闸门已不在页面闭包里（页面读 safety-view 核对结果），登记从浏览器一侧移到这里；理由与 A3 的前提检查不变。
  ["src/lib/diagnosis-safety.ts", "只归一不带推理字段的合成病例 { chiefComplaint, symptoms }（A 节另查）"],
  ["src/lib/local-prescription-checks.ts", "只读解析结果的 formula.candidates；D 节证明归一从不改 formula"],
]);

function normalizerCalls(code) {
  const text = stripComments(code);
  return NORMALIZERS.filter((name) => new RegExp(String.raw`(?<!function\s)\b${name}\s*\(`).test(text));
}

/** 违规清单：不在登记里、又直接用了不带归一版本的服务端调用；以及登记里过期的条目。 */
function structuralViolations(files, closure, read) {
  const problems = [];
  const callers = new Set();
  for (const file of files) {
    const rel = relative(ROOT, file);
    const called = normalizerCalls(read(file));
    if (!called.length) continue;
    callers.add(rel);
    if (closure.has(file)) {
      if (!PAGE_CALLERS.has(rel)) problems.push(`${rel}: 浏览器闭包里新增了 ${called.join("/")} 调用，未登记理由`);
      continue;
    }
    if (SERVER_DIRECT_CALLERS.has(rel)) continue;
    const clauses = importClauses(read(file));
    for (const name of called) {
      const fromServer = clauses.some((clause) => SERVER_MODULE.test(clause.spec.replace(/\.ts$/, "")) &&
        clause.names.some((n) => n.local === name && !n.typeOnly));
      if (!fromServer) problems.push(`${rel}: 服务端调用 ${name} 没有经 reasoning-terminology.server`);
    }
  }
  for (const rel of [...PAGE_CALLERS.keys(), ...SERVER_DIRECT_CALLERS.keys()]) {
    if (!callers.has(rel)) problems.push(`${rel}: 登记过期（已不再调用）`);
  }
  return problems;
}

const PAGE_ENTRY = join(SRC, "app/diagnosis/DiagnosisClient.tsx");
const closure = pageClosure(PAGE_ENTRY);
const sourceFiles = walk(SRC);
const readSource = (file) => readFileSync(file, "utf8");

await check("A1 服务端读推理/病例/正文的调用都经 reasoning-terminology.server，例外逐个登记理由", () => {
  assert.deepEqual(structuralViolations(sourceFiles, closure, readSource), []);
});

await check("A1 反证：服务端新增一处直接调用、或浏览器闭包新增一处调用，都会被抓到", () => {
  const fakeServer = join(SRC, "lib/zz-fake-server-caller.ts");
  const fakePage = join(SRC, "lib/zz-fake-page-caller.ts");
  const fakeSources = new Map([
    [fakeServer, 'import { normalizeReasoningV2 } from "./diagnosis-types";\nexport const x = (v: unknown) => normalizeReasoningV2(v);\n'],
    [fakePage, 'import { normalizeCaseStateInput } from "./diagnosis-types";\nexport const y = (v: unknown) => normalizeCaseStateInput(v);\n'],
  ]);
  const read = (file) => fakeSources.get(file) ?? readSource(file);
  const problems = structuralViolations([...sourceFiles, fakeServer, fakePage], new Set([...closure, fakePage]), read);
  assert.ok(problems.some((p) => p.startsWith("src/lib/zz-fake-server-caller.ts")), problems.join("\n"));
  assert.ok(problems.some((p) => p.startsWith("src/lib/zz-fake-page-caller.ts")), problems.join("\n"));
});

await check("A2 归一、教材与服务端治法模块都不在页面闭包里；页面只引读正文的模块", () => {
  for (const rel of ["src/lib/reasoning-terminology.server.ts", "src/lib/clinical-terminology.ts", "src/lib/tcm-textbook-syndromes.ts", "src/lib/treatment-method-display.ts"]) {
    assert.ok(!closure.has(join(ROOT, rel)), `${rel} 进了页面闭包`);
  }
  assert.ok(closure.has(join(SRC, "lib/treatment-method-delivered.ts")));
  // 第六次拆分：事实判定、流派卡片全文、病历事实分组都不在页面闭包里；页面引的是三份纯模块（F 节）。
  for (const rel of ["src/lib/clinical-facts.ts", "src/lib/clinical-polarity.ts", "src/lib/tcm-lineages.ts", "src/lib/clinical-fact-source.ts"]) {
    assert.ok(!closure.has(join(ROOT, rel)), `${rel} 进了页面闭包`);
  }
  for (const rel of ["src/lib/clinical-facts-shape.ts", "src/lib/tcm-lineage-codes.ts", "src/lib/clinical-fact-unique.ts"]) {
    assert.ok(closure.has(join(ROOT, rel)), `页面应引 ${rel}`);
  }
  const delivered = importClauses(readSource(join(SRC, "lib/treatment-method-delivered.ts"))).filter((c) => !c.typeOnly).map((c) => c.spec).sort();
  assert.deepEqual(delivered, ["./clinical-output-authority", "./diagnosis-display-shared"]);
});

await check("A3 登记理由的前提仍成立：恢复快照只在浏览器与存储回执复算、diagnosis-engine 只取 tongueDx、安全层只归一合成病例", () => {
  const restoreImporters = sourceFiles.filter((file) => !closure.has(file) &&
    importClauses(readSource(file)).some((c) => c.names.some((n) => n.imported === "restoreWarningDisplayCase")));
  // 服务端唯一的调用方是 warning-display-storage.ts：给存储回执复算「恢复后的病例」时，必须与浏览器恢复用同一段代码
  // （显示材料两边同口径）。它此前与页面共用一个文件所以在闭包里；2026-12-13 页面改用 *-browser 入口后单列在这里。
  assert.deepEqual(restoreImporters.map((file) => relative(ROOT, file)), ["src/lib/warning-display-storage.ts"]);
  assert.ok(!closure.has(join(SRC, "lib/followup-display-state.ts")) && closure.has(join(SRC, "lib/followup-display-state-core.ts")),
    "页面应经 followup-display-state-browser.ts 引共用的状态转换，而不是服务端入口");
  const engine = stripComments(readSource(join(SRC, "lib/diagnosis-engine.ts")));
  const engineCalls = [...engine.matchAll(/normalizeCaseStateInput\(([\s\S]*?)\)\??\.(\w+)/g)];
  assert.equal(engineCalls.length, (engine.match(/normalizeCaseStateInput\(/g) || []).length, "diagnosis-engine 有不是直接取字段的调用");
  assert.deepEqual([...new Set(engineCalls.map((m) => m[2]))], ["tongueDx"]);
  const safety = stripComments(readSource(join(SRC, "lib/diagnosis-safety.ts")));
  const safetyCalls = [...safety.matchAll(/normalizeCaseStateInput\(/g)].map((m) => safety.slice(m.index, m.index + 80));
  assert.ok(safetyCalls.length > 0);
  for (const call of safetyCalls) assert.match(call, /^normalizeCaseStateInput\(\{ chiefComplaint: "", symptoms: \{ 现病史: \w+ \} \}\)/, call);
});

// ─── F. 第六次拆分：事实对象结构读取、流派代码、事实去重 ─────────────────────────────────────────
//
// 页面不再引 clinical-facts.ts（事实抽取、接地、分诊判据，连带 clinical-polarity 与分诊词表）、tcm-lineages.ts（卡片全文）、
// clinical-fact-source.ts。三样页面真在用的东西各有一份纯模块：
//   · clinical-facts-shape.ts —— 事实对象的结构读取。与 parseClinicalFacts 的差别只有「不做急症证据下限」这一步服务端判定；
//   · tcm-lineage-codes.ts —— 流派代码归一、下拉选项、流派适配段展示判据（原样迁出，tcm-lineages.ts 再导出同一个函数对象）；
//   · clinical-fact-unique.ts —— 事实条目去重（原样迁出，clinical-fact-source.ts 再导出同一个函数对象）。
// 本节证明（只用轻量模块，可单独跑：node scripts/test-rebuild-signed-display.mjs --split6）：
//   F1 全部类目 × 主体 × 状态 × 紧急度 × 分诊依据（含非法值与原型链上的键）× 几种引文：两种读法同抛错、同为 null，
//      非 null 时逐字段相同，唯一允许的差别是「结构读取仍标 emergency，完整解析压成 urgent / urgent_review」；
//      反证：下限恒不通过的读法会被判为不同；
//   F2 事实对象其余字段（就诊范围、指纹、签名、处置去向、阳性症状、判别项…）逐个塞坏值：两种读法逐字节相同；
//   F3 服务端发出的事实对象（完整解析的输出）经结构读取后原样不变，服务端再读一遍的结果与拆分前（页面先完整解析一遍
//      再发回）相同。急症证据不截断，超过 200 字时也要同判。
//   F4 就诊范围待确认判据：两份函数在全部组合上结果相同；
//   F5 病例归一：缺省用结构读取、传入 parseClinicalFacts 时用完整解析，其余字段不受影响；
//      反证：在压档的样本上两者确实不同，所以服务端入口传入完整解析这一步承重（服务端与拆分前相同见 F9，源码钉子见 test-rebuild-bundle）；
//   F6 流派：再导出的是同一个函数对象；代码归一、标签、下拉选项、适配段展示与拆分前原文在语料上逐条相同；
//      反证：卡片与索引不一致时加载时断言会抛；
//   F7 事实去重：同一个函数对象，与拆分前原文在语料上相同。

// 拆分前最后一个提交：其中的 tcm-lineages.ts / clinical-fact-source.ts 是拆分前的原文。
const SPLIT6_BASELINE = "b284e503";

function loadPreSplit(names) {
  const dir = mkdtempSync(join(tmpdir(), "cdss-split6-"));
  process.once("exit", () => rmSync(dir, { recursive: true, force: true }));
  for (const name of names) {
    let source;
    try {
      source = execFileSync("git", ["show", `${SPLIT6_BASELINE}:src/lib/${name}.ts`], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 << 20 });
    } catch (error) {
      throw new Error(`读不到基线提交 ${SPLIT6_BASELINE} 的 src/lib/${name}.ts（${error.message.split("\n")[0]}）——本节拿它当拆分前的原文对照`);
    }
    // 相对引用改指当前源码（这两个文件的依赖在本次拆分里没有动）。
    writeFileSync(join(dir, `${name}.ts`), source.replace(/from "\.\/([^"]+)"/g, (_m, spec) => `from "${join(SRC, "lib", spec)}"`));
  }
  return dir;
}

const factsFull = await lib("clinical-facts");
const factsShape = await lib("clinical-facts-shape");
const typesNow = await lib("diagnosis-types");
const lineagesNow = await lib("tcm-lineages");
const lineageCodes = await lib("tcm-lineage-codes");
const factSourceNow = await lib("clinical-fact-source");
const factUnique = await lib("clinical-fact-unique");
const preSplitDir = loadPreSplit(["tcm-lineages", "clinical-fact-source"]);
const lineagesBefore = await jiti.import(join(preSplitDir, "tcm-lineages.ts"));
const factSourceBefore = await jiti.import(join(preSplitDir, "clinical-fact-source.ts"));

const outcome = (fn, input) => {
  try { return { value: fn(structuredClone(input)) }; } catch (error) { return { threw: error?.constructor?.name || "Error" }; }
};

/** 两种读法在同一输入上的关系：same / capped（唯一允许的差别）/ different。 */
function readerRelation(input, light = factsShape.readClinicalFactsShape, full = factsFull.parseClinicalFacts) {
  const a = outcome(full, input);
  const b = outcome(light, input);
  if (a.threw || b.threw) return a.threw === b.threw ? "same" : "different";
  if (a.value === null || b.value === null) return a.value === b.value ? "same" : "different";
  if (stable(a.value) === stable(b.value)) return "same";
  const { redFlags: fullFlags, ...fullRest } = a.value;
  const { redFlags: lightFlags, ...lightRest } = b.value;
  if (stable(fullRest) !== stable(lightRest) || fullFlags.length !== lightFlags.length) return "different";
  for (let i = 0; i < fullFlags.length; i += 1) {
    const { urgency: fullUrgency, triageBasis: fullBasis, ...fullFinding } = fullFlags[i];
    const { urgency: lightUrgency, triageBasis: lightBasis, ...lightFinding } = lightFlags[i];
    // Only raw, unverified emergency input may have a longer quote in the browser. If the server
    // caps that input at urgent, the original 200-character limit still applies.
    if (lightUrgency === "emergency" && fullUrgency === "urgent" && lightFinding.quote.length > 200) {
      assert.equal(fullFinding.quote, lightFinding.quote.slice(0, 200));
      lightFinding.quote = fullFinding.quote;
    }
    if (stable(fullFinding) !== stable(lightFinding)) return "different";
    if (fullUrgency === lightUrgency && fullBasis === lightBasis) continue;
    if (!(lightUrgency === "emergency" && fullUrgency === "urgent" && fullBasis === "urgent_review" && fullFinding.status === "positive")) return "different";
  }
  return "capped";
}

const FACT_CATEGORIES = [...Object.keys(factsFull.BACKSTOP_RED_FLAG_CATEGORIES), "toString", "constructor", "unknown_category", ""];
const FACT_BASES = [...Object.keys(factsFull.TRIAGE_BASIS), "toString", "unknown_basis"];
const FACT_SUBJECTS = ["patient", "other", "uncertain", "nobody"];
const FACT_STATUSES = ["positive", "possible", "negative", "historical", "unknown", "maybe"];
const FACT_URGENCIES = ["emergency", "urgent", "clarify", "routine", "now"];
const LONG_QUOTE = `${"平素活动后气促，休息后可缓解，".repeat(16)}今晨突发呕血大量伴晕厥，血压70/40mmHg`;
const FACT_QUOTES = [
  "突发胸骨后压榨样剧烈疼痛2小时伴大汗，呕血3次，言语不清，意识模糊，血压70/40mmHg",
  "活动后胸闷气促3年",
  "偶有不适",
  LONG_QUOTE,
];
const ESCALATION = { escalationRationale: "多项原文共同提示循环不稳", escalationEvidenceQuotes: ["血压70/40mmHg", "面色苍白，四肢湿冷"] };

function* factGrid() {
  for (const category of FACT_CATEGORIES) for (const subject of FACT_SUBJECTS) for (const status of FACT_STATUSES)
    for (const urgency of FACT_URGENCIES) for (const triageBasis of FACT_BASES) for (const quote of FACT_QUOTES) {
      const finding = { category, subject, status, urgency, triageBasis, quote };
      yield { redFlags: [finding] };
      if (urgency === "emergency" && status === "positive") yield { redFlags: [{ ...finding, ...ESCALATION }] };
    }
}

const cappedSamples = [];
await check("F1 事实对象的红旗条目：全部枚举组合上两种读法均不抛错、逐字段相同，唯一差别是急症证据下限的压档", () => {
  assert.equal(LONG_QUOTE.length > 200, true);
  const counts = { same: 0, capped: 0, different: 0, threw: 0, nulls: 0, keptEmergency: 0 };
  const different = [];
  for (const input of factGrid()) {
    const relation = readerRelation(input);
    counts[relation] += 1;
    if (relation === "different") { if (different.length < 5) different.push(JSON.stringify(input)); continue; }
    const full = outcome(factsFull.parseClinicalFacts, input);
    if (full.threw) counts.threw += 1;
    else if (full.value === null) counts.nulls += 1;
    else if (full.value.redFlags[0]?.urgency === "emergency") counts.keptEmergency += 1;
    if (relation === "capped") {
      // 压档后的那一条，与「下限恒不通过」时结构读取自己写出的完全相同：压档分支也是同一段代码。
      assert.equal(stable(factsShape.parseClinicalFactsWith(structuredClone(input), () => false)), stable(full.value));
      if (cappedSamples.length < 400 && input.redFlags[0].quote.length <= 200) cappedSamples.push(input);
    }
  }
  assert.deepEqual(different, []);
  assert.ok(counts.capped >= 100 && counts.keptEmergency > 500 && counts.threw === 0 && counts.nulls > 10_000, JSON.stringify(counts));
  for (const parse of [factsShape.readClinicalFactsShape, factsFull.parseClinicalFacts]) {
    const valid = { category: "cardiac", urgency: "urgent", triageBasis: "urgent_review",
      subject: "patient", status: "positive", quote: "胸痛" };
    const expected = parse({redFlags: [valid]});
    assert.equal(expected?.redFlags.length, 1);
    for (const name of Object.getOwnPropertyNames(Object.prototype)) {
      for (const invalid of [{...valid, category:name}, {...valid, triageBasis:name}]) {
        assert.equal(parse({redFlags: [invalid]}), null);
        assert.deepEqual(parse({redFlags: [invalid, valid]}), expected);
      }
    }
  }
  console.log(`  ${counts.same + counts.capped} 条组合：相同 ${counts.same}（其中抛错 ${counts.threw}、null ${counts.nulls}、两边都是 emergency ${counts.keptEmergency}），仅压档不同 ${counts.capped}`);
});

await check("F1 反证：下限恒不通过、或少校验一项的读法，会被判为不同", () => {
  const alwaysCapped = (raw) => factsShape.parseClinicalFactsWith(raw, () => false);
  const noSubjectCheck = (raw) => factsShape.readClinicalFactsShape(
    raw && typeof raw === "object" && Array.isArray(raw.redFlags) ? { ...raw, redFlags: raw.redFlags.map((f) => ({ ...f, subject: "patient" })) } : raw);
  let caughtCap = 0;
  let caughtSubject = 0;
  for (const input of factGrid()) {
    if (readerRelation(input, alwaysCapped) === "different") caughtCap += 1;
    if (readerRelation(input, noSubjectCheck) === "different") caughtSubject += 1;
  }
  assert.ok(caughtCap > 500, `下限恒不通过只被抓到 ${caughtCap} 次`);
  assert.ok(caughtSubject > 500, `少校验主体只被抓到 ${caughtSubject} 次`);
});

const FACTS_ENVELOPE = {
  redFlags: [
    { category: "gi_bleed", subject: "patient", status: "positive", urgency: "urgent", triageBasis: "urgent_review", quote: " 黑便2天 " },
    { category: "cardiac", subject: "patient", status: "negative", urgency: "routine", triageBasis: "routine_care", quote: "否认胸痛" },
  ],
  disposition: {
    setting: "urgent_specialist",
    mustNotMiss: [{ condition: "上消化道出血", plausibility: "likely", evidenceQuotes: ["黑便2天", "黑便2天", " 乏力 "], timeWindow: "within_24h" }],
    missingInfo: "血常规", rationale: "黑便需排除活动性出血",
  },
  affirmedSymptoms: [{ term: "黑便", quote: "黑便2天" }, { term: "", quote: "x" }],
  encounterScope: { status: "unclear", quote: "黑便2天" },
  sourceFingerprint: "f".repeat(64), sourceCoverage: "full", sourceCharCount: 120, semanticStatus: "checked", resultSource: "fresh",
  reviewStatus: "single_pass", attestationVersion: "v9", extractorVersion: "extractor", promptVersion: "prompt",
  extractedAt: "2026-12-13T00:00:00.000Z", modelTrace: { extractor: { provider: "bailian", model: "qwen3.8-max" } },
  customerBindingHash: "a".repeat(64), attestation: `hmac-sha256:${"b".repeat(64)}`,
  discriminatorScreen: { status: "checked", present: [{ conceptId: "non-blanching-rash", quote: "皮疹压之不褪色" }, { conceptId: "Bad Id", quote: "x" }], models: ["deepseek-flash", 5] },
};
const JUNK = [undefined, null, 0, -1, 1.5, 2 ** 53, "", " ", "x", "unclear", "full", "partial", "checked", "unavailable", "single_pass",
  "x".repeat(700), "2026-13-45", [], [1], {}, { status: "unclear" }, { status: "unclear", quote: " q " }, { status: "historical_or_stable_only", quote: "q" },
  { extractor: { provider: " p ", model: "m" } }, { extractor: { provider: "", model: "m" } }, true];

function* envelopeCorpus() {
  yield FACTS_ENVELOPE;
  yield JSON.stringify(FACTS_ENVELOPE);
  yield `模型前言\n${JSON.stringify(FACTS_ENVELOPE)}\n后记`;
  for (const raw of [null, undefined, 5, "", "not json", '{"nope":1}', "{", [], {}, { redFlags: {} }, { redFlags: [] }, { redFlags: [null, 5, "x", {}] },
    { redFlags: [], semanticStatus: "unavailable", unavailableReason: "timeout", resultSource: "failure" }]) yield raw;
  for (const key of Object.keys(FACTS_ENVELOPE)) for (const junk of JUNK) yield { ...FACTS_ENVELOPE, [key]: junk };
  for (const semanticStatus of ["unavailable", "checked", undefined]) for (const unavailableReason of ["disabled", "aborted", "timeout", "model_error", "invalid_output", "signing_unavailable", "other", undefined]) {
    yield { ...FACTS_ENVELOPE, semanticStatus, unavailableReason };
  }
  for (const status of ["active_current_target", "historical_or_stable_only", "unclear", "other", 5, undefined]) for (const quote of ["引文", " ", "", 5, "长".repeat(300), undefined]) {
    yield { ...FACTS_ENVELOPE, encounterScope: { status, quote, reviewAgreement: "agreed" } };
  }
  for (const setting of ["emergency", "urgent_specialist", "insufficient_info", "outpatient_ok", "other", undefined]) {
    for (const mustNotMiss of [undefined, [], [{}], [{ condition: "肺栓塞", plausibility: "possible", evidenceQuotes: ["气促"] }],
      [{ condition: "x", plausibility: "likely", evidenceQuotes: ["气促"] }], [{ condition: "肺栓塞", plausibility: "certain", evidenceQuotes: ["气促"] }],
      [{ condition: "肺栓塞", plausibility: "likely", evidenceQuotes: ["x", 5] }], [{ condition: "肺栓塞", plausibility: "likely", evidenceQuotes: ["气促"], timeWindow: "within_1y" }],
      Array.from({ length: 9 }, (_v, i) => ({ condition: `情况${i}`, plausibility: "likely", evidenceQuotes: [`依据${i}`, `依据${i}`, "甲乙", "丙丁", "戊己", "庚辛"] }))]) {
      yield { ...FACTS_ENVELOPE, disposition: { setting, mustNotMiss, missingInfo: " 缺 ", rationale: "理".repeat(400) } };
    }
  }
  yield { ...FACTS_ENVELOPE, affirmedSymptoms: Array.from({ length: 45 }, (_v, i) => ({ term: `症状${i}`, quote: `原文${i}` })) };
  yield { ...FACTS_ENVELOPE, affirmedSymptoms: [{ term: "症".repeat(21), quote: "原文" }, { term: "乏力", quote: "乏" }, null, "x", { term: 5, quote: 55 }] };
  for (const status of ["checked", "unavailable", "other", undefined]) {
    yield { ...FACTS_ENVELOPE, discriminatorScreen: { status, present: Array.from({ length: 35 }, (_v, i) => ({ conceptId: `concept-${i}`, quote: `原文${i}` })), models: "x" } };
    yield { ...FACTS_ENVELOPE, discriminatorScreen: { status, present: "x" } };
  }
}

await check("F2 事实对象其余字段逐个塞坏值：两种读法逐字节相同（这些输入没有 emergency 条目）", () => {
  let checked = 0;
  let nulls = 0;
  for (const input of envelopeCorpus()) {
    const full = outcome(factsFull.parseClinicalFacts, input);
    const light = outcome(factsShape.readClinicalFactsShape, input);
    assert.equal(stable(light), stable(full), `两种读法不同：${JSON.stringify(input)?.slice(0, 300)}`);
    if (full.value === null) nulls += 1;
    checked += 1;
  }
  assert.ok(checked > 550 && nulls >= 8, `语料 ${checked} 条，其中 null ${nulls} 条`);
  console.log(`  ${checked} 条语料（其中 ${nulls} 条两边都是 null）`);
});

await check("F3 服务端发出的事实对象经结构读取后原样不变；服务端再读一遍的结果与拆分前相同", () => {
  let checked = 0;
  let longQuotes = 0;
  let pageHeldDiffers = 0;
  let index = 0;
  for (const input of factGrid()) {
    index += 1;
    const finding = input.redFlags[0];
    // emergency 条目全查（只有它们可能不同），其余每 7 条抽 1 条。
    if (finding.urgency !== "emergency" && index % 7) continue;
    const full = outcome(factsFull.parseClinicalFacts, input);
    if (full.threw || full.value === null) continue;
    // 服务端发出的对象（完整解析的输出，经一次 JSON 往返到页面）。
    const emitted = roundTrip(full.value);
    const pageBefore = roundTrip(factsFull.parseClinicalFacts(structuredClone(emitted)));
    const pageAfter = roundTrip(factsShape.readClinicalFactsShape(structuredClone(emitted)));
    // 拆分后页面手里的就是服务端发出的那一份，一个字不改。
    assert.equal(stable(pageAfter), stable(emitted), `结构读取改动了服务端发出的事实对象：${JSON.stringify(input)}`);
    // 拆分前：页面完整解析一遍再发回，服务端再完整解析；拆分后：页面结构读取再发回，服务端完整解析。闸门看到的相同。
    assert.equal(stable(factsFull.parseClinicalFacts(structuredClone(pageAfter))), stable(factsFull.parseClinicalFacts(structuredClone(pageBefore))),
      `服务端再读的结果与拆分前不同：${JSON.stringify(input)}`);
    // 任意输入（不一定是服务端发出的，例如被改过的本地快照）直接到页面：服务端再读的结果同样相同。
    const rawBefore = roundTrip(full.value);
    const rawAfter = roundTrip(factsShape.readClinicalFactsShape(structuredClone(input)));
    assert.equal(stable(factsFull.parseClinicalFacts(structuredClone(rawAfter))), stable(factsFull.parseClinicalFacts(structuredClone(rawBefore))),
      `任意输入经页面再到服务端，结果与拆分前不同：${JSON.stringify(input)}`);
    if (stable(pageAfter) !== stable(pageBefore)) pageHeldDiffers += 1;
    if (emitted.redFlags[0]?.urgency === "emergency" && finding.quote.length > 200) {
      assert.equal(emitted.redFlags[0].quote, finding.quote.trim());
    }
    if (finding.quote.length > 200) longQuotes += 1;
    checked += 1;
  }
  // 超长急症引文也必须在签名往返后保持原判定。
  assert.ok(checked > 1000 && longQuotes > 250 && pageHeldDiffers === 0, JSON.stringify({ checked, longQuotes, pageHeldDiffers }));
  console.log(`  ${checked} 条（其中引文超过 200 字 ${longQuotes} 条）；页面与服务端二次解析不一致${pageHeldDiffers} 条，服务端再读结果全部相同`);
});

await check("F4 就诊范围待确认判据：两份函数在全部组合上结果相同（页面与服务端仍是同一判据）", () => {
  const facts = [undefined, null, {}, { sourceFingerprint: "fp-1" }];
  for (const status of ["unclear", "active_current_target", "historical_or_stable_only", "other", undefined]) {
    for (const sourceFingerprint of ["fp-1", "fp-2", "", undefined]) facts.push({ encounterScope: { status, quote: "引文" }, sourceFingerprint });
    facts.push({ encounterScope: status === undefined ? undefined : { status }, sourceFingerprint: "fp-1" });
  }
  const confirmations = [undefined, null, {}, { sourceFingerprint: "fp-1" }, { sourceFingerprint: "fp-2" }, { sourceFingerprint: "" }];
  let awaiting = 0;
  for (const fact of facts) for (const confirmation of confirmations) {
    const full = outcome(() => factsFull.encounterScopeAwaitingConfirmation(fact, confirmation), null);
    const light = outcome(() => factsShape.encounterScopeAwaitingConfirmation(fact, confirmation), null);
    assert.equal(stable(light), stable(full), JSON.stringify({ fact, confirmation }));
    if (full.value === true) awaiting += 1;
  }
  assert.ok(awaiting >= 8 && awaiting < facts.length * confirmations.length, `待确认 ${awaiting} 例`);
});

const caseWithFacts = (clinicalFacts) => ({ id: "signed-display-split6", chiefComplaint: "胸闷3年", symptoms: { 现病史: "活动后胸闷气促3年" }, conversation: [], clinicalFacts });

await check("F5 病例归一：缺省用结构读取，传入 parseClinicalFacts 即完整解析，其余字段不受影响（反证：压档样本上两者不同）", () => {
  assert.ok(cappedSamples.length >= 50, `压档样本只有 ${cappedSamples.length} 条（F1 先跑）`);
  let differ = 0;
  const samples = [...cappedSamples, FACTS_ENVELOPE, { redFlags: [] }, "not json", { redFlags: [null] }, undefined];
  for (const input of samples) {
    const light = typesNow.normalizeCaseStateInput(caseWithFacts(structuredClone(input)));
    const full = typesNow.normalizeCaseStateInput(caseWithFacts(structuredClone(input)), undefined, factsFull.parseClinicalFacts);
    assert.ok(light && full);
    assert.equal(stable(light.clinicalFacts), stable(factsShape.readClinicalFactsShape(structuredClone(input)) || undefined));
    assert.equal(stable(full.clinicalFacts), stable(factsFull.parseClinicalFacts(structuredClone(input)) || undefined));
    assert.equal(stable({ ...light, clinicalFacts: undefined }), stable({ ...full, clinicalFacts: undefined }), "事实对象以外的字段不应随读法变化");
    if (stable(light.clinicalFacts) !== stable(full.clinicalFacts)) differ += 1;
  }
  assert.equal(differ, cappedSamples.length, "压档样本上缺省读法应与完整解析不同，其余样本应相同");
});

const lineageInputs = () => {
  const cards = lineagesBefore.LINEAGE_CARDS;
  const firsts = cards.map((card) => card.aliases.find(Boolean) || card.label);
  return [...new Set([
    undefined, "", " ", "warm-tonify-yang", "温补/扶阳思路", "温补／扶阳思路", "WARM-TONIFY 扶阳", "warm-tonify support-yang", "温病", "三焦", "卫气营血辨证",
    "火神派", "郑钦安", "肾命", "丹溪", "相火", "方证", "经方派", "时方验方", "岭南", "攻邪", "unrestricted", "UNRESTRICTED", "unknown", "脾胃", "脾胃论研究", "李东垣书", "东垣",
    ...cards.flatMap((card) => [card.code, card.code.toUpperCase(), ` ${card.code} `, card.label, `${card.label}。`, ...card.aliases,
      ...card.aliases.filter(Boolean).flatMap((alias) => [` ${alias} `, `患者要求按${alias}治疗`, alias.toUpperCase()])]),
    ...firsts.flatMap((a) => firsts.map((b) => `${a}与${b}`)),
  ])];
};

await check("F6 流派：再导出的是同一个函数对象；代码归一、标签、下拉选项、适配段展示与拆分前原文逐条相同", () => {
  for (const name of ["resolveLineageCode", "lineageLabel", "displayableLineageAdaptation", "LINEAGE_OPTIONS"]) {
    assert.equal(lineagesNow[name], lineageCodes[name], `tcm-lineages.${name} 应是 tcm-lineage-codes 的同一个对象`);
  }
  assert.equal(stable(lineageCodes.LINEAGE_OPTIONS), stable(lineagesBefore.LINEAGE_OPTIONS));
  assert.equal(stable(lineagesNow.LINEAGE_CARDS), stable(lineagesBefore.LINEAGE_CARDS), "卡片正文不应变");
  const inputs = lineageInputs();
  const resolved = new Set();
  for (const input of inputs) {
    const before = lineagesBefore.resolveLineageCode(input);
    assert.equal(lineageCodes.resolveLineageCode(input), before, `resolveLineageCode(${JSON.stringify(input)})`);
    assert.equal(lineageCodes.lineageLabel(input), lineagesBefore.lineageLabel(input), `lineageLabel(${JSON.stringify(input)})`);
    assert.equal(lineagesNow.getLineageCard(input).code, lineagesBefore.getLineageCard(input).code);
    resolved.add(before);
  }
  assert.ok(inputs.length > 150 && resolved.size === lineagesBefore.LINEAGE_CARDS.length, `语料 ${inputs.length} 条，归到 ${resolved.size} 个代码`);
  let shown = 0;
  let checked = 0;
  const adaptations = [null, undefined, "x", 5, {}];
  for (const lineageCode of [...lineagesBefore.LINEAGE_CARDS.map((card) => card.code), "", " ", "扶阳", "bogus", 5]) for (const label of [undefined, "", " 自定义标签 "])
    for (const applicable of ["applicable", "partial", "not-applicable", undefined, "x"]) for (const applicabilityReason of [undefined, "", " 理由 "])
      for (const influencedDecisions of [undefined, [], [{ aspect: " 选方 ", detail: " 四逆汤 " }], [{ aspect: "", detail: "x" }, null, "s", { aspect: "治法", detail: 5 }]])
        for (const alternativeDirection of [undefined, " 另一方向 "]) for (const safetyDeference of [undefined, " 安全边界 "]) {
          adaptations.push({ lineageCode, label, applicable, applicabilityReason, influencedDecisions, alternativeDirection, safetyDeference });
        }
  for (const adaptation of adaptations) {
    const before = lineagesBefore.displayableLineageAdaptation(adaptation);
    assert.equal(stable(lineageCodes.displayableLineageAdaptation(adaptation)), stable(before), JSON.stringify(adaptation));
    if (before) shown += 1;
    checked += 1;
  }
  assert.ok(checked > 3000 && shown > 500 && shown < checked, `适配段语料 ${checked} 条，其中可展示 ${shown} 条`);
  console.log(`  流派代码语料 ${inputs.length} 条；适配段语料 ${checked} 条（可展示 ${shown} 条）`);
});

await check("F6 反证：卡片与页面索引的身份字段不一致时，加载时断言会抛", () => {
  const cards = lineagesNow.LINEAGE_CARDS;
  assert.doesNotThrow(() => lineageCodes.assertLineageCodeIndexMatchesCards(cards));
  const mutated = [
    cards.map((card, i) => (i === 2 ? { ...card, aliases: [...card.aliases, "新别名"] } : card)),
    cards.map((card, i) => (i === 1 ? { ...card, label: `${card.label}（改）` } : card)),
    cards.map((card, i) => (i === 3 ? { ...card, group: "classic" } : card)),
    [cards[1], cards[0], ...cards.slice(2)],
    cards.slice(0, -1),
  ];
  for (const list of mutated) assert.throws(() => lineageCodes.assertLineageCodeIndexMatchesCards(list), /不一致/);
});

await check("F7 事实去重：同一个函数对象，与拆分前原文在语料上相同", () => {
  assert.equal(factSourceNow.uniqueClinicalFacts, factUnique.uniqueClinicalFacts);
  const pool = ["血常规、CRP等炎症指标", "未提供血常规、CRP等炎症指标", "血常规", "血常规。", "血常规；CRP", "发热3天", "发热 3 天", "发热3天，咳嗽", "咳嗽", "（咳嗽）",
    "", " ", "，。；", "胸痛：持续2小时", "胸痛持续2小时", "胸痛", "ＣＲＰ升高", "CRP升高", "舌红【苔黄】", "舌红苔黄", "否认胸痛", "否认胸痛、胸闷", "胸闷", "[胸闷]"];
  let seed = 20261213;
  const next = (n) => { // mulberry32：32 位整数运算，不丢精度
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
  let folded = 0;
  for (let i = 0; i < 4000; i += 1) {
    const values = Array.from({ length: 1 + next(8) }, () => pool[next(pool.length)]);
    const before = factSourceBefore.uniqueClinicalFacts(values);
    assert.deepEqual(factUnique.uniqueClinicalFacts(values), before, JSON.stringify(values));
    if (before.length < values.length) folded += 1;
  }
  assert.ok(folded > 1500, `只有 ${folded} 组发生了折叠`);
});

if (process.argv.includes("--split6")) {
  if (failures) {
    console.log(`\n${failures} check(s) failed`);
    process.exit(1);
  }
  console.log("\nsplit6 (A + F) checks passed; run without --split6 for the full suite");
  process.exit(0);
}

// ─── B / C / D. 术语归一 ─────────────────────────────────────────────────────────────────────

function loadBaseline() {
  // 每次只从固定提交取对照源码，临时文件既不跨运行复用也不进入后续类型检查。
  const dir = mkdtempSync(join(tmpdir(), "cdss-signed-display-"));
  process.once("exit", () => rmSync(dir, { recursive: true, force: true }));
  symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"), "dir");
  for (const name of ["diagnosis-types", "diagnosis-parse"]) {
    let source;
    try {
      source = execFileSync("git", ["show", `${BASELINE}:src/lib/${name}.ts`], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 << 20 });
    } catch (error) {
      throw new Error(`读不到基线提交 ${BASELINE} 的 src/lib/${name}.ts（${error.message.split("\n")[0]}）——本测试拿它当拆分前的原文对照`);
    }
    // 相对引用改指当前源码；diagnosis-parse 引的 diagnosis-types 仍指基线那份。
    source = source.replace(/from "\.\/([^"]+)"/g, (_m, spec) => spec === "diagnosis-types" && name === "diagnosis-parse"
      ? 'from "./diagnosis-types"' : `from "${join(SRC, "lib", spec)}"`);
    writeFileSync(join(dir, `${name}.ts`), source);
  }
  return dir;
}

const baselineDir = loadBaseline();
const base = await jiti.import(join(baselineDir, "diagnosis-types.ts"));
const baseParse = await jiti.import(join(baselineDir, "diagnosis-parse.ts"));
const server = await lib("reasoning-terminology.server");
const types = await lib("diagnosis-types");
const parse = await lib("diagnosis-parse");
const governance = await lib("clinical-governance-tables");
const signature = await lib("reasoning-contract-signature");

await check("B0 基线确是拆分前原文：基线 diagnosis-types 自带术语归一，当前文件不引术语表", () => {
  assert.match(readFileSync(join(baselineDir, "diagnosis-types.ts"), "utf8"), /withCanonicalClinicalTerminology\(parsed\.data\)/);
  assert.ok(!importClauses(readSource(join(SRC, "lib/diagnosis-types.ts"))).some((clause) => /clinical-terminology$/.test(clause.spec)));
});

const fixture = readJson("scripts/fixtures/r1028-c051-prescribe.json");
delete fixture._note;
const diagnoseBase = { ...structuredClone(fixture), stage: "diagnose", formula: null, nonPharma: null };

function terminologyCorpus() {
  const lexicon = readJson("src/data/tcm-disease-lexicon.json");
  const textbookNames = readJson("src/data/tcm-textbook-disease-names.json");
  const subtypes = readJson("src/data/tcm-textbook-disease-subtypes.source.json");
  const criteria = readJson("src/data/western-diagnostic-criteria.source.json");
  const diseases = new Set([
    ...lexicon.entries.flatMap((e) => [e.canonical, ...(e.aliases || [])]),
    ...textbookNames.names,
    ...Object.keys(textbookNames.tcmNameBySectionName || {}), ...Object.values(textbookNames.tcmNameBySectionName || {}),
    ...Object.keys(textbookNames.tcmNameByWesternName || {}), ...Object.values(textbookNames.tcmNameByWesternName || {}),
    ...Object.entries(subtypes.diseases).flatMap(([disease, kinds]) => Object.keys(kinds).map((kind) => `${disease}（${kind}）`)),
    "胸痹心悸", "痹症（腰痹）", "失眠", "失眠症", "胃脘痛", "头风病", "虚劳类病", "原发性骨质疏松症", "慢性荨麻疹", "",
  ]);
  const westerns = [...new Set([
    ...criteria.entries.map((e) => e.name),
    "高血压病", "原发性高血压", "二型糖尿病", "慢性失眠障碍", "失眠症", "阻塞性睡眠呼吸暂停低通气综合征待查", "OSA",
    "不宁腿", "高血压急症", "2型糖尿病酮症酸中毒", "慢性失眠障碍待查", "非器质性失眠", "症状性问题，病因待临床鉴别",
  ])];
  const terms = (table) => table.entries.flatMap((e) => [e.canonical, ...(e.aliases || [])]);
  const locations = terms(governance.CLINICAL_GOVERNANCE_TABLES.location);
  const natures = terms(governance.CLINICAL_GOVERNANCE_TABLES.nature);
  const corpus = [];
  for (const disease of diseases) {
    const r = structuredClone(diagnoseBase);
    r.overview.tcmDiseaseName = disease;
    corpus.push(r);
  }
  westerns.forEach((name, i) => {
    const r = structuredClone(diagnoseBase);
    r.westernDiagnosis.primary.name = name;
    r.westernDiagnosis.differentials = r.westernDiagnosis.differentials.map((row, j) => ({ ...row, name: westerns[(i + j + 1) % westerns.length] }));
    corpus.push(r);
  });
  for (let i = 0; i < locations.length; i += 3) {
    const r = structuredClone(diagnoseBase);
    r.pathogenesis.locationDifferentiation.items = locations.slice(i, i + 3);
    corpus.push(r);
  }
  for (let i = 0; i < natures.length; i += 3) {
    const r = structuredClone(diagnoseBase);
    r.pathogenesis.natureDifferentiation.items = natures.slice(i, i + 3);
    r.pathogenesis.natureDifferentiation.rootDeficiency = natures.slice(i, i + 1);
    r.pathogenesis.natureDifferentiation.branchExcess = natures.slice(i + 1, i + 3);
    corpus.push(r);
  }
  for (const syndrome of ["失眠（心脾两虚证）", "胸痹心悸证"]) {
    const r = structuredClone(diagnoseBase);
    r.overview.tcmDiseaseName = "";
    r.overview.primarySyndrome = syndrome;
    corpus.push(r);
  }
  // 带方剂与非药物的开方阶段原样一份，D 节用。
  corpus.push(structuredClone(fixture), readJson("scripts/fixtures/r1030-a042-prescribe.json"));
  return corpus;
}

const corpus = terminologyCorpus();

function caseStatesFor(reasoning, i) {
  const record = { id: `signed-display-${i}`, chiefComplaint: "皮肤瘙痒3个月", symptoms: { 现病史: "双手皲裂脱皮瘙痒" }, conversation: [] };
  return reasoning.stage === "diagnose"
    ? [{ ...record, reasoningDiagnose: reasoning, reasoningV2: reasoning }, { ...record, reasoningV2: reasoning }]
    : [{ ...record, reasoningDiagnose: diagnoseBase, reasoningPrescribe: reasoning }, { ...record, reasoningV2: reasoning }];
}

const sentinel = (reasoning) => `前文\n<!-- DIAGNOSIS_JSON_START -->\n${JSON.stringify(reasoning)}\n<!-- DIAGNOSIS_JSON_END -->`;

async function serverMatchesBaseline(label, stride = 1) {
  let checked = 0;
  let changedByTerminology = 0;
  corpus.forEach((x, i) => {
    if (i % stride) return;
    const now = server.normalizeReasoningV2(x);
    assert.ok(now, `${label}: 语料 ${i} 未通过 schema`);
    assert.equal(stable(now), stable(base.normalizeReasoningV2(x)), `${label}: normalizeReasoningV2 与拆分前不同（语料 ${i}）`);
    assert.equal(stable(server.parseReasoningV2(sentinel(x))), stable(baseParse.parseReasoningV2(sentinel(x))), `${label}: parseReasoningV2 不同（语料 ${i}）`);
    if (i % 5 === 0) {
      for (const state of caseStatesFor(x, i)) {
        assert.equal(stable(server.normalizeCaseStateInput(state)), stable(base.normalizeCaseStateInput(state)), `${label}: normalizeCaseStateInput 不同（语料 ${i}）`);
      }
    }
    if (stable(now) !== stable(types.normalizeReasoningV2(x))) changedByTerminology += 1;
    checked += 1;
  });
  return { checked, changedByTerminology };
}

await check("B1 服务端三个函数与拆分前逐字节相同（v1 口径），且语料确实走到了归一（反证：不传归一时约一半不同）", async () => {
  const { checked, changedByTerminology } = await serverMatchesBaseline("v1");
  assert.ok(checked > 3000, `语料 ${checked}`);
  assert.ok(changedByTerminology > 1000, `只有 ${changedByTerminology} 条被归一改动，语料没有覆盖归一`);
  console.log(`  ${checked} 条语料；其中 ${changedByTerminology} 条被术语归一改动`);
});

await check("F9 服务端读入病例：事实对象与拆分前逐字节相同（急症证据下限照做）；反证：缺省的结构读取在压档样本上与之不同", () => {
  // base 是拆分前的 diagnosis-types 原文（自己调用 clinical-facts.parseClinicalFacts）；server 是现在的服务端入口。
  assert.ok(cappedSamples.length >= 50, `压档样本只有 ${cappedSamples.length} 条（F1 先跑）`);
  let differ = 0;
  for (const input of [...cappedSamples, FACTS_ENVELOPE, { redFlags: [] }, "not json", { redFlags: [null] }, undefined]) {
    const now = server.normalizeCaseStateInput(caseWithFacts(structuredClone(input)));
    assert.equal(stable(now), stable(base.normalizeCaseStateInput(caseWithFacts(structuredClone(input)))),
      `服务端 normalizeCaseStateInput 与拆分前不同：${JSON.stringify(input)?.slice(0, 300)}`);
    if (stable(now) !== stable(types.normalizeCaseStateInput(caseWithFacts(structuredClone(input))))) differ += 1;
  }
  // 服务端入口若忘了把完整解析传进去，上面与基线的比对会在这些样本上失败——这一步承重。
  assert.equal(differ, cappedSamples.length, "压档样本上服务端（完整解析）应与缺省的结构读取不同，其余样本应相同");
});

await check("B2 v2 管线口径下同样与拆分前相同（v2 关闭术语归一，两边都不改）", async () => {
  process.env.CDSS_PIPELINE = "v2";
  try {
    const { changedByTerminology } = await serverMatchesBaseline("v2", 4);
    assert.equal(changedByTerminology, 0);
  } finally {
    delete process.env.CDSS_PIPELINE;
  }
});

/** 签名路径的归一次数：applyDiagnoseContractSignature / applyPrescribeContractSignature 各归一两次（C2 钉住）。 */
const signedShape = (x, passes) => {
  let y = roundTrip(server.normalizeReasoningV2(x));
  for (let k = 1; k < passes; k += 1) y = roundTrip(server.normalizeReasoningV2(y));
  return y;
};

await check("C1 签名结果（归一两次）在浏览器不归一，与旧页面再归一一次相同，即页面显示的就是签名结果", () => {
  let checked = 0;
  for (const x of corpus) {
    const signed = signedShape(x, 2);
    const page = types.normalizeReasoningV2(signed);
    assert.equal(stable(page), stable(base.normalizeReasoningV2(signed)), `旧页面与新页面不同：${x.overview.tcmDiseaseName} / ${x.westernDiagnosis?.primary?.name}`);
    assert.equal(stable(page), stable(signed), "新页面不是签名结果本身");
    assert.equal(stable(parse.parseReasoningV2(sentinel(signed))), stable(baseParse.parseReasoningV2(sentinel(signed))));
    checked += 1;
  }
  console.log(`  ${checked} 份签名结果逐份相同`);
});

await check("C1 反证：只归一一次就交付的载荷，旧页面会再改（「虚劳病→虚劳类病→虚劳」一类），所以签名路径的两次承重", () => {
  const differing = corpus.filter((x) => {
    const once = signedShape(x, 1);
    return stable(types.normalizeReasoningV2(once)) !== stable(base.normalizeReasoningV2(once));
  }).map((x) => x.overview.tcmDiseaseName);
  assert.ok(differing.length > 0, "语料里没有归一一次不收敛的写法，C1 的「两次」前提没被检验到");
  assert.ok(differing.includes("虚劳病"), differing.slice(0, 10).join("、"));
});

await check("C2 真实签名路径：签名函数自己归一至少两次，签名在浏览器往返后照常校验通过", () => {
  const unstable = structuredClone(diagnoseBase);
  unstable.overview.tcmDiseaseName = "虚劳病"; // 归一一次得「虚劳类病」，两次得「虚劳」
  const state = server.normalizeCaseStateInput({ id: "signed-display-c2", chiefComplaint: "乏力3个月", symptoms: { 现病史: "乏力，纳差" }, conversation: [] });
  const context = signature.buildDiagnoseContractSignatureContext(state);
  const content = signature.applyDiagnoseContractSignature(sentinel(unstable), context);
  const delivered = JSON.parse(content.slice(content.indexOf("<!-- DIAGNOSIS_JSON_START -->") + 29, content.indexOf("<!-- DIAGNOSIS_JSON_END -->")));
  assert.equal(delivered.overview.tcmDiseaseName, "虚劳");
  const page = parse.parseReasoningV2(content);
  assert.equal(stable(page), stable(baseParse.parseReasoningV2(content)), "签名结果在新旧页面上不同");
  assert.ok(signature.verifyDiagnoseReasoningSignature(roundTrip(page), state), "浏览器持有的结果不再能通过服务端校验");
  // 开方阶段同理。
  const prescribeState = { ...state, reasoningDiagnose: signature.signDiagnoseReasoning(server.normalizeReasoningV2(diagnoseBase), context) };
  const unstablePrescribe = structuredClone(fixture);
  unstablePrescribe.overview.tcmDiseaseName = "肾劳";
  const prescribed = signature.applyPrescribeContractSignature(sentinel(unstablePrescribe), signature.buildPrescribeContractSignatureContext(prescribeState));
  assert.equal(parse.parseReasoningV2(prescribed).overview.tcmDiseaseName, "虚劳");
  assert.equal(stable(parse.parseReasoningV2(prescribed)), stable(baseParse.parseReasoningV2(prescribed)));
});

await check("C3 浏览器与服务端共用的显示材料：由签名结果组成的病例，两种归一下的病例完全相同", () => {
  corpus.forEach((x, i) => {
    if (i % 3) return;
    for (const state of caseStatesFor(signedShape(x, 2), i)) {
      assert.equal(stable(types.normalizeCaseStateInput(state)), stable(server.normalizeCaseStateInput(state)), `语料 ${i}`);
    }
  });
});

const TERMINOLOGY_PATHS = /^(?:westernDiagnosis\.primary\.name|westernDiagnosis\.differentials\.\d+\.name|overview\.tcmDiseaseName|pathogenesis\.(?:locationDifferentiation|natureDifferentiation)\.(?:items|rootDeficiency|branchExcess|resolution|resolutionReason)(?:\.\d+)?)$/;
function differingPaths(a, b, prefix = "", out = []) {
  if (stable(a) === stable(b)) return out;
  if (a && b && typeof a === "object" && typeof b === "object" && !Array.isArray(a) === !Array.isArray(b) && !Array.isArray(a)) {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) differingPaths(a[key], b[key], prefix ? `${prefix}.${key}` : key, out);
    return out;
  }
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length && prefix.endsWith("differentials")) {
    a.forEach((item, index) => differingPaths(item, b[index], `${prefix}.${index}`, out));
    return out;
  }
  out.push(prefix);
  return out;
}

await check("D1 术语归一只改登记的几处字段；方剂、非药物、治法、调护、流派从不被改动", () => {
  const unexpected = new Set();
  let withFormula = 0;
  for (const x of corpus) {
    const canonical = server.normalizeReasoningV2(x);
    const plain = types.normalizeReasoningV2(x);
    for (const path of differingPaths(canonical, plain)) if (!TERMINOLOGY_PATHS.test(path)) unexpected.add(path);
    for (const key of ["formula", "nonPharma", "therapy", "management", "lineageAdaptation", "completeness"]) {
      assert.equal(stable(canonical[key]), stable(plain[key]), key);
    }
    if (x.formula) {
      withFormula += 1;
      assert.equal(stable(server.parseReasoningV2(sentinel(x)).formula), stable(parse.parseReasoningV2(sentinel(x)).formula));
    }
  }
  assert.deepEqual([...unexpected], []);
  assert.ok(withFormula >= 2);
});

// ─── E. 页面治法两行 ─────────────────────────────────────────────────────────────────────────

const visible = await lib("diagnosis-visible-summary");
const finalContent = await lib("delivery-final-content.server");
const streamSafety = await lib("diagnosis-stream-safety");
const guards = await lib("diagnosis-client-guards");
const methodServer = await lib("treatment-method-display");
const methodPage = await lib("treatment-method-delivered");
const shared = await lib("diagnosis-display-shared");
const safety = await lib("diagnosis-safety");
const draft = await lib("m03-provisional-draft");

const termsOf = (value) => value.split(/[，,、；;。]/u).map((term) => term.trim()).filter(Boolean);
/** SummaryLine 的口径：不可展示的值整行不出。 */
const shown = ({ text, reference }) => ({
  text: guards.isDisplayableClinicalText(text) ? text : "",
  reference: reference && guards.isDisplayableClinicalText(reference) ? reference : "",
});
const signContext = signature.buildDiagnoseContractSignatureContext(server.normalizeCaseStateInput({ id: "signed-display-e", chiefComplaint: "不适", symptoms: { 现病史: "不适" }, conversation: [] }));
/** 服务端交付：最后一次投影 → 交付前归一 → 签名 → 交付清理（与 createFinalDeliveryBarrier 的顺序相同）。 */
function delivered(reasoning) {
  const rendered = finalContent.renderFinalDeliveryContent(sentinel(reasoning).replace("前文\n", ""), "diagnose", "", undefined);
  const prepared = finalContent.prepareFinalDeliveryContent(rendered);
  const signed = signature.applyDiagnoseContractSignature(prepared, signContext);
  return visible.scrubInternalVocabularyFromVisibleText(streamSafety.sanitizeDiagnoseStreamingDraft(signed));
}
/** 旧页面：浏览器解析（拆分前的归一）后用教材表算。 */
function oldPageMethod(content) {
  const r = baseParse.parseReasoningV2(content);
  return shown(methodServer.treatmentMethodDisplay(r.therapy.overallMethod || r.overview.overallTherapy || "", r.overview.tcmDiseaseName || "", r.overview.primarySyndrome || ""));
}
/** 新页面：存的是去掉载荷的正文，结果按页面同一路径合并。 */
function newPageMethod(content) {
  const reasoning = parse.mergeReasoningStages(parse.parseReasoningV2(content), undefined);
  const diagnosis = streamSafety.sanitizeDiagnoseStreamingDraft(parse.stripDiagnosisJSON(content));
  return shown(methodPage.deliveredTreatmentMethodDisplay(diagnosis, reasoning));
}

function methodCorpus() {
  const table = readJson("src/data/tcm-textbook-syndrome-formula-table.json").rows;
  const supplement = readJson("src/data/tcm-textbook-syndrome-supplement.source.json").rows;
  const subtypes = readJson("src/data/tcm-textbook-disease-subtypes.source.json").diseases;
  const rows = [...table, ...supplement].filter((row) => row.disease && row.syndromeName && row.therapy);
  const cases = [];
  rows.forEach((row, i) => {
    cases.push({ disease: row.disease, syndrome: row.syndromeName, method: row.therapy });
    if (i % 8 === 0) {
      const fours = termsOf(row.therapy).filter((term) => /^\p{Script=Han}{4}$/u.test(term));
      if (fours.length) cases.push({ disease: row.disease, syndrome: row.syndromeName, method: fours.join("，") });
      cases.push({ disease: row.disease, syndrome: row.syndromeName, method: "健脾利湿止痒" });
      cases.push({ disease: row.disease, syndrome: `${row.syndromeName}兼气虚`, method: row.therapy });
    }
  });
  for (const [disease, kinds] of Object.entries(subtypes)) {
    const chapter = rows.filter((row) => row.disease === disease);
    for (const kind of Object.keys(kinds)) {
      const own = chapter.find((row) => row.syndromeName.startsWith(kind)) || chapter[0];
      if (own) cases.push({ disease: `${disease}（${kind}）`, syndrome: own.syndromeName, method: own.therapy });
    }
  }
  cases.push({ disease: "感冒", syndrome: "风寒束表证", method: "待补充" });
  return cases;
}

const reasoningFor = ({ disease, syndrome, method }) => {
  const r = structuredClone(diagnoseBase);
  r.overview.tcmDiseaseName = disease;
  r.overview.primarySyndrome = syndrome;
  r.overview.overallTherapy = method;
  r.therapy.overallMethod = method;
  return r;
};

const methodCases = methodCorpus();
const deliveredCases = methodCases.map((item) => ({ item, content: delivered(reasoningFor(item)) }));

/** 服务端渲染正文时用的结果：投影前归一一次（diagnosis-visible-summary.normalizedReasoningForProjection）。 */
function serverRenderedMethod(reasoning) {
  const projected = server.normalizeReasoningV2(reasoning);
  return shown(methodServer.treatmentMethodDisplay(
    shared.markdownCell(projected.therapy.overallMethod) || shared.markdownCell(projected.overview.overallTherapy),
    shared.markdownCell(projected.overview.tcmDiseaseName), shared.markdownCell(projected.overview.primarySyndrome)));
}

await check("E1 全部教材证型行：页面显示的「总治法 / 治法说明」就是服务端写进正文的那两行；与旧页面只在病名渲染后又被归一改写时不同", () => {
  let withReference = 0;
  let rewritten = 0;
  const differences = [];
  const displayed = [];
  for (const { item, content } of deliveredCases) {
    const reasoning = reasoningFor(item);
    const after = newPageMethod(content);
    displayed.push(after);
    assert.deepEqual(after, serverRenderedMethod(reasoning), `页面不是服务端正文：${item.disease} / ${item.syndrome} / ${item.method}`);
    const before = oldPageMethod(content);
    if (stable(after) !== stable(before)) {
      // 旧页面用签名载荷里的病名重算；服务端渲染时病名只归一过一次。两者不同的唯一来源必须是这一步改了病名。
      const renderedName = server.normalizeReasoningV2(reasoning).overview.tcmDiseaseName;
      const signedName = parse.parseReasoningV2(content).overview.tcmDiseaseName;
      assert.notEqual(renderedName, signedName, `旧页面与新页面不同，但病名没变：${item.disease} / ${item.syndrome} / ${item.method}`);
      differences.push(`${item.disease}（渲染时「${renderedName}」，签名「${signedName}」）/${item.syndrome}`);
    }
    if (after.reference) withReference += 1;
    if (after.text && after.text !== termsOf(item.method).join("，")) rewritten += 1;
  }
  // 在上线版 e32f0690 独立用相同 methodCorpus、normalizeReasoningV2 和 treatmentMethodDisplay
  // 计算。冻结每一行的完整文字和出处，页面与服务端一起丢行或串行也会失败。
  const digest = rows => createHash("sha256").update(JSON.stringify(rows)).digest("hex");
  const baseline = "bee9854528b9b845c5a09a0ae8ddc568c23eb54a676c768dcc5d350bb4383394";
  assert.deepEqual([displayed.length, withReference, rewritten], [3571, 1835, 0]);
  assert.equal(digest(displayed), baseline);
  const missing = structuredClone(displayed);
  missing.find(row => row.reference).reference = "";
  assert.notEqual(digest(missing), baseline);
  console.log(`  ${deliveredCases.length} 例逐例等于服务端正文（${withReference} 例带教材出处，${rewritten} 例六字治法拆成四字项）`);
  console.log(`  其中 ${differences.length} 例与拆分前页面不同，全部是病名在服务端渲染后又被归一改写（服务端正文带出处、签名病名查不到教材行）：`);
  for (const line of [...new Set(differences)].slice(0, 12)) console.log(`    ${line}`);
});

await check("E1 反证：只按签名治法原文呈现（不读正文）会在带出处或拆分的病例上与旧页面不同", () => {
  const naive = deliveredCases.filter(({ content }) => {
    const r = parse.parseReasoningV2(content);
    const verbatim = shown({ text: termsOf(r.therapy.overallMethod || "").join("，"), reference: "" });
    return stable(verbatim) !== stable(oldPageMethod(content));
  });
  assert.equal(naive.length, 1826, "上线版逐例核过的裸治法差异数变了");
});

await check("E2 六字治法仅能取原有概念，不能换成另一项或丢掉并列治法", () => {
  const terms = ["健脾利湿止痒", "养血润燥"];
  assert.equal(methodPage.renderedMethodMatchesSigned("健脾利湿，养血润燥", terms), true);
  assert.equal(methodPage.renderedMethodMatchesSigned("健脾化痰，养血润燥", terms), false);
  assert.equal(methodPage.renderedMethodMatchesSigned("健脾利湿", terms), false);
});

await check("E3 识别「是本例签名治法的一种呈现」不漏：服务端对每一例写出的总治法都被认作本例的", () => {
  for (const item of methodCases) {
    const { text } = methodServer.treatmentMethodDisplay(shared.markdownCell(item.method), item.disease, item.syndrome);
    if (!text) continue;
    assert.ok(methodPage.renderedMethodMatchesSigned(text, termsOf(shared.markdownCell(item.method))), `${item.method} → ${text}`);
  }
});

function limitedContext(redFlag) {
  const state = server.normalizeCaseStateInput({ id: `signed-display-limited-${redFlag}`, chiefComplaint: "头晕2天", symptoms: { 现病史: "头晕2天" }, conversation: [] });
  const evaluated = safety.evaluateSafetyGate(state);
  const gate = redFlag ? { ...evaluated, status: "red_flag", redFlags: ["突发剧烈头痛伴呕吐"] } : evaluated;
  const limited = signature.signDiagnoseReasoning(safety.buildSafetyLimitedDiagnosisReasoning(state, gate), signature.buildDiagnoseContractSignatureContext(state));
  return { state, page: safety.renderSafetyLimitedDiagnosisContract(state, gate, limited) };
}

await check("E4 有限结果页（无「治则治法」一节）：页面按签名治法原文呈现，与旧页面相同", () => {
  for (const redFlag of [false, true]) {
    const { page } = limitedContext(redFlag);
    assert.equal(methodPage.renderedTherapyLines(parse.stripDiagnosisJSON(page)), undefined);
    const after = newPageMethod(page);
    assert.deepEqual(after, oldPageMethod(page));
    assert.ok(after.text, "有限结果页的总治法应当照常显示");
  }
});

await check("E5 附未签名工作草稿的有限结果页：不读草稿里另一份结果的治法与出处（反证：全文找第一行会读到草稿的出处）", () => {
  const { state, page } = limitedContext(false);
  const draftReasoning = server.normalizeReasoningV2(reasoningFor({ disease: "感冒", syndrome: "风寒束表证", method: "辛温解表，宣肺散寒" }));
  const section = draft.renderM03ProvisionalDraftSection(draftReasoning, ["m03_chain_empty"], "", state);
  assert.match(section, /\*\*治法说明\*\*：/);
  const withDraft = draft.insertM03ProvisionalDraft(page, section);
  assert.deepEqual(newPageMethod(withDraft), oldPageMethod(withDraft));
  assert.equal(newPageMethod(withDraft).reference, "");
  const naiveReference = /^\*\*治法说明\*\*：(.*)$/mu.exec(parse.stripDiagnosisJSON(withDraft))?.[1] || "";
  assert.ok(naiveReference.includes("风寒束表证"), "反证没有落地：全文第一行不是草稿的出处");
});

await check("E6 正文与本页结果不是同一次交付：不显示别处的教材出处，按签名治法原文呈现（反证：直接读正文会显示别的证型的出处）", () => {
  const a = delivered(reasoningFor({ disease: "感冒", syndrome: "风寒束表证", method: "辛温解表，宣肺散寒" }));
  const b = server.normalizeReasoningV2(reasoningFor({ disease: "胸痹", syndrome: "痰浊闭阻证", method: "通阳泄浊，豁痰宣痹" }));
  const staleDiagnosis = streamSafety.sanitizeDiagnoseStreamingDraft(parse.stripDiagnosisJSON(a));
  const display = methodPage.deliveredTreatmentMethodDisplay(staleDiagnosis, b);
  assert.deepEqual(display, { text: "通阳泄浊，豁痰宣痹", reference: "" });
  assert.match(methodPage.renderedTherapyLines(staleDiagnosis)?.reference || "", /风寒束表证/);
});

await check("E7 服务端判总治法不可展示时正文不出这一行，页面同样不出（旧页面也不出）", () => {
  const content = delivered(reasoningFor({ disease: "感冒", syndrome: "风寒束表证", method: "待补充" }));
  assert.equal(methodPage.renderedTherapyLines(parse.stripDiagnosisJSON(content))?.text, undefined);
  assert.deepEqual(newPageMethod(content), oldPageMethod(content));
  assert.equal(newPageMethod(content).text, "");
});

await check("E8 签名治法里夹竖线或换行时，页面与服务端正文、HIS、报告同为 markdownCell 后的写法（拆分前页面原样显示竖线，与它们不一致）", () => {
  const content = delivered(reasoningFor({ disease: "感冒", syndrome: "风寒束表证", method: "辛温解表|宣肺散寒" }));
  assert.equal(methodPage.renderedTherapyLines(parse.stripDiagnosisJSON(content))?.text, "辛温解表 宣肺散寒");
  assert.equal(newPageMethod(content).text, "辛温解表 宣肺散寒");
  assert.equal(oldPageMethod(content).text, "辛温解表|宣肺散寒");
});

if (failures) {
  console.log(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("\nall signed-display checks passed");
