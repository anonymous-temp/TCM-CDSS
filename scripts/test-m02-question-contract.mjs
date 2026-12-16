import assert from "node:assert/strict";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, {
  alias: {
    "@": `${process.cwd()}/src`,
    "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js`,
  },
});
const {
  basicInquiryFallback,
  buildCaseAwareQuestionFallback,
  enforceM02UnansweredAxes,
  ensureQuestionStructuredEnvelope,
  ensureSingleRoundQuestionContract,
  m02QuestionRationaleNeedsNeutralization,
  neutralizeM02PlanQuestionRationales,
  getM02MinimumInformationGain,
  parseM02Plan,
  parseM02PlanFromContent,
  withM02Completeness,
} = jiti("../src/lib/m02-question-contract.ts");
const { applyUserAnswer } = jiti("../src/lib/diagnosis-engine.ts");
const { reviewM02QuestionPlan } = jiti("../src/lib/m02-question-review.server.ts");

function block(index, question, options = ["存在该表现", "经询问未见该表现", "本次未取得该信息"]) {
  return [
    `**问题${index}：** ${question}`,
    "（追问理由：该信息可能改变当前临床判断。）",
    "补录字段：现病史",
    "可选项：",
    `A. ${options[0]}`,
    `B. ${options[1]}`,
    `C. ${options[2]}`,
  ].join("\n");
}

const novelCase = { chiefComplaint: "这阵子嘴里发黏，到了下午脑袋发沉" };
const rankedModelQuestions = [
  block(1, "口中黏腻和头重通常在进食后、空腹还是劳累后更明显？"),
  block(2, "同时是否有食欲变化、大便黏滞或口渴饮水变化？"),
  block(3, "本次是否取得舌脉？"),
].join("\n\n");
const ranked = ensureSingleRoundQuestionContract(rankedModelQuestions, buildCaseAwareQuestionFallback(novelCase), novelCase);
assert.equal((ranked.match(/\*\*问题\d+[：:]/g) || []).length, 2, "one round is capped at two questions");
assert.ok(ranked.indexOf("进食后、空腹") < ranked.indexOf("食欲变化"), "valid model information-gain order must be preserved");
assert.doesNotMatch(ranked, /本次是否取得舌脉/);

const oneHighValue = ensureSingleRoundQuestionContract(block(1, "目前最影响日常活动的具体表现是什么？"), buildCaseAwareQuestionFallback(novelCase), novelCase);
assert.equal((oneHighValue.match(/\*\*问题\d+[：:]/g) || []).length, 1, "a single valid model question must not be padded to two");

const duplicateModelQuestions = [
  block(1, "目前最影响日常活动的具体表现是什么？"),
  block(2, "目前最影响日常活动的具体表现是什么？"),
  block(3, "这些表现一天中什么时候最明显？"),
].join("\n\n");
const deduplicated = ensureSingleRoundQuestionContract(duplicateModelQuestions, buildCaseAwareQuestionFallback(novelCase), novelCase);
assert.equal((deduplicated.match(/\*\*问题\d+[：:]/g) || []).length, 2);
assert.equal((deduplicated.match(/最影响日常活动/g) || []).length, 1, "duplicate questions occupy only one slot");

const malformed = ensureSingleRoundQuestionContract("模型未输出可解析问题", buildCaseAwareQuestionFallback(novelCase), novelCase);
// 2026-10-13：没有教材辨证题、主诉类别也没有预置题时，服务端自有的题先问病历里没写到的基本问诊项（寒热→口渴→大便→汗），
// 四项都写了才退到「总体在加重、缓解还是反复波动」。此前一律是后者（合成集 190 例里 12 例），对辨证没有用。
assert.match(malformed, /怕冷还是怕热/, "病历未写寒热时，兜底题问寒热");
assert.equal((malformed.match(/\*\*问题\d+[：:]/g) || []).length, 1);
{
  assert.match(basicInquiryFallback("胃脘隐痛半年") || "", /怕冷还是怕热/);
  assert.match(basicInquiryFallback("平时怕冷，手脚凉。") || "", /口渴吗/, "寒热已写 → 问口渴");
  assert.match(basicInquiryFallback("平时怕冷，口不渴。") || "", /大便情况/, "寒热、口渴已写 → 问大便");
  assert.match(basicInquiryFallback("平时怕冷，口不渴，大便稀溏。") || "", /出汗情况/, "前三项已写 → 问汗");
  assert.equal(basicInquiryFallback("平时怕冷，口不渴，大便稀溏，容易出汗。"), undefined, "四项都写了就不再出基本问诊题");
  // 病历写在任何字段里都算已记录（甲方把病历放在 symptoms 的各个键下）。
  assert.doesNotMatch(
    buildCaseAwareQuestionFallback({ chiefComplaint: novelCase.chiefComplaint, symptoms: { personalHistory: "平素怕热，喜冷饮" } }),
    /怕冷还是怕热|口渴吗/,
  );
  // settled：模型判断「不需要再问」时，先问基本问诊项；模型输出不可用时（缺省）仍是主诉类别的安全兜底题。
  // 独立评审实测：心悸、咳嗽病例在模型无题可问时拿到的是「是否出现静息也喘、口唇发紫、咯血…」。
  const coughCase = { chiefComplaint: "咳嗽3天", symptoms: { presentHistory: "咳嗽，咳白痰，舌淡红苔薄白，脉浮。" }, tongue: "舌淡红苔薄白", pulse: "脉浮" };
  assert.match(buildCaseAwareQuestionFallback(coughCase, { settled: true }), /怕冷还是怕热/);
  assert.doesNotMatch(buildCaseAwareQuestionFallback(coughCase, { settled: true }), /口唇发紫|咯血/);
  assert.match(buildCaseAwareQuestionFallback(coughCase), /口唇发紫|咯血|静息/, "模型输出不可用时的兜底不变");
  // 有接地的急症线索时，两种情形第一题都是急症澄清题。
  const urgentCase = { ...coughCase, clinicalFacts: { redFlags: [{ category: "poisoning", status: "possible", urgency: "urgent", quote: "怀疑被下药" }] } };
  assert.match(buildCaseAwareQuestionFallback(urgentCase, { settled: true }), /接触或摄入的物质、时间和大致剂量/);
  // 旧口径开关：不要教材题时也不出基本问诊题（既有调用方的行为不变）。
  assert.match(buildCaseAwareQuestionFallback({ chiefComplaint: novelCase.chiefComplaint }, { textbookQuestion: false }), /目前主要不适总体在加重、缓解还是反复波动/);
  // 2026-10-17（甲方标准病历 9）：病历已写病情变化（时消时现、反复）时，病情变化题就是复述病历，改问开放题；题干不再嵌主诉原文（「2+天」）。
  const recurring = { chiefComplaint: "皮肤瘙痒伴风团2+天", symptoms: { presentHistory: "风团时消时现，服氯雷他定后好转，药效过后仍反复出现。" } };
  assert.match(buildCaseAwareQuestionFallback(recurring, { textbookQuestion: false }), /还有没有其他不适/);
  assert.doesNotMatch(buildCaseAwareQuestionFallback(recurring, { textbookQuestion: false }), /2\+天|总体在加重/);
}

// 2026-10-13「只认明确现症」：急症筛查题只为事实层判为 urgent 的线索而出；possible / clarify 不再出题
//（生产留存里 3 例普通感冒第一题都是卒中筛查题）。CDSS_REDFLAG_EXPLICIT_ONLY=false 回到旧口径。
const clarifyOnlyPoisoning = {
  chiefComplaint: "喝了别人递来的饮料后整个人不对劲，怀疑被下药",
  clinicalFacts: { redFlags: [{ category: "poisoning", status: "possible", urgency: "clarify", quote: "怀疑被下药" }] },
};
assert.doesNotMatch(buildCaseAwareQuestionFallback(clarifyOnlyPoisoning), /接触或摄入的物质、时间和大致剂量/, "possible+clarify 不再出急症筛查题");
process.env.CDSS_REDFLAG_EXPLICIT_ONLY = "false";
assert.match(buildCaseAwareQuestionFallback(clarifyOnlyPoisoning), /接触或摄入的物质、时间和大致剂量/, "旧口径下 possible+clarify 仍出题");
delete process.env.CDSS_REDFLAG_EXPLICIT_ONLY;
const possiblePoisoning = {
  chiefComplaint: "喝了别人递来的饮料后整个人不对劲，怀疑被下药",
  clinicalFacts: { redFlags: [{ category: "poisoning", status: "possible", urgency: "urgent", quote: "怀疑被下药" }] },
};
const poisoningFallback = buildCaseAwareQuestionFallback(possiblePoisoning);
assert.match(poisoningFallback, /接触或摄入的物质、时间和大致剂量/);
assert.match(poisoningFallback, /请补充具体表现/);
const riskRestored = ensureSingleRoundQuestionContract(block(1, "这些不适什么时候开始？"), poisoningFallback, possiblePoisoning);
assert.match(riskRestored.split("\n\n")[0], /接触或摄入的物质、时间和大致剂量/);
assert.equal((riskRestored.match(/\*\*问题\d+[：:]/g) || []).length, 2);

const providerAlreadyAskedRisk = ensureSingleRoundQuestionContract(
  block(1, "请核实可能接触或摄入的物质、时间和大致剂量；目前是否有意识、呼吸或抽搐异常？"),
  poisoningFallback,
  possiblePoisoning,
);
assert.equal((providerAlreadyAskedRisk.match(/\*\*问题\d+[：:]/g) || []).length, 1, "a grounded safety question must not be duplicated");

const compoundPositive = ensureSingleRoundQuestionContract(
  block(1, "是否有呕血、黑便或吞咽困难？", ["存在呕血、黑便或吞咽困难中的一项", "经询问未见上述表现", "本次未取得该信息"]),
  buildCaseAwareQuestionFallback({ chiefComplaint: "胃不舒服" }),
  { chiefComplaint: "胃不舒服" },
);
assert.match(compoundPositive, /A\. .*请补充具体表现/, "grouped positives require an atomic doctor-entered detail");

const lowValueOnly = ensureSingleRoundQuestionContract(block(1, "请问患者喜欢什么颜色？"), buildCaseAwareQuestionFallback(novelCase), novelCase);
assert.doesNotMatch(lowValueOnly, /喜欢什么颜色/);
assert.match(lowValueOnly, /怕冷还是怕热/, "低价值题被换成服务端自有的基本问诊题");

const envelope = ensureQuestionStructuredEnvelope(oneHighValue);
assert.match(envelope, /DIAGNOSIS_JSON_START -->\n\{"m02Plan":[\s\S]*DIAGNOSIS_JSON_END/);
assert.doesNotMatch(envelope, /"completeness"/, "the contract layer never invents a completeness score; the route stamps the deterministic one");
assert.equal(parseM02PlanFromContent(envelope)?.questions.length, 1, "provider failure falls back to a typed one-question plan");

const typedPlan = {
  schemaVersion: "tcm-cdss-m02-plan-v1",
  decision: "ask",
  rationale: "仍有一个会改变首要鉴别的未决分支。",
  questions: [{
    id: "q1",
    question: "口中发黏在进食后是否明显加重？",
    reason: "与进食的时间关系会改变湿困与其他方向的权重。",
    targetField: "xianbingshi",
    decisionBranch: "differential",
    expectedDecisionImpact: "区分进食相关加重与无明显时间关系。",
    informationGain: 0.86,
    sourceEvidence: ["嘴里发黏"],
    options: [
      { id: "after-meal", label: "进食后加重", answer: "进食后口中黏腻明显加重", kind: "clinical_fact", recordValue: "进食后口中黏腻明显加重" },
      { id: "no-relation", label: "无明显关系", answer: "与进食无明显关系", kind: "clinical_fact", recordValue: "口中黏腻与进食无明显关系" },
      { id: "unknown", label: "本次未取得", answer: "本次未取得该信息", kind: "unknown" },
    ],
  }],
};
assert.equal(getM02MinimumInformationGain("0.2"), 0.6, "过低阈值回落默认值");
assert.equal(getM02MinimumInformationGain("0.6"), 0.6);
assert.equal(getM02MinimumInformationGain("0.9"), 0.9);
assert.equal(getM02MinimumInformationGain("0.95"), 0.6, "过高阈值回落默认值");

const lowGainPlan = structuredClone(typedPlan);
lowGainPlan.questions[0].informationGain = 0.59;
const lowGainParsed = parseM02Plan(lowGainPlan, "这阵子嘴里发黏，到了下午脑袋发沉");
assert.equal(lowGainParsed?.decision, "proceed", "全部低于阈值时不追问、不凑数");
assert.deepEqual(lowGainParsed?.questions, []);

const mixedGainPlan = structuredClone(typedPlan);
mixedGainPlan.questions.push({
  ...structuredClone(typedPlan.questions[0]),
  id: "q2",
  question: "目前是否出现进行性加重并影响进食？",
  informationGain: 0.92,
  sourceEvidence: [],
});
mixedGainPlan.questions[0].informationGain = 0.4;
const mixedGainParsed = parseM02Plan(mixedGainPlan, "这阵子嘴里发黏，到了下午脑袋发沉");
assert.equal(mixedGainParsed?.decision, "ask");
assert.deepEqual(mixedGainParsed?.questions.map((item) => item.id), ["q2"], "只保留超过阈值的高价值问题");
const typedContent = `${oneHighValue}\n\n<!-- DIAGNOSIS_JSON_START -->\n${JSON.stringify({ completeness: { level: "B" }, m02Plan: typedPlan })}\n<!-- DIAGNOSIS_JSON_END -->`;
const groundedTyped = ensureQuestionStructuredEnvelope(typedContent, "这阵子嘴里发黏，到了下午脑袋发沉");
assert.equal(parseM02PlanFromContent(groundedTyped)?.questions[0]?.targetField, "xianbingshi", "typed plan is the authoritative target-field contract");
const labeledEvidencePlan = structuredClone(typedPlan);
labeledEvidencePlan.questions[0].sourceEvidence = ["主诉：嘴里发黏"];
const normalizedLabeledEvidence = ensureQuestionStructuredEnvelope(
  JSON.stringify({ completeness: { level: "B" }, m02Plan: labeledEvidencePlan }),
  "这阵子嘴里发黏，到了下午脑袋发沉",
);
assert.deepEqual(
  parseM02PlanFromContent(normalizedLabeledEvidence)?.questions[0]?.sourceEvidence,
  ["嘴里发黏"],
  "a closed-set clinical field label is removed before the remaining evidence is verified verbatim",
);
const jsonOnlyTyped = ensureQuestionStructuredEnvelope(
  JSON.stringify({ completeness: { level: "B" }, m02Plan: typedPlan }),
  "这阵子嘴里发黏，到了下午脑袋发沉",
);
assert.equal(parseM02PlanFromContent(jsonOnlyTyped)?.questions[0]?.question, typedPlan.questions[0].question, "JSON-only provider output renders the same authoritative question");
assert.match(jsonOnlyTyped, /\*\*问题1：\*\* 口中发黏在进食后是否明显加重/);

// ── completeness：模型不再打分，对外信封里的 completeness 由服务端写入（2026-09-25）────────
// 旧契约把模型给的 completeness 当成信封必填项：缺了就整份计划作废、换兜底题。所以只删提示词里的
// 打分要求而不改契约，每一例都会落到兜底题——这两处必须一起改。
const SENTINEL_START = "<!-- DIAGNOSIS_JSON_START -->";
const SENTINEL_END = "<!-- DIAGNOSIS_JSON_END -->";
const envelopeJson = (content) => JSON.parse(content.slice(content.indexOf(SENTINEL_START) + SENTINEL_START.length, content.indexOf(SENTINEL_END)));
const visiblePart = (content) => content.slice(0, content.indexOf(SENTINEL_START));
const unscoredProviderPlan = ensureQuestionStructuredEnvelope(
  JSON.stringify({ m02Plan: typedPlan }),
  "这阵子嘴里发黏，到了下午脑袋发沉",
);
assert.equal(parseM02PlanFromContent(unscoredProviderPlan)?.questions[0]?.question, typedPlan.questions[0].question,
  "a provider plan without a completeness object is accepted, not replaced by the fallback");
assert.doesNotMatch(unscoredProviderPlan, /模型结构化追问计划不可用/);
const modelScoredPlan = ensureQuestionStructuredEnvelope(
  JSON.stringify({ completeness: { level: "C", redFlag: 0.9, infoGain: 0.9, managementImpact: 0.9, answerability: 0.9 }, m02Plan: typedPlan }),
  "这阵子嘴里发黏，到了下午脑袋发沉",
);
assert.deepEqual(Object.keys(envelopeJson(modelScoredPlan)), ["m02Plan"], "a model-authored completeness object is dropped, never passed through");
for (const [label, transformed] of [
  ["enforceM02UnansweredAxes", enforceM02UnansweredAxes(modelScoredPlan.replace('{"m02Plan"', '{"completeness":{"level":"C"},"m02Plan"'), "这阵子嘴里发黏，到了下午脑袋发沉")],
  ["neutralizeM02PlanQuestionRationales", neutralizeM02PlanQuestionRationales(modelScoredPlan.replace('{"m02Plan"', '{"completeness":{"level":"C"},"m02Plan"'), ["q1"])],
]) {
  assert.ok(parseM02PlanFromContent(transformed), `${label} still accepts the envelope`);
  assert.deepEqual(Object.keys(envelopeJson(transformed)), ["m02Plan"], `${label} does not carry a model completeness through`);
}
const operationalCompleteness = { redFlag: 0.53, infoGain: 0.5, managementImpact: 0.75, answerability: 0.5, level: "B" };
const stampedPlan = withM02Completeness(unscoredProviderPlan, operationalCompleteness);
assert.deepEqual(envelopeJson(stampedPlan), {
  completeness: { level: "B", redFlag: 0.53, infoGain: 0.5, managementImpact: 0.75, answerability: 0.5 },
  m02Plan: envelopeJson(unscoredProviderPlan).m02Plan,
}, "the stamped envelope carries exactly the deterministic completeness and the unchanged plan");
assert.deepEqual(Object.keys(envelopeJson(stampedPlan)), ["completeness", "m02Plan"], "field order matches the documented envelope");
assert.deepEqual(Object.keys(envelopeJson(stampedPlan).completeness), ["level", "redFlag", "infoGain", "managementImpact", "answerability"]);
assert.equal(visiblePart(stampedPlan), visiblePart(unscoredProviderPlan), "stamping never touches the visible Markdown");
assert.equal(withM02Completeness(stampedPlan, operationalCompleteness), stampedPlan, "stamping is idempotent");
assert.equal(envelopeJson(withM02Completeness(stampedPlan, { ...operationalCompleteness, level: "C", redFlag: 0.8, infoGain: 0.75, managementImpact: 1, answerability: 0.75 })).completeness.level, "C",
  "a re-stamp replaces the previous object instead of keeping a stale score");
assert.equal(withM02Completeness("没有结构化信封的文本", operationalCompleteness), "没有结构化信封的文本");

const genericDetailOnlyPlan = structuredClone(typedPlan);
genericDetailOnlyPlan.questions[0].options[1] = {
  id: "detail",
  label: "补充表现",
  answer: "请补充具体表现",
  kind: "clinical_fact",
  requiresDetail: true,
};
const genericDetailOnlyContent = ensureQuestionStructuredEnvelope(
  JSON.stringify({ completeness: { level: "B" }, m02Plan: genericDetailOnlyPlan }),
  "这阵子嘴里发黏，到了下午脑袋发沉",
);
assert.notEqual(
  parseM02PlanFromContent(genericDetailOnlyContent)?.questions[0]?.question,
  typedPlan.questions[0].question,
  "a generic detail-entry instruction is not accepted as one side of a clinical branch",
);
assert.doesNotMatch(genericDetailOnlyContent, /请补充具体表现/, "invalid JSON-only options are replaced by the bounded concrete fallback");

const genericVisibleOption = block(
  1,
  "口中发黏在进食后是否明显加重？",
  ["进食后口中发黏明显加重", "请补充实际异常", "本次未取得该信息"],
);
const genericVisibleRepaired = ensureQuestionStructuredEnvelope(genericVisibleOption, "口中发黏");
assert.doesNotMatch(genericVisibleRepaired, /请补充实际异常/, "legacy visible questions receive the same generic-option rejection");
assert.notEqual(parseM02PlanFromContent(genericVisibleRepaired)?.questions[0]?.question, "口中发黏在进食后是否明显加重？");

const usefulVisibleWithBrokenEnvelope = `${block(1, "腹痛是否在进食后明显加重？", ["进食后腹痛加重", "腹痛与进食无明显关系", "本次未取得该信息"])}\n\n<!-- DIAGNOSIS_JSON_START -->\n{broken`;
const preservedUsefulQuestion = ensureQuestionStructuredEnvelope(usefulVisibleWithBrokenEnvelope, "腹痛3天");
assert.match(preservedUsefulQuestion, /腹痛是否在进食后明显加重/, "malformed metadata must not silently replace a valid provider question with a generic fallback");
assert.equal(parseM02PlanFromContent(preservedUsefulQuestion)?.questions[0]?.question, "腹痛是否在进食后明显加重？");

const riskGuardedPlan = enforceM02UnansweredAxes(
  jsonOnlyTyped,
  "喝了别人递来的饮料后整个人不对劲，怀疑被下药",
  poisoningFallback,
  possiblePoisoning,
);
assert.match(parseM02PlanFromContent(riskGuardedPlan)?.questions[0]?.question || "", /接触或摄入的物质/, "grounded possible red flag is enforced in the structured plan, not only in visible text");
// M02 出题的模型复核 2026-09-25 删除（与出题同为 deepseek-flash，实验 E1 两臂无系统差异）。
// 收口只剩确定性一条，同步返回字符串；没有删除条件的计划原样保留。
const deterministicallyFinalized = reviewM02QuestionPlan(groundedTyped, "现病史：进食后口中黏腻明显加重。");
assert.equal(typeof deterministicallyFinalized, "string", "the M02 finalizer is synchronous and makes no model call");
assert.equal(deterministicallyFinalized, groundedTyped, "a plan with no deterministic removal or neutralization passes through byte-for-byte");

const constipationPlan = structuredClone(typedPlan);
const stoolCharacterQuestion = {
  ...constipationPlan.questions[0],
  id: "q1",
  question: "大便是干硬如羊粪，还是软条状？",
  reason: "大便性状会改变便秘的鉴别方向。",
  expectedDecisionImpact: "用于区分不同的便秘特征。",
  sourceEvidence: ["大便老解不出来"],
  options: [
    { id: "hard", label: "干硬如羊粪", answer: "大便干硬如羊粪", kind: "clinical_fact", recordValue: "大便干硬如羊粪" },
    { id: "soft", label: "软条状", answer: "大便软条状，不干硬", kind: "clinical_fact", recordValue: "大便软条状，不干硬" },
    { id: "unknown", label: "本次未取得", answer: "本次未取得该信息", kind: "unknown" },
  ],
};
const knownTrajectoryQuestion = {
  ...constipationPlan.questions[0],
  id: "q2",
  question: "与刚出现时相比，便秘目前总体在加重、缓解还是反复波动？",
  reason: "症状变化趋势可能改变鉴别方向。",
  expectedDecisionImpact: "根据病情趋势调整下一步评估。",
  sourceEvidence: ["最近三个月越来越明显"],
  options: [
    { id: "worse", label: "加重", answer: "近期明显加重", kind: "clinical_fact", recordValue: "近期明显加重" },
    { id: "stable", label: "稳定或缓解", answer: "目前总体稳定、反复波动或有所缓解", kind: "clinical_fact", recordValue: "目前总体稳定、反复波动或有所缓解" },
    { id: "unknown", label: "本次未取得", answer: "本次未取得该信息", kind: "unknown" },
  ],
};
const constipationContent = ensureQuestionStructuredEnvelope(
  JSON.stringify({
    completeness: { level: "B" },
    m02Plan: { ...constipationPlan, questions: [stoolCharacterQuestion, knownTrajectoryQuestion] },
  }),
  "大便老解不出来，四五天一次，肚子还胀。最近三个月越来越明显。",
);
const constipationGuarded = enforceM02UnansweredAxes(
  constipationContent,
  "大便老解不出来，四五天一次，肚子还胀。最近三个月越来越明显。",
);
assert.deepEqual(
  parseM02PlanFromContent(constipationGuarded)?.questions.map((question) => question.question),
  [stoolCharacterQuestion.question],
  "an explicit worsening trajectory suppresses only the repeated trajectory axis and preserves the unknown stool-character axis",
);

for (const source of [
  "这两周症状逐渐加重。",
  "与起初相比已经明显好转。",
  "近期总体稳定。",
  "症状一直时好时坏。",
]) {
  const fallbackOnly = enforceM02UnansweredAxes(
    // textbookQuestion:false 取到的是病情变化题本身（缺省时先出基本问诊题，见上）。
    ensureQuestionStructuredEnvelope(buildCaseAwareQuestionFallback({ chiefComplaint: "本次主要不适" }, { textbookQuestion: false }), source),
    source,
  );
  assert.equal(parseM02PlanFromContent(fallbackOnly)?.decision, "proceed", `known trajectory must not re-enter through the generic fallback: ${source}`);
}

const independentPositivePlan = structuredClone(typedPlan);
independentPositivePlan.questions[0] = {
  ...independentPositivePlan.questions[0],
  id: "q1",
  question: "除了反酸烧心，有没有胸痛、吞咽困难或咳嗽？",
  sourceEvidence: [],
  options: [
    { id: "a", label: "胸痛或吞咽困难", answer: "存在胸痛或吞咽困难", kind: "clinical_fact", recordValue: "存在胸痛或吞咽困难" },
    { id: "b", label: "咳嗽", answer: "存在咳嗽", kind: "clinical_fact", recordValue: "存在咳嗽" },
    { id: "unknown", label: "本次未取得", answer: "本次未取得该信息", kind: "unknown" },
  ],
};
const independentPositiveContent = ensureQuestionStructuredEnvelope(
  JSON.stringify({ completeness: { level: "B" }, m02Plan: independentPositivePlan }),
  "晚上平躺反酸烧心",
);
const independentPositiveReviewed = reviewM02QuestionPlan(
  independentPositiveContent,
  "晚上平躺反酸烧心",
);
assert.equal(parseM02PlanFromContent(independentPositiveReviewed)?.decision, "proceed", "two simultaneously possible positive findings cannot be rendered as a single-choice question");

const timePrefixedPositivePlan = structuredClone(typedPlan);
timePrefixedPositivePlan.questions[0] = {
  ...timePrefixedPositivePlan.questions[0],
  question: "近半年咳嗽加重以来，是否伴有发热？",
  sourceEvidence: [],
  options: [
    { id: "a", label: "曾发热", answer: "近半年咳嗽加重期间伴有发热", kind: "clinical_fact", recordValue: "近半年咳嗽加重期间伴有发热" },
    { id: "b", label: "反复发热", answer: "近半年咳嗽加重期间反复出现发热", kind: "clinical_fact", recordValue: "近半年咳嗽加重期间反复出现发热" },
    { id: "unknown", label: "本次未取得", answer: "本次未取得该信息", kind: "unknown" },
  ],
};
const timePrefixedPositiveContent = ensureQuestionStructuredEnvelope(
  JSON.stringify({ completeness: { level: "B" }, m02Plan: timePrefixedPositivePlan }),
  "抽烟多年，晨起咳白痰，近半年加重",
);
const timePrefixedPositiveReviewed = reviewM02QuestionPlan(
  timePrefixedPositiveContent,
  "抽烟多年，晨起咳白痰，近半年加重",
);
assert.equal(parseM02PlanFromContent(timePrefixedPositiveReviewed)?.decision, "proceed", "a yes/no question cannot expose two differently worded affirmative radio choices");

const unrelatedPregnancyPlan = structuredClone(typedPlan);
unrelatedPregnancyPlan.questions = [
  { ...unrelatedPregnancyPlan.questions[0], id: "q1", sourceEvidence: [] },
  {
    ...unrelatedPregnancyPlan.questions[0],
    id: "q2",
    question: "目前是否处于妊娠或备孕状态？",
    targetField: "tcmDetail",
    decisionBranch: "treatment_safety",
    sourceEvidence: [],
    options: [
      { id: "a", label: "已妊娠", answer: "目前已经妊娠", kind: "clinical_fact", recordValue: "目前已经妊娠" },
      { id: "b", label: "未妊娠或备孕", answer: "目前未妊娠且无备孕计划", kind: "clinical_fact", recordValue: "目前未妊娠且无备孕计划" },
      { id: "unknown", label: "本次未取得", answer: "本次未取得该信息", kind: "unknown" },
    ],
  },
];
const unrelatedPregnancyContent = ensureQuestionStructuredEnvelope(
  JSON.stringify({ completeness: { level: "B" }, m02Plan: unrelatedPregnancyPlan }),
  "早晨喷嚏一串串，清鼻涕不停",
);
const unrelatedPregnancyReviewed = reviewM02QuestionPlan(
  unrelatedPregnancyContent,
  "早晨喷嚏一串串，清鼻涕不停",
);
assert.deepEqual(
  parseM02PlanFromContent(unrelatedPregnancyReviewed)?.questions.map((question) => question.id),
  ["q1"],
  "an unrelated pregnancy/trying-to-conceive question cannot displace a chief-complaint axis in the single M02 round",
);

const dryCoughPlan = structuredClone(typedPlan);
dryCoughPlan.questions[0] = {
  ...dryCoughPlan.questions[0],
  id: "q1",
  question: "咳嗽时有没有痰？如果有，痰是什么颜色、质地？",
  sourceEvidence: [],
  options: [
    { id: "a", label: "干咳无痰", answer: "干咳无痰", kind: "clinical_fact", recordValue: "干咳无痰" },
    { id: "b", label: "有痰", answer: "请补充痰的颜色、质地", kind: "clinical_fact", requiresDetail: true },
    { id: "unknown", label: "本次未取得", answer: "本次未取得该信息", kind: "unknown" },
  ],
};
const dryCoughContent = ensureQuestionStructuredEnvelope(
  JSON.stringify({ completeness: { level: "B" }, m02Plan: dryCoughPlan }),
  "感冒好了还一直干咳，嗓子痒",
);
const dryCoughReviewed = reviewM02QuestionPlan(
  dryCoughContent,
  "感冒好了还一直干咳，嗓子痒",
);
assert.equal(parseM02PlanFromContent(dryCoughReviewed)?.decision, "proceed", "a sputum-presence question is removed when dry cough is already documented");
const dryCoughReviewedWithFallback = reviewM02QuestionPlan(
  dryCoughContent,
  "感冒好了还一直干咳，嗓子痒",
  // 2026-10-13：服务端自有的题优先是教材辨证题；这里钉的是主诉类别兜底（教材对不上时才用），显式关掉教材题。
  buildCaseAwareQuestionFallback({ chiefComplaint: "感冒好了还一直干咳，嗓子痒" }, { textbookQuestion: false }),
);
assert.equal(parseM02PlanFromContent(dryCoughReviewedWithFallback)?.decision, "ask", "route-level deterministic rejection retains one bounded M02 opportunity");
{
  // 缺省：教材里与本例最相近的两个证型，问能把它们分开的那条事实（舌脉缺失时问舌脉）；理由不点证名。
  const textbookFallback = buildCaseAwareQuestionFallback({ chiefComplaint: "咳嗽3天，咳痰色白" });
  assert.match(textbookFallback, /舌象更接近下面哪一种/, "舌脉缺失时服务端自有的题问舌象");
  assert.doesNotMatch(textbookFallback, /舌象、脉象/, "一题只问一件事：舌象与脉象分开问（2026-10-18 验收集 B）");
  assert.doesNotMatch(textbookFallback, /证(?:与|，|。)/, "追问理由不预设证名");
  assert.match(textbookFallback, /C\. 本次未取得该信息/);
}
assert.match(dryCoughReviewedWithFallback, /静息也喘|咯血|持续高热/, "a rejected respiratory question falls back to the server-owned respiratory safety axis");
// 2026-10-13：一轮只问一题——主诉类别兜底只留它的第一题（该类主诉的安全轴）。
assert.equal(parseM02PlanFromContent(dryCoughReviewedWithFallback)?.questions.length, 1, "a server-owned fallback delivers exactly one question");
assert.doesNotMatch(dryCoughReviewedWithFallback, /加重、缓解还是反复波动/, "complaint-aware continuity no longer collapses to one generic trajectory question");
assert.doesNotMatch(dryCoughReviewedWithFallback, /有没有痰|痰是什么颜色/, "the rejected known-answer axis cannot reappear in the continuity fallback");

const acuteAbdomenPlan = structuredClone(typedPlan);
acuteAbdomenPlan.questions = [
  {
    ...acuteAbdomenPlan.questions[0],
    id: "q1",
    question: "腹痛是否突然加重或剧烈，并伴反跳痛、腹部僵硬、持续呕吐或停止排气排便？",
    decisionBranch: "differential",
    sourceEvidence: [],
  },
  {
    ...acuteAbdomenPlan.questions[0],
    id: "q2",
    question: "肚子胀的时候，有没有一阵一阵的绞痛或者持续性的疼痛？",
    reason: "区分急腹症（如肠梗阻）与功能性便秘，影响是否需紧急转诊。",
    expectedDecisionImpact: "若为绞痛或持续疼痛，需考虑急腹症并紧急处理；若仅为胀满无痛，可继续按便秘诊疗。",
    decisionBranch: "triage",
    sourceEvidence: [],
  },
];
const acuteAbdomenContent = ensureQuestionStructuredEnvelope(
  JSON.stringify({ completeness: { level: "B" }, m02Plan: acuteAbdomenPlan }),
  "大便四五天一次，肚子还胀",
);
const possibleAcuteAbdomen = {
  chiefComplaint: "便秘伴腹胀",
  clinicalFacts: { redFlags: [{ category: "acute_abdomen", status: "positive", urgency: "urgent", quote: "肚子还胀" }] },
};
const acuteAbdomenRiskCanonicalized = enforceM02UnansweredAxes(
  acuteAbdomenContent,
  "大便四五天一次，肚子还胀",
  buildCaseAwareQuestionFallback(possibleAcuteAbdomen),
  possibleAcuteAbdomen,
);
assert.deepEqual(
  parseM02PlanFromContent(acuteAbdomenRiskCanonicalized)?.questions.map((question) => question.question),
  ["腹痛是否突然加重或剧烈，并伴反跳痛、腹部僵硬、持续呕吐或停止排气排便？"],
  "a grounded acute-abdomen axis replaces every provider wording on the same triage branch instead of occupying two slots",
);
assert.deepEqual(parseM02PlanFromContent(acuteAbdomenRiskCanonicalized)?.questions.map((question) => question.id), ["q1"], "risk replacement reindexes IDs deterministically");
const acuteAbdomenReviewed = reviewM02QuestionPlan(
  acuteAbdomenContent,
  "大便四五天一次，肚子还胀",
);
assert.deepEqual(
  parseM02PlanFromContent(acuteAbdomenReviewed)?.questions.map((question) => question.id),
  ["q1"],
  "a broad acute-abdomen triage question prevents a second abdominal-pain-character question from consuming the same round",
);

const leadingPlan = structuredClone(typedPlan);
leadingPlan.questions[0].reason = "盗汗程度直接影响阴虚火旺的严重性判断，重度盗汗需考虑紧急处理或更积极的滋阴降火治疗。";
leadingPlan.questions[0].expectedDecisionImpact = "据此选用知柏地黄丸或天王补心丹。";
leadingPlan.questions[0].decisionBranch = "syndrome";
const leadingContent = ensureQuestionStructuredEnvelope(
  JSON.stringify({ completeness: { level: "B" }, m02Plan: leadingPlan }),
  "这阵子嘴里发黏，到了下午脑袋发沉",
);
const leadingNeutralized = reviewM02QuestionPlan(
  leadingContent,
  "这阵子嘴里发黏，到了下午脑袋发沉",
);
assert.equal(parseM02PlanFromContent(leadingNeutralized)?.decision, "ask", "a useful question remains after its leading rationale is neutralized");
assert.match(parseM02PlanFromContent(leadingNeutralized)?.questions[0]?.reason || "", /未确认前不预设具体证型或治法/);
assert.doesNotMatch(leadingNeutralized, /阴虚火旺|知柏地黄丸|天王补心丹|滋阴降火|紧急处理/, "visible and structured surfaces both use the server-owned neutral rationale");

const vagueRationalePlan = structuredClone(typedPlan);
vagueRationalePlan.questions[0].question = "受伤后有无出现肉眼血尿或排尿异常？";
vagueRationalePlan.questions[0].reason = "用于了解泌尿系统情况。";
vagueRationalePlan.questions[0].expectedDecisionImpact = "明确是否存在泌尿系统受累。";
vagueRationalePlan.questions[0].sourceEvidence = [];
const vagueRationaleContent = ensureQuestionStructuredEnvelope(
  JSON.stringify({ completeness: { level: "B" }, m02Plan: vagueRationalePlan }),
  "搬重物后腰痛",
);
const vagueRationaleNeutralized = reviewM02QuestionPlan(
  vagueRationaleContent,
  "搬重物后腰痛",
);
assert.match(
  parseM02PlanFromContent(vagueRationaleNeutralized)?.questions[0]?.reason || "",
  /有助于区分不同可能原因并确定下一步检查方向/,
  "a non-empty but non-actionable rationale is replaced by the branch-specific clinician-facing explanation",
);
assert.doesNotMatch(vagueRationaleNeutralized, /用于了解泌尿系统情况/, "vague model prose cannot survive only because the field is non-empty");

const knownHeadacheQualityPlan = structuredClone(typedPlan);
knownHeadacheQualityPlan.questions[0] = {
  ...knownHeadacheQualityPlan.questions[0],
  question: "头痛是什么性质，是跳痛、胀痛还是紧箍样疼痛？",
  reason: "头痛性质有助于区分不同可能原因并确定下一步检查方向。",
  expectedDecisionImpact: "根据性质调整常见头痛的鉴别顺序。",
  sourceEvidence: ["像戴了个紧箍"],
  options: [
    { id: "pulsatile", label: "跳痛或搏动痛", answer: "头痛呈跳痛或搏动痛", kind: "clinical_fact", recordValue: "头痛呈跳痛或搏动痛" },
    { id: "pressure", label: "胀紧或紧箍样", answer: "头痛呈胀紧或紧箍样", kind: "clinical_fact", recordValue: "头痛呈胀紧或紧箍样" },
    { id: "unknown", label: "本次未取得", answer: "本次未取得该信息", kind: "unknown" },
  ],
};
const headacheSource = "下午脑袋像戴了个紧箍，脖子也酸；加班多的时候就来";
const headacheFallback = buildCaseAwareQuestionFallback({ chiefComplaint: "下午脑袋像戴了个紧箍，脖子也酸" });
const headachePriorityGuarded = enforceM02UnansweredAxes(
  ensureQuestionStructuredEnvelope(JSON.stringify({ completeness: { level: "B" }, m02Plan: knownHeadacheQualityPlan }), headacheSource),
  headacheSource,
  headacheFallback,
  { chiefComplaint: "下午脑袋像戴了个紧箍，脖子也酸" },
);
assert.deepEqual(
  parseM02PlanFromContent(headachePriorityGuarded)?.questions.map((question) => question.question),
  // 2026-10-13：一轮只问一题——服务端自有的题只留第一题（该类主诉的安全轴）。
  [
    "目前或本次头痛发作时，是否出现突发最剧烈头痛、发热伴颈强、说话不清或单侧肢体无力？",
  ],
  "a headache-quality question already answered by the chief complaint yields to the server-owned red-flag axis",
);

const episodicTemporalPlan = structuredClone(typedPlan);
episodicTemporalPlan.questions[0] = {
  ...episodicTemporalPlan.questions[0],
  question: "每次喘鸣发作时是否出现过晕厥、眼前发黑或跌倒？",
  reason: "晕厥可能改变处置优先级，需要核实当前状态。",
  expectedDecisionImpact: "用于评估目前是否需要优先急诊。",
  decisionBranch: "triage",
  sourceEvidence: [],
  options: [
    { id: "present", label: "发作时曾出现", answer: "发作时曾出现晕厥、眼前发黑或跌倒", kind: "clinical_fact", requiresDetail: true },
    { id: "absent", label: "发作时均未出现", answer: "发作时均未出现晕厥、眼前发黑或跌倒", kind: "clinical_fact", recordValue: "发作时均未出现晕厥、眼前发黑或跌倒" },
    { id: "unknown", label: "本次未取得", answer: "本次未取得该信息", kind: "unknown" },
  ],
};
assert.equal(
  m02QuestionRationaleNeedsNeutralization(episodicTemporalPlan.questions[0]),
  true,
  "an episodic question cannot be justified as checking the current symptom state",
);
const episodicTemporalContent = ensureQuestionStructuredEnvelope(
  JSON.stringify({ completeness: { level: "B" }, m02Plan: episodicTemporalPlan }),
  "反复喘鸣，活动后更明显",
);
const episodicTemporalNeutralized = reviewM02QuestionPlan(
  episodicTemporalContent,
  "反复喘鸣，活动后更明显",
);
const episodicTemporalQuestion = parseM02PlanFromContent(episodicTemporalNeutralized)?.questions[0];
assert.equal(episodicTemporalQuestion?.question, episodicTemporalPlan.questions[0].question, "neutralization preserves the useful clinical question");
assert.match(episodicTemporalQuestion?.reason || "", /核实其是否发生及发生时的具体情况/);
assert.doesNotMatch(episodicTemporalQuestion?.reason || "", /核实当前状态/);
assert.equal(
  neutralizeM02PlanQuestionRationales(episodicTemporalNeutralized),
  episodicTemporalNeutralized,
  "the server-owned temporal rewrite is idempotent",
);

const tcmPrecommitPlan = structuredClone(typedPlan);
tcmPrecommitPlan.questions[0] = {
  ...tcmPrecommitPlan.questions[0],
  question: "发作时是否感觉心跳异常，比如心跳过快、过慢或不规律？",
  reason: "心悸是心系病证的核心症状，与主诉直接相关，影响证候分型和方药选择。",
  expectedDecisionImpact: "若伴心悸，提示心气不足或心血瘀阻；若不伴心悸，则更可能为痰饮凌心或肺气上逆。",
  decisionBranch: "syndrome",
  sourceEvidence: [],
};
assert.equal(
  m02QuestionRationaleNeedsNeutralization(tcmPrecommitPlan.questions[0]),
  true,
  "a useful question cannot pre-commit its unanswered branches to named TCM patterns or formula selection",
);
const tcmPrecommitContent = ensureQuestionStructuredEnvelope(
  JSON.stringify({ completeness: { level: "B" }, m02Plan: tcmPrecommitPlan }),
  "反复喘鸣，活动后更明显",
);
const tcmPrecommitNeutralized = neutralizeM02PlanQuestionRationales(tcmPrecommitContent);
assert.match(parseM02PlanFromContent(tcmPrecommitNeutralized)?.questions[0]?.reason || "", /未确认前不预设具体证型或治法/);
assert.doesNotMatch(tcmPrecommitNeutralized, /心系病证|心气不足|心血瘀阻|痰饮凌心|肺气上逆|方药选择/);
const oneClinicalOption = structuredClone(typedPlan);
oneClinicalOption.questions[0].options = oneClinicalOption.questions[0].options.slice(1);
const invalidOptionEnvelope = ensureQuestionStructuredEnvelope(`${oneHighValue}\n\n<!-- DIAGNOSIS_JSON_START -->\n${JSON.stringify({ completeness: { level: "B" }, m02Plan: oneClinicalOption })}\n<!-- DIAGNOSIS_JSON_END -->`);
assert.notEqual(parseM02PlanFromContent(invalidOptionEnvelope)?.questions[0]?.question, typedPlan.questions[0].question, "a single clinical branch plus unknown is not a valid single-choice plan");
const ungroundedTyped = ensureQuestionStructuredEnvelope(typedContent, "完全不同的病历文本");
assert.notEqual(parseM02PlanFromContent(ungroundedTyped)?.questions[0]?.question, typedPlan.questions[0].question, "fabricated source evidence rejects the provider plan and uses a bounded fallback");
// 2026-10-17：依据逐条隔离。多写一条（5 条）或其中一条不逐字（「头痛呈隐痛」对病历「头痛，呈隐痛」），只丢那条、留下的最多 4 条，题照出；
// 此前整题作废，甲方 10 例 × 3 里 9 次退到主诉类别兜底题。
const evidenceSource = "嘴里发黏，口淡，头痛，呈隐痛，纳差，便溏，舌淡苔白腻，脉濡";
const extraEvidencePlan = structuredClone(typedPlan);
extraEvidencePlan.questions[0].sourceEvidence = ["嘴里发黏", "头痛呈隐痛", "纳差", "便溏", "舌淡苔白腻", "脉濡"];
const extraEvidence = parseM02PlanFromContent(ensureQuestionStructuredEnvelope(JSON.stringify({ m02Plan: extraEvidencePlan }), evidenceSource));
assert.equal(extraEvidence?.questions[0]?.question, typedPlan.questions[0].question, "one non-verbatim or one extra evidence entry no longer discards the question");
assert.deepEqual(extraEvidence?.questions[0]?.sourceEvidence, ["嘴里发黏", "纳差", "便溏", "舌淡苔白腻"]);
const explicitGenericFallback = ensureQuestionStructuredEnvelope("not-json", "入睡困难");
const diarrheaFallbackVariants = [
  "最近吃点东西就想跑厕所，稀稀的有半个月",
  "拉肚子两周，一天四次",
  "饭后大便稀，反复十天",
];
for (const chiefComplaint of diarrheaFallbackVariants) {
  // 钉的是主诉类别兜底本身的内容（教材对不上时才用），显式关掉教材辨证题；下发时一轮只留其中一题。
  const visibleFallback = buildCaseAwareQuestionFallback({ chiefComplaint }, { textbookQuestion: false });
  const structuredFallback = ensureQuestionStructuredEnvelope(visibleFallback, chiefComplaint);
  const plan = parseM02PlanFromContent(structuredFallback);
  assert.equal(plan?.decision, "ask");
  assert.equal(plan?.questions.length, 2, `${chiefComplaint} must retain two complaint-family fallback axes`);
  assert.match(structuredFallback, /血便|黑便/);
  assert.match(structuredFallback, /发热|夜间|尿量/);
  assert.match(structuredFallback, /旅行|可疑饮食|生水/);
  assert.doesNotMatch(structuredFallback, /与刚出现时相比.*加重/);
}
assert.match(explicitGenericFallback, /本轮追问已降级.*与当前主诉匹配的安全追问/, "a generic M02 fallback is explicit instead of silently replacing the provider plan");
const malformedDiarrheaEnvelope = ensureQuestionStructuredEnvelope(
  "{malformed provider json",
  diarrheaFallbackVariants[0],
  buildCaseAwareQuestionFallback({ chiefComplaint: diarrheaFallbackVariants[0] }),
);
assert.equal(parseM02PlanFromContent(malformedDiarrheaEnvelope)?.questions.length, 2, "route-level parse failure must activate the complaint-family fallback instead of recreating a generic trajectory question");
assert.match(malformedDiarrheaEnvelope, /血便|黑便/);
assert.match(malformedDiarrheaEnvelope, /旅行|可疑饮食|生水/);
assert.match(malformedDiarrheaEnvelope, /模型结构化追问计划不可用/);

const proseState = {
  patient: {},
  symptoms: {},
  conversation: [],
  allergyHistory: undefined,
  medicationHistory: undefined,
  tongue: undefined,
  pulse: undefined,
};
const proseAnswer = "问题1：存在呕血、黑便或吞咽困难中的一项，请补充具体表现。医生补充：只是吞咽时轻微不适，否认呕血和黑便。";
const proseUpdated = applyUserAnswer(proseState, proseAnswer);
assert.equal(proseUpdated.conversation.at(-1)?.content, proseAnswer);
assert.equal(proseUpdated.allergyHistory, undefined);
assert.equal(proseUpdated.medicationHistory, undefined);
assert.equal(proseUpdated.tongue, undefined);
assert.equal(proseUpdated.pulse, undefined);
assert.deepEqual(proseUpdated.symptoms, {}, "free-text group labels must not be promoted into trusted red-flag facts by keyword parsing");

// ── 路由：模型不再被要求打分；每个出口的 completeness 都是服务端确定性操作完整度 ─────────────
{
  Object.assign(process.env, {
    AI_TEXT_PROVIDER: "openai-compatible",
    OPENAI_API_KEY: "test-key",
    OPENAI_BASE_URL: "https://api.deepseek.com",
    OPENAI_MODEL: "deepseek-flash",
    PRIMARY_QUESTION_MODEL: "deepseek-flash",
    CDSS_CLINICAL_FACTS_BACKSTOP: "false",
  });
  const { POST: questionPost } = await jiti.import("../src/app/api/diagnosis/question/route.ts");
  const { deriveOperationalCompleteness } = await jiti.import("../src/lib/diagnosis-safety.ts");
  const { normalizeCaseStateInput } = await jiti.import("../src/lib/diagnosis-types.ts");
  const routeCase = {
    id: "m02-completeness-route", phase: "question", questionRounds: 0, maxQuestionRounds: 1,
    patient: { sex: "女", age: 46 }, chiefComplaint: "反复入睡困难3月余",
    symptoms: { presentHistory: "入睡困难，多梦易醒，心烦" }, tongue: "舌红少苔", pulse: "脉细数",
    vitals: {}, conversation: [],
    completeness: { level: "C", redFlag: 0.9, infoGain: 0.9, managementImpact: 0.9, answerability: 0.9 },
  };
  const expected = deriveOperationalCompleteness(normalizeCaseStateInput({ ...routeCase, customerId: "test-hospital" }));
  const expectedObject = { level: expected.level, redFlag: expected.redFlag, infoGain: expected.infoGain, managementImpact: expected.managementImpact, answerability: expected.answerability };
  assert.notEqual(expected.level, "C", "fixture: the deterministic level must differ from the model/client-claimed C");
  const routePlan = structuredClone(typedPlan);
  routePlan.questions[0] = {
    ...routePlan.questions[0],
    question: "入睡困难是否伴有夜间盗汗或手足心热？",
    reason: "盗汗或手足心热会改变首要鉴别方向。",
    targetField: "tcmDetail",
    expectedDecisionImpact: "区分伴与不伴时的下一步鉴别。",
    sourceEvidence: ["入睡困难"],
    options: [
      { id: "a", label: "伴有", answer: "伴夜间盗汗或手足心热", kind: "clinical_fact", requiresDetail: true },
      { id: "b", label: "不伴", answer: "无夜间盗汗及手足心热", kind: "clinical_fact", recordValue: "无夜间盗汗及手足心热" },
      { id: "unknown", label: "本次未取得", answer: "本次未取得该信息", kind: "unknown" },
    ],
  };
  let providerContent = "";
  let providerStatus = 200;
  let redundancyVerdict = { verdict: "not_answered", quotes: [], reason: "" };
  const upstreamBodies = [];
  const redundancyBodies = [];
  let singlePointVerdict = { verdict: "single", points: [] };
  const singlePointBodies = [];
  const consensusBodies = [];
  const savedFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    // 2026-10-17 起出题后有一次窄核对（m02-question-redundancy：模型题是不是复述病历），只问这一件事、必须逐字引病历；
    // 9/25 删掉的是同模型的通用复核，这里仍不许有别的非流式调用。
    if (!body.stream && /追问题与病历的重复核对器/.test(body.messages?.[0]?.content || "")) {
      redundancyBodies.push(body);
      return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: JSON.stringify(redundancyVerdict) }, finish_reason: "stop" }] }), {
        headers: { "Content-Type": "application/json" },
      });
    }
    // 2026-10-18 起还有一次并行的窄核对（题干是不是并问两件事），同样只判这一件事、必须逐字引题干。
    if (!body.stream && /追问题题干的核对器/.test(body.messages?.[0]?.content || "")) {
      singlePointBodies.push(body);
      return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: JSON.stringify(singlePointVerdict) }, finish_reason: "stop" }] }), {
        headers: { "Content-Type": "application/json" },
      });
    }
    // 2026-10-27 第二十六轮：出题并行发出第二份独立采样（同一提示词、温度 0.3、非流式），两份各走同一套核对后取共识。
    // 这里第二份交回与首轮相同的计划；别的非流式调用仍不许有。
    if (!body.stream && body.temperature === 0.3 && /m02Plan/.test(JSON.stringify(body.messages || []))) {
      consensusBodies.push(body);
      if (providerStatus !== 200) return new Response("upstream down", { status: providerStatus });
      return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: providerContent }, finish_reason: "stop" }] }), {
        headers: { "Content-Type": "application/json" },
      });
    }
    // 追问期间顺带为辨证预取检索类小任务（stage-prefetch），与出题并行、不参与出题；机器快时在响应返回前就发出，不计入出题调用。
    if (!body.stream && /口语化的症状描述改写|教材目录检索器|经方方证检索器|检索候选闭集重排器/.test(body.messages?.[0]?.content || "")) {
      return new Response("prefetch not stubbed", { status: 503 });
    }
    upstreamBodies.push(body);
    if (!body.stream) throw new Error("M02 makes no non-streamed (review) call");
    if (providerStatus !== 200) return new Response("upstream down", { status: providerStatus });
    return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: providerContent }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`, {
      headers: { "Content-Type": "text/event-stream" },
    });
  };
  const runRoute = async () => {
    const response = await questionPost(new Request("http://localhost/api/diagnosis/question", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-cdss-customer-id": "test-hospital" },
      body: JSON.stringify({ caseState: routeCase }),
    }));
    assert.equal(response.status, 200);
    const text = (await response.text()).split("\n").filter(Boolean)
      .map((line) => JSON.parse(line).content || "").filter((chunk) => chunk !== "[END]").join("");
    return text.slice(text.lastIndexOf(SENTINEL_START));
  };
  try {
    providerContent = JSON.stringify({ m02Plan: routePlan });
    const unscored = await runRoute();
    assert.deepEqual(envelopeJson(unscored).completeness, expectedObject, "success path: completeness is the deterministic operational completeness");
    assert.equal(envelopeJson(unscored).m02Plan.questions[0].question, routePlan.questions[0].question, "the unscored provider plan is delivered, not replaced by the fallback");
    assert.equal(upstreamBodies.length, 1, "one streamed generation call, no review call");
    assert.ok(consensusBodies.length <= 1, "at most one consensus sample of the same prompt");
    if (consensusBodies.length === 1) assert.deepEqual(consensusBodies[0].messages, upstreamBodies[0].messages, "the consensus sample uses the same system and user prompt as the streamed call");
    assert.ok(redundancyBodies.length <= 1, "at most one narrow redundancy check on the model-written question");
    assert.ok(singlePointBodies.length <= 1, "at most one narrow single-point check on the model-written question");
    assert.doesNotMatch(JSON.stringify(singlePointBodies), /多梦易醒/, "the single-point check sees only the question, not the record");
    const sentPrompt = upstreamBodies[0].messages.map((message) => message.content).join("\n");
    assert.doesNotMatch(sentPrompt, /completeness|"redFlag"|infoGain"|answerability|managementImpact|level 只能取/, "the M02 prompt no longer asks the model to score completeness");
    assert.match(sentPrompt, /"m02Plan":\{"decision":"ask","rationale"/, "the M02 prompt still carries the plan contract");

    // 诱导性理由会被确定性收口改写（finalOutputTransform 重渲染信封）——改写后的出口同样要带服务端值。
    const leadingRoutePlan = structuredClone(routePlan);
    leadingRoutePlan.questions[0].reason = "盗汗提示阴虚火旺，据此选用知柏地黄丸滋阴降火。";
    providerContent = JSON.stringify({ completeness: { level: "C", redFlag: 1, infoGain: 1, managementImpact: 1, answerability: 1 }, m02Plan: leadingRoutePlan });
    const finalized = await runRoute();
    assert.doesNotMatch(finalized, /阴虚火旺|知柏地黄丸/, "fixture: the deterministic finalizer rewrote this plan");
    assert.match(envelopeJson(finalized).m02Plan.questions[0].reason, /未确认前保持未知/);
    assert.deepEqual(envelopeJson(finalized).completeness, expectedObject, "a model-authored completeness never reaches the external envelope, including after the finalizer rewrites it");

    // 窄核对判「病历已写明」且引文逐字在病历里：模型题删掉，按「不需要再问」处理（本测试未开 proceed 开关，出服务端的基本问诊题）。
    // 每种判定用不同的题干：小任务结果按「病历+题+选项」缓存，同一道题第二次拿到的是第一次的判定。
    const repeatedPlan = structuredClone(routePlan);
    repeatedPlan.questions[0].question = "入睡困难时是否伴有心烦或夜间盗汗？";
    providerContent = JSON.stringify({ m02Plan: repeatedPlan });
    redundancyVerdict = { verdict: "partly", quotes: ["心烦"], reason: "心烦已写明" };
    const repeated = await runRoute();
    assert.notEqual(envelopeJson(repeated).m02Plan.questions[0]?.question, repeatedPlan.questions[0].question, "a question the record already answers is removed");
    // 引文不在病历里：不删（模型编的引文不作数）。
    const ungroundedPlan = structuredClone(routePlan);
    ungroundedPlan.questions[0].question = "入睡困难是否伴有夜间盗汗？";
    providerContent = JSON.stringify({ m02Plan: ungroundedPlan });
    redundancyVerdict = { verdict: "answered", quotes: ["夜间盗汗明显"], reason: "病历已写明" };
    const ungrounded = await runRoute();
    assert.equal(envelopeJson(ungrounded).m02Plan.questions[0].question, ungroundedPlan.questions[0].question, "an ungrounded redundancy verdict is ignored");
    redundancyVerdict = { verdict: "not_answered", quotes: [], reason: "" };

    // 题干并问两件事、两个问点都逐字在题干里：删掉，出服务端的单问点题。
    const compoundPlan = structuredClone(routePlan);
    compoundPlan.questions[0].question = "入睡困难时精神状态和胃口怎么样？";
    providerContent = JSON.stringify({ m02Plan: compoundPlan });
    singlePointVerdict = { verdict: "compound", points: ["精神状态", "胃口"] };
    const compound = await runRoute();
    assert.notEqual(envelopeJson(compound).m02Plan.questions[0]?.question, compoundPlan.questions[0].question, "a question asking two things is removed");
    // 反证：问点不在题干里（模型编的）或只给了一个，不删。
    const compoundUngroundedPlan = structuredClone(routePlan);
    compoundUngroundedPlan.questions[0].question = "入睡困难时胃口怎么样？";
    providerContent = JSON.stringify({ m02Plan: compoundUngroundedPlan });
    singlePointVerdict = { verdict: "compound", points: ["精神状态", "胃口"] };
    const compoundUngrounded = await runRoute();
    assert.equal(envelopeJson(compoundUngrounded).m02Plan.questions[0].question, compoundUngroundedPlan.questions[0].question, "an ungrounded compound verdict is ignored");
    singlePointVerdict = { verdict: "single", points: [] };

    providerStatus = 500;
    const upstreamFailure = await runRoute();
    assert.match(upstreamFailure, /m02Plan/);
    assert.deepEqual(envelopeJson(upstreamFailure).completeness, expectedObject, "stream-error fallback path is stamped too");

    providerStatus = 200;
    delete process.env.OPENAI_API_KEY;
    const unconfigured = await runRoute();
    assert.deepEqual(envelopeJson(unconfigured).completeness, expectedObject, "non-2xx fallback path is stamped too");
  } finally {
    globalThis.fetch = savedFetch;
  }
}

console.log(JSON.stringify({ cases: 40, failures: 0 }));
