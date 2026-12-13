// 先按风险类别、再按原方下标选首个问题。知识库 HIGH 规则最后按原条目顺序检查。
// 这里只做决策。输入由合同从本例取证，外部请求不提供这些值。
export type PatientRisks = Readonly<{
  pregnancyOrSuspected: boolean;
  pregnancyInPatient: boolean;
  avoidPregnancyProhibited: boolean;
  pediatric: boolean;
  allergies: boolean;
  activeBleeding: boolean;
  antithrombotic: boolean;
}>;

export type HerbRisks = Readonly<{
  pregnancyLabel: "caution" | "prohibited" | undefined;
  textbookRestricted: boolean;
  prohibitedForAge: boolean;
  allergenAvoid: boolean;
  bleedingConflict: boolean;
  antithromboticAvoid: boolean;
  matchedHighRisk: string | undefined;
}>;

export function populationRiskIssue(patient: PatientRisks, herbs: readonly HerbRisks[]): string | undefined {
  const reason = (index: number, code: string) => `herb_${index}_special_population_high_risk_${code}`;
  if (patient.pregnancyOrSuspected) {
    const index = herbs.findIndex(herb => herb.pregnancyLabel === "caution" ||
      (patient.pregnancyInPatient && herb.textbookRestricted));
    if (index >= 0) return reason(index, "pregnancy");
  }
  if (patient.pediatric) {
    const index = herbs.findIndex(herb => herb.prohibitedForAge);
    if (index >= 0) return reason(index, "pediatric");
  }
  if (patient.avoidPregnancyProhibited) {
    const index = herbs.findIndex(herb => herb.pregnancyLabel === "prohibited");
    if (index >= 0) return reason(index, "pregnancy");
  }
  if (patient.allergies) {
    const index = herbs.findIndex(herb => herb.allergenAvoid);
    if (index >= 0) return reason(index, "allergy");
  }
  if (patient.activeBleeding) {
    const index = herbs.findIndex(herb => herb.bleedingConflict);
    if (index >= 0) return reason(index, "bleeding_anticoagulation");
  }
  if (patient.antithrombotic) {
    const index = herbs.findIndex(herb => herb.antithromboticAvoid);
    if (index >= 0) return reason(index, "antithrombotic_therapy");
  }
  for (const [index, herb] of herbs.entries()) {
    const code = herb.matchedHighRisk;
    if (code !== undefined) return reason(index, code);
  }
  return undefined;
}
