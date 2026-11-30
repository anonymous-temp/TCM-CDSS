import type { CaseState } from "./diagnosis-types";
import { medicationPopulationAudience } from "./diagnosis-safety";
import { followupSignsForPopulation, followupSignOutsidePopulation } from "./candidate-boundary-text";

/** 整句筛除不属于本例人群的提示；已知哺乳的具体提示由必写项提供，不在句内替换人群。 */
export function populationMatchedPrecautions(lines: readonly string[], state?: CaseState): string[] {
  if (!state) return [...lines];
  const audience = medicationPopulationAudience(state);
  return lines.filter((line) => {
    // 病历没写性别时规则写的那一句（「方中X为药典孕妇慎用…之品，如为育龄女性且已怀孕或可能怀孕…」）照留（第七十轮 R028）；别的孕期提示照旧按人群去掉。
    if (!audience.pregnancy && /孕|妊娠/u.test(line) && !(!audience.sexKnown && /如为育龄女性/u.test(line) && !(audience.ageYears != null && (audience.ageYears < 15 || audience.ageYears >= 55)))) return false;
    if (!audience.lactation && /哺乳/u.test(line)) return false;
    if (audience.lactation && !audience.pregnancy && /[如若][^。；;]{0,16}(?:哺乳|喂奶)/u.test(line)) return false;
    return true;
  }).map((line) => audience.reproductive || (!audience.sexKnown && /如为育龄女性/u.test(line)) ? line : followupSignsForPopulation(line, audience))
    .filter((line) => (!audience.sexKnown && /如为育龄女性/u.test(line)) || !followupSignOutsidePopulation(line, audience));
}
