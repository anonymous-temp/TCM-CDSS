import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { canonicalFormulaBook } from "./formula-original-composition";
import { bookQualifiedFormulaName, formulaNameWithoutBook, sameGovernedFormula } from "./tcm-formula-provenance";
import { resolveTcmDiseaseName, textbookSectionDeliveryName } from "./clinical-terminology";
import { negationGroundingEquivalents, recordedFindingReading } from "./diagnosis-safety";
import { PULSE_FORCE_PATTERN_SOURCE, PULSE_QUALITY_PATTERN_SOURCE } from "./clinical-state";
import { inspectionLexiconGroups } from "./tcm-inspection-lexicon";
import { boundedStringMemo } from "./pure-memo";
import { lineageNegativeTerm } from "./lineage-entry-prompt";
import commonFindings from "../data/tcm-jingfang-patterns.json" with { type: "json" };
import recallLexicon from "../data/lineage-entry-recall-lexicon.source.json" with { type: "json" };
import { LINEAGE_ENTRY_SCHEMA_VERSION, type LineageEntry, type LineageEntryAspect, type LineageEntryFile } from "./lineage-entry-types";

type Query = {
  diseases: readonly string[];
  findings: readonly string[];
  tongue?: string;
  pulse?: string;
  formulaNames: readonly string[];
  negated?: readonly string[];
};
type Match = { entry: LineageEntry; score: number; hits: string[] };
type Inspection = "舌" | "脉";

const cache = new Map<string, Promise<LineageEntryFile | null>>();
const MAX_LOADED_LINEAGES = 3;
const reportedMissing = new Set<string>();
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const unique = (items: readonly string[]) => [...new Set(items.filter(Boolean))];

export function loadLineageEntryFile(lineage: string): Promise<LineageEntryFile | null> {
  if (lineage === "unrestricted" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(lineage) || lineage === "manifest") {
    return Promise.resolve(null);
  }
  const cached = cache.get(lineage);
  if (cached) {
    // 最近用过的放到队尾。
    cache.delete(lineage);
    cache.set(lineage, cached);
    return cached;
  }
  const promise = readFile(path.join(process.cwd(), "src", "data", "lineage-entries", `${lineage}.json`), "utf8")
    .then((raw) => {
      const file = JSON.parse(raw) as LineageEntryFile;
      const ids = new Set<string>();
      if (file.schemaVersion !== LINEAGE_ENTRY_SCHEMA_VERSION || file.lineage !== lineage || !/^[a-f0-9]{16}$/u.test(file.version)
        || !Array.isArray(file.entries) || !Array.isArray(file.works) || file.entries.some((entry) => {
          if (entry.lineage !== lineage || !entry.id.startsWith(`L:${lineage}:`) || ids.has(entry.id)) return true;
          ids.add(entry.id);
          return false;
        })) throw new Error(`流派条目库格式无效：${lineage}`);
      return file;
    })
    .catch((error: NodeJS.ErrnoException) => {
      // 只删自己这一份：被挤出缓存后同一派又被读了一次时，新的那份不能被旧的失败删掉。
      if (cache.get(lineage) === promise) cache.delete(lineage);
      if (error.code === "ENOENT") {
        // 镜像里缺这一派的条目文件时功能会静默退回旧行为：每派只记一次，供部署后核对。
        if (!reportedMissing.has(lineage)) {
          reportedMissing.add(lineage);
          console.warn("[tcm-cdss:knowledge] lineage_entry_library_missing", { lineage });
        }
        return null;
      }
      throw error;
    });
  cache.set(lineage, promise);
  // 一派的条目文件解析后占几十兆内存（温病 13MB、温补 11MB 的 JSON）。只留最近用过的几派，其余下次用到再读（约 0.1 秒）。
  while (cache.size > MAX_LOADED_LINEAGES) cache.delete(cache.keys().next().value as string);
  return promise;
}

export async function lineageEntryLibraryVersion(lineage: string): Promise<string> {
  return (await loadLineageEntryFile(lineage))?.version ?? "";
}

function nameMatches(name: string, formula: LineageEntry["formulas"][number]): boolean {
  if (!name.trim()) return false;
  const citedBook = name.match(/《([^》]+)》/u)?.[1];
  if (citedBook && canonicalFormulaBook(citedBook) !== canonicalFormulaBook(formula.book)) return false;
  const spelling = formulaNameWithoutBook(name);
  return [formula.name, ...(formula.written ?? [])].some((value) => value === spelling || sameGovernedFormula(value, spelling) ||
    (citedBook !== undefined && sameGovernedFormula(bookQualifiedFormulaName(value, citedBook), name)));
}

export async function lineageFormulaEntries(lineage: string, formula: { name: string; book?: string }): Promise<LineageEntry[]> {
  const file = await loadLineageEntryFile(lineage);
  const book = formula.book === undefined ? undefined : canonicalFormulaBook(formula.book);
  return file?.entries.filter((entry) => entry.aspect === "方证" && entry.formulas.some((candidate) =>
    (book === undefined || canonicalFormulaBook(candidate.book) === book) && nameMatches(formula.name, candidate))) ?? [];
}

const isApplicability = (entry: LineageEntry) => entry.tags?.includes("applicability") === true;

export async function lineageApplicabilityEntries(lineage: string): Promise<LineageEntry[]> {
  return (await loadLineageEntryFile(lineage))?.entries.filter(isApplicability) ?? [];
}

export async function lineageEntryById(lineage: string, id: string): Promise<LineageEntry | null> {
  return (await loadLineageEntryFile(lineage))?.entries.find((entry) => entry.id === id) ?? null;
}

const pulseTerms = `${PULSE_FORCE_PATTERN_SOURCE}|${PULSE_QUALITY_PATTERN_SOURCE}`;
const pulseRun = new RegExp(`^(?:(?:${pulseTerms})(?:而|兼|且|和|与|、|／|/|\\s)*)+`, "u");
const pulseTerm = new RegExp(pulseTerms, "gu");
const tongueGroups = inspectionLexiconGroups("tongue");
function tongueVocabulary(group: string) {
  return tongueGroups.find(({ name }) => name === group)?.terms.map((term) => term.replace(/^苔|苔$/gu, "")) ?? [];
}
const coatingTerms = [tongueVocabulary("苔质"), tongueVocabulary("苔色")];
const coatingChars = unique(coatingTerms.flat().flatMap((term) => [...term])).join("");
const coating = new RegExp(`苔([${coatingChars}]+)|([${coatingChars}]+)苔`, "gu");
// 舌色闭集放在数据文件里（lineage-entry-recall-lexicon.source.json），不在代码里另列词表。
const tongueColors = recallLexicon.tongueBodyColors.join("|");
const tongueBody = new RegExp(`(?<!${recallLexicon.tongueBodyNegations.join("|")})(?:舌(?:质|色|体)?(${tongueColors})|(${tongueColors})舌)`, "gu");

function inspectionTerms(text: string, field: Inspection, record = false): string[] {
  if (field === "脉") {
    const clauses = text.split(/[，,。；;\n]/u);
    return unique(clauses.flatMap((clause) => {
      const tagged = /(?:^|\s)脉[象来]?[为见呈]?\s*[:：]?\s*(.*)$/u.exec(clause.trim());
      const matched = pulseRun.exec(tagged?.[1] ?? (record ? clause.trim() : ""));
      return matched?.[0].match(pulseTerm)?.map((term) => `脉${term}`) ?? [];
    }));
  }
  const normalized = text.replace(/舌象\s*[:：]\s*/gu, "").replace(/\s+/gu, " ").trim();
  const body = [...normalized.matchAll(tongueBody)].map((match) => `舌${match[1] ?? match[2]}`);
  const coats = [...normalized.matchAll(coating)].flatMap((match) => {
    const values = match[1] ?? match[2];
    if (values === "无" || values === "少") return [`苔质${values}`];
    return coatingTerms.flatMap((terms, i) => terms.filter((term) => values.includes(term)
      && !terms.some((longer) => longer.length > term.length && longer.includes(term) && values.includes(longer)))
      .map((term) => `${i ? "苔色" : "苔质"}${term}`));
  });
  return unique([...body, ...coats]);
}

// 纯函数（只读病名表常量）：条目库每次召回要对上万个病名归一，未缓存时占召回 CPU 的六成以上（第七十四轮实测）。
const diseaseIdentity = boundedStringMemo(computeDiseaseIdentity, 50_000);
function computeDiseaseIdentity(name: string): string {
  const display = textbookSectionDeliveryName(name.trim());
  // Textbook display and registry names can differ (不寐 / 不寐病). Keep explicit subtypes intact.
  if (/[（(]/u.test(display)) return display.normalize("NFKC");
  const resolution = resolveTcmDiseaseName(display);
  return resolution && resolution.status !== "unverified" ? textbookSectionDeliveryName(resolution.canonical) : display;
}
const equivalentKey = (term: string) => [...negationGroundingEquivalents(term)].sort(compare)[0] ?? term;
const generic = new Set(commonFindings.genericSymptoms.map(equivalentKey));
const frequencyByFile = new WeakMap<LineageEntryFile, Map<string, number>>();

function frequencies(file: LineageEntryFile) {
  const cached = frequencyByFile.get(file);
  if (cached) return cached;
  const counts = new Map<string, number>();
  for (const entry of file.entries) for (const key of unique(entry.signs.map(equivalentKey))) {
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  frequencyByFile.set(file, counts);
  return counts;
}

function matchingFinding(record: string, sign: string): boolean {
  return negationGroundingEquivalents(sign).some((term) =>
    (record === term || record.includes(term) || (record.length >= 2 && term.includes(record))));
}

function compareMatches(a: Match, b: Match): number {
  return b.score - a.score
    || Number(b.entry.tier === "domain") - Number(a.entry.tier === "domain")
    || b.entry.support - a.entry.support
    || compare(a.entry.id, b.entry.id);
}

export async function recallLineageEntries(
  lineage: string,
  query: Query,
  options: { limit?: number; aspects?: readonly LineageEntryAspect[] } = {},
): Promise<Match[]> {
  const file = await loadLineageEntryFile(lineage);
  if (!file) return [];
  const diseases = new Set(query.diseases.map(diseaseIdentity));
  const findings = unique(query.findings.map((s) => s.trim()));
  const negated = unique((query.negated ?? []).map((s) => s.trim()));
  const inspected = {
    舌: inspectionTerms(query.tongue ?? "", "舌", true),
    脉: inspectionTerms(query.pulse ?? "", "脉", true),
  };
  const counts = frequencies(file);
  // 同一表现在许多条目里出现：本次查询内只判一次（与条目无关，只看表现和本例病历）。
  const affirmativeCache = new Map<string, boolean>();
  const normal: Match[] = [];
  const applicability: Match[] = [];
  const formulaHits = new Map<string, boolean>();
  for (const entry of file.entries) {
    const special = isApplicability(entry);
    if (!special && options.aspects && !options.aspects.includes(entry.aspect)) continue;
    const hits = new Set<string>();
    let score = 0;
    for (const formula of entry.formulas) {
      const key = JSON.stringify([formula.name, formula.written, formula.book]);
      if (!formulaHits.has(key)) formulaHits.set(key, query.formulaNames.some((name) => nameMatches(name, formula)));
      if (formulaHits.get(key)) {
        hits.add(formula.name);
        score = 1000;
      }
    }
    const matchedDiseases = entry.diseases.filter((disease) => diseases.has(diseaseIdentity(disease)));
    if (matchedDiseases.length) score += 100;
    matchedDiseases.forEach((disease) => hits.add(disease));
    const matchingInspections = (sign: string) => {
      const field = /^[舌苔]|[舌苔]$/u.test(sign) ? "舌" : sign.startsWith("脉") ? "脉" : undefined;
      if (!field) return null;
      return inspectionTerms(sign, field).filter((term) => inspected[field].includes(term));
    };
    function affirmed(sign: string): boolean {
      if (affirmativeCache.has(sign)) return affirmativeCache.get(sign) ?? false;
      const observed = matchingInspections(sign);
      const present = observed !== null ? observed.length > 0 : findings.some((text) => {
        if (!matchingFinding(text, sign)) return false;
        const reading = recordedFindingReading(text, sign);
        return reading !== "denied" && reading !== "conflicting";
      });
      affirmativeCache.set(sign, present);
      return present;
    }
    const scored = new Set<string>();
    let findingsScore = 0;
    const conflicts = new Set<string>();
    for (const sign of entry.signs) {
      const signKey = equivalentKey(sign);
      if (negated.some((term) => matchingFinding(term, sign))) {
        hits.add(`反:${sign}`);
        conflicts.add(signKey);
      } else if (affirmed(sign) && !scored.has(signKey)) {
        scored.add(signKey);
        const observed = matchingInspections(sign);
        if (observed?.length) observed.forEach((term) => hits.add(term));
        else hits.add(sign);
        const rarity = 1 + Math.log2((file.entries.length + 1) / ((counts.get(signKey) ?? 1) + 1));
        findingsScore += generic.has(signKey) ? 1 : Math.min(12, rarity);
      }
    }
    for (const sign of unique(entry.positions.flatMap((position) => position.neg.map(lineageNegativeTerm)))) {
      if (affirmed(sign)) {
        hits.add(`反:${sign}`);
        conflicts.add(equivalentKey(sign));
      }
    }
    score += Math.min(60, findingsScore) - Math.min(80, conflicts.size * 8);
    const row = { entry, score, hits: [...hits] };
    if (special) applicability.push(row);
    else if (hits.size) normal.push(row);
  }
  const limit = Number.isFinite(options.limit) ? Math.max(0, Math.floor(options.limit ?? 24)) : 24;
  return [...normal.sort(compareMatches).slice(0, limit), ...applicability.sort(compareMatches).slice(0, 2)];
}
