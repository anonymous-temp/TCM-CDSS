/**
 * 决策模型各点位的缺省角色（第一一六轮）。新点位缺省 off；这里登记的是影子对照经另一家模型逐条盲判后转为采用的点位，
 * 每一行写明判题依据。CDSS_DECISION_ROLES 里写到的以写的为准（"点名=off" 即回退，不用重新构建）。
 * 本文件不带服务端边界：不带服务端边界的模块（如 evimed-guide.ts）要先在这里问一句「这个点位会不会生效」，再决定加载不加载服务端模块。
 *
 * 判题（2026-12-24，三套病历 178 链的影子落盘，Gemini 逐条盲判；r1114/ex/dm-s13-key.json）：
 *  · method_coverage_verify：现行第二家说没有、决策模型高把握说有的 10 条里 9 条确有；决策模型说没有的不可靠，所以只让它确认、不让它否（见 m03-method-coverage）。
 *  · herb_caution_second：高把握「明确存在」23 条里 18 条对、其余多为「信息不足」；没有一条高把握「不存在」。只确认，否与拿不准仍问原来的第二家。
 *  · textbook_disease_prefer：与闭集选病第一名不同且把握 ≥0.85 的 6 条，6 条都是决策模型对。
 *
 * 判题通过却没有登记的：evidence_guide_relevance（45 条里现行过滤对 28%、决策模型对 91%，高把握 29 条全对）。它改的是证据段，
 * 证据段在几乎每份病历的辨证、开方提示词里，一开就等于全部病历重写一遍：72 条甲方评测链回放，病名全同，证名变了 6 条
 *（含与甲方标准答案一致的肾阴虚证、痰气郁结证），是重写带来的波动，不是筛选的功劳。留在开关后（"evidence_guide_relevance=on"），
 * 等哪一版本来就要改全部提示词时再一起开。登记缺省前先问一句：这个点位会不会让没被它改动的病历也重写。
 */
export type ConfiguredDecisionRole = "off" | "shadow" | "on";

export const DECISION_ROLE_DEFAULTS: Readonly<Record<string, ConfiguredDecisionRole>> = {
  method_coverage_verify: "on",
  herb_caution_second: "on",
  textbook_disease_prefer: "on",
};

/** 环境变量里对这个点位写的角色；没写返回 undefined。 */
export function decisionRoleOverride(point: string): ConfiguredDecisionRole | undefined {
  const configured = (process.env.CDSS_DECISION_ROLES || "").split(",").map((entry) => entry.trim().split("="))
    .find(([name]) => name === point)?.[1]?.trim().toLowerCase();
  return configured === "on" || configured === "shadow" || configured === "off" ? configured : undefined;
}

/** 一次关掉全部登记的缺省（CDSS_DECISION_ROLE_DEFAULTS=off）：没写到的点位都回到调用处给的缺省。回退与测量用；单点回退写 "点名=off"。 */
function registeredDefaultsApply(): boolean {
  const flag = process.env.CDSS_DECISION_ROLE_DEFAULTS?.trim().toLowerCase();
  return flag !== "off" && flag !== "false";
}

/** 写了的用写的，没写的用登记的缺省，都没有用调用处给的。不看决策模型本身开没开。 */
export function configuredDecisionRole(point: string, fallback: ConfiguredDecisionRole = "off"): ConfiguredDecisionRole {
  return decisionRoleOverride(point) ?? (registeredDefaultsApply() ? DECISION_ROLE_DEFAULTS[point] : undefined) ?? fallback;
}

/**
 * 这个点位有没有可能生效：角色不是 off，且决策模型的总开关没关（缺省只在生产开，测试和本地关，与 decisionModelEnabled 同口径）。
 * 只读环境变量，供不带服务端边界的模块决定要不要加载服务端模块；真正的角色仍以 decisionRole 为准。
 */
export function decisionRoleMayApply(point: string): boolean {
  if (configuredDecisionRole(point) === "off") return false;
  const flag = process.env.CDSS_DECISION_MODEL?.trim().toLowerCase();
  if (flag === "off" || flag === "false") return false;
  return flag === "on" || flag === "true" || process.env.NODE_ENV === "production";
}
