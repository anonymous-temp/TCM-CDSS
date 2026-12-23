import type { CaseState } from "./diagnosis-types";
import {
  DISPOSITION_SETTINGS,
  PRIORITY_EVALUATION_WINDOWS,
  type ClinicalDisposition,
  type ClinicalFacts,
  type MustNotMissCondition,
  type RedFlagFinding,
} from "./clinical-facts";
import { sanitizeCaseStateForModel, trustedInputText } from "./diagnosis-safety";
import {
  FOLLOWUP_MEMORY_RECORD_CHANGED_NOTE,
  answeredFollowupTonguePulse,
  followupConversationView,
  type FollowupAnswer,
} from "./followup-conversation";
import type { DiscriminatorScreen } from "./redflag-discriminators";

/**
 * 医生回答追问以后，事实层只读新增的问答，再与已有结果合并（第一一五轮，开关见 clinical-facts-answer-delta-switch.ts）。
 *
 * 出题时整份病历已经抽取过一次；回答一到，送给事实层的文本只多了一两行。本模块放两件不调模型的事：
 *  · 认出「这份文本 = 一份抽取过的病历 + 新增问答」（answerDeltaCandidates）；
 *  · 合并：只加不减（mergeAnswerDeltaFacts / mergeAnswerDeltaScreen）。
 * 调模型与核对引文在 clinical-facts.extractClinicalFactsAnswerDelta，取已有结果、签名、缓存在 clinical-facts-runtime。
 * 任何一步拿不准都返回 undefined，由运行时照旧把整份病历重新抽取。
 */

// 一次最多认三道新答的题，每条回答不超过 120 字：再长就是补写病历，不是回答，整份重读。
const MAX_NEW_ANSWERS = 3;
const MAX_ANSWER_CHARS = 120;
// 与 clinical-facts-shape 读回时的上限一致：超过就会在页面回传时被截掉、签名对不上，所以不合并，整份重读。
const MAX_MUST_NOT_MISS = 6;
const MAX_AFFIRMED_SYMPTOMS = 40;
const MAX_EVIDENCE_QUOTES = 4;
const MAX_SCREEN_ITEMS = 30;

export type AnswerDeltaCandidate = {
  /** 没有这几条问答时，同一份病历送给事实层的文本。 */
  baseText: string;
  /** 新增问答（已脱敏）。 */
  answers: FollowupAnswer[];
  /** 新增回答连成的文本，是本次病历文本的一部分；引文只能从这里或已有结果里取。 */
  answerText: string;
};

/** fullText 去掉 baseText 各行后多出来的行；baseText 不是 fullText 的有序子集时返回 undefined。 */
function addedLines(baseText: string, fullText: string): string[] | undefined {
  const base = baseText.split("\n");
  const added: string[] = [];
  let at = 0;
  for (const line of fullText.split("\n")) {
    if (at < base.length && base[at] === line) at += 1;
    else added.push(line);
  }
  return at === base.length ? added : undefined;
}

/**
 * 本次病历可能对应的「出题时那一份」。只认对话末尾连续的「题干 + 回答」；依次按最近一题、最近两题、最近三题是新答的来还原。
 * 作答里的舌脉在入口归一时会补进空着的舌脉栏，还原时一并试「没有补过」的写法。还原得对不对由调用方按文本指纹去找已有结果来定，
 * 这里只保证两份文本的差别恰好就是这几条回答（与由回答补进的舌脉行）。
 */
export function answerDeltaCandidates(state: CaseState, fullText: string): AnswerDeltaCandidate[] {
  const conversation = state.conversation || [];
  const safeConversation = sanitizeCaseStateForModel(state).conversation;
  const out: AnswerDeltaCandidate[] = [];
  for (let count = 1; count <= MAX_NEW_ANSWERS; count += 1) {
    const pair = conversation.slice(conversation.length - count * 2);
    if (pair.length !== count * 2 || pair[0].role !== "assistant" || pair[1].role !== "user") break;
    const safePairs = safeConversation.slice(-count * 2);
    const answers = followupConversationView(safePairs).answers;
    // 有一条不是「题干 + 简短回答」就停：再往前还原也绕不开它。
    if (answers.length !== count || !answers.every(({ question, answer }) =>
      question && answer.length <= MAX_ANSWER_CHARS && !answer.includes(FOLLOWUP_MEMORY_RECORD_CHANGED_NOTE))) break;
    const baseState: CaseState = { ...state, conversation: conversation.slice(0, conversation.length - count * 2) };
    const filled = answeredFollowupTonguePulse(followupConversationView(pair));
    const variants = [baseState];
    if ((filled.tongue && filled.tongue === state.tongue) || (filled.pulse && filled.pulse === state.pulse)) {
      variants.push({
        ...baseState,
        ...(filled.tongue && filled.tongue === state.tongue ? { tongue: undefined } : {}),
        ...(filled.pulse && filled.pulse === state.pulse ? { pulse: undefined } : {}),
      });
    }
    const allowed = answers.map(({ answer }) => answer);
    for (const variant of variants) {
      const baseText = trustedInputText(sanitizeCaseStateForModel(variant));
      const added = baseText.trim() ? addedLines(baseText, fullText) : undefined;
      // 分行写的回答不会作为一整行出现，也在这里排除：那是补写病历，不是回答。
      if (!added || !allowed.every((answer) => added.includes(answer))) continue;
      // 多出来的行除了回答，只能是由回答补进的舌脉行（内容本身就在回答里）。
      if (!added.every((line) => allowed.includes(line) ||
        allowed.some((answer) => answer.includes(line.replace(/^(?:舌象|脉象)：脉?/u, ""))))) continue;
      out.push({ baseText, answers, answerText: allowed.join("\n") });
    }
  }
  return out;
}

/**
 * 已有结果能不能当底稿：处置去向写了、就诊目标明确、判别项核对完成。就诊目标原先判不清的，回答可能正好说清了，
 * 而合并从不撤销已有判断，所以整份重读。
 */
export function answerDeltaBaseUsable(base: ClinicalFacts): boolean {
  return Boolean(base.disposition) && base.encounterScope?.status === "active_current_target" &&
    base.discriminatorScreen?.status !== "unavailable";
}

const URGENCY_ORDER: Readonly<Record<RedFlagFinding["urgency"], number>> = { emergency: 0, urgent: 1, clarify: 2, routine: 3 };

/** 越小越要紧；同一档里「患者本人、已确认」在前。闸门按类目只取第一条，排在后面的等于没写。 */
function findingRank(finding: RedFlagFinding): number {
  return URGENCY_ORDER[finding.urgency] * 2 + (finding.subject === "patient" && finding.status === "positive" ? 0 : 1);
}

function mergeRedFlags(base: readonly RedFlagFinding[], delta: readonly RedFlagFinding[]): RedFlagFinding[] {
  const same = (left: RedFlagFinding, right: RedFlagFinding) =>
    left.category === right.category && left.subject === right.subject && left.status === right.status && left.quote === right.quote;
  // 与已有条目相同、又没有更要紧的不重复列。
  const added = delta.filter((finding) => !base.some((existing) => same(existing, finding) && findingRank(existing) <= findingRank(finding)));
  const outranks = (finding: RedFlagFinding) =>
    base.some((existing) => existing.category === finding.category) &&
    base.every((existing) => existing.category !== finding.category || findingRank(finding) < findingRank(existing));
  return [...added.filter(outranks), ...base, ...added.filter((finding) => !outranks(finding))];
}

function tighterWindow(left: MustNotMissCondition["timeWindow"], right: MustNotMissCondition["timeWindow"]): MustNotMissCondition["timeWindow"] {
  return PRIORITY_EVALUATION_WINDOWS.find((window) => window === left || window === right);
}

function mergeDisposition(base: ClinicalDisposition, delta: ClinicalDisposition): ClinicalDisposition | undefined {
  const rank = (value: ClinicalDisposition) => DISPOSITION_SETTINGS.indexOf(value.setting);
  // 问答没有带来需要处置的情况：已有判断原样保留。
  if (delta.setting === "outpatient_ok") return base;
  const [lead, other] = rank(delta) < rank(base) ? [delta, base] : [base, delta];
  const mustNotMiss: MustNotMissCondition[] = [];
  // 判为可在门诊处理时列的情况本来就不作数，不能因为合并而变成待排除项。
  for (const item of [...lead.mustNotMiss, ...(other.setting === "outpatient_ok" ? [] : other.mustNotMiss)]) {
    const at = mustNotMiss.findIndex((existing) => existing.condition === item.condition);
    if (at < 0) {
      mustNotMiss.push(item);
      continue;
    }
    const existing = mustNotMiss[at];
    const timeWindow = tighterWindow(existing.timeWindow, item.timeWindow);
    mustNotMiss[at] = {
      condition: existing.condition,
      plausibility: existing.plausibility === "likely" ? "likely" : item.plausibility,
      evidenceQuotes: [...new Set([...existing.evidenceQuotes, ...item.evidenceQuotes])].slice(0, MAX_EVIDENCE_QUOTES),
      ...(timeWindow ? { timeWindow } : {}),
    };
  }
  if (mustNotMiss.length > MAX_MUST_NOT_MISS) return undefined;
  const missingInfo = lead.missingInfo || other.missingInfo;
  // 各条都按两边最早的时限写：闸门只读「很可能」那几条的时限，一边「不能排除、24 小时内」并进另一边「很可能、48 小时内」，
  // 不统一就会拖成 48 小时。
  const earliest = lead.setting === "urgent_specialist"
    ? mustNotMiss.reduce<MustNotMissCondition["timeWindow"]>((window, item) => tighterWindow(window, item.timeWindow), undefined)
    : undefined;
  return {
    setting: lead.setting,
    mustNotMiss: earliest ? mustNotMiss.map((item) => ({ ...item, timeWindow: earliest })) : mustNotMiss,
    ...(missingInfo ? { missingInfo } : {}),
    ...(lead.rationale ? { rationale: lead.rationale } : {}),
  };
}

/**
 * 已有结果 + 问答带来的新情况。红旗取并集，处置去向取更紧急的一档，阳性症状取并集，就诊目标沿用已有的。
 * 回答否认了某项时多一条否认，已有的风险判断照留。装不下（超过读回时的上限）返回 undefined，整份重读。
 */
export function mergeAnswerDeltaFacts(base: ClinicalFacts, delta: ClinicalFacts): ClinicalFacts | undefined {
  if (!base.disposition || !delta.disposition) return undefined;
  const disposition = mergeDisposition(base.disposition, delta.disposition);
  if (!disposition) return undefined;
  const affirmedSymptoms = [...(base.affirmedSymptoms || [])];
  for (const item of delta.affirmedSymptoms || []) {
    if (!affirmedSymptoms.some((existing) => existing.term === item.term && existing.quote === item.quote)) affirmedSymptoms.push(item);
  }
  if (affirmedSymptoms.length > MAX_AFFIRMED_SYMPTOMS) return undefined;
  return {
    redFlags: mergeRedFlags(base.redFlags, delta.redFlags),
    disposition,
    affirmedSymptoms,
    encounterScope: base.encounterScope,
    reviewStatus: "single_pass",
  };
}

/**
 * 指南判别项：取并集。两边都没跑（开关关着）时结果就是没有；只有一边跑了、或问答这一份没核对完，返回 "unusable"，整份重读。
 * observe- 项是「可以先观察」的依据，会让提示变缓和，不从一条回答里新增。
 */
export function mergeAnswerDeltaScreen(
  base: DiscriminatorScreen | undefined,
  delta: DiscriminatorScreen | undefined,
): DiscriminatorScreen | undefined | "unusable" {
  if (!base && !delta) return undefined;
  if (base?.status !== "checked" || delta?.status !== "checked") return "unusable";
  const present = [...base.present];
  for (const item of delta.present) {
    if (item.conceptId.startsWith("observe-") || present.some((existing) => existing.conceptId === item.conceptId)) continue;
    present.push(item);
  }
  if (present.length > MAX_SCREEN_ITEMS) return "unusable";
  return { ...base, present };
}
