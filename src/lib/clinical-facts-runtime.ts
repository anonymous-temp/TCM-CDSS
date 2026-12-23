import type { CaseState } from "./diagnosis-types";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { getPrimaryTextModelConfig, createTextModelClient, isApprovedTextModel, textModelConfigForModel, textModelRequestTuning } from "./text-model";
import {
  CLINICAL_FACTS_EXTRACTOR_VERSION,
  CLINICAL_FACTS_PROMPT_VERSION,
  clinicalFactsReviewSettled,
  encounterScopeAwaitingConfirmation,
  extractClinicalFacts,
  extractClinicalFactsAnswerDelta,
  type ClinicalFacts,
  type ClinicalFactsAnswerDeltaFailure,
  type ClinicalFactsModelIdentity,
  type ClinicalFactsUnavailableReason,
  type FactsLlmCall,
  type ClinicalFactsPhase,
} from "./clinical-facts";
import { answerDeltaBaseUsable, answerDeltaCandidates, mergeAnswerDeltaFacts, mergeAnswerDeltaScreen, type AnswerDeltaCandidate } from "./clinical-facts-answer-delta";
import { clinicalFactsAnswerDeltaEnabled } from "./clinical-facts-answer-delta-switch";
import { authoritativePatientAgeYears, patientSexText, recordMentionPolarityAt, sanitizeCaseStateForModel, trustedInputText } from "./diagnosis-safety";
import { assessPregnancyState } from "./clinical-state";
import type { DiscriminatorScreen } from "./redflag-discriminators";
import { parseCustomerId } from "./customer-id";
import { observeModelTask } from "./cdss-model-task-telemetry";
import { clinicalFactsStoreEnabled, clinicalFactsStoreKey, readPersistedClinicalFacts, writePersistedClinicalFacts } from "./clinical-facts-store.server";
import { abortable } from "./model-call-memo.server";
import { skipStageResultStore } from "./stage-generation-outcome.server";

export { CLINICAL_FACTS_EXTRACTOR_VERSION, CLINICAL_FACTS_PROMPT_VERSION } from "./clinical-facts";

/**
 * LLM 临床语义红旗层的运行时接线。
 *
 * 默认启用；仅当 `CDSS_CLINICAL_FACTS_BACKSTOP === "false"` 时关闭。确定性层负责危急生命体征与明确高置信
 * 事实，LLM 层负责口语、组合语义、否定和时序。模型结论必须通过 schema 与原文引用校验后才可进入
 * 追加提醒/澄清链；它不单独拥有硬红旗门权。
 * 抽取失败(模型不可用/超时/输出非法)清除陈旧 finding，并显式标记 semantic unavailable，供安全门在
 * 允许 M03 继续分析的同时阻断静默处方升级。
 */

// v9（2026-09-25）：复核/裁决相位删除，签名载荷里的 encounterScope 不再带 reviewAgreement、modelTrace
// 只剩 extractor。版本升级让 v8 旧快照在版本校验处即失效并重抽，而不是靠 HMAC 偶然对不上。
export const CLINICAL_FACTS_ATTESTATION_VERSION = "tcm-cdss-clinical-facts-attestation-v10";
export const CLINICAL_FACTS_CACHE_TTL_MS = 5 * 60_000;
// A signed M03 may legitimately consume the full 180s orchestration budget, and one bounded M04
// regeneration can extend the same unchanged chain beyond the ordinary semantic cache TTL. Routes
// may opt into this ceiling only after they have verified the stage signature that binds the exact
// case state. The normal red-flag/question/diagnose cache policy remains unchanged.
export const CLINICAL_FACTS_SIGNED_CHAIN_CACHE_TTL_MS = 10 * 60_000;
/**
 * 空红旗结果的短 TTL。2026-08-08 由 30s 抬到 150s，理由与边界如下——
 *
 * 现象：prod 集实测 diagnose+prescribe p50 57.4s、488/488 全部 > 30s。于是"无红旗"这个多数
 * 病例在走到 M05 时必然过期，assess 路由触发 extract+review 两次串行模型调用，把一个对外声称
 * "完全确定性"的阶段拖到 p50 7.0s / p90 17.5s。
 *
 * 为什么抬它不等于放宽陈旧风险：内容陈旧由 sourceFingerprint 全额覆盖（:447 要求指纹逐字节
 * 相等，病历改一个字就重抽），版本陈旧由 attestation/extractor/prompt 三个版本字段覆盖。
 * 时间 TTL 在这三者之上只剩一件事：对**同一段文本**再抽一次样。同一输入的第二次抽样并不能发现
 * 新的临床内容，只是同一张彩票再买一次；而第一次抽样已经过 schema 与原文接地校验。所以这里
 * 让渡的是"每 30 秒重抽一次"的复采样频率，不是任何一条可判定的安全性质。
 *
 * 保留的不变量：空结果 TTL 仍必须**短于**有 finding 的结果（150s < 300s）——空结果是风险方向，
 * 复采样价值更高，这个不对称是刻意的，scripts/test-clinical-facts.mjs 对两条都有断言。
 */
export const CLINICAL_FACTS_EMPTY_CACHE_TTL_MS = 150_000;
const CLINICAL_FACTS_FUTURE_SKEW_MS = 30_000;
const CLINICAL_FACTS_SOURCE_LIMIT = 12_000;
const PROJECTED_SOURCE_MARKER = "【原始病历中段已按模型上下文预算省略】";

function projectClinicalFactsSource(fullText: string): { text: string; coverage: "full" | "partial" } {
  if (fullText.length <= CLINICAL_FACTS_SOURCE_LIMIT) {
    return { text: fullText, coverage: fullText.includes(PROJECTED_SOURCE_MARKER) ? "partial" : "full" };
  }
  const half = Math.floor((CLINICAL_FACTS_SOURCE_LIMIT - 120) / 2);
  return {
    text: `${fullText.slice(0, half)}\n【中间病历过长，语义预检仅保留首尾；完整病历仍进入后续临床推理】\n${fullText.slice(-half)}`,
    coverage: "partial",
  };
}

function clinicalFactsTotalTimeoutMs(): number {
  const configured = Number(process.env.CLINICAL_FACTS_TOTAL_TIMEOUT_MS || 25_000);
  return Number.isFinite(configured) && configured >= 5_000 && configured <= 30_000
    ? Math.round(configured)
    : 25_000;
}

const CLINICAL_FACTS_PHASE_TIMEOUT_DEFAULT_MS = 15_000;

/** Pure env reader, exported for the budget regression suite. */
export function clinicalFactsPhaseTimeoutMs(): number {
  // 8s 对长病历的复核相位偏紧（TCM-SD 真实住院病历现病史+查体上千字，实测撞不过去）。
  // 提到 12s：成功例本来就在 3–5s/相位，不受影响；长病历多出的 4s 换回的是
  // 30% → 目标 <10% 的语义层不可用率。总预算 25s 不动——超时不再重试后，
  // 最坏路径是抽取(~4s)+复核(12s) ≈ 16s，比原先烧满 25s 更快降级。
  //
  // 2026-09-20 再放到 15s，上限放到 20s：三相位全是 qwen3.8-max 之后，整套黄金基线仍有 1/233 的
  // 复核撞满 12s；白天高峰百炼出字速度实测掉到 1/3，12s 在那个时段不够。复核一旦超时，结果
  // 不签名、不进缓存，下一个路由整套重抽——比多等 3 秒贵得多。
  // 越界值原先回落到 8_000（比缺省值还短）：想调长写了 15000，实际被缩成 8s。现在回落到缺省值。
  // 复核相位已于 2026-09-25 删除；本时限现只约束抽取与修复两个相位。
  const configured = Number(process.env.CLINICAL_FACTS_PHASE_TIMEOUT_MS || CLINICAL_FACTS_PHASE_TIMEOUT_DEFAULT_MS);
  return Number.isFinite(configured) && configured >= 3_000 && configured <= 20_000
    ? Math.round(configured)
    : CLINICAL_FACTS_PHASE_TIMEOUT_DEFAULT_MS;
}

type ClinicalFactsPhaseModel = ClinicalFactsModelIdentity & {
  apiKey: string;
  endpoint: string;
  configured: boolean;
};

function chatCompletionsEndpoint(baseUrl: string): string {
  return `${baseUrl.replace(/\/$/, "")}/chat/completions`;
}

function endpointAllowed(endpoint: string): boolean {
  try {
    const url = new URL(endpoint);
    if (url.protocol === "https:") return true;
    return process.env.NODE_ENV !== "production" && url.protocol === "http:" &&
      /^(localhost|127\.0\.0\.1|::1|\[::1\])$/.test(url.hostname);
  } catch {
    return false;
  }
}

function primaryFactsPhaseModel(model: string): ClinicalFactsPhaseModel {
  // 端点按模型家族解析（与各小任务同一个 textModelConfigForModel，2026-10-21）：CLINICAL_FACTS_MODEL 换成另一家族的
  // 模型时，请求发到那一家的端点，而不是把 deepseek 模型名发到百炼端点。同一家族时与此前完全相同。
  const resolved = textModelConfigForModel(model);
  const endpoint = chatCompletionsEndpoint(resolved.baseUrl);
  return {
    provider: resolved.provider,
    model,
    apiKey: resolved.apiKey,
    endpoint,
    configured: Boolean(resolved.configured && resolved.apiKey && isApprovedTextModel(model) && endpointAllowed(endpoint)),
  };
}

export function getClinicalFactsModelPlan() {
  const primary = getPrimaryTextModelConfig();
  // Triage is a compact JSON classification task pinned to the primary text provider. Extraction is
  // the only model phase (its structure/quote repairs reuse the same model); the review and
  // adjudication phases were removed on 2026-09-25.
  return {
    extractor: primaryFactsPhaseModel(process.env.CLINICAL_FACTS_MODEL?.trim() || primary.model),
  };
}

type ClinicalFactsModelProbeResult = {
  ok: boolean;
  reason: "ok" | "not_configured" | "unauthorized" | "timeout" | "invalid_response" | "unavailable";
};

type ClinicalFactsModelsProbe = {
  checkedAt: string;
  latencyMs: number;
  cached?: boolean;
  ok: boolean;
  phases: {
    extractor: ClinicalFactsModelProbeResult;
  };
};

let clinicalFactsProbeCache: { expiresAt: number; value: ClinicalFactsModelsProbe } | undefined;
let clinicalFactsProbeInFlight: Promise<ClinicalFactsModelsProbe> | undefined;

function modelProbeReason(error: unknown): ClinicalFactsModelProbeResult["reason"] {
  const message = String(error instanceof Error ? error.message : error || "");
  if (/not_configured/.test(message)) return "not_configured";
  if (/(?:http_|status code )401|unauthor/i.test(message)) return "unauthorized";
  if (/abort|timeout/i.test(message)) return "timeout";
  return "unavailable";
}

async function probeClinicalFactsPhaseModel(config: ClinicalFactsPhaseModel): Promise<ClinicalFactsModelProbeResult> {
  if (!config.configured) return { ok: false, reason: "not_configured" };
  try {
    const raw = await callFactsPhaseModel(
      config,
      "你是JSON健康探针，只输出一个JSON对象。",
      "只输出 {\"ok\":true}，不要解释。",
      AbortSignal.timeout(12_000),
      "probe",
    );
    const start = raw.indexOf("{");
    const end = raw.lastIndexOf("}");
    if (start < 0 || end <= start) return { ok: false, reason: "invalid_response" };
    const parsed = JSON.parse(raw.slice(start, end + 1)) as { ok?: unknown };
    return parsed.ok === true
      ? { ok: true, reason: "ok" }
      : { ok: false, reason: "invalid_response" };
  } catch (error) {
    return { ok: false, reason: modelProbeReason(error) };
  }
}

export async function probeClinicalFactsModels() {
  if (clinicalFactsProbeCache && clinicalFactsProbeCache.expiresAt > Date.now()) {
    return { ...clinicalFactsProbeCache.value, cached: true };
  }
  if (clinicalFactsProbeInFlight) {
    const shared = await clinicalFactsProbeInFlight;
    return { ...shared, cached: true };
  }
  const run = (async (): Promise<ClinicalFactsModelsProbe> => {
  const plan = getClinicalFactsModelPlan();
  const startedAt = Date.now();
  const extractor = await probeClinicalFactsPhaseModel(plan.extractor);
  const value: ClinicalFactsModelsProbe = {
    checkedAt: new Date().toISOString(),
    latencyMs: Date.now() - startedAt,
    cached: false,
    ok: extractor.ok,
    phases: { extractor },
  };
  clinicalFactsProbeCache = {
    expiresAt: Date.now() + (value.ok ? 5 * 60_000 : 30_000),
    value,
  };
  return value;
  })();
  clinicalFactsProbeInFlight = run;
  try {
    return await run;
  } finally {
    if (clinicalFactsProbeInFlight === run) clinicalFactsProbeInFlight = undefined;
  }
}

async function callFactsPhaseModel(
  config: ClinicalFactsPhaseModel,
  system: string,
  user: string,
  signal: AbortSignal | undefined,
  // "probe" 不是临床相位，只用于账本分档：健康探针每次约 41 token，
  // 混进 clinical_facts_extract 会把真实抽取成本算歪（实测均值被从 2100 拉到 1469）。
  phase: ClinicalFactsPhase | "probe" = "extract",
  /** 给了就流式请求，并以「到目前为止的全文」逐段回调（只有抽取相位会给，见 REAL_FACTS_LLM_CALL）。 */
  onPartial?: (partial: string) => void,
): Promise<string> {
  const task = `clinical_facts_${phase}`;
  const promptChars = system.length + user.length;
  if (!config.configured) throw new Error("model_not_configured");
  // A single slow phase must not consume the entire extract+repair budget; the outer request
  // deadline still caps total work.
  const phaseSignal = signal
    ? AbortSignal.any([signal, AbortSignal.timeout(clinicalFactsPhaseTimeoutMs())])
    : AbortSignal.timeout(clinicalFactsPhaseTimeoutMs());
  const client = createTextModelClient(textModelConfigForModel(config.model), {
    retryOwner: phase === "extract" ? "application" : "sdk",
  });
  const body = {
    model: config.model,
    messages: [
      { role: "system" as const, content: system },
      { role: "user" as const, content: user },
    ],
    temperature: 0,
    // This classifier has a tiny JSON contract. Disable extended thinking so the provider cannot
    // spend the whole output budget on hidden reasoning and leave an empty/partial final object.
    max_tokens: 2400,
    response_format: { type: "json_object" as const },
    ...textModelRequestTuning(config.model, { reasoningEffort: "low", thinkingEnabled: false }),
  };
  const requestOptions = { timeout: clinicalFactsPhaseTimeoutMs(), signal: phaseSignal };
  if (!onPartial) {
    const res = await observeModelTask({ task, stage: "shared", model: config.model, promptChars }, () =>
      client.chat.completions.create(body, requestOptions));
    return res.choices?.[0]?.message?.content || "";
  }
  // 流式与非流式是同一次请求、同一组参数（温度 0、同一 JSON 契约），只是边写边收：M02 等到红旗段写完即可
  // 出结论（earlyClinicalFactsFromPartial），整份照旧写完后解析、落地、签名、入缓存。
  const res = await observeModelTask({ task, stage: "shared", model: config.model, promptChars }, async () => {
    const stream = await client.chat.completions.create(
      { ...body, stream: true, stream_options: { include_usage: true } },
      requestOptions,
    );
    let content = "";
    let usage: unknown;
    for await (const chunk of stream) {
      if (chunk.usage) usage = chunk.usage;
      const delta = chunk.choices?.[0]?.delta?.content;
      if (!delta) continue;
      content += delta;
      try {
        onPartial(content);
      } catch {
        // 早到结论只是提速；它出错不能影响整份抽取。
      }
    }
    return { choices: [{ message: { content } }], usage };
  });
  return res.choices?.[0]?.message?.content || "";
}

export async function callClinicalFactsPhaseWithRetry(
  call: () => Promise<string>,
  signal: AbortSignal | undefined,
  maxAttempts: 1 | 2,
): Promise<string> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (signal?.aborted) throw signal.reason || new DOMException("Aborted", "AbortError");
    try {
      const content = await call();
      if (content.trim()) return content;
      lastError = new Error("empty_clinical_facts_phase_response");
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("clinical_facts_phase_unavailable");
}

const REAL_FACTS_LLM_CALL: FactsLlmCall = async (system, user, signal, phase = "extract", onPartial) => {
  const { extractor } = getClinicalFactsModelPlan();
  // Extraction gets one transport/empty-response retry. Repair remains single-shot at the
  // application level: SDK transport recovery may retry failed HTTP requests, but a completed
  // invalid response is not regenerated.
  const maxAttempts = phase === "extract" ? 2 : 1;
  return callClinicalFactsPhaseWithRetry(
    () => callFactsPhaseModel(extractor, system, user, signal, phase, phase === "extract" ? onPartial : undefined),
    signal,
    maxAttempts,
  );
};

function attestationKey(): string {
  return process.env.CLINICAL_FACTS_ATTESTATION_KEY?.trim() || process.env.REASONING_CONTRACT_SIGNING_KEY?.trim() || "";
}

export function clinicalFactsAttestationConfigured(): boolean {
  return attestationKey().length >= 16;
}

export const clinicalFactsAttestationSigningConfigured = clinicalFactsAttestationConfigured;

function attestationPayload(facts: NonNullable<CaseState["clinicalFacts"]>): string {
  return JSON.stringify({
    attestationVersion: facts.attestationVersion || "",
    extractorVersion: facts.extractorVersion || "",
    promptVersion: facts.promptVersion || "",
    extractedAt: facts.extractedAt || "",
    modelTrace: facts.modelTrace,
    customerBindingHash: facts.customerBindingHash || "",
    sourceFingerprint: facts.sourceFingerprint || "",
    sourceCoverage: facts.sourceCoverage || "",
    sourceCharCount: facts.sourceCharCount || 0,
    semanticStatus: facts.semanticStatus || "",
    reviewStatus: facts.reviewStatus || "",
    encounterScope: facts.encounterScope,
    redFlags: facts.redFlags,
    // 处置去向同样签入：客户端删掉它就能把「宜先专科评估」变回放行剂量。
    disposition: facts.disposition,
    // 指南判别项结果同样签入（第二十一轮）。
    discriminatorScreen: facts.discriminatorScreen,
  });
}

function clinicalFactsCustomerBindingHash(customerId?: string): string | undefined {
  if (!customerId) return undefined;
  const normalizedCustomerId = parseCustomerId(customerId);
  const configuredClientId = process.env.CDSS_API_CLIENT_ID?.trim() || "local-development";
  if (normalizedCustomerId !== customerId || !/^[A-Za-z0-9_-]{3,64}$/.test(configuredClientId)) {
    return undefined;
  }
  return createHash("sha256")
    // clientId is non-secret deployment identity. Customer authorization itself remains owned by
    // requireCustomerContext; this low-level attestation module deliberately avoids importing the
    // server-only registry so it remains usable in pure schema/safety tests.
    .update(`${configuredClientId}\0${normalizedCustomerId}`)
    .digest("hex");
}

export function clinicalFactsTenantBindingMatches(
  facts: CaseState["clinicalFacts"],
  customerId?: string,
): boolean {
  const expected = clinicalFactsCustomerBindingHash(customerId);
  return expected === undefined
    ? facts?.customerBindingHash === undefined
    : facts?.customerBindingHash === expected;
}

function signClinicalFacts(facts: NonNullable<CaseState["clinicalFacts"]>): string | undefined {
  const key = attestationKey();
  if (key.length < 16) return undefined;
  return `hmac-sha256:${createHmac("sha256", key).update(attestationPayload(facts)).digest("hex")}`;
}

/** 病历文本指纹：缓存键、留存键、签名绑定与就诊目标确认都用它。 */
function clinicalFactsSourceFingerprint(fullText: string): string {
  return createHash("sha256").update(fullText).digest("hex").slice(0, 32);
}

/** 只读新增问答得到的事实单独留存（第一一五轮）：开关关掉以后不会被读回，也不会被当成整份抽取的结果。 */
const ANSWER_DELTA_STORE_IDENTITY = "answer-delta-v1";

/** 事实留存键（留存未开启时 undefined）：缓存键之外再绑定抽取版本与抽取模型（代码版本在 clinicalFactsStoreKey 里）。 */
function clinicalFactsPersistKey(cacheKey: string, answerDelta = false): string | undefined {
  if (!clinicalFactsStoreEnabled()) return undefined;
  let model = "";
  try { model = getClinicalFactsModelPlan().extractor.model; } catch { return undefined; }
  return clinicalFactsStoreKey(cacheKey, [CLINICAL_FACTS_ATTESTATION_VERSION, CLINICAL_FACTS_EXTRACTOR_VERSION, CLINICAL_FACTS_PROMPT_VERSION, model,
    ...(answerDelta ? [ANSWER_DELTA_STORE_IDENTITY] : [])]);
}

/** 按病例算出事实留存键并写入（运行时在真实抽取成功后做同一件事；测试用它预置一份留存）。 */
export async function persistClinicalFactsForState(state: CaseState, facts: CaseState["clinicalFacts"]): Promise<boolean> {
  const fullText = trustedInputText(sanitizeCaseStateForModel(state));
  if (!fullText.trim()) return false;
  const sourceFingerprint = clinicalFactsSourceFingerprint(fullText);
  const key = clinicalFactsPersistKey(clinicalFactsCacheKey(sourceFingerprint, state.customerId));
  if (!key) return false;
  await writePersistedClinicalFacts(key, facts);
  return true;
}

/** 留存的事实（不带签名）按本次时间重新签名；病历文本指纹或租户绑定不一致的不用。 */
function restampedPersistedFacts(
  persisted: NonNullable<CaseState["clinicalFacts"]>,
  sourceFingerprint: string,
  customerBindingHash: string | undefined,
): NonNullable<CaseState["clinicalFacts"]> | undefined {
  if (persisted.sourceFingerprint !== sourceFingerprint || (persisted.customerBindingHash || undefined) !== customerBindingHash) return undefined;
  const unsigned = { ...persisted, extractedAt: new Date(Date.now()).toISOString(), resultSource: "fresh" as const, attestation: undefined };
  const attestation = signClinicalFacts(unsigned);
  return attestation ? { ...unsigned, attestation } : undefined;
}

export function hasValidClinicalFactsAttestation(
  facts: CaseState["clinicalFacts"],
  nowMs = Date.now(),
  cacheTtlOverrideMs?: number,
  customerId?: string,
): boolean {
  const key = attestationKey();
  if (!facts?.attestation || key.length < 16) return false;
  if (facts.semanticStatus !== "checked") return false;
  if (!clinicalFactsReviewSettled(facts.reviewStatus)) return false;
  if (facts.sourceCoverage !== "full") return false;
  if (facts.attestationVersion !== CLINICAL_FACTS_ATTESTATION_VERSION) return false;
  if (facts.extractorVersion !== CLINICAL_FACTS_EXTRACTOR_VERSION) return false;
  if (facts.promptVersion !== CLINICAL_FACTS_PROMPT_VERSION) return false;
  if (!clinicalFactsTenantBindingMatches(facts, customerId)) return false;
  const extractedAtMs = facts.extractedAt ? Date.parse(facts.extractedAt) : Number.NaN;
  if (!Number.isFinite(extractedAtMs)) return false;
  const ageMs = nowMs - extractedAtMs;
  if (ageMs < -CLINICAL_FACTS_FUTURE_SKEW_MS) return false;
  // 「无发现」的短 TTL 只给真正空的结果：处置去向已升档的结果与有类目发现的同等对待。
  const defaultTtlMs = facts.redFlags.length === 0 && (!facts.disposition || facts.disposition.setting === "outpatient_ok")
    ? CLINICAL_FACTS_EMPTY_CACHE_TTL_MS
    : CLINICAL_FACTS_CACHE_TTL_MS;
  const ttlMs = Number.isFinite(cacheTtlOverrideMs) && Number(cacheTtlOverrideMs) > defaultTtlMs
    ? Math.min(Number(cacheTtlOverrideMs), CLINICAL_FACTS_SIGNED_CHAIN_CACHE_TTL_MS)
    : defaultTtlMs;
  if (ageMs > ttlMs) return false;
  const expected = signClinicalFacts({ ...facts, attestation: undefined });
  if (!expected || expected.length !== facts.attestation.length) return false;
  return timingSafeEqual(Buffer.from(expected), Buffer.from(facts.attestation));
}

export function isClinicalFactsBackstopEnabled(): boolean {
  return process.env.CDSS_CLINICAL_FACTS_BACKSTOP !== "false";
}

/**
 * An attested "unclear" encounter scope means the attested semantic pre-check could not prove
 * whether this visit has an active treatment target. Dose-level output must not proceed silently
 * in that state; only an explicit doctor confirmation bound to the current record fingerprint
 * (CaseState.encounterScopeConfirmation) releases it. Any record edit changes the fingerprint and
 * forces re-extraction, which naturally invalidates a stale confirmation.
 *
 * This helper lives here (not in diagnosis-safety.ts) because diagnosis-safety.ts is imported by
 * this module — importing back would create a cycle. Routes call it after the backstop re-attach.
 */
export function hasUnconfirmedUnclearEncounterScope(state: CaseState): boolean {
  if (!hasValidClinicalFactsAttestation(state.clinicalFacts, Date.now(), undefined, state.customerId)) return false;
  // 非密钥部分与页面的确认入口共用同一个判据（clinical-facts.encounterScopeAwaitingConfirmation）。
  return encounterScopeAwaitingConfirmation(state.clinicalFacts, state.encounterScopeConfirmation);
}

/**
 * 事实回补的服务端缓存 + 并发合流（P1）。
 *
 * 立项原因（2026-08-29 token 审计）：`maybeAttachClinicalFactsBackstop` 挂在 7 个路由上
 * （question / diagnose / prescribe / assess / red-flags / post-prescription-risk / his-scheme），
 * 而复用**只**靠客户端回传的 HMAC 快照，服务端没有任何存储。本文件顶部注释自己记录了后果：
 * 生产 diagnose+prescribe p50 57.4s、488/488 例 >30s，于是 M05 assess 必然过期重抽。
 * 一条完整病例链在 TTL 全失效时最坏 12 次 ~10k token 的调用，且此前完全不记账。
 *
 * 两条不变量：
 *  - **有效性判据只有一个**：命中与否仍由 `hasValidClinicalFactsAttestation` 判定（版本/租户/
 *    覆盖度/复核状态/HMAC/TTL），本缓存不另写一套过期规则——否则就是本仓头号缺陷形状
 *    「同一判据两处各写各的」。TTL 覆盖（prescribe 的 600s）照样透传给同一个函数。
 *  - **只缓存成功结果**。unavailable/failure 一律不入缓存，否则一次瞬时故障会被钉死成
 *    整个 TTL 窗口内的「事实不可用」，而事实层不可用会放大成安全提示缺失。
 */
type ClinicalFactsCacheEntry = {
  facts: NonNullable<CaseState["clinicalFacts"]>;
  storedAt: number;
  /** 由已有结果合并新增问答得来，不是整份抽取：不能再当下一次合并的底稿，开关关着时也不读。 */
  answerDelta?: boolean;
};

const CLINICAL_FACTS_CACHE_MAX_ENTRIES = 64;
const clinicalFactsServerCache = new Map<string, ClinicalFactsCacheEntry>();
const clinicalFactsInFlight = new Map<string, Promise<CaseState["clinicalFacts"]>>();

function clinicalFactsCacheKey(sourceFingerprint: string, customerId: string | undefined): string {
  // 租户绑定进键：不同租户的同一段文本不得互相命中（与 attestation 的绑定校验双保险）。
  return `${clinicalFactsCustomerBindingHash(customerId) || "none"}:${sourceFingerprint}`;
}

function readClinicalFactsCache(
  key: string,
  customerId: string | undefined,
  ttlOverrideMs: number | undefined,
): NonNullable<CaseState["clinicalFacts"]> | undefined {
  const entry = clinicalFactsServerCache.get(key);
  if (!entry || (entry.answerDelta && !clinicalFactsAnswerDeltaEnabled())) return undefined;
  if (!hasValidClinicalFactsAttestation(entry.facts, Date.now(), ttlOverrideMs, customerId)) {
    clinicalFactsServerCache.delete(key);
    return undefined;
  }
  // LRU：命中即刷新插入顺序，让淘汰淘汰掉真正冷的条目。
  clinicalFactsServerCache.delete(key);
  clinicalFactsServerCache.set(key, entry);
  return entry.facts;
}

function writeClinicalFactsCache(key: string, facts: CaseState["clinicalFacts"], answerDelta = false): void {
  // 只存已签名（完成态）、覆盖完整的结果——与 attestation 的签发条件一致。
  if (!facts?.attestation || facts.semanticStatus !== "checked") return;
  clinicalFactsServerCache.set(key, { facts, storedAt: Date.now(), ...(answerDelta ? { answerDelta } : {}) });
  while (clinicalFactsServerCache.size > CLINICAL_FACTS_CACHE_MAX_ENTRIES) {
    const oldest = clinicalFactsServerCache.keys().next();
    if (oldest.done) break;
    clinicalFactsServerCache.delete(oldest.value);
  }
}

/** 测试与运维用：清空进程内事实缓存。 */
export function resetClinicalFactsServerCache(): void {
  clinicalFactsServerCache.clear();
  clinicalFactsInFlight.clear();
}

export function clinicalFactsServerCacheSize(): number {
  return clinicalFactsServerCache.size;
}

/** 问答判读的时限：平时约 2 秒；到点没回来就照旧整份重读，不让两份时间叠得太长。 */
const ANSWER_DELTA_TIMEOUT_MS = 6_000;

type AnswerDeltaOutcome =
  | "merged" | "no_base" | "base_not_usable" | "pregnancy_changed" | "screen_not_usable" | "over_capacity"
  | "source_partial" | ClinicalFactsAnswerDeltaFailure;

/** 出题时那一份的抽取结果：进程内缓存或留存里有整份抽取的、签名有效的才算。正在抽的不等。 */
async function answerDeltaBase(
  candidates: readonly AnswerDeltaCandidate[],
  customerId: string | undefined,
): Promise<{ candidate: AnswerDeltaCandidate; facts: NonNullable<CaseState["clinicalFacts"]> } | undefined> {
  for (const candidate of candidates) {
    const fingerprint = clinicalFactsSourceFingerprint(candidate.baseText);
    const key = clinicalFactsCacheKey(fingerprint, customerId);
    if (!clinicalFactsServerCache.get(key)?.answerDelta) {
      const cached = readClinicalFactsCache(key, customerId, undefined);
      if (cached) return { candidate, facts: cached };
    }
    const storeKey = clinicalFactsPersistKey(key);
    const persisted = storeKey ? await readPersistedClinicalFacts(storeKey) : undefined;
    const restamped = persisted ? restampedPersistedFacts(persisted, fingerprint, clinicalFactsCustomerBindingHash(customerId)) : undefined;
    if (restamped && hasValidClinicalFactsAttestation(restamped, Date.now(), undefined, customerId)) return { candidate, facts: restamped };
  }
  return undefined;
}

/**
 * 医生回答追问后：已有结果 + 只读新增问答（第一一五轮，CDSS_FACTS_ANSWER_DELTA=on 才走到这里）。
 * 返回 undefined 时调用方把整份病历重新抽取，与开关关着时完全相同。遥测只记走没走成与原因。
 */
async function clinicalFactsFromAnswerDelta(
  state: CaseState,
  fullText: string,
  llmCall: FactsLlmCall,
): Promise<{ facts: ClinicalFacts; screen: DiscriminatorScreen | undefined } | undefined> {
  const candidates = answerDeltaCandidates(state, fullText);
  if (candidates.length === 0) return undefined;
  const startedAt = Date.now();
  const settle = (outcome: AnswerDeltaOutcome): undefined => {
    console.info("[tcm-cdss:telemetry] clinical_facts_answer_delta", { outcome, ms: Date.now() - startedAt });
    return undefined;
  };
  if (projectClinicalFactsSource(fullText).coverage !== "full") return settle("source_partial");
  const found = await answerDeltaBase(candidates, state.customerId);
  if (!found) return settle("no_base");
  const { candidate, facts: base } = found;
  if (!answerDeltaBaseUsable(base)) return settle("base_not_usable");
  // 回答说出了怀孕：判别项清单按妊娠与否列，原先那一份没有核对妊娠行，整份重读。
  const pregnancy = assessPregnancyState(fullText).status;
  if (assessPregnancyState(candidate.baseText).status !== pregnancy) return settle("pregnancy_changed");
  const abandoned = new AbortController();
  const signal = AbortSignal.any([abandoned.signal, AbortSignal.timeout(ANSWER_DELTA_TIMEOUT_MS)]);
  const ageYears = authoritativePatientAgeYears(state);
  const screenPromise = import("./redflag-discriminator-screen.server")
    .then(({ runRedflagDiscriminatorScreen }) => runRedflagDiscriminatorScreen(
      candidate.answers.map(({ question, answer }) => `问：${question}\n答：${answer}`).join("\n"),
      { ageMonths: ageYears != null ? Math.round(ageYears * 12 * 100) / 100 : undefined, pregnant: pregnancy === "positive" },
      signal,
      candidate.answerText,
    ))
    .catch((): DiscriminatorScreen => ({ status: "unavailable", present: [] }));
  const safeState = sanitizeCaseStateForModel(state);
  const sex = patientSexText(safeState);
  const delta = await extractClinicalFactsAnswerDelta({
    patient: {
      ...(ageYears != null ? { age: ageYears < 3 ? `${Math.round(ageYears * 12)}个月` : `${Math.floor(ageYears)}岁` } : {}),
      ...(sex ? { sex } : {}),
      ...(safeState.chiefComplaint ? { chiefComplaint: safeState.chiefComplaint } : {}),
    },
    answers: candidate.answers,
    base,
    sourceText: fullText,
  }, llmCall, signal, recordMentionPolarityAt);
  if ("failure" in delta) {
    abandoned.abort();
    return settle(delta.failure);
  }
  const screen = mergeAnswerDeltaScreen(base.discriminatorScreen, await screenPromise);
  if (screen === "unusable") return settle("screen_not_usable");
  const facts = mergeAnswerDeltaFacts(base, delta.facts);
  if (!facts) return settle("over_capacity");
  settle("merged");
  return { facts, screen };
}

export async function maybeAttachClinicalFactsBackstop(
  state: CaseState,
  llmCall: FactsLlmCall = REAL_FACTS_LLM_CALL,
  signal?: AbortSignal,
  options?: {
    cacheTtlOverrideMs?: number;
    /**
     * 本次真的发起了抽取时，红旗段一写完就以「同样签名、只缺后两段」的病例回调一次（clinical-facts.earlyClinicalFactsFromPartial）。
     * 命中缓存、合流到别的请求的在飞抽取时不会回调——调用方照旧等返回值。M02 用它提早出题（question 路由）。
     */
    onEarlyRedFlags?: (state: CaseState) => void;
  },
): Promise<CaseState> {
  const withoutStaleFacts = { ...state, clinicalFacts: undefined };
  // Empty failure snapshots still belong to this tenant; binding alone grants no clinical attestation.
  const customerBindingHash = clinicalFactsCustomerBindingHash(state.customerId);
  if (!isClinicalFactsBackstopEnabled()) {
    return {
      ...withoutStaleFacts,
      clinicalFacts: {
        redFlags: [],
        customerBindingHash,
        semanticStatus: "unavailable",
        resultSource: "failure",
        unavailableReason: "disabled",
      },
    };
  }
  // This optional backstop is still an external model call. It receives the same minimized,
  // PHI-scrubbed projection as the main diagnosis model, never the raw HIS record.
  const fullText = trustedInputText(sanitizeCaseStateForModel(state));
  if (!fullText.trim()) return withoutStaleFacts;
  const sourceProjection = projectClinicalFactsSource(fullText);
  const text = sourceProjection.text;
  const sourceFingerprint = clinicalFactsSourceFingerprint(fullText);
  if (state.clinicalFacts?.sourceFingerprint === sourceFingerprint && hasValidClinicalFactsAttestation(
    state.clinicalFacts,
    Date.now(),
    options?.cacheTtlOverrideMs,
    state.customerId,
  )) {
    return {
      ...state,
      clinicalFacts: { ...state.clinicalFacts, resultSource: "cache" },
    };
  }

  // 客户端快照没带上或已过期时，再查服务端缓存。这一层专治「同一病例链上 7 个路由各自重抽」：
  // 客户端只在 M03/M04 之间回传事实，assess / post-prescription-risk / his-scheme 走的是
  // 另一次请求，此前必然落空。
  const cacheKey = clinicalFactsCacheKey(sourceFingerprint, state.customerId);
  // 指南判别项结果：compute 里赋值，装配（含早到的红旗段）时读取。
  let screenResult: DiscriminatorScreen | undefined;
  // 抽取没拿到结果时的病例：超时、输出无效、调用方中止同一个形状。
  const unavailableResult = (unavailableReason: ClinicalFactsUnavailableReason): CaseState => ({
    ...withoutStaleFacts,
    clinicalFacts: {
      redFlags: [],
      customerBindingHash,
      sourceFingerprint,
      semanticStatus: "unavailable",
      resultSource: "failure",
      unavailableReason,
      ...(screenResult ? { discriminatorScreen: screenResult } : {}),
    },
  });
  // 缓存键是（租户，病历文本）；「事实是该文本的纯函数」这个前提只在**配置的模型编排**下成立。
  // 调用方注入了自定义抽取函数时前提不再成立（同一文本可以产出不同事实），因此既不读也不写
  // 共享缓存。生产的 7 个路由全部走默认编排，不受影响。
  const usesConfiguredModelPlan = llmCall === REAL_FACTS_LLM_CALL;
  const cachedFacts = usesConfiguredModelPlan
    ? readClinicalFactsCache(cacheKey, state.customerId, options?.cacheTtlOverrideMs)
    : undefined;
  if (cachedFacts) {
    return { ...state, clinicalFacts: { ...cachedFacts, resultSource: "cache" } };
  }
  // 同一份病历的事实按内容留存（clinical-facts-store.server.ts，与阶段结果复用同一开关）：进程内缓存过期后
  // 同一份病历再来，用第一次抽取的结果，按本次时间重新签名。版本、代码、模型、租户任一不同即不回放。
  const storeKey = usesConfiguredModelPlan ? clinicalFactsPersistKey(cacheKey) : undefined;
  if (storeKey) {
    const persisted = await readPersistedClinicalFacts(storeKey);
    const restamped = persisted ? restampedPersistedFacts(persisted, sourceFingerprint, customerBindingHash) : undefined;
    if (restamped && hasValidClinicalFactsAttestation(restamped, Date.now(), options?.cacheTtlOverrideMs, state.customerId)) {
      writeClinicalFactsCache(cacheKey, restamped);
      console.info("[tcm-cdss:telemetry] clinical_facts_reuse", { mode: "persisted" });
      return { ...state, clinicalFacts: { ...restamped, resultSource: "cache" } };
    }
  }
  const answerDeltaStoreKey = usesConfiguredModelPlan && clinicalFactsAnswerDeltaEnabled() ? clinicalFactsPersistKey(cacheKey, true) : undefined;
  if (answerDeltaStoreKey) {
    const persisted = await readPersistedClinicalFacts(answerDeltaStoreKey);
    const restamped = persisted ? restampedPersistedFacts(persisted, sourceFingerprint, customerBindingHash) : undefined;
    if (restamped && hasValidClinicalFactsAttestation(restamped, Date.now(), options?.cacheTtlOverrideMs, state.customerId)) {
      writeClinicalFactsCache(cacheKey, restamped, true);
      console.info("[tcm-cdss:telemetry] clinical_facts_reuse", { mode: "persisted_answer_delta" });
      return { ...state, clinicalFacts: { ...restamped, resultSource: "cache" } };
    }
  }
  // 并发合流：同一份病历被两个路由同时请求时（前端会并发触发），只发一次模型调用。
  const inFlight = usesConfiguredModelPlan ? clinicalFactsInFlight.get(cacheKey) : undefined;
  if (inFlight) {
    // 并入方按自己的信号等：自己断开时立刻走开，在飞计算照常继续。
    let shared: CaseState["clinicalFacts"];
    try {
      shared = await abortable(inFlight, signal);
    } catch {
      return unavailableResult("aborted");
    }
    if (shared) return { ...state, clinicalFacts: { ...shared, resultSource: "cache" } };
  }
  // 本请求已经断开就不再为它发起抽取。
  if (usesConfiguredModelPlan && signal?.aborted) return unavailableResult("aborted");

  // 计算段包进 singleflight：登记在飞 promise，让并发的同键请求合流到同一次模型调用，
  // 而不是各发一遍抽取。成功结果写入服务端缓存（失败结果一律不写，见上）。
  // 共享计算会被别的请求并入、算完写缓存，只受服务端总时限约束：随发起方断开而掐掉的话，并入方拿到的是
  // unavailable(aborted)，等于漏做一次安全筛查。注入抽取函数的非共享路径仍随调用方信号中止。
  const computeSignal = usesConfiguredModelPlan ? undefined : signal;
  let answerDeltaUsed = false;
  const compute = async (): Promise<CaseState> => {
    // 整份抽取的总时限从退回那一刻才起算（下面的 deadline），先试问答不会挤占它。
    if (usesConfiguredModelPlan && clinicalFactsAnswerDeltaEnabled()) {
      const delta = await clinicalFactsFromAnswerDelta(state, fullText, llmCall).catch(() => undefined);
      if (delta) {
        screenResult = delta.screen;
        answerDeltaUsed = true;
        return assembleExtractedFacts(delta.facts);
      }
    }
    let unavailableReason: ClinicalFactsUnavailableReason = computeSignal?.aborted ? "aborted" : "invalid_output";
    let totalTimedOut = false;
    const deadlineController = new AbortController();
    const deadline = setTimeout(() => {
      totalTimedOut = true;
      deadlineController.abort(new Error("clinical_facts_total_timeout"));
    }, clinicalFactsTotalTimeoutMs());
    const effectiveSignal = computeSignal ? AbortSignal.any([computeSignal, deadlineController.signal]) : deadlineController.signal;
    const observedLlmCall: FactsLlmCall = async (system, user, callSignal, phase, onPartial) => {
      try {
        return await llmCall(system, user, callSignal, phase, onPartial);
      } catch (error) {
        unavailableReason = totalTimedOut ? "timeout" : classifyUnavailableReason(error, callSignal);
        throw error;
      }
    };
    // 指南红旗判别项（第二十一轮）：与抽取同时跑，各自超时；结果并进同一份事实对象，抽取失败时也保留。
    // 不绑在抽取的总截止上——抽取超时正是它要兜住的情况。
    const ageYears = authoritativePatientAgeYears(state);
    // 小任务模块带 server-only 标记，按需加载：纯脚本环境（确定性测试）加载本模块时不碰它。
    const screenPromise = llmCall === REAL_FACTS_LLM_CALL
      ? import("./redflag-discriminator-screen.server")
          .then(({ runRedflagDiscriminatorScreen }) => runRedflagDiscriminatorScreen(text, {
            ageMonths: ageYears != null ? Math.round(ageYears * 12 * 100) / 100 : undefined,
            pregnant: assessPregnancyState(fullText).status === "positive",
          }))
          .catch(() => undefined)
      : Promise.resolve(undefined);
    void screenPromise.then((value) => { screenResult = value; });
    let facts;
    const onEarlyRedFlags = options?.onEarlyRedFlags;
    try {
      facts = await extractClinicalFacts(text, observedLlmCall, effectiveSignal, onEarlyRedFlags
        ? (early) => {
            // 发起方已经走开时不再回调它。
            if (signal?.aborted) return;
            const assembled = assembleExtractedFacts(early);
            if (assembled.clinicalFacts?.semanticStatus === "checked") onEarlyRedFlags(assembled);
          }
        : undefined, recordMentionPolarityAt);
    } finally {
      clearTimeout(deadline);
    }
    if (computeSignal?.aborted) {
      unavailableReason = "aborted";
      facts = null;
    }
    screenResult = await screenPromise;
    if (!facts) return unavailableResult(unavailableReason);
    return assembleExtractedFacts(facts);
  };

  // 抽取结果 → 带来源指纹、版本与签名的病例。早到的红旗段与整份结果走同一条装配（签名载荷里没有 affirmedSymptoms，
  // encounterScope 早到时为空）；早到的那份只在内存里供 M02 用，不写缓存。
  function assembleExtractedFacts(facts: NonNullable<Awaited<ReturnType<typeof extractClinicalFacts>>>): CaseState {
    const { extractor } = getClinicalFactsModelPlan();
    const unsignedFacts = {
      ...facts,
      // 模型输出里即使写了这个键也不采信：只用本次小任务的结果（早到的红旗段装配时它可能还没回来）。
      discriminatorScreen: screenResult,
      modelTrace: { extractor: { provider: extractor.provider, model: extractor.model } },
      customerBindingHash,
      sourceFingerprint,
      sourceCoverage: sourceProjection.coverage,
      sourceCharCount: fullText.length,
      semanticStatus: "checked" as const,
      resultSource: "fresh" as const,
      unavailableReason: undefined,
      attestationVersion: CLINICAL_FACTS_ATTESTATION_VERSION,
      extractorVersion: CLINICAL_FACTS_EXTRACTOR_VERSION,
      promptVersion: CLINICAL_FACTS_PROMPT_VERSION,
      extractedAt: new Date(Date.now()).toISOString(),
      attestation: undefined,
    };
    const tenantBindingAvailable = !state.customerId || Boolean(unsignedFacts.customerBindingHash);
    const attestation = clinicalFactsReviewSettled(unsignedFacts.reviewStatus) && unsignedFacts.sourceCoverage === "full" &&
      tenantBindingAvailable
      ? signClinicalFacts(unsignedFacts)
      : undefined;
    if (clinicalFactsReviewSettled(unsignedFacts.reviewStatus) && unsignedFacts.sourceCoverage === "full" && !attestation) {
      return {
        ...withoutStaleFacts,
        clinicalFacts: {
          redFlags: [],
          customerBindingHash,
          sourceFingerprint,
          sourceCoverage: sourceProjection.coverage,
          sourceCharCount: fullText.length,
          semanticStatus: "unavailable",
          resultSource: "failure",
          unavailableReason: "signing_unavailable",
        },
      };
    }
    return { ...state, clinicalFacts: { ...unsignedFacts, attestation } };
  }

  const pending = compute();
  if (!usesConfiguredModelPlan) return pending;
  // 写缓存与留存挂在共享链上：发起方可能早已走开。
  const shared = pending
    .then((result) => {
      writeClinicalFactsCache(cacheKey, result.clinicalFacts, answerDeltaUsed);
      const writeKey = answerDeltaUsed ? answerDeltaStoreKey : storeKey;
      if (writeKey) void writePersistedClinicalFacts(writeKey, result.clinicalFacts);
      return result;
    })
    .finally(() => { clinicalFactsInFlight.delete(cacheKey); });
  clinicalFactsInFlight.set(cacheKey, shared.then((next) => next.clinicalFacts).catch(() => undefined));
  try {
    return await abortable(shared, signal);
  } catch (error) {
    if (signal?.aborted) return unavailableResult("aborted");
    throw error;
  }
}

/** 语义筛查实际尝试过、但没做完（超时、输出无效、模型不可用、签名不可用、被中止）。主动关闭（disabled）不算。 */
export function clinicalFactsScreenIncomplete(facts: CaseState["clinicalFacts"]): boolean {
  return facts?.semanticStatus === "unavailable" && facts.unavailableReason !== "disabled";
}

/**
 * 追问、辨证、开方三个阶段共用（在阶段计算里调用才有效）：筛查没做完时这一次的阶段结果不复用、不落盘——
 * 否则一次抽取超时等于把一次漏筛固定 30 天反复回放。主生成的模型调用记忆照留（内容没有降级）。遥测只记阶段与原因。
 */
export function excludeIncompleteScreenFromReuse(stage: "question" | "diagnose" | "prescribe", state: CaseState): void {
  if (!clinicalFactsScreenIncomplete(state.clinicalFacts)) return;
  console.info("[tcm-cdss:telemetry] stage_result_facts_incomplete", { stage, reason: state.clinicalFacts?.unavailableReason });
  skipStageResultStore();
}

function classifyUnavailableReason(error: unknown, signal?: AbortSignal): ClinicalFactsUnavailableReason {
  // 超时判定先于 abort 判定：相位截止用 AbortSignal.timeout 实现，其 reason 是 TimeoutError、
  // SDK 侧抛的是 abort 形态的错误——按 abort 先判会把「模型太慢」误标成「请求被中止」，
  // 运维排障会被引向客户端断连而不是相位预算（实测 case9 两次 8s 相位超时被标 aborted）。
  const signalReasonName = signal?.aborted && signal.reason instanceof Error ? signal.reason.name : "";
  const signalReasonMessage = signal?.aborted && signal.reason instanceof Error ? signal.reason.message : "";
  if (signalReasonName === "TimeoutError" || /timed?\s*out|timeout/i.test(signalReasonMessage)) return "timeout";
  const name = error instanceof Error ? error.name : "";
  const message = error instanceof Error ? error.message : String(error || "");
  if (name === "TimeoutError" || /timed?\s*out|timeout/i.test(message)) return "timeout";
  if (signal?.aborted) return "aborted";
  if (name === "AbortError" || name === "APIUserAbortError") return "aborted";
  return "model_error";
}
