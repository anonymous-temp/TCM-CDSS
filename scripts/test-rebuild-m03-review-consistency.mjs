// 只用合成稿。直接调用现有复核及合并函数，修订请求由本进程内的固定回复代替。
import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { fsCache: false, alias: {
  "@": process.cwd() + "/src",
  "server-only": process.cwd() + "/node_modules/next/dist/compiled/server-only/empty.js",
} });
const { normalizeCaseStateInput } = await jiti.import("../src/lib/diagnosis-types.ts");
const { buildM03V2TcmReviewContext, m03V2TcmFindings, reviewM03V2TcmHalf } =
  await jiti.import("../src/lib/m03-v2-review.server.ts");
const { textbookSectionDeliveryName } = await jiti.import("../src/lib/clinical-terminology.ts");
const { tcmDiseaseFieldHoldsWesternName } = await jiti.import("../src/lib/tcm-disease-differential-normalization.ts");
const { principleWithinClosedSet } = await jiti.import("../src/lib/m03-v2-knowledge.ts");

function context(fields = {}, affirmed = [{ term: "瘙痒", quote: "瘙痒三天" }]) {
  const state = normalizeCaseStateInput({
    id: "synthetic-review", patient: { age: 32, sex: "男" }, chiefComplaint: "瘙痒三天",
    symptoms: { presentHistory: "瘙痒三天，皮疹色红。" }, tongue: "舌红", pulse: "脉浮数", ...fields,
  });
  // 隔离测试只提供本判据要读的事实。合成引文仍要在临床原文里。
  const ctx = buildM03V2TcmReviewContext(state, state.symptoms.presentHistory);
  ctx.caseState = { ...state, clinicalFacts: { ...state.clinicalFacts, affirmedSymptoms: affirmed } };
  return ctx;
}
const complete = "瘙痒三天，皮疹色红，舌红，脉浮数，风热袭表，故属风热犯表证。";
const row = diseaseName => ({
  diseaseName, reason: "同见皮疹", distinguishingPoints: "本例皮疹色红，瘙痒三天。",
  typicalManifestation: "皮疹", nextCheck: null,
});
function draft({ principle = "热者寒之", method = "疏风清热", syndrome = "风热犯表证",
  secondary = [], rationale = complete, other = "瘾疹" } = {}) {
  return {
    overview: {
      tcmDiseaseName: "湿疮", primarySyndrome: syndrome, secondarySyndromes: secondary,
      primarySyndromeResolution: "resolved", primarySyndromeBasis: ["瘙痒三天", "皮疹色红"],
      tcmDiagnosticRationale: rationale, tcmDiseaseRationale: "皮疹色红，瘙痒三天，考虑湿疮。",
      tcmDiseaseDifferentials: [row("风疹"), row(other)],
      tcmDifferentials: [{ syndrome: "风寒束表证" }, { syndrome: "血虚风燥证" }],
    },
    therapy: { overallPrinciple: principle, overallMethod: method },
    pathogenesis: { chain: [{ patientFact: "瘙痒三天", syndromeEvidence: "皮疹色红" }] },
  };
}
const ctx = context();
const issues = (value, c = ctx) => m03V2TcmFindings(value, c).filter(item => item.blocking);
const coverage = (value, c) => issues(value, c).filter(item => item.code.startsWith("rationale_"));
const principleIssues = (value, c) => issues(value, c).filter(item => item.code === "principle_direction_conflict");
const names = (value, c) => issues(value, c).filter(item => item.code === "western_name_in_tcm_field");
const coverageCodes = (value, c) => coverage(value, c).map(item => item.code).sort();

test("已有阳性引文、舌象、脉象逐项核对，待核实和经脉用语不能充当依据", () => {
  for (const [rationale, code] of [
    [complete.replace("瘙痒三天，", ""), "rationale_chief_missing"],
    [complete.replace("舌红，", ""), "rationale_tongue_missing"],
    [complete.replace("脉浮数，", ""), "rationale_pulse_missing"],
    [complete.replace("脉浮数", "是否兼脉浮数尚待核实"), "rationale_pulse_missing"],
    [complete.replace("脉浮数", "经脉浮数"), "rationale_pulse_missing"],
  ]) {
    assert.deepEqual(coverage(draft({ rationale })).map(item => [item.code, item.targets]),
      [[code, ["overview.tcmDiagnosticRationale"]]], rationale);
  }
  assert.deepEqual(coverageCodes(draft()), []);
});

test("无原文、未取得、儿童指纹或不在主诉中的症状，不强行补入辨证依据", () => {
  const value = draft({ rationale: "风热袭表，故属风热犯表证。" });
  for (const [fields, facts] of [
    [{ tongue: "未查", pulse: "难配合" }, []],
    [{ tongue: "", pulse: "指纹紫滞" }, [{ term: "瘙痒", quote: "瘙痒五年" }]],
    [{ tongue: "", pulse: "脉率80次/分" }, [{ term: "皮疹", quote: "皮疹色红" }]],
  ]) assert.deepEqual(coverageCodes(value, context(fields, facts)), []);
  assert.deepEqual(coverageCodes(value, { ...ctx, caseState: undefined }), []);
  assert.deepEqual(coverageCodes(value, { ...ctx, recordText: "皮疹色红。" }), []);
  const denied = context({ chiefComplaint: "否认瘙痒", symptoms: { presentHistory: "否认瘙痒。" }, tongue: "", pulse: "" },
    [{ term: "瘙痒", quote: "否认瘙痒" }]);
  assert.deepEqual(coverageCodes(value, denied), []);
});

test("国标术语合法仍可能与证名或治法矛盾，只授权复核治则", () => {
  for (const principle of ["扶正祛邪", "虚则补之", "攻补兼施"]) {
    assert.ok(principleWithinClosedSet(principle));
    assert.deepEqual(principleIssues(draft({ principle })).map(item => item.targets), [["therapy.overallPrinciple"]]);
  }
  const deficiency = { syndrome: "心虚胆怯证", method: "镇惊定志，养心安神", principle: "虚则补之" };
  assert.equal(principleIssues(draft(deficiency)).length, 1);
  for (const candidate of [
    { ...deficiency, principle: "标本兼治" }, { ...deficiency, method: "养心安神，镇惊定志" },
    { principle: "扶正祛邪", secondary: ["脾气虚证"] },
    { syndrome: "肝郁脾虚证", principle: "攻补兼施" },
    { principle: "急则治标" }, { principle: "治病求本" }, { principle: "实则泻之" },
  ]) assert.deepEqual(principleIssues(draft(candidate)), [], JSON.stringify(candidate));
});

test("教材指定交付名的西医写法按原行修订，不能把 ICD 同名的教材或国标病名一概改掉", () => {
  for (const other of ["荨麻疹", "带状疱疹", "偏头痛"]) {
    assert.equal(tcmDiseaseFieldHoldsWesternName(other), false);
    assert.notEqual(textbookSectionDeliveryName(other), other);
    for (const written of [other, other + "（待排）"]) {
      const value = draft({ other: written });
      assert.deepEqual(names(value).map(item => item.targets), [["overview.tcmDiseaseDifferentials[1]"]]);
      value.overview.tcmDiseaseDifferentials.reverse();
      assert.deepEqual(names(value).map(item => item.targets), [["overview.tcmDiseaseDifferentials[0]"]]);
    }
  }
  for (const other of ["头痛", "咳嗽", "痢疾", "霍乱", "瘾疹"]) {
    assert.deepEqual(names(draft({ other })), [], other);
  }
});

const combined = draft({ principle: "虚则补之", other: "荨麻疹", rationale: "皮疹色红，故属风热犯表证。" });
const success = {
  "overview.tcmDiseaseDifferentials[1]": row("瘾疹"),
  overview: { tcmDiagnosticRationale: complete, tcmDiseaseName: "不准改的本病", primarySyndrome: "不准改的证名" },
  therapy: { overallPrinciple: "热者寒之", overallMethod: "不准改的治法" },
  pathogenesis: { chain: [] },
};
async function run(value, patch, c = ctx) {
  const calls = [];
  const result = await reviewM03V2TcmHalf(JSON.stringify(value), c, {
    request: async messages => { calls.push(messages); return patch && JSON.stringify(patch); },
    check: content => ({ content, violations: [] }),
  });
  return { calls, result: JSON.parse(result) };
}
test("三类问题合用一次修订，忽略越权字段，无回复或改错行时保留原稿", async () => {
  const before = structuredClone(combined);
  const { calls, result } = await run(combined, success);
  assert.equal(calls.length, 1);
  const targets = calls[0].user.split("【可改字段】\n")[1].split("\n\n")[0].split("\n").sort();
  assert.deepEqual(targets, ["- overview.tcmDiagnosticRationale", "- overview.tcmDiseaseDifferentials[1]", "- therapy.overallPrinciple"]);
  assert.deepEqual(result, draft());
  assert.deepEqual(combined, before);
  for (const answer of [undefined, { ...success, "overview.tcmDiseaseDifferentials[0]": row("麻疹") }]) {
    const rejected = await run(combined, answer);
    assert.equal(rejected.calls.length, 1);
    assert.deepEqual(rejected.result, before);
  }
  assert.deepEqual(await run(draft(), success), { calls: [], result: draft() });
});

test("修订不能用新遗漏换掉旧遗漏，选中流派时维持既有核对范围", async () => {
  const partial = draft({ rationale: "皮疹色红，脉浮数，故属风热犯表证。" });
  const swapped = await run(partial, { overview: { tcmDiagnosticRationale: complete.replace("脉浮数，", "") } });
  assert.equal(swapped.calls.length, 1);
  assert.deepEqual(swapped.result, partial);
  const lineage = { ...ctx, lineageSelected: true };
  assert.deepEqual(await run(combined, success, lineage), { calls: [], result: combined });
  assert.equal(names(draft({ other: "急性胃肠炎" }), lineage).length, 1);
});
