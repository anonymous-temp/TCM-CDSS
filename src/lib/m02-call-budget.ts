/**
 * 追问阶段（M02）自身的模型调用开关（重做 G7，2026-12-13）。
 *
 *  · CDSS_M02_FALLBACK_REVIEW=eager|lazy —— 缺省 eager（兜底题与出题同时预核）；lazy 只预核成功路径上也会读到的那一份。
 *  · CDSS_M02_QUESTION_CONSENSUS=parallel|on_failure|false —— 缺省 parallel（两份采样并行，第二十六轮共识）；
 *    on_failure 只在首份没留下模型自己的题时发第二份。
 *  · CDSS_M02_NARROW_CHECKS=separate|merged —— 缺省 separate（模型写的题各发一次重复核对与单问点核对）；
 *    merged 把单问点作为重复核对那次调用里的又一件事作答。
 */

export type M02FallbackReviewMode = "eager" | "lazy";
export type M02ConsensusMode = "parallel" | "on_failure" | "off";
export type M02NarrowCheckMode = "separate" | "merged";

export function m02FallbackReviewMode(env: Readonly<Record<string, string | undefined>> = process.env): M02FallbackReviewMode {
  const value = env.CDSS_M02_FALLBACK_REVIEW?.trim().toLowerCase();
  if (value === "eager" || value === "lazy") return value;
  return "eager";
}

export function m02ConsensusMode(env: Readonly<Record<string, string | undefined>> = process.env): M02ConsensusMode {
  const value = env.CDSS_M02_QUESTION_CONSENSUS?.trim().toLowerCase();
  if (value === "false") return "off";
  if (value === "on_failure" || value === "parallel") return value;
  return "parallel";
}

/** 模型题的重复核对与单问点核对各发一次（separate），还是同一次调用里作答（merged）。认不得的值按缺省走。 */
export function m02NarrowCheckMode(env: Readonly<Record<string, string | undefined>> = process.env): M02NarrowCheckMode {
  const value = env.CDSS_M02_NARROW_CHECKS?.trim().toLowerCase();
  if (value === "separate" || value === "merged") return value;
  return "separate";
}

/**
 * 出题同时就要开始核对的兜底题。eager：全部；lazy：只有成功路径上也会读到的那一份
 *（急症筛查/优先评估时的 settled 兜底题，用作 priorityFallback）。其余在被选中时才核对。
 */
export function m02EagerFallbackPlans(input: {
  mode: M02FallbackReviewMode;
  serverPlans: readonly string[];
  settledFallback: string;
  urgentOrPriority: boolean;
}): string[] {
  if (input.mode === "eager") return [...input.serverPlans];
  return input.urgentOrPriority && input.serverPlans.includes(input.settledFallback) ? [input.settledFallback] : [];
}
