import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";
import { fileURLToPath } from "node:url";

const jiti = createJiti(import.meta.url, {
  alias: {
    "@": fileURLToPath(new URL("../src", import.meta.url)),
    "server-only": fileURLToPath(new URL("../node_modules/next/dist/compiled/server-only/empty.js", import.meta.url)),
  },
});
const surface = await jiti.import("../src/lib/delivered-surface.ts");
const analysis = await jiti.import("../src/lib/formula-analysis-review.ts");
const functions = await jiti.import("../src/lib/herb-function-display-source.ts");
const reviewer = await jiti.import("../src/lib/final-consistency-review.server.ts");
const boundary = await jiti.import("../src/lib/candidate-boundary-text.ts");

const herbs = (names) => names.map((name, i) => ({ name, dose: "6g", role: i < 2 ? "君" : "臣", function: "清热利湿" }));
const prescription = (overview, candidate) => ({
  schemaVersion: "tcm-cdss-reasoning-v2", stage: "prescribe", overview, therapy: { overallMethod: "清热利湿，通淋止痛" },
  formula: { candidates: [candidate], modifications: [] },
});

const eightCorrect = {
  tcmDiseaseName: "淋证（热淋）", primarySyndrome: "膀胱湿热证", recommendedFormulaNames: [],
  recommendedFormulaDirection: "按本例病机与治法自拟组方",
  deferredFormulaSelection: { direction: "八正散加减", names: ["八正散"], mode: "single", reason: "governed_syndrome_relation_unverified" },
};
const eightHerbs = herbs(["滑石粉", "木通", "萹蓄", "瞿麦", "车前子", "栀子", "甘草"]);
const unlabelled = (rows) => ({
  name: "自拟方", constructionType: "self_devised", formulaNames: [], baseFormulas: [],
  formulaSource: { source: "自拟方", confidence: "中", evidenceLevel: "model_inference" },
  formulaAnalysis: "本方为自拟方，参照八正散化裁。滑石粉、木通为君，滑石粉利尿通淋、清热解暑，木通清心除烦，滑石利尿通淋、清热，木通上清心火、下利湿热；瞿麦、萹蓄、车前子清热通淋，栀子清三焦湿热，甘草调和诸药。",
  herbs: rows, decoction: { method: "水煎两次" },
});
const only = (r) => surface.projectDeliveredReasoning(r).formula.candidates[0];

test("已留痕成方按教材君药与原方覆盖恢复交付名称、出处和增删", () => {
  const r = only(prescription(eightCorrect, unlabelled(eightHerbs)));
  assert.deepEqual([r.name, r.formulaSource.source, r.formulaAnalysis.split("。")[0]],
    ["八正散加减", "八正散：《太平惠民和剂局方》", "本方以八正散为基础，去大黄"]);
});

test("组成覆盖够而少一味教材君药时不恢复方名", () => {
  assert.equal(only(prescription(eightCorrect, unlabelled(eightHerbs.filter(h => h.name !== "木通").concat(herbs(["大黄"]))))).name, "自拟方");
});

test("粉末写法对齐后，紧邻的重复分述只保留一轮", () => {
  const short = "滑石粉、木通为君，滑石粉利尿通淋、清热解暑，木通清心除烦，滑石利尿通淋、清热，木通上清心火、下利湿热。";
  const aligned = analysis.withMentionsAlignedToTableNames(short, ["滑石粉", "木通"]).text;
  assert.equal(analysis.withoutRepeatedIndividualEffects(aligned), "滑石粉、木通为君，滑石粉利尿通淋、清热，木通上清心火、下利湿热。");
});

test("只有滑石写法时不补写第二段滑石粉", () => {
  const sentence = "滑石利尿通淋。";
  assert.equal(analysis.withEveryHerbExplained(sentence, [{ name: "滑石粉", function: "利水通淋" }]), sentence);
});

test("按原方正文核对未列的正药与清茶药引", () => {
  const names = ["薏苡仁", "当归", "川芎", "生姜", "桂枝", "羌活", "独活", "防风", "苍术", "甘草", "麻黄"];
  assert.equal(surface.candidateIsOriginalFormula("薏苡仁汤", herbs(names)), false);
  assert.equal(surface.omittedGuideHerbNote("川芎茶调散", []), "原方以清茶调服");
  assert.deepEqual(surface.originalFormulaDeliveryNotes("川芎茶调散", [], {}, "水煎；原方以清茶调服"), ["以茶叶为引"]);
  const c = { name: "薏苡仁汤", formulaSource: { source: "薏苡仁汤：《类证治裁》" }, herbs: herbs(names),
    formulaAnalysis: "本方用薏苡仁汤原方。薏苡仁利湿除痹。" };
  const r = only(prescription({}, c));
  assert.equal(r.formulaAnalysis.split("。")[0], "本方以薏苡仁汤为基础，去川乌");
  assert.doesNotMatch(r.formulaAnalysis, /本方用薏苡仁汤原方/u);
});

test("逐味提示已经覆盖的人群慎用旧句只显示一次", () => {
  const profiles = [{ herb: "附子", isToxic: true, toxicity: ["有毒"], populationRules: [
    { population: "心血管病", severity: "MEDIUM" }, { population: "老年人", severity: "MEDIUM" },
  ] }];
  const stored = "附子在老年人情况下须慎用，请医生核对后使用；附子在心血管病情况下须慎用，请医生核对后使用 附子（毒性：有毒；心血管病、老年人慎用）";
  assert.equal(boundary.migrateDeliveredHerbCautions(stored, profiles, { reproductive: false, ageYears: 71 }),
    "附子（毒性：有毒；心血管病、老年人慎用）");
});

test("本例功效保留独立写法，反向或未经方义支持的文字不采用", async () => {
  const candidate = {
    name: "自拟方", formulaAnalysis: "白芍养血敛阴以滋养胃阴。柴胡疏肝解郁。",
    herbs: [{ name: "白芍", function: "养血敛阴", role: "臣" }, { name: "柴胡", function: "疏肝解郁", role: "佐" }],
  };
  const r = prescription({}, candidate);
  const ask = async (_name, _stage, _messages, _opts, parse) =>
    parse(JSON.stringify({ rows: [{ name: "白芍", function: "养血敛阴" }, { name: "柴胡", function: "攻下通便" }] }));
  assert.deepEqual([...await reviewer.selectFinalHerbFunctions(r, {}, undefined, ask)], [["白芍", "养血敛阴"]]);
  assert.equal(functions.projectGroundedHerbFunctions(r).formula.candidates[0].herbs[0].function, "养血敛阴");
});

const types = await jiti.import("../src/lib/diagnosis-types.ts");
const gate = await jiti.import("../src/lib/delivery-final-content.server.ts");
const { deliveryGatePolicy } = await jiti.import("../src/lib/delivery-gate-policy.ts");
const stage = await jiti.import("../src/lib/diagnosis-stage-contract.ts");
const provenance = await jiti.import("../src/lib/tcm-formula-provenance.ts");
const { isKnownTcmHerbName } = await jiti.import("../src/lib/tcm-knowledge.ts");
const cautions = await jiti.import("../src/lib/herb-caution-check.server.ts");
const { STREAM_REPLACE_MARKER } = await jiti.import("../src/lib/diagnosis-stream-protocol.ts");
const signature = await jiti.import("../src/lib/reasoning-contract-signature.ts");
const wrap = (root) => gate.joinDeliveryContent({ stage: "prescribe", structured: root }, "reasoning");
const unwrap = (content) => gate.splitDeliveryContent(content, "prescribe").candidate.structured;

test("八正散展示名过 replace-marker 交付闸门，未锁之方不能写入 formulaNames", async () => {
  const overallPathogenesis = "湿热蕴结下焦，膀胱气化不利";
  const therapy = { overallPrinciple: "热者寒之", overallMethod: "清热利湿，通淋止痛" };
  const overview = { ...eightCorrect, formulaSelectionMode: "self_devised", overallPathogenesis, overallTherapy: therapy.overallMethod };
  const common = { overview, therapy, pathogenesis: { chain: [{ nodeId: "P1", pathogenesis: overallPathogenesis, therapyDirection: therapy.overallMethod }] } };
  const rows = eightHerbs.map((row, index) => ({
    ...row, dose: ["15g", "5g", "12g", "12g", "12g", "9g", "6g"][index],
    function: index < 5 ? "利尿通淋" : index === 5 ? "清热利湿" : "调和诸药",
    targetKind: "pathogenesis_node", targetRef: "P1", prescriptionRole: `${row.role}药：清热利湿通淋`, targetPathogenesis: overallPathogenesis,
    ...([0, 4].includes(index) ? { decoctionRequirement: "包煎" } : {}),
  }));
  const candidate = { ...unlabelled(rows), modificationStatus: "canonical", positioning: "首选", therapyMatch: therapy.overallMethod,
    decoction: { method: "每日1剂，滑石粉、车前子包煎，水煎两次，分2次服", doseCount: "5剂", course: "5日",
      dosesPerDay: 1, administrationTimesPerDay: 2, followUpNode: "5日后复诊" } };
  const input = { ...prescription(overview, candidate), ...common, westernDiagnosis: {}, nonPharma: null, lineageAdaptation: null };
  const prior = { ...input, stage: "diagnose", formula: null };
  const clinicalContext = "患者年龄：44岁\n患者性别：女\n尿频尿急，尿痛灼热，小便黄，舌红苔黄腻，脉滑数。";
  const projected = surface.projectDeliveredReasoning(input, { recordText: clinicalContext });
  const options = { isKnownHerbName: isKnownTcmHerbName, trustedWorkbenchEdit: false, auditedClinicalRisksAreAdvisory: false, clinicalContext, waiveTherapyCoverageAnnotated: true };
  const safetyIssue = (result) => stage.m04SafetyContractIssue(result, prior, options);
  const compilationIssue = (result) => provenance.formulaCompilationContractIssue(result, prior, false, true, undefined, clinicalContext);
  const issue = (result) => types.reasoningV2SchemaIssueCode(result) || safetyIssue(result) || compilationIssue(result);
  const accept = (value) => !issue(unwrap(value));
  const sign = (value) => signature.applyPrescribeContractSignature(value, {
    contractVersion: signature.PRESCRIBE_CONTRACT_SIGNATURE_VERSION, caseId: "synthetic-heat-strangury", encounterId: "test",
    clinicalInputHash: `sha256:${"a".repeat(64)}`, diagnoseContractHash: `sha256:${"b".repeat(64)}`,
  });
  const barrier = gate.createFinalDeliveryBarrier({
    stage: "prescribe", caseState: {}, priorM03: prior, signal: new AbortController().signal, deadline: () => Date.now() + 5000,
    policy: deliveryGatePolicy({ CDSS_DELIVERY_GATES: "enforce", CDSS_DELIVERY_INVARIANTS: "off" }),
    prepare: gate.prepareFinalDeliveryContent, render: (value) => value, accept, sign, fallback: () => "无候选页",
  });
  const replacement = STREAM_REPLACE_MARKER + wrap(projected);
  const oldKey = process.env.REASONING_CONTRACT_SIGNING_KEY;
  process.env.REASONING_CONTRACT_SIGNING_KEY = "synthetic-r1087-b-test-signing-key";
  let response;
  try { response = await barrier.run(replacement.slice(STREAM_REPLACE_MARKER.length)); }
  finally {
    if (oldKey === undefined) delete process.env.REASONING_CONTRACT_SIGNING_KEY;
    else process.env.REASONING_CONTRACT_SIGNING_KEY = oldKey;
  }
  const received = unwrap(response);
  assert.match(response, /"contractSignature": "[^"]+"/u);
  assert.deepEqual([received?.formula?.candidates[0]?.name, received?.formula?.candidates[0]?.identityDeclassified,
    ...received?.formula?.candidates[0]?.herbs.map((row) => row.dose) || []],
  ["八正散加减", true, ...rows.map((row) => row.dose)], issue(projected));
  const forged = structuredClone(projected);
  forged.formula.candidates[0].formulaNames = ["八正散"];
  assert.equal(safetyIssue(forged), "formula_direction_drift");
  assert.equal(compilationIssue(forged), "formula_direction_drift");
});

test("双厂核对明确教材忌用时只提示不删方内非君药，并留下原文与病历事实", async () => {
  const author = async (_name, _stage, messages, _options, parse) => {
    const targets = JSON.parse(messages[1].content).rows;
    const applies = targets.flatMap((row) => row.herbs.includes("当归") && row.condition === "大便溏泻"
      ? [{ id: row.id, quote: "平素大便溏薄", mention: "大便溏薄", plan: { action: "keep", observe: "腹痛便溏加重" } }] : []);
    const result = parse(JSON.stringify({ applies }));
    return [result, result];
  };
  const candidate = {
    ...unlabelled([{ name: "黄芪", role: "君" }, { name: "当归", role: "佐" }, { name: "白术", role: "臣" }, { name: "甘草", role: "使" }]),
    formulaAnalysis: "黄芪补气，当归养血，白术健脾，甘草调和诸药。",
  };
  const content = wrap(prescription({}, candidate));
  const hits = await cautions.checkHerbCautions(content, { recordText: "平素大便溏薄。" }, undefined, author);
  let afterRemoval;
  const after = unwrap(cautions.applyHerbCautionHits(content, hits, (updated) => {
    afterRemoval = unwrap(updated).formula.candidates[0].herbs.map((row) => row.name);
    return updated;
  })).formula.candidates[0];
  const dangguiReasons = (after.herbs.find((row) => row.name === "当归")?.verificationReasons || []).join("");
  assert.deepEqual([after.herbs.map((row) => row.name), /《中药学》当归【使用注意】.*大便溏薄.*用当归期间若该情况加重即停服/u.test(dangguiReasons), /去当归：/u.test(after.notApplicable || ""), after.formulaAnalysis, afterRemoval],
    [["黄芪", "当归", "白术", "甘草"], true, false, candidate.formulaAnalysis, undefined]);
});

test("已记录慎用人群的保留说明只用现有剂量和煎法", async () => {
  const candidate = {
    ...unlabelled([{ name: "附子", role: "君", dose: "6g", decoctionRequirement: "先煎", function: "补火助阳" }]),
    formulaAnalysis: "附子温补阳气。", notApplicable: "附子（毒性：有毒；老年人慎用）",
  };
  const content = wrap(prescription({}, candidate));
  const author = async (_name, _stage, messages, _options, parse) => {
    const targets = JSON.parse(messages[1].content).rows;
    const applies = targets.flatMap((row) => row.condition === "老年人"
      ? [{ id: row.id, quote: "患者年龄：70岁", mention: "70岁", plan: { action: "keep", observe: "口舌麻木" } }] : []);
    const result = parse(JSON.stringify({ applies }));
    return [result, result];
  };
  const hits = await cautions.checkHerbCautions(content, { recordText: "患者年龄：70岁\n患者性别：男。" }, undefined, author);
  const after = unwrap(cautions.applyHerbCautionHits(content, hits)).formula.candidates[0];
  assert.match(after.notApplicable, /本方取附子补火助阳之用，6g，先煎；出现或加重口舌麻木即停服。；附子（毒性：有毒；老年人慎用）|附子（毒性：有毒；老年人慎用）；本方取附子补火助阳之用，6g，先煎；出现或加重口舌麻木即停服。/u);
});
