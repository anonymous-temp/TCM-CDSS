import "server-only";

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

type MergedAnswer = { diseases?: string; patterns?: string };

export function startMergedM03Retrieval(caseState: CaseState, signal?: AbortSignal): M03MergedRetrieval {
  const config = getControlledTerminologyModelConfig();
  const textbook = textbookDiseasePickEnabled() ? buildTextbookDiseasePickRequest(caseState) : undefined;
  const jingfang = jingfangPickRequest(caseState);
  // 只有一项适用、模型未配置或调用方已中止：照旧各发各的（请求与缓存都与分开发时相同）。
  if (!textbook || !jingfang || !config.configured || signal?.aborted) {
    return {
      textbookDiseasePicks: pickTextbookDiseasesForCase(caseState, signal),
      jingfangPatternPicks: pickJingfangPatternsForCase(caseState, signal),
    };
  }
  const parts: MergedRetrievalPart[] = [
    {
      key: DISEASE_KEY, rules: textbook.messages[0].content, input: textbook.messages[1].content,
      maxTokens: textbookDiseasePickCallParams(config.model).max_tokens,
      output: `上面规则里那个 JSON 的 diseases 数组，放在 "${DISEASE_KEY}" 键下。`,
    },
    {
      key: PATTERN_KEY, rules: jingfang.messages[0].content, input: jingfang.messages[1].content, maxTokens: JINGFANG_PICK_MAX_TOKENS,
      output: `上面规则里那个 JSON 的 patterns 数组，放在 "${PATTERN_KEY}" 键下。`,
    },
  ];
  const messages = buildMergedRetrievalMessages(parts);
  const keys = parts.map((part) => part.key);
  // 合并调用另用缓存空间：键是实际发出的合并请求，分开发的结果读不到这里，这里的结果也进不了分开发的缓存。
  const answer = memoizedSmallTask<MergedAnswer>("m03_retrieval_merged", smallTaskMemoKey([config.model, messages]), async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), MERGED_TIMEOUT_MS);
    try {
      const response = await observeModelTask({ task: "m03_retrieval_merged", stage: "diagnose", model: config.model }, () => createTextModelClient(config).chat.completions.create({
        model: config.model,
        temperature: 0,
        max_tokens: mergedRetrievalMaxTokens(parts),
        stream: false,
        response_format: { type: "json_object" },
        ...textModelRequestTuning(config.model, { reasoningEffort: "low", thinkingEnabled: false }),
        messages,
      }, { signal: controller.signal }));
      const split = splitMergedRetrievalAnswer(response.choices[0]?.message?.content, keys);
      return {
        value: {
          diseases: mergedPartAsSeparateAnswer(split.parts[DISEASE_KEY], "diseases"),
          patterns: mergedPartAsSeparateAnswer(split.parts[PATTERN_KEY], "patterns"),
        },
        cacheable: split.answered,
      };
    } catch {
      // 超时、上游报错、断网：两项一起按没有结果降级，不另补发。
      return { value: {}, cacheable: false };
    } finally {
      clearTimeout(timer);
    }
  }, {}, signal);
  return {
    textbookDiseasePicks: pickTextbookDiseasesForCase(caseState, signal, { modelPicks: answer.then((value) => parseTextbookDiseasePick(value.diseases, textbook.allowed)) }),
    jingfangPatternPicks: pickJingfangPatternsForCase(caseState, signal, { firstAnswer: answer.then((value) => value.patterns) }),
  };
}
