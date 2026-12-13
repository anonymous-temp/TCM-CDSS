import slice from "../data/clinical-vocabulary-populations.json" with { type: "json" };

/**
 * 人群限定词的小入口（2026-12-13 G7 前端包拆分）。词表来自 tcm-population-scope.source.json，
 * 经 build:clinical-vocabulary 生成 clinical-vocabulary-populations.json——它是全量
 * clinical-vocabulary-derived.json 里 populations 段的逐字切片（scripts/test-clinical-vocabulary-slices.mjs 核对）。
 * 只用人群判断的模块（含医生页面会带上的）从这里引入，不必带上 ~1MB 的证候轴全量表；
 * clinical-vocabulary.ts 原样转出这里的函数，实现只此一份。
 */

export type PopulationScopeGroup =
  | "maternal"
  | "obstetric"
  | "pediatric"
  | "geriatric"
  | "broad"
  | "reproductive_label"
  | "reproductive_exclusion"
  | "medication_label_retained";

const POPULATIONS = (slice as unknown as { populations: Record<string, string[]> }).populations;

/** 文本是否命中某人群限定组。词表来自 tcm-population-scope.source.json(唯一归属地)。 */
export function matchesPopulationScope(text: string, group: PopulationScopeGroup): boolean {
  const value = String(text || "");
  if (!value) return false;
  return (POPULATIONS[group] || []).some((form) => value.includes(form));
}

/** 供构建期/测试使用:某组人群限定词的全量写法(只读)。 */
export function populationScopeForms(group: PopulationScopeGroup): readonly string[] {
  return POPULATIONS[group] || [];
}
