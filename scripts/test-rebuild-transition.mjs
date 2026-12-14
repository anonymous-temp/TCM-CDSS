// 原稿 → 一次重写 → 最终合同；前后两处必须对分界条件取得一致。
import assert from "node:assert/strict";
import { createJiti } from "jiti";
const jiti = createJiti(import.meta.url, { alias: {
  "@": `${process.cwd()}/src`,
  "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js`,
} });
const { m03V2TcmFindings } = await jiti.import("../src/lib/m03-v2-review.server.ts");
const { formulaCompilationContractIssue, stripUntrustedM04IdentityMetadata } = await jiti.import("../src/lib/tcm-formula-provenance.ts");
const { deliveredFormDeclassification } = await jiti.import("../src/lib/m04-salvage.ts");
const context = { chiefComplaint: "恶寒", presentHistory: "恶寒，无汗，脉浮紧。", recordText: "恶寒，无汗，脉浮紧。",
  pulseRecorded: true, tongueRecorded: false, lineageSelected: false, differentialHints: () => [] };
const findings = (basis, rationale, evidence) => m03V2TcmFindings({
  overview: { primarySyndrome: "风寒束表证", primarySyndromeBasis: basis, tcmDiagnosticRationale: rationale },
  pathogenesis: { chain: [{ patientFact: "恶寒", syndromeEvidence: evidence }] },
}, context).filter(f => f.blocking).map(f => f.code);
const facts = ["无汗", "脉浮紧"];
const both = facts.join("，");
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
for (const wrong of [undefined, [], [""], [{ patientFact: "恶寒" }], ["恶寒", null]]) {
  assert.ok(findings(wrong, both, both).includes("syndrome_basis_shape"));
}
assert.ok(!findings(facts, both, both).includes("syndrome_basis_shape"));
assert.ok(!findings(facts, both, both).includes("chain_key_discriminator_missing"));
for (const missing of facts) {
  for (const args of [[[missing], both, both], [facts, missing, both], [facts, both, missing]]) {
    assert.ok(findings(...args).includes("chain_key_discriminator_missing"));
  }
}
console.log("PASS · 证据三处一致、依据形状与最终方名身份边界");

// 重复写入的同名同量同炮制行不能拖垮整方，也不能把两个不同剂量合并为更大剂量。
const { wireFixture } = await import("./fixtures/r1064-m04/wire-fixture.mjs");
const { ReasoningV2Schema } = await jiti.import("../src/lib/diagnosis-types.ts");
const { compileM04Proposal, m04ProposalIssueCode } = await jiti.import("../src/lib/m04-proposal-compiler.ts");
const fixture = wireFixture(ReasoningV2Schema);
process.env.CDSS_PIPELINE = "v2";
const { stageRequestFingerprint, stageRecordFingerprint } = await jiti.import("../src/lib/stage-result-coalescing.server.ts");
const fingerprint = stage => stageRequestFingerprint(stage, {customerId:"test"}, {chiefComplaint:"食少"});
for (const [stage, flags] of Object.entries({
  question: ["CDSS_M02_FALLBACK_REVIEW", "CDSS_M02_QUESTION_CONSENSUS", "CDSS_M02_NARROW_CHECKS",
    "CDSS_M02_QUESTION_REDUNDANCY_CHECK", "CDSS_M02_QUESTION_SINGLE_POINT_CHECK", "CDSS_M02_OPTION_OVERLAP_CHECK"],
  diagnose: ["CDSS_V2_M03_SLIM_PROMPT", "CDSS_V2_M03_CLOSED_SCHEMA", "CDSS_V2_M03_REVIEW", "CDSS_V2_M03_RETRIEVAL_TRIM", "CDSS_V2_M03_RETRIEVAL_MERGE", "CDSS_M03_FINAL_RATIONALE", "CDSS_LINEAGE_ENTRIES"],
  prescribe: ["CDSS_M04_V2_PROMPT", "CDSS_M04_V2_REVISION", "CDSS_M04_MODIFICATION_AUTHORING",
    "CDSS_M04_V2_CALL_BUDGET", "CDSS_M04_CAUTION_MERGE_WAIT_MS"],
})) {
  const v2 = fingerprint(stage);
  process.env.CDSS_PIPELINE = "v1";
  assert.notEqual(fingerprint(stage), v2);
  process.env.CDSS_PIPELINE = "v2";
  for (const key of [...flags, "CONTROLLED_TERMINOLOGY_MODEL","CONTROLLED_TERMINOLOGY_NORMALIZATION",
    "CONTROLLED_TERMINOLOGY_MIN_CONFIDENCE"]) {
    const original = process.env[key];
    try {
      process.env[key] = key.endsWith("_CHECK") ? (original === "false" ? "true" : "false")
        : original === "off" ? "on" : "off";
      assert.notEqual(fingerprint(stage), v2, key);
    } finally {
      if (original === undefined) delete process.env[key];
      else process.env[key] = original;
    }
    assert.equal(fingerprint(stage), v2);
  }
}
for (const pipeline of ["v1", "v2"]) {
  process.env.CDSS_PIPELINE = pipeline;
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
      keys().forEach((key,i) => assert.notEqual(key,original[i],pipeline+" "+name+" key "+i));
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
assert.deepEqual(anchor("口干，食少"), {kind:"primary_syndrome_basis", sourceRef:"overview.primarySyndromeBasis[0]", sourceQuote:"口干"});
for (const recordText of ["", "食少", "否认口干", "口干，后否认口干"]) assert.equal(anchor(recordText), undefined);
for (const trigger of ["若口干", "如果口干", "倘若口干", "假如口干"]) {
  assert.deepEqual(anchor("食少，口干", trigger), anchor("食少，口干"), trigger);
  for (const text of ["否认口干", "家族史：口干", "既往史：口干", "若口干则复诊", "食少", ""]) {
    assert.equal(anchor(text, trigger), undefined, text);
  }
}
assert.equal(anchor("既往史：口干"), undefined);
assert.equal(anchor("口干", "若口干加重"), undefined);
assert.equal(anchor("口干", "若口干，腹痛"), undefined);
assert.equal(anchor("食少，口干", "若口干", ["食少"]), undefined);
const conditionalInput = {stage:"prescribe", overview:{primarySyndromeBasis:["口干"]},
  formula:{modifications:[{trigger:"若口干", reason:"原文不改", evidence:{source:"教材出处"}}]}};
const conditionalRow = (text, input=conditionalInput) => withDerivedPrescriptionBookkeeping(input,text).formula.modifications[0];
assert.deepEqual(conditionalRow("食少，口干"), {...conditionalInput.formula.modifications[0],
  trigger:"本例已见口干", triggerSource:anchor("口干")});
assert.deepEqual(conditionalRow("否认口干"), conditionalInput.formula.modifications[0]);
const broken = {stage:"prescribe", formula:{modifications:[{trigger:"本例已见口干", reason:"口干",
  triggerSource:{kind:"primary_syndrome_basis",sourceRef:"formula.modifications[0].reason",sourceQuote:"口干"}}]}};
assert.equal(conditionalRow("口干", broken).triggerSource, undefined);
assert.equal(anchor("口干", "本例已见口干", ["否认口干"]), undefined);
const { modificationSourceQuotes, signedModificationQuotes, resolveModificationTriggerSource } = await jiti.import("../src/lib/m04-proposal-compiler.ts");
const { modificationSourceInstruction } = await jiti.import("../src/lib/m04-v2-policy.ts");
const excerpt = "口干，夜间加重";
const signed = { stage:"diagnose", overview:{primarySyndromeBasis:["口干"]},
  pathogenesis:{chain:[{nodeId:"P1", patientFact:excerpt}]},
  westernDiagnosis:{primary:{supportingFacts:["口干","食少"]}} };
const short = {kind:"primary_syndrome_basis",sourceRef:"overview.primarySyndromeBasis[0]",sourceQuote:"口干"};
const full = {kind:"pathogenesis_patient_fact",sourceRef:"pathogenesis.chain[0].patientFact:P1",sourceQuote:excerpt};
assert.deepEqual(modificationSourceQuotes(signed),["口干",excerpt,"食少"]);
assert.deepEqual(signedModificationQuotes(signed, excerpt+"。食少。"),["口干",excerpt,"食少"]);
assert.deepEqual(signedModificationQuotes(signed,"否认口干。食少。"),["食少"]);
assert.deepEqual(signedModificationQuotes(signed,"口干。否认口干。\n既往史：食少。"),[]);
assert.deepEqual(signedModificationQuotes(signed,"食少。夜间加重。口干。"),["口干","食少"]);
for (const phrase of ["否认口干","无口干、食少","食少，否认口干","口干，夜间加重"]) {
  const single = {stage:"diagnose",overview:{primarySyndromeBasis:[phrase]}};
  assert.deepEqual(signedModificationQuotes(single,phrase),phrase===excerpt?[excerpt]:[]);
}
assert.deepEqual(signedModificationQuotes({stage:"diagnose",overview:{primarySyndromeBasis:[excerpt]}},"口干。夜间加重。"),[]);
assert.deepEqual(signedModificationQuotes(undefined,"食少。"),[]);
assert.match(modificationSourceInstruction("主规则"),/^主规则\n.*triggerQuotes/);
assert.match(modificationSourceInstruction("主规则"),/主诉或现病史中一个完整表现，舌脉只作佐证.*规范药名，保留炮制要求/);
assert.deepEqual(resolveModificationTriggerSource(excerpt,signed),full);
assert.equal(resolveModificationTriggerSource("口干，食少",signed),undefined);
for (const trigger of [excerpt, "本例已见"+excerpt, "本例已见："+excerpt]) {
  const input = {...signed,stage:"prescribe",formula:{modifications:[{trigger,triggerSource:short}]}};
  const check = (text, proposal, expected) => {
    const result = withDerivedPrescriptionBookkeeping(proposal,text);
    assert.deepEqual(result.formula.modifications[0].triggerSource,expected);
    assert.equal(result.formula.modifications[0].trigger,trigger);
    assert.deepEqual(withDerivedPrescriptionBookkeeping(result,text),result);
  };
  check(excerpt,input,full);
  check(excerpt,{...input,pathogenesis:{chain:[]}},undefined);
  check("否认"+excerpt,input,undefined);
  check("既往史："+excerpt,input,undefined);
  check("口干",input,undefined);
  assert.equal(input.formula.modifications[0].triggerSource,short);
}
process.env.CDSS_PIPELINE = "v1";
assert.equal(modificationSourceInstruction("主规则"),"主规则");
assert.deepEqual(resolveModificationTriggerSource(excerpt,signed),short);
assert.equal(anchor("口干"), undefined);
assert.deepEqual(conditionalRow("食少，口干"), conditionalInput.formula.modifications[0]);
process.env.CDSS_PIPELINE = "v2";
// 分词只供安全判据使用。不能把医生看到的已签名原话换成逗号、连接词不同的短语。
{
  const { normalizeCaseStateInput } = await jiti.import("../src/lib/diagnosis-types.ts");
  const { clinicalGroundingText } = await jiti.import("../src/lib/diagnosis-safety.ts");
  const { topUpModificationRow } = await jiti.import("../src/lib/m04-proposal-compiler.ts");
  const compile = (trigger, { current = trigger, signed = trigger, authored = true, quotes, existing = [], reject, exam = {} } = {}) => {
    const caseState = normalizeCaseStateInput({ patient:{age:35, sex:"男"}, chiefComplaint:"咳嗽3天", symptoms:{现病史:"咳嗽3天。"+current+"。"}, ...exam });
    const prior = {stage:"diagnose", overview:{tcmDiseaseName:"咳嗽",primarySyndrome:"风热犯肺证",primarySyndromeBasis:[signed]},
      therapy:{overallMethod:"疏风清热，宣肺止咳"},pathogenesis:{chain:[{nodeId:"P1",pathogenesis:"风热犯肺，肺失清肃"}]}};
    const text = clinicalGroundingText(caseState);
    const triggerQuotes = quotes ?? signedModificationQuotes(prior,text);
    const row = topUpModificationRow({trigger,herbName:"天花粉",dose:"10g",reason:"清热生津",symptomPathogenesis:"热伤津液"},
      {caseState,prior,authored,candidateHerbNames:[],existingTriggers:existing,triggerQuotes,onReject:reject});
    if (!row) return;
    const out = { ...prior,stage:"prescribe",formula:{modifications:[row]} };
    const delivered = withDerivedPrescriptionBookkeeping(out,text);
    assert.deepEqual(withDerivedPrescriptionBookkeeping(delivered,text),delivered);
    return delivered.formula.modifications[0];
  };
  for (const raw of ["咽干，口渴","咽干，伴口渴","咽干，伴有口渴","伴咽干","咽干，夜间口渴明显"]) {
    for (const authored of [true,false]) {
      const row = compile(raw,{authored});
      assert.equal(row?.trigger,"本例已见"+raw);
      assert.equal(row.triggerSource?.sourceQuote,raw);
      assert.equal(row.doseOrHandling,"10g");
      assert.equal(row.reason,"清热生津");
      assert.equal(compile(raw,{authored,existing:[row.trigger]}),undefined);
    }
  }
  const raw = "咽干，伴口渴";
  assert.equal(compile(raw,{quotes:[]})?.trigger,"本例已见咽干、口渴");
  assert.equal(compile(raw,{current:"咽干。口渴。",quotes:[raw]})?.triggerSource,undefined);
  assert.equal(compile(raw,{signed:"咽干"})?.triggerSource,undefined);
  for (const denied of ["咽干，否认口渴","咽干，无口渴"]) {
    assert.equal(compile(denied,{quotes:[denied]}),undefined);
    assert.equal(anchor(denied,"本例已见"+denied,[denied]),undefined);
  }
  // 整句不成立时，不得用第一段代替模型所写的条件。其反例是上面逐字保留的完整并列句。
  const truncated = ["口渴，饮水后稍有缓解，夜间多次醒来", "咽干，夜间咳嗽影响休息", "咽干，未服药物自行观察"];
  for (const item of truncated) {
    assert.equal(compile(item), undefined);
    assert.equal(compile(item, { authored:false }), undefined);
  }
  // 没有“舌”“脉”前缀也按来源认定。不能拿单独的舌脉当加味条件。
  for (const authored of [true,false]) {
    for (const [field, quote] of [["tongue","质红少津"],["tongue","干燥"],["pulse","弦细"]]) {
      let reason;
      assert.equal(compile(quote, {current:"头痛", authored, exam:{[field]:quote},reject:code=>{reason=code;}}),undefined);
      assert.equal(reason, "tongue_pulse_only");
    }
    assert.equal(compile("咽干",{exam:{tongue:"质红少津"},authored})?.trigger,"本例已见咽干");
    assert.equal(compile("口干",{exam:{tongue:"口干"},authored})?.trigger,"本例已见口干");
    assert.equal(compile("口干",{current:"否认口干",exam:{tongue:"口干"},authored}),undefined);
    assert.equal(compile("干燥",{current:"头痛",exam:{tongue:"红，干燥"},authored}),undefined);
  }
  process.env.CDSS_PIPELINE="v1";
  assert.equal(compile(truncated[1])?.trigger,"本例已见咽干");
  assert.equal(compile("质红少津",{current:"头痛",exam:{tongue:"质红少津"}})?.trigger,"本例已见质红少津");
  assert.equal(compile(raw)?.trigger,"本例已见咽干、口渴");
  process.env.CDSS_PIPELINE="v2";
}
console.log("PASS · 本例已见的出处只取病历和交付证据共同支持的原文");
{
  const { normalizeCaseStateInput } = await jiti.import("../src/lib/diagnosis-types.ts");
  const { clinicalGroundingText } = await jiti.import("../src/lib/diagnosis-safety.ts");
  const { textbookEntryById } = await jiti.import("../src/lib/tcm-textbook-syndromes.ts");
  const entry = textbookEntryById("感冒", "风寒束表证", [], "E1");
  assert.equal(entry.condition, "恶寒甚");
  assert.ok(entry.herbs.includes("桂枝"));
  const quote = "恶寒明显";
  const prescription = ({ original=quote, current=quote, signed=quote, western="", chain="", overrides={}, extra=[] }={}) => {
    const state = normalizeCaseStateInput({patient:{age:35,sex:"男"},chiefComplaint:"鼻塞3天",symptoms:{现病史:"鼻塞3天。"+current+"。"}});
    const prior = structuredClone(fixture.prior);
    Object.assign(prior.overview,{tcmDiseaseName:"感冒",primarySyndrome:"风寒束表证",primarySyndromeBasis:[signed]});
    Object.assign(prior.pathogenesis.chain[0],{patientFact:chain || "鼻塞",pathogenesis:"风寒束表",therapyDirection:"辛温解表"});
    if (western) prior.westernDiagnosis.primary.supportingFacts=[western];
    prior.therapy.overallMethod="辛温解表，疏风散寒";
    const row = { textbookEntry:"E1",trigger:original,herbName:"桂枝",actionType:"add",targetRef:"P1",dose:"6g",
      reason:"温经散寒",symptomPathogenesis:"风寒外束肌表",...overrides };
    const input = {...fixture.proposal,modifications:[...extra,row]};
    const before = structuredClone(input);
    const compiled = compileM04Proposal(input,prior,state);
    assert.ok(compiled);
    assert.deepEqual(input,before);
    const visible = withDerivedPrescriptionBookkeeping(compiled,clinicalGroundingText(state));
    const find = result => result.formula.modifications.find(m=>m.herbName==="桂枝");
    return { raw:find(compiled), shown:find(visible) };
  };
  const before = prescription({original:"若恶寒甚"});
  assert.equal(before.raw.trigger,"若恶寒甚");
  assert.equal(before.shown.triggerSource,undefined);
  const after = prescription();
  assert.deepEqual(after.raw,{...before.raw,trigger:quote,
    triggerSource:{kind:"primary_syndrome_basis",sourceRef:"overview.primarySyndromeBasis[0]",sourceQuote:quote}});
  assert.deepEqual(after.shown.triggerSource,after.raw.triggerSource);
  assert.equal(after.shown.evidence.evidenceLevel,"kb_entry");
  assert.equal(prescription({signed:"鼻塞",chain:quote,extra:[{trigger:"食少"}]}).shown.triggerSource.kind,"pathogenesis_patient_fact");
  assert.equal(prescription({original:"本例已见"+quote}).shown.triggerSource.sourceQuote,quote);
  for (const options of [
    {current:"未见"+quote}, {current:quote+"。否认"+quote}, {current:"恶寒甚"}, {signed:"否认"+quote},
    {signed:"鼻塞",western:quote}, {original:"恶寒",signed:"恶寒"},
    {original:"口干",current:quote+"。口干",signed:"口干"},
    {current:quote+"3天"}, {signed:quote+"3天"}, {current:quote+"、头痛",signed:quote+"、头痛"},
    {original:quote+"6g",current:quote+"6g",signed:quote+"6g"},
    {original:quote+"3天",current:quote+"3天",signed:quote+"3天"},
    {original:quote+"，无发热",current:quote+"，无发热",signed:quote+"，无发热"},
    {original:"若"+quote}, {signed:"鼻塞",overrides:{triggerSource:after.raw.triggerSource,textbookPatientTrigger:quote}},
  ]) {
    const { raw }=prescription(options);
    // 不满足原话核对的，结果必须与直接用教材条件一致，包含病历否认导致整行被删。
    assert.deepEqual(raw,prescription({...options,original:"若恶寒甚"}).raw,JSON.stringify(options));
    assert.equal(raw?.triggerSource,undefined);
  }
  assert.equal(prescription({overrides:{targetRef:"P99"}}).raw?.triggerSource,undefined);
  assert.equal(prescription({overrides:{reason:"温经散寒6g"}}).raw,undefined);
  process.env.CDSS_PIPELINE="v1";
  assert.equal(prescription().raw?.trigger,"若恶寒甚");
  process.env.CDSS_PIPELINE="v2";
}
console.log("PASS · 教材加味先核完整教材条件，独立加味与签名原话均可核对才恢复出处");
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
  for (const conflict of [{dose:"6g"}, {dose:"18g"}, {processing:"炒"}, {decoctionRequirement:"先煎"}, {isToxic:true}]) {
    assert.ok(m04ProposalIssueCode(duplicate(conflict, before), fixture.prior), JSON.stringify(conflict));
  }
}
console.log("PASS · 同药同量重复行去重，剂量、炮制、煎法或毒性不同时仍拒收");

const { withOpeningMatchingFormulaName } = await jiti.import("../src/lib/formula-analysis-review.ts");
for (const [name, claims] of [["龙胆泻肝汤", "原方去木通，加黄芩、栀子、甘草"], ["四君子汤", "去白术，加茯苓"]]) {
  const body = "配伍取其相辅之意。";
  const text = `本方为${name}加减，${claims}。${body}`;
  const canonical = `本方用${name}原方。${body}`;
  const first = withOpeningMatchingFormulaName(text, name, true);
  assert.equal(first.text, canonical);
  assert.equal(withOpeningMatchingFormulaName(first.text, name, true).text, canonical);
  assert.ok(withOpeningMatchingFormulaName(text, name + "加减", false).text.includes(claims));
  const ordinary = `本方用${name}原方，去湿以利水。${body}`;
  assert.equal(withOpeningMatchingFormulaName(ordinary, name, true).text, ordinary);
}
console.log("PASS · 原方身份与首句增减声明一致，普通功效说明保留");

const { m04NeedsModificationReview } = await jiti.import("../src/lib/m04-final-delivery.server.ts");
const withConditions = (...items) => wrap({formula: {candidates: [clean], modifications: items.map(trigger => ({trigger}))}});
assert.equal(m04NeedsModificationReview(""), false);
assert.equal(m04NeedsModificationReview(wrap({ formula:{ candidates: [] } })), false);
assert.equal(m04NeedsModificationReview(withConditions()), true);
assert.equal(m04NeedsModificationReview(withConditions("腹胀", "腹胀。")), true);
assert.equal(m04NeedsModificationReview(withConditions("腹胀", "便溏")), false);

await import("./test-rebuild-stage-reason-integrity.mjs");
