#!/usr/bin/env node
// 每一个交付栏先后被哪些程序改过（第一一五轮「每一栏只由一处来写」的常备工具）。
//
// 用途：某一栏写坏了，几分钟内查到是哪条规则、哪几行代码改的；清理规则之前核对「关掉它输出变不变」。
// 不调用模型、不联网：输入是「模型写的结果（或已交付的结果）+ 病历」，走的是定稿与交付的确定性环节。
//
// 两种量法，各答一个问题：
//   1. 规则级（逐条关掉重算）：对每条 rewriteAllowed 规则，关掉它、同一输入重算、比最终差别。答「这一栏归哪条规则管」。
//      只重算这一段里真正被问到的规则；V1_DISABLED_REWRITES 里关着的反过来打开重算，单独列出。
//      被另一条规则完全盖住的规则在这里看不出差别（两条各关一次都不变），要配合第 2 种量法。
//   2. 语句级（按执行先后记录）：给交付投影的三个主函数逐语句记录前后差别。答「先后被谁改过、各改了几次」，
//      没有规则编号的语句也记，写明行号和它调用的函数。
//
//   node scripts/audit/field-writers.mjs                              仓库夹具 + 合成病例，全部规则
//   node scripts/audit/field-writers.mjs --field formulaAnalysis      只看某一栏（路径里含这一段）
//   node scripts/audit/field-writers.mjs --rules ds.regrade,mc.herbRows
//   node scripts/audit/field-writers.mjs --input 病例.json            自备病例（数组，格式见 loadRepositoryCases）
//   --cases 子串  只跑部分病例    --steps-only  只做第 2 种    --out 目录  写 field-writers.md 与 field-writers.json
//   --dump 文件   写出每一段的最终输出（改代码前后各写一份，逐字比较）
//
// 查不到的：路由里要调用模型的环节（通读、定稿依据、逐味功效选择）；没有规则编号、又不在三个主函数里的改动只计入「语句级」的外层语句。
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";
import ts from "typescript";
import { syntheticCases } from "../fixtures/r1115-onewriter/cases.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const START = "<!-- DIAGNOSIS_JSON_START -->", END = "<!-- DIAGNOSIS_JSON_END -->";
export const wrap = (value) => `## 结果\n\n${START}\n${JSON.stringify(value, null, 2)}\n${END}\n`;
export const unwrap = (content) => JSON.parse(content.slice(content.lastIndexOf(START) + START.length, content.lastIndexOf(END)));

// ── 差别：按叶子路径归并，数组下标归并成 []；对象数组按名字对齐，增删一整行记在 xxx[] 上 ──
const ROW_KEYS = ["herbName", "name", "nodeId", "diseaseName", "syndrome", "item", "projectName", "project", "location", "therapy", "trigger"];
const rowKey = (rows) => ROW_KEYS.find((key) => rows.length > 0 && rows.every((row) => row && typeof row === "object" && typeof row[key] === "string"));
export function fieldChanges(before, after, at = "") {
  if (before === after || JSON.stringify(before) === JSON.stringify(after)) return [];
  if (Array.isArray(before) && Array.isArray(after)) {
    const key = rowKey([...before, ...after]);
    if (!key && before.length === after.length) return before.flatMap((row, index) => fieldChanges(row, after[index], `${at}[]`));
    const left = [...after], out = [];
    for (const row of before) {
      const index = left.findIndex((other) => key ? other?.[key] === row[key] : JSON.stringify(other) === JSON.stringify(row));
      if (index < 0) out.push({ path: `${at}[]`, before: row, after: undefined });
      else out.push(...fieldChanges(row, left.splice(index, 1)[0], `${at}[]`));
    }
    out.push(...left.map((row) => ({ path: `${at}[]`, before: undefined, after: row })));
    return out.length > 0 ? out : [{ path: `${at}[]`, before, after }]; // 内容相同只换了次序
  }
  if (before && after && typeof before === "object" && typeof after === "object" && !Array.isArray(before) && !Array.isArray(after)) {
    return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap((key) => fieldChanges(before[key], after[key], at ? `${at}.${key}` : key));
  }
  return [{ path: at, before, after }];
}

// ── 语句级记录：在内存里给 delivered-surface.ts 的主函数插桩，不改源文件 ──
const TRACED = { projectDeliveredReasoningInternal: "projected", deliveredDiagnose: "reasoning", deliveredPrescribe: "reasoning" };
const ruleIdsIn = (text) => [...new Set([...text.matchAll(/rewriteAllowed\("([^"]+)"/gu)].map((match) => match[1]))];
export function instrumentProjection(source) {
  const file = ts.createSourceFile("delivered-surface.ts", source, ts.ScriptTarget.Latest, true);
  const inserts = [], statements = [];
  const known = new Set();
  for (const node of file.statements) {
    if (ts.isFunctionDeclaration(node) && node.name) known.add(node.name.text);
    if (ts.isImportDeclaration(node) && node.importClause?.namedBindings && ts.isNamedImports(node.importClause.namedBindings)) for (const item of node.importClause.namedBindings.elements) known.add(item.name.text);
  }
  const lineOf = (node) => file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
  const calls = (node) => {
    const names = new Set();
    const walk = (child) => { if (ts.isCallExpression(child) && ts.isIdentifier(child.expression) && known.has(child.expression.text)) names.add(child.expression.text); ts.forEachChild(child, walk); };
    walk(node);
    for (const plain of ["record", "records", "rewriteAllowed", "isLimitedDiagnose", "redFlagActiveFor"]) names.delete(plain);
    return [...names];
  };
  const visit = (node, fn, variable, outerRules) => {
    if (ts.isReturnStatement(node) || ts.isFunctionDeclaration(node) || ts.isContinueStatement(node) || ts.isEmptyStatement(node)) return;
    const text = node.getText(file);
    const rules = [...new Set([...outerRules, ...ruleIdsIn(text)])];
    const inner = ts.isBlock(node) ? node : ts.isForOfStatement(node) || ts.isIfStatement(node) ? (ts.isIfStatement(node) ? node.thenStatement : node.statement) : undefined;
    const callsTraced = Object.keys(TRACED).some((name) => text.includes(`${name}(`));
    if (inner && ts.isBlock(inner) && (callsTraced || rules.length > 1 || text.split("\n").length > 25)) {
      const own = ts.isBlock(node) ? outerRules : [...new Set([...outerRules, ...ruleIdsIn((node.expression ?? node).getText(file))])];
      for (const child of inner.statements) visit(child, fn, variable, own);
      if (ts.isIfStatement(node) && node.elseStatement) visit(node.elseStatement, fn, variable, own);
      return;
    }
    if (callsTraced || ts.isVariableStatement(node)) return; // 声明之间发生的改动由下一条语句的「之前」比出来，记作未归属
    const id = statements.push({ fn, line: lineOf(node), rules, calls: calls(node).slice(0, 8) }) - 1;
    inserts.push([node.getStart(file), `{ globalThis.__fieldWriters?.(${id}, ${variable}, true); try { `], [node.getEnd(), ` } finally { globalThis.__fieldWriters?.(${id}, ${variable}, false); } }`]);
  };
  for (const node of file.statements) if (ts.isFunctionDeclaration(node) && node.name && TRACED[node.name.text]) {
    const variable = TRACED[node.name.text];
    let ready = variable !== "projected"; // projected 声明之后才有对象可记
    for (const child of node.body.statements) {
      if (ready) visit(child, node.name.text, variable, []);
      else if (ts.isVariableStatement(child) && child.getText(file).startsWith("const projected ")) ready = true;
    }
  }
  let out = source;
  for (const [at, text] of inserts.sort((a, b) => b[0] - a[0])) out = out.slice(0, at) + text + out.slice(at);
  return { source: out, statements };
}

// ── 载入 ──
export async function loadModules({ trace = true } = {}) {
  globalThis.fetch = async () => { throw new TypeError("field-writers 不联网"); };
  const jiti = createJiti(import.meta.url, { alias: { "@": `${root}/src`, "server-only": `${root}/node_modules/next/dist/compiled/server-only/empty.js` } });
  const lib = (name) => jiti.import(`${root}/src/lib/${name}.ts`);
  const modules = {
    policy: await lib("pipeline-policy"), surface: await lib("delivered-surface"), api: await lib("diagnosis-api"),
    summary: await lib("diagnosis-visible-summary"), safety: await lib("diagnosis-safety"), compiler: await lib("m04-proposal-compiler"),
    modificationSafety: await lib("m04-modification-safety"), provenance: await lib("tcm-formula-provenance"),
    normalize: (await lib("reasoning-terminology.server")).normalizeCaseStateInput, parse: await lib("diagnosis-parse"),
  };
  // 药名、方名这一层的字符串缓存（载入时定）里没有规则，留着省一半时间；按整段病历或整份结果记的缓存不分规则开关，
  // 开着会把「关掉」那次算成没变——它们每次调用时读这个变量，载入后再关。
  process.env.CDSS_PURE_MEMO = "false";
  if (trace) {
    const filename = `${root}/src/lib/delivered-surface.ts`;
    const { source, statements } = instrumentProjection(readFileSync(filename, "utf8"));
    modules.traced = await jiti.evalModule(source, { filename, ext: ".ts", async: true, forceTranspile: true });
    modules.statements = statements;
  }
  return modules;
}

// ── 病例 ──
/** 病例格式：{ key, caseState?, recordText?, patient?, m03?（模型原始或已交付的辨证）, m04Proposal?（模型的开方提案，配 m03）, prescribe?（已成形的开方结果）, options? } */
export function loadRepositoryCases() {
  const cases = [], seen = new Set();
  const add = (item) => {
    const mark = JSON.stringify([item.m03, item.prescribe, item.m04Proposal, item.recordText, item.caseState]);
    if (!seen.has(mark)) { seen.add(mark); cases.push(item); }
  };
  const collect = (key, value, context) => {
    if (typeof value === "string") {
      for (const [, json] of value.matchAll(/<!-- DIAGNOSIS_JSON_START -->(.*?)<!-- DIAGNOSIS_JSON_END -->/gsu)) { try { collect(key, JSON.parse(json), context); } catch { /* 不是 JSON 的片段 */ } }
      return;
    }
    if (!value || typeof value !== "object") return;
    if (value.stage && value.overview && value.pathogenesis) { add({ key, ...context, ...(value.stage === "diagnose" ? { m03: value } : { prescribe: value }) }); return; }
    const caseState = value.input ?? value.caseState;
    if (value.m03?.overview && value.m04?.formula) { add({ key, ...context, recordText: value.record, patient: value.patient, m03: value.m03, prescribe: value.m04 }); return; }
    const own = { ...context, ...(caseState?.chiefComplaint ? { caseState } : {}), ...(typeof value.recordText === "string" ? { recordText: value.recordText } : typeof value.record === "string" ? { recordText: value.record } : {}), ...(value.patient ? { patient: value.patient } : {}) };
    for (const [field, child] of Object.entries(value)) collect(`${key}.${field}`, child, own);
  };
  for (const file of readdirSync(`${root}/scripts/fixtures`, { recursive: true }).map(String).sort()) {
    if (!file.endsWith(".json") || file.startsWith("pipeline-v2/") || file.startsWith("open-language-classes/")) continue;
    const raw = readFileSync(`${root}/scripts/fixtures/${file}`, "utf8");
    if (raw.includes("primarySyndrome") && raw.includes("stage")) collect(file.replace(/\.json$/u, ""), JSON.parse(raw), {});
  }
  return [...cases, ...syntheticCases()];
}

// ── 重算链：一段 = 一组连着跑的确定性环节，输入固定、输出可比 ──
async function segmentsFor(item, m) {
  const state = item.caseState ? m.safety.withSafetyGate(m.normalize(structuredClone(item.caseState))) : undefined;
  const recordText = item.recordText ?? (state ? m.safety.clinicalGroundingText(state) : undefined);
  const patient = state?.patient ?? item.patient;
  const age = state ? m.safety.authoritativePatientAgeYears(state) ?? undefined : undefined;
  const base = {
    ...(recordText ? { recordText } : {}), ...(patient?.sex ? { patientSex: String(patient.sex) } : {}), ...(state ? { caseState: state, safetyGate: state.safetyGate } : {}), ...item.options,
  };
  const project = (surface, value, extra) => surface.projectDeliveredReasoning(structuredClone(value), structuredClone({ ...base, ...extra }));
  const segments = [];
  const add = async (name, run) => { const segment = { name, run, output: await run(m.surface) }; segments.push(segment); return segment.output; };
  let diagnose = item.m03;
  if (item.m03 && recordText) {
    const prepared = await add("辨证定稿", async () => unwrap(await m.api.prepareDiagnoseStructuredContent(wrap(item.m03), recordText, [], age)));
    if (item.raw) diagnose = prepared;
  }
  const signed = diagnose && await add("辨证交付", (surface) => project(surface, diagnose));
  const prior = item.m03 && m.parse.parseReasoningV2(wrap(item.raw ? signed : item.m03));
  let prescribe = item.prescribe;
  if (item.m04Proposal && prior) prescribe = await add("开方编译", () => m.compiler.compileM04Proposal(structuredClone(item.m04Proposal), prior, state));
  if (prescribe) {
    const settled = await add("开方定稿", () => {
      let content = m.summary.applyDeterministicHerbTargets(wrap(prescribe), prior);
      content = m.summary.applyDeterministicCandidateTherapyMatch(content, prior);
      for (const step of ["applyDeterministicHerbDecoctionRequirements", "applyDeterministicHerbFunctions", "applyDeterministicHerbPrescriptionRoles", "applyDeterministicFormulaAnalysis"]) content = m.summary[step](content);
      content = m.summary.applyDeterministicFollowUpNode(m.summary.applyDeterministicDecoctionMethod(content, recordText || "", age));
      content = m.modificationSafety.dropUnsupportedM04ModificationDirections(content, prior);
      content = m.modificationSafety.dropSafetyConflictingM04CandidateHerbs(content, recordText || "");
      content = m.modificationSafety.declassifyAndDropOpposingM04CandidateHerbs(content, prior);
      const parsed = m.parse.parseReasoningV2(content);
      return parsed ? m.provenance.enrichReasoning(parsed, "", undefined, prior || parsed).reasoning : unwrap(content);
    });
    await add("开方交付", (surface) => project(surface, item.m04Proposal ? settled : prescribe, item.raw && signed ? { signedDiagnose: signed } : {}));
  }
  return segments;
}

/** 主入口。返回 { cases, segments, rules, steps, outputs }，都是可直接 JSON 化的数据。 */
export async function fieldWriters({ cases, rules, field, stepsOnly = false, modules } = {}) {
  const m = modules ?? await loadModules();
  const registered = m.policy.registeredRewriteRules();
  const disabled = new Set(m.policy.V1_DISABLED_REWRITES.keys());
  const wanted = new Set(rules?.length ? rules : registered.map((rule) => rule.ruleId));
  const matches = (name) => !field || name.includes(field);
  const ruleHits = new Map(), stepHits = new Map(), outputs = {}, errors = [];
  let segmentCount = 0;
  const count = (map, id, meta, key, changes) => {
    const kept = changes.filter((change) => matches(change.path));
    if (kept.length === 0) return;
    if (!map.has(id)) map.set(id, { ...meta, cases: new Set(), fields: {}, sample: undefined });
    const row = map.get(id);
    row.cases.add(key);
    for (const change of kept) row.fields[change.path] = (row.fields[change.path] || 0) + 1;
    row.sample ??= { case: key, ...kept[0] };
  };
  const quiet = {}; for (const name of ["log", "info", "warn", "debug"]) { quiet[name] = console[name]; console[name] = () => {}; }
  const saved = { off: process.env.CDSS_V1_REWRITE_OFF, on: process.env.CDSS_V1_REWRITE_ON };
  const restore = () => { for (const [key, value] of [["CDSS_V1_REWRITE_OFF", saved.off], ["CDSS_V1_REWRITE_ON", saved.on]]) if (value === undefined) delete process.env[key]; else process.env[key] = value; };
  // 只重算真正被问到的规则：换掉策略模块的导出，记下每一段问过哪些编号。换不掉时（导出只读）退回全部规则。
  const original = m.policy.rewriteAllowed;
  let asked;
  let tappable = true;
  try { m.policy.rewriteAllowed = (id, env) => { asked?.add(id); return original(id, env); }; } catch { tappable = false; }
  try {
    for (const item of cases ?? loadRepositoryCases()) {
      let segments;
      try { segments = await segmentsFor(item, m); } catch (error) { errors.push({ case: item.key, error: String(error?.message || error).slice(0, 200) }); continue; }
      for (const segment of segments) {
        segmentCount += 1;
        const key = `${item.key}｜${segment.name}`;
        outputs[key] = segment.output ?? null;
        asked = new Set();
        await segment.run(m.surface);
        const used = tappable && asked.size > 0 ? [...asked] : registered.map((rule) => rule.ruleId);
        asked = undefined;
        if (!stepsOnly) for (const id of used.filter((rule) => wanted.has(rule))) {
          restore();
          const variable = disabled.has(id) ? "CDSS_V1_REWRITE_ON" : "CDSS_V1_REWRITE_OFF";
          process.env[variable] = [process.env[variable], id].filter(Boolean).join(",");
          let other;
          try { other = await segment.run(m.surface); } catch (error) { errors.push({ case: key, rule: id, error: String(error?.message || error).slice(0, 200) }); restore(); continue; }
          restore();
          // 开着的规则：从「关掉」到「现在」的差别就是它写的；关着的规则：从「现在」到「打开」。
          count(ruleHits, id, { ruleId: id, state: disabled.has(id) ? "关" : "开" }, key, disabled.has(id) ? fieldChanges(segment.output, other) : fieldChanges(other, segment.output));
        }
        if (m.traced && segment.name.endsWith("交付")) {
          let last;
          globalThis.__fieldWriters = (id, value, entering) => {
            const now = JSON.stringify(value);
            const statement = m.statements[id];
            const at = entering ? { id: `${statement.fn}:${statement.line}:前`, meta: { order: id - 0.5, fn: statement.fn, line: statement.line, rules: [], calls: ["（未归属：上一条语句到这里之间的声明语句）"] } }
              : { id: `${statement.fn}:${statement.line}`, meta: { order: id, ...statement } };
            // deliveredPrescribe 里会再跑一遍 deliveredDiagnose，先后以执行次序为准
            if (last !== undefined && now !== last) count(stepHits, at.id, { ...at.meta, stage: value.stage }, key, fieldChanges(JSON.parse(last), JSON.parse(now)));
            last = now;
          };
          try { await segment.run(m.traced); } finally { delete globalThis.__fieldWriters; }
        }
      }
    }
  } finally { restore(); Object.assign(console, quiet); if (tappable) m.policy.rewriteAllowed = original; }
  const plain = (row) => ({ ...row, cases: row.cases.size });
  return {
    cases: Object.keys(outputs).length ? new Set(Object.keys(outputs).map((key) => key.split("｜")[0])).size : 0, segments: segmentCount,
    rules: [...ruleHits.values()].map(plain).sort((a, b) => b.cases - a.cases),
    silentRules: stepsOnly ? [] : registered.map((rule) => rule.ruleId).filter((id) => wanted.has(id) && !ruleHits.has(id)),
    steps: [...stepHits.values()].map(plain).sort((a, b) => a.order - b.order), errors, outputs,
  };
}

/** 按栏翻过来：每一栏先后被谁改过、各几次。 */
export function writersByField(report) {
  const fields = new Map();
  const at = (name) => { if (!fields.has(name)) fields.set(name, { rules: [], steps: [] }); return fields.get(name); };
  for (const rule of report.rules) for (const [name, times] of Object.entries(rule.fields)) at(name).rules.push({ ruleId: rule.ruleId, state: rule.state, times });
  for (const step of report.steps) for (const [name, times] of Object.entries(step.fields)) at(name).steps.push({ line: step.line, fn: step.fn, rules: step.rules, calls: step.calls, times });
  return [...fields].sort(([a], [b]) => a.localeCompare(b));
}

export function renderMarkdown(report) {
  const cell = (text) => String(text).replace(/\|/gu, "\\|").replace(/\n/gu, " ");
  const lines = [`# 每一栏先后被谁改过`, "", `病例 ${report.cases} 份，重算 ${report.segments} 段；规则级按「关掉重算」计，语句级按执行先后计。次数＝改动的叶子数。`, "",
    "| 栏 | 规则（改了几处；「关」＝现在关着，打开会改几处） | 投影语句（先后；行号 规则或函数 ×次数） |", "|---|---|---|"];
  for (const [name, row] of writersByField(report)) lines.push(`| ${cell(name)} | ${row.rules.sort((a, b) => b.times - a.times).map((r) => `${r.ruleId}${r.state === "关" ? "（关）" : ""} ${r.times}`).join("；")} | ${row.steps.map((s) => `L${s.line} ${s.rules.join("/") || s.calls.join("/") || s.fn} ×${s.times}`).join(" → ")} |`);
  lines.push("", "## 每条规则", "", "| 规则 | 现在 | 有差别的段 | 主要改的栏 |", "|---|---|---|---|");
  for (const rule of report.rules) lines.push(`| ${rule.ruleId} | ${rule.state} | ${rule.cases} | ${cell(Object.entries(rule.fields).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, n]) => `${name} ${n}`).join("；"))} |`);
  if (report.silentRules.length) lines.push("", `关掉（或打开）后没有任何差别的规则 ${report.silentRules.length} 条：${report.silentRules.join("、")}。没有差别不等于没用：可能是这批病例没碰到，也可能被另一条盖住，逐条看代码再定。`);
  if (report.errors.length) lines.push("", "## 没跑成的", "", ...report.errors.map((e) => `- ${e.case}${e.rule ? `（${e.rule}）` : ""}：${e.error}`));
  return `${lines.join("\n")}\n`;
}

async function main() {
  const option = (name) => { const index = process.argv.indexOf(`--${name}`); return index < 0 ? undefined : process.argv[index + 1]; };
  const input = option("input"), only = option("cases");
  const cases = (input ? JSON.parse(readFileSync(input, "utf8")) : loadRepositoryCases()).filter((item) => !only || item.key.includes(only));
  const report = await fieldWriters({ cases, rules: option("rules")?.split(","), field: option("field"), stepsOnly: process.argv.includes("--steps-only") });
  const dump = option("dump"), out = option("out");
  if (dump) writeFileSync(dump, JSON.stringify(report.outputs, null, 1));
  const markdown = renderMarkdown(report);
  if (!out) return void process.stdout.write(markdown);
  mkdirSync(out, { recursive: true });
  writeFileSync(path.join(out, "field-writers.md"), markdown);
  writeFileSync(path.join(out, "field-writers.json"), JSON.stringify({ ...report, outputs: undefined }, null, 1));
  console.log(`病例 ${report.cases}，段 ${report.segments}，有差别的规则 ${report.rules.length}，语句 ${report.steps.length}，没跑成 ${report.errors.length} → ${out}`);
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
