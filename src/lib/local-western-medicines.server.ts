import "server-only";
import { readFileSync } from "node:fs";
import path from "node:path";
import rules from "../data/western-label-name-rules.source.json" with { type: "json" };
import { withoutLabelPlaceholders } from "./instruction-record-pool";
import type { LocalPatentMedicineEntry } from "./local-patent-medicine-candidates";
import { labelHasChildDosing } from "./medication-label-usage";
import type { ExternalEvidenceItem } from "./evimed-guide";

/**
 * 本机西药说明书库（2026-12-23 第一一五轮，业主：西药说明书先查本机库，查不到再去 EviMed）。
 *
 * 由 scripts/build-local-western-medicine-index.py 从中成药索引的同一份说明书工作簿生成，只收口服和外用制剂。
 * 运行时按 process.cwd()/src/data 懒加载，不打进代码包（与处方中成药目录同一读法），读不到时当没有，照旧去查 EviMed。
 *
 * 查药名宁可查不到，也不查成别的药：
 *  1. 药名（含剂型）一字不差；产品名称里明确写着的「原名/曾用名」同此；
 *  2. 去掉剂型后的通用名一字不差；查询写了剂型而库里没有这个剂型时，只在同为全身给药的剂型之间换；
 *  3. 查询没写盐类时可以对上带盐类的药名（氨溴索 → 盐酸氨溴索），主名至少 3 个字，且库里该主名只有一种盐；
 *     查询自己写明了盐类的，不换成别的盐。
 * 不做包含匹配：「可的松」不是「氢化可的松」，「地塞米松」不是「复方地塞米松」。
 */
export const LOCAL_WESTERN_MEDICINE_INDEX_FILE = "local-western-medicine-index.json";

export type LocalWesternMedicineEntry = LocalPatentMedicineEntry & {
  /** 说明书工作簿里这个药名（含剂型）有多少行；同一通用名有几种剂型时，常见的在前。 */
  sourceRows: number;
};

/** 本机西药说明书优先（缺省开）。CDSS_LOCAL_WESTERN_LABELS=false 时只查 EviMed，与此前相同。 */
export function localWesternLabelsEnabled(): boolean {
  return process.env.CDSS_LOCAL_WESTERN_LABELS?.trim().toLowerCase() !== "false";
}

const byLengthDescending = (left: string, right: string) => right.length - left.length;
const SYSTEMIC_FORMS = new Set(rules.forms.systemic);
const FORMS = [...rules.forms.systemic, ...rules.forms.local].sort(byLengthDescending);
const SALT_PREFIXES = [...rules.salts.prefixes].sort(byLengthDescending);
const SALT_SUFFIXES = [...rules.salts.suffixes].sort(byLengthDescending);

const PEDIATRIC_NAME = new RegExp(rules.pediatricNamePattern, "u");

type WesternName = { full: string; generic: string; systemic?: boolean; base: string; salt: string };

/** 药名 → 全名、去剂型的通用名、去盐类的主名。括号里的规格、商品名和「(II)」型号不参与比较。 */
export function parseWesternMedicineName(value: string): WesternName {
  const full = String(value || "").normalize("NFKC").replace(/\s+/gu, "").replace(/\([^()]*\)/gu, "");
  const form = FORMS.find((item) => full.endsWith(item) && full.length - item.length >= 2);
  const generic = form ? full.slice(0, -form.length) : full;
  const prefix = SALT_PREFIXES.find((item) => generic.startsWith(item)) || "";
  const withoutPrefix = generic.slice(prefix.length);
  const suffix = SALT_SUFFIXES.find((item) => withoutPrefix.endsWith(item)) || "";
  const base = suffix ? withoutPrefix.slice(0, -suffix.length) : withoutPrefix;
  const salted = Boolean(prefix || suffix) && !rules.salts.notSalts.includes(generic) && base.length >= rules.salts.minimumBaseLength;
  return {
    full,
    generic,
    ...(form ? { systemic: SYSTEMIC_FORMS.has(form) && !rules.forms.localNameWords.some((word) => full.includes(word)) } : {}),
    base: salted ? base : generic,
    salt: salted ? `${prefix}|${suffix}` : "",
  };
}

type IndexedEntry = { entry: LocalWesternMedicineEntry; name: WesternName };
type WesternIndex = {
  aliases: ReadonlyMap<string, string>;
  byFull: ReadonlyMap<string, IndexedEntry[]>;
  byGeneric: ReadonlyMap<string, IndexedEntry[]>;
  byBase: ReadonlyMap<string, IndexedEntry[]>;
};

export function buildWesternIndex(entries: readonly LocalWesternMedicineEntry[], aliases: Readonly<Record<string, string>> = {}): WesternIndex {
  const byFull = new Map<string, IndexedEntry[]>();
  const byGeneric = new Map<string, IndexedEntry[]>();
  const byBase = new Map<string, IndexedEntry[]>();
  const add = (map: Map<string, IndexedEntry[]>, key: string, item: IndexedEntry) => {
    const list = map.get(key);
    if (list) list.push(item);
    else map.set(key, [item]);
  };
  // 常见剂型在前；行数相同按药名，结果与文件顺序无关。
  for (const entry of [...entries].sort((left, right) => right.sourceRows - left.sourceRows || (left.name < right.name ? -1 : 1))) {
    const item = { entry, name: parseWesternMedicineName(entry.name) };
    add(byFull, item.name.full, item);
    add(byGeneric, item.name.generic, item);
    if (item.name.salt) add(byBase, item.name.base, item);
  }
  return { aliases: new Map(Object.entries(aliases)), byFull, byGeneric, byBase };
}

let loadedIndex: WesternIndex | undefined;
function westernIndex(): WesternIndex {
  if (loadedIndex) return loadedIndex;
  try {
    const parsed = JSON.parse(readFileSync(path.join(process.cwd(), "src", "data", LOCAL_WESTERN_MEDICINE_INDEX_FILE), "utf8")) as {
      entries?: LocalWesternMedicineEntry[];
      aliases?: Record<string, string>;
    };
    loadedIndex = buildWesternIndex(Array.isArray(parsed.entries) ? parsed.entries : [], parsed.aliases);
  } catch (error) {
    console.warn("[tcm-cdss:knowledge] western medicine label index unavailable", {
      reason: error instanceof Error ? error.message.slice(0, 120) : "unknown",
    });
    loadedIndex = buildWesternIndex([]);
  }
  return loadedIndex;
}

function sameDrugEntries(name: string, index: WesternIndex): IndexedEntry[] {
  const raw = String(name || "").normalize("NFKC").replace(/\s+/gu, "");
  const query = parseWesternMedicineName(index.aliases.get(raw) || raw);
  if (query.generic.length < 2) return [];
  const exact = index.byFull.get(query.full);
  if (exact) return exact;
  const usableForm = (items: readonly IndexedEntry[]) =>
    query.systemic === undefined ? [...items] : query.systemic ? items.filter((item) => item.name.systemic) : [];
  const generic = index.byGeneric.get(query.generic);
  if (generic) return usableForm(generic);
  // byBase 的键不带盐类，查询自己写明了盐类的在这里自然对不上。
  if (query.generic.length < rules.salts.minimumBaseLength) return [];
  const salted = index.byBase.get(query.generic) || [];
  if (new Set(salted.map((item) => item.name.salt)).size !== 1) return [];
  // 查询写了剂型：同剂型的在前（氨溴索片 → 盐酸氨溴索片），其余按上面的规则。
  const wantedForm = query.full.slice(query.generic.length);
  const sameForm = wantedForm ? salted.filter((item) => item.name.full.slice(item.name.generic.length) === wantedForm) : [];
  return sameForm.length > 0 ? sameForm : usableForm(salted);
}

/**
 * 同一个药在本机库里的说明书，按先后采用的顺序。未满 12 岁的，写了儿童用量的在前；
 * 其余病人（年龄未登记的按成人），专给儿童的品种在后。查不到返回空数组。
 */
export function findLocalWesternMedicineLabels(
  name: string,
  ageYears?: number,
  index: WesternIndex = westernIndex(),
): LocalWesternMedicineEntry[] {
  const entries = sameDrugEntries(name, index).map((item) => item.entry);
  const child = ageYears !== undefined && ageYears < 12;
  const preferred = (entry: LocalWesternMedicineEntry) => child
    ? labelHasChildDosing(entry.usage, entry.name)
    : !PEDIATRIC_NAME.test(entry.name);
  return [...entries.filter(preferred), ...entries.filter((entry) => !preferred(entry))];
}

const REGIMEN = {
  dose: new RegExp(rules.regimen.dose, "giu"),
  frequency: new RegExp(rules.regimen.frequency, "giu"),
  cleanDose: new RegExp(rules.regimen.cleanDose, "iu"),
  cleanFrequency: new RegExp(rules.regimen.cleanFrequency, "iu"),
  child: new RegExp(rules.regimen.childClause, "u"),
  adult: new RegExp(rules.regimen.adultClause, "u"),
};
const DIGITS = "一二三四五六七八九";

function distinctAmounts(text: string, pattern: RegExp): number {
  return new Set([...text.matchAll(pattern)].map((match) => (match.slice(1).find(Boolean) || "")
    .replace(/\s+/gu, "").replace(/[～—–至-]/gu, "~").replace(/两/gu, "2")
    .replace(/[一二三四五六七八九]/gu, (digit) => String(DIGITS.indexOf(digit) + 1)))).size;
}

/**
 * 从说明书取出的单次量与次数能不能照写：两者都写得清楚，而且说明书对成人只有这一套（按病种、按疗程写几套的不算）。
 * 全身给药的还须两者都有。未成年人的用量已按年龄档取，只核写法。
 */
export function localWesternRegimenIsClear(
  entry: Pick<LocalWesternMedicineEntry, "name" | "usage">,
  regimen: { singleDose?: string | null; frequency?: string | null },
  ageYears?: number,
): boolean {
  if (!regimen.frequency || !REGIMEN.cleanFrequency.test(regimen.frequency)) return false;
  if (regimen.singleDose ? !REGIMEN.cleanDose.test(regimen.singleDose) : parseWesternMedicineName(entry.name).systemic !== false) return false;
  if (ageYears !== undefined && ageYears < 18) return true;
  // 括号里是对同一套用法的解释（「一日2次（早晚各一次）」），不算另一套。
  const adultText = entry.usage.replace(/[(（][^()（）]*[)）]/gu, "").split(/(?<=[。；;])/u)
    .filter((sentence) => !REGIMEN.child.test(sentence) || REGIMEN.adult.test(sentence)).join("");
  return distinctAmounts(adultText, REGIMEN.dose) <= 1 && distinctAmounts(adultText, REGIMEN.frequency) <= 1;
}

function labelText(value: string): string | undefined {
  const text = withoutLabelPlaceholders(value)?.trim();
  return text && !/^无[。.]?$/u.test(text) ? text : undefined;
}

function populationText(entry: LocalWesternMedicineEntry, field: "pregnancyLactation" | "children" | "elderly"): string | undefined {
  const text = labelText(entry[field]);
  const column = rules.populationColumns[field];
  return text && !new RegExp(column.mention, "u").test(text) ? `${column.label}：${text}` : text;
}

/**
 * 本机说明书 → 与 EviMed 说明书同一形状，后面的核对、记录行和交付都走同一条路。
 * 各栏取法与 evimed-guide 的 normalizeEvidenceItem 一致：禁忌一栏没有内容时用注意事项；特殊人群依次是孕哺、儿童、老年。
 */
export function localWesternLabelAsEvidence(entry: LocalWesternMedicineEntry): ExternalEvidenceItem {
  const contraindication = labelText(entry.contraindication) || labelText(entry.precaution);
  const specialPopulation = (["pregnancyLactation", "children", "elderly"] as const)
    .map((field) => populationText(entry, field)).filter(Boolean).join("；");
  const interaction = labelText(entry.interaction);
  return {
    sourceKind: "instruction",
    title: entry.name,
    medicineName: entry.name,
    publisher: entry.manufacturer,
    identifier: entry.approvalNumber,
    indication: entry.indication,
    usage: entry.usage,
    fingerprint: entry.fingerprint,
    ...(entry.specification ? { specification: entry.specification } : {}),
    ...(/^https:\/\//iu.test(entry.url) ? { url: entry.url } : {}),
    ...(contraindication ? { contraindication } : {}),
    ...(specialPopulation ? { specialPopulation } : {}),
    ...(interaction ? { interaction } : {}),
  };
}
