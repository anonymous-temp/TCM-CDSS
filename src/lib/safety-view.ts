// 医生页面读的安全核对结果（服务端确定性层算出、与本次病例状态逐字节绑定）。本文件不引入 diagnosis-safety。
//
// 2026-12-13 前端减重第四步（基础件）：页面原先在浏览器里跑 withSafetyGate / derivePrescriptionPermission 等整套
// 安全闸门（连带约 1.4MB 规则与词表）。改为由受保护的内部路由 /api/diagnosis/safety-view 用服务端同一份实现
// （diagnosis-safety.ts，经租户绑定后的病例）算出，页面只读结果。约束：
//   1. 结果只认与请求病例状态逐字节一致的响应：服务端回显它收到的病例状态的 SHA-256（stableWarningJson 规范化），
//      页面用自己发出的那份算同一摘要，对不上、版本不对、字段多一个少一个都丢弃；
//   2. 未取到结果（未请求、请求失败、超时、断网、旧请求、响应不合规）一律是「未核对」，不是「无风险」：
//      PENDING_SAFETY_VIEW 不允许辨证推进、不允许剂量、不可正式采纳、按安全锁处理；
//   3. 本文件不复制任何临床判据：页面需要的每个安全判断都来自服务端结果，未核对时只取最保守的固定值；
//   4. 缓存按病例状态本身做键（规范化 JSON），一个病例状态的结果永远不会套到另一个状态上。
//
// 本模块只是数据与绑定层。页面怎样用这些结果做病例状态转换，见 safety-view-case.ts（浏览器侧接线）与
// followup-display-state-core.ts（服务端与浏览器共用的同一套状态转换）。
//
// 2026-12-13 第五步（v2）：页面不再引入 diagnosis-safety，原先在浏览器里同步算的几样改由本结果携带：
//   · restoredSafetyLocked —— reconcileRestoredCaseState 对本病例给出的锁（恢复本地快照、补核未核对状态时写回）；
//   · truncatedPrescription —— 候选方药被截断时页面展示的不含剂量说明（固定闸门，服务端渲染）；
//   · riskFollowup —— 确定性随访（M05 不可用、审方响应缺随访、不含剂量页时的兜底）；
//   · medicationRiskNotes —— 说明书风险提示对本例患者的可见投影（原 clinicianVisibleMedicationRiskNote）。
// 绑定与缓存键不含 completeness、safetyGate 两个字段：它们是闸门的输出而不是输入（withSafetyGate 每次按病历
// 重算并覆盖，证明见 test-rebuild-safety-view-route A2），写回结果以后同一份病例仍是同一把键。

import type { CaseState, Completeness, SafetyGate, StructuredFollowupTimelineItem } from "./diagnosis-types";
import { stableWarningJson } from "./warning-display-binding";

export const SAFETY_VIEW_VERSION = "tcm-cdss-safety-view-v2" as const;
export const SAFETY_VIEW_PATH = "/api/diagnosis/safety-view";
export const SAFETY_VIEW_TIMEOUT_MS = 15_000;
const CACHE_LIMIT = 32;
const MAX_TEXT = 4_000;
const MAX_LIST = 64;
const MAX_LIMITED_PRESCRIPTION = 40_000;
const MAX_RISK_FOLLOWUP = 60_000;
const MAX_RISK_NOTE = 8_000;

/**
 * 候选方药被截断或药味表未闭合时页面使用的固定闸门（原在医生页面内联）。页面不再自己渲染正文：
 * 服务端用同一个 buildSafetyLimitedPrescription 渲染后随核对结果下发（truncatedPrescription）。
 */
export const TRUNCATED_PRESCRIPTION_GATE: SafetyGate = Object.freeze({
  status: "needs_information",
  allowDiagnosis: true,
  allowDosePrescription: false,
  action: "complete_before_prescription",
  missingItems: ["候选方药完整性"],
  redFlags: [],
  reasons: ["候选方药生成被截断或药味表未闭合，系统未展示半截处方。"],
}) as SafetyGate;

export type SafetyViewRiskFollowup = { markdown: string; timelineItems: StructuredFollowupTimelineItem[] };
export type SafetyViewMedicationRiskNote = { source: string; visible: string };

export type SafetyViewPermission = {
  candidateMode: "full_dose" | "limited_dose" | "non_dose_only" | "blocked";
  formalAdoption: "eligible_after_doctor_confirmation" | "blocked";
  reasons: string[];
  pediatricDose?: Record<string, unknown>;
};

export type SafetyView = {
  version: typeof SAFETY_VIEW_VERSION;
  /** 服务端收到的病例状态的摘要（stableWarningJson → SHA-256 hex）。 */
  stateDigest: string;
  verified: true;
  completeness: Completeness;
  safetyGate: SafetyGate;
  permission: SafetyViewPermission;
  /** deriveSafetyLocked(withSafetyGate(state)) 不带任何附加条件的结果；页面的截断/占位等附加锁在其上取或。 */
  safetyLocked: boolean;
  /** reconcileRestoredCaseState(state).safetyLocked：闸门不允许辨证或剂量即上锁，否则保留病例原有的锁。 */
  restoredSafetyLocked: boolean;
  programmaticRedFlags: string[];
  redFlagRuleId: string;
  diagnosis: { actionable: boolean; limited: boolean };
  prescription: { nonDose: boolean };
  /** buildSafetyLimitedPrescription(safetyGate)：服务端写的不含剂量页正文。 */
  limitedPrescription: string;
  /** buildSafetyLimitedPrescription(TRUNCATED_PRESCRIPTION_GATE)。 */
  truncatedPrescription: string;
  /** buildDeterministicRiskFollowupPayload(withSafetyGate(state))；服务端未能生成时为 null。 */
  riskFollowup: SafetyViewRiskFollowup | null;
  /** 只列可见文本与说明书原文不同的条目；没列的条目原文照显。 */
  medicationRiskNotes: SafetyViewMedicationRiskNote[];
};

export type PendingSafetyView = Omit<SafetyView, "verified" | "stateDigest" | "version" | "completeness" | "limitedPrescription"
  | "truncatedPrescription" | "riskFollowup" | "medicationRiskNotes"> & {
  verified: false;
  completeness?: undefined;
  limitedPrescription?: undefined;
  truncatedPrescription?: undefined;
  riskFollowup?: undefined;
  medicationRiskNotes?: undefined;
};

export const SAFETY_VIEW_PENDING_REASON = "安全核对结果尚未返回，暂按不可执行处理（不显示剂量、不可采纳）";

/** 未核对时的唯一取值：不放行任何一项。 */
export const PENDING_SAFETY_VIEW: Readonly<PendingSafetyView> = Object.freeze({
  verified: false,
  safetyGate: Object.freeze({
    status: "needs_information",
    allowDiagnosis: false,
    allowDosePrescription: false,
    candidateMode: "non_dose_only",
    action: "complete_before_prescription",
    missingItems: [SAFETY_VIEW_PENDING_REASON],
    missingItemCodes: [],
    redFlags: [],
    advisories: [],
    reasons: [SAFETY_VIEW_PENDING_REASON],
  }) as SafetyGate,
  permission: Object.freeze({ candidateMode: "non_dose_only", formalAdoption: "blocked", reasons: [SAFETY_VIEW_PENDING_REASON] }) as SafetyViewPermission,
  safetyLocked: true,
  restoredSafetyLocked: true,
  programmaticRedFlags: [],
  redFlagRuleId: "",
  diagnosis: Object.freeze({ actionable: false, limited: true }),
  prescription: Object.freeze({ nonDose: true }),
}) as Readonly<PendingSafetyView>;

const record = (value: unknown): Record<string, unknown> | undefined =>
  value != null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const exactKeys = (row: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(row).length === keys.length && keys.every((key) => Object.hasOwn(row, key));
const boundedText = (value: unknown, max = MAX_TEXT): value is string => typeof value === "string" && value.length <= max;
const textList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.length <= MAX_LIST && value.every((item) => boundedText(item));
const oneOf = <T extends string>(value: unknown, allowed: readonly T[]): value is T =>
  typeof value === "string" && (allowed as readonly string[]).includes(value);
const unit = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;

const TOP_KEYS = ["version", "stateDigest", "completeness", "safetyGate", "permission", "safetyLocked", "restoredSafetyLocked",
  "programmaticRedFlags", "redFlagRuleId", "diagnosis", "prescription", "limitedPrescription", "truncatedPrescription",
  "riskFollowup", "medicationRiskNotes"] as const;
const CANDIDATE_MODES = ["full_dose", "limited_dose", "non_dose_only", "blocked"] as const;

function parseCompleteness(value: unknown): Completeness | undefined {
  const row = record(value);
  if (!row || !exactKeys(row, ["level", "redFlag", "infoGain", "managementImpact", "answerability"])) return undefined;
  if (!oneOf(row.level, ["A", "B", "C"] as const) || !unit(row.redFlag) || !unit(row.infoGain) ||
    !unit(row.managementImpact) || !unit(row.answerability)) return undefined;
  return { level: row.level, redFlag: row.redFlag as number, infoGain: row.infoGain as number,
    managementImpact: row.managementImpact as number, answerability: row.answerability as number };
}

/**
 * 闸门：必备字段逐项校验；可选的结构化附件（redFlagFindings / semanticTriage 等）只校验类型并原样保留。
 */
function parseGate(value: unknown): SafetyGate | undefined {
  const row = record(value);
  if (!row) return undefined;
  if (!oneOf(row.status, ["ready", "needs_information", "red_flag"] as const) ||
    typeof row.allowDiagnosis !== "boolean" || typeof row.allowDosePrescription !== "boolean" ||
    !oneOf(row.action, ["proceed", "complete_before_prescription", "refer_or_emergency"] as const) ||
    !textList(row.missingItems) || !textList(row.redFlags) || !textList(row.reasons)) return undefined;
  if (row.candidateMode !== undefined && !oneOf(row.candidateMode, CANDIDATE_MODES)) return undefined;
  if (row.advisories !== undefined && !textList(row.advisories)) return undefined;
  if (row.missingItemCodes !== undefined && !textList(row.missingItemCodes)) return undefined;
  if (row.redFlagFindings !== undefined && !(Array.isArray(row.redFlagFindings) && row.redFlagFindings.length <= MAX_LIST &&
    row.redFlagFindings.every((item) => {
      const finding = record(item);
      return Boolean(finding) && boundedText(finding!.ruleId, 200) && boundedText(finding!.sourceQuote) &&
        boundedText(finding!.ruleExplanation) && boundedText(finding!.message) && finding!.severity === "emergency";
    }))) return undefined;
  if (row.semanticTriage !== undefined && !record(row.semanticTriage)) return undefined;
  if (JSON.stringify(row).length > 200_000) return undefined;
  return row as unknown as SafetyGate;
}

function parsePermission(value: unknown): SafetyViewPermission | undefined {
  const row = record(value);
  if (!row) return undefined;
  const keys = Object.keys(row);
  if (!keys.every((key) => ["candidateMode", "formalAdoption", "reasons", "pediatricDose"].includes(key))) return undefined;
  if (!oneOf(row.candidateMode, CANDIDATE_MODES) ||
    !oneOf(row.formalAdoption, ["eligible_after_doctor_confirmation", "blocked"] as const) || !textList(row.reasons)) return undefined;
  if (row.pediatricDose !== undefined && !record(row.pediatricDose)) return undefined;
  return {
    candidateMode: row.candidateMode, formalAdoption: row.formalAdoption, reasons: [...row.reasons],
    ...(row.pediatricDose !== undefined ? { pediatricDose: row.pediatricDose as Record<string, unknown> } : {}),
  };
}

/** 确定性随访：只核对形状与总量上限（逐项内容由服务端 buildDeterministicRiskFollowupPayload 写，页面原样使用）。 */
function parseRiskFollowup(value: unknown): SafetyViewRiskFollowup | null | undefined {
  if (value === null) return null;
  const row = record(value);
  if (!row || !exactKeys(row, ["markdown", "timelineItems"]) || !boundedText(row.markdown, MAX_RISK_FOLLOWUP) ||
    !Array.isArray(row.timelineItems) || row.timelineItems.length > MAX_LIST) return undefined;
  const timelineItems: StructuredFollowupTimelineItem[] = [];
  for (const entry of row.timelineItems) {
    const item = record(entry);
    if (!item || !exactKeys(item, ["time", "action", "indicators", "triggers"]) ||
      !boundedText(item.time) || !boundedText(item.action) || !textList(item.indicators) || !textList(item.triggers)) return undefined;
    timelineItems.push({ time: item.time, action: item.action, indicators: [...item.indicators], triggers: [...item.triggers] });
  }
  return { markdown: row.markdown, timelineItems };
}

function parseMedicationRiskNotes(value: unknown): SafetyViewMedicationRiskNote[] | undefined {
  if (!Array.isArray(value) || value.length > MAX_LIST) return undefined;
  const notes: SafetyViewMedicationRiskNote[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    const row = record(entry);
    if (!row || !exactKeys(row, ["source", "visible"]) || !boundedText(row.source, MAX_RISK_NOTE) || !row.source ||
      !boundedText(row.visible, MAX_RISK_NOTE) || row.visible === row.source || seen.has(row.source)) return undefined;
    seen.add(row.source);
    notes.push({ source: row.source, visible: row.visible });
  }
  return notes;
}

/** 严格解析：摘要必须等于页面自己发出的那份病例状态的摘要，其余任何偏差都返回 undefined。 */
export function parseSafetyView(value: unknown, requestedDigest: string): SafetyView | undefined {
  const row = record(value);
  if (!row || !exactKeys(row, TOP_KEYS) || row.version !== SAFETY_VIEW_VERSION) return undefined;
  if (typeof row.stateDigest !== "string" || !/^[0-9a-f]{64}$/.test(row.stateDigest) || row.stateDigest !== requestedDigest) return undefined;
  const completeness = parseCompleteness(row.completeness);
  const safetyGate = parseGate(row.safetyGate);
  const permission = parsePermission(row.permission);
  if (!completeness || !safetyGate || !permission) return undefined;
  if (typeof row.safetyLocked !== "boolean" || typeof row.restoredSafetyLocked !== "boolean" ||
    !textList(row.programmaticRedFlags) || !boundedText(row.redFlagRuleId, 200)) return undefined;
  const diagnosis = record(row.diagnosis);
  const prescription = record(row.prescription);
  if (!diagnosis || !exactKeys(diagnosis, ["actionable", "limited"]) ||
    typeof diagnosis.actionable !== "boolean" || typeof diagnosis.limited !== "boolean") return undefined;
  if (!prescription || !exactKeys(prescription, ["nonDose"]) || typeof prescription.nonDose !== "boolean") return undefined;
  if (!boundedText(row.limitedPrescription, MAX_LIMITED_PRESCRIPTION) || !boundedText(row.truncatedPrescription, MAX_LIMITED_PRESCRIPTION)) return undefined;
  const riskFollowup = parseRiskFollowup(row.riskFollowup);
  const medicationRiskNotes = parseMedicationRiskNotes(row.medicationRiskNotes);
  if (riskFollowup === undefined || !medicationRiskNotes) return undefined;
  // 闸门与权限必须自洽：权限的呈现模式就是闸门下发的呈现模式；不允许辨证或红旗时不可能正式采纳。
  if (safetyGate.candidateMode !== undefined && safetyGate.candidateMode !== permission.candidateMode) return undefined;
  // deriveSafetyLocked 的定义：不允许辨证或不可正式采纳即上锁（这里只核对定义本身，不复制任何临床判据）。
  if ((!safetyGate.allowDiagnosis || permission.formalAdoption === "blocked") && row.safetyLocked !== true) return undefined;
  // reconcileRestoredCaseState 的定义：闸门不允许辨证或不允许剂量时，恢复后的病例一律上锁。
  if ((!safetyGate.allowDiagnosis || !safetyGate.allowDosePrescription) && row.restoredSafetyLocked !== true) return undefined;
  return {
    version: SAFETY_VIEW_VERSION, stateDigest: row.stateDigest, verified: true, completeness, safetyGate, permission,
    safetyLocked: row.safetyLocked, restoredSafetyLocked: row.restoredSafetyLocked,
    programmaticRedFlags: [...row.programmaticRedFlags], redFlagRuleId: row.redFlagRuleId,
    diagnosis: { actionable: diagnosis.actionable, limited: diagnosis.limited },
    prescription: { nonDose: prescription.nonDose }, limitedPrescription: row.limitedPrescription,
    truncatedPrescription: row.truncatedPrescription, riskFollowup, medicationRiskNotes,
  };
}

/** 闸门的两个输出字段：每次核对都由服务端按病历重算，不参与绑定（它们不是闸门的输入）。 */
const SAFETY_VIEW_OUTPUT_FIELDS = ["completeness", "safetyGate"] as const;

/** 发给服务端核对、也用来做绑定键的那份病例：原样，只去掉闸门自己的两个输出字段。 */
export function safetyViewInput<T>(state: T): T {
  const row = record(state);
  if (!row || !SAFETY_VIEW_OUTPUT_FIELDS.some((key) => Object.hasOwn(row, key))) return state;
  const input: Record<string, unknown> = { ...row };
  for (const key of SAFETY_VIEW_OUTPUT_FIELDS) delete input[key];
  return input as T;
}

/** 病例状态的规范化文本：页面与服务端用同一个函数（stableWarningJson，去掉闸门的两个输出字段）。 */
export function safetyViewStateKey(state: CaseState | unknown): string {
  return stableWarningJson(safetyViewInput(state));
}

export async function safetyViewDigestOfKey(key: string): Promise<string | undefined> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return undefined;
  const bytes = new Uint8Array(await subtle.digest("SHA-256", new TextEncoder().encode(key)));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

const cache = new Map<string, SafetyView>();
const inFlight = new Map<string, Promise<SafetyView | undefined>>();
const listeners = new Set<() => void>();

function remember(key: string, view: SafetyView): void {
  cache.delete(key);
  cache.set(key, view);
  while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
  for (const listener of [...listeners]) {
    try { listener(); } catch { /* 订阅方自身异常不影响缓存 */ }
  }
}

/** 同步读：只有逐字对应当前病例状态的已核对结果，否则返回最保守的「未核对」。 */
export function safetyViewFor(state: CaseState | unknown): SafetyView | Readonly<PendingSafetyView> {
  return cache.get(safetyViewStateKey(state)) ?? PENDING_SAFETY_VIEW;
}

export function isVerifiedSafetyView(view: SafetyView | Readonly<PendingSafetyView>): view is SafetyView {
  return view.verified === true;
}

export function subscribeSafetyView(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export type SafetyViewTransport = (body: string, signal?: AbortSignal) => Promise<{ ok: boolean; body: unknown }>;

/**
 * 取核对结果；失败、超时、中止、响应不合规、摘要对不上一律返回 undefined（调用方按「未核对」处理）。
 * 结果只记到发出请求时那份病例状态名下——之后状态变了，旧结果不会套到新状态上。
 */
export async function requestSafetyView(
  state: CaseState,
  transport: SafetyViewTransport,
  options: { signal?: AbortSignal; timeoutMs?: number; fresh?: boolean } = {},
): Promise<SafetyView | undefined> {
  if (options.signal?.aborted) return undefined;
  const key = safetyViewStateKey(state);
  // 正式写回、报告导出须按当前登录租户、当前规则重新核验，不消费预览回执。
  const cached = options.fresh ? undefined : cache.get(key);
  if (cached) return cached;
  const pending = options.fresh ? undefined : inFlight.get(key);
  if (pending && !options.signal) return pending;
  const run = (async () => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const digest = await safetyViewDigestOfKey(key);
      if (!digest || options.signal?.aborted) return undefined;
      const body = `{"caseState":${key},"stateDigest":${JSON.stringify(digest)}}`;
      const timeout = new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), options.timeoutMs ?? SAFETY_VIEW_TIMEOUT_MS);
      });
      const response = await Promise.race([transport(body, options.signal), timeout]);
      if (!response || !response.ok || options.signal?.aborted) return undefined;
      const view = parseSafetyView(response.body, digest);
      if (view && !options.fresh) remember(key, view);
      return view;
    } catch {
      return undefined;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  })();
  if (!options.signal && !options.fresh) {
    inFlight.set(key, run);
    void run.finally(() => { if (inFlight.get(key) === run) inFlight.delete(key); });
  }
  return run;
}

/** 仅测试用：清空页面内缓存。 */
export function resetSafetyViewForTest(): void {
  cache.clear();
  inFlight.clear();
}
