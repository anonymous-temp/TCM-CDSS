/**
 * 医生页面药味表的剂量栏：药味身份尚未核定的那一味显示「待核定」（第二十一轮起的既有口径）。
 * 结构化结果里的 dose 不变；接口正文（Markdown）与结构化结果同样照印剂量——同一份响应的两个出口不能一个有量一个没有。
 * 没有数值上限可比的药味（unverified_dose）照常显示模型给的量，审核状态在逐味核对栏里说明。
 */
export function reportedHerbDose(herb: { dose?: unknown; verificationTier?: unknown }): string {
  if (herb.verificationTier === "identity_pending") return "待核定";
  return typeof herb.dose === "string" ? herb.dose : "";
}

export function patientHerbReviewNotes(herb: { name?: unknown; verificationReasons?: unknown }, history = ""): string[] {
  if (typeof herb.name !== "string" || !Array.isArray(herb.verificationReasons)) return [];
  const notes = new Set<string>();
  for (const reason of herb.verificationReasons) {
    if (typeof reason !== "string" || !reason.includes("本例记有") || !reason.includes("请医生核对是否保留")) continue;
    const quote = reason.match(/本例记有「([^」]+)」/u)?.[1];
    const source = quote && history.split(/[。！？\n]/u).find(sentence => sentence.includes(quote));
    // Keep the patient's complete sentence when the audit quoted only part of a qualified finding.
    const evidence = source && source.trim() !== quote ? ` 病历原句：“${source.trim()}”。` : "";
    notes.add(`${herb.name}：${reason}${evidence}`);
  }
  return [...notes];
}

export function medicineSectionTitle(medicines: readonly { type?: unknown }[]): string {
  const types = new Set(medicines.map(medicine => medicine.type));
  if (!types.size || (types.size === 1 && types.has("中成药"))) return "中成药推荐";
  if (types.size === 1 && types.has("西药")) return "西药候选";
  return "药品候选";
}

/** Strip only a generated invitation to add an unlisted ingredient. Preserve separately ordered guides. */
export function withoutOptionalGuideInstruction(method: string): string {
  const cleaned = method.replace(/(?:^|[；;])原方以[^，,。；;]+为引，(?:煎时可酌加|本次调剂以核定药单为准)(?=$|[。；;])/gu, "");
  return method === cleaned ? method : cleaned.replace(/^[。；;\s]+/u, "");
}
