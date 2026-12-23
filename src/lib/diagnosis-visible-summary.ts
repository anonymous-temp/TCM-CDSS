import { rewriteAllowed } from "./pipeline-policy";
import { createPathogenesisNarrativeLedger, markdownCell, recordValue } from "./diagnosis-display-shared";
import { telemetryQuieted } from "./quiet-telemetry";
export { createPathogenesisNarrativeLedger, westernDiagnosisLabelForDisplay } from "./diagnosis-display-shared";
import { patientHerbReviewNotes } from "./prescription-report-display";
import { treatmentMethodDisplay } from "./treatment-method-display";
import { modificationDecoctionPhrase } from "./herb-decoction-rules";
import type { ClinicalReasoningResultV2 } from "./diagnosis-types";
import textConsistency from "../data/diagnosis-text-consistency.source.json" with { type: "json" };
import { m04FinalContentPolicy } from "./m04-final-content-policy";
import { projectM04FinalFacts } from "./m04-final-projection";
import { projectGroundedHerbFunctions } from "./herb-function-display-source";
import { DELIVERY_REWRITE_RULES, observeTextRewrite } from "./delivery-rewrite-ledger";
import { redFlagActiveFor } from "./clinical-red-flag-context";
import { chineseDurationNumber, discriminatingWesternSupportClauses, narrativeMostlyCopies, NATURE_MECHANISM_PHRASE as MECHANISM_PREDICATE, SERVER_PATHOGENESIS_NO_MECHANISM_NOTE, herbFunctionMatchesKnowledge, isAmbiguousM03WesternPrimaryLabel, isDisplayableClinicalText, isNondiscriminatingWesternSupportingFact, isUnstableM03CoreText, isWesternSupportingFactPolarityAligned, m03SemanticIssue, m03WesternClinicalRationaleIssue, m03WesternDurationIssue, narrativeFingerprint, NATURE_MECHANISM_PHRASE, patientFactSourceQuote, stableM03CoreTextWithoutHedges } from "./diagnosis-stage-contract";
import textbookDiseaseNamesJson from "../data/tcm-textbook-disease-names.json" with { type: "json" };
import coldHeatSignsJson from "../data/tcm-cold-heat-signs.source.json" with { type: "json" };
import { formulaTextbookCommentary } from "./formula-textbook-commentary";
import { classifyNatureColumns, natureColumnsWithoutMechanismPhrases, natureItemDeficiencyOrExcess, natureLabelsNamedBySyndromeMissingFrom, exteriorSyndromeNatureLabel, functionalSyndromeNatureLabel, organsNamedBySyndromeMissingFrom } from "./nature-column-classification";
export { natureItemDeficiencyOrExcess } from "./nature-column-classification";
import { pediatricDoseRuleForAgeYears } from "./pediatric-dose-rule";
import { governedTcmDiseaseNeighbors, isGovernedTcmDiseaseName, neutralCategorySyndromeName, syndromeWithoutColdHeat } from "./clinical-terminology";
import { decoctionRuleForHerb, decoctionRuleSatisfied, requiredDecoctionRequirement, SECOND_DECOCTION_REMINDER, SPECIAL_DECOCTION_ORDER, specialDecoctionOrderIndexes, withOneOfDecoctionResolved, withoutUnsupportedDecoctionLabels } from "./herb-decoction-rules";
import { findTcmHerbPairIncompatibilities, getTcmHerbFunctionDisplayText, isKnownTcmHerbName } from "./tcm-knowledge";
import { formulaSyndromeConflictNotice, formulaSyndromeConflicts } from "./formula-syndrome-consistency";
import { buildFormulaAnalysis, formulaStructureTarget, formulaTargetPathogenesisCells, normalizeFormulaStructureRole } from "./herb-target-contract";
// 剂量写法判据复用 M04 那条已导出的，不写第二份。
import { reviewAuthoredFormulaAnalysis } from "./formula-analysis-review";
import { namedFormulaDecoctionProfile } from "./formula-decoction-profile";
import { rationaleAlignedWithRenamedPrimary } from "./western-rationale-alignment";
import { customerEvidenceDisplayStatus } from "./customer-evidence";
import { affirmedClinicalSourceClauses, affirmedClinicalText, clinicalClausePolarity, stripClinicalSectionLabel, isWhollyNegatedClinicalFact } from "./clinical-polarity";
import { isLexicalizedAbsenceSign, maskNonNegatingWuWords, NARROWER_THAN_GROUP_CANONICAL, NARROWER_TERM_SYNONYMS, POSITIVE_FACT_EQUIVALENT_GROUPS, SERVER_LABELED_GROUNDING_LINE, SKIN_LESION_FORM, clinicalGroundingText, NEGATED_TERM_QUALIFIER_SOURCE, recordedMaxBodyTemperature, clauseLocalMentionPolarityAt, redFlagDoseAuthorizationAllowed, sourceDocumentsAffirmation, sourceDocumentsNegation, syndromeAxisInformationSufficient, recordedGestationalWeeks, recordWritesStoppedPeriod } from "./diagnosis-safety";
import { assessPregnancyState } from "./clinical-state";
import { natureLabelSignTerms, recordSignQuotes, textHasSign, uncertaintyAnsweredByRecord, uncertaintyDiscussesSyndromeNaming, uncertaintyLeaksPromptWording } from "./analysis-element-closure";
import { getM03TherapyLock } from "./m03-therapy-lock";
import { buildClinicianTreatmentProjects } from "./tcm-treatment-clinician-view";
import { canonicalWesternDifferentialName, westernDifferentialIdentity } from "./clinical-terminology";
import { canonicalTcmLocationTerm, canonicalTcmNatureTerm, governedTcmLocationsInText, resolveNationalStandardTcmSyndromeTerm } from "./clinical-governance-tables";
import { clinicalAxisAttributionFromFacts } from "./tcm-syndrome-hypothesis";
import {
  classifyWesternDiagnosticEvidence,
  clinicalFactSourcesFromCaseState,
  clinicalFactSourcesFromContext,
  clinicalFactWithSource,
  guidelineReferenceDisplay,
  uniqueClinicalFacts,
  westernDiagnosticEvidenceGroups,
} from "./clinical-fact-source";
import { clinicalClauseText, clinicalOutputLabel, clinicalSentence, joinClinicalClauses, sanitizeAuthoritativeClinicalOutput } from "./clinical-output-authority";
import { displayableLineageAdaptation } from "./tcm-lineages";
import { medicineCandidateTable } from "./medicine-rendering";
import { adviceText, joinWarningText, mapWarningText, type AdviceText, type WarningTextProjection } from "./warning-text-projection";
import type { CaseState } from "./diagnosis-types";
import { safeDietAdviceForDisplay, GOVERNED_HERB_DATA_LABEL } from "./result-display-policy";
import { clinicalEvidenceFingerprint, prioritizeTcmEvidenceForDisplay } from "./clinical-evidence-display";
import { CLASSIC_EVIDENCE_ANCHOR_LABELS, CLASSIC_EVIDENCE_TIER_LABELS, sanitizeReasoningNarratives, stripInternalEngineeringTags } from "./internal-tag-hygiene";
import { normalizeReasoningV2 } from "./reasoning-terminology.server";
import { normalizedFormulaModificationFields } from "./formula-modification";

const START_MARKER = "<!-- DIAGNOSIS_JSON_START -->";
const END_MARKER = "<!-- DIAGNOSIS_JSON_END -->";

/**
 * C + ready 的完整诊断若模型在修复耗尽后仍漏掉病名级鉴别，用受治理病名层级补一组
 * “待鉴别”边界项。这里只建立比较任务，不断言相邻病名已经出现在患者身上，也不补证候、
 * 治法或方药。它专门关闭 `tcm_disease_differentials_missing` 被 T2 批注受理后仍签出空数组的
 * 最后一公里；A/B、红旗、unresolved 与词表无邻居的病例保持原样。
 *
 * 本投影必须在独立复核之前运行，因为病名级鉴别属于 reviewer 所有的 overview 临床载荷。
 * 签名只能覆盖 reviewer 实际看过的补全结果，不允许在复核后仅重绑 payload hash。
 */
export function applyGovernedM03DiseaseDifferentialBoundary(content: string, state?: CaseState): string {
  if (!rewriteAllowed("vs.governedDifferentials")) return content;
  if (state?.completeness?.level !== "C" || state.safetyGate?.status !== "ready") return content;
  return content.replace(
    /<!-- DIAGNOSIS_JSON_START -->\s*([\s\S]*?)\s*<!-- DIAGNOSIS_JSON_END -->/g,
    (match, jsonText: string) => {
      try {
        const reasoning = JSON.parse(jsonText) as Record<string, unknown>;
        if (reasoning.stage !== "diagnose") return match;
        const overview = reasoning.overview && typeof reasoning.overview === "object" && !Array.isArray(reasoning.overview)
          ? reasoning.overview as Record<string, unknown>
          : undefined;
        if (!overview || overview.primarySyndromeResolution === "unresolved") return match;
        const existing = Array.isArray(overview.tcmDiseaseDifferentials)
          ? overview.tcmDiseaseDifferentials
          : [];
        if (existing.length > 0) return match;
        const currentDisease = typeof overview.tcmDiseaseName === "string"
          ? overview.tcmDiseaseName.trim()
          : "";
        if (!currentDisease) return match;
        const neighbors = governedTcmDiseaseNeighbors(currentDisease).slice(0, 2);
        if (neighbors.length === 0) return match;
        overview.tcmDiseaseDifferentials = neighbors.map(({ canonical }) => ({
          diseaseName: canonical,
          typicalManifestation: "该病名与当前工作病名的临床表现可能有交叉；其典型表现需结合诊断要点核对，不作为本例已出现的患者事实。",
          reason: `“${canonical}”与当前工作病名“${currentDisease}”的症状表现可能相近，需完成病名级鉴别。`,
          distinguishingPoints: "现有资料不足以确诊或排除该相邻病名；需结合主症形态、起病方式、病程演变及危险信号，由接诊医生核实。",
          nextCheck: "补充主症形态、起病方式和病程演变；若出现突发剧烈症状、局灶神经功能缺损或意识异常，立即按急症流程评估。",
        }));
        return `${START_MARKER}\n${JSON.stringify(reasoning, null, 2)}\n${END_MARKER}`;
      } catch {
        return match;
      }
    },
  );
}

/**
 * Product decision table for M03 specificity (below-C completeness, or an active deterministic red
 * flag): the M03 content is kept in full and annotated with a boundary — see
 * annotateM03DecisionSpecificityBoundary. C-level ready cases, and B-level cases whose syndrome axes
 * are already sufficient, pass through unchanged.
 */
export function applyM03DecisionSpecificityPolicy(content: string, state?: CaseState): string {
  const completenessLevel = state?.completeness?.level;
  const activeRedFlag = state?.safetyGate?.status === "red_flag";
  if (!state || (completenessLevel === "C" && !activeRedFlag)) return content;
  // Keep syndrome evidence separate from dose-background gaps. The shared predicate also checks
  // actual clinical axes for ready+B, so completing the last background gap cannot erase reasoning
  // that the same record retained while it was needs_information. Ready alone is not sufficient.
  if (
    !activeRedFlag &&
    completenessLevel === "B" &&
    syndromeAxisInformationSufficient(state.safetyGate, state)
  ) {
    return content;
  }
  const mustCollect = activeRedFlag
    ? "完成急危重风险评估并记录排除或处置依据"
    : "补充影响辨证的病程、伴随表现及必要四诊";
  // ── 标注边界，不撤回已经形成的分析（owner 决策 2026-09-13）────────────────────────
  //
  // 222 例实测里 28 例最终没有药味候选，根因就在这里：入口放行了完整 M03，最终出口的
  // 旧代码又把证候、病位病性、病机链、方剂方向全部清空，M04 随后把「unresolved + 空链」
  // 当成不具备生成条件而直接返回。甲方风寒病例流中已出现「感冒／风寒束表证」，最终却被
  // 改写成「症状级工作判断」——是服务端撤回了结果，不是模型没想出来。
  //
  // 现在内容一律保留，把「为什么还不能直接采纳」写成边界、不确定项与补采项；
  // 肯定级结论降为 bounded，如实表达「这是有界建议」。（清空式投影随 block 回退档
  // 于 2026-09-25 一并删除。）锚点词（急危重风险未排除 / 完整度未达C级）保持稳定，
  // 以便前后端与测试按语义定位。
  //
  // 剂量授权是**另一根轴**：红旗病例的剂量仍由 CDSS_REDFLAG_DOSE_AUTHORIZATION 收回
  // （derivePrescriptionPermission 给 non_dose_only），本函数不授权任何剂量。
  const reason = activeRedFlag
    ? m03RedFlagBoundaryReason()
    : "完整度未达C级：以下结论基于现有信息形成，属有界建议；补充病程、伴随表现及必要四诊可提高确定性，正式采纳前请医生核对未知项。";
  return annotateM03DecisionSpecificityBoundary(content, { reason, mustCollect, activeRedFlag, pregnancyWarning: pregnancyRedFlagWarningStage(state) });
}

/**
 * 红旗病例辨证结论的边界说法。剂量一致化（D4）以后红旗病例照给剂量、红旗解除前不能正式采纳：不能再写「本次不显示具体用量」
 *（第二十八轮甲方接口病例 api-1a822c88d975：开方页有剂量，辨证页的不确定项写着不显示用量）。剂量仍收回的旧口径
 *（CDSS_REDFLAG_DOSE_AUTHORIZATION=withhold 或 CDSS_DOSE_CONSISTENCY=false）照旧。锚点词「急危重风险未排除」不变。
 */
export function m03RedFlagBoundaryReason(): string {
  return redFlagDoseAuthorizationAllowed()
    ? "急危重风险未排除：以下辨证、病机与治法结论供医生参考，请先完成急诊或转诊评估并记录排除或处置依据；风险解除前本方不能正式采纳。"
    : "急危重风险未排除：以下辨证、病机与治法结论供医生参考，请先完成急诊或转诊评估并记录排除或处置依据；本次不显示具体用量，正式采纳须在风险处置之后。";
}

/**
 * 妊娠相关红旗的复诊提示要写产科急症表现（2026-10-19，Claude 评审验收主集 M，TCM-BEST4SDT-61：孕妇妊娠逾八月痰喘，
 * 红旗理由是「请立即完成产科急症评估」，复诊计划的立即就医表现却只写了呼吸症状）。
 *
 * 只在病历写明当前妊娠时补（与开方编译同一个判据：assessPregnancyState(接地语料) 为 positive）：同一条「妊娠相关急症」理由也会
 * 出现在产后（产后发热、产后血晕）与非孕期的阴道大出血（崩漏、异常子宫出血）病例上，那些病例没有胎动、破水可言。
 * 病历写明孕 20 周前（或写「孕早期/早孕」）时只写腹痛与阴道流血——那时还没有可感知的胎动。
 */
function pregnancyRedFlagWarningStage(state: CaseState): "early" | "unspecified" | undefined {
  if (state.safetyGate?.status !== "red_flag") return undefined;
  if (!(state.safetyGate.redFlags || []).some((item) => /妊娠|产科/u.test(String(item)))) return undefined;
  const groundingText = clinicalGroundingText(state);
  if (assessPregnancyState(groundingText).status !== "positive") return undefined;
  const weeks = recordedGestationalWeeks(groundingText);
  return weeks !== undefined && weeks < 20 ? "early" : "unspecified";
}

/** 孕期需立即就诊的表现（按就诊提示的写法）。病历写明孕 20 周前时不写后两项。 */
const PREGNANCY_WARNING_SIGNS: ReadonlyArray<{ label: string; written: RegExp; laterOnly: boolean }> = [
  { label: "腹痛", written: /腹[^，,。；;]{0,2}[痛疼]/u, laterOnly: false },
  { label: "阴道流血", written: /阴道[^，,。；;]{0,2}(?:流血|出血)|见红/u, laterOnly: false },
  { label: "阴道流水（破水）", written: /破水|流水|羊水/u, laterOnly: true },
  { label: "胎动减少或异常", written: /胎动/u, laterOnly: true },
];

/**
 * 复诊提示里补上还没写到的孕期急症表现；都已写到时逐字返回原文（幂等）。
 */
export function withPregnancyWarningSigns(followup: string, stage: "early" | "unspecified"): string {
  const text = String(followup || "");
  const missing = PREGNANCY_WARNING_SIGNS
    .filter((sign) => (stage === "unspecified" || !sign.laterOnly) && !sign.written.test(text))
    .map((sign) => sign.label);
  if (missing.length === 0) return text;
  const sentence = `怀孕期间如出现${missing.join("、")}，请立即到医院产科急诊就诊。`;
  return text.trim() ? `${text.trim()}\n\n${sentence}` : sentence;
}

/** 红旗档复诊计划的首句（写给患者）：先去医院排除急危重情况，加重即急诊。 */
export const RED_FLAG_SAFETY_NET_VISIT = "请先尽快到医院急诊或相关专科就诊，排除急危重情况；";
export const RED_FLAG_SAFETY_NET = `${RED_FLAG_SAFETY_NET_VISIT}如症状持续、加重或出现新的不适，请立即急诊或呼叫急救。`;

/**
 * M03 终审出口的**保留式投影**：一个字不删，只加边界（2026-09-13）。
 *
 * 这里做四件事，全部是「只加不减」：
 *  1. 肯定级主证降为 `bounded` —— 如实表达「有界建议」，而不是把它改写成症状级判断；
 *     已是 unresolved 的维持原样（模型自己就没形成结论，不该被抬高）。
 *  2. 边界理由写进 primarySyndromeResolutionReason（保留模型原有理由，前置本条）。
 *  3. 写进西医主诊断 limitations、病机 uncertainties、management.mustCollect —— 三处都是
 *     医生可见渲染位（`**辨证边界**` / `## 需复核的不确定项` / M05 消费）。
 *  4. 红旗档额外把急诊优先写进 redFlagLoop 与 followupSafetyNet 的**最前面**，
 *     模型自己写的处置指引保留在后面。
 *
 * 幂等：重复施加不会重复追加同一条边界。
 */
export function annotateM03DecisionSpecificityBoundary(
  content: string,
  boundary: { reason: string; mustCollect: string; activeRedFlag: boolean; pregnancyWarning?: "early" | "unspecified" },
): string {
  const { reason, mustCollect, activeRedFlag, pregnancyWarning } = boundary;
  // 待核实栏的条目名写给医生看（第四十一轮 r1054 回顾：「辨证与方剂具体度边界」是系统讲自己档位的话）。旧名照样认出并替换，幂等。
  const UNCERTAINTY_ITEM = activeRedFlag ? "急危重风险尚未排除" : "辨证所需信息尚不完整";
  const UNCERTAINTY_ITEM_NAMES = new Set(["辨证与方剂具体度边界", "急危重风险尚未排除", "辨证所需信息尚不完整"]);
  const redFlagFirst = redFlagDoseAuthorizationAllowed()
    ? "急危重风险未排除：请优先完成急诊或转诊评估并记录排除或处置依据；以下辨证与治法结论供医生参考，正式采纳须在风险处置之后。"
    : "急危重风险未排除：请优先完成急诊或转诊评估并记录排除或处置依据；以下辨证与治法结论供医生参考，正式采纳与具体用量须在风险处置之后。";
  // 复诊计划写给患者（9/28 甲方）：红旗档的这一句此前是给医生的流程话（「当前应优先完成急危重风险评估」，2026-10-18 验收主集
  // 评审判「给医生看的流程用语」）。说法改成患者能照做的，意思不变：先去医院排除急危重情况，加重即急诊。
  const redFlagSafetyNet = RED_FLAG_SAFETY_NET;
  const prepend = (existing: unknown, head: string): string => {
    const tail = typeof existing === "string" ? existing.trim() : "";
    if (!tail) return head;
    return tail.startsWith(head) || tail.includes(head) ? tail : `${head}\n\n${tail}`;
  };
  const appendUnique = (list: unknown, value: string, limit: number): string[] => {
    const items = (Array.isArray(list) ? list : [])
      .map((item) => (typeof item === "string" ? item.trim() : ""))
      .filter(Boolean);
    if (!items.includes(value)) items.unshift(value);
    return items.slice(0, limit);
  };
  return content.replace(
    /<!-- DIAGNOSIS_JSON_START -->\s*([\s\S]*?)\s*<!-- DIAGNOSIS_JSON_END -->/g,
    (match, jsonText: string) => {
      try {
        const reasoning = JSON.parse(jsonText) as Record<string, unknown>;
        if (reasoning.stage !== "diagnose") return match;
        const overview = reasoning.overview && typeof reasoning.overview === "object" && !Array.isArray(reasoning.overview)
          ? reasoning.overview as Record<string, unknown>
          : undefined;
        if (!overview) return match;
        // 只降不升：resolved ⇒ bounded；bounded / unresolved 保持原判。
        if (overview.primarySyndromeResolution === "resolved") overview.primarySyndromeResolution = "bounded";
        overview.primarySyndromeResolutionReason = prepend(overview.primarySyndromeResolutionReason, reason).slice(0, 800);

        const westernPrimary = reasoning.westernDiagnosis && typeof reasoning.westernDiagnosis === "object" && !Array.isArray(reasoning.westernDiagnosis)
          ? (reasoning.westernDiagnosis as Record<string, unknown>).primary
          : undefined;
        if (westernPrimary && typeof westernPrimary === "object" && !Array.isArray(westernPrimary)) {
          const primary = westernPrimary as Record<string, unknown>;
          primary.limitations = appendUnique(primary.limitations, reason, 8);
        }

        const pathogenesis = reasoning.pathogenesis && typeof reasoning.pathogenesis === "object" && !Array.isArray(reasoning.pathogenesis)
          ? reasoning.pathogenesis as Record<string, unknown>
          : undefined;
        if (pathogenesis) {
          const existing = (Array.isArray(pathogenesis.uncertainties) ? pathogenesis.uncertainties : [])
            .filter((row) => !(row && typeof row === "object" && UNCERTAINTY_ITEM_NAMES.has(String((row as Record<string, unknown>).item))));
          // 非红旗的「辨证所需信息尚不完整」照插：定稿通读会把它写成本例的「舌脉：舌象脉象未记录，寒热虚实难定」。第一一四轮试过不插，
          // 待核实栏盲评 52:93 不如照插（少掉的正是「舌脉」这一条），留开关（vs.selfBoundaryRows）备以后再试。
          if (!activeRedFlag && !rewriteAllowed("vs.selfBoundaryRows")) pathogenesis.uncertainties = existing;
          else pathogenesis.uncertainties = [
            {
              item: UNCERTAINTY_ITEM,
              reason,
              affects: !activeRedFlag
                ? "补充资料后再核对辨证与治法。"
                : redFlagDoseAuthorizationAllowed()
                  ? "本次辨证、病机与治法结论供医生参考；正式采纳需先完成上述事项。"
                  : "本次辨证、病机与治法结论供医生参考；正式采纳与具体用量需先完成上述事项。",
            },
            ...existing,
          ].slice(0, 12);
        }

        const management = reasoning.management && typeof reasoning.management === "object" && !Array.isArray(reasoning.management)
          ? reasoning.management as Record<string, unknown>
          : undefined;
        if (management) {
          management.mustCollect = appendUnique(management.mustCollect, mustCollect, 12);
          if (activeRedFlag) {
            management.redFlagLoop = prepend(management.redFlagLoop, redFlagFirst).slice(0, 1200);
            // 急症未排除时本次不给带剂量的处方：模型写的「服完本次的药后请来复诊」不成立，先拿掉再接在急诊提示后面
            //（2026-10-13 独立评审：产后大出血一例，急诊指引后面跟着「服完本次的药后请来复诊」）。
            const withoutMedicationFollowUp = typeof management.followupSafetyNet === "string"
              ? management.followupSafetyNet
                .replace(/[^。；;！!\n]*(?:服完|服药后|用药后|药服完|吃完)[^。；;！!\n]*(?:复诊|再来|来诊|回来)[^。；;！!\n]*[。；;！!]?\s*/g, "")
                .trim()
              : management.followupSafetyNet;
            management.followupSafetyNet = prepend(withoutMedicationFollowUp, redFlagSafetyNet).slice(0, 1200);
            if (pregnancyWarning) {
              management.followupSafetyNet = withPregnancyWarningSigns(String(management.followupSafetyNet), pregnancyWarning).slice(0, 1200);
            }
          }
        } else {
          reasoning.management = {
            ...(activeRedFlag ? {
              redFlagLoop: redFlagFirst,
              followupSafetyNet: pregnancyWarning ? withPregnancyWarningSigns(redFlagSafetyNet, pregnancyWarning) : redFlagSafetyNet,
            } : {}),
            mustCollect: [mustCollect],
          };
        }
        return `${START_MARKER}\n${JSON.stringify(reasoning)}\n${END_MARKER}`;
      } catch {
        return match;
      }
    },
  );
}


/** 内部经典证据枚举 → 医生可见中文标签；未收录取值返回空串，由调用方整段省略。 */
function classicTierLabel(value: unknown): string {
  return typeof value === "string" ? CLASSIC_EVIDENCE_TIER_LABELS[value.trim()] || "" : "";
}

function classicAnchorLabel(value: unknown): string {
  return typeof value === "string" ? CLASSIC_EVIDENCE_ANCHOR_LABELS[value.trim()] || "" : "";
}
type ClinicalResolutionValue = "resolved" | "bounded" | "unresolved";

function exactClinicalSourceQuotes(value: string, clinicalContext: string): string[] {
  // 回填可能是按句号/分号切开后逐段对上的几段原文（patientFactSourceQuote 以「；」连接），逐段返回，每段都是病历原文。
  const exactPieces = (candidate: string): string[] => {
    const quote = patientFactSourceQuote(candidate, clinicalContext)?.trim();
    if (!quote) return [];
    // 逐段对上的几段各自返回（一段肯定、一段否认时由调用方按段取舍），哪怕连起来恰好也是病历原文。
    const pieces = quote.split("；").map((piece) => piece.trim()).filter(Boolean);
    if (pieces.length > 1 && pieces.every((piece) => clinicalContext.includes(piece))) return pieces;
    return clinicalContext.includes(quote) ? [quote] : [];
  };
  const exact = (candidate: string): string | undefined => exactPieces(candidate)[0];
  const whole = exactPieces(value);
  if (whole.length > 0) return whole;
  // A provider may join two real chart clauses into a newly worded sentence. That sentence is not
  // a source quote even though each component is individually supported. Split only on hard/comma
  // clause boundaries, re-ground every part, and retain the exact chart sentences. Unsupported
  // fragments disappear rather than being laundered through an otherwise true neighbouring fact.
  return [...new Set(value
    .split(/[，,。；;]+/)
    .map((part) => part.trim())
    .filter((part) => part.length >= 2)
    .flatMap((part) => {
      const quote = exact(part);
      return quote ? [quote] : [];
    }))];
}

/**
 * 语义条目至少要含一个文字或数字。严格解码被 minItems 逼着「必须给一条」时，qwen3.8-flash 偶尔
 * 拿纯标点凑数（2026-09-19 线上首例感冒：病位 items、病性 items 与 branchExcess 全是 [":"]，
 * 页面把冒号当病位显示）。纯标点不承载任何临床内容，当作缺失处理。
 */
const MEANINGFUL_SEMANTIC_ITEM = /[\p{L}\p{N}]/u;

function semanticItems(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.flatMap((item) => typeof item === "string" && MEANINGFUL_SEMANTIC_ITEM.test(item) ? [item.trim()] : []))];
}

function deduplicateWesternDifferentials(value: unknown): Record<string, unknown>[] {
  const unique: Record<string, unknown>[] = [];
  const byName = new Map<string, Record<string, unknown>>();
  for (const raw of recordList(value).flatMap(splitWesternDifferentialRow)) {
    const name = canonicalWesternDifferentialName(raw.name);
    const identity = westernDifferentialIdentity(name);
    if (!identity) continue;
    const existing = byName.get(identity);
    if (!existing) {
      const item = { ...raw, name };
      byName.set(identity, item);
      unique.push(item);
      continue;
    }
    for (const field of ["reason", "nextCheck"] as const) {
      const current = typeof existing[field] === "string" ? existing[field].trim() : "";
      const addition = typeof raw[field] === "string" ? raw[field].trim() : "";
      if (!addition || current === addition) continue;
      const limit = field === "reason" ? 1_000 : 600;
      existing[field] = (current ? `${current}；${addition}` : addition).slice(0, limit);
    }
  }
  return unique;
}

const EXERTIONAL_CARDIORESPIRATORY_PATTERN = /(?:(?:活动|运动|劳力|跑步?|快走|走快|爬楼|上楼|干活)[^。；\n]{0,32}(?:气短|气促|喘|喘鸣|哮鸣|憋气|呼吸困难|胸闷|胸口[^。；\n]{0,8}呼呼响)|(?:气短|气促|喘|喘鸣|哮鸣|憋气|呼吸困难|胸闷|胸口[^。；\n]{0,8}呼呼响)[^。；\n]{0,32}(?:活动|运动|劳力|跑步?|快走|走快|爬楼|上楼|干活))/;
const NOCTURNAL_BREATHLESSNESS_PATTERN = /(?:(?:夜间|夜里|晚上|睡眠中|睡觉时)[^。；\n]{0,32}(?:憋醒|憋气|气短|气促|喘|呼吸困难|不能平卧|端坐呼吸)|(?:憋醒|不能平卧|端坐呼吸)[^。；\n]{0,16}(?:夜间|夜里|晚上|睡眠中|睡觉时)?)/;
const HEART_FAILURE_DIFFERENTIAL = /^(?:心功能不全|心力衰竭|心衰)(?:待排|待查|可能)?$/;
const CORONARY_DIFFERENTIAL = /^(?:冠心病|冠状动脉粥样硬化性心脏病|心肌缺血(?:相关症状)?)(?:待排|待查|可能)?$/;
const CARDIOPULMONARY_FOLLOWUP_SENTENCE = "劳力性呼吸不适或夜间憋醒持续、加重时，应尽快复诊排除心功能不全等心源性原因；若出现静息呼吸困难、不能平卧、胸痛、晕厥或发绀，应立即急诊评估。";
const CURRENT_CONSTIPATION_PATTERN = /(?:便秘|大便[^。；\n]{0,12}(?:解不出来|难解|难以排出|排出困难|四五天一次|数日一行)|排便(?:困难|费劲|次数减少))/;
const RECENT_OR_PROGRESSIVE_CHANGE_PATTERN = /(?:(?:最近|近期|近来|近)\s*(?:(?:\d+(?:\.\d+)?|[一二两三四五六七八九十半]+)\s*(?:个)?\s*(?:天|日|周|月|年))?[^。；\n]{0,24}(?:新发|初发|开始|出现|越来越|逐渐|进行性|加重|明显)|(?:新发|初发|首次出现|进行性加重|逐渐加重|越来越明显)[^。；\n]{0,24}(?:便秘|排便|大便))/;
const COLORECTAL_ORGANIC_DIFFERENTIAL = /(?:结肠|直肠|结直肠)[^。；\n]{0,16}(?:肿瘤|癌|占位|器质性病变)/;
const CONSTIPATION_AGE_THRESHOLD = 40;
/** 省略主语、只写病程走向的一句（「现病史：最近三个月越来越明显」）：时间之后紧接走向词，中间不夹别的症状。 */
const ELIDED_SUBJECT_PROGRESSION = /^(?:[^：:，,]{0,8}[：:])?\s*(?:最近|近期|近来|近)\s*(?:(?:\d+(?:\.\d+)?|[一二两三四五六七八九十半]+)\s*(?:个)?\s*(?:天|日|周|月|年))?(?:来|以来)?(?:症状|病情|情况)?(?:越来越|逐渐|进行性|加重|明显)/u;

function hasExertionalNocturnalBreathlessness(clinicalContext: string): boolean {
  const affirmed = affirmedClinicalText(clinicalContext) || "";
  return EXERTIONAL_CARDIORESPIRATORY_PATTERN.test(affirmed) && NOCTURNAL_BREATHLESSNESS_PATTERN.test(affirmed);
}

/**
 * Final M03 western projection normalization. Declassification can add the former primary label
 * after the first grounding pass, so differential de-duplication must run again immediately before
 * review/signing. A documented combination of exertional respiratory discomfort and nocturnal
 * breathlessness also requires explicit heart-source differentials and a patient-facing safety
 * net. These entries are exclusion directions, never deterministic disease diagnoses, and the
 * complete projection is still sent through independent clinical review.
 */
/**
 * 甲方评测(2026-08-03) 1.1.1：支持依据里出现「生命体征：88次/分」这类丢失指标名的裸值——
 * 模型从病历生命体征串里截半句。用病历上下文里的带标签原值把指标名找回来；找不回时原样保留。
 */
function relabelBareVitalSupportingFact(fact: string, clinicalContext: string): string {
  const bare = fact.match(/^生命体征[:：]\s*([\d.]+(?:\/[\d.]+)?)\s*(次\/分|℃|°C|mmHg|%)?$/);
  if (!bare) return fact;
  const value = bare[1];
  const labels: Array<[RegExp, string]> = [
    [new RegExp(`(?:BP|血压)[:：]?\\s*${value.replace(/\//g, "\\/")}`), "血压"],
    [new RegExp(`(?:P|脉搏|心率|HR)[:：]?\\s*${value}次`), "脉搏"],
    [new RegExp(`(?:R|呼吸)[:：]?\\s*${value}次`), "呼吸"],
    [new RegExp(`(?:T|体温)[:：]?\\s*${value}`), "体温"],
    [new RegExp(`(?:SpO2|血氧)[:：]?\\s*${value}`), "血氧饱和度"],
  ];
  const label = labels.find(([pattern]) => pattern.test(clinicalContext))?.[1];
  return label ? `${label} ${value}${bare[2] || ""}` : fact;
}

/**
 * 「**标签**：值」类可见行的统一出口（2026-08-25）：值不可展示时整行省略——
 * 同一函数里「每日剂数」早已按此口径注释执行，而「剂数/煎服法/疗程建议」三行
 * 无条件 push，医生看到的是三行空标签。收敛为单一帮手，两套口径归一。
 */
function labeledLine(label: string, value: string): string[] {
  return isDisplayableClinicalText(value) ? [`**${label}**：${value}`] : [];
}

export function normalizeM03WesternDifferentials(
  content: string,
  clinicalContext: string,
  patientAgeYears?: number,
): string {
  if (!rewriteAllowed("vs.westernDifferentials")) return content;
  const start = content.indexOf(START_MARKER);
  const end = start >= 0 ? content.indexOf(END_MARKER, start + START_MARKER.length) : -1;
  if (start < 0 || end < 0) return content;
  try {
    const reasoning = JSON.parse(content.slice(start + START_MARKER.length, end).trim()) as Record<string, unknown>;
    if (reasoning.stage !== "diagnose") return content;
    const western = recordValue(reasoning.westernDiagnosis);
    if (!western) return content;

    let differentials = deduplicateWesternDifferentials(western.differentials);
    if (hasExertionalNocturnalBreathlessness(clinicalContext)) {
      const names = differentials.map((item) => markdownCell(item.name).replace(/[\s（）()，,。；;：:、]/g, ""));
      const required: Record<string, unknown>[] = [];
      if (!names.some((name) => HEART_FAILURE_DIFFERENTIAL.test(name))) {
        required.push({
          name: "心功能不全",
          reason: "临床记录同时存在劳力相关呼吸不适与夜间憋醒，需排除心源性原因；当前仅为鉴别方向，不等同于确诊。",
          distinguishingPoints: "是否存在不能平卧、下肢水肿、心脏体征或心功能相关客观异常。",
          nextCheck: "结合心肺查体、心电图、BNP/NT-proBNP及心脏超声评估；若静息气促或不能平卧应立即就医。",
        });
      }
      if (!names.some((name) => CORONARY_DIFFERENTIAL.test(name))) {
        required.push({
          name: "冠心病",
          reason: "劳力相关胸部或呼吸不适需排除心肌缺血等心源性表现；当前仅为鉴别方向，不等同于确诊。",
          distinguishingPoints: "症状是否与活动负荷稳定相关，是否伴胸部压迫感及心电图等缺血证据。",
          nextCheck: "评估心血管危险因素和症状与活动的关系，结合心电图及临床判断决定后续检查；急性胸痛应立即就医。",
        });
      }
      // Must-not-miss cross-domain alternatives stay visible even when the model already used the
      // eight-item allowance on lower-value entries. Exact duplicates are merged below.
      differentials = deduplicateWesternDifferentials([...required, ...differentials]);

      const rawManagement = recordValue(reasoning.management) || {};
      const currentSafetyNet = markdownCell(rawManagement.followupSafetyNet);
      const followupSafetyNet = currentSafetyNet.includes(CARDIOPULMONARY_FOLLOWUP_SENTENCE)
        ? currentSafetyNet
        : [currentSafetyNet, CARDIOPULMONARY_FOLLOWUP_SENTENCE].filter(Boolean).join(" ");
      reasoning.management = {
        ...rawManagement,
        followupSafetyNet: followupSafetyNet.slice(0, 1_600),
      };
    }

    const affirmed = affirmedClinicalText(clinicalContext) || "";
    const age = typeof patientAgeYears === "number" && Number.isFinite(patientAgeYears) && patientAgeYears >= 0 && patientAgeYears <= 120
      ? patientAgeYears
      : undefined;
    // 「近期出现/加重」要说的是便秘：与便秘写在同一句，或是省略了主语、只写病程走向的一句（主诉便秘、现病史「最近三个月越来越明显」）。
    // 2026-10-24 C088：「偶有便秘及嗅觉减退」与另一栏「近期跌倒一次，未出现幻觉」被拼成「近期新发便秘」，69 岁帕金森样病例的复诊计划多了一句结直肠筛查。
    const sentences = affirmed.split(/[。；;\n]+/).map((sentence) => sentence.trim());
    const hasOlderNewConstipation = typeof age === "number" && age > CONSTIPATION_AGE_THRESHOLD &&
      CURRENT_CONSTIPATION_PATTERN.test(affirmed) &&
      sentences.some((sentence) => (CURRENT_CONSTIPATION_PATTERN.test(sentence) && RECENT_OR_PROGRESSIVE_CHANGE_PATTERN.test(sentence)) ||
        ELIDED_SUBJECT_PROGRESSION.test(sentence));
    if (hasOlderNewConstipation) {
      const primary = recordValue(western.primary);
      if (primary) {
        const patientSpecificCheck = `患者年龄为${age}岁，且近期出现或进行性加重排便习惯改变，建议消化专科评估，并结合既往结直肠癌筛查史决定结肠镜检查，以排除结直肠器质性病变。`;
        primary.suggestedChecks = uniqueClinicalFacts([
          ...semanticItems(primary.suggestedChecks),
          patientSpecificCheck,
        ]).slice(0, 12);
      }
      if (!differentials.some((item) => COLORECTAL_ORGANIC_DIFFERENTIAL.test(markdownCell(item.name)))) {
        differentials = deduplicateWesternDifferentials([{
          name: "结直肠器质性病变",
          reason: `${age}岁患者近期出现或进行性加重的排便习惯改变，需先排除器质性原因；当前仅为鉴别方向，不等同于确诊。`,
          distinguishingPoints: "新发或进行性排便改变、便血、贫血、体重下降及既往筛查情况。",
          nextCheck: "消化专科评估，结合既往筛查史、体格检查及便潜血等结果决定结肠镜检查。",
        }, ...differentials]);
      }
      const rawManagement = recordValue(reasoning.management) || {};
      const currentSafetyNet = markdownCell(rawManagement.followupSafetyNet);
      // 写给患者（复诊计划栏读这一段；2026-10-18 验收集 M 评审：「本例为68岁且…决定结肠镜检查」是给医生看的话）。
      const patientSpecificSafetyNet = `您${age}岁，最近排便习惯有改变或在加重，请尽快到消化专科就诊，由医生结合以往的检查决定是否做肠镜；如出现便血、黑便或体重明显下降，请及时就医。`;
      const followupSafetyNet = currentSafetyNet.includes(patientSpecificSafetyNet)
        ? currentSafetyNet
        : [currentSafetyNet, patientSpecificSafetyNet].filter(Boolean).join(" ");
      reasoning.management = {
        ...rawManagement,
        followupSafetyNet: followupSafetyNet.slice(0, 1_600),
      };
    }
    western.differentials = differentials.slice(0, 8);
    return `${content.slice(0, start + START_MARKER.length)}\n${JSON.stringify(reasoning, null, 2)}\n${content.slice(end)}`;
  } catch {
    return content;
  }
}

function resolutionValue(value: unknown): ClinicalResolutionValue | undefined {
  return value === "resolved" || value === "bounded" || value === "unresolved" ? value : undefined;
}

/**
 * 逐字重复的结构行是形状缺陷,不是临床缺陷:保留下来的那一行已经承载了同样的内容,
 * 不需要为此消耗一轮模型修复并冒着触发 M03 总时限降级的风险。
 *
 * 本函数只做删除与去重:不合并文本、不改写任何字段、不新增任何临床断言。只要化简会丢失
 * 任何一条医生可见的患者证据或病机靶点,就保持原样并由合同继续驳回。
 */

/**
 * 鉴别条目中的阴性断言接地（2026-08-25 甲方复测缺口②）。
 *
 * 实测医生可见内容出现「无咽痛及黄涕等热象，可排除」「无高热及周身剧烈酸痛，暂不考虑」
 * 「发病于非长夏季节，可排除」——病历并未记录这些阴性事实，却被模型当作排除依据。
 * 「未提及 ≠ 阴性」是本仓库的铁律，此前只盖住了红旗/事实层与西医鉴别的 reason 分句，
 * 中医鉴别（tcmDifferentials/tcmDiseaseDifferentials）与 distinguishingPoints 全部裸奔。
 *
 * 判据复用 diagnosis-safety 的 sourceDocumentsNegation（单一否定谓词）：
 * 阴性分句里的每个否定对象都能在病历中找到明确否认记录 → 分句保留；
 * 任一对象未记录 → 整个分句写成「未诉X」，不再冒充已确认的阴性证据。改写发生在
 * prepare 管线（签名之前），三出口与接口消费者同源。
 * 2026-12-22 第一一四轮以前先写「病历未记录X（需问诊核实后方可用于排除）」、交付前再由另外两处译回「未诉X」：定稿通读见了照抄成别的写法，
 * 译回时认不出，461 份里 8 份交付成「本例病程3天，起病急后方可用于排除」这样的残句。
 */
export function groundDifferentialNegativeAssertions(content: string, clinicalContext: string): string {
  return observeTextRewrite({ ...DELIVERY_REWRITE_RULES.surface, ruleId: "surface.groundDifferentialNegativeAssertions" }, content, () => {
  if (!rewriteAllowed("vs.negativeAssertions")) return content;
  const start = content.indexOf(START_MARKER);
  const end = start >= 0 ? content.indexOf(END_MARKER, start + START_MARKER.length) : -1;
  if (start < 0 || end < 0 || !clinicalContext.trim()) return content;
  try {
    const reasoning = JSON.parse(content.slice(start + START_MARKER.length, end).trim()) as Record<string, unknown>;
    if (reasoning.stage !== "diagnose") return content;
    let changed = false;
    // 「无法、无论、无需、无定处…」是固定说法，不是否认（UNRECORDED_NEGATIVE 排除组里的固定说法部分；无汗、无痰这类症状词照常核）：2026-10-17 生产复测，
    // 情形 D 的鉴别要点「…，无法分型」被改成「病历未记录法分型（需问诊核实…）」，交付成「未诉法分型」。
    const NEGATIVE_CLAUSE = /^(?:本例|该患者|患者)?(?:均?(?:无(?![法论需妨效碍以所可非常度端故力神华味]|定[处时所]|关(?!节)|形之)|没有)|未见|未闻及|未出现|不伴|无明显)(.+)$/u;
    const SEASON_CLAUSE = /^发病(?:于|在)非?[^，。；]*(?:季节?|时令)/u;
    // keepUnrecorded：病历没写到的否认留模型原话（西医鉴别要点，第一一四轮）；补病名主语这一条照旧。
    const groundClause = (clause: string, entryName: string, keepUnrecorded = false): string => {
      const trimmed = clause.trim();
      if (!trimmed) return clause;
      if (textConsistency.nonNegativeWuTails.some((tail) => trimmed.replace(/^(?:本例|患者)/u, "").startsWith(`无${tail}`))) return clause;
      if (SEASON_CLAUSE.test(trimmed) && !/(季节|时令|长夏|夏|冬|春|秋)/.test(clinicalContext)) {
        changed = true;
        return "发病季节病历未记录，需核实后方可用于排除";
      }
      // 开头的「无」是固定说法（无痛性肿块、无意中发现，maskNonNegatingWuWords）时不是否认（第四十五轮终审复核 C069：「无痛性单发肿块需排除恶性」
      // 被改成「病历未记录痛性单发肿块…」，交付成「未诉痛性…」）。掩码等长替换，在掩码后的文本上认否认句式。
      const negative = maskNonNegatingWuWords(trimmed).match(NEGATIVE_CLAUSE) ? trimmed.match(NEGATIVE_CLAUSE) : null;
      if (!negative) return clause;
      // 列举里每一项各写一个「无」（「无体重下降、无夜间痛」）时，后面几项的「无」也去掉：否则交付成「未诉体重下降、无夜间痛」，
      // 第二项仍是病历没有依据的否认（2026-10-18 甲方标准病历 6 腰椎转移瘤一项）。
      const object = negative[1]
        .replace(/(?:等(?:热象|寒象|表现|症状|征象|不适)?|(?<!性)表现|症状|(?:的)?主诉)$/u, "")
        // 「无力」「无华」是症状词，不是这一项的否认词（2026-10-19 H 集 X-H-0230：「无上肢麻木、无力或感觉异常」剥成了「、力或感觉异常」）。
        .replace(/([、及和与])(?:无(?![汗力痰苔华味法论需妨效碍形名根以所不可非明定常度端故损权源制依养助]|主(?!诉)|神(?!疲|志|昏|情)|关(?!节))|没有|未见|不伴)(?=[\u4e00-\u9fff]{2})/gu, "$1")
        .trim();
      if (!object) return clause;
      const terms = object.split(/[及和与、]/u).map((term) => term.trim()).filter((term) => term.length >= 2);
      if (terms.length === 0) return clause;
      // 检查所见、记录或描述的缺如（「无明确感染灶描述」「牙体检查无异常」「无记录」）不是患者自诉，不改「病历未记录…」——
      // 交付面会把它译成「未诉明确感染灶描述」（2026-10-19 Claude 评审甲方病历 2、7、9）。
      if (TEST_FINDING_CONTEXT.test(`${trimmed}`) || /记录|异常|检查|检验/u.test(object)) return clause;
      // 病历写了具体皮损（水疱、红斑…）时，鉴别行里不带主语的「无皮疹」说的是被鉴别的那个病，不是本例：补上病名（「肋间神经痛无皮疹」），
      // 不改成「病历未记录皮疹」——交付面会把那句译成「未诉皮疹」，紧跟在「本例已出现皮节分布水疱」后面（2026-10-19 甲方标准病历 8）。
      if (entryName && !/^(?:本例|该患者|患者)/u.test(trimmed) && terms.every((term) => recordShowsRashForm(clinicalContext, term))) {
        changed = true;
        return `${entryName}${trimmed}`;
      }
      if (keepUnrecorded) return clause;
      // 病历写到过这一项（原词或同义写法，与 unrecordedNegativesAsNotReported 同一判据）却没有否认它时，不改成「病历未记录X」：
      // 那是假话（2026-10-19 留出例 S055：病历「大便干结5天」，「药物性便秘」一行交付成「未诉便秘」）。分句原样留给净化器按病历肯定处理。
      const compactRecord = clinicalContext.normalize("NFKC").replace(/\s+/g, "");
      // 并列项里有一项是描述（「皮损沿一侧神经分布且以刺痛为主」）而不是一个表现名：那是对本例的肯定描述，不在「无」的作用域里，
      // 整句不改（2026-10-19 Claude 评审甲方病历 8 第五轮：「无明显诱因、皮损沿一侧神经分布且以刺痛为主」交付成「未诉明显诱因、皮损沿…」）。
      if (terms.some((term) => /且|为主|沿|分布|呈|局限|而非/u.test(term))) return clause;
      const documented = (term: string) => sourceDocumentsNegation(clinicalContext, term) || recordMentionsNegatedTerm(compactRecord, term);
      if (terms.every(documented)) return clause;
      // 列举里的一项自己又带否定（「本例无发热、切口无渗液」的「切口无渗液」）：它不是被「无」否认的一个表现名，改成「病历未记录切口无渗液」
      // 交付成「未诉切口无渗液」，读成双重否定（第四十六轮复核 C050，病历「无发热渗液」）。构词守卫：与 unrecordedNegativesAsNotReported 的 unreadable 同一口径。
      if (terms.some((term) => !documented(term) && /无|未|没|阴性|正常|\d|℃|不(?!寐|适|安|宁|遂|利|振|畅|固|足|仁|眠|思|欲|食)/u.test(term))) return clause;
      changed = true;
      // 病历里写着否认的那几项（「无明显诱因」）保留「无」，只把病历没写到的写成「未诉」。
      const kept = terms.filter(documented);
      const unrecorded = terms.filter((term) => !documented(term));
      if (kept.length > 0) {
        const head = trimmed.slice(0, trimmed.length - negative[1].length);
        return `${head}${kept.join("、")}，未诉${unrecorded.join("、")}`;
      }
      // 「本例」这类主语照留：「本例无胸痛」写成「本例未诉胸痛」。
      return `${/^(?:本例|该患者|患者)/u.exec(trimmed)?.[0] || ""}未诉${object}`;
    };
    const groundText = (value: unknown, entryName: string, keepUnrecorded = false): unknown => {
      if (typeof value !== "string" || !value.trim()) return value;
      return value
        .split(/([；;。])/u)
        .map((segment) => /[；;。]/.test(segment) ? segment : segment.split(/([，,])/u).map((part) => /[，,]/.test(part) ? part : groundClause(part, entryName, keepUnrecorded)).join(""))
        .join("");
    };
    // 西医鉴别要点里的「无X」不再改写（第一一四轮：真实病历盲评 11:2 不如原文——「无肺部听诊及胸片记录」成了「未诉肺部听诊及胸片记录」，
    // 「无直肠脱垂」整句没了）；病历肯定写着、这里却写成「无」的那一项照旧删，补病名主语照旧。中医鉴别与西医鉴别的理由栏照旧。
    const keepWesternPoints = !rewriteAllowed("vs.westernNegativeAssertions");
    const groundEntries = (list: unknown, western = false): void => {
      if (!Array.isArray(list)) return;
      for (const item of list) {
        if (!item || typeof item !== "object") continue;
        const entry = item as Record<string, unknown>;
        const entryName = [entry.name, entry.diseaseName, entry.syndrome]
          .map((value) => (typeof value === "string" ? value.trim().replace(/[（(][^（）()]*[）)]/gu, "") : ""))
          .find((value) => value.length >= 2) || "";
        for (const key of ["reason", "distinguishingPoints"]) {
          const keepUnrecorded = western && keepWesternPoints && key === "distinguishingPoints";
          const clauseGrounded = groundText(entry[key], entryName, keepUnrecorded);
          // 分句开头的「无X」由上面写成「未诉X」；句中的「…、无X」交给同一条判据
          //（unrecordedNegativesAsNotReported，与辨病/辨证依据共用）。
          // 否认与病历相反的项（病历肯定写着的表现被写成「未诉/无」）在这之后删掉（withoutDenialsOfRecordedFindings，2026-10-21）。
          const grounded = typeof clauseGrounded === "string"
            ? withoutDenialsOfRecordedFindings(keepUnrecorded ? clauseGrounded : unrecordedNegativesAsNotReported(clauseGrounded, clinicalContext, { differential: true }), clinicalContext)
            : clauseGrounded;
          if (grounded !== entry[key]) {
            entry[key] = grounded;
            changed = true;
          }
        }
      }
    };
    const overview = reasoning.overview as Record<string, unknown> | undefined;
    groundEntries(overview?.tcmDifferentials);
    groundEntries(overview?.tcmDiseaseDifferentials);
    const western = reasoning.westernDiagnosis as Record<string, unknown> | undefined;
    groundEntries(western?.differentials, true);
    if (!changed) return content;
    return `${content.slice(0, start)}${START_MARKER}\n${JSON.stringify(reasoning)}\n${END_MARKER}${content.slice(end + END_MARKER.length)}`;
  } catch {
    return content;
  }

  });
}

export function normalizeM03StructuralDuplicates(content: string): string {
  const start = content.indexOf(START_MARKER);
  const end = start >= 0 ? content.indexOf(END_MARKER, start + START_MARKER.length) : -1;
  if (start < 0 || end < 0) return content;
  try {
    const reasoning = JSON.parse(content.slice(start + START_MARKER.length, end).trim()) as Record<string, unknown>;
    if (reasoning.stage !== "diagnose") return content;
    let changed = false;

    const pathogenesis = recordValue(reasoning.pathogenesis);
    const chain = recordList(pathogenesis?.chain);
    if (pathogenesis && chain.length > 1) {
      // patientFact 与 syndromeEvidence 是分别独立回溯到病历原文的两列证据(见 groundStructuredPatientFacts),
      // 只要它们仍有区别,删除节点就是删除医生可见的患者证据。因此必须四个字段同时退化成同一个非空
      // 指纹,后续节点才是首节点的逐字副本;否则保持原样,由合同驳回并让模型重新拆解病机链。
      const degenerate = (["patientFact", "syndromeEvidence", "pathogenesis", "therapyDirection"] as const)
        .every((key) => {
          const fingerprints = chain.map((node) => narrativeFingerprint(node[key]));
          return Boolean(fingerprints[0]) && new Set(fingerprints).size === 1;
        });
      if (degenerate) {
        pathogenesis.chain = [{ ...chain[0], nodeId: "P1" }];
        changed = true;
      }
    }

    // ── supportingFacts 来源级近义折叠（甲方 8.11 测评「西医诊断支持依据冗余」，2026-08-25） ──
    // 主诉「恶寒发热、鼻塞流涕2+天」与现病史的近义复述会同时进入 supportingFacts。
    // 判据保持纯字符串（与本函数其余段同口径）：指纹再剥数字与时长词后，
    // 一条**包含**另一条即视为同源近义，保留信息量更大（更长）的那条。
    // 只在 >1 条时折叠，永不折叠到 0 条；互不包含的并列事实一律保留。
    const western = recordValue(reasoning.westernDiagnosis);
    const westernPrimary = recordValue(western?.primary);
    const supportingFacts = Array.isArray(westernPrimary?.supportingFacts)
      ? (westernPrimary!.supportingFacts as unknown[]).filter((item): item is string => typeof item === "string")
      : [];
    if (westernPrimary && supportingFacts.length > 1) {
      const semanticPrint = (value: string): string =>
        narrativeFingerprint(value).replace(/[0-9０-９]+[+＋]?(?:天|日|周|月|年|小时|h)?/g, "").replace(/伴|并|及|与|和/g, "");
      const bigrams = (value: string): Set<string> => {
        const grams = new Set<string>();
        for (let index = 0; index < value.length - 1; index += 1) grams.add(value.slice(index, index + 2));
        return grams;
      };
      // 包含 or 二元组 Jaccard≥0.6：纯包含抓不住「鼻塞流涕/鼻塞流清涕」这类一字之差的
      // 同源变体；Jaccard 又必须配最短长度守卫，否则两个短词会被误并。
      const nearDuplicate = (left: string, right: string): boolean => {
        if (left.includes(right) || right.includes(left)) return true;
        if (left.length < 4 || right.length < 4) return false;
        const leftGrams = bigrams(left);
        const rightGrams = bigrams(right);
        let shared = 0;
        for (const gram of leftGrams) if (rightGrams.has(gram)) shared += 1;
        const union = leftGrams.size + rightGrams.size - shared;
        return union > 0 && shared / union >= 0.6;
      };
      const kept: string[] = [];
      const keptSourceIndex: number[] = [];
      for (const [factIndex, fact] of supportingFacts.entries()) {
        const print = semanticPrint(fact);
        if (!print) { kept.push(fact); keptSourceIndex.push(factIndex); continue; }
        const overlapIndex = kept.findIndex((existing) => {
          const existingPrint = semanticPrint(existing);
          if (!existingPrint) return false;
          return nearDuplicate(existingPrint, print);
        });
        if (overlapIndex < 0) { kept.push(fact); keptSourceIndex.push(factIndex); continue; }
        // 同源近义：保留更长（信息更全）的那条；分类下标跟着换，保持平行数组对齐。
        if (fact.length > kept[overlapIndex].length) {
          kept[overlapIndex] = fact;
          keptSourceIndex[overlapIndex] = factIndex;
        }
      }
      if (kept.length !== supportingFacts.length && kept.length >= 1) {
        westernPrimary.supportingFacts = kept;
        // supportingFactKinds 与 supportingFacts 逐条平行（页面按类分栏）；只删一边会整列错位
        //（与 :2097 的西医接地分支同款同步过滤）。
        if (Array.isArray(westernPrimary.supportingFactKinds)) {
          const kinds = westernPrimary.supportingFactKinds as unknown[];
          westernPrimary.supportingFactKinds = keptSourceIndex.map((index) => kinds[index]).filter((kind) => kind !== undefined);
        }
        changed = true;
      }
    }

    const therapy = recordValue(reasoning.therapy);
    const subTherapies = recordList(therapy?.subTherapies);
    if (therapy && subTherapies.length > 1) {
      const seen = new Set<string>();
      const deduplicated = subTherapies.filter((item) => {
        const therapyPrint = narrativeFingerprint(item.therapy);
        const targetPrint = narrativeFingerprint(item.targetPathogenesis);
        // 只删除治法与所针对病机同时逐字重复的行。治法相同但病机靶点不同的行各自承载不同临床内容,
        // 删除会丢一个靶点并可能把一个驳回码换成另一个,故保持原样交给合同。空指纹行同样保留。
        if (!therapyPrint || !targetPrint) return true;
        const key = `${therapyPrint}\x00${targetPrint}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      // 去重不得把分治法压到多节点病机链要求的下限之下,否则只是把一个驳回码换成另一个。
      const chainLength = recordList(recordValue(reasoning.pathogenesis)?.chain).length;
      const minimum = chainLength > 1 ? Math.min(2, chainLength) : 1;
      if (deduplicated.length !== subTherapies.length && deduplicated.length >= minimum) {
        therapy.subTherapies = deduplicated;
        changed = true;
      }
    }

    if (!changed) return content;
    return `${content.slice(0, start + START_MARKER.length)}\n${JSON.stringify(reasoning, null, 2)}\n${content.slice(end)}`;
  } catch {
    return content;
  }
}

function lowerEvidenceConfidence(value: unknown): void {
  setEvidenceConfidence(value, "低");
}

function setEvidenceConfidence(value: unknown, level: "低" | "中" | "高"): void {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  (value as Record<string, unknown>).confidence = level;
}


/** 与 resolved 判据同源：每个病位在已接地的 details 中各有依据。 */
function locationHasBasis(item: string, detailedLocations: readonly string[]): boolean {
  const sameLocation = (a: string, b: string) => {
    if (a === b) return true;
    const ca = canonicalTcmLocationTerm(a)?.id, cb = canonicalTcmLocationTerm(b)?.id;
    if (ca && cb) return ca === cb;
    return a.length >= 1 && b.length >= 1 && (a.includes(b) || b.includes(a));
  };
  // 三焦与所属脏腑沿用原 resolved 判据。
  const BURNER_ORGANS: Readonly<Record<string, readonly string[]>> = {
    上焦: ["心", "肺", "心包", "咽喉"], 中焦: ["脾", "胃", "脾胃", "肝", "胆"], 下焦: ["肾", "膀胱", "大肠", "小肠", "肠", "肝", "胞宫", "子宫", "精室"],
  };
  return detailedLocations.some((detail) => sameLocation(item, detail)) ||
    (BURNER_ORGANS[item] || []).some((organ) => detailedLocations.some((detail) => sameLocation(organ, detail)));
}

/** 交付面只读已交付的逐字引文：依据按标点切段，留病历里逐字出现、不是正常所见的那几段。 */
function deliveredVerbatimBasis(value: unknown, clinicalContext: string): string {
  if (typeof value !== "string") return "";
  const verbatim = value.split(/[；;，,。]/u).map((piece) => piece.trim())
    .filter((piece) => piece.length >= 2 && clinicalContext.includes(piece));
  return withoutNormalFindingSegments(exactClinicalSourceQuotes(verbatim.join("；"), clinicalContext).join("；"));
}

// “已确定”是对本次引文可回溯性的承诺。病位逐项找，病性沿用合同的整栏依据。
// 不依赖输入携带的状态、可信度或理由。引文由合同统一核对，不能删掉对不上的部分再判断。
export function axisSourceNotice(
  key: "locationDifferentiation" | "natureDifferentiation", axis: Record<string, unknown>, clinicalContext: string,
): string | undefined {
  if (!clinicalContext.trim()) return undefined;
  const supported = (value: unknown) => typeof value === "string" && value.trim().length >= 2 &&
    Boolean(patientFactSourceQuote(value, clinicalContext));
  if (key === "locationDifferentiation") {
    const locations = semanticItems(axis.items);
    const details = recordList(axis.details);
    const covered = details
      .map(detail => String(detail.location || "").trim()).filter(Boolean);
    if (locations.length && (details.some(detail => !supported(detail.basis)) ||
        locations.some(item => !locationHasBasis(item, covered)))) return "病位依据需与本次病历原文逐项核对";
  } else if ([axis.items, axis.rootDeficiency, axis.branchExcess].some(list => semanticItems(list).length) && !supported(axis.basis)) {
    return "病性依据需与本次病历原文核对";
  }
  return undefined;
}

/** 服务端写的、断言病历里没有依据的说明句（服务端只知道模型那条引文没对上原文，不知道病历里有没有）。 */
// 同一句的两种写法都认：流式定稿写的原句（「缺少可逐字回溯的本例依据，暂不能标记为已解决」「仅有0条互相独立且可逐字回溯的本例依据」）
// 与交付面措辞替换后的「尚缺直接的病历依据」。此前只认后者，而记账先于措辞替换：一次投影留下替换后的句子，二次投影才删（G6 I14）。
function isServerAxisBoilerplate(value: string): boolean {
  return /尚缺直接的病历依据|没有可稳定归属的病位|没有可稳定归纳的病性/u.test(value);
}
/** 「本虚标实」「虚实夹杂」是病性的格局说法，不是病性要素（甲方 7/15：「本虚」不是病性说法）。 */
const NATURE_PATTERN_LABEL = /^(?:本虚标实|标实本虚|虚实夹杂|虚实错杂|本虚|标实|虚实)$/u;

/**
 * 病位、病性两轴的「已确定/有界、说明句、可信度」在交付前按交付的内容重算一次（第五十六轮，新病历 40 份的病机复核）。
 * 这三样是由条目与依据推出来的记账字段，此前在流式定稿时算一次，之后的证素收口、合称改名、定稿通读等改了条目或依据却没有重算：
 *  · f05 病位只剩「肝、心」且各有原文，说明句还写「病位“胃”尚缺直接的病历依据」、可信度低；
 *  · f26 依据写在合并的「胞宫、冲任」一条里，逐个病位对不上，判有界、可信度低；
 *  · f31 病性写了本虚「脾胃气虚」、标实「湿滞」，状态却是 unresolved、「本例记录中没有可稳定归纳的病性及其依据」。
 * 甲方 11.05 对 17 份全判「病机分析：机械句式、病位病性低可信」。规则：
 *  · 病位：每个病位都有逐字原文依据（合并写的「胞宫、冲任」一条两个都算）⇒ 已确定、不写说明；否则有界。
 *  · 病性：去掉格局说法；条目为空而本虚/标实有内容时条目取两者之并；状态是 unresolved 而有要素时按有界重判，
 *    依据逐字成立且每条要素都有表现时（与流式定稿同一判据 natureAxisElementSupport）为已确定。模型点名的待核实项照旧（不覆盖）。
 *  · 服务端说明句只删「尚缺直接的病历依据」「没有可稳定归纳」这类断言病历没有依据的句子——服务端只知道引文没对上原文。
 *  · 有界、已确定都不再停在服务端压的「低」：引文对不上是出处问题，不是临床把握度；置为「中」（已确定而「低」本身自相矛盾）。
 *    已确定的「高」仍由 withResolvedAxisEvidenceConfidence 定（红旗不升）。
 * 不加字段、不加枚举值；幂等。
 */
export function withAxisBookkeepingFromFinalContent(reasoning: Record<string, unknown>, clinicalContext: string): void {
  if (!clinicalContext) return;
  const pathogenesis = recordValue(reasoning.pathogenesis);
  const location = recordValue(pathogenesis?.locationDifferentiation);
  const nature = recordValue(pathogenesis?.natureDifferentiation);
  const softenLowConfidence = (axis: Record<string, unknown>) => {
    const evidence = recordValue(axis.evidence);
    if ((axis.resolution === "bounded" || axis.resolution === "resolved") && evidence?.confidence === "低") evidence.confidence = "中";
  };
  const dropServerBoilerplate = (axis: Record<string, unknown>) => {
    if (typeof axis.resolutionReason === "string" && isServerAxisBoilerplate(axis.resolutionReason)) delete axis.resolutionReason;
  };
  // 第五十九轮（r1077 百例阅卷，病机分析 11 错 43 欠妥）：
  //  · 病位没有逐字依据时先从本例自己的分析里找：病机链里点到这个病位的那一条的病历表现，或证名带这个病位时的主证依据。
  //    此前这种情形写「病位“心”尚缺直接的病历依据」，而主诉就是心悸（R015、R083、P018）；交付面删掉这句后，后面的结构归一又补回来。
  //  · 证名自带的脏腑、病性在两栏里缺席时补上（证名脾肾阳虚而病位无肾；证名寒湿而病性只列湿；兼证肺脾气虚而本虚为无）。
  //  · 病性栏里写成机理句的条目（外邪袭表、湿郁化热）换成所含病性词；证名是外感表证而病性栏为空时写「外邪」，寒热另注待核实。
  const overviewForAxes = recordValue(reasoning.overview);
  const syndromeNameText = [overviewForAxes?.primarySyndrome, ...(Array.isArray(overviewForAxes?.secondarySyndromes) ? overviewForAxes!.secondarySyndromes as unknown[] : [])]
    .map((name) => String(name || "").replace(/证$/u, "")).filter(Boolean).join("、");
  const primarySyndromeNameText = String(overviewForAxes?.primarySyndrome || "").replace(/证$/u, "");
  const chainNodes = (Array.isArray(pathogenesis?.chain) ? pathogenesis!.chain as unknown[] : []).flatMap((node) => { const row = recordValue(node); return row ? [row] : []; });
  const syndromeBasis = deliveredVerbatimBasis(semanticItems(overviewForAxes?.primarySyndromeBasis).join("；"), clinicalContext);
  const locationBasisFromOwnAnalysis = (item: string): string => {
    const stem = item.replace(/[窍部腑脏]$/u, "") || item;
    for (const node of chainNodes) {
      const fact = deliveredVerbatimBasis(node.patientFact, clinicalContext);
      // 病机链两栏都是逐字原文：病历表现栏没写到这个病位、证候依据栏写到了（第六十五轮 R015：病历表现「脉弦涩」、
      // 证候依据「心悸1月余」，病位心落成「尚缺直接的病历依据」）——取写到它的那一栏，与病历表现栏同一判据。
      const evidence = deliveredVerbatimBasis(node.syndromeEvidence, clinicalContext);
      if (!fact && !evidence) continue;
      const mechanism = `${String(node.pathogenesis || "")}${String(node.therapyDirection || "")}`;
      if (fact && (mechanism.includes(item) || mechanism.includes(stem) || String(node.patientFact || "").includes(stem))) return fact;
      if (evidence && String(node.syndromeEvidence || "").includes(stem)) return evidence;
    }
    // 主证依据只属于主证：兼证名带的脏腑不借主证依据（P021 兼证肺脾气虚，不拿咳嗽咳痰当脾的依据）。
    return primarySyndromeNameText.includes(item) || primarySyndromeNameText.includes(stem) ? syndromeBasis : "";
  };
  if (location) {
    const details = Array.isArray(location.details) ? location.details as unknown[] : [];
    const groundedNow = () => details.flatMap((detail) => {
      const row = recordValue(detail);
      const label = String(row?.location || "").trim();
      return row && label && deliveredVerbatimBasis(row.basis, clinicalContext) ? [label] : [];
    });
    const fill = (item: string) => {
      if (locationHasBasis(item, groundedNow())) return true;
      const basis = locationBasisFromOwnAnalysis(item);
      if (!basis) return false;
      const existing = details.map((detail) => recordValue(detail)).find((row) => row && String(row.location || "").trim() === item);
      if (existing) existing.basis = basis; else details.push({ location: item, basis });
      return true;
    };
    for (const item of semanticItems(location.items)) fill(item);
    for (const organ of organsNamedBySyndromeMissingFrom(primarySyndromeNameText, semanticItems(location.items))) {
      if (fill(organ)) location.items = [...semanticItems(location.items), organ];
    }
    const summary = String(pathogenesis?.summary || overviewForAxes?.overallPathogenesis || "");
    for (const organ of organsNamedBySyndromeMissingFrom(summary, semanticItems(location.items))) {
      if (clauseLocalMentionPolarityAt(summary, summary.indexOf(organ)) !== "affirmed") continue;
      const node = chainNodes.find(node => {
        const mechanism = String(node.pathogenesis || "");
        return mechanism.includes(organ) && clauseLocalMentionPolarityAt(mechanism, mechanism.indexOf(organ)) === "affirmed" &&
          Boolean(deliveredVerbatimBasis(node.patientFact, clinicalContext));
      });
      if (!node) continue;
      const basis = deliveredVerbatimBasis(node.patientFact, clinicalContext);
      location.items = [...semanticItems(location.items), organ];
      if (!groundedNow().includes(organ)) details.push({ location: organ, basis });
    }
    if (details.length > 0) location.details = details;
    const items = semanticItems(location.items);
    const groundedLocations = (Array.isArray(location.details) ? location.details : []).flatMap((detail) => {
      const row = recordValue(detail);
      if (!row || !deliveredVerbatimBasis(row.basis, clinicalContext)) return [];
      // 合并写的「胞宫、冲任」由 locationHasBasis 的包含判据认（与流式定稿同一判据）。
      const label = String(row.location || "").trim();
      return label ? [label] : [];
    });
    if (items.length > 0) {
      if (items.every((item) => locationHasBasis(item, groundedLocations))) {
        location.resolution = "resolved";
        delete location.resolutionReason;
      } else if (location.resolution === "unresolved") {
        location.resolution = "bounded";
      }
      if (location.resolution === "bounded") dropServerBoilerplate(location);
      softenLowConfidence(location);
    }
  }
  if (nature) {
    for (const key of ["items", "rootDeficiency", "branchExcess"] as const) {
      if (Array.isArray(nature[key])) nature[key] = semanticItems(nature[key]).filter((item) => !NATURE_PATTERN_LABEL.test(item));
    }
    const labelsBefore = JSON.stringify([nature.items, nature.rootDeficiency, nature.branchExcess]);
    const withoutMechanismPhrases = () => {
      for (const key of ["items", "rootDeficiency", "branchExcess"] as const) {
        if (Array.isArray(nature[key])) nature[key] = semanticItems(nature[key]);
      }
      natureColumnsWithoutMechanismPhrases(nature);
      // 三栏合起来看：任一栏已有具体邪气时，各栏里笼统的「外邪」都去掉（只看单栏会在分栏重排后又回来，不幂等）。
      const exterior = exteriorSyndromeNatureLabel("外邪");
      const every = [...semanticItems(nature.items), ...semanticItems(nature.rootDeficiency), ...semanticItems(nature.branchExcess)];
      if (exterior && every.some((item) => item !== exterior && natureItemDeficiencyOrExcess(item) === "branch")) {
        for (const key of ["items", "rootDeficiency", "branchExcess"] as const) {
          if (Array.isArray(nature[key])) nature[key] = semanticItems(nature[key]).filter((item) => item !== exterior);
        }
      }
    };
    withoutMechanismPhrases();
    const allNatureLabels = () => [...new Set([...semanticItems(nature.items), ...semanticItems(nature.rootDeficiency), ...semanticItems(nature.branchExcess)])];
    const namedBySyndrome = natureLabelsNamedBySyndromeMissingFrom(syndromeNameText, allNatureLabels());
    if (namedBySyndrome.length > 0) {
      nature.items = [...semanticItems(nature.items), ...namedBySyndrome];
      // 证名点了具体邪气以后，笼统的「外邪」不再并列（幂等：第二遍投影不再改）。
      withoutMechanismPhrases();
    }
    if (allNatureLabels().length === 0) {
      const exterior = exteriorSyndromeNatureLabel(syndromeNameText) || functionalSyndromeNatureLabel(primarySyndromeNameText);
      if (exterior) nature.items = [exterior];
    }
    const labelsChanged = JSON.stringify([nature.items, nature.rootDeficiency, nature.branchExcess]) !== labelsBefore;
    if (labelsChanged) {
      classifyNatureColumns(nature);
      // 证名带的病性补进来以后，「寒热属性未记录，暂不列热」这类说明与条目相反，去掉这一小句。
      for (const key of ["basis", "resolutionReason"] as const) {
        if (typeof nature[key] === "string") {
          const coldHeatAdded = namedBySyndrome.some((label) => /寒|热/u.test(label));
          const cleaned = (nature[key] as string).replace(/[，,；;]?[^，,；;。]*暂不(?:列|归纳|定)[^，,；;。]*/gu, "")
            .replace(coldHeatAdded && key === "basis" ? /[，,；;]?[^，,；;。]*寒热(?:属性)?(?:未记录|未明|不明)[^，,；;。]*/gu : /$^/u, "").replace(/^[，,；;。\s]+/u, "").trim();
          if (cleaned) nature[key] = cleaned; else delete nature[key];
        }
      }
      // 新补进来的病性：病历里有它的表现而依据没摘时把那一句原文补进依据（只为新补的这几条补，原有条目与依据不动）。
      if (namedBySyndrome.length > 0 && typeof nature.basis === "string" && nature.basis.trim()) {
        const support = natureAxisElementSupport(namedBySyndrome, nature.basis, clinicalContext);
        if (support.basis) nature.basis = support.basis;
      }
      if (nature.resolution === "unresolved") { nature.resolution = "bounded"; dropServerBoilerplate(nature); }
    }
    // 病性栏只有笼统的「外邪」（证候本身没定寒热）：按有界交付，说明还要结合哪几项定寒热。
    const exteriorLabel = exteriorSyndromeNatureLabel("外邪");
    if (exteriorLabel && allNatureLabels().length === 1 && allNatureLabels()[0] === exteriorLabel) {
      nature.resolution = "bounded";
      nature.resolutionReason = coldHeatPendingReason([], clinicalContext);
      softenLowConfidence(nature);
      const evidence = recordValue(nature.evidence);
      if (evidence?.confidence === "高") evidence.confidence = "中";
    }
    const root = semanticItems(nature.rootDeficiency), branch = semanticItems(nature.branchExcess);
    if (semanticItems(nature.items).length === 0 && root.length + branch.length > 0) nature.items = [...new Set([...root, ...branch])];
    const labels = [...new Set([...semanticItems(nature.items), ...root, ...branch])];
    if (labels.length > 0) {
      const exteriorBounded = Boolean(exteriorLabel) && labels.length === 1 && labels[0] === exteriorLabel;
      const stale = !exteriorBounded && nature.resolution === "unresolved" ||
        (!exteriorBounded && nature.resolution === "bounded" && (typeof nature.resolutionReason !== "string" || isServerAxisBoilerplate(nature.resolutionReason)));
      if (stale) {
        const basis = deliveredVerbatimBasis(nature.basis, clinicalContext);
        const support = natureAxisElementSupport(labels, basis, "");
        const segments = basis.split(/[；;]/u).filter((part) => part.trim().length >= 2);
        if (basis && support.unsupported.length === 0 && (support.unknown.length === 0 || segments.length >= labels.length)) {
          nature.resolution = "resolved";
          delete nature.resolutionReason;
        } else {
          nature.resolution = "bounded";
          dropServerBoilerplate(nature);
          // 证名本身没有定寒热（肺气上逆证、气机失调证），病性也只写得出气滞、气逆的：说明还缺哪几项才定得了寒热（与只写「外邪」的同一句，第一一四轮）。
          // 肝气犯胃证这类教材证型本来就不分寒热，不写这一句。
          if (typeof nature.resolutionReason !== "string" && syndromeWithoutColdHeat(String(overviewForAxes?.primarySyndrome || "").trim()) && labels.every((label) => label === functionalSyndromeNatureLabel(label))) nature.resolutionReason = coldHeatPendingReason([], clinicalContext);
        }
      }
      softenLowConfidence(nature);
    }
  }
}

/** Only the unique symptom group sharing two distinct quoted findings can supply corroboration. */
export function fillMissingChainEvidence(path: Record<string, unknown>, record: string): void {
  for (const node of recordList(path.chain)) {
    if (markdownCell(node.syndromeEvidence) || !markdownCell(node.patientFact)) continue;
    const fact = markdownCell(node.patientFact);
    const groups = recordList(path.symptomClusters).map(group => [...new Set(semanticItems(group.symptoms))]
      .filter(quote => quote.length >= 2 && record.includes(quote) && sourceDocumentsAffirmation(record, quote)));
    const matching = groups.filter(quotes => quotes.filter(quote => fact.includes(quote) &&
      !quotes.some(other => other !== quote && fact.includes(other) && other.includes(quote))).length >= 2);
    if (matching.length !== 1) continue;
    const corroboration = matching[0].find(quote => !fact.includes(quote));
    if (corroboration) node.syndromeEvidence = corroboration;
  }
}

/** 最后交付时统一决定两轴的「高」；红旗不升。 */
export function withResolvedAxisEvidenceConfidence(reasoning: Record<string, unknown>, clinicalContext: string, redFlag: boolean): void {
  if (!clinicalContext || redFlag) return;
  const pathogenesis = recordValue(reasoning.pathogenesis);
  const location = recordValue(pathogenesis?.locationDifferentiation);
  const nature = recordValue(pathogenesis?.natureDifferentiation);
  const grounded = (value: unknown) => {
    if (typeof value !== "string") return "";
    // 最终可信度只读已交付的逐字引文，不把未对上的修饰词裁短后再升档。
    const verbatim = value.split(/[；;，,。]/u).map((piece) => piece.trim())
      .filter((piece) => piece.length >= 2 && clinicalContext.includes(piece));
    return withoutNormalFindingSegments(exactClinicalSourceQuotes(verbatim.join("；"), clinicalContext).join("；"));
  };
  if (location?.resolution === "resolved") {
    const items = semanticItems(location.items);
    const details = Array.isArray(location.details) ? location.details.flatMap((detail) => {
      const row = recordValue(detail);
      return row && grounded(row.basis) ? semanticItems([row.location]) : [];
    }) : [];
    if (items.length > 0 && items.every((item) => locationHasBasis(item, details))) setEvidenceConfidence(location.evidence, "高");
  }
  if (nature?.resolution === "resolved") {
    const labels = [...new Set([...semanticItems(nature.items), ...semanticItems(nature.rootDeficiency), ...semanticItems(nature.branchExcess)])];
    const basis = grounded(nature.basis);
    // 不给空依据补引文；复用原有逐要素判据。未知要素仍须各有一段逐字原文。
    const support = natureAxisElementSupport(labels, basis, "");
    const segments = basis.split(/[；;]/u).filter((part) => part.trim().length >= 2);
    if (labels.length > 0 && basis && support.unsupported.length === 0 &&
      (support.unknown.length === 0 || segments.length >= labels.length)) setEvidenceConfidence(nature.evidence, "高");
  }
}

/**
 * Detailed disease-location/nature fields enrich the report but do not own the M03 workflow gate.
 * Clinical classification is a semantic task owned by the model and the independent reviewer.
 * This pass only canonicalizes arrays, grounds quoted patient facts and makes uncertainty explicit;
 * it never deletes a disease location or nature because it is absent from a finite keyword table.
 */
export function sanitizeOptionalPathogenesisClassifications(content: string, clinicalContext: string): string {
  return observeTextRewrite({ ...DELIVERY_REWRITE_RULES.surface, ruleId: "surface.sanitizeOptionalPathogenesisClassifications" }, content, () => {
  if (!rewriteAllowed("vs.classifications")) return content;
  const start = content.indexOf(START_MARKER);
  const end = start >= 0 ? content.indexOf(END_MARKER, start + START_MARKER.length) : -1;
  if (start < 0 || end < 0) return content;
  try {
    const reasoning = JSON.parse(content.slice(start + START_MARKER.length, end).trim()) as Record<string, unknown>;
    if (reasoning.stage !== "diagnose") return content;
    const pathogenesis = reasoning.pathogenesis && typeof reasoning.pathogenesis === "object" && !Array.isArray(reasoning.pathogenesis)
      ? reasoning.pathogenesis as Record<string, unknown>
      : null;
    const groundedQuote = (value: unknown): string => {
      if (typeof value !== "string" || !value.trim()) return "";
      if (!clinicalContext) return value.trim();
      // 各段都是原文；多段时整体保留（「舌淡红，苔薄白；脉浮紧」），不只留第一段。
      return exactClinicalSourceQuotes(value, clinicalContext).join("；");
    };

    const overview = reasoning.overview && typeof reasoning.overview === "object" && !Array.isArray(reasoning.overview)
      ? reasoning.overview as Record<string, unknown>
      : null;
    if (overview) {
      if (rewriteAllowed("vs.normalCommentary")) {
        if (typeof overview.tcmDiagnosticRationale === "string") {
          overview.tcmDiagnosticRationale = withoutUnrecordedNormalCommentary(overview.tcmDiagnosticRationale, clinicalContext);
        }
        overview.primarySyndromeBasis = semanticItems(overview.primarySyndromeBasis)
          .flatMap((item) => {
            const quote = groundedQuote(item);
            if (!quote) return [];
            // 无汗、无痰、无苔这类体征照留（isLexicalizedAbsenceSign），按原文里的先后接在肯定小句之后。
            const signs = quote.split(/[，,、。；;\n]+/u).map((clause) => clause.trim()).filter(isLexicalizedAbsenceSign);
            return [...affirmedClinicalSourceClauses(quote), ...signs];
          })
          .filter((item) => clinicalClausePolarity(item) === "affirmed" || isLexicalizedAbsenceSign(item))
          .filter((item, index, list) => Boolean(item) && list.indexOf(item) === index);
      }
      const syndrome = typeof overview.primarySyndrome === "string" ? overview.primarySyndrome.trim() : "";
      const requested = resolutionValue(overview.primarySyndromeResolution);
      const finalResolution: ClinicalResolutionValue = !syndrome
        ? "unresolved"
        : requested === "resolved" && (overview.primarySyndromeBasis as string[]).length > 0
          ? "resolved"
          : requested === "unresolved" ? "unresolved" : "bounded";
      overview.primarySyndromeResolution = finalResolution;
      if (finalResolution === "resolved") delete overview.primarySyndromeResolutionReason;
      else {
        const groundedBasisCount = (overview.primarySyndromeBasis as string[]).length;
        // 不写「仅有N条依据」这类计数句（第四十一轮）：有依据时点名模型写的待核实项，没有依据时说缺直接依据。
        const pendingSyndromeItem = groundedBasisCount > 0 ? natureUncertaintyItem(reasoning.pathogenesis && typeof reasoning.pathogenesis === "object" ? (reasoning.pathogenesis as Record<string, unknown>).uncertainties : undefined, syndrome, "证") : "";
        overview.primarySyndromeResolutionReason = typeof overview.primarySyndromeResolutionReason === "string" && overview.primarySyndromeResolutionReason.trim()
          ? overview.primarySyndromeResolutionReason.trim()
          : finalResolution === "bounded"
            ? groundedBasisCount > 0
              ? `证型“${syndrome}”${pendingSyndromeItem ? `的${pendingSyndromeItem}尚待核实` : "尚待复诊进一步核实"}`
              : `证型“${syndrome}”尚缺直接的病历依据，尚需进一步明确`
            : "本例记录尚未形成可供判断的证型名称与可回溯依据";
        lowerEvidenceConfidence(overview.evidence);
      }
    }

    const location = pathogenesis?.locationDifferentiation && typeof pathogenesis.locationDifferentiation === "object" && !Array.isArray(pathogenesis.locationDifferentiation)
      ? pathogenesis.locationDifferentiation as Record<string, unknown>
      : null;
    if (location) {
      const modelWroteItems = Array.isArray(location.items) && location.items.length > 0;
      location.items = semanticItems(location.items);
      const groundedDetails = Array.isArray(location.details)
        ? location.details.flatMap((rawDetail) => {
            if (!rawDetail || typeof rawDetail !== "object" || Array.isArray(rawDetail)) return [];
            const detail = rawDetail as Record<string, unknown>;
            if (typeof detail.location !== "string" || !detail.location.trim()) return [];
            const basis = withoutNormalFindingSegments(groundedQuote(detail.basis));
            return basis ? [{ location: detail.location.trim(), basis }] : [];
          })
        : [];
      // 几个病位共用同一句病历原文（「咳嗽伴咽痛3天」之于肺、咽喉）照样算有依据（2026-11-14 第四十五轮：甲方 100 例 C099、C040、
      // rt-273344，此前共用一句的病位全部丢掉依据，整轴标「初步判断、可信度低」，主诉就是咳嗽咽痛却说病位缺依据）。同一病位重复写的只留一条。
      // 共用的那句至少写了两项表现才行：一句「入睡困难」同时当心、肾的依据仍不算（此前的口径，test:stage-contract 钉住）。
      const findingCount = (basis: string) => basis.split(/[、，,；;]|伴有?|及|兼|并/u).filter((part) => part.trim().length >= 2).length;
      const seenLocations = new Set<string>();
      location.details = groundedDetails.filter((detail) => {
        if (findingCount(detail.basis) < 2 && groundedDetails.some((other) => other !== detail && other.basis === detail.basis && other.location !== detail.location)) return false;
        if (seenLocations.has(detail.location)) return false;
        seenLocations.add(detail.location);
        return true;
      });
      // 只认已经逐字接地、非正常且肯定的依据里的直接部位；不从症状反推脏腑。
      const chainQuotes = Array.isArray(pathogenesis?.chain) ? pathogenesis.chain.flatMap((node) => {
        if (!node || typeof node !== "object" || Array.isArray(node)) return [];
        const entry = node as Record<string, unknown>;
        return [entry.patientFact, entry.syndromeEvidence].flatMap((value) => typeof value === "string"
          ? affirmedClinicalSourceClauses(value).flatMap((quote) => quote.split(/[，,。；;、]/u)) : []);
      }) : [];
      // 混合列举中的“怕冷、无汗”会被旧引文对齐整段拒绝；已有极性层肯定的原文子串仍是直接依据。
      const affirmedSource = affirmedClinicalSourceClauses(clinicalContext);
      const directQuote = (quote: unknown) => typeof quote === "string" && affirmedSource.some((source) => source.includes(quote))
        ? quote : groundedQuote(quote);
      const quotePool = [...semanticItems(overview?.primarySyndromeBasis), ...groundedDetails.map((detail) => detail.basis), ...chainQuotes]
        .flatMap((quote) => affirmedClinicalSourceClauses(withoutNormalFindingSegments(directQuote(quote))))
        .filter((quote) => clinicalClausePolarity(quote) === "affirmed");
      const locationSignText = (quote: string) => quote.replace(/脉(?:象)?[：:]\s*/gu, "脉");
      for (const item of location.items as string[]) {
        if ((location.details as unknown[]).length >= 8) break;
        if (seenLocations.has(item)) continue;
        const rule = textConsistency.directLocations.find((row) => row.names.includes(item));
        if (!rule) continue;
        const quotes = quotePool.filter((quote) => rule.signs.some((sign) => locationSignText(quote).includes(sign)));
        if (rule.signs.filter((sign) => quotes.some((quote) => locationSignText(quote).includes(sign))).length < rule.minSigns) continue;
        (location.details as Array<{ location: string; basis: string }>).push({ location: item, basis: [...new Set(quotes)].join("；") });
        seenLocations.add(item);
      }
      // 模型写了 items 但全是纯标点、同一份输出的 details 却给出了已接地的病位：以 details 的病位
      // 作 items。只在这一种退化形态下投影——不新增病位，模型本就没写 items 的情形保持原判。
      if (modelWroteItems && (location.items as string[]).length === 0) {
        location.items = semanticItems((location.details as Array<{ location: string }>).map((detail) => detail.location));
      }
      const itemSet = new Set(location.items as string[]);
      const detailedLocations = new Set((location.details as Array<{ location: string }>).map((detail) => detail.location));
      const locationGrounded = (item: string) => locationHasBasis(item, [...detailedLocations]);
      const requested = resolutionValue(location.resolution);
      // 每个病位都有逐字依据：按已确定交付，模型写的「有界」不改变结论；它点名的待核实项照旧留在「待核实」栏
      //（第四十一轮，r1054 回顾：甲方 11/4–11/6 自己的 25 份里 21 份病位/病性标「初步判断、可信度低」，病位靠的是主症本身——咳嗽之于肺、
      // 腹痛之于胃——与舌脉记没记、某症状的性质是否待问无关）。第三十八轮只在舌脉齐全、模型没点名时才这样做。
      // 有的病位有依据、有的没有：没依据的病位不在证名（主证、兼证）里时，是模型顺手多列的，不列入病位（2026-11-14 第四十五轮）；
      // 在证名里的照旧按有界交付，由辨证分析对齐那一步补依据或说明。
      // 病机本身在用的病位（总体病机「脾失健运，湿困中焦」之脾、病机链各节点）也不算顺手多列：照旧有界，等依据（test:stage-contract 中焦一例）。
      const syndromeNames = [overview?.primarySyndrome, ...(Array.isArray(overview?.secondarySyndromes) ? overview.secondarySyndromes : []),
        overview?.overallPathogenesis, ...(Array.isArray(pathogenesis?.chain) ? (pathogenesis.chain as unknown[]).map((node) => (node && typeof node === "object" ? (node as Record<string, unknown>).pathogenesis : "")) : [])]
        .map((value) => String(value || "")).join("、");
      const ungroundedNotNamed = [...itemSet].filter((item) => !locationGrounded(item) && ![...item].some((char) => /[\u4e00-\u9fff]/u.test(char) && syndromeNames.includes(char)));
      if (ungroundedNotNamed.length > 0 && ungroundedNotNamed.length < itemSet.size) {
        location.items = (location.items as string[]).filter((item) => !ungroundedNotNamed.includes(item));
        ungroundedNotNamed.forEach((item) => itemSet.delete(item));
      }
      const groundedAfterPrune = itemSet.size > 0 && [...itemSet].every(locationGrounded);
      const unexplainedBounded = requested === "bounded" && groundedAfterPrune;
      const finalResolution: ClinicalResolutionValue = itemSet.size === 0
        ? "unresolved"
        : (requested === "resolved" || unexplainedBounded) && groundedAfterPrune ? "resolved" : "bounded";
      location.resolution = finalResolution;
      if (finalResolution === "resolved") delete location.resolutionReason;
      else {
        // 有界只剩一种：有的病位没有病历原文依据。说明里点名是哪几个病位缺依据，不写「依据有N条」「只有一个方面」这类计数句
        //（甲方 11.05「病机分析：机械句式」；第四十一轮）。
        const ungroundedLocations = [...itemSet].filter((item) => !locationGrounded(item));
        location.resolutionReason = finalResolution === "bounded"
          ? `病位“${joinClinicalClauses(ungroundedLocations.length > 0 ? ungroundedLocations : [...itemSet], "、")}”尚缺直接的病历依据`
          : "本例记录中没有可稳定归属的病位及其依据";
        lowerEvidenceConfidence(location.evidence);
      }
    }

    const nature = pathogenesis?.natureDifferentiation && typeof pathogenesis.natureDifferentiation === "object" && !Array.isArray(pathogenesis.natureDifferentiation)
      ? pathogenesis.natureDifferentiation as Record<string, unknown>
      : null;
    if (nature) {
      for (const key of ["items", "rootDeficiency", "branchExcess"] as const) {
        nature[key] = semanticItems(nature[key]);
      }
      // 说得出病性的机理句先换成病性词（「气机不畅」→气滞、「肺气上逆」→气逆），与交付前收口同一个函数（第一一四轮）：直接删会把整栏删空。
      // 三栏一起换、在写说明之前换：只换病性一栏时，说明里写的是「气机不畅」而栏里是「气滞」。
      natureColumnsWithoutMechanismPhrases(nature);
      classifyNatureColumns(nature);
      // 病性栏放的是属性词(气虚/血瘀/寒/热)。写成机理句(胃失和降、气机郁滞)的条目是填错栏位:
      // 同一临床内容已经完整保留在 overallPathogenesis 与 pathogenesis.chain 中。这里只删除
      // 错栏条目,不改写、不新增任何病性;删空后由下面的 resolution 归一化自动降级为 unresolved。
      nature.items = (nature.items as string[]).filter((item) => !NATURE_MECHANISM_PHRASE.test(item));
      const elementSupport = natureAxisElementSupport(
        [...new Set([...(nature.items as string[]), ...(nature.rootDeficiency as string[]), ...(nature.branchExcess as string[])])],
        withoutNormalFindingSegments(groundedQuote(nature.basis)),
        clinicalContext,
      );
      const groundedBasis = elementSupport.basis;
      nature.basis = groundedBasis || "";
      const hasClassification = ["items", "rootDeficiency", "branchExcess"].some((key) => (nature[key] as unknown[]).length > 0);
      const requested = resolutionValue(nature.resolution);
      const natureElements = [...new Set([
        ...(nature.items as string[]),
        ...(nature.rootDeficiency as string[]),
        ...(nature.branchExcess as string[]),
      ])];
      // 同病位：依据按病性逐段摘了原文（段数不少于病性个数）时按已确定交付；模型点名的待核实项留在「待核实」栏（第四十一轮，同上）。
      // 寒热属性另有一道核对：病性栏写了寒或热，依据要有两个以上维度（applyM03AdvisoryQualityBoundaries，读病历本身的寒热见证）。
      const basisSegments = String(groundedBasis || "").split(/[；;]/u).map((segment) => segment.trim()).filter((segment) => segment.length >= 2);
      // 第四十六轮：每一条病性在依据里都有它自己的表现（natureAxisElementSupport 逐条判过、没有认不出的）也按已确定交付——段数只是
      // 「每条都有依据」的代用判据（「畏寒、肢冷」一段同时支持阳虚与寒凝）；此前这种情形写「个别要素尚缺直接的病历依据」，复核判机械句。
      const everyElementSupported = elementSupport.unsupported.length === 0 && elementSupport.unknown.length === 0;
      // 模型自定有界、而证名以外的某一条病性病历里根本找不到它的表现（elementSupport.unsupported）时照旧有界，说明里点名这一条。
      // 证名本身就是这一类的（心虚胆怯证之于气虚），本证的表现由教材证型说（善惊易恐、心悸不宁），不按通用表现表拦（甲方标准病历 2 回放）。
      const syndromeNames = [overview?.primarySyndrome, ...(Array.isArray(overview?.secondarySyndromes) ? overview!.secondarySyndromes as unknown[] : [])]
        .map((name) => String(name || "").replace(/证$/u, "")).join("、");
      const blockingUnsupported = elementSupport.unsupported.filter((item) => !natureLabelNamedBySyndrome(item.label, syndromeNames));
      // 第四十七轮终测：依据已接地、没有哪一条已知缺表现、模型也没在待核实里点名病性时，剩下的只是表现表认不出的要素（毒、风、表虚、肝阳上亢…），
      // 此前写「病性“X”的病历依据尚待逐项核实」，逐字复核 25 处判机械句（依据就列在同一行）。这种情形同样按已确定交付。
      const natureLabelForPending = joinClinicalClauses(natureElements, "、") || "未定";
      const modelNamedPending = groundedBasis ? Boolean(natureUncertaintyItem(pathogenesis?.uncertainties, natureLabelForPending, "病性", clinicalContext)) : false;
      const onlyUncheckableElements = elementSupport.unsupported.length === 0 && !modelNamedPending;
      const unexplainedBounded = requested === "bounded" && Boolean(groundedBasis) && natureElements.length > 0 &&
        blockingUnsupported.length === 0 && (basisSegments.length >= natureElements.length || everyElementSupported || onlyUncheckableElements);
      const finalResolution: ClinicalResolutionValue = !hasClassification
        ? "unresolved"
        : (requested === "resolved" || unexplainedBounded) && Boolean(groundedBasis) ? "resolved" : "bounded";
      nature.resolution = finalResolution;
      if (finalResolution === "resolved") delete nature.resolutionReason;
      else {
        const natureLabel = joinClinicalClauses([...new Set([
          ...(nature.items as string[]),
          ...(nature.rootDeficiency as string[]),
          ...(nature.branchExcess as string[]),
        ])], "、") || "未定";
        // 有界时说明缺的是哪一项（第四十一轮不写计数句；第四十六轮不写「个别要素尚缺直接的病历依据」这类说了等于没说的句子，
        // 逐字复核 C064、C072、n30 判机械句）：病历里找不到某一条病性的表现时点名这一条与它该有的表现；否则是模型在 uncertainties 里点名的那一项
        //（问的是病历已写明的事、照抄提示段内部说法的不算，C098「舌苔厚薄」而病历记苔薄）；再否则点名认不出表现的那几条。
        const pendingItem = groundedBasis ? natureUncertaintyItem(pathogenesis?.uncertainties, natureLabel, "病性", clinicalContext) : "";
        // 只点名证名以外、病历里确实找不到表现的那几条；写成「待核实（可留意…）」——「尚未见到…」这种否定句被下游「无/未见→未诉」改写
        // 改成「尚，未诉到…」，证名自带的病性还会被写成「没见到」与结论相反（第四十六轮复核 C043、C069、C077、C088）。
        const unsupported = blockingUnsupported.map((item) => `“${item.label}”尚待核实（可留意${item.signs.slice(0, 4).join("、")}等表现）`).join("；");
        nature.resolutionReason = finalResolution === "bounded"
          ? unsupported
            ? `病性${unsupported}`
            : groundedBasis
              ? pendingItem
                ? `病性“${natureLabel}”中${pendingItem}尚待核实`
                : ""
              : `病性“${natureLabel}”尚缺直接的病历依据`
          : "本例记录中没有可稳定归纳的病性及其依据";
        if (!nature.resolutionReason) delete nature.resolutionReason;
        if (groundedBasis && finalResolution === "bounded") setEvidenceConfidence(nature.evidence, "中");
        else lowerEvidenceConfidence(nature.evidence);
      }
    }

    if (Array.isArray(pathogenesis?.symptomClusters)) {
      pathogenesis.symptomClusters = pathogenesis.symptomClusters.flatMap((rawCluster) => {
        if (!rawCluster || typeof rawCluster !== "object" || Array.isArray(rawCluster)) return [];
        const cluster = rawCluster as Record<string, unknown>;
        if (typeof cluster.mechanism !== "string" || !cluster.mechanism.trim()) return [];
        const symptoms = Array.isArray(cluster.symptoms)
          ? [...new Map(cluster.symptoms.flatMap((item) => {
              const quote = groundedQuote(item);
              const key = quote.normalize("NFKC").replace(/[\s，,。；;：:、→+_-]+/g, "");
              return quote && key ? [[key, quote] as const] : [];
            })).values()]
          : [];
        return symptoms.length > 0 ? [{ ...cluster, symptoms, mechanism: cluster.mechanism.trim() }] : [];
      });
    }
    return `${content.slice(0, start + START_MARKER.length)}\n${JSON.stringify(reasoning, null, 2)}\n${content.slice(end)}`;
  } catch {
    return content;
  }

  });
}

/**
 * 病历里舌象与脉象都写了具体所见（「舌红，苔薄黄」「脉浮数」「脉象：弦」）。「舌脉未查」「脉象难配合」这类不算。
 * 只给「没有理由的有界改为已确定」用：舌脉缺一项时病性病位本来就可能待复诊补，模型写有界是对的。
 */
const TONGUE_FINDING = /舌(?:质|体|象|诊)?[：:\s]*(?:边尖|尖|边)?(?:干|偏|稍)?(?:淡|红|绛|暗|紫|胖|瘦|嫩|老|裂|齿痕|青)|苔(?:质)?[：:\s]*(?:薄|厚|白|黄|腻|燥|润|少|剥|滑|灰|黑)|少苔|无苔/u;
const PULSE_FINDING = /脉(?:象|诊)?[：:\s]*(?:浮|沉|迟|数|细|弦|滑|涩|濡|弱|缓|紧|洪|虚|实|结|代|促|微|芤|革|牢|伏|散|短|长|平|和|急|疾)/u;
const UNRECORDED_INSPECTION = /舌[^，,。；;\n]{0,4}(?:未|不详|未查|未见记录)|脉[^，,。；;\n]{0,4}(?:未|不详|未查|难配合|未见记录)/u;
/**
 * 正常所见不作为病位、病性的依据（2026-11-14 第四十五轮，甲方 100 例逐字复核：「舌淡红、苔薄白示阴津不足」「肺←呼吸目前平稳」
 * 「肺←无明显咳嗽」「气机逆乱←舌淡红，薄白苔」）。依据按「；」分段，每段再按逗号、顿号分项；一段里全是正常所见或否认的，整段去掉，
 * 只要有一项是异常表现就整段留着。正常所见是有限闭集（淡红舌、薄白苔、平脉/和缓、纳眠可、二便调、神清、呼吸平稳、面色红润）。
 */
const NORMAL_FINDING_ITEM = /^(?:舌(?:质|象)?[:：]?\s*淡红(?:舌)?|淡红舌|舌淡红|(?:舌)?苔(?:质)?[:：]?\s*(?:薄白?|白)|薄白苔|苔薄白|脉(?:象)?[:：]?\s*(?:平缓|平|和缓|从容|平和)|(?:纳|饮食|食欲|胃纳)(?:眠)?(?:尚)?可|眠(?:尚)?可|睡眠(?:尚)?(?:可|正常)|二便(?:尚)?(?:调|正常|可)|大小便(?:正常|调)|神清(?:语利)?|精神(?:尚)?(?:可|好)|呼吸(?:目前)?(?:平稳|平顺|均匀)|面色(?:红润|正常)|生命体征平稳)$/u;
/** 「未诉二便调」等构词错误不承载鉴别依据，只去掉孤立的错误分句。 */
export function withoutSpuriousNormalFindingNegation(value: string): string {
  const filtered = value.replace(/(^|[，,。；;])\s*(?:病历未记录|未诉)([^，,。；;]+)(?=$|[，,。；;])/gu,
    (clause, separator: string, finding: string) => NORMAL_FINDING_ITEM.test(finding.trim()) ? separator : clause);
  return filtered === value ? value : filtered.replace(/^[，,。；;]+|[，,；;]+(?=[，,。；;]|$)/gu, "").trim() || value;
}

export function withoutNormalFindingSegments(basis: string): string {
  if (!basis) return basis;
  const segments = basis.split(/[；;]/u).map((segment) => segment.trim()).filter(Boolean);
  const kept = segments.filter((segment) => {
    const items = segment.split(/[，,、]/u).map((item) => item.trim().replace(/[。.]$/u, "")).filter(Boolean);
    return !items.every((item) => NORMAL_FINDING_ITEM.test(item) || /^(?:无|未见|否认|不)/u.test(item));
  });
  return kept.join("；");
}

/** 模型照抄“正常所见不参与辨证”时，所举所见也必须逐项出自本例；不改写舌脉成另一种舌脉。 */
export function withoutUnrecordedNormalCommentary(value: string, recordText: string): string {
  const source = String(recordText || "").normalize("NFKC").replace(/\s+/gu, "");
  return (String(value || "").match(/[^。；;]+[。；;]?/gu) || []).filter((sentence) => {
    if (!/正常所见|不参与辨证/u.test(sentence)) return true;
    const named = textConsistency.normalFindingForms.filter((form) => sentence.includes(form) &&
      !textConsistency.normalFindingForms.some((longer) => longer !== form && longer.includes(form) && sentence.includes(longer)));
    // 苔薄白腻、脉平缓而无力不能只截前半词当作正常所见。
    return named.length > 0 && named.every((form) => new RegExp(`${form}(?=$|[，,。；;：:、苔脉舌])`, "u").test(source));
  }).join("");
}

export function recordHasTongueAndPulse(clinicalContext: string): boolean {
  const record = String(clinicalContext || "").normalize("NFKC");
  return TONGUE_FINDING.test(record) && PULSE_FINDING.test(record) && !UNRECORDED_INSPECTION.test(record);
}

/** 模型写进 pathogenesis.uncertainties、说的是这一轴的那一项（item 或 affects 提到「病性」/「病位」或这一轴的某个词）；没有返回空串。 */
function natureUncertaintyItem(rawUncertainties: unknown, natureLabel: string, axisWord = "病性", clinicalContext = ""): string {
  const labels = natureLabel.split("、").map((label) => label.trim()).filter((label) => label.length >= 2);
  for (const row of Array.isArray(rawUncertainties) ? rawUncertainties : []) {
    if (!row || typeof row !== "object" || Array.isArray(row)) continue;
    // 交付面不交付的待核实项（问病历已写明的事、提示段内部说法、评论证名本身）不拿来写说明（第四十六轮，与 delivered-surface 同一判据）。
    if (uncertaintyLeaksPromptWording(row as Record<string, unknown>) || uncertaintyDiscussesSyndromeNaming(row as Record<string, unknown>) ||
      (clinicalContext && uncertaintyAnsweredByRecord(String((row as Record<string, unknown>).item || ""), clinicalContext))) continue;
    const item = typeof (row as Record<string, unknown>).item === "string" ? String((row as Record<string, unknown>).item).trim() : "";
    const affects = typeof (row as Record<string, unknown>).affects === "string" ? String((row as Record<string, unknown>).affects) : "";
    if (!item || item.length > 12) continue;
    if (affects.includes(axisWord) || labels.some((label) => item.includes(label) || affects.includes(label))) return item;
  }
  return "";
}

// 寒热病性的独立证据维度。2026-11-08 第三十七轮（甲方 11.05「病位病性低置信」）：最常见的寒热感写法（畏寒、肢冷、四肢不温、
// 五心烦热、潮热）与津液写法（口干、咽干）不在表里，「畏寒、肢冷，脉沉细」只数到脉一项、被降成有界。同一维度的写法归一组，不加新维度。
const M03_COLD_HEAT_QUALITY_DIMENSIONS = [
  /面色|两颧|颧红|面红|目赤|精神|神志/,
  /口鼻气|气息|呼吸急促/,
  /舌|苔/,
  /脉/,
  /胸|腹|心下|喜按|拒按/,
  /小便|排尿|尿色|尿量|尿频|尿急/,
  /口渴|不渴|欲饮|不欲饮|喜冷饮|喜热饮|口干|咽干|口燥/,
  /大便|排便|便秘|便溏|下利|泄泻/,
  /恶寒|恶热|怕冷|怕热|发热|寒热|畏寒|畏冷|形寒|肢冷|厥冷|不温|潮热|烦热|五心|手足心热|身热/,
  /汗出|无汗|自汗|盗汗|大汗|冷汗/,
] as const;

function m03QualityDimensionCount(text: string, dimensions: readonly RegExp[]): number {
  return dimensions.filter((pattern) => pattern.test(text)).length;
}

type ColdHeatPole = "cold" | "heat";
const COLD_HEAT_SIGN_DIMENSIONS = (coldHeatSignsJson as { dimensions: Array<{ dimension: string; cold: string; heat: string }> }).dimensions
  .map((row) => ({
    dimension: row.dimension,
    cold: row.cold ? new RegExp(row.cold, "gu") : null,
    heat: row.heat ? new RegExp(row.heat, "gu") : null,
  }));

/** 病性栏写到的寒热属性：寒/凉 → 寒，热/火/温 → 热（「寒热错杂」两者都有）。 */
export function coldHeatPolesOfNatureLabels(labels: string): ColdHeatPole[] {
  const text = String(labels || "");
  return [
    ...(/[寒凉]/u.test(text) ? ["cold" as const] : []),
    ...(/[热火温]/u.test(text) ? ["heat" as const] : []),
  ];
}

/**
 * 病历里支持某一寒热属性的见证：按维度（面色、寒热感、胸腹喜恶、口渴、痰涕涎、小便、大便、神志、舌、脉）归组，
 * 只认肯定的提及（否认、未问及、他人的不算）。返回维度集合与所在分句原文。
 */
export function recordColdHeatSupport(recordText: string, pole: ColdHeatPole): { dimensions: Set<string>; quotes: string[]; terms: string[] } {
  const text = String(recordText || "").normalize("NFKC");
  const dimensions = new Set<string>();
  const quotes: string[] = [];
  const terms: string[] = [];
  for (const row of COLD_HEAT_SIGN_DIMENSIONS) {
    const pattern = row[pole];
    if (!pattern) continue;
    pattern.lastIndex = 0;
    for (const match of text.matchAll(pattern)) {
      const at = match.index ?? 0;
      // 只看所在逗号分句的读法（clauseLocalMentionPolarityAt）：「无畏寒，无肢冷，舌淡」的舌淡是肯定的；补依据只加不删，宁可少认。
      if (clauseLocalMentionPolarityAt(text, at) !== "affirmed") continue;
      // 同一维度的几处写法都记下（「舌红，苔薄黄」两处都算舌象；此前只记第一处，说明里写「只见于舌红」，依据栏却列着苔薄黄，第四十六轮 C054）。
      if (!terms.includes(match[0])) terms.push(match[0]);
      if (dimensions.has(row.dimension)) continue;
      dimensions.add(row.dimension);
      // 栏目名后的冒号归一后是半角（「舌象：舌红」→「舌象:舌红」），也作小句边界，引文不带栏目名（第四十六轮回放 C054 依据补成「舌象:舌红」）。
      const left = Math.max(text.lastIndexOf("，", at), text.lastIndexOf(",", at), text.lastIndexOf("。", at), text.lastIndexOf("；", at), text.lastIndexOf(";", at), text.lastIndexOf("\n", at), text.lastIndexOf("：", at), text.lastIndexOf(":", at));
      const rightCandidates = ["，", ",", "。", "；", "\n"].map((mark) => text.indexOf(mark, at)).filter((index) => index >= 0);
      const right = rightCandidates.length > 0 ? Math.min(...rightCandidates) : text.length;
      const quote = text.slice(left + 1, right).trim();
      if (quote && quote.length <= 30 && !quotes.includes(quote)) quotes.push(quote);
    }
  }
  // 体温读数不低于 37.3℃ 也是寒热感这一维的热象（「体温38.0℃」没写「发热」二字，第四十六轮复核 C072）。数值阈值。
  if (pole === "heat" && !dimensions.has("寒热感")) {
    const temperature = recordedTemperatureClause(String(recordText || ""));
    if (temperature) {
      dimensions.add("寒热感");
      terms.push(temperature);
      if (!quotes.includes(temperature)) quotes.push(temperature);
    }
  }
  return { dimensions, quotes, terms };
}

/**
 * 病性栏每一条在依据里要有它自己的表现（2026-11-15 第四十六轮，逐字复核 H 项：依据栏「鼻翼扇动、胸壁凹陷」作热的依据而漏列发热、
 * 「头痛、加班」作血虚气虚的依据、说明句「病性X中个别要素尚缺直接的病历依据」不说缺哪一条）。按条判：
 *  · 认得出这一条该有的表现（气血阴阳虚、气滞、实邪五类见 analysis-element-closure 的受治理表；寒、热按寒热见证表）：依据里已有就不动；
 *    依据里没有而病历有，把病历原文小句补进依据（至多两句）；病历也没有，记为「病历未见」并给出该有的表现，供有界说明点名。
 *  · 认不出（风、毒、内风…）：记为认不出，不判。
 * 只补依据、不删病性，不改已定的把握度（有界说明才用到「病历未见」）。
 */
const COLD_HEAT_TYPICAL_SIGNS: Readonly<Record<ColdHeatPole, readonly string[]>> = {
  heat: ["发热", "口渴", "小便黄", "舌红", "苔黄", "脉数"],
  cold: ["畏寒", "肢冷", "口淡不渴", "小便清长", "舌淡", "脉迟"],
};
/**
 * 病性栏这一条是不是证名本身就有的那一类（宽口径，只用来决定通用表现表能不能拦已确定）：病邪、病理产物看证名里有没有那个字（湿、痰、瘀…）；
 * 气血阴阳虚看证名里有没有那一类的字，或证名是虚证（虚、弱、亏、不足、怯、衰）时的气虚；气滞看证名里有没有气、郁、滞。
 */
const NATURE_LABEL_NAME_CHARACTERS: ReadonlyArray<readonly [RegExp, RegExp]> = [
  [/血虚|血亏|血不足|营血/u, /血/u], [/阴虚|阴亏|阴/u, /阴/u], [/阳虚|阳亏|阳气不足|阳衰|阳脱/u, /阳|寒/u],
  [/气虚|气亏|气弱|气不足/u, /气|虚|弱|亏|不足|怯|衰|不固/u], [/气滞|气郁|郁/u, /气|郁|滞/u],
  [/湿/u, /湿/u], [/痰/u, /痰/u], [/瘀/u, /瘀/u], [/水/u, /水|饮/u], [/饮/u, /饮|水/u],
];
function natureLabelNamedBySyndrome(label: string, syndromeNames: string): boolean {
  if (!syndromeNames) return false;
  const rows = NATURE_LABEL_NAME_CHARACTERS.filter(([labelPattern]) => labelPattern.test(label));
  return rows.length > 0 && rows.every(([, namePattern]) => namePattern.test(syndromeNames));
}

/** 病历里体温不低于 37.3℃ 的那一小句（「体温38.0℃」「T 38.5℃」）。没有返回空串。 */
function recordedTemperatureClause(clinicalContext: string): string {
  const text = String(clinicalContext || "");
  for (const match of text.matchAll(/(?:体温|腋温|肛温|耳温|T)\s*[:：]?\s*(?:最高|达)?\s*(\d{2}(?:\.\d)?)\s*(?:℃|°C|度)/gu)) {
    if (Number(match[1]) < 37.3 || Number(match[1]) > 43) continue;
    const at = match.index ?? 0;
    const left = Math.max(...["，", ",", "。", "；", ";", "\n", "：", ":"].map((mark) => text.lastIndexOf(mark, at)));
    const rights = ["，", ",", "。", "；", ";", "\n"].map((mark) => text.indexOf(mark, at)).filter((index) => index >= 0);
    const quote = text.slice(left + 1, rights.length > 0 ? Math.min(...rights) : text.length).trim();
    if (quote && quote.length <= 30) return quote;
  }
  return "";
}

export function natureAxisElementSupport(
  labels: readonly string[],
  basis: string,
  clinicalContext: string,
): { basis: string; unsupported: Array<{ label: string; signs: string[] }>; unknown: string[] } {
  const segments = String(basis || "").split(/[；;]/u).map((segment) => segment.trim()).filter(Boolean);
  const unsupported: Array<{ label: string; signs: string[] }> = [];
  const unknown: string[] = [];
  for (const label of labels) {
    const parts: Array<{ hit: boolean; quotes: string[]; signs: readonly string[] }> = [];
    const signs = natureLabelSignTerms(label);
    const basisText = segments.join("；");
    if (signs.length > 0) parts.push({ hit: signs.some((sign) => textHasSign(basisText, sign)), quotes: clinicalContext ? recordSignQuotes(clinicalContext, signs) : [], signs });
    for (const pole of coldHeatPolesOfNatureLabels(label)) {
      const hit = COLD_HEAT_SIGN_DIMENSIONS.some((row) => row[pole] !== null && new RegExp(row[pole]!.source, "u").test(basisText));
      const quotes = clinicalContext ? recordColdHeatSupport(clinicalContext, pole).quotes : [];
      // 体温读数本身就是热象（「体温38.0℃」没写「发热」二字，第四十六轮复核 C072 以鼻扇、胸凹作热的依据而漏列 T38.0）：数值阈值 37.3℃。
      const temperature = pole === "heat" && clinicalContext ? recordedTemperatureClause(clinicalContext) : "";
      parts.push({ hit: hit || (Boolean(temperature) && basisText.includes(temperature)), quotes: temperature && !quotes.includes(temperature) ? [...quotes, temperature] : quotes, signs: COLD_HEAT_TYPICAL_SIGNS[pole] });
    }
    if (parts.length === 0) { unknown.push(label); continue; }
    for (const part of parts) {
      if (part.hit) continue;
      // 模型写的依据整段都对不上病历（接地后为空）时不替它补：那是依据缺失，照旧「尚缺直接的病历依据」；只在已有接地依据时补漏摘的那一条。
      if (part.quotes.length === 0 || basis.trim() === "") {
        if (part.quotes.length > 0) continue;
        if (!unsupported.some((item) => item.label === label)) unsupported.push({ label, signs: [...part.signs] });
        continue;
      }
      for (const quote of part.quotes.filter((item) => !segments.some((segment) => segment.includes(item) || item.includes(segment))).slice(0, 2)) segments.push(quote);
    }
  }
  return { basis: segments.join("；"), unsupported, unknown };
}

/**
 * 寒热属性有界时的说明（2026-11-15 第四十六轮）：写还缺哪几项问诊、查体（舌象、脉象、口渴、二便、寒热喜恶里病历一处都没写的），已见的写在括号里。
 * 此前「寒热属性目前只见于「舌红」…尚待核实」被复核员与甲方当成「依据只有一条」类机械句（C054、C071、m38）。
 */
const COLD_HEAT_PENDING_DIMENSIONS: ReadonlyArray<readonly [string, string]> = [["舌", "舌象"], ["脉", "脉象"], ["口渴", "口渴"], ["小便", "小便"], ["大便", "大便"], ["寒热感", "寒热喜恶"]];
export function coldHeatPendingReason(seenTerms: readonly string[], clinicalContext: string): string {
  const text = String(clinicalContext || "").normalize("NFKC");
  const recorded = (dimension: string) => COLD_HEAT_SIGN_DIMENSIONS.some((row) => row.dimension === dimension &&
    (["cold", "heat"] as const).some((pole) => row[pole] !== null && new RegExp(row[pole]!.source, "u").test(text))) ||
    (dimension === "舌" && TONGUE_FINDING.test(text)) || (dimension === "脉" && PULSE_FINDING.test(text)) || (dimension === "口渴" && /口(?:不)?渴|口干|不渴/u.test(text)) ||
    (dimension === "小便" && /小便|尿/u.test(text)) || (dimension === "大便" && /大便|便溏|便秘|便干/u.test(text));
  const missing = COLD_HEAT_PENDING_DIMENSIONS.filter(([dimension]) => !recorded(dimension)).map(([, label]) => label);
  const merged = missing.includes("小便") && missing.includes("大便") ? [...missing.filter((label) => label !== "小便" && label !== "大便"), "二便"] : missing;
  const seen = [...new Set(seenTerms)].slice(0, 3);
  const seenNote = seen.length > 0 ? `（已见${seen.join("、")}）` : "";
  return merged.length > 0 ? `寒热尚需结合${merged.join("、")}判断${seenNote}` : `寒热属性尚待复诊核实${seenNote}`;
}

const NONDIAGNOSTIC_WESTERN_SUPPORT = /^(?:不限定|未限定|既往体健|无特殊病史|无用药史|无过敏史|纳可|纳眠可|二便正常|大小便正常|口不渴(?:，?二便正常)?|面色正常|神清)$/;

/**
 * M03 质量门的局部降级投影。
 *
 * 这一步只做四类可逆操作：删除未接地/无鉴别力项、把 resolved 降为 bounded、
 * 从已经存在的病机链投影重复结构字段、追加医生可见的质量边界。它不新增证候、病机、
 * 治法或患者事实。真正的硬安全边界仍由 m03SafetyContractIssue 独立执行。
 */
// 「无」后面是固定搭配或虚词的不算（无汗、无力、无明显诱因、无法、无需…）；前面是「有无、并无、尚无」的也不算。
// 2026-10-17 补：无定处、无常、无度、无端、无故（甲方标准病历 9 瘾疹「发无定处」被改成「发未诉定处」）。
// 2026-10-18：X 放宽到 16 字（甲方标准病历 2 辨病依据「无气从少腹上冲胸咽之奔豚特征」13 字，旧上限 10 字漏过）。
// 2026-10-18：「示无里热」「提示里无湿热积滞」「里和无损」是辨证推断，不是患者没提到的症状（甲方标准病历 1/3/9 三次生成都出现
//「示未诉里热」「里未诉湿热积滞」「里和未诉损」）。「无」前面是 示/里/内 的、「无损」，都不改。
const UNRECORDED_NEGATIVE_FEATURE = /(?<![有毫并尚全已绝暂若虽示里内])(?<!有[时似])无(?![汗力痰苔华味法论需妨效碍形名根以所不可非明定常度端故损权源制依养助]|主(?!诉)|神(?!疲|志|昏|情)|关(?!节))([\u4e00-\u9fff]{2,12}?)(?=之[\u4e00-\u9fff]{0,6}(?:特征|表现|症状))/gu;
// 病机字（有限闭集）：「之」前的那一段带这些字之一才算病机（积滞、湿热、肝郁、血瘀、阴虚火旺…）。
const MECHANISM_WORD = /[积滞湿热寒瘀痰虚郁火风燥毒饮亢逆陷脱闭结]/u;
// 「无 + 病名或病机（2–6 字）+ 之 + 症状列举」到分句末（第三十八轮）。病名/病机这一段与症状都不能再含「无」「之」。
const MECHANISM_OF_FINDINGS_NEGATIVE = /(?<![有毫并尚全已绝暂若虽示里内])无((?:(?![无之])[\u4e00-\u9fff]){2,6}?)之((?:(?![无之])[\u4e00-\u9fff]){2,10}(?:、(?:(?![无之])[\u4e00-\u9fff]){2,10}){0,4})(?=[，,。；;）)]|$)/gu;
// 对象里不能再有「无」：「无脓无屑」曾整段当成一个对象改成「未诉脓无屑」（2026-10-19 验收集 X-C-0192）。
// 「无神」「无关」是固定词，但「无神疲乏力」「无关节痛」是对症状的否认（2026-10-19 Claude 评审 M 集 SD-468043、SD-482122：原样留成「无X」）。
// 「时有时无」「似有似无」说的是时有发生，不是否认（真实病历：「皮疹时有时无为主症」曾写成「皮疹时有时未诉为主症」）；「活动时无胸痛」照旧是没问到的阴性。
const UNRECORDED_NEGATIVE = /(?<![有毫并尚全已绝暂若虽示里内])(?<!有[时似])无(?![汗力痰苔华味法论需妨效碍形名根以所不可非明定常度端故损权源制依养助]|主(?!诉)|神(?!疲|志|昏|情)|关(?!节))((?:(?!无)[\u4e00-\u9fff]){2,16}?)(?=[、，,。；;：:）)]|等|及|和|或|与|为(?:主|特点)|示|提示|表明|说明|故|$)/gu;

/**
 * 病历是否写到过这个阴性项的对象（无论肯定还是否定）。2–3 字的词要原词出现；4 字以上的长短语换个说法很常见
 *（输出「无发热恶寒」，病历「无恶寒发热」），首尾两个字都在病历里出现就算写到过，宁可留着「无」也不错改。
 */
/**
 * 病历写了具体皮损形态（水疱、红斑、丘疹、风团…）就算写到过「皮疹」这个总称（2026-10-19 甲方标准病历 8：病历「片状红斑，其上可见
 * 米粒大小水疱」，肋间神经痛一行的「无皮疹」被改成「未诉皮疹」）。闭集，只认皮疹这一组总称与形态。
 */
const RASH_GENERIC_TERM = /^(?:皮疹|皮损|疹子)$/u;
function recordShowsRashForm(record: string, term: string): boolean {
  return RASH_GENERIC_TERM.test(term) && (SKIN_LESION_FORM.test(record) || record.includes("皮损"));
}

/**
 * 「进行性黄疸」：带程度/病程限定的同义组词，病历用同组的另一种写法带着同一个限定（「进行性巩膜黄染」）也算写到了
 *（第四十六轮甲方 100 例 C017：西医鉴别「无进行性黄疸」被改成「未诉进行性黄疸」，病历明写进行性巩膜黄染）。限定词是闭集。
 */
function qualifiedGroupForms(term: string): string[] {
  const match = term.match(/^(进行性|持续性|反复)(.{2,6})$/u);
  if (!match) return [];
  const group = POSITIVE_FACT_EQUIVALENT_GROUPS.find((forms) => forms.includes(match[2]));
  return group ? group.filter((form) => form !== match[2]).map((form) => `${match[1]}${form}`) : [];
}

function recordMentionsNegatedTerm(record: string, term: string): boolean {
  if (textConsistency.affirmativeStateGroups.some((group) => group.includes(term) && group.some((form) => record.includes(form)))) return true;
  if (record.includes(term) || recordShowsRashForm(record, term)) return true;
  // 「无停经史」对病历「本次月经未按时来潮」：停经的别的写法也算写到过（第四十六轮复核 n17，曾改成「未诉停经史」，与病历相反）。
  if (/^停经(?:史)?$/u.test(term) && recordWritesStoppedPeriod(record)) return true;
  if (qualifiedGroupForms(term).some((form) => record.includes(form))) return true;
  // 「无吸烟史」对病历「不吸烟」：「…史」查的是那件事本身（2026-10-19 Claude 评审甲方病历 5：COPD 鉴别成了「未记录吸烟史」）。
  if (/^[\u4e00-\u9fff]{2,8}史$/u.test(term) && record.includes(term.slice(0, -1))) return true;
  // 同一概念的别的写法也算写到过（受治理的同义词组 POSITIVE_FACT_EQUIVALENT_GROUPS，与净化器同一份）：病历「大便干结5天」「5天未解大便」，
  // 鉴别里的「无便秘」不能改成「未诉便秘」（2026-10-19 留出例 S055）；不寐/眠差之于失眠、眩晕之于头晕同理。
  // 只从总称往下展开：「无高热」「无下腹痛」说的是下位词，病历写了发热、腹痛不等于写到过高热、下腹痛（同表的 NARROWER_THAN_GROUP_CANONICAL）。
  if (!NARROWER_THAN_GROUP_CANONICAL.has(term) &&
    POSITIVE_FACT_EQUIVALENT_GROUPS.find((group) => group.includes(term))?.some((form) => record.includes(form))) return true;
  // 两字词中间隔着修饰也算写到过：病历「腹中冷痛」，输出「无腹痛」不能改成「未诉腹痛」（2026-10-18 留出例 S058）。
  if (term.length === 2) {
    for (let at = record.indexOf(term[0]); at >= 0; at = record.indexOf(term[0], at + 1)) {
      const window = record.slice(at + 1, at + 4);
      const tail = window.indexOf(term[1]);
      if (tail >= 0 && !/[，,。；;、：:]/u.test(window.slice(0, tail))) return true;
    }
    return false;
  }
  if (term.length < 4) return false;
  // 首尾两字要在病历里挨着出现（中间至多隔 2 字，前后颠倒也算）：「言语清晰，小便不利」不算写到过「言语不利」（2026-10-18 验收集 M，
  // 中医鉴别里「无言语不利」「无口舌歪斜」因此没改成「未诉…」）；「无发热恶寒」对病历「无恶寒发热」仍算写到过。
  const head = term.slice(0, 2);
  const tail = term.slice(-2);
  for (const [first, second] of [[head, tail], [tail, head]]) {
    for (let at = record.indexOf(first); at >= 0; at = record.indexOf(first, at + 1)) {
      const after = at + first.length;
      if (record.slice(after, after + 2 + second.length).includes(second)) return true;
    }
  }
  return false;
}

/**
 * 把病历没有记录过的「无X」写成「未诉X」。病历为空时原样返回（无从判断）。
 *
 * 2026-10-18 起这是所有「写给医生看的患者事实」字段共用的一条判据：辨病/辨证依据，以及中医病名、证候、西医鉴别的
 * reason 与 distinguishingPoints（由 groundDifferentialNegativeAssertions 在分句核对之后再调一次）。此前只有两条依据字段用它，
 * 西医鉴别里句中的「…、无夜间痛；」（甲方标准病历 6 腰椎转移瘤一项）因为不在分句开头而两边都没管。
 */
export function unrecordedNegativesAsNotReported(text: string, clinicalContext: string, options: { differential?: boolean } = {}): string {
  return observeTextRewrite({ ...DELIVERY_REWRITE_RULES.negative, ruleId: "m03.negative_missing" }, text, () => {
  const record = clinicalContext.normalize("NFKC").replace(/\s+/g, "");
  if (!record) return text;
  // 鉴别行的要点里，同一分句的顿号列举另有一项写「有…/多有…/常见…」（「起病较对称、无典型静止性震颤、有明确用药或脑血管病史」）：
  // 这一串是在描述被鉴别的那个病，不是本例的阴性（第四十六轮复核 C088：改成「未诉典型静止性震颤」，与病历「静止时右手明显颤抖」相反）。只用于鉴别行。
  const entityList = (offset: number, whole: string) => {
    if (!options.differential) return false;
    const clauseStart = whole.slice(0, offset).search(/[^，,。；;]*$/u);
    const clauseEnd = whole.slice(offset).search(/[，,。；;]/u);
    const clause = whole.slice(Math.max(clauseStart, 0), clauseEnd < 0 ? whole.length : offset + clauseEnd);
    return !/^(?:本例|患者|病人|该患)/u.test(clause.trim()) && clause.split("、").some((item) => /^(?:有|多有|常有|可有|多见|常见)/u.test(item.trim()));
  };
  // 「无…结果/报告/记录」说的是缺这份资料，不是否认症状，照原样留。「钡透无异常」说的是检查结论，也不是病人否认（第三十三轮 W27 曾改成「钡透未诉异常」）。
  // 查病历时去掉「之…表现/特征/症状/象」：「无善惊易恐之表现」查的是善惊易恐（病历写着它就不改）。
  // 「无典型辐射状血管网」查的是辐射状血管网（D 集 X-D-0379：病历写着「呈辐射状血管网」，却改成了「未诉典型辐射状血管网」）。
  const core = (term: string) => term.replace(/之[\u4e00-\u9fff]{0,6}(?:特征|表现|症状|象)$/u, "").replace(/^(?:典型|明显|明确|特征性)(?:的)?/u, "");
  // 同一分句里「无」之前已有「示/提示/表明/说明/可知」时，「无X」是从记录推出的判断（「二便调示里和无热结」），不是对症状的否认，照原样留
  //（2026-10-19 甲方标准病历 1 复测：曾改成「示里和未诉热结」）。紧挨着的「示无」已由正则的后顾排除，这里管隔了几个字的。
  // 「…为无热象之佐」「虚劳无传染性」同理：「为无」后接的是判断，「…象」「…性」是推断出的性质，不是病人的症状（2026-10-19 甲方标准病历 3、5 第三轮复测）。
  const inferred = (offset: number, whole: string, term = "") =>
    /(?:示|表明|说明|可知)[^，,。；;]*$/u.test(whole.slice(0, offset)) || /为$/u.test(whole.slice(0, offset)) || /^[\u4e00-\u9fff]{1,3}[象性](?:之|$)/u.test(term) ||
    notAPatientDenial(offset, whole, term) || entityList(offset, whole);
  // 「亦无积滞之脘腹胀满、嗳腐吞酸」：「无」后面先是另一个病或病机（积滞），再「之」接一列症状。说的是本例没有那些症状——病历没写过时
  // 照样是没问到的阴性（第三十八轮，甲方 11.05 病历12 辨证依据，qwen 评审「依据可追溯」判不过）。改成「未诉脘腹胀满、嗳腐吞酸等积滞表现」：
  // 症状一项一项查病历，有一项写到过（肯定或否定）就整段不动；「之」后是「表现/特征/象」的归下面那条，「与…相区分」这类写别的病的不动。
  const withMechanismFindings = text.replace(MECHANISM_OF_FINDINGS_NEGATIVE, (match, mechanism: string, list: string, offset: number, whole: string) => {
    const items = list.split("、").map((item) => item.trim());
    if (items.some((item) => item.length < 2) || /(?:表现|特征|症状|象)$/u.test(list) || inferred(offset, whole, items[0])) return match;
    // 「与之、较之、随之」里的「之」是代词，不是「病机之症状」（2026-12-22：「干咳无痰与之相近」曾写成「干咳未诉相近等痰与表现」）。
    if (/[与和同较比随因为谓]$/u.test(mechanism)) return match;
    // 「之」前得是病名或病机（积滞、湿热、肝郁…），「之」后不能是病名：「无矢气之肠结」写的是肠结这个病没有矢气（第十九轮 H 集），不是本例的阴性。
    const isDiseaseName = (name: string) => textbookDiseaseNames.includes(name) || isGovernedTcmDiseaseName(name);
    if (items.some(isDiseaseName) || !(isDiseaseName(mechanism) || MECHANISM_WORD.test(mechanism))) return match;
    if (items.some((item) => recordMentionsNegatedTerm(record, item))) return match;
    return `未诉${items.join("、")}等${mechanism}表现`;
  });
  // 改写后读不通的不改，留模型原话（2026-11-14 第四十五轮，甲方 100 例约 20 份：「未诉痛性乳房肿块」原意无痛性、「非未诉性交而遗」
  //「未诉然阴虚火旺」「未诉多潮热盗汗」）：「无」后是构词（无痛性、无菌、无色、无规律），或前面是「非/之/推/亦非」、后面紧跟虚词（然、多、可、诸、即）。
  // 对象本身又带否定或检查结论的（「喉镜未见新生物」「心电图正常」「心率86次/分」），前面的「无」不是在否认一个表现，改写成「未诉…」读成反话
  //（第四十六轮复核 n36「未诉喉镜未见新生物」、m18「未诉心率86次/分」）。构词守卫。
  const unreadable = (term: string, offset: number, whole: string) =>
    textConsistency.nonNegativeWuTails.some((tail) => term.startsWith(tail)) ||
    /^(?:痛性|菌|色|规律|诱因|然|多|可|诸|即|其|性|意(?:中|间|地|发现)|症状性)/u.test(term) || /(?:非|之|推|并非|所需|所载|所述)$/u.test(whole.slice(Math.max(0, offset - 2), offset)) ||
    /未见|无|未|阴性|正常|异常|\d/u.test(term) ||
    // 对象是一句正常所见（二便调、纳眠可、大便通畅）：写成「未诉二便调」读不通，留模型原话（2026-11-28 百例终审 D033）。
    /(?:调|尚可|如常|通畅|规律)$/u.test(term);
  // 「无高热及全身酸痛记录」说的是整串都没有记录：「记录」在列举末尾，只看第一项会改成「未诉高热及全身酸痛记录」（第一一四轮，真实流量盲评多份点名）。
  // 只认列举自己以「记录/记载」收尾；中间有「故、需、提示」这类转接，或末尾是检查、资料的，前面列的仍是没问到的症状，照旧写未诉。
  const listOfMissingRecords = (end: number, whole: string) => /^(?:(?![故需应须待提示而但])[^，,。；;]){0,30}(?:记录|记载)(?=[，,。；;）)]|$)/u.test(whole.slice(end));
  const out = withMechanismFindings.replace(UNRECORDED_NEGATIVE, (match, term: string, offset: number, whole: string) =>
    listOfMissingRecords(offset + match.length, whole) || inferred(offset, whole, term) || unreadable(term, offset, whole) || recordMentionsNegatedTerm(record, core(term)) || /(?:结果|报告|记录|资料|检查|数据|依据|证据|佐证)$/u.test(term) || /^(?:明显|特殊|其他)?异常$/u.test(term) ? match : `未诉${term}`)
    // 「无气从少腹上冲胸咽之奔豚特征」：对象后面接「之…特征/表现/症状」时上面那条够不着（2026-10-19 甲方标准病历 2 第 3 次生成）。
    .replace(UNRECORDED_NEGATIVE_FEATURE, (match, term: string, offset: number, whole: string) =>
      inferred(offset, whole, term) || unreadable(term, offset, whole) || recordMentionsNegatedTerm(record, term) ? match : `未诉${term}`)
    // 「口不渴」「口不干」「口不苦」是同一类阴性写法（2026-10-19 甲方标准病历 1：风温鉴别写「本例…口不渴」，病历没记录口渴与否）。
    .replace(/口不(渴|干|苦)|(?<=^|[，,、；;。：:\s])不(渴)(?=[，,、；;。]|$)/gu, (match, mouth: string | undefined, bare: string | undefined, offset: number, whole: string) => {
      const what = mouth || bare || "";
      const term = `口${what}`;
      return inferred(offset, whole) || recordMentionsNegatedTerm(record, term) || (what === "渴" && /渴|欲饮/u.test(record)) ? match : `未诉${term}`;
    });
  // 已经是「未诉」的再碰上一遍改写，不叠成「未诉未诉矢气」（H 集 X-H-0312、0115）。
  // 「未诉A、未诉B」并成「未诉A、B」：只并相邻的未诉项。中间隔着一个仍是「无X」的项时不并——并过去会读成
  //「无X、B」，把 B 又写回否认（2026-10-18 回放：「未诉头晕、无恶心呕吐、未诉胸脘痞闷」曾并成「…无恶心呕吐、胸脘痞闷」）。
  return out.split(/([，,。；;])/u).map((segment) => {
    const items = segment.split("、");
    return items.map((item, index) => index > 0 && item.startsWith("未诉") && items[index - 1].startsWith("未诉") ? item.slice(2) : item).join("、");
  }).join("").replace(/未诉(?:未诉)+/gu, "未诉");

  });
}

/**
 * 否认与病历相反的那一项删掉（2026-10-21 第十二轮；留出例 S058：病历「腹中冷痛、热敷后舒服」，辨病依据写「未诉腹痛，与肠结相区分」，
 * 西医鉴别「肠易激综合征便秘型」的要点只有一句「未诉腹痛」——模型自己写的，服务端的「无X→未诉X」改写早已认得「腹中冷痛」算写到过腹痛）。
 *
 * 对象：分句里的「未诉/否认/未见/没有/无 + 一列表现」。某一项病历肯定写着（与净化器同一判据 sourceDocumentsAffirmation：
 * 原词或受治理同义词、局部发热守卫、否认后另起肯定小句；另认两字词中间隔一两个字的写法，如「腹中冷痛」之于腹痛），
 * 且病历没有同时否认它，这一项就是假话：只删这一项；整句都是这类项时删掉整个分句。
 * 不删：描述的是被鉴别的那个病（notAPatientDenial）、从记录推出的判断（「示无热象」「为无…之佐」）、带程度/起病限定的否认
 *（「无剧烈头痛」对病历「头痛隐隐」是两件事，见净化器 qualified-negation 一类）。只删不补：不替模型写区分要点。
 */
const DENIAL_SEGMENT = /^(\s*(?:本例|患者|病人|该患者)?(?:亦|也|并|均|尚|且)?)(未诉|否认|未见|没有|无)(?![汗力痰苔华味法论需妨效碍形名根以所不可非明定常度端故损]|神(?!疲|志|昏|情)|关(?!节))([\u4e00-\u9fff、]{2,40})$/u;
const DANGLING_DISTINCTION = /^\s*(?:故|可|借此|以此|据此)?(?:可)?与[^，,。；;]{1,24}(?:相)?(?:区分|鉴别|区别|不同)$/u;
// 两字「部位 + 症状」词中间隔一两个修饰字（腹中冷痛、腰酸痛、胁肋疼痛、腹部胀大、头晕胀痛、心中悸动）：有限闭集的构词式守卫。
// 首字必须是部位、尾字必须是症状字——「阵发性燥热」的发、「流水红肿」的水、「恶梦和心悸」的恶不是部位，不算；
// 中间隔着否定字（口不渴、下腹不痛）或并列连词的也不算。语料回放见 ~/runlogs/r1018/work/r1024/probe/denial-replay.mjs。
const SPLIT_TERM_SITE = /^[头腹腰胁胸咽喉口背颈项膝脘肩心]$/u;
const SPLIT_TERM_SYMPTOM = /^[痛胀晕悸渴肿麻痒闷]$/u;
function recordAffirmsSplitTwoCharacterTerm(affirmedRecord: string, term: string): boolean {
  if (term.length !== 2 || affirmedRecord.includes(term)) return false;
  if (!SPLIT_TERM_SITE.test(term[0]) || !SPLIT_TERM_SYMPTOM.test(term[1])) return false;
  for (let at = affirmedRecord.indexOf(term[0]); at >= 0; at = affirmedRecord.indexOf(term[0], at + 1)) {
    const window = affirmedRecord.slice(at + 1, at + 4);
    const tail = window.indexOf(term[1]);
    // 所在小句前半有否定词（「也没有头痛、胸腹疼痛等不适」）：仍在否认的作用域里。
    const clauseHead = affirmedRecord.slice(0, at).split(/[，,。；;]/u).at(-1) || "";
    // 后面紧跟「不明显/不显/不著」的（「腰部疼痛不明显」）也不算肯定。
    const after = affirmedRecord.slice(at + 1 + tail + 1, at + 1 + tail + 5);
    if (tail >= 1 && !/[，,。；;、：:\s不无未没非否和与及或]/u.test(window.slice(0, tail)) && !/(?:无|没有|没|未|否认|不伴|不)/u.test(clauseHead) &&
      !/^(?:不明显|不显|不著)/u.test(after)) return true;
  }
  return false;
}
const FEVER_TERM_FLOOR: Readonly<Record<string, number>> = { 发热: 37.3, 发烧: 37.3, 身热: 37.3, 体温升高: 37.3, 低热: 37.3, 高热: 39 };
export function recordAffirmsDeniedFinding(clinicalContext: string, rawTerm: string): boolean {
  const term = rawTerm.replace(/^(?:明显|明确)(?:的)?/u, "").replace(/(?:等|表现|症状|史)$/u, "");
  if (term.length < 2 || term.length > 8) return false;
  // 发热类词：病历测得的体温本身就是记录（按各词自己的界值：发热 37.3℃、高热 39℃；只看测得值，不经同义组，免得「发热」证明「高热」）。
  const feverFloor = FEVER_TERM_FLOOR[term];
  if (feverFloor !== undefined) {
    const measured = recordedMaxBodyTemperature(clinicalContext);
    if (measured !== undefined && measured >= feverFloor) return true;
  }
  // 限定词相同的同组写法病历肯定写着（「无进行性黄疸」对「进行性巩膜黄染」）：同一件事，算矛盾（第四十六轮 C017）。
  const qualifiedForms = qualifiedGroupForms(term);
  if (qualifiedForms.length > 0) {
    const affirmedText = (affirmedClinicalText(clinicalContext) || "").normalize("NFKC").replace(/\s+/g, "");
    if (qualifiedForms.some((form) => affirmedText.includes(form))) return true;
  }
  if (new RegExp(`^(?:${NEGATED_TERM_QUALIFIER_SOURCE})`, "u").test(term)) return false;
  if (sourceDocumentsNegation(clinicalContext, term)) return false;
  const affirmed = (affirmedClinicalText(clinicalContext) || "").normalize("NFKC").replace(/\s+/g, "");
  if (textConsistency.affirmativeStateGroups.some((group) => group.includes(term) &&
      group.some((form) => affirmed.includes(form) && !sourceDocumentsNegation(clinicalContext, form)))) return true;
  // 被否认的是同义组里的下位词（咳痰、高热、胃脘痛、入睡困难、眩晕…）时，病历只写了上位词不算矛盾：
  //「咳嗽不重」证明不了有咳痰，「发热3天」证明不了有高热（2026-10-21 甲方历史 aug-B-fenghan「未诉咳痰」本是对的）。
  // 这时要病历肯定写到这个词本身。与否定方向收窄用同一张表（NARROWER_THAN_GROUP_CANONICAL）。
  if (NARROWER_THAN_GROUP_CANONICAL.has(term)) {
    return [term, ...(NARROWER_TERM_SYNONYMS[term] || [])].some((written) => affirmed.includes(written) && sourceDocumentsAffirmation(clinicalContext, written)) ||
      recordAffirmsSplitTwoCharacterTerm(affirmed, term);
  }
  if (sourceDocumentsAffirmation(clinicalContext, term)) return true;
  return recordAffirmsSplitTwoCharacterTerm(affirmed, term);
}
export function withoutDenialsOfRecordedFindings(text: string, clinicalContext: string): string {
  return observeTextRewrite({ ...DELIVERY_REWRITE_RULES.denied, ruleId: "m03.denied_recorded" }, text, () => {
  if (!text || !clinicalContext.trim()) return text;
  const parts = text.split(/([，,；;。])/u);
  let offset = 0;
  const kept: string[] = [];
  let removedLastSegment = false;
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index];
    const segmentOffset = offset;
    offset += part.length;
    if (index % 2 === 1) {
      // 分隔符：前一段被整段删掉时，这个分隔符一并去掉（句末句号除外，留给收尾整理）。
      if (removedLastSegment && part !== "。") continue;
      kept.push(part);
      continue;
    }
    // 前一段整段删掉了，这一段只是它的落脚（「与肠结相区分」）：一并删掉，不留没有依据的结论。
    if (removedLastSegment && DANGLING_DISTINCTION.test(part)) continue;
    removedLastSegment = false;
    const match = part.match(DENIAL_SEGMENT);
    if (!match) {
      kept.push(part);
      continue;
    }
    const [, lead, cue, object] = match;
    const cueOffset = segmentOffset + lead.length;
    const before = text.slice(0, cueOffset);
    if (/(?:示|表明|说明|可知|为)$/u.test(before) || /(?:示|表明|说明|可知)[^，,。；;]*$/u.test(before)) {
      kept.push(part);
      continue;
    }
    // 「未诉有痛风史」「没有出现X」：否认词与所否认的事之间的「有/出现/发生」不是事的一部分（第二十四轮甲方 100 例 C044）。
    const items = object.split(/[、及和与]/u).map((item) => item.replace(/^(?:无|未见|没有)/u, "").replace(/^(?:有|出现|发生)/u, "").trim()).filter(Boolean);
    if (items.length === 0 || items.some((item) => notAPatientDenial(cueOffset, text, item))) {
      kept.push(part);
      continue;
    }
    const contradicted = items.filter((item) => recordAffirmsDeniedFinding(clinicalContext, item));
    if (contradicted.length === 0) {
      kept.push(part);
      continue;
    }
    const remaining = items.filter((item) => !contradicted.includes(item));
    if (remaining.length > 0) {
      kept.push(`${lead}${cue}${remaining.join("、")}`);
      continue;
    }
    removedLastSegment = true;
    // 前面已有的分隔符（「…；」「…，」）留给下一段；整段删后若紧跟句末则把上一个逗号收成句号。
  }
  const result = kept.join("")
    .replace(/^[，,；;。\s]+/u, "")
    .replace(/[，,；;]+(?=。|$)/gu, "")
    .replace(/([，,；;])[，,；;]+/gu, "$1");
  return result.trim() ? result : "";

  });
}

/**
 * 「无X」不是对本例的否认、不改「未诉X」的几种写法（2026-10-19 Claude 评审 H 集，十余处）：
 *  · 「无」长在固定说法里（「痛无休止」「乳汁无由而生」「语无伦次」「似喘无声」「有声无物」「面色无光泽」「疤痕无发」
 *    「无痛性黄疸」），闭集；
 *  · 描述的是另一个病：「无X之肠结」，或分句以病名打头（「口僻仅口眼歪斜而无半身不遂」「痿证以肢体痿弱不用、一般无痛为主」
 *    「牙痛以牙齿疼痛为主、无骨外露久溃」），或分句前半是泛述（「肝脓肿多无波动性黄疸」「恶性多质硬固定、无周期痛」）；
 *  · 核实、追问类分句（「核实：无呕吐」「既往有无无热发作」）；
 *  · 检验或测量（「无眼压资料」「无血钙」）。
 * 以「本例/患者」打头的分句是对本例的断言，只按固定说法与测量项排除。
 */
// 「无菌性脓尿」「无排卵」「无症状性」是医学术语（D 集 X-D-0062、3246）。
// 「无从判定」「无热惊厥」「发作无热」也是固定说法（症状写法是「无发热」）（D 集 X-D-5154、5494、0750）。
const FIXED_WU_COLLOCATION_TAIL = /^(?:休止|由|光泽|伦次|声(?![音嘶])|物(?!质)|发(?![热作病生育])|痛性|菌|排卵|症状|从|热(?:惊厥|发作|反复|象|性))/u;
// 「多为主」是「以泡沫多为主症」这类量词谓语，不是「多见/多为」的泛述（第二十八轮甲方接口病例：「以小便泡沫多为主症、尿时无涩痛」
// 因「多」被当成泛述，未记录的「无涩痛」没有改成「未诉涩痛」）。
const GENERIC_DESCRIPTION_LEAD = /(?<![日正异寻])常(?![规见])|多(?![次年日天发月]|为主)|一般|往往|通常|每每|皆|典型/u;
const CHECK_CLAUSE = /核实|待查|询问|追问|与否|是否|有无|需查|应查/u;
const TEST_FINDING_CONTEXT = /检查|查体|体检|心电图|ECG|导联|P波|QRS|ST段|T波|造影|CT|MRI|磁共振|超声|彩超|B超|X线|胸片|平片|病理|活检|镜下|镜检|培养|涂片|脑脊液|血常规|尿常规|化验|检验|影像|描述|组织|细胞|浸润|阴影|占位|病灶|资料|依据/u;
const MEASUREMENT_TERM = /^(?:血[钙钾钠镁磷糖脂压氧]|眼压|体温|心率|血象|尿[糖蛋]白?|肝功|肾功)/u;
const textbookDiseaseNames = (textbookDiseaseNamesJson as { names: string[] }).names
  .filter((name) => name.length >= 2).sort((left, right) => right.length - left.length);
function notAPatientDenial(offset: number, whole: string, term: string): boolean {
  if (FIXED_WU_COLLOCATION_TAIL.test(term) || /之/u.test(term) || MEASUREMENT_TERM.test(term)) return true;
  const before = whole.slice(0, offset);
  const clause = before.slice(Math.max(before.search(/[^，,。；;\n]*$/u), 0));
  if (CHECK_CLAUSE.test(clause)) return true;
  // 检查所见（心电图、造影、影像、病理、化验）不是患者自诉，「未诉」用不上（2026-10-19 Claude 评审 D 集：「未诉相关P波」
  //「冠脉造影未诉阻塞性病变」「未诉癌组织」「未诉间质浸润描述」）。
  // 只看「无」紧前面同一列举项里的几个字和对象本身：「未提供血常规结果、无面色苍白」的面色苍白仍是症状。
  const nearBefore = before.slice(-6).split(/[、，,；;：:]/u).at(-1) || "";
  if (TEST_FINDING_CONTEXT.test(`${nearBefore}${term}`)) return true;
  return isGenericClinicalDescription(offset, whole);
}

/** 复用净化器的既有主语判据：教材鉴别中另一个病的泛述不是本例断言。 */
export function isGenericClinicalDescription(offset: number, whole: string, includeWholeLead = false): boolean {
  const before = whole.slice(0, offset);
  const clause = before.slice(Math.max(before.search(/[^，,。；;\n]*$/u), 0));
  const lead = clause.replace(/^[\s（(]+/u, "");
  if (/^(?:本例|患者|病人|该患)/u.test(lead)) return false;
  // 「与痈初起光软无头相区分」「与癃闭之尿少无尿痛相区分」：「与…」这半句写的是被鉴别的那个病（第三十五轮 A22、C11 曾改成「光软未诉头」「尿少未诉尿痛」）。
  if (/^(?:可|故|而|亦|并)?与[\u4e00-\u9fff]/u.test(lead)) return true;
  // 「痿证无口舌歪斜」：分句以「X证/X病」打头，写的是那个病（表里的名字是「痿病」，上面的表对不上这种写法）。
  if (/^[\u4e00-\u9fff]{1,3}[证病](?=[^\u4e00-\u9fff]|$)/u.test(lead)) return true;
  if (GENERIC_DESCRIPTION_LEAD.test(clause)) return true;
  if (textbookDiseaseNames.some((name) => lead.startsWith(name) && (lead.length > name.length || includeWholeLead))) return true;
  // 教材表以外的国标病名（口僻、厥证…）：分句开头 2–4 个字正好是一个受控中医病名。
  return [4, 3, 2].some((length) => (lead.length > length || includeWholeLead && lead.length === length) && isGovernedTcmDiseaseName(lead.slice(0, length)));
}

export function applyM03AdvisoryQualityBoundaries(content: string, clinicalContext: string): string {
  return observeTextRewrite({ ...DELIVERY_REWRITE_RULES.surface, ruleId: "surface.applyM03AdvisoryQualityBoundaries" }, content, () => {
  if (!rewriteAllowed("vs.qualityBoundaries")) return content;
  const start = content.indexOf(START_MARKER);
  const end = start >= 0 ? content.indexOf(END_MARKER, start + START_MARKER.length) : -1;
  if (start < 0 || end < 0) return content;
  try {
    const reasoning = JSON.parse(content.slice(start + START_MARKER.length, end).trim()) as Record<string, unknown>;
    if (reasoning.stage !== "diagnose") return content;
    const overview = recordValue(reasoning.overview);
    const western = recordValue(reasoning.westernDiagnosis);
    const primary = recordValue(western?.primary);
    const pathogenesis = recordValue(reasoning.pathogenesis);
    const therapy = recordValue(reasoning.therapy);
    if (!overview || !pathogenesis || !therapy) return content;

    // 需求3：诊断要出三个——西医诊断（含 ICD-10）、中医辨病、中医辨证候。中医病名因此重新成为
    // 展示字段，不能再在归一化阶段删掉。
    //
    // 此前这里写着「产品不展示中医病名」并 delete 掉该字段。提示词（要求填 tcmDiseaseName +
    // tcmDiagnosticRationale）、可见摘要（第 1747 行渲染「**中医病名**」）、结构化契约
    // （m03SemanticIssue 的 tcm_disease_rationale_missing）和界面（「辨病：」一行）都已经按需求3
    // 接好了，唯独这一句把字段在送达客户端之前删掉——实测一组公开医案跑下来，辨病推理写着
    // 「符合『不寐』病范畴」，病名本身却是空的，界面上「辨病」那一行永远不出现。
    // 该字段仍然是可选的：模型给不出稳定病名时留空，不构成门禁。

    const chain = recordList(pathogenesis.chain);
    // 总治法整段没了、病机链的分治法还在（第三十四轮：甲方「恶心、头晕伴流涕」2/93，首轮 JSON 解析失败转工具调用重试后 therapy 丢失，整页退成「未形成结论」）：
    // 按病机链的分治法写总治法，不为缺这一句丢掉一份完整的辨证。
    // 总治法里有一项不是治法（「不详」「待定」）时只去掉这一项，不让它把整句判成不稳定。
    const methodText = markdownCell(therapy.overallMethod);
    if (methodText && isUnstableM03CoreText(methodText)) {
      const stable = methodText.split(/[，,、；;]/u).map((item) => item.trim()).filter((item) => item && !isUnstableM03CoreText(item));
      therapy.overallMethod = stable.join("，");
    }
    if (!markdownCell(therapy.overallMethod).trim()) {
      const directions = [...new Set(chain.map((node) => markdownCell(node.therapyDirection).trim()).filter(Boolean))];
      if (directions.length > 0) {
        therapy.overallMethod = directions.slice(0, 3).join("，");
        if (!telemetryQuieted()) console.warn("[tcm-cdss:telemetry] m03_overall_method_from_chain", { nodes: directions.length });
      }
    }
    if (primary) {
      const fallback = chiefComplaintFallbackDiagnosis(clinicalContext);
      const fallbackFacts = affirmedClinicalSourceClauses(stripClinicalTransportPrefix(fallback.fact || ""))
        .filter((fact) => !isNondiscriminatingWesternSupportingFact(fact));
      const fallbackFact = fallbackFacts[0] || "";
      const currentName = markdownCell(primary.name);
      if (
        !isDisplayableClinicalText(currentName) ||
        isAmbiguousM03WesternPrimaryLabel(currentName) ||
        // 「风湿热」是西医病名（急性风湿热），其中的「湿热」不是证候（验收集 X-D-5901 急性风湿热被换成「心悸」，2026-10-19）。
        /(?:风寒|风热|痰湿|(?<!风)湿热|气虚|血虚|阴虚|阳虚|血瘀|证$)/.test(currentName)
      ) {
        primary.name = symptomLevelWesternName(fallbackFact, fallback.name);
        primary.status = "证据有限";
        primary.confidence = "低";
      }

      const groundedFacts = semanticItems(primary.supportingFacts)
        .flatMap((fact) => exactClinicalSourceQuotes(fact, clinicalContext))
        .flatMap((fact) => affirmedClinicalSourceClauses(stripClinicalTransportPrefix(fact)))
        .filter((fact) =>
          Boolean(fact) &&
          !isNondiscriminatingWesternSupportingFact(fact) &&
          clinicalClausePolarity(fact) === "affirmed" &&
          isWesternSupportingFactPolarityAligned(fact, clinicalContext)
        );
      const documentedCurrentFacts = [
        ...documentedSymptomFieldFacts(clinicalContext),
        ...documentedObjectiveFacts(clinicalContext),
        ...documentedMaterialFacts(clinicalContext),
      ]
        .flatMap((fact) => affirmedClinicalSourceClauses(stripClinicalTransportPrefix(fact)))
        .filter((fact) =>
          Boolean(fact) &&
          !NONDIAGNOSTIC_WESTERN_SUPPORT.test(fact) &&
          !isNondiscriminatingWesternSupportingFact(fact) &&
          isWesternSupportingFactPolarityAligned(fact, clinicalContext)
        );
      const chainFact = chain
        .map((node) => markdownCell(node.patientFact))
        .find((fact) =>
          Boolean(fact) &&
          !isNondiscriminatingWesternSupportingFact(fact) &&
          isWesternSupportingFactPolarityAligned(fact, clinicalContext)
        );
      // 就诊经过分句在这里剥离：三个来源（模型依据、病历投影、病机链）汇合后只此一处，
      // 避免三条路径各写一遍判据后再分叉。剥离结果仍是病历原文的连续子串，逐字可回溯不变。
      primary.supportingFacts = uniqueClinicalFacts([
        ...groundedFacts,
        ...fallbackFacts,
        ...documentedCurrentFacts,
        ...(chainFact ? [chainFact] : []),
      ].flatMap((fact) => discriminatingWesternSupportClauses(fact)))
        .filter((fact) => !NONDIAGNOSTIC_WESTERN_SUPPORT.test(fact))
        .filter((fact) => !isNondiscriminatingWesternSupportingFact(fact))
        .map((fact) => relabelBareVitalSupportingFact(fact, clinicalContext))
        .slice(0, 6);
      if ((primary.supportingFacts as unknown[]).length === 0) {
        primary.status = "证据有限";
        primary.confidence = "低";
        primary.limitations = uniqueClinicalFacts([
          ...semanticItems(primary.limitations),
          "当前缺少可逐字回溯且具有鉴别力的西医诊断依据，西医部分仅作症状性工作判断。",
        ]).slice(0, 12);
      }
      if (!isDisplayableClinicalText(markdownCell(primary.clinicalRationale)) && (primary.supportingFacts as unknown[]).length > 0) {
        primary.clinicalRationale =
          `${String((primary.supportingFacts as unknown[])[0])}支持当前症状性工作判断；具体病因仍需结合病程、查体及必要检查鉴别。`;
      }
    }

    if (western) {
      const submittedDifferentials = deduplicateWesternDifferentials(western.differentials);
      const displayableDifferentials = submittedDifferentials.filter((item) =>
        isDisplayableClinicalText(markdownCell(item.name)) &&
        markdownCell(item.reason).length >= 4 &&
        markdownCell(item.distinguishingPoints).length >= 4
      );
      western.differentials = displayableDifferentials;
      // 下限守卫。这段过滤原本只删不判，是本文件三处同构过滤里唯一没有下限的一处——
      // 紧邻的中医鉴别分支（下方）与 supportingFacts 分支（上方）都在被删空时降级并写明原因。
      //
      // 两层代价：
      // 1) 医生看到的是「有主诊断、鉴别列表为空」，而没有任何迹象表明鉴别项是被系统删掉的，
      //    因此不会去追问——静默变短比明确降级更危险。
      // 2) 它压制了自己的检测器：m03SemanticIssue 的 western_differential_analysis_missing
      //    判据正是「任一鉴别项 reason 或 distinguishingPoints < 4 字」，而这里删掉的恰好就是它们。
      //    本函数在 m03SemanticIssue 之前运行，于是那个本该触发一轮定向修复的 T2 码永远命中不到。
      if (submittedDifferentials.length > 0 && displayableDifferentials.length === 0 && primary) {
        primary.confidence = "低";
        primary.limitations = uniqueClinicalFacts([
          ...semanticItems(primary.limitations),
          "本次未能形成可展示的西医鉴别分析，主诊断按症状性工作判断展示；请结合病程、查体与必要检查自行核对需排除的方向。",
        ]).slice(0, 12);
        lowerEvidenceConfidence(primary.evidence);
      }
    }

    const syndrome = markdownCell(overview.primarySyndrome);
    const syndromeBasis = uniqueClinicalFacts(semanticItems(overview.primarySyndromeBasis));
    overview.primarySyndromeBasis = syndromeBasis;
    const tcmDifferentials = recordList(overview.tcmDifferentials).filter((item) =>
      isDisplayableClinicalText(markdownCell(item.syndrome)) &&
      markdownCell(item.reason).length >= 4 &&
      markdownCell(item.distinguishingPoints).length >= 4
    );
    overview.tcmDifferentials = tcmDifferentials;
    if (syndrome && (syndromeBasis.length === 0 || tcmDifferentials.length === 0)) {
      overview.primarySyndromeResolution = "bounded";
      overview.primarySyndromeResolutionReason = tcmDifferentials.length === 0
        ? "现有资料尚不足以完成相近证型的稳定鉴别，当前证型按有界建议展示。"
        : "当前证型可逐字回溯的本例依据仍有限，按有界建议展示。";
      lowerEvidenceConfidence(overview.evidence);
    }

    // 病位：每个病位都有自己的病历原文依据就是已确定（sanitizeOptionalPathogenesisClassifications 已保证），不再按问诊维度表
    //（舌脉、二便、寒热、汗、眠、纳）数「几个方面」——病位靠主症本身：胞睑肿胀之于胞睑、拒食之于脾胃（第四十一轮，r1054 回顾
    //「病位判断目前只有一个方面的依据」出现在眼科、儿科厌食这类主症就是部位的病历上）。
    const location = recordValue(pathogenesis.locationDifferentiation);
    const nature = recordValue(pathogenesis.natureDifferentiation);
    if (nature?.resolution === "resolved") {
      const labels = [
        ...semanticItems(nature.items),
        ...semanticItems(nature.rootDeficiency),
        ...semanticItems(nature.branchExcess),
      ].join("；");
      const basis = markdownCell(nature.basis);
      const poles = coldHeatPolesOfNatureLabels(labels);
      // 病性写了寒或热、依据栏不到两个维度时，读病历本身的寒热见证（《中医诊断学》寒证、热证的证候表现，按维度归组），
      // 够两个维度就把这些原文补进依据、仍按已确定交付；不够才有界，并点名缺什么（第四十一轮，r1054 回顾 n23：病历写了四肢欠温、
      // 喜温喜按、小便清、大便溏薄、舌淡，依据栏只摘了舌象，被判「寒热属性的依据少于两个方面」）。
      // 依据里的体温读数（≥37.3℃）算寒热感一维（第四十六轮）。
      const basisFeverDimension = poles.includes("heat") && !M03_COLD_HEAT_QUALITY_DIMENSIONS[8].test(basis) && Boolean(recordedTemperatureClause(basis)) ? 1 : 0;
      if (poles.length > 0 && m03QualityDimensionCount(basis, M03_COLD_HEAT_QUALITY_DIMENSIONS) + basisFeverDimension < 2) {
        const support = poles.map((pole) => recordColdHeatSupport(clinicalContext, pole));
        if (support.every((item) => item.dimensions.size >= 2)) {
          const quotes = [...new Set(support.flatMap((item) => item.quotes))].filter((quote) => !basis.includes(quote));
          nature.basis = [basis, ...quotes].filter(Boolean).join("；");
        } else {
          nature.resolution = "bounded";
          nature.resolutionReason = coldHeatPendingReason(support.flatMap((item) => item.terms), clinicalContext);
          setEvidenceConfidence(nature.evidence, "中");
        }
      }
    }

    const projectedSubTherapies = chain.flatMap((node, index) => {
      const therapyDirection = markdownCell(node.therapyDirection);
      const targetPathogenesis = markdownCell(node.pathogenesis);
      const evidence = recordValue(node.evidence) || recordValue(overview.evidence) || {
        evidenceLevel: "model_inference",
        source: "既有病机链的确定性投影",
        confidence: "低",
      };
      return therapyDirection && targetPathogenesis
        ? [{
            therapy: therapyDirection,
            targetPathogenesis,
            priority: index === 0 ? "主要" : "次要",
            evidence,
          }]
        : [];
    });
    const existingSubTherapies = recordList(therapy.subTherapies);
    if (projectedSubTherapies.length > 0 && (
      existingSubTherapies.length === 0 ||
      existingSubTherapies.some((item) =>
        !markdownCell(item.therapy) || !markdownCell(item.targetPathogenesis))
    )) {
      therapy.subTherapies = projectedSubTherapies;
    }

    // 病机链两栏同文时不再借别的主证依据顶替（第一一四轮：真实病历 56 份，盲评 15:0 不如原文——「左侧下腹痛1小时」被换成「左下腹无压痛」）。
    for (const node of rewriteAllowed("vs.chainEvidenceSubstitute") ? chain : []) {
      if (narrativeFingerprint(node.patientFact) !== narrativeFingerprint(node.syndromeEvidence)) continue;
      // 换上的主证依据必须讲的是这个节点的表现（第六十轮，r1077 样张 R046：节点「咽痒、咳嗽一日余」的证候依据被换成了
      // 另一条主证依据「头痛、鼻塞、恶寒」）：与节点表现至少有两个连续的字相同才换；没有这样的依据时两栏同文，不借别的表现。
      const fact = narrativeFingerprint(node.patientFact);
      const sharesFinding = (basis: string) => Array.from({ length: Math.max(0, fact.length - 1) }, (_, index) => fact.slice(index, index + 2))
        .some((pair) => /^[\u4e00-\u9fff]{2}$/u.test(pair) && basis.includes(pair));
      const replacement = syndromeBasis.find((basis) =>
        narrativeFingerprint(basis) &&
        narrativeFingerprint(basis) !== fact &&
        sharesFinding(narrativeFingerprint(basis))
      );
      if (replacement) node.syndromeEvidence = replacement;
    }

    // 辨病/辨证依据里为了和相邻病证区分而写的「无X」：病历没有记录过 X 时改写成「未诉X」（2026-10-13 独立评审：
    // 「无里急后重、无脓血，与痢疾相区分」「无善惊易恐」——病历只有现病史，这些阴性项没有问过）。
    // 只换这一个字的说法，不删内容；病历里出现过该词（无论肯定还是否定）的不动。
    for (const key of ["tcmDiseaseRationale", "tcmDiagnosticRationale"] as const) {
      if (typeof overview[key] !== "string") continue;
      const rewritten = withoutDenialsOfRecordedFindings(unrecordedNegativesAsNotReported(overview[key] as string, clinicalContext), clinicalContext);
      // 依据整句都是被删掉的假否认时留原句（依据栏不能空）——实际极少，留给评审看到。
      if (rewritten.trim()) overview[key] = rewritten;
    }

    // 「辨证推理质量边界」「西医诊断依据边界」两条交付面会删掉（SERVER_QUALITY_BOUNDARY_ITEMS），与上一条同一个开关（vs.selfBoundaryRows）。
    if (rewriteAllowed("vs.selfBoundaryRows")) {
      const strictIssue = m03SemanticIssue(reasoning, clinicalContext);
      const projectedQualityBoundary = [
        markdownCell(overview.primarySyndromeResolutionReason),
        markdownCell(location?.resolutionReason),
        markdownCell(nature?.resolutionReason),
      ].some((value) => /有界|证据维度|依据仍有限/.test(value));
      if (strictIssue || projectedQualityBoundary) {
        const westernOnly = typeof strictIssue === "string" && /^western_|^clinical_wording_/.test(strictIssue);
        const item = westernOnly ? "西医诊断依据边界" : "辨证推理质量边界";
        const reason = westernOnly
          ? "西医部分存在依据完整性或表述层面的不足，已与中医辨证解耦并按有界建议展示。"
          : "部分支撑说明、分类或鉴别深度仍不充分；已保留可回溯的患者事实、工作证候及病机治法。";
        const uncertainties = recordList(pathogenesis.uncertainties).filter((row) => markdownCell(row.item) !== item);
        pathogenesis.uncertainties = [...uncertainties, {
          item,
          reason,
          affects: westernOnly
            ? "影响西医工作诊断的置信度，不影响已通过事实核验的中医辨证部分。"
            : "影响结论深度与鉴别把握，不影响风险筛查和已回溯患者事实。",
        }].slice(0, 12);
      }
    }

    return `${content.slice(0, start + START_MARKER.length)}\n${JSON.stringify(reasoning, null, 2)}\n${content.slice(end)}`;
  } catch {
    return content;
  }

  });
}

const NON_TCM_EVIDENCE_GAP = /(?:缺乏|缺少|未做|未查|尚无|待查|未完善)[^，,。；;]{0,18}(?:CT|MRI|影像|化验|实验室|量表|评分|内镜|彩超|超声|血常规|生化|HbA1c|腹诊|腹部触诊)/i;

/**
 * Modern tests and generic examination gaps may belong in western differential planning, but they
 * must not become the stated reason why an otherwise bounded TCM analysis cannot be formed. This
 * pass rewrites only explanatory projections from conclusions and verbatim facts the model already
 * supplied; it never invents a syndrome, location, nature or pathogenesis node.
 */
export function normalizeM03TcmRationaleEvidenceBoundary(content: string): string {
  return observeTextRewrite({ ...DELIVERY_REWRITE_RULES.surface, ruleId: "surface.normalizeM03TcmRationaleEvidenceBoundary" }, content, () => {
  if (!rewriteAllowed("vs.rationaleBoundary")) return content;
  const start = content.indexOf(START_MARKER);
  const end = start >= 0 ? content.indexOf(END_MARKER, start + START_MARKER.length) : -1;
  if (start < 0 || end < 0) return content;
  try {
    const reasoning = JSON.parse(content.slice(start + START_MARKER.length, end).trim()) as Record<string, unknown>;
    if (reasoning.stage !== "diagnose") return content;
    const overview = recordValue(reasoning.overview);
    const pathogenesis = recordValue(reasoning.pathogenesis);
    if (!overview || !pathogenesis) return content;
    const currentRationale = markdownCell(overview.tcmDiagnosticRationale);
    if (NON_TCM_EVIDENCE_GAP.test(currentRationale)) {
      const basis = semanticItems(overview.primarySyndromeBasis).map(markdownCell).filter(Boolean).slice(0, 3);
      const disease = clinicalClauseText(markdownCell(overview.tcmDiseaseName)) || "当前中医工作病名";
      const syndrome = clinicalClauseText(markdownCell(overview.primarySyndrome)) || "当前工作证候";
      const mechanism = clinicalClauseText(markdownCell(overview.overallPathogenesis));
      overview.tcmDiagnosticRationale = clinicalSentence([
        `结合${basis.length > 0 ? joinClinicalClauses(basis, "、") : "当前已记录的阳性表现"}，中医工作病名考虑${disease}，主证候倾向${syndrome}`,
        mechanism ? `现有事实支持的病机以${mechanism}为限` : "病机深度按现有事实保守表达",
      ], "；");
    }
    if (NON_TCM_EVIDENCE_GAP.test(markdownCell(overview.primarySyndromeResolutionReason))) {
      overview.primarySyndromeResolutionReason = "当前证候基于已记录的阳性表现形成有限判断，未取得的资料仅限制结论深度";
    }
    const location = recordValue(pathogenesis.locationDifferentiation);
    if (location && NON_TCM_EVIDENCE_GAP.test(markdownCell(location.resolutionReason))) {
      location.resolutionReason = "现有阳性事实不足以进一步定位病位，当前保持未决";
    }
    const nature = recordValue(pathogenesis.natureDifferentiation);
    if (nature && NON_TCM_EVIDENCE_GAP.test(markdownCell(nature.resolutionReason))) {
      nature.resolutionReason = "现有阳性事实不足以进一步归纳病性，当前保持未决";
    }
    return `${content.slice(0, start + START_MARKER.length)}\n${JSON.stringify(reasoning, null, 2)}\n${content.slice(end)}`;
  } catch {
    return content;
  }

  });
}

/**
 * Keep the duplicated pathogenesis summary as a deterministic projection of the authoritative
 * overall pathogenesis. This removes a second model-authored reasoning surface before contract
 * validation without adding or changing any clinical conclusion.
 */
export function normalizeM03PathogenesisSummaryProjection(content: string): string {
  return observeTextRewrite({ ...DELIVERY_REWRITE_RULES.surface, ruleId: "surface.normalizeM03PathogenesisSummaryProjection" }, content, () => {
  const start = content.indexOf(START_MARKER);
  const end = start >= 0 ? content.indexOf(END_MARKER, start + START_MARKER.length) : -1;
  if (start < 0 || end < 0) return content;
  try {
    const reasoning = JSON.parse(content.slice(start + START_MARKER.length, end).trim()) as Record<string, unknown>;
    if (reasoning.stage !== "diagnose") return content;
    const overview = recordValue(reasoning.overview);
    const pathogenesis = recordValue(reasoning.pathogenesis);
    const overallPathogenesis = overview ? markdownCell(overview.overallPathogenesis) : "";
    if (!pathogenesis || !overallPathogenesis) return content;
    // Prefer the already-grounded chain mechanisms. `overallPathogenesis` is still a model-owned
    // conclusion and can be broader than the individual reviewed nodes; copying it verbatim into
    // summary can duplicate that overreach and trap a repair loop on the redundant field. A joined
    // chain projection removes that second surface while retaining every established node.
    const chainProjection = joinClinicalClauses([...new Set(recordList(pathogenesis.chain)
      .map((node) => markdownCell(node.pathogenesis))
      .filter((value) => value && !isUnstableM03CoreText(value)))], "；");
    const projection = chainProjection || overallPathogenesis;
    if (markdownCell(pathogenesis.summary) === projection) return content;
    pathogenesis.summary = projection;
    return `${content.slice(0, start + START_MARKER.length)}\n${JSON.stringify(reasoning, null, 2)}\n${content.slice(end)}`;
  } catch {
    return content;
  }

  });
}

/**
 * Apply only reviewer-requested projection declassification that cannot add a clinical decision.
 * Summary drift is reduced to the already-reviewed overall pathogenesis; unsupported optional
 * location/nature classifications are cleared to unresolved. Any other review issue must stay on
 * the normal model-repair/fail-closed path.
 */
export function applyM03ProjectionOnlyReviewRepair(content: string, issueCodes: readonly string[]): string {
  const allowed = new Set(["pathogenesis_summary_drift", "location_unsupported", "nature_unsupported"]);
  const codes = [...new Set(issueCodes.filter(Boolean))];
  if (codes.length === 0 || codes.some((code) => !allowed.has(code))) return content;
  const start = content.indexOf(START_MARKER);
  const end = start >= 0 ? content.indexOf(END_MARKER, start + START_MARKER.length) : -1;
  if (start < 0 || end < 0) return content;
  try {
    const reasoning = JSON.parse(content.slice(start + START_MARKER.length, end).trim()) as Record<string, unknown>;
    if (reasoning.stage !== "diagnose") return content;
    const overview = recordValue(reasoning.overview);
    const pathogenesis = recordValue(reasoning.pathogenesis);
    if (!overview || !pathogenesis) return content;
    if (codes.includes("pathogenesis_summary_drift")) {
      const projected = normalizeM03PathogenesisSummaryProjection(content);
      if (projected !== content) {
        const projectedStart = projected.indexOf(START_MARKER);
        const projectedEnd = projectedStart >= 0 ? projected.indexOf(END_MARKER, projectedStart + START_MARKER.length) : -1;
        if (projectedStart < 0 || projectedEnd < 0) return content;
        const projectedReasoning = JSON.parse(projected.slice(projectedStart + START_MARKER.length, projectedEnd).trim()) as Record<string, unknown>;
        const projectedPathogenesis = recordValue(projectedReasoning.pathogenesis);
        if (!projectedPathogenesis) return content;
        pathogenesis.summary = projectedPathogenesis.summary;
      }
    }
    if (codes.includes("location_unsupported")) {
      const location = recordValue(pathogenesis.locationDifferentiation) || {};
      pathogenesis.locationDifferentiation = {
        ...location,
        items: [],
        details: [],
        resolution: "unresolved",
        resolutionReason: "独立临床复核判定原病位依据不足，已撤回病位分类",
        ...(recordValue(location.evidence)
          ? { evidence: { ...recordValue(location.evidence), confidence: "低" } }
          : {}),
      };
    }
    if (codes.includes("nature_unsupported")) {
      const nature = recordValue(pathogenesis.natureDifferentiation) || {};
      pathogenesis.natureDifferentiation = {
        ...nature,
        items: [],
        rootDeficiency: [],
        branchExcess: [],
        basis: "",
        resolution: "unresolved",
        resolutionReason: "独立临床复核判定原病性依据不足，已撤回病性分类",
        ...(recordValue(nature.evidence)
          ? { evidence: { ...recordValue(nature.evidence), confidence: "低" } }
          : {}),
      };
    }
    return `${content.slice(0, start + START_MARKER.length)}\n${JSON.stringify(reasoning, null, 2)}\n${content.slice(end)}`;
  } catch {
    return content;
  }
}

/**
 * 煎服方式按方剂性质分档（2026-08-05）。
 *
 * 判据只读**已签名 M03 治法**与候选自身的 therapyMatch，两者都在签名信封内；不读 caseState，
 * 不调模型，不新增任何知识。治法→煎法的对应是中药学教材层面的确定性关系：
 *   · 解表/透疹/宣肺类：药性轻扬走表，久煎则气散失效。《温病条辨》银翘散原方即注
 *     「香气大出，即取服，勿过煮」。故短浸短煎、武火、温服取汗、得汗即止。
 *   · 补益/滋填类：药多厚味质重，需文火久煎方能出味。故长浸久煎、饭前空腹温服。
 *   · 攻下类：中病即止，不宜多服久服。
 *   · 其余：常规煎法（即原有默认），行为与改动前一致。
 * 判不出方剂性质时一律落到常规档——不猜，不外推。
 */
function decoctionProfileFromSignedTherapy(
  reasoning: Record<string, unknown>,
  candidate: Record<string, unknown>,
): { id: string; soakMinutes: number; firstMinutes: number; secondMinutes: number; heat: string; administration: string } {
  const therapy = recordValue(reasoning.therapy);
  const signed = [
    typeof therapy?.overallMethod === "string" ? therapy.overallMethod : "",
    typeof therapy?.overallPrinciple === "string" ? therapy.overallPrinciple : "",
    typeof candidate.therapyMatch === "string" ? candidate.therapyMatch : "",
  ].join("；");
  // 分档只看**主治法**（2026-09-29，甲方 9.24/9.27 测评 2.7）：清胃散治法是「清胃泻火，兼以生津通腑」，
  // 「通腑」只是兼治，此前它抢走整档，清热方被写成「空腹温服、得利即停」；银翘散、麻黄汤一律「啜热粥、覆被」也是同一处
  // 关键词分档的产物——那是桂枝汤将息法。主治法 = 分治方向里 priority 为「主要」的那条；没有分治方向时取总治法里
  // 「兼以/佐以」之前的部分；都没有才退回全文。
  const subTherapies = Array.isArray(therapy?.subTherapies) ? therapy.subTherapies.map(recordValue).filter((item) => item !== null) : [];
  const mainSubTherapies = subTherapies.filter((item) => item && item.priority === "主要");
  const primaryFromSub = (mainSubTherapies.length > 0 ? mainSubTherapies : subTherapies.slice(0, 1))
    .map((item) => (typeof item?.therapy === "string" ? item.therapy : "")).filter(Boolean).join("；");
  const overallMethod = typeof therapy?.overallMethod === "string" ? therapy.overallMethod : "";
  const primary = (primaryFromSub || overallMethod.split(/(?:兼以|佐以|并以|兼顾|兼)/)[0] || "").trim() || signed;
  const REGULAR = {
    id: "regular",
    soakMinutes: 30,
    firstMinutes: 30,
    secondMinutes: 20,
    heat: "武火煮沸后转文火",
    administration: "饭后温服；服药与进餐间隔按患者胃肠耐受及院内规范执行",
  };
  if (!signed.trim()) return REGULAR;
  // 命名方有教材原文用法时以教材为准（formula-decoction-profile.ts）：银翘散「勿过煮」、麻黄汤「不须啜粥」。
  const formulaNames = Array.isArray(candidate.formulaNames) ? candidate.formulaNames : [];
  const named = namedFormulaDecoctionProfile(candidate.name) || (candidate.constructionType === "self_devised" ? undefined
    : namedFormulaDecoctionProfile(formulaNames.length === 1 ? formulaNames[0] : undefined));
  const exteriorBase = { soakMinutes: 20, firstMinutes: 15, secondMinutes: 10 };
  const sweatingAdministration = (kind: string): string => kind === "porridge_and_cover"
    ? "温服，服后可少进热粥、加衣覆被以助微汗；以遍身微汗为度，得汗即停后服，不必尽剂"
    : kind === "cover_light_sweat_no_porridge"
      ? "温服，服后覆被取微汗，不须啜热粥；以遍身微汗为度，得汗即停后服，不必尽剂"
      // 辛凉、疏风止痒类不取汗：原写「微汗出、热退即停后服」，默认了发热，给了无发热的鼻鼽、皮疹患者（第八十一轮止血，
      // 2026-12-12 正式机 4 份）。只删这半句；《温病条辨》银翘散原文即「病不解者，作再服」。
      : "温服；不须啜热粥、覆被，病不解者再服";
  if (named && named.sweating !== "none") {
    return {
      id: `exterior_${named.sweating}`,
      ...exteriorBase,
      heat: named.notes.some((note) => note.includes("勿过煮")) ? "武火急煎，香气大出即取服，勿过煮" : "武火急煎，沸后即计时，不宜久煎",
      administration: sweatingAdministration(named.sweating),
    };
  }
  const isExterior = /(?:解表|发汗|疏风|透疹|辛凉|辛温|疏散外邪|疏散风热|解肌)/.test(primary);
  if (isExterior && !named) {
    // 解表按主治法再分三型：桂枝汤类（解肌、调和营卫）才啜粥；辛温发汗（麻黄汤类）温覆不啜粥；辛凉/疏风止痒不取汗。
    const kind = /(?:解肌|调和营卫)/.test(primary)
      ? "porridge_and_cover"
      : /(?:辛凉|疏散风热|疏风清热|透疹|止痒)/.test(primary)
        ? "no_sweat_induction"
        : /(?:辛温|发汗|散寒)/.test(primary)
          ? "cover_light_sweat_no_porridge"
          : "no_sweat_induction";
    return {
      id: `exterior_${kind}`,
      ...exteriorBase,
      heat: "武火急煎，沸后即计时，不宜久煎",
      administration: sweatingAdministration(kind),
    };
  }
  if (/(?:攻下|泻下|通腑|荡涤|峻下)/.test(primary)) {
    return {
      id: "purgative",
      soakMinutes: 30,
      firstMinutes: 20,
      secondMinutes: 15,
      heat: "武火煮沸后转文火",
      administration: "空腹温服；以大便通畅为度，得利即停后服，不可连服久服",
    };
  }
  if (/(?:补益|补气|补血|补虚|滋阴|滋补|温阳|益气|养血|填精|健脾益气|培元|扶正)/.test(primary)) {
    return {
      id: "tonifying",
      soakMinutes: 60,
      firstMinutes: 45,
      secondMinutes: 30,
      heat: "武火煮沸后转文火慢煎",
      administration: "饭前空腹温服，以利吸收；虚不受补或胃脘不适者改为饭后服",
    };
  }
  if (/(?:清热|泻火|清胃|解毒|凉血|清泄|清利)/.test(primary)) {
    return {
      id: "heat_clearing",
      soakMinutes: 30,
      firstMinutes: 20,
      secondMinutes: 15,
      heat: "武火煮沸后转文火",
      // 不写「以减少苦寒药对胃肠的刺激」：按首个子治法选到这一档的方子未必有苦寒药（2026-10-19 Claude 评审 M 集 0306、0280：
      // 温补方的煎服行也这样写，验收主集 41 份处方带这句）。
      administration: "饭后温服；中病即止，不宜久服",
    };
  }
  return REGULAR;
}

/**
 * 治则确定性补齐（2026-08-05）。
 *
 * 甲方实测：辨证已经明确，「治则」栏却写着「暂不锁定剂量级治法」——这是一句**工程占位串**
 * （DEFAULT_THERAPY 的兜底值），本意用于安全降级路径，却在模型未填 overallPrinciple 时
 * 直落到医生眼前。20 例线上语料 19 例命中，等于这一栏几乎从未给出过真正的治则。
 *
 * 治则与治法是两层：治法是具体的（健脾益气、渗湿止泻），治则是战略层的（扶正、祛邪、
 * 标本兼治）。治则可由**已签名病性辨证**确定性推出，不需要模型再判一次：
 *   · 标本俱见（rootDeficiency 与 branchExcess 皆非空）⇒ 标本兼治，扶正祛邪
 *   · 纯虚 ⇒ 扶正补虚    · 纯实 ⇒ 祛邪治标
 * 病性未定（resolution=unresolved 或两侧皆空）时不编造治则，改写成临床可读的等待语，
 * 而不是工程占位串——医生看到的每一句都应该是临床语言。
 */
/**
 * 总体病机不得是病历事实的复述（2026-08-05，甲方 3.2）。
 *
 * 甲方截图里的「总体病机」写着：**「病历已记录腹泻，排解不畅。」**——这是一条病历事实
 * 加一句服务端极性模板，不是病机。病机要回答「为什么会这样」（脾失健运、湿浊内生、
 * 清浊不分），而不是把主诉换个说法再说一遍。
 *
 * 判据是确定性的、只看形态不猜语义：
 *  · 以服务端事实模板开头（病历已记录/病历尚未确认/患者诉/病历记载…）⇒ 不是病机；
 *  · 通篇不含任何受控病性或病机动词（虚/实/寒/热/湿/瘀/滞/郁/亏/失健/上逆/不固…）
 *    ⇒ 只是症状复述，不是病机。
 * 命中时不编造病机，改写成明确的待补充说明——让医生知道这一栏没有结论，
 * 而不是把一句病历原文当成病机读下去。
 */
/**
 * 总体病机这一栏该怎么处置：替换 / 加批注 / 原样。
 *
 * 【为什么分三档】原实现只有「替换」一档，判据是一张 38 字病机动词表，不含表内字就整段
 * 换成「现有四诊与病史尚不足以形成可采纳的总体病机」。实测被换掉的全是规范病机表述——
 * 营卫不和（表里是「失和」不是「不和」）、肝气犯胃、心神不宁、胃气不降、冲任失调、
 * 肝阳化风、气机升降失常。模型写了教科书级病机，医生读到的是「资料不足」。
 *
 * 【三档的依据各不相同】
 *  · replace —— 只针对**服务端自己生成**的形态：事实模板原样回抛，或逐字复述病历
 *    （narrativeMostlyCopies，与合同侧 overall_pathogenesis_restates_facts 同一条判据）。
 *    这两种都能机检，替换是安全的。
 *  · annotate —— 「这段有没有病机要素」是语义判断，规则做不好。既不装作它合格，
 *    也不把模型写的东西销毁：原文保留 + 一句明说的服务端提示，最终由医生判断。
 *  · keep —— 命中受治理病机谓词（NATURE_MECHANISM_PHRASE，与合同侧共用同一导出）。
 */
function overallPathogenesisDisposition(
  value: unknown, facts: readonly string[],
): "replace" | "annotate" | "keep" {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return "keep";
  // 服务端自己写的「尚不足以形成」回落句（第二遍时句末「。」已被事实尾巴剥离步骤去掉）不是模型输出，
  // 不再判「未见病机要素」追加提示——否则 prepare 不幂等，第二遍会给自己的句子再加一段提示。
  if (text.replace(/[。.]+$/, "") === PATHOGENESIS_NOT_ESTABLISHED.replace(/[。.]+$/, "")) return "keep";
  if (/^(?:病历已记录|病历尚未确认|病历记载|患者诉|患者自述|现病史记录|本例记录)/.test(text)) return "replace";
  if (narrativeMostlyCopies(text, facts)) return "replace";
  return MECHANISM_PREDICATE.test(text) || OVERALL_PATHOGENESIS_MECHANISM_FORM.test(text) ? "keep" : "annotate";
}

/**
 * 总体病机里另两种教科书写法，只用于「要不要追加提示」这一处：「肌肤失于濡养」「肺失于宣降」
 * （原谓词只收「失养」「失宣」，中间隔一个「于」就认不出），以及「气血不足」「肾精亏虚」这类
 * 物质亏虚。不并入 NATURE_MECHANISM_PHRASE——那条还用来剔除病性条目，「气血亏虚」写进病性
 * 是合法的，并进去会被当成病机误删。
 */
const OVERALL_PATHOGENESIS_MECHANISM_FORM =
  /失于(?:濡养|荣养|滋养|温煦|温养|固摄|宣降|宣发|肃降|和降|运化|疏泄|濡润|收摄)|(?:气|血|阴|阳|精|津)[血液气精]?(?:不足|亏虚|亏损|虚衰|两虚|两亏|不继)/;

const PATHOGENESIS_NOT_ESTABLISHED =
  "现有四诊与病史尚不足以形成可采纳的总体病机，请补充关键问诊后复核（本栏不采用主诉复述代替病机）。";
const PATHOGENESIS_NO_MECHANISM_NOTE = SERVER_PATHOGENESIS_NO_MECHANISM_NOTE;

/**
 * 临床事实状态模板只能用于事实展示，不能混入病机结论。
 * 保留同句中已经成立的病机，只切掉「病历已记录…阳性/阴性」这一事实尾巴。
 */
function stripEmbeddedClinicalFactStatus(value: unknown): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/(?:[，,；;]\s*)?病历已记录[^。；;\n]{1,160}(?=[。；;\n]|$)[。；;]?/g, "")
    .replace(/[，,；;。]+\s*$/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/**
 * 中医病名必须是**单一病名**，辨病推理不得是循环套话（2026-08-05，甲方 2.1）。
 *
 * 甲方实测输出：病名写成「头痛/头风病」，推理写成
 *   「患者以头痛为主要症状，符合中医头痛/头风病诊断标准，故诊断头痛/头风病」
 * 两处都是形式问题，不涉及临床判断：
 *  · 斜杠并列两个病名 = 辨病没有落定。中医书写惯例主病名在前，取首个受治理病名即可；
 *    被去掉的那个不是丢失——它本就该出现在辨病鉴别里，而不是塞进病名字段。
 *  · 「符合 X 诊断标准，故诊断 X」是同义反复，读完仍不知道凭什么判这个病。
 *    服务端不替模型编造依据（那会造出病历里没有的事实），但必须把这句话标成
 *    「未给出实质辨病依据」，让医生知道这一栏没有结论可采信。
 */
const diseaseIsCircularGuardEnabled = true;

function singleGovernedDiseaseName(value: unknown): { name: string; dropped: string[] } | undefined {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text || !/[/／、|]/.test(text)) return undefined;
  const segments = text.split(/[/／、|]/).map((item) => item.trim()).filter(Boolean);
  if (segments.length < 2) return undefined;
  const governed = segments.filter((item) => isGovernedTcmDiseaseName(item));
  if (governed.length === 0) return undefined;
  return { name: governed[0], dropped: segments.filter((item) => item !== governed[0]) };
}

function diseaseRationaleIsCircular(value: unknown, diseaseName: string, groundedQuotes: readonly string[] = []): boolean {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text || !diseaseName) return false;
  // 去掉「以X为主要症状」「符合…诊断标准」「故诊断X」这三段模板后还剩多少实质内容。
  const stripped = text
    // 「以X为主要症状」里的 X 是**辨病依据本身**，只能剥框架、不能连 X 一起剥。
    // 原实现整段删除，于是「患者以多饮多尿为主要症状，伴形体消瘦，故诊断为消渴」
    // 剩下「伴形体消瘦」5 字 < 8，被判成同义反复，医生看到的是
    // 「本次输出未给出「消渴」的实质辨病依据」——而多饮多尿正是消渴的诊断依据。
    .replace(/患者?以([^，,。；;]{1,24})为(?:主要)?症状/g, "$1")
    .replace(/符合(?:中医)?[^，,。；;]{0,24}诊断标准[，,。；;]?/g, "")
    .replace(/故(?:可)?诊断(?:为)?[^，,。；;]{0,24}[，,。；;]?/g, "")
    .replace(new RegExp(diseaseName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g"), "")
    .replace(/[，,。；;、\s]/g, "");
  if (stripped.length >= 8) return false;
  // 剩下的是本例自己的病历原文（「经期小腹冷痛」，与辨证依据、病机链里的逐字引文有连续四个字相同）：说的是主症，不是同义反复
  //（第六十五轮百例 d055 痛经：主症 6 个字被判成同义反复，换上了「本次输出未给出…实质辨病依据」）。
  const quotes = groundedQuotes.map((quote) => String(quote || "").replace(/[，,。；;、\s]/g, "")).filter((quote) => quote.length >= 4);
  const citesRecord = Array.from({ length: Math.max(0, stripped.length - 3) }, (_, index) => stripped.slice(index, index + 4))
    .some((window) => quotes.some((quote) => quote.includes(window)));
  return !citesRecord;
}

/** 国家标准治则类术语（GB/T 16751.3 第 3 章，33 条）。类目名「正治法」「反治法」不是可以单独下的治则。 */
export const NATIONAL_TREATMENT_PRINCIPLES = [
  "治未病", "瘥后防复", "未病先防", "已病防变",
  "急则治标", "缓则治本", "标本兼治",
  "因时制宜", "因地制宜", "因人制宜",
  "扶正祛邪", "扶正固本", "祛邪扶正", "攻补兼施", "先攻后补", "先补后攻", "寓攻于补", "寓补于攻",
  "正治法", "寒者热之", "热者寒之", "虚则补之", "实则泻之",
  "反治法", "寒因寒用", "热因热用", "塞因塞用", "通因通用",
  "调理阴阳", "从阴引阳", "从阳引阴", "虚者补其母", "实者泻其子",
] as const;
/** 太泛、不能独立说明本例怎么治的条目：只在推不出具体治则时兜底。 */
export const UMBRELLA_TREATMENT_PRINCIPLES: ReadonlySet<string> = new Set<string>([
  "治未病", "瘥后防复", "未病先防", "已病防变", "因时制宜", "因地制宜", "因人制宜", "正治法", "反治法", "调理阴阳",
]);

interface SignedNatureProfile { deficient: boolean; excess: boolean; heat: boolean; cold: boolean; mixedColdHeat: boolean; rootTonifying: boolean; branchLead?: boolean; rootAndBranchColumns?: boolean }

/** 辨证依据自己写着虚实还没定（「寒热虚实尚不能分」「虚实待核实」）：治则不替它定。 */
const VACUITY_REPLETION_UNDECIDED = /虚实[^，,。；;]{0,14}(?:未定|未明|不明|不能分|难分|难定|待核实|待定|无从|尚不|不能定|难以|未能|未判|暂不)|(?:难以|难|不能|未能|无法|无从|尚未|尚不能|暂不)(?:区分|分辨|分清|判断|判定|确定|辨别|辨明|明确|定|分)[^，,。；;]{0,6}虚实/u;

/**
 * 治则的虚实寒热按已定的证型要素（主证与兼证）判：证名里有虚就是虚，有邪（热火寒湿痰瘀滞郁…、外感）就是实，两样都有是虚实夹杂。
 * 治法只在某个证名本身看不出虚实时才参与（痛痹、胸痹、头痛这类病名式证名：治法写的是祛邪就算实）。
 *
 * 2026-10-20 第十轮按甲方口径「治则与治法是否与主证候匹配」与竞品 ABC（证型列要素、治法逐要素对应、不另推）重写：此前虚实主要读治法用词，
 * 治法里多写一句益气养阴（气滞心胸证兼肝火上炎证）就推成「扶正祛邪」，而证型里没有任何虚；痛痹兼肾阳虚证又因「痛痹」两字看不出实而推成
 * 「虚则补之」；为了压住这类误推，又给健脾、健胃、生津、固冲、敛汗各加了「证名有虚才算补」的例外。现在以证型为准，这些例外不再需要。
 */
function signedNatureProfile(reasoning: Record<string, unknown>): SignedNatureProfile {
  const overview = recordValue(reasoning.overview);
  const therapy = recordValue(reasoning.therapy);
  const elements = [
    markdownCell(overview?.primarySyndrome),
    ...(Array.isArray(overview?.secondarySyndromes)
      ? overview!.secondarySyndromes.filter((item): item is string => typeof item === "string").map((item) => markdownCell(item))
      : []),
  ].filter(Boolean);
  const method = markdownCell(therapy?.overallMethod) || markdownCell(overview?.overallTherapy);
  // 「乘」是木旺乘土、土本已虚（肝气乘脾 = 肝旺脾虚）；「伤气、伤阴、耗气」说的是正气已伤（劳倦伤气、热毒伤阴）。
  // 「脾气不升」「中气下陷」「气陷」也是虚（2026-10-24 第十八轮基层病例 B069：脾气不升证配「升清降浊，化气行水」被推成「实则泻之」）。
  const DEFICIENT = /(?:虚|亏|不足|失养|不固|不摄|怯|衰|脱|不振|乘|伤[阴津气阳精]|耗[气阴血津]|两伤|耗伤|亏耗|气不升|清阳不升|下陷|气陷)/;
  // 虚热、虚火、虚寒说的是虚证的寒热表现，不是实邪。
  const withoutDeficiencyHeat = (name: string) => name.replace(/[阴血气阳精津]?虚发?[热火寒]旺?/g, "");
  const EXCESS = /(?:实|热|火|寒|湿|痰|饮|瘀|滞|郁|积|毒|风|燥|邪(?!去|退|已|尽)|水停|犯|乘|旺|束|蕴|阻|结|闭|亢|扰|袭|感冒|外感|肝阳(?!虚|不足|衰))/;
  const dispelling = /(?:清|泻|泄|疏|散|抑肝|抑木|化痰|化湿|化瘀|化饮|化浊|化积|祛|逐|活血|行气|理气|利水|利湿|利尿|通络|通腑|通便|通淋|通窍|消食|消积|消肿|攻|解表|解毒|解郁|平肝|潜阳|息风|熄风|降逆|降气|涤痰|破|软坚|燥湿|渗湿|宣肺|透疹|发汗|导滞|开窍|豁痰|镇惊)/.test(method);
  const tonifying = /(?:补|益气|益肾|益精|益胃|益阴|益脾|益肺|益心|扶脾|扶土|温肾|温补|暖宫|暖肝|壮阳|培元|培土|养|滋|温阳|助阳|回阳|扶阳|固表|固脱|固精|填精|育阴|扶正|升阳举陷|升提|敛阴|健脾|振奋)/.test(method);
  const deficientElement = elements.some((name) => DEFICIENT.test(name));
  const excessElement = elements.some((name) => EXCESS.test(withoutDeficiencyHeat(name)));
  // 证名看不出虚实的要素（痛痹、胸痹、头痛…）：按治法判。
  const neutralElement = elements.some((name) => !DEFICIENT.test(name) && !EXCESS.test(withoutDeficiencyHeat(name)));
  // 只表达病位与气机失常的中性证名（「胃气不和证」「肺气失宣证」「心神不宁证」，稀疏病历按提示词规则写的）：寒热虚实本来就没判，
  // 不再按治法用词推虚实（2026-10-24 C091「胃部不舒服2天」：辨证依据写「寒热虚实无从判定」，治法「理气和胃」被推成「实则泻之」）。
  // 第一〇五轮：受治理的类目中性证名（气机失调证、气逆证，见 tcm-syndrome-name-policy 的 categoryNames）同此处理；
  // 名里已带邪的类目名（气滞证、气机阻滞证）仍按实证。真实流量配对里「气机失调证」配「调理气机」被推成「实则泻之」，评审两例判错。
  // 同一种名字换个写法也算（经络气机失调证、经脉不和证、络脉不和证、脾胃不和证、清窍不利证）：此前只认其中几种，
  // 7,186 份产出里「经脉不和证」112 份有 96 份写成「实则泻之」，而同在中性名单里的「气机失调证」写「调理阴阳」。
  // 「胃气上逆证」「肺气上逆证」只说气机失常：治法也只是和胃降逆、宣肺降气时同样不写「实则泻之」（第一一四轮盲评 C063、C091，舌脉平和、无邪可泻）；
  // 治法里另有祛邪（疏风解表、清热、化痰、消食…）的照旧按治法判实（第一〇五轮 6.2）。
  const dispelsPathogen = /(?:风|表|寒|热|火|痰|湿|饮|瘀|血|毒|食|积|滞|腑|燥|暑|清|泻|祛)/.test(method);
  const functionalOnly = elements.length > 0 && elements.every((name) =>
    !DEFICIENT.test(name) && !EXCESS.test(withoutDeficiencyHeat(name)) &&
    (/(?:[气经络脉]不和|脾胃不和|失和|失宣[降肃]?|失降|宣[降肃]失[常司]|不宁|气机(?:不畅|不利|失调)|窍不利)证?$/.test(name) || neutralCategorySyndromeName(name) || (/[胃肺]气上逆证?$/.test(name) && !dispelsPathogen)));
  if (functionalOnly) {
    // 证名没说虚实，而已定的病性栏本虚、标实都有（胃气不和证：本虚津亏、标实气滞，治法「理气消痞，养阴润燥」）：写「标本兼治」，不落到
    // 「调理阴阳」（第一一四轮盲评判硬伤「本虚标实却写治则调理阴阳」）。只有一栏有的不据此定：气机失调证配「气滞」写「实则泻之」第一〇五轮判错两例。
    const axis = recordValue(recordValue(reasoning.pathogenesis)?.natureDifferentiation);
    const filled = (value: unknown) => Array.isArray(value) && value.some((item) => typeof item === "string" && Boolean(item.trim()));
    const rootAndBranchColumns = axis?.resolution === "resolved" && filled(axis.rootDeficiency) && filled(axis.branchExcess) &&
      !VACUITY_REPLETION_UNDECIDED.test(markdownCell(overview?.tcmDiagnosticRationale));
    return { deficient: rootAndBranchColumns, excess: rootAndBranchColumns, heat: false, cold: false, mixedColdHeat: false, rootTonifying: false, rootAndBranchColumns };
  }
  // 虚证而治法第一项是治标的重镇、止血、止痛一类（心虚胆怯证「镇惊定志，养心安神」）：先治其标、兼补其本，写「标本兼治」
  //（2026-10-26 甲方测评病历 2：「治则有更好的说法（标本兼顾），治法镇惊定志、养心安神与单独的虚则补之不能完全对应」）。
  // 只看第一项：「滋阴养血，和络止痛」（血虚头痛）首项是补，仍是虚则补之（甲方同批判对）。
  const leadMethod = method.split(/[，,、；;]/)[0] || "";
  const branchLead = /(?:镇惊|重镇|镇心|潜阳|息风|熄风|止血|止痛|止咳|平喘)/.test(leadMethod) &&
    !/(?:补|益|养|滋|健脾|温阳|温肾|固|填精|育阴|扶)/.test(leadMethod);
  const deficient = deficientElement || (neutralElement && tonifying) || (elements.length === 0 && tonifying);
  const excess = excessElement || (neutralElement && dispelling) || (elements.length === 0 && dispelling);
  const excessText = elements.map(withoutDeficiencyHeat).join("，");
  const heat = (/(?:热|火|暑)/.test(excessText) && (!method || /(?:清|泻火|凉血|泄热|解毒|辛凉)/.test(method))) ||
    (/毒/.test(excessText) && (!method || /(?:清|泻火|凉血|泄热|辛凉)/.test(method))) ||
    (neutralElement && !excessElement && /(?:清热|泻火|凉血|泄热|辛凉)/.test(method));
  const cold = (/寒/.test(excessText) && (!method || /(?:温|散寒|辛温|回阳)/.test(method))) ||
    (neutralElement && !excessElement && /(?:散寒|辛温|温经)/.test(method));
  // 寒热错杂、上热下寒这类标准证名本身就是寒热并见（半夏泻心汤证的治法「辛开苦降」里没有清、温字样）。
  const mixedColdHeat = /(?:寒热错杂|寒热夹杂|寒热互结|上热下寒|上寒下热)/.test(excessText);
  // 实证而治法里有治本的补益（化痰降气、健脾益气；益气养营、活血行瘀——教材本证治法自带的）：写「标本兼治」，
  // 既不说成纯泻（与治法里的补相抵），也不说成扶正祛邪（证型里没有虚）。温阳、温经在寒证里是「寒者热之」的温法，不算。
  const rootTonifying = /(?:补|益气|养血|养阴|养营|滋|健脾|填精|固表|固摄|固涩|振奋|扶正)/.test(method);
  return { deficient, excess, heat: heat || mixedColdHeat, cold: cold || mixedColdHeat, mixedColdHeat, rootTonifying, branchLead };
}

function treatmentPrincipleFitsNature(term: string, nature: SignedNatureProfile): boolean {
  switch (term) {
    case "虚则补之": case "扶正固本": case "虚者补其母":
      return nature.deficient && !nature.excess;
    case "实则泻之": case "实者泻其子":
      return nature.excess && !nature.deficient;
    case "标本兼治":
      return nature.deficient && (nature.excess || Boolean(nature.branchLead));
    case "扶正祛邪": case "祛邪扶正": case "攻补兼施": case "先攻后补": case "先补后攻": case "寓攻于补": case "寓补于攻":
      return nature.deficient && nature.excess;
    case "寒者热之":
      return nature.cold && !nature.heat;
    case "热者寒之":
      return nature.heat && !nature.cold;
    default:
      return true;
  }
}

function derivedTreatmentPrinciple(nature: SignedNatureProfile): string {
  if (nature.rootAndBranchColumns) return "标本兼治";
  if (nature.deficient && nature.excess) return "扶正祛邪";
  if (nature.deficient && nature.branchLead) return "标本兼治";
  if (nature.deficient) return "虚则补之";
  // 寒热错杂（半夏泻心汤证这类）：单写寒者热之或热者寒之都只说了一半。表寒里热这类寒热分属表里的仍按实证。
  if (nature.mixedColdHeat) return "调理阴阳";
  if (nature.heat && !nature.cold) return "热者寒之";
  if (nature.cold && !nature.heat) return "寒者热之";
  if (nature.excess && nature.rootTonifying) return "标本兼治";
  if (nature.excess) return "实则泻之";
  return "";
}

/**
 * 交付的治则：由已定证名与治法推出的那一条为主；模型另写的「急则治标/缓则治本/反治」等与虚实寒热无关的
 * 国标治则可作第二条。推不出具体治则时取模型写的首个国标术语，再不行写「调理阴阳」。
 */
export function nationalTreatmentPrinciple(current: string, reasoning: Record<string, unknown>, context?: Parameters<typeof redFlagActiveFor>[0]): string {
  const nature = signedNatureProfile(reasoning);
  // 治则只按交付的证名（及其治法）推导，不读病性栏的本虚/标实分栏（第六十二轮试过按分栏推导又撤回：实链回放 90 份里
  // 肝气犯胃证、寒凝血瘀证、风热外袭证、脾胃虚寒证都被写成「扶正祛邪」——分栏里的脾虚、津亏、内寒是兼带或继发，不是证名的虚实）。
  const normalized = current.normalize("NFKC");
  const written = NATIONAL_TREATMENT_PRINCIPLES
    .map((term) => ({ term, at: normalized.indexOf(term) }))
    .filter((item) => item.at >= 0 && (item.term !== "急则治标" || redFlagActiveFor(context)))
    .sort((left, right) => left.at - right.at)
    .map((item) => item.term as string);
  const derived = derivedTreatmentPrinciple(nature);
  const NATURE_BOUND = new Set(["虚则补之", "扶正固本", "虚者补其母", "实则泻之", "实者泻其子", "扶正祛邪", "祛邪扶正", "攻补兼施", "先攻后补", "先补后攻", "寓攻于补", "寓补于攻", "标本兼治", "寒者热之", "热者寒之"]);
  const supplementary = written.filter((term) => !NATURE_BOUND.has(term) && !UMBRELLA_TREATMENT_PRINCIPLES.has(term));
  if (derived) return [derived, ...supplementary.filter((term) => term !== derived)].slice(0, 2).join("，");
  const fitting = written.filter((term) => treatmentPrincipleFitsNature(term, nature) && !UMBRELLA_TREATMENT_PRINCIPLES.has(term));
  if (fitting.length > 0) return fitting.slice(0, 2).join("，");
  // 兜底也不取与证型虚实寒热相反的条目（中性证名下模型写的「实则泻之」）。
  return written.find((term) => term !== "正治法" && term !== "反治法" && (!NATURE_BOUND.has(term) || treatmentPrincipleFitsNature(term, nature))) || "调理阴阳";
}

/** Two-pass axes already passed strict criteria; methods must never create new factors here. */
export function treatmentPrincipleForCheckedTcmAxes(root: readonly string[], branch: readonly string[], method: string, redFlag: boolean): string {
  if (redFlag) return "急则治标";
  const profile = signedNatureProfile({ overview: { primarySyndrome: [...root, ...branch].join("，") }, therapy: { overallMethod: method } });
  return derivedTreatmentPrinciple({ ...profile, deficient: root.length > 0, excess: branch.length > 0,
    rootTonifying: root.length > 0 }) || "调理阴阳";
}

const SYNDROME_HEDGE_SUFFIX = /^(.+?证)\s*(?:[（(]\s*(?:倾向|可能|待排除?|待定|待查)\s*[）)]|之?(?:倾向|可能|待排除?|待定|待查)|(?:症状)?[层级]?工作判断)$/;

/** 「X证倾向」「X证（可能）」「X证症状层工作判断」→「X证」；其余原样返回。 */
export function withoutSyndromeHedgeSuffix(name: string): string {
  const trimmed = name.trim();
  return trimmed.match(SYNDROME_HEDGE_SUFFIX)?.[1] ?? name;
}

export function applyDeterministicTreatmentPrinciple(content: string): string {
  if (!rewriteAllowed("vs.methodRecompute")) return content;
  const start = content.indexOf(START_MARKER);
  const end = start >= 0 ? content.indexOf(END_MARKER, start + START_MARKER.length) : -1;
  if (start < 0 || end < 0) return content;
  try {
    const reasoning = JSON.parse(content.slice(start + START_MARKER.length, end).trim()) as Record<string, unknown>;
    if (reasoning.stage !== "diagnose") return content;
    // therapy 缺失时也要能改写病机,故不再早退;新建的 therapy 必须挂回 reasoning,
    // 否则后面的赋值写在游离对象上、输出里看不到。
    const therapy = recordValue(reasoning.therapy) || (reasoning.therapy = {} as Record<string, unknown>, recordValue(reasoning.therapy)!);
    // 总体病机被写成病历事实复述时改写成待补充说明（甲方 3.2）。与治则补齐同一道归一，
    // 两者都是「医生看到的每一句都应该是临床语言」的同一件事。
    const overview = recordValue(reasoning.overview);
    // 证候名只写规范名本身（2026-10-12 线上术语缓存实测：「风寒袭肺证症状层工作判断」「……证倾向」）。
    // 把握度另有其位（primarySyndromeResolution / ResolutionReason），挂在证候名后面会原样进病历与 HIS。
    // 有限闭集的构词式守卫：只剥「X证」之后的把握度后缀；服务端占位名「症状级工作判断」前面没有「证」，不受影响。
    if (rewriteAllowed("vs.factStatus") && overview) {
      if (typeof overview.primarySyndrome === "string") overview.primarySyndrome = withoutSyndromeHedgeSuffix(overview.primarySyndrome);
      if (Array.isArray(overview.secondarySyndromes)) {
        overview.secondarySyndromes = overview.secondarySyndromes.map((item) => typeof item === "string" ? withoutSyndromeHedgeSuffix(item) : item);
      }
    }
    // 甲方 2.1:病名并列与循环套话。两条都只改形式,不替模型编造辨病依据。
    if (overview) {
      const single = singleGovernedDiseaseName(overview.tcmDiseaseName);
      if (single) {
        const original = String(overview.tcmDiseaseName || "");
        overview.tcmDiseaseName = single.name;
        if (typeof overview.tcmDiseaseRationale === "string") {
          overview.tcmDiseaseRationale = overview.tcmDiseaseRationale.split(original).join(single.name);
        }
      }
      const diseaseName = typeof overview.tcmDiseaseName === "string" ? overview.tcmDiseaseName.trim() : "";
      const groundedQuotes = [
        ...(Array.isArray(overview.primarySyndromeBasis) ? overview.primarySyndromeBasis : []),
        ...(Array.isArray(recordValue(reasoning.pathogenesis)?.chain) ? (recordValue(reasoning.pathogenesis)!.chain as unknown[]).flatMap((node) => {
          const row = recordValue(node);
          return row ? [row.patientFact, row.syndromeEvidence] : [];
        }) : []),
      ].filter((item): item is string => typeof item === "string");
      if (diseaseIsCircularGuardEnabled && diseaseRationaleIsCircular(overview.tcmDiseaseRationale, diseaseName, groundedQuotes)) {
        overview.tcmDiseaseRationale =
          // 不写「本次输出」「原文为同义反复」这类系统用语（甲方：工程/系统用语一票记错）。
          `「${diseaseName}」的辨病依据未写明，请结合主症与病程核定病名。`;
      }
    }
    const pathogenesis = recordValue(reasoning.pathogenesis);
    if (rewriteAllowed("vs.factStatus") && overview && typeof overview.overallPathogenesis === "string") {
      overview.overallPathogenesis = stripEmbeddedClinicalFactStatus(overview.overallPathogenesis);
    }
    if (rewriteAllowed("vs.factStatus") && pathogenesis) {
      if (typeof pathogenesis.summary === "string") {
        pathogenesis.summary = stripEmbeddedClinicalFactStatus(pathogenesis.summary);
      }
      const relationship = recordValue(pathogenesis.caseRelationship);
      if (relationship && typeof relationship.relationship === "string") {
        relationship.relationship = stripEmbeddedClinicalFactStatus(relationship.relationship);
      }
      for (const node of recordList(pathogenesis.chain)) {
        if (typeof node.pathogenesis === "string") {
          node.pathogenesis = stripEmbeddedClinicalFactStatus(node.pathogenesis);
        }
      }
    }
    if (overview) {
      // 事实面与合同侧 m03SemanticIssue 取材一致，判据也一致。
      // recordList 只收**对象**数组（它对每一项跑 recordValue），字符串数组会被整个丢成 []。
      // 这里三个取材有两个是字符串数组，用错就等于事实面全空、判据被架空——
      // 那样「逐字复述病历」也会一路放行，比原来的字表还松。
      const stringList = (value: unknown): string[] => (Array.isArray(value)
        ? value.filter((item): item is string => typeof item === "string" && Boolean(item.trim()))
        : []);
      const pathogenesisFactSurface = [
        ...stringList(overview.primarySyndromeBasis),
        ...stringList(recordValue(recordValue(reasoning.westernDiagnosis)?.primary)?.supportingFacts),
        ...recordList(recordValue(reasoning.pathogenesis)?.chain)
          .map((item) => String(item.patientFact || "")),
      ].filter(Boolean);
      const disposition = overallPathogenesisDisposition(overview.overallPathogenesis, pathogenesisFactSurface);
      if (disposition === "replace") {
        // 病机链里模型已写出成立的节点病机时，总体病机由它们投影（只复用已存在的结构字段，不新增结论）。
        // 原先一律换成「尚不足以形成…」这句——它本身就命中 overall_pathogenesis_unstable（T1），
        // 于是整份 M03（证候、病机链、西医诊断）退回占位，只因总体病机一栏复述了病历。
        const chainMechanisms = [...new Set(recordList(recordValue(reasoning.pathogenesis)?.chain)
          .map((node) => markdownCell(node.pathogenesis))
          .filter((text) => Boolean(text) && !isUnstableM03CoreText(text) &&
            (MECHANISM_PREDICATE.test(text) || OVERALL_PATHOGENESIS_MECHANISM_FORM.test(text)) &&
            !narrativeMostlyCopies(text, pathogenesisFactSurface)))];
        overview.overallPathogenesis = chainMechanisms.length > 0
          ? chainMechanisms.join("；").slice(0, 600)
          : PATHOGENESIS_NOT_ESTABLISHED;
      } else if (disposition === "annotate") {
        // 幂等：批注只加一次。之前追加过、又被后续净化截掉后半截的提示先剥掉再统一追加——
        // 实测（2026-10-12 本机）出现过「…寐差（服务端提示：（服务端提示：本栏未见…）」。
        const text = String(overview.overallPathogenesis || "").trim()
          .replace(/（服务端提示：(?:本栏未见病机要素[^）]*)?$/u, "").trim();
        if (text && !text.includes(PATHOGENESIS_NO_MECHANISM_NOTE)) {
          overview.overallPathogenesis = `${text}${PATHOGENESIS_NO_MECHANISM_NOTE}`;
        }
      }
    }
    // 治则只写国家标准治则（GB/T 16751.3 治则类 33 条）里的术语，一条为主、至多两条，不带括号
    //（2026-10-13，甲方 10.12 测评 3.1）。9/29 那版强制写成「虚则补之（…），标本兼治」：括号里是治法内容，
    // 与治法栏打架；末尾总纲每例都一样；虚实取自 natureDifferentiation.items，模型在实证里顺手列一个
    // 「脾虚」就成了扶正祛邪（测评原话「病历中并无虚象」）。现在虚实寒热只看已定的证名与治法：
    // 治法里有补益类动词才算虚，有祛邪类动词才算实，于是治则与治法不会互相矛盾，同一证型每次相同。
    therapy.overallPrinciple = nationalTreatmentPrinciple(
      typeof therapy.overallPrinciple === "string" ? therapy.overallPrinciple.trim() : "",
      reasoning,
    );
    return `${content.slice(0, start + START_MARKER.length)}\n${JSON.stringify(reasoning, null, 2)}\n${content.slice(end)}`;
  } catch {
    return content;
  }
}

/** 后下组同时交代第一煎的投药时点和第二煎的用渣要求，放在两煎时长之后。 */
function specialDecoctionClauses(herbs: readonly unknown[]) {
  const groups = SPECIAL_DECOCTION_ORDER.map(() => [] as string[]);
  for (const rawHerb of herbs) {
    const herb = recordValue(rawHerb);
    const name = typeof herb?.name === "string" ? herb.name.trim() : "";
    if (!name) continue;
    const declared = typeof herb?.decoctionRequirement === "string" ? herb.decoctionRequirement : "";
    // 先煎又包煎的（金礞石、青礞石）两组都点名，见 specialDecoctionOrderIndexes。
    for (const index of specialDecoctionOrderIndexes(name, declared)) if (!groups[index].includes(name)) groups[index].push(name);
  }
  // 药味栏注明捣碎的药（如酸枣仁）也列在准备事项中；后下时点另写在煎煮步骤。
  const crushed = herbs.flatMap((rawHerb) => {
    const herb = recordValue(rawHerb);
    const name = typeof herb?.name === "string" ? herb.name.trim() : "";
    return name && typeof herb?.decoctionRequirement === "string" && /捣碎|打碎/u.test(herb.decoctionRequirement) ? [name] : [];
  });
  const handling: string[] = [];
  let lateAddition = "";
  groups.forEach((names, index) => {
    if (!names.length) return;
    const rule = SPECIAL_DECOCTION_ORDER[index];
    const instruction = rule.phrase(names.join("、"));
    if (rule.pattern.test("后下")) lateAddition = instruction;
    else handling.push(instruction);
  });
  if (crushed.length) handling.push(`${[...new Set(crushed)].join("、")}用前捣碎`);
  return { handling, lateAddition };
}

/** 后下药的投药时点写在两煎时长之后，浸泡一句先交代它不随余药同泡，「余药」才有所指。 */
const LATE_ADDITION_SET_ASIDE = "后下药另置，余药";

/** 旧模板只移动与药单完全匹配的后下组，沿用该份用法原有的时间、药液量与附注。 */
export function orderStoredDecoctionMethod(method: string, herbs: readonly unknown[]): string {
  const soak = method.indexOf("，余药加水浸泡");
  if (soak < 0 || !method.slice(0, soak).includes(SECOND_DECOCTION_REMINDER)) return method;
  const boil = method.indexOf("，水煎两次（", soak);
  if (boil < 0) return method;
  const boilEnd = method.indexOf("），共取药液约", boil);
  if (boilEnd < 0) return method;
  const { lateAddition } = specialDecoctionClauses(herbs);
  const group = "，" + lateAddition;
  const groupAt = method.slice(0, soak + 1).indexOf(group + "，");
  if (!lateAddition || groupAt < 0) return method;
  const reordered = method.slice(0, groupAt) + method.slice(groupAt + group.length, boilEnd + 1) + group + method.slice(boilEnd + 1);
  return reordered.replace("，余药加水浸泡", "，" + LATE_ADDITION_SET_ASIDE + "加水浸泡");
}

export function applyDeterministicDecoctionMethod(content: string, clinicalContext: string, patientAgeYears?: number): string {
  const start = content.indexOf(START_MARKER);
  const end = start >= 0 ? content.indexOf(END_MARKER, start + START_MARKER.length) : -1;
  if (start < 0 || end < 0) return content;
  try {
    const reasoning = JSON.parse(content.slice(start + START_MARKER.length, end).trim()) as Record<string, unknown>;
    if (reasoning.stage !== "prescribe") return content;
    const formula = reasoning.formula && typeof reasoning.formula === "object" && !Array.isArray(reasoning.formula)
      ? reasoning.formula as Record<string, unknown>
      : null;
    const candidates = Array.isArray(formula?.candidates) ? formula.candidates : [];
    const ageLiteral = String.raw`(-?\d{1,4}(?:\.\d+)?\s*(?:岁(?:\s*\d{1,4}(?:\.\d+)?\s*(?:个月|月龄))?|个月|月龄))`;
    const normalizedContext = clinicalContext.normalize("NFKC");
    const contextLiteral = normalizedContext.match(new RegExp(`(?:^|[。；;\\n])\\s*(?:(?:患者|病人)\\s*)?年龄\\s*[:：]?\\s*${ageLiteral}`))?.[1]
      || normalizedContext.match(new RegExp(`(?:^|[。；;\\n])\\s*(?:患者|病人|患儿|男童|女童)\\s*(?:为|系|是|约|，|,)?\\s*${ageLiteral}`))?.[1]
      || normalizedContext.match(new RegExp(`(?:^|[。；;\\n])\\s*${ageLiteral}\\s*(?=男童|女童|患儿|患者|病人|[，,]\\s*(?:因|主诉|就诊|反复|出现|有|无|患))`))?.[1]
      || "";
    const yearMatch = contextLiteral.match(/(-?\d+(?:\.\d+)?)\s*岁(?:\s*(-?\d+(?:\.\d+)?)\s*(?:个月|月龄))?/);
    const monthMatch = !yearMatch ? contextLiteral.match(/(-?\d+(?:\.\d+)?)\s*(?:个月|月龄)/) : null;
    const contextAge = yearMatch
      ? Number(yearMatch[1]) + Number(yearMatch[2] || 0) / 12
      : monthMatch
        ? Number(monthMatch[1]) / 12
        : undefined;
    const age = typeof patientAgeYears === "number" && Number.isFinite(patientAgeYears) && patientAgeYears >= 0 && patientAgeYears <= 120
      ? patientAgeYears
      : contextAge;
    // 药液量按年龄档（pediatric-dose-rule 数据：新生儿约50、婴儿100、幼儿150、学龄前200、学龄期250 mL，12 岁及以上与成人同）；
    // 此前未满 18 岁一律 200mL。年龄判不出时取成人值，与此前一致。
    const finalVolume = typeof age === "number" && Number.isFinite(age) && age >= 0
      ? (pediatricDoseRuleForAgeYears(age)?.decoctionVolumeMl ?? 500)
      : 500;
    for (const rawCandidate of candidates) {
      if (!rawCandidate || typeof rawCandidate !== "object" || Array.isArray(rawCandidate)) continue;
      const candidate = rawCandidate as Record<string, unknown>;
      if (!candidate.decoction || typeof candidate.decoction !== "object" || Array.isArray(candidate.decoction)) continue;
      const decoction = candidate.decoction as Record<string, unknown>;
      const dosesPerDay = typeof decoction.dosesPerDay === "number" && Number.isInteger(decoction.dosesPerDay)
        ? decoction.dosesPerDay
        : undefined;
      const administrationTimesPerDay =
        typeof decoction.administrationTimesPerDay === "number" && Number.isInteger(decoction.administrationTimesPerDay)
          ? decoction.administrationTimesPerDay
          : undefined;
      if (
        dosesPerDay == null ||
        dosesPerDay < 1 ||
        dosesPerDay > 3 ||
        administrationTimesPerDay == null ||
        administrationTimesPerDay < dosesPerDay ||
        administrationTimesPerDay > 6
      ) continue;
      // 煎法随方剂性质走，不再一张模板打天下(2026-08-05)。
      //
      // 原实现把模型写的煎服法**整段覆盖**为固定串：一律浸泡30分钟、一煎30分钟、二煎20分钟，
      // 只有药液量随年龄变。甲方连试数例发现煎服方式完全一样——确实一样，是代码写死的。
      // 而解表剂与补益剂的煎法在中医里是相反的：银翘散「香气大出即取服，勿过煮」，
      // 补益剂则要文火久煎取其厚味。用同一张模板等于把这条基本用药常识抹平了。
      //
      // 推导源是**已签名治法**，不是模型自由发挥，也不新增知识：治法词表是受控的(1276 条)，
      // 治法与煎法的对应是中药学教材层面的确定性关系。方剂性质判不出来时退回常规煎法。
      const profile = decoctionProfileFromSignedTherapy(reasoning, candidate);
      // 煎服写成处方规范要求的那一行用法（《中药处方格式及书写规范》：用法用量紧随剂数之后），并点名需要特殊
      // 处理的药味（2026-10-13，甲方 10.12 测评 4.2：龙齿先煎、人参另煎、杏仁后下在煎服方法里都没体现——
      // 此前这里以「特殊药味按药味表执行」收尾，回归 86 例有特殊煎法的处方 86 例没点名）。
      // 特殊煎法取自药典数据（herb-decoction-rules），不是模型自述；浸泡、火候、时间仍随已签名治法的煎法档位。
      for (const value of Array.isArray(formula?.modifications) ? formula.modifications : []) {
        const row = recordValue(value);
        if (!row || row.action !== "加") continue;
        const phrase = modificationDecoctionPhrase(String(row.herbName || ""));
        if (phrase && !String(row.riskNote || "").includes(phrase)) row.riskNote = [phrase, row.riskNote].filter(Boolean).join("；");
      }
      const { handling, lateAddition } = specialDecoctionClauses(Array.isArray(candidate.herbs) ? candidate.herbs : []);
      const administrationLead = profile.administration.split(/[；;]/)[0].trim();
      decoction.method = [
        `每日${dosesPerDay}剂`,
        ...handling,
        `${lateAddition ? LATE_ADDITION_SET_ASIDE : handling.length ? "余药" : ""}加水浸泡${profile.soakMinutes}分钟，${profile.heat}`,
        `水煎两次（约${profile.firstMinutes}、${profile.secondMinutes}分钟）`,
        lateAddition,
        `共取药液约${finalVolume}mL`,
        `分${administrationTimesPerDay}次服`,
        administrationLead,
      ].filter(Boolean).join("，");
      delete decoction.dailyDoseCount;
      decoction.soakMinutes = profile.soakMinutes;
      decoction.decoctionTimes = 2;
      decoction.firstDecoctionMinutes = profile.firstMinutes;
      decoction.secondDecoctionMinutes = profile.secondMinutes;
      decoction.targetVolumeMl = finalVolume;
      decoction.decoctionProfile = profile.id;
      decoction.administration = `每日${dosesPerDay}剂，每日分${administrationTimesPerDay}次服，${profile.administration}`;
    }
    return `${content.slice(0, start + START_MARKER.length)}\n${JSON.stringify(reasoning, null, 2)}\n${content.slice(end)}`;
  } catch {
    return content;
  }
}

/** Object adapter for the terminal closed-set stage, before its snapshot/analysis is frozen. */
export function projectDeterministicDecoctionMethod<T>(reasoning: T, clinicalContext: string, patientAgeYears?: number): T {
  const content = `${START_MARKER}\n${JSON.stringify(reasoning)}\n${END_MARKER}`;
  const projected = applyDeterministicDecoctionMethod(content, clinicalContext, patientAgeYears);
  try { return JSON.parse(projected.slice(projected.indexOf(START_MARKER) + START_MARKER.length, projected.indexOf(END_MARKER))) as T; }
  catch { return reasoning; }
}

export function applyDeterministicFollowUpNode(content: string): string {
  const start = content.indexOf(START_MARKER);
  const end = start >= 0 ? content.indexOf(END_MARKER, start + START_MARKER.length) : -1;
  if (start < 0 || end < 0) return content;
  try {
    const reasoning = JSON.parse(content.slice(start + START_MARKER.length, end).trim()) as Record<string, unknown>;
    if (reasoning.stage !== "prescribe") return content;
    const formula = reasoning.formula && typeof reasoning.formula === "object" && !Array.isArray(reasoning.formula)
      ? reasoning.formula as Record<string, unknown>
      : null;
    for (const rawCandidate of Array.isArray(formula?.candidates) ? formula.candidates : []) {
      if (!rawCandidate || typeof rawCandidate !== "object" || Array.isArray(rawCandidate)) continue;
      const candidate = rawCandidate as Record<string, unknown>;
      if (!candidate.decoction || typeof candidate.decoction !== "object" || Array.isArray(candidate.decoction)) continue;
      const decoction = candidate.decoction as Record<string, unknown>;
      const doseCount = typeof decoction.doseCount === "string" ? decoction.doseCount.trim() : "";
      const doseMatch = doseCount.match(/^(\d{1,2})\s*剂$/);
      const dosesPerDay = typeof decoction.dosesPerDay === "number" && Number.isInteger(decoction.dosesPerDay)
        ? decoction.dosesPerDay
        : undefined;
      if (doseMatch && dosesPerDay != null && dosesPerDay >= 1 && dosesPerDay <= 3) {
        const totalDoses = Number(doseMatch[1]);
        if (totalDoses % dosesPerDay !== 0) continue;
        const courseDays = totalDoses / dosesPerDay;
        decoction.course = `${courseDays}日`;
        decoction.followUpNode = `完成${doseCount.replace(/\s/g, "")}（${courseDays}日）后复诊；出现不适或症状加重时提前复诊`;
        decoction.followUpAfterDoses = totalDoses;
        decoction.followUpAfterDays = courseDays;
      }
    }
    return `${content.slice(0, start + START_MARKER.length)}\n${JSON.stringify(reasoning, null, 2)}\n${content.slice(end)}`;
  } catch {
    return content;
  }
}

export function applyDeterministicHerbDecoctionRequirements(content: string): string {
  const start = content.indexOf(START_MARKER);
  const end = start >= 0 ? content.indexOf(END_MARKER, start + START_MARKER.length) : -1;
  if (start < 0 || end < 0) return content;
  try {
    const reasoning = JSON.parse(content.slice(start + START_MARKER.length, end).trim()) as Record<string, unknown>;
    if (reasoning.stage !== "prescribe") return content;
    const formula = reasoning.formula && typeof reasoning.formula === "object" && !Array.isArray(reasoning.formula)
      ? reasoning.formula as Record<string, unknown>
      : null;
    for (const rawCandidate of Array.isArray(formula?.candidates) ? formula.candidates : []) {
      if (!rawCandidate || typeof rawCandidate !== "object" || Array.isArray(rawCandidate)) continue;
      const candidate = rawCandidate as Record<string, unknown>;
      for (const rawHerb of Array.isArray(candidate.herbs) ? candidate.herbs : []) {
        if (!rawHerb || typeof rawHerb !== "object" || Array.isArray(rawHerb)) continue;
        const herb = rawHerb as Record<string, unknown>;
        const name = typeof herb.name === "string" ? herb.name : "";
        // 先去掉这味药没有出处的特殊煎法标注，再按规则层核对与补齐。没有出处的包括另一规格的煎法（教材「滑石块先煎，滑石粉包煎」
        //「先煎，蛤粉包煎」：药表写「滑石（先煎、包煎）」）与模型记混的（肉豆蔻「后下」）。编译器写药味表、煎服行按药味取特殊煎法
        //（specialDecoctionOrderIndex）用的是同一道 withoutUnsupportedDecoctionLabels；此前这里只核「缺没缺」，多写的一种照样判满足，
        // 不经编译器的内容（已缓存的结果、直接带哨兵的内容）药表与煎服行就不一致（2026-10-19 留出例 S145：药表「先煎、包煎」，
        // 煎服行只写「滑石先煎」；744 份已存结果重放后仍有 12 味：滑石 10、蛤壳 2）。
        const original = typeof herb.decoctionRequirement === "string" ? herb.decoctionRequirement.trim() : "";
        const declared = withoutUnsupportedDecoctionLabels(name, original).trim();
        if (declared !== original) herb.decoctionRequirement = declared || null;
        const rule = decoctionRuleForHerb(name);
        if (!rule) continue;
        const current = withOneOfDecoctionResolved(name, declared);
        if (current !== declared) herb.decoctionRequirement = current;
        if (decoctionRuleSatisfied(name, current)) continue;
        herb.decoctionRequirement = requiredDecoctionRequirement(name);
      }
    }
    return `${content.slice(0, start + START_MARKER.length)}\n${JSON.stringify(reasoning, null, 2)}\n${content.slice(end)}`;
  } catch {
    return content;
  }
}

/**
 * @param opts.fillRolePlaceholder 只有 **finalize（修复机会已用尽）** 才可传 true。
 *
 * 甲方 2026-08-10 ⑤（黄芪）：本函数此前无条件把 `getTcmHerbFunctionDisplayText` 的结果写回，
 * 而该函数在「库里有条目但没有一条对得上本方治法」时返回角色兜底句
 * 「臣药，本方中的具体配伍作用需医生结合方义复核」——**它永远非空**。
 * 于是模型没写方义（或写得不接地）时，服务端在**契约校验之前**就替它填上了一句合法值，
 * `candidate_*_herb_*_function(_ungrounded)` 从此不可能触发，
 * structured-clinical-repair 里那段修复指导语成了永远打不到的死代码。
 * 医生看到的不是「系统让模型重写了一遍方义」，而是那句零内容套话。
 *
 * 现在分两段：契约前只写**KB 对齐串**，对不上就留空 / 留原文，让修复轮真正跑起来；
 * 角色兜底句移到路由终审之后的 finalize，只负责「不给医生一个空栏」。
 */
/** 方解里讲到这味药的那一句（含其后一小句）；没有方解或方解没讲到这味药时 undefined。 */
function herbCommentaryContext(formulaName: string, herbName: string): string | undefined {
  const commentary = formulaTextbookCommentary(formulaName);
  if (!commentary) return undefined;
  const base = herbName.replace(/^(?:炙|炒|生|制|酒|盐|醋|蜜|麸炒|土炒|煅)/u, "");
  const clauses = commentary.split(/[，,；;。]/u);
  const at = clauses.findIndex((clause) => clause.includes(herbName) || (base.length >= 2 && clause.includes(base)));
  return at >= 0 ? clauses.slice(at, at + 3).join("，") : undefined;
}
function sharesTwoCharacterGram(left: string, right: string): boolean {
  const grams = new Set<string>();
  for (let index = 0; index + 2 <= right.length; index += 1) grams.add(right.slice(index, index + 2));
  for (let index = 0; index + 2 <= left.length; index += 1) if (grams.has(left.slice(index, index + 2)) && /^[\u4e00-\u9fff]{2}$/u.test(left.slice(index, index + 2))) return true;
  return false;
}

export function applyDeterministicHerbFunctions(
  content: string,
  opts?: { fillRolePlaceholder?: boolean },
): string {
  if (!rewriteAllowed("vs.herbFunctions")) return content;
  const start = content.indexOf(START_MARKER);
  const end = start >= 0 ? content.indexOf(END_MARKER, start + START_MARKER.length) : -1;
  if (start < 0 || end < 0) return content;
  try {
    const reasoning = JSON.parse(content.slice(start + START_MARKER.length, end).trim()) as Record<string, unknown>;
    if (reasoning.stage !== "prescribe") return content;
    if (m04FinalContentPolicy().enabled && m04FinalContentPolicy().functions === "on") {
      return `${content.slice(0, start + START_MARKER.length)}\n${JSON.stringify(projectGroundedHerbFunctions(reasoning), null, 2)}\n${content.slice(end)}`;
    }
    const formula = recordValue(reasoning.formula);
    for (const candidate of recordList(formula?.candidates)) {
      for (const herb of recordList(candidate.herbs)) {
        const name = markdownCell(herb.name);
        if (!name || !isKnownTcmHerbName(name)) continue;
        const alignedFunction = getTcmHerbFunctionDisplayText(
          name,
          markdownCell(herb.role),
          markdownCell(herb.targetPathogenesis),
          // 本方治法参与筛选：功效条目须与「本方要做什么」相关才进方义。
          // 治法可能落在 overallMethod 或 overallPrinciple(历史载荷两种都有),
          // 加上候选自身的 therapyMatch 与子治法方向,三处并取——少取一处就会把
          // 相关功效误判成无关而丢掉(实测:治法只写在 overallPrinciple 时,
          // 酸枣仁的「安神」被整条滤掉)。
          [markdownCell(recordValue(reasoning.therapy)?.overallMethod),
            markdownCell(recordValue(reasoning.therapy)?.overallPrinciple),
            ...recordList(recordValue(reasoning.therapy)?.subTherapies).map((item) => markdownCell(item.therapy)),
            markdownCell(candidate.therapyMatch)].filter(Boolean).join("；"),
          // 契约前不许回落角色兜底句——它是本条缺陷的载体，见函数头注释。
          false,
        ).trim();
        // 服务端在这里的角色是**校验**，不是覆盖。
        //
        // 原实现无条件 `herb.function = canonicalFunction`，而 canonicalFunction 永远非空
        // （对不上治法时会返回角色兜底句），于是模型写的方义 100% 被丢弃。
        // 实测（当前代码在 7461 条归档药味行上重放）：35.4% 的行最终印的是
        // 「君药，本方中的具体配伍作用需医生结合方义复核」这句零内容套话；
        // 而这 2638 条里 KB 本就没有功效条目的是 **0 条**——全部是「库里有、
        // 2-gram 逐字对齐没对上本方治法」。挑出该药哪一条功效适用于本方，
        // 正是模型比逐字对齐强的地方，把这一步交回给它。
        //
        // 安全面为零新增：保留模型文本的前提是它通过 herbFunctionMatchesKnowledge——
        // 与合同侧 candidate_*_herb_*_function_ungrounded 用的是**同一个**导出谓词，
        // 高影响方向（清热/活血/温阳/攻下）必须有该药 KB 佐证、毒性药必须提毒性。
        // 过不了就照旧回落 canonicalFunction（先 KB 对齐串、再角色兜底句）。
        const modelFunction = markdownCell(herb.function);
        // 成方里这味药的作用以《方剂学》方解为准（2026-11-14 第四十五轮，甲方 100 例逐字复核：补阳还五汤君药黄芪写「固表止汗」、
        // 安冲汤君药人参写「安神益智」——都是药典功效里的另一条，与本方方解对不上）。方解讲到这味药、模型写的功效与方解那几句一个两字词都不共有、
        // 而按本方治法从知识库对齐出的那条与方解共有时，用对齐的那条。
        const commentaryContext = herbCommentaryContext(String(candidate.name || ""), name);
        if (modelFunction && commentaryContext && alignedFunction && !sharesTwoCharacterGram(modelFunction, commentaryContext) &&
          sharesTwoCharacterGram(alignedFunction, commentaryContext)) {
          herb.function = alignedFunction;
          continue;
        }
        if (modelFunction && herbFunctionMatchesKnowledge(
          name, modelFunction, markdownCell(herb.role), markdownCell(herb.targetPathogenesis),
        )) continue;
        if (alignedFunction) {
          herb.function = alignedFunction;
          continue;
        }
        // KB 对不上本方治法：**契约前保持原样**。空 → candidate_*_herb_*_function，
        // 有文但不接地 → _function_ungrounded，两者都是 T2 码，先走一轮修复让模型把
        // 「这味药在本方里做什么」写清楚；修不出来才由 finalize 补写。
        // finalize 时优先保留模型写的方义（宽松档：安全判据一条不减，只放宽「概念词与库文本重叠」），
        // 其次才是核对词典里的角色/主要作用，最后才是占位句（2026-09-29）。
        if (opts?.fillRolePlaceholder && modelFunction && herbFunctionMatchesKnowledge(
          name, modelFunction, markdownCell(herb.role), markdownCell(herb.targetPathogenesis), true,
        )) continue;
        if (opts?.fillRolePlaceholder) {
          herb.function = getTcmHerbFunctionDisplayText(
            name,
            markdownCell(herb.role),
            markdownCell(herb.targetPathogenesis),
            "",
          );
        }
      }
    }
    return `${content.slice(0, start + START_MARKER.length)}\n${JSON.stringify(reasoning, null, 2)}\n${content.slice(end)}`;
  } catch {
    return content;
  }
}

export function applyDeterministicHerbPrescriptionRoles(content: string): string {
  const start = content.indexOf(START_MARKER);
  const end = start >= 0 ? content.indexOf(END_MARKER, start + START_MARKER.length) : -1;
  if (start < 0 || end < 0) return content;
  try {
    const reasoning = JSON.parse(content.slice(start + START_MARKER.length, end).trim()) as Record<string, unknown>;
    if (reasoning.stage !== "prescribe") return content;
    const formula = recordValue(reasoning.formula);
    for (const candidate of recordList(formula?.candidates)) {
      for (const herb of recordList(candidate.herbs)) {
        const target = markdownCell(herb.targetPathogenesis);
        const currentRole = markdownCell(herb.prescriptionRole)
          .replace(/(?:^|；)\s*知识库功用[：:][\s\S]*$/, "")
          .trim();
        const meaningfulRole = /^(?:由服务端(?:知识库)?生成|待生成|待补充|待确认)$/.test(currentRole)
          ? ""
          : currentRole;
        if (target) herb.prescriptionRole = meaningfulRole || `对应${target}`;
      }
    }
    return `${content.slice(0, start + START_MARKER.length)}\n${JSON.stringify(reasoning, null, 2)}\n${content.slice(end)}`;
  } catch {
    return content;
  }
}

/**
 * 病机节点编号 → 短标签（模型方解里偶有「直入P1」「以助P3之夜寐不安」这类内部编号）。
 * 取该节点病机的第一个分句，去掉「故见…」症状复述，限 12 字；取不到就不给标签（编号直接删掉）。
 */
function pathogenesisNodeShortLabels(reasoning: Record<string, unknown>): Record<string, string> {
  const labels: Record<string, string> = {};
  for (const node of recordList(recordValue(reasoning.pathogenesis)?.chain)) {
    const id = markdownCell(node.nodeId);
    const first = markdownCell(node.pathogenesis).split(/[，,；;。]/)[0]?.replace(/^(?:故|则|以致|遂).*/, "").trim() || "";
    if (/^P\d+$/.test(id) && first.length >= 2 && first.length <= 12) labels[id] = first;
  }
  return labels;
}

export function applyDeterministicFormulaAnalysis(content: string): string {
  const start = content.indexOf(START_MARKER);
  const end = start >= 0 ? content.indexOf(END_MARKER, start + START_MARKER.length) : -1;
  if (start < 0 || end < 0) return content;
  try {
    const reasoning = JSON.parse(content.slice(start + START_MARKER.length, end).trim()) as Record<string, unknown>;
    if (reasoning.stage !== "prescribe") return content;
    if (m04FinalContentPolicy().enabled && m04FinalContentPolicy().analysis === "on") {
      if (!rewriteAllowed("vs.analysisFallback")) return content;
      return `${content.slice(0, start + START_MARKER.length)}\n${JSON.stringify(projectM04FinalFacts(reasoning), null, 2)}\n${content.slice(end)}`;
    }
    const formula = recordValue(reasoning.formula);
    const nodeLabels = pathogenesisNodeShortLabels(reasoning);
    const chainNodes = new Map(recordList(recordValue(reasoning.pathogenesis)?.chain)
      .map((node) => [markdownCell(node.nodeId), node] as const));
    const caseContext = [
      ...recordList(recordValue(reasoning.pathogenesis)?.chain).flatMap((node) => [markdownCell(node.patientFact), markdownCell(node.pathogenesis)]),
      markdownCell(recordValue(reasoning.overview)?.overallPathogenesis),
    ].filter(Boolean).join("；");
    for (const candidate of recordList(formula?.candidates)) {
      const herbs = recordList(candidate.herbs);
      // 逐味成句，见 buildFormulaAnalysis 的注释：原实现按角色分组 + 每角色一句固定模板，
      // 「直治核心病机，构成本方主要治疗支点」对每一张方的君药都相同，读不出本例信息，
      // 也读不出同一病机上两味药各自承担什么。
      const analysis = buildFormulaAnalysis(
        herbs.map((herb) => ({
          name: markdownCell(herb.name),
          role: markdownCell(herb.role),
          function: markdownCell(herb.function),
          targetPathogenesis: markdownCell(herb.targetPathogenesis),
          therapyDirection: markdownCell(chainNodes.get(markdownCell(herb.targetRef))?.therapyDirection),
        })),
        markdownCell(candidate.therapyMatch),
        caseContext,
      );
      // 方解交给模型写，服务端连续自然段只作**兜底**。
      //
      // 【改之前】提示词里根本没有 formulaAnalysis 这个字段——模型从没被问过方解，
      // 这一段 100% 是服务端按「病机分组 + 逐味 function」拼出来的。甲方实测的两个症状
      // （「方解仍是通用功效拼接」「桂枝出现占位复核话术」）都是这么来的：
      // 逐味 function 取不到本方作用时会回落成「君药，本方中的具体配伍作用需医生结合方义复核」，
      // 拼进方解就成了医生看到的那句占位话术。
      // 这与已经修过的逐味方义是同一个形状：服务端拼接冒充临床内容。
      //
      // 【改之后】模型写整段方解（君臣佐使如何配伍、为何这样配），
      // 确定性层只校验三条可机检项，过不了才回落到拼接版：
      //   · 必须真的在讲**本方**：至少点到本方 2 味药；
      //   · 不得提到本方没有的药（防止把别的方的方解套过来）；
      //   · 不得写剂量（剂量在药味表里，方解里出现即越权）；
      //   · 必须是连续自然段，不接受 Markdown 标题或列表。
      const authored = typeof candidate.formulaAnalysis === "string" ? candidate.formulaAnalysis : "";
      const authoredHerbs = herbs.map((herb) => markdownCell(herb.name)).filter(Boolean);
      // 2026-09-29 起不再整段丢弃模型方解（见 formula-analysis-review.ts 头注释）：
      // 误判的外来药名已修正；真正的外来药只删那一个分句，其余原文保留。
      const review = reviewAuthoredFormulaAnalysis(authored, authoredHerbs, { nodeLabels });
      if (authored) {
        console.info("[tcm-cdss:telemetry] formula_analysis_review", {
          outcome: review.usable ? (review.adjustments.length > 0 ? "model_cleaned" : "model_kept") : "server_fallback",
          adjustments: review.adjustments.join(",") || "none",
          foreignHerbCount: review.foreignHerbs.length,
          ownMentioned: review.ownMentioned,
        });
      }
      if (review.usable) {
        if (rewriteAllowed("vs.analysisReview")) candidate.formulaAnalysis = review.text;
      } else if (!rewriteAllowed("vs.analysisFallback")) {
        continue;
      } else if (analysis) {
        candidate.formulaAnalysis = analysis;
      } else {
        const compositionAnalysis = recordList(candidate.compositionLogic)
          .map((item) => markdownCell(item.summary))
          .filter(isDisplayableClinicalText)
          // 只列组成与出处的条目（生成器 10/14 起写「组成：…。出处：…。」）不是方义，不拿来顶替。
          .filter((value) => !/(?:受控目录组成|目录来源|方证定位|进入处方编译|逐项核对患者事实|^组成：)/.test(value));
        if (compositionAnalysis.length > 0) candidate.formulaAnalysis = compositionAnalysis.join("；");
      }
    }
    if (!rewriteAllowed("vs.analysisReview") && !rewriteAllowed("vs.analysisFallback")) return content;
    return `${content.slice(0, start + START_MARKER.length)}\n${JSON.stringify(reasoning, null, 2)}\n${content.slice(end)}`;
  } catch {
    return content;
  }
}

export function applyDeterministicHerbTargets(content: string, priorReasoning: unknown): string {
  const start = content.indexOf(START_MARKER);
  const end = start >= 0 ? content.indexOf(END_MARKER, start + START_MARKER.length) : -1;
  if (start < 0 || end < 0) return content;
  try {
    const reasoning = JSON.parse(content.slice(start + START_MARKER.length, end).trim()) as Record<string, unknown>;
    if (reasoning.stage !== "prescribe") return content;
    const prior = recordValue(priorReasoning);
    const priorPathogenesis = recordValue(prior?.pathogenesis);
    const nodes = recordList(priorPathogenesis?.chain).map((node, index) => ({
      id: markdownCell(node.nodeId) || `P${index + 1}`,
      text: markdownCell(node.pathogenesis) || markdownCell(node.syndromeEvidence),
    }));
    const formula = recordValue(reasoning.formula);
    for (const candidate of recordList(formula?.candidates)) {
      for (const herb of recordList(candidate.herbs)) {
        const targetKind = markdownCell(herb.targetKind);
        const targetRef = markdownCell(herb.targetRef);
        const role = markdownCell(herb.role);
        if (targetKind === "pathogenesis_node") {
          const node = nodes.find((item) => item.id === targetRef);
          if (!node?.text) continue;
          herb.targetRef = node.id;
          herb.structureRole = null;
          herb.targetPathogenesis = node.text;
        } else if (targetKind === "formula_structure" && /^(?:佐|使)$/.test(role)) {
          const referencedNode = nodes.find((item) => item.id === targetRef);
          if (referencedNode?.text) {
            // Preserve a valid clinical P-node reference when the model mislabeled only its kind.
            // This repairs the type, not the target. Unknown P9/provider prose remains untouched and
            // is rejected by the semantic contract.
            herb.targetKind = "pathogenesis_node";
            herb.structureRole = null;
            herb.targetPathogenesis = referencedNode.text;
            continue;
          }
          const structureRole = normalizeFormulaStructureRole(herb.structureRole) ||
            normalizeFormulaStructureRole(herb.targetPathogenesis) ||
            (/^(?:佐|使)$/.test(role) ? "harmonize" : undefined);
          const target = formulaStructureTarget(structureRole);
          if (!target) continue;
          // targetRef is a protocol constant for non-clinical formula structure, not a clinical
          // decision. Once role and controlled structureRole agree, canonicalize the constant so a
          // stray P9/blank wrapper cannot discard an otherwise valid prescription. Invalid P-node
          // references under targetKind=pathogenesis_node remain untouched and fail closed.
          herb.targetRef = "FORMULA_STRUCTURE";
          herb.structureRole = structureRole;
          herb.targetPathogenesis = target;
        } else if (targetKind !== "pathogenesis_node" && targetKind !== "formula_structure") {
          // targetKind 缺失或不是受控取值(schema 会把非法值 catch 成 undefined,最终仍报
          // target_ref_missing)时,只补 targetKind/targetRef 两个接线字段。仅当本药的
          // targetPathogenesis 已经逐字等于且只等于一个 M03 病机节点文本时才回填该节点号:
          // 指向是病例自身已确定的,服务端没有做任何临床判断。指向不明(无匹配或多个匹配)时
          // 保持原样继续由合同驳回。本分支不写入任何治法或病机文本。
          const targetText = markdownCell(herb.targetPathogenesis);
          const matched = targetText ? nodes.filter((item) => item.text === targetText) : [];
          if (matched.length !== 1) continue;
          herb.targetKind = "pathogenesis_node";
          herb.targetRef = matched[0].id;
          herb.structureRole = null;
        }
      }
    }
    return `${content.slice(0, start + START_MARKER.length)}\n${JSON.stringify(reasoning, null, 2)}\n${content.slice(end)}`;
  } catch {
    return content;
  }
}

export function applyDeterministicCandidateTherapyMatch(content: string, priorReasoning: unknown): string {
  const start = content.indexOf(START_MARKER);
  const end = start >= 0 ? content.indexOf(END_MARKER, start + START_MARKER.length) : -1;
  if (start < 0 || end < 0) return content;
  try {
    const reasoning = JSON.parse(content.slice(start + START_MARKER.length, end).trim()) as Record<string, unknown>;
    if (reasoning.stage !== "prescribe") return content;
    const prior = recordValue(priorReasoning);
    const lockedMethod = getM03TherapyLock(prior).candidateMatch;
    if (!lockedMethod) return content;
    const formula = recordValue(reasoning.formula);
    for (const candidate of recordList(formula?.candidates)) {
      candidate.therapyMatch = lockedMethod;
    }
    return `${content.slice(0, start + START_MARKER.length)}\n${JSON.stringify(reasoning, null, 2)}\n${content.slice(end)}`;
  } catch {
    return content;
  }
}

/**
 * Grounding can legitimately remove normal vitals, demographics, TCM findings, or background
 * history from Western supporting facts. If the provider rationale depended on one of those
 * removed items, rebuild only the bounded bridge between the surviving chart fact and the
 * provider-selected working diagnosis. No new disease, finding, or exclusion is introduced.
 */
export function alignNormalizedM03WesternClinicalRationale(content: string): string {
  return observeTextRewrite({ ...DELIVERY_REWRITE_RULES.surface, ruleId: "surface.alignNormalizedM03WesternClinicalRationale" }, content, () => {
  if (!rewriteAllowed("vs.westernRationale")) return content;
  const start = content.indexOf(START_MARKER);
  const end = start >= 0 ? content.indexOf(END_MARKER, start + START_MARKER.length) : -1;
  if (start < 0 || end < 0) return content;
  try {
    const reasoning = JSON.parse(content.slice(start + START_MARKER.length, end).trim()) as Record<string, unknown>;
    if (reasoning.stage !== "diagnose") return content;
    const western = recordValue(reasoning.westernDiagnosis);
    const primary = recordValue(western?.primary);
    const issue = primary ? m03WesternClinicalRationaleIssue(reasoning) : undefined;
    if (!primary || !issue) return content;

    const name = markdownCell(primary.name);
    const firstGroundedFact = semanticItems(primary.supportingFacts)[0];
    if (!isDisplayableClinicalText(name) || !isDisplayableClinicalText(firstGroundedFact)) return content;
    // 只记原因码（2026-10-19）：验收集 D 320 份里 241 份西医推理句是下面的回落句，要看是哪条判据顶掉了模型原文。
    if (!telemetryQuieted()) console.info("[tcm-cdss:telemetry] western_rationale_template", {
      issue,
      copiesFacts: narrativeMostlyCopies(primary.clinicalRationale, semanticItems(primary.supportingFacts)),
      rationaleChars: typeof primary.clinicalRationale === "string" ? primary.clinicalRationale.trim().length : 0,
    });

    // 模型已按客观依据确立具体疾病（status=考虑、名称不是症状级工作诊断）时，回落句不能反过来
    // 说「尚不足以确定具体病因」——那等于替模型撤回一个成立的诊断。只有工作诊断才写待查口径。
    const establishedDisease = primary.status === "考虑" &&
      !isSymptomLevelWorkingLabel(name) &&
      !/(?:待查|待明确|待鉴别|病因不明|病因未明)/.test(name);
    primary.clinicalRationale = establishedDisease
      ? `${firstGroundedFact}支持“${name}”的诊断；仍需结合鉴别诊断中的要点排除其他解释。`
      : `${firstGroundedFact}支持将“${name}”作为当前工作诊断；` +
        "但现有资料尚不足以确定具体病因，因此暂不采用更具体的病因标签。";
    return `${content.slice(0, start + START_MARKER.length)}\n${JSON.stringify(reasoning, null, 2)}\n${content.slice(end)}`;
  } catch {
    return content;
  }

  });
}

/**
 * 近似重复的病历事实去重：主诉与现病史常常一句包住另一句（「产后2月余，头痛反复发作1月」
 * 与「产后2月余，近1月头痛反复，劳累后加重，伴…」）。逐字包含时只保留信息更全的那条，
 * 避免同一事实在推理句里印两遍。只按**包含关系**判等，不做任何相似度猜测。
 */
function dropContainedClinicalFacts(facts: readonly string[]): string[] {
  const values = [...new Set(facts.map((item) => (typeof item === "string" ? item.trim() : "")).filter(Boolean))];
  return values.filter((item) => !values.some((other) => other !== item && other.includes(item)));
}

/** 病位条目 → 受控病位 ID（认规范名/别名，也认复合表述里内嵌的受控病位）。 */
function governedLocationAxisIds(item: string): string[] {
  const exact = canonicalTcmLocationTerm(item);
  if (exact) return [exact.id];
  return governedTcmLocationsInText(item).map((entry) => entry.id);
}

/** 病性条目 → 受控病性 ID。复合写法（气血亏虚）在词表里归一不到时返回空，归属整条跳过。 */
function governedNatureAxisIds(item: string): string[] {
  const exact = canonicalTcmNatureTerm(item);
  return exact ? [exact.id] : [];
}

/** 拼接前去掉引文自带的句末标点，避免拼出「…。，故辨为…」这类破碎标点。 */
function trimTrailingClinicalPunctuation(value: string): string {
  return value.replace(/[。；;，,、\s]+$/u, "");
}

/**
 * Keep the explanatory TCM rationale from becoming a second failure surface after grounding.
 * This only projects the surviving model-authored fact, syndrome and pathogenesis into one
 * readable inference sentence; it does not infer a new syndrome, location, nature or therapy.
 */
export function alignNormalizedM03TcmDiagnosticRationale(content: string): string {
  return observeTextRewrite({ ...DELIVERY_REWRITE_RULES.surface, ruleId: "surface.alignNormalizedM03TcmDiagnosticRationale" }, content, () => {
  if (!rewriteAllowed("vs.tcmRationale")) return content;
  const start = content.indexOf(START_MARKER);
  const end = start >= 0 ? content.indexOf(END_MARKER, start + START_MARKER.length) : -1;
  if (start < 0 || end < 0) return content;
  try {
    const reasoning = JSON.parse(content.slice(start + START_MARKER.length, end).trim()) as Record<string, unknown>;
    if (reasoning.stage !== "diagnose") return content;
    const issue = m03SemanticIssue(reasoning);
    if (issue !== "tcm_diagnostic_rationale_missing" && issue !== "tcm_diagnostic_rationale_restatement") return content;

    // 只在模型**确实没写**时才由服务端生成，不再覆盖模型写过的辨证推理。
    //
    // 这一段原先在 prepareDiagnoseStructuredContent 里无条件跑，而 prepare 早于契约校验、
    // 独立复核与修复轮。于是一旦被判 restatement，模型原文就地被模板拼接串顶掉，改写完
    // issue 变 undefined，修复轮再也不会回头找模型要——模型连一次「按提示自己重写」的
    // 机会都没有。实测被顶掉的是这样的原文：
    //   「…思虑劳倦耗伤心肝，肝不藏血则魂不守舍，心血不足则神不安宁，故辨为心肝血虚证。」
    // 病因—病机—症状因果链三段在输出里全部消失，而病因正是治法与生活调摄的直接依据。
    // 现在 restatement 交由独立复核给 repair 意见，服务端只补空白。
    const existingRationale = markdownCell(recordValue(reasoning.overview)?.tcmDiagnosticRationale);
    if (issue === "tcm_diagnostic_rationale_restatement" && isDisplayableClinicalText(existingRationale)) {
      return content;
    }

    const overview = recordValue(reasoning.overview);
    const pathogenesis = recordValue(reasoning.pathogenesis);
    const chain = recordList(pathogenesis?.chain);
    const facts = semanticItems(overview?.primarySyndromeBasis);
    const fact = facts[0] || markdownCell(chain[0]?.patientFact);
    const syndrome = markdownCell(overview?.primarySyndrome);
    const mechanism = markdownCell(overview?.overallPathogenesis) || markdownCell(chain[0]?.pathogenesis);
    if (
      !isDisplayableClinicalText(fact) ||
      !isDisplayableClinicalText(syndrome) ||
      !isDisplayableClinicalText(mechanism)
    ) return content;

    // 甲方评测 2026-08-04 第 2.1 条「推理过程没有实际内容」的根修。
    //
    // 上一版模板（2026-08-03）已经把四诊要点、病位、病性都织进来了，仍然被判为套话——
    // 生产实测那一句是：
    //   「四诊要点：产后2月余，头痛反复发作1月、产后2月余，近1月头痛反复，劳累后加重，伴神疲
    //     乏力、心悸失眠、面色少华，舌象：…，提示病位在心、脾、头窍、病性属气血亏虚，
    //     病机为产后气血亏虚，…，不荣则痛；…面色少华。，故辨为“心脾两虚，气血不足”。」
    // 三个病：① 主诉与现病史近乎逐字重复地并排列出（同一事实印两遍）；
    //        ② 四诊要点与病位病性之间**没有任何对应关系**——读者读不出为什么是这几个病位，
    //           这才是「没有实际内容」的实质：它是字段拼接，不是推理；
    //        ③ 病机原文整段照抄，自带句号，拼出「。，故辨为」这种破碎标点。
    //
    // 本版仍然只做投影（不新增证候/病位/病性/治法），但补上缺的那一步**归属关系**：
    // 每条病位/病性后面注明是本例哪一条四诊要点支持它，映射取自受治理的症状—轴表
    // （tcm-symptom-axis-map，与证候假设层同一张），不新写任何中文词表；
    // 归属不上的条目照常列出，只是不带「据」——fail-open，不因为词表没收录就删掉医生的判断。
    const nature = recordValue(pathogenesis?.natureDifferentiation);
    const location = recordValue(pathogenesis?.locationDifferentiation);
    const tongueFact = facts.find((item) => /舌/.test(item)) || "";
    const pulseFact = facts.find((item) => /脉/.test(item)) || "";
    const symptomFacts = dropContainedClinicalFacts(
      facts.filter((item) => item !== tongueFact && item !== pulseFact),
    ).slice(0, 3);
    // 归属用的事实池比呈现用的四诊要点宽：primarySyndromeBasis 常常只收主诉与舌脉三条，
    // 而支持病位病性的伴随症状（心悸失眠→心、神疲乏力→脾）写在现病史里。症状簇、病机节点
    // 患者事实与西医支持事实都是**已接地的病历原句**（groundStructuredPatientFacts 逐条核过），
    // 拿它们做归属不引入任何新事实。
    const attributionFacts = dropContainedClinicalFacts([
      ...symptomFacts,
      tongueFact,
      pulseFact,
      ...chain.map((node) => markdownCell(node.patientFact)).filter(Boolean),
      ...recordList(pathogenesis?.symptomClusters).flatMap((cluster) => semanticItems(cluster.symptoms)),
      ...semanticItems(recordValue(recordValue(reasoning.westernDiagnosis)?.primary)?.supportingFacts),
    ]);
    // 归属只读肯定分句（2026-10-14）：症状—轴表按字面匹配，整句送进去时「白天排尿正常，无尿频、尿急、尿痛」
    // 会归出「肾（据尿频）」——把病历否认的症状写成了依据。
    const attribution = clinicalAxisAttributionFromFacts(attributionFacts.flatMap((fact) => affirmedClinicalSourceClauses(fact)));
    const withBasis = (item: string, axisIds: readonly string[], table: Map<string, string[]>): string => {
      const basis = [...new Set(axisIds.flatMap((id) => table.get(id) || []))];
      return basis.length > 0 ? `${item}（据${joinClinicalClauses(basis.slice(0, 2), "、")}）` : item;
    };
    const locationItems = semanticItems(location?.items).slice(0, 3)
      .map((item) => withBasis(item, governedLocationAxisIds(item), attribution.locations))
      .join("、");
    // 病性同时看 items 与 rootDeficiency/branchExcess：复合写法（「气血亏虚」）在受控病性词表里
    // 归一不到，拆分后的「气虚」「血虚」才归一得到，归属也只有在拆分层才成立。
    const natureItems = [...new Set([
      ...semanticItems(nature?.items),
      ...semanticItems(nature?.rootDeficiency),
      ...semanticItems(nature?.branchExcess),
    ])].slice(0, 3)
      .map((item) => withBasis(item, governedNatureAxisIds(item), attribution.natures))
      .join("、");
    const fourDiagClues = [symptomFacts.join("、"), tongueFact, pulseFact].filter(Boolean).join("，");
    overview!.tcmDiagnosticRationale = [
      `四诊要点：${fourDiagClues || fact}`,
      locationItems || natureItems
        ? `据此辨病位在${locationItems || "待定"}${natureItems ? `、病性属${natureItems}` : ""}`
        : "",
      `病机为${trimTrailingClinicalPunctuation(mechanism)}`,
      `故辨为“${syndrome}”`,
    ].filter(Boolean).join("，") + "。";
    return `${content.slice(0, start + START_MARKER.length)}\n${JSON.stringify(reasoning, null, 2)}\n${content.slice(end)}`;
  } catch {
    return content;
  }

  });
}

/** 服务端自产的鉴别理由回落句。措辞刻意不含「本例／患者」——否则会被自己的接地校验再判一次。 */
const DIFFERENTIAL_REASON_EMPTY_FALLBACK = "当前资料仅支持列为鉴别方向，需结合临床表现及相关检查复核。";
const DIFFERENTIAL_REASON_UNGROUNDED_FALLBACK =
  "该条鉴别理由与病历记录不一致，未予采纳；请医生结合临床表现与相关检查自行判断。";
const SERVER_AUTHORED_DIFFERENTIAL_REASONS: ReadonlySet<string> = new Set([
  DIFFERENTIAL_REASON_EMPTY_FALLBACK,
  DIFFERENTIAL_REASON_UNGROUNDED_FALLBACK,
]);

/**
 * 这一句说的是不是本例。「患者」前面是标点、句首或虚词（但、而、因、鉴于、结合、提示…）时说的是本例，前面是人群修饰语（老年、高血压、年轻）时
 * 说的是这一类人。虚词是闭集；只认标点会漏掉「而患者近期出现黑便」这类与病历相反的断言（两份复核都指出）。
 */
const REFERS_TO_THIS_PATIENT = /本例|(?:^|[^\u4e00-\u9fff]|[该此本其但而且因为于故虽然管既到合若如对与和及由是示见明据现岁]|目前|当前)患者/u;

/** 病机链接地的删除记账（只记原因与条数，不记病历原文）。 */
export type ChainGroundingReport = { kept: number; dropped: Record<string, number>; salvaged: number; trimmedHedges: number };

export function groundStructuredPatientFacts(
  content: string,
  clinicalContext: string,
  report?: (event: ChainGroundingReport) => void,
): string {
  const start = content.indexOf(START_MARKER);
  const end = start >= 0 ? content.indexOf(END_MARKER, start + START_MARKER.length) : -1;
  if (start < 0 || end < 0) return content;
  try {
    const reasoning = JSON.parse(content.slice(start + START_MARKER.length, end).trim()) as Record<string, unknown>;
    if (reasoning.stage !== "diagnose") return content;
    const pathogenesis = reasoning.pathogenesis && typeof reasoning.pathogenesis === "object" && !Array.isArray(reasoning.pathogenesis)
      ? reasoning.pathogenesis as Record<string, unknown>
      : null;
    if (!Array.isArray(pathogenesis?.chain)) return content;
    const western = recordValue(reasoning.westernDiagnosis);
    const westernPrimary = recordValue(western?.primary);
    const fallback = chiefComplaintFallbackDiagnosis(clinicalContext);
    if (westernPrimary) {
      const serverDowngradeMarker =
        "现有资料不足以满足原具体疾病的完整诊断标准，当前仅保留症状性工作诊断";
      const isServerSymptomDowngrade =
        westernPrimary.status === "证据有限" &&
        westernPrimary.confidence === "低" &&
        typeof westernPrimary.name === "string" &&
        /(?:症状|不适)$/.test(westernPrimary.name.trim()) &&
        typeof westernPrimary.clinicalRationale === "string" &&
        Boolean(fallback.fact) &&
        // 推理说明第三十五轮起留模型写的；降级那一步还在鉴别里留了原病名这一行，按它认。
        (westernPrimary.clinicalRationale.startsWith(`${fallback.fact}支持症状级工作诊断；`) ||
          recordList(western?.differentials).some((item) => item.reason === DECLASSIFIED_PRIMARY_DIFFERENTIAL_REASON)) &&
        semanticItems(westernPrimary.limitations).includes(serverDowngradeMarker);
      const groundedFacts = (Array.isArray(westernPrimary.supportingFacts) ? westernPrimary.supportingFacts : []).flatMap((fact) => {
        if (typeof fact !== "string") return [];
        return exactClinicalSourceQuotes(fact, clinicalContext).flatMap((sourceQuote) => {
          const quote = stripClinicalTransportPrefix(sourceQuote);
          return quote &&
            clinicalContext.includes(quote) &&
            !looksLikeSerializedClinicalState(quote) &&
            !isNondiscriminatingWesternSupportingFact(quote) &&
            clinicalClausePolarity(quote) === "affirmed"
            ? [quote]
            : [];
        });
      });
      const courseFacts = documentedMaterialFacts(clinicalContext);
      const symptomFieldFacts = documentedSymptomFieldFacts(clinicalContext);
      westernPrimary.supportingFacts = isServerSymptomDowngrade
        ? (fallback.fact ? [fallback.fact] : groundedFacts.slice(0, 1))
        : boundedClinicalFacts(uniqueClinicalFacts([
            ...(fallback.fact ? [fallback.fact] : []),
            ...symptomFieldFacts,
            ...documentedObjectiveFacts(clinicalContext),
            ...courseFacts,
            ...groundedFacts,
            ...documentedExclusionFacts(clinicalContext),
          ]
            // Filter before containment de-duplication. Otherwise an inadmissible long line containing
            // tongue/pulse or mixed polarity can hide a shorter, exact and clinically valid source fact.
            .filter((fact) => !isNondiscriminatingWesternSupportingFact(fact))
            .filter((fact) => isWesternSupportingFactPolarityAligned(fact, clinicalContext))));
      // 依据分类标注只能贴在**已接地的** supportingFacts 上。模型标了病历没有的条目
      // （实测：supportingFacts 只有发热咳痰，却标了「胸片示右下肺片状影」），
      // 呈现层本来就会忽略它，但不清掉就等于把一条编造事实留在了签名载荷里。
      if (Array.isArray(westernPrimary.supportingFactKinds)) {
        const groundedSet = new Set(groundedFacts.map((fact) => fact.trim()));
        westernPrimary.supportingFactKinds = westernPrimary.supportingFactKinds.filter((raw) => {
          const item = recordValue(raw);
          return typeof item?.fact === "string" && groundedSet.has(item.fact.trim());
        });
      }
      const primaryEvidence = recordValue(westernPrimary.evidence);
      const providerEvidenceSource = markdownCell(primaryEvidence?.source);
      westernPrimary.evidence = {
        evidenceLevel: markdownCell(primaryEvidence?.evidenceLevel) || "model_inference",
        source: /^(?:无|暂无|未提供|未检索|待检索|内部证据缺口)$/.test(providerEvidenceSource) ? "病例内推理" : providerEvidenceSource || "病例内推理",
        confidence: markdownCell(primaryEvidence?.confidence) || markdownCell(westernPrimary.confidence) || "低",
      };
      if (groundedFacts.length === 0) westernPrimary.confidence = "低";
    }
    if (Array.isArray(western?.differentials)) {
      western.differentials = deduplicateWesternDifferentials(western.differentials.flatMap((raw) => {
        const item = recordValue(raw);
        if (!item || typeof item.name !== "string" || !item.name.trim()) return [];
        // 鉴别理由由模型写，确定性层**只校验、不覆盖**。
        //
        // 【改之前】判据是「这句里有没有一段病历原文的逐字引用」（exactClinicalSourceQuotes）。
        // 但鉴别理由的接地对象是**疾病特征**，不是本例病历——「主动脉瓣狭窄同样以劳力性胸闷
        // 气短为首发表现，需经心脏听诊与超声心动图除外」根本不该含病历原文。于是凡是写得像样
        // 的都命不中，一律被换成同一句套话。归档实测：24175 条 reason 里 3365 条
        // 逐字都是「当前资料仅支持列为鉴别方向，需结合临床表现及相关检查复核。」，
        // 而幸存下来的那些是靠碰巧命中病历子串活下来的，不是因为写得更好。
        //
        // 【改之后】只驳回**对本例的虚假断言**：把理由按硬分句切开，只有明确指向本例
        //（本例／该患者／患者）的分句才过病历极性校验——复用与 supportingFacts 同一个
        // 导出谓词 isWesternSupportingFactPolarityAligned，不写第二份。
        // 纯疾病特征描述不是对本例的断言，不受病历极性约束，原样保留。
        // 全部分句都被驳回时才回落，且回落句必须**如实说明是校验没过**，
        // 不能伪装成「资料仅支持列为鉴别方向」这种听起来像临床结论的话。
        const rawReason = typeof item.reason === "string" ? item.reason.trim() : "";
        // 服务端自产的回落句不再进校验：它是我们自己写的，不是模型对本例的断言。
        // 不设这道门就会**不幂等**——回落句里带「本例」二字，第二遍 prepare 会把它自己
        // 的第一分句当成未接地的患者断言删掉（实测 17/120 例，句子每过一遍短一截）。
        // 而 prepare 的幂等性是「复核看到的字节 == 签名覆盖的字节」这条承重前提。
        if (SERVER_AUTHORED_DIFFERENTIAL_REASONS.has(rawReason)) return [{ ...item }];
        const reasonClauses = rawReason.split(/(?<=[。；;])/).map((part) => part.trim()).filter(Boolean);
        // 指向本例的分句必须**接地**：原来那条「必须含病历原文」的要求本身没错，
        // 错在它被施加到了整条理由上（疾病特征本来就不该含病历原文）。
        // 只留给本例断言这一侧，既挡住凭空断言，又放行疾病知识。
        // 两道都过：极性不得与病历冲突 + 必须能在病历里找到落点。
        // 实测：病历「否认反酸烧心」，模型写「本例存在明显反酸烧心」⇒ 驳回；
        //       模型写「但本例否认反酸烧心，可能性较低」⇒ 保留。
        const keptClauses = reasonClauses.filter((clause) => {
          // 「老年高血压患者需排除中枢性病因」「高龄患者心悸需排除房颤」说的是这一类人，不是在断言本例有什么表现
          //（第一一四轮：真实病历 461 份里 19 份的这类理由全部被换成「该条鉴别理由与病历记录不一致，未予采纳」，没有一条真的不一致）。
          if (!REFERS_TO_THIS_PATIENT.test(clause)) return true;
          if (!isWesternSupportingFactPolarityAligned(clause, clinicalContext)) return false;
          return Boolean(exactClinicalSourceQuotes(clause, clinicalContext)[0]);
        });
        const reason = rawReason.length === 0
          ? DIFFERENTIAL_REASON_EMPTY_FALLBACK
          : keptClauses.length === 0
            ? DIFFERENTIAL_REASON_UNGROUNDED_FALLBACK
            : keptClauses.join("");
        return [{ ...item, reason }];
      }));
    }
    // 最小单元（2026-10-26 第二十一轮）：节点只因个别对冲从句或证候依据一列没落地而整条删除，链删空就
    // m03_chain_empty → 有限诊断页。现在：对冲从句单独去掉；链要删空时，用同一半已落地的主证依据补上
    // 证候依据列（都是模型自己引用、且逐字在病历里的原文）；每次删除按原因记账。
    const dropped: Record<string, number> = {};
    const drop = (reason: string) => { dropped[reason] = (dropped[reason] || 0) + 1; return [] as Record<string, unknown>[]; };
    let trimmedHedges = 0;
    const salvageable: Array<{ node: Record<string, unknown>; patientFactQuote: string; pathogenesis: string; therapyDirection: string }> = [];
    const groundedChain = pathogenesis.chain.flatMap((rawNode) => {
      if (!rawNode || typeof rawNode !== "object" || Array.isArray(rawNode)) return drop("node_not_object");
      const node = rawNode as Record<string, unknown>;
      if (typeof node.patientFact !== "string") return drop("patient_fact_missing");
      const pathogenesisText = stableM03CoreTextWithoutHedges(node.pathogenesis);
      const therapyText = stableM03CoreTextWithoutHedges(node.therapyDirection);
      if (!pathogenesisText) return drop("pathogenesis_unstable");
      if (!therapyText) return drop("therapy_unstable");
      if (pathogenesisText !== node.pathogenesis || therapyText !== node.therapyDirection) trimmedHedges += 1;
      if (!clinicalContext) return [{ ...node, pathogenesis: pathogenesisText, therapyDirection: therapyText }];
      // 患者事实只取一段原文（合同要求逐字是病历的一句）；证候依据可以是几段（舌、脉各一段），以「；」连接。
      // 几段连起来本身就是病历原文（「晨起疲乏；食欲欠佳；大便溏薄」）时整段保留；不连续时只取第一段。
      const factPieces = exactClinicalSourceQuotes(node.patientFact, clinicalContext);
      const joinedFact = factPieces.join("；");
      const patientFactQuote = stripClinicalTransportPrefix(factPieces.length > 1 && clinicalContext.includes(joinedFact) ? joinedFact : factPieces[0] || "");
      const syndromeEvidenceQuote = typeof node.syndromeEvidence === "string"
        ? exactClinicalSourceQuotes(node.syndromeEvidence, clinicalContext)
          .map((quote) => stripClinicalTransportPrefix(quote)).filter(Boolean).join("；")
        : "";
      // These fields have different semantics: patientFact is the observed manifestation and
      // syndromeEvidence is the four-examination/diagnostic evidence used to infer the mechanism.
      // Each must independently ground to the chart; never copy one quote into both columns.
      if (!patientFactQuote) return drop("patient_fact_ungrounded");
      if (!syndromeEvidenceQuote) {
        salvageable.push({ node, patientFactQuote, pathogenesis: pathogenesisText, therapyDirection: therapyText });
        return drop("syndrome_evidence_ungrounded");
      }
      return [{ ...node, pathogenesis: pathogenesisText, therapyDirection: therapyText, patientFact: patientFactQuote, syndromeEvidence: syndromeEvidenceQuote }];
    });
    let salvaged = 0;
    if (groundedChain.length === 0 && salvageable.length > 0 && clinicalContext) {
      const overview = recordValue(reasoning.overview);
      const basisQuotes = semanticItems(overview?.primarySyndromeBasis).flatMap((item) =>
        exactClinicalSourceQuotes(item, clinicalContext).map((quote) => stripClinicalTransportPrefix(quote)).filter(Boolean));
      for (const candidate of salvageable) {
        const evidence = basisQuotes.find((quote) => quote !== candidate.patientFactQuote);
        if (!evidence) continue;
        groundedChain.push({
          ...candidate.node,
          pathogenesis: candidate.pathogenesis,
          therapyDirection: candidate.therapyDirection,
          patientFact: candidate.patientFactQuote,
          syndromeEvidence: evidence,
        });
        salvaged += 1;
      }
    }
    if (report && (Object.keys(dropped).length > 0 || salvaged > 0 || trimmedHedges > 0)) {
      report({ kept: groundedChain.length, dropped, salvaged, trimmedHedges });
    }
    pathogenesis.chain = groundedChain.map((node, index) => ({ ...node, nodeId: `P${index + 1}` }));
    if (!rewriteAllowed("vs.patientFacts")) return content;
    return `${content.slice(0, start + START_MARKER.length)}\n${JSON.stringify(reasoning, null, 2)}\n${content.slice(end)}`;
  } catch {
    return content;
  }
}

/**
 * Fail-safe for a concrete disease label that the independent reviewer says has not met its formal
 * criteria. The model still owns the original differential reasoning; the server only demotes that
 * label and promotes a symptom-level description derived from the chart's chief complaint. This is
 * deliberately followed by another independent review before the result can be signed.
 */
const DECLASSIFIED_PRIMARY_DIFFERENTIAL_REASON = "现有病程或检查尚不足以确诊，暂列鉴别诊断";
export function declassifyUnsupportedM03WesternPrimary(content: string, clinicalContext: string): string {
  if (!rewriteAllowed("vs.formalPrimary")) return content;
  const start = content.indexOf(START_MARKER);
  const end = start >= 0 ? content.indexOf(END_MARKER, start + START_MARKER.length) : -1;
  if (start < 0 || end < 0) return content;
  try {
    const reasoning = JSON.parse(content.slice(start + START_MARKER.length, end).trim()) as Record<string, unknown>;
    if (reasoning.stage !== "diagnose") return content;
    const western = recordValue(reasoning.westernDiagnosis);
    const primary = recordValue(western?.primary);
    if (!western || !primary) return content;
    const fallback = chiefComplaintFallbackDiagnosis(clinicalContext);
    const symptomCore = fallback.name.replace(/（病因待鉴别）$/, "").trim();
    const genericSymptomName = symptomCore === "症状性诊断，病因待临床鉴别"
      ? symptomCore
      : `${symptomCore.replace(/症状$/, "")}症状`;
    const symptomName = symptomLevelWesternName(fallback.fact, genericSymptomName);
    if (!fallback.fact || symptomName.length < 2 || symptomName.length > 600) return content;

    const previousName = markdownCell(primary.name);
    const suggestedChecks = semanticItems(primary.suggestedChecks);
    const differentials = recordList(western.differentials).map((item) => ({ ...item }));
    if (previousName && previousName !== symptomName && !differentials.some((item) => markdownCell(item.name) === previousName)) {
      differentials.unshift({
        name: previousName,
        // 写给医生的临床说法（2026-10-19 Claude 评审 H 集 H-tri-2009：模板句「是否满足该疾病的病程阈值…」原样进了西医鉴别）。
        reason: DECLASSIFIED_PRIMARY_DIFFERENTIAL_REASON,
        distinguishingPoints: "需结合病程、查体及必要检查核实是否符合该病的诊断标准",
        nextCheck: suggestedChecks[0] || "结合病程演变、查体及必要检查复核诊断标准",
      });
    }
    western.differentials = differentials.slice(0, 8);
    primary.name = symptomName;
    primary.status = "证据有限";
    primary.confidence = "低";
    primary.supportingFacts = [fallback.fact];
    // 模型写的依据还在就用它，只把原病名的断言改成「考虑X可能」（第三十五轮 W04：整段病历 +「病程阈值或必备条件尚未全部取得」交付给了医生）。
    const modelRationale = markdownCell(primary.clinicalRationale);
    primary.clinicalRationale = modelRationale && previousName
      ? rationaleAlignedWithRenamedPrimary(modelRationale, previousName, "D")
      : `${fallback.fact}支持症状级工作诊断；原具体疾病的病程阈值或必备条件尚未全部取得，因此暂不作为主诊断。`;
    primary.limitations = uniqueClinicalFacts([
      ...semanticItems(primary.limitations),
      "现有资料不足以满足原具体疾病的完整诊断标准，当前仅保留症状性工作诊断",
    ]).slice(0, 12);
    const evidence = recordValue(primary.evidence);
    primary.evidence = {
      ...(evidence || {}),
      evidenceLevel: markdownCell(evidence?.evidenceLevel) || "model_inference",
      source: markdownCell(evidence?.source) || "病例内推理",
      confidence: "低",
    };
    return `${content.slice(0, start + START_MARKER.length)}\n${JSON.stringify(reasoning, null, 2)}\n${content.slice(end)}`;
  } catch {
    return content;
  }
}

/**
 * A primary field containing several diagnoses is not a usable working diagnosis. Collapse it to
 * the chart-grounded symptom level before spending a model repair round; the original alternatives
 * remain visible as a differential and the independent reviewer still decides clinical adequacy.
 */
export function declassifyAmbiguousM03WesternPrimary(content: string, clinicalContext: string): string {
  if (!rewriteAllowed("vs.ambiguousPrimary")) return content;
  const start = content.indexOf(START_MARKER);
  const end = start >= 0 ? content.indexOf(END_MARKER, start + START_MARKER.length) : -1;
  if (start < 0 || end < 0) return content;
  try {
    const reasoning = JSON.parse(content.slice(start + START_MARKER.length, end).trim()) as Record<string, unknown>;
    const western = recordValue(reasoning.westernDiagnosis);
    const primary = recordValue(western?.primary);
    if (!isAmbiguousM03WesternPrimaryLabel(primary?.name)) return content;
    const split = splitParentheticalAlternatives(markdownCell(primary?.name));
    if (western && primary && split) {
      const previous = { name: primary.name, differentials: western.differentials };
      primary.name = split.head;
      if (!m03WesternDurationIssue(reasoning, clinicalContext)) {
        const suggestedChecks = semanticItems(primary.suggestedChecks);
        const differentials = recordList(western.differentials).map((item) => ({ ...item }));
        const listed = new Set(differentials.map((item) => markdownCell(item.name)));
        const added = split.alternatives.filter((name) => !listed.has(name)).map((name) => ({
          name,
          reason: "原主诊断括注中列出的待鉴别方向，暂列鉴别诊断",
          distinguishingPoints: "结合病程、查体及针对性检查结果区分",
          nextCheck: suggestedChecks[0] || "结合病程演变、查体及必要检查复核",
        }));
        western.differentials = [...added, ...differentials].slice(0, 8);
        return `${content.slice(0, start + START_MARKER.length)}\n${JSON.stringify(reasoning, null, 2)}\n${content.slice(end)}`;
      }
      primary.name = previous.name;
      western.differentials = previous.differentials;
    }
    return declassifyUnsupportedM03WesternPrimary(content, clinicalContext);
  } catch {
    return content;
  }
}

/**
 * 「工作诊断（A/B待鉴别）」「喘息症状（支气管哮喘可能）」这类写法：括注外的主干本身是一个
 * 不含择一的工作诊断，歧义只在括注里。此时保留模型自己写的主干、把括注里的方向逐条放进鉴别，
 * 而不是整条换成由主诉拼出的症状名——后者实测把「左下肢皮肤软组织感染（丹毒/蜂窝织炎待鉴别）」
 * 换成了与病情无关的文字。只做结构拆分，不新增任何诊断名。
 */
function splitParentheticalAlternatives(name: string): { head: string; alternatives: string[] } | undefined {
  const match = name.trim().match(/^([^（()）]+?)\s*[（(]([^（()）]+)[）)]([^（()）]*)$/);
  if (!match) return undefined;
  const head = `${match[1].trim()}${match[3].trim()}`;
  if (head.length < 2 || isAmbiguousM03WesternPrimaryLabel(head)) return undefined;
  const alternatives = splitAlternativeParts(match[2]);
  if (alternatives.length === 0) return undefined;
  // 括注里是分型/分期（「腹泻型/混合型」）时不是另一个诊断，只保留主干，不造鉴别行。
  if (alternatives.every((item) => SUBTYPE_QUALIFIER.test(item))) return { head, alternatives: [] };
  return { head, alternatives };
}

const SUBTYPE_QUALIFIER = /(?:型|期|级|度)$/;

function splitAlternativeParts(text: string): string[] {
  return [...new Set(text
    .split(/[\/／、?？]|或/)
    .map((item) => item.trim()
      .replace(/^(?:如|疑似|考虑|倾向)/, "")
      .replace(/(?:待鉴别|待排除|待排|可能性大|可能性|可能|倾向|等)$/, "")
      .trim())
    .filter((item) => item.length >= 2))];
}

/**
 * 一条鉴别写成「A/B」「A或B」「A？B？」时拆成逐条，理由、区分点与下一步沿用原行。
 * 只做结构拆分，不新增诊断名。原先这类写法触发 western_differential_ambiguous，与其他问题叠加时
 * 整份 M03 退回占位——一条鉴别的写法不该连累中医辨证。
 */
function splitWesternDifferentialRow(raw: Record<string, unknown>): Record<string, unknown>[] {
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (!name || !isAmbiguousM03WesternPrimaryLabel(name)) return [raw];
  const bracket = splitParentheticalAlternatives(name);
  const names = bracket
    ? [bracket.head, ...bracket.alternatives]
    : splitAlternativeParts(name.replace(/^[^：:]*(?:待查|待排|待鉴别)[：:]/, ""));
  const usable = completeSharedDiagnosisHead(completeSharedDiagnosisTail(names))
    .filter((item) => !isAmbiguousM03WesternPrimaryLabel(item));
  // 拆出来的某一段不像病名（只剩部位「食管」「纵隔」「脑干」「硬膜下」，或只剩走向「残余」「进展」「依赖」）时整行不拆，照原样一条
  //（2026-10-19 Claude 评审 H 集十余处：「食管（需确认有无吞咽困难…）」「残余」「依赖」单独成条）。补全借得到的照旧拆。
  // 「输血/输液反应」「药物/中毒所致意识障碍」拆出的「输血」「药物」是诱因或操作，不是病名（D 集 X-D-4610、2767）。
  if (usable.some((item) => !SPLIT_PART_DIAGNOSIS_MORPHEME.test(item) || SPLIT_PART_AGENT_ONLY.test(item))) return [raw];
  // 补全后的几个病名合成一条「A、B」，不再拆成几条理由逐字相同的鉴别（2026-10-19 Claude 评审甲方病历 3、10 三轮中两轮：
  //「子宫内膜增生」「子宫内膜病变」两条理由一字不差，判西医诊断冗杂）。顿号不是「A/B」那种待定写法，不触发歧义判据。
  if (usable.length > 1) return [{ ...raw, name: usable.join("、") }];
  return usable.length > 0 ? usable.map((item) => ({ ...raw, name: item })) : [raw];
}

/** 只是诱因、操作或处置的词（闭集）：单独成条不是病名。 */
const SPLIT_PART_AGENT_ONLY = /^(?:输血|输液|药物|物质|手术|术后|切口|放疗|化疗|外伤|残余|进展|依赖|复发|感染|炎症|坏死|改变|受累)$/u;
/** 病名里总有的构词成分（闭集，只用来认出拆分后的碎片；不用来认病）。 */
const SPLIT_PART_DIAGNOSIS_MORPHEME = /病|炎|癌|瘤|恶变|症|征|血|梗|塞|衰|损|伤|折|裂|疝|痔|瘘|溃疡|结石|感染|结核|增生|肥大|狭窄|扩张|曲张|囊肿|积液|积水|水肿|萎缩|硬化|栓|反流|痉挛|麻痹|瘫|中毒|过敏|缺乏|紊乱|障碍|失调|待查|转移|占位|病变|异常|畸形|脱垂|穿孔|梗阻|息肉|综合|功能|不全|亢进|减退|低下|早搏|颤|速|缓|阻滞|痛|晕|厥|痫|呆|郁|躁|焦虑|失眠|肿|瘀|脓|疹|疣|癣|斑|毒|热|咳|喘|泻|秘|吐|聋|盲|视|弱|劳/u;

/**
 * 泛指病理词（闭集）：单独成条时不指明部位，不是一个诊断名。
 * 只收「部位 + 本词」才成病名的词；肺炎、结核、贫血、感染这类单独成立的病名不在其中。
 */
const GENERIC_PATHOLOGY_NOUN = /^(?:原发|继发|转移性?)?(?:肿瘤|转移瘤|占位|增生|息肉|囊肿|病变|狭窄|梗阻|结石)$/;
const GENERIC_PATHOLOGY_TAIL = /(?:原发|继发|转移性?)?(?:肿瘤|转移瘤|占位|增生|息肉|囊肿|病变|狭窄|梗阻|结石)$/;

/**
 * 「颅内占位/肿瘤」这类共用**部位**的并列写法，拆开后后一段只剩泛指病理词（肿瘤、增生、原发肿瘤）。
 * 与 completeSharedDiagnosisTail 是同一缺陷的镜像：那里借词尾，这里借部位。2026-10-13 全面回归
 * 185 例里 6 例（输出压短后模型更常用斜杠把两个方向并进一条）。
 * 兄弟项以泛指病理词收尾时，去掉该词即得共用部位（颅内占位 → 颅内）；借不到时原样保留，不臆造病名。
 */
/**
 * 只说病变走向、本身不带部位的词（「子宫内膜增生/恶变」的「恶变」）。拆开后必须借兄弟项的部位或病名，借不到就不单独成条：
 * 2026-10-19 甲方标准病历 10 第 3 次生成的西医鉴别里出现孤零零的「恶变」一条，理由与「子宫内膜增生」一条逐字相同。
 */
const PROCESS_ONLY_PATHOLOGY = /^(?:恶变|癌变)$/;

function completeSharedDiagnosisHead(parts: readonly string[]): string[] {
  return parts.flatMap((part, index) => {
    if (PROCESS_ONLY_PATHOLOGY.test(part)) {
      // 兄弟项以泛指病理词收尾时借部位（子宫内膜增生→子宫内膜恶变）；否则接在整个兄弟病名后（胃溃疡→胃溃疡恶变）。
      const donor = [...parts.slice(0, index).reverse(), ...parts.slice(index + 1)]
        .find((other) => other.length >= 2 && !PROCESS_ONLY_PATHOLOGY.test(other) && !GENERIC_PATHOLOGY_NOUN.test(other));
      if (!donor) return [];
      const site = donor.replace(GENERIC_PATHOLOGY_TAIL, "");
      return [site.length >= 2 && site.length < donor.length ? `${site}${part}` : `${donor}${part}`];
    }
    // 「泌尿系结石/感染」拆开后的「感染」：感染能单独成病名，但兄弟项带着部位时借来（泌尿系感染），否则与兄弟项重复成一条空泛的鉴别
    //（2026-10-17 甲方标准病历 6）。兄弟项借不出部位时原样（「感染/肿瘤」）。
    // 「腰椎感染/结核」拆出的「结核」同理借部位成「腰椎结核」（2026-10-19 留出例 S086 第三轮复测：鉴别里孤零零一条「结核」）。
    if (!GENERIC_PATHOLOGY_NOUN.test(part) && !/^(?:感染|炎症|结核)$/.test(part)) return [part];
    for (const donor of [...parts.slice(0, index).reverse(), ...parts.slice(index + 1)]) {
      if (GENERIC_PATHOLOGY_NOUN.test(donor)) continue;
      const head = donor.replace(GENERIC_PATHOLOGY_TAIL, "").replace(/(?:感染|炎症|结核)$/u, "");
      if (head.length >= 2 && head.length < donor.length) return [`${head}${part}`];
    }
    return [part];
  });
}

/**
 * 「房性/室性早搏」这类共用词尾的并列写法，拆开后前一段只剩修饰语（房性、泌尿系、其他物理性、
 * 「上呼吸道感染合并下呼吸道」）。2026-09-29 甲方测评重放 18 次里 5 次出现这类碎片。
 * 以修饰语收尾的段（…性/系/部/道/型/侧）借用兄弟项的词尾补全：房性 + 早搏、下呼吸道 + 感染；
 * 找不到可借的词尾时这一段不单独成条（宁缺，不出碎片）。只做结构补全，不新增诊断名。
 */
function completeSharedDiagnosisTail(parts: readonly string[]): string[] {
  const modifierEnd = /[性系部道型侧]$/;
  return parts.flatMap((part, index) => {
    // 只剩一个器官名的段（「膈肌/胸部病变」拆出的「膈肌」，2026-10-19 留出例 S046）：借兄弟项的泛指病理词尾成「膈肌病变」，借不到不单独成条。
    if (/^[\u4e00-\u9fff]{1,3}(?:肌|膜)$/u.test(part)) {
      const tail = parts.filter((other) => other !== part).map((other) => other.match(GENERIC_PATHOLOGY_TAIL)?.[0]).find(Boolean);
      return tail ? [`${part}${tail}`] : [];
    }
    if (!modifierEnd.test(part)) return [part];
    const donor = [...parts.slice(index + 1), ...parts.slice(0, index)].find((other) => !modifierEnd.test(other));
    const tail = donor?.match(/[性系部道型侧]([^性系部道型侧]{2,6})$/)?.[1];
    return tail ? [`${part}${tail}`] : [];
  });
}

type FormalWesternCriteriaGuard = {
  label: RegExp;
  criteria: (affirmedClinicalContext: string) => boolean;
};

/**
 * 「病历说这个病此前已经被诊断过」——一条判据，四条 guard 共用，且**与语序无关**。
 *
 * 【改之前】每条 guard 各带一个 established 正则，四条内容几乎相同，都是
 * `(?:既往史|既往确诊|既往诊断|已确诊|明确诊断|曾诊断为)[^。；\n]{0,40}<病名>`——
 * 把引导词**枚举**出来、且要求它出现在病名**前面 40 字以内**。中文病历的写法是开放集合，
 * 实测漏网（tmp-probe/repro-asthma-label.mjs，primary=支气管哮喘）：
 *   ·「外院确诊支气管哮喘3年」          ⇒ 降级为「喘息症状」（"确诊"不在枚举里，只有"既往确诊"）
 *   ·「某三甲医院诊断为支气管哮喘」      ⇒ 降级（"诊断为"不在枚举里，只有"曾诊断为"）
 *   ·「长期规律吸入布地奈德福莫特罗控制哮喘」⇒ 降级（长期规律 ICS/LABA 本身即已确立诊断）
 * 越是照着真实病历写，越会被判成"没有既往诊断"。这正是拿枚举做阅读理解。
 *
 * 【改之后】判据落到**分句**上：同一个阳性分句里既出现该病名，又出现既往/他处诊断的断言标记，
 * 前后语序不限。标记本身仍是受控集合，但它断言的是"这句话在陈述一个已成立的诊断"这件通用的事，
 * 而不是逐个病名去枚举引导词。不收 裸「诊断」——「需完善肺功能诊断」不能算既往诊断。
 * 分句划分与极性判定复用 clinical-polarity 的既有实现，不在这里另写一套。
 */
const ESTABLISHED_DIAGNOSIS_MARKER =
  /(?:确诊|诊断为|诊断过|已诊断|曾诊断|明确诊断|诊断明确|诊为|病史|既往|已知|外院|他院|上级医院|三甲医院|规律(?:吸入|服用|用药|治疗)|长期(?:吸入|服用|用药|治疗))/;

function hasEstablishedDiagnosis(affirmedContext: string, label: RegExp): boolean {
  const inClause = new RegExp(label.source, label.flags.replace(/[gy]/g, ""));
  return affirmedContext
    .split(/[。；;\n]/)
    // 字段标签必须先剥掉：「现病史：」自己就含「病史」二字，不剥的话每一句都算既往诊断。
    // 剥法复用极性层的同一个导出，不在这里另写一份。
    .map((clause) => stripClinicalSectionLabel(clause))
    .some((clause) => inClause.test(clause) && ESTABLISHED_DIAGNOSIS_MARKER.test(clause));
}

/** 病程分期后缀：不改变「是哪个病」，只说处在哪一期。闭集且结构性，不是语义判断。 */
const DISEASE_STAGE_SUFFIX = /(?:[（(][^）)]{0,20}[）)])?\s*(?:急性发作期|慢性持续期|临床缓解期|急性加重期|发作期|缓解期|稳定期|活动期)?$/;

/**
 * 这条 guard 说的是不是**这个病本身**。
 *
 * 【为什么必须整名判定】label 原先是裸子串匹配（`/(?:支气管)?哮喘/`），于是凡是名字里带
 * 「哮喘」两个字的病都被按支气管哮喘的判据审。实测（tmp-probe/repro-asthma-label.mjs）：
 *   · 心源性哮喘（端坐呼吸、粉红色泡沫痰、双下肢水肿、冠心病心梗史、双肺满布湿啰音）
 *     ⇒ 降级为「喘息症状」，理由是病历没写「吸入沙丁胺醇后明显缓解」。
 *     急性左心衰是心内科急症，按支气管哮喘的舒张剂反应去审本身就是错的，
 *     而且降级方向是**不安全**的那一侧：随后 applyDeterministicIcd10Coding 按 primary.name
 *     编码，HIS 侧拿到的是症状码。
 *   · 哮喘持续状态 ⇒ 同样降级，且判据在这里是反的——「吸入沙丁胺醇无缓解」恰恰是它的定义
 *     性特征，病情越重越必然被降级。
 *   · 咳嗽变异性哮喘（另一诊断实体，判据是激发试验而非舒张剂反应）⇒ 降级为「咳嗽症状」。
 *   · 慢性阻塞性肺疾病急性加重期 ⇒ 降级为「咳嗽症状」。
 *
 * 【判定口径】前缀限定词（心源性/咳嗽变异性/职业性/药物性…）改变的是「哪个病」，
 * 一旦出现就不属于本 guard；后缀分期词只说「哪一期」，剥掉后仍是同一个病，继续受管。
 * 认不出的名字 ⇒ **不受管**，交由独立临床复核（它本就负责本表以外的全部疾病）——
 * 失败方向是「正式病名保留下来、由复核把关」，而不是「急症病名变成症状名」。
 */
function guardLabelMatchesWholeName(label: RegExp, name: string): boolean {
  const stripped = name.trim().replace(DISEASE_STAGE_SUFFIX, "").trim();
  if (!stripped) return false;
  return new RegExp(`^(?:${label.source})$`, label.flags.replace(/[gy]/g, "")).test(stripped);
}

function hasOsaObjectiveEvidence(context: string): boolean {
  for (const match of context.matchAll(/(?:AHI|REI|呼吸暂停低通气指数)\s*[:：=]?\s*(?:≥|>=|＞=)?\s*(\d+(?:\.\d+)?)/gi)) {
    if (Number(match[1]) >= 5) return true;
  }
  return /(?:多导睡眠监测|PSG|睡眠呼吸监测)[^。；\n]{0,60}(?:提示|支持|符合|诊断)[^。；\n]{0,24}(?:阻塞性睡眠呼吸暂停|OSA(?:HS)?)/i.test(context);
}

/**
 * 慢性支气管炎的病程门槛（数字门槛，2026-10-18）：咳嗽、咳痰每年发作持续≥3个月、连续≥2年。原来只认「每年…3个月…连续2年」
 * 这一种写法，「咳嗽、咳痰5年，近3年每年持续咳嗽、咳痰3~4个月」（区间、不写「连续」）读不出来，主诊断被降成「咳嗽咳痰」
 *（验收集 X-D-0124、X-D-0020）。同一句里：「每年」后的月数（区间取上限）≥3，且该句或同一咳嗽病程句里的年数≥2。
 */
const CLINICAL_COUNT = "(\\d+(?:\\.\\d+)?|[一二两三四五六七八九十]{1,3})";
function clinicalCount(value: string | undefined): number {
  if (!value) return Number.NaN;
  if (/^\d/u.test(value)) return Number(value);
  // 「三四个月」「两三年」：相邻两个数字是约数区间，取上限。
  const adjacent = value.match(/^([一二两三四五六七八九])([二三四五六七八九])$/u);
  if (adjacent) return chineseDurationNumber(adjacent[2]) ?? Number.NaN;
  return chineseDurationNumber(value) ?? Number.NaN;
}
function chronicBronchitisCourseMet(context: string): boolean {
  const sentences = context.normalize("NFKC").split(/[。；;\n]+/u).filter((sentence) => /咳/u.test(sentence));
  const yearly = new RegExp(`(?:每年|年均|每逢)[^。；;\\n]{0,24}?${CLINICAL_COUNT}(?:\\s*[~～\\-－至到]\\s*${CLINICAL_COUNT})?\\s*(?:个)?月`, "u");
  const years = new RegExp(`${CLINICAL_COUNT}\\s*(?:余|多)?\\s*年`, "gu");
  const courseYears = (sentence: string) => [...sentence.matchAll(years)]
    .filter((match) => !/每$/u.test(sentence.slice(0, match.index ?? 0)))
    .map((match) => clinicalCount(match[1]))
    .filter((value) => Number.isFinite(value));
  const longestCourse = Math.max(0, ...sentences.flatMap(courseYears));
  return sentences.some((sentence) => {
    const course = Math.max(longestCourse, ...courseYears(sentence));
    // 「近3年每当秋冬发病，天气变暖后减轻」：按整个寒冷季节反复发作写的病程（2026-10-19，验收集 X-D-0020「反复咳嗽、咳痰10年，
    // 近3年每当秋冬发病」）。季节词是闭集，只收覆盖整季的写法（秋冬/冬春/冬季/寒冷季节），「受凉后」「感冒后」不算。
    if (SEASONAL_COUGH_RECURRENCE.test(sentence) && course >= 2) return true;
    const match = sentence.match(yearly);
    if (!match) return false;
    const months = Math.max(clinicalCount(match[1]), clinicalCount(match[2]) || 0);
    return months >= 3 && course >= 2;
  });
}
const SEASONAL_COUGH_RECURRENCE = /(?:每(?:当|逢|年|至|到)|入)[^。；;\n]{0,6}?(?:秋冬|冬春|冬季|冬天|寒冷季节)(?:季)?[^。；;\n]{0,8}?(?:发病|发作|加重|复发)/u;

/**
 * 肺功能报告直接写数值时按数值读（2026-10-19）：「FEV₁/FVC%为55%」「一秒率 0.62」低于 0.70 即持续气流受限（GOLD：支气管
 * 舒张后 FEV1/FVC<0.70）。原判据只认「<0.7」「低于70%」这类写法，验收集 X-D-2796 写了 55% 仍被降成「咳嗽」。只读紧跟在
 * FEV1/FVC 或「一秒率」之后的第一个数：≤1 的按比值、带 % 或 >1 的按百分数。
 */
function spirometryRatioBelowThreshold(context: string): boolean {
  for (const match of context.normalize("NFKC").matchAll(/(?:FEV1\s*\/\s*FVC|一秒率)\s*%?\s*(?:[为是:=]|约|仅)?\s*(\d+(?:\.\d+)?)\s*(%)?/giu)) {
    const value = Number(match[1]);
    if (!Number.isFinite(value) || value <= 0) continue;
    const ratio = match[2] || value > 1 ? value / 100 : value;
    if (ratio < 0.7) return true;
  }
  return false;
}

// Closed, high-certainty respiratory criteria only. These labels repeatedly appear in sparse
// primary-care records and must not become a formal primary diagnosis merely because limitations
// admit the missing criteria. The independent reviewer remains responsible for every disease not
// listed here and re-reviews any deterministic declassification.
const FORMAL_WESTERN_CRITERIA_GUARDS: FormalWesternCriteriaGuard[] = [
  {
    label: /慢性支气管炎/,
    criteria: (context) => chronicBronchitisCourseMet(context) || /(?:(?:每年|年均)[^。；\n]{0,24}(?:3|三)(?:个)?月[^。；\n]{0,32}(?:连续|至少)[^。；\n]{0,12}(?:2|两|二)年|(?:连续|至少)[^。；\n]{0,12}(?:2|两|二)年[^。；\n]{0,32}(?:每年|年均)[^。；\n]{0,24}(?:3|三)(?:个)?月)/.test(context),
  },
  {
    label: /(?:慢性阻塞性肺疾病|慢阻肺|\bCOPD\b)/i,
    criteria: (context) => spirometryRatioBelowThreshold(context) || /(?:(?:FEV1\s*\/\s*FVC|一秒率)[^。；\n]{0,20}(?:<|＜|低于)\s*(?:0?\.7|70\s*%)|肺功能[^。；\n]{0,40}(?:持续气流受限|阻塞性通气功能障碍|支持慢阻肺|符合慢阻肺))/i.test(context),
  },
  {
    label: /(?:阻塞性睡眠呼吸暂停(?:低通气)?(?:综合征)?|\bOSA(?:HS)?\b)/i,
    criteria: hasOsaObjectiveEvidence,
  },
  {
    label: /(?:支气管)?哮喘/,
    criteria: (context) =>
      /(?:肺功能|支气管舒张试验|支气管激发试验|峰流速|\bPEF\b)[^。；\n]{0,80}(?:阳性|可逆|明显变异|支持哮喘|符合哮喘)/i.test(context) ||
      /(?:吸入|使用|应用)[^。；\n]{0,20}(?:沙丁胺醇|支气管舒张剂|短效β2受体激动剂)[^。；\n]{0,40}(?:明显缓解|明显改善|有效)/i.test(context),
  },
];

/**
 * Demote a closed set of formal respiratory disease labels when their minimum documented
 * criteria or an established prior diagnosis are absent. This is a label-safety transform only:
 * the original disease stays in differentials and the full result is independently reviewed.
 */
export function declassifyUnmetFormalM03WesternPrimary(content: string, clinicalContext: string): string {
  if (!rewriteAllowed("vs.formalPrimary")) return content;
  const start = content.indexOf(START_MARKER);
  const end = start >= 0 ? content.indexOf(END_MARKER, start + START_MARKER.length) : -1;
  if (start < 0 || end < 0 || !clinicalContext.trim()) return content;
  try {
    const reasoning = JSON.parse(content.slice(start + START_MARKER.length, end).trim()) as Record<string, unknown>;
    const western = recordValue(reasoning.westernDiagnosis);
    const primary = recordValue(western?.primary);
    const name = markdownCell(primary?.name);
    // The shared duration contract is a deterministic label boundary, not a reason to redraw the
    // whole diagnosis. Apply the same symptom-level declassification used for unmet formal
    // respiratory criteria before independent review. This prevents a short diarrhoea course from
    // consuming every repair round while preserving the model's TCM reasoning and the original
    // disease label as an explicit differential.
    if (m03WesternDurationIssue(reasoning, clinicalContext)) {
      return declassifyUnsupportedM03WesternPrimary(content, clinicalContext);
    }
    const guard = FORMAL_WESTERN_CRITERIA_GUARDS.find((item) => guardLabelMatchesWholeName(item.label, name));
    if (!guard) return content;
    // Only affirmed clauses may satisfy a formal disease criterion. This prevents text such as
    // “否认既往确诊哮喘” or “未见舒张试验阳性” from preserving an unsupported label.
    const affirmedContext = affirmedClinicalText(clinicalContext) || "";
    if (hasEstablishedDiagnosis(affirmedContext, guard.label) || guard.criteria(affirmedContext)) return content;
    // 慢性的病程不够，但病历写着去掉限定后的病（胸片示支气管炎，第三十五轮 W04）：写这个病，不退到症状。
    const unqualified = name.replace(/^慢性/u, "");
    if (primary && unqualified !== name && unqualified.length >= 2 && affirmedContext.includes(unqualified)) {
      primary.name = unqualified;
      if (typeof primary.clinicalRationale === "string") primary.clinicalRationale = rationaleAlignedWithRenamedPrimary(primary.clinicalRationale, name, "D");
      return `${content.slice(0, start + START_MARKER.length)}\n${JSON.stringify(reasoning, null, 2)}\n${content.slice(end)}`;
    }
    return declassifyUnsupportedM03WesternPrimary(content, clinicalContext);
  } catch {
    return content;
  }
}

function stripClinicalTransportPrefix(value: string): string {
  return value
    .split(/[；;]/)
    .map((part) => part
      .trim()
      .replace(/^(?:医生\/患者|医生记录|系统)[：:]\s*/, "")
      .replace(/^(?:基层接诊初始记录|本轮追问补充|问诊补充|四诊补充|症状补充|病情经过|主诉|现病史)[：:]\s*/, "")
      .trim())
    .filter(Boolean)
    .join("；");
}

function boundedClinicalFacts(values: string[], maxItems = 12, maxChars = 2_400): string[] {
  const result: string[] = [];
  let usedChars = 0;
  for (const value of values) {
    const fact = value.trim().slice(0, 600);
    if (!fact || result.length >= maxItems || usedChars + fact.length > maxChars) break;
    result.push(fact);
    usedChars += fact.length;
  }
  return result;
}

function looksLikeSerializedClinicalState(value: string): boolean {
  const trimmed = value.trim();
  return /^(?:\{|\[)/.test(trimmed) || /"(?:presentHistory|tcmDetail|chiefComplaint|symptoms|vitals)"\s*:/.test(trimmed);
}

function chiefComplaintFallbackDiagnosis(clinicalContext: string): { name: string; fact?: string } {
  // 无「主诉：」标签时取首个病历行，但跳过服务端加标签写入的字段行（年龄/舌脉/体征/病史）：
  // 接地语料首行是服务端补写的「患者年龄：N岁」，原先被当成主诉，主诊断落成「年龄：45岁症状」。
  const fact = clinicalContext.match(/(?:^|\n)主诉[：:]\s*([^\n]+)/)?.[1]?.trim() ||
    clinicalContext.split("\n").map((item) => item.trim()).find((item) =>
      Boolean(item) && !looksLikeSerializedClinicalState(item) && !SERVER_LABELED_GROUNDING_LINE.test(item));
  if (!fact) return { name: "症状性诊断，病因待临床鉴别" };
  const core = fact
    .split(/[，,；;]/)[0]
    .replace(/^(?:患者|反复|近来|近期|最近|近)/, "")
    .replace(/(?:约|已)?\d+(?:\.\d+)?\s*(?:分钟|小时|天|日|周|个月|月|年)(?:余|左右)?/g, "")
    .replace(/(?:这|近|有)?(?:半|一|二|两|三|四|五|六|七|八|九|十)+\s*(?:天|日|周|个月|月|年)(?:余|左右)?/g, "")
    .replace(/要求.*$/, "")
    .trim();
  return {
    name: core.length >= 2 && core.length <= 40 ? `${core}（病因待鉴别）` : "症状性诊断，病因待临床鉴别",
    fact,
  };
}

/**
 * 症状级标签表。**行序不是临床优先级**，只是作者书写顺序——因此不能用 find() 取首个命中。
 * 实测（2026-08-10）：`find` 让腹泻（第 2 行）压过头痛（第 11 行），
 * 「主诉：头痛3天，伴恶心、大便稀」的主诊断被算成「腹泻症状」。
 */
const GOVERNED_SYMPTOM_LABELS: ReadonlyArray<{ pattern: RegExp; label: string }> = [
    { pattern: /(?:反酸|烧心|烧灼感)/, label: "反酸烧心症状" },
    { pattern: /(?:腹泻|稀便|拉肚子|便溏|大便稀|稀水样|(?:吃|饭)[^，。；]{0,16}跑厕所)/, label: "腹泻症状" },
    { pattern: /(?:便秘|排便(?:困难|费劲|不畅)|大便[^，。；\n]{0,12}(?:解不出来|拉不出来|排不出来)|(?:三四|四五|五六|好几|\d+)\s*(?:天|日)[^，。；\n]{0,8}(?:一次|才(?:解|拉|排)|不上厕所)|大便干结|便干(?:成)?颗粒|干球状便)/, label: "便秘症状" },
    { pattern: /(?:(?:吃完饭|饭后|餐后)[^，。；]{0,20}(?:肚子|上腹|胃|脸)?[^，。；]{0,8}胀|(?:上腹|胃脸|肚子上边)胀)/, label: "餐后上腹胀症状" },
    { pattern: /(?:腹胀|肚子[^，。；]{0,8}胀|胃胀|脸胀)/, label: "腹胀症状" },
    { pattern: /(?:腹痛|肚子[^，。；]{0,6}痛|胃痛|上腹痛)/, label: "腹痛症状" },
    { pattern: /咳[嗽嘈]?[^\n。；]{0,20}痰|痰[^\n。；]{0,20}咳/, label: "咳嗽咳痰症状" },
    { pattern: /咳/, label: "咳嗽症状" },
    { pattern: /(?:呼呼响|喘鸣|哮鸣|喘|夜间憋醒|晚上[^。；\n]{0,12}憋醒)/, label: "喘息症状" },
    { pattern: /(?:气短|气促|呼吸困难|憋气)/, label: "气短症状" },
    { pattern: /(?:头痛|脑袋疼|头部[^，。；]{0,8}痛)/, label: "头痛症状" },
    { pattern: /(?:头晕|眩晕|天旋地转)/, label: "头晕症状" },
    { pattern: /(?:心悸|心慌|心跳[^，。；]{0,8}(?:快|乱|不齐))/, label: "心悸症状" },
    { pattern: /(?:失眠|入睡困难|睡不好|多梦易醒|夜醒)/, label: "睡眠障碍症状" },
    { pattern: /(?:颈痛|脖子[^，。；]{0,8}(?:痛|酸|僵))/, label: "颈部疼痛症状" },
    { pattern: /(?:膝痛|膝盖[^，。；]{0,8}痛)/, label: "膝关节疼痛症状" },
    { pattern: /(?:乏力|疲乏|没劲|容易累)/, label: "乏力症状" },
  ];

/**
 * 裸症状词集合：标签剥掉「症状/待查」后**恰好**等于其中之一，才算症状级工作诊断。
 *
 * 原判据是后缀正则 /(?:…|头痛|眩晕|…)(?:待查)?$/，只看末两字，于是
 * 「偏头痛」（ICD G43，疾病实体）、「紧张型头痛」（G44.2）、
 * 「良性阵发性位置性眩晕」（BPPV，Dix-Hallpike 阳性摆在病历里）全被判成症状级并改名。
 * 改为「整名恰好是裸症状词」：方向上偏向**保留模型写的名字**——
 * 模型给出的是具体病种时不再被降级，只有它确实只写了一个裸症状词时才进入规范化。
 */
const BARE_SYMPTOM_LABELS: ReadonlySet<string> = new Set([
  "症状", "不适", "咳嗽", "咳痰", "喘息", "喘鸣", "气短", "气促", "呼吸困难",
  "反酸", "烧心", "腹泻", "便秘", "腹胀", "腹痛", "头痛", "头晕", "眩晕",
  "心悸", "失眠", "睡眠障碍", "颈部疼痛", "膝关节疼痛", "乏力",
]);

/** 标签剥掉不确定性后缀后的裸名；用于判定「这是不是只写了一个症状词」。 */
function bareDiagnosisLabel(value: string): string {
  return value.trim().replace(/(?:待查|待明确|待鉴别|（病因待查）|\(病因待查\))$/, "").replace(/症状$/, "").trim();
}

/** 症状词尾缀（原判据，保留）：标签以某个受治理症状词收尾。 */
const SYMPTOM_WORD_SUFFIX = /(?:症状|不适|咳嗽|咳痰|喘息|喘鸣|气短|气促|呼吸困难|反酸|烧心|腹泻|便秘|腹胀|腹痛|头痛|头晕|眩晕|心悸|失眠|睡眠障碍|颈部疼痛|膝关节疼痛|乏力)(?:待查|待明确|待鉴别)?$/;
/** 不确定性标记：模型自己声明这还不是确诊。 */
const WORKING_LABEL_MARKER = /(?:症状|待查|待明确|待鉴别)$/;

/**
 * 「这个主诊断名是不是症状级工作诊断」。
 *
 * 复合判据，两条缺一不可：
 *  ① 以受治理症状词收尾（原判据，保留——「劳力性呼吸困难待查」在病历只记录喘息时
 *     应当被纠正为「喘息症状」，那是接地纠正，test:stage-contract 钉着它）；
 *  ② **且**带不确定性标记（症状/待查/待明确/待鉴别），或整名就是一个裸症状词。
 *
 * 加②是因为只用①会把疾病实体一并降级：实测「偏头痛」(ICD G43)、「紧张型头痛」(G44.2)、
 * 「良性阵发性位置性眩晕」(BPPV，Dix-Hallpike 阳性摆在病历里) 全被改成「头痛症状/头晕症状」，
 * 原标签还凭空消失。它们都没有不确定性标记——模型给的是确诊名，不该被当成待查症状。
 */
function isSymptomLevelWorkingLabel(value: string): boolean {
  const trimmed = value.trim();
  if (!SYMPTOM_WORD_SUFFIX.test(trimmed)) return false;
  if (WORKING_LABEL_MARKER.test(trimmed)) return true;
  const bare = bareDiagnosisLabel(trimmed);
  return bare.length > 0 && BARE_SYMPTOM_LABELS.has(bare);
}

/**
 * 主诉里占主导的那个症状。
 *
 * 按**在主诉文本里出现的位置**取最靠前的一个，并且忽略「伴/兼/并/同时/合并/另有」之后的段落——
 * 中文病历用这些词明确标记兼症（「反复腹胀2年，伴大便稀溏」里大便稀溏是兼症）。
 * 原实现按表行序 find()，与病历里谁是主症完全无关。
 */
function symptomLevelWesternName(fact: string | undefined, fallback: string): string {
  if (!fact) return fallback;
  const governedSymptomLabels = GOVERNED_SYMPTOM_LABELS;
  // 先只在「兼症标记」之前的主段里找主症；主段找不到再退回全文。
  const primarySegment = fact.split(/(?:伴(?:有|随)?|兼(?:有|见)?|并(?:有|见)?|同时|合并|另有)/)[0] || fact;
  const pickEarliest = (text: string) => {
    let best: { label: string; index: number } | undefined;
    for (const item of governedSymptomLabels) {
      const match = text.match(item.pattern);
      const index = match?.index;
      if (index == null) continue;
      if (!best || index < best.index) best = { label: item.label, index };
    }
    return best?.label;
  };
  return pickEarliest(primarySegment) || pickEarliest(fact) || fallback;
}


function documentedMaterialFacts(clinicalContext: string): string[] {
  return clinicalContext
    .split(/[\n。；;]+/)
    .map(stripClinicalTransportPrefix)
    .filter((item) => item.length >= 4 && item.length <= 100)
    .filter((item) =>
      /(?:病情稳定|恢复平稳|逐渐改善|逐步恢复|无新发|未再发|无再发|无加重|持续加重|明显加重)/.test(item) ||
      /(?:SpO2|血氧|HbA1c|糖化血红蛋白|eGFR|血压|BP|体温|心率|脉搏|呼吸)\s*[:：]?\s*\d/i.test(item)
    )
    .slice(0, 2);
}

function documentedSymptomFieldFacts(clinicalContext: string): string[] {
  const facts: string[] = [];
  const unlabeledCurrentSymptom = /(?:疼|痛|酸|胀|麻|无力|乏力|晕|咳|痰|喘|气短|气促|呼吸|憋|心悸|心慌|恶心|呕吐|反酸|烧心|腹泻|稀便|便秘|排便|失眠|睡不|早醒|发热|发烧|出汗|皮疹|瘙痒|红肿|流血|出血|加重|增多|减少|反复|发作)/;
  const add = (value: unknown) => {
    if (typeof value !== "string") return;
    const source = stripClinicalTransportPrefix(value);
    if (source.length < 4 || source.length > 500 || /^(?:无|不详|未知|未提供|未记录|待补充)$/.test(source)) return;
    // Preserve exact source substrings while removing negative/uncertain clauses. The normalized
    // `affirmedClinicalText` result is suitable for matching but not for a verbatim evidence field:
    // NFKC changes Chinese punctuation and can join adjacent facts into text that never occurred in
    // the chart. Keep every affirmed hard-clause group so a later branch-changing symptom is not
    // lost merely because it appeared late in the same HIS field.
    for (const affirmed of affirmedClinicalSourceClauses(source)) {
      if (
        source.includes(affirmed) &&
        clinicalContext.includes(affirmed) &&
        !isNondiscriminatingWesternSupportingFact(affirmed) &&
        !facts.includes(affirmed)
      ) facts.push(affirmed);
    }
  };
  for (const line of clinicalContext.split("\n").map((item) => item.trim()).filter(Boolean)) {
    if (line.startsWith("{") && line.endsWith("}")) {
      try {
        const parsed = JSON.parse(line) as Record<string, unknown>;
        for (const [key, value] of Object.entries(parsed)) {
          // Serialized HIS snapshots may also contain names, demographics, lineage preferences and
          // tongue/pulse fields. Only fields that can carry western history/symptoms are eligible;
          // all others remain available elsewhere in the clinical context but never become western
          // diagnosis evidence.
          if (!/^(?:zhushu|chiefComplaint|xianbingshi|presentHistory|tcmDetail|symptoms|extraText|fuzhuJiancha|auxiliaryExamination)$/i.test(key)) continue;
          add(value);
        }
        continue;
      } catch {
        // A non-JSON line can still be an HIS field below.
      }
    }
    const labeled = line.match(/^(?:现病史|问诊补充|四诊补充|症状补充|病情经过)[：:]\s*(.+)$/)?.[1];
    if (labeled) {
      add(labeled);
      continue;
    }
    // Compatibility/HIS callers may send a plain current-history sentence without a field label.
    // Copy only symptom/trajectory-bearing lines; history, tongue/pulse, medication, allergy and
    // vital labels remain excluded, and add() still enforces affirmed polarity plus the western
    // nondiscriminating-fact guard. This prevents a late branch-changing symptom from disappearing
    // merely because its transport omitted “现病史：”.
    if (!/^(?:主诉|舌象|舌质|舌苔|脉象|面象|生命体征|既往史|个人史|家族史|婚育史|月经史|孕产史|用药史|过敏史|药物过敏史)[：:]/.test(line) && unlabeledCurrentSymptom.test(line)) {
      add(line);
    }
  }
  return boundedClinicalFacts(facts, 8, 2_400);
}

function documentedObjectiveFacts(clinicalContext: string): string[] {
  const patterns = [
    /(?:SpO2|血氧|氧饱和度)\s*[:：]?\s*\d{2,3}\s*%?/gi,
    /(?:HbA1c|糖化血红蛋白)\s*[:：]?\s*\d+(?:\.\d+)?\s*%?/gi,
    /eGFR\s*[:：]?\s*\d+(?:\.\d+)?(?:\s*mL\/min(?:\/1\.73m2)?)?/gi,
    /(?:BP|血压)\s*[:：]?\s*\d{2,3}\s*\/\s*\d{2,3}\s*(?:mmHg)?/gi,
    /(?:T|体温)\s*[:：]?\s*\d{2}(?:\.\d)?\s*(?:℃|°C|度)?/gi,
  ];
  return [...new Set(patterns.flatMap((pattern) => Array.from(clinicalContext.matchAll(pattern), (match) => match[0].trim())))].slice(0, 3);
}

function documentedExclusionFacts(clinicalContext: string): string[] {
  const values = clinicalContext.split("\n").flatMap((line) => {
    const trimmed = line.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
      try {
        const parsed = JSON.parse(trimmed) as Record<string, unknown>;
        return Object.values(parsed).filter((value): value is string => typeof value === "string");
      } catch {
        return [trimmed];
      }
    }
    return [trimmed];
  });
  return values
    .flatMap((value) => value.split(/[；;。]+/))
    .map((value) => value.trim())
    .filter((value) => value.length >= 3 && value.length <= 120)
    // 「句内出现否认/无」不是否定判据：裸「无」会命中「肢体无力」里的「无」，混合极性句
    // （「否认腹痛，呕血1次」）也会整条被当排除依据。改用极性层的整条否定判据（一处）。
    .filter((value) => isWhollyNegatedClinicalFact(value))
    .filter((value) => /外伤|红肿热|锁膝|肢体麻木|肢体无力|胸痛|气促|喘憋|咯血|呕血|黑便|发热|晕厥|意识改变/.test(value))
    .slice(0, 1)
    .map(stripClinicalTransportPrefix);
}

/**
 * Canonicalize symptom-level Western working diagnoses against the documented dominant complaint.
 * Disease labels remain model/reviewer decisions, but a provider must not relabel charted wheeze as
 * dyspnea (or vice versa) merely because both occur in the same respiratory differential. This
 * bounded terminology transform only applies to labels that are already explicitly symptom-level;
 * the independently reviewed disease differential remains untouched.
 */
export function normalizeDiagnoseConfidenceAndLabels(content: string, clinicalContext: string): string {
  return observeTextRewrite({ ...DELIVERY_REWRITE_RULES.surface, ruleId: "surface.normalizeDiagnoseConfidenceAndLabels" }, content, () => {
  if (!rewriteAllowed("vs.diagnoseLabels")) return content;
  const start = content.indexOf(START_MARKER);
  const end = start >= 0 ? content.indexOf(END_MARKER, start + START_MARKER.length) : -1;
  if (start < 0 || end < 0) return content;
  try {
    const reasoning = JSON.parse(content.slice(start + START_MARKER.length, end).trim()) as Record<string, unknown>;
    if (reasoning.stage !== "diagnose") return content;
    const western = recordValue(reasoning.westernDiagnosis);
    const primary = recordValue(western?.primary);
    if (!primary || typeof primary.name !== "string") return content;
    let normalized = primary.name.trim().replace(/待因$/, "（病因待查）");
    // 症状级工作诊断的规范化。三条边界都是 2026-08-10 实测缺陷的直接产物：
    //
    // ① 只在标签**整名恰好是裸症状词**时才进来（见 isBareSymptomLevelLabel）。
    //    原判据是后缀正则，把「偏头痛」(G43)、「紧张型头痛」(G44.2)、
    //    「良性阵发性位置性眩晕」(BPPV) 这些疾病实体一并降级成症状。
    // ② 模型写的症状词**已经出现在主诉里**时，不改。它已经对了，没有可规范化的东西。
    //    原实现无条件重算，实测「头痛症状」+「主诉：头痛3天，伴恶心、大便稀」→「腹泻症状」，
    //    而 supportingFacts 仍是「头痛3天」——医生看到一张自相矛盾的诊断卡，
    //    错名还会带 ICD 编码进 HIS。且 prepare 每轮修复都重跑，模型改回去也会被再改一次，赢不了。
    // ③ 真的改名时，原标签必须进鉴别并写明理由——合法的降级通路
    //    （declassifyUnsupportedM03WesternPrimary）就是这么做的，这里原本什么都不留。
    // 模型写「慢性腹泻待查」这样带病程限定的不算裸症状，不按主诉第一个症状改（第三十五轮 W20 成了「腹痛待查」）。
    // 「X待查」是规范写法（《病历书写基本规范》第十八条）。写的就是主诉那个主症、只是说法不同（「眩晕待查」对主诉头晕、「头晕乏力待查」）时留模型的写法：
    // 换成「头晕症状」以后后面还要改回「待查」，乏力丢了，还往鉴别里塞一条自相矛盾的原名（第一一四轮，真实病历 66 份，盲评 5:0）。
    // 说的不是主诉主症（便秘来诊写成「腹胀待查」、喘息写成「呼吸困难待查」）照旧按主诉主症改。
    const pendingSymptom = normalized.match(/^(.+?)(?:病因)?待查$/u)?.[1];
    if (!isAmbiguousM03WesternPrimaryLabel(normalized) && isSymptomLevelWorkingLabel(normalized) && !/^(?:慢性|急性|反复)/u.test(normalized)) {
      const fallback = chiefComplaintFallbackDiagnosis(clinicalContext);
      // 只按**主诉主症**规范化。「被主诉提到过」不等于「是主症」——
      // 「大便老解不出来，四五天一次，肚子还胀」里腹胀是兼症，主症是便秘，
      // test:stage-contract 钉着这一条。判据全部落在 symptomLevelWesternName 的语序取值里。
      const ownSymptom = pendingSymptom ? symptomLevelWesternName(pendingSymptom, "") : "";
      const sameSymptom = pendingSymptom !== undefined && !rewriteAllowed("vs.pendingSymptomLabel") &&
        symptomLevelWesternName(fallback.fact, ownSymptom) === ownSymptom;
      const rewritten = sameSymptom ? normalized : symptomLevelWesternName(fallback.fact, normalized);
      if (rewritten !== normalized) {
        const differentials = Array.isArray(western?.differentials) ? western.differentials : [];
        // 原标签不得凭空消失：进鉴别、写理由，与合法降级通路（declassifyUnsupportedM03WesternPrimary）同口径。
        differentials.unshift({
          name: normalized,
          reason: `模型给出的症状级主诊断「${normalized}」与本次主诉的主症不一致，已按主诉主症规范为「${rewritten}」；原标签保留在鉴别中供医生复核。`,
        });
        if (western) western.differentials = differentials;
      }
      normalized = rewritten;
    }
    if (normalized === primary.name) return content;
    primary.name = normalized;
    return `${content.slice(0, start + START_MARKER.length)}\n${JSON.stringify(reasoning, null, 2)}\n${content.slice(end)}`;
  } catch {
    return content;
  }

  });
}

/**
 * Customer-output scrubbers are allowed to redact unsupported prose, but they must never mutate a
 * patient fact that already passed the M03 grounding contract. Restore only the grounded chain from
 * the accepted server copy; all other transformed fields (including evidence redaction) stay intact.
 */
export function restoreValidatedM03Chain(content: string, acceptedContent: string, allows?: (reasoning: Record<string, unknown>) => boolean): string {
  if (!rewriteAllowed("vs.restoreChain")) return content;
  const parse = (value: string): { start: number; end: number; reasoning: Record<string, unknown> } | null => {
    const start = value.indexOf(START_MARKER);
    const end = start >= 0 ? value.indexOf(END_MARKER, start + START_MARKER.length) : -1;
    if (start < 0 || end < 0) return null;
    try {
      const reasoning = JSON.parse(value.slice(start + START_MARKER.length, end).trim()) as Record<string, unknown>;
      return reasoning.stage === "diagnose" ? { start, end, reasoning } : null;
    } catch {
      return null;
    }
  };
  const transformed = parse(content);
  const accepted = parse(acceptedContent);
  if (!transformed || !accepted) return content;
  const acceptedPathogenesis = recordValue(accepted.reasoning.pathogenesis);
  const transformedPathogenesis = recordValue(transformed.reasoning.pathogenesis);
  if (!acceptedPathogenesis || !transformedPathogenesis || !Array.isArray(acceptedPathogenesis.chain)) return content;
  transformedPathogenesis.chain = JSON.parse(JSON.stringify(acceptedPathogenesis.chain));
  if (allows && !allows(transformed.reasoning)) return content;
  return `${content.slice(0, transformed.start + START_MARKER.length)}\n${JSON.stringify(transformed.reasoning, null, 2)}\n${content.slice(transformed.end)}`;
}


export function visibleNatureItemList(items: unknown): string {
  return Array.isArray(items) ? joinClinicalClauses(items.map(markdownCell).filter(isDisplayableClinicalText), "、") : "";
}

/**
 * 多行**段落**（非表格单元格）的渲染口。
 *
 * 甲方评测(2026-08-04) 7.1「方解格式不正确」的直接根因：方义解析本身是一段合法的 Markdown
 * 列表（`buildFormulaAnalysis` 用 `\n` 分行），却被 markdownCell 渲染——而 markdownCell 的
 * 职责是**表格单元格**，它把 `[|\r\n]+` 一律压成空格（换行会撑破表格）。于是整段列表在医生
 * 页面上塌成一行「… - **黄芪**（君）：… - **当归**（君）：…」，看起来像格式坏了，其实是
 * 用错了渲染口。段落只需要转义竖线，换行必须原样保留。
 */
function markdownBlock(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(/\r\n?/g, "\n").replace(/\|/g, "\\|").trim();
}

// markdownCell 对非字符串一律返回空串——decoction.dosesPerDay 这类**数字**字段直接经它渲染
// 会产出「每日  剂 / 每日分  次服」空白模板（甲方生产实测的服法残片一类；下游 re-render
// 会绕过 outputTransform 清洗层，必须在渲染源头就不产生空位）。
function markdownNumberCell(value: unknown): string {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return markdownCell(value);
}

function canonicalHerbTable(candidate: Record<string, unknown>): string {
  const herbs = Array.isArray(candidate.herbs) ? candidate.herbs : [];
  if (herbs.length === 0) return "";
  // 「对应病机」列走统一的去重呈现：同一段病机在本表里只完整写一次，其余行指向首次出现。
  // 服务端 Markdown 与客户端表格共用 formulaTargetPathogenesisCells，两条渲染路径不再各写一套。
  const targetCells = formulaTargetPathogenesisCells(
    herbs.map((rawHerb) => (rawHerb && typeof rawHerb === "object" && !Array.isArray(rawHerb)
      ? (rawHerb as Record<string, unknown>).targetPathogenesis
      : "")),
  );
  const rows = herbs.map((rawHerb, index) => {
    const herb = rawHerb && typeof rawHerb === "object" && !Array.isArray(rawHerb)
      ? rawHerb as Record<string, unknown>
      : {};
    const processing = joinClinicalClauses([markdownCell(herb.processing), markdownCell(herb.decoctionRequirement)], "；") || "饮片";
    return `| ${index + 1} | ${markdownCell(herb.name)} | ${processing} | ${markdownCell(herb.dose)} | ${markdownCell(herb.role)} | ${markdownCell(herb.prescriptionRole)} | ${markdownCell(targetCells[index])} |`;
  });
  return [
    "| 序号 | 药名 | 炮制/煎服要求 | 剂量 | 君臣佐使 | 处方角色 | 对应病机/证候/症状 |",
    "|---|---|---|---|---|---|---|",
    ...rows,
  ].join("\n");
}


function recordList(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(recordValue).filter((item): item is Record<string, unknown> => Boolean(item)) : [];
}

// ─── 国标证候名双显（甲方评测 2026-08-04） ──────────────────────────────────
//
// 系统写的是脏腑病机式证候名（「外感风寒」「痰热扰神证」「湿热蕴脾证」），教材与甲方核对用的
// 是 GB/T 16751.2-2021 收录的规范证候名（「风寒外袭证」「痰火扰神证」「湿热困脾证」）。二者
// 临床等价，但按国标逐字对表就会被判为不规范。因此在医生可见的 M03 结论里**并列**显示国标名。
//
// 映射只允许来自受控词表（src/data/tcm-syndrome-lexicon.json 的 canonical/aliases），复用两条
// **既有**通路，不新增第二套映射机制、更不写证候关键词表：
//  1) clinical-governance-tables.resolveNationalStandardTcmSyndromeTerm —— 确定性 canonical/alias
//     命中，覆盖「本身就是国标条目别名」的写法（占多数）；
//  2) terminologyMappings —— controlled-semantic-normalization 的闭集共识映射轨迹，
//     覆盖词表里查不到的复合写法（「外感风寒，兼夹食积」）。这是既有载荷字段，此处只读不写。
// 先确定性、后模型轨迹：确定性命中更强，且能就地拦截模型对同一串给出的其它写法。
//
// 三条硬约束：输入本身已是国标规范名（仅「证/型」后缀差异）时不显示括号（无信息量）；
// 两条通路都落空时不显示括号（绝不臆造）；轨迹里的 canonical 必须逐字命中国标词表条目、
// 且 candidateId 与该条目 id 一致，否则丢弃。
function nationalStandardSyndromeName(
  reasoning: Record<string, unknown>,
  fieldPath: string,
  syndromeText: unknown,
): string {
  const syndrome = typeof syndromeText === "string" ? syndromeText.trim() : "";
  if (!syndrome) return "";
  const direct = resolveNationalStandardTcmSyndromeTerm(syndrome);
  // 判据是「国标原文与所存文本**是否不同**」，不是「命中方式是不是别名」（甲方 2026-08-05 R2）。
  //
  // 原来按 matchKind 判：alias 命中才显示国标名，canonical 命中一律返回空串。
  // 但 canonical 是**去后缀**规范名，与国标原文本就不同——「湿热困脾」vs 国标「湿热困脾证」。
  // 于是出现反直觉结果：医生点确认把证候归一到 canonical 之后，
  // 「（国标对应：湿热困脾证）」这个括注反而消失了，医生做了正确动作却看到更不规范的名字。
  // 改按文本差异判：别名命中照常显示；canonical 命中但缺「证」后缀时同样显示；
  // 所存文本已经逐字等于国标原文时才静默（此时再显示就是重复）。
  if (direct) return direct.standardTerm !== syndrome ? direct.standardTerm : "";
  for (const raw of Array.isArray(reasoning.terminologyMappings) ? reasoning.terminologyMappings : []) {
    const item = recordValue(raw);
    if (!item || item.namespace !== "tcm_syndrome" || item.fieldPath !== fieldPath) continue;
    if (typeof item.originalText !== "string" || item.originalText.trim() !== syndrome) continue;
    const governed = resolveNationalStandardTcmSyndromeTerm(item.canonical);
    if (governed?.matchKind === "canonical" && governed.id === item.candidateId) return governed.standardTerm;
  }
  return "";
}

function syndromeLabelWithNationalStandard(
  reasoning: Record<string, unknown>,
  fieldPath: string,
  syndromeText: unknown,
): string {
  const label = markdownCell(syndromeText);
  if (!label) return label;
  const standard = markdownCell(nationalStandardSyndromeName(reasoning, fieldPath, syndromeText));
  return standard ? `${label}（国标对应：${standard}）` : label;
}

/**
 * 指南/文献依据：只取**证据层真检索到**的条目。
 *
 * 甲方示例里写着《内科学》第10版、《中国成人社区获得性呼吸道感染诊治指南(2024)》这类引用。
 * 本项目铁律是「引用必须有 KB/证据条目背书」，所以这里不允许模型自己写：
 * 只有 evidence.evidenceLevel 表明来自外部证据（非 model_inference / 非病例内推理）时，
 * 才把 evidence.source 作为引用印出来。检索不到就一条不印——
 * 宁可少一栏，也不让一条编造的指南名出现在医生面前。
 */
function governedGuidelineReferences(primary: Record<string, unknown> | null | undefined): string[] {
  // 首选**服务端按 evidenceId 反查渲染**的结构化引用（甲方 2026-08-10 ⑩）。
  //
  // 归档量化（1531 个 json、2280 条 evidence）：model_inference 2177 条 = 95.5%，
  // source 全部是提示词模板里那句「病例内推理」——而下面第一个被排除的就是 model_inference、
  // 第二个正则第一个词就是「病例内推理」。模板在教模型填一个呈现层保证会丢掉的值，
  // 于是 grep「指南/文献依据」→ 0 个文件，这一栏自诞生起产出过 0 条。
  //
  // 结构化引用里的题名/机构/年份/URL 全部来自本轮真检索到的条目字段（见
  // cdss-evidence-context.resolveGovernedGuidelineReferences），模型只能写一句 appliesTo，
  // 因此这里可以直接印，不需要再过一遍反伪造白名单。
  const structured = recordList(primary?.guidelineReferences)
    .map((item) => {
      if (!markdownCell(item.citation)) return "";
      // 文字与地址由 clinical-fact-source 的共享投影产出（页面用的是同一处）；
      // 这一侧仍拼成一行纯文本，输出与此前逐字相同。
      const display = guidelineReferenceDisplay(item);
      return `${display.text}${display.href ? ` ${display.href}` : ""}`;
    })
    .filter(Boolean);
  if (structured.length > 0) return structured;
  const evidence = recordValue(primary?.evidence);
  const level = markdownCell(evidence?.evidenceLevel);
  const source = markdownCell(evidence?.source);
  if (!source) return [];
  if (!level || level === "model_inference" || level === "insufficient") return [];
  if (/^(?:病例内推理|无|暂无|未提供|未检索|待检索|内部证据缺口)$/.test(source)) return [];
  return [source];
}

function structuredCitationTexts(value: unknown): string[] {
  return recordList(value).flatMap((item) => {
    const display = guidelineReferenceDisplay(item);
    return display.text ? [`${display.text}${display.href ? ` ${display.href}` : ""}`] : [];
  });
}

/**
 * 鉴别条目的**受治理出处**。只在该证候/病名能解析到国标条目时才给出，
 * 解析不到就返回空——引用必须有条目背书，宁可不印，也不让一条编造的书名出现。
 */
function governedTermSourceLabel(name: string): string {
  const standard = resolveNationalStandardTcmSyndromeTerm(name);
  return standard ? "GB/T 16751.2-2021 中医临床诊疗术语·证候部分" : "";
}

/**
 * 一条中医鉴别怎么写给医生看（甲方 2026-08-10 示例格式）。
 *
 * 医生读鉴别要按顺序拿到三件事：这个证候/病名**通常长什么样** → **本例哪一点对不上**
 * → 需要做什么才能确认。原实现只有中间那一件，读者不知道拿什么在跟本例比。
 * 出处只印**受治理**的来源（国标 GB/T 16751.2-2021 等），取不到就不印——
 * 引用必须有条目背书，不让模型自己写《中医内科学》第10版。
 */
function differentialLine(name: string, item: Record<string, unknown>): string {
  const typical = markdownCell(item.typicalManifestation);
  const source = governedTermSourceLabel(name);
  return `- **${name}**：${clinicalSentence([
    typical ? `常见：${typical}` : "",
    markdownCell(item.reason),
    markdownCell(item.distinguishingPoints) ? `本例区分要点：${markdownCell(item.distinguishingPoints)}` : "",
    // 模型把空值写成字符串「null」（2026-10-17 留出例 S132：「建议核实：null」）。
    markdownCell(item.nextCheck) && !/^(?:null|undefined|无)$/i.test(markdownCell(item.nextCheck)) ? `建议核实：${markdownCell(item.nextCheck)}` : "",
    source ? `依据：${source}` : "",
  ], "；")}`;
}

/**
 * 与该病机同源的症状组事实，作为证候依据排序的备选池。
 * 判据与客户端卡片同源（clinicalEvidenceFingerprint 双向包含），不新增任何事实。
 */
function symptomClusterFacts(pathogenesis: Record<string, unknown> | null | undefined, nodePathogenesis: string): string[] {
  if (!nodePathogenesis) return [];
  const target = clinicalEvidenceFingerprint(nodePathogenesis);
  return recordList(pathogenesis?.symptomClusters)
    .filter((cluster) => {
      const mechanism = clinicalEvidenceFingerprint(markdownCell(cluster.mechanism));
      return Boolean(mechanism) && Boolean(target) && (mechanism.includes(target) || target.includes(mechanism));
    })
    .flatMap((cluster) => (Array.isArray(cluster.symptoms) ? cluster.symptoms : []))
    .filter((item): item is string => typeof item === "string" && Boolean(item.trim()));
}

/** 病历接地正文的首行即主诉（trustedInputText 以 chiefComplaint 开头）。取不到就空串，排序照常工作。 */
function groundedChiefComplaint(clinicalContext: string): string {
  return clinicalContext.split("\n").map((line) => line.trim()).find(Boolean) || "";
}

function visibleDiagnoseFromReasoning(reasoning: Record<string, unknown>, clinicalContext = "", caseState: unknown = null): string {
  const overview = recordValue(reasoning.overview);
  const westernDiagnosis = recordValue(reasoning.westernDiagnosis);
  const westernPrimary = recordValue(westernDiagnosis?.primary);
  const pathogenesis = recordValue(reasoning.pathogenesis);
  const therapy = recordValue(reasoning.therapy);
  const caseRelationship = recordValue(pathogenesis?.caseRelationship);
  const chain = recordList(pathogenesis?.chain).filter((node) =>
    isDisplayableClinicalText(markdownCell(node.patientFact)) &&
    isDisplayableClinicalText(markdownCell(node.syndromeEvidence)) &&
    isDisplayableClinicalText(markdownCell(node.pathogenesis)) &&
    isDisplayableClinicalText(markdownCell(node.therapyDirection))
  );
  const uncertainties = recordList(pathogenesis?.uncertainties);
  const subTherapies = recordList(therapy?.subTherapies);
  const westernHeading = `## ${clinicalOutputLabel("M03-western", "西医诊断倾向")}`;
  const overviewHeading = `## ${clinicalOutputLabel("M03-overview", "中医诊断概览")}`;
  const pathogenesisHeading = `## ${clinicalOutputLabel("M03-pathogenesis", "病机拆解")}`;
  const methodDisplay = treatmentMethodDisplay(markdownCell(therapy?.overallMethod) || markdownCell(overview?.overallTherapy),
    markdownCell(overview?.tcmDiseaseName), markdownCell(overview?.primarySyndrome));
  const therapyHeading = `## ${clinicalOutputLabel("M03-therapy", "治则治法")}`;
  const lines = [
    "# 中医辅助诊疗报告",
    "",
    westernHeading,
    `**诊断倾向**：${markdownCell(westernPrimary?.name)}`,
  ];
  // 甲方评测(2026-08-04) 1.1.1：诊断依据分「支持/排除/待查」三类并标注事实来源。
  // 三类都是对已签名载荷既有字段的重新归类（见 clinical-fact-source.ts），不新增任何推断；
  // 来源取自受治理必填字段矩阵的字段名，标不出来源的条目照常呈现。
  // 两路来源合并，医生页面与本出口从此同源（2026-08-12 线上实测）。
  //
  // 只读接地正文是不够的：HIS 直传时 trustedInputText 把 hisRecord.fields 的值**不带标题**
  // 拼进正文（diagnosis-safety.ts:172），无标题的行只能落到「现病史」兜底，于是既往史与
  // 生命体征被印成「（来源：现病史）」并因此被分进「症状依据」。
  // 病例状态那一路直接读受治理字段路径，是**读出来的**归属；正文那一路留作兜底。
  // 谁优先不在这里判——统一交给 resolveClinicalFactSource（labeled 压过 guessed）。
  const evidenceSources = [
    ...clinicalFactSourcesFromCaseState(caseState),
    ...clinicalFactSourcesFromContext(clinicalContext),
  ];
  const evidence = classifyWesternDiagnosticEvidence(westernPrimary, evidenceSources);
  // 「支持依据」不得沦为病历原文的复印件(2026-08-05)。
  //
  // 甲方实测:该栏输出「大便时溏时泻，迁延反复，稍进油腻食物，则大便次数明显增加，食少，
  // 食后脘闷不舒，面」——一整句现病史原文,而且**在「面色萎黄」中间被截断**,末尾孤零零一个
  // 「面」字。字段本意是「逐项列事实」,实际成了整段病历的复印件,医生读到的不是诊断依据。
  //
  // 三条确定性清理,只改呈现形态,不改变任何结论、不新增推断:
  //  1) 截断残片:末尾分句短于 3 字且整条不以句末标点收尾 ⇒ 该残片是截断产物,去掉;
  //  2) 逐项拆分:一条里裹着多个并列事实时按分句拆开,恢复「逐项」的本意。因果句
  //     (「稍进油腻食物，则大便次数明显增加」)由「则/故/因此」判定并整句保留,不拆散;
  //  3) 舌脉出栏:舌象脉象不构成**西医**诊断依据,它们在中医辨证栏有完整呈现。
  //     留在西医卡里既占篇幅又误导——读者会以为舌淡在支持「腹泻，病因待查」。
  const trimTruncatedTail = (value: string): string => {
    const text = value.trim();
    if (/[。；;！!？?…]$/.test(text)) return text;
    const cut = text.lastIndexOf("，");
    if (cut < 0) return text;
    return text.length - cut - 1 < 3 ? text.slice(0, cut) : text;
  };
  const TONGUE_PULSE_ONLY = /^(?:舌|苔|脉)[^，,；;]*$/;
  const splitEnumeratedFacts = (value: string): string[] => {
    const text = trimTruncatedTail(value);
    if (!text) return [];
    // 逗号少于 2 个的短句不拆:那本来就是一条事实。
    if ((text.match(/[，,]/g) || []).length < 2) return [text];
    const parts: string[] = [];
    let buffer = "";
    for (const clause of text.split(/[，,]/).map((item) => item.trim()).filter(Boolean)) {
      // 因果/转折后件必须与前件合并,否则「则大便次数明显增加」会独立成条,读不懂。
      if (buffer && /^(?:则|故|因此|遂|即|便|以致|从而|并|伴|兼)/.test(clause)) {
        buffer = `${buffer}，${clause}`;
        continue;
      }
      if (buffer) parts.push(buffer);
      buffer = clause;
    }
    if (buffer) parts.push(buffer);
    return parts.filter((item) => item.length >= 3);
  };
  const evidenceLine = (label: string, values: readonly string[], withSource: boolean) => {
    const expanded = label === "指南/文献依据"
      ? values.map((value) => (typeof value === "string" ? trimTruncatedTail(value) : String(value)))
      : values.flatMap((value) => (typeof value === "string" ? splitEnumeratedFacts(value) : [String(value)]))
          .filter((item) => !TONGUE_PULSE_ONLY.test(item));
    const items = [...new Set(expanded)].map(markdownCell).filter(Boolean);
    if (items.length === 0) return;
    lines.push(`**${label}**：${joinClinicalClauses(
      items.map((item) => (withSource ? clinicalFactWithSource(item, evidenceSources) : item)), "；")}`);
  };
  // 依据分类呈现（甲方 2026-08-10）：删掉笼统的「支持依据」与「待查依据」，
  // 改成「有啥列啥」——症状依据 / 体征依据 / 检查依据 / 排除依据 / 指南依据。
  // 只有一类有内容时不写分类名，直接写「依据」（甲方示例三：上感只有一条依据）。
  // 指南依据只印**证据层真检索到**的条目：引用必须有 KB 条目背书是本项目铁律，
  // 检索不到就不出这一栏，不让模型自己写《内科学》第10版。
  // 候选诊断（甲方 2026-08-10「别就一个」）。第 1 条必须与主诊断一致，否则页面上会出现
  // 两个互相矛盾的「首选」——不一致时直接不呈现这一段，而不是把矛盾摆给医生。
  const westernCandidates = recordList(westernDiagnosis?.candidates)
    .filter((item) => isDisplayableClinicalText(markdownCell(item.name)));
  const primaryName = markdownCell(westernPrimary?.name);
  const candidatesUsable = westernCandidates.length > 1 && primaryName &&
    markdownCell(westernCandidates[0].name) === primaryName;
  const guidelineRefs = governedGuidelineReferences(westernPrimary);
  // 分组与标题走**与医生页面同一个**投影函数（2026-08-11）。此前这里手写一份、页面手写另一份，
  // 结果 0810 的分类改动只落到了这一侧，页面继续显示旧的「支持依据/待查依据」。
  const categorized = westernDiagnosticEvidenceGroups(evidence, guidelineRefs.map((text) => ({ text })))
    .filter((group) => !["症状依据", "体征依据", "依据"].includes(group.label));
  if (candidatesUsable) {
    lines.push(`**候选诊断（按可能性排序）**：${westernCandidates.map((item, index) => {
      const facts = (Array.isArray(item.keyEvidence) ? item.keyEvidence : [])
        .filter((fact): fact is string => typeof fact === "string" && Boolean(fact.trim()));
      const against = (Array.isArray(item.againstEvidence) ? item.againstEvidence : [])
        .filter((fact): fact is string => typeof fact === "string" && Boolean(fact.trim()));
      return clinicalSentence([
        `${index + 1}. ${markdownCell(item.name)}（可能性${markdownCell(item.likelihood) || "中"}）`,
        facts.length > 0 ? `支持：${facts.map(markdownCell).join("、")}` : "",
        against.length > 0 ? `不支持：${against.map(markdownCell).join("、")}` : "",
      ], "，").replace(/[。]$/, "");
    }).join("；")}`);
  }
  for (const group of categorized) evidenceLine(group.label, group.items.map((item) => item.text), group.withSource);
  const westernDifferentials = recordList(westernDiagnosis?.differentials)
    .filter((item) => isDisplayableClinicalText(markdownCell(item.name)));
  if (westernDifferentials.length > 0) {
    lines.push("", "### 西医鉴别诊断");
    for (const item of westernDifferentials) {
      lines.push(`- **${markdownCell(item.name)}**：${clinicalSentence([
        markdownCell(item.distinguishingPoints) ? `鉴别要点：${markdownCell(item.distinguishingPoints)}` : markdownCell(item.reason),
        markdownCell(item.nextCheck) ? `建议检查：${markdownCell(item.nextCheck)}` : "",
      ], "；")}`);
      const references = structuredCitationTexts(item.guidelineReferences);
      if (references.length > 0) lines.push(`  - **参考文献**：${references.join("；")}`);
    }
  }
  lines.push(
    "",
    overviewHeading,
    // 甲方评测(2026-08-04) 1.2.1「中医诊断卡只保留证候结论，病名与病史复述移除」：
    // 中医病名与它的归属推理一并移到下方「中医辨病鉴别」段（辨病是独立的一段判断，
    // 与证候结论不该挤在同一张卡里）。字段本身不变，签名载荷与 HIS 方案照常携带 tcmDiseaseName。
    ...(isDisplayableClinicalText(markdownCell(overview?.tcmDiseaseName))
      ? [`**辨病**：${markdownCell(overview?.tcmDiseaseName)}`]
      : []),
    // 标签名与对外接口文档逐字一致：国标引用是「循证依据」，「辨病依据 / 辨证依据」专指
    // tcmDiseaseRationale / tcmDiagnosticRationale（见下方两段）。此前两处标题正好交叉，
    // 甲方 2026-09-17/18 拿文档对页面时报「辨病依据、辨证依据对不上」。医生页面同口径。
    ...(structuredCitationTexts(overview?.tcmDiseaseReferences).length > 0
      ? [`**中医辨病循证依据**：${structuredCitationTexts(overview?.tcmDiseaseReferences).join("；")}`]
      : []),
    `**辨证**：${syndromeLabelWithNationalStandard(reasoning, "overview.primarySyndrome", overview?.primarySyndrome)}`,
    // bounded 也必须渲染边界（2026-09-13）。M03 保留式投影把「为什么还不能直接采纳」
    // 写在这里；只渲染 unresolved 会让医生看到一个没有任何限定的具体证候。
    ...((overview?.primarySyndromeResolution === "unresolved" || overview?.primarySyndromeResolution === "bounded") &&
      markdownCell(overview?.primarySyndromeResolutionReason)
      ? [`**辨证边界**：${markdownCell(overview.primarySyndromeResolutionReason)}`]
      : []),
    ...(structuredCitationTexts(overview?.tcmSyndromeReferences).length > 0
      ? [`**中医辨证循证依据**：${structuredCitationTexts(overview?.tcmSyndromeReferences).join("；")}`]
      : []),
    // 服务端把模型选的方名剥离进 deferredFormulaSelection 之后，必须告诉医生它被剥离了。
    //
    // 剥离本身是对的：方名锁定要求签名证候与该方在治理目录中有直接关系，关系不成立就不该锁。
    // 但此前这个字段写进签名信封后**三处都不渲染**（界面、可见摘要、HIS 全无），医生只看到
    // 「本例辨证组方」，完全不知道模型其实选了方、更不知道为什么没采纳。
    //
    // 实测一例：24 岁女性，恶寒重发热轻、无汗、脉浮紧、舌淡红苔薄白——教科书麻黄汤证。
    // 模型选的正是麻黄汤，服务端因「模型签名的是风寒束**表**证，而麻黄汤在目录里标的是
    // 风寒束**肺**证」判定关系不成立，剥离后显示自拟方。两个国标证候码相邻却互不关联，
    // 这属于术语治理层要补的关系；在补上之前，至少不能让医生连模型选过什么都看不到。
    ...deferredFormulaSelectionLines(overview),
    "",
    pathogenesisHeading,
    ...labeledLine("总体病机", markdownCell(overview?.overallPathogenesis)),
  );
  // 病机去重账本按**呈现顺序**登记：总体病机是本节标题句，先占位；后续四个病机字段命中即改短引用。
  const pathogenesisLedger = createPathogenesisNarrativeLedger();
  pathogenesisLedger.claim(overview?.overallPathogenesis);
/**
 * 被剥离的方名选择渲染成一行医生可读的说明。方名只从签名信封里逐字取出，不重新检索、不代选，
 * 措辞明确写成「未锁定、供医生判断」，避免被读成推荐。
 */
function deferredFormulaSelectionLines(overview: Record<string, unknown> | null | undefined): string[] {
  const deferred = recordValue(overview?.deferredFormulaSelection);
  if (!deferred) return [];
  const names = Array.isArray(deferred.names)
    ? deferred.names.filter((name): name is string => typeof name === "string" && Boolean(name.trim()))
    : [];
  if (names.length === 0) return [];
  return [`**未锁定经典方方向**：本次分析曾检索到 ${names.map(markdownCell).join("、")}，但该方与本例证候尚无可核验的直接对应关系，因此未予锁定为候选处方；仅供医生进行方证鉴别。`];
}

  // 甲方评测(2026-08-03)要求鉴别诊断给到病名级：辨病鉴别(相邻中医病名)在前、证候鉴别在后，
  // 两层分节呈现，标题不再笼统写「中医鉴别」。
  //
  // 2026-08-04 的 1.2.1 在此之上再分一层：概览卡只留证候结论，**辨病**（病名 + 归属推理）与
  // **辨证**（推理链）各自成段。此前辨证分析直接插在概览卡里，卡片因此同时载着结论、病名与
  // 一整段引用了主诉原文的推理——甲方读到的就是「诊断卡里又在复述病史」。分段之后，
  // 卡片回答「是什么证」，两个分段各自回答「为什么是这个病名/这个证型」，与客户端诊断卡同构。
  const tcmDiseaseName = markdownCell(overview?.tcmDiseaseName);
  const tcmDiseaseDifferentials = recordList(overview?.tcmDiseaseDifferentials);
  // 服务端结构化正文**始终**带病名：0805 需求3 要求诊断出三个（西医 / 中医辨病 / 中医辨证），
  // HIS 写回与导出链路读的就是这一份。医生屏幕上要不要显示是另一件事，由
  // TCM_DISEASE_NAME_VISIBLE_TO_CLINICIAN 在客户端两个出口统一决定（见该常量注释）。
  const showTcmDiseaseName = isDisplayableClinicalText(tcmDiseaseName);
  if (showTcmDiseaseName || tcmDiseaseDifferentials.length > 0) {
    const insertAt = lines.indexOf(pathogenesisHeading);
    lines.splice(insertAt, 0,
      "### 中医辨病",
      ...(showTcmDiseaseName ? [`**中医病名**：${tcmDiseaseName}`] : []),
      ...(isDisplayableClinicalText(markdownCell(overview?.tcmDiseaseRationale))
        ? [`**辨病依据**：${markdownCell(overview?.tcmDiseaseRationale)}`]
        : []),
      "",
    );
  }
  // 辨病鉴别缺席时必须说明,不能静默消失(2026-08-05)。
  //
  // 甲方反馈「中医的鉴别诊断依据应该是病的而不是证候的」。核对 20 例线上语料:辨病鉴别
  // 27 条**全部是病名**(泄泻↔痢疾、感冒↔咳嗽),一条证候都没混进来,分栏本身是对的。
  // 真正的问题是另一件事——3 例中医病名根本没成立,于是「中医辨病鉴别」整段静默消失,
  // 页面上只剩「中医证候鉴别」。医生看到的就是「鉴别诊断怎么全是证候」。
  // 缺席的原因必须写出来:是辨病未成立,不是把证候当成了病。
  if (tcmDiseaseDifferentials.length === 0 && recordList(overview?.tcmDifferentials).length > 0) {
    const insertAt = lines.indexOf(pathogenesisHeading);
    lines.splice(insertAt, 0,
      "### 中医辨病鉴别",
      isDisplayableClinicalText(markdownCell(overview?.tcmDiseaseName))
        ? "本例现有资料未形成需要区分的相邻中医病名，故未列辨病鉴别。"
        // 本分支以 tcmDifferentials 非空为前提，下方必有「证候取舍」段，指向它才恒成立。
        : "本例中医病名尚未成立，故不列辨病鉴别；证候层面的取舍见下方证候取舍。",
      "");
  }
  if (tcmDiseaseDifferentials.length > 0) {
    const insertAt = lines.indexOf(pathogenesisHeading);
    lines.splice(insertAt, 0,
      "### 中医辨病鉴别",
      ...tcmDiseaseDifferentials.map((item) => differentialLine(markdownCell(item.diseaseName), item)),
      "",
    );
  }
  if (isDisplayableClinicalText(markdownCell(overview?.tcmDiagnosticRationale))) {
    lines.splice(lines.indexOf(pathogenesisHeading), 0,
      "### 中医辨证",
      `**辨证依据**：${markdownCell(overview?.tcmDiagnosticRationale)}`,
      "",
    );
  }
  const tcmDifferentials = recordList(overview?.tcmDifferentials);
  // 甲方 2.2「鉴别诊断展示错误：要求根据病名进行鉴别诊断，目前还有证候鉴别」(2026-08-05)。
  //
  // 鉴别诊断在医生的阅读习惯里是**病名级**判断（泄泻↔痢疾、感冒↔咳嗽），与它并列摆一段
  // 证候鉴别，读者会把两者都当成鉴别诊断。证候之间的取舍属于辨证过程，本就该在辨证段落里
  // 交代，而不是另立一段与辨病鉴别对仗。
  //
  // 只从**可见正文**移除，签名载荷 overview.tcmDifferentials 与 HIS 出参一字不动——
  // 已集成的调用方仍能拿到这份数据，医生页面不再把它当鉴别诊断呈现。
  // 2026-08-10 甲方给了新的示例，明确要看到「不寐·肝火扰心证 — 常见…本例无热象可排除」
  // 这种证候级取舍。它与上面 2.2 那条并不矛盾——2.2 反对的是把证候鉴别**另立一段**
  // 与辨病鉴别对仗（读者会把两者都当鉴别诊断），并且原话就写着「证候之间的取舍属于辨证
  // 过程，本就该在辨证段落里交代」。所以这里把它放回**辨证段之内**，标题写「证候取舍」
  // 而不是「鉴别诊断」，格式与辨病鉴别同源（differentialLine）。
  if (tcmDifferentials.length > 0) {
    const insertAt = lines.indexOf(pathogenesisHeading);
    if (insertAt >= 0) {
      lines.splice(insertAt, 0,
        "**证候取舍**：",
        ...tcmDifferentials.map((item) => differentialLine(markdownCell(item.syndrome), item)),
        "",
      );
    }
  }
  if (!isDisplayableClinicalText(markdownCell(overview?.overallPathogenesis)) && isDisplayableClinicalText(markdownCell(pathogenesis?.summary))) {
    lines.push(`**病机归纳**：${markdownCell(pathogenesis?.summary)}`);
  }
  const locationDifferentiation = recordValue(pathogenesis?.locationDifferentiation);
  const natureDifferentiation = recordValue(pathogenesis?.natureDifferentiation);
  const locationItems = Array.isArray(locationDifferentiation?.items)
    ? locationDifferentiation.items.map(markdownCell).filter(isDisplayableClinicalText)
    : [];
  const natureItems = visibleNatureItemList(natureDifferentiation?.items);
  if (locationItems.length > 0) lines.push(`**病位辨证**：${joinClinicalClauses(locationItems, "、")}`);
  const locationDetails = recordList(locationDifferentiation?.details);
  if (locationDetails.length > 0) {
    lines.push(...locationDetails.map((item) => `- **${markdownCell(item.location)}**：${markdownCell(item.basis)}`));
  }
  if (natureItems) lines.push(`**病性辨证**：${natureItems}`);
  if (isDisplayableClinicalText(markdownCell(natureDifferentiation?.basis))) {
    lines.push(`**病性依据**：${markdownCell(natureDifferentiation?.basis)}`);
  }
  if (caseRelationship && [caseRelationship.rootPattern, caseRelationship.mainManifestation, caseRelationship.relationship].some((item) => isDisplayableClinicalText(markdownCell(item)))) {
    lines.push(
      ...labeledLine("本证", markdownCell(caseRelationship.rootPattern)),
      ...labeledLine("主要表现", markdownCell(caseRelationship.mainManifestation)),
      // 病机联系与总体病机逐字相同是最常见的一处重复：本行只在它确实补充了新内容时才出现。
      ...(pathogenesisLedger.claim(caseRelationship.relationship)
        ? [`**病机联系**：${markdownCell(caseRelationship.relationship)}`]
        : []),
    );
  }
  if (chain.length > 0) {
    lines.push(
      "",
      "### 子病机与治法",
      "| 患者事实 | 证候依据 | 子病机 | 对应治法 |",
      "|---|---|---|---|",
      // 子病机列：若该节点病机已被总体病机逐字包含，改写为短引用而不是把同一句再抄一遍。
      // 表格不留空单元格——「已含于总体病机」本身就是医生要的信息（这一节点没有额外内容）。
      //
      // 证候依据列接 prioritizeTcmEvidenceForDisplay（甲方 2026-08-10 ②）：该排序此前只被
      // 客户端一张 React 卡片消费，可见 Markdown 与 HIS 两个出口把原始 syndromeEvidence
      // 直接印出去，于是同一份签名载荷在三个出口呈现不一致（主诉复述在这里照印、在卡片里被降权）。
      ...chain.map((node) => `| ${markdownCell(node.patientFact)} | ${
        markdownCell(prioritizeTcmEvidenceForDisplay(
          [markdownCell(node.syndromeEvidence)],
          symptomClusterFacts(pathogenesis, markdownCell(node.pathogenesis)),
          groundedChiefComplaint(clinicalContext),
          2,
        ).join("；") || markdownCell(node.syndromeEvidence))
      } | ${markdownCell(node.pathogenesis)} | ${markdownCell(node.therapyDirection)} |`),
    );
  }
  lines.push(
    "",
    therapyHeading,
    ...labeledLine("治则", markdownCell(therapy?.overallPrinciple)),
    ...labeledLine("总治法", methodDisplay.text),
    ...labeledLine("治法说明", methodDisplay.reference),
  );
  if (subTherapies.length > 0) {
    lines.push(
      "",
      "| 分治方向 | 对应病机 |",
      "|---|---|",
      // 医生必须能在每个分治方向旁直接读到真实病机，不使用跨段占位。
      ...subTherapies.map((item) => `| ${markdownCell(item.therapy)} | ${markdownCell(item.targetPathogenesis)} |`),
    );
  }
  // 流派适配记录（甲方基线 §10.2：报告须简洁说明采用了哪些流派特征）。
  // 可展示判据与医生页面、HIS 共用同一实现 displayableLineageAdaptation：
  // 未选具体流派 / 空壳内容一律不出现；安全让位声明永远随段落出现。
  const lineageDisplay = displayableLineageAdaptation(reasoning.lineageAdaptation);
  if (lineageDisplay) {
    lines.push(
      "",
      `## ${clinicalOutputLabel("M03-M04-lineage", "流派适配记录")}`,
      `**诊疗思路**：${markdownCell(lineageDisplay.label)}（本例${lineageDisplay.applicability}）`,
      ...(lineageDisplay.reason ? [`**适配说明**：${markdownCell(lineageDisplay.reason)}`] : []),
      ...lineageDisplay.influencedDecisions.map((item) => `- **${markdownCell(item.aspect)}**：${markdownCell(item.detail)}`),
      ...(lineageDisplay.alternativeDirection ? [`**替代方向**：${markdownCell(lineageDisplay.alternativeDirection)}`] : []),
      `**安全边界**：${markdownCell(lineageDisplay.safetyBoundary)}`,
    );
  }
  if (uncertainties.length > 0) {
    lines.push(
      "",
      "## 需复核的不确定项",
      ...uncertainties.map((item) => `- **${markdownCell(item.item)}**：${clinicalSentence([
        markdownCell(item.reason),
        markdownCell(item.affects) ? `影响：${markdownCell(item.affects)}` : "",
      ], "；")}`),
    );
  }
  // M03 management remains structured input for M05. It is intentionally not repeated in the
  // diagnosis report, where generic "未记录/待核实" safety lists read like positive findings.
  return `${lines.filter((line, index, all) => line !== "" || all[index - 1] !== "").join("\n").trim()}\n\n`;
}

function visiblePrescribeFromReasoning(
  reasoning: Record<string, unknown>,
  caseState: Partial<CaseState> | null = null,
): string {
  return renderPrescribeWarningProjection(reasoning, caseState).markdown;
}

export function prescribeWarningTextProjection(reasoning: Record<string, unknown>, caseState: Partial<CaseState> | null = null): WarningTextProjection {
  return renderPrescribeWarningProjection(sanitizeReasoningNarratives(normalizedReasoningForProjection(reasoning)), caseState);
}

function renderPrescribeWarningProjection(
  reasoning: Record<string, unknown>,
  caseState: Partial<CaseState> | null,
): WarningTextProjection {
  const formula = recordValue(reasoning.formula);
  const candidate = recordList(formula?.candidates)[0];
  const decoction = recordValue(candidate?.decoction);
  const formulaSource = recordValue(candidate?.formulaSource);
  const classicEvidence = recordList(candidate?.classicEvidence);
  const patentAndWestern = recordList(formula?.patentAndWestern).filter((item) => {
    const evidence = recordValue(item.evidence);
    return [item.name, item.correspondingProblem, item.evidenceId, item.evidenceFingerprint]
      .every((value) => isDisplayableClinicalText(markdownCell(value))) &&
      customerEvidenceDisplayStatus(evidence) === "traceable";
  });
  const medicineCandidateStatus = recordValue(formula?.medicineCandidateStatus);
  const modifications = recordList(formula?.modifications).filter((item) => {
    const fields = normalizedFormulaModificationFields(item);
    return Boolean(fields) && [item.trigger, fields?.action, fields?.herbName, item.targetPathogenesis, item.reason]
      .every((value) => isDisplayableClinicalText(markdownCell(value)));
  });
  const nonPharma = recordValue(reasoning.nonPharma);
  const lines: Array<string | AdviceText> = [
    `# ${clinicalOutputLabel("M04-formula", "候选方药")}`,
  ];
  if (candidate) {
    const constructionType = markdownCell(candidate.constructionType);
    const isSelfDevised = constructionType === "self_devised";
    const isSingleHerb = constructionType === "single_herb";
    lines.push(
      "",
      `## ${markdownCell(candidate.name)}`,
      ...(isSelfDevised ? ["**方案类型**：自拟方"] : isSingleHerb ? ["**方案类型**：单味方案"] : []),
      ...(candidate.identityDeclassified === true ? [
        // 把「原本锁的是什么」一并说出来。只写「未沿用原命名经方身份」时，医生看到的是
        // M03 页推荐麻黄汤、M04 页给一张不含麻黄的自拟方，两页互相矛盾又无从判断原因。
        // 这里不改任何门禁判定，只是把系统已经知道、却没告诉医生的那半句补上。
        ...(recordList(candidate.declassifiedFromFormulaNames).length > 0
          || (Array.isArray(candidate.declassifiedFromFormulaNames)
            && candidate.declassifiedFromFormulaNames.length > 0)
          ? [`**处方说明**：辨证阶段推荐「${(candidate.declassifiedFromFormulaNames as string[])
            .map((value) => markdownCell(value)).filter(Boolean).join("、")}」，`
            + "但本方实际组成与该方的标准组成不符，已按自拟方呈现，不代表原方或经典出处；"
            + "如需按原方开具，请补齐缺失药味后重新生成，或按当前完整药味与剂量核对后使用。"]
          : ["**处方说明**：实际组成未沿用原命名经方，不代表原方或经典出处；请按当前完整药味与剂量核对后使用。"]),
      ] : []),
      ...(!isSelfDevised && !isSingleHerb && customerEvidenceDisplayStatus(formulaSource) === "traceable"
        ? [`**方剂出处**：${markdownCell(formulaSource?.source)}`]
        : []),
      "",
      "### 药味清单",
      canonicalHerbTable(candidate),
      ...recordList(candidate.herbs).flatMap(herb => patientHerbReviewNotes(herb, String(caseState?.symptoms?.现病史 || ""))).map(note => `- ${markdownCell(note)}`),
      // 配伍禁忌确定性警示(2026-08-03 瘿病案根修): 检测下沉到渲染层**无条件执行**——
      // 任何上游旗标(审方委托 auditedClinicalRisksAreAdvisory 等)都只能改变处置,不能关掉检测。
      // 此前该旗标把合同层的十八反检查整个跳过,甘草+海藻自拟方在医生页面零提示地出方
      // (HIS/L4 与审方仍拦,但 M04 页面沉默)。渲染层命中即显著呈现,处置权交医生/药师。
      ...(() => {
        const herbNames = (Array.isArray(candidate.herbs) ? candidate.herbs : [])
          .map((herb) => (herb && typeof herb === "object" ? String((herb as Record<string, unknown>).name || "") : ""))
          .filter(Boolean);
        const pairs = herbNames.length >= 2 ? findTcmHerbPairIncompatibilities(herbNames) : [];
        if (pairs.length === 0) return [] as string[];
        return [
          "",
          "### ⚠️ 配伍禁忌提示",
          ...pairs.map((pair) => `- **${pair.leftDrug} × ${pair.rightDrug}**：命中${pair.category || "十八反十九畏"}（${pair.basis || "本地配伍规则"}）。是否同用须由医师专项权衡并说明理由，采纳前必须经药师逐对复核；本提示为本地规则确定性生成，不可关闭。`),
        ];
      })(),
      // 证-方方向核对(2026-08-04,甲方考题集裁决第1条):证名与所选方各自看都像话、合起来
      // 自相矛盾的病例此前无任何一层校验(实测判「脾虚湿蕴证」却锁定寒湿阻遏专方茵陈术附汤)。
      // 与配伍禁忌同样是**提示不阻断**:确定性检出即呈现,处置权交医生。
      ...(() => {
        const formulaNames = [
          ...(Array.isArray(candidate.formulaNames) ? candidate.formulaNames : []),
          ...(typeof candidate.name === "string" ? [candidate.name] : []),
        ].filter((value): value is string => typeof value === "string" && Boolean(value.trim()));
        const overviewRecord = recordValue(reasoning.overview);
        const syndrome = typeof overviewRecord?.primarySyndrome === "string" ? overviewRecord.primarySyndrome : "";
        // 只提示寒热相反、且不是辨证阶段自己定的方（第三十四轮：400 份输出里 26 份带这句，几乎全是误报——三仁汤「属虚」、逍遥散对肝郁气滞「虚实相反」、
        // 七味白术散对消渴气阴亏虚「寒热相反」，后者正是教材代表方。目录的虚实归属不可靠，虚实夹杂又是常态）。
        const direction = String(overviewRecord?.recommendedFormulaDirection || "");
        const seen = new Set<string>();
        const conflicts = formulaSyndromeConflicts(formulaNames, syndrome).filter((conflict) => {
          const base = conflict.formulaName.replace(/(?:加减|化裁|加味)$/u, "");
          if (conflict.axis !== "thermal" || direction.includes(base) || seen.has(base)) return false;
          seen.add(base);
          return true;
        });
        const notice = formulaSyndromeConflictNotice(conflicts);
        return notice ? ["", notice] : [];
      })(),
      "",
      "### 方义分析",
      markdownBlock(candidate.formulaAnalysis),
    );
    // compositionLogic / discriminationPath / textualModifications remain in the signed
    // structured payload and HIS projection for auditability. They are implementation and
    // governance metadata, not clinician-facing prose; the doctor report presents the finalized
    // natural-language formula analysis and verified source instead.
    if (classicEvidence.length > 0) {
      lines.push(
        "",
        "### 经典条文依据",
        ...classicEvidence.map((item) => {
          const qualifiers = joinClinicalClauses([
            [classicAnchorLabel(item.anchorLevel), markdownCell(item.clauseNumber)].filter(Boolean).join(" "),
            classicTierLabel(item.tier),
          ].filter(Boolean), "；");
          return `- ${markdownCell(item.citation)}${qualifiers ? `（${qualifiers}）` : ""}`;
        }),
      );
    }
    if (decoction) {
      const dosesPerDayText = markdownNumberCell(decoction.dosesPerDay);
      const administrationTimesText = markdownNumberCell(decoction.administrationTimesPerDay);
      lines.push(
        "",
        "### 剂数与煎服",
        ...labeledLine("剂数", markdownCell(decoction.doseCount)),
        // 两个数字任一缺失时整行省略——宁可少一行，不产出「每日  剂」空白模板。
        ...(dosesPerDayText && administrationTimesText
          ? [`**每日剂数 / 分服次数**：每日 ${dosesPerDayText} 剂 / 每日分 ${administrationTimesText} 次服`]
          : []),
        ...labeledLine("煎服法", markdownCell(decoction.method)),
        // 需求5：处方展示面不再出现复诊节点（M05「随访管理方案/随访时间轴」仍确定性给出首次复诊
        // 时间）。decoction.followUpNode 字段本身及其服务端确定性生成（applyDeterministicFollowUpNode）
        // 必须保留——它是 rxaudit 提交门、HIS 导出与 M05 首次复诊的唯一数据源，删字段即 fail-open。
        // 保留 joinClinicalClauses 包裹：clinicalClauseText 会剥尾部标点，直接用 markdownCell 会改变归一化行为。
        ...labeledLine("疗程建议", joinClinicalClauses([markdownCell(decoction.course)])),
      );
    }
  }
  if (modifications.length > 0) {
    const modificationPathogenesisLedger = createPathogenesisNarrativeLedger();
    lines.push("", "## 随证加减建议", ...modifications.map((item) => {
      const modification = normalizedFormulaModificationFields(item)!;
      const triggerSource = recordValue(item.triggerSource);
      const sourceQuote = markdownCell(triggerSource?.sourceQuote);
      const target = markdownCell(item.targetPathogenesis);
      const displayedTarget = modificationPathogenesisLedger.claim(target) ? target : "";
      // 可替换药味另起一行呈现（甲方接口需求）。缺货/过敏/特殊人群禁用时医生要有备选，
      // 而「替代品与原药差异在哪」是临床最容易出事的地方，必须与药名同时给出。
      const substitutions = recordList(item.substitutions)
        .map((sub) => `${markdownCell(sub.replaces)} → ${markdownCell(sub.substitute)}（${clinicalSentence([
          markdownCell(sub.rationale), markdownCell(sub.differenceNote),
        ], "；")}）`)
        .filter(Boolean);
      return adviceText([`- **${markdownCell(item.trigger)}**：${clinicalSentence([
        `动作：${markdownCell(modification.action)}`,
        `药味：${markdownCell(modification.herbName)}`,
        displayedTarget ? `对应病机：${displayedTarget}` : "",
        markdownCell(item.reason),
        sourceQuote ? `触发依据：${sourceQuote}` : "",
        // riskNote 是加减行的**合同必填字段**，React 卡片与 HIS 出参都呈现它，
        // 唯独这条 Markdown 分支从不读它（甲方 2026-08-10 ⑥）：同一份签名载荷，
        // 三个出口里两个有风险提示、一个没有。加减本身会改变方的构成，
        // 「这一加会带来什么风险」正是医生采纳前要看的那句。
        markdownCell(item.riskNote) ? `风险提示：${markdownCell(item.riskNote)}` : "",
      ], "；")}`,
        ...(substitutions.length > 0
          ? [`  - 可替换药味：${substitutions.join("；")}（替代药同样受剂量上限、十八反十九畏与特殊人群规则约束）`]
          : []),
      ].join("\n"));
    }));
  }
  if (patentAndWestern.length > 0) {
    lines.push(
      "",
      ...medicineCandidateTable(patentAndWestern, caseState),
    );
  } else if (medicineCandidateStatus?.status === "no_evidence_match" && isDisplayableClinicalText(markdownCell(medicineCandidateStatus.reason))) {
    lines.push("", `## ${clinicalOutputLabel("M04-patent-western", "中成药/西药候选")}`, markdownCell(medicineCandidateStatus.reason));
  }
  if (nonPharma) {
    const clinicianTreatmentProjects = buildClinicianTreatmentProjects(
      normalizeReasoningV2(reasoning)?.nonPharma,
    );
    const hasDietTherapyProject = clinicianTreatmentProjects.some((item) => item.projectCode === "diet_therapy");
    lines.push("", `## ${clinicalOutputLabel("M03-M04-nonpharma", "非药物调护与中医项目")}`);
    for (const [label, key] of [["饮食", "diet"], ["起居", "lifestyle"], ["运动保健", "exercise"], ["情志", "emotion"], ["穴位保健", "acupointCare"]] as const) {
      // 饮食一栏必须过食疗净化再印（甲方 2026-08-05 衍生条目）。
      //
      // 此前净化只做在客户端 DiagnosisClient，而**服务端可见正文走的是未净化原文**——
      // 这份正文会进 caseState.prescription、HIS 的处方卡片与各类导出，
      // 于是「宜多食山楂、黑木耳以活血化瘀」这类把食物写成治疗手段的表述，
      // 在医生界面上被拦下了，在接口与导出里却照样流出去。净化必须做在所有出口，不是某一个。
      //
      // 这里不传过敏史/用药史：可见正文层拿不到它们，缺省即走**更保守**的那句兜底
      // （safeDietAdviceForDisplay 在信息未知时本就如此设计），宁可保守不可放宽。
      const raw = key === "diet"
        ? safeDietAdviceForDisplay(String(nonPharma[key] ?? ""), {})
        : nonPharma[key];
      if (key === "diet" && hasDietTherapyProject) continue;
      if (isDisplayableClinicalText(markdownCell(raw))) {
        const line = `- **${label}**：${markdownCell(raw)}`;
        lines.push(key === "acupointCare" ? line : adviceText(line));
      }
    }
    if (clinicianTreatmentProjects.length > 0) {
      lines.push("", "### 中医非药物方案");
      for (const item of clinicianTreatmentProjects) {
        lines.push(
          `#### ${markdownCell(item.title)}`,
          `- **核心内容**：${markdownCell(item.content)}`,
          ...(item.sitesOrPoints && item.sitesOrPoints.length > 0
            ? [`- **穴位/部位**：${joinClinicalClauses(item.sitesOrPoints.map(markdownCell), "；")}`]
            : []),
          ...(item.schedule ? [`- **频次/疗程**：${markdownCell(item.schedule)}`] : []),
        );
      }
    }
    // 渲染侧从「监测指标」三列表格改为「注意事项」条目列表：字段已由 metric/timing/trigger
    // 三元组换成自由文本 precautions（见 diagnosis-types 与 diagnosis-stage-contract 的注释）。
    const precautions = Array.isArray(nonPharma.precautions)
      ? nonPharma.precautions
          .filter((value): value is string => typeof value === "string" && Boolean(value.trim()))
          .map(markdownCell)
          .filter(isDisplayableClinicalText)
      : [];
    if (precautions.length > 0) {
      lines.push("", "### 注意事项", ...precautions.map((item) => `- ${item}`));
    }
  }
  return mapWarningText(joinWarningText(lines.filter((line, index, all) => line !== "" || all[index - 1] !== "")), (text) => `${text.trim()}\n\n`);
}

/**
 * 治疗方案的「加减状态」说法——**唯一**一处（2026-08-11 对抗性复核抓到）。
 *
 * 缺陷：patient-specific 这一档的三处措辞（Markdown 方案状态、Markdown 穴位标题、页面徽标与穴位标题）
 * 一律写「按证型加减」，而「加减」断言的是**在基础方上做过增删**这个动作。
 * 新增的证型专用模板（精确闸门选中）根本没有加减穴——它是整条按证型选的方案，
 * 于是页面告诉医生"系统在基础方上增删过"，而实际没有。产出侧自己的 treatmentContent 说的是
 * 「以本例当前病种事实与已签名证型双重条件准入」，同一个状态三处三种说法，其中两处断言了没发生的事。
 *
 * 区分判据不引入新枚举值（新增枚举破坏 V1 是本轮已经吃过的亏），而是读**已有的**逐穴溯源：
 * 有 syndrome_refinement 角色 ⇒ 确实做过证型加减；没有 ⇒ 是证型专用模板选中。
 * 三个出口共用这一处，不可能再各说各的。
 */
export function tcmTreatmentTailoringPresentation(item: {
  protocolStatus?: unknown;
  pointProvenance?: ReadonlyArray<{ role?: unknown }> | null;
}): { status: string; pointsLabel: string; badge: string } {
  const status = markdownCell(item.protocolStatus);
  const roles = (Array.isArray(item.pointProvenance) ? item.pointProvenance : []).map((entry) => markdownCell(entry?.role));
  if (status === "governed_patient_specific_plan") {
    const refined = roles.includes("syndrome_refinement") || roles.includes("syndrome_removal");
    const conditional = roles.includes("conditional_point");
    if (refined) {
      return {
        status: "已按本例证型加减取穴的标准方案，仍须医生复核",
        pointsLabel: "按本例证型加减后的候选穴位",
        badge: "按证型加减 · 待复核",
      };
    }
    // 证型专用模板：整条方案按本例已签名证型选定，没有在基础方上增删。
    return {
      status: `本例证型专用的标准取穴方案${conditional ? "（含按本例症状触发的条件加穴）" : ""}，仍须医生复核`,
      pointsLabel: `本例证型专用标准取穴${conditional ? "（含条件加穴）" : ""}`,
      badge: "证型专用方案 · 待复核",
    };
  }
  if (status === "governed_class_template_not_syndrome_tailored") {
    return {
      status: "已命中该病种标准取穴模板，尚未按本例证型加减，须医生按证型增减后实施",
      pointsLabel: "该病种标准取穴模板（未按本例证型加减）",
      badge: "病种模板 · 未按证型加减",
    };
  }
  return {
    status: "仅作项目评估，未形成患者级操作方案",
    pointsLabel: "常用穴位（通用参考，未按本例适应证核定）",
    badge: "仅项目评估",
  };
}

export function tcmTreatmentProtocolGapCopy(gap: string): string {
  if (gap === "catalog_indication_mismatch") return "本项目目录中暂无与本例适应证对应的标准操作方案，本轮仅作现场评估。";
  if (gap === "catalog_protocol_absent") return "本项目尚无可下发的患者级操作方案，本轮仅作现场适应证与资质评估。";
  if (gap === "syndrome_refinement_not_matched") return "已命中该病种标准取穴模板，但本例已确认证候未匹配到标准的证型加减方案，请医生按本例寒热虚实增减后实施。";
  // 2026-08-11：命中了证型配穴、但那一条尚未完成中医师终审。与上一条的区别必须说清楚——
  // 上一条是「没有对应的加减」，这一条是「有，但我们还不敢用」。把两者写成同一句话，
  // 医生就无从判断是该自己加减、还是该等我们的终审结论。
  if (gap === "syndrome_refinement_pending_adjudication") return "已命中该病种标准取穴模板与本例证型的配穴方案，但该条配穴尚未完成中医师终审，本轮不予应用；下方仅为病种标准取穴，请医生按本例寒热虚实自行增减。";
  return "";
}

/**
 * 投影前把载荷过一遍 schema 归一。签名前 attachClinicalReviewAttestation 用的就是这一份归一结果，
 * 提前到这里等于让「页面看到的」与「载荷里存着的」出自同一次归一。
 * 归一抛错时返回原对象：宁可保留一次未归一的呈现，也不能让整页 M03/M04 消失。
 */
function normalizedReasoningForProjection(parsed: Record<string, unknown>): Record<string, unknown> {
  try {
    // safeParse 失败时返回 undefined（不是抛错），这一分支必须显式接住：
    // 拿 undefined 去投影会把整页 M03/M04 变成空壳。
    return (normalizeReasoningV2(parsed) as unknown as Record<string, unknown> | undefined) ?? parsed;
  } catch {
    return parsed;
  }
}

export function synchronizeVisibleClinicalSummary(
  content: string,
  expectedStage: "diagnose" | "prescribe",
  /**
   * 病历接地正文。只用于给诊断依据标注**事实来源**（第 1.1.1 条）：来源靠该正文的行结构确定，
   * 载荷本身不携带这一信息。缺省为空串——不传时三分类照常呈现，只是不带来源标注（fail-open）。
   */
  clinicalContext = "",
  /**
   * 已脱敏的病例状态。同样只用于事实来源归属：接地正文里 HIS 直传的字段是**不带标题**的裸行，
   * 光靠行结构会把既往史/用药史/生命体征一律猜成现病史（2026-08-12 线上实测）。
   * 不传时退回只读正文的旧行为（fail-open）。
   */
  caseState: unknown = null,
): string {
  const start = content.indexOf(START_MARKER);
  const end = start >= 0 ? content.indexOf(END_MARKER, start + START_MARKER.length) : -1;
  if (start < 0 || end < 0) return content;
  try {
    const parsed = JSON.parse(content.slice(start + START_MARKER.length, end).trim()) as Record<string, unknown>;
    if (parsed.schemaVersion !== "tcm-cdss-reasoning-v2" || parsed.stage !== expectedStage) return content;
    // ─── 内部工程记号的**唯一**净化点 ───────────────────────────────────────────
    // 这里是真正的渲染边界：服务端可见 Markdown（下面的 visible*FromReasoning）、客户端结构化
    // 渲染（DiagnosisClient 解析 sentinel）和 HIS 方案读的都是这一份 reasoning。因此净化必须
    // 发生在**投影之前**、且要**写回 sentinel**，三个消费者才拿到同一份干净数据；只洗 Markdown
    // 会让医生页面（走结构化渲染）继续显示 L0/L1/L3。
    //
    // 记号集合由 internal-tag-hygiene 从各内部词表推导，不是黑名单；机器取值字段（targetKind /
    // evidenceLevel / warningLevel / nodeId…）在 MACHINE_VALUED_KEYS 里显式豁免，合同校验与
    // 签名载荷不受影响（本函数在 applyDiagnose/PrescribeContractSignature 之前运行）。
    const cleanTags = rewriteAllowed("vs.narrativeTags");
    const reasoning = cleanTags ? sanitizeReasoningNarratives(parsed) : parsed;
    // ─── 页面必须渲染**最终载荷会留下的那份**，不是它的更宽松版本（2026-08-11）────────
    //
    // 投影此前读原始 JSON，而签名前的 attachClinicalReviewAttestation 用 schema 归一后的结果
    // 重写 sentinel（逐条隔离会剔掉任一非法条目）。两者之间没有任何一致性约束，于是
    // 「页面有、载荷无」成为一个完全静默的缺陷类：
    //   实测 50 例 M04 中医治疗项目——30 例页面印出三个项目，签名载荷里只有 14 例有。
    //   根因是评估态项目的 techniqueBoundary 写空串，撞上 schema 的 min(1) 被整条剔除；
    //   医生看到项目、HIS 与结构化卡片一个都收不到，且没有任何日志或原因码。
    // 修法只改**投影的输入**，不改 sentinel：sentinel 仍按既有口径原样保留（净化未改动即
    // 逐字节不动，这条由 test:stream-safety 钉着），归一只决定页面显示什么。
    // 归一失败时回落到原载荷（fail-open），不因一次 schema 抖动清空整页。
    const projected = cleanTags ? sanitizeReasoningNarratives(normalizedReasoningForProjection(reasoning)) : normalizedReasoningForProjection(reasoning);
    const visible = expectedStage === "diagnose"
      ? visibleDiagnoseFromReasoning(projected, clinicalContext, caseState)
      : visiblePrescribeFromReasoning(projected, caseState as Partial<CaseState> | null);
    const sanitizedSentinel = JSON.stringify(reasoning) === JSON.stringify(parsed)
      ? content.slice(start)
      : `${START_MARKER}\n${JSON.stringify(reasoning, null, 2)}\n${content.slice(end)}`;
    return `${visible}${sanitizedSentinel}`;
  } catch {
    return content;
  }
}


// ─── Streaming-draft internal-vocabulary scrubber (P2-2) ─────────────────────
// The final structured UI renders from the signed sentinel JSON and never shows pipeline
// vocabulary. Raw model drafts in the streamed preview / truncated-draft path can still leak
// internal enum values and reason codes (把握度：bounded, lineageCode: unrestricted, the dose
// placeholder "用法与疗程待候选方药阶段核验"). This scrubber rewrites ONLY the human-visible
// markdown head; the DIAGNOSIS_JSON sentinel block the client parses stays byte-exact.

/**
 * A whole line that is just an internal field dump: a camelCase / snake_case code identifier (or a
 * known plain internal field) followed by an enum or snake_case code value. Clinical lines survive:
 * the value set never matches Chinese text, numbers, units or words like "normal", and clinical
 * abbreviations (BP, HbA1c) fail the code-identifier shape. eGFR is camel-shaped, but its value is
 * numeric/clinical prose, never an internal enum, so those lines stay.
 */
const INTERNAL_FIELD_DUMP_LINE = /^[ \t]*(?:[-*>][ \t]*)?(?:\*\*)?(?:[a-z][A-Za-z0-9]*[A-Z][A-Za-z0-9]*|[a-z][a-z0-9]*_[a-z0-9_]+|reason|status|outcome|resolution|confidence)(?:\*\*)?[ \t]*[:：][ \t]*(?:\*\*)?(?:resolved|bounded|unresolved|unrestricted|accepted|repair|unavailable|not_run|success|preferred|cross_model_fallback|[a-z][a-z0-9]*_[a-z0-9_]+)(?:\*\*)?[ \t]*[。.]?[ \t]*$/gm;

/** Internal repair/review reason codes that must never reach a doctor-facing draft, even mid-sentence. */
const INTERNAL_EMBEDDED_CODE = /\b(?:m0[1-5]_[a-z0-9_]+|signed_limited_fallback(?:_[a-z0-9_]+)*|criteria_not_met|diagnostic_label_overstated|formula_indication_mismatch|formula_composition_mismatch|herb_plan_mismatch|dose_rationale_concern|patient_context_mismatch|tcm_reasoning_unsupported|review_unavailable|quarantine_loop|identical_guidance_fixpoint|contract_rejected|provider_error|stream_truncated)\b/g;

function scrubVisibleMarkdownHead(head: string): string {
  let text = head;
  // 1. Server sanitizer placeholders → doctor-facing phrasing (longest form first).
  text = text
    .replaceAll("用法与疗程待候选方药阶段核验", "用法与疗程以审定处方为准")
    .replaceAll("（剂量信息待候选方药阶段核验）", "（剂量以审定处方为准）")
    .replaceAll("剂量信息待候选方药阶段核验", "剂量以审定处方为准")
    .replaceAll("疗程待候选方药阶段核验", "疗程以审定处方为准");
  text = text
    .replace(/(?:程序化|确定性)?安全槽位门控|程序化安全门控|确定性门控|安全门控|红旗门控|安全门禁/g, "风险筛查规则")
    .replace(/证候锚点/g, "证候依据")
    .replace(/缺失槽位/g, "待补充信息")
    .replace(/(?:闭集)?(?:受治理|受控|服务端)?(?:中药|本地)?知识库/g, GOVERNED_HERB_DATA_LABEL)
    .replace(/受治理(?=(?:的)?(?:基准|模板|方案|数据|目录|词表|来源|条目))/g, "标准")
    .replace(/(?:闭集|受控)?(?:术语|语义)映射/g, "标准术语对照")
    .replace(/闭集受控|闭集/g, "标准")
    // 受控 is only scrubbed in front of pipeline nouns: bare 受控 is legitimate clinical Chinese
    // ("血压受控"、"病情受控") and must survive. Same reason 映射 above is anchored to 术语/语义 —
    // a bare /映射/ rule would rewrite the "证候分布与病机映射" heading that DiagnosisClient.tsx
    // still matches on when falling back to loose Markdown section extraction.
    .replace(/受控(?=(?:目录|词表|术语|候选|方案|项目|病位|病性|经典方|组成|结构|操作))/g, "标准")
    .replace(/已签名(?=(?:的)?(?:诊断|结论|证候|病机|辨证|治法|方向|处方))/g, "已确认")
    .replace(/锚点药味/g, "核心药味")
    .replace(/经典证据锚点/g, "经典条文依据")
    .replace(/锚点/g, "依据")
    .replace(/(?:语义|术语|证候|病机)召回|召回(?=(?:阶段|通道|结果|范围|逻辑|索引))/g, "检索")
    .replace(/服务端/g, "系统");
  // 2. Confidence labels are internal calibration metadata. Remove only the metadata phrase:
  // model drafts sometimes append it to a clinically useful sentence on the same line.
  text = text.replace(
    /(?:[ \t]*[；;，,][ \t]*)?\*{0,2}(?:判断)?(?:把握度|置信度)\*{0,2}[ \t]*[：:][ \t]*\*{0,2}(?:较高|较低|高|中|低|resolved|bounded|unresolved)\*{0,2}[。.]?/g,
    "",
  );
  text = text.replace(
    /(诊疗思路偏好|流派偏好)(\*{0,2}[ \t]*[:：][ \t]*\*{0,2})unrestricted(?![A-Za-z])/g,
    "$1$2未限定",
  );
  // 3. Whole-line internal field dumps are dropped outright; blank gaps are collapsed.
  text = text.replace(INTERNAL_FIELD_DUMP_LINE, "").replace(/\n{3,}/g, "\n\n");
  // 4. Remaining embedded internal reason codes degrade to a generic doctor-facing marker.
  // 2026-09-16 起没有模型复核环节，m03_/m04_ 内部码全部来自确定性校验，一律译成「系统内部校验」。
  text = text.replace(INTERNAL_EMBEDDED_CODE, () => "系统内部校验");
  // 最后对整段可见正文做形态级清洗，覆盖嵌在临床句子中的裸枚举
  // （例如「…；unrestricted（来源：现病史）；…」）。结构化 sentinel 不经过这里。
  return sanitizeAuthoritativeClinicalOutput(stripInternalEngineeringTags(text));
}

/**
 * Deterministically scrub internal pipeline vocabulary from streamed/draft visible text.
 * Idempotent and sentinel-aware: content from DIAGNOSIS_JSON_START onward is returned byte-exact,
 * so contract signatures and the client-side structured parser are unaffected.
 */
/**
 * 机器可读标记（`<!-- CDSS_* -->`）**必须逐字存活**（2026-09-14 上线实测）。
 *
 * 擦洗器第 4 步把内部原因码降级成通用文案，而 `<!-- CDSS_REASON_CODE:xxx -->` 的码值正好
 * 长得像内部原因码：交付连续性页经 enqueueClient 下发时，码值被擦成
 * `<!-- CDSS_REASON_CODE: -->`，前端「按码分流」当场失效，只能退回文案正则——
 * 正是 cdss-reason-codes 这套机制立项要消灭的东西。
 *（此前没暴露：buildSafetyLimitedPrescription 的页面走路由直出，不经本擦洗器。）
 *
 * 这些标记是 HTML 注释，医生看不见，也不含任何临床文本，逐字保留不影响呈现口径。
 */
const CDSS_MACHINE_MARKER = /<!--\s*CDSS_[A-Z0-9_]+(?::[A-Za-z0-9_]+)?\s*-->/g;

/**
 * 非剂量页的结构化副本（m04-delivery-checkpoint 的 CDSS_NON_DOSE_CANDIDATE_JSON 注释）是机器可读区块，
 * 键名是 camelCase 字段名——擦洗器的「内部记号」规则会把它们当成泄漏擦掉（实测键名全被抹空）。
 * 与 CDSS_* 标记同理，整块逐字保留；区块本身已由生成方过非剂量掩码。
 */
const NON_DOSE_CANDIDATE_BLOCK = /<!-- CDSS_NON_DOSE_CANDIDATE_JSON:[\s\S]*?-->/g;

export function scrubInternalVocabularyFromVisibleText(rawContent: string): string {
  if (!rewriteAllowed("vs.visibleVocabulary")) return rawContent;
  const blocks: string[] = [];
  const content = rawContent.replace(NON_DOSE_CANDIDATE_BLOCK, (block) => {
    blocks.push(block);
    return `\u0000CDSSBLOCK${blocks.length - 1}\u0000`;
  });
  const restoreBlocks = (text: string) => text.replace(
    /\u0000CDSSBLOCK(\d+)\u0000/g,
    (_match, index: string) => blocks[Number(index)] ?? "",
  );
  return restoreBlocks(scrubVisibleTextWithoutBlocks(content));
}

function scrubVisibleTextWithoutBlocks(content: string): string {
  const markers: string[] = [];
  const masked = content.replace(CDSS_MACHINE_MARKER, (marker) => {
    markers.push(marker);
    return `\u0000CDSSMARK${markers.length - 1}\u0000`;
  });
  const restore = (text: string) => text.replace(
    /\u0000CDSSMARK(\d+)\u0000/g,
    (_match, index: string) => markers[Number(index)] ?? "",
  );
  const start = masked.indexOf(START_MARKER);
  if (start < 0) return restore(scrubVisibleMarkdownHead(masked));
  return restore(`${scrubVisibleMarkdownHead(masked.slice(0, start))}${masked.slice(start)}`);
}

/** Render the sealed payload verbatim: no normalization, text repair or identity selection. */
export function renderFinalM04Content(content: string, reasoning: ClinicalReasoningResultV2, caseState?: Partial<CaseState>): string {
  const start = content.indexOf(START_MARKER);
  const heading = content.slice(0, start < 0 ? content.length : start).search(/^# 候选方药\s*$/m);
  const prefix = heading >= 0 ? content.slice(0, heading) : start >= 0 ? content.slice(0, start) : "";
  const visible = visiblePrescribeFromReasoning(reasoning as unknown as Record<string, unknown>, caseState || null);
  const at = visible.search(/^# 候选方药\s*$/m);
  return `${prefix}${at >= 0 ? visible.slice(at) : visible}${START_MARKER}\n${JSON.stringify(reasoning, null, 2)}\n${END_MARKER}`;
}
