// 医生页面的病例安全判定（浏览器侧接线）。2026-12-13 前端减重第五步。
//
// 页面不再引入 diagnosis-safety：每一处原先在浏览器里同步运行安全闸门的地方，改读服务端对「这一份病例状态」
// 的核对结果（safety-view.ts，逐字节绑定）。本文件不含任何临床判据，只做三件事：
//   1. 同步读：缓存里有与该状态逐字对应的核对结果就用它，否则是「未核对」——
//      未核对不写任何闸门结论（safetyGate 不写、完整度写最低档、不写锁），页面按 PENDING_SAFETY_VIEW 的
//      最保守取值显示（不放行）。等待状态因此不会被存进病例或快照，也就不存在「恢复后永久锁死」；
//   2. 先核对再转换：verifiedCaseSafety(compute) 先把 compute 里用到的病例状态逐个核对回来，再同步重跑
//      compute——状态转换本身与服务端是同一段代码（followup-display-state-core.ts），只是安全判定来自核对结果；
//   3. 补核：未核对期间落下的状态，在与它逐字对应的结果到达后补写闸门（settleCaseSafety）。
// 旧请求的结果只记在它自己的状态名下（safety-view.ts 的缓存键），不会套到之后的状态上。
import type { CaseState, Completeness, SafetyGate } from "./diagnosis-types";
import {
  PENDING_SAFETY_VIEW, isVerifiedSafetyView, requestSafetyView, safetyViewFor, safetyViewStateKey,
  type PendingSafetyView, type SafetyView, type SafetyViewPermission, type SafetyViewRiskFollowup, type SafetyViewTransport,
} from "./safety-view";
import type { CaseSafetyPort } from "./followup-display-state-core";

/** 未核对时写回病例的完整度：与新建病例相同的最低档。它不是任何病历的核对结论。 */
const UNVERIFIED_COMPLETENESS = Object.freeze({ level: "A", redFlag: 0, infoGain: 0, managementImpact: 0, answerability: 0 }) as Completeness;
const VERIFY_ROUNDS = 4;
const VERIFY_TIMEOUT_MS = 8_000;
const RETRY_DELAYS_MS = [400];

type CaseSafetyView = SafetyView | Readonly<PendingSafetyView>;

// 同步计算期间记录缺核对结果的病例状态（verifiedCaseSafety 用）。渲染时不记录。
let missCollector: CaseState[] | undefined;

function viewOf(state: CaseState): CaseSafetyView {
  const view = safetyViewFor(state);
  if (!isVerifiedSafetyView(view)) missCollector?.push(state);
  return view;
}

function unverified(state: CaseState): CaseState {
  return { ...state, completeness: UNVERIFIED_COMPLETENESS, safetyGate: undefined };
}

/** 服务端 withSafetyGate 的结果：只写 completeness 与 safetyGate。未核对时两者都不带结论。 */
export function withSafetyGate(state: CaseState): CaseState {
  const view = viewOf(state);
  return isVerifiedSafetyView(view) ? { ...state, completeness: view.completeness, safetyGate: view.safetyGate } : unverified(state);
}

/** 服务端 reconcileRestoredCaseState 的结果（闸门 + 恢复规则给出的锁）。未核对时不写锁。 */
export function reconcileRestoredCaseState(state: CaseState): CaseState {
  const view = viewOf(state);
  return isVerifiedSafetyView(view)
    ? { ...state, completeness: view.completeness, safetyGate: view.safetyGate, safetyLocked: view.restoredSafetyLocked, lastError: state.lastError }
    : unverified(state);
}

/** 该状态的闸门；未核对时是不放行的固定闸门（isPendingSafetyGate 可辨认）。 */
export function evaluateSafetyGate(state: CaseState): SafetyGate {
  return viewOf(state).safetyGate;
}

export function isPendingSafetyGate(gate: SafetyGate | undefined): boolean {
  return gate === PENDING_SAFETY_VIEW.safetyGate;
}

/** 病例状态是否带着核对过的闸门。 */
export function caseSafetyVerified(state: Pick<CaseState, "safetyGate">): boolean {
  return state.safetyGate !== undefined && !isPendingSafetyGate(state.safetyGate);
}

/** 未核对时：不含剂量、不可正式采纳。 */
export function derivePrescriptionPermission(state: CaseState): SafetyViewPermission {
  return viewOf(state).permission;
}

/**
 * 服务端 deriveSafetyLocked(state)（不带附加条件）与页面自己的附加锁取或。
 * 未核对时只返回附加锁：安全锁此时不写进病例（页面按未核对显示、写回与导出另有服务端核对），结果到达后再定。
 */
export function deriveSafetyLocked(
  state: CaseState,
  opts: { truncated?: boolean; placeholderSource?: boolean; contentMismatch?: boolean; hardSafetyLock?: boolean } = {},
): boolean {
  const view = viewOf(state);
  return Boolean((isVerifiedSafetyView(view) && view.safetyLocked) ||
    opts.truncated || opts.placeholderSource || opts.contentMismatch || opts.hardSafetyLock);
}

export function detectProgrammaticRedFlags(state: CaseState): string[] {
  return viewOf(state).programmaticRedFlags;
}

/** 当前红旗提示语对应的规则编号（服务端 redFlagRuleIdForMessage）；未核对或认不出时为空串。 */
export function redFlagRuleIdForCase(state: CaseState): string {
  return viewOf(state).redFlagRuleId;
}

/** 旧快照（没有结构化辨证结果）的正文是否构成可执行的辨病辨证：服务端按正文判定；未核对时按否。 */
export function diagnosisTextExecutable(state: CaseState): boolean {
  const view = viewOf(state);
  return view.diagnosis.actionable && !view.diagnosis.limited;
}

/** 服务端 buildDeterministicRiskFollowupPayload(state)；未核对或服务端未能生成时没有。 */
export function deterministicRiskFollowup(state: CaseState): SafetyViewRiskFollowup | undefined {
  const view = viewOf(state);
  return isVerifiedSafetyView(view) && view.riskFollowup ? view.riskFollowup : undefined;
}

/** 候选方药被截断时的不含剂量说明（服务端渲染，与病例无关）；未核对时没有，页面不自造正文。 */
export function truncatedPrescriptionNotice(state: CaseState): string | undefined {
  const view = viewOf(state);
  return isVerifiedSafetyView(view) ? view.truncatedPrescription : undefined;
}

/** 说明书风险提示对本例患者的可见文本（服务端投影）；未核对或未列出时照显原文，不隐藏任何条款。 */
export function visibleMedicationRiskNote(riskNote: string | null | undefined, state: CaseState): string {
  const source = String(riskNote || "").trim();
  if (!source) return source;
  const view = viewOf(state);
  if (!isVerifiedSafetyView(view)) return source;
  return view.medicationRiskNotes.find((note) => note.source === source)?.visible ?? source;
}

/** 浏览器侧的安全判定：与服务端共用的状态转换（followup-display-state-core.ts）绑定到这里。 */
export const browserCaseSafetyPort: CaseSafetyPort = {
  withSafetyGate,
  reconcileRestoredCaseState,
  formalAdoptionBlocked: (state) => derivePrescriptionPermission(state).formalAdoption === "blocked",
};

let transport: SafetyViewTransport | undefined;

/** 页面启动时装一次：核对请求只发往当前服务的 safety-view 路由。 */
export function installSafetyViewTransport(next: SafetyViewTransport | undefined): void {
  transport = next;
}

const delay = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

/** 取该状态的核对结果并记入缓存（失败重试一次）；取不到返回 undefined，调用方按未核对处理。 */
export async function requestCaseSafetyView(
  state: CaseState,
  options: { signal?: AbortSignal; retries?: number } = {},
): Promise<SafetyView | undefined> {
  const send = transport;
  if (!send) return undefined;
  const retries = options.retries ?? RETRY_DELAYS_MS.length;
  for (let attempt = 0; ; attempt += 1) {
    const view = await requestSafetyView(state, send, { timeoutMs: VERIFY_TIMEOUT_MS, ...(options.signal ? { signal: options.signal } : {}) });
    if (view || attempt >= retries || options.signal?.aborted) return view;
    await delay(RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)] ?? 400);
  }
}

function collecting<T>(compute: () => T): { value: T; missing: CaseState[] } {
  const previous = missCollector;
  const missing: CaseState[] = [];
  missCollector = missing;
  try {
    return { value: compute(), missing };
  } finally {
    missCollector = previous;
  }
}

/**
 * 先核对、再转换。compute 必须是确定的同步计算（不取时钟、不产生副作用）：它会被重跑，
 * 每一轮把其中缺核对结果的病例状态取回来（后一步要核对的状态可能取决于前一步的结果，所以是多轮）。
 * verified=false 表示有状态没核对到：value 是按「未核对」算出的结果——不带闸门结论、不写锁。
 */
export async function verifiedCaseSafety<T>(
  compute: () => T,
  options: { signal?: AbortSignal; retries?: number } = {},
): Promise<{ value: T; verified: boolean }> {
  let attempt = collecting(compute);
  for (let round = 0; attempt.missing.length > 0 && round < VERIFY_ROUNDS; round += 1) {
    if (!transport || options.signal?.aborted) break;
    const pending = [...new Map(attempt.missing.map((state) => [safetyViewStateKey(state), state])).values()];
    const views = await Promise.all(pending.map((state) => requestCaseSafetyView(state, options)));
    if (views.some((view) => !view)) break;
    attempt = collecting(compute);
  }
  return { value: attempt.value, verified: attempt.missing.length === 0 };
}

/**
 * 补核：未核对期间落下的病例状态，在与它逐字对应的核对结果到达后补写闸门。
 * lock="derive" 用于本该同时写安全锁的那一步（候选方药生成完成）；其余只补闸门。结果未到返回 undefined。
 */
export function settleCaseSafety(state: CaseState, lock: "keep" | "derive" = "keep"): CaseState | undefined {
  const view = safetyViewFor(state);
  if (!isVerifiedSafetyView(view)) return undefined;
  return {
    ...state, completeness: view.completeness, safetyGate: view.safetyGate,
    ...(lock === "derive" ? { safetyLocked: view.safetyLocked } : {}),
  };
}
