/**
 * 病历记录的过敏：给用药规划模型看的一行，和成药、西药候选的确定性排除（2026-12-22 第一一四轮）。
 *
 * 为什么：规划模型此前看不到过敏史（casePlanningText 不含它），确定性排除只有食物过敏原与说明书冲突，
 * 「青霉素过敏」的病人仍可能被推荐阿莫西林。
 *
 * 读法：过敏史一栏里肯定写着的过敏内容（「无」「否认」「不详」不算，他人的不算），加上病历别处按
 * recordedDrugAllergyPhrases 读到的药物过敏短语。规划模型那一行只在有肯定内容时出现，没有时提示词逐字不变。
 * 排除：青霉素类、头孢类、磺胺类、非甾体抗炎药按药理类别（药名或说明书成份任一命中），其余按药名。
 * 规划、M04 编译与交付面共用这一个判据。
 */
import data from "../data/drug-allergy-reading.source.json" with { type: "json" };
import type { CaseState } from "./diagnosis-types";
import { clauseLocalMentionPolarityAt, recordMentionPolarityAt, sanitizeFreeTextForModel, trustedInputText } from "./diagnosis-safety";
import { recordedDrugAllergyPhrases } from "./clinical-polarity";
import { patentMedicineRawIngredients } from "./local-patent-medicine-candidates";
import { westernClassTable, westernDrugNameIn } from "./western-drug-lexicon.server";

const re = (source: string, flags = "u") => new RegExp(source, flags);
const NONE_VALUE = re(data.noneValuePattern, "iu");
const SKIN_TEST_NEGATIVE = re(data.skinTestNegativePattern);
const DENIAL_LEAD = re(data.denialLeadPattern);
const CATEGORY_WORDS = re(data.categoryWordPattern, "gu");
const SPLIT = re(data.splitPattern);
const NAME_LEAD = re(data.nameLeadPattern);
const NAME_TAIL = re(data.nameTailPattern);
const LABEL_LEAD = re(data.labelLeadPattern);
const PUNCTUATION = re(data.punctuationPattern, "gu");
const NAME_FORM = re(data.nameFormStripPattern);
const SALT_PREFIX = re(data.saltPrefixPattern);
const CLASSES = data.classes.map((entry) => ({
  id: entry.id,
  allergy: re(entry.allergyPattern),
  drugName: re(entry.drugNamePattern),
  pharmacology: re(entry.pharmacologyPattern),
}));

export const ALLERGY_LINE_LIMIT = 160;

/** 这一句说的是「没有」或「不知道」：「过敏史无特殊」「药物过敏史：无」「否认药物过敏」。 */
function statesNoAllergy(clause: string): boolean {
  const rest = clause.replace(LABEL_LEAD, "").trim();
  return NONE_VALUE.test(rest) || DENIAL_LEAD.test(rest) || DENIAL_LEAD.test(clause) || SKIN_TEST_NEGATIVE.test(clause);
}

/** 过敏史一栏里肯定写着过敏内容的分句。 */
function affirmedFieldClauses(field: string): string[] {
  const text = field.normalize("NFKC");
  const kept: string[] = [];
  let offset = 0;
  for (const raw of text.split(/(?<=[。；;，,\n])/u)) {
    const start = offset;
    offset += raw.length;
    const clause = raw.replace(/[。；;，,\n]+$/u, "").replace(/^[^：:]{0,8}[：:]/u, "").trim();
    // 以「否认」「无」开头的分句整句是否认（与 recordedDrugAllergyPhrases 同一读法）：「否认药物，食物过敏史」的前半。
    if (!clause || statesNoAllergy(clause)) continue;
    const at = start + Math.max(0, raw.indexOf("过敏") >= 0 ? raw.indexOf("过敏") : raw.indexOf(clause));
    const local = clauseLocalMentionPolarityAt(text, at);
    if (local !== "affirmed") continue;
    // 「否认药物过敏，鸡蛋过敏」整句读法会把后半串成否认；只有点出了具体过敏原的分句按分句读。
    if (recordMentionPolarityAt(text, at) !== "affirmed" && !clause.replace(CATEGORY_WORDS, "")) continue;
    kept.push(clause);
  }
  return kept;
}

/** 病历各处按 recordedDrugAllergyPhrases 读到的药物过敏短语（他人的不算；逐句读，不受单次两条的上限限制）。 */
function drugAllergyPhrasesInRecord(record: string): string[] {
  const phrases: string[] = [];
  for (const sentence of record.normalize("NFKC").split(/[。；;\n]+/u)) {
    // 整句读一遍（「用阿莫西林后，出现皮疹」跨逗号），再逐个逗号分句读一遍（「否认青霉素过敏，对头孢过敏」整句会因开头的否认被丢掉）。
    for (const unit of [sentence, ...sentence.split(/[，,]+/u)]) {
      for (const phrase of recordedDrugAllergyPhrases(unit)) {
        const at = sentence.indexOf(phrase);
        if (statesNoAllergy(phrase) || (at >= 0 && clauseLocalMentionPolarityAt(sentence, at) === "excluded")) continue;
        phrases.push(phrase);
      }
    }
  }
  return phrases;
}

/** 本例病历里肯定记录的过敏内容（过敏史一栏的分句与别处的药物过敏短语，去重）。 */
export function recordedAllergyItems(state: CaseState): string[] {
  const field = String(state.hisRecord?.fields?.guomin || state.allergyHistory || "");
  const items = [...affirmedFieldClauses(field), ...drugAllergyPhrasesInRecord(trustedInputText(state, []))];
  return items.filter((item, index) => !items.some((other, otherIndex) =>
    otherIndex !== index && other.includes(item) && (other.length > item.length || otherIndex < index)));
}

/** 给用药规划模型的过敏史一行；没有肯定的过敏内容时为空串（提示词逐字不变）。 */
export function allergyPlanningLine(state: CaseState): string {
  const items = recordedAllergyItems(state);
  if (items.length === 0) return "";
  return `过敏史：${sanitizeFreeTextForModel(items.join("；")).replace(/\s+/gu, " ")}`.slice(0, ALLERGY_LINE_LIMIT);
}

export type RecordedDrugAllergy = { classIds: Set<string>; names: string[] };

function nameCore(name: string): string {
  return name.normalize("NFKC").replace(/\s+/gu, "").replace(NAME_FORM, "").replace(SALT_PREFIX, "");
}

/** 过敏内容里的药物类别与具体药名。花粉、海鲜这类食物或环境过敏原不在此列（食物过敏走 allergen-profile）。 */
export function recordedDrugAllergy(state: CaseState): RecordedDrugAllergy {
  const classIds = new Set<string>();
  const names = new Set<string>();
  for (const item of recordedAllergyItems(state)) {
    for (const entry of CLASSES) if (entry.allergy.test(item)) classIds.add(entry.id);
    for (const token of item.split(SPLIT)) {
      // 去掉前头的给药动词和后头的「过敏…」「后…」，剩下药名。
      const bare = token.replace(PUNCTUATION, "").replace(NAME_LEAD, "").replace(NAME_TAIL, "");
      const western = westernDrugNameIn(bare);
      if (western) names.add(western);
      // 匹配时两字要求完全相同、三字起才算包含，残余的「食物」「海鲜」对不上任何药名。
      if (bare.length >= 2) names.add(bare);
    }
  }
  return { classIds, names: [...names] };
}

function pharmacologyPaths(name: string): string[] {
  const western = westernDrugNameIn(name);
  if (!western) return [];
  const table = westernClassTable();
  return [...(table.byProduct[western] || []), ...(table.byGeneric[western] || [])].map((id) => table.classes[id] || "");
}

/** 候选药（名称、说明书成份、药理类别）是否命中本例的药物过敏。 */
export function medicineHitsDrugAllergy(medicine: { name?: unknown; type?: unknown }, allergy: RecordedDrugAllergy): boolean {
  if (allergy.classIds.size === 0 && allergy.names.length === 0) return false;
  const name = String(medicine.name || "").normalize("NFKC").replace(/\s+/gu, "");
  if (!name) return false;
  const parts = [name, ...(medicine.type === "西药" ? [] : patentMedicineRawIngredients(name))];
  const classes = CLASSES.filter((entry) => allergy.classIds.has(entry.id));
  if (parts.some((part) => classes.some((entry) => entry.drugName.test(part)))) return true;
  if (classes.length > 0 && parts.some((part) => pharmacologyPaths(part).some((path) => classes.some((entry) => entry.pharmacology.test(path))))) return true;
  return allergy.names.some((allergen) => {
    const core = nameCore(allergen);
    return parts.some((part) => {
      const other = nameCore(part);
      return (core.length >= 2 && other === core) || (core.length >= 3 && other.includes(core));
    });
  });
}
