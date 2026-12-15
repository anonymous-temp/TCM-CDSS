/**
 * 第一〇四轮（2026-12-15）——胸痛按病程与急性线索分层（NICE CG95 时间分层）。只用合成句，不读病历、不联网、不调模型。
 *
 * 1. 稳定病程（反复发作超过 72 小时、发作短暂或可缓解、无急性线索、无循环不稳）不报心血管红旗，改为门诊评估
 *    （pathway stable_chest_pain）：病程满 30 天两周内、不足 30 天 24 小时内；剂量照常给出（limited_dose，不是非剂量页）。
 * 2. 只降级本来会报的红旗：本来就不报的写法不新增评估项。
 * 3. 照旧报红旗：近期加重/频发/复发、当天发作、单次 20 分钟以上、静息发作、病程读不出、1 天病程、伴大汗、伴低血压、
 *    同句另有 3 天内的新症状。
 * 4. 「反复发作」不是「复发」：稳定判断里换掉这个子串，但「近2天复发」照旧算。
 * 5. 诱因写法「劳累后加重」「受凉后症状加重」不算近期加重；「近半个月加重」算（「情绪激动时胸闷加重」写在同一小句照旧算，见 habitualEmotionalWorsening）。
 * 6. 时限按句中最短病程：「阵发性胸闷胸痛6年，心慌心悸、面肢浮肿7天」→ 24 小时内。
 * 7. 复诊第一步写成「2周内到心内科或胸痛门诊…心电图」，并带「如胸痛加重、单次持续20分钟以上…请立即急诊」。
 * 8. 病程读法只有一份：western-record-course 的 courseSpans 就是 record-course-span 的那个函数。
 */
import assert from "node:assert/strict";
import path from "node:path";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";

delete process.env.CDSS_CLINICAL_FACTS_BACKSTOP;

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..");
const jiti = createJiti(import.meta.url, {
  fsCache: false,
  alias: {
    "@": path.join(repoRoot, "src"),
    "server-only": path.join(repoRoot, "node_modules/next/dist/compiled/server-only/empty.js"),
  },
});
const { normalizeCaseStateInput } = await jiti.import("../src/lib/diagnosis-types.ts");
const safety = await jiti.import("../src/lib/diagnosis-safety.ts");
const { derivePrescriptionPermission } = safety;
const westernCourse = await jiti.import("../src/lib/western-record-course.ts");
const courseSpan = await jiti.import("../src/lib/record-course-span.ts");
const windows = JSON.parse(readFileSync(path.join(repoRoot, "src/data/priority-evaluation-windows.source.json"), "utf8"));

let checks = 0;
function gated(cc, hpi = "", { age = 52, sex = "男" } = {}) {
  return safety.withSafetyGate(normalizeCaseStateInput({
    patient: { age, gender: sex, chiefComplaint: cc },
    hisRecord: { fields: { zhushu: cc, xianbingshi: hpi, sex, age: `${age}岁` } },
  }));
}
const cardiacFlags = (state) => state.safetyGate.redFlags.filter((flag) => /心血管|冠脉/u.test(flag));

function expectStable(label, cc, hpi, window) {
  const state = gated(cc, hpi);
  assert.deepEqual(cardiacFlags(state), [], `${label}: 不应报心血管红旗，实得 ${JSON.stringify(state.safetyGate.redFlags)}`);
  const target = safety.priorityEvaluationFollowupTarget(state);
  assert.equal(target?.pathway, "stable_chest_pain", `${label}: 应挂稳定性胸痛门诊评估，实得 ${JSON.stringify(target)}`);
  assert.equal(target?.window, window, `${label}: 时限应为 ${window}`);
  assert.ok(state.safetyGate.missingItemCodes.includes("priority_evaluation_required"), `${label}: 缺优先评估项`);
  const permission = derivePrescriptionPermission(state);
  assert.notEqual(permission.candidateMode, "non_dose_only", `${label}: 稳定病程不应收回剂量`);
  assert.notEqual(permission.formalAdoption, "blocked", `${label}: 稳定病程不应锁采纳`);
  checks += 1;
  return state;
}
function expectRed(label, cc, hpi = "") {
  const state = gated(cc, hpi);
  assert.ok(cardiacFlags(state).length > 0, `${label}: 应照旧报心血管红旗，实得 ${JSON.stringify(state.safetyGate.redFlags)}`);
  assert.notEqual(safety.priorityEvaluationFollowupTarget(state)?.pathway, "stable_chest_pain", `${label}: 红旗病例不应挂稳定性胸痛评估`);
  checks += 1;
}

// 1. 稳定病程 → 门诊评估
expectStable("1.1 主诉没写劳累的三月稳定劳力性胸痛", "胸部刺痛反复发作3月",
  "患者3月前起每于劳累或情绪激动时出现胸骨后刺痛，痛处固定不移，每次持续3-5分钟，休息后缓解，每周发作1-2次，伴胸闷、善太息。", "within_2w");
expectStable("1.2 半月、发作数秒至数分钟、活动后缓解", "胸前区疼痛伴不适半月", "患者半月前出现胸前区疼痛伴不适，每次发作持续数秒至数分钟，活动后可缓解。", "within_24h");
expectStable("1.3 线上本来就报的「3月劳累后胸痛、休息缓解、无加重」", "胸痛3月", "3月劳累后胸痛、休息缓解、无加重。", "within_2w");
expectStable("1.4 心前区闷痛2年、每次数分钟自行缓解", "心前区闷痛反复发作2年", "每次持续数分钟后自行缓解。", "within_2w");
expectStable("1.5 劳累后加重是诱因，不是近期加重", "胸痛反复发作3月，劳累后加重，休息后缓解", "", "within_2w");
expectStable("1.6 受凉后加重是诱因", "胸闷痛反复发作半年，受凉后症状加重，休息片刻缓解", "", "within_2w");
expectStable("1.7 病程只写在提及之前（3月前起…出现）", "胸骨后刺痛", "3月前起每于劳累后出现胸骨后刺痛，每次持续3-5分钟，休息后缓解。", "within_2w");
expectStable("1.9 只有压榨样性质、落在稳定病程里", "胸骨后压榨样疼痛3年", "胸骨后压榨样疼痛，休息后缓解，病情稳定。", "within_2w");
expectStable("1.8 提及的小句没有病程，沿用句首的起病时间", "胸部不适", "3月前起每于劳累后出现心悸，伴胸骨后刺痛，每次持续3-5分钟，休息后缓解。", "within_2w");
// 6. 时限按句中最短病程
expectStable("6.1 同句另有 7 天的新症状 → 24 小时内", "阵发性胸闷胸痛6年，心慌心悸、面肢浮肿7天", "", "within_24h");

// 2. 本来不报的写法不新增评估项
for (const [label, cc, hpi] of [
  ["2.1 稳定胸闷（10/14 S020 写法）", "半年来反复胸闷", "每次胸闷持续数分钟至十余分钟，可自行缓解，近期无加重。"],
  ["2.2 胸闷5年近1月加重（线上不报，本轮不改）", "胸闷5年，近1个月加重", ""],
  ["2.3 失眠主诉、否认胸痛", "失眠3月", "入睡困难，否认胸痛胸闷。"],
]) {
  const state = gated(cc, hpi);
  assert.deepEqual(cardiacFlags(state), [], `${label}: 不应报心血管红旗`);
  assert.notEqual(safety.priorityEvaluationFollowupTarget(state)?.pathway, "stable_chest_pain", `${label}: 不应新增稳定性胸痛评估`);
  checks += 1;
}

// 3. 照旧报红旗
expectRed("3.1 近半个月加重", "胸痛反复发作3月，近半个月加重");
expectRed("3.2 今晨再次发作持续40分钟", "胸痛反复发作3月", "患者3月前起劳累后胸痛，休息后缓解。今晨再次发作，持续40分钟。");
expectRed("3.3 每次持续半小时", "胸痛3月", "患者3月前起劳累后胸痛，每次持续半小时，休息后缓解。");
expectRed("3.4 休息时常有胸痛", "劳累后胸痛反复发作3月", "休息时常有胸痛。");
expectRed("3.5 1 天病程", "心悸伴心前区刺痛感1天", "患者1天前出现心悸，伴心前区刺痛感，症状可自行缓解。");
expectRed("3.6 病程读不出", "胸痛反复发作XXX天", "患者XXX天前出现胸痛。");
expectRed("3.7 伴大汗", "胸痛3月", "患者3月来劳累后胸骨后疼痛，伴大汗，休息后缓解。");
expectRed("3.8 伴低血压", "胸痛反复出现1年", "劳累后加重，伴有低血压、头晕。");
expectRed("3.9 近2天复发", "胸痛反复发作3年，近2天复发", "");
expectRed("3.10 同句另有 2 天的新症状", "阵发性胸痛3月，心慌、头晕2天", "");
expectRed("3.11 1 小时前突发胸骨后疼痛伴大汗", "突发胸骨后疼痛1小时", "患者1小时前突发胸骨后疼痛，伴大汗淋漓。");
expectRed("3.12 呈持续性", "胸痛5天", "患者5天前出现胸痛，呈持续性。");
expectRed("3.13 近1周发作频繁", "胸痛3月，加重1周", "患者3月来反复胸痛，近1周发作频繁。");
expectRed("3.14 单次约半小时（没写持续）", "胸痛3月", "每次发作约半小时，休息后缓解。");
expectRed("3.15 昨晚发作过（句中没写胸字）", "胸痛3月", "劳累后胸痛，休息后缓解。昨晚发作一次。");
expectRed("3.16 没有发作或缓解的框架（目前胸骨后疼痛）", "胸骨后疼痛3月", "患者3月前出现胸骨后疼痛，目前胸骨后疼痛，伴乏力。");

// 4. 判稳定时「反复发作」不是「复发」，但真复发照旧算（见 3.9）
assert.ok(safety.stableChestPainCourse("胸部刺痛反复发作3月。每次持续3分钟，休息后缓解。"), "4.1 「反复发作」被当成复发");
assert.equal(safety.stableChestPainCourse("胸部刺痛3月，近日复发。每次持续3分钟，休息后缓解。"), undefined, "4.2 「近日复发」应不稳定");
checks += 2;

// 7. 复诊第一步的写法
{
  const state = gated("胸部刺痛反复发作3月", "患者3月前起每于劳累时出现胸骨后刺痛，每次持续3-5分钟，休息后缓解。");
  const target = safety.priorityEvaluationFollowupTarget(state);
  const step = safety.priorityEvaluationFirstStep(target);
  assert.match(step, /2周内/u, `7.1 复诊第一步应写 2 周内：${step}`);
  assert.match(step, /心内科或胸痛门诊/u, `7.1 复诊第一步应写心内科或胸痛门诊：${step}`);
  assert.match(step, /心电图/u, `7.1 复诊第一步应写心电图：${step}`);
  const gateText = state.safetyGate.missingItems.join("；");
  assert.match(gateText, /需排除：冠心病心绞痛/u, `7.2 缺项文字应写需排除冠心病心绞痛：${gateText}`);
  assert.ok(windows.pathways.stable_chest_pain.afterStep.includes("立即急诊"), "7.3 路径应带加重即急诊的提示");
  checks += 3;
}

// 8. 病程读法只有一份
assert.equal(westernCourse.courseSpans, courseSpan.courseSpans, "8.1 western-record-course 应原样转出 record-course-span 的 courseSpans");
assert.deepEqual(courseSpan.courseSpans("胸痛2月余").map((span) => [span.lower, span.upperExclusive]), [[60, true]], "8.2 「2月余」读成 60 天、上界取不到");
checks += 2;

console.log(JSON.stringify({ suite: "r1104-chest-course", checks, failures: 0 }));
