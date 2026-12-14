// 重做阶段三（开方 M04）针对性测试与反证。纯函数与编译/投影层，不发网络、不调模型。
// 每节先给出 v2 修复前的行为（反证：同一输入在旧行为下确实出错），再断言修复后的行为；v1 行为逐字节不变的断言单列。
import assert from "node:assert/strict";
import { createJiti } from "jiti";
import { wireFixture } from "./fixtures/r1064-m04/wire-fixture.mjs";

Object.assign(process.env, {
  CDSS_MODEL_CALL_MEMO: "false",
  CDSS_SMALL_TASK_MEMO: "false",
  CDSS_REQUEST_ARCHIVE: "false",
  CDSS_STAGE_RESULT_REUSE: "false",
});
delete process.env.CDSS_PIPELINE;
globalThis.fetch = async () => { throw new Error("unexpected network request"); };

const jiti = createJiti(import.meta.url, { alias: {
  "@": `${process.cwd()}/src`,
  "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js`,
} });
const lib = (name) => jiti.import(`../src/lib/${name}.ts`);
const mode = (value) => { if (value) process.env.CDSS_PIPELINE = value; else delete process.env.CDSS_PIPELINE; };
const results = [];
async function section(name, body) {
  await body();
  results.push(name);
  console.log(`ok - ${name}`);
}

const { ReasoningV2Schema } = await lib("diagnosis-types");
const { compileM04Proposal } = await lib("m04-proposal-compiler");
const { enrichReasoning, formulaCompilationContractIssue } = await lib("tcm-formula-provenance");
const { formulaAnalysisWithoutRemovedHerbs, formulaAnalysisAfterHerbRemoval, formulaAnalysisHerbMentions, foreignMentionExempt } = await lib("formula-analysis-review");
const { analysisAfterServerHerbRemoval, analysisPairedWithRemovalV2 } = await lib("m04-paired-removal");
const { herbBoundaryNote } = await lib("candidate-boundary-text");
const { getTcmHerbGenerationSafetyProfile, buildTcmKnowledgeContext, buildPrescribeCaseRuleContext } = await lib("tcm-knowledge");
const { chpPregnancyLabel } = await lib("conception-herb-policy");
const { m04ConsistencyFindings } = await lib("m04-v2-consistency");
const { applyM04Revision, reviseM04ConsistencyV2, revisedAnalysisAcceptable, m04ContentConsistencyFindings } = await lib("m04-v2-revision.server");
const { estimatePromptTokens, fitSectionsToBudget, M04_V2_CORE_PROMPT, M04_V2_PROMPT_TOKEN_BUDGET, buildPrescribePromptV2, m04V2PromptEnabled,
  caseRulesFromKnowledgeContext, plannedMedicineRecords, textbookHerbDoseLines, classicSafetyEssentials } = await lib("m04-prompt-v2");
const { PRESCRIBE_KEEP } = await lib("pipeline-keep-prescribe");
const { registeredRewriteRules, V2_KEEP, rewriteAllowed } = await lib("pipeline-policy");
const { dropSafetyConflictingM04CandidateHerbs } = await lib("m04-modification-safety");

const { prior, proposal } = wireFixture(ReasoningV2Schema);
const sentinel = (value) => `<!-- DIAGNOSIS_JSON_START -->\n${JSON.stringify(value, null, 2)}\n<!-- DIAGNOSIS_JSON_END -->`;
const parse = (content) => JSON.parse(content.split("<!-- DIAGNOSIS_JSON_START -->")[1].split("<!-- DIAGNOSIS_JSON_END -->")[0]);
const herb = (name, dose, role, targetRef, fn, extra = {}) => ({
  name, dose, role, targetRef, function: fn, processing: null, isToxic: false, decoctionRequirement: null,
  targetKind: targetRef === "FORMULA_STRUCTURE" ? "formula_structure" : "pathogenesis_node",
  structureRole: targetRef === "FORMULA_STRUCTURE" ? (extra.structureRole || "harmonize") : null, ...extra,
});
/** 只删字的性质：b 的汉字序列是 a 的子序列。 */
function cjkSubsequence(a, b) {
  const pick = (text) => [...String(text)].filter((ch) => /[一-鿿]/u.test(ch));
  const A = pick(a), B = pick(b);
  let i = 0;
  for (const ch of B) { while (i < A.length && A[i] !== ch) i += 1; if (i >= A.length) return false; i += 1; }
  return true;
}

// ---------------------------------------------------------------------------------------------
// 1. 方名身份绑定（无剂量页 1→8 的根因）
// ---------------------------------------------------------------------------------------------
await section("1 方名身份绑定：组成核不上锁定方时 v2 方名按透明降级交付，开方合同不再判选方漂移", async () => {
  const locked = { ...prior, overview: { ...prior.overview, recommendedFormulaNames: ["四君子汤"], formulaSelectionMode: "single", recommendedFormulaDirection: "四君子汤加减" } };
  const p = structuredClone(proposal);
  p.candidate.name = "四君子汤加减";
  p.candidate.herbs = [
    herb("黄芪", "15g", "君", "P1", "补气健脾"),
    herb("当归", "10g", "臣", "P2", "养血和血"),
    herb("陈皮", "6g", "佐", "P2", "理气和胃"),
    herb("炙甘草", "6g", "使", "FORMULA_STRUCTURE", "调和诸药"),
  ];
  const outcome = {};
  for (const m of ["v1", "v2"]) {
    mode(m);
    const compiled = compileM04Proposal(structuredClone(p), locked);
    assert.ok(compiled, `${m}: compile`);
    const enriched = enrichReasoning(compiled, "", undefined, locked).reasoning;
    const candidate = enriched.formula.candidates[0];
    outcome[m] = { name: candidate.name, names: candidate.formulaNames, type: candidate.constructionType };
    assert.equal(candidate.constructionType, "self_devised");
    assert.deepEqual(candidate.formulaNames, []);
    assert.equal(candidate.name, "本例辨证组方", `${m}: 方名与身份绑定`);
    assert.equal(formulaCompilationContractIssue(enriched, locked, false, true), undefined, `${m}: 合同受理透明降级`);
    // 反证：v2 修复前方名照留模型写的「四君子汤加减」，而 formulaNames 已为空 → 选方漂移，走不到即时降级。
    const before = structuredClone(enriched);
    before.formula.candidates[0].name = "四君子汤加减";
    assert.equal(formulaCompilationContractIssue(before, locked, false, false), "formula_reference_selection_drift", `${m}: 反证`);
  }
  assert.deepEqual(outcome.v2, outcome.v1, "v2 与 v1 的身份绑定结果一致");
  // 模型自写自拟方名时 v2 与 v1 同样处理。
  const own = structuredClone(p);
  own.candidate.name = "健脾益气自拟方";
  const ownName = {};
  for (const m of ["v1", "v2"]) {
    mode(m);
    ownName[m] = enrichReasoning(compileM04Proposal(structuredClone(own), locked), "", undefined, locked).reasoning.formula.candidates[0].name;
  }
  assert.equal(ownName.v2, ownName.v1);
  // 自拟方（M03 未锁方）里写对的成方名、组成也核得上：不降级（只在组成核不上时绑定）。
  mode("v2");
  const unlockedPrior = { ...prior, overview: { ...prior.overview, recommendedFormulaNames: [], formulaSelectionMode: "self_devised" } };
  const sijunzi = structuredClone(proposal);
  sijunzi.candidate.name = "四君子汤";
  sijunzi.candidate.herbs = [herb("人参", "9g", "君", "P1", "大补元气"), herb("白术", "9g", "臣", "P2", "健脾燥湿"), herb("茯苓", "9g", "佐", "P2", "健脾渗湿"), herb("炙甘草", "6g", "使", "FORMULA_STRUCTURE", "调和诸药")];
  const sijunziEnriched = enrichReasoning(compileM04Proposal(sijunzi, unlockedPrior), "", undefined, unlockedPrior).reasoning.formula.candidates[0];
  if (sijunziEnriched.constructionType !== "self_devised") assert.equal(sijunziEnriched.name, "四君子汤");
  mode();
});

// ---------------------------------------------------------------------------------------------
// 2. 删药与改方义成对
// ---------------------------------------------------------------------------------------------
await section("2a 成对同步只删讲被删药的分句，其余原文一字不动", async () => {
  const analysis = "本方以四君子汤为基础加减。党参补脾益气为君，白术健脾燥湿为臣，酸枣仁、首乌藤养心安神，炙甘草调和诸药。全方共奏健脾益气之功。";
  const kept = ["党参", "白术", "炙甘草"];
  const out = formulaAnalysisWithoutRemovedHerbs(analysis, ["酸枣仁", "首乌藤"], kept);
  assert.ok(!/酸枣仁|首乌藤/u.test(out), out);
  assert.ok(out.includes("党参补脾益气为君") && out.includes("白术健脾燥湿为臣") && out.includes("炙甘草调和诸药"), out);
  assert.ok(cjkSubsequence(analysis, out), "只删不加");
  // 混合分句只去掉被删的药名。
  const mixed = "茯神、酸枣仁宁心安神为佐，党参补气为君。";
  const mixedOut = formulaAnalysisWithoutRemovedHerbs(mixed, ["酸枣仁"], ["茯神", "党参"]);
  assert.ok(mixedOut.includes("茯神") && !mixedOut.includes("酸枣仁") && mixedOut.includes("宁心安神"), mixedOut);
  // 「去某药」的写法不算讲了方外药。
  const removalClaim = "本方以归脾汤为基础，去酸枣仁之酸收，党参补气为君。";
  assert.equal(formulaAnalysisWithoutRemovedHerbs(removalClaim, ["酸枣仁"], ["党参"]), removalClaim);
  // 没点到被删的药：原样返回（同一对象内容）。
  const untouched = "党参补脾益气为君，白术健脾燥湿为臣。";
  assert.equal(formulaAnalysisWithoutRemovedHerbs(untouched, ["酸枣仁"], ["党参", "白术"]), untouched);
  // 与 v1 整段审阅不同：模型写的其他不在表里的药名、Markdown 等不归这里管（v2 不替模型改别的字）。
  const other = "**党参**补气为君，砂仁醒脾为佐，酸枣仁安神。";
  const otherOut = formulaAnalysisWithoutRemovedHerbs(other, ["酸枣仁"], ["党参"]);
  assert.ok(otherOut.includes("**党参**") && otherOut.includes("砂仁醒脾"), otherOut);
  assert.notEqual(formulaAnalysisAfterHerbRemoval(other, ["党参"]), otherOut, "反证：v1 整段审阅会改别的字");
});

await section("2b 成对同步的性质：任一删药组合下，输出不再讲被删的药、只删不加、未点名时原样（夹具方义 × 删药子集）", async () => {
  const cases = [
    { analysis: "本方以归脾汤加减。黄芪、党参补气健脾为君，当归养血为臣，龙眼肉、酸枣仁养心安神为佐，木香理气醒脾，炙甘草调和诸药。", herbs: ["黄芪", "党参", "当归", "龙眼肉", "酸枣仁", "木香", "炙甘草"] },
    { analysis: "本方为自拟方。柴胡疏肝解郁为君；白芍柔肝、当归养血共为臣；茯苓、白术健脾为佐；首乌藤、合欢皮安神；甘草调和为使。", herbs: ["柴胡", "白芍", "当归", "茯苓", "白术", "首乌藤", "合欢皮", "甘草"] },
    { analysis: "本方以二陈汤为基础。半夏燥湿化痰为君，陈皮理气为臣，茯苓渗湿、生姜和胃为佐，干姜温中，甘草为使。", herbs: ["半夏", "陈皮", "茯苓", "生姜", "干姜", "甘草"] },
  ];
  let checked = 0;
  for (const { analysis, herbs } of cases) {
    for (let mask = 1; mask < (1 << herbs.length) - 1; mask += 1) {
      const removed = herbs.filter((_, index) => mask & (1 << index));
      const kept = herbs.filter((_, index) => !(mask & (1 << index)));
      if (kept.length < 2) continue;
      const out = formulaAnalysisWithoutRemovedHerbs(analysis, removed, kept);
      assert.ok(cjkSubsequence(analysis, out), `只删不加 ${removed}`);
      const mentions = formulaAnalysisHerbMentions(out);
      for (const mention of mentions) {
        if (!removed.includes(mention.token)) continue;
        assert.ok(foreignMentionExempt(out, mentions, mention), `仍讲被删的药 ${mention.token}: ${out}`);
      }
      checked += 1;
    }
  }
  assert.ok(checked > 300, `组合数 ${checked}`);
});

await section("2c 编译期去掉顺带安神药时方义同步（仅 v2；v1 逐字节照旧）", async () => {
  const p = structuredClone(proposal);
  p.candidate.herbs = [...p.candidate.herbs, herb("酸枣仁", "10g", "佐", "P2", "养心安神")];
  p.candidate.formulaAnalysis = "党参补脾益气以改善食少倦怠，白术燥湿、茯苓渗湿兼顾便溏，酸枣仁养心安神，炙甘草补脾和胃。";
  mode();
  const v1 = compileM04Proposal(structuredClone(p), prior);
  assert.ok(!v1.formula.candidates[0].herbs.some((item) => item.name === "酸枣仁"), "v1 去掉顺带安神药");
  assert.ok(v1.formula.candidates[0].formulaAnalysis.includes("酸枣仁"), "反证：v1 方义仍讲酸枣仁（v2 第一轮盲评的「方义写了被删掉的药」）");
  mode("v2");
  assert.ok(rewriteAllowed("mc.incidentalSedatives"), "顺带安神药在 V2_KEEP");
  const v2 = compileM04Proposal(structuredClone(p), prior);
  const candidate = v2.formula.candidates[0];
  assert.ok(!candidate.herbs.some((item) => item.name === "酸枣仁"));
  assert.ok(!candidate.formulaAnalysis.includes("酸枣仁"), candidate.formulaAnalysis);
  assert.ok(candidate.formulaAnalysis.includes("炙甘草补脾和胃") && candidate.formulaAnalysis.includes("党参补脾益气"), candidate.formulaAnalysis);
  // 没有删药时 v2 方义与输入一致（不另做改写）。
  const clean = compileM04Proposal(structuredClone(proposal), prior);
  assert.equal(clean.formula.candidates[0].formulaAnalysis, proposal.candidate.formulaAnalysis);
  mode();
});

await section("2d 安全剔药（剂量越界）后 v2 只同步被删那味的分句，v1 照旧整段审阅", async () => {
  const base = compileM04Proposal(structuredClone(proposal), prior);
  const rx = structuredClone(base);
  const offender = rx.formula.candidates[0].herbs.find((item) => item.name === "茯苓");
  offender.dose = "9999g";
  rx.formula.candidates[0].formulaAnalysis = "**党参**补脾益气以改善食少倦怠，白术燥湿、茯苓渗湿兼顾便溏，炙甘草补脾和胃。";
  mode("v2");
  const v2 = parse(dropSafetyConflictingM04CandidateHerbs(sentinel(rx), "患者年龄：30岁")).formula.candidates[0];
  assert.ok(!v2.herbs.some((item) => item.name === "茯苓"));
  assert.ok(!v2.formulaAnalysis.includes("茯苓"), v2.formulaAnalysis);
  assert.ok(v2.formulaAnalysis.includes("**党参**"), "v2 不做整段审阅（Markdown 等模型原文不动）");
  mode();
  const v1 = parse(dropSafetyConflictingM04CandidateHerbs(sentinel(rx), "患者年龄：30岁")).formula.candidates[0];
  assert.ok(!v1.formulaAnalysis.includes("**"), "v1 照旧整段审阅");
  assert.equal(analysisAfterServerHerbRemoval("党参补气，茯苓渗湿。", ["茯苓"], ["党参"]), formulaAnalysisAfterHerbRemoval("党参补气，茯苓渗湿。", ["党参"]), "v1 入口不变");
  assert.equal(analysisPairedWithRemovalV2("党参补气，酸枣仁安神。", ["党参", "酸枣仁"], ["党参"]), "党参补气，酸枣仁安神。", "v1 下成对同步不存在");
});

// ---------------------------------------------------------------------------------------------
// 3. 孕期措辞单一出处（第八十轮余项：制川乌「禁用」与「慎用」）
// ---------------------------------------------------------------------------------------------
await section("3 逐味孕期提示照药典标签写（全部药典孕妇禁用/慎用名单穷举；仅 v2）", async () => {
  const audience = { reproductive: true, pregnancy: true, ageYears: 30 };
  mode();
  const v1 = herbBoundaryNote(getTcmHerbGenerationSafetyProfile("制川乌"), audience);
  assert.match(v1, /孕期\/妊娠[^（）]*禁用/u, `反证：v1 写禁用 ${v1}`);
  mode("v2");
  const v2 = herbBoundaryNote(getTcmHerbGenerationSafetyProfile("制川乌"), audience);
  assert.match(v2, /孕期\/妊娠[^；（）]*慎用/u, v2);
  assert.doesNotMatch(v2, /孕期\/妊娠[^；（）]*禁用/u, v2);
  assert.match(herbBoundaryNote(getTcmHerbGenerationSafetyProfile("川乌"), audience), /孕期\/妊娠[^；（）]*禁用/u, "川乌药典禁用照写禁用");
  // 穷举：凡有药典孕期标签的药，v2 逐味提示里的孕期等级与标签一致。
  const labels = JSON.parse((await import("node:fs")).readFileSync("src/data/tcm-chp-pregnancy-herb-labels.source.json", "utf8"));
  let checked = 0;
  for (const [level, rows] of [["prohibited", labels.prohibited], ["caution", labels.caution]]) {
    for (const row of rows) {
      const note = herbBoundaryNote(getTcmHerbGenerationSafetyProfile(row.name), audience) || "";
      const segment = note.split(/[；（）]/u).find((part) => /孕期|妊娠/u.test(part));
      if (!segment) continue;
      assert.equal(/禁用/u.test(segment), level === "prohibited", `${row.name}: ${note}`);
      assert.equal(chpPregnancyLabel(row.name)?.level, level);
      checked += 1;
    }
  }
  assert.ok(checked >= 50, `checked ${checked}`);
  // 人群严重度本身不动（安全核读的是 profile，不是措辞）。
  const rule = getTcmHerbGenerationSafetyProfile("制川乌").populationRules.find((item) => /孕/u.test(item.population));
  assert.equal(rule.severity, "HIGH", "安全核口径不变");
  mode();
});

// ---------------------------------------------------------------------------------------------
// 4. 一致性扫描
// ---------------------------------------------------------------------------------------------
await section("4 一致性扫描：方义外药、角色不符、增减不实、加减与注意矛盾", async () => {
  const herbs = [{ name: "党参", role: "君" }, { name: "白术", role: "臣" }, { name: "茯苓", role: "佐" }, { name: "炙甘草", role: "使" }];
  const clean = m04ConsistencyFindings({ herbs, formulaAnalysis: "党参补脾益气为君，白术健脾为臣，茯苓渗湿为佐，炙甘草调和为使。", precautions: ["饭前温服。"] });
  assert.deepEqual(clean, []);
  const absent = m04ConsistencyFindings({ herbs, formulaAnalysis: "党参补脾益气为君，白术健脾为臣，酸枣仁养心安神，茯苓渗湿，炙甘草调和。" });
  assert.deepEqual(absent.map((item) => item.code), ["analysis_absent_herb"]);
  assert.deepEqual(m04ConsistencyFindings({ herbs, formulaAnalysis: "党参补脾为君，去酸枣仁之酸收，白术健脾为臣，茯苓渗湿，炙甘草调和。" }), [], "去某药不算");
  assert.deepEqual(m04ConsistencyFindings({ herbs, formulaAnalysis: "党参补脾为君，白术健脾为臣，茯苓渗湿，炙甘草调和；若失眠加酸枣仁。", modifications: [{ herbName: "酸枣仁", action: "加" }] }), [], "加减里的药不算");
  const roles = m04ConsistencyFindings({ herbs, formulaAnalysis: "党参补脾益气，白术健脾燥湿为君，茯苓渗湿为佐，炙甘草调和为使。" });
  assert.ok(roles.some((item) => item.code === "analysis_role_mismatch" && item.detail.startsWith("白术")), JSON.stringify(roles));
  const contradiction = m04ConsistencyFindings({ herbs, formulaAnalysis: "", precautions: ["服药期间不宜滋补，饮食清淡。"], modifications: [{ herbName: "太子参", action: "加", trigger: "乏力" }, { herbName: "陈皮", action: "加", trigger: "腹胀" }] });
  assert.deepEqual(contradiction.map((item) => [item.code, item.modificationIndex]), [["modification_against_precaution", 0]]);
  assert.deepEqual(m04ConsistencyFindings({ herbs, precautions: ["饮食清淡。"], modifications: [{ herbName: "太子参", action: "加" }] }), [], "没有总括禁忌时不判");
  const falseEdit = m04ConsistencyFindings({ herbs, formulaAnalysis: "本方以四君子汤为基础，加白术。党参补脾为君，白术健脾为臣，茯苓渗湿为佐，炙甘草调和为使。", baseIngredients: ["党参", "白术", "茯苓", "炙甘草"], baseVariantIngredients: ["人参", "党参", "白术", "茯苓", "甘草", "炙甘草"] });
  assert.ok(falseEdit.some((item) => item.code === "analysis_false_base_edit"), JSON.stringify(falseEdit));
});

// ---------------------------------------------------------------------------------------------
// 5. 交还模型重写一次（桩，不发网络）
// ---------------------------------------------------------------------------------------------
await section("5 交还模型重写：只采纳合格的修订，安全合同不得变差，v1 不发请求", async () => {
  mode();
  const compiled = compileM04Proposal(structuredClone(proposal), prior);
  const rx = structuredClone(compiled);
  rx.formula.candidates[0].formulaAnalysis = "党参补脾益气为君，白术健脾燥湿为臣，酸枣仁养心安神，茯苓渗湿为佐，炙甘草调和为使，全方健脾益气、化湿和中。";
  rx.nonPharma.precautions = ["服药期间不宜滋补，饮食清淡。", "饭前温服。", "观察食欲与便溏变化。"];
  rx.formula.modifications = [{ trigger: "乏力", action: "加", herbName: "太子参", doseOrHandling: "10g", reason: "益气健脾", targetPathogenesis: "脾胃虚弱" }];
  rx.formula.modificationReview = { submittedCount: 1, retainedCount: 1, droppedCount: 0, droppedReason: null, droppedReasons: [] };
  const content = sentinel(rx);
  const before = m04ContentConsistencyFindings(content, prior).map((item) => item.code).sort();
  assert.deepEqual(before, ["analysis_absent_herb", "modification_against_precaution"]);
  const noIssue = () => undefined;
  const goodAnalysis = "本方为自拟方。党参补脾益气为君，白术健脾燥湿为臣，茯苓健脾渗湿为佐，兼顾便溏，炙甘草补脾和胃、调和诸药为使，全方共奏健脾益气、化湿和中之功，契合脾胃虚弱、运化无力之病机。";
  // 整张处方只有正文的炮制字缺失，必须来自复核稿。失败、再漏、合同拒绝均不得自动补字。
  const processed = structuredClone(compiled);
  const pc = processed.formula.candidates[0];
  pc.herbs.find(h => h.name === "白术").processing = "炒";
  pc.formulaAnalysis = goodAnalysis;
  const omitted = sentinel(processed);
  assert.deepEqual(m04ContentConsistencyFindings(omitted, prior).map(x => x.code), ["analysis_processing"]);
  assert.equal(applyM04Revision(omitted, prior, { formulaAnalysis: goodAnalysis }, noIssue), undefined);
  const fixed = goodAnalysis.replace("白术", "炒白术");
  assert.equal(applyM04Revision(omitted, prior, { formulaAnalysis: fixed }, () => "blocked"), undefined);
  const replacement = applyM04Revision(omitted, prior, { formulaAnalysis: fixed }, noIssue);
  assert.deepEqual(replacement?.adopted, ["formulaAnalysis"]);
  const revisedCandidate = parse(replacement.content).formula.candidates[0];
  assert.deepEqual(revisedCandidate.herbs, JSON.parse(JSON.stringify(pc.herbs)));
  assert.equal(revisedCandidate.formulaAnalysis, fixed);
  assert.deepEqual(m04ContentConsistencyFindings(replacement.content, prior), []);
  for (const [name, processing] of [["苦杏仁","燀"], ["紫菀","蜜"], ["白扁豆","炒"]]) {
    const verify = formulaAnalysis => m04ConsistencyFindings({ herbs: [{ name, processing }], formulaAnalysis });
    assert.deepEqual(verify(name + "为君。").map(x => x.code), ["analysis_processing"]);
    assert.deepEqual(verify(processing + name + "为君。"), []);
    assert.deepEqual(verify("全方同用。"), []);
  }
  const applied = applyM04Revision(content, prior, { formulaAnalysis: goodAnalysis, dropModificationIndexes: [0] }, noIssue);
  assert.deepEqual(applied.adopted.sort(), ["formulaAnalysis", "modifications"]);
  const after = parse(applied.content);
  assert.equal(after.formula.candidates[0].formulaAnalysis, goodAnalysis);
  assert.deepEqual(after.formula.modifications, []);
  assert.deepEqual(after.formula.candidates[0].herbs, JSON.parse(JSON.stringify(rx.formula.candidates[0].herbs)), "药味、剂量、角色不动");
  if (rx.formula.modificationReview) {
    // 推出字段：删掉的行记进 droppedReasons；交付投影按它与剩余行数重算计数。
    assert.ok(after.formula.modificationReview.droppedReasons.some((item) => item.code === "conflicts_with_precaution" && item.count === 1));
    const { withDerivedPrescriptionBookkeeping } = await lib("delivered-surface");
    const review = withDerivedPrescriptionBookkeeping(after).formula.modificationReview;
    assert.equal(review.retainedCount, 0);
    assert.ok(review.droppedCount >= 1 && review.submittedCount === review.retainedCount + review.droppedCount);
  }
  // 不合格：新方义还讲方外药、或太短 → 不采纳方义。
  assert.equal(applyM04Revision(content, prior, { formulaAnalysis: goodAnalysis.replace("茯苓", "砂仁") }, noIssue), undefined);
  assert.equal(revisedAnalysisAcceptable({ herbs: rx.formula.candidates[0].herbs }, "党参补气。", []), false);
  // 删加减编号越界、或删后矛盾不减 → 不采纳。
  assert.equal(applyM04Revision(content, prior, { dropModificationIndexes: [7] }, noIssue), undefined);
  // 模型把未被扫描命中的行混在删除清单中时，只删命中行，未提供台账也要记账。
  const mixed = structuredClone(rx);
  const independent = { ...mixed.formula.modifications[0], action: "减", herbName: "白术" };
  mixed.formula.modifications.push(independent);
  delete mixed.formula.modificationReview;
  const reply = { dropModificationIndexes: [1, 0, 0, -1, "1"] };
  const partial = parse(applyM04Revision(sentinel(mixed), prior, reply, noIssue).content).formula;
  assert.deepEqual(partial.modifications, [independent]);
  assert.equal(partial.modificationReview.droppedReasons.length, 1);
  assert.equal(partial.modificationReview.droppedReasons[0].code, "conflicts_with_precaution");
  assert.equal(partial.modificationReview.droppedReasons[0].count, 1);
  assert.equal(partial.modificationReview.submittedCount, 2);
  assert.equal(partial.modificationReview.retainedCount, 1);
  assert.equal(partial.modificationReview.droppedCount, 1);
  // 没有位置登记原因时不能把新原因裁掉继续交付，也不能覆盖已有原因。
  const full = structuredClone(rx);
  full.formula.modificationReview.droppedReasons = Array.from({ length: 12 }, (_, i) => ({ code: "prior_" + i, message: "既有原因", count: 1 }));
  assert.equal(applyM04Revision(sentinel(full), prior, reply, noIssue), undefined);
  full.formula.modificationReview.droppedReasons[11].code = "conflicts_with_precaution";
  const merged = parse(applyM04Revision(sentinel(full), prior, reply, noIssue).content).formula.modificationReview;
  assert.equal(merged.droppedReasons.length, 12);
  assert.equal(merged.droppedReasons[11].count, 2);
  assert.equal(merged.droppedCount, 13);
  // 安全合同变差 → 整份不采纳。
  assert.equal(applyM04Revision(content, prior, { dropModificationIndexes: [0] }, () => "herb_0_dose"), undefined);
  assert.equal(applyM04Revision(content, prior, { dropModificationIndexes: [0] }, (text) => text === content ? undefined : "herb_0_dose"), undefined);
  // 改注意事项也可解除矛盾。
  const corrected = ["饮食清淡，少食生冷油腻。", ...rx.nonPharma.precautions.slice(1)];
  assert.equal(applyM04Revision(content, prior, { precautions: corrected.slice(0, 2) }, noIssue), undefined);
  assert.equal(applyM04Revision(content, prior, { precautions: [...corrected.slice(0, 2), "饭前温服。"] }, noIssue), undefined);
  const both = parse(applyM04Revision(content, prior, { dropModificationIndexes: [0], precautions: corrected }, noIssue).content);
  assert.deepEqual(both.nonPharma.precautions, rx.nonPharma.precautions, "删行已消解冲突，不再改动注意事项");
  const duplicateWarning = structuredClone(rx);
  duplicateWarning.nonPharma.precautions[1] = duplicateWarning.nonPharma.precautions[0];
  assert.equal(applyM04Revision(sentinel(duplicateWarning), prior, {
    precautions: [corrected[0], ...duplicateWarning.nonPharma.precautions.slice(1)],
  }, noIssue), undefined, "矛盾总数没减少，不采纳部分重写");
  const precautionFix = applyM04Revision(content, prior, { precautions: corrected }, noIssue);
  assert.deepEqual(precautionFix.adopted, ["precautions"]);
  assert.deepEqual(parse(precautionFix.content).nonPharma.precautions, corrected);
  // 路由入口：v1 不发请求；v2 有发现才发、桩超时或抛错原样返回。
  let calls = 0;
  let sentRevision;
  const stub = async (payload) => { sentRevision = payload; calls += 1; return { dropModificationIndexes: [0] }; };
  assert.equal(await reviseM04ConsistencyV2(content, { prior, clinicalContext: "" }, undefined, stub), content);
  assert.equal(calls, 0, "v1 不调用");
  mode("v2");
  const revised = await reviseM04ConsistencyV2(content, { prior, clinicalContext: "" }, undefined, stub);
  assert.equal(calls, 1);
  assert.match(sentRevision.instruction, /方义从君药及其配伍作用写起，不重复方名/);
  assert.doesNotMatch(sentRevision.instruction, /第一句点出方名/);
  assert.deepEqual(parse(revised).formula.modifications, []);
  const cleanContent = sentinel(compiled);
  assert.equal(await reviseM04ConsistencyV2(cleanContent, { prior, clinicalContext: "" }, undefined, stub), cleanContent);
  assert.equal(calls, 1, "没有发现不调用");
  assert.equal(await reviseM04ConsistencyV2(content, { prior, clinicalContext: "" }, undefined, async () => { throw new Error("boom"); }), content);
  assert.equal(await reviseM04ConsistencyV2(content, { prior, clinicalContext: "" }, undefined, (_payload, signal) => new Promise((resolve) => signal.addEventListener("abort", () => resolve(undefined))), 20), content, "超时原样返回");
  process.env.CDSS_M04_V2_REVISION = "off";
  assert.equal(await reviseM04ConsistencyV2(content, { prior, clinicalContext: "" }, undefined, stub), content);
  delete process.env.CDSS_M04_V2_REVISION;
  mode();
});

// ---------------------------------------------------------------------------------------------
// 6. 开方 v2 瘦提示与按病例知识包
// ---------------------------------------------------------------------------------------------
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
await section("5t 用同一签名治法核对生成前服法与定稿，未知方名只给共同部分", async () => {
  const { m04V2TimingHint } = await lib("m04-prompt-v2");
  const { requiredPrecautionsPromptSection } = await lib("required-precautions.server");
  const { applyDeterministicDecoctionMethod } = await lib("diagnosis-visible-summary");
  const { afterMealAdministrationRequired, afterMealAdministration } = await lib("hypoglycemia-administration");
  const advice = { kind: "administration_and_diet", administration: true, diet: "饮食有节", alcohol: true };
  const original = requiredPrecautionsPromptSection([advice]);
  const legacy = "按本方煎服法写饭前或饭后、温服";
  assert.ok(original.includes(legacy));
  const methods = [
    ["健脾益气", "饭前空腹温服"], ["活血化瘀", "饭后温服"], ["疏风解表", "温服"],
    ["解肌", "温服"], ["发汗散寒", "温服"], ["清热", "饭后温服"], ["通腑", "空腹温服"],
  ];
  let n = 0;
  for (const [overallMethod, defaultTiming] of methods) {
    const therapy = { overallMethod };
    assert.equal(m04V2TimingHint(therapy, [], ""), defaultTiming);
    for (const names of [[], ["桂枝汤"], ["参苓白术散"], ["桂枝汤","参苓白术散"], ["自拟方"]]) {
      for (const record of ["", "主诉：低血糖发作1月", "用药史：胰岛素每日注射", "家族史：父亲使用胰岛素"]) {
        const timing = m04V2TimingHint(therapy, names, record);
        const section = requiredPrecautionsPromptSection([advice], timing);
        assert.equal(section, original.replace(legacy, "汤药服法写「" + timing + "」，不另定或更改服药时间"));
        assert.ok(["饭前空腹温服","空腹温服","饭后温服","温服"].includes(timing));
        const silence = [{ ...advice, administration: false }];
        assert.equal(requiredPrecautionsPromptSection(silence, timing), requiredPrecautionsPromptSection(silence));
        for (const name of ["本例辨证组方", ...names]) {
          const candidate = { name, herbs: [], decoction: { dosesPerDay: 1, administrationTimesPerDay: 2 } };
          const rx = { stage: "prescribe", therapy, formula: { candidates: [candidate] } };
          const final = parse(applyDeterministicDecoctionMethod(sentinel(rx),record,40)).formula.candidates[0];
          const method = final.decoction.method;
          const delivered = afterMealAdministrationRequired(record) ? afterMealAdministration(method) : method;
          assert.ok(delivered.includes(timing), JSON.stringify({ overallMethod, names, record, name, timing, delivered }));
          n++;
        }
      }
    }
  }
  assert.equal(n, 280);
  const primary = { overallMethod: "清热", subTherapies: [{ priority: "主要", therapy: "健脾益气" }] };
  assert.equal(m04V2TimingHint(primary, [], ""), "饭前空腹温服");
  assert.equal(m04V2TimingHint(primary, [], "用药史：胰岛素每日注射"), "饭后温服");
  assert.equal(m04V2TimingHint(primary, ["桂枝汤"], ""), "温服");
  assert.equal(m04V2TimingHint(undefined, ["伪造服法"], ""), "温服");
  assert.ok(!m04V2TimingHint({ overallMethod: "伪造服法" }, ["伪造服法"], "").includes("伪造服法"));
});
await section("6 问题栏只读同一说明书和本例共同支持的模型选择", async () => {
  mode("v2");
  const { plannedLocalProblemChoices } = await lib("m04-proposal-compiler");
  const { instructionRecordPoolFromText } = await lib("instruction-record-pool");
  const id = "LOCAL-INST-001";
  const record = "- [LOCAL-INST-001] 药名：合成试验丸｜规格：每袋6g｜批准文号：国药准字Z1｜生产企业：某厂｜适应证：脾胃虚弱，脘腹胀满｜本例命中：脾胃虚弱、腹胀、咳嗽｜条目指纹：sha256:" + "b".repeat(64);
  const pool = instructionRecordPoolFromText(record);
  const planned = pool.get(id);
  assert.ok(planned);
  const trusted = [planned];
  const options = plannedLocalProblemChoices(trusted, {...caseState, symptoms:{...caseState.symptoms, 补充:"否认咳嗽。"}}, prior);
  assert.deepEqual(options, { [id]: ["脾胃虚弱","腹胀"] });
  assert.deepEqual(plannedLocalProblemChoices([...trusted,planned],caseState,prior), {});
  assert.deepEqual(plannedLocalProblemChoices([{...planned,correspondingProblem:"说明书整段"}],caseState,prior), {});
  assert.deepEqual(plannedLocalProblemChoices([{...planned,type:"西药"}],caseState,prior), {});
  assert.deepEqual(plannedLocalProblemChoices([{...planned,evidenceId:"LOCAL-INST-501"}],caseState,prior), {});
  assert.deepEqual(plannedLocalProblemChoices(trusted, undefined, prior), {});
  const built = buildPrescribePromptV2({caseState, medicineRecords:record, problemChoices:options, caseRules:"", caseConstraints:[]});
  assert.ok(built.prompt.includes(JSON.stringify(options)));
  assert.ok(!built.evidenceText.includes(JSON.stringify(options)));
  const actual = instructionRecordPoolFromText(built.prompt);
  assert.equal(actual.get(id).evidenceFingerprint, planned.evidenceFingerprint);
  const request = { type:planned.type, evidenceId:id, positioning:"需医生评估",correspondingProblem:"腹胀" };
  const compile = (rows, records=actual, list=trusted) => {
    const draft = {...structuredClone(proposal),patentAndWestern:rows};
    const result = compileM04Proposal(draft,prior,caseState,list,records);
    assert.equal(result?.formula?.patentAndWestern?.length,1);
    return result.formula.patentAndWestern[0];
  };
  const fallback = compile([]);
  assert.equal(fallback.correspondingProblem,"脾胃虚弱、腹胀");
  const selected = compile([request]);
  assert.deepEqual(selected,{...fallback,correspondingProblem:"腹胀"});
  assert.equal(compile([{...request,correspondingProblem:"脾胃虚弱"}]).correspondingProblem,"脾胃虚弱");
  for(const fields of [{name:"另一种药"}, {type:"西药"}, {evidenceFingerprint:"sha256:"+"e".repeat(64)},
    {correspondingProblem:"咳嗽"}, {correspondingProblem:"腹胀、咳嗽"}, {correspondingProblem:"胀"}, {correspondingProblem:"未命中"}]) {
    assert.deepEqual(compile([{...request,...fields}]),fallback);
  }
  assert.deepEqual(compile([request,request]),fallback);
  assert.deepEqual(compile([request],actual,[planned,planned]),fallback);
  assert.deepEqual(compile([request],new Map()),fallback);
  assert.deepEqual(compile([request],new Map([[id,{...planned,name:"另一种药"}]])),fallback);
  mode();
  assert.deepEqual(plannedLocalProblemChoices(trusted,caseState,prior),{});
  assert.equal(compile([request]).correspondingProblem,fallback.correspondingProblem);
});
await section("6p 原稿明确炮制名的身份与剂量核对，写前提示只看当下阳性和已列药味", async () => {
  const { normalizeM04DraftCandidate } = await lib("m04-proposal-compiler");
  const { processingKnowledgeForPrescription } = await lib("herb-processing-forms");
  const normalized = (name, attrs) => normalizeM04DraftCandidate({
    ...proposal.candidate, herbs: [herb(name, "10g", "君", "P1", "健脾", attrs)],
  }, prior).herbs[0];
  for (const [name, processing, base] of [["土炒白术","土炒","白术"],["麸炒白术","麸炒","白术"],["炒山药","炒","山药"]]) {
    mode("v1");
    const old = normalized(name);
    assert.equal(old.name, base);
    assert.equal(old.processing, processing);
    mode("v2");
    assert.deepEqual(normalized(name), { ...old, name });
    assert.equal(normalized(base).name, base);
    assert.equal(normalized(name, { processing:"冲突规格" }).name, base);
    assert.equal(normalized(name, { isToxic:true }).name, base);
    const raw = structuredClone(proposal);
    Object.assign(raw.candidate.herbs[1], { name, processing:null, dose:"10g" });
    const compiled = compileM04Proposal(raw, prior);
    assert.ok(compiled, name);
    const first = compiled.formula.candidates[0].herbs[1];
    assert.deepEqual([first.name, first.processing, first.dose], [name, processing, "10g"]);
  }
  for (const name of ["生半夏", "制附子", "朴硝", "煅牡蛎", "土炒未登记饮片"]) {
    mode("v1");
    const old = normalized(name);
    mode("v2");
    assert.deepEqual(normalized(name),old);
  }
  const advice = (record, allowed = ["白术"], locked = []) =>
    processingKnowledgeForPrescription(record, new Set(allowed), new Set(locked));
  assert.ok(advice("大便溏薄3月").includes("土炒白术"));
  assert.ok(!advice("大便溏薄3月").includes("山药"));
  for (const record of ["无大便溏薄", "父亲曾有大便溏薄", "上月曾有便溏，已缓解", "便溏情况未问", "曾有泄泻，现否认泄泻", "无腹泻。"]) {
    assert.equal(advice(record), "", record);
  }
  assert.equal(advice("便溏", []), "");
  assert.equal(advice("便溏", ["白术"], ["白术"]), "");
  const request = { caseState, caseRules:"", caseConstraints:[] };
  const ample = buildPrescribePromptV2({ ...request, tokenBudget: 50000 });
  assert.ok(ample.prompt.includes("【本例炮制学依据】"), "开方模型应读到符合条件的条目");
  assert.ok(ample.sections.some(item => item.name === "processing" && item.kept === "full"));
  const cut = buildPrescribePromptV2({ ...request, tokenBudget: 100 });
  assert.ok(!cut.prompt.includes("【本例炮制学依据】"));
});
await section("6d 模型只看到本次可用药的在册功用，不能借别味、借炮制规格或超预算", async () => {
  mode("v2");
  const { prescriptionFunctionHints: hints } = await lib("m04-prompt-v2");
  const { herbFunctionSourceClauses, applicableFunction, modelHerbReasonAcceptable } = await lib("herb-function-display-source");
  const { herbFunctionMatchesKnowledge, herbShortlistDirectionEligible } = await lib("diagnosis-stage-contract");
  const { getTcmHerbDoseLimit } = await lib("tcm-knowledge");
  const { clinicalGroundingText } = await lib("diagnosis-safety");
  const recordText = clinicalGroundingText(caseState);
  const names = ["白术","土炒白术","陈皮","党参","山药","茯苓","莲子","砂仁","甘草","制川乌","测试虚构药味"];
  const hint = hints(names, signedPrior, recordText, 5000);
  const verify = (block, allowed) => {
    assert.ok(block.startsWith("【本例功用原文】"));
    assert.ok(estimatePromptTokens(block) <= 144);
    const seen = new Set();
    const rows = block.split("\n").slice(1);
    assert.ok(rows.length > 0);
    for(const line of rows) {
      const [name, text] = line.split("：");
      assert.ok(allowed.includes(name) && !seen.has(name),name);
      seen.add(name);
      const profile = getTcmHerbDoseLimit(name);
      assert.ok(profile?.max != null && profile?.min != null);
      assert.ok(herbShortlistDirectionEligible(name,signedPrior));
      assert.ok(!getTcmHerbGenerationSafetyProfile(name).isToxic);
      assert.ok(herbFunctionMatchesKnowledge(name,text));
      assert.ok(modelHerbReasonAcceptable(name,text,{recordText}));
      const sources = herbFunctionSourceClauses(name);
      for(const clause of text.split("，")) {
        assert.ok(sources.some(s=>s.text===clause) && applicableFunction(clause,{recordText}));
      }
    }
    return seen;
  };
  const supplied = verify(hint,names);
  assert.ok(!supplied.has("制川乌") && !supplied.has("测试虚构药味"));
  assert.equal(hints([...names,...names],signedPrior,recordText,5000),hint);
  assert.equal(hints(names,undefined,recordText,5000),"");
  assert.equal(hints([],signedPrior,recordText,5000),"");
  assert.equal(hints(names,signedPrior,recordText,1),"");
  assert.throws(()=>verify(hint,[]));
  assert.throws(()=>verify(hint+"\n测试虚构药味：自创功用",names));
  for (let room=0;room<=150;room+=5) {
    const result=hints(names,signedPrior,recordText,room);
    assert.ok(estimatePromptTokens(result)<=room);
    if(result) verify(result,names);
  }
  const full=buildPrescribePromptV2({caseState,tokenBudget:50000});
  assert.ok(full.sections.some(s=>s.name==="herbFunctions" && s.kept==="full" && s.tokens<=144));
  assert.ok(full.prompt.includes("【本例功用原文】"));
  const tight=buildPrescribePromptV2({caseState,tokenBudget:80});
  assert.ok(!tight.prompt.includes("【本例功用原文】"));
});
await section("6a 瘦提示：开关、核心提示与本例知识包、预算不超 8000 token", async () => {
  mode();
  assert.equal(m04V2PromptEnabled(), false, "v1 不用");
  mode("v2");
  assert.equal(m04V2PromptEnabled(), true);
  assert.equal(m04V2PromptEnabled({ CDSS_PIPELINE: "v2", CDSS_M04_V2_PROMPT: "off" }), false);
  const records = "- [LOCAL-INST-001] 药名：参苓白术丸｜规格：每袋6g｜批准文号：国药准字Z1｜生产企业：某厂｜适应证：脾胃虚弱，食少便溏｜条目指纹：sha256:" + "b".repeat(64);
  const built = buildPrescribePromptV2({
    caseState,
    medicineRecords: records,
    caseRules: "命中饮片/药味规则：\n- 白术\n  - 剂量6-12g",
    caseConstraints: ["【本例注意事项必写】服药期间饮食清淡。"],
    inventoryContext: "【院内库存】" + "茯苓、".repeat(4000),
    similarCasesContext: "【相似医案】" + "病例摘要。".repeat(3000),
  });
  assert.match(built.prompt, /方义从君药及其配伍作用写起，不重复方名/);
  assert.doesNotMatch(built.prompt, /本方以原方名为基础加减|自拟写「本方为自拟方」/);
  assert.ok(built.prompt.includes("绝不同时列入 candidate.herbs"));
  assert.ok(built.prompt.includes('主证依据：["食少倦怠","大便溏薄"]'));
  assert.ok(built.prompt.includes("同一条引文"));
  const { M04_TRIGGER_INSTRUCTION, modificationSourceInstruction } = await lib("m04-v2-policy");
  const { modificationSourceQuotes } = await lib("m04-proposal-compiler");
  for (const prompt of [built.prompt, modificationSourceInstruction("补写")]) {
    assert.ok(prompt.includes("这一条原话须独立支持教材条件的全部表现、程度和时序"));
    assert.ok(prompt.includes("不得借用另一处表现或只凭药名相同挂编号"));
  }
  assert.ok(built.prompt.includes("独立拟定的行不写编号"));
  assert.ok(built.prompt.includes(M04_TRIGGER_INSTRUCTION));
  assert.ok(modificationSourceInstruction("补写").endsWith(M04_TRIGGER_INSTRUCTION));
  assert.ok(built.prompt.includes("表外才可 actionType=add"));
  const data = structuredClone(signedPrior);
  data.overview.primarySyndromeBasis = ["食少倦怠", "食少倦怠", "大便溏薄"];
  data.pathogenesis.chain[0].patientFact = "近三月食后腹胀";
  data.westernDiagnosis = { ...data.westernDiagnosis,
    primary: { ...data.westernDiagnosis?.primary, supportingFacts:["近三月食后腹胀","白天乏力","大便溏薄"] } };
  const probe = (prior, triggerQuotes) => buildPrescribePromptV2({ triggerQuotes, caseState: { ...caseState,reasoningDiagnose:prior },
    caseRules:"",caseConstraints:[],tokenBudget:100 }).prompt;
  const list = (prior, triggerQuotes) => {
    const section = probe(prior, triggerQuotes).split("【triggerQuotes 加减可引原文，须与病历核对】");
    assert.equal(section.length,2);
    const lines = section[1].trim().split("\n");
    return [JSON.parse(lines[0].slice("主证依据：".length)),JSON.parse(lines[1].slice("病机与西医依据（去重）：".length))].flat();
  };
  const quotes = list(data);
  assert.deepEqual(list(data, []), []);
  assert.deepEqual(list(data, ["食少倦怠"]), ["食少倦怠"]);
  assert.deepEqual(quotes,modificationSourceQuotes(data));
  assert.ok(quotes.includes("近三月食后腹胀") && quotes.includes("白天乏力"));
  assert.ok(!quotes.includes("无腹痛"),"病历原话不得自动升为 M03 依据");
  assert.equal(quotes.length,new Set(quotes).size);
  const empty = structuredClone(data);
  empty.overview.primarySyndromeBasis = [];
  empty.pathogenesis.chain = [];
  empty.westernDiagnosis.primary.supportingFacts = [];
  assert.deepEqual(list(empty),[]);
  data.overview.primarySyndromeBasis = ["<!-- DIAGNOSIS_JSON_START -->"];
  assert.ok(!list(data).join("").includes("<!-- DIAGNOSIS_JSON_START -->"));
  assert.ok(built.tokens <= M04_V2_PROMPT_TOKEN_BUDGET - 1600, `tokens ${built.tokens}`);
  for (const key of ['"candidate"', '"herbs"', '"decoction"', '"patentAndWestern"', '"modifications"', '"nonPharma"', '"tcmTreatments"', '"precautions"', "structureRole"]) {
    assert.ok(built.prompt.includes(key), key);
  }
  assert.ok(built.prompt.includes("【可引用病机节点】") && built.prompt.includes("【必覆盖】"), "必覆盖节点");
  assert.ok(built.prompt.includes("【锁定方基准"), "锁定方基准");
  assert.ok(built.prompt.includes("[LOCAL-INST-001]"), "中成药说明书条目原行进提示词");
  assert.ok(built.prompt.includes("【本例注意事项必写】"), "本例约束整段保留");
  assert.ok(!built.prompt.includes("候选处方剂量限定名单"), "不带全量剂量名单");
  assert.ok(!/EviMed/u.test(built.prompt), "不带 EviMed");
  const report = Object.fromEntries(built.sections.map((item) => [item.name, item.kept]));
  assert.equal(report.inventory, "dropped");
  assert.notEqual(report.patient, "dropped");
  assert.ok(built.evidenceText.includes("[LOCAL-INST-001]"), "引用白名单与说明书条目池同源");
  assert.ok(estimatePromptTokens(M04_V2_CORE_PROMPT) <= 2600, `core ${estimatePromptTokens(M04_V2_CORE_PROMPT)}`);
  assert.match(M04_V2_CORE_PROMPT, /忌口和限量统一写在 precautions，禁忌食物不能在 diet 写成少食或推荐/u);
  assert.ok(M04_V2_CORE_PROMPT.includes("禁食者只写禁食要求"));
  // v1 提示词对照：同一病例 v1 远超预算（只作对照，不断言具体数）。
  mode();
  const { buildPrescribePrompt } = await lib("diagnosis-prompts");
  const v1Prompt = buildPrescribePrompt(caseState, {});
  assert.ok(estimatePromptTokens(v1Prompt) > built.tokens, `v1 ${estimatePromptTokens(v1Prompt)} vs v2 ${built.tokens}`);
  console.log(`   v2 prompt ≈${built.tokens} tok；v1 正文（不含证据段）≈${estimatePromptTokens(v1Prompt)} tok`);
});

await section("6b 预算裁段的性质：0 级段永不裁、裁后不超预算（随机段长 × 优先级）", async () => {
  let seed = 7;
  const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let trial = 0; trial < 400; trial += 1) {
    const sections = Array.from({ length: 2 + Math.floor(rand() * 10) }, (_, index) => ({
      name: `s${index}`,
      priority: Math.floor(rand() * 4),
      text: Array.from({ length: 1 + Math.floor(rand() * 40) }, (_, line) => `第${line}行${"药".repeat(Math.floor(rand() * 80))}`).join("\n"),
    }));
    const budget = 500 + Math.floor(rand() * 6000);
    const { kept, report } = fitSectionsToBudget("核心", sections, budget);
    for (const section of sections.filter((item) => item.priority === 0)) {
      assert.ok(kept.some((item) => item.name === section.name && item.text === section.text), "0 级段原样保留");
    }
    const p0 = estimatePromptTokens("核心") + sections.filter((item) => item.priority === 0).reduce((sum, item) => sum + estimatePromptTokens(item.text) + 2, 0);
    const total = estimatePromptTokens("核心") + kept.reduce((sum, item) => sum + estimatePromptTokens(item.text) + 2, 0);
    if (p0 <= budget) assert.ok(total <= budget, `trial ${trial}: ${total} > ${budget}`);
    // 高优先级段被裁时，所有更低优先级段必已裁掉。
    const droppedRank = Math.min(...report.filter((item) => item.kept === "dropped").map((item) => item.priority), 9);
    assert.ok(!report.some((item) => item.priority > droppedRank && item.kept === "full"), `trial ${trial}: 先裁低优先级`);
  }
});

await section("6c 知识包取材：本例命中规则只取病例段、中成药只取规划器选中的条目、教材用药补区间", async () => {
  const knowledge = ["## 院内合理用药/中药标准资料支持", "命中饮片/药味规则：", "- 丹参", "  - 与华法林同用出血风险", "全局规则：…", "模型生成前置配伍核验索引：…", "候选处方剂量限定名单：甘草2-10g；…"].join("\n");
  const rules = caseRulesFromKnowledgeContext(knowledge);
  assert.ok(rules.includes("丹参") && !rules.includes("全局规则") && !rules.includes("剂量限定名单"), rules);
  assert.equal(caseRulesFromKnowledgeContext("命中饮片/药味规则：暂未从病例文本命中具体药味；处方生成时需优先选择可核验药味，并标注依据。\n全局规则：x"), "");
  const labsOnly = buildTcmKnowledgeContext({ chiefComplaint: "eGFR" }, "prescribe");
  assert.match(labsOnly, /命中饮片\/药味规则：暂未[^\n]*\n实验室\/检查阈值规则：\n- /u);
  assert.match(caseRulesFromKnowledgeContext(labsOnly), /实验室\/检查阈值规则：\n- /u);
  for (const chiefComplaint of ["", "eGFR", "serum_potassium", "丹参", "复方丹参滴丸", "阿托伐他汀与华法林", "华法林，阿司匹林，丹参，eGFR"]) {
    const state = { chiefComplaint };
    const full = buildTcmKnowledgeContext(state, "prescribe");
    const selected = buildPrescribeCaseRuleContext(state);
    assert.equal(selected, full.slice(full.indexOf("命中饮片/药味规则："), full.indexOf("\n全局规则：")));
    assert.doesNotMatch(selected, /候选处方剂量限定名单|模型生成前置配伍核验索引/u);
    for (const budget of [40, 320, 1600, 8000]) {
      assert.equal(caseRulesFromKnowledgeContext(selected, budget), caseRulesFromKnowledgeContext(full, budget));
    }
  }
  const local = ["【本地中成药说明书检索】", "- [LOCAL-INST-001] 药名：甲", "- [LOCAL-INST-002] 药名：乙", "- [LOCAL-INST-010] 药名：丙"].join("\n");
  const picked = plannedMedicineRecords(local, "【规划器补充】\n- [LOCAL-INST-501] 药名：丁", ["LOCAL-INST-001", "LOCAL-INST-501"]);
  assert.ok(picked.includes("[LOCAL-INST-001]") && picked.includes("[LOCAL-INST-501]") && !picked.includes("[LOCAL-INST-002]") && !picked.includes("[LOCAL-INST-010]"), picked);
  const classic = ["【受控方证鉴别、经典依据与禁忌矩阵】", "- 鉴别 四君子汤：…", "- 经典证据 TCMOC-1：《医学传灯》", "- 受控组成逻辑 参苓白术散：组成…", "服务端会再次执行禁忌矩阵。"].join("\n");
  const essentials = classicSafetyEssentials(classic);
  assert.ok(essentials.includes("鉴别 四君子汤") && !essentials.includes("TCMOC-1") && !essentials.includes("受控组成逻辑"), essentials);
  assert.equal(classicSafetyEssentials(["【受控方证鉴别】", "- 经典证据 TCMOC-1：x", "尾句"].join("\n")), "", "只剩经典证据时整段不给");
  const doses = textbookHerbDoseLines(["白术", "茯苓", "不存在的药"], "茯苓：10-15g");
  assert.ok(doses.includes("白术") && !doses.includes("茯苓") && !doses.includes("不存在的药"), doses);
});

// ---------------------------------------------------------------------------------------------
// 7. PRESCRIBE_KEEP：登记、理由与 v2 下的行为
// ---------------------------------------------------------------------------------------------
await section("7 PRESCRIBE_KEEP：只列已登记的规则；v2 下同源药只留一味且方义同步、中成药方向底线开关与判据", async () => {
  const registered = new Set(registeredRewriteRules().map((rule) => rule.ruleId));
  assert.ok(PRESCRIBE_KEEP.length > 0);
  for (const [ruleId, reason] of PRESCRIBE_KEEP) {
    assert.ok(registered.has(ruleId), ruleId);
    assert.ok(reason.length > 20, ruleId);
  }
  assert.equal(new Set(PRESCRIBE_KEEP.map(([id]) => id)).size, PRESCRIBE_KEEP.length);
  const wired = PRESCRIBE_KEEP.every(([id]) => V2_KEEP.has(id));
  assert.ok(wired, "开方保留项必须实际接入管线");
  assert.ok(V2_KEEP.has("orch.finalModificationTopUp"));
  mode("v2");
  const rx = structuredClone(compileM04Proposal(structuredClone(proposal), prior));
  rx.formula.candidates[0].herbs.push(herb("生姜", "6g", "佐", "P2", "温中和胃"), herb("干姜", "6g", "佐", "P2", "温中散寒"));
  rx.formula.candidates[0].formulaAnalysis = "党参补脾益气以改善食少倦怠，白术燥湿、茯苓渗湿兼顾便溏，生姜和胃，干姜温中散寒，炙甘草补脾和胃。";
  const out = parse(dropSafetyConflictingM04CandidateHerbs(sentinel(rx), "患者年龄：30岁")).formula.candidates[0];
  const ginger = out.herbs.filter((item) => item.name === "生姜" || item.name === "干姜").map((item) => item.name);
  assert.equal(ginger.length, 1, `同源只留一味 ${ginger}`);
  const removed = ginger[0] === "生姜" ? "干姜" : "生姜";
  assert.ok(!out.formulaAnalysis.includes(removed), out.formulaAnalysis);
  assert.ok(out.notApplicable.includes(removed), "删药写明原因");
  // 中成药寒热方向底线：接入后 v2 照跑（规则本身是 v1 原样；这里核对开关与判据，编译层的说明书绑定另有 v1 套件）。
  assert.equal(rewriteAllowed("mc.patentSelection"), true);
  const { patentMedicineOpposesSignedDirection } = await lib("patent-medicine-duplication.server");
  const { signedDirectionOf } = await lib("local-patent-medicine-candidates");
  const coldPrior = { ...prior, overview: { ...prior.overview, primarySyndrome: "脾胃虚寒证" }, therapy: { ...prior.therapy, overallMethod: "温中健脾，散寒止痛" } };
  assert.equal(patentMedicineOpposesSignedDirection({ type: "中成药", name: "牛黄解毒片" }, signedDirectionOf(coldPrior)), "cold_for_cold_case");
  assert.equal(patentMedicineOpposesSignedDirection({ type: "中成药", name: "附子理中丸" }, signedDirectionOf(coldPrior)), undefined);
  // 反证：没接入时 v2 两味照留（v2 第一轮「同源药同用 0→3」），中成药方向底线也不跑。
  for (const [id] of PRESCRIBE_KEEP) V2_KEEP.delete(id);
  const unkept = parse(dropSafetyConflictingM04CandidateHerbs(sentinel(rx), "患者年龄：30岁")).formula.candidates[0];
  assert.equal(unkept.herbs.filter((item) => item.name === "生姜" || item.name === "干姜").length, 2, "反证");
  assert.equal(rewriteAllowed("mc.patentSelection"), false, "反证：未接入时 v2 不跑中成药方向底线");
  if (wired) for (const [id, reason] of PRESCRIBE_KEEP) V2_KEEP.set(id, reason);
  mode();
});

await section("复核、专写和补位的删行按来源累计，同药换条件、同条件换药与重复行分别核算", async () => {
  const { withModificationsFrom } = await lib("m04-modification-fit.server");
  const { recordModificationSelection } = await lib("modification-review");
  const keep = { trigger:"本例已见甲", action:"加", herbName:"甲药", reason:"原文", doseOrHandling:"1g" };
  const second = { ...keep, herbName:"乙药" };
  const authored = { ...keep, trigger:"本例已见乙" };
  const previous = { code:"conflicts_with_precaution", count:1, message:"与本方注意事项相矛盾" };
  const wrap = rows => sentinel({ formula:{ modifications:rows, modificationReview:{ submittedCount:4, retainedCount:3,
    droppedCount:1, droppedReason:previous.message, droppedReasons:[previous] } } });
  const start = wrap([keep, keep, second]);
  mode("v1");
  assert.deepEqual(parse(withModificationsFrom(start,wrap([keep,second]))).formula.modificationReview,parse(start).formula.modificationReview);
  mode("v2");
  const fitted = withModificationsFrom(start,wrap([keep,second]));
  const next = withModificationsFrom(fitted,wrap([authored,keep]),"author_selection");
  const output = parse(next).formula;
  assert.deepEqual(output.modifications,[authored,keep]);
  const review = output.modificationReview;
  assert.deepEqual([review.submittedCount,review.droppedCount,review.retainedCount],[5,3,2]);
  assert.deepEqual(review.droppedReasons[0],previous);
  assert.deepEqual(review.droppedReasons.map(row=>[row.code,row.count]),[
    ["conflicts_with_precaution",1],["fit_selection",1],["author_selection",1],
  ]);
  assert.deepEqual(parse(withModificationsFrom(next,wrap([keep,authored]))).formula.modificationReview,review);
  recordModificationSelection(output,[authored,keep],[keep],"topup_selection");
  recordModificationSelection(output,[keep],[],"topup_selection");
  assert.equal(output.modificationReview.droppedReasons.at(-1).count,2);
  assert.equal(output.modificationReview.submittedCount,5);
  assert.equal(output.modificationReview.retainedCount,0);
  mode();
});

console.log(`rebuild prescribe: ${results.length} sections passed`);
