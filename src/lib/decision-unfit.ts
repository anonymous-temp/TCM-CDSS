import source from "../data/decision-unfit.source.json";
import { matchesPopulationScope, type PopulationScopeGroup } from "./clinical-vocabulary-population";

/**
 * 哪些条目不给决策模型（第一一六轮补充约定，唯一判据处）：它不核对前提、不会算数比日期，
 * 凡涉及数值、年龄、孕产哺乳、肝肾功能与指标、日期病程的条目一律走现行做法。
 * 只决定问不问，不对内容下任何临床结论。
 */
const POPULATION_GROUPS: readonly PopulationScopeGroup[] = ["maternal", "obstetric", "pediatric", "geriatric", "reproductive_label", "reproductive_exclusion"];
const EXTRA_TERMS: readonly string[] = source.extraTerms;
const NUMERIC = new RegExp(`(?:[0-9０-９]+(?:\\.[0-9]+)?|[一二两三四五六七八九十百半数几]+)\\s*(?:${source.numberUnits.join("|")})|[0-9０-９]`, "gu");

/** 这段文字里有没有数值、年龄、孕产哺乳、肝肾功能/指标、病程的写法。 */
export function decisionUnfitText(text: string): boolean {
  const value = String(text || "").normalize("NFKC");
  if (!value) return false;
  NUMERIC.lastIndex = 0;
  return NUMERIC.test(value) || EXTRA_TERMS.some((term) => value.includes(term)) ||
    POPULATION_GROUPS.some((group) => matchesPopulationScope(value, group));
}

/** 两稿里这些写法的集合。两稿不同处正好在数值或人群上时，决策模型比不了，维持现行。 */
function unfitTokens(text: string): string {
  const value = String(text || "").normalize("NFKC");
  const numbers = value.match(NUMERIC) || [];
  const terms = [...EXTRA_TERMS, ...POPULATION_GROUPS.filter((group) => matchesPopulationScope(value, group))].filter((term) => value.includes(term));
  return [...new Set([...numbers, ...terms])].map((token) => token.replace(/\s+/gu, "")).sort().join("|");
}

export function decisionUnfitDifference(first: string, second: string): boolean {
  return unfitTokens(first) !== unfitTokens(second);
}

/** 西医病名里带分级分型、肿瘤或病理字样：确诊靠数值或影像病理，不问决策模型。 */
export function westernNameNeedsObjectiveGrading(name: string): boolean {
  const value = String(name || "").normalize("NFKC");
  return source.westernSpecificityMarkers.some((marker) => value.includes(marker));
}
