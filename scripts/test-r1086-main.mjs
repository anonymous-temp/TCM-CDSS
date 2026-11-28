// 第六十四轮（2026-11-28）：接手 100 例交付稿后按类修进线上的规则。每条断言都有反证（~/runlogs/r1018/work/r1086/cp）。
import assert from "node:assert/strict";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { alias: { "@": process.cwd() + "/src" } });
const safety = await jiti.import("../src/lib/diagnosis-safety.ts");
const types = await jiti.import("../src/lib/diagnosis-types.ts");
const polarity = await jiti.import("../src/lib/clinical-polarity.ts");
const state = await jiti.import("../src/lib/clinical-state.ts");
const surface = await jiti.import("../src/lib/delivered-surface.ts");
const processing = await jiti.import("../src/lib/herb-processing-forms.ts");
const method = await jiti.import("../src/lib/treatment-method-display.ts");

let cases = 0;
async function check(id, title, body) {
  cases += 1;
  try { await body(); console.log(`✓ ${id} ${title}`); }
  catch (error) { process.exitCode = 1; console.log(`✗ ${id} ${title}\n  ${error.message}`); }
}
const record = (overrides = {}) => types.normalizeCaseStateInput({
  chiefComplaint: "胸闷1月", patient: { sex: "男", age: 62 },
  symptoms: { 现病史: "患者1月来劳累后胸闷，休息可缓解，纳可，二便调。", 既往史: "否认慢性病史", 过敏史: "否认药物过敏史" },
  tongue: "舌暗，苔白", pulse: "脉弦", vitals: { T: "36.5", P: "76", R: "18", BP: "128/78" }, conversation: [], ...overrides,
});
const followup = (value) => { const target = safety.priorityEvaluationFollowupTarget(value); return target ? safety.priorityEvaluationFirstStep(target, { doses: 7, days: 7 }) : ""; };

await check("1.1", "只用抗血小板药的不写复查凝血、INR；用抗凝药的照写", () => {
  const aspirin = followup(record({ symptoms: { 现病史: "患者1月来劳累后胸闷，休息可缓解。", 既往史: "冠心病支架术后2年，现口服阿司匹林肠溶片100mg每日1次、氯吡格雷75mg每日1次" } }));
  assert.match(aspirin, /抗凝或抗血小板药/u);
  assert.doesNotMatch(aspirin, /INR|凝血指标/u);
  assert.match(aspirin, /牙龈或鼻腔出血/u);
  const warfarin = followup(record({ symptoms: { 现病史: "患者1月来劳累后胸闷，休息可缓解。", 既往史: "心房颤动3年，现口服华法林2.5mg每日1次" } }));
  assert.match(warfarin, /复查凝血指标（服华法林者查INR）/u);
  const noac = followup(record({ symptoms: { 现病史: "患者1月来劳累后胸闷，休息可缓解。", 既往史: "心房颤动3年，现口服利伐沙班15mg每日1次" } }));
  assert.match(noac, /复查凝血指标/u);
});

await check("2.1", "「曾间断服…现已停服」是已停的药，不再提示补当前用药的剂量频次；真在间断服的照提", () => {
  const stopped = safety.evaluateSafetyGate(record({ chiefComplaint: "入睡困难3周", symptoms: { 现病史: "入睡困难3周。曾间断服“艾司唑仑片”1mg共3次，现已停服。", 既往史: "既往体健" } }));
  assert.ok(!stopped.missingItems.some((item) => item.includes("当前用药")), JSON.stringify(stopped.missingItems));
  const ongoing = safety.evaluateSafetyGate(record({ chiefComplaint: "入睡困难3周", symptoms: { 现病史: "入睡困难3周。近来仍间断服用艾司唑仑片，剂量不详。", 既往史: "既往体健" } }));
  assert.ok(ongoing.missingItems.some((item) => item.includes("当前用药")), JSON.stringify(ongoing.missingItems));
});

await check("3.1", "药名里的「口服溶液／口服液」是剂型，不在这里截断", () => {
  assert.deepEqual(polarity.recordedMedicationMentions("自服“复方甘草口服溶液”3天，咳嗽未减").names, ["复方甘草口服溶液"]);
  assert.deepEqual(polarity.recordedMedicationMentions("就诊前自服双黄连口服液2天").names, ["双黄连口服液"]);
  // 给药动词「口服」照旧截断其后的用法
  assert.deepEqual(polarity.recordedMedicationMentions("现服阿司匹林口服每日1次").names, ["阿司匹林"]);
  const gate = safety.evaluateSafetyGate(record({ chiefComplaint: "咳嗽5天", symptoms: { 现病史: "咳嗽5天。自服“复方甘草口服溶液”3天，咳嗽未减。", 既往史: "既往体健" } }));
  assert.ok(gate.missingItems.includes("已提及当前用药但缺少剂量/频次"), JSON.stringify(gate.missingItems));
});

await check("4.1", "三岁以内以指纹代脉：脉象栏写指纹即算已记录；空着或写「未诊」仍缺", () => {
  const infant = (pulse) => safety.evaluateSafetyGate(record({ chiefComplaint: "夜间啼哭半月", patient: { sex: "女", age: 0.67 }, symptoms: { 现病史: "患儿8月龄，夜间啼哭半月，体重8kg。未服药。", 既往史: "既往体健" }, tongue: "舌尖红，苔薄黄", pulse }));
  assert.ok(!infant("指纹紫滞").missingItems.includes("脉象"));
  assert.ok(infant("").missingItems.includes("脉象"));
  assert.ok(infant("指纹未查").missingItems.includes("脉象"));
});

await check("5.1", "病历写明目前无性生活：不再追问妊娠、备孕；没写的照问", () => {
  assert.equal(state.recordDeniesSexualActivity("产后月经未复潮，产后暂无性生活"), true);
  assert.equal(state.recordDeniesSexualActivity("未婚，否认性生活史"), true);
  assert.equal(state.recordDeniesSexualActivity("已婚，有性生活，未避孕"), false);
  assert.equal(state.recordDeniesSexualActivity("已婚，育1子"), false);
  const woman = (marital) => safety.evaluateSafetyGate(record({ chiefComplaint: "产后乳汁量少1月余", patient: { sex: "女", age: 28 }, symptoms: { 现病史: "45天前足月顺产，产后乳汁量少，目前仍在哺乳。未服药。", 既往史: "既往体健", 婚育史: marital } }));
  const quiet = woman("已婚，孕1产1，现为哺乳期，产后月经未复潮，产后暂无性生活");
  assert.ok(!quiet.missingItems.some((item) => /请确认.*(?:妊娠|备孕)/u.test(item)), JSON.stringify(quiet.missingItems));
  const asked = woman("已婚，孕1产1，现为哺乳期，产后月经未复潮");
  assert.ok(asked.missingItems.some((item) => /妊娠/u.test(item)), JSON.stringify(asked.missingItems));
});

await check("6.1", "玉屏风散《究原方》（录自《医方类聚》）的药引是大枣；《丹溪心法》同名方才是姜", () => {
  const herbs = ["黄芪", "白术", "防风"].map((name) => ({ name }));
  assert.equal(surface.omittedGuideHerbNote("玉屏风散", herbs, { book: "究原方" }), "原方以大枣为引，煎时可酌加");
  assert.equal(surface.omittedGuideHerbNote("玉屏风散", herbs, { book: "丹溪心法" }), "原方以生姜为引，煎时可酌加");
});

await check("6.2", "方后随症加味不是药引（若冬寒加生姜、吐多者加生姜）；原文注「不炙」的不记炙", async () => {
  const original = await jiti.import("../src/lib/formula-original-composition.ts");
  for (const [name, book, herbs] of [["三子养亲汤", "韩氏医通", ["紫苏子", "芥子", "莱菔子"]], ["理中丸", "伤寒论", ["人参", "干姜", "炙甘草", "白术"]],
    ["通脉四逆汤", "伤寒论", ["炙甘草", "附子", "干姜"]]]) {
    assert.equal(surface.omittedGuideHerbNote(name, herbs.map((herb) => ({ name: herb })), { book }) ?? "", "", name);
  }
  const sanAo = original.originalFormula("三拗汤", "太平惠民和剂局方");
  assert.ok(sanAo, "三拗汤《局方》应在原方表");
  assert.equal(sanAo.herbs.find((herb) => herb.herb === "甘草")?.preparation, undefined);
  // 对照：原文明写的药引照旧提示。
  assert.equal(surface.omittedGuideHerbNote("三拗汤", ["甘草", "麻黄", "苦杏仁"].map((name) => ({ name })), { book: "太平惠民和剂局方" }), "原方以生姜为引，煎时可酌加");
});

await check("7.1", "「大便时溏」也是便溏：健脾用白术交付土炒白术；大便正常的不动", () => {
  const purpose = "健脾益气";
  assert.equal(processing.processedHerbName("白术", { recordText: "乏力，纳少，大便时溏", purposeText: purpose }), "土炒白术");
  assert.equal(processing.processedHerbName("白术", { recordText: "乏力，纳少，二便调", purposeText: purpose }) ?? "白术", "白术");
  assert.equal(processing.processedHerbName("白术", { recordText: "乏力，纳少，大便不溏", purposeText: purpose }) ?? "白术", "白术");
});

await check("8.1", "六字教材治法不拆成说两遍的两项；别的项已承担第三个概念时取一个四字项", () => {
  assert.equal(method.treatmentMethodDisplay("清热凉血祛风", "内痔", "风伤肠络证").text, "清热凉血祛风");
  assert.equal(method.treatmentMethodDisplay("利湿清热解毒", "丹毒", "湿热毒蕴证").text, "利湿清热解毒");
  assert.equal(method.treatmentMethodDisplay("清暑祛湿解表，化湿和中", "感冒", "暑湿伤表证").text, "清暑解表，化湿和中");
  for (const text of ["清热凉血祛风", "健脾温阳利水", "清暑祛湿解表，化湿和中"]) {
    const items = method.treatmentMethodDisplay(text, "内痔", "风伤肠络证").text.split("，");
    const halves = items.filter((item) => item.length === 4).flatMap((item) => [item.slice(0, 2), item.slice(2)]);
    assert.equal(new Set(halves).size, halves.length, items.join("，"));
  }
});

await check("9.1", "正常所见不被改成「未诉二便调」；没记录的阴性照旧改成未诉", async () => {
  const visible = await jiti.import("../src/lib/diagnosis-visible-summary.ts");
  const rec = "右下腹反复疼痛，痛如针刺。无发热，无恶心呕吐，排气排便通畅，大便日一行、成形，小便调。";
  assert.equal(visible.unrecordedNegativesAsNotReported("本例无发热，无二便调", rec), "本例无发热，无二便调");
  assert.equal(visible.unrecordedNegativesAsNotReported("本例无胸闷，无口渴", rec), "本例未诉胸闷，未诉口渴");
});

await check("10.1", "加减一味后下药的注意只写这味药怎么下，不带整方「第二煎用原药渣」那句", async () => {
  const rules = await jiti.import("../src/lib/herb-decoction-rules.ts");
  const note = rules.modificationDecoctionPhrase("薄荷");
  assert.match(note, /薄荷后下/u);
  assert.doesNotMatch(note, /第二煎|不另加一剂/u);
  assert.equal(rules.modificationDecoctionPhrase("甘草"), "");
});

console.log(JSON.stringify({ suite: "r1086-main", cases, failures: process.exitCode ? "see above" : 0 }));
