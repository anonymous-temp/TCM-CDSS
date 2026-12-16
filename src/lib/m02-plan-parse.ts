/**
 * M02 追问计划的解析与选项判据（浏览器与服务端共用的纯函数）。
 *
 * 2026-12-13 从 m02-question-contract.ts 原样迁出：医生页面只需要解析追问计划，原先整份引入追问合同，
 * 连带教材证型表（约 23MB）进了前端包。逐字未改；m02-question-contract 从这里引入并照旧导出。
 * 本文件不得引入任何知识表或服务端模块（scripts/test-rebuild-bundle.mjs 守着）。
 */

export const M02_TARGET_FIELDS = [
  "xianbingshi",
  "jiwangshi",
  "allergyHistory",
  "medicationHistory",
  "vitalsDetail",
  "tcmFace",
  "tcmTongue",
  "tcmPulse",
  "tcmDetail",
  "fuzhuJiancha",
] as const;

export type M02TargetField = typeof M02_TARGET_FIELDS[number];
export type M02DecisionBranch = "triage" | "differential" | "syndrome" | "treatment_safety";

export type M02PlanOption = {
  id: string;
  label: string;
  answer: string;
  // 需求1：选项须含「其他」，由医生自己输入。它与 unknown 不是一回事：
  //   unknown = 本次没取得这条信息（不写入病历）；
  //   other   = 取得了信息，但两个预设分支都不合适，医生要自己写（写入病历）。
  // 两者混用会让「问到了但答案不在选项里」被记成「没问到」，那是一条被丢掉的患者事实。
  kind: "clinical_fact" | "other" | "unknown";
  recordValue?: string;
  requiresDetail?: boolean;
};

export type M02PlanQuestion = {
  id: string;
  question: string;
  reason: string;
  targetField: M02TargetField;
  decisionBranch: M02DecisionBranch;
  expectedDecisionImpact: string;
  informationGain: number;
  sourceEvidence: string[];
  options: M02PlanOption[];
};

export type M02Plan = {
  schemaVersion: "tcm-cdss-m02-plan-v1";
  decision: "ask" | "proceed";
  rationale: string;
  questions: M02PlanQuestion[];
};

export const QUESTION_SENTINEL_START = "<!-- DIAGNOSIS_JSON_START -->";
export const QUESTION_SENTINEL_END = "<!-- DIAGNOSIS_JSON_END -->";
export const UNKNOWN_OPTION = /(?:不清楚|不确定|未取得|未能确认|不知道|待确认|未测(?:量|具体)?|未记录|说不清)/;
export const LOW_VALUE_QUESTION = /(姓名|联系方式|手机号|身份证|职业|住址|爱好|喜欢.{0,4}(?:颜色|音乐|电影)|天气|早餐吃了什么)/;
const GENERIC_DETAIL_ONLY_OPTION = /^(?:(?:存在|出现|有)(?:异常|表现|情况|症状)[，,；;\s]*)?(?:请)?(?:补充|填写|记录)(?:实际|具体)?(?:异常|表现|情况|症状|信息)?[。.]?$|^(?:存在|出现|有)(?:异常|表现|情况|症状)[。.]?$/;
const M02_DECISION_BRANCHES = new Set<M02DecisionBranch>(["triage", "differential", "syndrome", "treatment_safety"]);
export const M02_TARGET_FIELD_SET = new Set<string>(M02_TARGET_FIELDS);
const DEFAULT_M02_MIN_INFORMATION_GAIN = 0.6;

export function getM02MinimumInformationGain(value: unknown = process.env.M02_MIN_INFORMATION_GAIN): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0.3 && parsed <= 0.9
    ? parsed
    : DEFAULT_M02_MIN_INFORMATION_GAIN;
}
export function boundedText(value: unknown, max: number): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : undefined;
}

const M02_EVIDENCE_FIELD_LABEL = /^(?:病历原文|已知病历|主诉|现病史|既往史|用药史|过敏史|生命体征|舌象|脉象|面象|问诊补充|辅助检查)[：:]\s*/;

/**
 * Providers sometimes preserve the exact clinical quote but prepend the field label shown in the
 * prompt (for example, `主诉：饭后腹胀`). The label is presentation metadata, not part of the
 * clinician-entered fact. Remove only this closed set of wrappers and retain the plan only when the
 * resulting quote still occurs verbatim in the trusted source. Paraphrases remain ungrounded.
 */
function groundedM02Evidence(value: unknown, sourceText: string): string | undefined {
  const bounded = boundedText(value, 200);
  if (!bounded) return undefined;
  if (!sourceText || sourceText.includes(bounded)) return bounded;
  const unquoted = bounded.replace(M02_EVIDENCE_FIELD_LABEL, "").replace(/^[“”"']+|[“”"']+$/g, "").trim();
  return unquoted && sourceText.includes(unquoted) ? unquoted : undefined;
}

export function extractQuestionEnvelope(content: string): unknown {
  const start = content.indexOf(QUESTION_SENTINEL_START);
  const end = start >= 0 ? content.indexOf(QUESTION_SENTINEL_END, start) : -1;
  if (start < 0 || end < 0) return null;
  try {
    return JSON.parse(content.slice(start + QUESTION_SENTINEL_START.length, end).trim());
  } catch {
    return null;
  }
}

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

export function parseM02Plan(value: unknown, sourceText = ""): M02Plan | null {
  if (!value || typeof value !== "object") return null;
  const root = value as Record<string, unknown>;
  if (root.schemaVersion !== "tcm-cdss-m02-plan-v1") return null;
  if (root.decision !== "ask" && root.decision !== "proceed") return null;
  const rationale = boundedText(root.rationale, 400);
  if (!rationale || !Array.isArray(root.questions)) return null;
  if (root.decision === "proceed" && root.questions.length !== 0) return null;
  if (root.decision === "ask" && (root.questions.length < 1 || root.questions.length > 2)) return null;

  const questions: M02PlanQuestion[] = [];
  const ids = new Set<string>();
  const normalizedQuestions = new Set<string>();
  // 逐条隔离，不连坐整份计划。
  //
  // 原实现在这个循环里到处 `return null`，而那是**整份计划**的 null：M02 一轮只问 1–2 题，
  // 第二题任何一处不合格（哪怕只是命中「姓名/天气」这类低价值词表）就让医生一道追问都拿不到。
  // 这是本仓库复发 7 次的同一形状——单条非法连坐整批（见 test:reasoning-catch-isolation
  // 记录的前 6 次：子治法 / 外治 / 中成药 / 备选方 …）。
  // 计划级失败只保留计划级的原因（rationale 缺失、decision 与题数不符、一条都不剩）。
  const rejectedQuestionIds: string[] = [];
  for (const rawQuestion of root.questions) {
    const keep = parseOneQuestion(rawQuestion);
    if (keep) questions.push(keep);
    else rejectedQuestionIds.push(
      typeof (rawQuestion as Record<string, unknown> | null)?.id === "string"
        ? String((rawQuestion as Record<string, unknown>).id) : "(无 id)");
  }
  // 一条都不剩时计划不可用——与今天的行为一致，不是新增放宽。
  if (root.decision === "ask" && questions.length === 0) return null;
  if (rejectedQuestionIds.length > 0) {
    console.warn("[tcm-cdss:m02] 逐条隔离丢弃不合格追问", { rejected: rejectedQuestionIds });
  }
  const minimumInformationGain = getM02MinimumInformationGain();
  const valuableQuestions = questions.filter((question) => question.informationGain >= minimumInformationGain);
  if (valuableQuestions.length < questions.length) {
    console.info("[tcm-cdss:m02] 低信息增益追问已跳过", {
      threshold: minimumInformationGain,
      dropped: questions.length - valuableQuestions.length,
    });
  }
  if (root.decision === "ask" && valuableQuestions.length === 0) {
    return {
      schemaVersion: "tcm-cdss-m02-plan-v1",
      decision: "proceed",
      rationale: `候选追问的预期信息增益均低于 ${minimumInformationGain.toFixed(2)}，按现有信息继续辨病辨证。`,
      questions: [],
    };
  }
  return {
    schemaVersion: "tcm-cdss-m02-plan-v1",
    decision: root.decision,
    rationale,
    questions: valuableQuestions,
  };

  function parseOneQuestion(rawQuestion: unknown): M02PlanQuestion | null {
    if (!rawQuestion || typeof rawQuestion !== "object") return null;
    const item = rawQuestion as Record<string, unknown>;
    const id = boundedText(item.id, 40);
    const question = boundedText(item.question, 240);
    const reason = boundedText(item.reason, 300);
    const expectedDecisionImpact = boundedText(item.expectedDecisionImpact, 300);
    const targetField = typeof item.targetField === "string" && M02_TARGET_FIELD_SET.has(item.targetField)
      ? item.targetField as M02TargetField
      : undefined;
    const decisionBranch = typeof item.decisionBranch === "string" && M02_DECISION_BRANCHES.has(item.decisionBranch as M02DecisionBranch)
      ? item.decisionBranch as M02DecisionBranch
      : undefined;
    const informationGain = typeof item.informationGain === "number" && Number.isFinite(item.informationGain) && item.informationGain >= 0 && item.informationGain <= 1
      ? item.informationGain
      : undefined;
    if (!id || ids.has(id) || !question || LOW_VALUE_QUESTION.test(question) || !reason || !targetField || !decisionBranch || !expectedDecisionImpact || informationGain == null) return null;
    const normalizedQuestion = comparable(question);
    if (!normalizedQuestion || normalizedQuestions.has(normalizedQuestion)) return null;
    ids.add(id);
    normalizedQuestions.add(normalizedQuestion);

    // 依据条目逐条隔离（2026-10-17）：依据只说明为什么要问，不是答案。此前多写一条（5 条）或有一条不是逐字原文
    //（病历「头痛，呈隐痛」写成「头痛呈隐痛」），整道题作废、退到主诉类别的兜底题——本地复测甲方 10 例 × 3 里 9 次、
    // 留出 32 例里 4 次是这样（离线复现病历 3：4 次生成 4 次作废，全是依据条目的问题）。现在只丢掉不能逐字核对的那条，最多留 4 条。
    // 一条都核对不上（给了依据却没有一条在病历里）仍按编造处理，整题作废。
    if (!Array.isArray(item.sourceEvidence)) return null;
    const groundedEvidence = item.sourceEvidence
      .map((entry) => groundedM02Evidence(entry, sourceText))
      .filter((entry): entry is string => Boolean(entry));
    if (item.sourceEvidence.length > 0 && groundedEvidence.length === 0) return null;
    const sourceEvidence = groundedEvidence.slice(0, 4);

    // 模型给 3 个（两个互斥临床分支 + 本次未取得）；服务端在下方确定性追加「其他（请补充）」，
    // 因此经历「结构化 → Markdown → 反解析」往返后会带 4 个回来。两种长度都必须接受，
    // 否则往返回来的计划会整份判空——这正是加「其他」时踩到的坑。
    if (!Array.isArray(item.options) || (item.options.length !== 3 && item.options.length !== 4)) return null;
    const options: M02PlanOption[] = [];
    const optionIds = new Set<string>();
    let unknownCount = 0;
    for (const rawOption of item.options) {
      if (!rawOption || typeof rawOption !== "object") return null;
      const option = rawOption as Record<string, unknown>;
      const optionId = boundedText(option.id, 40);
      const label = boundedText(option.label, 80);
      const answer = boundedText(option.answer, 300);
      // "other" 必须被接受为合法入参：本函数会在末尾确定性追加一个「其他（请补充）」，
      // 而问题计划会经历「结构化 → 渲染成 Markdown → 反解析回结构化」的往返（见 renderEnvelope
      // 与下方的 Markdown 反解析）。若不接受 other，往返回来的那一份就会因 kind 非法而整份判空。
      const kind = option.kind === "clinical_fact" || option.kind === "unknown" || option.kind === "other"
        ? option.kind
        : undefined;
      const requiresDetail = option.requiresDetail === true;
      const recordValue = boundedText(option.recordValue, 400);
      if (!optionId || optionIds.has(optionId) || !label || !answer || !kind) return null;
      if (kind === "unknown") {
        unknownCount += 1;
        if (recordValue || requiresDetail) return null;
      } else if (kind === "other") {
        // 其他项由服务端生成，形状固定：只要求医生补充，不携带预置 recordValue。
        // 往返回来的其他项一律换成服务端的固定写法（id 为「问题编号_other」，见接口文档 §4.3 示例），
        // 不沿用反解析时临时起的 id 与按钮文字（第八十轮：可见题块重建曾给出 id「other」）。
        if (recordValue) return null;
        const canonical = serverOwnedOtherOption(id);
        if (optionIds.has(canonical.id)) return null;
        optionIds.add(canonical.id);
        options.push(canonical);
        continue;
      } else if (!recordValue && !requiresDetail) {
        return null;
      } else if (isGenericDetailOnlyQuestionOption(answer)) {
        // A generic data-entry instruction is not an acquired patient fact and cannot form one
        // side of a mutually exclusive clinical branch. Reject the whole provider plan so the
        // bounded fallback can preserve workflow continuity without recording a false fact.
        return null;
      }
      optionIds.add(optionId);
      options.push({ id: optionId, label, answer, kind, recordValue, requiresDetail });
    }
    if (unknownCount !== 1 || options.filter((option) => option.kind === "clinical_fact").length !== 2) return null;
    // 「其他」由服务端确定性追加，不交给模型产出：交给模型意味着措辞不稳定、还可能漏给，
    // 而这一项是医生把「问到了、但答案不在预设分支里」写进病历的唯一入口。
    // 追加必须幂等——同一份计划会经历「结构化 → Markdown → 反解析」的往返，重复追加会让
    // 选项越滚越多。插在 unknown 之前：先给能记录事实的选项，最后才是「本次未取得」。
    if (!options.some((option) => option.kind === "other")) {
      const unknownIndex = options.findIndex((option) => option.kind === "unknown");
      options.splice(unknownIndex >= 0 ? unknownIndex : options.length, 0, serverOwnedOtherOption(id));
    }
    return {
      id,
      question,
      reason,
      targetField,
      decisionBranch,
      expectedDecisionImpact,
      informationGain,
      sourceEvidence: sourceEvidence as string[],
      options,
    };
  }
}

export function parseM02PlanFromContent(content: string): M02Plan | null {
  const envelope = extractQuestionEnvelope(content);
  if (!envelope || typeof envelope !== "object") return null;
  return parseM02Plan((envelope as { m02Plan?: unknown }).m02Plan);
}

// These phrases are used only after the semantic red-flag model has emitted a
// grounded category. They are a safety fallback, not a symptom classifier.

export function comparable(value: string): string {
  return value.normalize("NFKC").replace(/[\s，。；、：:,.!?！？()（）\[\]【】_*_-]+/g, "");
}

function isNegativeOption(value: string): boolean {
  return /^(?:经.{0,8})?(?:未见|没有|否认|均未|不伴|不存在|无)/.test(value.normalize("NFKC").trim());
}

export function isCompoundAffirmativeQuestionOption(value: string): boolean {
  const normalized = value.normalize("NFKC").trim();
  if (!normalized || UNKNOWN_OPTION.test(normalized) || isNegativeOption(normalized)) return false;
  return /(?:中的一项|其中(?:一项|一种)|任一(?:项|种)?|上述(?:情况|表现|症状|异常)|存在.{0,40}(?:或|、).{0,40}(?:表现|异常|情况))/.test(normalized);
}

export function isGenericDetailOnlyQuestionOption(value: string): boolean {
  const normalized = value.normalize("NFKC").trim();
  return !isCompoundAffirmativeQuestionOption(normalized) && GENERIC_DETAIL_ONLY_OPTION.test(normalized);
}

/** 服务端追加的「其他（请补充）」：所有出口同一种写法（接口文档 §4.3 示例 `q1_other`）。 */
export function serverOwnedOtherOption(questionId: string): M02PlanOption {
  return { id: `${questionId}_other`, label: "其他（请补充）", answer: "医生补充的具体情况", kind: "other", requiresDetail: true };
}
