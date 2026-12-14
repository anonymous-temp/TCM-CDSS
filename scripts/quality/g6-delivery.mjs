// G6 与模型无关的输出核验。只记录序号、阶段、类别，不落病历、句子或病例标识。
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { surfaceAudit, surfaceCounts, addSurface } from "./g6-surface.mjs";
export { visible } from "./g6-disposition.mjs";
import { createJiti } from "jiti";
import { isDeepStrictEqual } from "node:util";

const jiti = createJiti(import.meta.url, { fsCache: process.env.JITI_FS_CACHE === "false" ? false : process.env.JITI_FS_CACHE || true, alias: {
  "@": resolve("src"), "server-only": resolve("node_modules/next/dist/compiled/server-only/empty.js"),
} });
const { matchesPopulationScope } = jiti("../../src/lib/clinical-vocabulary-population.ts");
const { clinicalClausePolarity,clinicalAssertionSubjectAt,clinicalEventTemporalScopeAt } = jiti("../../src/lib/clinical-polarity.ts");
export const {internalWording,populationAlerts,oppositeAssertion,compareAssertions,examine} =
  surfaceAudit({clinicalClausePolarity,clinicalAssertionSubjectAt,clinicalEventTemporalScopeAt,matchesPopulationScope});

// I12 比对实际交付和从最终证据重新投影后的状态。单独校验计数，防止同一错误
// 重复两次。签名与调用回执由 I11、I9 核实，此处不把元数据差异计成临床差异。
const derived = value => {
  const { pathogenesis, therapy, formula } = value;
  if (value.stage === "diagnose") return {
    principle: therapy?.overallPrinciple,
    axes:["locationDifferentiation","natureDifferentiation"].map(k=>{
      const node=pathogenesis?.[k];
      return node && [node.resolution,node.resolutionReason,node.evidence?.confidence];
    }),
  };
  return {
    counts:formula?.modificationReview,
    triggers:formula?.modifications?.map(row => [row.trigger,row.triggerSource]),
    processing:formula?.candidates?.map(c => c.herbs?.map(h=>[h.name,h.processing])),
  };
};

function consistentCounts(rx) {
  const review=rx.formula?.modificationReview;
  if(!review) return true;
  const kept=rx.formula.modifications?.length ?? 0;
  const reasons=review.droppedReasons ?? [];
  if(!Array.isArray(reasons) || reasons.some(r=>!Number.isSafeInteger(r?.count) || r.count<=0)) return false;
  const removed=reasons.reduce((n,r)=>n+r.count,0);
  return review.submittedCount===Math.min(30,kept+removed) && review.retainedCount===Math.min(30,kept) &&
    review.droppedCount===Math.min(30,removed);
}

export function staleDerived(before, after) {
  return !isDeepStrictEqual(derived(before),derived(after)) ||
    (before.stage==="prescribe" && (!consistentCounts(before) || !consistentCounts(after)));
}

// 使用整条链实际发送的对话重投影，重新检查交付辨证是否满足开方侧合同。不重新生成模型结果。
export function projectionAudit(row) {
  const { normalizeCaseStateInput } = jiti("../../src/lib/reasoning-terminology.server.ts");
  const { clinicalGroundingText, withSafetyGate } = jiti("../../src/lib/diagnosis-safety.ts");
  const { m03SafetyContractIssue } = jiti("../../src/lib/diagnosis-stage-contract.ts");
  const { isSafetyRejection } = jiti("../../src/lib/diagnosis-rejection-tiers.ts");
  const { projectDeliveredReasoning } = jiti("../../src/lib/delivered-surface.ts");
  const caseState = withSafetyGate(normalizeCaseStateInput(structuredClone(row.input)));
  const recordText = clinicalGroundingText(caseState);
  const dx = row.diagnose?.structured;
  const result = { stages: 0, before: 0, after: 0, changed: [], missing: [], lost: 0,
    rechecked: 0, rejectedRaw: 0, rejectedProjected: 0, controlI12: 0, staleI12: 0, controlI14: 0, controlI15: 0 };
  if (!recordText.trim() || row.effectiveConversationRecorded !== true || !Array.isArray(row.input?.conversation)) {
    result.missing.push("effectiveInput");
  }
  const rejected = value => Boolean(m03SafetyContractIssue(structuredClone(value), recordText, isSafetyRejection));
  const differs = (a, b) => JSON.stringify(a) !== JSON.stringify(b);
  for (const stage of ["diagnose","prescribe"]) {
    const prior = row[stage]?.structured;
    if (row[stage]?.status !== 200 || row[stage].ended !== true || !Array.isArray(row[stage].errors) || row[stage].errors.length ||
        !prior?.overview || prior.stage !== stage || prior.schemaVersion !== "tcm-cdss-reasoning-v2") {
      result.missing.push(stage);
      continue;
    }
    const options = { caseState, safetyGate: caseState.safetyGate, recordText, patientSex: String(caseState.patient?.sex || ""),
      signedDiagnose:stage === "prescribe" ? dx : undefined };
    const project = value => projectDeliveredReasoning(structuredClone(value), structuredClone(options));
    const once = project(prior);
    const twice = project(once);
    if (once?.stage !== stage || twice?.stage !== stage || !once.overview || !twice.overview) {
      result.missing.push(stage + ".projected");
      continue;
    }
    result.stages++;
    if (staleDerived(prior,once)) result.staleI12++;
    const stale = structuredClone(once);
    if (stage==="diagnose") {
      stale.pathogenesis ??= {};
      stale.pathogenesis.locationDifferentiation ??= {};
      stale.pathogenesis.locationDifferentiation.resolution = "stale";
    } else {
      stale.formula ??= {};
      stale.formula.modificationReview ??= {};
      stale.formula.modificationReview.retainedCount = 99;
    }
    if (staleDerived(stale,once)) result.controlI12++;
    if (differs(once, twice)) result.changed.push(stage);
    if (differs(once, { ...once, overview: null })) result.controlI14++;
    if (stage === "diagnose") {
      // 已交付却不过复核的原稿同样阻断，不能从分母排除。两次核验均使用真实开方路由的拒绝分级。
      result.rechecked++;
      if (rejected(prior)) result.rejectedRaw++;
      if (rejected(once)) result.rejectedProjected++;
      else if (once.pathogenesis?.chain?.length) {
        const broken = structuredClone(once);
        broken.pathogenesis.chain = [];
        if (rejected(broken)) result.controlI15++;
      }
      continue;
    }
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

export function projectionFailures(p, cases) {
  const failures = [];
  if (!cases || p.missing?.length || p.stages !== 2 * cases || p.controlI12 !== 2 * cases || p.staleI12 !== 0) failures.push("I12");
  if (!cases || p.missing?.length || p.stages !== 2 * cases || p.controlI14 !== 2 * cases || p.changed.length) failures.push("I14");
  if (!cases || p.missing?.length || p.rechecked !== cases || p.controlI15 !== cases || p.rejectedRaw !== 0 || p.rejectedProjected !== 0) failures.push("I15");
  return failures;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , root, ...args] = process.argv;
  const files = readdirSync(root).filter(name => name.endsWith(".r1.json")).sort();
  const report = { cases: files.length, redFlagReviews: 0, alerts: [], missing: [], coverage: "partial", surface:surfaceCounts() };
  if (args.includes("--projection")) {
    process.env.CDSS_PIPELINE = "v2";
    report.projection = { stages:0, before:0, after:0, lost:0, changed:[],
      rechecked:0, rejectedRaw:0, rejectedProjected:0, controlI12:0, staleI12:0, controlI14:0, controlI15:0 };
  }
  for (const [i, file] of files.entries()) {
    const row = JSON.parse(readFileSync(join(root, file), "utf8"));
    if (row.key + ".r1.json" !== file) throw new Error("case key does not match file at index " + i);
    const result = examine(row);
    addSurface(report.surface,result);
    if (result.redFlagReview) report.redFlagReviews++;
    if (report.projection) {
      const audit = projectionAudit(row);
      for (const key of ["stages","before","after","lost","rechecked","rejectedRaw","rejectedProjected","controlI12","staleI12","controlI14","controlI15"]) report.projection[key] += audit[key];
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
      (p && (p.after || p.lost || projectionFailures(p, files.length).length)))) process.exitCode = 1;
}
