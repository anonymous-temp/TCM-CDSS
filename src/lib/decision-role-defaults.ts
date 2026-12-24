/**
 * 决策模型各点位的缺省角色（第一一六轮）。新点位缺省 off；这里登记的是影子对照经另一家模型逐条盲判后转为采用的点位，
 * 每一行写明判题依据。CDSS_DECISION_ROLES 里写到的以写的为准（"点名=off" 即回退，不用重新构建）。
 * 本文件不带服务端边界：不带服务端边界的模块（如 evimed-guide.ts）要先在这里问一句「这个点位会不会生效」，再决定加载不加载服务端模块。
 *
 * 判题（2026-12-24，三套病历 178 链的影子落盘，Gemini 逐条盲判；r1114/ex/dm-s13-key.json）与回放后的取舍：
 *  · textbook_disease_prefer（登记）：与闭集选病第一名不同且把握 ≥0.85 的 6 条，6 条都是决策模型对。只在它另选时改一份病历的先后；
 *    回放甲方评测链 72 条 0 变化，真实病历 106 份 1 份改名（主诉咽痛、咳嗽、流涕：咳嗽 → 感冒）。
 *
 * 判题通过、回放后没有登记的三个点位（都留在开关后）：
 *  · evidence_guide_relevance：45 条里现行过滤对 28%、决策模型对 91%，高把握 29 条全对。但它改的是证据段，证据段在几乎每份病历的
 *    辨证、开方提示词里，一开就等于全部病历重写一遍：甲方评测链 72 条病名全同，证名变了 6 条（含与甲方标准答案一致的肾阴虚证、痰气郁结证），
 *    是重写带来的波动，不是筛选的功劳。等哪一版本来就要改全部提示词时再一起开。
 *  · method_coverage_verify：窄问题（病历里有没有这一治法针对的表现）上它比现行第二家准，但现行第二家还管着「是不是顺带一提、是不是另一个证的事」。
 *    换成它确认后，72 条里 5 条治法变了，放进来的是「清心除烦」「温阳散寒」这类顺带项，湿热泻的「运脾和胃」被挤掉。
 *  · herb_caution_second：它确认的使用注意多数确实成立，但放出来的是对本方君臣药的「若加重即停服」提示（柴胡、黄连、鹿角胶、山药、甘草），
 *    72 条里 6 条多出这类提示；这是此前评审一直在压的一类，没有证据说明多出来更好。
 * 登记缺省前先问两句：这个点位会不会让没被它改动的病历也重写；它答对的那道窄题，是不是现行那一步管的全部。
 */
export type ConfiguredDecisionRole = "off" | "shadow" | "on";

export const DECISION_ROLE_DEFAULTS: Readonly<Record<string, ConfiguredDecisionRole>> = {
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
