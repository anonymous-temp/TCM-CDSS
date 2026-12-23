import { rewriteAllowed } from "./pipeline-policy";
import { derivedModificationReview } from "./modification-review";
import { isLabelMatchPlaceholder } from "./medicine-usage-origin";
import { AGE_DOSE_REVIEW } from "./medication-label-usage";
import { deliveredPatientHerbCaution, withoutOptionalGuideInstruction } from "./prescription-report-display";
import { isLineageLensSentence } from "./tcm-lineages";
import textConsistency from "../data/diagnosis-text-consistency.source.json" with { type: "json" };
import { recordCourseDays, courseSpans } from "./western-record-course";
import { coldHeatPolesOfNatureLabels, fillMissingChainEvidence, nationalTreatmentPrinciple, withAxisBookkeepingFromFinalContent, withResolvedAxisEvidenceConfidence, isGenericClinicalDescription, withoutDenialsOfRecordedFindings, withoutSpuriousNormalFindingNegation } from "./diagnosis-visible-summary";
import { quoteHasCurrentOccurrence } from "./clinical-facts";
import { rationaleNamesComposite } from "./m03-element-assertions";
import { natureItemDeficiencyOrExcess, omitRepeatedNatureComponents, qualifyDeficiencyTemperature, statesExteriorPathogen } from "./nature-column-classification";
import { completeSignedTextbookMethod } from "./m03-textbook-method";
import { withTwoOrganMethodFloor } from "./two-organ-method-floor";
import { governedSyndromeName, governedSyndromeReplacement, governedSyndromeFromMechanismPhrases, renamedSyndromeMentions } from "./clinical-terminology";
import { modificationDecoctionPhrase } from "./herb-decoction-rules";
import { assertedNatureLabels, natureEvidenceTerms, reconcileAnalysisUncertainties, reconcilePathogenesisColumns } from "./pathogenesis-columns";
export { uncertaintyAlreadySettled } from "./pathogenesis-columns";
import rxtextPolicy from "../data/rxtext-content-policy.source.json";
import { afterMealAdministrationRequired, afterMealAdministration, afterMealPrecaution } from "./hypoglycemia-administration";
import { settleEncounterPrimary } from "./western-encounter-primary";
import { settleWesternRecurrenceQualifier } from "./western-recurrence-qualifier";
import { lineageWordingMatchingDirection } from "./lineage-formula-wording";
import { populationMatchedPrecautions } from "./population-matched-precautions";
import { currentMedicationPrecautions } from "./current-medication-precautions";
import { redFlagRuleIdForMessage, clinicalGroundingText, medicationPopulationAudience, currentAntithromboticTherapyRecorded, activeBleedingInGroundingText } from "./diagnosis-safety";
import { antithromboticHerbAvoid } from "./antithrombotic-herb-policy";
import { m04FinalContentPolicy, modificationAuthoringEnabled } from "./m04-final-content-policy";
import { projectM04FinalFacts } from "./m04-final-projection";
import { closeDanglingTerminalPunctuation } from "./prose-clause-cleanup";
import { isSourceFallbackFunctionDisplay, modelAuthoredHerbTextEnabled, projectGroundedHerbFunctions, selectGroundedHerbFunction, functionClauses, herbFunctionSourceClauses } from "./herb-function-display-source";
import { DELIVERY_REWRITE_RULES, traceProjection, observeTextRewrite } from "./delivery-rewrite-ledger";
/** Observation only; original clinical transforms and their return values are unchanged. */
export const DELIVERED_SURFACE_REWRITE_RULES = Object.freeze({ family: DELIVERY_REWRITE_RULES.surface, leaves: ["applyDeliveredSurfaceToContent","projectDeliveredReasoning","clinicalWordingForSyntheticPhrases","readabilityCleaned"] as const });
import { conditionalCareSentences, diseaseCareItemCovered, febrileSkinInfectionReview, withoutDiseaseCareConflicts } from "./western-disease-care";
import type { CaseState, ClinicalReasoningResultV2 } from "./diagnosis-types";
import rxConstraints from "../data/rx-case-constraints.source.json";
import { medicineLabelConflictsWithCase } from "./medicine-candidate-exclusion";
import { medicineHitsDrugAllergy, recordedDrugAllergy } from "./drug-allergy.server";
import therapyPhrasePolicy from "../data/tcm-therapy-phrase-policy.source.json" with { type: "json" };
import { redFlagActiveFor } from "./clinical-red-flag-context";
import { formulaNameWithoutBook, formulaNameWithLockedBook, identifyKnownFormulaNames, smallBaseOverextended, selfDevisedSourceForAnalysis } from "./tcm-formula-provenance";
import { withoutWithheldBaseIngredientNote } from "./formula-withheld-ingredient-note";
/**
 * 交付面：调用方实际收到的结构化结果里，哪些字段不再带内容、哪些服务端生成的措辞要换成临床语言。
 *
 * 2026-10-13，甲方 10.12 测评。甲方面板读的是辨证、开方两个接口返回的结构化字段，用自己的标签直接显示。
 * 测评里被框出来的内容分两类：
 *   · 甲方明确不要的整块：西医诊断下面的症状依据、待查依据、检查建议；诊断名里的括号和「病因待查」；
 *   · 服务端写给审计看的话：「病历尚未确认胸痛是否存在」「病历已记录瘙痒阳性」「（需问诊核实后方可用于排除）」
 *     「适用于与本例锁定证候…一致的情况」「说明书用法字段已与…指纹绑定」「本例辨证组方」等。
 *
 * 接口冻结：字段名、层级、类型都不变，只允许某个字段不再带内容（空数组 / 空串）或写得更像临床语言。
 * 内部校验仍然需要其中一些内容（例如西医支持事实是多条接地校验的取材），所以不是让模型不写，
 * 而是在全部校验做完、签名之前投影一次：这里是「调用方看到什么」的唯一口径，页面、HIS 与接口读同一份。
 *
 * 净化器的句式是有限闭集（都由 diagnosis-safety.ts 自己生成），这里逐式换成医生平时的写法：
 * 没问到的写「未诉」，病历否认的写「否认」，病历有的写「有」。不改净化器本身——它守的是事实极性，
 * 守得对；不对的只是把守的过程原样念给了医生听。
 */

import { orderStoredDecoctionMethod, projectDeterministicDecoctionMethod, RED_FLAG_SAFETY_NET_VISIT, recordHasTongueAndPulse, visibleNatureItemList, withoutUnrecordedNormalCommentary } from "./diagnosis-visible-summary";
import { namedFormulaDecoctionProfile } from "./formula-decoction-profile";
import { formulaTextbookCommentary } from "./formula-textbook-commentary";
import sameSourceHerbs from "../data/tcm-same-source-herbs.source.json" with { type: "json" };
import originalFormDistinctions from "../data/tcm-formula-original-form-distinctions.source.json" with { type: "json" };
import purposeProcessingTable from "../data/tcm-herb-purpose-processing.json" with { type: "json" };
import processingFormsTable from "../data/tcm-herb-processing-forms.source.json" with { type: "json" };
import { withoutPreparationPrefix, type OriginalFormula } from "./formula-original-composition";
import compositeSyndromeSource from "../data/tcm-syndrome-composite-names.source.json" with { type: "json" };
import { evaluateTextbookFormulaUse } from "./textbook-formula-stage";
import { finalFormulaOpening } from "./formula-original-delivery";
import { compositionIdentityName, formulaEditClaimBaseIngredients, governedFormulaOriginalPreparations, originalFormulaFor, originalHerbMatches, originalHerbSatisfiedBy, type OriginalFormulaContext, textbookAnchorableMethod, formulaCompilationReferences, verifyFormulaCompilationComponents, formulaNameCatalogCoverage, formulaNameComponents, formulaNameIdentityHerbsMissing, formulaNameWithIdentityHerbsPresent, governedDosageFormVariantComposition, textbookFormulaGovernedEntryIsHomonym, textbookFormulaOriginalSource, textbookCitedOriginalSource, deliveredFormulaSource, sourceIsTextbook } from "./tcm-formula-provenance";
import { textbookBaseIngredients } from "./herb-record-caution";
import { mindSymptomsProminentInRecord, signedScopeInvolvesMind, type SignedScopeLike } from "./incidental-sleep-modification";
import { selfTakenMedicationMentions, recordedMedicationMentions, drugNamesInAllergyPhrases, medicationStoppedOrOnlyPast, medicationNotTaken } from "./clinical-polarity";
import { MODEL_CONDITIONAL_MODIFICATION_EVIDENCE_SOURCE, retainModificationFindings, modificationIsTextbookFill, fillTextbookModificationConditions, modificationPresenceFactsFor, precautionWithoutAbsentHerbs, presentModificationCondition, standbyModificationsDelivered, sameDrugDifferentProcessing, withoutModificationsOnAbsentHerbs, withoutRepeatedAddedHerbs, withoutMutuallyIncompatibleAdditions, withoutRepeatedModificationConditions } from "./m04-proposal-compiler";
import { ordinaryProcessedBaseHerbName, modificationDoseWithinPharmacopoeia, canonicalTcmHerbIdentity, herbAdditionPopulationConflict, isDeclassifiedSelfDevisedCandidate } from "./diagnosis-stage-contract";
import { conciseHerbFunctionLabel, withEveryHerbExplained, formulaAnalysisHerbMentions, herbFunctionFromFormulaAnalysis, tidyPunctuation, withMentionsAlignedToTableNames, withOpeningMatchingFormulaName, withoutChartAssertionClauses, withoutProcessParentheticals, withoutStrayLeadingRoleVerb, withoutRepeatedIndividualEffects, withProcessingFromTable, withoutUnsupportedHarmonizingClaims, withoutUnsupportedHarmonizingClause, withRoleOnlyHerbsExplained } from "./formula-analysis-review";
import { modelTypicalManifestation, textbookDiseaseTypicalManifestation, textbookDefinitionSuitableForDisplay, textbookDifferentialTextWithoutNumber, textbookDifferentialSharesChiefComplaint, diseaseNameWithRecordSubtype, subtypeImpliedBySyndrome, textbookTherapyItems, splitTextbookDiseaseSubtype, tcmDifferentialDiseaseFitsPatient, textbookDifferentialFitsSubtype, textbookDifferentialsForDisease, textbookRowForSyndrome, textbookRowProvenance, textbookRowCitable, settledTextbookSyndromeName, withTextbookSubtypeSyndromeNames, textbookDiseaseIdentity } from "./tcm-textbook-syndromes";
import { MIN_TCM_DIFFERENTIALS, resolveTcmDiseaseDifferentialName, tcmDifferentialDiseaseKey, withoutTcmDifferentialDeferral } from "./tcm-disease-differential-normalization";
import { diseaseNeutralCategoryName, undifferentiatedSyndromeReplacement } from "./m03-disease-neutral-policy";
import { diseaseRecordContext, textbookDiseaseRefinementMatches, withDiseaseDefiningFindingCaveat } from "./tcm-disease-defining-findings";
import { clinicalTreatmentScheduleWording } from "./treatment-schedule-wording";
import { migrateDeliveredHerbCautions, withoutIrrelevantPopulationCautions, withoutIrrelevantPopulationSentences, boundaryRuleShown, followupSignsForPopulation, hasHerbBoundaryTail, herbBoundaryTail, stripHerbBoundaryTail, withoutHerbNotesSupersededByTail, type HerbBoundaryAudience } from "./candidate-boundary-text";
import { getTcmHerbDoseLimit, getTcmHerbFunctionCategories, getTcmHerbFunctionDisplayText, getTcmHerbFunctionText, getTcmHerbGenerationSafetyProfile, herbFunctionKnowledgeForDisplay, isExternalUseEfficacyClause, isKnownTcmHerbName } from "./tcm-knowledge";
import { herbFunctionClaimUnsupportedPhrases, herbFunctionPhraseRecognized, herbFunctionPhraseSupported } from "./diagnosis-stage-contract";
import { deliveredTreatmentCodes, precautionMentionsUndeliveredTreatment, treatmentCardUndeliverable } from "./tcm-treatment-capabilities.server";
import { PACEMAKER_ELECTRIC_PRECAUTION } from "./implanted-cardiac-device";
import { dietAdviceAvoidsRichFood, isFoodMedicineHomologyItem, recipeHasRichIngredient, textAntagonizesPrescription, type PrescribedHerbScope } from "./tcm-nondrug-textbook-plan.server";
import { textbookOcrFixed } from "./nondrug-text-fixes";
import { ANTITHROMBOTIC_FORMULA_REVIEW, drugConditionPrecautionCovered, discontinuedMedicationLabel, highRiskConditionLine, highRiskConditionsMissing, type RequiredPrecaution, HIGH_POTASSIUM_FOODS } from "./required-precautions";
import { chpPregnancyLabel } from "./conception-herb-policy";
import { currentHypoglycemiaRecorded } from "./required-precautions.server";
import { patentMedicineCompositionIdentities, patentMedicineDuplication } from "./patent-medicine-duplication.server";
import { matchingMedicineClinicalProblemTerms } from "./medicine-clinical-concepts";
import { findLocalPatentMedicineLabel, labelledMedicineNamesIn, patentMedicineBaseName, patentMedicineLabelIsTonic, tonicMedicineCategory, TOPICAL_MEDICATION_FORM } from "./local-patent-medicine-candidates";
import { textbookDistinctHerbKey } from "./herb-textbook-identity";
import { internalMustProcessHerb, isGovernedPreparedHerbName, processedHerbName, purposeProcessedHerbName, rawFormPurposeStated, withProcessedHerbMentions } from "./herb-processing-forms";
import { liquidHerbDoseRule, normalizedLiquidHerbDose } from "./herb-liquid-dose";
import { pediatricCoughCourseWording, settleWesternDiagnosisBasis, withoutUnrecordedTestCitations } from "./recorded-test-claims";
import { withoutLabelPlaceholders, tidiedMedicineLabelNote } from "./instruction-record-pool";
import { applyFormulaRelock, formulaRelockAfterSyndromeRewrite, syndromeRewriteBreaksFormulaLock } from "./tcm-formula-indications";
import { governedHerbPreparationPrefixes, governedTcmHerbAdjudicatedCanonical, preferStandardHerbNames, preparedHerbNameBase, resolveGovernedTcmHerbIdentity } from "./tcm-herb-identity";
import { DELIVERED_METHOD_ITEM_CAP, deficientSubstancesNamed, methodItemHasUncoveredUnit, withoutRedundantTherapyPhrases } from "./tcm-therapy-phrasing";
import { governedFourCharacterMethodTerms, governedTreatmentMethodOccurrencesInText, resolveNationalStandardTcmSyndromeTerm, treatmentMethodCoveredBy, type TreatmentPrincipleEntry } from "./clinical-governance-tables";
import { assessPregnancyState } from "./clinical-state";
import { allergenAvoidPhrase, allergenHerbMatch, allergenMatchesInText, allergenRecordPhrase, recordedAllergensInText } from "./allergen-profile";
import dietRestrictionCategoriesJson from "../data/diet-restriction-food-categories.source.json" with { type: "json" };
import drugConditionCautionsJson from "../data/western-drug-condition-cautions.source.json" with { type: "json" };
import { MIN_RECORD_SIGNS, excessElementMentionsIn, formatUncertaintyReason, methodImpliedExcessElements, namedExcessElements, recordExcessSigns, uncertaintiesWithRecordedAnswers, withMethodImpliedNatureElements } from "./analysis-element-closure";
import { MENSTRUAL_CYCLE_FOLLOWUP, menstrualCycleReviewApplies } from "./followup-safety-net";
import { emergencyDiagnosisFollowupTarget, GENERIC_PRIORITY_FIRST_STEP, previousPriorityFirstStepSentences, priorityEvaluationFirstStep, priorityEvaluationFollowUpNode, priorityTargetWithEstablishedDiagnosis, quoteWithoutDeniedLeadingItems, recordedFindingReading, recordedMedicationHistoryList, type DoseWithheldFollowupKind, type PriorityEvaluationTarget } from "./diagnosis-safety";

/**
 * 投影时可选的本例信息：herbBoundaryAudience 决定逐味人群提示列哪些人群（见 herbBoundaryPopulationRelevant）；
 * requiredPrecautions 是本例注意事项必须写到的项目（required-precautions.server.ts 由病历算出）。
 */
export type DeliveredSurfaceOptions = {
  preservePreparedPrinciple?: boolean;
  signedDiagnose?: CaseState["reasoningDiagnose"];
  /** Request-local closure authorization on the actual candidate before each clinical writer. */
  m03ElementAllows?: (reasoning: Json, value: string, source: "nature" | "method" | "element" | "pending") => boolean;
  /** 两步投影沿用已定红旗状态；仅作展示上下文，不重算安全结论。 */
  safetyGate?: Pick<NonNullable<CaseState["safetyGate"]>, "status">;
  /** 编译、补写与缓存投影使用同一主诉和既定安全门，不从无标题正文猜主诉。 */
  caseState?: Pick<CaseState, "chiefComplaint" | "safetyGate"> & Partial<CaseState>;
  herbBoundaryAudience?: HerbBoundaryAudience;
  requiredPrecautions?: readonly RequiredPrecaution[];
  /**
   * 本例不给剂量的原因（辨证阶段由路由按安全门写）：红旗未解除为 red_flag，其余独立边界（待优先评估、妊娠哺乳…）为 withheld。
   * 复诊计划里「请服完本次的药后复诊」这句按它换成先就医（2026-10-19 验收主集 I 模块：不给剂量的病例仍写服完药再来）。
   */
  doseWithheld?: "red_flag" | "withheld";
  /** 不给剂量的具体原因类别（diagnosis-safety.doseWithheldFollowupKind）：复诊提示按它写节点与观察项。缺省时按 doseWithheld 的旧写法。 */
  doseWithheldKind?: DoseWithheldFollowupKind;
  /** 给了剂量但安全门要求优先完成临床评估（priorityEvaluationFollowupFocus）：评估要排除的情况；只有类目提示时为空串。 */
  priorityEvaluation?: PriorityEvaluationTarget | string;
  /** 投影的是不给剂量的那一页（renderM04DeliveryCheckpoint 设）：注意事项里不说「按医生开的剂量」。 */
  nonDosePage?: boolean;
  /**
   * 本例病历原文（clinicalGroundingText）。随证加减的触发条件说的症状病历里已有时，「若X」改写成「本例已见X」（modificationConditionAlreadyPresent）；
   * 不给时只看辨证阶段引用的患者原话（引文常被截断，漏的多一些）。
   */
  recordText?: string;
  /** 患者性别（病历结构化字段）：男性的中医病名鉴别不列只属妇科的病（textbookDiseaseOnlyGynecologic）。 */
  patientSex?: string;
};

// 外用剂型（只用于注意事项措辞：外用药不说「服用」、不套口服间隔）：词表在 local-patent-medicine-candidates（TOPICAL_MEDICATION_FORM，检索层的方向底线与重复判据共用）。

/** 涂在皮肤上的外用药（栓剂经直肠吸收、全身起效，不算；解热镇痛抗炎药按全身与皮肤外用分开各留一种，见 withoutSameClassAnalgesics）。 */
export function skinTopicalMedication(name: string, route = ""): boolean {
  return /外用|外涂|外搽|涂患处|局部/u.test(route) || (TOPICAL_MEDICATION_FORM.test(name.trim()) && !/栓剂?$/u.test(name.trim()));
}

/** 「中药与西药同服时最好间隔1小时左右」一类：红旗页上的用药提示不写怎么跟中药错开服（先就医）。 */
const URGENT_INTERVAL_CLAUSE = /间隔[^，,。；;]{0,10}(?:服|用)|(?:同服|同用|合用)[^，,。；;]{0,8}间隔|(?:分开|错开)[^，,。；;]{0,6}服/u;

const ADMINISTRATION_WORDS = /温服|凉服|饭前|饭后|空腹|睡前|餐前|餐后|分[次两二三]服|频服|顿服/u;
const DIET_WORDS = /忌|少食|少吃|少饮|避免[^，,。；;]{0,6}(?:食|饮|吃)|清淡|饮食有节|不宜过饱/u;
const administrationCovered = (lines: readonly string[]) => lines.some((line) => ADMINISTRATION_WORDS.test(line));
const dietCovered = (lines: readonly string[]) => lines.some((line) => DIET_WORDS.test(line));
/** 写到了戒酒或限酒（「忌食辛辣」不算——2026-10-19 M 集 MTCMB-21：每日白酒 5 两，饮食一条算写到了，戒酒一字未提）。 */
const alcoholCovered = (lines: readonly string[]) => lines.some((line) => /酒/u.test(line) && /戒|忌|禁|限|勿|不宜|不要|避免|少饮|不饮/u.test(line));
/** 写到了出血观察（牙龈出血、皮下瘀斑、黑便…）。 */
const bleedingWatchCovered = (lines: readonly string[]) => lines.some((line) => /出血|瘀斑|瘀点|黑便|血尿/u.test(line) && /观察|留意|注意|出现|警惕|如有|若有|一旦/u.test(line));
/** 写到了不要自行停用激素、免疫抑制剂。 */
const noSelfStopCovered = (lines: readonly string[], names: readonly string[]) => lines.some((line) =>
  /(?:自行|擅自|突然|骤然|随意)(?:停|减)|骤停|停用或减量|停药或减量/u.test(line) && (names.some((name) => line.includes(name)) || /激素|免疫抑制/u.test(line)));
const medicationBaseName = (name: string) => name.replace(/(?:片|胶囊|颗粒|丸|口服液|注射液|缓释片|肠溶片|分散片)$/u, "");
/**
 * 在用的药注意事项里还没点到名的那几个。逐个药核（2026-10-19 Claude 评审 M 集 J 模块：二甲双胍外漏格列喹酮、吡格列酮，
 * 「服阿司匹林期间注意出血」一句点到阿司匹林就算整项写到了，其余降糖、调脂药一个没提；「如正在服用其他药物请告知医生」这种泛泛一句也不算点名）。
 */
const unnamedCurrentMedications = (item: Extract<RequiredPrecaution, { kind: "current_medications" }>, lines: readonly string[]) =>
  item.names.filter((name) => !lines.some((line) => line.includes(medicationBaseName(name))));
const currentMedicationsNamed = (item: Extract<RequiredPrecaution, { kind: "current_medications" }>, lines: readonly string[]) =>
  unnamedCurrentMedications(item, lines).length === 0;

/** 注意事项里已经写到这一项了吗（说到药名 / 哺乳 / 抗菌治疗即算，不管模型怎么措辞）。 */
function requiredPrecautionCovered(item: RequiredPrecaution, lines: readonly string[]): boolean {
  if (item.kind === "disease_care") return diseaseCareItemCovered(item, lines);
  // 运动保健一栏的项目，注意事项里不核（见 exerciseForMobilityLimitation）。
  if (item.kind === "mobility_limited_exercise" || item.kind === "recorded_drug_names") return true;
  if (item.kind === "self_discontinued_medication") return lines.some((line) => /停/u.test(line) && /自行|擅自|规律|遵医嘱/u.test(line) &&
    (item.names.some((name) => line.includes(name)) || /降压|降糖|原来|长期|原用/u.test(line) || (item.condition ? line.includes(item.condition) : false)));
  if (item.kind === "current_medications" && item.urgent) return item.names.every((name) => lines.some((line) => line.includes(medicationBaseName(name)) &&
    /带|携带|就医|急诊/u.test(line) && !URGENT_INTERVAL_CLAUSE.test(line)));
  if (item.kind === "self_medication") return lines.some((line) => line.includes(item.base) || line.includes(item.name));
  if (item.kind === "postpartum_lactation") return lines.some((line) => /哺乳|喂奶|母乳|授乳|乳汁/.test(line) && (!item.confirmed || (!/(?:如|若)[^。]{0,16}(?:哺乳|喂奶)/u.test(line) && /婴儿|孩子/u.test(line))));
  if (item.kind === "pediatric_administration") return lines.some((line) => /小儿|患儿|儿童|幼儿|孩子|宝宝/.test(line) && /少量|多次|分次|频服|喂/.test(line));
  // 模型常只写「起身宜缓，防止跌倒」不点年龄：说到跌倒就算写到了，不再补一句同义的（2026-10-18 甲方病历 6 两句防跌倒）。
  if (item.kind === "elderly_administration") return lines.some((line) => /高龄|老年|老人|年老|年长|跌倒|摔倒/.test(line));
  if (item.kind === "current_medications") return currentMedicationsNamed(item, lines) && (!item.noSelfStop?.length || noSelfStopCovered(lines, item.noSelfStop));
  if (item.kind === "unnamed_medication" && item.herbal) return lines.some((line) => /中药|汤药|方子|处方/u.test(line) && /(?:正在|一直|在)服|原来|之前/u.test(line) && /告知|告诉|带给|医生/u.test(line));
  // 「请把正在使用的药物名称和用法告诉医生」也算写到了（「正在」后接「使用/服用」）：此前不认，同一页再补一句同样的话（M 集 MTCMB-6、TCMChat-336 等 6 例）。
  if (item.kind === "unnamed_medication") return lines.some((line) => /(?:正在|自行|已|在)(?:使用|服用|服|用|吃)[^，,。；;]{0,8}药|用药情况|药名|药物名称/u.test(line) && /告知|告诉|说明/u.test(line));
  if (item.kind === "antithrombotic_bleeding") return bleedingWatchCovered(lines);
  if (item.kind === "high_risk_condition") return highRiskConditionsMissing(item, lines).length === 0;
  // 模型写「随身带糖果…立即吃含糖食物」不点「低血糖」三个字也算写到（第四十六轮 p100c-C032：规则又补了同一句）。
  if (item.kind === "diabetes_glucose" && item.hypoglycemia) return lines.some((line) => /低血糖|随身带糖|含糖食物/u.test(line) && /含糖|糖果|进食|进餐/u.test(line));
  if (item.kind === "diabetes_glucose" && item.newlyFound) return lines.some((line) => /血糖/u.test(line) && /明确诊断|确诊|就医|到医院|就诊/u.test(line) && !/继续控制血糖|您有糖尿病/u.test(line));
  if (item.kind === "drug_condition_caution") return drugConditionPrecautionCovered(item, lines);
  // 写到复查 INR 就算（模型照提示写「开始或停服本方期间请按医嘱更频繁复查INR」常不点药名，第四十六轮 new45-n33 规则又补一句）；
  // 方中有人参类（decreaseHerbs 已按最终药味筛过）时还要点到它会减弱华法林作用。
  if (item.kind === "warfarin_herbal") return lines.some((line) => /INR/iu.test(line)) &&
    item.decreaseHerbs.every((herb) => lines.some((line) => line.includes(herb) && /减弱|降低|影响/u.test(line)));
  if (item.kind === "diabetes_glucose") return lines.some((line) => /血糖|控糖/u.test(line) && /监测|测|查|控制|稳定|控糖/u.test(line));
  if (item.kind === "herpes_zoster_antiviral") return lines.some((line) => /抗病毒/u.test(line));
  if (item.kind === "gout_diet") return lines.some((line) => /嘌呤/u.test(line));
  if (item.kind === "trigger_foods") return item.foods.every((food) => lines.some((line) => line.includes(food) && /避免|忌|不要|勿|少/u.test(line)));
  if (item.kind === "bleeding_stop_drug") return item.names.every((name) => lines.some((line) => line.includes(name) && /停用|停服|停止服用|不要再服|勿再服/u.test(line)));
  if (item.kind === "severe_hypertension_followup") return lines.some((line) => /血压/u.test(line) && /复测|测量|监测/u.test(line) && /就诊|就医|调整/u.test(line));
  if (item.kind === "administration_and_diet") return (!item.administration || administrationCovered(lines)) && dietCovered(lines) && (!item.alcohol || alcoholCovered(lines));
  if (item.kind === "reproductive_status_unknown") return lines.some((line) => /孕|哺乳/u.test(line));
  if (item.kind === "sex_unknown_pregnancy_caution") return lines.some((line) => /孕/u.test(line));
  if (item.kind === "toxic_self_preparation") return lines.some((line) => item.herbs.some((herb) => line.includes(herb)) && /停用|停服|停止|不要再|勿再|不可再/u.test(line));
  if (item.kind === "conception_pregnancy_check") return lines.some((line) => /验孕|妊娠试验|早孕试纸|月经(?:逾期|推迟|延后)/u.test(line));
  if (item.kind === "drug_allergy") {
    const drugs = drugNamesInAllergyPhrases(item.phrases);
    return lines.some((line) => (/过敏/u.test(line) || drugs.some((drug) => line.includes(drug))) && /告知|告诉|勿|不要|避免|禁用/u.test(line));
  }
  if (item.kind === "food_allergy") {
    return item.classes.every((entry) => lines.some((line) => /过敏|不耐受/u.test(line) && /避开|避免|忌|勿|不要|不宜/u.test(line) &&
      (line.includes(entry.labelZh.replace(/（[^）]*）/u, "")) || allergenMatchesInText(line, [entry]).length > 0)));
  }
  if (item.kind === "menses_overdue_pregnancy_check") return lines.some((line) => /验孕|妊娠试验|早孕试纸|HCG/iu.test(line));
  return lines.some((line) => /抗生素|抗菌|抗感染|青霉素|头孢/.test(line));
}

/**
 * 模型写的自服药那一条里说「与本方同有/重叠」的药，只留本方处方里真有的（2026-10-17 本地复测：病历 7 的处方是清胃散加减，
 * 模型把提示里给的黄连上清丸组成整串抄成「与本方黄连、大黄、黄芩、黄柏、栀子、连翘等重叠」，后四味本方没有）。
 * 一味真有的都不剩、却仍说重叠时，换成规则那一句。药名本身（黄连上清丸含「黄连」）先保护起来再删。
 */
export function withOnlyPrescribedOverlap(line: string, item: Extract<RequiredPrecaution, { kind: "self_medication" }>, herbIdentities: ReadonlySet<string>): string | undefined {
  // 自服主语后的药名用病历中的全名。只校正包含关系明确的一项，保留该句其余用药提示。
  line = line.replace(/((?:曾|已)?自服(?:的|过)?)[“「"]?([\p{L}]{2,22}?)[”」"]?(?=[，,。；;]|与本方|是否|期间)/u,
    (whole, verb: string, mention: string) => mention.includes(item.name) || item.name.startsWith(mention) ? verb + item.name : whole);
  if (line.includes(item.name)) {
    const name = item.name.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    line = line.replace(new RegExp(`服本方期间(?:请|应)?停服(?:${name}|(?=[，,。；;]|$))`, "gu"),
      `如仍在服用${item.name}请告知医生，合用前请医生或药师核对`);
  }
  // 病历写的是「曾服」：是否仍在服用未知，不能向病人要「现用剂量与频次」（第六十二轮实链 e05-14「您曾服仙灵骨葆，请告知医生现用剂量与频次」）。
  if (/曾(?:自)?服|已自服/u.test(line)) {
    line = line.replace(/请告知医生(?:目前|现在?)?的?(?:现用|服用)?剂量(?:与|和|及|、)?频次/u, "如目前仍在服用请告知医生");
  }
  if (item.composition.length === 0 || !(line.includes(item.base) || line.includes(item.name))) return line;
  const shielded = line.split(item.name).join("\u0000").split(item.base).join("\u0001");
  let pruned = shielded;
  for (const herb of item.composition.filter((name) => !herbIdentities.has(name))) {
    pruned = pruned.split(`${herb}、`).join("").split(`、${herb}`).join("").split(herb).join("");
  }
  const restored = pruned.split("\u0000").join(item.name).split("\u0001").join(item.base);
  const claimsOverlap = /重叠|同含|同有|都含|均含|共有/.test(restored);
  const remaining = item.composition.filter((name) => herbIdentities.has(name) && restored.includes(name));
  return claimsOverlap && remaining.length === 0 ? undefined : restored;
}

/** 模型漏写时由规则补的那一句。只说病历记录的事实、方剂目录与说明书写着的内容。 */
type RequiredLineContext = {
  /** 方中知识库标注哺乳期禁用（HIGH）与慎用（MEDIUM）的药，与逐味人群提示同一档（页面上 HIGH 写作「禁用」）。 */
  lactationTiers?: { prohibited: string[]; caution: string[] };
  /** 方中知识库标注「出血倾向/月经期/抗凝状态」慎用的药（活血化瘀类）。 */
  bleedingHerbs?: string[];
};
/** 测试用：单条规则注意事项的写法。 */
export function requiredPrecautionLineForTest(item: RequiredPrecaution): string {
  return requiredPrecautionLine(item, new Set(), []);
}
function requiredPrecautionLine(item: RequiredPrecaution, herbIdentities: ReadonlySet<string>, lactationHerbs: readonly string[], pregnancyLabelledHerbs: readonly string[] = [], decoctionMethod = "", currentLines: readonly string[] = [], context: RequiredLineContext = {}): string {
  if (item.kind === "self_medication") {
    const overlap = item.composition.filter((herb) => herbIdentities.has(herb));
    const topical = TOPICAL_MEDICATION_FORM.test(item.name);
    const head = overlap.length > 0 && !topical
      ? `已自服的${item.name}与本方同含${overlap.slice(0, 4).join("、")}，请确认目前是否仍在服用；如需与本方合用，先由医生或药师核对，以免重复用药`
      : topical
        ? `曾外用${item.name}，如仍在使用请告知医生`
        : `曾自服${item.name}，如仍在服用请告知医生`;
    return `${head}${item.alcoholWarning ? `；服用${item.base}期间须戒酒，饮酒可引起双硫仑样反应` : ""}。`;
  }
  if (item.kind === "postpartum_lactation") {
    // 禁用与慎用分开写，档位与药表逐味人群提示一致（2026-10-19 M 集 BEST4SDT-65：药表写三棱、莪术、川楝子哺乳期禁用，注意事项写「慎用」还漏了川楝子）。
    const tiers = context.lactationTiers;
    const named = tiers && (tiers.prohibited.length > 0 || tiers.caution.length > 0)
      ? [tiers.prohibited.length > 0 ? `${tiers.prohibited.slice(0, 6).join("、")}哺乳期禁用` : "", tiers.caution.length > 0 ? `${tiers.caution.slice(0, 6).join("、")}哺乳期须慎用` : ""].filter(Boolean).join("，")
      : lactationHerbs.length > 0 ? `${lactationHerbs.slice(0, 4).join("、")}哺乳期须慎用` : "";
    if (item.confirmed) return `您正在哺乳，服药前请医生评估哺乳期用药安全${named ? `（方中${named}）` : ""}；留意婴儿吃奶、精神及排便变化，出现异常请及时就医。`;
    return `产后如正在哺乳，请服药前告知医生${named ? `（方中${named}）` : ""}，由医生评估后再服。`;
  }
  if (item.kind === "antithrombotic_bleeding") {
    const herbs = (context.bleedingHerbs || []).slice(0, 4).join("、");
    return item.drugs.length > 0
      ? `${herbs ? `方中${herbs}与正在使用的${item.drugs.slice(0, 3).join("、")}同用可能增加出血风险，${ANTITHROMBOTIC_FORMULA_REVIEW}` : `您正在使用${item.drugs.slice(0, 3).join("、")}，不要自行加用活血药`}；请留意牙龈出血、皮下瘀斑、黑便或血尿，出现时及时就医，不要自行停用抗凝或抗血小板药。`
      : `您有${item.indication}病史，如正在服用抗凝或抗血小板药（如阿司匹林、氯吡格雷、华法林），请告诉医生；方中${herbs}有活血作用，同用可能增加出血风险，服药期间请留意牙龈出血、皮下瘀斑、黑便或血尿，出现时及时就医。`;
  }
  if (item.kind === "drug_condition_caution") return `${item.sentence}。`;
  if (item.kind === "warfarin_herbal") {
    // 方中有人参类时加一句（说明书：ginseng 可减弱华法林作用）；按最终药味与加减拟加的药比。
    const decrease = item.decreaseHerbs;
    return `您正在服用${item.drug}，开始或停服本方期间请按医嘱更频繁地复查INR，留意牙龈出血、皮下瘀斑、黑便或血尿${decrease.length > 0 ? `；方中${decrease.join("、")}可能减弱华法林的抗凝作用` : ""}。`;
  }
  if (item.kind === "diabetes_glucose" && item.newlyFound && !item.hypoglycemia) {
    return "本次检查发现血糖明显升高（以前未诊断糖尿病），请尽快到医院明确诊断，在医生指导下控制血糖；服药期间少吃甜食和含糖饮料，如口渴、多尿加重或精神变差，请立即就医。";
  }
  if (item.kind === "diabetes_glucose" && item.hypoglycemia) {
    return "本次是低血糖发作，请按医嘱调整降糖药、按时进餐、随身带糖果；出现心慌、出汗、手抖、头晕时立即吃含糖食物并测血糖，神志不清时立即急诊。";
  }
  if (item.kind === "diabetes_glucose") {
    // 《中国2型糖尿病防治指南（2020年版）》：规律监测血糖、限制添加糖与含糖饮料。只有中医病名消渴或「糖尿病待查」时不说「您有糖尿病」（M 集 RobustSDT-0141）。
    return item.confirmed
      ? "您有糖尿病，服药期间请按医嘱继续控制血糖、定期监测血糖，少吃甜食和含糖饮料；如血糖明显波动或口渴、多尿加重，请及时就医。"
      : "口渴多饮、尿多的情况请尽早到医院查空腹血糖和糖化血红蛋白；服药期间少吃甜食和含糖饮料，如口渴、多尿加重或体重明显下降，请及时就医。";
  }
  if (item.kind === "pediatric_administration") {
    // 《中医儿科学》服药法：小儿服药宜少量多次频服，不可捏鼻强灌。不写「剂量已按年龄折算」——非剂量页也会走到这里。
    if (item.ageYears >= 12) return "孩子服药请家长看护，按医生给的量和次数服用，不要自行加量或停药；服药后如有明显不适请及时就医。";
    return "孩子服药宜少量多次、分次喂服，不要捏鼻强灌；请按医生给的量服，不要自行加量。";
  }
  if (item.kind === "elderly_administration") {
    return "年长者服药后起身宜缓，注意防跌倒；服药期间如有明显不适请及时告知家人和医生。";
  }
  if (item.kind === "current_medications" && item.urgent) {
    // 只补还没点到名的那几个（模型写了「请把倍博特、血塞通滴丸连同药盒带去就医」而漏了倍他乐克，M 集 MTCMB-85）。
    const names = item.names.filter((name) => !currentLines.some((line) => line.includes(medicationBaseName(name)) && /带|携带|就医|急诊/u.test(line)));
    // 不写「不要自行加用或停用」（第四十六轮 p100c-C006：对引起过敏的感冒药说不要自行停用；非红旗那一句早已只说「由医生决定」）。
    return `请把正在使用的${(names.length > 0 ? names : item.names).join("、")}连同药盒带去就医，告知急诊医生最近一次用药的时间；是否继续使用由急诊医生决定。`;
  }
  if (item.kind === "self_discontinued_medication") {
    return item.irregular
      ? `您之前未规律服用${discontinuedMedicationLabel(item)}，请由医生评估后按医嘱规律服用，不要自行停药或减量。`
      : `您之前自行停用了${discontinuedMedicationLabel(item)}，请尽快由医生评估后调整用药并规律服用，不要再自行停药或减量。`;
  }
  if (item.kind === "disease_care") return item.sentence;
  if (item.kind === "mobility_limited_exercise" || item.kind === "recorded_drug_names") return "";
  if (item.kind === "high_risk_condition") return highRiskConditionLine(item, highRiskConditionsMissing(item, currentLines));
  if (item.kind === "current_medications") {
    // 是否继续由医生定，不写「不要自行停用」：红旗病例里那句会变成让心率 42、血压 82/48 的患者继续服美托洛尔（2026-10-18 留出集 S188）。
    // 外用药（乳膏、贴剂、栓剂…）不说「服用」，也不套口服药的间隔时间（甲方病历 8：阿昔洛韦乳膏）。
    // 「予/给予」写的药（医生给过、可能已停）不说「正在」：请患者说明现在是否还在用（2026-10-19）。
    // 已写到这些药、只缺「激素和免疫抑制剂不要自行停用」时，只补这一句（不再把药名整句重说一遍）。
    const noSelfStop = item.noSelfStop || [];
    const noSelfStopLine = noSelfStop.length > 0 ? `${noSelfStop.join("、")}不要自行停用或减量，是否调整由医生决定` : "";
    if (noSelfStopLine && currentMedicationsNamed(item, currentLines)) return `${noSelfStopLine}。`;
    // 只补还没点到名的那几个，已经写到的不再重说一遍。
    const missing = unnamedCurrentMedications(item, currentLines);
    const names = missing.length > 0 ? missing : item.names;
    const given = new Set(item.given || []);
    const isTopical = (name: string) => TOPICAL_MEDICATION_FORM.test(name) || (item.topical || []).includes(name);
    // 吸入剂（吸入性糖皮质激素、气雾剂）不说「服用」也不说「外用」（第四十六轮终审 C074「正在服用的…吸入性糖皮质激素」）。
    const isInhaled = (name: string) => /吸入|气雾剂|喷雾剂/u.test(name);
    const inhaled = names.filter((name) => isInhaled(name) && !given.has(name));
    const topical = names.filter((name) => !isInhaled(name) && isTopical(name) && !given.has(name));
    const oral = names.filter((name) => !isInhaled(name) && !isTopical(name) && !given.has(name));
    const regular = oral.filter((name) => item.maintenance?.includes(name));
    const other = oral.filter((name) => !regular.includes(name));
    const recorded = names.filter((name) => given.has(name));
    return [
      regular.length ? `正在服用的${regular.join("、")}请按原医嘱继续服用，不要自行停药或加减；请告知医生，与本方能否同用、如何错开，由医生或药师确认` : "",
      other.length ? `正在服用的${other.join("、")}请告知医生，${item.prescribedCourse ? "请按原医嘱完成疗程，新增中药仅作辅助，合用本方前请医生或药师核对" : "是否继续服用、与本方如何错开服用由医生决定"}` : "",
      topical.length > 0 ? `正在外用的${topical.join("、")}请告知医生，是否继续使用由医生决定` : "",
      inhaled.length > 0 ? `正在使用的${inhaled.join("、")}请告知医生，按医生交代规律使用，不要自行停用` : "",
      recorded.length > 0 ? `病历记录用过的${recorded.join("、")}，请告知医生现在是否还在用，能否与本方同用由医生决定` : "",
      noSelfStopLine,
    ].filter(Boolean).join("；") + "。";
  }
  if (item.kind === "unnamed_medication" && item.herbal) return "您一直在服的中药，请把方子带给医生看，是否与本方同服由医生决定，避免药味重复。";
  if (item.kind === "unnamed_medication") return "病历记录您自行用过药，请把正在用的药（药名和用法）告诉医生，避免与本方重复或相互影响。";
  if (item.kind === "herpes_zoster_antiviral") {
    // 《中国带状疱疹诊疗专家共识（2022 版）》：发疹 72 小时内尽早系统抗病毒；仍有新水疱、50 岁以上、累及眼耳者也应尽早。不写药名与剂量。
    return "带状疱疹请尽早到医院由医生评估是否需要口服抗病毒药（发疹3天内、仍有新水疱出现或年龄50岁以上尤应尽早），疼痛明显请一并告知医生；如皮疹累及眼周、耳部，或出现视物模糊、听力改变、剧烈头痛，请立即就医。";
  }
  if (item.kind === "drug_allergy") {
    const names = drugNamesInAllergyPhrases(item.phrases);
    return `您有药物过敏史，请勿再次使用${names.length ? names.join("、") : "曾引起过敏的药物"}及同类药物；就诊开药或自行购药时，请主动告诉医生和药师。`;
  }
  if (item.kind === "food_allergy") {
    const recorded = allergenRecordPhrase(item.classes, (entry) => entry.labelZh.replace(/（[^）]*）/u, ""));
    return `${recorded}，饮食、食疗和用药请避开${allergenAvoidPhrase(item.classes.map((entry) => entry.classId))}；服药后如新出现皮疹或瘙痒、皮损与原有表现不同、口唇肿胀或呼吸不畅，请停药并立即就医。`;
  }
  if (item.kind === "gout_diet") return "痛风需低嘌呤饮食：少吃海鲜、动物内脏和浓肉汤，戒酒（尤其啤酒），每天多饮水。";
  if (item.kind === "trigger_foods") return `进食${item.foods.join("、")}后曾有不适，服药期间及以后请避免${item.foods.join("、")}。`;
  if (item.kind === "bleeding_stop_drug") return `目前有出血，${item.names.join("、")}会加重出血，请立即停用，并在就医时告诉医生用过这些药。`;
  if (item.kind === "severe_hypertension_followup") {
    return `本次血压${item.reading}明显偏高，请今天复测血压，并在当日或数日内到心内科或全科就诊调整降压药；如出现胸痛、气短、剧烈头痛、视物模糊、肢体无力或言语不清，请立即就医。`;
  }
  if (item.kind === "administration_and_diet") {
    // 服法照本方煎服法里的那一句（饭前/饭后/空腹/睡前 + 温服），没有就写温服；忌口来自已定证候。只补缺的那一半。
    const timing = decoctionMethod.match(/(?:饭前|饭后|餐前|餐后|空腹|睡前)[^，,。；;]{0,6}(?:温服|服)/u)?.[0] || (/温服/u.test(decoctionMethod) ? "温服" : "宜温服");
    const parts = [
      !item.administration || administrationCovered(currentLines) ? "" : `本方汤药${timing.startsWith("宜") ? timing : `宜${timing}`}`,
      dietCovered(currentLines) ? "" : `服药期间${item.diet}`,
      // 饮食已写到、只缺戒酒时单补（item.diet 已带「，戒酒」，饮食一半补上时不重复）。
      item.alcohol && dietCovered(currentLines) && !alcoholCovered(currentLines) ? "服药期间请戒酒" : "",
    ].filter(Boolean);
    return parts.length > 0 ? `${parts.join("；")}。` : "";
  }
  if (item.kind === "sex_unknown_pregnancy_caution") {
    return pregnancyLabelledHerbs.length > 0 ? `方中${pregnancyLabelledHerbs.slice(0, 4).join("、")}为药典「孕妇慎用」或「孕妇禁用」之品，如为育龄女性且已怀孕或可能怀孕，请服药前告知医生。` : "";
  }
  if (item.kind === "reproductive_status_unknown") {
    return `如已怀孕、可能怀孕或正在哺乳，请服药前告知医生${pregnancyLabelledHerbs.length > 0 ? `（方中${pregnancyLabelledHerbs.slice(0, 4).join("、")}为孕妇慎用或禁用之品）` : ""}。`;
  }
  if (item.kind === "toxic_self_preparation") {
    return `自行配制的含${item.herbs.join("、")}的药请立即停用，以后不要再自行配制服用（这些药药典标注有毒）；如出现口唇舌或四肢发麻、心慌、心跳不齐、呼吸困难，请立即就医。`;
  }
  if (item.kind === "menses_overdue_pregnancy_check") {
    return `本次月经已逾期未至，服药前请先验孕（早孕试纸或到医院查血、尿HCG）；确认怀孕请告知医生，由医生调整用药${pregnancyLabelledHerbs.length > 0 ? `（方中${pregnancyLabelledHerbs.slice(0, 4).join("、")}为药典「孕妇慎用」或「孕妇禁用」之品）` : ""}。`;
  }
  if (item.kind === "conception_pregnancy_check") {
    return `备孕期间服药，如月经逾期请先验孕，确认怀孕请立即停药并告知医生${pregnancyLabelledHerbs.length > 0 ? `（方中${pregnancyLabelledHerbs.slice(0, 4).join("、")}为药典「孕妇慎用」或「孕妇禁用」之品）` : ""}。`;
  }
  return `${item.disease}是细菌感染，除服本方外请到医院就诊，由医生决定抗菌药物治疗；如出现寒战高热、红肿迅速扩大、皮肤发紫或起水疱，请立即就医。`;
}

const SPECIAL_DECOCTION_WORD = /先煎|久煎|后下|包煎|另煎|烊化|冲服|兑服|同煎/gu;
/**
 * 一小句里点名某味药并说它的特殊煎法，而药表这味药的煎法要求与煎服法里都没有这个说法：去掉这一小句。
 * 说法以药表 decoctionRequirement 与煎服法那一行为准（二者由编译器按药典与教材写定）。
 */
function withoutContradictedDecoctionClaims(line: string, herbRows: readonly Json[], decoctionLine: string): string {
  const names = herbRows.map((herb) => String(herb.name || "").trim()).filter((name) => name.length >= 2);
  // 一小句里列了几味药、各说各的煎法（「方中桃仁打碎、五灵脂包煎」）：某味药说的煎法只算它后面到下一味药之前那一段；
  // 后面紧跟顿号就接下一味的（「龙齿、牡蛎先煎」两味都先煎）。此前整小句的煎法词都算到每一味头上：桃仁被算成说了「包煎」，
  // 整小句去掉后只剩「煎药时请按此处理。」（2026-10-19 Claude 评审 M 集 TCM-SD-482280、BEST4SDT-91）。
  const claimsFor = (clause: string, name: string): string[] => {
    const spans = names.flatMap((other) => [...clause.matchAll(new RegExp(other.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"), "gu"))]
      .map((match) => ({ start: match.index ?? 0, end: (match.index ?? 0) + other.length, name: other })))
      .filter((span, _index, all) => !all.some((other) => other !== span && other.start <= span.start && other.end >= span.end && other.end - other.start > span.end - span.start))
      .sort((left, right) => left.start - right.start);
    const own = spans.filter((span) => span.name === name);
    if (own.length === 0) return [];
    return [...new Set(own.flatMap((span) => {
      let at = spans.indexOf(span);
      for (;;) {
        const next = spans[at + 1];
        const segment = clause.slice(spans[at].end, next ? next.start : clause.length);
        if (next && /^\s*[、和及与]\s*$/u.test(segment)) { at += 1; continue; }
        return segment.match(SPECIAL_DECOCTION_WORD) || [];
      }
    }))];
  };
  const contradicted = (clause: string) => herbRows.some((herb) => {
    const name = String(herb.name || "").trim();
    if (name.length < 2 || !clause.includes(name)) return false;
    const claimed = claimsFor(clause, name);
    if (claimed.length === 0) return false;
    const requirement = String(herb.decoctionRequirement || "");
    // 「与群药同煎」「捣碎后同煎」说这味药不用特殊煎法：药表要它先煎/后下/包煎/另煎/烊化时就是相抵（BEST4SDT-139：注意事项「龙齿捣碎后同煎」，
    // 药表与煎服行是龙齿先煎）。
    if (claimed.includes("同煎") && /先煎|久煎|后下|包煎|另煎|另炖|烊化/u.test(requirement)) return true;
    return claimed.some((word) => word !== "同煎" && !requirement.includes(word) &&
      !new RegExp(`${name}[^，,。；;]{0,8}${word}`, "u").test(decoctionLine));
  });
  return withoutTimingClauses(line, contradicted);
}

/**
 * 这一句点到的哺乳期用药与药表逐味人群提示同档：知识库列出的禁用、慎用药都点到了，所在小句禁用的说「禁」、慎用的说「慎」不说「禁」。
 */
function lactationLineMatchesTiers(line: string, tiers: { prohibited: readonly string[]; caution: readonly string[] }): boolean {
  const clauses = line.split(/[，,；;。]/u);
  const clauseOf = (name: string) => clauses.find((clause) => clause.includes(name));
  return tiers.prohibited.every((name) => /禁/u.test(clauseOf(name) || "")) &&
    tiers.caution.every((name) => { const clause = clauseOf(name) || ""; return /慎/u.test(clause) && !/禁/u.test(clause); });
}

/**
 * 有毒药提示句的开头按药典分级写（团队 2026-12-01 审核：苦杏仁、蒺藜药典标的是「有小毒」，提示句一律写成「标注有毒」，
 * 与药味表「有小毒」前后不一；病例 5、6、8、36、45、77）。几味分级相同时合写，不同时逐味标出。
 */
export function toxicHerbLabelSentence(names: readonly string[]): string {
  const gradeOf = (name: string) => getTcmHerbGenerationSafetyProfile(name).toxicity.find((item) => /^有(?:大|小)?毒$/u.test(item)) || "有毒";
  const grades = [...new Set(names.map(gradeOf))];
  return grades.length === 1
    ? `方中${names.join("、")}在药典中标注${grades[0]}`
    : `方中${names.map((name) => `${name}（${gradeOf(name)}）`).join("、")}在药典中有毒性标注`;
}
/** 说到毒性、过量或中毒表现的一句（逐味核有毒药是否点到）。 */
const TOXICITY_ADVICE = /毒|发麻|麻木|心慌|心悸|过量|加量|久服|先煎|不适/u;

/**
 * 注意事项叫患者避开的一类药（「不宜再服润肠通便类中成药」「避免与通便类中成药重复使用」「勿与同类清热化痰中成药叠加」）的类名。
 * 前面的「其他/同类/与」、以及「含人参或党参的」这样的成份说法不算类名（成份另由 precautionAvoidedContainedHerbs 读）。
 */
function precautionAvoidedMedicineCategory(line: string): string | undefined {
  const raw = line.match(/([\u4e00-\u9fff]{2,10}?)类(?:的)?(?:中成药|西药|成药|药物|药)/u)?.[1]
    ?? line.match(/同类([\u4e00-\u9fff]{2,8}?)(?:的)?(?:中成药|西药|成药|药物)/u)?.[1];
  return raw?.replace(/^.*的(?=[\u4e00-\u9fff]{2,})/u, "")
    .replace(/^.*?(?:服用|服|用|吃|含|与|和|同|再|其他|其它|同)(?=[\u4e00-\u9fff]{2,})/u, "")
    .replace(/^(?:服用|服|用|吃|含|再|其他|其它|同)+/u, "");
}

/**
 * 「服本方期间不要再服其他治疗胃脘胀满的中成药，以免功效重复」：叫患者避开的是按所治问题说的一类中成药（不带「类」字），返回那个问题（「胃脘胀满」）。
 */
function precautionAvoidedTreatedProblem(line: string): string | undefined {
  if (!/不宜|不要|勿|避免|停服|忌/u.test(line)) return undefined;
  // 「不要自行加用其他治疗关节痛的中成药」说的是患者自己另加：推荐栏是医生评估的备选，由医生决定，两句不矛盾（M 集 SD-488395），不算。
  if (/自行|自己|擅自|私自|自购/u.test(line)) return undefined;
  return line.match(/(?:治疗|缓解|改善|针对)([\u4e00-\u9fff]{2,10}?)的(?:其他|其它|同类|类似)?(?:中成药|成药)/u)?.[1];
}

/** 「不宜再服含人参或党参的滋补类中成药」：叫患者避开的成份药名（知识库认得的）。 */
function precautionAvoidedContainedHerbs(line: string): string[] {
  if (!/不宜|不要|勿|避免|停服|忌|不可/u.test(line)) return [];
  return [...line.matchAll(/含有?([\u4e00-\u9fff、或和及与]{2,24}?)(?:成分|成份)?(?:的|之)/gu)]
    .flatMap((match) => match[1].split(/[、或和及与]/u))
    .filter((name) => name.length >= 2 && isKnownTcmHerbName(name));
}

/** 含糖多的食物（闭集，糖尿病饮食段用）：红枣、大枣、蜂蜜、各种糖、桂圆、甘蔗、蜜饯。 */
const HIGH_SUGAR_FOOD = /红枣|大枣|蜜枣|蜂蜜|冰糖|红糖|白糖|饴糖|麦芽糖|桂圆|龙眼肉|甘蔗|蜜饯|果脯|甜点|糕点|含糖饮料/u;

/**
 * 饮食段里推荐的含糖多的食物：顿号列举里只去掉那一项（「可常吃山药炖鸡肉、红枣胡萝卜牛肉汤」→「可常吃山药炖鸡肉」），
 * 整个小句都是这类食物时去掉这一小句；叫患者少吃、不吃的小句不动。
 */
function withoutHighSugarRecommendations(diet: string): string {
  return withoutRecommendedFoods(diet, (text) => HIGH_SUGAR_FOOD.test(text));
}

/**
 * 饮食段里推荐的、点到某类食物的那一项（顿号列举只去掉那一项，整个小句都是就去掉这一小句；叫患者少吃、不吃的小句不动）。
 * 含糖食物（糖尿病）、活血类药食同源品（在用抗血小板/抗凝药）、与处方药味相冲的食物（人参方里的萝卜）共用这一支：
 * 判「是不是这类食物」的谓词各自给，去项、接句的写法只有一份。
 */
function withoutRecommendedFoods(diet: string, matchesFood: (text: string) => boolean): string {
  const AVOID = /忌|勿|不宜|不要|避免|少食|少吃|少饮|限制|控制|不吃/u;
  const DISH = /炖|煮|蒸|汤|粥|饮|炒|拌|茶|羹/u;
  const clauses = diet.split(/(?<=[，,；;。])/u);
  let dropping = false;
  const pieces = clauses.map((clause) => {
    const end = clause.match(/[，,；;。]$/u)?.[0] || "";
    const body = clause.slice(0, clause.length - end.length);
    // 被去掉的推荐小句后面接着说它怎么吃的（「佐餐食用，每周一至二次」「如党参蜂蜜饮」）一并去掉，到分号句号为止。
    if (dropping && /^(?:佐餐|每周|每日|每天|每次|作|如|或|当|代茶)/u.test(body.trim())) {
      if (/[；;。]/u.test(end)) dropping = false;
      return "";
    }
    dropping = false;
    if (!matchesFood(clause) || AVOID.test(clause)) return clause;
    const items = body.split("、");
    const kept = items.filter((item) => !matchesFood(item));
    // 顿号列举的每一项都是一道菜（「可常吃山药炖鸡肉、红枣胡萝卜牛肉汤」）才只去掉那一项；否则整个小句去掉（「可用党参、红枣与鸡肉同炖」）。
    if (kept.length === 0 || !items.every((item) => DISH.test(item))) {
      dropping = !/[；;。]/u.test(end);
      return "";
    }
    const lead = items[0].match(/^(?:可(?:常|多|适量)?(?:吃|食用|选|用|饮)?|宜(?:常|多)?(?:吃|食)?|多吃|常吃)/u)?.[0] || "";
    const joined = kept.join("、");
    return `${lead && !joined.startsWith(lead) ? lead : ""}${joined}${end}`;
  });
  if (pieces.every((piece, index) => piece === clauses[index])) return diet;
  const joined = pieces.join("").replace(/[，,；;]+(?=[。]|$)/u, "").replace(/^[，,；;。\s]+/u, "").trim();
  return joined && !/[。！？!?]$/u.test(joined) ? `${joined}。` : joined;
}

/**
 * 写给患者的注意事项里的医护流程话（2026-10-19 Claude 评审 M 集 TCM-SD-433219「备血」、MTCMB-41「须经医生与药师复核后使用」、
 * SD-466542「须由医生按现行药典与院内规则复核后使用」、RobustSDT-0062「服药前请医生确认」）：换成患者能照做的说法，其余照留。闭集。
 */
function withPatientFacingWorkflowWording(line: string, nonDosePage: boolean): string {
  return line
    .replace(/(?:须|需|应)(?:经|由)?(?:医生|医师)(?:与|和|或)?(?:药师)?(?:按[^，,。；;]{0,16}?)?复核后(?:再)?(?:使用|服用|服)/gu, nonDosePage ? "是否使用由医生面诊后决定" : "请遵医嘱服用")
    .replace(/(?:请|需|须)(?:医生|医师)(?:补充)?确认/gu, "请先咨询医生")
    .replace(/(?:并|、)?(?:交叉配血|备血|配血)(?=[、，,。；;]|$)/gu, "")
    .replace(/(?<=[\u4e00-\u9fff])、(?=[，,。；;])/gu, "");
}

/**
 * 同一页说同一件事的两句（「病历记录您自行用过药，请把正在用的药（药名和用法）告诉医生…」与模型写的「请把正在使用的药物名称和用法告诉医生…」，
 * M 集 MTCMB-6 等 6 例）：只看两个话题——不点药名、泛泛请患者把在用的药告诉医生的，与说哺乳的——较短一句的二字词六成以上都在较长一句里时，
 * 留先出现的那句（规则补的排在最前）。点了具体药名的（「正在服用的阿司匹林请告知医生」「正在服用的二甲双胍请告知医生」）句式几乎一样，不并。
 */
/**
 * 注意事项按提示词是 3–5 条；规则补写的条目（现用药、年龄、毒性药、孕哺…）排在前面，加上模型写的常超过 5 条
 *（2026-10-21 合成集 7/159、病史集 2/40）。超出时只去两类内容最轻的：不点名任何药的「如正在服用其他药物请告知医生」，
 * 和同一页第二条起的孕哺提示（第一条是规则按药典孕妇慎用/禁用标签写的那条）。去完仍超出就照留——其余各条都是本例具体的服药安全提示。
 */
const PRECAUTION_CAP = 5;
const GENERIC_MEDICATION_DISCLOSURE = /^(?:如|若)(?:正在|同时|另外|还在)?(?:服用|使用|服)(?:其他|其它)(?:药物|药品|药)[^。；;]*?(?:告知|告诉|咨询)医生/u;
const PREGNANCY_TOPIC_LINE = /怀孕|妊娠|孕期|孕妇|备孕/u;
const SAFETY_PRECAUTION_KINDS = new Set<string>(["drug_condition_caution", "high_risk_condition", "allergy", "drug_allergy", "antithrombotic_bleeding",
  "warfarin_herbal", "toxic_self_preparation", "severe_hypertension_followup", "bleeding_stop_drug", "postpartum_lactation", "self_discontinued_medication", "menses_overdue_pregnancy_check"]);
const PRECAUTION_SCHEMA_LIMIT = 6;
function precautionBigrams(line: string): Set<string> {
  const han = line.replace(/[^\u4e00-\u9fff]/gu, "");
  return new Set([...han].map((_char, index) => han.slice(index, index + 2)).filter((pair) => pair.length === 2));
}
/** 两句注意事项的二字词重合度（以较短一句为分母）。 */
function precautionBigramOverlap(left: string, right: string): number {
  const a = precautionBigrams(left), b = precautionBigrams(right);
  const [short, long] = a.size <= b.size ? [a, b] : [b, a];
  return short.size === 0 ? 0 : [...short].filter((pair) => long.has(pair)).length / short.size;
}
/** 一句话是否写到某条必写项（高危病情多项的，写到其中一项就算）。 */
function lineAddressesRequired(item: RequiredPrecaution, line: string): boolean {
  if (item.kind === "high_risk_condition") return highRiskConditionsMissing(item, [line]).length < item.conditions.length;
  if (item.kind === "disease_care") return false;
  return requiredPrecautionCovered(item, [line]);
}
/**
 * 注意事项超过接口上限 6 条时选留哪几条：写到安全类必写项的（含方中毒性药一句）→ 写到其他必写项的 → 其余（调护表补句、模型写的）；
 * 档内按必写项的固定顺序（不按当前位置），截掉的总是同几条，再投影一次补回来又截掉，结果不变（幂等）。留下的按原顺序交付，
 * 不重排（「立即急诊…禁食」这类句子原在最前就仍在最前）。不超过 6 条时原样。安全档不截。
 */
export function precautionsWithSafetyFirst(lines: readonly unknown[], required: readonly RequiredPrecaution[], careSentences: readonly string[] = []): unknown[] {
  const strings = lines.filter((line): line is string => typeof line === "string");
  if (strings.length <= PRECAUTION_SCHEMA_LIMIT) return [...lines];
  const rank = (line: string, position: number): [number, number, number] => {
    if (careSentences.includes(line)) return [2, 0, position];
    if (/方中/u.test(line) && /有毒|毒性/u.test(line)) return [0, required.length, position];
    if (line === PACEMAKER_ELECTRIC_PRECAUTION) return [0, required.length, position];
    const index = required.findIndex((item) => SAFETY_PRECAUTION_KINDS.has(item.kind) && lineAddressesRequired(item, line));
    if (index >= 0) return [0, index, position];
    const other = required.findIndex((item) => !SAFETY_PRECAUTION_KINDS.has(item.kind) && lineAddressesRequired(item, line));
    return other >= 0 ? [1, other, position] : [2, 0, position];
  };
  const ranked = strings.map((line, position) => ({ line, position, key: rank(line, position) }));
  const sorted = [...ranked].sort((a, b) => a.key[0] - b.key[0] || a.key[1] - b.key[1] || a.key[2] - b.key[2]);
  const safetyCount = ranked.filter((entry) => entry.key[0] === 0).length;
  const kept = new Set(sorted.slice(0, Math.max(PRECAUTION_SCHEMA_LIMIT, safetyCount)).map((entry) => entry.position));
  return ranked.filter((entry) => kept.has(entry.position)).map((entry) => entry.line);
}

export function withinPrecautionCap(lines: readonly unknown[]): unknown[] {
  const count = (items: readonly unknown[]) => items.filter((line) => typeof line === "string").length;
  let out = [...lines];
  // 前面已有一句点出药名的孕期提示（「X为孕妇慎用药」）时，后面只是再说一遍孕期慎用的那句不留（第六十二轮实链 甲方标准病历 10：
  // 「…牡丹皮为孕妇慎用药」与「方中牡丹皮等孕期慎用，备孕者请先告知医生」并列）。另带哺乳、出血等内容的句子不动。
  {
    let namedPregnancyLineSeen = false;
    out = out.filter((line) => {
      if (typeof line !== "string" || !PREGNANCY_TOPIC_LINE.test(line)) return true;
      if (namedPregnancyLineSeen && !/哺乳|出血|经量|腹痛/u.test(line)) return false;
      if (/为孕妇(?:慎|禁|忌)用药/u.test(line)) namedPregnancyLineSeen = true;
      return true;
    });
  }
  if (count(out) > PRECAUTION_CAP) out = out.filter((line) => typeof line !== "string" || !GENERIC_MEDICATION_DISCLOSURE.test(line.trim()));
  if (count(out) > PRECAUTION_CAP) {
    let pregnancyLineSeen = false;
    out = out.filter((line) => {
      if (typeof line !== "string" || !PREGNANCY_TOPIC_LINE.test(line)) return true;
      if (pregnancyLineSeen) return false;
      pregnancyLineSeen = true;
      return true;
    });
  }
  return out;
}

function withoutRepeatedTopicLines(lines: readonly unknown[]): unknown[] {
  const topic = (line: string) => /(?:告知|告诉)医生/u.test(line) && /药名|药物名称|用药情况|(?:正在|在)(?:使用|服用|用)的(?:药物|药)(?![\u4e00-\u9fff]{2,}(?:片|胶囊|颗粒|丸))/u.test(line) ? "medication"
    : /哺乳/u.test(line) ? "lactation" : "";
  const bigrams = (line: string) => new Set([...line.replace(/[^\u4e00-\u9fff]/gu, "")].map((_char, index, all) => all.slice(index, index + 2).join("")).filter((pair) => pair.length === 2));
  const kept: unknown[] = [];
  for (const line of lines) {
    if (typeof line === "string" && topic(line)) {
      const own = bigrams(line);
      const repeated = kept.some((other) => {
        if (typeof other !== "string" || topic(other) !== topic(line)) return false;
        const theirs = bigrams(other);
        const [short, long] = own.size <= theirs.size ? [own, theirs] : [theirs, own];
        return short.size > 0 && [...short].filter((pair) => long.has(pair)).length / short.size >= 0.6;
      });
      if (repeated) continue;
    }
    kept.push(line);
  }
  return kept;
}

/**
 * 本例病历里写的药（required-precautions 算出的病历药名、现用药、自服药、自行停用的药）与本页推荐的成药西药，全名。
 * 两处用：注意事项去掉病历与推荐里都没有的药名（取基础名比对），药味表改写药名时不改这些药名里的字（2026-10-29「广藿香正气水」）。
 */
/**
 * 病历里写着的药名（第六十二轮：甲方 10.29 点名的「广藿香正气水」又出现）：引号括起的药名，以及以剂型结尾的药名。
 * 注意事项里按药味表改药名时，这些名字整体不动——此前只有规则读出的自用药受保护，模型自己写的那句里病历原名
 * 「藿香正气水」「复方甘草口服溶液」被改成「广藿香正气水」「复方炙甘草口服溶液」。
 */
const RECORD_MEDICINE_FORM = /[\u4e00-\u9fffA-Za-z0-9]{2,16}?(?:口服溶液|口服液|合剂|糖浆|颗粒|胶囊|软胶囊|缓释胶囊|缓释片|肠溶片|分散片|片|丸|散|水|膏|贴|喷雾剂|滴丸|冲剂|酊|露|油)/gu;
export function recordMedicineNames(recordText: string | undefined): string[] {
  const source = String(recordText || "").normalize("NFKC");
  const quoted = [...source.matchAll(/[“"「]([^”"」]{2,24})[”"」]/gu)].map((match) => match[1].trim());
  const formed = [...source.matchAll(RECORD_MEDICINE_FORM)].map((match) => match[0].replace(/^(?:自服|口服|服用|自行|现服|长期服|长期|外用|曾服|予|[另又并加改再]服|[另又并加改再]用)+/u, ""));
  return [...new Set([...quoted, ...formed].filter((name) => name.length >= 3))];
}

function knownMedicineNames(requiredPrecautions: readonly RequiredPrecaution[] | undefined, formula: Record<string, unknown> | undefined, recordText?: string): string[] {
  return [
    ...recordMedicineNames(recordText),
    ...(requiredPrecautions || []).flatMap((item) => item.kind === "recorded_drug_names" || item.kind === "current_medications" ? item.names
      : item.kind === "self_medication" ? [item.name] : item.kind === "self_discontinued_medication" ? item.names : []),
    ...records(formula?.patentAndWestern).map((item) => String(item.name || "")),
  ].map((name) => String(name || "").trim()).filter(Boolean);
}

/**
 * 去掉注意事项里点名、却不在病历与推荐药里的成药、西药（knownDrugs 是去剂型的基础名）。见调用处。
 */
export function withoutUnrecordedMedicineMentions(line: string, knownDrugs: readonly string[]): string {
  const unknown = labelledMedicineNamesIn(line).filter((name) => {
    const stem = patentMedicineBaseName(name);
    return !knownDrugs.some((known) => known === stem || known.includes(stem) || stem.includes(known));
  });
  if (unknown.length === 0) return line;
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  let out = line;
  // 「不要再服三黄丸、清宁丸等同类泻火通便中成药」：只去掉举例的药名（与它的顿号），说一类药的话照留。
  for (const name of unknown) {
    out = out.replace(new RegExp(`${escape(name)}[、和及与或]?(?=[^，,。；;]*?等[^，,。；;]{0,10}?(?:中成药|成药|制剂|药物|药品|补品))`, "gu"), "");
  }
  // 连词也可能留在前面（「服用人参口服液或归脾丸等中成药」去掉两个药名后剩「服用或等」，第三十八轮甲方标准病历2）。
  out = out.replace(/(服用|服|吃|用|如)[、和及与或]*等(?=[^，,。；;]{0,10}?(?:中成药|成药|制剂|药物|药品|补品))/gu, "$1")
    // 举例的药名去掉后「同类」没有了所指（「不要再服养心定悸口服液等同类中成药」，留出例 S018）：说成功效相近的。
    .replace(/(服用|服|吃|用)同类(?:的)?(?=中成药|成药|制剂|药物|药品)/gu, "$1功效相近的");
  const rest = unknown.filter((name) => out.includes(name));
  if (rest.length === 0) return out;
  return withoutTimingClauses(out, (clause) => rest.some((name) => clause.includes(name)));
}

const NOT_MEDICATION_FOOD_NAMES: readonly string[] = (drugConditionCautionsJson as { notMedicationFoods?: { foods?: string[] } }).notMedicationFoods?.foods || [];
/** 「请把…连同药盒带去就医」「正在服用的…」这类药物清单里去掉食物与自制食疗（词表见 western-drug-condition-cautions.source.json notMedicationFoods）。 */
export function withoutFoodsInMedicationList(line: string): string {
  if (!/连同药盒|带去就医|正在(?:服用|使用|用)的/u.test(line)) return line;
  let out = line;
  for (const food of NOT_MEDICATION_FOOD_NAMES) {
    out = out.split(`${food}、`).join("").split(`、${food}`).join("");
  }
  return out;
}

/**
 * 只剩条件、没有处理办法的残句（构词式闭集）：整条只是一个「（服药期间）如/若…（出现X）」小句；或「方中X等…之品」之后只接「请告知医生」，
 * 没说要告知什么（原句的后半被删掉了）。
 */
export function isDanglingPrecaution(line: string): boolean {
  const text = String(line || "").trim();
  if (/^(?:服药期间|用药期间|服药后)?[，,]?(?:如|若|如果|一旦)(?:出现|有|见|发生)?[^，,。；;]{1,24}[。.]?$/u.test(text) &&
    !/请|立即|及时|就医|就诊|复诊|停|告知|告诉|咨询|减量|观察|注意|避免|不要|勿|须|需|应/u.test(text)) return true;
  return /^方中[^，,。；;]{1,30}(?:之品|等药|药物)?[，,]\s*(?:请|须|需)?(?:先)?(?:告知|告诉)(?:医生|医师)[。.]?$/u.test(text);
}

/**
 * 同一页说同一件事的两条只留一条（第四十六轮）：两条的二字词（不算点到的药名、药味名），较短一条有七成以上在较长一条里，
 * 且较短一条点到的药名、药味都在较长一条里时，留点到药名更多的那条，一样多时留先出现的（规则补的排在最前）。
 * 点了不同药名、药味的两条（「方中附子有毒…」「方中细辛有毒…」）不并。
 */
export function withoutNearDuplicatePrecautions(lines: readonly unknown[], names: readonly string[]): unknown[] {
  const entityNames = [...new Set(names.map((name) => String(name || "").trim()).flatMap((name) => [name, patentMedicineBaseName(name)]).filter((name) => name.length >= 2))]
    .sort((left, right) => right.length - left.length);
  const entitiesOf = (line: string) => entityNames.filter((name) => line.includes(name));
  const bigramsOf = (line: string) => {
    let text = line;
    for (const name of entityNames) text = text.split(name).join("|");
    const chars = text.replace(/[^\u4e00-\u9fff|]/gu, "");
    const set = new Set<string>();
    for (let index = 0; index + 2 <= chars.length; index += 1) {
      const pair = chars.slice(index, index + 2);
      if (!pair.includes("|")) set.add(pair);
    }
    return set;
  };
  const kept: Array<{ value: unknown; line?: string; entities?: string[]; bigrams?: Set<string> }> = [];
  for (const value of lines) {
    if (typeof value !== "string") { kept.push({ value }); continue; }
    const entities = entitiesOf(value);
    const bigrams = bigramsOf(value);
    const twin = kept.findIndex((other) => {
      if (!other.line || !other.bigrams || !other.entities || bigrams.size < 4 || other.bigrams.size < 4) return false;
      const [short, long, shortEntities, longEntities] = bigrams.size <= other.bigrams.size
        ? [bigrams, other.bigrams, entities, other.entities] : [other.bigrams, bigrams, other.entities, entities];
      const shared = [...short].filter((pair) => long.has(pair)).length;
      const covers = (inner: string[], outer: string[]) => inner.every((name) => outer.some((other) => other.includes(name) || name.includes(other)));
      // 较短一条的每个字都在较长一条里：只差说法，不差内容（「服药期间如出现皮疹…」「…出现腹泻…」差一个症状，不并）。
      const [shortLine, longLine] = bigrams.size <= other.bigrams.size ? [value, other.line] : [other.line, value];
      const strip = (line: string) => entityNames.reduce((text, name) => text.split(name).join(""), line).replace(/[^\u4e00-\u9fff]/gu, "");
      const longChars = new Set(strip(longLine));
      const sameContent = [...strip(shortLine)].every((char) => longChars.has(char));
      return sameContent && shared / short.size >= 0.8 && (covers(shortEntities, longEntities) || covers(longEntities, shortEntities));
    });
    if (twin < 0) { kept.push({ value, line: value, entities, bigrams }); continue; }
    if (entities.length > (kept[twin].entities || []).length) kept[twin] = { value, line: value, entities, bigrams };
  }
  return kept.map((item) => item.value);
}

/** 顿号并列的药名里，同一味药（同名或同一基原的另一炮制品，sameDrugDifferentProcessing）紧挨着写了两遍：去掉后一个。纯函数，供测试。 */
export function withoutSameDrugRepeatsInLists(text: string): string {
  let out = String(text || "");
  const herbBefore = (at: number) => {
    for (let length = 5; length >= 2; length -= 1) {
      const name = out.slice(Math.max(0, at - length), at);
      if (name.length === length && isKnownTcmHerbName(name)) return name;
    }
    return "";
  };
  const herbAfter = (at: number) => {
    for (let length = 5; length >= 2; length -= 1) {
      const name = out.slice(at, at + length);
      if (name.length === length && isKnownTcmHerbName(name) && !/[\u4e00-\u9fff]/u.test(out.charAt(at + length) || "") ) return name;
      if (name.length === length && isKnownTcmHerbName(name) && /[、以为与和及等共]/u.test(out.charAt(at + length))) return name;
    }
    return "";
  };
  for (let at = out.indexOf("、"); at >= 0; at = out.indexOf("、", at + 1)) {
    const left = herbBefore(at);
    const right = left ? herbAfter(at + 1) : "";
    if (left && right && (left === right || sameDrugDifferentProcessing(left, right))) {
      out = `${out.slice(0, at)}${out.slice(at + 1 + right.length)}`;
      at -= 1;
    }
  }
  return out;
}

/** 哺乳期用药的那一句（说到哺乳，且是请告知医生、慎用禁用、回乳这类话）。 */
const LACTATION_MEDICATION_ADVICE = /哺乳(?=[\s\S]*(?:告知|告诉|咨询|医生|慎用|禁用|忌用|回乳))|(?:告知|告诉|咨询|医生|慎用|禁用|忌用|回乳)[\s\S]*哺乳/u;

/** 只剩一句指回前文的话（「煎药时请按此处理。」「请照此操作。」）：前文被删后没有所指。构词式闭集。 */
const ANAPHORIC_INSTRUCTION = /^(?:煎药时|煎煮时|服药时|服用时)?(?:请)?(?:按此|照此|按上述|照上述|如上)(?:处理|操作|执行|煎煮|煎|服用|服)?[。.；;，,]?$/u;
/** 没有主语、说的却是某味药的炮制或煎法（「须经炮制并按医嘱服用，不可自行加量或久服。」，主语那一小句被删后剩下的，M 集 MTCMB-59）。 */
const SUBJECTLESS_HERB_HANDLING = /^(?:须|需|应|宜)(?:经|先)?(?:炮制|先煎|后下|包煎|另煎|烊化|久煎|打碎|捣碎)/u;

/** 只陈述「方中有某某等药」、没有任何提示的残句：方中之后只有药名（顿号分隔，药名都认得）。 */
function isPrecautionStub(line: string): boolean {
  if (ANAPHORIC_INSTRUCTION.test(line) || SUBJECTLESS_HERB_HANDLING.test(line)) return true;
  const listed = line.match(/^方中(?:有|含|所用)?([\u4e00-\u9fff、]{2,40}?)(?:等)?(?:药|药物|药味|之品)?[。.]?$/u)?.[1];
  return Boolean(listed) && listed!.split("、").every((name) => name.length >= 2 && isKnownTcmHerbName(name));
}

/**
 * 行动受限的患者：站立屈膝或久行的功法改坐式，并写明扶物、家人陪同。已经按受限写了的（坐位、扶、陪同、床旁、卧位）不动。
 */
export function exerciseForMobilityLimitation(exercise: string, limitation: string): string {
  if (/坐位|坐式|坐着|扶|陪同|床旁|卧位|床上/u.test(exercise)) return exercise;
  const adapted = exercise.replace(/(?<!坐式)八段锦/gu, "坐式八段锦").replace(/(?<!坐式)太极拳/gu, "坐式太极拳");
  return `${adapted.replace(/[。；;，,\s]+$/u, "")}。病历记录${limitation}，以上活动请在家人陪同下扶物或坐位进行，量力而行，防止跌倒。`;
}

/** 用法缩写（有限闭集）→ 中文；「1#」→「1片」。80 岁以下的「高龄」改「年长」。 */
const DOSING_ABBREVIATIONS: ReadonlyArray<[RegExp, string]> = [
  [/(?<![A-Za-z])q\.?o\.?d\.?(?![A-Za-z])/giu, "隔日1次"],
  [/(?<![A-Za-z])q\.?d\.?(?![A-Za-z])/giu, "每日1次"],
  [/(?<![A-Za-z])b\.?i\.?d\.?(?![A-Za-z])/giu, "每日2次"],
  [/(?<![A-Za-z])t\.?i\.?d\.?(?![A-Za-z])/giu, "每日3次"],
  [/(?<![A-Za-z])q\.?i\.?d\.?(?![A-Za-z])/giu, "每日4次"],
  [/(?<![A-Za-z])q\.?n\.?(?![A-Za-z])/giu, "每晚1次"],
  [/(?<![A-Za-z])p\.?r\.?n\.?(?![A-Za-z])/giu, "必要时"],
  [/(\d+(?:\.\d+)?)\s*#/gu, "$1片"],
  // 药物类别的英文缩写（闭集；验收主集 M-TCM-SD-480964 注意事项写「ARB」被判不合格）。
  [/(?<![A-Za-z])ARBs?(?![A-Za-z])(?:类(?:降压药|抑酸药|止痛药|药物|药)?)?/gu, "沙坦类降压药"],
  [/(?<![A-Za-z])ACEIs?(?![A-Za-z])(?:类(?:降压药|抑酸药|止痛药|药物|药)?)?/gu, "普利类降压药"],
  [/(?<![A-Za-z])CCBs?(?![A-Za-z])(?:类(?:降压药|抑酸药|止痛药|药物|药)?)?/gu, "地平类降压药"],
  [/(?<![A-Za-z])PPIs?(?![A-Za-z])(?:类(?:降压药|抑酸药|止痛药|药物|药)?)?/gu, "拉唑类抑酸药"],
  [/(?<![A-Za-z])NSAIDs?(?![A-Za-z])(?:类(?:降压药|抑酸药|止痛药|药物|药)?)?/gu, "非甾体抗炎止痛药"],
];
function withPatientFacingDosingWords(line: string, ageYears: number | null | undefined): string {
  let out = line;
  for (const [pattern, replacement] of DOSING_ABBREVIATIONS) out = out.replace(pattern, replacement);
  if (typeof ageYears === "number" && ageYears < 80) out = out.replace(/高龄(?:患者|者|老人)?/gu, (match) => match === "高龄" ? "年长" : "年长者");
  return out;
}

type Json = Record<string, unknown>;

function record(value: unknown): Json | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Json : undefined;
}

function records(value: unknown): Json[] {
  return Array.isArray(value) ? value.map(record).filter((item): item is Json => Boolean(item)) : [];
}

const OBJECT = "([^，,。；;：:（）()\\n]{1,60}?)";

/** 净化器与鉴别归一写出的系统句式 → 临床写法。顺序有意义：长句式在前。 */
const SYNTHETIC_PHRASES: ReadonlyArray<[RegExp, string]> = [
  // 模型写进推理说明的「置信度」是评估用语，医生读不出意思（第三十四轮扫描 33 处）。
  [/[，,]?并降低置信度/g, ""],
  [/故置信度(?:较)?低/g, "故尚不能确定"],
  [/故置信度(?:中等|一般)/g, "故尚需核实"],
  [/置信度(?:较)?低/g, "把握不大"],
  [/置信度(?:中等|一般)/g, "尚需核实"],
  [new RegExp(`病历尚未确认${OBJECT}是否已排除[；;，,]\\s*病历已记录该表现存在[，,]\\s*请医生核对后再采纳`, "g"), "有$1"],
  [new RegExp(`病历已记录否认${OBJECT}[，,]\\s*[^，,。；;\\n]{1,30}?的一般情况需医生核实`, "g"), "否认$1"],
  // 前一句之外的同一句式（「否认新发言语不清，言语不清的一般情况需医生核实」——「病历已记录」已被别的步骤去掉，或模型照抄了这句）：
  // 「X的一般情况需医生核实」是净化器给医生的内部提示，不是临床写法；否认那半句已经说清，后半句去掉（第四十五轮复核 m18、C061、rt-295488）。
  [/[，,；;]\s*[^，,。；;\n]{1,30}?的一般情况需医生核实/g, ""],
  [/病历已记录[，,；;]\s*/g, ""],
  [new RegExp(`病历已记录本次${OBJECT}未见明显异常[；;，,]\\s*是否复查由医生结合病情判断`, "g"), "本次$1未见明显异常"],
  // 对象里可以自带括注（「口腔专科检查（牙髓活力、叩诊等）」），这一式的结尾是固定句，按到它为止取对象。
  [/病历未记录([^，,。；;：:\n]{1,60}?)(?:记录)?[（(]需问诊核实后方可用于排除[）)]/g, "未诉$1"],
  [new RegExp(`病历(?:中)?尚未确认${OBJECT}是否存在`, "g"), "未诉$1"],
  // 同一句式少了「是否存在」（第六十五轮 real P005 鉴别行「病历尚未确认咯血、潮热、盗汗、消瘦，但咳嗽为肺痨表现」）。
  // 「病历尚未确认是否妊娠」这类问句式不改（改成「未诉是否…」不通）。对象里有查体、检查一类（R075「发热、肺部体征及病原学资料」）
  // 不是患者诉说的事，写「尚未记录」。
  [new RegExp(`病历(?:中)?尚未确认(?!是否|有无)(?=[^，,。；;\\n]*(?:体征|查体|检查|资料|化验|影像|结果|病原|指标))${OBJECT}(?=[，,。；;]|$)`, "g"), "尚未记录$1"],
  [new RegExp(`病历(?:中)?尚未确认(?!是否|有无)${OBJECT}(?=[，,。；;]|$)`, "g"), "未诉$1"],
  [new RegExp(`${OBJECT}是否存在尚未(?:确认|核实)`, "g"), "未诉$1"],
  [new RegExp(`病历已记录否认${OBJECT}(?=[，,。；;）)\\n]|$)`, "g"), "否认$1"],
  [new RegExp(`病历已记录${OBJECT}阳性`, "g"), "有$1"],
  [new RegExp(`病历已记录${OBJECT}阴性`, "g"), "无$1"],
  // 档位用语「症状层」漏进写给医生的话（2026-10-19 留出集 S074「热郁轻重暂按症状层把握」）：换成临床说法。
  [/(?:暂)?按症状层(?:面)?(?:把握|考虑|判断|处理)/g, "暂按现有症状判断"],
  // 「病历已记录无胸痛」：后面本来就是一句通顺的否定，去掉前缀即可。
  [/病历已记录(?=无|未见|未诉|不伴|否认)/g, ""],
  // 「病历已记录关节无明显红肿发热」：部位在前、否定在后，同样去掉前缀。
  [/病历已记录(?=[^，,。；;：:\n]{1,8}(?:无|未见|未诉|不伴))/g, ""],
  // 证候、病位、病性把握度说明里的校验用语（「可逐字回溯」「已按有界建议展示」「标记为已解决」，2026-10-22 外部复核读接口时看到）：
  // 服务端固定句，有限闭集（diagnosis-visible-summary 的 resolutionReason 写法），换成临床说法。
  [/证型“([^”]{1,30})”仅有0条可逐字回溯的本例依据，尚未达到稳定结论所需证据/g, "证型“$1”尚缺直接的病历依据，尚需进一步明确"],
  [/病位“([^”]{1,30})”仅有0条互相独立且可逐字回溯的本例依据/g, "病位“$1”尚缺直接的病历依据"],
  [/证型“([^”]{1,30})”仅有(\d+)条可逐字回溯的本例依据，尚未达到稳定结论所需证据/g, "证型“$1”尚待复诊进一步核实"],
  [/病位“([^”]{1,30})”仅有(\d+)条互相独立且可逐字回溯的本例依据/g, "病位“$1”尚待复诊进一步核实"],
  [/病性“([^”]{1,30})”缺少可逐字回溯的本例依据，暂不能标记为已解决/g, "病性“$1”尚缺直接的病历依据"],
  [/寒热病性目前缺少两个以上相互独立的证据维度，已按有界建议展示/g, "寒热属性尚待核实"],
  [/病位归纳目前只有单一证据维度支持，已按有界建议展示/g, "病位尚待复诊进一步核实"],
  [/当前证型可逐字回溯的本例依据仍有限，按有界建议展示/g, "当前证型的病历依据仍有限，尚需进一步明确"],
  [/现有资料尚不足以完成相近证型的稳定鉴别，当前证型按有界建议展示/g, "现有资料尚不足以与相近证型稳定区分，尚需进一步明确"],
  [/当前缺少可逐字回溯且具有鉴别力的西医诊断依据，西医部分仅作症状性工作判断/g, "当前缺少有鉴别力的西医诊断依据，西医诊断暂按症状判断"],
  [/[，,]?\s*(?:已)?按有界建议展示/g, "，尚需进一步明确"],
  [/可逐字回溯的本例依据/g, "病历依据"],
  [/当前工作证候/g, "当前证候"],
  // 「复评」是甲方点名的流程用语（8/20 C 类、10.12 工程用语）；模型写在鉴别「下一步检查」里的「复评意识、体温」换成临床写法
  //（第二十八轮甲方 100 例接口形状 C033）。
  [/复评/g, "再次评估"],
  // 「目前无服务器红旗提示」：辨证提示词曾写「承接服务器红旗」，模型照抄进红旗处置一句（10/14–10/29 留存的辨证、开方结果里 830 处，
  // 2026-10-29 甲方病例）。提示词已改，已生成的与模型偶尔仍写的换成临床说法。
  // 只认「服务器/服务端」：「呼吸系统红旗」「神经系统红旗」说的是器官系统，不换（2026-10-29 回放 1,808 份留存结果时抓到）。
  [/(?:服务器|服务端)(?:的)?红旗(?:提示)?/g, "急危重征象"],
  // 「目前无脓毒症等红旗」（2026-11-14 第四十五轮甲方复测 rt-137472，红旗处置一句）：说本例没有的那几项时「红旗」换成临床说法。
  [/((?:目前|暂|尚)?(?:无|未见|没有)[^，,。；;]{0,12}等)红旗(?:征象|表现)?/g, "$1危急征象"],
  // 「按已锁定病机与治法辨证组方」：提示词给模型的无成方时的写法，交付时换成临床说法（第四十五轮甲方复测 3 份）。
  [/按已锁定病机与治法辨证组方/g, "按本例病机与治法自拟组方"],
  // 「暂按眩晕综合征作症状层面工作诊断」（2026-10-29 甲方实测，西医依据）：提示词曾写「事实模式→工作判断」，档位用语与「工作诊断」
  // 进了写给医生的诊断依据。换成门诊病历的「初步诊断」。
  // 「…的工作判断」保留「的」（回放：「痰湿蕴肺的工作判断可成立」）。
  [/(?:(?:症状层面|症状层|症状级|症状性)的?)?工作(诊断|判断)/g, "初步$1"],
  // 「暂以症状层面诊断」「故取症状层面诊断」「暂只能停留在症状层面」（2026-10-29 本机实测与 3,025 份留存结果回放，西医依据）：
  // 档位用语，换成「症状诊断」；辨证把握度说明里的「证候仅达症状层」换成「症状」。
  [/(?:症状层面|症状层)的?(诊断|判断)/g, "症状$1"],
  [/症状层面(?=[，,。；;）)]|$)/g, "症状诊断"],
  [/症状层(?=[，,。；;）)]|$)/g, "症状"],
];

/**
 * 「完整度未达C级：以下结论基于现有信息形成，属有界建议；…正式采纳前请医生核对未知项。」是服务端对信息覆盖有限的
 * 结果统一加的标注（diagnosis-visible-summary.applyM03DecisionSpecificityPolicy），甲方测评第一条点名的工程术语。
 * 它被写进待查依据、证候把握度说明和不确定项三处；交付时整句去掉，原字段里模型自己写的内容保留。
 */
const BOUNDED_ADVICE_NOTE = /完整度未达C级[:：][^。\n]*。(?:\s*)/g;
/** 其余几句服务端批注（都是固定句，有限闭集）：病机栏的提示、把握度说明里的校验状态、推荐方向里的锁定说明。 */
const SERVER_NOTES: readonly RegExp[] = [
  /[（(]服务端提示[:：][^）)]*[）)]/g,
  /本次结构化辨证结果未通过服务端完整性校验[。；;，,]?\s*/g,
  /[（(](?:按已签名证候反查受控目录锁定|原选另含未通过受控目录核验的方)[^）)]*[）)]/g,
];

/**
 * 红旗病例辨证结论的边界句（diagnosis-visible-summary 写进证候把握度说明、待核实项与红旗处置三处）。甲方 11/14 澄清病机数据按接口原文核对，
 * 「并记录排除或处置依据」「风险解除前本方不能正式采纳」是讲系统流程的话（第四十四轮回看 9 份）。交付时换成临床写法，锚点「急危重风险未排除」不变。
 * 固定句、有限闭集。
 */
const RED_FLAG_BOUNDARY_WORDING: ReadonlyArray<readonly [RegExp, string]> = [
  [/急危重风险未排除[:：]以下辨证、病机与治法结论供医生参考，请先完成急诊或转诊评估并记录排除或处置依据；(?:风险解除前本方不能正式采纳|本次不显示具体用量，正式采纳须在风险处置之后)。/gu, "急危重风险未排除，请先完成急诊或转诊评估；以下辨证供医生参考。"],
  [/急危重风险未排除[:：]请优先完成急诊或转诊评估并记录排除或处置依据；以下辨证与治法结论供医生参考，正式采纳(?:与具体用量)?须在风险处置之后。/gu, "急危重风险未排除，请优先完成急诊或转诊评估；以下辨证与治法供医生参考。"],
  [/本次辨证、病机与治法结论供医生参考；正式采纳(?:与具体用量)?需先完成上述事项。/gu, "辨证与治法待急诊评估后再确认。"],
  // 必采项（management.mustCollect）里的那一条。
  [/^完成急危重风险评估并记录排除或处置依据$/gu, "完成急诊或转诊评估，排除急危重情况"],
];

/**
 * 待核实项的理由开头把项目原样再说一遍（「急危重风险尚未排除——急危重风险未排除，请先完成急诊或转诊评估…」「缺X——缺X，Y待定」）：
 * 理由去掉重复的那一段；去完为空时写「尚待核实」（2026-11-14 第四十五轮，甲方 100 例 40 份）。比较时忽略「尚」「已」与标点。
 */
export function withoutReasonEchoingItem(pathogenesis: Json | undefined): void {
  if (!pathogenesis || !Array.isArray(pathogenesis.uncertainties)) return;
  const core = (value: string) => value.normalize("NFKC").replace(/[尚已仍\s，,；;。：:——\-]/gu, "");
  pathogenesis.uncertainties = records(pathogenesis.uncertainties).map((row) => {
    const item = typeof row.item === "string" ? row.item.trim() : "";
    const reason = typeof row.reason === "string" ? row.reason.trim() : "";
    if (!item || !reason) return row;
    const itemCore = core(item);
    if (itemCore.length < 4) return row;
    const clauses = reason.split(/(?<=[，,；;。：:])/u);
    let consumed = 0, at = 0;
    while (at < clauses.length && consumed < itemCore.length) {
      consumed += core(clauses[at]).length;
      at += 1;
    }
    if (core(clauses.slice(0, at).join("")) !== itemCore) return row;
    const rest = clauses.slice(at).join("").replace(/^[，,；;。\s]+/u, "").trim();
    return { ...row, reason: rest || "尚待核实" };
  });
}

/** 中成药/西药一行的定位（受控四值）对应的与汤剂关系说明。 */
const MEDICINE_POSITIONING_RELATIONSHIP: Readonly<Record<string, string>> = {
  联合治疗: "可与本方汤剂同期服用，两者间隔约1小时",
  替代方案: "不便煎服汤剂时可替代本方汤剂，不与汤剂同服",
  短期对症: "症状明显时短期服用，症状缓解即停",
  需医生评估: "是否与本方汤剂同用由医生评估",
};

/** 外用药（软膏、搽剂、外用油、含漱、滴眼滴鼻）的同一四值：不说「服用」，也不套口服的间隔（第四十六轮逐字复核：丹皮酚软膏「症状明显时短期服用」、生发油「同期服用，两者间隔约1小时」）。 */
const MEDICINE_POSITIONING_RELATIONSHIP_EXTERNAL: Readonly<Record<string, string>> = {
  联合治疗: "外用，可与本方汤剂同期使用，不必与汤剂错开时间",
  替代方案: "外用药，不能代替内服汤剂；是否单用由医生评估",
  短期对症: "症状明显时短期外用，症状缓解即停",
  需医生评估: "外用，是否与本方汤剂同用由医生评估",
};
/** 这一行是外用药：说明书用法写外用、外涂、含漱、滴、喷、塞、贴、熏洗，或剂型是外用剂型（软膏、搽剂…）。栓剂按说明书用法判。 */
export function medicineRowIsExternal(name: string, route: string): boolean {
  const usage = String(route || "");
  if (/口服|内服|吞服|冲服|含服|嚼服/u.test(usage)) return false;
  return /外用|外涂|外搽|外敷|涂|搽|敷|含漱|漱口|滴眼|滴鼻|滴耳|点眼|喷|贴|塞|熏|洗/u.test(usage) || skinTopicalMedication(name, usage);
}

/** 定稿去药说明的开头（m04-modification-safety、m04-salvage 写出）；其后紧跟一条逐味提示「药名（毒性：…」「药名（…慎用/禁用）」而没有分隔号的位置。 */
const CASE_REMOVAL_NOTE_HEAD = "按本例情况已去除：";
const CASE_REMOVAL_THEN_HERB_NOTE = /(按本例情况已去除：[^。]*?）)\s*(?=[\u4e00-\u9fff]{1,8}（(?:毒性：|[^（）]{2,40}(?:慎用|禁用)）))/u;

/** 慎用栏里整句只讲孕期、哺乳期的小句（「姜半夏孕期、哺乳期慎用」）。逐味尾段（「药名（人群慎用）」）不在这里处理。 */
const PREGNANCY_CLAUSE = /孕期|妊娠|孕妇|哺乳/u;
const OTHER_POPULATION_IN_CLAUSE = /出血|抗凝|抗血小板|肝|肾|儿童|小儿|老年|高龄|过敏|心|糖尿病|血压|月经|体虚/u;
export function withoutPregnancyOnlyClauses(text: string): string {
  const parts = String(text || "").split(/([；;。])/u);
  const kept: string[] = [];
  for (let at = 0; at < parts.length; at += 2) {
    const clause = parts[at];
    const separator = parts[at + 1] || "";
    const dropped = PREGNANCY_CLAUSE.test(clause) && !/（[^）]*）/u.test(clause) && !OTHER_POPULATION_IN_CLAUSE.test(clause.replace(new RegExp(PREGNANCY_CLAUSE.source, "gu"), ""));
    if (!dropped) { kept.push(clause + separator); continue; }
    // 去掉的是句末小句时，把前一小句的分号换成句号。
    if (separator === "。" && kept.length > 0) kept[kept.length - 1] = kept[kept.length - 1].replace(/[；;]$/u, "。");
  }
  return kept.join("").replace(/^[；;。\s]+/u, "").trim();
}

/** 说明书注意事项里的疗程句（「服药2周症状无缓解，应去医院就诊」）：作这一行的使用边界。没有时返回空串。 */
export function labelCourseBoundary(riskNote: string): string {
  // 说明书注意事项的条目编号有「5、」「5.」也有「5 」（R054「5 服药3天症状无缓解」带着编号交付）：编号一律不进这一句。
  const sentence = String(riskNote || "").split(/[。；;]|\d+[、.．]/u)
    .map((item) => item.trim().replace(/^\d{1,2}\s+(?=[\u4e00-\u9fff])/u, ""))
    .find((item) => /(?:服药|用药)\s*(?:\d+|[一二两三四五六七八九十])\s*(?:天|日|周|个月)[^，,]*?(?:无|未)(?:明显)?(?:缓解|改善|好转)/u.test(item));
  return sentence ? `${sentence.replace(/[，,]\s*$/u, "")}。` : "";
}

/** 同一张药品卡并排显示完整注意事项时，只省略已经逐句刊出的疗程提示。 */
export function separateCourseNoteForDisplay(usageBoundary: string, displayedRiskNote: string): string {
  const course = usageBoundary.trim();
  const sentences = displayedRiskNote.split(/(?<=[。！？])/u);
  return sentences.some(sentence => sentence.trim() === course) ? "" : course;
}

/** 把系统句式换成临床写法；没有命中时原样返回（逐字节不变）。 */
export function clinicalWordingForSyntheticPhrases(value: string): string {
  return observeTextRewrite({ ...DELIVERY_REWRITE_RULES.surface, ruleId: "surface.syntheticPhrases" }, value, () => {
  value = value.replaceAll("阳虚阴盛阴阳实据", "支持阳虚阴盛的四诊表现").replaceAll("经方短名单无方证相合者", "所查经方与本例方证不合");
  if (/记录排除或处置依据|正式采纳(?:与具体用量)?需先完成上述事项/u.test(value)) {
    for (const [pattern, replacement] of RED_FLAG_BOUNDARY_WORDING) value = value.replace(pattern, replacement);
  }
  if (!/病历(?:中)?(?:尚未确认|已记录|未记录)|是否存在尚未|完整度未达C级|服务端|服务器|受控目录|症状层|可逐字回溯|有界建议|工作证候|工作诊断|工作判断|复评|置信度|等红旗|已锁定病机|一般情况需医生核实/.test(value)) return value;
  let text = value.replace(BOUNDED_ADVICE_NOTE, "");
  for (const note of SERVER_NOTES) text = text.replace(note, "");
  text = text.trim();
  for (const [pattern, replacement] of SYNTHETIC_PHRASES) text = text.replace(pattern, replacement);
  return text
    .replace(/未诉([^，,。；;\n]{1,40}?)(?<![未的])记录(?=[，,。；;）)\n]|$)/g, "未诉$1")
    // 「未诉咯血；未诉消瘦；未诉咳嗽」并成一句（2026-10-19 Claude 评审 H/D 集多例连串碎句）。
    .replace(/(未诉[^，,。；;\n]{1,40})[，,；;]\s*未诉/g, "$1、")
    .replace(/(未诉[^，,。；;\n]{1,40})[，,；;]\s*未诉/g, "$1、")
    .replace(/[，,]{2,}/g, "，");
  });
}

/** 这些键的值是机器取值或逐字引用，不做措辞替换。 */
const VERBATIM_KEYS = new Set([
  "schemaVersion", "stage", "contractSignature", "contractSignatureVersion", "clinicalReview", "terminologyMappings",
  "evidenceId", "evidenceFingerprint", "sourceRef", "sourceRefs", "sourceQuote", "patientFact", "syndromeEvidence",
  "primarySyndromeBasis", "citation", "excerpt", "coding", "classicEvidence", "pointProvenance", "protocolSource",
]);

/**
 * 交付前的读通检查（2026-11-14 第四十五轮，甲方 100 例逐字复核：约 70 条「文字加工痕迹」——前面各步改写、删句叠出来的读不通的写法）。
 * 只认几种确定无误的形态，每种只做最小的删改：
 *  · 「未诉未诉」叠字；两个标点相连（「；；」「，。」「。。」「、、」）；空括号；
 *  · 自拟方方义里方名都被换成「本方」后的小句（「参照本方与本方之意」「参照本方滋阴润肺…之意」）：整小句去掉；
 *  · 「教材行」这种讲内部数据的词换成「教材证型」。
 * 只用于给医生和患者看的文字；VERBATIM_KEYS（病历原文摘录、编码、签名）不动。没有命中时逐字节不变。
 */
/**
 * 紧挨着重复的同一小句只留一个（第四十六轮复核：「未发现感染灶，未发现感染灶，未发现感染灶」「病历记录心电图：窦性心律，」连写三遍，
 * 都是前面几步各替换一次留下的）。小句至少 3 个汉字，句首、句尾、混用逗号/分号也收口；顿号列举不动。
 */
function withoutAdjacentRepeatedClauses(value: string): string {
  let out = value;
  for (;;) {
    const next = out.replace(/(^|[，,；;。])([^，,；;。、\n]*[\u4e00-\u9fff][^，,；;。、\n]*?)([，,；;])\s*\2(?=[，,；;。]|$)/gu, (whole, lead: string, clause: string) =>
      (clause.match(/[\u4e00-\u9fff]/gu) || []).length >= 3 ? `${lead}${clause}` : whole);
    if (next === out) return out;
    out = next;
  }
}

// 「推之未诉固定」「按之未诉疼痛」：查体动作后面接「未诉」读不通——推之、按之是医生查体所见，不是患者自诉；病历没有这项查体时这一项本就没有依据
//（第四十六轮复核 C069，模型照提示「病历没记录的写未诉」写出、服务端改写也曾写出）。这一项（顿号之间）去掉。构词守卫。
const EXAM_ACTION_NOT_REPORTED = /(?:^|[、，,])(?:[^、，,。；;]{0,8})(?:推|按|触|压|叩|扪)之未诉[^、，,。；;]{1,8}(?=[、，,。；;]|$)/gu;
export function readabilityCleaned(input: string): string {
  return observeTextRewrite({ ...DELIVERY_REWRITE_RULES.surface, ruleId: "surface.readability" }, input, () => {
  // 「考虑X待查可能」「符合X待查」（病名带待查后依据里照写，第四十六轮终审 C083、C037、C038）：读不通，写「考虑X可能」。
  const repeated = withoutAdjacentRepeatedClauses(input)
    .replace(/考虑([\u4e00-\u9fff]{2,20}?)待[查排](?:的)?可能/gu, "考虑$1可能")
    .replace(/(?:符合|支持)([\u4e00-\u9fff]{2,20}?)待[查排](?:的?(?:表现|诊断|特点))?/gu, "考虑$1可能");
  const value = EXAM_ACTION_NOT_REPORTED.test(repeated)
    ? repeated.replace(EXAM_ACTION_NOT_REPORTED, (match) => (/^[，,]/u.test(match) ? match[0] : "")).replace(/^[、，,]+/u, "").replace(/([，,；;。])、/gu, "$1")
    : repeated;
  EXAM_ACTION_NOT_REPORTED.lastIndex = 0;
  if (!/未诉未诉|[；;，,。、]{2}|[（(]\s*[）)]|参照本方|本方(?:与|合)本方|教材行|(?:与|(?<![不失调温平中缓柔冲])和|及|或)、/u.test(value)) return value;
  return value
    .replace(/未诉(?:未诉)+/gu, "未诉")
    // 删掉一项后「与、连及项背的外感头痛」（第四十九轮甲方病历3）：连词后的顿号去掉。
    // 以「和」收尾的词（不和、失和、调和、温和、平和、中和、缓和、柔和、冲和）后的顿号是病机分隔，不是连词残段：此前只给 M04
    // 继承的成文排除了「失/不」，M03 自己的依据照删，写出「胃气不和和降失司」（第八十一轮止血，2026-12-12 正式机）。现两处同一判据。
    .replace(/(与|(?<![不失调温平中缓柔冲])和|及|或)、/gu, "$1")
    .replace(/[（(]\s*[）)]/gu, "")
    .replace(/(^|[。；;，,])[^。；;，,]*?(?:参照本方|本方(?:与|合)本方)[^。；;，,]*(?:[，,][^。；;，,]*?之意)?[，,]?/gu, "$1")
    .replace(/教材行/gu, "教材证型")
    // 删句后留下的「。，」（第四十六轮复核 C052「故属风寒束表证。，本例脉浮」）。
    .replace(/。[，,；;]+/gu, "。")
    .replace(/；{2,}|;{2,}/gu, "；")
    .replace(/，{2,}|,{2,}/gu, "，")
    .replace(/、{2,}/gu, "、")
    .replace(/([，,；;。])、/gu, "$1")
    .replace(/[，,；;]+(?=[。])/gu, "")
    .replace(/。{2,}/gu, "。")
    .replace(/^[，,；;。、\s]+/u, "");
  });
}

/**
 * 依据、病机段末尾残留的半截句（第四十九轮 r49e 甲方复测 rt-923584：「…以下按常规辨证处理。发热一症归」）：最后一个句号之后、
 * 不带句末标点且不到 8 个汉字的残段去掉。只作用于这几段长文，短字段（病名、证名）不动。
 */
// 只作用于两段依据：总体病机常写成不带句号的几个病机短语，删末一短语会与签名的 M03 不一致（M04 pathogenesis_drift）。
const PROSE_FRAGMENT_KEYS = new Set(["tcmDiagnosticRationale", "tcmDiseaseRationale"]);
export function withoutTrailingFragment(text: string): string {
  // 整段不以句末标点收尾、最后一小句只是一个裸表现（不到 7 个汉字、不带「为/属/故/示」这类结论词）：去掉这一小句，句号收尾
  //（第四十九轮 r49f 甲方病历3：「…食欲下降、大便稀溏为脾运不健、气血生化乏源；小便清长」）。
  const trimmed = text.trim();
  if (trimmed && !/[。！？!?）)」”]$/u.test(trimmed)) {
    const cut = Math.max(trimmed.lastIndexOf("；"), trimmed.lastIndexOf(";"));
    const last = cut >= 0 ? trimmed.slice(cut + 1) : "";
    if (cut > 0 && (last.match(/[\u4e00-\u9fff]/gu) || []).length < 7 && !/为|属|故|示|提示|乃|系|致|所|在|见|主|因|则/u.test(last)) {
      return `${trimmed.slice(0, cut).replace(/[，,；;、\s]+$/u, "")}。`;
    }
  }
  const at = text.lastIndexOf("。");
  if (at < 0 || at === text.length - 1) return text;
  const tail = text.slice(at + 1);
  if (/[。！？!?；;）)」”]$/u.test(tail.trim())) return text;
  return (tail.match(/[\u4e00-\u9fff]/gu) || []).length < 8 ? text.slice(0, at + 1) : text;
}

function rewordDeep(value: unknown, key = ""): unknown {
  if (VERBATIM_KEYS.has(key)) return value;
  if (typeof value === "string") {
    const rationale = PROSE_FRAGMENT_KEYS.has(key);
    const displayValue = value
      .replace(/\[(?:日期已泛化|精确时间已泛化|已脱敏|姓名已脱敏)\]/gu, "");
    const cleaned = readabilityCleaned(clinicalWordingForSyntheticPhrases(displayValue));
    return rationale ? withoutTrailingFragment(cleaned) : cleaned;
  }
  if (Array.isArray(value)) return value.map((item) => rewordDeep(item, key));
  const object = record(value);
  if (!object) return value;
  for (const [childKey, child] of Object.entries(object)) object[childKey] = rewordDeep(child, childKey);
  return object;
}

const CAUSE_UNKNOWN_SUFFIX = /(?:[，,]\s*(?:病因待查|病因待鉴别|病因未明|病因不明)|[（(]\s*(?:病因待查|待查|待因|症状性|症状|病因待鉴别|病因不明)\s*[）)]|待因)$/u;
const PLACEHOLDER_WESTERN_NAME = /^(?:当前未形成可复核的西医工作诊断|症状性(?:诊断|问题)[，,]\s*病因待(?:临床)?鉴别)$/;

/**
 * 交付的西医诊断名：一个规范病名，不带括号说明，不带「，病因待查」。
 * 症状层面的工作诊断（ICD-10 R 章，或名称本身以「症状」收尾）写成「X待查」；点了名的病种只留病名本身
 *（「功能性消化不良，病因待查」自相矛盾：既已定病，又说病因待查）。
 */
/**
 * 不带「加减」的单方名，处方是不是原方：组成身份与**原方组成表**里这首方（方名+出处）的药味逐味相同。
 * 带后缀、合方、自拟方、或表里没有这首方的返回 undefined（不判，也就不写「原方」）。
 *
 * 只读原方组成表（第四十二轮，根因一）：此前比的是受治理目录的组成，查不到再用教材行的组成——目录里 545 条是深圳调剂标准
 *（人参养荣汤被改成含枸杞子、首乌藤而无肉桂），教材行的组成是「常用药」（柴胡葛根汤教材十一味，《外科正宗》原方十味），
 * 处方照抄了它们就被判成「原方」。
 *  · 原方药味表里的生姜、大枣本方没列仍算原方（用法里另有一句说明）；原方煎服法里的药引本方列不列都算；
 *  · 本方多出原方药味、药引里都没有的药不算原方（荆防败毒散原书无生姜、薄荷，处方列了就不是原方）；
 *  · 原方正药因管制、安全等原因未列时，处方属于加减；法定替代（犀角用水牛角）仍按原方组成核对。
 */
export function candidateIsOriginalFormula(name: string, herbs: readonly Record<string, unknown>[], context: OriginalFormulaContext = {}): boolean | undefined {
  const trimmed = String(name || "").trim();
  if (!trimmed || /(?:加减|化裁|加味)$/u.test(trimmed) || /合/u.test(trimmed) || SELF_COMPOSED_NAME.test(trimmed) || trimmed === "自拟方") return undefined;
  const entry = originalFormulaFor(trimmed, context);
  if (!entry) return undefined;
  const isAdjunct = (herb: string) => ["生姜", "大枣"].some((adjunct) => originalHerbMatches(adjunct, herb));
  const present = [...new Set(herbs.map((herb) => String(herb.name || "").trim()).filter(Boolean))];
  const base = entry.herbs.map((item) => item.herb);
  // 正文组成，以及原书自注、通行本的异文（各算一种原方写法）。
  const readings = [base, ...(entry.alternates || []).map((alternate) => [...base.filter((herb) => !alternate.remove.includes(herb)), ...alternate.add])];
  if (base.filter((herb) => !isAdjunct(herb)).length === 0) return undefined;
  // 生熟不同的是两味药（原方干地黄、处方熟地黄，第四十六轮 new45 n38 金匮肾气丸）：组成身份把二者都记作地黄，这里按写法再分一次。
  if (originalFormMismatch(entry, present)) return false;
  return readings.some((reading) => {
    const required = reading.filter((herb) => !isAdjunct(herb));
    if (!required.every((herb) => present.some((name) => originalHerbSatisfiedBy(herb, name)))) return false;
    return present.every((name) => [...reading, ...entry.guides].some((herb) => originalHerbSatisfiedBy(herb, name)));
  });
}

type OriginalFormDistinctions = {
  forms: ReadonlyArray<{ herb: string; groups: ReadonlyArray<{ form: string; originalNames: string[]; prescriptionNames: string[] }> }>;
  parts: ReadonlyArray<{ herb: string; originalNames: string[]; phrase: string; prescriptionNames: string[] }>;
  preparationPhrases: Record<string, string>;
  preparationEquivalents: Record<string, string[]>;
  preparationsNotNoted: string[];
  decoctionGuideHerbs: string[];
  guideMethodPatterns: Record<string, string>;
  actionChangingPreparations: string[];
  stirFryDisclosureDosageForms: string[];
  specificationPrefixes: Record<string, string[]>;
};
const ORIGINAL_FORMS = originalFormDistinctions as unknown as OriginalFormDistinctions;
/** 教材写明另有功用的炮制规格（《中药学》用法句、《中药炮制学》炮制品）：饮片名 → 炮制前缀。 */
const TEXTBOOK_PROCESSING_PREFIXES = (() => {
  const out = new Map<string, Set<string>>();
  const add = (herb: string, prefix: string) => { if (herb && prefix) out.set(herb, new Set([...(out.get(herb) || []), prefix])); };
  for (const entry of (purposeProcessingTable as { herbs?: Array<{ herb: string; forms?: Array<{ prefix?: string }> }> }).herbs || []) {
    for (const form of entry.forms || []) add(entry.herb, String(form.prefix || ""));
  }
  for (const rule of (processingFormsTable as { rules?: Array<{ herb: string; form: string }> }).rules || []) {
    add(rule.herb, rule.form.endsWith(rule.herb) ? rule.form.slice(0, -rule.herb.length) : "");
  }
  return out;
})();
const bareHerbName = (name: string) => String(name || "").replace(/[（(][^）)]*[）)]/gu, "").trim();

/** 原方写明生或熟、处方写的是另一种（tcm-formula-original-form-distinctions.source.json 的 forms）。原书只写「地黄」的不判。 */
function originalFormMismatch(entry: OriginalFormula, present: readonly string[]): boolean {
  for (const rule of ORIGINAL_FORMS.forms) {
    for (const item of entry.herbs) {
      if (!originalHerbMatches(rule.herb, item.herb)) continue;
      const originalGroup = rule.groups.find((group) => group.originalNames.includes(bareHerbName(item.written)));
      if (!originalGroup) continue;
      const used = present.filter((name) => originalHerbMatches(rule.herb, name)).map(bareHerbName);
      const usedGroups = new Set(used.map((name) => rule.groups.find((group) => group.prescriptionNames.includes(withoutPreparationPrefix(name)) || group.prescriptionNames.includes(name))?.form).filter(Boolean));
      if (usedGroups.size > 0 && !usedGroups.has(originalGroup.form)) return true;
    }
  }
  return false;
}

/**
 * 药味与原方相同时，原方写明而本方没有照用的几项（第四十六轮逐字复核：「本方用X原方」只核了药味）：
 *  · 原文炮制（凉血地黄汤黄芩、槐角、地榆、荆芥炒黑，八正散大黄面裹煨）：处方药名与炮制栏都没有这一法；
 *  · 原文的药用部位（凉血地黄汤用归尾）：处方写全当归；
 *  · 煎服法里的药引（八正散灯心、银翘散鲜苇根汤煎、参苓白术散枣汤调下）：处方没有列。
 * 返回「黄芩、槐角炒炭」「大黄煨用」「以灯心草为引」这样的短语；没有差别时为空。剂量比例不核（原书多为散剂、丸剂用量）。
 */
/** originalFormulaDeliveryNotes 里「本方用了原书没写的炮制」一项的开头；方义括注按它与「原方…本方未照用」分开写。 */
export const ORIGINAL_PREPARATION_CHANGE_LEAD = "原方作";

export function originalFormulaDeliveryNotes(name: string, herbs: readonly Record<string, unknown>[], context: OriginalFormulaContext = {}, methodText = ""): string[] {
  const trimmed = String(name || "").trim();
  if (!trimmed || /(?:加减|化裁|加味)$/u.test(trimmed) || /合/u.test(trimmed)) return [];
  const entry = originalFormulaFor(trimmed, context);
  if (!entry) return [];
  const rows = herbs.map((herb) => ({ name: bareHerbName(String(herb.name || "")), processing: String(herb.processing || "") })).filter((row) => row.name);
  const byPhrase = new Map<string, string[]>();
  const add = (phrase: string, herb: string) => byPhrase.set(phrase, [...(byPhrase.get(phrase) || []), herb]);
  // 原书没写炮制、本方用了炮制品：这是本方的改动，不是「原方…本方未照用」（第四十八轮配对复核：「原方白术改用土炒白术，本方未照用」读不通）。
  const changedWritten: string[] = [];
  const changedUsed: string[] = [];
  for (const item of entry.herbs) {
    const row = rows.find((candidate) => originalHerbMatches(item.herb, candidate.name));
    if (!row) continue;
    const part = ORIGINAL_FORMS.parts.find((rule) => originalHerbMatches(rule.herb, item.herb) && rule.originalNames.includes(bareHerbName(item.written)));
    if (part && !part.prescriptionNames.includes(row.name)) add(part.phrase, "");
    const preparation = item.preparation || "";
    if (!preparation && row.name !== withoutPreparationPrefix(row.name)) {
      changedWritten.push(item.written);
      changedUsed.push(row.name);
    }
    const phrase = ORIGINAL_FORMS.preparationPhrases[preparation];
    if (!preparation || !phrase || (ORIGINAL_FORMS.preparationsNotNoted.includes(preparation) && !item.deliver)) continue;
    // 只写随方交付的、改变药性的、今有这一规格的（数据文件 preparationScopeBasis）：丸散制备时的焙炒（右归丸枸杞微炒）不写。
    const base = withoutPreparationPrefix(item.herb);
    const specification = (ORIGINAL_FORMS.specificationPrefixes[preparation] || []).some((prefix) => TEXTBOOK_PROCESSING_PREFIXES.get(base)?.has(prefix));
    if (!item.deliver && !ORIGINAL_FORMS.actionChangingPreparations.includes(preparation) && !specification && !(preparation === "炒" && ORIGINAL_FORMS.stirFryDisclosureDosageForms.some((suffix) => entry.name.endsWith(suffix)))) continue;
    const markers = ORIGINAL_FORMS.preparationEquivalents[preparation] || [preparation];
    if (markers.some((marker) => row.name.includes(marker) || row.processing.includes(marker))) continue;
    add(phrase, withoutPreparationPrefix(item.herb));
  }
  const notes = [...byPhrase.entries()].map(([phrase, names]) => {
    const listed = [...new Set(names.filter(Boolean))];
    return listed.length > 0 ? `${listed.join("、")}${phrase}` : phrase;
  });
  const present = rows.map((row) => row.name);
  // 用法里写到了一部分药引时，这里把原书药引写全（胃苓汤《世医得效方》紫苏、乌梅：只写紫苏，读者以为与用法里的乌梅矛盾）；全写到了就不再提。
  const guides = entry.guides.filter((guide) => !present.some((herb) => originalHerbMatches(guide, herb)));
  // 「原方以清茶调服」说明历史服法，当前水煎剂并未沿用散剂茶调。
  if (guides.some((guide) => !guideWrittenInMethod(guide, methodText)) ||
      guides.includes("茶叶") && methodText.includes("原方以清茶调服")) notes.push(`以${guides.join("、")}为引`);
  if (changedWritten.length > 0) notes.push(`${ORIGINAL_PREPARATION_CHANGE_LEAD}${changedWritten.join("、")}，本方用${changedUsed.join("、")}`);
  return notes;
}

function guideWrittenInMethod(herb: string, method: string): boolean {
  const pattern = ORIGINAL_FORMS.guideMethodPatterns[herb];
  return pattern ? new RegExp(pattern, "u").test(method) : method.includes(herb);
}

const SAME_SOURCE_HERB_GROUPS = (sameSourceHerbs as { groups: ReadonlyArray<{ herbs: string[] }> }).groups;

/**
 * 原方有生姜、大枣（药味表里列的，或煎服法里作引的）而本方没有列：写进用法的一句（重复调用不再追加，由调用处判断）。
 * 只读原方组成表（第四十二轮）：此前把受治理目录组成、《方剂学》方解、original-text 表三处按方名并起来，书不同也并
 *（人参养荣汤的《局方》药引被接在深圳标准的组成后面）。表里没有这首方时不写。
 */
export function omittedGuideHerbNote(name: unknown, herbs: readonly Record<string, unknown>[], context: OriginalFormulaContext = {}, analysis = "", methodText = ""): string | undefined {
  const trimmed = String(name || "").trim().replace(/(?:加减|化裁|加味)$/u, "");
  if (!trimmed || /合/u.test(trimmed) || SELF_COMPOSED_NAME.test(trimmed) || trimmed === "自拟方") return undefined;
  const entry = originalFormulaFor(trimmed, context);
  if (!entry) return undefined;
  // 方义明说去掉的药引不再在用法里劝加（第四十三轮 new40 m08：方义「去原方药引生姜、大枣」，用法又写「原方以生姜、大枣为引，煎时可酌加」）。
  const removed = herbsNamedAsRemoved(analysis);
  const present = herbs.map((herb) => String(herb.name || "").trim()).filter(Boolean);
  const listed = [...entry.herbs.map((item) => item.herb), ...entry.guides];
  // 方里已有同源的干姜时不再提生姜（黄芪建中汤：生姜刚因与干姜同源去掉，用法里又说「可酌加」就自相矛盾）。
  const sameSourcePresent = (herb: string) => SAME_SOURCE_HERB_GROUPS.some((group) => group.herbs.includes(herb) && group.herbs.some((other) => other !== herb && present.some((name) => originalHerbMatches(other, name))));
  // 用法里已经写到的药引不再提（「…加生姜三片」「姜枣为引」「灯心为引」）。
  const inMethod = (herb: string) => guideWrittenInMethod(herb, methodText);
  // 姜枣以外只写煎药时可以随手加入的药引（ORIGINAL_FORMS.decoctionGuideHerbs）；与生姜、大枣同一味的写法（煨姜）由上面两项代表，不重复。
  const historicalTea = entry.guides.includes("茶叶") && !present.some((herb) => originalHerbMatches("茶叶", herb)) && !inMethod("茶叶");
  const otherGuides = entry.guides.filter((guide) => ORIGINAL_FORMS.decoctionGuideHerbs.includes(guide) &&
    !["生姜", "大枣"].some((adjunct) => originalHerbMatches(adjunct, guide)));
  const guideNames = ["生姜", "大枣", ...otherGuides].map((herb) => entry.guides.find((guide) => originalHerbMatches(guide, herb)) || herb);
  const omitted = [...new Set(guideNames)].filter((herb) =>
    listed.some((name) => originalHerbMatches(herb, name)) && !present.some((name) => originalHerbMatches(herb, name)) && !sameSourcePresent(herb)
    && !removed.some((name) => originalHerbMatches(herb, name)) && !inMethod(herb));
  const advice = omitted.length > 0 ? `原方以${omitted.join("、")}为引，煎时可酌加` : "";
  return [advice, historicalTea ? "原方以清茶调服" : ""].filter(Boolean).join("；") || undefined;
}

/**
 * 方义里「去X、Y」点名去掉的药（换药「去X易Y」「去X而以Y」不算去）。对象到「而/并/加/增」或小句末为止，
 * 与 withoutFalseNamedRemovalClaims 同一读法。
 */
export function herbsNamedAsRemoved(analysis: string): string[] {
  const out: string[] = [];
  for (const clause of String(analysis || "").split(/[，,。；;]/u)) {
    const body = clause.replace(/^\s*(?:并|且|再)?/u, "");
    if (!/^(?:去|去掉|删去|减去)/u.test(body) || /[易改换代]|而以/u.test(body)) continue;
    const claim = body.match(/^(?:去|去掉|删去|减去)(?:原方中?|其)?([^，,。；;]{1,16}?)(?=、?(?:而|并|加|增)|$)/u);
    for (const mention of formulaAnalysisHerbMentions(claim?.[1] || "")) if (mention.token) out.push(mention.token);
  }
  return [...new Set(out)];
}

/**
 * 交付给调用方的西医诊断依据/**
 * 交付给调用方的西医诊断依据（10.26 甲方测评「西医诊断无依据」）：模型写的 clinicalRationale，一句话，
 * 放进 primary.supportingFacts 唯一的一项。只做去空白与长度上限，不改写内容；没有就不放。
 */
export function deliveredWesternBasis(western: unknown): string | undefined {
  const rationale = record(record(western)?.primary)?.clinicalRationale ?? record(western)?.clinicalRationale;
  if (typeof rationale !== "string") return undefined;
  // 紧挨着的两个小句一字不差的只留一个（生产 10/27–11/02 产后头痛一例连续 6 次「否认突发最剧烈头痛；否认突发最剧烈头痛」）。
  const text = withoutRepeatedAdjacentClause(rationale.replace(/\s+/g, " ").trim());
  if (!text) return undefined;
  return text.length > 300 ? `${text.slice(0, 299)}…` : text;
}

/** 查体断言净化器的替换句（diagnosis-safety）。诊断依据里整个小句去掉（tidiedWesternBasis），鉴别要点里移到建议检查栏。 */
const EXAM_PLACEHOLDER = "本次病历未记录([^，,。；;]{1,24})结果，需现场补充";
const EXAM_PLACEHOLDER_CLAUSE = new RegExp(`[，,；;]?${EXAM_PLACEHOLDER}`, "gu");
const EXAM_PLACEHOLDER_WITH_LEAD = new RegExp(`(^|[，,；;。])([^，,。；;]{0,24}?)${EXAM_PLACEHOLDER}`, "gu");
/** 占位句前面只剩标签、主语或连词（「查体鉴别：」「本例」「但」）的，随占位句一起去掉。 */
const EXAM_PLACEHOLDER_EMPTY_LEAD = /^(?:[^：:]{0,8}[：:])?(?:本例|该?患者|目前|[但而且然现])*$/u;

/**
 * 西医鉴别要点里的「本次病历未记录肺部听诊结果，需现场补充」是系统口吻（第一一四轮：甲方真实流量 461 份里 53 份）：模型写了病历没有的查体所见，
 * 净化器换成这一句。去掉这一小句，查体项目记进建议检查；要点里只有这一句时照留，不留空栏。
 */
function moveExamPlaceholderToNextCheck(item: Json): void {
  if (typeof item.distinguishingPoints !== "string") return;
  const exams: string[] = [];
  const rest = item.distinguishingPoints.replace(EXAM_PLACEHOLDER_WITH_LEAD, (_clause, mark: string, lead: string, exam: string) => {
    exams.push(...exam.split("、"));
    return EXAM_PLACEHOLDER_EMPTY_LEAD.test(lead) ? "" : `${mark}${lead.replace(/[但而且然]$/u, "")}`;
  }).replace(/^[，,；;。\s]+/u, "");
  if (exams.length === 0 || rest.replace(/[^\u4e00-\u9fff]/gu, "").length < 6) return;
  item.distinguishingPoints = rest;
  const planned = typeof item.nextCheck === "string" ? item.nextCheck.trim().replace(/[。；;，,]$/u, "") : "";
  const missing = exams.filter((exam) => !planned.includes(exam));
  if (missing.length) item.nextCheck = [planned, missing.join("、")].filter(Boolean).join("；");
}

/**
 * 西医诊断依据一句话里由服务端造成的、读着别扭的几类写法（第五十九轮，r1077 百例阅卷西医 47 处欠妥里的服务端部分）：
 *  · 「乏力待查诊断尚未确立」「口干待查目前诊断未确立」「腹泻待查尚未确诊」：带着「待查」的病名被代进句子里，改写成「乏力的病因尚未明确」。
 *  · 「胸闷待查考虑冠心病、心律失常可能」：去掉代进去的「X待查」。
 *  · 「本次病历未记录心脏听诊结果，需现场补充」：查体断言净化器的替换句，放在诊断依据里是系统口吻，整个小句去掉。
 *  · 舌象、脉象（「舌红苔腻、脉弦滑」）不是西医诊断依据，去掉这几项；「舌下含服」「脉搏」「脉压」这类不是舌脉描述的不动。
 *  · 只剩「但现有资料尚不足以确定具体病因，因此暂不采用更具体的病因标签」半句（前半句里的病历否定词被净化掉，R095）：
 *    换成临床说法，句首只剩这半句时前面补上主诉。
 * 只删改这几类闭集写法，不新增病历里没有的事实。幂等。
 */
const TONGUE_PULSE_BASIS_ITEM = /^(?:舌(?:质|体|色|象|苔|淡|红|暗|紫|绛|胖|瘦|边|尖|嫩|干|有[齿瘀裂]|少[苔津]|无苔)[\u4e00-\u9fff]{0,12}|苔[\u4e00-\u9fff]{1,8}|脉(?:象)?[弦细滑数沉浮缓涩濡紧迟洪弱虚实结代促微芤革散伏长短大小略稍偏而有无力]{1,8})$/u;
const SYMPTOM_NAME_PENDING_CLAUSE = /[以按写用]症状名?(?:称|诊断)?待查/u;
export function tidiedWesternBasis(basis: string, recordText?: string): string {
  let text = basis
    .replace(EXAM_PLACEHOLDER_CLAUSE, "")
    .replace(/([\u4e00-\u9fff]{2,14}?)待查(?:目前|现)?(?:的)?诊断(?:尚)?未(?:能)?确立/gu, "$1的病因尚未明确")
    .replace(/([\u4e00-\u9fff]{2,14}?)待查尚未确诊/gu, "$1的病因尚未明确")
    .replace(/[\u4e00-\u9fff]{2,14}?待查(?=考虑[^，,。；;]{2,40}可能)/gu, "")
    .replace(/但?现有资料尚不足以确定具体病因，因此暂不采用更具体的病因标签/gu, "具体病因尚待进一步检查明确")
    // 成人的依据里不写儿科专用病名（甲方 10.26 病历5：78 岁写「反复上呼吸道感染」；病名已改成「反复感冒待查」，依据句里仍带着原名）。
    .replace(/反复(?:上)?呼吸道感染/gu, (whole) => {
      const age = /患者年龄\s*[:：]\s*(\d+(?:\.\d+)?)\s*岁/u.exec(recordText || "");
      return age && Number(age[1]) >= 18 ? "反复感冒" : whole;
    });
  const parts = text.split(/([，,；;。])/u);
  const kept: string[] = [];
  for (let at = 0; at < parts.length; at += 2) {
    const clause = parts[at];
    const separator = parts[at + 1] || "";
    if (!clause.trim()) { if (separator === "。" && kept.length) kept.push(separator); continue; }
    // 「故暂以症状名待查」「暂只能以症状名待查」：讲的是系统怎么命名，不是诊断依据，整分句删掉，不在句内删词。
    if (SYMPTOM_NAME_PENDING_CLAUSE.test(clause)) { if (separator === "。" && kept.length) kept.push(separator); continue; }
    const items = clause.split("、");
    const remaining = items.filter((item) => !TONGUE_PULSE_BASIS_ITEM.test(item.trim()));
    if (remaining.length === 0) { if (separator === "。" && kept.length) kept.push(separator); continue; }
    kept.push(remaining.join("、") + separator);
  }
  text = kept.join("").replace(/([，,；;])[，,；;]+/gu, "$1").replace(/[，,；;]+。/gu, "。").replace(/。{2,}/gu, "。").replace(/^[，,；;。\s]+|[，,；;\s]+$/gu, "").trim();
  if (/^具体病因尚待进一步检查明确/u.test(text)) {
    const complaint = chiefComplaintFromRecord(recordText).replace(/[。.\s]+$/u, "");
    if (complaint) text = `以${complaint}就诊，${text}`;
  }
  return text;
}

/**
 * 方义里紧挨着重复的一句：与上一句相同，或就是上一句的最后一小句（开头改写成「本方以X为基础，加A、B、C。」之后，
 * 模型原来的「加A、B、C。」还在；第六十二轮 d008）。只比整句，四个字以上。
 */
export function withoutRepeatedAnalysisSentence(text: string): string {
  const out: string[] = [];
  for (const part of text.split(/(?<=。)/u)) {
    const clean = part.replace(/。$/u, "").trim();
    const previous = out.length > 0 ? out[out.length - 1].replace(/。$/u, "").trim() : "";
    if (clean.length >= 4 && previous && (previous === clean || previous.endsWith(`，${clean}`) || previous.endsWith(`,${clean}`))) continue;
    out.push(part);
  }
  return out.join("");
}

/** 症状依据栏里只有交付面放的那一句诊断依据（开方阶段读回时据此判定「没有病历事实」）。 */
export function isDeliveredWesternBasisOnly(supportingFacts: readonly unknown[], western: unknown): boolean {
  const basis = deliveredWesternBasis(western);
  return Boolean(basis) && supportingFacts.length === 1 && typeof supportingFacts[0] === "string" && supportingFacts[0].trim() === basis;
}

/** 分句收在判断词上、判断的内容已经不在了（闭集：提示、表明、说明、属、故、为；两到十二字）。 */
const DANGLING_PREDICATE_CLAUSE = /(^|[，,；;。])[^，,；;。（）()]{0,10}(?:提示|表明|说明|故|属|为)(?=[，,；;。]|$)/gu;
/** 紧挨着的两个小句一字不差（检查结果的说明照录病历整句后，模型原来的后半句还在：C040「但携带本周化验单…；但携带本周化验单…」）。 */
function withoutRepeatedAdjacentClause(text: string): string {
  const parts = text.split(/([，,；;。])/u);
  const out: string[] = [];
  for (let at = 0; at < parts.length; at += 2) {
    const clause = parts[at].trim();
    if (clause.length >= 4 && out.length >= 2 && out[out.length - 2].trim() === clause) { out[out.length - 1] = parts[at + 1] || out[out.length - 1]; continue; }
    out.push(parts[at]);
    if (at + 1 < parts.length) out.push(parts[at + 1]);
  }
  return out.join("");
}

export function withoutDanglingPredicateClauses(text: string): string {
  const next = withoutRepeatedAdjacentClause(text.replace(DANGLING_PREDICATE_CLAUSE, (match, lead: string) => (lead === "。" ? "。" : "")))
    // 删掉一个顿号项之后留下的「热毒偏盛、。」（第三十五轮 C006）。
    .replace(/、(?=[。；;，,]|$)/gu, "");
  if (next === text) return text;
  const cleaned = next.replace(/^[，,；;。\s]+/u, "").replace(/[，,；;]+(?=。|$)/gu, "").replace(/([，,；;、])[，,；;、]+/gu, "$1");
  return closeDanglingTerminalPunctuation(cleaned);
}

export function deliveredWesternDiagnosisName(name: unknown, coding?: unknown): string {
  const label = typeof name === "string" ? name.trim() : "";
  if (!label || PLACEHOLDER_WESTERN_NAME.test(label)) return label;
  const causeUnknown = CAUSE_UNKNOWN_SUFFIX.test(label);
  let core = label.replace(CAUSE_UNKNOWN_SUFFIX, "").trim();
  // 括号里的部位、分期、累及范围等说明不进诊断名；ICD 名称自带的括号（如「高血压病（原发性）」）很少，统一去掉。
  core = core.replace(/[（(][^（）()]{0,60}[）)]/g, "").replace(/[，,；;、\s]+$/g, "").trim();
  if (!core) return label;
  const code = typeof record(coding)?.code === "string" ? String(record(coding)!.code) : "";
  const symptomLevel = /^R/i.test(code) || /症状$/.test(core);
  // 「乏力症状」是服务端规范症状级诊断时写的（normalizeDiagnoseConfidenceAndLabels）：模型原本写「乏力待查」也会经它变成这样，
  // 交付时不能只去掉「症状」两字留下裸症状（第三十五轮 A15、A09：主诊断只写「乏力」「咳嗽咳痰」；甲方口径是症状层面写「X待查」）。
  const namedSymptom = /症状$/.test(core);
  core = core.replace(/症状$/, "");
  // 「心悸症状待查」「咳嗽症状待查」（第五十九轮 r1077 百例 5 份）：模型把「症状」和「待查」都写上了，门诊写法是「心悸待查」。
  if (/待查$/.test(core)) return core.replace(/(?<=[\u4e00-\u9fff]{2})症状(?=待查$)/u, "");
  return (causeUnknown && symptomLevel) || namedSymptom ? `${core}待查` : core;
}

/**
 * 贫血分度按病历里的血红蛋白读数重算（2026-10-21 第十二轮；留出例 S032：Hb 92 g/L 交付为「中度贫血」）。
 * 国内成人分度（《内科学》）：Hb >90 g/L 轻度、61–90 中度、31–60 重度、≤30 极重度；6 月龄以上儿童沿用同一分度。
 * WHO 2011 把 80–109 g/L 记为中度，国内医生按国内分度判，交付按国内分度写。
 * 只在：病名写了分度、病历里能读到本次的 Hb、所有读数落在同一档、且都低于 130 g/L（不贫血的病例不在这里改病名）时改写；
 * 妊娠（另有分度）、6 月龄以下（新生儿另有标准）不改；「既往/曾/最低/以前…」后面的读数不收。冻结规则允许的数值阈值。
 */
const HEMOGLOBIN_READING = /(?:血红蛋白|血色素|HGB|Hb(?!A1c))\s*(?:[(（]\s*(?:HGB|Hb)\s*[)）])?\s*[:：]?\s*(?:为|是|约)?\s*(\d+(?:\.\d+)?)\s*(g\s*\/\s*d[lL]|g\s*\/\s*L|克\s*\/\s*升)?/gu;
const HEMOGLOBIN_HISTORY_CUE = /(?:既往|曾|最低|以前|之前|去年|年前|月前|入院时|治疗前)[^，,。；;]{0,8}$/u;
const ANEMIA_GRADE_WORD = /(极重度|重度|中度|轻度)(?=[^，,。；;（）()]{0,10}贫血)/u;
export function hemoglobinReadingsGramsPerLitre(recordText: string): number[] {
  const values: number[] = [];
  for (const match of recordText.normalize("NFKC").matchAll(HEMOGLOBIN_READING)) {
    const at = match.index ?? 0;
    if (HEMOGLOBIN_HISTORY_CUE.test(recordText.normalize("NFKC").slice(Math.max(0, at - 12), at))) continue;
    const raw = Number(match[1]);
    const unit = (match[2] || "").replace(/\s/g, "");
    const value = /d[lL]$/.test(unit) ? raw * 10 : raw;
    // 不带单位的小读数可能是 g/dL（「Hb 9.2」），不猜。
    if (!unit && raw < 25) continue;
    if (value > 0 && value < 250) values.push(value);
  }
  return values;
}
export function anemiaGradeForHemoglobin(gramsPerLitre: number): string {
  if (gramsPerLitre > 90) return "轻度";
  if (gramsPerLitre > 60) return "中度";
  if (gramsPerLitre > 30) return "重度";
  return "极重度";
}
/** 病历当前 Hb 读数对应的唯一分度。不判（返回 undefined）：妊娠或可疑妊娠、半岁以下、没有读数、有 ≥130 的读数、读数分属不同分度。 */
export function recordAnemiaGrade(recordText: string | undefined, ageYears: number | null | undefined): string | undefined {
  if (!recordText) return undefined;
  if (ageYears != null && ageYears < 0.5) return undefined;
  const pregnancy = assessPregnancyState(recordText).status;
  if (pregnancy === "positive" || pregnancy === "possible") return undefined;
  const readings = hemoglobinReadingsGramsPerLitre(recordText);
  if (readings.length === 0 || readings.some((value) => value >= 130)) return undefined;
  const grades = new Set(readings.map(anemiaGradeForHemoglobin));
  return grades.size === 1 ? [...grades][0] : undefined;
}
// 假设或预防的说法（「若进展为重度贫血」「避免发展成中度贫血」）说的不是本例现在的分度，不改。
const HYPOTHETICAL_ANEMIA_GRADE_CUE = /(?:若|如|如果|一旦|进展|发展|演变|转为|加重为|避免|防止|警惕|以免)[^，,。；;]{0,6}$/u;
/** 一段文字里说本例贫血分度的地方，按给定分度改写。 */
export function regradedAnemiaText(text: string, grade: string): string {
  return text.replace(new RegExp(ANEMIA_GRADE_WORD.source, "gu"), (word: string, _group: string, offset: number) =>
    HYPOTHETICAL_ANEMIA_GRADE_CUE.test(text.slice(Math.max(0, offset - 10), offset)) ? word : grade);
}
export function regradedAnemiaName(name: string, recordText: string | undefined, ageYears: number | null | undefined): string {
  if (typeof name !== "string" || !ANEMIA_GRADE_WORD.test(name)) return name;
  const grade = recordAnemiaGrade(recordText, ageYears);
  return grade ? regradedAnemiaText(name, grade) : name;
}
/** 交付载荷里所有文字的贫血分度与病历 Hb 对齐（2026-10-21 留出 S032：病名改成轻度后，编码显示、西医推理、鉴别要点、红旗处置里仍写「中度贫血」）。 */
// 逐字引自病历的条目（医生自己写了「中度贫血」时的依据引文）不改，否则引文与原文对不上。
function regradeAnemiaEverywhere(value: unknown, grade: string, recordText: string): unknown {
  if (typeof value === "string") {
    return ANEMIA_GRADE_WORD.test(value) && !recordText.includes(value.trim()) ? regradedAnemiaText(value, grade) : value;
  }
  if (Array.isArray(value)) return value.map((item) => regradeAnemiaEverywhere(item, grade, recordText));
  if (value && typeof value === "object") {
    const object = value as Record<string, unknown>;
    for (const key of Object.keys(object)) object[key] = regradeAnemiaEverywhere(object[key], grade, recordText);
    return object;
  }
  return value;
}

/**
 * 慢性肾脏病分期按病历当前的 eGFR 读数重算（2026-11-15 第四十六轮，逐字复核 new45 n40：eGFR 17 写成「CKD5期」）。
 * KDIGO 2012（国内《慢性肾脏病筛查诊断及防治指南》同）：G1 ≥90、G2 60–89、G3a 45–59、G3b 30–44、G4 15–29、G5 <15 mL/(min·1.73m²)。
 * 只在：能读到本次 eGFR、所有读数落在同一期、病历没有写透析（5D 期另算）、2 岁以上时改写；「既往/曾/最低…」后面的读数不收。
 * 只改「慢性肾脏病N期」「CKD N期」里的数字；写了 3a/3b 而读数在 3 期内的不动，未分 a/b 的 3 期也不补。冻结规则允许的数值阈值。
 */
const EGFR_READING = /(?:eGFR|估算肾小球滤过率|肾小球滤过率|GFR)\s*(?:[(（][^)）]{0,20}[)）])?\s*[:：]?\s*(?:为|约|是)?\s*(\d+(?:\.\d+)?)/giu;
export function recordCkdStage(recordText: string | undefined, ageYears: number | null | undefined): string | undefined {
  if (!recordText) return undefined;
  if (ageYears != null && ageYears < 2) return undefined;
  const text = recordText.normalize("NFKC");
  if (/透析/u.test(text)) return undefined;
  const stages = new Set<string>();
  for (const match of text.matchAll(EGFR_READING)) {
    const at = match.index ?? 0;
    if (HEMOGLOBIN_HISTORY_CUE.test(text.slice(Math.max(0, at - 12), at))) continue;
    const value = Number(match[1]);
    if (!Number.isFinite(value) || value <= 0 || value > 200) continue;
    stages.add(value >= 90 ? "1" : value >= 60 ? "2" : value >= 30 ? "3" : value >= 15 ? "4" : "5");
  }
  return stages.size === 1 ? [...stages][0] : undefined;
}
const CKD_STAGE_TEXT = /(慢性肾脏病|CKD)\s*(G)?\s*([1-5一二三四五])\s*([abAB])?\s*期/gu;
const CHINESE_STAGE: Readonly<Record<string, string>> = { 一: "1", 二: "2", 三: "3", 四: "4", 五: "5" };
/** 一段文字里说本例慢性肾脏病分期的地方按给定分期改写（假设、预防的说法不改，与贫血分度同一口径）。 */
export function regradedCkdStageText(text: string, stage: string): string {
  return text.replace(CKD_STAGE_TEXT, (whole: string, name: string, g: string | undefined, digit: string, sub: string | undefined, offset: number) => {
    const written = CHINESE_STAGE[digit] || digit;
    if (written === stage || HYPOTHETICAL_ANEMIA_GRADE_CUE.test(text.slice(Math.max(0, offset - 10), offset))) return whole;
    // 讲分期标准的句子（「eGFR 17，尚未达到慢性肾脏病5期eGFR<15的标准」）说的是那一期的界值，不是本例分期：不改
    //（第四十六轮复核 n40：改成「尚未达到慢性肾脏病4期eGFR<15的标准」）。前面是「达到/未达/进入/进展为」或后面紧跟界值比较的不改。
    if (/(?:达到|未达|未到|进入|进展为|进展至)[^，,。；;]{0,4}$/u.test(text.slice(Math.max(0, offset - 8), offset)) ||
      /^[^，,。；;]{0,4}?(?:\(|（)?(?:eGFR|GFR)?\s*[<＜≤≥>＞]/u.test(text.slice(offset + whole.length, offset + whole.length + 12))) return whole;
    return `${name}${g || ""}${stage}期`;
  });
}
function regradeCkdEverywhere(value: unknown, stage: string, recordText: string): unknown {
  if (typeof value === "string") {
    return new RegExp(CKD_STAGE_TEXT.source, "u").test(value) && !recordText.includes(value.trim()) ? regradedCkdStageText(value, stage) : value;
  }
  if (Array.isArray(value)) return value.map((item) => regradeCkdEverywhere(item, stage, recordText));
  if (value && typeof value === "object") {
    const object = value as Record<string, unknown>;
    for (const key of Object.keys(object)) if (!VERBATIM_KEYS.has(key)) object[key] = regradeCkdEverywhere(object[key], stage, recordText);
    return object;
  }
  return value;
}

/** 西医鉴别名同样只留名称本身。 */
function deliveredDifferentialName(name: unknown): unknown {
  if (typeof name !== "string") return name;
  const core = name.replace(CAUSE_UNKNOWN_SUFFIX, "").replace(/[（(][^（）()]{0,60}[）)]/g, "").trim();
  return core || name;
}

/** 参照方在处方里至少有它三分之一的药才算真的参照了它（按名录里最接近的一版组成算）。 */
const REFERENCE_FORMULA_MIN_COVERAGE = 1 / 3;
/**
 * 自拟方点到的参考方（开头「本方为自拟方，参照X化裁」「…以X与Y之意化裁」「本方取X之意」，或句中「实寓X之义」），处方里一张都没有实际的药时
 * 不提它：方名承载药不在，或组成对不上三分之一（桑叶、沙参、麦冬、甘草却写「参照四君子汤化裁」）。模型自己写明「本方参照X化裁，因…去…」的不动。
 */
function withoutAbsentReferenceFormula(analysis: string, herbNames: readonly string[]): string {
  const onlyAbsentFormulas = (clause: string) => {
    const names = identifyKnownFormulaNames(clause);
    return names.length > 0 && names.every((name) => formulaNameIdentityHerbsMissing(name, herbNames).length > 0 ||
      (formulaNameCatalogCoverage(name, herbNames) ?? 1) < REFERENCE_FORMULA_MIN_COVERAGE);
  };
  return analysis
    .replace(/^本方(?:为自拟方，|(?=[取以]))([^，。；]+)(?=[，。；])/u, (opening: string, clause: string) => onlyAbsentFormulas(clause) ? "本方为自拟方" : opening)
    .replace(/[，；]([^，。；]+之[意义法])(?=[，。；])/gu, (whole: string, clause: string) => onlyAbsentFormulas(clause) ? "" : whole);
}
const SELF_COMPOSED_NAME = /^本例辨证组方(?:加减)?$/;
/** 逐味安全边界句（candidate-boundary-text.ts 写的那一段）之前的通用模板句。 */
const NOT_APPLICABLE_TEMPLATE_HEAD = /^证候、病机、舌脉或安全边界(?:发生)?变化时[^。；;]*[。；;\s]*/;

const SERVER_QUALITY_BOUNDARY_ITEMS = new Set(["辨证推理质量边界", "西医诊断依据边界"]);

/** 服务端的有限结论（红旗收口、修复用尽）：证候未定且病机链为空。它的支持事实里放的是红旗发现，开方阶段要读。 */
function isLimitedDiagnose(reasoning: Json): boolean {
  const overview = record(reasoning.overview);
  const chain = record(reasoning.pathogenesis)?.chain;
  return overview?.primarySyndromeResolution === "unresolved" && (!Array.isArray(chain) || chain.length === 0);
}

/**
 * 病历自己记着的说法冲突：两方（家属、本人、陪同者、监护人…）对同一件事说法不同（2026-10-24 甲方 100 例 C092「家属与本人对症状持续时间
 * 描述不同」，系统直接按「病程半年」立论，评审判为擅自取一端）。只认两方并列的写法；「患者回答前后不一致」是谵妄、认知障碍的表现，不是这一类。
 * 返回病历原文那一小句（去掉栏目名）。
 */
const ACCOUNT_PARTY = "(?:家属|陪同(?:者|人员|人)?|代述者|监护人|本人|患者|病人|父母|母亲|父亲|配偶|子女)";
// 第二种写法：病历直接写明时间线、病程或说法互相矛盾（2026-10-24 C093「…又称三天前就因疼痛请假，时间线互相矛盾」）。主语限在时间与说法，
// 「回答前后不一致」不在其中。
const RECORDED_ACCOUNT_CONFLICT = new RegExp(`${ACCOUNT_PARTY}[^。；;\\n，,]{0,6}(?:与|和|跟|及)[^。；;\\n，,]{0,6}${ACCOUNT_PARTY}[^。；;\\n]{0,18}?(?:不同|不一致|不一|有出入|有差异|相矛盾|矛盾|相左)|(?:时间线|时间顺序|发病时间|起病时间|持续时间|病程|说法|描述|叙述|自述)[^。；;\\n，,]{0,4}(?:互相|相互|前后)?(?:矛盾|不一致|对不上|不符)`, "u");
export function recordedAccountConflict(recordText: string | undefined): string | undefined {
  // 先在原文上匹配，引文照原文的全角标点交付；只有原文里夹着半角/兼容字符才对不上时退回 NFKC 归一后的句子
  //（此前一律归一，引文里的全角逗号交付成半角，2026-10-24 C093）。
  for (const original of String(recordText || "").split(/[。；;\n]+/u)) {
    const sentence = RECORDED_ACCOUNT_CONFLICT.test(original) ? original : original.normalize("NFKC");
    if (RECORDED_ACCOUNT_CONFLICT.test(sentence)) return sentence.replace(/^[^：:]{0,12}[：:]/u, "").trim();
  }
  return undefined;
}

/** 只规范已经选定的证名；同步解释中的整名，患者引文与证素栏保持原样。 */
export function withGovernedSyndromeNames(reasoning: Json, recordText = ""): Array<{ from: string; to: string }> {
  const overview = record(reasoning.overview);
  if (!overview) return [];
  Object.assign(overview, withTextbookSubtypeSyndromeNames(overview, recordText));
  const pathogenesis = record(reasoning.pathogenesis);
  const nature = record(pathogenesis?.natureDifferentiation);
  const natures = [nature?.items, nature?.rootDeficiency, nature?.branchExcess].flatMap((value) => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);
  const analysis = [overview.tcmDiagnosticRationale, overview.overallPathogenesis].filter((value) => typeof value === "string").join("；");
  const renames: Array<{ from: string; to: string }> = [];
  const disease = String(overview.tcmDiseaseName || "");
  const rename = (name: string, field: string): string => {
    if (!name.trim() || name === "无") return name;
    const neutral = field === "primarySyndrome" && recordText && diseaseNeutralCategoryName(name) ? settledTextbookSyndromeName(disease, name, recordText) : name;
    if (neutral !== name) return neutral;
    // 换成外感的规范名，要证名自己或分析写着外邪、又没有本虚（三年久咳的「肺卫失宣」、体虚感冒的「肺卫不和」不是外感风邪），
    // 且不让已锁定的方剂在新证名下失效（与合称改名同一条，第五十三轮）。
    const undifferentiated = field === "primarySyndrome" ? undifferentiatedSyndromeReplacement(disease, name) : undefined;
    if (undifferentiated && !natures.some((item) => natureItemDeficiencyOrExcess(item) === "root") && statesExteriorPathogen(natures, `${name}；${analysis}`) &&
      !syndromeRewriteBreaksFormulaLock(reasoning, (copy) => { record(copy.overview)!.primarySyndrome = undifferentiated; }, recordText)) {
      renames.push({ from: name, to: undifferentiated }); return undifferentiated;
    }
    if (governedSyndromeName(name)) return name;
    const to = governedSyndromeReplacement(name, natures, analysis) || governedSyndromeFromMechanismPhrases(name, field === "primarySyndrome" && recordText ? disease : "", recordText);
    if (to) { renames.push({ from: name, to }); return to; }
    // 不打印病历和未治理原词，只给字段与固定原因；不增加公开接口字段。
    console.info("[tcm-cdss:telemetry] syndrome_name_ungoverned", { field, reason: "no_equivalent_governed_name" });
    return name;
  };
  if (typeof overview.primarySyndrome === "string") overview.primarySyndrome = rename(overview.primarySyndrome, "primarySyndrome");
  if (Array.isArray(overview.secondarySyndromes)) overview.secondarySyndromes = overview.secondarySyndromes.map((name) => typeof name === "string" ? rename(name, "secondarySyndromes") : name);
  // 与 compositeSyndromeRename 一样只换解释中的证名；不把「血淋」这类病名的所有提及都改成证名。
  if (rewriteAllowed("ds.renamedSyndromeMentions")) for (const { from, to } of renames) {
    for (const [object, keys] of [
      [overview, ["tcmDiagnosticRationale", "overallPathogenesis", "primarySyndromeResolutionReason"]],
      [pathogenesis, ["summary"]],
      ...records(pathogenesis?.chain).map((node) => [node, ["pathogenesis"]]),
      ...records(pathogenesis?.symptomClusters).map((row) => [row, ["mechanism"]]),
      ...records(pathogenesis?.uncertainties).map((row) => [row, ["item", "reason", "affects"]]),
      ...records(record(reasoning.therapy)?.subTherapies).map((row) => [row, ["targetPathogenesis"]]),
    ] as Array<[Json | undefined, string[]]>) {
      if (!object) continue;
      for (const key of keys) {
        if (typeof object[key] !== "string") continue;
        const value = String(object[key]);
        object[key] = renamedSyndromeMentions(value, from, to);
      }
    }
  }
  return renames;
}

const ASSERTION_POLICY = textConsistency.recordBoundAssertions;
const COURSE_ASSERTION = new RegExp(ASSERTION_POLICY.coursePattern, "gu");
const ONSET_ASSERTION = new RegExp(ASSERTION_POLICY.onsetPattern, "gu");
/** onsetPattern 里「N天前…起病/出现/突发」这一支（r1100 新加）的开头：以数字时长＋「前」起。 */
const ONSET_AGO_FORM = new RegExp(ASSERTION_POLICY.onsetAgoFormPattern, "u");
const LOCATION_ASSERTION = new RegExp(ASSERTION_POLICY.locationPattern, "gu");

/**
 * 最小断言删除：只核对三类有限句式，不从教材定义补患者所见。
 * numbersOnly（中医三栏的缺省，第一一四轮）：只删对不上的数字病程——病历写「XXX天」，这里却写「病程3天」「3天前起病」；
 * 起病缓急、长短说法与部位不裁。句中裁掉它们常常只剩半句（「以腹部胃脘以下疼痛为主」成了「以疼痛为主」），真实病历 37 份盲评 14:0 不如原文。
 */
export function withoutUnrecordedCourseAndLocation(text: string, recordText: string, presentIllness?: unknown, opts?: { onsetByCourse?: boolean; numbersOnly?: boolean }): string {
  const course = recordCourseDays(recordText, new RegExp(ASSERTION_POLICY.nonCoursePrefixPattern, "u"), presentIllness);
  const nonAssertion = new RegExp(ASSERTION_POLICY.nonAssertionPrefix, "u");
  const isAssertion = (whole: string, at: number, input: string) => !isGenericClinicalDescription(at, input, true) && !nonAssertion.test(input.slice(0, at)) &&
    !new RegExp(ASSERTION_POLICY.nonAssertionSuffixPattern, "u").test(input.slice(at + whole.length));
  const clean = (value: string) => {
    const trimmed = value
      .replace(/^[\s，,；;。、]+/u, "")
      // 「急性起病的咳嗽、咽痛」删掉起病断言后剩「的咳嗽、咽痛」：分句开头的「的」一并收掉（「的确」不是这种）。
      .replace(/(^|[，,；;。、：:])\s*的(?!确)(?=[\u4e00-\u9fff])/gu, "$1")
      .replace(/[，,；;、]+([。；;])/gu, "$1")
      .replace(/([，,；;、])[，,；;、]+/gu, "$1")
      .replace(/[，,；;、]+$/u, "").trim();
    const endedWithPeriod = /[。！？]\s*$/u.test(text);
    const closed = closeDanglingTerminalPunctuation(trimmed);
    return endedWithPeriod && closed && !/[。！？）)」”]$/u.test(closed) ? `${closed}。` : closed;
  };
  const numericalCourseSupported = (whole: string): boolean | undefined => {
    const claimed = courseSpans(whole);
    if (claimed.length === 0) return undefined;
    if (!course) return false;
    const tolerance = /[年月]/u.test(whole) ? course.lower * ASSERTION_POLICY.calendarComparisonToleranceRatio : 0;
    return claimed.every((span) => span.lower <= course.upper + tolerance && span.upper + tolerance >= course.lower &&
      !(span.lower === course.upper && course.upperExclusive) && !(span.upper === course.lower && span.upperExclusive));
  };
  if (opts?.numbersOnly) {
    const unsupportedNumber = (whole: string, at: number, input: string) =>
      isAssertion(whole, at, input) && numericalCourseSupported(whole) === false ? "" : whole;
    const next = text.replace(COURSE_ASSERTION, (whole: string, at: number, input: string) => unsupportedNumber(whole, at, input))
      .replace(ONSET_ASSERTION, (whole: string, at: number, input: string) => unsupportedNumber(whole, at, input));
    return next === text ? text : clean(next);
  }
  const withoutCourse = text.replace(COURSE_ASSERTION, (whole: string, at: number, input: string) => {
    if (!isAssertion(whole, at, input)) return whole;
    if (!course) return "";
    const numerical = numericalCourseSupported(whole);
    if (numerical !== undefined) return numerical ? whole : "";
    if (new RegExp(ASSERTION_POLICY.longPattern, "u").test(whole)) return course.lower >= ASSERTION_POLICY.shortCourseDays ? whole : "";
    if (new RegExp(ASSERTION_POLICY.shortPattern, "u").test(whole)) return course.upper < ASSERTION_POLICY.shortCourseDays ? whole : "";
    return whole;
  });
  const withoutOnset = withoutCourse.replace(ONSET_ASSERTION, (whole: string, at: number, input: string) => {
    if (!isAssertion(whole, at, input)) return whole;
    if (!course) return "";
    if (numericalCourseSupported(whole) === false) return "";
    const hasAcute = new RegExp(ASSERTION_POLICY.acutePattern, "u").test(whole);
    const hasGradual = /缓慢|缓|隐匿/u.test(whole);
    if (!hasAcute && !hasGradual) return whole;
    const direction = hasAcute ? "acute" : "gradual";
    if (new RegExp(ASSERTION_POLICY.onsetRecordPatterns[direction], "u").test(recordText)) return whole;
    // 「N天前（突然/缓慢）起病」这一支是 r1100 新加的，目标是占位病程上虚构的天数（上面 !course、数字对不上两步已删）。
    // 天数与病历病程对得上的，照 r1100 之前不动：整段删掉会连有依据的天数一起丢（第七十八轮审查 P3 拦 1：
    // 病历「腹痛3天」，「患者3天前突然起病，腹痛」被删成「患者，腹痛」）。
    if (ONSET_AGO_FORM.test(whole) && numericalCourseSupported(whole) === true) return whole;
    // 西医依据（r1100 新接入本函数）里「急性/缓慢」按病程长短定义：与病历病程对得上的不删（病历写着 3 天，
    // 「受凉后急性起病3天」「急性起病的咳嗽」不是凭空）；对不上的（半年病程写急性起病）照删。判别线与病程长短句同一个 shortCourseDays。
    // 中医辨病辨证依据不走这条：第四十九轮定的是起病缓急须有病历原文、数字病程本身不推出急缓（test:r1066-text T16/T26）。
    if (opts?.onsetByCourse) {
      return (direction === "acute" ? course.upper < ASSERTION_POLICY.shortCourseDays : course.lower >= ASSERTION_POLICY.shortCourseDays) ? whole : "";
    }
    return "";
  });
  const withoutLocation = withoutOnset.replace(LOCATION_ASSERTION, (whole: string, place: string, at: number, input: string) => {
    if (!isAssertion(whole, at, input)) return whole;
    const site = place.replace(/[\s“”「」]/gu, "").replace(new RegExp(ASSERTION_POLICY.locationAssertionTailPattern, "u"), "");
    return site.length > 0 && (recordText.includes(site) || ASSERTION_POLICY.locationEquivalents.some((row) => row.claim === site && row.record.some((term) => recordText.includes(term)))) ? whole : "";
  });
  // 教材定义里的部位（腹痛「胃脘以下、耻骨毛际以上」）写成本例所见、病历却没有具体腹部部位：仅剥离定义部位短语，保住同句 grounded 主症（如「腹痛」）。
  const definitionSites = (ASSERTION_POLICY as { definitionSitePhrases?: string[] }).definitionSitePhrases || [];
  const siteTerms = (ASSERTION_POLICY as { definitionSiteRecordTerms?: string[] }).definitionSiteRecordTerms || [];
  const sortedDefinitionSites = [...definitionSites].sort((a, b) => b.length - a.length);
  const stripDefinitionSiteFromClause = (clause: string): string => {
    if (!sortedDefinitionSites.some((phrase) => clause.includes(phrase))) return clause;
    const trailingSep = clause.match(/[，,；;。]\s*$/u)?.[0] || "";
    let body = trailingSep ? clause.slice(0, -trailingSep.length) : clause;
    for (const phrase of sortedDefinitionSites) {
      if (!body.includes(phrase)) continue;
      const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
      body = body.replace(new RegExp(`(?:[、，,与及和]|至)?${escaped}(?:[、，,与及和]|之间|之?处|疼痛之?部)?`, "gu"), "");
    }
    body = body
      .replace(/([以在及与])(?:[、，,]+)/gu, "$1")
      .replace(/^[、，,\s]+|[、，,\s]+$/gu, "")
      .replace(/^[及与和]/u, "");
    const substantive = body
      .replace(/^(?:患者|本例)?(?:以|见|出现|伴|痛在|位于|部位在|部位位于|病位在|多?在)?/u, "")
      .replace(/(?:为主症?|为主|表现为|疼痛部位|之?部位|疼痛)$/u, "")
      .replace(/[\u3000\s、，,；;。之处]/gu, "");
    if ([...substantive.matchAll(/[\u4e00-\u9fff]/gu)].length < 2) return "";
    return `${body}${trailingSep}`;
  };
  const withoutDefinitionSite = definitionSites.length && !siteTerms.some((term) => recordText.includes(term))
    ? withoutLocation.split(/(?<=[，,；;。])/u).map(stripDefinitionSiteFromClause).filter(Boolean).join("")
    : withoutLocation;
  return withoutDefinitionSite === text ? text : clean(withoutDefinitionSite);
}

function withRecordBoundAssertions(reasoning: Json, recordText: string, presentIllness?: unknown): void {
  const overview = record(reasoning.overview);
  const pathogenesis = record(reasoning.pathogenesis);
  for (const [object, keys] of [[overview, ["tcmDiseaseRationale", "tcmDiagnosticRationale", "overallPathogenesis"]], [pathogenesis, ["summary"]]] as Array<[Json | undefined, string[]]>) {
    if (!object) continue;
    for (const key of keys) if (typeof object[key] === "string") {
      object[key] = withoutUnrecordedCourseAndLocation(String(object[key]), recordText, presentIllness, { numbersOnly: !rewriteAllowed("ds.tcmRecordAssertions") });
    }
  }
  const western = record(reasoning.westernDiagnosis);
  const primary = record(western?.primary);
  if (primary && typeof primary.clinicalRationale === "string") {
    const before = primary.clinicalRationale;
    const after = withoutUnrecordedCourseAndLocation(before, recordText, presentIllness, { onsetByCourse: true });
    primary.clinicalRationale = after;
    // 依据栏（supportingFacts）此前已照抄清洗前的这一句：同步成清洗后的同一句，不留两处各写各的
    //（第七十八轮审查 P3：首次投影依据栏仍是「急性起病…」，再投影一次才跟上，53/305 份非幂等）。
    if (after && after !== before && Array.isArray(primary.supportingFacts) && primary.supportingFacts.length === 1 && primary.supportingFacts[0] === before) {
      primary.supportingFacts = [after];
    }
  }
  for (const candidate of records(western?.candidates)) {
    for (const listKey of ["keyEvidence", "againstEvidence"] as const) {
      if (!Array.isArray(candidate[listKey])) continue;
      candidate[listKey] = (candidate[listKey] as unknown[])
        .map((item) => (typeof item === "string" ? withoutUnrecordedCourseAndLocation(item, recordText, presentIllness, { onsetByCourse: true }) : item))
        .filter((item) => typeof item !== "string" || item.trim().length > 0);
    }
  }
}

/** 交付和模型复核共用同一检查。复核时只比较差异，不把检查输出并回原稿。 */
export function westernBasisProjection(name: string, basis: string, recordText: string, ageYears?: number | null) {
  const settled = settleWesternDiagnosisBasis(name, withoutUnrecordedTestCitations(basis, recordText), recordText);
  return {
    name: settled.name,
    basis: pediatricCoughCourseWording(tidiedWesternBasis(settled.basis, recordText) || settled.basis, ageYears),
  };
}

function deliveredDiagnose(reasoning: Json, options?: DeliveredSurfaceOptions, readOnlyConclusions = false): void {
  // 证名跟着辨证依据（第三十七轮）：病历原文在手时才判（开方阶段回传的是已投影的辨证结果，不再判）。
  // 治法在治的实邪（渗湿、化痰、活血…），分析也写了、病历有两条以上表现时，病性栏列出它（analysis-element-closure，第四十六轮
  // new45-n20「水湿内停…健脾渗湿」而病性只有气虚）；随后的国标合称按补齐后的病性栏判（脾虚证 + 湿 → 脾虚湿困证）。
  if (!readOnlyConclusions && options?.recordText && !isLimitedDiagnose(reasoning)) {
    if (rewriteAllowed("ds.methodNature")) withMethodImpliedNatureElements(reasoning, options.recordText, options.m03ElementAllows && (id => options.m03ElementAllows!(reasoning, id, "element")));
    if (rewriteAllowed("ds.compositeSyndromeRename") && !options.m03ElementAllows) compositeSyndromeRename(reasoning, options.recordText);
  }
  if (rewriteAllowed("ds.governedSyndromeNames") && !readOnlyConclusions && !isLimitedDiagnose(reasoning)) {
    withGovernedSyndromeNames(reasoning, options?.recordText);
  }
  // 辨证依据末尾「不另立兼证」「未立兼证」「无兼证可立」（被改成「未诉兼证可立」）是讲辨证规则的话（第四十一轮 r1054 回顾 13 份）：去掉这一小句，
  // 前面「属主证可解释的伴随表现」照留。
  const overviewForSecondaryNote = record(reasoning.overview);
  if (rewriteAllowed("ds.rationaleCleanup") && overviewForSecondaryNote && typeof overviewForSecondaryNote.tcmDiagnosticRationale === "string") {
    overviewForSecondaryNote.tcmDiagnosticRationale = withoutOrphanMechanismFragments(withoutSecondaryRuleNote(overviewForSecondaryNote.tcmDiagnosticRationale));
    if (options?.recordText) overviewForSecondaryNote.tcmDiagnosticRationale = withoutUnrecordedNormalCommentary(String(overviewForSecondaryNote.tcmDiagnosticRationale), options.recordText);
  }
  if (rewriteAllowed("ds.analysisUncertainties")) reconcileAnalysisUncertainties(reasoning, options?.recordText || "");
  // 鉴别的「建议核实」模型写成字符串 null 的，按空值交付（2026-10-17 留出例 S132「建议核实：null」）。
  const overviewForNulls = record(reasoning.overview);
  for (const row of [
    ...records(overviewForNulls?.tcmDiseaseDifferentials),
    ...records(overviewForNulls?.tcmDifferentials),
    ...records(record(reasoning.westernDiagnosis)?.differentials),
  ]) {
    if (typeof row.nextCheck === "string" && /^(?:null|undefined)$/i.test(row.nextCheck.trim())) row.nextCheck = null;
  }
  // 只有那句统一标注、没有别的内容的不确定项整条去掉（留一条空原因的条目没有意义）。
  const pathogenesis = record(reasoning.pathogenesis);
  if (rewriteAllowed("ds.analysisUncertainties") && pathogenesis && Array.isArray(pathogenesis.uncertainties)) {
    pathogenesis.uncertainties = pathogenesis.uncertainties.filter((item) => {
      const row = record(item);
      const reason = typeof row?.reason === "string" ? row.reason : "";
      // 服务端固定的「辨证推理质量边界 / 西医诊断依据边界」两条（diagnosis-visible-summary 质量边界投影）只说校验状态、不含本例内容，
      // 且用了「工作证候」「解耦」这类工程用语（2026-10-22 外部复核读接口时看到），不交付。
      if (row && SERVER_QUALITY_BOUNDARY_ITEMS.has(String(row.item || ""))) return false;
      return !(reason && !reason.replace(BOUNDED_ADVICE_NOTE, "").trim());
    });
  }
  // 病历引文的读法与原处一致：开头落在病历否认范围里的裸词去掉（quoteWithoutDeniedLeadingItems；A056「发热，呕吐，于乡卫生院…」）。
  // 主证依据去掉后为空的那一条不交付，整列都空时原样保留（合同要求非空）；病机节点的患者事实为空时原样保留。
  if (rewriteAllowed("ds.evidenceSegments") && options?.recordText) {
    const overview = record(reasoning.overview);
    if (overview && Array.isArray(overview.primarySyndromeBasis)) {
      const trimmed = overview.primarySyndromeBasis.map((item) => typeof item === "string" ? quoteWithoutDeniedLeadingItems(item, options.recordText!) : item)
        .filter((item) => typeof item !== "string" || Boolean(item.trim()));
      if (trimmed.length > 0) overview.primarySyndromeBasis = trimmed;
    }
    for (const node of records(pathogenesis?.chain)) {
      if (typeof node.syndromeEvidence === "string") node.syndromeEvidence = withoutRedundantEvidenceSegments(node.syndromeEvidence);
      if (typeof node.patientFact !== "string") continue;
      const trimmed = quoteWithoutDeniedLeadingItems(node.patientFact, options.recordText);
      if (trimmed.trim()) node.patientFact = trimmed;
    }
  }
  const western = record(reasoning.westernDiagnosis);
  if (rewriteAllowed("ds.westernPrimary") && western && options?.recordText && !readOnlyConclusions) settleEncounterPrimary(western, options.recordText);
  const primary = record(western?.primary);
  if (rewriteAllowed("ds.westernPrimary") && primary && !isLimitedDiagnose(reasoning)) {
    primary.name = deliveredWesternDiagnosisName(primary.name, primary.coding);
    // 甲方红框「方框内内容不建议展示」（10.12）：病历原句罗列的症状依据、待查依据、检查建议三块整块不再输出。
    // 10.26 测评 11 例全判「西医诊断无依据」：面板只读这三个数组，诊断依据于是一个字都没有。症状依据栏改放一句
    // 诊断依据——模型写的 clinicalRationale（「起病、主要表现、阴性所见 → 符合某病；需与某病鉴别」），不是病历罗列。
    // 开方阶段读回时这一句不当病历事实用（restoreDiagnoseSupportingFacts 认得它，照旧按病历补回）。
    // 说「尚缺X检查」而病历已有X结果的那几项先删掉（withoutMissingClaimsForRecordedTests，第四十一轮 r1054 回顾 n12）；改的是 clinicalRationale 本身，
    // 读回时 isDeliveredWesternBasisOnly 与这一句仍逐字相同。
    if (typeof primary.clinicalRationale === "string" && options?.recordText) {
      const settled = westernBasisProjection(
        typeof primary.name === "string" ? primary.name : "", primary.clinicalRationale, options.recordText, options.herbBoundaryAudience?.ageYears,
      );
      if (!readOnlyConclusions) primary.name = settled.name;
      primary.clinicalRationale = settled.basis;
    }
  }
  if (rewriteAllowed("ds.westernBasis") && primary && !isLimitedDiagnose(reasoning)) {
    const basis = deliveredWesternBasis(western);
    primary.supportingFacts = basis ? [basis] : [];
    if (Array.isArray(primary.supportingFactKinds)) primary.supportingFactKinds = [];
    primary.limitations = [];
    primary.suggestedChecks = [];
  }
  if (rewriteAllowed("ds.westernBasis")) for (const item of records(western?.differentials)) item.name = deliveredDifferentialName(item.name);
  // 病名里的贫血分度与病历 Hb 读数对齐（regradedAnemiaName）。病名不是引文：病历自己写了「中度贫血」也按读数改；其余各栏见 regradeAnemiaEverywhere。
  if (rewriteAllowed("ds.westernBasis")) for (const item of [primary, ...records(western?.candidates), ...records(western?.differentials)]) {
    if (item && typeof item.name === "string") item.name = regradedAnemiaName(item.name, options?.recordText, options?.herbBoundaryAudience?.ageYears);
  }
  // 模型自己写明「不适用」的鉴别项（女性病例列前列腺增生、男性病例列异位妊娠，理由写「本例为男性患者，不适用」）不列（2026-10-14 独立评审）。
  if (rewriteAllowed("ds.westernBasis") && western && Array.isArray(western.differentials)) {
    western.differentials = records(western.differentials).filter((item) =>
      !/不适用/.test(`${typeof item.reason === "string" ? item.reason : ""}${typeof item.distinguishingPoints === "string" ? item.distinguishingPoints : ""}`));
  }
  if (rewriteAllowed("ds.westernBasis")) for (const item of records(western?.differentials)) moveExamPlaceholderToNextCheck(item);
  // 「某某类病」是国标里的分类名，不是病名（测评截图里的「痹证类病」「虚劳类病」）。
  const overview = record(reasoning.overview);
  // 肛肠局部病变的病名（肛裂、痔、肛痈、肛漏）要靠肛门视诊、指诊才能确定；病历写明还没做这项检查时，辨病依据说明这是据病史的初步判断
  //（2026-10-24 甲方 100 例 C016：「暂未接受肛门检查」「未做血常规或肛肠检查」，病名直接写肛裂，评审判把推断当确定事实；西医半已改「痔出血待查」）。
  if (rewriteAllowed("ds.recordConflict") && overview && typeof overview.tcmDiseaseName === "string" && /^(?:肛裂|痔|内痔|外痔|混合痔|肛痈|肛漏|息肉痔)$/u.test(overview.tcmDiseaseName.trim()) &&
    typeof overview.tcmDiseaseRationale === "string" && !/(?:视诊|指诊|肛门检查)[^。；;]{0,8}确认/u.test(overview.tcmDiseaseRationale) &&
    /(?:未|暂未|尚未|没有|未曾)(?:接受|做|行|进行)?[^。；;\n]{0,6}(?:肛门|肛肠|直肠指|肛门指|肛门镜)[^。；;\n]{0,4}(?:检查|诊)/u.test(String(options?.recordText || "").normalize("NFKC")) &&
    // 病历已有视诊所见（「截石位6点肛管处见一纵行裂口」，只是未做指诊、肛门镜）时病名已有查体依据，不写这句（第四十一轮 m31）。
    !/(?:截石位|肛门|肛管|肛缘|肛周)[^。；;\n]{0,12}(?:可见|见|视诊)[^。；;\n]{0,12}(?:裂口|裂隙|痔核|肿物|瘘口|溃口|脓肿|红肿|肿块)/u.test(String(options?.recordText || "").normalize("NFKC"))) {
    overview.tcmDiseaseRationale = `${overview.tcmDiseaseRationale.trim().replace(/[。；;，,]$/u, "")}；病历记录尚未做肛门检查，病名是据病史的初步判断，需肛门视诊（必要时指诊）确认。`;
  }
  // 病历记着两方说法不同时，辨病依据点明并列入待核实（recordedAccountConflict）；依据里已经说到的不重复。
  const accountConflict = recordedAccountConflict(options?.recordText);
  // 撤兼证、删片段后留下的半截话（「二者成组提示；」，第三十五轮 F03）：分句以判断词收尾、后面什么也没有了，这一小句一并去掉。
  if (rewriteAllowed("ds.rationaleCleanup") && overview) {
    for (const key of ["tcmDiseaseRationale", "tcmDiagnosticRationale"] as const) {
      if (typeof overview[key] === "string") overview[key] = withoutDanglingPredicateClauses(overview[key] as string);
    }
  }
  if (rewriteAllowed("ds.recordConflict") && overview && accountConflict && !isLimitedDiagnose(reasoning) && typeof overview.tcmDiseaseRationale === "string" &&
    !/(?:不一致|不同|有出入|有差异|矛盾|相左)/u.test(overview.tcmDiseaseRationale)) {
    overview.tcmDiseaseRationale = `${overview.tcmDiseaseRationale.trim().replace(/[。；;，,]$/u, "")}；病历记录「${accountConflict}」，所据病程与表现待核实。`;
    const uncertaintyHost = record(reasoning.pathogenesis);
    if (uncertaintyHost) {
      const present = records(uncertaintyHost.uncertainties);
      if (!present.some((item) => String(item.reason || "").includes(accountConflict))) {
        uncertaintyHost.uncertainties = [...present, { item: "病史说法不一致", reason: `病历记录「${accountConflict}」`, affects: "病程长短与辨病依据" }];
      }
    }
  }
  if (rewriteAllowed("ds.diseaseSubtype") && overview && typeof overview.tcmDiseaseName === "string") overview.tcmDiseaseName = overview.tcmDiseaseName.replace(/类病$/u, "");
  // 按部位分节的病写到具体一型：「血证（鼻衄）」，鉴别病只留讲到这一型的（第三十七轮甲方 11.05 病历8；tcm-textbook-disease-subtypes）。
  if (rewriteAllowed("ds.diseaseSubtype") && overview && typeof overview.tcmDiseaseName === "string" && options?.recordText && !isLimitedDiagnose(reasoning)) {
    // 模型把分型名单写成病名（「鼻衄」）时按所属的病（血证）写全（diseaseNameWithRecordSubtype，与补写鉴别的小任务同一个函数）。
    const context = options.caseState?.patient ? diseaseRecordContext(options.caseState as CaseState) : { recordText: options.recordText };
    const section = textbookDiseaseIdentity(overview.tcmDiseaseName, context.ageYears);
    const refinement = textbookDiseaseRefinementMatches(context, [section])[0];
    const subtypeRecord = context.pastHistory ? `${options.recordText}\n既往史：${context.pastHistory}` : options.recordText;
    const recordSubtyped = diseaseNameWithRecordSubtype(refinement?.display || overview.tcmDiseaseName, subtypeRecord);
    // 病历证据定不出型时，看已定证名是否只对应本病一型（subtypeImpliedBySyndrome，第七十轮）。
    const implied = !splitTextbookDiseaseSubtype(recordSubtyped).subtype && typeof overview.primarySyndrome === "string"
      ? subtypeImpliedBySyndrome(recordSubtyped, overview.primarySyndrome,
        [overview.recommendedFormulaDirection, ...(Array.isArray(overview.recommendedFormulaNames) ? overview.recommendedFormulaNames : [])].filter((value) => typeof value === "string").join("；"))
      : undefined;
    const subtyped = implied ? `${splitTextbookDiseaseSubtype(recordSubtyped).disease}（${implied}）` : recordSubtyped;
    const split = splitTextbookDiseaseSubtype(subtyped);
    const subtype = split.subtype;
    overview.tcmDiseaseName = subtyped;
    if (subtype) {
      if (Array.isArray(overview.tcmDiseaseDifferentials)) {
        overview.tcmDiseaseDifferentials = records(overview.tcmDiseaseDifferentials)
          .filter((item) => textbookDifferentialFitsSubtype(split.disease, subtype, String(item.diseaseName || "")));
      }
    }
    withDiseaseDefiningFindingCaveat(overview, options.recordText, pathogenesis);
  }
  // 中医鉴别诊断每例必出（甲方 10.12 测评 2.3「中医鉴别诊断未生成」），且至少两项（甲方验收「鉴别诊断覆盖率」，2026-10-19）：
  // 模型没写、写的病名被归一丢掉、或只剩一项而补写小任务也没补上时，用教材【鉴别诊断】对该病列出的病证补齐，要点是教材原文。
  // 补写小任务（tcm-disease-differential-authoring）才按本例写区分要点，这里只是它没写出时的兜底。有限结论（证候未形成）不补。
  const maleOnlyFilter = (name: string) => tcmDifferentialDiseaseFitsPatient(name, { sex: options?.patientSex });
  if (rewriteAllowed("ds.normalizeDifferentials") && overview && Array.isArray(overview.tcmDiseaseDifferentials)) {
    // 同一个病的两种写法只列一次（「痫证」「痫病」按受治理病名归一；教材扫描误字「大行赤眼」即天行赤眼），与本病同名的不列
    //（第四十一轮独立新病历 m40、m38：鉴别列了「痫证」「痫病」两项、「大行赤眼」与「天行赤眼」两项）。
    const ocrName = (name: string) => name.replace(/大行赤眼/gu, "天行赤眼");
    const canonical = (name: string) => tcmDifferentialDiseaseKey(ocrName(name));
    const own = typeof overview.tcmDiseaseName === "string" ? canonical(overview.tcmDiseaseName) : "";
    const seenNames = new Set<string>();
    overview.tcmDiseaseDifferentials = records(overview.tcmDiseaseDifferentials)
      .filter((item) => maleOnlyFilter(String(item.diseaseName || "")))
      .flatMap((item) => {
        const resolved = resolveTcmDiseaseDifferentialName(ocrName(String(item.diseaseName || "")), String(overview.tcmDiseaseName || ""));
        return resolved.action === "drop" ? [] : [{ ...item, diseaseName: resolved.name }];
      })
      .filter((item) => {
        const key = canonical(String(item.diseaseName || ""));
        if (!key || key === own || seenNames.has(key)) return false;
        seenNames.add(key);
        return true;
      });
    // 模型写的鉴别病与本例主诉主症没有交集的（崩漏病例列带下过多，第四十六轮复核 rt-509632、C082）：只在去掉后仍够两项时去掉，
    // 不够两项时保留（甲方要求至少两个鉴别；服务端补入的鉴别另按同一判据严格过滤）。第四十七轮 PLAN 阶段 0。
    if (options?.recordText) {
      const listed = records(overview.tcmDiseaseDifferentials);
      const sharing = listed.filter((item) => textbookDifferentialSharesChiefComplaint(String(item.diseaseName || ""), options.recordText!));
      if (sharing.length >= MIN_TCM_DIFFERENTIALS && sharing.length < listed.length) overview.tcmDiseaseDifferentials = sharing;
    }
  }
  const presentDifferentials = records(overview?.tcmDiseaseDifferentials);
  if (rewriteAllowed("ds.textbookDifferentials") && overview && !isLimitedDiagnose(reasoning) && typeof overview.tcmDiseaseName === "string" &&
    presentDifferentials.length < MIN_TCM_DIFFERENTIALS) {
    // 教材一句话列几个病（「本病应与甲、乙、丙相鉴别」）时，这几个病取到的是同一句：同一句只用一次。
    // 名字与补写小任务、辨证阶段归一走同一个判据（resolveTcmDiseaseDifferentialName）：西医病名（瘾疹节的丘疹性荨麻疹）不贴。
    const diseaseName = overview.tcmDiseaseName;
    const presentNames = new Set(presentDifferentials.map((item) => typeof item.diseaseName === "string" ? item.diseaseName.replace(/类病$/u, "") : ""));
    // 先按本例过滤（男性不列月经病、已列的不重复）再截取：第四十轮之前一项都没有时只取教材前两项，男性鼻衄取到经行衄血、吐血，滤掉一项就只剩一项。
    const textbookDifferentials = textbookDifferentialsForDisease(diseaseName, 50)
      .flatMap((item) => {
        const resolved = resolveTcmDiseaseDifferentialName(item.name, diseaseName);
        return resolved.action === "drop" ? [] : [{ ...item, name: resolved.name }];
      })
      .filter((item) => !presentNames.has(item.name) && maleOnlyFilter(item.name) && Boolean(options?.recordText) && textbookDifferentialSharesChiefComplaint(item.name, options!.recordText!))
      .filter((item, index, list) => list.findIndex((other) => other.text === item.text) === index)
      .slice(0, MIN_TCM_DIFFERENTIALS - presentDifferentials.length);
    // 理由不写来源口吻（「教材列为本病的鉴别病证」），要点去掉「本病与X相鉴别。」这类开场句（2026-10-14 独立评审：元话语）。
    if (textbookDifferentials.length > 0) {
      overview.tcmDiseaseDifferentials = [...presentDifferentials, ...textbookDifferentials.map((item) => ({
        diseaseName: item.name,
        reason: "主症相近",
        distinguishingPoints: item.text
          .replace(/^(?:本病|本证)?(?:应|需|须)?与[^。；;]{1,40}(?:相)?鉴别[。；;]\s*/u, "")
          .replace(/。[；;]/g, "。")
          .trim() || item.text,
        typicalManifestation: textbookDiseaseTypicalManifestation(item.name),
        nextCheck: null,
      }))];
    }
  }
  // 推荐方向里的系统批注（「按已签名证候反查受控目录锁定，医生可改选」）不是方名的一部分。
  if (!rewriteAllowed("ds.diagnoseTail")) return;
  if (overview && typeof overview.recommendedFormulaDirection === "string") {
    overview.recommendedFormulaDirection = overview.recommendedFormulaDirection.replace(/[（(]按已签名证候反查受控目录锁定[^）)]*[）)]/g, "").trim();
  }
  for (const item of records(overview?.tcmDiseaseDifferentials)) {
    if (typeof item.diseaseName === "string") {
      item.diseaseName = item.diseaseName.replace(/类病$/u, "");
    }
  }
  // 中医鉴别的理由写病证本身为何相近，不写「以免漏诊」「避免误诊」这类处置口吻（甲方 10.12 测评；提示词已要求，模型仍偶有，
  // 2026-10-14 评测 28 例里 3 例）。只删这半句；删完为空时保留原句。
  for (const item of [...records(overview?.tcmDiseaseDifferentials), ...records(overview?.tcmDifferentials)]) {
    if (typeof item.reason !== "string") continue;
    const trimmed = item.reason.replace(/[，,；;]?\s*(?:以免|避免|防止)(?:漏诊|误诊)[^，,。；;]*/gu, "").trim();
    if (trimmed.length >= 2) item.reason = trimmed;
  }
  for (const item of records(western?.candidates)) {
    item.name = records(western?.candidates).indexOf(item) === 0 && primary ? primary.name : deliveredDifferentialName(item.name);
  }
}

/** 「9g」「9 克」读成克数；读不出返回 undefined。 */
function gramsOfDose(dose: unknown): number | undefined {
  const match = typeof dose === "string" ? dose.trim().match(/^(\d+(?:\.\d+)?)\s*(?:g|克)$/iu) : typeof dose === "number" ? [String(dose), String(dose)] : null;
  return match ? Number(match[1]) : undefined;
}

/** 已写在炮制栏里、能并进药名的炮制词（并进去后的名字知识库要认得）。 */
const PREPARATION_PREFIXES = new Set(["煅", "麸炒", "炒", "土炒", "蜜", "炙", "酒", "醋", "盐", "姜", "制", "焦", "煨", "燀"]);

/**
 * 炮制栏的写法并进药名（第四十一轮，r1054 回顾「药味表与方义的药名/炮制不一致」23 份）：模型在炮制栏写「酒炙」「盐炙」「土」「炭」「身」，
 * 药名仍是黄芩、杜仲、白术、棕榈、当归，方义却写「酒炙黄芩」「土白术」「当归身」；甲方面板只显示药名（11.05「便溏用生白术」「炮制不写」）。
 * 按《中国药典》饮片名的写法试几种并法（酒炙→酒黄芩、蜜炙→炙甘草、土→土白术、炭→棕榈炭、身/尾→当归身），取知识库认得、剂量边界有据的那一个。
 */
export function processedNameFromColumn(name: string, processing: string): string | undefined {
  const p = processing.replace(/[（）()\s]/gu, "").replace(/^(?:用|宜)/u, "").replace(/品$/u, "");
  if (!p || name.startsWith(p) || /^生/u.test(p)) return undefined;
  // 药名已是炭药（棕榈炭、大蓟炭）时炮制栏的「煅炭/炒炭」不再并（第四十七轮实测「棕榈炭炭」）。
  if (/炭$/u.test(p) && /炭$/u.test(name)) return undefined;
  const candidates: string[] = [];
  if (/炭$/u.test(p)) candidates.push(`${name}炭`, `${p.replace(/炭$/u, "")}${name}炭`);
  else if (/^(?:身|尾|头|须)$/u.test(p)) candidates.push(`${name}${p}`);
  else if (/^[酒盐醋姜蜜]炙$/u.test(p)) candidates.push(`${p[0]}${name}`, ...(p[0] === "蜜" ? [`炙${name}`] : []), `${p}${name}`);
  else if (/^土(?:炒)?$/u.test(p)) candidates.push(`土${name}`, `土炒${name}`);
  else if (/^(?:炒黄|微炒|清炒)$/u.test(p)) candidates.push(`炒${name}`);
  else if (p === "炒焦") candidates.push(`焦${name}`, `炒${name}`);
  // 炮制栏写「炮」（第四十二轮 new40 m17：药表仍显示裸「附子」）：炮附子，知识库不认时试药典饮片名炮附片。
  else if (p === "炮") candidates.push(`炮${name}`, ...(name.endsWith("子") ? [`炮${name.slice(0, -1)}片`] : []));
  else if (PREPARATION_PREFIXES.has(p)) candidates.push(`${p}${name}`, ...(p === "麸炒" ? [`炒${name}`] : []), ...(p === "蜜" ? [`炙${name}`] : []));
  else return undefined;
  const baseLimit = getTcmHerbDoseLimit(name);
  // 「目录有名」不能证明合并后的饮片可沿用基原药边界。只有合同认可的普通炮制才可回查；
  // 其他品种保留原药和炮制两栏，避免核验的是一种药、显示的是另一种。
  return preferStandardHerbNames(candidates).find((candidate) => candidate !== name && isKnownTcmHerbName(candidate)
    && Boolean(getTcmHerbDoseLimit(candidate) || (baseLimit && ordinaryProcessedBaseHerbName(candidate) === name
      && !getTcmHerbGenerationSafetyProfile(name).isToxic)));
}

/**
 * 交付药名带上炮制：① 模型在 processing 栏写了炮制词（牡蛎+煅）的并进药名（煅牡蛎）；② 没写炮制的生品名按 herb-processing-forms
 *（命名方原文的炮制优先，其次《中药炮制学》按病历与这味药在方中的功用选）。加减行另看所引教材条目原文写的炮制（「加…煅龙骨、煅牡蛎」）。
 * 方义、煎服法、注意事项、加减理由里的生品名同步换掉。改出来的名字都是知识库认得、剂量边界不变的饮片名。
 */
/** 命名方《方剂学》方解里说到这味药的句子（以「。」分句，句中写着药名）。 */
function commentaryClausesFor(formulaName: string, herbName: string): string {
  const commentary = formulaTextbookCommentary(formulaName) || "";
  if (!commentary || !herbName) return "";
  return commentary.split(/[。；]/u).filter((sentence) => sentence.includes(herbName)).join("。");
}

function deliveredProcessedHerbNames(reasoning: Json, options?: DeliveredSurfaceOptions, originalContext: OriginalFormulaContext = {}, finalHerbs: ReadonlySet<Json> = new Set()): void {
  const formula = record(reasoning.formula);
  const recordText = options?.recordText || "";
  const renames = new Map<string, string>();
  const writtenForms = new Map<string, string>();
  const syncHerbToxicity = (herb: Json, nextName: string) => {
    const profile = getTcmHerbGenerationSafetyProfile(nextName);
    herb.isToxic = profile.isToxic;
    if (Array.isArray(herb.verificationReasons)) {
      const kept = herb.verificationReasons.filter(
        (item) => !(typeof item === "string" && /^毒性提示[:：]/u.test(item.trim())),
      );
      herb.verificationReasons = profile.toxicity.length > 0
        ? [...kept, `毒性提示：${profile.toxicity.join("、")}`]
        : kept;
    }
  };
  const rename = (herb: Json, next: string | undefined) => {
    const current = typeof herb.name === "string" ? herb.name.trim() : "";
    if (!current || !next || next === current || !isKnownTcmHerbName(next)) return;
    renames.set(current, next);
    herb.name = next;
    if (next.endsWith(current)) herb.processing = next.slice(0, next.length - current.length);
    syncHerbToxicity(herb, next);
  };
  // 按用途换规格（第四十二轮，herb-processing-forms.purposeProcessedHerbName）：返回 true 表示已处理。改回生品时去掉炮制栏，
  // 方义等处照炮制栏写的「煅石决明」同步改成「石决明」。
  const byPurpose = (herb: Json, name: string, processing: string, purposeText: string): boolean => {
    const decision = purposeProcessedHerbName(name, processing, purposeText, gramsOfDose(herb.dose));
    if (!decision) return false;
    if (decision.prefix === "") {
      // Existing record/purpose rules have priority over a generic list's raw-drug effect.
      const recordChoice = processedHerbName(decision.base, { purposeText: purposeOf(herb), recordText });
      if (recordChoice) return false;
      for (const written of [`${processing}${name}`, `${processing.replace(/(?:炙|用)$/u, "")}${name}`, name]) if (written !== decision.name && written.endsWith(decision.base)) writtenForms.set(written, decision.name);
      if (name !== decision.name) renames.set(name, decision.name);
      herb.name = decision.name;
      herb.processing = null;
      syncHerbToxicity(herb, decision.name);
      return true;
    }
    if (processing) for (const written of [`${processing}${name}`, `${processing.replace(/(?:炙|用)$/u, "")}${name}`]) if (written !== decision.name && written !== name) writtenForms.set(written, decision.name);
    const current = typeof herb.name === "string" ? herb.name.trim() : "";
    if (!current || decision.name === current) return false;
    renames.set(current, decision.name);
    herb.name = decision.name;
    herb.processing = decision.name.endsWith(decision.base) && decision.name !== decision.base ? decision.name.slice(0, decision.name.length - decision.base.length) : herb.processing ?? null;
    syncHerbToxicity(herb, decision.name);
    return true;
  };
  // Source display lists describe a drug, not this prescription's intended use.
  // Never feed them back into purpose-based preparation selection on a second read.
  const sourceDisplay = (herb: Json) => finalHerbs.has(herb) ||
    (typeof herb.name === "string" && typeof herb.function === "string" && isSourceFallbackFunctionDisplay(herb.name, herb.function));
  const purposeOf = (herb: Json) => [sourceDisplay(herb) ? "" : herb.function, herb.prescriptionRole, herb.targetPathogenesis].filter((item) => typeof item === "string").join("；");
  // 来源原文先按本味角色/靶点筛选；不相关的默认展示不能倒推炮制。非原文的明确用意仍按既有教材判据选规格。
  const ownFunction = (herb: Json) => {
    const name = String(herb.name || ""), original = String(herb.function || "");
    const sources = herbFunctionSourceClauses(name);
    const clauses = functionClauses(original);
    const verbatim = clauses.length > 0 && clauses.every((clause) => sources.some((source) => source.text === clause));
    const selected = selectGroundedHerbFunction({ name, role: String(herb.role || ""),
        target: [herb.prescriptionRole, herb.targetPathogenesis].filter((value) => typeof value === "string").join("；"),
        therapy: [record(reasoning.therapy)?.overallMethod, record(reasoning.overview)?.primarySyndrome].join("；"), modelText: original,
        patient: { sex: options?.patientSex, ageYears: options?.herbBoundaryAudience?.ageYears ?? undefined, recordText } });
    const hasUseContext = [herb.prescriptionRole, herb.targetPathogenesis, record(reasoning.therapy)?.overallMethod, record(reasoning.overview)?.primarySyndrome]
      .some((value) => typeof value === "string" && value.trim());
    // A single explicit intended use still governs preparation. With no case target, a single
    // source clause is also the only stated use; a broad display list carries no such authority.
    // 功效栏是模型自己的话时（第七十一轮起照用），炮制规格仍参照按本味病机选出的那条教材原句：两者并在一起看
    //（白术写「健脾燥湿助运」、本味对的是补气健脾 → 炒白术；此前功效栏先被换成教材原句，规格跟着那一句走）。
    if (clauses.length === 1 && !sourceDisplay(herb) && (!verbatim || !hasUseContext)) {
      // 只用于给没写规格的生品选规格；已写了规格的（煅石决明写「收涩止汗」）以它自己的话为准。
      const unprepared = !(typeof herb.processing === "string" && herb.processing.trim());
      return modelAuthoredHerbTextEnabled() && unprepared && !verbatim && hasUseContext && selected.relevant ? `${original}，${selected.text}` : original;
    }
    // Use the same contextual source selection before and after function projection.
    // Otherwise the first read uses a broad model list and the next read changes preparation.
    if (selected.relevant) return selected.text;
    return verbatim || sourceDisplay(herb) ? "" : original;
  };
  for (const candidate of records(formula?.candidates)) {
    const formulaName = typeof candidate.name === "string" ? candidate.name : "";
    for (const herb of records(candidate.herbs)) {
      const name = typeof herb.name === "string" ? herb.name.trim() : "";
      if (!name) continue;
      const liquid = liquidHerbDoseRule(name);
      if (liquid) {
        if (typeof herb.dose === "string") herb.dose = normalizedLiquidHerbDose(name, herb.dose);
        herb.decoctionRequirement = liquid.method;
      }
      if (!rewriteAllowed("ds.processedHerbNames") && !(internalMustProcessHerb(name) && herb.processing)) continue;
      const processing = typeof herb.processing === "string" ? herb.processing.trim() : "";
      // 命名方原书写了炮制的那一味（完带汤「白术（土炒）」）不按用途改。
      const identity = compositionIdentityName(name);
      const originalPrepared = Boolean(formulaName) && governedFormulaOriginalPreparations(formulaName.replace(/(?:加减|化裁|加味)$/u, ""), originalContext).some((entry) => entry.identity === identity && entry.preparation);
      // 命名方《方剂学》方解写到了这味药生用的用途（葛根芩连汤「外解肌表之邪…」）时不按用途加炮制；有毒药「内服须炮制」照旧走下面那条。
      const originalRaw = Boolean(formulaName) && rawFormPurposeStated(name, commentaryClausesFor(formulaName.replace(/(?:加减|化裁|加味)$/u, ""), name));
      if (processing) {
        if (rewriteAllowed("ds.processedHerbNames") && !originalPrepared && byPurpose(herb, name, processing, ownFunction(herb))) continue;
        const toxic = herb.isToxic === true || getTcmHerbGenerationSafetyProfile(name).isToxic;
        // 有毒药只并「内服须炮制」那几味（附子＋制 → 制附子），且已开剂量在并出来那个饮片的上限内（第四十二轮）。
        const mergeable = !toxic || (internalMustProcessHerb(name) && (() => {
          const merged = processedNameFromColumn(name, processing);
          const limit = merged ? getTcmHerbDoseLimit(merged) : undefined;
          const grams = gramsOfDose(herb.dose);
          return Boolean(limit && typeof limit.max === "number" && (grams === undefined || grams <= limit.max));
        })());
        if (mergeable) {
          const next = processedNameFromColumn(name, processing);
          if (next) {
            // 方义里模型照炮制栏写的「酒炙黄芩」「土白术」「当归身」换成交付药名（PREPARED_CHAR_CLASS 的边界挡住了带前缀的写法）。
            for (const written of [`${processing}${name}`, `${processing.replace(/炙$/u, "")}${name}`]) if (written !== next && written !== name) writtenForms.set(written, next);
            rename(herb, next);
          }
        }
        continue;
      }
      if (herb.isToxic === true || getTcmHerbGenerationSafetyProfile(name).isToxic) {
        // 有毒药只走「内服须炮制」这一条（裸写的半夏、天南星、川乌…按用途补成炮制品，剂量须在该炮制品的上限内）。
        if (!originalPrepared) byPurpose(herb, name, "", ownFunction(herb));
        continue;
      }
      // Recorded processing rules and original preparations precede generic purpose preferences.
      const fromRules = processedHerbName(name, { purposeText: purposeOf(herb), recordText, formulaName, formulaContext: originalContext });
      if (fromRules) rename(herb, fromRules);
      else if (!originalPrepared && !originalRaw) byPurpose(herb, name, "", ownFunction(herb));
    }
  }
  // 活动性出血（与开方合同同一个判据 activeBleedingInGroundingText）时不交付酒制品：酒制增强活血（第六十二轮实链 d098：
  // 呕血黑便伴休克前期，十灰散的丹皮交付成「酒牡丹皮」，而十灰散原方丹皮烧灰存性）。改用该药的炭品（知识库有这个品规时），否则用生品。
  if (recordText && activeBleedingInGroundingText(recordText)) {
    for (const candidate of records(formula?.candidates)) {
      for (const herb of records(candidate.herbs)) {
        const current = typeof herb.name === "string" ? herb.name.trim() : "";
        const processing = typeof herb.processing === "string" ? herb.processing.trim() : "";
        const base = current.startsWith("酒") ? current.slice(1) : processing === "酒" || processing === "酒炙" ? current : "";
        if (!base || !isKnownTcmHerbName(base)) continue;
        const charred = `${base}炭`;
        const next = isKnownTcmHerbName(charred) ? charred : base;
        for (const written of [current, `酒${base}`, `酒炙${base}`]) if (written !== next) writtenForms.set(written, next);
        if (current !== next) renames.set(current, next);
        herb.name = next;
        herb.processing = next === charred ? "炭" : null;
        syncHerbToxicity(herb, next);
      }
    }
  }
  for (const row of records(formula?.modifications)) {
    if (row.action !== "加" || typeof row.herbName !== "string" || !row.herbName.trim()) continue;
    const name = row.herbName.trim();
    const liquid = liquidHerbDoseRule(name);
    if (liquid) {
      if (typeof row.doseOrHandling === "string") row.doseOrHandling = normalizedLiquidHerbDose(name, row.doseOrHandling);
      const handling = `${name}${liquid.method}`;
      const riskNote = typeof row.riskNote === "string" ? row.riskNote : "";
      if (!riskNote.includes(handling)) row.riskNote = [riskNote, handling].filter(Boolean).join("；");
    }
    if (!rewriteAllowed("ds.processedHerbNames")) continue;
    const entry = String(record(row.evidence)?.source || "");
    // 教材已明确指定这一炮制品时沿用原品；未写规格的药仍按本例用途选炮制。
    const textbookExplicitForm = record(row.evidence)?.evidenceLevel === "kb_entry" && entry.includes(name) && isGovernedPreparedHerbName(name);
    if (textbookExplicitForm) continue;
    const textbookForm = [...entry.matchAll(new RegExp(`([煅炒焦蜜炙酒醋盐姜制煨]{1,2})${name}`, "gu"))].map((match) => `${match[1]}${name}`)
      .find((form) => isKnownTcmHerbName(form) && getTcmHerbDoseLimit(form));
    const rowPurpose = [row.reason, row.targetPathogenesis].filter((item) => typeof item === "string").join("；");
    const next = textbookForm || processedHerbName(name, { purposeText: rowPurpose, recordText })
      || purposeProcessedHerbName(name, undefined, rowPurpose, gramsOfDose(row.doseOrHandling))?.name;
    if (!next || next === name || !isKnownTcmHerbName(next)) continue;
    renames.set(name, next);
    row.herbName = next;
    if (rewriteAllowed("ds.processedMentions")) for (const key of ["reason", "riskNote"] as const) if (typeof row[key] === "string") row[key] = withProcessedHerbMentions(row[key] as string, new Map([[name, next]]));
  }
  if (!rewriteAllowed("ds.processedMentions") && !activeBleedingInGroundingText(recordText)) return;
  if (renames.size === 0 && writtenForms.size === 0) return;
  const withWrittenForms = (text: string) => [...writtenForms].sort((a, b) => b[0].length - a[0].length)
    .reduce((out, [from, to]) => out.split(from).join(to), text);
  for (const candidate of records(formula?.candidates)) {
    if (typeof candidate.formulaAnalysis === "string") candidate.formulaAnalysis = withProcessedHerbMentions(withWrittenForms(candidate.formulaAnalysis), renames);
    const decoction = record(candidate.decoction);
    if (decoction) for (const key of ["method", "followUpNode"] as const) if (typeof decoction[key] === "string") decoction[key] = withProcessedHerbMentions(withWrittenForms(decoction[key] as string), renames);
  }
  const nonPharma = record(reasoning.nonPharma);
  if (nonPharma && Array.isArray(nonPharma.precautions)) {
    nonPharma.precautions = nonPharma.precautions.map((item) => typeof item === "string" ? withProcessedHerbMentions(withWrittenForms(item), renames) : item);
  }
}

type CompositeSyndromeRule = { primary: string[]; addLocation?: string; requiresNature?: string[]; addNature?: string[]; natureSigns?: string[]; components: string[]; composite: string; addMethod?: string };
const COMPOSITE_SYNDROME_RULES = (compositeSyndromeSource as { rules: CompositeSyndromeRule[] }).rules;

/** 两个证名说的是不是同一个证：国标归一后相同，或只差「两虚、亏虚、俱虚、不足、亏损」的写法（气阴两虚—气阴亏虚、气血两虚—气血不足）。 */
export function sameSyndromeName(left: unknown, right: unknown): boolean {
  const key = (name: unknown) => {
    const text = String(name || "").trim();
    return (resolveNationalStandardTcmSyndromeTerm(text)?.standardTerm || text).replace(/证$/u, "").replace(/(?:两虚|亏虚|俱虚|不足|亏损|虚损)$/u, "虚");
  };
  return Boolean(key(left)) && key(left) === key(right);
}

/**
 * 主证改名后证候鉴别跟着对账（第一一四轮，甲方 100 例 C031、评测病历 K056：肾阴亏虚证定成气阴两虚证，鉴别里仍列着「气阴亏虚证」、
 * 仍写「更支持肾阴亏虚」，评审判前后矛盾）：与旧证名或新证名是同一个证的条目不留；其余条目里点旧证名下结论的半句换成新证名。
 * 三处改名（国标合称、证素晋升、证素闭合）共用。
 */
export function syndromeDifferentialsAfterRename(rows: readonly Json[], from: string, to: string): Json[] {
  const core = (name: string) => name.replace(/证$/u, "");
  const concluding = new RegExp(`(更支持|更符合|更倾向于?|仍属|当属|故属|故为|归为)${core(from).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=[，,。；;、]|$)`, "gu");
  return rows.filter((row) => !sameSyndromeName(row.syndrome, from) && !sameSyndromeName(row.syndrome, to)).map((row) => {
    for (const key of Object.keys(row)) {
      if (key === "syndrome" || typeof row[key] !== "string") continue;
      row[key] = (row[key] as string).split(from).join(to).replace(concluding, (_all, lead: string) => `${lead}${core(to)}`);
    }
    return row;
  });
}

/** Apply the previously grounded rule to the current draft without copying the old analysis. */
export function applyGovernedCompositeName(overview: Json, primary: string, secondaries: readonly string[], composite: string): void {
  overview.primarySyndrome = composite;
  if (secondaries.length) overview.secondarySyndromes = [];
  for (const key of ["tcmDiagnosticRationale", "overallPathogenesis"] as const) {
    if (typeof overview[key] !== "string") continue;
    let prose = String(overview[key]);
    const list = secondaries.join("、");
    if (list) prose = prose.split(`，兼${list}`).join("").split(`兼${list}`).join("");
    for (const name of secondaries) prose = prose.split(`，兼${name}`).join("").split(`兼${name}`).join("").split(name).join(composite);
    overview[key] = prose.split(primary).join(composite);
  }
  if (Array.isArray(overview.tcmDifferentials)) overview.tcmDifferentials = syndromeDifferentialsAfterRename(records(overview.tcmDifferentials), primary, composite);
}

/**
 * 证名跟着辨证依据走（tcm-syndrome-composite-names.source.json 的说明）：模型自己的病位分析里另一脏腑那一条依据有两项以上病历原文
 *（「脾：食欲不振、食后腹胀」），或病性里列了湿且病历肯定记载两项以上湿象，教材单脏证名换成国标合称；依据与鉴别里的旧证名同步换。
 * 兼证正好就是合称里的另一脏腑或另一因素（「心血不足证」兼「脾气虚证」→ 心脾两虚证；「脾虚证」兼「湿阻证」→ 脾虚湿困证）时合成合称、
 * 去掉这条兼证：兼证已过辨证要点核对，不再要求病位依据条数（第四十轮，11.05 病历3 复测一次得心脾两虚证、一次得「心血不足证＋脾气虚证」）。
 * 多条兼证须全部属同一合称，且另一脏或病性有成组证据。返回改名；没改返回 undefined。
 */
/**
 * 合称改名不得让已签名的方剂锁定失效（第五十三轮）：M03 在原证名下核过「这张方对证」（namedFormulaPositiveSufficiencyIssue），
 * 合称改名在其后发生；开方阶段按交付的证名重核同一判据，不过就作废整页（甲方 10.29 病历 c22：心肺气虚证兼血虚证下锁定七福饮，
 * 交付改成气血两虚证，开方合同判七福饮正向充分性不足，M04 改不了 M03，整页退成无剂量页）。第五十五轮起改名后不成立时按合称重选锁定方（八珍汤），找不到可锁定的替代才不改名。
 */
function compositeFormulaRelock(reasoning: Json, primary: string, secondaries: readonly string[], composite: string, recordText: string): { formulaNames: string[] } | null | undefined {
  return formulaRelockAfterSyndromeRewrite(reasoning, (copy) => applyGovernedCompositeName(record(copy.overview)!, primary, secondaries, composite), recordText);
}

// 仅读取候选和病历，v1 改名与 v2 模型核对共用规则表和分组门槛。
function* groundedCompositeRules(reasoning: Json, recordText: string, requireGrouped: boolean, currentOnly = false) {
  const overview = record(reasoning.overview);
  const pathogenesis = record(reasoning.pathogenesis);
  const primary = typeof overview?.primarySyndrome === "string" ? overview.primarySyndrome.trim() : "";
  if (!overview || !pathogenesis || !primary || !recordText) return undefined;
  const secondaries = Array.isArray(overview.secondarySyndromes)
    ? overview.secondarySyndromes.filter((item): item is string => typeof item === "string" && Boolean(item.trim())).map((item) => item.trim())
    : [];
  const nature = record(pathogenesis.natureDifferentiation);
  const natures = [nature?.items, nature?.rootDeficiency, nature?.branchExcess].flatMap((list) => Array.isArray(list) ? list.filter((item): item is string => typeof item === "string") : []).join("、");
  const details = records(record(pathogenesis.locationDifferentiation)?.details);
  // 新的模型核对只采纳本次、无冲突的记录。“腹胀”和“食后腹胀”不能算两次。
  const distinct = (items: string[]) => items.filter(item => !items.some(other => other !== item && other.includes(item)));
  const current = (sign: string) => sign.length >= 2 && recordedFindingReading(recordText, sign) === "affirmed" && quoteHasCurrentOccurrence(recordText, sign);
  const groundedFindings = (basis: unknown) => String(basis || "").split(/[、，,；;。]/u).map((item) => item.trim()).filter((item) => item.length >= 2 && recordText.includes(item) && recordedFindingReading(recordText, item) === "affirmed");
  for (const rule of COMPOSITE_SYNDROME_RULES) {
    if (!rule.primary.includes(primary)) continue;
    // 已明确断言同一合称时也可进入成组表现和方剂充分性检查。
    const rationaleNamesBoth = Boolean(rule.addMethod && rationaleNamesComposite(String(overview.tcmDiagnosticRationale || ""), rule.composite));
    if (requireGrouped && rule.addMethod && !rationaleNamesBoth) continue;
    // A previously verified secondary can supply the other component. Further
    // secondaries may be absorbed only if each denotes a governed component.
    const canonical = (name: string) => resolveNationalStandardTcmSyndromeTerm(name)?.standardTerm || name;
    const components = secondaries.length ? new Set(rule.components.map(canonical)) : undefined;
    if (secondaries.some(name => !components?.has(canonical(name)))) continue;
    const namedOther = !requireGrouped && secondaries.length === 1 && secondaries.some(name => rule.addLocation
      ? canonical(name).includes(rule.addLocation) : rule.addNature?.some(item => name.includes(item)));
    const evidenceNatures = [natures, ...secondaries].join("、");
    if (rule.requiresNature && !rule.requiresNature.every(item => evidenceNatures.includes(item))) continue;
    const extraSigns: string[] = [];
    if (rule.addLocation && !namedOther) {
      const own = details.filter((detail) => typeof detail.location === "string" && detail.location.includes(rule.addLocation!) && !rule.primary.some((name) => name.startsWith(String(detail.location))));
      if (!own.some((detail) => {
        const findings = groundedFindings(detail.basis);
        const witnesses = currentOnly ? distinct(findings.filter(current)) : findings;
        if (new Set(witnesses).size < 2) return false;
        extraSigns.push(...witnesses);
        return true;
      })) continue;
    }
    if (rule.addNature && !namedOther) {
      if (!rationaleNamesBoth && !rule.addNature.some((item) => natures.includes(item))) continue;
      const signs = (rule.natureSigns || []).filter((sign) => recordText.includes(sign) && ["affirmed", "conflicting"].includes(recordedFindingReading(recordText, sign)));
      // 湿的表现与病性栏补齐用同一张表（tcm-analysis-element-closure 的 recordSigns，《中医诊断学》湿淫证证候表现）：本规则原列的
      // 苔腻、困重、脘痞之外，面浮肢肿、便溏、脉濡也算（第四十六轮 n20、m23 经行泄泻·脾虚证：浮肿、溏泄、脉濡缓，无苔腻）。
      const closure = rule.addNature.includes("湿") ? recordExcessSigns(recordText, "damp") : [];
      const closureSigns = currentOnly ? distinct(closure.map(row => row.sign).filter(current)) : closure.map(row => row.sign);
      const distinctSigns = distinct(currentOnly ? signs.filter(current) : signs);
      if (new Set(distinctSigns).size < 2 && closureSigns.length < MIN_RECORD_SIGNS) continue;
      extraSigns.push(...distinctSigns, ...closureSigns);
    }
    if (!resolveNationalStandardTcmSyndromeTerm(rule.composite)) continue;
    yield { rule, primary, secondaries, overview, nature, rationaleNamesBoth, extraSigns, current };
  }
}

export function compositeSyndromeRename(reasoning: Json, recordText: string, requireGrouped = false): { from: string; to: string } | undefined {
  for (const { rule, primary, secondaries, overview, nature, rationaleNamesBoth, extraSigns } of groundedCompositeRules(reasoning, recordText, requireGrouped)) {
    // 改名后锁定方不再对证时按合称重选（第五十五轮，甲方 10.29 c22 气血两虚）；找不到可锁定的替代才不改名（第五十三轮的防作废）。
    const relock = compositeFormulaRelock(reasoning, primary, secondaries, rule.composite, recordText);
    if (relock === null) continue;
    applyGovernedCompositeName(overview, primary, secondaries, rule.composite);
    if (relock) applyFormulaRelock(reasoning, relock);
    // 去掉同义条目后鉴别不足两条：把原来的主证列为鉴别，写明多出来的是哪几项表现（改名依据的就是这几项病历原文）。
    const shown = [...new Set(extraSigns)].slice(0, 3);
    if (Array.isArray(overview.tcmDifferentials) && overview.tcmDifferentials.length < 2 && !secondaries.length && shown.length >= 2) {
      const row = textbookRowForSyndrome(String(overview.tcmDiseaseName || ""), primary);
      const manifestation = String(row?.manifestations || "").split(/[，,；;。]/u).map((item) => item.trim()).filter(Boolean).slice(0, 5).join("，");
      overview.tcmDifferentials = [...overview.tcmDifferentials, {
        syndrome: primary, reason: `同有${primary.replace(/证$/u, "")}的表现`,
        distinguishingPoints: `本例另见${shown.join("、")}，${rule.addNature ? `兼有${rule.addNature[0]}` : `兼及${rule.addLocation}`}，更支持${rule.composite.replace(/证$/u, "")}`,
        ...(manifestation ? { typicalManifestation: manifestation } : {}), nextCheck: `核实${shown[0]}的轻重与持续时间`,
      }];
    }
    for (const row of records(record(reasoning.pathogenesis)?.uncertainties)) for (const key of ["item", "reason", "affects"]) {
      if (typeof row[key] === "string") row[key] = (row[key] as string).split(primary).join(rule.composite);
    }
    // 气阴两虚、气血两虚这类合称多出的证素要有对应治法（第五十一轮）：总治法里还没有这一项时补在末尾。
    const therapy = record(reasoning.therapy);
    if (rule.addMethod && therapy && typeof therapy.overallMethod === "string") {
      // 同一治法的常见写法（补气＝益气，补血＝养血，滋阴＝养阴）都算已有。
      const SAME_METHOD: Record<string, string[]> = { 益气: ["益气", "补气"], 养血: ["养血", "补血"], 养阴: ["养阴", "滋阴"] };
      const head = rule.addMethod.slice(0, 2), tail = rule.addMethod.slice(2);
      const method = therapy.overallMethod.trim();
      const has = (part: string) => (SAME_METHOD[part] || [part]).some((form) => method.includes(form));
      if (!(has(head) && has(tail))) {
        const ordered = rationaleNamesBoth ? [rule.addMethod, method] : [method, rule.addMethod];
        therapy.overallMethod = ordered.filter(Boolean).join("，");
      }
      overview.overallTherapy = therapy.overallMethod;
      if (nature && rule.addNature) {
        for (const key of ["items", "rootDeficiency"]) {
          nature[key] = [...new Set([...(Array.isArray(nature[key]) ? nature[key] : []), ...rule.addNature])];
        }
      }
    }
    return { from: [primary, ...secondaries].join("兼"), to: rule.composite };
  }
  return undefined;
}

/**
 * 出处栏不写教材（deliveredFormulaSource）：方的出处、基础方出处、药味依据里「方名：《书名》」三处同一口径（第四十五轮）。
 */
function withoutTextbookFormulaSources(reasoning: Json): void {
  const formula = record(reasoning.formula);
  for (const candidate of records(formula?.candidates)) {
    const formulaSource = record(candidate.formulaSource);
    const named = String(candidate.name || "").replace(/(?:加减|加味)$/u, "");
    const fix = (value: unknown, name: string): unknown => {
      if (typeof value !== "string") return value;
      // 「参附龙牡救逆汤：《中医儿科学》」「《中医儿科学》。」两种写法。
      // 只换整栏就是一个教材书名的写法；「《中医内科学》X证代表方」说的是教材把它列为代表方，另有判据（第十九轮）。
      const pair = value.match(/^([^：:]{2,20})[：:]\s*(《[^》]+》)[。]?$/u);
      if (pair && sourceIsTextbook(pair[2])) return `${pair[1]}：${deliveredFormulaSource(pair[1], pair[2])}`;
      const bare = value.trim().match(/^(《[^》]+》)([。]?)$/u);
      if (bare && sourceIsTextbook(bare[1])) return `${deliveredFormulaSource(name, bare[1])}${bare[2]}`;
      return value;
    };
    if (formulaSource) formulaSource.source = fix(formulaSource.source, named);
    for (const base of records(candidate.baseFormulas)) base.source = fix(base.source, String(base.name || named));
    for (const herb of records(candidate.herbs)) {
      const evidence = record(herb.evidence);
      if (evidence) evidence.source = fix(evidence.source, named);
    }
  }
}

/**
 * 流派按书锁的方（「润肠丸（《脾胃论》）」，第七十四轮）只在锁定字段里带书名；候选方名、出处标签、方义与适用说明里写方名本身
 *（出处另有出处字段）。开方模型与几处方名回填会照抄锁定写法，交付前统一去掉。
 */
function withoutBookQualifiedLockNamesInDisplay(reasoning: Json): void {
  const overview = record(reasoning.overview);
  const qualified = (Array.isArray(overview?.recommendedFormulaNames) ? overview.recommendedFormulaNames : [])
    .filter((name): name is string => typeof name === "string" && /《[^》]+》[）)]$/u.test(name));
  if (!qualified.length) return;
  const plain = (text: string) => qualified.reduce((value, name) => value.split(name).join(formulaNameWithoutBook(name)), text);
  for (const candidate of records(record(reasoning.formula)?.candidates)) {
    for (const key of ["name", "formulaAnalysis", "applicable"] as const) {
      if (typeof candidate[key] === "string") candidate[key] = plain(candidate[key] as string);
    }
    const source = record(candidate.formulaSource);
    if (source && typeof source.source === "string") source.source = plain(source.source);
  }
}

function deliveredPrescribe(reasoning: Json, options?: DeliveredSurfaceOptions, finalHerbs?: ReadonlySet<Json>): void {
  if (rewriteAllowed("ds.formulaSources")) withoutTextbookFormulaSources(reasoning);
  // 开方结果里带着辨证阶段的副本：同一口径再投影一次（调用方回传的是已投影的那份，幂等）。
  deliveredDiagnose(reasoning);
  const formula = record(reasoning.formula);
  const priorOverview = record(reasoning.overview);
  const textbookRow = textbookRowForSyndrome(String(priorOverview?.tcmDiseaseName || ""), String(priorOverview?.primarySyndrome || ""));
  // 方的身份是方名加出处：教材行写了代表方出处的，原方按那本书认（原方组成表）。
  // 辨证阶段按书锁的流派方（「润肠丸（《脾胃论》）」，第七十四轮）：原方按那本书认，不按教材行或方名默认的另一本书。
  const lockedNames = Array.isArray(priorOverview?.recommendedFormulaNames) ? priorOverview.recommendedFormulaNames.filter((name): name is string => typeof name === "string") : [];
  const lockedBook = lockedNames.length === 1 ? lockedNames[0].match(/《([^》]{2,80})》/u)?.[1] : undefined;
  const originalContext: OriginalFormulaContext = { textbookRowId: textbookRow?.id, ...(lockedBook ? { book: lockedBook } : {}) };
  const direction = typeof priorOverview?.recommendedFormulaDirection === "string" ? priorOverview.recommendedFormulaDirection.trim() : "";
  // 炮制品写进药名（2026-11-08 第三十七轮，甲方 11.05：便溏用生白术、完带汤原方写白术山药、汗出加减用生牡蛎；面板只显示药名，
  // processing 栏它不读，「没看到白术、山药等的炮制品，是默认使用生品吗」）。见 deliveredProcessedHerbNames。
  // 功效栏先定稿、再按功效选炮制规格（第四十六轮：先选规格时看的是模型原话，功效栏随后被换成知识库功效，同一结果再投影一次
  // 牛膝就按「补肝肾，强筋骨」改成酒牛膝——投影不幂等，辨证页与开方页、复用的旧结果对不上；test:r1019-round4-decoction 3.2）。
  if (rewriteAllowed("ds.herbFunction")) for (const candidate of records(formula?.candidates)) {
    if (m04FinalContentPolicy().enabled && m04FinalContentPolicy().functions === "on") continue;
    // 内服方的药味功效栏不印「外用＋功效」小句（补骨脂「外用消风祛斑」，留出例 S054）：模型照抄知识库原文时也会带上。
    // 外洗、外敷、熏洗类方子不动。
    const decoctionText = JSON.stringify(candidate.decoction ?? "");
    if (!/外洗|外敷|熏洗|坐浴|外涂|湿敷/u.test(decoctionText)) {
      for (const herb of records(candidate.herbs)) {
        if (typeof herb.function !== "string" || !/外用|外治|外敷/u.test(herb.function)) continue;
        const clauses = herb.function.split(/[，,；;]/u).map((clause) => clause.trim()).filter(Boolean);
        const kept = clauses.filter((clause) => !isExternalUseEfficacyClause(clause));
        if (kept.length > 0 && kept.length < clauses.length) herb.function = kept.join("，");
      }
    }
    // 药味功效栏里知识库与核对词典都不给这味药的说法去掉（黄柏「滋阴清热」→「清热」、黄连「舒肝和胃」、益智「益气」、
    // 桔梗「载药下行」）；整栏都没依据时换成知识库的功效短语。知识库里没有这味药时不动。
    for (const herb of records(candidate.herbs)) {
      if (typeof herb.function !== "string" || !herb.function.trim()) continue;
      // 功效栏是兜底占位句（「佐药，本方中的具体配伍作用需医生结合方义复核」）而知识库有该药功效时，交付知识库功效（2026-10-18 留出集 S145
      // 赤小豆：库里有「利水消肿，解毒排脓」，只因与本方治法对不上被换成了占位句）。库里也没有时照留。
      if (/需医生结合方义复核/u.test(herb.function)) {
        const plain = getTcmHerbFunctionDisplayText(String(herb.name || ""), String(herb.role || ""), "", "", false);
        if (plain && !/需医生结合方义复核/u.test(plain)) {
          herb.function = conciseHerbFunctionLabel(plain, 2);
          continue;
        }
        // 知识库与核对词典都没有这味药的功效（冬瓜子、藕汁、益智，2026-10-20 第八轮 X-G-2326、X-C-0072）：占位句是流程用语，不留给医生。
        // 用方义里讲这味药自己的那半句；方义里也没有时功效栏留空。
        const written = herbFunctionFromFormulaAnalysis(typeof candidate.formulaAnalysis === "string" ? candidate.formulaAnalysis : "", String(herb.name || ""));
        herb.function = written ? conciseHerbFunctionLabel(written, 2) : "";
        continue;
      }
      const knowledge = herbFunctionKnowledgeForDisplay(String(herb.name || ""));
      const unsupported = herbFunctionClaimUnsupportedPhrases(herb.function, knowledge);
      // 逐句去：一句去掉无依据的词之后，剩下的还得自己是一条功效（落在功效概念组里，或就是知识库原文的一段），否则整句去掉。
      // 此前只抠掉词本身，「补益肝肾，强健腰膝」去掉「补益」剩「肝肾」（2026-10-18 甲方标准病历 6 川牛膝，三次生成里两次）。
      // 两句只是字序不同的（「滋阴补血，补血滋阴」）只留一句。
      const seen = new Set<string>();
      // 剩下的半句要是知识库里某一项本身或它的开头才算（石菖蒲「开窍」是「开窍豁痰」的开头，算；「肝肾」只是「补肝肾」的后半，不算）。
      const knowledgeItems = new Set(knowledge.split(/[，,；;、]/u).map((item) => item.trim()).filter(Boolean));
      const originalClauses = herb.function.split(/[，,；;、]/u).map((clause) => clause.trim()).filter(Boolean);
      const clauses = herb.function.split(/[，,；;、]/u).map((clause) => clause.trim()).flatMap((clause) => {
        // 讲配伍分工的小句（「制约温补」「防疏风伤阴」「使祛风不伤正」）说的是与别的药的关系，不是这味药的功效，不动。
        if (/^(?:制约|防|使|配|协调|佐制|监制|以防)/u.test(clause)) {
          const fingerprint = [...clause].sort().join("");
          if (seen.has(fingerprint)) return [];
          seen.add(fingerprint);
          return [clause];
        }
        // 无依据的词只能从小句的头或尾去掉（「滋阴清热」→「清热」）；夹在中间的（「补气以养心神」「健脾益气兼能止泻」）去掉会留下残句，整句不留。
        let rest = clause;
        for (let changed = true; changed;) {
          changed = false;
          for (const phrase of unsupported) {
            if (rest.startsWith(phrase)) { rest = rest.slice(phrase.length); changed = true; }
            else if (rest.endsWith(phrase)) { rest = rest.slice(0, -phrase.length); changed = true; }
          }
        }
        rest = rest.trim();
        if (unsupported.some((phrase) => rest.includes(phrase))) return [];
        if (!/[\u4e00-\u9fff]{2,}/u.test(rest)) return [];
        // 去掉无依据的词后剩下的半句已被同栏另一句包含（「滋阴清热」去「滋阴」剩「清热」，同栏已有「清热燥湿」）时不重复留。
        if (rest !== clause && originalClauses.some((other) => other !== clause && other.length > rest.length && other.includes(rest))) return [];
        if (rest !== clause && (/^[以而并及与和兼助]|[以而并及与和兼助]$/u.test(rest) ||
          (!herbFunctionPhraseRecognized(rest) && ![...knowledgeItems].some((item) => item.startsWith(rest))) ||
          // 剩下的半句自己也要有依据（白薇「健脾益气」去「益气」剩「健脾」，第四十六轮）。
          (herbFunctionPhraseRecognized(rest) && !herbFunctionPhraseSupported(rest, knowledge)))) return [];
        const fingerprint = [...rest].sort().join("");
        if (seen.has(fingerprint)) return [];
        seen.add(fingerprint);
        return [rest];
      });
      // 没有要去的词、也没有重复句时原样留（分隔符等不动）。
      if (unsupported.length === 0 && clauses.length === herb.function.split(/[，,；;、]/u).filter((clause) => clause.trim()).length) continue;
      // 整栏都去掉时换成知识库功效（与上面占位句那一支同一取法，再投影一次结果不变）；知识库也给不出时照留原文。
      // 治法对不上时展示取法会给空串，再退到知识库功用的前几条（分类标签「…药」不算）。
      const plain = clauses.length > 0 ? "" : getTcmHerbFunctionDisplayText(String(herb.name || ""), String(herb.role || ""), "", "", false) ||
        [...knowledgeItems].filter((item) => !/药$/u.test(item) && !/外用/u.test(item)).slice(0, 3).join("，");
      // 知识库兜底取前几条时同一功效的两种写法常连着出现（石膏「清热泻火，清热降火」、栀子「清热解毒，清热利尿，清热利湿」、
      // 苦杏仁「祛痰止咳，止咳平喘，降气止咳平喘」，2026-10-19 H 集 0461、17949、597）：近义只留一条，最多两条（conciseHerbFunctionLabel）。
      const dedupedPlain = conciseHerbFunctionLabel([...new Map(plain.split(/[，,]/u).map((item) => item.trim()).filter(Boolean)
        .map((item) => [[...item].sort().join(""), item] as const)).values()].join("，"), 2);
      herb.function = clauses.length > 0
        ? clauses.join("，")
        : dedupedPlain && !/需医生结合方义复核/u.test(dedupedPlain) ? dedupedPlain : herb.function;
    }
    // 功效栏最后整理一遍（模型写的与知识库兜底的都过）：括注与小句开头的连接字去掉、近义重复只留一条（conciseHerbFunctionLabel）；
    // 不是调和药的「调和诸药」去掉（withoutUnsupportedHarmonizingClause：茯神、五味子作使药写成「…，调和诸药」）。
    for (const herb of records(candidate.herbs)) {
      if (typeof herb.function !== "string" || !herb.function.trim() || /需医生结合方义复核/u.test(herb.function)) continue;
      const name = String(herb.name || "");
      herb.function = conciseHerbFunctionLabel(withoutUnsupportedHarmonizingClause(name, herb.function,
        `${herbFunctionKnowledgeForDisplay(name)}；${getTcmHerbFunctionText(name)}`));
    }
  }
  deliveredProcessedHerbNames(reasoning, options, originalContext, finalHerbs);
  // Resolve preparations against the functions that will actually be delivered, in this same
  // pass. A model's “健脾益气以资生血” must not defer the 炒白术 decision until the next read.
  const functionPolicy = m04FinalContentPolicy();
  if (rewriteAllowed("ds.finalFacts") && functionPolicy.enabled && functionPolicy.functions === "on") {
    const grounded = projectGroundedHerbFunctions(reasoning, { sex: options?.patientSex, ageYears: options?.herbBoundaryAudience?.ageYears ?? undefined, recordText: options?.recordText });
    const groundedCandidates = records(record(grounded.formula)?.candidates);
    records(formula?.candidates).forEach((candidate, index) => records(candidate.herbs).forEach((herb, herbIndex) => {
      herb.function = records(groundedCandidates[index]?.herbs)[herbIndex]?.function ?? herb.function;
    }));
    deliveredProcessedHerbNames(reasoning, options, originalContext, finalHerbs);
  }
  for (const candidate of records(formula?.candidates)) {
    // 名实相符（2026-10-19 M 集 Claude 评审：「乌头汤加减」方中无川乌、「沙参麦冬汤加减」无沙参）：方名承载药不在处方里的那张方
    // 不再用它命名——多为系统不编制用量、要求不写进药味表的毒性或品种未定的味（制川乌、朱砂、沙参）。合方去掉那一张；
    // 一张不剩时与服务端剥名同一形态（自拟方、formulaNames 与 baseFormulas 为空、self_devised），出处栏写自拟方。
    // 判据见 formulaNameWithIdentityHerbsPresent；方义开头随后按最终方名改（withOpeningMatchingFormulaName）。
    // 放在改回教材代表方之前：去掉名实不符的方名后，辨证阶段推荐的那张方若确在处方里，下面照常改回（再投影一次结果不变）。
    const identityName = (name: string) => formulaNameWithLockedBook(name, lockedNames);
    const displayName = String(candidate.name || "");
    const hasQualifiedIdentity = formulaNameComponents(displayName).some((name) => identityName(name).includes("《"));
    if (rewriteAllowed("ds.identityPruning") && typeof candidate.name === "string") {
      const renamed = formulaNameWithIdentityHerbsPresent(candidate.name, records(candidate.herbs).map((herb) => String(herb.name || "")), lockedNames);
      if (renamed) {
        const droppedNames = new Set(renamed.dropped.map((item) => item.formula));
        const keptName = (value: unknown) => typeof value === "string" && !droppedNames.has(formulaNameWithoutBook(value.trim()).replace(/(?:加减|化裁|加味)$/u, ""));
        candidate.name = renamed.name;
        if (Array.isArray(candidate.formulaNames)) candidate.formulaNames = candidate.formulaNames.filter(keptName);
        if (Array.isArray(candidate.baseFormulas)) candidate.baseFormulas = records(candidate.baseFormulas).filter((base) => keptName(base.name));
        if (renamed.kept.length === 0) {
          candidate.constructionType = "self_devised";
          candidate.identityDeclassified = true;
          const prevDeclassified = Array.isArray(candidate.declassifiedFromFormulaNames)
            ? candidate.declassifiedFromFormulaNames.filter((item): item is string => typeof item === "string")
            : [];
          candidate.declassifiedFromFormulaNames = [...new Set([...prevDeclassified, ...droppedNames])];
          if (typeof candidate.formulaAnalysis === "string") {
            candidate.formulaAnalysis = withoutWithheldBaseIngredientNote(candidate.formulaAnalysis);
          }
        } else if (typeof candidate.constructionType === "string") {
          candidate.constructionType = renamed.kept.length === 1 ? "single_base" : "combined";
        }
        const sourceRecord = record(candidate.formulaSource);
        if (sourceRecord && typeof sourceRecord.source === "string") {
          const entries = sourceRecord.source.split(/[；;]/u).map((item) => item.trim()).filter(Boolean)
            .filter((item) => ![...droppedNames].some((formula) => item.startsWith(`${formula}：`) || item.startsWith(`${formula}:`)));
          sourceRecord.source = renamed.kept.length === 0 || entries.length === 0 ? "自拟方" : entries.join("；");
          if (renamed.kept.length === 0) {
            sourceRecord.evidenceLevel = "model_inference";
            sourceRecord.confidence = "中";
          }
        }
      }
    }
    // 两个阶段方名一致（甲方 10.12 测评「方剂名称前后不一致」）：辨证阶段定的是教材代表方、处方确实以该方组成为主体
    //（教材组成过半在方中），而方名在开方阶段被改成了别的名字或「本例辨证组方」时，方名用辨证阶段定下的那个。
    // 组成没有过半时不改名——那时方子确实不是这张方，名字照实。
    // 合方的教材行（「四妙散合宣痹汤」）：开方阶段的方名只写了其中一张（「宣痹汤加减」）、辨证阶段推荐方向里的几张处方组成都过半时，
    // 同样用辨证阶段的方名（2026-10-20 第八轮，留出例 S145：两个阶段方名不一致）。只写了一张、另一张组成不过半的不动。
    const directedFormulas = !hasQualifiedIdentity && textbookRow && direction
      ? textbookRow.formulas.filter((name) => direction.includes(name) && !identityName(name).includes("《"))
      : [];
    const namedFormulas = textbookRow ? textbookRow.formulas.filter((name) => String(candidate.name).includes(name)) : [];
    const partlyNamed = namedFormulas.length > 0 && namedFormulas.length < directedFormulas.length && namedFormulas.every((name) => directedFormulas.includes(name));
    if (rewriteAllowed("ds.textbookFormula") && textbookRow && direction && directedFormulas.length > 0 &&
      typeof candidate.name === "string" && (namedFormulas.length === 0 || partlyNamed)) {
      const herbs = records(candidate.herbs).map((herb) => String(herb.name || ""));
      // 只认辨证阶段推荐方向里写到的那几张：教材一行常列两张方分治两种偏向（尿浊·肾虚不固证「偏肾阴虚者知柏地黄丸；偏肾阳虚者
      // 鹿茸补涩丸」），推荐方向写的是鹿茸补涩丸，处方也是温肾固涩，却因熟地、山萸肉、山药、茯苓占了知柏地黄丸一半组成被改名成
      //「知柏地黄丸加减」（2026-10-19 M 集 RobustSDT-single_0280，评审：方中无知母、黄柏）。
      const directed = directedFormulas;
      const covered = textbookFormulasCoveredByPrescription({ ...textbookRow, formulas: directed }, herbs);
      if (covered.length > 0 && (!partlyNamed || covered.length === directed.length)) {
        // 合方只有其中一张的组成在处方里时，方名只写那一张（「龙胆泻肝汤合萆薢渗湿汤加减」而方中没有后者的药）。
        const allCovered = covered.length === directed.length;
        candidate.name = allCovered ? (/加减$/.test(direction) ? direction : `${direction}加减`) : `${covered.join("合")}加减`;
        const sourceRecord = record(candidate.formulaSource);
        // 出处写方剂的原书（方剂目录里有的按目录），目录没有收的方才注明是哪本教材哪一证的代表方。
        // 此前一律写教材（「三子养亲汤：《中医内科学》咳嗽·痰湿蕴肺证代表方」），原书应为《韩氏医通》（2026-10-13 独立评审）。
        if (sourceRecord) {
          const textbookNote = textbookSourceNote(textbookRow);
          sourceRecord.source = covered
            // 编译目录没有这首方时，名录里与教材组成逐味相同的那一条是原书（加味四物汤《金匮翼》卷五，2026-10-19 甲方标准病历 3）；
            // 都没有时才写教材。
            // 组成与教材对不上的同名异方不用；国家经典名方目录、同方另一剂型也查（textbookFormulaOriginalSource，2026-10-19 化肝煎、十全大补丸）。
            .map((name) => `${name}：${textbookFormulaOriginalSource(name, textbookBaseIngredients(textbookRow, [name]), textbookCompositionOptions(textbookRow)) || textbookNote}`)
            .join("；");
        }
        // 方义里的方名此前被当作「自拟方不得自称成方」替换成了「本方案」，随方名一起还原。
        if (typeof candidate.formulaAnalysis === "string") {
          // 方名已随辨证阶段改回教材代表方，方义开头「本方为自拟方」改成以该方为基础（与方名同一判据，见 withOpeningMatchingFormulaName；
          // 此前把「自拟方」三字换成「以X加减」，开头成了「本方为以虎潜丸加减」，H 集 10322 等三例）。句中其余「故自拟组方」随之改掉。
          const label = covered.join("合");
          candidate.formulaAnalysis = withOpeningMatchingFormulaName(candidate.formulaAnalysis, String(candidate.name)).text
            .replace(/(?<!本方[为系乃属])自拟(?:组方|方剂|一方|方)/g, `以${label}加减`);
        }
      }
    }
    // 方名本来就是辨证阶段定的教材代表方（「竹叶石膏汤加减」），处方以该方组成为主体（教材组成过半在方中）时，出处写这首方的原书，
    // 与上面改名时同一取法：
    //  · 按证去掉其中几味（胃火上逆去人参、粳米）不足八成、出处核验没有通过，出处栏写着「当前可核验依据不足」
    //   （2026-10-19 留出例 S046，评审：竹叶石膏汤出《伤寒论》，知识库目录即有）；
    //  · 此前写成了教材（「《中医内科学》头痛·血虚头痛代表方」）而名录里有与教材组成逐味相同的原书条目（加味四物汤《金匮翼》卷五，
    //    甲方标准病历 3）。已是原书的不动，再投影结果不变。
    if (!hasQualifiedIdentity && textbookRow && typeof candidate.name === "string" && textbookRow.formulas.some((name) => String(candidate.name).includes(name))) {
      const sourceRecord = record(candidate.formulaSource);
      const covered = textbookFormulasCoveredByPrescription(textbookRow, records(candidate.herbs).map((herb) => String(herb.name || "")))
        .filter((name) => String(candidate.name).includes(name));
      if (sourceRecord && covered.length > 0) {
        const current = typeof sourceRecord.source === "string" ? sourceRecord.source : "";
        const textbookNote = textbookSourceNote(textbookRow);
        const next = covered.map((name) => `${name}：${textbookFormulaOriginalSource(name, textbookBaseIngredients(textbookRow, [name]), textbookCompositionOptions(textbookRow)) || textbookNote}`).join("；");
        const placeholder = !current.trim() || /证据不足|依据不足|待检索|待核验|内部证据缺口|EVIDENCE_GAP/u.test(current);
        const upgradesTextbookNote = /代表方/u.test(current) && !/代表方/u.test(next);
        // 编译目录没有这首方、出处是按方名从名录里取的同名异方（加味四物汤《朱氏集验方》卷十，五味），而名录里有与教材组成
        // 逐味相同的原书（《金匮翼》卷五）：换成后者（2026-10-19 甲方标准病历 3 第三轮复测两次判「同名异方的出处」）。
        // 编译目录有这首方（竹叶石膏汤《伤寒论》）而出处取成了组成更像的同名后世方（《症因脉治》卷一，多一味知母）时同理：
        // 教材代表方指的是编译目录那一首（2026-10-19 留出例 S046 第三轮复测）。处方确以它为主体（covered 已要求组成过半）。
        const homonymSource = covered.some((name) => {
          const preferred = textbookFormulaOriginalSource(name, textbookBaseIngredients(textbookRow, [name]), textbookCompositionOptions(textbookRow));
          if (!preferred || current.includes(preferred)) return false;
          // 同一本书的不同写法（《外台》与《外台秘要》）不算换书：书名里任一相邻两字已在现有出处里就不动。
          const title = preferred.replace(/[《》\s]/gu, "").replace(/卷.*$/u, "");
          return ![...title].slice(0, -1).some((_, index) => current.includes(title.slice(index, index + 2)));
        });
        // 出处是受治理条目的书、而那一条与教材组成对不上（同名异方，textbookFormulaOriginalSource 不认它）、名录里也找不到教材那一首：
        // 写教材出处，不署一本组成不同的书（四七汤：受治理条目《局方》人参、官桂、半夏、甘草；教材的四七汤是半夏、厚朴、茯苓、苏叶、
        // 姜、枣，2026-10-19 M 集 RobustSDT-single_0061）。
        const governedHomonym = covered.some((name) => {
          const reference = formulaCompilationReferences([name])[0];
          return Boolean(reference?.source) && current.includes(reference!.source) &&
            textbookFormulaGovernedEntryIsHomonym(name, textbookBaseIngredients(textbookRow, [name]), textbookCompositionOptions(textbookRow));
        });
        if (placeholder || upgradesTextbookNote || homonymSource || governedHomonym) sourceRecord.source = next;
      }
    }
    // 方名是目录里的成方（组成标志药都在）、出处栏却写「自拟方」（2026-10-24 C063：辨证阶段走中性证名、选方写「辨证组方」，开方时模型用了
    // 香砂六君子汤加减，出处仍按自拟方，评审判出处有误）：出处按编译目录补上这首方的书。
    {
      const sourceRecord = record(candidate.formulaSource);
      const finalName = typeof candidate.name === "string" ? candidate.name.trim() : "";
      const baseName = finalName.replace(/(?:加减|化裁|加味)$/u, "");
      if (sourceRecord && /^(?:自拟方)?$/u.test(String(sourceRecord.source || "").trim()) && baseName && !SELF_COMPOSED_NAME.test(finalName) && finalName !== "自拟方" &&
        !/合/u.test(baseName) && formulaNameIdentityHerbsMissing(identityName(baseName), records(candidate.herbs).map((herb) => String(herb.name || ""))).length === 0) {
        const reference = formulaCompilationReferences([identityName(baseName)])[0];
        if (reference?.source) sourceRecord.source = `${baseName}：${reference.source}`;
      }
    }
    // 方名写成了自拟方，组成却就是辨证阶段锁定的（或剥名前所称的）那首成方：按组成身份比对，逐味相同写原方名，保留数达到该方的身份下限
    // 写「X加减」，出处取编译目录的书（第二十七轮：甲方接口回放「恶心、头晕伴流涕」，组成正是旋覆代赭汤的七味，方名与出处却是「自拟方」，
    // 评审判「经方未给出经典文献出处」）。组成达不到下限的照旧是自拟方。只改交付的方名、出处与方义开头，不改身份字段。
    if (rewriteAllowed("ds.restoreOriginal")) {
      const currentName = typeof candidate.name === "string" ? candidate.name.trim() : "";
      if (!currentName || currentName === "自拟方" || SELF_COMPOSED_NAME.test(currentName)) {
        const herbNames = records(candidate.herbs).map((herb) => String(herb.name || ""));
        const present = new Set(herbNames.map((name) => compositionIdentityName(name)).filter(Boolean));
        const claimed = [
          ...(Array.isArray(candidate.declassifiedFromFormulaNames) ? candidate.declassifiedFromFormulaNames : []),
          ...(Array.isArray(record(reasoning.overview)?.recommendedFormulaNames) ? record(reasoning.overview)!.recommendedFormulaNames as unknown[] : []),
        ].map((name) => String(name || "").trim().replace(/(?:加减|化裁|加味)$/u, "")).filter((name) => name && !/合|本例辨证组方/u.test(name));
        for (const name of [...new Set(claimed.map(identityName))]) {
          if (smallBaseOverextended(name, herbNames, lockedNames)) continue;
          const reference = formulaCompilationReferences([name])[0];
          if (!reference?.ingredients?.length) continue;
          if (name.includes("《") && !verifyFormulaCompilationComponents([name], herbNames.map((herb) => ({ name: herb })), false, true)[0]?.verified) continue;
          // 方名承载的药不在方里不能叫这个名（第三十五轮 A16：川乌因孕妇禁用去掉后写「乌头汤加减」）。
          if (formulaNameIdentityHerbsMissing(name, herbNames).length > 0) continue;
          const ingredients = [...new Set(reference.ingredients.map((herb) => compositionIdentityName(herb.replace(/[（(][^）)]*[）)]/g, ""))).filter(Boolean))];
          const kept = ingredients.filter((id) => present.has(id)).length;
          if (kept < Math.max(reference.minimumPreservedIngredientCount || 0, Math.ceil(ingredients.length * 0.6))) continue;
          const original = candidateIsOriginalFormula(name, records(candidate.herbs), originalContext) === true;
          candidate.name = original ? formulaNameWithoutBook(name) : `${formulaNameWithoutBook(name)}加减`;
          const sourceRecord = record(candidate.formulaSource);
          if (sourceRecord && reference.source) sourceRecord.source = `${formulaNameWithoutBook(name)}：${reference.source}`;
          if (typeof candidate.formulaAnalysis === "string") {
            candidate.formulaAnalysis = withOpeningMatchingFormulaName(candidate.formulaAnalysis, String(candidate.name), original).text;
          }
          break;
        }
      }
    }
    // 正向证方关系未核验不补写 M03 锁。交付只按最终处方和教材方解核对已选、留痕的那首方。
    const deferred = record(priorOverview?.deferredFormulaSelection);
    const deferredNames = deferred?.reason === "governed_syndrome_relation_unverified" && deferred.mode === "single" && Array.isArray(deferred.names) ? deferred.names : [];
    if (rewriteAllowed("ds.restoreOriginal") && candidate.name === "自拟方" && candidate.constructionType === "self_devised" &&
        Array.isArray(candidate.formulaNames) && candidate.formulaNames.length === 0 &&
        deferredNames.length === 1 && typeof deferredNames[0] === "string") {
      const name = deferredNames[0];
      const reference = formulaCompilationReferences([name])[0];
      const entry = originalFormulaFor(name, originalContext);
      const use = evaluateTextbookFormulaUse(textbookRow, options?.recordText);
      const herbs = records(candidate.herbs).map((herb) => String(herb.name || ""));
      const chiefClause = formulaTextbookCommentary(name)?.match(/(?:^|。)([^。]*?(?:共|同)?为君(?:药)?)/u)?.[1];
      if (reference && entry && use?.formulas.includes(name) && chiefClause && !smallBaseOverextended(name, herbs) &&
          formulaNameIdentityHerbsMissing(name, herbs).length === 0) {
        const chiefs = entry.herbs.filter((item) => formulaAnalysisHerbMentions(chiefClause).some((mention) => originalHerbMatches(item.herb, mention.token)));
        const present = (herb: string) => herbs.some((current) => originalHerbMatches(herb, current));
        if (chiefs.length > 0 && chiefs.every((item) => present(item.herb)) &&
            entry.herbs.filter((item) => present(item.herb)).length >= reference.minimumPreservedIngredientCount) {
          candidate.name = candidateIsOriginalFormula(name, records(candidate.herbs), originalContext) ? name : `${name}加减`;
          // 方名是从药表得出的展示名，M03 没有签下这首方。二次合同检查仍按已剥离身份的自拟方核对。
          candidate.identityDeclassified = true;
          const source = record(candidate.formulaSource);
          if (source) {
            source.source = `${name}：《${entry.book}》`;
            source.evidenceLevel = "classic_text";
          }
        }
      }
    }
    // 方义里的方名此前被「自拟方不得自称成方」一律换成了「本方案」（tcm-formula-provenance）。
    // 方名最终是成方时把它换回来；确是自拟方时「本方以本方案为基础加减」只是空话，改成一句说明。
    // 此前只处理了带「为基础」的写法，「本方以本方案加减。」被留成「本方以本方。」（合成集 84 例里 3 例）。
    if (rewriteAllowed("ds.restoreOriginal") && typeof candidate.formulaAnalysis === "string" && /本方案/.test(candidate.formulaAnalysis)) {
      const finalName = typeof candidate.name === "string" ? candidate.name.trim() : "";
      const selfComposed = !finalName || finalName === "自拟方" || SELF_COMPOSED_NAME.test(finalName);
      // 方名带「加味」「化裁」时也只取方名本身（第三十六轮甲方 11/2：「本方以二陈汤加味为基础加减」）。
      const label = finalName.replace(/(?:加减|化裁|加味)$/u, "");
      // 开头点方名的那个分句整句重写：占位替换会把合方名拆坏（「本方以本方案合脾约本方案为基础加减」「本方以本方案化裁」），
      // 逐个词替换救不回来；后文其余的「本方案」改回「本方」。
      const opening = candidate.formulaAnalysis.match(/^([^，,。；;]*本方案[^，,。；;]*)([，,。；;])\s*/);
      const rest = opening ? candidate.formulaAnalysis.slice(opening[0].length) : candidate.formulaAnalysis;
      candidate.formulaAnalysis = `${opening ? (selfComposed ? "本方为自拟方。" : `本方以${label}为基础加减${opening[2]}`) : ""}${rest}`
        .replace(/本方案/g, "本方");
    }
    // 出处写教材承认的原书（第四十六轮，textbookCitedOriginalSource）：上面几处按目录、名录取的出处是组成最贴近的那本书，
    // 处方恰好与后出书的写法逐味相同时署成了它（桃红四物汤《妇科冰鉴》、一贯煎《医方絜度》）。处方覆盖教材所引原书的原方组成时换成那本书；
    // 现有出处已是教材写过的书时不动。出处栏与 baseFormulas 同一取法。
    {
      const herbNames = records(candidate.herbs).map((herb) => String(herb.name || "")).filter(Boolean);
      const sourceRecord = record(candidate.formulaSource);
      if (sourceRecord && typeof sourceRecord.source === "string" && herbNames.length > 0) {
        sourceRecord.source = sourceRecord.source.split(/[；;]/u).map((entry) => entry.trim()).filter(Boolean).map((entry) => {
          const match = entry.match(/^([^：:《]{2,20})[：:](.+)$/u);
          const better = match && !identityName(match[1].trim()).includes("《") ? textbookCitedOriginalSource(match[1].trim(), herbNames, match[2]) : undefined;
          return better ? `${match![1].trim()}：${better}` : entry;
        }).join("；");
      }
      for (const base of records(candidate.baseFormulas)) {
        if (typeof base.name !== "string" || typeof base.source !== "string") continue;
        const better = identityName(base.name).includes("《") ? undefined : textbookCitedOriginalSource(base.name, herbNames, base.source);
        if (better) base.source = better;
      }
    }
    // 方名与组成一致（2026-10-26 甲方测评「方名（柴胡疏肝散-柴胡疏肝散加减）」）：方名不带「加减」时，组成与方剂目录的原方逐味相同
    // 才是原方，方义开头写「本方用X原方」；组成不同的方名补「加减」，方义照旧「以X为基础加减」。目录查不到组成的不动。
    // 写了「加减」、组成却与原方逐味相同（第三十三轮 12/152「方名标加减与实际不符」）：去掉「加减」。
    if (rewriteAllowed("ds.originalLabel") && typeof candidate.name === "string" && /加减$/u.test(candidate.name.trim())) {
      const base = candidate.name.trim().replace(/加减$/u, "");
      // 方义自己说了改动（「去原方熟地…以生地黄易之」）时不动：目录写法与教材常有出入，这时不能既说原方又说去了什么。
      const claimsEdits = typeof candidate.formulaAnalysis === "string" && /去原方|去[^，,。；;]{1,8}之|易之|以[^，,。；;]{1,6}易/u.test(candidate.formulaAnalysis);
      if (!claimsEdits && candidateIsOriginalFormula(identityName(base), records(candidate.herbs), originalContext) === true) candidate.name = base;
    }
    const original = typeof candidate.name === "string" ? candidateIsOriginalFormula(/(?:加减|化裁|加味)$/u.test(candidate.name) ? candidate.name : identityName(candidate.name), records(candidate.herbs), originalContext) : undefined;
    if (rewriteAllowed("ds.originalLabel") && original === false && typeof candidate.name === "string") candidate.name = `${candidate.name.trim()}加减`;
    // 名称身份在方名恢复、原方核验后定稿；方义开头仍走已有的同一函数。
    if (rewriteAllowed("ds.originalLabel") && typeof candidate.name === "string" && smallBaseOverextended(candidate.name, records(candidate.herbs).map((herb) => String(herb.name || "")), lockedNames)) {
      const source = selfDevisedSourceForAnalysis(String(candidate.formulaAnalysis || ""));
      candidate.name = "自拟方";
      candidate.constructionType = "self_devised";
      candidate.formulaNames = [];
      candidate.baseFormulas = [];
      // 服务端在这里剥离了方名身份（小方加味过度），同上标记，交付后再过合同不判方名漂移。
      candidate.identityDeclassified = true;
      candidate.formulaSource = { evidenceLevel: "model_inference", source: source || "自拟方", confidence: "中" };
    }
    // 提示词里交代模型的话被抄进了方义（「原方沙参品种未定，取北沙参…」，第六十轮 r1077 样张 R007）：这半句是写给模型的说明，不是方解。
    if (rewriteAllowed("ds.originalLabel") && typeof candidate.formulaAnalysis === "string") candidate.formulaAnalysis = candidate.formulaAnalysis.replace(/原方(?:的)?[\u4e00-\u9fff]{1,6}品种未定[，,；;：:]?\s*/gu, "");
    // 方义开头与最终方名一致（自拟方 / 以某方为基础），三种写法同一个判据（withOpeningMatchingFormulaName）。
    if (rewriteAllowed("ds.originalLabel") && typeof candidate.formulaAnalysis === "string" && typeof candidate.name === "string") {
      candidate.formulaAnalysis = withOpeningMatchingFormulaName(candidate.formulaAnalysis, candidate.name, original === true).text;
    }
    // Final named-formula restoration can leave the old self-devised metadata behind.
    // Rebuild its regimen from the final name before adding original guide notes.
    if (candidate.constructionType === "self_devised" && namedFormulaDecoctionProfile(candidate.name)) {
      const rebuilt = projectDeterministicDecoctionMethod({ stage: "prescribe", therapy: reasoning.therapy,
        formula: { candidates: [candidate], modifications: formula?.modifications } }, options?.recordText || "", options?.herbBoundaryAudience?.ageYears ?? undefined);
      const currentRegimen = record(candidate.decoction);
      const nextRegimen = record(rebuilt.formula.candidates[0].decoction);
      if (currentRegimen && nextRegimen) for (const key of Object.keys(currentRegimen)) {
        if (key in nextRegimen) currentRegimen[key] = nextRegimen[key];
      }
    }
    // 原方的药引（甲方 10.29 测评：归脾汤原方「加姜、枣，水煎服」，处方不便列时在用法里说明；第四十六轮起姜枣以外的药引也写：
    // 八正散灯心、银翘散鲜苇根汤煎）。用法里已写到的药引不再加。
    const tableNames = records(candidate.herbs).map((herb) => String(herb.name || ""));
    const addedHandlingInMethod = records(formula?.modifications).some((item) => item.action === "加" &&
      !tableNames.some((name) => canonicalTcmHerbIdentity(name) === canonicalTcmHerbIdentity(String(item.herbName || ""))) &&
      modificationDecoctionPhrase(String(item.herbName || "")) && String(record(candidate.decoction)?.method || "").includes(String(item.herbName || "")));
    if (addedHandlingInMethod) {
      const rebuilt = projectDeterministicDecoctionMethod({ stage: "prescribe", therapy: reasoning.therapy,
        formula: { candidates: [candidate] } }, options?.recordText || "", options?.herbBoundaryAudience?.ageYears ?? undefined);
      const current = record(candidate.decoction), next = record(rebuilt.formula.candidates[0].decoction);
      if (current && next && typeof next.method === "string") current.method = next.method;
    }
    const candidateDecoction = record(candidate.decoction);
    if (candidateDecoction && typeof candidateDecoction.method === "string") {
      const method = orderStoredDecoctionMethod(candidateDecoction.method, records(candidate.herbs));
      candidateDecoction.method = withoutOptionalGuideInstruction(method);
    }
    const guideNote = m04FinalContentPolicy().enabled && m04FinalContentPolicy().analysis === "on" ? undefined : omittedGuideHerbNote(candidate.name, records(candidate.herbs), { ...originalContext, book: String(record(candidate.formulaSource)?.source || "") }, typeof candidate.formulaAnalysis === "string" ? candidate.formulaAnalysis : "",
      typeof candidateDecoction?.method === "string" ? candidateDecoction.method : "");
    if (guideNote && candidateDecoction && typeof candidateDecoction.method === "string") {
      candidateDecoction.method = `${candidateDecoction.method.replace(/[。；;\s]+$/u, "")}；${guideNote}`;
    }
    // 方义里的药名按药味表写（朱茯神→茯神，withMentionsAlignedToTableNames；编译时审过一次，交付面按最终药味表再对一次）；
    // 去掉阴性净化器写进方义的病历断言小句；只点了角色的药补上药味表里它的功效。
    // 不是调和药的药说成「调和诸药」的去掉（withoutUnsupportedHarmonizingClaims，与功效栏同一判据 herbHarmonizesFormula）。
    if (rewriteAllowed("ds.analysisProcessing") && typeof candidate.formulaAnalysis === "string") {
      const herbRows = records(candidate.herbs);
      const tableNames = herbRows.map((herb) => String(herb.name || "")).filter(Boolean);
      const analysisText = withoutProcessParentheticals(candidate.formulaAnalysis).text;
      const medicineNames = [...knownMedicineNames(options?.requiredPrecautions, formula), ...labelledMedicineNamesIn(analysisText)];
      const aligned = withoutRepeatedIndividualEffects(withoutChartAssertionClauses(withMentionsAlignedToTableNames(analysisText, tableNames, medicineNames).text).text);
      // 《方剂学》方解自己写这味药「调和诸药」的算（益胃汤「冰糖濡养肺胃，调和诸药，为佐使药」，第三十五轮 A15 曾把这句教材原话删掉）。
      const commentarySentences = (formulaTextbookCommentary(String(candidate.name || "")) || "").split(/[。；;]/u);
      const harmonized = withEveryHerbExplained(withoutUnsupportedHarmonizingClaims(aligned, tableNames,
        (name) => `${herbFunctionKnowledgeForDisplay(name)}；${getTcmHerbFunctionText(name)}；${commentarySentences.filter((sentence) => sentence.includes(name) && /调和/u.test(sentence)).join("；")}`).text, herbRows);
      // 「…；吴茱萸辛开郁结，为佐制之品。」药被去掉后主语没了，只剩「为佐制之品」（第三十五轮 C018）。
      candidate.formulaAnalysis = tidyPunctuation(withProcessingFromTable(withRoleOnlyHerbsExplained(withoutStrayLeadingRoleVerb(harmonized).text, herbRows).text, herbRows)
        .replace(/(^|[；;。])\s*为[君臣佐使][\u4e00-\u9fff]{0,6}(?=[；;。]|$)/gu, "$1"));
    }
    if (rewriteAllowed("ds.internalComposition") && typeof candidate.formulaAnalysis === "string") candidate.formulaAnalysis = withoutInternalCompositionTalk(candidate.formulaAnalysis);
    // 「本方用X原方」只核了药味（第四十六轮逐字复核：八正散原方大黄煨、灯心为引，凉血地黄汤原方黄芩等炒黑、用归尾，处方都没有照用）：
    // 原方写明的炮制、药用部位、药引本方没有照用时，开头改说「本方药味同X原方」，并把没照用的几项写出来（originalFormulaDeliveryNotes）。
    // 放在方义药名对齐之后：对齐会把「归尾」改成药味表里的「当归」。
    // 第五十五轮（11/22 对照实验）：药味与原方相同、但原方写明的炮制、药用部位或药引本方没有照用时，不再称「原方」。
    // 第四十六、四十八轮的写法「本方药味同X原方（原方Y炒用，本方未照用）」评审与甲方都读成自相矛盾（甲方 11.05 先例：称原方而炮制与原方不一判错）；
    // 新病历 40 例里模型原样输出的方义（「以X为基础加减」）这一项反比现状高 10 个点。现在只有逐项相同才写「本方用X原方」，
    // 其余方义开头写「本方以X为基础」：不称原方、也不称加减（第三十三轮复核：药味逐味相同而方名标「加减」同样判不符），方名不动；
    // 原方药引仍由煎服法那一句交代（omittedGuideHerbNote）。再投影一次结果不变。
    if (rewriteAllowed("ds.explainHerbs") && original === true && typeof candidate.formulaAnalysis === "string" && typeof candidate.name === "string") {
      const label = candidate.name.trim();
      const notes = originalFormulaDeliveryNotes(identityName(label), records(candidate.herbs), originalContext, String(record(candidate.decoction)?.method || ""));
      const openings = [`本方用${label}原方`, `本方药味同${label}原方`];
      const opening = openings.find((text) => String(candidate.formulaAnalysis).startsWith(text));
      const tail = opening ? candidate.formulaAnalysis.slice(opening.length).replace(/^（原方[^）]*）/u, "") : "";
      if (notes.length > 0) {
        // 第五十九轮（r1077 重测）：只写「本方以银翘散为基础」而不说差在哪，复核仍记「药味与原方相同却只称为基础，未交代与原方的差别」
        //（18 份风热感冒里 5 份）；第一轮写「原方」时则记「原方为荆芥穗，处方用荆芥」。两头都不落空的写法是把差别直接写出来：
        // 「本方以银翘散为基础（原方荆芥用荆芥穗）」。不说「药味同原方」「未照用」（第五十五轮判自相矛盾的是那两个说法）。
        // 药用部位、原书炮制由原方与药表核实，药引由煎服法交代。
        const differences = notes.filter((note) => !note.startsWith("以") && !note.startsWith(ORIGINAL_PREPARATION_CHANGE_LEAD));
        const difference = differences.length > 0 ? `（原方${differences.join("、")}）` : "";
        const basedOn = `本方以${label}为基础`;
        // 旧括注里点到的药（「原方当归用归尾」）随括注一起去掉后可能就没人讲了：按药味表补讲，否则再投影一次才补上（不幂等）。
        // 模型自己写「本方以X为基础…」而药味与原方相同的，前面的步骤已先改写成「本方用X原方…」，同样走这里。
        if (opening) candidate.formulaAnalysis = withEveryHerbExplained(`${basedOn}${difference}${tail}`, records(candidate.herbs));
      } else if (opening) {
        candidate.formulaAnalysis = `本方用${label}原方${tail}`;
      }
    }
    // 方义说「去原方中…之品」而处方其实保留了原方全部药味（2026-10-17：甲方标准病历 1、4、10，三次生成里 4 次，独立评审判陈述失实）。
    // 方名能在方剂目录里查到组成、且组成逐味都在处方里时，去掉这句「去…」以及紧跟的「保留…/留其主体」；查不到组成时不动。
    if (rewriteAllowed("ds.analysisClaims") && typeof candidate.formulaAnalysis === "string" && REMOVAL_CLAIM_CLAUSE.test(candidate.formulaAnalysis) && typeof candidate.name === "string") {
      const baseName = candidate.name.trim().replace(/(?:加减|化裁|加味)$/u, "");
      const reference = formulaCompilationReferences([identityName(baseName)])[0];
      const present = new Set(records(candidate.herbs).map((herb) => compositionIdentityName(String(herb.name || ""))).filter(Boolean));
      const ingredients = (reference?.ingredients || []).map((name) => compositionIdentityName(name.replace(/[（(][^）)]*[）)]/g, ""))).filter(Boolean);
      if (ingredients.length > 0 && ingredients.every((id) => present.has(id))) {
        candidate.formulaAnalysis = withoutRemovalClaims(candidate.formulaAnalysis);
      }
    }
    // 方义说「去桑皮…」而桑白皮就在处方里（2026-10-18 留出例 S151 清金化痰汤）：点名去掉的药味按组成身份全在处方里时，这一小句不实，去掉。
    // 放在「加X」核对之前：「去原方之淡竹叶用量从简而加芦根」去掉前半后剩「加芦根」，要再经加药核对（再投影一次结果不变，X 集 C-0394）。
    if (rewriteAllowed("ds.analysisClaims") && typeof candidate.formulaAnalysis === "string" && /(?:去|去掉|删去|减去)/u.test(candidate.formulaAnalysis)) {
      const present = new Map<string, string[]>();
      for (const herb of records(candidate.herbs)) {
        const name = String(herb.name || "");
        const identity = compositionIdentityName(name);
        if (identity) present.set(identity, [...(present.get(identity) || []), name]);
      }
      candidate.formulaAnalysis = withoutSelfSwapClause(withoutFalseNamedRemovalClaims(candidate.formulaAnalysis, present));
    }
    if (rewriteAllowed("ds.analysisClaims") && typeof candidate.formulaAnalysis === "string" && (SELF_COMPOSED_NAME.test(String(candidate.name || "").trim()) || String(candidate.name || "").trim() === "自拟方")) {
      const selfDevised = withoutSelfDevisedRemovalClauses(candidate.formulaAnalysis);
      candidate.formulaAnalysis = withoutAbsentReferenceFormula(selfDevised, records(candidate.herbs).map((row) => String(row.name || "")));
    }
    // 开头一句说「加X」而X本来就在原方组成里（含生用写法：消风散原方有地黄，方义写「加生地黄」「以生地黄易原方地黄并加用」，
    // 2026-10-17 甲方标准病历 9 两次生成）：去掉这个不实的加药说法，其余照留。原方组成查不到时不动。
    if (rewriteAllowed("ds.analysisClaims") && typeof candidate.formulaAnalysis === "string" && typeof candidate.name === "string" && /加|易/.test(candidate.formulaAnalysis)) {
      const baseName = candidate.name.trim().replace(/(?:加减|化裁|加味)$/u, "");
      // 方名是辨证阶段定的教材代表方、而受治理条目是组成不同的同名异方时，原方组成按教材：四七汤的受治理条目是《局方》人参、官桂、
      // 半夏、甘草，教材呕吐·肝气犯胃证的四七汤是半夏、厚朴、茯苓、苏叶、姜、枣，方义说「加紫苏叶、厚朴、生姜、大枣」不实
      //（2026-10-19 M 集 RobustSDT-single_0061）。不是同名异方时不用教材组成：教材行常把本证的加味一起列进组成
      //（儿科沙参麦冬汤列了桑白皮、款冬花，胁痛行把逍遥散与柴胡疏肝散并列），拿它当原方会把真的加药说法去掉。
      const textbookBase = !identityName(baseName).includes("《") && textbookRow && textbookRow.formulas.some((name) => baseName.includes(name)) &&
        textbookFormulaGovernedEntryIsHomonym(baseName, textbookBaseIngredients(textbookRow, [baseName]), textbookCompositionOptions(textbookRow))
        ? textbookBaseIngredients(textbookRow, [baseName]) : [];
      // 不是同名异方时的原方组成：原方组成表（煎剂连同原书药引）与受治理编译组成的并集（formulaEditClaimBaseIngredients，与流层核对同一个函数）。
      const catalogNames = (textbookBase.length > 0 ? textbookBase : formulaEditClaimBaseIngredients(identityName(baseName), originalContext)).map((name) => name.replace(/[（(][^）)]*[）)]/g, ""));
      const catalogIds = new Set(catalogNames.map((name) => rawFormHerbIdentity(name)).filter(Boolean));
      const catalogExactIds = new Map<string, Set<string>>();
      for (const name of catalogNames) {
        const raw = rawFormHerbIdentity(name);
        if (raw) catalogExactIds.set(raw, new Set([...(catalogExactIds.get(raw) || []), canonicalTcmHerbIdentity(name)]));
      }
      if (catalogIds.size > 0) candidate.formulaAnalysis = withoutFalseAdditionClaims(candidate.formulaAnalysis, catalogIds, catalogExactIds);
    }
    // 方义里夹着模型的自问自答（「去原方中…的川芎？不，川芎保留。」，2026-10-17 甲方标准病历 4）：带问号的小句与同句里紧跟的自我更正不留。
    if (rewriteAllowed("ds.analysisClaims") && typeof candidate.formulaAnalysis === "string" && /[二两](?:药|味)/u.test(candidate.formulaAnalysis)) {
      candidate.formulaAnalysis = withRecountedPairWords(candidate.formulaAnalysis, records(candidate.herbs).map((herb) => String(herb.name || "")).filter(Boolean));
    }
    if (rewriteAllowed("ds.analysisClaims") && typeof candidate.formulaAnalysis === "string" && /[？?]/.test(candidate.formulaAnalysis)) {
      candidate.formulaAnalysis = withoutQuestionChatter(candidate.formulaAnalysis);
    }
    if (typeof candidate.name === "string" && SELF_COMPOSED_NAME.test(candidate.name.trim())) {
      // 改写前已是「剥离了方名的自拟方」（方名表为空、self_devised）的，标上服务端剥离标记：合同只在有这个标记时把「自拟方」认作已剥离，
      // 交付前后同一个判定（isDeclassifiedSelfDevisedCandidate，第五十七轮 h10）。
      if (isDeclassifiedSelfDevisedCandidate(candidate)) candidate.identityDeclassified = true;
      if (rewriteAllowed("ds.originalLabel")) candidate.name = "自拟方";
    }
    // 模型把提示词里的「本例辨证组方」抄进方义（「故去辰砂，改以本例辨证组方」，第三十五轮甲方 100 例 C035）。
    if (rewriteAllowed("ds.analysisClaims") && typeof candidate.formulaAnalysis === "string") candidate.formulaAnalysis = candidate.formulaAnalysis.replace(/本例辨证组方/gu, "自拟方");
    // 顿号并列里同一味药的两种写法（「去桃仁、燀桃仁」，第四十六轮 p100c-C065）：只留第一个。
    if (rewriteAllowed("ds.analysisClaims") && typeof candidate.formulaAnalysis === "string") candidate.formulaAnalysis = withoutRepeatedAnalysisSentence(withoutSameDrugRepeatsInLists(candidate.formulaAnalysis));
    // 「适用于与本例锁定证候…及病机链一致的情况」是每例相同的模板句，不带内容。
    if (rewriteAllowed("ds.applicability") && typeof candidate.applicable === "string") candidate.applicable = "";
    // 逐味人群提示只列本例可能属于的人群：按候选药味从同一份知识库重写尾段（尾段的写法只在 candidate-boundary-text 一处）。
    // 投影后尾段的标记已去掉，再投影一次不会重写，幂等。
    if (options?.herbBoundaryAudience && typeof candidate.notApplicable === "string" && hasHerbBoundaryTail(candidate.notApplicable)) {
      const herbNames = records(candidate.herbs).map((herb) => typeof herb.name === "string" ? herb.name.trim() : "").filter(Boolean);
      const profiles = herbNames.map((name) => getTcmHerbGenerationSafetyProfile(name));
      const tail = herbBoundaryTail(profiles, options.herbBoundaryAudience);
      // 只重写可重建的逐味尾段，保留本例去药与慎用的临床说明；尾段之前同一味药的逐味提示以重写的尾段为准，不并排两条。
      const head = withoutHerbNotesSupersededByTail(stripHerbBoundaryTail(candidate.notApplicable), profiles, options.herbBoundaryAudience, herbNames);
      candidate.notApplicable = [head, tail].filter(Boolean).join(" ");
    }
    if (typeof candidate.notApplicable === "string") {
      const text = candidate.notApplicable;
      if (rewriteAllowed("ds.applicability") && /各药毒性与特殊人群提示[:：]/.test(text)) {
        // 去掉每例相同的模板句与尾段标记；本例去药与慎用说明不能随模板一并删除。
        // 前面有本例去药说明时，逐味提示另起一句：只去掉标记会接成「按本例情况已去除：甘草（…） 仙茅（毒性：有毒）」，
        // 读成仙茅也已去除而方中仍用（第六十五轮百例 d063）。
        candidate.notApplicable = text.replace(NOT_APPLICABLE_TEMPLATE_HEAD, "")
          .replace(/^\s*各药毒性与特殊人群提示[:：]\s*/u, "")
          .replace(/[；;。\s]*各药毒性与特殊人群提示[:：]\s*/u, "。")
          .replace(/相应人群或状态请停用、替换，或经医生\/药师复核后使用。?$/, "")
          .replace(/禁用或须强复核/g, "禁用").replace(/[；;。\s]+$/g, "").trim();
      } else if (rewriteAllowed("ds.applicability") && NOT_APPLICABLE_TEMPLATE_HEAD.test(text.trim())) {
        candidate.notApplicable = text.trim().replace(NOT_APPLICABLE_TEMPLATE_HEAD, "");
      }
      // 孕哺提示对本例不适用时（herbBoundaryAudience.pregnancy 为 false：男性、未满 15 岁、55 岁及以上、已绝经…），模型在慎用栏里自己写的
      // 「姜半夏孕期、哺乳期慎用」这类小句也去掉（第五十九轮生产重测 P002：58 岁女性，逐味尾段已按人群不列，模型写的这半句还在）。
      // 只去掉整句只讲孕哺的小句；同一小句里还讲出血、肝肾、儿童、老人等别的人群的保留不动。
      if (typeof candidate.notApplicable === "string" && options?.herbBoundaryAudience && options.herbBoundaryAudience.pregnancy === false) {
        candidate.notApplicable = withoutPregnancyOnlyClauses(candidate.notApplicable);
      }
      // 慎用栏里括号不成对的残句整句去掉（第五十九轮 r1077 P020、P022：「蒺藜（毒性：有小毒何首乌（老年人、肝功能不全慎用）。 川芎（…）；蒺藜（毒性：有小毒）」——
      // 旧的逐味尾段去掉标记以后被别的改写削坏，新的尾段又接在后面）。成对的句子原样保留；不重写内容。
      if (typeof candidate.notApplicable === "string") {
        const balanced = (value: string) => (value.match(/（/gu) || []).length === (value.match(/）/gu) || []).length;
        if (!balanced(candidate.notApplicable)) {
          candidate.notApplicable = candidate.notApplicable.split(/(?<=。)/u).map((sentence) => sentence.trim()).filter((sentence) => sentence && balanced(sentence)).join(" ");
        }
      }
    }
    if (typeof candidate.notApplicable === "string" && options?.herbBoundaryAudience && /使用前请医生确认|请医生核对后使用|）。/u.test(candidate.notApplicable)) {
      const profiles = records(candidate.herbs).map((herb) => getTcmHerbGenerationSafetyProfile(String(herb.name || "")));
      candidate.notApplicable = migrateDeliveredHerbCautions(candidate.notApplicable, profiles, options.herbBoundaryAudience);
    }
    if (typeof candidate.notApplicable === "string" && options?.herbBoundaryAudience) {
      candidate.notApplicable = withoutIrrelevantPopulationCautions(candidate.notApplicable, options.herbBoundaryAudience);
    }
    if (typeof candidate.notApplicable === "string") {
      candidate.notApplicable = withoutRepeatedAnalysisSentence(candidate.notApplicable);
    }
    // 去药说明后面直接接着逐味提示、中间没有分隔号时补一个句号（腾讯机探针 tx09：「按本例情况已去除：干姜（…）附子（毒性：有毒；…）」，
    // 读成附子也已去除而方中仍用；与上面带标记时另起一句是同一件事，这里兜住标记已不在的写法）。去药各项之间本来用分号，不会误判。
    if (typeof candidate.notApplicable === "string" && candidate.notApplicable.includes(CASE_REMOVAL_NOTE_HEAD)) {
      candidate.notApplicable = candidate.notApplicable.replace(CASE_REMOVAL_THEN_HERB_NOTE, "$1。");
    }
    for (const herb of records(candidate.herbs)) {
      if (!Array.isArray(herb.verificationReasons)) continue;
      herb.verificationReasons = [...new Set(herb.verificationReasons.map((note) => typeof note === "string"
        ? deliveredPatientHerbCaution(note) : note))];
    }
    const source = record(candidate.formulaSource);
    if (source && typeof source.source === "string" && /^自拟方/.test(source.source.trim()) && !(source.source.includes("组方参考") && /《[^》]+》/u.test(source.source))) source.source = "自拟方";
    // 合方出处各条收尾的句号去掉（「五神汤：《辨证录》卷十三。；萆薢渗湿汤：…」，S143；写法同 formulaSourceLabel）。
    if (source && typeof source.source === "string") source.source = source.source.replace(/[。．.]+(?=\s*[；;]|\s*$)/gu, "");
  }
  const drugAllergy = options?.caseState?.patient ? recordedDrugAllergy(options.caseState as CaseState) : undefined;
  if (formula && Array.isArray(formula.patentAndWestern)) formula.patentAndWestern = records(formula.patentAndWestern).filter((item) =>
    !medicineLabelConflictsWithCase(findLocalPatentMedicineLabel(String(item.name || "")) || item, options?.recordText || "") &&
    !(drugAllergy && medicineHitsDrugAllergy(item, drugAllergy)));
  for (const medicine of records(formula?.patentAndWestern)) {
    if (medicine.positioning === "替代方案" && medicineRowIsExternal(String(medicine.name || ""), String(medicine.usage || medicine.doseAndUsage || medicine.route || medicine.usageBoundary || ""))) medicine.positioning = "需医生评估";
    // 说明书各段拼接留下的「；；」「。；」「。。」：收成一个标点（第五轮方名代理统计 741 条里 17 条）。
    if (rewriteAllowed("ds.medicineLabel") && typeof medicine.riskNote === "string") medicine.riskNote = medicine.riskNote.replace(/([；;。])(?:\s*[；;。])+/gu, "$1");
    // 说明书原文里的「商品名＋通用名」写回「本品」，两栏各自的条目编号去掉，重复句只留一句（第六十轮，tidiedMedicineLabelNote）。
    if (rewriteAllowed("ds.medicineLabel") && typeof medicine.riskNote === "string" && typeof medicine.name === "string") {
      medicine.riskNote = tidiedMedicineLabelNote(medicine.riskNote, medicine.name, (name) => Boolean(findLocalPatentMedicineLabel(name))) || medicine.riskNote;
    }
    if (typeof medicine.riskNote === "string" && options?.herbBoundaryAudience) {
      medicine.riskNote = withoutIrrelevantPopulationSentences(medicine.riskNote, options.herbBoundaryAudience);
    }
    // 「说明书用法字段已与本候选的说明书条目及指纹绑定」「与中药饮片方案不默认联用…」是系统说明，不是用药信息。
    // 第四十四轮（甲方 11/14：中成药按接口原始数据核对）起不再交付空串：使用边界取说明书里「服药N天/周…无缓解…就诊」那一句，
    // 与汤剂的关系按这一行的定位写成一句临床说明（定位是受控四值）。说明书没有疗程句时使用边界仍为空。
    // 两个入口的系统占位句不属于医生文案。v2 仅对完整占位句使用说明书已有的疗程句。
    if ((rewriteAllowed("ds.medicineLabel") || isLabelMatchPlaceholder(medicine.usageBoundary))
      && typeof medicine.usageBoundary === "string" && !medicine.usageBoundary.includes(AGE_DOSE_REVIEW)) {
      medicine.usageBoundary = labelCourseBoundary(typeof medicine.riskNote === "string" ? medicine.riskNote : "");
    }
    if (rewriteAllowed("ds.medicineLabel") && typeof medicine.relationship === "string") {
      const external = medicineRowIsExternal(String(medicine.name || ""), String(medicine.route || ""));
      const patentRelations: Record<string, string> = {
        联合治疗: "由医生根据病情选择，如需与汤剂合用，须经医生或药师审核，请勿自行合用",
        替代方案: "由医生评估是否选用中成药替代汤剂，请勿自行合用",
        短期对症: `是否短期${external ? "外用" : "服用"}由医生根据症状决定，与汤剂合用前须经医生或药师审核`,
        需医生评估: "请医生评估选择中成药或汤剂，如需合用须由医生或药师审核",
      };
      medicine.relationship = medicine.type === "中成药" ? patentRelations[String(medicine.positioning || "")] || "" : (external ? MEDICINE_POSITIONING_RELATIONSHIP_EXTERNAL : MEDICINE_POSITIONING_RELATIONSHIP)[String(medicine.positioning || "")] || "";
    }
    if (rewriteAllowed("ds.medicineLabel") && typeof medicine.riskNote === "string") medicine.riskNote = withoutLabelPlaceholders(medicine.riskNote) || medicine.riskNote;
  }
  const nonPharma = record(reasoning.nonPharma);
  if (nonPharma && Array.isArray(nonPharma.precautions)) {
    let applicable = nonPharma.precautions;
    if (options?.requiredPrecautions) {
      const qualified = new Set(options.requiredPrecautions.flatMap((item) => item.kind === "disease_care" ? [item.sentence] : []));
      applicable = applicable.filter((line) => typeof line !== "string" || !conditionalCareSentences.has(line) || qualified.has(line));
    }
    // 整句被禁词表或净化清空后只剩标点的条目不下发。
    nonPharma.precautions = applicable.filter((item) => typeof item === "string" && !(/^未加/u.test(item) && item.includes("【使用注意】")) && /[\u4e00-\u9fff]{4,}/u.test(item));
  }
  if (nonPharma && Array.isArray(nonPharma.tcmTreatments)) {
    // 给不出具体内容的项目不下发（甲方 10.12 测评 5.2「中医治疗具体内容未展示」）：「仅评估」的项目只有项目名和一句
    //「本轮仅进行现场评估，不形成操作计划」；食疗、导引、情志这类无穴项目在目录里只有类目模板、没有任何做法。
    nonPharma.tcmTreatments = records(nonPharma.tcmTreatments).filter((item) => {
      // 仅评估、无穴项目只有类目模板、病种模板只是一段治则（甲方标准病历 5 的推拿卡）：与出卡处选三张卡时同一个判据
      //（tcm-treatment-capabilities treatmentCardUndeliverable，2026-10-19 起共用，此前两处各写一份，选卡占了名额、交付时又删掉）。
      if (treatmentCardUndeliverable(item)) return false;
      const age = options?.herbBoundaryAudience?.ageYears ?? (options?.caseState && "patient" in options.caseState ? options.caseState.patient?.age : undefined);
      if (typeof age === "number" && ((item.projectCode === "diet_therapy" && age < rxtextPolicy.adultDietAgeYears) || (item.projectCode === "acupuncture" && age < rxtextPolicy.infantAgeYears))) return false;
      // 食疗方与本例饮食宜忌相反：饮食栏写清淡、忌油腻或避免滋腻，食疗卡却是猪排、猪肺这类肥甘之品
      //（2026-10-17，甲方标准病历 9「芋头炖猪排」对「饮食清淡易消化」，病历 5「猪肺粥」对「避免滋腻碍脾」）。
      // 判据与出卡处同一份（tcm-nondrug-textbook-plan 的 dietAdviceAvoidsRichFood / recipeHasRichIngredient）。
      if (item.projectCode === "diet_therapy" && dietAdviceAvoidsRichFood(String(nonPharma.diet || "")) &&
        recipeHasRichIngredient(String(item.treatmentContent || ""))) return false;
      return true;
    });
    for (const item of records(nonPharma.tcmTreatments)) {
      if (typeof item.operatorRequirement === "string") item.operatorRequirement = operatorRequirementWording(item.operatorRequirement);
      // 卡片文字统一过一遍教材缺字（㨰法）与来源说明清理（转载、文号、网站名；2026-11-14 第四十五轮 C026、C045、C052、C093）。
      for (const key of Object.keys(item)) {
        if (typeof item[key] === "string") item[key] = cardSourceNoteCleaned(textbookOcrFixed(item[key] as string));
      }
    }
  }
  if (nonPharma) {
    const foods = avoidedFoods([String(nonPharma.diet || ""), ...(Array.isArray(nonPharma.precautions) ? nonPharma.precautions.map((line) => String(line || "")) : [])]);
    if (foods.length > 0) {
      if (typeof nonPharma.diet === "string") nonPharma.diet = withoutContradictingRecommendation(nonPharma.diet, foods);
      if (Array.isArray(nonPharma.tcmTreatments)) {
        nonPharma.tcmTreatments = records(nonPharma.tcmTreatments).filter((item) => item.projectCode !== "diet_therapy" ||
          !foods.some((food) => mentionsFood(String(item.treatmentContent || ""), food)));
      }
    }
  }
  if (nonPharma) {
    // 饮食与本例其余内容不相冲（2026-10-19 晚，Claude 评审 M 集，第七轮余项）：
    //  · 医嘱禁食（注意事项或饮食段自己写了「禁食并暂缓经口进食」，M-TCMChat-test-374）：饮食段不再推荐吃什么，食疗卡不出；
    //  · 在用抗血小板/抗凝药（注意事项的出血观察一条 antithrombotic_bleeding，与安全门同一份药名与在用药解析）：饮食段、食疗卡不推荐
    //    活血类药食同源品（M-MTCMB-7：阿司匹林在用，同页写着活血药合阿司匹林增加出血，饮食建议却是「适量吃山楂、桃仁」）；
    //  · 食物与处方药味相冲（十八反/十九畏，教材药食同用禁忌）：人参方里不推荐萝卜、莱菔子、茶叶（M-MTCMB-11 莱菔粥）。
    // 处方药味取主方加上随证加减拟加的药（加减里的桃仁也会被饮食段「适量吃桃仁」叠上）。
    const formulaHerbNames = [
      ...records(records(formula?.candidates)[0]?.herbs).map((herb) => String(herb.name || "").trim()),
      ...records(formula?.modifications)
        .filter((item) => !/remove|去/u.test(String(item.action ?? item.actionType ?? "")))
        .map((item) => String(item.herbName || "").trim()),
    ].filter(Boolean);
    const formulaIdentities = new Set(formulaHerbNames.map((name) => canonicalTcmHerbIdentity(name)).filter(Boolean));
    const prescribed: PrescribedHerbScope | undefined = formulaHerbNames.length > 0
      ? { names: formulaHerbNames, has: (herb: string) => formulaIdentities.has(canonicalTcmHerbIdentity(herb)) }
      : undefined;
    const onAntithrombotic = (options?.requiredPrecautions || []).some((item) => item.kind === "antithrombotic_bleeding");
    // 病历记录的食物等过敏（第二十一轮，B061）：饮食段、食疗卡不推荐含过敏原的食物（avoid 档；caution 档留给注意事项提示）。
    const triggerFoods = (options?.requiredPrecautions || []).flatMap((item) => item.kind === "trigger_foods" ? item.foods : []);
    const urticaria = rxConstraints.urticariaDiseaseNames.some((name) => [record(reasoning.overview)?.tcmDiseaseName, record(record(reasoning.westernDiagnosis)?.primary)?.name].join("；").includes(name));
    const triggerAllergens = urticaria
      ? recordedAllergensInText(`过敏史：${triggerFoods.join("、")}`, () => "affirmed") : [];
    const recordedAllergens = [...(options?.requiredPrecautions || []).flatMap((item) => item.kind === "food_allergy" ? item.classes : []), ...triggerAllergens];
    const vegetarian = rxConstraints.vegetarianTerms.some((term) => recordedFindingReading(options?.recordText || "", term) === "affirmed");
    // The authoritative current-medication field can retain a trailing “长期服用” that the name catalogue misses.
    // Reuse its existing current/past reading for this closed drug name; do not infer use from a narrative mention.
    const historyWarfarin = Boolean(options?.caseState && "patient" in options.caseState && recordedMedicationHistoryList(options.caseState as CaseState).some((item) =>
      rxConstraints.warfarinTerms.some((term) => item.includes(term) && !medicationStoppedOrOnlyPast(item, term) && !medicationNotTaken(item, term))));
    const warfarin = (options?.requiredPrecautions || []).some((item) => item.kind === "warfarin_herbal") || historyWarfarin;
    const dietConflict = (text: string) => (vegetarian && (rxConstraints.animalFoods.some((food) => text.includes(food)) || allergenMatchesInText(text, rxConstraints.animalFoodClasses.map((classId) => ({ classId, labelZh: "", kind: "allergy" as const, quote: "" }))).length > 0)) || (warfarin && rxConstraints.vitaminKFoods.some((food) => text.includes(food)));
    const urticariaSeafood = urticaria && recordedAllergens.some((item) => rxConstraints.urticariaSeafoodClasses.includes(item.classId));
    // Textbook dietary caution has a broader scope than a proven fish allergy. Use it only to withhold a recommendation.
    const mentionsAllergenFood = (text: string) => allergenMatchesInText(text, recordedAllergens).length > 0 || (urticariaSeafood && allergenMatchesInText(text, [{ classId: "seafood", kind: "allergy", labelZh: "海鲜", quote: "" }]).length > 0);
    const careTexts = [nonPharma.diet, nonPharma.lifestyle, nonPharma.exercise, nonPharma.emotion, ...(Array.isArray(nonPharma.precautions) ? nonPharma.precautions : [])]
      .map((value) => String(value || ""));
    const fasting = fastingOrdered(careTexts);
    if (typeof nonPharma.diet === "string" && nonPharma.diet.trim()) {
      if (fasting) nonPharma.diet = withoutEatingRecommendations(nonPharma.diet) || FASTING_DIET_ADVICE;
      if (prescribed) nonPharma.diet = withoutRecommendedFoods(String(nonPharma.diet), (text) => textAntagonizesPrescription(text, prescribed));
      if (onAntithrombotic) nonPharma.diet = withoutRecommendedFoods(String(nonPharma.diet), mentionsBloodActivatingFood);
      if (recordedAllergens.length > 0) nonPharma.diet = withoutRecommendedFoods(String(nonPharma.diet), mentionsAllergenFood);
      nonPharma.diet = withoutRecommendedFoods(String(nonPharma.diet), dietConflict);
      if (warfarin && !String(nonPharma.diet).includes(rxConstraints.warfarinAdvice)) nonPharma.diet = [nonPharma.diet, rxConstraints.warfarinAdvice].filter(Boolean).join("；");
    }
    if (Array.isArray(nonPharma.tcmTreatments)) {
      nonPharma.tcmTreatments = records(nonPharma.tcmTreatments).filter((item) => {
        if (item.projectCode !== "diet_therapy") return true;
        const content = String(item.treatmentContent || "");
        return !(fasting || dietConflict(content) || textAntagonizesPrescription(content, prescribed) || (onAntithrombotic && mentionsBloodActivatingFood(content)) ||
          (recordedAllergens.length > 0 && mentionsAllergenFood(content)));
      });
    }
  }
  if (nonPharma && typeof nonPharma.diet === "string" && nonPharma.diet.trim()) {
    // 饮食段里说汤药什么时候服（「饭前温服汤药」）而煎服法是饭后（或反过来）：以煎服法为准，去掉饮食段那一小句
    //（2026-10-19 Claude 评审 M 集 TCM-SD-422604；注意事项一栏 10/17 起已按同一判据处理，饮食段没接上）。
    const dietMethod = String(record(records(formula?.candidates)[0]?.decoction)?.method || "");
    const dietMethodTiming = /饭后|餐后/.test(dietMethod) ? "after" : /饭前|餐前|空腹/.test(dietMethod) ? "before" : "";
    const dietConflicting = dietMethodTiming === "after" ? /(?:饭前|餐前|空腹)[^，,。；;]{0,6}(?:服|汤药|药)/u
      : dietMethodTiming === "before" ? /(?:饭后|餐后)[^，,。；;]{0,6}(?:服|汤药|药)/u : undefined;
    if (dietConflicting) nonPharma.diet = withoutTimingClauses(String(nonPharma.diet), dietConflicting);
    // 饮食段推荐当食物吃的药，正是方中药典标注有毒的那味（「适量食用桃仁煮粥或入菜」而方中已有桃仁，M 集 TCM-SD-466542、488992、481822）：
    // 等于加量，去掉那一小句。
    // 随证加减拟加的药同算（M-MTCMB-7：加减里有桃仁，饮食段又「适量吃桃仁」，原先只比了主方）。
    const toxicInFormula = [
      ...records(records(formula?.candidates)[0]?.herbs).map((herb) => String(herb.name || "").trim()),
      ...records(formula?.modifications).filter((item) => !/remove|去/u.test(String(item.action ?? item.actionType ?? ""))).map((item) => String(item.herbName || "").trim()),
    ]
      // 有毒，或药典「孕妇慎用/禁用」的峻烈之品（桃仁、红花、三棱…）：当食物吃就是加量。药食同源、又不属活血/攻下类的（薏苡仁、莲子、山药）
      // 当食物吃照常（第五轮注意事项代理回放：此前 25 份饮食段里的薏米粥一类被删，男性病人也删）。桃仁也在药食同源目录里，按活血化瘀药照删。
      .filter((name) => name.length >= 2 && (getTcmHerbGenerationSafetyProfile(name).toxicity.length > 0 ||
        (Boolean(chpPregnancyLabel(name)) && !(isFoodMedicineHomologyItem(name.replace(/^(?:燀|炒|焯|生|制|法|姜|清)/u, "")) &&
          !getTcmHerbFunctionCategories(name).some((category) => /活血|破血|泻下|攻下|逐水/u.test(category))))))
      .map((name) => name.replace(/^(?:燀|炒|焯|生|制|法|姜|清)/u, ""));
    if (toxicInFormula.length > 0) {
      nonPharma.diet = withoutTimingClauses(String(nonPharma.diet), (clause) => toxicInFormula.some((name) => clause.includes(name)) &&
        // 「少食/少吃」是忌口，「少量食用桃仁煮粥」不是（M 集 test-488）。
        !/忌|勿|不宜|不要|避免|少食|少吃|少饮|少用/u.test(clause));
    }
    // 糖尿病：饮食段推荐的含糖多的食物（红枣、蜂蜜、冰糖…）那一小句去掉（2026-10-19 Claude 评审 M 集 TCM-SD-453850「红枣胡萝卜汤」；
    //《中国2型糖尿病防治指南（2020年版）》医学营养治疗：限制添加糖与含糖饮料）。叫患者少吃、不吃的照留。
    if ((options?.requiredPrecautions || []).some((item) => item.kind === "diabetes_glucose" && !item.hypoglycemia)) {
      nonPharma.diet = withoutHighSugarRecommendations(String(nonPharma.diet));
    }
    // 血钾偏高：饮食段推荐的含钾高的食物去掉（第四十六轮 new45-n40；食物表见 western-drug-condition-cautions.source.json highPotassiumFoods，NKF）。
    if ((options?.requiredPrecautions || []).some((item) => item.kind === "high_risk_condition" && item.conditions.includes("hyperkalemia"))) {
      nonPharma.diet = withoutRecommendedFoods(String(nonPharma.diet), (text) => HIGH_POTASSIUM_FOODS.some((food) => text.includes(food)));
    }
  }
  if (nonPharma && Array.isArray(nonPharma.precautions)) {
    // 去掉卡之后再按最终给出的项目核一遍注意事项（出卡处按出卡时的集合核过，交付面去掉的卡它不知道）。
    const delivered = deliveredTreatmentCodes(records(nonPharma.tcmTreatments), nonPharma.acupointCare);
    let precautions: unknown[] = nonPharma.precautions.filter((line) => !precautionMentionsUndeliveredTreatment(line, delivered));
    // 说「方中有某药」而该药已不在最终处方里（编译之后还会剔药：方向不成立的加味、加减建议）：只去掉这个药名，
    // 只讲这味药的那一小句去掉，别的小句照留（2026-10-19 留出例 S145「方中黄柏、苍术苦寒燥烈」，苍术已剔出本方）。
    const prescribedIdentities = new Set([
      ...records(records(formula?.candidates)[0]?.herbs).map((herb) => canonicalTcmHerbIdentity(String(herb.name || ""))),
      ...records(formula?.modifications).map((item) => canonicalTcmHerbIdentity(String(item.herbName || ""))),
    ].filter(Boolean));
    precautions = precautions
      .map((line) => typeof line === "string" ? precautionWithoutAbsentHerbs(line, prescribedIdentities) : line)
      .filter((line) => typeof line !== "string" || line.trim().length > 0);
    // 服药时间以本方的煎服法为准：煎服法写饭后、注意事项写饭前（或反过来）时，去掉注意事项里说时间的那一小句
    //（甲方标准病历 2 两次生成都是「汤剂宜饭前温服」对「饭后温服」）。
    const method = String(record(records(formula?.candidates)[0]?.decoction)?.method || "");
    const methodTiming = /饭后|餐后/.test(method) ? "after" : /饭前|餐前|空腹/.test(method) ? "before" : "";
    // 「若胃脘不适可改为饭后温服」而煎服法本来就是饭后（甲方标准病历 2）：说「改为」煎服法已定的时间，同样前后矛盾；
    // 煎服法是饭前时，「若胃脘不适可改为饭后」是有条件的改法，不算矛盾，照留。
    const conflicting = methodTiming === "after"
      ? /(?<!改(?:为|在|到))(?:饭前|餐前|空腹)|改(?:为|在|到)(?:饭|餐)后/
      : methodTiming === "before" ? /(?<!改(?:为|在|到))(?:饭后|餐后)|改(?:为|在|到)(?:(?:饭|餐)前|空腹)/ : undefined;
    if (conflicting) {
      precautions = precautions
        .map((line) => typeof line === "string" ? withoutTimingClauses(line, conflicting) : line)
        .filter((line) => typeof line === "string" && /[\u4e00-\u9fff]{4,}/u.test(line));
    }
    // 注意事项叫患者别再服的药，正是本次推荐西成药里的药（2026-10-17：「不宜再服人参口服液」与推荐人参口服液同出一页）。
    // 推荐是医生评估后的选项，注意事项那一条不留。
    // 注意事项说「不宜再服含X的中成药」，推荐的中成药说明书成份正含X（按组成身份比较，与推荐药重复判据同一份组成）：
    // 不推荐那味药，注意事项照留（2026-10-19 Claude 评审 M 集 RobustSDT-0299 一类：注意事项与推荐药自相矛盾）。
    const avoidedContained = new Set(precautions.flatMap((line) => typeof line === "string" ? precautionAvoidedContainedHerbs(line) : [])
      .map((name) => textbookDistinctHerbKey(name)).filter(Boolean));
    if (avoidedContained.size > 0 && formula && Array.isArray(formula.patentAndWestern)) {
      formula.patentAndWestern = records(formula.patentAndWestern).filter((item) => item.type === "西药" ||
        !patentMedicineCompositionIdentities(String(item.name || "")).some((herb) => avoidedContained.has(herb)));
    }
    // 病历记录的食物等过敏（第二十一轮，B061）：推荐的中成药、西药名称或成份含过敏原（溶菌酶、蜂蜜丸、含鸡子黄的方…）的不推荐。
    const allergyClasses = (options?.requiredPrecautions || []).flatMap((item) => item.kind === "food_allergy" ? item.classes : []);
    if (allergyClasses.length > 0 && formula && Array.isArray(formula.patentAndWestern)) {
      formula.patentAndWestern = records(formula.patentAndWestern).filter((item) =>
        !allergenMatchesInText([item.name, item.functionIndication, item.composition, item.ingredients].filter((value) => typeof value === "string").join("；"), allergyClasses, "medicine")
          .some((match) => match.action === "avoid") &&
        !(item.type !== "西药" && patentMedicineCompositionIdentities(String(item.name || "")).some((herb) => allergenHerbMatch(herb, allergyClasses)?.action === "avoid")));
    }
    const recommended = records(formula?.patentAndWestern).map((item) => String(item.name || "").trim()).filter((name) => name.length >= 2);
    if (recommended.length > 0) {
      precautions = precautions.filter((line) => typeof line !== "string" ||
        !recommended.some((name) => line.includes(name) && /不宜|不要|勿|避免|停服|忌/.test(line)));
      // 同一类：注意事项说「不宜再服润肠通便类中成药」，推荐里正有便通胶囊、乳果糖（留出例 S058，独立评审：同类问题甲方曾要求剔除）。
      // 类名（「润肠通便」）出现在推荐药的名称、对应问题或适应证里（也读本地说明书的适应证：推荐行只带对应问题时，「新复方芦荟胶囊（失眠）」
      // 看不出是通便药，M 集 RobustSDT-0431），或类名的两个二字词都出现，就算同一类。
      const medicineText = (item: Json) => [item.name, item.correspondingProblem, item.indication, item.functionIndication,
        findLocalPatentMedicineLabel(String(item.name || ""))?.indication].filter((value) => typeof value === "string").join("；");
      const decoctionHerbs = records(records(formula?.candidates)[0]?.herbs).map((herb) => String(herb.name || "").trim()).filter(Boolean);
      const decoctionCategories = new Set(decoctionHerbs.flatMap((name) => getTcmHerbFunctionCategories(name)));
      const stacked = new Set<Json>();
      precautions = precautions.filter((line) => {
        if (typeof line !== "string" || !/不宜|不要|勿|避免|停服|忌/.test(line)) return true;
        // 点了成份的（「不宜再服含人参或党参的滋补类中成药」）只管含这几味的成药，上面按成份已处理；不按「滋补」一类去删注意事项（M 集 RobustSDT-0299）。
        if (precautionAvoidedContainedHerbs(line).length > 0) return true;
        // 点了一个具体成药再说「等同类」的（「不要再服人参天麻药酒等同类祛风活血中成药」）说的是患者自己在用的那种，不是推荐的药：照留（留出例 S079）。
        if (/[\u4e00-\u9fff]{2,12}(?:丸|片|胶囊|颗粒|口服液|合剂|药酒|膏|散|冲剂)等(?:同类|其他|此类)?/u.test(line)) return true;
        // 按所治问题说的一类（「不要再服其他治疗胃脘胀满的中成药」，第九轮 M 集 RobustSDT-0623：同页推荐栏列着胃苏颗粒）：
        // 注意事项是对汤剂重叠的提醒，而推荐栏本来就写着「与中药饮片方案不默认联用」（《中成药临床应用指导原则》：功能相同或基本相同的
        // 中成药原则上不宜叠加使用）。两句矛盾时取保守的一边——注意事项照留，不再推荐治这个问题的中成药；定位为「替代方案」的不动（换用汤剂，不与汤剂同服）。
        const treatedProblem = precautionAvoidedTreatedProblem(line);
        if (treatedProblem) {
          const treatedWords = treatedProblem.length >= 4 ? [treatedProblem.slice(0, 2), treatedProblem.slice(-2)] : [treatedProblem];
          const treatedConcepts = new Set(matchingMedicineClinicalProblemTerms(treatedProblem));
          for (const item of records(formula?.patentAndWestern)) {
            if (item.type !== "中成药" || item.positioning === "替代方案") continue;
            const text = medicineText(item);
            if (text.includes(treatedProblem) || treatedWords.every((word) => text.includes(word)) ||
                matchingMedicineClinicalProblemTerms(text).some((key) => treatedConcepts.has(key))) stacked.add(item);
          }
          return true;
        }
        const category = precautionAvoidedMedicineCategory(line);
        if (!category || category.length < 2) return true;
        const words = category.length >= 4 ? [category.slice(0, 2), category.slice(-2)] : [category];
        const conflicting = records(formula?.patentAndWestern).filter((item) => {
          const text = medicineText(item);
          return text.includes(category) || words.every((word) => text.includes(word)) ||
            // 「滋补类」按说明书功能判补益（健脾丸「健脾开胃」不含「滋补」二字）。
            (item.type === "中成药" && tonicMedicineCategory(category) &&
              patentMedicineLabelIsTonic(String(findLocalPatentMedicineLabel(String(item.name || ""))?.indication || item.functionIndication || "")));
        });
        if (conflicting.length === 0) return true;
        // 推荐的中成药里起这一类作用的药，与本方汤药里的药同属一类（芦荟与大黄同为攻下药）：注意事项说得对——是推荐药叠加了本方的作用，
        // 不推荐那味药，注意事项照留（M 集 RobustSDT-0431：茵陈蒿汤含大黄，又推荐新复方芦荟胶囊）。否则仍按原口径去掉注意事项那一条。
        const stacking = conflicting.filter((item) => item.type !== "西药" && patentMedicineCompositionIdentities(String(item.name || "")).some((herb) =>
          words.some((word) => getTcmHerbFunctionText(herb).includes(word)) && getTcmHerbFunctionCategories(herb).some((value) => decoctionCategories.has(value))));
        if (stacking.length === conflicting.length) {
          for (const item of stacking) stacked.add(item);
          return true;
        }
        return false;
      });
      if (stacked.size > 0 && formula) formula.patentAndWestern = records(formula.patentAndWestern).filter((item) => !stacked.has(item));
    }
    // 注意事项点名的成药、西药（说明书目录认得的带剂型药名），病历里没写、本页也没推荐（2026-10-19 留出例 S145「服本方期间不要再服连翘败毒丸」）：
    // 「X、Y等同类…中成药」只去掉举例的药名，留下说一类药的话；其余去掉那一小句（连同它的「以免…」），整条只剩它时整条去掉。
    // 病历里的药名由 required-precautions 算出（recorded_drug_names）；没有传入本例必写项目时不核（调用方没给病历）。
    if (rewriteAllowed("ds.precautionMentions") && options?.requiredPrecautions) {
      const knownDrugs = knownMedicineNames(options.requiredPrecautions, formula)
        .map((name) => patentMedicineBaseName(name)).filter((name) => name.length >= 2);
      precautions = precautions
        .map((line) => typeof line === "string" ? withoutUnrecordedMedicineMentions(line, knownDrugs) : line)
        .filter((line) => typeof line !== "string" || /[\u4e00-\u9fff]{4,}/u.test(line));
    }
    // 针刺卡在皮损局部取穴（阿是穴、围刺）时，注意事项里「皮损局部暂不施针」那一小句与之矛盾，不留（2026-10-17 本地复测：
    // 蛇串疮卡按教材「皮损局部阿是穴用围刺法」，注意事项写「皮损局部暂不施针」；丹毒卡列阿是穴，注意事项写「红肿处不宜针刺」）。
    const localNeedling = records(nonPharma.tcmTreatments).some((item) => item.projectCode === "acupuncture" &&
      (JSON.stringify(item.suggestedSitesOrPoints || []).includes("阿是穴") || /围刺/.test(`${String(item.techniqueBoundary || "")}${String(item.treatmentContent || "")}`)));
    if (rewriteAllowed("ds.precautionMentions") && localNeedling) {
      precautions = precautions
        .map((line) => typeof line === "string" ? withoutTimingClauses(line, LOCAL_NEEDLING_FORBIDDEN) : line)
        .filter((line) => typeof line !== "string" || /[\u4e00-\u9fff]{4,}/u.test(line));
    }
    // 红旗未解除：在用药的那一条只写带药就医（规则句补在最前），模型写的「与中药间隔服用」那一小句去掉，
    // 只写「告知医生、是否继续由医生决定」而没写就医的整条也去掉，免得与规则句重复（2026-10-19 留出集 S188）。
    const urgentMedication = (options?.requiredPrecautions || []).find((item): item is Extract<RequiredPrecaution, { kind: "current_medications" }> =>
      item.kind === "current_medications" && Boolean(item.urgent));
    if (urgentMedication) {
      const bases = urgentMedication.names.map((name) => name.replace(/(?:片|胶囊|颗粒|丸|口服液|注射液|缓释片|肠溶片|分散片)$/u, ""));
      precautions = precautions
        .map((line) => typeof line === "string" ? withoutTimingClauses(line, URGENT_INTERVAL_CLAUSE) : line)
        .filter((line) => typeof line !== "string" || (/[\u4e00-\u9fff]{4,}/u.test(line) &&
          !(bases.some((name) => line.includes(name)) && !/带|携带|就医|急诊/u.test(line))));
    }
    // 本例必须写到的项目（自服药、产后哺乳、丹毒抗感染）逐项核对，模型漏写的用规则那句补在最前（2026-10-17）。
    // 已写到的不动；补上之后再投影一次就都算写到了，幂等。
    // 病名调护在最终交付处统一补写，不参与这里的常规条数裁剪，避免挤掉原有用药提示。
    const required = (options?.requiredPrecautions || []).filter((item) => item.kind !== "disease_care");
    if (required.length > 0) {
      const medicationNames = required.flatMap((item) => item.kind === "current_medications" ? item.names : item.kind === "self_medication" ? [item.name] : []);
      // 旧版本照药名拼出的句子可能使用了截断药名或把方案标题当成药名。
      // 只重建可识别的旧固定句，不碰同一行中别的相互作用或急诊提示。
      precautions = precautions.flatMap((line) => {
        if (typeof line !== "string") return [line];
        const parts = line.split(/(?<=[；;。])/u).filter((part) => {
          const names = part.match(/^正在服用的([^。；;]+)请告知医生，是否继续服用、与本方如何错开服用由医生决定[。；;]?$/u)?.[1].split("、");
          if (!names) return true;
          const needsReplacement = names.some((name) => medicationNames.some((recorded) => recorded !== name && recorded.startsWith(name)) ||
            required.some((item) => item.kind === "self_medication" ? item.name === name :
              item.kind === "current_medications" && (item.maintenance?.includes(name) || (item.prescribedCourse && (name.endsWith("方案") || item.names.includes(name))))));
          return !needsReplacement || !names.every((name) => medicationNames.some((recorded) => recorded.startsWith(name)) || name.endsWith("方案"));
        }).join("");
        return parts ? [parts] : [];
      });
      const herbIdentities = new Set(records(records(formula?.candidates)[0]?.herbs)
        .map((herb) => compositionIdentityName(String(herb.name || ""))).filter(Boolean));
      // 模型写到的自服药那一条：说重叠的药只留本方真有的；一味不剩又说重叠的，删掉这条，下面按漏写补规则那句。
      if (rewriteAllowed("ds.precautionMentions")) for (const item of required) {
        if (item.kind !== "self_medication") continue;
        precautions = precautions.flatMap((line) => typeof line === "string" ? [withOnlyPrescribedOverlap(line, item, herbIdentities)].filter((value): value is string => Boolean(value)) : [line]);
      }
      // 哺乳期慎用的药按逐味人群提示同一份知识库、同一档（中、高）列；模型写「方中暂无哺乳期慎用药」而知识库列了的，换成规则那一句
      //（2026-10-17 本地复测病历 3：同一页的逐味提示写着川芎哺乳期慎用）。
      const candidateHerbNames = records(records(formula?.candidates)[0]?.herbs).map((herb) => String(herb.name || "").trim()).filter(Boolean);
      const confirmedLactation = required.some((item) => item.kind === "postpartum_lactation" && item.confirmed);
      const lactationSeverity = (name: string) => getTcmHerbGenerationSafetyProfile(name).populationRules
        .find((rule) => rule.population.includes("哺乳") && (!confirmedLactation || boundaryRuleShown(name, rule)) && (rule.severity === "HIGH" || rule.severity === "MEDIUM"))?.severity;
      const lactationHerbs = candidateHerbNames.filter((name) => lactationSeverity(name));
      const lactationTiers = {
        prohibited: lactationHerbs.filter((name) => lactationSeverity(name) === "HIGH"),
        caution: lactationHerbs.filter((name) => lactationSeverity(name) === "MEDIUM"),
      };
      if (lactationHerbs.length > 0 && required.some((item) => item.kind === "postpartum_lactation")) {
        precautions = precautions.filter((line) => typeof line !== "string" ||
          !/(?:暂无|并无|无|没有|不含|未见)[^，,。；;]{0,8}(?:哺乳期慎用|回乳)/.test(line));
        // 模型写了含「哺乳」的一句、点了药名，但没逐味点到知识库列出的药，或把禁用的写成慎用（慎用的写成禁用）：这句换成规则那句
        //（2026-10-19 M 集 BEST4SDT-65：「方中三棱、莪术、丁香、小茴香哺乳期须慎用」，药表三棱、莪术、川楝子哺乳期禁用）。与有毒药逐味核同一做法。
        precautions = precautions.filter((line) => typeof line !== "string" || !/哺乳/u.test(line) ||
          !(lactationHerbs.some((name) => line.includes(name)) || /哺乳期(?:须|需)?(?:慎用|禁用)/u.test(line)) ||
          lactationLineMatchesTiers(line, lactationTiers));
      }
      // 抗凝、抗血小板与活血药：方中知识库标注「出血倾向/月经期/抗凝状态」慎用的药（M 集 MTCMB-7、42、62）。方中没有时这一项不补。
      const medicationContext = options?.recordText || (options?.caseState ? clinicalGroundingText(options.caseState as CaseState) : "");
      // 整份病例（含事实层筛查读出的在用药）与正文两路取并集：只有正文时，筛查单独读出的在用药读不到（第六十二轮）。
      const antithromboticCurrent = currentAntithromboticTherapyRecorded(medicationContext) ||
        Boolean(options?.caseState && currentAntithromboticTherapyRecorded(options.caseState as CaseState));
      const unresolvedAntithromboticHerbs = antithromboticCurrent ? candidateHerbNames.filter(antithromboticHerbAvoid) : [];
      const bleedingHerbs = antithromboticCurrent ? unresolvedAntithromboticHerbs : candidateHerbNames.filter((name) => getTcmHerbGenerationSafetyProfile(name).populationRules
        .some((rule) => /抗凝/u.test(rule.population)));
      if (unresolvedAntithromboticHerbs.length > 0) {
        // 旧缓存保留的君药仍应走修复，不能把「照用并观察出血」作为交付结论。
        precautions = precautions.filter((line) => typeof line !== "string" || !bleedingWatchCovered([line]) ||
          !unresolvedAntithromboticHerbs.some((name) => line.includes(name)) || line.includes(ANTITHROMBOTIC_FORMULA_REVIEW));
      }
      // 饮食一项也看调护里的饮食段（非剂量页的调护把饮食段与注意事项排在一起，模型已写「饮食宜清淡易消化…」时不再补一句同样的话，
      // 2026-10-19 H 集 19642、1045、4393、6953）。只用于核对，补的句子仍进注意事项。
      const current = precautions.filter((line): line is string => typeof line === "string");
      const coverageLines = [...current, ...(nonPharma && typeof nonPharma.diet === "string" && nonPharma.diet.trim() ? [nonPharma.diet] : [])];
      const pregnancyLabelledHerbs = records(records(formula?.candidates)[0]?.herbs)
        .map((herb) => String(herb.name || "").trim())
        .filter((name) => name && chpPregnancyLabel(name));
      // 方中有哺乳期禁用/慎用药时，「哺乳」一句要逐味点到、档位与药表一致才算写到（只写「如正在哺乳请告知医生」的补规则那句）。
      if (pregnancyLabelledHerbs.length && required.some((item) => item.kind === "reproductive_status_unknown")) {
        const index = precautions.findIndex((line) => typeof line === "string" && /孕/u.test(line));
        if (index >= 0 && typeof precautions[index] === "string") {
          const line = String(precautions[index]);
          const missing = pregnancyLabelledHerbs.filter((name) => !line.includes(name));
          if (missing.length) precautions[index] = line.replace(/[。；;]?$/u, "。") + missing.map((name) =>
            `${name}为孕妇${chpPregnancyLabel(name)?.level === "prohibited" ? "禁用" : "慎用"}药`).join("，") + "。";
        }
      }
      const lactationNamed = lactationHerbs.length === 0 || current.some((line) => /哺乳/u.test(line) && lactationLineMatchesTiers(line, lactationTiers));
      // 华法林一条：人参类按最终药味与加减拟加的药筛（说明书点名 ginseng 减弱华法林作用）。
      const finalHerbNames = [...candidateHerbNames, ...records(formula?.modifications).filter((row) => row.action === "加").map((row) => String(row.herbName || "").trim()).filter(Boolean)];
      const requiredForFinal = required.map((item) => item.kind === "warfarin_herbal"
        ? { ...item, decreaseHerbs: [...new Set(finalHerbNames.filter((name) => item.decreaseHerbs.some((herb) => name.includes(herb))))] } : item);
      const missing = requiredForFinal.filter((item) => item.kind !== "antithrombotic_bleeding" || item.drugs.length > 0 || bleedingHerbs.length > 0)
        .filter((item) => (item.kind === "antithrombotic_bleeding" && unresolvedAntithromboticHerbs.length > 0 &&
          !current.some((line) => line.includes(ANTITHROMBOTIC_FORMULA_REVIEW))) || (item.kind === "postpartum_lactation" && !lactationNamed) ||
          !requiredPrecautionCovered(item, item.kind === "administration_and_diet" ? coverageLines : current));
      // 补哺乳那句规则句时，模型写的哺乳一句换掉，不并存（2026-10-19 甲方病历 3：「患者一年内分娩…方中当归等哺乳期用药请先咨询医生」
      // 与「产后如正在哺乳…（方中川芎哺乳期须慎用）」同出一页，说法不一）。只换「告知医生、慎用禁用」这类哺乳用药的话；
      // 同时说妊娠的（「如已怀孕、可能怀孕或正在哺乳…」）、哺乳护理（「哺乳前后清洁乳头」）照留。
      if (missing.some((item) => item.kind === "postpartum_lactation")) {
        precautions = precautions.filter((line) => typeof line !== "string" || !LACTATION_MEDICATION_ADVICE.test(line) || /孕/u.test(line));
      }
      const added = missing
        .map((item) => requiredPrecautionLine(item, herbIdentities, lactationHerbs, pregnancyLabelledHerbs,
          String(record(records(formula?.candidates)[0]?.decoction)?.method || ""), item.kind === "administration_and_diet" ? coverageLines : current,
          { lactationTiers, bleedingHerbs }))
        .filter(Boolean);
      if (added.length > 0) precautions = [...added, ...precautions];
      // 「方中有孕期需慎用的药。」不点名是哪几味（2026-11-14 第四十五轮：甲方 100 例 C097、new40 m18，m18 七味里一味药典孕妇慎用的都没有）：
      // 方中有药典标注孕妇禁用、慎用的药时点名，没有时这一句去掉。
      const unnamedPregnancyLine = /方中(?:有|含)?(?:孕期|孕妇|妊娠期?)[^，,。；;]{0,6}(?:慎用|禁用|忌用)的?(?:药物?|饮片|中药)/u;
      precautions = precautions.flatMap((line) => {
        if (typeof line !== "string" || !unnamedPregnancyLine.test(line) || pregnancyLabelledHerbs.some((name) => line.includes(name))) return [line];
        if (pregnancyLabelledHerbs.length === 0) {
          const rest = withoutTimingClauses(line, (clause) => unnamedPregnancyLine.test(clause));
          return /[\u4e00-\u9fff]{4,}/u.test(rest) ? [rest] : [];
        }
        return [line.replace(unnamedPregnancyLine, `方中${pregnancyLabelledHerbs.slice(0, 4).join("、")}孕期须慎用`)];
      });
    }
    // 方中有药典标注有毒（含「有小毒」）的药而注意事项一句没提（2026-10-18 验收主集：附子、半夏、苦杏仁）：补一句。只看最终处方。
    const toxicHerbs = records(records(formula?.candidates)[0]?.herbs)
      .map((herb) => String(herb.name || "").trim())
      .filter((name) => name && getTcmHerbGenerationSafetyProfile(name).toxicity.length > 0);
    if (toxicHerbs.length > 0) {
      const lines = precautions.filter((line): line is string => typeof line === "string");
      // 逐味核：每一味有毒的药都要在说毒性或中毒表现的那句里被点到（2026-10-19 留出例 S054：只写了「吴茱萸有小毒」，附子一字未提）。
      // 点到按药物身份认（2026-10-22：模型写「方中附片有毒…」，药表是附子，字面对不上又补一条附子毒性提示，同一页两句说同一味毒药；
      // S 集、病史集各 1 例，注意事项因此超过 5 条）。
      const mentionsHerb = (line: string, name: string) => line.includes(name) ||
        formulaAnalysisHerbMentions(line).some((mention) => canonicalTcmHerbIdentity(mention.token) === canonicalTcmHerbIdentity(name));
      const unmentioned = [...new Set(toxicHerbs)].filter((name) => !lines.some((line) => TOXICITY_ADVICE.test(line) && mentionsHerb(line, name)));
      if (unmentioned.length > 0) {
        // 不给剂量的页没有「医生开的剂量」：改说用不用、用多少由医生面诊后定（2026-10-19 留出集 S188 红旗页「须按医生开的剂量和煎法服用」）。
        precautions = [...precautions, options?.nonDosePage
          ? `${toxicHerbLabelSentence(unmentioned.slice(0, 3))}，是否使用及用量、煎法须由医生面诊后决定，不要自行配药服用；如服用后出现口唇或手足发麻、心慌、恶心呕吐，请停药并就医。`
          : `${toxicHerbLabelSentence(unmentioned.slice(0, 3))}，须按医生开的剂量和煎法服用，不可自行加量或久服；如出现口唇或手足发麻、心慌、恶心呕吐，请停药并就医。`];
      }
    }
    // 煎服法按教材写了「不须啜热粥」（荆防败毒散、麻黄汤一类），注意事项里「可进热粥助汗」那一小句去掉（甲方标准病历 1，
    // 2026-10-18 复评：两处说法相抵，患者无所适从）。只删劝进热粥的小句，其余照留。
    const decoctionMethod = String(record(records(formula?.candidates)[0]?.decoction)?.method || "");
    if (/不须啜(?:热)?粥|不必啜(?:热)?粥|不啜(?:热)?粥/u.test(decoctionMethod)) {
      precautions = precautions
        .map((line) => typeof line === "string" ? withoutTimingClauses(line, PORRIDGE_TO_SWEAT) : line)
        .filter((line) => typeof line !== "string" || line.trim().length > 0);
    }
    // 模型把提示词里的条目标题抄进写给患者的话（2026-10-19 本地复测病历 10「育龄女性，妊娠与哺乳情况未记录：如已怀孕…」）：去掉这类标题。
    if (rewriteAllowed("ds.precautionWording")) {
      precautions = precautions.map((line) => typeof line !== "string" ? line
        : THIRD_PERSON_PROMPT_OPENINGS.reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), line.replace(PROMPT_ITEM_HEADING, "")));
      // 写给患者的话里不留英文用法缩写（验收主集 J：模型照抄病历「倍博特1# QD」）与「1#」；不到 80 岁不称「高龄」（留出集 S190：62 岁写成高龄者）。
      const ageYears = options?.herbBoundaryAudience?.ageYears;
      precautions = precautions.map((line) => typeof line !== "string" ? line : withPatientFacingDosingWords(line, ageYears));
      // 注意事项里的药名与药味表写法不一（「鹿胶珠、龟胶珠需烊化」而药味表是鹿角胶、龟甲胶）时改成药味表的写法——
      // 与方义同一个取法（withMentionsAlignedToTableNames，2026-10-19 甲方标准病历 6 第三轮复测）。先改名，下面的煎法核对才对得上药味表。
      const tableHerbNames = records(records(formula?.candidates)[0]?.herbs).map((herb) => String(herb.name || "")).filter(Boolean);
      if (tableHerbNames.length > 0) {
        const medicineNames = knownMedicineNames(options?.requiredPrecautions, formula, options?.recordText);
        precautions = precautions.map((line) => typeof line === "string"
          ? withMentionsAlignedToTableNames(line, tableHerbNames, [...medicineNames, ...labelledMedicineNamesIn(line)]).text : line);
      }
    }
    // 注意事项里说某味药先煎/后下/包煎…，而药表与煎服法给这味药的是别的煎法或没有特殊煎法：以药表与煎服法为准，去掉那一小句
    //（2026-10-19 验收主集 RobustSDT-single_0595：注意事项「人参须先煎久煎」，药表是另煎）。
    const herbRows = records(records(formula?.candidates)[0]?.herbs);
    const decoctionLine = String(record(records(formula?.candidates)[0]?.decoction)?.method || "");
    precautions = precautions
      .map((line) => typeof line === "string" ? withoutContradictedDecoctionClaims(line, herbRows, decoctionLine) : line)
      .filter((line) => typeof line !== "string" || /[\u4e00-\u9fff]{4,}/u.test(line));
    if (rewriteAllowed("ds.precautionWording")) {
      precautions = precautions.map((line) => typeof line === "string" ? withPatientFacingWorkflowWording(line, Boolean(options?.nonDosePage)) : line);
      precautions = withoutRepeatedTopicLines(precautions);
      // 只剩「方中有木香、当归等药。」这种不带任何提示的半句（后半句被前面哪一步删掉了）：整条不留（2026-10-19 留出例 S078）。
      precautions = precautions.filter((line) => typeof line !== "string" || !isPrecautionStub(line.trim()));
    }
    // 「方中砂仁、木香、陈皮属孕期慎用药」：只留药典孕妇禁用/慎用名单里的药，一味都不在名单里的整句不留（第四十一轮 r1054 回顾，
    // 孕妇恶阻方里的砂仁、陈皮是安胎止呕的药；逐味提示同一口径，见 candidate-boundary-text boundaryRuleShown）。
    precautions = precautions.flatMap((line) => typeof line === "string" ? withoutUnfoundedPregnancyCautionHerbs(line) : [line]);
    // 列在「请把…连同药盒带去就医」「正在服用的…」里的食物不是药（第四十六轮 new45-n03「请把猪血、网购补铁剂…连同药盒带去就医」）。
    if (rewriteAllowed("ds.precautionWording")) precautions = precautions.map((line) => typeof line === "string" ? withoutFoodsInMedicationList(line) : line);
    // 只有条件、没有处理办法的残句（后半句被前面哪一步删掉了：「服药期间如出现胃脘不适。」「方中柴胡、香附等行气之品，请告知医生。」）不留（第四十六轮 new40-m21、new45-n31）。
    if (rewriteAllowed("ds.precautionWording")) {
      precautions = precautions.filter((line) => typeof line !== "string" || !isDanglingPrecaution(line.trim()));
      // 同一页说同一件事的两条（规则补的一句与模型写的一句，第四十六轮 p100c-C032、new45-n23、p100c-C029、p100c-C003）：只留一条。
      precautions = withoutNearDuplicatePrecautions(precautions, [
        ...knownMedicineNames(options?.requiredPrecautions, formula),
        ...records(records(formula?.candidates)[0]?.herbs).map((herb) => String(herb.name || "")),
      ]);
      precautions = withinPrecautionCap(precautions);
    }
    nonPharma.precautions = precautions;
  }
  // 运动保健按病历记录的行动受限写（甲方标准病历 5：拄拐的 78 岁患者写成「以散步、八段锦为主」）。
  const mobility = (options?.requiredPrecautions || []).find((item): item is Extract<RequiredPrecaution, { kind: "mobility_limited_exercise" }> =>
    item.kind === "mobility_limited_exercise");
  if (mobility && nonPharma && typeof nonPharma.exercise === "string" && nonPharma.exercise.trim()) {
    nonPharma.exercise = exerciseForMobilityLimitation(nonPharma.exercise, mobility.limitation);
  }
  if (nonPharma && typeof nonPharma.exercise === "string" && nonPharma.exercise.trim()) {
    nonPharma.exercise = exerciseForPreschoolChild(nonPharma.exercise, options?.herbBoundaryAudience?.ageYears);
  }
  for (const treatment of records(nonPharma?.tcmTreatments)) {
    for (const key of ["scheduleSuggestion", "techniqueBoundary"]) {
      // 先去掉「实际取穴由现场医师复核」「实际间隔与疗程由面诊医生…确定 / 调整」这类操作人员要求，
      // 再按出卡处同一个函数改写流程用语（此前已签名、仍在回放的结果也按同一口径）。
      if (typeof treatment[key] === "string") {
        const original = String(treatment[key]);
        // 目录原文里系统讲自己不输出什么的半句（「不输出进针方向和深度」「深刺、透刺和高风险解剖区域不由系统给出操作参数」，
        // 2026-10-18 甲方病历 3 与留出集 S086 评审判工程用语）也一并去掉。
        // 目录模板的「进针深度、补泻手法、留针时长与禁忌由现场医师复核后确定」「毫针操作、证型配穴和禁忌由具备资质的医师复核」
        // 与「适用于成人普通急性/亚急性咳嗽已明确风寒袭肺者；流感…不适用」（选模板用的适用范围，2026-10-29 甲方实测 46 岁咳嗽的针刺卡）
        // 同属写给系统的话，一并去掉。
        treatment[key] = clinicalTreatmentScheduleWording(original
          .replace(/[；;，,]?\s*实际(?:取穴|间隔与疗程)[^。；;]*?(?:复核|确定|调整)。?/g, "。")
          .replace(/[；;，,]?\s*[^。；;，,]*?由[^。；;，,]{0,8}?(?:医师|医生)[^。；;，,]{0,6}?复核(?:后确定)?。?/g, "。")
          .replace(/[^。]*适用于[^。]*不适用。?/g, "")
          .replace(/[；;，,]?\s*[^。；;，,]*?(?:不输出|不由系统给出|系统不(?:给出|输出))[^。；;]*。?/g, "。")) || original;
      }
    }
    if (Array.isArray(treatment.suggestedSitesOrPoints)) {
      treatment.suggestedSitesOrPoints = treatment.suggestedSitesOrPoints.map((item) => typeof item === "string" ? item.replace(/[（(]按证型加选[）)]/g, "") : item);
    }
  }
  // 辨证阶段已采纳的患者原话（主证依据与各病机节点的患者事实）：随证加减的触发条件说的症状这里已有，就不是「若」出现的变化。
  const recordedFacts = modificationPresenceFactsFor(options?.recordText || "", { overview: priorOverview as { primarySyndromeBasis?: unknown } | undefined, pathogenesis: { chain: records(record(reasoning.pathogenesis)?.chain) } });
  const triggerContext = { caseState: options?.caseState, recordText: options?.recordText, prior: { overview: { tcmDiseaseName: String(priorOverview?.tcmDiseaseName || ""), primarySyndrome: String(priorOverview?.primarySyndrome || ""), recommendedFormulaNames: Array.isArray(priorOverview?.recommendedFormulaNames) ? priorOverview.recommendedFormulaNames as string[] : [] } }, priorityEvaluation: options?.priorityEvaluation };
  // 第五十二轮：定稿后写加减开着时，写作并复核过的主症补强行不按「主诉本身」去掉（留存过滤与末端教材补行里的留存同一开关）。
  const authoredModifications = modificationAuthoringEnabled();
  if (rewriteAllowed("ds.retainFindings") && formula && Array.isArray(formula.modifications)) formula.modifications = retainModificationFindings(records(formula.modifications), { ...triggerContext, allowMainSymptom: authoredModifications });
  // 备用加减（「若X」而病历里没有X）不交付（第四十四轮，2026-11-14 用户：甲方页面默认勾选、没有确认的地方，评审按患者实际病情判）。
  // 编译阶段已按同一判据不列；这里兜住补写、核对之后的行与旧缓存。病历原文拿不到时（没传 recordText）不动，免得把已见的也删了。
  if (rewriteAllowed("ds.retainFindings") && formula && Array.isArray(formula.modifications) && options?.recordText && !standbyModificationsDelivered()) {
    formula.modifications = records(formula.modifications).filter((item) =>
      modificationIsTextbookFill(item, triggerContext) || !(typeof item.trigger === "string" && /^\s*(?:若|如果?|倘若|假如)/u.test(item.trigger) && !presentModificationCondition(item.trigger, recordedFacts, triggerContext)));
  }
  const projectModification = (modification: Json) => {
    // 触发条件是病历已有的症状（「若抽搐」而病历已有抽搐，2026-10-20 第八轮 X-G-0570、X-G-0617）：条件式「若X」是给还没出现的变化备的，
    // 现症写成「若」是把事实当假设。改成「本例已见X」；依据是模型自拟的备用加减时一并换成病历原句。判据与改写见 presentModificationCondition。
    if (rewriteAllowed("ds.projectModification") && recordedFacts && typeof modification.trigger === "string" && /^\s*(?:若|如果?)/u.test(modification.trigger)) {
      const present = presentModificationCondition(modification.trigger, recordedFacts, triggerContext);
      if (present) {
        modification.trigger = present.trigger;
        const evidence = record(modification.evidence);
        if (evidence && evidence.source === MODEL_CONDITIONAL_MODIFICATION_EVIDENCE_SOURCE) {
          evidence.source = `患者原文：${present.quote}`;
          evidence.confidence = "中";
        }
      }
    }
    if (rewriteAllowed("ds.projectModification") && typeof modification.riskNote === "string" && /药味工作台|重新审方/.test(modification.riskNote)) modification.riskNote = "";
    const handling = modification.action === "加" ? modificationDecoctionPhrase(String(modification.herbName || "")) : "";
    if (handling && !String(modification.riskNote || "").includes(handling)) modification.riskNote = [handling, modification.riskNote].filter(Boolean).join("；");
    // 加减理由里这味药没有的功效（2026-10-19 M 集 BEST4SDT-193 北沙参「益气养阴」、TCM-SD-448967 连翘「清热散结兼通肠腑」）：
    // 与药味功效栏同一判据（herbFunctionClaimUnsupportedPhrases），从小句头尾去掉；夹在中间去不干净的小句整句不留（只剩它时不动）。
    if (rewriteAllowed("ds.projectModification") && !(m04FinalContentPolicy().enabled && m04FinalContentPolicy().modifications === "on") && typeof modification.reason === "string" && typeof modification.herbName === "string" && modification.reason.trim()) {
      modification.reason = withoutUnsupportedReasonPhrases(modification.reason, herbFunctionKnowledgeForDisplay(modification.herbName), modification.herbName.trim());
    }
  };
  for (const modification of records(formula?.modifications)) projectModification(modification);

  // 缓存与编译共用每条件一个独立方案；教材明确的伙伴药仍按一药一行保留。
  if (formula && Array.isArray(formula.modifications)) {
    const populationContext = options?.recordText || (options?.caseState ? clinicalGroundingText(options.caseState as CaseState) : "");
    formula.modifications = records(formula.modifications).filter((item) => item.action !== "加" ||
      !herbAdditionPopulationConflict(String(item.herbName || ""), populationContext));
    // 触发条件残缺到只剩泛称的加减不留（「若临床」：教材「临床可加槟榔、木香」被切成条件，2026-10-20 第八轮 X-G-0020）。源头已在教材表载入时去掉
    //（tcm-textbook-syndromes TEXTBOOK_GENERIC_CONDITION），这里兜住已缓存的结果与模型自己写出的同类触发。
    if (rewriteAllowed("ds.filterModifications")) formula.modifications = records(formula.modifications).filter((item) => !GENERIC_ONLY_TRIGGER.test(String(item.trigger || "")));
    // 同一味药只加一次（编译与补写之后都可能重复，见 withoutRepeatedAddedHerbs）。
    formula.modifications = withoutMutuallyIncompatibleAdditions(records(formula.modifications),
      records(records(formula.candidates)[0]?.herbs).map((herb) => String(herb.name || "")));
    if (rewriteAllowed("ds.filterModifications")) formula.modifications = withoutRepeatedModificationConditions(withoutRepeatedAddedHerbs(records(formula.modifications)));
    // 「调整/减」某药而这味药已不在最终药味里（第四十六轮 p100c-C018；定稿也做一次，这里兜住缓存与补写之后的行）。
    if (rewriteAllowed("ds.filterModifications")) formula.modifications = withoutModificationsOnAbsentHerbs(records(formula.modifications),
      records(records(formula.candidates)[0]?.herbs).map((herb) => String(herb.name || "")));
    formula.modifications = records(formula.modifications).filter((item) => item.action !== "调整" ||
      (typeof item.doseOrHandling === "string" && /^\d{1,3}(?:\.\d)?g$/u.test(item.doseOrHandling) && modificationDoseWithinPharmacopoeia(item.doseOrHandling, String(item.herbName || ""), "调整")));
    if (rewriteAllowed("ds.filterModifications")) {
      const seen = new Set<string>();
      formula.modifications = records(formula.modifications).filter((item) => {
        const key = `${String(item.trigger || "").replace(/^若/u, "").replace(/[\s，,。；;：:]/gu, "")}|${String(item.action || "")}|${compositionIdentityName(String(item.herbName || "")) || String(item.herbName || "")}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }
  }
  if (formula && options?.caseState && options.recordText && Array.isArray(formula.modifications)) {
    formula.modifications = fillTextbookModificationConditions(records(formula.modifications), reasoning as unknown as ClinicalReasoningResultV2, options.caseState as CaseState,
      records(records(formula.candidates)[0]?.herbs).map((herb) => String(herb.name || "")), { recordText: options.recordText, priorityEvaluation: options.priorityEvaluation, authored: authoredModifications,
        prepareRow: (row) => deliveredProcessedHerbNames({ formula: { candidates: [], modifications: [row] } }, options) });
    // 新补的行在同一次投影里也完成现症写法、理由与煎法附注清理。
    for (const modification of records(formula.modifications)) projectModification(modification);
  }
  if (formula && Array.isArray(formula.patentAndWestern)) {
    const herbs = records(records(formula.candidates)[0]?.herbs).map((herb) => ({ name: String(herb.name || ""), role: String(herb.role || "") }));
    formula.patentAndWestern = records(formula.patentAndWestern).filter((medicine) => !patentMedicineDuplication(medicine, herbs, [], records(formula.modifications)));
  }
}

/**
 * 加减理由里去掉无依据的功效说法：只从小句头尾去（「益气养阴」→「养阴」，「清热散结兼通肠腑」→「清热散结」）。讲与别的药、与病机关系的小句
 *（「助凉血止血之力」「使…」）不动；说法夹在小句中间的也不动（理由是成句的话，抠掉中间的词会成残句）。一句不剩时原样。
 */
/** 句首去掉一个动宾词后剩下的以病邪/气血字开头（「散寒湿」→「湿…」）：去掉的词原本连着宾语，剩下的是残句。 */
function leavesObjectFragment(clause: string, rest: string): boolean {
  return clause.endsWith(rest) && /^[寒湿热风燥火痰瘀毒气血阴阳]/u.test(rest);
}

function withoutUnsupportedReasonPhrases(reason: string, knowledge: string, herbName = ""): string {
  const unsupported = herbFunctionClaimUnsupportedPhrases(reason, knowledge);
  if (unsupported.length === 0) return reason;
  // 顿号连着的几项功效也逐项看（「辛夷疏散风热、宣通鼻窍」，第四十六轮 rt-621376）；小句以药名起头的，药名之后才是功效。
  const clauses = reason.split(/([，,；;、])/u);
  const kept: string[] = [];
  for (let index = 0; index < clauses.length; index += 2) {
    const whole = clauses[index].trim();
    const separator = clauses[index + 1] || "";
    const head = herbName && whole.startsWith(herbName) && whole.length > herbName.length ? herbName : "";
    const clause = whole.slice(head.length);
    if (/^(?:助|使|配|协|以|防|制约|佐|兼顾|针对)/u.test(clause)) {
      kept.push(whole, separator);
      continue;
    }
    let rest = clause;
    for (let changed = true; changed;) {
      changed = false;
      for (const phrase of unsupported) {
        if (rest.startsWith(phrase)) { rest = rest.slice(phrase.length).replace(/^[以而并及与和兼且]+/u, ""); changed = true; }
        else if (rest.endsWith(phrase)) { rest = rest.slice(0, -phrase.length).replace(/[以而并及与和兼且]+$/u, ""); changed = true; }
      }
    }
    // 去掉之后剩下的两个字得自己是一条功效（落在功效概念组里，或是知识库原文的一段）：「温补心阳」去「温补」剩「心阳」不留。
    // 从句首去掉的词带着宾语（「散寒湿以止腹痛」去「散寒」剩「湿以止腹痛」，2026-11-08 第三十七轮甲方 11.05 病历10）：整句不留。
    if (rest !== clause && leavesObjectFragment(clause, rest)) continue;
    if (rest !== clause && (!/[\u4e00-\u9fff]{2,}/u.test(rest) ||
      (rest.length < 3 && !herbFunctionPhraseRecognized(rest) && !knowledge.includes(rest)))) continue;
    kept.push(rest === clause ? whole : `${head}${rest}`, separator);
  }
  const text = kept.join("").replace(/[，,；;、]+$/u, "").replace(/^[，,；;、]+/u, "");
  return text || reason;
}

/**
 * 「二药/两味」前面同一句里只点到一味本方药时，数量词不成立（2026-10-18 留出集 S145：「黄柏苦寒清下焦湿热，二药相合清利…共为君」，
 * 另一味已不在方中）。去掉数量词与紧跟的「相合/合用」，其余照留；点到两味及以上的不动。
 */
function withRecountedPairWords(text: string, herbNames: readonly string[]): string {
  // 数前面点名了几味本方的药：别名经 formulaAnalysisHerbMentions 认（桂心、炮附片、麦门冬、熟地），它漏掉的再按原名与组成身份名找
  //（它会把「升麻散火」里的「升麻散」当方名，漏数升麻；2026-10-18 回放：甲方病历 7「升麻…，生地黄…，二药为臣」曾被误改）。
  const own = new Set(herbNames.map((name) => compositionIdentityName(name)).filter(Boolean));
  const variants = herbNames.map((name) => ({ identity: compositionIdentityName(name), names: [...new Set([name, compositionIdentityName(name)].filter((value): value is string => Boolean(value) && value.length >= 2))] }));
  const namedCount = (value: string) => new Set([
    ...formulaAnalysisHerbMentions(value).map((mention) => compositionIdentityName(mention.token)).filter((identity) => own.has(identity)),
    ...variants.filter((variant) => variant.names.some((name) => value.includes(name))).map((variant) => variant.identity),
  ]).size;
  // 按句号分句数：「二药」常跨分号指前后两味（「盐黄柏…；苍术…，二药寒温相制」，留出例 S086）。前面只点了一味药时才去掉
  //（「黄柏…，专清下焦湿热；二药相合…」，苍术那一句已被去掉，留出例 S145）。
  return text.split(/(?<=[。！!])/u).map((sentence) => sentence.replace(/([；;，,]?)\s*[二两](?:药|味)(?:相合|合用|配伍|相配|同用)?/gu, (match, separator: string, offset: number) =>
    namedCount(sentence.slice(0, offset)) === 1 ? (separator ? "，" : "") : match)).join("");
}

/** 处方里有没有这味药的同一规格：组成身份相同，且生/熟/炙/炒等炮制写法不冲突（「去熟地黄…以生地黄」是换药，不算在方中）。 */
function presentSameForm(name: string, present: ReadonlyMap<string, readonly string[]>): boolean {
  const identity = compositionIdentityName(name);
  // 受治理目录裁定为同一味、只是不自动归一的古名（白蜜即蜂蜜）也算：「去白蜜之冲服而取蜂蜜入煎」去的就是方中的蜂蜜
  //（2026-10-19 M 集 TCM-SD-485454、BEST4SDT-193 黄芪汤）。
  const adjudicated = governedTcmHerbAdjudicatedCanonical(name);
  const forms = present.get(identity) || (adjudicated ? present.get(compositionIdentityName(adjudicated)) : undefined);
  if (!forms) return false;
  const prefix = (value: string) => value.match(/^[生熟炙炒焦煅制]/u)?.[0] || "";
  return forms.some((form) => form === name || prefix(form) === prefix(name));
}

/** 方义里点名去掉某几味药（「去桑皮之重复而留其泻肺之意」），而这几味按组成身份都在处方里：这一小句不实，去掉。 */
/** 名字对齐后两边成了同一味（「去炒黑芝麻，以生地黄易生地黄」，第三十四轮 病历 9）：这一小句不留。 */
/**
 * 方义里照抄的组方规则与剂量数据用语（2026-11-14 第四十五轮终审复核：C096「因组成身份下限需保留十一味，本方仅取十味，余一味以精简佐使处理」、
 * C055「因本方在本地标准剂量资料中暂无可执行的逐味剂量基准」、C041「去川牛膝、五加皮以合十味之限」）。这是提示词里的话，医生读不出意思。
 * 整句讲组成下限、精简佐使的删整句；讲剂量资料的删那一小句；「以合…之限」删这几个字。没有命中时逐字节不变。
 */
// 提示词【本例高影响治法方向的成立情况】里的话（「改以方向已成立之活血通络药味充实层次」，第四十六轮复核 C042）：讲的是服务端核对，删那一小句。
const DIRECTION_STATUS_TALK = /方向(?:已|未)成立|(?:已|未)成立(?:之|的)?方向|高影响(?:治法)?方向/u;
export function withoutInternalCompositionTalk(analysis: string): string {
  return analysis.split(/(?<=。)/u)
    .filter((sentence) => !rxtextPolicy.internalCompositionWholeSentenceTerms.some((term) => sentence.includes(term)))
    .map((sentence) => sentence.split(/(?<=[，,；;])/u)
      .filter((clause) => !rxtextPolicy.internalCompositionTerms.some((term) => clause.includes(term)) && !new RegExp(rxtextPolicy.compositionLimitPattern, "u").test(clause) && !DIRECTION_STATUS_TALK.test(clause))
      .join("").replace(/[，,；;]+(?=。|$)/gu, /。$/u.test(sentence) ? "。" : ""))
    .join("").trim();
}

export function withoutSelfSwapClause(analysis: string): string {
  return analysis.replace(/[，,；;]?\s*(?:并|且)?以([\u4e00-\u9fff]{2,6})易\1(?=[。，,；;]|$)/gu, "");
}

function withoutFalseNamedRemovalClaims(analysis: string, present: ReadonlyMap<string, readonly string[]>): string {
  return analysis.split(/(?<=。)/u).map((sentence) => {
    // 带问号的句子是模型的自问自答，由 withoutQuestionChatter 整段处理，这里不动。
    if (/[？?]/u.test(sentence)) return sentence;
    // 「去川芎之峻行、以荆芥易荆芥穗」：顿号后接「以…易」的是另一件事，先拆开再各自判（第四十一轮 m35：前半「去川芎」因后半有「易」整句被当成换药留下，
    // 而川芎在方中）。
    const clauses = sentence.split(/(?<=[，,；;])|(?<=、)(?=以[\u4e00-\u9fff]{1,6}(?:易|代|换))/u);
    const kept = clauses.flatMap((clause) => {
      const body = clause.replace(/^\s*(?:并|且|再)?/u, "");
      if (!/^(?:去|去掉|删去|减去)/u.test(body)) return [clause];
      // 换药不是删药：「去茯神易茯苓」「去鹿角胶改以鹿胶珠」「去茯神而以茯苓宁心」照留。
      if (/[易改换代]|而以/u.test(body)) return [clause];
      // 去的对象到「而/并/加/增」或小句末为止：「去原方之燥烈而增玄参」去的不是玄参。对象里「之」前是性状、之后才是药
      //（「去原方中辛温走窜之川芎减量」「去原方之甘草用量从简」，2026-10-19 M 集 BEST4SDT-118、H 集 X-H-0456：川芎、甘草都在方中）。
      const claim = body.match(/^(?:去|去掉|删去|减去)(?:原方中?|其)?([^，,。；;]{1,16}?)(?=、?(?:而|并|加|增)|[，,。；;]|$)/u);
      const named = formulaAnalysisHerbMentions(claim?.[1] || "").map((mention) => mention.token).filter(Boolean);
      if (!claim || named.length === 0 || !named.every((name) => presentSameForm(name, present))) return [clause];
      // 同一小句后半说的是加药（「去人参加柿蒂以专于降逆止呃」「…用量从简并加苍术」）：加药那半句留下。
      const rest = body.slice(claim[0].length).replace(/^[、]?(?:用量不变)?(?:而|并且|并|且)?/u, "");
      return /^(?:加|增)/u.test(rest) ? [rest] : [];
    });
    if (kept.length === clauses.length && kept.every((clause, index) => clause === clauses[index])) return sentence;
    const joined = kept.join("");
    return /[，,；;]$/u.test(joined) && /。$/u.test(sentence) ? `${joined.replace(/[，,；;]$/u, "")}。` : joined;
  }).join("");
}

/**
 * 自拟方没有原方可去：「去赤芍、去夏枯草、去菊花，全方共奏…」是修复轮留下的自述（第三十六轮甲方 11/2 左眼结膜赘生物），
 * 说的药医生在方里也找不到。小句开头是「去 + 药名列表」、只点药名时整句不留；「去湿」「去瘀生新」这类动宾不是药名，不动。
 */
function withoutSelfDevisedRemovalClauses(analysis: string): string {
  return analysis.split(/(?<=。)/u).filter((sentence) => {
    // 「去X者，…」是一整句解释为什么去：连解释一起不留（「去柴胡、马勃、炒牛蒡子者，本例无卫分表证，故精简」）。
    const head = sentence.split(/[，,；;。]/u)[0];
    return !(head.endsWith("者") && removalClauseOfOnlyHerbNames(head));
  }).map((sentence) => {
    const clauses = sentence.split(/(?<=[，,；;])/u);
    const kept = clauses.filter((clause) => !removalClauseOfOnlyHerbNames(clause.replace(/[，,；;。]$/u, "")) &&
      !new RegExp(rxtextPolicy.orphanSwapOpeningPattern, "u").test(clause.trim()));
    if (kept.length === clauses.length) return sentence;
    const joined = kept.join("");
    return /[，,；;]$/u.test(joined) && /。$/u.test(sentence) ? `${joined.replace(/[，,；;]$/u, "")}。` : joined;
  }).join("");
}

function removalClauseOfOnlyHerbNames(clause: string): boolean {
  const list = clause.trim();
  if (!/^(?:并|且|再)?(?:去掉|去|删去|减去)/u.test(list)) return false;
  return list.split("、").every((item) => {
    const name = item.replace(/^(?:并|且|再)?(?:去掉|去|删去|减去)?(?:原方中?)?/u, "").replace(/者$/u, "").trim();
    const mentions = formulaAnalysisHerbMentions(name);
    return mentions.length === 1 && mentions[0].token === name;
  });
}

/** 只剩泛称的触发条件（临床/方中/症状/病情/诸症/上述/上症，后面至多一个程度词）：不是哪一种变化。同一组泛称见 TEXTBOOK_GENERIC_CONDITION。 */
const GENERIC_ONLY_TRIGGER = /^\s*(?:若|如果?)?\s*(?:临床|方中|症状|病情|诸症|上述|上症)(?:上|较重|较严重|严重|明显|加重|可加|变化)?者?\s*[，,。]?\s*$/u;

/**
 * 方剂目录里没有这首方的原书时，出处栏只写教材书名（2026-10-20 第八轮，X-G-0679/0629：「加味逍遥散：《中医内科学》内伤发热·气郁发热证代表方」
 * 评审判出处栏夹了说明文字）。哪一病、哪一证的代表方是方药来由，不是出处。此前的旧写法（带「…代表方」）在再投影时照样升级成本写法。
 */
function textbookSourceNote(row: { book: string }): string {
  return `《${row.book}》`;
}

/** 教材行的组成是否几张方的并集（合方行没有分方组成）：出处按组成认方时用（textbookFormulaOriginalSource）。 */
function textbookCompositionOptions(row: { id?: string; formulas: readonly string[]; compositionByFormula?: readonly unknown[] }): { compositionIsUnion: boolean; textbookRowId?: string } {
  return { compositionIsUnion: row.formulas.length > 1 && !(row.compositionByFormula?.length), textbookRowId: row.id };
}

/**
 * 处方确以教材代表方中的哪几张为主体（组成过半在方中）。
 *
 * 基准有两个，取高的：教材行自带的组成（外科、妇科的合方常只列一部分，个别方没有列），与方剂目录里该方的组成。
 * 药名按组成身份比（龙胆草=龙胆、当归尾=当归、生甘草=甘草、麻子仁=火麻仁）——此前按字面比，
 * 合成集 6 例辨证阶段定了教材代表方、处方也确是那张方，方名却落成「自拟方」，两个阶段方名不一致。
 * 教材行的组成不分属哪张方：合方时它过半只说明「并集过半」，各张都算；目录能分清时按目录各算各的。
 */
function textbookFormulasCoveredByPrescription(row: { formulas: string[]; composition: string[]; formulaCompositions?: ReadonlyArray<{ formula: string; herbs: readonly string[] }> }, herbNames: readonly string[]): string[] {
  // 同一小方阈值约束教材锚定和缓存重投影；合方按整体判，不把其中的小方当作单独底方。
  if (smallBaseOverextended(row.formulas.join("合"), herbNames)) return [];
  // 方名承载药不在处方里的方不算（与交付方名同一判据 formulaNameIdentityHerbsMissing：知柏地黄丸而方中无知母、黄柏）。
  const formulas = row.formulas.filter((name) => formulaNameIdentityHerbsMissing(name, herbNames).length === 0);
  if (formulas.length < row.formulas.length) return formulas.length > 0 ? textbookFormulasCoveredByPrescription({ ...row, formulas }, herbNames) : [];
  const present = new Set(herbNames.map((name) => compositionIdentityName(name)).filter(Boolean));
  const share = (ingredients: readonly string[]) => {
    const ids = [...new Set(ingredients.map((name) => compositionIdentityName(name.replace(/[（(][^）)]*[）)]/g, ""))).filter(Boolean))];
    return ids.length === 0 ? 0 : ids.filter((id) => present.has(id)).length / ids.length;
  };
  // 三味及以下的小方由全部药味界定（左金丸＝黄连＋吴茱萸）：少一味就已经不是这首方。此前按「过半」算，
  // 处方只有黄连仍交付「左金丸加减」，方义还写着吴茱萸的反佐（2026-10-24 甲方 100 例 C018）。
  const covered = (ingredients: readonly string[]) => {
    const size = new Set(ingredients.map((name) => compositionIdentityName(name.replace(/[（(][^）)]*[）)]/g, ""))).filter(Boolean)).size;
    return share(ingredients) >= (size > 0 && size <= 3 ? 1 : 0.5);
  };
  const byCatalog = row.formulas.filter((name) => formulaCompilationReferences([name]).some((reference) => covered(reference.ingredients)));
  // 目录里没有这个名字、只有剂型不同的同名方（四妙散—四妙丸，governedDosageFormVariantComposition）：按那份组成算覆盖，合方名里不丢这一首
  //（2026-10-20 第八轮，S145「四妙散合宣痹汤」处方有黄柏、薏苡仁、牛膝，方名只剩「宣痹汤加减」）。基准是另一首方的组成，门槛取 75%。
  const byVariant = row.formulas.filter((name) => formulaCompilationReferences([name]).length === 0 && share(governedDosageFormVariantComposition(name)) >= 0.75);
  // 目录没有、教材这一行把组成单列了的方（二陈平胃散合三子养亲汤）：按教材那份算。此前合方里只有一张目录查得到时另一张就被丢掉，方名只剩「三子养亲汤加减」（第三十三轮 4 例）。
  const byRow = row.formulas.filter((name) => formulaCompilationReferences([name]).length === 0 &&
    covered(row.formulaCompositions?.find((item) => item.formula === name)?.herbs || []));
  if (byCatalog.length > 0 || byVariant.length > 0 || byRow.length > 0) return row.formulas.filter((name) => byCatalog.includes(name) || byVariant.includes(name) || byRow.includes(name));
  if (!covered(row.composition)) return [];
  // 编译目录核不了、方名目录（各版本）核得了的，也要过半（M 集 test-482「化坚二陈丸加减」只剩黄连、甘草，按教材行合集算过了半，目录覆盖 0.33）。
  const catalogCovered = (name: string) => formulaCompilationReferences([name]).length > 0 || (formulaNameCatalogCoverage(name, herbNames) ?? 1) >= 0.5;
  if (row.formulas.length < 2) return row.formulas.filter(catalogCovered);
  // 合方行里有目录组成可核的方，就只认目录核不了的那几首（2026-10-19 验收集 X-G-2312：「椒目瓜蒌汤合十枣汤」处方里一味十枣汤的药都没有，
  // 整行药味过半仍把两首都算上）。核得了的方由上面的逐方核对决定。
  const uncheckedNames = row.formulas.filter((name) => formulaCompilationReferences([name]).length === 0);
  const unchecked = uncheckedNames.filter(catalogCovered);
  if (uncheckedNames.length > 0 && unchecked.length === 0) return [];
  return unchecked.length > 0 ? unchecked : [...row.formulas];
}

function withoutQuestionChatter(analysis: string): string {
  return analysis.split(/(?<=[。！!])/).map((sentence) => {
    const clauses = sentence.split(/(?<=[，,；;？?])/);
    const at = clauses.findIndex((clause) => /[？?]/.test(clause));
    if (at < 0) return sentence;
    // 问号小句及其后的同句内容（「不，川芎保留。」）都是自我更正的过程，只留问号之前的部分。
    const kept = clauses.slice(0, at).join("").replace(/[，,；;]$/, "");
    return kept ? `${kept}。` : "";
  }).join("");
}

/** 方义里「去原方中…之品」这类说删了原方药味的小句。 */
/** 注意事项里叫患者别在皮损/患处针刺的小句。 */
// 2026-10-18：「皮肤红肿灼热处不宜针刺」（留出例 S143 丹毒）——「红肿」与「处」之间可隔几个字，病灶同理。
// 2026-10-18：「皮损局部不作针刺」（甲方标准病历 8 三次生成之一）——否定词还有「不作/不做/不施」。
/** 规则注意事项提示词条目的标题式开头（有限闭集：育龄女性/备孕/服法与忌口这几项的标题）。 */
const PROMPT_ITEM_HEADING = /^(?:育龄女性[，,]?妊娠与哺乳情况(?:均)?未记录|患者备孕或未避孕|服法与忌口)[：:]\s*/u;
/**
 * 模型照抄给它的核对清单写成的第三人称开头（2026-10-19：「患者一年内分娩，如正在哺乳…」甲方病历 3；「病历记录患者已自服板蓝根颗粒」
 * 「病历记录已自服麝香通心滴丸」M 集 MTCMB-33、73；「患者68岁，服药期间起身宜缓」RobustSDT-0438）：换成对患者说的话。闭集。
 */
const THIRD_PERSON_PROMPT_OPENINGS: ReadonlyArray<[RegExp, string]> = [
  // 外用药不说「自服」（「病历记录患者已自服青鹏软膏」，M 集 TCM-SD-482122）。
  [/^病历记录(?:患者)?(?:已|曾)?自服(?:了)?(?=[^，,。；;]*?(?:乳膏|软膏|凝胶|搽剂|擦剂|洗剂|洗液|贴剂|贴膏|膏药|贴|酊|喷雾剂|气雾剂|滴眼液)(?:[，,。；;]|$))/u, "您已外用"],
  [/^病历记录(?:患者)?(?:已|曾)?自服(?:了)?/u, "您已自服"],
  [/^患者(?:近)?(?:一年|1年)内(?:曾)?分娩[，,]\s*/u, "产后"],
  [/^患者(\d{1,3})岁[，,]/u, "您$1岁，"],
];
/** 劝进热粥助汗的小句（「可进热粥助汗」「服后喝碗热稀粥」）；「忌热粥」这类否定说法不算。 */
const PORRIDGE_TO_SWEAT = /(?<![忌勿不禁])(?:啜|喝|进|食|吃|饮)[^，,。；;]{0,4}热(?:稀)?粥/u;
const LOCAL_NEEDLING_FORBIDDEN = /(?:皮损|局部|患处|病灶|红肿[^，,。；;]{0,4}处|疱疹|皮疹)[^，,。；;]{0,6}(?:暂不|不宜|勿|避免|禁止|不可|不要|不作|不做|不施)[^，,。；;]{0,4}(?:施针|针刺|针)/u;

/** 组成身份，生用写法算同一味（生地黄 = 地黄）：与开方编译里判断加减是否重复同一口径。 */
function rawFormHerbIdentity(name: string): string {
  const trimmed = name.trim();
  return compositionIdentityName(trimmed.length >= 3 ? trimmed.replace(/^生/u, "") : trimmed);
}

/**
 * 方义开头一句（「本方以X为基础加减，去A，加B。」）里不实的加药说法：「加B」的B已在原方组成里，去掉B（都去掉时整小句不留）；
 *「以B易原方B'」两边是同一味，整小句不留。只看第一句，后面讲配伍的话不动。
 */
function withoutFalseAdditionClaims(analysis: string, catalogIds: ReadonlySet<string>, catalogExactIds: ReadonlyMap<string, ReadonlySet<string>> = new Map()): string {
  const end = analysis.indexOf("。");
  const first = end >= 0 ? analysis.slice(0, end) : analysis;
  const rest = end >= 0 ? analysis.slice(end) : "";
  // 「去石膏、加生地黄」：加药说法也会跟在顿号后面（2026-10-17 生产复测病历 9），顿号后紧跟「加」的地方同样切开。
  const clauses = first.split(/[，,；;]|、(?=(?:并|再|另)?加)/);
  const kept = clauses.flatMap((clause, index) => {
    const swap = clause.match(/^\s*(?:并|且)?以([^，,；;易]{2,6})易(?:原方(?:中)?)?([^，,；;并]{2,6})/u);
    if (swap && rawFormHerbIdentity(swap[1]) === rawFormHerbIdentity(swap[2])) return [];
    // 「以生地黄易之」：代词换药，「之」前面没有被去掉的药（开头一句改写后只剩「本方以消风散为基础加减，以生地黄易之」，
    // 2026-10-27 本地甲方病历 9），而换上的药本来就在原方组成里（原方写这味药本身，或写未经炮制的基原名：地黄涵盖生地黄）。
    // 前面有「去原方熟地之滋腻」这类先行词时照留（桃红四物汤）。
    const pronounSwap = clause.match(/^\s*(?:并|且)?以([^，,；;易]{2,6})易之\s*$/u);
    if (pronounSwap && !clauses.slice(0, index).some((previous) => /去/u.test(previous))) {
      const raw = rawFormHerbIdentity(pronounSwap[1]);
      const listed = raw ? catalogExactIds.get(raw) : undefined;
      if (listed && (listed.has(canonicalTcmHerbIdentity(pronounSwap[1])) || listed.has(raw))) return [];
    }
    const addition = clause.match(/^(\s*(?:并|再|另)?(?:加用|加入|加))([^，,；;]+)$/u);
    if (!addition) return [clause];
    const names = addition[2].split(/[、和及与]/u).map((item) => item.trim()).filter(Boolean);
    const remaining = names.filter((item) => !catalogIds.has(rawFormHerbIdentity(item)));
    if (remaining.length === names.length) return [clause];
    return remaining.length > 0 ? [`${addition[1]}${remaining.join("、")}`] : [];
  });
  if (kept.length === clauses.length && kept.every((clause, index) => clause === clauses[index])) return analysis;
  return `${kept.join("，")}${rest}`;
}

// 2026-10-18：说法不止「…之品」——留出例 S076 六味地黄丸六味俱在，方义写「去原方中偏于清利的配伍重心」。
// 「配伍（重心）/部分/成分」同样是说删了原方的东西；只在原方药味逐味都在处方里时才去，查不到组成时不动。
// 「去原方之峻消」「去原方之燥烈」：去掉的是原方的某种药性（2026-10-19 H 集 X-H-0331 保和丸七味俱在），同样是说删了原方的东西。
const REMOVAL_CLAIM_ENDING = "(?:之品|之药|药味|诸药|之味|的?配伍(?:重心)?|部分|成分|之(?:峻|燥|寒|温|滋|腻)[\\u4e00-\\u9fff]{0,2})";
// 宾语明写「原方/本方」的整小句不看结尾（第四十轮，11.05 病历8：模型写了半句「去原方中与本证无涉之偏，」，玉女煎五味其实都在方中）。
const REMOVAL_CLAIM_BODY = `(?:去|删去|减去|去掉)(?:(?:原方|其)?[^，,。；;]{0,20}?${REMOVAL_CLAIM_ENDING}|(?:原方|本方)[^，,。；;]{0,20}?(?=[，,。；;]|$))`;
const REMOVAL_CLAIM_CLAUSE = new RegExp(`(?:^|[，,。；;])\\s*(?:并|且)?${REMOVAL_CLAIM_BODY}`, "u");
export function withoutRemovalClaims(analysis: string): string {
  return analysis.split(/(?<=。)/).map((sentence) => {
    const clauses = sentence.split(/(?<=[，,；;])/);
    const kept: string[] = [];
    let dropping = false;
    for (const clause of clauses) {
      const body = clause.replace(/^\s*(?:并|且)?/u, "");
      const claim = body.match(new RegExp(`^${REMOVAL_CLAIM_BODY}(?:后|而)?`, "u"));
      // 点了药名的（「去原方熟地之滋腻，以生地黄易之」）交给按药名、按炮制写法核对的 withoutFalseNamedRemovalClaims：
      // 这里按组成身份算「都在方中」，熟地黄与生地黄是同一身份，会把换药说成删药。
      if (claim && formulaAnalysisHerbMentions(claim[0]).length > 0) {
        dropping = false;
        kept.push(clause);
        continue;
      }
      if (claim) {
        // 同一小句里「去…之品后以附子、肉桂为君」：只去掉说删药的部分，后面的话留下。
        const rest = body.slice(claim[0].length);
        dropping = true;
        // 只留「以附子、肉桂为君」这种自成一句的后半；「以免过峻之弊」「以防…」这类说删药理由的残段一并不留
        //（2026-10-17 本地复测：「本方以龙胆泻肝汤为基础加减，过峻之弊，加牡丹皮…」）。
        // 后半是加药（「去原方之峻消，加芦根…」写成一小句「…之峻消而加芦根」）同样留下，去掉开头的「而/并」。
        const addition = rest.trim().replace(/^(?:而|并且|并|且)(?=(?:加|增))/u, "");
        if (/^(?:加|增)/u.test(addition)) {
          kept.push(addition);
          dropping = false;
          continue;
        }
        if (!/^(?:以|用)[^，,。；;]*为/u.test(rest.trim())) continue;
        kept.push(rest);
        dropping = false;
        continue;
      }
      if (dropping && /^(?:而)?(?:留|保留)/u.test(body)) continue;
      dropping = false;
      kept.push(clause);
    }
    const joined = kept.join("");
    // 去掉的是句末小句时，前一小句收尾的逗号换成句号。
    return /[，,；;]$/.test(joined) && /。$/.test(sentence) ? `${joined.replace(/[，,；;]$/, "")}。` : joined;
  }).join("");
}


/**
 * 饮食里自相矛盾的那一半（2026-10-18；10/17 独立评审：饮食栏写「忌鱼虾」，同页又推荐「清蒸鱼」）：
 * 注意事项与饮食栏里「忌/少食/避免/不宜…」点了名的食物，又出现在饮食栏的推荐小句或食疗卡的食谱里时，去掉推荐的那一半。
 * 依据：《中药学》「疮疡、皮肤病患者应忌食鱼、虾、蟹等腥膻发物」——忌口是辨证的结论，推荐不能与它相反。
 * 食物按点名的词比：「鱼虾蟹」拆成单字，单字只认作食物用的写法（鱼腥草、木鱼不算）。
 */
const AVOID_FOOD_CLAUSE = /(?:忌食?|禁食|少食|少吃|少喝|少饮|避免(?:食用|进食|吃)?|不宜(?:多)?(?:食用?|吃)?|勿食|戒)([^。；;，,]{1,20})/gu;
/**
 * 按类说的忌口对到具体食物（第四十六轮：「少食甜黏之品」又推荐蜂蜜，p100c-C004；「少喝汤水」又推荐炖汤，new45-n40）。词表在
 * diet-restriction-food-categories.source.json；忌口里点到类名时，这一类的具体食物也算点了名。
 */
const DIET_RESTRICTION_CATEGORIES = (dietRestrictionCategoriesJson as { categories: ReadonlyArray<{ restrictionTerms: string[]; foods: string[] }> }).categories;
function avoidedFoods(texts: readonly string[]): string[] {
  const foods = new Set<string>();
  for (const text of texts) {
    for (const match of text.matchAll(AVOID_FOOD_CLAUSE)) {
      for (const category of DIET_RESTRICTION_CATEGORIES) {
        if (category.restrictionTerms.some((term) => match[1].includes(term))) for (const food of category.foods) foods.add(food);
      }
    }
  }
  for (const text of texts) {
    for (const match of text.matchAll(AVOID_FOOD_CLAUSE)) {
      for (const part of match[1].replace(/等.*$/u, "").split(/[、和及与或]/u)) {
        const item = part.replace(/^(?:食|吃|用|进食|食用)/u, "").replace(/(?:之品|类|等|食物|饮品|食品)$/u, "").trim();
        if (/^[鱼虾蟹贝]{2,4}$/u.test(item)) for (const char of item) foods.add(char);
        else if (item.length >= 2 && item.length <= 6) {
          foods.add(item);
          // 「海鲜发物」「辛辣油腻」这类四到六字的并称：两字一段也算点了名。
          if (item.length >= 4) for (let index = 0; index + 2 <= item.length; index += 2) foods.add(item.slice(index, index + 2));
        }
      }
    }
  }
  return [...foods];
}
function mentionsFood(text: string, food: string): boolean {
  if (food.length >= 2) return text.includes(food);
  return new RegExp(`${food}(?!腥草|鳞|翅)`, "u").test(text.replace(/木鱼|鱼腥草|鱼际/gu, ""));
}
function withoutContradictingRecommendation(diet: string, foods: readonly string[]): string {
  if (foods.length === 0) return diet;
  const clauses = diet.split(/(?<=[，,；;。])/u);
  const kept = clauses.filter((clause) => /忌|禁|少食|少吃|少喝|少饮|避免|不宜|勿|戒/u.test(clause) || !foods.some((food) => mentionsFood(clause, food)));
  if (kept.length === clauses.length) return diet;
  const joined = kept.join("").replace(/[，,；;、]+$/u, "");
  return joined && !/[。！？]$/u.test(joined) ? `${joined}。` : joined;
}

/**
 * 医嘱禁食（2026-10-19 晚，Claude 评审 M-TCMChat-test-374：疑肠梗阻，注意事项写「禁食并暂缓经口进食」，同页饮食建议「可选小米粥、蒸蛋」）。
 * 小闭集：「暂缓经口进食」「暂禁饮食」「禁饮食」「暂禁食」本身就是禁食医嘱；「禁食」单独出现时要看后面——
 * 后面接食物名（「禁食辛辣生冷」「禁食海鲜」）是忌口，不是禁食，只有后面是标点、句末、并/及/和/水/饮/期间/至/待这类才算（构词式守卫）。
 */
const FASTING_ORDER = /暂缓经口进食|暂禁饮食|禁饮食|暂(?:时)?禁食|禁食(?=$|[，,；;。、\s（(]|并|及|和|水|禁|饮|期间|至|直至|待|观察)/u;
export function fastingOrdered(texts: readonly string[]): boolean {
  return texts.some((text) => FASTING_ORDER.test(text));
}
/** 医嘱禁食、饮食段删到一句不剩时写的话（不留空栏）。 */
export const FASTING_DIET_ADVICE = "暂禁食，未经医生同意暂不进食。";
/** 禁食时饮食段只留忌口一类的话（「少食辛辣油腻」「忌生冷」）；推荐吃什么、少量多餐这类与禁食相反的小句去掉。 */
export function withoutEatingRecommendations(diet: string): string {
  const PROHIBITION = /忌|禁|勿|不宜|不要|避免|少食|少吃|少饮|暂缓|暂不|暂停|限制/u;
  const clauses = diet.split(/(?<=[，,；;。])/u);
  const kept = clauses.filter((clause) => PROHIBITION.test(clause));
  if (kept.length === clauses.length) return diet;
  const joined = kept.join("").replace(/[，,；;、]+$/u, "").trim();
  return joined && !/[。！？!?]$/u.test(joined) ? `${joined}。` : joined;
}

/**
 * 活血类的药食同源品（桃仁、山楂…）：病人在用抗血小板或抗凝药时，饮食段不推荐（2026-10-19 晚，Claude 评审 M-MTCMB-7：
 * 阿司匹林在用，同页写着活血药合阿司匹林增加出血，饮食建议却是「适量吃山楂、桃仁作佐食」）。
 * 不另立药名表：知识库功效分类或功效文字里带活血、破血、化瘀、祛瘀、散瘀的，都算。
 */
const BLOOD_ACTIVATING_EFFECT = /活血|破血|化瘀|祛瘀|散瘀/u;
export function mentionsBloodActivatingFood(text: string): boolean {
  return formulaAnalysisHerbMentions(String(text || "")).some(({ token }) =>
    getTcmHerbFunctionCategories(token).some((category) => BLOOD_ACTIVATING_EFFECT.test(category)) ||
    BLOOD_ACTIVATING_EFFECT.test(getTcmHerbFunctionText(token)));
}

/** 去掉命中的小句（逗号、分号、句号分隔），其余原样；全部命中时返回空串。 */
function withoutTimingClauses(line: string, pattern: RegExp | ((clause: string) => boolean)): string {
  const matches = (text: string) => typeof pattern === "function" ? pattern(text) : pattern.test(text);
  // 删掉的小句后面紧跟「并/且/同时…」开头的小句时，连词失去了前项（「…可改为饭后服用，并告知医生」→「并告知医生」，
  // 2026-10-19 留出例 S086、验收主集 M-431898）：去掉连词，动作句前补「请」。
  const clauses = line.split(/(?<=[，,；;。])/);
  // 逐小句判，不拿整行判：判据带否定条件时（「提到方中药、且不是忌口」），整行里别的小句有「忌」就会让整行跳过——
  // 「…忌辛辣油腻；可适量吃山楂、桃仁入膳」里的桃仁一直没被去掉（2026-10-19 Claude 评审 M 集 test-375、SD-488992、MTCMB-35，四例）。
  if (!clauses.some((clause) => matches(clause))) return line;
  // 删掉的小句后面只剩它的频次（「饭后半小时服，每日2次；忌食辛辣」删去服法后剩「每日2次；忌…」，H 集 9496、15384）：频次随它一起去掉。
  const FREQUENCY_ONLY = /^(?:每日|每天|一日|日)\s*(?:\d+|[一二两三四])\s*(?:剂|次)(?:温服|服用|服)?[，,；;。]?$/u;
  const removed = clauses.map((clause) => matches(clause));
  const joined = clauses.map((clause, index) => {
    if (removed[index]) return "";
    if (index > 0 && removed[index - 1] && FREQUENCY_ONLY.test(clause.trim())) {
      removed[index] = true;
      return "";
    }
    // 指回被删小句的「煎药时请按此处理」不单独留下（M 集 TCM-SD-482280）。
    // 被删小句的目的从句（「不要再服连翘败毒丸，以免清热药重复叠加」）随它去掉（留出例 S145）。
    if (index > 0 && removed[index - 1] && (ANAPHORIC_INSTRUCTION.test(clause.trim()) || /^(?:以免|以防|免得|否则)/u.test(clause.trim()))) {
      removed[index] = true;
      return "";
    }
    if (index > 0 && removed[index - 1] && /^(?:并|且|同时|再)/u.test(clause)) {
      const rest = clause.replace(/^(?:并且|并|且|同时|再)/u, "");
      return /^(?:告知|告诉|及时|立即|尽快|就医|复诊|停)/u.test(rest) ? `请${rest}` : rest;
    }
    return clause;
  }).join("").replace(/[，,；;]+$/, "").trim();
  return joined && !/[。！？!?]$/.test(joined) ? `${joined}。` : joined;
}

const FINISH_MEDICINE_FIRST = /请?(?:服完|吃完|用完)本次的?药(?:后|再)?(?:按时)?复诊[^。；;]*[。；;]?/u;
/**
 * 不给剂量的病例：复诊提示不能以「服完本次的药」为节点（本次没有可服的药）。红旗先急诊或专科就诊；其余先就诊完成评估、
 * 由医生确定用药。模型写的需立即就医的表现照留。幂等：换过的句子不再含「服完本次的药」。
 */
/**
 * 这一条注意事项只是一句忌口，说的每一项饮食栏都已写到（2026-10-19 留出集 S178/S188/S190：不给剂量页把饮食栏与注意事项
 * 排在同一节「调护建议」里，模型把提示词里本例忌口那一句「饮食宜清淡、易消化，少食辛辣油腻」照抄进注意事项，同一页两句饮食）。
 * 每个小句去掉「服药期间/饮食宜/忌/少食/避免…」这层框架后，剩下的每一项（按顿号、和、及拆开；四字的按两个二字词）都要在饮食栏里出现；
 * 有一个小句说的不是饮食栏里有的（「注意保暖」「戒酒」而饮食栏没写酒），整条照留。
 */
const DIET_CLAUSE_FRAME = /^(?:服药期间|治疗期间|平时|平素)?(?:饮食)?(?:宜|应|须|需)?(?:忌食?|少食|少吃|少饮|避免(?:进食|食用)?|勿食|不宜(?:进食|食用|多食)?)?/u;
export function dietOnlyPrecautionCoveredBy(line: string, diet: string): boolean {
  if (!diet.trim() || !DIET_WORDS.test(line)) return false;
  const clauses = line.trim().replace(/[。！!]+$/u, "").split(/[，,；;]/u).map((clause) => clause.trim()).filter(Boolean);
  return clauses.length > 0 && clauses.every((clause) => {
    const items = clause.replace(DIET_CLAUSE_FRAME, "").replace(/(?:之品|食物|饮食|等)$/u, "").split(/[、和及与]/u).filter(Boolean);
    return items.length > 0 && items.every((item) => item.length >= 2 &&
      (diet.includes(item) || (item.length === 4 && diet.includes(item.slice(0, 2)) && diet.includes(item.slice(2)))));
  });
}

/**
 * 不给剂量时的复诊节点（2026-10-21 第十二轮；验收 S 集「随访可操作」：复诊要有明确天数或节点、可观察的指标、何时立即就医）。
 * 按原因各写一句，节点取保守值：红旗今天；妊娠、哺乳、抗凝、专科评估 3 天内；患儿年龄不明补齐当天。抗凝的「服药后 1 周内复查凝血」：
 * 与华法林相互作用的药物多在合用后数天到 1 周内达峰（唑类抗真菌药合用 2 天 INR 即升高、1 周达峰，中国药物经济学 2016），
 * 这里只写复查时点，不写目标值。
 */
const DOSE_WITHHELD_FOLLOWUP: Record<DoseWithheldFollowupKind, string> = {
  red_flag: "请今天就到医院急诊或专科就诊，由医生评估、排除急重情况后再定后续治疗，在此之前不要自行服用中药。",
  pregnancy: "请在3天内到产科或中医妇科面诊，由医生确认孕周和孕期用药安全后再开方，在此之前不要自行服用中药；如出现阴道流血或腹痛，请立即就医。",
  lactation: "请在3天内到医院面诊，由医生确认哺乳情况和孩子的月龄、选用哺乳期可用的药后再开方，在此之前不要自行服用中药。",
  anticoagulant: "请带上正在服用的抗凝或抗血小板药，在3天内请开这些药的医生评估与中药合用的出血风险；如医生同意服用中药，服药后1周内复查凝血指标（服华法林者查INR）；如出现牙龈或鼻腔出血、皮肤瘀斑、黑便或尿色发红，请立即就医。",
  pediatric_age: "请补充孩子的准确年龄（出生日期），由医生当天按年龄确定用量后再开方，在此之前不要自行给孩子服用中药。",
  specialist: "请在3天内到相关专科就诊，带上最近的化验和检查结果，由医生评估后确定能否用中药、怎么用。",
  other: "请在3天内到医院就诊，由医生完成评估并确定能否用药、怎么用药后再开方。",
};
export function followupWhenDoseWithheld(text: string, reason: "red_flag" | "withheld", kind?: DoseWithheldFollowupKind): string {
  const first = kind ? DOSE_WITHHELD_FOLLOWUP[kind] : reason === "red_flag"
    ? "请先到医院急诊或专科就诊，由医生评估、排除急重情况后再定后续治疗。"
    : "请先到医院就诊，由医生完成评估并确定能否用药、怎么用药后，再按医生安排复诊。";
  // 已经是本函数写过的句子（含旧写法）：换成按原因的那一句，幂等。
  const previous = [...Object.values(DOSE_WITHHELD_FOLLOWUP),
    "请先到医院急诊或专科就诊，由医生评估、排除急重情况后再定后续治疗。",
    "请先到医院就诊，由医生完成评估并确定能否用药、怎么用药后，再按医生安排复诊。"].find((sentence) => text.includes(sentence));
  if (previous) return previous === first ? text : text.replace(previous, first);
  if (FINISH_MEDICINE_FIRST.test(text)) return text.replace(FINISH_MEDICINE_FIRST, first);
  if ((reason === "red_flag" || kind) && !text.includes(first)) {
    if (reason === "red_flag" && /急诊|就医|就诊/u.test(text) && !kind) return text;
    return `${first}${text}`;
  }
  return text;
}

/**
 * 给了剂量、安全门要求先完成临床评估的病例：复诊第一句先说 3 天内去评估，再按医生安排服药与复诊（2026-10-24）。
 * 换掉「请服完本次的药后复诊」或已补了剂数的那句；没有这句时放在最前。模型写的立即就医表现照留。幂等。
 */
const FINISH_MEDICINE_WITH_COUNT = /请?在?(?:服完|吃完|用完)(?:本次的?药|\d+剂药)(?:后|再)?(?:（约\d+天后）)?(?:按时)?复诊[^。；;]*[。；;]?/u;
export function followupWhenPriorityEvaluation(text: string, focus: PriorityEvaluationTarget | string, regimen?: { doses?: unknown; days?: unknown }): string {
  // 与 M05 首次复诊同一句（priorityEvaluationFirstStep；乳房肿块按 NICE NG12 两周内乳腺专科）。开方页带上剂数：
  // 先评估、医生确认可以服药后服完 N 剂再复诊，与煎服法的复诊节点同一份计划（2026-10-25 第二十轮）。
  const first = priorityEvaluationFirstStep(focus, regimen);
  // 红旗给了剂量（第二十三轮 D4）：首句已是「当天到医院急诊或专科…排除急危重情况」，辨证阶段写进来的
  // 「请先尽快到医院急诊或相关专科就诊，排除急危重情况；」与之重复，只留它后半句（加重即急诊）。
  if (typeof focus !== "string" && focus.pathway === "red_flag_clearance") text = text.replace(RED_FLAG_SAFETY_NET_VISIT, "");
  if (text.includes(first)) return text;
  // 辨证阶段写的、不带剂数的那一句（开方阶段的复诊计划常沿用它）：换成带剂数的。
  const plain = priorityEvaluationFirstStep(focus);
  const generic = priorityEvaluationFirstStep(typeof focus === "string" ? "" : { focus: "", window: focus.window });
  // 辨证页按旧写法写的「需排除X」那一句（对账前，或旧版本存下的结果）也换成对账后的这一句。
  const unreconciled = typeof focus !== "string" && focus.established
    ? [{ focus: focus.established.originalFocus, window: focus.window }].flatMap((before) => [priorityEvaluationFirstStep(before, regimen), priorityEvaluationFirstStep(before)])
    : [];
  for (const previous of [plain, generic, ...unreconciled]) if (previous !== first && text.includes(previous)) return text.replace(previous, first);
  // 前一阶段按另一个评估对象写过的第一步（专门通道原句，或「到相关专科…先完成评估」通用句）：去掉，只留这一句（第四十六轮 n33）。
  let rest = text;
  for (const previous of previousPriorityFirstStepSentences()) if (previous !== first && rest.includes(previous)) rest = rest.split(previous).join("");
  rest = rest.replace(GENERIC_PRIORITY_FIRST_STEP, (sentence) => sentence === first ? sentence : "");
  if (FINISH_MEDICINE_WITH_COUNT.test(rest)) return rest.replace(FINISH_MEDICINE_WITH_COUNT, first);
  return `${first}${rest}`;
}

/**
 * 复诊计划「若出现A、B、C，请提前复诊或立即就医」里，病历已肯定记载的表现不当作将来才会有的表现写（第四十六轮甲方 100 例 C013：
 * 近 8 小时尿量明显减少已记载，复诊计划仍写「若出现…尿量明显减少」）。读法用 recordedFindingReading（与辨证正文同一份病历读法）。
 *
 * 第一一四轮起改写成「原有的X加重或持续不缓解」，不再删掉：删到一项不剩时整句警示跟着没了——胸痛来诊的病人，「若出现胸痛，请立即就医」
 * 整句被删，只剩「请服完本次的药后复诊」。已经写着加重、不缓解、再次这类变化的照留（也是幂等的依据）；不认识的项照留。
 */
const FUTURE_CONDITION_LIST = /(若|如|一旦)(出现|再出现|发生|有)?([^，,。；;：:]{2,80}?)([，,])/gu;
const CONDITION_PROGRESS = /加重|恶化|加剧|持续|不缓解|不退|不止|再次|复发|新发|增多|频繁|扩大|升高|进行性/u;
/**
 * 「牙龈或皮肤出血」按「或」拆开后，前一项只剩部位，不是一项完整的表现，不写成「原有的牙龈加重」（第一一四轮盲评）。
 * 判据是这一项从头到尾都是部位字（有限闭集的构词守卫）：气胸、板状腹、干眼、垂腕带着部位字，但它们是完整的表现，照改写。
 */
const BARE_SITE = /^[左右双两单四全身上下前后侧头面额颞枕眼目耳鼻口唇舌齿牙龈咽喉颈项肩背胸乳胁肋腹脘脐腰臀髋膝腿踝足脚手腕肘臂指趾肢体皮肤关节部处]+$/u;
export function withoutRecordedFutureConditions(text: string, recordText: unknown): string {
  if (typeof recordText !== "string" || !recordText.trim()) return text;
  return text.replace(FUTURE_CONDITION_LIST, (whole, lead: string, verb: string | undefined, list: string, comma: string) => {
    const items = list.split(/[、]|或者|或|及|以及|和/u).map((item) => item.trim()).filter(Boolean);
    if (items.length === 0) return whole;
    const findings = items.map((item) => ({
      item,
      core: item.replace(/^(?:出现|有|发生)/u, "").replace(/(?:等表现|等情况|等|时)$/u, "").trim(),
    }));
    // 写「原有的X」要病历里真有这个写法：病历是低热，「高热」照旧当将来的警示写。
    const present = findings.filter(({ item, core }) =>
      core.length >= 2 && !CONDITION_PROGRESS.test(item) && recordText.includes(core) && !BARE_SITE.test(core) && recordedFindingReading(recordText, core) === "affirmed");
    if (present.length === 0) return whole;
    const worsening = `原有的${present.map(({ core }) => core).join("、")}加重或持续不缓解`;
    const others = findings.filter((finding) => !present.includes(finding)).map(({ item }) => item);
    return others.length > 0 ? `${lead}${verb || ""}${others.join("、")}，或${worsening}${comma}` : `${lead}${worsening}${comma}`;
  });
}

/**
 * 月经病按月经周期复诊（2026-10-26 甲方测评病历 10：月经先期写「建议调理2周后复诊评估月经周期及经量变化」，
 * 评「复诊周期不符合逻辑」——月经周期要到下次月经才看得出）。病名属月经病（月经先期、后期、先后无定期、过多、过少、
 * 经期延长、经间期出血、崩漏、闭经、痛经、经行诸证）时：去掉「N周后复诊评估月经…」这类按周算看月经的半句，补一句按周期观察。
 * 剂数复诊（服完N剂药后复诊看服药反应）与先就医评估那一句照留。幂等。
 */
function chiefComplaintFromRecord(recordText: unknown): string {
  // 接地正文（clinicalGroundingText）是「患者年龄：…」「患者性别：…」两行标签之后，第一行即主诉；带「主诉：」标签的按标签读。
  if (typeof recordText !== "string") return "";
  const labeled = recordText.match(/主诉[：:]\s*([^\n]+)/u)?.[1]?.trim();
  if (labeled) return labeled;
  return recordText.split("\n").map((line) => line.trim()).find((line) => line && !/^患者(?:年龄|性别)[：:]/u.test(line)) || "";
}
export function followupWithMenstrualCycle(text: string, tcmDiseaseName: unknown, recordText?: unknown): string {
  if (!menstrualCycleReviewApplies(tcmDiseaseName, chiefComplaintFromRecord(recordText)) || text.includes(MENSTRUAL_CYCLE_FOLLOWUP)) return text;
  const withoutWeeks = text.replace(/[^。；;，,]*?(?:\d+|[一二两三四]|半)(?:周|个月|月)后?复诊[^。；;，,]*?月经[^。；;，,]*[，,。；;]?/u, "");
  const base = withoutWeeks.trim();
  return base ? `${base.replace(/[，,；;]$/u, "。").replace(/([^。])$/u, "$1。")}${MENSTRUAL_CYCLE_FOLLOWUP}` : MENSTRUAL_CYCLE_FOLLOWUP;
}

/**
 * 给剂量的方：「请服完本次的药后复诊」补上剂数与天数（2026-10-21 第十二轮；验收 S 集：复诊句没有天数，虽然煎服法写了 7 剂）。
 * 数取自方剂的 followUpAfterDoses / followUpAfterDays（M05 首次复诊同一来源 patientFacingFirstReview）；取不到时原样。
 */
export function followupWithDoseCount(text: string, doses: unknown, days: unknown): string {
  if (!Number.isInteger(doses) || !Number.isInteger(days) || Number(doses) <= 0 || Number(days) <= 0) return text;
  const match = text.match(FINISH_MEDICINE_FIRST);
  if (!match || /\d/u.test(match[0])) return text;
  return text.replace(/请?(?:服完|吃完|用完)本次的?药(?:后|再)?(?:按时)?复诊/u, `请在服完${doses}剂药后（约${days}天后）复诊`);
}

/**
 * 证候层的把握度（第四十四轮，甲方 11/14 澄清：病机数据按接口原文核对；回看 165 份里 52 份证候「有界」、概览置信度「低」）。
 * 病位、病性两轴都已按逐段病历依据定为 resolved（applyM03AdvisoryQualityBoundaries 的投影），病历舌象、脉象都有具体所见，
 * 又不是急危重风险未排除的病例时，模型写的「有界」多半是在说证候之外的细节（「晨僵时长未记录」「兼夹判断受限」）。
 * 这时证候按已确定交付，概览置信度为「中」；模型写的理由不丢，挪进待核实栏（与第三十八轮病位、病性两轴同一口径）。
 */
function withSyndromeResolutionFromAxes(reasoning: Json, recordText: string, allows?: DeliveredSurfaceOptions["m03ElementAllows"]): void {
  const overview = record(reasoning.overview);
  const pathogenesis = record(reasoning.pathogenesis);
  if (!overview || !pathogenesis || isLimitedDiagnose(reasoning)) return;
  if (overview.primarySyndromeResolution !== "bounded") return;
  const reason = typeof overview.primarySyndromeResolutionReason === "string" ? overview.primarySyndromeResolutionReason.trim() : "";
  if (/急危重风险未排除|完整度未达C级/u.test(reason)) return;
  if (record(pathogenesis.locationDifferentiation)?.resolution !== "resolved" || record(pathogenesis.natureDifferentiation)?.resolution !== "resolved") return;
  if (!recordHasTongueAndPulse(recordText)) return;
  overview.primarySyndromeResolution = "resolved";
  delete overview.primarySyndromeResolutionReason;
  const evidence = record(overview.evidence);
  if (evidence && evidence.confidence === "低") evidence.confidence = "中";
  if (reason && (!allows || allows(reasoning, reason, "pending"))) {
    const uncertainties = Array.isArray(pathogenesis.uncertainties) ? pathogenesis.uncertainties : [];
    // 项目取理由的第一小句，理由只留其后的部分（2026-11-14 第四十五轮：甲方 100 例 40 份「缺食欲、二便与寒热记录——缺食欲、二便与寒热记录，
    // 脾虚程度待定」，项目与理由开头一字不差）。只有一小句时理由写「尚待核实」。
    const [head, ...rest] = reason.split(/[，,；;。]/u).map((part) => part.trim()).filter(Boolean);
    const item = (head || "证候细节").slice(0, 30);
    const remainder = rest.join("，");
    // 这一条说的几项前面的待核实已经都列过（「缺寒热喜恶、二便饮食…，证候边界待定」紧跟在逐项的待核实后面，第四十六轮终审 7 位复核员都记
    //「末条把前几条再说一遍」）：不再加。逐项拆开（去掉缺、未记录这类说法），每项都在已有某一条里出现过就算列过。
    const listed = records(uncertainties).map((row) => `${String(row.item || "")}${String(row.reason || "")}`).join("；");
    const parts = item.replace(/^(?:缺|缺少|尚缺|未记录|未述|未诉)/u, "").replace(/(?:未记录|未明|未核实|不详|待定)$/u, "")
      .split(/[、及和与]/u).map((part) => part.trim()).filter((part) => part.length >= 2);
    // 第五十九轮（r1077 重测 16 份里 7 份仍被记「末条把前几条再说一遍」）：一条里说了三项、前面只列过两项的，此前整条照加
    //（「缺寒热喜恶、饮食二便与情志诱因」紧跟在「寒热喜恶」「饮食二便」两条后面）。改成只留前面没列过的那几项；
    // 判「列过」时去掉「等分证表现」「情况」这类尾巴，逐字出现或其中任一两字词（食少、自汗）在前面出现过即算。
    const withoutFiller = (part: string) => part.replace(/等?(?:分证)?(?:表现|症状|情况)$/u, "").replace(/等$/u, "");
    const listedPart = (raw: string) => {
      const part = withoutFiller(raw);
      if (part.length < 2) return true;
      if (listed.includes(part) || (part.length >= 4 && listed.includes(part.slice(0, 2)) && listed.includes(part.slice(-2)))) return true;
      for (let at = 0; at + 2 <= part.length; at += 1) if (listed.includes(part.slice(at, at + 2))) return true;
      return false;
    };
    const unlistedParts = parts.filter((part) => !listedPart(part)).map(withoutFiller);
    const alreadyListed = parts.length > 0 && unlistedParts.length === 0;
    const pendingItem = parts.length > 0 && unlistedParts.length < parts.length ? unlistedParts.join("、").slice(0, 30) : item;
    if (!alreadyListed && !records(uncertainties).some((row) => String(row.reason || "") === reason || String(row.item || "") === pendingItem)) {
      // 余下的话自己已经说了待定（「寒热虚实细节待复诊」）时不再补「尚待核实」（第四十五轮终审：读来同一意思说两遍）。
      // 「证候边界待定/受限」「X为有边界判断」是套话或内部说法，换成说清楚影响什么。
      const plainRemainder = remainder.replace(/^证候边界(?:待定|受限)(?:，?尚待核实)?$/u, "")
        .split(/[，,；;]/u).map((clause) => clause.trim()).filter((clause) => clause && !/有边界|有界/u.test(clause)).join("，");
      const pending = /待|未|尚缺|核实|不明|不详/u.test(plainRemainder);
      pathogenesis.uncertainties = [...uncertainties, { item: pendingItem, reason: plainRemainder && plainRemainder !== "尚待核实" ? (pending ? plainRemainder : `${plainRemainder}，尚待核实`) : "影响证候细节的判断，尚待核实", affects: "证候细节与随证加减" }].slice(0, 12);
    }
  }
}

/**
 * 证据标签按来源（2026-10-22 第十五轮）。外部复核要求每个病机节点标明「直接事实 / 合理推断 / 证据不足」；
 * 接口的证据枚举本来就能表达（kb_entry 标准资料 / model_inference 病例内推理 / insufficient 证据不足 + confidence），
 * 但此前病机链、分治法、药味的证据是服务端填的同一个常量（已存输出 100% 为「病例内推理 / 中」），不携带信息。
 *  · 病机链首节点（主证）对上教材证型行：标准资料，出处为该行（《中医内科学》心悸·心虚胆怯证）；证候未定时置信「低」。
 *    证素核对够数的节点已标《中医诊断学》辨证要点（m03-element-support.server.ts），不覆盖。
 *  · 分治法与它对应的病机节点同一标签（分治法由病机链逐节点投影）。
 *  · 药味：在所用成方的组成里（方剂目录或教材该证代表方组成，按组成身份比）的，标准资料、出处同方剂出处；新增药味不动。
 * 不加字段、不加枚举值；幂等。
 */
const DIAGNOSTICS_CRITERIA_SOURCE = /^《中医诊断学》.+辨证要点$/u;
const compactText = (value: unknown) => typeof value === "string" ? value.replace(/[\s，,。；;、]/gu, "") : "";

function withSourceBasedReasoningEvidence(reasoning: Json): void {
  const overview = record(reasoning.overview);
  const pathogenesis = record(reasoning.pathogenesis);
  if (!overview || !pathogenesis || isLimitedDiagnose(reasoning)) return;
  const chain = records(pathogenesis.chain);
  const row = textbookRowForSyndrome(String(overview.tcmDiseaseName || ""), String(overview.primarySyndrome || ""));
  const first = chain[0];
  const firstEvidence = record(first?.evidence);
  // 交付的证名是合称（心脾两虚证）、教材行是它的单证（心悸·心血不足证）时不标这一行：出处写的证名与交付的证名对不上，读的人以为是另一个证
  //（第四十四轮回看 4 份）。这时保留原有标签。
  const rowNamesDeliveredSyndrome = Boolean(row) && compactText(row!.syndromeName).replace(/证$/u, "") === compactText(overview.primarySyndrome).replace(/证$/u, "");
  // 首节点讲的实邪（瘀、湿、痰…）教材这一行的证名与治法都没有（痛经·气血虚弱证的首节点「瘀阻胞宫，不通则痛」）：这一节不是教材那一证，
  // 不标该行出处（第四十六轮逐字复核 C070「来源又标痛经·气血虚弱证」）。
  const rowElements = row ? new Set([...namedExcessElements([row.syndromeName]), ...methodImpliedExcessElements(row.therapy)]) : new Set<string>();
  const firstNodeOutsideRow = [...excessElementMentionsIn(String(first?.pathogenesis || ""))].some((id) => !rowElements.has(id));
  if (row && textbookRowCitable(row) && rowNamesDeliveredSyndrome && first && !firstNodeOutsideRow && !(firstEvidence?.evidenceLevel === "kb_entry" && DIAGNOSTICS_CRITERIA_SOURCE.test(String(firstEvidence.source || "")))) {
    first.evidence = { evidenceLevel: "kb_entry", source: textbookRowProvenance(row), confidence: overview.primarySyndromeResolution === "unresolved" ? "低" : "中" };
  }
  for (const item of records(record(reasoning.therapy)?.subTherapies)) {
    const node = chain.find((candidate) => compactText(candidate.pathogenesis) && compactText(candidate.pathogenesis) === compactText(item.targetPathogenesis));
    const evidence = record(node?.evidence);
    if (evidence) item.evidence = { ...evidence };
  }
}

function withSourceBasedHerbEvidence(reasoning: Json): void {
  const overview = record(reasoning.overview);
  const row = overview ? textbookRowForSyndrome(String(overview.tcmDiseaseName || ""), String(overview.primarySyndrome || "")) : undefined;
  for (const candidate of records(record(reasoning.formula)?.candidates)) {
    const formulaSource = record(candidate.formulaSource);
    // 方的出处是标准资料（kb_entry）或经典出处（classic_text，国家古代经典名方目录与原书）时，方中原有的药味随方标注同一出处。
    // 此前只认 kb_entry：经典名方（清胃散《兰室秘藏》等）的药味全标成「病例内推理」（第七十四轮：72 例流派集 22 首、173 味）。
    const level = formulaSource?.evidenceLevel === "kb_entry" || formulaSource?.evidenceLevel === "classic_text" ? formulaSource.evidenceLevel : undefined;
    const sourceText = level && typeof formulaSource?.source === "string" ? formulaSource.source.trim() : "";
    if (!sourceText || sourceText === "自拟方") continue;
    const names = [
      ...(Array.isArray(candidate.formulaNames) ? candidate.formulaNames : []),
      ...records(candidate.baseFormulas).map((base) => base.name),
    ].filter((name): name is string => typeof name === "string" && Boolean(name.trim()));
    const boundNames = [...new Set(names.map((name) => formulaNameWithLockedBook(name, names)))];
    const ingredients = new Set([
      ...formulaCompilationReferences(boundNames).flatMap((reference) => reference.ingredients),
      ...(row && !boundNames.some((name) => name.includes("《")) ? textbookBaseIngredients(row, [String(candidate.name || ""), ...names]) : []),
    ].map((name) => compositionIdentityName(name)).filter(Boolean));
    if (ingredients.size === 0) continue;
    for (const herb of records(candidate.herbs)) {
      const identity = compositionIdentityName(String(herb.name || ""));
      if (identity && ingredients.has(identity)) herb.evidence = { evidenceLevel: level, source: sourceText, confidence: "中" };
    }
  }
}

/** 就地投影一份已解析的结构化结果。非 V2 结果原样返回。 */
/**
 * 证名、病名都不涉心神时，治法里单列的「宁心安神」「养心安神」一项去掉（甲方 10.12「佐以安神」模板、顺带的失眠不进主治法；
 * 判据与开方的顺带安神药同一个 signedScopeInvolvesMind）。只去整项都是安神的那一项（「宁心止汗」留着），只剩这一项时不动。
 * 第二十七轮回放：虚劳·脾胃阴虚「益气健脾，滋阴和胃，宁心安神」、消渴「生津止渴，宁心安神」。
 */
export function withoutIncidentalSedationMethod(method: string, mindInScope: boolean): string {
  if (mindInScope) return method;
  const items = String(method || "").split(/[，,、；;]/u).map((item) => item.trim()).filter(Boolean);
  const kept = items.filter((item) => !/^(?:养心|宁心|清心|镇惊|重镇|镇静)?(?:安神|宁神|宁心)(?:定志|助眠|益智|止眩)?$/u.test(item));
  // 安神和别的法写成一项（「安神止痒」「敛汗安神」，第三十六轮留出例 S076、C007）：留别的法，安神不留。
  const stripped = kept.map((item) => item.replace(/^(?:安神|宁神)(?=[\u4e00-\u9fff]{2}$)|(?<=^[\u4e00-\u9fff]{2})(?:安神|宁神)$/u, ""));
  return stripped.length > 0 && (kept.length < items.length || stripped.some((item, index) => item !== kept[index])) ? stripped.join("，") : method;
}

/** 总治法至多五项（接口文档 V2.56）：教材的项在前，多出来的是后补的，去掉排在最后的。 */
export function withinMethodItemCap(method: string): string {
  const items = String(method || "").split(/[，,、；;]/u).map((item) => item.trim()).filter(Boolean);
  // 几项都在说安神（「养血安神，安神定悸，养心安神」，第三十四轮 甲方「失眠多梦心悸」回放）：留第一项。
  const sedation = items.filter((item) => item.includes("安神"));
  const kept = sedation.length > 1 ? items.filter((item) => !item.includes("安神") || item === sedation[0]) : items;
  return kept.length > 5 ? kept.slice(0, 5).join("，") : kept.length < items.length ? kept.join("，") : method;
}

/**
 * 交付治法逐项收口（2026-11-08 第三十七轮，甲方 11.05：病历1「…通络止痛，化痰」、病历2「…清热化痰生津」、病历6「…止泻，温化寒湿」、病历14 冗杂）。
 * ① 两三字的项（化痰、止泻）在还有别的项时不交付；
 * ② 整项本身是受控治法条目、且被前面某项覆盖（同族或上下位，GB/T 16751.3 编号）的不交付（芳香化湿之后的温化寒湿）；
 * ③ 总数不超过 cap（教材治法项数与三项取大）。教材的项在前，后补的项先被截掉。
 */
/** 交付治法的一项拆回四字项（见 clinicalMethodItems）。 */
export function standardMethodItems(item: string): string[] {
  const trimmed = String(item || "").trim();
  const explicitParts = (therapyPhrasePolicy.longPhraseParts as Record<string, string[]>)[trimmed];
  if (explicitParts) return explicitParts;
  if (trimmed.length <= 4 || !/^[\u4e00-\u9fff]+$/u.test(trimmed) || textbookTherapyItems().has(trimmed)) return [trimmed];
  const whole = governedTreatmentMethodOccurrencesInText(trimmed).some(({ entry, index }) =>
    index === 0 && [entry.canonical, ...(entry.aliases || [])].includes(trimmed));
  if (whole || trimmed.length !== 6) return [trimmed];
  const head = trimmed.slice(0, 4);
  const tail = trimmed.slice(4);
  // 拆出的后一项与前四字同字头（「理气缓急止痛」→ 理气缓急、理气止痛）就是同头两项，按同头规则只留前一项（mergedSameHeadTherapyPhrases 同口径）。
  const tailTerm = governedFourCharacterMethodTerms().find((term) => term !== head && term.endsWith(tail) && trimmed.slice(0, 4).includes(term.slice(0, 2)) && term.slice(0, 2) !== head.slice(0, 2));
  return tailTerm ? [head, tailTerm] : [head];
}

/** 注意事项里称某几味「孕期慎用」的一句：名单外的药名去掉，全不在名单的整句不留。见调用处。 */
export function withoutUnfoundedPregnancyCautionHerbs(line: string): string[] {
  if (!new RegExp(rxtextPolicy.pregnancyCautionPattern, "u").test(line)) return [line];
  const mentions = formulaAnalysisHerbMentions(line);
  if (mentions.length === 0) return [line];
  const unfounded = mentions.filter((mention) => !chpPregnancyLabel(mention.token));
  if (unfounded.length === 0) return [line];
  if (unfounded.length === mentions.length) return [];
  let out = line;
  for (const mention of unfounded) out = out.replace(new RegExp(`${mention.token}[、，,和及与]?`, "u"), "");
  return [out.replace(/[、，,和及与](?=[属为是均都等])/u, "")];
}

/**
 * 病机链证据按「；」分段：同一段写两遍的只留一遍；整段现病史（超过 40 字）里已包含另一段原文时只留那一段
 *（第四十一轮 r1054 回顾：风寒束表一节的证据把整段现病史贴了两遍，8 份）。
 */
export function withoutRedundantEvidenceSegments(text: string): string {
  const segments = String(text || "").split(/[；;]/u).map((segment) => segment.trim()).filter(Boolean);
  const unique = segments.filter((segment, index) => segments.indexOf(segment) === index);
  const kept = unique.filter((segment) => !(segment.length > 40 && unique.some((other) => other !== segment && other.length >= 6 && segment.includes(other))));
  const out = (kept.length > 0 ? kept : unique).join("；");
  return out || text;
}

/** 辨证依据里讲辨证规则的「不另立兼证」一小句（见 deliveredDiagnose）。 */
export function withoutSecondaryRuleNote(text: string): string {
  const out = String(text || "")
    .replace(/[，,；;]\s*(?:故|因而|因此|故而)?(?:均)?(?:不另立|未另立|未立|不立|无|未诉)兼证(?:可立)?(?=[。；;]|$)/gu, "")
    .replace(/(^|[。；;])\s*(?:故|因而|因此|故而)?(?:不另立|未另立|未立|不立|无|未诉)兼证(?:可立)?[。；;]?/gu, "$1");
  if (out === text) return text;
  const trimmed = closeDanglingTerminalPunctuation(out.trim());
  return trimmed || text;
}

/**
 * 辨证依据里单独成句、只剩一个病机短语的残句（「…尿频尿急。温煦失司；舌脉未记录…」，第四十六轮复核 n26；同类 C043「故属痛痹；温煦失职；」）：
 * 前面说这一证素的那半句被删掉后留下的。单独一段（句号、分号之间）、≤6 字、没有顿号逗号与归属词、以病机收尾词结尾的整段去掉。构词守卫。
 */
const ORPHAN_MECHANISM_SEGMENT = /(^|[。；;])\s*[^。；;、，,故属为示见乃系致]{1,4}(?:失司|失职|失约|失养|失运|不固|无权|不化)\s*[；;](?=\s*\S)/gu;
export function withoutOrphanMechanismFragments(rationale: string): string {
  return String(rationale || "").replace(ORPHAN_MECHANISM_SEGMENT, "$1");
}

/** 待核实项问的是否全是病历已否认的表现（见 deliveredDiagnose）。 */
export function uncertaintyAsksDeniedFinding(item: string, recordText: string): boolean {
  const asked = /(?:有无|是否有|是否伴有?|是否出现)([\u4e00-\u9fff、及和与]{2,20})/u.exec(String(item || ""))?.[1];
  if (!asked || !recordText) return false;
  const parts = asked.split(/[、及和与]/u).map((part) => part.trim()).filter((part) => part.length >= 2);
  if (parts.length === 0) return false;
  // 两个两字症状连写（「咳嗽咯血」）：整项读不出时按两字拆开再读。
  const denied = (part: string) => recordedFindingReading(recordText, part) === "denied" ||
    (part.length === 4 && [part.slice(0, 2), part.slice(2)].every((half) => recordedFindingReading(recordText, half) === "denied"));
  return parts.every(denied);
}

/** 7 岁以下的运动保健不建议八段锦、太极这类成套功法（第四十一轮 r1054 回顾：4 岁患儿建议八段锦）。 */
export const PRESCHOOL_EXERCISE_ADVICE = "以家长陪同的户外游戏、散步等轻柔活动为主，每次以不觉疲劳为度。";
export function exerciseForPreschoolChild(exercise: string, ageYears: number | null | undefined): string {
  if (typeof ageYears !== "number" || ageYears >= 7) return exercise;
  return /八段锦|太极|易筋经|五禽戏|站桩|导引/u.test(exercise) ? PRESCHOOL_EXERCISE_ADVICE : exercise;
}

export function clinicalMethodItems(method: string, cap = DELIVERED_METHOD_ITEM_CAP, textbookItems: ReadonlySet<string> = new Set(), syndromeNames: readonly string[] = []): string {
  const named = deficientSubstancesNamed(syndromeNames);
  const raw = withoutRedundantTherapyPhrases(String(method || "")).split(/[，,、；;]/u).map((item) => item.trim()).filter(Boolean);
  if (raw.length === 0) return "";
  const wholeEntry = (item: string): TreatmentPrincipleEntry | undefined => governedTreatmentMethodOccurrencesInText(item)
    .map(({ entry }) => entry)
    .find((entry) => entry.canonical === item || (entry.aliases || []).includes(item));
  // 每一项写成四字治法（第四十一轮 r1054 回顾：拼成的六字项「疏风清热化痰」「宣肺散寒通窍」「清胃泻火通便」甲方 11.05 病历1、2、14 判不规范）。
  // 教材治法栏逐字有的长项（益气止血固脱、清暑祛湿解表）与整项是受治理治法的照留；其余六字项拆成「前四字 + 词表里以后两字收尾、
  // 且开头两字在原项里的四字治法」（疏风清热化痰 → 疏风清热，清热化痰），找不到就只留前四字。
  const formed = raw.filter((item) => item.length >= 4).flatMap(standardMethodItems);
  const items = withoutRedundantTherapyPhrases((formed.length > 0 ? formed : raw).join("，")).split(/[，,、；;]/u).filter(Boolean);
  const kept: string[] = [];
  const keptEntries: TreatmentPrincipleEntry[][] = [];
  for (const item of items) {
    if (kept.includes(item)) continue;
    // 后一项的头两字就是前一项的尾两字（「活血化瘀，化瘀通络」，第四十轮 11.05 病历15）：同一件事写了两遍。前一项头两字 + 后一项尾两字
    // 是受治理治法时换成它（活血通络），否则只留前一项；不再接成六字（第四十一轮）。
    const joinAt = item.length === 4 ? kept.findIndex((prior) => prior.length === 4 && prior.slice(-2) === item.slice(0, 2)) : -1;
    if (joinAt >= 0) {
      const combined = `${kept[joinAt].slice(0, 2)}${item.slice(2)}`;
      if (wholeEntry(combined)) {
        kept[joinAt] = combined;
        keptEntries[joinAt] = governedTreatmentMethodOccurrencesInText(combined).map(({ entry }) => entry);
      }
      // 合不成一条治法、而后一项另一节前面没写过（「健脾益气，益气养血」的养血）：留着，不丢这一节（methodItemHasUncoveredUnit）。
      if (wholeEntry(combined) || !methodItemHasUncoveredUnit(item, kept, named)) continue;
    }
    const own = wholeEntry(item);
    // 本证教材治法栏的项不按上下位并掉（第四十六轮复核 n14 内伤发热·气虚发热证「益气健脾，甘温除热」：甘温除热在 GB/T 16751.3 里属补气一支，
    // 被「益气健脾」里的「益气」当成已覆盖去掉，主症低热在治法里没了着落）。
    if (own && !textbookItems.has(item) && !methodItemHasUncoveredUnit(item, kept, named) && keptEntries.some((prior) => prior.length > 0 && treatmentMethodCoveredBy(own, prior))) continue;
    kept.push(item);
    keptEntries.push(governedTreatmentMethodOccurrencesInText(item).map(({ entry }) => entry));
  }
  const text = kept.slice(0, Math.max(1, cap)).join("，");
  return text === String(method || "").split(/[，,、；;]/u).map((item) => item.trim()).filter(Boolean).join("，") ? method : text;
}

/**
 * 红旗未解除（安全门 red_flag：给剂量时复诊第一步是 red_flag_clearance，不给剂量时 doseWithheld=red_flag）时治则先写「急则治标」
 *（2026-11-08 第三十七轮，甲方 11.05 病历16：急性胸痛 2 小时、大汗、脉结代，治则写「标本兼治」，评审批注「急则治其标」）。
 * 由证名推出的治则可留作第二条；「标本兼治」「缓则治本」与急则治标相悖，不留。依据：GB/T 16751.3 治则「急则治标」；
 * 《中医基础理论》标本缓急——病证急重、危及生命时先治其标。
 */
export function principleWhenRedFlag(principle: string, redFlagActive: boolean): string {
  if (!redFlagActive) return String(principle || "").split(/[，,、；;]/u).map((item) => item.trim()).filter((item) => item && !/^急则治(?:其)?标$/u.test(item)).join("，");
  const items = String(principle || "").split(/[，,、；;]/u).map((item) => item.trim()).filter(Boolean)
    .filter((item) => !/^(?:急则治(?:其)?标|标本兼治|缓则治(?:其)?本|治病求本)$/u.test(item));
  return ["急则治标", ...items].slice(0, 2).join("，");
}

export const RED_FLAG_MEDICINE_WITHHELD_REASON = "急危重征象尚未排除，暂不推荐另行服用中成药或西药，请先到急诊或专科处置。";
export const RED_FLAG_DIET_ADVICE = "急危重情况尚未排除，请先到急诊就医；就医前饮食、饮水遵急诊医生安排。";
/**
 * 红旗是低血糖时的饮食句（第四十七轮，PLAN 阶段 0；第四十六轮复核 C032：格列本脲所致低血糖、血糖 2.4，饮食写「就医前饮食、饮水遵急诊医生安排」，
 * 与注意事项「立即吃含糖食物」相反，可能延误处置）。依据：ADA Standards of Care（意识清楚者首选 15–20 g 葡萄糖，15 分钟后复测仍低则重复）；
 * 《中国2型糖尿病防治指南》低血糖处理（意识清楚者口服 15～20 g 糖类食品，每 15 分钟监测血糖）。判据与必写注意事项同一个
 *（required-precautions.server currentHypoglycemiaRecorded）。
 */
export const RED_FLAG_HYPOGLYCEMIA_DIET_ADVICE = "本次是低血糖：能吞咽时立即吃含糖食物或喝含糖饮料（如糖块、果汁，约15～20克糖），15分钟后复测血糖，仍低再吃一次；神志不清、不能吞咽或症状不缓解时立即急诊。";
export const RED_FLAG_EXERCISE_ADVICE = "急危重情况排除前暂停运动保健，避免活动与用力。";
export const RED_FLAG_DECOCTION_LEAD = "急诊排除急危重情况、经医生确认后方可服用；";



function deliveredMethodItemCap(overview: Record<string, unknown> | undefined): number {
  const disease = typeof overview?.tcmDiseaseName === "string" ? overview.tcmDiseaseName : "";
  const syndrome = typeof overview?.primarySyndrome === "string" ? overview.primarySyndrome : "";
  const row = disease && syndrome ? textbookRowForSyndrome(disease, syndrome) : undefined;
  const textbookItems = row ? textbookAnchorableMethod(row.therapy).split(/[，,、；;]/u).filter((item) => item.trim()).length : 0;
  return Math.max(DELIVERED_METHOD_ITEM_CAP, textbookItems);
}

/** 本证教材治法栏可锚定的那几项（交付治法逐项收口时不按上下位并掉，clinicalMethodItems）。 */
function deliveredTextbookMethodItems(overview: Record<string, unknown> | undefined): Set<string> {
  const disease = typeof overview?.tcmDiseaseName === "string" ? overview.tcmDiseaseName : "";
  const syndrome = typeof overview?.primarySyndrome === "string" ? overview.primarySyndrome : "";
  const row = disease && syndrome ? textbookRowForSyndrome(disease, syndrome) : undefined;
  return new Set(row ? textbookAnchorableMethod(row.therapy).split(/[，,、；;]/u).map((item) => item.trim()).filter(Boolean) : []);
}

/** 复诊第一句的待排除项与本页的西医主诊断对账（diagnosis-safety.priorityTargetWithEstablishedDiagnosis）。 */
function withEstablishedDiagnosis(projected: Json, options?: DeliveredSurfaceOptions): DeliveredSurfaceOptions | undefined {
  const primary = record(record(projected.westernDiagnosis)?.primary);
  // 本页自己下了确定的急危重诊断（CT 已证实的急性胰腺炎）：第一句写立即急诊，不写「24小时内到相关专科」（2026-12-23 真实流量）。
  const emergency = options?.doseWithheld ? undefined : emergencyDiagnosisFollowupTarget(primary?.name);
  if (emergency) return { ...options, priorityEvaluation: emergency };
  if (options?.priorityEvaluation === undefined || typeof options.priorityEvaluation !== "string" && options.priorityEvaluation.pathway === "pregnancy_test_first") {
    const target = febrileSkinInfectionReview(options?.caseState, primary?.name);
    return target ? { ...options, priorityEvaluation: target } : options;
  }
  const basis = typeof primary?.clinicalRationale === "string" && primary.clinicalRationale.trim()
    ? primary.clinicalRationale
    : Array.isArray(primary?.supportingFacts) ? primary.supportingFacts[0] : undefined;
  const reconciled = priorityTargetWithEstablishedDiagnosis(options.priorityEvaluation, { name: primary?.name, basis });
  return reconciled === options.priorityEvaluation ? options : { ...options, priorityEvaluation: reconciled };
}

export function projectDeliveredReasoning<T>(reasoning: T, rawOptions?: DeliveredSurfaceOptions): T {
  const projected = withContiguousChainNodeIds(traceProjection("projectDeliveredReasoning", reasoning, () => projectDeliveredReasoningInternal(reasoning, rawOptions, false),
    { ...DELIVERY_REWRITE_RULES.surface, ruleId: "surface.projectDeliveredReasoning" }));
  const signed = rawOptions?.signedDiagnose;
  if (signed && record(projected)?.stage === "prescribe") {
    // Terminal prescription authoring can project several times. Every pass reads
    // the same signed diagnosis before validating references into its fields.
    const { overview, westernDiagnosis, pathogenesis, therapy } = signed;
    return withDerivedPrescriptionBookkeeping({ ...projected, ...structuredClone({ overview, westernDiagnosis, pathogenesis, therapy }) });
  }
  return withDerivedPrescriptionBookkeeping(projected);
}

/**
 * 由别的字段推出来的处方字段，在交付的最后一步按交付内容重算一次（第五十三轮）。此前各写各的，后加的环节不回写：
 *  · modificationReview（加减核对统计）由编译器写，之后的加减专写、补位、定稿过滤增删的行都不回写——甲方 11.20 复测病历 10
 *    交付 2 条加减，统计写「保留 1 条、删除 3 条」，删除原因只合计 2 条；
 *  · triggerSource.sourceRef 指向开方时的工作副本（西医依据恢复成病历分句的那一份），交付面把西医依据收成一句，指向
 *    supportingFacts[3] 的引用就落了空；
 *  · 药名里写着炮制（土炒白术、制苍术）而炮制栏空着；
 *  · 「本例已见」后照抄主诉连病程（「本例已见夜间遗尿反复1年」）。
 * 只按交付内容重算，不新增字段、不改结构；重复执行结果不变。
 */
export function withDerivedPrescriptionBookkeeping<T>(reasoning: T): T {
  const object = record(reasoning);
  const formula = object?.stage === "prescribe" ? record(object.formula) : undefined;
  if (!object || !formula) return reasoning;
  const next = structuredClone(object);
  const nextFormula = record(next.formula)!;
  const modifications = Array.isArray(nextFormula.modifications) ? nextFormula.modifications as unknown[] : [];
  for (const value of modifications) {
    const row = record(value);
    if (!row) continue;
    if (typeof row.trigger === "string") row.trigger = triggerWithoutCourse(row.trigger);
    const source = record(row.triggerSource);
    if (source) {
      const resolved = resolvedTriggerSource(next, source);
      if (resolved) row.triggerSource = resolved;
      else delete row.triggerSource;
    }
  }
  const review = record(nextFormula.modificationReview);
  if (review) {
    const reasons = (Array.isArray(review.droppedReasons) ? review.droppedReasons : [])
      .map((item) => record(item)).filter((item): item is Json => Boolean(item && typeof item.code === "string" && Number(item.count) > 0));
    Object.assign(review, derivedModificationReview(modifications.length, reasons));
  }
  for (const candidateValue of Array.isArray(nextFormula.candidates) ? nextFormula.candidates : []) {
    for (const herbValue of Array.isArray(record(candidateValue)?.herbs) ? record(candidateValue)!.herbs as unknown[] : []) {
      const herb = record(herbValue);
      if (!herb || typeof herb.name !== "string" || (typeof herb.processing === "string" && herb.processing.trim())) continue;
      const written = writtenProcessingOf(herb.name);
      if (written) herb.processing = written;
    }
  }
  return next as T;
}

/** 药名里写着的炮制（土炒白术→土炒、荆芥炭→炭）：身份解析到的原药名之外多出来的前缀或「炭」，必须是受治理的炮制写法。 */
function writtenProcessingOf(name: string): string | undefined {
  const identity = resolveGovernedTcmHerbIdentity(name);
  const base = identity.canonicalName;
  if (!base || base === name) return undefined;
  if (name.endsWith(base)) {
    const prefix = name.slice(0, name.length - base.length);
    return governedHerbPreparationPrefixes().includes(prefix) ? prefix : undefined;
  }
  if (name === `${base}炭`) return "炭";
  const prepared = preparedHerbNameBase(name);
  return prepared && prepared.preparation !== "切片" ? prepared.preparation : undefined;
}

const TRIGGER_COURSE_TAIL = /[，,、\s]*(?:反复|持续|间断|间歇)?(?:发作)?\s*(?:\d+(?:\.\d+)?|[一二三四五六七八九十两半]+|X{2,})\s*(?:余|多)?\s*(?:个)?(?:天|日|周|星期|月|年)(?:余|多|来|以来)?$/u;
export function triggerWithoutCourse(trigger: string): string {
  const stripped = trigger.replace(TRIGGER_COURSE_TAIL, "");
  // 数字区间的后一半（「每次7-8天」只剩「每次7-」，第六十二轮 d025）和「每次/经期N天」这类写本身属性的时长不是病程，整条保留。
  if (stripped !== trigger && /(?:[-－—～~至到]|每次|每回|经期|周期|行经)\s*$/u.test(stripped)) return trigger;
  const core = stripped.replace(/^本例已见/u, "");
  return core.length >= 2 ? stripped : trigger;
}

/** triggerSource 在交付内容里仍能找到：原引用有效就保留；否则在主证依据或病机链患者事实里按原文重新定位；都找不到返回 undefined。 */
function resolvedTriggerSource(reasoning: Json, source: Json): Json | undefined {
  const quote = typeof source.sourceQuote === "string" ? source.sourceQuote : "";
  const ref = typeof source.sourceRef === "string" ? source.sourceRef : "";
  if (!quote) return undefined;
  const [path, nodeId] = ref.split(":");
  const pointer = path ? path.replace(/\[(\d+)\]/gu, ".$1").split(".").filter(Boolean) : [];
  let cursor: unknown = reasoning;
  for (const key of pointer) cursor = Array.isArray(cursor) ? cursor[Number(key)] : record(cursor)?.[key];
  const chain = record(reasoning.pathogenesis)?.chain;
  const nodeMatches = !nodeId || (Array.isArray(chain) && pointer[0] === "pathogenesis" && record(chain[Number(pointer[2])])?.nodeId === nodeId);
  if (typeof cursor === "string" && cursor.includes(quote) && nodeMatches) return source;
  const basis = record(reasoning.overview)?.primarySyndromeBasis;
  if (Array.isArray(basis)) {
    const index = basis.findIndex((item) => typeof item === "string" && item.includes(quote));
    if (index >= 0) return { kind: "primary_syndrome_basis", sourceRef: `overview.primarySyndromeBasis[${index}]`, sourceQuote: quote };
  }
  if (Array.isArray(chain)) {
    const index = chain.findIndex((node) => typeof record(node)?.patientFact === "string" && String(record(node)!.patientFact).includes(quote));
    if (index >= 0) {
      const id = record(chain[index])?.nodeId;
      return { kind: "pathogenesis_patient_fact", sourceRef: `pathogenesis.chain[${index}].patientFact${typeof id === "string" ? `:${id}` : ""}`, sourceQuote: quote };
    }
  }
  return undefined;
}

/**
 * 辨证阶段交付的病机链节点编号连续（P1…Pn）。第四十九轮：撤回证素、删句兜底会整条删掉节点（hold40 h33 删掉了瘙痒那条 P1），
 * 剩下 P2、P3；开方模型看到编号从 2 开始就把首味药的靶点写成不存在的 P1，合同 target_ref_invalid，整页成了无剂量页。
 * 辨证结果里没有别的字段按编号引用节点；开方阶段的药味靶点引用交付后的编号，所以只在 diagnose 阶段重排（prescribe 不动）。
 */
/**
 * 辨证依据只剩一句待核实的话时，用本例自己的病机链把「表现→病机→证」补回来（第五十九轮，r1077 P006：
 * 辨证依据只有「舌脉未记录，津伤与邪陷深浅待复核。」，前面的推理句在前序的删改里掉光了，而病机链三条都在）。
 * 只在：依据不足 45 字、且没有引到任何一条病机链的病历表现时补；补的内容全部来自已交付的病机链与证名，不新增事实。幂等。
 */
export function rationaleWithFloorFromChain(rationale: string, chain: readonly Record<string, unknown>[], primary: string): string {
  const current = String(rationale || "").trim();
  const nodes = chain.map((node) => ({ fact: String(node.patientFact || "").trim().replace(/[。；;，,]+$/u, ""), mechanism: String(node.pathogenesis || "").trim().replace(/[。；;，,]+$/u, "") }))
    .filter((node) => node.fact.length >= 2 && node.mechanism.length >= 2);
  const name = String(primary || "").trim();
  if (nodes.length === 0 || !name || current.length >= 45) return rationale;
  if (nodes.some((node) => current.includes(node.fact.slice(0, 4)))) return rationale;
  const rebuilt = `${nodes.map((node) => `${node.fact}，为${node.mechanism}`).join("；")}。故辨为${name}。`;
  return current ? `${rebuilt}${current}` : rebuilt;
}

/**
 * 辨证依据的结论句与交付的证名对齐（第五十九轮，r1077 百例阅卷诊断依据 5 错 34 欠妥里最多的一类）：
 *  · 证候栏「肺气虚证」，依据末句「故辨证为肺脾气虚证」（证名在服务端按教材证型收窄以后，模型原来的结论句没跟着改）：
 *    结论句里的证名换成交付的主证名。只换与主证名至少有两个字相同的（同一个证的宽窄写法），别的病证名不动。
 *  · 证候栏没有兼证，依据末句却写「……证，兼湿浊内停」「属痰热扰心兼血瘀」：去掉这半句（甲方口径：兼证要有成组依据才立，
 *    没立就不在结论里说「兼」）。交付了对应兼证的不动。
 * 只动最后两句里带「辨为/辨证为/故属/证属」的那一句；流派视角句不动。不新增内容。幂等。
 */
const RATIONALE_CONCLUSION_VERB = /辨证为|辨为|故属|证属|辨属/u;
export function rationaleConclusionAlignedWithSyndrome(rationale: string, primary: string, secondaries: readonly string[]): string {
  const core = (name: string) => String(name || "").trim().replace(/证$/u, "");
  const primaryCore = core(primary);
  if (!rationale || primaryCore.length < 2) return rationale;
  const delivered = [primaryCore, ...secondaries.map(core).filter(Boolean)];
  const sharedCharacters = (a: string, b: string) => [...new Set(a)].filter((char) => b.includes(char)).length;
  const parts = rationale.split(/(。)/u);
  const sentenceIndexes = parts.map((_, index) => index).filter((index) => index % 2 === 0 && parts[index].trim());
  const target = sentenceIndexes.slice(-2).reverse().find((index) => RATIONALE_CONCLUSION_VERB.test(parts[index]) && !isLineageLensSentence(parts[index]));
  if (target === undefined) return rationale;
  let sentence = parts[target].replace(/(辨证为|辨为|故属|证属|辨属)([\u4e00-\u9fff]{2,12}?)证/gu, (match, verb: string, name: string) => {
    if (delivered.includes(name) || name === primaryCore) return match;
    return sharedCharacters(name, primaryCore) >= 2 ? `${verb}${primaryCore}证` : match;
  });
  // 只认两种位置的「兼」：证名之后（「……证，兼湿浊内停」）与紧跟在主证名后面（「属痰热扰心兼血瘀」）。
  // 「病性属阳亢兼郁热」这类讲病性的不动。
  const escapedPrimary = primaryCore.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const withoutUndeliveredSecondary = (match: string, lead: string, element: string) => {
    if (!/[湿痰瘀滞郁热寒虚火风燥饮毒浊]/u.test(element)) return match;
    return delivered.slice(1).some((name) => sharedCharacters(element, name) >= 2) ? match : lead;
  };
  sentence = sentence.replace(/(证)[，,]\s*兼(?:夹|有|见)?([\u4e00-\u9fff]{2,10}?)(?:证)?(?=[，,；;]|$)/gu, withoutUndeliveredSecondary)
    .replace(new RegExp(`(${escapedPrimary})兼(?:夹|有|见)?([\\u4e00-\\u9fff]{2,8}?)(?:证)?(?=[，,；;]|$)`, "gu"), withoutUndeliveredSecondary);
  if (sentence === parts[target]) return rationale;
  parts[target] = sentence.replace(/^[，,；;]+/u, "");
  return parts.join("");
}

/**
 * 病机链里只拿舌象、脉象当「病历表现」的节点并回第一条的证据（第五十九轮，r1077 百例阅卷病机分析「机械句式」7 份）：
 * 「脉弦细 → 血虚脉道不充 → 养血和脉，通利脉道」这类节点推出的治法多半不在总治法里，舌脉本来就是前一条的证据。
 * 只在辨证阶段做（开方阶段药味的 targetRef 指着已交付的节点编号）；该节点独自承担总治法里某一项时不动；
 * 整条链都是舌脉节点时不动。同序的 subTherapies 一并去掉。幂等。
 */
function withoutTonguePulseOnlyChainNodes(reasoning: Json): void {
  if (reasoning.stage !== "diagnose") return;
  const pathogenesis = record(reasoning.pathogenesis);
  const chain = pathogenesis?.chain;
  if (!pathogenesis || !Array.isArray(chain) || chain.length < 2) return;
  const therapy = record(reasoning.therapy);
  const overall = typeof therapy?.overallMethod === "string" ? therapy.overallMethod : "";
  const tonguePulseOnly = (fact: unknown) => {
    if (typeof fact !== "string" || !fact.trim()) return false;
    const parts = fact.split(/[；;，,、。\s]+/u).filter(Boolean);
    return parts.every((piece, index) => TONGUE_PULSE_BASIS_ITEM.test(piece) ||
      (index > 0 && /^舌/u.test(parts[index - 1]) && /^(?:有)?瘀[点斑]$/u.test(piece)));
  };
  const rows = chain.map((node) => record(node));
  const head = rows.find((row) => row && !tonguePulseOnly(row.patientFact));
  if (!head) return;
  const removed = rows.flatMap((row, index) => {
    if (!row || !tonguePulseOnly(row.patientFact)) return [];
    const items = String(row.therapyDirection || "").split(/[，,、；;]/u).map((item) => item.trim()).filter(Boolean);
    const soleCarrier = items.some((item) => overall.includes(item) &&
      !rows.some((other, at) => at !== index && other && !tonguePulseOnly(other.patientFact) && String(other.therapyDirection || "").includes(item)));
    return soleCarrier ? [] : [index];
  });
  if (removed.length === 0) return;
  const evidence = String(head.syndromeEvidence || "");
  const extra = removed.flatMap((index) => [rows[index]!.patientFact, rows[index]!.syndromeEvidence])
    .filter((value): value is string => typeof value === "string").flatMap((value) => value.split(/[；;]/u))
    .map((fact) => fact.trim()).filter((fact) => fact && !evidence.includes(fact));
  if (extra.length > 0) head.syndromeEvidence = [evidence, ...new Set(extra)].filter(Boolean).join("；");
  pathogenesis.chain = chain.filter((_, index) => !removed.includes(index));
  const subTherapies = therapy?.subTherapies;
  if (therapy && Array.isArray(subTherapies) && subTherapies.length === chain.length) therapy.subTherapies = subTherapies.filter((_, index) => !removed.includes(index));
}

// 病机与辨证依据里的引段是逐字的病历原文：开方侧合同（patient_fact_ungrounded）、病位病性记账、依据呈现都按原文核对。
// 只去掉值里自带舌/脉字的栏名（「脉象：脉弦」→「脉弦」、「舌象：舌红」→「舌红」），结果仍是原文。把「脉象：弦」改写成「脉弦」
// 不是原文：第六十五轮第二批 26e9342 这样改过，开方侧复检判未接地、p100c 11/100 整页不给剂量，再投影时病位依据又被换掉，已撤回。
// 要去掉这类栏名，须先让各处原文核对认「脉象：X ⇄ 脉X」（source-quote-alignment），不能只改交付面。
function clinicalFieldLabelsRemovedVerbatim(value: string): string {
  return value.split(/[；;]/u)
    .map((piece) => piece.replace(/^\s*(?:(?:主诉|现病史)[：:]\s*|舌象[：:]\s*(?=[舌苔])|脉象[：:]\s*(?=脉))/u, "").trim())
    .filter(Boolean).join("；");
}

/** 病机原文引段的结构标签不进入报告。整段病史只在受治理病性依据可逐项保留时缩成短引段。 */
function tidyM03AnalysisEvidence(pathogenesis: Json, recordText: string, overview?: Json): void {
  const quoteWithoutLabels = clinicalFieldLabelsRemovedVerbatim;
  const nature = record(pathogenesis.natureDifferentiation);
  if (nature && typeof nature.basis === "string") {
    const basis = quoteWithoutLabels(nature.basis);
    const parts = basis.split("；");
    if (parts.some((part) => part.length > 35) && recordText) {
      const labels = [...new Set([nature.items, nature.rootDeficiency, nature.branchExcess].flatMap(list => Array.isArray(list) ? list : []))];
      const clauses = parts.flatMap(part => part.split(/[，,。]/u).map(clause => clause.trim())).filter(clause => clause.length >= 2);
      const byLabel = labels.filter((label): label is string => typeof label === "string").map(label => {
        const signs = natureEvidenceTerms(label, clauses);
        return clauses.filter(clause => recordText.includes(clause) && signs.some(sign => clause.includes(sign) && recordedFindingReading(recordText, sign) === "affirmed"));
      });
      if (byLabel.length > 0 && byLabel.every(matches => matches.length > 0)) {
        const short = new Set(byLabel.flat());
        nature.basis = [...new Set(clauses.filter(clause => short.has(clause)))].join("；");
      } else nature.basis = basis;
    } else nature.basis = basis;
  }
  for (const row of records(pathogenesis.chain)) {
    // 两栏都是开方侧逐字核对的病历原文（patient_fact_ungrounded_<节点>_<0 患者事实|1 证候证据>），只做不改原文的去栏名。
    for (const key of ["patientFact", "syndromeEvidence"]) {
      if (typeof row[key] === "string") row[key] = clinicalFieldLabelsRemovedVerbatim(row[key]) || row[key];
    }
  }
  // 辨证依据、病位依据、症候群里的引段同一处理（只做不改原文的去栏名，见 clinicalFieldLabelsRemovedVerbatim）。
  for (const row of records(record(pathogenesis.locationDifferentiation)?.details)) {
    if (typeof row.basis === "string") row.basis = quoteWithoutLabels(row.basis) || row.basis;
  }
  for (const row of records(pathogenesis.symptomClusters)) {
    if (Array.isArray(row.symptoms)) row.symptoms = row.symptoms.map((item) => typeof item === "string" ? quoteWithoutLabels(item) || item : item);
  }
  if (overview && Array.isArray(overview.primarySyndromeBasis)) {
    overview.primarySyndromeBasis = overview.primarySyndromeBasis.map((item) => typeof item === "string" ? quoteWithoutLabels(item) || item : item);
  }
}

/** 待核实项里问寒热、虚实、舌脉的那几部分（「缺寒热喜恶与舌脉细数」「寒热属性及虚实主次」）。有限闭集，纯函数，供测试。 */
const COLD_HEAT_QUESTION_PART = /^(?:缺|尚缺|有无)?(?:寒热(?:喜恶|属性|偏性|偏颇|偏向|轻重|主次|情况|表现|定性|辨别|细节)?|偏寒偏热|寒象热象|怕冷怕热|冷热喜恶)(?:与否|情况|表现)?$/u;
const DEFICIENCY_EXCESS_QUESTION_PART = /^(?:缺|尚缺)?虚实(?:主次|夹杂|定性|情况)?$/u;
const TONGUE_PULSE_QUESTION_PART = /^(?:缺|尚缺)?(?:舌脉|舌象|脉象|舌苔|舌质|舌苔脉象|舌象脉象|舌象与脉象)(?:细辨|细节|记录|情况|表现|细数|未记录)?$/u;
/**
 * 待核实项与已交付的病机、病历互相矛盾的部分删掉（第七十轮，评审「已明确又列待核实」33 条）：
 * 病性轴已明确、且病性条目里有寒或热的，不再问寒热；本虚、标实两栏都已写明的，不再问虚实；病历舌象、脉象都记了的，不再问舌脉。
 * 只删这几部分；同一条里问的别的内容照旧留。整条只剩这几部分时整条不交付。纯函数，供测试。
 */
export function uncertaintyItemWithoutSettledParts(item: string, settled: { coldHeat: boolean; deficiencyExcess: boolean; tonguePulse: boolean }): string {
  const parts = item.split(/[、，,]|(?:以及|及|与(?!否)|和)/u).map((part) => part.trim()).filter(Boolean);
  if (parts.length === 0) return item;
  const kept = parts.filter((part) => !((settled.coldHeat && COLD_HEAT_QUESTION_PART.test(part)) ||
    (settled.deficiencyExcess && DEFICIENCY_EXCESS_QUESTION_PART.test(part)) || (settled.tonguePulse && TONGUE_PULSE_QUESTION_PART.test(part))));
  if (kept.length === parts.length) return item;
  return kept.join("、");
}

/** 「舌脉未全」「舌脉资料不足」整小句：舌象、脉象都记着时不成立（第一一四轮盲评）。 */
const TONGUE_PULSE_MISSING_CLAUSE = /^(?:病历)?(?:中)?(?:舌脉|舌象[、与和及]脉象)(?:记录|资料|信息)?(?:均)?(?:未全|不全|欠全|欠详|不详|不足|缺如|缺失|未录|未记录|未见记录)[，,；;。]?$/u;
/**
 * 理由里与已交付病机相反的分句（病性已明确有寒或热、理由却写「寒热偏性判断受限」「寒热属性难定」「需了解寒热喜恶及…」）去掉；
 * 「需了解A及B」里问寒热、舌脉的那几项同上删，别的照留。理由删空时由 formatUncertaintyReason 按条目补一句（第七十轮，
 * 交付 100 例 d088「寒热属性尚需局部望诊确认」、R012「需了解寒热喜恶及小便黄赤与否」）。纯函数，供测试。
 */
const EMPTY_UNCERTAINTY_REASON = /^(?:尚待核实|待核实|尚需核实|有待核实)[。]?$/u;
const COLD_HEAT_DOUBT_CLAUSE = /寒热(?:偏性|属性|偏向|定性)?(?:判断)?(?:受限|难定|未定|尚待|待定|不明|尚需|需|仍需)|寒热属性难|难定寒热|寒热(?:之)?辨(?:别)?(?:受限|困难)/u;
export function uncertaintyReasonWithoutSettledParts(reason: string, settled: { coldHeat: boolean; deficiencyExcess: boolean; tonguePulse: boolean }): string {
  if (!settled.coldHeat && !settled.tonguePulse) return reason;
  const clauses = reason.split(/(?<=[，,；;。])/u);
  const kept = clauses.flatMap((clause) => {
    if (settled.coldHeat && COLD_HEAT_DOUBT_CLAUSE.test(clause)) return [];
    if (settled.tonguePulse && TONGUE_PULSE_MISSING_CLAUSE.test(clause)) return [];
    const ask = clause.match(/^(需了解|需核实|需问清|需补问|(?:病历)?(?:中)?(?:尚)?未(?:明确)?记录)(.+?)([，,；;。]?)$/u);
    if (!ask) return [clause];
    const remaining = uncertaintyItemWithoutSettledParts(ask[2], settled);
    if (remaining === ask[2]) return [clause];
    return remaining.trim() ? [`${ask[1]}${remaining}${ask[3]}`] : [];
  });
  const next = kept.join("").replace(/^[，,；;。]+/u, "").trim();
  // 只剩一句「尚待核实」之类的空话时整段不留。
  return EMPTY_UNCERTAINTY_REASON.test(next) ? "" : next;
}

function tidyM03Uncertainties(pathogenesis: Json, overview: Json | undefined, recordText: string): void {
  if (!Array.isArray(pathogenesis.uncertainties)) return;
  const primary = typeof overview?.primarySyndrome === "string" ? overview.primarySyndrome : "";
  const resolved = overview?.primarySyndromeResolution === "resolved";
  const hasTongueAndPulse = recordHasTongueAndPulse(recordText);
  const nature = record(pathogenesis.natureDifferentiation);
  const natureResolved = nature?.resolution === "resolved";
  const natureItems = [...(Array.isArray(nature?.items) ? nature.items : []), ...(Array.isArray(nature?.branchExcess) ? nature.branchExcess : []), ...(Array.isArray(nature?.rootDeficiency) ? nature.rootDeficiency : [])]
    .filter((value): value is string => typeof value === "string");
  const settled = {
    coldHeat: natureResolved && natureItems.some((value) => /[寒热火暑]/u.test(value)),
    deficiencyExcess: natureResolved && Array.isArray(nature?.rootDeficiency) && Array.isArray(nature?.branchExcess) &&
      (nature.rootDeficiency as unknown[]).length > 0 && (nature.branchExcess as unknown[]).length > 0,
    tonguePulse: hasTongueAndPulse,
  };
  pathogenesis.uncertainties = records(pathogenesis.uncertainties).flatMap((row) => {
    if (typeof row.item !== "string" || typeof row.reason !== "string") return [row];
    if (resolved && primary && row.item === `${primary}成立`) return [];
    const remaining = uncertaintyItemWithoutSettledParts(row.item, settled);
    if (!remaining.trim()) return [];
    const original = row.item;
    // 待核实项写要了解的内容本身（「鼻黏膜色泽未记录」→「鼻黏膜色泽」；第六十五轮百例 d088），理由仍由 formatUncertaintyReason 收口。
    const item = (hasTongueAndPulse
      ? remaining.replace(/(?:[、及与]|^)(?:舌脉细辨|舌脉记录)(?:未记录)?(?=$|[、及与])/gu, "")
      : remaining).replace(/^([^，,。；;]{2,20}?)(?:均)?(?:尚)?(?:未记录|未见记录|未记载)$/u, "$1");
    if (!item.trim()) return [];
    // 先按统一写法把「未记录X」写成「需了解X」，再删与已明确病机相反的那几项（模型常写「未记录寒热喜恶及…」，第七十轮 R012）。
    const written = formatUncertaintyReason(row.reason);
    const unsettled = uncertaintyReasonWithoutSettledParts(written, settled);
    // 理由只剩与已明确病机相反的话，删空了：这一条就是为它问的，整条不交付（第一一四轮 R0419：条目在、理由是空的）。
    // 理由本来就是「病历未记录，尚待核实」这类套话的不算，条目照留。
    if (written.trim() && !EMPTY_UNCERTAINTY_REASON.test(written) && !unsettled.trim()) return [];
    const reason = formatUncertaintyReason(unsettled);
    if (item === original && reason === row.reason) return [row];
    return [{ ...row, item, reason: formatUncertaintyReason(item) === reason ? "" : reason }];
  });
}

export function withContiguousChainNodeIds<T>(reasoning: T): T {
  const object = record(reasoning);
  const chain = object?.stage === "diagnose" ? record(object.pathogenesis)?.chain : undefined;
  if (!Array.isArray(chain)) return reasoning;
  const ids = chain.map((node, index) => `P${index + 1}`);
  if (chain.every((node, index) => record(node)?.nodeId === ids[index] || record(node)?.nodeId === undefined)) return reasoning;
  const next = structuredClone(object!);
  record(next.pathogenesis)!.chain = (chain as unknown[]).map((node, index) => {
    const row = record(node);
    return row && row.nodeId !== undefined ? { ...row, nodeId: ids[index] } : node;
  });
  return next as T;
}

/** Two-pass M03 display pass. The caller must also assert a default-projection fixed point. */
export function projectDeliveredM03TcmDisplay<T>(reasoning: T, options?: DeliveredSurfaceOptions): T {
  return projectDeliveredReasoningInternal(reasoning, options, true);
}

function projectDeliveredReasoningInternal<T>(reasoning: T, rawOptions: DeliveredSurfaceOptions | undefined, readOnlyConclusions: boolean): T {
  const object = record(reasoning);
  if (!object || object.schemaVersion !== "tcm-cdss-reasoning-v2") return reasoning;
  const policy = m04FinalContentPolicy();
  const finalAnalysis = object.stage === "prescribe" && policy.enabled && policy.analysis === "on";
  const projected = structuredClone(object);
  if (rewriteAllowed("ds.lineageWording") && projected.stage === "diagnose") {
    Object.assign(projected, lineageWordingMatchingDirection(projected as unknown as import("./diagnosis-types").ClinicalReasoningResultV2));
  }
  // Old prose cannot influence naming, processing, roles, functions or guide instructions.
  const previousAnalyses = records(record(projected.formula)?.candidates).map((candidate) => candidate.formulaAnalysis);
  const finalHerbs = new Set<Json>();
  if (finalAnalysis) {
    const sourceView = records(record(projectM04FinalFacts(projected).formula)?.candidates);
    records(record(projected.formula)?.candidates).forEach((candidate, index) => {
      // Reconstruct and validate all public sentences against this exact table;
      // a caller-supplied flag cannot turn a free function into a terminal fact.
      if (candidate.formulaAnalysis && candidate.formulaAnalysis === sourceView[index]?.formulaAnalysis) {
        for (const herb of records(candidate.herbs)) finalHerbs.add(herb);
      }
    });
  }
  if (finalAnalysis) for (const candidate of records(record(projected.formula)?.candidates)) delete candidate.formulaAnalysis;
  let options = rawOptions;
  const nonPharmaForMedication = record(projected.nonPharma);
  if (nonPharmaForMedication && Array.isArray(nonPharmaForMedication.precautions)) {
    const grounding = options?.recordText || (options?.caseState?.patient ? clinicalGroundingText(options.caseState as CaseState) : undefined);
    nonPharmaForMedication.precautions = currentMedicationPrecautions(nonPharmaForMedication.precautions.filter((line): line is string => typeof line === "string"), grounding);
  }
  if (options?.caseState?.patient) {
    const state = options.caseState as CaseState;
    options = { ...options, herbBoundaryAudience: medicationPopulationAudience(state) };
    const nonPharma = record(projected.nonPharma);
    if (nonPharma && Array.isArray(nonPharma.precautions)) nonPharma.precautions = populationMatchedPrecautions(nonPharma.precautions.filter((line): line is string => typeof line === "string"), state);
  }
  if (projected.stage === "diagnose") {
    deliveredDiagnose(projected, options, readOnlyConclusions);
    options = withEstablishedDiagnosis(projected, options);
    // 模型偶尔不写这个键（第三十六轮 30 份里 3 份）：接口文档写明无兼证时是空数组，强类型集成方读不到键会报错。
    const declaredOverview = record(projected.overview);
    if (declaredOverview && !Array.isArray(declaredOverview.secondarySyndromes)) declaredOverview.secondarySyndromes = [];
    const therapy = record(projected.therapy);
    if (therapy) delete therapy.verifiedMethodItem;
    const overviewRecord = record(projected.overview);
    const management = record(projected.management);
    if (management && typeof management.followupSafetyNet === "string" && options?.doseWithheld) {
      management.followupSafetyNet = followupWhenDoseWithheld(management.followupSafetyNet, options.doseWithheld, options.doseWithheldKind);
    } else if (management && typeof management.followupSafetyNet === "string" && options?.priorityEvaluation !== undefined) {
      management.followupSafetyNet = followupWhenPriorityEvaluation(management.followupSafetyNet, options.priorityEvaluation);
    }
    if (management && typeof management.followupSafetyNet === "string" && !options?.doseWithheld) {
      management.followupSafetyNet = followupWithMenstrualCycle(management.followupSafetyNet, overviewRecord?.tcmDiseaseName, options?.recordText);
    }
    if (management && typeof management.followupSafetyNet === "string") {
      management.followupSafetyNet = withoutRecordedFutureConditions(management.followupSafetyNet, options?.recordText);
    }
  }
  else if (projected.stage === "prescribe") {
    // 再投影时先移开上次补入的原句，避免常规条数裁剪把它们计入、挤掉原有用药提醒；最后统一核对补回。
    const incomingCareSentences = new Set((options?.requiredPrecautions || [])
      .filter((item) => item.kind === "disease_care").map((item) => item.sentence));
    const incomingCare = record(projected.nonPharma);
    if (incomingCare && Array.isArray(incomingCare.precautions) && incomingCareSentences.size > 0) {
      incomingCare.precautions = incomingCare.precautions.filter((line) => typeof line !== "string" || !incomingCareSentences.has(line));
    }
    deliveredPrescribe(projected, options, finalHerbs);
    if (rewriteAllowed("ds.lineageWording")) {
      withoutBookQualifiedLockNamesInDisplay(projected);
      Object.assign(projected, lineageWordingMatchingDirection(projected as unknown as import("./diagnosis-types").ClinicalReasoningResultV2));
    }
    const administrationRecord = options?.recordText || (options?.caseState?.patient ? clinicalGroundingText(options.caseState as CaseState) : "");
    if (afterMealAdministrationRequired(administrationRecord)) {
      for (const candidate of records(record(projected.formula)?.candidates)) {
        const decoction = record(candidate.decoction);
        if (decoction) {
          for (const [key, value] of Object.entries(decoction)) {
            if (typeof value === "string") decoction[key] = afterMealAdministration(value);
          }
        }
      }
      const care = record(projected.nonPharma);
      if (care && Array.isArray(care.precautions)) care.precautions = care.precautions.map((line) => typeof line === "string" ? afterMealPrecaution(line) : line);
    }
    options = withEstablishedDiagnosis(projected, options);
    // 红旗未解除时不列中成药、西药（2026-11-08 第三十七轮，甲方 11.05 病历16：急性胸痛 2 小时、疑急性心梗，推荐了参芍片）。
    // 汤药照 D4 给剂量、急诊放行前不可采纳；可以自行购服的成药会让患者以为可以先吃药观察。说明写在 medicineCandidateStatus.reason。
    const formulaRecord = record(projected.formula);
    if (formulaRecord && redFlagActiveFor(options) && Array.isArray(formulaRecord.patentAndWestern) && formulaRecord.patentAndWestern.length > 0) {
      formulaRecord.patentAndWestern = [];
      formulaRecord.medicineCandidateStatus = { status: "no_evidence_match", reason: RED_FLAG_MEDICINE_WITHHELD_REASON };
    }
    // 红旗未解除时的调护与煎服（第四十一轮 r1054 回顾：疑似宫外孕破裂、消化道大出血、蛛网膜下腔出血仍写「饭后温服」「少量多餐」「喝粥」）：
    // 饮食、运动改成先就医的说法；煎服法前加一句急诊放行前不要服用（剂量照 D4 给，采纳本就被挡住）。
    if (redFlagActiveFor(options)) {
      const nonPharmaRecord = record(projected.nonPharma);
      const gateMessages = record(options?.safetyGate)?.redFlags ?? options?.caseState?.safetyGate?.redFlags;
      const crisisRules = Array.isArray(gateMessages) ? gateMessages.map((message) => redFlagRuleIdForMessage(String(message))) : [];
      const mentalCrisis = crisisRules.length > 0 && crisisRules.every((rule) => rule === "mental-crisis-current");
      if (nonPharmaRecord) {
        // 饮食段被禁食医嘱的过滤删空了也照写（团队百例 D098 消化道出血：注意事项写「暂禁食」，饮食段只剩空串，交付成一栏空白）；
        // 调护各栏本来就都没有内容的页（有限结论页）不补。
        const carePopulated = [nonPharmaRecord.lifestyle, nonPharmaRecord.emotion, nonPharmaRecord.exercise].some((value) => typeof value === "string" && value.trim());
        if (typeof nonPharmaRecord.diet === "string" && (nonPharmaRecord.diet.trim() || carePopulated)) {
          nonPharmaRecord.diet = options?.recordText && currentHypoglycemiaRecorded(options.recordText) ? RED_FLAG_HYPOGLYCEMIA_DIET_ADVICE : mentalCrisis ? rxtextPolicy.mentalDietAdvice : RED_FLAG_DIET_ADVICE;
        }
        if (typeof nonPharmaRecord.exercise === "string" && nonPharmaRecord.exercise.trim()) nonPharmaRecord.exercise = mentalCrisis ? rxtextPolicy.mentalExerciseAdvice : RED_FLAG_EXERCISE_ADVICE;
        if (Array.isArray(nonPharmaRecord.precautions)) {
          nonPharmaRecord.precautions = nonPharmaRecord.precautions.filter((line) => typeof line !== "string" || !/少量多餐|温服|饭[前后]服|喝粥/u.test(line));
        }
      }
      for (const candidate of records(formulaRecord?.candidates)) {
        const decoction = record(candidate.decoction);
        if (decoction && typeof decoction.method === "string" && decoction.method.trim() && !decoction.method.startsWith(RED_FLAG_DECOCTION_LEAD)) {
          decoction.method = `${RED_FLAG_DECOCTION_LEAD}${decoction.method}`;
        }
      }
    }
    const management = record(projected.management);
    if (management && typeof management.followupSafetyNet === "string") {
      if (options?.doseWithheld) {
        management.followupSafetyNet = followupWhenDoseWithheld(management.followupSafetyNet, options.doseWithheld, options.doseWithheldKind);
      } else {
        const decoction = record(records(record(projected.formula)?.candidates)[0]?.decoction);
        management.followupSafetyNet = options?.priorityEvaluation !== undefined
          ? followupWhenPriorityEvaluation(management.followupSafetyNet, options.priorityEvaluation, { doses: decoction?.followUpAfterDoses, days: decoction?.followUpAfterDays })
          : followupWithDoseCount(management.followupSafetyNet, decoction?.followUpAfterDoses, decoction?.followUpAfterDays);
        management.followupSafetyNet = followupWithMenstrualCycle(String(management.followupSafetyNet), record(projected.overview)?.tcmDiseaseName, options?.recordText);
        management.followupSafetyNet = withoutRecordedFutureConditions(String(management.followupSafetyNet), options?.recordText);
      }
    }
    // 煎服法的复诊节点也先写评估这一步（priorityEvaluationFollowUpNode，与上面复诊计划同一份计划）。
    if (!options?.doseWithheld && options?.priorityEvaluation !== undefined) {
      for (const candidate of records(record(projected.formula)?.candidates)) {
        const decoction = record(candidate.decoction);
        if (decoction && typeof decoction.followUpNode === "string") decoction.followUpNode = priorityEvaluationFollowUpNode(options.priorityEvaluation, decoction.followUpNode);
      }
    }
    // 方义里某一步删掉连词后面那半句、留下「…化生而，…」的残句（甲方标准病历 6 最终复测）：去掉悬空的「而」。
    if (rewriteAllowed("ds.analysisPunctuation")) for (const candidate of records(record(projected.formula)?.candidates)) {
      if (typeof candidate.formulaAnalysis === "string") {
        candidate.formulaAnalysis = tidyPunctuation(candidate.formulaAnalysis.replace(/(?<=[\u4e00-\u9fff])而(?=[，,；;。])/gu, "")
          // 前面几步删句后留下的「。。」（删句处的根因已在 reviewAuthoredFormulaAnalysis 修掉；这里兜住已缓存的结果与其他删句步骤）。
          .replace(/。(?:\s*。)+/gu, "。"));
      }
    }
  }
  else return reasoning;
  // 辨证与开方载荷都携带治法；缓存重放和新生成在同一出口收口。
  const therapy = record(projected.therapy);
  const overviewRecord = record(projected.overview);
  const mindInScope = signedScopeInvolvesMind(projected as SignedScopeLike) || mindSymptomsProminentInRecord(options?.recordText || "");
  const methodCap = deliveredMethodItemCap(overviewRecord);
  if (rewriteAllowed("ds.textbookMethod") && projected.stage === "diagnose" && !readOnlyConclusions && !options?.m03ElementAllows && !isLimitedDiagnose(projected) &&
      !redFlagActiveFor(options) && options?.recordText && overviewRecord && therapy && typeof therapy.overallMethod === "string") {
    const aligned = completeSignedTextbookMethod(therapy.overallMethod, overviewRecord, options.recordText);
    if (aligned !== therapy.overallMethod) overviewRecord.overallTherapy = therapy.overallMethod = aligned;
  }
  const textbookMethodItems = deliveredTextbookMethodItems(overviewRecord);
  const syndromeNames = [overviewRecord?.primarySyndrome, ...(Array.isArray(overviewRecord?.secondarySyndromes) ? overviewRecord.secondarySyndromes : [])].filter((name): name is string => typeof name === "string");
  if ((redFlagActiveFor(options) || rewriteAllowed("ds.methodCap")) && therapy && typeof therapy.overallPrinciple === "string") therapy.overallPrinciple = principleWhenRedFlag(therapy.overallPrinciple, redFlagActiveFor(options));
  if (rewriteAllowed("ds.methodCap") && therapy && typeof therapy.overallMethod === "string") therapy.overallMethod = clinicalMethodItems(withinMethodItemCap(withoutRedundantTherapyPhrases(withoutIncidentalSedationMethod(therapy.overallMethod, mindInScope))), methodCap, textbookMethodItems, syndromeNames);
  if (rewriteAllowed("ds.methodCap") && overviewRecord && typeof overviewRecord.overallTherapy === "string") overviewRecord.overallTherapy = clinicalMethodItems(withinMethodItemCap(withoutRedundantTherapyPhrases(withoutIncidentalSedationMethod(overviewRecord.overallTherapy, mindInScope))), methodCap, textbookMethodItems, syndromeNames);
  // 两脏同虚的证名，治法里每一脏都要有着落（甲方点名「肺脾两虚，治法未体现健脾」）：缺的一脏从国标治法术语补一条，不超过条数上限。
  if (rewriteAllowed("ds.methodCap") && projected.stage === "diagnose" && !readOnlyConclusions && !isLimitedDiagnose(projected) && !redFlagActiveFor(options) &&
      therapy && typeof therapy.overallMethod === "string" && overviewRecord && typeof overviewRecord.primarySyndrome === "string") {
    const floored = withTwoOrganMethodFloor(therapy.overallMethod, overviewRecord.primarySyndrome, Math.max(3, methodCap));
    if (floored !== therapy.overallMethod) {
      therapy.overallMethod = floored;
      if (typeof overviewRecord.overallTherapy === "string") overviewRecord.overallTherapy = floored;
    }
  }
  if (rewriteAllowed("ds.rationaleFloor") && projected.stage === "diagnose" && !readOnlyConclusions && !isLimitedDiagnose(projected)) withoutTonguePulseOnlyChainNodes(projected);
  if (rewriteAllowed("ds.rationaleFloor") && projected.stage === "diagnose" && !readOnlyConclusions && !isLimitedDiagnose(projected)) {
    const overviewForConclusion = record(projected.overview);
    if (overviewForConclusion && typeof overviewForConclusion.tcmDiagnosticRationale === "string") {
      const primaryForConclusion = typeof overviewForConclusion.primarySyndrome === "string" ? overviewForConclusion.primarySyndrome : "";
      const floored = rationaleWithFloorFromChain(overviewForConclusion.tcmDiagnosticRationale, records(record(projected.pathogenesis)?.chain), primaryForConclusion);
      overviewForConclusion.tcmDiagnosticRationale = rationaleConclusionAlignedWithSyndrome(
        floored,
        primaryForConclusion,
        Array.isArray(overviewForConclusion.secondarySyndromes) ? overviewForConclusion.secondarySyndromes.filter((item): item is string => typeof item === "string") : [],
      );
    }
  }
  if (projected.stage === "diagnose" && options?.recordText && !isLimitedDiagnose(projected)) withAxisBookkeepingFromFinalContent(projected, options.recordText);
  if (projected.stage === "diagnose" && options?.recordText) withSyndromeResolutionFromAxes(projected, options.recordText, options.m03ElementAllows);
  // 证素核对的待核实项里列着辨证要点原文：本例不可能有的那几项（男性、儿童、老人的滑胎、带下、月经）不列（2026-11-14 第四十五轮：
  // 63 岁男性、91 岁男性的待核实写「滑精、滑胎、带下量多清稀」）。人群按开方同一口径（herbBoundaryAudience.reproductive）。
  if (options?.herbBoundaryAudience && !options.herbBoundaryAudience.reproductive) {
    for (const row of records(record(projected.pathogenesis)?.uncertainties)) {
      if (typeof row.reason !== "string" || !/辨证要点（/u.test(row.reason)) continue;
      row.reason = row.reason.replace(/辨证要点（([^）]*)）/u, (_match, list: string) =>
        `辨证要点（${list.split("、").filter((item) => !/胎|带下|月经|经血|经量|经期|崩漏|妇女/u.test(item)).join("、")}）`);
    }
  }
  withSourceBasedReasoningEvidence(projected);
  if (projected.stage === "prescribe") withSourceBasedHerbEvidence(projected);
  // 贫血分度与病历 Hb 读数对齐：病名、编码显示、推理、鉴别、处置与开方各栏同一口径（recordAnemiaGrade）。
  const anemiaGrade = recordAnemiaGrade(options?.recordText, options?.herbBoundaryAudience?.ageYears);
  if (rewriteAllowed("ds.regrade") && anemiaGrade && options?.recordText) regradeAnemiaEverywhere(projected, anemiaGrade, options.recordText);
  // 慢性肾脏病分期与病历 eGFR 读数对齐（recordCkdStage），各栏同一口径。
  const ckdStage = recordCkdStage(options?.recordText, options?.herbBoundaryAudience?.ageYears);
  if (rewriteAllowed("ds.regrade") && ckdStage && options?.recordText) regradeCkdEverywhere(projected, ckdStage, options.recordText);
  // 复诊提示里的急症表现只写本例可能出现的（男性、12 岁以下、60 岁及以上、已绝经者不写月经/孕哺类项目，见 followupSignsForPopulation）。
  // 两个阶段的载荷里都带这一栏；辨证阶段的路由没有给人群时（audience 缺省）原样不动。
  const managementForSigns = record(projected.management);
  if (managementForSigns && typeof managementForSigns.followupSafetyNet === "string" && options?.herbBoundaryAudience) {
    managementForSigns.followupSafetyNet = followupSignsForPopulation(managementForSigns.followupSafetyNet, options.herbBoundaryAudience);
  }
  // 开方载荷携带上一步诊断；同样收口已答问题、性别和复发限定，不重算轴或西医确定度。
  // 只读签名投影不更改已签结论。
  if (rewriteAllowed("ds.recordAnswers") && projected.stage === "prescribe" && options?.recordText) {
    const pending = record(projected.pathogenesis);
    if (pending && Array.isArray(pending.uncertainties)) pending.uncertainties = uncertaintiesWithRecordedAnswers(records(pending.uncertainties), options.recordText);
    const overview = record(projected.overview);
    if (overview && Array.isArray(overview.tcmDiseaseDifferentials)) overview.tcmDiseaseDifferentials = records(overview.tcmDiseaseDifferentials)
      .filter((row) => tcmDifferentialDiseaseFitsPatient(String(row.diseaseName || ""), { sex: options.patientSex }));
    const western = record(projected.westernDiagnosis);
    const primary = record(western?.primary);
    if (!readOnlyConclusions && primary && typeof primary.name === "string") {
      const oldName = primary.name;
      const oldBasis = String(primary.clinicalRationale || "");
      const settled = settleWesternRecurrenceQualifier(oldName, oldBasis, options.recordText);
      if (settled.name !== oldName) {
        primary.name = settled.name;
        primary.clinicalRationale = settled.basis;
        if (Array.isArray(primary.supportingFacts)) primary.supportingFacts = primary.supportingFacts.map((fact) => fact === oldBasis ? settled.basis : fact);
        for (const candidate of records(western?.candidates)) if (candidate.name === oldName) candidate.name = settled.name;
      }
    }
  }
  if (rewriteAllowed("ds.rewordDeep")) rewordDeep(projected, "");
  if (projected.stage === "prescribe") rxTextCareInvariants(projected, options);
  // 定义是逐字引文，放在文字投影之后，避免通用措辞规则改写教材原文。
  if (rewriteAllowed("ds.typicalManifestation")) {
    for (const item of records(record(projected.overview)?.tcmDiseaseDifferentials)) {
      // 教材定义里有主症部分的用教材原文；取不出时（「喉喑」「肺炎喘嗽」「月经过多」）保留模型写的那一句，不清空（第一一〇轮：303 份真实病例
      // 的 603 条病名鉴别里 149 条典型表现是空的，模型原来都写了「气喘、咳嗽、痰壅、发热」这样的一句）。
      if (projected.stage === "diagnose") item.typicalManifestation = textbookDiseaseTypicalManifestation(String(item.diseaseName || "")) || modelTypicalManifestation(item.typicalManifestation);
      else if (typeof item.typicalManifestation === "string" && !textbookDefinitionSuitableForDisplay(item.typicalManifestation)) item.typicalManifestation = "";
      // 教材兜底条目的序号只是目录结构，不能作为临床区分要点交付（含旧缓存）。
      if (typeof item.distinguishingPoints === "string") item.distinguishingPoints = textbookDifferentialTextWithoutNumber(item.distinguishingPoints);
    }
  }
  // 去理由里的重复放在措辞替换之后：红旗边界句先换成「急危重风险未排除，请先完成急诊或转诊评估…」才对得上项目「急危重风险尚未排除」
  //（此前在替换前比，理由开头是「急危重风险未排除：以下辨证…」，冒号连着后半句，比不上，红旗病例的待核实照样重复；第四十五轮复核 20 余份）。
  const pendingPathogenesis = projected.stage === "diagnose" ? record(projected.pathogenesis) : undefined;
  if (rewriteAllowed("ds.pathogenesisColumns") && pendingPathogenesis) tidyM03Uncertainties(pendingPathogenesis, record(projected.overview), options?.recordText || "");
  if (rewriteAllowed("ds.pathogenesisColumns")) reconcilePathogenesisColumns(projected, options?.recordText || "", projected.stage === "diagnose" && options?.m03ElementAllows
    ? (label) => options.m03ElementAllows!(projected, label, "nature") : undefined);
  // 节点治法在上一步才定稿（照抄总治法的节点按病机改成其中一项）。舌脉节点「是否独自承担总治法某一项」要按定稿后的治法再判一次：
  // 生产实链 R005 第二个节点（苔薄黄）当时写的是整句总治法，算作「和中安神」的唯一承担者而留下，上一步随后把它改成「清化痰热」，
  // 与第一个节点相同（第五十九轮重测发现：单测与已交付结果回放都是定稿后的治法，看不出这一处先后次序）。
  if (rewriteAllowed("ds.pathogenesisColumns") && projected.stage === "diagnose" && !readOnlyConclusions && !isLimitedDiagnose(projected)) withoutTonguePulseOnlyChainNodes(projected);
  if (rewriteAllowed("ds.pathogenesisColumns")) withoutReasonEchoingItem(record(projected.pathogenesis));
  if (projected.stage === "prescribe") {
    const careItems = (options?.requiredPrecautions || []).filter((item) => item.kind === "disease_care");
    const care = record(projected.nonPharma);
    if (care && careItems.length > 0) {
      // 最后核对，避免通用调护清理器再删掉已补的必做项。不改诊断、证据或复诊时限。
      const management = record(projected.management);
      for (const instructions of [care, management]) {
        if (!instructions) continue;
        for (const key of Object.keys(instructions)) {
          const value = instructions[key];
          if (typeof value === "string") instructions[key] = withoutDiseaseCareConflicts(value, careItems);
          else if (Array.isArray(value)) instructions[key] = value.map((line) => typeof line === "string" ? withoutDiseaseCareConflicts(line, careItems) : line).filter(Boolean);
        }
      }
      // 若冲突句与复诊文字在同一段，仍由既有优先评估目标恢复第一步，不从调护表另算期限。
      if (management && typeof management.followupSafetyNet === "string" && options?.priorityEvaluation !== undefined) {
        management.followupSafetyNet = followupWhenPriorityEvaluation(management.followupSafetyNet, options.priorityEvaluation);
      }
      const lines = Array.isArray(care.precautions) ? care.precautions.filter((line): line is string => typeof line === "string") : [];
      // 同一话题已有一句（规则补的「本次血钾偏高…少吃香蕉、橙子」或先补的另一条调护句）就不再补（第四十九轮 new45-n40：
      // 慢性肾脏病与高钾血症两张调护表各补一句「血钾偏高…少吃含钾高的食物」，连同规则句共三句说同一件事）。
      const addedCare: string[] = [];
      for (const item of careItems) {
        if (diseaseCareItemCovered(item, lines) || [...lines, ...addedCare].some((line) => precautionBigramOverlap(item.sentence, line) >= 0.4)) continue;
        // 调护句说的事（血钾、肾功能…）已有规则写的必写项句说了，也不补。
        const ruleItems = (options?.requiredPrecautions || []).filter((required) => required.kind !== "disease_care");
        if (ruleItems.some((required) => lineAddressesRequired(required, item.sentence) && lines.some((line) => lineAddressesRequired(required, line)))) continue;
        addedCare.push(item.sentence);
      }
      care.precautions = [...addedCare, ...lines];
    }
  }
  // 注意事项接口上限 6 条，签名前按顺序截断：规则写的安全条目（药物与病情禁忌、高危病情、过敏、抗凝出血、毒性药、孕哺）
  // 排在最前，避免被前面补的调护句挤出（第四十九轮 new45-n40：eGFR 17 仍服二甲双胍的停药提示排在第 7 条被截掉）。
  {
    const care = record(projected.nonPharma);
    const careSentences = (options?.requiredPrecautions || []).flatMap((item) => item.kind === "disease_care" ? [item.sentence] : []);
    if (care && Array.isArray(care.precautions)) care.precautions = precautionsWithSafetyFirst(care.precautions, options?.requiredPrecautions || [], careSentences);
  }
  if (finalAnalysis) {
    records(record(projected.formula)?.candidates).forEach((candidate, index) => { candidate.formulaAnalysis = previousAnalyses[index]; });
    return rewriteAllowed("ds.finalFacts") ? projectM04FinalFacts(projected, { record: options?.recordText || "" }) as T : projected as T;
  }
  const delivered = rewriteAllowed("ds.finalFacts") && projected.stage === "prescribe" && policy.enabled && policy.functions === "on" ? projectGroundedHerbFunctions(projected, { sex: options?.patientSex, ageYears: options?.herbBoundaryAudience?.ageYears ?? undefined, recordText: options?.recordText }) : projected;
  // 终表作者也会写出处，须在全部作者与投影之后定稿，避免二次投影才清理旧出处。
  if (rewriteAllowed("ds.formulaOpening")) for (const candidate of records(record(delivered.formula)?.candidates)) {
    if (typeof candidate.formulaAnalysis === "string") candidate.formulaAnalysis = finalFormulaOpening(candidate, record(delivered.formula)?.modifications);
    if (candidate.name !== "自拟方") continue;
    candidate.formulaSource = { ...record(candidate.formulaSource), evidenceLevel: "model_inference", confidence: record(candidate.formulaSource)?.confidence || "中",
      source: selfDevisedSourceForAnalysis(String(candidate.formulaAnalysis || "")) };
  }
  if (projected.stage === "diagnose" && options?.recordText) {
    if (rewriteAllowed("ds.recordAssertions")) withRecordBoundAssertions(projected, options.recordText, options.caseState?.symptoms?.["现病史"]);
    const chainPath = record(projected.pathogenesis);
    if (rewriteAllowed("ds.naturePrinciple") && !readOnlyConclusions && chainPath) fillMissingChainEvidence(chainPath, options.recordText);
    const nature = record(record(projected.pathogenesis)?.natureDifferentiation);
    if (rewriteAllowed("ds.naturePrinciple") && !readOnlyConclusions && !isLimitedDiagnose(projected) && nature?.resolution === "resolved" &&
        !redFlagActiveFor(options) && therapy && typeof therapy.overallPrinciple === "string" && therapy.overallPrinciple) {
      const overview = record(projected.overview);
      const names = [overview?.primarySyndrome, ...(Array.isArray(overview?.secondarySyndromes) ? overview.secondarySyndromes : [])].join("、");
      if (!options.m03ElementAllows && Array.isArray(nature.items) && Array.isArray(nature.branchExcess)) {
        const authored = assertedNatureLabels(String(overview?.tcmDiagnosticRationale || ""));
        for (const label of ["寒", "热"]) {
          if (!authored.includes(label) || coldHeatPolesOfNatureLabels([...nature.items, ...nature.branchExcess].join("、")).includes(label === "寒" ? "cold" : "heat")) continue;
          const group = records(chainPath?.symptomClusters).find(group => assertedNatureLabels(String(group.mechanism || "")).includes(label) &&
            Array.isArray(group.symptoms) && new Set(group.symptoms.filter(quote => typeof quote === "string" && quote.length >= 2 && options.recordText!.includes(quote))).size >= 2);
          if (group) { nature.items.push(label); nature.branchExcess.push(label); }
        }
      }
      qualifyDeficiencyTemperature(nature, names, String(overview?.overallPathogenesis || record(projected.pathogenesis)?.summary || ""));
      // M04 inherits the completed M03 treatment plan. Only M03 settles the principle.
      if (projected.stage === "diagnose" && !readOnlyConclusions && !options?.preservePreparedPrinciple) {
        therapy.overallPrinciple = principleWhenRedFlag(nationalTreatmentPrinciple(therapy.overallPrinciple, projected, options), redFlagActiveFor(options));
      }
    }
    if (rewriteAllowed("ds.axisConfidence")) withResolvedAxisEvidenceConfidence(projected, options.recordText, redFlagActiveFor(options));
    if (rewriteAllowed("ds.axisConfidence") && options.caseState?.unconfirmedFollowupQuestions?.length && !readOnlyConclusions) {
      const path = record(projected.pathogenesis);
      const overview = record(projected.overview);
      for (const row of records(path?.uncertainties)) {
        if (!row.item || !row.reason || typeof row.affects !== "string") continue;
        for (const axis of row.affects.split("、")) {
          const owner = axis === "证候" ? overview : axis === "病位" ? record(path?.locationDifferentiation) : axis === "病性" ? record(path?.natureDifferentiation) : undefined;
          const key = axis === "证候" ? "primarySyndromeResolution" : "resolution";
          if (owner?.[key] !== "resolved") continue;
          owner[key] = "bounded";
          owner[axis === "证候" ? "primarySyndromeResolutionReason" : "resolutionReason"] = row.reason;
          const evidence = record(owner.evidence);
          if (evidence?.confidence === "高") evidence.confidence = "中";
        }
      }
    }
  }
  if (rewriteAllowed("ds.analysisEvidence") && projected.stage === "diagnose") {
    const pathogenesis = record(projected.pathogenesis);
    const overview = record(projected.overview);
    if (pathogenesis) tidyM03AnalysisEvidence(pathogenesis, options?.recordText || "", overview);
    for (const row of [...records(overview?.tcmDiseaseDifferentials), ...records(overview?.tcmDifferentials)]) {
      if (typeof row.distinguishingPoints !== "string") continue;
      const original = row.distinguishingPoints;
      const points = withoutSpuriousNormalFindingNegation(withoutTcmDifferentialDeferral(original));
      if (points && points !== original) {
        row.distinguishingPoints = options?.recordText ? withoutDenialsOfRecordedFindings(points, options.recordText) || points : points;
      }
    }
    const nature = record(pathogenesis?.natureDifferentiation);
    if (nature) omitRepeatedNatureComponents(nature);
  }
  if (rewriteAllowed("ds.analysisEvidence")) {
    const finalOverview = record(delivered.overview);
    const finalPathogenesis = record(delivered.pathogenesis);
    if (finalOverview) {
      for (const key of ["tcmDiseaseRationale", "tcmDiagnosticRationale"]) {
        if (typeof finalOverview[key] === "string" && finalOverview[key]) {
          finalOverview[key] = closeDanglingTerminalPunctuation(readabilityCleaned(finalOverview[key] as string));
        }
      }
      if (typeof finalOverview.overallPathogenesis === "string" && finalOverview.overallPathogenesis) {
        finalOverview.overallPathogenesis = closeDanglingTerminalPunctuation(finalOverview.overallPathogenesis);
      }
    }
    if (finalPathogenesis && typeof finalPathogenesis.summary === "string" && finalPathogenesis.summary) {
      finalPathogenesis.summary = closeDanglingTerminalPunctuation(readabilityCleaned(finalPathogenesis.summary));
    }
  }
  return delivered as T;
}

const START_MARKER = "<!-- DIAGNOSIS_JSON_START -->";
const END_MARKER = "<!-- DIAGNOSIS_JSON_END -->";

function syncReportLine(text: string, label: string, before: unknown, after: unknown): string {
  if (typeof before !== "string" || typeof after !== "string" || !before || !after || before === after) return text;
  const lineFor = (value: string) => `**${label}**：${value.replace(/[|\r\n]+/gu, " ").trim()}`;
  const previous = lineFor(before);
  return text.split(/(\r?\n)/u).map((line) => line === previous ? lineFor(after) : line).join("");
}

/** 对 sentinel 内的结构化结果应用交付面投影；没有变化时逐字节返回原文。 */
/**
 * 开方结果的可见正文不随投影重渲染（正文里有渲染之后才并入的内容，见 diagnosis-api 的交付面投影），但方名标题与方义段
 * 是结构化字段的逐字副本：投影改了它们，正文就得跟着改，否则同一份响应两个说法。第二十七轮甲方 00000239 的 13 岁咳嗽病例
 *（2026-10-27）结构化方义是「本方为自拟方。…」，正文方义仍是占位替换留下的「本方以本方案合本方案加减。…」，四次重放四次如此。
 * 煎服法同样只同步与旧候选逐字一致的标签行。
 */
function withVisibleFormulaSectionsSynced(visible: string, before: Record<string, unknown> | undefined, after: Record<string, unknown> | undefined): string {
  const candidateOf = (value: Record<string, unknown> | undefined) => record(Array.isArray(record(value?.formula)?.candidates) ? (record(value?.formula)!.candidates as unknown[])[0] : undefined);
  const pre = candidateOf(before), post = candidateOf(after);
  if (!pre || !post) return visible;
  let text = syncReportLine(visible, "煎服法", record(pre.decoction)?.method, record(post.decoction)?.method);
  const preAnalysis = typeof pre.formulaAnalysis === "string" ? pre.formulaAnalysis.trim() : "";
  const postAnalysis = typeof post.formulaAnalysis === "string" ? post.formulaAnalysis.trim() : "";
  if (preAnalysis && postAnalysis && preAnalysis !== postAnalysis) {
    const escaped = (value: string) => value.replace(/\r\n?/g, "\n").replace(/\|/g, "\\|").trim();
    const heading = text.indexOf("### 方义分析");
    const at = heading >= 0 ? text.indexOf(escaped(preAnalysis), heading) : -1;
    if (at >= 0) text = `${text.slice(0, at)}${escaped(postAnalysis)}${text.slice(at + escaped(preAnalysis).length)}`;
  }
  const preName = typeof pre.name === "string" ? pre.name.trim() : "";
  const postName = typeof post.name === "string" ? post.name.trim() : "";
  if (preName && postName && preName !== postName) {
    const section = text.indexOf("# 候选方药");
    const headingLine = section >= 0 ? text.indexOf(`\n## ${preName}\n`, section) : -1;
    if (headingLine >= 0) text = `${text.slice(0, headingLine)}\n## ${postName}\n${text.slice(headingLine + preName.length + 5)}`;
  }
  return text;
}

/**
 * 治疗卡的操作者要求写给医生、患者看的写法：不说「资质」（甲方 2026-08-20「病种模板、政府发布方案、现场医师确认、资质和烫伤风险不是给用户看的」；
 * 第二十七轮回放 69 张卡仍是「由具备相应资质的中医执业人员操作」）。目录原文不动，只在交付面换说法；换不出内容时保留原句（字段不得为空）。
 */
/**
 * 卡片正文里的来源说明只留机构与篇名：括号里的转载说明、文号（〔2015〕61号）、网站名去掉（2026-11-14 第四十五轮，甲方 100 例
 *「（甘肃省中医院张玉琴医生在好大夫在线转载《荨麻疹（瘾疹）中医治疗专家共识》）」「国家中医药管理局（国中医药医政医管便函〔2015〕61号）」）。
 */
export function cardSourceNoteCleaned(text: string): string {
  return String(text || "")
    .replace(/[（(][^（）()]*(?:转载|便函|〔\d{4}〕\d+号|医学百科|好大夫|健康界)[^（）()]*[）)]/gu, "")
    .replace(/[^，,；;。（(]{0,30}(?:在好大夫在线|在健康界|在[^，,；;。]{0,8}网)转载/gu, "")
    .replace(/[；;，,]\s*(?:转载于|原文[^，,；;。]{0,6}存于)[^，,；;。）)]*/gu, "")
    // 生成教材卡时为可回溯写进来源的语料行号（「（教材原文第38878行）」「（第8898行）」）是内部定位，不对外显示（第八十一轮止血，
    // 2026-12-12 正式机评审判为工程用语）。只删括注，出处书名、节名照留；内部回溯仍有生成端的原值。
    .replace(/[（(](?:教材原文)?第\s*\d+(?:\s*[、,，]\s*\d+)*\s*行[）)]/gu, "");
}

export function operatorRequirementWording(text: string): string {
  const reworded = text
    .replace(/具备相应资质的人员/gu, "专业人员")
    .replace(/具备相应资质的/gu, "")
    .replace(/(具备)(外科|针刀诊疗)(?:专项)?资质和/gu, "$1$2与")
    .replace(/(具备)(?:相应|专项)?资质和/gu, "$1")
    .replace(/、资质和/gu, "和")
    .trim();
  return /资质/u.test(reworded) || !reworded ? text : reworded;
}

export function applyDeliveredSurfaceToContent(content: string, options?: DeliveredSurfaceOptions): string {
  return observeTextRewrite({ ...DELIVERY_REWRITE_RULES.surface, ruleId: "surface.applyDeliveredSurfaceToContent" }, content, () => {
  const start = content.lastIndexOf(START_MARKER);
  const end = start >= 0 ? content.indexOf(END_MARKER, start + START_MARKER.length) : -1;
  if (start < 0 || end < 0) return content;
  try {
    const parsed = JSON.parse(content.slice(start + START_MARKER.length, end).trim());
    const projected = projectDeliveredReasoning(parsed, options);
    if (JSON.stringify(projected) === JSON.stringify(parsed)) return content;
    let visible = content.slice(0, start);
    if (parsed.stage === "prescribe") visible = withVisibleFormulaSectionsSynced(visible, record(parsed), record(projected));
    if (parsed.stage === "diagnose") visible = syncReportLine(visible, "病性辨证",
      visibleNatureItemList(parsed.pathogenesis?.natureDifferentiation?.items),
      visibleNatureItemList(projected.pathogenesis?.natureDifferentiation?.items));
    return `${visible}${START_MARKER}\n${JSON.stringify(projected, null, 2)}\n${content.slice(end)}`;
  } catch {
    return content;
  }

  });
}

/**
 * 开方阶段读回辨证结果时，把病历里已记录的当前表现补回西医支持事实（只在本次请求的内存里）。
 *
 * 交付面不再带症状依据，但开方阶段有三处核对要用它：随证加减的触发症状必须能回溯到「已记录的当前表现」。
 * 这些支持事实本来就是病历原句的逐字摘录，所以直接从病历的现病史取同一类内容（肯定极性的分句），
 * 不改变任何判定口径；交付前会再次清空。回传的辨证结果自带支持事实时原样不动。
 */
export function restoreDiagnoseSupportingFacts<T>(prior: T, affirmedRecordClauses: readonly string[]): T {
  const object = record(prior);
  const primary = record(record(object?.westernDiagnosis)?.primary);
  if (!object || object.stage !== "diagnose" || !primary) return prior;
  const existing = Array.isArray(primary.supportingFacts) ? primary.supportingFacts.filter((item) => typeof item === "string" && item.trim()) : [];
  // 交付面放在症状依据栏里的那一句诊断依据不是病历事实，照旧按病历补回（10.26）。
  if (existing.length > 0 && !isDeliveredWesternBasisOnly(existing, record(object.westernDiagnosis))) return prior;
  const facts = [...new Set(affirmedRecordClauses.map((item) => item.trim()).filter((item) => item.length >= 2 && item.length <= 600))].slice(0, 12);
  if (facts.length === 0) return prior;
  const restored = structuredClone(object);
  (record(record(restored.westernDiagnosis)!.primary)!).supportingFacts = facts;
  return restored as T;
}

/** r48: whole care sentences are checked against recorded drug identities and existing instructions. */
function rxTextCareInvariants(reasoning: Json, options?: DeliveredSurfaceOptions): void {
  const care = record(reasoning.nonPharma);
  if (!care) return;
  let lines = Array.isArray(care.precautions) ? care.precautions.filter((line): line is string => typeof line === "string") : [];
  const chart = options?.recordText || "";
  const drugs = recordedMedicationMentions(chart).names;
  const selfNames = selfTakenMedicationMentions(chart);
  const hasCurrentDrug = (term: string) => (drugs.some((name) => name.includes(term)) ||
    (selfNames.some((name) => name.includes(term)) && chart.split(/[。；;\n]/u).some((sentence) => sentence.includes(term) && new RegExp(rxtextPolicy.numericContinuedMedicationPattern, "u").test(sentence)))) &&
    !medicationStoppedOrOnlyPast(chart, term) && !medicationNotTaken(chart, term);
  const herbs = records(records(record(reasoning.formula)?.candidates)[0]?.herbs);
  const bloodMoving = herbs.some((herb) => getTcmHerbFunctionCategories(String(herb.name || "")).some((category) => category.includes("活血")));
  if (bloodMoving && rxtextPolicy.bloodMovingSelfMedicationNames.some(hasCurrentDrug) && !lines.includes(rxtextPolicy.bloodMovingAdvice)) lines.push(rxtextPolicy.bloodMovingAdvice);
  if (rxtextPolicy.unidentifiedWeightLossMedicines.some((drug) => hasCurrentDrug(drug) && chart.split(/[。；;\n]/u).some((sentence) => sentence.includes(drug) && rxtextPolicy.unknownOriginTerms.some((term) => sentence.includes(term)))) && !lines.includes(rxtextPolicy.selfMedicationAdvice)) lines.push(rxtextPolicy.selfMedicationAdvice);
  // An old truncated allergy quotation is never a second warning beside the named, actionable one.
  const quotedAllergy = "病历记录有药物过敏（";
  if (lines.some((line) => !line.startsWith(quotedAllergy) && /(?:勿|不要|避免|禁用)[^。]*同类药/u.test(line))) lines = lines.filter((line) => !line.startsWith(quotedAllergy));
  care.precautions = lines;
  const forbidden = avoidedFoods(lines.flatMap((line) => line.split(/[，,。；;]/u)).filter((clause) => /避免|禁食|忌食|勿食/u.test(clause)));
  if (rewriteAllowed("ds.dietDedupe") && forbidden.length && typeof care.diet === "string") care.diet = withoutTimingClauses(care.diet,
    (clause) => /少食|少吃|少喝/u.test(clause) && forbidden.some((food) => clause.includes(food)));
}
