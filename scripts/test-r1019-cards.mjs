// 中医治疗项目卡 r1019 整改（2026-10-19）。
//
// 依据是 10/18 验收集（H 241 例、M 208 例的「中医治疗」模块）与留出集 32 例的独立评审不通过项，逐例回放到出卡函数后定位到的服务端与数据缺陷；
// 回放材料在仓库外 ~/runlogs/r1018/work/r1019/agentH（replay-*.json、diff-*.txt）。每条断言都带反证（把对应改动撤掉后必须变红）。
//
//   1 教材数据：证型名带括注又名（「行痹（风痹）」）时配穴整行丢失；配穴条件与辨证要点写法不同（「热秘」对「热邪壅盛（热秘）」）时丢失；
//     遗尿肺脾气虚配穴的扫描错字「肝腧」；针刺教材节的等价病名（月经后期→月经不调、经行风疹块→隐疹…）
//   2 取穴上限：先保证证型配穴与随症配穴，按部位分组的主穴每个部位都留几穴（S079 膝部一穴不剩、风湿头痛的偏历阴陵泉被截掉）
//   3 年龄：小儿针刺卡不写《刺法灸法学》的「留针10～30分钟」与教材留针时长；老年人不写重刺激、深刺、久留针、留针一小时
//   4 治法：教材写在基本处方前、与本例证候相反的小句不印（虚火牙痛的「祛风泻火」、瘀血阻络的「泻火解毒」、肝郁的「补益肾气」）
//   5 取节：字面相符的节先于国标归一后相符的节（不孕症不再取到男子「不育症」节）；痹证、中风之下西医诊断点名的专节优先（坐骨神经痛、颈椎病、面瘫）；
//     西医诊断去掉急慢性、左右侧后与节名、又名相等时取该节
//   6 随症配穴：是本病另一个虚实相反证型配穴的穴不加（热秘不加关元）；四字症状拆两半时须在同一小句（「双下肢无浮肿」+「肢体不遂」不是下肢不遂）
//   7 食疗：有毒药材用量超过药典上限的食疗方不出；卡片写「适用于素体虚弱」而本例是纯实证时整张不出
//   8 出卡：教材有本病针刺节时，没按证型加减、匹配词与病名无关的院内模板算对的是伴随症状；交付面会去掉的卡不先占名额
//   9 禁忌与人群：舌苔颜色与自觉发热的热象写法不灸；出血倾向或血小板低于 50×10⁹/L 不按揉、不灸、不罐；
//     病历写到皮肤破损、流脓时针灸卡写明避开，骨折只认已签名诊断；病历写明的患儿年龄先于登记的成人年龄；0～36 月龄急性发热期不给健康保健按揉；
//     部位词（颈部、关节）要与不适写在同一小句才算本例表现
//  10 第二轮（2026-10-19 终评：甲方病历 7、10，留出例 S086、S102、S151、S160）：
//     教材方案卡的「对应病机」落在核心病机 P1（不再沿用模型或亲和度挑的旁支节点）；分套治法里与证候相反的「温经散寒」「补血」小句不印，
//     备孕者的孕期慎用穴注明「施术前请确认未妊娠，月经逾期者先验孕」；小儿耳穴只写压丸法；
//     目录模板主穴只是「局部阿是穴（查体确认）」「循经远端穴（按疼痛部位选择）」时用教材主穴（+目录已终审的证型配穴）；
//     网络来源写成「发布者《篇名》」，不带网页标题后缀与网址
//  11 第三轮（2026-10-19 local12 终评：甲方病历 5，留出例 S046、S067、S143，M-r19b 0088、0102）：
//     居家穴位保健与注意事项只按会交付的卡去重（三张都被交付面去掉的卡曾把居家保健算成 null）；肺脾两虚即脾肺气虚，按概念对上教材食疗分型；
//     食疗方与本卡食疗原则方向相反（清胃泻火配白扁豆）不出；去孕哺字样时谓语留下，不留「糖尿病、慢性肾病。」；皮肤破损时不取阿是穴；
//     证名不带病性字的教材分型（石淋）按字面对上；「（本例证型在教材中没有对应的配穴）」不印；病性属热（含暑，受治理病性词表）不灸；
//     食疗卡按本次饮食调护与处方选方：要求清淡时不选肥甘之品，方中已有的药不再进食疗（汤药与食疗叠加用量）
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createJiti } from "jiti";

process.env.TCM_CLINIC_TREATMENT_CAPABILITIES = "acupuncture,auricular,moxibustion,cupping,tuina,diet_therapy";
delete process.env.TCM_CLINIC_TREATMENT_CAPABILITIES_JSON;

const jiti = createJiti(import.meta.url, {
  alias: {
    "@": `${process.cwd()}/src`,
    "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js`,
  },
});

let cases = 0;
const failures = [];
const check = (name, run) => {
  cases += 1;
  try {
    run();
  } catch (error) {
    failures.push(name);
    console.error(`✗ ${name}\n  ${error instanceof Error ? error.message : String(error)}`);
  }
};

const plan = await jiti.import("../src/lib/tcm-nondrug-textbook-plan.server.ts");
const cap = await jiti.import("../src/lib/tcm-treatment-capabilities.server.ts");
const protocols = JSON.parse(readFileSync(new URL("../src/data/tcm-nondrug-textbook-protocols.json", import.meta.url), "utf8"));

const section = (disease, book) => protocols.acupuncture.find((entry) => entry.disease === disease && (!book || entry.book === book));
const syndrome = (entry, label) => entry?.syndromes.find((item) => item.label === label);
const acupuncture = (input) => plan.textbookTreatmentPlan({ projectCode: "acupuncture", westernNames: [], signedSyndromeText: "", currentFacts: "", ...input });
const names = (result) => (result?.points || []).map((point) => point.name);

// ── 1 教材数据 ─────────────────────────────────────────────────────────────────
check("1.1 痹病：行痹、痛痹、着痹的配穴按教材原句保留（两本教材）", () => {
  const zhiliao = section("痹病", "zhenjiu_zhiliao");
  assert.deepEqual(syndrome(zhiliao, "行痹")?.addPoints, ["膈俞", "血海"]);
  assert.deepEqual(syndrome(zhiliao, "痛痹")?.addPoints, ["肾俞", "关元"]);
  assert.deepEqual(syndrome(zhiliao, "着痹")?.addPoints, ["阴陵泉", "足三里"]);
  assert.equal(syndrome(zhiliao, "行痹")?.alias, "风痹");
  assert.match(syndrome(zhiliao, "行痹")?.keySymptoms || "", /游走/);
  const xue = section("痹证", "zhenjiu_xue");
  assert.deepEqual(syndrome(xue, "痛痹")?.addPoints, ["肾俞", "腰阳关"]);
});

check("1.2 配穴条件按括注又名归到辨证要点的证型（《针灸学》便秘「热邪壅盛（热秘）」配合谷、内庭）", () => {
  const xue = section("便秘", "zhenjiu_xue");
  assert.deepEqual(syndrome(xue, "热邪壅盛")?.addPoints, ["合谷", "内庭"]);
  assert.equal(syndrome(xue, "热邪壅盛")?.alias, "热秘");
});

check("1.3 遗尿肺脾气虚配肺俞、脾俞（扫描件「肝腧」为错字）", () => {
  const entry = section("遗尿", "zhenjiu_zhiliao");
  assert.deepEqual(syndrome(entry, "肺脾气虚")?.addPoints, ["肺俞", "脾俞"]);
  assert.ok(!JSON.stringify(entry).includes("肝俞"), "遗尿节不得再出现肝俞");
});

check("1.4 针刺教材节的等价病名（月经后期→月经不调、经行风疹块→隐疹、产后小便不通→癃闭、青盲→视神经萎缩）", () => {
  assert.ok(section("月经不调", "zhenjiu_zhiliao").aliases.includes("月经后期"));
  assert.ok(section("隐疹", "zhenjiu_zhiliao").aliases.includes("经行风疹块"));
  assert.ok(section("癃闭", "zhenjiu_zhiliao").aliases.includes("产后小便不通"));
  assert.ok(section("视神经萎缩", "zhenjiu_zhiliao").aliases.includes("青盲"));
  const later = acupuncture({ diseaseNames: ["月经后期"], signedSyndromeText: "气滞证", currentFacts: "月经40天左右一次，经行不畅，小腹胀痛" });
  assert.ok(later, "月经后期应取到月经不调节");
  assert.deepEqual(names(later).slice(0, 3), ["气海", "归来", "三阴交"], "取月经后期那一套主穴");
  assert.ok(names(acupuncture({ diseaseNames: ["经行风疹块"], currentFacts: "经行风疹" })).includes("曲池"));
});

// ── 2 取穴上限 ─────────────────────────────────────────────────────────────────
check("2.1 痹证行痹，肩肘腕膝四处痛：膝部有穴，行痹配膈俞、血海不被截掉（留出例 S079）", () => {
  const result = acupuncture({ diseaseNames: ["痹证"], signedSyndromeText: "行痹", currentFacts: "出现双肩、双肘、双膝及腕关节疼痛，今天这个关节痛、明天那个关节痛，位置游走不定" });
  const points = names(result);
  assert.ok(points.length <= 12);
  assert.ok(points.some((point) => ["血海", "梁丘", "膝眼", "阳陵泉"].includes(point)), `膝部无穴：${points.join("、")}`);
  assert.ok(points.includes("膈俞"), `行痹配穴缺失：${points.join("、")}`);
  assert.match(result.treatmentContent, /本例属行痹，在主穴基础上加膈俞、血海/);
});

check("2.2 风湿头痛：头痛节 20 个主穴时证型配穴偏历、阴陵泉仍在穴位里", () => {
  const result = acupuncture({ diseaseNames: ["头痛"], signedSyndromeText: "风湿头痛", currentFacts: "头痛如裹，痛无休止，肢体困重，苔白腻，脉濡" });
  assert.ok(names(result).includes("阴陵泉") && names(result).includes("偏历"), names(result).join("、"));
  assert.ok(result.points.some((point) => point.role === "syndrome_refinement"));
});

check("2.3 痹证着痹（肘）：加阴陵泉、足三里", () => {
  const result = acupuncture({ diseaseNames: ["痹证"], signedSyndromeText: "着痹", currentFacts: "肘关节肌肉酸痛重着不移，伴有肿胀，肌肤麻木不仁，阴雨天加重" });
  assert.ok(names(result).includes("阴陵泉") && names(result).includes("足三里"), names(result).join("、"));
});

// ── 3 年龄 ─────────────────────────────────────────────────────────────────────
check("3.1 8 岁遗尿：针刺卡疗程不写「留针10～30分钟」；成人对照照写", () => {
  const child = acupuncture({ diseaseNames: ["遗尿"], signedSyndromeText: "肺脾气虚证", currentFacts: "疲劳后遗尿加重，面色萎黄，容易感冒，大便稀", patientAgeYears: 8 });
  assert.doesNotMatch(child.scheduleSuggestion, /留针/);
  assert.ok(names(child).includes("肺俞") && !names(child).includes("肝俞"), names(child).join("、"));
  const adult = acupuncture({ diseaseNames: ["遗尿"], signedSyndromeText: "肺脾气虚证", currentFacts: "疲劳后遗尿加重，面色萎黄，容易感冒，大便稀", patientAgeYears: 30 });
  assert.match(adult.scheduleSuggestion, /留针10～30分钟/);
});

check("3.2 年龄小句：小儿去留针时长，老年去重刺激、深刺、久留针、留针一小时；「不可深刺」照留；成人不动", () => {
  assert.equal(plan.operationClausesForAge("主穴用泻法，痛甚时可延长留针时间至1小时。", 8), "主穴用泻法。");
  assert.equal(plan.operationClausesForAge("毫针泻法。针刺时宜先取远端穴，用重刺激手法，局部穴宜深刺、久留针。", 66), "毫针泻法。针刺时宜先取远端穴。");
  assert.equal(plan.operationClausesForAge("毫针刺，每次留针1小时。或用压丸法。", 79), "毫针刺。或用压丸法。");
  assert.equal(plan.operationClausesForAge("肺俞、中府不可直刺、深刺，以免伤及内脏。", 70), "肺俞、中府不可直刺、深刺，以免伤及内脏。");
  assert.equal(plan.operationClausesForAge("用重刺激手法，局部穴宜深刺、久留针。", 40), "用重刺激手法，局部穴宜深刺、久留针。");
});

// ── 4 治法 ─────────────────────────────────────────────────────────────────────
check("4.1 治法小句与证候相反时不印；与证候不冲突的照印", () => {
  assert.equal(plan.therapyClausesForSyndrome("祛风泻火，通络止痛。取手足阳明经穴为主", "虚火牙痛"), "通络止痛。取手足阳明经穴为主");
  assert.equal(plan.therapyClausesForSyndrome("泻火解毒，清热利湿。取局部穴位及相应夹脊穴为主", "气滞血瘀证；瘀血阻络"), "取局部穴位及相应夹脊穴为主");
  assert.equal(plan.therapyClausesForSyndrome("补益肾气，荣养宗筋。取任脉穴及肾的背俞穴、原穴为主", "肝气郁结证"), "取任脉穴及肾的背俞穴、原穴为主");
  assert.equal(plan.therapyClausesForSyndrome("平肝潜阳，和胃化痰。取督脉、足厥阴、足阳明经穴为主", "肝阳上亢证", true), "平肝潜阳。取督脉、足厥阴、足阳明经穴为主");
  assert.equal(plan.therapyClausesForSyndrome("平肝潜阳，和胃化痰。取督脉、足厥阴、足阳明经穴为主", "痰湿中阻证", true), "和胃化痰。取督脉、足厥阴、足阳明经穴为主");
  // 对照：病的总治法与证候不冲突时一字不动
  for (const [therapy, syndromeText] of [
    ["益肾固摄，调理膀胱。取任脉穴及膀胱的背俞穴、募穴为主", "肺脾气虚证"],
    ["清热利湿，润燥息风。取皮损局部和足太阴经穴为主", "脾虚湿蕴证"],
    ["滋阴降火，利咽止痛。取足少阴经穴为主", "肺肾阴虚证"],
    ["泻火解毒，清热利湿。取局部穴位及相应夹脊穴为主", "肝经郁热证"],
  ]) assert.equal(plan.therapyClausesForSyndrome(therapy, syndromeText), therapy, `${syndromeText} 不应删句`);
  const card = acupuncture({ diseaseNames: ["牙痛"], signedSyndromeText: "虚火上炎证", currentFacts: "右上齿痛半年，隐隐作痛，时作时止" });
  assert.doesNotMatch(card.treatmentContent, /祛风泻火/);
});

// ── 5 取节 ─────────────────────────────────────────────────────────────────────
check("5.1 不孕症取不孕症节，不取男子不育症节", () => {
  const result = acupuncture({ diseaseNames: ["不孕症"], signedSyndromeText: "痰湿内阻证", currentFacts: "未避孕，输卵管不通" });
  assert.match(result.protocolSource, /「不孕症」节/);
  assert.doesNotMatch(result.protocolSource, /不育症/);
});

check("5.2 痹证之下的专节：坐骨神经痛、神经根型颈椎病；周围性面瘫被写成中风时取面瘫节；对照照旧", () => {
  const sciatica = acupuncture({ diseaseNames: ["痹证"], westernNames: ["坐骨神经痛"], signedSyndromeText: "痛痹", currentFacts: "下肢后侧放射性疼痛，畏寒肢冷" });
  assert.ok(["秩边", "委中", "承山"].every((point) => names(sciatica).includes(point)), names(sciatica).join("、"));
  const neck = acupuncture({ diseaseNames: ["痹证"], westernNames: ["神经根型颈椎病"], signedSyndromeText: "痛痹", currentFacts: "颈背部疼痛伴左上肢麻木疼痛" });
  assert.ok(names(neck).includes("颈夹脊") && !names(neck).includes("腰阳关"), names(neck).join("、"));
  const palsy = acupuncture({ diseaseNames: ["中风"], westernNames: ["周围性面神经麻痹"], signedSyndromeText: "风痰阻络证", currentFacts: "右侧口角歪斜，额纹消失" });
  assert.ok(names(palsy).includes("颊车") && !names(palsy).includes("水沟"), names(palsy).join("、"));
  // 对照：脑梗死的中风仍是醒脑开窍；类风湿关节炎的痹证仍是痹病节；中枢性面瘫不换节
  assert.ok(names(acupuncture({ diseaseNames: ["中风"], westernNames: ["脑梗死"], signedSyndromeText: "风痰阻络证", currentFacts: "左侧肢体无力" })).includes("水沟"));
  assert.ok(names(acupuncture({ diseaseNames: ["中风"], westernNames: ["中枢性面瘫"], signedSyndromeText: "风痰阻络证", currentFacts: "口角歪斜" })).includes("水沟"));
  assert.match(acupuncture({ diseaseNames: ["痹证"], westernNames: ["类风湿关节炎"], signedSyndromeText: "热痹", currentFacts: "双膝关节红肿热痛" }).protocolSource, /「痹病」节/);
});

check("5.3 西医诊断去掉急性、左右侧后等于教材节名或又名：急性右踝关节外侧韧带扭伤取踝关节扭伤节", () => {
  const ankle = acupuncture({ diseaseNames: ["筋伤"], westernNames: ["急性右踝关节外侧韧带扭伤"], signedSyndromeText: "气滞血瘀证", currentFacts: "右踝关节肿痛" });
  assert.ok(ankle && names(ankle).includes("丘墟"), names(ankle).join("、"));
  // 对照：只是包含、不相等的不算（女性性功能障碍 ≠ 性功能障碍节）
  assert.equal(acupuncture({ diseaseNames: ["虚劳"], westernNames: ["女性性功能障碍"], signedSyndromeText: "肾气虚证", currentFacts: "性欲减退" }), undefined);
});

// ── 6 随症配穴 ─────────────────────────────────────────────────────────────────
check("6.1 热秘＋大便干结：加下巨虚、不加关元（关元是同节虚秘的配穴）；脾胃虚弱泄泻＋水样便照加关元（关元也是肾阳虚衰的配穴）", () => {
  const hot = acupuncture({ diseaseNames: ["便秘"], signedSyndromeText: "热秘", currentFacts: "大便干结，三四日一行，口干口臭，尿赤，舌红苔黄燥" });
  assert.ok(names(hot).includes("下巨虚") && !names(hot).includes("关元"), names(hot).join("、"));
  const loose = acupuncture({ diseaseNames: ["泄泻"], signedSyndromeText: "脾胃虚弱证", currentFacts: "腹泻20余日，为水样便，面黄，纳少，神疲" });
  assert.ok(names(loose).includes("关元"), names(loose).join("、"));
});

check("6.2 四字症状拆两半须在同一小句：「双下肢无浮肿」＋「左侧肢体不遂」不是下肢不遂", () => {
  const facts = "左侧肢体不遂，言语欠清；双下肢浮肿不明显";
  const result = acupuncture({ diseaseNames: ["中风"], signedSyndromeText: "气虚络瘀", currentFacts: facts });
  assert.ok(!names(result).includes("环跳"), names(result).join("、"));
  const real = acupuncture({ diseaseNames: ["中风"], signedSyndromeText: "气虚络瘀", currentFacts: "左侧下肢活动不遂" });
  assert.ok(names(real).includes("环跳"), names(real).join("、"));
  // 前一半只写了首字的同义写法照算：「腹型肥胖」即教材的「腹部肥胖」（验收集 M-TCM-SD-488343）
  const obesity = acupuncture({ diseaseNames: ["肥胖症"], signedSyndromeText: "痰湿内盛证", currentFacts: "病程中：腹型肥胖，颈项部皮肤粗糙" });
  assert.ok(names(obesity).includes("归来"), names(obesity).join("、"));
  // 后一半是「疼痛」这类泛词时不放宽：「腰部疼痛」不是「腰骶疼痛」，「腰骶部疼痛」才是
  const lumbar = acupuncture({ diseaseNames: ["腰痛"], signedSyndromeText: "瘀血腰痛", currentFacts: "腰部疼痛1月余，搬重物后加重，痛处固定" });
  assert.ok(!names(lumbar).includes("腰俞"), names(lumbar).join("、"));
  const sacral = acupuncture({ diseaseNames: ["腰痛"], signedSyndromeText: "瘀血腰痛", currentFacts: "腰骶部疼痛1月余，痛处固定" });
  assert.ok(names(sacral).includes("腰俞"), names(sacral).join("、"));
});

// ── 7 食疗与适用证型 ───────────────────────────────────────────────────────────
check("7.1 有毒或孕期高风险药材超药典用量的食疗方不出（葱耳蒜粥 桃仁15～30g）；食材按食物量的方子照出", () => {
  assert.equal(plan.recipeExceedsHighRiskHerbDose("洋葱50～100g，大蒜1头，桃仁15～30g，将以上食物放入锅内煎煮30分钟以上，用煎煮后的汁液煮粥食用。"), true);
  assert.equal(plan.recipeExceedsHighRiskHerbDose("将山药20g（鲜品50g）洗净捣碎或切片，与小米50g同煮，快熟时加入冰糖3g，调匀。"), false);
  assert.equal(plan.recipeExceedsHighRiskHerbDose("苦杏仁6g，粳米50g，煮粥。"), false);
  const diet = plan.textbookTreatmentPlan({ projectCode: "diet_therapy", diseaseNames: ["腰痛"], westernNames: [], signedSyndromeText: "瘀血腰痛", currentFacts: "腰痛如针刺" });
  assert.doesNotMatch(diet?.treatmentContent || "", /桃仁15/);
});

check("7.2 卡片写「适用于素体虚弱的患者」：纯实证不出，虚证照出", () => {
  const text = "阿是穴、肾俞、次髎。用艾条悬灸或隔姜灸。适用于素体虚弱的患者。";
  assert.equal(plan.cardApplicabilityExcludesSyndrome(text, ["腰痛"], "瘀血腰痛证"), true);
  assert.equal(plan.cardApplicabilityExcludesSyndrome(text, ["腰痛"], "肾阳虚证"), false);
});

// ── 8 出卡 ─────────────────────────────────────────────────────────────────────
const signedPrior = (disease, syndromeText, fact, western = disease) => ({
  schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose",
  contractSignatureVersion: "tcm-cdss-m03-signature-v5", contractSignature: `hmac-sha256:${"a".repeat(64)}`,
  overview: { tcmDiseaseName: disease, primarySyndrome: syndromeText, primarySyndromeResolution: "resolved", primarySyndromeBasis: [], overallPathogenesis: fact },
  westernDiagnosis: { primary: { name: western, supportingFacts: [] } },
  therapy: { overallPrinciple: "", overallMethod: "", subTherapies: [] },
  pathogenesis: { chain: [{ nodeId: "P1", patientFact: fact, syndromeEvidence: syndromeText, pathogenesis: fact, therapyDirection: "" }], uncertainties: [] },
});
const compile = (prior, chief, present, proposals, patient = { sex: "女", age: 60 }, extra = {}) => cap.compileTcmTreatmentRecommendations(
  proposals, prior, { chiefComplaint: chief, symptoms: { 现病史: present }, patient, safetyGate: { status: "ready", redFlags: [] }, ...extra });

check("8.1 癃闭病例主诉里写着大便秘结：针刺、耳穴取癃闭教材方案，不取便秘模板（验收集 H-tri-2227）", () => {
  const cards = compile(signedPrior("癃闭", "膀胱气化不利证", "尿潴留1个多月", "神经源性膀胱"),
    "尿潴留1个多月。跌倒当晚即出现尿潴留和大便秘结", "跌倒当晚即出现尿潴留和大便秘结，大便已通畅，尿潴留未见改善",
    [{ projectCode: "acupuncture", targetRef: "P1" }, { projectCode: "auricular", targetRef: "P1" }]);
  const needle = cards.find((item) => item.projectCode === "acupuncture");
  const ear = cards.find((item) => item.projectCode === "auricular");
  assert.ok(needle?.suggestedSitesOrPoints.some((site) => site.startsWith("中极")), JSON.stringify(needle?.suggestedSitesOrPoints));
  assert.ok(!needle.suggestedSitesOrPoints.some((site) => site.startsWith("中脘")));
  assert.ok(ear?.suggestedSitesOrPoints.includes("膀胱"), JSON.stringify(ear?.suggestedSitesOrPoints));
});

check("8.2 交付面会去掉的卡（仅评估、只有治则、无穴类目模板）判为不可交付；教材卡可交付", () => {
  assert.equal(cap.treatmentCardUndeliverable({ projectCode: "tuina", tailoringStatus: "class_template_only", treatmentContent: "治则：舒筋通络。手法：按法。", suggestedSitesOrPoints: ["肾俞"] }), true);
  assert.equal(cap.treatmentCardUndeliverable({ projectCode: "acupuncture", tailoringStatus: "assessment_only", treatmentContent: "" }), true);
  assert.equal(cap.treatmentCardUndeliverable({ projectCode: "diet_therapy", tailoringStatus: "class_template_only", treatmentContent: "按本病常规选用食疗", suggestedSitesOrPoints: [] }), true);
  assert.equal(cap.treatmentCardUndeliverable({ projectCode: "auricular", tailoringStatus: "class_template_only", treatmentContent: "取患侧腰骶椎、肾、膀胱、神门。", suggestedSitesOrPoints: ["肾"] }), false);
});

check("8.3 名额先给可交付的卡：瘀血腰痛三张卡都可交付；推拿卡按《推拿学》腰痛节给手法与操作（第二十七轮起不再以病种治则开头、不再被当作只有治则的卡）（验收集 H-tri-7669 两节点病机）", () => {
  const prior = signedPrior("腰痛", "瘀血腰痛", "闪挫致腰部气血壅滞，瘀阻经络", "第三腰椎横突综合征");
  prior.therapy = { overallPrinciple: "实则泻之", overallMethod: "活血化瘀，通络止痛", subTherapies: [] };
  prior.pathogenesis.chain = [
    { nodeId: "P1", patientFact: "4天前因搬重物后腰部疼痛加重", syndromeEvidence: "左侧第三腰椎横突处有明显的局限性压痛", pathogenesis: "闪挫致腰部气血壅滞，瘀阻经络", therapyDirection: "活血化瘀，通络止痛" },
    { nodeId: "P2", patientFact: "腰部俯仰及转侧活动受限", syndromeEvidence: "尖端处可触及到一条索状物和硬结", pathogenesis: "瘀血结聚腰部筋络，经气不利", therapyDirection: "舒筋散结，行气通络" },
  ];
  const present = "腰部疼痛1月余，加重4天。4天前因搬重物后腰部疼痛加重，左侧疼痛为甚，腰部俯仰及转侧活动受限，翻身困难。舌暗，苔薄白，脉弦。左侧第三腰椎横突处有明显的局限性压痛";
  const cards = compile(prior, "腰部疼痛1月余，加重4天", present,
    [{ projectCode: "acupuncture", targetRef: "P2" }, { projectCode: "cupping", targetRef: "P1" }, { projectCode: "auricular", targetRef: "P1" }], { sex: "男", age: 45 });
  assert.ok(cards.every((card) => !cap.treatmentCardUndeliverable(card)), cards.map((card) => `${card.projectCode}:${card.tailoringStatus}`).join("、"));
  const tuina = cards.find((card) => card.projectCode === "tuina");
  assert.ok(!tuina || /^手法：/.test(tuina.treatmentContent), tuina?.treatmentContent);
  assert.equal(cards.length, 3);
});

check("8.4 青盲按教材病名准入，给出视神经萎缩节的针刺卡（此前青盲对不上任何教材节，一张针刺卡都没有）", () => {
  const fact = "双眼视物昏蒙4个月，加重2个月，眼底视盘色淡";
  const cards = compile(signedPrior("青盲", "气血两虚证", fact, "视神经炎"), "双眼视物昏蒙4个月", fact, [], { sex: "男", age: 45 });
  const needle = cards.find((card) => card.projectCode === "acupuncture");
  assert.ok(needle?.suggestedSitesOrPoints.some((site) => site.startsWith("球后")), JSON.stringify(cards.map((card) => card.projectCode)));
});

// ── 9 禁忌与人群 ───────────────────────────────────────────────────────────────
check("9.1 苔薄黄、舌尖微红、心口烦热：灸法不进候选；舌淡红苔薄白不受影响", () => {
  const heat = signedPrior("不寐", "心脾两虚证", "失眠多梦");
  for (const present of ["失眠多梦，舌淡，苔薄黄，脉数", "失眠，苔微黄少津，舌尖微红", "失眠心悸，常觉心口烦热，大便干结"]) {
    assert.ok(cap.tcmTreatmentProjectExclusionReason("moxibustion", heat, { chiefComplaint: "失眠", symptoms: { 现病史: present } }), present);
  }
  assert.equal(cap.tcmTreatmentProjectExclusionReason("moxibustion", heat, { chiefComplaint: "失眠", symptoms: { 现病史: "失眠多梦，神疲乏力，舌淡红，苔薄白，脉细" } }), undefined);
});

check("9.2 出血倾向：血小板28×10⁹/L、原发免疫性血小板减少症不按揉、不灸、不罐；针刺不因此排除；血小板正常不受影响", () => {
  assert.equal(cap.bleedingTendencyRecorded("2020-09-15复查血常规示血小板28*109/L"), true);
  assert.equal(cap.bleedingTendencyRecorded("诊断为原发免疫性血小板减少症"), true);
  assert.equal(cap.bleedingTendencyRecorded("血常规：血小板计数 245×10^9/L"), false);
  const prior = signedPrior("血证", "气不摄血证", "皮肤出血点反复发作");
  const caseState = { chiefComplaint: "皮肤出血点8年", symptoms: { 现病史: "双下肢出血点反复发作，诊断为原发免疫性血小板减少症" } };
  for (const code of ["tuina", "moxibustion", "cupping"]) assert.match(cap.tcmTreatmentProjectExclusionReason(code, prior, caseState) || "", /出血倾向/, code);
  assert.doesNotMatch(cap.tcmTreatmentProjectExclusionReason("acupuncture", prior, caseState) || "", /出血倾向/);
});

check("9.3 皮肤破损、流脓写进针灸卡；骨折只认已签名诊断（「X线排除骨折」不算）", () => {
  assert.match(cap.localSiteCardNote("acupuncture", "颜面部多处流脓结痂，部分形成窦道"), /避开皮损/);
  assert.equal(cap.localSiteCardNote("acupuncture", "右踝肿痛，X线排除骨折", ["筋伤", "踝关节扭伤"]), "");
  assert.match(cap.localSiteCardNote("acupuncture", "右小腿肿痛", ["骨折病", "右侧胫骨上段骨折"]), /骨折/);
  assert.equal(cap.localSiteCardNote("auricular", "流脓"), "");
});

check("9.7 颜面穴位的拔罐卡不写刺络放血（面瘫：取阳白、颧髎、地仓、颊车，行闪罐、走罐或刺络拔罐）；背部、远端与目眶颞侧穴照写", () => {
  const face = plan.textbookTreatmentPlan({ projectCode: "cupping", diseaseNames: ["面瘫"], westernNames: [], signedSyndromeText: "风寒外袭", currentFacts: "右侧口角歪斜，额纹消失", patientAgeYears: 13 });
  assert.ok(face && names(face).includes("颊车"));
  assert.doesNotMatch(`${face.treatmentContent}${face.techniqueBoundary}`, /刺络|放血|三棱针/);
  assert.match(face.treatmentContent, /闪罐、走罐/);
  const back = plan.textbookTreatmentPlan({ projectCode: "cupping", diseaseNames: ["腰痛"], westernNames: [], signedSyndromeText: "瘀血腰痛", currentFacts: "腰部刺痛，痛处固定", patientAgeYears: 40 });
  assert.match(`${back.treatmentContent}${back.techniqueBoundary}`, /刺络拔罐/);
  // 颜面穴位上只有放血一种做法的项目（面痛拔罐「用三棱针点刺后拔罐」）去掉放血后没有做法：整张不出
  assert.equal(plan.textbookTreatmentPlan({ projectCode: "cupping", diseaseNames: ["面痛"], westernNames: [], signedSyndromeText: "风火上扰证", currentFacts: "右侧面颊阵发性剧痛" }), undefined);
  // 点名到别处穴位的放血照留（牙痛「内庭可点刺出血」；麦粒肿「攒竹、太阳、厉兑均可点刺出血」是眼病常规）
  const tooth = acupuncture({ diseaseNames: ["牙痛"], signedSyndromeText: "胃火牙痛", currentFacts: "牙痛剧烈，牙龈红肿，口臭，便秘" });
  assert.match(tooth.techniqueBoundary, /内庭可点刺出血/);
  const stye = acupuncture({ diseaseNames: ["麦粒肿"], signedSyndromeText: "风热客睑证", currentFacts: "眼睑红肿痒痛" });
  assert.match(stye?.techniqueBoundary || "", /太阳.*点刺出血/);
});

// r48 C3：婴儿不再交付成人针刺卡；仍核实病历月龄优先于错误登记年龄。
check("9.4 病历写明八月龄而登记成人：按婴儿限制针刺", () => {
  const cards = compile(signedPrior("泄泻", "脾胃虚弱证", "腹泻20余日"), "患儿，8个月，腹泻20余日", "患儿，8个月，腹泻20余日，为黄绿色水样便",
    [{ projectCode: "acupuncture", targetRef: "P1" }], { sex: "男", age: 45 });
  const needle = cards.find((item) => item.projectCode === "acupuncture");
  assert.equal(needle, undefined);
  assert.match(cap.tcmTreatmentProjectExclusionReason("acupuncture", signedPrior("泄泻", "脾胃虚弱证", "腹泻20余日"), {
    chiefComplaint: "患儿，8个月，腹泻20余日", symptoms: { 现病史: "患儿，8个月，腹泻20余日，为黄绿色水样便" }, patient: { sex: "男", age: 45 },
  }) || "", /婴儿/);
});

check("9.5 部位词要与不适同在一小句：查体「颈部对称」「踝关节X线示」不算本例表现", () => {
  assert.ok(!cap.indicationEvidenceTerms("musculoskeletal_pain", "颈部对称，无青筋暴露；右膝及踝关节X线示骨折").some((term) => /颈部|关节/.test(term)));
  // 2026-10-19 第五轮：部位连同同句的不适一起写（「颈部疼痛」），不单写部位（留出例 S077「针对本例胃脘」）。
  assert.ok(cap.indicationEvidenceTerms("musculoskeletal_pain", "颈部疼痛伴活动受限").includes("颈部疼痛"));
});

check("9.6 0～36 月龄急性发热期不给健康保健按揉；「手足心发热」不是发热", () => {
  const wrap = (reasoning) => `<!-- DIAGNOSIS_JSON_START -->\n${JSON.stringify(reasoning)}\n<!-- DIAGNOSIS_JSON_END -->`;
  const read = (content) => JSON.parse(content.slice(content.indexOf("-->") + 3, content.lastIndexOf("<!--")).trim());
  const prior = signedPrior("积滞", "脾虚夹积证", "不思饮食");
  const prescribe = { stage: "prescribe", nonPharma: { diet: "", lifestyle: "", emotion: "", acupointCare: null, tcmTreatments: [], precautions: [] } };
  const run = (present) => read(cap.applyTcmTreatmentCapabilityPriority(wrap(prescribe), {
    chiefComplaint: "不思饮食半月", symptoms: { 现病史: present }, patient: { sex: "女", age: 2 },
    safetyGate: { status: "ready", redFlags: [], candidateMode: "full_dose", allowDosePrescription: true },
  }, prior)).nonPharma.acupointCare;
  assert.equal(run("不思饮食半月，昨日起发热，体温38.5℃"), null);
  assert.ok(run("不思饮食半月，夜间手足心发热，大便干"), "手足心热不是发热，应照给月龄保健");
});

// ── 10 第二轮 ─────────────────────────────────────────────────────────────────
check("10.1 病历 10（月经先期·阳盛血热）：耳穴、针刺卡取的是月经不调节的冲任穴，对应病机落在 P1「热伏冲任」，不是模型挑的「热扰心神」「肝胆热盛」", () => {
  const prior = signedPrior("月经先期", "阳盛血热证", "热伏冲任，迫血妄行", "月经频发");
  prior.therapy = { overallPrinciple: "热者寒之", overallMethod: "清热凉血调经", subTherapies: [] };
  prior.pathogenesis.chain = [
    { nodeId: "P1", patientFact: "月经周期提前至二十二天", syndromeEvidence: "舌红，苔黄", pathogenesis: "热伏冲任，迫血妄行", therapyDirection: "清热凉血调经" },
    { nodeId: "P2", patientFact: "晨起口苦", syndromeEvidence: "舌红，苔黄", pathogenesis: "肝胆热盛，灼伤津液", therapyDirection: "清肝泻热生津" },
    { nodeId: "P3", patientFact: "心烦易怒、夜寐不宁", syndromeEvidence: "舌红，苔黄", pathogenesis: "热扰心神，神不守舍", therapyDirection: "清心安神" },
  ];
  const cards = compile(prior, "月经提前1月", "近一个月月经周期提前至二十二天即来潮，经量更多，色紫红，伴心烦易怒、口干、夜寐不宁、晨起口苦",
    [{ projectCode: "auricular", targetRef: "P3" }, { projectCode: "acupuncture", targetRef: "P2" }], { sex: "女", age: 32 });
  const needle = cards.find((item) => item.projectCode === "acupuncture");
  const ear = cards.find((item) => item.projectCode === "auricular");
  assert.ok(needle?.suggestedSitesOrPoints.some((site) => site.startsWith("关元")), JSON.stringify(needle?.suggestedSitesOrPoints));
  assert.ok(ear?.suggestedSitesOrPoints.includes("内生殖器"), JSON.stringify(ear?.suggestedSitesOrPoints));
  for (const card of [needle, ear]) {
    assert.equal(card.targetRef, "P1", `${card.projectCode} ${card.targetRef}`);
    assert.equal(card.targetPathogenesis, "热伏冲任，迫血妄行");
  }
});

check("10.2 目录模板按节点适应证出的卡仍落在原节点（对照）：教材无本病节时，失眠节点上的耳穴卡对应病机仍是该节点", () => {
  const prior = signedPrior("项强", "气血不和证", "颈项经筋不利", "颈部劳损");
  prior.pathogenesis.chain = [
    { nodeId: "P1", patientFact: "颈项僵硬", syndromeEvidence: "", pathogenesis: "颈项经筋不利，气血不和", therapyDirection: "舒筋活络" },
    { nodeId: "P2", patientFact: "入睡困难、多梦", syndromeEvidence: "", pathogenesis: "心神不宁，夜寐不安", therapyDirection: "宁心安神" },
  ];
  const cards = compile(prior, "颈项僵硬伴入睡困难2周", "颈项僵硬2周，入睡困难、多梦易醒", [{ projectCode: "auricular", targetRef: "P2" }], { sex: "男", age: 40 });
  const ear = cards.find((item) => item.projectCode === "auricular");
  assert.ok(ear, "夹具前提：耳穴卡在");
  assert.ok(!/「[^」]+」节/.test(ear.protocolSource || ""), `夹具前提：走院内目录模板（${ear.protocolSource}）`);
  assert.equal(ear.targetRef, "P2");
  assert.equal(ear.targetPathogenesis, "心神不宁，夜寐不安");
});

check("10.2b 病名写成两病并列（「不寐兼项痹」）时，教材方案只对得上其中一节：卡片仍落在模型所选的颈肩节点（对照，test:tcm-treatments 同一夹具）", () => {
  const prior = signedPrior("不寐兼项痹", "心神不宁兼经筋痹阻证", "心神失养", "失眠障碍伴颈肩肌筋膜疼痛");
  prior.pathogenesis.chain = [
    { nodeId: "P1", patientFact: "入睡困难", syndromeEvidence: "心神不宁", pathogenesis: "心神失养", therapyDirection: "养心安神" },
    { nodeId: "P2", patientFact: "颈肩疼痛、活动受限", syndromeEvidence: "经筋痹阻", pathogenesis: "颈肩经筋痹阻", therapyDirection: "舒筋通络止痛" },
  ];
  const cards = compile(prior, "入睡困难伴颈肩疼痛1月", "入睡困难；颈肩疼痛、活动受限", [{ projectCode: "tuina", targetRef: "P2" }], { sex: "男", age: 40 });
  const tuina = cards.find((item) => item.projectCode === "tuina");
  assert.ok(tuina, "夹具前提：推拿卡在");
  assert.equal(tuina.targetRef, "P2");
});

check("10.3 S102 痰湿月经后期：分套治法「温经散寒，补血调经」与证候相反，不印，按病取基本穴；血寒、血虚证照印（对照）", () => {
  const therapy = "温经散寒，补血调经。取任脉及足阳明、太阴经穴为主";
  assert.equal(plan.therapyClausesForSyndrome(therapy, "痰湿证"), "取任脉及足阳明、太阴经穴为主");
  assert.equal(plan.therapyClausesForSyndrome(therapy, "气滞证"), "取任脉及足阳明、太阴经穴为主");
  assert.match(plan.therapyClausesForSyndrome(therapy, "血寒证"), /^温经散寒/);
  assert.match(plan.therapyClausesForSyndrome(therapy, "血虚证"), /补血调经/);
  const damp = acupuncture({ diseaseNames: ["月经后期"], signedSyndromeText: "痰湿证", currentFacts: "1年来月经45～60天一行，经量少，白带量多" });
  assert.match(damp?.treatmentContent || "", /^取任脉及足阳明、太阴经穴为主/, damp?.treatmentContent);
  assert.doesNotMatch(damp.treatmentContent, /温经散寒|补血/);
  const cold = acupuncture({ diseaseNames: ["月经后期"], signedSyndromeText: "血寒证", currentFacts: "月经推后，小腹冷痛，得热痛减" });
  assert.match(cold?.treatmentContent || "", /温经散寒/, "血寒照印（对照）");
});

check("10.4 S102 备孕（未避孕1年未孕、末次月经50天前，尿妊娠试验阴性）：针刺卡的孕期慎用穴注明先确认未妊娠；已避孕、无生育计划不加（对照）", () => {
  assert.match(cap.populationCardNote("acupuncture", 30, false, ["气海（RN6·任脉）", "三阴交（SP6·足太阴脾经）", "足三里"], true),
    /^备孕期间：气海、三阴交孕期不宜针灸刺激，施术前请确认未妊娠，月经逾期者先验孕。$/);
  assert.equal(cap.populationCardNote("acupuncture", 30, false, ["气海", "三阴交"], false), "");
  const prior = signedPrior("月经后期", "痰湿证", "痰湿阻滞冲任，血海不能按时满溢", "月经稀发");
  const record = (marriage) => cap.compileTcmTreatmentRecommendations([{ projectCode: "acupuncture", targetRef: "P1" }], prior, {
    chiefComplaint: "月经推后1年", patient: { sex: "女", age: 30 }, safetyGate: { status: "ready", redFlags: [] },
    symptoms: { 现病史: "1年来月经45～60天一行，经量少，白带量多", 婚育史: marriage, 月经史: "近1年周期45～60天，末次月经50天前", 辅助检查: "尿妊娠试验阴性" },
  }).find((item) => item.projectCode === "acupuncture");
  const trying = record("已婚，孕0产0，未避孕1年未孕");
  assert.match(trying?.techniqueBoundary || "", /备孕期间：[^。]*三阴交孕期不宜针灸刺激，施术前请确认未妊娠，月经逾期者先验孕/, trying?.techniqueBoundary);
  const contracepting = record("已婚，孕1产1，工具避孕，暂无生育计划");
  assert.doesNotMatch(contracepting?.techniqueBoundary || "", /备孕/, contracepting?.techniqueBoundary);
});

check("10.5 小儿耳穴只写压丸法：教材「毫针刺法，或压丸法」「毫针刺法，或埋针法、压丸法」等写法逐句改；不用针的小句照留", () => {
  const cases = [
    ["取肺、脾、肝、气管、神门。每次选用2~3穴，毫针刺法，或压丸法。", "取肺、脾、肝、气管、神门。每次选用2~3穴，压丸法。"],
    ["取膀胱、肾、皮质下、内分泌、尿道、神门。毫针刺法，或埋针法、压丸法。", "取膀胱、肾、皮质下、内分泌、尿道、神门。压丸法。"],
    ["毫针刺法或压丸法。", "压丸法。"],
    ["可用埋针法或压丸法。", "压丸法。"],
    ["每次选3～5穴，毫针刺，轻刺激。", "每次选3～5穴，压丸法。"],
    ["每次选用3~4穴，毫针刺法，强刺激，留针30分钟。", "每次选用3~4穴，压丸法。"],
    ["毫针刺法，耳尖可用三棱针点刺出血。", "压丸法，耳尖可用三棱针点刺出血。"],
    ["每次选2～4穴，毫针刺用中等刺激，也可用压丸或埋针法。", "每次选2～4穴，压丸。"],
  ];
  for (const [input, expected] of cases) assert.equal(plan.auricularMethodsForChild(input), expected, input);
  const child = plan.textbookTreatmentPlan({ projectCode: "auricular", diseaseNames: ["遗尿"], westernNames: [], signedSyndromeText: "肺脾气虚证", currentFacts: "夜间遗尿", patientAgeYears: 8 });
  assert.doesNotMatch(`${child?.treatmentContent}${child?.techniqueBoundary}`, /毫针|埋针|进针深度/, `${child?.treatmentContent} ${child?.techniqueBoundary}`);
  assert.match(child?.treatmentContent || "", /压丸法/);
  const adult = plan.textbookTreatmentPlan({ projectCode: "auricular", diseaseNames: ["遗尿"], westernNames: [], signedSyndromeText: "肺脾气虚证", currentFacts: "夜间遗尿", patientAgeYears: 30 });
  assert.match(adult?.treatmentContent || "", /毫针刺法/, "成人照写（对照）");
  const cards = compile(signedPrior("咳嗽", "痰热咳嗽", "痰热壅肺，肺失宣肃", "急性支气管炎"), "咳嗽1周", "咳嗽、咳黄痰1周",
    // r48 C3 新增可交付的小儿推拿；本条专测耳穴文字，限定机构能力避免三个名额排序影响夹具。
    [{ projectCode: "auricular", targetRef: "P1" }], { sex: "男", age: 7 }, { clinicTreatmentCapabilities: ["auricular"], clinicTreatmentCapabilitiesRestricted: true });
  const ear = cards.find((item) => item.projectCode === "auricular");
  assert.match(ear?.techniqueBoundary || "", /^小儿耳穴宜用贴压/);
  assert.doesNotMatch(`${ear?.treatmentContent}${ear?.techniqueBoundary}`.replace(/不用毫针/g, ""), /毫针|埋针/, `${ear?.treatmentContent} ${ear?.techniqueBoundary}`);
});

check("10.6 S086 湿热腰痛：目录模板主穴只是「局部阿是穴（查体确认）」「循经远端穴」时，用教材腰痛主穴（委中、肾俞、大肠俞）+ 目录湿热痹阻配穴；瘀血腰痛用教材证型配穴", () => {
  const prior = signedPrior("腰痛", "湿热腰痛", "湿邪留着腰府，郁而化热，经络不畅", "腰肌劳损");
  prior.therapy = { overallPrinciple: "实则泻之", overallMethod: "清热利湿，舒筋止痛", subTherapies: [] };
  const present = "患者1个月来腰部疼痛，发沉，并有发热感，闷热潮湿和阴雨天气加重，活动一会儿后反而减轻一些，全身困重，小便短少色黄。舌质红，苔黄腻，脉濡数";
  const needle = compile(prior, "腰部疼痛、发沉1月", present, [{ projectCode: "acupuncture", targetRef: "P1" }], { sex: "女", age: 50 })
    .find((item) => item.projectCode === "acupuncture");
  const points = (needle?.suggestedSitesOrPoints || []).map((site) => site.replace(/（.*$/, ""));
  for (const point of ["肾俞", "大肠俞", "委中", "阴陵泉"]) assert.ok(points.includes(point), `${point} 不在 ${points.join("、")}`);
  assert.ok(!points.some((point) => /循经远端穴|查体确认/.test(point)), points.join("、"));
  assert.match(needle.treatmentContent, /本例属湿热痹阻，在主穴基础上加/);
  assert.equal(needle.protocolStatus, "governed_patient_specific_plan");
  assert.equal(needle.adjudicationStatus, "approved", "目录证型配穴已终审：卡片终审状态照写（test:tcm-treatments 终审台账属性）");
  assert.match(needle.protocolSource, /「腰痛」节.*湿热痹阻配穴：《针灸学》规划教材证型配穴表/, needle.protocolSource);
  assert.doesNotMatch(needle.protocolSource, /SRC-/);
  const yinling = needle.pointProvenance.find((record) => record.point === "阴陵泉");
  assert.deepEqual(yinling?.sourceRefs, ["SRC-TCM-ACUPUNCTURE-SYNDROME-POINT-TABLE"], JSON.stringify(yinling));
  const stasis = signedPrior("腰痛", "瘀血腰痛", "闪挫致腰部气血瘀滞，络脉不通", "急性腰扭伤");
  const stasisNeedle = compile(stasis, "腰痛3天", "3天前搬重物后腰部刺痛，痛处固定不移，俯仰不利。舌质暗，脉涩",
    [{ projectCode: "acupuncture", targetRef: "P1" }], { sex: "男", age: 45 }).find((item) => item.projectCode === "acupuncture");
  const stasisPoints = (stasisNeedle?.suggestedSitesOrPoints || []).map((site) => site.replace(/（.*$/, ""));
  assert.ok(stasisPoints.includes("委中") && stasisPoints.includes("膈俞"), stasisPoints.join("、"));
  assert.ok(!stasisPoints.some((point) => /循经远端穴/.test(point)), stasisPoints.join("、"));
});

check("10.7 病历 7：网络来源写成「发布者《篇名》」——不带「--中国针灸学会官网」这类网页标题后缀、不带域名与网址；来源等级照写", () => {
  assert.equal(plan.webSourceLabel("中国针灸学会（caam.cn 科普之窗·科普知识）", "牙痛--中国针灸学会官网"), "中国针灸学会《牙痛》");
  assert.equal(plan.webSourceLabel("健康界转载", "偏头痛非药物防治中国专家共识|偏头痛|药物|防治|-健康界"), "《偏头痛非药物防治中国专家共识》");
  assert.equal(plan.webSourceLabel("甘肃中医药大学附属医院北院针灸科（官网·优势病种）", "面瘫（面神经炎）中医诊疗方案_优势病种_北院针灸科"), "甘肃中医药大学附属医院北院针灸科《面瘫（面神经炎）中医诊疗方案》");
  assert.equal(plan.webSourceLabel("A+医学百科（《中医外科学》教材电子书转载）", "中医外科学/瘾疹 - A+医学百科"), "《中医外科学》");
  assert.equal(plan.webSourceLabel("国家中医药管理局", "瘾疹（慢性荨麻疹）中医诊疗方案（试行版）"), "国家中医药管理局《瘾疹（慢性荨麻疹）中医诊疗方案（试行版）》", "正式题名不动（对照）");
  // 第四十五轮：括号里的文号、分号后的转载说明去掉，公文外壳去掉（甲方 100 例 C052、C093）。
  assert.equal(plan.webSourceLabel("国家中医药管理局（国中医药医政医管便函〔2015〕61号）", "胃疡等19个病种中医护理方案（试行）"), "国家中医药管理局《胃疡等19个病种中医护理方案（试行）》");
  assert.equal(plan.webSourceLabel("中华中医药学会皮肤科分会（共识）；甘肃省中医院张玉琴医生在好大夫在线转载", "荨麻疹（瘾疹）中医治疗专家共识_荨麻疹_治疗方式 - 好大夫在线"), "中华中医药学会皮肤科分会《荨麻疹（瘾疹）中医治疗专家共识》");
  assert.equal(plan.webSourceLabel("广东省中医药局办公室（粤中医办函〔2024〕18号），转载于江门市政府网附件", "关于印发《广东省2024年春季流感中医药治未病指引》的通知"), "广东省中医药局办公室《广东省2024年春季流感中医药治未病指引》");
  const ear = plan.textbookTreatmentPlan({ projectCode: "auricular", diseaseNames: ["牙痛"], westernNames: ["牙痛"], signedSyndromeText: "胃火牙痛", currentFacts: "牙痛3天" });
  const text = `${ear?.scheduleSuggestion}${ear?.protocolSource}`;
  // 第四十五轮起来源里的括注（栏目、文号）去掉，与上面 webSourceLabel 的第一条同一口径。
  assert.match(text, /中国针灸学会《牙痛》/, text);
  assert.doesNotMatch(text, /科普之窗/, text);
  assert.doesNotMatch(text, /caam|官网|https?:|--/, text);
  assert.match(ear.protocolSource, /频次来源：.*《牙痛》（B级）/);
});

// ── 11 第三轮 ─────────────────────────────────────────────────────────────────
const wrapRx = (reasoning) => `<!-- DIAGNOSIS_JSON_START -->\n${JSON.stringify(reasoning)}\n<!-- DIAGNOSIS_JSON_END -->`;
const readRx = (content) => JSON.parse(content.slice(content.indexOf("-->") + 3, content.lastIndexOf("<!--")).trim());
const elderlyLungSpleen = () => {
  const prior = signedPrior("虚劳", "肺脾两虚证", "肺气亏虚，卫外不固，腠理疏松易感外邪", "反复上呼吸道感染");
  prior.therapy = { overallPrinciple: "虚则补之", overallMethod: "补益肺气，健脾益气，固表止汗", subTherapies: [] };
  prior.pathogenesis.chain = [
    { nodeId: "P1", patientFact: "反复感冒1+年", syndromeEvidence: "平素伴易疲乏、短气自汗、声音低怯", pathogenesis: "肺气亏虚，卫外不固，腠理疏松易感外邪", therapyDirection: "补益肺气，固表止汗" },
    { nodeId: "P2", patientFact: "食欲下降，大便稀溏", syndromeEvidence: "反复感冒1+年", pathogenesis: "脾气亏虚，运化失司，气机不畅", therapyDirection: "健脾益气，和胃助运" },
  ];
  prior.pathogenesis.natureDifferentiation = { items: ["气虚"], rootDeficiency: ["肺气虚", "脾气虚"], branchExcess: [], basis: "脉象：脉虚弱", resolution: "resolved" };
  return prior;
};
const elderlyState = {
  chiefComplaint: "反复感冒1+年", patient: { sex: "女", age: 78 },
  symptoms: { 现病史: "近一年感冒约九次，每次持续约十天。平素伴易疲乏、短气自汗、声音低怯，食欲下降，进食稍多或滋腻则胃胀不适，小便清长，大便稀溏。" },
  safetyGate: { status: "needs_information", redFlags: [], candidateMode: "limited_dose", allowDosePrescription: false },
};

check("11.1 病历 5：模型提名的导引、灸法编出来是仅评估卡（交付面会去掉）；推拿按《推拿学》虚劳节给取穴与操作、背俞穴按本例肺脾两脏取（第二十七轮起交付，甲方 10.26「虚劳只给食疗」）；居家穴位保健仍要给", () => {
  const prescribe = { stage: "prescribe", nonPharma: { diet: "", lifestyle: "", emotion: "", acupointCare: null, precautions: ["推拿后注意保暖，避免受凉。", "饭后温服。"],
    tcmTreatments: [{ projectCode: "qigong_daoyin", targetRef: "P1" }, { projectCode: "moxibustion", targetRef: "P1" }, { projectCode: "tuina", targetRef: "P1" }] } };
  const out = readRx(cap.applyTcmTreatmentCapabilityPriority(wrapRx(prescribe), elderlyState, elderlyLungSpleen())).nonPharma;
  assert.ok(out.tcmTreatments.some((item) => cap.treatmentCardUndeliverable(item)), "夹具前提：有交付面会去掉的卡");
  const tuina = out.tcmTreatments.find((item) => item.projectCode === "tuina");
  assert.ok(tuina && !cap.treatmentCardUndeliverable(tuina), "推拿卡有取穴与教材操作，交付");
  assert.doesNotMatch(tuina.treatmentContent, /^治则/, tuina.treatmentContent);
  const points = tuina.suggestedSitesOrPoints.join("、");
  assert.match(points, /肺俞/); assert.match(points, /脾俞/);
  assert.doesNotMatch(points, /心俞|肝俞|配以/, `背俞穴只取本例两脏：${points}`);
  assert.match(out.acupointCare || "", /艾灸气海/, "仅评估的灸法卡不算医师已在灸");
  assert.deepEqual(out.precautions, ["推拿后注意保暖，避免受凉。", "饭后温服。"], "推拿卡交付，注意事项里的「推拿后…」保留");
  // 对照：会交付的卡上已有的穴，居家保健照旧不重复（遗尿的教材针刺卡取关元，居家按揉只剩气海）。
  const enuresis = elderlyLungSpleen();
  enuresis.overview.tcmDiseaseName = "遗尿";
  const enuresisState = { ...elderlyState, chiefComplaint: "夜间遗尿半年", symptoms: { 现病史: "夜间遗尿半年，平素易疲乏、短气自汗，食欲下降，大便稀溏" } };
  const withNeedle = { ...prescribe, nonPharma: { ...prescribe.nonPharma, tcmTreatments: [{ projectCode: "acupuncture", targetRef: "P1" }] } };
  const delivered = readRx(cap.applyTcmTreatmentCapabilityPriority(wrapRx(withNeedle), enuresisState, enuresis)).nonPharma;
  const needle = delivered.tcmTreatments.find((item) => item.projectCode === "acupuncture");
  assert.ok(needle && !cap.treatmentCardUndeliverable(needle) && needle.suggestedSitesOrPoints.some((site) => site.startsWith("关元")), "夹具前提：会交付的针刺卡取关元");
  assert.match(delivered.acupointCare || "", /按揉气海/, delivered.acupointCare);
  assert.doesNotMatch(delivered.acupointCare || "", /^按揉[^：]*关元/, `会交付的卡上已有关元时居家不再按揉（对照）：${delivered.acupointCare}`);
});

check("11.2 肺脾两虚证按概念对上教材虚劳节的肺气虚、脾气虚食疗（即《中医诊断学》脾肺气虚证）；字面对上的分型没有可给的方子时不换型（黄疸·热重于湿不落到「湿热留恋」）；心虚胆怯不对上只有泛称虚的分型（对照）", () => {
  const diet = (disease, syndrome, facts) => plan.textbookTreatmentPlan({ projectCode: "diet_therapy", diseaseNames: [disease], westernNames: [], signedSyndromeText: syndrome, currentFacts: facts });
  const lungSpleen = diet("虚劳", "肺脾两虚证", elderlyState.symptoms.现病史);
  assert.ok(lungSpleen, "应有虚劳食疗卡");
  assert.match(lungSpleen.treatmentContent, /^食疗原则：补益肺气。肺气虚：/, lungSpleen.treatmentContent);
  assert.equal(diet("黄疸", "热重于湿证", "身目俱黄，黄色鲜明，发热口渴，小便短少黄赤，大便秘结"), undefined);
  assert.equal(diet("心悸", "心虚胆怯证", "心悸不宁，善惊易恐，坐卧不安，少寐多梦"), undefined);
  const cards = cap.compileTcmTreatmentRecommendations([{ projectCode: "qigong_daoyin", targetRef: "P1" }, { projectCode: "moxibustion", targetRef: "P1" }, { projectCode: "tuina", targetRef: "P1" }],
    elderlyLungSpleen(), elderlyState);
  const dietCard = cards.find((item) => item.projectCode === "diet_therapy");
  assert.ok(dietCard && !cap.treatmentCardUndeliverable(dietCard), JSON.stringify(cards.map((item) => [item.projectCode, item.tailoringStatus])));
});

check("11.3 S046：胃火上逆「食疗原则：清胃泻火」不给白扁豆粥（白扁豆归补气药），给同型的白糖番茄；健脾益气的原则照给白扁豆（对照）", () => {
  assert.equal(plan.recipeContradictsDietPrinciple("白扁豆60g洗净，粳米100g洗净，放入锅内，加水适量", "清胃泻火，降逆止呃"), true);
  assert.equal(plan.recipeContradictsDietPrinciple("番茄120g，白糖适量。番茄用沸水浸烫后", "清胃泻火，降逆止呃"), false);
  assert.equal(plan.recipeContradictsDietPrinciple("白扁豆60g洗净，粳米100g洗净", "健脾益气"), false);
  assert.equal(plan.recipeContradictsDietPrinciple("马齿苋150g，粳米100g", "温中散寒"), true, "温中原则不给清热药（马齿苋）");
  const hiccup = plan.textbookTreatmentPlan({ projectCode: "diet_therapy", diseaseNames: ["呃逆"], westernNames: [], signedSyndromeText: "胃火上逆证", currentFacts: "呃声洪亮，口臭烦渴，喜冷饮，大便秘结" });
  assert.match(hiccup?.treatmentContent || "", /胃火上逆：白糖番茄/, hiccup?.treatmentContent);
  assert.doesNotMatch(hiccup.treatmentContent, /白扁豆/);
});

check("11.4 卡片去孕哺字样时谓语留下：「糖尿病、慢性肾病、孕期哺乳期及正在服用抗凝药者请先咨询医生」不剩「糖尿病、慢性肾病。」；「孕妇腹部及腰骶部不宜施灸」去掉后谓语接回；没有连词的整项去掉（对照）", () => {
  assert.equal(cap.populationCardNote === undefined, false);
  assert.equal(plan.cardTextForPopulation("仅作饮食调养，不替代药物治疗；对方中食材过敏者不用，糖尿病、慢性肾病、孕期哺乳期及正在服用抗凝药者请先咨询医生。", false),
    "仅作饮食调养，不替代药物治疗；对方中食材过敏者不用，糖尿病、慢性肾病、正在服用抗凝药者请先咨询医生。");
  assert.equal(plan.cardTextForPopulation("禁忌：颜面部、大血管部位、孕妇腹部及腰骶部不宜施灸；不在饭前空腹或饭后立即施灸。", false),
    "禁忌：颜面部、大血管部位不宜施灸；不在饭前空腹或饭后立即施灸。");
  assert.equal(plan.cardTextForPopulation("禁忌：耳部炎症、破溃、冻伤部位禁用；妊娠期禁用；单耳为宜。", false), "禁忌：耳部炎症、破溃、冻伤部位禁用；单耳为宜。");
  assert.equal(plan.cardTextForPopulation("出血倾向、抗凝用药、妊娠相关穴位、局部感染和晕针史", false), "出血倾向、抗凝用药、局部感染和晕针史");
  const text = "仅作饮食调养，不替代药物治疗；对方中食材过敏者不用，糖尿病、慢性肾病、孕期哺乳期及正在服用抗凝药者请先咨询医生。";
  assert.equal(plan.cardTextForPopulation(text, true), text, "育龄女性照写（对照）");
});

check("11.5 S143 丹毒：病历写到破溃时卡上写「取穴避开皮损」，同一张卡不再列阿是穴；病历没有破损时照列（对照）", () => {
  const prior = signedPrior("丹毒", "湿热毒蕴证", "湿热毒邪蕴结下肢肌肤，气血壅滞", "下肢丹毒");
  const present = (skin) => `2天前左足趾缝搔抓${skin}后，左小腿前内侧出现一片红斑，边界清楚，局部肿胀、灼热、疼痛，伴发热，体温最高38.3℃`;
  const needle = (skin) => compile(prior, "左小腿红肿热痛2天", present(skin), [{ projectCode: "acupuncture", targetRef: "P1" }], { sex: "男", age: 57 })
    .find((item) => item.projectCode === "acupuncture");
  const broken = needle("破溃");
  assert.match(broken?.techniqueBoundary || "", /取穴避开皮损/);
  assert.ok(!broken.suggestedSitesOrPoints.some((site) => /阿是穴/.test(site)), broken.suggestedSitesOrPoints.join("、"));
  assert.ok(!broken.pointProvenance.some((record) => /阿是穴/.test(record.point)));
  // 第七十一轮（团队 2026-12-01 审核 D083）：皮肤没破但患处正红肿热痛的丹毒同样不在患处取阿是穴
  //（《刺法灸法学》「皮肤有感染…的部位不宜针刺」，localInflammationRecorded）；远端穴照留，卡不因此消失。此前这里钉的是「没有破损时照列」。
  const intact = needle("瘙痒");
  assert.ok(intact && !intact.suggestedSitesOrPoints.some((site) => /阿是穴/.test(site)), intact?.suggestedSitesOrPoints.join("、"));
  assert.ok(intact.suggestedSitesOrPoints.length >= 2, "远端与循经穴照留");
  // 蛇串疮水疱破溃：教材「皮损局部阿是穴用围刺法」是在皮损周围下针，阿是穴照列；同句的「阿是穴散刺出血后加拔火罐」去掉、围刺留下。
  const zoster = compile(signedPrior("蛇串疮", "肝经郁热证", "肝经郁热，外发肌肤", "带状疱疹"), "右胁肋部疱疹疼痛3天",
    "右胁肋部簇集水疱，灼热刺痛，部分水疱破溃", [{ projectCode: "acupuncture", targetRef: "P1" }], { sex: "男", age: 52 })
    .find((item) => item.projectCode === "acupuncture");
  assert.match(zoster?.techniqueBoundary || "", /围刺/, zoster?.techniqueBoundary);
  assert.doesNotMatch(zoster.techniqueBoundary, /散刺出血|点刺出血/);
  assert.ok(zoster.suggestedSitesOrPoints.some((site) => /阿是穴/.test(site)), "围刺时阿是穴照列");
});

check("11.6 S067 石淋：教材淋证节的「石淋」证名不带病性字，按字面对上，加秩边、水道、委阳；没对上证型时只写「按病取基本穴：…」，不写「（本例证型在教材中没有对应的配穴）」", () => {
  const stone = acupuncture({ diseaseNames: ["淋证"], westernNames: ["输尿管结石"], signedSyndromeText: "石淋", currentFacts: "排尿时尿道涩痛，有时尿到一半突然中断，小腹拘急，尿中见细小砂粒样物，尿色淡红" });
  assert.ok(["秩边", "水道", "委阳"].every((point) => names(stone).includes(point)), names(stone).join("、"));
  assert.match(stone.treatmentContent, /本例属石淋/);
  const none = acupuncture({ diseaseNames: ["淋证"], westernNames: [], signedSyndromeText: "肾阴亏虚证", currentFacts: "小便频急，腰酸" });
  assert.equal(none?.treatmentContent, "取膀胱的背俞穴、募穴为主。", none?.treatmentContent);
  // 字面规则只给证名不带病性字的分型：已签名「气虚证」不因字面包含而对上中风的「气虚络瘀」「气虚血瘀」（缺「瘀」，对照）。
  const stroke = acupuncture({ diseaseNames: ["中风"], westernNames: [], signedSyndromeText: "气虚证", currentFacts: "右侧半身不遂，肢体软弱，偏身麻木，气短乏力，面色淡白" });
  assert.ok(!(stroke?.points || []).some((point) => /瘀/.test(point.syndromeLabel || "")), (stroke?.points || []).map((point) => `${point.name}:${point.syndromeLabel || ""}`).join("、"));
  // 证名里有病性字的照旧按概念对（对照）：热淋不因字面规则多出别的证型。
  const heat = acupuncture({ diseaseNames: ["淋证"], westernNames: [], signedSyndromeText: "热淋", currentFacts: "小便短数，灼热刺痛，尿色黄赤" });
  assert.ok(names(heat).includes("委中") && !names(heat).includes("委阳"), names(heat).join("、"));
});

check("11.7 病性属热（受治理病性词表，含暑）不灸：暑湿伤表证的感冒卡疗程去掉「灸5分钟」、灸法项目不进候选；风寒、寒热错杂、命门火衰照常（对照）", () => {
  const schedule = "留针15分钟，灸5分钟。上述方法均为每日1次（中国针灸学会《普通感冒》）。";
  assert.equal(plan.cardSentencesMatchedToSyndrome(schedule, ["感冒"], "暑湿伤表证"), "留针15分钟。上述方法均为每日1次（中国针灸学会《普通感冒》）。");
  assert.equal(plan.cardSentencesMatchedToSyndrome(schedule, ["感冒"], "风寒束表证"), schedule);
  assert.equal(plan.moxibustionUnsuitableForSyndrome("热重于湿证"), true);
  assert.equal(plan.moxibustionUnsuitableForSyndrome("寒热错杂证"), false);
  assert.equal(plan.moxibustionUnsuitableForSyndrome("命门火衰证"), false);
  const summer = signedPrior("感冒", "暑湿伤表证", "暑湿外束卫表，湿困清阳不展", "急性上呼吸道感染");
  // 病历里不写热象字样（发热、舌红、苔黄…）时也不灸：判据是已签名证候的病性。
  assert.ok(cap.tcmTreatmentProjectExclusionReason("moxibustion", summer, { chiefComplaint: "头身困重2天", symptoms: { 现病史: "头身困重，胸闷，汗出不畅，鼻塞" }, patient: { sex: "男", age: 30 } }));
  const cold = signedPrior("感冒", "风寒束表证", "风寒束表，卫阳被遏", "急性上呼吸道感染");
  assert.equal(cap.tcmTreatmentProjectExclusionReason("moxibustion", cold, { chiefComplaint: "恶寒2天", symptoms: { 现病史: "恶寒重，鼻塞流清涕" }, patient: { sex: "男", age: 30 } }), undefined);
});

check("11.8 病历 5 的食疗卡看本次饮食调护与处方：饮食栏「忌生冷肥甘」时不选猪肺粥，处方已有黄芪时不选黄芪黑豆汤，落到脾气虚的薯蓣拨粥（薯蓣即山药）；不限制时照教材第一方（对照）", () => {
  const herbs = ["黄芪", "人参", "白术", "防风", "当归", "陈皮", "升麻", "柴胡", "炙甘草"].map((name) => ({ name, dose: "10g", role: "臣" }));
  const prescribe = (diet, herbList) => ({ stage: "prescribe", formula: { candidates: [{ name: "补中益气汤合玉屏风散加减", herbs: herbList }] },
    nonPharma: { diet, lifestyle: "", emotion: "", acupointCare: null, precautions: [], tcmTreatments: [{ projectCode: "diet_therapy", targetRef: "P1" }] } });
  const dietCard = (diet, herbList) => readRx(cap.applyTcmTreatmentCapabilityPriority(wrapRx(prescribe(diet, herbList)), elderlyState, elderlyLungSpleen()))
    .nonPharma.tcmTreatments.find((item) => item.projectCode === "diet_therapy")?.treatmentContent || "";
  assert.match(dietCard("饮食宜清淡易消化，忌生冷肥甘。", herbs), /脾气虚：薯蓣拨粥/, dietCard("饮食宜清淡易消化，忌生冷肥甘。", herbs));
  assert.match(dietCard("饮食宜清淡易消化，忌生冷肥甘。", herbs.filter((herb) => herb.name !== "黄芪")), /肺气虚：黄芪黑豆汤/, "处方没有黄芪时照给（对照）");
  assert.match(dietCard("可适当进食富有营养的食物。", herbs.filter((herb) => herb.name !== "黄芪")), /肺气虚：猪肺粥/, "饮食栏不要求清淡时照教材第一方（对照）");
  // 生姜、干姜这类作调料的普通食物与处方重了不算（呕吐·脾胃虚寒的姜茶饮照给）；真正的药味重了才换（对照）。
  const vomit = (prescribed) => plan.textbookTreatmentPlan({ projectCode: "diet_therapy", diseaseNames: ["呕吐"], westernNames: [], signedSyndromeText: "脾胃虚寒证",
    currentFacts: "饮食稍多即吐，时作时止，面色㿠白，倦怠乏力，喜暖恶寒，四肢不温，大便溏薄", herbAlreadyPrescribed: (herb) => prescribed.includes(herb) })?.treatmentContent || "";
  assert.match(vomit(["干姜", "生姜", "人参"]), /姜茶饮/, vomit(["干姜", "生姜", "人参"]));
  assert.equal(plan.recipeUsesOnlyFoodSafeIngredients("生薯蓣（山药）150g，白面粉80g，葱、生姜、红糖各适量。"), true);
  assert.equal(plan.dietAdviceAvoidsRichFood("饮食宜清淡易消化"), true);
  assert.equal(plan.recipeHasRichIngredient("猪肺500g洗净"), true);
  assert.equal(plan.recipeHasRichIngredient("猪苓10g"), false);
});

console.log(JSON.stringify({ suite: "test-r1019-cards", cases, failed: failures.length, failures }, null, 2));
if (failures.length > 0) process.exit(1);
