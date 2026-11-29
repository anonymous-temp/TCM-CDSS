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

function containsFinding(source: string, term: string): boolean {
  if (!atLeastTwoHan.test(term)) return false;
  const hit = alignQuoteToSource(term, source, {
    excludedAt: (text, at) => recordMentionPolarityAt(text, at) !== "affirmed",
  });
  return hit !== undefined && hit.status !== "latin_fuzzy";
}

function sameFinding(finding: string, normalizedFinding: string, symptom: string): boolean {
  const term = normalizedQuoteText(symptom);
  if (!term) return false;
  if (term === normalizedFinding) return true;
  if (dizzinessConcept && dizzinessTerm?.test(term)) {
    const dizziness = finding.match(dizzinessConcept.casePattern)?.[0];
    if (dizzinessTerm.test(normalizedFinding) || (dizziness && containsFinding(finding, dizziness))) return true;
  }

  const spellings = negationGroundingEquivalents(term);
  if (spellings.includes(normalizedFinding)) return true;
  for (const [narrowerTerm, synonyms] of Object.entries(NARROWER_TERM_SYNONYMS)) {
    const variants = [narrowerTerm, ...synonyms];
    if (variants.includes(term) && variants.includes(normalizedFinding)) return true;
  }
  if (spellings.some((spelling) => containsFinding(finding, spelling))) return true;

  // 患者明确记录的下位表现可命中教材的上位表现。反向不能仅凭一般
  // 表现命中教材的部位、程度限定，例如用「头痛」匹配「偏头痛」。
  if (NARROWER_THAN_GROUP_CANONICAL.has(term)) return false;
  if (NARROWER_THAN_GROUP_CANONICAL.has(normalizedFinding) &&
      POSITIVE_FACT_EQUIVALENT_GROUPS.some((group) => group.includes(term) && group.includes(normalizedFinding))) {
    return true;
  }
  return containsFinding(symptom, normalizedFinding);
}

/**
 * finding 应为当前患者的单项肯定表现。返回教材原用例，证型适配
 * 与安全审查由调用方完成。
 */
export function herbTreatsFinding(herbName: string, finding: string): readonly HerbApplicationUse[] {
  const normalizedFinding = normalizedQuoteText(finding);
  if (!normalizedFinding) return [];
  return herbApplicationUses(herbName).flatMap(({ uses }) =>
    uses.filter(({ symptoms }) => symptoms.some((symptom) => sameFinding(finding, normalizedFinding, symptom))));
}
