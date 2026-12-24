import exclusions from "../data/decision-exclusions.source.json" with { type: "json" };

/** 决策模型不会算数、不会比日期：含数值、病程、孕产哺乳、年龄段、肝肾功能的条目走现行做法（decision-exclusions.source.json）。 */
const PATTERNS = exclusions.patterns.map((source) => new RegExp(source, "u"));

export function decisionModelExcluded(...texts: readonly string[]): boolean {
  return texts.some((text) => PATTERNS.some((pattern) => pattern.test(text)));
}
