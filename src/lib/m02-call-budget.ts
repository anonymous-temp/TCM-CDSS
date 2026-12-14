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
 *  · CDSS_M02_NARROW_CHECKS=separate|merged —— v1 缺省 separate（与上线版逐字节一致：模型写的题各发一次重复核对与单问点核对）；
 *    v2 缺省 merged：单问点作为重复核对那次调用里的又一件事作答，每道模型题少发一次调用（上面实测的「单问点 1.5 次/例」）。
 *    不变的：两项的判据正文、服务端对模型输出的逐字核对、删题后的收口、超时与输出非法时照常出题；服务端自有题（兜底题、
 *    急症处置题）本来就不做单问点核对，两种模式下发出的请求逐字节相同。
 *    变的：① 单问点的结论字段在合并调用里叫 stemVerdict；② 这次调用里模型看得到选项与病历（单独调用只给题干，
 *    因为给了选项同一题干的结论会变——见 m02-question-redundancy.server.ts 的 SINGLE_POINT_SYSTEM 说明）；提示词写明这一项只看题干、
 *    排在全部输出字段之后；③ 两项同乘一次调用，这次调用超时或输出非法时两项一起按「没问题」放行（分开发时各自独立）；
 *    ④ 输入 token 基本不省（判据正文原样并入），省的是调用次数。
 *    未核验：合并后单问点、重复核对各自的结论与分开发时是否一致，只能用真实模型离线对照（同一批题两种模式各判一遍，
 *    另看同一题干换选项时结论稳不稳）；本机不调模型，没有量。量出来不一致就设回 CDSS_M02_NARROW_CHECKS=separate，不需要改代码。
 */
import { pipelineMode } from "./pipeline-policy";

export type M02FallbackReviewMode = "eager" | "lazy";
export type M02ConsensusMode = "parallel" | "on_failure" | "off";
export type M02NarrowCheckMode = "separate" | "merged";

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

/** 模型题的重复核对与单问点核对各发一次（separate），还是同一次调用里作答（merged）。认不得的值按所在管线的缺省走。 */
export function m02NarrowCheckMode(env: Readonly<Record<string, string | undefined>> = process.env): M02NarrowCheckMode {
  const value = env.CDSS_M02_NARROW_CHECKS?.trim().toLowerCase();
  if (value === "separate" || value === "merged") return value;
  return pipelineMode(env) === "v2" ? "merged" : "separate";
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

export type M02RemovalReview = (removedIds: readonly string[]) =>
  { reviewed: string; modelOwned: boolean; providerInvalid: boolean } | undefined;

/**
 * 窄核对只向路由返回删题编号的集合。最多两题，逐一试算每个子集，编号始终取拆分后的原计划。
 * 一题能省核对，当且仅当无论另一题删留与否，切换本题都不改变整份信封和后续分支。
 * 仅看空集与全集会漏掉「单删时不同」，仅看最终题干会漏掉编号、顺序或删题理由变化。
 */
export function m02IneffectiveCheckIds(
  questions: readonly { id: string; decisionBranch: string }[],
  evaluate: M02RemovalReview,
  env: Readonly<Record<string, string | undefined>> = process.env,
): string[] {
  if (pipelineMode(env) !== "v2" || m02ConsensusMode(env) === "parallel" ||
      questions.length < 1 || questions.length > 2 ||
      questions.some((q) => !q.id.trim() || (q.decisionBranch !== "syndrome" && q.decisionBranch !== "differential"))) return [];
  const ids = questions.map((q) => q.id);
  if (new Set(ids).size !== ids.length) return [];
  try {
    const outcomes: NonNullable<ReturnType<M02RemovalReview>>[] = [];
    for (let mask = 0; mask < 1 << ids.length; mask++) {
      const result = evaluate(ids.filter((_, i) => mask & (1 << i)));
      if (!result?.reviewed || result.providerInvalid !== false || typeof result.modelOwned !== "boolean") return [];
      outcomes.push(result);
    }
    return ids.filter((_, i) => outcomes.every((result, mask) => {
      const other = outcomes[mask ^ (1 << i)];
      return result.reviewed === other.reviewed && result.modelOwned === other.modelOwned &&
        result.providerInvalid === other.providerInvalid;
    }));
  } catch {
    // 某个假设输入无法复核时，按原路径核对全部题。
    return [];
  }
}
