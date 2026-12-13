// G6 与模型无关的输出核验。只记录序号、阶段、类别，不落病历、句子或病例标识。
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { surfaceAudit, surfaceCounts, addSurface } from "./g6-surface.mjs";
export { visible } from "./g6-disposition.mjs";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { fsCache: process.env.JITI_FS_CACHE || true, alias: {
  "@": resolve("src"), "server-only": resolve("node_modules/next/dist/compiled/server-only/empty.js"),
} });
const { matchesPopulationScope } = jiti("../../src/lib/clinical-vocabulary-population.ts");
const { clinicalClausePolarity,clinicalAssertionSubjectAt,clinicalEventTemporalScopeAt } = jiti("../../src/lib/clinical-polarity.ts");
export const {internalWording,populationAlerts,oppositeAssertion,compareAssertions,examine} =
  surfaceAudit({clinicalClausePolarity,clinicalAssertionSubjectAt,clinicalEventTemporalScopeAt,matchesPopulationScope});

// 对留存结果重投影，不能据此宣称重新生成或完整复现原请求的追问上下文。
export function projectionAudit(row) {
  const { normalizeCaseStateInput } = jiti("../../src/lib/diagnosis-types.ts");
  const { clinicalGroundingText } = jiti("../../src/lib/diagnosis-safety.ts");
  const { projectDeliveredReasoning } = jiti("../../src/lib/delivered-surface.ts");
  const caseState = normalizeCaseStateInput(structuredClone(row.input));
  const recordText = clinicalGroundingText(caseState);
  const dx = row.diagnose?.structured;
  const result = { stages: 0, before: 0, after: 0, changed: [], missing: [], lost: 0 };
  for (const stage of ["diagnose","prescribe"]) {
    const prior = row[stage]?.structured;
    if (!prior?.overview || prior.stage !== stage || prior.schemaVersion !== "tcm-cdss-reasoning-v2") {
      result.missing.push(stage);
      continue;
    }
    const options = { caseState, recordText, signedDiagnose:stage === "prescribe" ? dx : undefined };
    const once = projectDeliveredReasoning(structuredClone(prior), options);
    const twice = projectDeliveredReasoning(structuredClone(once), options);
    result.stages++;
    if (JSON.stringify(once) !== JSON.stringify(twice)) result.changed.push(stage);
    if (stage !== "prescribe") continue;
    const meds = prior.formula?.patentAndWestern || [];
    const next = once.formula?.patentAndWestern || [];
    result.before = meds.filter(m => internalWording(m.usageBoundary)).length;
    result.after = next.filter(m => internalWording(m.usageBoundary)).length;
    // 对有问题的行逐一匹配，删掉问题行不能证明修复。
    const unmatched = [...next];
    for (const med of meds.filter(m => internalWording(m.usageBoundary))) {
      const i = unmatched.findIndex(other => other.name === med.name && other.type === med.type &&
        other.singleDose === med.singleDose && other.frequency === med.frequency && other.route === med.route);
      if (i < 0) result.lost++;
      else unmatched.splice(i, 1);
    }
  }
  return result;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , root, ...args] = process.argv;
  const files = readdirSync(root).filter(name => name.endsWith(".r1.json")).sort();
  const report = { cases: files.length, redFlagReviews: 0, alerts: [], missing: [], coverage: "partial", surface:surfaceCounts() };
  if (args.includes("--projection")) {
    process.env.CDSS_PIPELINE = "v2";
    report.projection = { stages:0, before:0, after:0, lost:0, changed:[] };
  }
  for (const [i, file] of files.entries()) {
    const row = JSON.parse(readFileSync(join(root, file), "utf8"));
    if (row.key + ".r1.json" !== file) throw new Error("case key does not match file at index " + i);
    const result = examine(row);
    addSurface(report.surface,result);
    if (result.redFlagReview) report.redFlagReviews++;
    if (report.projection) {
      const audit = projectionAudit(row);
      for (const key of ["stages","before","after","lost"]) report.projection[key] += audit[key];
      for (const stage of audit.changed) report.projection.changed.push([i + 1, stage]);
      for (const stage of audit.missing) report.missing.push([i + 1, "projection." + stage]);
    }
    for (const entry of result.alerts) report.alerts.push([i + 1, ...entry]);
    for (const entry of result.missing) report.missing.push([i + 1, entry]);
  }
  if (args.includes("--json")) writeFileSync(args[args.indexOf("--json") + 1], JSON.stringify(report) + "\n", { mode: 0o600 });
  console.log(JSON.stringify({ cases: report.cases, alerts: report.alerts.length, missing: report.missing.length }));
  const p = report.projection;
  if (args.includes("--strict") && (!files.length || report.alerts.length || report.missing.length ||
      (p && (p.after || p.lost || p.changed.length || p.stages !== 2 * files.length)))) process.exitCode = 1;
}
