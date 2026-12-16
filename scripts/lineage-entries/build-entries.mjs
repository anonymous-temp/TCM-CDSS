import { createHash } from "node:crypto";
import { closeSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync, writeSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import {
  canonicalFormulaBook, compare, data, displayQuote, fixTranscription, foldCharacters, formulaKey, hanStream, normalizeDisease,
  isNonFormula, normalizeExtractedFormula, normalizeFormula, normalizeHerb, normalizeNameSpelling,
  quoteStream, registry, root, transcriptionView, ts, unbracketedFormulaCitation, unique,
} from "./normalize.mjs";

import { inheritQuestion } from "./question-evidence.mjs";
import { distinguishFormula, evidenceIdentity } from "./formula-chapters.mjs";
import { cleanPosition, isFormulaPrescription, normalizeObservationSigns, positionKey, validateCorrection } from "./position-evidence.mjs";

const evidenceCorrections = registry("position-evidence");
const reread = registry("reread-r1096");
const originalPosition = Symbol("originalPosition");

const cardsDir = fileURLToPath(new URL("cards/", import.meta.url));
const reportDir = "/var/tmp/r1094/reports";
const corpusDir = path.join(root, "中医补充数据/TCM-Ancient-Books-master");
const { lineages } = registry("lineages");
const { works: editionExclusions } = registry("edition-exclusions");
const works = [...registry("works").works, ...registry("works-web").works];
const workById = new Map(works.map((row) => [row.work_id, row]));
const workByFile = new Map(works.map((row) => [path.basename(row.edition.ref), row]));
const workByBook = new Map(works.map((row) => [canonicalFormulaBook(row.title), row]));
const workByFoldedBook = new Map(works.map((row) => [canonicalFormulaBook(foldCharacters(row.title)), row]));
const modern = (row) => /阐释|按语[（(]今人[）)]|编者/u.test(foldCharacters(`${row.sec}\n${row.spk}`));
function modernContinuation(row) {
  const ranges = editionExclusions[row.work_id]?.[row.file]?.ranges ?? [];
  return [row.line, row.judge_line, row.rx_line, row.outcome_line].some((line) =>
    ranges.some(([first, last]) => line >= first && line <= last));
}
const validLineage = (code) => /^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(code) && code !== "unrestricted" && code !== "manifest";
const lineageStatus = (code) => lineages[code]?.status ?? "reserve";
const publishableStatuses = new Set(["active", "active-new", "reserve"]);
const codesFor = (row) => unique(row.lineages?.length ? row.lineages : workById.get(row.work_id)?.lineages ?? [])
  .filter((code) => validLineage(code) && publishableStatuses.has(lineageStatus(code)));
const digest = (algorithm, text, length) => createHash(algorithm).update(text).digest("hex").slice(0, length);
export const versionOf = (entries) => digest("sha256", JSON.stringify(entries), 16);
const cap = (text, size) => [...text].slice(0, size).join("");
const parseLines = (text) => text.split("\n").filter((line) => line.trim()).map((line) => JSON.parse(line));
const jsonLines = (records) => records.map((record) => JSON.stringify(record) + "\n").join("");
const earlier = (a, b) => a.era_rank - b.era_rank || compare(a.work_id, b.work_id)
  || a.line - b.line || (a.quote_start ?? 0) - (b.quote_start ?? 0) || compare(a.card_id, b.card_id);
const glossary = { 方证: "识证", 辨识: "识证", 治法: "治法", 加减: "加减", 禁忌: "禁忌",
  煎服: "煎服", 方解: "方解", 用药: "用药", 理论: "论", 评议: "论", 鉴别: "鉴别", 预后: "预后" };

function tryRead(file) {
  try {
    return readFileSync(file);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return undefined;
  }
}

function write(file, value) {
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(temporary, value);
    renameSync(temporary, file);
  } finally {
    rmSync(temporary, { force: true });
  }
}

const isSupplement = (file) => /\.supplement-[a-z0-9-]+\.jsonl\.gz$/u.test(file);

function readInputs(exportDir) {
  const files = readdirSync(cardsDir).filter((name) => name.endsWith(".jsonl.gz") && name !== "_cases.jsonl.gz").sort(compare);
  const readCards = (file) => parseLines(gunzipSync(readFileSync(path.join(cardsDir, file))).toString("utf8"));
  const cards = new Map();
  if (exportDir) {
    for (const card of parseLines(readFileSync(path.join(exportDir, "cards.jsonl"), "utf8"))) cards.set(card.card_id, card);
  } else {
    for (const file of files.filter((name) => !isSupplement(name))) {
      for (const card of readCards(file)) cards.set(card.card_id, card);
    }
  }
  const supplementIds = new Set();
  for (const file of files.filter(isSupplement)) {
    for (const card of readCards(file)) {
      if (cards.has(card.card_id)) throw new Error(`补充卡片卡号重复：${file} ${card.card_id}`);
      cards.set(card.card_id, card);
      supplementIds.add(card.card_id);
    }
  }
  const cases = parseLines(exportDir
    ? readFileSync(path.join(exportDir, "cases.jsonl"), "utf8")
    : gunzipSync(readFileSync(path.join(cardsDir, "_cases.jsonl.gz"))).toString("utf8"));
  return { cards: [...cards.values()], cases, supplementIds };
}

function saveInputs(cards, cases) {
  mkdirSync(cardsDir, { recursive: true });
  const groups = new Map();
  for (const card of [...cards].sort((a, b) => compare(a.card_id, b.card_id))) {
    for (const code of codesFor(card)) {
      if (!groups.has(code)) groups.set(code, []);
      groups.get(code).push(card);
    }
  }
  groups.set("_cases", [...cases].sort((a, b) => compare(a.case_id, b.case_id)));
  for (const [name, records] of groups) {
    write(path.join(cardsDir, `${name}.jsonl.gz`), gzipSync(jsonLines(records), { level: 9 }));
  }
  for (const file of readdirSync(cardsDir)) {
    if (file.endsWith(".jsonl.gz") && !isSupplement(file) && !groups.has(file.slice(0, -9))) rmSync(path.join(cardsDir, file));
  }
}

// A verbatim run must cover at least 80% of the shorter quote and contain at least 12 Han characters.
export function detectBorrowing(cards) {
  const index = new Map();
  const result = new Map();
  for (const card of [...cards].sort(earlier)) {
    const chars = [...hanStream(card.q)];
    const grams = unique(chars.map((_, start) => start + 12 <= chars.length && chars.slice(start, start + 12).join("")));
    const candidates = new Map();
    for (const gram of grams) {
      for (const previous of index.get(gram) ?? []) {
        if (previous.card.work_id !== card.work_id && previous.card.era_rank < card.era_rank) {
          candidates.set(previous.card.card_id, previous);
        }
      }
    }
    const source = [...candidates.values()].sort((a, b) => earlier(a.card, b.card)).find(({ chars: older }) => {
      const [shorter, longer] = chars.length <= older.length ? [chars, older] : [older, chars];
      const length = Math.max(12, Math.ceil(shorter.length * 0.8));
      const text = longer.join("");
      return shorter.some((_, i) => i + length <= shorter.length && text.includes(shorter.slice(i, i + length).join("")));
    });
    if (source) result.set(card.card_id, source.card.work_id);
    const indexed = { card, chars };
    for (const gram of grams) {
      if (!index.has(gram)) index.set(gram, []);
      index.get(gram).push(indexed);
    }
  }
  return result;
}

function registeredWork(row) {
  const { edition } = row;
  return {
    workId: row.work_id, title: row.title, author: row.author, era: row.era, tier: row.tier,
    // 来源类型（classic 原著 / commentary 注本 / cases 医案集 / compilation 汇编 / critique 他家驳论）：运行时据此不把驳论当本派主张。
    sourceType: row.source_type ?? "",
    textBasis: [edition.name, edition.text_basis, edition.url ?? path.basename(edition.ref)].filter(Boolean).join("；"),
  };
}

function extractedWork(card, registered, separateEdition = false) {
  const filename = path.basename(card.file);
  const work = registered && registeredWork(registered);
  if (work && filename === path.basename(registered.edition.ref)) return work;
  // 补读卡可以另据一种录文，旧版卡片的行号和版本仍归原登记。
  const workId = separateEdition && work ? `${card.work_id}:${digest("sha1", filename, 10)}` : card.work_id;
  return {
    workId, title: card.title, author: card.author, era: work?.era ?? "", tier: card.tier,
    sourceType: registered?.source_type ?? "", textBasis: `导出所据录文：${filename}`,
  };
}

function parsedCitationBook(title) {
  const heading = (title ?? "").split(/[/(（·]/u)[0];
  return workByFoldedBook.get(canonicalFormulaBook(foldCharacters(heading)));
}

function citedWork(evidence, fallbackBook) {
  const filename = evidence.localFile && path.basename(evidence.localFile);
  // When a citation names a file, that file determines the work. Keep its own edition in the citation.
  const book = filename?.replace(/^\d+-|\.txt$/gu, "") || evidence.title || fallbackBook || evidence.url;
  const work = filename ? workByFile.get(filename) ?? workByBook.get(canonicalFormulaBook(book))
    : workByBook.get(canonicalFormulaBook(book));
  if (work && filename) {
    const meta = registeredWork(work);
    if (filename === path.basename(work.edition.ref)) return meta;
    return { ...meta, workId: `${meta.workId}:${digest("sha1", filename, 10)}`, textBasis: `本机录文：${filename}` };
  }
  const publication = !filename && parsedCitationBook(evidence.title);
  const textBasis = filename ? `本机录文：${filename}` : evidence.url ?? book;
  if (publication) {
    const meta = registeredWork(publication);
    // 书名用登记的本名；网页标题（「溫病條辨/卷一（上焦篇）- 维基文库」）只是所据版本，记在 textBasis。
    return { ...meta, workId: `${meta.workId}:${digest("sha1", textBasis, 10)}`, textBasis: `${book}；${textBasis}` };
  }
  return { workId: `cited:${digest("sha1", textBasis, 12)}`, title: book, author: "", era: "", tier: "", sourceType: "cited", textBasis };
}

// Retain every character of long curated passages in consecutive excerpts of permitted length.
export function quoteExcerpts(quote) {
  const excerpts = [];
  let tail = [...quote];
  while (tail.length > 200) {
    const end = Math.min(200, tail.length - 8);
    const boundary = tail.slice(0, end).findLastIndex((char) => /[。！？；]/u.test(char)) + 1;
    const cut = boundary >= 120 ? boundary : end;
    excerpts.push(tail.slice(0, cut).join(""));
    tail = tail.slice(cut);
  }
  if (tail.length >= 8) excerpts.push(tail.join(""));
  return excerpts;
}

const { lineageNegativeTerm } = ts("../../src/lib/lineage-entry-prompt.ts");
const CARD_FIELD_LABELS = {
  representativePhysicians: "代表医家", representativeWorks: "代表著作", lineageSummary: "学派概要", coreTheory: "核心学说",
  dxEmphasis: "辨证重点", formulaStyle: "组方风格", representativeFormulas: "代表方", herbTendency: "用药倾向",
  modificationStyle: "加减特点", applicability: "适用范围", cautions: "慎用界限",
};

function curatedRows(add) {
  const { LINEAGE_CARDS } = ts("../../src/lib/tcm-lineages.ts");
  const evidence = data("tcm-lineage-card-evidence.source").lineages;
  function emit(lineage, key, { position, work, ...row }) {
    const formulas = row.formulas?.map((formula) => distinguishFormula(formula, {
      book: work.title, workId: work.workId, line: position.line, sec: position.sec, quote: position.quote,
    }));
    if (key[0] === "方证" && formulas?.length) key = ["方证", formulaKey(formulas[0])];
    add(lineage, key, {
      ...row, formulas, work, era: workById.get(work.workId)?.era_rank ?? Infinity,
      position: { signs: [], neg: [], when: [], except: [], act: [], sec: "", spk: "本文",
        origin: "curated", role: "一般", ...position, says: fixTranscription(position.says),
        quote: displayQuote(fixTranscription(position.quote)), book: work.title, workId: work.workId },
    });
  }
  for (const card of LINEAGE_CARDS) {
    if (!validLineage(card.code)) continue;
    for (const [field, { sources, value }] of Object.entries(evidence[card.code]?.fields ?? {})) {
      const applicability = field === "applicability" || field === "cautions";
      const says = (Array.isArray(card[field] ?? value) ? (card[field] ?? value).join("；") : card[field] ?? value);
      // 流派卡字段的依据里有今人综述、百科与报刊（卡面核对时用过）。条目库只收原著：同一字段有原著引文时不带这些；
      // 整个字段只有今人材料时保留，供追溯卡面来历（运行时按 workId 的 cited: 前缀识别，不当原著引用）。
      const cited = sources.flatMap((source) => {
        const work = citedWork(source);
        return quoteExcerpts(source.quote).map((quote) => ({ source, quote, work }));
      });
      const original = cited.filter(({ work }) => !work.workId.startsWith("cited:"));
      const members = original.length ? original : cited;
      members.forEach(({ source, quote, work }, i) => {
        emit(card.code, ["纲要", "流派卡", field, Math.floor(i / 12)], {
          // 标题用「流派·栏目」，不用卡面原句：卡面里有给本系统看的安全提示（「需提示医生复核」「不作为本系统剂量依据」），不是该派的话。
          aspect: "纲要", title: `${card.label}·${CARD_FIELD_LABELS[field] ?? field}`, tags: applicability ? ["applicability"] : [], work,
          position: { part: "论", says, quote, line: source.line ?? 0, spk: source.localFile ? "本文" : "引述" },
        });
      });
    }
  }
  for (const row of data("tcm-jingfang-patterns.source").patterns) {
    for (const clause of row.clauses) {
      const work = registeredWork(workByBook.get(canonicalFormulaBook(clause.book)));
      const formula = normalizeFormula(row.formula, clause.book, clause.book);
      emit("classical-formula", ["方证", formulaKey(formula)], {
        aspect: "方证", formulas: [formula], patterns: [row.syndromeName], work,
        protected: true,
        position: { part: "识证", says: `${row.syndromeName}：${row.keySymptoms.join("、")}`, signs: row.keySymptoms,
          quote: clause.text, sec: clause.clauseNo ? `第${clause.clauseNo}条` : "", line: clause.line },
      });
    }
  }
  for (const row of data("tcm-formula-lineage-affinity.source").schoolUsage) {
    if (!["evidence_approved", "clinician_approved"].includes(row.status)) continue;
    const formula = normalizeFormula(row.formulaName, "", row.source);
    for (const source of row.evidence) {
      const work = citedWork(source, canonicalFormulaBook(row.schoolBook));
      // 归属依据只收原著引文；今人综述、百科、报刊不进方证条目（温病「至宝丹」条目里曾有一条药价新闻）。
      if (work.workId.startsWith("cited:")) continue;
      for (const quote of quoteExcerpts(source.quote)) {
        // 这是「该派用此方」的归属引文，不是识证论断（没有成立表现），按方解登记；条目能否「本例相符」只看抽出的识证。
        emit(row.lineageCode, ["方证", formulaKey(formula)], {
          aspect: "方证", formulas: [formula], work, protected: true, attribution: true,
          position: { part: "方解", says: quote, quote, line: source.line ?? 0,
            spk: source.localFile ? "本文" : "引述" },
        });
      }
    }
  }
}

function editionKey(card) {
  return JSON.stringify([card.work_id, card.file]);
}

function loadCorpus(card, cachedCorpus) {
  const key = editionKey(card);
  if (cachedCorpus.has(key)) return cachedCorpus.get(key);
  const work = workById.get(card.work_id);
  const file = path.basename(card.file ?? "");
  const candidates = [];
  if (file && file === path.basename(work?.edition.ref ?? "")) {
    candidates.push([work.edition.ref, work.edition.encoding]);
  }
  if (file) {
    candidates.push([path.join(corpusDir, file), "gb18030"], [path.join("/var/tmp/r1094/corpus-web/txt", file), "utf-8"]);
  }
  for (const [candidate, encoding] of candidates) {
    const bytes = tryRead(candidate);
    if (!bytes) continue;
    const lines = new TextDecoder(encoding).decode(bytes).replace(/\r\n?/gu, "\n").split("\n");
    const starts = [];
    let offset = 0;
    const raw = lines.map((line) => {
      starts.push(offset);
      const trimmed = line.trimEnd();
      offset += trimmed.length + 1;
      return trimmed;
    }).join("\n");
    const corpus = { raw, starts };
    cachedCorpus.set(key, corpus);
    return corpus;
  }
  cachedCorpus.set(key, null);
  return null;
}

const separatorsOnly = /^[\p{P}\s]{0,3}$/u;
function originalQuotePosition(card, corpus) {
  if (!corpus || !card.q || !Number.isInteger(card.line) || card.line <= 0) return undefined;
  const { raw, starts } = corpus;
  const start = starts[card.line - 1];
  const limit = starts[card.line] ?? raw.length;
  if (start === undefined) return undefined;
  const block = raw.slice(start, limit + card.q.length);
  const match = block.indexOf(card.q);
  if (match < 0 || start + match >= limit) return undefined;
  const repeated = block.indexOf(card.q, match + 1);
  if (repeated >= 0 && start + repeated < limit) return undefined;
  return start + match;
}

function archiveSeparators(cards, cache) {
  for (const card of cards) {
    const corpus = loadCorpus(card, cache);
    const pos = originalQuotePosition(card, corpus);
    if (pos === undefined) continue;
    const tail = [...corpus.raw.slice(pos + card.q.length, pos + card.q.length + 6)].slice(0, 3);
    card.following_separator = tail.join("").match(/^[\p{P}\s]*/u)[0];
  }
}

function verifyCorpus(cards) {
  const stats = { hits: 0, skipped: 0, missing: [], unavailable: [] };
  const cache = new Map();
  for (const card of cards) {
    const corpus = loadCorpus(card, cache);
    if (corpus === null) {
      stats.skipped++;
      stats.unavailable.push(card.work_id);
    } else if (quoteStream(card.q) && (corpus.stream ??= quoteStream(corpus.raw)).includes(quoteStream(card.q))) {
      stats.hits++;
    } else {
      stats.missing.push({ cardId: card.card_id, workId: card.work_id, line: card.line, quote: card.q });
    }
  }
  stats.unavailable = unique(stats.unavailable).sort(compare);
  return stats;
}

function curatedOrBorrowedRank(row) {
  const { spk, role } = row.position;
  if (row.quoted || role === "引述" || /^引/u.test(spk)) return 3;
  if (spk === "本文") return 0;
  if (spk === "自注") return 1;
  return 2;
}
const orderOfParts = ["识证", "加减", "禁忌", "方解", "煎服", "治法", "用药", "鉴别", "预后", "论"];
const priority = (a, b) => curatedOrBorrowedRank(a) - curatedOrBorrowedRank(b)
  || orderOfParts.indexOf(a.position.part) - orderOfParts.indexOf(b.position.part)
  || (b.ownIndication ?? 0) - (a.ownIndication ?? 0)
  || (a.era === b.era ? 0 : a.era - b.era)
  || compare(a.work.workId, b.work.workId) || a.position.line - b.position.line;

function consolidate(members, caseIndex, stats) {
  const { aspect, key, lineage } = members[0];
  const ordered = [...members].sort(priority);
  const quotes = new Set();
  const selected = [];
  for (const row of [...ordered.filter((r) => r.protected), ...ordered.filter((r) => !r.protected)]) {
    const { quote } = row.position;
    if (quotes.has(quote)) {
      stats.duplicatePositions++;
      continue;
    }
    quotes.add(quote);
    selected.push(row);
  }
  // 没有识证论断的方不发布；已逐首核对归属的本派方例外（只有归属引文，运行时至多判「方向相合」）。
  if (aspect === "方证" && !selected.some((row) => row.position.part === "识证" || row.attribution)) {
    stats.withoutIdentification += selected.length;
    return [];
  }
  const limit = aspect === "纲要" ? 12 : 14;
  // 一首方在该派书里论及的病证很多时（丹溪书里四物汤一百三十余条），按病证拆成几条条目，每条至多 8 条识证：
  // 此前一首方只留 14 条，劳嗽、经水过期这些与本例相关的论断被截掉（第七十四轮）。只拆识证与可核对的治法论断；
  // 加减、禁忌、方解等仍只留在第一条。条目 id 第一条不变，其余按序加后缀。
  if (aspect === "方证") {
    const recognizable = (row) => row.position.part === "识证"
      || (row.position.part === "治法" && (row.position.signs.length || row.position.when.length || row.position.dz?.length));
    const recognition = selected.filter(recognizable);
    if (recognition.length > 8) return splitFormulaEntry(members[0], selected, recognition, caseIndex, stats, limit);
  }
  // 方证条目超出容量时先保识证（至多 8 条）：此前只按说话者与部分排序截断，他人引述的识证排在本文的加减之后，
  // 加减一多（《医学衷中参西录》麻黄汤 14 条加减）识证就被整段截掉，条目发布出来却没有识证。
  // 识证之间再排一次：这首方自己的主治句（只说这一首方、列了见证）排前，见证多的排前。此前只按行号先后截取，
  // 《景岳全书》里左归丸被提到三十次，卷五十一《新方八阵》那句列了九个见证的主治句排在最后被截掉，留下的十四条多是
  // 「阴虚有二…宜左归丸之类」这类只有前提、没有见证的论断（第七十三轮试跑：温补 8 例标准方只有 2 例能判相符）。
  const identification = aspect === "方证" ? selected.filter((row) => row.position.part === "识证")
    .map((row, index) => ({ row, index }))
    .sort((a, b) => (b.row.ownIndication ?? 0) - (a.row.ownIndication ?? 0)
      || Math.min(b.row.position.signs.length, 6) - Math.min(a.row.position.signs.length, 6) || a.index - b.index)
    .map(({ row }) => row).slice(0, 8) : [];
  const capped = aspect === "纲要" ? selected
    : [...selected.filter((row) => row.protected && !identification.includes(row)), ...identification,
      ...selected.filter((row) => !row.protected && !identification.includes(row))].slice(0, limit);
  if (aspect !== "纲要" && selected.length > limit) {
    stats.excessPositions += selected.length - limit;
    if (selected.some((row) => row.protected && !capped.includes(row))) {
      throw new Error(`已核引文超过条目容量：${lineage} ${JSON.stringify(key)}`);
    }
  }
  const groups = [];
  if (aspect === "纲要") {
    selected.sort((a, b) => a.position.line - b.position.line || (a.start ?? 0) - (b.start ?? 0));
    for (let i = 0; i < selected.length; i += limit) groups.push(selected.slice(i, i + limit));
  } else {
    groups.push(capped);
  }
  return finalizeGroups(members[0], groups, caseIndex);
}

const MAX_SPLIT_GROUPS = 16;
function splitFormulaEntry(first, selected, recognition, caseIndex, stats, limit) {
  // 按病证归堆（论断自己的病名，没有时按篇章），大堆在前；受保护的引文（已核经方条文等）排最前。顺序取，凑满 8 条识证一条条目。
  const clusterKey = (row) => row.diseases?.[0] || row.position.sec || "";
  const prot = recognition.filter((row) => row.protected);
  const clusters = new Map();
  for (const row of recognition.filter((item) => !item.protected)) {
    const key = clusterKey(row);
    if (!clusters.has(key)) clusters.set(key, []);
    clusters.get(key).push(row);
  }
  // 各病证轮流取（每堆先取第一条，再取第二条……）：容量不够时先保住病证的覆盖面，不让大堆把劳嗽这类只有一两条的用法挤掉。
  const ordered = [...clusters.values()].sort((a, b) => b.length - a.length || recognition.indexOf(a[0]) - recognition.indexOf(b[0]));
  const interleaved = [];
  for (let depth = 0; interleaved.length < recognition.length - prot.length; depth += 1) {
    for (const cluster of ordered) if (cluster[depth]) interleaved.push(cluster[depth]);
  }
  const sequence = [...prot, ...interleaved];
  const groups = [];
  for (let i = 0; i < sequence.length; i += 8) groups.push(sequence.slice(i, i + 8));
  const kept = groups.slice(0, MAX_SPLIT_GROUPS);
  if (prot.some((row) => !kept.flat().includes(row))) {
    throw new Error(`已核引文超过条目容量：${first.lineage} ${JSON.stringify(first.key)}`);
  }
  stats.excessPositions += recognition.length - kept.flat().length;
  // 第一条条目再补上这首方的加减、禁忌、方解、煎服（受保护的引文优先），总数不超过容量。
  const rest = selected.filter((row) => !recognition.includes(row));
  const extras = [...rest.filter((row) => row.protected), ...rest.filter((row) => !row.protected)];
  const firstLength = kept[0].length;
  kept[0] = [...kept[0], ...extras].slice(0, limit);
  if (rest.some((row) => row.protected && !kept[0].includes(row))) {
    throw new Error(`已核引文超过条目容量：${first.lineage} ${JSON.stringify(first.key)}`);
  }
  stats.excessPositions += extras.length - (kept[0].length - firstLength);
  stats.splitFormulaEntries = (stats.splitFormulaEntries ?? 0) + 1;
  return finalizeGroups(first, kept, caseIndex);
}

function finalizeGroups({ aspect, key, lineage }, groups, caseIndex) {
  return groups.map((members, i) => {
    // 表现整理放在裁剪与排序之后：条目里选哪几句论断不因此改变，引文逐字不动。
    const group = [...members].sort(priority)
      .map((row) => ({ ...row, position: normalizeObservationSigns(row.position, row.literalDiseases) }));
    const formulas = new Map();
    for (const row of group) for (const formula of row.formulas ?? []) {
      const id = formulaKey(formula);
      const existing = formulas.get(id);
      const written = unique([...(existing?.written ?? []), ...(formula.written ?? [])]);
      formulas.set(id, { ...formula, ...(written.length ? { written } : {}) });
    }
    const patterns = unique(group.flatMap((row) => row.patterns ?? []));
    const diseases = unique(group.flatMap((row) => row.diseases ?? []));
    const identification = group.filter((r) => r.position.part === "识证");
    const signs = unique(identification.flatMap((r) => r.position.signs)).slice(0, 24);
    const support = new Set(group.filter((r) => !r.borrowedFrom)
      .map((r) => r.work.workId.split(":")[0] === "cited" ? r.work.workId : r.work.workId.split(":")[0])).size;
    const linkedCases = new Set();
    const indicators = aspect === "方证" ? [...formulas.keys()].map((id) => `方:${id}`) : patterns.map((p) => `证:${p}`);
    for (const term of indicators) for (const id of caseIndex.get(lineage)?.get(term) ?? []) linkedCases.add(id);
    const tags = unique(group.flatMap((row) => row.tags ?? []));
    const titleVotes = new Map();
    for (const row of identification) {
      const { when, signs: cues, says, needsReread } = row.position;
      if (needsReread) continue;
      const label = cap(unique([...when, ...cues]).join("、") || says, 24);
      if (!titleVotes.has(label)) titleVotes.set(label, new Set());
      if (!row.borrowedFrom) titleVotes.get(label).add(row.work.workId);
    }
    const best = [...titleVotes].sort((a, b) => b[1].size - a[1].size)[0]?.[0];
    return {
      id: `L:${lineage}:${digest("sha1", JSON.stringify(i ? [...key, i] : key), 10)}`,
      lineage, aspect, kind: group.some((r) => r.position.role === "相反") ? "problem" : "insight",
      title: aspect === "方证" ? [formulas.values().next().value.name.replace(/^《[^》]+》(?=.)/u, ""), best].filter(Boolean).join("：") : group[0].title,
      formulas: [...formulas.values()], herbs: unique(group.flatMap((row) => row.herbs ?? [])),
      diseases, patterns, methods: unique(group.flatMap((row) => row.methods ?? [])), signs,
      positions: group.map(({ position }, j) => ({ n: j + 1, ...position })),
      tier: support >= 2 ? "domain" : "case", support, cases: linkedCases.size,
      ...(tags.length ? { tags } : {}),
    };
  });
}

function extractedTargets(card, formulas, herbs, diseases) {
  const pattern = card.pt[0] || diseases[0];
  if (["方证", "辨识", "治法", "加减", "禁忌", "煎服", "方解"].includes(card.kind) && formulas.length) {
    return formulas.map((formula) => ({ key: ["方证", formulaKey(formula)], formulas: [formula] }));
  }
  if (["理论", "评议"].includes(card.kind)) {
    return [{ key: ["纲要", card.work_id, card.sec], title: card.sec || card.title, formulas }];
  }
  if (card.kind === "用药") return herbs.map((herb) => ({ key: ["用药", herb], title: herb, herbs: [herb], formulas }));
  const aspect = ["方证", "辨识", "治法"].includes(card.kind) ? "证治" : card.kind;
  const subject = aspect === "禁忌" ? card.act[0] : pattern;
  return subject && ["证治", "禁忌", "鉴别", "预后"].includes(aspect)
    ? [{ key: [aspect, subject], title: subject, formulas }] : [];
}

const formulaKinds = new Set(["方证", "辨识", "治法", "加减", "禁忌", "煎服", "方解"]);
const identificationKinds = new Set(["辨识", "证治", "病证", "方证"]);
const validSpan = (card) => typeof card.q === "string" && Number.isInteger(card.quote_start) && Number.isInteger(card.quote_end)
  && card.quote_start >= 0 && card.quote_end - card.quote_start === [...card.q].length;
const quoteOrder = (a, b) => a.quote_start - b.quote_start || a.quote_end - b.quote_end || compare(a.card_id, b.card_id);
const sectionKey = (card) => JSON.stringify([editionKey(card), card.sec, card.spk]);
const diseasesOf = (names) => unique(names.map((name) => normalizeDisease(name) ?? foldCharacters(name).trim()));
const shares = (a, b) => a.some((name) => b.includes(name));
const canIdentify = (card) => !card.fx.length && card.sx.length && identificationKinds.has(card.kind)
  && card.stance === "主张";
const formulaDiseases = (card) => diseasesOf([...card.dz, ...card.pre]);
const sourceDiseases = (card) => diseasesOf(card.dz);
const sequentialWindows = (a, b) => a.window_id && a.window_id === b.window_id
  || (a.window_id?.split("#")[0] === b.window_id?.split("#")[0]
    && Number(b.window_id?.split("#")[1]) - Number(a.window_id?.split("#")[1]) === 1);

function reaches(a, b) {
  const distance = b.quote_start - a.quote_end;
  return validSpan(a) && validSpan(b) && distance >= 0 && distance <= 3 && sequentialWindows(a, b)
    && typeof a.following_separator === "string" && separatorsOnly.test(a.following_separator)
    && [...a.following_separator].length >= distance;
}

function indexBy(items, keyOf) {
  const grouped = new Map();
  for (const item of items) {
    const key = keyOf(item);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(item);
  }
  return grouped;
}

function namedAnchor(card, target) {
  if (/治验|医案/u.test(foldCharacters(card.sec)) || /似非正论|丰用.+连服|丰用.+连进/u.test(foldCharacters(card.q))) return false;
  const quote = quoteStream(card.q);
  const heading = foldCharacters(card.sec).trim();
  const names = target.quoteNames ?? target.writtenNames;
  return names.some((written) => {
    const name = foldCharacters(written).trim();
    return name && (quote.includes(quoteStream(name)) || heading === name || heading === name + "方");
  });
}

export function identificationLinks(cards, formulaGroups, cases = []) {
  const caseWindows = indexBy(cases.filter(validSpan), (row) => row.window_id);
  function inCase(card) {
    return (caseWindows.get(card.window_id) ?? []).some((row) =>
      ["quote", "judge", "rx", "outcome"].some((part) => {
        const start = row[part + "_start"];
        const end = row[part + "_end"];
        return Number.isInteger(start) && Number.isInteger(end) && start < card.quote_end && card.quote_start < end;
      }));
  }
  const previous = new Map();
  for (const rows of indexBy(cards.filter(validSpan), editionKey).values()) {
    rows.sort(quoteOrder);
    let lastFormulaEnd = -1;
    for (const [i, card] of rows.entries()) {
      const prior = rows[i - 1];
      if (prior && lastFormulaEnd <= prior.quote_start) previous.set(card, prior);
      if (card.fx.length) lastFormulaEnd = Math.max(lastFormulaEnd, card.quote_end);
    }
  }
  const sections = indexBy(cards.filter((card) => card.sec), sectionKey);
  const links = [];
  for (const [key, group] of formulaGroups) {
    if (group.some(({ card }) => glossary[card.kind] === "识证")) continue;
    const chosen = new Map();
    for (const target of group) {
      const { card } = target;
      if (card.fx.length !== 1 || card.stance !== "主张" || !namedAnchor(card, target) || inCase(card)) continue;
      const dz = formulaDiseases(card);
      let next = card;
      for (let i = 0; i < 2; i++) {
        const source = previous.get(next);
        if (!source || !canIdentify(source) || inCase(source) || source.spk !== card.spk || !reaches(source, next)) break;
        const terms = sourceDiseases(source);
        if (!(shares(terms, dz) || (!terms.length && !dz.length))) break;
        if (!chosen.has(source)) chosen.set(source, { key, target, source, method: "相邻原句" });
        next = source;
      }
    }
    if (!chosen.size) for (const target of group) {
      const { card } = target;
      const dz = formulaDiseases(card);
      if (card.fx.length !== 1 || card.stance !== "主张" || card.sx.length || !dz.length || !validSpan(card)
        || !namedAnchor(card, target) || inCase(card)) continue;
      const sameSection = sections.get(sectionKey(card)) ?? [];
      // The one group must be about the same disease. A competing formula in this
      // section makes its use as formula evidence ambiguous.
      if (sameSection.some((other) => other.fx.length
        && !other.fx.every((name) => target.writtenNames.includes(normalizeNameSpelling(name)))
        && shares(formulaDiseases(other), dz))) continue;
      const candidates = sameSection.filter((row) => validSpan(row) && canIdentify(row) && !inCase(row)
        && shares(sourceDiseases(row), dz)).sort(quoteOrder);
      if (!candidates.length || candidates.some((row, i) => i && row.quote_start > candidates[i - 1].quote_end
        && !reaches(candidates[i - 1], row))) continue;
      if (candidates.some((row) => row.quote_end > card.quote_start)) continue;
      // A later formula paragraph is not evidence for this formula, even under the same title.
      const first = candidates[0].quote_start;
      if (sameSection.some((other) => other !== card && other.fx.length && other.quote_start >= first
        && other.quote_start < card.quote_start
        && !other.fx.every((name) => target.writtenNames.includes(normalizeNameSpelling(name))))) continue;
      for (const source of candidates) {
        if (!chosen.has(source)) chosen.set(source, { key, target, source, method: "同篇同病" });
      }
    }
    links.push(...chosen.values());
  }
  return links;
}

function establishedFormulas(cards, curated) {
  const byLineage = new Map();
  function addName(lineage, written, formula) {
    if (!byLineage.has(lineage)) byLineage.set(lineage, new Map());
    const byName = byLineage.get(lineage);
    const name = normalizeNameSpelling(written);
    if (!byName.has(name)) byName.set(name, new Map());
    byName.get(name).set(formulaKey(formula), formula);
  }
  for (const card of cards) {
    if (!formulaKinds.has(card.kind) || glossary[card.kind] !== "识证") continue;
    for (const written of card.fx) {
      if (!/[汤丸散饮煎丹]$/u.test(normalizeNameSpelling(written)) || isNonFormula(written)) continue;
      for (const lineage of codesFor(card)) addName(lineage, written, normalizeExtractedFormula(written, card.title));
    }
  }
  for (const [lineage, , row] of curated) {
    for (const formula of row.formulas ?? []) addName(lineage, formula.name, formula);
  }
  return byLineage;
}

export function buildEntries({ exportDir, outputDir, verify = false, reports, persistInputs = Boolean(exportDir) } = {}) {
  outputDir ??= path.join(root, "src/data/lineage-entries");
  const { cards: rawCards, cases: rawCases, supplementIds } = readInputs(exportDir);
  const unmarkedCards = rawCards.filter((row) => !modern(row));
  const unmarkedCases = rawCases.filter((row) => !modern(row));
  const cards = unmarkedCards.filter((row) => !modernContinuation(row));
  const cases = unmarkedCases.filter((row) => !modernContinuation(row));
  const eligible = cards.filter((card) => card.q && [...card.q].length >= 8 && [...card.q].length <= 200);
  if (exportDir) archiveSeparators(eligible, new Map());
  const curated = [];
  curatedRows((...args) => curated.push(args));
  const existing = establishedFormulas(eligible, curated);
  const formulaGroups = new Map();
  const nameChanges = new Map();
  const stats = {
    inputCards: rawCards.length, inputCases: rawCases.length, modernCards: rawCards.length - cards.length,
    modernCases: rawCases.length - cases.length, modernContinuationCards: unmarkedCards.length - cards.length,
    modernContinuationCases: unmarkedCases.length - cases.length,
    invalidQuotes: cards.length - eligible.length, lineages: {},
  };
  const buckets = new Map();
  const metadata = new Map(works.map((row) => [row.work_id, registeredWork(row)]));
  function add(lineage, key, row) {
    if (!validLineage(lineage) || !publishableStatuses.has(lineageStatus(lineage))) return;
    if (!buckets.has(lineage)) buckets.set(lineage, new Map());
    const byKey = buckets.get(lineage);
    const id = JSON.stringify(key);
    if (!byKey.has(id)) byKey.set(id, []);
    const formula = row.aspect === "方证" ? row.formulas?.[0] : undefined;
    const evidenceKey = positionKey(lineage, formula, row.sourcePosition ?? row.position);
    const previousKey = positionKey(lineage, evidenceIdentity(formula), row.sourcePosition ?? row.position);
    const reviewed = evidenceCorrections[evidenceKey] ?? evidenceCorrections[previousKey];
    const model = reread[evidenceKey] ?? reread[previousKey];
    const correction = reviewed?.needsReread && model ? { ...reviewed, ...model, needsReread: false } : reviewed ?? model;
    if ((model && !validateCorrection(row.position, model))
        || (correction && !validateCorrection(row.position, correction, { allowExpansion: Boolean(reviewed) }))) {
      throw new Error(`原文复核记录无效：${evidenceKey}`);
    }
    const position = inheritQuestion(cleanPosition(row.position, {
      lineage, formula, peers: row.peers, diseases: row.literalDiseases, patterns: row.patterns, correction,
    }), formula);
    if (row.sourcePosition || position.quote !== row.position.quote || position.spk !== row.position.spk) {
      position[originalPosition] = row.sourcePosition ?? row.position;
    }
    byKey.get(id).push({ ...row, position, key, lineage });
    metadata.set(row.work.workId, row.work);
  }

  const borrowed = detectBorrowing(eligible);
  stats.borrowedFrom = Object.fromEntries([...borrowed].sort(([a], [b]) => compare(a, b)));
  const caseIndex = new Map();
  for (const row of cases) {
    const terms = unique([...row.fx.map((name) => `方:${formulaKey(normalizeFormula(name, row.title))}`), ...row.pt.map((p) => `证:${p}`)]);
    for (const lineage of codesFor(row)) {
      if (!caseIndex.has(lineage)) caseIndex.set(lineage, new Map());
      const index = caseIndex.get(lineage);
      for (const term of terms) {
        if (!index.has(term)) index.set(term, new Set());
        index.get(term).add(row.case_id);
      }
    }
  }
  function schoolStats(lineage) {
    return stats.lineages[lineage] ??= {
      cards: 0, borrowed: 0, ungroupedCards: 0, duplicatePositions: 0, excessPositions: 0,
      withoutIdentification: 0, unknownHerbs: new Set(), unknownDiseases: new Set(),
    };
  }
  const candidatesForCorpus = new Map();
  const extracted = new Map();
  // 键与写出的论断同形（订正后的篇名与引文），值是原卡片（逐字核对拿原卡片对原录文）。
  const quoteKey = (row, spk = row.spk, workId = row.work_id) => {
    const view = transcriptionView(row);
    return JSON.stringify([workId, row.line, view.sec, spk, displayQuote(view.q)]);
  };
  function rememberQuote(card, spk, workId) {
    if (verify || process.env.LINEAGE_REREAD_INPUT) candidatesForCorpus.set(quoteKey(card, spk, workId), card);
  }
  for (const card of [...eligible].sort(earlier)) {
    const view = transcriptionView(card);
    const codes = codesFor(card);
    const book = workById.get(card.work_id);
    const work = extractedWork(card, book, supplementIds.has(card.card_id));
    const borrowedFrom = borrowed.get(card.card_id);
    const role = card.stance === "反驳" || book?.source_type === "critique" ? "相反"
      : card.exc.length ? "例外" : borrowedFrom ? "引述" : "一般";
    const removed = card.fx.filter(isNonFormula);
    const names = card.fx.filter((name) => !removed.includes(name));
    const herbNames = unique([...card.hb, ...removed.filter(normalizeHerb)]).map((name) => [name, normalizeHerb(name)]);
    const diseaseNames = view.dz.map((name) => [name, normalizeDisease(name)]);
    const herbs = unique(herbNames.map(([name, resolved]) => resolved ?? name));
    const diseases = unique(diseaseNames.map(([name, resolved]) => resolved ?? name));
    const part = glossary[card.kind];
    const conditions = unique([...view.pre, ...view.cond]);
    // 只写病名、不写见证与前提的识证或治法论断（「劳嗽，宜四物汤加竹沥、姜汁」）：把所写的病名当作它的成立条件，
    // 运行时才有东西可与病历核对（第七十四轮：此前这类论断无可核对，至多判「方向相合」，且常被截掉）。
    const when = !view.sx.length && !conditions.length && (part === "识证" || part === "治法") ? unique(view.dz) : conditions;
    const position = { part, says: view.st, signs: view.sx, neg: unique(view.neg.map(lineageNegativeTerm)),
      when, except: view.exc, act: view.act, quote: displayQuote(view.q),
      book: card.title, sec: view.sec, spk: card.spk, workId: work.workId, line: card.line, role, origin: "extracted" };
    const base = { herbs, diseases, patterns: view.pt, methods: view.mt, work, era: card.era_rank,
      literalDiseases: view.dz, peers: names, start: card.quote_start, borrowedFrom, quoted: card.stance === "引述", position,
      // 只说这一首方、且写了见证的论断，是这首方自己的主治句（供条目容量不够时优先保留）。
      ownIndication: names.length === 1 && card.kind === "方证" ? Math.min(card.sx.length, 6) : 0 };
    extracted.set(card, base);
    for (const lineage of codes) {
      const citations = new Map(names.map((name) => [name, unbracketedFormulaCitation(view.q, name)]));
      const formulas = names.map((name) => {
        const cite = citations.get(name);
        return distinguishFormula(normalizeExtractedFormula(cite ? `《${cite}》${name}` : name, card.title, existing.get(lineage)), card);
      });
      for (const [written, name] of [...removed.map((item) => [item, null]),
        ...names.map((item, i) => [item, formulas[i].name])]) {
        const key = JSON.stringify([written, name]);
        if (written === name || nameChanges.has(key)) continue;
        nameChanges.set(key, { written, name, work_id: card.work_id, lineage, line: card.line, quote: card.q });
      }
      const targets = extractedTargets(view, formulas, herbs, diseases);
      if (!targets.length && removed.length && !formulas.length) {
        const subject = view.pt[0] || diseases[0];
        if (subject) targets.push({ key: ["证治", subject], title: subject });
        else for (const herb of herbs) targets.push({ key: ["用药", herb], title: herb, herbs: [herb] });
      }
      const school = schoolStats(lineage);
      school.cards++;
      if (borrowedFrom) school.borrowed++;
      if (!targets.length) school.ungroupedCards++;
      for (const [name, resolved] of herbNames) if (!resolved) school.unknownHerbs.add(name);
      for (const [name, resolved] of diseaseNames) if (!resolved) school.unknownDiseases.add(name);
      for (const { key, ...target } of targets) {
        const reference = key[0] === "方证" && target.formulas[0].written?.find((name) =>
          /^《[^》]+》/u.test(name) && citations.get(name.replace(/^《[^》]+》/u, "")));
        const attribution = reference && role === "一般" ? { ...position, role: "引述", spk: `引：${reference.match(/^《[^》]+》/u)[0]}` } : position;
        add(lineage, key, { ...base, position: attribution, ...(attribution !== position ? { sourcePosition: position } : {}), aspect: key[0], ...target });
        rememberQuote(card, undefined, work.workId);
        if (key[0] !== "方证") continue;
        const groupId = JSON.stringify([card.work_id, key[1]]);
        if (!formulaGroups.has(groupId)) formulaGroups.set(groupId, []);
        const members = formulaGroups.get(groupId);
        const current = members.find((member) => member.card === card);
        if (current) {
          if (!current.lineages.includes(lineage)) current.lineages.push(lineage);
        } else {
          members.push({ card, key, formula: target.formulas[0], lineages: [lineage],
            writtenNames: unique([...names, target.formulas[0].name].map(normalizeNameSpelling)),
            quoteNames: unique([...names, target.formulas[0].name]) });
        }
      }
    }
  }
  const links = identificationLinks(eligible, formulaGroups, cases);
  const joined = new Set();
  const records = [];
  for (const { key, target, source, method } of links) {
    const codes = target.lineages.filter((lineage) => codesFor(source).includes(lineage));
    if (!codes.length) continue;
    const { card, formula } = target;
    const base = extracted.get(source);
    const targetView = transcriptionView(card);
    for (const lineage of codes) add(lineage, target.key, { ...base, aspect: "方证", formulas: [formula],
      position: { ...base.position, part: "识证", says: `据${method}，${base.position.says}`,
        when: unique([...base.position.when, ...targetView.pre, ...targetView.cond]),
        except: unique([...base.position.except, ...targetView.exc]) } });
    rememberQuote(source, undefined, base.position.workId);
    joined.add(key);
    records.push({ work_id: source.work_id, formula: formula.name, method, file: source.file, sec: source.sec,
      source_card: source.card_id, line: source.line, quote: source.q, target_card: card.card_id,
      target_line: card.line, target_quote: card.q, signs: source.sx, dz: source.dz, pre: card.pre });
  }
  const missing = [];
  for (const [key, group] of formulaGroups) {
    if (joined.has(key) || group.some(({ card }) => glossary[card.kind] === "识证")) continue;
    const { card, formula } = group[0];
    missing.push({ work_id: card.work_id, formula: formula.name, names: unique(group.flatMap((r) => r.writtenNames)),
      locations: group.map(({ card: row }) => ({ window_id: row.window_id, line: row.line })) });
  }
  stats.identification = { byWork: Object.fromEntries([...indexBy(records, (r) => r.work_id)]
    .map(([id, list]) => [id, { positions: list.length, formulas: new Set(list.map((r) => r.formula)).size }])),
  joined: joined.size, missing: missing.length, samples: records.slice(0, 20) };
  stats.nameChanges = [...nameChanges.values()];
  // 本派原著（非医案集）里作者以病案引出的方：病案所记见证就是该方在作者手里的识证依据（《脾胃论》半夏白术天麻汤只有
  // 范天騋之内一案，没有单独的主治句，此前条目里只有煎服与方解，运行时无可核对）。只并入已有条目、只收单方病案、见证两个以上。
  stats.caseIdentification = 0;
  for (const row of cases) {
    const registered = workById.get(row.work_id);
    const view = transcriptionView(row);
    if (registered?.source_type !== "classic" || row.fx.length !== 1 || view.sx.length < 2) continue;
    if (!row.q || [...row.q].length < 8 || [...row.q].length > 200) continue;
    for (const lineage of codesFor(row)) {
      const formula = distinguishFormula(normalizeExtractedFormula(row.fx[0], row.title, existing.get(lineage)), row);
      const key = ["方证", formulaKey(formula)];
      if (!buckets.get(lineage)?.has(JSON.stringify(key))) continue;
      const diseaseNames = view.dz.map((name) => [name, normalizeDisease(name)]);
      add(lineage, key, {
        herbs: [], diseases: unique(diseaseNames.map(([name, resolved]) => resolved ?? name)), patterns: view.pt, methods: [],
        work: extractedWork(row, registered), era: row.era_rank, start: row.quote_start, quoted: false, ownIndication: 0,
        aspect: "方证", formulas: [formula],
        position: { part: "识证", says: `据本书所载病案：${view.sum || view.q}`, signs: view.sx.slice(0, 12), neg: [], when: [],
          except: [], act: [], quote: displayQuote(view.q), book: row.title, sec: view.sec, spk: "医案", workId: row.work_id,
          line: row.line, role: "一般", origin: "extracted" },
      });
      rememberQuote(row, "医案");
      stats.caseIdentification++;
    }
  }
  for (const [lineage, key, row] of curated) add(lineage, key, row);
  const manifest = { schemaVersion: "tcm-lineage-entries-manifest-v1", generatedAt: "", lineages: {} };
  const files = new Map();
  const retainedQuotes = new Map();
  for (const [lineage, groups] of [...buckets].sort(([a], [b]) => compare(a, b))) {
    const school = schoolStats(lineage);
    const entries = [...groups.values()].flatMap((group) => consolidate(group, caseIndex, school)).sort((a, b) => compare(a.id, b.id));
    if (!entries.length) continue;
    const positions = entries.flatMap((entry) => entry.positions);
    if (verify) for (const p of positions.filter((p) => p.origin === "extracted")) {
      const { workId, line, sec, spk, quote } = p[originalPosition] ?? p;
      const key = JSON.stringify([workId, line, sec, spk, quote]);
      const card = candidatesForCorpus.get(key);
      if (!card) throw new Error(`论断找不到原卡：${key}`);
      retainedQuotes.set(p.quote === quote ? key : JSON.stringify([key, p.quote]), p.quote === quote ? card : { ...card, q: p.quote });
    }
    const works = unique(positions.map((p) => p.workId)).sort(compare).map((id) => metadata.get(id));
    const version = versionOf(entries);
    const formulaEntries = entries.filter((e) => e.aspect === "方证");
    manifest.lineages[lineage] = { version, entries: entries.length, positions: positions.length, works: works.length,
      formulaEntries: formulaEntries.length, status: lineageStatus(lineage) };
    files.set(`${lineage}.json`, { schemaVersion: "tcm-lineage-entries-v1", lineage, version, generatedAt: "", works, entries });
    Object.assign(school, {
      entries: entries.length,
      aspects: Object.fromEntries(unique(entries.map((e) => e.aspect)).sort(compare).map((aspect) => [aspect, entries.filter((e) => e.aspect === aspect).length])),
      positions: positions.length, catalogFormulas: formulaEntries.filter((e) => e.formulas[0].catalogId).length,
      methodsAsEntries: formulaEntries.filter((e) => e.formulas[0].book === "时病论" && e.formulas[0].name.endsWith("法")).length,
      compilableFormulas: formulaEntries.filter((e) => e.formulas[0].compilable).length,
      offCatalog: unique(formulaEntries.filter((e) => !e.formulas[0].catalogId).map((e) => e.formulas[0].name)).sort(compare).slice(0, 200),
    });
  }
  for (const school of Object.values(stats.lineages)) {
    school.unknownHerbs = [...school.unknownHerbs].sort(compare).slice(0, 200);
    school.unknownDiseases = [...school.unknownDiseases].sort(compare).slice(0, 200);
  }
  if (verify) stats.corpus = verifyCorpus([...retainedQuotes.values()]);
  if (reports) {
    mkdirSync(reports, { recursive: true });
    write(path.join(reports, "N-build-stats.json"), JSON.stringify(stats, null, 2) + "\n");
    write(path.join(reports, "X1-missing-identification.json"), JSON.stringify(missing, null, 2) + "\n");
    write(path.join(reports, "X1-identification-links.json"), JSON.stringify(records, null, 2) + "\n");
  }
  if (stats.corpus?.missing.length) throw new Error(`原文中找不到 ${stats.corpus.missing.length} 条引文，详见核对统计`);

  if (process.env.LINEAGE_REREAD_INPUT) {
    const destination = process.env.LINEAGE_REREAD_INPUT;
    const temporary = `${destination}.${process.pid}.tmp`;
    const fd = openSync(temporary, "w");
    try {
      for (const { lineage, entries } of files.values()) {
        if (lineageStatus(lineage) === "reserve") continue;
        for (const entry of entries) for (const p of entry.positions) {
          const formula = entry.aspect === "方证" ? entry.formulas[0] : undefined;
          const original = p[originalPosition] ?? p;
          const key = positionKey(lineage, formula, original);
          if (Object.hasOwn(evidenceCorrections, key) && !p.needsReread) continue;
          if (p.part !== "识证" && !p.needsReread && !(formula && ["方解", "论", "治法"].includes(p.part)
              && isFormulaPrescription(p.quote, formula))) continue;
          const card = candidatesForCorpus.get(JSON.stringify([original.workId, original.line, original.sec, original.spk, original.quote]));
          writeSync(fd, JSON.stringify({ key, lineage, formula, position: p, file: card?.file }) + "\n");
        }
      }
      renameSync(temporary, destination);
    } finally {
      closeSync(fd);
      rmSync(temporary, { force: true });
    }
  }
  mkdirSync(outputDir, { recursive: true });
  for (const [name, { entries, ...header }] of files) {
    const headerText = JSON.stringify(header).slice(0, -1);
    write(path.join(outputDir, name), `${headerText},"entries":[\n${entries.map((entry) => JSON.stringify(entry)).join(",\n")}\n]}\n`);
  }
  for (const name of readdirSync(outputDir)) {
    if (name !== "manifest.json" && name.endsWith(".json") && !files.has(name)) rmSync(path.join(outputDir, name));
  }
  write(path.join(outputDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  if (persistInputs) saveInputs(rawCards.filter((card) => !supplementIds.has(card.card_id)), rawCases);
  return stats;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.some((arg) => !["--from-export", "--verify-corpus"].includes(arg))) {
    throw new Error("用法：npm run build:lineage-entries -- [--from-export] [--verify-corpus]");
  }
  // The online compatibility switch must not affect the offline vocabulary.
  process.env.CDSS_M03_DISEASE_REFINEMENT = "true";
  const stats = buildEntries({
    exportDir: args.includes("--from-export") ? process.env.LINEAGE_KB_EXPORT || "/var/tmp/r1094/data/export" : undefined,
    outputDir: process.env.LINEAGE_KB_OUTPUT,
    persistInputs: args.includes("--from-export") && !process.env.LINEAGE_KB_OUTPUT,
    verify: args.includes("--verify-corpus"), reports: process.env.LINEAGE_KB_REPORTS || reportDir,
  });
  console.log(`流派条目库：${Object.keys(stats.lineages).length} 派；剔除现代阐释卡 ${stats.modernCards} 张、医案 ${stats.modernCases} 则。`);
  if (stats.corpus) console.log(`原文核对：找到 ${stats.corpus.hits} 条，未找到 ${stats.corpus.missing.length} 条，缺录文跳过 ${stats.corpus.skipped} 条。`);
}
