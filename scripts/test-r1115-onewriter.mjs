// 第一一五轮「每一栏只由一处来写」：scripts/audit/field-writers.mjs 本身，以及清理时留下的「少见但有效」规则。
//  1 差别按叶子路径归并：对象数组按名字对齐，增删一整行记在 xxx[]，换次序不算逐栏改动。
//  2 规则级：一条已知只改某一栏的规则，工具报出的就是那一栏；关着的规则标「关」；跑完环境变量复原。
//  3 语句级：插桩后的投影与原投影逐字相同；同一条规则在语句记录里也找得到，先后按执行次序。
//  4 少见但有效：2026-12-22 在 170 份真实病历上关掉后一字不变、读过代码判为该留的规则，合成病例里仍各自改动自己的那一栏。
//  5 已删除的改写环节：编号还写在 CDSS_V1_REWRITE_ON 里时告警一次、不生效、不抛错。
import assert from "node:assert/strict";
import { fieldChanges, fieldWriters, loadModules, loadRepositoryCases, renderMarkdown, writersByField } from "./audit/field-writers.mjs";

const check = async (id, title, run) => {
  try { await run(); console.log(`✓ ${id} ${title}`); } catch (error) { process.exitCode = 1; console.error(`✗ ${id} ${title}\n${error.stack}`); }
};
const modules = await loadModules();
const synthetic = loadRepositoryCases().filter((item) => item.key.startsWith("合成/"));
const pick = (...names) => synthetic.filter((item) => names.some((name) => item.key.endsWith(name)));

await check("1", "差别归并到栏", () => {
  assert.deepEqual(fieldChanges({ a: { b: "甲" } }, { a: { b: "甲" } }), []);
  assert.deepEqual(fieldChanges({ rows: [{ name: "白术", dose: "9g" }, { name: "茯苓", dose: "9g" }] }, { rows: [{ name: "茯苓", dose: "12g" }] }).map((change) => change.path).sort(), ["rows[]", "rows[].dose"]);
  assert.deepEqual(fieldChanges({ list: ["甲", "乙"] }, { list: ["乙", "甲"] }).map((change) => change.path), ["list[]", "list[]"]);
});

await check("2", "规则级：只改方义的规则只报方义；关着的规则标「关」", async () => {
  process.env.CDSS_V1_REWRITE_OFF = "ds.regrade";
  const report = await fieldWriters({ cases: pick("心悸贫血"), rules: ["ds.analysisPunctuation", "vs.westernNegativeAssertions"], modules });
  assert.equal(process.env.CDSS_V1_REWRITE_OFF, "ds.regrade", "跑完把原来的环境变量放回去");
  delete process.env.CDSS_V1_REWRITE_OFF;
  assert.equal(process.env.CDSS_V1_REWRITE_ON, undefined);
  assert.deepEqual(report.errors, []);
  const punctuation = report.rules.find((rule) => rule.ruleId === "ds.analysisPunctuation");
  assert.deepEqual(Object.keys(punctuation.fields), ["formula.candidates[].formulaAnalysis"]);
  assert.equal(punctuation.state, "开");
  assert.match(punctuation.sample.before, /化生而，/u);
  assert.doesNotMatch(punctuation.sample.after, /化生而，/u);
  const disabled = report.rules.find((rule) => rule.ruleId === "vs.westernNegativeAssertions");
  assert.equal(disabled?.state, "关");
  const analysis = writersByField(report).find(([name]) => name === "formula.candidates[].formulaAnalysis")[1];
  assert.deepEqual(analysis.rules.map((rule) => rule.ruleId), ["ds.analysisPunctuation"]);
  const steps = analysis.steps.filter((step) => step.rules.includes("ds.analysisPunctuation"));
  assert.equal(steps.length, 1, "3 语句级也认得出这条规则");
  assert.match(renderMarkdown(report), /formula\.candidates\[\]\.formulaAnalysis \| ds\.analysisPunctuation 1/u);
});

await check("3", "语句级：插桩不改变投影结果，先后按源码执行次序，三个主函数都有记录", async () => {
  const [item] = pick("带下湿困");
  const state = modules.safety.withSafetyGate(modules.normalize(structuredClone(item.caseState)));
  const options = { caseState: state, safetyGate: state.safetyGate, recordText: modules.safety.clinicalGroundingText(state) };
  const plain = modules.surface.projectDeliveredReasoning(structuredClone(item.m03), options);
  const seen = [];
  globalThis.__fieldWriters = (id, _value, entering) => { if (entering) seen.push(id); };
  let traced;
  try { traced = modules.traced.projectDeliveredReasoning(structuredClone(item.m03), options); } finally { delete globalThis.__fieldWriters; }
  assert.deepEqual(traced, plain);
  assert.notDeepEqual(plain, item.m03, "这份稿子投影前后确有差别");
  assert.ok(seen.length > 20);
  assert.deepEqual([...new Set(modules.statements.map((statement) => statement.fn))].sort(), ["deliveredDiagnose", "deliveredPrescribe", "projectDeliveredReasoningInternal"]);
});

// 每条：规则 → [触发它的合成病例, 它该改到的栏]。撤掉或写坏任何一条，这里就找不到它改过的那一栏。
const RARE_RULES = {
  "ds.methodNature": "pathogenesis.natureDifferentiation.items[]", // 带下：治法在渗湿、分析写了水湿、病历有两条以上表现，病性栏补「湿」
  "ds.compositeSyndromeRename": "overview.primarySyndrome", // 心血不足证＋脾气虚证 → 心脾两虚证
  "ds.recordConflict": "overview.tcmDiseaseRationale", // 家属与本人说法不一致；肛裂而病历写明没做肛门检查
  "ds.textbookDifferentials": "overview.tcmDiseaseDifferentials[]", // 一项中医鉴别也没写
  "ds.textbookMethod": "therapy.overallMethod", // 教材两项治法只写了第一项
  "ds.regrade": "westernDiagnosis.primary.clinicalRationale", // Hb 92 写成重度贫血
  "ds.formulaSources": "formula.candidates[].herbs[].evidence.source", // 出处写成教材
  "ds.identityPruning": "formula.candidates[]", // 乌头汤加减而方中无川乌
  "ds.internalComposition": "formula.candidates[].formulaAnalysis", // 「组成身份下限」
  "ds.analysisPunctuation": "formula.candidates[].formulaAnalysis", // 「…化生而，」
  "ds.precautionMentions": "nonPharma.precautions[]", // 病历、推荐里都没有的成药；阿是穴围刺与「皮损局部不施针」
  "ds.filterModifications": "formula.modifications[]", // 重复行、「若临床」、调减不在方中的药
  "mc.herbRows": "", // 同一味药写了两行、剂量不同：关掉时整份编译拒收，差别在整份载荷上
  "mc.precautionText": "nonPharma.precautions[]", // 「注意事项」「暂无」这类空行
  "mc.textbookPartnerHerb": "formula.modificationReview.submittedCount", // 教材一条两味，模型只写了一味
  "mc.modificationDirection": "formula.modifications[]", // 「调整地黄」而方中写的是生地黄
};
await check("4", "少见但有效的规则在合成病例里各改各的栏", async () => {
  const report = await fieldWriters({ cases: synthetic, rules: Object.keys(RARE_RULES), modules });
  const missed = Object.entries(RARE_RULES).flatMap(([ruleId, field]) => {
    const fields = Object.keys(report.rules.find((row) => row.ruleId === ruleId)?.fields || {});
    return fields.some((name) => name.startsWith(field)) ? [] : [`${ruleId} 应改到「${field}」，实际改了 ${fields.join("、") || "零栏"}`];
  });
  assert.deepEqual(missed, []);
});

await check("5", "已删除的改写环节编号还写在开关里：告警一次、不生效、不抛错", async () => {
  const { REMOVED_REWRITES, V1_DISABLED_REWRITES, registeredRewriteRules, v1DisabledRewrites } = modules.policy;
  const ids = new Set(registeredRewriteRules().map((rule) => rule.ruleId));
  assert.ok(REMOVED_REWRITES.size > 0);
  for (const id of REMOVED_REWRITES) assert.ok(!ids.has(id) && !V1_DISABLED_REWRITES.has(id), `${id} 已删除，不该再登记`);
  const removed = [...REMOVED_REWRITES][0], other = [...V1_DISABLED_REWRITES.keys()][0];
  const warn = console.warn, seen = [];
  console.warn = (...args) => { seen.push(args.join(" ")); };
  try {
    for (let round = 0; round < 2; round += 1) {
      const on = v1DisabledRewrites({ CDSS_V1_REWRITE_ON: `${removed},${other}` });
      assert.deepEqual([...V1_DISABLED_REWRITES.keys()].filter((id) => !on.has(id)), [other], "同一行里还在用的编号照常重开");
      v1DisabledRewrites({ CDSS_V1_REWRITE_ON: removed });
    }
  } finally { console.warn = warn; }
  assert.equal(seen.length, 1, seen.join("\n"));
  assert.ok(seen[0].includes("已删除") && seen[0].includes(removed), seen[0]);
});
