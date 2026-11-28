/**
 * 医生页面药味表的剂量栏：药味身份尚未核定的那一味显示「待核定」（第二十一轮起的既有口径）。
 * 结构化结果里的 dose 不变；接口正文（Markdown）与结构化结果同样照印剂量——同一份响应的两个出口不能一个有量一个没有。
 * 没有数值上限可比的药味（unverified_dose）照常显示模型给的量，审核状态在逐味核对栏里说明。
 */
export function reportedHerbDose(herb: { dose?: unknown; verificationTier?: unknown }): string {
  if (herb.verificationTier === "identity_pending") return "待核定";
  return typeof herb.dose === "string" ? herb.dose : "";
}

/** 教材条目与患者事实同一条显示，兼容旧归档留下的固定结尾。 */
export function deliveredPatientHerbCaution(reason: string): string {
  const oldHandoff = /，(?:且该味不是所选方原有药味，)?请医生核对是否保留。?$/u;
  if (!oldHandoff.test(reason) || !reason.startsWith("《中药学》") || !reason.includes("【使用注意】")) return reason;
  // 旧签名处方只能改陈述。教材已明确忌用时，直说与本方的冲突。
  const factStart = reason.indexOf("本例记有");
  const caution = factStart >= 0 ? reason.slice(0, factStart) : reason;
  return reason.replace(oldHandoff, /(?:忌|不宜)[服用]/u.test(caution)
    ? "，用药中病即止，该情况加重即停服并复诊。" : "，服药后该情况加重即停服。");
}

export function patientHerbReviewNotes(herb: { name?: unknown; verificationReasons?: unknown }, history = ""): string[] {
  // 病历原句不再拼进慎用说明（第六十四轮），参数保留给页面与旧调用方。
  void history;
  if (typeof herb.name !== "string" || !Array.isArray(herb.verificationReasons)) return [];
  return [...new Set(herb.verificationReasons.flatMap((reason) => {
    if (typeof reason !== "string" || !reason.startsWith("《中药学》") || !reason.includes("【使用注意】") || !/本例(?:记有|见)/u.test(reason)) return [];
    return [deliveredPatientHerbCaution(reason)];
  }))];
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
