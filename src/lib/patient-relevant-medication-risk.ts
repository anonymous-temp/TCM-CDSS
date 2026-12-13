import {
  assessConceptionState,
  assessLactationState,
  assessPregnancyState,
  isPositiveOrPossibleClinicalState,
} from "./clinical-state";
import { populationScopeForms } from "./clinical-vocabulary-population";
import { ageValue, type CaseState } from "./diagnosis-types";
import { stripInfantFeedingPhrases } from "./pediatric-dose-rule";
import { isRecordCompletenessStatement } from "./diagnosis-safety";

type MedicationRiskCaseContext = Partial<Pick<
  CaseState,
  | "patient"
  | "chiefComplaint"
  | "symptoms"
  | "pastHistory"
  | "medicationHistory"
  | "allergyHistory"
  | "tongue"
  | "pulse"
  | "faceNote"
  | "hisRecord"
>>;

const REPRODUCTIVE_FORMS = populationScopeForms("reproductive_label");
const REPRODUCTIVE_EXCLUSION_FORMS = populationScopeForms("reproductive_exclusion");
const REPRODUCTIVE_LIST_MEMBER = new RegExp(
  `(?:${[...REPRODUCTIVE_FORMS]
    .sort((left, right) => right.length - left.length)
    .map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|")})(?:期)?(?:前\\s*\\d+\\s*个月)?(?:\\s*[、和与及或/]\\s*)?`,
  "g",
);

function includesAny(value: string, forms: readonly string[]): boolean {
  return forms.some((form) => value.includes(form));
}

function contextText(state?: MedicationRiskCaseContext | null): string {
  if (!state) return "";
  const hisFields = state.hisRecord?.fields
    ? Object.values(state.hisRecord.fields).filter((value): value is string => typeof value === "string")
    : [];
  const symptomText = state.symptoms && typeof state.symptoms === "object"
    ? JSON.stringify(state.symptoms)
    : "";
  return [
    state.patient?.sex,
    state.patient?.age,
    state.chiefComplaint,
    state.pastHistory,
    state.medicationHistory,
    state.allergyHistory,
    state.tongue,
    state.pulse,
    state.faceNote,
    symptomText,
    state.hisRecord?.rawText,
    ...hisFields,
  ].filter((value) => value != null && String(value).trim()).join("；");
}

/**
 * Whether pregnancy/lactation/conception label clauses are clinically relevant to the current
 * patient-facing candidate card. Explicit positive/possible facts always win over age or menopause.
 */
export function reproductiveMedicationRiskApplies(
  state?: MedicationRiskCaseContext | null,
): boolean {
  if (!state) return true;
  const age = ageValue(state.hisRecord?.fields?.age) ?? ageValue(state.patient?.age);
  // 婴幼儿病历里的「母乳喂养」是患儿的喂养方式，不是母亲的哺乳期（与安全门的孕哺判据同界：<10 岁）。
  const childUnderMenarche = age != null && age < 10;
  const text = childUnderMenarche ? stripInfantFeedingPhrases(contextText(state)) : contextText(state);
  if (
    isPositiveOrPossibleClinicalState(assessPregnancyState(text)) ||
    isPositiveOrPossibleClinicalState(assessLactationState(text)) ||
    isPositiveOrPossibleClinicalState(assessConceptionState(text))
  ) return true;

  if (childUnderMenarche) return false;
  const sex = String(state.patient?.sex || state.hisRecord?.fields?.sex || "").trim();
  if (/男/.test(sex) && !/女/.test(sex)) return false;
  if (!/女/.test(sex)) return true;

  return !((age != null && age >= 60) || includesAny(text, REPRODUCTIVE_EXCLUSION_FORMS));
}

function scrubMixedPopulationClause(clause: string): string {
  return clause
    .replace(REPRODUCTIVE_LIST_MEMBER, "")
    .replace(/^[\s、，,和与及或/]+/, "")
    .replace(/[、，,和与及或/]+(?=[。！？!?]?$)/, "")
    .trim();
}

function sanitizeRiskAtom(atom: string): string {
  if (!includesAny(atom, REPRODUCTIVE_FORMS)) return atom.trim();
  const scrubbed = scrubMixedPopulationClause(atom);
  const actionOnly = scrubbed
    .replace(/^\d{1,3}[.．、]\s*/, "")
    .replace(/[。.!！]\s*$/, "")
    .trim();
  if (/^(?:慎用|禁用|忌服|应在医师指导下(?:使用|服用))$/.test(actionOnly)) return "";
  return scrubbed;
}

/**
 * Patient-facing projection only. The signed candidate and full label/audit payload stay unchanged.
 */
export function clinicianVisibleMedicationRiskNote(
  riskNote: string | null | undefined,
  state?: MedicationRiskCaseContext | null,
): string {
  const source = String(riskNote || "").trim();
  if (!source) return source;
  const atoms = source
    .replace(/([。！？!?])\s*(?=\d{1,3}[.．、])/g, "$1\n")
    .split(/[；;\n]+/)
    .map((atom) => atom.trim())
    .filter(Boolean);
  const patientRelevantAtoms = atoms.filter((atom) => !isRecordCompletenessStatement(atom));
  if (patientRelevantAtoms.length === atoms.length && reproductiveMedicationRiskApplies(state)) return source;
  return patientRelevantAtoms
    .map((atom) => reproductiveMedicationRiskApplies(state) ? atom : sanitizeRiskAtom(atom))
    .filter(Boolean)
    .join("；");
}
