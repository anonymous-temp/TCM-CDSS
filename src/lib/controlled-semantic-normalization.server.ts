import "server-only";

import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import syndromeJson from "../data/tcm-syndrome-lexicon.json" with { type: "json" };
import locationJson from "../data/tcm-location-lexicon.json" with { type: "json" };
import natureJson from "../data/tcm-nature-lexicon.json" with { type: "json" };
import treatmentJson from "../data/tcm-treatment-principle-lexicon.json" with { type: "json" };
import terminologyExtensionsJson from "../data/tcm-clinical-terminology-extensions.json" with { type: "json" };
import formulaJson from "../data/tcm-formula-governed-catalog.json" with { type: "json" };
import icd10Json from "../data/icd10-diagnosis-index.json" with { type: "json" };
import { caseTextHasMedicineClinicalConcept, MEDICINE_CLINICAL_CONCEPTS } from "./medicine-clinical-concepts";
import { affirmedClinicalText } from "./clinical-polarity";
import {
  controlledTermMatch,
  prefilterControlledSemanticCandidates,
  type ControlledSemanticCandidate,
  type ControlledSemanticDecision,
  type ControlledSemanticNamespace,
  type ControlledSemanticTarget,
  type ControlledTerminologyMapping,
  validatedClosedSetDecision,
} from "./controlled-semantic-normalization";
import {
  createTextModelClient,
  getControlledTerminologyModelConfig,
  getPublicTextModelStatus,
  textModelRequestTuning,
} from "./text-model";
import { semanticPrompt } from "./m03-terminology-prompt";
import { decisionRole } from "./decision-shadow.server";
import { decideTerminology, shadowTerminology, terminologyDecisionEligible } from "./terminology-decision.server";
import { observeModelTask } from "./cdss-model-task-telemetry";

type CanonicalRow = { id: string; canonical: string; aliases?: string[]; termClass?: string };
type FormulaRow = { id: string; name: string; aliases?: string[]; identityLockEligible?: boolean; scope?: "lineage" };
type Icd10Row = { code: string; name: string; aliases?: string[]; level: string };
// 口语症状的输入可能是一整段病历。仅保存摘要、候选位置、置信度和写入时间。
// 摘要绑定版本、完整候选顺序和原输入，取回后从当前闭集读取真实编号与名称。
type CacheEntry = { key: string; position: number; confidence: number; createdAt: string };
type CacheFile = { schemaVersion: "controlled-semantic-cache-v2"; entries: CacheEntry[] };
type JsonRecord = Record<string, unknown>;

// 必须 ≥ extractM03Targets 的结构性最大值，否则末尾 slice 会**静默丢弃** target。
// 结构上限 = 主证1 + 中医鉴别3 + 病位4 + 病性4 + 治则1 + 方名4 + 西医主诊1 + 西医鉴别4
//          + 中成药概念(结论)1 + 中成药概念(口语)1 = 24。
// 此前是 14，而当时结构上限已是 19——被丢掉的正是**最后 push 的中成药概念 target**，
// 也就是审查指出的"中成药召回唯一的语义补位"。病例的鉴别/病位/病性条目一多，
// 这条补位就无声消失，中成药路径退回 40 条硬编码正则。
// max_tokens 同步抬高：每条 decision 约 50 token，24 条需要约 1200，900 装不下。
// 必须 ≤ diagnosis-types.ts 里 terminologyMappings 的 `.max(20)`——那一侧超限即**整段清空**，
// 不是截断。此前这里是 24：结论最丰富的病例（21 条起）反而完全拿不到国标术语双显，
// 医生的术语确认动作也会以 409 terminology_suggestion_not_current 被拒。
// 失败方向与直觉相反：越完整的诊断越拿不到国标名。上限一致性由 test:guard-symmetry 钉住。
const MAX_TARGETS_PER_CALL = 20;
const MAX_CACHE_ENTRIES = 4_000;
// 单次闭集调用的时限。2026-09-20 起只调一次（此前两腿并行 + 一条补跑腿，共享 25s 总预算）。
const CLOSED_SET_TIMEOUT_MS = 12_000;

// 未映射短 TTL 缓存：模型**有响应但弃权或置信度不足**的目标，在 TTL 内不再重复发起闭集调用。
// 同一 M03 请求会跑两遍 prepare（梯子预处理 + 复核前 finalize），修复轮还会再来一遍——
// 没有这层时每一遍都为同一批注定映射不上的目标重复调用（实测两遍共 60s+）。
// 传输失败/超时不进此缓存，保持可用性语义：下次照常重试。
const NO_MAPPING_TTL_MS = 10 * 60_000;
const NO_MAPPING_MAX_ENTRIES = 2_000;
const noMappingCache = new Map<string, { expiresAt: number; candidateFingerprint: string }>();
function rememberNoMapping(key: string, fingerprint: string): void {
  if (noMappingCache.size >= NO_MAPPING_MAX_ENTRIES) noMappingCache.clear();
  noMappingCache.set(key, { expiresAt: Date.now() + NO_MAPPING_TTL_MS, candidateFingerprint: fingerprint });
}
function hasFreshNoMapping(key: string, fingerprint: string): boolean {
  const entry = noMappingCache.get(key);
  return Boolean(entry && entry.expiresAt > Date.now() && entry.candidateFingerprint === fingerprint);
}
const PROBE_CACHE_TTL_MS = 5 * 60_000;

const clinicalExtensions = terminologyExtensionsJson as {
  treatmentAliasAugmentations?: Array<{ targetCanonical: string; aliases: string[] }>;
  treatmentEntries?: CanonicalRow[];
};
const treatmentAliasAugmentations = new Map(
  (clinicalExtensions.treatmentAliasAugmentations || [])
    .map((item) => [item.targetCanonical, item.aliases] as const),
);

const canonicalCandidates = (rows: readonly CanonicalRow[]): ControlledSemanticCandidate[] =>
  rows
    .filter((row) => row.termClass !== "category_heading")
    .map((row) => ({ id: row.id, canonical: row.canonical, aliases: row.aliases || [] }));

const CANDIDATES: Record<ControlledSemanticNamespace, ControlledSemanticCandidate[]> = {
  tcm_syndrome: canonicalCandidates((syndromeJson as { entries: CanonicalRow[] }).entries),
  tcm_location: canonicalCandidates((locationJson as { entries: CanonicalRow[] }).entries),
  tcm_nature: canonicalCandidates((natureJson as { entries: CanonicalRow[] }).entries),
  tcm_treatment_principle: [
    ...(treatmentJson as { entries: CanonicalRow[] }).entries.map((row) => ({
      ...row,
      aliases: [...new Set([...(row.aliases || []), ...(treatmentAliasAugmentations.get(row.canonical) || [])])],
    })),
    ...(clinicalExtensions.treatmentEntries || []),
  ]
    .filter((row) => row.termClass !== "category_heading")
    .map((row) => ({ id: row.id, canonical: row.canonical, aliases: row.aliases || [] })),
  tcm_formula: (formulaJson as { entries: FormulaRow[] }).entries
    .filter((row) => row.identityLockEligible && row.scope !== "lineage")
    .map((row) => ({ id: row.id, canonical: row.name, aliases: row.aliases || [] })),
  medicine_clinical_concept: MEDICINE_CLINICAL_CONCEPTS.map((row, index) => ({
    id: `MED-CONCEPT-${String(index + 1).padStart(3, "0")}`,
    canonical: row.key,
    aliases: [],
    metadata: { axis: row.axis },
  })),
  icd10: (icd10Json as { entries: Icd10Row[] }).entries.map((row) => ({
    id: row.code,
    canonical: row.name,
    aliases: row.aliases || [],
    metadata: { level: row.level },
  })),
};

const memoryCache = new Map<string, CacheEntry>();
let loading: Promise<void> | undefined;
let cacheWriteChain = Promise.resolve();
let probeCache: { expiresAt: number; value: Awaited<ReturnType<typeof runProbe>> } | undefined;

function enabled(): boolean {
  return process.env.CONTROLLED_TERMINOLOGY_NORMALIZATION !== "false";
}

/**
 * 成药临床概念那两项（结论串、病历原文）什么时候问模型（第一一七轮，CDSS_TERMINOLOGY_CONCEPT_TARGETS，缺省 always＝原样每例都问）。
 *
 * 这两项是每一份辨证都要发一次闭集调用的原因：输入是本例独有的整段文字，进不了缓存；候选是全部 80 个概念，两项合计占提示词九成以上
 *（仓库夹具 22 份辨证结果：每份都发了调用，提示词平均一万五千字，其中这两项各约七千字）。题面问的却是「是否语义等价」——
 * 一段话不会与一个概念词等价，所以几乎每次都答 null（第一一六轮记的「术语调用几乎每例都答 none」）。
 * 它们本来的用途是兜底：病历是口语写的（「心窝子疼」「一天跑五六趟厕所」）、受治理概念表一个都读不出时，中成药检索没有入口。
 *
 * backstop：只在这种时候问——概念表从病历肯定的内容里读不出任何概念。读得出时中成药检索已有入口，这两项不问；
 * 其余术语都命中缓存的辨证因此一次闭集调用都不发。它会少掉「概念表读得出、模型又另给了一个概念」的那几条映射，
 * 所以先在开关后面：遥测 terminology_call 每次记这两项问没问、采没采、概念表读不读得出，按它算清少掉多少再定。
 */
function conceptTargetsMode(): "always" | "backstop" {
  return process.env.CDSS_TERMINOLOGY_CONCEPT_TARGETS?.trim().toLowerCase() === "backstop" ? "backstop" : "always";
}

/** 概念表从病历肯定的内容里读不读得出概念：中成药检索的病例侧读法（阳性事实 × casePattern）在这里的近似，只用确定性极性。 */
function recordStatesMedicineConcept(patientNarrative: string): boolean {
  return caseTextHasMedicineClinicalConcept(affirmedClinicalText(patientNarrative, "affirmed") || "");
}

function cachePath(): string {
  const configured = process.env.CONTROLLED_TERMINOLOGY_CACHE_PATH?.trim();
  return configured ? resolve(configured) : resolve(process.cwd(), "artifacts/runtime/controlled-terminology-cache.json");
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function candidateFingerprint(target: ControlledSemanticTarget): string {
  return sha256(JSON.stringify(target.candidates));
}

function confidenceFloor(): number {
  const value = Number(process.env.CONTROLLED_TERMINOLOGY_MIN_CONFIDENCE || 0.8);
  return Number.isFinite(value) ? Math.min(0.99, Math.max(0.5, value)) : 0.8;
}

function targetCacheKey(target: ControlledSemanticTarget, model: string): string {
  return sha256(JSON.stringify([
    target.namespace,
    target.fieldPath,
    target.input,
    model,
    confidenceFloor(),
    candidateFingerprint(target),
  ]));
}

function rememberMapping(target: ControlledSemanticTarget, model: string, accepted: NonNullable<ReturnType<typeof validatedClosedSetDecision>>): string {
  const key = targetCacheKey(target, model);
  const position = target.candidates.indexOf(accepted.candidate);
  if (position < 0) throw new Error("terminology candidate outside current set");
  memoryCache.set(key, { key, position, confidence: accepted.confidence, createdAt: new Date().toISOString() });
  if (memoryCache.size > MAX_CACHE_ENTRIES) memoryCache.delete(memoryCache.keys().next().value!);
  return key;
}

function loadCache() {
  return loading ??= readStoredCache();
}

async function readStoredCache(): Promise<void> {
  try {
    const parsed = JSON.parse(await readFile(cachePath(), "utf8")) as Partial<CacheFile>;
    if (parsed.schemaVersion !== "controlled-semantic-cache-v2" || !Array.isArray(parsed.entries)) return;
    for (const entry of parsed.entries.slice(0, MAX_CACHE_ENTRIES).reverse()) {
      if (!entry) continue;
      const { key, position, confidence, createdAt } = entry;
      if (typeof key !== "string" || !/^[a-f0-9]{64}$/.test(key) || !Number.isSafeInteger(position) || position < 0 ||
          !Number.isFinite(confidence) || confidence < confidenceFloor() || confidence > 1 ||
          typeof createdAt !== "string" || !Number.isFinite(Date.parse(createdAt))) continue;
      memoryCache.set(key, { key, position, confidence, createdAt: new Date(createdAt).toISOString() });
    }
  } catch {
    // First run or a corrupt optional cache must never block clinical reasoning.
  }
}

async function persistCache(): Promise<void> {
  const target = cachePath();
  const temporary = `${target}.${process.pid}.tmp`;
  const entries = [...memoryCache.values()]
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
    .slice(0, MAX_CACHE_ENTRIES);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(temporary, JSON.stringify({
    schemaVersion: "controlled-semantic-cache-v2",
    entries,
  } satisfies CacheFile, null, 2), { encoding: "utf8", mode: 0o600 });
  await rename(temporary, target);
}

function queueCacheWrite(): void {
  cacheWriteChain = cacheWriteChain.then(persistCache, persistCache).catch((error) => {
    console.warn("[tcm-cdss:terminology] semantic mapping cache write unavailable", {
      reason: error instanceof Error ? error.message : "cache_write_error",
    });
  });
}

async function persistCacheAndVerifyEntry(key: string): Promise<boolean> {
  const scheduledWrite = cacheWriteChain.then(persistCache, persistCache);
  cacheWriteChain = scheduledWrite.catch((error) => {
    console.warn("[tcm-cdss:terminology] semantic mapping cache verification unavailable", {
      reason: error instanceof Error ? error.message : "cache_verify_error",
    });
  });
  try {
    await scheduledWrite;
    const parsed = JSON.parse(await readFile(cachePath(), "utf8")) as Partial<CacheFile>;
    return parsed.schemaVersion === "controlled-semantic-cache-v2" &&
      (parsed.entries || []).some((entry) => entry?.key === key);
  } catch {
    return false;
  }
}

function makeTarget(
  key: string,
  namespace: ControlledSemanticNamespace,
  fieldPath: string,
  inputValue: unknown,
  limit = 24,
): ControlledSemanticTarget | undefined {
  const input = typeof inputValue === "string" ? inputValue.trim() : "";
  if (!input) return undefined;
  if (controlledTermMatch(CANDIDATES[namespace], input) === "exact") return undefined;
  const candidates = prefilterControlledSemanticCandidates(input, CANDIDATES[namespace], limit);
  return candidates.length > 0 ? { key, namespace, fieldPath, input, candidates } : undefined;
}

function asRecord(value: unknown): JsonRecord {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as JsonRecord
    : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function extractM03Targets(reasoning: JsonRecord, patientNarrative = ""): ControlledSemanticTarget[] {
  const targets: Array<ControlledSemanticTarget | undefined> = [];
  const push = (
    namespace: ControlledSemanticNamespace,
    fieldPath: string,
    value: unknown,
    limit?: number,
  ) => targets.push(makeTarget(`m${targets.length + 1}`, namespace, fieldPath, value, limit));
  const overview = asRecord(reasoning.overview);
  const pathogenesis = asRecord(reasoning.pathogenesis);
  const therapy = asRecord(reasoning.therapy);
  const westernDiagnosis = asRecord(reasoning.westernDiagnosis);
  const westernPrimary = asRecord(westernDiagnosis.primary);
  push("tcm_syndrome", "overview.primarySyndrome", overview.primarySyndrome, 28);
  asArray(overview.tcmDifferentials).slice(0, 3).forEach((item: unknown, index: number) =>
    push("tcm_syndrome", `overview.tcmDifferentials.${index}.syndrome`, asRecord(item).syndrome, 24));
  asArray(asRecord(pathogenesis.locationDifferentiation).items).slice(0, 4).forEach((value: unknown, index: number) =>
    push("tcm_location", `pathogenesis.locationDifferentiation.items.${index}`, value, 18));
  asArray(asRecord(pathogenesis.natureDifferentiation).items).slice(0, 4).forEach((value: unknown, index: number) =>
    push("tcm_nature", `pathogenesis.natureDifferentiation.items.${index}`, value, 18));
  push("tcm_treatment_principle", "therapy.overallPrinciple", therapy.overallPrinciple, 20);
  asArray(overview.recommendedFormulaNames).slice(0, 4).forEach((value: unknown, index: number) =>
    push("tcm_formula", `overview.recommendedFormulaNames.${index}`, value, 20));
  if (westernPrimary.status === "考虑") {
    push("icd10", "westernDiagnosis.primary.name", westernPrimary.name, 24);
  }
  // 鉴别诊断此前**完全不进归一**，只有 primary 进。而去重恰恰发生在鉴别列表上：
  // westernDifferentialIdentity 退回 clinical-terminology.ts 里那 6 条硬编码规则，
  // 于是「COPD」与「慢性阻塞性肺疾病」「胃食管反流病」与「反流性食管炎」被判成两个身份，
  // 医生看到同一个诊断列两遍（那个函数的注释本身就在讲要防这件事）。
  // ICD 索引没有同义词层（aliases 就是名称本身，COPD/上感/慢性阻塞性肺疾病 全未收），
  // 所以补同义词表没用——正确解法是让这批也走 LLM 闭集映射，落到同一个 ICD 编码上。
  asArray(westernDiagnosis.differentials).slice(0, 4).forEach((item: unknown, index: number) =>
    push("icd10", `westernDiagnosis.differentials.${index}.name`, asRecord(item).name, 24));
  // backstop 档：概念表从病历里读得出概念时，下面两项都不问（见 conceptTargetsMode）。
  if (conceptTargetsMode() === "backstop" && recordStatesMedicineConcept(patientNarrative)) {
    return targets.filter((item): item is ControlledSemanticTarget => Boolean(item)).slice(0, MAX_TARGETS_PER_CALL);
  }
  const medicineConceptInput = [
    westernPrimary.name,
    overview.primarySyndrome,
    overview.overallPathogenesis,
    therapy.overallMethod,
  ].filter((value) => typeof value === "string" && value.trim()).join("；");
  push(
    "medicine_clinical_concept",
    "retrieval.medicineClinicalConcept.primary",
    medicineConceptInput,
    CANDIDATES.medicine_clinical_concept.length,
  );
  // 上面那条的输入全是 M03 的**结论字段**（诊断名/证候/病机/治法），覆盖不到
  // "医生用口语写了一个症状"这个场景——而中成药召回的准入门槛正是 40 条硬编码正则概念
  // （medicine-clinical-concepts.ts），「心窝子疼」「胃口那块儿烧得慌」「一天跑五六趟厕所」
  // 一个都不命中，整条中成药路径直接零候选。
  // 一个 target 只产出一个 candidateId，所以这里**另开一条**以病历原文为输入的映射，
  // 让口语症状也能落到受控概念上；两条互不覆盖，合起来支持"结论概念 + 口语概念"并存。
  if (patientNarrative && patientNarrative.trim()) {
    push(
      "medicine_clinical_concept",
      "retrieval.medicineClinicalConcept.narrative",
      patientNarrative,
      CANDIDATES.medicine_clinical_concept.length,
    );
  }
  return targets.filter((item): item is ControlledSemanticTarget => Boolean(item)).slice(0, MAX_TARGETS_PER_CALL);
}

function parseDecisionPayload(value: unknown, targets: readonly ControlledSemanticTarget[]): ControlledSemanticDecision[] {
  const root = typeof value === "string"
    ? (() => {
        try {
          const start = value.indexOf("{");
          const end = value.lastIndexOf("}");
          return start >= 0 && end > start ? JSON.parse(value.slice(start, end + 1)) : null;
        } catch {
          return null;
        }
      })()
    : value;
  const decisions = root && typeof root === "object" ? (root as { decisions?: unknown }).decisions : undefined;
  if (!Array.isArray(decisions)) return [];
  const targetKeys = new Set(targets.map((target) => target.key));
  return decisions.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const key = (item as { key?: unknown }).key;
    const candidateId = (item as { candidateId?: unknown }).candidateId;
    const confidence = (item as { confidence?: unknown }).confidence;
    if (typeof key !== "string" || !targetKeys.has(key)) return [];
    if (candidateId !== null && typeof candidateId !== "string") return [];
    if (typeof confidence !== "number" || !Number.isFinite(confidence)) return [];
    return [{ key, candidateId, confidence }];
  });
}

async function callClosedSetModel(
  targets: readonly ControlledSemanticTarget[],
  signal?: AbortSignal,
  timeoutMs = CLOSED_SET_TIMEOUT_MS,
  task = "controlled_terminology",
): Promise<ControlledSemanticDecision[]> {
  if (signal?.aborted) return [];
  const config = getControlledTerminologyModelConfig();
  if (!config.configured) return [];
  const client = createTextModelClient(config, { retryOwner: "application" });
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), Math.max(1, timeoutMs));
  try {
    const completion = await observeModelTask({ task, stage: "shared", model: config.model }, () => client.chat.completions.create({
      model: config.model,
      messages: [
        { role: "system", content: "你只执行闭集术语等价映射；候选外一律弃权。" },
        { role: "user", content: semanticPrompt(targets) },
      ],
      temperature: 0,
      max_tokens: 1800,
      stream: false,
      // 闭集映射是微型 JSON 合同。V4 Flash 不显式禁用思考时会先烧推理预算，单次调用被
      // 25s 超时打满、重试再烧一轮——实测占掉 M03 合并后 60s+ 且常空手而归（其它轻量语义层
      // 全部带此参数，唯独这里漏了）。禁用后单次应回到秒级。
      ...textModelRequestTuning(config.model, { reasoningEffort: "low", thinkingEnabled: false }),
      response_format: { type: "json_object" },
    }, { signal: controller.signal }));
    return parseDecisionPayload(completion.choices[0]?.message?.content, targets);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

/** 现行路径：发出闭集调用、通知调用方，再等结果（顺序与第一一六轮之前相同）。 */
async function callAndNotify(
  targets: readonly ControlledSemanticTarget[],
  signal: AbortSignal | undefined,
  onModelRequest: (() => void) | undefined,
): Promise<ControlledSemanticDecision[]> {
  const pending = callClosedSetModel(targets, signal);
  onModelRequest?.();
  return pending;
}

/**
 * terminology_pick=on：能逐词单选的问决策模型，同时照发现行闭集调用（不多等）。分两份发：问不了决策模型的词（成药临床概念等）
 * 一份，能问的词一份；决策模型对能问的词全部高把握时撤掉后一份，否则灰区与没回来的词用后一份的结果。
 */
async function decideAndCall(
  targets: readonly ControlledSemanticTarget[],
  narrative: string,
  signal: AbortSignal | undefined,
  onModelRequest: (() => void) | undefined,
) {
  const eligible = targets.filter(terminologyDecisionEligible);
  const others = targets.filter((target) => !terminologyDecisionEligible(target));
  const eligibleCall = new AbortController();
  const otherDecisions = others.length ? callClosedSetModel(others, signal) : Promise.resolve<ControlledSemanticDecision[]>([]);
  const eligibleDecisions = eligible.length
    ? callClosedSetModel(eligible, signal ? AbortSignal.any([signal, eligibleCall.signal]) : eligibleCall.signal)
    : Promise.resolve<ControlledSemanticDecision[]>([]);
  onModelRequest?.();
  const resolved = await Promise.all(eligible.map(async (target) => [target, await decideTerminology(target, narrative, signal)] as const));
  const unsettled = resolved.filter(([, result]) => result.status === "gray" || result.status === "failed");
  if (eligible.length && unsettled.length === 0) eligibleCall.abort();
  const picked = new Map(resolved.flatMap(([target, result]) =>
    result.status === "accepted" || result.status === "abstained" ? [[target.key, result] as const] : []));
  if (eligible.length) {
    console.info("[tcm-cdss:telemetry] terminology_pick", {
      asked: eligible.length,
      accepted: resolved.filter(([, result]) => result.status === "accepted").length,
      abstained: resolved.filter(([, result]) => result.status === "abstained").length,
      gray: resolved.filter(([, result]) => result.status === "gray").length,
      failed: resolved.filter(([, result]) => result.status === "failed").length,
      byClosedSetCall: others.length,
      callDropped: unsettled.length === 0,
    });
  }
  return { decisions: [...await otherDecisions, ...await eligibleDecisions], picked };
}

function replaceSentinelJson(content: string, transform: (value: JsonRecord) => JsonRecord): string {
  return content.replace(
    /<!-- DIAGNOSIS_JSON_START -->\s*([\s\S]*?)\s*<!-- DIAGNOSIS_JSON_END -->/g,
    (match, jsonText: string) => {
      try {
        const parsed = JSON.parse(jsonText);
        if (!parsed || typeof parsed !== "object") return match;
        return `<!-- DIAGNOSIS_JSON_START -->\n${JSON.stringify(transform(parsed), null, 2)}\n<!-- DIAGNOSIS_JSON_END -->`;
      } catch {
        return match;
      }
    },
  );
}

export async function annotateM03ControlledTerminology(
  content: string,
  signal?: AbortSignal,
  // 病历原文。用于让口语症状也能映射到受控中成药概念——M03 结论字段覆盖不到"医生用口语
  // 写了一个症状"这个场景。缺省为空串时行为与此前完全一致。
  patientNarrative = "",
  // 只在术语归一真的要发网络请求时回调一次（全部命中缓存、没有目标时不回调）：调用方据此提前做别的事，不改本函数结果。
  onModelRequest?: () => void,
): Promise<string> {
  if (!enabled() || signal?.aborted) return content;
  const config = getControlledTerminologyModelConfig();
  if (!config.configured) return content;
  let reasoning: JsonRecord | undefined;
  content.replace(
    /<!-- DIAGNOSIS_JSON_START -->\s*([\s\S]*?)\s*<!-- DIAGNOSIS_JSON_END -->/,
    (_match, jsonText: string) => {
      try {
        const parsed = JSON.parse(jsonText);
        if (parsed?.stage === "diagnose") reasoning = parsed;
      } catch {
        reasoning = undefined;
      }
      return _match;
    },
  );
  if (!reasoning) return content;
  const startedAt = Date.now();
  const targets = extractM03Targets(reasoning, patientNarrative);
  // 每次归一记一行（只有计数，不带病历文字与术语）：各类术语几项、命中缓存几项、问了模型几项、采了几项；成药概念两项问没问、概念表读不读得出。
  const tally = (list: readonly ControlledSemanticTarget[]) => {
    const counts: Partial<Record<ControlledSemanticNamespace, number>> = {};
    for (const { namespace } of list) counts[namespace] = (counts[namespace] || 0) + 1;
    return counts;
  };
  const report = (detail: { asked: readonly ControlledSemanticTarget[]; answered: number; mappings: readonly ControlledTerminologyMapping[]; freshNoMapping: number }) => {
    const conceptsAsked = detail.asked.filter((target) => target.namespace === "medicine_clinical_concept").length;
    console.info("[tcm-cdss:telemetry] terminology_call", JSON.stringify({
      conceptTargets: conceptTargetsMode(), recordStatesConcept: recordStatesMedicineConcept(patientNarrative), conceptsAsked,
      conceptsAccepted: detail.mappings.filter((item) => item.namespace === "medicine_clinical_concept" && item.cache === "miss").length,
      targets: targets.length, cacheHits: detail.mappings.filter((item) => item.cache === "hit").length, freshNoMapping: detail.freshNoMapping,
      called: detail.asked.length > 0, asked: tally(detail.asked), answered: detail.answered,
      accepted: tally(detail.mappings.filter((item) => item.cache === "miss").map((item) => ({ namespace: item.namespace }) as ControlledSemanticTarget)),
      candidates: detail.asked.reduce((sum, target) => sum + target.candidates.length, 0), ms: Date.now() - startedAt,
    }));
  };
  if (targets.length === 0) {
    report({ asked: [], answered: 0, mappings: [], freshNoMapping: 0 });
    return content;
  }
  await loadCache();
  const mappings: ControlledTerminologyMapping[] = [];
  const misses: ControlledSemanticTarget[] = [];
  for (const target of targets) {
    const key = targetCacheKey(target, config.model);
    const cached = memoryCache.get(key);
    const candidate = cached && target.candidates[cached.position];
    if (cached && candidate && cached.confidence >= confidenceFloor()) {
      mappings.push({
        namespace: target.namespace,
        fieldPath: target.fieldPath,
        originalText: target.input,
        candidateId: candidate.id,
        canonical: candidate.canonical,
        resolvedBy: "deepseek_closed_set",
        status: "suggested",
        confidence: cached.confidence,
        model: config.model,
        cache: "hit",
      });
    } else {
      misses.push(target);
    }
  }
  const modelMisses = misses.filter((target) => !hasFreshNoMapping(
    targetCacheKey(target, config.model),
    candidateFingerprint(target),
  ));
  let answered = 0;
  const called = modelMisses.length > 0 && !signal?.aborted;
  if (called) {
    const role = decisionRole("terminology_pick");
    const minimumConfidence = confidenceFloor();
    const { decisions, picked } = role === "on"
      ? await decideAndCall(modelMisses, patientNarrative, signal, onModelRequest)
      : { decisions: await callAndNotify(modelMisses, signal, onModelRequest), picked: new Map<string, never>() };
    const decisionsByKey = new Map(decisions.map((item) => [item.key, item]));
    answered = decisionsByKey.size + picked.size;
    if (role === "shadow") shadowTerminology(modelMisses, decisionsByKey, minimumConfidence, patientNarrative);
    for (const target of modelMisses) {
      const byDecision = picked.get(target.key);
      if (byDecision) {
        // 决策模型的结论不写两种缓存：角色一关就回到现行结果；同一请求的重放由模型调用记忆承担。
        if (byDecision.status === "accepted") {
          mappings.push({
            namespace: target.namespace,
            fieldPath: target.fieldPath,
            originalText: target.input,
            candidateId: byDecision.candidate.id,
            canonical: byDecision.candidate.canonical,
            resolvedBy: "deepseek_closed_set",
            status: "suggested",
            confidence: byDecision.confidence,
            model: "decision-model",
            cache: "miss",
          });
        }
        continue;
      }
      const accepted = validatedClosedSetDecision(target, decisionsByKey.get(target.key), minimumConfidence);
      if (!accepted) {
        // 只有模型确实对该目标给出了裁决（含 candidateId=null 弃权）才负缓存；
        // 没返回该 key（超时/传输失败）时不缓存，保持重试语义。
        if (decisionsByKey.has(target.key)) {
          rememberNoMapping(targetCacheKey(target, config.model), candidateFingerprint(target));
        }
        continue;
      }
      const mapping: ControlledTerminologyMapping = {
        namespace: target.namespace,
        fieldPath: target.fieldPath,
        originalText: target.input,
        candidateId: accepted.candidate.id,
        canonical: accepted.candidate.canonical,
        resolvedBy: "deepseek_closed_set",
        status: "suggested",
        confidence: accepted.confidence,
        model: config.model,
        cache: "miss",
      };
      mappings.push(mapping);
      rememberMapping(target, config.model, accepted);
    }
    if (mappings.some((item) => item.cache === "miss" && item.model === config.model)) queueCacheWrite();
  }
  report({ asked: called ? modelMisses : [], answered, mappings, freshNoMapping: misses.length - modelMisses.length });
  if (mappings.length === 0) return content;
  return replaceSentinelJson(content, (parsed) => ({
    ...parsed,
    terminologyMappings: mappings,
  }));
}

async function runProbe() {
  const config = getControlledTerminologyModelConfig();
  if (!enabled()) return { ok: false, reason: "disabled" as const, model: getPublicTextModelStatus(config) };
  if (!config.configured) return { ok: false, reason: "not_configured" as const, model: getPublicTextModelStatus(config) };
  const target = makeTarget("probe", "tcm_syndrome", "probe", "痰热扰神证", 12);
  if (!target) return { ok: false, reason: "candidate_prefilter_unavailable" as const, model: getPublicTextModelStatus(config) };
  const decisions = await callClosedSetModel([target], undefined, CLOSED_SET_TIMEOUT_MS, "controlled_terminology_probe");
  const accepted = validatedClosedSetDecision(
    target,
    decisions.find((item) => item.key === "probe"),
    confidenceFloor(),
  );
  const valid = accepted?.candidate.canonical === "痰火扰神";
  if (!valid || !accepted) {
    return {
      ok: false,
      reason: "semantic_mapping_mismatch" as const,
      model: getPublicTextModelStatus(config),
      expectedCandidate: "痰火扰神",
      selectedCandidate: accepted?.candidate.canonical,
      confidence: accepted?.confidence,
      persistentCacheVerified: false,
    };
  }
  await loadCache();
  const key = rememberMapping(target, config.model, accepted);
  const persistentCacheVerified = await persistCacheAndVerifyEntry(key);
  return {
    ok: persistentCacheVerified,
    reason: persistentCacheVerified ? "ok" as const : "cache_persistence_unavailable" as const,
    model: getPublicTextModelStatus(config),
    expectedCandidate: "痰火扰神",
    selectedCandidate: accepted.candidate.canonical,
    confidence: accepted.confidence,
    persistentCacheVerified,
  };
}

export async function probeControlledTerminologyModel() {
  if (probeCache && probeCache.expiresAt > Date.now()) return { ...probeCache.value, cached: true };
  const value = await runProbe();
  probeCache = { expiresAt: Date.now() + PROBE_CACHE_TTL_MS, value };
  return { ...value, cached: false };
}

export function getControlledTerminologyNormalizationStatus() {
  const config = getControlledTerminologyModelConfig();
  return {
    enabled: enabled(),
    mode: "deterministic_exact_then_prefilter_then_single_closed_set_call",
    replacementPolicy: "suggestion_only_until_clinician_confirmation",
    model: getPublicTextModelStatus(config),
    minimumConfidence: confidenceFloor(),
    cache: {
      pathConfigured: Boolean(process.env.CONTROLLED_TERMINOLOGY_CACHE_PATH?.trim()),
      persistentFile: cachePath(),
      entryCount: memoryCache.size,
    },
    forbiddenNamespaces: ["tcm_herb_identity", "dose_boundary", "deterministic_red_flag_floor"],
  };
}
