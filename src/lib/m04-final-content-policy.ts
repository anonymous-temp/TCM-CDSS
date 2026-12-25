/** Shared presentation policy. Closed-set selection stays opt-in until paired model/budget validation.
 * Final-table analysis is opt-in too (2026-11-15, round 47 acceptance): its model call aborted at the
 * 0.9 s budget in 269/269 live prescriptions, so every 方义 was the per-herb fallback list
 * (「X为君药，<药典功效>。」「原方写作陈皮，本方用陈皮」, 「本方为自拟方」 under a named formula);
 * independent reviewers failed 出处方义 in 40–62% of outputs against 5–9% for the model-written path.
 * Off = the first pass writes 方义 and the delivered surface checks it against the final table. */
export type FinalContentMode = "off" | "shadow" | "on";
/** Skip the initial card compilation too when review is disabled. */
export function scheduledTreatmentCardReview<T>(review: () => Promise<T>) {
  return process.env.CDSS_TREATMENT_CARD_REVIEW === "false" ? undefined : review();
}
/** Only completed prescriptions depend on these choices. Preserve the default
 * key, per-call memo keys and the regeneration anchor across scheduler changes. */
export function prescriptionReviewCacheSuffix() {
  return (process.env.CDSS_M04_FUNCTION_CHOICE === "false" ? ":no-function-choice" : "")
    + (process.env.CDSS_TREATMENT_CARD_REVIEW === "false" ? ":no-card-review" : "");
}
export function m04FinalContentPolicy(env: Readonly<Record<string, string | undefined>> = process.env) {
  const mode = (value: string | undefined, fallback: FinalContentMode): FinalContentMode => value === undefined ? fallback : value === "on" || value === "true" ? "on" : value === "shadow" ? "shadow" : "off";
  const enabled = env.CDSS_M04_FINAL_CONTENT !== "false" && env.CDSS_M04_FINAL_CONTENT !== "off";
  const analysis = mode(env.CDSS_M04_FINAL_ANALYSIS, "off"), functions = mode(env.CDSS_M04_HERB_FUNCTION_SOURCE_ONLY, "on"), modifications = mode(env.CDSS_M04_MODIFICATION_CLOSED_SET, "off");
  const error = analysis === "on" && functions !== "on" ? "analysis_requires_source_functions"
    : modifications !== "off" && env.CDSS_STANDBY_MODIFICATIONS === "true" ? "closed_set_incompatible_with_standby" : undefined;
  const budget = (name: string, fallback: number) => {
    const n = Number(env[name]); return Number.isFinite(n) && n > 0 ? Math.min(10_000, Math.round(n)) : fallback;
  };
  return { enabled: enabled && !error, error, analysis, functions, modifications,
    applicationPrefetch: env.CDSS_M04_APPLICATION_RETRIEVAL_PREFETCH !== "false",
    m05Prefetch: env.CDSS_M04_FINAL_CANDIDATE_M05_PREFETCH !== "false",
    analysisBudgetMs: budget("M04_FINAL_ANALYSIS_TIMEOUT_MS", 3500),
    modificationBudgetMs: budget("M04_CLOSED_MODIFICATION_BUDGET_MS", 2500),
    // E must include this in whole-stage reuse/coalescing keys; these modules do not cache.
    version: `m04-final-v2:${enabled}:${analysis}:${functions}:${modifications}:${error || "ok"}` };
}

/**
 * 随证加减是否在处方定稿后由模型专写、另一厂商复核（第五十二轮，m04-modification-authoring.server.ts）。
 * 放在这个无服务端依赖的模块里，交付投影（delivered-surface）也读同一个开关：开着时主症补强行不按「主诉本身」去掉、不再按教材补行。
 * CDSS_M04_MODIFICATION_AUTHORING=on|off；缺省生产开、其余关（测试与本机开发用桩反复跑同一输入，不该多出模型调用）。
 */
export function modificationAuthoringEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  const value = env.CDSS_M04_MODIFICATION_AUTHORING;
  if (value === "on" || value === "true") return true;
  if (value === "off" || value === "false") return false;
  return env.NODE_ENV === "production";
}

/**
 * 开方首轮之后的串行小任务提前并行（第一〇八轮，提速；交付内容逐字不变）。
 * 首轮之后原来是：候选变换（加减专写、方义核对、使用注意核对等，约 3.4 秒）→ 定稿通读（约 4.5 秒）→ 终表逐味功效（约 3.2 秒）三段串行。
 * 通读与功效的请求只由交付前的处方决定；变换期间按「变换不改通读与功效读的字段」预测出处方，把两份请求先发出去，
 * 通读开始时再按真实的通读前处方预发一次功效请求。真正调用时消息逐字相同才由小任务缓存并入，不同照常现发（预测那一份白算）。
 * 只移动发请求的时间，不改任何判据、提示词与请求内容。只在 v1、定稿通读开着、小任务缓存开着时生效。
 * CDSS_M04_FINAL_PARALLEL=false 回到原串行（旧开关 CDSS_PREFETCH_FINAL_FUNCTIONS=true 仍可单独打开通读期间的功效预发）。
 */
export function m04FinalParallelEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env.CDSS_M04_FINAL_PARALLEL !== "false";
}

/**
 * 开方尾段在首轮还在写调护时就接着预发（第一一五轮，提速；交付内容逐字不变）。
 * 首轮写完药味与加减后，加减专写、方义核对、使用注意已经提前发（CDSS_M04_ROW_WARMUP）；这里把它们之后的几步也接上：
 * 通读、逐味功效按预测处方先发，前面几件答完后按答完的内容再对一次，通读改了方义就按改后的方义发功效，最终补写随之预发。
 * 每一份都与真正执行时逐字相同才并入，不同照常现发。CDSS_M04_TAIL_WARMUP=false 关闭（回到首轮写完后才预发）。
 */
export function m04TailWarmupEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env.CDSS_M04_TAIL_WARMUP !== "false" && m04FinalParallelEnabled(env);
}

/**
 * 最终补写再提前（第一一六轮 SPD，交付内容逐字不变；生产缺省开，CDSS_M04_TOPUP_EARLY=false 关闭）。
 * 加减专写一答完，留哪几行、新写哪几行就定了，剩下只是另一家逐行复核。原来要等复核、收口与约一秒纯计算、逐条筛依次做完才发补写；
 * 这里按「复核都通过、逐条筛一条不去」先发补写，逐条筛与它并行。真正补写时请求逐字相同才并入，不同照常现发。
 */
export function m04TopUpEarlyEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return onInProductionUnlessSet(env.CDSS_M04_TOPUP_EARLY, env);
}

/**
 * 加减专写已把本例的表现逐项处理完时，定稿处不再补写（第一一七轮；CDSS_M04_TOPUP_SKIP_SETTLED=true 打开，缺省关）。
 * 专写已逐项列过病历表现、每个该加药的都有了一行，条件仍不足两个，是病历只支持这么多（业主 11-18：有几条给几条，没有也可以）；
 * 此后再提名两次加逐条筛，是同一问题问第二遍。会少写行，属内容变化：没有配对评审之前不改缺省，先看遥测 m04_topup_decision。
 */
export function m04TopUpSkipSettledEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env.CDSS_M04_TOPUP_SKIP_SETTLED === "true" || env.CDSS_M04_TOPUP_SKIP_SETTLED === "on";
}

/** 写了 true/on、false/off 的照写的；没写时生产开、测试与本地关（与加减专写等同口径：本地与测试的请求次数不变）。 */
export function onInProductionUnlessSet(value: string | undefined, env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  if (value === "true" || value === "on") return true;
  if (value === "false" || value === "off") return false;
  return env.NODE_ENV === "production";
}

/**
 * 开方收口的纯计算提前做、同一份正文只做一遍（第一一六轮 SPD，交付内容逐字不变；生产缺省开，CDSS_M04_TAIL_REUSE=false 关闭）。
 * 等专写复核答复的那段时间主线程空着：按预测的收口内容沿正式的同一组函数先算一遍，正式执行时正文相同就直接取。
 */
export function m04TailReuseEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return onInProductionUnlessSet(env.CDSS_M04_TAIL_REUSE, env);
}
