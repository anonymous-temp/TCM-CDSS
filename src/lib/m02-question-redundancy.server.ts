import "server-only";

// parseM02PlanFromContent 就是 m02-question-contract 转出的那一个函数；直接取自定义处，本模块不必连带加载教材表。
import { parseM02PlanFromContent } from "./m02-plan-parse";
import type { M02YoungChildBand } from "./m02-question-contract";
import { m02NarrowCheckMode } from "./m02-call-budget";
import { previouslyAnsweredFollowupQuestion, type FollowupAnswer } from "./followup-conversation";
import { alignQuoteToSource } from "./source-quote-alignment";
import { memoizedSmallTask, parsesAsJson, smallTaskMemoKey } from "./small-task-memo.server";
import { createTextModelClient, getControlledTerminologyModelConfig, textModelRequestTuning } from "./text-model";
import { observeModelTask } from "./cdss-model-task-telemetry";
import { shadowM02RecordCheck, shadowM02SinglePoint } from "./m02-gate-shadow.server";

/**
 * 模型写的追问题出题前再核一次：它要问的内容病历是不是已经写明了（2026-10-17）。
 *
 * 甲方标准病历 4 两次生成都问了一半已知的题（「胃脘部疼痛对冷热的反应及大便性状」，病历写着「大便溏结不调」；
 * 「疼痛的性质与按压反应」，病历写着「以胃脘胀痛为主」），留出例 S078、S079、S128 问的是病历已经写明的内容。
 * 甲方口径：追问不重复病历已写内容才算合格。
 *
 * 为什么用模型：选项与病历的字面重合判不出来——离线 289 道题里，评审判重复的几道与病历的字二元组包含率多为 0～0.4，
 * 与不重复的题混在一起（~/runlogs/deliver1017/qred）。做法与急症筛查题的可答性核对相同（MediQ：只提示「别重复」
 * 不够，要在出题后过滤）：让小模型只判这一件事，并交出病历原文，服务端逐字核对。
 *
 * 边界：
 *  · 模型与兜底题均核重复、题干原话及低龄患儿能否作答；急症类目仍先经 m02-risk-question-answerability；
 *  · 判 answered（病历已写明）或 partly（题干问了几件事、其中一件病历已写明）且每条引文都逐字在病历里，才删这道题，
 *    之后与确定性删题同一条路：计划删空时按「不需要再问」处理（允许 proceed 时直接 proceed，否则出服务端的基本问诊题）；
 *  · 超时、未配置、输出非法都当没有重复（照常出题），失败结果不缓存。
 * 开关：CDSS_M02_QUESTION_REDUNDANCY_CHECK=false 关闭。
 */
const TIMEOUT_MS = (() => {
  const value = Number(process.env.M02_QUESTION_REDUNDANCY_TIMEOUT_MS || 4_000);
  return Number.isFinite(value) && value >= 1_500 && value <= 10_000 ? Math.round(value) : 4_000;
})();
const MAX_RECORD_CHARS = 2_400;

function enabled(): boolean {
  return process.env.CDSS_M02_QUESTION_REDUNDANCY_CHECK !== "false";
}

const compact = (value: string) => value.normalize("NFKC").replace(/\s+/g, "");

const SYSTEM_RULES = [
  "你是追问题与病历的重复核对器。",
  "给你一份门诊病历和一道准备让医生问患者的追问题（题干与各选项）。先判断这道题要问的内容，病历里是不是已经写明了。",
  "- answered：题干要问的内容病历已经写明（包括写明没有、写明相反情况）；或某个选项基本就是病历已经写过的话，医生照病历就能直接选出答案。",
  "- partly：题干同时问了两件以上的事，其中至少一件病历已经写明，另一件没有。",
  "- not_answered：题干要问的内容病历没有写，或只写了与之无关的内容。",
  "注意：病历写了“主症是什么”不等于写了“主症在冷热、按压、时间等方面的特点”；只看题干实际问的那几件事。",
  // 2026-10-17 第四轮复测：病历 5「平时最困扰的是气短自汗，还是食少胃胀」（两组都是病历原话）、病历 9「风团颜色偏鲜红还是淡白」
  //（病历写着红色风团）独立评审判重复，第一版判 not_answered。离线 329 题新增 4 处判 partly，均合理（~/runlogs/deliver1017/qred/v2.json）。
  "以下也算 partly：题干同时问的几项特征里，有一项病历已经写明（如问风团颜色，病历写着红色风团）。",
  // 2026-10-19 甲方病历 5 第 1、3 次生成：「平素最困扰的主要是气短自汗、易感冒，还是食少胃胀、大便稀溏？」两组都是病历原话，
  // 此前这条写成上一句的附带说明（「各选项的表现都写了、只问哪组为主也算 partly」），模型仍按「病历没写哪组为主」判
  // not_answered（离线 3 道题各核 3 次，9/9）。改成单列一类、写明优先于 not_answered：同 9 次全判 partly；
  // 离线 294 道模型题对照见 ~/runlogs/r1018/work/r1019/agentB/r3。
  "主次题：题干只问“哪一组/哪一项为主、更突出、更明显、最困扰”，选项是两组或几组表现。每个选项列的表现病历里都已经写了，就判 partly——病历没写哪一组为主也照样判 partly，这条优先于 not_answered；quotes 给病历里写这些表现的原文。有一个选项的表现病历没写，就按其他规则判。",
  // 2026-10-19 r1019：留出例 S158 问「按压胃脘腹部是拒按还是喜按」，病历写着「无腹痛拒按」；验收集 B 选项「大便酸臭，夹有乳凝块或颗粒」，
  // 病历写着「大便黄色，有颗粒状物」。两题评审都判重复，第一版核对判 not_answered。
  "以下也算 partly：某个选项的表现病历已写明没有（如问“拒按还是喜按”，病历写着“无腹痛拒按”）；某个选项里有一项表现就是病历已写的那件事换了说法（如选项“夹有乳凝块或颗粒”，病历写着“有颗粒状物”）。",
  // 2026-10-19 r1019 第四轮（Claude 评审 B 集）：问诊记录写着「咳嗽时候没有痰」「痰没吐出来过」，模型照问「咳嗽时痰的颜色和质地」，
  // 两个选项都预设有痰（B-IMCS21-test-10327571#11、B-MedDG-train-dialog525#12），评审判问了已写明的事；此前的规则只覆盖「选项被否认」，
  // 没有覆盖「题干问的那个表现本身被否认」。
  "前提已被否认也算 answered：题干问某个表现的颜色、性状、量、程度、时间或诱因，而病历已写明没有这个表现、或它没有出现过（如问“痰的颜色和质地”，病历写着“咳嗽时候没有痰”或“痰没吐出来过”）——病历已经回答了这一问；quotes 给写明没有的原文。",
  "拿不准时判 not_answered。",
  "answered 或 partly 时给出 quotes：病历里写明该内容的原文片段（逐字复制，每条不超过40字，1–3条）和 reason（≤30字）。",
  "previousAnswers 是医生已经作答的问答。根据旧题与答案的对应关系理解‘没有’等简短回答；quotes 只复制医生的回答或病历原文，旧题题干本身不是事实。新问题换一种说法重问了已答的一项，也按 answered 或 partly 判；若问的是不同时间或不同特征，按实际是否已答判断。",
];
const ANCHOR_RULE = "另核对题干中当成病历既有事实来描述的表现。普通指代、正在询问的新表现都不算。若题干把已记录的表现改成改变性质、部位、程度、时间等含义的说法，或凭空当成已发生，stemClaim 逐字复制题干中有问题的最小完整片段（含临床特征，不只写对象名）；否则为 null。拿不准时为 null。";
const PEDIATRIC_RULE = "若提供 youngChild，判断题干是否要求患儿自己表达家长或医生无法观察的感受；neonate 或 infant 时也判断是否要求患儿咳出痰给家长查看。若有，unobservablePoint 逐字复制题干里问到的不可观察内容；否则为 null。家长能观察到的行为、医生可查的体征和危险征象不算。";
const FORMAT_FIELDS = '"verdict":"answered|partly|not_answered","quotes":["…"],"reason":"…","stemClaim":null,"unobservablePoint":null';

/**
 * 第二件事：两个选项在题干所问维度上是否取同一个值（2026-10-19 第八轮，B 集 Claude 评审：「两个选项都写喜热饮」「得温痛减对喜温喜按」
 * 「痰白清稀对痰多色白而稀」）。提示词早就写了「两个选项要在同一维度上取相反的值」，模型照样写出两个都偏温的选项。
 *
 * 为什么放在这一次调用里：这次调用本来就拿到题干和各选项（单问点核对只给题干，选项一变它的结论就变，见下面 SINGLE_POINT_SYSTEM 上方说明与
 * test-r1019-safety-m02 Q3.1），不新增调用。两件事互不相干，提示词写明分别作答；服务端对第二件事的核对是构词式的：
 * 两段原文必须逐字出自对应的选项，且不能一边带否定/转折字而另一边不带（“得温痛减”对“得温不减”是相反，不是同向）。
 * 开关：CDSS_M02_OPTION_OVERLAP_CHECK=false 时只跳过选项同值，重复与题干来源照常核对。
 */
const OPTION_OVERLAP_RULES = [
  "另外还有第二件事，与上面的 verdict 无关，单独作答：看两个选项在题干所问的那个维度上的取值。options 的第一项是选项 A，第二项是选项 B。",
  "- 同一维度同一取值：题干问某一个维度（冷热反应、饮水冷热、痰的颜色质地、疼痛部位…），两个选项在这个维度上写的是同一个取值或同向的取值，同一个患者可以同时符合两个选项。例：问对冷热的反应，两个选项都写“得温痛减”“喜温”（都是喜暖）；问痰的颜色质地，两个选项都写白稀痰、只在量上不同；问想喝热水还是凉水，两个选项都写“喜热饮”。这时 optionValues 给出两段原文：第一段逐字复制自选项 A，第二段逐字复制自选项 B，分别是两个选项在该维度上相同或同向的那一小段（各不超过12字）。",
  "- 不算：两个选项在该维度上取相反或互不相容的值（“得温痛减”对“得温不减、遇热加重”，“恶寒重、无汗”对“发热重、有汗”）；选项各自还带了题干没问的别的特征也不算，只看题干所问的那一个维度。",
  "- 拿不准时 optionValues 给空数组。",
];
function optionOverlapCheckEnabled(): boolean {
  return process.env.CDSS_M02_OPTION_OVERLAP_CHECK !== "false";
}

/** 近来有没有加重题的核对：只在本题（服务端的兜底题）要出之前用，规则与上面同源，另加一条趋势题的判法。 */
const TREND_RULE = "趋势题：题干问某一情况近来有没有加重（选项为“近来加重”“没有加重”）。病历已经写出该情况随时间的变化或走势——逐次的体温或其他读数（先后读数不同、退了又起）、“一直…到现在”、“比之前重/轻”、“反复”、“又…了”——医生照病历就能回答，判 answered，quotes 给写出变化或走势的原文；病历只写了该情况出现过一次或此刻的一个读数、没有先后变化的描述，判 not_answered。";

/** 模型输出 → 这道题是否复述了病历。只有 answered / partly、1–3 条引文且每条都逐字在病历里时为 true。 */
export function recordRepeatsQuestion(content: unknown, recordText: string): boolean {
  if (typeof content !== "string" || !content.trim()) return false;
  let parsed: unknown;
  try { parsed = JSON.parse(content); } catch { return false; }
  if (!parsed || typeof parsed !== "object") return false;
  const { verdict, quotes } = parsed as { verdict?: unknown; quotes?: unknown };
  if (verdict !== "answered" && verdict !== "partly") return false;
  if (!Array.isArray(quotes) || quotes.length === 0 || quotes.length > 3) return false;
  const record = compact(recordText);
  return quotes.every((quote) => {
    const text = typeof quote === "string" ? compact(quote) : "";
    return text.length >= 2 && text.length <= 60 && record.includes(text);
  });
}

/**
 * 一道题两个选项在题干所问维度上是否同值（OPTION_OVERLAP_RULES 的第二件事）。optionValues 恰好两段、各 2–16 字、第一段逐字出自选项 A、
 * 第二段逐字出自选项 B，且不是“一边带否定/转折字、另一边不带”（得温痛减对得温不减是相反，不是同向）时为 true。
 * 否定/转折字是构词式的有限闭集（不、无、没、未、非、反），只用来挡误判，不用来判断同值。
 */
const OPPOSITION_CHARS = /[不无没未非反]/u;
export function optionsTakeSameValue(content: unknown, options: readonly string[]): boolean {
  if (typeof content !== "string" || !content.trim() || options.length !== 2) return false;
  let parsed: unknown;
  try { parsed = JSON.parse(content); } catch { return false; }
  if (!parsed || typeof parsed !== "object") return false;
  const values = (parsed as { optionValues?: unknown }).optionValues;
  if (!Array.isArray(values) || values.length !== 2) return false;
  const [first, second] = values.map((value) => typeof value === "string" ? compact(value) : "");
  if (first.length < 2 || second.length < 2 || first.length > 16 || second.length > 16) return false;
  if (!compact(options[0]).includes(first) || !compact(options[1]).includes(second)) return false;
  return OPPOSITION_CHARS.test(first) === OPPOSITION_CHARS.test(second);
}

/** compound 只在合并发送时由这次调用作答（见 MERGED_SINGLE_POINT_INTRO）；分开发时恒为 false，单问点另有自己的调用。 */
type RecordCheck = { repeats: boolean; optionsOverlap: boolean; unsuitableStem: boolean; compound: boolean };
const NO_RECORD_ISSUE: RecordCheck = { repeats: false, optionsOverlap: false, unsuitableStem: false, compound: false };

type NarrowCheckContext = {
  previousAnswers?: readonly FollowupAnswer[];
  youngChild?: M02YoungChildBand;
  trendQuestion?: string;
};

export function questionStemFailsGrounding(output: string, stem: string, recordText: string, youngChild?: M02YoungChildBand): boolean {
  let result: { stemClaim?: unknown; unobservablePoint?: unknown } | null;
  try { result = JSON.parse(output); } catch { return false; }
  if (!result || typeof result !== "object") return false;
  const stemSpan = (value: unknown): value is string =>
    typeof value === "string" && value.length >= 2 && value.length <= 80 && stem.includes(value);
  return (stemSpan(result.stemClaim) && !alignQuoteToSource(result.stemClaim, recordText, { minNormalizedChars: 2 })) ||
    (Boolean(youngChild) && stemSpan(result.unobservablePoint));
}

async function questionRecordCheck(
  input: { recordText: string; question: string; options: string[]; context?: NarrowCheckContext; serverOwned?: boolean; stemPoint?: boolean },
  signal?: AbortSignal,
  mode: "question" | "trend" = "question",
): Promise<RecordCheck> {
  const config = getControlledTerminologyModelConfig();
  if (!config.configured) return NO_RECORD_ISSUE;
  const recordText = input.recordText.slice(0, MAX_RECORD_CHARS);
  if (!recordText.trim() || !input.question.trim()) return NO_RECORD_ISSUE;
  // 问答单独传递，避免被长病历截断。答复可以作逐字证据，旧题本身不可以。
  const previousAnswers = (input.context?.previousAnswers || []).slice(-5)
    .map(({ question, answer }) => ({ question: question.slice(0, 240), answer: answer.slice(0, 480) }));
  const youngChild = input.context?.youngChild;
  const evidenceText = [recordText, ...previousAnswers.map(({ answer }) => answer)].join("\n");
  const withOptionCheck = mode === "question" && !input.serverOwned && optionOverlapCheckEnabled() && input.options.length === 2;
  // 合并发送：单问点随这次调用作答。哪些题带这一项由调用方定（recordCheckFindings：服务端自有题不带，与分开发相同）；
  // 不带时这次请求与分开发的重复核对逐字节一致。
  const withStemPoint = input.stemPoint === true;
  const task = withStemPoint ? "m02_question_narrow_merged" : mode === "trend" ? "m02_priority_trend" : "m02_question_redundancy";
  const messages = [
    { role: "system" as const, content: [
      ...SYSTEM_RULES,
      ...(mode === "trend" ? [TREND_RULE] : []),
      ...(withOptionCheck ? OPTION_OVERLAP_RULES : []),
      ANCHOR_RULE,
      ...(youngChild ? [PEDIATRIC_RULE] : []),
      ...(withStemPoint ? [MERGED_SINGLE_POINT_INTRO, ...SINGLE_POINT_RULES] : []),
      `只输出 JSON：{${FORMAT_FIELDS}${withOptionCheck ? ',"optionValues":[]' : ""}${withStemPoint ? MERGED_SINGLE_POINT_FORMAT : ""}}`,
    ].join("\n") },
    { role: "user" as const, content: JSON.stringify({
      record: recordText,
      ...(previousAnswers.length ? { previousAnswers } : {}),
      youngChild,
      question: input.question,
      options: input.options,
    }) },
  ];
  return memoizedSmallTask<RecordCheck>(task, smallTaskMemoKey([config.model, messages]), async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await observeModelTask({ task, stage: "question", model: config.model }, () => createTextModelClient(config).chat.completions.create({
        model: config.model,
        temperature: 0,
        // 合并发送时加上单问点单独调用原有的输出额度（SINGLE_POINT_MAX_TOKENS），两项的输出都写得下。
        max_tokens: (withOptionCheck ? 340 : 280) + (withStemPoint ? SINGLE_POINT_MAX_TOKENS : 0),
        stream: false,
        response_format: { type: "json_object" },
        ...textModelRequestTuning(config.model, { reasoningEffort: "low", thinkingEnabled: false }),
        messages,
      }, { signal: controller.signal }));
      const content = response.choices[0]?.message?.content;
      // m02_redundancy_gate（第一一六轮，只做影子）：同一道题另问决策模型，现行结论照用。
      if (mode === "question") {
        shadowM02RecordCheck(content, recordRepeatsQuestion(content, evidenceText), {
          recordText, previousAnswers, question: input.question, options: input.options,
        });
        if (withStemPoint) shadowM02SinglePoint(input.question, content, mergedOutputAsksTwoThings(content, input.question));
      }
      return {
        value: {
          repeats: recordRepeatsQuestion(content, evidenceText),
          unsuitableStem: typeof content === "string" && questionStemFailsGrounding(content, input.question, evidenceText, youngChild),
          optionsOverlap: withOptionCheck && optionsTakeSameValue(content, input.options),
          compound: withStemPoint && mergedOutputAsksTwoThings(content, input.question),
        },
        cacheable: parsesAsJson(content),
      };
    } catch {
      return { value: NO_RECORD_ISSUE, cacheable: false };
    } finally {
      clearTimeout(timer);
    }
  }, NO_RECORD_ISSUE, signal);
}

/**
 * 「近来有没有加重」这道服务端兜底题要出之前：病历是不是已经写出这一情况的变化（第八轮）。已写出（verdict answered/partly 且引文逐字）就不出，
 * 路由把结论写进 m02PriorityTrendAnswered，兜底顺序接着往下走。超时、未配置、输出非法都当没写（照常出题）。
 */
export async function priorityTrendAnsweredByRecord(
  trend: { question: string; options: readonly string[] },
  recordText: string,
  signal?: AbortSignal,
): Promise<boolean> {
  if (!enabled() || signal?.aborted) return false;
  return (await questionRecordCheck({ recordText, question: trend.question, options: [...trend.options] }, signal, "trend")).repeats;
}

type RecordCheckFindings = { repeating: string[]; overlapping: string[]; unsuitable: string[]; compound: string[] };

/** 一轮最多核两题；给了题号时只核那几道。 */
function questionsToCheck<T extends { id: string }>(questions: readonly T[], onlyIds?: readonly string[]): T[] {
  const first = questions.slice(0, 2);
  return onlyIds ? first.filter((question) => onlyIds.includes(question.id)) : first;
}

/**
 * 逐题的病历核对。withStemPoint（合并发送）时，模型写的题在同一次调用里一并判单问点，结果进 compound；
 * 不带时 compound 恒为空，与此前的 questionIdsFailingRecordCheck 一致。
 */
async function recordCheckFindings(
  content: string,
  recordText: string,
  serverOwnedText: string,
  signal: AbortSignal | undefined,
  context: NarrowCheckContext | undefined,
  withStemPoint: boolean,
  onlyIds?: readonly string[],
): Promise<RecordCheckFindings> {
  const none: RecordCheckFindings = { repeating: [], overlapping: [], unsuitable: [], compound: [] };
  if (signal?.aborted) return none;
  const plan = parseM02PlanFromContent(content);
  if (!plan || plan.decision !== "ask") return none;
  const owned = compact(serverOwnedText);
  const checks = await Promise.all(questionsToCheck(plan.questions, onlyIds).map(async (question) => {
    if (previouslyAnsweredFollowupQuestion(question.question, context?.previousAnswers || [])) {
      return { id: question.id, ...NO_RECORD_ISSUE, repeats: true };
    }
    if (!enabled()) return { id: question.id, ...NO_RECORD_ISSUE };
    const options = question.options.filter((option) => option.kind === "clinical_fact").map((option) => option.answer);
    const serverOwned = owned.includes(compact(question.question));
    const stemPoint = withStemPoint && !serverOwned;
    // 没有病历可核时病历核对不发请求；这道题只剩单问点一项，照单独调用发（与分开发相同，不丢这一项）。
    if (stemPoint && !recordText.slice(0, MAX_RECORD_CHARS).trim()) {
      return { id: question.id, ...NO_RECORD_ISSUE, compound: await questionStemAsksTwoThings({ question: question.question }, signal) };
    }
    const check = await questionRecordCheck({
      recordText, question: question.question, options, context, serverOwned, stemPoint,
    }, signal, question.question === context?.trendQuestion ? "trend" : "question");
    return { id: question.id, ...check };
  }));
  return {
    repeating: checks.filter((check) => check.repeats).map((check) => check.id),
    overlapping: checks.filter((check) => check.optionsOverlap).map((check) => check.id),
    unsuitable: checks.filter((check) => check.unsuitableStem).map((check) => check.id),
    compound: checks.filter((check) => check.compound).map((check) => check.id),
  };
}

/** 服务端题同样核对重复与题干来源，预置选项免做同值核对。 */
export async function questionIdsFailingRecordCheck(
  content: string,
  recordText: string,
  serverOwnedText: string,
  signal?: AbortSignal,
  context?: NarrowCheckContext,
  onlyIds?: readonly string[],
): Promise<{ repeating: string[]; overlapping: string[]; unsuitable: string[] }> {
  const { repeating, overlapping, unsuitable } = await recordCheckFindings(content, recordText, serverOwnedText, signal, context, false, onlyIds);
  return { repeating, overlapping, unsuitable };
}

/**
 * 模型写的追问题是不是在一个问句里问了两件事（2026-10-18）。
 *
 * 逐模块验收的问诊集（B，335 例）里，独立评审判不合格的 66 道题里 40 道是「题干问了两件事」：「宝宝目前的精神反应和吃奶情况」
 * 「流的鼻涕和咳出的痰是什么性状」「舌象与脉象更接近哪一组」。提示词早就写了「题干只问一件事」，模型照样并问。
 * 做法与上面的重复核对相同：小模型只判这一件事，并交出题干里两个问点的原文，服务端逐字核对；判 compound 的题删掉，
 * 走同一条收口（病历已足以辨证时 proceed，否则出服务端的单问点题）。
 * 「要分别回答两样东西」才算两件事；问有没有一组表现（「是否伴有气短、自汗」）是一个问点。第一版按「连着两个症状」判，
 * 在甲方标准病例上把这类成组有无题也删了（三次生成 30 道里 6 道变成 proceed，而独立评审原本判这些题合格）。
 * 离线（~/runlogs/r1018/qcompound，v3）：B 集 323 道模型题里，评审判「两件事」的 40 道抓到 23 道，评审判合格的题误判 6 道；
 * 甲方 10 例×3 与留出 32 的 42 道模型题只标出 2 道「舌象与脉象表现如何」。
 * 同一症状的几个特征、在几组表现里选一组、危险信号筛查题都算一个问点。超时、未配置、输出非法都当一个问点（照常出题）。
 * 开关：CDSS_M02_QUESTION_SINGLE_POINT_CHECK=false 关闭。
 */
// 2026-10-19 r1019：去掉了 single 一侧的「更接近下面哪一种？」示例——它与 compound 一侧的「舌象与脉象更接近哪一组」互相矛盾，
// 同一题干「舌象与脉象更接近下列哪一组？」8 次里判 compound 3 次、single 5 次（结论随选项变）。核对现在只看题干（不再给选项）。
// 判据是「几个对象」，不是「几个词」：同一个症状或排出物的几项特征（大便的气味和性状、排便时的感觉）是一个问点。
// 离线探针（~/runlogs/r1018/work/r1019/agentB/qprobe）：只给题干、未写这条时，「大便的气味和性状更接近哪一种」7 次被判 compound；
// 题干自己列两组证候表现让选一组的（「胃脘怕冷喜温，还是口苦胸胁胀满」、甲方病例 5「气短自汗易感冒，还是食少胃胀便溏」）也算一个问点（项目负责人口径）。
// 判据正文只有这一份：单独调用（SINGLE_POINT_SYSTEM）与合并发送（MERGED_SINGLE_POINT_INTRO 之后）共用，改这里两边同时变。
const SINGLE_POINT_RULES = [
  "对象指一个症状、一种排出物、一处病变、一项诊察（舌象、脉象、指纹）或全身状况（寒热、精神、饮食、喂养、体质）。",
  "- compound：题干里有两个不同的对象要分别描述，一个答案说不清（如“精神反应和吃奶情况如何”“鼻涕和痰是什么性状”“舌象与脉象更接近哪一组”“涕液性状与全身寒热表现更接近哪一种”“口渴和大便情况怎样”“黄疸的色泽与伴随表现”“痰的性状与寒热表现”“误服的物质和现在有没有不适”“大便气味与喂养方式”“平时是否怕冷、吃凉的东西后胃痛会不会加重”“大便的气味和排便时肛门的感觉”“咳嗽的力度和痰量”）。",
  "- single：题干只有一个对象，一个回答就能答完。包括：同一个对象的几项特征（如“痰的颜色和性状”“大便的气味和性状更接近哪一种”“大便的颜色和性状”“疼痛的部位和性质”“疼痛对冷热和按压的反应”“发热的最高温度和持续时间”“白点的形态和分布”）；同一项诊察的几个部分（如“舌质与舌苔”“口渴和饮水情况”）；问有没有几项表现中的任一项或这一组表现（如“是否伴有气短、自汗”“有无发热、怕风等外感表现”“是否加重并伴发热或出血”）；同一个对象的两种情况选一种（如“发热时是恶寒重、无汗，还是发热重、有汗？”“风团遇热加重还是遇冷加重？”）；题干自己列出两组表现、问更接近哪一组或以哪一组为主——每组是同一证型的几项表现，即使涉及不同部位也算一个问点（如“胃脘部怕冷、喜温喜按，还是口苦、胸胁胀满？”“最困扰的是气短自汗、易感冒，还是食少胃胀、便溏？”）。",
  // 2026-10-19 第八轮：「大便的气味与排便时肛门的感觉」（气味是大便的特征，肛门的感觉是另一处的局部感觉）、「咳嗽的力度和痰量」（咳嗽与痰）是两个对象，
  // 评审判两件事并问（B-MedDG-train-dialog12891#1、3787#12、5482#8、9320#3 共 4 例）。判据仍是对象数，不是词数。
  "对象数的判法：同一个排出物或症状本身的几项特征（颜色、气味、性状、量）是一个对象；一个排出物与另一处的局部感觉（大便气味与肛门的感觉）、两个不同的症状（咳嗽的力度与痰量）是两个对象。",
  "拿不准时判 single。",
  "compound 时给出 points：题干里那两样东西各自的原文片段（逐字复制题干，各不超过12字）。",
];
const SINGLE_POINT_SYSTEM = [
  "你是追问题题干的核对器，不负责评价这道题问得好不好。只判断一件事：这道题的题干是不是要患者分别回答两个不同对象的情况。",
  ...SINGLE_POINT_RULES,
  "只输出 JSON：{\"verdict\":\"compound|single\",\"points\":[\"…\",\"…\"]}",
].join("\n");
const SINGLE_POINT_MAX_TOKENS = 120;

/**
 * 合并发送（重做 G7，开关见 m02-call-budget.ts 的 m02NarrowCheckMode）：模型写的题原本各发一次重复核对与单问点核对，
 * 合并后单问点作为重复核对那次调用里的又一件事作答——与「选项同值」当初并进这次调用的做法相同（见 OPTION_OVERLAP_RULES 上方说明）。
 * 不变：判据正文（SINGLE_POINT_RULES）、服务端核对（questionAsksTwoThings：compound、恰好两段、各自逐字在题干里、互不包含）。
 * 变的：结论字段叫 stemVerdict（verdict 已归重复核对）；模型在这次调用里看得到选项与病历。单独调用当初只给题干，是因为给了选项
 * 同一题干的结论会变（见 SINGLE_POINT_RULES 上方说明），所以这里写明这一项只看题干，并把它排在全部规则与全部输出字段之后：
 * 前面各项（重复、题干原话、选项同值）写的时候不以它的结论为前提（主次题要先判 partly，不能被「一个问点」带偏）。
 * 提示词毕竟多了一段：单问点与前面各项的结论和分开发时是否一致，都未经真实模型对照（本机不调模型），见 m02-call-budget.ts。
 */
const MERGED_SINGLE_POINT_INTRO = "另外还有一件事，与上面各项无关，单独作答，结论写在 stemVerdict（compound 或 single）：只看 question 这一句题干，判断它是不是要患者分别回答两个不同对象的情况。这一项不看 options 和 record，同一句题干配什么选项结论都一样。";
const MERGED_SINGLE_POINT_FORMAT = ',"stemVerdict":"compound|single","points":[]';

function singlePointCheckEnabled(): boolean {
  return process.env.CDSS_M02_QUESTION_SINGLE_POINT_CHECK !== "false";
}

/** 模型输出 → 题干是否并问两件事。只有 compound、恰好两条 points、各自逐字在题干里且互不包含时为 true。 */
export function questionAsksTwoThings(content: unknown, stem: string): boolean {
  if (typeof content !== "string" || !content.trim()) return false;
  let parsed: unknown;
  try { parsed = JSON.parse(content); } catch { return false; }
  if (!parsed || typeof parsed !== "object") return false;
  const { verdict, points } = parsed as { verdict?: unknown; points?: unknown };
  if (verdict !== "compound" || !Array.isArray(points) || points.length !== 2) return false;
  const text = compact(stem);
  const [first, second] = points.map((point) => typeof point === "string" ? compact(point) : "");
  if (!first || !second || first.length > 16 || second.length > 16) return false;
  if (!text.includes(first) || !text.includes(second)) return false;
  return !first.includes(second) && !second.includes(first);
}

/**
 * 合并发送的输出 → 题干是否并问两件事。只把 stemVerdict / points 两个字段换回单独调用的输出形状，判据仍是 questionAsksTwoThings 那一份；
 * 输出不是 JSON、缺这两个字段、或把结论写进了别的字段，都按一个问点处理（照常出题）。
 */
export function mergedOutputAsksTwoThings(content: unknown, stem: string): boolean {
  if (typeof content !== "string" || !content.trim()) return false;
  let parsed: unknown;
  try { parsed = JSON.parse(content); } catch { return false; }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
  const { stemVerdict, points } = parsed as { stemVerdict?: unknown; points?: unknown };
  return questionAsksTwoThings(JSON.stringify({ verdict: stemVerdict, points }), stem);
}

async function questionStemAsksTwoThings(
  input: { question: string },
  signal?: AbortSignal,
): Promise<boolean> {
  const config = getControlledTerminologyModelConfig();
  if (!config.configured || !input.question.trim()) return false;
  // 只给题干：问点数是题干的事，给了选项，同一题干的结论会随选项变（见 SINGLE_POINT_SYSTEM 上方说明）。
  const messages = [
    { role: "system" as const, content: SINGLE_POINT_SYSTEM },
    { role: "user" as const, content: JSON.stringify({ question: input.question }) },
  ];
  return memoizedSmallTask<boolean>("m02_question_single_point", smallTaskMemoKey([config.model, messages]), async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await observeModelTask({ task: "m02_question_single_point", stage: "question", model: config.model }, () => createTextModelClient(config).chat.completions.create({
        model: config.model,
        temperature: 0,
        max_tokens: SINGLE_POINT_MAX_TOKENS,
        stream: false,
        response_format: { type: "json_object" },
        ...textModelRequestTuning(config.model, { reasoningEffort: "low", thinkingEnabled: false }),
        messages,
      }, { signal: controller.signal }));
      const content = response.choices[0]?.message?.content;
      const compound = questionAsksTwoThings(content, input.question);
      shadowM02SinglePoint(input.question, content, compound);
      return { value: compound, cacheable: parsesAsJson(content) };
    } catch {
      return { value: false, cacheable: false };
    } finally {
      clearTimeout(timer);
    }
  }, false, signal);
}

/**
 * 出题前要删的题：复述病历、改写已有表现或问了患儿无法报告的感受，以及并问两件事。
 * 分开发（缺省）：两项核对各发一次、并行跑。合并发送（CDSS_M02_NARROW_CHECKS=merged）：模型写的题两项同一次调用作答，
 * 每道题少一次调用；任一项的开关关着时没有可合并的，走分开发的原路径。
 * serverOwnedText 是服务端自有题的全文，只免单问点与选项同值核对。
 */
export async function questionIdsFailingNarrowChecks(
  content: string,
  recordText: string,
  serverOwnedText: string,
  signal?: AbortSignal,
  context?: NarrowCheckContext,
  onlyIds?: readonly string[],
): Promise<string[]> {
  if (signal?.aborted) return [];
  const plan = parseM02PlanFromContent(content);
  if (!plan || plan.decision !== "ask") return [];
  if (m02NarrowCheckMode() === "merged" && enabled() && singlePointCheckEnabled()) {
    const merged = await recordCheckFindings(content, recordText, serverOwnedText, signal, context, true, onlyIds);
    return [...new Set([...merged.repeating, ...merged.overlapping, ...merged.unsuitable, ...merged.compound])];
  }
  const owned = compact(serverOwnedText);
  const compoundIds = singlePointCheckEnabled()
    ? Promise.all(questionsToCheck(plan.questions, onlyIds).map(async (question) => {
      const stem = compact(question.question);
      if (!stem || owned.includes(stem) || previouslyAnsweredFollowupQuestion(question.question, context?.previousAnswers || [])) return undefined;
      return await questionStemAsksTwoThings({ question: question.question }, signal) ? question.id : undefined;
    }))
    : Promise.resolve([]);
  const [recordCheck, compound] = await Promise.all([
    questionIdsFailingRecordCheck(content, recordText, serverOwnedText, signal, context, onlyIds),
    compoundIds,
  ]);
  return [...new Set([...recordCheck.repeating, ...recordCheck.overlapping, ...recordCheck.unsuitable, ...compound.filter((id): id is string => typeof id === "string")])];
}

/**
 * 只核会交付的题（第一一五轮）：一轮只交付一题，备用题原先也各核一遍、白花模型调用。
 * 按交付顺序一题一题核，这一题被核掉才轮到下一题；返回应删的题号（与全部核对时交付的题相同）。
 * deliveredStem(removed) 给出删掉 removed 之后会交付的题干（不交付模型题时返回 undefined，此时不核）。
 */
export async function questionIdsFailingNarrowChecksInDeliveryOrder(
  content: string,
  deliveredStem: (removed: readonly string[]) => string | undefined,
  recordText: string,
  serverOwnedText: string,
  signal?: AbortSignal,
  context?: NarrowCheckContext,
): Promise<string[]> {
  const plan = parseM02PlanFromContent(content);
  if (signal?.aborted || !plan || plan.decision !== "ask") return [];
  const removed: string[] = [];
  for (let turn = 0; turn < plan.questions.length && !signal?.aborted; turn += 1) {
    const stem = deliveredStem(removed);
    const next = stem === undefined ? undefined : plan.questions.find((question) => !removed.includes(question.id) && question.question === stem);
    if (!next) break;
    const failed = await questionIdsFailingNarrowChecks(content, recordText, serverOwnedText, signal, context, [next.id]);
    if (!failed.includes(next.id)) break;
    removed.push(next.id);
  }
  return removed;
}
