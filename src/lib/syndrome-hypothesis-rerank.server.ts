import { memoizedSmallTask, parsesAsJson, smallTaskMemoKey } from "./small-task-memo.server";
import "server-only";

import type { AssistedNegationClauses } from "./clinical-polarity";
import type { CaseState } from "./diagnosis-types";
import { sanitizeFreeTextForModel } from "./diagnosis-safety";
import {
  formulaSyndromeHypothesisPool,
  SYNDROME_HYPOTHESIS_RERANK_POOL_LIMIT,
} from "./tcm-formula-indications";
import {
  parseClosedSetSyndromeHypothesisRerank,
  type SyndromeHypothesisRerankDecision,
} from "./tcm-syndrome-hypothesis";
import { createTextModelClient, getControlledTerminologyModelConfig, textModelRequestTuning } from "./text-model";
import { observeModelTask } from "./cdss-model-task-telemetry";
import { decisionRole } from "./decision-shadow.server";
import { rankSyndromesByDecision, shadowSyndromeRerank } from "./decision-retrieval.server";

// 6s 是按 qwen3.7-flash（p50≈1.2s）定的。2026-09-19 换 qwen3.8-flash 后线上实测 p50 3.1s、
// p90 贴着 6s 上限、26 次里 3 次超时——超时那几次是「等满 6s 再退回 L1a」，时间花了结果没用上。
// 放到 10s，并改成环境变量可调：调预算不该再触发一次镜像重建。
const RERANK_TIMEOUT_MS = (() => {
  const value = Number(process.env.SYNDROME_RERANK_TIMEOUT_MS || 10_000);
  return Number.isFinite(value) && value >= 3_000 && value <= 20_000 ? Math.round(value) : 10_000;
})();
const MAX_FACT_CHARS = 600;
const MAX_RERANK_DECISIONS = 8;

function enabled(): boolean {
  return process.env.SYNDROME_HYPOTHESIS_RERANK !== "false";
}

export function getSyndromeHypothesisRerankStatus() {
  const config = getControlledTerminologyModelConfig();
  return {
    layer: "L1b",
    enabled: enabled(),
    configured: config.configured,
    provider: config.providerLabel,
    model: config.model,
    candidatePoolLimit: SYNDROME_HYPOTHESIS_RERANK_POOL_LIMIT,
    maximumScoreBoost: 0.2,
    timeoutMs: RERANK_TIMEOUT_MS,
    failurePolicy: "fallback_to_deterministic_l1a",
  };
}

export function syndromeRerankRequest(caseState: CaseState, assistedNegations?: AssistedNegationClauses) {
  if (!enabled()) return;
  const { facts, hypotheses } = formulaSyndromeHypothesisPool(caseState, assistedNegations);
  if (facts.length === 0 || hypotheses.length < 2) return;
  const candidates = hypotheses.map((h) => ({
    syndromeId: h.syndromeId, canonical: h.canonical, deterministicMatchedAxes: h.matchedAxes,
    deterministicCoverage: Number(h.coverage.toFixed(4)),
  }));
  const candidateIds = new Set(candidates.map((item) => item.syndromeId));
  const source = sanitizeFreeTextForModel([...new Set(facts)].join("；").slice(0, MAX_FACT_CHARS));
  if (source.length < 4) return;

  const messages = [
    {
      role: "system" as const,
      content: [
        "你是中医检索候选闭集重排器，不负责诊断、处方或安全判断。",
        "只能复制候选中的 syndromeId；不得生成候选外术语，不得添加患者事实，不得给方名。",
        "relevance 仅表示该候选与已给阳性事实的检索相关度，范围 0 到 1；不确定时省略该候选。",
        `按相关度从高到低最多返回 ${MAX_RERANK_DECISIONS} 条，不得把全部候选照抄进结果。`,
        "只输出 JSON：{\"rankings\":[{\"syndromeId\":\"候选ID\",\"relevance\":0.0}]}，不要解释。",
      ].join("\n"),
    },
    {
      role: "user" as const,
      content: JSON.stringify({
        affirmedFacts: source,
        candidates,
      }),
    },
  ];
  const parse = (content: unknown) => parseClosedSetSyndromeHypothesisRerank(content, candidateIds)
    .sort((left, right) => right.relevance - left.relevance || left.syndromeId.localeCompare(right.syndromeId))
    .slice(0, MAX_RERANK_DECISIONS);
  return { messages, parse, maxTokens: 500, source, candidates };
}

/**
 * L1b：只在 L1a 已生成的受控证候 ID 闭集内判断“哪些假设更值得优先检索”。
 *
 * 输出不会写入病历、不会展示给医生，也不能直接锁方；下游只把有效相关度换算成最多 +20%
 * 的检索分加权。超时、未配置、候选为空或输出非法时返回空数组，严格保持 L1a 原行为。
 */
export async function rerankSyndromeHypothesesForFormulaRecall(
  caseState: CaseState,
  assistedNegations?: AssistedNegationClauses,
  signal?: AbortSignal,
): Promise<SyndromeHypothesisRerankDecision[]> {
  if (!enabled() || signal?.aborted) return [];
  const config = getControlledTerminologyModelConfig();
  if (!config.configured) return [];

  const request = syndromeRerankRequest(caseState, assistedNegations);
  if (!request) return [];
  const { messages, parse } = request;
  // 同一份病例在 M02 已预取过（stage-prefetch.server.ts），这里命中缓存；共享计算不绑定调用方信号。
  const key = smallTaskMemoKey([config.model, messages]);
  // 决策模型档（第一一六轮，点名 syndrome_rerank，缺省 off）：on 时逐个假设问；有一题没答就整体走下面现行的一次调用。
  if (decisionRole("syndrome_rerank") === "on") {
    const ranked = await memoizedSmallTask<SyndromeHypothesisRerankDecision[] | undefined>("syndrome_rerank_decision", key, async () => {
      const value = await rankSyndromesByDecision(request.source, request.candidates);
      return { value, cacheable: Boolean(value) };
    }, undefined, signal);
    if (ranked) return ranked;
  }
  return memoizedSmallTask<SyndromeHypothesisRerankDecision[]>("syndrome_rerank", key, async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), RERANK_TIMEOUT_MS);
    try {
      const response = await observeModelTask({ task: "syndrome_rerank", stage: "diagnose", model: config.model }, () => createTextModelClient(config).chat.completions.create({
        model: config.model,
        temperature: 0,
        max_tokens: request.maxTokens,
        stream: false,
        response_format: { type: "json_object" },
        ...textModelRequestTuning(config.model, { reasoningEffort: "low", thinkingEnabled: false }),
        messages,
      }, { signal: controller.signal }));
      const content = response.choices[0]?.message?.content;
      const value = parse(content);
      const cacheable = parsesAsJson(content);
      if (cacheable) shadowSyndromeRerank(request.source, request.candidates, value);
      return { value, cacheable };
    } catch {
      return { value: [], cacheable: false };
    } finally {
      clearTimeout(timer);
    }
  }, [], signal);
}
