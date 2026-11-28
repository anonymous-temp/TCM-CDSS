// 第六十五轮包 C。临床契约使用合成的签名形状，除配置目录外只走确定性路径。
import assert from "node:assert/strict";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { alias: {
  "@": process.cwd() + "/src",
  "server-only": process.cwd() + "/node_modules/next/dist/compiled/server-only/empty.js",
} });
const safety = await jiti.import("../src/lib/diagnosis-safety.ts");
const types = await jiti.import("../src/lib/diagnosis-types.ts");
const cards = await jiti.import("../src/lib/tcm-treatment-capabilities.server.ts");
const textbook = await jiti.import("../src/lib/tcm-nondrug-textbook-plan.server.ts");
const population = await jiti.import("../src/lib/population-matched-precautions.ts");
const conceptionPolicy = await jiti.import("../src/lib/conception-herb-policy.ts");

process.env.TCM_CLINIC_TREATMENT_CAPABILITIES = "acupuncture,auricular,tuina,cupping";
const plan = (projectCode, disease, syndrome, currentFacts, extra = {}) => textbook.textbookTreatmentPlan({
  projectCode, diseaseNames: [disease], westernNames: [], signedSyndromeText: syndrome, currentFacts, ...extra,
});
const diagnosis = (disease, syndrome, name) => ({
  stage: "diagnose", contractSignatureVersion: "tcm-cdss-m03-signature-v5", contractSignature: "hmac-sha256:" + "a".repeat(64),
  overview: { tcmDiseaseName: disease, primarySyndrome: syndrome, overallPathogenesis: syndrome },
  pathogenesis: { chain: [{ nodeId: "P1", pathogenesis: syndrome }] },
  therapy: { overallPrinciple: "", overallMethod: "" },
  westernDiagnosis: { primary: { name } },
});
const record = (patient, chiefComplaint, presentHistory = "") => types.normalizeCaseStateInput({
  chiefComplaint, patient, symptoms: { 现病史: presentHistory }, tongue: "舌淡", pulse: "脉细", conversation: [],
});
const stateWithRx = (state, dx) => ({
  ...state, reasoningDiagnose: dx,
  reasoningPrescribe: { ...dx, stage: "prescribe", formula: { candidates: [{
    decoction: { followUpAfterDoses: 7, followUpAfterDays: 7 }, herbs: [{ name: "白芍", dose: "6g" }],
  }] } },
});
const check = (id, callback) => {
  if (process.env.C_CHECK && process.env.C_CHECK !== id) return;
  callback();
  console.log("✓", id);
};

check("tuina_frequency", () => {
  assert.match(plan("tuina", "头痛", "气血亏虚证", "头痛半年").scheduleSuggestion, /每日1次/u);
});
check("excluded_diagnosis", () => {
  assert.deepEqual([
    cards.templateExcludesSignedDiagnosis("头部外伤先行急诊评估。", "头痛；头部外伤待查"),
    cards.templateExcludesSignedDiagnosis("先排除骨折及感染。", "踝骨骨折"),
    cards.templateExcludesSignedDiagnosis("先排除骨折及感染。", "急性踝关节扭伤"),
  ], [true, true, false]);
});
check("organ_back_shu", () => {
  const result = plan("acupuncture", "虚劳", "肝血虚证", "头晕眼花", { westernNames: ["贫血待查"] });
  assert.deepEqual(result.points.filter(({ name }) => /[肝心脾肾]俞/u.test(name)).map(({ name }) => name), ["肝俞"]);
});
check("organ_qi", () => {
  const result = plan("acupuncture", "月经先期", "肾气虚证", "经量多，色淡，腰膝酸软");
  assert.deepEqual(result.points.filter(({ role }) => role === "syndrome_refinement").map(({ name }) => name), ["肾俞", "太溪"]);
});
check("degree", () => {
  const points = (facts) => plan("acupuncture", "便秘", "气秘", facts).points.some(({ note }) => note?.includes("大便干结"));
  assert.deepEqual([points("排便困难，大便不甚干结，便而不爽"), points("排便困难，大便干结，便而不爽")], [false, true]);
});
check("cycle", () => {
  const state = stateWithRx(record({ sex: "女", age: 32 }, "月经周期提前半年"), diagnosis("月经先期", "肾气虚证", "异常子宫出血"));
  assert.match(safety.patientFacingFirstReview(state, false), /下次月经.*经净后复诊/u);
});
check("established", () => {
  const target = safety.priorityTargetWithEstablishedDiagnosis({ focus: "稳定性心绞痛/冠心病", window: "within_2w" }, { name: "稳定型心绞痛" });
  assert.match(safety.priorityEvaluationFirstStep(target), /^已考虑稳定型心绞痛，请在2周内到心内科/u);
});
check("pediatric_recheck", () => {
  const state = stateWithRx(record({ sex: "男", age: 8 }, "咽痛3天"), diagnosis("乳蛾", "肺胃热盛证", "急性化脓性扁桃体炎待查"));
  assert.match(safety.patientFacingFirstReview(state, false), /48小时内到儿科复诊/u);
});
check("population", () => {
  const line = "服药期间如出现牙龈出血、皮下瘀斑或者月经量明显增多，请及时告知医生。";
  assert.deepEqual(population.populationMatchedPrecautions([line], record({ sex: "女", age: 59 }, "头痛", "已绝经7年。")),
    ["服药期间如出现牙龈出血、皮下瘀斑，请及时告知医生。"]);
});
check("sprain", () => {
  const result = plan("acupuncture", "筋伤", "气滞血瘀证", "扭伤后右踝肿痛", { westernNames: ["急性外侧踝关节扭伤待查"] });
  assert.ok(result?.points.some(({ name }) => name === "丘墟"));
});
check("historical_inflammation", () => {
  const dx = diagnosis("厌食", "脾胃阴虚证", "厌食待查");
  const older = record({ sex: "女", age: 9 }, "食少3个月", "3个月前咽炎高热数日，已愈。现食少，无发热。");
  const acute = record({ sex: "女", age: 9 }, "今日高热", "食少，今日高热。");
  assert.deepEqual([Boolean(cards.tcmTreatmentProjectExclusionReason("tuina", dx, older)),
    Boolean(cards.tcmTreatmentProjectExclusionReason("tuina", dx, acute))], [false, true]);
});
check("preschool_cupping", () => {
  const dx = diagnosis("感冒", "风热感冒", "急性上呼吸道感染");
  const state = record({ sex: "男", age: 3 }, "发热流涕2天", "发热、流黄涕2日，未服药。");
  const results = cards.compileTcmTreatmentRecommendations(
    ["acupuncture", "cupping"].map((projectCode) => ({ projectCode, targetRef: "P1" })), dx, state);
  assert.deepEqual([results.some((card) => card.projectCode === "cupping"),
    results.some((card) => /刺络拔罐|走罐/u.test(card.techniqueBoundary || "")),
    Boolean(cards.tcmTreatmentProjectExclusionReason("bloodletting", dx, state))], [false, false, false]);
});
check("dysmenorrhea", () => {
  const dx = diagnosis("痛经", "寒凝血瘀证", "原发性痛经");
  const state = record({ sex: "女", age: 16 }, "经期小腹冷痛2年", "经量偏少，冷痛遇温缓解，经色暗，有血块。");
  const result = cards.compileTcmTreatmentRecommendations([{ projectCode: "acupuncture", targetRef: "P1" }], dx, state)
    .find((card) => card.projectCode === "acupuncture");
  assert.match(result?.suggestedSitesOrPoints.join("、") || "", /中极.*次髎|次髎.*中极/u);
});
check("bleed_review", () => {
  const dx = diagnosis("血证（吐血）", "胃热壅盛证", "上消化道出血");
  const state = stateWithRx(record({ sex: "男", age: 52 }, "呕血2次，黑便1次",
    "今晨呕吐暗红色血液2次，夹有食物残渣；解柏油样便1次。站起时眼前发黑。"), dx);
  state.vitals = { BP: "94/58", P: "114" };
  const followup = safety.buildDeterministicRiskFollowupPayload(state).markdown;
  assert.match(followup, /复诊评估重点[^\n]*再次呕血、黑便、头晕或心慌[^\n]*复查血红蛋白/u);
});
check("denies_sexual_activity", () => {
  const advice = (age, history) => {
    const s = record({ sex: "女", age }, "经期小腹痛", history);
    return [safety.medicationPopulationAudience(s), conceptionPolicy.chpPregnancyHerbTier(safety.clinicalGroundingText(s))];
  };
  const denial = "未婚，否认性生活史。";
  const [audience, tier] = advice(16, denial);
  const observed = [audience.reproductive, audience.pregnancy, audience.lactation, tier,
    advice(28, denial + "45天前顺产。")[0].lactation,
    advice(28, denial + "现已怀孕7周。")[0].pregnancy,
    advice(28, denial + "正在备孕。")[0].pregnancy,
    advice(16, "未婚。")[0].pregnancy];
  assert.deepEqual(observed, [true, false, false, "pregnancy_unknown", true, true, true, true]);
});
