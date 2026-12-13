import "server-only";

import type { AssistedNegationClauses } from "./clinical-polarity";
import type { SyndromeHypothesisRerankDecision } from "./tcm-syndrome-hypothesis";
import { formulaRecallRequest, normalizeCaseTextForFormulaRecall, parseFormulaRecall } from "./formula-recall-normalization.server";
import { rerankSyndromeHypothesesForFormulaRecall, syndromeRerankRequest } from "./syndrome-hypothesis-rerank.server";
import type { CaseState } from "./diagnosis-types";
import {
  buildTextbookDiseasePickRequest,
  parseTextbookDiseasePick,
  pickTextbookDiseasesForCase,
  textbookDiseasePickCallParams,
  textbookDiseasePickEnabled,
} from "./textbook-disease-pick.server";
import { JINGFANG_PICK_MAX_TOKENS, jingfangPickRequest, pickJingfangPatternsForCase } from "./jingfang-pattern-pick.server";
import type { JingfangPick } from "./jingfang-patterns";
import {
  buildMergedRetrievalMessages,
  mergedPartAsSeparateAnswer,
  mergedRetrievalMaxTokens,
  splitMergedRetrievalAnswer,
  type MergedRetrievalPart,
} from "./m03-knowledge-retrieval";
import { memoizedSmallTask, smallTaskMemoKey } from "./small-task-memo.server";
import { createTextModelClient, getControlledTerminologyModelConfig, textModelRequestTuning } from "./text-model";
import { observeModelTask } from "./cdss-model-task-telemetry";

/**
 * 试验（缺省关，见 m03-knowledge-retrieval.ts 的 merge）：教材选病与经方方证首问合成一次调用。
 *
 * 本模块只做三件事：按各项自己的条件决定要不要合并、发这一次调用、把每项的回答交回该项原来的解析与后续步骤。
 * 判据、提示词正文、闭集与逐字核对都在各项自己的模块里，这里不另写一份。
 * 两项各返回一个 Promise：教材选病在合并调用回来时就绪，经方方证还要等它自己的证据对核对。
 */
export type M03MergedRetrieval = {
  textbookDiseasePicks: Promise<string[]>;
  jingfangPatternPicks: Promise<JingfangPick[]>;
};

const DISEASE_KEY = "textbookDiseases";
const PATTERN_KEY = "jingfangPatterns";
// 与经方方证单独发时同一个量级：合并调用的输出是两项之和，其中经方首问那一段最长。
const MERGED_TIMEOUT_MS = 9_000;

const RECALL_KEY = "searchTerms";
const RANK_KEY = "syndromeRanking";
type MergedAnswer = { diseases?: string; patterns?: string; terms?: string; rankings?: string };
type JointRetrieval = M03MergedRetrieval & {
  formulaRecallHint: Promise<string>;
  syndromeHypothesisRerank: Promise<SyndromeHypothesisRerankDecision[]>;
};

export function startMergedM03Retrieval(caseState: CaseState, signal?: AbortSignal): M03MergedRetrieval {
  return startRetrieval(caseState, signal);
}

// 只有在已取得本例否定读法后才能建重排候选。这里不接收新事实，也不合并独立的证据核对。
export function startJointM03Retrieval(caseState: CaseState, negations: AssistedNegationClauses, signal?: AbortSignal): JointRetrieval {
  return startRetrieval(caseState, signal, { negations });
}

function startRetrieval(caseState: CaseState, signal?: AbortSignal, joint?: { negations: AssistedNegationClauses }): JointRetrieval {
  const config = getControlledTerminologyModelConfig();
  const textbook = textbookDiseasePickEnabled() ? buildTextbookDiseasePickRequest(caseState) : undefined;
  const jingfang = jingfangPickRequest(caseState);
  const recall = joint && formulaRecallRequest(caseState);
  const rerank = joint && syndromeRerankRequest(caseState, joint.negations);
  const parts: MergedRetrievalPart[] = [];
  if (textbook) parts.push({
    key: DISEASE_KEY, rules: textbook.messages[0].content, input: textbook.messages[1].content,
    maxTokens: textbookDiseasePickCallParams(config.model).max_tokens,
    output: `上面规则里那个 JSON 的 diseases 数组，放在 "${DISEASE_KEY}" 键下。`,
  });
  if (jingfang) parts.push({
    key: PATTERN_KEY, rules: jingfang.messages[0].content, input: jingfang.messages[1].content, maxTokens: JINGFANG_PICK_MAX_TOKENS,
    output: `上面规则里那个 JSON 的 patterns 数组，放在 "${PATTERN_KEY}" 键下。`,
  });
  if (recall) parts.push({
    key: RECALL_KEY, rules: recall.system, input: JSON.stringify({ text: recall.userContent }), maxTokens: recall.maxTokens,
    output: `只改写本项输入的 text，术语用顿号分隔成一个字符串，放在 "${RECALL_KEY}" 键下。`,
  });
  if (rerank) parts.push({
    key: RANK_KEY, rules: rerank.messages[0].content, input: rerank.messages[1].content, maxTokens: rerank.maxTokens,
    output: `上面规则里那个 JSON 的 rankings 数组，放在 "${RANK_KEY}" 键下。`,
  });
  if (parts.length < 2 || !config.configured || signal?.aborted) {
    return {
      textbookDiseasePicks: pickTextbookDiseasesForCase(caseState, signal),
      jingfangPatternPicks: pickJingfangPatternsForCase(caseState, signal),
      formulaRecallHint: joint ? normalizeCaseTextForFormulaRecall(caseState, signal) : Promise.resolve(""),
      syndromeHypothesisRerank: joint ? rerankSyndromeHypothesesForFormulaRecall(caseState, joint.negations, signal) : Promise.resolve([]),
    };
  }
  const messages = buildMergedRetrievalMessages(parts);
  const keys = parts.map((part) => part.key);
  // 合并调用另用缓存空间：键是实际发出的合并请求，分开发的结果读不到这里，这里的结果也进不了分开发的缓存。
  const task = joint ? "m03_retrieval_joint" : "m03_retrieval_merged";
  const requestKey = smallTaskMemoKey(joint ? [config.model, messages, [...(rerank?.ids.values() ?? [])]] : [config.model, messages]);
  const answer = memoizedSmallTask<MergedAnswer>(task, requestKey, async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), MERGED_TIMEOUT_MS);
    try {
      const response = await observeModelTask({ task, stage: "diagnose", model: config.model }, () => createTextModelClient(config).chat.completions.create({
        model: config.model,
        temperature: 0,
        max_tokens: mergedRetrievalMaxTokens(parts),
        stream: false,
        response_format: { type: "json_object" },
        ...textModelRequestTuning(config.model, { reasoningEffort: "low", thinkingEnabled: false }),
        messages,
      }, { signal: controller.signal }));
      const split = splitMergedRetrievalAnswer(response.choices[0]?.message?.content, keys);
      const value = {
        diseases: mergedPartAsSeparateAnswer(split.parts[DISEASE_KEY], "diseases"),
        patterns: mergedPartAsSeparateAnswer(split.parts[PATTERN_KEY], "patterns"),
        terms: mergedPartAsSeparateAnswer(split.parts[RECALL_KEY]),
        rankings: mergedPartAsSeparateAnswer(split.parts[RANK_KEY], "rankings"),
      };
      // 残缺的整包不能跨请求复用，仍逐项保留能解析的答复。
      const complete = (!textbook || value.diseases) && (!jingfang || value.patterns)
        && (!recall || value.terms !== undefined) && (!rerank || value.rankings);
      return { value, cacheable: split.answered && (!joint || Boolean(complete)) };
    } catch {
      // 超时、上游报错、断网：各项按原来的无结果路径降级，不另补发。
      return { value: {}, cacheable: false };
    } finally {
      clearTimeout(timer);
    }
  }, {}, signal);
  return {
    // 即使模型选病关闭，也必须执行确定性的既往史、教材细分、急症候选与排序。
    textbookDiseasePicks: pickTextbookDiseasesForCase(caseState, signal, {
      modelPicks: textbook ? answer.then(value => parseTextbookDiseasePick(value.diseases, textbook.allowed)) : Promise.resolve([]),
    }),
    jingfangPatternPicks: !jingfang ? Promise.resolve([]) : joint
      ? answer.then(({ patterns }) => pickJingfangPatternsForCase(caseState, signal, {
        firstAnswer: Promise.resolve(patterns), requestKey: smallTaskMemoKey([requestKey, patterns]),
      }))
      : pickJingfangPatternsForCase(caseState, signal, { firstAnswer: answer.then(value => value.patterns) }),
    formulaRecallHint: recall ? answer.then(value => parseFormulaRecall(value.terms)) : Promise.resolve(""),
    syndromeHypothesisRerank: rerank ? answer.then(value => rerank.parse(value.rankings)) : Promise.resolve([]),
  };
}
