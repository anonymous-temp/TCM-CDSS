type Json = Record<string, unknown>;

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
