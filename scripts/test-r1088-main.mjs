// 第六十六轮（2026-11-29）主套件：A 发布不重抽（开方提示词只带辨证结论、未命中归因）；B2 随证加减按《中药学》【应用】给候选、核新行。
// 每条断言都有反证（~/runlogs/r1018/work/r1088/cp/）。夹具为合成病例，不含患者数据。
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { alias: { "@": process.cwd() + "/src", "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js` } });
const prompts = await jiti.import("../src/lib/diagnosis-prompts.ts");
const view = await jiti.import("../src/lib/m04-prompt-decision-view.ts");
const memo = await jiti.import("../src/lib/model-call-memo.server.ts");
const fit = await jiti.import("../src/lib/herb-application-fit.ts");
const authoring = await jiti.import("../src/lib/m04-modification-authoring.server.ts");
const types = await jiti.import("../src/lib/diagnosis-types.ts");
const safety = await jiti.import("../src/lib/diagnosis-safety.ts");
const rationaleContext = await jiti.import("../src/lib/m03-final-rationale-context.server.ts");

let cases = 0;
async function check(id, title, body) {
  cases += 1;
  try { await body(); console.log(`✓ ${id} ${title}`); }
  catch (error) { process.exitCode = 1; console.log(`✗ ${id} ${title}\n  ${error.message}`); }
}

const signed = () => ({
  schemaVersion: "tcm-cdss-reasoning-v2",
  stage: "diagnose",
  overview: {
    tcmDiseaseName: "不寐",
    primarySyndrome: "心肝血虚证",
    // 需求3：辨病与辨证各自给出推理。辨病回答「为什么归入不寐」，辨证回答「为什么是心肝血虚」。
    tcmDiseaseRationale: "以入睡困难与睡眠维持障碍为主症、病程逾月且非情志抑郁为主导，故归入不寐范畴，与郁病、心悸相区分。",
    tcmDiagnosticRationale: "入睡困难结合舌淡脉细，支持心肝血虚、心神失养的工作判断。",
    tcmDifferentials: [],
    // 病名级鉴别（2026-08-04 起为 T2 不变式）：签名病名在受治理病名词表中存在相邻病名时必须给出。
    // 不寐病 A04.01.13 的相邻病名按编码邻近度取到的是神劳病/多寐病/百合病这一簇。
    tcmDiseaseDifferentials: [
      { diseaseName: "多寐病", reason: "同属睡眠病症但方向相反，需先分辨主症", distinguishingPoints: "本例为入睡困难与睡眠维持障碍，非日间嗜睡", nextCheck: null },
    ],
    overallPathogenesis: "血不养心，心神失舍",
    recommendedFormulaDirection: "酸枣仁汤加减",
    recommendedFormulaNames: ["酸枣仁汤"],
    formulaSelectionMode: "single",
  },
  westernDiagnosis: {
    primary: {
      name: "慢性失眠障碍倾向",
      status: "考虑",
      confidence: "中",
      supportingFacts: ["入睡困难"],
      clinicalRationale: "持续入睡困难支持失眠症状方向，但日间功能受损尚未核实，暂不升级为确定诊断。",
      limitations: ["尚需结合日间功能受损情况"],
      suggestedChecks: [],
      evidence: { evidenceLevel: "model_inference", source: "基于本例已提供病史", confidence: "中" },
    },
    differentials: [],
  },
  pathogenesis: {
    locationDifferentiation: { items: ["心", "肝"], resolution: "bounded", resolutionReason: "病位由当前证候和病机链归纳" },
    // 肯定级主证候下病性维不得隐式空缺（与病位同规则）；基线 fixture 按完整维度建模。
    natureDifferentiation: { items: ["血虚"], resolution: "bounded", resolutionReason: "病性由当前证候和病机链归纳" },
    chain: [{ nodeId: "P1", patientFact: "入睡困难", syndromeEvidence: "舌淡脉细", pathogenesis: "心血不足", therapyDirection: "养血安神", pathogenesisType: "主因", biaoBen: "本虚" }],
  },
  therapy: {
    overallPrinciple: "扶正祛邪",
    overallMethod: "养血安神，疏肝解郁",
    // 总治法里的每个治法方向都必须有病例绑定（分治方向或病机节点治法方向）。
    // 疏肝解郁此前只出现在 overallMethod，正是 therapy_method_direction_unbound 要拦的形态。
    subTherapies: [
      { therapy: "养血安神", targetPathogenesis: "心血不足", priority: "主要" },
      { therapy: "疏肝解郁", targetPathogenesis: "肝血不足，疏泄不利", priority: "次要" },
    ],
  },
  management: { followupSafetyNet: "若失眠持续两周无改善或明显加重，请及时复诊" },
});
const state = (reasoning) => ({ patient: { sex: "女", age: 46 }, chiefComplaint: "入睡困难", conversation: [], reasoningDiagnose: reasoning, reasoningV2: reasoning });
const prompt = (reasoning) => prompts.buildPrescribePrompt(state(reasoning));

await check("1.1", "只改辨证文字（依据、鉴别、总体病机、待核实、理由、红旗处置、西医依据句），开方提示词逐字不变", () => {
  const base = prompt(signed());
  const prose = signed();
  prose.overview.tcmDiseaseRationale += "（措辞改动）";
  prose.overview.tcmDiagnosticRationale = "舌淡脉细，入睡困难，为心肝血虚、神失所养。";
  prose.overview.tcmDiseaseDifferentials[0].distinguishingPoints = "措辞改写后的鉴别要点";
  prose.overview.tcmDifferentials = [{ syndrome: "心脾两虚证", typicalManifestation: "心悸纳少", reason: "同属虚证", distinguishingPoints: "本例无纳少" }];
  prose.overview.overallPathogenesis = "心肝血虚，神不守舍";
  prose.pathogenesis.uncertainties = [{ item: "日间功能", reason: "影响西医分型", affects: "西医" }];
  prose.pathogenesis.locationDifferentiation.resolutionReason = "改写后的理由";
  prose.pathogenesis.natureDifferentiation.resolutionReason = "改写后的理由";
  prose.management = { followupSafetyNet: "改写后的随访安全网", redFlagLoop: "目前无急危重征象" };
  prose.westernDiagnosis.primary.clinicalRationale = "改写后的西医依据句";
  prose.westernDiagnosis.primary.limitations = ["改写后的局限"];
  assert.equal(prompt(prose), base);
});

await check("1.2", "对照：结论改了（证名、治法、病机链治法方向、锁定方、西医名），提示词随之变", () => {
  const base = prompt(signed());
  for (const mutate of [
    (r) => { r.overview.primarySyndrome = "心脾两虚证"; },
    (r) => { r.therapy.overallMethod = "养血安神"; },
    (r) => { r.pathogenesis.chain[0].therapyDirection = "补血养心"; },
    (r) => { r.overview.recommendedFormulaNames = ["归脾汤"]; r.overview.recommendedFormulaDirection = "归脾汤加减"; },
    (r) => { r.westernDiagnosis.primary.name = "失眠障碍"; },
  ]) {
    const changed = signed();
    mutate(changed);
    assert.notEqual(prompt(changed), base);
  }
});

await check("1.3", "结论视图：留病名证名、锁定方、治则治法、病机链与病位病性条目，不留依据、鉴别、红旗处置", () => {
  const v = view.m04PromptDecisionView(signed());
  assert.equal(v.overview.tcmDiseaseName, "不寐");
  assert.deepEqual(v.overview.recommendedFormulaNames, ["酸枣仁汤"]);
  assert.equal(v.therapy.overallMethod, "养血安神，疏肝解郁");
  assert.equal(v.pathogenesis.chain[0].therapyDirection, "养血安神");
  assert.deepEqual(v.pathogenesis.locationDifferentiation.items, ["心", "肝"]);
  assert.deepEqual(v.westernDiagnosis.primary.supportingFacts, ["入睡困难"]);
  const text = JSON.stringify(v);
  for (const banned of ["tcmDiseaseRationale", "tcmDiagnosticRationale", "tcmDiseaseDifferentials", "management", "resolutionReason", "clinicalRationale", "overallPathogenesis", "syndromeEvidence"]) {
    assert.ok(!text.includes(banned), banned);
  }
  assert.ok(prompt(signed()).includes("养血安神"), "结论仍在提示词里");
});

await check("2.1", "提示词切段：系统消息、固定规范、逐个【段】；只改一段只变那一段的摘要", () => {
  const body = (record) => JSON.stringify({ model: "deepseek-flash", messages: [
    { role: "system", content: "系统规范" },
    { role: "user", content: `固定规范\n\n【患者基本信息】\n${record}\n\n【M03结构化辨证结果（锁定真源）】\n{"a":1}\n\n【病机节点】\nP1` },
  ] });
  const a = memo.promptSectionDigests(body("主诉：失眠"));
  const b = memo.promptSectionDigests(body("主诉：心悸"));
  assert.deepEqual(a.map(([name]) => name), ["__system__", "__user_head__", "患者基本信息", "M03结构化辨证结果", "病机节点"]);
  const changed = a.filter(([, digest], index) => b[index][1] !== digest).map(([name]) => name);
  assert.deepEqual(changed, ["患者基本信息"]);
});

await check("2.2", "主生成未命中：日志写出与同一病历上一次相比变了的段名，不含内容", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "r1088-memo-"));
  const saved = { ...process.env };
  Object.assign(process.env, { CDSS_MODEL_CALL_MEMO: "true", CDSS_MODEL_CALL_MEMO_PATH: dir, CASE_SNAPSHOT_ENCRYPTION_KEY: "k".repeat(40) });
  const realFetch = globalThis.fetch;
  const realInfo = console.info;
  const logs = [];
  console.info = (tag, payload) => { if (String(tag).includes("model_call_memo_miss")) logs.push(payload); };
  globalThis.fetch = async () => new Response(JSON.stringify({ choices: [{ message: { content: "{}" }, finish_reason: "stop" }] }), { status: 200, headers: { "content-type": "application/json" } });
  const call = (section) => memo.runWithModelCallMemo({}, async () => {
    memo.setModelCallMemoRecordRef("prescribe", { chiefComplaint: "入睡困难", symptoms: { 现病史: "入睡困难1月" } });
    const body = JSON.stringify({ model: "deepseek-flash", messages: [{ role: "system", content: "s" }, { role: "user", content: `头\n【患者基本信息】\n主诉：入睡困难\n【M03结构化辨证结果】\n${section}` }] });
    const response = await memo.memoizedModelFetch("https://example.invalid/v1/chat/completions", { method: "POST", body }, undefined, { primaryGeneration: true });
    await response.text();
  });
  try {
    // 归因是异步写的：按条数等，不按固定毫秒等（机器忙时 50ms 不够，曾让本条偶发变红）。
    const waitFor = async (count) => { for (let i = 0; i < 200 && logs.length < count; i += 1) await new Promise((resolve) => setTimeout(resolve, 25)); };
    await call('{"syndrome":"心肝血虚证"}');
    await waitFor(1);
    await new Promise((resolve) => setTimeout(resolve, 100));
    await call('{"syndrome":"心脾两虚证"}');
    await waitFor(2);
  } finally {
    globalThis.fetch = realFetch; console.info = realInfo;
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
    fs.rmSync(dir, { recursive: true, force: true });
  }
  assert.equal(logs.length, 2, JSON.stringify(logs));
  assert.equal(logs[0].firstSeen, true);
  assert.equal(logs[1].firstSeen, false);
  assert.deepEqual(logs[1].changedSections, ["M03结构化辨证结果"]);
  assert.ok(!JSON.stringify(logs).includes("心脾两虚"), "日志不含提示词内容");
});


const ctx = (syndromeText) => ({ syndromeText });
await check("4.0a", "药材精确查询与逐行查找同序，含补录、别名及重名", () => {
  const file = path.resolve("src/lib/tcm-knowledge.ts");
  const code = fs.readFileSync(file, "utf8");
  const { data, firstHerbByName, firstHerbByNameOrAlias } = jiti.evalModule(
    code + "\nexport { data, firstHerbByName, firstHerbByNameOrAlias };",
    { filename: file.replace(".ts", ".probe.ts") },
  );
  const keys = new Set(data.herbs.flatMap(h => [h.name, ...h.aliases]));
  assert.ok(keys.size > 400);
  assert.equal(firstHerbByName.size, new Set(data.herbs.map(h=>h.name)).size);
  assert.equal(firstHerbByNameOrAlias.size, keys.size);
  for (const key of [...keys,"非药名样例","白术饮片",""]) {
    assert.equal(firstHerbByName.get(key), data.herbs.find(h=>h.name===key));
    assert.equal(firstHerbByNameOrAlias.get(key), data.herbs.find(h=>h.name===key||h.aliases.includes(key)));
  }
  // 用同一段建表代码验证不同条目的正名与别名碰撞，避免真实表恰好没有冲突而漏检。
  const mock = [{ name: "甲", aliases: ["乙"] }, { name: "乙", aliases: ["甲"] }];
  const start = code.indexOf("const firstHerbByName =");
  const end = code.indexOf("  const parenthetical =",start);
  assert.ok(start>0 && end>start);
  const both = jiti.evalModule("const data = { herbs: " + JSON.stringify(mock) + " };\n" +
    code.slice(start,end) + "}\nexport {firstHerbByName,firstHerbByNameOrAlias};",
    {filename:file.replace(".ts",".alias-probe.ts")});
  assert.equal(both.firstHerbByName.get("乙").name,"乙");
  assert.equal(both.firstHerbByNameOrAlias.get("乙").name,"甲");
});

await check("4.0b", "多味药共享一份查询，否定、主诉与字段引文之间没有跨次命中", async () => {
  const {usesForFinding, herbTreatsFinding} = await jiti.import("../src/lib/herb-application-indications.ts");
  const original = usesForFinding("头痛");
  const negative = usesForFinding("否认头痛");
  assert.ok(original("白芷").length);
  assert.deepEqual(negative("白芷"), []);
  for (const term of ["头痛","否认头痛","未问头痛","主诉：头痛","头 痛","眩晕","咳嗽三天","大便溏薄",""]) {
    const lookup = usesForFinding(term);
    for (const name of ["天麻","白芷","天麻","黄芪","细辛","不存在的药"]) {
      assert.deepEqual(lookup(name), herbTreatsFinding(name,term));
    }
  }
  assert.ok(original("白芷").length);
  assert.deepEqual(negative("白芷"), []);
});
await check("4.1", "药治不治这个表现、证候合不合：天麻治肝阳上亢之眩晕，用于肾精亏损不合；鸡血藤不治瘙痒；防风治风疹瘙痒；表里没有的药不判", () => {
  assert.equal(fit.herbIndicatedForFinding("天麻", "头晕", ctx("肾精亏损证、精亏、肾")).status, "pattern_mismatch");
  assert.equal(fit.herbIndicatedForFinding("天麻", "头晕", ctx("肝阳上亢证、阴虚、肝")).status, "indicated");
  assert.equal(fit.herbIndicatedForFinding("鸡血藤", "瘙痒", ctx("风热犯表证、风、热")).status, "not_indicated");
  assert.equal(fit.herbIndicatedForFinding("防风", "瘙痒", ctx("风热犯表证、风、热")).status, "indicated");
  assert.equal(fit.herbIndicatedForFinding("桑螵蛸", "夜尿频多", ctx("阴虚火旺证、阴虚、火热")).status, "pattern_mismatch");
  assert.equal(fit.herbIndicatedForFinding("不存在的药", "头晕", ctx("气虚")).status, "unknown_herb");
});

await check("4.2", "证候相符：合称病性拆开比（气血两虚含血虚）；风寒用法不用于风热；泛称的「实」不作要求；用法没写证候算相符", () => {
  assert.equal(fit.usePatternFitsCase("血虚", ctx("气血两虚证")), true);
  assert.equal(fit.usePatternFitsCase("血虚", ctx("风热犯表证、风、热")), false);
  assert.equal(fit.usePatternFitsCase("外感风寒", ctx("风热犯表证、风、热")), false);
  assert.equal(fit.usePatternFitsCase("外感风寒", ctx("风寒束表证、风、寒")), true);
  assert.equal(fit.usePatternFitsCase("实热", ctx("胃热炽盛证、热、胃")), true);
  assert.equal(fit.usePatternFitsCase(null, ctx("任何证")), true);
  assert.equal(fit.usePatternFitsCase("肝阳上亢", ctx("心脾两虚证、气虚、血虚、心、脾")), false, "写了脏腑的用法要本例涉及该脏腑");
  assert.equal(fit.usePatternFitsCase("肝阳上亢", ctx("肝郁气滞证、气滞、肝")), false, "肝阳上亢要本例有阳亢，只同在肝不算");
  assert.equal(fit.usePatternFitsCase("肝阳上亢", ctx("肝阳上亢证、肝")), true);
  assert.equal(fit.usePatternFitsCase("脾虚", ctx("肺气虚证、气虚、肺")), false, "只写脏腑的用法（脾虚）不用于别的脏腑");
  assert.equal(fit.usePatternFitsCase("脾虚", ctx("脾气虚证、气虚、脾")), true);
});

await check("4.3", "候选清单：方中已有的（同一身份）、有毒的、没有药典用量的不列；常用药在前；只列证候相符的", () => {
  const list = fit.textbookModificationCandidates(["失眠", "头晕"], ctx("心脾两虚证、气虚、血虚、心、脾"), ["酸枣仁", "白芍", "当归"]);
  const herbs = list.flatMap((item) => item.herbs.map((herb) => herb.herb));
  assert.ok(herbs.length > 0);
  for (const banned of ["酸枣仁", "白芍", "朱砂", "天麻"]) assert.ok(!herbs.includes(banned), banned);
  for (const item of list) for (const herb of item.herbs) assert.ok(herb.quote.length > 0);
  const wide = fit.textbookModificationCandidates(["失眠"], ctx("心脾两虚证、气虚、血虚、心、脾"), ["酸枣仁"], 200).flatMap((item) => item.herbs.map((herb) => herb.herb));
  assert.ok(!wide.includes("酸枣仁"), "方中已有的不列（不靠条数上限挡）");
  assert.ok(fit.textbookModificationCandidates(["失眠"], ctx("心脾两虚证、气虚、血虚、心、脾"), [], 200).flatMap((item) => item.herbs.map((herb) => herb.herb)).includes("酸枣仁"), "对照：方中没有时列出");
});

const rx = () => `正文\n<!-- DIAGNOSIS_JSON_START -->\n${JSON.stringify({
  stage: "prescribe",
  overview: { tcmDiseaseName: "眩晕", primarySyndrome: "肾精不足证", secondarySyndromes: [] },
  therapy: { overallMethod: "滋养肝肾，益精填髓" },
  pathogenesis: { natureDifferentiation: { items: ["精亏"] }, locationDifferentiation: { items: ["肾"] } },
  formula: { candidates: [{ name: "左归丸加减", herbs: [["熟地黄", "君"], ["山药", "臣"], ["山茱萸", "臣"], ["枸杞子", "佐"], ["菟丝子", "佐"], ["牛膝", "使"]].map(([name, role]) => ({ name, role, dose: "10g", function: "补肾" })) }], modifications: [], patentAndWestern: [] },
  nonPharma: { precautions: [] },
})}\n<!-- DIAGNOSIS_JSON_END -->\n尾`;
const rxState = { ...types.normalizeCaseStateInput({ patient: { age: 58, sex: "女" }, chiefComplaint: "头晕半年", symptoms: { 现病史: "头晕半年，耳鸣，腰膝酸软，夜寐多梦，健忘。" }, tongue: "舌淡红，苔少", pulse: "脉沉细" }),
  clinicalFacts: { affirmedSymptoms: [{ term: "头晕", quote: "头晕半年" }, { term: "耳鸣", quote: "耳鸣" }, { term: "腰膝酸软", quote: "腰膝酸软" }, { term: "健忘", quote: "健忘" }] } };
const rxPrior = { stage: "diagnose", overview: { tcmDiseaseName: "眩晕", primarySyndrome: "肾精不足证", secondarySyndromes: [] }, therapy: { overallMethod: "滋养肝肾，益精填髓" }, pathogenesis: { chain: [{ nodeId: "P1", pathogenesis: "肾精不足，髓海失养" }] } };
const rxContext = { recordText: safety.clinicalGroundingText(rxState), prior: rxPrior, caseState: rxState };
const readRx = (value) => JSON.parse(value.slice(value.indexOf("<!-- DIAGNOSIS_JSON_START -->") + 29, value.indexOf("<!-- DIAGNOSIS_JSON_END -->")).trim());
const plan = { findings: [{ text: "耳鸣", coveredBy: "", kind: "accompany" }, { text: "夜寐多梦", coveredBy: "", kind: "accompany" }], keep: [], drop: [],
  rows: [{ purpose: "reinforce", trigger: "头晕", herbName: "天麻", dose: "10g", indication: "", reason: "平肝息风", symptomPathogenesis: "髓海不足" },
    { purpose: "uncovered", trigger: "夜寐多梦", herbName: "五味子", dose: "6g", indication: "", reason: "宁心安神", symptomPathogenesis: "心肾不交" }] };

await check("4.4", "写加减：提示词带候选清单与每行药的教材用法（证候：主治）；服务端不据字面比对删行；开关关时都不带", async () => {
  const saved = process.env.CDSS_M04_MODIFICATION_TEXTBOOK_GROUNDING;
  const run = async () => {
    const seen = [];
    const reviewed = [];
    const out = await authoring.authorModificationsInContent(rx(), rxContext, undefined, {
      author: async (_ns, _stage, messages, _options, parse) => { seen.push(messages); return parse(JSON.stringify(plan)); },
      review: async (_ns, messages) => { reviewed.push(messages); return { confirmed: true }; }, recheck: async () => false, cautions: async () => [],
    });
    return { seen, reviewed, rows: out ? readRx(out).formula.modifications : [] };
  };
  try {
    delete process.env.CDSS_M04_MODIFICATION_TEXTBOOK_GROUNDING;
    const on = await run();
    assert.match(on.seen[0][0].content, /candidates 是按《中药学》【应用】/u);
    const user = JSON.parse(on.seen[0][1].content);
    assert.ok(Array.isArray(user.candidates) && user.candidates.length > 0, "提示词带候选清单");
    const review = JSON.parse(on.reviewed.find((m) => JSON.parse(m[1].content).row.herb === "天麻")[1].content);
    assert.ok(review.row.uses.some((use) => use.startsWith("肝阳上亢")), JSON.stringify(review.row.uses));
    assert.match(on.reviewed[0][0].content, /row\.uses 是这味药/u);
    assert.ok(on.rows.some((row) => row.herbName === "天麻"), "服务端不按字面比对删行（复核说对就进）");
    process.env.CDSS_M04_MODIFICATION_TEXTBOOK_GROUNDING = "false";
    const off = await run();
    assert.doesNotMatch(off.seen[0][0].content, /candidates 是按/u);
    assert.equal(JSON.parse(off.seen[0][1].content).candidates, undefined);
    assert.equal(JSON.parse(off.reviewed[0][1].content).row.uses, undefined);
  } finally {
    if (saved === undefined) delete process.env.CDSS_M04_MODIFICATION_TEXTBOOK_GROUNDING; else process.env.CDSS_M04_MODIFICATION_TEXTBOOK_GROUNDING = saved;
  }
});

await check("4.5", "教材用法逐条按「证候：主治」写，表里没有的药为空", () => {
  const uses = fit.herbApplicationUsesText("白芍");
  assert.ok(uses.some((line) => /^肝阳上亢：.*眩晕/u.test(line)), JSON.stringify(uses));
  assert.ok(uses.some((line) => /^血虚：/u.test(line)), JSON.stringify(uses));
  assert.deepEqual(fit.herbApplicationUsesText("不存在的药"), []);
});

await check("6.1", "定稿依据的提示词不带服务端快照键（含病例编号与签名上下文），同一病历换编号不重写", () => {
  const messages = rationaleContext.finalRationaleMessages({ input: { conclusion: { disease: "感冒" } }, key: "SNAPSHOT-KEY-123" }, []);
  assert.ok(!messages.some((message) => String(message.content).includes("SNAPSHOT-KEY-123")));
  assert.ok(messages[1].content.includes("感冒"), "病例内容照常在");
});

await check("4.6", "写加减：主症在方中无药直接针对时也算可加的表现（甲方 10.26 补强主症算对、先例 9 有可加表现而一条不给算错）", () => {
  assert.match(authoring.AUTHOR_SYSTEM, /主诉里的某个主症，方中没有一味药直接针对它/u);
  assert.match(authoring.AUTHOR_SYSTEM, /purpose 写 uncovered，药优先从该表现的 candidates 里选/u);
});

console.log(`\n${cases} cases`);
