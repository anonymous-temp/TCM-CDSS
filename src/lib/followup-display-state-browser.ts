// 医生页面入口：与服务端共用的病例状态转换（followup-display-state-core.ts），安全判定取服务端核对结果
// （safety-view-case.ts）。不引入 diagnosis-safety。导出名与服务端入口 followup-display-state.ts 相同。
//
// 这三个转换是同步的：缓存里有逐字对应的核对结果就与服务端算出同样的状态，否则得到「未核对」的状态
// （不带闸门结论、不写锁）。页面在转换前用 verifiedCaseSafety 把核对结果取回来；恢复本地快照时先显示未核对的
// 病例，结果到达后用 verifiedRestoredCase 按服务端同样的顺序重做一次恢复。
import type { CaseState, Phase } from "./diagnosis-types";
import { createFollowupDisplayReducers } from "./followup-display-state-core";
import { browserCaseSafetyPort, caseSafetyVerified, verifiedCaseSafety } from "./safety-view-case";

export {
  structuredHerbWarningProfile, markdownTableCell, buildAcceptedPrescriptionMarkdown, buildAcceptedPrescriptionWarningProjection,
  shouldRenderEvidenceStatus, extractRiskAuditSection, extractRiskNonAuditSection, replaceRiskAssessmentFollowup,
  recoverInterruptedRun, preserveUnchangedHisSnapshot, revisionFromAudit,
  type AcceptedPrescriptionDisplayResult,
} from "./followup-display-state-core";

const reducers = createFollowupDisplayReducers(browserCaseSafetyPort);

export const applyCompletedM05DisplayResult = reducers.applyCompletedM05DisplayResult;
export const applyAcceptedPrescriptionDisplayResult = reducers.applyAcceptedPrescriptionDisplayResult;
/** 不登记恢复输入的原函数：存储视图复算（warning-display-storage-browser.ts）用。 */
export const restoreStoredWarningDisplayCase = reducers.restoreWarningDisplayCase;

// 未核对的恢复结果 → 它的恢复输入。只在内存里；病例对象被替换或页面关闭即失效，不进病例、不进快照。
const restoreInputs = new WeakMap<CaseState, { value: unknown; runningPhase?: Phase }>();

/** 恢复本地快照。核对结果未到时返回未核对的病例（照常可看，不放行、不写锁），并记下输入以便之后重做。 */
export function restoreWarningDisplayCase(value: unknown, runningPhase?: Phase): CaseState | undefined {
  const restored = reducers.restoreWarningDisplayCase(value, runningPhase);
  if (restored && !caseSafetyVerified(restored)) restoreInputs.set(restored, { value, runningPhase });
  return restored;
}

/**
 * 恢复的病例取到服务端核对结果后，对同一份输入重做同一次恢复（闸门、恢复规则的锁、中断恢复，顺序与服务端相同）。
 * 已核对的原样返回；取不到核对结果或不是本模块恢复出来的病例，返回 undefined（调用方保持未核对显示，稍后再试）。
 */
export async function verifiedRestoredCase(provisional: CaseState, options: { signal?: AbortSignal; retries?: number } = {}): Promise<CaseState | undefined> {
  if (caseSafetyVerified(provisional)) return provisional;
  const input = restoreInputs.get(provisional);
  if (!input) return undefined;
  const result = await verifiedCaseSafety(() => reducers.restoreWarningDisplayCase(input.value, input.runningPhase), options);
  return result.verified ? result.value : undefined;
}
