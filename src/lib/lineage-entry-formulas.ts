import { boundedStringMemo } from "./pure-memo";
import indexJson from "../data/tcm-lineage-entry-formulas.json" with { type: "json" };
import type { ClinicalReasoningResultV2 } from "./diagnosis-types";
import { canonicalFormulaBook } from "./formula-original-composition";
import { lineageEntriesEnabled } from "./lineage-entry-policy";
import type { LineageEntryScope } from "./lineage-entry-types";
import { bookQualifiedFormulaName, formulaNameWithoutBook, sameGovernedFormula } from "./tcm-formula-provenance";

type FormulaKey = { name: string; book: string; catalogId?: string };
type IndexedFormula = FormulaKey & {
  entryIds: readonly string[];
  support: number;
  tier: "domain" | "case";
  curated: boolean;
};
type LineageFormulaIndex = { books: readonly string[]; formulas: readonly IndexedFormula[]; otherNames?: readonly string[] };

const INDEX = new Map(Object.entries(indexJson as Record<string, LineageFormulaIndex>));
const FORMULAS_BY_BOOK = new Map([...INDEX].map(([lineage, row]) => {
  const byBook = new Map<string, IndexedFormula[]>();
  for (const formula of row.formulas) {
    const book = canonicalFormulaBook(formula.book);
    const matches = byBook.get(book);
    if (matches) matches.push(formula);
    else byBook.set(book, [formula]);
  }
  return [lineage, byBook] as const;
}));
const BOOKS_BY_LINEAGE = new Map([...INDEX].map(([lineage, row]) => [lineage, new Set(row.books.map(canonicalFormulaBook))]));
const LINEAGE_BOOKS = new Set([...BOOKS_BY_LINEAGE.values()].flatMap((books) => [...books]));

/** 这本书是不是该派自己的著作（条目库登记的本派书目）。 */
export function lineageOwnsBook(lineage: string, book: string): boolean {
  return Boolean(BOOKS_BY_LINEAGE.get(lineage)?.has(canonicalFormulaBook(book)));
}

export function lineageEntryFormulaKeys(lineage: string): readonly IndexedFormula[] {
  return INDEX.get(lineage)?.formulas ?? [];
}

/** 该派条目库里出现过的全部方名（含目录对不上出处的原著写法）。只用于识别文字里点了哪首方，不用于锁方。 */
export function lineageEntryFormulaNames(lineage: string): readonly string[] {
  const row = INDEX.get(lineage);
  return row ? [...new Set([...row.formulas.map(({ name }) => name), ...(row.otherNames ?? [])])] : [];
}

export function lineageEntryFormulaMatch(lineage: string, formula: { name: string; book?: string }): IndexedFormula | undefined {
  // 派、方名、书三个写法决定结果，返回索引里的条目本身；没给书与给了空串含义不同，分开记。
  return lineageEntryFormulaMatchCached(JSON.stringify([lineage, formula.name, ...(formula.book === undefined ? [] : [formula.book])]));
}
const lineageEntryFormulaMatchCached = boundedStringMemo((key: string) => {
  const [lineage, name, ...book] = JSON.parse(key) as string[];
  return lineageEntryFormulaMatchUncached(lineage, { name, ...(book.length ? { book: book[0] } : {}) });
});

function lineageEntryFormulaMatchUncached(lineage: string, formula: { name: string; book?: string }): IndexedFormula | undefined {
  // 带书名的锁定写法（「润肠丸（《脾胃论》）」，第七十四轮）没单给书时按名里的书核对。
  const cited = canonicalFormulaBook(formula.name.match(/《([^》]{2,80})》/u)?.[1]);
  const book = canonicalFormulaBook(formula.book ?? cited);
  if (book && cited && book !== cited) return undefined;
  if (book) return FORMULAS_BY_BOOK.get(lineage)?.get(book)?.find((row) =>
    sameGovernedFormula(row.name, formulaNameWithoutBook(formula.name)) ||
    sameGovernedFormula(bookQualifiedFormulaName(row.name, book), bookQualifiedFormulaName(formula.name, book)));
  if (formula.book !== undefined) return undefined;
  const named = lineageEntryFormulaKeys(lineage).filter((row) => sameGovernedFormula(row.name, formula.name));
  return new Set(named.map((row) => canonicalFormulaBook(row.book))).size === 1 ? named[0] : undefined;
}

export function lineageHasFormulaEntry(lineage: string, formula: { name: string; book?: string }): boolean {
  return lineageEntryFormulaMatch(lineage, formula) !== undefined;
}

const VERIFIED_LINEAGE_PREFERENCE = Symbol("verifiedLineagePreference");

/** 只由验签入口在当前请求的工作副本上调用。该属性不进签名、缓存或输出。 */
export function bindVerifiedLineagePreference(reasoning: ClinicalReasoningResultV2, preference?: string): void {
  if (lineageEntriesEnabled() && preference && INDEX.has(preference)) {
    // 开方提示会复制辨证对象来去掉鉴别项，Symbol 随内存副本传递，JSON 序列化时忽略。
    Object.defineProperty(reasoning, VERIFIED_LINEAGE_PREFERENCE, { value: preference, enumerable: true });
  }
}

type LineageFormulaReasoning = {
  stage?: unknown;
  lineageAdaptation?: { lineageCode?: string; applicable?: string } | null;
  [VERIFIED_LINEAGE_PREFERENCE]?: string;
};

export function verifiedLineagePreference(reasoning: unknown): string | undefined {
  if (!lineageEntriesEnabled()) return undefined;
  return (reasoning as LineageFormulaReasoning | null | undefined)?.[VERIFIED_LINEAGE_PREFERENCE];
}

export type LineageEntryFormulaContext = { lineagePreference?: string; lineageEntryScope: LineageEntryScope };

/** M03 认本次方证范围，M04 认已验签的同派方向。两处都须由模型判断适用。 */
export function lineageEntrySupportsFormula(
  reasoning: unknown, formula: FormulaKey, context?: LineageEntryFormulaContext,
): boolean {
  if (!lineageEntriesEnabled()) return false;
  const snapshot = reasoning as LineageFormulaReasoning | null | undefined;
  const lineage = context ? context.lineagePreference : verifiedLineagePreference(snapshot);
  if (!lineage || lineage === "unrestricted" || snapshot?.stage !== "diagnose") return false;
  const adaptation = snapshot.lineageAdaptation;
  if (adaptation?.applicable !== "applicable" && adaptation?.applicable !== "partial") return false;
  if (!context) return adaptation.lineageCode === lineage && lineageHasFormulaEntry(lineage, formula);
  return INDEX.has(lineage) && context.lineageEntryScope.lineage === lineage &&
    context.lineageEntryScope.formulas.some((row) => lineageFormulaKeyMatches(row, formula));
}

export function lineageFormulaKeyMatches(row: FormulaKey, formula: FormulaKey): boolean {
  const book = canonicalFormulaBook(row.book);
  return Boolean(book) && book === canonicalFormulaBook(formula.book) &&
    (!row.catalogId || !formula.catalogId || row.catalogId === formula.catalogId) && sameGovernedFormula(row.name, formula.name);
}

/** 一首方可用整句的唯一书名；合方仅认紧邻该方的出处，归属不清时拒绝推断。 */
export function formulaBookInLineageDirection(direction: string, name: string, nameCount: number): string | undefined {
  const books = [...new Set([...direction.matchAll(/《([^》]+)》/gu)].map((match) => canonicalFormulaBook(match[1])))];
  if (books.length === 0) return undefined;
  if (nameCount === 1) return books.length === 1 ? books[0] : "";
  const escapedName = name.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const cited = [...direction.matchAll(new RegExp(`${escapedName}(?:加减|加味|化裁)?\\s*[（(]?《([^》]+)》`, "gu"))]
    .map((match) => canonicalFormulaBook(match[1]));
  return new Set(cited).size === 1 ? cited[0] : "";
}

export function lineageEntryLensBooks(sentence: string): string[] {
  if (!lineageEntriesEnabled()) return [];
  return [...sentence.matchAll(/《([^》]+)》/gu)].map((match) => canonicalFormulaBook(match[1])).filter((book) => LINEAGE_BOOKS.has(book));
}

// 各派共宗的书：两派以上都登记为本派著作的（《伤寒论》见经方与温病），以及仲景两书（各派都从它出发）。引这些书不算「别派的书」。
const BOOK_OWNER_COUNTS = new Map<string, number>();
for (const books of BOOKS_BY_LINEAGE.values()) for (const book of books) BOOK_OWNER_COUNTS.set(book, (BOOK_OWNER_COUNTS.get(book) ?? 0) + 1);
const SHARED_LINEAGE_BOOKS = new Set([...BOOK_OWNER_COUNTS].filter(([, count]) => count >= 2).map(([book]) => book)
  .concat(["伤寒论", "金匮要略", "金匮要略方论"].map(canonicalFormulaBook)));

/**
 * 视角句引的书是不是别派的书（选了某派时，整句写成了别派的视角要删）。没选流派（不限定）时一律不算：此前开关打开后，
 * 不限定请求里「从《伤寒论》六经看…」整句被删，违反「不限定时输出不变」（第七十四轮独立审查）。各派共宗的书也不算别派的。
 */
export function hasForeignLineageEntryLensBook(sentence: string, preference?: string): boolean {
  if (!preference || preference === "unrestricted") return false;
  const own = BOOKS_BY_LINEAGE.get(preference);
  return lineageEntryLensBooks(sentence).some((book) => !own?.has(book) && !SHARED_LINEAGE_BOOKS.has(book));
}
