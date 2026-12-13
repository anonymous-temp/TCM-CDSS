// 单味药的用量核对。动态知识从同一药名一次绑定；本模块只读显式传入的资料与固定的液体、儿科规则。
import { hasDecoctionMethodHint, isDecoctionRoute } from "./herb-dose-route";
import type { ClinicianDoseClass, TcmHerbDoseLimit } from "./tcm-knowledge";
import { liquidHerbDoseMl, liquidHerbDoseRule, liquidHerbDoseWithinRange } from "./herb-liquid-dose";
import { pediatricDoseCeilingG, pediatricDoseFractionFor, type PediatricDoseRule } from "./pediatric-dose-rule";

export type HerbDoseFacts = Readonly<{
  name: string;
  regulatoryClass: ClinicianDoseClass | undefined;
  clinicianDosed: boolean;
  limit: TcmHerbDoseLimit | null;
}>;

export const HERB_DOSE = /^(\d+(?:\.\d+)?)\s*(g|克|mg|毫克)$/i;

export function doseInGrams(dose: string): number | undefined {
  const normalized = dose.trim().match(HERB_DOSE);
  if (!normalized) return undefined;
  const amount = Number(normalized[1]);
  return /^(?:mg|毫克)$/i.test(normalized[2]) ? amount / 1000 : amount;
}

export function passesGrossDoseLimit(facts: HerbDoseFacts, dose: string): boolean {
  const { name } = facts;
  const liquid = liquidHerbDoseRule(name);
  if (liquid) {
    const amount = liquidHerbDoseMl(name, dose);
    return amount != null && amount <= liquid.maxMl;
  }
  const grams = doseInGrams(dose);
  if (grams == null) return false;
  const regulatoryClass = facts.regulatoryClass;
  if (regulatoryClass === "controlled_or_toxic" || regulatoryClass === "endangered_or_banned") return false;
  const limit = facts.limit;
  if (!Number.isFinite(grams) || grams <= 0 || grams > 500) return false;
  const historicalMax = limit?.max;
  // 本地逐药范围来自历史药典基线，只用于模型保守引导，不能冒充现行药典合规结论。
  // 医生工作台仅在达到明显异常的倍数级剂量时阻止结构化流转；逐味常规上限、毒性及特殊
  // 人群风险交给真实审方逐条提示并保留医生复核流程。模型原始候选仍由下方严格范围约束。
  const grossCeiling = historicalMax != null
    ? Math.min(500, Math.max(historicalMax * 4, historicalMax + 30))
    : 120;
  return grams <= grossCeiling;
}

/**
 * @param pediatric 儿童折算档位（pediatric-dose-rule）。有值时区间变成 (0, 成人上限 × 分数]——儿童低于成人下限是常态，
 *   只有超过折算上限才算越界；不传则是成人口径，与此前逐字节相同。
 */
export function withinModelDoseLimit(facts: HerbDoseFacts, dose: string, decoctionMethod: string, pediatric?: PediatricDoseRule): boolean {
  const { name } = facts;
  if (liquidHerbDoseRule(name)) return liquidHerbDoseWithinRange(name, dose, pediatric ? pediatricDoseFractionFor(pediatric, name) : 1);
  const grams = doseInGrams(dose);
  const regulatoryClass = facts.regulatoryClass;
  if (regulatoryClass === "controlled_or_toxic" || regulatoryClass === "endangered_or_banned") return false;
  const limit = facts.limit;
  // 「由医师确定用量」类成分（无法定数值边界）：系统不比对边界，因为根本没有边界可比。
  // 它们照旧要求写出一个可解析的数值剂量（不接受空值或占位），并在 HIS 载荷里按类别标注
  // unverified_dose / toxic_regulated，最终由医师确认并经灵犀审方复核。
  // 这是甲方 2026-08-01 的显式决策：此前 fail-closed 让 1352/2915 的方一被锁定就只能返回
  // 非剂量结果；现在把「这一味的量由谁负责」讲清楚，而不是整张方作废。
  if (grams != null && facts.clinicianDosed) return true;
  if (grams == null || limit?.min == null || limit.max == null) return false;
  const governedRanges = governedDoseRanges(limit, decoctionMethod);
  if (pediatric) return grams > 0 && governedRanges.some((range) => grams <= pediatricDoseCeilingG(range.max, pediatric, name));
  return governedRanges.some((range) => grams >= range.min && grams <= range.max);
}

/** 合同按数值区间核对时认可的区间：主条目，加上与煎服方式相合的分途径条目。 */
function governedDoseRanges(limit: TcmHerbDoseLimit, decoctionMethod: string): Array<{ min: number; max: number }> {
  const routeMatchedAlternatives = (limit.alternatives || []).filter((range) =>
    range.sourceType === "routeDose" &&
    isDecoctionRoute(`${range.routeForm || ""}${range.method || ""}`) &&
    hasDecoctionMethodHint(decoctionMethod)
  );
  return [{ min: limit.min as number, max: limit.max as number }, ...routeMatchedAlternatives];
}

/**
 * 合同自己认可的最大克数——withinModelDoseLimit 数值区间那一支的上沿（第五十三轮）。
 * 「普通药味超过上限时按上限给出」此前另用一套判据（只认单一药典来源），合同驳回而编译器不压的药味就修复轮原样重写、整页退成
 * 无剂量页（甲方 11.20 复测病历 13：6 岁患儿茯神按茯苓折算上限 7.5g，模型写高，茯神的用量依据是「按茯苓复核」而非药典原文）。
 * 现在按上限给出读这一个函数，两边不会再不一致。液体药、医师定量与管制药材没有可压的数值上限，返回 undefined。
 */
export function modelDoseCeiling(facts: HerbDoseFacts, decoctionMethod: string, pediatric?: PediatricDoseRule, writtenGrams?: number): { ceiling: number; adultCeiling: number } | undefined {
  const { name } = facts;
  if (liquidHerbDoseRule(name)) return undefined;
  const regulatoryClass = facts.regulatoryClass;
  if (regulatoryClass === "controlled_or_toxic" || regulatoryClass === "endangered_or_banned" || facts.clinicianDosed) return undefined;
  const limit = facts.limit;
  if (limit?.min == null || limit.max == null) return undefined;
  // 有写定剂量时只取低于它的上沿：两个互不相交的认可区间（3–9g 与 15–30g）之间写 12g，按 9g 给，绝不往上抬。
  const ceilings = governedDoseRanges(limit, decoctionMethod)
    .map((range) => ({ adultCeiling: range.max, ceiling: pediatric ? pediatricDoseCeilingG(range.max, pediatric, name) : range.max }))
    .filter((entry) => Number.isFinite(entry.ceiling) && entry.ceiling > 0 && (writtenGrams == null || entry.ceiling < writtenGrams));
  if (ceilings.length === 0) return undefined;
  return ceilings.reduce((best, entry) => (entry.ceiling > best.ceiling ? entry : best));
}
