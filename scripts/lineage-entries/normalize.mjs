import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";

export const root = fileURLToPath(new URL("../../", import.meta.url));
export const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
export const data = (file) => readJson(new URL(`../../src/data/${file}.json`, import.meta.url));
export const registry = (file) => readJson(new URL(`registry/${file}.json`, import.meta.url));
export const ts = createJiti(import.meta.url, {
  fsCache: false,
  alias: { "@": root + "src", "server-only": root + "node_modules/next/dist/compiled/server-only/empty.js" },
});
export const unique = (items) => [...new Set(items.filter(Boolean))];
export const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;

const fold = registry("quote-character-fold");
export function foldCharacters(text) {
  return [...text].map((char) => {
    const normalized = char.normalize("NFKC");
    return fold[char] ?? fold[normalized] ?? normalized;
  }).join("");
}

export function hanStream(text) {
  return foldCharacters(text.replace(/[^\p{Unified_Ideograph}〇\uF900-\uFAFF\u{2F800}-\u{2FA1F}]/gu, ""));
}

export function quoteStream(text) {
  // Keep decimal points, ratios and ranges between digits, matching the extraction check.
  const chars = [...text];
  return foldCharacters(chars.filter((char, i) => {
    if (/\s/u.test(char)) return false;
    return !/\p{P}/u.test(char) || (".．/／-－–".includes(char)
      && /\p{Nd}/u.test(chars[i - 1] ?? "") && /\p{Nd}/u.test(chars[i + 1] ?? ""));
  }).join(""));
}

const {
  originalFormulaFor, formulaCompilationReferences, executableFormulaCompilationReferences,
  identifyKnownFormulaNames, sameGovernedFormula,
} = ts("../../src/lib/tcm-formula-provenance.ts");
const { canonicalFormulaBook, originalFormulaNameKey } = ts("../../src/lib/formula-original-composition.ts");
const { resolveGovernedTcmHerbIdentity } = ts("../../src/lib/tcm-herb-identity.ts");
const { canonicalTcmDiseaseName, resolveTcmDiseaseName } = ts("../../src/lib/clinical-terminology.ts");
const catalog = data("tcm-formula-governed-catalog").entries.filter((row) => row.identityLockEligible);
const rowsByBook = new Map();
for (const row of catalog) {
  const book = canonicalFormulaBook(row.source);
  const rows = rowsByBook.get(book) ?? [];
  rows.push(row);
  rowsByBook.set(book, rows);
}

export { canonicalFormulaBook };
export const formulaKey = ({ name, book }) => JSON.stringify([name, canonicalFormulaBook(book)]);

const { replacements, bookTitles } = registry("name-spelling");
const knownBookTitles = new Set([...bookTitles, ...["works", "works-web"].flatMap((file) =>
  registry(file).works.map((work) => work.title))].map((name) => canonicalFormulaBook(foldCharacters(name))));
const ambiguousNames = new Set(["承气", "柴胡汤", "建中汤", "大小承气"]);
const referencesWithoutName = new Set(["本方", "前方", "原方", "上方", "此方"]);
const suffixes = ["汤", "丸", "散", "饮", "煎", "丹"];
const shortenedStems = new Map([["六君", "六君子"]]);
const catalogByName = new Map();
for (const row of catalog) {
  const name = foldCharacters(row.name);
  const rows = catalogByName.get(name) ?? [];
  rows.push(row);
  catalogByName.set(name, rows);
}

export function normalizeNameSpelling(written) {
  let name = foldCharacters(written).trim();
  for (const { from, to } of replacements) name = name.replaceAll(from, to);
  return name;
}

export function isNonFormula(written) {
  const name = normalizeNameSpelling(written);
  return !name || referencesWithoutName.has(name) || knownBookTitles.has(canonicalFormulaBook(name))
    || Boolean(resolveGovernedTcmHerbIdentity(name).canonicalName);
}

export function normalizeExtractedFormula(written, workBook, existing = new Map()) {
  const name = normalizeNameSpelling(written);
  if (ambiguousNames.has(name)) return { name, book: "", compilable: false };
  if (canonicalFormulaBook(workBook) === "时病论" && name.endsWith("法")) {
    return { name, book: "时病论", compilable: false, ...(written === name ? {} : { written: [written] }) };
  }
  const exact = normalizeFormula(name, workBook);
  const stems = unique([name, shortenedStems.get(name)]);
  const possibilities = /[汤丸散饮煎丹方膏法]$/u.test(name) || exact.catalogId || exact.name !== name
    ? [] : stems.flatMap((stem) => suffixes.map((suffix) => stem + suffix));
  const local = new Map();
  for (const full of possibilities) {
    for (const item of existing.get(full)?.values() ?? []) local.set(formulaKey(item), item);
  }
  const governed = possibilities.flatMap((full) => catalogByName.get(full) ?? []);
  let result = exact;
  if (local.size === 1) {
    const [candidate] = local.values();
    result = candidate;
  } else if (local.size > 1) {
    const fullNames = unique([...local.values()].map((candidate) => candidate.name));
    if (fullNames.length === 1) {
      const contextual = normalizeFormula(fullNames[0], workBook);
      if (local.has(formulaKey(contextual))) result = contextual;
    }
  } else if (!local.size && governed.length === 1) {
    const [row] = governed;
    result = normalizeFormula(row.name, workBook, row.source);
    if (!result.catalogId) result = exact;
  }
  return result.name === written ? result : { ...result, written: [written] };
}

const normalizedFormulas = new Map();
export function normalizeFormula(written, workBook, explicitBook = "") {
  const key = JSON.stringify([written, workBook, explicitBook]);
  if (normalizedFormulas.has(key)) return normalizedFormulas.get(key);
  const name = foldCharacters(written);
  const wantedBook = canonicalFormulaBook(foldCharacters(explicitBook || workBook));
  const original = wantedBook ? originalFormulaFor(name, { book: wantedBook }) : undefined;
  const reference = formulaCompilationReferences([original?.name ?? name])[0];
  const referenceBook = canonicalFormulaBook(reference?.source);
  const book = original ? canonicalFormulaBook(original.book) : explicitBook ? wantedBook : referenceBook;
  const rows = reference && book === referenceBook ? rowsByBook.get(book) ?? [] : [];
  const identityName = reference?.formulaName ?? name;
  const matching = rows.filter((row) => sameGovernedFormula(row.name, identityName));
  const row = matching.find((candidate) => candidate.name === identityName) ?? (matching.length === 1 ? matching[0] : undefined);
  const recognized = !original && !reference ? identifyKnownFormulaNames(name) : [];
  // Do not silently turn an unlisted combined or longer formula into a named constituent.
  const known = recognized.length === 1 && sameGovernedFormula(originalFormulaNameKey(name), recognized[0]) ? recognized[0] : "";
  const canonical = original?.name ?? row?.name ?? (reference && book === referenceBook ? identityName : known) ?? "";
  const resolvedName = canonical || written;
  const result = {
    name: resolvedName,
    book,
    ...(resolvedName !== written ? { written: [written] } : {}),
    ...(row ? { catalogId: row.id } : {}),
    compilable: Boolean(row && executableFormulaCompilationReferences([row.name]).length),
  };
  normalizedFormulas.set(key, result);
  return result;
}

export function normalizeHerb(written) {
  return resolveGovernedTcmHerbIdentity(normalizeNameSpelling(written)).canonicalName;
}

const emptyCase = { overview: { primarySyndrome: "" }, westernDiagnosis: { primary: { name: "" } } };
const textbookNames = new Set(data("tcm-textbook-disease-names").names);
export function normalizeDisease(written) {
  const folded = foldCharacters(written).trim();
  const canonical = canonicalTcmDiseaseName(folded, emptyCase);
  const identity = resolveTcmDiseaseName(folded);
  if (canonical && (canonical !== folded || textbookNames.has(folded)
    || (identity && identity.status !== "unverified"))) return canonical;
  return undefined;
}
