import { createHash } from "node:crypto";
import { bindVerifiedLineagePreference } from "@/lib/lineage-entry-formulas";
import { lineageFormulaAdviceForCase } from "@/lib/lineage-entry-pick.server";
import { formatLineageFormulaAdvice } from "@/lib/lineage-entry-prompt";
import { lineageLabel } from "@/lib/tcm-lineages";
import { m04ModificationAuthoringExpected, prepareM04CandidateContent } from "@/lib/m04-final-delivery.server";
import { requiredPrecautionsForCase, requiredPrecautionsPromptSection } from "@/lib/required-precautions.server";
import { governedEvidenceSourceVerified } from "@/lib/governed-evidence-sources.server";
import { textbookDietPromptSection } from "@/lib/tcm-nondrug-textbook-plan.server";
import { prescribeWorkingPriorReasoning, sanitizePrescribeCaseStateForModel } from "@/lib/prescribe-working-reasoning";
import { plannedLocalProblemChoices, signedModificationQuotes } from "@/lib/m04-proposal-compiler";
import { prefetchAssessFollowupFromDraftCandidate, prefetchAssessFollowupFromSignedPrescribe, tapFinalStageContent } from "@/lib/stage-prefetch.server";
import { callDiagnosisStream, markTransparentFormulaDeclassification, primaryTextMaxPromptChars } from "@/lib/diagnosis-api";
import { m04SalvageTelemetry, salvageM04Content } from "@/lib/m04-salvage";
import { coalesceStageResponse, stageRequestFingerprint, regenerateFreshRequested } from "@/lib/stage-result-coalescing.server";
import { appendEvidenceContext, buildCdssEvidenceContext, buildEvidenceOutputTransform } from "@/lib/cdss-evidence-context";
import { assistedPolarityDecisions } from "@/lib/polarity-negation-assist.server";
import { buildPrescribePrompt } from "@/lib/diagnosis-prompts";
import { diagnoseReasoningFromState } from "@/lib/diagnosis-parse";
import { parseReasoningV2 } from "@/lib/reasoning-terminology.server";
import { readCustomerBoundCaseStateRequest } from "@/lib/diagnosis-request";
import { pediatricDoseRuleGuidance, pediatricDoseRuleSummary, pediatricRestrictedHerbNames } from "@/lib/pediatric-dose-rule";
import { chpPregnancyCautionHerbNames, chpPregnancyHerbTier, chpPregnancyProhibitedHerbNames, formulaBaseHerbsBarredInPregnancy } from "@/lib/conception-herb-policy.server";
import { assessPregnancyState, isPositiveOrPossibleClinicalState } from "@/lib/clinical-state";
import { formulaBaseHerbsBarredForCase } from "@/lib/formula-base-herbs-barred.server";
import { activeBleedingM04Rule } from "@/lib/active-bleeding-treatment";
import { herbRecordCautionPromptSection, textbookBaseIngredients } from "@/lib/herb-record-caution";
import { textbookRowForSyndrome } from "@/lib/tcm-textbook-syndromes";
import { ageImplausibleReproductiveNotice, auxiliaryReportForeignPersonNotice, authoritativePatientAgeYears, pregnancyAdviceRelevant, reproductiveAdviceRelevant, buildSafetyAdvisoryBanner, buildSafetyLimitedPrescription, clinicalGroundingText, currentAntithromboticTherapyRecorded, derivePrescriptionPermission, doseWithheldFollowupKind, priorityEvaluationFollowupTarget, isEmergencyLimitedDiagnosis, markdownNdjsonResponse, mergePrescriptionReviewItems, prescriptionReviewItemsText, NON_DOSE_PRESCRIPTION_MARKER, sanitizeUngroundedRedFlagNegations, withSafetyGate, registerActiveBleedingRedFlags, registerCurrentAntithromboticTherapy, activeBleedingInGroundingText, activeBleedingWording, trustedInputText } from "@/lib/diagnosis-safety";
import { applyRestoredGovernedFormulaIdentity, formulaCompilationContractIssue, formulaNamesWithoutExecutableDoseCompilation } from "@/lib/tcm-formula-provenance";
import { enrichPrescriptionProvenance } from "@/lib/tcm-formula-provenance.server";
import { registerVerifiedFormulaChoice } from "@/lib/tcm-formula-indications";
import { applyDeterministicDecoctionMethod, applyDeterministicHerbFunctions, synchronizeVisibleClinicalSummary } from "@/lib/diagnosis-visible-summary";
import { reconcileRecordedHistoryClaimsInPrescribeContent, recordedHistoryFields } from "@/lib/record-history-consistency";
import { reviewTreatmentCards, type TreatmentReview } from "@/lib/tcm-treatment-card-review.server";
import { prescriptionReviewCacheSuffix, scheduledTreatmentCardReview } from "@/lib/m04-final-content-policy";
import { applyTcmTreatmentCapabilityPriority, homeAcupointAuthoringInputForCase } from "@/lib/tcm-treatment-capabilities.server";
import { authorHomeAcupointCare, type AuthoredHomeAcupoint } from "@/lib/home-acupoint-authoring.server";
import { rationaleFindingsChecklist } from "@/lib/rationale-findings-checklist";
import { herbBarredForCase, m03SafetyContractIssue, m04SafetyContractIssue, m04SemanticIssue, transparentFormulaTherapyIssue } from "@/lib/diagnosis-stage-contract";
import { isM04FinalizerDeferredLabelIssue, isSafetyRejection } from "@/lib/diagnosis-rejection-tiers";
import { buildPrescribeCaseRuleContext, isKnownTcmHerbName } from "@/lib/tcm-knowledge";
import { buildPrescribePromptV2, caseRulesFromKnowledgeContext, m04V2PromptEnabled, m04V2TimingHint, plannedMedicineRecords } from "@/lib/m04-prompt-v2";
import { enforceReviewedPrescriptionOutput } from "@/lib/prescription-output-safety";
import type { ClinicalReasoningResultV2, SafetyGate } from "@/lib/diagnosis-types";
import { applyPrescribeContractSignature, buildDiagnoseContractSignatureContext, buildPrescribeContractSignatureContext, contractBindingIdentity, signDiagnoseReasoning, verifyDiagnoseReasoningSignature } from "@/lib/reasoning-contract-signature";
import { contractProvenanceAdvisory, recordContractProvenance } from "@/lib/contract-provenance";
import { CLINICAL_FACTS_SIGNED_CHAIN_CACHE_TTL_MS, hasUnconfirmedUnclearEncounterScope, maybeAttachClinicalFactsBackstop } from "@/lib/clinical-facts-runtime";
import { semanticRedFlagsForBanner } from "@/lib/banner-semantic-red-flags.server";
import { isLimitedM03NotPrescribable } from "@/lib/his-prescription-validation";
import { recordMedicinePlan } from "@/lib/model-adoption.server";
import { planEvidenceBoundMedicineCandidates } from "@/lib/medicine-candidate-planner.server";
import { buildDrugInventoryPromptContext } from "@/lib/drug-inventory.server";
import { m04AttemptKey } from "@/lib/m04-retry-policy";
import { buildDeterministicFormulaReferenceFallback } from "@/lib/m04-deterministic-fallback";
import { compactEvidenceContextForPrompt, m04EvidencePromptBudgetChars, m04ExternalEvidenceSoftDeadlineMs, promptSectionHeaders } from "@/lib/prompt-budget";
import { declassifyAndDropOpposingM04CandidateHerbs, withoutPrecautionsNamingAbsentHerbs } from "@/lib/m04-modification-safety";
import { applyHerbCautionHits, checkHerbCautions, herbCautionSessionFor } from "@/lib/herb-caution-check.server";
import { m04CautionMergeWaitMs, m04V2CallBudgetEnabled } from "@/lib/m04-v2-policy";
import { onceInRequest } from "@/lib/m04-request-once";
import { textbookPregnancyRestrictedHerbNames } from "@/lib/herb-textbook-identity";
import { buildSimilarModernCaseContext } from "@/lib/modern-case-exemplars.server";
import { memoizedScopeText, setModelCallMemoRecordRef, setRegenerationFallbackSection } from "@/lib/model-call-memo.server";
import {
  prescribeAnchorApplies, prescribeAnchorDifference, prescribeAnchorFromReasoning, prescribeAnchorPromptSection,
  readPrescribeAnchor, rememberPrescribeAnchor, type PrescribeRegenerationAnchor,
} from "@/lib/regeneration-anchor.server";
import { withClinicalResponseArchive } from "@/lib/request-archive.server";

/** 把驳回码里的 `herb_<下标>` 还原成药名，仅用于服务端日志定位。 */
function rejectedHerbName(issue: string, reasoning: ReturnType<typeof parseReasoningV2>): string | undefined {
  const index = Number(issue.match(/herb_(\d+)/)?.[1]);
  if (!Number.isInteger(index)) return undefined;
  const herb = reasoning?.formula?.candidates?.[0]?.herbs?.[index];
  const name = typeof herb?.name === "string" ? herb.name.trim() : "";
  return name || undefined;
}

type ParsedStageRequest = Extract<Awaited<ReturnType<typeof readCustomerBoundCaseStateRequest>>, { ok: true }>;

/**
 * 只复用正常形成的候选方药：签名剂量页，或独立硬边界收回剂量的非剂量页（由病例内容决定，
 * 同输入同结果）。超时、中断、上游故障、合同驳回的非剂量页下次照常重算。
 */
function prescribeResultReusable(content: string): boolean {
  if (!content.includes("<!-- DIAGNOSIS_JSON_START -->") && !content.includes(NON_DOSE_PRESCRIPTION_MARKER)) return false;
  if (!content.includes(NON_DOSE_PRESCRIPTION_MARKER)) return true;
  return content.includes("CDSS_REASON_CODE:dose_authorization_withheld");
}

async function handlePost(req: Request) {
  // The browser gives the complete request 210s. Start the server's 180s M04 orchestration clock
  // before clinical-fact/evidence preparation so the stream can still deliver its fail-closed
  // fallback inside that browser margin instead of being cut off as an HTTP 0 abort.
  const orchestrationStartedAt = Date.now();
  const parsed = await readCustomerBoundCaseStateRequest(req);
  if (!parsed.ok) return parsed.response;
  const submittedPriorReasoning = diagnoseReasoningFromState(parsed.caseState);
  if (!submittedPriorReasoning) {
    return Response.json({ error: "缺少辨病辨证结果，请重新生成辨病辨证后再进入候选方药。" }, { status: 409 });
  }
  // 阶段指纹有意忽略绑定病例编号的签名字节。验签结论会影响来源提示，须在并入和回放前区分。
  const priorVerified = verifyDiagnoseReasoningSignature(submittedPriorReasoning, parsed.caseState);
  const provenanceKey = createHash("sha256")
    .update(stageRequestFingerprint("prescribe", parsed.customer, parsed.caseState))
    .update(priorVerified ? "|m03-verified" : "|m03-unverified")
    .digest("hex");
  // 同一租户、同一病例内容（含相同 M03 验签结论）的请求只算一次：进行中并入、已完成复用；调用方断开
  // 不中止计算（stage-result-coalescing.server.ts）。显式重抽：x-cdss-regenerate: force 或 ?regenerate=force。
  const regenerate = regenerateFreshRequested(req);
  // 强制重新生成：同一份病历上一次交付的处方作基准（regeneration-anchor.server.ts）。读不到就照常生成。
  const regenerationAnchor = regenerate
    ? await readPrescribeAnchor(parsed.customer, parsed.caseState).catch(() => undefined)
    : undefined;
  // 发版后为什么重抽：登记本次病历输入身份，主生成未命中时日志写出提示词哪一段变了（model-call-memo.server.ts）。
  setModelCallMemoRecordRef("prescribe", parsed.caseState);
  return coalesceStageResponse({
    stage: "prescribe",
    key: provenanceKey + prescriptionReviewCacheSuffix(),
    bypass: regenerate,
    compute: (signal) => computePrescribe(parsed, signal, orchestrationStartedAt, submittedPriorReasoning, priorVerified, regenerationAnchor),
    cacheable: prescribeResultReusable,
    // 每次真实算出的可复用处方都留作下一次重新生成的基准。
    onReusableResult: (content) => rememberPrescribeAnchor(parsed.customer, parsed.caseState, content, diagnoseReasoningFromState(parsed.caseState)),
    // 复用给另一病例编号时按本次请求重新签名（本次 M03 核验不过则照常重算）；非剂量页没有签名。
    bindingId: contractBindingIdentity(parsed.caseState),
    rebindFinalContent: (content) => content.includes("<!-- DIAGNOSIS_JSON_START -->")
      ? applyPrescribeContractSignature(content, buildPrescribeContractSignatureContext(parsed.caseState))
      : content,
  });
}

async function computePrescribe(
  parsed: ParsedStageRequest,
  signal: AbortSignal,
  orchestrationStartedAt: number,
  submittedPriorReasoning: NonNullable<ReturnType<typeof diagnoseReasoningFromState>>,
  priorVerified: boolean,
  regenerationAnchor?: PrescribeRegenerationAnchor,
): Promise<Response> {
  // 上次的处方是在同一组辨证结论下开的才作基准；交给模型调用层，在没有「同内容上一次输出」时兜底（model-call-memo.server.ts）。
  const applicableRegenerationAnchor = prescribeAnchorApplies(regenerationAnchor, submittedPriorReasoning) ? regenerationAnchor : undefined;
  setRegenerationFallbackSection(applicableRegenerationAnchor ? prescribeAnchorPromptSection(applicableRegenerationAnchor) : undefined);
  // 签名只标注、不拦截（owner 2026-10-12；contract-provenance.ts）。回传的 M03 与本系统签发版本
  // 不一致时（HIS 改过、未原样回传、换了病例编号），按回传内容继续：在本次请求内把它换绑到当前
  // 病例，后续编排与 M04 签名照常进行；结果开头附来源提示。内容本身不合法（不是一份 M03）才拒绝。
  let signedPriorReasoning = submittedPriorReasoning;
  if (!priorVerified) {
    try {
      signedPriorReasoning = signDiagnoseReasoning(submittedPriorReasoning, buildDiagnoseContractSignatureContext(parsed.caseState));
    } catch {
      return Response.json({ error: "辨病辨证结果内容不完整，无法据此生成候选方药，请重新生成辨病辨证后再进入候选方药。" }, { status: 409 });
    }
    recordContractProvenance("prescribe", ["m03_unverified"]);
  }
  // A deterministic hard red flag already imposes the strongest prescription boundary. Avoid an
  // unnecessary semantic-model round trip before signature verification and the non-dose response.
  const deterministicGate = withSafetyGate(parsed.caseState);
  // A signed M03 with no syndrome resolution and no pathogenesis chain is a server-owned limited
  // contract. It can never authorize dose generation, so close M04 before any external model call.
  // 判据与 HIS 写回同源（isLimitedM03NotPrescribable）。红旗状态 = 安全门 ∨ 签名 M03 自己记下的
  // 急症收口（isEmergencyLimitedDiagnosis，构造器常量），不再对服务端自己写的占位文案
  // （「急危重|急症」「呼叫120|转急诊」）做正则反推（2026-09-25）。两者在黄金红旗矩阵上逐例同判；
  // 取「或」是因为签名记下的红旗只可追加、不可降级（语义事实未随请求带回时安全门会变成非红旗）。
  // 交付的辨证结果不带症状依据（delivered-surface.ts）；开方阶段核对随证加减的触发症状时仍需要它。
  // 签名已按回传内容核验完毕，这里才按病历现病史的肯定分句补回（仅本次请求内存，交付前再次清空）。
  // 服务端的有限结论自带红旗发现，不补。
  // 签名上下文仍用回传的那份（未补回事实）：补回只改内存里的工作副本，不能让 M04 的签名绑到一份调用方手里没有的 M03。
  const deliveredSignedPriorReasoning = signedPriorReasoning;
  signedPriorReasoning = prescribeWorkingPriorReasoning(parsed.caseState, signedPriorReasoning);
  if (priorVerified) bindVerifiedLineagePreference(signedPriorReasoning, parsed.caseState.tcmLineagePreference);
  if (isLimitedM03NotPrescribable(signedPriorReasoning)) {
    const signedEmergency = isEmergencyLimitedDiagnosis(signedPriorReasoning);
    const emergencyLimited = signedEmergency || deterministicGate.safetyGate?.status === "red_flag";
    // The signed limited M03 keeps the concrete red-flag findings in supportingFacts; the primary
    // name is only the generic "急危重症风险待排除" placeholder and must not replace them. A
    // non-emergency limited M03 lists the chief complaint there instead, so the gate supplies them.
    const emergencyRedFlags = !signedEmergency
      ? deterministicGate.safetyGate?.redFlags || []
      : signedPriorReasoning.westernDiagnosis.primary.supportingFacts.length > 0
        ? signedPriorReasoning.westernDiagnosis.primary.supportingFacts
        : [signedPriorReasoning.westernDiagnosis.primary.name];
    return markdownNdjsonResponse(buildSafetyLimitedPrescription({
      status: emergencyLimited ? "red_flag" : "needs_information",
      allowDiagnosis: true,
      allowDosePrescription: false,
      action: emergencyLimited ? "refer_or_emergency" : "complete_before_prescription",
      missingItems: signedPriorReasoning.management?.mustCollect || [],
      redFlags: emergencyLimited ? emergencyRedFlags : [],
      reasons: [
        signedPriorReasoning.overview.primarySyndromeResolutionReason || "M03未形成可采纳的当前证候与病机链。",
        ...(signedPriorReasoning.management?.redFlagLoop ? [signedPriorReasoning.management.redFlagLoop] : []),
      ],
    }, "m03_unstable"));
  }
  const caseState = deterministicGate.safetyGate?.status === "red_flag"
    ? parsed.caseState
    // The M03 signature above binds this exact record. Reusing its signed semantic pre-check for
    // the bounded M03→M04 chain avoids turning an unchanged 150s-old empty result into two fresh
    // model calls just because M03 itself legitimately consumed the 180s orchestration budget.
    : await maybeAttachClinicalFactsBackstop(parsed.caseState, undefined, signal, {
        cacheTtlOverrideMs: CLINICAL_FACTS_SIGNED_CHAIN_CACHE_TTL_MS,
      });
  const gated = withSafetyGate(caseState);
  // 确定性红旗时跳过了语义事实层，横幅另取一次语义红旗并进去（与辨证路由同一做法，banner-semantic-red-flags.server.ts）：
  // 只进横幅，不改安全门与任何判定。与下面的生成前准备并行，最多等 1.5 秒。
  const bannerSemanticRedFlags = deterministicGate.safetyGate?.status === "red_flag"
    ? semanticRedFlagsForBanner(parsed.caseState)
    : Promise.resolve([] as string[]);
  const permission = derivePrescriptionPermission(gated);
  const limitedInformation = gated.completeness.level !== "C" || gated.safetyGate?.status !== "ready" ||
    permission.candidateMode === "limited_dose" || permission.candidateMode === "non_dose_only";
  // ── 「不给剂量」不再等于「不给候选」（owner 决策 2026-09-13）──────────────────────
  //
  // 剂量授权仍然是一根独立的硬边界轴（红旗未解除 / 儿科体重缺失 / 妊娠哺乳阳性 /
  // 语义筛查不可用），不能放行剂量——这一条不变。变的是**它不再顺带取消候选生成**：
  // 此前本分支在任何模型调用之前就返回一页固定说明，整条候选生成环节被跳过。
  // 222 例实测 published_case-82：M03 已有气血亏虚工作判断与 2 个病机节点，M04 一味药未生成。
  //
  // 现在照常完整生成、修复、校验、保留候选，最终交付走服务端的**非剂量投影**
  // （药味、君臣佐使、方义、适用边界、调护全部可见；剂量/用法/疗程由服务端剥离）。
  // candidateMode=blocked 只有「缺主诉」一种来源——那是真的无从生成，维持原页。
  const doseWithheldReasons = permission.candidateMode === "non_dose_only"
    ? Array.from(new Set(permission.reasons.length > 0 ? permission.reasons : ["本例剂量授权未开放"]))
    : [];
  if (permission.candidateMode === "blocked") {
    const gate: SafetyGate = {
      status: gated.safetyGate?.status || "needs_information",
      allowDiagnosis: true,
      allowDosePrescription: false,
      action: gated.safetyGate?.status === "red_flag" ? "refer_or_emergency" : "complete_before_prescription",
      missingItems: Array.from(new Set([...(gated.safetyGate?.missingItems || []), ...permission.reasons])),
      redFlags: gated.safetyGate?.redFlags || [],
      reasons: ["当前病例可继续完成辨病辨证、调护和非药物治疗建议，但不生成具体剂量。"],
    };
    // blocked 的唯一来源是缺主诉（derivePrescriptionPermission 与此处读同一主诉字段），
    // 所以机器码恒为 missing_chief_complaint。
    return markdownNdjsonResponse(buildSafetyLimitedPrescription(gate, "missing_chief_complaint"));
  }
  // 横幅触发不能挂在 candidateMode 上：红旗的剂量收回走 non_dose_only，但若由
  // CDSS_REDFLAG_DOSE_AUTHORIZATION=allow 放行剂量，红旗病例的 M04 就成了唯一没有警示的输出。
  // 直接读安全门状态——它是检测层的原始信号。
  const advisorySafetyNotes = gated.safetyGate?.status === "red_flag"
    ? (permission.reasons.length > 0 ? permission.reasons : ["当前病例存在未解除的安全或信息完整性提示"])
    : [];
  // M03 的结构化合同是阶段间的唯一辨证充分度依据。可见正文中的鉴别或管理建议（例如
  // “完善甲功后再评估”）不能反向否定一份已包含主证、病机链和治法的有效结构化辨证。
  // 必须注入 isSafetyRejection 谓词——辨证侧带批注受理时豁免的 T2 码（链节点措辞/接地字面/
  // 随访表述），在这里用无谓词严格口径复检会把**完全正常的签名 M03**再判死，M04 直接拒绝
  // 出方（实测 28 例新病历中 3 例：证型病机俱全却收到「缺少有效的西医诊断」0 味页）。
  // 这是「一处受理、他处复判」同一结构分叉的又一处；受理与复检必须同口径。
  // 判据算出的是**具体哪一条合同不满足**，此前只当布尔用：不进日志、不进原因码，
  // 医生看到的永远是同一句「缺少有效的西医诊断…」，服务端也无从归因。
  // 与本仓 finalized M03 rejected 只报文档质量码、不报管事的安全码是同一种毛病
  // （2026-08-16 已修那一处，这一处是同族第二处）。现在把码打出来。
  const priorM03SafetyIssue = m03SafetyContractIssue(
    signedPriorReasoning, clinicalGroundingText(gated), isSafetyRejection);
  if (priorM03SafetyIssue) {
    console.warn("[tcm-cdss:model] M04 refused: signed M03 failed safety contract recheck", {
      stage: "prescribe",
      issue: priorM03SafetyIssue,
    });
    const gate: SafetyGate = {
      status: "needs_information",
      allowDiagnosis: false,
      allowDosePrescription: false,
      action: "complete_before_prescription",
      missingItems: ["M03辨病辨证结果"],
      redFlags: [],
      reasons: ["缺少有效的西医诊断、中医证候与病机关联结果，不能直接生成剂量级候选处方。"],
    };
    return markdownNdjsonResponse(buildSafetyLimitedPrescription(gate, "m03_unstable"));
  }
  const governedFormulaNames = signedPriorReasoning.overview.recommendedFormulaNames || [];
  const unavailableFormulaNames = formulaNamesWithoutExecutableDoseCompilation(governedFormulaNames);
  const formulaMode = signedPriorReasoning.overview.formulaSelectionMode || "none";
  const noExecutableFormulaPath = governedFormulaNames.length > 0 && (
    formulaMode === "alternatives"
      ? unavailableFormulaNames.length === governedFormulaNames.length
      : unavailableFormulaNames.length > 0
  );
  // 锁定方缺剂量基准不作废本次生成：转自拟组方路径（提示词明示不得沿用该方名身份），
  // 方名方向保留给医生参考。

  const trustedGated = { ...gated, reasoningDiagnose: signedPriorReasoning };
  const safeState = sanitizePrescribeCaseStateForModel(trustedGated);
  const groundingText = clinicalGroundingText(safeState);
  const structuredClinicalContext = [
    groundingText,
    safeState.patient.sex ? `患者性别：${safeState.patient.sex}` : "",
    // 接地语料已带服务端标签化的权威年龄（含月龄小数年）时不再补第二行：patient.age 可能是「8个月」，
    // 拼成「8个月岁」既难看，又会让两处年龄各说各的（儿童折算档位读的是第一处）。
    safeState.patient.age != null && !/患者年龄\s*[:：]/.test(groundingText) ? `患者年龄：${safeState.patient.age}岁` : "",
  ].filter(Boolean).join("\n");
  // 本次闸门（含事实层）的出血类红旗按接地正文登记：开方核对与定稿剔除只拿得到正文，凭正文重算会丢掉靠结构化生命体征
  // 才成立的红旗（第二十三轮 C062），活血化瘀药就漏剔了。
  registerActiveBleedingRedFlags([groundingText, structuredClinicalContext, clinicalGroundingText(gated)], gated.safetyGate?.redFlags || []);
  // 在用抗凝或抗血小板药同理：事实层筛查读出的在用药（出院带药等写法）只在整份病例上读得到。
  registerCurrentAntithromboticTherapy([groundingText, structuredClinicalContext, clinicalGroundingText(gated)], gated);
  // 签名核验通过的辨证结果锁的方，开方各处不按字面重判（同一登记，按本阶段用到的几份接地正文各登一次）。
  if (priorVerified) registerVerifiedFormulaChoice([groundingText, structuredClinicalContext, clinicalGroundingText(gated)], signedPriorReasoning.overview?.recommendedFormulaNames || []);
  // 居家穴位保健由小模型按本例选穴（home-acupoint-authoring.server.ts）：只依赖已签名的辨证与病历，开方一开始就发出，与 M04 并行；
  // M04 候选定稿时等它（m04CandidateTransform），输出变换里排版。技术规范段落给不出（红旗、儿童、妊娠等）时不发请求。
  const homeAcupointInput = homeAcupointAuthoringInputForCase(
    signedPriorReasoning,
    safeState,
    [String(safeState.chiefComplaint || ""), ...rationaleFindingsChecklist(safeState)],
  );
  const homeAcupointAuthoring = homeAcupointInput ? authorHomeAcupointCare(homeAcupointInput, signal).catch(() => undefined) : Promise.resolve(undefined);
  let cardReview: TreatmentReview | undefined;
  let authoredHomeAcupoint: AuthoredHomeAcupoint | undefined;
  // 本次请求里已核过的治疗项目（键是项目内容；诊断与病历在一次请求里不变）。只在调用减量开着时用。
  const cardReviewsByCards = new Map<string, Promise<TreatmentReview | undefined>>();
  // 口语否定增补：**必须传 signal**。此前漏传，医生中断请求后它仍会空转满 6s
  // 才自己超时——diagnose 路由（:83）一直是传的，两条路径写法不同源。
  //
  // 规划器和旧版证据段共用一份 assistedNegations；v2 直接复用规划器选中的证据行，
  // 而 EviMed 那条慢腿不依赖它。原写法把两者串成一条 then 链，等于让 EviMed 白等 6s。
  const assistedNegationsPromise = assistedPolarityDecisions(safeState, signal);
  // 前置各段计时（2026-09-27）：规划器链（模型 + 西药说明书精确检索）与证据链（EviMed）各自耗时，
  // 此前只能从「规划器结束到提示词压缩日志」之间的 3.5s 空白推断。只记毫秒数。
  const preModelTimings: Record<string, number> = { prepared: Date.now() - orchestrationStartedAt };
  const [medicinePlan, baseEvidenceContext, inventoryContext, lineageAdvice] = await Promise.all([
    // 规划器与证据段的本地中成药检索用同一份口语否定增补（编号一致）；增补多半已被辨证阶段缓存，几乎不等。
    assistedNegationsPromise
      .then((assistedNegations) => planEvidenceBoundMedicineCandidates(safeState, parsed.customer.customerId, signal, assistedNegations))
      .then((value) => { preModelTimings.planner = Date.now() - orchestrationStartedAt; return value; }),
    assistedNegationsPromise.then((assistedNegations) => {
      // v2 瘦提示（m04-prompt-v2.ts）不带 EviMed 与全量索引：证据段不进提示词，也就不再发检索（第五十五轮起 M04 的 EviMed 多与本例无关）。
      if (m04V2PromptEnabled()) return "";
      const softDeadline = m04ExternalEvidenceSoftDeadlineMs();
      return buildCdssEvidenceContext(safeState, "prescribe", assistedNegations, signal, {
        externalSoftDeadlineMs: softDeadline == null
          ? undefined
          : Math.max(0, softDeadline - (Date.now() - orchestrationStartedAt)),
        externalEvidenceMemo: (compute) => memoizedScopeText("external_evidence_prescribe", [
          trustedInputText(safeState),
          signedPriorReasoning?.overview?.tcmDiseaseName,
          signedPriorReasoning?.overview?.primarySyndrome,
          signedPriorReasoning?.westernDiagnosis?.primary?.name,
          signedPriorReasoning?.therapy?.overallMethod,
        ], compute),
      });
    })
      .then((value) => { preModelTimings.evidence = Date.now() - orchestrationStartedAt; return value; }),
    // 院内库存可得性（甲方 2026-08-05 入站药品同步）。未导入库存时返回空串，
    // 提示词与导入前逐字节相同——可得性不是安全控制，缺数据不得改变链路行为。
    buildDrugInventoryPromptContext(parsed.customer.customerId),
    priorVerified ? lineageFormulaAdviceForCase(safeState, signedPriorReasoning) : [],
  ]);
  recordMedicinePlan(medicinePlan.candidates);
  const evidenceContext = [baseEvidenceContext, medicinePlan.evidenceContext].filter(Boolean).join("\n\n");
  // 相似现代医案参考（modern-case-exemplars.server.ts）：按已签名病名、证候、治法与病历检索，引导 + 问责。
  const similarCases = buildSimilarModernCaseContext(safeState, "prescribe");
  if (similarCases.cases.length > 0) {
    console.info("[tcm-cdss:knowledge] similar_modern_cases", { stage: "prescribe", count: similarCases.cases.length, topScore: similarCases.cases[0].score });
  }
  // v2 用瘦提示，v1 提示词不再拼（只在 v1 用）。
  const basePrompt = m04V2PromptEnabled() ? "" : buildPrescribePrompt(safeState, {
    similarCasesContext: similarCases.context,
    lineageFormulaAdvice: formatLineageFormulaAdvice(lineageAdvice, lineageLabel(safeState.tcmLineagePreference)),
  });
  const promptSuffixes = inventoryContext ? [inventoryContext] : [];
  // 本例注意事项必须写到的项目（自服药与本方的重叠、产后哺乳、丹毒抗感染）：逐项告诉模型，交付面再逐项核对、漏写的补上。
  const requiredPrecautions = requiredPrecautionsForCase(gated, signedPriorReasoning);
  if (requiredPrecautions.length > 0) {
    const timing = m04V2PromptEnabled() && requiredPrecautions.some(item => item.kind === "administration_and_diet" && item.administration)
      ? m04V2TimingHint(signedPriorReasoning.therapy, governedFormulaNames, structuredClinicalContext)
      : undefined;
    promptSuffixes.push(requiredPrecautionsPromptSection(requiredPrecautions, timing));
  }
  // 本证饮食参考（《中医食疗学》分证食疗原则与推荐食材；对不上分证时为空，提示词不变）。
  const dietGuidance = signedPriorReasoning?.stage === "diagnose"
    ? textbookDietPromptSection({
      diseaseNames: [signedPriorReasoning.overview?.tcmDiseaseName || ""].filter(Boolean),
      westernNames: [signedPriorReasoning.westernDiagnosis?.primary?.name || ""].filter(Boolean),
      signedSyndromeText: [signedPriorReasoning.overview?.primarySyndrome, ...(signedPriorReasoning.overview?.secondarySyndromes || [])].filter(Boolean).join("；"),
    })
    : "";
  if (dietGuidance) promptSuffixes.push(dietGuidance);
  const reviewItems = mergePrescriptionReviewItems(permission.reasons, gated.safetyGate?.missingItems);
  const reviewItemsText = prescriptionReviewItemsText(reviewItems);
  const informationNotice = limitedInformation
    ? [
        "## 信息完整性边界",
        `处方前请核实以下事项：${reviewItemsText}。`,
      ].join("\n")
    : "";
  const pediatricDose = permission.pediatricDose;
  const pediatricNotice = pediatricDose
    ? ["## 儿童用药说明", ...[pediatricDoseRuleSummary(pediatricDose), ...pediatricDoseRuleGuidance(pediatricDose)].map((line) => `- ${line}`)].join("\n")
    : "";
  if (pediatricDose) {
    // 儿童剂量走年龄分数法（pediatric-dose-rule）：提示词里各药的 [min-max g] 是成人药典区间，模型必须自己折算；
    // 服务端在合同（成人区间不再适用）与编译（超出折算上限按上限截取并注明）两处按同一档位核对。
    const restricted = pediatricRestrictedHerbNames(pediatricDose);
    promptSuffixes.push(`【儿童剂量】${pediatricDoseRuleSummary(pediatricDose)}。前文各药的 [min-max g] 与「服务端方剂目录编译基准」里的克数都是**成人**用量：请把每味药折算为成人一般用量×${pediatricDose.fractionText}（可低于成人下限；绝不得超过该药成人上限×${pediatricDose.fractionText}），药味多的处方保持主药用量、精简或减少辅助药；麻黄、附子、细辛、乌头、大黄、巴豆、芒硝等辛热苦寒峻烈药无论年龄档一律不超过成人上限的 2/3 并尽量从低；每味药仍必须写出可解析的克数，并在适用边界中写明本例按年龄分数法折算。本例禁用药味（不得入方）：${restricted.prohibited.join("、")}；慎用药味（非必需不用，用则从低并写明理由）：${restricted.caution.join("、")}。`);
  }
  // 未满 10 岁而病历写着本人的婚育、月经记录：不作用药与注意事项的依据（与辨证同一句，ageImplausibleReproductiveNotice）。
  const reproductiveAgeNotice = ageImplausibleReproductiveNotice(safeState).trim();
  if (reproductiveAgeNotice) promptSuffixes.push(reproductiveAgeNotice);
  // 辅助检查里贴着别人的报告（第四十四轮）：不作用药依据（与辨证同一句，auxiliaryReportForeignPersonNotice）。
  const foreignReportNotice = auxiliaryReportForeignPersonNotice(safeState).trim();
  if (foreignReportNotice) promptSuffixes.push(foreignReportNotice);
  // 备孕/未避孕（owner 2026-10-14）：照常给剂量；药典孕妇禁用的饮片不得入方（合同按特殊人群驱动修复），慎用的用则写明。
  // 合同与编译器读同一个判据（chpPregnancyHerbTier）与同一份接地文本。
  const pregnancyHerbTier = chpPregnancyHerbTier(groundingText);
  // 锁定方或教材代表方的组成里就有药典孕妇禁用的药（癥瘕·气滞血瘀的香棱丸，君药三棱、莪术）：先告诉模型去掉它们、改按辨证组方命名，
  // 合同同样受理这种降级（formulaCompilationContractIssue）。2026-10-24 探针：不告诉时模型三轮都照原方写三棱，整页退成非剂量。
  const tierBarredBaseHerbs = pregnancyHerbTier && signedPriorReasoning?.stage === "diagnose"
    ? formulaBaseHerbsBarredInPregnancy(signedPriorReasoning)
    : [];
  const tierBarredLine = tierBarredBaseHerbs.length > 0
    ? `锁定方或教材代表方的组成里有药典孕妇禁用的${tierBarredBaseHerbs.map((item) => `${item.herb}（${item.formula}）`).join("、")}：本次去掉，不再沿用原方名，candidate.name 写「本例辨证组方」，可按已定治法加非禁用的同功效药；formulaAnalysis 第一句写明参照哪首方、去了哪几味（药典孕妇禁用）。`
    : "";
  if (pregnancyHerbTier === "pregnancy_unknown") {
    // 育龄女性、病历没有记录妊娠状态（2026-10-24）：照常给剂量，只避开药典孕妇禁用的；合同与编译器读同一个判据。
    promptSuffixes.push(`【妊娠状态未记录】本例为育龄女性，病历没有记录妊娠状态：照常给出剂量。不得使用《中国药典》2020年版孕妇禁用/忌用的饮片（${chpPregnancyProhibitedHerbNames().join("、")}）；孕妇慎用的饮片按辨证需要照用。${tierBarredLine}`);
  }
  // 病历记录在孕（第四十五轮，用户定）：药典孕妇慎用的饮片不作君药、臣药；需要时放在佐使位并逐味标注（合同与剔药同一判据）。
  // 第四十六轮扩到可疑妊娠（与合同 m04GenerationSpecialPopulationIssue 同一判据 isPositiveOrPossibleClinicalState）。
  const pregnancyStatus = assessPregnancyState(structuredClinicalContext);
  if (isPositiveOrPossibleClinicalState(pregnancyStatus)) {
    promptSuffixes.push(`《中药学》教材另有孕妇禁、忌、慎用记载的药（${textbookPregnancyRestrictedHerbNames().join("、")}）同样不作君药、臣药；教材禁忌用的优先避开。`);
    promptSuffixes.push(`【在孕】病历记录患者${pregnancyStatus.status === "positive" ? "在孕" : "可能妊娠（尚未排除）"}：《中国药典》2020年版孕妇禁用/忌用的饮片不用；孕妇慎用的饮片（${chpPregnancyCautionHerbNames().slice(0, 30).join("、")}等）不作君药、臣药，确需时只作佐使并少量；行气活血、攻下、滑利的药慎选，优先安胎护胎的配伍。`);
  }
  if (pregnancyHerbTier === "conception") {
    promptSuffixes.push(`【备孕/未避孕】本例记录了备孕或未避孕，未见妊娠、哺乳记录：照常给出剂量。不得使用《中国药典》2020年版孕妇禁用/忌用的饮片（${chpPregnancyProhibitedHerbNames().join("、")}）；孕妇慎用的饮片（如桃仁、红花、牛膝、附子、肉桂、大黄、枳实）非必需不用，用则在注意事项写明使用前确认未妊娠、月经逾期者先验孕。${tierBarredLine}`);
  }
  // 锁定方或教材代表方的组成里本例不宜的药（整类，第二十三轮；备孕档的药典孕妇禁用已在上面那一句里）：先告诉模型去掉、改按辨证组方命名，
  // 合同按同一判据受理透明降级（formulaCompilationContractIssue 的 barredForCase）。胎盘早剥时锁定少腹逐瘀汤（君药延胡索、川芎）就是这一类。
  const tierBarredNames = new Set(tierBarredBaseHerbs.map((item) => item.herb));
  const caseBarredBaseHerbs = signedPriorReasoning?.stage === "diagnose"
    ? formulaBaseHerbsBarredForCase(signedPriorReasoning, structuredClinicalContext).filter((item) => !tierBarredNames.has(item.herb))
    : [];
  if (caseBarredBaseHerbs.length > 0) {
    promptSuffixes.push(`【锁定方中本例不宜的药】锁定方或教材代表方的组成里有本例不宜的药：${caseBarredBaseHerbs.map((item) => `${item.herb}（${item.formula}；${item.reason}）`).join("、")}。本次去掉，不再沿用原方名，candidate.name 写「本例辨证组方」，可按已定治法加本例适宜的同功效药；formulaAnalysis 第一句写明参照哪首方、去了哪几味及原因。`);
  }
  if (activeBleedingInGroundingText(structuredClinicalContext)) promptSuffixes.push(activeBleedingM04Rule(activeBleedingWording(structuredClinicalContext, gated.safetyGate?.redFlags || [])));
  if (currentAntithromboticTherapyRecorded(gated)) {
    promptSuffixes.push("【抗凝或抗血小板药在用】主方与随症加减均不得使用《中药学》活血化瘀药类、化瘀止血药（三七、蒲黄、茜草、花蕊石；上面若写可用化瘀止血药，以这一条为准），以及有资料记载会增强抗凝或增加出血的药；没有出血也遵守；需要止血时用收敛止血或凉血止血药（如仙鹤草、白及、侧柏叶），并写明须尽快到医院复查凝血、由医生调整抗凝药。锁定方含禁药时按上方逐味清单重选或透明改为辨证组方。减弱华法林作用的人参类不按此禁用，开始或停服中药须更频繁复查INR。慎用标签与本例已记录人群对上时，不作为可选加味；主方保留的慎用药在notApplicable说明本例人群并请医生使用前确认。");
  }
  // 饮片使用注意与本例（2026-10-19 甲方标准病历 3：熟地黄为君，病历食欲下降、大便稀溏；《中药学》熟地黄「食少便溏者忌服」）：
  // 事先列给模型，不靠修复轮。编译器对仍写进处方的那一味逐味写明（herb-record-caution）。没有冲突时提示词不变。
  if (signedPriorReasoning?.stage === "diagnose") {
    const overview = signedPriorReasoning.overview;
    const cautionRow = textbookRowForSyndrome(String(overview?.tcmDiseaseName || ""), String(overview?.primarySyndrome || ""));
    const cautionFormulaNames = [...(overview?.recommendedFormulaNames || []), ...(cautionRow?.formulas || [])];
    const cautionSection = herbRecordCautionPromptSection(
      groundingText,
      [overview?.primarySyndrome, ...(overview?.secondarySyndromes || [])].filter(Boolean).join("；"),
      cautionFormulaNames,
      textbookBaseIngredients(cautionRow, cautionFormulaNames),
    );
    if (cautionSection) promptSuffixes.push(cautionSection);
  }
  if (limitedInformation) {
    promptSuffixes.push(`【有限信息候选】当前待复核：${reviewItemsText}。请基于已知证候、病机和治法生成医生审阅用候选方案，并把相关未知项或阳性风险写入适用边界；不得臆造患者事实，也不得仅因缺项或风险提示拒绝生成。`);
  }
  if (advisorySafetyNotes.length > 0) {
    promptSuffixes.push(`【急危重线索并存】服务器确定性判定本例存在未解除的安全提示：${advisorySafetyNotes.join("；")}。请照常生成剂量级候选方药；在用药风险提示中把急诊/转诊评估列为第一优先级，剂量取保守区间下段，不得因安全提示拒绝生成，也不得淡化提示。`);
  }
  // An attested "unclear" encounter scope means the reviewed semantic pre-check could not prove
  // whether this visit has an active treatment target. 不拦截：照常生成，警示横幅与提示词都明示
  // 「本次就诊目标需医生确认」，确认动作交给医生而不是流程。
  if (hasUnconfirmedUnclearEncounterScope(gated)) {
    promptSuffixes.push("【就诊目标待确认】语义预检无法确定本次就诊是否存在当前活动性治疗目标。请照常生成候选，并在适用边界中显式提示“本次就诊目标需医生确认后方可采纳”。");
  }
  if (noExecutableFormulaPath) {
    promptSuffixes.push(`【方名剂量基准缺失】推荐方 ${unavailableFormulaNames.join("、")} 在本地标准剂量资料中暂无可执行的逐味剂量基准。请按已锁定证候与治法自拟组方（constructionType=self_devised，不得沿用该方名身份），方名方向已另行保留给医生参考。`);
  }
  // 饮片味数（甲方 100 例测试集逐例设定）：正文【饮片味数】一段在提示词中部，第二十三轮实测选了味数的 73 例里 11 例落在区间外
  //（多是选「15 味及以上」得 11–14 味）。在提示词末尾再要求输出前数一遍——只提醒核对，补足或精简的办法仍按正文那一段。
  const herbCountLabel = gated.herbCountPreference === "within_10" ? "10 味以内"
    : gated.herbCountPreference === "between_10_15" ? "10–15 味"
    : gated.herbCountPreference === "at_least_15" ? "15 味及以上" : "";
  // 目标留出余量：服务端定稿时可能因本例安全边界或治法方向剔除个别药味（第二十四轮复测：选 15 味以上的 3 例都停在 14 味）。
  const herbCountTarget = gated.herbCountPreference === "within_10" ? "8–9 味"
    : gated.herbCountPreference === "between_10_15" ? "12–13 味"
    : gated.herbCountPreference === "at_least_15" ? "16–17 味" : "";
  if (herbCountLabel) {
    promptSuffixes.push(`【饮片味数核对】医生选择的饮片味数是「${herbCountLabel}」，以 ${herbCountTarget} 为目标（服务端可能因本例安全边界剔除个别药味，留出余量）。输出前数一遍 candidate.herbs 的味数（不含 modifications）：不在区间内，就按上文【饮片味数】一段补足或精简后再输出；确实做不到时在 formulaAnalysis 末尾用半句写明原因。`);
  }
  if (doseWithheldReasons.length > 0) {
    // 模型仍需产出完整结构（剂量字段参与服务端的药典边界与配伍核验），但必须知道本例
    // 存在独立硬边界、用量不会直接呈现给医生，因此取保守区间并把边界写进适用范围。
    promptSuffixes.push(`【剂量授权暂缓】服务器确定性判定本例存在独立硬边界：${doseWithheldReasons.join("；")}。请照常完成完整候选（药味、君臣佐使、方义、适用与不适用边界、调护），剂量取保守区间下段；服务端本次不向医生显示具体用量，请把该边界与其影响写入适用边界，不得因此拒绝生成候选。`);
  }
  // 开方 v2 瘦提示（重做阶段三）：核心提示 + 本例知识包，按 8000 token 预算裁段；路由算好的本例约束整段照给（永不裁）。
  // 工作稿补回的病历分句可辅助用药规划，但不在医生手中的签名结果里。
  // 三个开方写作入口共用同一份已脱敏的可定位引文；空集也不得退回工作稿。
  const triggerQuotes = m04V2PromptEnabled()
    ? signedModificationQuotes(deliveredSignedPriorReasoning === signedPriorReasoning
      ? safeState.reasoningDiagnose
      : sanitizePrescribeCaseStateForModel({ ...trustedGated, reasoningDiagnose: deliveredSignedPriorReasoning }).reasoningDiagnose,
    groundingText)
    : undefined;
  const v2Prompt = m04V2PromptEnabled()
    ? buildPrescribePromptV2({
      triggerQuotes,
      caseState: safeState,
      problemChoices: plannedLocalProblemChoices(medicinePlan.candidates, safeState, safeState.reasoningDiagnose),
      medicineRecords: plannedMedicineRecords(
        medicinePlan.localEvidenceRows,
        medicinePlan.evidenceContext,
        medicinePlan.candidates.map((candidate) => String(candidate.evidenceId || "")),
      ),
      caseRules: caseRulesFromKnowledgeContext(buildPrescribeCaseRuleContext(safeState)),
      caseConstraints: promptSuffixes.filter((value) => value !== inventoryContext && value !== dietGuidance),
      dietGuidance,
      inventoryContext,
      similarCasesContext: similarCases.context,
      lineageFormulaAdvice: formatLineageFormulaAdvice(lineageAdvice, lineageLabel(safeState.tcmLineagePreference)),
    })
    : undefined;
  if (v2Prompt) {
    console.info("[tcm-cdss:knowledge] m04_v2_prompt", { tokens: v2Prompt.tokens, sections: v2Prompt.sections.map((section) => `${section.name}:${section.kept}:${section.tokens}`) });
  }
  const promptSuffix = promptSuffixes.map((value) => `\n\n${value}`).join("");
  const emptyEvidencePromptLength = appendEvidenceContext(basePrompt, "").length + promptSuffix.length;
  // 证据块此前按「总提示词上限减其余长度」分配——即永远填满到 60k 字符，生产 M04 平均
  // 35.6k token、缓存命中 13%，prefill 每轮重付（2026-08-25 时延专项遥测）。改为固定预算：
  // 证据条目各自早有长度上限，缺的只是总量上限。
  const evidenceBudget = Math.min(
    m04EvidencePromptBudgetChars(),
    Math.max(0, primaryTextMaxPromptChars() - emptyEvidencePromptLength),
  );
  const boundedEvidence = compactEvidenceContextForPrompt(evidenceContext, evidenceBudget);
  const prompt = v2Prompt ? v2Prompt.prompt : appendEvidenceContext(basePrompt, boundedEvidence.text) + promptSuffix;
  // 引用白名单与说明书条目池取进入提示词的那份证据（v2 是规划器条目与本例命中规则）。
  const promptEvidenceText = v2Prompt ? v2Prompt.evidenceText : boundedEvidence.text;
  console.info("[tcm-cdss:knowledge] prompt_sections", {
    stage: "prescribe",
    sections: promptSectionHeaders(prompt),
    evidenceTruncated: boundedEvidence.truncated,
    caseRulesRetained: boundedEvidence.text.includes("命中饮片/药味规则："),
  });
  if (boundedEvidence.truncated) {
    console.warn("[tcm-cdss:prescribe] evidence context compacted to fit prompt budget", {
      basePromptChars: basePrompt.length,
      evidenceContextChars: evidenceContext.length,
      retainedEvidenceChars: boundedEvidence.text.length,
      omittedEvidenceChars: boundedEvidence.omittedChars,
      inventoryContextChars: inventoryContext.length,
      promptChars: prompt.length,
      maxPromptChars: primaryTextMaxPromptChars(),
    });
  }
  const truncationGate: SafetyGate = {
    status: "needs_information",
    allowDiagnosis: true,
    allowDosePrescription: false,
    action: "complete_before_prescription",
    missingItems: ["模型处方输出完整性及结构化合同"],
    redFlags: [],
    reasons: ["模型处方输出被截断、结构化结果未闭合或未通过处方合同校验，服务端已阻断不可采纳的药味与剂量。"],
  };
  const upstreamUnavailableGate: SafetyGate = {
    status: "needs_information",
    allowDiagnosis: true,
    allowDosePrescription: false,
    action: "complete_before_prescription",
    missingItems: ["模型服务恢复后重新生成候选方药"],
    redFlags: [],
    reasons: ["模型推理服务本轮未能在时限内完成（上游错误、限流或超时），本轮未完成候选方药生成。这不是处方合同或病历信息不足；已录入内容与辨病辨证结论无需修改，请稍后重新生成。"],
  };
  const deadlineGate: SafetyGate = {
    status: "needs_information",
    allowDiagnosis: true,
    allowDosePrescription: false,
    action: "complete_before_prescription",
    missingItems: ["在安全时限内完整生成并校验候选方药"],
    redFlags: [],
    reasons: ["候选方药生成与修复未在本阶段安全时限内完成，本轮不采纳任何未完成验证的药味与剂量。已录入病历与辨病辨证结论仍保留，可直接重新生成候选方药。"],
  };
  const semanticBannerFlags = await bannerSemanticRedFlags;
  const advisoryBanner = buildSafetyAdvisoryBanner(
    advisorySafetyNotes.length > 0 && gated.safetyGate
      ? { ...gated.safetyGate, redFlags: [...gated.safetyGate.redFlags, ...semanticBannerFlags] }
      : undefined,
    [
      ...(advisorySafetyNotes.length > 0 && !(gated.safetyGate?.redFlags || []).length ? advisorySafetyNotes : []),
      ...(hasUnconfirmedUnclearEncounterScope(gated)
        ? ["本次就诊是否存在当前活动性治疗目标未确认，请医生确认后再采纳。"] : []),
      ...(noExecutableFormulaPath
        // 写给医生的临床说法，不用「剂量基准」「候选」这类系统用语（2026-10-19 Claude 评审 H 集 6 例）。
        ? [`参考方${unavailableFormulaNames.join("、")}中有须由医生单独定量或不宜入煎剂的药味，药味与用量以本页处方为准。`] : []),
      ...(doseWithheldReasons.length > 0
        ? [`本例暂不给出具体用量：${doseWithheldReasons.join("；")}。药味与方义照常列出，供参考。`] : []),
    ],
  );
  // 来源说明不是安全警示，单独成行，不放进「安全警示（未解除）」横幅。
  const provenanceNote = priorVerified ? "" : `> **来源说明**：${contractProvenanceAdvisory("m03_unverified").message}\n\n`;
  const evidenceOutputTransform = buildEvidenceOutputTransform(
    promptEvidenceText,
    (content) => {
      const sanitized = sanitizeUngroundedRedFlagNegations(enforceReviewedPrescriptionOutput(content), safeState);
      return `${provenanceNote}${advisoryBanner}${sanitized}`;
    },
    // 证据变换会把处方里的 M03 段落按这里的 reasoningDiagnose 逐字回填，终审再拿 signedPriorReasoning 比对。
    // 两处必须是同一份：此前回填用的是脱敏后的 safeState，脱敏规则改动过的任何一句 M03 文本（「辛热积于胃腑」
    // →「[已脱敏]于胃腑」）都会在终审判成 pathogenesis_drift、整张处方退成无剂量页（2026-10-19 甲方病历7 第2次生成）。
    { ...safeState, reasoningDiagnose: signedPriorReasoning },
    // 编译器写的教材加减出处、辨证阶段带过来的教材与辨证要点出处，逐条核验后放行（此前一律被降成「证据不足」）。
    governedEvidenceSourceVerified,
  );
  preModelTimings.promptReady = Date.now() - orchestrationStartedAt;
  console.info("[tcm-cdss:timing] m04_pre_model", preModelTimings);
  const response = await callDiagnosisStream(prompt, "deepseek", undefined, "markdown", {
    requestSignal: signal,
    upstreamUnavailableFallback: buildSafetyLimitedPrescription(
      upstreamUnavailableGate,
      "upstream_model_unavailable",
    ),
    deadlineFallback: buildSafetyLimitedPrescription(deadlineGate, "m04_truncated_no_candidate"),
    structuredOrchestrationStartedAt: orchestrationStartedAt,
    // 模型输出彻底不可回收时：M03 已锁定可编译方 → 确定性渲染「基准组成+药典区间」参考页
    // （不经模型、非剂量、医师定量），医生不再拿到空白页；未锁方/不可编译 → 原安全有限文案。
    truncateFallback: buildDeterministicFormulaReferenceFallback(gated, signedPriorReasoning)
      ?? buildSafetyLimitedPrescription(truncationGate, "m04_truncated_no_candidate"),
    structuredStage: "prescribe",
    // 非空 ⇒ 最终交付走非剂量投影（药味与方义照常可见）。
    structuredDoseWithheldReasons: doseWithheldReasons,
    // 不给剂量时复诊提示按原因写节点（2026-10-21；与辨证阶段同一判据 doseWithheldFollowupKind）。
    structuredDoseWithheld: doseWithheldReasons.length > 0 ? (gated.safetyGate?.status === "red_flag" ? "red_flag" : "withheld") : undefined,
    structuredDoseWithheldKind: doseWithheldReasons.length > 0 ? doseWithheldFollowupKind(gated) : undefined,
    // 给了剂量但需优先完成临床评估：复诊计划先写去评估（2026-10-24，priorityEvaluationFollowupTarget）。
    structuredPriorityEvaluation: priorityEvaluationFollowupTarget(gated),
    // 非剂量投影从结构化载荷重建页面，横幅不在载荷里；显式带上，红旗警示不得丢失。
    structuredContinuityBanner: advisoryBanner || undefined,
    structuredQueueKey: parsed.customer.customerHash,
    // M04 repair must never receive raw HIS identifiers.
    structuredClinicalContext,
    structuredPatientAge: authoritativePatientAgeYears(gated),
    structuredHerbBoundaryAudience: { reproductive: reproductiveAdviceRelevant(gated), pregnancy: pregnancyAdviceRelevant(gated), ageYears: authoritativePatientAgeYears(gated) ?? null },
    structuredRequiredPrecautions: requiredPrecautions,
    structuredCaseState: safeState,
    structuredRequestCaseState: parsed.caseState,
    structuredMedicineCandidates: medicinePlan.candidates,
    structuredPriorReasoning: signedPriorReasoning,
    signedDiagnoseForDelivery: deliveredSignedPriorReasoning,
    structuredModificationQuotes: triggerQuotes,
    // 首轮流里候选方一闭合就预热 M05 随访作文（只写按模型输入逐字命中的缓存；见 stage-prefetch.server.ts）。
    onInitialM04Candidate: (candidate) => {
      void prefetchAssessFollowupFromDraftCandidate(parsed.caseState, candidate);
    },
    // 方义药物功效核对（小模型报疑、确定性核实后只删那一小段；见 m04-formula-analysis-claim-check.server.ts）。签名与合同核对之前执行。
    m04CandidateTransform: async (content, transformSignal) => {
      // 调用减量（重做 G7，m04V2CallBudgetEnabled；v1 与关掉开关时逐字走原路径）：
      //  - 教材【使用注意】核对走本次请求共用的会话：同一条件只问一次（修复轮、补位不重问）；这份内容接下来要专写加减时，
      //    主方这一批最多等 m04CautionMergeWaitMs() 与专写的新加味合成一个请求，专写落定或到时即发；
      //  - 治疗项目核对：同一组项目本请求里只核一次（修复轮重进本函数时项目没变就复用；没答出来的不留，下次照问）。
      const callBudget = m04V2CallBudgetEnabled();
      const cautionSession = callBudget ? herbCautionSessionFor(signedPriorReasoning, structuredClinicalContext) : undefined;
      // 开方准备一落定（含提前返回、失败），主方那一批使用注意不再等。
      const releasingCautions = <T,>(work: Promise<T>): Promise<T> => {
        if (cautionSession) void work.then(() => cautionSession.release(), () => cautionSession.release());
        return work;
      };
      const reviewCards = () => {
        const cards = parseReasoningV2(applyTcmTreatmentCapabilityPriority(content, safeState, signedPriorReasoning))?.nonPharma?.tcmTreatments || [];
        const review = () => reviewTreatmentCards(
          cards,
          structuredClinicalContext, [signedPriorReasoning?.overview.tcmDiseaseName, signedPriorReasoning?.overview.primarySyndrome,
            signedPriorReasoning?.westernDiagnosis?.primary?.name, signedPriorReasoning?.therapy?.overallMethod,
            signedPriorReasoning?.overview.overallPathogenesis, ...(signedPriorReasoning?.pathogenesis.locationDifferentiation?.items || [])].filter(Boolean).join("；"), transformSignal,
        );
        return callBudget ? onceInRequest(cardReviewsByCards, JSON.stringify(cards), review) : review();
      };
      // 准备（方义、加减）与主方的使用注意核对在同一份内容上并行（数组按序求值：准备先起，使用注意随后入队）。
      const [prepared, authored, cautionHits, reviewed] = await Promise.all([
        releasingCautions(prepareM04CandidateContent(content, { triggerQuotes, recordText: structuredClinicalContext, prior: signedPriorReasoning, caseState: safeState }, transformSignal)),
        homeAcupointAuthoring,
        cautionSession
          ? cautionSession.check(content, transformSignal, { deferMs: m04ModificationAuthoringExpected(content) ? m04CautionMergeWaitMs() : 0 })
          : checkHerbCautions(content, { recordText: structuredClinicalContext }, transformSignal),
        scheduledTreatmentCardReview(reviewCards),
      ]);
      cardReview = reviewed;
      authoredHomeAcupoint = authored;
      // 两件核对都在同一份内容上并行，方义与加减互不相干：取方义核对的结果，把加减行换成核对后的。
      // 核对之后不同的条件不足两个时补写（教材没有这一证、模型也没写时，其余病例不发请求）。
      return applyHerbCautionHits(prepared, cautionHits, (candidateContent) => withoutPrecautionsNamingAbsentHerbs(
        applyDeterministicDecoctionMethod(candidateContent, structuredClinicalContext, authoritativePatientAgeYears(gated)),
      ));
    },
    prescribeSignatureContext: buildPrescribeContractSignatureContext({ ...gated, reasoningDiagnose: deliveredSignedPriorReasoning }),
    // 医生点「重新生成候选方药」时前端原样重发同一份 caseState 与同一份已签名 M03，
    // 服务端据此认出这是同一次尝试的第 N 轮（见 m04-retry-policy 的生产实证：不认它时，
    // 第二次返回与第一次逐字节相同的失败页，恢复动作形同虚设）。
    m04AttemptKey: m04AttemptKey({
      caseId: gated.id,
      m03ContractSignature: signedPriorReasoning?.contractSignature,
    }),
    // 先校验并清理模型引用，再由服务端用本地方剂库写入可信原典；否则本地补入的
    // 经典出处会被模型证据白名单误判为未核验来源。
    outputTransform: (content) => {
      const sanitized = applyTcmTreatmentCapabilityPriority(evidenceOutputTransform(content), safeState, signedPriorReasoning, { authoredHomeAcupoint, cardReview });
      // Deterministic safety fallbacks intentionally contain no structured M04 sentinel. They have
      // already been generated by the server and must not be reinterpreted as a malformed model
      // prescription, otherwise the original rejection is hidden behind a misleading contract error.
      if (!sanitized.includes("<!-- DIAGNOSIS_JSON_START -->")) return sanitized;
      const enriched = enrichPrescriptionProvenance(sanitized, clinicalGroundingText(safeState), signedPriorReasoning);
      // 药味功用/身份在 enrichPrescriptionProvenance 之后才完整。流层更早执行的 deletion-only
      // 剔除看不到这些新增知识，额外坏味会一直潜伏到最终 T1 合同才把整方清空。对同一最终字节
      // 再做一次只减不增的剔除：唯一君药、经典方基准或删除后结构不成立时函数原样返回，随后
      // 现有安全合同继续 fail-closed；成功剔除时审方与签名都消费剔除后的候选。
      let directionPruned = declassifyAndDropOpposingM04CandidateHerbs(enriched, signedPriorReasoning);
      let reasoning = parseReasoningV2(directionPruned);
      // The stream layer has already exhausted formula-composition repair before allowing a
      // transparent self-devised fallback. Keep that safe fallback usable here while all other
      // formula drift, dose, regimen and clinical-grounding failures remain blocking contracts.
      // 降级候选（identityDeclassified）在流层已按「安全底线合同 + 带批注受理」验收过；
      // 路由终审必须用**同一口径**复验，否则这里的全量质量口径会把刚受理的候选再判死——
      // 这是同一结构性问题的第 5 处复发点（finalized_prescription_transparent_therapy_*）。
      // 无论是否降级，最终出口都用同一 T1 口径；差别只在方名身份合同是否允许透明降级。

      // 最终出口必须每次先完整重跑 T1 安全底线。之前只在全量语义合同“已经有 issue”
      // 的分支内才算 safetyIssue；若全量口径把审方风险当作 advisory，十八反会返回
      // undefined 并绕过整个安全分支。安全底线不能依赖另一个质量问题先触发。
      const finalSafetyIssueOf = (candidateContent: string): string => {
        const detected = m04SafetyContractIssue(parseReasoningV2(candidateContent), signedPriorReasoning, {
          isKnownHerbName: isKnownTcmHerbName,
          trustedWorkbenchEdit: false,
          auditedClinicalRisksAreAdvisory: false,
          clinicalContext: clinicalGroundingText(safeState),
          // 对所有候选统一按「词表能力边界可批注、真实方向对立仍阻断」口径重跑 T1。
          // 该参数不会豁免寒热对立；它只移除 unsupportedHighImpactHerbIssue 的 vocab 分支。
          waiveTherapyCoverageAnnotated: true,
        }) || "";
        // 核心结构化编排器仍会在初次生成与修复轮严格驳回君药标签不一致；outputTransform 同时
        // 也是修复耗尽后终审，不能在核心已按质量项受理后再次把同一码升级成剂量安全 T1。
        // 真正的药物安全码不匹配本谓词，继续逐字硬拦。
        return isM04FinalizerDeferredLabelIssue(detected) ? "" : detected;
      };
      let safetyIssue = finalSafetyIssueOf(directionPruned);
      // 开方保底（第五十七轮，m04-salvage.ts）：终审仍不通过时按原因处理出问题的那一小块（去掉那味药/那条加减、普通药味压到上沿、
      // 记账字段按已签名 M03 重算），每一步都重跑同一道终审；处理不了才照旧驳回、退成不给剂量。只删不加。
      if (safetyIssue) {
        const salvaged = salvageM04Content(directionPruned, {
          prior: signedPriorReasoning as ClinicalReasoningResultV2,
          clinicalContext: clinicalGroundingText(safeState),
          issueOf: (candidateContent) => finalSafetyIssueOf(candidateContent) || undefined,
          declassify: (candidateContent) => markTransparentFormulaDeclassification(candidateContent, signedPriorReasoning),
          afterHerbRemoval: (candidateContent) => withoutPrecautionsNamingAbsentHerbs(
            applyDeterministicDecoctionMethod(candidateContent, structuredClinicalContext, authoritativePatientAgeYears(gated)),
          ),
        });
        console.warn("[tcm-cdss:telemetry] m04_salvage", {
          stage: "prescribe",
          site: "final_output_transform",
          issue: safetyIssue,
          salvaged: Boolean(salvaged),
          steps: salvaged ? m04SalvageTelemetry(salvaged.steps) : [],
        });
        if (salvaged) {
          directionPruned = salvaged.content;
          reasoning = parseReasoningV2(directionPruned);
          safetyIssue = "";
        }
      }
      const declassifiedAccepted = Boolean(reasoning?.formula?.candidates?.[0]?.identityDeclassified);
      const declassificationTherapyIssue = declassifiedAccepted
        ? transparentFormulaTherapyIssue(reasoning, signedPriorReasoning, true)
        : undefined;
      // ── 终审只有一条判据：T1 底线合同干不干净（甲方 2026-08-08 定口径）──────────────────
      // safetyIssue 非空 = 逐味药典剂量越界 / 十八反十九畏 / 特殊人群禁忌 / 管制毒性 / 方向对立——
      // 继续硬拦，医生拿到的是明确的安全拒绝。safetyIssue 为空时，剩下的方剂编译、降级治法覆盖与
      // 全量语义合同码全是「本系统没能自动核验」类（治法词表覆盖率、君药功效方向、病机节点覆盖、
      // 方名可追溯…），**一律不阻断、批注也不上屏**（口径 4：医生无从处置，受理事实只进服务端日志）。
      // 此前这里还算一段「带批注受理」的批注文案，但两个返回分支逐字相同、批注从不进入任何出口，
      // 真正的判定只有 safetyIssue 这一条（2026-09-25 收敛；路由级差分验证输出逐字节不变）。
      // 为什么全量语义合同不能替代 T1 重跑：m04SemanticIssue 命中第一个问题就短路返回，
      // 检查顺序不反映临床严重度，拿到一个 T2 码只证明排在它前面的检查通过了。
      const qualityIssue = safetyIssue ? "" : formulaCompilationContractIssue(reasoning, signedPriorReasoning, false, true, (herb) => herbBarredForCase(herb, structuredClinicalContext)) || declassificationTherapyIssue || m04SemanticIssue(
        reasoning,
        "",
        signedPriorReasoning,
        isKnownTcmHerbName,
        true,
        true,
        false,
        true,
        clinicalGroundingText(safeState),
        declassifiedAccepted,
      );
      // ⑤ 方义占位句的**唯一**补写点：修复机会到这里已经全部用尽（流层的修复轮、
      // fixpoint 早退、编排时限都在上游走完了），此刻仍然对不上 KB 的药味才补角色兜底句，
      // 保证医生看到的不是空栏。放在 issue 计算之后，是为了不让服务端造的合法值再一次
      // 把 candidate_*_herb_*_function 这条修复通路堵死（那正是本条缺陷的形状）。
      const finalized = applyDeterministicHerbFunctions(directionPruned, { fillRolePlaceholder: true });
      // 方名身份恢复必须发生在**重建可见正文之前**（2026-08-11）。
      //
      // 恢复此前只挂在流层签名前的最后一公里，那时可见正文早已按恢复**之前**的载荷渲染完毕，
      // 而它只改 sentinel JSON、不碰正文。结果是同一份响应两个答案：医生页面「本例辨证组方 /
      // 自拟方」，签名载荷与 HIS 方案「四君子汤加减 / single_base」。50 例实测 34/39 例页面
      // 显示自拟方，其中 10 例载荷里是标准经方——甲方读页面，量出来的方名可追溯率因此长期偏低。
      //
      // 位置在合同判定（issue）**之后**：恢复不参与放行判定，判定看的仍是模型原样输出，
      // 不会因为服务端补了方名而让一张本该被驳回的处方通过。流层最后一公里的那次恢复保留
      // 不动（幂等：已带 formulaNames 的候选原样返回），继续为不走本路由的分支兜底。
      const identityRestored = applyRestoredGovernedFormulaIdentity(
        finalized,
        signedPriorReasoning,
        { preserveServerDeclassification: true },
      );
      // 病历已记录的过敏史/现用药/既往史不得在注意事项里说成「未提及」（2026-09-29 甲方测评）。
      const historyReconciled = reconcileRecordedHistoryClaimsInPrescribeContent(
        identityRestored,
        recordedHistoryFields(safeState),
      );
      const synchronized = synchronizeVisibleClinicalSummary(
        historyReconciled,
        "prescribe",
        clinicalGroundingText(safeState),
        safeState,
      );
      if (safetyIssue) {
        console.warn("[tcm-cdss:contract] finalized M04 rejected", {
          issue: safetyIssue,
          safetyIssue,
          stage: "prescribe",
          // 原因码里的 herb_2 是**下标**，日志里没有药名，线上根本无法定位是哪味药被驳回——
          // 而 herb_*_unsupported_high_impact_* 恰恰是最高频的驳回族。补上该下标对应的药名
          // （药名不是 PHI），把「无法形成处方」从不可诊断变成可诊断。
          offendingHerb: rejectedHerbName(safetyIssue, reasoning),
        });
        throw new Error(`finalized_prescription_${safetyIssue}`);
      }
      if (qualityIssue) {
        console.warn("[tcm-cdss:contract] finalized M04 accepted with quality annotation", {
          issue: qualityIssue,
          stage: "prescribe",
        });
      }
      // synchronizeVisibleClinicalSummary 从结构化载荷重建可见正文，标题前的警示横幅
      // 不在载荷里、会被重建丢掉——这里显式补回，横幅必须活到最终输出。安全类横幅
      //（CDSS_SAFETY_ADVISORY）与信息提示（informationNotice）是医生需要行动的内容。
      return [
        advisoryBanner && !synchronized.includes("CDSS_SAFETY_ADVISORY") ? advisoryBanner.trimEnd() : "",
        // 来源提示也不在临床载荷内。安全横幅优先，不能让隐藏 JSON 里的同文句抵消可见提示。
        provenanceNote && !synchronized.split("<!-- DIAGNOSIS_JSON_START -->", 1)[0].includes(provenanceNote.trimEnd())
          ? provenanceNote.trimEnd() : "",
        pediatricNotice,
        informationNotice,
        synchronized,
      ].filter(Boolean).join("\n\n");
    },
  });
  // M04 签名完成即预取本例 M05 的随访作文（stage-prefetch.server.ts）。只写作文缓存。
  return tapFinalStageContent(response, (finalContent) => {
    void prefetchAssessFollowupFromSignedPrescribe(parsed.caseState, finalContent);
    // 重新生成后与上一次比「决定」变没变（方名、药味、剂量、角色、加减行）。只记数目，不含病例内容。
    if (regenerationAnchor) {
      const difference = prescribeAnchorDifference(regenerationAnchor, prescribeAnchorFromReasoning(parseReasoningV2(finalContent), submittedPriorReasoning));
      console.info("[tcm-cdss:telemetry] regeneration_anchor", {
        stage: "prescribe",
        basisSame: Boolean(applicableRegenerationAnchor),
        comparable: Boolean(difference),
        nameChanged: difference?.nameChanged,
        herbsAdded: difference?.herbsAdded.length,
        herbsRemoved: difference?.herbsRemoved.length,
        dosesChanged: difference?.dosesChanged,
        rolesChanged: difference?.rolesChanged,
        modificationsAdded: difference?.modificationsAdded,
        modificationsRemoved: difference?.modificationsRemoved,
      });
    }
  });
}

// 临床请求与响应都加密留存（用户 2026-10-26 D3），见 request-archive.server.ts。
export const POST = withClinicalResponseArchive(handlePost);
