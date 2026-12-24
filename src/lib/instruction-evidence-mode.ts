/**
 * 证据段里的「EviMed 说明书检索」一节（拿病例叙述去搜说明书）的开关：缺省照旧查，`CDSS_EVIDENCE_INSTRUCTION_SECTION=off` 关掉。
 * 第一一五轮量过关掉的效果（业主 2026-12-23 想让说明书尽量走本机库）：正式机回放 106 份真实病历，这一节每份发 3 次请求、82% 查不到，
 * 进了辨证提示词的 12 份、开方 10 份，交付的成药西药行没有一行引它；但关掉后有差别的 25 份盲评是带这一节的 13 份更好、不带的 7 份、平 5 份
 *（两位评审几乎一致）。样本小、算不上定论，按「不能变差」先留着，开关备好，等更大的样本再定。
 * 用药规划按药名查说明书（先查本机库，查不到才来 EviMed）不受这个开关影响。
 */
export function instructionEvidenceSectionEnabled(): boolean {
  const value = (process.env.CDSS_EVIDENCE_INSTRUCTION_SECTION || "").trim().toLowerCase();
  return value !== "off" && value !== "false";
}

/**
 * 说明书一节怎么查（第一一五轮，业主 2026-12-23：「查说明书，哪有拿着全部病历去查的」），由 `CDSS_EVIDENCE_INSTRUCTION_QUERY` 选：
 *  · narrative：把病例叙述截到 200 字去搜，即上面那一节；
 *  · drug：先定患者在用的药名，再按药名查（in-use-medicine-labels.server.ts，节名「在用药物说明书要点」），上面那一节不再查，留底里的也去掉；
 *  · check：证据段里两节都不出，也不发说明书检索；在用药的说明书只查本机库，只喂核对规则（第一一六轮，见 instructionLabelChecksEnabled）。
 * 没设或拼错时用下面这个常量；要翻缺省只改这一处。
 */
export type InstructionEvidenceQueryMode = "narrative" | "drug" | "check";
// 第一一六轮起缺省 check（正式机同日配对回放＋盲评：真实病历 24 份首选 8:9 平 7、甲方评测链 50 份 20:20 平 10，说明书外部请求归零）；回退设 narrative。
export const DEFAULT_INSTRUCTION_EVIDENCE_QUERY: InstructionEvidenceQueryMode = "check";
export function instructionEvidenceQueryMode(): InstructionEvidenceQueryMode {
  const value = (process.env.CDSS_EVIDENCE_INSTRUCTION_QUERY || "").trim().toLowerCase();
  return value === "drug" || value === "check" || value === "narrative" ? value : DEFAULT_INSTRUCTION_EVIDENCE_QUERY;
}

/** 「在用药物说明书要点」一节要不要出：说明书一节没有关掉，且按药名查。 */
export function inUseMedicineLabelSectionEnabled(): boolean {
  return instructionEvidenceSectionEnabled() && instructionEvidenceQueryMode() === "drug";
}

/**
 * 在用药的说明书只喂核对规则（check 档）：正式机回放 106 份与 72 份，交付的推荐用药没有一条引用按叙述查来的说明书，那一节只在扰动提示词。
 * 读它的只有三处：必备注意事项（required-precautions.server）、推荐用药与在用药重复（patent-medicine-duplication.server）及两者共用的在用药读法。
 */
export function instructionLabelChecksEnabled(): boolean {
  return instructionEvidenceQueryMode() === "check";
}
