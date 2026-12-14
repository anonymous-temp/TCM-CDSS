import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const Module = require("node:module");
const ts = require("typescript");
const previousKey = process.env.REASONING_CONTRACT_SIGNING_KEY;
const previousClinicalFactsBackstop = process.env.CDSS_CLINICAL_FACTS_BACKSTOP;
const previousTsLoader = Module._extensions[".ts"];
const previousModuleLoad = Module._load;
const previousResolveFilename = Module._resolveFilename;
const workspaceRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TEST_CUSTOMER_ID = "test-hospital";

process.env.REASONING_CONTRACT_SIGNING_KEY = "test-only-m03-signature-key-0123456789abcdef";
process.env.CDSS_CLINICAL_FACTS_BACKSTOP = "true";
Module._load = function loadWithServerOnlyStub(request, parent, isMain) {
  if (request === "server-only") return {};
  return previousModuleLoad.call(this, request, parent, isMain);
};
Module._resolveFilename = function resolveWorkspaceAlias(request, parent, isMain, options) {
  const target = request.startsWith("@/")
    ? resolve(workspaceRoot, "src", request.slice(2))
    : request;
  return previousResolveFilename.call(this, target, parent, isMain, options);
};
Module._extensions[".ts"] = (module, filename) => {
  // This harness compiles application ESM TypeScript to CommonJS so route
  // contracts can be exercised without a running Next server. Preserve the
  // module-relative meaning of import.meta.url before that conversion.
  const source = readFileSync(filename, "utf8")
    .replace(/\bimport\.meta\.url\b/g, JSON.stringify(pathToFileURL(filename).href));
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      esModuleInterop: true,
      resolveJsonModule: true,
    },
    fileName: filename,
  });
  module._compile(compiled.outputText, filename);
};

let caseCount = 0;
function check(name, run) {
  caseCount += 1;
  try {
    run();
  } catch (error) {
    error.message = `${name}: ${error.message}`;
    throw error;
  }
}

async function checkAsync(name, run) {
  caseCount += 1;
  try {
    await run();
  } catch (error) {
    error.message = `${name}: ${error.message}`;
    throw error;
  }
}

const clone = (value) => JSON.parse(JSON.stringify(value));

try {
  const {
    DIAGNOSE_CONTRACT_SIGNATURE_VERSION,
    PRESCRIBE_CONTRACT_SIGNATURE_VERSION,
    applyDiagnoseContractSignature,
    applyPrescribeContractSignature,
    buildDiagnoseContractSignatureContext,
    buildPrescribeContractSignatureContext,
    clinicalReviewPayloadHash,
    signDiagnoseReasoning,
    signPrescribeReasoning,
    verifyDiagnoseReasoningSignature,
    verifyPrescribeReasoningSignature,
  } = require("../src/lib/reasoning-contract-signature.ts");
  const { normalizeCaseStateInput, normalizeReasoningV2 } = require("../src/lib/diagnosis-types.ts");
  const { revisionFromAudit } = require("../src/lib/followup-display-state.ts");
  const { sanitizeCaseStateForBrowserPersistence } = require("../src/lib/diagnosis-engine.ts");
  const { withSafetyGate } = require("../src/lib/diagnosis-safety.ts");
  const {
    hasValidClinicalFactsAttestation,
    maybeAttachClinicalFactsBackstop,
  } = require("../src/lib/clinical-facts-runtime.ts");
  const { hasExecutableSignedM03 } = require("../src/lib/diagnosis-client-guards.ts");
  const { editedPrescriptionSemanticIssue } = require("../src/lib/prescription-revision-semantic.ts");
  const {
    filterModificationsForEditedHerbs,
    invalidatePrescriptionContractAfterEdit,
    synchronizeEditedCandidate,
  } = require("../src/lib/prescription-revision.ts");
  const { getTcmHerbFunctionText } = require("../src/lib/tcm-knowledge.ts");
  const { confirmControlledTerminologyMapping } = require("../src/lib/controlled-terminology-confirmation.server.ts");
  const {
    issueEmergencyClearance,
    stripInvalidEmergencyClearance,
    verifyEmergencyClearance,
  } = require("../src/lib/emergency-clearance.server.ts");
  const { activeEmergencyClearanceFindingsFromGate } = require("../src/lib/emergency-clearance-contract.ts");

  const caseState = normalizeCaseStateInput({
    id: "case_signature_001",
    customerId: TEST_CUSTOMER_ID,
    phase: "diagnose",
    patient: { name: "不进入签名明文", sex: "男", age: 52, occupation: "教师" },
    chiefComplaint: "入睡困难伴心悸三个月",
    symptoms: { sleep: "入睡困难，多梦易醒", appetite: "纳差" },
    tongue: "舌淡，苔薄白",
    pulse: "脉细弱",
    faceNote: "面色少华",
    tongueImageDesc: "舌体偏淡，图像质量可用",
    faceCapture: {
      schemaVersion: "face-capture-v1",
      quality: { score: 0.9, issues: [], needRetake: false },
      complexion: ["少华"],
      spirit: ["疲倦"],
      shape: [],
      notes: "面色少华",
      clinicalEvidenceLevel: "reference-only",
      updatedAt: "2026-07-13T00:00:00.000Z",
    },
    vitals: { bloodPressure: "118/76mmHg", pulse: "78次/分" },
    pastHistory: "无重大慢性病史；未孕，未哺乳，无备孕计划",
    medicationHistory: "否认当前用药",
    allergyHistory: "否认药物过敏",
    tcmLineagePreference: "unrestricted",
    hisRecord: {
      schemaVersion: "tcm-cdss-his-v1",
      source: "tcm-cdss-his",
      caseId: "encounter_signature_001",
      updatedAt: "2026-07-13T00:00:00.000Z",
      tongueImageUploaded: true,
      fields: {
        patientName: "测试患者",
        sex: "男",
        age: "52",
        zhushu: "入睡困难伴心悸三个月",
        tcmTongue: "舌淡，苔薄白",
        tcmPulse: "脉细弱",
        tcmDetail: "否认明显打鼾、目击呼吸暂停及日间嗜睡",
        yongyaoshi: "否认当前用药",
        guomin: "否认药物过敏",
        extraText: "近一周症状无明显加重",
      },
      rawText: "主诉：入睡困难伴心悸三个月；舌淡苔薄白；脉细弱。",
    },
    completeness: { level: "C", redFlag: 0.9, infoGain: 0.8, managementImpact: 0.8, answerability: 0.8 },
    questionRounds: 1,
    maxQuestionRounds: 2,
    conversation: [
      { role: "user", content: "心悸多在劳累后出现，否认晕厥。" },
      { role: "assistant", content: "已记录心悸诱因与晕厥阴性史。" },
    ],
  });
  assert.ok(caseState, "signature fixture must normalize");
  const fixtureGate = withSafetyGate(caseState).safetyGate;
  assert.equal(fixtureGate?.allowDosePrescription, true, `signature route fixture must reach the signature boundary: ${JSON.stringify(fixtureGate)}`);

  const emergencyCase = normalizeCaseStateInput({
    id: "case_emergency_clearance_001",
    customerId: TEST_CUSTOMER_ID,
    phase: "diagnose",
    patient: { name: "测试患者", sex: "女", age: 36 },
    chiefComplaint: "突发人生最剧烈头痛伴恶心呕吐",
    symptoms: { presentHistory: "今日突发人生最剧烈头痛，伴恶心呕吐，既往无类似发作" },
    tongue: "舌边齿痕",
    pulse: "脉来浮而紧",
    pastHistory: "既往无类似发作",
    medicationHistory: "目前无正在使用的中西药",
    allergyHistory: "否认药物及食物过敏",
    hisRecord: {
      schemaVersion: "tcm-cdss-his-v1",
      source: "tcm-cdss-his",
      caseId: "encounter_emergency_clearance_001",
      updatedAt: "2026-07-28T08:00:00.000Z",
      tongueImageUploaded: false,
      fields: {
        patientName: "测试患者",
        sex: "女",
        age: "36岁",
        zhushu: "突发人生最剧烈头痛伴恶心呕吐",
        xianbingshi: "今日突发人生最剧烈头痛，伴恶心呕吐，既往无类似发作",
        tcmTongue: "舌边齿痕",
        tcmPulse: "脉来浮而紧",
        guomin: "否认药物及食物过敏",
        yongyaoshi: "目前无正在使用的中西药",
      },
      rawText: "主诉：突发人生最剧烈头痛伴恶心呕吐；现病史：今日突发人生最剧烈头痛，伴恶心呕吐。",
    },
    conversation: [],
  });
  assert.ok(emergencyCase);
  assert.equal(withSafetyGate(emergencyCase).safetyGate?.status, "red_flag");
  // 逐条处置留痕：清单必须来自当前安全门（与表单、安全门重验同一个投影）。
  const emergencyGate = withSafetyGate(emergencyCase).safetyGate;
  const activeFindings = activeEmergencyClearanceFindingsFromGate(emergencyGate);
  assert.ok(activeFindings.length > 0);
  const validAttestations = activeFindings.map((finding) => ({
    ruleId: finding.ruleId,
    message: finding.message,
    disposition: "excluded_by_objective_workup",
    basis: "已完成头颅CT与神经系统查体，未见蛛网膜下腔出血或局灶体征",
  }));

  // ── 甲方 ⑫⑤ 的复现：内容判据曾经只有 assessmentSummary 的字数 ──────────────
  // 一句「今天天气不错今天天气不错」即可签发 HMAC 凭证、把确定性红旗整条抹掉。
  // 现在三条判据必须同时成立，缺一即不解除（凭证 = 解除约束，方向与系统别处相反）。
  const fillerSummaryOnly = issueEmergencyClearance(
    emergencyCase,
    "今天天气不错今天天气不错今天天气不错",
    undefined,
  );
  assert.equal(fillerSummaryOnly.ok, false, "字数达标但无逐条处置留痕，绝不允许签发排查确认");
  assert.equal(fillerSummaryOnly.ok === false && fillerSummaryOnly.code, "emergency_clearance_attestations_missing");

  const fillerBasis = issueEmergencyClearance(
    emergencyCase,
    "今天天气不错今天天气不错今天天气不错",
    activeFindings.map((finding) => ({
      ruleId: finding.ruleId,
      message: finding.message,
      disposition: "excluded_by_objective_workup",
      basis: "今天天气不错今天天气不错今天天气不错",
    })),
  );
  assert.equal(fillerBasis.ok, false, "客观依据里没有做过的事，不构成解除急诊约束的凭证");
  assert.equal(fillerBasis.ok === false && fillerBasis.code, "emergency_clearance_attestation_basis_not_objective");

  const missingOneFinding = activeFindings.length > 1
    ? issueEmergencyClearance(emergencyCase, "已完成急诊评估", validAttestations.slice(1))
    : undefined;
  if (missingOneFinding) {
    assert.equal(missingOneFinding.ok, false, "漏处置任何一条红旗都不受理");
  }

  const fabricatedFinding = issueEmergencyClearance(
    emergencyCase,
    "已完成急诊影像及神经系统评估，排除急性神经血管事件",
    validAttestations.map((item) => ({ ...item, message: `${item.message}（伪造）` })),
  );
  assert.equal(fabricatedFinding.ok, false, "处置记录对不上当前红旗即不受理");

  const issuedClearance = issueEmergencyClearance(
    emergencyCase,
    "测试患者已经急诊影像及神经系统评估，排除急性神经血管事件",
    validAttestations,
  );
  assert.equal(issuedClearance.ok, true);
  if (!issuedClearance.ok) throw new Error(issuedClearance.error);
  assert.doesNotMatch(issuedClearance.clearance.assessmentSummary, /测试患者/);
  assert.equal(verifyEmergencyClearance({ ...emergencyCase, emergencyClearance: issuedClearance.clearance }), true);
  assert.equal(
    verifyEmergencyClearance({
      ...emergencyCase,
      customerId: "other-hospital",
      emergencyClearance: issuedClearance.clearance,
    }),
    false,
    "急症解除凭证不得跨客户重放",
  );
  const normalizedEmergencyCase = normalizeCaseStateInput({
    ...emergencyCase,
    emergencyClearance: issuedClearance.clearance,
  });
  assert.ok(normalizedEmergencyCase?.emergencyClearance);
  assert.equal(verifyEmergencyClearance(normalizedEmergencyCase), true);
  const persistedEmergencyCase = sanitizeCaseStateForBrowserPersistence(normalizedEmergencyCase);
  assert.equal(verifyEmergencyClearance(persistedEmergencyCase), true);
  assert.notEqual(
    withSafetyGate({ ...emergencyCase, emergencyClearance: issuedClearance.clearance }).safetyGate?.status,
    "red_flag",
  );
  const tamperedClearanceCase = {
    ...emergencyCase,
    emergencyClearance: {
      ...issuedClearance.clearance,
      assessmentSummary: `${issuedClearance.clearance.assessmentSummary}（伪改）`,
    },
  };
  assert.equal(verifyEmergencyClearance(tamperedClearanceCase), false);
  assert.equal(stripInvalidEmergencyClearance(tamperedClearanceCase).emergencyClearance, undefined);
  assert.equal(withSafetyGate(stripInvalidEmergencyClearance(tamperedClearanceCase)).safetyGate?.status, "red_flag");
  caseCount += 12;

  // ── 2026-10-12 线上：甲方 10/8 急症解除 18 次调用 13 次失败（按 nginx 响应字节数还原：
  //    1×409 无红旗、9×400 attestations_missing、1×count_mismatch、1×finding_unmatched）──────
  // 证据判据（逐条一一对应 + 客观依据）一条不放宽；改的是「对不上时怎么说」与受控别名。
  const clearanceSummary = "已完成急诊影像及神经系统评估，排除急性神经血管事件";
  const nonEmergencyCase = normalizeCaseStateInput({
    id: "case_clearance_not_required", chiefComplaint: "咳嗽三天", patient: { sex: "男", age: 30 },
    symptoms: { presentHistory: "三天前受凉后咳嗽，咽痒，无发热" }, conversation: [],
  });
  assert.notEqual(withSafetyGate(nonEmergencyCase).safetyGate?.status, "red_flag");
  const notRequired = issueEmergencyClearance(nonEmergencyCase, clearanceSummary, validAttestations);
  assert.equal(notRequired.ok, true, "无红旗病例不再 409：无需排查确认");
  assert.equal(notRequired.ok && notRequired.clearance, null);
  assert.equal(notRequired.ok && notRequired.notRequired, true);

  const byChineseLabel = issueEmergencyClearance(emergencyCase, clearanceSummary,
    validAttestations.map((item) => ({ ...item, disposition: "已完成客观检查并排除" })));
  assert.equal(byChineseLabel.ok, true, "处置方式写中文标签（受控表内）应受理");
  assert.equal(byChineseLabel.ok && byChineseLabel.clearance.findings[0].disposition, "excluded_by_objective_workup", "签发内容一律落受控英文取值");

  const ruleIds = activeFindings.map((finding) => finding.ruleId);
  if (new Set(ruleIds).size === ruleIds.length) {
    const ruleIdOnly = issueEmergencyClearance(emergencyCase, clearanceSummary,
      validAttestations.map(({ ruleId, disposition, basis }) => ({ ruleId, disposition, basis })));
    assert.equal(ruleIdOnly.ok, true, "只填 ruleId 且唯一对应当前红旗时，用安全门原文补齐 message");
  }
  const messageOnly = issueEmergencyClearance(emergencyCase, clearanceSummary,
    validAttestations.map(({ message, disposition, basis }) => ({ message, disposition, basis })));
  assert.equal(messageOnly.ok, true, "只填 message 且唯一对应当前红旗时，用安全门原文补齐 ruleId");

  const malformed = issueEmergencyClearance(emergencyCase, clearanceSummary,
    validAttestations.map((item) => ({ ...item, disposition: "已经排除了" })));
  assert.equal(malformed.ok, false, "自由文本处置方式仍不受理");
  assert.equal(malformed.ok === false && malformed.code, "emergency_clearance_attestations_missing");
  assert.match(malformed.ok === false ? malformed.error : "", /第 1 条 disposition/, "逐处指出哪条哪个字段，而不是笼统地说未提交");
  assert.equal(malformed.ok === false && malformed.details?.activeFindings.length, activeFindings.length, "400 附当前要逐条处置的红旗清单");
  assert.equal(malformed.ok === false && malformed.details?.allowedDispositions.length, 4);
  assert.equal(malformed.ok === false && malformed.details?.problems[0].field, "disposition");

  const absent = issueEmergencyClearance(emergencyCase, clearanceSummary, undefined);
  assert.equal(absent.ok === false && absent.code, "emergency_clearance_attestations_missing");
  assert.match(absent.ok === false ? absent.error : "", /请对当前每一条急危重线索/, "真没提交时沿用原文案");

  const labelWithoutEvidence = issueEmergencyClearance(emergencyCase, clearanceSummary,
    validAttestations.map((item) => ({ ...item, disposition: "已完成客观检查并排除", basis: "今天天气不错今天天气不错今天天气不错" })));
  assert.equal(labelWithoutEvidence.ok === false && labelWithoutEvidence.code, "emergency_clearance_attestation_basis_not_objective",
    "接受中文标签不放宽客观依据判据");
  const forgedMessageOnly = issueEmergencyClearance(emergencyCase, clearanceSummary,
    validAttestations.map(({ message, disposition, basis }) => ({ message: `${message}（伪造）`, disposition, basis })));
  assert.equal(forgedMessageOnly.ok, false, "补齐只认安全门原文，对不上的 message 照旧不受理");
  caseCount += 10;

  const reasoning = normalizeReasoningV2({
    schemaVersion: "tcm-cdss-reasoning-v2",
    stage: "diagnose",
    completeness: { level: "C", redFlag: 0.9, infoGain: 0.8, managementImpact: 0.8, answerability: 0.8 },
    westernDiagnosis: {
      primary: {
        name: "慢性失眠障碍倾向",
        status: "考虑",
        confidence: "中",
        supportingFacts: ["入睡困难伴心悸三个月"],
        limitations: ["尚需结合日间功能受损情况复核"],
        suggestedChecks: ["必要时完善血常规与心电图"],
        evidence: { evidenceLevel: "model_inference", source: "基于本例已提供病史与四诊信息", confidence: "中" },
      },
      differentials: [],
    },
    overview: {
      primarySyndrome: "心脾两虚证",
      overallPathogenesis: "心脾两虚，气血不足，心神失养",
      overallTherapy: "补益心脾，养血安神",
      recommendedFormulaDirection: "归脾汤加减",
      recommendedFormulaNames: ["归脾汤"],
      formulaSelectionMode: "single",
      evidence: { evidenceLevel: "model_inference", source: "基于本例四诊与病史推断", confidence: "中" },
    },
    pathogenesis: {
      summary: "思虑劳倦损伤心脾，气血生化不足，心神失养。",
      locationDifferentiation: {
        items: ["心", "脾"],
        evidence: { evidenceLevel: "model_inference", source: "本例四诊", confidence: "中" },
      },
      natureDifferentiation: {
        items: ["气血两虚"],
        evidence: { evidenceLevel: "model_inference", source: "本例四诊", confidence: "中" },
      },
      chain: [{
        nodeId: "P1",
        patientFact: "入睡困难伴心悸三个月",
        syndromeEvidence: "入睡困难、心悸、纳差、舌淡脉细弱",
        pathogenesis: "心脾两虚，气血不足",
        therapyDirection: "补益心脾，养血安神",
        pathogenesisType: "始动",
        biaoBen: "本",
        evidence: { evidenceLevel: "model_inference", source: "本例资料", confidence: "中" },
      }],
      uncertainties: [{ item: "血常规", reason: "尚未提供", affects: "贫血鉴别" }],
    },
    therapy: {
      overallPrinciple: "补益心脾，养血安神",
      subTherapies: [{
        therapy: "益气养血",
        targetPathogenesis: "气血生化不足",
        priority: "主要",
        evidence: { evidenceLevel: "model_inference", source: "本例资料", confidence: "中" },
      }],
    },
    formula: null,
    nonPharma: {
      diet: "少量多餐，避免辛辣油腻；可用山药小米粥作为早餐，每周3次。",
      lifestyle: "固定作息",
      emotion: "减少过度思虑",
      acupointCare: "内关、神门按揉",
      monitoring: [{ metric: "睡眠时长", timing: "每日", trigger: "连续三日恶化时复诊" }],
    },
    lineageAdaptation: {
      schemaVersion: "tcm-cdss-reasoning-v2",
      lineageCode: "unrestricted",
      label: "不限定",
      applicable: "partial",
      applicabilityReason: "按本例证据辨治",
      influencedDecisions: [{ aspect: "辨证视角", detail: "以心脾气血为核心复核" }],
      unaffectedBySafety: ["红旗排查", "剂量安全"],
      safetyDeference: "安全规则优先",
    },
    management: {
      redFlagLoop: "若心悸伴晕厥或胸痛立即就医",
      mustCollect: ["血常规", "心电图"],
      followupSafetyNet: "一周复诊评估睡眠与心悸变化",
    },
  });
  assert.ok(reasoning, "reasoning fixture must normalize");

  const context = buildDiagnoseContractSignatureContext(caseState);
  const signed = signDiagnoseReasoning(reasoning, context);

  check("valid normalized M03 verifies", () => {
    assert.equal(signed.contractSignatureVersion, DIAGNOSE_CONTRACT_SIGNATURE_VERSION);
    assert.equal(verifyDiagnoseReasoningSignature(signed, caseState), true);
    assert.equal(verifyDiagnoseReasoningSignature(normalizeReasoningV2(clone(signed)), clone(caseState)), true);
  });

  check("independent clinical-review attestation is signed and tamper evident", () => {
    const reviewedReasoning = clone(reasoning);
    reviewedReasoning.clinicalReview = {
      status: "accepted",
      provider: "review-provider",
      model: "independent-review-model",
      source: "preferred",
      reviewedPayloadHash: `sha256:${"a".repeat(64)}`,
    };
    const reviewedSigned = signDiagnoseReasoning(reviewedReasoning, context);
    assert.equal(reviewedSigned.clinicalReview.reviewedPayloadHash, clinicalReviewPayloadHash(reviewedSigned));
    assert.notEqual(reviewedSigned.clinicalReview.reviewedPayloadHash, reviewedReasoning.clinicalReview.reviewedPayloadHash);
    assert.equal(verifyDiagnoseReasoningSignature(reviewedSigned, caseState), true);
    for (const mutate of [
      (value) => { value.clinicalReview.status = "unavailable"; },
      (value) => { value.clinicalReview.model = "tampered-review-model"; },
      (value) => { value.clinicalReview.reviewedPayloadHash = `sha256:${"b".repeat(64)}`; },
    ]) {
      const tampered = clone(reviewedSigned);
      mutate(tampered);
      assert.equal(verifyDiagnoseReasoningSignature(tampered, caseState), false);
    }
  });

  check("signature integrity remains distinct from clinical sufficiency", () => {
    const ungrounded = clone(reasoning);
    ungrounded.pathogenesis.chain = [];
    const signedUngrounded = signDiagnoseReasoning(ungrounded, context);
    assert.equal(verifyDiagnoseReasoningSignature(signedUngrounded, caseState), true, "HMAC verifies integrity, not clinical sufficiency");
    assert.equal(hasExecutableSignedM03(signedUngrounded), true, "the browser recognizes only the envelope; the server remains authoritative");
  });

  for (const [name, mutate] of [
    ["management.redFlagLoop", (value) => { value.management.redFlagLoop = "被修改的管理闭环"; }],
    ["completeness.answerability", (value) => { value.completeness.answerability = 0.2; }],
    ["overview.evidence.source", (value) => { value.overview.evidence.source = "被替换的证据来源"; }],
    ["pathogenesis.uncertainties", (value) => { value.pathogenesis.uncertainties[0].affects = "被修改的影响范围"; }],
    // monitoring(metric/timing/trigger) 三元组已被自由文本 precautions 取代。签名覆盖的是整个
    // normalize 后对象而不是字段白名单，所以新字段自动进入签名载荷——这条断言正是用来证明
    // 「换了字段之后新字段依然被签名保护」，不能因为旧字段没了就删掉。
    ["nonPharma.precautions", (value) => { value.nonPharma.precautions[0] = "被篡改的注意事项"; }],
  ]) {
    check(`previously unsigned field rejects: ${name}`, () => {
      const tampered = clone(signed);
      mutate(tampered);
      assert.equal(verifyDiagnoseReasoningSignature(tampered, caseState), false);
    });
  }

  check("core M03 mutation rejects", () => {
    const tampered = clone(signed);
    tampered.overview.primarySyndrome = "痰热扰心证";
    assert.equal(verifyDiagnoseReasoningSignature(tampered, caseState), false);
  });

  const semanticSuggestedReasoning = clone(reasoning);
  semanticSuggestedReasoning.overview.primarySyndrome = "心脾劳虚";
  semanticSuggestedReasoning.overview.recommendedFormulaDirection = "归脾汤加减";
  semanticSuggestedReasoning.overview.recommendedFormulaNames = [];
  semanticSuggestedReasoning.overview.formulaSelectionMode = "self_devised";
  semanticSuggestedReasoning.overview.deferredFormulaSelection = {
    direction: "归脾汤加减",
    names: ["归脾汤"],
    mode: "single",
    reason: "semantic_mapping_pending_clinician_confirmation",
  };
  semanticSuggestedReasoning.terminologyMappings = [{
    namespace: "tcm_syndrome",
    fieldPath: "overview.primarySyndrome",
    originalText: "心脾劳虚",
    candidateId: "heart_spleen_deficiency",
    canonical: "心脾两虚",
    resolvedBy: "deepseek_closed_set",
    status: "suggested",
    confidence: 0.91,
    model: "deepseek-v4-flash",
    consensus: true,
    cache: "miss",
  }];
  const semanticSuggestedSigned = signDiagnoseReasoning(semanticSuggestedReasoning, context);

  check("semantic mapping trace is covered by the M03 signature", () => {
    const tampered = clone(semanticSuggestedSigned);
    tampered.terminologyMappings[0].candidateId = "tampered_candidate";
    assert.equal(verifyDiagnoseReasoningSignature(tampered, caseState), false);
  });

  check("clinician confirmation replaces the primary syndrome and restores only the signed deferred formula", () => {
    const result = confirmControlledTerminologyMapping(
      { ...caseState, reasoningDiagnose: semanticSuggestedSigned, reasoningV2: semanticSuggestedSigned },
      {
        namespace: "tcm_syndrome",
        fieldPath: "overview.primarySyndrome",
        candidateId: "heart_spleen_deficiency",
      },
    );
    assert.equal(result.ok, true);
    assert.equal(result.reasoning.overview.primarySyndrome, "心脾两虚");
    assert.equal(result.reasoning.terminologyMappings[0].status, "clinician_confirmed");
    assert.deepEqual(result.restoredFormulaNames, ["归脾汤"]);
    assert.deepEqual(result.reasoning.overview.recommendedFormulaNames, ["归脾汤"]);
    assert.equal(result.reasoning.overview.deferredFormulaSelection, undefined);
    assert.equal(result.reasoning.clinicalReview.status, "unavailable");
    assert.equal(
      verifyDiagnoseReasoningSignature(
        result.reasoning,
        { ...caseState, reasoningDiagnose: semanticSuggestedSigned, reasoningV2: semanticSuggestedSigned },
      ),
      true,
    );
  });

  check("confirmation rejects a selector absent from the signed suggestion set", () => {
    const result = confirmControlledTerminologyMapping(
      { ...caseState, reasoningDiagnose: semanticSuggestedSigned, reasoningV2: semanticSuggestedSigned },
      {
        namespace: "tcm_syndrome",
        fieldPath: "overview.primarySyndrome",
        candidateId: "invented_candidate",
      },
    );
    assert.equal(result.ok, false);
    assert.equal(result.code, "terminology_suggestion_not_current");
  });

  check("cross-case replay rejects", () => {
    assert.equal(verifyDiagnoseReasoningSignature(signed, { ...caseState, id: "case_signature_002" }), false);
  });

  check("cross-encounter replay rejects", () => {
    const replayed = clone(caseState);
    replayed.hisRecord.caseId = "encounter_signature_002";
    assert.equal(verifyDiagnoseReasoningSignature(signed, replayed), false);
  });

  check("cross-customer replay rejects before upstream use", () => {
    const replayed = clone(caseState);
    replayed.customerId = "other-hospital";
    assert.equal(verifyDiagnoseReasoningSignature(signed, replayed), false);
  });

  check("clinical snapshot mutation rejects", () => {
    const changed = clone(caseState);
    changed.hisRecord.fields.zhushu = "入睡困难伴新发胸痛";
    assert.equal(verifyDiagnoseReasoningSignature(signed, changed), false);
  });

  check("non-authoritative chief alias does not invalidate HIS-bound signature", () => {
    const changed = clone(caseState);
    changed.chiefComplaint = "被 HIS 主诉覆盖的旧别名";
    assert.equal(verifyDiagnoseReasoningSignature(signed, changed), true);
  });

  check("conversation mutation rejects", () => {
    const changed = clone(caseState);
    changed.conversation.push({ role: "user", content: "新增：昨夜出现晕厥。" });
    assert.equal(verifyDiagnoseReasoningSignature(signed, changed), false);
  });

  check("workflow outputs and timestamps do not invalidate clinical binding", () => {
    const workflowOnly = clone(caseState);
    workflowOnly.phase = "prescribe";
    workflowOnly.diagnosis = "客户正文";
    workflowOnly.prescription = "候选处方正文";
    workflowOnly.riskAssessment = "审方正文";
    workflowOnly.hisRecord.updatedAt = "2030-01-01T00:00:00.000Z";
    workflowOnly.faceCapture.updatedAt = "2030-01-01T00:00:00.000Z";
    workflowOnly.completeness = { level: "B", redFlag: 0.2, infoGain: 0.3, managementImpact: 0.4, answerability: 0.5 };
    workflowOnly.questionRounds = 9;
    workflowOnly.maxQuestionRounds = 9;
    workflowOnly.skipDifferentiationGate = true;
    workflowOnly.conversation.push({ role: "assistant", content: "重试时重新生成的追问文案" });
    assert.equal(verifyDiagnoseReasoningSignature(signed, workflowOnly), true);
  });

  check("legacy snapshot without signature version rejects", () => {
    const legacy = clone(signed);
    delete legacy.contractSignatureVersion;
    assert.equal(verifyDiagnoseReasoningSignature(legacy, caseState), false);
  });

  check("malformed signature rejects without throwing", () => {
    const malformed = { ...signed, contractSignature: "hmac-sha256:not-a-valid-signature" };
    assert.equal(verifyDiagnoseReasoningSignature(malformed, caseState), false);
  });

  check("final diagnosis content is signed with supplied context", () => {
    const content = [
      "## 辨证结论",
      "候选结论正文。",
      "<!-- DIAGNOSIS_JSON_START -->",
      JSON.stringify(reasoning),
      "<!-- DIAGNOSIS_JSON_END -->",
    ].join("\n");
    const signedContent = applyDiagnoseContractSignature(content, context);
    const signedJson = JSON.parse(signedContent.split("<!-- DIAGNOSIS_JSON_START -->")[1].split("<!-- DIAGNOSIS_JSON_END -->")[0]);
    assert.equal(verifyDiagnoseReasoningSignature(signedJson, caseState), true);
  });

  check("content signing preserves the attached independent-review attestation", () => {
    const reviewedReasoning = clone(reasoning);
    reviewedReasoning.clinicalReview = {
      status: "accepted",
      provider: "review-provider",
      model: "independent-review-model",
      source: "cross_model_fallback",
      reviewedPayloadHash: `sha256:${"c".repeat(64)}`,
    };
    const content = [
      "## 辨证结论",
      "候选结论正文。",
      "<!-- DIAGNOSIS_JSON_START -->",
      JSON.stringify(reviewedReasoning),
      "<!-- DIAGNOSIS_JSON_END -->",
    ].join("\n");
    const signedContent = applyDiagnoseContractSignature(content, context);
    const signedJson = JSON.parse(signedContent.split("<!-- DIAGNOSIS_JSON_START -->")[1].split("<!-- DIAGNOSIS_JSON_END -->")[0]);
    assert.equal(signedJson.clinicalReview.status, reviewedReasoning.clinicalReview.status);
    assert.equal(signedJson.clinicalReview.provider, reviewedReasoning.clinicalReview.provider);
    assert.equal(signedJson.clinicalReview.model, reviewedReasoning.clinicalReview.model);
    assert.equal(signedJson.clinicalReview.source, reviewedReasoning.clinicalReview.source);
    assert.equal(signedJson.clinicalReview.reviewedPayloadHash, clinicalReviewPayloadHash(signedJson));
    assert.notEqual(signedJson.clinicalReview.reviewedPayloadHash, reviewedReasoning.clinicalReview.reviewedPayloadHash);
    assert.equal(verifyDiagnoseReasoningSignature(signedJson, caseState), true);
  });

  const prescribeCase = { ...caseState, phase: "prescribe", reasoningDiagnose: signed };
  const prescribeReasoning = normalizeReasoningV2({
    ...clone(reasoning),
    stage: "prescribe",
    formula: {
      candidates: [{
        name: "归脾汤加减候选",
        formulaNames: ["归脾汤"],
        positioning: "首选",
        constructionType: "single_base",
        modificationStatus: "modified",
        formulaSource: { evidenceLevel: "classic", source: "《济生方》归脾汤", confidence: "高" },
        therapyMatch: "补益心脾，养血安神",
        applicable: "用于本例心脾两虚、心神失养候选思路",
        notApplicable: "出现急症线索或与现场四诊不符时不采纳",
        herbs: [{
          name: "酸枣仁",
          processing: "炒",
          dose: "15g",
          role: "君",
          prescriptionRole: "养心安神",
          targetKind: "pathogenesis_node",
          targetRef: "P1",
          targetPathogenesis: "心神失养",
          function: "养心益肝，安神",
          isToxic: false,
          decoctionRequirement: "捣碎后同煎",
          evidence: { evidenceLevel: "model_inference", source: "基于本例病机与经典方义", confidence: "中" },
        }],
        formulaAnalysis: "以养心安神药味对应心神失养病机，具体剂量由医生复核。",
        decoction: {
          doseCount: "5剂",
          method: "每日1剂，煎煮2次，合并药液后早晚分服",
          course: "5日",
          followUpNode: "完成5剂后复诊",
          dosesPerDay: 1,
          administrationTimesPerDay: 2,
        },
      }],
      patentAndWestern: [],
      modifications: [],
    },
  });
  assert.ok(prescribeReasoning, "prescribe fixture must normalize");
  const prescribeContext = buildPrescribeContractSignatureContext(prescribeCase);
  const signedPrescribe = signPrescribeReasoning(prescribeReasoning, prescribeContext);

  check("valid normalized M04 verifies against the current case and signed M03", () => {
    assert.equal(signedPrescribe.contractSignatureVersion, PRESCRIBE_CONTRACT_SIGNATURE_VERSION);
    assert.equal(signedPrescribe.clinicalReview.status, "unavailable");
    assert.equal(signedPrescribe.clinicalReview.reviewedPayloadHash, clinicalReviewPayloadHash(signedPrescribe));
    assert.equal(verifyPrescribeReasoningSignature(signedPrescribe, prescribeCase), true);
  });

  check("new M04 signatures canonicalize legacy combined modification fields", () => {
    const legacy = clone(prescribeReasoning);
    legacy.formula.modifications = [{
      trigger: "心悸仍明显",
      targetPathogenesis: "心神失养",
      action: "加茯神",
      doseOrHandling: null,
      reason: "增强宁心安神方向",
      riskNote: "实际采用时须重新审方",
      evidence: { evidenceLevel: "model_inference", source: "旧签名快照兼容测试", confidence: "中" },
    }];
    const signedLegacy = signPrescribeReasoning(legacy, prescribeContext);
    assert.equal(signedLegacy.formula.modifications[0].action, "加");
    assert.equal(signedLegacy.formula.modifications[0].herbName, "茯神");
    assert.equal(verifyPrescribeReasoningSignature(signedLegacy, prescribeCase), true);
  });

  check("new M04 signatures reject conflicting legacy and split modification identities", () => {
    const conflicting = clone(prescribeReasoning);
    conflicting.formula.modifications = [{
      trigger: "心悸仍明显",
      targetPathogenesis: "心神失养",
      action: "加远志",
      herbName: "茯神",
      doseOrHandling: null,
      reason: "增强宁心安神方向",
      riskNote: "实际采用时须重新审方",
      evidence: { evidenceLevel: "model_inference", source: "冲突身份反证测试", confidence: "中" },
    }];
    assert.throws(
      () => signPrescribeReasoning(conflicting, prescribeContext),
      /invalid M04 modification contract/,
    );
  });

  for (const [name, mutate] of [
    ["herb dose", (value) => { value.formula.candidates[0].herbs[0].dose = "30g"; }],
    ["clinical-review status", (value) => { value.clinicalReview.status = "accepted"; }],
    ["clinical-review payload hash", (value) => { value.clinicalReview.reviewedPayloadHash = `sha256:${"d".repeat(64)}`; }],
  ]) {
    check(`M04 payload tampering rejects: ${name}`, () => {
      const tampered = clone(signedPrescribe);
      mutate(tampered);
      assert.equal(verifyPrescribeReasoningSignature(tampered, prescribeCase), false);
    });
  }

  // SCOPE-01 受理裁决范围(2026-08-03 根源工程): scope 在签名域内——
  // 归一化保留字段、签名后验证通过、任何篡改(增删码/整体注入)即验签失败。
  check("acceptanceScope 随签名下发且归一化保留", () => {
    const withScope = clone(prescribeReasoning);
    withScope.clinicalReview = {
      status: "accepted", provider: "DeepSeek", model: "deepseek-v4-flash", source: "preferred",
      acceptanceScope: {
        waivedIssueCodes: ["transparent_therapy_coverage"],
        qualityAnnotationCodes: ["transparent_therapy_coverage", "herb_plan_mismatch"],
      },
    };
    const normalized = normalizeReasoningV2(withScope);
    assert.deepEqual(
      normalized.clinicalReview.acceptanceScope,
      withScope.clinicalReview.acceptanceScope,
      "normalizeReasoningV2 必须保留 acceptanceScope",
    );
    const signedWithScope = signPrescribeReasoning(normalized, prescribeContext);
    assert.equal(verifyPrescribeReasoningSignature(signedWithScope, prescribeCase), true);
    const tamperedScope = clone(signedWithScope);
    tamperedScope.clinicalReview.acceptanceScope.waivedIssueCodes.push("dose_out_of_range");
    assert.equal(
      verifyPrescribeReasoningSignature(tamperedScope, prescribeCase), false,
      "往 waived 里塞码必须破坏签名",
    );
    const injectedScope = clone(signedPrescribe);
    injectedScope.clinicalReview.acceptanceScope = { waivedIssueCodes: ["x"], qualityAnnotationCodes: [] };
    assert.equal(
      verifyPrescribeReasoningSignature(injectedScope, prescribeCase), false,
      "对未带 scope 的签名载荷注入 scope 必须破坏签名",
    );
  });

  check("transport fallback provenance is normalized, signed, and tamper evident", () => {
    const withFallback = clone(prescribeReasoning);
    withFallback.clinicalReview = {
      status: "accepted",
      provider: "review-provider",
      model: "qwen3.8-max",
      source: "preferred",
      generationFallback: {
        reason: "connect_timeout",
        fromModel: "qwen3.8-max",
        toModel: "qwen3.7-plus",
        attempt: 2,
      },
    };
    const normalized = normalizeReasoningV2(withFallback);
    assert.deepEqual(normalized.clinicalReview.generationFallback, withFallback.clinicalReview.generationFallback);
    const signedWithFallback = signPrescribeReasoning(normalized, prescribeContext);
    assert.equal(verifyPrescribeReasoningSignature(signedWithFallback, prescribeCase), true);
    const tamperedFallback = clone(signedWithFallback);
    tamperedFallback.clinicalReview.generationFallback.toModel = "qwen3.8-max";
    assert.equal(
      verifyPrescribeReasoningSignature(tamperedFallback, prescribeCase),
      false,
      "fallback model provenance is part of the signed clinical contract",
    );
  });

  check("reviewer repair quality attestation is preserved and tamper evident", () => {
    const withQualityReview = clone(prescribeReasoning);
    withQualityReview.clinicalReview = {
      status: "accepted",
      reviewDecision: "repair",
      reviewIssueCode: "herb_plan_mismatch",
      provider: "review-provider",
      model: "independent-review-model",
      source: "preferred",
      acceptanceScope: {
        waivedIssueCodes: [],
        qualityAnnotationCodes: ["herb_plan_mismatch"],
      },
    };
    const normalized = normalizeReasoningV2(withQualityReview);
    assert.equal(normalized.clinicalReview.reviewDecision, "repair");
    assert.equal(normalized.clinicalReview.reviewIssueCode, "herb_plan_mismatch");
    const signedQualityReview = signPrescribeReasoning(normalized, prescribeContext);
    assert.equal(verifyPrescribeReasoningSignature(signedQualityReview, prescribeCase), true);
    for (const mutate of [
      (value) => { value.clinicalReview.reviewDecision = "accepted"; },
      (value) => { value.clinicalReview.reviewIssueCode = "dose_rationale_concern"; },
    ]) {
      const tampered = clone(signedQualityReview);
      mutate(tampered);
      assert.equal(verifyPrescribeReasoningSignature(tampered, prescribeCase), false);
    }
  });

  check("M04 cross-case replay rejects", () => {
    assert.equal(verifyPrescribeReasoningSignature(signedPrescribe, { ...prescribeCase, id: "case_signature_m04_replay" }), false);
  });

  check("M04 cross-encounter replay rejects", () => {
    const replayed = clone(prescribeCase);
    replayed.hisRecord.caseId = "encounter_signature_m04_replay";
    assert.equal(verifyPrescribeReasoningSignature(signedPrescribe, replayed), false);
  });

  check("M04 rejects replacement with a different valid M03 conclusion", () => {
    const alternateM03 = clone(reasoning);
    alternateM03.overview.primarySyndrome = "肝郁血虚证";
    alternateM03.overview.overallPathogenesis = "肝郁血虚，心神失养";
    const alternateSignedM03 = signDiagnoseReasoning(alternateM03, context);
    assert.equal(verifyDiagnoseReasoningSignature(alternateSignedM03, caseState), true);
    assert.equal(verifyPrescribeReasoningSignature(signedPrescribe, {
      ...prescribeCase,
      reasoningDiagnose: alternateSignedM03,
    }), false);
  });

  check("final prescription content is signed with supplied M03-bound context", () => {
    const content = [
      "## 候选方药",
      "结构化候选正文。",
      "<!-- DIAGNOSIS_JSON_START -->",
      JSON.stringify(prescribeReasoning),
      "<!-- DIAGNOSIS_JSON_END -->",
    ].join("\n");
    const signedContent = applyPrescribeContractSignature(content, prescribeContext);
    const signedJson = JSON.parse(signedContent.split("<!-- DIAGNOSIS_JSON_START -->")[1].split("<!-- DIAGNOSIS_JSON_END -->")[0]);
    assert.equal(verifyPrescribeReasoningSignature(signedJson, prescribeCase), true);
  });

  check("clinical hash is deterministic after request normalization round trip", () => {
    assert.deepEqual(
      buildDiagnoseContractSignatureContext(caseState),
      buildDiagnoseContractSignatureContext(normalizeCaseStateInput(clone(caseState))),
    );
  });

  check("browser name redaction preserves signature when clinical facts are unchanged", () => {
    const namedCase = clone(caseState);
    namedCase.hisRecord.fields.patientName = "王小明";
    namedCase.chiefComplaint = "王小明自述入睡困难伴心悸三个月";
    namedCase.symptoms.note = "患者王小明近日多梦易醒";
    namedCase.conversation.push({ role: "user", content: "王小明表示劳累后心悸，否认晕厥。" });
    namedCase.hisRecord.rawText = "患者：王小明，主诉入睡困难伴心悸三个月。";
    const namedSigned = signDiagnoseReasoning(reasoning, buildDiagnoseContractSignatureContext(namedCase));
    const persisted = sanitizeCaseStateForBrowserPersistence(namedCase);
    assert.equal(persisted.hisRecord.fields.patientName, undefined);
    assert.match(persisted.chiefComplaint, /姓名已脱敏/);
    const directlyPersistedTwice = sanitizeCaseStateForBrowserPersistence(persisted);
    assert.equal(directlyPersistedTwice.patient.occupation, "教育工作");
    assert.match(directlyPersistedTwice.chiefComplaint, /姓名已脱敏/);
    const persistedTwice = sanitizeCaseStateForBrowserPersistence(normalizeCaseStateInput(persisted));
    assert.equal(persistedTwice.patient.occupation, "教育工作");
    assert.deepEqual(
      buildDiagnoseContractSignatureContext(namedCase),
      buildDiagnoseContractSignatureContext(normalizeCaseStateInput(persisted)),
      "PHI redaction must be idempotent for the signed clinical-input context",
    );
    assert.equal(verifyDiagnoseReasoningSignature(namedSigned, normalizeCaseStateInput(persisted)), true);
  });

  check("clinical mutation still rejects after browser name redaction", () => {
    const namedCase = clone(caseState);
    namedCase.hisRecord.fields.patientName = "王小明";
    namedCase.chiefComplaint = "王小明自述入睡困难伴心悸三个月";
    const namedSigned = signDiagnoseReasoning(reasoning, buildDiagnoseContractSignatureContext(namedCase));
    const persisted = sanitizeCaseStateForBrowserPersistence(namedCase);
    persisted.hisRecord.fields.zhushu = `${persisted.hisRecord.fields.zhushu}，新增胸痛`;
    assert.equal(verifyDiagnoseReasoningSignature(namedSigned, normalizeCaseStateInput(persisted)), false);
  });

  // Route probes use a locally generated, HMAC-attested empty semantic result. This reaches the
  // signature/grounding branch without an external model call and without weakening the production
  // trust boundary by disabling the semantic layer.
  const routeBaseCase = await maybeAttachClinicalFactsBackstop(
    caseState,
    async () => JSON.stringify({ redFlags: [] }),
  );
  check("clinical facts attestation is tenant bound", () => {
    assert.equal(
      hasValidClinicalFactsAttestation(routeBaseCase.clinicalFacts, Date.now(), undefined, TEST_CUSTOMER_ID),
      true,
    );
    assert.equal(
      hasValidClinicalFactsAttestation(routeBaseCase.clinicalFacts, Date.now(), undefined, "other-hospital"),
      false,
    );
  });
  assert.equal(routeBaseCase.clinicalFacts?.semanticStatus, "checked");
  assert.equal(routeBaseCase.clinicalFacts?.resultSource, "fresh");
  assert.match(routeBaseCase.clinicalFacts?.attestation || "", /^hmac-sha256:[a-f0-9]{64}$/);
  const { POST: prescribePost } = require("../src/app/api/diagnosis/prescribe/route.ts");
  const { POST: postPrescriptionRisk } = require("../src/app/api/diagnosis/post-prescription-risk/route.ts");
  const { POST: assessPost } = require("../src/app/api/diagnosis/assess/route.ts");
  const { POST: hisSchemePost } = require("../src/app/api/diagnosis/his-scheme/route.ts");
  const routeRequest = (path, routeCaseState, customerId = TEST_CUSTOMER_ID) => new Request(`http://localhost${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-cdss-customer-id": customerId },
    body: JSON.stringify({ caseState: routeCaseState }),
  });
  // 签名/凭据只标注、不拦截（owner 2026-10-12；contract-provenance.ts）：路由照常往下走，
  // 来源问题经 contract_provenance 遥测与 warnings/正文提示可见。
  const provenanceDuring = async (run) => {
    const issues = [];
    const previousInfo = console.info;
    console.info = (label, payload, ...rest) => {
      if (label === "[tcm-cdss:telemetry] contract_provenance") issues.push(...(payload?.issues || []));
      return previousInfo.call(console, label, payload, ...rest);
    };
    try {
      return { result: await run(), issues };
    } finally {
      console.info = previousInfo;
    }
  };
  const streamText = async (response) => (await response.text()).split("\n").filter(Boolean)
    .map((line) => { try { return JSON.parse(line).content || ""; } catch { return ""; } }).join("");

  await checkAsync("prescribe route proceeds on a cross-customer M03 and records it as unverified (signatures never block)", async () => {
    const replayed = clone(routeBaseCase);
    replayed.customerId = "other-hospital";
    replayed.reasoningDiagnose = clone(signed);
    const previousFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      throw new Error("cross-customer replay reached upstream");
    };
    try {
      const { result: response, issues } = await provenanceDuring(() => prescribePost(routeRequest(
        "/api/diagnosis/prescribe",
        replayed,
        "other-hospital",
      )));
      assert.notEqual(response.status, 409, "签名不一致不再拒绝");
      assert.deepEqual(issues, ["m03_unverified"]);
    } finally {
      globalThis.fetch = previousFetch;
    }
  });

  await checkAsync("prescribe route rejects a correctly signed but clinically ungrounded M03", async () => {
    const ungrounded = clone(reasoning);
    ungrounded.pathogenesis.chain = [];
    const routeCase = clone(routeBaseCase);
    routeCase.reasoningDiagnose = signDiagnoseReasoning(ungrounded, context);
    const response = await prescribePost(routeRequest("/api/diagnosis/prescribe", routeCase));
    assert.equal(response.status, 200);
    assert.match(await response.text(), /缺少有效的西医诊断、中医证候与病例依据结果/);
  });

  await checkAsync("withholding dose no longer cancels candidate generation", async () => {
    // ── 剂量授权轴 ≠ 候选生成轴（owner 决策 2026-09-13）────────────────────────────
    // 红旗仍然收回剂量（CDSS_REDFLAG_DOSE_AUTHORIZATION 默认 withhold ⇒
    // candidateMode=non_dose_only），但**必须照常进入生成**：222 例实测 published_case-82
    // 的 M03 已有气血亏虚工作判断与 2 个病机节点，M04 却一味药都没生成，医生只拿到一页
    // 固定说明。判据用「有没有打到上游」——这正是此前被跳过的那一步。
    // （生成前拦截只在 CDSS_GATE_DISPOSITION=block 回退档存在，2026-09-25 随该档删除。）
    const { derivePrescriptionPermission } = require("../src/lib/diagnosis-safety.ts");
    const doseAxisBase = clone(caseState);
    doseAxisBase.id = "case_signature_route_dose_axis";
    doseAxisBase.chiefComplaint = "当前持续压榨性胸痛30分钟未缓解，伴大汗";
    doseAxisBase.hisRecord.caseId = doseAxisBase.id;
    doseAxisBase.hisRecord.fields.zhushu = doseAxisBase.chiefComplaint;
    doseAxisBase.hisRecord.rawText = `主诉：${doseAxisBase.chiefComplaint}`;
    const doseAxisCase = await maybeAttachClinicalFactsBackstop(
      doseAxisBase,
      async () => JSON.stringify({ redFlags: [] }),
    );
    doseAxisCase.reasoningDiagnose = signDiagnoseReasoning(
      reasoning,
      buildDiagnoseContractSignatureContext(doseAxisCase),
    );
    // 剂量一致化（用户 2026-10-26 决定 D4）起红旗缺省给剂量；本条测的是「剂量收回时照常进入生成」，在旧口径下跑。
    const stubEnv = { AI_TEXT_PROVIDER: "bailian-qwen", BAILIAN_QWEN_API_KEY: "signature-test-fake-key", BAILIAN_QWEN_MODEL: "qwen3.8-flash", CDSS_DOSE_CONSISTENCY: "false" };
    const priorDosePolicy = process.env.CDSS_DOSE_CONSISTENCY;
    process.env.CDSS_DOSE_CONSISTENCY = "false";
    assert.equal(derivePrescriptionPermission(withSafetyGate(doseAxisCase)).candidateMode, "non_dose_only",
      "前提：本例剂量授权确实被收回");
    if (priorDosePolicy === undefined) delete process.env.CDSS_DOSE_CONSISTENCY;
    else process.env.CDSS_DOSE_CONSISTENCY = priorDosePolicy;
    // 假密钥让路由真正发起上游请求；fetch 被拦截为 503，路由应在**生成之后**走上游不可用兜底。
    const savedEnv = Object.fromEntries(Object.keys(stubEnv).map((key) => [key, process.env[key]]));
    const previousFetch = globalThis.fetch;
    const upstreamPrompts = [];
    Object.assign(process.env, stubEnv);
    globalThis.fetch = async (_url, init = {}) => {
      try {
        upstreamPrompts.push((JSON.parse(init.body).messages || []).map((message) => String(message.content)).join("\n"));
      } catch {
        upstreamPrompts.push("");
      }
      return new Response("{}", { status: 503 });
    };
    try {
      const response = await prescribePost(routeRequest("/api/diagnosis/prescribe", doseAxisCase));
      const body = await response.text();
      assert.equal(response.status, 200);
      assert.ok(upstreamPrompts.length > 0, "剂量收回不得在生成之前返回固定说明页：必须打到上游");
      assert.ok(upstreamPrompts.some((prompt) => prompt.includes("【剂量授权暂缓】")),
        "M04 提示词必须告知模型本例剂量授权暂缓（照常出完整候选、服务端不显示用量）");
      assert.match(body, /CDSS_REASON_CODE:upstream_model_unavailable/, "上游 503 ⇒ 生成之后的上游不可用兜底，而不是生成前拦截页");
      assert.doesNotMatch(body, /\|\s*药味\s*\|\s*剂量|\b\d+(?:\.\d+)?\s*(?:g|克)\b/i, "兜底页不得出现用量");
    } finally {
      globalThis.fetch = previousFetch;
      for (const [key, value] of Object.entries(savedEnv)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  await checkAsync("M04 prompt carries no instruction about the removed M03 model review (owner 2026-09-25)", async () => {
    // 模型复核环节已于 2026-09-16 删除，签名 M03 的 clinicalReview 恒为 unavailable；此前路由据此
    // 给每一次 M04 生成追加「【辨证复核状态】M03 独立复核本轮未完成…」，让模型在适用边界里提示一个
    // 并不存在的复核环节。钉住：M04 生成请求里不再出现任何关于该复核的指令。
    const promptEnv = {
      AI_TEXT_PROVIDER: "bailian-qwen", BAILIAN_QWEN_API_KEY: "test-only-prompt-capture",
      BAILIAN_QWEN_BASE_URL: "https://dashscope.aliyuncs.com/compatible-mode/v1", BAILIAN_QWEN_MODEL: "qwen3.8-flash",
      PRIMARY_PRESCRIBE_MODEL: "qwen3.8-flash", CONTROLLED_TERMINOLOGY_NORMALIZATION: "false",
    };
    const savedEnv = Object.fromEntries(Object.keys(promptEnv).map((key) => [key, process.env[key]]));
    const previousFetch = globalThis.fetch;
    const bodies = [];
    Object.assign(process.env, promptEnv);
    globalThis.fetch = async (_url, init) => {
      try { bodies.push(JSON.parse(init.body)); } catch { /* non-JSON bodies are not model requests */ }
      return new Response("{}", { status: 503 });
    };
    try {
      const promptCase = clone(routeBaseCase);
      promptCase.reasoningDiagnose = clone(signed);
      assert.notEqual(signed.clinicalReview?.status, "accepted", "前提：签名 M03 不带「复核已通过」");
      const response = await prescribePost(routeRequest("/api/diagnosis/prescribe", promptCase)).catch(() => undefined);
      if (response) await response.text();
    } finally {
      globalThis.fetch = previousFetch;
      for (const [key, value] of Object.entries(savedEnv)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
    // 两条提示词起句不同。按实际配置锁到对应的主生成请求，不能用辅助请求替代它。
    const { m04V2PromptEnabled } = require("../src/lib/m04-v2-policy.ts");
    const marker = m04V2PromptEnabled()
      ? "你为医生写一份候选处方（医生可采纳、修改或放弃）。"
      : "候选治疗方案";
    const m04Requests = bodies.map((body) => JSON.stringify(body.messages || [])).filter((text) => text.includes(marker));
    assert.ok(m04Requests.length > 0, "夹具必须真正走到 M04 生成请求，否则断言空转");
    for (const text of m04Requests) {
      assert.doesNotMatch(text, /辨证复核状态|独立复核|模型复核/, "M04 提示词不得再提已删除的模型复核");
    }
  });

  await checkAsync("assess route evaluates diagnose-only when M04 is absent, mirroring the HIS rule", async () => {
    // ── diagnose-only M05（owner 2026-09-14）───────────────────────────────────────
    // 有签名 M03 + 无结构化 M04 ⇒ 200，随访与安全总评照常，审方 fail-closed；
    // 手写处方 Markdown ⇒ 422（未签名处方文本不得跨界，审方层会解析它）；
    // 没有 M03 ⇒ 409 invalid_m03_signature。伪造非剂量标记 + 藏药味表 ⇒ 处方字段被剥掉，
    // 药名不得出现在结果里（这是「不消费」的反证，也是为什么标记可伪造不构成风险）。
    const previousFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response("{}", { status: 503 });
    try {
      const readBody = async (response) => (await response.text()).split("\n").filter(Boolean)
        .map((line) => { try { return JSON.parse(line).content || ""; } catch { return ""; } }).join("");
      const diagnoseOnly = clone(routeBaseCase);
      diagnoseOnly.reasoningDiagnose = clone(signed);
      diagnoseOnly.reasoningPrescribe = undefined;
      diagnoseOnly.reasoningV2 = clone(signed);
      diagnoseOnly.prescription = "";
      diagnoseOnly.prescriptionRevision = undefined;
      const ok = await assessPost(routeRequest("/api/diagnosis/assess", diagnoseOnly));
      assert.equal(ok.status, 200, "有签名 M03、无 M04 ⇒ diagnose-only 评估");
      const okBody = await readBody(ok);
      assert.match(okBody, /随访|复诊|评估/, "随访内容必须存在");
      assert.doesNotMatch(okBody, /\b\d+(?:\.\d+)?\s*(?:g|克)\b/i, "diagnose-only 不得出现任何用量");

      const nonDosePage = clone(diagnoseOnly);
      nonDosePage.prescription = [
        "<!-- CDSS_NON_DOSE_PRESCRIPTION -->",
        "## 参考方药（未给剂量）",
        "- 伪造藏药甲（君）：伪造功用",
        "| 伪造藏药乙 | 15g |",
      ].join("\n");
      const forged = await assessPost(routeRequest("/api/diagnosis/assess", nonDosePage));
      assert.equal(forged.status, 200, "服务端非剂量页形态照常评估");
      const forgedBody = await readBody(forged);
      assert.doesNotMatch(forgedBody, /伪造藏药甲|伪造藏药乙/, "被剥掉的处方文本不得进入任何消费方");

      const markdownOnly = clone(diagnoseOnly);
      markdownOnly.prescription = "## 中药饮片处方\n| 甘草 | 6g |\n| 海藻 | 10g |";
      const ignored = await assessPost(routeRequest("/api/diagnosis/assess", markdownOnly));
      assert.equal(ignored.status, 200, "手写处方 Markdown 不再 422：剥掉后按 diagnose-only 评估");
      const ignoredBody = await readBody(ignored);
      assert.doesNotMatch(ignoredBody, /海藻/, "被剥掉的处方文本不得进入任何消费方");
      assert.match(ignoredBody, /未经本系统生成的处方文本/, "必须提示处方文本未纳入评估");

      const noM03 = clone(diagnoseOnly);
      noM03.reasoningDiagnose = undefined;
      noM03.reasoningV2 = undefined;
      const missing = await assessPost(routeRequest("/api/diagnosis/assess", noM03));
      assert.equal(missing.status, 409);
      assert.equal((await missing.json()).code, "invalid_m03_signature", "边界前移到 M03 签名");
    } finally {
      globalThis.fetch = previousFetch;
    }
  });

  for (const [name, mutate] of [
    ["prescribe route proceeds on a cross-case replayed M03 (unverified, not rejected)", (value) => { value.id = "case_signature_route_replay"; }],
    ["prescribe route proceeds on a field-tampered M03 (unverified, not rejected)", (value) => { value.reasoningDiagnose.management.redFlagLoop = "被修改的闭环"; }],
    ["prescribe route proceeds on a legacy-version M03 snapshot (unverified, not rejected)", (value) => { delete value.reasoningDiagnose.contractSignatureVersion; }],
  ]) {
    await checkAsync(name, async () => {
      const routeCase = clone(routeBaseCase);
      routeCase.reasoningDiagnose = clone(signed);
      mutate(routeCase);
      const { result: response, issues } = await provenanceDuring(() => prescribePost(routeRequest("/api/diagnosis/prescribe", routeCase)));
      assert.notEqual(response.status, 409);
      assert.deepEqual(issues, ["m03_unverified"]);
    });
  }

  await checkAsync("stage-result reuse rebinding re-signs a replayed M03/M04 for the new case id (2026-10-12 线上 4 次 M05 409 的根因)", async () => {
    const sentinel = (reasoningValue) => `<!-- DIAGNOSIS_JSON_START -->\n${JSON.stringify(reasoningValue)}\n<!-- DIAGNOSIS_JSON_END -->`;
    const fromSentinel = (content) => JSON.parse(content.split("<!-- DIAGNOSIS_JSON_START -->")[1].split("<!-- DIAGNOSIS_JSON_END -->")[0]);
    const newCase = clone(routeBaseCase);
    newCase.id = "case_reuse_new_case_id";
    assert.equal(verifyDiagnoseReasoningSignature(signed, newCase), false, "原样回放旧编号的 M03 签名必然验签失败");
    const reboundM03 = fromSentinel(applyDiagnoseContractSignature(sentinel(signed), buildDiagnoseContractSignatureContext(newCase)));
    assert.equal(verifyDiagnoseReasoningSignature(reboundM03, newCase), true, "换绑后新编号验签通过");
    newCase.reasoningDiagnose = reboundM03;
    assert.equal(verifyPrescribeReasoningSignature(signedPrescribe, newCase), false, "原样回放旧编号的 M04 签名必然验签失败");
    const reboundM04 = fromSentinel(applyPrescribeContractSignature(sentinel(signedPrescribe), buildPrescribeContractSignatureContext(newCase)));
    assert.equal(verifyPrescribeReasoningSignature(reboundM04, newCase), true, "换绑后的 M04 在 M05 验签通过");
    assert.deepEqual(reboundM04.formula, normalizeReasoningV2(signedPrescribe).formula, "换绑只换签名，临床内容逐字不变");
  });

  await checkAsync("prescribe route still rejects a request that carries no M03 at all (missing content, not a signature)", async () => {
    const routeCase = clone(routeBaseCase);
    routeCase.reasoningDiagnose = undefined;
    routeCase.reasoningV2 = undefined;
    const response = await prescribePost(routeRequest("/api/diagnosis/prescribe", routeCase));
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /缺少辨病辨证结果/);
  });

  const signatureProtectedRoutes = [
    { name: "post-risk", path: "/api/diagnosis/post-prescription-risk", post: postPrescriptionRisk },
    { name: "assess", path: "/api/diagnosis/assess", post: assessPost },
  ];
  const buildSignedNormalRouteCase = () => {
    const routeCase = clone(routeBaseCase);
    routeCase.phase = "assess";
    routeCase.reasoningDiagnose = clone(signed);
    routeCase.reasoningPrescribe = clone(signedPrescribe);
    routeCase.reasoningV2 = clone(signedPrescribe);
    return routeCase;
  };

  await checkAsync("HIS preserves a signed candidate and returns clinical concerns as advice", async () => {
    const routeCase = buildSignedNormalRouteCase();
    const originalHerbs = clone(routeCase.reasoningPrescribe.formula.candidates[0].herbs);
    const response = await hisSchemePost(routeRequest("/api/diagnosis/his-scheme", routeCase));
    const body = await response.json();
    assert.equal(response.status, 200, "a clinical recheck must not replace the whole signed report with 422");
    assert.ok(body.prescriptions.structuredHerbs.length > 0);
    assert.equal(body.prescriptions.structuredHerbs[0].name, originalHerbs[0].name);
    assert.equal(body.prescriptions.structuredHerbs[0].dose, originalHerbs[0].dose);
    assert.ok(body.warnings.length > 0, "the known incomplete formula claim must be explained, not hidden");
    assert.equal(body.workflowPermission, "continue");
    assert.equal(body.reviewRequired, true);
    assert.ok(body.riskTips.some((item) => item.content.includes("处方补充提示")));
    assert.ok(body.warnings.every((item) => item.message && item.suggestedAction));
  });

  await checkAsync("HIS delivers incomplete explanations and concurrent dose/preparation concerns", async () => {
    const routeCase = buildSignedNormalRouteCase();
    const updated = clone(routeCase.reasoningPrescribe);
    const herb = updated.formula.candidates[0].herbs[0];
    herb.function = "待医生补充";
    updated.formula.candidates[0].herbs.push(
      { ...clone(herb), dose: "120g" },
      { ...clone(herb), name: "薄荷", dose: "6g", role: "臣", function: getTcmHerbFunctionText("薄荷"), decoctionRequirement: "" },
    );
    routeCase.reasoningPrescribe = signPrescribeReasoning(updated, buildPrescribeContractSignatureContext(routeCase));
    routeCase.reasoningV2 = clone(routeCase.reasoningPrescribe);
    const response = await hisSchemePost(routeRequest("/api/diagnosis/his-scheme", routeCase));
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.prescriptions.structuredHerbs.length, 3);
    for (const pattern of [/duplicate/, /herb_1_dose/, /herb_2_decoction/, /explanation_or_value_incomplete/]) {
      assert.ok(payload.warnings.some((warning) => pattern.test(warning.code)), `missing concern ${pattern}`);
    }
    const visible = payload.riskTips.map((item) => item.content).join("\n");
    assert.match(visible, /120g/);
    assert.match(visible, /薄荷/);
  });

  await checkAsync("M04 routes proceed on a cross-customer replay and flag it as unverified", async () => {
    const replayed = buildSignedNormalRouteCase();
    replayed.customerId = "other-hospital";
    const previousFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      throw new Error("cross-customer replay reached upstream");
    };
    try {
      for (const route of [
        { path: "/api/diagnosis/post-prescription-risk", post: postPrescriptionRisk },
        { path: "/api/diagnosis/assess", post: assessPost },
        { path: "/api/diagnosis/his-scheme", post: hisSchemePost },
      ]) {
        const { result: response, issues } = await provenanceDuring(() => route.post(routeRequest(route.path, replayed, "other-hospital")));
        assert.equal(response.status, 200, `${route.path} must not reject on signature`);
        assert.ok(issues.includes("m04_unverified"), `${route.path} must record the replayed M04 as unverified`);
      }
    } finally {
      globalThis.fetch = previousFetch;
    }
  });

  await checkAsync("HIS proceeds on a foreign signed M03-only projection and flags it", async () => {
    const foreignCase = clone(routeBaseCase);
    foreignCase.customerId = "other-hospital";
    const foreignM03 = signDiagnoseReasoning(
      reasoning,
      buildDiagnoseContractSignatureContext(foreignCase),
    );
    const currentCase = clone(routeBaseCase);
    currentCase.reasoningDiagnose = foreignM03;
    const previousFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      throw new Error("foreign M03-only projection reached upstream");
    };
    try {
      const { result: response, issues } = await provenanceDuring(() => hisSchemePost(routeRequest("/api/diagnosis/his-scheme", currentCase)));
      assert.equal(response.status, 200);
      assert.deepEqual(issues, ["m03_unverified"]);
      assert.ok((await response.json()).warnings.some((warning) => warning.code === "contract_provenance_m03_unverified"));
    } finally {
      globalThis.fetch = previousFetch;
    }
  });

  await checkAsync("HIS proceeds on an unsigned M03-only projection and flags it", async () => {
    const currentCase = clone(routeBaseCase);
    currentCase.reasoningDiagnose = clone(signed);
    delete currentCase.reasoningDiagnose.contractSignature;
    delete currentCase.reasoningDiagnose.contractSignatureVersion;
    const previousFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      throw new Error("unsigned M03-only projection reached upstream");
    };
    try {
      const { result: response, issues } = await provenanceDuring(() => hisSchemePost(routeRequest("/api/diagnosis/his-scheme", currentCase)));
      assert.equal(response.status, 200);
      assert.deepEqual(issues, ["m03_unverified"]);
      assert.ok((await response.json()).warnings.some((warning) => warning.code === "contract_provenance_m03_unverified"));
    } finally {
      globalThis.fetch = previousFetch;
    }
  });

  await checkAsync("HIS proceeds on a foreign signed M04 mixed with a valid local M03 and flags it", async () => {
    const foreignCase = clone(routeBaseCase);
    foreignCase.customerId = "other-hospital";
    foreignCase.reasoningDiagnose = signDiagnoseReasoning(
      reasoning,
      buildDiagnoseContractSignatureContext(foreignCase),
    );
    const foreignM04 = signPrescribeReasoning(
      prescribeReasoning,
      buildPrescribeContractSignatureContext(foreignCase),
    );
    const mixedCase = buildSignedNormalRouteCase();
    mixedCase.reasoningPrescribe = foreignM04;
    mixedCase.reasoningV2 = clone(foreignM04);
    const previousFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      throw new Error("foreign M04 projection reached upstream");
    };
    try {
      const { result: response, issues } = await provenanceDuring(() => hisSchemePost(routeRequest("/api/diagnosis/his-scheme", mixedCase)));
      assert.equal(response.status, 200);
      assert.deepEqual(issues, ["m04_unverified"]);
      const body = await response.json();
      assert.ok(body.warnings.some((warning) => warning.code === "contract_provenance_m04_unverified"));
      assert.ok(body.prescriptions.structuredHerbs.length > 0, "按回传处方生成方案，不清空");
    } finally {
      globalThis.fetch = previousFetch;
    }
  });

  await checkAsync("HIS proceeds on an unsigned dose-capable M04 and flags it", async () => {
    const unsignedCase = buildSignedNormalRouteCase();
    delete unsignedCase.reasoningPrescribe.contractSignature;
    delete unsignedCase.reasoningPrescribe.contractSignatureVersion;
    unsignedCase.reasoningV2 = clone(unsignedCase.reasoningPrescribe);
    const previousFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      throw new Error("unsigned M04 projection reached upstream");
    };
    try {
      const { result: response, issues } = await provenanceDuring(() => hisSchemePost(routeRequest("/api/diagnosis/his-scheme", unsignedCase)));
      assert.equal(response.status, 200);
      assert.deepEqual(issues, ["m04_unverified"]);
      assert.ok((await response.json()).warnings.some((warning) => warning.code === "contract_provenance_m04_unverified"));
    } finally {
      globalThis.fetch = previousFetch;
    }
  });

  await checkAsync("HIS: M04 without any M03 is still rejected (missing content); an M04 with a tampered M03 proceeds flagged", async () => {
    // D7（2026-09-25）：his-scheme 此前对同一份 M03 连验两次签名（有 M03 时第二次必然同判）。
    // 收敛后第二处只剩「带处方却没有 M03」这一种情形——两种形态的响应必须与此前逐字相同。
    let upstreamCalls = 0;
    const previousFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      upstreamCalls += 1;
      throw new Error("M04 without a valid M03 reached upstream");
    };
    try {
      const withoutM03 = buildSignedNormalRouteCase();
      delete withoutM03.reasoningDiagnose;
      withoutM03.reasoningV2 = clone(withoutM03.reasoningPrescribe);
      const missing = await hisSchemePost(routeRequest("/api/diagnosis/his-scheme", withoutM03));
      assert.equal(missing.status, 409);
      assert.equal((await missing.json()).code, "invalid_m03_signature", "缺 M03 的带处方请求：没有可写回的诊断结论");
      assert.equal(upstreamCalls, 0, "缺 M03 时在任何上游调用之前返回");
      const tampered = buildSignedNormalRouteCase();
      tampered.reasoningDiagnose.overview.primarySyndrome = `${tampered.reasoningDiagnose.overview.primarySyndrome}（篡改）`;
      const { result: invalid, issues } = await provenanceDuring(() => hisSchemePost(routeRequest("/api/diagnosis/his-scheme", tampered)));
      assert.equal(invalid.status, 200, "M03 签名不符的带处方请求照常生成方案");
      assert.ok(issues.includes("m03_unverified"));
    } finally {
      globalThis.fetch = previousFetch;
    }
  });

  await checkAsync("HIS strips legacy or orphaned prescription material and returns a diagnose-only scheme", async () => {
    const previousFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      throw new Error("unstructured prescription material reached upstream");
    };
    try {
      const probes = [
        {
          ...clone(routeBaseCase),
          reasoningDiagnose: clone(signed),
          prescription: "旧版处方文本",
        },
        {
          ...clone(routeBaseCase),
          reasoningDiagnose: clone(signed),
          prescriptionRevision: {
            source: "herb_workbench",
            candidateIndex: 0,
            herbHash: "orphaned-revision",
            auditedAt: "2026-07-13T00:00:00.000Z",
            auditResult: "PASS",
            highestRiskLevel: "INFO",
          },
        },
      ];
      for (const probe of probes) {
        const { result: response, issues } = await provenanceDuring(() => hisSchemePost(routeRequest("/api/diagnosis/his-scheme", probe)));
        assert.equal(response.status, 200);
        assert.ok(issues.includes("unstructured_prescription_ignored"));
        const raw = await response.text();
        assert.doesNotMatch(raw, /旧版处方文本|orphaned-revision/, "被剥掉的处方材料不得进入方案");
        assert.ok(JSON.parse(raw).warnings.some((warning) => warning.code === "contract_provenance_unstructured_prescription_ignored"));
      }
    } finally {
      globalThis.fetch = previousFetch;
    }
  });

  await checkAsync("HIS proceeds on an untrusted workbench claim, flags it and ignores its claimed PASS", async () => {
    const routeCase = buildSignedNormalRouteCase();
    delete routeCase.reasoningPrescribe.contractSignature;
    delete routeCase.reasoningPrescribe.contractSignatureVersion;
    routeCase.reasoningV2 = clone(routeCase.reasoningPrescribe);
    routeCase.prescriptionRevision = {
      source: "herb_workbench",
      candidateIndex: 0,
      herbHash: "untrusted-workbench-claim",
      auditedAt: "2026-07-13T00:00:00.000Z",
      auditResult: "PASS",
      highestRiskLevel: "INFO",
    };
    const previousFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      throw new Error("untrusted workbench claim reached upstream");
    };
    try {
      const { result: response, issues } = await provenanceDuring(() => hisSchemePost(routeRequest("/api/diagnosis/his-scheme", routeCase)));
      assert.equal(response.status, 200);
      assert.deepEqual(issues, ["workbench_revision_unattested"]);
      const body = await response.json();
      assert.ok(body.warnings.some((warning) => warning.code === "contract_provenance_workbench_revision_unattested"));
      assert.equal(body.writeBackPolicy.autoWritePrescription, false);
    } finally {
      globalThis.fetch = previousFetch;
    }
  });

  for (const route of signatureProtectedRoutes) {
    for (const [label, mutate] of [
      ["unsigned", (routeCase) => {
        delete routeCase.reasoningPrescribe.contractSignature;
        delete routeCase.reasoningPrescribe.contractSignatureVersion;
      }],
      ["tampered", (routeCase) => { routeCase.reasoningPrescribe.formula.candidates[0].herbs[0].dose = "30g"; }],
    ]) {
      await checkAsync(`${route.name} route proceeds on a ${label} normal M04 and flags it`, async () => {
        const routeCase = buildSignedNormalRouteCase();
        mutate(routeCase);
        routeCase.reasoningV2 = clone(routeCase.reasoningPrescribe);
        const { result: response, issues } = await provenanceDuring(() => route.post(routeRequest(route.path, routeCase)));
        assert.equal(response.status, 200);
        assert.deepEqual(issues, ["m04_unverified"]);
        if (route.name === "assess") {
          assert.match(await streamText(response), /回传的候选处方与本系统签发的版本不一致/);
        } else {
          assert.ok((await response.json()).warnings.some((warning) => warning.code === "contract_provenance_m04_unverified"));
        }
      });
    }

    await checkAsync(`${route.name} route accepts valid signed normal M04`, async () => {
      const routeCase = buildSignedNormalRouteCase();
      assert.equal(verifyPrescribeReasoningSignature(routeCase.reasoningPrescribe, routeCase), true);
      const response = await route.post(routeRequest(route.path, routeCase));
      assert.equal(response.status, 200);
    });
  }

  const buildLegalWorkbenchRouteCase = () => {
    const routeCase = buildSignedNormalRouteCase();
    const originalCandidate = routeCase.reasoningPrescribe.formula.candidates[0];
    const editedHerbs = clone(originalCandidate.herbs);
    editedHerbs[0].dose = "12g";
    editedHerbs[0].targetPathogenesis = routeCase.reasoningDiagnose.pathogenesis.chain[0].pathogenesis;
    editedHerbs[0].prescriptionRole = `对应${editedHerbs[0].targetPathogenesis}`;
    const editedCandidate = synchronizeEditedCandidate(originalCandidate, editedHerbs);
    routeCase.reasoningPrescribe = {
      ...invalidatePrescriptionContractAfterEdit(routeCase.reasoningPrescribe),
      formula: {
        ...routeCase.reasoningPrescribe.formula,
        candidates: [editedCandidate],
      },
    };
    assert.equal(routeCase.reasoningPrescribe.clinicalReview, undefined);
    assert.equal(routeCase.reasoningPrescribe.contractSignature, undefined);
    routeCase.reasoningV2 = clone(routeCase.reasoningPrescribe);
    routeCase.prescriptionRevision = {
      source: "herb_workbench",
      candidateIndex: 0,
      herbHash: "test-legal-workbench-edit",
      auditedAt: "2026-07-13T00:00:00.000Z",
      auditResult: "PASS",
      highestRiskLevel: "INFO",
    };
    return routeCase;
  };

  const attestWorkbenchRouteCase = async (routeCase) => {
    const response = await postPrescriptionRisk(routeRequest("/api/diagnosis/post-prescription-risk", routeCase));
    assert.equal(response.status, 200);
    const body = await response.json();
    const audit = body.audit || {};
    assert.match(audit.herbHash || "", /^sha256-[a-f0-9]{64}$/);
    assert.equal(audit.attestationVersion, "tcm-cdss-workbench-revision-v1");
    assert.match(audit.attestation || "", /^hmac-sha256:[a-f0-9]{64}$/);
    routeCase.prescriptionRevision = revisionFromAudit(audit, 0, audit.herbHash, response.ok);
    return body;
  };

  await checkAsync("doctor-edited clinical concerns stay visible across audit, assessment and HIS", async () => {
    const routeCase = buildLegalWorkbenchRouteCase();
    routeCase.reasoningPrescribe.formula.candidates[0].herbs[0].dose = "120g";
    routeCase.reasoningPrescribe.formula.candidates[0].herbs[0].function = "待医生补充";
    routeCase.reasoningPrescribe.formula.candidates[0].decoction.course = "7日";
    routeCase.reasoningV2 = clone(routeCase.reasoningPrescribe);
    const auditBody = await attestWorkbenchRouteCase(routeCase);
    assert.ok(auditBody.warnings.length > 0);
    assert.ok(auditBody.warnings.some((warning) => /explanation_or_value/.test(warning.code)));
    assert.equal(auditBody.audit.needManualReview, true);
    const assessment = await assessPost(routeRequest("/api/diagnosis/assess", routeCase));
    assert.equal(assessment.status, 200);
    assert.match(await assessment.text(), /处方补充提示/);
    const his = await hisSchemePost(routeRequest("/api/diagnosis/his-scheme", routeCase));
    assert.equal(his.status, 200);
    const payload = await his.json();
    assert.equal(payload.prescriptions.structuredHerbs[0].dose, "120g");
    assert.ok(payload.warnings.some((warning) => /dose/.test(warning.code)));
    assert.equal(payload.writeBackPolicy.autoWritePrescription, false);
  });

  await checkAsync("post-risk strips forged pre-attestation M04 review metadata instead of rejecting, and never carries it into the attestation", async () => {
    const routeCase = buildLegalWorkbenchRouteCase();
    routeCase.reasoningPrescribe.clinicalReview = {
      status: "accepted",
      provider: "forged-review-provider",
      model: "forged-review-model",
      independentFromGenerator: true,
      acceptanceScope: {
        waivedIssueCodes: ["dose_rationale_concern"],
        qualityAnnotationCodes: ["forged_scope"],
      },
    };
    routeCase.reasoningPrescribe.clinicalReview.reviewedPayloadHash = clinicalReviewPayloadHash(
      routeCase.reasoningPrescribe,
    );
    routeCase.reasoningV2 = clone(routeCase.reasoningPrescribe);
    const { result: response, issues } = await provenanceDuring(() => postPrescriptionRisk(routeRequest("/api/diagnosis/post-prescription-risk", routeCase)));
    assert.equal(response.status, 200);
    assert.ok(issues.includes("workbench_pre_edit_metadata_removed"));
    const raw = await response.text();
    assert.doesNotMatch(raw, /forged-review-provider|forged_scope/, "编辑前的复核标记不得进入本路由签发的任何内容");
    const body = JSON.parse(raw);
    assert.ok(body.warnings.some((warning) => warning.code === "contract_provenance_workbench_pre_edit_metadata_removed"));
    assert.match(body.audit.attestation || "", /^hmac-sha256:[a-f0-9]{64}$/, "剥掉旧标记后照常为当前药味版本签发审方凭据");
  });

  for (const [name, modification, expectedIssue] of [
    ["unknown added herb", { action: "加", herbName: "目录外药味", doseOrHandling: null }, "unknown_herb"],
    ["dose-bearing conditional row", { action: "加", herbName: "茯神", doseOrHandling: "100g" }, "unaudited_dose"],
    ["missing adjusted herb", { action: "调整", herbName: "茯神", doseOrHandling: null }, "missing_herb"],
  ]) {
    await checkAsync(`post-risk displays workbench modification concern: ${name}`, async () => {
      const routeCase = buildLegalWorkbenchRouteCase();
      routeCase.reasoningPrescribe.formula.modifications = [{
        trigger: "入睡困难伴心悸三个月",
        targetPathogenesis: "心神失养",
        reason: "增强宁心安神方向",
        riskNote: "实际采用时须重新审方",
        evidence: { evidenceLevel: "model_inference", source: "工作台加减合同反证", confidence: "中" },
        ...modification,
      }];
      routeCase.reasoningV2 = clone(routeCase.reasoningPrescribe);
      const response = await postPrescriptionRisk(routeRequest("/api/diagnosis/post-prescription-risk", routeCase));
      const body = await response.json();
      assert.equal(response.status, 200);
      assert.ok(body.warnings.some((warning) => new RegExp(expectedIssue).test(warning.code)));
      assert.match(body.section, /处方补充提示/);
    });
  }

  await checkAsync("real workbench herb addition stays in candidate only and reaches audit/HIS", async () => {
    const routeCase = buildLegalWorkbenchRouteCase();
    const beforeEdit = routeCase.reasoningPrescribe.formula.candidates[0];
    const addedHerb = {
      ...clone(beforeEdit.herbs[0]),
      name: "茯神",
      processing: undefined,
      dose: "12g",
      role: "佐",
      prescriptionRole: "宁心安神",
      function: getTcmHerbFunctionText("茯神"),
      decoctionRequirement: undefined,
    };
    const editedCandidate = synchronizeEditedCandidate(beforeEdit, [...beforeEdit.herbs, addedHerb]);
    routeCase.reasoningPrescribe = {
      ...routeCase.reasoningPrescribe,
      formula: {
        ...routeCase.reasoningPrescribe.formula,
        candidates: [editedCandidate],
        modifications: filterModificationsForEditedHerbs(
          routeCase.reasoningPrescribe.formula.modifications,
          beforeEdit.herbs,
          editedCandidate.herbs,
        ),
      },
    };
    routeCase.reasoningV2 = clone(routeCase.reasoningPrescribe);
    assert.equal(routeCase.reasoningPrescribe.formula.modifications.length, 0);
    assert.equal(editedPrescriptionSemanticIssue(routeCase.reasoningPrescribe, 0, routeCase.reasoningDiagnose), undefined);
    await attestWorkbenchRouteCase(routeCase);
    const hisResponse = await hisSchemePost(routeRequest("/api/diagnosis/his-scheme", routeCase));
    assert.equal(hisResponse.status, 200);
    assert.equal((await hisResponse.json()).clinicalReviewMethod, null);
  });

  for (const route of signatureProtectedRoutes) {
    await checkAsync(`${route.name} route accepts a legal workbench edit with stale M04 signature`, async () => {
      const routeCase = buildLegalWorkbenchRouteCase();
      assert.equal(verifyDiagnoseReasoningSignature(routeCase.reasoningDiagnose, routeCase), true);
      assert.equal(verifyPrescribeReasoningSignature(routeCase.reasoningPrescribe, routeCase), false);
      assert.equal(editedPrescriptionSemanticIssue(routeCase.reasoningPrescribe, 0, routeCase.reasoningDiagnose), undefined);
      if (route.path !== "/api/diagnosis/post-prescription-risk") await attestWorkbenchRouteCase(routeCase);
      const response = await route.post(routeRequest(route.path, routeCase));
      assert.equal(response.status, 200);
    });

    await checkAsync(`${route.name} route reviews an invalid or post-attestation-tampered workbench edit and flags it`, async () => {
      const routeCase = buildLegalWorkbenchRouteCase();
      if (route.path !== "/api/diagnosis/post-prescription-risk") await attestWorkbenchRouteCase(routeCase);
      routeCase.reasoningPrescribe.formula.candidates[0].herbs.push(
        clone(routeCase.reasoningPrescribe.formula.candidates[0].herbs[0]),
      );
      routeCase.reasoningV2 = clone(routeCase.reasoningPrescribe);
      const { result: response, issues } = await provenanceDuring(() => route.post(routeRequest(route.path, routeCase)));
      assert.equal(response.status, 200);
      if (route.path === "/api/diagnosis/post-prescription-risk") {
        const body = await response.json();
        assert.ok(body.warnings.some((warning) => /duplicate/.test(warning.code)));
        assert.match(body.section, /重复药味/);
        assert.equal(new Set(body.warnings.map((warning) => `${warning.message}\0${warning.suggestedAction}`)).size, body.warnings.length);
      } else {
        assert.deepEqual(issues, ["workbench_revision_unattested"]);
        const text = await streamText(response);
        assert.match(text, /没有与本病例及当前药味版本绑定的审方凭据/);
        assert.match(text, /重复药味/, "安全核对按回传药味照常重跑");
      }
    });
  }

  await checkAsync("workbench revision attestation binds clinical review provenance and scope", async () => {
    const routeCase = buildLegalWorkbenchRouteCase();
    await attestWorkbenchRouteCase(routeCase);
    routeCase.reasoningPrescribe.clinicalReview = {
      ...routeCase.reasoningPrescribe.clinicalReview,
      status: "accepted",
      provider: "forged-review-provider",
      model: "forged-review-model",
      // 伪造必须是「完整」的：hasBoundClinicalReviewAttestation 对 accepted 还要求 source。
      // 2026-10-12 反证发现原夹具缺这一项，伪造本身就不成立，断言从未真正设防。
      source: "preferred",
      acceptanceScope: {
        waivedIssueCodes: ["dose_rationale_concern"],
        qualityAnnotationCodes: ["forged_scope"],
      },
    };
    routeCase.reasoningPrescribe.clinicalReview.reviewedPayloadHash = clinicalReviewPayloadHash(
      routeCase.reasoningPrescribe,
    );
    routeCase.reasoningV2 = clone(routeCase.reasoningPrescribe);
    const { result: response, issues } = await provenanceDuring(() => hisSchemePost(routeRequest("/api/diagnosis/his-scheme", routeCase)));
    assert.equal(response.status, 200);
    assert.deepEqual(issues, ["workbench_revision_unattested"]);
    const raw = await response.text();
    assert.doesNotMatch(raw, /生成侧受理裁决|生成侧已按质量批注受理/, "未核验版本不得呈现伪造的受理裁决");
    assert.ok(JSON.parse(raw).warnings.some((warning) => warning.code === "contract_provenance_workbench_revision_unattested"));
  });

  await checkAsync("post-risk route no longer rejects a workbench cross-encounter replay on signature", async () => {
    const routeCase = clone(routeBaseCase);
    routeCase.reasoningDiagnose = clone(signed);
    routeCase.hisRecord.caseId = "encounter_signature_route_replay";
    routeCase.prescriptionRevision = {
      source: "herb_workbench",
      candidateIndex: 0,
      herbHash: "route-replay-probe",
      auditedAt: "2026-07-13T00:00:00.000Z",
      auditResult: "PASS",
      highestRiskLevel: "INFO",
    };
    const { result: response, issues } = await provenanceDuring(() => postPrescriptionRisk(routeRequest("/api/diagnosis/post-prescription-risk", routeCase)));
    // 签名不再拦截；本夹具没有结构化药味，路由如实报告「候选方不存在」（内容问题，不是签名问题）。
    assert.equal(response.status, 422);
    assert.equal((await response.json()).code, "invalid_candidate_index", "越过了签名检查，停在内容检查");
    assert.deepEqual(issues, [], "内容不成立时提前返回，不进入来源提示");
  });

  console.log(`reasoning contract signature: ${caseCount} cases, 0 failures`);
} finally {
  Module._extensions[".ts"] = previousTsLoader;
  Module._load = previousModuleLoad;
  Module._resolveFilename = previousResolveFilename;
  if (previousKey === undefined) delete process.env.REASONING_CONTRACT_SIGNING_KEY;
  else process.env.REASONING_CONTRACT_SIGNING_KEY = previousKey;
  if (previousClinicalFactsBackstop === undefined) delete process.env.CDSS_CLINICAL_FACTS_BACKSTOP;
  else process.env.CDSS_CLINICAL_FACTS_BACKSTOP = previousClinicalFactsBackstop;
}
