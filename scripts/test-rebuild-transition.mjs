// 交付阶段的方名身份边界、终稿复用指纹、加减出处与条件改写。（v2 的核对与出处写法已删除，2026-12-16。）
import assert from "node:assert/strict";
import { createJiti } from "jiti";
const jiti = createJiti(import.meta.url, { alias: {
  "@": `${process.cwd()}/src`,
  "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js`,
} });
const { formulaCompilationContractIssue, stripUntrustedM04IdentityMetadata } = await jiti.import("../src/lib/tcm-formula-provenance.ts");
const { deliveredFormDeclassification } = await jiti.import("../src/lib/m04-salvage.ts");
const prior = { stage: "diagnose", overview: { recommendedFormulaNames: ["补中益气汤", "玉屏风散"], formulaSelectionMode: "combined" } };
const wrap = value => `<!-- DIAGNOSIS_JSON_START -->\n${JSON.stringify(value)}\n<!-- DIAGNOSIS_JSON_END -->`;
const unwrap = value => JSON.parse(value.slice(value.indexOf("{"), value.lastIndexOf("}") + 1));
const rx = { schemaVersion: "tcm-cdss-reasoning-v2", stage: "prescribe", formula: { candidates: [{ name: "补中益气汤合玉屏风散加减",
  formulaNames: prior.overview.recommendedFormulaNames, constructionType: "combined", herbs: [{name:"白术"}] }] } };
const stripped = unwrap(deliveredFormDeclassification(wrap(rx), prior));
const candidate = stripped.formula.candidates[0];
const check = (overrides = {}, allow = true) => formulaCompilationContractIssue({
  ...stripped, formula: { candidates: [{ ...candidate, ...overrides }] },
}, prior, false, allow);
assert.equal(candidate.identityDeclassified, true);
assert.equal(candidate.name, "自拟方");
assert.equal(check(), undefined);
assert.equal(check({identityDeclassified: undefined}), "formula_reference_selection_drift");
assert.equal(check({baseFormulas: [{name:"玉屏风散"}]}), "formula_reference_selection_drift");
assert.equal(check({name:"玉屏风散"}), "formula_reference_selection_drift");
assert.equal(check({}, false), "formula_reference_selection_drift");
// 完成外层去方名后，耗尽修订的内层会再次运行严格锁定合同。回到内部标识时
// 只能恢复同一张服务端已降级的候选，不能添加药味、替换剂量或丢掉原有来源。
const { markTransparentFormulaDeclassification } = await jiti.import("../src/lib/diagnosis-api.ts");
const retry = value => unwrap(markTransparentFormulaDeclassification(wrap(value), prior));
const afterRetry = retry(stripped);
const retried = afterRetry.formula.candidates[0];
assert.notEqual(formulaCompilationContractIssue(afterRetry, prior, false, false), "formula_reference_selection_drift");
assert.equal(formulaCompilationContractIssue(afterRetry, prior, false, true), undefined);
assert.deepEqual(retried, {...candidate, name:"本例辨证组方",
  identityDeclassificationReason:"classic_composition_unverified_after_repair"});
assert.deepEqual(retry(afterRetry), afterRetry);
for (const c of [{baseFormulas:[{name:"玉屏风散"}]}, {name:"玉屏风散加减"}, {formulaNames:["玉屏风散"]}]) {
  const bad = {...candidate, ...c};
  const attempted = retry({...stripped,formula:{candidates:[bad]}}).formula.candidates[0];
  assert.notDeepEqual(attempted, {...bad, name:"本例辨证组方"});
}
assert.equal(unwrap(stripUntrustedM04IdentityMetadata(wrap(stripped))).formula.candidates[0].identityDeclassified, undefined);
console.log("PASS · 最终方名身份边界");

// 重复写入的同名同量同炮制行不能拖垮整方，也不能把两个不同剂量合并为更大剂量。
const { wireFixture } = await import("./fixtures/r1064-m04/wire-fixture.mjs");
const { ReasoningV2Schema } = await jiti.import("../src/lib/diagnosis-types.ts");
const { compileM04Proposal, m04ProposalIssueCode } = await jiti.import("../src/lib/m04-proposal-compiler.ts");
const fixture = wireFixture(ReasoningV2Schema);
const { stageRequestFingerprint, stageRecordFingerprint } = await jiti.import("../src/lib/stage-result-coalescing.server.ts");
const fingerprint = stage => stageRequestFingerprint(stage, {customerId:"test"}, {chiefComplaint:"食少"});
for (const [stage, flags] of Object.entries({
  question: ["CDSS_M02_FALLBACK_REVIEW", "CDSS_M02_QUESTION_CONSENSUS", "CDSS_M02_NARROW_CHECKS",
    "CDSS_M02_QUESTION_REDUNDANCY_CHECK", "CDSS_M02_QUESTION_SINGLE_POINT_CHECK", "CDSS_M02_OPTION_OVERLAP_CHECK"],
  diagnose: [], prescribe: [],
})) {
  const before = fingerprint(stage);
  for (const key of [...flags, "CONTROLLED_TERMINOLOGY_MODEL","CONTROLLED_TERMINOLOGY_NORMALIZATION",
    "CONTROLLED_TERMINOLOGY_MIN_CONFIDENCE"]) {
    const original = process.env[key];
    try {
      process.env[key] = key.endsWith("_CHECK") ? (original === "false" ? "true" : "false")
        : original === "off" ? "on" : "off";
      assert.notEqual(fingerprint(stage), before, key);
    } finally {
      if (original === undefined) delete process.env[key];
      else process.env[key] = original;
    }
    assert.equal(fingerprint(stage), before);
  }
}
{
  const base = { CDSS_DOSE_CONSISTENCY:"true", CDSS_REDFLAG_DOSE_AUTHORIZATION:"", CDSS_REDFLAG_EXPLICIT_ONLY:"true",
    CDSS_DELIVERY_GATES:"enforce", CDSS_DELIVERY_INVARIANTS:"shadow", CDSS_DELIVERY_REWRITE_LEDGER:"memory" };
  const saved = Object.fromEntries(Object.keys(base).map(key=>[key,process.env[key]]));
  try {
    Object.assign(process.env, base);
    const keys = () => [...["question", "diagnose", "prescribe"].map(fingerprint),
      stageRecordFingerprint("anchor",{customerId:"test"},{chiefComplaint:"食少"})];
    const original = keys();
    for (const [name,value] of Object.entries({ CDSS_DOSE_CONSISTENCY:" FALSE ", CDSS_REDFLAG_DOSE_AUTHORIZATION:" Withhold ",
      CDSS_REDFLAG_EXPLICIT_ONLY:"false", CDSS_DELIVERY_GATES:"off", CDSS_DELIVERY_INVARIANTS:"off", CDSS_DELIVERY_REWRITE_LEDGER:"off" })) {
      process.env[name] = value;
      keys().forEach((key,i) => assert.notEqual(key,original[i],name+" key "+i));
      process.env[name] = base[name];
    }
    process.env.CDSS_REDFLAG_DOSE_AUTHORIZATION = "allow";
    assert.deepEqual(keys(),original);
  } finally {
    for (const [key,value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}
console.log("PASS · 不同版本及阶段开关不会跨配置复用终稿");
const { withDerivedPrescriptionBookkeeping } = await jiti.import("../src/lib/delivered-surface.ts");
const anchor = (recordText, trigger = "本例已见口干", basis = ["口干"]) => {
  const input = {stage:"prescribe", overview:{primarySyndromeBasis:basis}, formula:{modifications:[{trigger}]}};
  const projected = withDerivedPrescriptionBookkeeping(input, recordText);
  assert.deepEqual(withDerivedPrescriptionBookkeeping(projected,recordText), projected);
  assert.equal(input.formula.modifications[0].triggerSource, undefined);
  return projected.formula.modifications[0].triggerSource;
};
assert.equal(anchor("口干"), undefined);
const conditionalInput = {stage:"prescribe", overview:{primarySyndromeBasis:["口干"]},
  formula:{modifications:[{trigger:"若口干", reason:"原文不改", evidence:{source:"教材出处"}}]}};
const conditionalRow = (text, input=conditionalInput) => withDerivedPrescriptionBookkeeping(input,text).formula.modifications[0];
assert.deepEqual(conditionalRow("食少，口干"), conditionalInput.formula.modifications[0]);
const { resolveModificationTriggerSource } = await jiti.import("../src/lib/m04-proposal-compiler.ts");
const excerpt = "口干，夜间加重";
const signed = { stage:"diagnose", overview:{primarySyndromeBasis:["口干"]},
  pathogenesis:{chain:[{nodeId:"P1", patientFact:excerpt}]},
  westernDiagnosis:{primary:{supportingFacts:["口干","食少"]}} };
assert.deepEqual(resolveModificationTriggerSource(excerpt,signed),
  {kind:"primary_syndrome_basis",sourceRef:"overview.primarySyndromeBasis[0]",sourceQuote:"口干"});
// 定稿后补写的条件行改写成「本例已见」。
{
  const { normalizeCaseStateInput } = await jiti.import("../src/lib/diagnosis-types.ts");
  const { topUpModificationRow } = await jiti.import("../src/lib/m04-proposal-compiler.ts");
  const compile = (trigger, { current = trigger, exam = {} } = {}) => {
    const caseState = normalizeCaseStateInput({ patient:{age:35, sex:"男"}, chiefComplaint:"咳嗽3天", symptoms:{现病史:"咳嗽3天。"+current+"。"}, ...exam });
    const prior = {stage:"diagnose", overview:{tcmDiseaseName:"咳嗽",primarySyndrome:"风热犯肺证",primarySyndromeBasis:[trigger]},
      therapy:{overallMethod:"疏风清热，宣肺止咳"},pathogenesis:{chain:[{nodeId:"P1",pathogenesis:"风热犯肺，肺失清肃"}]}};
    const row = topUpModificationRow({trigger,herbName:"天花粉",dose:"10g",reason:"清热生津",symptomPathogenesis:"热伤津液"},
      {caseState,prior,authored:true,candidateHerbNames:[],existingTriggers:[]});
    if (!row) return;
    const delivered = withDerivedPrescriptionBookkeeping({ ...prior,stage:"prescribe",formula:{modifications:[row]} });
    return delivered.formula.modifications[0];
  };
  assert.equal(compile("咽干，夜间咳嗽影响休息")?.trigger,"本例已见咽干");
  assert.equal(compile("质红少津",{current:"头痛",exam:{tongue:"质红少津"}})?.trigger,"本例已见质红少津");
  assert.equal(compile("咽干，伴口渴")?.trigger,"本例已见咽干、口渴");
}
{
  const { normalizeCaseStateInput } = await jiti.import("../src/lib/diagnosis-types.ts");
  const state = normalizeCaseStateInput({patient:{age:35,sex:"男"},chiefComplaint:"鼻塞3天",symptoms:{现病史:"鼻塞3天。恶寒明显。"}});
  const prior = structuredClone(fixture.prior);
  Object.assign(prior.overview,{tcmDiseaseName:"感冒",primarySyndrome:"风寒束表证",primarySyndromeBasis:["恶寒明显"]});
  Object.assign(prior.pathogenesis.chain[0],{patientFact:"鼻塞",pathogenesis:"风寒束表",therapyDirection:"辛温解表"});
  prior.therapy.overallMethod="辛温解表，疏风散寒";
  const input = {...fixture.proposal,modifications:[{ textbookEntry:"E1",trigger:"恶寒明显",herbName:"桂枝",actionType:"add",targetRef:"P1",dose:"6g",
    reason:"温经散寒",symptomPathogenesis:"风寒外束肌表" }]};
  assert.equal(compileM04Proposal(input,prior,state).formula.modifications.find(m=>m.herbName==="桂枝")?.trigger,"若恶寒甚");
}
console.log("PASS · 条件行改写与教材加味条件");
const duplicate = (overrides, before) => {
  const data = structuredClone(fixture.proposal);
  const rows = data.candidate.herbs;
  const extra = {...rows[1], role:"使", targetKind:"formula_structure", targetRef:"FORMULA_STRUCTURE", structureRole:"guide", ...overrides};
  rows.splice(before ? 1 : rows.length, 0, extra);
  return data;
};
const clean = compileM04Proposal(fixture.proposal, fixture.prior).formula.candidates[0];
for (const before of [true, false]) {
  const repeated = duplicate({}, before);
  assert.equal(m04ProposalIssueCode(repeated, fixture.prior), undefined);
  assert.deepEqual(compileM04Proposal(repeated, fixture.prior).formula.candidates[0].herbs, clean.herbs);
  // mc.herbRows 关掉时只删逐项相同的重复行，不一致的仍拒收。
  process.env.CDSS_V1_REWRITE_OFF = "mc.herbRows";
  for (const conflict of [{dose:"6g"}, {dose:"18g"}, {processing:"炒"}, {decoctionRequirement:"先煎"}, {isToxic:true}]) {
    assert.ok(m04ProposalIssueCode(duplicate(conflict, before), fixture.prior), JSON.stringify(conflict));
  }
  delete process.env.CDSS_V1_REWRITE_OFF;
}
console.log("PASS · 同药同量重复行去重，剂量、炮制、煎法或毒性不同时仍拒收");

const { withOpeningMatchingFormulaName } = await jiti.import("../src/lib/formula-analysis-review.ts");
for (const [name, claims] of [["龙胆泻肝汤", "原方去木通，加黄芩、栀子、甘草"], ["四君子汤", "去白术，加茯苓"]]) {
  const body = "配伍取其相辅之意。";
  const text = `本方为${name}加减，${claims}。${body}`;
  assert.ok(withOpeningMatchingFormulaName(text, name + "加减", false).text.includes(claims));
  const ordinary = `本方用${name}原方，去湿以利水。${body}`;
  assert.equal(withOpeningMatchingFormulaName(ordinary, name, true).text, ordinary);
}
console.log("PASS · 首句增减声明与普通功效说明保留");

const { m04NeedsModificationReview } = await jiti.import("../src/lib/m04-final-delivery.server.ts");
const withConditions = (...items) => wrap({formula: {candidates: [clean], modifications: items.map(trigger => ({trigger}))}});
assert.equal(m04NeedsModificationReview(""), false);
assert.equal(m04NeedsModificationReview(wrap({ formula:{ candidates: [] } })), false);
assert.equal(m04NeedsModificationReview(withConditions()), true);
assert.equal(m04NeedsModificationReview(withConditions("腹胀", "腹胀。")), true);
assert.equal(m04NeedsModificationReview(withConditions("腹胀", "便溏")), false);

await import("./test-rebuild-stage-reason-integrity.mjs");
