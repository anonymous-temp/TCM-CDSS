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

// 古籍录文的转写订正（src/data/classical-text-transcription-fixes.source.json）：语料繁转简时按台湾/香港词组表把「脚气」换成了
// 「香港脚」，再经国标病名别名归一成「脚湿气」（足癣）。条目的文字与病名都先按此表订正；逐字核对仍拿原卡片对原录文。
// 与原典证据索引共用 src/lib/classical-text-transcription.ts 的同一个函数。
export const fixTranscription = ts("../../src/lib/classical-text-transcription.ts").fixClassicalTranscription;
const textFields = ["sec", "q", "st", "sum", "res"];
const listFields = ["pre", "dz", "pt", "sx", "neg", "mt", "act", "cond", "exc"];
const views = new WeakMap();
/** 卡片（或医案）按转写订正表订正后的文字视图；原卡片不改（逐字核对与原文偏移仍用原值）。 */
export function transcriptionView(card) {
  if (views.has(card)) return views.get(card);
  const view = { ...card };
  for (const field of textFields) if (typeof card[field] === "string") view[field] = fixTranscription(card[field]);
  for (const field of listFields) if (Array.isArray(card[field])) view[field] = card[field].map(fixTranscription);
  views.set(card, view);
  return view;
}
/** 条目里给人看的引文：去掉录文的折行（原书一句话被硬换行切开）和语料的格式标记（「属性：」、反斜杠 x）。 */
export function displayQuote(text) {
  return String(text ?? "").replace(/\\x/gu, "").replace(/^\s*属性[：:]\s*/u, "").replace(/[ \t]*\n[ \t]*/gu, "").trim();
}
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
  bookQualifiedFormulaName, identifyKnownFormulaNames, sameGovernedFormula, governedFormulaCompilationRowInBook,
} = ts("../../src/lib/tcm-formula-provenance.ts");
const { canonicalFormulaBook, originalFormulaNameKey, originalFormulasNamed } = ts("../../src/lib/formula-original-composition.ts");
const { resolveGovernedTcmHerbIdentity } = ts("../../src/lib/tcm-herb-identity.ts");
const { canonicalTcmDiseaseName, resolveTcmDiseaseName } = ts("../../src/lib/clinical-terminology.ts");
const catalog = data("tcm-formula-governed-catalog").entries.filter((row) => row.identityLockEligible);
const rowsByBook = new Map();
const catalogById = new Map(catalog.map((row) => [row.id, row]));
for (const row of catalog) {
  const book = canonicalFormulaBook(row.source);
  const rows = rowsByBook.get(book) ?? [];
  rows.push(row);
  rowsByBook.set(book, rows);
}

export { canonicalFormulaBook };
export const formulaKey = ({ name, book, sourceBook, variant }) =>
  JSON.stringify(variant ? [name, canonicalFormulaBook(sourceBook || book), variant] : [name, canonicalFormulaBook(book)]);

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
  const bare = name.replace(/^《[^》]+》/u, "");
  return /^《[^》]+》(?:方)?$/u.test(name) || bare.length <= 1 || /^.[汤丸散]$/u.test(bare) || referencesWithoutName.has(name) || knownBookTitles.has(canonicalFormulaBook(name))
    || Boolean(normalizeHerb(bare));
}

export function unbracketedFormulaCitation(quote, written) {
  return unbracketed.find((alias) => [...alias].some((char) => quote.includes(char)) &&
    quoteStream(quote).includes(quoteStream(alias) + quoteStream(written)));
}

// 只用于条目库，不把书内的简称或异写写入共享目录。校对记录仍用订正前的身份回查。
const bookSpellings = new Map();
const priorSpellings = new WeakMap();
export const priorSpellingIdentity = (formula) => priorSpellings.get(formula) ?? formula;
const spellingKey = (book, written) => JSON.stringify([canonicalFormulaBook(book), normalizeNameSpelling(written)]);
for (const { written, extracted, aliasBooks, target } of registry("formula-book-spellings")) {
  const book = canonicalFormulaBook(target.book);
  const row = rowsByBook.get(book)?.find((candidate) => candidate.name === target.name);
  const resolved = governedFormulaCompilationRowInBook(target.name, book);
  const [reference] = executableFormulaCompilationReferences([bookQualifiedFormulaName(target.name, book)]);
  if (!row || resolved?.id !== row.id || !reference) {
    throw new Error(`方名异写未对到可编译的目录方：${written} → ${target.name}《${book}》`);
  }
  const identity = { name: row.name, book, catalogId: row.id, compilable: true };
  for (const source of aliasBooks) {
    for (const spelling of unique([written, extracted])) {
      const key = spellingKey(source, spelling);
      if (bookSpellings.has(key)) throw new Error(`同书方名异写重复登记：${source} ${spelling}`);
      bookSpellings.set(key, identity);
    }
  }
}

export function normalizeExtractedFormula(written, workBook, existing = new Map()) {
  const prior = normalizeUnregisteredFormula(written, workBook, existing);
  const registered = bookSpellings.get(spellingKey(workBook, written));
  if (!registered) return prior;
  const result = { ...registered, written: unique([written, ...(prior.written ?? [])]) };
  priorSpellings.set(result, prior);
  return result;
}

function normalizeUnregisteredFormula(written, workBook, existing) {
  const name = normalizeNameSpelling(written);
  if (ambiguousNames.has(name)) return { name, book: "", compilable: false };
  if (canonicalFormulaBook(workBook) === "时病论" && name.endsWith("法")) {
    return { name, book: "时病论", compilable: false, ...(written === name ? {} : { written: [written] }) };
  }
  const cited = name.match(/^《([^》]+)》(.+)$/u);
  if (cited) {
    const book = canonicalFormulaBook(citationAliases[cited[1]] ?? cited[1]);
    const bare = cited[2].trim();
    if (!registeredCitationBooks.has(book) || formulaBookIsLater(book, workBook)) {
      return { name, book: "", compilable: false };
    }
    const resolved = normalizeFormula(bare, workBook, book);
    const prefixed = resolved.catalogId ? resolved : normalizeFormula(name, workBook, book);
    const exact = [resolved, prefixed].find((item) => {
      if (!item.catalogId || item.book !== book) return false;
      const original = originalFormulasNamed(bare, book).find((row) => canonicalFormulaBook(row.book) === book);
      if (!original?.herbs.length) return true;
      const row = (rowsByBook.get(book) ?? []).find((entry) => entry.id === item.catalogId);
      if (!row) return false;
      if (!unbracketed.includes(cited[1])) return sameComposition(original.herbs.map(({ herb }) => herb), row.ingredients);
      const documented = unique(original.herbs.map(({ herb }) => herbIdentity(herb))).sort(compare);
      const governed = unique(row.ingredients.map(herbIdentity)).sort(compare);
      return JSON.stringify(documented) === JSON.stringify(governed);
    });
    return { ...(exact ?? { name: bare, book, compilable: false }), written: unique([written, ...(exact?.written ?? [])]) };
  }
  const exact = normalizeFormula(name, workBook);
  const stems = unique([name, shortenedStems.get(name)]);
  const possibilities = /[汤丸散饮煎丹方膏法]$/u.test(name) || exact.catalogId || exact.name !== name
    ? [] : stems.flatMap((stem) => suffixes.map((suffix) => stem + suffix));
  const local = new Map();
  for (const full of possibilities) {
    for (const item of existing.get(full)?.values() ?? []) {
      // 同一流派的方名索引跨越多部书：简称只能补成该书成书时已经可引的方。
      if (!formulaBookIsLater(item.book, workBook)) local.set(formulaKey(item), item);
    }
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
    result = normalizeFormula(row.name, workBook, row.source, { allowBookRow: false });
    if (!result.catalogId || formulaBookIsLater(result.book, workBook)) result = exact;
  }
  return result.name === written ? result : { ...result, written: [written] };
}

// 书目登记的成书先后、作者与所属流派，用来判「这部书引得到那首方吗」。
const worksByBook = new Map(["works", "works-web"].flatMap((file) => registry(file).works)
  .map((work) => [canonicalFormulaBook(foldCharacters(work.title)), work]));
// 目录常作出处、未收入条目库的后出方书的年代（第七十四轮）。只用于一种情形：早出书的这首方目录另有一条（东垣润肠丸），
// 而目录按名给的是这些后出书的同名方。这些书多是汇编（《医方集解》重刊前人方），其余情形照旧按目录身份。
const laterBookEras = new Map(registry("book-eras").works.map((work) => [canonicalFormulaBook(foldCharacters(work.title)), work.era_rank]));
const { aliases: citationAliases, works: citationWorks, unbracketed } = registry("formula-book-citations");
for (const work of citationWorks) laterBookEras.set(work.title, work.era_rank);
const registeredCitationBooks = new Set([...worksByBook.keys(), ...laterBookEras.keys(), ...rowsByBook.keys(),
  ...Object.values(data("tcm-formula-original-compositions.source").bookAliases)].filter(Boolean));

// 注本所宗原典：后世伤寒/金匮注本在无明确引书时，先核所宗原典是否本有该方（避免被后世同名目录方劫持如温经汤/猪苓散/桃仁承气汤）。
const COMMENTARY_PARENT_BOOK = new Map([
  ["金匮要略心典", "金匮要略"],
  ["金匮悬解", "金匮要略"],
  ["金匮翼", "金匮要略"],
  ["尚论篇", "伤寒论"],
  ["伤寒来苏集", "伤寒论"],
  ["伤寒附翼", "伤寒论"],
  ["伤寒论类方", "伤寒论"],
  ["伤寒贯珠集", "伤寒论"],
  ["伤寒恒论", "伤寒论"],
  ["伤寒说意", "伤寒论"],
  ["伤寒悬解", "伤寒论"],
  ["经方实验录", "伤寒论"],
]);

function eraOfBook(bookTitle) {
  const canonical = canonicalFormulaBook(foldCharacters(bookTitle));
  return worksByBook.get(canonical)?.era_rank ?? laterBookEras.get(canonical);
}

function sameAuthorOrSchool(workA, workB) {
  if (!workA || !workB) return false;
  if (workA.author && workA.author === workB.author) return true;
  return (workA.lineages || []).some((code) => (workB.lineages || []).includes(code));
}

function formulaBookIsLater(sourceBook, citingBook) {
  const source = canonicalFormulaBook(foldCharacters(sourceBook));
  const citing = canonicalFormulaBook(foldCharacters(citingBook));
  const citingEra = worksByBook.get(citing)?.era_rank ?? laterBookEras.get(citing);
  const sourceEra = worksByBook.get(source)?.era_rank ?? laterBookEras.get(source);
  return citingEra !== undefined && sourceEra !== undefined && sourceEra > citingEra;
}
const herbIdentity = (name) => resolveGovernedTcmHerbIdentity(name).canonicalName ?? name;
/** 两张组成是不是同一首方：较小一方有六成药味相同（与同名异方的判法一致）。 */
function sameComposition(left, right) {
  const a = unique(left.map(herbIdentity)), b = new Set(right.map(herbIdentity));
  if (!a.length || !b.size) return false;
  return a.filter((herb) => b.has(herb)).length / Math.min(a.length, b.size) >= 0.6;
}

/**
 * 早出的书引不到后出之书的方（第七十三轮）。目录按裸方名只给一个出处，书里只写方名时此前一律取它：元代《卫生宝鉴》、
 * 明代丹溪与景岳诸书、清代《温病条辨》所说的「清暑益气汤」（东垣方）都被记成 1852 年《温热经纬》的王氏方，
 * 《金匮要略心典》的「桂枝龙骨牡蛎汤」被记成 1869 年《医理真传》含附子的郑氏方——该派条文会锁到另一首方上。
 * 引用者与目录出处书都在书目里、且出处书晚于引用者时：
 *  · 原方组成表里这个方名另有不晚于引用者的条目、组成与目录那首不同（同名异方）→ 取那一条（几条对不上同一个目录身份时不取）；
 *  · 没有这样的条目，而出处书与引用者同一作者或同属一派（《金匮钩玄》的保和丸记在后出的《丹溪心法》名下，是同一首方）→ 照旧；
 *  · 其余不认目录身份，出处留空（与目录没有的原著方名同样处理：只供查阅，不参与锁方）。
 * 返回 undefined 表示照旧。
 */
function identityWhenSourceBookIsLater(name, workBook, reference, referenceBook) {
  const citing = worksByBook.get(canonicalFormulaBook(foldCharacters(workBook)));
  const source = worksByBook.get(referenceBook);
  const sourceEra = eraOfBook(referenceBook);
  if (!citing || sourceEra === undefined || sourceEra <= citing.era_rank) return undefined;
  const earlierAll = originalFormulasNamed(name, undefined, true).filter((row) => {
    const book = canonicalFormulaBook(row.book);
    if (book === referenceBook) return false;
    const rowWork = worksByBook.get(book);
    const era = eraOfBook(book);
    // 同一作者的著作（如李杲《东垣试效方》1266 与《兰室秘藏》1276）不受后书 10 年出版差限制。
    if (citing.author && rowWork?.author === citing.author) return true;
    return era !== undefined && era <= citing.era_rank;
  });
  const resolveLink = (row) => normalizeFormula(row.name, workBook, row.book);
  const dedupeLinked = (rows) => [...new Map(rows.map(resolveLink)
    .filter((item) => item.catalogId).map((item) => [item.catalogId, item])).values()];
  // 优先过滤与引用者同作者/同流派的更早（或同作者）原典，再看全量唯一命中（解决稀涎散/胃风汤/独活汤/人参益胃汤/大顺散）。
  const schoolMatched = earlierAll.filter((row) => sameAuthorOrSchool(citing, worksByBook.get(canonicalFormulaBook(row.book))));
  const schoolLinked = dedupeLinked(schoolMatched);
  const linked = schoolLinked.length === 1 ? schoolLinked : dedupeLinked(earlierAll);
  if (linked.length === 1) {
    // 目录条目名是限定写法时条目仍用方名本身，与该书自己的条目合成同一条。
    return linked[0].name.replace(/〔[^〕]*〕$/u, "") === name ? { ...linked[0], name, written: undefined } : linked[0];
  }
  if (!source) return undefined;
  const earlier = earlierAll.filter((row) => !sameComposition(row.herbs.map(({ herb }) => herb), reference.ingredients ?? []));
  if (earlier.length) {
    const identities = [...new Map(earlier.map((row) => normalizeFormula(row.name, workBook, row.book))
      .map((item) => [formulaKey(item), item])).values()];
    const linkedEarlier = identities.filter((item) => item.catalogId);
    if (new Set(linkedEarlier.map((item) => item.catalogId)).size === 1) return linkedEarlier[0];
    if (identities.length === 1) return identities[0];
    return { name, book: "", compilable: false };
  }
  const sameSchool = citing.author === source.author || source.lineages.some((code) => citing.lineages.includes(code));
  return sameSchool ? undefined : { name, book: "", compilable: false };
}

const normalizedFormulas = new Map();
export function normalizeFormula(written, workBook, explicitBook = "", { allowBookRow = true } = {}) {
  const key = JSON.stringify([written, workBook, explicitBook, allowBookRow]);
  if (normalizedFormulas.has(key)) return normalizedFormulas.get(key);
  const name = foldCharacters(written);
  const wantedBook = canonicalFormulaBook(foldCharacters(explicitBook || workBook));
  const primaryOriginal = wantedBook ? originalFormulaFor(`${name}（《${wantedBook}》）`) : undefined;
  // 同书各有原方及目录身份时，散剂与丸剂的书内别称不能盖过原写的剂型（如二妙散与二妙丸）。
  const writtenForm = name.at(-1);
  const aliasForm = primaryOriginal?.name.at(-1);
  const conflictingForm = (writtenForm === "散" && aliasForm === "丸") || (writtenForm === "丸" && aliasForm === "散");
  const exactInBook = conflictingForm && rowsByBook.get(wantedBook)?.some((row) => row.name === name)
    ? originalFormulasNamed(name, wantedBook).find((row) => row.name === name && row.book === wantedBook && !row.variant)
    : undefined;
  let original = exactInBook ?? primaryOriginal;
  if (!original && !explicitBook && allowBookRow) {
    const parentBook = COMMENTARY_PARENT_BOOK.get(wantedBook);
    if (parentBook) {
      const parentOriginal = originalFormulasNamed(name, parentBook, true)
        .find((row) => canonicalFormulaBook(row.book) === parentBook);
      if (parentOriginal && governedFormulaCompilationRowInBook(parentOriginal.name, parentBook)) {
        original = parentOriginal;
      }
    }
  }
  const scopedRow = allowBookRow && wantedBook && governedFormulaCompilationRowInBook(original?.name ?? name, wantedBook);
  const citedRow = scopedRow && catalogById.get(scopedRow.id);
  const rowInScope = citedRow?.scope === "lineage" ? citedRow : undefined;
  const defaultName = original?.name ?? name;
  const bareReference = formulaCompilationReferences([defaultName])[0];
  // 原著未写出处且裸名已从共享目录撤出时，只接受唯一同名目录行，明取其书，再走原有年代核对。
  // 书内方优先，另书同名与简称仍由原有辨析逻辑处理。
  const exactRows = (catalogByName.get(defaultName) ?? []).filter((row) => row.scope === "lineage");
  const fallbackRow = !bareReference && allowBookRow && !explicitBook && exactRows.length === 1 ? exactRows[0] : undefined;
  const reference = bareReference ?? (fallbackRow && formulaCompilationReferences([
    bookQualifiedFormulaName(fallbackRow.name, fallbackRow.source),
  ])[0]);
  const referenceBook = canonicalFormulaBook(reference?.source);
  if (!rowInScope && !original && !explicitBook && reference && referenceBook) {
    const replaced = identityWhenSourceBookIsLater(name, workBook, reference, referenceBook);
    if (replaced) {
      const result = replaced.name === written ? replaced
        : { ...replaced, written: unique([...(replaced.written ?? []), written]) };
      normalizedFormulas.set(key, result);
      return result;
    }
  }
  const book = original ? canonicalFormulaBook(original.book) : explicitBook ? wantedBook : referenceBook;
  const rows = reference && book === referenceBook ? rowsByBook.get(book) ?? [] : [];
  const identityName = reference?.formulaName ?? name;
  const matching = rows.filter((row) => sameGovernedFormula(row.name, identityName));
  // 按方名查到的是别书同名方、而目录另收了这本书的这首方时（东垣润肠丸记在「润肠丸〔《脾胃论》·肠燥便秘〕」名下）取那一条；
  // 第七十四轮前这类条目不带目录 ID、不可编译，流派锁方只能退回别书同名方（交付《沈氏尊生书》润肠丸，流派说明却写取《脾胃论》）。
  // 不用于按方名补字猜出的全名（《温疫论》「养荣」补成「养荣汤」会落到《三因方》人参养荣汤，是另一首方）。
  const inBook = !rowInScope && allowBookRow && !matching.length && original && book && book !== referenceBook ? governedFormulaCompilationRowInBook(original.name, book) : undefined;
  const bookRow = inBook ? catalogById.get(inBook.id) : undefined;
  const row = rowInScope ?? bookRow ?? (reference && book === referenceBook ? fallbackRow : undefined) ?? matching.find((candidate) => candidate.name === identityName) ?? (matching.length === 1 ? matching[0] : undefined);
  const recognized = !original && !reference ? identifyKnownFormulaNames(name) : [];
  // Do not silently turn an unlisted combined or longer formula into a named constituent.
  const known = recognized.length === 1 && sameGovernedFormula(originalFormulaNameKey(name), recognized[0]) ? recognized[0] : "";
  const resolvedBook = rowInScope ? wantedBook : book;
  const canonical = original?.name ?? (rowInScope ? name : row?.name) ?? (reference && book === referenceBook ? identityName : known) ?? "";
  const resolvedName = canonical || written;
  const result = {
    name: resolvedName,
    book: resolvedBook,
    ...(resolvedName !== written ? { written: [written] } : {}),
    ...(row ? { catalogId: row.id } : {}),
    compilable: Boolean(row && executableFormulaCompilationReferences([row.scope === "lineage"
      ? `${resolvedName}（《${resolvedBook}》）` : row.name]).length),
  };
  normalizedFormulas.set(key, result);
  return result;
}

export function normalizeHerb(written) {
  const name = normalizeNameSpelling(written);
  return resolveGovernedTcmHerbIdentity(name === "香豆豉" ? "淡豆豉" : name).canonicalName;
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
