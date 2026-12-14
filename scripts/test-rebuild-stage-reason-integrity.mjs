// 合成病例。分开跑两组，改前一组的首错也不会妨碍另一组报告反例。
import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, {
  fsCache: false,
  alias: {
    "@": process.cwd() + "/src",
    "server-only": process.cwd() + "/node_modules/next/dist/compiled/server-only/empty.js",
  },
});
const { m03SafetyContractIssue } = await jiti.import("../src/lib/diagnosis-stage-contract.ts");
const { isSafetyRejection, rejectionTier, shouldAcceptWithQualityAnnotation } =
  await jiti.import("../src/lib/diagnosis-rejection-tiers.ts");
const { renderM04DeliveryCheckpoint } = await jiti.import("../src/lib/m04-delivery-checkpoint.ts");
const { extractCdssReasonCode } = await jiti.import("../src/lib/cdss-reason-codes.ts");
const { scrubInternalVocabularyFromVisibleText } = await jiti.import("../src/lib/diagnosis-visible-summary.ts");

const context = "咳嗽3天；否认胸痛。";
const recorded = "咳嗽3天";
const unquoted = "咳嗽伴声音嘶哑";
const contradicted = "胸痛";
const literal = "patient_fact_ungrounded_0_0_literal";
const node = (patientFact = recorded, syndromeEvidence = recorded) => ({
  patientFact, syndromeEvidence, pathogenesis: "风寒外束，肺失宣降", therapyDirection: "疏风散寒，宣肺止咳",
});
const draft = (...chain) => ({
  stage: "diagnose", formula: null,
  overview: { primarySyndrome: "风寒袭肺证", primarySyndromeBasis: [recorded], overallPathogenesis: "风寒外束，肺失宣降" },
  pathogenesis: { chain },
  therapy: { overallMethod: "疏风散寒，宣肺止咳" },
  management: { followupSafetyNet: "若出现呼吸困难、意识异常或高热持续，应立即急诊评估。" },
});
const acceptWithNote = (reasoning) => shouldAcceptWithQualityAnnotation({
  rejectionReason: literal,
  safetyIssue: m03SafetyContractIssue(reasoning, context, isSafetyRejection) || "",
  visibleDraftLength: 200,
});

test("M03 分级策略、严格首错和单独字面差异的批注受理保持原样", () => {
  assert.equal(rejectionTier(literal), "T2");
  assert.equal(rejectionTier("patient_fact_ungrounded_0_1_polarity"), "T1");
  assert.equal(m03SafetyContractIssue(draft(node()), context), undefined);
  const qualityOnly = draft(node(unquoted));
  assert.equal(m03SafetyContractIssue(qualityOnly, context), literal);
  assert.equal(m03SafetyContractIssue(qualityOnly, context, isSafetyRejection), undefined);
  assert.equal(acceptWithNote(qualityOnly), true);
  assert.equal(m03SafetyContractIssue(draft(node(unquoted, contradicted)), context), literal);
  assert.equal(m03SafetyContractIssue(draft(node(contradicted, unquoted)), context), "patient_fact_ungrounded_0_0_polarity");
});

test("M03 同一节点的 T2 字面差异不能掩盖 syndromeEvidence 的 T1 极性冲突", () => {
  const mixed = draft(node(unquoted, contradicted));
  assert.equal(m03SafetyContractIssue(mixed, context, isSafetyRejection), "patient_fact_ungrounded_0_1_polarity");
  assert.equal(acceptWithNote(mixed), false);
  assert.equal(m03SafetyContractIssue(mixed, context, () => false), "patient_fact_ungrounded_0_1_polarity");
  assert.equal(m03SafetyContractIssue(mixed, "咳嗽3天；胸痛。", isSafetyRejection), undefined);
});

test("M03 跨节点按原索引检查首个冲突，链不完整和多条字面差异都不能掩盖后续冲突", () => {
  const mixed = draft({ ...node(unquoted), therapyDirection: "" }, node(contradicted), node(recorded, contradicted));
  assert.equal(m03SafetyContractIssue(mixed, context), "chain_incomplete");
  assert.equal(m03SafetyContractIssue(mixed, context, isSafetyRejection), "patient_fact_ungrounded_1_0_polarity");
  assert.equal(m03SafetyContractIssue({ ...mixed, formula: {} }, context, () => false), "formula_not_null");
  // 26 个可豁免字段超过原有重跑上限，最后一项仍须实查。
  const long = draft(...Array.from({ length: 13 }, () => node(unquoted, unquoted)), node(recorded, contradicted));
  assert.equal(m03SafetyContractIssue(long, context, isSafetyRejection), "patient_fact_ungrounded_13_1_polarity");
  assert.equal(m03SafetyContractIssue(long, context, () => false), "patient_fact_ungrounded_13_1_polarity");
});

test("M03 只豁免一项时仍保留下一条字面码，全部豁免后继续核对随访", () => {
  const multiple = { ...draft(node(unquoted, unquoted)), management: {} };
  assert.equal(m03SafetyContractIssue(multiple, context, code => code !== literal), "patient_fact_ungrounded_0_1_literal");
  assert.equal(m03SafetyContractIssue(multiple, context, code => !code.endsWith("_literal")), "followup_safety_net_not_actionable");
  assert.equal(m03SafetyContractIssue(multiple, context, isSafetyRejection), undefined);
});

// 只构造渲染器接受的合成快照，不调用生成器或签名服务。
const checkpoint = {
  content: "", payloadHash: "synthetic",
  reasoning: {
    schemaVersion: "tcm-cdss-reasoning-v2", stage: "prescribe", overview: {}, nonPharma: null,
    formula: { modifications: [], candidates: [{
      name: "逍遥散加减", formulaAnalysis: "柴胡疏肝解郁为君。",
      herbs: [{ name: "柴胡", role: "君", function: "疏肝解郁", dose: "10g" }],
      decoction: { method: "水煎服", doseCount: "5剂" },
    }] },
  },
};
const retained = "m04_candidate_retained_non_dose";
const absent = "m04_truncated_no_candidate";
const upstream = "upstream_model_unavailable";
const withheld = "dose_authorization_withheld";
const completed = { ...checkpoint, signedContent: "synthetic-completed-page", attestation: { status: "unavailable" } };
for (const [reason, withCandidate, withoutCandidate] of [
  ["deadline", retained, absent],
  ["interrupted", retained, absent],
  ["contract_rejected", retained, absent],
  ["upstream_unavailable", upstream, upstream],
  ["dose_withheld", withheld, withheld],
]) {
  test("M04 页首、只读副本与擦洗后内容同码 " + reason, () => {
    const reasons = reason === "dose_withheld" ? ["需先核实"] : [];
    const render = (value) => renderM04DeliveryCheckpoint(value, undefined, reason, reasons);
    const noCandidate = render(undefined);
    assert.equal(extractCdssReasonCode(noCandidate), withoutCandidate);
    assert.doesNotMatch(noCandidate, /CDSS_NON_DOSE_CANDIDATE_JSON/);
    const page = render(checkpoint);
    for (const content of [page, scrubInternalVocabularyFromVisibleText(page)]) {
      assert.equal(extractCdssReasonCode(content), withCandidate);
      const copies = [...content.matchAll(/<!-- CDSS_NON_DOSE_CANDIDATE_JSON:([\s\S]*?) -->/g)];
      assert.equal(copies.length, 1);
      const copy = JSON.parse(copies[0][1]);
      assert.equal(copy.reasonCode, withCandidate);
      assert.equal(copy.adoptable, false);
      assert.deepEqual(copy.doseWithheldReasons, reasons);
      assert.equal(copy.candidates[0].herbs[0].name, "柴胡");
      assert.doesNotMatch(content, /10g|水煎服|5剂|DIAGNOSIS_JSON_START|"(?:dose|decoction)"\s*:/);
    }
    // 提前返回已完成页的条件保持原样。剂量授权收回优先于已有的完成页。
    assert.equal(render(completed), reason === "dose_withheld" ? page : completed.signedContent);
  });
}
