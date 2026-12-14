import { pipelineMode } from "./pipeline-policy";

// 方名与加减身份由最终组成决定。方义直接解释配伍，避免与方名字段各自作出结论。
export const M04_ANALYSIS_INSTRUCTION = "先核对所用方名、原方组成与最终药味表。方义从君药及其配伍作用写起，不重复方名，不另作原方、加减方或自拟方的声明。";

// 首轮、加减专写和缺项补写均受签名 M03 出处和本例事实两重限制。
export const M04_TRIGGER_INSTRUCTION = "加减的 trigger 必须既是当前病历肯定的原话，又是 triggerQuotes 中同一条引文的连续原文。每行仅选一处，照抄原标点，不把分散的表现连成一个条件。不能截掉限定语、拆拼或借用相近词。引用教材编号时，这一条原话须独立支持教材条件的全部表现、程度和时序，不得借用另一处表现或只凭药名相同挂编号。无合适条件时少写或留空。";

export const M04_MODIFICATION_ACTION_INSTRUCTION = "写每行前先按别名、炮制品核对最终药味表。表外才可 actionType=add，绝不同时列入 candidate.herbs。表内只可 adjust（改后量须与原量不同）或 remove（不写剂量）。add 和 adjust 写药典区间内的 dose。";

/** 整份修复沿用首轮已核过的引文。不得从拒稿或未筛选的 M03 全文重新扩充。 */
export function m04ModificationRepairInstruction(
  quotes: readonly string[] | undefined,
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  if (!m04V2PromptEnabled(env)) {
    return "modifications 仅允许0-4条无剂量条件性加减，包含 trigger/targetRef/symptomPathogenesis/actionType/herbName/reason（symptomPathogenesis 一句话写该症状本身的病机，不照抄节点）。";
  }
  if (!quotes?.length) return "没有可引用的 triggerQuotes，modifications 必须为[]。";
  return [
    "modifications 仅保留本例已见且有依据的0–4条加减，包含 trigger/targetRef/symptomPathogenesis/actionType/herbName/reason（symptomPathogenesis 一句话写该症状本身的病机，不照抄节点）。",
    M04_TRIGGER_INSTRUCTION,
    M04_MODIFICATION_ACTION_INSTRUCTION,
    "triggerQuotes=" + JSON.stringify(quotes),
  ].join("\n");
}

export function modificationSourceInstruction(system: string) {
  return m04V2PromptEnabled()
    ? system + "\n新增行只引用主诉或现病史中一个完整表现，舌脉只作佐证，不整段摘录就诊经过。herbName 写规范药名，保留炮制要求，不用简称或别名。" + M04_TRIGGER_INSTRUCTION
    : system;
}

export function m04V2RevisionEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return pipelineMode(env) === "v2" && env.CDSS_M04_V2_REVISION?.trim().toLowerCase() !== "off";
}

export function m04V2PromptEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  if (pipelineMode(env) !== "v2") return false;
  return env.CDSS_M04_V2_PROMPT?.trim().toLowerCase() !== "off";
}

/**
 * 开方阶段调用减量（重做 G7，2026-12-13）。只在 v2 下生效，CDSS_M04_V2_CALL_BUDGET=off 回到各步各问各的。
 * 不少问任何一条、不改任何判据，只去掉重复与从不被读的请求：
 *  1. 教材【使用注意】核对：同一请求里同一条件只问一次（两家模型照旧都问）；主方药味与专写新加味合成一批；
 *  2. 专写加减的新行：只把「会交付」的那几条送复核，前面的行没过才补核后面的备选（交付结果与全部复核逐字相同）；
 *  3. 补位：过不了编译判据的提名不送复核与使用注意核对，其余同样按需复核。
 */
export function m04V2CallBudgetEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return pipelineMode(env) === "v2" && env.CDSS_M04_V2_CALL_BUDGET?.trim().toLowerCase() !== "off";
}

/**
 * 主方的使用注意核对最多等专写加减多久再发（毫秒），等到了就与新加味合成一批（少两次请求）。
 * 专写先没回来就按时单独发，新加味另问。0 = 不等（只做同条件复用）。缺省 5000（专写超时 7000，生产 p90 约 5.4 秒）。
 */
export function m04CautionMergeWaitMs(env: Readonly<Record<string, string | undefined>> = process.env): number {
  const value = Number(env.CDSS_M04_CAUTION_MERGE_WAIT_MS);
  return Number.isFinite(value) && value >= 0 ? Math.min(7_000, Math.round(value)) : 5_000;
}
