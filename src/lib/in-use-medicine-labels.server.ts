import "server-only";

import currentMedicationReading from "../data/current-medication-reading.source.json";
import {
  affirmedCurrentMedicationText, assertionSentenceStart, clinicalAssertionSubjectAt, cleanedMedicationNameCandidate, drugNamesInAllergyPhrases, medicationNotTaken, medicationOnlyPastMentions,
  medicationStopped, medicationStoppedInNextSentence, recordedDrugAllergyPhrases, recordedMedicationMentions,
} from "./clinical-polarity";
import { primaryModelJsonTask } from "./cross-model-small-task.server";
import { webSearchGovernedTerm } from "./deepseek-web-search.server";
import { authoritativePatientAgeYears, clauseLocalMentionPolarityAt, recordedMedicationHistoryList, recordMentionPolarityAt, trustedInputText } from "./diagnosis-safety";
import type { CaseState } from "./diagnosis-types";
import { fetchExternalEvidence, formatInstructionEvidenceRecord, inUseMedicineLabelSectionEnabled, type ExternalEvidenceItem } from "./evimed-guide";
import { tidiedMedicineLabelNote, withoutLabelPlaceholders } from "./instruction-record-pool";
import { findLocalPatentMedicineLabel, patentMedicineBaseName, type LocalPatentMedicineEntry } from "./local-patent-medicine-candidates";
import { findLocalWesternMedicineLabels, localWesternLabelsEnabled, parseWesternMedicineName } from "./local-western-medicines.server";
import { memoizedScopeText } from "./model-call-memo.server";
import { sanitizeAndParseModelJson } from "./model-json-sanitize";
import { isKnownTcmHerbName } from "./tcm-knowledge";
import { westernDrugNameIn, westernGenericNamesFoundIn } from "./western-drug-lexicon.server";

/**
 * 证据段「在用药物说明书要点」（第一一五轮，业主 2026-12-23：「查说明书，哪有拿着全部病历去查的」）。
 *
 * 先定药名，再按药名查说明书，由 CDSS_EVIDENCE_INSTRUCTION_QUERY=drug 打开，代替「EviMed 说明书检索」那一节：
 *  1. 药名只取患者本人在用或近期用过的：现成的两个用药读法 ∪ 一次小任务（只准照抄病历原文），逐个过同一道核对，最多 4 个；
 *     一个都没有就不出这一节，也不发检索请求；
 *  2. 每个药依次查：本机中成药说明书 → 本机西药说明书 → EviMed（检索词只有「药名 说明书」）→ 联网权威来源；名称对不上的不要；
 *  3. 说明书条目沿用 EVID-INST-001… 的写法与指纹，既有的绑定校验照常成立；网页摘录没有适应证栏与指纹，不发编号。
 *     病历在用的药由开方编译按 medicineCandidateExcludedForCase 排除，发了编号也不会被当成推荐用药交付。
 *
 * 每一步失败都只少一点内容：小任务不可用用确定性药名；到了等待上限，先交本机库查得到的。
 */
export const IN_USE_MEDICINE_SECTION_HEADER = "## 在用药物说明书要点";
const MAX_MEDICINES = 4;
const NAME_TASK_TIMEOUT_MS = 2_500;
const NAME_TASK_RECORD_CHARS = 3_000;
/** 单个药查 EviMed 的上限；到点按没查到处理，检索照常跑完进缓存。与规划器查西药说明书同一数值。 */
const EVIMED_LABEL_BUDGET_MS = 4_000;
const FIELD_CHARS = 160;

type Stage = "diagnose" | "prescribe";
type LabelSource = "local_patent" | "local_western" | "evimed" | "web";
type LabelLookup = { source?: LabelSource; item?: ExternalEvidenceItem; web?: string; incomplete?: boolean };

const compactRecord = (text: string) => text.normalize("NFKC").replace(/[^\S\n]+/gu, "");

/** 患者本人的病历文字：家族史一栏不取。 */
function patientRecordText(state: CaseState): string {
  return compactRecord(trustedInputText(state, []));
}

function plannedOnlyAt(text: string, index: number): boolean {
  const clause = text.slice(0, index).split(/[，,。；;\n]/u).at(-1) || "";
  return currentMedicationReading.planCues.some((cue) => clause.includes(cue));
}

/**
 * 没写主语的分句承接同一句前面分句的主语：「父亲患高血压，长期口服硝苯地平」是父亲在用。现成的主体读法只看药名所在分句
 *（代诉、陪同的家属它已经排除），这里沿同一句往前逐分句问；遇到写明「患者」「本人」的分句就停。
 */
function takenByRelative(text: string, index: number): boolean {
  const start = assertionSentenceStart(text, index);
  for (let end = Math.max(text.lastIndexOf("，", index - 1), text.lastIndexOf(",", index - 1)); end > start; ) {
    if (clinicalAssertionSubjectAt(text, end) === "non_patient") return true;
    const previous = Math.max(text.lastIndexOf("，", end - 1), text.lastIndexOf(",", end - 1), start - 1);
    if (/患者|本人/u.test(text.slice(previous + 1, end))) return false;
    end = previous;
  }
  return false;
}

/** 病历原文里至少有一处写的是患者本人肯定的用药（病历里没有这几个字的自然不算），且后来没有停、不是往年用过的、不是致敏药。 */
function inUseInRecord(text: string, name: string, allergyNames: readonly string[]): boolean {
  if (allergyNames.some((allergen) => allergen.includes(name) || name.includes(allergen))) return false;
  if (medicationNotTaken(text, name) || medicationStopped(text, name) || medicationStoppedInNextSentence(text, name) || medicationOnlyPastMentions(text, name) === "past") return false;
  for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + name.length)) {
    // 主体（家属、他人）与假设语气要看整句；否认只看所在分句，「否认胸痛，服用阿司匹林」的阿司匹林不算否认。
    if (recordMentionPolarityAt(text, at) !== "excluded" && clauseLocalMentionPolarityAt(text, at) === "affirmed" && !plannedOnlyAt(text, at) && !takenByRelative(text, at)) return true;
  }
  return false;
}

const sameMention = (left: string, right: string) => left.includes(right) || right.includes(left) || patentMedicineBaseName(left) === patentMedicineBaseName(right);

/** 逐个核对、去重；单味饮片名（黄芪、当归）不是成品药，不查说明书。药类说法（降压药）由药名清理函数排除。 */
function verifiedNames(text: string, candidates: readonly string[]): string[] {
  const allergyNames = drugNamesInAllergyPhrases(recordedDrugAllergyPhrases(text));
  const kept: string[] = [];
  for (const raw of candidates) {
    const name = cleanedMedicationNameCandidate(raw);
    if (!name || isKnownTcmHerbName(name) || kept.some((other) => sameMention(other, name))) continue;
    if (inUseInRecord(text, name, allergyNames)) kept.push(name);
  }
  return kept;
}

function recordedNames(state: CaseState, text: string): string[] {
  const readings = [text, affirmedCurrentMedicationText(text) || ""];
  return verifiedNames(text, [
    ...recordedMedicationHistoryList(state).filter(recognizedMedicineName),
    ...readings.flatMap((reading) => reading ? recordedMedicationMentions(reading, westernGenericNamesFoundIn(reading)).names : []),
  ]);
}

/** 认得出是药名：西药通用名表里有，或带成品剂型，或中成药说明书目录里有。 */
function recognizedMedicineName(name: string): boolean {
  return Boolean(westernDrugNameIn(name)) || patentMedicineBaseName(name) !== name || Boolean(findLocalPatentMedicineLabel(name));
}

const NAME_SYSTEM = `你是门诊药师。阅读病历，列出患者本人目前正在使用、或这次就诊前近期用过的药物名称（西药或中成药）。
药名逐字照抄病历里的写法，只写药名，不带剂量、频次和疗程。
不列：家属或他人用的药；否认用过的药；已经停用的药；引起过敏的药；医生建议或打算用、患者还没有用的药；汤剂里的单味饮片；食物和保健品；只写了类别、没有写药名的（如降压药）。
最多 ${MAX_MEDICINES} 个，没有就写空数组。只输出 JSON：{"medicines":["药名"]}`;

function parseNames(content: unknown): string[] | undefined {
  if (typeof content !== "string" || !content.trim()) return undefined;
  const parsed = sanitizeAndParseModelJson(content, { allowTrimExtraClosers: true });
  const medicines = parsed.ok ? (parsed.value as { medicines?: unknown } | null)?.medicines : undefined;
  return Array.isArray(medicines) ? medicines.filter((item): item is string => typeof item === "string") : undefined;
}

/** 小任务照抄的药名，之后与确定性读到的过同一道核对（verifiedNames）。不可用时 undefined。 */
function modelNames(text: string, stage: Stage): Promise<string[] | undefined> {
  return primaryModelJsonTask("in_use_medicine_names", stage, [
    { role: "system", content: NAME_SYSTEM },
    { role: "user", content: `病历：\n${text.slice(0, NAME_TASK_RECORD_CHARS)}` },
  ], { maxTokens: 120, timeoutMs: NAME_TASK_TIMEOUT_MS }, parseNames).catch(() => undefined);
}

/** 只留完整的句子；第一句就超长时在逗号处收住。 */
function excerpt(value: string | undefined, max = FIELD_CHARS): string | undefined {
  const text = withoutLabelPlaceholders(value)?.replace(/[\s｜|]+/gu, " ").replace(/[[\]]/gu, "").trim();
  if (!text || /^无[。.]?$/u.test(text)) return undefined;
  if (text.length <= max) return text;
  const head = text.slice(0, max);
  const sentenceEnd = Math.max(...["。", "；", ";"].map((mark) => head.lastIndexOf(mark)));
  const end = sentenceEnd > 0 ? sentenceEnd : Math.max(head.lastIndexOf("，"), head.lastIndexOf(","), head.lastIndexOf("、"));
  return end > 0 ? `${head.slice(0, end)}……` : `${head}……`;
}

/** 说明书要点：适应证、禁忌、注意事项、相互作用各取原句。这一节只作核对背景，用法用量不带。 */
function labelPoints(item: ExternalEvidenceItem, precaution?: string): ExternalEvidenceItem {
  // 与交付的成药风险说明同一套收口：来源站把「本品」换成了商品名，条目编号两栏各从 1 起。
  const note = (value: string | undefined) => excerpt(value && tidiedMedicineLabelNote(value, item.medicineName || item.title));
  const contraindication = [note(item.contraindication), precaution === item.contraindication ? undefined : note(precaution)].filter(Boolean).join(" ");
  const interaction = note(item.interaction);
  return {
    sourceKind: "instruction",
    title: item.title,
    ...(item.medicineName ? { medicineName: item.medicineName } : {}),
    ...(item.publisher ? { publisher: item.publisher } : {}),
    ...(item.specification ? { specification: item.specification } : {}),
    ...(item.fingerprint ? { fingerprint: item.fingerprint } : {}),
    ...(item.url ? { url: item.url } : {}),
    indication: excerpt(item.indication || item.summary),
    ...(contraindication ? { contraindication } : {}),
    ...(interaction ? { interaction } : {}),
  };
}

function localLabel(name: string, ageYears: number | undefined): LabelLookup | undefined {
  const fromEntry = (entry: LocalPatentMedicineEntry, source: LabelSource): LabelLookup => ({
    source,
    item: labelPoints({
      sourceKind: "instruction", title: entry.name, medicineName: entry.name, publisher: entry.manufacturer, specification: entry.specification,
      fingerprint: entry.fingerprint, indication: entry.indication, contraindication: entry.contraindication, interaction: entry.interaction,
      ...(/^https:\/\//iu.test(entry.url) ? { url: entry.url } : {}),
    }, entry.precaution),
  });
  const patent = findLocalPatentMedicineLabel(name);
  if (patent) return fromEntry(patent, "local_patent");
  const western = localWesternLabelsEnabled() ? findLocalWesternMedicineLabels(name, ageYears)[0] : undefined;
  return western ? fromEntry(western, "local_western") : undefined;
}

/** 名称相同，或去掉剂型（查询没写盐类时再去掉盐类）后的通用名相同；不做包含匹配。 */
function sameMedicine(name: string, item: ExternalEvidenceItem): boolean {
  const wanted = parseWesternMedicineName(name);
  return [item.medicineName, item.title].some((value) => {
    if (!value) return false;
    const found = parseWesternMedicineName(value);
    return found.full === wanted.full || found.generic === wanted.generic || (!wanted.salt && found.base === wanted.generic) ||
      patentMedicineBaseName(found.full) === patentMedicineBaseName(wanted.full);
  });
}

async function evimedLabel(name: string): Promise<LabelLookup> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const result = await Promise.race([
    fetchExternalEvidence("instruction", `${name} 说明书`, { count: 6 }).catch(() => undefined),
    new Promise<undefined>((resolve) => { timer = setTimeout(() => resolve(undefined), EVIMED_LABEL_BUDGET_MS); }),
  ]).finally(() => clearTimeout(timer));
  const item = result?.list.find((candidate) => candidate.fingerprint && (candidate.indication || candidate.summary) && sameMedicine(name, candidate));
  return item ? { source: "evimed", item: labelPoints(item) } : { incomplete: !result || (!result.ok && result.reason !== "not_configured") };
}

async function webLabel(name: string): Promise<LabelLookup> {
  // CDSS_WEB_SEARCH=false 时 webSearchGovernedTerm 自己返回空。
  const [page] = await webSearchGovernedTerm(name, "说明书", { count: 5, minAuthority: 3 }).catch(() => []);
  const summary = excerpt(page?.summary, 240);
  if (!page || !summary) return {};
  const source = excerpt([page.siteName, page.title].filter(Boolean).join(" "), 80);
  return { source: "web", web: `- 药名：${name}｜资料摘录：${summary}｜来源：${source}｜URL:${page.url}` };
}

/** 联网检索只收确认是药名的词：药名表、剂型或说明书目录认得出，或两路读法都读到它。 */
async function lookUp(name: string, ageYears: number | undefined, webAllowed: boolean): Promise<LabelLookup> {
  const local = localLabel(name, ageYears);
  if (local) return local;
  const evimed = await evimedLabel(name);
  if (evimed.item || !webAllowed) return evimed;
  return { ...await webLabel(name), incomplete: evimed.incomplete };
}

const SOURCE_LABEL = { local_patent: "药品说明书库", local_western: "药品说明书库", evimed: "EviMed 药品说明书" } as const;

function formatSection(lookups: readonly LabelLookup[]): string {
  const lines = lookups.flatMap((lookup, index) => {
    if (lookup.web) return [lookup.web];
    if (!lookup.item || !lookup.source || lookup.source === "web") return [];
    return [`${formatInstructionEvidenceRecord(lookup.item, `EVID-INST-${String(index + 1).padStart(3, "0")}`)}｜来源：${SOURCE_LABEL[lookup.source]}`];
  });
  return lines.length === 0 ? "" : [
    IN_USE_MEDICINE_SECTION_HEADER,
    "用途：以下是病历记载患者在用或近期用过的药物，供核对基础疾病、重复用药、禁忌和相互作用；不是本次推荐用药的候选。",
    ...lines,
  ].join("\n");
}

const EMPTY_COUNTS = { local_patent: 0, local_western: 0, evimed: 0, web: 0 };

/** 还有来源没应答时把已有内容带出去，但不留底：否则一次超时会让这组药名 30 天都查不到。 */
class IncompleteLabels extends Error {
  constructor(readonly text: string) { super("incomplete"); }
}

async function completeSection(state: CaseState, stage: Stage): Promise<string> {
  const startedAt = Date.now();
  const text = patientRecordText(state);
  if (!text.trim()) return "";
  const recorded = recordedNames(state, text);
  const proposed = await modelNames(text, stage);
  const agreed = new Set(verifiedNames(text, proposed || []));
  // 排序后再查：同一组药名不论从哪一路、按什么次序读到，这一节逐字相同。
  const names = verifiedNames(text, [...recorded, ...agreed]).slice(0, MAX_MEDICINES).sort();
  const webAllowed = names.map((name) => recognizedMedicineName(name) || (recorded.includes(name) && [...agreed].some((other) => sameMention(other, name))));
  const ageYears = authoritativePatientAgeYears(state);
  const counts = { ...EMPTY_COUNTS };
  let missed = 0;
  let source = "cache";
  const compute = async () => {
    source = "lookup";
    const lookups = await Promise.all(names.map((name, index) => lookUp(name, ageYears, webAllowed[index])));
    for (const lookup of lookups) if (lookup.source) counts[lookup.source] += 1; else missed += 1;
    const section = formatSection(lookups);
    if (lookups.some((lookup) => lookup.incomplete && !lookup.source)) throw new IncompleteLabels(section);
    return section;
  };
  const section = names.length === 0 ? "" : await memoizedScopeText("in_use_medicine_labels", [names, webAllowed, ageYears !== undefined && ageYears < 12], compute)
    .catch((error: unknown) => { if (error instanceof IncompleteLabels) return error.text; throw error; });
  // 只记计数：药名与病历内容都不进日志。
  console.info("[tcm-cdss:telemetry] instruction_evidence", {
    stage, names: names.length, recorded: recorded.length, model: proposed ? proposed.length : "unavailable", source: names.length ? source : "none", ...counts, missed, ms: Date.now() - startedAt,
  });
  return section;
}

/** 到了等待上限：确定性读到的药名、本机说明书库查得到的，立即可得。 */
function localOnlySection(state: CaseState): string {
  const names = recordedNames(state, patientRecordText(state)).slice(0, MAX_MEDICINES).sort();
  const ageYears = authoritativePatientAgeYears(state);
  return formatSection(names.map((name) => localLabel(name, ageYears) || {}));
}

export type InUseMedicineLabelOptions = {
  /** 与外部检索同一软等待上限（毫秒）；不给则等到查完。 */
  softDeadlineMs?: number;
  /** 调用方反正要等的另一步：它没结束之前到了上限也接着等。不得拒绝。 */
  whileWaitingFor?: Promise<unknown>;
};

/**
 * 辨证、开方两个阶段证据段里的「在用药物说明书要点」。没有打开、没有在用药、查不到时为空串。
 * 同一份病历同一阶段第二次起用第一次交付的那一段（与外部检索留底同一口径）：赶没赶上等待上限不会让提示词前后不同。
 */
export async function buildInUseMedicineLabelSection(state: CaseState, stage: Stage, options: InUseMedicineLabelOptions = {}): Promise<string> {
  if (!inUseMedicineLabelSectionEnabled()) return "";
  return memoizedScopeText("in_use_medicine_section", [stage, trustedInputText(state)], async () => {
    const complete = completeSection(state, stage).catch(() => undefined);
    const deadlineMs = options.softDeadlineMs;
    if (deadlineMs == null || !Number.isFinite(deadlineMs)) return await complete ?? localOnlySection(state);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<void>((resolve) => { timer = setTimeout(resolve, Math.max(0, deadlineMs)); });
    const reached = Promise.all([deadline, options.whileWaitingFor]).then(() => undefined, () => undefined);
    const section = await Promise.race([complete, reached]);
    clearTimeout(timer);
    if (section !== undefined) return section;
    console.info("[tcm-cdss:timing] instruction_evidence_soft_deadline", { stage, softDeadlineMs: deadlineMs });
    return localOnlySection(state);
  }).catch(() => "");
}

/** 预取：把药名小任务与按药名的检索先跑一遍进各自的缓存；不写交付留底，正式调用仍按自己的等待上限取。 */
export function prefetchInUseMedicineLabels(state: CaseState, stage: Stage): void {
  if (!inUseMedicineLabelSectionEnabled()) return;
  void completeSection(state, stage).catch(() => undefined);
}
