import indications from "../data/tcm-herb-application-indications.json" with { type: "json" };
import {
  NARROWER_THAN_GROUP_CANONICAL,
  NARROWER_TERM_SYNONYMS,
  negationGroundingEquivalents,
  POSITIVE_FACT_EQUIVALENT_GROUPS,
  recordMentionPolarityAt,
} from "./diagnosis-safety";
import { MEDICINE_CLINICAL_CONCEPTS } from "./medicine-clinical-concepts";
import { alignQuoteToSource, normalizedQuoteText } from "./source-quote-alignment";
import { resolveGovernedTcmHerbIdentity } from "./tcm-herb-identity";

export type HerbApplicationUse = {
  readonly pattern: string | null;
  readonly symptoms: readonly string[];
  readonly quote: string;
};

export type HerbApplicationEntry = {
  readonly entry: number;
  readonly heading: string;
  /** 教材【应用】段的起始行，与 applicationsLine 相同。 */
  readonly line: number;
  readonly uses: readonly HerbApplicationUse[];
};

const textbookEntries = new Map<string, readonly HerbApplicationEntry[]>(Object.entries(indications.herbs));
const aliases = new Map<string, readonly HerbApplicationEntry[] | null>();
for (const [name, entries] of textbookEntries) {
  const { canonicalName } = resolveGovernedTcmHerbIdentity(name);
  if (canonicalName && canonicalName !== name && !textbookEntries.has(canonicalName)) {
    aliases.set(canonicalName, aliases.has(canonicalName) ? null : entries);
  }
}

/** 教材证据查询。歧义药名须先由调用方解决身份。 */
export function herbApplicationUses(herbName: string): readonly HerbApplicationEntry[] {
  const { inputName, canonicalName, status } = resolveGovernedTcmHerbIdentity(herbName);
  if (status === "ambiguous" || status === "unique_mapping_requires_review") return [];
  return textbookEntries.get(inputName)
    ?? (canonicalName ? textbookEntries.get(canonicalName) ?? aliases.get(canonicalName) : undefined)
    ?? [];
}

// 在加减候选语境中沿用说明书检索的头晕/眩晕概念。只比较整词，
// 避免把检索表里其他用于召回的相关表现当作可互换的同义词。
const dizzinessConcept = MEDICINE_CLINICAL_CONCEPTS.find(({ key }) => key === "眩晕");
const dizzinessTerm = dizzinessConcept && new RegExp(`^(?:${dizzinessConcept.casePattern.source})$`, "u");
const atLeastTwoHan = /\p{Script=Han}.*\p{Script=Han}/u;

function containsFinding(source: string, term: string, bothPlain = false): boolean {
  if (!atLeastTwoHan.test(term)) return false;
  // 两边均为归一化不变的纯汉字时，无可折叠的字段、边界符或数字。
  // 原文和归一化文本都不包含该词即可排除。所有可能命中的位置仍要核对极性。
  if (bothPlain && !source.includes(term)) return false;
  const hit = alignQuoteToSource(term, source, {
    excludedAt: (text, at) => recordMentionPolarityAt(text, at) !== "affirmed",
  });
  return hit !== undefined && hit.status !== "latin_fuzzy";
}

const plain = (raw: string, normalized: string) => raw === normalized && /^\p{Script=Han}+$/u.test(raw);

// 跨查询只保留教材自身的条目与治理表的写法，不保存患者词、命中项或判断结果。
function prepareSymptom(symptom: string) {
  const term = normalizedQuoteText(symptom);
  const spellings = negationGroundingEquivalents(term).map(text => ({
    text, simple: plain(text, normalizedQuoteText(text)),
  }));
  const variants = Object.entries(NARROWER_TERM_SYNONYMS)
    .map(([narrower, synonyms]) => [narrower, ...synonyms]).filter(group => group.includes(term));
  return { symptom, term, simple: plain(symptom, term), spellings, variants };
}

function sameFinding(finding: string, normalizedFinding: string, simple: boolean, entry: ReturnType<typeof prepareSymptom>): boolean {
  const { symptom, term, spellings, variants } = entry;
  if (!term) return false;
  if (term === normalizedFinding) return true;
  if (dizzinessConcept && dizzinessTerm?.test(term)) {
    const dizziness = finding.match(dizzinessConcept.casePattern)?.[0];
    if (dizzinessTerm.test(normalizedFinding) || (dizziness && containsFinding(finding, dizziness))) return true;
  }
  if (spellings.some(s => s.text === normalizedFinding)) return true;
  if (variants.some(group => group.includes(normalizedFinding))) return true;
  if (spellings.some(s => containsFinding(finding, s.text, simple && s.simple))) return true;

  // 患者明确记录的下位表现可命中教材的上位表现。反向不能仅凭一般
  // 表现命中教材的部位、程度限定，例如用「头痛」匹配「偏头痛」。
  if (NARROWER_THAN_GROUP_CANONICAL.has(term)) return false;
  if (NARROWER_THAN_GROUP_CANONICAL.has(normalizedFinding) &&
      POSITIVE_FACT_EQUIVALENT_GROUPS.some((group) => group.includes(term) && group.includes(normalizedFinding))) {
    return true;
  }
  return containsFinding(symptom, normalizedFinding, entry.simple && simple);
}

const textbookSymptoms = new Map<string, ReturnType<typeof prepareSymptom>>();
/** 每次只处理一个表现，同一条教材症状在多味药、多种用法中仅比对一次。 */
export function usesForFinding(finding: string): (herbName: string) => readonly HerbApplicationUse[] {
  const normalizedFinding = normalizedQuoteText(finding);
  if (!normalizedFinding) return () => [];
  const simple = plain(finding, normalizedFinding);
  const matches = new Map<string, boolean>();
  const check = (symptom: string) => {
    const hit = matches.get(symptom);
    if (hit !== undefined) return hit;
    let entry = textbookSymptoms.get(symptom);
    if (!entry) {
      entry = prepareSymptom(symptom);
      textbookSymptoms.set(symptom, entry);
    }
    const ok = sameFinding(finding, normalizedFinding, simple, entry);
    matches.set(symptom, ok);
    return ok;
  };
  return herbName => herbApplicationUses(herbName).flatMap(({ uses }) =>
    uses.filter(({ symptoms }) => symptoms.some(check)));
}

/** finding 应为当前患者的单项肯定表现。返回教材原用例，证型适配与安全审查由调用方完成。 */
export function herbTreatsFinding(herbName: string, finding: string): readonly HerbApplicationUse[] {
  return usesForFinding(finding)(herbName);
}
