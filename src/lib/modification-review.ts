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
} as const;

// 每个筛选点用自己的前后行核算。并行两路从同一版起步，先取适用性核对的结果，
// 再以这些保留行为底稿合入补写，不能把两套累计计数相加。相同条目按出现次数消费。
export function recordModificationSelection(formula: Json, before: unknown, after: unknown, code: keyof typeof SELECTION_DROP_MESSAGES) {
  if (pipelineMode() !== "v2" || !Array.isArray(before) || !Array.isArray(after) || !before.length) return;
  const identity = (row: Json) => JSON.stringify([row.trigger, row.action, row.herbName, row.doseOrHandling, row.targetPathogenesis, row.reason]);
  if (![...before, ...after].every(row => row && typeof row === "object" && !Array.isArray(row))) return;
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
