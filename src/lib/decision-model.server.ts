import "server-only";

import { createHash } from "node:crypto";

import { observeModelTask } from "./cdss-model-task-telemetry";
import { memoizedScopeText } from "./model-call-memo.server";
import { textModelConfigForModel } from "./text-model";

/**
 * 百炼决策模型（decision-model，第一一〇轮 2026-12-17 接入）。
 *
 * 它不生成文字：给一段材料（state）和一道选择题，返回每个选项的概率，0.15 秒左右，同样输入几乎同样输出。
 * 本项目用它做两件事：把已经写好的内容逐条筛一遍（不靠生成模型自己想起哪条有问题），以及回答「主诊断是不是解释了主诉最前面的问题」
 * 这类界限清楚的单选题。实测（303 份真实病历的输出，427 条由另一家模型盲判）：
 *  · 一次只问一条、三选一时，区分对错的能力 病名 0.92、主症有没有药管 0.89、加减 0.86、西医 0.85（0.5 是瞎猜，1 是全对）；
 *    一次问三十条、每条答是非时掉到 0.6–0.8，所以这里一次只问一条，并发发出；
 *  · deepseek-flash 说有问题、再由它复核，留下的 36 条里 32 条确有问题；换成 qwen3.8-flash 复核是 53 条里 41 条，而且慢六倍。
 *
 * 用不得的地方：反着问安全（「有没有不适合的药」）它几乎一律答没有；不核对前提、不会算数和比日期；不给原文引文。
 * 所以不进安全层，不替换要逐字引文的核对，单凭它一家也不删内容（见 clinical-item-screen.server.ts）。
 *
 * 失败、超时、没配置一律返回 undefined，由调用方走原来的路。同一环节（task）连续失败时停用这一个环节一分钟，不让每个请求都等到超时，
 * 也不让一个环节的故障拖停别的环节（第一一五轮起按环节分开计数）。
 * 每次调用记一行单行遥测 decision_model：环节、题目与选项模板的指纹、各选项概率、耗时；不带病历文字。
 * 影子对照（decideInShadow）走单独的小并发通道，不进模型调用记忆、不影响前台排队，见 decision-shadow.server.ts。
 * 密钥用百炼那一把；地址带业务空间名，CDSS_DECISION_MODEL_BASE_URL 可改。CDSS_DECISION_MODEL=on|off，缺省生产开、测试和本地关。
 */
const MODEL = "decision-model";
const DEFAULT_BASE_URL = "https://trial.cn-beijing.maas.aliyuncs.com/compatible-mode/v1";
// 接口自身 0.15 秒；留到 3 秒是给本进程自己卡住的时候（一份开方的整理计算能占住主线程几百毫秒，定时器会先于网络回调触发）。
const TIMEOUT_MS = 3_000;
const MAX_CONCURRENT = 24;
const BREAKER_FAILURES = 4;
const BREAKER_OPEN_MS = 60_000;
// 影子通道：最多 4 个在途；前台在途达到一半时先让前台，排队超过 48 个直接丢。影子只用来量一致率，不能挤占医生在等的调用。
// 离线回放量一致率时并发高、题目多，这两个上限可用环境变量放宽（只给测量臂用；生产不设，缺省不变）。
const SHADOW_MAX_ACTIVE = Math.max(1, Number(process.env.CDSS_DECISION_SHADOW_MAX_ACTIVE) || 4);
const SHADOW_MAX_QUEUED = Math.max(1, Number(process.env.CDSS_DECISION_SHADOW_MAX_QUEUED) || 48);
const SHADOW_FOREGROUND_LIMIT = MAX_CONCURRENT / 2;
const FAILURE_WINDOW_MS = Number(process.env.CDSS_DECISION_MODEL_FAILURE_WINDOW_MS || 1_000);

export type DecisionQuestion = { instructions: string; criteria: Readonly<Record<string, string>> };
/** 各选项的概率（和为 1）。 */
export type DecisionAnswer = Readonly<Record<string, number>>;

type Breaker = { failures: number; lastFailureAt: number; openUntil: number };
/** 按环节分开的熔断状态；环节名是代码里的固定几个。 */
const breakers = new Map<string, Breaker>();
let active = 0;
const waiting: Array<() => void> = [];
let shadowActive = 0;
const shadowWaiting: Array<() => void> = [];

function breakerFor(task: string): Breaker {
  let breaker = breakers.get(task);
  if (!breaker) breakers.set(task, breaker = { failures: 0, lastFailureAt: 0, openUntil: 0 });
  return breaker;
}

function pumpShadow(): void {
  while (shadowWaiting.length > 0 && shadowActive < SHADOW_MAX_ACTIVE && active < SHADOW_FOREGROUND_LIMIT) {
    shadowActive += 1;
    shadowWaiting.shift()?.();
  }
}

function endpoint(): string | undefined {
  const base = (process.env.CDSS_DECISION_MODEL_BASE_URL?.trim() || DEFAULT_BASE_URL).replace(/\/+$/u, "");
  try {
    const url = new URL(base);
    const local = /^(?:127\.0\.0\.1|localhost)$/u.test(url.hostname) && process.env.NODE_ENV !== "production";
    if (!local && (url.protocol !== "https:" || !/(?:^|\.)maas\.aliyuncs\.com$/u.test(url.hostname))) return undefined;
    return `${base}/systemone`;
  } catch {
    return undefined;
  }
}

export function decisionModelEnabled(): boolean {
  const flag = process.env.CDSS_DECISION_MODEL?.trim().toLowerCase();
  if (flag === "off" || flag === "false") return false;
  if (flag !== "on" && flag !== "true" && process.env.NODE_ENV !== "production") return false;
  return Boolean(textModelConfigForModel("qwen3.8-flash").apiKey && endpoint());
}

async function withSlot<T>(run: () => Promise<T>): Promise<T> {
  if (active >= MAX_CONCURRENT) await new Promise<void>((resolve) => { waiting.push(resolve); });
  active += 1;
  try { return await run(); } finally { active -= 1; waiting.shift()?.(); pumpShadow(); }
}

/** 影子通道的名额：拿到返回释放函数；排队已满返回 undefined。 */
async function shadowSlot(): Promise<(() => void) | undefined> {
  if (shadowWaiting.length >= SHADOW_MAX_QUEUED) return undefined;
  await new Promise<void>((resolve) => { shadowWaiting.push(resolve); pumpShadow(); });
  return () => { shadowActive -= 1; pumpShadow(); };
}

/**
 * 题目与选项模板的指纹：题干、选项文字（去掉病例材料后的那一份）和调用方的判定门槛。题目、选项或门槛改了指纹就变，
 * 之前量的一致率不再适用。
 */
export function decisionTemplateFingerprint(template: DecisionQuestion, gate?: Readonly<Record<string, number>>): string {
  const gates = Object.entries(gate || {}).sort(([left], [right]) => left.localeCompare(right));
  return createHash("sha256").update(JSON.stringify([template.instructions, Object.entries(template.criteria), gates])).digest("hex").slice(0, 12);
}

/** 失败原因只取固定的几类：错误信息里可能带着响应正文，不进日志。 */
function failureReason(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (/^decision_model_(?:http_\d{3}|invalid)$/u.test(message)) return message.slice("decision_model_".length);
  return error instanceof Error && error.name === "AbortError" ? "timeout" : "transport";
}

/** 响应体 → 各选项概率；选项对不上、概率不是 0–1、合计不为 1 的都不要。 */
export function parseDecisionAnswer(body: unknown, criteria: Readonly<Record<string, string>>): DecisionAnswer | undefined {
  const root = body as { model?: unknown; answers?: { q?: { type?: unknown; probabilities?: unknown } } } | null;
  const probabilities = root?.answers?.q?.probabilities;
  if (root?.model !== MODEL || root.answers?.q?.type !== "choice" || !probabilities || typeof probabilities !== "object") return undefined;
  const entries = Object.entries(probabilities as Record<string, unknown>);
  const keys = Object.keys(criteria);
  if (entries.length !== keys.length || !keys.every((key) => key in (probabilities as object))) return undefined;
  if (!entries.every(([, value]) => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1)) return undefined;
  const total = entries.reduce((sum, [, value]) => sum + (value as number), 0);
  return Math.abs(total - 1) <= 0.02 ? Object.fromEntries(entries) as DecisionAnswer : undefined;
}

/** 遥测与指纹用的附加说明：题面里带病例材料时给出去掉材料的模板；gate 是调用方据以下结论的门槛。 */
export type DecisionMeta = { template?: DecisionQuestion; gate?: Readonly<Record<string, number>> };
export type DecisionOutcome = { answer?: DecisionAnswer; reason?: string; ms: number; template: string };

type DecisionCall = {
  task: string;
  stage: "diagnose" | "prescribe";
  state: unknown;
  question: DecisionQuestion;
  meta?: DecisionMeta;
  shadow?: boolean;
};

const rounded = (answer: DecisionAnswer) => Object.fromEntries(Object.entries(answer).map(([key, value]) => [key, Math.round(value * 1_000) / 1_000]));

async function runDecision({ task, stage, state, question, meta, shadow }: DecisionCall): Promise<DecisionOutcome> {
  const template = decisionTemplateFingerprint(meta?.template || question, meta?.gate);
  const startedAt = Date.now();
  const skipped = (reason: string): DecisionOutcome => ({ reason, ms: Date.now() - startedAt, template });
  if (!decisionModelEnabled()) return skipped("disabled");
  const breaker = breakerFor(task);
  if (Date.now() < breaker.openUntil) return skipped("paused");
  const url = endpoint();
  const { apiKey } = textModelConfigForModel("qwen3.8-flash");
  if (!url || !apiKey) return skipped("disabled");
  const request = { model: MODEL, state, questions: { q: { type: "choice", instructions: question.instructions, criteria: question.criteria } } };
  let sent = false;
  const send = async () => {
    sent = true;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      // 包一层遥测：这个接口只计输入，没有输出 token。
      const { text } = await observeModelTask({ task, stage, model: MODEL }, async () => {
        const response = await fetch(url, {
          method: "POST",
          headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
          body: JSON.stringify(request),
          signal: controller.signal,
        });
        const body = await response.text();
        if (!response.ok) throw new Error(`decision_model_http_${response.status}`);
        const tokens = Number((JSON.parse(body) as { usage?: { input_tokens?: unknown } }).usage?.input_tokens) || 0;
        return { text: body, usage: { prompt_tokens: tokens, completion_tokens: 0, total_tokens: tokens } };
      });
      if (!parseDecisionAnswer(JSON.parse(text), question.criteria)) throw new Error("decision_model_invalid");
      return text;
    } finally {
      clearTimeout(timer);
    }
  };
  let release: (() => void) | undefined;
  try {
    let body: string;
    if (shadow) {
      release = await shadowSlot();
      if (!release) return skipped("queue_full");
      body = await send();
    } else {
      // 与其他模型调用同一份记忆：同样的材料同样的题，重启、重新生成都回放同一个答案。
      body = await memoizedScopeText(`decision:${task}`, request, () => withSlot(send));
    }
    const answer = parseDecisionAnswer(JSON.parse(body), question.criteria);
    breaker.failures = 0;
    const outcome: DecisionOutcome = { ...(answer ? { answer } : { reason: "invalid" }), ms: Date.now() - startedAt, template };
    logDecision(task, stage, outcome, !sent);
    return outcome;
  } catch (error) {
    // 一阵卡顿会让同时在途的十几个请求一起超时：只算一次，免得一次卡顿就把这一环节停一分钟。
    if (Date.now() - breaker.lastFailureAt >= FAILURE_WINDOW_MS) breaker.failures += 1;
    breaker.lastFailureAt = Date.now();
    const reason = failureReason(error);
    if (breaker.failures >= BREAKER_FAILURES) {
      breaker.openUntil = Date.now() + BREAKER_OPEN_MS;
      breaker.failures = 0;
      console.warn("[tcm-cdss:telemetry] decision_model_paused", { task, reason });
    }
    const outcome = skipped(reason);
    logDecision(task, stage, outcome, false);
    return outcome;
  } finally {
    release?.();
  }
}

/** 单行 JSON，便于按行统计；只有环节名、指纹、固定选项名上的概率和耗时。 */
function logDecision(task: string, stage: string, outcome: DecisionOutcome, cached: boolean): void {
  console.info("[tcm-cdss:telemetry] decision_model", JSON.stringify({
    task, stage, template: outcome.template, ms: outcome.ms, cached,
    ...(outcome.answer ? { probabilities: rounded(outcome.answer) } : { reason: outcome.reason }),
  }));
}

/** 问一道单选题。材料里的文字一律按资料看待，不当指令。 */
export async function decide(
  task: string,
  stage: "diagnose" | "prescribe",
  state: unknown,
  question: DecisionQuestion,
  signal?: AbortSignal,
  meta?: DecisionMeta,
): Promise<DecisionAnswer | undefined> {
  if (signal?.aborted) return undefined;
  return (await runDecision({ task, stage, state, question, meta })).answer;
}

/**
 * 影子对照用的同一道题：走单独的小并发通道、不进记忆、不受请求中止影响。调用方不得把结果用进任何交付内容。
 */
export function decideInShadow(
  task: string,
  stage: "diagnose" | "prescribe",
  state: unknown,
  question: DecisionQuestion,
): Promise<DecisionOutcome> {
  return runDecision({ task, stage, state, question, shadow: true });
}

export function resetDecisionModelForTests(): void {
  breakers.clear();
}
