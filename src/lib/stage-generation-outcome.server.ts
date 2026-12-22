import { currentModelCallMemoScope, forgetModelCallsInScope } from "./model-call-memo.server";
import { AsyncLocalStorage } from "node:async_hooks";
export type StageGenerationOutcome = { reusable: boolean; skipStore?: boolean; pending?: Promise<unknown>[] };
const outcomes = new AsyncLocalStorage<StageGenerationOutcome>();
export function withStageGenerationOutcome<T>(outcome: StageGenerationOutcome, work: () => T): T {
  return outcomes.run(outcome, work);
}
/**
 * 结果能不能复用还等着一件响应返回之后才知道的事（M02 先用事实层早到的红旗段出题，整份抽取还没回来）。
 * 结果照常即时交付，这件事落定后才决定留存；它的判断由 markStageGenerationNonReusable 或 skipStageResultStore 表达。
 */
export function deferStageReuseDecision(work: Promise<unknown>): void {
  const outcome = outcomes.getStore();
  if (outcome) (outcome.pending ||= []).push(work);
}
/**
 * 这次结果本身没有降级，只是不该留下来反复回放（安全筛查没做完）。与 markStageGenerationNonReusable 的差别：模型调用记忆照留——
 * 主生成没有问题，提示词没变时再来一次还是同样的答案，不因为一次抽取超时就把同一份病历的方药重抽一遍。
 */
export function skipStageResultStore(): void {
  const outcome = outcomes.getStore();
  if (outcome) outcome.skipStore = true;
}
/** Internal only; no extra fields in NDJSON, the clinical payload or HMAC schema. */
export function markStageGenerationNonReusable(): void {
  const outcome = outcomes.getStore();
  if (outcome) outcome.reusable = false;
  // Dev/tests may disable stage coalescing while model-call memo remains enabled.
  void forgetModelCallsInScope(currentModelCallMemoScope());
}
