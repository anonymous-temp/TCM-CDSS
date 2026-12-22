#!/usr/bin/env node
/**
 * 第一一四轮第三批（2026-12-22）：服务端自己写坏的句子，按成因改在写坏它的那一处。
 * 量法：461 份真实流量的交付文字逐句过一遍「读得通吗」（47,428 句），残缺的回查模型原文，原文通顺、交付残缺的归到下面几类。
 *
 *  1 净化器把「与咳嗽以咳嗽为主症、无发热鼻塞表证相区分」当成本例的否认，删掉后半句。
 *  2 中医鉴别里病历没写的否认直接写「未诉X」（主语照留），不再先写内部提示「病历未记录X（需问诊核实后方可用于排除）」再译回。
 *  3 「无…记录」「虽无…记录」「未诉X」本来就是真话，不改写；去「记录」二字时不把「未记录」「…的记录」截断。
 *  4 方义里药名改写不动方名（目录不认得的「白术茯苓汤」也不动）。
 *  5 「末次注射已完成」「于药店购药」里没有药名。
 *  6 追问理由里顺带写了方名的，只去掉方名，「两种回答各指向什么」照留；不再整句换成套话。
 *
 * 每条都有反证（~/runlogs/cdss-r114-20261222/cp/）。
 */
import assert from "node:assert/strict";
import { createJiti } from "jiti";

for (const key of ["CDSS_V1_REWRITE_OFF", "CDSS_V1_REWRITE_ON"]) delete process.env[key];
const root = process.cwd();
const jiti = createJiti(import.meta.url, { alias: { "@": `${root}/src`, "server-only": "/dev/null" } });
const lib = (name) => jiti.import(`../src/lib/${name}.ts`);
const safety = await lib("diagnosis-safety");
const visible = await lib("diagnosis-visible-summary");
const surface = await lib("delivered-surface");
const forms = await lib("herb-processing-forms");
const polarity = await lib("clinical-polarity");
const questionReview = await lib("m02-question-review.server");
const questionContract = await lib("m02-question-contract");

let passed = 0;
const failures = [];
const check = (name, fn) => {
  try { fn(); passed += 1; } catch (error) { failures.push(`${name}\n    ${String(error?.message || error).split("\n").slice(0, 10).join("\n    ")}`); }
};
const wrap = (reasoning) => `<!-- DIAGNOSIS_JSON_START -->\n${JSON.stringify(reasoning)}\n<!-- DIAGNOSIS_JSON_END -->`;
const unwrap = (content) => JSON.parse(content.match(/<!-- DIAGNOSIS_JSON_START -->\s*([\s\S]*?)\s*<!-- DIAGNOSIS_JSON_END -->/u)[1]);
const HPI = "患者5天前出现发热、流涕、鼻塞、咳嗽、咳痰，无明显诱因，否认胸痛。";
const RECORD = `主诉：发热、流涕、鼻塞、咳嗽、咳痰5天\n现病史：${HPI}`;
const STATE = { patient: { age: 40, gender: "女" }, chiefComplaint: "发热、流涕、鼻塞、咳嗽、咳痰5天", symptoms: { presentHistory: HPI } };
/** 与实链同一次序：鉴别否认接地 → 整篇否认净化 → 交付措辞。 */
const deliver = (overview) => {
  const grounded = visible.groundDifferentialNegativeAssertions(wrap({ stage: "diagnose", overview: { tcmDiseaseName: "感冒", ...overview } }), RECORD);
  return unwrap(surface.clinicalWordingForSyntheticPhrases(safety.sanitizeUngroundedRedFlagNegations(grounded, STATE))).overview;
};
const rationale = (text) => deliver({ tcmDiseaseRationale: text }).tcmDiseaseRationale;
const points = (text, diseaseName = "痹证") => deliver({ tcmDiseaseDifferentials: [{ diseaseName, reason: "同见身痛", distinguishingPoints: text, nextCheck: "" }] }).tcmDiseaseDifferentials[0].distinguishingPoints;

// ── 1. 「与<别的病>以…为主…、无X…相区分」 ────────────────────────────────────────────
check("1.1 描述被鉴别那个病的小句整句照留", () => {
  for (const text of [
    "归入感冒；与咳嗽以咳嗽为主症、无发热鼻塞表证相区分。",
    "归入感冒；与痹证多见关节疼痛而无发热咳嗽不同。",
    "归入感冒；与虚劳以虚损为主、无发热流涕特征相区分。",
  ]) assert.equal(rationale(text), text);
});
check("1.2 说本例的否认与病历相反时照旧改掉（对照）", () => {
  assert.doesNotMatch(rationale("本例无发热，与咳嗽相区分。"), /本例无发热/u);
  assert.doesNotMatch(rationale("归入感冒，无发热，与咳嗽相区分。"), /无发热/u);
  assert.doesNotMatch(rationale("归入感冒；与本例无发热不同。"), /无发热/u, "「与本例…」说的是本例");
  assert.doesNotMatch(rationale("归入感冒；与肺胀以无咳嗽相区分。"), /无咳嗽/u, "没先写那个病的特征，可能说的是本例，照常核对");
});

// ── 2. 鉴别里的否认一次写成交付的样子 ─────────────────────────────────────────────
const SYMPTOMS = ["关节肿痛", "晨僵", "咯血", "潮热", "胸部膨满", "停经", "阴道出血", "气喘", "痰壅", "消瘦"];
check("2.1 病历没写的否认写「未诉X」，主语照留；中间与结尾都没有内部提示", () => {
  assert.equal(points("痹证以关节肿痛为主；本例病程5天，起病急，无关节肿痛、晨僵，目前更支持感冒"), "痹证以关节肿痛为主；本例病程5天，起病急，未诉关节肿痛、晨僵，目前更支持感冒");
  assert.equal(points("本例无咯血、潮热"), "本例未诉咯血、潮热");
  assert.equal(points("本例无关节肿痛主诉"), "本例未诉关节肿痛");
  assert.equal(points("本例无明显诱因、关节肿痛"), "本例无明显诱因，未诉关节肿痛", "病历写着否认的一项保留「无」");
  // 一次写成，不留要别处译回的内部提示（定稿通读看得到这一步的文字）。
  const mixed = visible.groundDifferentialNegativeAssertions(wrap({ stage: "diagnose", overview: { tcmDiseaseDifferentials: [{ diseaseName: "痹证", reason: "同见身痛", distinguishingPoints: "本例无明显诱因、关节肿痛" }] } }), RECORD);
  assert.equal(unwrap(mixed).overview.tcmDiseaseDifferentials[0].distinguishingPoints, "本例无明显诱因，未诉关节肿痛");
});
check("2.2 任意两项组合、任意后续小句，交付文字里都不出现内部提示或残句", () => {
  for (const a of SYMPTOMS) for (const b of SYMPTOMS) for (const tail of ["", "，目前更支持感冒", "，需问诊进一步了解"]) {
    if (a === b) continue;
    const intermediate = visible.groundDifferentialNegativeAssertions(wrap({ stage: "diagnose", overview: { tcmDiseaseDifferentials: [{ diseaseName: "痹证", reason: "同见身痛", distinguishingPoints: `本例起病急，无${a}、${b}${tail}` }] } }), RECORD);
    assert.doesNotMatch(intermediate, /病历未记录|后方可用于排除/u);
    assert.equal(points(`本例起病急，无${a}、${b}${tail}`), `本例起病急，未诉${a}、${b}${tail}`);
  }
});
check("2.3 「发作性表现」不截成「发作性」", () => {
  assert.equal(points("本例持续咳嗽，无喉中哮鸣、发作性表现", "哮病"), "本例持续咳嗽，未诉喉中哮鸣、发作性表现");
});

// ── 3. 「无…记录」「未诉X」是真话 ───────────────────────────────────────────────
check("3.1 说缺记录的话照原样留", () => {
  assert.equal(rationale("药物经口入胃。虽无具体疼痛、胀满、呕吐等主症记录；首先考虑药物影响。"), "药物经口入胃。虽无具体疼痛、胀满、呕吐等主症记录；首先考虑药物影响。");
  assert.equal(points("本例未诉头晕心悸、经色经量未记录，血虚依据不足", "虚劳"), "本例未诉头晕心悸、经色经量未记录，血虚依据不足");
});
check("3.2 「未诉X」照原样留，词表外的项和主语都在", () => {
  assert.equal(rationale("本例未诉口干咽燥、潮热盗汗；属感冒。"), "本例未诉口干咽燥、潮热盗汗；属感冒。");
});
check("3.3 与病历相反的照旧删（对照）", () => {
  assert.doesNotMatch(rationale("属感冒，无发热记录。"), /无发热/u);
  assert.doesNotMatch(rationale("属感冒，未诉发热。"), /未诉发热/u);
});
check("3.4 去「记录」二字不截断「未记录」「…的记录」", () => {
  assert.equal(surface.clinicalWordingForSyntheticPhrases("病历已记录咳嗽阳性；未诉经色经量未记录"), "有咳嗽；未诉经色经量未记录");
  assert.equal(surface.clinicalWordingForSyntheticPhrases("病历已记录咳嗽阳性；未诉体位关系的记录"), "有咳嗽；未诉体位关系的记录");
  assert.equal(surface.clinicalWordingForSyntheticPhrases("病历已记录咳嗽阳性；未诉怕热记录"), "有咳嗽；未诉怕热", "对照：单说一项时照去");
});

// ── 4. 药名改写不动方名 ────────────────────────────────────────────────────
check("4.1 方名由几味药名接剂型字组成时整个不动，单说这味药照改", () => {
  const renames = new Map([["白术", "土炒白术"], ["黄连", "酒黄连"]]);
  for (const [text, expected] of [
    ["本方以白术茯苓汤为底方加减。白术健脾燥湿。", "本方以白术茯苓汤为底方加减。土炒白术健脾燥湿。"],
    ["以白术甘草茯苓散化裁，白术为君。", "以白术甘草茯苓散化裁，土炒白术为君。"],
    ["黄连解毒汤去黄柏，黄连清心。", "黄连解毒汤去黄柏，酒黄连清心。"],
    ["白术、茯苓健脾。", "土炒白术、茯苓健脾。"],
    ["白术健脾散结。", "土炒白术健脾散结。"],
  ]) assert.equal(forms.withProcessedHerbMentions(text, renames), expected);
});

// ── 5. 不是药名的词 ─────────────────────────────────────────────────────
check("5.1 「注射已完成」「药店购药」不当药名；真药名照认", () => {
  const names = (text) => polarity.recordedMedicationMentions(text).names;
  assert.deepEqual(names("数天前予注射治疗，末次注射已完成。"), []);
  assert.deepEqual(names("发病后未予处理，于药店购药外用，症状无缓解。"), []);
  assert.deepEqual(names("服用二甲双胍，注射胰岛素。").sort(), ["二甲双胍", "胰岛素"].sort());
});

// ── 6. 追问理由里的方名 ────────────────────────────────────────────────────
check("6.1 只去掉方名，指向照留；一类方、病机名不动；去掉后没了下文的原样返回", () => {
  for (const [text, expected] of [
    ["恶寒重、无汗指向风寒袭肺，用三拗汤合止嗽散；恶风、身热指向风热或风燥，用桑菊饮或桑杏汤。", "恶寒重、无汗指向风寒袭肺；恶风、身热指向风热或风燥。"],
    ["有汗指向桂枝汤类调和营卫，无汗指向麻黄汤类辛温发汗，用方方向不同。", "有汗指向调和营卫，无汗指向辛温发汗，用方方向不同。"],
    ["有寒热往来指向少阳小柴胡汤方向；无则需另辨肝阳上亢或痰湿中阻。", "有寒热往来指向少阳方向；无则需另辨肝阳上亢或痰湿中阻。"],
    ["舌红苔黄厚指向胃热熏蒸、用凉膈散；舌红苔少指向阴虚火旺、用知柏地黄汤。", "舌红苔黄厚指向胃热熏蒸；舌红苔少指向阴虚火旺。"],
    ["静息即发则指向痰饮、瘀阻等，治法与选方不同。", undefined],
    ["喜温喜按指向虚寒证用温中方，喜冷拒按指向热证用清下法。", undefined],
    ["怕冷无汗指向麻黄汤，有汗指向桂枝汤，决定用哪首方。", undefined],
    ["据此决定是否选用知柏地黄丸。", undefined],
  ]) assert.equal(questionReview.rationaleWithoutFormulaNames(text), expected ?? text);
});
check("6.2 整张追问卡：带方名的理由留下指向；只说选哪首方的仍换中性写法", () => {
  const card = (reason) => {
    const content = questionContract.ensureQuestionStructuredEnvelope(JSON.stringify({ completeness: { level: "B" }, m02Plan: {
      schemaVersion: "tcm-cdss-m02-plan-v1", decision: "ask", rationale: "寒热未分。", questions: [{ id: "q1", question: "怕冷明显还是怕热明显？", reason, targetField: "xianbingshi", decisionBranch: "syndrome",
        expectedDecisionImpact: "区分寒热。", informationGain: 0.86, sourceEvidence: ["咳嗽3天"], options: [
          { id: "a", label: "怕冷", answer: "怕冷明显", kind: "clinical_fact", recordValue: "怕冷明显" }, { id: "b", label: "怕热", answer: "怕热明显", kind: "clinical_fact", recordValue: "怕热明显" },
          { id: "unknown", label: "本次未取得", answer: "本次未取得该信息", kind: "unknown" }] }] } }), "咳嗽3天");
    return questionContract.parseM02PlanFromContent(questionReview.reviewM02QuestionPlan(content, "主诉：咳嗽3天。"))?.questions[0]?.reason;
  };
  assert.equal(card("怕冷指向风寒咳嗽用杏苏散，怕热指向风热咳嗽用桑菊饮。"), "怕冷指向风寒咳嗽，怕热指向风热咳嗽。");
  assert.match(card("决定选用杏苏散还是桑菊饮。"), /未确认前/u);
});

if (failures.length) {
  console.error(`r1114 text: ${passed} passed, ${failures.length} failed\n\n${failures.join("\n")}`);
  process.exit(1);
}
console.log(`r1114 text: ${passed} checks passed`);
