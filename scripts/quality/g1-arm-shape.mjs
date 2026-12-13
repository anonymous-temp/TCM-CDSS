#!/usr/bin/env node
// G1 接口契约·两臂全阶段核对：同一批病例在 A、B 两种代码/口径下跑出的真实输出（regress-customer-shape.mjs 的
// <outDir>/<key>.r<run>.json），逐阶段按接口文档核对出参，并比较两臂的形状。
//
// 查什么：
//   · 每臂、每阶段（追问 m02Plan、M03 结构化结论、M04 结构化结论）按文档字段表做 B/C 检查（见 g1-interface-contract.mjs）；
//   · B 臂相对 A 臂：新增的文档不一致（A 臂没有的）= 退步；
//   · 两臂共有病例上合成形状：A 有、B 全无的路径（父数组为空的不算）= 删字段；同一路径类型新增 = 改类型；B 新增路径只记录；
//   · 各阶段状态码与流是否收尾（[END]）两臂逐例比；
//   · 文档写了取值集合的字段，两臂实际出现的取值列出（只列封闭取值，不列临床正文）。
// 不写回、不改任何文件；输出只含路径、类型、计数、病例键与封闭取值。
//
// 用法：node scripts/quality/g1-arm-shape.mjs <armA_dir> [armB_dir] [--json out.json] [--examples 3] [--doc 文档路径]
// 退出码：只给一臂时恒 0（报告）；给两臂时 B 有退步为 1。
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parseDocContract, DEFAULT_DOC } from "./g1-doc-contract.mjs";
import { auditModificationSources } from "./g1-modification-sources.mjs";
import { shapeOf, mergeShapes, diffShapes, valuesAt, enumAccepts, checkFieldsAgainstDoc } from "./g1-shape.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

export const STAGE_SECTIONS = {
  question: { section: "4.3", completeTop: false },
  diagnose: { section: "4.4", completeTop: true },
  prescribe: { section: "4.5", completeTop: true },
};

/** 读一臂：只取接口形状需要的部分，不保留病历正文与可见文本。 */
export function loadArm(dir) {
  const entries = [];
  for (const name of readdirSync(dir).sort()) {
    if (!/\.r\d+\.json$/.test(name)) continue;
    let raw;
    try { raw = JSON.parse(readFileSync(join(dir, name), "utf8")); }
    catch { throw new Error("无法解析阶段输出文件"); }
    if (!raw || typeof raw.key !== "string" || !raw.key.trim() || !Number.isSafeInteger(raw.run) ||
        raw.run < 1 || name !== `${raw.key}.r${raw.run}.json`) throw new Error("病例键、次数与文件名不一致");
    const stageStatus = {};
    for (const stage of ["question", "redFlags", "diagnose", "prescribe", "assess"]) {
      const value = raw[stage];
      if (value && typeof value === "object") stageStatus[stage] = { status: value.status ?? null, ended: value.ended ?? null };
    }
    const question = raw.question && raw.question.status === 200 && raw.question.decision
      ? { m02Plan: { decision: raw.question.decision, questions: raw.question.questions || [] } } : null;
    entries.push({
      key: `${raw.key}#${raw.run}`,
      stageStatus,
      question,
      diagnose: raw.diagnose?.status === 200 && raw.diagnose.structured && typeof raw.diagnose.structured === "object" ? raw.diagnose.structured : null,
      prescribe: raw.prescribe?.status === 200 && raw.prescribe.structured && typeof raw.prescribe.structured === "object" ? raw.prescribe.structured : null,
    });
  }
  return entries;
}

function docFields(contract, section, stage) {
  const route = contract.routes.find((r) => r.section === section);
  const fields = route ? route.fields : [];
  // 两臂留存的追问只有 decision 与 questions（驱动脚本不留 schemaVersion / rationale / completeness）。
  return stage === "question" ? fields.filter((field) => /^m02Plan\.(decision|questions)/.test(field.path)) : fields;
}

/** 一臂逐例核对：findings → 涉及的病例键。 */
export function checkArm(entries, contract) {
  const byFinding = new Map();
  const coverage = {};
  for (const [stage, { section, completeTop }] of Object.entries(STAGE_SECTIONS)) {
    const fields = docFields(contract, section, stage);
    const triggerPath = "formula.modifications[].triggerSource";
    // 该字段仅对记录中的事实必有。逐行检查代替“所有行里能找到任意一处”。
    const checkSources = stage === "prescribe";
    if (checkSources && !fields.some(field => field.path === triggerPath)) {
      throw new Error(`§${section} 文档缺少 ${triggerPath}`);
    }
    const shapeFields = checkSources ? fields.map(f => f.path === triggerPath ? {...f, optional:true} : f) : fields;
    const totals = {};
    let cases = 0;
    for (const entry of entries) {
      const value = entry[stage];
      if (!value) continue;
      cases += 1;
      const { findings } = checkFieldsAgainstDoc(section, shapeFields, [value], { completeTop });
      if (checkSources) {
        const counts = auditModificationSources(value);
        for (const [kind, n] of Object.entries(counts)) {
          totals[kind] = (totals[kind] || 0) + n;
          if (kind === "rows" || kind === "supported") continue;
          // 同一病例增加第二处同类问题也应触发配对检查，行顺序变化不算新增。
          for (let i=1;i<=n;i++) findings.push(`B-source §${section} ${triggerPath}：${kind} #${i}`);
        }
      }
      for (const finding of findings) {
        if (!byFinding.has(finding)) byFinding.set(finding, []);
        byFinding.get(finding).push(entry.key);
      }
    }
    coverage[stage] = { section: `§${section}`, cases, documentedFields: fields.length,
      ...(checkSources ? {modificationSources:totals} : {}) };
  }
  return { byFinding, coverage };
}

export function stageShapes(entries, keys) {
  const out = {};
  for (const stage of Object.keys(STAGE_SECTIONS)) {
    const values = entries.filter((entry) => (!keys || keys.has(entry.key)) && entry[stage]).map((entry) => entry[stage]);
    out[stage] = mergeShapes(values.map(shapeOf));
  }
  return out;
}

/** 文档枚举字段在一臂里实际出现的取值（只对封闭取值字段）。 */
export function observedEnums(entries, contract) {
  const out = {};
  for (const [stage, { section }] of Object.entries(STAGE_SECTIONS)) {
    for (const field of docFields(contract, section, stage).filter((f) => f.enum)) {
      const counts = {};
      for (const entry of entries) {
        if (!entry[stage]) continue;
        for (const value of valuesAt(entry[stage], field.path)) {
          if (typeof value !== "string") continue;
          const label = enumAccepts(field.enum, value) ? value : `<文档外>${value.slice(0, 24)}`;
          counts[label] = (counts[label] || 0) + 1;
        }
      }
      if (Object.keys(counts).length > 0) out[`${stage}:${field.path}`] = counts;
    }
  }
  return out;
}

/** 两臂比较。 */
export function compareArms(entriesA, entriesB, contract) {
  const keysA = new Set(entriesA.map((e) => e.key));
  if (keysA.size !== entriesA.length || new Set(entriesB.map((e) => e.key)).size !== entriesB.length) {
    throw new Error("重复的病例键和运行次数");
  }
  const common = new Set(entriesB.map((e) => e.key).filter((key) => keysA.has(key)));
  const a = checkArm(entriesA.filter((e) => common.has(e.key)), contract);
  const b = checkArm(entriesB.filter((e) => common.has(e.key)), contract);
  // 同一字段从甲病例恢复却在乙病例损坏，汇总计数可能不变。按病例和运行次数取差集。
  function difference(current, previous) {
    const changes = [];
    for (const [finding, keys] of current.byFinding) {
      const prior = new Set(previous.byFinding.get(finding));
      const examples = [...new Set(keys)].filter(key => !prior.has(key));
      if (examples.length) changes.push({ finding, cases: examples.length, examples });
    }
    return changes;
  }
  const regressions = difference(b, a);
  const resolved = difference(a, b);
  const shapesA = stageShapes(entriesA, common);
  const shapesB = stageShapes(entriesB, common);
  const shape = {};
  for (const stage of Object.keys(STAGE_SECTIONS)) shape[stage] = diffShapes(shapesA[stage], shapesB[stage]);
  const statusChanges = [];
  const byKeyA = new Map(entriesA.map((e) => [e.key, e]));
  for (const entry of entriesB) {
    if (!common.has(entry.key)) continue;
    const before = byKeyA.get(entry.key);
    for (const [stage, prior] of Object.entries(before.stageStatus)) {
      const now = entry.stageStatus[stage];
      if (!now) {
        statusChanges.push(`${entry.key} ${stage} 整个阶段缺失`);
        continue;
      }
      if (prior.status !== now.status) statusChanges.push(`${entry.key} ${stage} 状态码 ${prior.status} → ${now.status}`);
      else if (prior.ended === true && now.ended !== true) statusChanges.push(`${entry.key} ${stage} 流未收尾`);
      if (before[stage] && !entry[stage]) statusChanges.push(`${entry.key} ${stage} 结构化结果缺失`);
    }
  }
  return { commonCases: common.size, onlyA: entriesA.length - common.size, onlyB: entriesB.length - [...entriesB].filter((e) => common.has(e.key)).length,
    coverage: { a: a.coverage, b: b.coverage }, regressions, resolved, shape, statusChanges };
}

function failuresOf(comparison) {
  const failures = [];
  if (!comparison.commonCases || comparison.onlyA || comparison.onlyB) failures.push("两臂病例或运行次数未完全配对");
  for (const item of comparison.regressions) failures.push(`B 臂新增文档不一致（${item.cases} 例）：${item.finding}`);
  for (const [stage, diff] of Object.entries(comparison.shape)) {
    for (const path of diff.removed) failures.push(`${stage} 删了路径 ${path}`);
    for (const change of diff.changed) failures.push(`${stage} 类型变了 ${change.path}：${change.baseline} → ${change.current}`);
  }
  for (const change of comparison.statusChanges) failures.push(change);
  return failures;
}

async function main() {
  const args = process.argv.slice(2);
  const valueOf = (flag) => { const at = args.indexOf(flag); return at >= 0 ? args[at + 1] : undefined; };
  const flagged = new Set(["--json", "--examples", "--doc"].flatMap((flag) => { const at = args.indexOf(flag); return at >= 0 ? [at, at + 1] : []; }));
  const dirs = args.filter((arg, i) => !flagged.has(i) && !arg.startsWith("--"));
  if (dirs.length === 0) { console.error("usage: node scripts/quality/g1-arm-shape.mjs <armA_dir> [armB_dir] [--json out.json] [--examples 3]"); process.exit(2); }
  const examples = Number(valueOf("--examples") || 3);
  const contract = parseDocContract(readFileSync(resolve(ROOT, valueOf("--doc") || DEFAULT_DOC), "utf8"));
  const entriesA = loadArm(dirs[0]);
  const trim = (items) => items.map((item) => ({ ...item, examples: item.examples.slice(0, examples) }));
  if (dirs.length === 1) {
    const result = checkArm(entriesA, contract);
    const report = { tool: "g1-arm-shape", mode: "single", docVersion: contract.version, cases: entriesA.length, coverage: result.coverage,
      findings: trim([...result.byFinding].map(([finding, keys]) => ({ finding, cases: keys.length, examples: keys }))), enums: observedEnums(entriesA, contract) };
    if (valueOf("--json")) writeFileSync(valueOf("--json"), JSON.stringify(report, null, 1), { mode: 0o600 });
    console.log(JSON.stringify({ tool: report.tool, mode: report.mode, cases: report.cases, coverage: report.coverage, findings: report.findings.map((f) => `${f.cases}× ${f.finding}`) }, null, 1));
    return;
  }
  const entriesB = loadArm(dirs[1]);
  const comparison = compareArms(entriesA, entriesB, contract);
  const failures = failuresOf(comparison);
  const report = { tool: "g1-arm-shape", mode: "pair", docVersion: contract.version, ...comparison,
    regressions: trim(comparison.regressions), resolved: trim(comparison.resolved),
    enums: { a: observedEnums(entriesA, contract), b: observedEnums(entriesB, contract) }, failures };
  if (valueOf("--json")) writeFileSync(valueOf("--json"), JSON.stringify(report, null, 1), { mode: 0o600 });
  const summary = { tool: "g1-arm-shape", mode: "pair", commonCases: comparison.commonCases, regressions: comparison.regressions.length,
    resolved: comparison.resolved.length, added: Object.fromEntries(Object.entries(comparison.shape).map(([s, d]) => [s, d.added.length])), failures: failures.length };
  if (failures.length > 0) {
    console.error("G1 两臂接口形状 FAILED:");
    for (const failure of failures.slice(0, 80)) console.error(` - ${failure}`);
    console.log(JSON.stringify(summary));
    process.exit(1);
  }
  console.log(JSON.stringify(summary));
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
