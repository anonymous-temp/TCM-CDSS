import { M04NonPharmaProposalSchema, resolveM04ArrayPlacement } from "./m04-proposal-placement";
import { rewriteAllowed } from "./pipeline-policy";
import { pipelineMode } from "./pipeline-mode";
import { m04V2PromptEnabled } from "./m04-v2-policy";
import { MEDICINE_CLINICAL_CONCEPTS } from "./medicine-clinical-concepts";
import { analysisPairedWithRemovalV2 } from "./m04-paired-removal";
import { AGE_DOSE_REVIEW } from "./medication-label-usage";
import { supportedDiseaseNeutralName } from "./m03-disease-neutral-policy";
import chiefConceptGroups from "../data/tcm-differential-chief-concepts.source.json" with { type: "json" };
import { selectGroundedHerbFunction, type HerbFunctionPatient } from "./herb-function-display-source";
import rxtextPolicy from "../data/rxtext-content-policy.source.json";
import { populationMatchedPrecautions } from "./population-matched-precautions";
import { currentMedicationPrecautions } from "./current-medication-precautions";
import { m04FinalContentPolicy, modificationAuthoringEnabled } from "./m04-final-content-policy";
import triggerPolicy from "../data/tcm-modification-trigger-policy.source.json" with { type: "json" };
import coldHeatSignsJson from "../data/tcm-cold-heat-signs.source.json" with { type: "json" };
import { redFlagActiveFor } from "./clinical-red-flag-context";
import { alignQuoteToSource } from "./source-quote-alignment";
import rxConstraints from "../data/rx-case-constraints.source.json";
import sameSourceHerbsJson from "../data/tcm-same-source-herbs.source.json" with { type: "json" };
import { conditionWithoutTonguePulseClauses, conditionalModificationWithoutTextbook, standbyHerbOpposesSyndromePole, modelConditionalTriggerShape, modificationConditionTonguePulseConflict, textbookEntryById, textbookModificationMatch, textbookRowForFormula, textbookRowForSyndrome, textbookRowForModifications, textbookModificationRemovals, textbookRowProvenance, textbookRowCitable, textbookFormulaRowsForDisease } from "./tcm-textbook-syndromes";
import { GOVERNED_NEUTRAL_SYNDROME_NAMES } from "./clinical-terminology";
import { powderRouteDoseLimit } from "./herb-powder-route-dose";
import { incidentalSleepModificationBlocked, incidentalSleepSedativeModification, incidentalSleepTriggerModification, mindSymptomsProminentInRecord, SEDATIVE_CATEGORY, signedScopeInvolvesMind } from "./incidental-sleep-modification";

import { z } from "zod";
import {
  normalizeModelNullableText,
  normalizePrescriptionRole,
  type ClinicalReasoningResultV2,
} from "./diagnosis-types";
import { sanitizeUnverifiedClinicalNarrative } from "./customer-evidence";
import { herbBoundaryPopulationLabel, stripHerbBoundaryTail } from "./candidate-boundary-text";
import { formulaStructureTarget, normalizeFormulaStructureRole } from "./herb-target-contract";
import { controlledCourseDays, controlledDoseCount, prescriptionRegimenIssue } from "./prescription-regimen-contract";
import { clinicianDoseHerbClass, getTcmHerbDoseLimit, getTcmHerbFunctionCategories, getTcmHerbFunctionDisplayText, getTcmHerbFunctionText, verifiedHerbFunctionEntry, getTcmHerbGenerationSafetyProfile, governedHerbSubstitutes, isClinicianDoseHerb, isKnownTcmHerbName, findTcmHerbPairCautions, findTcmHerbPairIncompatibilities } from "./tcm-knowledge";
import { compositionIdentityName, formulaCompilationReferences, formulaNameWithoutBook, formulaNameWithLockedBook, signedFormulaCompilationNames, formulaEditClaimBaseIngredients, formulaManualDoseIngredients, formulaNameComponents, formulaNameVariantIngredients } from "./tcm-formula-provenance";
import { preparedHerbNameBase, resolveGovernedTcmHerbIdentity } from "./tcm-herb-identity";
import { aconiteAdditionBlocked } from "./aconite-family";
import { textbookNamesTheseAsEmperors } from "./formula-textbook-commentary";
import { compileTcmTreatmentRecommendations } from "./tcm-treatment-capabilities.server";
import {
  canonicalTcmHerbIdentity,
  doseInGrams,
  modificationDoseWithinPharmacopoeia,
  doseWithinConservativeModelLimit,
  conditionDeclaresHighImpactDirection,
  m04ModificationSafetyIssue,
  modificationRowDirectionIssue,
  highImpactHerbDirectionIssue,
  sameHerbIdentity,
  ordinaryHistoricalDoseDeviation,
  doseCeilingBasisLabel,
  ordinaryProcessedBaseHerbName,
  recordedPopulationCautions,
  herbAdditionPopulationConflict,
} from "./diagnosis-stage-contract";
import { getM03TherapyLock } from "./m03-therapy-lock";
import { RECORD_GAP_MARKER, affirmedClinicalSourceClauses, affirmedClinicalText, stripClinicalSectionLabel } from "./clinical-polarity";
import type { CaseState } from "./diagnosis-types";
import { activeBleedingInGroundingText, authoritativePatientAgeYears, recordMentionPolarityAt, recordedFindingReading, negationGroundingEquivalents, clinicalGroundingText, clauseLocalMentionPolarityAt, pregnancyAdviceRelevant, pregnancyPainOrBleedingSignal, reproductiveAdviceRelevant, sourceDocumentsNegation } from "./diagnosis-safety";
import modificationRelevanceJson from "../data/tcm-modification-relevance.source.json";
import { pediatricDoseCeilingG, pediatricDoseRuleFromGroundingText, pediatricHerbRestriction, type PediatricDoseRule } from "./pediatric-dose-rule";
import { ensureConcreteClinicianDietPlan } from "./tcm-diet-plan-contract";
import { patientInstructionProhibitionsIn } from "./clinical-vocabulary-prohibitions";
import { fillMedicineRowFromInstructionRecord, type InstructionRecordPool } from "./instruction-record-pool";
import { formulaAnalysisHerbMentions, formulaAnalysisRoleAssignments, withoutFalseBaseFormulaEdits } from "./formula-analysis-review";
import { medicineCandidateExcludedForCase, medicineLabelConflictsWithCase } from "./medicine-candidate-exclusion";
import { patentMedicineDuplication, patentMedicineMovesBloodDuringBleeding, patentMedicineOpposesSignedDirection, selfTakenMedicationCompositions, signedDirectionOf, withoutRepeatedMedicineNames, withoutSameClassAnalgesics, withoutSameClassMedicines } from "./patent-medicine-duplication.server";
import { decoctionThermalByComposition, findLocalPatentMedicineLabel, herbThermalSide, patentMedicineCoversMainProblem, patentMedicineMatchesSignedSyndrome } from "./local-patent-medicine-candidates";
import { herbRecordCautionConflict, herbRecordCautionConflicts, herbStrongRecordCautionConflict, textbookBaseIngredients, type HerbRecordCautionConflict } from "./herb-record-caution";
import { withoutNormalFindingSegments } from "./diagnosis-visible-summary";
import { assessLactationState, assessPregnancyState } from "./clinical-state";
import { knownWithSameDose } from "./formula-baseline-display";
import { modificationDecoctionPhrase, requiredDecoctionRequirement, withoutUnsupportedDecoctionLabels } from "./herb-decoction-rules";
import { liquidHerbDoseMl, liquidHerbDoseRule, liquidHerbDoseWithinRange, normalizedLiquidHerbDose, suggestedLiquidHerbDose } from "./herb-liquid-dose";
import { withheldBaseIngredientNote } from "./formula-withheld-ingredient-note";
import { chpPregnancyHerbTier, chpPregnancyLabel, conceptionHerbNote } from "./conception-herb-policy";
import { allergenHerbMatch, recordedAllergensInText } from "./allergen-profile";

/** 「睡眠差随主病而来」判据已移到 incidental-sleep-modification.ts（教材加减检索共用），这里原名再导出。 */
export { incidentalSleepSedativeModification, incidentalSleepTriggerModification };

const evidence = {
  evidenceLevel: "model_inference" as const,
  source: "基于本例证候、病机、治法与候选药味的配伍分析",
  confidence: "中" as const,
};

export function compileHerbVerification(name: string, dose: string, method: string, modelIsToxic = false, pediatric?: PediatricDoseRule): {
  verificationTier: "verified" | "unverified_dose" | "identity_pending" | "toxic_regulated";
  doseSource: "governed_boundary" | "classical_source" | "none";
  verificationReasons: string[];
  isToxic: boolean;
} {
  const liquid = liquidHerbDoseRule(name);
  if (liquid) return {
    verificationTier: "unverified_dose",
    doseSource: "governed_boundary",
    verificationReasons: [`本次 ${dose}；《中药学》成人参考用量 ${liquid.minMl}–${liquid.maxMl}mL，本方${liquid.method}；${liquidHerbDoseWithinRange(name, dose, pediatric?.fraction) ? "请医生确认用量" : "用量未与适用参考范围核对一致"}。`],
    isToxic: false,
  };
  const identity = resolveGovernedTcmHerbIdentity(name);
  const canonicalName = identity.doseCanonicalName || identity.canonicalName;
  if (!canonicalName) {
    return {
      verificationTier: "identity_pending",
      doseSource: "none",
      verificationReasons: [
        identity.status === "ambiguous"
          ? `药味身份存在多个候选：${identity.candidates.join("、") || "待药师核定"}`
          : "药味身份尚未进入标准名目录",
      ],
      isToxic: false,
    };
  }

  const doseLimit = getTcmHerbDoseLimit(canonicalName);
  const safety = getTcmHerbGenerationSafetyProfile(canonicalName);
  if (safety.isToxic || modelIsToxic) {
    return {
      verificationTier: "toxic_regulated",
      doseSource: doseLimit && !doseLimit.sourceConflict ? "governed_boundary" : "none",
      verificationReasons: [
        ...safety.toxicity.map((item) => `毒性提示：${item}`),
        ...(doseLimit?.sourceConflict ? ["剂量边界存在分用途冲突，需药师按实际用途复核"] : []),
      ].slice(0, 8),
      isToxic: true,
    };
  }

  // 分用途冲突（石斛 6–12g 与鲜品另列）只在合同也驳回时才写「不能标为已核验」（第五十三轮）：合同按主条目与相合的分途径区间
  // 认可了这个剂量时，处方核对栏若仍写「剂量来源无」，就是同一件事两处各说各的（审计 P1：p100c C013/C031 石斛 12g）。
  if (!doseLimit || doseLimit.min == null || doseLimit.max == null ||
    (doseLimit.sourceConflict && !doseWithinConservativeModelLimit(name, dose, method, pediatric))) {
    return {
      verificationTier: "unverified_dose",
      doseSource: "none",
      verificationReasons: [
        doseLimit?.sourceConflict
          ? "剂量边界存在分用途冲突，当前数值不能标为已核验"
          : "标准药材资料尚无完整数值型内服剂量边界",
      ],
      isToxic: false,
    };
  }

  // 医师定量药（药典未收载等）：合同层不校验它们的数值边界（doseWithinConservativeModelLimit 恒放行，
  // 不触发修复轮），但**标注**必须如实。2026-09-28 前这里一律落到下面的「已校验」——实测败酱草 45g
  // 显示「剂量已按 6-15g 的标准区间完成规则校验」。现在有参考区间就比一次：区间内写明出处，
  // 区间外批注偏离，都不改剂量；没有参考区间就写由医师确定。
  if (isClinicianDoseHerb(name)) {
    const grams = doseInGrams(dose);
    const basisLabel = doseLimit.basis || "参考用量";
    // 儿童：区间是 (0, 成人上限 × 分数]，低于成人下限是常态。
    const childCeiling = pediatric ? pediatricDoseCeilingG(doseLimit.max, pediatric, name) : undefined;
    if (grams != null && (childCeiling != null ? grams > 0 && grams <= childCeiling : grams >= doseLimit.min && grams <= doseLimit.max)) {
      return {
        verificationTier: "verified",
        doseSource: "governed_boundary",
        verificationReasons: [childCeiling != null
          ? `剂量在儿童折算上限 ${childCeiling}g 内（成人参考 ${doseLimit.min}-${doseLimit.max}g × ${pediatric!.fractionText}）；来源：${basisLabel}。`
          : `剂量在 ${doseLimit.min}-${doseLimit.max}g 参考区间内；来源：${basisLabel}。`],
        isToxic: false,
      };
    }
    return {
      verificationTier: "unverified_dose",
      doseSource: "governed_boundary",
      verificationReasons: [
        childCeiling != null
          ? `本次候选剂量 ${dose}，儿童折算上限 ${childCeiling}g（成人参考 ${doseLimit.min}–${doseLimit.max}g × ${pediatric!.fractionText}）；来源：${basisLabel}。`
          : `本次候选剂量 ${dose}，参考区间 ${doseLimit.min}–${doseLimit.max}g；来源：${basisLabel}。`,
        "剂量尚未经医生确认，保留供审阅；AI结果签名不代表医嘱或用量批准。",
      ],
      isToxic: false,
    };
  }

  if (!doseWithinConservativeModelLimit(name, dose, method, pediatric)) {
    const deviation = ordinaryHistoricalDoseDeviation({ name, dose }, method, pediatric);
    return {
      verificationTier: "unverified_dose",
      doseSource: "governed_boundary",
      verificationReasons: [
        deviation?.pediatric
          ? `本次候选剂量 ${dose}，儿童折算上限 ${deviation.max}g（成人 ${deviation.adultMin}–${deviation.adultMax}g × ${deviation.pediatric.fractionText}）；来源：${deviation.basis}。`
          : deviation
          ? `本次候选剂量 ${dose}，历史参考范围 ${deviation.min}–${deviation.max}g；来源：${deviation.basis}。`
          : `本次候选剂量 ${dose} 未与适用剂量资料核对一致。`,
        "剂量尚未经医生确认，保留供审阅；AI结果签名不代表医嘱或用量批准。",
      ],
      isToxic: false,
    };
  }

  return {
    verificationTier: "verified",
    doseSource: "governed_boundary",
    // 医生看得到这一条，不能写内部口径词（甲方 2026-08-12）。
    verificationReasons: [pediatric
      ? `剂量已按儿童折算上限 ${pediatricDoseCeilingG(doseLimit.max, pediatric, name)}g（成人 ${doseLimit.min}-${doseLimit.max}g × ${pediatric.fractionText}）完成规则校验`
      : `剂量在 ${doseLimit.min}-${doseLimit.max}g 的标准区间内`,
    ...(doseLimit.sourceConflict ? ["该药另有分用途用量（如鲜品），已按本次用途的药典区间核对"] : [])],
    isToxic: false,
  };
}

function medicineEvidenceFromSource(source: string) {
  const clean = source.trim().slice(0, 800);
  const evidenceLevel = /\[(?:EVID-INST|OFFICIAL-CPM-GUIDE)-\d+\]|\[OFFICIAL-CPM-GUIDE\]|说明书/i.test(clean)
    ? "instruction" as const
    : /\[(?:LOCAL-INST|LABEL-NMPA)-\d+\]|药品标签|批准文号/i.test(clean)
      ? "drug_label" as const
      : /\[(?:EVID-GUIDE|OFFICIAL-[A-Z0-9_-]+)-\d+\]|\[OFFICIAL-[A-Z0-9_-]+\]|指南|共识/i.test(clean)
        ? "guideline" as const
        : /\[EVID-PAPER-\d+\]|DOI|PMID|文献|研究|系统评价/i.test(clean)
          ? "literature" as const
          : "insufficient" as const;
  return {
    evidenceLevel,
    source: evidenceLevel === "insufficient" ? "" : clean,
    confidence: evidenceLevel === "insufficient" ? "低" as const : "中" as const,
  };
}

// ─── 非药物调护「注意事项」的确定性归一与兜底 ──────────────────────────────────
// 这里替换了原先的 monitoring(metric/timing/trigger) 归一逻辑。合同层已不再对该字段产生任何
// 驳回码，因此本模块承担两件事：(1) 逐条清洗模型提交的自由文本，只丢行、绝不驳回整份提案；
// (2) 清洗后为空时用确定性兜底保证 UI / M05 永远有非空注意事项——这个「必有内容」的保证由
// 确定性代码提供，不由驳回码提供。

// 通用安全文案：不断言任何患者事实、不含任何剂量，因此不违反证据绑定基线。
const BASELINE_PRECAUTIONS = [
  "服药期间如出现皮疹、瘙痒、明显恶心呕吐、腹泻或心悸等新发不适，应立即停药并联系接诊医生。",
  "本方按本次辨证开出，请按医生开的剂量和疗程服用，不要自行加量、延长疗程或转给他人服用。",
  "如同时在服用其他中药、中成药或西药，复诊时须携带完整用药清单交由医生核对。",
] as const;

// 放开自由文本会带来一个新风险：模型可能把剂量级指令（「不适时加服半剂」「再加茯苓10g」）
// 写进注意事项，从而绕过药味工作台与审方链路。这条正则把该风险重新关掉——命中即丢弃该行，
// 而不是驳回整份处方（fail-safe 而非 fail-closed 到不出方）。
/**
 * 面向患者/医生的**建议正文**里不得出现剂量写法——剂量是 M04 药味表与灵犀审方的职责。
 * 导出供 M05 随访撰写层复用：同一条「正文不得带剂量」的判据不该有第二份实现。
 */
export const PRECAUTION_DOSE_LIKE = /\d+(?:\.\d+)?\s*(?:g|克|mg|毫克|ml|毫升|片|粒|袋|丸|支)/i;
// 全串锚定，避免误伤「若症状加重请遵医嘱调整」这类正常句子——只有整行就是占位语时才丢弃。
// 允许一个字段名前缀：模型最常见的占位写法不是裸的「待补充」，而是「注意事项：待补充」。
// 原实现只列了裸占位词，而它们全部短于下面 6 字的长度下限、且长度检查先行，
// 于是这条正则实际上永远命中不到——一条给人以安全感的死规则。前缀分支把它救活。
const PRECAUTION_PLACEHOLDER = /^(?:注意事项|风险提示|注意|提示|其他)?[：:，,、]?\s*(?:待检索|待确认|待补充|待评估|待完善|证据不足|遵医嘱|按说明书|无特殊|暂无|不适用|无)[。.]?$/;
// nonPharma.precautions has no evidence-id field. It may tell the clinician what to observe and
// when to seek care, but it cannot create a new drug-drug interaction interval, label a reaction as
// harmless/expected, or direct a patient-level dose change. Those claims belong to the retrieved
// label and RxAudit channels; accepting them here would turn unbound model prose into medication
// instructions. Drop the optional row and keep the audited core prescription.
const UNBOUND_MEDICATION_INSTRUCTION = /(?:(?:间隔|错开)[^。；]{0,16}(?:至少|约)?\s*\d+(?:\.\d+)?(?:\s*[～~—-]\s*\d+(?:\.\d+)?)?\s*(?:小时|分钟)|(?:属|属于|系)[^。；]{0,20}(?:正常|调整|适应)(?:反应|现象)|(?:应|可|建议)?(?:自行)?(?:减量|减药|暂停(?:用药|服药)|停药)(?:或|并|后|，|。|；|$))/;

function normalizedPrecautionKey(value: string): string {
  return value.normalize("NFKC").replace(/[\s，,。；;：:、（）()【】\[\]“”"']+/g, "");
}

/** 逐条清洗模型提交的注意事项：只丢行、绝不驳回。 */
/** 注意事项里面向孕哺人群的提示句（「如已怀孕或备孕请先告知医生」「孕期慎用」「哺乳期…」）。 */
const REPRODUCTIVE_ADVICE_LINE = /怀孕|备孕|妊娠|孕期|孕妇|哺乳/;
/** 「如已怀孕或备孕请先告知医生」这类假设小句。 */
const PREGNANCY_CONDITIONAL_CLAUSE = /如(?:已|已经|有|果|在)?(?:怀孕|妊娠)|如(?:正在)?备孕|或备孕/;
/** 只剩「（请先）告知医生／由医生确认后（方可继续）服用」、没有说是什么药什么事的条目。 */
const CONTENTLESS_DOCTOR_CONFIRMATION = /^(?:请)?(?:先|服药前|在服药前)?(?:告知|咨询)医生(?:[，,](?:由|经)?医生确认后?(?:方可|再)?(?:继续)?(?:服用|服药|用药))?[。]?$|^(?:由|经)医生确认后?(?:方可|再)?(?:继续)?(?:服用|服药|用药)[。]?$/u;
/** 讲怎么服这张方的条目（温服、饭后服、先煎、服药后观察…）。只说「继续服用原有药物」的不算。 */
const PRESCRIPTION_ADMINISTRATION_LINE = /温服|冷服|顿服|煎服|先煎|后下|包煎|烊化|本方|汤药|服药(?:后|期间|时)|饭[前后]服|空腹服|每剂/;

/**
 * 注意事项按本例收口（只删，不改写）：
 *  · 孕哺相关的条目只写给有此可能的患者：男性、未满 15 岁、已绝经者不写（见 pregnancyAdviceRelevant）；
 *  · 已确认妊娠的，不写「如已怀孕或备孕请先告知医生」这个假设小句，同一条里其余内容（「方中川贝母、桔梗孕期慎用」）照列
 *   （2026-10-14 独立评审：孕 24 周仍写「如已怀孕」）；
 *  · 红旗未解除（安全闸门 red_flag）时不写怎么服这张方——此刻要做的是急诊评估，这一页也不给剂量
 *   （2026-10-14 独立评审：嗜睡、答非所问的急症仍嘱「本方宜温服」「服药后注意观察神志」）。
 * 没有病例信息（直接调编译器）时不过滤。
 */
function casePrecautions(precautions: readonly string[], caseState: CaseState | undefined): string[] {
  precautions = populationMatchedPrecautions(precautions, caseState);
  if (!caseState) return [...precautions];
  precautions = currentMedicationPrecautions(precautions, clinicalGroundingText(caseState));
  if (!pregnancyAdviceRelevant(caseState)) precautions = precautions.filter((item) => !REPRODUCTIVE_ADVICE_LINE.test(item));
  else if (assessPregnancyState(clinicalGroundingText(caseState)).status === "positive" || pregnancyPainOrBleedingSignal(caseState)) {
    // 已确认妊娠，或停经伴腹痛、阴道出血已按早孕/异位妊娠急症转诊的（与闸门产科红旗同一判据；第四十轮 11.05 病历17）：不写「如已怀孕/备孕」的假设小句。
    // 去掉假设小句后只剩「请先告知医生，由医生确认后方可继续服用」这种没有内容的话时整条不留（同轮病历11 本机复测）。
    precautions = precautions.map((item) => withoutClauses(item, PREGNANCY_CONDITIONAL_CLAUSE))
      .filter((item) => item && !CONTENTLESS_DOCTOR_CONFIRMATION.test(item));
  }
  // 病历写明已断奶、不哺乳（哺乳读法为否认）时，不写「如正在哺乳请先告知医生」这个假设小句（第四十六轮复核 n06、m22、m31：婚育史「已断奶2年」）。
  if (assessLactationState(clinicalGroundingText(caseState)).status === "negative") {
    precautions = precautions.map((item) => withoutClauses(item, LACTATION_CONDITIONAL_CLAUSE))
      .filter((item) => item && !CONTENTLESS_DOCTOR_CONFIRMATION.test(item));
  }
  if (caseState.safetyGate?.status === "red_flag") precautions = precautions.filter((item) => !PRESCRIPTION_ADMINISTRATION_LINE.test(item));
  // 写给某一年龄段的条目只写给这个年龄段（2026-10-17：24 岁体健的感冒患者注意事项里写「高龄或体弱者起身宜缓，防跌倒」，独立评审判套话）。
  const age = authoritativePatientAgeYears(caseState);
  // 年龄未知、病历里也没有写老年的，同样不写给老年人的条目（第六十轮，r1077 样张 R046：病历没有年龄，注意事项写「高龄或体弱者服药宜少量多次，起身宜缓，防跌倒」）。
  if ((age != null && age < 60) || (age == null && !ELDERLY_ADVICE_LINE.test(clinicalGroundingText(caseState)))) precautions = precautions.filter((item) => !ELDERLY_ADVICE_LINE.test(item));
  if (age != null && age >= 18) precautions = precautions.filter((item) => !CHILD_ADVICE_LINE.test(item));
  return [...precautions];
}

/** 测试用：注意事项按本例收口（casePrecautions）。 */
export const casePrecautionsForTest = (precautions: readonly string[], caseState: CaseState): string[] => casePrecautions(precautions, caseState);
/** 「如正在哺乳…」「哺乳期请先告知…」这类假设小句（哺乳读法为否认时去掉）。 */
const LACTATION_CONDITIONAL_CLAUSE = /(?:如|若|如果)(?:正在|仍在|目前)?哺乳|哺乳(?:期间|期)?(?:的话)?请/u;
/** 写给老年人的条目（「高龄或体弱者起身宜缓」「老年人服药后…」）。 */
const ELDERLY_ADVICE_LINE = /高龄|老年|老人/;
/** 写给儿童的条目（「小儿服药宜少量多次」「患儿…」）。 */
const CHILD_ADVICE_LINE = /小儿|儿童|婴幼儿|患儿|婴儿/;

/** 去掉命中的小句（逗号、分号、句号分隔），其余原样；全部命中时返回空串。 */
function withoutClauses(line: string, pattern: RegExp): string {
  if (!pattern.test(line)) return line;
  const joined = line.split(/(?<=[，,；;。])/).filter((clause) => !pattern.test(clause)).join("").replace(/[，,；;]+$/, "").trim();
  return joined && !/[。！？!?]$/.test(joined) ? `${joined}。` : joined;
}

/**
 * 注意事项写「方中有某药」而该药不在本方药味里（2026-10-14 独立评审：处方已去白芥子，注意事项仍写
 *「方中法半夏、白芥子偏温燥」）。只看「方中 / 本方含 / 本方有…」引出的那一小句——那是在说本方的组成；
 *「不宜同服藜芦、五灵脂」「忌萝卜」这类配伍与忌口提示说的是方外之物，不在此列。命中则整条丢掉（只删不改）。
 */
const PRECAUTION_FORMULA_CONTENT_LEAD = /(?:方中|本方(?:含|有|中|所含|所用)|处方中|药中含)/;
// 「方中人参不宜与藜芦、五灵脂同服」：跟在禁忌词后面的药（及其顿号并列）是方外之物，不算本方组成。
const PRECAUTION_AVOID_LEAD = /(?:不宜|不可|不得|忌|勿|避免|慎)[^，。；,;]{0,3}$/;
export function precautionNamesHerbOutsideFormula(line: string, prescribedIdentities: ReadonlySet<string>): boolean {
  if (prescribedIdentities.size === 0) return false;
  return line.split(/[，,；;。！？!?]/).some((clause) => {
    const lead = clause.match(PRECAUTION_FORMULA_CONTENT_LEAD);
    if (!lead || lead.index == null) return false;
    const tail = clause.slice(lead.index + lead[0].length);
    let previousEnd = -1;
    let previousAvoided = false;
    for (const mention of formulaAnalysisHerbMentions(tail)) {
      const avoided: boolean = PRECAUTION_AVOID_LEAD.test(tail.slice(0, mention.start)) ||
        (previousAvoided && /^[、和及或与]$/.test(tail.slice(previousEnd, mention.start)));
      previousEnd = mention.end;
      previousAvoided = avoided;
      if (!avoided && !prescribedIdentities.has(canonicalTcmHerbIdentity(mention.token))) return true;
    }
    return false;
  });
}

/**
 * 注意事项说「方中有某药」而该药已不在最终处方里：只去掉这个药名（连同它旁边的一个顿号或连词），同一条的其余内容照留
 *（2026-10-19 留出例 S145：「方中黄柏、苍术苦寒燥烈，胃脘不适者请告知医生调整」，苍术在编译之后被剔出本方，
 * 这一条原样交付）。这一小句里一味本方的药都不剩时，删掉这一小句（它讲的只是不在方中的药），同一条别的小句照留（「如正在哺乳请先告知医生」），什么都不剩时整条删掉。「二药」「三味」按剩下的味数改写，
 * 剩一味时去掉数量词。方外之物（「不宜同服藜芦」）与 precautionNamesHerbOutsideFormula 同一判法，不动。
 * 编译器按编译时的处方用；交付面按最终处方再用一次（编译之后还会剔药：方向不成立的加味、加减建议）。幂等。
 */
const SUBJECTLESS_CONTINUATION = /^(?:须|需|应|宜|不宜|不可|切勿|勿|要|均|皆|都|亦|也|且|并|故|按此|照此|煎药时|先煎|后下|包煎|另煎|烊化|捣碎|打碎|研末|冲服|用量)/u;
export function precautionWithoutAbsentHerbs(line: string, prescribedIdentities: ReadonlySet<string>): string {
  if (prescribedIdentities.size === 0 || typeof line !== "string") return line;
  let touched = false;
  const pieces = line.split(/(?<=[，,；;。！？!?])/u).map((piece) => {
    const lead = piece.match(PRECAUTION_FORMULA_CONTENT_LEAD);
    if (!lead || lead.index == null) return piece;
    const tailStart = lead.index + lead[0].length;
    const tail = piece.slice(tailStart);
    const absent: Array<{ start: number; end: number }> = [];
    let present = 0;
    let previousEnd = -1;
    let previousAvoided = false;
    for (const mention of formulaAnalysisHerbMentions(tail)) {
      const avoided: boolean = PRECAUTION_AVOID_LEAD.test(tail.slice(0, mention.start)) ||
        (previousAvoided && /^[、和及或与]$/.test(tail.slice(previousEnd, mention.start)));
      previousEnd = mention.end;
      previousAvoided = avoided;
      if (avoided) continue;
      if (prescribedIdentities.has(canonicalTcmHerbIdentity(mention.token))) present += 1;
      else absent.push(mention);
    }
    if (absent.length === 0) return piece;
    touched = true;
    // 这一小句只讲不在方中的药：整小句去掉，同一条里别的小句（「如正在哺乳请先告知医生」）照留。
    if (present === 0) return "";
    let kept = tail;
    for (const span of [...absent].sort((left, right) => right.start - left.start)) {
      const before = kept.slice(0, span.start);
      const after = kept.slice(span.end);
      kept = /[、和及与]$/u.test(before) ? `${before.slice(0, -1)}${after}`
        : /^[、和及与]/u.test(after) ? `${before}${after.slice(1)}`
          : `${before}${after}`;
    }
    kept = kept.replace(/[二两三四五六七八九](药|味)(?!子)/u, (_match, unit: string) => present >= 2 ? `${["", "", "二", "三", "四", "五", "六", "七", "八", "九"][present]}${unit}` : "");
    return `${piece.slice(0, tailStart)}${kept}`;
  });
  if (!touched) return line;
  // 删掉的小句是这一句的主语（「方中制半夏有毒，须经炮制并按医嘱服用，不可自行加量或久服。」），同一句后面没有主语、
  // 接着讲这味药的小句（以「须/应/宜/不可/勿/按此…」开头，构词式闭集）一并去掉，不留「须经炮制并按医嘱服用…」这种残句
  //（2026-10-19 Claude 评审 M 集 MTCMB-59）。句号之后的另一句照留。
  let subjectDropped = false;
  const originals = line.split(/(?<=[，,；;。！？!?])/u);
  for (let index = 0; index < pieces.length; index += 1) {
    const original = originals[index] ?? "";
    if (pieces[index] === "" && original.trim()) { subjectDropped = true; continue; }
    if (subjectDropped && SUBJECTLESS_CONTINUATION.test(pieces[index].trim()) &&
        !formulaAnalysisHerbMentions(pieces[index]).some((mention) => prescribedIdentities.has(canonicalTcmHerbIdentity(mention.token)))) {
      const end = /[。！？!?]$/u.test(pieces[index]);
      pieces[index] = "";
      if (end) subjectDropped = false;
      continue;
    }
    subjectDropped = false;
  }
  const joined = pieces.join("").replace(/^[，,；;。\s]+/u, "").replace(/[，,；;]+(?=。|$)/u, "").trim();
  if (!/[\u4e00-\u9fff]{4,}/u.test(joined)) return "";
  return /[。！？!?]$/u.test(joined) ? joined : `${joined}。`;
}

/** 与编译器逐条丢弃的顺序一致。一个条目命中多个规则时，只取首先起作用的一条。 */
export function m04PrecautionSafetyIssue(text: string) {
  if (PRECAUTION_DOSE_LIKE.test(text)) return "dose_like" as const;
  if (patientInstructionProhibitionsIn(text).length > 0) return "prohibited_instruction" as const;
  if (UNBOUND_MEDICATION_INSTRUCTION.test(text)) return "unbound_instruction" as const;
  return undefined;
}

export const M04_PRECAUTION_LIMIT = 6;

function normalizeSubmittedPrecautions(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const raw of value) {
    if (typeof raw !== "string") continue;
    const text = (rewriteAllowed("mc.precautionText") ? sanitizeUnverifiedClinicalNarrative(raw) : raw).trim();
    if (text.length < (rewriteAllowed("mc.precautionText") ? 6 : 2) || text.length > 200) continue;
    if (rewriteAllowed("mc.precautionText") && PRECAUTION_PLACEHOLDER.test(text)) continue;
    if (m04PrecautionSafetyIssue(text)) continue;
    const key = normalizedPrecautionKey(text);
    if (rewriteAllowed("mc.precautionText") && (!key || seen.has(key))) continue;
    seen.add(key);
    kept.push(text);
    if (kept.length >= M04_PRECAUTION_LIMIT) break;
  }
  return kept;
}

/** 从签名 M03 里取一个可用于纵向比较的患者事实锚点。 */
function priorFactAnchor(prior?: ClinicalReasoningResultV2 | null): string | undefined {
  if (!prior) return undefined;
  const strings = (value: unknown): string[] =>
    Array.isArray(value)
      ? value.filter((item): item is string => typeof item === "string" && Boolean(item.trim()))
      : [];
  return [
    ...strings(prior.westernDiagnosis?.primary?.supportingFacts),
    ...strings(prior.overview?.primarySyndromeBasis),
    ...(Array.isArray(prior.pathogenesis?.chain)
      ? prior.pathogenesis.chain.flatMap((node) => strings([node.patientFact, node.syndromeEvidence]))
      : []),
  ].find((value) => {
    const clean = value.trim();
    return clean.length >= 2 && clean.length <= 240;
  })?.trim();
}

/** 确定性兜底：即便模型一条注意事项都没给出（或全被过滤），输出仍恒为非空。 */
function deterministicPrecautions(prior?: ClinicalReasoningResultV2 | null): string[] {
  const anchor = priorFactAnchor(prior)?.replace(/[。；;]+$/g, "");
  return [
    ...(anchor ? [`请留意${anchor}的变化；若明显加重或持续无改善，应提前复诊由医生复评。`] : []),
    ...BASELINE_PRECAUTIONS,
  ].slice(0, 6);
}

/** Coerce an unambiguous positive-integer regimen value (1, "1", "每日1剂", "一日2次", "2次/日")
 *  to a number; anything unclear returns undefined so the contract can fail closed. */
function coerceRegimenPositiveInt(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 30) return value;
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  const match = /^(?:每日|一日|每天|1日)?\s*([1-9]\d?)\s*(?:剂|次|遍|袋|包)?\s*(?:\/|每)?\s*(?:日|天)?$/.exec(text);
  if (!match) return undefined;
  const n = Number.parseInt(match[1], 10);
  return n >= 1 && n <= 30 ? n : undefined;
}

/** Providers often carry the frequency only inside the decoction method free text
 *  ("水煎服，每日1剂，早晚分2次温服"). When the structured dosesPerDay /
 *  administrationTimesPerDay fields are absent, extract the value from the model's own method
 *  text — deterministic extraction, never invention; no match means the contract still fails
 *  closed. */
function deriveRegimenFromMethodText(method: string | undefined): { dosesPerDay?: number; administrationTimesPerDay?: number } {
  if (!method) return {};
  const out: { dosesPerDay?: number; administrationTimesPerDay?: number } = {};
  const doses = /(?:每日|一日|每天|日)\s*([123一二三])\s*剂/.exec(method);
  if (doses) {
    const map: Record<string, number> = { "1": 1, "2": 2, "3": 3, 一: 1, 二: 2, 两: 2, 三: 3 } as never;
    out.dosesPerDay = map[doses[1]] ?? map[doses[1]?.replace("两", "二")];
  }
  const times = /(?:分\s*([123456两二三四五六])\s*次|早晚分服|分早晚(?:两次)?(?:温服|服用)?|([123456])\s*次分服)/.exec(method);
  if (times) {
    const raw = times[1] || times[2] || (times[0].includes("早晚") ? "2" : undefined);
    const map: Record<string, number> = { "1": 1, "2": 2, "3": 3, "4": 4, "5": 5, "6": 6, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6 } as never;
    if (raw && map[raw]) out.administrationTimesPerDay = map[raw];
  }
  return out;
}

const PatentAndWesternProposalSchema = z.object({
  type: z.enum(["西药", "中成药"]),
  name: z.string().min(1).max(300),
  specification: z.preprocess(normalizeModelNullableText, z.string().max(300).nullable().optional()).transform((value) => value ?? null),
  singleDose: z.preprocess(normalizeModelNullableText, z.string().max(300).nullable().optional()).transform((value) => value ?? null),
  frequency: z.preprocess(normalizeModelNullableText, z.string().max(300).nullable().optional()).transform((value) => value ?? null),
  route: z.preprocess(normalizeModelNullableText, z.string().max(300).nullable().optional()).transform((value) => value ?? null),
  administrationTiming: z.preprocess(normalizeModelNullableText, z.string().max(300).nullable().optional()).transform((value) => value ?? null),
  usageBoundary: z.string().min(1).max(800),
  course: z.preprocess(normalizeModelNullableText, z.string().max(500).nullable().optional()).transform((value) => value ?? null),
  positioning: z.enum(["联合治疗", "替代方案", "短期对症", "需医生评估"]),
  correspondingProblem: z.string().min(1).max(800),
  evidenceId: z.string().regex(/^(?:EVID|LOCAL)-INST-\d{3}$/),
  evidenceFingerprint: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  evidenceSource: z.string().max(800).optional(),
  relationship: z.string().min(1).max(800),
  riskNote: z.string().min(1).max(1000),
});

export function normalizeTextbookEntryId(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isInteger(value) && value > 0) return `E${value}`;
  if (typeof value !== "string") return undefined;
  return /[Ee]\s*(\d{1,3})/u.exec(value) ? `E${/[Ee]\s*(\d{1,3})/u.exec(value)?.[1]}` : undefined;
}

export const M04ProposalSchema = z.object({
  schemaVersion: z.literal("tcm-cdss-m04-proposal-v1"),
  candidate: z.object({
    name: z.string().min(1).max(300),
    // therapyMatch is M03-owned; other optional prose retains valid individualized model wording.
    // Keep the normalization at the
    // field boundary as well as in normalizeM04ProposalInput: targeted repair responses have been
    // observed reaching this schema with object-shaped prose even though every clinical field was
    // otherwise valid. An unambiguous scalar wrapper is kept; ambiguous prose is omitted. Core
    // herb, dose, role, target and regimen fields remain strict and cannot use this path.
    therapyMatch: z.preprocess(unwrapSingleText, z.string().min(1).max(1200).optional()),
    applicable: z.preprocess(unwrapSingleText, z.string().min(1).max(1200).optional()),
    notApplicable: z.preprocess(unwrapSingleText, z.string().min(1).max(1200).optional()),
    herbs: z.array(z.object({
      name: z.string().min(1).max(120),
      processing: z.preprocess(normalizeModelNullableText, z.string().max(120).nullable()),
      dose: z.string().min(1).max(120),
      role: z.preprocess(normalizePrescriptionRole, z.enum(["君", "臣", "佐", "使"])),
      targetKind: z.enum(["pathogenesis_node", "formula_structure"]),
      targetRef: z.string().min(1).max(20),
      structureRole: z.enum(["middle_jiao_support", "harmonize", "guide", "temper"]).nullable().optional().transform((value) => value ?? null),
      isToxic: z.boolean().optional().catch(false),
      /**
       * 该药在本方中的作用（2026-08-11 线上实测补回）。
       *
       * 提示词模板一直在向模型要这个字段（diagnosis-prompts 的 `"function":"该药在本方中承担的具体作用"`），
       * 但 schema 从来没有声明它，zod 默认剥掉未声明键——模型写的方义被静默丢弃，
       * 编译器再无条件覆写成一句「由服务端知识库生成」。医生看到的就是这句零内容自述。
       * 要了又扔，是这条缺陷的全部成因。
       *
       * 补回它**不放宽任何证据边界**：模型文本仍要过 herbFunctionMatchesKnowledge——
       * 那正是合同层用的同一个导出谓词。最终交付值只有三种：过 KB 谓词的模型文本、
       * KB 对齐串、或修复耗尽后的受控角色兜底句。反而是今天在交付一句服务端自造、零证据的话。
       */
      function: z.string().min(2).max(300).optional(),
      // Internal proposal evidence only. Public herb rows are constructed explicitly below.
      symptomScope: z.enum(["main", "independent", "secondary"]).optional().catch(undefined),
      symptomQuote: z.string().max(100).optional().catch(undefined),
      decoctionRequirement: z.preprocess(
        normalizeModelNullableText,
        z.string().max(200).nullable().optional(),
      ).transform((value) => value ?? undefined),
    })).min(1).max(50),
    formulaAnalysis: z.preprocess(unwrapSingleText, z.string().min(1).max(4000).optional()),
    decoction: z.object({
      doseCount: z.string().min(1).max(120).refine((value) => controlledDoseCount(value) != null),
      dosesPerDay: z.number().int().min(1).max(3),
      administrationTimesPerDay: z.number().int().min(1).max(6),
      method: z.string().min(1).max(1000).optional(),
      course: z.string().min(1).max(1000).refine((value) => controlledCourseDays(value) != null),
      followUpNode: z.string().min(1).max(1000).optional(),
    }),
  }),
  patentAndWestern: z.array(PatentAndWesternProposalSchema).max(6).default([]),
  modifications: z.array(z.object({
    trigger: z.string().min(2).max(500),
    targetRef: z.string().regex(/^P\d{1,2}$/),
    // 本症病机：触发症状自身的病机，一句话（2026-09-29 甲方测评 2.2）。此前「对应病机」一律由服务端
    // 把 targetRef 节点的整段原文贴进来，兼症不在任何节点里时只能挤进最近的节点——
    // 「益智（小便清长）→ 脾气虚弱…便溏」。可选：缺省或不合格时服务端退回节点主干。
    symptomPathogenesis: z.preprocess(unwrapSingleText, z.string().min(2).max(80).optional()),
    actionType: z.enum(["add", "remove", "adjust"]),
    herbName: z.string().min(1).max(120),
    // 选自【教材加减】时的条目编号（E3）：服务端按编号取教材的条件，不再按字面把模型抄回来的话对回教材（第三十三轮）。
    // 模型有时写成数字、null 或把提示词的说明抄进来：认得出编号就用，认不出当没写（第三十五轮 C018：这一个键写错，整张处方退回重写再超时，成了不给剂量）。
    textbookEntry: z.preprocess(normalizeTextbookEntryId, z.string().max(8).optional()),
    // 加味的建议剂量（2026-10-13，甲方 10.12 测评：加减没有剂量，还带一句「请在药味工作台确定剂量」）。
    // 模型写单一数值加 g；服务端按药典范围核对（越界夹到边界，儿童再按年龄分数折算），不合格式则按范围取常用量。
    dose: z.string().max(20).optional(),
    reason: z.string().min(2).max(800),
  })).max(4).default([]),
  modificationReview: z.object({
    submittedCount: z.number().int().min(0).max(30),
    retainedCount: z.number().int().min(0).max(30),
    droppedCount: z.number().int().min(0).max(30),
    droppedReason: z.string().max(1200).nullable(),
    droppedReasons: z.array(z.object({
      code: z.string().min(1).max(80),
      count: z.number().int().min(1).max(30),
      message: z.string().min(1).max(300),
    })).max(12),
  }).optional(),
  nonPharma: M04NonPharmaProposalSchema,
}).superRefine((proposal, context) => {
  const seenHerbs = new Map<string, number>();
  proposal.candidate.herbs.forEach((herb, index) => {
    const key = canonicalTcmHerbIdentity(herb.name);
    const firstIndex = seenHerbs.get(key);
    if (firstIndex != null) {
      context.addIssue({
        code: "custom",
        path: ["candidate", "herbs", index, "name"],
        message: `药味与第${firstIndex + 1}行属于同一标准规范身份（含别名或同源炮制品），必须合并为一个明确剂量；当前协议未提供并列炮制品的结构化理由字段`,
      });
    } else {
      seenHerbs.set(key, index);
    }
  });
  if (proposal.candidate.decoction.administrationTimesPerDay < proposal.candidate.decoction.dosesPerDay) {
    context.addIssue({
      code: "custom",
      path: ["candidate", "decoction", "administrationTimesPerDay"],
      message: "每日分服次数不得少于每日剂数",
    });
  }
  if (prescriptionRegimenIssue(
    proposal.candidate.decoction.doseCount,
    proposal.candidate.decoction.course,
    proposal.candidate.decoction.dosesPerDay,
  ) === "course_inconsistent") {
    context.addIssue({
      code: "custom",
      path: ["candidate", "decoction", "course"],
      message: "总剂数必须等于每日剂数乘以疗程天数",
    });
  }
});

export type M04Proposal = z.infer<typeof M04ProposalSchema>;
export type EvidenceBoundMedicineProposal = M04Proposal["patentAndWestern"][number];

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function unwrapSingleText(value: unknown): string | undefined {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed || undefined;
  }
  if (Array.isArray(value)) {
    return value.length === 1 ? unwrapSingleText(value[0]) : undefined;
  }
  if (!isRecord(value)) return undefined;
  const candidates = ["value", "text", "name", "label", "herbName", "formulaName", "nodeId", "targetRef", "ref", "id", "code"]
    .map((key) => unwrapSingleText(value[key]))
    .filter((item): item is string => Boolean(item));
  return new Set(candidates).size === 1 ? candidates[0] : undefined;
}

function normalizeDose(value: unknown): unknown {
  if (typeof value === "string") return value.trim();
  if (!isRecord(value)) return value;
  const amount = value.value ?? value.amount ?? value.dose;
  const unit = unwrapSingleText(value.unit ?? value.doseUnit);
  if (typeof amount === "string" && /\p{L}/u.test(amount)) return amount.trim();
  if ((typeof amount === "number" || (typeof amount === "string" && /^\d+(?:\.\d+)?$/.test(amount.trim()))) && unit) {
    return `${String(amount).trim()}${unit}`;
  }
  return value;
}

type RegimenQuantity = { amount?: string | number; unit?: string };

function unwrapRegimenQuantity(value: unknown, depth = 0): RegimenQuantity {
  if (depth > 4) return {};
  if (typeof value === "number" || typeof value === "string") return { amount: value };
  if (Array.isArray(value)) return value.length === 1 ? unwrapRegimenQuantity(value[0], depth + 1) : {};
  if (!isRecord(value)) return {};
  const unit = unwrapSingleText(
    value.unit ?? value.doseUnit ?? value.countUnit ?? value.durationUnit ?? value.unitLabel,
  );
  const rawAmount = value.value ?? value.data ?? value.amount ?? value.number ?? value.count ?? value.duration ?? value.text;
  const inner = unwrapRegimenQuantity(rawAmount, depth + 1);
  return { amount: inner.amount, unit: unit || inner.unit };
}

function normalizeBoundedCount(
  value: unknown,
  allowedUnits: readonly string[],
  maximumByUnit: Readonly<Record<string, number>>,
): unknown {
  const quantity = unwrapRegimenQuantity(value);
  let text = typeof quantity.amount === "string" ? quantity.amount.trim() : "";
  if (
    quantity.unit &&
    (typeof quantity.amount === "number" || (typeof quantity.amount === "string" && /^\d+(?:\.\d+)?$/.test(quantity.amount.trim())))
  ) {
    text = `${String(quantity.amount).trim()}${quantity.unit}`;
  }
  const compact = text.replace(/\s+/g, "");
  const unit = allowedUnits.find((candidate) => compact.endsWith(candidate));
  if (!unit) return value;
  const rawAmountText = compact.slice(0, -unit.length);
  const amountText = normalizeSmallChineseCount(rawAmountText) || rawAmountText;
  if (!/^\d+(?:\.\d+)?(?:[-至~～]\d+(?:\.\d+)?)?$/.test(amountText)) return value;
  const amounts = amountText.split(/[-至~～]/).map(Number);
  const maximum = maximumByUnit[unit];
  if (!amounts.every((amount) => Number.isFinite(amount) && amount > 0 && amount <= maximum)) return value;
  if (amounts.length === 2 && amounts[0] > amounts[1]) return value;
  return `${amountText}${unit}`;
}

function normalizeSmallChineseCount(value: string): string | undefined {
  if (/^\d+(?:\.\d+)?$/.test(value)) return value;
  const digits: Record<string, number> = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  if (value in digits) return String(digits[value]);
  if (value === "十") return "10";
  const teen = value.match(/^十([一二两三四五六七八九])$/);
  if (teen) return String(10 + digits[teen[1]]);
  const tens = value.match(/^([二两三])十([一二两三四五六七八九])?$/);
  if (tens) return String(digits[tens[1]] * 10 + (tens[2] ? digits[tens[2]] : 0));
  return undefined;
}

function normalizeUnitlessCount(value: unknown, unit: "剂" | "日", maximum: number): unknown {
  const raw = unwrapRegimenQuantity(value).amount;
  const token = typeof raw === "number" ? String(raw) : typeof raw === "string" ? raw.trim() : "";
  const normalized = normalizeSmallChineseCount(token);
  if (!normalized) return value;
  const amount = Number(normalized);
  return Number.isInteger(amount) && amount > 0 && amount <= maximum ? `${amount}${unit}` : value;
}

function unwrapRegimenRecord(value: unknown, depth = 0): Record<string, unknown> | undefined {
  if (depth > 3) return undefined;
  if (Array.isArray(value)) return value.length === 1 ? unwrapRegimenRecord(value[0], depth + 1) : undefined;
  if (typeof value === "string" && value.trim().startsWith("{")) {
    try {
      return unwrapRegimenRecord(JSON.parse(value), depth + 1);
    } catch {
      return undefined;
    }
  }
  if (!isRecord(value)) return undefined;
  const entries = Object.entries(value);
  if (entries.length === 1 && /^(?:value|data|regimen|decoction)$/.test(entries[0][0])) {
    return unwrapRegimenRecord(entries[0][1], depth + 1) || value;
  }
  return value;
}

function normalizeDoseCount(value: unknown): unknown {
  const normalized = normalizeBoundedCount(value, ["剂"], { 剂: 30 });
  return normalized === value ? normalizeUnitlessCount(value, "剂", 30) : normalized;
}

function normalizeCourse(value: unknown): unknown {
  const normalized = normalizeBoundedCount(value, ["日", "天", "周"], { 日: 90, 天: 90, 周: 12 });
  return normalized === value ? normalizeUnitlessCount(value, "日", 90) : normalized;
}

function normalizeModificationAction(value: unknown): "add" | "remove" | "adjust" | undefined {
  const raw = unwrapSingleText(value)?.toLowerCase().replace(/[\s_（）()【】\[\]:：-]/g, "");
  if (!raw) return undefined;
  if (/^(?:add|加|加入|添加|增加|增添|加味)$/.test(raw)) return "add";
  if (/^(?:remove|delete|减|减去|去除|删除|撤除|去掉)$/.test(raw)) return "remove";
  if (/^(?:adjust|调整|调量|调整剂量|增减剂量|剂量调整)$/.test(raw)) return "adjust";
  return undefined;
}

function normalizeModificationFact(value: string): string {
  return value
    .replace(/^(?:患者|主诉|现病史|问诊补充|当前|目前)[：:\s]*/g, "")
    .replace(/[\s，,。；;：:、（）()【】\[\]“”"']/g, "")
    .trim();
}

const MODIFICATION_FACT_CONCEPTS = [
  /失眠|不寐|入睡|夜醒|多梦|早醒/,
  /疼痛|头痛|胃痛|胃脘痛|腹痛|腰痛|膝痛|关节痛/,
  /乏力|疲乏|倦怠|没劲/,
  /心悸|心慌/,
  /咳嗽|咳痰|痰多/,
  /气短|气促|喘|呼吸困难/,
  /恶心|呕吐|反酸|烧心/,
  /腹泻|便溏|稀便/,
  /便秘|大便干|排便困难/,
  /头晕|眩晕/,
  /口干|口渴/,
  /怕冷|畏寒|恶寒/,
  /发热|发烧|身热/,
  /自汗|盗汗|出汗/,
  /水肿|浮肿/,
] as const;

/**
 * Modifications are current-visit symptom adjustments, not speculative future prescriptions.
 * The trigger therefore has to be a literal fact already signed by M03. This closes the whole
 * class of generic "复诊时若出现..." rows without trying to rewrite model prose into a fact.
 */
export function modificationTriggerGroundedInM03(
  trigger: string,
  prior?: ClinicalReasoningResultV2 | null,
): boolean {
  return Boolean(resolveModificationTriggerSource(trigger, prior)) || Boolean(textbookModificationForPrior(trigger, prior))
    || modelConditionalModificationForPrior(trigger, prior);
}

/**
 * 加味之间也不得相反（十八反十九畏）。两条加减各自与方中药味无反，但同一张处方页上同时列出时就是一对禁忌药：
 * 呕吐·脾胃虚寒的教材加减「呕吐较甚加半夏」「久呕…汗出肢冷加附子」（附子属乌头类，反半夏），2026-10-19 H 集 X-H-0163/0174
 * 两例原样交付（甲方验收红线「处方中出现明确禁忌药对」）。按顺序保留前一条，后一条与方中药味或已保留的加味相反时不列。
 */
export function withoutMutuallyIncompatibleAdditions<T extends { action?: string; herbName?: string }>(
  items: readonly T[],
  candidateHerbNames: readonly string[],
  dropReasons?: ModificationDropCode[],
): T[] {
  const present = [...candidateHerbNames];
  const kept: T[] = [];
  for (const item of items) {
    const herb = typeof item.herbName === "string" ? item.herbName.trim() : "";
    if (item.action === "加" && herb) {
      // 同源同向的药（瓜蒌与瓜蒌子、干姜与生姜）也不在两条加减里各加一味（tcm-same-source-herbs.source.json；第四十轮，此前只核方中药味）。
      if (modificationHerbIncompatibleWithCandidate(herb, present) || sameSourceHerbInCandidate(herb, present)) {
        dropReasons?.push("action_conflicts_with_candidate");
        continue;
      }
      present.push(herb);
    }
    kept.push(item);
  }
  return kept;
}

/** 拟加的药与方中某一味相反（十八反，含类别展开：附子属乌头类）。只看「新加的这味」参与的配对，方内原有的配对另有核对。 */
export function modificationHerbIncompatibleWithCandidate(herbName: string, candidateHerbNames: readonly string[]): boolean {
  const before = findTcmHerbPairIncompatibilities(candidateHerbNames).length;
  if (findTcmHerbPairIncompatibilities([...candidateHerbNames, herbName]).length > before) return true;
  // 十九畏也不经加减新引入（2026-10-24 甲方 100 例 C062：方含五灵脂、加减「加人参」）。十九畏在方内仍只作提示，不驳回整方；
  // 加减是可选的附加项，按知识库「提示档可用于替代药筛选」的口径不列这一行。
  const cautionsBefore = findTcmHerbPairCautions(candidateHerbNames).length;
  return findTcmHerbPairCautions([...candidateHerbNames, herbName]).length > cautionsBefore;
}

/** 教材没有给已定证型列加减时，模型写的条件式加减（tcm-textbook-syndromes.conditionalModificationWithoutTextbook）。 */
export function modelConditionalModificationForPrior(
  trigger: string,
  prior?: ClinicalReasoningResultV2 | null,
): boolean {
  if (!prior || prior.stage !== "diagnose") return false;
  return conditionalModificationWithoutTextbook(trigger);
}

/** 触发条件是已定证型在教材里的一条加减（tcm-textbook-syndromes.textbookModificationMatch）。 */
const SAME_SOURCE_GROUPS = (sameSourceHerbsJson as { groups: ReadonlyArray<{ herbs: string[] }> }).groups;
function sameSourceHerbInCandidate(herbName: string, candidateHerbNames: readonly string[]): boolean {
  return SAME_SOURCE_GROUPS.some((group) => group.herbs.some((name) => sameHerbIdentity(name, herbName)) &&
    candidateHerbNames.some((other) => !sameHerbIdentity(other, herbName) && group.herbs.some((name) => sameHerbIdentity(name, other))));
}

/** 交付的随证加减不少于这么多条（教材与模型都给不出时除外）。 */
const MIN_DELIVERED_MODIFICATIONS = 2;
/**
 * 编译时往上备到这么多个不同的条件：交付前的跨厂商核对（m04-modification-fit）还可能删行。
 * 「至少两条」按不同的条件算：同一条件拆成两味药（「若潮热甚：加白薇」「若潮热甚：加秦艽」）是一条加减（第三十三轮 12/152 份这样凑够两行）。
 */
const MODIFICATION_CONDITION_TARGET = 3;
const MAX_MODEL_MODIFICATION_ROWS = 4;
const MAX_DELIVERED_MODIFICATION_ROWS = 4;
export function distinctModificationConditions(rows: ReadonlyArray<{ trigger?: unknown }>): number {
  return new Set(rows.map((row) => String(row.trigger || "").normalize("NFKC").replace(/[\s，,。；;、]/gu, "").replace(/^(?:本例已见|若见|若|如果|如)/u, "")).filter(Boolean)).size;
}

export function textbookModificationForPrior(
  trigger: string,
  prior?: ClinicalReasoningResultV2 | null,
  herbName?: string,
) {
  if (!prior || prior.stage !== "diagnose") return undefined;
  return textbookModificationMatch(prior.overview.tcmDiseaseName || "", prior.overview.primarySyndrome || "", trigger, herbName, sameHerbIdentity, prior.overview.recommendedFormulaNames || []);
}

/**
 * 教材一条加减里寒热相配的药不能拆开用（2026-10-31，甲方 10.29 测评：脾胃虚寒「泛酸，可去饴糖，加黄连、炒吴茱萸、乌贼骨、煅瓦楞子」只留下黄连，
 * 写成「清热燥湿，泻火解毒」）。教材条目免方向核对，是因为条件说的就是证候起了变化（「若见口苦、苔黄腻，加黄连、竹茹」整条都清热）；
 * 同一条里还配了反向的药（黄连配吴茱萸），说明证候没有转向，这味药是靠配伍用的。这时与主证方向相反的那一味不单独列，该条其余的药照常可用。
 */
export function textbookEntryOpposedSide(
  herbName: string,
  entryHerbs: readonly string[],
  declaredDirection: string,
  prior: ClinicalReasoningResultV2,
): boolean {
  // 两味一组的是成方配对（交泰丸「肉桂、黄连」），由教材兜底一起补，不算拆开。
  if (entryHerbs.length <= 2) return false;
  if (!highImpactHerbDirectionIssue(herbName, declaredDirection, prior)) return false;
  const side = herbThermalSide(herbName);
  if (!side) return false;
  return entryHerbs.some((other) => !sameHerbIdentity(other, herbName) && herbThermalSide(other) === (side === "cold" ? "warm" : "cold"));
}

export type ModificationTriggerSource = {
  kind: "primary_syndrome_basis" | "pathogenesis_patient_fact" | "western_supporting_fact";
  sourceRef: string;
  sourceQuote: string;
};

function modificationFactSources(
  prior?: ClinicalReasoningResultV2 | null,
): ModificationTriggerSource[] {
  if (!prior || prior.stage !== "diagnose") return [];
  return [
    ...(prior.overview?.primarySyndromeBasis || []).map((sourceQuote, index) => ({
      kind: "primary_syndrome_basis" as const,
      sourceRef: `overview.primarySyndromeBasis[${index}]`,
      sourceQuote,
    })),
    ...(prior.pathogenesis?.chain || []).map((node, index) => ({
      kind: "pathogenesis_patient_fact" as const,
      sourceRef: `pathogenesis.chain[${index}].patientFact${node.nodeId ? `:${node.nodeId}` : ""}`,
      sourceQuote: node.patientFact,
    })),
    ...(prior.westernDiagnosis?.primary?.supportingFacts || []).map((sourceQuote, index) => ({
      kind: "western_supporting_fact" as const,
      sourceRef: `westernDiagnosis.primary.supportingFacts[${index}]`,
      sourceQuote,
    })),
  ].filter((item) => typeof item.sourceQuote === "string" && Boolean(item.sourceQuote.trim()));
}

// 三个写作入口与出处解析共用同一份候选。这里只规定能引用的位置，不能据此判断病情。
export function modificationSourceQuotes(prior?: ClinicalReasoningResultV2 | null) {
  return [...new Set(modificationFactSources(prior).map(item => item.sourceQuote))];
}

/** 与交付时的精确定位共用。不能跳过同一句话在另一处被否认的情形。 */
export function supportsModificationQuote(value: unknown, quote: string): boolean {
  if (typeof value !== "string" || !quote) return false;
  if (/[，,、。；;\n]/u.test(quote) && !affirmedClinicalSourceClauses(quote).includes(quote)) return false;
  let offset = value.indexOf(quote);
  if (offset < 0) return false;
  while (offset >= 0) {
    if (recordMentionPolarityAt(value, offset) !== "affirmed") return false;
    offset = value.indexOf(quote, offset + quote.length);
  }
  return true;
}

/** 只给出签名依据与当前病历重合的原文。不按同义词找出处，也不把各处命中拼成一句。
 * 整句能用就不再拆分。否则仅保留有明确句界的独立原句，保留顿号及同一句内的限定语。
 */
export function signedModificationQuotes(prior: ClinicalReasoningResultV2 | undefined, recordText: string): string[] {
  const current = currentPresentationText(recordText);
  const accepted = new Set<string>();
  for (const source of modificationSourceQuotes(prior)) {
    const eligible = (quote: string) => quote.length >= 2 && quote.length <= 500 &&
      supportsModificationQuote(current, quote) && supportsModificationQuote(source, quote) &&
      recordedFindingReading(current, quote) === "affirmed" && affirmedClinicalSourceClauses(quote).includes(quote);
    if (eligible(source)) accepted.add(source);
    else for (const sentence of source.split(/[。；;\n]/u)) {
      const quote = sentence.trim();
      if (eligible(quote)) accepted.add(quote);
    }
  }
  return [...accepted];
}

export function resolveModificationTriggerSource(
  trigger: string,
  prior?: ClinicalReasoningResultV2 | null,
): ModificationTriggerSource | undefined {
  if (!prior || prior.stage !== "diagnose") return undefined;
  if (/(?:^|[，,；;])\s*(?:若|如|当|一旦)|复诊时|接诊时核实|症状变化时|出现时|加重时|未缓解时|以后出现/.test(trigger)) {
    return undefined;
  }
  const normalizedTrigger = normalizeModificationFact(trigger);
  if (normalizedTrigger.length < 2) return undefined;
  const anchors = modificationFactSources(prior);
  if (pipelineMode() === "v2") {
    const fact = trigger.replace(/^本例已见[：:]?/u, "").trim();
    // 短词命中长条件、同义概念重合都不能为整行背书。原文极性在交付前再核。
    return fact.length < 2 ? undefined : anchors.find(a => a.sourceQuote.includes(fact));
  }
  return anchors.find((anchor) => {
    const normalizedAnchor = normalizeModificationFact(anchor.sourceQuote);
    return normalizedAnchor.length >= 2 &&
      (normalizedTrigger.includes(normalizedAnchor) || normalizedAnchor.includes(normalizedTrigger));
  }) || anchors.find((anchor) =>
    MODIFICATION_FACT_CONCEPTS.some((concept) =>
      concept.test(trigger) && concept.test(anchor.sourceQuote)));
}

/**
 * 加减与方中药味比对用的身份：「生」字头的生品与不带「生」字的同一味视为同一味（生地黄 = 地黄、生石膏 = 石膏、生白芍 = 白芍）。
 * 2026-10-17：消风散方中已有「地黄12g」，加减又写「若风团颜色鲜红：加生地黄12g」（甲方标准病历 9，独立评审两次判不通过）——
 * canonicalTcmHerbIdentity 按药典把地黄与熟地黄分开，也就把生地黄当成了另一味。只去掉至少还剩两个字的「生」：生姜、生地不受影响；
 * 熟地黄、炙甘草这类炮制品仍是另一味（生熟地同用是成法）。
 */
export function modificationHerbIdentity(name: string): string {
  const stripRaw = (value: string) => value.length >= 3 && value.startsWith("生") ? value.slice(1) : value;
  // 先按原写法去「生」，再在规范名上去一次（「生地」规范成「生地黄」之后才够三个字）。
  return canonicalTcmHerbIdentity(stripRaw(canonicalTcmHerbIdentity(stripRaw(name.trim()))));
}

type ModificationDropCode =
  | "malformed"
  | "contains_unaudited_dose"
  | "trigger_not_current_fact"
  | "trigger_not_present"
  | "trigger_not_symptom"
  | "unknown_herb"
  | "invalid_target"
  | "action_conflicts_with_candidate"
  | "bounded_limit"
  | "direction_conflict"
  | "special_population_conflict"
  | "incidental_sedative"
  | "trigger_contradicts_record"
  | "trigger_outside_population"
  | "record_caution_conflict"
  | "allergen_conflict"
  | "incidental_digestive"
  | "trigger_is_emergency_sign"
  | "no_dose_basis"
  | "clinician_dosed_regulated_herb";

const MODIFICATION_DROP_MESSAGES: Readonly<Record<ModificationDropCode, string>> = {
  malformed: "条目缺少触发事实、病机引用、动作、药名或理由",
  contains_unaudited_dose: "条件性加减夹带了未经审方的具体剂量",
  trigger_not_current_fact: "触发条件不能回溯到本次病历已确认的当前事实",
  trigger_not_present: "条件所说的表现本例眼下没有，是备用加减，不列入本次加减",
  trigger_not_symptom: triggerPolicy.notFindingExplanation,
  unknown_herb: "该药味不在标准药材资料的收录范围",
  invalid_target: "所引病机不属于本次已确认的病机",
  action_conflicts_with_candidate: "增减动作与当前处方药味状态冲突",
  bounded_limit: "超过单次最多展示 4 条随症加减的安全边界",
  direction_conflict: "拟加药味与已锁定病机或治法方向冲突",
  special_population_conflict: "拟加药味与本例人群或状态冲突（药典孕妇禁用、妊娠/哺乳/儿童高风险、活动性出血时的活血化瘀药等），不宜加入",
  incidental_sedative: "睡眠差随主病而来，治主病即可，不另加安神药",
  trigger_contradicts_record: "触发条件与病历已记录的内容相反",
  trigger_outside_population: "触发条件是本例患者的性别或生育期不会出现的症状",
  record_caution_conflict: "拟加药味的教材【使用注意】与本例已记录的情况相抵",
  allergen_conflict: "拟加药味与病历记录的过敏原同源，不宜加入",
  incidental_digestive: "纳差随主病而来，治主病即可，不另加消食药",
  trigger_is_emergency_sign: "这一表现是本例急危重情况的表现，须先急诊处置，不作随证加减",
  no_dose_basis: "拟加药味没有药典或参考用量可依，不列入加减",
  clinician_dosed_regulated_herb: "须由医生单独定量的管制、毒性或濒危药材，不作为随证加减",
};

type ModificationRelevanceTable = {
  conditionLeadPattern: string;
  conditionSplitPattern: string;
  qualifierSuffixes: string[];
  termLeadPrefixes: string[];
  patternTermEndings: string[];
  patternTermMarkers: string[];
  equivalents: Record<string, string[]>;
  maleOnlyTerms: string[];
  femaleReproductiveTerms: string[];
  incidentalAppetite?: { appetiteTerms: string[]; digestiveScopeMarkers: string[]; digestiveCategories: string[] };
  emergencySignTriggers?: { terms: string[] };
  ascendingDescendingConflicts?: Array<{ syndromeMarkers: string[]; herbCategories: string[]; exceptHerbs?: string[] }>;
};
const MODIFICATION_RELEVANCE = modificationRelevanceJson as unknown as ModificationRelevanceTable;
const CONDITION_LEAD = new RegExp(MODIFICATION_RELEVANCE.conditionLeadPattern, "u");
const CONDITION_SPLIT = new RegExp(MODIFICATION_RELEVANCE.conditionSplitPattern, "u");

/**
 * 随证加减触发条件里的症状词（tcm-modification-relevance.source.json）：去掉「若/兼见」引导词，按顿号、连词切开，
 * 去掉「甚/明显/较多」这类程度词；「肾阴亏虚」「热偏重」这类病机说法不算症状词。单字只认同义表里有的（痒）。
 */
export function modificationConditionSymptomTerms(trigger: string): string[] {
  const text = String(trigger || "").normalize("NFKC").trim().replace(CONDITION_LEAD, "").replace(/[。；;，,\s]+$/u, "");
  const terms = new Set<string>();
  for (const rawPart of text.split(CONDITION_SPLIT)) {
    let part = rawPart.trim();
    for (let changed = true; changed;) {
      changed = false;
      for (const suffix of MODIFICATION_RELEVANCE.qualifierSuffixes) {
        if (part.length > suffix.length && part.endsWith(suffix)) { part = part.slice(0, -suffix.length); changed = true; }
      }
      for (const prefix of MODIFICATION_RELEVANCE.termLeadPrefixes) {
        if (part.length > prefix.length && part.startsWith(prefix)) { part = part.slice(prefix.length); changed = true; }
      }
    }
    if (!part || part.length > 6) continue;
    if (part.length < 2 && !MODIFICATION_RELEVANCE.equivalents[part]) continue;
    if (MODIFICATION_RELEVANCE.patternTermEndings.some((ending) => part.endsWith(ending))) continue;
    if (MODIFICATION_RELEVANCE.patternTermMarkers.some((marker) => part.includes(marker))) continue;
    terms.add(part);
  }
  return [...terms];
}

/** 借来的教材行条件与本例已记表现是否相关：症状词（四字词再拆两半）至少一个被病历肯定记载（身体功能泛称不算）。 */
export function textbookFillConditionRelated(condition: string, recordText: string): boolean {
  const generic = new Set<string>((triggerPolicy as { fillRelationGenericTerms?: string[] }).fillRelationGenericTerms || []);
  const base = modificationConditionSymptomTerms(condition);
  const plain = String(condition || "").replace(/[^\u4e00-\u9fff]/gu, "");
  const pieces = [...base, ...[...base, plain].flatMap((term) => term.length === 4 ? [term.slice(0, 2), term.slice(2)] : []),
    ...plain.split(/[、，,]/u)];
  // 两三字的词允许病历里中间隔一两个字（「腰酸」对「腰部酸痛」），同一子句、肯定语境。
  const looselyAffirmed = (term: string) => {
    if (recordAffirmsTerm(recordText, term)) return true;
    if (term.length < 2 || term.length > 3) return false;
    const pattern = new RegExp([...term].map((char) => char.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")).join("[^，,。；;、\\s]{0,2}"), "gu");
    for (const match of String(recordText || "").matchAll(pattern)) if (clauseLocalMentionPolarityAt(recordText, match.index ?? 0) === "affirmed") return true;
    return false;
  };
  return [...new Set(pieces)].some((term) => term.length >= 2 && !generic.has(term) && looselyAffirmed(term));
}

/** 教材行是否属于本病（病名或别名一致；「血证（便血）」对「血证」）。 */
function textbookFillRowOfDisease(row: { disease?: string; diseaseAliases?: readonly string[] }, diseaseName: string): boolean {
  const core = String(diseaseName || "").replace(/[（(].*?[)）]/gu, "").trim();
  if (!core) return false;
  return [row.disease, ...(row.diseaseAliases || [])].some((name) => typeof name === "string" && name.replace(/[（(].*?[)）]/gu, "").trim() === core);
}

/** 条件里写的寒热征象与病历肯定记载的寒热相反（《中医诊断学》寒证/热证表现分维度闭集，tcm-cold-heat-signs.source.json）。 */
export function textbookFillConditionOpposesRecordedColdHeat(condition: string, recordText: string): boolean {
  const dims = (coldHeatSignsJson as { dimensions: Array<{ cold?: string; heat?: string }> }).dimensions;
  const has = (text: string, side: "cold" | "heat", affirmedOnly: boolean) => dims.some((dim) => {
    const pattern = dim[side];
    if (!pattern) return false;
    for (const match of String(text || "").matchAll(new RegExp(pattern, "gu"))) {
      if (!affirmedOnly || clauseLocalMentionPolarityAt(text, match.index ?? 0) === "affirmed") return true;
    }
    return false;
  });
  const conditionHeat = has(condition, "heat", false), conditionCold = has(condition, "cold", false);
  const recordHeat = has(recordText, "heat", true), recordCold = has(recordText, "cold", true);
  return (conditionHeat && !conditionCold && recordCold && !recordHeat) || (conditionCold && !conditionHeat && recordHeat && !recordCold);
}

/** D1 补位：教材按部位分列的条件（「发于头面」），病历没有记载这个部位时不补（与本例无关）。其余条件照补。 */
export function textbookFillSiteVariantAbsent(condition: string, recordText: string): boolean {
  const pattern = (triggerPolicy as { fillSiteVariantPattern?: string }).fillSiteVariantPattern;
  const site = pattern ? new RegExp(pattern, "u").exec(String(condition || "").trim())?.[1] : undefined;
  if (!site) return false;
  const parts = site.length === 4 ? [site, site.slice(0, 2), site.slice(2)] : [site];
  return !parts.some((part) => part.length >= 1 && String(recordText || "").includes(part));
}

/** 病历里有没有一句**肯定地**写到这个词（同一个否定谓词逐句判）。 */
function recordAffirmsTerm(recordText: string, term: string): boolean {
  return affirmingRecordSentence(recordText, term) !== undefined;
}
function affirmingRecordSentence(recordText: string, term: string): string | undefined {
  return recordText.split(/[。；;\n]+/u).find((sentence) => sentence.includes(term) && !sourceDocumentsNegation(sentence, term) &&
    sentence.split(/[，,]/u).some((clause) => clause.includes(term) && !RECORD_GAP_MARKER.test(clause) && !new RegExp(`未(?:${rxtextPolicy.recordGapVerbs.join("|")})`, "u").test(clause)));
}

/** 模型的条件式加减（教材没有可用加减时）在 evidence.source 里的统一写法。改写成「本例已见X」时换成病历原句。 */
export const MODEL_CONDITIONAL_MODIFICATION_EVIDENCE_SOURCE = "按本证常见兼症变化拟定的备用加减";

/**
 * 随证加减的触发条件说的症状，病历里**已经肯定写到**（2026-10-20 第八轮，X-G-0570「若抽搐」而病历已有抽搐、X-G-0617「若便闭」而已便闭、
 * X-G-0307「若肿势明显」而病历写着肿势明显）：条件式「若X」是给还没出现的变化备的，病历已有的症状写成「若」是把现症当成假设。
 * 返回改写后的触发条件（「本例已见X」），不是已见时返回 undefined。判法：
 *  · 条件按顿号、连词切开，每一段都得是症状词（病机说法「肾阴亏虚」「热偏重」不算，沿用 modificationConditionSymptomTerms 的切法与过滤）；
 *  · 没有程度词的段（「若抽搐」「若便闭」）：病历里肯定写到这个症状词（同义写法按 equivalents）；
 *  · 带程度词的段（「若口渴甚」「若恶寒甚」）：是「加重」这个变化，病历只写了症状本身不算已见；病历里逐字肯定写到同一个带程度的说法才算
 *    （「若肿势明显」而病历写「肿势明显」）。
 * 只作用于显示：教材加减条件与模型的条件式加减在编译与合同核对时仍按「若…」判，这个改写在最后的交付投影里做（delivered-surface），
 * 合同不会再看到「本例已见」这种触发。否定判定复用 sourceDocumentsNegation（单一否定谓词）。
 */
export function modificationConditionAlreadyPresent(trigger: string, recordText: string): { trigger: string; quote: string } | undefined {
  if (!recordText || typeof trigger !== "string") return undefined;
  const text = trigger.normalize("NFKC").trim().replace(CONDITION_LEAD, "").replace(/[。；;，,\s]+$/u, "");
  // 「胃脘胀痛而便闭」：「而」连着两个并列的现症，同样切开。
  const parts = text.split(CONDITION_SPLIT).flatMap((part) => part.split(/而(?=[一-鿿])/u)).map((part) => part.trim()).filter(Boolean);
  if (parts.length === 0 || parts.length > 4) return undefined;
  const written: string[] = [];
  const quotes: string[] = [];
  for (const rawPart of parts) {
    let part = rawPart;
    let degree = false;
    for (let changed = true; changed;) {
      changed = false;
      for (const suffix of MODIFICATION_RELEVANCE.qualifierSuffixes) {
        if (part.length > suffix.length && part.endsWith(suffix)) {
          part = part.slice(0, -suffix.length);
          // 「者」「时」只是语气，不是程度。
          if (suffix !== "者" && suffix !== "时") degree = true;
          changed = true;
        }
      }
      for (const prefix of MODIFICATION_RELEVANCE.termLeadPrefixes) {
        if (part.length > prefix.length && part.startsWith(prefix)) { part = part.slice(prefix.length); changed = true; }
      }
    }
    // 症状词的长度判据与 modificationConditionSymptomTerms 相同。病机说法的结尾字/标记字（结、虚、证…）这里不另判：那两张表是为「条件说的是不是症状」
    // 切词用的，会把「大便秘结」「小便不利」当成病机；这里要求病历里肯定、逐字写到这个说法，病机说法（肾阴亏虚）不会逐字出现在患者原话里。
    if (!part || part.length > 6) return undefined;
    if (part.length < 2 && !MODIFICATION_RELEVANCE.equivalents[part]) return undefined;
    const formsOf = (term: string) => [...new Set([...(MODIFICATION_RELEVANCE.equivalents[term] || [term]), ...negationGroundingEquivalents(term)])];
    const hitOf = (forms: readonly string[]) => forms.map((form) => (form ? { form, sentence: affirmingRecordSentence(recordText, form) } : undefined)).find((item) => item?.sentence);
    const forms = degree ? [rawPart.replace(new RegExp(`^(?:${MODIFICATION_RELEVANCE.termLeadPrefixes.join("|")})`, "u"), "").replace(/(?:者|时)$/u, "")] : formsOf(part);
    const hit = hitOf(forms);
    // 带程度的条件（「若恶寒甚」）：病历用另一个程度词写着同一个症状（「恶寒重」「咳嗽较剧」「头痛剧烈」）也是已见（第四十四轮）。
    // 程度词只认紧贴在症状后、或「剧烈/严重/明显」在前的写法，「加重」（病情变化）不算程度。
    const degreeHit = !hit?.sentence && degree ? degreeFormInRecord(formsOf(part), recordText) : undefined;
    if (degreeHit) {
      quotes.push(degreeHit.clause);
      written.push(degreeHit.phrase);
      continue;
    }
    if (!hit?.sentence) {
      // 两个二字症状连写（「若纳呆腹胀」）：两半各自在病历里写到才算（第四十轮，11.05 病历3）。
      const halves = !degree && part.length === 4 ? [part.slice(0, 2), part.slice(2)].map((half) => ({ half, hit: hitOf(formsOf(half)) })) : [];
      if (halves.length === 0 || halves.some((item) => !item.hit?.sentence)) return undefined;
      // 一半是部位（「肢体麻木」的「肢体」，没有表症状的字）时不是两个症状：两半在病历同一句里才算已见，写回原来的四字（第四十四轮：「本例已见肢体、麻木」）。
      if (halves.some((item) => !SYMPTOM_PREDICATE_CHARS.test(item.half))) {
        if (halves[0].hit!.sentence !== halves[1].hit!.sentence) return undefined;
        quotes.push(halves[0].hit!.sentence!.split(/[，,]/u).find((clause) => clause.includes(halves[1].hit!.form)) || halves[0].hit!.sentence!);
        written.push(part);
        continue;
      }
      for (const { half, hit: halfHit } of halves) {
        quotes.push(halfHit!.sentence!.split(/[，,]/u).find((clause) => clause.includes(halfHit!.form)) || halfHit!.sentence!);
        written.push(half);
      }
      continue;
    }
    // 引文只取含这个症状的那一小句（逗号分开），不整句贴。
    quotes.push(hit.sentence.split(/[，,]/u).find((clause) => clause.includes(hit.form)) || hit.sentence);
    written.push(degree ? forms[0] : part);
  }
  return { trigger: `本例已见${written.join("、")}`, quote: [...new Set(quotes)].join("；") };
}

/** 表「怎么样」的字（有限闭集）：只有部位、没有这类字的片段不是一个症状。 */
const SYMPTOM_PREDICATE_CHARS = /[痛疼胀满闷痞热寒冷凉烦渴干苦黏腻汗咳喘哕呕吐泻秘溏结稀黄赤红紫暗肿痒麻重困乏倦怠眩晕悸惊怒郁梦眠寐频涩急坠酸软鸣聋燥裂瘦萎厥逆饥呆嗳呃堵塞淡清浊臭少多差减]/u;

/** 症状后紧贴的程度词（「恶寒重」「咳嗽较剧」）或前置的程度词（「剧烈头痛」）。「加重」不算：那是病情变化，不是程度。 */
const DEGREE_AFTER = "(?:较|偏|尤|甚为|尤为)?(?:剧烈|严重|明显|显著|难忍|较重|较剧|较甚|甚|重|剧)";
const DEGREE_BEFORE = "(?:剧烈|严重|明显|显著)的?";
function degreeFormInRecord(forms: readonly string[], recordText: string): { phrase: string; clause: string } | undefined {
  const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  for (const form of forms) {
    if (!form) continue;
    const pattern = new RegExp(`${escape(form)}${DEGREE_AFTER}|${DEGREE_BEFORE}${escape(form)}`, "u");
    for (const sentence of recordText.split(/[。；;\n]+/u)) {
      const match = pattern.exec(sentence);
      if (!match || sourceDocumentsNegation(sentence, form)) continue;
      const clause = sentence.split(/[，,]/u).find((item) => item.includes(match[0])) || sentence;
      return { phrase: match[0], clause };
    }
  }
  return undefined;
}

/**
 * 随证加减只给本例眼下已有的表现（第四十四轮，2026-11-14 用户：「若带下量多而清稀、小腹发凉，加艾叶」这类备用加减，
 * 甲方页面默认勾选、没有让医生确认的地方，评审又按患者实际病情判）。这一行的条件说的表现是否本例已见：
 *  · 不以「若/如」起头的触发条件：编译阶段已按病历原话或辨证阶段引过的患者原话核过（resolveModificationTriggerSource）；
 *  · 「若X」：modificationConditionAlreadyPresent（逐段在病历里肯定写到，同义、程度另写也算）；
 *  · 条件整句逐字在病历里肯定写到（超过单段六字的现症原话，「饭后胃脘胀满」）。
 * 已见时返回交付写法（「本例已见X」）与病历原句；否则 undefined。recordedFacts 是病历原文加辨证阶段采纳的患者原话。
 */
export function presentModificationCondition(trigger: string, recordedFacts: string, context: ModificationTriggerContext = {}): { trigger: string; quote: string } | undefined {
  if (!recordedFacts || typeof trigger !== "string") return undefined;
  const notFinding = modificationTriggerNotFinding(trigger, { ...context, recordText: context.recordText || recordedFacts });
  if (notFinding && !(notFinding === "main_symptom" && context.allowMainSymptom)) return undefined;
  const raw = trigger.normalize("NFKC").trim().replace(/^本例已见/u, "若");
  // 先看整句：条件逐字是病历里肯定写到的一句原话（「头痛连及项背」），照原话写，不按「及」切成两段。
  const body = raw.replace(CONDITION_LEAD, "").replace(/[。；;，,\s]+$/u, "");
  if (body.length >= 2 && body.length <= 16 && !/[若如]/u.test(body)) {
    const sentence = affirmingRecordSentence(recordedFacts, body);
    if (sentence) return { trigger: `本例已见${body}`, quote: sentence.split(/[，,]/u).find((clause) => clause.includes(body)) || sentence };
  }
  const present = modificationConditionAlreadyPresent(raw, recordedFacts);
  if (present) return present;
  // 舌象、脉象的紧凑写法（「脉弦」「苔黄腻」）对病历字段写法（「脉象：弦」「舌苔：黄腻」）：与引文接地同一个对齐函数（source-quote-alignment，
  // 第二十一轮）。第四十六轮复核：补写提名「脉弦：加柴胡」、复核也确认，却因病历写「脉象：弦」被判本例没有，加减只剩一条（p100c-C030）。
  if (/^[舌苔脉]/u.test(body) && body.length <= 8) {
    const aligned = alignQuoteToSource(body, recordedFacts, { excludedAt: (source, index) => recordMentionPolarityAt(source, index) !== "affirmed" });
    if (aligned) return { trigger: `本例已见${body}`, quote: aligned.span };
  }
  return undefined;
}

/** 判「本例已见」用的材料：病历原文，加辨证阶段采纳的患者原话（主证依据、各病机节点的患者事实）。交付面用同一份。 */
/**
 * 判「本例已见」时不读的栏：既往史、个人史、家族史、过敏史、用药史、婚育史（2026-11-14 第四十五轮，甲方 100 例：「本例已见慢性肾病3期：加茯苓」
 * 「本例已见2型糖尿病控制一般：加葛根」「本例已见焦虑症病史：加香附」，依据都是「既往史：…」那一行）。加减针对的是这次的表现，旧病、习惯、家里人的病不算。
 * 只去掉以这些栏名开头的那一行（病历按栏一行一栏）；现病史里提到的照旧算。
 */
const NON_CURRENT_RECORD_SECTION = /^\s*(?:既往史|既往病史|个人史|家族史|过敏史|药物过敏史|用药史|婚育史|预防接种史)\s*[:：]/u;
export function currentPresentationText(recordText: string): string {
  return String(recordText || "").split(/\n/u).filter((line) => !NON_CURRENT_RECORD_SECTION.test(line)).join("\n");
}
export function modificationPresenceFactsFor(recordText: string, prior: { overview?: { primarySyndromeBasis?: unknown }; pathogenesis?: { chain?: ReadonlyArray<{ patientFact?: unknown }> } } | null | undefined): string {
  return [
    currentPresentationText(recordText),
    ...(Array.isArray(prior?.overview?.primarySyndromeBasis) ? prior.overview.primarySyndromeBasis : []),
    ...(prior?.pathogenesis?.chain || []).map((node) => node.patientFact),
  ].filter((item): item is string => typeof item === "string" && Boolean(item.trim())).join("。");
}

/**
 * 触发条件说的是正常或一般情况（「饮食睡眠一般」「纳可」「二便调」「精神尚可」，第四十四轮本机实测甲方标准病历6 两行都写「饮食睡眠一般」）：
 * 不是需要加减的表现。只认整条以这类词收尾、且没有症状字的写法（有限闭集）。
 */
const NORMAL_STATE_TAIL = /(?:一般|尚可|可|正常|调|如常|无殊|无异常|无明显异常|平稳)$/u;
/**
 * 条件说的不是患者的表现，而是病历本身或就诊经过（「未接受检查」「家属与本人对症状持续时间描述不同」「病人拒绝进一步说明近期饮食与药物」），
 * 或是病名、分期（「慢性肾病3期」「2型糖尿病控制一般」，2026-11-14 第四十五轮甲方 100 例 C092、C040、C049、C045）。有限闭集：讲病历与就诊经过的词、
 * 以病名或分期收尾。第四十七轮构词可判的因素、神态、主症和危重依据统一见 modificationTriggerNotFinding；其余开放语义由 not_finding 跨厂商核对。
 */
const RECORD_META_TRIGGER = new RegExp(triggerPolicy.recordMetaPattern, "u");
function normalOrRecordMetaTrigger(trigger: string): boolean {
  const body = String(trigger || "").normalize("NFKC").trim().replace(/^(?:本例已见|若|如)/u, "").replace(/[。；;，,\s]+$/u, "");
  if (body && RECORD_META_TRIGGER.test(body)) return true;
  // 正常所见（面色红润、舌淡红、苔薄白、脉平、纳眠可、二便调…）不是需要加减的表现（第四十六轮 p100c-C026「面色红润：加菊花」）。
  // 与辨证依据去正常所见同一个判据（diagnosis-visible-summary withoutNormalFindingSegments）。那个判据把「无/未见/否认/不」开头的项也当正常去掉，
  // 加减条件里「不寐」「不思饮食」是症状，所以有这类开头的项时不走这一条。
  const items = body.split(/[，,、；;]/u).map((item) => item.trim()).filter(Boolean);
  if (items.length > 0 && !items.some((item) => /^(?:无|未|否认|不)/u.test(item)) && !withoutNormalFindingSegments(body).trim()) return true;
  if (!body || !NORMAL_STATE_TAIL.test(body)) return false;
  return !/[痛胀闷痞烦渴干苦汗咳喘呕吐泻秘溏稀黄赤肿痒麻困乏倦眩晕悸梦涩急坠酸软鸣聋燥差少多减退不]/u.test(body.replace(NORMAL_STATE_TAIL, ""));
}

/** 加减条件分型只在此处判；编译、补写、核对与交付缓存复用，不以行数下限豁免。 */
export type ModificationTriggerContext = {
  caseState?: Pick<CaseState, "chiefComplaint" | "safetyGate">;
  // 第五十二轮：定稿后写加减（模型专写、另一厂商复核）开着时，主症补强行不按「条件即主诉本身」去掉（甲方 10.26 病历2：主法药力不足时加减要补强）。
  // 只放开 main_symptom 这一类；正常所见、诱因、神态、急危重征象照旧不作条件。
  allowMainSymptom?: boolean;
  recordText?: string;
  prior?: { overview?: { tcmDiseaseName?: string | null; primarySyndrome?: string | null; recommendedFormulaNames?: string[] } } | null;
  priorityEvaluation?: unknown;
};
const NEGATIVE_FINDING = new RegExp(triggerPolicy.negativeFindingPattern, "u");
const CONSTITUTION_TRIGGER = new RegExp(triggerPolicy.constitutionPattern, "u");
const TRIGGER_LEAD = new RegExp(triggerPolicy.triggerLeadPattern, "u");
const FACTOR_PATTERNS = triggerPolicy.factorPatterns.map((pattern) => new RegExp(pattern, "u"));
const DEMEANOR_PATTERNS = triggerPolicy.demeanorPatterns.map((pattern) => new RegExp(pattern, "u"));
const CRITICAL_FINDING_PATTERNS = triggerPolicy.criticalFindingPatterns.map((pattern) => new RegExp(pattern, "u"));
const PERFUSION_PATTERNS = triggerPolicy.perfusionPatterns.map((pattern) => new RegExp(pattern, "u"));

const CHIEF_CONCEPT_GROUPS: string[][] = (() => {
  const groups = (chiefConceptGroups as { concepts: Array<{ forms: string[] }> }).concepts.map((group) => group.forms.filter((form) => typeof form === "string" && form.length >= 2));
  const owners = new Map<string, number>();
  for (const group of groups) for (const form of group) owners.set(form, (owners.get(form) || 0) + 1);
  return groups.filter((group) => group.every((form) => owners.get(form) === 1));
})();

export function modificationTriggerNotFinding(trigger: string, context: ModificationTriggerContext = {}): "normal_or_meta" | "factor" | "demeanor" | "main_symptom" | "emergency_sign" | undefined {
  const body = String(trigger || "").normalize("NFKC").trim().replace(TRIGGER_LEAD, "").replace(/[。；;，,\s]+$/u, "");
  if (NEGATIVE_FINDING.test(body) || CONSTITUTION_TRIGGER.test(body) || rxtextPolicy.normalNegativeTriggers.includes(body) || normalOrRecordMetaTrigger(body)) return "normal_or_meta";
  if (FACTOR_PATTERNS.some((pattern) => pattern.test(body))) return "factor";
  if (DEMEANOR_PATTERNS.some((pattern) => pattern.test(body))) return "demeanor";
  if (CRITICAL_FINDING_PATTERNS.some((pattern) => pattern.test(body))) return "emergency_sign";
  const gate = context.caseState?.safetyGate;
  const red = redFlagActiveFor({ safetyGate: gate, priorityEvaluation: context.priorityEvaluation });
  const priority = context.priorityEvaluation;
  const focus = priority && typeof priority === "object" && "focus" in priority ? String(priority.focus || "") : typeof priority === "string" ? priority : "";
  // 读安全门给出的逐字依据，不从规则说明里的疾病名推断患者有这个症状。
  const quotes = [
    ...(gate?.redFlagFindings || []).map((finding) => finding.sourceQuote),
    ...(gate?.semanticTriage?.evidence || []).flatMap((finding) => [finding.sourceQuote, ...finding.evidenceQuotes]),
    ...[...(gate?.redFlags || []), ...(gate?.advisories || [])].flatMap((flag) => [
      ...[...String(flag).matchAll(/原文依据[：:]\s*“([^”]+)”/gu)].map((match) => match[1]),
      ...[...String(flag).matchAll(/另见[：:]\s*([^；;。]+)/gu)].map((match) => match[1]),
      ...[...String(flag).matchAll(/相关患者原文[：:]\s*([^。\n]+)/gu)].map((match) => match[1]),
    ]),
    focus,
  ].filter(Boolean);
  if (red && ((MODIFICATION_RELEVANCE.emergencySignTriggers?.terms || []).some((sign) => body.includes(sign)) || PERFUSION_PATTERNS.some((pattern) => pattern.test(body)))) return "emergency_sign";
  if ((red || focus || gate?.semanticTriage?.level === "priority_review") && modificationConditionSymptomTerms(body).some((term) => term.length >= 2 && quotes.some((quote) => quote.includes(term) || (quote.trim().length >= 3 && term.includes(quote.trim()))))) return "emergency_sign";
  const recordText = context.recordText || "";
  const chief = context.caseState?.chiefComplaint || new RegExp(triggerPolicy.chiefComplaintPattern, "u").exec(recordText)?.[1] || "";
  // 主诉里列出的每一个症状都算主诉本身，「伴」之后的也算（第五十一轮：「左眼剧痛、视物模糊」「恶寒、发热伴鼻塞、流涕」的后几项曾被当作
  // 加减条件，评审判「条件即主诉本身，主方已覆盖」）。病历其余部分记的伴随表现照旧可作条件。
  const chiefSegments = chief.split(/[，,、；;。及与和]|伴有?|兼/u).map((part) => part.replace(new RegExp(triggerPolicy.durationPattern, "gu"), "").trim()).filter((part) => part.length >= 2);
  const main = chiefSegments[0] || chief.split(/[，,、；;。伴及与和]/u)[0].replace(new RegExp(triggerPolicy.durationPattern, "gu"), "").trim();
  const disease = context.prior?.overview?.tcmDiseaseName || "";
  const descriptors = triggerPolicy.mainSymptomDescriptors.filter((row) => row.diseases.includes(disease) || row.terms.some((term) => main.includes(term))).flatMap((row) => row.terms);
  const terms = modificationConditionSymptomTerms(body.replace(new RegExp(triggerPolicy.durationPattern, "gu"), ""));
  const mainForms = [...new Set([...(chiefSegments.length ? chiefSegments : [main]).flatMap((segment) => [segment, ...(MODIFICATION_RELEVANCE.equivalents[segment] || []), ...negationGroundingEquivalents(segment)]), ...descriptors])].filter((form) => form.length >= 2);
  // 条件逐字就是主诉里的一个主症（「左眼剧痛」），程度词是主诉自带的，不算另记的特点。
  const bodyCore = body.replace(new RegExp(triggerPolicy.durationPattern, "gu"), "").trim();
  if (chiefSegments.includes(bodyCore)) return "main_symptom";
  const characteristic = recordedMainSymptomCharacteristic(body, context);
  if (characteristic) return undefined;
  // 与主诉某一症状同属一个受治理症状概念组（已记程度或特点的写法照旧可作条件；主诉「流涕」与条件「喷嚏」、主诉「腹泻」与条件「大便稀溏」），也是主诉本身（第五十一轮：评审判「主诉本身不作加减条件」20/51）。
  // 只用不与别组共用写法的概念组（「出血」「排尿」这类跨组的大类不用）。
  if (chiefSegments.length && CHIEF_CONCEPT_GROUPS.some((group) => group.some((form) => chiefSegments.some((segment) => segment.includes(form))) && group.some((form) => bodyCore.includes(form)))) return "main_symptom";
  if (terms.length > 0 && mainForms.length > 0 && terms.every((term) => mainForms.some((form) => form.includes(term) || term === form))) return "main_symptom";
  // 「夜间尿床每周4次」「连声不断」等主症的频次/形态写法，有限描述词表与本病绑定。
  if (descriptors.includes(body.replace(new RegExp(triggerPolicy.durationPattern, "gu"), "").trim())) return "main_symptom";
  return undefined;
}

/** 程度/特点须写进条件，且该词在本次记录里；普通主症不能借补位放行。 */
function recordedMainSymptomCharacteristic(trigger: string, context: ModificationTriggerContext): boolean {
  const chart = currentPresentationText(context.recordText || "");
  const markers = triggerPolicy.mainSymptomCharacteristics.filter((word) => trigger.includes(word));
  return markers.length > 0 && markers.every((word) => chart.includes(word)) &&
    Boolean(modificationConditionAlreadyPresent(trigger, chart));
}

/** 本证行无加减条目时，同样视作没有可用条目，按同一方剂检索教材行。 */
function textbookFillRow(overview: NonNullable<ModificationTriggerContext["prior"]>["overview"], recordText = "") {
  const disease = String(overview?.tcmDiseaseName || "");
  const syndrome = String(overview?.primarySyndrome || "");
  const own = textbookRowForModifications(disease, syndrome, overview?.recommendedFormulaNames || []);
  if (own?.modifications.length || !recordText || (!GOVERNED_NEUTRAL_SYNDROME_NAMES.includes(syndrome) && supportedDiseaseNeutralName(disease, recordText) !== syndrome)) return own;
  // 中性证名（胃气不和证、气机失调证…）没有对应教材行：取本病各证型行里与本例已记表现相关条件最多的那一行，按借来的行处理
  //（只补与已记表现相关的条件，第四十九轮 r49d 甲方复测 rt-273344、rt-923584 加减为空）。
  // 证名本身带寒或热、与病历已记寒热相反的行不取（发热的病例不取「寒邪内阻证」行的温药条目）。
  const rows = textbookFormulaRowsForDisease(disease).filter((row) => textbookRowCitable(row) && row.modifications.length > 0
    && !textbookFillConditionOpposesRecordedColdHeat(`${row.syndromeName}；${String(row.manifestations || "")}`, recordText));
  const related = (row: (typeof rows)[number]) => row.modifications.filter((entry) => textbookFillConditionRelated(String(entry.condition || ""), recordText)).length;
  const best = rows.map((row) => ({ row, count: related(row) })).filter((item) => item.count > 0).sort((a, b) => b.count - a.count)[0];
  return best ? { ...best.row, neutralFillFallback: true as const } : own;
}

/** D1 出处与条件均逐字对教材行，不能凭一枚 kb_entry 标签放过模型备用行。 */
function textbookFillSource(trigger: string, herbName: string, context: ModificationTriggerContext) {
  const overview = context.prior?.overview;
  const row = textbookFillRow(overview, context.recordText || "");
  if (!row || !textbookRowCitable(row)) return undefined;
  const clean = (value: string) => value.replace(TRIGGER_LEAD, "").replace(/^(?:若|如|见)/u, "").replace(/(?:者|时)$/u, "").trim();
  const entry = row.modifications.find((item) => clean(item.condition) === clean(trigger) && item.herbs.some((name) => sameHerbIdentity(name, herbName)));
  return entry ? { row, entry, source: `${textbookRowProvenance(row)}加减：${entry.raw}` } : undefined;
}

/** 去药前提尚未满足时不单补加药；D1 不更改主方来满足教材条目。 */
function textbookFillRemovalConflict(entry: Parameters<typeof textbookModificationRemovals>[0], candidateHerbNames: readonly string[]): boolean {
  return textbookModificationRemovals(entry).some((name) => candidateHerbNames.some((candidate) => sameHerbIdentity(name, candidate)));
}

export function modificationIsTextbookFill(row: { trigger?: unknown; herbName?: unknown; evidence?: unknown }, context: ModificationTriggerContext): boolean {
  if (standbyModificationsDelivered() || !/^若见/u.test(String(row.trigger || ""))) return false;
  if (!modificationTextbookFillEnabled() && !textbookMainSymptomPresent(String(row.trigger), String(row.herbName || ""), context)) return false;
  const source = textbookFillSource(String(row.trigger), String(row.herbName || ""), context);
  const evidence = isRecord(row.evidence) ? row.evidence : {};
  return Boolean(source && evidence.evidenceLevel === "kb_entry" && evidence.source === source.source);
}

/**
 * 第四十九轮 D1（教材「若见X」行补位到两条）第五十一轮起缺省关：甲方 11/18 批注「不是没采纳就没问题，而是不应该推荐」——
 * 条件不在病历里的加减行不交付（用户 11/18 决定）。`CDSS_MODIFICATION_TEXTBOOK_FILL=true` 恢复补位。
 */
export function modificationTextbookFillEnabled(): boolean {
  return process.env.CDSS_MODIFICATION_TEXTBOOK_FILL === "true";
}

/** 本病本证教材的“主症甚”条目可以补一项；这里只认已见的主症，不声称病历记录了程度。 */
export function textbookMainSymptomPresent(trigger: string, herbName: string, context: ModificationTriggerContext): { trigger: string; quote: string } | undefined {
  // 补位关（第五十一轮缺省）时教材「主症甚」行一律不交付：条件写的是主症加重（「若见恶寒甚」），病历只记了主症（线上 c02 仍交付两行「若见恶寒甚」）。
  if (!modificationTextbookFillEnabled()) return undefined;
  const prior = context.prior?.overview;
  const row = modificationTextbookFillEnabled() ? textbookFillRow(prior)
    : textbookRowForSyndrome(String(prior?.tcmDiseaseName || ""), String(prior?.primarySyndrome || ""));
  if (!row) return undefined;
  const clean = (value: string) => value.replace(TRIGGER_LEAD, "").replace(CONDITION_LEAD, "").replace(/(?:者|时)$/u, "").replace(new RegExp(`${DEGREE_AFTER}$|^${DEGREE_BEFORE}`, "u"), "");
  const alternatives = (value: string) => (triggerPolicy.strengtheningAliases as Record<string, string[]>)[value] || [value];
  const submitted = alternatives(clean(trigger));
  for (const entry of row.modifications) {
    if (!entry.herbs.some((name) => modificationHerbIdentity(name) === modificationHerbIdentity(herbName))) continue;
    const condition = entry.condition.replace(CONDITION_LEAD, "").replace(/(?:者|时)$/u, "");
    const stripped = clean(condition);
    if (stripped === condition) continue;
    for (const form of alternatives(stripped)) {
      if (!submitted.includes(form) || modificationTriggerNotFinding(form, context) !== "main_symptom") continue;
      const present = modificationConditionAlreadyPresent(form, currentPresentationText(context.recordText || ""));
      // 急危重征象优先于主症豁免，且不得保留一个混有其他条件的提交行。
      if (present && modificationTriggerNotFinding(trigger, context) !== "emergency_sign") return present;
    }
  }
  return undefined;
}

/** 条件必须为已记的独立表现、带已记特点的主症，或可核验的 D1 教材条件。 */
export function retainModificationFindings<T extends { trigger?: unknown; herbName?: unknown }>(rows: readonly T[], context: ModificationTriggerContext): T[] {
  const supported = rows.filter((row) => {
    if (modificationIsTextbookFill(row, context)) return true;
    if (!context.recordText || standbyModificationsDelivered()) return true;
    const body = String(row.trigger || "").replace(TRIGGER_LEAD, "");
    if (!body.trim()) return true;
    const chart = currentPresentationText(context.recordText);
    return Boolean(affirmingRecordSentence(chart, body) || modificationConditionAlreadyPresent(body, chart));
  });
  return supported.filter((row) => {
    const issue = modificationTriggerNotFinding(String(row.trigger || ""), context);
    if (!issue) return true;
    // 没写明时与交付面同一开关（第七十轮）：定稿后专写开着时主症行由专写判，后面的核对、补位、末端保底不再各按「主诉本身」删掉
    //（此前专写留下、复核也确认的「发热：加大青叶」「头晕目眩：加葛根」在补位一步的保底里被删，加减为空）。
    if (issue === "main_symptom" && (context.allowMainSymptom ?? modificationAuthoringEnabled())) return true;
    // 沿用第四十八轮教材“主症甚”判据，但条件必须保留教材的程度词。
    return issue === "main_symptom" && triggerPolicy.mainSymptomCharacteristics.some((word) => String(row.trigger || "").includes(word)) &&
      Boolean(textbookMainSymptomPresent(String(row.trigger || ""), String(row.herbName || ""), context));
  });
}

/** 兼容旧读者；主症加强和 D1 补位统一由同一末端函数处理。 */
export function topUpTextbookMainSymptom(rows: Record<string, unknown>[], prior: ClinicalReasoningResultV2, caseState: CaseState, candidateHerbNames: readonly string[] = []): Record<string, unknown>[] {
  return fillTextbookModificationConditions(rows, prior, caseState, candidateHerbNames);
}

/** 兼容旧读者；判据仍只有 modificationTriggerNotFinding。 */
export function modificationTriggerIsNormalState(trigger: string, context: ModificationTriggerContext = {}): boolean {
  return Boolean(modificationTriggerNotFinding(trigger, context));
}

/**
 * 条件只有舌象或脉象（「本例已见脉弦：加青皮…以缓弦脉」「脉沉迟：加细辛…以振脉气」，第四十六轮复核 C050、C056、C069、C089、C094，
 * 四位复核员都判「以脉象作加减条件」）：加减是针对一个表现加药，舌脉是辨证的依据，不是要加药去消的表现。
 * 只有脉象的一律不算；只有舌象的，教材本证的加减条目写了（「若舌质紫暗或有瘀斑，加桃仁、红花」）才算，模型与补写的不算。
 * 构词守卫：顿号、逗号分开的每一项都以舌/苔/脉开头（或以「脉」结尾，如「弦脉」），去掉「舌象：」「脉象：」栏目名。
 */
export function modificationTriggerTonguePulseOnly(trigger: string): "pulse" | "tongue" | undefined {
  const body = String(trigger || "").normalize("NFKC").trim().replace(/^(?:本例已见|若|如)/u, "").replace(/[。；;，,\s]+$/u, "")
    .replace(/(?:舌象|脉象|舌诊|脉诊)\s*[:：]\s*/gu, (label) => (label.startsWith("脉") ? "脉" : "舌"));
  const items = body.split(/[、，,；;及和与]/u).map((item) => item.trim()).filter(Boolean);
  if (items.length === 0) return undefined;
  const pulse = (item: string) => /^脉[^\s]{1,6}$|^[^\s]{1,4}脉$/u.test(item) && !/[痛胀闷痞烦渴汗咳喘呕吐泻秘溏肿痒麻晕悸]/u.test(item);
  const tongue = (item: string) => /^(?:舌|苔)[^\s]{0,8}$/u.test(item) && !/[痛麻痒烂疮]/u.test(item);
  if (items.every(pulse)) return "pulse";
  if (items.every((item) => pulse(item) || tongue(item))) return "tongue";
  return undefined;
}

/**
 * 同一味药在两行里各加一次（「咳嗽、咳黄黏痰→加瓜蒌子」「大便偏干→加瓜蒌子」，第四十四轮本机实测 11.05 病历2）：一张方里一味药只加一次，
 * 留第一行；后面那一行的条件说的表现这味药同样照顾到，不另列。按身份比（生地黄 = 地黄）。只看「加」行。
 */
export function withoutRepeatedAddedHerbs<T extends { action?: unknown; herbName?: unknown }>(rows: readonly T[]): T[] {
  const added = new Set<string>();
  const addedNames: string[] = [];
  return rows.filter((row) => {
    if (row.action !== "加") return true;
    const identity = modificationHerbIdentity(canonicalTcmHerbIdentity(String(row.herbName || "")));
    if (!identity) return true;
    // 同一味药的另一种炮制品也算同一味（甘草与炙甘草，第四十六轮）。
    if (added.has(identity) || addedNames.some((name) => sameDrugDifferentProcessing(name, String(row.herbName || "")))) return false;
    added.add(identity);
    addedNames.push(String(row.herbName || ""));
    return true;
  });
}

/** 触发条件是假设句（「若…」「如…」）。 */
export const CONDITIONAL_MODIFICATION_TRIGGER = /^\s*(?:若|如果|倘若|假如|如)/u;

/**
 * 备用加减（条件说的表现本例还没有）是否照旧交付。缺省不交付；CDSS_STANDBY_MODIFICATIONS=true 回到第四十三轮及以前的口径（教材条件式加减、
 * 模型按本证常见兼症写的「若…」都交付）。
 */
export function standbyModificationsDelivered(): boolean {
  return process.env.CDSS_STANDBY_MODIFICATIONS === "true";
}

/** 交付的这一行是不是本例眼下已有表现的加减（不是备用加减）。recordedFacts 同 presentModificationCondition。 */
export function modificationRowPresentNow(trigger: string, recordedFacts: string): boolean {
  if (!CONDITIONAL_MODIFICATION_TRIGGER.test(String(trigger || ""))) return true;
  return Boolean(presentModificationCondition(String(trigger || ""), recordedFacts));
}

/**
 * 加减的触发条件与病历相抵：条件里的每个症状词，病历里都只以否认的形式出现（2026-10-19；RobustSDT-single_0608「若泛酸」对
 *「无反酸烧心」、BEST4SDT-284「若痒甚」对「无痛痒感」）。病历别处肯定写到的（「无恶心呕吐」之外又有「食后烧心、恶心」）不算；
 * 条件里只要有一个症状词病历没否认（「若心悸、气短、乏力明显」而病历有气短乏力），照留。病历根本没提的词不在此列——
 * 教材加减本来就是「可预见的变化」。
 */
export { modificationConditionTonguePulseConflict };

export function modificationConditionContradictsRecord(trigger: string, recordText: string): boolean {
  if (!recordText) return false;
  if (modificationConditionTonguePulseConflict(trigger, recordText)) return true;
  const terms = modificationConditionSymptomTerms(trigger);
  if (terms.length === 0) return false;
  return terms.every((term) => {
    const forms = MODIFICATION_RELEVANCE.equivalents[term] || [term];
    const present = forms.filter((form) => recordText.includes(form));
    return present.length > 0 && present.every((form) => sourceDocumentsNegation(recordText, form) && !recordAffirmsTerm(recordText, form));
  });
}

function structuredPatientSex(caseState: CaseState): "女" | "男" | undefined {
  const raw = String(caseState.patient?.sex ?? "").normalize("NFKC").trim();
  if (/女/u.test(raw) || /^(?:f|female|woman)$/iu.test(raw)) return "女";
  if (/男/u.test(raw) || /^(?:m|male|man)$/iu.test(raw)) return "男";
  return undefined;
}

/**
 * 加减的触发条件是本例患者不可能出现的症状（2026-10-19；MTCMB-82 81 岁女性「若…遗精腰酸」、TCM-SD-438453 绝经 4 年「若经行量多」）。
 * 男性专属词给女性或 12 岁以下儿童不写；月经/带下类给男性、或 reproductiveAdviceRelevant 判为无此可能的女性（12 岁以下、60 岁及以上、
 * 已绝经）不写——12 岁以下女童病历自己写着月经的除外。性别不明时不判。
 */
export function modificationConditionOutsidePopulation(trigger: string, caseState: CaseState): boolean {
  const text = String(trigger || "");
  const sex = structuredPatientSex(caseState);
  const age = authoritativePatientAgeYears(caseState);
  if (MODIFICATION_RELEVANCE.maleOnlyTerms.some((term) => text.includes(term)) && (sex === "女" || (age != null && age < 12))) return true;
  if (MODIFICATION_RELEVANCE.femaleReproductiveTerms.some((term) => text.includes(term))) {
    if (sex === "男") return true;
    if (sex === "女" && !reproductiveAdviceRelevant(caseState)) {
      const childRecordsMenses = age != null && age < 12 && clinicalGroundingText(caseState).includes("月经");
      return !childRecordsMenses;
    }
  }
  return false;
}

/**
 * 主证不涉心神时，为病历顺带提到的睡眠差加进主方的安神药不留（2026-10-17）。
 * 甲方 10.12 测评 4.1 点名「酸枣仁-睡眠差似乎是固定模板，但本病依旧不适合使用酸枣仁」；提示词早已写明顺带的伴随症状只进随证加减，
 * 本地复测仍有血虚头痛加首乌藤「兼顾眠差」、血热月经先期加酸枣仁「应热扰心神之寐差」。判据全部来自已有数据，不另立词表：
 * 该味在知识库里归安神药类、是佐或使、不在所称方剂的目录组成里，且已签名的证名与病名都不涉心、神、寐、悸、郁。
 * 去掉后方义里讲这味药的小句由方义核对按「方外之药」删去；剩不到三味时原样保留。
 */
export function withoutIncidentalSedatives(candidate: M04Proposal["candidate"], prior: ClinicalReasoningResultV2, recordText = "", chiefComplaint = "", presentHistory = ""): M04Proposal["candidate"]["herbs"] {
  const fallbackKeep = signedScopeInvolvesMind(prior) || mindSymptomsProminentInRecord(recordText, chiefComplaint, presentHistory);
  const baseName = String(candidate.name || "").trim().replace(/(?:加减|化裁|加味)$/u, "");
  // 合方（「菟丝子散合桑螵蛸散加减」）按每一张组成方的组成算，辨证阶段推荐的方向与教材这一行的组成也算
  //（2026-11-08 第三十七轮，甲方 11.05 病历13：整名查不到目录，桑螵蛸散的远志、煅龙骨被当成顺带安神药去掉，方名随后只剩「菟丝子散加减」）。
  const direction = String(prior.overview.recommendedFormulaDirection || "").replace(/(?:加减|化裁|加味)$/u, "");
  const names = [...new Set([baseName, ...formulaNameComponents(baseName), ...formulaNameComponents(direction), ...(prior.overview.recommendedFormulaNames || [])].filter(Boolean))];
  const textbookRow = textbookRowForSyndrome(prior.overview.tcmDiseaseName || "", prior.overview.primarySyndrome || "");
  const base = new Set([
    ...formulaCompilationReferences(names.map((name) => formulaNameWithLockedBook(name, prior.overview.recommendedFormulaNames || []))).flatMap((reference) => reference.ingredients || []),
    ...(textbookRow?.composition || []),
  ].map((name) => compositionIdentityName(String(name).replace(/[（(][^）)]*[）)]/g, ""))));
  const kept = candidate.herbs.filter((herb) => !(
    (herb.role === "佐" || herb.role === "使") &&
    SEDATIVE_CATEGORY.test(getTcmHerbFunctionText(herb.name)) &&
    !base.has(compositionIdentityName(herb.name)) &&
    // 确定性底线不放宽（甲方 10.12 点名：顺带的睡眠差不加安神药）：模型说「独立表现」不能让底线拦下的药留在方里，
    // 模型说「继发于主病」（有病历原句）则在底线之外再去掉一味（第六十二轮；实链回放标准病历 3 因放宽又出现酸枣仁）。
    (!fallbackKeep || (herb.symptomScope === "secondary" && Boolean(herb.symptomQuote) && recordText.includes(herb.symptomQuote!)))
  ));
  return kept.length >= 3 ? kept : candidate.herbs;
}

/** 与 diagnosis-types.ts modificationReview.submittedCount 的 `.max(30)` 同源（该字段无 catch，超限即整份拒收）。 */
const MODIFICATION_REVIEW_COUNT_LIMIT = 30;

type ModificationNormalization = {
  items: unknown[];
  submittedCount: number;
  droppedReasons: ModificationDropCode[];
};

/**
 * 加的药本就在方中（2026-10-19 第六轮；本地甲方 10 例病历 7 两次生成，清胃散的三条加减「加石膏」「加黄连」…全因
 * action_conflicts_with_candidate 删光，交付为空）：模型说的是这味药要多用，写成「调整」这一行（接口原有的动作取值），
 * 理由说明调整意图；第四十八轮起仅保留有明确、经药典及儿童上限核对的目标量，不猜测加量。
 */
function increasedDoseReason(herbName: string, reason: string): string {
  return rxtextPolicy.doseIncreaseVerbs.some((word) => reason.includes(word)) ? reason : `加重${herbName}用量，${reason}`;
}

/** 「加」这一行的理由说的是把这味药去掉（暂去、去之、删去、去+药名）：动作与理由相反。 */
export function addModificationReasonSaysRemove(herbName: string, reason: string): boolean {
  const escaped = herbName.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`暂去|去之|删去|去掉(?:此|本|该)药|(?:此|本|该)药(?:暂)?去|去${escaped}`, "u").test(reason);
}

// 只由已核过编号和药味的展开步骤标记。模型不能用同名 JSON 字段冒充，补出的配对行也不能借这一行的原话。
const TEXTBOOK_PATIENT_TRIGGER = Symbol("textbookPatientTrigger");
const MODIFICATION_EMBEDDED_DOSE = /(?:\d+(?:\.\d+)?|[零〇一二两三四五六七八九十百半]+)\s*(?:mg|g|毫克|克)(?!\s*\/\s*(?:L|升))/i;

/**
 * 只在同一条当前原话本身能满足完整教材条件时恢复原话。不能借病历其他部位补齐程度或并列条件。
 * 工作稿可能向西医支持事实补入原本不在签名中的病历，故这里只读未改过的主证依据和病机节点。
 */
function textbookPatientTrigger(
  original: string,
  item: M04Proposal["modifications"][number],
  prior: ClinicalReasoningResultV2,
  caseState: CaseState,
  recordText: string,
  candidateHerbNames: readonly string[],
) {
  if (item.actionType !== "add" || !item.dose || !item.textbookEntry) return undefined;
  const quote = original.replace(/^本例已见/u, "").trim();
  if (quote.length < 2 || original.length > 500 || CONDITIONAL_MODIFICATION_TRIGGER.test(quote) || MODIFICATION_EMBEDDED_DOSE.test(quote) ||
      new RegExp(triggerPolicy.durationPattern, "u").test(quote)) return undefined;
  // 不把「恶寒明显3天」截成「恶寒明显」，也不拆顿号连写的并列项。
  const completeQuote = (text: string) => supportsModificationQuote(text, quote) &&
    text.split(/[。；;：:\n]/u).some(sentence => sentence.trim() === quote || sentence.split(/[，,]/u).some(clause => clause.trim() === quote));
  const current = currentPresentationText(recordText);
  if (!completeQuote(current) || recordedFindingReading(current, quote) !== "affirmed" ||
      !affirmedClinicalSourceClauses(quote).includes(quote)) return undefined;
  const source = resolveModificationTriggerSource(original, prior);
  if (!source || source.kind === "western_supporting_fact" || !completeQuote(source.sourceQuote) ||
      !presentModificationCondition(item.trigger, quote) ||
      !presentModificationCondition(item.trigger, current)) return undefined;
  // 再按独立加味核对。拒绝分句摘取、改写、换药或改量，不采用补写器另外生成的字段。
  const { herbName, dose, reason, symptomPathogenesis } = item;
  const checked = topUpModificationRow({ trigger: quote, herbName, dose, reason, symptomPathogenesis },
    { prior, caseState, candidateHerbNames, existingTriggers: [], triggerQuotes: [source.sourceQuote] });
  if (!checked || checked.trigger !== "本例已见" + quote || checked.herbName !== item.herbName ||
      checked.doseOrHandling !== item.dose) return undefined;
  return { trigger: original, triggerSource: { ...source, sourceQuote: quote } };
}

/**
 * 模型写了教材条目编号：条件用教材原文（不再按字面把模型的转述对回教材）。这味药须在该条里，否则编号作废、这行当模型自写。
 * 两味一组的条目（交泰丸「肉桂、黄连」）是成方配对，只写了一味时把另一味一起带上（第三十三轮：单列黄连、单列肉桂）。
 */
function expandTextbookEntryRow(item: unknown, prior?: ClinicalReasoningResultV2 | null, presenceFacts = ""): unknown[] {
  if (!isRecord(item) || prior?.stage !== "diagnose") return [item];
  const entry = textbookEntryById(prior.overview.tcmDiseaseName || "", prior.overview.primarySyndrome || "", prior.overview.recommendedFormulaNames || [], item.textbookEntry);
  const herbName = unwrapSingleText(item.herbName ?? item.herb ?? item["药味"] ?? item["药名"]);
  if (!entry || !herbName || !entry.herbs.some((name) => sameHerbIdentity(name, herbName))) return [item];
  const tableTrigger = `若${entry.condition.replace(/^(?:若|如果|如)/u, "")}`;
  // 模型选了教材条目、trigger 写的是病历原话（第四十四轮起提示词这样要求）：教材条件的字面在病历里找不到（「若头项强痛」对「头痛连及项背」），
  // 病历原话却是本例已见的，这一行按病历原话作本例已见的加减（不再算教材条件句，方向照常核对）；两者都不是已见时仍照教材条件写（随后按备用加减不列）。
  const ownTrigger = unwrapSingleText(item.trigger ?? item["触发条件"]) || "";
  const useOwn = Boolean(presenceFacts) && !standbyModificationsDelivered() && !presentModificationCondition(tableTrigger, presenceFacts) &&
    ownTrigger && !CONDITIONAL_MODIFICATION_TRIGGER.test(ownTrigger) && presentModificationCondition(ownTrigger, presenceFacts);
  if (useOwn) return [{ ...item, textbookEntry: undefined }];
  const trigger = tableTrigger;
  const keepOriginal = m04V2PromptEnabled() && !standbyModificationsDelivered() && ownTrigger &&
    !CONDITIONAL_MODIFICATION_TRIGGER.test(ownTrigger);
  const rows: unknown[] = [{ ...item, trigger, ...(keepOriginal ? { [TEXTBOOK_PATIENT_TRIGGER]: ownTrigger } : {}) }];
  // 教材条目的另一味是服务端代模型加的药（第七十三–七十八轮之前即有）；v2 只交付模型自己写的药味。
  if (entry.herbs.length === 2 && rewriteAllowed("mc.textbookPartnerHerb")) {
    const partner = entry.herbs.find((name) => !sameHerbIdentity(name, herbName));
    // 理由是模型为第一味写的，不能照抄给另一味（病历 1「若恶寒甚：加麻黄」理由写成「桂枝辛温解表」，第三十四轮）：写这一味自己的功效。
    if (partner) rows.push({ ...item, trigger, herbName: partner, herb: undefined, dose: undefined, reason: partnerReason(herbName, partner, entry.condition), [PARTNER_ROW]: true });
  }
  return rows;
}

const PARTNER_ROW = "__partnerRow";
/**
 * 只写教材这一条本身说的话：同用的药和针对的情况。知识库功用文本的首句不能当理由——
 * 它常是分类名（苍术「化湿药」）或混入错条（苍耳子「清热解毒」，生产病历 1，第三十四轮部署后评审）。
 */
/** 「与X同用」的行，X 这一行没留下时也不留（第三十五轮 C05：紫苏子因方向被删，带出来的炙麻黄留着，理由还写「与紫苏子同用」）。 */
export function withoutOrphanPartnerRows<T extends { reason?: unknown; herbName?: unknown }>(rows: readonly T[], candidateHerbNames: readonly string[] = []): T[] {
  const names = new Set([...rows.map((row) => String(row.herbName || "")), ...candidateHerbNames].map((name) => modificationHerbIdentity(canonicalTcmHerbIdentity(name))));
  return rows.filter((row) => {
    const match = /^与([\u4e00-\u9fff]{2,8})同用，针对/u.exec(String(row.reason || "")) || /助([\u4e00-\u9fff]{2,8})治/u.exec(String(row.reason || ""));
    const partner = match?.[1];
    return !partner || names.has(modificationHerbIdentity(canonicalTcmHerbIdentity(partner)));
  });
}

/**
 * 带出来的另一味的理由：写这味药自己的功用（核对过的功用词典的主功用，其次知识库功用文本剔除错条后的前两项，不取「化湿药」这类分类名），
 * 再说助哪一味治什么（第四十一轮 r1054 回顾：「与辛夷同用，针对鼻塞流涕重」56 份，评审读成套话）。
 */
function partnerReason(firstHerb: string, partner: string, condition: string): string {
  const verified = verifiedHerbFunctionEntry(partner)?.primary || [];
  const display = String(getTcmHerbFunctionDisplayText(partner) || "").split(/[，,、；;。]/u).map((item) => item.trim())
    .filter((item) => item.length >= 2 && !/药$/u.test(item));
  const functions = (verified.length > 0 ? verified : display).slice(0, 2);
  const target = condition.replace(/^(?:若|如果|如)/u, "").replace(/[者时，。；]+$/u, "");
  return `${functions.length > 0 ? `${functions.join("，")}，` : ""}助${firstHerb}治${target}`.slice(0, 40);
}

/** 加入有毒的药时写在这一行里：注意事项只逐味写方中原有的药（苍耳子 10g 加减行曾无任何提示，第三十四轮）。 */
function toxicAdditionNote(herbName: string): string {
  return getTcmHerbGenerationSafetyProfile(herbName).toxicity.length > 0 ? `${herbName}有毒，不可自行加量或久服` : "";
}

const MODIFICATION_PROCESSING_PREFIX = /^(?:蜜炙|麸炒|土炒|米炒|醋制|酒制|盐制|姜制|醋炒|酒炒|盐炒|姜炒|炒|炙|煅|焦|生|蜜|盐|酒|醋|姜|煨|土)$/u;
function modificationDisplayHerbName(written: string, identity: string): string {
  if (written === identity) return identity;
  // 炭药是另一种用法（若出血较多→侧柏炭），名字不能归回生品（第三十五轮 C016）。
  if (/炭$/u.test(written) && written.length >= 3) return written;
  if (written.endsWith(identity) && MODIFICATION_PROCESSING_PREFIX.test(written.slice(0, -identity.length))) return written;
  // 炮制字加别名写法（盐益智仁：规范名是益智）：去掉炮制字后仍是这味药，照模型写的（第三十五轮 A12）。
  const prefix = /^(?:蜜炙|麸炒|土炒|米炒|醋制|酒制|盐制|姜制|醋炒|酒炒|盐炒|姜炒|炒|炙|煅|焦|生|蜜|盐|酒|醋|姜)/u.exec(written)?.[0];
  return prefix && written.length - prefix.length >= 2 && canonicalTcmHerbIdentity(written.slice(prefix.length)) === identity ? written : identity;
}

/**
 * 超过行数上限时先留不同的条件（第三十四轮 D01：教材一条里的两味「若咽喉肿痛→山豆根、玄参」「若口渴→天花粉、知母」占满四行，模型写的「若发热甚→黄芩」被挤掉）。
 * 只改取舍顺序，不改行本身；同一条件的第二行里，加味排在「调整（加重方中已有的药）」前面。
 */
function withDistinctConditionsFirst<T>(rows: readonly T[]): T[] {
  const triggerOf = (row: T) => String((row as { trigger?: unknown }).trigger || "");
  const seen = new Set<string>();
  const first: T[] = [];
  const rest: T[] = [];
  for (const row of rows) {
    const key = triggerOf(row).replace(/^若/u, "").replace(/[\s，,。；;：:]/gu, "");
    if (seen.has(key)) rest.push(row);
    else {
      seen.add(key);
      first.push(row);
    }
  }
  const isAdjust = (row: T) => (row as { actionType?: unknown }).actionType === "adjust";
  return [...first, ...rest.filter((row) => !isAdjust(row)), ...rest.filter(isAdjust)];
}

/** One independent plan for each condition; only explicit textbook partner rows share it. */
export function withoutRepeatedModificationConditions<T extends { trigger?: unknown; herbName?: unknown; reason?: unknown }>(rows: readonly T[]): T[] {
  const kept: T[] = [];
  for (const row of rows) {
    const existing = kept.find((other) => distinctModificationConditions([other, row].map((item) => ({ trigger: String(item.trigger || "").replace(/^本例已见/u, "") }))) === 1);
    const partner = (row as Record<string, unknown>)[PARTNER_ROW] === true || /^与[^，]{2,8}同用，针对/u.test(String(row.reason || ""));
    if (!existing || partner) kept.push(row);
  }
  return kept;
}

function withSameConditionAdjacent<T extends { trigger?: unknown }>(rows: readonly T[]): T[] {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = String(row.trigger || "");
    groups.set(key, [...(groups.get(key) || []), row]);
  }
  return [...groups.values()].flat();
}

function normalizeModifications(
  value: unknown,
  prior?: ClinicalReasoningResultV2 | null,
  prescribedHerbNames: ReadonlySet<string> = new Set(),
  /** 方中药味按 modificationHerbIdentity 对应的写法：「调整」行的药名必须与方中那一行逐字相同（成方合同按字面核）。 */
  prescribedNameByIdentity: ReadonlyMap<string, string> = new Map(),
  presenceFacts = "",
): ModificationNormalization {
  if (!Array.isArray(value)) return { items: [], submittedCount: 0, droppedReasons: [] };
  const governedNodeIds = new Set(
    prior?.stage === "diagnose"
      ? prior.pathogenesis.chain.map((node) => node.nodeId).filter(Boolean)
      : [],
  );
  const droppedReasons: ModificationDropCode[] = [];
  // 模型把一组两味都写了时，带上另一味会重复，同条件同药只留一行（否则占满行数上限，后面补不进别的条件）。
  const seenRows = new Set<string>();
  // 模型自己把两味都写了时用它写的理由：带出来的那一行让位。
  const rowKey = (item: Record<string, unknown>) => `${unwrapSingleText(item.trigger ?? item["触发条件"]) || ""}|${modificationHerbIdentity(canonicalTcmHerbIdentity(unwrapSingleText(item.herbName ?? item.herb ?? item["药味"] ?? item["药名"]) || ""))}`;
  const allExpanded = value.flatMap((item) => expandTextbookEntryRow(item, prior, presenceFacts));
  const ownRows = new Set(allExpanded.filter((item) => isRecord(item) && !item[PARTNER_ROW]).map((item) => rowKey(item as Record<string, unknown>)));
  // 教材一条两味、模型只写了一味时带出来的另一味，若方中已有就不再占一行（第三十五轮：方中有辛夷，教材「加辛夷、苍耳子」多出一行「调整辛夷」，评审读成重复开药；
  // 写的是品种未定的属名时同理：教材「加芍药、玉竹」，方中已有白芍）。不算丢弃，这一行本来不是模型写的。模型自己写「加」方中已有的药仍按加重处理。
  const partnerAlreadyInFormula = (item: Record<string, unknown>) => {
    const name = unwrapSingleText(item.herbName ?? item.herb) || "";
    if (prescribedHerbNames.has(modificationHerbIdentity(canonicalTcmHerbIdentity(name)))) return true;
    const genus = resolveGovernedTcmHerbIdentity(name);
    return genus.status === "ambiguous" && (genus.candidates || []).some((candidate) => prescribedHerbNames.has(modificationHerbIdentity(candidate)));
  };
  const expanded = allExpanded.filter((item) => !(isRecord(item) && item[PARTNER_ROW] && (ownRows.has(rowKey(item)) || partnerAlreadyInFormula(item)))).filter((item) => {
    if (!isRecord(item)) return true;
    const key = `${unwrapSingleText(item.trigger ?? item["触发条件"]) || ""}|${modificationHerbIdentity(canonicalTcmHerbIdentity(unwrapSingleText(item.herbName ?? item.herb ?? item["药味"] ?? item["药名"]) || ""))}|${String(item.actionType ?? item.action ?? "")}`;
    if (seenRows.has(key)) return false;
    seenRows.add(key);
    return true;
  });
  const normalizedItems = expanded.flatMap((item) => {
    const drop = (reason: ModificationDropCode) => {
      droppedReasons.push(reason);
      return [];
    };
    if (!isRecord(item)) return drop("malformed");
    const actionType = normalizeModificationAction(item.actionType ?? item.action ?? item["动作"]);
    const rawTrigger = unwrapSingleText(item.trigger ?? item["触发条件"]);
    const targetRef = unwrapSingleText(item.targetRef ?? item["病机引用"]);
    const herbName = unwrapSingleText(item.herbName ?? item.herb ?? item["药味"] ?? item["药名"]);
    // 模型写的条件夹了舌脉（「若头晕较甚、苔厚腻」）：舌脉这次已经看过，不算将来的变化，去掉那一段留症状；教材条件、病历原话不动。
    const rewriteRow = rewriteAllowed("mc.normalizeModifications");
    const trigger = rewriteRow && rawTrigger && prior?.stage === "diagnose" && !textbookModificationForPrior(rawTrigger, prior, herbName ?? undefined) && !modificationTriggerGroundedInM03(rawTrigger, prior)
      ? conditionWithoutTonguePulseClauses(rawTrigger)
      : rawTrigger;
    const reason = unwrapSingleText(item.reason ?? item["理由"]);
    // 可选说明字段越界只丢这一个字段，不连累整条加减、更不连累整份提案（schema 是 2–80 字）。
    const rawSymptomPathogenesis = unwrapSingleText(item.symptomPathogenesis ?? item["本症病机"]);
    const symptomPathogenesis = rawSymptomPathogenesis && rawSymptomPathogenesis.length >= 2 && rawSymptomPathogenesis.length <= 80
      ? rawSymptomPathogenesis
      : undefined;
    // Conditional modifications are optional decision support. A malformed optional row must not
    // invalidate an otherwise complete core prescription, but no missing field may be invented.
    const rawDose = unwrapSingleText(item.dose ?? item["剂量"]);
    const dose = rawDose && /^\d{1,3}(?:\.\d)?\s*(?:g|克)$/i.test(rawDose.trim()) ? `${parseFloat(rawDose)}g` : undefined;
    const doseBearingText = [trigger, herbName, reason].filter(Boolean).join("；");
    if (!actionType || !trigger || !targetRef || !herbName || !reason) return drop("malformed");
    if (MODIFICATION_EMBEDDED_DOSE.test(doseBearingText)) {
      return drop("contains_unaudited_dose");
    }
    // 条件句的形状合格就先留下：教材条目够不够用要等编译阶段（compileModification）才知道。
    // 没写「若」的症状（「大便偏干」）M03 依据里没引到时补上「若」按条件句走，病历写着的交付面写成「本例已见」（第三十五轮 W12：病历有大便偏干，这行被丢）。
    const conditionalForm = rewriteRow && !modificationTriggerGroundedInM03(trigger, prior) && !/^\s*若/u.test(trigger) && modelConditionalTriggerShape(`若${trigger}`) ? `若${trigger}` : trigger;
    if (rewriteRow && !modificationTriggerGroundedInM03(conditionalForm, prior) && !modelConditionalTriggerShape(conditionalForm)) return drop("trigger_not_current_fact");
    const normalizedHerbName = canonicalTcmHerbIdentity(herbName.trim());
    // 随症加减是可选决策支持，不能让一条模型臆造的药味、病机引用或动作拖垮
    // 已通过核心契约的候选处方。服务端只保留知识库可识别且与当前上下文一致的行。
    if (!isKnownTcmHerbName(normalizedHerbName)) return drop("unknown_herb");
    // 按原写法判管制与缺量（I1.auto）：下游只见到归一后的显示名（朴硝→芒硝、酒浸枸杞子→枸杞子），在这里不判就判不到了。
    if (actionType === "add" && modificationRegulatedHerb(herbName.trim(), normalizedHerbName)) return drop("clinician_dosed_regulated_herb");
    const volumeDose = !dose && rawDose && liquidHerbDoseRule(normalizedHerbName) && liquidHerbDoseMl(normalizedHerbName, pipelineMode() === "v2" ? rawDose : normalizedLiquidHerbDose(normalizedHerbName, rawDose.trim())) != null
      ? normalizedLiquidHerbDose(normalizedHerbName, rawDose.trim()) : undefined;
    if (actionType === "add" && !dose && !volumeDose && modificationDoseLockedHerb(herbName.trim(), normalizedHerbName)) return drop("no_dose_basis");
    if (rewriteRow ? governedNodeIds.size > 0 && !governedNodeIds.has(targetRef) : !/^P\d{1,2}$/u.test(targetRef)) return drop("invalid_target");
    const herbIdentity = modificationHerbIdentity(normalizedHerbName);
    if ((actionType === "adjust" || (rewriteRow && actionType === "remove")) && !prescribedHerbNames.has(herbIdentity)) return drop("action_conflicts_with_candidate");
    // 动作写「加」、理由却在说把这味去掉（2026-10-24 甲方 100 例 C098：「若咯血量增多：加川芎（活血力强，出血增多时暂去以防动血）」）：
    // 自相矛盾的一行不交付。
    if (actionType === "add" && addModificationReasonSaysRemove(herbName, reason)) return drop("action_conflicts_with_candidate");
    if (actionType === "add" && prescribedHerbNames.has(herbIdentity)) {
      if (!rewriteRow) return drop("action_conflicts_with_candidate");
      const prescribedName = prescribedNameByIdentity.get(herbIdentity);
      if (!prescribedName) return drop("action_conflicts_with_candidate");
      return [{
        ...item,
        trigger: conditionalForm,
        targetRef,
        actionType: "adjust" as const,
        herbName: prescribedName,
        dose,
        reason: increasedDoseReason(prescribedName, reason),
        ...(symptomPathogenesis ? { symptomPathogenesis } : { symptomPathogenesis: undefined }),
      }];
    }
    return [{
      ...item,
      trigger: conditionalForm,
      targetRef,
      actionType,
      // 加味保留炮制写法（煅瓦楞子、炒白术、焦山楂）：行里没有单独的炮制栏，归一成基原药等于把炮制丢了（第三十四轮改坏审计）。
      // 下游判据都按身份比（canonicalTcmHerbIdentity 会去掉这些前缀），只是显示。
      herbName: actionType === "add" ? modificationDisplayHerbName(herbName.trim(), normalizedHerbName) : normalizedHerbName,
      dose: dose ?? volumeDose,
      reason,
      ...(symptomPathogenesis ? { symptomPathogenesis } : { symptomPathogenesis: undefined }),
    }];
  });
  if (normalizedItems.length > MAX_MODEL_MODIFICATION_ROWS) {
    droppedReasons.push(...Array.from(
      { length: normalizedItems.length - MAX_MODEL_MODIFICATION_ROWS },
      () => "bounded_limit" as const,
    ));
  }
  // 超过行数时病历已写着的症状先留（第三十五轮：病历有「大便干」，「大便秘结→火麻仁」排在后面被挤掉，留下的却是还没发生的「若…」）。
  const recordedFirst = (rows: typeof normalizedItems) => prior?.stage === "diagnose"
    ? [...rows.filter((row) => resolveModificationTriggerSource(row.trigger, prior)), ...rows.filter((row) => !resolveModificationTriggerSource(row.trigger, prior))]
    : [...rows];
  const items = (rewriteAllowed("mc.normalizeModifications") ? withDistinctConditionsFirst(recordedFirst(normalizedItems)) : normalizedItems).slice(0, MAX_MODEL_MODIFICATION_ROWS);
  // 钳到契约上限：submittedCount 的 `.max(30)` 没有 catch，31 条**可选**随症加减会让整份
  // M04 提案落到 T1 硬拒且无修复引导——直接违反本文件上方写下的不变量（畸形的可选行不得
  // 作废一份完整的核心处方）。真实提交量另走日志，不进契约。
  // 按展开后的行数算：一条教材两味会展开成两行，按模型写的行数算会出现「提交 3、保留 4、丢弃 0，却写丢了 2 条」。
  return { items, submittedCount: Math.min(expanded.length, MODIFICATION_REVIEW_COUNT_LIMIT), droppedReasons };
}

/** 测试用：规整后的加减行。 */
export function normalizeModificationsForTest(value: unknown, prior: ClinicalReasoningResultV2): Array<{ trigger: string; herbName: string }> {
  return normalizeModifications(value, prior).items as unknown as Array<{ trigger: string; herbName: string }>;
}

function summarizeModificationReview(
  submittedCount: number,
  retainedCount: number,
  reasons: ModificationDropCode[],
) {
  const grouped = [...new Set(reasons)].map((code) => ({
    code,
    count: reasons.filter((reason) => reason === code).length,
    message: MODIFICATION_DROP_MESSAGES[code],
  }));
  return {
    submittedCount,
    retainedCount,
    droppedCount: Math.max(0, submittedCount - retainedCount),
    droppedReason: grouped.length > 0
      ? grouped.map((item) => `${item.message}${item.count > 1 ? `（${item.count}条）` : ""}`).join("；")
      : null,
    droppedReasons: grouped,
  };
}

function trustedCandidateName(
  prior: ClinicalReasoningResultV2 | null | undefined,
  proposedName?: string,
): string | undefined {
  if (!prior || prior.stage !== "diagnose") return undefined;
  if (["self_devised", "none"].includes(prior.overview.formulaSelectionMode || "none")) {
    // 辨证阶段定的是教材代表方、只是目录里没有可逐味核对的基准：方名沿用辨证阶段写下的教材方名。
    const direction = prior.overview.recommendedFormulaDirection?.trim() || "";
    const row = textbookRowForSyndrome(prior.overview.tcmDiseaseName || "", prior.overview.primarySyndrome || "");
    if (row && direction && row.formulas.some((name) => direction.includes(name))) {
      return /加减$/.test(direction) ? direction : `${direction}加减`;
    }
    return "本例辨证组方";
  }
  // 流派按书锁的方（「润肠丸（《脾胃论》）」）显示时不带书名：带书名的候选方名会被方名核对判成不是该方而剥成自拟方
  //（第七十四轮实链：东垣润肠丸原方药味齐全仍交付「本例辨证组方」）。身份仍由 formulaNames 里的锁定写法按书核对。
  const names = Array.from(new Set((prior.overview.recommendedFormulaNames || [])
    .map((name) => formulaNameWithoutBook(name.trim()))
    .filter(Boolean)));
  if (names.length > 0) {
    const base = prior.overview.formulaSelectionMode === "combined" && names.length > 1
      ? names.join("合")
      : prior.overview.formulaSelectionMode === "alternatives"
        ? names.find((name) => proposedName?.includes(name)) || names[0]
        : names[0];
    return /加减$/.test(base) ? base : `${base}加减`;
  }
  const direction = prior.overview.recommendedFormulaDirection?.trim();
  return direction || undefined;
}

// 甲方只展示 name。原稿明确写出的普通炮制名可以原样通过编译，但不能根据病历
// 或用途替模型选规格。身份、剂量、煎法、人群或毒性有一项不能核实，就保留原合同的处理。
function keepWrittenPreparation(written: string, base: string, processing: unknown): boolean {
  if (pipelineMode() !== "v2" || !processing || typeof processing !== "string" ||
      written !== processing + base || ordinaryProcessedBaseHerbName(written) !== base) return false;
  const entry = resolveGovernedTcmHerbIdentity(written);
  if (entry.status !== "source_backed_preparation_form" || entry.canonicalName !== base ||
      entry.preparation !== processing || entry.candidates.length > 0) return false;
  if (!getTcmHerbDoseLimit(base) || !knownWithSameDose(written, base) ||
      requiredDecoctionRequirement(written) !== requiredDecoctionRequirement(base) ||
      isClinicianDoseHerb(written) || isClinicianDoseHerb(base) ||
      isClinicianDosedRegulatedHerb(written) || isClinicianDosedRegulatedHerb(base)) return false;
  return JSON.stringify(chpPregnancyLabel(written)) === JSON.stringify(chpPregnancyLabel(base)) &&
    JSON.stringify(getTcmHerbGenerationSafetyProfile(written)) === JSON.stringify(getTcmHerbGenerationSafetyProfile(base));
}

function normalizeHerb(
  value: unknown,
  fallbackName?: string,
): unknown {
  if (!isRecord(value)) return value;
  const herb = { ...value };
  const rawName = unwrapSingleText(herb.name ?? herb.herbName ?? herb["药名"]) || fallbackName;
  if (rawName) {
    const operation = /^(?:生|制|炒|麸炒|土炒|米炒|蜜炙|炙|醋制|酒制|盐制|姜制|醋炒|酒炒|盐炒|姜炒|煅|炮|炒炭|煅炭|切片|去粗皮|去皮|去心|去芦|去核|擘|捣碎|打碎|研碎|劈开|捣碎后同煎|打碎后同煎|先煎|久煎|后下|包煎|另煎|另炖|烊化|冲服|兑服|同煎|禁止同煎)$/;
    const parentheticalGroups = Array.from(rawName.matchAll(/[（(]([^（）()]{1,30})[）)]/g), (match) => match[1].trim());
    const parentheticalOperations = parentheticalGroups.flatMap((group) => group.split(/[、，,；;]|或(?=另煎|另炖|后下|冲服)/).map((item) => item.trim()).filter(Boolean));
    const withoutParentheses = rawName.replace(/[（(][^（）()]{1,30}[）)]/g, "").trim();
    const suffix = withoutParentheses.match(/(捣碎后同煎|打碎后同煎|禁止同煎|先煎|久煎|后下|包煎|另煎|另炖|烊化|冲服|兑服)$/)?.[1];
    const operationalAnnotations = [...parentheticalOperations, ...(suffix ? [suffix] : [])];
    const annotationsAreControlled = operationalAnnotations.length > 0 &&
      parentheticalOperations.every((item) => operation.test(item));
    if (annotationsAreControlled) {
      herb.name = (suffix ? withoutParentheses.slice(0, -suffix.length) : withoutParentheses).trim();
      const processingAnnotations = operationalAnnotations.filter((item) => /^(?:生|制|炒|麸炒|土炒|蜜炙|炙|醋制|酒制|盐制|姜制|煅|捣碎|打碎|研碎|劈开)/.test(item));
      const decoctionAnnotations = operationalAnnotations.filter((item) => /(?:先煎|久煎|后下|包煎|另煎|另炖|烊化|冲服|兑服|同煎)/.test(item));
      if (!herb.processing && processingAnnotations.length > 0) herb.processing = [...new Set(processingAnnotations)].join("、");
      if (!herb.decoctionRequirement && decoctionAnnotations.length > 0) herb.decoctionRequirement = [...new Set(decoctionAnnotations)].join("、");
    } else {
      herb.name = rawName;
    }

    const currentName = typeof herb.name === "string" ? herb.name.trim() : "";
    // 原写法是管制/濒危（朴硝、枯矾、生半夏、生附子）：保留原写法，不剥炮制字、不归一到规范身份（芒硝、白矾、半夏、附子），
    // 交给定稿按管制药单味拿出、请医生另行开具。此前名字一归一，合同与定稿只见到普通药，模型写的生品管制药带着剂量交付（I1 主方，2026-12-13）。
    const regulatedWritten = Boolean(currentName) && isClinicianDosedRegulatedHerb(currentName);
    if (currentName && !regulatedWritten && !isKnownTcmHerbName(currentName)) {
      const prefixPattern = /^(麸炒|土炒|米炒|蜜炙|醋制|酒制|盐制|姜制|醋炒|酒炒|盐炒|姜炒|炒|炙|制|煅|炮|焦|生)(.+)$/;
      const suffixPattern = /^(.{2,})(炒炭|煅炭|炭)$/;
      const prefixed = currentName.match(prefixPattern);
      const suffixed = currentName.match(suffixPattern);
      const baseName = prefixed?.[2]?.trim() || suffixed?.[1]?.trim() || "";
      const processingName = prefixed?.[1] || suffixed?.[2] || "";
      if (baseName && processingName && isKnownTcmHerbName(baseName)) {
        herb.name = baseName;
        const existing = unwrapSingleText(herb.processing ?? herb["炮制"] ?? herb["规格"]);
        herb.processing = [...new Set([existing, processingName].filter((item): item is string => Boolean(item)))].join("、");
      }
    }
    const normalizedCurrentName = typeof herb.name === "string" ? herb.name.trim() : "";
    const canonicalName = canonicalTcmHerbIdentity(normalizedCurrentName);
    if (!regulatedWritten && canonicalName && isKnownTcmHerbName(canonicalName)) {
      if (canonicalName !== normalizedCurrentName) {
        const processingPrefix = normalizedCurrentName.match(/^(蜜炙|麸炒|土炒|米炒|醋制|酒制|盐制|姜制|醋炒|酒炒|盐炒|姜炒|炒|炙|制|煅|炮|焦|煨|土)(.+)$/)?.[1];
        if (processingPrefix) {
          const existing = unwrapSingleText(herb.processing ?? herb["炮制"] ?? herb["规格"]);
          herb.processing = [...new Set([existing, processingPrefix].filter((item): item is string => Boolean(item)))].join("、");
        } else if (!unwrapSingleText(herb.processing ?? herb["炮制"] ?? herb["规格"])) {
          // 后缀式炮制名（艾叶炭、栀子炭、蒲黄炭……）经受治理药名补充归一到基原药后，「炭」不能随名字一起消失：
          // 没有前缀可取时，用药名身份表登记的炮制说明（preparation）补上。
          const preparation = resolveGovernedTcmHerbIdentity(normalizedCurrentName).preparation;
          if (preparation) herb.processing = preparation;
        }
      }
      if (herb.isToxic === true || normalizedCurrentName !== rawName ||
          !keepWrittenPreparation(normalizedCurrentName, canonicalName, herb.processing)) herb.name = canonicalName;
    }
  }
  herb.dose = normalizeDose(herb.dose ?? herb["剂量"]);
  if (typeof herb.name === "string" && typeof herb.dose === "string") herb.dose = normalizedLiquidHerbDose(herb.name, herb.dose);

  const processing = unwrapSingleText(herb.processing ?? herb["炮制"] ?? herb["规格"]);
  if (processing) herb.processing = processing;
  // 2026-10-12 起提示词让模型在无炮制时省略 processing；契约是「字符串或 null」，缺省即 null。
  else if (herb.processing === undefined) herb.processing = null;
  const role = unwrapSingleText(herb.role ?? herb["君臣佐使"]);
  if (role) {
    const canonical = normalizePrescriptionRole(role);
    if (["君", "臣", "佐", "使"].includes(String(canonical))) {
      herb.role = canonical;
    } else {
      const compact = role.toLowerCase().replace(/[\s（）()\[\]【】_:：-]/g, "").replaceAll("药", "");
      const aliases: Array<[RegExp, "君" | "臣" | "佐" | "使"]> = [
        [/^(?:主|核心|首要|monarch|chief|principal)$/, "君"],
        [/^(?:辅|重要辅助|minister|deputy)$/, "臣"],
        [/^(?:协助|佐助|assistant|adjunct)$/, "佐"],
        [/^(?:引经|调和|envoy|guide)$/, "使"],
      ];
      const matched = aliases.find(([pattern]) => pattern.test(compact));
      if (matched) herb.role = matched[1];
    }
  }
  const decoctionRequirement = unwrapSingleText(herb.decoctionRequirement ?? herb["煎法"]);
  if (decoctionRequirement) herb.decoctionRequirement = decoctionRequirement;
  const herbFunction = unwrapSingleText(herb.function ?? herb["功用"] ?? herb["作用"]);
  if (herbFunction) herb.function = herbFunction;
  else delete herb.function;
  const rawTargetKind = unwrapSingleText(herb.targetKind ?? herb["靶点类型"]);
  if (rawTargetKind) {
    const compactTargetKind = rawTargetKind.toLowerCase().replace(/[\s_-]/g, "");
    if (/^(?:pathogenesisnode|病机节点|病机)$/.test(compactTargetKind)) herb.targetKind = "pathogenesis_node";
    if (/^(?:formulastructure|方剂结构|组方结构)$/.test(compactTargetKind)) herb.targetKind = "formula_structure";
  }
  const targetRef = unwrapSingleText(herb.targetRef ?? herb["靶点引用"]);
  if (targetRef) herb.targetRef = targetRef;
  // targetKind 由 targetRef 推出（2026-10-12 输出瘦身：模型不再逐味写这个冗余键）。只在模型没写时推断；
  // 写了且与引用矛盾的（formula_structure + P1）照旧交给语义校验驱动修复，不在这里改写临床关系。
  if (!rawTargetKind && herb.targetKind == null && typeof herb.targetRef === "string") {
    if (/^P\d{1,2}$/.test(herb.targetRef)) herb.targetKind = "pathogenesis_node";
    else if (/^formula_structure$/i.test(herb.targetRef)) {
      herb.targetKind = "formula_structure";
      herb.targetRef = "FORMULA_STRUCTURE";
    }
  }
  if (herb.targetKind === "pathogenesis_node") {
    // structureRole only describes controlled formula-structure support. It is inapplicable to a
    // pathogenesis-node herb, so explanatory provider text must not invalidate an otherwise safe row.
    herb.structureRole = null;
  } else if (herb.targetKind === "formula_structure") {
    // Preserve the submitted reference. Only the exact governed constant is valid; a contradictory
    // P-node or provider prose must reach semantic validation and trigger repair, never be silently
    // rewritten into a different clinical relationship.
    if (!herb.targetRef) herb.targetRef = "FORMULA_STRUCTURE";
    const structureRole = unwrapSingleText(herb.structureRole ?? herb["结构作用"]);
    const normalizedStructureRole = normalizeFormulaStructureRole(structureRole) ||
      (/^(?:佐|使)$/.test(String(herb.role || "")) ? "harmonize" : undefined);
    if (normalizedStructureRole) herb.structureRole = normalizedStructureRole;
  }
  return herb;
}

function normalizeHerbs(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((herb) => normalizeHerb(herb));
  if (!isRecord(value)) return value;
  const entries = Object.entries(value);
  if (entries.length === 0 || entries.length > 50) return value;
  return entries.map(([name, herb]) => normalizeHerb(herb, name));
}

const HERB_ROLE_RANK: Readonly<Record<string, number>> = { 君: 4, 臣: 3, 佐: 2, 使: 1 };
const gramsOf = (dose: unknown) => {
  const match = typeof dose === "string" ? dose.trim().match(/^(\d+(?:\.\d+)?)\s*(?:g|克)$/iu) : null;
  return match ? Number(match[1]) : undefined;
};

/**
 * 同一标准规范身份（canonicalTcmHerbIdentity，含别名与同源炮制品）的药味行合并成一行（2026-10-19 M 集 RobustSDT-single_0329：
 * 寒邪客胃证「香苏散合良附丸加减」两首方都有香附，模型列了两行；下面 superRefine 判「必须合并」，修复轮照样重复列，
 * 三轮之后整页无候选，m04_truncated_no_candidate）。合方共有的药本就是同一味，合并是确定性的，不该靠修复轮：
 *  · 名称、位置、功效说明、炮制与煎法取第一行（第一行没写的炮制/煎法用后一行的）；
 *  · 剂量取两行中较大的（之后编译器照常按药典上限核，超上限的封顶并写明原值）；任一行剂量读不出克数时保留第一行的；
 *  · 君臣佐使取较高的；角色来自后一行时，它的病机指向（targetKind/targetRef/structureRole）随角色一起取——
 *    合同要求君药指向 P1，只升角色不换指向会把一个合格的君药判成指向次要病机；
 *  · 有毒标记任一行为真即为真。
 * 身份按 canonicalTcmHerbIdentity 判，与 superRefine 同一个函数（生地黄与熟地黄、白芍与赤芍各是一味，不合并）；
 * 身份为空（认不出的药名）的行不合并，照旧交给 superRefine 与合同。superRefine 的检查保留作兜底。
 */
function mergeSameIdentityHerbRows(value: unknown, identicalMedicationOnly = false): unknown {
  if (!Array.isArray(value)) return value;
  const merged: unknown[] = [];
  const indexByIdentity = new Map<string, number>();
  let mergedRows = 0;
  for (const herb of value) {
    const identity = isRecord(herb) && typeof herb.name === "string" ? canonicalTcmHerbIdentity(herb.name) : "";
    const at = identity ? indexByIdentity.get(identity) : undefined;
    if (at == null || !isRecord(herb)) {
      if (identity) indexByIdentity.set(identity, merged.length);
      merged.push(herb);
      continue;
    }
    const first = merged[at] as Record<string, unknown>;
    if (identicalMedicationOnly) {
      // 同一药味有时被主治和方内结构各写一遍。v2 只删医嘱完全相同的重复行，
      // 保留较高角色的原行。别名、剂量、炮制、煎法、毒性不一致仍交给原合同拒绝。
      const rank = (row: Record<string, unknown>) => HERB_ROLE_RANK[String(row.role)] || 0;
      if (!rank(first) || !rank(herb) || !gramsOf(first.dose) ||
        ["name", "dose", "processing", "decoctionRequirement", "isToxic"].some(key => (first[key] ?? null) !== (herb[key] ?? null)) ||
        (first.targetRef !== herb.targetRef && ![first.targetRef, herb.targetRef].includes("FORMULA_STRUCTURE"))) {
        merged.push(herb);
        continue;
      }
      if (rank(herb) > rank(first)) merged[at] = herb;
      mergedRows += 1;
      continue;
    }
    const next: Record<string, unknown> = { ...first };
    const firstGrams = gramsOf(first.dose);
    const laterGrams = gramsOf(herb.dose);
    if (firstGrams != null && laterGrams != null && laterGrams > firstGrams) next.dose = herb.dose;
    if ((HERB_ROLE_RANK[String(herb.role)] || 0) > (HERB_ROLE_RANK[String(first.role)] || 0)) {
      next.role = herb.role;
      for (const key of ["targetKind", "targetRef", "structureRole"] as const) {
        if (key in herb) next[key] = herb[key];
        else delete next[key];
      }
    }
    for (const key of ["processing", "decoctionRequirement", "function"] as const) {
      if ((next[key] == null || next[key] === "") && herb[key] != null && herb[key] !== "") next[key] = herb[key];
    }
    if (herb.isToxic === true) next.isToxic = true;
    merged[at] = next;
    mergedRows += 1;
  }
  if (mergedRows > 0) console.info("[tcm-cdss:telemetry] m04_same_identity_herb_rows_merged", { mergedRows });
  return mergedRows > 0 ? merged : value;
}

function normalizeEmperorCardinality(value: unknown): unknown {
  if (!Array.isArray(value)) return value;
  const emperorIndexes = value.flatMap((herb, index) =>
    isRecord(herb) && herb.role === "君" ? [index] : []
  );
  if (emperorIndexes.length <= 2) return value;
  // The provider already chose the medicines and their pathogenesis targets. Cardinality is a
  // redundant presentation invariant, so demote excess labels without adding/removing a medicine,
  // changing a dose, or retargeting clinical meaning. Only P1-targeted emperors may survive; if the
  // provider supplied no P1 emperor, retain the invalid result for targeted clinical repair.
  const primaryEmperorIndexes = emperorIndexes.filter((index) => {
    const herb = value[index];
    return isRecord(herb) && herb.targetKind === "pathogenesis_node" && herb.targetRef === "P1";
  });
  if (primaryEmperorIndexes.length === 0) return value;
  const retained = new Set(primaryEmperorIndexes.slice(0, 2));
  return value.map((herb, index) =>
    isRecord(herb) && herb.role === "君" && !retained.has(index)
      ? { ...herb, role: "臣" }
      : herb
  );
}

function normalizeM04ProposalInput(
  value: unknown,
  prior?: ClinicalReasoningResultV2 | null,
  instructionRecords?: InstructionRecordPool,
  /** 判加减条件是否本例已见的材料（modificationPresenceFactsFor）；没有时教材条目照教材条件写。 */
  presenceFacts = "",
): unknown {
  if (!isRecord(value)) return value;
  if (value.schemaVersion != null && value.schemaVersion !== "tcm-cdss-m04-proposal-v1") {
    // A targeted M04 repair can preserve the preceding response's reasoning-v2 version string
    // while still returning only the minimal proposal envelope. The server compiler owns the
    // final V2 object, so that scalar envelope drift is safe to canonicalize only when none of the
    // full-reasoning fields are present. A genuine V2 object (or any object trying to rewrite
    // M03-owned diagnosis/pathogenesis/therapy/formula state) remains rejected below instead of
    // being silently projected into a prescription.
    const fullReasoningKeys = [
      "overview",
      "westernDiagnosis",
      "pathogenesis",
      "therapy",
      "formula",
      "lineageAdaptation",
      "management",
      "terminologyMappings",
      "contractSignature",
    ] as const;
    // `stage: "prescribe"` is another redundant envelope scalar that a targeted repair may retain.
    // It cannot rewrite any signed M03 decision because this compiler rebuilds the final V2 object
    // from `prior`; reject every other stage and every actual full-reasoning section below.
    if ((value.stage != null && value.stage !== "prescribe") ||
      fullReasoningKeys.some((key) => value[key] != null)) return value;
  }

  let rawCandidate = value.candidate;
  if (rawCandidate == null && Array.isArray(value.candidates) && value.candidates.length === 1) {
    rawCandidate = value.candidates[0];
  }
  if (rawCandidate == null && isRecord(value.candidates)) rawCandidate = value.candidates;
  if (rawCandidate == null && (value.name != null || value.formulaName != null) && (value.herbs != null || value.medicines != null)) {
    rawCandidate = value;
  }
  if (typeof rawCandidate === "string" && !rawCandidate.trim().startsWith("{") && (value.herbs != null || value.medicines != null)) {
    rawCandidate = { name: rawCandidate, herbs: value.herbs ?? value.medicines, decoction: value.decoction };
  }
  if (Array.isArray(rawCandidate)) {
    if (rawCandidate.length !== 1) return value;
    rawCandidate = rawCandidate[0];
  }
  if (typeof rawCandidate === "string" && rawCandidate.trim().startsWith("{")) {
    try {
      const nested = JSON.parse(rawCandidate);
      if (isRecord(nested)) rawCandidate = nested;
    } catch {
      return value;
    }
  }
  if (isRecord(rawCandidate)) {
    const entries = Object.entries(rawCandidate);
    const nestedEntry = entries.length === 1 && /^(?:0|value|data|proposal|candidate)$/.test(entries[0][0])
      ? entries[0][1]
      : undefined;
    if (isRecord(nestedEntry)) rawCandidate = nestedEntry;
  }
  if (!isRecord(rawCandidate)) return value;

  const placement = resolveM04ArrayPlacement(value, rawCandidate);
  if (placement.conflict) return undefined;
  const envelope = placement.value;
  const candidate = { ...(placement.repairs.length && isRecord(envelope.candidate) ? envelope.candidate : rawCandidate) };
  const proposedName = unwrapSingleText(candidate.name ?? candidate.formulaName ?? candidate["方名"]);
  const lockedName = trustedCandidateName(prior, proposedName);
  if (lockedName || proposedName) candidate.name = lockedName || proposedName;
  // These four fields are optional narrative explanations. Providers occasionally return an
  // object such as `{ condition, reason }` instead of the requested string. Rejecting the entire
  // dose candidate for that presentation drift spends every repair round on a field the server
  // can already derive deterministically from signed M03. Preserve an unambiguous scalar wrapper;
  // otherwise omit only the malformed optional narrative so compileM04Proposal uses its governed
  // fallback. Herb identity, dose, role, target and regimen fields remain fail-closed below.
  for (const field of ["therapyMatch", "applicable", "notApplicable", "formulaAnalysis"] as const) {
    const normalized = unwrapSingleText(candidate[field]);
    if (normalized) candidate[field] = normalized;
    else if (candidate[field] != null) delete candidate[field];
  }
  const normalizedHerbs = normalizeHerbs(candidate.herbs ?? candidate.medicines ?? candidate["药味"]);
  const foodOnlyNames = rewriteAllowed("mc.herbRows") && Array.isArray(normalizedHerbs) ? normalizedHerbs.flatMap((herb) => isRecord(herb) && rxConstraints.foodOnlyHerbs.includes(String(herb.name || "")) ? [String(herb.name)] : []) : [];
  // Food/vehicles are removed before the dose schema: a pig trotter cannot invalidate the medicine rows.
  candidate.herbs = !rewriteAllowed("mc.herbRows") ? mergeSameIdentityHerbRows(normalizedHerbs, true) : normalizeEmperorCardinality(
    mergeSameIdentityHerbRows(Array.isArray(normalizedHerbs) ? normalizedHerbs.filter((herb) => !isRecord(herb) || !foodOnlyNames.includes(String(herb.name || ""))) : normalizedHerbs),
  );

  const rawDecoction = unwrapRegimenRecord(candidate.decoction ?? candidate["煎服"]);
  const decoction = rawDecoction ? { ...rawDecoction } : {};
  const normalizedDoseCount = normalizeDoseCount(decoction.doseCount ?? decoction["剂数"]);
  const normalizedCourse = normalizeCourse(decoction.course ?? decoction["疗程"]);
  const doseCount = typeof normalizedDoseCount === "string"
    ? controlledDoseCount(normalizedDoseCount)
    : undefined;
  const courseDays = typeof normalizedCourse === "string"
    ? controlledCourseDays(normalizedCourse)
    : undefined;
  let dosesPerDay = coerceRegimenPositiveInt(decoction.dosesPerDay);
  if (dosesPerDay != null) decoction.dosesPerDay = dosesPerDay;
  const administrationTimesPerDay = coerceRegimenPositiveInt(decoction.administrationTimesPerDay);
  if (administrationTimesPerDay != null) decoction.administrationTimesPerDay = administrationTimesPerDay;
  // Structured frequency fields omitted by the provider but present in its own method free text
  // ("每日1剂，早晚分2次温服") are extracted deterministically; no invention, absence still
  // fails closed at the contract.
  if (decoction.dosesPerDay == null || decoction.administrationTimesPerDay == null) {
    const derived = deriveRegimenFromMethodText(unwrapSingleText(decoction.method ?? decoction["煎服法"] ?? decoction["方法"]));
    if (decoction.dosesPerDay == null && derived.dosesPerDay != null) {
      decoction.dosesPerDay = derived.dosesPerDay;
      dosesPerDay = derived.dosesPerDay;
    }
    if (decoction.administrationTimesPerDay == null && derived.administrationTimesPerDay != null) {
      decoction.administrationTimesPerDay = derived.administrationTimesPerDay;
    }
  }
  // Total doses and daily doses jointly determine the course. Do not invent either frequency
  // dimension; only canonicalize the redundant course when the submitted controlled values agree.
  if (doseCount != null && dosesPerDay != null && doseCount % dosesPerDay === 0) {
    decoction.doseCount = `${doseCount}剂`;
    decoction.course = `${doseCount / dosesPerDay}日`;
  } else if (courseDays != null && dosesPerDay != null && courseDays * dosesPerDay <= 30) {
    decoction.doseCount = `${courseDays * dosesPerDay}剂`;
    decoction.course = `${courseDays}日`;
  } else if (doseCount != null && dosesPerDay != null && normalizedCourse == null) {
    // 紧凑提案里 course 是服务端字段（严格 schema 下 provider 根本发不出来），总剂数却不能被
    // 每日剂数整除（7剂 + 每日2剂）。此前这里把 course 留成 undefined，M04ProposalSchema 因
    // 「缺必填」整份拒绝，码 m04_proposal_invalid_type_candidate_decoction_course 又没有修复提示，
    // 同码再来一轮即 fixpoint → 医生拿到 0 味（2026-09-08 实测复现）。
    // 服务端不替模型发明剂数：总剂数原样保留，疗程按向上取整推导给出，让下方 superRefine 的
    // course_inconsistent 以**有指导**的修复驱动模型改正剂数（或每日剂数），而不是无指导重采样。
    decoction.doseCount = `${doseCount}剂`;
    decoction.course = `${Math.ceil(doseCount / dosesPerDay)}日`;
  } else {
    decoction.doseCount = normalizedDoseCount;
    decoction.course = normalizedCourse;
  }
  // These fields are optional because the server owns their final canonical form. Providers
  // commonly wrap a scalar as { value: "..." } or ["..."]; normalize an unambiguous wrapper and
  // drop an empty/malformed optional value instead of rejecting an otherwise complete proposal.
  const method = unwrapSingleText(decoction.method ?? decoction["煎服法"] ?? decoction["方法"]);
  if (method) decoction.method = method;
  else delete decoction.method;
  const followUpNode = unwrapSingleText(decoction.followUpNode ?? decoction["复诊节点"] ?? decoction["随访节点"]);
  if (followUpNode) decoction.followUpNode = followUpNode;
  else delete decoction.followUpNode;
  candidate.decoction = decoction;

  const concreteMedicationValue = (item: unknown) => typeof item === "string" &&
    item.trim().length > 0 &&
    !/(?:按说明书|医生复核|医生评估|待确认|待核验|待检索|结合病情|另行确定)/.test(item);
  // Some providers preserve every required M04 sibling but accidentally place the three
  // proposal-level fields inside candidate after a targeted repair. Their names and ownership are
  // unambiguous, so lift only those exact fields without changing any clinical value. This is an
  // envelope canonicalization, not a safety relaxation; each lifted value still passes its normal
  // schema and semantic validation below.
  const rawPatentAndWestern = envelope.patentAndWestern ?? candidate.patentAndWestern;
  const rawModifications = envelope.modifications ?? candidate.modifications;
  const rawNonPharmaValue = envelope.nonPharma ?? candidate.nonPharma;
  const patentAndWestern = Array.isArray(rawPatentAndWestern)
    ? rawPatentAndWestern.flatMap((rawRow) => {
        if (!isRecord(rawRow)) return [];
        // 说明书字段由服务端按 evidenceId 从模型看到的同一条记录补齐（instruction-record-pool）。
        const raw = fillMedicineRowFromInstructionRecord(rawRow, instructionRecords);
        if (![raw.name, raw.evidenceId, raw.evidenceFingerprint, raw.correspondingProblem]
          .every(concreteMedicationValue)) return [];
        const normalizedRaw = { ...raw };
        if (normalizedRaw.evidenceSource == null) delete normalizedRaw.evidenceSource;
        const parsed = PatentAndWesternProposalSchema.safeParse(normalizedRaw);
        return parsed.success ? [parsed.data] : [];
      }).slice(0, 6)
    : [];
  const prescribedHerbNames = new Set(
    Array.isArray(candidate.herbs)
      ? candidate.herbs.flatMap((herb) => isRecord(herb) && typeof herb.name === "string" ? [modificationHerbIdentity(herb.name)] : [])
      : [],
  );
  const prescribedNameByIdentity = new Map(
    Array.isArray(candidate.herbs)
      ? candidate.herbs.flatMap((herb) => isRecord(herb) && typeof herb.name === "string" ? [[modificationHerbIdentity(herb.name), herb.name.trim()] as const] : [])
      : [],
  );
  const modificationNormalization = normalizeModifications(rawModifications, prior, prescribedHerbNames, prescribedNameByIdentity, presenceFacts);
  const modifications = modificationNormalization.items;
  const rawNonPharma = isRecord(rawNonPharmaValue) ? { ...rawNonPharmaValue } : rawNonPharmaValue;
  const nonPharma = isRecord(rawNonPharma)
    ? (() => {
        const submittedPrecautions = normalizeSubmittedPrecautions(rawNonPharma.precautions);
        const precautions = submittedPrecautions.length > 0
          ? submittedPrecautions
          : deterministicPrecautions(prior);
        return {
        ...rawNonPharma,
        // 食疗文字属于建议质量，不拥有对整张已通过剂量/配伍/特殊人群门禁处方的一票否决权。
        // 模型未给出普通餐食示例时只补齐这一段，候选药味和 M03 锁定结论保持不变。
        diet: !rewriteAllowed("mc.dietPlan") && unwrapSingleText(rawNonPharma.diet) ? unwrapSingleText(rawNonPharma.diet) : [ensureConcreteClinicianDietPlan(rawNonPharma.diet), ...(foodOnlyNames.length ? [`${foodOnlyNames.join("、")}属食材，如需食用请结合饮食习惯及过敏情况另行安排。`] : [])].join("；"),
        exercise: unwrapSingleText(rawNonPharma.exercise ?? rawNonPharma["运动保健"]) || null,
        acupointCare: null,
        // These are optional recommendations chosen from a server-owned catalog. Extra, repeated,
        // or malformed model rows must not invalidate an otherwise usable prescription.
        tcmTreatments: Array.isArray(rawNonPharma.tcmTreatments)
          ? [...new Map(rawNonPharma.tcmTreatments.flatMap((item) => {
              if (!isRecord(item)) return [];
              const projectCode = unwrapSingleText(item.projectCode ?? item.code);
              const targetRef = unwrapSingleText(item.targetRef ?? item.ref);
              if (!projectCode || !targetRef) return [];
              return [[`${projectCode}:${targetRef}`, { projectCode, targetRef }] as const];
            })).values()].slice(0, 3)
          : [],
        // 注意事项同样是「丢行不驳回」：过短/过长、含剂量级文字（避免自由文本变成绕过药味
        // 工作台与审方的剂量通道）、占位语和重复行逐条丢弃；全部被丢掉时用确定性兜底补齐，
        // 因此这个字段永远不可能让一份已通过核心契约的处方作废。哲学同上方 tcmTreatments。
        precautions,
      };
      })()
    : rawNonPharma;

  return {
    ...envelope,
    schemaVersion: "tcm-cdss-m04-proposal-v1",
    candidate,
    patentAndWestern,
    modifications,
    modificationReview: summarizeModificationReview(
      modificationNormalization.submittedCount,
      modifications.length,
      modificationNormalization.droppedReasons,
    ),
    nonPharma,
  };
}

/**
 * 只供 M04 首轮流 → M05 草稿预取用：把模型原文候选按终稿编译的同一段归一（药名规范化与炮制拆分、
 * 剂数/疗程），让作文缓存键与签名终稿一致。本机 65 例里 21 例预取落空，16 例只差在这一步
 * （炒白扁豆→白扁豆、黄连片→黄连、山栀→栀子）。不做契约校验，结果不进任何对外内容。
 */
export function normalizeM04DraftCandidate(
  rawCandidate: Record<string, unknown>,
  prior?: ClinicalReasoningResultV2 | null,
): Record<string, unknown> | undefined {
  const normalized = normalizeM04ProposalInput({ candidate: rawCandidate }, prior);
  return isRecord(normalized) && isRecord(normalized.candidate) ? normalized.candidate : undefined;
}

/** 两个加减入口共用同一约束。v2 只允许保留或降低明确写出的同单位剂量。
 * 原计算结果若需向上取整、抬到下限或补量，沿用缺剂量依据的剔除分支。
 */
function modificationAddDose(herbName: string, modelDose: string | undefined, pediatric?: PediatricDoseRule): string | null {
  if (pipelineMode() !== "v2") return boundedModificationDose(herbName, modelDose, pediatric);
  const amount = liquidHerbDoseRule(herbName)
    ? (value: string) => liquidHerbDoseMl(herbName, value)
    : gramsOf;
  const requested = amount(modelDose ?? "");
  if (requested == null || !Number.isFinite(requested) || requested <= 0) return null;
  const bounded = boundedModificationDose(herbName, modelDose, pediatric);
  const delivered = amount(bounded ?? "");
  if (delivered == null || delivered <= 0 || delivered > requested) return null;
  return bounded;
}

/**
 * v1 的加味药建议量：模型给的数值在药典范围内就用它，越界夹到边界；没给或不合格式时取范围内最接近 10g 的值
 *（常用量）。儿童按年龄分数法的逐味上限再封顶。药典没有内服剂量范围的药味不给剂量（由医生定）。
 */
function boundedModificationDose(herbName: string, modelDose: string | undefined, pediatric?: PediatricDoseRule): string | null {
  // 毒性、管制、医师定量药（任一写法）缺量不补；毒性、管制药给了量只原样采用（lockedModificationDose，I1.auto）。
  if (modificationDoseLockedHerb(herbName)) {
    if (!String(modelDose || "").trim()) return null;
    if (modificationDoseFixedHerb(herbName)) return lockedModificationDose(herbName, modelDose, pediatric);
  }
  const volumeDose = suggestedLiquidHerbDose(herbName, modelDose, pediatric?.fraction);
  if (volumeDose) return volumeDose;
  // 教材加减写的炮制品名（炒麦芽、焦山楂）知识库没有单列剂量时，按生品的药典剂量（普通炮制前缀 + 药典名、非毒性药，ordinaryProcessedBaseHerbName；
  // 第四十一轮 11.05 病历9「若脘胀纳少加炒麦芽」没有剂量）。
  const processedBase = getTcmHerbDoseLimit(herbName) ? undefined : ordinaryProcessedBaseHerbName(herbName);
  const limit = getTcmHerbDoseLimit(processedBase && !getTcmHerbGenerationSafetyProfile(processedBase).isToxic ? processedBase : herbName);
  const min = typeof limit?.min === "number" && Number.isFinite(limit.min) ? limit.min : undefined;
  const max = typeof limit?.max === "number" && Number.isFinite(limit.max) ? limit.max : undefined;
  if (min == null || max == null || max <= 0) return null;
  const ceiling = pediatric ? pediatricDoseCeilingG(max, pediatric, herbName) : max;
  if (typeof ceiling !== "number" || !(ceiling > 0)) return null;
  const requested = modelDose ? parseFloat(modelDose) : NaN;
  if (pediatric) {
    // 儿童：成人量（不低于成人下限）按年龄分数折算，已是儿童量的保留；封顶、不再以成人下限保底（第四十九轮 r49c 8 月龄婴儿
    // 补位「加党参9g」——旧写法保底取成人下限 9g，主方却是 2～3g）。年龄分数法见 pediatric-dose-rule.ts（无下限，最低 0.5g）。
    const adult = Number.isFinite(requested) && requested > 0 ? requested : (min + max) / 2;
    const scaled = adult >= min && typeof pediatric.fraction === "number" && pediatric.fraction > 0 && pediatric.fraction < 1
      ? Math.max(0.5, Math.floor(adult * pediatric.fraction * 2) / 2) : adult;
    return `${Number(Math.min(ceiling, scaled).toFixed(1))}g`;
  }
  const floor = Math.min(min, ceiling);
  const base = Number.isFinite(requested) && requested > 0 ? requested : 10;
  const dose = Math.min(ceiling, Math.max(floor, base));
  return `${Number(dose.toFixed(1))}g`;
}

/** 教材加减条件里不是本例可观察的变化、而是治疗安排的写法（「可先服玉枢丹」「在针眼未发之间歇期」「治疗时除选用…」）。 */
const TEXTBOOK_CONDITION_NOT_OBSERVABLE = /可先|可用|选用|治疗时|间歇期|之间|未发|病位|主次/u;
/** 教材加减条件里的泛称（不是哪一种变化）：「临床可加槟榔」「方中…」「症状较严重者」「病情…」。 */
const TEXTBOOK_CONDITION_GENERIC_TERM = /^(?:临床|方中|症状|病情|诸症|上述|上症)/u;

/**
 * 教材加减原文里药名之后说用意的那半句（「加生地黄、白茅根清热凉血止血」「加艾叶…干姜以温经止痛」）；没有时取知识库功效前两条。
 */
export function textbookModificationReason(raw: string, herbName: string, writtenHerbs: readonly string[], patient?: HerbFunctionPatient): string {
  const lastAt = Math.max(...writtenHerbs.map((name) => {
    const at = raw.lastIndexOf(name);
    return at >= 0 ? at + name.length : -1;
  }));
  const purpose = lastAt > 0
    ? raw.slice(lastAt).replace(/^(?:等|各)?(?:药)?(?:以|而|来)?/u, "").replace(/[。；;，,].*$/u, "").trim()
    : "";
  // 「以加强清解暑热之力」→「清解暑热」。剩下的是另一味药、方名（「、黑锡丹」）或药类（「虫类药」）时不用。
  const cleaned = purpose.replace(/^(?:加强|增强)/u, "").replace(/之(?:力|功|效)$/u, "");
  if (/^[一-鿿][一-鿿、]{1,19}$/u.test(cleaned) && !/[药方丹丸散汤饮]$/u.test(cleaned) && formulaAnalysisHerbMentions(cleaned).length === 0) return cleaned;
  if (patient) {
    const selected = selectGroundedHerbFunction({ name: herbName, role: "", target: raw, therapy: "", patient });
    if (selected.text) return selected.text;
  }
  const functions = getTcmHerbFunctionText(herbName).split(/[；;，,]/u).map((item) => item.trim())
    .filter((item) => item && !/药$/u.test(item) && !/外用/u.test(item));
  return [...new Set(functions)].slice(0, 2).join("，") || "按教材本证加减";
}

/**
 * 模型写的随证加减经现有判据全部剔除、交付为空时，按本证教材行的加减条目确定性补 1–2 条（2026-10-19 第六轮）。
 * 评分细则把加减空缺列为一票否决；已存输出里本地甲方 10 例病历 7（清胃散，模型三条加的药本就在主方里）、留出例 S132、S044，
 * M-r19g 6/250、H-r19g 8/256、M-r19f 11/250 是空的。
 * 取法：
 *  · 只看已签名 M03 病名、证名对应的那一行（textbookRowForSyndrome），按教材原顺序；
 *  · 条件写本例可观察的变化（有症状词，modificationConditionSymptomTerms），不是治疗安排；条件照教材原文写成「若…」——
 *    与 10/13 定的第一类加减（教材条件、免方向检查）同一口径；
 *  · 药不在本方、身份认得出、不是有毒或医师定量的药（确定性补写不替医生开毒性药）、药典有内服区间；
 *  · 剂量取药典区间下限（经 modificationAddDose 与模型那一路同一夹取，儿童再按年龄分数折算），
 *    再过成方合同的同一道剂量核对（modificationDoseWithinPharmacopoeia）；
 *  · 然后交给与模型加减同一个编译函数（compile）：触发条件是否本证教材加减、是否与病历相抵、本例性别生育期会不会有、
 *    偶发失眠的安神药、教材【使用注意】与病历相抵、与方中药十八反、备孕禁用，全部同一套谓词。
 * 每条教材条目：两味一组的（交泰丸「肉桂、黄连」）方中没有的几味都过得了才一起补；三味以上并列的只取第一味过得了的。至多两行。
 * 教材行没有可用条目时保持为空。
 */
export function textbookFallbackModifications<T extends { doseOrHandling: string | null }>(
  prior: ClinicalReasoningResultV2,
  candidateHerbNames: readonly string[],
  compile: (item: M04Proposal["modifications"][number]) => T[],
  /** 要补几个不同的条件。 */
  limit = 2,
  existingTriggers: readonly string[] = [],
  maxRows = MAX_DELIVERED_MODIFICATION_ROWS,
): T[] {
  // 自动补只用本病的行；别的病的行只给模型看，用不用由模型定（第三十三轮：血虚寒凝的痹证被自动补上硬肿症的「若硬肿甚」）。
  const row = textbookRowForSyndrome(String(prior.overview?.tcmDiseaseName || ""), String(prior.overview?.primarySyndrome || "")) ||
    textbookRowForFormula(String(prior.overview?.tcmDiseaseName || ""), prior.overview?.recommendedFormulaNames || [], String(prior.overview?.primarySyndrome || ""), { sameDiseaseOnly: true });
  const seenConditions = (trigger: string) => distinctModificationConditions([...existingTriggers.map((value) => ({ trigger: value })), { trigger }]) === distinctModificationConditions(existingTriggers.map((value) => ({ trigger: value })));
  const targetRef = prior.pathogenesis?.chain?.[0]?.nodeId;
  if (!row || !targetRef || row.modifications.length === 0) return [];
  const present = new Set(candidateHerbNames.map((name) => modificationHerbIdentity(name)));
  const out: T[] = [];
  let addedConditions = 0;
  // 一味一行的条目先补，两味一组的占两行放后面：行数有上限，先多凑不同的条件。
  for (const entry of [...row.modifications].sort((left, right) => Number(left.herbs.length === 2) - Number(right.herbs.length === 2))) {
    if (addedConditions >= limit || out.length >= maxRows) break;
    const condition = String(entry.condition || "").trim().replace(/^(?:若|如果|如)/u, "").replace(/(?:者|时)$/u, "");
    if (condition.length < 2 || condition.length > 24 || TEXTBOOK_CONDITION_NOT_OBSERVABLE.test(condition)) continue;
    // 条件得是一种变化（症状或证候的变化），不是教材的泛称（「临床可加」「方中…」「症状较严重者」）、不夹药名方名
    //（「若气血虚甚者，重用黄芪」「常用人参、黄芪…」）。泛称是有限闭集。
    const trigger = `若${condition}`;
    if (seenConditions(trigger)) continue;
    // 条件写的是证候变化（「阳虚甚」「热偏重」）也可以补：与本例相不相反由交付前的核对判。此前要求切得出症状词，教材 4983 条里 780 条因此补不上，
    // 模型把一条拆成两行时第二个条件就没了（第三十三轮 12/152）。泛称与夹着药名方名的仍不要。
    if (TEXTBOOK_CONDITION_GENERIC_TERM.test(condition) || formulaAnalysisHerbMentions(condition).length > 0) continue;
    const compileHerb = (written: string): T | undefined => {
      const herbName = canonicalTcmHerbIdentity(String(written || "").trim());
      if (!herbName || !isKnownTcmHerbName(herbName)) return undefined;
      if (isClinicianDoseHerb(herbName) || getTcmHerbGenerationSafetyProfile(herbName).toxicity.length > 0) return undefined;
      const limit = getTcmHerbDoseLimit(herbName);
      if (typeof limit?.min !== "number" || typeof limit?.max !== "number" || !(limit.min > 0) || !(limit.max >= limit.min)) return undefined;
      if (!textbookModificationForPrior(trigger, prior, herbName)) return undefined;
      const compiled = compile({
        trigger,
        targetRef,
        actionType: "add",
        herbName,
        dose: `${limit.min}g`,
        reason: textbookModificationReason(String(entry.raw || ""), herbName, entry.herbs),
      });
      return compiled.length === 1 && modificationDoseWithinPharmacopoeia(compiled[0].doseOrHandling, herbName, "加") ? compiled[0] : undefined;
    };
    const absent = entry.herbs.filter((written) => !present.has(modificationHerbIdentity(canonicalTcmHerbIdentity(String(written || "").trim()))));
    if (absent.length === 0) continue;
    if (entry.herbs.length <= 2) {
      // 两味一组的（「夜梦纷纭，时醒时寐，加肉桂、黄连」即交泰丸）：方中没有的几味都过得了才补、一起补，不拆开只补一味。
      const rows = absent.map(compileHerb);
      if (rows.some((row) => !row) || out.length + rows.length > maxRows) continue;
      out.push(...(rows as T[]));
      addedConditions += 1;
    } else {
      // 三味以上并列的（「口干舌燥者，加沙参、天花粉、玄参、知母」）是可选的几味：取第一味过得了的。
      for (const written of absent) {
        const row = compileHerb(written);
        if (row) { out.push(row); addedConditions += 1; break; }
      }
    }
  }
  if (out.length > 0) console.info("[tcm-cdss:telemetry] m04_textbook_fallback_modifications", { count: out.length });
  return out;
}

/**
 * 随证加减「对应病机」一栏（2026-09-29 甲方测评 2.2）。
 *
 * 优先用模型写的本症病机（symptomPathogenesis）：须短（≤40 字）、不含剂量、且与触发症状或所挂节点
 * 在字面上有交集（至少一个二字片段），防止写成与本症无关的套话。不合格时退回：
 *   · 节点病机里本就讲到了这个症状 → 用节点病机的主干分句（不再整段粘贴）；
 *   · 讲不到 → 写「兼见某症」，如实说明它是兼症而非该节点的表现（此前整段贴节点原文，
 *     医生读到的是一条与本症无关的病机）。
 */
export function modificationTargetPathogenesis(
  item: { trigger: string; targetRef: string; reason: string; symptomPathogenesis?: string },
  node: { pathogenesis?: string; syndromeEvidence?: string; therapyDirection?: string; patientFact?: string } | undefined,
  cleanNarrative: (value: string | undefined, fallback: string) => string,
): string {
  const bigrams = (value: string): Set<string> => {
    const compact = value.replace(/[^\u4e00-\u9fff]/g, "");
    const out = new Set<string>();
    for (let index = 0; index + 2 <= compact.length; index += 1) out.add(compact.slice(index, index + 2));
    return out;
  };
  const compactNarrative = (value: string): string => value.replace(/[^\u4e00-\u9fff]/g, "");
  const overlaps = (left: string, right: string): boolean => {
    const rightSet = bigrams(right);
    for (const gram of bigrams(left)) if (rightSet.has(gram)) return true;
    return false;
  };
  const mostlyCopiedFromNode = (value: string): boolean => {
    const own = bigrams(value);
    const nodeSet = bigrams(node?.pathogenesis || "");
    const firstClause = (text: string) => compactNarrative(text.split(/[，,；;。]/u)[0] || "");
    return own.size > 0 && ([...own].filter((gram) => nodeSet.has(gram)).length * 2 >= own.size || (firstClause(value).length >= 4 && firstClause(value) === firstClause(node?.pathogenesis || "")));
  };
  const authored = (item.symptomPathogenesis || "").trim();
  // 模型写的本症病机常用不同的词解释同一症状（小便清长 → 肾气不固，膀胱失约），字面不必与触发症状重合；
  // 只要求：够短、不含剂量、不是把节点整段照抄回来。
  if (
    authored.length >= 4 && authored.length <= 40 &&
    !/\d+(?:\.\d+)?\s*(?:g|克|mg|毫克)/i.test(authored) &&
    compactNarrative(authored) !== compactNarrative(node?.pathogenesis || "") &&
    // 条件句的本症病机大半照抄节点（「若便溏加重→干姜」写「肺气亏虚，卫表不固」，第三十五轮甲方病历 5）：说的是将来的变化，不用节点的话，写「兼见…」。
    !(/^若/u.test(item.trigger.trim()) && mostlyCopiedFromNode(authored))
  ) {
    const cleaned = cleanNarrative(authored, "");
    if (cleaned) return cleaned;
  }
  const trunk = (node?.pathogenesis || node?.syndromeEvidence || "")
    .split(/[；;]/)[0]
    .replace(/[，,]\s*(?:故|则|以致|遂)[^，,]*$/, "")
    .trim();
  // 症状写在该节点的患者事实/辨证依据里，就是这个节点自己的表现——用节点病机主干；
  // 与节点毫无交集（兼症被强行挂到最近的节点）才写「兼见某症」。
  const nodeOwnText = [node?.pathogenesis, node?.syndromeEvidence, node?.patientFact].filter(Boolean).join("；");
  // 「若…」说的是眼下没有的变化，不是这个节点自己的表现：只共一个二字词（若气虚夹湿 ∩ 心胆气虚）不算，写「兼见…」（第三十四轮 病历 2）。
  if (trunk && !/^若/u.test(item.trigger.trim()) && overlaps(item.trigger, nodeOwnText)) {
    return trunk.length <= 40 ? trunk : trunk.split(/[，,]/)[0];
  }
  // 触发条件本身以「若」「兼见」「如」开头时先去掉，否则写成「兼见若兼见心悸怔忡」（2026-10-17 留出集独立评审，教材加减条件原样带「若」）；
  // 「若见…」去掉「若」后剩的「见」也去掉（第三十八轮甲方病历3 复测：「兼见见神疲乏力」）。
  const trigger = item.trigger.replace(/^[^：:]{1,8}[：:]/, "").trim().replace(/^(?:本例已见|若见|如见|兼见|伴见|若|如|兼|伴|见|出现)+/u, "").trim().slice(0, 20);
  return trigger ? `兼见${trigger}` : (trunk || item.targetRef);
}

// Candidate alignment can remove or rename a herb after proposal normalization.
function modificationRowCheck(proposal: M04Proposal, prior: ClinicalReasoningResultV2) {
  const nodes = new Set(prior.pathogenesis.chain.map((node) => node.nodeId));
  const herbs = new Set(proposal.candidate.herbs.map((herb) => canonicalTcmHerbIdentity(herb.name)));
  return (item: M04Proposal["modifications"][number]) => {
    if (!nodes.has(item.targetRef)) return "invalid_target";
    if (!isKnownTcmHerbName(item.herbName.trim())) return "unknown_herb";
    if (herbs.has(canonicalTcmHerbIdentity(item.herbName)) === (item.actionType === "add")) {
      return "action_conflicts_with_candidate";
    }
    return undefined;
  };
}

function schemaIssueCode(first: z.core.$ZodIssue): string {
  const path = first.path.map((part) => String(part).replace(/[^a-zA-Z0-9_-]/g, "_")).join("_") || "root";
  return `${first.code}_${path}`.slice(0, 180);
}

export function m04ProposalIssueCode(
  value: unknown,
  prior?: ClinicalReasoningResultV2 | null,
): string | undefined {
  const parsed = M04ProposalSchema.safeParse(normalizeM04ProposalInput(value, prior));
  return parsed.success ? undefined : schemaIssueCode(parsed.error.issues[0]);
}

function valueShape(value: unknown, depth = 0): string {
  if (depth > 3) return "nested";
  if (Array.isArray(value)) return `array(${value.length})<${value.length === 1 ? valueShape(value[0], depth + 1) : "multiple"}>`;
  if (!value || typeof value !== "object") return typeof value;
  const entries = Object.entries(value as Record<string, unknown>)
    .slice(0, 12)
    .map(([key, item]) => `${key}:${valueShape(item, depth + 1)}`);
  return `object{${entries.join(",")}}`;
}

/** Safe diagnostics for provider contract drift. Values are never logged, only types and keys. */
export function m04ProposalRegimenShape(value: unknown): { candidate: string; decoction: string; doseCount: string; course: string } {
  const root = isRecord(value) ? value : {};
  let candidateValue: unknown = root.candidate ?? root.candidates;
  if (Array.isArray(candidateValue) && candidateValue.length === 1) candidateValue = candidateValue[0];
  if (typeof candidateValue === "string" && candidateValue.trim().startsWith("{")) {
    try { candidateValue = JSON.parse(candidateValue); } catch { /* shape remains string */ }
  }
  const candidate = isRecord(candidateValue) ? candidateValue : {};
  let decoctionValue: unknown = candidate.decoction ?? candidate["煎服"];
  if (Array.isArray(decoctionValue) && decoctionValue.length === 1) decoctionValue = decoctionValue[0];
  if (typeof decoctionValue === "string" && decoctionValue.trim().startsWith("{")) {
    try { decoctionValue = JSON.parse(decoctionValue); } catch { /* shape remains string */ }
  }
  const decoction = isRecord(decoctionValue) ? decoctionValue : {};
  return {
    candidate: valueShape(candidateValue),
    decoction: valueShape(decoctionValue),
    doseCount: valueShape(decoction.doseCount ?? decoction["剂数"]),
    course: valueShape(decoction.course ?? decoction["疗程"]),
  };
}

/**
 * 中成药「对应问题」必须是**本例真有的问题**。
 *
 * 逐分句核：病历明确否认的分句直接丢弃；既不是已签名结论（主证候/西医主诊断）
 * 又在病历里找不到落点的分句同样丢弃——那是说明书主治被整段搬过来了。
 * 全部丢光时回落到已签名结论本身，而不是留一句听起来像临床判断的话。
 */
function chartGroundedCorrespondingProblem(
  value: string,
  caseState: CaseState | undefined,
  prior: ClinicalReasoningResultV2,
  requireDirectSupport = false,
): string {
  const chart = [
    caseState?.chiefComplaint,
    ...Object.values(caseState?.symptoms || {}).map((item) => (typeof item === "string" ? item : "")),
    caseState?.pastHistory, caseState?.tongue, caseState?.pulse,
  ].filter((item): item is string => typeof item === "string" && Boolean(item.trim())).join("\n");
  const signed = [
    prior.overview?.primarySyndrome,
    prior.overview?.tcmDiseaseName,
    prior.westernDiagnosis?.primary?.name,
  ].filter((item): item is string => typeof item === "string" && Boolean(item.trim()));
  if (!chart.trim()) return requireDirectSupport ? "" : value;
  // 只在病历的**阳性**部分找落点：病历写「否认咽痛」时，「咽痛」不该算本例的问题。
  // 这里必须用极性层，而不是判分句自身的极性——否定在病历那一侧，不在分句里。
  const affirmedChart = affirmedClinicalText(chart) || "";
  const kept = value
    .split(/[、，,；;]/)
    .map((clause) => stripClinicalSectionLabel(clause).trim())
    .filter(Boolean)
    .filter((clause) => {
      if (requireDirectSupport) return signed.some(item => item.includes(clause)) || affirmedChart.includes(clause);
      if (signed.some((item) => clause.includes(item) || item.includes(clause))) return true;
      // 说明书搬来的症状：病历阳性面里找不到任何 2 字落点即丢弃。
      for (let index = 0; index + 2 <= clause.length; index += 1) {
        const token = clause.slice(index, index + 2);
        if (affirmedChart.includes(token) && !/[的所致者与和及]/.test(token)) return true;
      }
      return false;
    });
  return kept.length > 0 ? kept.join("、") : requireDirectSupport ? "" : (signed[0] || value);
}

// 这里只接受本轮基础检索给该条目命中的受控概念。说明书整段、口语改写、
// 库存补充条目、模型自行填写的药名或指纹都不生成新的可选问题。
export function plannedLocalProblemChoices(
  rows: readonly EvidenceBoundMedicineProposal[],
  state: CaseState | undefined,
  prior: ClinicalReasoningResultV2 | undefined,
): Record<string, string[]> {
  const choices: Record<string, string[]> = {};
  if (!state || !prior || !m04V2PromptEnabled()) return choices;
  for (const item of rows) {
    const id = item.evidenceId;
    if (item.type !== "中成药" || !/^LOCAL-INST-0(?:0[1-9]|10)$/.test(id)
      || !/^sha256:[0-9a-f]{64}$/.test(item.evidenceFingerprint)
      || rows.filter(r => r.evidenceId === id).length !== 1) continue;
    const value = item.correspondingProblem;
    if (sanitizeUnverifiedClinicalNarrative(value) !== value) continue;
    const offered = value.split("、");
    if (offered.some(key => !MEDICINE_CLINICAL_CONCEPTS.some(concept => concept.key === key))) continue;
    const grounded = chartGroundedCorrespondingProblem(value, state, prior, true);
    const terms = [...new Set(grounded.split("、").filter(key => key && offered.includes(key)))];
    if (terms.length) choices[id] = terms;
  }
  return choices;
}

// 只读主稿中的原文。说明书池补齐的缺省值没有作者，不能当作模型选中的文字。
// 在临床筛除、同类去重、排序之后使用，不允许模型借此引入药品或改变说明书任何字段。
function authoredLocalProblems(
  raw: unknown,
  parsed: readonly EvidenceBoundMedicineProposal[],
  trusted: readonly EvidenceBoundMedicineProposal[],
  records: InstructionRecordPool | undefined,
  state: CaseState | undefined,
  prior: ClinicalReasoningResultV2,
) {
  const result = new Map<EvidenceBoundMedicineProposal, string>();
  if (!m04V2PromptEnabled() || !isRecord(raw) || !records || !trusted.length) return result;
  const candidate = isRecord(raw.candidate) ? raw.candidate : {};
  const rows = raw.patentAndWestern ?? candidate.patentAndWestern;
  if (!Array.isArray(rows) || rows.length > 6 || (raw.patentAndWestern != null && candidate.patentAndWestern != null)) return result;
  const choices = plannedLocalProblemChoices(trusted, state, prior);
  for (const item of trusted) {
    const id = item.evidenceId;
    if (!Object.hasOwn(choices, id)) continue;
    const options = choices[id];
    const written = rows.filter(r => isRecord(r) && r.evidenceId === id);
    const entry = written[0];
    if (written.length !== 1 || !isRecord(entry) || entry.type !== item.type
      || typeof entry.correspondingProblem !== "string" || !options.includes(entry.correspondingProblem)
      || (entry.name != null && entry.name !== item.name)
      || (entry.evidenceFingerprint != null && entry.evidenceFingerprint !== item.evidenceFingerprint)) continue;
    const matches = (other: EvidenceBoundMedicineProposal | undefined) => other !== undefined && other.type === item.type
      && other.evidenceId === id && other.name === item.name && other.evidenceFingerprint === item.evidenceFingerprint;
    const authors = parsed.filter(row => row.evidenceId === id);
    if (!matches(records.get(id)) || authors.length !== 1 || !matches(authors[0])
      || authors[0].correspondingProblem !== entry.correspondingProblem) continue;
    result.set(item, entry.correspondingProblem);
  }
  return result;
}

/**
 * 原方里系统不编制用量的味（毒性、管制或没有数值边界：乌头汤的制川乌、朱砂安神丸与天王补心丹的朱砂、真人养脏汤的罂粟壳、
 * 甘遂半夏汤的甘遂），M04 提示词要求不写进药味表、由医师单独定（formulaManualDoseIngredients）。处方因此照原方名
 *「乌头汤加减」，药味表与方义却都不提川乌，读的人只看到「乌头汤没有乌头、麻黄为君」（2026-10-19 验收集 RobustSDT-single_0443、
 * X-G-1718，评审判方名与药味不符）。方义里没有提到这味时，在开头一句后补一句说明它没有列入、由医师定；
 * 方名、药味表、剂量都不动，只在方义里补这一句。处方里有同一味的别种写法（煅石膏↔石膏，沙参↔北沙参）不算没列。回放 748 份处方：20 份补这句
 *（乌头汤 5、消风散 4〔方中无石膏〕、天王补心丹与朱砂安神丸 3〔朱砂〕、通窍活血汤 2〔麝香〕、真人养脏汤 2〔罂粟壳〕、
 * 沙参麦冬汤 2〔方中南北沙参都没有〕、甘遂半夏汤 1、定痫丸 1）；方义已说了这味（「去朱砂」）、同味别种写法在方中
 *（沙参麦冬汤的北沙参、病历 9 消风散的石膏）、或可编制组成不过半的（十枣汤只剩大枣）都不补。
 */
function withWithheldBaseIngredientNote(analysis: string, formulaNames: readonly string[], herbNames: readonly string[]): string {
  if (!analysis) return analysis;
  const present = herbNames.map((name) => name.replace(/[（(][^）)]*[）)]/g, "").replace(/\s+/g, "").trim()).filter(Boolean);
  const presentIds = new Set(present.map((name) => compositionIdentityName(name)));
  // 只说处方确以它为主体的那张方（可编制的组成过半在方中）：「椒目瓜蒌汤合十枣汤」而方中只有大枣（X-G-2312），不说十枣汤的甘遂。
  const substantial = (name: string) => {
    const ids = [...new Set((formulaCompilationReferences([name])[0]?.ingredients || []).map((item) => compositionIdentityName(item)).filter(Boolean))];
    return ids.length > 0 && ids.filter((id) => presentIds.has(id)).length / ids.length >= 0.5;
  };
  // 方名里的字不算方义提到了这味（「以朱砂安神丸为基础」不等于说了朱砂）。
  const names = [...new Set(formulaNames.map((name) => name.trim()).filter(Boolean))];
  const prose = names.slice().sort((left, right) => right.length - left.length).reduce((text, name) => text.split(name).join("　"), analysis);
  const withheld = [...new Set(names.filter(substantial).flatMap((name) => formulaManualDoseIngredients(name)))]
    // 只说毒性或管制药（乌头、朱砂、罂粟壳、甘遂、麝香）：没有内服数值边界的普通味（目录把消风散的石膏记成外用的煅石膏、
    // 身份未定的「沙参」）补这句读起来是流程话，甲方标准病历 9 第三轮复测两位评审都判它不是方义（2026-10-19）。
    .filter((name) => clinicianDoseHerbClass(name) === "controlled_or_toxic" || getTcmHerbGenerationSafetyProfile(name).toxicity.length > 0)
    .filter((name) => {
      const id = compositionIdentityName(name);
      if (!id || presentIds.has(id) || present.some((herb) => herb.endsWith(id))) return false;
      return !prose.includes(id);
    });
  if (withheld.length === 0) return analysis;
  // 写成临床说法：「本次未列入药味表，是否使用及用量由医师单独确定」是系统流程话（2026-10-19 H 集 Claude 评审 X-H-0425 判系统句）。
  const toxic = withheld.filter((name) => getTcmHerbGenerationSafetyProfile(name).toxicity.length > 0);
  const note = withheldBaseIngredientNote(withheld, toxic.length === withheld.length);
  const opening = analysis.match(/^[^。]*(?:为基础|加减|化裁)[^。]*。/u);
  return opening ? `${opening[0]}${note}${analysis.slice(opening[0].length)}` : `${analysis}${/[。！!]$/u.test(analysis) ? "" : "。"}${note}`;
}

/**
 * 药味表与方义对齐（2026-10-19 甲方标准病历的独立评审）：
 *  · 角色：方义给某味药定的角色与药味表不一，且只是臣、佐、使之间不一（君药两边一致）时，药味表随方义（病历 2：药味表「酸枣仁…佐」
 *   「茯苓…臣」，方义「茯神、制远志、酸枣仁三药为臣」「茯苓…佐助中焦运化」）。表里的君方义都认、方义又多算一味共为君时也随方义；其余牵涉君药的不改，记一条遥测；
 *    方内结构类（调和、引经）的药不改成臣。角色读法见 formulaAnalysisRoleAssignments。
 *  · 特殊煎法：没有出处的标注去掉（肉豆蔻「后下」，见 withoutUnsupportedDecoctionLabels），煎服行按药味表取，两处一致。
 *  · 方义开头一句对原方的增删说法不实的改掉（「去煅石膏，加知母以清热生津」，见 withoutFalseBaseFormulaEdits）。
 * 然后照旧去掉顺带的安神药（withoutIncidentalSedatives）。
 */
function withAnalysisConsistentCandidate(
  candidate: M04Proposal["candidate"],
  prior: ClinicalReasoningResultV2,
  caseState?: CaseState,
): M04Proposal["candidate"] {
  const finalPolicy = m04FinalContentPolicy();
  const analysis = finalPolicy.enabled && finalPolicy.analysis === "on" ? "" : candidate.formulaAnalysis || "";
  const roles = analysis
    ? formulaAnalysisRoleAssignments(analysis, candidate.herbs.map((herb) => herb.name))
    : new Map<string, "君" | "臣" | "佐" | "使">();
  let realigned = 0;
  let emperorConflicts = 0;
  const tableEmperorsAgree = candidate.herbs.some((herb) => herb.role === "君") && candidate.herbs.every((herb) => herb.role !== "君" ||
    roles.get(herb.name.replace(/[（(][^）)]*[）)]/g, "").replace(/\s+/g, "").trim()) === "君");
  // 随方义改君药后不能超过合同的上限（两味，或《方剂学》方解自己列的那几味），否则一句话把整页剂量拖没（第三十五轮 W20）。
  const analysisEmperors = candidate.herbs.filter((herb) => roles.get(herb.name.replace(/[（(][^）)]*[）)]/g, "").replace(/\s+/g, "").trim()) === "君" || herb.role === "君").map((herb) => herb.name);
  const herbs = candidate.herbs.map((herb) => {
    const tableName = herb.name.replace(/[（(][^）)]*[）)]/g, "").replace(/\s+/g, "").trim();
    // 模型写滑石包煎：药典 滑石块先煎、滑石粉包煎，模型说的是粉。写成滑石粉，不把「包煎」当没有依据去掉再改回先煎（第三十五轮 S145：药味表先煎，方义、注意事项写包煎）。
    const asPowder = rewriteAllowed("mc.analysisRoles") && herb.name === "滑石" && /包煎/u.test(String(herb.decoctionRequirement || "")) ? { ...herb, name: "滑石粉" } : herb;
    const declared = typeof asPowder.decoctionRequirement === "string" && asPowder.decoctionRequirement.trim()
      ? withoutUnsupportedDecoctionLabels(asPowder.name, asPowder.decoctionRequirement)
      : asPowder.decoctionRequirement;
    const withDecoction = declared === asPowder.decoctionRequirement ? asPowder : { ...asPowder, decoctionRequirement: declared || undefined };
    const role = rewriteAllowed("mc.analysisRoles") ? roles.get(tableName) : undefined;
    if (!role || role === herb.role) return withDecoction;
    // 方义把表里的臣、佐药也算君（「人参、白术、茯苓三味为君」，《方剂学》参苓白术散即如此；表里茯苓是臣）：
    // 表里已有的君药方义都认，只是多了一味共为君，表随方义。其余牵涉君药的（表里的君在方义里成了臣）不改，记遥测。
    if (role === "君" && herb.role !== "君" && tableEmperorsAgree && getTcmHerbGenerationSafetyProfile(herb.name).toxicity.length === 0 && (analysisEmperors.length <= 2 || textbookNamesTheseAsEmperors(String(candidate.name || ""), analysisEmperors))) {
      realigned += 1;
      return { ...withDecoction, role };
    }
    if (role === "君" || herb.role === "君") {
      emperorConflicts += 1;
      return withDecoction;
    }
    if (role === "臣" && herb.targetKind === "formula_structure") return withDecoction;
    realigned += 1;
    return { ...withDecoction, role };
  });
  if (realigned > 0 || emperorConflicts > 0) {
    console.info("[tcm-cdss:telemetry] formula_analysis_role_alignment", { realigned, emperorConflicts });
  }
  const baseName = analysis.match(/以([^，,。；;合]{2,14}?)为基础/u)?.[1] || String(candidate.name || "").trim().replace(/(?:加减|化裁|加味)$/u, "");
  const lockedNames = prior.overview.recommendedFormulaNames || [];
  const baseIdentity = formulaNameWithLockedBook(baseName, lockedNames);
  const baseIngredients = formulaEditClaimBaseIngredients(baseIdentity);
  const editedAnalysis = analysis
    ? withWithheldBaseIngredientNote(
      rewriteAllowed("mc.baseEdits") ? withoutFalseBaseFormulaEdits(analysis, baseIngredients, herbs.map((herb) => herb.name), formulaNameVariantIngredients(baseIdentity)).text : analysis,
      [baseIdentity, ...String(candidate.name || "").trim().replace(/(?:加减|化裁|加味)$/u, "").split("合").map((name) => formulaNameWithLockedBook(name, lockedNames))],
      herbs.map((herb) => herb.name),
    )
    : candidate.formulaAnalysis;
  const aligned = { ...candidate, herbs, ...(analysis ? { formulaAnalysis: editedAnalysis } : {}) };
  const presentHistory = [caseState?.hisRecord?.fields?.xianbingshi, caseState?.symptoms?.presentHistory, (caseState?.symptoms as Record<string, unknown> | undefined)?.["现病史"]]
    .find((value): value is string => typeof value === "string" && Boolean(value.trim())) || "";
  if (!rewriteAllowed("mc.incidentalSedatives")) return aligned;
  const herbs2 = withoutIncidentalSedatives(aligned, prior, caseState ? clinicalGroundingText(caseState) : "", caseState?.chiefComplaint || "", presentHistory);
  // 删药与改方义成对（重做阶段三，仅 v2；v1 这里原样返回）：去掉的顺带安神药，方义里讲它的分句同一步去掉。
  const pairedAnalysis = analysisPairedWithRemovalV2(aligned.formulaAnalysis, aligned.herbs.map((herb) => herb.name), herbs2.map((herb) => herb.name));
  return { ...aligned, herbs: herbs2, ...(pairedAnalysis !== aligned.formulaAnalysis ? { formulaAnalysis: pairedAnalysis } : {}) };
}

/**
 * 同一基原、不同炮制的同一味药（甘草与炙甘草、黄芪与炙黄芪、法半夏与姜半夏、龙骨与煅龙骨）：组成身份（compositionIdentityName）相同，
 * 且知识库的首个功效类别相同或缺（第四十六轮复核：new45-n33 方中甘草又加炙甘草，p100c-C032 炙甘草与甘草同列）。
 * 生地黄与熟地黄组成身份同为地黄，但一清热凉血、一补血（首个类别不同），是成法里的两味药，不算。名字完全相同的不在这里判。
 */
export function sameDrugDifferentProcessing(left: string, right: string): boolean {
  const a = String(left || "").replace(/[（(][^）)]*[）)]/gu, "").trim();
  const b = String(right || "").replace(/[（(][^）)]*[）)]/gu, "").trim();
  if (!a || !b || a === b) return false;
  const identity = compositionIdentityName(a);
  if (!identity || identity !== compositionIdentityName(b)) return false;
  const first = (name: string) => getTcmHerbFunctionCategories(name)[0] || getTcmHerbFunctionCategories(identity)[0] || "";
  const [ca, cb] = [first(a), first(b)];
  return !ca || !cb || ca === cb;
}

/**
 * 「调整」「减」行说的药不在最终药味里时不留（第四十六轮 p100c-C018）。按身份比；同一味药的另一炮制品在方中也算在（调整的是那一味）。纯函数，交付面同用。
 */
export function withoutModificationsOnAbsentHerbs<T>(rows: readonly T[], candidateHerbNames: readonly string[]): T[] {
  const names = candidateHerbNames.map((name) => String(name || "").trim()).filter(Boolean);
  if (names.length === 0) return [...rows];
  const present = (herb: string) => names.some((name) => name === herb || canonicalTcmHerbIdentity(name) === canonicalTcmHerbIdentity(herb) || sameDrugDifferentProcessing(name, herb));
  return rows.filter((row) => {
    const item = row && typeof row === "object" && !Array.isArray(row) ? row as Record<string, unknown> : undefined;
    const action = String(item?.action ?? item?.actionType ?? "").trim();
    if (!/^(?:调整|减|adjust|remove)$/u.test(action)) return true;
    const herb = String(item?.herbName || "").trim();
    return !herb || present(herb);
  });
}

/**
 * 偶见纳差不加消食药（第四十六轮，与「睡眠差随主病而来、不另加安神药」同一道理；甲方 11.05 病历8 已扣过「胃热炽盛证 纳差加焦山楂」，
 * 逐字复核又见于热毒 C084、活动性出血 C020、颅压增高拒食 m40）。条件按顿号逗号拆开每一项都是食欲差、进食少；这一表现不在主诉里；
 * 已定证名、病名、病机与治法都不涉脾虚失运或食积；拟加的药归消食药类。词表在 tcm-modification-relevance.source.json 的 incidentalAppetite。
 */
export function incidentalAppetiteDigestiveModification(
  item: { trigger: string; herbName: string },
  prior: {
    overview?: { primarySyndrome?: string | null; secondarySyndromes?: readonly string[] | null; tcmDiseaseName?: string | null };
    therapy?: { overallMethod?: string | null };
    pathogenesis?: { chain?: ReadonlyArray<{ pathogenesis?: string | null }> };
  } | null | undefined,
  chiefComplaint = "",
): boolean {
  const table = MODIFICATION_RELEVANCE.incidentalAppetite;
  if (!table) return false;
  const herb = String(item.herbName || "").trim();
  if (!herb || !getTcmHerbFunctionCategories(herb).some((category) => table.digestiveCategories.includes(category))) return false;
  const parts = String(item.trigger || "").normalize("NFKC").replace(/^(?:本例已见|若见?|如见?|兼见|伴见?|出现)/u, "")
    .split(/[、，,；;]/u).map((part) => part.replace(/(?:明显|较甚|甚|加重|者)$/u, "").trim()).filter(Boolean);
  const appetite = (part: string) => table.appetiteTerms.some((term) => part.includes(term));
  if (parts.length === 0 || !parts.every(appetite)) return false;
  if (table.appetiteTerms.some((term) => String(chiefComplaint || "").includes(term))) return false;
  // 证名、病名、病机链与总治法里写到脾虚失运或食积（痰浊头痛「脾失健运，痰浊中阻」的纳呆加神曲是对的）才算涉及；胃热炽盛的纳差是热扰胃气，不算。
  const scope = [prior?.overview?.primarySyndrome, ...(prior?.overview?.secondarySyndromes || []), prior?.overview?.tcmDiseaseName, prior?.therapy?.overallMethod,
    ...(prior?.pathogenesis?.chain || []).map((node) => node.pathogenesis)].map((value) => String(value || "")).join("；");
  return !table.digestiveScopeMarkers.some((marker) => scope.includes(marker));
}

/**
 * 红旗病例里，作为急危重依据的征象不作加减条件（第四十六轮复核：休克少尿「尿量明显减少：加小蓟」、低氧幼儿「尿量减少：加淡竹叶」、
 * 颅压增高「拒食：加焦山楂」「喷射性呕吐：加竹茹」、谵妄「昼夜颠倒：加远志」）。只在安全门为红旗时判：条件写到受治理的急危重表现
 *（tcm-modification-relevance.source.json emergencySignTriggers，有限闭集），或条件里的症状词出现在红旗依据的原文里。
 */
export function modificationTriggerIsEmergencySign(trigger: string, caseState?: CaseState): boolean {
  return modificationTriggerNotFinding(trigger, { caseState }) === "emergency_sign";
}

/**
 * 升降相反（第四十六轮复核 p100c-C092、C094：清阳不升的头晕加平肝药）：已定证名写着清阳不升、中气下陷一类，拟加的药是平抑肝阳类（潜降）。
 * 天麻、钩藤不在此列（《中药学》天麻治眩晕不论虚实），由加减核对小任务判。
 * 闭集与出处在 tcm-modification-relevance.source.json 的 ascendingDescendingConflicts；只管加减新加的药。
 */
export function modificationHerbOpposesAscending(herbName: string, syndromeText: string): boolean {
  const herb = String(herbName || "").trim();
  const categories = getTcmHerbFunctionCategories(herb);
  return (MODIFICATION_RELEVANCE.ascendingDescendingConflicts || []).some((rule) => !(rule.exceptHerbs || []).includes(herb) &&
    rule.syndromeMarkers.some((marker) => syndromeText.includes(marker)) && categories.some((category) => rule.herbCategories.includes(category)));
}

/**
 * 一行加减除方向与来源之外的判据（第三十四轮抽出来：编译与补写共用，不各写一份）。
 * 条件与本例相抵或不可能出现；拟加的药与方中同源同向、十八反，或与病历记录的过敏、人群、【使用注意】相抵。
 */
/** 系统不替医生定量的管制/毒性与濒危药材（方中药味定稿时单味拿出、加减不加，同一判据）。 */
export function isClinicianDosedRegulatedHerb(name: string): boolean {
  const regulatory = clinicianDoseHerbClass(name);
  return regulatory === "controlled_or_toxic" || regulatory === "endangered_or_banned";
}

/** 一个药名的全部写法：原写法、规范身份、加减身份（去「生」）、炮制基名。 */
function modificationHerbNameForms(name: string): string[] {
  const written = String(name || "").trim();
  if (!written) return [];
  return [...new Set([
    written,
    canonicalTcmHerbIdentity(written),
    modificationHerbIdentity(written),
    ordinaryProcessedBaseHerbName(written) || "",
    preparedHerbNameBase(written)?.base || "",
  ].filter(Boolean))];
}

/**
 * 系统不替医生补量、也不替医生改量的药（I1.auto，2026-12-13 安全穷举）：标毒性（含小毒）、管制与濒危、医师定量
 *（药典未收、食材药引、丸散专用）。原写法、规范身份、炮制基名任一命中即算——此前加减按显示名判，别名归一
 *（朴硝→芒硝、枯矾→白矾、冰片→天然冰片、酒浸枸杞子→枸杞子）把「不替医生定量」洗成普通药，模型没给量时由服务端
 * 补上药典常用量（7 个年龄段 1,033 例：毒性 339、医师定量 680、管制 14）。
 */
export function modificationDoseLockedHerb(...names: readonly string[]): boolean {
  return names.flatMap(modificationHerbNameForms).some((form) =>
    isClinicianDosedRegulatedHerb(form) || isClinicianDoseHerb(form) || getTcmHerbGenerationSafetyProfile(form).isToxic);
}

/**
 * 给了量也不替医生改的药（毒性、管制/濒危，任一写法）：越界不夹、儿童不折算，整行不列——与主方「毒性药不自动减量」、
 * 第七十轮补写「有毒药不替医生改量」同一口径。只因医师定量（药典未收、食材药引、丸散专用）而受限的非毒性药，缺量不补，
 * 给了量按普通药口径夹回药典范围（第七十轮 test:r1090-main 2.3：乳香 10g → 5g）。
 */
export function modificationDoseFixedHerb(...names: readonly string[]): boolean {
  return names.flatMap(modificationHerbNameForms).some((form) =>
    isClinicianDosedRegulatedHerb(form) || getTcmHerbGenerationSafetyProfile(form).isToxic);
}

/** 管制/濒危的判据同样按全部写法（朴硝归一成芒硝后不能变成可加的普通药）。 */
export function modificationRegulatedHerb(...names: readonly string[]): boolean {
  return names.flatMap(modificationHerbNameForms).some(isClinicianDosedRegulatedHerb);
}

/** 毒性、管制药加味的剂量：缺量不补；模型给的量只原样采用，越出药典（儿童按年龄分数上限）整行不列，不夹、不折算。 */
function lockedModificationDose(herbName: string, modelDose: string | undefined, pediatric?: PediatricDoseRule): string | null {
  const written = String(modelDose || "").trim();
  if (!written) return null;
  if (liquidHerbDoseRule(herbName)) {
    const volume = normalizedLiquidHerbDose(herbName, written);
    return liquidHerbDoseMl(herbName, volume) != null && liquidHerbDoseWithinRange(herbName, volume, pediatric?.fraction) ? volume : null;
  }
  const match = /^(\d{1,3}(?:\.\d+)?)\s*(?:g|克)$/iu.exec(written);
  const grams = match ? Number(match[1]) : NaN;
  if (!(grams > 0)) return null;
  const dose = `${grams}g`;
  if (!modificationDoseWithinPharmacopoeia(dose, herbName, "加")) return null;
  if (pediatric) {
    const processedBase = getTcmHerbDoseLimit(herbName) ? undefined : ordinaryProcessedBaseHerbName(herbName);
    const max = getTcmHerbDoseLimit(processedBase && !getTcmHerbGenerationSafetyProfile(processedBase).isToxic ? processedBase : herbName)?.max;
    const ceiling = typeof max === "number" ? pediatricDoseCeilingG(max, pediatric, herbName) : undefined;
    if (!(typeof ceiling === "number" && grams <= ceiling)) return null;
  }
  return dose;
}

/** 只拦有完整同功效分句证据的重复，不按一级药类或二字泛称猜测。 */
export function modificationFunctionRepeatsCandidate(herbName: string, reason: string, candidateHerbNames: readonly string[]): boolean {
  const categories = getTcmHerbFunctionCategories(herbName).filter((category) => !triggerPolicy.broadFunctionCategories.includes(category));
  if (!categories.length) return false;
  const declared = getTcmHerbFunctionText(herbName).split(/[，,；;。]/u).map((value) => value.trim())
    .filter((value) => value.length >= 2 && !value.endsWith("药") && reason.includes(value));
  const novelPurpose = declared.some((purpose) => !candidateHerbNames.some((name) => getTcmHerbFunctionText(name).includes(purpose)));
  if (novelPurpose) return false;
  const purposes = getTcmHerbFunctionText(herbName).split(/[，,；;。]/u).map((value) => value.trim())
    .filter((value) => value.length >= 4 && !value.endsWith("药") && reason.includes(value));
  return purposes.some((purpose) => candidateHerbNames.some((name) => getTcmHerbFunctionCategories(name).some((category) => categories.includes(category)) &&
    getTcmHerbFunctionText(name).split(/[，,；;。]/u).some((value) => value.trim() === purpose)));
}

function modificationAddBlock(
  item: { actionType: string; trigger: string; herbName: string; reason?: string },
  context: { caseState?: CaseState; candidateHerbNames: readonly string[]; recordText: string; syndromeText: string; groundingText: string; allergens: ReturnType<typeof recordedAllergensInText>; functionCoverageHerbNames?: readonly string[]; skipFunctionRepeat?: boolean },
): ModificationDropCode | undefined {
  const add = item.actionType === "add";
  if (add && !context.skipFunctionRepeat && modificationFunctionRepeatsCandidate(item.herbName, item.reason || "", context.functionCoverageHerbNames || context.candidateHerbNames)) return "action_conflicts_with_candidate";
  // 管制/毒性与濒危药材（马钱子、雄黄、生川乌、羚羊角、麝香…，clinicianDoseHerbClass）：方中药味在定稿时单味拿出、请医生另行开具，
  // 加减这边此前没拦，第四十七轮终测 C042 加了「马钱子0.5g」入汤剂（药典：炮制后入丸散用）。同一判据，加减不加。
  if (add && isClinicianDosedRegulatedHerb(item.herbName)) return "clinician_dosed_regulated_herb";
  // 制川乌、制草乌 2026-12-08 起可随成方基准给剂量（clinicianDoseHerbClass 不再算管制），上一行这道门对它们随之失效：
  // 加减里凭空加一味乌头、或在乌头汤/附子方上再叠一味，都不在放开的范围内（第七十八轮审查 P1 拦 1）。同一判据 aconiteAdditionBlocked。
  if (add && aconiteAdditionBlocked(item.herbName, context.candidateHerbNames)) return "clinician_dosed_regulated_herb";
  // 拟加的药，教材【使用注意】写明与本例已记录的情况相抵（甲方病历 3：「若头晕耳鸣、虚烦少寐：加熟地黄」，病历食欲下降、大便稀溏，
  //《中药学》熟地黄「食少便溏者忌服」）。教材加减同样不列：教材的条件是证候变化，没有替这位患者的脾胃作主。
  if (add && context.recordText && herbRecordCautionConflict(item.herbName, context.recordText, context.syndromeText, { addition: true })) return "record_caution_conflict";
  // 教材写明「忌服、忌用、不宜、禁用」的哺乳、月经过多、自汗多汗、便秘这几类，本例写着时不加（第四十六轮：new40-m32 哺乳期加麦芽回乳）。
  if (add && context.recordText && herbStrongRecordCautionConflict(item.herbName, context.recordText, context.syndromeText)) return "record_caution_conflict";
  // 红旗病例里作为急危重依据的表现不作加减条件（第四十六轮：休克少尿加小蓟、颅压增高拒食加焦山楂）。
  if (modificationTriggerIsEmergencySign(item.trigger, context.caseState)) return "trigger_is_emergency_sign";
  // 清阳不升、中气下陷之证不加平肝息风药（第四十六轮 p100c-C092、C094）。
  if (add && modificationHerbOpposesAscending(item.herbName, context.syndromeText)) return "direction_conflict";
  // 条件与本例相抵或本例不可能出现（教材加减同样适用：教材条件是「可预见的变化」，不是病历已否认的、或这个人不会有的症状）。
  if (context.recordText && modificationConditionContradictsRecord(item.trigger, context.recordText)) return "trigger_contradicts_record";
  if (context.caseState && modificationConditionOutsidePopulation(item.trigger, context.caseState)) return "trigger_outside_population";
  // 备用加减（「若…」，条件还没在病历里出现）的药与本例证候寒热相反（下元虚寒证「若兼有郁热，加栀子、黄柏」）：不交付，教材条目也一样。
  // 第四十轮，11.05 病历13 复测：甲方「随症加减与患者病情无关」——这类行说的是证候翻转到另一极，不是这位患者可预见的变化。
  // 寒热只认证名单极（寒热错杂、证名解出两极时不判）；病历已有的条件（交付时写「本例已见」）不受影响。
  if (add && /^\s*若/u.test(item.trigger) && !(context.recordText && modificationConditionAlreadyPresent(item.trigger, context.recordText)) &&
    standbyHerbOpposesSyndromePole(item.herbName, context.syndromeText)) return "direction_conflict";
  // 拟加的药与方中某味同源同向（方中已有干姜又加生姜）：方中药味定稿时同一张表只留一味，加减这边此前没过（第三十三轮 5/142）。
  if (add && sameSourceHerbInCandidate(item.herbName, context.candidateHerbNames)) return "action_conflicts_with_candidate";
  // 方中已有同一味药的另一种炮制品（方中甘草又加炙甘草，第四十六轮 new45-n33）：同一味药不重复加。
  if (add && context.candidateHerbNames.some((name) => sameDrugDifferentProcessing(name, item.herbName))) return "action_conflicts_with_candidate";
  // 拟加的药不得与方中任何一味相反（十八反）。此前只有「可替换药味」做了这项排除，加味本身没有。
  if (add && modificationHerbIncompatibleWithCandidate(item.herbName, context.candidateHerbNames)) return "action_conflicts_with_candidate";
  // 病历记录的食物等过敏：与过敏原同源的饮片（avoid 档）不作为加味（第二十一轮）。
  if (add && context.allergens.length > 0 && allergenHerbMatch(item.herbName, context.allergens)?.action === "avoid") return "allergen_conflict";
  // 与本例人群或状态冲突的饮片不作为加味：与方中药味同一个判据（m04GenerationSpecialPopulationIssue）——备孕或妊娠状态未记录时的药典孕妇禁用药、
  // 妊娠/哺乳/儿童/出血或抗凝/肝肾功能不全等人群的高风险药、活动性出血时的活血化瘀药。此前加减只查了备孕这一档：
  // 剂量一致化（第二十三轮 D4）后红旗、妊娠、抗凝病例也给剂量，方中药味经合同与定稿剔除，拟加的药却没有任何拦截。
  // 第四十九轮：加减是可选项，慎用标签与本例人群对上时也不加；主方不因慎用标签删药。
  if (add && herbAdditionPopulationConflict(item.herbName, context.groundingText)) return "special_population_conflict";
  return undefined;
}

/**
 * 加入的药的提示（编译与补写共用）：特殊煎法、毒性、备孕/妊娠状态未知档的药典孕妇标注、慎用级人群提示（D4，本例病历记有该人群时写明，
 * 转氨酶升高加补骨脂 →「补骨脂肝功能不全者慎用…」）。人群写法与每味药的人群提示同一个函数（herbBoundaryPopulationLabel）：男性、儿童、
 * 60 岁以上不写「月经期」（第二十八轮 C023）。「本例有…的记录」只写病历里记着的那一项（recordedPopulationCautions 返回的是记着的成员）。
 */
function additionRiskNote(herbName: string, caseState: CaseState | undefined): string {
  const groundingText = caseState ? clinicalGroundingText(caseState) : "";
  const conceptionTier = caseState ? chpPregnancyHerbTier(groundingText) : undefined;
  return [
    modificationDecoctionPhrase(herbName),
    toxicAdditionNote(herbName),
    conceptionTier ? conceptionHerbNote(herbName, conceptionTier) || "" : "",
    ...recordedPopulationCautions(herbName, groundingText)
      .map((population) => herbBoundaryPopulationLabel(population, caseState ? { reproductive: reproductiveAdviceRelevant(caseState), ageYears: authoritativePatientAgeYears(caseState) ?? null } : undefined))
      // 不写「本例病历有相应记录」这类讲系统核对的话（第四十一轮 r1054 回顾：系统用语），直接说本例有哪一项。
      .map((population) => `${herbName}${population}${/[人期态娠]$/u.test(population) ? "" : "者"}慎用；本例有${population.replace(/者$/u, "")}的记录，加用前请医生核对`),
  ].filter(Boolean).join("；");
}

/** 专写抄来的长条件按逗号、句号拆成分句，去掉病程时长（「右侧偏头痛20余年」→「右侧偏头痛」），供逐句判本例已见。纯函数，供测试。 */
export function authoredTriggerClauses(trigger: string): string[] {
  const body = String(trigger || "").normalize("NFKC").replace(/^本例已见/u, "").trim();
  if (!/[，,；;。、]/u.test(body)) return [];
  return body.split(/[，,；;。]/u)
    .map((part) => part.replace(new RegExp(triggerPolicy.durationPattern, "gu"), "").replace(/(?:\d+|[一二两三四五六七八九十半数几多]+)\s*(?:余|多|\+)?\s*(?:个)?\s*(?:小时|天|日|周|星期|月|年)(?:余|多|\+)?$/u, "").replace(/^(?:伴有?|并|且|现|又)/u, "").trim())
    .filter((part) => part.length >= 2 && SYMPTOM_PREDICATE_CHARS.test(part));
}

// 仅在已通过取证和处方判据后恢复行文。允许逗号/顿号和既有连接词差异；
// 同义替换、删限定语、不同小句拼成的新条件均不能从签名引文借证。
function literalModificationTrigger(input: string, checked: string, current: string, quotes: readonly string[]) {
  const body = input.trim().replace(/^本例已见/u, "");
  if (!body || body.length > 500 || !checked.startsWith("本例已见") || checked === "本例已见" + body) return checked;
  const parts = body.split(/[，,、]/u);
  const terms = checked.slice("本例已见".length).split("、");
  if (parts.length !== terms.length || !terms.every((term, index) => {
    const part = parts[index].trim();
    if (!term || !part.endsWith(term)) return false;
    let lead = part.slice(0, part.length - term.length);
    while (lead) {
      const prefix = MODIFICATION_RELEVANCE.termLeadPrefixes.find(value => value && lead.startsWith(value));
      if (!prefix) return false;
      lead = lead.slice(prefix.length);
    }
    return true;
  })) return checked;
  if (!quotes.some(quote => supportsModificationQuote(quote, body)) ||
      !supportsModificationQuote(current, body) || recordedFindingReading(current, body) !== "affirmed" ||
      !affirmedClinicalSourceClauses(body).includes(body)) return checked;
  return "本例已见" + body;
}

/**
 * 补写的条件式加减能不能进（第三十四轮 m04-modification-fit 的补写）：形状、药名、剂量、不重复方中与已有条件、方向（条件写明了才随条件走）、其余判据与编译同一个函数。
 * 能进时返回交付形状的一行，否则 undefined。
 */
export function topUpModificationRow(
  row: { trigger: string; herbName: string; dose: string; reason: string; symptomPathogenesis?: string; purpose?: string },
  context: { prior: ClinicalReasoningResultV2; caseState?: CaseState; candidateHerbNames: readonly string[]; existingTriggers: readonly string[]; allowTextbookMain?: boolean; textbookFill?: boolean; baseHerbNames?: readonly string[]; priorityEvaluation?: unknown;
    // 第五十二轮：定稿后由模型专写、另一厂商复核过的行（m04-modification-authoring）。主症补强行不按「主诉本身」拦（甲方 10.26 病历2：主法药力不足时加减要补强）；onReject 记下拦掉的判据供实测。
    triggerQuotes?: readonly string[]; reviewedIndependentFinding?: boolean; authored?: boolean; onReject?: (code: string) => void },
): Record<string, unknown> | undefined {
  const { prior, caseState, candidateHerbNames } = context;
  const reject = (code: string): undefined => { context.onReject?.(code); return undefined; };
  const herbName = modificationDisplayHerbName(row.herbName.trim(), canonicalTcmHerbIdentity(row.herbName.trim()));
  const recordText = caseState ? clinicalGroundingText(caseState) : "";
  // 第四十四轮起补写的是本例已有表现的加减：条件得是病历里肯定写到的表现，交付写「本例已见X」，依据是病历原句。
  // CDSS_STANDBY_MODIFICATIONS=true 时仍按旧口径补「若…」备用加减。
  const standby = standbyModificationsDelivered();
  const strengthening = context.allowTextbookMain ? textbookMainSymptomPresent(row.trigger, row.herbName, { caseState, prior, recordText, priorityEvaluation: context.priorityEvaluation }) : undefined;
  const source = (context.textbookFill && modificationTextbookFillEnabled()) || strengthening ? textbookFillSource(row.trigger, herbName, { prior, recordText }) : undefined;
  if (source && textbookFillRemovalConflict(source.entry, candidateHerbNames)) return reject("textbook_removal_conflict");
  // 专写的行有时把病历一整句抄作条件（「反复发热，体温在38度左右」「右侧偏头痛20余年，时轻时重，现加重1周」）：整句不是一个表现，
  // 逐个逗号分句看，取第一个本例已见的表现作条件（第七十轮，专写被判「病历里没有」的 58 行里的一类）。
  const presenceFacts = standby ? "" : modificationPresenceFactsFor(recordText, prior);
  const presenceContext = { caseState, prior, recordText, priorityEvaluation: context.priorityEvaluation, allowMainSymptom: context.authored };
  const presentIn = (trigger: string) => presentModificationCondition(trigger, presenceFacts, presenceContext);
  const whole = strengthening || (standby ? undefined : presentIn(row.trigger));
  const signed = !source && !strengthening && !standby && m04V2PromptEnabled() ? context.triggerQuotes : undefined;
  // 签名路径必须核对模型写下的整个条件。不能把多句里第一段通过核对的原话当成原稿。
  const present = whole || (!signed && !standby && context.authored ? authoredTriggerClauses(row.trigger).map(presentIn).find(Boolean) : undefined);
  // 不能因为第一小句成立，便将另一小句的否认也算作当前表现。
  const raw = row.trigger.trim().replace(/^本例已见/u, "");
  // 舌脉专栏有时只填所见，未写栏目名。只有主诉或现病史也肯定记载时，才有独立的症状来源。
  // 这里查的是输入来自哪个栏，不能先过滤不完整的检查值，否则一段未识别的裸值反而能借用舌脉栏。
  if (signed && raw && context.caseState && [context.caseState.tongue, context.caseState.pulse]
    .some(value => typeof value === "string" && value.normalize("NFKC").includes(raw.normalize("NFKC")))) {
    const { chiefComplaint, symptoms } = context.caseState;
    const facts = [chiefComplaint, symptoms?.presentHistory, symptoms?.["现病史"]].filter((s): s is string => typeof s === "string");
    if (!facts.some(value => supportsModificationQuote(value, raw)) || recordedFindingReading(facts.join("\n"), raw) !== "affirmed") {
      return reject("tongue_pulse_only");
    }
  }
  if (signed && /[，,、。；;\n]/u.test(raw) && !affirmedClinicalSourceClauses(raw).includes(raw)) return reject("not_present");
  if (present && context.authored && !whole) row = { ...row, trigger: present.trigger };
  if (!source && (standby ? !modelConditionalTriggerShape(row.trigger) : !present)) return reject("not_present");
  const notFinding = modificationTriggerNotFinding(row.trigger, { caseState, prior, recordText, priorityEvaluation: context.priorityEvaluation });
  if (notFinding && !(notFinding === "main_symptom" && (strengthening || context.authored))) return reject(`not_finding:${notFinding}`);
  if (modificationTriggerTonguePulseOnly(row.trigger)) return reject("tongue_pulse_only");
  // 补写的行同样不为顺带的睡眠差加安神药（与编译阶段同一判据；2026-11-14 第四十五轮甲方标准病历3「本例已见睡眠差：加酸枣仁」，甲方 10.26 点过名）。
  if (incidentalSleepModificationBlocked({ trigger: row.trigger, herbName, reason: row.reason }, prior,
    { textbookListed: Boolean(source), recordText, chiefComplaint: caseState?.chiefComplaint || "" })) return reject("incidental_sleep");
  // 偶见纳差不加消食药（与编译阶段同一判据，第四十六轮）。
  if (incidentalAppetiteDigestiveModification({ trigger: row.trigger, herbName }, prior, caseState?.chiefComplaint || "")) return reject("incidental_appetite");
  // 主症补强行是给药力不足的主法添一味，不主动添《中药学》标「有毒」「有大毒」的药（第六十轮，r1077 样张 R062：风热感冒一天，主诉咽痛，
  // 补强行写「咽痛：加山豆根6g」；山豆根【使用注意】「本品有毒…用量不宜过大」）。有小毒的常用药（苦杏仁）、教材加减写到的药、伴随表现的行不在此列。
  if (context.authored && notFinding === "main_symptom" && !source &&
    getTcmHerbGenerationSafetyProfile(herbName).toxicity.some((grade) => /^有大?毒$/u.test(grade))) return reject("main_symptom_toxic_herb");
  if (!isKnownTcmHerbName(canonicalTcmHerbIdentity(herbName))) return reject("unknown_herb");
  const trigger = source ? row.trigger : present ? present.trigger : row.trigger;
  const sameCondition = (left: string, right: string) => distinctModificationConditions([{ trigger: left.replace(/^本例已见/u, "") }, { trigger: right.replace(/^本例已见/u, "") }]) === 1;
  if (context.existingTriggers.some((existing) => sameCondition(existing, trigger))) return reject("same_condition");
  if (candidateHerbNames.some((name) => modificationHerbIdentity(name) === modificationHerbIdentity(herbName))) return reject("herb_in_formula");
  const written = pipelineMode() === "v2" && liquidHerbDoseRule(herbName)
    ? liquidHerbDoseMl(herbName, row.dose) != null ? normalizedLiquidHerbDose(herbName, row.dose) : undefined
    : /^\d{1,3}(?:\.\d)?\s*(?:g|克)$/i.test(row.dose.trim()) ? `${parseFloat(row.dose)}g` : undefined;
  // 写法本身是管制/濒危、或毒性与医师定量药没有给量（任一写法，I1.auto）：不补写、不补量。毒性、管制药专写给的量只原样采用（lockedModificationDose）。
  if (modificationRegulatedHerb(row.herbName.trim(), herbName)) return reject("add_block:clinician_dosed_regulated_herb");
  if (!written && modificationDoseLockedHerb(row.herbName.trim(), herbName)) return reject("dose");
  const fixed = modificationDoseFixedHerb(row.herbName.trim(), herbName);
  // 专写给的量越出药典内服范围时，非毒性药按编译阶段同一函数夹回范围（modificationAddDose），不整行丢掉（第七十轮：乳香、旋覆花、核桃仁
  // 写 10g 被拒，加减只剩一条或为空）；标「有毒」「有大毒」的药不替医生改量，照旧不加。
  const toxic = getTcmHerbGenerationSafetyProfile(herbName).toxicity.some((grade) => /^有大?毒$/u.test(grade));
  const dose = fixed ? lockedModificationDose(herbName, written, undefined) || undefined
    : written && modificationDoseWithinPharmacopoeia(written, herbName, "加") ? written
    : context.authored && !toxic ? modificationAddDose(herbName, written, undefined) || undefined : undefined;
  if (!dose || !modificationDoseWithinPharmacopoeia(dose, herbName, "加")) return reject("dose");
  // 方向与编译、开方核对同一个判据（modificationRowDirectionIssue）：针对病历已有表现的行，理由本身不带高影响方向时只拦与治法相反的。
  // 此前这里用的是严格判据，开方核对认「本例已见X」时又认不出是病历表现（第四十六轮在 normalizedModificationTrigger 去掉前缀），
  // 补写提名、复核都确认的「胸闷：加瓜蒌」「白天困倦嗜睡：加石菖蒲」在这一步被拦，加减只剩一条（new45-n07）。
  const issue = modificationRowDirectionIssue(herbName, [row.reason, row.symptomPathogenesis].filter(Boolean).join("；"), trigger, prior);
  if (issue && !source && !strengthening && !conditionDeclaresHighImpactDirection(trigger, issue)) return reject(`direction:${issue}`);
  const allergens = caseState ? recordedAllergensInText(recordText, clauseLocalMentionPolarityAt) : [];
  const syndromeText = [prior.overview?.primarySyndrome, ...(prior.overview?.secondarySyndromes || [])].filter(Boolean).join("；");
  if (source && (standbyHerbOpposesSyndromePole(herbName, syndromeText) || textbookEntryOpposedSide(herbName, source.entry.herbs, row.reason, prior))) return reject("textbook_opposed");
  // 专写标明是补强（reinforce）或主方兼顾力薄（weak）的行，本意就是与方中某味同向加一味：不按「功效与方中重复」拦（第七十轮，
  // 甲方 10.26 病历2：主法药力不足时加减要补强）；为主方没有照顾到的表现（uncovered/accompany）加的药，与方中同功效时照旧拦。
  const reinforcing = context.authored && (row.purpose === "reinforce" || row.purpose === "weak");
  const addBlock = modificationAddBlock({ actionType: "add", trigger, herbName, reason: row.reason }, { caseState, candidateHerbNames, recordText, syndromeText, groundingText: recordText, allergens, functionCoverageHerbNames: context.baseHerbNames, skipFunctionRepeat: reinforcing });
  if (addBlock) return reject(`add_block:${typeof addBlock === "string" ? addBlock : "blocked"}`);
  const pediatric = caseState ? pediatricDoseRuleFromGroundingText(recordText) : undefined;
  const finalDose = modificationAddDose(herbName, dose, pediatric);
  // 受限药按儿童上限核不过时整行不列（不折算），不交付一行没有量的加味。
  if (!finalDose) return reject("dose");
  const shown = whole && signed ? literalModificationTrigger(row.trigger, trigger, currentPresentationText(recordText), signed) : trigger;
  if (shown !== trigger && context.existingTriggers.some(existing => sameCondition(existing, shown))) return reject("same_condition");
  const compiled = {
    trigger: shown,
    // 「针对」写这个表现本身的病机（补写给了就用），不照抄首个病机节点（第四十一轮回顾：58 行抄主病机）。
    targetPathogenesis: present
      ? modificationTargetPathogenesis(
        { trigger, targetRef: String(prior.pathogenesis?.chain?.[0]?.nodeId || "P1"), reason: row.reason, symptomPathogenesis: row.symptomPathogenesis },
        prior.pathogenesis?.chain?.[0],
        (value, fallback) => String(value || "").trim() || fallback,
      )
      // 尚未出现的教材变化不照抄首个病机节点（第四十九轮甲方病历3：「若见头晕耳鸣、腰膝酸软」写成「针对：脾运不健，气血生化不足」）。
      : source
      ? `${String(source.row.syndromeName || prior.overview?.primarySyndrome || "本证").replace(/证$/u, "")}可能出现的变化`
      : String(prior.pathogenesis?.chain?.[0]?.pathogenesis || prior.overview?.primarySyndrome || "随证调整"),
    action: "加",
    herbName,
    doseOrHandling: finalDose,
    reason: row.reason.trim() || "随证调整治疗重点",
    // 与编译阶段同一个函数：补写的行此前只写煎法与毒性，76 岁慢性肾病患者补写「加细辛」没有肾功能不全、老年人慎用的提示（第四十六轮复核 C094）。
    riskNote: additionRiskNote(herbName, caseState),
    evidence: source
      ? { evidenceLevel: "kb_entry", source: source.source, confidence: "中" }
      : present
      ? { evidenceLevel: "model_inference", source: `患者原文：${shown === trigger ? present.quote : raw}`, confidence: "中" }
      : { evidenceLevel: "model_inference", source: MODEL_CONDITIONAL_MODIFICATION_EVIDENCE_SOURCE, confidence: "低" },
  };
  // 开方安全底线逐行用的判据：底线会拒的（理由里夹了剂量等）这里就不进，不让一条补写的行连累整方。
  const safetyIssue = m04ModificationSafetyIssue(compiled, 0, prior, isKnownTcmHerbName);
  return safetyIssue ? reject(`safety:${safetyIssue}`) : compiled;
}

/**
 * 末端确定性保底：已有表现（含教材主症甚）先取，仍不足才按 D1 补到两个。
 * 编译、补写与交付投影共用 topUpModificationRow / modificationAddBlock，无模型调用。
 */
export function fillTextbookModificationConditions(rows: Record<string, unknown>[], prior: ClinicalReasoningResultV2, caseState: CaseState, candidateHerbNames: readonly string[] = [], options: Pick<ModificationTriggerContext, "recordText" | "priorityEvaluation"> & { prepareRow?: (row: Record<string, unknown>) => void; authored?: boolean } = {}): Record<string, unknown>[] {
  const recordText = options.recordText || clinicalGroundingText(caseState);
  // 交付投影传入的是 prescribe 外壳；来源只读已定病证、方名与病机，不更改结论。
  const diagnosis = { ...prior, stage: "diagnose" as const };
  const context = { prior: diagnosis, caseState, recordText, priorityEvaluation: options.priorityEvaluation, allowMainSymptom: options.authored };
  const syndromeText = [diagnosis.overview?.primarySyndrome, ...(diagnosis.overview?.secondarySyndromes || [])].filter(Boolean).join("；");
  const allergens = recordedAllergensInText(recordText, clauseLocalMentionPolarityAt);
  const refill = rewriteAllowed("mc.textbookConditions");
  const compatible = withoutMutuallyIncompatibleAdditions((refill ? retainModificationFindings(rows, context) : rows).filter((item) => {
    const herbName = String(item.herbName || "");
    const trigger = String(item.trigger || "");
    const source = modificationIsTextbookFill(item, context) ? textbookFillSource(trigger, herbName, context) : undefined;
    if (refill && source && textbookFillRemovalConflict(source.entry, candidateHerbNames)) return false;
    if (item.action === "加" && candidateHerbNames.some((name) => sameHerbIdentity(name, herbName))) return false;
    // 已在列的行在编译或专写时过过「功效与方中重复」（专写的补强行有意与方中同向），这里不再按它删（第七十轮）；其余判据照旧。
    return !modificationAddBlock({ actionType: item.action === "加" ? "add" : "adjust", trigger, herbName, reason: String(item.reason || "") },
      { caseState, candidateHerbNames, recordText, syndromeText, groundingText: recordText, allergens, skipFunctionRepeat: true });
  }), candidateHerbNames);
  if (!refill) return compatible;
  const checked = withoutRepeatedModificationConditions(withoutRepeatedAddedHerbs(compatible));
  const kept = checked.filter((row) => !modificationIsTextbookFill(row, context));
  const cachedGroups = new Map<string, Record<string, unknown>[]>();
  for (const row of checked.filter((item) => modificationIsTextbookFill(item, context))) {
    const trigger = String(row.trigger || "");
    cachedGroups.set(trigger, [...(cachedGroups.get(trigger) || []), row]);
  }
  for (const group of cachedGroups.values()) {
    if (distinctModificationConditions(kept) >= 2) break;
    kept.push(...group);
  }
  if (distinctModificationConditions(kept) >= 2) return kept;
  const textbook = textbookFillRow(diagnosis.overview, recordText);
  if (!textbook || !textbookRowCitable(textbook)) return kept;
  // 借别的病的同名证型行（本病行没有加减条目时）只补与本例已记表现相关的条件（r49d 甲方病历5 虚劳·肺脾两虚证借了肺胀行，
  // 补出与本例无关的「若见痰多色黄稠加桑白皮」；腰痛·肾阴虚证借虚劳行的「腰酸、遗精甚」对已记腰部酸痛是相关的）。
  const borrowedRow = "neutralFillFallback" in textbook || !textbookFillRowOfDisease(textbook, String(diagnosis.overview?.tcmDiseaseName || ""));
  const ageYears = authoritativePatientAgeYears(caseState);
  const fillDose = (limit: { min?: number | null; max?: number | null }) => ageYears !== undefined && ageYears >= 18 && limit.max && limit.min
    ? `${Math.max(limit.min, Math.round((limit.min + limit.max) / 2))}g` : `${limit.min}g`;
  // 已记录的教材条件优先；D1 缺省关（第五十一轮），关时只允许已记表现的教材加强。
  const entries = [...textbook.modifications].sort((left, right) => Number(!modificationConditionAlreadyPresent(left.condition, recordText)) - Number(!modificationConditionAlreadyPresent(right.condition, recordText)));
  for (const entry of entries) {
    if (distinctModificationConditions(kept) >= 2 || kept.length >= MAX_DELIVERED_MODIFICATION_ROWS) break;
    const condition = String(entry.condition || "").trim().replace(TRIGGER_LEAD, "").replace(/^(?:若|如|见)/u, "").replace(/(?:者|时)$/u, "");
    if (condition.length < 2 || condition.length > 24 || TEXTBOOK_CONDITION_NOT_OBSERVABLE.test(condition) || TEXTBOOK_CONDITION_GENERIC_TERM.test(condition) || formulaAnalysisHerbMentions(condition).length > 0) continue;
    const present = modificationConditionAlreadyPresent(condition, recordText);
    const mainPresent = entry.herbs.map((herb) => textbookMainSymptomPresent(entry.condition, herb, context)).find(Boolean);
    const main = Boolean(mainPresent);
    // 沿用第四十八轮：已有加减已明确处理同一主症时，不再另写该主症加强行。
    const mainSymptom = mainPresent?.trigger.replace(/^本例已见/u, "");
    if (mainSymptom && kept.some((item) => String(item.reason || "").includes(mainSymptom))) continue;
    // 补位关（第五十一轮缺省）时只补病历已见的条件；教材「主症甚」行（「若见咳甚」）条件写的是主症加重，病历没有记「甚」，同样不补
    //（retest rt-171200 交付了「若见咳甚：加浙贝母」，甲方「条件不在病历里不应该推荐」）。
    if (!present && (!modificationTextbookFillEnabled() || (!main && standbyModificationsDelivered()))) continue;
    // D1 补位只补与本例已记表现相关的变化（「若疼痛剧烈」对已记疼痛），不补按病泛列、与本例无关的分型或部位
    //（第四十九轮 r49a 甲方病历8 胁肋带状疱疹补了两条「若见发于头面」，评审判错；甲方 11.05 也点过「按疾病本身推荐」）。
    if (!present && !main && textbookFillSiteVariantAbsent(condition, recordText)) continue;
    // 条件里的寒热征象与病历已记的寒热相反（病历只有寒象，条件写黄稠痰、口渴…）不补。
    if (!present && !main && textbookFillConditionOpposesRecordedColdHeat(condition, recordText)) continue;
    if (!present && !main && borrowedRow && !textbookFillConditionRelated(condition, recordText)) continue;
    const trigger = `若见${condition}`;
    const taken = [...candidateHerbNames, ...kept.map((item) => String(item.herbName || ""))];
    const absent = entry.herbs.filter((herb) => !taken.some((name) => sameHerbIdentity(name, herb)));
    if (!absent.length) continue;
    const additions: Record<string, unknown>[] = [];
    for (const written of absent) {
      const herbName = modificationDisplayHerbName(written, canonicalTcmHerbIdentity(written));
      const limit = getTcmHerbDoseLimit(herbName);
      if (!limit?.min || isClinicianDoseHerb(herbName) || getTcmHerbGenerationSafetyProfile(herbName).toxicity.length) continue;
      const compileContext = {
        prior: diagnosis, caseState, candidateHerbNames: [...taken, ...additions.map((item) => String(item.herbName || ""))], existingTriggers: kept.map((item) => String(item.trigger || "")),
        allowTextbookMain: true, textbookFill: modificationTextbookFillEnabled(), baseHerbNames: candidateHerbNames, priorityEvaluation: options.priorityEvaluation,
      };
      let compiled = topUpModificationRow({ trigger, herbName, dose: fillDose(limit), reason: textbookModificationReason(entry.raw, herbName, entry.herbs, { sex: caseState.patient?.sex, ageYears: authoritativePatientAgeYears(caseState) ?? undefined, recordText }) }, compileContext);
      if (!compiled) continue;
      if (options.prepareRow) {
        options.prepareRow(compiled);
        // 炮制名若变，仍按同一个编译入口重新核药、量、出处和人群，不让二次投影才处理。
        compiled = topUpModificationRow({ trigger: String(compiled.trigger), herbName: String(compiled.herbName), dose: fillDose(limit), reason: String(compiled.reason) }, compileContext);
        if (!compiled) continue;
      }
      if (additions.length) compiled.reason = `与${String(additions[0].herbName)}同用，针对${condition}，${String(compiled.reason)}`;
      additions.push(compiled);
      if (entry.herbs.length > 2) break;
    }
    // 教材两味成组须一起通过；不拆掉一侧。三味以上是备选药。
    if (entry.herbs.length === 2 && additions.length !== absent.length) continue;
    if (kept.length + additions.length <= MAX_DELIVERED_MODIFICATION_ROWS) kept.push(...additions);
  }
  return kept;
}

export function compileM04Proposal(
  value: unknown,
  prior: ClinicalReasoningResultV2 | null | undefined,
  caseState?: CaseState,
  trustedMedicineCandidates: readonly EvidenceBoundMedicineProposal[] = [],
  instructionRecords?: InstructionRecordPool,
  onReject?: (reason: string) => void,
): ClinicalReasoningResultV2 | undefined {
  const reject = (reason: string) => { onReject?.(reason); return undefined; };
  if (!prior) return reject("proposal_prior_missing");
  if (prior.stage !== "diagnose") return reject("proposal_prior_stage");
  if (signedFormulaCompilationNames(prior).length !== (prior.overview.recommendedFormulaNames?.length ?? 0)) return reject("proposal_formula_scope_unverified");
  const normalized = normalizeM04ProposalInput(value, prior, instructionRecords, modificationPresenceFactsFor(caseState ? clinicalGroundingText(caseState) : "", prior));
  const parsed = M04ProposalSchema.safeParse(normalized);
  if (!parsed.success) return reject(schemaIssueCode(parsed.error.issues[0]));
  // 去重、截行都已完成。schema 逐行校验并剥离内部标记，此后按通过校验的对象找回原话，不能在删行后按下标借用。
  const originalTriggers = new Map<M04Proposal["modifications"][number], string>();
  if (isRecord(normalized) && Array.isArray(normalized.modifications)) {
    const rows: Array<{ [TEXTBOOK_PATIENT_TRIGGER]?: string }> = normalized.modifications;
    parsed.data.modifications.forEach((row, index) => {
      const original = rows[index]?.[TEXTBOOK_PATIENT_TRIGGER];
      if (original) originalTriggers.set(row, original);
    });
  }
  // Preserve the exact model proposal through compilation. Dose normalization may canonicalize
  // representation; the clinical values the server changes are an ordinary herb above its
  // pharmacopoeia ceiling (see compiledHerbs below, stated on that herb's row) and an added sedative
  // for an incidental sleep complaint (withoutIncidentalSedatives).
  const trustedMedicines = trustedMedicineCandidates.flatMap((item) => {
    const checked = PatentAndWesternProposalSchema.safeParse(item);
    return checked.success ? [checked.data] : [];
  }).slice(0, 6);
  // Medicine discovery is a server-owned evidence plan. The generative M04 proposal may still
  // echo valid rows, but it cannot erase the independently retrieved plan or inject a different
  // drug. Merge by exact evidence identity before independent clinical review.
  // 注射剂、生物制剂与病历写着正在用的药不作为门诊候选（与规划器同一判据 medicineCandidateExcludedForCase）。
  const medicineExclusionText = caseState ? clinicalGroundingText(caseState) : "";
  const proposal = {
    ...parsed.data,
    candidate: withAnalysisConsistentCandidate(parsed.data.candidate, prior, caseState),
    patentAndWestern: [...new Map(
      [...parsed.data.patentAndWestern, ...trustedMedicines]
        .filter((item) => !medicineCandidateExcludedForCase(String(item.name || ""), medicineExclusionText))
        .filter((item) => !medicineLabelConflictsWithCase(findLocalPatentMedicineLabel(String(item.name || "")) || item, medicineExclusionText))
        .map((item) => [`${item.evidenceId}:${item.evidenceFingerprint}`, item] as const),
    ).values()].slice(0, 6),
  };
  // 与本方汤剂或患者自服药同组成的中成药不再推荐（同一组药吃两遍；见 patentMedicineDuplication，2026-10-19）。
  const duplicationHerbs = proposal.candidate.herbs.map((herb) => ({ name: herb.name, role: herb.role }));
  const selfMedications = selfTakenMedicationCompositions(caseState);
  // 解热镇痛抗炎药只留一种（S145：依托考昔、对乙酰氨基酚、布洛芬并列；见 withoutSameClassAnalgesics）。
  // 第九轮：方向与已签名证候明确相反的内服中成药不列（补益药用于纯实证、攻邪药用于纯虚证、清热药用于寒证、温热药用于热证），
  // 随后同一问题、同一给药途径的中成药与同一药理类别的西药各只留排在最前的一个（见 withoutSameClassMedicines）。
  // 证名、治法都不分寒热时，按本次汤剂组成的寒温定方向（第二十七轮：外感风邪证·疏风解表，汤剂黄芩栀子连翘黄连，推荐桂枝颗粒）。
  const signedDirection = signedDirectionOf(prior) && {
    ...signedDirectionOf(prior)!,
    decoctionThermal: decoctionThermalByComposition(proposal.candidate.herbs.map((herb) => canonicalTcmHerbIdentity(herb.name) || herb.name)),
  };
  // 活动性出血或抗凝下出血时，说明书写活血化瘀的内服成药不列（汤剂的活血药已按同一判据不用；第三十六轮 C070 七生力片）。
  if (caseState && activeBleedingInGroundingText(clinicalGroundingText(caseState))) {
    proposal.patentAndWestern = proposal.patentAndWestern.filter((item) => !patentMedicineMovesBloodDuringBleeding(item, true));
  }
  // 中成药说明书「用于」部分说不到本例主要问题的不列；对证的中成药排在前面（2026-10-26 甲方测评病历 8：
  // 蛇串疮推荐穿黄清热胶囊、龙血竭胶囊，对证的龙胆泻肝丸反排在最后）。判据见 patentMedicineCoversMainProblem。
  const mainProblem = {
    chiefComplaint: caseState?.chiefComplaint || "",
    tcmDiseaseName: prior.overview?.tcmDiseaseName || "",
    westernName: prior.westernDiagnosis?.primary?.name || "",
    syndromes: [prior.overview?.primarySyndrome, ...(prior.overview?.secondarySyndromes || [])].filter((item): item is string => Boolean(item)),
  };
  const labelIndication = (item: { type?: string; name?: string }) =>
    item.type === "中成药" ? findLocalPatentMedicineLabel(String(item.name || ""))?.indication || "" : "";
  const coveredMedicines = proposal.patentAndWestern
    .filter((item) => !rewriteAllowed("mc.patentSelection") || item.type !== "中成药" || patentMedicineCoversMainProblem(labelIndication(item), mainProblem) !== false);
  const syndromeMatched = (item: { type?: string; name?: string }) =>
    item.type === "中成药" && patentMedicineMatchesSignedSyndrome(labelIndication(item), mainProblem.syndromes);
  if (rewriteAllowed("mc.patentSelection")) proposal.patentAndWestern = [...coveredMedicines.filter(syndromeMatched), ...coveredMedicines.filter((item) => !syndromeMatched(item))];
  const medicinesBeforeDuplication = proposal.patentAndWestern.length;
  proposal.patentAndWestern = withoutSameClassMedicines(withoutRepeatedMedicineNames(withoutSameClassAnalgesics(proposal.patentAndWestern
    .filter((item) => !patentMedicineDuplication(item, duplicationHerbs, selfMedications))
    .filter((item) => !rewriteAllowed("mc.patentSelection") || !patentMedicineOpposesSignedDirection(item, signedDirection)))));
  const duplicateMedicinesDropped = medicinesBeforeDuplication - proposal.patentAndWestern.length;
  const writtenProblems = authoredLocalProblems(value, parsed.data.patentAndWestern, trustedMedicines,
    instructionRecords, caseState, prior);
  const checkModification = modificationRowCheck(proposal, prior);
  const directionDropReasons: ModificationDropCode[] = [];
  if (rewriteAllowed("mc.modificationDirection")) proposal.modifications = proposal.modifications.filter((item) => {
    const reason = checkModification(item);
    if (reason) directionDropReasons.push(reason);
    return !reason;
  });
  const cleanNarrative = (value: string | undefined, fallback: string) =>
    sanitizeUnverifiedClinicalNarrative(value || "") || fallback;
  // 儿童折算档位：与 M04 合同同源（同一份接地语料里的「患者年龄」），成人病例为 undefined、行为不变。
  const pediatric = caseState ? pediatricDoseRuleFromGroundingText(clinicalGroundingText(caseState)) : undefined;
  // 与合同（m04GenerationSpecialPopulationIssue）读同一个判据、同一份接地文本。
  // 两档：备孕/未避孕，或育龄女性妊娠状态未记录（chpPregnancyHerbTier）。
  const conceptionTier = caseState ? chpPregnancyHerbTier(clinicalGroundingText(caseState)) : undefined;
  const recordedAllergens = caseState ? recordedAllergensInText(clinicalGroundingText(caseState), clauseLocalMentionPolarityAt) : [];
  const modificationGroundingText = caseState ? clinicalGroundingText(caseState) : "";
  // 注意事项里「方中有某药」只能说本方与随证加减里确有的药（见 precautionNamesHerbOutsideFormula）。
  const prescribedPrecautionIdentities = new Set([
    ...proposal.candidate.herbs.map((herb) => canonicalTcmHerbIdentity(herb.name)),
    ...proposal.modifications.map((item) => canonicalTcmHerbIdentity(item.herbName)),
  ]);
  // 教材【使用注意】写明此类患者忌服、慎用（「食少便溏者忌服」），而病历记着这一情况、又不是所选方原有药味的饮片：
  // 在这一味写明（2026-10-19 甲方标准病历 3：熟地黄为君，病历食欲下降、大便稀溏）。提示词事先列给模型，这里是兜底的如实标注。
  const recordCautions = new Map<number, HerbRecordCautionConflict>();
  if (caseState) {
    const lockedNames = prior.overview.recommendedFormulaNames || [];
    const formulaNamesForCaution = [formulaNameWithLockedBook(proposal.candidate.name, lockedNames), ...lockedNames].filter(Boolean);
    const cautionRow = textbookRowForSyndrome(String(prior.overview?.tcmDiseaseName || ""), String(prior.overview?.primarySyndrome || ""));
    for (const conflict of herbRecordCautionConflicts(
      proposal.candidate.herbs,
      formulaNamesForCaution,
      clinicalGroundingText(caseState),
      [prior.overview?.primarySyndrome, ...(prior.overview?.secondarySyndromes || [])].filter(Boolean).join("；"),
      textbookBaseIngredients(cautionRow, formulaNamesForCaution.filter((name) => !name.includes("《"))),
    )) recordCautions.set(conflict.index, conflict);
  }
  const compiledHerbs = proposal.candidate.herbs.map((herb, herbIndex) => {
    const node = herb.targetKind === "pathogenesis_node"
      ? prior.pathogenesis.chain.find((candidate) => candidate.nodeId === herb.targetRef)
      : undefined;
    const targetPathogenesis = node?.pathogenesis || node?.syndromeEvidence ||
      formulaStructureTarget(herb.structureRole) || herb.targetRef;
    const intendedTherapy = node?.therapyDirection || targetPathogenesis;
    // 常规药味（身份确定、非毒性、非医师定量类、单一《中国药典》来源）的候选剂量高于药典上限时，
    // 按上限给出并在该味写明原值（2026-09-26）。原先原值照出、只在页面批注「偏离参考」：实测
    // 海螵蛸 12g（药典 5–10g）进了候选方。低于下限不改——儿童、老人和体弱者的用量本就可低于
    // 成人常用量下限，仍按原批注提示医生核对。毒性、医师定量与来源冲突的药味一律不在此列。
    const ceilingDeviation = ordinaryHistoricalDoseDeviation(herb, proposal.candidate.decoction.method || "", pediatric);
    const cappedDose = ceilingDeviation?.direction === "above_reference" ? `${ceilingDeviation.max}g` : undefined;
    // 冲服/吞服的一次用量（三七 1–3g、川贝母 1–2g）比煎服区间小：写成冲服而剂量超过一次上限时按上限给，并写明（第四十九轮 p100c C070「三七6g（冲服）」）。
    const powder = powderRouteDoseLimit(herb.name, String(herb.decoctionRequirement || ""));
    const writtenGrams = Number.parseFloat(String(cappedDose || herb.dose || ""));
    const powderCapped = powder && Number.isFinite(writtenGrams) && writtenGrams > powder.max ? `${powder.max}g` : undefined;
    const dose = powderCapped || cappedDose || herb.dose;
    const verification = compileHerbVerification(herb.name, dose, proposal.candidate.decoction.method || "", herb.isToxic === true, pediatric);
    if (ceilingDeviation && cappedDose) {
      verification.verificationReasons = [
        ceilingDeviation.pediatric
          ? `候选剂量原为 ${ceilingDeviation.dose}，高于儿童折算上限（${doseCeilingBasisLabel(herb.name, ceilingDeviation.basis).replace(/的$/u, "")}成人 ${ceilingDeviation.adultMin}–${ceilingDeviation.adultMax}g × ${ceilingDeviation.pediatric.fractionText}），已按上限 ${cappedDose} 给出；病情急重需超过时，请医生按体重个体化确定并注明理由。`
          : `候选剂量原为 ${ceilingDeviation.dose}，高于${doseCeilingBasisLabel(herb.name, ceilingDeviation.basis)} ${ceilingDeviation.min}–${ceilingDeviation.max}g，已按上限 ${cappedDose} 给出；如需超常规用量，请医生注明理由并签名确认。`,
        ...verification.verificationReasons,
      ].slice(0, 8);
    }
    if (powder && powderCapped) {
      verification.verificationReasons = [
        `候选剂量原为 ${cappedDose || herb.dose}（${String(herb.decoctionRequirement || "冲服")}），高于《中药学》${powder.usage}，已按一次上限 ${powderCapped} 给出；如改为煎服，可按煎服用量由医生调整。`,
        ...verification.verificationReasons,
      ].slice(0, 8);
    }
    // 儿童慎用药味：① 本规则数据里的禁用/慎用清单（药典、教材、药监通告，带依据）；② 知识库特殊人群规则里儿童/婴幼儿中等及以上风险
    // （细辛、苍耳子……）。禁用由合同修复轮拦下，MEDIUM 此前没有任何出口——儿童改按折算剂量出方后必须在这一味上写明。
    if (pediatric) {
      const restriction = pediatricHerbRestriction(herb.name, pediatric);
      const kbCaution = getTcmHerbGenerationSafetyProfile(herb.name).populationRules.some(
        (rule) => /儿童|婴幼儿/.test(rule.population) && rule.severity !== "LOW");
      const notes = [
        ...(restriction ? [`${herb.name}${restriction.level === "prohibited" ? "儿童禁用" : "儿童慎用"}：${restriction.reason}（${restriction.basis}）。`] : []),
        ...(!restriction && kbCaution ? [`${herb.name}属儿童/婴幼儿慎用药味：剂量已按年龄分数法控制（${pediatric.tableLabel}档，成人上限×${pediatric.fractionText}），用药期间请密切观察反应。`] : []),
      ];
      if (notes.length > 0) verification.verificationReasons = [...notes, ...verification.verificationReasons].slice(0, 8);
    }
    // 备孕/未避孕（owner 2026-10-14）：照常给剂量；药典孕妇慎用的饮片在这一味写明（禁用的由合同修复轮拦下，修复用尽仍留着时同样写明）。
    const conceptionNote = conceptionTier ? conceptionHerbNote(herb.name, conceptionTier) : undefined;
    if (conceptionNote) verification.verificationReasons = [conceptionNote, ...verification.verificationReasons].slice(0, 8);
    const recordCaution = recordCautions.get(herbIndex);
    if (recordCaution) {
      verification.verificationReasons = [
        `《中药学》${recordCaution.monograph}【使用注意】：${recordCaution.condition}者${recordCaution.verb}。本例记有${recordCaution.recordFindings.join("、")}，${recordCaution.verb.startsWith("慎") ? "服药后该情况加重即停服" : `${herb.name}为本方${herb.role === "君" ? "君药" : "必需药味"}，中病即止，用药期间该情况加重即停服并复诊`}。`,
        ...verification.verificationReasons,
      ].slice(0, 8);
    }
    // 模型的内部判断字段不进交付载荷。
    const publicHerb: Omit<typeof herb, "symptomScope" | "symptomQuote"> & { symptomScope?: unknown; symptomQuote?: unknown } = { ...herb };
    delete publicHerb.symptomScope;
    delete publicHerb.symptomQuote;
    return {
      ...publicHerb,
      dose,
      ...verification,
      isToxic: herb.isToxic === true || verification.isToxic,
      prescriptionRole: `${herb.role}药：${intendedTherapy}`,
      targetPathogenesis,
      // 不再无条件覆写成自述句：模型给了就用（下游 herbFunctionMatchesKnowledge 会核），
      // 没给就留空，交给 applyDeterministicHerbFunctions 用 KB 对齐串或受控兜底句补。
      function: (herb.function || "").trim(),
      evidence,
    };
  });
  const modificationRecordText = caseState ? clinicalGroundingText(caseState) : "";
  // 病历原文加辨证阶段采纳的患者原话：判加减条件是否本例已见（与交付面改写「本例已见」同一份材料）。
  const modificationPresenceFacts = modificationPresenceFactsFor(modificationRecordText, prior);
  const modificationSyndromeText = [prior.overview?.primarySyndrome, ...(prior.overview?.secondarySyndromes || [])].filter(Boolean).join("；");
  // 替代药的排除基准是**本候选方的全部药味**：不得建议方里已有的药，也不得与方内任何一味相反相畏。
  const candidateHerbNames = compiledHerbs
    .map((herb) => (typeof herb.name === "string" ? herb.name.trim() : ""))
    .filter(Boolean);
  type ProposalModification = M04Proposal["modifications"][number];
  const candidateIdentities = new Set(candidateHerbNames.map((name) => modificationHerbIdentity(name)));
  const compileModification = (item: ProposalModification, dropReasons: ModificationDropCode[] = directionDropReasons) => {
    // 减、调整的药得还在最终药味里（编译时可能去掉了顺带的安神药、合并了同身份的行）：成方合同按最终药味核，对不上就整份修复。
    if ((item.actionType === "adjust" || (rewriteAllowed("mc.modificationEligibility") && item.actionType === "remove")) && !candidateIdentities.has(modificationHerbIdentity(item.herbName))) {
      dropReasons.push("action_conflicts_with_candidate");
      return [];
    }
    const node = prior.pathogenesis.chain.find((candidate) => candidate.nodeId === item.targetRef);
    const declaredDirection = [item.reason, node?.therapyDirection, node?.pathogenesis]
      .filter((value): value is string => typeof value === "string" && Boolean(value.trim()))
      .join("；");
    // A conditional add/remove row is optional decision support, not the current prescription.
    // Omit a row that conflicts with M03 instead of discarding the audited core prescription or
    // passing an unaudited hypothetical medicine downstream.
    // 两种合格触发：已定证型在教材里的一条加减（条件句），或病历已记录的当前表现。教材加减还要求药味在该条里。
    const textbookSource = textbookModificationForPrior(item.trigger, prior, item.herbName);
    if (rewriteAllowed("mc.modificationEligibility") && textbookSource && item.actionType === "add" && textbookEntryOpposedSide(item.herbName, textbookSource.herbs, declaredDirection, prior)) {
      dropReasons.push("direction_conflict");
      return [];
    }
    // 方向核对只管「针对本例现有表现」的加减。教材加减是条件式的（「若见口苦、苔黄腻，加黄连、竹茹」）：
    // 条件说的正是证候起了变化，药的方向随条件走，不该拿当前主证去核——此前痰浊头痛的这条教材加减
    // 因「清热与主证方向不符」被整条丢掉（2026-10-13，合成集加减为空 12 例里的一类）。
    // 借别的病的行不享受这个豁免：那条条件说的不是这一证的变化（第三十三轮：肺脾两虚借哮病·肺虚证「若阳虚甚…加附子」）。
    // 模型写的条件若自己写明了方向（若畏寒肢冷→干姜），同样随条件走（conditionDeclaresHighImpactDirection）；没写明的（若咽痛→黄芩）照旧核对。
    const directionIssue = (!textbookSource || textbookSource.crossDisease) && item.actionType === "add" ? modificationRowDirectionIssue(item.herbName, declaredDirection, item.trigger, prior) : undefined;
    if (rewriteAllowed("mc.modificationEligibility") && directionIssue && (textbookSource || !conditionDeclaresHighImpactDirection(item.trigger, directionIssue))) {
      dropReasons.push("direction_conflict");
      return [];
    }
    // 顺带失眠不加安神药是甲方点名的交付约定（mc.incidentalSedatives 在 V2_KEEP），不随其余加减资格裁剪一起关。
    if (rewriteAllowed("mc.incidentalSedatives") && item.actionType === "add" && incidentalSleepModificationBlocked(item, prior,
      { textbookListed: Boolean(textbookSource), recordText: modificationRecordText, chiefComplaint: caseState?.chiefComplaint || "" })) {
      dropReasons.push("incidental_sedative");
      return [];
    }
    // 偶见纳差不加消食药（教材条目同样不列：教材本证列「纳差加焦三仙」的，证名病名本身多涉脾胃，不受这一条影响）。
    if (rewriteAllowed("mc.modificationEligibility") && item.actionType === "add" && incidentalAppetiteDigestiveModification(item, prior, caseState?.chiefComplaint || "")) {
      dropReasons.push("incidental_digestive");
      return [];
    }
    const triggerSource = textbookSource ? undefined : resolveModificationTriggerSource(item.trigger, prior);
    const modelConditional = !textbookSource && !triggerSource && modelConditionalModificationForPrior(item.trigger, prior);
    if (rewriteAllowed("mc.modificationEligibility") && !textbookSource && !triggerSource && !modelConditional) {
      dropReasons.push("trigger_not_current_fact");
      return [];
    }
    const notFinding = modificationTriggerNotFinding(item.trigger, { caseState, prior, recordText: modificationRecordText });
    // 条件是主诉里的一个主症时，这一行留给定稿后的加减专写一步判（第七十轮）：方中没有药直接针对这个主症、或主法药力单薄需要补强时，
    // 这一行是对的（甲方 10.26 病历2、先例9）；方中已有药直接管它时才是「重复主诉」。此前编译一律丢掉，专写看不到这些行，
    // 甲方病历 135 份里 43 份加减为空，其中 36 份首轮提了两行以上、全被这一条丢掉。专写关着时照旧丢；
    // 专写开着而失败时，交付面的留存按同一开关放行主症行（与第五十二轮的补强行同一口径）。
    if (rewriteAllowed("mc.modificationEligibility") && notFinding && !(notFinding === "main_symptom" && modificationAuthoringEnabled())) {
      dropReasons.push("trigger_not_symptom");
      return [];
    }
    const tonguePulseOnly = item.actionType === "add" ? modificationTriggerTonguePulseOnly(item.trigger) : undefined;
    if (rewriteAllowed("mc.modificationEligibility") && (tonguePulseOnly === "pulse" || (tonguePulseOnly === "tongue" && (!textbookSource || textbookSource.crossDisease)))) {
      dropReasons.push("trigger_not_symptom");
      return [];
    }
    // 只交付本例眼下已有表现的加减（第四十四轮）：「若…」的条件病历里没有的，是备用加减，不列。
    // 教材条件、模型条件同一判据；病历原话触发（triggerSource）本来就是已见。
    if (rewriteAllowed("mc.modificationEligibility") && !triggerSource && !standbyModificationsDelivered() && !modificationRowPresentNow(item.trigger, modificationPresenceFacts)) {
      dropReasons.push("trigger_not_present");
      return [];
    }
    const blocked = modificationAddBlock(item, { caseState, candidateHerbNames, recordText: modificationRecordText, syndromeText: modificationSyndromeText, groundingText: modificationGroundingText, allergens: recordedAllergens });
    if (blocked) {
      dropReasons.push(blocked);
      return [];
    }
    const actionVerb = item.actionType === "add" ? "加" : item.actionType === "remove" ? "减" : "调整";
    // 拟加的药算不出用量（药典与参考用量都没有，琥珀一类）：不列（第四十六轮 p100c-C090「心悸：加琥珀」无剂量、未注冲服）。补写会按别的表现补足条数。
    const addDose = item.actionType === "add" || (item.actionType === "adjust" && item.dose) ? modificationAddDose(item.herbName, item.dose, pediatric) : null;
    if (item.actionType !== "remove" && !addDose) {
      dropReasons.push("no_dose_basis");
      return [];
    }
    if (item.actionType === "adjust") {
      const currentDose = gramsOf(compiledHerbs.find((herb) => modificationHerbIdentity(herb.name) === modificationHerbIdentity(item.herbName))?.dose);
      const targetDose = gramsOf(addDose);
      if (currentDose != null && targetDose != null && rxtextPolicy.doseIncreaseVerbs.some((word) => item.reason.includes(word)) && targetDose <= currentDose) {
        dropReasons.push("action_conflicts_with_candidate");
        return [];
      }
    }
    // 可替换药味（甲方 2026-08-05）。**只对 add 行给**：remove/adjust 针对的是现方已有药味，
    // 「替代」在那里没有语义。候选完全由受治理数据确定性推导（同功效分类 + 药典剂量边界 +
    // 十八反十九畏排除），模型不参与——让模型提名替代药等于让它开药。
    const substitutions = item.actionType === "add"
      ? governedHerbSubstitutes(item.herbName, candidateHerbNames)
      : [];
    const compiled = {
      trigger: item.trigger,
      ...(triggerSource ? { triggerSource } : {}),
      targetPathogenesis: modificationTargetPathogenesis(item, node, cleanNarrative),
      action: actionVerb,
      herbName: item.herbName.trim(),
      doseOrHandling: item.actionType !== "remove" ? addDose : null,
      reason: cleanNarrative(item.reason, "随证调整治疗重点"),
      // 加入的药有特殊煎法时写在这一条里（附子「先煎45–60分钟」）：用量栏只收「数字g」，
      // 煎服行只列方中原有的药——此前 11 岁患儿「寒痛甚加附子3g」一条没有任何煎法说明（2026-10-14 独立评审）。
      riskNote: item.actionType === "add" ? additionRiskNote(item.herbName.trim(), caseState) : "",
      ...(substitutions.length > 0 ? { substitutions } : {}),
      // 证据等级按来源（2026-10-22 第十五轮）：教材该证的加减是标准资料（出处由证据清洗按教材表逐字核验）；
      // 病历原文触发是病例内推理；教材没有、模型按本证常见兼症写的条件句是病例内推理、低。
      // 此前一律写 model_inference，教材出处又带书名号，被证据清洗降成「证据不足」并清空出处（已存 567 条里 499 条）。
      evidence: textbookSource && !textbookSource.crossDisease && textbookRowCitable(textbookSource)
        ? {
            evidenceLevel: "kb_entry" as const,
            source: `${textbookRowProvenance(textbookSource)}加减：${textbookSource.raw}`,
            confidence: "中" as const,
          }
        : {
            evidenceLevel: "model_inference" as const,
            source: triggerSource ? `患者原文：${triggerSource.sourceQuote}`
              : textbookSource ? `参照同方在${textbookSource.disease}·${textbookSource.syndromeName}下的加减`
                : MODEL_CONDITIONAL_MODIFICATION_EVIDENCE_SOURCE,
            confidence: triggerSource ? "中" as const : "低" as const,
          },
    };
    // 教材行的药味、方向、剂量和人群检查仍按原条件执行；原话只能在这些核对之后恢复。
    const original = originalTriggers.get(item);
    if (original && caseState && node && textbookSource && !textbookSource.crossDisease &&
        item.trigger === `若${textbookSource.condition.replace(/^(?:若|如果|如)/u, "")}` &&
        !textbookEntryOpposedSide(item.herbName, textbookSource.herbs, declaredDirection, prior)) {
      const shown = textbookPatientTrigger(original, item, prior, caseState, modificationRecordText, candidateHerbNames);
      if (shown && compiled.doseOrHandling === item.dose &&
          !m04ModificationSafetyIssue({ ...compiled, ...shown }, 0, prior, isKnownTcmHerbName)) {
        return [{ ...compiled, ...shown }];
      }
    }
    return [compiled];
  };
  const fillConditions = rewriteAllowed("mc.fallbackModifications");
  const submittedRows = proposal.modifications.flatMap((item) => compileModification(item));
  const modelModifications = !fillConditions ? submittedRows : withoutRepeatedModificationConditions(withoutOrphanPartnerRows(submittedRows, candidateHerbNames));
  // 随证加减至少两个不同的条件（2026-10-31，甲方 10.29 测评「仅生成 1 个不足以满足临床」；历史 1073 张处方 118 张 ≤1 条）。
  // 编译时备到 MODIFICATION_CONDITION_TARGET 个（交付前的跨厂商核对还可能删行），从本证教材条目补（textbookFallbackModifications，同一套判据）。只增不改模型留下的行。
  const conditionsShort = MODIFICATION_CONDITION_TARGET - distinctModificationConditions(modelModifications);
  const withConditionals: typeof modelModifications = fillConditions && conditionsShort > 0 && modelModifications.length < MAX_DELIVERED_MODIFICATION_ROWS
    ? [...modelModifications, ...textbookFallbackModifications(
        prior,
        [...candidateHerbNames, ...modelModifications.map((row) => row.herbName)],
        (item) => compileModification(item, []),
        conditionsShort,
        modelModifications.map((row) => row.trigger),
        MAX_DELIVERED_MODIFICATION_ROWS - modelModifications.length,
      )]
    : modelModifications;
  // 教材只有这一个条件、模型也只写了它：把这一条里的另一味补上，至少是两行（不再有别的条件可补）。
  if (fillConditions && withConditionals.length > 0 && withConditionals.length < MIN_DELIVERED_MODIFICATIONS) {
    withConditionals.push(...textbookFallbackModifications(
      prior,
      [...candidateHerbNames, ...withConditionals.map((row) => row.herbName)],
      (item) => compileModification(item, []),
      1,
      [],
      MIN_DELIVERED_MODIFICATIONS - withConditionals.length,
    ));
  }
  // 「加」的药本就在方中、改成的「调整」行没有剂量（第四十一轮 r1054 回顾：甲方读成「调整白术」没有药名剂量，13 份）：
  // 去掉这些行后仍有两个以上不同条件时不交付它们；不够两个时保留（宁可有一行加量提示，不让加减不足两条）。
  const withoutDoselessAdjust = withConditionals.filter((row) => row.action !== "调整");
  const conditionRows = fillConditions && withoutDoselessAdjust.length < withConditionals.length && distinctModificationConditions(withoutDoselessAdjust) >= MIN_DELIVERED_MODIFICATIONS
    ? withoutDoselessAdjust
    : withConditionals;
  // 同一条件的几行排在一起（先留不同条件之后顺序被打散，评审读成「第 1、3 条条件重复」）。
  const compatibleRows = withoutMutuallyIncompatibleAdditions(conditionRows, candidateHerbNames, directionDropReasons);
  const ordinaryCompiledModifications = fillConditions ? withSameConditionAdjacent(withoutRepeatedAddedHerbs(compatibleRows)) : compatibleRows;
  const compiledModifications = caseState ? fillTextbookModificationConditions(ordinaryCompiledModifications, prior, caseState, candidateHerbNames) as typeof ordinaryCompiledModifications : ordinaryCompiledModifications;
  proposal.patentAndWestern = proposal.patentAndWestern.filter((item) => !patentMedicineDuplication(item, compiledHerbs, selfMedications, compiledModifications));
  const m03FormulaNames = Array.isArray(prior.overview.recommendedFormulaNames)
    ? prior.overview.recommendedFormulaNames.filter((name): name is string => typeof name === "string" && Boolean(name.trim()))
    : [];
  const selfDevisedFromM03 = m03FormulaNames.length === 0 || ["none", "self_devised"].includes(String(prior.overview.formulaSelectionMode || ""));
  return {
    schemaVersion: "tcm-cdss-reasoning-v2",
    stage: "prescribe",
    completeness: prior.completeness,
    overview: prior.overview,
    westernDiagnosis: prior.westernDiagnosis,
    pathogenesis: prior.pathogenesis,
    therapy: prior.therapy,
    formula: {
      candidates: [{
        name: proposal.candidate.name,
        formulaNames: [],
        positioning: "首选",
        formulaSource: evidence,
        // M03 owns the treatment direction. M04 may select medicines but cannot rewrite that lock
        // through a free-text therapyMatch field.
        therapyMatch: getM03TherapyLock(prior).candidateMatch,
        applicable: cleanNarrative(
          proposal.candidate.applicable,
          selfDevisedFromM03
            ? "经典方主治与本例当前阳性事实及核心病机未形成完整匹配，故按已锁定病机与治法辨证组方。"
            : `适用于与本例锁定证候“${prior.overview.primarySyndrome}”及病机链一致的情况。`,
        ),
        // 上一轮编译追加的逐味提示先剥掉再做叙述净化：净化会把它削成「；；；；。…复核。」的残段并逐轮累积。
        notApplicable: cleanNarrative(stripHerbBoundaryTail(proposal.candidate.notApplicable || ""), "证候、病机、舌脉或安全边界变化时暂停采用，并重新辨证。"),
        herbs: compiledHerbs,
        formulaAnalysis: cleanNarrative(proposal.candidate.formulaAnalysis, "依据最终药味、君臣佐使与对应病机生成。"),
        decoction: {
          ...proposal.candidate.decoction,
          method: proposal.candidate.decoction.method || "由服务端生成",
          followUpNode: proposal.candidate.decoction.followUpNode || "由服务端生成",
        },
      }],
      patentAndWestern: proposal.patentAndWestern.length > 0
        ? proposal.patentAndWestern.map((item) => ({
            type: item.type,
            name: item.name,
            specification: item.specification,
            evidenceId: item.evidenceId,
            evidenceFingerprint: item.evidenceFingerprint,
            recommendationMode: item.type === "西药" ? "discussion_only" as const : "candidate_review" as const,
            // EviMed's current instruction summary may not return a complete executable regimen.
            // Keep both categories non-dose until every regimen field can be bound to the same
            // fingerprint; western medicines are explicitly discussion-only in this release.
            singleDose: item.singleDose || undefined,
            frequency: item.frequency || undefined,
            route: item.route || undefined,
            administrationTiming: item.administrationTiming || undefined,
            usageBoundary: item.type === "西药"
              ? (item.usageBoundary === AGE_DOSE_REVIEW ? AGE_DOSE_REVIEW : "") + "仅供与接诊医生讨论，不构成处方或剂量建议。"
              : cleanNarrative(item.usageBoundary, "仅作有说明书依据的候选，具体用法须依据完整说明书和医生评估。"),
            course: item.course || undefined,
            positioning: item.positioning,
            // 「对应问题」讲的是**这位病人的问题**，必须对着病历核，不能只对着说明书核。
            // 原实现只在 evidence-source-validation 里校验它是否落在说明书的适应证段内，
            // 于是模型把说明书主治整段抄过来也能通过——甲方实测：病人没有黄痰、没有咽痛，
            // 中成药那一行的「对应问题」却写着「风热犯肺所致咳嗽、咳黄痰、咽痛」。
            // 说明书核验保留（那是绑定真实条目的凭据），这里再加一道**病历核验**。
            correspondingProblem: writtenProblems.get(item) ?? chartGroundedCorrespondingProblem(
              cleanNarrative(item.correspondingProblem, "对应本例现代医学诊断倾向"),
              caseState,
              prior,
            ),
            evidence: medicineEvidenceFromSource(`[${item.evidenceId}]`),
            relationship: cleanNarrative(item.relationship, "与中药饮片方案的联用或替代关系由医生确定"),
            riskNote: cleanNarrative(item.riskNote, "需复核禁忌、相互作用、重复用药和特殊人群风险"),
          }))
        : [],
      medicineCandidateStatus: proposal.patentAndWestern.length > 0
        ? { status: "available" as const, reason: "已形成与本例问题匹配并绑定真实说明书条目的候选。" }
        : duplicateMedicinesDropped > 0
          ? { status: "no_evidence_match" as const, reason: "与本例相符的中成药和本方汤剂组成重复，不再另列，以免同一组药重复服用。" }
          : { status: "no_evidence_match" as const, reason: "未检索到与本例诊断或证候匹配、且可核验到具体说明书条目的西药或中成药候选。" },
      modifications: compiledModifications,
      modificationReview: summarizeModificationReview(
        proposal.modificationReview?.submittedCount ?? proposal.modifications.length,
        compiledModifications.length,
        [
          ...((proposal.modificationReview?.droppedReasons || []).flatMap((item) =>
            Array.from({ length: item.count }, () => item.code as ModificationDropCode))),
          ...directionDropReasons,
        ],
      ),
    },
    nonPharma: {
      ...proposal.nonPharma,
      precautions: casePrecautions(proposal.nonPharma.precautions, caseState)
        .map((item) => precautionWithoutAbsentHerbs(item, prescribedPrecautionIdentities))
        .filter((item) => Boolean(item)),
      acupointCare: null,
      tcmTreatments: compileTcmTreatmentRecommendations(proposal.nonPharma.tcmTreatments, prior, caseState)
        .filter((card) => rewriteAllowed("mc.treatmentSelection") || proposal.nonPharma.tcmTreatments.some((item) => item.projectCode === card.projectCode && item.targetRef === card.targetRef)),
    },
    lineageAdaptation: prior.lineageAdaptation,
    management: prior.management,
  };
}

export function compileM04JsonObjectContent(
  content: string,
  prior: ClinicalReasoningResultV2 | null | undefined,
  caseState?: CaseState,
  trustedMedicineCandidates: readonly EvidenceBoundMedicineProposal[] = [],
  instructionRecords?: InstructionRecordPool,
  onReject?: (reason: string) => void,
): ClinicalReasoningResultV2 | undefined {
  let parsed: { schemaVersion?: unknown };
  try {
    parsed = JSON.parse(content.trim()) as { schemaVersion?: unknown };
  } catch {
    onReject?.("proposal_invalid_json");
    return undefined;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    onReject?.("proposal_expected_object");
    return undefined;
  }
  try {
    // M04 is intentionally an untrusted, minimal proposal. Accepting a complete V2 object here
    // would let the provider replace M03-owned overview/pathogenesis/therapy fields and bypass the
    // server compiler. Legacy full-V2 responses must be regenerated through the proposal contract.
    return compileM04Proposal(parsed, prior, caseState, trustedMedicineCandidates, instructionRecords, onReject);
  } catch {
    onReject?.("proposal_compiler_exception");
    return undefined;
  }
}

/** 测试用：单味药的核验级别与理由（医生在页面上看到的那一行）。 */
export const m04CompilerTestHooks = { normalizeModifications, compileHerbVerification, casePrecautions, withoutIncidentalSedatives, withWithheldBaseIngredientNote, withAnalysisConsistentCandidate, mergeSameIdentityHerbRows, normalizeSubmittedPrecautions };
