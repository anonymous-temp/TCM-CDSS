import assert from "node:assert/strict";
import { createJiti } from "jiti";

// 本套件验证的是安全门/就诊目标门的**机制**（红旗判定、指纹确认、过期指纹拒绝、非剂量合同
// 渲染）。安全门只有一种处置口径（甲方 2026-08-01「提示不拦截」；block 回退档 2026-09-25 删除），
// 所以这里测的就是生产行为：检测照常、剂量按独立硬边界与红旗剂量轴收回、流程不被拦截。
const TEST_CUSTOMER_ID = "test-hospital";

const jiti = createJiti(import.meta.url, { alias: { "@": `${process.cwd()}/src`, "server-only": "/dev/null" } });
const {
  buildSafetyLimitedDiagnosis,
  buildSafetyLimitedDiagnosisReasoning,
  buildSafetyLimitedPrescription,
  isNonDosePrescriptionText,
  buildSafetyLimitedRisk,
  deriveOperationalCompleteness,
  derivePrescriptionPermission,
  deriveSafetyLocked,
  highRiskDoseBoundaryReasons,
  safetyGateForLimitedDiagnosisFallback,
  withSafetyGate,
} = await jiti.import("../src/lib/diagnosis-safety.ts");
const { buildHisAiSchemePayload } = await jiti.import("../src/lib/his-scheme.ts");

const base = {
  id: "permission-case",
  customerId: TEST_CUSTOMER_ID,
  phase: "done",
  patient: { sex: "男", age: 42 },
  chiefComplaint: "入睡困难伴多梦2个月",
  symptoms: { presentHistory: "近2个月每晚入睡需1小时以上，多梦易醒，每周至少5晚，白天疲乏" },
  tongue: "舌淡，苔薄白",
  pulse: "脉细",
  allergyHistory: "否认药物及食物过敏",
  medicationHistory: "否认当前用药",
  pastHistory: "否认明显打鼾、目击呼吸暂停及日间嗜睡，无高血压病史",
  vitals: { temperature: "36.6℃", pulse: "72次/分", respiration: "18次/分", bloodPressure: "118/76mmHg" },
  conversation: [],
  completeness: { level: "C", redFlag: 0, infoGain: 0.8, managementImpact: 0.8, answerability: 0.8 },
  questionRounds: 1,
  maxQuestionRounds: 1,
  diagnosis: "## 西医诊断\n失眠障碍待临床确认\n\n## 中医证候\n心脾两虚证\n\n## 总体病机\n心脾两虚，神失所养。",
  prescription: "## 中药饮片候选处方\n归脾汤加减\n| 药味 | 剂量 |\n|---|---|\n| 党参 | 10g |\n| 炒白术 | 10g |\n\n## 西药/中成药方案\n本例暂不推荐具体西药或中成药。",
  riskAssessment: "## 合理用药审方\n未发现明确禁忌，仍需医生复核。\n\n## 随访计划\n一周后复诊。",
};

function permission(state) {
  return derivePrescriptionPermission(withSafetyGate(state));
}

assert.deepEqual(permission(base), {
  candidateMode: "full_dose",
  formalAdoption: "eligible_after_doctor_confirmation",
  reasons: [],
});

const sparse = { ...base, patient: {}, symptoms: {}, tongue: undefined, pulse: undefined, allergyHistory: undefined, medicationHistory: undefined, vitals: {} };
const sparsePermission = permission(sparse);
assert.equal(sparsePermission.candidateMode, "limited_dose", "完成一轮追问后，患者仍无法补充时应继续生成有限信息候选");
assert.equal(sparsePermission.formalAdoption, "eligible_after_doctor_confirmation", "普通信息不足不得阻断医生流程，但必须要求医生确认未知边界");

const sparseScheme = buildHisAiSchemePayload(withSafetyGate(sparse));
assert.ok(sparseScheme.prescriptions.herbal.length > 0, "追问后有限候选仍应在 HIS 方案中可见");
assert.equal(sparseScheme.writeBackPolicy.allowSingleItemAdoption, true);
assert.equal(sparseScheme.candidateStatus, "valid");

// 初始 A/B 级病例（尚未追问）：追问是增强手段而不是门槛——按有限信息生成候选，
// 理由里明确建议补一轮追问；正式采纳仍须医生逐项确认未知边界。
const sparseBeforeFollowup = { ...sparse, questionRounds: 0 };
assert.deepEqual(permission(sparseBeforeFollowup), {
  candidateMode: "limited_dose",
  formalAdoption: "eligible_after_doctor_confirmation",
  reasons: ["当前病历关键信息覆盖有限，候选按有限信息生成；建议补充一轮追问以提高信心"],
}, "初始A/B级病例不拦截：有限信息候选 + 建议追问，不得升格为 full_dose，也不得退回非剂量拦截");

for (const [id, chiefComplaint, presentHistory] of [
  ["BO02", "感冒", ""],
  ["BO04", "头痛<script>alert(1)</script>", ""],
  ["BO06", "失眠", "患者\n含\r\n各种\t制表符\b退格"],
  ["BO10", "乏力", "null undefined NaN"],
]) {
  const state = {
    ...base,
    chiefComplaint,
    symptoms: presentHistory ? { presentHistory } : {},
    tongue: "舌淡，苔薄白",
    pulse: "脉细",
    completeness: { level: "C", redFlag: 1, infoGain: 1, managementImpact: 1, answerability: 1 },
    questionRounds: 0,
  };
  assert.equal(deriveOperationalCompleteness(state).level, "B", `${id}客户端伪造C级和默认舌脉不能绕过服务端信息量重算`);
  // 伪造的 C 级不得换来 full_dose：服务端重算为 B 后，首轮未追问只给有限信息候选。
  assert.equal(permission(state).candidateMode, "limited_dose", `${id}首轮未追问只能是有限信息候选`);
}

const advisoryOnly = {
  ...base,
  safetyGate: {
    status: "ready",
    allowDiagnosis: true,
    allowDosePrescription: true,
    action: "proceed",
    missingItems: [],
    redFlags: [],
    advisories: ["建议尽快复测血压；提示不阻断辅助推理。"],
    reasons: [],
  },
};
assert.equal(permission(advisoryOnly).candidateMode, "full_dose", "普通风险提示不得降低候选权限");

const auditAlert = {
  ...base,
  riskAssessment: "## 合理用药审方\nCRITICAL：需医生重点复核。",
  prescriptionRevision: {
    source: "herb_workbench",
    candidateIndex: 0,
    herbHash: "hash",
    auditedAt: new Date(0).toISOString(),
    auditResult: "BLOCK",
    highestRiskLevel: "CRITICAL",
    auditAvailable: true,
    needManualReview: true,
  },
};
assert.deepEqual(permission(auditAlert), permission(base), "审方只提供提示，不改变候选或正式采纳权限");

for (const pastHistory of [
  "妊娠8周",
  "现妊娠8周",
  "确认怀孕，孕10周",
  "高血压5年；目前妊娠12周",
  "既往史栏误填：确认怀孕，孕10周",
]) {
  const pregnancy = { ...base, patient: { sex: "女", age: 31 }, pastHistory };
  // 剂量一致化（用户 2026-10-26 决定 D4）：当前妊娠给剂量（药典孕妇禁用药由开方核对剔除），采纳前须医生确认，原因写妊娠。
  assert.equal(permission(pregnancy).candidateMode, "limited_dose", `当前妊娠给剂量、标为有限: ${pastHistory}`);
  assert.equal(permission(pregnancy).formalAdoption, "eligible_after_doctor_confirmation", `当前妊娠采纳前须医生确认: ${pastHistory}`);
  assert.match(permission(pregnancy).reasons.join("；"), /妊娠/, `当前妊娠必须列为原因: ${pastHistory}`);
}

for (const pastHistory of [
  "既往妊娠8周自然流产史",
  "妊娠史：曾怀孕8周后自然流产",
  "既往孕3产1",
  "曾经怀孕，现已终止妊娠",
]) {
  assert.doesNotMatch(
    permission({ ...base, patient: { sex: "女", age: 31 }, pastHistory }).reasons.join("；"),
    /已记录妊娠/,
    `明确历史妊娠不得误判为当前妊娠: ${pastHistory}`,
  );
}

// 儿童（2026-09-30 起）：年龄段可判 → 按年龄分数法折算，剂量不再收回；年龄段判不出 → 仍收回剂量。
const pediatric = { ...base, patient: { sex: "男", age: 8 } };
assert.notEqual(permission(pediatric).candidateMode, "non_dose_only", "8 岁儿童按年龄分数法出剂量，不再一律收回");
assert.equal(permission(pediatric).pediatricDose?.stage, "school", "8 岁 → 学龄期档");
assert.equal(permission(pediatric).pediatricDose?.fractionText, "2/3");
assert.match(permission(pediatric).pediatricDose?.fractionText ?? "", /2\/3/, "折算口径由 pediatricDose 携带（页面「儿童用药说明」与各药核对语读它）");
assert.doesNotMatch(permission(pediatric).reasons.join("；"), /年龄分数法/, "折算口径不是待确认项，不得混进「正式采纳前需确认」的原因清单（2026-09-30 回放曾出现）");
assert.equal(permission({ ...base, patient: { sex: "男", age: 42 } }).pediatricDose, undefined, "反证：成人没有儿童折算档位");
const pediatricUnknownStage = { ...base, patient: { sex: "男" }, chiefComplaint: "患儿咳嗽痰多3天" };
assert.equal(permission(pediatricUnknownStage).candidateMode, "non_dose_only", "反证：只写「患儿」、无数值年龄 → 无法折算，仍收回剂量（绝不退化为成人剂量）");
assert.match(permission(pediatricUnknownStage).reasons.join("；"), /儿童年龄段无法判定/);

for (const [label, patch] of [
  ["CKD4期", { pastHistory: "慢性肾脏病4期，近期eGFR 24mL/min" }],
  ["心衰", { pastHistory: "慢性心力衰竭，EF35%" }],
  ["抗凝", { medicationHistory: "当前口服华法林3mg，每日一次" }],
  ["免疫抑制", { medicationHistory: "当前服用他克莫司1mg，每日2次" }],
  ["糖尿病足", { pastHistory: "2型糖尿病，当前右足溃疡，诊断糖尿病足" }],
  ["活动期自身免疫病", { pastHistory: "系统性红斑狼疮活动期，近期皮疹及关节痛加重" }],
]) {
  const governedState = withSafetyGate({ ...base, ...patch });
  const result = derivePrescriptionPermission(governedState);
  // 剂量一致化（D4）：给剂量，按人群剔除相冲药（开方核对），采纳前须医生确认，复诊第一步专科评估；原因照列。
  assert.equal(result.candidateMode, "limited_dose", `${label}给剂量、标为有限`);
  assert.equal(result.formalAdoption, "eligible_after_doctor_confirmation", `${label}采纳前须医生确认`);
  assert.ok(result.reasons.length > 0 && !result.reasons.some((reason) => /关键信息覆盖有限/.test(reason)), `${label}的原因必须是边界本身`);
}

for (const [label, patch] of [
  ["已排除肾功能不全", { pastHistory: "本次检查未发现肾功能不全，eGFR 92mL/min" }],
  ["既往已停抗凝", { medicationHistory: "两年前服用华法林，现已停用；当前否认其他用药" }],
  ["稳定自身免疫病", { pastHistory: "系统性红斑狼疮目前稳定，无近期复发或加重" }],
]) {
  assert.deepEqual(highRiskDoseBoundaryReasons(withSafetyGate({ ...base, ...patch })), [], `${label}不得被当前高风险规则误伤`);
}

const semanticUnavailable = {
  ...base,
  clinicalFacts: {
    redFlags: [],
    semanticStatus: "unavailable",
    unavailableReason: "timeout",
    sourceCoverage: "full",
    reviewStatus: "unavailable",
  },
};
// 剂量一致化（D4）：语义红旗复核超时不再收回剂量（同一病历一会儿有剂量一会儿没有，最随机的一个来源），采纳前请医生当面核对。
assert.equal(permission(semanticUnavailable).candidateMode, "limited_dose", "语义红旗筛查未完成：给剂量、标为有限");
assert.equal(permission(semanticUnavailable).formalAdoption, "eligible_after_doctor_confirmation");
assert.match(permission(semanticUnavailable).reasons.join("；"), /红旗语义复核未完成/);

const urgentActiveBleeding = {
  ...base,
  chiefComplaint: "这两天反复解少量黑便，目前精神和血压稳定",
  clinicalFacts: {
    redFlags: [{
      category: "gi_bleed",
      subject: "patient",
      status: "positive",
      urgency: "urgent",
      triageBasis: "urgent_review",
      quote: "反复解少量黑便",
    }],
    semanticStatus: "checked",
    reviewStatus: "checked",
    sourceCoverage: "full",
  },
};
const urgentGate = withSafetyGate(urgentActiveBleeding).safetyGate;
assert.equal(urgentGate?.status, "red_flag", "活动性黑便应按消化道出血风险进入急症分流");
// 剂量一致化（D4）：红旗也给剂量，红旗解除前不可采纳（活血化瘀药由开方核对剔除）。
assert.equal(permission(urgentActiveBleeding).candidateMode, "limited_dose", "活动性消化道出血：给剂量、标为有限");
assert.equal(permission(urgentActiveBleeding).formalAdoption, "blocked", "活动性消化道出血：红旗解除前不可采纳");

const emergency = {
  ...base,
  chiefComplaint: "当前持续胸痛30分钟未缓解",
  safetyGate: {
    status: "red_flag",
    allowDiagnosis: true,
    allowDosePrescription: false,
    action: "refer_or_emergency",
    missingItems: [],
    redFlags: ["疑似时间敏感性急性心血管事件"],
    reasons: ["请优先急诊评估"],
  },
};
assert.equal(permission(emergency).candidateMode, "limited_dose");
assert.equal(permission(emergency).formalAdoption, "blocked");

const emergencyLimited = buildSafetyLimitedDiagnosisReasoning(emergency, emergency.safetyGate);
assert.equal(emergencyLimited.stage, "diagnose");
assert.equal(emergencyLimited.overview.primarySyndrome, "症状级工作判断");
assert.equal(emergencyLimited.overview.primarySyndromeResolution, "unresolved");
assert.equal(emergencyLimited.overview.recommendedFormulaDirection, "");
assert.deepEqual(emergencyLimited.overview.recommendedFormulaNames, []);
assert.equal(emergencyLimited.pathogenesis.chain.length, 0);
assert.equal(emergencyLimited.formula, null);
assert.equal(emergencyLimited.overview.evidence.evidenceLevel, "deterministic_rule");
assert.match(emergencyLimited.management.redFlagLoop, /120/);

const exhaustedGate = {
  status: "needs_information",
  allowDiagnosis: false,
  allowDosePrescription: false,
  action: "complete_before_prescription",
  missingItems: ["稳定的证候与病机链"],
  redFlags: [],
  reasons: ["M03结构或临床复核未通过"],
};
const exhaustedLimited = buildSafetyLimitedDiagnosisReasoning(base, exhaustedGate);
assert.equal(exhaustedLimited.overview.primarySyndrome, "症状级工作判断");
assert.equal(exhaustedLimited.overview.primarySyndromeResolution, "unresolved");
assert.equal(exhaustedLimited.overview.recommendedFormulaDirection, "");
assert.deepEqual(exhaustedLimited.overview.recommendedFormulaNames, []);
assert.equal(exhaustedLimited.pathogenesis.chain.length, 0);
assert.equal(exhaustedLimited.formula, null);
assert.match(exhaustedLimited.overview.primarySyndromeResolutionReason, /未形成/);

// 签名 fallback 必须保留病例的真实红旗，同时追加「本轮为何未完成」的原因。
// 这一个合并点覆盖合同耗尽、时限、复核后驳回、上游不可用四类路由出口。
const mergedEmergencyFallback = safetyGateForLimitedDiagnosisFallback(emergency.safetyGate, exhaustedGate);
assert.equal(mergedEmergencyFallback.status, "red_flag");
assert.equal(mergedEmergencyFallback.allowDiagnosis, false);
assert.equal(mergedEmergencyFallback.allowDosePrescription, false);
assert.equal(mergedEmergencyFallback.action, "refer_or_emergency");
assert.deepEqual(mergedEmergencyFallback.redFlags, emergency.safetyGate.redFlags);
assert.ok(mergedEmergencyFallback.reasons.includes("请优先急诊评估"));
assert.ok(mergedEmergencyFallback.reasons.includes("M03结构或临床复核未通过"));
assert.ok(mergedEmergencyFallback.missingItems.includes("稳定的证候与病机链"));
const mergedEmergencyReasoning = buildSafetyLimitedDiagnosisReasoning(emergency, mergedEmergencyFallback, "deadline");
assert.equal(mergedEmergencyReasoning.overview.primarySyndrome, "症状级工作判断");
assert.equal(mergedEmergencyReasoning.overview.recommendedFormulaDirection, "");
assert.deepEqual(mergedEmergencyReasoning.overview.recommendedFormulaNames, []);
assert.equal(mergedEmergencyReasoning.formula, null);
assert.deepEqual(mergedEmergencyReasoning.westernDiagnosis.primary.supportingFacts, emergency.safetyGate.redFlags);
assert.equal(mergedEmergencyReasoning.clinicalReview?.unavailableReason, "deadline");
const mergedEmergencyDisplay = buildSafetyLimitedDiagnosis(emergency, mergedEmergencyFallback);
assert.match(mergedEmergencyDisplay, /疑似时间敏感性急性心血管事件/);
assert.match(mergedEmergencyDisplay, /立即.*急诊/);
assert.doesNotMatch(mergedEmergencyDisplay, /未识别明确急危重线索/);

assert.equal(
  safetyGateForLimitedDiagnosisFallback(base.safetyGate || withSafetyGate(base).safetyGate, exhaustedGate),
  exhaustedGate,
  "无红旗时应保留 fallback 自身的临床与服务原因",
);

const analysisIncompleteGate = {
  ...exhaustedGate,
  missingItems: ["本次辨病辨证结果完整性"],
  reasons: ["本次辨病辨证结果未通过完整性与临床一致性复核，本轮不生成剂量级候选。"],
};
const analysisIncompleteDisplay = buildSafetyLimitedDiagnosis(base, analysisIncompleteGate);
assert.match(analysisIncompleteDisplay, /当前已确认：[\s\S]*当前尚不能形成：[\s\S]*下一步：/);
assert.doesNotMatch(analysisIncompleteDisplay, /暂不生成|剂量级|当前未满足形成该项建议的条件西医/);
assert.match(analysisIncompleteDisplay, /本次未形成可复核的完整辨病辨证结果/);
assert.match(analysisIncompleteDisplay, /保留已录入病历并由医生人工判断/);
assert.doesNotMatch(analysisIncompleteDisplay, /(?:M03|模型输出|签名有限结果|左侧病历|底部补充框)/, "limited clinician output must not expose orchestration or layout jargon");
for (const limitedOutput of [
  buildSafetyLimitedPrescription(analysisIncompleteGate),
  buildSafetyLimitedRisk(analysisIncompleteGate),
]) {
  assert.match(limitedOutput, /当前已确认：[\s\S]*当前尚不能形成：[\s\S]*下一步：/);
  assert.doesNotMatch(limitedOutput, /暂不生成|剂量级|当前未满足形成该项建议的条件|处方建议候选处方/);
}

const noChief = { ...base, chiefComplaint: "" };
assert.equal(permission(noChief).candidateMode, "blocked");

// D7（2026-09-25）：his-scheme 的 canAdopt 从「status==="ready" ∧ formalAdoption 可采纳 ∧ 结构未失效」
// 收敛为 status==="ready"。依据：ready ⇒ !safetyLocked；safetyLocked = deriveSafetyLocked(state, {
// truncated, placeholderSource, contentMismatch: contentMismatch∨unaudited∨invalidDose })，而
// structurallyInvalid 恰是这五项之或。下面在代表性病例 × 五个结构开关的全部 32 种组合上验证：
// 凡未上锁，formalAdoption 必为可采纳、五个结构开关必全为假——被删的两项确实被蕴含。
{
  const representative = [
    ["常规剂量", base], ["稀疏病历", sparse], ["仅提示", advisoryOnly], ["审方提醒", auditAlert],
    ["儿科", pediatric], ["语义不可用", semanticUnavailable], ["活动性出血", urgentActiveBleeding],
    ["急症", emergency], ["缺主诉", noChief],
    ["妊娠", { ...base, patient: { sex: "女", age: 31 }, pastHistory: "孕12周" }],
  ];
  let unlockedSeen = 0;
  let lockedByPermission = 0;
  for (const [label, raw] of representative) {
    const state = withSafetyGate(raw);
    const formalAdoption = derivePrescriptionPermission(state).formalAdoption;
    if (formalAdoption === "blocked") lockedByPermission += 1;
    for (let mask = 0; mask < 32; mask += 1) {
      const flags = {
        truncatedOutput: Boolean(mask & 1), contentMismatch: Boolean(mask & 2), unauditedConcreteMedicine: Boolean(mask & 4),
        invalidStructuredDose: Boolean(mask & 8), placeholder: Boolean(mask & 16),
      };
      const structurallyInvalid = Object.values(flags).some(Boolean);
      const locked = deriveSafetyLocked(state, {
        truncated: flags.truncatedOutput,
        placeholderSource: flags.placeholder,
        contentMismatch: flags.contentMismatch || flags.unauditedConcreteMedicine || flags.invalidStructuredDose,
      });
      if (locked) continue;
      unlockedSeen += 1;
      assert.equal(formalAdoption, "eligible_after_doctor_confirmation", `${label}/${mask}: 未上锁 ⇒ 可采纳`);
      assert.equal(structurallyInvalid, false, `${label}/${mask}: 未上锁 ⇒ 结构未失效`);
    }
  }
  assert.ok(unlockedSeen > 0 && lockedByPermission > 0, `覆盖不足（未上锁 ${unlockedSeen}，许可阻断 ${lockedByPermission}），蕴含断言会空转`);
  const hisSource = (await import("node:fs")).readFileSync(new URL("../src/lib/his-scheme.ts", import.meta.url), "utf8");
  assert.match(hisSource, /const canAdopt = status === "ready";/, "canAdopt 只由 status 决定，不得另写一套与安全锁平行的判据");
}

// —— encounterScope 门禁与签名有限 M03（服务端路由级，mock 语义层，确定性无外部模型调用）——
process.env.REASONING_CONTRACT_SIGNING_KEY = "permission-test-m03-signing-key-0123456789abcdef";
process.env.CLINICAL_FACTS_ATTESTATION_KEY = "permission-test-clinical-facts-key-2026";
const { buildDiagnoseContractSignatureContext, signDiagnoseReasoning, verifyDiagnoseReasoningSignature } = await jiti.import("../src/lib/reasoning-contract-signature.ts");
const { hasUnconfirmedUnclearEncounterScope, maybeAttachClinicalFactsBackstop } = await jiti.import("../src/lib/clinical-facts-runtime.ts");
const { sanitizeCaseStateForModel, trustedInputText } = await jiti.import("../src/lib/diagnosis-safety.ts");
const { normalizeCaseStateInput } = await jiti.import("../src/lib/diagnosis-types.ts");
const { POST: prescribePost } = await jiti.import("../src/app/api/diagnosis/prescribe/route.ts");
const { POST: hisSchemePost } = await jiti.import("../src/app/api/diagnosis/his-scheme/route.ts");
const { buildAuditPositiveControlState } = await import("./lib/primary-care-audit-positive-controls.mjs");
const { createHash } = await import("node:crypto");

const scopeControl = {
  id: "encounter-scope-gate",
  mutation: "encounter-scope",
  patient: { sex: "男", age: 46 },
  chiefComplaint: "叙述含糊，本次就诊目标不明确",
  diagnosis: "症状待查",
  syndrome: "心脾两虚证",
  pastHistory: "否认重要慢病",
  medicationHistory: "否认当前用药",
  allergyHistory: "否认药物过敏",
  herbs: [{ name: "黄芪", dose: "15g" }, { name: "酸枣仁", dose: "15g" }],
};
const unsignedScopeState = buildAuditPositiveControlState(scopeControl);
unsignedScopeState.customerId = TEST_CUSTOMER_ID;
const unsignedScopeDiagnose = {
  ...unsignedScopeState.reasoningPrescribe,
  stage: "diagnose",
  overview: {
    ...unsignedScopeState.reasoningPrescribe.overview,
    primarySyndromeResolution: "resolved",
    recommendedFormulaNames: [],
    formulaSelectionMode: "self_devised",
  },
  formula: null,
  nonPharma: null,
  clinicalReview: undefined,
};
const signedScopeDiagnose = signDiagnoseReasoning(unsignedScopeDiagnose, buildDiagnoseContractSignatureContext(unsignedScopeState));
const builtScopeState = buildAuditPositiveControlState(scopeControl, signedScopeDiagnose);
builtScopeState.customerId = TEST_CUSTOMER_ID;
// 路由会再次 normalizeCaseStateInput；先做一次 JSON 归一化再挂载语义事实，保证指纹命中缓存、
// 路由内的语义回填不再发起任何模型调用。
const roundTrippedScopeState = normalizeCaseStateInput(JSON.parse(JSON.stringify(builtScopeState)));
assert.equal(verifyDiagnoseReasoningSignature(signedScopeDiagnose, roundTrippedScopeState), true, "签名 M03 必须绑定归一化后的病例输入");

const unclearFactsMock = async () => JSON.stringify({
  redFlags: [],
  encounterScope: { status: "unclear", quote: "叙述含糊，本次就诊目标不明确" },
});
const unclearScopeState = await maybeAttachClinicalFactsBackstop(roundTrippedScopeState, unclearFactsMock);
assert.equal(unclearScopeState.clinicalFacts?.encounterScope?.status, "unclear", "语义预检结论应为 unclear");
const reparsedUnclearState = normalizeCaseStateInput(JSON.parse(JSON.stringify(unclearScopeState)));
const fingerprintOf = (state) => createHash("sha256").update(trustedInputText(sanitizeCaseStateForModel(state))).digest("hex").slice(0, 32);
assert.equal(fingerprintOf(reparsedUnclearState), unclearScopeState.clinicalFacts.sourceFingerprint, "归一化往返后指纹必须稳定，路由才能命中语义缓存");

const routeRequest = (path, state) => new Request(`http://localhost${path}`, {
  method: "POST",
  headers: { "content-type": "application/json", "x-cdss-customer-id": TEST_CUSTOMER_ID },
  body: JSON.stringify({ caseState: state }),
});

// 1.2c: attested-unclear 且无确认 ⇒ 不拦截（提示不拦截）：照常进入候选生成，提示词要求模型在
// 适用边界写明「本次就诊目标需医生确认」，可见正文置顶确定性安全警示横幅。
// 用桩模型（假密钥 + 拦截 fetch）让路由真正走完生成：判据是「打到了上游 + 提示词 + 横幅」，
// 而不是生成前那一页。桩只在本段生效，退出后恢复环境，后面的断言仍按无模型环境运行。
const UNCLEAR_SCOPE_PROMPT = "【就诊目标待确认】";
const UNCLEAR_SCOPE_BANNER_NOTE = "本次就诊是否存在当前活动性治疗目标未确认，请医生确认后再采纳。";
const cannedPrescribeContent = `## 中药饮片处方\n\n<!-- DIAGNOSIS_JSON_START -->\n${JSON.stringify(builtScopeState.reasoningPrescribe)}\n<!-- DIAGNOSIS_JSON_END -->`;
async function prescribeWithStubModel(state, canned = cannedPrescribeContent) {
  const stubEnv = { AI_TEXT_PROVIDER: "bailian-qwen", BAILIAN_QWEN_API_KEY: "permission-test-fake-key", BAILIAN_QWEN_MODEL: "qwen3.8-flash" };
  const savedEnv = Object.fromEntries(Object.keys(stubEnv).map((key) => [key, process.env[key]]));
  const previousFetch = globalThis.fetch;
  const prompts = [];
  Object.assign(process.env, stubEnv);
  globalThis.fetch = async (_url, init = {}) => {
    const body = JSON.parse(init.body);
    prompts.push((body.messages || []).map((message) => String(message.content)).join("\n"));
    const content = body.response_format && !JSON.stringify(body.response_format).includes("json_schema") ? "{}" : canned;
    if (body.stream) {
      const chunk = JSON.stringify({ id: "c", object: "chat.completion.chunk", choices: [{ index: 0, delta: { content }, finish_reason: "stop" }] });
      return new Response(`data: ${chunk}\n\ndata: [DONE]\n\n`, { status: 200, headers: { "content-type": "text/event-stream" } });
    }
    return Response.json({ id: "c", object: "chat.completion", choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }] });
  };
  try {
    const text = await (await prescribePost(routeRequest("/api/diagnosis/prescribe", state))).text();
    return { text, prompts };
  } finally {
    globalThis.fetch = previousFetch;
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

assert.equal(hasUnconfirmedUnclearEncounterScope(withSafetyGate(unclearScopeState)), true, "未确认的 attested-unclear 必须被门禁识别");
const unconfirmedPrescribe = await prescribeWithStubModel(unclearScopeState);
assert.ok(unconfirmedPrescribe.prompts.length > 0, "未确认 unclear 不得在生成前拦截：必须照常进入候选生成");
assert.ok(unconfirmedPrescribe.prompts.some((prompt) => prompt.includes(UNCLEAR_SCOPE_PROMPT)),
  "未确认 unclear 的 M04 提示词必须要求模型写明「本次就诊目标需医生确认」");
assert.match(unconfirmedPrescribe.text, /<!-- CDSS_SAFETY_ADVISORY -->/, "未确认 unclear 的可见正文必须置顶确定性安全警示横幅");
assert.ok(unconfirmedPrescribe.text.includes(UNCLEAR_SCOPE_BANNER_NOTE), "横幅必须显式列出「就诊目标未确认」");
assert.doesNotMatch(unconfirmedPrescribe.text, /本次当前活动性治疗目标确认/, "不得再返回生成前的待确认非剂量页");

// 1.2c: 指纹匹配的医生确认 ⇒ 解除 unclear 标记（提示词与横幅都不再带就诊目标待确认）
const confirmedScopeState = {
  ...unclearScopeState,
  encounterScopeConfirmation: {
    sourceFingerprint: unclearScopeState.clinicalFacts.sourceFingerprint,
    confirmedAt: new Date().toISOString(),
  },
};
assert.equal(hasUnconfirmedUnclearEncounterScope(withSafetyGate(confirmedScopeState)), false, "指纹匹配的确认必须解除 unclear 门禁");
const confirmedPrescribe = await prescribeWithStubModel(confirmedScopeState);
assert.ok(confirmedPrescribe.prompts.length > 0, "确认后照常进入候选生成");
assert.ok(!confirmedPrescribe.prompts.some((prompt) => prompt.includes(UNCLEAR_SCOPE_PROMPT)), "确认后提示词不得再带就诊目标待确认");
assert.ok(!confirmedPrescribe.text.includes(UNCLEAR_SCOPE_BANNER_NOTE), "确认后横幅不得再提示就诊目标未确认");
const confirmedPrescribeText = await (await prescribePost(routeRequest("/api/diagnosis/prescribe", confirmedScopeState))).text();
// M03 复检改为注入 isSafetyRejection 谓词后, 本夹具的有限 M03(仅 T2 级缺陷)正确放行到
// 生成层——单测环境无模型 API key, 推进到模型调用即为「已越过全部确定性门禁」的证明。
// 若真回退到「缺少有效的西医诊断」拦截, 说明谓词又被丢掉(第7处复发点回归), 必须红。
assert.match(confirmedPrescribeText, /OPENAI_API_KEY not configured|辨证语义复核未完成/, "确认后流程应推进过 M03 复检直至生成层");

// 1.2c: 过期指纹（病历已变化）的确认 ⇒ 仍视为未确认
const staleConfirmedState = {
  ...unclearScopeState,
  encounterScopeConfirmation: { sourceFingerprint: "0".repeat(32), confirmedAt: new Date().toISOString() },
};
assert.equal(hasUnconfirmedUnclearEncounterScope(withSafetyGate(staleConfirmedState)), true, "过期指纹确认不得解除门禁");
const stalePrescribe = await prescribeWithStubModel(staleConfirmedState);
assert.ok(stalePrescribe.prompts.some((prompt) => prompt.includes(UNCLEAR_SCOPE_PROMPT)), "过期指纹确认下提示词仍必须带就诊目标待确认");
assert.ok(stalePrescribe.text.includes(UNCLEAR_SCOPE_BANNER_NOTE), "过期指纹确认下横幅仍必须提示就诊目标未确认");

// ─── 剂量收回的端到端交付（红旗剂量轴 / 独立硬边界）────────────────────────────────
// 生成照常进行、候选药味与方义照常交付，但最终页走服务端非剂量投影：置顶横幅写明原因，
// 带 dose_authorization_withheld 机器码，全流不出现任何用量。对照组（无红旗、无硬边界）用
// 同一个桩模型，证明桩的候选确实带剂量——否则「没有剂量」可能只是桩没给。
async function signedDoseAxisState(id, controlPatch) {
  const control = { ...scopeControl, id: `dose-axis-${id}`, mutation: "dose-axis", chiefComplaint: "入睡困难伴多梦2个月，白天疲乏", ...controlPatch };
  const unsigned = buildAuditPositiveControlState(control);
  unsigned.customerId = TEST_CUSTOMER_ID;
  const signed = signDiagnoseReasoning({
    ...unsigned.reasoningPrescribe,
    stage: "diagnose",
    overview: { ...unsigned.reasoningPrescribe.overview, primarySyndromeResolution: "resolved", recommendedFormulaNames: [], formulaSelectionMode: "self_devised" },
    formula: null,
    nonPharma: null,
    clinicalReview: undefined,
  }, buildDiagnoseContractSignatureContext(unsigned));
  const built = buildAuditPositiveControlState(control, signed);
  built.customerId = TEST_CUSTOMER_ID;
  let state = normalizeCaseStateInput(JSON.parse(JSON.stringify(built)));
  if (withSafetyGate(state).safetyGate?.status !== "red_flag") {
    state = await maybeAttachClinicalFactsBackstop(state, async () => JSON.stringify({ redFlags: [] }));
  }
  const canned = `## 中药饮片处方\n\n<!-- DIAGNOSIS_JSON_START -->\n${JSON.stringify(built.reasoningPrescribe)}\n<!-- DIAGNOSIS_JSON_END -->`;
  return {
    state: normalizeCaseStateInput(JSON.parse(JSON.stringify({ ...state, reasoningPrescribe: undefined, prescription: undefined, prescriptionRevision: undefined, reasoningV2: signed }))),
    canned,
  };
}
const DOSE_AMOUNT = /\b\d+(?:\.\d+)?\s*(?:g|克)\b/i;
const finalSegment = (ndjson) => ndjson.split("\n").filter(Boolean)
  .map((line) => { try { return JSON.parse(line).content || ""; } catch { return ""; } })
  .join("").split("<<<CDSS_STREAM_FINAL>>>").pop();
{
  const doseControl = await signedDoseAxisState("control", {});
  assert.equal(permission(doseControl.state).candidateMode === "non_dose_only", false, "对照组前提：剂量授权未收回");
  const controlFinal = finalSegment((await prescribeWithStubModel(doseControl.state, doseControl.canned)).text);
  assert.match(controlFinal, DOSE_AMOUNT, "对照组：桩模型的候选必须带剂量并被交付，否则下面的「无剂量」断言没有意义");
  assert.doesNotMatch(controlFinal, /CDSS_NON_DOSE_PRESCRIPTION/, "对照组不得走非剂量投影");

  // 儿童（2026-09-30）：年龄段可判 → 剂量不再收回。提示词带折算指令，最终页带「儿童用药说明」并交付剂量；
  // 对照：年龄段判不出的儿童（下面循环的 pediatric-unknown-stage）仍走非剂量投影。
  {
    const { state, canned } = await signedDoseAxisState("pediatric-8", { patient: { sex: "男", age: 8 } });
    assert.notEqual(permission(state).candidateMode, "non_dose_only", "前提：8 岁儿童剂量授权未收回");
    const { text, prompts } = await prescribeWithStubModel(state, canned);
    const final = finalSegment(text);
    assert.ok(prompts.some((prompt) => prompt.includes("【儿童剂量】") && prompt.includes("学龄期儿童") && prompt.includes("2/3")), "提示词必须带儿童折算指令与档位");
    assert.match(final, DOSE_AMOUNT, "年龄段可判的儿童交付剂量");
    assert.doesNotMatch(final, /CDSS_NON_DOSE_PRESCRIPTION/, "不得走非剂量投影");
    assert.match(final, /## 儿童用药说明/, "最终页必须带儿童用药说明");
    assert.match(final, /每味药取成人一般用量的 2\/3 以内/);
    assert.doesNotMatch(controlFinal, /儿童用药说明/, "反证：成人对照组没有儿童说明");
  }
  // 剂量一致化（D4）：红旗给剂量——最终页带用量、不走非剂量投影，但仍以确定性安全警示横幅开头、写明红旗；采纳锁定。
  {
    const { state, canned } = await signedDoseAxisState("red-flag", { chiefComplaint: "当前持续压榨性胸痛30分钟未缓解，伴大汗" });
    assert.equal(permission(state).candidateMode, "limited_dose", "red-flag: 前提——给剂量");
    assert.equal(permission(state).formalAdoption, "blocked", "red-flag: 红旗解除前不可采纳");
    const final = finalSegment((await prescribeWithStubModel(state, canned)).text);
    assert.match(final, DOSE_AMOUNT, "red-flag: 交付剂量");
    assert.doesNotMatch(final, /CDSS_NON_DOSE_PRESCRIPTION/, "red-flag: 不走非剂量投影");
    assert.ok(final.startsWith("<!-- CDSS_SAFETY_ADVISORY -->"), "red-flag: 最终页仍以确定性安全警示横幅开头");
    assert.match(final, /红旗提示：胸痛/, "red-flag: 横幅写明红旗");
  }
  for (const [id, patch, reasonPattern] of [
    ["pediatric-unknown-stage", { patient: { sex: "男" }, chiefComplaint: "患儿咳嗽痰多3天，黄芪汤证" }, /儿童年龄段无法判定/],
  ]) {
    const { state, canned } = await signedDoseAxisState(id, patch);
    assert.equal(permission(state).candidateMode, "non_dose_only", `${id}: 前提——剂量授权被收回`);
    const { text, prompts } = await prescribeWithStubModel(state, canned);
    const final = finalSegment(text);
    assert.ok(prompts.length > 0, `${id}: 剂量收回不得在生成前拦截`);
    assert.doesNotMatch(text, DOSE_AMOUNT, `${id}: 整条流（含草稿）不得出现任何用量`);
    assert.match(final, /CDSS_NON_DOSE_PRESCRIPTION/, `${id}: 最终页必须是非剂量投影`);
    assert.match(final, /CDSS_REASON_CODE:dose_authorization_withheld/, `${id}: 必须带剂量授权收回机器码`);
    assert.match(final, /黄芪（君）/, `${id}: 候选药味与君臣照常交付（收回的是剂量，不是候选）`);
    assert.ok(final.startsWith("<!-- CDSS_SAFETY_ADVISORY -->"), `${id}: 最终页必须以确定性安全警示横幅开头`);
    assert.match(final, reasonPattern, `${id}: 横幅必须写明收回剂量的具体原因`);
  }
}

// 1.2d: HIS 方案同样不得为未确认 unclear 输出剂量级药味
const unconfirmedHisResponse = await hisSchemePost(routeRequest("/api/diagnosis/his-scheme", unclearScopeState));
assert.equal(unconfirmedHisResponse.status, 200);
const unconfirmedHisPayload = await unconfirmedHisResponse.json();
assert.equal(unconfirmedHisPayload.prescriptions.structuredHerbs.length, 0, "未确认 unclear 不得输出 HIS 结构化药味");
assert.ok(unconfirmedHisPayload.prescriptions.herbal.every((section) => !section.content && !section.adoptable),
  "未确认 unclear 的 HIS 药味卡必须为空且不可采纳");
const confirmedHisResponse = await hisSchemePost(routeRequest("/api/diagnosis/his-scheme", confirmedScopeState));
const confirmedHisPayload = await confirmedHisResponse.json();
// 签名只标注、不拦截（owner 2026-10-12）：本夹具 M04 未签名，过去停在签名门；现在按回传内容生成
// 并附来源提示，正好直接验证「确认后 unclear 门放行」——结构化药味确实输出了。
assert.equal(confirmedHisResponse.status, 200, "确认后 unclear 门放行");
assert.ok(confirmedHisPayload.prescriptions.structuredHerbs.length > 0, "确认后可输出结构化药味");
assert.ok(confirmedHisPayload.warnings.some((warning) => /^contract_provenance_/.test(warning.code)), "未签名 M04 必须附来源提示");

// 回归: 单次抽取给出的「仅既往/稳定背景」只作语义上下文。它是**下调型**判断，单模型结论不被采信：
// 病例照常按活动性就诊处理（保守方向），也不得误触 unclear 确认门。此前「抽取与复核两次一致
// （agreed）才下调」的路径依赖复核相位，2026-09-25 随复核/裁决相位一并删除。
const historicalScopeModel = async () => JSON.stringify({
  redFlags: [],
  // 模型在输出里自称「两次一致」：解析层必须丢弃这个自证字段。
  encounterScope: { status: "historical_or_stable_only", quote: "胃溃疡3年前已治愈，目前无不适", reviewAgreement: "agreed" },
});
const singlePassHistoricalState = await maybeAttachClinicalFactsBackstop(
  { ...roundTrippedScopeState, id: `${roundTrippedScopeState.id}-single-pass`, pastHistory: "胃溃疡3年前已治愈，目前无不适" },
  historicalScopeModel,
);
assert.equal(singlePassHistoricalState.clinicalFacts?.reviewStatus, "single_pass");
assert.equal(singlePassHistoricalState.clinicalFacts?.encounterScope?.status, "historical_or_stable_only", "夹具前提：仅既往范围已落地");
assert.equal("reviewAgreement" in (singlePassHistoricalState.clinicalFacts?.encounterScope || {}), false,
  "模型自称的「两次一致」不得进入签名事实");
assert.equal(hasUnconfirmedUnclearEncounterScope(withSafetyGate(singlePassHistoricalState)), false, "single-pass historical 不属于 unclear 确认门");

// 1.2e（2026-09-25）：页面的确认入口与服务端门禁必须是**同一个判据**。此前页面另写一份、且只在
// 非剂量结果页才判：advise 档下候选照常生成，页面没有确认按钮，而上面 1.2d 证明 HIS 在确认前一直
// 不带处方——医生无路可走。现在两边共用 encounterScopeAwaitingConfirmation；服务端只多一层
// attestation 校验（页面拿不到密钥）。
{
  const { encounterScopeAwaitingConfirmation } = await jiti.import("../src/lib/clinical-facts.ts");
  for (const [label, state, expected] of [
    ["未确认", unclearScopeState, true],
    ["指纹匹配已确认", confirmedScopeState, false],
    ["过期指纹确认", staleConfirmedState, true],
    ["无语义事实", roundTrippedScopeState, false],
    ["single-pass 仅既往", singlePassHistoricalState, false],
  ]) {
    assert.equal(encounterScopeAwaitingConfirmation(state.clinicalFacts, state.encounterScopeConfirmation), expected,
      `${label}: 页面判据`);
    assert.equal(hasUnconfirmedUnclearEncounterScope(withSafetyGate(state)), expected,
      `${label}: attestation 有效时服务端与页面必须同判`);
  }
  // 服务端多出的那一层：attestation 被篡改时页面仍给入口（它无法验签），服务端不把伪造事实当门禁依据。
  const forged = { ...unclearScopeState, clinicalFacts: { ...unclearScopeState.clinicalFacts, attestation: "hmac-sha256:" + "0".repeat(64) } };
  assert.equal(encounterScopeAwaitingConfirmation(forged.clinicalFacts, forged.encounterScopeConfirmation), true);
  assert.equal(hasUnconfirmedUnclearEncounterScope(withSafetyGate(forged)), false, "服务端必须继续校验 attestation");
  // 判据不看剂量形态：同一份 unclear 事实挂在带剂量候选的病例上也要给入口（旧页面判据要求非剂量页）。
  assert.ok(unclearScopeState.reasoningPrescribe?.formula?.candidates?.[0]?.herbs?.length > 0, "夹具前提：病例带剂量候选");
  const clientSource = (await import("node:fs")).readFileSync(new URL("../src/app/diagnosis/DiagnosisClient.tsx", import.meta.url), "utf8");
  const declaration = clientSource.match(/const unclearScopeAwaitingConfirmation = ([\s\S]*?);\n/)?.[1] || "";
  assert.match(declaration, /^encounterScopeAwaitingConfirmation\(/, "页面判据必须直接调用共享函数，不得再叠加剂量形态条件");
}

// D2/D4（2026-09-25）：prescribe 路由对「有限 M03」的判定与 HIS 写回同源（isLimitedM03NotPrescribable），
// 红旗状态读安全门，不再对服务端自己写的占位文案（「急危重症风险待排除」「…呼叫120」）做正则反推。
// 等价性证明：黄金红旗矩阵（REDFLAG_MATRIX_100，110 例）× 三类有限兜底原因，按 diagnose 路由的
// 真实构造方式签出有限 M03，旧正则判据与 M04 时刻的安全门逐例同判；再挑红旗/非红旗各一例走完整
// prescribe 路由，与旧实现的输出逐字节比对。
{
  const { REDFLAG_MATRIX_100 } = await import("./fixtures/redflag-matrix-100.mjs");
  const { isEmergencyLimitedDiagnosis, markdownNdjsonResponse } = await jiti.import("../src/lib/diagnosis-safety.ts");
  const matrixState = (c) => {
    const state = {
      id: `limited-m03-${c.id}`,
      customerId: TEST_CUSTOMER_ID,
      patient: { sex: "男", age: 50 },
      chiefComplaint: c.chief,
      conversation: [],
      hisRecord: { caseId: `limited-m03-${c.id}`, source: "regression", importedAt: new Date(0).toISOString(),
        rawText: [c.chief, c.hist].filter(Boolean).join("。"), fields: { zhushu: c.chief, xianbingshi: c.hist } },
    };
    if (c.vitals && Object.keys(c.vitals).length) {
      state.vitals = {
        ...(c.vitals.bp ? { bloodPressure: c.vitals.bp } : {}),
        ...(c.vitals.hr ? { heartRate: String(c.vitals.hr) } : {}),
        ...(c.vitals.t ? { temperature: String(c.vitals.t) } : {}),
        ...(c.vitals.rr ? { respiratoryRate: String(c.vitals.rr) } : {}),
        ...(c.vitals.spo2 ? { spo2: String(c.vitals.spo2) } : {}),
      };
    }
    return normalizeCaseStateInput(state);
  };
  // NG01：HIS 会把原文与分栏重复拼接。不能把「目前已无症状」或上一句检查的
  // 日期算成主诉的起病时间。保留真正的急性线索，尤其是另一处发作或同句复发。
  const resolvedMatrix = REDFLAG_MATRIX_100.find(item=>item.id==="NG01");
  const hasCardiacAlert = (chief, hist) => withSafetyGate(matrixState({...resolvedMatrix,chief,hist}))
    .safetyGate.redFlags.some(reason=>reason.includes("心血管"));
  for (const symptom of ["胸痛", "胸部闷痛", "胸骨后疼痛", "心前区疼痛"]) {
    for (const resolution of ["目前已无症状", "现在无不适", "当前没有症状"]) {
      const chief = symptom+"半年，既往心肌梗死，"+resolution;
      for (const hist of ["", resolvedMatrix.hist, "已复诊。最近动态心电图已完成。"]) {
        assert.equal(hasCardiacAlert(chief,hist),false,"时间归属误判："+chief+" / "+hist);
        assert.equal(hasCardiacAlert(chief+"。今晨突发"+symptom+"，伴大汗。",hist),true,"漏掉再发："+chief);
      }
      assert.equal(hasCardiacAlert("1小时前突发"+symptom+"，"+resolution,""),true,"吞掉真实起病："+symptom);
      assert.equal(hasCardiacAlert(chief+"，但今天再发"+symptom,""),true,"吞掉同句复发："+symptom);
    }
    assert.equal(hasCardiacAlert("近期心电图已做。今日"+symptom,""),true,"检查日期不能清除今日主诉");
    assert.equal(hasCardiacAlert(symptom+"半年，目前仍有"+symptom,""),true,"仍有症状不可读成已无");
  }
  // diagnose 路由的三类有限兜底（truncatedGateFor / upstreamGate 的形状）。
  const fallbackGate = { status: "needs_information", allowDiagnosis: false, allowDosePrescription: false,
    action: "complete_before_prescription", missingItems: ["本次辨病辨证结果完整性"], redFlags: [], reasons: ["本轮未形成完整结果"] };
  const legacyEmergencyLimited = (signed) => /急危重|急症/.test(signed.westernDiagnosis.primary.name) ||
    /呼叫120|转急诊/.test(signed.management?.redFlagLoop || "");
  const legacyLimitedPage = (signed) => {
    const emergencyLimited = legacyEmergencyLimited(signed);
    const emergencyRedFlags = signed.westernDiagnosis.primary.supportingFacts.length > 0
      ? signed.westernDiagnosis.primary.supportingFacts : [signed.westernDiagnosis.primary.name];
    return buildSafetyLimitedPrescription({
      status: emergencyLimited ? "red_flag" : "needs_information",
      allowDiagnosis: true, allowDosePrescription: false,
      action: emergencyLimited ? "refer_or_emergency" : "complete_before_prescription",
      missingItems: signed.management?.mustCollect || [],
      redFlags: emergencyLimited ? emergencyRedFlags : [],
      reasons: [
        signed.overview.primarySyndromeResolutionReason || "M03未形成可采纳的当前证候与病机链。",
        ...(signed.management?.redFlagLoop ? [signed.management.redFlagLoop] : []),
      ],
    }, "m03_unstable");
  };
  let redFlagCases = 0;
  let otherCases = 0;
  const signedLimitedFor = (state, reason) => {
    const gated = withSafetyGate(state);
    const limitedGate = safetyGateForLimitedDiagnosisFallback(gated.safetyGate, fallbackGate);
    return signDiagnoseReasoning(buildSafetyLimitedDiagnosisReasoning(gated, limitedGate, reason),
      buildDiagnoseContractSignatureContext(gated));
  };
  for (const c of REDFLAG_MATRIX_100) {
    const state = matrixState(c);
    if (!state?.chiefComplaint?.trim()) continue; // 空主诉：diagnose 路由不走有限合同
    const gateRedFlag = withSafetyGate(state).safetyGate?.status === "red_flag";
    if (gateRedFlag) redFlagCases += 1; else otherCases += 1;
    for (const reason of ["not_attempted_no_valid_draft", "not_attempted_upstream_down", "deadline"]) {
      const signed = signedLimitedFor(state, reason);
      assert.equal(legacyEmergencyLimited(signed), gateRedFlag, `${c.id}/${reason}: 旧正则判据与安全门必须同判`);
      assert.equal(isEmergencyLimitedDiagnosis(signed), legacyEmergencyLimited(signed), `${c.id}/${reason}: 构造器常量判据与旧正则同判`);
    }
  }
  assert.ok(redFlagCases >= 10 && otherCases >= 50, `矩阵覆盖不足（红旗 ${redFlagCases} / 其他 ${otherCases}），等价性断言会空转`);

  for (const id of ["RF01", "RF05", "NG01", "TC01"]) {
    const c = REDFLAG_MATRIX_100.find((item) => item.id === id);
    const state = matrixState(c);
    const signed = signedLimitedFor(state, "deadline");
    const requestState = normalizeCaseStateInput(JSON.parse(JSON.stringify({ ...state, phase: "prescribe", reasoningDiagnose: signed, reasoningV2: signed })));
    assert.equal(verifyDiagnoseReasoningSignature(signed, requestState), true, `${id}: 夹具前提：有限 M03 签名有效`);
    const routeText = await (await prescribePost(routeRequest("/api/diagnosis/prescribe", requestState))).text();
    const legacyText = await markdownNdjsonResponse(legacyLimitedPage(signed)).text();
    assert.equal(routeText, legacyText, `${id}: 有限 M03 的 M04 页必须与旧实现逐字节一致`);
    assert.match(routeText, /m03_unstable/, `${id}: 走的是有限 M03 分支`);
    assert.equal(legacyEmergencyLimited(signed), id.startsWith("RF"), `${id}: 夹具前提：红旗与非红旗两支都被逐字节比对`);
  }

  // 唯一的输出变化方向（只加不减）：M04 时刻安全门已是红旗、签名有限 M03 却不是急症变体
  // （黄金流程里不会出现——上面 330 例两者同判）。旧实现给「待补充信息」页；现在给红旗页，
  // 列出的是安全门的真实红旗，而不是非急症有限 M03 在 supportingFacts 里记的主诉。
  {
    const state = matrixState(REDFLAG_MATRIX_100.find((item) => item.id === "RF01"));
    const gate = withSafetyGate(state).safetyGate;
    assert.equal(gate.status, "red_flag", "夹具前提");
    const nonEmergencySigned = signDiagnoseReasoning(buildSafetyLimitedDiagnosisReasoning(state, fallbackGate, "deadline"),
      buildDiagnoseContractSignatureContext(state));
    assert.equal(isEmergencyLimitedDiagnosis(nonEmergencySigned), false);
    const requestState = normalizeCaseStateInput(JSON.parse(JSON.stringify({ ...state, phase: "prescribe", reasoningDiagnose: nonEmergencySigned, reasoningV2: nonEmergencySigned })));
    const routeText = await (await prescribePost(routeRequest("/api/diagnosis/prescribe", requestState))).text();
    assert.match(routeText, /提示强度\*\*：强提示/, "安全门红旗时 M04 有限页必须是强提示");
    for (const flag of gate.redFlags) assert.ok(routeText.includes(flag), `须列出安全门红旗：${flag}`);
    assert.ok(!routeText.includes(`需优先处置的风险线索：${state.chiefComplaint}`), "不得把主诉当成红旗列出");
  }
}

// 路由级：block 档下旧实现对「仅既往」直接返回非剂量有限 M03（「本次当前活动性治疗目标」待补录）。
// 现在它不得再改变 M03 的任何输出——本夹具无模型密钥，推进到生成层即为越过了全部确定性门禁。
const reparsedHistoricalState = normalizeCaseStateInput(JSON.parse(JSON.stringify(singlePassHistoricalState)));
assert.equal(fingerprintOf(reparsedHistoricalState), singlePassHistoricalState.clinicalFacts.sourceFingerprint,
  "夹具前提：归一化往返后指纹稳定，路由复用已签名事实而不重抽");
const { POST: diagnosePost } = await jiti.import("../src/app/api/diagnosis/diagnose/route.ts");
const historicalDiagnoseText = await (await diagnosePost(routeRequest("/api/diagnosis/diagnose", singlePassHistoricalState))).text();
assert.doesNotMatch(historicalDiagnoseText, /仅含既往|本次当前活动性治疗目标|就诊目标以既往背景为主|以既往、已缓解或稳定背景为主/,
  "「仅既往」不得再让 M03 走有限合同、横幅或提示词下调");
assert.match(historicalDiagnoseText, /模型推理服务本轮未能在时限内完成|OPENAI_API_KEY not configured/, "M03 应推进到生成层（本夹具无模型密钥）");

const historicalLimitedM03 = signDiagnoseReasoning(
  buildSafetyLimitedDiagnosisReasoning(roundTrippedScopeState, {
    status: "needs_information",
    allowDiagnosis: true,
    allowDosePrescription: false,
    action: "complete_before_prescription",
    missingItems: ["本次当前活动性治疗目标"],
    redFlags: [],
    reasons: ["当前记录未明确本次活动性诊疗目标"],
  }),
  buildDiagnoseContractSignatureContext(roundTrippedScopeState),
);
const historicalLimitedState = { ...roundTrippedScopeState, reasoningDiagnose: historicalLimitedM03, reasoningV2: historicalLimitedM03 };
const historicalPrescribeText = await (await prescribePost(routeRequest("/api/diagnosis/prescribe", historicalLimitedState))).text();
assert.match(historicalPrescribeText, /CDSS_NON_DOSE_PRESCRIPTION/, "签名有限 M03（缺当前治疗目标）必须仍然返回非剂量合同");
assert.match(historicalPrescribeText, /本次当前活动性治疗目标/, "签名有限 M03 的非剂量合同必须保留待补录项");

// G5: 签名急症有限 M03 的 M04 快速返回必须携带真实红旗内容与急诊指引，而不是泛化占位诊断名
const emergencyLimitedM03 = signDiagnoseReasoning(
  buildSafetyLimitedDiagnosisReasoning(roundTrippedScopeState, {
    status: "red_flag",
    allowDiagnosis: true,
    allowDosePrescription: false,
    action: "refer_or_emergency",
    missingItems: ["急诊评估"],
    redFlags: ["突发胸痛伴大汗30分钟未缓解"],
    reasons: ["命中急危重门禁"],
  }),
  buildDiagnoseContractSignatureContext(roundTrippedScopeState),
);
const emergencyLimitedState = { ...roundTrippedScopeState, reasoningDiagnose: emergencyLimitedM03, reasoningV2: emergencyLimitedM03 };
const emergencyPrescribeText = await (await prescribePost(routeRequest("/api/diagnosis/prescribe", emergencyLimitedState))).text();
assert.match(emergencyPrescribeText, /CDSS_NON_DOSE_PRESCRIPTION/);
assert.match(emergencyPrescribeText, /突发胸痛伴大汗30分钟未缓解/, "急诊快速返回必须保留 supportingFacts 中的真实红旗");
assert.match(emergencyPrescribeText, /立即停止常规诊疗并转急诊；危及生命时呼叫120/, "急诊快速返回必须保留 redFlagLoop 指引");
assert.doesNotMatch(emergencyPrescribeText, /急危重症风险待排除/, "泛化占位诊断名不得再掩盖具体红旗");

// G1: 签名有限 M03 + 客户端声称的工作台修订 ⇒ HIS 写回剂量路径必须 409
const clearFactsMock = async () => JSON.stringify({ redFlags: [] });
const g1AttackState = await maybeAttachClinicalFactsBackstop(
  { ...roundTrippedScopeState, reasoningDiagnose: historicalLimitedM03 },
  clearFactsMock,
);
const g1HisResponse = await hisSchemePost(routeRequest("/api/diagnosis/his-scheme", g1AttackState));
const g1HisPayload = await g1HisResponse.json();
assert.equal(g1HisResponse.status, 409, "签名有限 M03 不得进入 HIS 剂量写回");
assert.equal(g1HisPayload.code, "limited_m03_not_prescribable");

// ─── 非剂量合同的剂量词否决只能扫处方正文，不能扫红旗引文 ───
// 前端（DiagnosisClient 的 expectedNonDoseLimitedPrescription）用「marker + isNonDosePrescriptionText
// + 无剂量词」三条判定服务端的确定性非剂量合同。剂量词若按全文扫，会命中服务端插值进
// 「## 处方前必要信息核查 / ## 用药风险提示」的 gate.redFlags —— 而红旗本身就常逐字引用病历数值
// （"血红蛋白 58 g/L""呕血约300mL""二甲双胍 500mg bid"）。判定一旦失败，这份合同会被当成
// 「传输/结构失败」渲染成红色错误卡 + 必然再败的「重新生成」按钮：越危急的病例越容易命中。
// 这里把前端同款判定按类别钉住，防止扫描范围再被放宽回全文。
const nonDoseGate = (redFlags) => ({
  status: redFlags.length ? "red_flag" : "needs_information",
  allowDiagnosis: true,
  allowDosePrescription: false,
  action: "complete_before_prescription",
  missingItems: ["与本次主诉相关的四诊信息"],
  redFlags,
  reasons: ["需先完成急诊评估"],
});
const nonDoseBodySections = (text) => text
  .split(/^##\s+/m)
  .filter((section) => /^(?:中药饮片处方|西药\/中成药方案)/.test(section))
  .join("\n");
const frontendNonDoseVerdict = (text) =>
  text.includes("<!-- CDSS_NON_DOSE_PRESCRIPTION -->") &&
  isNonDosePrescriptionText(text) &&
  !/\d+(?:\.\d+)?\s*(?:g|mg|克|毫克|毫升|mL)\b/i.test(nonDoseBodySections(text));
for (const [label, redFlags] of [
  ["无引文", []],
  ["化验值", ['呕血伴血红蛋白 58 g/L（原文依据："查血红蛋白 58 g/L"）']],
  ["西药用量", ['低血糖风险（原文依据："每天二甲双胍 500mg bid"）']],
  ["出血量", ['活动性上消化道出血（原文依据："呕血约300mL"）']],
  ["中文剂量单位", ['误服（原文依据："一次吃了 20 克"）']],
]) {
  const rendered = buildSafetyLimitedPrescription(nonDoseGate(redFlags));
  assert.ok(frontendNonDoseVerdict(rendered),
    `红旗引文含剂量词不得让非剂量合同被判成生成失败：${label}`);
  // 反向：处方正文本身若真的出现剂量，必须仍被否决。
  const leaked = rendered.replace("## 中药饮片处方\n", "## 中药饮片处方\n黄芪 30g\n");
  assert.equal(frontendNonDoseVerdict(leaked), false,
    `处方正文若真的泄露剂量必须被否决：${label}`);
}

console.log(JSON.stringify({ cases: 72, failures: 0 }));

// ─── 处置口径只有「提示不拦截」一种（block 回退档 2026-09-25 删除）─────────────────
// 残留的旧环境变量不得复活拦截行为；以及横幅构造器的确定性输出（不经模型、有稳定标记、必含审方提示）。
{
  const { buildSafetyAdvisoryBanner, SAFETY_ADVISORY_MARKER } =
    await jiti.import("../src/lib/diagnosis-safety.ts");
  // try/finally：jiti 在断言抛错后会重跑整个文件，残留的环境变量会把失败归因到别的断言上。
  const prev = process.env.CDSS_GATE_DISPOSITION;
  process.env.CDSS_GATE_DISPOSITION = "block";
  try {
    assert.equal(permission(sparseBeforeFollowup).candidateMode, "limited_dose", "残留 CDSS_GATE_DISPOSITION=block 不得复活首轮拦截");
  } finally {
    if (prev === undefined) delete process.env.CDSS_GATE_DISPOSITION;
    else process.env.CDSS_GATE_DISPOSITION = prev;
  }
  const banner = buildSafetyAdvisoryBanner(
    { status: "red_flag", allowDiagnosis: false, allowDosePrescription: false, action: "refer_or_emergency",
      missingItems: [], redFlags: ["胸痛伴大汗"], reasons: ["建议急诊评估优先"] },
    ["附加提示"],
  );
  assert.ok(banner.startsWith(SAFETY_ADVISORY_MARKER), "横幅必须以稳定标记开头，供集成方识别");
  assert.ok(/胸痛伴大汗/.test(banner) && /附加提示/.test(banner), "红旗与附加提示都必须原样呈现");
  // 2026-10-13：横幅写给接诊医生，不再出现「候选/采纳/审方」这类系统流程词；用药前核对的提示仍在。
  assert.ok(/用药前请再次核对/.test(banner), "横幅必须提示用药前核对");
  assert.ok(!/候选|采纳|审方/.test(banner.replace(/红旗提示：[^\n]*/, "")), "横幅自身的措辞不带系统流程词");
  assert.equal(buildSafetyAdvisoryBanner(undefined, []), "", "无任何提示时不产生横幅");
}
