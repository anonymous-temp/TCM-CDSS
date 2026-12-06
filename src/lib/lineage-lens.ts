// 只在选定流派且有条目可核时加载。查找使用原文、而非辨证生成的证名。
import type { LineageEntry, LineageEntryMatch, LineageEntryPosition } from "./lineage-entry-types";

type Passage = { book: string; line: number; quote: string; findings: string[] };
type Boundary = { context: string; evidence: Passage };
type LensRow = {
  id: string;
  concept: string;
  kind: string;
  aliases: string[];
  minFindings: number;
  criteria: Array<Passage & { id: string }>;
  necessaryPremises: Boundary[];
  opposingGroups: Boundary[];
};

export type LineageLens = {
  id: string;
  concept: string;
  kind: string;
  aliases: readonly string[];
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
const withoutLayout = (value: string) => value.replace(/\s+/gu, "");
let lensTable: Promise<ReadonlyMap<string, LineageLens[]>> | undefined;

export function loadLineageLenses(lineage: string): Promise<readonly LineageLens[]> {
  if (lineage === "unrestricted") return Promise.resolve([]);
  lensTable ??= import("../data/lineage-lens-criteria.source.json").then(({ default: data }) => {
    const referenceOnly = new Set(data.referenceOnlyCriteria);
    const opposing: Record<string, string[][]> = data.runtimeOpposingGroups;
    const premises: Record<string, string[][]> = data.runtimePremises;
    return new Map(Object.entries(data.schools).map(([code, rows]: [string, LensRow[]]) => [code, rows.map((row) => ({
      id: row.id, concept: row.concept, kind: row.kind, aliases: row.aliases, minFindings: row.minFindings,
      support: row.criteria.map((criterion) => ({
        ...criterion, findings: criterion.findings.map(withoutLayout), referenceOnly: referenceOnly.has(criterion.id),
      })),
      opposing: (opposing[row.id] ?? row.opposingGroups.flatMap(({ evidence }) => evidence.findings.map((sign) => [sign])))
        .map((group) => group.map(withoutLayout)),
      premises: (premises[row.id] ?? []).map((group) => group.map(withoutLayout)),
    }))]));
  });
  return lensTable.then((table) => table.get(lineage) ?? []);
}

function containsPassage(left: string, right: string): boolean {
  return Math.min(left.length, right.length) >= 8 && (left.includes(right) || right.includes(left));
}

export function lensesForPosition(
  entry: LineageEntry, position: LineageEntryPosition, lenses: readonly LineageLens[],
): LineageLens[] {
  if (entry.aspect !== "方证" || position.part !== "识证" || position.needsReread || ["相反", "例外", "引述"].includes(position.role)) return [];
  const quote = compactLineageText(position.branch ?? position.quote);
  const explicit = new Set([...(position.mech ?? []), ...position.when].map(compactLineageText));
  const matches = lenses.flatMap((lens) => {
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
