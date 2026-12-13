// 旧结果压力测试。只验证投影的稳定性与开方侧复核，不把旧稿记作新生成或盲评。
// 输入为已按原运行参数恢复追问的数组，每项只需 input / diagnose / prescribe。
// 标准输出只有固定键名和计数，任何异常、缺页或负对照失效都不能算作通过。
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { auditModificationSources, compareModificationSources } from "./g1-modification-sources.mjs";
import { normalizeCaseStateInput } from "@/lib/reasoning-terminology.server";
import { clinicalGroundingText, withSafetyGate } from "@/lib/diagnosis-safety";
import { projectDeliveredReasoning } from "@/lib/delivered-surface";
import { m03SafetyContractIssue } from "@/lib/diagnosis-stage-contract";
import { isSafetyRejection } from "@/lib/diagnosis-rejection-tiers";

const wire = value => JSON.parse(JSON.stringify(value));
const buckets = ["overview", "pathogenesis", "formula", "differential", "nonPharma", "precautions"];
function changedFields(a, b) {
  const changed = new Set();
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (!isDeepStrictEqual(a[key], b[key])) changed.add(buckets.includes(key) ? key : "other");
  }
  return changed;
}
function replay(items) {
  if (!Array.isArray(items) || !items.length || process.env.CDSS_PIPELINE !== "v2") throw Error();
  const stats = {
    cases: items.length, invalid: 0, missingDiagnosis: 0, missingPrescription: 0,
    diagnose: 0, prescribe: 0, changedDiagnosis: 0, changedPrescription: 0,
    initiallyRejected: 0, initiallyAccepted: 0, rejectedAfter: 0,
    controlI14: 0, controlI15: 0,
    modificationSources: { raw:{}, projected:{}, compared:{} },
    changes: Object.fromEntries([...buckets, "other"].map(k => [k, 0])),
  };
  for (const item of items) {
    try {
      const normalized = normalizeCaseStateInput(item.input);
      if (!normalized || item.input?.conversation == null || !Array.isArray(item.input.conversation)) throw Error();
      const caseState = withSafetyGate(normalized);
      const recordText = clinicalGroundingText(caseState);
      if (!recordText?.trim()) throw Error();
      const rejected = value => !!m03SafetyContractIssue(structuredClone(value), recordText, isSafetyRejection);
      const diagnose = item.diagnose?.structured;
      if (diagnose?.stage !== "diagnose" || item.diagnose.status !== 200) {
        stats.missingDiagnosis++;
        continue;
      }
      for (const stage of ["diagnose", "prescribe"]) {
        const raw = item[stage]?.structured;
        if (raw?.stage !== stage || item[stage].status !== 200) {
          stats.missingPrescription++;
          continue;
        }
        const options = { caseState, safetyGate: caseState.safetyGate, recordText,
          patientSex: String(caseState.patient?.sex || ""),
          ...(stage === "prescribe" && { signedDiagnose: diagnose }) };
        const project = value => projectDeliveredReasoning(structuredClone(value), structuredClone(options));
        const once = project(raw);
        const twice = project(once);
        if (once?.stage !== stage || twice?.stage !== stage) throw Error();
        const first = wire(once), second = wire(twice);
        // I14、I15 沿用原分母；原稿和投影后指针的质量由 G1 单列。
        if (stage === "prescribe") {
          const outcomes = {raw:auditModificationSources(raw), projected:auditModificationSources(first),
            compared:compareModificationSources(raw,first)};
          for (const [name,counts] of Object.entries(outcomes)) {
            const bucket = stats.modificationSources[name];
            for (const [key,count] of Object.entries(counts)) {
              bucket[key] = (bucket[key] || 0) + count;
            }
          }
        }
        const fields = changedFields(first, second);
        if (fields.size > 0) stats[stage === "diagnose" ? "changedDiagnosis" : "changedPrescription"]++;
        for (const field of fields) stats.changes[field]++;
        if (changedFields(first, { ...first, overview: { synthetic: true } }).has("overview")) stats.controlI14++;
        if (stage === "diagnose") {
          if (rejected(raw)) stats.initiallyRejected++;
          else {
            stats.initiallyAccepted++;
            if (rejected(first)) stats.rejectedAfter++;
            const broken = structuredClone(first);
            if (broken.pathogenesis) broken.pathogenesis.chain = [];
            if (rejected(broken)) stats.controlI15++;
          }
        }
        stats[stage]++;
      }
    } catch { stats.invalid++; }
  }
  stats.complete = !stats.invalid && stats.diagnose === items.length && stats.prescribe === items.length &&
    stats.controlI14 === 2 * items.length && stats.initiallyAccepted > 0 && stats.controlI15 === stats.initiallyAccepted;
  stats.passed = stats.complete && !stats.changedDiagnosis && !stats.changedPrescription && !stats.rejectedAfter;
  return stats;
}
try {
  const report = replay(JSON.parse(readFileSync(0, "utf8")));
  process.stdout.write(JSON.stringify(report));
  if (!report.passed) process.exitCode = 1;
} catch {
  process.stderr.write("Incomplete flow replay\n");
  process.exitCode = 2;
}
