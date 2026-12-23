import type { M02DecisionBranch } from "./m02-plan-parse";

// 只在服务端收模型输出时用，不放进 m02-plan-parse（页面也载入那个文件，首屏体积有上限）。
/** 追问理由与影响的中性写法（理由写出证型、治法倾向时换成它；模型没写影响时也用它）。 */
export const NEUTRAL_M02_RATIONALE: Record<M02DecisionBranch, { reason: string; expectedDecisionImpact: string }> = {
  triage: {
    reason: "该信息可能改变即时处置优先级，需要先核实其是否发生及发生时的具体情况。",
    expectedDecisionImpact: "核实结果用于决定是否需要优先现场或急诊评估；未确认前不预设风险等级。",
  },
  differential: {
    reason: "该信息有助于区分不同可能原因并确定下一步检查方向；未确认前保持未知。",
    expectedDecisionImpact: "根据回答调整鉴别方向和检查顺序；未确认前不排除或确立具体诊断。",
  },
  syndrome: {
    reason: "该信息有助于缩小证候范围；未确认前不预设具体证型或治法。",
    expectedDecisionImpact: "根据回答缩小证候范围；未确认前不确立证型、治法或方药。",
  },
  treatment_safety: {
    reason: "该信息可能影响候选治疗的适用边界和医生复核重点；未确认前不预设用药方案。",
    expectedDecisionImpact: "根据回答调整候选治疗的安全边界；未确认前不推荐具体药物、方剂或剂量。",
  },
};

/**
 * 模型只写判断内容，固定字段由服务端补齐（第一〇九轮，M02 提速；提示词见 buildQuestionPrompt 的 leanJsonContract）：
 * 版本号、题号、选项编号与类型、「本次未取得该信息」选项，以及与 answer 相同的 recordValue。信息增益也由服务端写定：
 * 线上 404 份原始输出里模型自评全在 0.7 以上，从未低过采用线。expectedDecisionImpact 同理：164 份真实请求里九成以上交付的是
 * 服务端中性写法（模型写的带证型倾向，照规矩换掉），不再让模型写。模型照旧写了的字段原样保留；补齐后仍走 parseM02Plan 的全部核对。
 */
export function completeM02ProviderPlan(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const root = value as Record<string, unknown>;
  if (root.schemaVersion !== undefined || !Array.isArray(root.questions)) return value;
  return {
    schemaVersion: "tcm-cdss-m02-plan-v1",
    ...root,
    questions: root.questions.map((raw, index) => {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
      const question = raw as Record<string, unknown>;
      const written = Array.isArray(question.options) ? question.options : undefined;
      const options = written?.map((rawOption, optionIndex) => {
        if (!rawOption || typeof rawOption !== "object" || Array.isArray(rawOption)) return rawOption;
        const option = rawOption as Record<string, unknown>;
        const kind = option.kind ?? "clinical_fact";
        return {
          id: String.fromCharCode(97 + optionIndex), ...option, kind,
          ...(kind === "clinical_fact" && option.recordValue === undefined && option.requiresDetail !== true ? { recordValue: option.answer } : {}),
        };
      });
      const hasUnknown = options?.some((option) => (option as Record<string, unknown> | null)?.kind === "unknown");
      return {
        id: `q${index + 1}`, informationGain: PROVIDER_INFORMATION_GAIN,
        ...(typeof question.decisionBranch === "string" && Object.hasOwn(NEUTRAL_M02_RATIONALE, question.decisionBranch)
          ? { expectedDecisionImpact: NEUTRAL_M02_RATIONALE[question.decisionBranch as M02DecisionBranch].expectedDecisionImpact } : {}),
        ...question,
        ...(options ? { options: hasUnknown ? options : [...options, { id: "unknown", label: "本次未取得", answer: "本次未取得该信息", kind: "unknown" }] } : {}),
      };
    }),
  };
}
/** 模型自评的众数（404 份里 166 份写 0.8）。 */
const PROVIDER_INFORMATION_GAIN = 0.8;

/**
 * 模型引用体征当原话时，常在数组里写成键值对（"sourceEvidence":["左腰酸","T":"38.0"]）：整份不是合法 JSON，两稿一起丢掉，问得对的题
 *（血尿伴发热问「目前有无寒战」）换成了兜底题（第一一四轮，虚构 100 例里 3 例）。只把 sourceEvidence 里的键值对写回一条字符串，别处不动；
 * 还原后照旧逐条核对原话，对不上的那一条自己去掉。
 */
export function withEvidencePairsAsText(content: string): string {
  return content.replace(/("sourceEvidence"\s*:\s*\[)([^\]]*)\]/gu, (_all, open: string, body: string) =>
    `${open}${body.replace(/"([^"\\]{1,12})"\s*:\s*(?:"([^"\\]{0,60})"|(-?\d+(?:\.\d+)?))/gu, (_pair, key: string, quoted?: string, bare?: string) => `"${key} ${quoted ?? bare ?? ""}"`)}]`);
}
