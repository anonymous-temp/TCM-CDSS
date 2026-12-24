import currentMedicationReading from "../data/current-medication-reading.source.json";
import {
  affirmedCurrentMedicationText, assertionSentenceStart, clinicalAssertionSubjectAt, cleanedMedicationNameCandidate, drugNamesInAllergyPhrases, medicationNotTaken, medicationOnlyPastMentions,
  medicationStopped, medicationStoppedInNextSentence, recordedDrugAllergyPhrases, recordedMedicationMentions,
} from "./clinical-polarity";
import { authoritativePatientAgeYears, clauseLocalMentionPolarityAt, recordedMedicationHistoryList, recordMentionPolarityAt, trustedInputText } from "./diagnosis-safety";
import type { CaseState } from "./diagnosis-types";
import { findLocalPatentMedicineLabel, patentMedicineBaseName, patentMedicineRawIngredients, type LocalPatentMedicineEntry } from "./local-patent-medicine-candidates";
import { findLocalWesternMedicineLabels, localWesternLabelsEnabled, parseWesternMedicineName } from "./local-western-medicines.server";
import { isKnownTcmHerbName } from "./tcm-knowledge";
import { westernDrugNameIn, westernGenericNamesFoundIn } from "./western-drug-lexicon.server";

/**
 * 患者本人在用或近期用过的药：定药名，再查本机说明书（确定性，不联网、不调模型）。
 *
 * 一处读法、两个用处（第一一六轮）：证据段「在用药物说明书要点」（in-use-medicine-labels.server，drug 档，另加小任务与外部来源），
 * 和核对规则（check 档：必备注意事项、推荐用药与在用药重复）。
 * 不写 server-only（同 western-drug-lexicon.server）：交付面与编译器要读它，不少离线套件直接引入那两个文件。
 */
const compactRecord = (text: string) => text.normalize("NFKC").replace(/[^\S\n]+/gu, "");

/** 患者本人的病历文字：家族史一栏不取。 */
export function patientRecordText(state: CaseState): string {
  return compactRecord(trustedInputText(state, []));
}

function plannedOnlyAt(text: string, index: number): boolean {
  const clause = text.slice(0, index).split(/[，,。；;\n]/u).at(-1) || "";
  return currentMedicationReading.planCues.some((cue) => clause.includes(cue));
}

/**
 * 没写主语的分句承接同一句前面分句的主语：「父亲患高血压，长期口服硝苯地平」是父亲在用。现成的主体读法只看药名所在分句
 *（代诉、陪同的家属它已经排除），这里沿同一句往前逐分句问；遇到写明「患者」「本人」的分句就停。
 */
function takenByRelative(text: string, index: number): boolean {
  const start = assertionSentenceStart(text, index);
  for (let end = Math.max(text.lastIndexOf("，", index - 1), text.lastIndexOf(",", index - 1)); end > start; ) {
    if (clinicalAssertionSubjectAt(text, end) === "non_patient") return true;
    const previous = Math.max(text.lastIndexOf("，", end - 1), text.lastIndexOf(",", end - 1), start - 1);
    if (/患者|本人/u.test(text.slice(previous + 1, end))) return false;
    end = previous;
  }
  return false;
}

export type MedicineUseInRecord = "in_use" | "allergen" | "not_in_use" | "other_person" | "planned" | "not_recorded";

/**
 * 病历原文怎么写这个药：至少有一处是患者本人肯定的用药，且后来没有停、不是往年用过的、不是致敏药，才是 in_use。
 * 没有一处算数时给出原因：每一处都是他人在用的 other_person；余下的有打算用的 planned；都不是的（否认、病历里没有这几个字）not_recorded。
 */
export function medicineUseInRecord(text: string, name: string, allergyNames: readonly string[]): MedicineUseInRecord {
  if (allergyNames.some((allergen) => allergen.includes(name) || name.includes(allergen))) return "allergen";
  if (medicationNotTaken(text, name) || medicationStopped(text, name) || medicationStoppedInNextSentence(text, name) || medicationOnlyPastMentions(text, name) === "past") return "not_in_use";
  let mentions = 0; let others = 0; let planned = 0;
  for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + name.length)) {
    mentions += 1;
    const other = clinicalAssertionSubjectAt(text, at) === "non_patient" || takenByRelative(text, at);
    // 主体（家属、他人）与假设语气要看整句；否认只看所在分句，「否认胸痛，服用阿司匹林」的阿司匹林不算否认。
    if (!other && recordMentionPolarityAt(text, at) !== "excluded" && clauseLocalMentionPolarityAt(text, at) === "affirmed") {
      if (!plannedOnlyAt(text, at)) return "in_use";
      planned += 1;
    }
    if (other) others += 1;
  }
  return mentions > 0 && others === mentions ? "other_person" : planned > 0 ? "planned" : "not_recorded";
}

export const sameMedicineMention = (left: string, right: string) => left.includes(right) || right.includes(left) || patentMedicineBaseName(left) === patentMedicineBaseName(right);

/** 逐个核对、去重；单味饮片名（黄芪、当归）不是成品药，不查说明书。药类说法（降压药）由药名清理函数排除。 */
export function verifiedInUseNames(text: string, candidates: readonly string[]): string[] {
  const allergyNames = drugNamesInAllergyPhrases(recordedDrugAllergyPhrases(text));
  const kept: string[] = [];
  for (const raw of candidates) {
    const name = cleanedMedicationNameCandidate(raw);
    if (!name || isKnownTcmHerbName(name) || kept.some((other) => sameMedicineMention(other, name))) continue;
    if (medicineUseInRecord(text, name, allergyNames) === "in_use") kept.push(name);
  }
  return kept;
}

export function recordedInUseNames(state: CaseState, text: string): string[] {
  const readings = [text, affirmedCurrentMedicationText(text) || ""];
  return verifiedInUseNames(text, [
    ...recordedMedicationHistoryList(state).filter(recognizedMedicineName),
    ...readings.flatMap((reading) => reading ? recordedMedicationMentions(reading, westernGenericNamesFoundIn(reading)).names : []),
  ]);
}

/** 认得出是药名：西药通用名表里有，或带成品剂型，或中成药说明书目录里有。 */
export function recognizedMedicineName(name: string): boolean {
  return Boolean(westernDrugNameIn(name)) || patentMedicineBaseName(name) !== name || Boolean(findLocalPatentMedicineLabel(name));
}

export type InUseMedicineReading = {
  /** 认得出是药、写明患者本人在用的药名。 */
  names: string[];
  /** 这个药名不能当成患者本人在用：只写在家族史一栏、写的是家属在用，或只是建议、打算用。 */
  notPatients: (name: string) => boolean;
  /** 写明患者本人在用、没有停、不是往年用过的、不是致敏药。 */
  inUse: (name: string) => boolean;
};

/** 「考虑支气管炎予阿莫西林」：考虑的是诊断，药已经给了，不是打算用。 */
const DIAGNOSIS_CONSIDERED_THEN_GIVEN = /考虑[^，,。；;\n]{2,}?[予服]/u;

/** 给核对规则用的在用药读法：别处读到的药名也拿来问同一个判据，家族史一栏与承接家属主语的用药在这里排除。 */
export function inUseMedicineReading(state: CaseState): InUseMedicineReading {
  const text = patientRecordText(state);
  const record = compactRecord(trustedInputText(state));
  const allergyNames = drugNamesInAllergyPhrases(recordedDrugAllergyPhrases(text));
  const useOf = (name: string) => medicineUseInRecord(text, compactRecord(name), allergyNames);
  /** 药名所在分句写明「患者」「本人」：主语就在这里，不承接前一分句的家属（「父亲患高血压，患者本人长期口服硝苯地平」）。 */
  const namesPatient = (wanted: string) => text.split(/[，,。；;\n]/u).some((clause) => /患者|本人/u.test(clause.slice(0, Math.max(0, clause.indexOf(wanted)))));
  return {
    names: recordedInUseNames(state, text).filter(recognizedMedicineName),
    inUse: (name) => useOf(name) === "in_use",
    notPatients: (name) => {
      const wanted = compactRecord(name);
      if (!text.includes(wanted)) return record.includes(wanted);
      const use = useOf(name);
      if (use !== "planned") return use === "other_person" && !namesPatient(wanted);
      const at = text.indexOf(wanted);
      return !DIAGNOSIS_CONSIDERED_THEN_GIVEN.test(text.slice(assertionSentenceStart(text, at), at));
    },
  };
}

export type LocalMedicineLabel = { source: "local_patent" | "local_western"; entry: LocalPatentMedicineEntry };

/** 本机说明书：中成药库在前，西药库在后；两个库都没有时 undefined。 */
export function localMedicineLabel(name: string, ageYears: number | undefined): LocalMedicineLabel | undefined {
  const patent = findLocalPatentMedicineLabel(name);
  if (patent) return { source: "local_patent", entry: patent };
  const western = localWesternLabelsEnabled() ? findLocalWesternMedicineLabels(name, ageYears)[0] : undefined;
  return western ? { source: "local_western", entry: western } : undefined;
}

/**
 * 一个药里的化学药成份（去盐类、去剂型的主名）：中成药取说明书成份里的西药（感冒灵含对乙酰氨基酚），西药取它自己的通用名。
 * 用来判断推荐的药与在用的药是不是同一成份；饮片成份不在这里，由 patentMedicineDuplication 按组成判。
 */
export function medicineChemicalIngredients(name: string): string[] {
  const raw = patentMedicineRawIngredients(name);
  const generics = raw.length > 0
    ? raw.filter((item) => !isKnownTcmHerbName(item)).flatMap((item) => westernGenericNamesFoundIn(item).slice(0, 1))
    : [findLocalWesternMedicineLabels(name)[0]?.name || (westernDrugNameIn(name) ? name : "")];
  return [...new Set(generics.map((item) => parseWesternMedicineName(item).base).filter((item) => item.length >= 2))];
}
