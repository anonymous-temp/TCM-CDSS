/**
 * 追问阶段（M02）自身的模型调用预算开关（重做 G7，2026-12-13）。
 *
 * 实测（重做基线臂 base，甲方传参形状，216 份有出题的病例，~/runlogs/cdss-rebuild-work 的 arm.sh 截获）：
 * question 阶段平均每例约 14.6 次模型调用，其中 M02 自己的约 6.4 次（出题主生成 2.1、重复核对 2.8、单问点 1.5），
 * 其余是 M03 写前输入的预取（教材病名、经方方证及其症状对应核对、方名召回改写、证候重排、否定增补；M03 实测零重复调用，
 * 不是浪费）和安全读法（事实抽取、判别项双模型读法；不动）。
 *
 * 服务端兜底题的预核对（重复核对小任务）每例约 1.08 次，但 216 例里只有 8 例最终交付了兜底题——其余预核对的结果从未被读。
 * v2 起兜底题改为「用到才核对」：核对函数、输入、判据全部不变，只是没被选中就不发；急症筛查与优先评估题
 *（urgent/priority）在成功路径上也要用 settled 兜底题，这一份照旧与出题同时预核。
 *
 * 开关：
 *  · CDSS_M02_FALLBACK_REVIEW=eager|lazy —— v1 缺省 eager（与上线版逐字节一致），v2 缺省 lazy。
 *  · CDSS_M02_QUESTION_CONSENSUS=parallel|on_failure|false —— v1 缺省 parallel（两份采样并行，第二十六轮共识，与上线版一致）；
 *    v2 缺省 on_failure：首份采样留下了模型自己的题就交付它，没留下（模型判无需追问，或题目被核对删掉）才发第二份。
 *    「两份里有一份留下模型题就出题」这条共识规则不变——出不出题的结论与并行时同分布；变的是两处：
 *      ① 两份都合格时固定交付首份（并行时交付先核完的那一份，两份都是过了同一套核对的模型题）；
 *      ② 首份不合格的病例（第二十六轮实测约两成）要多等一次非流式生成与它的核对，约 4–5 秒（并行时第二份已在路上）。
 *    换来的是其余约八成病例少一次出题主生成（约 5.5 千输入 token）和它的两次窄核对；先发结果被事实层否掉重出时也只白付一份。
 *    冷测每例 M02 主生成两份约 1.1 万输入 token，是整链预算（3 万）里最大的一块可省项。要回到并行：CDSS_M02_QUESTION_CONSENSUS=parallel。
 */
import { pipelineMode } from "./pipeline-policy";

export type M02FallbackReviewMode = "eager" | "lazy";
export type M02ConsensusMode = "parallel" | "on_failure" | "off";

export function m02FallbackReviewMode(env: Readonly<Record<string, string | undefined>> = process.env): M02FallbackReviewMode {
  const value = env.CDSS_M02_FALLBACK_REVIEW?.trim().toLowerCase();
  if (value === "eager" || value === "lazy") return value;
  return pipelineMode(env) === "v2" ? "lazy" : "eager";
}

export function m02ConsensusMode(env: Readonly<Record<string, string | undefined>> = process.env): M02ConsensusMode {
  const value = env.CDSS_M02_QUESTION_CONSENSUS?.trim().toLowerCase();
  if (value === "false") return "off";
  if (value === "on_failure" || value === "parallel") return value;
  return pipelineMode(env) === "v2" ? "on_failure" : "parallel";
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
