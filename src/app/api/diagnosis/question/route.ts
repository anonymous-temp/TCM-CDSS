import { recallLineageQuestionHints } from "@/lib/lineage-entry-pick.server";
import { setModelCallMemoRecordRef } from "@/lib/model-call-memo.server";
import { callDiagnosisStream, sampleQuestionPlanOnce } from "@/lib/diagnosis-api";
import { buildQuestionPrompt } from "@/lib/diagnosis-prompts";
import {
  buildCaseAwareQuestionFallback,
  enforceM02UnansweredAxes,
  ensureQuestionStructuredEnvelope,
  m02ClinicalFactsFootprint,
  m02FallbackYoungChildBand,
  m02PriorityEvaluationQuestion,
  m02NarrowCheckRecordText,
  m02PossibleRiskQuestion,
  m02PriorityTrendQuestion,
  m02ProceedPlanContent,
  m02ProceedWhenSettled,
  parseM02PlanFromContent,
  redFlagDispositionQuestion,
  removeM02PlanQuestions,
  splitTonguePulseQuestions,
  withM02Completeness,
} from "@/lib/m02-question-contract";
import { riskCategoryRecordStatus } from "@/lib/m02-risk-question-answerability.server";
import { questionIdsFailingNarrowChecks, questionIdsFailingNarrowChecksInDeliveryOrder } from "@/lib/m02-question-redundancy.server";
import { readCustomerBoundCaseStateRequest } from "@/lib/diagnosis-request";
import { followupConversationView } from "@/lib/followup-conversation";
import type { CaseState } from "@/lib/diagnosis-types";
import { deriveOperationalCompleteness, markdownNdjsonResponse, sanitizeCaseStateForModel, trustedInputText, evaluateSafetyGate } from "@/lib/diagnosis-safety";
import { excludeIncompleteScreenFromReuse, maybeAttachClinicalFactsBackstop } from "@/lib/clinical-facts-runtime";
import { deferStageReuseDecision } from "@/lib/stage-generation-outcome.server";
import { reviewM02QuestionPlan } from "@/lib/m02-question-review.server";
import { prefetchDiagnoseInputs } from "@/lib/stage-prefetch.server";
import { precomputeNoAnswerPath } from "@/lib/no-answer-precompute.server";
import { coalesceStageResponse, stageRequestFingerprint, regenerateFreshRequested } from "@/lib/stage-result-coalescing.server";
import { withClinicalResponseArchive } from "@/lib/request-archive.server";
import { m02ConsensusMode, m02EagerFallbackPlans, m02FallbackReviewMode } from "@/lib/m02-call-budget";
import { rememberIssuedFollowupQuestions, withoutPriorFollowupQuestions } from "@/lib/case-followup-memory.server";
import { tapFinalStageContent } from "@/lib/stage-prefetch.server";
import { decisionRole } from "@/lib/decision-shadow.server";
import { askM02Visit, m02EarlyReleaseBlock, m02QuestionPickObserved, m02VisitAllowsRelease, shadowM02Pick, shadowM02Visit, type M02PickedPlan, type M02VisitAnswer } from "@/lib/m02-decision.server";

async function handlePost(req: Request) {
  const startedAt = Date.now();
  const parsed = await readCustomerBoundCaseStateRequest(req);
  if (!parsed.ok) return parsed.response;
  if (!(parsed.caseState.chiefComplaint || parsed.caseState.hisRecord?.fields.zhushu || "").trim()) {
    return Response.json({ error: "请先填写主诉，再生成本轮关键追问。" }, { status: 422 });
  }
  if (parsed.caseState.phase !== "question") {
    return Response.json({ error: "当前流程不在追问阶段，请从现有阶段继续。" }, { status: 409 });
  }
  if (parsed.caseState.questionRounds >= parsed.caseState.maxQuestionRounds) {
    const completed = followupConversationView(parsed.caseState.conversation).answers.length > 0 ||
      parsed.caseState.questionOutcome === "skipped";
    if (completed && m02ProceedWhenSettled()) {
      const urgent = evaluateSafetyGate(parsed.caseState).status === "red_flag";
      return markdownNdjsonResponse(withM02Completeness(
        ensureQuestionStructuredEnvelope(m02ProceedPlanContent(urgent
          ? "已识别急危重情况，应先按急症处置，本轮不再追问。"
          : "本轮追问已结束，请按已提供信息进入辨病辨证。")),
        deriveOperationalCompleteness(parsed.caseState),
      ));
    }
    return Response.json({ error: "本轮追问已结束，请按已提供信息进入辨病辨证。" }, { status: 409 });
  }
  // 同一病例此前推理时已问过题、医生跳过、病历也没改（第一〇八轮，case-followup-memory.server.ts）：不再出题，直接进入辨证。
  // 「不回答」的预先计算照常发起：病历与第一次相同，辨证、开方并入或复用第一次的结果。
  // 问过的题已经答过、调用方却带 questionRounds: 0 再来追问（第一一六轮）：这一轮追问同样已经走完，不再调两次出题模型。
  const prior = parsed.caseState.priorFollowupQuestions;
  const answered = followupConversationView(parsed.caseState.conversation).answers.length > 0;
  if (prior && (prior.answeredBefore || (prior.recordUnchanged && !answered)) && m02ProceedWhenSettled()) {
    precomputeNoAnswerPath(req, parsed.caseState);
    console.info("[tcm-cdss:telemetry] followup_memory_proceed", { priorQuestions: prior.stems.length, ...(prior.answeredBefore ? { answered: true } : {}) });
    return markdownNdjsonResponse(withM02Completeness(
      ensureQuestionStructuredEnvelope(m02ProceedPlanContent(!prior.answeredBefore
        ? "本病例此前推理时已追问过，病历未改，本轮不再重复追问，请按已有信息进入辨病辨证。"
        : evaluateSafetyGate(parsed.caseState).status === "red_flag"
          ? "已识别急危重情况，应先按急症处置，本轮不再追问。"
          : "本轮追问已结束，请按已提供信息进入辨病辨证。")),
      deriveOperationalCompleteness(parsed.caseState),
    ));
  }
  // 预取 M03 两半开跑前的四样输入（EviMed 检索、方名召回改写、否定增补、证候重排；见
  // stage-prefetch.server.ts）。它们只取病例字段；外部接口直调时 M03 的病例通常与此刻相同，
  // 命中缓存即省掉 M03 前置的串行等待（线上约 3.8s）。病例随后被改写只是未命中；失败静默。
  prefetchDiagnoseInputs(parsed.caseState);
  // 出题的同时按「不回答」把辨证、开方先算出来：医生跳过追问时后两步直接取现成结果（no-answer-precompute.server.ts）。
  precomputeNoAnswerPath(req, parsed.caseState);
  // 同一份病历只出一次题（2026-10-21，「同样的输入两次推理的结果要一样」）：与 M03/M04 同一套复用
  //（stage-result-coalescing.server.ts：同租户、同病历内容、同版本同模型，进行中合流、完成后回放、加密落盘 30 天）。
  // 温度 0 也不保证逐字相同——实测甲方 10 例 + 留出 32 例两次独立出题只有 22/42 相同；题不同，医生的回答就不同，
  // 后面的诊断随之改变。上游故障时的服务端兜底题不存，下次照常重出。显式重抽：x-cdss-regenerate: force 或 ?regenerate=force。
  const regenerate = regenerateFreshRequested(req);
  const degradedContents = new Set<string>();
  // 发版后为什么重抽：登记本次病历输入身份（model-call-memo.server.ts）。
  setModelCallMemoRecordRef("question", parsed.caseState);
  const response = await coalesceStageResponse({
    stage: "question",
    key: stageRequestFingerprint("question", parsed.customer, parsed.caseState),
    bypass: regenerate,
    compute: (signal) => computeQuestion(parsed.caseState, startedAt, signal, degradedContents),
    cacheable: (content) => !degradedContents.has(content.trim()),
  });
  // 记下这一次实际交付的题（答过或跳过都算问过）：同一病例再推理时不再出同一题。只对接口调用方（followupMemory 只为它们生成）。
  const memoryRef = parsed.followupMemory;
  return memoryRef ? tapFinalStageContent(response, (content) => {
    const plan = parseM02PlanFromContent(content);
    if (plan?.decision === "ask") void rememberIssuedFollowupQuestions(memoryRef, plan.questions.map((question) => question.question));
  }) : response;
}

async function computeQuestion(
  inputCaseState: CaseState,
  startedAt: number,
  requestSignal: AbortSignal,
  degradedContents: Set<string>,
): Promise<Response> {
  // 事实抽取与出题并行（2026-09-27）。外部接口按 collect → question 直调时，事实层抽取
  // （qwen3.8-max，冷启动实测 6.6s）此前必须先做完才开始出题（3.4s），M02 整段约 10s。
  // M02 只经 m02ClinicalFactsFootprint 读取事实层；先用「无事实」病例发出题，事实回来后
  // 指纹为空（绝大多数门诊病例）就采用先发结果，否则丢弃并按事实重出——结果与串行逐字等价。
  // 事实已在客户端快照或服务端缓存里时（浏览器流程先走 red-flags），走原串行路径。
  //
  // 2026-10-20 起不等整份事实：抽取改为流式，红旗段（disposition + redFlags）一写完就拿来比指纹
  //（clinical-facts.earlyClinicalFactsFromPartial；M02 只读这两段，后面的 affirmedSymptoms、encounterScope 不进闸门也不进指纹）。
  // 线上实测红旗段写完中位 3.4s、整份 5.4s（P90 5.2s 对 7.6s）。整份照旧写完、签名、入服务端缓存，供 red-flags 与「不回答」预计算合流。
  // 抽取不绑本请求的中止信号：它是后续各阶段共用的计算（与 stage-prefetch 同一原则），M02 先返回也不能把它掐掉。
  let resolveEarlyFacts: (state: CaseState) => void = () => undefined;
  const earlyFacts = new Promise<CaseState>((resolve) => { resolveEarlyFacts = resolve; });
  // CDSS_M02_EARLY_FACTS=false 回到等整份事实（回退开关；抽取仍不绑本请求的中止信号）。
  const factsReady = maybeAttachClinicalFactsBackstop(inputCaseState, undefined, undefined, {
    onEarlyRedFlags: process.env.CDSS_M02_EARLY_FACTS === "false" ? undefined : (state) => resolveEarlyFacts(state),
  });
  factsReady.catch(() => undefined);
  // 抽取没做完时这次的题不复用。用早到红旗段先出题时整份结果还没回来，所以挂在整份结果上、收尾时再定。
  deferStageReuseDecision(factsReady.then((state) => excludeIncompleteScreenFromReuse("question", state), () => undefined));
  const settled = await Promise.race([
    factsReady,
    new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 30)),
  ]);
  if (settled) return questionStageResponse(settled, requestSignal, degradedContents);
  const factFreeState: CaseState = { ...inputCaseState, clinicalFacts: undefined };
  const speculativeController = new AbortController();
  const speculative = questionStageResponse(
    factFreeState,
    AbortSignal.any([requestSignal, speculativeController.signal]),
    degradedContents,
  );
  const discardSpeculative = () => {
    speculativeController.abort();
    void speculative.then((response) => response.body?.cancel().catch(() => undefined)).catch(() => undefined);
  };
  let caseState: CaseState;
  let factsSource: "early" | "full" = "full";
  const factsArrival = Promise.race([factsReady, earlyFacts.then((state) => {
    factsSource = "early";
    return state;
  })]);
  // m02_early_release（第一一六轮，缺省 off）：过两道门（确定性闸门干净＋决策模型归类为稳定慢病或轻症）才不等事实层红旗段，
  // 其余一律走下面的原路。见 m02-decision.server.ts。
  const releaseRole = decisionRole("m02_early_release");
  let released: M02VisitAnswer | undefined;
  try {
    const gateBlock = releaseRole === "on" ? m02EarlyReleaseBlock(factFreeState) : undefined;
    if (releaseRole === "on" && !gateBlock) {
      const release = askM02Visit(factFreeState, requestSignal).then((answer) => {
        if (!m02VisitAllowsRelease(answer)) return new Promise<never>(() => undefined);
        released = answer;
        return undefined;
      });
      const arrived = await Promise.race([factsArrival, release]);
      if (arrived === undefined) {
        console.info("[tcm-cdss:telemetry] m02_early_release", { released: true, ...released, waitMs: Date.now() - startedAt });
        // 事实层回来后只记一笔：按原规则本来会不会采用先发的题（量放行的误放率）。交付已定，不改。
        void factsArrival.then((state) => console.info("[tcm-cdss:telemetry] m02_early_release_check", {
          footprintSame: m02ClinicalFactsFootprint(state) === m02ClinicalFactsFootprint(factFreeState),
          redFlagSame: (evaluateSafetyGate(state).status === "red_flag") === (evaluateSafetyGate(factFreeState).status === "red_flag"),
          factsWaitMs: Date.now() - startedAt,
        })).catch(() => undefined);
        return speculative;
      }
      caseState = arrived;
      console.info("[tcm-cdss:telemetry] m02_early_release", { released: false, waitMs: Date.now() - startedAt });
    } else {
      caseState = await factsArrival;
      if (gateBlock) console.info("[tcm-cdss:telemetry] m02_early_release", { released: false, reason: gateBlock, waitMs: Date.now() - startedAt });
    }
  } catch (error) {
    discardSpeculative();
    throw error;
  }
  // 先发结果可用的条件：M02 从事实层读到的内容相同，且「闸门是否已判急危重」相同——后者决定这一轮是出追问还是出
  // 急症处置确认题，而处置去向判断（disposition）不在 redFlags 清单里，指纹看不到它。
  const redFlagState = (state: CaseState) => evaluateSafetyGate(state).status === "red_flag";
  const footprintSame = m02ClinicalFactsFootprint(caseState) === m02ClinicalFactsFootprint(factFreeState);
  const redFlagSame = redFlagState(caseState) === redFlagState(factFreeState);
  // 事实层带回的线索不同时是否按事实重出题（第一〇八轮 B4，CDSS_M02_REGENERATE_ON）：any（缺省，原口径）任何差别都重出；
  // urgent 只在事实里有 urgent/emergency 级线索时重出（只有 clarify 级差别时用先发的题）；emergency 只在闸门急危重判定不同时重出。
  const regenerateOn = process.env.CDSS_M02_REGENERATE_ON;
  const adopted = redFlagSame && (footprintSame ||
    (regenerateOn === "urgent" && !m02FactsHaveUrgentFinding(caseState)) ||
    regenerateOn === "emergency");
  // 量线上效果用：事实从哪一段来（早到的红旗段 / 整份）、先发结果是否采用（不采用即按事实重出，M02 多一轮出题）。
  console.info("[tcm-cdss:telemetry] m02_facts_overlap", { factsSource, adopted, footprintSame, factsWaitMs: Date.now() - startedAt });
  if (releaseRole === "shadow") shadowM02Visit(factFreeState, adopted ? "adopted" : "regenerated");
  if (adopted) return speculative;
  discardSpeculative();
  return questionStageResponse(caseState, requestSignal, degradedContents);
}

/** 事实层里有 urgent/emergency 级、进追问提示词的线索（B4 的 urgent 档用）。 */
function m02FactsHaveUrgentFinding(state: CaseState): boolean {
  return (state.clinicalFacts?.redFlags || []).some((item) =>
    (item.status === "positive" || item.status === "possible") && (item.urgency === "urgent" || item.urgency === "emergency"));
}

type QuestionCaseState = CaseState & {
  m02PriorityTrendAnswered?: boolean;
  m02SuppressedRiskCategories?: readonly string[];
  m02AffirmedRiskCategories?: readonly string[];
  m02ModelOwnedRiskCategories?: readonly string[];
};

async function questionStageResponse(inputCaseState: CaseState, signal: AbortSignal, degradedContents?: Set<string>): Promise<Response> {
  const safeCaseState = sanitizeCaseStateForModel(inputCaseState);
  const sourceText = trustedInputText(safeCaseState);
  // 对外信封里的 completeness 由服务端按当前病历确定性写入（与各阶段路由 withSafetyGate 同一口径），
  // 模型不打分。每个出口（成功、上游失败兜底、非 2xx 兜底）都经这一步。
  const completeness = deriveOperationalCompleteness(inputCaseState);
  // 本病例此前推理时已问过的题不再出（第一〇八轮；跳过过的也算）。病历改过才会走到这里；删空即按现有信息继续。
  const withCompleteness = (content: string) => withM02Completeness(withoutPriorFollowupQuestions(content, inputCaseState.priorFollowupQuestions?.stems), completeness);
  // 安全闸门已判急危重：不再生成追问。急症已由病历本身成立，问别的类目的筛查题、辨证题或基本问诊都不合时宜
  //（2026-10-13/14 独立评审：疑似脑膜炎问卒中表现、脱水休克问大便性状、失血性休克问怕冷怕热）。
  // 调用方的流程仍要一道题时，问是否已安排急诊评估或转诊（redFlagDispositionQuestion）；允许如实返回「无需追问」时直接 proceed。
  const previousAnswers = followupConversationView(safeCaseState.conversation).answers;
  const youngChild = m02FallbackYoungChildBand(safeCaseState);
  const proceed = ensureQuestionStructuredEnvelope(m02ProceedPlanContent("已有资料可供下一步评估，本轮暂无需再追问的事项。"));
  const gate = evaluateSafetyGate(inputCaseState);
  if (gate.status === "red_flag") {
    if (m02ProceedWhenSettled()) {
      return markdownNdjsonResponse(withCompleteness(ensureQuestionStructuredEnvelope(
        m02ProceedPlanContent("已识别急危重情况，应先按急症处置，本轮不再追问。"),
      )));
    }
    const disposition = ensureQuestionStructuredEnvelope(redFlagDispositionQuestion(gate.redFlags || []), sourceText);
    const removed = await questionIdsFailingNarrowChecks(disposition, sourceText, disposition, signal, { previousAnswers, youngChild });
    const content = removed.length ? removeM02PlanQuestions(disposition, removed, "应先按急症处置。") : disposition;
    return markdownNdjsonResponse(withCompleteness(content));
  }

  const narrowCheckRecordText = m02NarrowCheckRecordText(sourceText, safeCaseState.conversation);
  const riskStatus = await riskCategoryRecordStatus(inputCaseState, narrowCheckRecordText, signal);
  const caseState: QuestionCaseState = {
    ...inputCaseState,
    m02SuppressedRiskCategories: riskStatus.answered,
    m02AffirmedRiskCategories: riskStatus.affirmed,
    m02ModelOwnedRiskCategories: riskStatus.partly,
  };
  const urgent = m02PossibleRiskQuestion(caseState);
  const priority = !urgent && m02PriorityEvaluationQuestion(caseState);
  const trend = !urgent ? m02PriorityTrendQuestion(caseState) : undefined;
  const checkContext = { previousAnswers, youngChild, trendQuestion: trend?.question };
  const afterAnswer = previousAnswers.length > 0;
  const settled = m02ProceedWhenSettled(afterAnswer ? undefined : sourceText);

  // 服务端题也过重复和原话核对。预核和按需核对共用同一份结果。
  const failureFallback = buildCaseAwareQuestionFallback(caseState);
  const settledFallback = buildCaseAwareQuestionFallback(caseState, { settled: true });
  const afterTrend = trend ? { ...caseState, m02PriorityTrendAnswered: true } : undefined;
  const serverPlans = [...new Set([
    ...(urgent || priority || !afterAnswer ? [failureFallback] : []),
    ...(urgent || priority || (!afterAnswer && !settled) ? [settledFallback] : []),
    ...(afterTrend && !afterAnswer ? [
      buildCaseAwareQuestionFallback(afterTrend),
      buildCaseAwareQuestionFallback(afterTrend, { settled: true }),
    ] : []),
  ])];
  // 兜底题核对（m02-call-budget.ts）：v1 出题同时全部预核；v2 只预核成功路径也要读的那一份，其余被选中时才核对。
  // 核对函数、输入与判据不变；只有 serverPlans 里的题可被核对，集合外照旧视为无可用兜底题。
  const fallbackReviews = new Map<string, Promise<string | undefined>>();
  const reviewFallback = (raw: string): Promise<string | undefined> | undefined => {
    if (!serverPlans.includes(raw)) return undefined;
    let pending = fallbackReviews.get(raw);
    if (!pending) {
      pending = (async () => {
        const content = ensureQuestionStructuredEnvelope(raw, sourceText);
        const finalize = (failed: readonly string[]) => enforceM02UnansweredAxes(
          failed.length ? removeM02PlanQuestions(content, [...failed], "病历已有答案或题目需要改问。") : content,
          sourceText, "", caseState,
        );
        const failed = await questionIdsFailingNarrowChecksInDeliveryOrder(content,
          (removed) => deliveredStemOf(finalize(removed)), sourceText, raw, signal, checkContext);
        const finalized = finalize(failed);
        return parseM02PlanFromContent(finalized)?.decision === "ask" ? finalized : undefined;
      })().catch(() => undefined);
      fallbackReviews.set(raw, pending);
    }
    return pending;
  };
  for (const raw of m02EagerFallbackPlans({
    mode: m02FallbackReviewMode(), serverPlans, settledFallback, urgentOrPriority: Boolean(urgent || priority),
  })) reviewFallback(raw);
  const selectFallback = async (forFailure: boolean): Promise<string> => {
    const raw = forFailure ? failureFallback : settledFallback;
    const preferred = await reviewFallback(raw);
    if (preferred) return preferred;
    const alternate = afterTrend && buildCaseAwareQuestionFallback(afterTrend, { settled: !forFailure });
    return (alternate && await reviewFallback(alternate)) || proceed;
  };
  const deliverFailureFallback = async (): Promise<string> => {
    const content = withCompleteness(await selectFallback(true));
    degradedContents?.add(content.trim());
    return content;
  };

  const answeredRiskCategories = riskStatus.answered;
  const lineageHint = urgent || priority || trend ? "" : await recallLineageQuestionHints(safeCaseState);
  const prompt = buildQuestionPrompt(safeCaseState, answeredRiskCategories, {
    affirmed: riskStatus.affirmed, partly: riskStatus.partly,
  }, lineageHint);
  const outputTransform = (content: string) => ensureQuestionStructuredEnvelope(content, sourceText, proceed);
  type ReviewedQuestionPlan = { reviewed: string; modelOwned: boolean; providerInvalid: boolean; narrowRemoved: number };
  const reviewQuestionPlan = async (content: string): Promise<ReviewedQuestionPlan> => {
    const parsed = parseM02PlanFromContent(content);
    const providerInvalid = !parsed || parsed.rationale.startsWith("模型结构化追问计划不可用");
    // 分拆舌脉后再核题；切脉目标栏位是闭集，婴幼儿不能回填该栏。
    const split = splitTonguePulseQuestions(content, sourceText, caseState);
    const unobservable = youngChild
      ? parseM02PlanFromContent(split.content)?.questions.filter((q) => q.targetField === "tcmPulse").map((q) => q.id) ?? []
      : [];
    const evaluate = (removedIds: readonly string[]) => {
      const guarded = reviewM02QuestionPlan(split.content, sourceText, "", [...split.removeIds, ...unobservable, ...removedIds]);
      // 此处的 proceed 信封仅用于开启分支排序，不会添回任何已删题。
      const reviewed = enforceM02UnansweredAxes(guarded, sourceText, proceed, caseState);
      const decision = providerInvalid ? undefined : parseM02PlanFromContent(reviewed)?.decision;
      return { reviewed, modelOwned: !providerInvalid && decision === "ask" };
    };
    const repeated = await questionIdsFailingNarrowChecksInDeliveryOrder(split.content,
      (removed) => deliveredStemOf(evaluate(removed).reviewed), sourceText, "", signal, checkContext);
    const { reviewed, modelOwned } = evaluate(repeated);
    return { reviewed, modelOwned, providerInvalid, narrowRemoved: repeated.length };
  };

  // m02_question_pick（第一一六轮，缺省 off 时下面各处都不走）：两份题都核对完后记一笔决策模型会不会换题，不改交付。
  const pickObserved = m02QuestionPickObserved();
  // parallel（缺省）：两路采样和各自的核对独立推进，首路流结束后优先交付最早通过核对的题。
  // on_failure（CDSS_M02_QUESTION_CONSENSUS）：首份没留下模型自己的题时才发第二份；共识规则（有一份留下模型题就出题）不变。
  const consensusMode = m02ConsensusMode();
  const sampleSecond = () => sampleQuestionPlanOnce(prompt, signal)
    .then((raw) => raw ? reviewQuestionPlan(outputTransform(raw)) : undefined)
    .catch(() => undefined);
  const secondSample = consensusMode === "parallel" ? sampleSecond() : undefined;
  let secondSampled = secondSample !== undefined;
  const response = await callDiagnosisStream(prompt, "deepseek", undefined, "question", {
    requestSignal: signal,
    streamErrorFallback: deliverFailureFallback,
    outputTransform,
    finalOutputTransform: async (content) => {
      const primary = reviewQuestionPlan(content).then((plan) => ({ source: "primary" as const, plan }));
      const second = secondSample?.then((plan) => ({ source: "second" as const, plan }));
      // 只在开了挑题记录时旁观两份核对完的时刻。不等它们；旁观者登记在下面的 race 之前，不改两份的先后。
      const finished: { primary?: M02PickedPlan; second?: M02PickedPlan } = {};
      const observe = (value: { source: "primary" | "second"; plan?: ReviewedQuestionPlan }) => {
        if (value.plan) finished[value.source] = { content: value.plan.reviewed, modelOwned: value.plan.modelOwned, doneAt: Date.now() };
      };
      const observed = pickObserved && second ? Promise.all([primary.then(observe), second.then(observe)]) : undefined;
      void observed?.catch(() => undefined);
      let selected = await Promise.race(second ? [primary, second] : [primary]);
      if (!selected.plan?.modelOwned && selected.source === "second") selected = await primary;
      if (!selected.plan?.modelOwned && selected.source === "primary" && second) {
        const alternative = await waitForSecond(second);
        if (alternative?.plan?.modelOwned) selected = alternative;
      }
      if (!selected.plan?.modelOwned && consensusMode === "on_failure" && !signal.aborted) {
        secondSampled = true;
        const late = await waitForSecond(sampleSecond(), M02_CONSENSUS_ON_FAILURE_WAIT_MS);
        if (late?.modelOwned) selected = { source: "second", plan: late };
      }
      const delivered = selected.source;
      void observed?.then(() => shadowM02Pick(narrowCheckRecordText, delivered, finished.primary, finished.second)).catch(() => undefined);
      const plan = selected.plan;
      let reviewed = plan?.reviewed || proceed;
      if (plan?.modelOwned) {
        // 已接地且核对通过的优先处置题在辨证题之前。急症类目的固定题及其可接受的细问沿用原有收口口径。
        const priorityFallback = (urgent || priority) && await reviewFallback(settledFallback);
        if (priorityFallback) {
          if (urgent) reviewed = enforceM02UnansweredAxes(reviewed, sourceText, priorityFallback, caseState);
          else if (!parseM02PlanFromContent(reviewed)?.questions.some((question) => question.decisionBranch === "triage" || question.decisionBranch === "treatment_safety")) reviewed = priorityFallback;
        }
        // 已有一轮作答之后（第六十二轮，甲方「刚答过又问」）：只为处置或用药安全再问一题；辨证、鉴别方向的题不再问，
        // 直接进入辨证。换词重问靠模型核对拦不干净（实链回放 90 份里仍有 4 份换了说法重问同一件事），这里按题目分支收口。
        if (afterAnswer && !urgent && !priority && process.env.CDSS_M02_SECOND_ROUND_SAFETY_ONLY !== "false" &&
            !parseM02PlanFromContent(reviewed)?.questions.some((question) => question.decisionBranch === "triage" || question.decisionBranch === "treatment_safety")) {
          reviewed = proceed;
        }
      } else if (plan?.providerInvalid) {
        reviewed = await deliverFailureFallback();
      } else if (urgent || priority || (!settled && !afterAnswer)) {
        reviewed = await selectFallback(false);
      } else {
        reviewed = proceed;
      }
      // 遥测只记判定码与题数。
      console.info("[tcm-cdss:telemetry] m02_plan_outcome", {
        narrowRemoved: plan?.narrowRemoved ?? 0,
        consensus: plan?.modelOwned ? selected.source : secondSampled ? "none" : "unavailable",
        consensusMode,
        fallbackReviews: fallbackReviews.size,
        finalDecision: parseM02PlanFromContent(reviewed)?.decision ?? "unparsed",
      });
      return withCompleteness(reviewed);
    },
  });
  if (response.ok || signal.aborted) return response;
  await response.body?.cancel().catch(() => undefined);
  return markdownNdjsonResponse(await deliverFailureFallback());
}

/** 这份追问会交付的题干（一轮一题）；不出题时没有。 */
function deliveredStemOf(content: string): string | undefined {
  const plan = parseM02PlanFromContent(content);
  return plan?.decision === "ask" ? plan.questions[0]?.question : undefined;
}

async function waitForSecond<T>(sample: Promise<T>, waitMs = M02_CONSENSUS_WAIT_MS): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([sample, new Promise<undefined>((resolve) => {
      timer = setTimeout(() => resolve(undefined), waitMs);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

/** 首轮已收口、只差第二份采样时最多再等多久；等不到按首轮结果交付。 */
const M02_CONSENSUS_WAIT_MS = 4_000;
/** on_failure：首份不合格后才发第二份，从发出算起最多等多久（含一次非流式生成与它的核对）。 */
const M02_CONSENSUS_ON_FAILURE_WAIT_MS = 8_000;

// 临床请求与响应都加密留存（用户 2026-10-26 D3），见 request-archive.server.ts。
export const POST = withClinicalResponseArchive(handlePost);
