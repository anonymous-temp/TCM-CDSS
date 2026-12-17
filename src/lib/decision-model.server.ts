import "server-only";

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
 * 失败、超时、没配置一律返回 undefined，由调用方走原来的路。连续失败时停用一分钟，不让每个请求都等到超时。
 * 密钥用百炼那一把；地址带业务空间名，CDSS_DECISION_MODEL_BASE_URL 可改。CDSS_DECISION_MODEL=on|off，缺省生产开、测试和本地关。
 */
const MODEL = "decision-model";
const DEFAULT_BASE_URL = "https://trial.cn-beijing.maas.aliyuncs.com/compatible-mode/v1";
// 接口自身 0.15 秒；留到 3 秒是给本进程自己卡住的时候（一份开方的整理计算能占住主线程几百毫秒，定时器会先于网络回调触发）。
const TIMEOUT_MS = 3_000;
const MAX_CONCURRENT = 24;
const BREAKER_FAILURES = 4;
const BREAKER_OPEN_MS = 60_000;
const FAILURE_WINDOW_MS = Number(process.env.CDSS_DECISION_MODEL_FAILURE_WINDOW_MS || 1_000);

export type DecisionQuestion = { instructions: string; criteria: Readonly<Record<string, string>> };
/** 各选项的概率（和为 1）。 */
export type DecisionAnswer = Readonly<Record<string, number>>;

let failures = 0;
let lastFailureAt = 0;
let openUntil = 0;
let active = 0;
const waiting: Array<() => void> = [];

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
  try { return await run(); } finally { active -= 1; waiting.shift()?.(); }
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

/** 问一道单选题。材料里的文字一律按资料看待，不当指令。 */
export async function decide(
  task: string,
  stage: "diagnose" | "prescribe",
  state: unknown,
  question: DecisionQuestion,
  signal?: AbortSignal,
): Promise<DecisionAnswer | undefined> {
  if (signal?.aborted || !decisionModelEnabled() || Date.now() < openUntil) return undefined;
  const url = endpoint();
  const { apiKey } = textModelConfigForModel("qwen3.8-flash");
  if (!url || !apiKey) return undefined;
  const request = { model: MODEL, state, questions: { q: { type: "choice", instructions: question.instructions, criteria: question.criteria } } };
  const compute = () => withSlot(async () => {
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
  });
  try {
    // 与其他模型调用同一份记忆：同样的材料同样的题，重启、重新生成都回放同一个答案。
    const answer = parseDecisionAnswer(JSON.parse(await memoizedScopeText(`decision:${task}`, request, compute)), question.criteria);
    failures = 0;
    return answer;
  } catch (error) {
    // 一阵卡顿会让同时在途的十几个请求一起超时：只算一次，免得一次卡顿就把接口停一分钟。
    if (Date.now() - lastFailureAt >= FAILURE_WINDOW_MS) failures += 1;
    lastFailureAt = Date.now();
    if (failures >= BREAKER_FAILURES) {
      openUntil = Date.now() + BREAKER_OPEN_MS;
      failures = 0;
      console.warn("[tcm-cdss:telemetry] decision_model_paused", { task, reason: error instanceof Error ? error.message.slice(0, 60) : "unknown" });
    }
    return undefined;
  }
}

export function resetDecisionModelForTests(): void {
  failures = 0;
  lastFailureAt = 0;
  openUntil = 0;
}
