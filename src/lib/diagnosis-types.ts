// src/lib/diagnosis-types.ts
import { displayRewriteAllowed as rewriteAllowed } from "./pipeline-mode";
import * as z from "zod/mini";
import en from "zod/v4/locales/en.js";
import { isSupportedIcd10PayerCode } from "./icd10-code";
import { EVIDENCE_LEVELS, type EvidenceLevelValue } from "./cdss-vocab";
import { resolveLineageCode } from "./tcm-lineage-codes";
import { ageZeroDisposition } from "./age-zero-plausibility";
import type { ClinicalFacts } from "./clinical-facts";
import { readClinicalFactsShape, type ClinicalFactsReader } from "./clinical-facts-shape";
import { parseTcmTreatmentCapabilities, TCM_TREATMENT_PROJECT_CODES, type TcmTreatmentProjectCode } from "./tcm-treatment-display-index";
import { normalizeEmergencyClearanceAttestations, type EmergencyClearanceFindingAttestation } from "./emergency-clearance-contract";
import { parseCustomerId } from "./customer-id";
import { RECORD_SYMPTOM_KEY_SLOTS, answeredFollowupTonguePulse, combinedTonguePulseFields, followupConversationView, stripFollowupSkipMessages } from "./followup-conversation";

// Mini 缺省只返回 Invalid input。保留原版的字段错误信息，避免取决于模块加载顺序。
if (!z.config().localeError) z.config(en());

export type Phase =
  | "idle"
  | "collect"
  | "question"
  | "diagnose"
  | "prescribe"
  | "assess"
  | "done"
  | "error";

export interface Completeness {
  level: "A" | "B" | "C";
  redFlag: number;       // 0-1
  infoGain: number;      // 0-1
  managementImpact: number; // 0-1
  answerability: number; // 0-1
}

export interface HisRecordSnapshot {
  schemaVersion: "tcm-cdss-his-v1";
  source: "tcm-cdss-his";
  caseId: string;
  updatedAt: string;
  tongueImageUploaded: boolean;
  fields: {
    patientName?: string;
    sex?: string;
    age?: string;
    zhushu?: string;
    xianbingshi?: string;
    jiwangshi?: string;
    guomin?: string;
    yongyaoshi?: string;
    vitalsT?: string;
    vitalsP?: string;
    vitalsR?: string;
    vitalsBP?: string;
    vitalsDetail?: string;
    tcmFace?: string;
    tcmPulse?: string;
    tcmTongue?: string;
    tcmDetail?: string;
    tcmLineagePreference?: string;
    clinicTreatmentCapabilities?: string;
    fuzhuJiancha?: string;
    extraText?: string;
  };
  rawText: string;
}

export interface SafetyGate {
  status: "ready" | "needs_information" | "red_flag";
  allowDiagnosis: boolean;
  allowDosePrescription: boolean;
  /**
   * 候选方药的剂量呈现模式（2026-08-25，接口语义统一）。allowDosePrescription=false 不等于
   * "不得出现任何数值"：limited_dose 表示候选按参考区间呈现、须医师复核后方可执行；
   * non_dose_only/blocked 才是不出剂量。消费者据本字段而不是 allowDosePrescription 字面判断。
   */
  candidateMode?: "full_dose" | "limited_dose" | "non_dose_only" | "blocked";
  action:
    | "proceed"
    | "complete_before_prescription"
    | "refer_or_emergency";
  missingItems: string[];
  missingItemCodes?: SafetyMissingItemCode[];
  redFlags: string[];
  redFlagFindings?: Array<{
    ruleId: string;
    severity: "emergency";
    sourceQuote: string;
    ruleExplanation: string;
    message: string;
  }>;
  advisories?: string[];
  semanticTriage?: {
    level: "emergency_review" | "priority_review";
    findings: string[];
    evidence?: Array<{
      category: string;
      sourceQuote: string;
      escalationRationale?: string;
      evidenceQuotes: string[];
    }>;
  };
  reasons: string[];
}

export type SafetyMissingItemCode =
  | "chief_complaint"
  | "age_invalid"
  | "age_conflict"
  | "sex_unknown"
  | "allergy_unknown"
  | "allergy_details"
  | "medication_unknown"
  | "medication_details"
  | "blood_pressure_invalid"
  | "vitals_invalid"
  | "vitals_source_conflict"
  | "semantic_screen_unavailable"
  | "priority_evaluation_required"
  | "high_risk_missing_vitals"
  | "tongue_unknown"
  | "pulse_unknown"
  | "pediatric_weight_unknown"
  | "pediatric_age_unknown"
  | "pediatric_dose_rules_unavailable"
  | "pregnancy_unknown"
  | "lactation_unknown"
  | "conception_unknown"
  | "behavioral_crisis_screening"
  | "osa_screening"
  | "thyroid_screening";

export type StructuredFollowupTimelineItem = {
  time: string;
  action: string;
  indicators: string[];
  triggers: string[];
};

export type ClinicalCitation = {
  evidenceId: string;
  citation: string;
  url?: string;
  doi?: string;
  pmid?: string;
  sourceType: "standard" | "guideline" | "consensus" | "literature";
};

export interface CaseState {
  id: string;
  customerId?: string;
  phase: Phase;

  // M01 四诊信息
  patient: {
    name?: string;
    sex?: string;
    age?: number;
    occupation?: string;
  };
  chiefComplaint: string;
  symptoms: Record<string, unknown>;
  tongue?: string;
  pulse?: string;
  faceNote?: string;
  tongueImageDesc?: string;   // GLM vision 舌象图像分析结果
  tongueDx?: TongueDiagnosisResult;
  faceCapture?: FaceCaptureResult;
  vitals?: Record<string, unknown>;
  /** 服务端读输入时的诊断（只由服务端写，调用方传不进来）：如生命体征字段传来的不是数值（.NET 序列化残留）且未能从同一病例补回。 */
  inputDiagnostics?: { unreadableVitals?: string[]; ageZero?: "disregarded" | "unconfirmed" };
  pastHistory?: string;
  medicationHistory?: string;
  allergyHistory?: string;
  tcmLineagePreference?: string;
  /**
   * 饮片味数偏好（2026-08-05，甲方接口需求）。
   *
   * 甲方原话把边界写得很清楚：「味数控制只是建议，如诊疗必须也不能裁剪，如经方不能裁剪、
   * 必须加药味不能裁剪」。所以它是**软偏好**，写进 prompt 供组方时参考，绝不参与任何
   * 确定性裁剪：经典方基准组成、绑定病机节点的药味、安全所需的佐制药，一味都不因它删减。
   * 违背偏好时在 M04 输出里说明原因，而不是牺牲方剂完整性去凑数字。
   */
  herbCountPreference?: "within_10" | "between_10_15" | "at_least_15";
  clinicTreatmentCapabilities?: string[];
  clinicTreatmentCapabilitiesRestricted?: boolean;
  hisRecord?: HisRecordSnapshot;
  safetyGate?: SafetyGate;
  // 结构化事实(加法兜底)。semanticStatus/resultSource 明确区分已检查、新抽取、缓存命中与不可用；
  // 安全门可据此允许 M03 继续，但不得把 semantic unavailable 静默视为可生成剂量处方。
  clinicalFacts?: ClinicalFacts;
  // 医生对“本次就诊目标不明确”语义预检结论的显式确认。通过 sourceFingerprint 绑定当前病历版本：
  // 病历文本变化后指纹改变，确认自动失效，需对最新语义预检结论重新确认。
  encounterScopeConfirmation?: { sourceFingerprint: string; confirmedAt: string };
  // 医生完成现场急症排查后的显式留痕。它只对当前红旗事实指纹有效：
  // 病历中的红旗证据发生变化后自动失效，不能作为全局关闭急症规则的开关。
  emergencyClearance?: {
    redFlagFingerprint: string;
    confirmedAt: string;
    assessmentSummary: string;
    /**
     * 逐条红旗的处置留痕。**没有它就不解除**——见 emergency-clearance-contract.ts：
     * 这一处的判据此前只有 assessmentSummary 的字数，一句废话即可清空全部确定性红旗。
     */
    findings: EmergencyClearanceFindingAttestation[];
    contractSignature: string;
  };
  // 医生导出前对当前风险分级的确认记录。L4/red-flag 只允许 non_dose_risk_report，
  // 该记录不能改变处方权限、审方结论或安全门状态。
  warningAcknowledgement?: {
    warningLevel: "L2" | "L3" | "L4";
    acknowledgedAt: string;
    reportFingerprint: string;
    reason?: string;
    exportMode: "full_advisory_report" | "non_dose_risk_report";
  };

  // M02 充分度
  completeness: Completeness;
  questionRounds: number;
  maxQuestionRounds: number;
  questionOutcome?: "answered" | "skipped" | "not_needed";
  // 医生显式“跳过追问、按现有信息继续”后置 true：绕过辨证充分度门（安全门/红旗/剂量门仍把关）。
  skipDifferentiationGate?: boolean;

  // 对话历史（最多 10 条）
  conversation: { role: "user" | "assistant"; content: string }[];
  /** 服务端内部，从对话重建，不接受传入，不对外承诺。 */
  unconfirmedFollowupQuestions?: string[];
  /**
   * 服务端写入、只给追问接口用（第一〇八轮）：同一病例此前已发出的题干比较形，与病历是否与当时相同。
   * 归一不接受调用方传入；只在追问路由出现，进追问阶段的结果复用指纹（问过之后同一份病历不再回放第一次的题）。
   */
  priorFollowupQuestions?: { stems: string[]; recordUnchanged: boolean; answeredBefore?: true };

  // M03-M05 结果
  diagnosis?: string;
  prescription?: string;
  riskAssessment?: string;
  followupTimeline?: StructuredFollowupTimelineItem[];
  // Display-only snapshot retained while a newer run is in progress or has failed. It must never
  // participate in model context, safety decisions, prescription audit, report export, or HIS write-back.
  previousResult?: {
    diagnosis?: string;
    prescription?: string;
    riskAssessment?: string;
    capturedAt: string;
  };
  auditAdvisory?: {
    available: boolean;
    reason?: "no_prescription_items" | "service_unavailable";
    /**
     * 审方作为独立接口单独交付时,CDSS 不呈现三方审方内容。此时 available=false 表达的是
     * 「本产品面没有审方结论」,**不是**「审方服务出了问题」——两者对医生的含义完全相反,
     * 不区分就会在每一例上报「审方服务暂不可用」。
     */
    presentationDisabled?: boolean;
  };
  reasoningDiagnose?: ClinicalReasoningResultV2;
  reasoningPrescribe?: ClinicalReasoningResultV2;
  reasoningV2?: ClinicalReasoningResultV2;
  prescriptionRevision?: {
    source: "herb_workbench";
    candidateIndex: number;
    herbHash: string;
    auditedAt: string;
    auditResult: "PASS" | "REMIND" | "MANUAL_REVIEW" | "BLOCK" | "NOT_SUBMITTED";
    /** Absent only for an explicitly skipped external audit; never an implicit low-risk result. */
    highestRiskLevel?: "INFO" | "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
    auditAvailable?: boolean;
    degraded?: boolean;
    degradeReason?: string;
    needManualReview?: boolean;
    auditReason?: string;
    auditId?: string;
    traceId?: string;
    /** 服务端对精确候选版本、病例、就诊与租户签发的工作台审方凭据。 */
    attestationVersion?: "tcm-cdss-workbench-revision-v1";
    attestation?: string;
  };
  safetyLocked?: boolean;

  // 错误追踪
  lastError?: { phase: Phase; message: string };
}

export type EvidenceLevel = EvidenceLevelValue;

export interface EvidenceRef {
  evidenceLevel: EvidenceLevel;
  source: string;
  confidence?: "高" | "中" | "低";
}

export type ClinicalResolution = "resolved" | "bounded" | "unresolved";

export type ClinicalReviewAttestation = {
  status: "accepted" | "unavailable";
  /**
   * Raw independent-review decision. `status=accepted` is the release attestation after the
   * deterministic safety layer has arbitrated an allowlisted quality-only `repair` opinion; this
   * field prevents that arbitration from being misrepresented as reviewer agreement.
   */
  reviewDecision?: "accepted" | "repair";
  reviewIssueCode?: string;
  /**
   * 复核不可用的**原因码**。与 independentFromGenerator 曾经的毛病一模一样：
   * diagnosis-api 的 ClinicalReviewExecutionMeta.reason 一直算着这一位（not_configured /
   * deadline / invalid_contract / http_error / transport_error），但 clinicalReviewAttestation()
   * 只取 status 就返回，**算出来即丢弃**。
   *
   * 后果在 TCMEval-SDT 194 例实测里显形：18 例 status=unavailable（均分 13.48%，
   * accepted 组 20.34%），attestation 里只有 status 与 reviewedPayloadHash，
   * 无法区分这 18 例是超时、HTTP 错、契约不合法还是压根没配置——
   * 「必须列为生产降级项」这句话没有原因码就无从下手，重试策略也无从设计。
   *
   * accepted 时不写本字段（原因码只描述不可用）。
   */
  /**
   * 不可用原因码。`not_attempted_no_valid_draft` 与其余五个不是一回事：
   * 前者是**复核压根没启动**——生成方的结构化合同修复耗尽后始终不合法，没有东西可供复核；
   * 后五个都是复核**尝试过并失败**。把两者都标成 unavailable 而不区分，会让重试与
   * 跨提供方兜底对着前者空转（重试一百次也没用，要修的是合同校验）。
   *
   * 注意不能沿用 invalid_contract：那个码在复核语境里指**复核方**返回的合同不合法，
   * 与本码所指的**生成方**合同不合法是两件事，共用一个词又是一次混淆。
   */
  unavailableReason?: "not_configured" | "deadline" | "invalid_contract" | "http_error" | "transport_error"
    | "not_attempted_no_valid_draft" | "not_attempted_upstream_down"
    | "accepted_but_draft_rejected_downstream";
  /** 本次复核实际用掉的毫秒数与尝试次数，用于把「超时」与「上游报错」分开定位。 */
  attemptCount?: number;
  durationMs?: number;
  provider?: string;
  model?: string;
  source?: "preferred" | "cross_model_fallback";
  /**
   * 这次复核是否真的换了模型身份（甲方 2026-08-10 ⑨）。
   *
   * diagnosis-api 一直算着这一位，却**算出来即丢弃**：只进了 /api/model-health 的拓扑遥测，
   * 呈现层无人读，而医生可见措辞一律无条件写「独立复核」。默认全 V4-Flash 部署下它是 false
   *（同一模型的第二次无对话状态请求）。写进签名 attestation 之后，三个出口读同一份，
   * 措辞由 clinical-review-independence 的唯一谓词决定。
   */
  independentFromGenerator?: boolean;
  reviewedPayloadHash?: string;
  /**
   * Signed transport provenance for a bounded initial-generation fallback. This records no patient
   * content: it proves which approved model produced the reviewed payload and why the primary
   * connection was abandoned, without confusing transport recovery with a clinical repair round.
   */
  generationFallback?: {
    reason: "connect_timeout" | "retryable_http" | "transport_error";
    fromModel: string;
    toModel: string;
    attempt: 2;
  };
  /**
   * 受理裁决范围（2026-08-03 复盘的根源级工程）：受理时把「豁免了哪些质量码、带了哪些
   * 批注码」一并写进 attestation。attestation 位于合同签名域内（HMAC 只排除 contractSignature
   * 本身），下游各层（M04 路由终审、HIS 写回）在载荷哈希匹配时**读取**这份签名过的裁决,
   * 不再各自用不同口径重判一遍——"这里受理、那里重判"的分叉从入口上消失。
   * 缺省（旧快照/未受理路径）时下游回退既有重算路径,fail-closed 语义不变。
   * 安全边界：安全层码(T1)永远不允许进入 waivedIssueCodes——写入侧由受理策略保证,
   * 读取侧仍对全量码重跑安全谓词兜底。
   */
  acceptanceScope?: {
    waivedIssueCodes: string[];
    qualityAnnotationCodes: string[];
  };
};

export type ControlledTerminologyMappingTrace = {
  namespace: "tcm_syndrome" | "tcm_location" | "tcm_nature" | "tcm_treatment_principle" |
    "tcm_formula" | "medicine_clinical_concept" | "icd10";
  fieldPath: string;
  originalText: string;
  candidateId: string;
  canonical: string;
  resolvedBy: "deepseek_closed_set";
  status: "suggested" | "clinician_confirmed";
  confidence: number;
  model: string;
  consensus?: true;
  cache: "hit" | "miss";
};

export interface ClinicalReasoningResultV2 {
  schemaVersion: "tcm-cdss-reasoning-v2";
  stage: "diagnose" | "prescribe";
  // 只登记当前在用的版本号（历史版本不保留）。M04 升到 v2 是因为 nonPharma 的 monitoring 三元组
  // 已换成自由文本 precautions，签名载荷字段集随之变化；在途快照会因版本不匹配确定性失效并
  // fail-closed 转人工复核，而不是表现为难以解释的 HMAC 不符。
  contractSignatureVersion?: "tcm-cdss-m03-signature-v5" | "tcm-cdss-m04-signature-v3";
  contractSignature?: string;
  clinicalReview?: ClinicalReviewAttestation;
  terminologyMappings?: ControlledTerminologyMappingTrace[];
  completeness?: Completeness;
  overview: {
    tcmDiseaseName?: string;
    primarySyndrome: string;
    primarySyndromeResolution: ClinicalResolution;
    primarySyndromeBasis: string[];
    primarySyndromeResolutionReason?: string;
    // 需求3：诊断分三段——西医诊断（含 ICD-10 关联）、中医辨病、中医辨证候，各自给出推理过程。
    // 辨病与辨证是两个不同的判断：辨病回答「这组表现属于哪个中医病名范畴」（病名归属，看主症
    // 特征与病程形态），辨证回答「当前是该病的哪一证型」（证候归属，看四诊合参与病机）。
    // 它们此前共用 tcmDiagnosticRationale 一个字段，结果是病名归属的理由被证型推理挤掉——
    // 医生看到「不寐」却读不到为什么把这组表现归入不寐而不是郁病或心悸。
    // tcmDiagnosticRationale 保留承担**辨证**（它现有的 restatement 契约检查正是为辨证写的），
    // 辨病另起 tcmDiseaseRationale。
    tcmDiseaseRationale?: string;
    tcmDiagnosticRationale?: string;
    tcmDiseaseReferences?: ClinicalCitation[];
    tcmSyndromeReferences?: ClinicalCitation[];
    tcmDifferentials?: Array<{
      syndrome: string;
      reason: string;
      distinguishingPoints: string;
      nextCheck: string | null;
      /** 该证候的典型表现（参考知识，非本例断言）。 */
      typicalManifestation?: string;
    }>;
    /** 病名级鉴别（与相邻中医病名区分；证型鉴别见 tcmDifferentials）。 */
    tcmDiseaseDifferentials?: Array<{
      diseaseName: string;
      reason: string;
      distinguishingPoints: string;
      nextCheck: string | null;
      /**
       * 该病名的典型表现。zod schema（TcmDiseaseDifferentialSchema）一直有这个字段，
       * **类型里漏了**——于是消费侧（客户端鉴别卡）拿不到它，只有服务端 Markdown 一个出口在印。
       * 类型与 schema 分叉正是「同一判据两处各写各的」的另一种形态。
       */
      typicalManifestation?: string;
    }>;
    secondarySyndromes?: string[];
    overallPathogenesis: string;
    overallTherapy: string;
    recommendedFormulaDirection: string;
    recommendedFormulaNames?: string[];
    formulaSelectionMode?: "single" | "combined" | "alternatives" | "self_devised" | "none";
    deferredFormulaSelection?: {
      direction: string;
      names: string[];
      mode: "single" | "combined" | "alternatives";
      /**
       * ★ 这份取值集合必须与 tcm-formula-indications.ts 写入端**逐字一致**。
       * 2026-08-13 甲方 P0 追查发现二者早已分叉：代码写 `system_retrieved_governed_lock` 与
       * `governed_syndrome_relation_unverified`，而枚举只收另外两个值，于是归一时
       * `.catch(undefined)` 把**整条 deferredFormulaSelection 静默丢弃**——
       * 2026-08 那轮「作废不等于抹掉」的留痕从未到达任何一个出口（医生页/Markdown/HIS 全取不到），
       * 而内部指标按载荷统计，所以长期无人察觉。这是本仓库记录在案的「zod schema 与类型分叉」形状。
       * test:governed-formula-lock 现从写入端源码抽取取值逐个真跑 schema，改一边就红。
       *
       * semantic_mapping_pending_clinician_confirmation: 模型选了方名但证候映射待医生确认。
       * system_retrieved_pending_clinician_selection: 服务端二次检索到的参考方（历史取值，保留兼容）。
       * system_retrieved_governed_lock: 模型未给方名时服务端按已签名证候反查受控目录**锁定**首选，
       *   候选全表写入本字段留痕，医生可改选。
       * governed_syndrome_relation_unverified: 模型给了方名但未过正向充分性核验，方名被撤销；
       *   原选择写入本字段留痕（撤销不放宽，仍走自拟方）。
       */
      reason:
        | "semantic_mapping_pending_clinician_confirmation"
        | "system_retrieved_pending_clinician_selection"
        | "system_retrieved_governed_lock"
        | "governed_syndrome_relation_unverified";
    };
    evidence: EvidenceRef;
  };
  westernDiagnosis: {
    primary: {
      name: string;
      coding?: {
        system: "ICD-10";
        code: string;
        display: string;
        source: string;
      };
      status: "考虑" | "需排除" | "证据有限";
      confidence: "高" | "中" | "低";
      supportingFacts: string[];
      clinicalRationale?: string;
      limitations: string[];
      suggestedChecks: string[];
      /**
       * 指南/文献依据。**服务端按 evidenceId 反查本轮真检索到的条目后写入**，
       * 模型只提交 {evidenceId, appliesTo}（见 cdss-evidence-context 的
       * resolveGovernedGuidelineReferences）。题名/机构/年份/URL 一律来自条目字段，
       * 模型无法引入任何新字符串；取不到就没有这个字段，绝不回落到自撰题名。
       */
      guidelineReferences?: Array<{
        evidenceId: string;
        citation: string;
        url?: string;
        appliesTo?: string;
      }>;
      evidence: EvidenceRef;
    };
    differentials: Array<{
      name: string;
      reason: string;
      distinguishingPoints?: string;
      nextCheck: string | null;
      guidelineReferences?: ClinicalCitation[];
    }>;
  };
  pathogenesis: {
    summary: string;
    locationDifferentiation: {
      items: string[];
      details?: Array<{ location: string; basis: string }>;
      resolution: ClinicalResolution;
      resolutionReason?: string;
      evidence: EvidenceRef;
    };
    natureDifferentiation: {
      items: string[];
      rootDeficiency?: string[];
      branchExcess?: string[];
      basis?: string;
      resolution: ClinicalResolution;
      resolutionReason?: string;
      evidence: EvidenceRef;
    };
    symptomClusters?: Array<{
      symptoms: string[];
      mechanism: string;
    }>;
    caseRelationship?: {
      rootPattern: string;
      mainManifestation: string;
      relationship: string;
    };
    chain: Array<{
      nodeId?: string;
      patientFact: string;
      syndromeEvidence: string;
      pathogenesis: string;
      therapyDirection: string;
      pathogenesisType?: "始动" | "传变" | "兼夹" | "因果";
      biaoBen?: "本" | "标" | "标本兼夹";
      evidence: EvidenceRef;
    }>;
    uncertainties: Array<{ item: string; reason: string; affects: string }>;
  };
  therapy: {
    overallPrinciple: string;
    overallMethod?: string;
    subTherapies: Array<{
      therapy: string;
      targetPathogenesis: string;
      priority: "主要" | "次要";
      evidence: EvidenceRef;
    }>;
  };
  formula: null | {
    candidates: Array<{
      name: string;
      formulaNames?: string[];
      positioning: "首选" | "备选" | "仅学术思路";
      constructionType?: "single_base" | "combined" | "self_devised" | "single_herb";
      modificationStatus?: "canonical" | "modified";
      identityDeclassified?: boolean;
      identityDeclassificationReason?: "classic_composition_unverified_after_repair" | "opposing_direction_pruned";
      /** 剥名前 M03 锁定的方名。剥名时必须让医生看到系统原本想开什么，否则两页互相矛盾。 */
      declassifiedFromFormulaNames?: string[];
      baseFormulas?: Array<{
        name: string;
        source: string;
        matchedIngredientCount: number;
        totalIngredientCount?: number;
        minimumPreservedIngredientCount?: number;
        matchedRequiredIngredientCount?: number;
        requiredIngredientCount?: number;
        verificationStatus?: "verified_individually";
      }>;
      discriminationPath?: Array<{
        againstFormula: string;
        question: string;
        status: "confirmed" | "absent" | "unknown";
        sourceRef: string;
      }>;
      classicEvidence?: Array<{
        evidenceId: string;
        citation: string;
        anchorLevel: "tiaowen" | "chapter_paragraph" | "page_paragraph";
        clauseNumber?: number;
        excerpt: string;
        tier: "canon" | "common" | "experience" | "book";
      }>;
      compositionLogic?: Array<{
        formulaName: string;
        summary: string;
        tier: "common" | "experience";
        sourceRefs: string[];
      }>;
      textualModifications?: Array<{
        ruleId: string;
        baseFormula: string;
        matchedTriggers: string[];
        resultingFormula?: string;
        addHerbs: string[];
        removeHerbs: string[];
        sourceEvidenceId: string;
        sourceCitation: string;
        evidenceAnchorLevel: "tiaowen" | "chapter_paragraph" | "page_paragraph";
        tier: "canon" | "common" | "experience" | "book";
        requiresClinicianReview: true;
      }>;
      formulaSource: EvidenceRef;
      therapyMatch: string;
      applicable: string;
      notApplicable: string;
      herbs: Array<{
        name: string;
        processing: string | null;
        dose: string | null;
        role: "君" | "臣" | "佐" | "使";
        prescriptionRole: string;
        targetKind?: "pathogenesis_node" | "formula_structure";
        targetRef?: string;
        structureRole?: "middle_jiao_support" | "harmonize" | "guide" | "temper" | null;
        targetPathogenesis: string;
        function: string;
        isToxic?: boolean;
        decoctionRequirement?: string;
        verificationTier?: "verified" | "unverified_dose" | "identity_pending" | "toxic_regulated";
        doseSource?: "governed_boundary" | "classical_source" | "none";
        verificationReasons?: string[];
        evidence: EvidenceRef;
      }>;
      formulaAnalysis: string;
      decoction: {
        doseCount: string | null;
        method: string;
        course: string;
        followUpNode: string;
        dosesPerDay: number;
        administrationTimesPerDay: number;
        soakMinutes?: number;
        decoctionTimes?: number;
        firstDecoctionMinutes?: number;
        secondDecoctionMinutes?: number;
        targetVolumeMl?: number;
        administration?: string;
        followUpAfterDoses?: number;
        followUpAfterDays?: number;
      };
    }>;
    patentAndWestern: Array<{
      type: "西药" | "中成药";
      name: string;
      specification: string | null;
      evidenceId?: string;
      evidenceFingerprint?: string;
      recommendationMode?: "candidate_review" | "discussion_only";
      singleDose?: string;
      frequency?: string;
      route?: string;
      administrationTiming?: string;
      usageBoundary: string;
      course?: string;
      positioning: "联合治疗" | "替代方案" | "短期对症" | "需医生评估";
      correspondingProblem: string;
      evidence: EvidenceRef;
      relationship: string;
      riskNote: string;
    }> | null;
    medicineCandidateStatus?: {
      status: "available" | "no_evidence_match";
      reason: string;
    };
    modifications: Array<{
      trigger: string;
      triggerSource?: {
        kind: "primary_syndrome_basis" | "pathogenesis_patient_fact" | "western_supporting_fact";
        sourceRef: string;
        sourceQuote: string;
      };
      targetPathogenesis: string;
      /** 受控动作。新结果只允许「加 / 减 / 调整」；旧快照的「加茯苓」由消费侧只读兼容。 */
      action: string;
      /** 被加、减或调整的规范药味名。2026-08-28 起与 action 分字段输出。 */
      herbName?: string;
      doseOrHandling: string | null;
      reason: string;
      riskNote: string;
      /**
       * 可替换药味说明（2026-08-05，甲方接口需求「随证加减建议——可增加：可替换药味的说明」）。
       *
       * 场景是真实的：该加的药缺货、过敏、或属特殊人群禁用时，医生需要一个同向替代。
       * 因此每条替代都必须自带**替代理由与差异**——只给一个名字等于让医生自己去查，
       * 而「替代品与原药的差异在哪」正是临床上最容易出事的地方。
       * 替代药同样受全部安全边界约束：剂量上限、十八反十九畏、特殊人群规则一条不减。
       */
      substitutions?: Array<{
        replaces: string;
        substitute: string;
        rationale: string;
        differenceNote: string;
      }>;
      evidence: EvidenceRef;
    }>;
    modificationReview?: {
      submittedCount: number;
      retainedCount: number;
      droppedCount: number;
      droppedReason: string | null;
      droppedReasons: Array<{ code: string; count: number; message: string }>;
    };
  };
  nonPharma: null | {
    diet: string;
    lifestyle: string;
    emotion: string;
    /** 运动保健（2026-09-28 起单列；此前运动写在 lifestyle 里）。 */
    exercise?: string | null;
    acupointCare: string | null;
    tcmTreatments: Array<{
      projectCode: TcmTreatmentProjectCode;
      projectName: string;
      availability: "clinic_available" | "referral_only";
      riskLevel: "low" | "moderate" | "specialist";
      recommendationMode: "clinician_assessment" | "referral_assessment" | "specialist_assessment_only";
      targetRef: string;
      targetPathogenesis: string;
      assessmentPositioning?: string;
      protocolStatus:
        | "governed_patient_specific_plan"
        // 命中该病种标准取穴模板，但本例证型未匹配到受治理的证型加减 ⇒ 尚未按证型加减。
        // 新增第三态的理由见 tcm-treatment-projects.ts 的 syndromeRefinements 注释：
        // 此前四组八例（风寒/风热、心脾两虚/肝火扰心、湿热中阻/脾胃虚寒、寒湿/湿热）
        // 穴位逐字相同，却八次都标 governed_patient_specific_plan。
        | "governed_class_template_not_syndrome_tailored"
        | "assessment_only_no_patient_specific_protocol";
      /**
       * protocolStatus 的**非破坏性伴生字段**（2026-08-11）。三态的真实值恒在这里；
       * HIS 的 V1 兼容投影会把 protocolStatus 折叠回旧两态，tailoringStatus 不折叠。
       */
      tailoringStatus?: "syndrome_tailored" | "class_template_only" | "assessment_only";
      protocolGap?: string;
      /**
       * 该条证型加减是否已完成中医师终审（2026-08-11）。
       * pending_clinician_review 时服务端**不应用**该条的加穴、protocolStatus 降为病种模板态；
       * 剔除穴仍照常应用（保守方向）。未登记进终审台账的条目一律按 pending 处理。
       */
      adjudicationStatus?: "approved" | "pending_clinician_review";
      /** 命中但因未终审而未予应用的证型加减。不隐藏——医生要知道系统看到了什么、为什么没用。 */
      deferredSyndromeRefinement?: {
        syndromeLabel: string;
        deferredPoints: string[];
        conflictNote: string;
      };
      /**
       * 命中但**尚未中医师签字**的精确证型标准取穴模板（2026-08-11）。
       * 未签字时模板整条不启用、本例保持评估态——但不能因此静默：
       * 医生需要知道系统已经匹配到一条待签字的标准取穴，否则页面上只剩关键词召回的结果，
       * 看起来就像"系统对这个病种什么都没有"。与 deferredSyndromeRefinement 同源处置。
       */
      deferredGovernedTemplate?: {
        templateId: string;
        indicationLabel: string;
        deferredPoints: string[];
        conflictNote: string;
      };
      treatmentContent: string;
      suggestedSitesOrPoints: string[];
      /**
       * 逐穴的来源、权威等级与终审状态（2026-08-11）。
       * 主穴与加减穴来自**不同**来源，拼成一个 protocolSource 字符串等于把这件事抹平：
       * 集成方看不出哪个穴来自哪个来源、什么等级、有没有分歧，也就无法决定展示与采纳等级。
       */
      pointProvenance?: Array<{
        point: string;
        /**
         * conditional_point：既非主穴也非证型加减，而是本例出现某组**当前症状**时才加的穴
         * （中医师 2026-08-11 裁定：风寒咳嗽兼鼻窍/头项症状时加风池）。
         * HIS 的 V1 兼容投影把它折叠回 syndrome_refinement，V2 才开放这个值。
         */
        role: "base_point" | "syndrome_refinement" | "syndrome_removal" | "conditional_point";
        sourceRefs: string[];
        authorityTier: string;
        adjudicationStatus: "approved" | "pending_clinician_review";
        conflictNote: string | null;
      }>;
      /** 本条方案全部来源里的最高权威等级。逐穴等级见 pointProvenance。 */
      sourceAuthorityTier?: string;
      scheduleSuggestion: string;
      techniqueBoundary: string;
      protocolSource: string;
      operatorRequirement: string;
      requiredChecks: string[];
      containsMedication: boolean;
      requiresMedicationAudit: boolean;
      executable: boolean;
      clinicianReviewRequired: true;
    }>;
    // 注意事项（自由文本）。刻意不做 metric/timing/trigger 这类多字段语义分离：
    // 旧的 monitoring 三元组正是 5 个 M04 驳回码（monitoring_N_incomplete / _metric_semantics /
    // _trigger_semantics / _duplicate / _metric_ungrounded）的唯一产地，而这 5 个码在
    // structured-clinical-repair 里从来没有修复引导语，命中后模型只能盲目重采样直到编排
    // 超时把可用处方降级成受限输出。安全权威在 withSafetyGate 与 rxaudit，二者都不读这个字段，
    // 因此把它改成零驳回码的自由文本是净安全收益。「必有内容」由编译层确定性兜底提供。
    precautions: string[];
  };
  lineageAdaptation: null | {
    schemaVersion: "tcm-cdss-reasoning-v2";
    lineageCode: string;
    label: string;
    applicable: "applicable" | "partial" | "not-applicable";
    applicabilityReason: string;
    influencedDecisions: Array<{
      aspect: "辨证视角" | "方源选择" | "组方思路" | "加减风格";
      detail: string;
    }>;
    unaffectedBySafety: string[];
    alternativeDirection?: string;
    safetyDeference: string;
  };
  management?: null | {
    redFlagLoop?: string;
    mustCollect?: string[];
    followupSafetyNet?: string;
  };
}

export interface TongueDiagnosisResult {
  schemaVersion: "tongue-dx-v1";
  quality: { score: number; issues: string[]; needRetake: boolean };
  tongueBody: {
    color: string | null;
    shape: string[];
    posture: string[];
  } | null;
  coating: {
    color: string | null;
    thickness: string | null;
    moisture: string | null;
    greasiness: string | null;
    peeling: string | null;
  } | null;
  sublingualVeins: {
    color: string | null;
    distension: string | null;
    source: "image" | "manual" | null;
  } | null;
  clinicalEvidenceLevel: "supportive" | "reference-only" | "insufficient";
  summaryText: string;
}

export interface FaceCaptureResult {
  schemaVersion: "face-capture-v1";
  quality: { score: number; issues: string[]; needRetake: boolean };
  complexion: string[];
  spirit: string[];
  shape: string[];
  notes: string;
  clinicalEvidenceLevel: "reference-only" | "insufficient";
  updatedAt: string;
}

// 两端共用同一套 Zod 校验。Mini 只引入实际用到的检查器。
const textLimit = (max: number) => z.string().check(z.maxLength(max));
const textRange = (min: number, max: number) => z.string().check(z.minLength(min), z.maxLength(max));

export const CompletenessSchema = z.object({
  level: z.enum(["A", "B", "C"]),
  redFlag: z.number().check(z.gte(0), z.lte(1)),
  infoGain: z.number().check(z.gte(0), z.lte(1)),
  managementImpact: z.number().check(z.gte(0), z.lte(1)),
  answerability: z.number().check(z.gte(0), z.lte(1)),
});

const PhaseSchema = z.enum(["idle", "collect", "question", "diagnose", "prescribe", "assess", "done", "error"]);
const MAX_TEXT_FIELD_CHARS = 6000;
const MAX_RAW_TEXT_CHARS = 12000;
// 阶段正文（diagnosis / prescription / riskAssessment）回传上限。原为 30000：M04 正文连同内嵌的结构化段实测
// 3.5–4.5 万字符，接口调用方按文档「原样回传」后被裁掉，HIS 导出随即判「候选方案生成被截断，不允许写回采纳」
// （2026-10-13 全面回归：经接口走的 97 例里 8 例）。页面在存入前会剥掉结构化段，所以只有接口调用方受影响。
// 整个请求体另有 1MB 上限（readJsonRequest），这里只需高于正文的实际大小。
const MAX_MODEL_OUTPUT_CHARS = 120000;
const MAX_CONVERSATION_ITEMS = 10;
const MAX_CONVERSATION_CHARS = 2000;

// 首次生成、定向修订与接收校验使用同一组值。
export const WESTERN_DIAGNOSIS_STATUSES = ["考虑", "需排除", "证据有限"] as const;
export const CLINICAL_CONFIDENCE_LEVELS = ["高", "中", "低"] as const;

const EvidenceRefSchema = z.object({
  evidenceLevel: z.catch(z.enum(EVIDENCE_LEVELS), "insufficient"),
  source: z.catch(textLimit(800), "内部证据缺口"),
  confidence: z.catch(z.optional(z.pipe(z.transform(normalizeClinicalConfidence), z.enum(CLINICAL_CONFIDENCE_LEVELS))), undefined),
});

const ClinicalCitationSchema = z.object({
  evidenceId: textRange(3, 80),
  citation: textRange(3, 600),
  url: z.catch(z.optional(textLimit(600)), undefined),
  doi: z.catch(z.optional(textLimit(120)), undefined),
  pmid: z.catch(z.optional(textLimit(32)), undefined),
  sourceType: z.enum(["standard", "guideline", "consensus", "literature"]),
});

export function normalizePrescriptionRole(value: unknown): unknown {
  const text = Array.isArray(value) && value.every((item) => typeof item === "string")
    ? value.join("")
    : value;
  if (typeof text !== "string") return value;
  const roleLabel = text.trim().split(/[（(【\[：:_-]/, 1)[0];
  const compact = roleLabel.replace(/[\s、，,/]+/g, "").replaceAll("药", "");
  if (!/^[君臣佐使](?:兼?[君臣佐使])*$/.test(compact)) return value;
  return compact[0];
}

export const PrescriptionRoleSchema = z.pipe(z.transform(normalizePrescriptionRole),
  z.enum(["君", "臣", "佐", "使"]),
);

export function normalizeModelNullableText(value: unknown): unknown {
  if (value == null || value === "") return null;
  if (Array.isArray(value)) {
    const items = value.filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter(Boolean);
    return items.length ? items.join("、") : null;
  }
  return value;
}

export function normalizeWesternDiagnosisStatus(value: unknown): unknown {
  if (typeof value !== "string") return "证据有限";
  const text = value.trim();
  if (/不考虑|不支持|未支持|尚未支持|不能证实|未能证实|无法判断|不能判断/.test(text)) return "证据有限";
  if (/排除|除外|警惕|优先排查/.test(text)) return "需排除";
  if (/考虑|倾向|疑似|可能|初步|支持|符合/.test(text)) return "考虑";
  if (/证据|信息|不确定|待查|待定|未明|不足|有限|无法判断/.test(text)) return "证据有限";
  return "证据有限";
}

export function normalizeClinicalConfidence(value: unknown): unknown {
  if (typeof value !== "string") return "低";
  const text = value.trim();
  if (/不高|较低|偏低|低|有限|不足|待评估|不确定/.test(text)) return "低";
  if (/很高|较高|高度|高/.test(text)) return "高";
  if (/中等|一般|中/.test(text)) return "中";
  return "低";
}

const INSUFFICIENT_EVIDENCE_REF: EvidenceRef = {
  evidenceLevel: "insufficient",
  source: "内部证据缺口",
  confidence: "低",
};

const DEFAULT_OVERVIEW: ClinicalReasoningResultV2["overview"] = {
  tcmDiseaseName: undefined,
  primarySyndrome: "尚未形成稳定证型",
  primarySyndromeResolution: "unresolved",
  primarySyndromeBasis: [],
  primarySyndromeResolutionReason: "病历里没有可以支持证型判断的依据",
  tcmDiseaseRationale: "",
  tcmDiagnosticRationale: "",
  tcmDifferentials: [],
  secondarySyndromes: [],
  overallPathogenesis: "病机链尚未稳定，需结合补充问诊后复核",
  overallTherapy: "暂不锁定剂量级治法",
  recommendedFormulaDirection: "暂不生成剂量级候选方药",
  recommendedFormulaNames: [],
  formulaSelectionMode: "none",
  evidence: INSUFFICIENT_EVIDENCE_REF,
};

const DEFAULT_PATHOGENESIS: ClinicalReasoningResultV2["pathogenesis"] = {
  summary: "病机链尚未稳定，需补充关键四诊与安全边界后复核。",
  locationDifferentiation: { items: [], details: [], resolution: "unresolved", resolutionReason: "病历里没有可以支持病位判断的依据", evidence: INSUFFICIENT_EVIDENCE_REF },
  natureDifferentiation: { items: [], rootDeficiency: [], branchExcess: [], basis: "", resolution: "unresolved", resolutionReason: "病历里没有可以支持病性判断的依据", evidence: INSUFFICIENT_EVIDENCE_REF },
  symptomClusters: [],
  caseRelationship: undefined,
  chain: [],
  uncertainties: [],
};

/**
 * 数组逐条隔离：一条非法只丢那一条，同批合法条目照常出参。
 *
 * 这是本文件里反复付出代价才立住的一条约定。zod 的数组语义是「一条不合法 = 整个数组不合法」，
 * 再叠上块级 `.catch()`，后果不是「少一条」而是**整块变 null / 整块换成工程占位串**，
 * 且因为 `.catch()` 让 safeParse **成功**，`reasoningV2SchemaIssueCode` 一律返回 undefined
 * ——既不产码、不驱动修复轮、也不进任何日志，只能靠线上肉眼发现。同族缺陷已复发 5 次：
 * 最近一次是单条子治法非法连坐整个 therapy，治则被换成「暂不锁定剂量级治法」出厂（f7b55cda）。
 *
 * 与临床事实回补层同一条信条：单条非法不得抹掉同批有效条目。
 * 用法：`z.preprocess(isolateInvalidItems(X), z.array(X).max(N).default([]))`，
 * 预处理与数组元素**必须复用同一个 schema 常量**，否则两处判据会各自漂移。
 *
 * **它只管「单条非法」，不管「条数超限」。** 服务端自产的数组超过 `.max(N)` 时照样整段清空，
 * 那一维要靠生成侧先 slice 到上限 + test:guard-symmetry 的上限一致性断言来兜
 * （实测踩过：逍遥散 8 条 textualModifications、terminologyMappings 生产上限 24 > 契约 20）。
 * 别因为「这一族已经修过一次」就不查长度维度。
 */
function isolateInvalidItems(itemSchema: z.ZodMiniType) {
  return (value: unknown) => (Array.isArray(value)
    ? value.filter((item) => itemSchema.safeParse(item).success)
    : value);
}

/** 单条证型鉴别。提出为具名 schema，供 tcmDifferentials 的逐条隔离复用同一判据。 */
const TcmSyndromeDifferentialSchema = z.object({
  syndrome: textRange(1, 300),
  reason: textRange(2, 1000),
  distinguishingPoints: textRange(2, 1000),
  // 该证候的**典型表现**（甲方 2026-08-10）。医生读鉴别时要先知道「这个证候通常长什么样」，
  // 才看得懂「本例哪一点对不上」。它是**关于证候的参考知识**，不是对本例的断言——
  // 与西医鉴别理由里的疾病特征分句同一性质，因此允许模型写，
  // 但同样不得在其中断言本例的患者事实。
  typicalManifestation: z.catch(z.optional(textLimit(600)), ""),
  nextCheck: z.pipe(z.transform(normalizeModelNullableText), z.nullable(textLimit(600))),
});

/** 单条病名鉴别（甲方 2026-08-03：鉴别诊断要求病名级）。 */
const TcmDiseaseDifferentialSchema = z.object({
  diseaseName: textRange(1, 300),
  reason: textRange(2, 1000),
  distinguishingPoints: textRange(2, 1000),
  /** 该病名的典型表现，口径同 TcmSyndromeDifferentialSchema.typicalManifestation。 */
  typicalManifestation: z.catch(z.optional(textLimit(600)), ""),
  nextCheck: z.pipe(z.transform(normalizeModelNullableText), z.nullable(textLimit(600))),
});

/** 单条西医鉴别诊断。 */
const WesternDifferentialSchema = z.object({
  name: textLimit(600),
  reason: textLimit(1000),
  distinguishingPoints: z.catch(z.optional(textLimit(1000)), ""),
  nextCheck: z.pipe(z.transform(normalizeModelNullableText), z.nullable(textLimit(600))),
  guidelineReferences: z.catch(z.pipe(z.transform(isolateInvalidItems(ClinicalCitationSchema)),
    z.optional(z.array(ClinicalCitationSchema).check(z.maxLength(3))),
  ), []),
});

/** 单条分治法。提出为具名 schema，供 subTherapies 的逐条隔离预处理复用同一判据。 */
const SubTherapySchema = z.object({
  therapy: textLimit(600),
  targetPathogenesis: textLimit(600),
  priority: z.enum(["主要", "次要"]),
  evidence: EvidenceRefSchema,
});

/** 单条受控术语映射痕迹。提出为具名 schema，供 terminologyMappings 的逐条隔离复用同一判据。 */
const ControlledTerminologyMappingSchema = z.object({
  namespace: z.enum([
    "tcm_syndrome",
    "tcm_location",
    "tcm_nature",
    "tcm_treatment_principle",
    "tcm_formula",
    "medicine_clinical_concept",
    "icd10",
  ]),
  fieldPath: textRange(1, 200),
  originalText: textRange(1, 600),
  candidateId: textRange(1, 160),
  canonical: textRange(1, 600),
  resolvedBy: z.literal("deepseek_closed_set"),
  status: z.enum(["suggested", "clinician_confirmed"]),
  confidence: z.number().check(z.gte(0), z.lte(1)),
  model: textRange(1, 160),
  // 单次闭集映射起不再输出；可选只为兼容 2026-09-20 之前签名的载荷。
  consensus: z.optional(z.literal(true)),
  cache: z.enum(["hit", "miss"]),
});

/** 单条可替换药味（服务端受治理推导，模型不参与提名）。 */
const HerbSubstitutionSchema = z.object({
  replaces: textRange(1, 60),
  substitute: textRange(1, 60),
  rationale: textRange(1, 400),
  differenceNote: textRange(1, 400),
});

/** 单条症状群。提出为具名 schema，供 symptomClusters 的逐条隔离复用同一判据。 */
const SymptomClusterSchema = z.object({
  symptoms: z.array(textRange(1, 300)).check(z.minLength(1)).check(z.maxLength(8)),
  mechanism: textRange(2, 1000),
});

/**
 * 单个病机链节点。提出为具名 schema，供 chain 的逐条隔离复用同一判据。
 *
 * 原先单条不是对象就让整个 pathogenesis 落 DEFAULT_PATHOGENESIS，summary、病位、病性、
 * 症状群一起归零。归零本身被 chain_empty（T1 硬拦）接住，方向是 fail-closed；但代价是
 * 一条写歪就把整份病机拆解作废，而不是丢那一条——这正是甲方 3.x 反复看到的「病机没拆」。
 */
const PathogenesisChainNodeSchema = z.object({
  nodeId: z.catch(z.optional(z.string().check(z.regex(/^P\d{1,2}$/))), undefined),
  patientFact: z.catch(textLimit(1200), ""),
  syndromeEvidence: z.catch(textLimit(1200), ""),
  pathogenesis: z.catch(textLimit(1200), ""),
  therapyDirection: z.catch(textLimit(1200), ""),
  pathogenesisType: z.catch(z.optional(z.enum(["始动", "传变", "兼夹", "因果"])), undefined),
  biaoBen: z.catch(z.optional(z.enum(["本", "标", "标本兼夹"])), undefined),
  evidence: z.catch(EvidenceRefSchema, INSUFFICIENT_EVIDENCE_REF),
});

/** 单条病机不确定项。 */
const PathogenesisUncertaintySchema = z.object({
  item: z.catch(textLimit(600), ""),
  reason: z.catch(textLimit(1000), ""),
  affects: z.catch(textLimit(1000), ""),
});

/**
 * 单项中医外治。提出为具名 schema，供 tcmTreatments 的逐条隔离复用同一判据。
 *
 * 这一条是全表连坐面最大的：20 个字段、带 regex 与 min(1)，原先没有自己的 catch，
 * 任一条 projectCode 越枚举 / targetRef 不合 /^P\d{1,2}$/ / 缺 requiredChecks，都会让
 * 整个 nonPharma 落到 `.nullable().catch(null)` —— **一条外治项目写歪，健康调护
 * （diet/lifestyle/emotion/precautions）跟着一起消失**，而这两项都是甲方 8-05 标「高」的模块。
 * 紧邻的 precautions 早就为这个风险加了 `.default([]).catch([])` 双保险并写下了注释，
 * 但危险得多的 tcmTreatments 一直没做同样处理——又一次「一个面修了、另一个没修」。
 */
// 导出供回归按**行为**验证 fail-soft：新增字段写歪不得连坐整条诊疗项目。
export const TcmTreatmentRecommendationSchema = z.object({
  projectCode: z.enum(TCM_TREATMENT_PROJECT_CODES),
  projectName: textRange(1, 120),
  availability: z.enum(["clinic_available", "referral_only"]),
  riskLevel: z.enum(["low", "moderate", "specialist"]),
  recommendationMode: z.enum(["clinician_assessment", "referral_assessment", "specialist_assessment_only"]),
  targetRef: z.string().check(z.regex(/^P\d{1,2}$/)),
  targetPathogenesis: textRange(1, 600),
  assessmentPositioning: z.optional(textRange(1, 800)),
  protocolStatus: z.enum(["governed_patient_specific_plan", "governed_class_template_not_syndrome_tailored", "assessment_only_no_patient_specific_protocol"]),
  // 新增字段一律 fail-soft：写歪一条不能让整条诊疗项目被逐条隔离机制剔掉——
  // 那正是本轮刚修完的「一个空字符串让整条项目消失」（见 tcm-treatment-capabilities 注释）。
  tailoringStatus: z.catch(z.optional(z.enum(["syndrome_tailored", "class_template_only", "assessment_only"])), undefined),
  protocolGap: z.optional(textRange(1, 800)),
  adjudicationStatus: z.catch(z.optional(z.enum(["approved", "pending_clinician_review"])), undefined),
  // 与紧邻的 tailoringStatus / adjudicationStatus 同口径 fail-soft：
  // 这一条写歪不能把整条诊疗项目连坐掉——「一个空字符串让整条项目消失」是本仓库复发过 6 次的形状。
  deferredGovernedTemplate: z.catch(z.optional(z.object({
    templateId: textRange(1, 120),
    indicationLabel: textRange(1, 120),
    deferredPoints: z.array(textRange(1, 60)).check(z.maxLength(24)),
    conflictNote: textRange(1, 800),
  })), undefined),
  deferredSyndromeRefinement: z.catch(z.optional(z.object({
    syndromeLabel: textRange(1, 120),
    deferredPoints: z.array(textRange(1, 200)).check(z.maxLength(12)),
    conflictNote: textRange(1, 800),
  })), undefined),
  pointProvenance: z.catch(z.pipe(z.transform(isolateInvalidItems(z.object({
      point: textRange(1, 200),
      role: z.enum(["base_point", "syndrome_refinement", "syndrome_removal", "conditional_point"]),
      sourceRefs: z.array(textRange(1, 120)).check(z.maxLength(8)),
      authorityTier: textRange(1, 80),
      adjudicationStatus: z.enum(["approved", "pending_clinician_review"]),
      conflictNote: z.nullable(textLimit(800)),
    }))),
    z.optional(z.array(z.object({
      point: textRange(1, 200),
      role: z.enum(["base_point", "syndrome_refinement", "syndrome_removal", "conditional_point"]),
      sourceRefs: z.array(textRange(1, 120)).check(z.maxLength(8)),
      authorityTier: textRange(1, 80),
      adjudicationStatus: z.enum(["approved", "pending_clinician_review"]),
      conflictNote: z.nullable(textLimit(800)),
    })).check(z.maxLength(24))),
  ), undefined),
  sourceAuthorityTier: z.catch(z.optional(textRange(1, 80)), undefined),
  treatmentContent: textRange(1, 1200),
  suggestedSitesOrPoints: z.array(textRange(1, 200)).check(z.maxLength(12)),
  scheduleSuggestion: textLimit(600),
  techniqueBoundary: textRange(1, 1000),
  protocolSource: textRange(1, 1000),
  operatorRequirement: textRange(1, 600),
  requiredChecks: z.array(textRange(1, 600)).check(z.minLength(1)).check(z.maxLength(8)),
  containsMedication: z.catch(z.boolean(), false),
  requiresMedicationAudit: z.catch(z.boolean(), false),
  executable: z.boolean(),
  clinicianReviewRequired: z.literal(true),
});

/** 单条流派影响决策。提出为具名 schema，供 influencedDecisions 的逐条隔离复用同一判据。 */
const LineageInfluencedDecisionSchema = z.object({
  aspect: z.enum(["辨证视角", "方源选择", "组方思路", "加减风格"]),
  detail: textLimit(1000),
});

/**
 * 单条中成药/西药建议。提出为具名 schema，供 patentAndWestern 的逐条隔离复用同一判据。
 *
 * 原先是 `z.array(...).max(8).nullable().catch(null)`：8 条里坏 1 条，另外 7 条一起变 null。
 * 且这一栏不在 enrichReasoning 的服务端无条件回填清单里，没有任何兜底能救；schema 码、
 * 语义合同、修复轮、批注四路全无信号，是全表信噪比最差的一格（甲方 8-05「中成药」整项消失）。
 */
const PatentAndWesternSchema = z.object({
  type: z.enum(["西药", "中成药"]),
  name: textLimit(300),
  specification: z.pipe(z.transform(normalizeModelNullableText), z.nullable(textLimit(300))),
  evidenceId: z.optional(textLimit(80)),
  evidenceFingerprint: z.optional(textLimit(100)),
  recommendationMode: z.optional(z.enum(["candidate_review", "discussion_only"])),
  singleDose: z.optional(textLimit(300)),
  frequency: z.optional(textLimit(300)),
  route: z.optional(textLimit(300)),
  administrationTiming: z.optional(textLimit(300)),
  usageBoundary: textLimit(800),
  course: z.pipe(z.pipe(z.transform(normalizeModelNullableText), z.nullable(textLimit(500))), z.transform((value) => value ?? undefined)),
  positioning: z.enum(["联合治疗", "替代方案", "短期对症", "需医生评估"]),
  correspondingProblem: textLimit(800),
  evidence: z.catch(EvidenceRefSchema, INSUFFICIENT_EVIDENCE_REF),
  relationship: textLimit(800),
  riskNote: textLimit(1000),
});

/**
 * 单张候选方。提出为具名 schema，供 candidates 的逐条隔离复用同一判据。
 *
 * 隔离口径是**只隔离备选**：首选（index 0）非法仍整份拒收。
 * 理由分两头——原先 formula 是全表唯一没有块级 catch 的大块，备选方少一个 dosesPerDay，
 * 连同已完全合格的首选方、辨证、病机、调护一起作废，这与「非剂量/空白页只在真的没东西
 * 可展示时才允许」直接冲突，也是修复轮与编排时限被烧光的主要消耗源；但反过来，若把首选也
 * 一并隔离掉，出参里剩下的第一张就成了原本标注为「备选」的方，等于系统替医生改了首选，
 * 且剂量安全语义会从 fail-closed 滑向 fail-open。所以首选保持原样冒泡拒收（有 schema 码、
 * 驱动修复轮），备选逐条丢弃。
 */
const PrescriptionCandidateSchema = z.object({
  name: textLimit(300),
  formulaNames: z.catch(z.optional(z.array(textLimit(300)).check(z.maxLength(4))), []),
  positioning: z.enum(["首选", "备选", "仅学术思路"]),
  constructionType: z.optional(z.enum(["single_base", "combined", "self_devised", "single_herb"])),
  modificationStatus: z.optional(z.enum(["canonical", "modified"])),
  identityDeclassified: z.catch(z.optional(z.boolean()), undefined),
  identityDeclassificationReason: z.catch(z.optional(z.enum([
    "classic_composition_unverified_after_repair",
    "opposing_direction_pruned",
  ])), undefined),
  declassifiedFromFormulaNames: z.catch(z.optional(z.array(textLimit(120)).check(z.maxLength(4))), undefined),
  baseFormulas: z.optional(z.array(z.object({
    name: z.catch(textLimit(300), ""),
    source: z.catch(textLimit(800), ""),
    matchedIngredientCount: z.catch(z.number().check(z.int(), z.gte(0), z.lte(100)), 0),
    totalIngredientCount: z.optional(z.number().check(z.int(), z.gte(1), z.lte(100))),
    minimumPreservedIngredientCount: z.optional(z.number().check(z.int(), z.gte(1), z.lte(100))),
    matchedRequiredIngredientCount: z.optional(z.number().check(z.int(), z.gte(0), z.lte(100))),
    requiredIngredientCount: z.optional(z.number().check(z.int(), z.gte(0), z.lte(100))),
    verificationStatus: z.optional(z.literal("verified_individually")),
  })).check(z.maxLength(4))),
  discriminationPath: z.catch(z.optional(z.array(z.object({
    againstFormula: textRange(1, 300),
    question: textRange(1, 800),
    status: z.enum(["confirmed", "absent", "unknown"]),
    sourceRef: textRange(1, 500),
  })).check(z.maxLength(6))), []),
  classicEvidence: z.catch(z.optional(z.array(z.object({
    evidenceId: textRange(1, 100),
    citation: textRange(1, 300),
    anchorLevel: z.enum(["tiaowen", "chapter_paragraph", "page_paragraph"]),
    clauseNumber: z.optional(z.number().check(z.int(), z.gte(1), z.lte(500))),
    excerpt: textRange(1, 600),
    tier: z.enum(["canon", "common", "experience"]),
  })).check(z.maxLength(6))), []),
  compositionLogic: z.catch(z.optional(z.array(z.object({
    formulaName: textRange(1, 300),
    summary: textRange(1, 1200),
    tier: z.enum(["common", "experience"]),
    sourceRefs: z.array(textRange(1, 500)).check(z.minLength(1)).check(z.maxLength(6)),
  })).check(z.maxLength(4))), []),
  textualModifications: z.catch(z.optional(z.array(z.object({
    ruleId: textRange(1, 100),
    baseFormula: textRange(1, 300),
    matchedTriggers: z.array(textRange(1, 100)).check(z.minLength(1)).check(z.maxLength(8)),
    resultingFormula: z.optional(textRange(1, 300)),
    addHerbs: z.array(textRange(1, 120)).check(z.maxLength(8)),
    removeHerbs: z.array(textRange(1, 120)).check(z.maxLength(8)),
    sourceEvidenceId: textRange(1, 100),
    sourceCitation: textRange(1, 300),
    evidenceAnchorLevel: z.enum(["tiaowen", "chapter_paragraph", "page_paragraph"]),
    tier: z.enum(["canon", "common", "experience"]),
    requiresClinicianReview: z.literal(true),
  })).check(z.maxLength(6))), []),
  formulaSource: z.catch(EvidenceRefSchema, INSUFFICIENT_EVIDENCE_REF),
  therapyMatch: z.catch(textLimit(1200), ""),
  applicable: z.catch(textLimit(1200), ""),
  notApplicable: z.catch(textLimit(1200), ""),
  herbs: z._default(z.array(z.object({
    name: textLimit(120),
    processing: z.pipe(z.transform(normalizeModelNullableText), z.nullable(textLimit(120))),
    dose: z.nullable(textLimit(120)),
    role: PrescriptionRoleSchema,
    prescriptionRole: textLimit(300),
    targetKind: z.catch(z.optional(z.enum(["pathogenesis_node", "formula_structure"])), undefined),
    targetRef: z.catch(z.optional(textLimit(20)), undefined),
    structureRole: z.catch(z.optional(z.nullable(z.enum(["middle_jiao_support", "harmonize", "guide", "temper"]))), undefined),
    targetPathogenesis: textLimit(600),
    function: textLimit(800),
    isToxic: z.optional(z.boolean()),
    decoctionRequirement: z.pipe(z.pipe(z.transform(normalizeModelNullableText),
      z.optional(z.nullable(textLimit(200))),
    ), z.transform((value) => value ?? undefined)),
    verificationTier: z.optional(z.enum(["verified", "unverified_dose", "identity_pending", "toxic_regulated"])),
    doseSource: z.optional(z.enum(["governed_boundary", "classical_source", "none"])),
    verificationReasons: z.catch(z.optional(z.array(textRange(1, 500)).check(z.maxLength(8))), undefined),
    evidence: z.catch(EvidenceRefSchema, INSUFFICIENT_EVIDENCE_REF),
  })).check(z.maxLength(50)), []),
  formulaAnalysis: z.catch(textLimit(4000), ""),
  decoction: z.object({
    doseCount: z.nullable(textLimit(120)),
    method: textLimit(1000),
    course: textLimit(1000),
    followUpNode: textLimit(1000),
    dosesPerDay: z.number().check(z.int(), z.gte(1), z.lte(3)),
    administrationTimesPerDay: z.number().check(z.int(), z.gte(1), z.lte(6)),
    soakMinutes: z.optional(z.number().check(z.int(), z.gte(0), z.lte(120))),
    decoctionTimes: z.optional(z.number().check(z.int(), z.gte(1), z.lte(4))),
    firstDecoctionMinutes: z.optional(z.number().check(z.int(), z.gte(1), z.lte(180))),
    secondDecoctionMinutes: z.optional(z.number().check(z.int(), z.gte(1), z.lte(180))),
    targetVolumeMl: z.optional(z.number().check(z.int(), z.gte(50), z.lte(3000))),
    administration: z.optional(textLimit(300)),
    followUpAfterDoses: z.optional(z.number().check(z.int(), z.gte(1), z.lte(30))),
    followUpAfterDays: z.optional(z.number().check(z.int(), z.gte(1), z.lte(90))),
  }),
});

/**
 * 候选方隔离：首选（index 0）原样保留，非法就让它冒泡到整份拒收；备选逐条过滤。
 */
function isolateInvalidAlternateCandidates(value: unknown) {
  if (!Array.isArray(value)) return value;
  return value.filter((item, index) => index === 0 || PrescriptionCandidateSchema.safeParse(item).success);
}

const DEFAULT_THERAPY: ClinicalReasoningResultV2["therapy"] = {
  overallPrinciple: "暂不锁定剂量级治法",
  overallMethod: undefined,
  subTherapies: [],
};

const DEFAULT_WESTERN_DIAGNOSIS: ClinicalReasoningResultV2["westernDiagnosis"] = {
  primary: {
    name: "症状性诊断，病因待临床鉴别",
    status: "证据有限",
    confidence: "低",
    supportingFacts: [],
    clinicalRationale: "",
    limitations: ["当前模型结果未形成可用的西医诊断区块"],
    suggestedChecks: [],
    evidence: INSUFFICIENT_EVIDENCE_REF,
  },
  differentials: [],
};

const ReasoningV2SchemaBase = z.object({
  schemaVersion: z.literal("tcm-cdss-reasoning-v2"),
  stage: z.enum(["diagnose", "prescribe"]),
  contractSignatureVersion: z.catch(z.optional(z.enum(["tcm-cdss-m03-signature-v5", "tcm-cdss-m04-signature-v3"])), undefined),
  contractSignature: z.catch(z.optional(textLimit(160)), undefined),
  clinicalReview: z.catch(z.optional(z.object({
    status: z.enum(["accepted", "unavailable"]),
    reviewDecision: z.catch(z.optional(z.enum(["accepted", "repair"])), undefined),
    reviewIssueCode: z.catch(z.optional(z.string().check(z.regex(/^[a-z0-9_]{1,80}$/))), undefined),
    // 不可用原因码与耗时随 attestation 一起进契约。少了它，18 例降级只知道「不可用」，
    // 不知道是超时还是上游报错——归因与重试策略都无从谈起（TCMEval-SDT 194 例实测）。
    unavailableReason: z.catch(z.optional(z.enum([
      "not_configured", "deadline", "invalid_contract", "http_error", "transport_error",
      // 「没启动」与「启动了但失败」必须分开——见 ClinicalReviewAttestation.unavailableReason 注释
      "not_attempted_no_valid_draft", "not_attempted_upstream_down",
      // 复核通过、却被下游另一道校验驳回——冤枉复核会把归因引向错误方向
      "accepted_but_draft_rejected_downstream",
    ])), undefined),
    attemptCount: z.catch(z.optional(z.number().check(z.int(), z.gte(0), z.lte(20))), undefined),
    durationMs: z.catch(z.optional(z.number().check(z.int(), z.gte(0), z.lte(600_000))), undefined),
    provider: z.catch(z.optional(textLimit(100)), undefined),
    model: z.catch(z.optional(textLimit(200)), undefined),
    source: z.catch(z.optional(z.enum(["preferred", "cross_model_fallback"])), undefined),
    independentFromGenerator: z.catch(z.optional(z.boolean()), undefined),
    reviewedPayloadHash: z.catch(z.optional(z.string().check(z.regex(/^sha256:[a-f0-9]{64}$/))), undefined),
    generationFallback: z.catch(z.optional(z.object({
      reason: z.enum(["connect_timeout", "retryable_http", "transport_error"]),
      fromModel: textRange(1, 200),
      toModel: textRange(1, 200),
      attempt: z.literal(2),
    })), undefined),
    // 受理裁决范围：码表为内部驳回码(kebab/snake 短标识),单码长度与数量都设上限,
    // 防止把自由文本塞进签名域。整体非法时按缺省处理(回退重算路径),不作废 attestation。
    acceptanceScope: z.catch(z.optional(z.object({
      waivedIssueCodes: z.array(textRange(1, 120)).check(z.maxLength(32)),
      qualityAnnotationCodes: z.array(textRange(1, 120)).check(z.maxLength(32)),
    })), undefined),
  })), undefined),
  terminologyMappings: z.catch(z.pipe(z.transform(isolateInvalidItems(ControlledTerminologyMappingSchema)),
    z.optional(z.array(ControlledTerminologyMappingSchema).check(z.maxLength(20))),
  ), []),
  completeness: z.optional(CompletenessSchema),
  overview: z.catch(z.object({
    tcmDiseaseName: z.catch(z.optional(textRange(1, 300)), undefined),
    // 以下五个叙述字段原先都没有自己的 catch，任一越界就让整个 overview 落 DEFAULT_OVERVIEW，
    // 一次性把主证/病机/治法/选方方向四个工程占位串全放出来，并连坐清空两组鉴别诊断与辨证依据。
    // 医生看到的是「整个辨证没做出来」，实际只是模型某一栏写长了。
    // 归零后每一栏各自缺失，且都仍被既有硬合同接住：空主证 → primary_syndrome_unstable、
    // 空病机 → overall_pathogenesis_unstable（两者的 `!value` 分支与占位串同码），检测力度不变。
    primarySyndrome: z.catch(textLimit(1200), ""),
    primarySyndromeResolution: z.catch(z.optional(z.enum(["resolved", "bounded", "unresolved"])), undefined),
    // 超过 8 条时截断，不整列清空（第四十九轮 r49d rt-848256：模型写了 8 条依据，服务端再补「无汗、脉浮紧」原句成 9 条，
    // `.max(8).catch([])` 把整列依据归零，关键鉴别核对随之三轮不过，整份辨证退回占位结果；同 precautions 的 C051 一类）。
    primarySyndromeBasis: z.catch(z.pipe(z.transform((value) => { const items = isolateInvalidItems(textRange(1, 600))(value); return Array.isArray(items) ? items.slice(0, 8) : items; }),
      z.optional(z.array(textRange(1, 600)).check(z.maxLength(8))),
    ), []),
    primarySyndromeResolutionReason: z.catch(z.optional(textRange(1, 800)), undefined),
    tcmDiseaseRationale: z.catch(z.optional(textLimit(1200)), ""),
    tcmDiagnosticRationale: z.catch(z.optional(textLimit(1600)), ""),
    tcmDiseaseReferences: z.catch(z.pipe(z.transform(isolateInvalidItems(ClinicalCitationSchema)),
      z.optional(z.array(ClinicalCitationSchema).check(z.maxLength(4))),
    ), []),
    tcmSyndromeReferences: z.catch(z.pipe(z.transform(isolateInvalidItems(ClinicalCitationSchema)),
      z.optional(z.array(ClinicalCitationSchema).check(z.maxLength(4))),
    ), []),
    tcmDifferentials: z.catch(z.pipe(z.transform(isolateInvalidItems(TcmSyndromeDifferentialSchema)),
      z.optional(z.array(TcmSyndromeDifferentialSchema).check(z.maxLength(6))),
    ), []),
    // 甲方评测(2026-08-03)：鉴别诊断要求病名级(与相邻中医病名区分)，证型鉴别(tcmDifferentials)
    // 保留为辨证层内容。二者呈现在不同小节。
    tcmDiseaseDifferentials: z.catch(z.pipe(z.transform(isolateInvalidItems(TcmDiseaseDifferentialSchema)),
      z.optional(z.array(TcmDiseaseDifferentialSchema).check(z.maxLength(6))),
    ), []),
    secondarySyndromes: z.catch(z.pipe(z.transform(isolateInvalidItems(textRange(1, 300))),
      z.optional(z.array(textRange(1, 300)).check(z.maxLength(6))),
    ), []),
    overallPathogenesis: z.catch(textLimit(2000), ""),
    overallTherapy: z.catch(textLimit(1200), ""),
    recommendedFormulaDirection: z.catch(textLimit(1200), ""),
    recommendedFormulaNames: z.catch(z.optional(z.array(textLimit(300)).check(z.maxLength(4))), []),
    formulaSelectionMode: z.catch(z.optional(z.enum(["single", "combined", "alternatives", "self_devised", "none"])), "none"),
    deferredFormulaSelection: z.catch(z.optional(z.object({
      direction: textRange(1, 1200),
      names: z.array(textRange(1, 300)).check(z.minLength(1)).check(z.maxLength(4)),
      mode: z.enum(["single", "combined", "alternatives"]),
      // 取值集合必须与 tcm-formula-indications.ts 写入端逐字一致；缺任一取值会让整条
      // deferredFormulaSelection 在归一时被 .catch(undefined) 静默丢弃（2026-08-13 实证）。
      reason: z.enum([
        "semantic_mapping_pending_clinician_confirmation",
        "system_retrieved_pending_clinician_selection",
        "system_retrieved_governed_lock",
        "governed_syndrome_relation_unverified",
      ]),
    })), undefined),
    evidence: z.catch(EvidenceRefSchema, INSUFFICIENT_EVIDENCE_REF),
  }), DEFAULT_OVERVIEW),
  westernDiagnosis: z.catch(z.object({
    primary: z.catch(z.object({
      // 归零而不是换占位串。原先写死 `.catch("症状性诊断，病因待临床鉴别")`：模型只要把
      // 病名写短了一个字（min(2)），出参就变成一份「有 supportingFacts 的占位诊断」——
      // 看起来像模型自己给不出诊断，实际是校验替换的。甲方 1.1.2「诊断术语不规范，
      // 症状工作性诊断？」抱怨的正是这个串本身。归零后交由 diagnosis-visible-summary
      // 里既有的**基于患者事实**的兜底决定要不要写占位。
      name: z.catch(textRange(2, 600), ""),
      coding: z.catch(z.optional(z.object({
        system: z.literal("ICD-10"),
        code: z.string().check(z.refine(isSupportedIcd10PayerCode, "invalid governed ICD-10 payer code")),
        display: textRange(2, 600),
        source: textRange(2, 300),
      })), undefined),
      status: z.pipe(z.transform(normalizeWesternDiagnosisStatus), z.enum(WESTERN_DIAGNOSIS_STATUSES)),
      confidence: z.pipe(z.transform(normalizeClinicalConfidence), z.enum(CLINICAL_CONFIDENCE_LEVELS)),
      supportingFacts: z.catch(z.array(textRange(1, 600)).check(z.maxLength(12)), []),
      // 依据分类（甲方 2026-08-10）：症状 / 体征 / 检查。由模型标注，因为
      // 「咽部充血(++)」记在现病史里也仍然是体征——这需要临床理解，不是查字段能定的。
      // 它**只能给 supportingFacts 里已有的条目贴标签**，标了本例没有的条目会被丢弃，
      // 所以模型无法借这个字段新增一条依据；没标的按病历落点字段兜底归类。
      supportingFactKinds: z.catch(z.optional(z.pipe(z.transform(isolateInvalidItems(z.object({
          fact: textRange(1, 600),
          kind: z.enum(["symptom", "sign", "exam"]),
        }))),
        z.array(z.object({
          fact: textRange(1, 600),
          kind: z.enum(["symptom", "sign", "exam"]),
        })).check(z.maxLength(12)),
      )), []),
      clinicalRationale: z.catch(z.optional(textLimit(1600)), ""),
      limitations: z.catch(z.array(textLimit(600)).check(z.maxLength(12)), []),
      suggestedChecks: z.catch(z.array(textLimit(600)).check(z.maxLength(12)), []),
      // 服务端写入的受治理引用（模型侧 guidelineRefs 在证据清洗阶段即被删除）。
      guidelineReferences: z.catch(z.optional(z.array(z.object({
        evidenceId: z.string().check(z.regex(/^EVID-(?:GUIDE|PAPER)-\d{3}$/)),
        citation: textRange(2, 400),
        url: z.optional(textLimit(600)),
        appliesTo: z.optional(textLimit(200)),
      })).check(z.maxLength(3))), undefined),
      evidence: z.catch(EvidenceRefSchema, INSUFFICIENT_EVIDENCE_REF),
    }), DEFAULT_WESTERN_DIAGNOSIS.primary),
    differentials: z.catch(z.pipe(z.transform(isolateInvalidItems(WesternDifferentialSchema)),
      z.array(WesternDifferentialSchema).check(z.maxLength(8)),
    ), []),
    /**
     * 排序候选诊断（甲方 2026-08-10「西医诊断给 top3，别就一个」）。
     *
     * 与 differentials 不是一回事：differentials 回答「还需要排除什么」，
     * candidates 回答「按当前资料，最可能的是哪几个、各自凭什么」。
     * 第 1 条必须与 primary.name 一致——否则页面上会出现两个互相矛盾的「首选」。
     * 缺省为空数组：拿不出第二、第三候选时不硬凑，页面就只显示主诊断。
     */
    candidates: z.catch(z.optional(z.pipe(z.transform(isolateInvalidItems(z.object({
        name: textRange(2, 300),
        likelihood: z.pipe(z.transform(normalizeClinicalConfidence), z.enum(CLINICAL_CONFIDENCE_LEVELS)),
        keyEvidence: z.catch(z.array(textRange(1, 400)).check(z.maxLength(6)), []),
        againstEvidence: z.catch(z.array(textRange(1, 400)).check(z.maxLength(6)), []),
      }))),
      z.array(z.object({
        name: textRange(2, 300),
        likelihood: z.pipe(z.transform(normalizeClinicalConfidence), z.enum(CLINICAL_CONFIDENCE_LEVELS)),
        keyEvidence: z.catch(z.array(textRange(1, 400)).check(z.maxLength(6)), []),
        againstEvidence: z.catch(z.array(textRange(1, 400)).check(z.maxLength(6)), []),
      })).check(z.maxLength(3)),
    )), []),
  }), DEFAULT_WESTERN_DIAGNOSIS),
  pathogenesis: z.catch(z.object({
    summary: z.catch(textLimit(3000), ""),
    locationDifferentiation: z.catch(z.object({
      // 逐条隔离：原先单条病位超 200 字就让整个病位块落占位（location_classification_missing
      // 只得一条 T2 批注），医生看到的是「病位没辨出来」，实际只是有一条写长了。
      items: z.pipe(z.transform(isolateInvalidItems(textLimit(200))),
        z._default(z.array(textLimit(200)).check(z.maxLength(16)), []),
      ),
      details: z.catch(z.optional(z.array(z.object({
        location: textRange(1, 200),
        basis: textRange(1, 800),
      })).check(z.maxLength(8))), []),
      resolution: z.catch(z.optional(z.enum(["resolved", "bounded", "unresolved"])), undefined),
      resolutionReason: z.catch(z.optional(textRange(1, 800)), undefined),
      evidence: z.catch(EvidenceRefSchema, INSUFFICIENT_EVIDENCE_REF),
    }), DEFAULT_PATHOGENESIS.locationDifferentiation),
    natureDifferentiation: z.catch(z.object({
      items: z.pipe(z.transform(isolateInvalidItems(textLimit(200))),
        z._default(z.array(textLimit(200)).check(z.maxLength(16)), []),
      ),
      rootDeficiency: z.catch(z.optional(z.array(textRange(1, 200)).check(z.maxLength(8))), []),
      branchExcess: z.catch(z.optional(z.array(textRange(1, 200)).check(z.maxLength(8))), []),
      basis: z.catch(z.optional(textLimit(800)), ""),
      resolution: z.catch(z.optional(z.enum(["resolved", "bounded", "unresolved"])), undefined),
      resolutionReason: z.catch(z.optional(textRange(1, 800)), undefined),
      evidence: z.catch(EvidenceRefSchema, INSUFFICIENT_EVIDENCE_REF),
    }), DEFAULT_PATHOGENESIS.natureDifferentiation),
    symptomClusters: z.catch(z.pipe(z.transform(isolateInvalidItems(SymptomClusterSchema)),
      z.optional(z.array(SymptomClusterSchema).check(z.maxLength(6))),
    ), []),
    caseRelationship: z.catch(z.optional(z.object({
      rootPattern: textRange(1, 600),
      mainManifestation: textRange(1, 300),
      relationship: textRange(1, 1200),
    })), undefined),
    chain: z.catch(z.pipe(z.transform(isolateInvalidItems(PathogenesisChainNodeSchema)),
      z._default(z.array(PathogenesisChainNodeSchema).check(z.maxLength(12)), []),
    ), []),
    uncertainties: z.catch(z.pipe(z.transform(isolateInvalidItems(PathogenesisUncertaintySchema)),
      z._default(z.array(PathogenesisUncertaintySchema).check(z.maxLength(12)), []),
    ), []),
  }), DEFAULT_PATHOGENESIS),
  therapy: z.catch(z.object({
    // `.catch("")` 而不是让它连坐整块：治则超长/类型错时落 DEFAULT_THERAPY，治则就变成
    // 「暂不锁定剂量级治法」并被签名出厂（甲方 4.1「治则未显示」）。而
    // applyDeterministicTreatmentPrinciple 的接管判据是「空 **或** 恰好等于占位串」，
    // 超长值两头不沾、守卫早退，占位串反而成了权威出参。归零让守卫能接手；
    // 真的补不出来时，合同侧 `!principle` 走的仍是同一个 therapy_principle_invalid。
    overallPrinciple: z.catch(textLimit(2000), ""),
    overallMethod: z.catch(z.optional(textLimit(2000)), undefined),
    // 分治法**逐条隔离**：一条不合法只丢那一条，不得连坐整个 therapy（2026-08-06，线上实测）。
    //
    // 原先 subTherapies 没有自己的 catch，任何一条子治法缺 evidence 或 priority 不合枚举，
    // 都会让整个 therapy 对象落到外层 .catch(DEFAULT_THERAPY)——**治则随之变成工程占位串
    // 「暂不锁定剂量级治法」**。线上实测正是这一幕：可见正文的治则是模型写的「虚则补之」，
    // 结构化出参却是占位串，而甲方集成读的正是结构化出参（甲方 4.1「治则未显示」）。
    // 更隐蔽的是 overallMethod 事后又被 overview.overallTherapy 回填，于是表现成
    // 「治法有、治则没有」，看不出是整块被替换过。
    //
    // 与临床事实回补层同一条信条：单条非法不得抹掉同批有效条目。
    subTherapies: z.catch(z.pipe(z.transform(isolateInvalidItems(SubTherapySchema)),
      z._default(z.array(SubTherapySchema).check(z.maxLength(12)), []),
    ), []),
  }), DEFAULT_THERAPY),
  formula: z.nullable(z.object({
    candidates: z.pipe(z.transform(isolateInvalidAlternateCandidates),
      z._default(z.array(PrescriptionCandidateSchema).check(z.maxLength(3)), []),
    ),
    patentAndWestern: z.catch(z.pipe(z.transform(isolateInvalidItems(PatentAndWesternSchema)),
      z.nullable(z.array(PatentAndWesternSchema).check(z.maxLength(8))),
    ), null),
    medicineCandidateStatus: z.optional(z.object({
      status: z.enum(["available", "no_evidence_match"]),
      reason: textLimit(500),
    })),
    modifications: z._default(z.array(z.object({
      trigger: textLimit(800),
      triggerSource: z.optional(z.object({
        kind: z.enum(["primary_syndrome_basis", "pathogenesis_patient_fact", "western_supporting_fact"]),
        sourceRef: textRange(1, 120),
        sourceQuote: textRange(1, 600),
      })),
      targetPathogenesis: z.pipe(z.nullable(textLimit(600)), z.transform((value) => value ?? "")),
      action: textLimit(600),
      // optional 只为旧签名快照兼容；服务端新编译结果与 HIS 出参始终填写该字段。
      herbName: z.optional(textRange(1, 80)),
      doseOrHandling: z.nullable(textLimit(300)),
      reason: textLimit(1200),
      riskNote: z.pipe(z.nullable(textLimit(1200)), z.transform((value) => value ?? "")),
      // 新增字段必须 fail-soft:没有 .catch 时,模型写歪一条 substitutions 会让**整条加减**
      // 解析失败,进而可能拖垮整个候选。新字段的价值远小于处方本身,不可为它牺牲主链路。
      substitutions: z.catch(z.pipe(z.transform(isolateInvalidItems(HerbSubstitutionSchema)),
        z.optional(z.array(HerbSubstitutionSchema).check(z.maxLength(4))),
      ), undefined),
      evidence: z.catch(EvidenceRefSchema, INSUFFICIENT_EVIDENCE_REF),
    })).check(z.maxLength(30)), []),
    modificationReview: z.optional(z.object({
      submittedCount: z.number().check(z.int(), z.gte(0), z.lte(30)),
      retainedCount: z.number().check(z.int(), z.gte(0), z.lte(30)),
      droppedCount: z.number().check(z.int(), z.gte(0), z.lte(30)),
      droppedReason: z.nullable(textLimit(1200)),
      droppedReasons: z.array(z.object({
        code: textRange(1, 80),
        count: z.number().check(z.int(), z.gte(1), z.lte(30)),
        message: textRange(1, 300),
      })).check(z.maxLength(12)),
    })),
  })),
  nonPharma: z.catch(z.nullable(z.object({
    // 三栏各自兜底：原先任一栏超长都会让整个 nonPharma 变 null，连中医外治一并带走。
    diet: z.catch(textLimit(1600), ""),
    lifestyle: z.catch(textLimit(1600), ""),
    emotion: z.catch(textLimit(1600), ""),
    exercise: z.catch(z.optional(z.nullable(textLimit(1600))), null),
    acupointCare: z.catch(z.nullable(textLimit(1600)), null),
    tcmTreatments: z.catch(z.pipe(z.transform(isolateInvalidItems(TcmTreatmentRecommendationSchema)),
      z._default(z.array(TcmTreatmentRecommendationSchema).check(z.maxLength(3)), []),
    ), []),
    // `.default([]).catch([])` 双保险：旧快照（含 monitoring、无 precautions）在 normalize 时
    // 静默补 []，类型非法时归零而不是让整个 nonPharma 落到下面的 `.nullable().catch(null)`
    // ——后者会连带丢掉 diet/lifestyle/emotion。旧的 monitoring 键因 nonPharma 不是 strict
    // object 而被静默剥离，不产生任何拒绝。
    // 超过 6 条或某条超过 200 字时只截断，不整列清空（2026-10-24 甲方 100 例 C051：交付面补上必写项后共 8 条，`.max(6).catch([])`
    // 把整列注意事项归零，页面一条注意事项都没有）。必写项排在最前，截掉的是末尾模型写的那几条。
    precautions: z.pipe(z.catch(z._default(z.array(z.unknown()), []), []), z.transform((items) => items.filter((item): item is string => typeof item === "string" && item.trim().length > 0).map((item) => item.slice(0, 200)).slice(0, 6))),
  })), null),
  lineageAdaptation: z.catch(z.nullable(z.object({
    schemaVersion: z.literal("tcm-cdss-reasoning-v2"),
    lineageCode: z.catch(textLimit(80), ""),
    label: z.catch(textLimit(120), ""),
    applicable: z.catch(z.enum(["applicable", "partial", "not-applicable"]), "partial"),
    applicabilityReason: z.catch(textLimit(1600), ""),
    influencedDecisions: z.catch(z.pipe(z.transform(isolateInvalidItems(LineageInfluencedDecisionSchema)),
      z._default(z.array(LineageInfluencedDecisionSchema).check(z.maxLength(12)), []),
    ), []),
    unaffectedBySafety: z._default(z.array(textLimit(600)).check(z.maxLength(12)), []),
    alternativeDirection: z.optional(textLimit(1200)),
    safetyDeference: z.catch(textLimit(1200), ""),
  })), null),
  management: z.catch(z.optional(z.nullable(z.object({
    redFlagLoop: z.optional(textLimit(1600)),
    mustCollect: z.optional(z._default(z.array(textLimit(300)).check(z.maxLength(20)), [])),
    followupSafetyNet: z.optional(textLimit(1600)),
  }))), null),
});

export const ReasoningV2Schema = ReasoningV2SchemaBase;

const TongueDxSchema = z.object({
  schemaVersion: z.catch(z.literal("tongue-dx-v1"), "tongue-dx-v1"),
  quality: z.object({
    score: z.catch(z.number().check(z.gte(0), z.lte(1)), 0),
    issues: z._default(z.array(textLimit(80)).check(z.maxLength(12)), []),
    needRetake: z.catch(z.boolean(), false),
  }),
  tongueBody: z.catch(z.nullable(z.object({
    color: z.catch(z.nullable(textLimit(80)), null),
    shape: z._default(z.array(textLimit(80)).check(z.maxLength(12)), []),
    posture: z._default(z.array(textLimit(80)).check(z.maxLength(12)), []),
  })), null),
  coating: z.catch(z.nullable(z.object({
    color: z.catch(z.nullable(textLimit(80)), null),
    thickness: z.catch(z.nullable(textLimit(80)), null),
    moisture: z.catch(z.nullable(textLimit(80)), null),
    greasiness: z.catch(z.nullable(textLimit(80)), null),
    peeling: z.catch(z.nullable(textLimit(80)), null),
  })), null),
  sublingualVeins: z.catch(z.nullable(z.object({
    color: z.catch(z.nullable(textLimit(80)), null),
    distension: z.catch(z.nullable(textLimit(120)), null),
    source: z.catch(z.nullable(z.enum(["image", "manual"])), null),
  })), null),
  clinicalEvidenceLevel: z.catch(z.enum(["supportive", "reference-only", "insufficient"]), "insufficient"),
  summaryText: z.catch(textLimit(1200), ""),
});

const FaceCaptureSchema = z.object({
  schemaVersion: z.catch(z.literal("face-capture-v1"), "face-capture-v1"),
  quality: z.object({
    score: z.catch(z.number().check(z.gte(0), z.lte(1)), 0),
    issues: z._default(z.array(textLimit(80)).check(z.maxLength(12)), []),
    needRetake: z.catch(z.boolean(), false),
  }),
  complexion: z._default(z.array(textLimit(80)).check(z.maxLength(12)), []),
  spirit: z._default(z.array(textLimit(80)).check(z.maxLength(12)), []),
  shape: z._default(z.array(textLimit(80)).check(z.maxLength(12)), []),
  notes: z.catch(textLimit(1200), ""),
  clinicalEvidenceLevel: z.catch(z.enum(["reference-only", "insufficient"]), "reference-only"),
  updatedAt: z.catch(textLimit(80), ""),
});

function clamp01(value: unknown): number {
  const num = typeof value === "number" ? value : Number(value);
  return Number.isFinite(num) ? Math.min(Math.max(num, 0), 1) : 0;
}

function limitString(value: string, max = MAX_TEXT_FIELD_CHARS): string {
  return value.length > max ? `${value.slice(0, max)}\n[内容已按接口预算截断]` : value;
}

function stringValue(value: unknown, max = MAX_TEXT_FIELD_CHARS): string | undefined {
  if (value == null) return undefined;
  if (typeof value === "string") return limitString(value.trim(), max);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return undefined;
}

function numberValue(value: unknown): number | undefined {
  if (value == null || value === "") return undefined;
  const num = typeof value === "number" ? value : Number(String(value).replace(/[^\d.]/g, ""));
  return Number.isFinite(num) ? num : undefined;
}

export function ageValue(value: unknown): number | undefined {
  if (value == null || value === "") return undefined;
  if (typeof value === "number") {
    return Number.isFinite(value) && value >= 0 && value <= 130 ? value : undefined;
  }

  const text = String(value).trim();
  if (!text) return undefined;

  const yearMatch = text.match(/(\d+(?:\.\d+)?)\s*岁/);
  if (yearMatch) {
    const years = Number(yearMatch[1]);
    return Number.isFinite(years) && years >= 0 && years <= 130 ? years : undefined;
  }

  const monthMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:个)?月/);
  if (monthMatch) {
    const months = Number(monthMatch[1]);
    return Number.isFinite(months) && months >= 0 ? months / 12 : undefined;
  }

  const dayMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:天|日)/);
  if (dayMatch) {
    const days = Number(dayMatch[1]);
    return Number.isFinite(days) && days >= 0 ? days / 365 : undefined;
  }

  if (/^\d+(?:\.\d+)?$/.test(text)) {
    const years = Number(text);
    return Number.isFinite(years) && years >= 0 && years <= 130 ? years : undefined;
  }

  return undefined;
}

function recordValue(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

const HisFieldsInputSchema = z.catch(z.partial(z.object({
  patientName: z.optional(z.unknown()),
  sex: z.optional(z.unknown()),
  age: z.optional(z.unknown()),
  zhushu: z.optional(z.unknown()),
  xianbingshi: z.optional(z.unknown()),
  jiwangshi: z.optional(z.unknown()),
  guomin: z.optional(z.unknown()),
  yongyaoshi: z.optional(z.unknown()),
  vitalsT: z.optional(z.unknown()),
  vitalsP: z.optional(z.unknown()),
  vitalsR: z.optional(z.unknown()),
  vitalsBP: z.optional(z.unknown()),
  vitalsDetail: z.optional(z.unknown()),
  tcmFace: z.optional(z.unknown()),
  tcmPulse: z.optional(z.unknown()),
  tcmTongue: z.optional(z.unknown()),
  tcmDetail: z.optional(z.unknown()),
  tcmLineagePreference: z.optional(z.unknown()),
  herbCountPreference: z.optional(z.unknown()),
  clinicTreatmentCapabilities: z.optional(z.unknown()),
  fuzhuJiancha: z.optional(z.unknown()),
  extraText: z.optional(z.unknown()),
})), {});

const HisRecordInputSchema = z.partial(z.looseObject({
  schemaVersion: z.optional(z.unknown()),
  source: z.optional(z.unknown()),
  caseId: z.optional(z.unknown()),
  updatedAt: z.optional(z.unknown()),
  tongueImageUploaded: z.optional(z.unknown()),
  fields: z.optional(HisFieldsInputSchema),
  rawText: z.optional(z.unknown()),
}));

const SafetyGateInputSchema = z.catch(z.partial(z.object({
  status: z.enum(["ready", "needs_information", "red_flag"]),
  allowDiagnosis: z.boolean(),
  allowDosePrescription: z.boolean(),
  candidateMode: z.catch(z.optional(z.enum(["full_dose", "limited_dose", "non_dose_only", "blocked"])), undefined),
  action: z.enum(["proceed", "complete_before_prescription", "refer_or_emergency"]),
  missingItems: z._default(z.array(z.string()), []),
  missingItemCodes: z._default(z.array(z.enum([
    "chief_complaint", "age_invalid", "age_conflict", "sex_unknown", "allergy_unknown", "allergy_details",
    "medication_unknown", "medication_details", "blood_pressure_invalid", "vitals_invalid", "vitals_source_conflict",
    "semantic_screen_unavailable", "priority_evaluation_required", "high_risk_missing_vitals", "tongue_unknown", "pulse_unknown",
    "pediatric_weight_unknown", "pediatric_age_unknown", "pediatric_dose_rules_unavailable", "pregnancy_unknown", "lactation_unknown",
    "conception_unknown", "behavioral_crisis_screening", "osa_screening", "thyroid_screening",
  ])), []),
  redFlags: z._default(z.array(z.string()), []),
  redFlagFindings: z._default(z.array(z.object({
    ruleId: textRange(1, 100),
    severity: z.literal("emergency"),
    sourceQuote: textRange(1, 500),
    ruleExplanation: textRange(1, 500),
    message: textRange(1, 1000),
  })).check(z.maxLength(20)), []),
  advisories: z._default(z.array(z.string()), []),
  semanticTriage: z.optional(z.object({
    level: z.enum(["emergency_review", "priority_review"]),
    findings: z.array(z.string()).check(z.minLength(1)).check(z.maxLength(20)),
    evidence: z.optional(z.array(z.object({
      category: textRange(1, 80),
      sourceQuote: textRange(1, 240),
      escalationRationale: z.optional(textRange(1, 600)),
      evidenceQuotes: z._default(z.array(textRange(1, 200)).check(z.maxLength(8)), []),
    })).check(z.maxLength(20))),
  })),
  reasons: z._default(z.array(z.string()), []),
})), {});

const CaseStateInputSchema = z.partial(z.looseObject({
  id: z.optional(z.unknown()),
  customerId: z.optional(z.unknown()),
  phase: z.optional(PhaseSchema),
  patient: z.optional(z.unknown()),
  chiefComplaint: z.optional(z.unknown()),
  symptoms: z.optional(z.unknown()),
  tongue: z.optional(z.unknown()),
  pulse: z.optional(z.unknown()),
  faceNote: z.optional(z.unknown()),
  tongueImageDesc: z.optional(z.unknown()),
  tongueDx: z.optional(z.unknown()),
  faceCapture: z.optional(z.unknown()),
  vitals: z.optional(z.unknown()),
  pastHistory: z.optional(z.unknown()),
  medicationHistory: z.optional(z.unknown()),
  allergyHistory: z.optional(z.unknown()),
  tcmLineagePreference: z.optional(z.unknown()),
  clinicTreatmentCapabilities: z.optional(z.unknown()),
  hisRecord: z.optional(HisRecordInputSchema),
  safetyGate: z.optional(SafetyGateInputSchema),
  clinicalFacts: z.optional(z.unknown()),
  emergencyClearance: z.optional(z.unknown()),
  warningAcknowledgement: z.optional(z.unknown()),
  completeness: z.optional(z.unknown()),
  questionRounds: z.optional(z.unknown()),
  questionOutcome: z.optional(z.unknown()),
  maxQuestionRounds: z.optional(z.unknown()),
  conversation: z.optional(z.unknown()),
  diagnosis: z.optional(z.unknown()),
  prescription: z.optional(z.unknown()),
  riskAssessment: z.optional(z.unknown()),
  followupTimeline: z.optional(z.unknown()),
  previousResult: z.optional(z.unknown()),
  auditAdvisory: z.optional(z.unknown()),
  reasoningDiagnose: z.optional(z.unknown()),
  reasoningPrescribe: z.optional(z.unknown()),
  reasoningV2: z.optional(z.unknown()),
  prescriptionRevision: z.optional(z.unknown()),
  skipDifferentiationGate: z.optional(z.unknown()),
  safetyLocked: z.optional(z.unknown()),
  lastError: z.optional(z.unknown()),
}));

const PrescriptionRevisionSchema = z.object({
  source: z.literal("herb_workbench"),
  candidateIndex: z.number().check(z.int(), z.gte(0), z.lte(2)),
  herbHash: textRange(1, 80),
  auditedAt: textRange(1, 80),
  auditResult: z.enum(["PASS", "REMIND", "MANUAL_REVIEW", "BLOCK", "NOT_SUBMITTED"]),
  highestRiskLevel: z.optional(z.enum(["INFO", "LOW", "MEDIUM", "HIGH", "CRITICAL"])),
  auditAvailable: z.optional(z.boolean()),
  degraded: z.optional(z.boolean()),
  degradeReason: z.optional(textLimit(500)),
  needManualReview: z.optional(z.boolean()),
  auditReason: z.optional(textLimit(500)),
  auditId: z.optional(textLimit(200)),
  traceId: z.optional(textLimit(200)),
  attestationVersion: z.optional(z.literal("tcm-cdss-workbench-revision-v1")),
  attestation: z.optional(z.string().check(z.regex(/^hmac-sha256:[a-f0-9]{64}$/i))),
}).check(z.refine((revision) => revision.auditResult === "NOT_SUBMITTED"
  ? revision.highestRiskLevel === undefined && revision.auditAvailable === false && revision.degraded === false && revision.auditReason === "rxaudit_disabled"
  : revision.highestRiskLevel !== undefined, { message: "Skipped audit receipts require an explicit disabled reason and no invented risk level" }));

/**
 * 饮片味数偏好归一（2026-08-05）。受控枚举之外一律丢弃，不做模糊解析——
 * 这是个会写进 prompt 的偏好，写错比不写更坏。同时接受甲方文档里的中文档位写法。
 */
function normalizeHerbCountPreference(value: unknown): CaseState["herbCountPreference"] {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return undefined;
  if (text === "within_10" || /10\s*味?以内|≤\s*10|<\s*10/.test(text)) return "within_10";
  // 字符类必须含 en dash / em dash：系统自己在 prompt 里印的就是「10–15 味」（U+2013），
  // 原样传回来却匹配不上，三档里恰好中间那一档静默失效且不报错。
  if (text === "between_10_15" || /10\s*[-–—~－至]\s*15/.test(text)) return "between_10_15";
  if (text === "at_least_15" || /15\s*味?(?:及以上|以上)|≥\s*15|>\s*15/.test(text)) return "at_least_15";
  return undefined;
}

function normalizePrescriptionRevision(value: unknown): CaseState["prescriptionRevision"] {
  const parsed = PrescriptionRevisionSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

function normalizeAuditAdvisory(value: unknown): CaseState["auditAdvisory"] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  if (typeof raw.available !== "boolean") return undefined;
  const reason = raw.reason === "no_prescription_items" || raw.reason === "service_unavailable" ? raw.reason : undefined;
  return { available: raw.available, reason, ...(raw.presentationDisabled === true ? { presentationDisabled: true } : {}) };
}

function normalizePreviousResult(value: unknown): CaseState["previousResult"] {
  const raw = recordValue(value);
  const diagnosis = stringValue(raw.diagnosis, MAX_MODEL_OUTPUT_CHARS);
  const prescription = stringValue(raw.prescription, MAX_MODEL_OUTPUT_CHARS);
  const riskAssessment = stringValue(raw.riskAssessment, MAX_MODEL_OUTPUT_CHARS);
  const capturedAt = stringValue(raw.capturedAt, 80);
  if ((!diagnosis && !prescription && !riskAssessment) || !capturedAt) return undefined;
  return { diagnosis, prescription, riskAssessment, capturedAt };
}

export function normalizeStructuredFollowupTimeline(value: unknown): StructuredFollowupTimelineItem[] {
  if (!Array.isArray(value)) return [];
  const items = value.flatMap((entry) => {
    const raw = recordValue(entry);
    const time = stringValue(raw.time, 120);
    const action = stringValue(raw.action, 400);
    const indicators = Array.isArray(raw.indicators)
      ? raw.indicators.flatMap((item) => stringValue(item, 400) || []).slice(0, 8)
      : [];
    const triggers = Array.isArray(raw.triggers)
      ? raw.triggers.flatMap((item) => stringValue(item, 600) || []).slice(0, 8)
      : [];
    return time && action && (indicators.length > 0 || triggers.length > 0)
      ? [{ time, action, indicators, triggers }]
      : [];
  }).slice(0, 8);
  return items;
}

function normalizeFollowupTimeline(value: unknown): StructuredFollowupTimelineItem[] | undefined {
  const items = normalizeStructuredFollowupTimeline(value);
  return items.length > 0 ? items : undefined;
}

export function createInitialCaseState(opts?: { maxQuestionRounds?: number }): CaseState {
  return {
    id: `case_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    phase: "idle",
    patient: {},
    chiefComplaint: "",
    symptoms: {},
    completeness: { level: "A", redFlag: 0, infoGain: 0, managementImpact: 0, answerability: 0 },
    questionRounds: 0,
    maxQuestionRounds: opts?.maxQuestionRounds ?? 1,
    conversation: [],
  };
}

function normalizeHisRecord(value: z.infer<typeof HisRecordInputSchema> | undefined, fallbackCaseId: string): HisRecordSnapshot | undefined {
  if (!value) return undefined;
  const fieldsInput = value.fields || {};
  const hasCapabilityRestriction = Object.prototype.hasOwnProperty.call(fieldsInput, "clinicTreatmentCapabilities");
  const fields: HisRecordSnapshot["fields"] = {
    patientName: stringValue(fieldsInput.patientName),
    sex: stringValue(fieldsInput.sex),
    age: stringValue(fieldsInput.age),
    zhushu: stringValue(fieldsInput.zhushu),
    xianbingshi: stringValue(fieldsInput.xianbingshi),
    jiwangshi: stringValue(fieldsInput.jiwangshi),
    guomin: stringValue(fieldsInput.guomin),
    yongyaoshi: stringValue(fieldsInput.yongyaoshi),
    vitalsT: stringValue(fieldsInput.vitalsT),
    vitalsP: stringValue(fieldsInput.vitalsP),
    vitalsR: stringValue(fieldsInput.vitalsR),
    vitalsBP: stringValue(fieldsInput.vitalsBP),
    vitalsDetail: stringValue(fieldsInput.vitalsDetail),
    tcmFace: stringValue(fieldsInput.tcmFace),
    tcmPulse: stringValue(fieldsInput.tcmPulse),
    tcmTongue: stringValue(fieldsInput.tcmTongue),
    tcmDetail: stringValue(fieldsInput.tcmDetail),
    tcmLineagePreference: stringValue(fieldsInput.tcmLineagePreference),
    ...(hasCapabilityRestriction
      ? { clinicTreatmentCapabilities: parseTcmTreatmentCapabilities(fieldsInput.clinicTreatmentCapabilities).join(",") }
      : {}),
    fuzhuJiancha: stringValue(fieldsInput.fuzhuJiancha),
    extraText: stringValue(fieldsInput.extraText),
  };
  if (!fields.tcmTongue && !fields.tcmPulse) Object.assign(fields, combinedTonguePulseFields(fields.tcmDetail));

  return {
    schemaVersion: "tcm-cdss-his-v1",
    source: "tcm-cdss-his",
    caseId: stringValue(value.caseId) || fallbackCaseId,
    updatedAt: stringValue(value.updatedAt) || new Date().toISOString(),
    tongueImageUploaded: value.tongueImageUploaded === true || value.tongueImageUploaded === "true",
    fields,
    rawText: stringValue(value.rawText, MAX_RAW_TEXT_CHARS) || "",
  };
}

function normalizeCompleteness(value: unknown): Completeness {
  const input = recordValue(value);
  const scores = {
    redFlag: clamp01(input.redFlag),
    infoGain: clamp01(input.infoGain),
    managementImpact: clamp01(input.managementImpact),
    answerability: clamp01(input.answerability),
  };
  return {
    ...scores,
    level: determineCompletenessLevel(scores),
  };
}

/**
 * Completeness level from the four dimension scores — the single rule; no model-provided level is
 * ever trusted.
 *
 * C (充分): all dims >= 0.6 AND redFlag >= 0.7 (redFlag has a higher bar — 0.7 — because
 *   missing a red flag is more dangerous than missing other information)
 * A (严重不足): any dim < 0.3
 * B (部分充分): otherwise
 */
export function determineCompletenessLevel(
  scores: Pick<Completeness, "redFlag" | "infoGain" | "managementImpact" | "answerability">,
): "A" | "B" | "C" {
  const { redFlag, infoGain, managementImpact, answerability } = scores;
  if (redFlag >= 0.7 && infoGain >= 0.6 && managementImpact >= 0.6 && answerability >= 0.6) return "C";
  if (redFlag < 0.3 || infoGain < 0.3 || managementImpact < 0.3 || answerability < 0.3) return "A";
  return "B";
}

function normalizeSafetyGate(value: unknown): SafetyGate | undefined {
  const parsed = SafetyGateInputSchema.safeParse(value);
  if (!parsed.success) return undefined;
  const gate = parsed.data;
  if (!gate.status || !gate.action) return undefined;
  return {
    status: gate.status,
    allowDiagnosis: Boolean(gate.allowDiagnosis),
    allowDosePrescription: Boolean(gate.allowDosePrescription),
    action: gate.action,
    missingItems: gate.missingItems || [],
    missingItemCodes: gate.missingItemCodes || [],
    redFlags: gate.redFlags || [],
    redFlagFindings: gate.redFlagFindings || [],
    advisories: gate.advisories || [],
    semanticTriage: gate.semanticTriage,
    reasons: gate.reasons || [],
  };
}

/** 按键名取值，精确键优先，其次不区分大小写的唯一匹配。 */
function caseInsensitiveField(record: Record<string, unknown>, key: string): unknown {
  if (key in record) return record[key];
  const lower = key.toLowerCase();
  const match = Object.keys(record).find((candidate) => candidate.toLowerCase() === lower);
  return match === undefined ? undefined : record[match];
}

function withCanonicalKeyCase(value: unknown, canonical: readonly string[], path: string, renamed: string[]): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const record = value as Record<string, unknown>;
  const byLower = new Map(canonical.map((key) => [key.toLowerCase(), key]));
  let next: Record<string, unknown> | undefined;
  for (const [key, entry] of Object.entries(record)) {
    if (canonical.includes(key)) continue;
    const target = byLower.get(key.toLowerCase());
    // 调用方同时给了规范写法时以规范写法为准，不覆盖。
    if (!target || target in record) continue;
    next ??= { ...record };
    next[target] = entry;
    delete next[key];
    renamed.push(`${path}.${key}`);
  }
  return next ?? record;
}

const PATIENT_INPUT_KEYS = ["name", "sex", "age", "occupation"] as const;
const CONVERSATION_ITEM_KEYS = ["role", "content"] as const;

/**
 * 宽容读取（Tolerant Reader，Fowler 2011）：调用方键名的大小写与接口文档不同时（.NET 不设命名策略就按 C# 属性名
 * 输出 PascalCase），对已知键按不区分大小写对上，接口字段不变。只动我们读取的已知键：caseState 顶层、patient、
 * hisRecord 与其 fields、conversation 各项；生命体征键（T/P/R/BP）与病历中文键原样保留。
 * renamed 列出被改名的路径（不含内容），供服务端记遥测。
 */
export function canonicalizeInputKeyCase(value: unknown): { value: unknown; renamed: string[] } {
  const renamed: string[] = [];
  const top = withCanonicalKeyCase(value, Object.keys(CaseStateInputSchema.shape), "caseState", renamed);
  if (!top || typeof top !== "object" || Array.isArray(top)) return { value: top, renamed };
  const record = { ...(top as Record<string, unknown>) };
  record.patient = withCanonicalKeyCase(record.patient, PATIENT_INPUT_KEYS, "caseState.patient", renamed);
  const his = withCanonicalKeyCase(record.hisRecord, Object.keys(HisRecordInputSchema.shape), "caseState.hisRecord", renamed);
  if (his && typeof his === "object" && !Array.isArray(his)) {
    const hisRecord = { ...(his as Record<string, unknown>) };
    hisRecord.fields = withCanonicalKeyCase(hisRecord.fields, Object.keys(HisFieldsInputSchema.def.innerType.shape), "caseState.hisRecord.fields", renamed);
    record.hisRecord = hisRecord;
  }
  if (Array.isArray(record.conversation)) {
    record.conversation = record.conversation.map((item, index) =>
      withCanonicalKeyCase(item, CONVERSATION_ITEM_KEYS, `caseState.conversation[${index}]`, renamed));
  }
  for (const key of ["patient", "hisRecord", "conversation"]) if (record[key] === undefined) delete record[key];
  return { value: record, renamed };
}

/**
 * 登记年龄为 0 岁（第一〇八轮）：病历没有婴儿写法、却有成人证据时，按年龄未提供处理（剂量不按新生儿折算）；
 * 两者都没有时照旧按新生儿折算。两种情形都写进 inputDiagnostics.ageZero，安全闸门据此提示核对年龄。见 age-zero-plausibility.ts。
 */
function withAgeZeroCheck(state: CaseState): CaseState {
  if (state.patient?.age !== 0) return state;
  const text = [
    state.chiefComplaint, state.pastHistory, state.medicationHistory, state.allergyHistory, state.patient?.occupation,
    ...Object.values(state.symptoms || {}).map((value) => typeof value === "string" ? value : ""),
  ].filter(Boolean).join("\n");
  const disposition = ageZeroDisposition(text, state.vitals);
  if (disposition === "infant") return state;
  return {
    ...state,
    patient: disposition === "disregarded" ? { ...state.patient, age: undefined } : state.patient,
    inputDiagnostics: { ...(state.inputDiagnostics || {}), ageZero: disposition },
  };
}

function normalizeConversation(value: unknown): CaseState["conversation"] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => recordValue(item))
    .map((item) => {
      // 键名与取值都不区分大小写：.NET 调用方按 C# 属性名输出 Role/Content（2026-10-26 甲方 00000239 一次开方请求整段问答因此被丢）。
      const rawRole = stringValue(caseInsensitiveField(item, "role"))?.toLowerCase();
      const role = rawRole === "assistant" ? "assistant" : rawRole === "user" ? "user" : undefined;
      const content = stringValue(caseInsensitiveField(item, "content"), MAX_CONVERSATION_CHARS);
      return role && content ? { role, content } : null;
    })
    .filter((item): item is CaseState["conversation"][number] => Boolean(item))
    .slice(-MAX_CONVERSATION_ITEMS);
}

function normalizeTongueDx(value: unknown): TongueDiagnosisResult | undefined {
  const parsed = TongueDxSchema.safeParse(value);
  if (!parsed.success) return undefined;
  const dx = parsed.data;
  const issues = dx.quality.issues || [];
  const needRetake =
    dx.quality.score < 0.6 ||
    issues.some((item) => /not_a_tongue|tongue_not_fully_extended|blurry|too_dark|too_bright|missing_tongue|模糊|过暗|过曝|未完整/.test(item));
  const summaryText = stringValue(dx.summaryText, 1200) || "";
  return {
    ...dx,
    quality: { ...dx.quality, needRetake },
    clinicalEvidenceLevel: needRetake ? "insufficient" : dx.clinicalEvidenceLevel,
    summaryText,
  };
}

function normalizeFaceCapture(value: unknown): FaceCaptureResult | undefined {
  const parsed = FaceCaptureSchema.safeParse(value);
  if (!parsed.success) return undefined;
  const face = parsed.data;
  return {
    ...face,
    updatedAt: face.updatedAt || new Date().toISOString(),
    clinicalEvidenceLevel: face.quality.needRetake ? "insufficient" : face.clinicalEvidenceLevel,
  };
}

/**
 * 受治理术语归一（clinical-terminology.withCanonicalClinicalTerminology）由调用方传入，本模块不引术语表
 *（2026-12-13 前端包拆分：本模块在浏览器闭包里，术语表约 6MB）。
 *
 * - 服务端读入、生成、签名与交付一律经 reasoning-terminology.server.ts 的同名函数，它把归一传进来，
 *   发生的位置与拆分前逐字节相同：schema 解析之后、派生把握度与说明之前。
 * - 不传时不做术语归一，用于浏览器：页面以服务端签名结果为准，不在浏览器里再归一一遍。
 *   服务端交付的载荷本身已是归一后的结果（签名前最后一步就是本函数），scripts/test-rebuild-signed-display.mjs 钉着等价。
 */
export type ReasoningTerminology = (reasoning: z.infer<typeof ReasoningV2Schema>) => z.infer<typeof ReasoningV2Schema>;

export function normalizeReasoningV2(value: unknown, terminology?: ReasoningTerminology): ClinicalReasoningResultV2 | undefined {
  const parsed = ReasoningV2Schema.safeParse(value);
  if (!parsed.success) return undefined;
  const normalized = terminology ? terminology(parsed.data) : parsed.data;
  const syndromeBasis = normalized.overview.primarySyndromeBasis || [];
  const syndromeResolution = normalized.overview.primarySyndromeResolution
    || (normalized.overview.primarySyndrome.trim() && syndromeBasis.length > 0 ? "resolved" : "bounded");
  const location = normalized.pathogenesis.locationDifferentiation;
  const locationResolution = location.resolution
    || (location.items.length === 0 ? "unresolved" : (location.details?.length || 0) > 0 ? "resolved" : "bounded");
  const nature = normalized.pathogenesis.natureDifferentiation;
  const natureResolution = nature.resolution
    || (nature.items.length === 0 && !(nature.rootDeficiency?.length || nature.branchExcess?.length)
      ? "unresolved"
      : nature.basis?.trim() ? "resolved" : "bounded");
  const rewriteReasons = rewriteAllowed("dt.resolutionReasons");
  // 这些是本函数旧版写出的整字段默认说明，不能当作模型按本例写的说明沿用；从当前条目和依据重新生成。
  const syndromeReason = /目前只有\d+条病历依据支持/u.test(normalized.overview.primarySyndromeResolutionReason || "") ? undefined : normalized.overview.primarySyndromeResolutionReason;
  const locationReason = /目前只有\d+条病历依据支持/u.test(location.resolutionReason || "") ? undefined : location.resolutionReason;
  // 本函数旧版写出的「…的病历依据尚待逐项核实」（第四十七轮终测逐字复核判机械句 25 处）同样不沿用。
  const natureReason = /^病性“[^”]*”(?:缺少可回溯的病历依据|的病历依据尚待逐项核实)$/u.test(nature.resolutionReason || "") ? undefined : nature.resolutionReason;
  return {
    ...normalized,
    overview: {
      ...normalized.overview,
      primarySyndromeResolution: syndromeResolution,
      primarySyndromeBasis: syndromeBasis,
      primarySyndromeResolutionReason: !rewriteReasons ? normalized.overview.primarySyndromeResolutionReason : syndromeReason
        || (syndromeResolution === "resolved"
          ? undefined
          : `证型“${normalized.overview.primarySyndrome || "未定"}”${syndromeBasis.length > 0 ? "尚待复诊进一步核实" : "尚缺直接的病历依据"}`),
    },
    pathogenesis: {
      ...normalized.pathogenesis,
      locationDifferentiation: {
        ...location,
        resolution: locationResolution,
        resolutionReason: !rewriteReasons ? location.resolutionReason : locationReason
          || (locationResolution === "resolved"
            ? undefined
            : locationResolution === "bounded"
              ? location.details?.some((detail) => detail.basis.trim()) && location.items.every((item) => location.details?.some((detail) => detail.location === item && detail.basis.trim()))
                ? undefined
                : location.details?.some((detail) => detail.basis.trim())
                  ? `病位“${[...new Set(location.items.filter((item) => !location.details?.some((detail) => detail.location === item && detail.basis.trim())))].join("、")}”尚待核实`
                  : `病位“${location.items.join("、")}”尚缺直接的病历依据`
              : "病历里没有可以支持病位判断的依据"),
      },
      natureDifferentiation: {
        ...nature,
        resolution: natureResolution,
        resolutionReason: !rewriteReasons ? nature.resolutionReason : natureReason
          || (natureResolution === "resolved"
            ? undefined
            : natureResolution === "bounded"
              // 有逐字依据时不写说明（「依据尚待逐项核实」就挨着列出的依据，复核判机械句）；具体待核实的一项由交付面按模型点名的写。
              ? nature.basis?.trim() ? undefined : `病性“${[...new Set([...nature.items, ...(nature.rootDeficiency || []), ...(nature.branchExcess || [])])].join("、")}”尚缺直接的病历依据`
              : "病历里没有可以支持病性判断的依据"),
      },
    },
    therapy: {
      ...normalized.therapy,
      overallMethod: normalized.therapy.overallMethod || normalized.overview.overallTherapy,
    },
  };
}

export function reasoningV2SchemaIssueCode(value: unknown): string | undefined {
  const parsed = ReasoningV2Schema.safeParse(value);
  if (parsed.success) return undefined;
  const first = parsed.error.issues[0];
  const path = first?.path.map((part) => String(part).replace(/[^a-zA-Z0-9_-]/g, "_")).join("_") || "root";
  return `${first?.code || "invalid"}_${path}`.slice(0, 180);
}

function firstText(...values: unknown[]): string | undefined {
  for (const value of values) {
    const text = stringValue(value);
    if (text) return text;
  }
  return undefined;
}

function normalizeLastError(value: unknown): CaseState["lastError"] {
  const raw = recordValue(value);
  const phase = PhaseSchema.safeParse(raw.phase);
  const message = stringValue(raw.message, 2_000);
  return phase.success && message ? { phase: phase.data, message } : undefined;
}

function normalizeEncounterScopeConfirmation(value: unknown): CaseState["encounterScopeConfirmation"] {
  const raw = recordValue(value);
  const sourceFingerprint = stringValue(raw.sourceFingerprint, 128);
  const confirmedAt = stringValue(raw.confirmedAt, 64);
  if (!sourceFingerprint || !confirmedAt || !Number.isFinite(Date.parse(confirmedAt))) return undefined;
  return { sourceFingerprint, confirmedAt };
}

function normalizeEmergencyClearance(value: unknown): CaseState["emergencyClearance"] {
  const raw = recordValue(value);
  const redFlagFingerprint = stringValue(raw.redFlagFingerprint, 96);
  const confirmedAt = stringValue(raw.confirmedAt, 64);
  const assessmentSummary = stringValue(raw.assessmentSummary, 1_000);
  const contractSignature = stringValue(raw.contractSignature, 96);
  // 逐条处置留痕缺失或非法 ⇒ 整份凭证判为缺省。这一处的 fail-closed 方向与系统别处相反：
  // 凭证 = 解除约束，因此「解析不出」只能是「不解除」，不能是「按老形态放行」。
  const findings = normalizeEmergencyClearanceAttestations(raw.findings);
  if (
    !redFlagFingerprint ||
    !confirmedAt ||
    !assessmentSummary ||
    !contractSignature ||
    !findings ||
    assessmentSummary.length < 12 ||
    !/^hmac-sha256:[a-f0-9]{64}$/i.test(contractSignature) ||
    !Number.isFinite(Date.parse(confirmedAt))
  ) return undefined;
  return { redFlagFingerprint, confirmedAt, assessmentSummary, findings, contractSignature };
}

function normalizeWarningAcknowledgement(value: unknown): CaseState["warningAcknowledgement"] {
  const raw = recordValue(value);
  const warningLevel = raw.warningLevel;
  const acknowledgedAt = stringValue(raw.acknowledgedAt, 64);
  const reportFingerprint = stringValue(raw.reportFingerprint, 96);
  const exportMode = raw.exportMode;
  if (
    (warningLevel !== "L2" && warningLevel !== "L3" && warningLevel !== "L4") ||
    !acknowledgedAt ||
    !reportFingerprint ||
    !Number.isFinite(Date.parse(acknowledgedAt)) ||
    (exportMode !== "full_advisory_report" && exportMode !== "non_dose_risk_report")
  ) return undefined;
  return {
    warningLevel,
    acknowledgedAt,
    reportFingerprint,
    reason: stringValue(raw.reason, 500),
    exportMode,
  };
}

function likelyHisRecordText(value: string | undefined): boolean {
  if (!value) return false;
  return value.includes("\n") && /(患者信息|主诉|现病史|既往史|过敏史|用药史|生命体征|舌象|脉象)/.test(value);
}

function mergeHisVitals(inputVitals: unknown, fields: HisRecordSnapshot["fields"]): Record<string, unknown> {
  const vitals = { ...recordValue(inputVitals) };
  const sourceConflicts = Array.isArray(vitals.sourceConflicts)
    ? vitals.sourceConflicts.map((item) => stringValue(item)).filter((item): item is string => Boolean(item))
    : [];
  const preserveConflictingInput = (label: string, hisValue: string | undefined, keys: string[]) => {
    if (!hisValue) return;
    const comparable = (text: string) => text.normalize("NFKC").replace(/[\s，,；;：:]/g, "").toLowerCase();
    for (const key of keys) {
      const inputValue = stringValue(vitals[key]);
      if (!inputValue || comparable(inputValue) === comparable(hisValue)) continue;
      sourceConflicts.push(`顶层${label}(${key}):${inputValue}；HIS${label}:${hisValue}`);
    }
  };
  preserveConflictingInput("体温T", fields.vitalsT, ["temperature", "T", "temp"]);
  preserveConflictingInput("脉搏P", fields.vitalsP, ["pulse", "P", "HR", "heartRate"]);
  preserveConflictingInput("呼吸R", fields.vitalsR, ["respiration", "R", "RR", "respiratoryRate"]);
  preserveConflictingInput("血压BP", fields.vitalsBP, ["bloodPressure", "BP", "bp"]);
  if (fields.vitalsT) {
    vitals.temperature = fields.vitalsT;
  }
  if (fields.vitalsP) {
    vitals.pulse = fields.vitalsP;
  }
  if (fields.vitalsR) {
    vitals.respiration = fields.vitalsR;
  }
  if (fields.vitalsBP) {
    vitals.bloodPressure = fields.vitalsBP;
  }
  if (fields.vitalsDetail) vitals.detail = fields.vitalsDetail;
  if (sourceConflicts.length > 0) vitals.sourceConflicts = [...new Set(sourceConflicts)];
  return vitals;
}

/**
 * symptoms 允许直接给一段自由文本或一组自由文本。
 *
 * 对外接口文档 :159 写的就是 `symptoms: string`，示例与另外两处写的是 object，而代码
 * 只认 object：`recordValue("胸痛伴大汗…")` 返回 `{}`，整段现病史**无声消失**，请求照常 200、
 * 无任何告警。实测差别不是「少一段文字」而是红旗等级：
 *   symptoms=object → 红旗「胸痛/胸闷伴大汗、放射痛或气促」
 *   symptoms=string → 红旗降级为「…即使暂未记录伴随症状…」的弱档
 * 主诉写得平淡、关键描述全放 symptoms 字符串里时，这条就从「红旗降级」变成「红旗完全漏检」。
 *
 * 归一到 presentHistory：它是本仓库现病史的既有键（result-display-policy、
 * buildEvidenceQuery、临床接地文本都读它），不新造键，也就不需要下游各自适配。
 * HIS 的 xianbingshi 仍然优先——它是结构化字段、权威度更高；此时自由文本不丢弃，
 * 而是并入 extraText，绝不出现「因为有更权威的字段，所以把这段扔了」。
 */
function mergeHisSymptoms(inputSymptoms: unknown, fields: HisRecordSnapshot["fields"]): Record<string, unknown> {
  const freeText = typeof inputSymptoms === "string"
    ? inputSymptoms.trim()
    : Array.isArray(inputSymptoms)
      ? inputSymptoms.filter((item): item is string => typeof item === "string" && Boolean(item.trim()))
          .map((item) => item.trim()).join("；")
      : "";
  const symptoms = { ...recordValue(inputSymptoms) };
  if (freeText) symptoms.presentHistory = freeText.slice(0, 20_000);
  const carriedFreeText = freeText && fields.xianbingshi && fields.xianbingshi !== freeText ? freeText : "";
  if (fields.xianbingshi) symptoms.presentHistory = fields.xianbingshi;
  if (fields.fuzhuJiancha) symptoms.exams = fields.fuzhuJiancha;
  if (fields.extraText || carriedFreeText) {
    symptoms.extraText = [fields.extraText, carriedFreeText].filter(Boolean).join("\n");
  }
  if (fields.tcmDetail) symptoms.tcmDetail = fields.tcmDetail;
  return symptoms;
}

/**
 * 接口调用方（无 hisRecord）把病历放在 symptoms 的中文键下时，归到系统读取的规范槽位
 *（见 followup-conversation.ts 的 RECORD_SYMPTOM_KEY_SLOTS）。顶层已有值时不覆盖：两处写法不同就都保留。
 */
function liftRecordStyleSymptoms(symptoms: Record<string, unknown>): {
  symptoms: Record<string, unknown>;
  lifted: Partial<Record<"pastHistory" | "allergyHistory" | "medicationHistory" | "tongue" | "pulse" | "chiefComplaint", string>>;
} {
  const next: Record<string, unknown> = {};
  const lifted: Partial<Record<"pastHistory" | "allergyHistory" | "medicationHistory" | "tongue" | "pulse" | "chiefComplaint", string>> = {};
  for (const [key, value] of Object.entries(symptoms)) {
    const slot = RECORD_SYMPTOM_KEY_SLOTS[key.trim()];
    const text = typeof value === "string" ? value.trim() : "";
    if (!slot || !text) {
      next[key] = value;
      continue;
    }
    if (slot === "presentHistory" || slot === "exams") {
      if (next[slot] == null && symptoms[slot] == null) next[slot] = text;
      else next[key] = value;
      continue;
    }
    if (lifted[slot] == null) lifted[slot] = text;
    else next[key] = value;
  }
  return { symptoms: next, lifted };
}

/** 生命体征只认字符串与数值；序列化残留（如 .NET 的 {"ValueKind":3}）按未提供处理，不让它变成一个裸数字进入闸门。 */
function scrubNonScalarVitals(vitals: Record<string, unknown>): Record<string, unknown> {
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(vitals)) {
    if (value == null) continue;
    if (typeof value === "string" || typeof value === "number") next[key] = value;
    else if (key === "sourceConflicts" && Array.isArray(value)) next[key] = value;
  }
  return next;
}

/**
 * 病例里的三份推理按 normalizeReasoningV2 的同一口径归一；terminology 的含义见 normalizeReasoningV2。
 *
 * readClinicalFacts 是读病例里那份语义事实对象（clinicalFacts）的函数（2026-12-13 前端包拆分：本模块在浏览器闭包里，
 * 不再引 clinical-facts.ts 及其极性判定与分诊词表）：
 * - 服务端读入病例一律经 reasoning-terminology.server.ts 的同名函数，它传入 clinical-facts.parseClinicalFacts，
 *   与拆分前逐字节相同；
 * - 不传时用结构读取（clinical-facts-shape.readClinicalFactsShape）：字段、枚举与配对校验同 parseClinicalFacts，
 *   只是不做「急症证据下限」那一步服务端判定。用于浏览器，以及浏览器与服务端必须同口径的显示材料
 *   （warning-display-binding、followup-display-state-core）。等价范围与反证见 scripts/test-rebuild-signed-display.mjs F 节。
 */
export function normalizeCaseStateInput(
  value: unknown,
  terminology?: ReasoningTerminology,
  readClinicalFacts: ClinicalFactsReader = readClinicalFactsShape,
): CaseState | null {
  const parsed = CaseStateInputSchema.safeParse(canonicalizeInputKeyCase(value).value);
  if (!parsed.success) return null;
  const input = parsed.data;
  // M02 is a single information-gain decision, not a questionnaire loop. Legacy/external snapshots
  // are normalized here so no restored case can reopen a second or third follow-up round.
  const maxQuestionRounds = 1;
  const base = createInitialCaseState({ maxQuestionRounds });
  const normalizedHisRecord = normalizeHisRecord(input.hisRecord, stringValue(input.id) || base.id);
  const id = stringValue(input.id) || normalizedHisRecord?.caseId || base.id;
  const hisRecord = normalizedHisRecord ? { ...normalizedHisRecord, caseId: normalizedHisRecord.caseId || id } : undefined;
  const fields = hisRecord?.fields || {};
  const topCapabilityRestricted = Object.prototype.hasOwnProperty.call(input, "clinicTreatmentCapabilities");
  const hisCapabilityRestricted = Object.prototype.hasOwnProperty.call(fields, "clinicTreatmentCapabilities");
  const capabilityRestrictions = [
    ...(topCapabilityRestricted ? [parseTcmTreatmentCapabilities(input.clinicTreatmentCapabilities)] : []),
    ...(hisCapabilityRestricted ? [parseTcmTreatmentCapabilities(fields.clinicTreatmentCapabilities)] : []),
  ];
  const clinicTreatmentCapabilities = capabilityRestrictions.length === 0
    ? undefined
    : capabilityRestrictions.slice(1).reduce(
        (allowed, restriction) => allowed.filter((item) => restriction.includes(item)),
        capabilityRestrictions[0],
      );
  const patient = recordValue(input.patient);
  const rawChiefComplaint = stringValue(input.chiefComplaint);
  const chiefComplaint = fields.zhushu ||
    (rawChiefComplaint && !likelyHisRecordText(rawChiefComplaint) ? rawChiefComplaint : undefined) ||
    rawChiefComplaint ||
    "";
  const normalizedTongueDx = normalizeTongueDx(input.tongueDx);
  const rawTongueDx = recordValue(input.tongueDx);
  const rawTongueQuality = recordValue(rawTongueDx.quality);
  const rawTongueIssues = Array.isArray(rawTongueQuality.issues) ? rawTongueQuality.issues.map((item) => String(item)) : [];
  const normalizedReasoningV2 = normalizeReasoningV2(input.reasoningV2, terminology);
  const normalizedReasoningDiagnose =
    normalizeReasoningV2(input.reasoningDiagnose, terminology) ||
    (normalizedReasoningV2?.stage === "diagnose" ? normalizedReasoningV2 : undefined);
  const normalizedReasoningPrescribe =
    normalizeReasoningV2(input.reasoningPrescribe, terminology) ||
    (normalizedReasoningV2?.stage === "prescribe" ? normalizedReasoningV2 : undefined);
  const tongueImageRejected =
    normalizedTongueDx?.quality.needRetake === true ||
    rawTongueQuality.needRetake === true ||
    ((numberValue(rawTongueQuality.score) ?? 1) < 0.6) ||
    rawTongueIssues.some((item) => /not_a_tongue|tongue_not_fully_extended|blurry|too_dark|too_bright|missing_tongue|模糊|过暗|过曝|未完整/.test(item));
  const manualTongueFromHis = firstText(fields.tcmTongue);
  const mergedSymptoms = mergeHisSymptoms(input.symptoms, fields);
  // 病历式中文键只在没有 HIS 快照时归位：有快照时 fields 就是病历，symptoms 不是病历来源。
  const recordStyle = hisRecord ? { symptoms: mergedSymptoms, lifted: {} } : liftRecordStyleSymptoms(mergedSymptoms);
  // 顶层已有不同写法时，把 symptoms 里那一份原样留在 symptoms（不丢信息，也不覆盖顶层）。
  for (const [slot, top] of [
    ["pastHistory", stringValue(input.pastHistory)],
    ["allergyHistory", stringValue(input.allergyHistory)],
    ["medicationHistory", stringValue(input.medicationHistory)],
    ["tongue", stringValue(input.tongue)],
    ["pulse", stringValue(input.pulse)],
    ["chiefComplaint", rawChiefComplaint],
  ] as const) {
    const liftedValue = (recordStyle.lifted as Record<string, string | undefined>)[slot];
    if (top && liftedValue && top.trim() !== liftedValue) {
      const label = Object.entries(RECORD_SYMPTOM_KEY_SLOTS).find(([, value]) => value === slot)?.[0] || slot;
      recordStyle.symptoms[label] = liftedValue;
    }
  }
  const followup = stripFollowupSkipMessages(normalizeConversation(input.conversation));
  const followupView = followupConversationView(followup.conversation);
  const answeredTonguePulse = answeredFollowupTonguePulse(followupView);
  const inferredQuestionOutcome = followupView.answers.length > 0 ? "answered" as const : followup.skipped ? "skipped" as const : undefined;

  return withAgeZeroCheck({
    ...base,
    id,
    customerId: parseCustomerId(input.customerId),
    phase: input.phase || base.phase,
    patient: {
      name: undefined,
      sex: firstText(fields.sex, patient.sex),
      age: ageValue(fields.age) ?? ageValue(patient.age),
      occupation: stringValue(patient.occupation),
    },
    chiefComplaint: chiefComplaint || recordStyle.lifted.chiefComplaint || "",
    symptoms: recordStyle.symptoms,
    tongue: tongueImageRejected ? manualTongueFromHis : firstText(fields.tcmTongue, input.tongue, recordStyle.lifted.tongue, answeredTonguePulse.tongue),
    pulse: firstText(fields.tcmPulse, input.pulse, recordStyle.lifted.pulse, answeredTonguePulse.pulse),
    faceNote: firstText(fields.tcmFace, input.faceNote),
    tongueImageDesc: tongueImageRejected ? undefined : stringValue(input.tongueImageDesc),
    tongueDx: tongueImageRejected ? undefined : normalizedTongueDx,
    faceCapture: normalizeFaceCapture(input.faceCapture),
    vitals: scrubNonScalarVitals(mergeHisVitals(input.vitals, fields)),
    pastHistory: firstText(fields.jiwangshi, input.pastHistory, recordStyle.lifted.pastHistory),
    medicationHistory: firstText(fields.yongyaoshi, input.medicationHistory, recordStyle.lifted.medicationHistory),
    allergyHistory: firstText(fields.guomin, input.allergyHistory, recordStyle.lifted.allergyHistory),
    tcmLineagePreference: resolveLineageCode(firstText(fields.tcmLineagePreference, input.tcmLineagePreference)),
    herbCountPreference: normalizeHerbCountPreference(input.herbCountPreference),
    clinicTreatmentCapabilities,
    clinicTreatmentCapabilitiesRestricted: capabilityRestrictions.length > 0,
    hisRecord,
    safetyGate: normalizeSafetyGate(input.safetyGate),
    clinicalFacts: readClinicalFacts(input.clinicalFacts) || undefined,
    encounterScopeConfirmation: normalizeEncounterScopeConfirmation(input.encounterScopeConfirmation),
    emergencyClearance: normalizeEmergencyClearance(input.emergencyClearance),
    warningAcknowledgement: normalizeWarningAcknowledgement(input.warningAcknowledgement),
    completeness: normalizeCompleteness(input.completeness),
    // 调用方没有回传追问轮次时，从 conversation 里的作答/跳过推断：追问已经发生过，不再提示「建议补充一轮追问」。
    questionRounds: Math.min(Math.max(numberValue(input.questionRounds) ?? (inferredQuestionOutcome ? 1 : 0), 0), maxQuestionRounds),
    maxQuestionRounds,
    questionOutcome: input.questionOutcome === "answered" || input.questionOutcome === "skipped" || input.questionOutcome === "not_needed"
      ? input.questionOutcome
      : inferredQuestionOutcome,
    conversation: followup.conversation,
    ...(followup.unconfirmedFollowupQuestions.length ? { unconfirmedFollowupQuestions: followup.unconfirmedFollowupQuestions } : {}),
    diagnosis: stringValue(input.diagnosis, MAX_MODEL_OUTPUT_CHARS),
    prescription: stringValue(input.prescription, MAX_MODEL_OUTPUT_CHARS),
    riskAssessment: stringValue(input.riskAssessment, MAX_MODEL_OUTPUT_CHARS),
    followupTimeline: normalizeFollowupTimeline(input.followupTimeline),
    previousResult: normalizePreviousResult(input.previousResult),
    auditAdvisory: normalizeAuditAdvisory(input.auditAdvisory),
    reasoningDiagnose: normalizedReasoningDiagnose,
    reasoningPrescribe: normalizedReasoningPrescribe,
    reasoningV2: normalizedReasoningV2 || normalizedReasoningPrescribe || normalizedReasoningDiagnose,
    prescriptionRevision: normalizePrescriptionRevision(input.prescriptionRevision),
    skipDifferentiationGate: input.skipDifferentiationGate === true ? true : undefined,
    safetyLocked: input.safetyLocked === true,
    lastError: normalizeLastError(input.lastError),
  });
}
