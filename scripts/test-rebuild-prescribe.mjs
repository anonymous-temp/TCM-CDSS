// 开方（M04）纯函数与编译/投影层的钉子。不发网络、不调模型。（v2 的成对删药、一致性重写、瘦提示已删除，2026-12-16。）
import assert from "node:assert/strict";
import { createJiti } from "jiti";
import { wireFixture } from "./fixtures/r1064-m04/wire-fixture.mjs";

Object.assign(process.env, {
  CDSS_MODEL_CALL_MEMO: "false",
  CDSS_SMALL_TASK_MEMO: "false",
  CDSS_REQUEST_ARCHIVE: "false",
  CDSS_STAGE_RESULT_REUSE: "false",
});
globalThis.fetch = async () => { throw new Error("unexpected network request"); };

const jiti = createJiti(import.meta.url, { alias: {
  "@": `${process.cwd()}/src`,
  "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js`,
} });
const lib = (name) => jiti.import(`../src/lib/${name}.ts`);
const results = [];
async function section(name, body) {
  await body();
  results.push(name);
  console.log(`ok - ${name}`);
}

const { ReasoningV2Schema } = await lib("diagnosis-types");
const { compileM04Proposal } = await lib("m04-proposal-compiler");
const { enrichReasoning, formulaCompilationContractIssue } = await lib("tcm-formula-provenance");
const { formulaAnalysisAfterHerbRemoval } = await lib("formula-analysis-review");
const { herbBoundaryNote } = await lib("candidate-boundary-text");
const { getTcmHerbGenerationSafetyProfile } = await lib("tcm-knowledge");
const { dropSafetyConflictingM04CandidateHerbs } = await lib("m04-modification-safety");

const { prior, proposal } = wireFixture(ReasoningV2Schema);
const sentinel = (value) => `<!-- DIAGNOSIS_JSON_START -->\n${JSON.stringify(value, null, 2)}\n<!-- DIAGNOSIS_JSON_END -->`;
const parse = (content) => JSON.parse(content.split("<!-- DIAGNOSIS_JSON_START -->")[1].split("<!-- DIAGNOSIS_JSON_END -->")[0]);
const herb = (name, dose, role, targetRef, fn, extra = {}) => ({
  name, dose, role, targetRef, function: fn, processing: null, isToxic: false, decoctionRequirement: null,
  targetKind: targetRef === "FORMULA_STRUCTURE" ? "formula_structure" : "pathogenesis_node",
  structureRole: targetRef === "FORMULA_STRUCTURE" ? (extra.structureRole || "harmonize") : null, ...extra,
});
await section("1 方名身份绑定：组成核不上锁定方时按透明降级交付，开方合同不判选方漂移", async () => {
  const locked = { ...prior, overview: { ...prior.overview, recommendedFormulaNames: ["四君子汤"], formulaSelectionMode: "single", recommendedFormulaDirection: "四君子汤加减" } };
  const p = structuredClone(proposal);
  p.candidate.name = "四君子汤加减";
  p.candidate.herbs = [
    herb("黄芪", "15g", "君", "P1", "补气健脾"),
    herb("当归", "10g", "臣", "P2", "养血和血"),
    herb("陈皮", "6g", "佐", "P2", "理气和胃"),
    herb("炙甘草", "6g", "使", "FORMULA_STRUCTURE", "调和诸药"),
  ];
  const compiled = compileM04Proposal(structuredClone(p), locked);
  assert.ok(compiled, "compile");
  const enriched = enrichReasoning(compiled, "", undefined, locked).reasoning;
  const candidate = enriched.formula.candidates[0];
  assert.equal(candidate.constructionType, "self_devised");
  assert.deepEqual(candidate.formulaNames, []);
  assert.equal(candidate.name, "本例辨证组方", "方名与身份绑定");
  assert.equal(formulaCompilationContractIssue(enriched, locked, false, true), undefined, "合同受理透明降级");
  // 反证：方名照留「四君子汤加减」而 formulaNames 为空 → 选方漂移。
  const before = structuredClone(enriched);
  before.formula.candidates[0].name = "四君子汤加减";
  assert.equal(formulaCompilationContractIssue(before, locked, false, false), "formula_reference_selection_drift", "反证");
});

await section("2 编译期去掉顺带安神药（方义照旧）；安全剔药后整段审阅方义", async () => {
  const p = structuredClone(proposal);
  p.candidate.herbs = [...p.candidate.herbs, herb("酸枣仁", "10g", "佐", "P2", "养心安神")];
  p.candidate.formulaAnalysis = "党参补脾益气以改善食少倦怠，白术燥湿、茯苓渗湿兼顾便溏，酸枣仁养心安神，炙甘草补脾和胃。";
  const compiled = compileM04Proposal(structuredClone(p), prior);
  assert.ok(!compiled.formula.candidates[0].herbs.some((item) => item.name === "酸枣仁"), "去掉顺带安神药");
  assert.ok(compiled.formula.candidates[0].formulaAnalysis.includes("酸枣仁"));
  const rx = structuredClone(compileM04Proposal(structuredClone(proposal), prior));
  rx.formula.candidates[0].herbs.find((item) => item.name === "茯苓").dose = "9999g";
  rx.formula.candidates[0].formulaAnalysis = "**党参**补脾益气以改善食少倦怠，白术燥湿、茯苓渗湿兼顾便溏，炙甘草补脾和胃。";
  const out = parse(dropSafetyConflictingM04CandidateHerbs(sentinel(rx), "患者年龄：30岁")).formula.candidates[0];
  assert.ok(!out.herbs.some((item) => item.name === "茯苓"));
  assert.ok(!out.formulaAnalysis.includes("**"), "整段审阅方义");
  assert.ok(!formulaAnalysisAfterHerbRemoval("党参补气，茯苓渗湿。", ["党参"]).includes("茯苓"));
});

await section("3 逐味孕期提示按药典分禁用、慎用；同源药只留一味且写明原因", async () => {
  const audience = { reproductive: true, pregnancy: true, ageYears: 30 };
  // 第一一〇轮：给医生看的档次按药典——制川乌药典写「孕妇慎用」，川乌写「孕妇禁用」；不进方的规则仍按知识库（下面 rule.severity）。
  assert.match(herbBoundaryNote(getTcmHerbGenerationSafetyProfile("制川乌"), audience), /孕期\/妊娠[^；（）]*慎用/u);
  assert.match(herbBoundaryNote(getTcmHerbGenerationSafetyProfile("川乌"), audience), /孕期\/妊娠[^；（）]*禁用/u);
  const rule = getTcmHerbGenerationSafetyProfile("制川乌").populationRules.find((item) => /孕/u.test(item.population));
  assert.equal(rule.severity, "HIGH");
  const rx = structuredClone(compileM04Proposal(structuredClone(proposal), prior));
  rx.formula.candidates[0].herbs.push(herb("生姜", "6g", "佐", "P2", "温中和胃"), herb("干姜", "6g", "佐", "P2", "温中散寒"));
  rx.formula.candidates[0].formulaAnalysis = "党参补脾益气以改善食少倦怠，白术燥湿、茯苓渗湿兼顾便溏，生姜和胃，干姜温中散寒，炙甘草补脾和胃。";
  const out = parse(dropSafetyConflictingM04CandidateHerbs(sentinel(rx), "患者年龄：30岁")).formula.candidates[0];
  const ginger = out.herbs.filter((item) => item.name === "生姜" || item.name === "干姜").map((item) => item.name);
  assert.equal(ginger.length, 1, `同源只留一味 ${ginger}`);
  const removed = ginger[0] === "生姜" ? "干姜" : "生姜";
  assert.ok(!out.formulaAnalysis.includes(removed), out.formulaAnalysis);
  assert.ok(out.notApplicable.includes(removed), "删药写明原因");
});

await section("4 加减与总括注意事项矛盾只删那一行", async () => {
  const { modificationsAgainstPrecautions } = await lib("m04-precaution-conflicts");
  const candidates = [{ herbs: [herb("党参", "9g", "君", "P1", "健脾")] }];
  const content = sentinel({ nonPharma: { precautions: ["服药期间不宜滋补，饮食清淡。"] },
    formula: { candidates, modifications: [{ herbName: "太子参", action: "加", trigger: "乏力" }, { herbName: "陈皮", action: "加", trigger: "腹胀" }] } });
  assert.deepEqual(modificationsAgainstPrecautions(content).map((item) => item.modificationIndex), [0]);
  assert.deepEqual(modificationsAgainstPrecautions(sentinel({ nonPharma: { precautions: ["饮食清淡。"] },
    formula: { candidates, modifications: [{ herbName: "太子参", action: "加" }] } })), [], "没有总括禁忌时不判");
});


const signedPrior = {
  ...prior,
  overview: { ...prior.overview, tcmDiseaseName: "泄泻", primarySyndrome: "脾胃虚弱证", primarySyndromeBasis: ["食少倦怠","大便溏薄"], recommendedFormulaNames: ["参苓白术散"], formulaSelectionMode: "single", recommendedFormulaDirection: "参苓白术散加减" },
  contractSignatureVersion: "tcm-cdss-m03-signature-v5",
  contractSignature: `hmac-sha256:${"a".repeat(64)}`,
};
const caseState = {
  id: "rebuild-prescribe-test", chiefComplaint: "大便溏薄3月", patient: { sex: "女", age: 42 },
  symptoms: { 现病史: "近3月大便溏薄，每日2-3次，食少倦怠，腹胀，无腹痛，无黑便。" },
  tongue: "舌淡苔白", pulse: "脉细弱", vitals: {}, conversation: [], pastHistory: "否认高血压、糖尿病。", allergyHistory: "否认药物过敏。",
  medicationHistory: "", safetyGate: { status: "ready", allowDiagnosis: true, allowDosePrescription: true, missingItems: [], redFlags: [], reasons: [] },
  reasoningDiagnose: signedPrior,
};
await section("5 中成药问题栏取说明书命中项；炮制名拆成饮片与炮制列", async () => {
  const { instructionRecordPoolFromText } = await lib("instruction-record-pool");
  const id = "LOCAL-INST-001";
  const record = "- [LOCAL-INST-001] 药名：合成试验丸｜规格：每袋6g｜批准文号：国药准字Z1｜生产企业：某厂｜适应证：脾胃虚弱，脘腹胀满｜本例命中：脾胃虚弱、腹胀、咳嗽｜条目指纹：sha256:" + "b".repeat(64);
  const pool = instructionRecordPoolFromText(record);
  const planned = pool.get(id);
  assert.ok(planned);
  const trusted = [planned];
  const compile = (rows) => {
    const draft = {...structuredClone(proposal),patentAndWestern:rows};
    const result = compileM04Proposal(draft,prior,caseState,trusted,pool);
    assert.equal(result?.formula?.patentAndWestern?.length,1);
    return result.formula.patentAndWestern[0];
  };
  assert.equal(compile([]).correspondingProblem,"脾胃虚弱、腹胀");
  assert.equal(compile([{ type:planned.type, evidenceId:id, positioning:"需医生评估",correspondingProblem:"腹胀" }]).correspondingProblem,"脾胃虚弱、腹胀");
  const { normalizeM04DraftCandidate } = await lib("m04-proposal-compiler");
  for (const [name, processing, base] of [["土炒白术","土炒","白术"],["麸炒白术","麸炒","白术"],["炒山药","炒","山药"]]) {
    const out = normalizeM04DraftCandidate({ ...proposal.candidate, herbs: [herb(name, "10g", "君", "P1", "健脾")] }, prior).herbs[0];
    assert.equal(out.name, base);
    assert.equal(out.processing, processing);
  }
});

await section("6 中成药寒热方向底线", async () => {
  const { patentMedicineOpposesSignedDirection } = await lib("patent-medicine-duplication.server");
  const { signedDirectionOf } = await lib("local-patent-medicine-candidates");
  const coldPrior = { ...prior, overview: { ...prior.overview, primarySyndrome: "脾胃虚寒证" }, therapy: { ...prior.therapy, overallMethod: "温中健脾，散寒止痛" } };
  assert.equal(patentMedicineOpposesSignedDirection({ type: "中成药", name: "牛黄解毒片" }, signedDirectionOf(coldPrior)), "cold_for_cold_case");
  assert.equal(patentMedicineOpposesSignedDirection({ type: "中成药", name: "附子理中丸" }, signedDirectionOf(coldPrior)), undefined);
});

await section("7 专写与核对删行时统计照旧（交付投影按剩余行重算）", async () => {
  const { withModificationsFrom } = await lib("m04-modification-fit.server");
  const keep = { trigger:"本例已见甲", action:"加", herbName:"甲药", reason:"原文", doseOrHandling:"1g" };
  const second = { ...keep, herbName:"乙药" };
  const previous = { code:"conflicts_with_precaution", count:1, message:"与本方注意事项相矛盾" };
  const wrap = rows => sentinel({ formula:{ modifications:rows, modificationReview:{ submittedCount:4, retainedCount:3,
    droppedCount:1, droppedReason:previous.message, droppedReasons:[previous] } } });
  const start = wrap([keep, keep, second]);
  assert.deepEqual(parse(withModificationsFrom(start,wrap([keep,second]))).formula.modificationReview,parse(start).formula.modificationReview);
  assert.deepEqual(parse(withModificationsFrom(start,wrap([keep,second]))).formula.modifications,[keep,second]);
});

console.log(`rebuild prescribe: ${results.length} sections passed`);
