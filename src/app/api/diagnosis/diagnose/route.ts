import { lineageEntryScopeFromPicks, lineageFormulasNamedOutsideScope, pickLineageEntriesForDiagnose, verifyLineageFormulasChosenByModel } from "@/lib/lineage-entry-pick.server";
import { lineageEntriesEnabled } from "@/lib/lineage-entry-policy";
import type { LineageEntryScope } from "@/lib/lineage-entry-types";
import { createLineageTrace } from "@/lib/lineage-trace.server";
import { directionFormulasThermallyOpposed, executableFormulaCompilationReferences } from "@/lib/tcm-formula-provenance";
import { resolveLineageCode } from "@/lib/tcm-lineages";
import { createHash, randomUUID } from "node:crypto";
import { completeTcmOverview, stageParallelFinalize } from "@/lib/stage-finalize-schedule";
import { logSkippedFinalRationale } from "@/lib/m03-final-rationale.server";
import { TRUE_HEART_PAIN_DISEASE, trueHeartPainSignal } from "@/lib/true-heart-pain";
import { prefetchDiagnoseInputs, prefetchPrescribeInputsFromSignedDiagnose, tapFinalStageContent } from "@/lib/stage-prefetch.server";
import { governedEvidenceSourceVerified } from "@/lib/governed-evidence-sources.server";
import { startSimilarModernCases } from "@/lib/modern-case-exemplars.server";
import { externalEvidenceMemoName, prepareFormulaCandidateOrder, shadowFormulaRecall } from "@/lib/decision-retrieval.server";
import { positiveCaseFacts, retrieveTcmFormulaIndicationCandidates } from "@/lib/tcm-formula-indications";
import { coalesceStageResponse, stageRequestFingerprint, regenerateFreshRequested } from "@/lib/stage-result-coalescing.server";
import { chiefComplaintFindings, rationaleFindingsChecklist, rationaleFindingsChecklistNotice, recordedTonguePulse } from "@/lib/rationale-findings-checklist";
import { callDiagnosisStream, primaryTextMaxPromptChars } from "@/lib/diagnosis-api";
import { compactEvidenceContextForPrompt, m03EvidencePromptBudgetChars, promptSectionHeaders, m03ExternalEvidenceSoftDeadlineMs } from "@/lib/prompt-budget";
import { appendEvidenceContext, buildCdssEvidenceContext, buildEvidenceOutputTransform } from "@/lib/cdss-evidence-context";
import { normalizeCaseTextForFormulaRecall } from "@/lib/formula-recall-normalization.server";
import { assistedPolarityDecisions } from "@/lib/polarity-negation-assist.server";
import { buildDiagnosePrompt, westernDiagnosisEvidenceInstruction } from "@/lib/diagnosis-prompts";
import { readCustomerBoundCaseStateRequest } from "@/lib/diagnosis-request";
import { alignWesternPrimaryAndName } from "@/lib/western-primary-reselect.server";
import { reconcileSecondarySyndromes } from "@/lib/m03-secondary-syndrome-consistency.server";
import { createM03ElementClosure } from "@/lib/m03-element-closure-v2.server";
import { applyElementSupportDecision, decideElementSupport } from "@/lib/m03-syndrome-element-closure.server";
import { promoteCriticalSecondarySyndrome } from "@/lib/m03-critical-syndrome";
import { applyPatientClaimRemovalsToContent, decidePatientClaimRemovals, patientClaimRecordText } from "@/lib/m03-patient-claim-check.server";
import { completeRationaleCoverage, reattributeStrandedKeyFindings } from "@/lib/m03-rationale-coverage.server";
import { completeTcmDiseaseDifferentials, prefetchTcmDifferentialTopUp } from "@/lib/tcm-disease-differential-authoring.server";
import { applyDiagnoseContractSignature, buildDiagnoseContractSignatureContext, contractBindingIdentity, signDiagnoseReasoning } from "@/lib/reasoning-contract-signature";
import { semanticRedFlagsForBanner } from "@/lib/banner-semantic-red-flags.server";
import { ageImplausibleReproductiveNotice, auxiliaryReportForeignPersonNotice, authoritativePatientAgeYears, buildSafetyAdvisoryBanner, commaContinuedDenialReadingNotice, derivePrescriptionPermission, doseWithheldFollowupKind, priorityEvaluationFollowupTarget, buildSafetyLimitedDiagnosis, buildSafetyLimitedDiagnosisReasoning, clinicalGroundingText, limitedDiagnosisReasonCopy, markdownNdjsonResponse, pregnancyAdviceRelevant, renderSafetyLimitedDiagnosisContract, reproductiveAdviceRelevant, safetyGateForLimitedDiagnosisFallback, sanitizeCaseStateForModel, sanitizeUngroundedRedFlagNegations, withSafetyGate, trustedInputText, activeBleedingInGroundingText, activeBleedingWording, registerActiveBleedingRedFlags } from "@/lib/diagnosis-safety";
import { activeBleedingM03Rule } from "@/lib/active-bleeding-treatment";
import { excludeIncompleteScreenFromReuse, hasValidClinicalFactsAttestation, maybeAttachClinicalFactsBackstop } from "@/lib/clinical-facts-runtime";
import { m03ParallelGenerationEnabled } from "@/lib/m03-parallel-merge";
import { buildM03AdditionalPatientContext, buildM03ContextPackets, buildM03SharedPatientContext } from "@/lib/m03-context-packets";
import { rewriteAllowed } from "@/lib/pipeline-policy";
import { runM03PreModelTasks } from "@/lib/m03-pre-model-schedule";
import { cdssReasonCodeMarker } from "@/lib/cdss-reason-codes";
import { rerankSyndromeHypothesesForFormulaRecall } from "@/lib/syndrome-hypothesis-rerank.server";
import { pickDiseasesForLeadProblem, pickTextbookDiseasesForCase } from "@/lib/textbook-disease-pick.server";
import { pickJingfangPatternsForCase } from "@/lib/jingfang-pattern-pick.server";
import { checkDiseaseExplainsVisitReason, tcmHalfDiseaseName, visitReasonRedrawInstruction, westernNameInTcmFieldRedrawInstruction } from "@/lib/m03-visit-reason-check.server";
import { tcmDiseaseFieldHoldsWesternName } from "@/lib/tcm-disease-differential-normalization";
import { historyStatedDiseaseRedrawInstruction, historyStatedDiseasesForCase, uniqueHistoryStatedDisease, writtenDiseaseIsTextbookNeighbour } from "@/lib/history-stated-textbook-disease";
import { diseaseRecordContext } from "@/lib/tcm-disease-defining-findings";
import { checkDiseaseAgainstDiagnosisPoints, diseaseRedrawHasSupportedDefinition, parseDiseaseRedrawDraft, redrawDiseasePointsTcmHalf } from "@/lib/m03-disease-points-check.server";
import { textbookDiseaseDifferentialNames, textbookDiseaseNamesForCase, withTextbookSubtypeSyndromeNames } from "@/lib/tcm-textbook-syndromes";
import { buildInUseMedicineLabelSection } from "@/lib/in-use-medicine-labels.server";
import { memoizedScopeText, setModelCallMemoRecordRef } from "@/lib/model-call-memo.server";
import { diagnoseAnchorDifference, diagnoseAnchorFromReasoning, readDiagnoseAnchor, rememberDiagnoseAnchor } from "@/lib/regeneration-anchor.server";
import { parseReasoningV2 } from "@/lib/reasoning-terminology.server";
import { withClinicalResponseArchive } from "@/lib/request-archive.server";
import { checkLineageLensInContent, withLensFrom } from "@/lib/m03-lens-consistency.server";
import { finalizeWesternPrimaryName } from "@/lib/western-name-standard.server";
import { applyWesternVisitReasonDecision, westernVisitReasonDecision } from "@/lib/western-visit-reason-check.server";
import { chiefComplaintLeadProblem } from "@/lib/visit-lead-problem.server";
import { unsupportedPoleRedrawInstruction, unsupportedThermalPole } from "@/lib/m03-thermal-support.server";
import { authorWesternBasis, withAuthoredWesternBasis } from "@/lib/western-basis-authoring.server";
import { warmDrugInventory } from "@/lib/drug-inventory.server";
import { westernPatientRecord } from "@/lib/western-patient-record";
import { shadowFollowupWindow } from "@/lib/decision-followup-window.server";
import { completeMethodCoverage, prefetchMethodCoverage, withVerifiedMethodItemFrom } from "@/lib/m03-method-coverage.server";

type ParsedStageRequest = Extract<Awaited<ReturnType<typeof readCustomerBoundCaseStateRequest>>, { ok: true }>;

/** 只复用正常形成的辨病辨证；有限结果、上游故障页下次照常重算。 */
function diagnoseResultReusable(content: string): boolean {
  return content.includes("<!-- DIAGNOSIS_JSON_START -->") &&
    !/"primarySyndrome"\s*:\s*"症状级工作判断"/.test(content) &&
    !content.includes("CDSS_REASON_CODE:upstream_model_unavailable");
}

async function handlePost(req: Request) {
  const parsed = await readCustomerBoundCaseStateRequest(req);
  if (!parsed.ok) return parsed.response;
  // 同一租户、同一病例内容的请求只算一次：进行中并入、已完成复用；调用方断开不中止计算
  // （stage-result-coalescing.server.ts）。显式重抽：x-cdss-regenerate: force 或 ?regenerate=force。
  const regenerate = regenerateFreshRequested(req);
  const requestRef = randomUUID();
  const caseRef = createHash("sha256").update(parsed.caseState.id).digest("hex").slice(0, 12);
  // 强制重新生成：两半各以同内容上一次的输出为基准（model-call-memo.server.ts）。这里只读上一次交付的结论，供算完后比对变没变。
  const regenerationAnchor = regenerate
    ? await readDiagnoseAnchor(parsed.customer, parsed.caseState).catch(() => undefined)
    : undefined;
  // 发版后为什么重抽：登记本次病历输入身份，主生成未命中时日志写出提示词哪一段变了（model-call-memo.server.ts）。
  setModelCallMemoRecordRef("diagnose", parsed.caseState);
  // 诊所库存先读进缓存：开方时直接用上，不再和别的计算抢那 300 毫秒（第一〇九轮）。
  warmDrugInventory(parsed.customer.customerId);
  const response = await coalesceStageResponse({
    stage: "diagnose",
    key: stageRequestFingerprint("diagnose", parsed.customer, parsed.caseState),
    bypass: regenerate,
    compute: (signal) => computeDiagnose(parsed, signal, requestRef),
    cacheable: diagnoseResultReusable,
    onReusableResult: (content) => {
      rememberDiagnoseAnchor(parsed.customer, parsed.caseState, content);
      if (!regenerationAnchor) return;
      const difference = diagnoseAnchorDifference(regenerationAnchor, diagnoseAnchorFromReasoning(parseReasoningV2(content)));
      console.info("[tcm-cdss:telemetry] regeneration_anchor", { stage: "diagnose", comparable: Boolean(difference), ...difference });
    },
    // 复用给另一病例编号时按本次请求重新签名，否则下游验签必然失败（甲方 9/30、10/9 实测）。
    bindingId: contractBindingIdentity(parsed.caseState),
    rebindFinalContent: (content) => applyDiagnoseContractSignature(content, buildDiagnoseContractSignatureContext(parsed.caseState)),
  });
  const reuse = response.headers.get("x-cdss-stage-result");
  if (reuse === "reused" || reuse === "joined") logSkippedFinalRationale("cache", "cache", { caseRef, requestRef });
  return response;
}

async function computeDiagnose(parsed: ParsedStageRequest, signal: AbortSignal, requestRef: string): Promise<Response> {
  // 浏览器给整个请求 210s。服务端 180s 的 M03 编排时钟必须起在**临床事实准备之前**，
  // 否则 maybeAttachClinicalFactsBackstop 的模型调用不计入预算，总耗时会变成
  // 「事实准备 + 180s」而冲出浏览器余量，流被切成 HTTP 0 而不是送出 fail-closed 兜底。
  // 实测（TCMEval-SDT 194 例）：病例4 209.5s、病例148 202.0s 双双越过 180s 时限，
  // 且两例复核都 unavailable。M04 路由早已这么做（prescribe/route.ts 顶部），
  // M03 一直漏传——同一处修复只做了一半。
  const orchestrationStartedAt = Date.now();
  // 与事实层抽取并行预取两半开跑前的四样输入（EviMed、方名召回改写、否定增补、证候重排；
  // stage-prefetch.server.ts）。它们只读病例字段、不读事实层；M02 已预取过时这里全部命中缓存，
  // 未经 M02 直调 M03（或事实缓存已冷）时，原本「事实 ~6s → 前置 ~2–3s」的串行变成并行。
  prefetchDiagnoseInputs(parsed.caseState);
  // Deterministic hard red flags must reach emergency guidance without waiting on a semantic model.
  // For all remaining cases, the additive semantic fact layer stays enabled and can identify
  // colloquial risks that are not covered by the conservative deterministic lower bound.
  const deterministicGate = withSafetyGate(parsed.caseState);
  const caseState = deterministicGate.safetyGate?.status === "red_flag"
    ? parsed.caseState
    : await maybeAttachClinicalFactsBackstop(parsed.caseState, undefined, signal);
  // 确定性红旗时是有意跳过抽取，不算没做完。
  if (deterministicGate.safetyGate?.status !== "red_flag") excludeIncompleteScreenFromReuse("diagnose", caseState);
  const gated = withSafetyGate(caseState);
  const redFlagAnalysis = gated.safetyGate?.status === "red_flag";
  // 评估时限分档的影子对照（第一一六轮 followup_window_tier）：只发不等，不改任何结果。
  shadowFollowupWindow(gated);
  // 确定性红旗已成立时上面跳过了语义事实层，横幅于是只列确定性那几条（2026-10-19 独立评审 S190：乌头碱药酒中毒，横幅只有
  //「胸痛/胸闷伴大汗…」，中毒与循环灌注不足没上横幅）。横幅另取一次语义事实层的红旗（缓存里有就是现成的；没有时最多等 1.5 秒，
  // 与下面的生成前准备重叠），只并进横幅，不改安全门与任何判定。
  const bannerSemanticRedFlags = deterministicGate.safetyGate?.status === "red_flag"
    ? semanticRedFlagsForBanner(parsed.caseState)
    : Promise.resolve([] as string[]);
  const limitedInformation = gated.completeness.level !== "C" || gated.safetyGate?.status !== "ready";
  const hasChiefComplaint = Boolean((gated.chiefComplaint || gated.hisRecord?.fields?.zhushu || "").trim());
  if (!hasChiefComplaint) {
    logSkippedFinalRationale("no_chief", "limited", { requestRef });
    return markdownNdjsonResponse(buildSafetyLimitedDiagnosis(gated, gated.safetyGate!));
  }

  // 第三参是 attestation 的**不可用原因码**（本轮为什么没有完成）。不传时 attestation 仍是裸的
  // {status:"unavailable"}——那正是 194 例里 4 例最坏情形（完全 unresolved）拿不到原因码的原因。
  const signedLimitedDiagnosis = (
    gate: NonNullable<typeof gated.safetyGate>,
    reviewUnavailableReason?: Parameters<typeof buildSafetyLimitedDiagnosisReasoning>[2],
    carriedWesternHalf?: string,
  ) => {
    // 四类预渲染 fallback 只描述「本轮为什么没有完成」，不是新的患者
    // 安全事实。签名前必须与当前病例的权威门合并，避免真实 red_flag
    // 被合成的 needs_information 覆盖，并保证可见页与签名载荷同源。
    const limitedGate = safetyGateForLimitedDiagnosisFallback(gated.safetyGate!, gate);
    const limited = buildSafetyLimitedDiagnosisReasoning(gated, limitedGate, reviewUnavailableReason,
      carriedWesternHalf ? { westernHalfContent: carriedWesternHalf } : undefined);
    return renderSafetyLimitedDiagnosisContract(
      gated,
      limitedGate,
      signDiagnoseReasoning(
        limited,
        buildDiagnoseContractSignatureContext(gated),
      ),
    );
  };
  // 红旗处置（甲方决策：不阻断临床流程）。检测照常，但不再用「安全有限合同」顶替整份
  // 辨证——那一页对医生的价值是零，红旗本身反而淹没在降级文案里。改为：完整跑 M03，
  // 可见正文置顶确定性安全警示横幅，红旗同步写进提示词让 management 优先急诊指引。
  // 「仅既往/稳定背景」（historical_or_stable_only）是下调型判断，不再改变本路由的任何输出：此前要求
  // 抽取与复核两次一致（reviewAgreement=agreed）才采信，复核相位 2026-09-25 删除后该路径已不可达，
  // 病例一律按活动性就诊处理（保守方向）。只有 attested unclear 仍进入提示词（见下）。
  const encounterScope = gated.clinicalFacts?.encounterScope;
  // 需求1「追问不阻断流程」：此处原有一道门——completeness 未达 C 且未做过首轮追问时，
  // 直接返回降级的 needs_information 有限诊断，把医生赶回 M02。已移除。
  //
  // 移除是安全的，因为它是**流程门**而不是安全控制：
  //   · 剂量级放行由 M04 独立把守（prescribe/route.ts 自己检查 completeness.level !== "C"
  //     与 safetyGate.status !== "ready"），删掉这道门不会让稀疏病例拿到剂量级处方；
  //   · 红旗与生命体征危急值由 withSafetyGate 独立判定，与追问轮次无关；
  //   · M03 提示词本身就写着「该等级只用于表达置信范围，不是流程门槛」「只要有主诉，
  //     就必须基于已知信息给出西医诊断倾向、非空的中医工作病名与证候」——路由的这道门
  //     与提示词的这条要求长期自相矛盾，删除后两侧口径才一致。
  // 追问因此变成可选的增强：医生随时可以补充信息并重跑推理，而不是被拦在门外。

  const safeState = sanitizeCaseStateForModel(gated);
  const westernState = westernPatientRecord(safeState);
  // 口语主诉在受控主治语料里匹配不到术语时（"睡不着觉""腰杆子疼"），先用轻量模型改写成标准中医
  // 术语作为检索查询。只影响候选召回，不进入病历事实、不呈现给医生；不可用时静默降级为纯确定性召回。
  // 证据检索只依赖病历本身，与下面两个语义增补层没有数据依赖，因此在最前面就发出去，
  // 让它与增补层、证候重排全程重叠。此前它被排在第二批、白等第一批跑完——实测前置层
  // 占 M03 端到端 4~15s，这一条重排把 EviMed 的往返基本藏进了其余前置工作里。
  // 失败不阻断：catch 回退到空证据上下文，与既有降级语义一致。
  // 前置各段计时（2026-09-27）：此前 M03 两半开跑前约 4s 里只有模型小任务有遥测，EviMed 与本地
  // 构建都没有，线上「空白 1.9s」只能靠推断。只记毫秒数，不含病例内容。
  const preModelTimings: Record<string, number> = {};
  const preModelMark = (name: string) => { preModelTimings[name] = Date.now() - orchestrationStartedAt; };
  preModelMark("facts");
  const evidenceContextPromise = buildCdssEvidenceContext(westernState, "diagnose", undefined, signal, {
    externalSoftDeadlineMs: m03ExternalEvidenceSoftDeadlineMs(),
    externalEvidenceMemo: (compute) => memoizedScopeText(externalEvidenceMemoName("diagnose"), trustedInputText(westernState), compute),
    inUseMedicineLabels: () => buildInUseMedicineLabelSection(westernState, "diagnose", { softDeadlineMs: m03ExternalEvidenceSoftDeadlineMs() }),
  })
    .then((value) => { preModelMark("evidence"); return value; })
    .catch(() => "");
  const similarCasesReady = startSimilarModernCases(safeState, "diagnose", signal);
  // 两个增补层互不依赖，并发跑；任一不可用都静默退回确定性行为。
  // 教材病名闭集选择与它们并发（约 1s，M02 已预取时命中缓存）；不可用时返回空数组，候选退回主诉词表。
  // 经方方证闭集选择（jingfang-pattern-pick.server.ts）同样并发：教材里没有对应行的《伤寒论》《金匮要略》方证，由它补进「经方方证候选」。
  const lineageCode = resolveLineageCode(safeState.tcmLineagePreference);
  const lineageTrace = createLineageTrace(lineageCode, requestRef, safeState.id);
  // L1b（证候重排）只在 L1a 的受控证候 ID 闭集内做最多 +20% 的召回重排；失败、超时或非法输出均返回空集，
  // 下游严格保持 L1a 原顺序。它不写病历、不做诊断、不绕过方名身份锁。
  // 排程见 m03-pre-model-schedule.ts：前四项并行，证候重排与流派条目等它们结束后再发。
  // 方名候选的决策模型先后（formula_candidate_rerank=on，缺省关时什么都不做）：证候重排一出来就开始，与流派条目、外部证据、相似医案并行，
  // 写提示词前等它登记完（decision-retrieval.server.ts 的 prepareFormulaCandidateOrder）。它要方名召回改写与证候重排两样：
  // 前一样在流派条目那项任务开始时到手，后一样在证候重排结束时到手。
  let syndromeRerankSettled: (value: Awaited<ReturnType<typeof rerankSyndromeHypothesesForFormulaRecall>>) => void = () => undefined;
  const syndromeRerankReady = new Promise<Awaited<ReturnType<typeof rerankSyndromeHypothesesForFormulaRecall>>>((resolve) => { syndromeRerankSettled = resolve; });
  let formulaCandidateOrderReady: Promise<void> = Promise.resolve();
  const { formulaRecallHint, assistedNegations, textbookDiseasePicks, jingfangPatternPicks, syndromeHypothesisRerank, lineageEntryPicks } = await runM03PreModelTasks({
    formulaRecall: () => normalizeCaseTextForFormulaRecall(safeState, signal),
    polarity: () => assistedPolarityDecisions(safeState, signal),
    textbookPick: () => pickTextbookDiseasesForCase(safeState, signal),
    jingfangPick: () => pickJingfangPatternsForCase(safeState, signal),
    rerank: (negations) => rerankSyndromeHypothesesForFormulaRecall(safeState, negations, signal)
      .then((value) => { preModelMark("syndromeRerank"); syndromeRerankSettled(value); return value; }),
    lineagePicks: (hint, picks, negations) => {
      formulaCandidateOrderReady = syndromeRerankReady
        .then((rerank) => prepareFormulaCandidateOrder(safeState, hint, negations, rerank, signal)).catch(() => undefined);
      return pickLineageEntriesForDiagnose(safeState, hint, picks, negations, signal, lineageTrace);
    },
    onFirstBatchSettled: () => preModelMark("recallAndPolarity"),
  });
  const evidenceContext = await evidenceContextPromise;
  // 相似现代医案参考（modern-case-exemplars.server.ts）：确定性检索，只进中医半与修复轮的完整提示词。
  const similarCases = await similarCasesReady();
  if (similarCases.cases.length > 0) {
    console.info("[tcm-cdss:knowledge] similar_modern_cases", { stage: "diagnose", count: similarCases.cases.length, topScore: similarCases.cases[0].score });
  }
  await formulaCandidateOrderReady;
  const originalDiagnoseBasePrompt = buildDiagnosePrompt(
    safeState,
    { formulaRecallHint, assistedNegations, syndromeHypothesisRerank, similarCasesContext: similarCases.context, lineageEntryPicks, textbookDiseasePicks, jingfangPatternPicks },
  );
  shadowFormulaRecall(() => positiveCaseFacts(safeState, assistedNegations).join("；"), 5,
    () => retrieveTcmFormulaIndicationCandidates(safeState, 10, formulaRecallHint, assistedNegations, syndromeHypothesisRerank));
  // Only add facts absent from the legacy template; its coherent TCM chain stays intact.
  const diagnoseBasePrompt = originalDiagnoseBasePrompt + buildM03AdditionalPatientContext(safeState, originalDiagnoseBasePrompt);
  // 证据块此前无总量上限，直接拼到提示词硬上限为止。M03 的这块要被中医半 + 西医半
  // + 每个修复轮重复携带，放大倍数比 M04 更高（M04 已于 2026-08-25 加过同款预算）。
  const diagnoseEvidenceBudget = Math.min(
    m03EvidencePromptBudgetChars(),
    Math.max(0, primaryTextMaxPromptChars() - appendEvidenceContext(diagnoseBasePrompt, "").length),
  );
  const boundedDiagnoseEvidence = compactEvidenceContextForPrompt(evidenceContext, diagnoseEvidenceBudget);
  let prompt = appendEvidenceContext(diagnoseBasePrompt, boundedDiagnoseEvidence.text);
  let stageInstructions = "";
  if (boundedDiagnoseEvidence.truncated) {
    console.warn("[tcm-cdss:diagnose] evidence context compacted to fit prompt budget", {
      basePromptChars: diagnoseBasePrompt.length,
      evidenceContextChars: evidenceContext.length,
      retainedEvidenceChars: boundedDiagnoseEvidence.text.length,
      omittedEvidenceChars: boundedDiagnoseEvidence.omittedChars,
      promptChars: prompt.length,
    });
  }
  // 否认后逗号接着写的裸词，规则读法与事实模型都读成「没有」时，明告生成模型（commaContinuedDenialReadingNotice；2026-10-25 A056）。
  stageInstructions += commaContinuedDenialReadingNotice(safeState);
  // 未满 10 岁而病历写着本人的婚育、月经记录：不作辨证依据（ageImplausibleReproductiveNotice；2026-10-29 甲方 1 岁女童「配偶体健，备孕」）。
  stageInstructions += ageImplausibleReproductiveNotice(safeState);
  // 辅助检查里贴着别人的报告（第四十四轮）：不作辨证依据，也不据此要求补充年龄（auxiliaryReportForeignPersonNotice）。
  stageInstructions += auxiliaryReportForeignPersonNotice(safeState);
  if (limitedInformation) {
    stageInstructions += "\n\n【有限信息推理】请使用患者已经提供的信息完成辨病辨证；降低相应结论置信度，并把真正影响判断的未知项写入本半负责的 limitations 或 uncertainties。不得因年龄、性别、生命体征、舌脉、过敏史或当前用药未提供而拒绝输出 M03，也不得臆造缺失事实。";
  }
  // 本次闸门（含事实层）的出血类红旗按接地正文登记，教材锚定与开方核对凭正文判断时读得到（接地正文里生命体征不带项名）。
  registerActiveBleedingRedFlags([clinicalGroundingText(safeState)], gated.safetyGate?.redFlags || []);
  // 活动性出血红旗：治法先止血，不立活血化瘀为主法（第二十三轮，胎盘早剥锁定少腹逐瘀汤）。依据与写法见 active-bleeding-treatment。
  // 与开方核对、教材锚定同一判据（activeBleedingInGroundingText：登记的红旗 + 确定性红旗 + 病历记载的当前出血）。
  const bleedingContext = clinicalGroundingText(safeState);
  if (activeBleedingInGroundingText(bleedingContext)) {
    stageInstructions += `\n\n${activeBleedingM03Rule(activeBleedingWording(bleedingContext, gated.safetyGate?.redFlags || []))}`;
  }
  if (redFlagAnalysis) {
    stageInstructions += `\n\n【急危重线索并存】服务器确定性判定本例存在红旗：${(gated.safetyGate?.redFlags || []).join("；") || "见安全提示"}。请照常完成辨病辨证；在 management 中把急诊/转诊评估列为第一优先级并给出具体处置指引，不得因红旗拒绝输出辨证结论，也不得淡化红旗。`;
  }
  // Attested "unclear" scope does not short-circuit M03; the model keeps reasoning but must make
  // the unconfirmed visit target explicit so the downstream dose gate stays evidence-bound.
  if (encounterScope?.status === "unclear" && hasValidClinicalFactsAttestation(
    gated.clinicalFacts,
    Date.now(),
    undefined,
    gated.customerId,
  )) {
    stageInstructions += "\n\n【就诊目标待确认】语义预检无法确定本次就诊是否存在当前活动性治疗目标。请在本半负责的 limitations、uncertainties 或 management.mustCollect 中显式记录“本次就诊目标需医生确认”，不得据此臆造当前治疗目标或直接给出剂量级结论。";
  }
  prompt += stageInstructions;
  // 辨证依据要逐项交代的已记录表现只进中医半（西医半不读辨证依据）。
  prompt += rationaleFindingsChecklistNotice(safeState);
  const semanticBannerFlags = await bannerSemanticRedFlags;
  const initialSafetyBanner = buildSafetyAdvisoryBanner(redFlagAnalysis && gated.safetyGate
    ? { ...gated.safetyGate, redFlags: [...gated.safetyGate.redFlags, ...semanticBannerFlags] }
    : undefined);
  // 兜底页的**可见理由按真实原因分支**（2026-09-13）。此前三类兜底共用一句「未通过完整性与
  // 临床一致性复核」，把结构化交付问题说成了复核否决。文案与 attestation 的 unavailableReason
  // 同源（limitedDiagnosisReasonCopy），避免两处各写各的。
  const truncatedGateFor = (
    reviewUnavailableReason: Parameters<typeof buildSafetyLimitedDiagnosisReasoning>[2],
  ) => {
    const copy = limitedDiagnosisReasonCopy(reviewUnavailableReason);
    return {
      status: "needs_information" as const,
      allowDiagnosis: false,
      allowDosePrescription: false,
      action: "complete_before_prescription" as const,
      missingItems: ["本次辨病辨证结果完整性"],
      redFlags: [],
      reasons: [`${copy.reason}；本轮不生成剂量级候选。${copy.limitation}。`],
    };
  };
  // 上游模型服务不可用的专用降级页(2026-08-04):修复轮走非流式端点,provider 503/超时时
  // 此前与「临床证据不足」共用同一句文案,把服务故障说成了临床结论(实测上游 503 期间
  // 甲方10例有9例显示「当前证候依据不足」,医生会误以为病历不充分而去补录)。
  const upstreamGate = {
    status: "needs_information" as const,
    allowDiagnosis: false,
    allowDosePrescription: false,
    action: "complete_before_prescription" as const,
    missingItems: ["模型服务恢复后重新生成"],
    redFlags: [],
    reasons: ["模型推理服务本轮未能在时限内完成（上游返回错误或超时），未能完成辨病辨证。这不是病历信息不足——已录入内容无需修改，请稍后点击「重新生成」重试；若持续失败请联系系统管理员。"],
  };
  preModelMark("promptReady");
  console.info("[tcm-cdss:timing] m03_pre_model", preModelTimings);
  // 本例说法核对用的病历：正文前补性别、年龄、带名称的生命体征（同一份脱敏 DTO）。
  // 病历读法核对（commaContinuedDenialReadingNotice）也给核对器：它与生成模型读的是同一句歧义写法。
  const patientClaimRecord = [patientClaimRecordText(trustedInputText(safeState), safeState.patient, safeState.vitals), commaContinuedDenialReadingNotice(safeState).trim()].filter(Boolean).join("\n");
  const differentialTopUpContext = { recordText: trustedInputText(safeState), patient: { sex: safeState.patient?.sex, age: safeState.patient?.age } };
  const historyStatedUnique = uniqueHistoryStatedDisease(historyStatedDiseasesForCase(safeState));
  const visitReasonInput = {
    chiefComplaint: safeState.chiefComplaint || "",
    presentHistory: [safeState.hisRecord?.fields?.xianbingshi, safeState.symptoms?.presentHistory, safeState.symptoms?.现病史]
      .find((value): value is string => typeof value === "string" && Boolean(value.trim())) || "",
    ageYears: typeof safeState.patient?.age === "number" ? safeState.patient.age : undefined,
    leadProblem: chiefComplaintLeadProblem(safeState.chiefComplaint || ""),
    recordText: clinicalGroundingText(safeState),
    pickForLead: () => pickDiseasesForLeadProblem(safeState, signal),
  };
  const westernRecord = clinicalGroundingText(westernState);
  const westernClaimRecord = [patientClaimRecordText(westernRecord, westernState.patient, westernState.vitals),
    commaContinuedDenialReadingNotice(westernState).trim()].filter(Boolean).join("\n");
  const m03HalfPrompts = m03ParallelGenerationEnabled() ? (() => {
    const base = { sharedPatientContext: buildM03SharedPatientContext(westernState),
      stageInstructions: stageInstructions + "\n" + westernDiagnosisEvidenceInstruction };
    const westernBase = buildM03ContextPackets({ ...base, fullPrompt: "", evidenceContext: "" }).western;
    const available = Math.max(0, primaryTextMaxPromptChars() - westernBase.length);
    return buildM03ContextPackets({ ...base, fullPrompt: prompt, evidenceContext,
      evidenceBudgetChars: Math.min(m03EvidencePromptBudgetChars(), available) });
  })() : undefined;
  // 各知识通道这一次是否进了提示词（段名与闭集选择出的病名，不含病例内容）。
  console.info("[tcm-cdss:knowledge] prompt_sections", {
    stage: "diagnose",
    sections: promptSectionHeaders(m03HalfPrompts?.tcm || prompt),
    westernSections: m03HalfPrompts ? promptSectionHeaders(m03HalfPrompts.western) : [],
    textbookDiseasePicks,
    jingfangPicks: jingfangPatternPicks.length,
    lineageEntryPicks: lineageEntryPicks.length,
    similarCases: similarCases.cases.length,
    evidenceTruncated: boundedDiagnoseEvidence.truncated,
  });
  const elementContext = { recordText: trustedInputText(safeState), caseState: safeState, gateRedFlags: gated.safetyGate?.redFlags || [] };
  const elementClosure = createM03ElementClosure(elementContext);
  const enforceElementClosure = elementClosure.policy.mode === "enforce";
  const presentHistory = [safeState.symptoms?.presentHistory, safeState.symptoms?.["现病史"]].find((value) => typeof value === "string" && value.trim()) as string | undefined;
  const presentHistoryLead = (presentHistory || "").split(/[。；;\n]/u)[0] || "";
  const pickedScope = lineageEntryScopeFromPicks(lineageEntryPicks, lineageCode, safeState.chiefComplaint || "", presentHistoryLead);
  // 选了流派且条目库可用时，许可范围对象在本次请求内始终存在（可以是空的，各读者只遍历其中的方，空范围与没有范围等价）：
  // 辨证模型点名的本派方核对通过后要补进同一个对象（admitChosenLineageFormulas），后面的锁方读到的就是补过的范围。
  const lineageEntryScope: { lineage: string; formulas: Array<LineageEntryScope["formulas"][number]>; entryIds: string[] } | null =
    lineageCode && lineageCode !== "unrestricted" && lineageEntriesEnabled()
      ? { lineage: lineageCode, formulas: [...(pickedScope?.formulas ?? [])], entryIds: [...(pickedScope?.entryIds ?? [])] }
      : null;
  if (lineageTrace) lineageTrace("scope", { formulas: lineageEntryScope?.formulas, entryIds: lineageEntryScope?.entryIds });
  const chosenLineageChecks = new Map<string, Promise<void>>();
  /**
   * 辨证半写出的方向点名了该派条目库里的方、而这首方不在许可范围内时，按同一套逐条核对再核一次（每个方向只核一次）；
   * 核对认定该派书里这首方的论断对得上本例主诉主症、且无相反之处，才补进许可范围。与辨证半的其余收口并行，不单独占时间。
   */
  const admitChosenLineageFormulas = (tcmContent: string, checkSignal: AbortSignal): Promise<void> => {
    if (!lineageEntryScope) return Promise.resolve();
    const draft = parseDiseaseRedrawDraft(tcmContent) as { overview?: { recommendedFormulaDirection?: unknown }; lineageAdaptation?: { applicable?: unknown } } | undefined;
    const applicable = draft?.lineageAdaptation?.applicable;
    const direction = String(draft?.overview?.recommendedFormulaDirection || "");
    if (applicable !== "applicable" && applicable !== "partial") return Promise.resolve();
    const names = lineageFormulasNamedOutsideScope(direction, lineageCode, lineageEntryScope);
    if (!names.length) return Promise.resolve();
    const key = names.join("|");
    const running = chosenLineageChecks.get(key);
    if (running) return running;
    const check = verifyLineageFormulasChosenByModel(safeState, names, { formulaNames: [], textbookDiseases: textbookDiseasePicks, trace: lineageTrace }, checkSignal)
      .then((picks) => {
        const admitted = lineageEntryScopeFromPicks(picks, lineageCode, safeState.chiefComplaint || "", presentHistoryLead, { chosen: true });
        for (const formula of admitted?.formulas ?? []) {
          if (!lineageEntryScope.formulas.some((row) => row.name === formula.name && row.book === formula.book && row.catalogId === formula.catalogId)) lineageEntryScope.formulas.push(formula);
        }
        for (const id of admitted?.entryIds ?? []) if (!lineageEntryScope.entryIds.includes(id)) lineageEntryScope.entryIds.push(id);
        if (lineageTrace) lineageTrace("scope_chosen", { named: names, formulas: admitted?.formulas ?? [], entryIds: admitted?.entryIds ?? [] });
      })
      .catch(() => undefined);
    chosenLineageChecks.set(key, check);
    return check;
  };
  const streamed = await callDiagnosisStream(prompt, "deepseek", undefined, "markdown", {
    requestSignal: signal,
    ...(lineageTrace ? { lineageTrace } : {}),
    structuredLimitedInformation: limitedInformation,
    m03ElementClosure: elementClosure,
    initialVisiblePrefix: initialSafetyBanner || undefined,
    upstreamUnavailableFallback: `${cdssReasonCodeMarker("upstream_model_unavailable")}\n${signedLimitedDiagnosis(upstreamGate, "not_attempted_upstream_down")}`,
    // The Western half receives only its task, shared facts and relevant evidence. The TCM half
    // retains the complete coherent chain; repair/review/fallback still use the full prompt.
    // M03_PARALLEL_GENERATION=false 一键回退单发全量生成。
    ...(m03HalfPrompts
      ? {
          m03ParallelHalfPrompts: m03HalfPrompts,
          // 中医半的 overview 一闭合就预发补写请求（后文还有三成以上要写），收口时同一请求直接命中。
          onPreparedDiagnose: (content: string) => prefetchPrescribeInputsFromSignedDiagnose(gated, content, parsed.customer.customerId, { beforeSigning: true }),
          onInitialM03Overview: (overview: Record<string, unknown>) => {
            prefetchTcmDifferentialTopUp(overview, differentialTopUpContext);
            prefetchMethodCoverage(overview, { recordText: patientClaimRecord, chiefComplaint: safeState.chiefComplaint || "" });
          },
          // 中医半的病名级、证候级鉴别保留下来不足两项时，只补写缺的那几项（其余病例不发请求）。
          // 辨证依据或病机写了兼夹病机、兼证栏却为空时，补成兼证或删掉那几个分句（其余病例不发请求）。
          // 同一份输入上并行核对「关于本例的说法有无病历依据」（m03-patient-claim-check.server.ts）：先落兼证一致的结果，再删无据片段
          //（已不在文中的跳过）。
          // 病机链、病性轴里主证/兼证名之外的虚性证素按《中医诊断学》辨证要点核对（m03-element-support.server.ts，与上两件并行）：
          // 不够数的撤下并写进不确定项，落在兼证核对之后（那一步补上的兼证若已涵盖，就不撤）、本例说法核对之前。
          // 病名须解释本次就诊原因（m03-visit-reason-check.server.ts，与上面几件并行，只在病名不是选病第一个时发请求）：
          // 核对确认不解释、候选里有能解释的病时，中医半按就诊原因重抽一次，再把上面的收口在新稿上重走一遍（其余病例原样）。
          m03TcmHalfTransform: async (tcmContent: string, transformSignal: AbortSignal, redraw?: (instruction: string) => Promise<string | undefined>, onPredicted?: (half: string) => void) => {
            const nameFromRecord = clinicalGroundingText(safeState);
            const collapseOptions = () => ({ preferredCollapseDisease: trueHeartPainSignal(trustedInputText(safeState), gated.safetyGate?.redFlags || []) ? TRUE_HEART_PAIN_DISEASE : undefined });
            const finishTcmHalf = async (content: string) => {
              const initial = content === tcmContent;
              const draft = parseDiseaseRedrawDraft(content);
              if (draft?.overview) {
                const named = withTextbookSubtypeSyndromeNames(draft.overview, nameFromRecord);
                if (named !== draft.overview) content = JSON.stringify({ ...draft, overview: named });
              }
              // 辨证依据漏讲已记录表现时先按病历重写这一段（m03-rationale-coverage.server.ts，只在漏两项以上时发请求），
              // 后面的兼证、证素、本例说法核对都在重写稿上做。
              // Reads the disease, primary syndrome, locations and therapy, none
              // of which the coverage/differential writers change.
              const methodCoverage = (draft: string) => completeMethodCoverage(draft,
                { recordText: patientClaimRecord, chiefComplaint: safeState.chiefComplaint || "" }, transformSignal);
              const earlyMethod = stageParallelFinalize() ? methodCoverage(content) : undefined;
              // Attach a rejection handler now. The join below still propagates
              // an unexpected failure to the same half-draft fallback as before.
              void earlyMethod?.catch(() => undefined);
              const completed = await completeTcmOverview(content,
                draft => completeRationaleCoverage(draft, { recordText: patientClaimRecord, findings: rationaleFindingsChecklist(safeState), chiefFindings: chiefComplaintFindings(safeState), keyFindings: recordedTonguePulse(safeState) }, transformSignal),
                content => completeTcmDiseaseDifferentials(content, differentialTopUpContext, transformSignal));
              // 第一〇五轮：撤证素与补治法各自可单独关（CDSS_V1_REWRITE_OFF / V1_DISABLED_REWRITES），用于真实流量配对对照。
              const withMethodCoverage = (target: string, covered: string) => rewriteAllowed("orch.methodCoverage") ? withVerifiedMethodItemFrom(target, covered) : target;
              // 流派视角句不另下诊断、不与病历相反；治法补上漏掉的成组主症（都是一个模型提名、另一厂商的模型复核才动）。与下面的核对互不相干，一起并行，不占关键路径。
              let predictedHalf: string | undefined, claimsRemoved = false;
              const [secondary, claimRemovals, legacyDecision, lensChecked, methodCovered] = await Promise.all([
                elementClosure.policy.mode === "off"
                  ? reconcileSecondarySyndromes(completed, elementContext, transformSignal).then(content => ({ content, legacyDecision: undefined }))
                  : elementClosure.collect(completed, transformSignal),
                decidePatientClaimRemovals(completed, { recordText: patientClaimRecord }, "tcm", transformSignal)
                  .then((removals) => { claimsRemoved = removals.length > 0; return removals; }),
                elementClosure.policy.mode === "off" ? decideElementSupport(completed, elementContext, transformSignal) : undefined,
                checkLineageLensInContent(completed, { recordText: patientClaimRecord, lineage: safeState.tcmLineagePreference }, transformSignal),
                earlyMethod ? earlyMethod.then(result => result === content ? completed : result) : methodCoverage(completed),
                admitChosenLineageFormulas(completed, transformSignal),
                // 补写与治法补项（都在首轮写作期间就预发）已答完时，按「其余几件核对都不改内容」交出一份，流层据此先发定稿通读（第一一六轮）。
                // 本例说法核对已经判了要删句的，这一份必然落空，不发；都答完后按定下来的内容再交一份（settled，第一一七轮）。
                initial && earlyMethod && onPredicted ? void earlyMethod.then((result) => {
                  if (claimsRemoved) return;
                  onPredicted(predictedHalf = promoteCriticalSecondarySyndrome(withMethodCoverage(completed, result === content ? completed : result), collapseOptions()));
                }).catch(() => undefined) : undefined,
              ]);
              /** 改内容的核对都答完了：与先前交出的不同就再交一份，外层还在等就诊原因、诊断要点这些只决定要不要重抽的核对。 */
              const settled = (half: string): string => {
                if (initial && earlyMethod && onPredicted && half !== predictedHalf) {
                  try { onPredicted(half); } catch { /* 提前发请求是纯增益 */ }
                }
                return half;
              };
              const { content: reconciled } = secondary;
              const elementDecision = rewriteAllowed("orch.elementSupport") ? legacyDecision || secondary.legacyDecision : undefined;
              const methodFrom = (target: string) => withMethodCoverage(target, methodCovered);
              // 证素撤下、本例说法删片段之后，病历记录的舌脉只剩在「是否兼X尚待核实」那一句里或整段不见了时，按主证重写一次依据
              //（m03-rationale-coverage，其余病例不发请求）。
              const reattributed = await reattributeStrandedKeyFindings(
                applyPatientClaimRemovalsToContent(applyElementSupportDecision(reconciled, elementDecision), "tcm", claimRemovals, patientClaimRecord),
                { recordText: patientClaimRecord, findings: rationaleFindingsChecklist(safeState), keyFindings: recordedTonguePulse(safeState) },
                transformSignal,
              );
              const produce = (): string => {
                // 脱证落在兼证栏时提为主证（m03-critical-syndrome，急则治标），在其余核对之后、教材锚定之前。
                // 并行治法补写/依据重写完成后再落一次同一决定，避免把已撤的名外证素补回。
                if (enforceElementClosure) {
                  const lens = elementClosure.mergeContribution(reattributed, withLensFrom(reattributed, completed, lensChecked), true);
                  const method = elementClosure.mergeContribution(lens, methodFrom(lens), false);
                  return promoteCriticalSecondarySyndrome(method, { preferredCollapseDisease: trueHeartPainSignal(elementContext.recordText, elementContext.gateRedFlags) ? TRUE_HEART_PAIN_DISEASE : undefined });
                }
                return promoteCriticalSecondarySyndrome(applyElementSupportDecision(methodFrom(withLensFrom(reattributed, completed, lensChecked)), elementDecision), collapseOptions());
              };
              const out = produce();
              return enforceElementClosure ? out : settled(out);
            };
            const disease = tcmHalfDiseaseName(tcmContent);
            // 既往确诊病对照（第三十八轮）：辨证半写成了既往确诊病在教材里的邻近病（乳蛾 ↔ 喉痹）时，按既往病的发作重写一次。
            // 触发是确定性的（教材写明的西医对应 + 主诉主症 + 教材鉴别病名），不另发核对请求；与收口并行，不占关键路径。
            const historyRedraw = historyStatedUnique && redraw && writtenDiseaseIsTextbookNeighbour(disease, historyStatedUnique, textbookDiseaseDifferentialNames);
            // 定义性表现缺项/教材病名细分确定性触发，其余诊断要点仍用既有提名复核；全程至多重抽一次。
            const diseaseRecord = diseaseRecordContext(safeState);
            const pointsInput = {
              ...diseaseRecord,
              disease,
              recordText: clinicalGroundingText(safeState),
              chiefComplaint: visitReasonInput.chiefComplaint,
              candidates: [...new Set([...textbookDiseasePicks, ...textbookDiseaseDifferentialNames(disease)])],
              allowedDiseases: textbookDiseaseNamesForCase({ sex: safeState.patient.sex, ageYears: diseaseRecord.ageYears }),
            };
            const tasks = [
              checkDiseaseExplainsVisitReason({ ...visitReasonInput, disease, picks: textbookDiseasePicks, diseaseRecord }, transformSignal),
              finishTcmHalf(tcmContent),
              checkDiseaseAgainstDiagnosisPoints(pointsInput, transformSignal),
              redFlagAnalysis || !redraw ? undefined : unsupportedThermalPole(tcmContent, pointsInput.recordText, transformSignal).catch(() => undefined),
            ] as const;
            // Redraw needs only visit and points. Join the original before any
            // second pass mutates shared closure state, even on rejection.
            const finishing = tasks[1];
            const overlap = stageParallelFinalize() && process.env.CDSS_OVERLAP_TCM_REDRAW === "true";
            if (overlap) void finishing.catch(() => undefined);
            const [visit, , points, unsupportedPole] = await Promise.all([tasks[0], overlap ? undefined : finishing, tasks[2], tasks[3]]);
            // 中医病名栏写的是西医病名（第五十七轮）：确定性触发，按主症在教材病名候选里重写一次；新稿病名仍是西医写法时不采用。
            if (redraw && tcmDiseaseFieldHoldsWesternName(disease)) {
              const redrawn = await redraw(westernNameInTcmFieldRedrawInstruction(disease, pointsInput.candidates));
              const redrawnDisease = redrawn ? tcmHalfDiseaseName(redrawn) : "";
              const adopted = Boolean(redrawn && redrawnDisease && !tcmDiseaseFieldHoldsWesternName(redrawnDisease));
              console.info("[tcm-cdss:telemetry] m03_western_name_in_tcm_field", { disease, redrawnDisease: redrawnDisease || null, adopted });
              await finishing;
              if (adopted && redrawn) return finishTcmHalf(redrawn);
            }
            if (visit.status !== "not_covered" && historyRedraw && historyStatedUnique && !(points.status === "mismatch" && (points.kind === "defining_missing" || points.kind === "refinement"))) {
              const redrawn = await redraw!(historyStatedDiseaseRedrawInstruction(disease, historyStatedUnique));
              const redrawnDisease = redrawn ? tcmHalfDiseaseName(redrawn) : "";
              const adopted = Boolean(redrawn && redrawnDisease === historyStatedUnique.disease && diseaseRedrawHasSupportedDefinition(redrawnDisease, nameFromRecord, pointsInput.ageYears));
              console.info("[tcm-cdss:telemetry] m03_history_stated_disease", { disease, stated: historyStatedUnique.disease, redrawnDisease: redrawnDisease || null, adopted });
              const finished = await finishing;
              return adopted && redrawn ? finishTcmHalf(redrawn) : finished;
            }
            if (points.status === "mismatch" && redraw && (visit.status !== "not_covered" || points.kind === "defining_missing" || points.kind === "refinement")) {
              const { redrawn, redrawnDisease, adopted } = await redrawDiseasePointsTcmHalf(pointsInput, points, redraw);
              console.info("[tcm-cdss:telemetry] m03_disease_points_check", { disease, kind: points.kind, better: points.better, redrawnDisease: redrawnDisease || null, adopted });
              const finished = await finishing;
              return adopted && redrawn ? finishTcmHalf(redrawn) : finished;
            }
            // 证名寒热与推荐方寒热相反（第一〇八轮，甲方点名病例「风热犯表证＋桂枝汤」）：确定性触发，按病历重抽一次中医半，
            // 新稿不再相反才采用；仍相反时锚定那一步不锁这首方（formulaThermallyOpposesSyndrome），开方不按它出药。
            const thermal = visit.status !== "not_covered" && redraw ? draftThermalMismatch(tcmContent) : undefined;
            if (thermal && redraw) {
              const redrawn = await redraw(thermalMismatchRedrawInstruction(thermal));
              const adopted = Boolean(redrawn && tcmHalfDiseaseName(redrawn) && !draftThermalMismatch(redrawn));
              console.info("[tcm-cdss:telemetry] m03_thermal_mismatch", { formulas: thermal.names, adopted });
              const finished = await finishing;
              return adopted && redrawn ? finishTcmHalf(redrawn) : finished;
            }
            // 证名写了寒或热、病历里没有一条支持它的表现（第一一〇轮，m03-thermal-support.server.ts）：重抽一次，新稿不再这样写才采用。
            if (visit.status !== "not_covered" && unsupportedPole && redraw) {
              const redrawn = await redraw(unsupportedPoleRedrawInstruction(unsupportedPole));
              const adopted = Boolean(redrawn && tcmHalfDiseaseName(redrawn) && !(await unsupportedThermalPole(redrawn, pointsInput.recordText, transformSignal).catch(() => undefined)));
              console.info("[tcm-cdss:telemetry] m03_unsupported_pole", { syndrome: unsupportedPole.syndrome.slice(0, 20), pole: unsupportedPole.word, adopted });
              const finished = await finishing;
              return adopted && redrawn ? finishTcmHalf(redrawn) : finished;
            }
            if (visit.status !== "not_covered" || !redraw) return finishing;
            const redrawn = await redraw(visitReasonRedrawInstruction(disease, visit));
            const redrawnDisease = redrawn ? tcmHalfDiseaseName(redrawn) : "";
            const adopted = Boolean(redrawn && redrawnDisease && redrawnDisease !== disease && diseaseRedrawHasSupportedDefinition(redrawnDisease, nameFromRecord, pointsInput.ageYears));
            console.info("[tcm-cdss:telemetry] m03_visit_reason_check", { disease, better: visit.better, redrawnDisease: redrawnDisease || null, adopted });
            const finished = await finishing;
            return adopted && redrawn ? finishTcmHalf(redrawn) : finished;
          },
          // 西医半一返回就核对病名与病历已记录内容是否矛盾或说得过细（约 0.8 秒，与中医半并行）；采信则只改病名这一项。红旗病例不用「过细」一类。
          // 同时在西医半自己列出的候选与鉴别里重选主诊断（2026-10-19，western-primary-reselect）：两者并行；换名时对新名称再核对一次。
          // 本例说法核对与上面两件并行，落在它们的结果上（改名后已不在文中的片段跳过）。
          // 诊断依据在病名定稿之后按诊断要点单独写（western-basis-authoring，第三十九轮）：先按核对前的病名起一份与核对并行，病名没变直接用。
          // 病历用带年龄、性别标签行的接地语料：甲方形状里性别年龄常只在结构化字段（实测 8/113 份因「女性」被判病历没写性别）。
          m03WesternHalfTransform: async (westernContent: string, transformSignal: AbortSignal) => {
            const basisContext = { recordText: westernRecord, chiefComplaint: safeState.chiefComplaint || "", redFlag: redFlagAnalysis, claimRecordText: westernClaimRecord };
            const basisDraft = authorWesternBasis(westernContent, basisContext, transformSignal).catch(() => undefined);
            const [aligned, claimRemovals, visitReason] = await Promise.all([
              alignWesternPrimaryAndName(
                westernContent,
                { recordText: westernRecord, patient: { sex: safeState.patient?.sex, age: safeState.patient?.age }, redFlag: redFlagAnalysis },
                transformSignal,
              ),
              decidePatientClaimRemovals(westernContent, { recordText: westernClaimRecord }, "western", transformSignal),
              westernVisitReasonDecision(westernContent, { recordText: westernRecord, chiefComplaint: safeState.chiefComplaint || "", redFlag: redFlagAnalysis }, transformSignal),
            ]);
            // 主诊断的写法收尾：症状层面的名字关联已确诊慢性病，查不到编码的归到 ICD 同义写法（western-name-standard.server.ts）。
            const finalized = await finalizeWesternPrimaryName(
              applyWesternVisitReasonDecision(applyPatientClaimRemovalsToContent(aligned, "western", claimRemovals, westernClaimRecord), visitReason),
              { recordText: westernRecord, redFlag: redFlagAnalysis, chiefComplaint: safeState.chiefComplaint || "" },
              transformSignal,
            );
            return withAuthoredWesternBasis(finalized, basisContext, basisDraft, transformSignal);
          },
        }
      : {}),
    // 合同修复耗尽后的兜底：生成方合同始终不合法（attestation 原因码 not_attempted_no_valid_draft）。
    truncateFallback: signedLimitedDiagnosis(truncatedGateFor("not_attempted_no_valid_draft"), "not_attempted_no_valid_draft"),
    // 同一兜底，但并行西医半解析干净时用它作西医诊断（2026-10-19）。时限与上游不可用两条兜底不走这里。
    truncateFallbackWithWestern: (westernHalfContent: string) =>
      signedLimitedDiagnosis(truncatedGateFor("not_attempted_no_valid_draft"), "not_attempted_no_valid_draft", westernHalfContent),
    // 时限触发是另一回事，标 deadline 而不是「没有合法草稿」：两者的处置（重试 vs 修合同）不同，
    // 焊死在一个预渲染字符串上会让这两类共用一个原因码。
    deadlineFallback: signedLimitedDiagnosis(truncatedGateFor("deadline"), "deadline"),
    authoritativeTruncateFallback: true,
    structuredStage: "diagnose",
    // 不给剂量的病例（红旗未解除，或待优先评估、妊娠哺乳等独立边界）：复诊提示不写「请服完本次的药后复诊」（交付面按它改写，
    // 2026-10-19 验收主集 I 模块）。与开方阶段同一个判据 derivePrescriptionPermission。
    // 剂量一致化（D4）：红旗也给剂量时不算「不给剂量」，复诊走 structuredPriorityEvaluation 的当天评估通道。
    structuredDoseWithheld: ["non_dose_only", "blocked"].includes(derivePrescriptionPermission(gated).candidateMode)
      ? gated.safetyGate?.status === "red_flag" ? "red_flag" : "withheld"
      : undefined,
    // 复诊节点按不给剂量的具体原因写（2026-10-21，doseWithheldFollowupKind）。
    structuredDoseWithheldKind: doseWithheldFollowupKind(gated),
    // 给了剂量但需优先完成临床评估：复诊计划先写去评估（2026-10-24，priorityEvaluationFollowupTarget）。
    structuredPriorityEvaluation: priorityEvaluationFollowupTarget(gated),
    structuredQueueKey: parsed.customer.customerHash,
    // 与 M04 同口径：时钟起在临床事实准备之前，否则那段模型调用不计入 180s 预算。
    structuredOrchestrationStartedAt: orchestrationStartedAt,
    // Structured retries are external model calls. Keep their grounding context on the same
    // deidentified DTO as the primary generation request.
    structuredClinicalContext: clinicalGroundingText(safeState),
    // 事实来源归属要读**受治理字段路径**，光靠接地正文的行结构不够：HIS 直传的字段在正文里
    // 是不带标题的裸行，会被一律猜成「现病史」（2026-08-12 线上实测）。与上一行同一份脱敏 DTO。
    structuredCaseState: safeState,
    structuredPatientAge: authoritativePatientAgeYears(gated),
    // 复诊提示里的急症表现按本例可能出现的人群写（月经/孕哺类项目不给男性、12 岁以下、60 岁及以上、已绝经者；交付面 followupSignsForPopulation）。
    structuredHerbBoundaryAudience: { reproductive: reproductiveAdviceRelevant(gated), pregnancy: pregnancyAdviceRelevant(gated), ageYears: authoritativePatientAgeYears(gated) ?? null },
    structuredLineagePreference: safeState.tcmLineagePreference,
    ...(lineageEntryScope ? { structuredLineageEntryScope: lineageEntryScope } : {}),
    // 这里不再预算「生成前短名单」：enforceRetrievedM03FormulaSelection 明确 `void` 掉了它
    // （方名锁定只认签名证候的 positiveSufficiency，症状召回证明不了充分性）。原先这一行是一次
    // 完整的 1796 方目录扫描 + 滑窗索引匹配，结果全程未被使用，且入参与真正喂给模型的短名单
    // 不同口径（不带 recallHint），读代码时会误以为「模型只能从检索短名单里选」。
    diagnoseSignatureContext: buildDiagnoseContractSignatureContext(gated),
    m03FinalRationaleRequestRef: requestRef,
    outputTransform: buildEvidenceOutputTransform(
      evidenceContext,
      (content) => {
        const sanitized = sanitizeUngroundedRedFlagNegations(content, safeState);
        // 警示横幅在最终可见正文最前（sentinel 与签名载荷不受影响）：红旗/既往背景等
        // 确定性判定必须比任何模型内容先被医生看到。
        return initialSafetyBanner ? `${initialSafetyBanner}${sanitized}` : sanitized;
      },
      safeState,
      // 服务端写的教材证型行、《中医诊断学》辨证要点出处逐条核验后放行（证素核对的节点标签）。
      governedEvidenceSourceVerified,
    ),
  });
  // 本机逐步记录（CDSS_LINEAGE_TRACE_DIR，生产不开）另挂一层，不改预取那一层的写法。
  const response = lineageTrace ? tapFinalStageContent(streamed, (finalContent) => {
    const reasoning = parseReasoningV2(finalContent);
    if (!reasoning?.contractSignature) {
      lineageTrace("m03_unsigned", {});
      return;
    }
    const names = reasoning.overview.recommendedFormulaNames ?? [];
    lineageTrace("m03_signed", {
      direction: reasoning.overview.recommendedFormulaDirection,
      locked: executableFormulaCompilationReferences(names).map(({ formulaName, source }) => ({ name: formulaName, book: source })),
      names, applicable: reasoning.lineageAdaptation?.applicable,
    });
  }) : streamed;
  // M03 签名完成即预取本例 M04 的规划器与 EviMed 检索（stage-prefetch.server.ts）。只写缓存。
  return tapFinalStageContent(response, (finalContent) =>
    prefetchPrescribeInputsFromSignedDiagnose(gated, finalContent, parsed.customer.customerId));
}

type ThermalMismatch = { syndrome: string; names: string[] };

/** 中医半草稿里证名寒热与推荐方寒热相反（第一〇八轮）。 */
function draftThermalMismatch(content: string): ThermalMismatch | undefined {
  const overview = parseDiseaseRedrawDraft(content)?.overview as { primarySyndrome?: unknown; secondarySyndromes?: unknown; recommendedFormulaDirection?: unknown } | undefined;
  if (!overview) return undefined;
  const syndromes = [overview.primarySyndrome, ...(Array.isArray(overview.secondarySyndromes) ? overview.secondarySyndromes : [])].map((value) => String(value || ""));
  const names = directionFormulasThermallyOpposed(syndromes, String(overview.recommendedFormulaDirection || ""));
  return names.length ? { syndrome: String(overview.primarySyndrome || "").trim(), names } : undefined;
}

function thermalMismatchRedrawInstruction(mismatch: ThermalMismatch): string {
  return `上一稿证名「${mismatch.syndrome}」与推荐方「${mismatch.names.join("、")}」寒热相反（热证配了温性或辛温解表方，或寒证配了寒凉或辛凉解表方）。请按病历重新核对寒热：病历里的寒热表现支持哪一侧，证名、治法与推荐方就都落在这一侧，三者不能寒热相反；其余按原要求输出。`;
}

// 临床请求与响应都加密留存（用户 2026-10-26 D3），见 request-archive.server.ts。
export const POST = withClinicalResponseArchive(handlePost);
