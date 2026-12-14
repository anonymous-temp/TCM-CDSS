import { pipelineMode } from "./pipeline-mode";

type Json = Record<string, unknown>;

const SELECTION_DROP_MESSAGES = {
  fit_selection: "复核加减条件与本次病情的对应关系后未保留",
  author_selection: "补写随证加减时未沿用原条目",
  topup_selection: "补充加减条件时原条目未通过复核",
  finding_selection: "加减条件未通过本次病历表现核对",
  population_selection: "加味与本例人群或状态冲突",
  pair_selection: "加味与处方或其他加味存在配伍冲突",
  adjustment_selection: "调整后的剂量未通过范围核对",
  safety_selection: "本条加减未通过处方安全与适用性核对",
  absent_herb_selection: "原方已无该药，未保留减药或调量建议",
  caution_selection: "本次病情符合该药的使用注意，未保留加味建议",
  evidence_selection: "核对依据后本条加减信息不完整",
  closed_selection: "按最终药味和本次病情重新核对后未沿用原条目",
  unverified_selection: "本条加减尚未完成最终核对",
  changed_formula_selection: "方药已变更，此前核对的加减建议不再适用",
} as const;

// 每个筛选点用自己的前后行核算。并行两路从同一版起步，先取适用性核对的结果，
// 再以这些保留行为底稿合入补写，不能把两套累计计数相加。相同条目按出现次数消费。
export function recordModificationSelection(formula: Json, before: unknown, after: unknown, code: keyof typeof SELECTION_DROP_MESSAGES) {
  if (pipelineMode() !== "v2" || !Array.isArray(before) || !Array.isArray(after) || !before.length) return;
  // 证据清理会剔除非对象行。按原值匹配这些行，不能让一条坏行导致整批删除都不记账。
  const identity = (row: unknown) => {
    if (typeof row === "string") return "invalid:" + row;
    if (!row || typeof row !== "object" || Array.isArray(row)) return row;
    const item = row as Json;
    const fields = [item.trigger, item.action, item.herbName, item.doseOrHandling, item.targetPathogenesis, item.reason];
    return fields.every(v => v == null || typeof v === "string") ? JSON.stringify(fields) : row;
  };
  const remaining = after.map(identity);
  let count = 0;
  for (const row of before) {
    const index = remaining.indexOf(identity(row));
    if (index < 0) count++;
    else remaining.splice(index, 1);
  }
  if (!count) return;
  const review = formula.modificationReview as Json | undefined;
  const previous = review?.droppedReasons ?? [];
  if (!Array.isArray(previous) || previous.some(row => !row || !Number.isSafeInteger(row.count) || row.count < 1)) return;
  const reasons: Json[] = previous.map(row => ({ ...row }));
  const existing = reasons.find(row => row.code === code);
  if (existing) existing.count = Number(existing.count) + count;
  else reasons.push({ code, count, message: SELECTION_DROP_MESSAGES[code] });
  const next = derivedModificationReview(after.length, reasons);
  // 不截掉原有原因，也不能为了塞入计数而影响安全删除。超过接口上限时留给审计报缺证。
  if (reasons.length > 12 || after.length + reasons.reduce((n, row) => n + Number(row.count), 0) > 30 ||
      (next.droppedReason?.length ?? 0) > 1200) {
    console.warn("[tcm-cdss:telemetry] modification_review_overflow", { code, count });
    return;
  }
  formula.modificationReview = next;
}

/** 删行出口统一写回。交付的条目始终由调用方原有判据决定，台账不可阻止安全剔除。 */
export function setReviewedModifications<F extends Json>(
  formula: F, retained: F["modifications"] & readonly unknown[], code: keyof typeof SELECTION_DROP_MESSAGES,
): void {
  const target: Json = formula;
  const previous = target.modifications;
  target.modifications = retained;
  recordModificationSelection(target, previous, retained, code);
}

/** 修订和交付投影均按最终保留行及逐项删除原因重新计数。 */
export function derivedModificationReview(rowCount: number, reasons: Json[]) {
  const retainedCount = Math.min(30, rowCount);
  const droppedCount = Math.min(30, reasons.reduce((sum, item) => sum + Number(item.count), 0));
  return {
    retainedCount,
    droppedCount,
    submittedCount: Math.min(30, retainedCount + droppedCount),
    droppedReasons: reasons,
    droppedReason: reasons.length > 0
      ? reasons.map((item) => `${String(item.message || "")}${Number(item.count) > 1 ? `（${Number(item.count)}条）` : ""}`).join("；")
      : null,
  };
}
