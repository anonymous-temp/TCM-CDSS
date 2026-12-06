import { canonicalFormulaBook, data, foldCharacters, normalizeFormula, quoteStream, registry, ts, unique } from "./normalize.mjs";

const { resolveGovernedTcmHerbIdentity } = ts("../../src/lib/tcm-herb-identity.ts");
const original = data("tcm-formula-original-compositions.source");
const catalog = new Map(data("tcm-formula-governed-catalog").entries.map((row) => [row.id, row]));
const equivalents = new Map(original.equivalentHerbNames.flatMap((group) => group.map((herb) => [herb, group[0]])));
const herbKey = (herb) => {
  const exact = resolveGovernedTcmHerbIdentity(herb).canonicalName ?? herb;
  return equivalents.get(exact) ?? exact;
};
const signature = (herbs) => JSON.stringify(unique(herbs.map(herbKey)).sort());
const qualified = registry("formula-chapters").families;
const key = (book, name) => JSON.stringify([book, name]);
const originalsByName = new Map();
for (const row of original.rows.filter((row) => row.ingredients?.length)) {
  const book = canonicalFormulaBook(row.book);
  for (const name of unique([row.name, ...(row.aliases ?? [])])) {
    const identity = key(book, name);
    if (!originalsByName.has(identity)) originalsByName.set(identity, []);
    originalsByName.get(identity).push(row);
  }
}
export const compositionAmbiguities = new Map([...originalsByName].filter(([, rows]) =>
  new Set(rows.map((row) => signature(row.ingredients.map((item) => item.herb)))).size > 1));

function chapterFormula(formula, book, variant, row, extra = {}) {
  const candidate = row && normalizeFormula(row.name, book, book);
  const catalogRow = catalog.get(candidate?.catalogId);
  const matches = catalogRow && signature(row.ingredients.map((item) => item.herb)) === signature(catalogRow.ingredients);
  if (matches) return { ...candidate, written: unique([...(formula.written ?? []), ...(candidate.written ?? [])]), variant, ...extra };
  // 空 book 沿用现行的仅参考约定；篇章与出处仍保留在条目里供核对。
  return { name: extra.displayName ?? row?.name ?? formula.name, book: "", sourceBook: book,
    written: formula.written, variant, compilable: false, ...(extra.unverified ? { unverifiedVariant: true } : {}) };
}

export function distinguishFormula(formula, source) {
  const book = canonicalFormulaBook(source.book ?? source.title);
  const names = unique([formula.name, ...(formula.written ?? [])]).map(foldCharacters);
  const family = qualified.find((group) => group.book === book &&
    [group.name, ...group.variants.map((variant) => variant.originalName)].some((name) => names.includes(name)));
  if (family) {
    const choice = family.variants.find((item) => (source.workId ?? source.work_id) === family.workId &&
      source.line >= item.first && source.line <= item.last);
    const row = choice?.originalName && original.rows.find((item) => item.book === book && item.name === choice.originalName
      && item.variant === choice.originalVariant);
    if (choice?.originalName && !row) throw new Error(`原方组成表缺少 ${choice.originalName} ${choice.originalVariant}`);
    return chapterFormula(formula, book, choice?.chapter ?? source.sec ?? "篇章待核", row, {
      ...(choice?.displayName ? { displayName: choice.displayName } : {}),
      ...(choice ? {} : { unverified: true }),
    });
  }
  const byName = compositionAmbiguities.get(key(formula.book, formula.name));
  if (!byName) return formula;
  const section = quoteStream(source.sec ?? "");
  const chapter = section && book === formula.book ? byName.filter((row) => {
    const label = quoteStream(row.volume?.split(/[·（]/u)[0] ?? row.variant ?? "");
    return label.length >= 2 && section.includes(label);
  }) : [];
  const row = chapter.length === 1 ? chapter[0] : undefined;
  return chapterFormula(formula, formula.book, row?.variant ?? row?.volume ?? (source.sec || "篇章待核"), row, { unverified: !row });
}
