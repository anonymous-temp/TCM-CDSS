import assert from "node:assert/strict";
import { test } from "node:test";
import { createJiti } from "jiti";

const root = process.cwd();
const jiti = createJiti(import.meta.url, { alias: { "@": root + "/src", "server-only": root + "/node_modules/next/dist/compiled/server-only/empty.js" } });
const { compileM04JsonObjectContent } = await jiti.import("../src/lib/m04-proposal-compiler.ts");

// 首轮回放的最小临床字段。省去身份、签名、成药说明书和无关叙述。
const prior = {
  westernDiagnosis: { primary: { name: "头痛" }, differentials: [] },
  "stage": "diagnose",
  "overview": {
    "tcmDiseaseName": "头痛",
    "primarySyndrome": "血虚头痛",
    "primarySyndromeBasis": [
      "头痛反复发作1月",
      "劳累后加重",
      "神疲乏力",
      "心悸失眠",
      "舌淡苔薄白",
      "脉细弱"
    ],
    "recommendedFormulaDirection": "加味四物汤加减",
    "recommendedFormulaNames": [],
    "overallTherapy": "益气养血，升清止痛"
  },
  "pathogenesis": {
    "chain": [
      {
        "nodeId": "P1",
        "patientFact": "头痛反复发作1月",
        "pathogenesis": "产后气血亏虚，清窍脉络失养",
        "therapyDirection": "养血和络止痛"
      },
      {
        "nodeId": "P2",
        "patientFact": "神疲乏力",
        "pathogenesis": "脾气不足，清阳不升",
        "therapyDirection": "益气升清"
      },
      {
        "nodeId": "P3",
        "patientFact": "心悸失眠",
        "pathogenesis": "心血不足，心神失养",
        "therapyDirection": "养血宁心"
      }
    ]
  },
  "therapy": {
    "overallMethod": "益气养血，升清止痛",
    "subTherapies": []
  }
};
const herbs = [
  ["熟地黄", "12g", "君", "P1"],
  ["当归", "10g", "君", "P1"],
  ["白芍", "12g", "臣", "P1"],
  ["川芎", "8g", "臣", "P1"],
  ["黄芪", "20g", "臣", "P2"],
  ["党参", "12g", "臣", "P2"],
  ["白术", "10g", "佐", "P2"],
  ["酸枣仁", "12g", "佐", "P3"],
  ["龙眼肉", "10g", "佐", "P3"],
  ["蔓荆子", "10g", "佐", "P1"],
  ["菊花", "10g", "佐", "P1"],
  ["甘草", "6g", "使", "FORMULA_STRUCTURE"],
].map(([name, dose, role, targetRef]) => ({ name, dose, role, targetRef }));
const proposal = {
  nonPharma: { diet: "清淡饮食", lifestyle: "规律作息", emotion: "调畅情志", acupointCare: null },
  candidate: { name: "加味四物汤加减", herbs, decoction: { doseCount: "7剂", dosesPerDay: 1, administrationTimesPerDay: 2 } },
  modifications: [
    {"textbookEntry": "E1", "trigger": "神疲乏力", "targetRef": "P2", "symptomPathogenesis": "脾气不足，清阳不升", "actionType": "add", "herbName": "黄芪", "dose": "20g", "reason": "补气升清，助清阳上荣头目"},
    {"textbookEntry": "E1", "trigger": "神疲乏力", "targetRef": "P2", "symptomPathogenesis": "脾气不足，清阳不升", "actionType": "add", "herbName": "党参", "dose": "12g", "reason": "健脾益气以资生血之源"},
    {"textbookEntry": "E1", "trigger": "神疲乏力", "targetRef": "P2", "symptomPathogenesis": "脾气不足，清阳不升", "actionType": "add", "herbName": "白术", "dose": "10g", "reason": "健脾助运，助气血化生"},
    {"trigger": "心悸失眠", "targetRef": "P3", "symptomPathogenesis": "心血不足，心神失养", "actionType": "add", "herbName": "酸枣仁", "dose": "12g", "reason": "养心宁神，改善心悸失眠"},
  ],
};
const compile = (raw, signed = prior) => {
  const reasons = [];
  const result = compileM04JsonObjectContent(raw, signed, undefined, [], undefined, (reason) => reasons.push(reason));
  return { result, reasons };
};

test("已去药味的调整只退这一行，其余药味、剂量与同案无冲突对照一致", () => {
  const { result } = compile(JSON.stringify(proposal));
  const control = compile(JSON.stringify({ ...proposal, modifications: proposal.modifications.slice(0, 3) })).result.formula;
  const conflicts = (formula) => formula.modificationReview.droppedReasons.find((row) => row.code === "action_conflicts_with_candidate")?.count ?? 0;
  const actual = result?.formula;
  assert.deepEqual(actual && {
    herbs: actual.candidates[0].herbs.map(({ name, dose }) => [name, dose]),
    modifications: actual.modifications,
    conflicts: conflicts(actual),
  }, {
    herbs: control.candidates[0].herbs.filter((row) => row.name !== "酸枣仁").map(({ name, dose }) => [name, dose]),
    modifications: control.modifications.filter((row) => row.herbName !== "酸枣仁"),
    conflicts: conflicts(control) + 1,
  });
});

for (const [title, raw, signed, reason] of [
  ["修复轮外层对象未闭合", JSON.stringify({ candidate: proposal }).slice(0, -1), prior, "proposal_invalid_json"],
  ["数组外层", "[]", prior, "proposal_expected_object"],
  ["缺签名前序", "{}", null, "proposal_prior_missing"],
  ["前序阶段错误", "{}", { stage: "prescribe" }, "proposal_prior_stage"],
  ["空药味表", JSON.stringify({ ...proposal, candidate: { ...proposal.candidate, herbs: [] } }), prior, "too_small_candidate_herbs"],
]) {
  test(title, () => assert.deepEqual(compile(raw, signed), { result: undefined, reasons: [reason] }));
}
