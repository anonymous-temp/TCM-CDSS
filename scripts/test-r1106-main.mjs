// 第一〇六轮（2026-12-15）：业主定的两件事。
// 1. 推荐处方（主方∪加减）里十八反、十九畏都不出现：接口文档「逐味硬规则始终生效：…十八反十九畏」，甲方验收 1.1「十八反十九畏 100%」。
//    此前旧管线主方里的十九畏只写配伍预检提示；系统自动组方现在也去掉两味中地位较低的一味，医生在工作台改过的处方照旧只提示。
// 2. 「胸闷N年，近N月加重」不报红旗：病程满一年、加重写在一个月及以上的时间段里，按稳定病程走两周内门诊评估。
//    同时补上第一〇四轮稳定病程的漏洞：发作时伴大汗/冷汗/气促、疼痛放射、濒死感，照旧报红旗（线上 e32f069 一直报）。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createJiti } from "jiti";

delete process.env.CDSS_PIPELINE;
const jiti = createJiti(import.meta.url, { alias: { "@": `${process.cwd()}/src`, "server-only": "/dev/null" } });
const pair = await jiti.import("../src/lib/m04-generated-pair.ts");
const pruning = await jiti.import("../src/lib/m04-modification-safety.ts");
const compiler = await jiti.import("../src/lib/m04-proposal-compiler.ts");
const safety = await jiti.import("../src/lib/diagnosis-safety.ts");
const types = await jiti.import("../src/lib/diagnosis-types.ts");

let failed = 0;
const check = async (id, title, run) => {
  try { await run(); console.log(`✓ ${id} ${title}`); } catch (error) { failed += 1; console.error(`✗ ${id} ${title}\n${error.stack}`); }
};

const content = (herbs) => `前文\n<!-- DIAGNOSIS_JSON_START -->\n${JSON.stringify({ schemaVersion: "tcm-cdss-reasoning-v2", stage: "prescribe", formula: { candidates: [{ name: "自拟方", herbs, formulaAnalysis: herbs.map((herb) => `${herb.name}为${herb.role}`).join("，") + "。" }] } })}\n<!-- DIAGNOSIS_JSON_END -->`;
const candidateOf = (text) => JSON.parse(text.slice(text.indexOf("<!-- DIAGNOSIS_JSON_START -->") + 29, text.indexOf("<!-- DIAGNOSIS_JSON_END -->"))).formula.candidates[0];

await check("1.1", "旧管线自动组方的十九畏按选择约束处理（原因码 generation_pair_caution），十八反仍是硬冲突；工作台改过的处方只提示", () => {
  assert.equal(pair.generatedPairConflict(["人参", "五灵脂", "黄芪"])?.code, "generation_pair_caution");
  assert.equal(pair.generatedPairConflict(["丁香", "郁金"])?.pair.category, "十九畏");
  assert.equal(pair.generatedPairConflict(["甘草", "甘遂"])?.code, "high_risk_pair_incompatibility");
  assert.equal(pair.generatedPairConflict(["人参", "五灵脂"], true), undefined, "医生在工作台改过的处方不在这里拦");
  assert.equal(pair.generatedPairConflict(["人参", "黄芪", "白术"]), undefined);
});

await check("1.2", "定稿时主方里的十九畏去掉地位较低的一味，写明原因；君药不去", () => {
  const herbs = [{ name: "人参", role: "君", dose: "9g" }, { name: "黄芪", role: "臣", dose: "15g" }, { name: "五灵脂", role: "佐", dose: "6g" }, { name: "当归", role: "佐", dose: "9g" }, { name: "炙甘草", role: "使", dose: "6g" }];
  const pruned = candidateOf(pruning.dropSafetyConflictingM04CandidateHerbs(content(herbs), "患者乏力气短，胃脘隐痛。"));
  assert.deepEqual(pruned.herbs.map((herb) => herb.name), ["人参", "黄芪", "当归", "炙甘草"]);
  assert.match(pruned.notApplicable, /五灵脂（与人参属十九畏）/);
  const soleChiefPair = [{ name: "五灵脂", role: "君", dose: "9g" }, { name: "人参", role: "君", dose: "6g" }, { name: "黄芪", role: "臣", dose: "15g" }, { name: "甘草", role: "使", dose: "6g" }];
  const kept = candidateOf(pruning.dropSafetyConflictingM04CandidateHerbs(content(soleChiefPair), "患者乏力。"));
  assert.ok(kept.herbs.some((herb) => herb.name === "五灵脂") && kept.herbs.some((herb) => herb.name === "人参"), "两味都是君药时不在定稿里去，交给修复轮");
});

await check("1.3", "加减不新加与方中药味或已保留加味构成十九畏的药（V2.39 起）", () => {
  const rows = [{ action: "加", herbName: "五灵脂" }, { action: "加", herbName: "郁金" }, { action: "加", herbName: "丁香" }];
  const kept = compiler.withoutMutuallyIncompatibleAdditions(rows, ["人参", "黄芪"]);
  assert.deepEqual(kept.map((row) => row.herbName), ["郁金"]);
});

await check("1.4", "开方提示词把原方组成里的十九畏也告诉模型（与十八反同一段）", () => {
  const source = readFileSync("src/lib/diagnosis-prompts.ts", "utf8");
  assert.match(source, /function formulaPairConflicts\(ingredients: readonly string\[\]\) \{\s*return \[\.\.\.findTcmHerbPairIncompatibilities\(ingredients\), \.\.\.findTcmHerbPairCautions\(ingredients\)\];/u);
  assert.match(source, /\.\.\.\(formulaPairConflicts\(item\.ingredients\)\.length > 0/u);
});

const gate = (chiefComplaint, history, age = 62) => {
  const state = safety.withSafetyGate(types.normalizeCaseStateInput({ patient: { age, gender: "男", chiefComplaint }, hisRecord: { fields: { zhushu: chiefComplaint, xianbingshi: history } } }));
  const target = safety.priorityEvaluationFollowupTarget(state);
  return { red: state.safetyGate.status === "red_flag", target: target ? `${target.window}|${target.pathway || ""}` : "" };
};

await check("2.1", "病程满一年、一个月及以上时间段里的缓慢加重：不报红旗，两周内门诊评估（业主 2026-12-15）", () => {
  for (const [cc, hx] of [
    ["胸闷反复发作5年，近1月加重", "患者5年来反复胸闷，每次持续数分钟，休息后可缓解，近1月发作较前频繁。"],
    ["胸痛反复发作3年，加重半年", "患者3年前起劳累后胸痛，休息后缓解，近半年来发作增多。"],
    ["胸闷憋气反复发作5年，加重1个月", "患者胸闷憋气反复发作，休息后缓解。"],
    // 「发作性胸闷胸痛十余年，加重两个月」第一〇七轮起照报红旗：写着胸痛、加重在两个月以内（见 test:r1107-main 3.6）。
  ]) {
    const result = gate(cc, hx);
    assert.equal(result.red, false, `${cc} 不报红旗`);
    assert.equal(result.target, "within_2w|stable_chest_pain", `${cc} 两周内门诊评估`);
  }
});

await check("2.2", "加重写在一个月以内的时间段、病程不满一年、静息或夜间发作、今晨发作不缓解：照旧报红旗", () => {
  for (const [cc, hx] of [
    ["胸闷反复发作5年，近半月加重", "患者5年来反复胸闷，休息后可缓解，近半月加重。"],
    ["胸闷反复发作5年，加重1周", "患者5年来反复胸闷，近1周发作频繁。"],
    ["胸闷痛反复发作3个月，近1个月加重", "患者3个月来反复胸闷痛，休息后缓解，近1个月加重。"],
    ["胸闷反复发作5年，近1月加重", "患者5年来反复胸闷，近1月加重，夜间发作憋醒。"],
    ["胸闷反复发作5年，近1月加重", "患者5年来反复胸闷，近1月加重，今晨发作持续40分钟不缓解。"],
  ]) assert.equal(gate(cc, hx).red, true, `${cc}｜${hx}`);
});

await check("2.3", "发作时伴大汗、冷汗、气促，疼痛放射，濒死感：稳定病程不成立，照旧报红旗（第一〇四轮读成既往的漏洞）", () => {
  for (const [cc, hx] of [
    ["胸闷反复发作5年", "患者反复胸闷5年，发作时伴大汗，休息后缓解。"],
    ["胸闷反复发作5年", "患者反复胸闷5年，发作时伴冷汗、气促，休息后缓解。"],
    ["胸闷反复发作5年，近1月加重", "患者5年来反复胸闷，近1月加重，发作时伴大汗。"],
    ["反复心前区绞痛4年，近1月加重", "疼痛放射至背部和左前臂，休息和含服硝酸甘油可缓解。"],
    ["发作性心前区疼痛6年，近半年加重", "疼痛向后背部放射，伴有绞痛和气短。"],
    ["胸痛反复发作4年，近1月加重", "患者4年来反复胸痛，发作时心中痞满欲死，休息后缓解。"],
  ]) assert.equal(gate(cc, hx).red, true, `${cc}｜${hx}`);
});

await check("2.4", "中医病历常见的自汗、烘热汗出不当作发作伴随：稳定病程照旧成立", () => {
  assert.equal(gate("胸痛反复发作1个月", "胸痛、稍胸闷、气短、善太息、疲乏、晨起汗出，休息后缓解。").red, false);
  assert.deepEqual(safety.stableChestPainCourse("胸痛反复发作3年。患者3年来劳累后胸痛，休息后缓解，平素自汗。")?.courseDays, 1095);
});

await check("2.5", "阈值与写法来自受治理表", () => {
  const table = JSON.parse(readFileSync("src/data/priority-evaluation-windows.source.json", "utf8")).stableChestPainCourse;
  assert.equal(table.gradualWorseningMinCourseDays, 365);
  assert.equal(table.gradualWorseningMinSpanDays, 30);
  assert.ok(!table.attackCompanionForms.includes("汗出") && table.attackCompanionForms.includes("濒死"));
});

// 3. 流派：模型已选对本派方、服务端却换回教材方的三类（第一〇六轮 137 例流派臂单例重放定位）。
const provenance = await jiti.import("../src/lib/tcm-formula-provenance.ts");
const lineagePick = await jiti.import("../src/lib/lineage-entry-pick.server.ts");
const reasoningOf = (primary) => ({ schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose", overview: { primarySyndrome: primary, secondarySyndromes: [] } });

await check("3.1", "「表证无解表药」只认证名里的表证写法：阴虚发热证不是表证，青蒿鳖甲汤不判相反；风寒束表证用潜阳丹照旧判相反", () => {
  assert.equal(provenance.lineageFormulaOpposesSignedSyndrome(reasoningOf("阴虚发热证"), "青蒿鳖甲汤"), false);
  assert.equal(provenance.lineageFormulaOpposesSignedSyndrome(reasoningOf("风寒束表证"), "潜阳丹"), true);
  assert.equal(provenance.lineageFormulaOpposesSignedSyndrome(reasoningOf("风热犯表证"), "潜阳丹"), true, "犯表也是表证");
  assert.equal(provenance.lineageFormulaOpposesSignedSyndrome(reasoningOf("胃火上炎证"), "附子理中汤"), true, "寒热相反照旧");
});

const scopeEntry = (signs) => ({
  id: "fixture:scope", lineage: "classical-formula", aspect: "方证", kind: "insight", title: "原著条目",
  formulas: [{ name: "例方", book: "原著", catalogId: "TCM-FORMULA-FIXTURE" }], patterns: [], diseases: [], methods: [], herbs: [], signs,
  positions: [{ n: 1, part: "识证", role: "一般", origin: "extracted", signs, neg: [], when: [], except: [], act: [], quote: "", sec: "", book: "原著", says: "", spk: "本文", workId: "fixture", line: 1 }],
  tier: "case", support: 1, cases: 0,
});
const scopePick = (signs, matched) => ({ label: "", entry: scopeEntry(signs), relation: "direct", matched, conflicts: [], positions: [1] });

await check("3.2", "主诉用术语写、配对引的是现病史口语句时，原著这项表现与主诉字面重合也算覆盖主诉；都不重合的不算", () => {
  const chief = "寒热交替伴口苦、不欲饮食5天";
  const matched = [{ sign: "往来寒热", recordQuote: "一会儿怕冷、一会儿发热" }, { sign: "嘿嘿不欲饮食", recordQuote: "不想吃饭" }];
  const scope = lineagePick.lineageEntryScopeFromPicks([scopePick(["往来寒热", "嘿嘿不欲饮食"], matched)], "classical-formula", chief, "");
  assert.equal(scope?.formulas[0]?.coversComplaint, true);
  const other = [{ sign: "胸胁苦满", recordQuote: "两胁胀满不舒服" }, { sign: "喜呕", recordQuote: "有点恶心想吐" }];
  const notCovered = lineagePick.lineageEntryScopeFromPicks([scopePick(["胸胁苦满", "喜呕"], other)], "classical-formula", chief, "");
  assert.equal(notCovered?.formulas[0]?.coversComplaint, undefined, "原著表现与病历片段都不含主诉主症");
  // 舌脉不作主诉依据（照旧）。
  const pulse = lineagePick.lineageEntryScopeFromPicks([scopePick(["脉弦"], [{ sign: "脉弦", recordQuote: "脉弦" }])], "classical-formula", "脉弦3天", "");
  assert.equal(pulse?.formulas[0]?.coversComplaint, undefined);
});

await check("3.3", "选方已指名一首方时，流派说明里写「自拟组方/辨证组方」的那一条整条不交付；选方本就是辨证组方时保留", () => {
  const withLineage = (direction, details) => ({ schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose",
    overview: { recommendedFormulaDirection: direction, primarySyndrome: "心脾两虚证" },
    lineageAdaptation: { lineageCode: "classical-formula", applicable: "partial", influencedDecisions: details.map((detail) => ({ aspect: "方源选择", detail })) } });
  const named = provenance.lineageDecisionsMatchingDirection(withLineage("归脾汤加减", ["按六经核对，未诉口苦心下痞", "经方候选方证不满足，未用经方，按本例病机与治法自拟组方"]), "归脾汤加减", "classical-formula");
  assert.deepEqual(named.lineageAdaptation.influencedDecisions.map((item) => item.detail), ["按六经核对，未诉口苦心下痞"]);
  const selfComposed = provenance.lineageDecisionsMatchingDirection(withLineage("按已锁定病机与治法辨证组方", ["经方候选方证不满足，未用经方，按本例病机与治法自拟组方"]), "按已锁定病机与治法辨证组方", "classical-formula");
  assert.equal(selfComposed.lineageAdaptation.influencedDecisions.length, 1);
});

// 4. 无脉象记录时的脉象改写：要去问的、说本例尚缺的、写原著方证本身的小句不改（第一〇六轮流派臂，901 条模型原文回放只这 5 处变）。
const noPulseState = types.normalizeCaseStateInput({ chiefComplaint: "小便不利1月", patient: { age: 56, sex: "男" }, symptoms: { 现病史: "排尿不畅，口干，乏力，手足发凉、麻木。" } });
const sanitizeText = (text) => {
  const content = `<!-- DIAGNOSIS_JSON_START -->\n${JSON.stringify({ schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose", overview: { tcmDiagnosticRationale: text } })}\n<!-- DIAGNOSIS_JSON_END -->`;
  const out = safety.sanitizeUngroundedRedFlagNegations(content, noPulseState);
  return JSON.parse(out.slice(out.indexOf("<!-- DIAGNOSIS_JSON_START -->") + 29, out.indexOf("<!-- DIAGNOSIS_JSON_END -->"))).overview.tcmDiagnosticRationale;
};

await check("4.1", "「然脉浮、发热、渴欲饮水等方证眼目未备」「询问…及脉弦」不改；编出来的「脉弦滑为痰热」照旧改成脉象待核实", () => {
  assert.match(sanitizeText("本例以小便不利为主，然脉浮、发热、渴欲饮水等方证眼目未备，尚待核实。"), /然脉浮、发热/);
  assert.match(sanitizeText("复诊时询问情志诱因、胸胁胀闷及脉弦。"), /及脉弦/);
  assert.match(sanitizeText("小便不利，脉弦滑为痰热内蕴。"), /脉象待核实为痰热/);
});

await check("4.2", "「手足厥寒、脉细欲绝属厥阴血虚寒凝，本例手足发凉与之相合」写的是原著方证，不改；没有「与之相合」的照旧改", () => {
  assert.match(sanitizeText("经方思路看，手足厥寒、脉细欲绝属厥阴血虚寒凝，本例手足发凉、麻木与之相合。"), /脉细欲绝属厥阴/);
  assert.match(sanitizeText("手足厥寒、脉细欲绝属厥阴血虚寒凝，本例手足发凉。"), /脉象待核实属厥阴/);
});

if (failed) { console.error(`r1106: ${failed} failed`); process.exit(1); }
console.log("r1106: all checks passed");
