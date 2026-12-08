import "server-only";

import { memoizedSmallTask, smallTaskMemoKey } from "./small-task-memo.server";
import { sanitizeAndParseModelJson } from "./model-json-sanitize";
import { createTextModelClient, getControlledTerminologyModelConfig, textModelConfigForModel, textModelRequestTuning, textModelFamily } from "./text-model";
import { modelUsageSnapshot } from "./openai-compatible-response";
import { observeModelTask } from "./cdss-model-task-telemetry";

const CROSS_CHECK_MODEL = () => process.env.PRIMARY_STRUCTURED_FALLBACK_MODEL?.trim() || "qwen3.8-flash";

type Messages = Array<{ role: "system" | "user"; content: string }>;
type RequestOwnedTask = {
  model: string;
  onNetworkAttempt: () => void;
  onUsage: (usage: ReturnType<typeof modelUsageSnapshot>) => void;
};

/**
 * DeepSeek 用 response_format=json_object 时，提示词里必须出现「json」一词，否则整条请求 400（第六十五轮查出：外治卡核对的提示词只写了
 * 返回格式没写 json，自第六十二轮上线起在生产上每次都 400，失败放行，核对从未生效）。缺这个词的在系统消息末尾补一句；已有的原样不动
 *（请求内容不变，模型调用记忆照旧命中）。
 */
export function withJsonWord(messages: Messages): Messages {
  if (messages.some((message) => /json/iu.test(typeof message.content === "string" ? message.content : JSON.stringify(message.content ?? "")))) return messages;
  const at = messages.findIndex((message) => message.role === "system");
  if (at < 0) return [{ role: "system", content: "只输出 JSON。" }, ...messages] as Messages;
  return messages.map((message, index) => index === at ? { ...message, content: `${String(message.content ?? "")}\n只输出 JSON。` } : message) as Messages;
}

async function runOne<T>(
  namespace: string,
  stage: "diagnose" | "prescribe",
  config: ReturnType<typeof getControlledTerminologyModelConfig>,
  messages: Messages,
  maxTokens: number,
  timeoutMs: number,
  parse: (content: unknown) => T | undefined,
  signal?: AbortSignal,
  temperature = 0,
  owned?: RequestOwnedTask,
): Promise<T | undefined> {
  if (signal?.aborted || !config.configured) return undefined;
  const compute = async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const abort = () => controller.abort();
    signal?.addEventListener("abort", abort, { once: true });
    try {
      const response = await observeModelTask({ task: namespace, stage, model: config.model }, () => createTextModelClient(config, owned && { retryOwner: "application", onNetworkAttempt: owned.onNetworkAttempt }).chat.completions.create({
        model: config.model,
        temperature,
        max_tokens: maxTokens,
        stream: false,
        response_format: { type: "json_object" },
        ...textModelRequestTuning(config.model, { reasoningEffort: "low", thinkingEnabled: false }),
        messages: withJsonWord(messages),
      }, { signal: controller.signal }));
      owned?.onUsage(modelUsageSnapshot(response));
      const choice = response.choices[0];
      const value = owned && choice?.finish_reason !== "stop" ? undefined : parse(choice?.message?.content);
      return { value, cacheable: value !== undefined };
    } catch {
      return { value: undefined, cacheable: false };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    }
  };
  // Request-owned deadlines/cancellation stay local; the SDK transport still uses model-call memo.
  return owned ? (await compute()).value : memoizedSmallTask<T | undefined>(namespace, smallTaskMemoKey([config.model, temperature, messages]), compute, undefined, signal);
}

/**
 * 同一个窄问题问两个不同厂商的模型（deepseek-flash 与 qwen3.8-flash），两个都答出来才返回。
 * 自己核对自己容易认同自己，跨模型核对更可靠；调用方只采信两边都指向同一处的结论，任一边失败就按没有结论处理（原样交付）。
 */
export async function crossModelJsonTask<T>(
  namespace: string,
  stage: "diagnose" | "prescribe",
  messages: Messages,
  options: { maxTokens: number; timeoutMs: number },
  parse: (content: unknown) => T | undefined,
  signal?: AbortSignal,
): Promise<[T, T] | undefined> {
  const [first, second] = await Promise.all([
    runOne(namespace, stage, getControlledTerminologyModelConfig(), messages, options.maxTokens, options.timeoutMs, parse, signal),
    runOne(namespace, stage, textModelConfigForModel(CROSS_CHECK_MODEL()), messages, options.maxTokens, options.timeoutMs, parse, signal),
  ]);
  return first !== undefined && second !== undefined ? [first, second] : undefined;
}

/**
 * 先提名、后复核：deepseek-flash 自由提名，qwen3.8-flash 只对这一条具体说法答对错。
 * 两个模型各自自由作答再取一致，等于把两次抽样相乘，真问题也常被其中一次漏掉（2026-10-31 实测：风寒袭肺证痰多，一个答「化痰」、一个答没有；
 * 暑湿例「湿重于热」同样只有一边说）；把提名指给第二个模型再问，是「指出位置后再核对」，比让它自己再找一遍稳。提名为空时不发第二个请求。
 */
export async function proposeThenVerify<P>(
  namespace: string,
  stage: "diagnose" | "prescribe",
  propose: { messages: Messages; maxTokens: number; parse: (content: unknown) => P | undefined },
  verify: (proposal: NonNullable<P>) => { messages: Messages; maxTokens: number; parse: (content: unknown) => boolean | undefined } | undefined,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<NonNullable<P> | undefined> {
  const proposal = await runOne(namespace, stage, getControlledTerminologyModelConfig(), propose.messages, propose.maxTokens, timeoutMs, propose.parse, signal);
  if (proposal === undefined || proposal === null) return undefined;
  const request = verify(proposal as NonNullable<P>);
  if (!request) return undefined;
  const verdict = await runOne(`${namespace}_verify`, stage, textModelConfigForModel(CROSS_CHECK_MODEL()), request.messages, request.maxTokens, timeoutMs, request.parse, signal);
  return verdict === true ? proposal as NonNullable<P> : undefined;
}

/** 提名是一张排了序的清单时：合格的几项同时问复核，取排在最前、复核说对的一项。 */
export async function proposeThenVerifyFirst<P>(
  namespace: string,
  stage: "diagnose" | "prescribe",
  propose: { messages: Messages; maxTokens: number; parse: (content: unknown) => P[] | undefined },
  verify: (proposal: P) => { messages: Messages; maxTokens: number; parse: (content: unknown) => boolean | undefined } | undefined,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<P | undefined> {
  const proposals = await runOne(namespace, stage, getControlledTerminologyModelConfig(), propose.messages, propose.maxTokens, timeoutMs, propose.parse, signal);
  if (!proposals || proposals.length === 0) return undefined;
  const verdicts = await Promise.all(proposals.map((proposal) => {
    const request = verify(proposal);
    return request
      ? runOne(`${namespace}_verify`, stage, textModelConfigForModel(CROSS_CHECK_MODEL()), request.messages, request.maxTokens, timeoutMs, request.parse, signal)
      : Promise.resolve(undefined);
  }));
  const at = verdicts.findIndex((verdict) => verdict === true);
  return at >= 0 ? proposals[at] : undefined;
}

/**
 * 提名抽两次取并集，每条提名由另一厂商的模型复核，复核说对的留下（按提名顺序，至多 limit 项）。
 * 单次提名波动大：同一份咳嗽痰多病历，同一个模型一次答「化痰没人管」、一次把痰也算在「宣肺止咳」头上。漏提名没有第二次机会，错提名有复核挡着，所以提名取并集。
 * 两次都用 deepseek-flash（约 1 秒，第二次带一点温度）：试过让 qwen3.8-flash 也提名，p50 2.7 秒，M03、M04 各慢约 2 秒，还多提名没道理的（纳差算「若纳呆」相反）。
 */
export async function proposeTwiceThenVerifyAll<P>(
  namespace: string,
  stage: "diagnose" | "prescribe",
  propose: { messages: Messages; maxTokens: number; parse: (content: unknown) => P[] | undefined },
  sameProposal: (proposal: P) => string,
  verify: (proposal: P) => { messages: Messages; maxTokens: number; parse: (content: unknown) => boolean | undefined } | undefined,
  limit: number,
  timeoutMs: number,
  signal?: AbortSignal,
  options: { recheckAgreed?: boolean; needsBothSamples?: (proposal: P) => boolean; filterProposals?: (proposals: P[]) => Promise<readonly P[]> } = {},
): Promise<P[]> {
  const primary = getControlledTerminologyModelConfig();
  const [first, second] = await Promise.all([
    runOne(namespace, stage, primary, propose.messages, propose.maxTokens, timeoutMs, propose.parse, signal),
    runOne(`${namespace}_second`, stage, primary, propose.messages, propose.maxTokens, timeoutMs, propose.parse, signal, 0.4),
  ]);
  const seen = new Set<string>();
  const inSecond = new Set((second || []).map(sameProposal));
  const inFirst = new Set((first || []).map(sameProposal));
  const proposals = [...(first || []), ...(second || [])].filter((proposal) => {
    const key = sameProposal(proposal);
    if (seen.has(key)) return false;
    seen.add(key);
    return !options.needsBothSamples?.(proposal) || (inFirst.has(key) && inSecond.has(key));
  });
  if (proposals.length === 0) return [];
  const [verdicts, filtered] = await Promise.all([Promise.all(proposals.map(async (proposal) => {
    const request = verify(proposal);
    if (!request) return undefined;
    const verdict = await runOne(`${namespace}_verify`, stage, textModelConfigForModel(CROSS_CHECK_MODEL()), request.messages, request.maxTokens, timeoutMs, request.parse, signal);
    // 两次提名都有这一项，复核却说不对时，换另一家再问一次（复核单次也有波动：「痰多色白质稀」两次都提「化痰」，复核一次答对一次答错）。
    const key = sameProposal(proposal);
    if (verdict !== true && options.recheckAgreed && inFirst.has(key) && inSecond.has(key)) {
      return runOne(`${namespace}_recheck`, stage, primary, request.messages, request.maxTokens, timeoutMs, request.parse, signal);
    }
    return verdict;
  })), options.filterProposals?.(proposals)]);
  return proposals.filter((proposal, index) => verdicts[index] === true && (!filtered || filtered.includes(proposal))).slice(0, limit);
}

/** 一批已有的说法直接问复核（不再提名）：返回与 proposals 同序的答案。 */
export function verifyProposals<P>(
  namespace: string,
  stage: "diagnose" | "prescribe",
  proposals: readonly P[],
  verify: (proposal: P) => { messages: Messages; maxTokens: number; parse: (content: unknown) => boolean | undefined },
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<Array<boolean | undefined>> {
  return Promise.all(proposals.map(async (proposal) => {
    const request = verify(proposal);
    const verdict = await runOne(`${namespace}_verify`, stage, textModelConfigForModel(CROSS_CHECK_MODEL()), request.messages, request.maxTokens, timeoutMs, request.parse, signal);
    return verdict === true ? true : runOne(`${namespace}_recheck`, stage, getControlledTerminologyModelConfig(), request.messages, request.maxTokens, timeoutMs, request.parse, signal);
  }));
}

/**
 * 只问 deepseek-flash 一次的结构化写作小任务（西医诊断依据，2026-11-09 第三十九轮）：内容由服务端逐项核对（引文、覆盖、病名），
 * 不需要第二家答对错。失败、超时或解析不了返回 undefined。
 */
export function primaryModelJsonTask<T>(
  namespace: string,
  stage: "diagnose" | "prescribe",
  messages: Messages,
  options: { maxTokens: number; timeoutMs: number; requestOwned?: RequestOwnedTask },
  parse: (content: unknown) => T | undefined,
  signal?: AbortSignal,
): Promise<T | undefined> {
  const owned = options.requestOwned;
  const config = owned ? textModelConfigForModel(owned.model) : getControlledTerminologyModelConfig();
  return runOne(namespace, stage, config, messages, options.maxTokens, options.timeoutMs, parse, signal, 0, owned);
}

/** 一条已有的说法只问另一家（qwen3.8-flash）一次答对错（西医诊断确立程度，第四十二轮）。失败、超时返回 undefined。 */
export function crossVendorConfirm(
  namespace: string,
  stage: "diagnose" | "prescribe",
  messages: Messages,
  options: { maxTokens: number; timeoutMs: number },
  signal?: AbortSignal,
): Promise<boolean | undefined> {
  return runOne(`${namespace}_verify`, stage, textModelConfigForModel(CROSS_CHECK_MODEL()), messages, options.maxTokens, options.timeoutMs, parseConfirmed, signal);
}

/** 只问另一家（qwen3.8-flash）一次、自定解析（要它说出理由时用；第五十二轮加减复核）。失败、超时返回 undefined。 */
export function crossVendorJsonTask<T>(
  namespace: string,
  stage: "diagnose" | "prescribe",
  messages: Messages,
  options: { maxTokens: number; timeoutMs: number },
  parse: (content: unknown) => T | undefined,
  signal?: AbortSignal,
): Promise<T | undefined> {
  return runOne(namespace, stage, textModelConfigForModel(CROSS_CHECK_MODEL()), messages, options.maxTokens, options.timeoutMs, parse, signal);
}

/** 复核答案里的 yes/no：{"confirmed":true|false}。 */
export function parseConfirmed(content: unknown): boolean | undefined {
  if (typeof content !== "string" || !content.trim()) return undefined;
  const sanitized = sanitizeAndParseModelJson(content, { allowTrimExtraClosers: true });
  if (!sanitized.ok) return undefined;
  const value = (sanitized.value as { confirmed?: unknown })?.confirmed;
  return typeof value === "boolean" ? value : undefined;
}

export type IndependentModelIdentity = { family: string; model: string; endpointHost: string };
/** Model family and resolved endpoint must both agree. Two deployments of one vendor are not independent. */
export function independentModelPair(identities: readonly IndependentModelIdentity[]): boolean {
  const allowed: Record<string, string> = { deepseek: "api.deepseek.com", qwen: "dashscope.aliyuncs.com" };
  return identities.length === 2 && identities[0].family !== identities[1].family && identities.every((item) =>
    textModelFamily(item.model) === item.family && allowed[item.family] === item.endpointHost);
}
/** Final delivery checks need a proven vendor pair; legacy helpers keep their previous policy. */
export async function independentModelJsonTask<T>(
  namespace: string, stage: "diagnose" | "prescribe", messages: Messages,
  options: { maxTokens: number; timeoutMs: number }, parse: (content: unknown) => T | undefined, signal?: AbortSignal,
): Promise<{ identities: IndependentModelIdentity[]; results: [T, T] } | undefined> {
  const configs = [getControlledTerminologyModelConfig(), textModelConfigForModel(CROSS_CHECK_MODEL())];
  const identities = configs.map((config) => {
    let endpointHost = "";
    try { endpointHost = new URL(config.baseUrl).hostname; } catch { /* invalid config is unavailable */ }
    return { family: textModelFamily(config.model), model: config.model, endpointHost };
  });
  if (!independentModelPair(identities) || configs.some((config) => !config.configured)) return undefined;
  const results = await Promise.all(configs.map((config, index) => runOne(`${namespace}_${index}`, stage, config, messages,
    options.maxTokens, options.timeoutMs, parse, signal)));
  return results[0] !== undefined && results[1] !== undefined ? { identities, results: [results[0], results[1]] } : undefined;
}
