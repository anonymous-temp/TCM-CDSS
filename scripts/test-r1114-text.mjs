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
 *  7 证名、治则都不带虚实时，针刺卡按已签名的本虚、标实两栏取「实证」或「虚证」那一套穴位，不两套并列。
 *  8 换主诊断后原来那个病列入鉴别，理由写模型当初举的表现。
 *  9 要点表里没有的病，依据句自己写明可诊断又没说还缺什么的，病名不带「待查」。
 *  10 「无…舌苔厚腻记录」里的舌象不改成「舌象待核实」。
 *  11 「左脉大于右脉」「后天失于调养」「曾就诊于…」被脱敏当成姓名，模型只剩半句（盲评 168 份里 3 份硬伤）。
 *  12 病历没有舌脉时，「非气血亏虚之舌淡脉弱」不写成「非…舌象待核实」。
 *  13 证名没说虚实、两栏都有的治则写「标本兼治」；「外感发热证」写成风邪袭表证；病性栏的「邪客咽喉」写成外邪。
 *  15 小儿推拿卡：外感风热证配成暑热证的加减；写给别的证型的一句删掉后剩下没头的「如补脾经300次」。
 *  16 随访写作不知道病人多大（1 岁婴儿写「减少低头看手机」）；方中有川牛膝又加牛膝；「屈曲」当成表现；「化浊降脂」对上「下降」。
 *  14 高中时服过的药不写「正在使用」；闸门写给医生的核对项不进注意事项；「制半夏之毒」的「制」是动词。
 *  17 写进处方的原典摘录带着语料的排版标记（「\\x」「属性：」）；几条评估提示并成一句时留下「。；」。
 *  18 随访：病历写着正常的方面不写「会好转」；6 岁以下的随访表用家长看得见的问法；用不上孕哺提示的病人不列孕哺待核实；红旗未解除不写「数日内到心内科」。
 *  19 盲评点名的前后矛盾（2026-12-23）：主证定成合称后鉴别仍写旧证名；治法收口把「益气养阴」「益气养血」整项当重复去掉；
 *     「胃气上逆证」治则写「实则泻之」、治法写了扶正却只写泻；石淋写成气血瘀滞证时仍套「清热利湿」；追问引用体征写成键值对整题作废。
 *  6 追问理由里顺带写了方名的，只去掉方名，「两种回答各指向什么」照留；不再整句换成套话。
 *
 * 每条都有反证（~/runlogs/cdss-r114-20261222/cp/）。
 */
import assert from "node:assert/strict";
import fs from "node:fs";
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
const plans = await lib("tcm-nondrug-textbook-plan.server");
const visitReason = await lib("western-visit-reason-check.server");
const claims = await lib("recorded-test-claims");
const questionReview = await lib("m02-question-review.server");
const questionContract = await lib("m02-question-contract");
const phi = await lib("phi-sanitizer");
const textbook = await lib("tcm-textbook-syndromes");
const terminology = await lib("clinical-terminology");
const columns = await lib("nature-column-classification");
const prohibitions = await lib("clinical-vocabulary-prohibitions");
const followup = await lib("m05-followup-authoring.server");
const compiler = await lib("m04-proposal-compiler");
const authoring = await lib("m04-modification-authoring.server");
const phrasing = await lib("tcm-therapy-phrasing");
const closure = await lib("m03-syndrome-element-closure.server");

let passed = 0;
const failures = [];
const check = (name, fn) => {
  try { fn(); passed += 1; } catch (error) { failures.push(`${name}\n    ${String(error?.message || error).split("\n").slice(0, 10).join("\n    ")}`); }
};
const asyncCheck = async (name, fn) => {
  try { await fn(); passed += 1; } catch (error) { failures.push(`${name}\n    ${String(error?.message || error).split("\n").slice(0, 10).join("\n    ")}`); }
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
  // 复核人举的反例：小句中间写着「本例、既往、此次」的，说的是本例。
  for (const [text, bad] of [["归入感冒；与咳嗽常伴咯痰而本例无发热相区分。", /无发热/u], ["归入感冒；与肺胀多见喘促但本例无咳嗽不同。", /无咳嗽/u], ["归入感冒；与咳嗽以咳嗽为主而本例无发热有别。", /无发热/u], ["归入感冒；与既往多次发作时无发热不同。", /无发热/u]])
    assert.doesNotMatch(rationale(text), bad, text);
  for (const text of ["否认呕血、黑便等见病历记载。", "无呕血、无黑便详见入院记录。"]) assert.doesNotMatch(rationale(text), /否认呕血|无呕血|无黑便/u, `没问过的不当已否认：${text}`);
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
    // 复核人举的反例：去掉就读不通、或根本不是选方的，都原样返回（带方名的由下一步整句换成中性写法）。
    ["若为寒证则忌用生冷寒凉之饮，可据此判断寒热。", undefined], ["有汗恶风提示桂枝汤证，无汗恶寒提示麻黄汤证。", undefined], ["明确是否需按小柴胡汤和解少阳，以区分表里。", undefined],
    ["若选择热饮，偏寒；若选择冷饮，偏热。", undefined], ["口渴时喜用热水冲饮，提示里寒；喜凉水则偏热。", undefined], ["平日常用热水冲饮，提示里寒；喜凉水则偏热。", undefined], ["是否曾服用六味地黄丸，关系到是否已按肾阴虚治疗过。", undefined],
    ["患处是否外用过如意金黄散，决定皮损是否为药物刺激。", undefined], ["用于区分痰饮，以指导后续辨证。", undefined],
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
  for (const reason of ["腹痛即泻多属肝郁脾虚，可选用痛泻要方调理。", "尿血鲜红多属下焦湿热，可选用小蓟饮子凉血止血。", "有汗恶风提示桂枝汤证，无汗恶寒提示麻黄汤证。"]) assert.doesNotMatch(card(reason), /痛泻要方|小蓟饮子|桂枝汤|麻黄汤/u, "辨证前不出现方名");
});

// ── 7. 卡片虚实 ───────────────────────────────────────────────────────
check("7.1 证名、治则都判不出时看本虚标实两栏；两栏都有或都空仍判不出；证名、治则写明的不受影响", () => {
  const nature = (name, principle, rootDeficiency, branchExcess) => plans.signedCardNature(name, principle, { rootDeficiency, branchExcess });
  assert.equal(nature("风邪袭表证", "调理阴阳", [], ["风"]), "excess");
  assert.equal(nature("气机失调证", "调理阴阳", ["气虚"], []), "deficiency");
  assert.equal(nature("气机失调证", "调理阴阳", ["气虚"], ["气滞"]), undefined);
  assert.equal(nature("气机失调证", "调理阴阳", [], []), undefined);
  assert.equal(nature("肾阴虚证", "调理阴阳", [], ["热"]), "deficiency", "证名写明虚实的以证名为准");
  assert.equal(nature("气机失调证", "扶正祛邪", [], ["气滞"]), undefined, "治则写明虚实夹杂的以治则为准");
});
check("7.2 教材两套穴位只印相符的一套；两栏只用来挑套，不拿来改写整节的补泻", () => {
  const card = (signedSyndromeText, signedNatureColumns, disease = "眩晕") => JSON.stringify(plans.textbookTreatmentPlan({ projectCode: "acupuncture", diseaseNames: [disease], westernNames: [], signedSyndromeText,
    signedPrinciple: "调理阴阳", signedNatureColumns, currentFacts: "头晕2天，咽痛2天", patientAgeYears: 35 }) || {});
  assert.match(card("气机失调证", undefined), /实证取[^"]*虚证取/u, "对照：没有两栏时两套并列");
  const excess = card("气机失调证", { rootDeficiency: [], branchExcess: ["气滞"] }), deficient = card("气机失调证", { rootDeficiency: ["气虚"], branchExcess: [] });
  assert.doesNotMatch(excess + deficient, /实证取|虚证取/u);
  assert.ok(excess.includes("丰隆") && !excess.includes("肾俞") && deficient.includes("肾俞") && !deficient.includes("丰隆"));
  const exterior = card("风邪袭表证", { rootDeficiency: [], branchExcess: ["风"] }, "喉痹");
  assert.ok(exterior.includes("少商") && !exterior.includes("太溪"), "只定到外感风邪的，本节有外感型就按实证一套");
  // 整节按虚证论治的病（低血压、重症肌无力）写补法，标实栏有「气滞」不能把它翻成泻法；急性实证（丹毒、高热）同理不翻成补法（复核）。
  for (const [disease, columns, keep, flipped] of [["低血压", { rootDeficiency: [], branchExcess: ["气滞"] }, /补法/u, /泻法/u], ["重症肌无力", { rootDeficiency: [], branchExcess: ["气滞"] }, /补法/u, /泻法/u], ["面痛", { rootDeficiency: ["气虚"], branchExcess: [] }, /泻法/u, /针用补法/u]]) {
    const text = card("气机失调证", columns, disease);
    assert.match(text, keep, disease); assert.doesNotMatch(text, flipped, disease);
    assert.equal(text, card("气机失调证", undefined, disease), `${disease}：两栏有没有写，单套的卡片一样`);
  }
  // 「虚证可加用灸法」「实证只针不灸…；虚证针灸并用…」这类小句，两栏有没有写都一样留着。（晕厥一节写的是发作当时的急救取穴，不出平时的治疗卡。）
  assert.equal(card("气机失调证", undefined, "晕厥"), "{}");
  for (const disease of ["阳痿"]) { assert.match(card("气机失调证", undefined, disease), /虚证/u, disease); for (const columns of [{ rootDeficiency: [], branchExcess: ["气滞"] }, { rootDeficiency: ["气虚"], branchExcess: [] }]) assert.equal(card("气机失调证", columns, disease), card("气机失调证", undefined, disease), disease); }
  for (const text of ["毫针补法，留针30分钟。", "毫针泻法，留针30分钟。"]) assert.equal(plans.manipulationMatchedToSyndrome(text, "气机失调证", "调理阴阳"), text, "证名、治则判不出虚实的不改写补泻");
  assert.match(plans.manipulationMatchedToSyndrome("留针用补法。", "风寒束表证", "寒者热之"), /泻法/u, "对照：证名写明是实证的照旧");
  assert.equal(plans.signedCardNature("脾虚湿盛证", "健脾化湿", { rootDeficiency: ["气虚"], branchExcess: [] }), undefined, "证名本身虚实夹杂的，只填了一栏也不改判");
});

// ── 8. 换主诊断后的鉴别理由 ────────────────────────────────────────────────
check("8.1 理由写模型当初举的表现；没有举的写泛指一句；举的是主诉本身的不写", () => {
  const run = (keyEvidence) => JSON.parse(visitReason.applyWesternVisitReasonDecision(JSON.stringify({ westernDiagnosis: { primary: { name: "过敏性鼻炎", clinicalRationale: "符合变应性鼻炎" }, candidates: [{ name: "过敏性鼻炎", keyEvidence }], differentials: [] } }),
    { checkedName: "过敏性鼻炎", name: "肌肉拉伤", lead: "肌肉拉伤" })).westernDiagnosis.differentials[0].reason;
  assert.equal(run(["鼻黏膜苍白。", "既往过敏史", "打喷嚏"]), "病历另有鼻黏膜苍白、既往过敏史，提示过敏性鼻炎");
  assert.equal(run([]), "病历中另有提示该病的表现");
  assert.equal(run(["肌肉拉伤3天"]), "病历中另有提示该病的表现");
});

// ── 9. 西医病名带不带「待查」跟依据句走 ──────────────────────────────────────────
check("9.1 表外病：依据写明可诊断、没说还缺什么的不带待查；还缺检查、须先排除、慢性、症状名照旧", () => {
  const named = (name, basis, record = "主诉：皮疹3天") => claims.settleWesternDiagnosisBasis(name, basis, record).name;
  assert.equal(named("寻常痤疮待查", "丘疹、脓疱分布于面部及胸前，临床可诊断寻常痤疮。需与毛囊炎鉴别。"), "寻常痤疮");
  assert.equal(named("甲型流行性感冒待查", "病原体检测阳性确立甲型流行性感冒诊断；需与细菌性肺炎鉴别。"), "甲型流行性感冒");
  assert.equal(named("肛周皮炎待查", "皮疹局限于肛周，临床可诊断肛周皮炎；暂不能明确具体病因或分型。"), "肛周皮炎");
  // 只写「符合X」的不算确立：靠检查才能定的病也会这么写（两位复核人各举了肺结核、红斑狼疮）。
  for (const [name, basis] of [["寻常痤疮待查", "皮疹表现不完全符合寻常痤疮，需进一步观察。"], ["肺结核待查", "午后低热盗汗2周，临床符合肺结核，建议行胸部CT及痰抗酸染色检查。"],
    ["系统性红斑狼疮待查", "面部蝶形红斑伴关节痛，临床可诊断系统性红斑狼疮，建议查抗核抗体谱。"], ["幽门螺杆菌感染待查", "上腹隐痛反酸，临床符合幽门螺杆菌感染，建议行碳13呼气试验。"],
    ["肛周皮炎待查", "皮疹局限于肛周，符合肛周皮炎表现。"], ["寻常痤疮待查", "皮损分布不符合寻常痤疮的典型表现，需皮肤科进一步鉴别。"], ["寻常痤疮待查", "未确诊寻常痤疮，建议皮肤镜检查。"], ["寻常痤疮待查", "是否符合寻常痤疮诊断有待皮肤科面诊。"],
    ["口周皮炎待查", "暂不足以确立口周皮炎诊断，需排除脂溢性皮炎。"], ["甲型流行性感冒待查", "发热、咳嗽2天，同住家人已确诊甲型流行性感冒，本人未检测。"], ["口周皮炎待查", "目前不能诊断口周皮炎。"], ["口周皮炎待查", "尚难临床诊断口周皮炎。"]]) assert.equal(named(name, basis), name, basis);
  assert.equal(named("急性胃炎待查", "饮酒后上腹痛，符合急性胃炎表现；但尚缺胃镜等检查确认。"), "急性胃炎待查");
  assert.equal(named("口周皮炎待查", "符合口周皮炎表现；需先排除单纯疱疹。"), "口周皮炎待查");
  // 依据句写了可诊断，但同时说要先排除另一个病；慢性病名靠病程定，不凭这一句放行。
  assert.equal(named("口周皮炎待查", "皮疹限于口周，临床可诊断口周皮炎；需先排除单纯疱疹。"), "口周皮炎待查");
  assert.equal(named("慢性甲沟炎待查", "甲周红肿，临床可诊断慢性甲沟炎。"), "慢性甲沟炎待查");
  assert.equal(named("慢性鼻炎待查", "流涕3周，符合慢性鼻炎表现；尚缺鼻窦影像以明确分型。"), "慢性鼻炎待查");
  assert.equal(named("痛经待查", "经期下腹痛，符合痛经的表现。"), "痛经待查");
  assert.equal(named("上腹痛待查", "饭后上腹痛3天，临床诊断上腹痛。"), "上腹痛待查", "症状名照旧");
  assert.equal(named("口周皮炎待查", "符合口周皮炎表现；未行皮肤镜。"), "口周皮炎待查", "写着哪项检查没做的照旧");
  assert.equal(named("寻常痤疮待查", "面部丘疹，性质待观察。"), "寻常痤疮待查", "依据没有肯定的照旧");
});

// ── 10. 说缺记录的小句里的舌脉 ───────────────────────────────────────────────
check("10.1 「无嗳腐吞酸、舌苔厚腻记录」照原样留；写成本例所见的照旧核对", () => {
  assert.equal(points("本例仅进食后明显，无嗳腐吞酸、舌苔厚腻记录，食积依据不足", "伤食"), "本例仅进食后明显，无嗳腐吞酸、舌苔厚腻记录，食积依据不足");
  // 四份真实病例的写法（臂 f4）：舌脉排在列举末尾、词表先认出「无苔」。
  for (const text of ["本例无烦渴、便秘、舌红苔黄腻记录，暂不支持湿热", "本例乏力加重，无苔白腻脉弦紧记录，寒湿依据不足", "本例无五心烦热、盗汗、舌红少津、脉细数记录，暂不支持", "本例无口渴、黄痰、舌红等热象记录"]) {
    assert.equal(points(text, "虚劳"), text);
  }
  for (const text of ["本例舌苔厚腻，食积可能", "本例无发热而舌红苔黄为湿热依据", "本例无发热但舌红苔黄腻证据充分", "本例光剥无苔为阴虚依据", "本例无汗伴舌红苔黄之热证依据"]) assert.doesNotMatch(points(text, "伤食"), /舌苔厚腻|舌红|苔黄|无苔/u, text);
});

// ── 11. 脱敏：切诊部位、比较句、既往就医 ──────────────────────────────────────────
const scrub = (text) => String(safety.sanitizeFreeTextForModel(text));
check("11.1 左右脉比较、寸关尺、「失于」、既往就医用药的说法不当姓名", () => {
  for (const text of ["左脉大于右脉", "舌淡红，左脉大于右脉，尺脉弱", "左寸大于右寸", "左侧大于右侧", "脉细，左大于右", "左脉弦有力", "左尺沉有力", "水肿甚于下肢", "经量多于平时",
    "后天失于调养，近日乏力", "皮肉失于濡养", "曾就诊于当地医院，诊断胃炎", "曾自行于药店购药", "曾因咳嗽就诊", "平素易出现口腔溃疡", "该指标为计算值，通常用于辅助判断", "长期居住于本地，居住于郊区",
    "水疱已有7天", "舌胖，边上有齿痕", "夜间易醒，后半夜睡眠差", "终日思睡，乏力"]) assert.equal(scrub(text), text);
  for (const text of ["本例左脉大于右脉", "本例水肿甚于下肢", "患儿水肿多于晨起"]) assert.equal(scrub(text), text, "主语前缀走同一条");
  for (const text of ["本例水肿甚于下肢", "患儿水肿多于晨起"]) assert.equal(phi.scrubSubjectPrefixedName(text), text, "浏览器留存也走的那条主语前缀规则");
});
check("11.2 隐私对照：同一姓氏字起首的真姓名、带时间地点的「于」照常脱敏", () => {
  for (const text of ["左强于昨日出现发热", "左伟有高血压", "李强于今晨头痛", "张大于昨日就诊", "强中强于昨日发热", "左小出现胸痛", "曾伟于医院就诊", "曾华因咳嗽就诊", "后强有咳嗽", "平素芬出现胸痛", "常大于今晨头痛", "水华出现胸痛", "边明有高血压"])
    assert.match(scrub(text), /已脱敏/u, text);
});
check("11.4 「于」后面是就诊的时间、地点时前面是人：不按比较句、「失于」放行", () => {
  for (const text of ["李大失于昨日入院，主诉腹痛", "苏醒强于昨日就诊，主诉咳嗽3天", "成年强于昨日入院，主诉发热", "水肿大于外院就诊", "左大于门诊就诊", "常小失于3日前发热"]) assert.match(scrub(text), /已脱敏/u, text);
  // 别的地点不在时间地点表里，靠「比较词前面得是临床词形」「左…于右」两条挡住
  for (const text of ["李小强于家中摔倒，右髋疼痛", "强中强于工地受伤", "左强于家中摔倒", "常常大于路上晕倒", "左大于家中跌倒"]) assert.match(scrub(text), /已脱敏/u, text);
  for (const text of ["后天失于调养", "水肿甚于下肢", "经量多于平时", "左脉大于右脉", "皮肉失于濡养"]) assert.equal(scrub(text), text);
});
check("11.3 隐私总反证：姓 × 名 × 句式，新增写法不放出一个真姓名", () => {
  const surnames = [..."左双曾后平通居水边终赵钱孙李周吴郑王冯陈常经强高黄白"], given = [..."伟芳娜敏静丽强磊军勇艳杰娟涛明秀霞平刚桂英华玲丹鹏辉飞波斌宇浩健建成慧婷玉珍春云文志海峰东新永生光德福荣国红中小大高长少"];
  const tails = ["于昨日出现发热", "于今晨头痛", "于2日前就诊", "于医院就诊", "于家中摔倒", "出现胸痛", "有高血压", "因咳嗽就诊", "近日咳嗽"];
  const lexemes = new Set(JSON.parse(fs.readFileSync("src/data/phi-clinical-lexemes.json", "utf8")).terms);
  let checked = 0;
  for (const s of surnames) for (const g of given) for (const h of ["", "明", "强"]) {
    const name = s + g + h;
    if (lexemes.has(name)) continue;
    for (const tail of tails) { checked += 1; assert.equal(phi.shouldRedactNarrativeNameCandidate(name, tail), true, `${name}${tail}`); }
  }
  assert.ok(checked > 20000, String(checked));
});

// ── 12. 病历没有舌脉时，拿舌脉去否定的写法 ─────────────────────────────────────────
check("12.1 「非…之舌淡脉弱」去掉舌脉一段、留下被否定的证；「无…依据」照原样；写成本例所见的照旧核对", () => {
  assert.equal(points("本例口干示虚热，非气血亏虚之舌淡脉弱", "虚劳"), "本例口干示虚热，非气血亏虚");
  assert.equal(points("本例乏力加重，并非舌红少苔、脉细数之阴虚", "虚劳"), "本例乏力加重，并非阴虚");
  assert.equal(points("本例乏力加重，非苔黄脉数", "虚劳"), "本例乏力加重");
  assert.equal(points("本例痰色未记录，无舌苔白腻依据，暂不支持", "虚劳"), "本例痰色未记录，无舌苔白腻依据，暂不支持");
  for (const a of ["非", "并非", "而非", "不似"]) for (const b of ["气虚之舌淡脉弱", "苔黄腻", "脉弦数", "舌红苔黄、脉数之实热"]) for (const tail of ["", "，故归本病"])
    assert.doesNotMatch(points(`本例起病急，${a}${b}${tail}`), /待核实|[之的、]$|[之的、][，。]|非$|非[，。]/u, `${a}${b}${tail}`);
  assert.match(points("本例舌红苔黄，脉弦数，为热象"), /舌象待核实.*脉象待核实/u, "对照：写成本例所见的照旧");
  // 复核人举的反例：舌脉在「无…依据」前面、「非」是药名或检查用语、后半句说的是本例。
  for (const text of ["本例舌红苔黄而无风寒依据", "症见舌淡苔白但无寒证证据", "使用非甾体抗炎药后见舌红苔黄", "属非器质性病变见脉弦滑", "非风寒表实而见舌红苔黄", "虽非外感风寒却见舌红苔黄", "非单纯舌红苔黄", "慢性非萎缩性胃炎见舌红苔黄腻", "本例并非外感而舌淡脉弱属气血亏虚", "除非见舌红少苔方考虑阴虚", "非但舌淡脉细且神疲乏力"]) {
    const out = points(text);
    assert.doesNotMatch(out, /舌淡|舌红|苔白|苔黄|脉弦/u, `${text} → ${out}`);
    assert.doesNotMatch(out, /(?:见|呈|而|但|却|单纯|后)[。，]?$/u, `${text} → ${out}`);
  }
  for (const text of ["本例口苦，舌苔黄腻为湿热依据", "以舌淡脉弱为气虚证据"]) assert.doesNotMatch(points(text), /苔黄|舌淡|脉弱/u, `${text}：前面没有「无」，是拿舌脉当依据，照旧核对`);
  assert.match(points("本例非常口干，舌红苔黄"), /舌象待核实/u, "「非常」不是否定");
  assert.match(points("本例非常符合舌红苔黄之热象，与虚证不同"), /舌象待核实/u, "同一小句里的「非常」也不是否定");
});

check("12.2 病历没有舌脉时按句子的意思换：说去查、说查了有什么用的只写「脉象」；否认的一串末尾写「脉象未记录」；经方眼目整句照留；写成本例所见的照旧", () => {
  for (const [text, want] of [
    ["但无汗出、恶风恶寒、脉浮缓等方证眼目，未达方证", "但无汗出、恶风恶寒、脉浮缓等方证眼目，未达方证"], ["然无汗出、脉浮等太阳中风表现，方证不全", "然无汗出、脉浮等太阳中风表现，方证不全"],
    ["脉滑数可助定痰湿与湿热轻重", "脉象可助定痰湿与湿热轻重"], ["脉细或小数可助定燥热轻重", "脉象可助定燥热轻重"], ["脉弦影响虚实与气滞判断", "脉象影响虚实与气滞判断"], ["脉弦滑可区分血虚与心脾两虚", "脉象可区分血虚与心脾两虚"],
    ["查面色与脉弦细", "查面色与脉象"], ["问口鼻咽干燥及舌红少津", "问口鼻咽干燥及舌象"], ["补问汗出、口渴及脉浮", "补问汗出、口渴及脉象"],
    ["亦无少阴咽痛之脉微细，故不套用经方", "亦无少阴咽痛，脉象未记录，故不套用经方"],
  ]) assert.equal(points(text, "虚劳"), want, text);
  for (const text of ["问诊示乏力而脉细弱", "察其脉弦数，为肝郁化热", "查体见舌红与脉弦数", "切诊得面色与脉弦", "本例脉滑数可见湿热内蕴", "本例脉弦，属肝郁", "本例看似热证而舌淡脉弱"]) {
    const out = points(text, "虚劳"); assert.match(out, /象待核实/u, `${text} → ${out}`); assert.doesNotMatch(out, /脉(?:细|弦|滑|弱)|舌(?:红|淡)/u, `${text} → ${out}`);
  }
});

// ── 13. 证名看不出虚实时的治则；外感未定寒热的证名；病性栏 ─────────────────────────────
check("13.1 证名没说虚实而本虚标实两栏都有：标本兼治；只有一栏、自己写虚实未定、病性未定的照旧；「邪客」算实", () => {
  const principle = (primarySyndrome, overallMethod, rootDeficiency, branchExcess, rationaleText = "", resolution = "resolved") => visible.nationalTreatmentPrinciple("", { overview: { primarySyndrome, secondarySyndromes: [], tcmDiagnosticRationale: rationaleText },
    therapy: { overallMethod }, pathogenesis: { natureDifferentiation: { resolution, rootDeficiency, branchExcess } } });
  assert.equal(principle("胃气不和证", "理气消痞，养阴润燥", ["津亏"], ["气滞"]), "标本兼治");
  assert.equal(principle("气机失调证", "调理气机", [], ["气滞"]), "调理阴阳");
  // 同一种没定虚实的名字，前面多写了部位或换个写法也一样；带了邪或虚的名字照旧按证名判。
  for (const name of ["经络气机失调证", "胃肠气机失调证", "经脉不和证", "络脉不和证", "腰络不和证", "脾胃不和证", "清窍不利证", "鼻窍不利证", "肺失宣肃证", "肺失宣降证", "肺气宣肃失司证", "肺气失宣证"]) assert.equal(principle(name, "调理气机，和络止痛", [], ["气滞"]), "调理阴阳", name);
  for (const [name, want] of [["气滞证", "实则泻之"], ["气机阻滞证", "实则泻之"], ["肝胃不和证", "实则泻之"], ["脾胃虚弱证", "虚则补之"], ["风邪袭表证", "实则泻之"]]) assert.equal(principle(name, name === "脾胃虚弱证" ? "健脾益气" : "疏风理气", [], []), want, name);
  assert.equal(principle("胃气不和证", "理气消痞，养阴润燥", ["津亏"], ["气滞"], "寒热虚实尚不能分"), "调理阴阳");
  assert.equal(principle("胃气不和证", "理气消痞，养阴润燥", ["津亏"], ["气滞"], "", "bounded"), "调理阴阳");
  assert.equal(principle("肝气犯胃证", "疏肝理气", ["脾虚"], ["气滞"]), "实则泻之", "证名写明虚实的仍以证名为准");
  assert.equal(principle("邪客咽喉证", "利咽止痛", [], []), "实则泻之");
  assert.equal(principle("邪去正伤证", "益气养阴", [], []), "虚则补之", "邪已去，不算实");
  for (const text of ["病历资料有限，难以区分虚实。", "虚实尚难定", "暂无法判断寒热虚实"]) assert.equal(principle("胃气不和证", "理气和胃", ["津亏"], ["气滞"], text), "调理阴阳", text);
});
check("13.2 「外感发热证」写成外感未定寒热的规范证名；外感咳嗽、内伤发热照旧", () => {
  assert.equal(textbook.settledTextbookSyndromeName("发热", "外感发热证", "发热2天", ""), "风邪袭表证");
  assert.equal(textbook.settledTextbookSyndromeName("咳嗽", "外感咳嗽证", "咳嗽3天", ""), "肺失宣降证", "本来就有中性证名的照旧");
  assert.equal(textbook.settledTextbookSyndromeName("发热", "内伤发热", "仅发热", ""), "气机不和证");
  assert.equal(terminology.governedSyndromeName("风邪袭表证"), true);
});
check("13.3 病性栏：「邪客咽喉」写成外邪，认不出病性的病机句有别的条目时不列；证名点明的气血两虚、阳亢都在", () => {
  assert.deepEqual(columns.natureItemsWithoutMechanismPhrases(["邪客咽喉"]), ["外邪"]);
  assert.deepEqual(columns.natureItemsWithoutMechanismPhrases(["邪郁少阳", "热"]), ["热"]);
  assert.deepEqual(columns.natureItemsWithoutMechanismPhrases(["津液不布", "痰"]), ["痰"]);
  assert.deepEqual(columns.natureItemsWithoutMechanismPhrases(["脾失健运"]), ["脾失健运"], "只有这一条时不清空");
  assert.deepEqual(columns.natureLabelsNamedBySyndromeMissingFrom("气血亏虚", ["气虚"]), ["血虚"]);
  assert.deepEqual(columns.natureLabelsNamedBySyndromeMissingFrom("肝阳上亢", ["气滞"]), ["阳亢"]);
  assert.deepEqual(columns.natureLabelsNamedBySyndromeMissingFrom("气机失调", ["气滞"]), []);
});

// ── 14. 用过的药、闸门写给医生的话、「制」作动词 ─────────────────────────────────────
check("14.1 「曾于高中时期口服X」是用过的药，不写「您正在使用」；说从何时开始、在哪开的仍按在用", () => {
  const past = "既往有胃病，曾于高中时期口服威斯林及中药调理，症状有所缓解。此后偶尔口服消炎药";
  assert.ok(polarity.medicationOnlyPastMentions(past, "威斯林"));
  // 说从什么时候开始、在哪儿开的，可能还在用：照旧按在用（复核人举的都是抗凝、降压药）。
  for (const [text, name] of [["患者曾自2020年起口服二甲双胍控制血糖。", "二甲双胍"], ["患者曾于1月前因房颤开始口服华法林。", "华法林"], ["患者曾在外院确诊高血压并口服氨氯地平1片qd。", "氨氯地平"],
    ["患者曾因高血压服用氨氯地平，并口服华法林。", "华法林"], ["患者曾自半年前口服阿司匹林肠溶片。", "阿司匹林肠溶片"]]) assert.equal(polarity.medicationOnlyPastMentions(text, name), undefined, text);
  assert.ok(polarity.medicationOnlyPastMentions("曾于住院期间口服华法林。", "华法林"));
  assert.equal(polarity.medicationOnlyPastMentions("曾于去年服用优甲乐，目前仍在服用优甲乐。", "优甲乐"), undefined, "仍在用的照旧");
  assert.equal(polarity.medicationOnlyPastMentions("平时服用优甲乐。", "优甲乐"), undefined);
});
check("14.2 安全闸门写给医生的核对项不进写给患者的句子", () => {
  for (const line of ["体温39℃需尽快复测，并结合寒战、意识、循环及感染灶评估。", "失眠需补充睡眠呼吸暂停风险筛查，如有打鼾请告知医生。", "睡眠差者建议补充打鼾、呼吸暂停、日间嗜睡情况，以便进一步评估。"])
    assert.ok(prohibitions.patientInstructionProhibitionsIn(line).length > 0, line);
  for (const line of ["请结合感染灶评估结果调整。", "请完成循环状态评估后再服。", "请完成基础状态评估后再服。", "请先做风险筛查。", "请补充打鼾情况。", "请补充睡眠呼吸暂停情况。", "体温需尽快复测。", "请说明睡眠情况，以便进一步评估。"])
    assert.equal(prohibitions.patientInstructionProhibitionsIn(line).length, 1, `每条只靠一个词认：${line}`);
  for (const line of ["体温超过38.5℃请及时就医。", "睡觉打鼾明显、白天很困时请告诉医生。", "多喝温水，补充水分。"]) assert.equal(prohibitions.patientInstructionProhibitionsIn(line).length, 0, line);
});
check("14.3 「和胃制半夏南星之毒」里的「制」是动词，不换成饮片名；说饮片的照换", () => {
  const renames = new Map([["制半夏", "姜半夏"]]);
  assert.equal(forms.withProcessedHerbMentions("生姜和胃制半夏南星之毒，共为佐。", renames), "生姜和胃制半夏南星之毒，共为佐。");
  assert.equal(forms.withProcessedHerbMentions("生姜制半夏之毒。", renames), "生姜制半夏之毒。");
  assert.equal(forms.withProcessedHerbMentions("制半夏、陈皮燥湿化痰。", renames), "姜半夏、陈皮燥湿化痰。");
  // 前面有「以、佐」不等于动词；「散寒、散湿」的散不是剂型字（复核）。
  for (const [text, from, to, want] of [["以制半夏燥湿化痰。", "制半夏", "姜半夏", "以姜半夏燥湿化痰。"], ["佐制远志安神益智。", "制远志", "蜜远志", "佐蜜远志安神益智。"], ["白术茯苓散湿健脾。", "白术", "炒白术", "炒白术茯苓散湿健脾。"],
    ["当归川芎散寒活血。", "当归", "酒当归", "酒当归川芎散寒活血。"], ["以白术茯苓汤为底方。", "白术", "土炒白术", "以白术茯苓汤为底方。"], ["白术健脾如四君子汤。", "白术", "土炒白术", "土炒白术健脾如四君子汤。"]]) assert.equal(forms.withProcessedHerbMentions(text, new Map([[from, to]])), want);
});
check("14.5 「时有时无」不拆成「时有时未诉」；「活动时无胸痛」照旧写未诉", () => {
  const record = "皮肤瘙痒伴皮疹1月，皮疹时有时无";
  assert.equal(visible.unrecordedNegativesAsNotReported("以皮肤瘙痒伴皮疹、皮疹时有时无为主症", record), "以皮肤瘙痒伴皮疹、皮疹时有时无为主症");
  assert.equal(visible.unrecordedNegativesAsNotReported("疼痛似有似无，无反酸嗳气", record), "疼痛似有似无，未诉反酸嗳气");
  assert.equal(visible.unrecordedNegativesAsNotReported("活动时无胸痛", record), "活动时未诉胸痛", "对照");
  for (const head of ["皮疹", "胃脘隐痛", "耳鸣", "晨勃"]) for (const idiom of ["时有时无", "若有若无", "似有似无"]) for (const tail of ["为主症", "之表现", "，", "、反复发作"])
    assert.doesNotMatch(visible.unrecordedNegativesAsNotReported(`${head}${idiom}${tail}`, record), /未诉/u, `${head}${idiom}${tail}`);
});
check("14.4 方证描述里的「所需无X」不改成「未诉X」", () => {
  assert.equal(visible.unrecordedNegativesAsNotReported("未见桂枝汤方证所需无表证、脉缓等表现", "闭经6月余，脉平"), "未见桂枝汤方证所需无表证、脉缓等表现");
  assert.equal(visible.unrecordedNegativesAsNotReported("本例无关节肿痛", "闭经6月余，脉平"), "本例未诉关节肿痛", "对照");
});

// ── 15. 治疗卡片 ───────────────────────────────────────────────────────
const tuina = (signedSyndromeText) => plans.textbookTreatmentPlan({ projectCode: "tuina", diseaseNames: ["发热"], westernNames: [], signedSyndromeText, signedPrinciple: "", currentFacts: "发热1天，头痛，呕吐1次", patientAgeYears: 8 })?.treatmentContent || "";
check("15.1 小儿发热推拿：外感风热证配风热表证的加减，不配暑热证；暑热证照配", () => {
  assert.match(tuina("外感风热证"), /随证加减（风热表证）/u);
  assert.doesNotMatch(tuina("外感风热证") + tuina("肝胃郁热证"), /暑热/u);
  assert.match(tuina("暑热证"), /随证加减（暑热证）/u);
  // 只把本例的「外感风热」当表证；教材节名写「外感风热」「外感风湿」时不多要求本例证名里有「表」。
  const diet = (signedSyndromeText, currentFacts) => plans.textbookTreatmentPlan({ projectCode: "diet_therapy", diseaseNames: ["头痛"], westernNames: [], signedSyndromeText, signedPrinciple: "", currentFacts, patientAgeYears: 40 })?.treatmentContent || "";
  assert.ok(diet("风湿头痛证", "头痛如裹，肢体困重"));
  assert.ok(diet("风热上扰证", "头痛起病急，发热恶风，口渴"));
});
check("15.2 写给别的证型的一句去掉时，后面举的例子一起去；条件句「如有…」照留", () => {
  const own = "操作：开天门50次，清肺经300次。", other = "随证加减（暑热证）：在基本处方基础上加具有健脾益气、清解暑热作用的操作法。";
  const example = "如补脾经300次，揉板门50次，推五经100次；开璇玑50次，摩中脘100次；捏脊3～5遍。";
  assert.equal(plans.cardSentencesMatchedToSyndrome(own + other + example, ["发热"], "肺寒证"), own);
  assert.equal(plans.cardSentencesMatchedToSyndrome(own + other + example, ["发热"], "暑热证"), own + other + example, "本证的照留");
  assert.equal(plans.cardSentencesMatchedToSyndrome(`${own}${other}如有皮肤破损不做。`, ["发热"], "肺寒证"), `${own}如有皮肤破损不做。`);
  // 句号以后的常规操作、疗程、安全提醒不是举例（复核）。
  for (const rest of ["清天河水200次，推六腑100次。", "头痛急性发作时每日治疗1～2次。", "如小儿哭闹剧烈，可暂停操作。"]) assert.equal(plans.cardSentencesMatchedToSyndrome(own + other + rest, ["发热"], "肺寒证"), own + rest, rest);
  assert.equal(plans.cardSentencesMatchedToSyndrome(own + other + example + "清天河水200次。", ["发热"], "肺寒证"), own + "清天河水200次。", "举例到句号为止");
});

// ── 16. 随访写作知道年龄；加减 ────────────────────────────────────────────────
check("16.1 随访写作的材料里有年龄与性别（不满一岁写月龄），没给的不写", () => {
  const line = (patient) => followup.clinicalContextForAuthoring({ id: "t", patient, chiefComplaint: "发热2天", symptoms: { 现病史: "发热2天" }, vitals: {}, conversation: [] }, "风热犯肺证", "", "", [], "").split("\n")[0];
  assert.equal(line({ age: 1, sex: "女" }), "患者：1岁，女");
  assert.equal(line({ age: 0.5, sex: "男" }), "患者：6个月，男");
  assert.equal(line({ age: 72, sex: "男" }), "患者：72岁，男");
  assert.doesNotMatch(line({}), /^患者：/u);
});
check("16.2 方中有川牛膝时加减不再加牛膝；光是动作的条件不当表现；理由不按升降程度字配", () => {
  const prior = { stage: "diagnose", overview: { tcmDiseaseName: "痹证", primarySyndrome: "肝肾亏虚证", secondarySyndromes: [], primarySyndromeBasis: [] }, therapy: { overallMethod: "补益肝肾" },
    pathogenesis: { chain: [{ nodeId: "P1", patientFact: "腰膝酸软", syndromeEvidence: "腰膝酸软", pathogenesis: "肝肾亏虚", therapyDirection: "补益肝肾" }] }, westernDiagnosis: {} };
  const caseState = { id: "t", patient: { sex: "男", age: 50 }, chiefComplaint: "膝关节疼痛1月", symptoms: { 现病史: "患者1月前出现膝关节疼痛，伴腰膝酸软。" }, vitals: {}, conversation: [] };
  const block = (herbName, candidateHerbNames) => { let code; const row = compiler.topUpModificationRow({ trigger: "腰膝酸软", herbName, dose: "10g", reason: "补肝肾，强筋骨" },
    { prior, caseState, candidateHerbNames, existingTriggers: [], authored: true, onReject: (value) => { code = value; } }); return row ? "ok" : code; };
  assert.equal(block("牛膝", ["川牛膝", "当归"]), "add_block:action_conflicts_with_candidate");
  assert.equal(block("川牛膝", ["牛膝", "当归"]), "add_block:action_conflicts_with_candidate");
  assert.equal(block("牛膝", ["当归", "白芍"]), "ok", "对照");
  const record = "主诉：膝关节疼痛5天\n现病史：表现为膝关节屈曲、足部着地用力及抬腿放下时疼痛，上行时呈针刺样疼痛，行走困难。";
  for (const trigger of ["屈曲时", "膝关节屈曲", "上楼", "负重后"]) assert.equal(compiler.modificationTriggerNotFinding(trigger), "factor", trigger);
  for (const trigger of ["抬腿放下时疼痛", "行走困难", "针刺样疼痛", "活动后气短"]) assert.equal(compiler.modificationTriggerNotFinding(trigger), undefined, trigger);
  assert.equal(compiler.presentModificationCondition("屈曲时", record), undefined);
  assert.equal(authoring.modificationReasonText({ trigger: "本例已见记忆力下降", herbName: "制何首乌", reason: "", evidence: {} }, "补肝肾，益精血", { sex: "女", ageYears: 40 }), "补肝肾，益精血");
  assert.equal(authoring.modificationReasonText({ trigger: "本例已见胃气不降", herbName: "代赭石", reason: "", evidence: {} }, "平肝潜阳", { sex: "女", ageYears: 40 }), "重镇降逆", "说病机的「降」照配");
  assert.equal(authoring.modificationReasonText({ trigger: "动则易汗", herbName: "黄芪", reason: "", evidence: {} }, "补气升阳", { sex: "女", ageYears: 40 }), "固表止汗", "对照：症状字照配");
});
check("16.3 治法里的西医作用词整项不留；舌脉都记着时「舌脉未全」不留", () => {
  assert.equal(phrasing.withoutRedundantTherapyPhrases("调理气机，和络降压，和胃理气"), "调理气机，和胃理气");
  for (const [method, expected] of [["平肝潜阳降压，化痰通络", "平肝潜阳，化痰通络"], ["清热解毒消炎，利咽", "清热解毒，利咽"], ["平肝降压", "平肝降压"], ["健脾化痰，化浊降脂", "健脾化痰，化浊降脂"]]) assert.equal(phrasing.withoutRedundantTherapyPhrases(method), expected, method);
  const reason = (text, tonguePulse, coldHeat = false) => surface.uncertaintyReasonWithoutSettledParts(text, { coldHeat, deficiencyExcess: false, tonguePulse });
  assert.equal(reason("舌脉未全，影响寒热判断", true), "影响寒热判断");
  assert.equal(reason("舌脉未全，影响寒热判断", false), "舌脉未全，影响寒热判断");
  assert.equal(reason("舌脉未全，影响病位判断", false, true), "舌脉未全，影响病位判断", "寒热已定而舌脉确实没记：照留");
  assert.equal(reason("未记录小便黄赤与否，影响湿热判断", true), "未记录小便黄赤与否，影响湿热判断");
});

// ── 17. 原典摘录的排版标记；几条提示并成一句时的「。；」 ───────────────────────────────────
const classic = await lib("tcm-classic-evidence.server");
const provenance = await lib("tcm-formula-provenance.server");
const gateWording = await lib("delivered-gate-wording");
check("17.1 写进处方的原典摘录去掉「\\x」「属性：」，剂量占位写省略号，乱码的一条不写；提示词里的条文不变", () => {
  assert.equal(classic.classicExcerptForDelivery("（五分） \\x知柏八味丸\\x 滋水降火。 知母 黄柏（各[具体剂量或操作已隔离]） 山药（[具体剂量或操作已隔离] [具体剂量或操作已隔离]）"), "（五分） 知柏八味丸 滋水降火。 知母 黄柏（各……） 山药（……）");
  assert.equal(classic.classicExcerptForDelivery("属性：儿吐不止何因生，秽恶停留胃内成"), "儿吐不止何因生，秽恶停留胃内成");
  assert.equal(classic.classicExcerptForDelivery("小桂枝小桂枝····群龙无首群龙无首11110.10 校排校排 痛而闭者，厚朴三物汤主之。"), "");
  assert.equal(classic.classicExcerptForDelivery("痛而闭者，厚朴三物汤主之。"), "痛而闭者，厚朴三物汤主之。");
  for (const cut of ["[具体剂量或操作已隔离", "[具体剂", "["]) assert.equal(classic.classicExcerptForDelivery(`桑叶（${cut}`), "桑叶（……", "占位被截断的也写省略号");
  let raw = 0, delivered = 0;
  for (const name of ["六味地黄丸", "龙胆泻肝汤", "四物汤", "厚朴三物汤", "半夏麻黄丸", "二陈汤"]) {
    raw += classic.classicEvidenceForFormulaNames([name]).filter((item) => /\\x|^\s*属性|已隔离|群龙无首/u.test(item.excerpt)).length;
  }
  assert.ok(raw > 0, "索引里确有带标记的条目，提示词那一路不改写");
  const herbs = ["熟地黄", "山茱萸", "山药", "泽泻", "牡丹皮", "茯苓"].map((name) => ({ name, dose: "10g", prescriptionRole: "臣药", function: "滋阴" }));
  const result = provenance.enrichReasoning({ stage: "prescribe", overview: { primarySyndrome: "肾阴虚证", recommendedFormulaNames: ["六味地黄丸"] }, formula: { candidates: [{ name: "六味地黄丸", formulaNames: ["六味地黄丸"], source: "《小儿药证直诀》", herbs, formulaAnalysis: "六味地黄丸滋补肾阴。" }] } });
  for (const item of result.reasoning.formula.candidates[0].classicEvidence || []) { delivered += 1; assert.doesNotMatch(item.excerpt, /\\x|^\s*属性|已隔离|群龙无首/u); }
  assert.ok(delivered > 0, "处方里确有原典依据");
});
check("17.2 几条评估提示并成一句：前一条的句号去掉", () => {
  const joined = "正式采纳前需优先完成临床评估（心血管相关表现需优先复核；处方前需完成评估。原文依据：“胸闷”。需按急症评估。；腹部急症相关表现需优先复核；处方前需完成评估。原文依据：“腹痛”）";
  const out = gateWording.deliveredGateText(joined);
  assert.doesNotMatch(out, /。[；;，,、]/u, out); assert.match(out, /胸闷/u); assert.match(out, /腹痛/u);
});

// ---------- 18 第三批终版盲评剩下的四类（服务端文字，正式机也有） ----------
const precautions = await lib("required-precautions.server");
const gateCase = (patient, missingItems, extra = {}) => ({
  id: "T-R1114-18", phase: "assess", patient, chiefComplaint: "咳嗽5天", symptoms: { presentHistory: "5天前受凉后咳嗽，痰白清稀。" }, vitals: {}, conversation: [],
  safetyGate: { status: "needs_information", redFlags: [], reasons: [], missingItems, allowDiagnosis: true, allowDosePrescription: true },
  reasoningPrescribe: { stage: "prescribe", formula: { candidates: [{ name: "三拗汤加减", herbs: [{ name: "麻黄", dose: "3g" }, { name: "苦杏仁", dose: "6g" }, { name: "甘草", dose: "3g" }], decoction: { followUpNode: "服药3天后复诊" } }] } },
  ...extra,
});
const followupText = (state) => safety.buildDeterministicRiskFollowup(state, null);
check("18.1 疗效评价：病历写着正常的方面不写会好转；写着异常的、没分清正常与否的照留", () => {
  const line = "咳嗽逐渐减少、咳痰顺畅，胃口变好，大便恢复正常，夜里睡得安稳。";
  assert.equal(followup.efficacyCriteriaForRecord(line, "主诉：咳嗽5天\n现病史：5天前咳嗽，咳少量白痰，纳可，二便调，睡眠正常。"), "咳嗽逐渐减少、咳痰顺畅，夜里睡得安稳。", "说会好转的不留，「睡得安稳」与病历一致照留");
  assert.equal(followup.efficacyCriteriaForRecord("咳嗽减少、咳痰顺畅，胃口好转，精神、睡眠好转。", "主诉：咳嗽5天\n现病史：精神、饮食、睡眠可。"), "咳嗽减少、咳痰顺畅，精神好转。", "「精神、饮食、睡眠可」三项共用一个「可」");
  assert.equal(followup.efficacyCriteriaForRecord("咳嗽减少、咳痰顺畅，胃口、睡眠好转。", "主诉：咳嗽5天\n现病史：饮食可，睡眠可。"), "咳嗽减少、咳痰顺畅。", "几项共用句末的「好转」，每一项都算说了好转");
  assert.equal(followup.efficacyCriteriaForRecord("咳嗽减少、咳痰顺畅，胃口变好、大便规律、睡得安稳。", "主诉：咳嗽5天\n现病史：饮食可，二便调，睡眠可。"), "咳嗽减少、咳痰顺畅，大便规律、睡得安稳。", "前一项的「变好」不算到后面几项头上");
  assert.match(followup.efficacyCriteriaForRecord("咳嗽减少、咳痰顺畅，胃口变好。", "主诉：咳嗽5天\n现病史：食欲一般。"), /胃口变好/u, "「食欲一般」是略差");
  assert.equal(followup.efficacyCriteriaForRecord("咳嗽减少、咳痰顺畅，胃口变好，大便恢复正常。", "主诉：咳嗽5天\n现病史：纳可、大便干。"), "咳嗽减少、咳痰顺畅，大便恢复正常。", "同一小句里一项正常一项异常，分项看");
  assert.match(followup.efficacyCriteriaForRecord("咳嗽减少、咳痰顺畅，大便恢复正常。", "主诉：咳嗽5天\n大便：干"), /大便恢复正常/u, "栏目名写着方面、值写着异常");
  assert.doesNotMatch(followup.efficacyCriteriaForRecord("咳嗽减少、咳痰顺畅，胃口保持正常。", "主诉：咳嗽5天"), /胃口/u, "没写过的方面照旧不交付");
  assert.equal(followup.efficacyCriteriaForRecord(line, "主诉：咳嗽5天\n现病史：咳少量白痰，纳差，大便偏干，夜寐欠安。"), line, "记着异常的都留");
  assert.equal(followup.efficacyCriteriaForRecord(line, "主诉：咳嗽5天\n现病史：无食欲，3天未解大便，不能入睡。"), line, "「无食欲」「未解大便」说的是异常");
  assert.match(followup.efficacyCriteriaForRecord(line, "主诉：咳嗽5天\n现病史：纳可，大便2日一行，睡眠可。"), /大便恢复正常/u);
  assert.doesNotMatch(followup.efficacyCriteriaForRecord(line, "主诉：咳嗽5天\n现病史：纳可，大便2日一行，睡眠可。"), /胃口/u);
  for (const row of ["大便：正常", "大便：无异常"]) assert.doesNotMatch(followup.efficacyCriteriaForRecord("咳嗽减少、咳痰顺畅，大便恢复正常。", `主诉：咳嗽5天\n${row}`), /大便/u, `栏目名就是这一方面的，整项一起判：${row}`);
  assert.match(followup.efficacyCriteriaForRecord("咳嗽减少、咳痰顺畅，胃口变好。", "主诉：咳嗽5天\n现病史：无食欲"), /胃口/u, "栏目名去掉后再看否定词");
});
check("18.2 随访表：6 岁以下用家长看得见的问法，6 岁起与成人同一套；没写年龄的不变", () => {
  const infant = followupText(gateCase({ age: 0.83, sex: "男" }, []));
  assert.match(infant, /吃奶或吃饭的量怎样/u); assert.match(infant, /请家长留意孩子以上几方面的变化/u); assert.doesNotMatch(infant, /日常活动能不能坚持/u);
  assert.match(followupText(gateCase({ age: 5, sex: "女" }, [])), /精神和玩耍怎样/u);
  for (const patient of [{ age: 6, sex: "男" }, { age: 42, sex: "男" }, { sex: "男" }]) {
    const text = followupText(gateCase(patient, [])); assert.match(text, /日常活动能不能坚持/u); assert.doesNotMatch(text, /家长留意孩子/u);
  }
  assert.match(safety.buildForcedIncompleteRiskFollowup(gateCase({ age: 2, sex: "男" }, [])), /请家长留意孩子/u, "另一处渲染同一张表");
});
check("18.3 待核实信息：用不上孕哺提示的病人不列妊娠哺乳备孕，别的待补项照列；用得上的照列", () => {
  const items = ["妊娠/哺乳/备孕状态", "舌象"];
  for (const patient of [{ age: 12, sex: "女" }, { age: 57, sex: "女" }]) {
    const text = followupText(gateCase(patient, items));
    assert.match(text, /\*\*待核实信息\*\*：舌象。/u, JSON.stringify(patient)); assert.doesNotMatch(text, /备孕状态/u);
  }
  assert.doesNotMatch(followupText(gateCase({ age: 57, sex: "女" }, ["请确认妊娠、哺乳状态"])), /待核实信息/u, "分项写法同样认得");
  assert.match(followupText(gateCase({ age: 30, sex: "女" }, items)), /待核实信息\*\*：妊娠\/哺乳\/备孕状态、舌象/u);
  assert.deepEqual(safety.reviewableMissingItems(gateCase({ age: 12, sex: "女" }, items), [...items, "当前用药（明确有/无及药物清单）"]), ["舌象", "当前用药（明确有/无及药物清单）"]);
  assert.match(fs.readFileSync("src/app/api/diagnosis/prescribe/route.ts", "utf8"), /prescriptionReviewItemsText\(reviewableMissingItems\(gated, reviewItems\)\)/u, "开方正文「处方前请核实以下事项」同一个判据");
  assert.match(followupText(gateCase({ age: 57, sex: "女" }, ["妊娠/哺乳/备孕状态及用药"])), /妊娠\/哺乳\/备孕状态及用药/u, "只认安全门自己拼的那几种写法");
});
check("18.4 血压很高又有未解除的红旗：不再另写「当日或数日内到心内科」；没有红旗的照写", () => {
  const state = (status) => ({ id: "T-R1114-18-4", phase: "done", patient: { sex: "男", age: 58 }, chiefComplaint: "头晕1月", symptoms: { presentHistory: "头晕1月。" }, vitals: { BP: "186/104mmHg" }, conversation: [], safetyGate: { status, redFlags: status === "red_flag" ? ["黑便，需立即排除消化道出血"] : [], reasons: [], missingItems: [] } });
  const kinds = (value) => precautions.requiredPrecautionsForCase(value, null).map((item) => item.kind);
  assert.ok(kinds(state("ready")).includes("severe_hypertension_followup"));
  assert.ok(!kinds(state("red_flag")).includes("severe_hypertension_followup"));
});
check("18.5 「无痰与之相近」里的「之」是代词，不按「无某病机之症状」拆开重排；真是那种写法的照旧", () => {
  assert.equal(visible.unrecordedNegativesAsNotReported("干咳无痰与之相近", "主诉：咳嗽3天"), "干咳无痰与之相近");
  assert.equal(visible.unrecordedNegativesAsNotReported("亦无积滞之脘腹胀满、嗳腐吞酸", "主诉：咳嗽3天"), "亦未诉脘腹胀满、嗳腐吞酸等积滞表现");
});
const checkedDiagnose = (over) => ({
  schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose",
  overview: { tcmDiseaseName: "消渴", primarySyndrome: "肾阴亏虚证", secondarySyndromes: [], tcmDiagnosticRationale: "口渴多尿，舌红少津，脉细数，故辨为肾阴亏虚证。", tcmDifferentials: [], ...over.overview },
  pathogenesis: { chain: [], locationDifferentiation: { items: ["肾"], details: [] }, natureDifferentiation: { items: ["阴虚", "气虚"], rootDeficiency: ["阴虚", "气虚"], branchExcess: [], resolution: "resolved" }, uncertainties: [], ...over.pathogenesis },
  therapy: { overallMethod: "滋阴固肾，生津止渴", ...over.therapy },
});
check("19.1 主证定成合称后证候鉴别跟着对账：同一个证的条目不留、下结论的半句换成新证名、不足两条时把原主证列为鉴别", () => {
  const record = "口渴、多尿、乏力1个月。形体偏胖，神疲。舌红少津，脉细数。";
  const reasoning = checkedDiagnose({
    overview: { tcmDifferentials: [
      { syndrome: "胃热炽盛证", reason: "食量增加，需相鉴别", distinguishingPoints: "非苔黄、脉滑实有力，更支持肾阴亏虚", typicalManifestation: "多食易饥" },
      { syndrome: "气阴亏虚证", reason: "有乏力，需相鉴别", distinguishingPoints: "非舌淡脉弱，更支持肾阴亏虚", typicalManifestation: "四肢乏力" },
    ] },
    pathogenesis: { uncertainties: [{ item: "腰膝酸软", reason: "肾阴亏虚定位依据有限", affects: "影响肾阴亏虚证与方药选择" }] },
  });
  assert.deepEqual(surface.compositeSyndromeRename(reasoning, record), { from: "肾阴亏虚证", to: "气阴两虚证" });
  const rows = reasoning.overview.tcmDifferentials;
  assert.deepEqual(rows.map((row) => row.syndrome), ["胃热炽盛证", "肾阴亏虚证"]);
  assert.equal(rows[0].distinguishingPoints, "非苔黄、脉滑实有力，更支持气阴两虚");
  assert.match(rows[1].distinguishingPoints, /^本例另见[^，]*乏力[^，]*，兼有气虚，更支持气阴两虚$/u);
  assert.ok(rows[1].reason.length >= 4 && rows[1].nextCheck.length >= 4);
  assert.equal(reasoning.pathogenesis.uncertainties[0].affects, "影响气阴两虚证与方药选择");
  assert.match(reasoning.therapy.overallMethod, /益气养阴/u);
  // 已有两条不同的证时不另加；只在下结论处换名，别处说到「肾阴亏虚」的原样。
  const kept = surface.syndromeDifferentialsAfterRename([{ syndrome: "胃热炽盛证", distinguishingPoints: "肾阴亏虚者多见腰膝酸软" }, { syndrome: "阴阳两虚证", distinguishingPoints: "未诉畏寒" }], "肾阴亏虚证", "气阴两虚证");
  assert.deepEqual(kept.map((row) => row.distinguishingPoints), ["肾阴亏虚者多见腰膝酸软", "未诉畏寒"]);
  assert.ok(surface.sameSyndromeName("气血不足证", "气血两虚证") && surface.sameSyndromeName("肾阴亏虚证", "肾阴虚证"));
  assert.ok(!surface.sameSyndromeName("肝肾阴虚证", "肝肾不足证") && !surface.sameSyndromeName("脾肾阳虚证", "脾肾两虚证") && !surface.sameSyndromeName("", ""));
  for (const file of ["m03-syndrome-element-closure.server", "m03-element-closure-v2.server"]) assert.match(fs.readFileSync(`src/lib/${file}.ts`, "utf8"), /syndromeDifferentialsAfterRename\(/u, `${file} 改名时用同一个对账`);
});
check("19.2 治法收口：两节各说一件事的四字治法，证名写明那一样虚、前面又没写过就照留；证名没写的、真重复的照旧并掉", () => {
  for (const [method, names, kept] of [["滋阴固肾，生津止渴，益气养阴", ["气阴两虚证"], "滋阴固肾，生津止渴，益气养阴"], ["健脾益气，益气养血", ["心脾两虚证"], "健脾益气，益气养血"], ["健脾益气，益气养血", ["脾胃气虚证", "血虚证"], "健脾益气，益气养血"], ["滋阴润肺，益气养阴", ["肺阴亏损证"], "滋阴润肺"], ["健脾益气，益气养血", ["脾胃虚弱证"], "健脾益气"], ["补益肺气，益气养阴", ["气阴两虚证"], "补益肺气，益气养阴"]]) {
    assert.equal(surface.clinicalMethodItems(method, undefined, undefined, names), kept, `${names} ${method}`);
  }
  for (const [method, kept] of [["益气养血，养血益气", "益气养血"], ["芳香化湿，温化寒湿", "芳香化湿"], ["活血化瘀，化瘀通络", "活血通络"], ["益气养阴，滋阴补气", "益气养阴"]]) assert.equal(surface.clinicalMethodItems(method, undefined, undefined, ["气血两虚证", "气阴两虚证"]), kept, method);
  const delivered = (primarySyndrome) => surface.projectDeliveredReasoning(checkedDiagnose({ overview: { primarySyndrome, tcmDiagnosticRationale: `口渴多尿，舌红少津，脉细数，故辨为${primarySyndrome}。` }, therapy: { overallMethod: "滋阴润肺，止咳化痰，益气养阴" } }), { recordText: "主诉：口渴、多尿1个月。舌红少津，脉细数。" }).therapy.overallMethod;
  assert.match(delivered("气阴两虚证"), /益气养阴/u, "交付面按本例证名收口");
  assert.doesNotMatch(delivered("肺阴亏损证"), /益气/u);
  assert.deepEqual([...phrasing.deficientSubstancesNamed(["肺气阴两虚证", "气虚血瘀证"])], ["气", "阴"]);
  assert.deepEqual([...phrasing.deficientSubstancesNamed(["心脾两虚证"])], ["气", "血"]);
  assert.equal(phrasing.deficientSubstancesNamed(["气滞血瘀证", "湿热下注证", "血热妄行证"]).size, 0);
});
check("19.3 治则：胃气上逆、肺气上逆只说气机失常，不写「实则泻之」；实证而治法写了扶正的写「标本兼治」", () => {
  const principle = (primarySyndrome, overallMethod) => visible.nationalTreatmentPrinciple("", { overview: { primarySyndrome }, therapy: { overallMethod }, pathogenesis: {} });
  assert.equal(principle("胃气上逆证", "和胃降逆，调畅气机"), "调理阴阳");
  assert.equal(principle("肺气上逆证", "宣肺降气，止咳平喘"), "调理阴阳");
  assert.equal(principle("肺气上逆证", "宣肃肺气，化痰止咳"), "实则泻之", "治法里有祛邪的照旧按实");
  assert.equal(principle("胃热气逆证", "清胃泻火，降逆止呕"), "热者寒之");
  assert.equal(principle("经络痹阻证", "通络止痛，扶正祛邪"), "标本兼治");
  assert.equal(principle("瘀血痹阻证", "活血化瘀，通络止痛"), "实则泻之");
});
check("19.4 石淋定成气血瘀滞、肾气不足时用写明这个证的那一节（尿石症）；湿热蕴结与别的淋证照旧用六淋那一行", () => {
  const row = (disease, syndrome) => textbook.textbookRowForSyndrome(disease, syndrome);
  assert.equal(row("淋证（石淋）", "气血瘀滞证").therapy, "理气活血，通淋排石");
  assert.deepEqual(row("石淋", "肾气不足证").formulas, ["济生肾气丸"]);
  for (const [disease, syndrome] of [["淋证（石淋）", "湿热蕴结证"], ["淋证（石淋）", "石阻气机证"]]) assert.deepEqual(row(disease, syndrome).formulas, ["石韦散"], syndrome);
  assert.deepEqual(row("淋证（热淋）", "膀胱湿热证").formulas, ["八正散"]);
});
check("19.5 追问引用体征写成键值对（\"T\":\"38.0\"）时照样读出这道题，不换成兜底题；别处写坏的照旧作废", () => {
  const record = "主诉：肉眼血尿1天\n现病史：左腰酸，尿急。体温38.0℃。";
  const plan = (evidence, tail = "") => `{"m02Plan":{"decision":"ask","rationale":"发热伴血尿需分清是否有寒战","questions":[{"question":"目前有无寒战？","reason":"寒战提示感染较重，影响就诊急缓","targetField":"tcmDetail","decisionBranch":"triage","sourceEvidence":[${evidence}],"options":[{"label":"有寒战","answer":"目前有寒战","requiresDetail":true},{"label":"无寒战","answer":"目前无寒战"}]${tail}}]}}`;
  const asked = (raw) => questionContract.parseM02PlanFromContent(questionContract.ensureQuestionStructuredEnvelope(raw, record, ""))?.questions[0]?.question;
  for (const evidence of ['"左腰酸，尿急"', '"左腰酸，尿急","T":"38.0"', '"T":"38.0","P":"100","左腰酸，尿急"', '"左腰酸，尿急","T":38.0']) assert.equal(asked(plan(evidence)), "目前有无寒战？", evidence);
  assert.notEqual(asked(plan('"左腰酸，尿急"', ',"T":}')), "目前有无寒战？", "别处的语法错误不修");
});
await asyncCheck("19.6 证素核对通过后缺省不另立兼证（合称照改）；打开时证名已带风字的不再补外风证，与证名寒热相反的虚证不补", async () => {
  const run = async (primary, secondaries, nature, prose, method, entry) => {
    const root = { overview: { tcmDiseaseName: "头晕", primarySyndrome: primary, secondarySyndromes: secondaries, tcmDiagnosticRationale: `${prose}，故为${primary}。`, overallPathogenesis: prose, overallTherapy: method, tcmDifferentials: [] },
      pathogenesis: { natureDifferentiation: { items: nature, rootDeficiency: nature.filter((item) => /虚/u.test(item)), branchExcess: nature.filter((item) => !/虚/u.test(item)), basis: "" }, locationDifferentiation: { items: [], details: [] }, chain: [], uncertainties: [] },
      therapy: { overallMethod: method, subTherapies: [] } };
    const decision = await closure.decideElementSupport(JSON.stringify(root), { recordText: "主诉：头晕。畏寒肢冷，面色㿠白，小便清长。" }, undefined, async (name) => ({ verdict: name === entry ? "pass" : "unknown", entry: name, strict: true, specific: 2, category: 1, listed: 0, distinct: 3, quotes: ["畏寒肢冷", "面色㿠白", "小便清长"] }));
    return JSON.parse(closure.applyElementSupportDecision(JSON.stringify(root), decision));
  };
  const cases = {
    heat: ["湿热内蕴证", [], ["湿热", "阳虚"], "湿热内蕴，兼阳虚不能温煦", "清热化湿，温阳益气", "阳虚证"],
    cold: ["心脾两虚证", [], ["气虚", "血虚", "阳虚"], "心脾两虚，兼阳虚不能温煦", "健脾益气，养血宁心，温阳定悸", "阳虚证"],
    wind: ["气脱证", ["风毒犯表证"], ["气脱", "风"], "风邪外袭肌肤，正气外脱", "益气固脱，疏风透表", "风淫证"],
    plain: ["脾虚湿困证", [], ["脾虚", "湿", "风"], "风邪外袭肌肤，脾虚湿困", "健脾化湿，祛风止痒", "风淫证"],
  };
  // 缺省不另立兼证（orch.elementPromoteSecondary 关）：证名、治法照旧。改成合称的照改。
  for (const [name, input] of Object.entries(cases)) {
    const out = await run(...input);
    assert.deepEqual([out.overview.secondarySyndromes, out.therapy.overallMethod], [input[1], input[4]], name);
  }
  const composite = await run("血虚证", [], ["血虚", "气虚"], "血虚失养，气虚不能推动", "养血益气", "气虚证");
  assert.equal(composite.overview.primarySyndrome, "气血两虚证", "有合称可改的照改");
  process.env.CDSS_V1_REWRITE_ON = "orch.elementPromoteSecondary";
  try {
    const [heat, cold, wind, plain] = [await run(...cases.heat), await run(...cases.cold), await run(...cases.wind), await run(...cases.plain)];
    assert.deepEqual([heat.overview.secondarySyndromes, heat.therapy.overallMethod], [[], cases.heat[4]], "打开时湿热证旁也不补阳虚证");
    assert.deepEqual(cold.overview.secondarySyndromes, ["阳虚证"], "对照：没有寒热相反的照补");
    assert.deepEqual(wind.overview.secondarySyndromes, ["风毒犯表证"], "已有风字的证名不再补外风证");
    assert.equal(plain.overview.secondarySyndromes.length, 1, "对照：证名没有风字的照补");
  } finally { delete process.env.CDSS_V1_REWRITE_ON; }
});
check("19.7 撤兼证时主证本身要的填精益智不跟着撤；主证与精无关的照撤", () => {
  assert.deepEqual(phrasing.therapyItemsOnlyFor("收复神气，填精益智", "脾肾两虚证", "髓海不足证"), []);
  assert.deepEqual(phrasing.therapyItemsOnlyFor("清热化湿，填精益髓", "肾精亏虚证", "湿热蕴结证"), ["填精益髓"]);
  assert.deepEqual(phrasing.therapyItemsOnlyFor("补肾填精，健脾益气", "脾气虚证", "肾精亏虚证"), ["健脾益气"]);
});

await asyncCheck("19.8 病名写成「西医病名（中医病名）」：取中医病名，不当西医病名重抽；病名带分型的不动", async () => {
  const half = (tcmDiseaseName, primarySyndrome) => JSON.stringify({ overview: { tcmDiseaseName, primarySyndrome }, therapy: { overallMethod: "疏风止咳" } });
  const { tcmNameOfBilingualDisease: name, canonicalTcmDiseaseName } = await lib("clinical-terminology"); const { withTcmDiseaseName } = await lib("m03-visit-reason-check.server"); const { tcmDiseaseFieldHoldsWesternName: western } = await lib("tcm-disease-differential-normalization");
  for (const [written, want] of [["骨关节炎（膝痹）", "膝痹"], ["膝痹（骨关节炎）", "膝痹"], ["急性阑尾炎(肠痈)", "肠痈"], ["糖尿病（消渴）", "消渴"], ["痹证（项痹）", undefined], ["血证（鼻衄）", undefined], ["咳嗽（感冒）", undefined], ["郁证（不寐）", undefined], ["骨关节炎", undefined], ["骨关节炎（待查）", undefined], ["膝骨关节炎（骨关节炎）", undefined], ["", undefined]]) assert.equal(name(written), want, written);
  assert.equal(canonicalTcmDiseaseName("骨关节炎（膝痹）", { overview: { primarySyndrome: "肝肾亏损证" } }), "膝痹");
  assert.equal(western("骨关节炎（膝痹）"), true); const fixed = JSON.parse(withTcmDiseaseName(half("骨关节炎（膝痹）", "肝肾亏损证"))); assert.equal(fixed.overview.tcmDiseaseName, "膝痹"); assert.equal(fixed.overview.primarySyndrome, "肝肾亏损证"); assert.equal(western(fixed.overview.tcmDiseaseName), false);
  const same = half("痹证（项痹）", "风寒湿痹阻证"); assert.equal(withTcmDiseaseName(same), same); assert.equal(withTcmDiseaseName("不是 JSON"), "不是 JSON");
});

if (failures.length) {
  console.error(`r1114 text: ${passed} passed, ${failures.length} failed\n\n${failures.join("\n")}`);
  process.exit(1);
}
console.log(`r1114 text: ${passed} checks passed`);
