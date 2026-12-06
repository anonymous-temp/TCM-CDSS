// 只在选定流派且有条目可核时加载。查找使用原文、而非辨证生成的证名。
import type { LineageEntry, LineageEntryMatch, LineageEntryPosition } from "./lineage-entry-types";
import { textbookDiseaseIdentity, textbookDiseaseNamesForCase } from "./tcm-textbook-syndromes";
import recallLexicon from "../data/lineage-entry-recall-lexicon.source.json" with { type: "json" };

type Passage = { book: string; section?: string; line: number; quote: string; findings: string[] };
type Boundary = { context: string; evidence: Passage };
type LensRow = {
  id: string;
  concept: string;
  kind: string;
  aliases: string[];
  sections?: string[];
  minFindings: number;
  criteria: Array<Passage & { id?: string }>;
  necessaryPremises: Boundary[];
  opposingGroups: Boundary[];
};

export type LineageLens = {
  id: string;
  concept: string;
  kind: string;
  aliases: readonly string[];
  sections?: readonly string[];
  minFindings: number;
  support: Array<Passage & { id: string; referenceOnly: boolean }>;
  opposing: string[][];
  premises: string[][];
};

export type LineageLensReading = {
  position: number;
  concept: string;
  book: string;
  line: number;
  matched: LineageEntryMatch[];
  conflicts: LineageEntryMatch[];
  supports: boolean;
};

export const compactLineageText = (text: string) => text.normalize("NFKC").replace(/[\s\p{P}]+/gu, "");
// 条件词头尾闭集在 lineage-entry-recall-lexicon.source.json。
const CONDITION_AFFIX = new RegExp(
  `^(?:${recallLexicon.conditionPrefixes.join("|")})|(?:${recallLexicon.conditionSuffixes.join("|")})$`, "gu");
export const lineageConditionKey = (text: string) => compactLineageText(text).replace(CONDITION_AFFIX, "");
const alternation = (words: readonly string[]) => words.join("|");
const CLAUSE_DISEASE_LEAD = new RegExp(`^(?:${alternation(recallLexicon.clauseDiseaseLeads)})`, "u");
const CLAUSE_DISEASE_END = new RegExp(alternation(recallLexicon.clauseDiseaseEnds), "u");
// 「X者」与「若X则/当/宜/可用」两种条件分句。
const CONDITION_ZHE = new RegExp(`(?:^|${recallLexicon.conditionPrefixes[0]})([^${recallLexicon.conditionPrefixes[0]}${recallLexicon.conditionSuffixes.join("")}]+)(?:${alternation(recallLexicon.conditionSuffixes)})`, "u");
const CONDITION_RUO = new RegExp(`^${recallLexicon.conditionPrefixes[0]}(.+?)(?:${alternation(recallLexicon.conditionClauseEnds)}|$)`, "u");
const withoutLayout = (value: string) => value.replace(/\s+/gu, "");
let lensTable: Promise<ReadonlyMap<string, LineageLens[]>> | undefined;
let textbookNames: Set<string> | undefined;

export type DescriptionLink = {
  disease?: LineageLens;
  diseaseNames: string[];
  source: "dz" | "section";
  patterns: LineageLens[];
  conditions: string[];
};

const isDescription = ({ kind }: LineageLens) => kind === "disease" || kind === "pattern";

export function compileLineageLensRows(
  rows: readonly LensRow[], referenceOnly: ReadonlySet<string> = new Set(),
  opposing: Record<string, string[][]> = {}, premises: Record<string, string[][]> = {},
): LineageLens[] {
  return rows.map((row) => {
    const { id, concept, kind, aliases, sections, minFindings } = row;
    const description = kind === "disease" || kind === "pattern";
    const groups = row.opposingGroups.flatMap(({ evidence: { findings } }) =>
      description ? (findings.length ? [findings] : []) : findings.map((sign) => [sign]));
    const required = description ? row.necessaryPremises.flatMap(({ evidence: { findings } }) =>
      findings.length ? findings.map((sign) => [sign]) : [[]]) : [];
    return {
      id, concept, kind, aliases, minFindings, ...(sections ? { sections } : {}),
      support: row.criteria.map((criterion, i) => ({
        ...criterion, id: criterion.id ?? `${id}:${i + 1}`, findings: criterion.findings.map(withoutLayout),
        referenceOnly: criterion.id !== undefined && referenceOnly.has(criterion.id),
      })),
      opposing: (opposing[id] ?? groups).map((group) => group.map(withoutLayout)),
      premises: (premises[id] ?? required).map((group) => group.map(withoutLayout)),
    };
  });
}

export function loadLineageLenses(lineage: string): Promise<readonly LineageLens[]> {
  if (lineage === "unrestricted") return Promise.resolve([]);
  lensTable ??= import("../data/lineage-lens-criteria.source.json").then(({ default: data }) => {
    const referenceOnly = new Set(data.referenceOnlyCriteria);
    const opposing: Record<string, string[][]> = data.runtimeOpposingGroups;
    const premises: Record<string, string[][]> = data.runtimePremises;
    return new Map(Object.entries(data.schools).map(([code, rows]: [string, LensRow[]]) =>
      [code, compileLineageLensRows(rows, referenceOnly, opposing, premises)]));
  });
  return lensTable.then((table) => table.get(lineage) ?? []);
}

function containsPassage(left: string, right: string): boolean {
  return Math.min(left.length, right.length) >= 8 && (left.includes(right) || right.includes(left));
}

function canSupportRecognition(entry: LineageEntry, position: LineageEntryPosition): boolean {
  return entry.aspect === "方证" && position.part === "识证" && !position.needsReread
    && !["相反", "例外", "引述"].includes(position.role);
}

export function descriptionsForPosition(
  entry: LineageEntry, position: LineageEntryPosition, lenses: readonly LineageLens[],
): DescriptionLink | undefined {
  if (position.signs.length || !canSupportRecognition(entry, position)) return undefined;
  const diseases = lenses.filter(({ kind }) => kind === "disease");
  const explicit = (position.dz ?? []).map(compactLineageText).filter(Boolean);
  const aliases = (lens: LineageLens) => [lens.concept, ...lens.aliases].map(compactLineageText).filter(Boolean);
  const branch = position.branch ?? position.quote;
  const quote = compactLineageText(branch);
  const clauses = branch.split(/[，,、。；;：:！？\n]/u).map(compactLineageText);
  const candidates = diseases.filter((lens) => explicit.length
    ? explicit.every((name) => aliases(lens).includes(name))
    : lens.sections?.includes(position.sec));
  if (candidates.length > 1 || (!candidates.length && explicit.length !== 1)) return undefined;
  const [disease] = candidates;
  const diseaseNames = disease ? [disease.concept, ...disease.aliases] : explicit;
  const ownNames = diseaseNames.map(compactLineageText);
  if (!explicit.length) {
    // 篇名只承接本篇之病。条目级病名只能用于否决，且须在本支原文出现。
    const otherNames = [...entry.diseases.map(compactLineageText), ...diseases.filter((lens) => lens !== disease).flatMap(aliases)]
      .filter((name) => name.length >= 2 && !ownNames.includes(name));
    const remainder = ownNames.sort((a, b) => b.length - a.length).reduce((text, name) => text.replaceAll(name, " "), quote);
    if (otherNames.some((name) => remainder.includes(name))) return undefined;
    textbookNames ??= new Set([...textbookDiseaseNamesForCase({}), ...textbookDiseaseNamesForCase({ ageYears: 10 })]);
    const ownIdentities = new Set(ownNames.map((name) => textbookDiseaseIdentity(name)));
    if (clauses.some((clause) => {
      const name = lineageConditionKey(clause.replace(CLAUSE_DISEASE_LEAD, "").split(CLAUSE_DISEASE_END, 1)[0]);
      return textbookNames!.has(name) && !ownIdentities.has(textbookDiseaseIdentity(name));
    })) return undefined;
  }
  const conditions = [...new Set(clauses.flatMap((clause) => {
    const phrase = clause.match(CONDITION_ZHE)?.[1] ?? clause.match(CONDITION_RUO)?.[1];
    const condition = phrase && lineageConditionKey(phrase);
    return condition && !ownNames.includes(condition) ? [condition] : [];
  }))];
  const qualifiers = [...position.when, ...(position.mech ?? []), ...conditions].map(lineageConditionKey);
  const patterns = lenses.filter((lens) => lens.kind === "pattern" && aliases(lens).some((alias) => qualifiers.includes(alias)));
  // 多个概念命中同一词面时，原文不足以选定含义。
  if (qualifiers.some((name) => patterns.filter((lens) => aliases(lens).includes(name)).length > 1)) return undefined;
  if (!disease && !patterns.length) return undefined;
  return { disease, diseaseNames, source: explicit.length ? "dz" : "section", patterns, conditions };
}

export function lensesForPosition(
  entry: LineageEntry, position: LineageEntryPosition, lenses: readonly LineageLens[],
): LineageLens[] {
  if (!canSupportRecognition(entry, position)) return [];
  const quote = compactLineageText(position.branch ?? position.quote);
  const explicit = new Set([...(position.mech ?? []), ...position.when].map(compactLineageText));
  const matches = lenses.flatMap((lens) => {
    if (isDescription(lens)) return [];
    const samePassage = lens.support.filter(({ book, quote: source }) =>
      book === position.book && containsPassage(quote, compactLineageText(source)));
    const aliases = lens.aliases.map(compactLineageText);
    const named = aliases.filter((alias) => explicit.has(alias));
    const written = named.length ? named : aliases.filter((alias) => alias.length >= 2 && quote.includes(alias));
    if (!written.length) return [];
    return [{ lens, samePassage, named: named.length > 0, longest: Math.max(...written.map((alias) => alias.length)) }];
  });
  // 同一词面（太阳病等）可指向不同分支。只有词面独立识别该概念，或同书同段，才可借该分支表现。
  const relevant = matches.some(({ named }) => named) ? matches.filter(({ named }) => named) : matches;
  const linked = relevant.filter(({ samePassage }) => samePassage.length);
  const selected = linked.length ? linked : relevant.filter(({ longest }) => longest === Math.max(...relevant.map((item) => item.longest)));
  return selected.map(({ lens, samePassage }) => ({
      ...lens,
      support: samePassage.length ? samePassage : lens.support.map((branch) => ({
        ...branch,
        referenceOnly: branch.referenceOnly || lens.kind === "premise" || lens.kind === "stage"
          || selected.length > 1
          // 分病型的概念只借用同出处的该支，勿把另一个病的表现移到当前方证。
          || lens.support.some((item) => item.book !== position.book || item.referenceOnly),
      })),
    }));
}

// 概念内各判断独立使用原话。复合脉舌、同义表现、同段或包含关系的一条原话都只能占一次。
export function distinctLensMatches(
  pairs: readonly LineageEntryMatch[], equivalents: (sign: string) => readonly string[], record = "",
): LineageEntryMatch[] {
  const used: Array<{ quote: string; words: Set<string>; from: number; to: number }> = [];
  return [...pairs].sort((a, b) => a.recordQuote.length - b.recordQuote.length).filter(({ sign, recordQuote }) => {
    const quote = compactLineageText(recordQuote);
    const words = new Set(equivalents(sign).map(compactLineageText));
    const from = record.indexOf(recordQuote);
    const to = from + recordQuote.length;
    if (!quote || used.some((item) => item.quote.includes(quote) || quote.includes(item.quote)
      || (from >= 0 && item.from >= 0 && from < item.to && item.from < to)
      || [...words].some((word) => item.words.has(word)))) return false;
    used.push({ quote, words, from, to });
    return true;
  });
}
