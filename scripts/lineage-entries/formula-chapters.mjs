import { canonicalFormulaBook, data, foldCharacters, normalizeFormula, priorSpellingIdentity, quoteStream, registry, ts, unique } from "./normalize.mjs";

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

const { formulaInCommonTier } = ts("../../src/lib/tcm-formula-tier.ts");
const cited = registry("cited-compositions");
const works = new Map(["works", "works-web"].flatMap((file) => registry(file).works)
  .map((row) => [canonicalFormulaBook(row.title), row]));
const aliases = registry("formula-book-citations").aliases;
const approved = data("tcm-formula-lineage-affinity.source").schoolUsage.filter((row) =>
  ["evidence_approved", "clinician_approved"].includes(row.status));
const alternatives = new Map();
function indexComposition(name, herbs) {
  if (!alternatives.has(name)) alternatives.set(name, new Set());
  alternatives.get(name).add(signature(herbs));
}
for (const row of catalog.values()) indexComposition(row.name, row.ingredients);
for (const row of original.rows.filter((row) => row.ingredients?.length)) {
  for (const name of [row.name, ...(row.aliases ?? [])]) indexComposition(name, row.ingredients.map((i) => i.herb));
}
export function assessIdentity(formula, source) {
  const row = catalog.get(formula.catalogId);
  const book = canonicalFormulaBook(source.book ?? source.title);
  const names = unique([...(formula.written ?? []), formula.name]).map((s) => s.replace(/^《[^》]+》/u, ""));
  const local = cited.find((r) => r.book === book && names.includes(r.name)
    && (!r.range || (source.line >= r.range[0] && source.line <= r.range[1])));
  // 旧的释名有时只有书名、没有目录 ID，原文明载另一首时仍须撤回旧出处。
  if (!row && (!local || !formula.book || canonicalFormulaBook(formula.book) === book)) return { reason: "无目录", formula };
  const own = names.flatMap((name) => originalsByName.get(key(book, name)) ?? []);
  const ownSets = local ? [signature(local.herbs)] : own.map((r) => signature(r.ingredients.map((i) => i.herb)));
  const expected = row && signature(row.ingredients);
  const sameBook = canonicalFormulaBook(formula.book) === book || row?.source.includes(`《${book}》`);
  if (sameBook && !local) return { reason: "同书", formula };
  if (ownSets.includes(expected)) return { reason: "组成相符", formula, line: local?.line };
  let reason;
  // 原方表和目录可能分别写饮片、炮制或古名。只有校过的异方，或双方药味
  // 交并比不足六成时认定不同；其余近似写法不据此撤回既有身份。
  const similar = expected && ownSets.some((set) => {
    const a = JSON.parse(set), b = JSON.parse(expected);
    return a.filter((herb) => b.includes(herb)).length >= 0.6 * new Set([...a, ...b]).size;
  });
  if (ownSets.length && (local || !similar)) reason = "组成不符";
  else if (ownSets.length) reason = "组成近似，未核实";
  else if (approved.some((r) => canonicalFormulaBook(r.schoolBook) === book && names.includes(r.formulaName)
    && canonicalFormulaBook(r.source) === canonicalFormulaBook(formula.book)
    && r.evidence.some((e) => e.line === source.line && quoteStream(e.quote) === quoteStream(source.q ?? source.quote ?? "")))) reason = "登记引文";
  else if (names.every((name) => (alternatives.get(name)?.size ?? 0) < 2)) reason = "未见异方";
  else if (formula.written?.some((s) => {
    const citation = s.match(/^《([^》]+)》(.+)$/u);
    return citation && canonicalFormulaBook(aliases[citation[1]] ?? citation[1]) === canonicalFormulaBook(formula.book)
      && quoteStream(source.q ?? source.quote ?? "").includes(quoteStream(citation[1] + citation[2]));
  })) reason = "明引";
  else if (works.get(book)?.lineages.some((l) => works.get(canonicalFormulaBook(row.source))?.lineages.includes(l))) reason = "同派";
  else if (formulaInCommonTier(row)) reason = "常用层";
  else reason = "他书异方，未核实";
  if (reason !== "组成不符") return { reason, formula };
  const ownFormula = normalizeFormula(local?.name ?? names[0], book, book);
  const replacement = catalog.get(ownFormula.catalogId);
  if (replacement && canonicalFormulaBook(replacement.source) === book && ownSets.includes(signature(replacement.ingredients))) {
    return { reason, formula: ownFormula, line: local?.line };
  }
  return { reason, line: local?.line, formula: { name: local?.name ?? names[0], book: "", sourceBook: book,
    variant: source.sec || "原书所引", compilable: false, unverifiedVariant: true, written: formula.written } };
}

function chapterFormula(formula, book, variant, row, extra = {}) {
  const candidate = row && normalizeFormula(row.name, book, book);
  const catalogRow = catalog.get(candidate?.catalogId);
  const matches = catalogRow && signature(row.ingredients.map((item) => item.herb)) === signature(catalogRow.ingredients);
  if (matches) return { ...candidate, written: unique([...(formula.written ?? []), ...(candidate.written ?? [])]), variant, ...extra };
  // 空 book 沿用现行的仅参考约定；篇章与出处仍保留在条目里供核对。
  return { name: extra.displayName ?? row?.name ?? formula.name, book: "", sourceBook: book,
    written: formula.written, variant, compilable: false, ...(extra.unverified ? { unverifiedVariant: true } : {}) };
}

// 复读记录的键含订正前的方名。换目录身份不应抹掉已经审过的分支与禁忌。
const previousIdentity = new WeakMap();
export const evidenceIdentity = (formula) => priorSpellingIdentity(previousIdentity.get(formula) ?? formula);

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
    const resolved = chapterFormula(formula, book, choice?.chapter ?? source.sec ?? "篇章待核", row, {
      ...(choice?.displayName ? { displayName: choice.displayName } : {}),
      ...(choice ? {} : { unverified: true }),
    });
    return assessIdentity(resolved, source).formula;
  }
  const checked = assessIdentity(formula, source).formula;
  if (checked !== formula) {
    const linked = { ...checked };
    previousIdentity.set(linked, formula);
    return linked;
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
