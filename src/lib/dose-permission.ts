// 开方与正式采纳权限的唯一决策表。只接受已读出的事实和明确的策略值，不读取病历、环境或外部知识。
import type { Completeness, SafetyGate } from "./diagnosis-types";
import type { PediatricDoseRule } from "./pediatric-dose-rule";

/** 儿童且年龄段可判：剂量走年龄分数法，不再是独立硬边界。 */
const PEDIATRIC_AGE_STAGE_UNKNOWN_REASON = "儿童年龄段无法判定（需要数值年龄或月龄），暂不能按年龄分数法折算剂量";

/** 剂量一致化后，语义红旗复核未完成时写进「采纳前需确认」的那一句（D4）。 */
export const SEMANTIC_SCREEN_UNVERIFIED_DOSE_REASON = "本次红旗语义复核未完成，采纳前请医生当面核对有无急症表现";

export const AWAKENING_REVIEW = "唤醒反应尚不明确，请立即当面核实能否唤醒及醒后能否保持清醒，核实前暂停剂量建议和正式采纳";

export type DosePopulation = Readonly<{
  pediatric: boolean;
  pediatricDose?: PediatricDoseRule;
  maternal: boolean;
}>;

export type DoseFacts = Readonly<{
  gate: Pick<SafetyGate, "status" | "redFlags" | "missingItems" | "missingItemCodes" | "advisories">;
  hasChief: boolean;
  redFlagDoseAllowed: boolean;
  consistentDose: boolean;
  awakeningReview: boolean;
  ageConflict: boolean;
  population: DosePopulation;
  highRiskReasons: readonly string[];
  level: Completeness["level"];
  questionRounds: number;
}>;

// 未出剂量的两种模式在类型上无法携带儿科档位或允许正式采纳。
type DoseDecision = { reasons: string[] } & (
  | { candidateMode: "blocked" | "non_dose_only"; formalAdoption: "blocked"; pediatricDose?: never }
  | { candidateMode: "full_dose" | "limited_dose"; formalAdoption: "eligible_after_doctor_confirmation" | "blocked"; pediatricDose?: PediatricDoseRule }
);

export function populationDoseReasons(population: DosePopulation, highRiskReasons: readonly string[]): string[] {
  return [
    population.pediatric && !population.pediatricDose ? PEDIATRIC_AGE_STAGE_UNKNOWN_REASON : "",
    population.maternal ? "已记录妊娠、哺乳或备孕阳性/可疑状态" : "",
    ...highRiskReasons,
  ].filter(Boolean);
}

export function decideDosePermission(facts: DoseFacts): DoseDecision {
  const permission = baseDecision(facts);
  if (permission.candidateMode !== "limited_dose" && permission.candidateMode !== "full_dose") return permission;
  const { pediatricDose } = facts.population;
  return pediatricDose ? { ...permission, pediatricDose } : permission;
}

function baseDecision(facts: DoseFacts): DoseDecision {
  const { gate } = facts;
  if (!facts.hasChief) {
    return { candidateMode: "blocked", formalAdoption: "blocked", reasons: ["缺少主诉"] };
  }
  // 允许红旗病例显示剂量时，仍先核对独立硬边界，再汇总红旗理由并阻止正式采纳。
  const redFlagReasons = gate.redFlags && gate.redFlags.length > 0
    ? [...gate.redFlags]
    : ["当前存在急危重分流提示"];
  // 未明确的唤醒状态独立于红旗给量授权。仅由服务端按当前病历重算，不读取调用方报送的文字或锁。
  if (facts.awakeningReview) {
    return {
      candidateMode: "non_dose_only",
      formalAdoption: "blocked",
      reasons: Array.from(new Set([...(gate.status === "red_flag" ? redFlagReasons : []), AWAKENING_REVIEW, ...facts.highRiskReasons])),
    };
  }
  if (gate.status === "red_flag" && !facts.redFlagDoseAllowed) {
    return {
      candidateMode: "non_dose_only",
      formalAdoption: "blocked",
      reasons: Array.from(new Set([...redFlagReasons, ...facts.highRiskReasons])),
    };
  }

  // 年龄、孕哺、高危与语义筛查边界先于信息覆盖判定，避免稀疏病历跳过独立风险。
  const nonDoseReasons = populationDoseReasons(facts.population, facts.highRiskReasons);
  const semanticSafetyUnverified = gate.missingItemCodes?.includes("semantic_screen_unavailable") === true;
  const consistentDose = facts.consistentDose;
  if (consistentDose) {
    // 只有算不出剂量才不给：儿童年龄段判不出、病历写的年龄与登记年龄冲突（年龄分数法无从折算）。
    const ageConflict = facts.ageConflict;
    const uncomputable = nonDoseReasons.filter((reason) =>
      reason === PEDIATRIC_AGE_STAGE_UNKNOWN_REASON || (ageConflict && reason.includes("年龄")));
    if (uncomputable.length > 0) {
      return { candidateMode: "non_dose_only", formalAdoption: "blocked", reasons: uncomputable };
    }
  } else if (nonDoseReasons.length > 0) {
    return { candidateMode: "non_dose_only", formalAdoption: "blocked", reasons: nonDoseReasons };
  }

  if (semanticSafetyUnverified && !consistentDose) {
    return {
      candidateMode: "non_dose_only",
      formalAdoption: "blocked",
      reasons: Array.from(new Set([
        "本次临床风险复核未完成，当前仅生成非剂量临床分析",
        ...(gate.missingItems || []),
      ])),
    };
  }

  // 两种剂量策略都先执行各自的硬边界。红旗尚未解除时，显式授权仅允许展示剂量。
  const boundaryReasons = [
    ...nonDoseReasons,
    ...(semanticSafetyUnverified ? [SEMANTIC_SCREEN_UNVERIFIED_DOSE_REASON] : []),
  ];
  if (gate.status === "red_flag") {
    return {
      candidateMode: "limited_dose",
      formalAdoption: "blocked",
      reasons: Array.from(new Set([...redFlagReasons, ...boundaryReasons])),
    };
  }
  if (boundaryReasons.length > 0) {
    return {
      candidateMode: "limited_dose",
      formalAdoption: "eligible_after_doctor_confirmation",
      reasons: Array.from(new Set([...boundaryReasons, ...(gate.missingItems || [])])),
    };
  }

  const { level } = facts;
  if (level !== "C" && facts.questionRounds < 1) {
    // 信息覆盖有限降级为「有限信息候选」而不是拒绝——追问是增强手段，不是门槛。
    return {
      candidateMode: "limited_dose",
      formalAdoption: "eligible_after_doctor_confirmation",
      reasons: ["当前病历关键信息覆盖有限，候选按有限信息生成；建议补充一轮追问以提高信心"],
    };
  }

  if (level !== "C") {
    return {
      candidateMode: "limited_dose",
      formalAdoption: "eligible_after_doctor_confirmation",
      reasons: Array.from(new Set([
        "已完成追问但关键信息仍有限；可生成有限信息候选，正式采纳前需医生逐项确认未知边界",
        ...(gate.missingItems || []),
        ...(gate.advisories || []),
      ])),
    };
  }

  if (gate.status === "needs_information" || gate.missingItems.length > 0) {
    return {
      candidateMode: "limited_dose",
      formalAdoption: "eligible_after_doctor_confirmation",
      reasons: Array.from(new Set([...(gate.missingItems || []), ...(gate.advisories || [])])),
    };
  }
  return {
    candidateMode: "full_dose",
    formalAdoption: "eligible_after_doctor_confirmation",
    reasons: gate.advisories || [],
  };
}
