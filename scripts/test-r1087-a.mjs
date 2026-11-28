import assert from "node:assert/strict";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, {
  alias: {
    "@": `${process.cwd()}/src`,
    "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js`,
  },
});
const { projectDeliveredReasoning } = await jiti.import("../src/lib/delivered-surface.ts");
const { buildM03ContextPackets } = await jiti.import("../src/lib/m03-context-packets.ts");
const { buildDiagnosePrompt } = await jiti.import("../src/lib/diagnosis-prompts.ts");
const { normalizeCaseStateInput } = await jiti.import("../src/lib/diagnosis-types.ts");
const { authorTcmDiseaseDifferentials, retainableDiseaseDifferentialRows } = await jiti.import("../src/lib/tcm-disease-differential-authoring.server.ts");
const { textbookDifferentialsForDisease } = await jiti.import("../src/lib/tcm-textbook-syndromes.ts");

const selection = process.argv[2];
const check = async (id, run) => {
  if (!selection || selection === id) await run();
};
const reasoning = (overview, pathogenesis = {}) => ({
  schemaVersion: "tcm-cdss-reasoning-v2",
  stage: "diagnose",
  overview: { primarySyndromeResolution: "resolved", ...overview },
  pathogenesis,
});
const row = (diseaseName, distinguishingPoints = "本例有局部疼痛", nextCheck = null) => ({
  diseaseName, distinguishingPoints, reason: "均有局部疼痛", typicalManifestation: "", nextCheck,
});

await check("E1", () => {
  const subject = reasoning({ tcmDiseaseName: "头痛", tcmDiseaseDifferentials: [
    row("真头痛", "本例疼痛反复发作多年，病历未记录反复呕吐，需问诊核实以鉴别", "观察是否骤然加重"),
    row("眩晕", "本例头部刺痛，病历未记录视物旋转，可排除眩晕"),
  ] });
  const result = projectDeliveredReasoning(subject, { recordText: "头部刺痛反复发作多年。" });
  assert.deepEqual(result.overview.tcmDiseaseDifferentials.map(r => [r.distinguishingPoints,r.nextCheck]), [
    ["本例疼痛反复发作多年", "观察是否骤然加重"],
    ["本例头部刺痛，未诉视物旋转", null],
  ]);
});

await check("E2", () => {
  const subject = reasoning({ tcmDiseaseName: "吐血", tcmDiseaseDifferentials: [
    row("虚脱", "病历未记录四肢逆冷、脉微欲绝，尚未至虚脱", "监测血压"),
  ] });
  const result = projectDeliveredReasoning(subject, { recordText: "呕血，血压偏低。" });
  assert.equal(result.overview.tcmDiseaseDifferentials.find(x => x.diseaseName === "虚脱").distinguishingPoints,
    "病历未记录四肢逆冷、脉微欲绝，尚未至虚脱");
});

await check("E7", () => {
  const subject = reasoning({ tcmDiseaseName: "腹痛", tcmDifferentials: [
    { syndrome: "湿热壅滞证", distinguishingPoints: "本例痛处固定，未诉二便调，舌紫暗", nextCheck: null },
  ] });
  const result = projectDeliveredReasoning(subject, { recordText: "痛处固定，大便成形，小便调，舌紫暗。" });
  assert.equal(result.overview.tcmDifferentials[0].distinguishingPoints, "本例痛处固定，舌紫暗");
});

await check("H1", () => {
  const pending = { item: "舌脉细辨未记录", reason: "虚损程度待定", affects: "辨虚实" };
  const known = { item: "气虚证成立", reason: "脉已见细弱", affects: "证候" };
  const relevant = { item: "腹部按诊", reason: "病历未记录，喜按与拒按区分虚实", affects: "决定补益或攻导" };
  const subject = reasoning({ tcmDiseaseName: "腹痛", primarySyndrome: "气虚证" }, { uncertainties: [pending, known, relevant] });
  const recordText = "腹痛反复。舌象：舌淡，苔薄白。脉象：脉细弱。";
  assert.deepEqual(projectDeliveredReasoning(subject, { recordText }).pathogenesis.uncertainties,
    [{ ...relevant, reason: "喜按与拒按区分虚实" }]);
});

await check("H2", () => {
  const subject = reasoning({ tcmDiseaseName: "咳嗽", primarySyndrome: "肺气虚证" }, {
    natureDifferentiation: { items: ["气虚"], rootDeficiency: ["气虚"], branchExcess: [], basis: "气短乏力；舌象：舌淡；脉象：脉弱" },
    chain: [{ nodeId: "P1", patientFact: "气短乏力", syndromeEvidence: "气短乏力；舌象：舌淡；脉象：脉弱", pathogenesis: "肺气亏虚", therapyDirection: "补肺益气" }],
  });
  const result = projectDeliveredReasoning(subject);
  assert.deepEqual([result.pathogenesis.natureDifferentiation.basis, result.pathogenesis.chain[0].syndromeEvidence],
    ["气短乏力；舌淡；脉弱", "气短乏力；舌淡；脉弱"]);
});

await check("H3", () => {
  const subject = reasoning({ tcmDiseaseName: "腹痛", primarySyndrome: "气虚证" }, {
    natureDifferentiation: { items: ["气虚"], rootDeficiency: ["气虚"], branchExcess: [],
      basis: "患者每日晨起后准备早餐时出现一阵腹部不适随后吃早饭并休息片刻身体逐渐放松，神疲乏力；舌象：舌淡" },
  });
  const recordText = subject.pathogenesis.natureDifferentiation.basis;
  assert.equal(projectDeliveredReasoning(subject, { recordText }).pathogenesis.natureDifferentiation.basis, "神疲乏力");
});

await check("H4", () => {
  const subject = reasoning({ tcmDiseaseName: "头痛", primarySyndrome: "血瘀证" }, {
    chain: [
      { nodeId: "P1", patientFact: "头部刺痛", syndromeEvidence: "痛处固定", pathogenesis: "瘀阻经络", therapyDirection: "活血化瘀" },
      { nodeId: "P2", patientFact: "舌紫暗，有瘀点", syndromeEvidence: "脉涩", pathogenesis: "瘀阻经络", therapyDirection: "活血化瘀" },
    ],
  });
  const result = projectDeliveredReasoning(subject);
  assert.deepEqual(result.pathogenesis.chain.map(x => [x.nodeId,x.syndromeEvidence]), [["P1","痛处固定；舌紫暗，有瘀点；脉涩"]]);
});

await check("E3", () => {
  const draws = textbookDifferentialsForDisease("淋证（热淋）", 50).map(item => item.name);
  assert.deepEqual(draws, ["癃闭", "血淋", "石淋"]);
});

await check("E4", () => {
  const candidates = retainableDiseaseDifferentialRows([row("时行感冒"), row("流行性感冒"), row("痫病"), row("痫证")], "感冒");
  assert.deepEqual(candidates.map(item => item.name), ["时行感冒", "痫病"]);
});

await check("E5", async () => {
  Object.assign(process.env, {
    AI_TEXT_PROVIDER: "openai-compatible",
    OPENAI_API_KEY: "test-key",
    OPENAI_BASE_URL: "https://api.deepseek.com",
    CONTROLLED_TERMINOLOGY_MODEL: "deepseek-flash",
    CDSS_SMALL_TASK_MEMO: "true",
    CDSS_TCM_DIFFERENTIAL_CROSS_CHECK: "true",
  });
  let generated = 0;
  let verified = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    generated += 1;
    return Response.json({ choices: [{ message: { content: JSON.stringify({
      differentials: [row("鹤膝风", "本例双膝酸痛重着"), row("骨痹", "本例以双膝重着酸痛为主")],
    }) } }] });
  };
  const input = {
    diseaseName: "痹证", syndrome: "湿痹", recordText: "双膝酸痛重着三月，小腿发紧。", need: 1, candidates: [],
    sharedFeatureConfirm: async ({ differential }) => {
      verified += 1;
      return differential === "鹤膝风" ? { confirmed: false, shared: "" } : { confirmed: true, shared: "双膝酸痛" };
    },
  };
  try {
    const first = await authorTcmDiseaseDifferentials(input);
    const second = await authorTcmDiseaseDifferentials(input);
    assert.deepEqual([generated, verified, first.map(x => x.diseaseName), second.map(x => x.diseaseName)],
      [1, 4, ["骨痹"], ["骨痹"]]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

await check("P1", () => {
  const packet = buildM03ContextPackets({ sharedPatientContext: "咳嗽三日", fullPrompt: "", evidenceContext: "", stageInstructions: "" });
  assert.match(packet.western, /诊断名和依据须表达同一确定程度/u);
});

await check("P2", () => {
  assert.match(buildDiagnosePrompt(normalizeCaseStateInput({ chiefComplaint: "咳嗽三日" })), /单靠未诉不能排除/u);
});

console.log("r1087-a ok");
