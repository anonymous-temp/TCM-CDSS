import policy from "../data/hypoglycemia-administration-policy.source.json";
import { affirmedCurrentMedicationText } from "./clinical-polarity";
import { currentHypoglycemiaRecorded } from "./required-precautions.server";

/** 仅约束文字中的服药时间，沿用既定低血糖判据和当前用药解析。 */
export function afterMealAdministrationRequired(recordText: string): boolean {
  if (currentHypoglycemiaRecorded(recordText)) return true;
  const personal = recordText.split("\n").filter((line) => !/^\s*家族史\s*[:：]/u.test(line)).join("\n");
  const active = affirmedCurrentMedicationText(personal) || "";
  return policy.medicines.some((name) => active.includes(name));
}

const REDUNDANT_AFTER_MEAL_SWITCH = /改[为在到]?[饭餐]后/u;
const HAS_AFTER_MEAL = /[饭餐]后/u;

export function afterMealAdministration(text: string): string {
  const parts = text.split(/([。；;])/u);
  const fasting = new RegExp(policy.fastingTimePattern, "u");
  const fastingAll = new RegExp(policy.fastingTimePattern, "gu");
  const avoid = new RegExp(policy.avoidAdministrationPattern, "u");
  const clauses: Array<{ body: string; sep: string; converted: boolean }> = [];
  for (let i = 0; i < parts.length; i += 2) {
    const raw = parts[i];
    const sep = parts[i + 1] || "";
    if (!fasting.test(raw)) {
      clauses.push({ body: raw, sep, converted: false });
      continue;
    }
    const body = avoid.test(raw)
      ? "中药宜饭后温服"
      : raw.replace(fastingAll, policy.afterMeal).replace(/饭后(?:饭后)+/gu, "饭后");
    clauses.push({ body, sep, converted: true });
  }
  const alreadyAfterMeal = clauses.some((c) => c.converted || (HAS_AFTER_MEAL.test(c.body) && !REDUNDANT_AFTER_MEAL_SWITCH.test(c.body)));
  if (!alreadyAfterMeal) return clauses.map((c) => c.body + c.sep).join("");
  const kept: Array<{ body: string; sep: string }> = [];
  for (const clause of clauses) {
    if (!clause.converted && REDUNDANT_AFTER_MEAL_SWITCH.test(clause.body)) {
      if (clause.sep === "。" && kept.length > 0 && kept[kept.length - 1].sep !== "。") {
        kept[kept.length - 1].sep = "。";
      }
      continue;
    }
    kept.push({ body: clause.body, sep: clause.sep });
  }
  const lastNonEmpty = [...kept].reverse().find((c) => c.body.trim().length > 0);
  const origHadTrailingSep = parts.length >= 2 && parts[parts.length - 1] === "" && /[。；;]/u.test(parts[parts.length - 2] || "");
  if (lastNonEmpty && !origHadTrailingSep && /[；;]$/u.test(lastNonEmpty.sep)) {
    lastNonEmpty.sep = "";
  }
  return kept.map((c) => c.body + c.sep).join("");
}

/** 注意事项只同步中药服用时间，空腹测血糖和西药原用法不改。 */
export function afterMealPrecaution(text: string): string {
  return text.split(/([。；;，,])/u).map((clause) => {
    if (policy.medicines.some((name) => clause.includes(name))) return clause;
    return policy.herbalScopeTerms.some((term) => clause.includes(term)) || policy.administrationVerbs.some((verb) => clause.includes(verb)) ? afterMealAdministration(clause) : clause;
  }).join("");
}
