/**
 * 病例里那份语义事实对象（caseState.clinicalFacts）的结构读取。本文件不引 clinical-facts.ts，没有任何运行时依赖。
 *
 * 为什么单列（2026-12-13 前端包拆分）：医生页面只做三件事——把服务端发来的事实对象收进病例状态、原样带回服务端、
 * 读其中的 encounterScope 与 sourceFingerprint 决定要不要给「确认本次就诊目标」入口。为这三件事，页面此前整份引入
 * clinical-facts.ts（事实抽取、接地、分诊判据）及其依赖的极性与时序判定（clinical-polarity）、红旗分诊词表
 * （redflag-triage-lexicon.json）、胸痛构词式，合计约 140 KiB 压缩后脚本。那些是服务端的事实判定，页面一处也不用。
 *
 * 本文件与 clinical-facts.ts 的关系：
 *   · parseClinicalFactsWith、parseClinicalDisposition、parseDiscriminatorScreen、几张枚举表与三个小工具，是
 *     clinical-facts.ts 同名代码的原文；唯一的改动是 parseClinicalFacts 里那一次「急症证据下限」调用改成了参数
 *     evidenceFloor（见下）。类目键与分诊依据键只留键名，页面不需要中文说明。
 *   · scripts/test-rebuild-bundle.mjs 逐段比对两份源码（去注释后逐字相同，外加上面登记的四处替换），并核对键名集合；
 *     scripts/test-rebuild-signed-display.mjs 在语料上比对两个函数的结果。clinical-facts.ts 任何一段改了而这里没跟，
 *     两个测试都会失败。键名集合另由类型标注（Record<BackstopRedFlagCategory, …>）在类型检查时钉住。
 *   · 这是过渡形态：clinical-facts.ts 眼下有并行改动，不能在同一批里动它。它空出来以后应改成从这里引这些声明，
 *     parseClinicalFacts 写成 parseClinicalFactsWith(raw, emergencyEvidenceFloorSatisfied)，届时只剩一份。
 *
 * 急症证据下限（emergencyEvidenceFloorSatisfied）是服务端的事实判定：模型标了 emergency 而引文只够 urgent 一档时，
 * 把这一条压回 urgent。它要读极性与出血、灌注等判别写法，页面不带。不传 evidenceFloor 时，本读取与
 * parseClinicalFacts 逐字段相同，只有这一步不做——也就是说，页面手里这份与服务端解析结果的差别只可能是：
 * 某条发现页面仍标 emergency，而服务端解析会标 urgent / urgent_review。页面不读发现的紧急度；每次请求服务端都用
 * 完整解析重读一遍（reasoning-terminology.server.ts 传入 parseClinicalFacts），闸门看到的与拆分前相同。
 * 服务端发出的事实对象本身已经过这一步，对它们两种读法结果相同（证明见上面两个测试）。
 */
import type {
  BackstopRedFlagCategory,
  ClinicalDisposition,
  ClinicalFacts,
  ClinicalFactsModelIdentity,
  MustNotMissCondition,
  RedFlagFinding,
  TriageBasis,
} from "./clinical-facts";
import type { ClinicalStateStatus } from "./clinical-state";
import type { DiscriminatorScreen } from "./redflag-discriminators";

/** 病例状态归一时读事实对象用的函数：服务端传完整解析，浏览器与两端共用的显示材料用结构读取。 */
export type ClinicalFactsReader = (raw: unknown) => ClinicalFacts | null;

/** 急症证据下限的签名（clinical-facts.ts 的 emergencyEvidenceFloorSatisfied）。 */
export type EmergencyEvidenceFloor = (category: BackstopRedFlagCategory, triageBasis: TriageBasis, quote: string) => boolean;

// 类目键与分诊依据键：与 clinical-facts.ts 的 BACKSTOP_RED_FLAG_CATEGORIES、TRIAGE_BASIS 键名相同（类型标注与测试钉住）。
// 写成对象字面量并用 in 判断，是为了与原文的 `category in BACKSTOP_RED_FLAG_CATEGORIES` 在原型链上的行为也相同。
const RED_FLAG_CATEGORY_KEYS: Record<BackstopRedFlagCategory, true> = {
  cardiac: true,
  syncope: true,
  neuro: true,
  gi_bleed: true,
  gi_alarm: true,
  bleeding: true,
  acute_abdomen: true,
  respiratory: true,
  sepsis: true,
  mental_crisis: true,
  shock: true,
  anaphylaxis: true,
  obstetric: true,
  pediatric_critical: true,
  poisoning: true,
  metabolic: true,
  vital_instability: true,
  other_critical: true,
};

const TRIAGE_BASIS_KEYS: Record<TriageBasis, true> = {
  acute_target_organ_damage: true,
  time_sensitive_cardiovascular_event: true,
  airway_breathing_failure: true,
  shock_or_anaphylaxis: true,
  acute_neurologic_deficit: true,
  major_active_bleeding: true,
  active_behavioral_crisis: true,
  obstetric_emergency: true,
  extreme_vital_instability: true,
  other_immediate_threat: true,
  urgent_review: true,
  clarification_needed: true,
  routine_care: true,
};

const EMERGENCY_TRIAGE_BASES: ReadonlySet<TriageBasis> = new Set([
  "acute_target_organ_damage",
  "time_sensitive_cardiovascular_event",
  "airway_breathing_failure",
  "shock_or_anaphylaxis",
  "acute_neurologic_deficit",
  "major_active_bleeding",
  "active_behavioral_crisis",
  "obstetric_emergency",
  "extreme_vital_instability",
  "other_immediate_threat",
]);

const CATEGORY_EMERGENCY_BASES: Record<BackstopRedFlagCategory, ReadonlySet<TriageBasis>> = {
  cardiac: new Set(["time_sensitive_cardiovascular_event", "acute_target_organ_damage", "shock_or_anaphylaxis", "other_immediate_threat"]),
  syncope: new Set(["time_sensitive_cardiovascular_event", "acute_neurologic_deficit", "shock_or_anaphylaxis", "other_immediate_threat"]),
  neuro: new Set(["acute_neurologic_deficit", "other_immediate_threat"]),
  gi_bleed: new Set(["major_active_bleeding", "shock_or_anaphylaxis", "other_immediate_threat"]),
  // 与 gi_bleed 刻意不同：警示征象本身是**限时排查恶性梗阻**，不是即刻威胁生命。
  // 只有合并活动性出血或循环失代偿时才升到 emergency；单纯吞咽梗阻/消瘦走提示与优先转诊，
  // 不占用急诊通道。放宽到 other_immediate_threat 会让每一个进食困难病人都弹急诊。
  gi_alarm: new Set(["major_active_bleeding", "shock_or_anaphylaxis"]),
  bleeding: new Set(["major_active_bleeding", "shock_or_anaphylaxis", "other_immediate_threat"]),
  acute_abdomen: new Set(["shock_or_anaphylaxis", "other_immediate_threat"]),
  respiratory: new Set(["airway_breathing_failure", "shock_or_anaphylaxis", "other_immediate_threat"]),
  sepsis: new Set(["shock_or_anaphylaxis", "extreme_vital_instability", "other_immediate_threat"]),
  mental_crisis: new Set(["active_behavioral_crisis"]),
  shock: new Set(["shock_or_anaphylaxis", "extreme_vital_instability"]),
  anaphylaxis: new Set(["shock_or_anaphylaxis", "airway_breathing_failure"]),
  obstetric: new Set(["obstetric_emergency", "major_active_bleeding", "shock_or_anaphylaxis"]),
  pediatric_critical: new Set(["airway_breathing_failure", "shock_or_anaphylaxis", "extreme_vital_instability", "other_immediate_threat"]),
  poisoning: new Set(["airway_breathing_failure", "acute_neurologic_deficit", "shock_or_anaphylaxis", "other_immediate_threat"]),
  metabolic: new Set(["acute_neurologic_deficit", "shock_or_anaphylaxis", "extreme_vital_instability", "other_immediate_threat"]),
  vital_instability: new Set(["acute_target_organ_damage", "airway_breathing_failure", "shock_or_anaphylaxis", "extreme_vital_instability"]),
  other_critical: EMERGENCY_TRIAGE_BASES,
};

const DISPOSITION_SETTINGS = ["emergency", "urgent_specialist", "insufficient_info", "outpatient_ok"] as const;
const PRIORITY_EVALUATION_WINDOWS = ["within_24h", "within_48h", "within_3d", "within_2w"] as const;

const VALID_STATUSES: ReadonlySet<string> = new Set([
  "positive", "possible", "negative", "historical", "unknown",
]);
const VALID_URGENCIES: ReadonlySet<string> = new Set([
  "emergency", "urgent", "clarify", "routine",
]);
const VALID_SUBJECTS: ReadonlySet<string> = new Set(["patient", "other", "uncertain"]);

function boundedString(value: unknown, maxLength: number): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, maxLength) : undefined;
}

function memberOf<const T extends readonly string[]>(value: unknown, values: T): T[number] | undefined {
  return typeof value === "string" && values.includes(value as T[number]) ? value as T[number] : undefined;
}

function safeJsonParse(text: string): unknown {
  try {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

function parseDiscriminatorScreen(raw: unknown): DiscriminatorScreen | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const status = (raw as { status?: unknown }).status;
  if (status !== "checked" && status !== "unavailable") return undefined;
  const list = (raw as { present?: unknown }).present;
  const present = Array.isArray(list)
    ? list.flatMap((item) => {
        const conceptId = item && typeof item === "object" ? (item as { conceptId?: unknown }).conceptId : undefined;
        const quote = item && typeof item === "object" ? (item as { quote?: unknown }).quote : undefined;
        return typeof conceptId === "string" && /^[a-z0-9-]{2,80}$/u.test(conceptId) && typeof quote === "string" && quote.length >= 2 && quote.length <= 200
          ? [{ conceptId, quote }]
          : [];
      }).slice(0, 30)
    : [];
  const models = (raw as { models?: unknown }).models;
  return {
    status,
    present: status === "checked" ? present : [],
    ...(Array.isArray(models) ? { models: models.filter((model): model is string => typeof model === "string").slice(0, 4) } : {}),
  };
}

function parseClinicalDisposition(raw: unknown): ClinicalDisposition | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const setting = memberOf((raw as { setting?: unknown }).setting, DISPOSITION_SETTINGS);
  if (!setting) return undefined;
  const rawList = (raw as { mustNotMiss?: unknown }).mustNotMiss;
  const mustNotMiss = Array.isArray(rawList)
    ? rawList.flatMap((item): MustNotMissCondition[] => {
        if (!item || typeof item !== "object") return [];
        const condition = String((item as { condition?: unknown }).condition || "").trim();
        const plausibility = memberOf((item as { plausibility?: unknown }).plausibility, ["likely", "possible"] as const);
        const rawQuotes = (item as { evidenceQuotes?: unknown }).evidenceQuotes;
        const evidenceQuotes = Array.isArray(rawQuotes)
          ? [...new Set(rawQuotes
              .filter((value): value is string => typeof value === "string")
              .map((value) => value.trim())
              .filter((value) => value.length >= 2 && value.length <= 200))].slice(0, 4)
          : [];
        if (condition.length < 2 || condition.length > 60 || !plausibility || evidenceQuotes.length === 0) return [];
        const timeWindow = memberOf((item as { timeWindow?: unknown }).timeWindow, PRIORITY_EVALUATION_WINDOWS);
        return [{ condition, plausibility, evidenceQuotes, ...(timeWindow ? { timeWindow } : {}) }];
      }).slice(0, 6)
    : [];
  // 升档必须说出要排除什么；只写 setting 不给依据的升档不作数（outpatient_ok 本身不需要依据）。
  if (setting !== "outpatient_ok" && mustNotMiss.length === 0) return undefined;
  const missingInfo = boundedString((raw as { missingInfo?: unknown }).missingInfo, 120);
  const rationale = boundedString((raw as { rationale?: unknown }).rationale, 300);
  return {
    setting,
    mustNotMiss,
    ...(missingInfo ? { missingInfo } : {}),
    ...(rationale ? { rationale } : {}),
  };
}

/**
 * clinical-facts.ts 的 parseClinicalFacts 原文；急症证据下限由调用方传入（不传即不做这一步，见文件头）。
 */
export function parseClinicalFactsWith(raw: unknown, evidenceFloor?: EmergencyEvidenceFloor): ClinicalFacts | null {
  const root = typeof raw === "string" ? safeJsonParse(raw) : raw;
  if (!root || typeof root !== "object") return null;
  const list = (root as { redFlags?: unknown }).redFlags;
  if (!Array.isArray(list)) return null;
  const redFlags: RedFlagFinding[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const {
      category,
      subject,
      status,
      urgency,
      triageBasis,
      quote,
      escalationRationale,
      escalationEvidenceQuotes,
    } = item as Record<string, unknown>;
    if (typeof category !== "string" || !(category in RED_FLAG_CATEGORY_KEYS)) continue;
    if (typeof subject !== "string" || !VALID_SUBJECTS.has(subject)) continue;
    if (typeof status !== "string" || !VALID_STATUSES.has(status)) continue;
    if (typeof quote !== "string" || !quote.trim()) continue;
    const parsedUrgency = typeof urgency === "string" && VALID_URGENCIES.has(urgency)
      ? urgency as RedFlagFinding["urgency"]
      : undefined;
    const parsedTriageBasis = typeof triageBasis === "string" && triageBasis in TRIAGE_BASIS_KEYS
      ? triageBasis as TriageBasis
      : undefined;
    if (!parsedUrgency || !parsedTriageBasis) continue;
    // Qwen 等模型会在正确判断 urgent 时沿用 emergency 的 basis（例如黑便稳定但写
    // major_active_bleeding）。urgency 已经限制了处置权限；把 basis 单调收敛为 urgent_review
    // 比整条丢弃更安全，也避免语义层因一个枚举配对错误完全 unavailable。
    const normalizedTriageBasis = status === "positive" && parsedUrgency === "urgent" &&
      EMERGENCY_TRIAGE_BASES.has(parsedTriageBasis)
      ? "urgent_review" as const
      : parsedTriageBasis;
    const dispositionContractSatisfied = parsedUrgency === "emergency"
      ? status === "positive" && EMERGENCY_TRIAGE_BASES.has(normalizedTriageBasis) &&
        CATEGORY_EMERGENCY_BASES[category as BackstopRedFlagCategory].has(normalizedTriageBasis)
      : parsedUrgency === "urgent"
        ? status === "positive" && normalizedTriageBasis === "urgent_review"
        : parsedUrgency === "clarify"
          ? (status === "positive" || status === "possible") && normalizedTriageBasis === "clarification_needed"
          : (status === "positive" || status === "negative" || status === "historical" || status === "unknown") &&
            normalizedTriageBasis === "routine_care";
    const subjectContractSatisfied = subject !== "uncertain" || (
      parsedUrgency === "clarify" && normalizedTriageBasis === "clarification_needed"
    );
    if (!dispositionContractSatisfied || !subjectContractSatisfied) continue;
    const parsedEscalationQuotes = Array.isArray(escalationEvidenceQuotes)
      ? [...new Set(escalationEvidenceQuotes
          .filter((value): value is string => typeof value === "string")
          .map((value) => value.trim())
          .filter((value) => value.length >= 2 && value.length <= 200))]
      : [];
    const parsedEscalationRationale = typeof escalationRationale === "string"
      ? escalationRationale.trim().slice(0, 600)
      : "";
    const validEscalation = parsedEscalationRationale.length >= 6 &&
      parsedEscalationQuotes.length >= 2 && parsedEscalationQuotes.length <= 6;
    const evidenceFloorText = validEscalation
      ? [quote.trim(), ...parsedEscalationQuotes].join("；")
      : quote.trim();
    const evidenceFloorSatisfied = parsedUrgency !== "emergency" || !evidenceFloor || evidenceFloor(
      category as BackstopRedFlagCategory,
      normalizedTriageBasis,
      evidenceFloorText,
    );
    redFlags.push({
      category: category as BackstopRedFlagCategory,
      subject: subject as RedFlagFinding["subject"],
      status: status as ClinicalStateStatus,
      // A model reader cannot acquire irreversible emergency authority from a quote that only
      // supports the prompt's urgent tier. Preserve the grounded finding and fail closed for formal
      // prescription, but cap it at urgent.
      urgency: evidenceFloorSatisfied ? parsedUrgency : "urgent",
      triageBasis: evidenceFloorSatisfied ? normalizedTriageBasis : "urgent_review",
      quote: quote.trim().slice(0, 200),
      ...(validEscalation ? {
        escalationRationale: parsedEscalationRationale,
        escalationEvidenceQuotes: parsedEscalationQuotes,
      } : {}),
    });
  }
  if (list.length > 0 && redFlags.length === 0) return null;
  const rawEncounterScope = (root as { encounterScope?: unknown }).encounterScope;
  const encounterStatus = rawEncounterScope && typeof rawEncounterScope === "object"
    ? memberOf(
        (rawEncounterScope as { status?: unknown }).status,
        ["active_current_target", "historical_or_stable_only", "unclear"] as const,
      )
    : undefined;
  const encounterQuote = rawEncounterScope && typeof rawEncounterScope === "object"
    ? boundedString((rawEncounterScope as { quote?: unknown }).quote, 240)
    : undefined;
  // 旧快照里的 reviewAgreement 不再读取：它只服务于已删除的「两次一致才下调」路径，而且单次抽取的
  // 模型输出本身就能写出这个字段——继续解析等于让抽取模型自证「已经过两次一致」。
  const encounterScope = encounterStatus && encounterQuote
    ? { status: encounterStatus, quote: encounterQuote }
    : undefined;
  const sourceFingerprint = typeof (root as { sourceFingerprint?: unknown }).sourceFingerprint === "string"
    ? (root as { sourceFingerprint: string }).sourceFingerprint.slice(0, 80)
    : undefined;
  const sourceCoverage = memberOf(
    (root as { sourceCoverage?: unknown }).sourceCoverage,
    ["full", "partial"] as const,
  );
  const sourceCharCountValue = (root as { sourceCharCount?: unknown }).sourceCharCount;
  const sourceCharCount = typeof sourceCharCountValue === "number" && Number.isSafeInteger(sourceCharCountValue) && sourceCharCountValue >= 0
    ? sourceCharCountValue
    : undefined;
  const semanticStatus = memberOf(
    (root as { semanticStatus?: unknown }).semanticStatus,
    ["checked", "unavailable"] as const,
  );
  const resultSource = memberOf(
    (root as { resultSource?: unknown }).resultSource,
    ["fresh", "cache", "failure"] as const,
  );
  const unavailableReason = memberOf(
    (root as { unavailableReason?: unknown }).unavailableReason,
    ["disabled", "aborted", "timeout", "model_error", "invalid_output", "signing_unavailable"] as const,
  );
  const reviewStatus = memberOf(
    (root as { reviewStatus?: unknown }).reviewStatus,
    ["checked", "single_pass", "skipped", "unavailable"] as const,
  );
  const attestationVersion = boundedString((root as { attestationVersion?: unknown }).attestationVersion, 80);
  const extractorVersion = boundedString((root as { extractorVersion?: unknown }).extractorVersion, 80);
  const promptVersion = boundedString((root as { promptVersion?: unknown }).promptVersion, 80);
  const extractedAtValue = boundedString((root as { extractedAt?: unknown }).extractedAt, 40);
  const extractedAt = extractedAtValue && Number.isFinite(Date.parse(extractedAtValue)) ? extractedAtValue : undefined;
  const rawModelTrace = (root as { modelTrace?: unknown }).modelTrace;
  const modelIdentity = (value: unknown): ClinicalFactsModelIdentity | undefined => {
    if (!value || typeof value !== "object") return undefined;
    const provider = boundedString((value as { provider?: unknown }).provider, 80);
    const model = boundedString((value as { model?: unknown }).model, 120);
    return provider && model ? { provider, model } : undefined;
  };
  const extractorIdentity = rawModelTrace && typeof rawModelTrace === "object"
    ? modelIdentity((rawModelTrace as { extractor?: unknown }).extractor)
    : undefined;
  const modelTrace = extractorIdentity ? { extractor: extractorIdentity } : undefined;
  const customerBindingHash = typeof (root as { customerBindingHash?: unknown }).customerBindingHash === "string" &&
    /^[a-f0-9]{64}$/.test((root as { customerBindingHash: string }).customerBindingHash)
    ? (root as { customerBindingHash: string }).customerBindingHash
    : undefined;
  const attestation = typeof (root as { attestation?: unknown }).attestation === "string" && /^hmac-sha256:[a-f0-9]{64}$/.test((root as { attestation: string }).attestation)
    ? (root as { attestation: string }).attestation
    : undefined;
  // 阳性症状:此处只做**结构校验**(字段存在、长度合理)。
  // 引用接地(quote 必须是病历原文子串)由运行时在拿得到原文的地方执行——
  // parseClinicalFacts 只接收模型输出,看不到病历,不能在这里假装校验过。
  // 接地失败的条目静默丢弃而非使整份失效:它只用于「不把存在的症状说成否认」这一个用途,
  // 少一条的后果是该症状退回纯规则判定(即现状),不会引入新错误。
  const rawAffirmed = (root as { affirmedSymptoms?: unknown }).affirmedSymptoms;
  const affirmedSymptoms = Array.isArray(rawAffirmed)
    ? rawAffirmed.flatMap((item) => {
        if (!item || typeof item !== "object") return [];
        const term = String((item as { term?: unknown }).term || "").trim();
        const quote = String((item as { quote?: unknown }).quote || "").trim();
        if (term.length < 1 || term.length > 20 || quote.length < 2) return [];
        return [{ term, quote }];
      }).slice(0, 40)
    : [];

  const disposition = semanticStatus === "unavailable"
    ? undefined
    : parseClinicalDisposition((root as { disposition?: unknown }).disposition);

  return {
    // An unavailable semantic check cannot carry forward findings from an earlier successful run.
    redFlags: semanticStatus === "unavailable" ? [] : redFlags,
    disposition,
    affirmedSymptoms: semanticStatus === "unavailable" ? undefined : affirmedSymptoms,
    encounterScope: semanticStatus === "unavailable" ? undefined : encounterScope,
    sourceFingerprint,
    sourceCoverage,
    sourceCharCount,
    semanticStatus,
    resultSource,
    unavailableReason: semanticStatus === "unavailable" ? unavailableReason : undefined,
    reviewStatus,
    attestationVersion,
    extractorVersion,
    promptVersion,
    extractedAt,
    modelTrace,
    customerBindingHash,
    attestation,
    discriminatorScreen: parseDiscriminatorScreen((root as { discriminatorScreen?: unknown }).discriminatorScreen),
  };
}

/** 结构读取：页面与两端共用的显示材料用它。与 parseClinicalFacts 的差别只有「不做急症证据下限」一处。 */
export function readClinicalFactsShape(raw: unknown): ClinicalFacts | null {
  return parseClinicalFactsWith(raw);
}

/**
 * clinical-facts.ts 的 encounterScopeAwaitingConfirmation 原文（「本次就诊目标待医生确认」判据里不需要密钥的那一半）。
 * 服务端 hasUnconfirmedUnclearEncounterScope 在其上再验事实签名；页面用这一半决定要不要给确认入口。
 */
export function encounterScopeAwaitingConfirmation(
  facts: Pick<ClinicalFacts, "encounterScope" | "sourceFingerprint"> | undefined,
  confirmation: { sourceFingerprint: string } | undefined,
): boolean {
  if (facts?.encounterScope?.status !== "unclear") return false;
  const sourceFingerprint = facts.sourceFingerprint;
  if (!sourceFingerprint) return false;
  return confirmation?.sourceFingerprint !== sourceFingerprint;
}
