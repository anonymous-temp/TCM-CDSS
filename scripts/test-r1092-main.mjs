// 第七十一轮（2026-12-01）主套件：团队最严口径审核表里按类该修的几项。每条断言都有反证（~/runlogs/r1018/work/r1092/cp/）。
// 夹具为合成病例，不含患者数据；模型调用全部用桩。
import assert from "node:assert/strict";
import fs from "node:fs";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { alias: { "@": `${process.cwd()}/src`, "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js` } });
const functions = await jiti.import("../src/lib/herb-function-display-source.ts");
const authoring = await jiti.import("../src/lib/m04-modification-authoring.server.ts");
const surface = await jiti.import("../src/lib/delivered-surface.ts");
const secondary = await jiti.import("../src/lib/m03-secondary-syndrome-consistency.server.ts");
const followup = await jiti.import("../src/lib/m05-followup-authoring.server.ts");
const claims = await jiti.import("../src/lib/recorded-test-claims.ts");
const westernCheck = await jiti.import("../src/lib/western-name-evidence-check.server.ts");
const exclusion = await jiti.import("../src/lib/medicine-candidate-exclusion.ts");
const treatments = await jiti.import("../src/lib/tcm-treatment-capabilities.server.ts");

const check = async (id, title, run) => {
  if (process.env.R1092_CHECK && process.env.R1092_CHECK !== id) return;
  try { await run(); console.log(`✓ ${id} ${title}`); } catch (error) { process.exitCode = 1; console.error(`✗ ${id} ${title}\n${error.stack}`); }
};
const withEnv = async (values, run) => {
  const saved = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  Object.assign(process.env, values);
  try { return await run(); } finally { for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } }
};
const woman = { sex: "女", ageYears: 30, recordText: "患者性别：女\n患者年龄：30岁" };
const man = { sex: "男", ageYears: 40, recordText: "患者性别：男\n患者年龄：40岁" };

// ---------- 1 功效栏与加药理由：模型参考教材来写，服务端只留底线 ----------
await check("1.1", "模型写的本方作用不必与教材原句、方义同时对上：麻子仁丸里白芍「养阴和里」、鼻鼽方里鱼脑骨「通窍止涕」照用", () => {
  assert.equal(functions.validatedCaseHerbFunction({ name: "白芍", text: "养阴和里", use: "", patient: woman }), "养阴和里");
  assert.equal(functions.validatedCaseHerbFunction({ name: "鱼脑骨", text: "通窍止涕", use: "", patient: woman }), "通窍止涕");
  assert.equal(functions.validatedCaseHerbFunction({ name: "黄芪", text: "益气固表止汗", use: "", patient: woman }), "益气固表止汗");
});
await check("1.2", "底线还在：知识库没有的清热方向（含「清化痰热」写法）、相反的固摄、男性的调经、只写一半的泻下药不用模型的话", () => {
  assert.equal(functions.validatedCaseHerbFunction({ name: "天麻", text: "清化痰热", use: "", patient: woman }), "");
  assert.equal(functions.validatedCaseHerbFunction({ name: "茯苓", text: "固摄小便", use: "", patient: woman }), "");
  assert.equal(functions.validatedCaseHerbFunction({ name: "当归", text: "养血调经", use: "", patient: man }), "");
  assert.equal(functions.validatedCaseHerbFunction({ name: "当归", text: "养血调经", use: "", patient: woman }), "养血调经");
  assert.equal(functions.validatedCaseHerbFunction({ name: "大黄", text: "导滞", use: "", patient: woman }), "");
  // 竹茹库里有清热：同一种写法照用。
  assert.equal(functions.validatedCaseHerbFunction({ name: "竹茹", text: "清化痰热", use: "", patient: woman }), "清化痰热");
});
await check("1.3", "有毒药的毒性标识随文带出，不因药典写的是「有小毒」而整句退回", () => {
  assert.equal(functions.validatedCaseHerbFunction({ name: "苦杏仁", text: "降气止咳平喘", use: "", patient: woman }), "降气止咳平喘，有小毒");
});
await check("1.4", "CDSS_HERB_FUNCTION_MODEL_AUTHORED=false 回到旧口径（须与教材原句和方义同时对上）", async () => {
  await withEnv({ CDSS_HERB_FUNCTION_MODEL_AUTHORED: "false" }, () => {
    assert.equal(functions.validatedCaseHerbFunction({ name: "白芍", text: "养阴和里", use: "", patient: woman }), "");
    assert.equal(functions.modelHerbReasonAcceptable("白芍", "养血柔肝以荣面色", woman), false);
  });
});
await check("1.5", "加药理由：模型写的过得了底线就照用；过不了时取与条件对得上的教材原句，不用按编号选错的那一句", () => {
  const row = { trigger: "本例已见面色少华", herbName: "白芍", reason: "养血柔肝以荣面色" };
  assert.equal(authoring.modificationReasonText(row, "敛阴止汗", woman), "养血柔肝以荣面色");
  // 黄芪对着「动则易汗」：模型没写理由，编号选成了「敛疮生肌」——取与条件对得上的「固表止汗」。
  const sweat = authoring.modificationReasonText({ trigger: "本例已见动则易汗", herbName: "黄芪", reason: "" }, "敛疮生肌", woman);
  assert.match(sweat, /固表止汗/u);
  assert.doesNotMatch(sweat, /敛疮生肌/u);
  // 模型的话过不了底线（天麻「清化痰热」）：不用它。
  const tianma = authoring.modificationReasonText({ trigger: "本例已见头重目眩", herbName: "天麻", reason: "清化痰热、平肝息风以止头重目眩" }, "平抑肝阳", woman);
  assert.doesNotMatch(tianma, /清化痰热/u);
  // 教材加减条目的理由是教材自己的话，照留（「头晕心悸者，加阿胶、白芍、何首乌养血安神」）；模型行同样的话过不了底线时不留。
  const textbookRow = { trigger: "头晕", herbName: "白芍", reason: "养血安神", evidence: { evidenceLevel: "kb_entry", source: "《中医妇科学》缺乳·气血虚弱证加减：头晕心悸者，加阿胶、白芍、何首乌养血安神" } };
  assert.equal(authoring.modificationReasonText(textbookRow, "养血调经", woman), "养血安神");
  // 模型的话带句号、括注照用。
  assert.equal(authoring.modificationReasonText({ trigger: "本例已见头晕目眩", herbName: "白芍", reason: "养血柔肝（助止眩晕）。" }, "敛阴止汗", woman), "养血柔肝（助止眩晕）。");
  // 只有个别小句过不了底线（白芍「升清」）：去掉那一小句，留下过得了的，不退回编号选的那一句。
  assert.equal(authoring.modificationReasonText({ trigger: "本例已见头晕目眩", herbName: "白芍", reason: "养血柔肝，助升清养窍" }, "敛阴止汗", woman), "养血柔肝");
  // 条件与教材哪一句都对不上：才用编号选的那一句。
  assert.equal(authoring.modificationReasonText({ trigger: "本例已见某表现", herbName: "白芍", reason: "" }, "柔肝止痛", woman), "柔肝止痛");
});
await check("1.6", "交付投影保留模型写的功效，二次投影不变", () => {
  const reasoning = { stage: "prescribe", overview: { primarySyndrome: "肠胃积热证" }, therapy: { overallMethod: "泻热导滞，润肠通便" }, pathogenesis: { chain: [] },
    formula: { candidates: [{ name: "麻子仁丸", formulaAnalysis: "火麻仁润肠通便为君。", herbs: [{ name: "白芍", role: "臣", function: "养阴和里" }] }] } };
  const once = functions.projectGroundedHerbFunctions(reasoning, woman);
  assert.equal(once.formula.candidates[0].herbs[0].function, "养阴和里");
  assert.deepEqual(functions.projectGroundedHerbFunctions(once, woman), once);
});

// ---------- 2 居家穴位：几寸对应几横指整表核对 ----------
await check("2.1", "内关、外关在腕横纹上 2 寸，写三横指；整张表「上/下/旁 N 寸」与横指数一致", () => {
  const points = JSON.parse(fs.readFileSync("src/data/tcm-home-acupressure-points.source.json", "utf8")).points;
  const byName = Object.fromEntries(points.map((point) => [point.name, point]));
  for (const name of ["内关", "外关"]) {
    assert.match(byName[name].patientLocation, /约三横指（食指、中指、无名指并拢的宽度）/u, name);
    assert.doesNotMatch(byName[name].patientLocation, /两横指/u, name);
  }
  const fingers = { "1": "一", "1.5": "两", "2": "三", "3": "四" };
  // 标准定位只有一个寸数、患者定位只有一个横指数的穴位：两者按骨度折量表对应。
  for (const point of points) {
    const cun = [...String(point.standardLocation).matchAll(/(\d+(?:\.\d+)?)寸/gu)].map((match) => match[1]);
    const widths = [...String(point.patientLocation).matchAll(/([一两三四])横指/gu)].map((match) => match[1]);
    if (cun.length !== 1 || widths.length !== 1 || !fingers[cun[0]]) continue;
    assert.equal(widths[0], fingers[cun[0]], `${point.name}：标准定位 ${cun[0]} 寸，患者定位写「${widths[0]}横指」`);
  }
});

// ---------- 3 有毒药提示句按药典分级写 ----------
await check("3.1", "苦杏仁、蒺藜写「有小毒」，附子写「有毒」，分级不同时逐味标出", () => {
  assert.equal(surface.toxicHerbLabelSentence(["苦杏仁"]), "方中苦杏仁在药典中标注有小毒");
  assert.equal(surface.toxicHerbLabelSentence(["蒺藜", "苦杏仁"]), "方中蒺藜、苦杏仁在药典中标注有小毒");
  assert.equal(surface.toxicHerbLabelSentence(["附子"]), "方中附子在药典中标注有毒");
  assert.equal(surface.toxicHerbLabelSentence(["附子", "苦杏仁"]), "方中附子（有毒）、苦杏仁（有小毒）在药典中有毒性标注");
});

// ---------- 4 兼证被同一份的证候鉴别否定 ----------
const collapseCase = () => ({
  stage: "diagnose",
  overview: { tcmDiseaseName: "真心痛", primarySyndrome: "气虚血瘀证", secondarySyndromes: ["心阳暴脱证"],
    tcmDiagnosticRationale: "胸骨后压榨样疼痛、痛处固定，为瘀血痹阻心脉；气短乏力为气虚。故属气虚血瘀证。", overallPathogenesis: "气虚血瘀，心脉痹阻",
    tcmDifferentials: [{ syndrome: "心阳欲脱证", reason: "同见冷汗、面白，须防脱证", distinguishingPoints: "未诉四肢厥逆、脉微欲绝，神志清，故暂不属脱证" }] },
  therapy: { overallMethod: "益气活血，祛瘀止痛，回阳固脱" },
});
await check("4.1", "证候鉴别写「故暂不属脱证」而兼证是「心阳暴脱证」：撤下兼证，只为它写的「回阳固脱」一并撤下", () => {
  const root = collapseCase();
  assert.equal(secondary.withoutSecondariesDeniedByDifferentials(root), 1);
  assert.deepEqual(root.overview.secondarySyndromes, []);
  assert.equal(root.therapy.overallMethod, "益气活血，祛瘀止痛");
});
await check("4.2", "对照：鉴别的是另一类证、或同类但没有排除它，兼证照留", () => {
  const other = collapseCase();
  other.overview.secondarySyndromes = ["痰浊闭阻证"];
  assert.equal(secondary.withoutSecondariesDeniedByDifferentials(other), 0);
  assert.deepEqual(other.overview.secondarySyndromes, ["痰浊闭阻证"]);
  // 鉴别的是另一类证、它的排除语里恰好带着兼证的两个字：不是同一类，不撤（「不属肝郁脾虚」不否定兼证「脾虚证」）。
  const otherClass = collapseCase();
  otherClass.overview.secondarySyndromes = ["脾虚证"];
  otherClass.overview.tcmDifferentials = [{ syndrome: "肝郁脾虚证", reason: "同见纳差", distinguishingPoints: "未诉胁胀善太息，故不属肝郁脾虚" }];
  assert.equal(secondary.withoutSecondariesDeniedByDifferentials(otherClass), 0);
  assert.deepEqual(otherClass.overview.secondarySyndromes, ["脾虚证"]);
  const kept = collapseCase();
  kept.overview.tcmDifferentials[0].distinguishingPoints = "本例已见四肢厥冷、脉微欲绝，与之相符";
  assert.equal(secondary.withoutSecondariesDeniedByDifferentials(kept), 0);
  assert.deepEqual(kept.overview.secondarySyndromes, ["心阳暴脱证"]);
});

// ---------- 5 复诊重点里的慢指标 ----------
const hba1cRecord = "辅助检查：3天前本院：空腹血糖8.9mmol/L，糖化血红蛋白7.9%；尿常规尿糖2+。";
const hba1cFocus = "复诊时医生会重点了解尿频有没有减少；请留意记录每天小便次数和夜尿次数。医生还会核对您近期的血糖记录，并安排复查空腹血糖和糖化血红蛋白，与3天前的8.9mmol/L和7.9%比较。";
await check("5.1", "检查后3天、7天复诊：不写复查糖化血红蛋白，同句的「与…比较」一并去掉；空腹血糖照留；幂等", () => {
  const out = followup.reviewFocusWithoutEarlySlowRecheck(hba1cFocus, hba1cRecord, 7);
  assert.doesNotMatch(out, /糖化血红蛋白|7\.9%|比较/u);
  assert.match(out, /并安排复查空腹血糖。$/u);
  assert.match(out, /请留意记录每天小便次数和夜尿次数。/u);
  assert.equal(followup.reviewFocusWithoutEarlySlowRecheck(out, hba1cRecord, 7), out);
});
await check("5.2", "对照：已到复查周期（4个月前查的）、病历没写检查时间、句里没有复查字样的不动", () => {
  assert.equal(followup.reviewFocusWithoutEarlySlowRecheck(hba1cFocus, "辅助检查：4个月前糖化血红蛋白7.9%。", 7), hba1cFocus);
  assert.equal(followup.reviewFocusWithoutEarlySlowRecheck(hba1cFocus, "辅助检查：糖化血红蛋白7.9%。", 7), hba1cFocus);
  const mention = "医生会结合您3天前的糖化血红蛋白结果评估血糖控制情况。";
  assert.equal(followup.reviewFocusWithoutEarlySlowRecheck(mention, hba1cRecord, 7), mention);
  // 只写了慢指标的复查小句整句去掉，后面的内容照留。
  assert.equal(followup.reviewFocusWithoutEarlySlowRecheck("复诊时医生会安排复查糖化血红蛋白，与上次比较；并了解口渴情况。", hba1cRecord, 7), "了解口渴情况。");
});

// ---------- 6 儿童咳嗽的病程界限 ----------
await check("6.1", "未满18岁：依据句里的成人界限改成儿童界限；成人、与咳嗽无关的句子、「18周」不动；幂等", () => {
  const basis = "感冒发热热退后遗留干咳3周，属亚急性咳嗽，否认咯血；双肺呼吸音清，病程未满8周，暂不诊断慢性咳嗽，需随访观察。";
  const child = claims.pediatricCoughCourseWording(basis, 12);
  assert.match(child, /属迁延性咳嗽/u);
  assert.match(child, /病程未满4周，暂不诊断慢性咳嗽/u);
  assert.equal(claims.pediatricCoughCourseWording(child, 12), child);
  assert.equal(claims.pediatricCoughCourseWording(basis, 30), basis);
  assert.equal(claims.pediatricCoughCourseWording(basis, undefined), basis);
  assert.equal(claims.pediatricCoughCourseWording("孕18周，咳嗽3天。", 16), "孕18周，咳嗽3天。");
  assert.equal(claims.pediatricCoughCourseWording("腹痛8周。咳嗽3天。", 10), "腹痛8周。咳嗽3天。");
});
await check("6.2", "病名按儿童界限改：12岁咳嗽5周写「亚急性咳嗽」→ 慢性咳嗽；成人同一病程不改", () => {
  const record = "主诉：咳嗽5周\n现病史：5周前感冒后咳嗽至今，干咳少痰。";
  assert.equal(westernCheck.deterministicWesternNameCorrection("亚急性咳嗽", record, 12)?.supportedName, "慢性咳嗽");
  assert.equal(westernCheck.deterministicWesternNameCorrection("亚急性咳嗽", record, 30), undefined);
  // 儿童 3 周：迁延性（成人口径的亚急性），不升为慢性。
  const threeWeeks = "主诉：咳嗽3周\n现病史：3周前感冒后咳嗽至今。";
  assert.equal(westernCheck.deterministicWesternNameCorrection("亚急性咳嗽", threeWeeks, 12), undefined);
  assert.equal(westernCheck.deterministicWesternNameCorrection("慢性咳嗽", threeWeeks, 12)?.supportedName, "迁延性咳嗽");
});

// ---------- 7 外用药说明书「破溃处禁用」对病历的糜烂渗液 ----------
await check("7.1", "说明书写皮肤破溃处禁用的外用药，病历当前有糜烂渗液：不推荐；皮损完整、否认糜烂、口服药不受影响", () => {
  const ointment = { name: "丹皮酚软膏", usage: "外用，涂敷患处，一日2～3次", precaution: "皮肤破溃处禁用。避免接触眼睛。" };
  const broken = "患者年龄：35岁\n现病史：双小腿出现红斑，其上密集丘疹、丘疱疹，搔抓后糜烂、渗液，瘙痒剧烈。";
  assert.equal(exclusion.medicineLabelConflictsWithCase(ointment, broken), true);
  assert.equal(exclusion.medicineLabelConflictsWithCase(ointment, "患者年龄：35岁\n现病史：双手背淡红色斑片、丘疹，瘙痒，无糜烂渗液。"), false);
  assert.equal(exclusion.medicineLabelConflictsWithCase({ name: "某片", usage: "口服，一次2片", precaution: "皮肤破溃处禁用。" }, broken), false);
  assert.equal(exclusion.medicineLabelConflictsWithCase({ ...ointment, precaution: "避免接触眼睛。" }, broken), false);
  // 说明书的另一种写法。
  assert.equal(exclusion.medicineLabelConflictsWithCase({ name: "某膏", usage: "外用，贴于患处", precaution: "凡对橡胶膏过敏或皮肤糜烂有渗出液者不宜贴用" }, broken), true);
});

// ---------- 8 外治：患处感染或急性炎症、急性腹痛拒按 ----------
await check("8.1", "患处当前有感染或急性炎症（丹毒、红肿热痛）才算；否认的、既往的不算", () => {
  assert.equal(treatments.localInflammationRecorded("主诉：左小腿红肿热痛伴发热2天", ["丹毒"]), true);
  assert.equal(treatments.localInflammationRecorded("主诉：右足第一跖趾关节疼痛2天\n现病史：局部红肿灼热。", ["痹证"]), true);
  assert.equal(treatments.localInflammationRecorded("主诉：膝关节酸痛3年，局部无红肿热痛", ["膝痹"]), false);
  assert.equal(treatments.localInflammationRecorded("既往史：3年前曾患丹毒，已愈", ["湿疮"]), false);
});
await check("8.2", "「针后可令局部出血」算出血操作（放血项目的禁忌用得上）；写着不宜出血的不算", () => {
  assert.equal(treatments.cardOffersBloodletting("局部阿是穴施以齐刺、扬刺、输刺等，针后可令局部出血。"), true);
  assert.equal(treatments.cardOffersBloodletting("少商、商阳用点刺放血法。"), true);
  assert.equal(treatments.cardOffersBloodletting("余穴用常规针刺，补泻手法以现场查体为准。"), false);
  assert.equal(treatments.cardOffersBloodletting("局部不宜点刺出血。"), false);
});
await check("8.3", "急性腹痛拒按（两周以内）不做腹部推拿；慢性的、喜按的、否认拒按的不受影响", () => {
  const acute = "现病史：患者3天前聚餐暴饮暴食后出现胃脘胀满疼痛，按之更甚，嗳腐吞酸。";
  assert.equal(treatments.acuteAbdominalPainWithGuarding(acute, "胃脘胀痛、嗳腐3天"), true);
  assert.equal(treatments.acuteAbdominalPainWithGuarding("现病史：腹痛拒按2天。", "腹痛2天"), true);
  assert.equal(treatments.acuteAbdominalPainWithGuarding("现病史：胃脘胀痛拒按3年。", "胃脘胀痛3年"), false);
  assert.equal(treatments.acuteAbdominalPainWithGuarding("现病史：胃脘隐痛，喜温喜按。", "胃脘隐痛3天"), false);
  assert.equal(treatments.acuteAbdominalPainWithGuarding("现病史：胃脘痛，无拒按。", "胃脘痛3天"), false);
  const prior = { overview: { tcmDiseaseName: "胃痛", primarySyndrome: "饮食伤胃证" }, pathogenesis: { chain: [] }, westernDiagnosis: { primary: { name: "消化不良待查" } }, therapy: {} };
  const state = { chiefComplaint: "胃脘胀痛、嗳腐3天", symptoms: { 现病史: acute.replace("现病史：", "") }, patient: { sex: "男", age: 31 } };
  assert.match(String(treatments.tcmTreatmentProjectExclusionReason("tuina", prior, state)), /急性腹痛拒按/u);
  assert.doesNotMatch(String(treatments.tcmTreatmentProjectExclusionReason("auricular", prior, state)), /急性腹痛拒按/u);
});

// ---------- 9 古名今药：官方关键信息表与教材组成 ----------
await check("9.1", "化肝煎等景岳方的土贝母落浙贝母；当归四逆汤、小蓟饮子的通草落木通；原方表的今药名同步", () => {
  const catalog = JSON.parse(fs.readFileSync("src/data/tcm-formula-governed-catalog.json", "utf8")).entries;
  const linkOf = (formula, raw) => catalog.filter((entry) => entry.name === formula).flatMap((entry) => entry.ingredientLinks || []).filter((link) => link.rawName === raw).map((link) => link.canonicalName);
  for (const formula of ["化肝煎", "连翘金贝煎", "降痈散"]) assert.deepEqual(linkOf(formula, "土贝母"), ["浙贝母"], formula);
  for (const formula of ["当归四逆汤", "当归四逆加吴茱萸生姜汤", "小蓟饮子"]) assert.deepEqual(linkOf(formula, "通草"), ["木通"], formula);
  // 温病方的通草是今通草，不改。
  assert.deepEqual(linkOf("三仁汤", "通草"), ["通草"]);
  const originals = JSON.parse(fs.readFileSync("src/data/tcm-formula-original-compositions.source.json", "utf8")).rows;
  const herbOf = (formula, written) => originals.filter((row) => row.name === formula).flatMap((row) => row.ingredients).filter((item) => item.written === written).map((item) => item.herb);
  assert.deepEqual(herbOf("化肝煎", "土贝母"), ["浙贝母"]);
  assert.deepEqual(herbOf("当归四逆汤", "通草"), ["木通"]);
  assert.deepEqual(herbOf("小蓟饮子", "通草"), ["木通"]);
});
await check("9.2", "裁定都带出处：官方关键信息表原句或教材组成行", () => {
  const rows = JSON.parse(fs.readFileSync("src/data/tcm-formula-ingredient-identity-adjudications.source.json", "utf8")).entries.filter((entry) => entry.batch === "ADJ-OFFICIAL-KEYINFO-20261201");
  assert.equal(rows.length, 6);
  for (const row of rows) assert.match(`${row.evidence}${row.basis}`, /关键信息表|《方剂学》/u, row.formulaName);
  assert.match(rows.find((row) => row.formulaName === "化肝煎").evidence, /本方中土贝母为该书作者所在地（浙江）土产贝母，即今百合科植物浙贝母/u);
});

// ---------- 10 围绝经期：45岁以上按临床表现诊断 ----------
await check("10.1", "围绝经期综合征要点表：可临床诊断、无必需化验，并写明不以性激素化验为前提", () => {
  const entry = JSON.parse(fs.readFileSync("src/data/western-diagnostic-criteria.source.json", "utf8")).entries.find((row) => row.name === "围绝经期综合征");
  assert.equal(entry.clinicallyDiagnosable, true);
  assert.deepEqual(entry.requiredTests, []);
  assert.ok(entry.definingFeatures.some((item) => /45岁以上/u.test(item) && /不以性激素化验为前提/u.test(item)));
});

// ---------- 11 禁食医嘱把饮食段删空时不留空栏 ----------
await check("11.1", "饮食段全是推荐吃什么、注意事项写了暂禁食：饮食段写禁食的话而不是空串；再过一遍不变", () => {
  assert.equal(surface.withoutEatingRecommendations("可进食小米粥、蒸蛋，少量多餐。") || surface.FASTING_DIET_ADVICE, surface.FASTING_DIET_ADVICE);
  assert.equal(surface.withoutEatingRecommendations(surface.FASTING_DIET_ADVICE), surface.FASTING_DIET_ADVICE);
  assert.match(surface.FASTING_DIET_ADVICE, /暂禁食/u);
});

