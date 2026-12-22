// 第六十五轮 D 包（2026-11-28）：闸门与事实层的系统句式在交付时改成临床写法（src/lib/delivered-gate-wording.ts）。
// 甲方评审（r1086 verdicts3）判过错：「原文依据」「相关患者原文」「开方前处置去向」「处方前需完成评估」是系统用语，
// 「需优先复核，建议优先评估」同义反复。内部判据仍读原句（引文取活动性出血、处方前项与提示配对），只改交付出去的那一份。
// 每条断言都有反证（~/runlogs/r1018/work/r1087/D/counterproofs.md）。
import assert from "node:assert/strict";
import fs from "node:fs";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { alias: { "@": process.cwd() + "/src", "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js` } });
const wording = await jiti.import("../src/lib/delivered-gate-wording.ts");
const safety = await jiti.import("../src/lib/diagnosis-safety.ts");
const facts = await jiti.import("../src/lib/clinical-facts.ts");
const exclusion = await jiti.import("../src/lib/medicine-candidate-exclusion.ts");
const caution = await jiti.import("../src/lib/herb-caution-check.server.ts");
const localMedicines = await jiti.import("../src/lib/local-patent-medicine-candidates.ts");
const herbIdentity = await jiti.import("../src/lib/herb-textbook-identity.ts");
const smallTask = await jiti.import("../src/lib/cross-model-small-task.server.ts");
const dxName = await jiti.import("../src/lib/tcm-disease-differential-normalization.ts");
const dxAuthoring = await jiti.import("../src/lib/tcm-disease-differential-authoring.server.ts");
const surface = await jiti.import("../src/lib/delivered-surface.ts");
const treatmentCards = await jiti.import("../src/lib/tcm-treatment-capabilities.server.ts");
const caseTypes = await jiti.import("../src/lib/diagnosis-types.ts");
const herbFunction = await jiti.import("../src/lib/herb-function-display-source.ts");
const textbook = await jiti.import("../src/lib/tcm-textbook-syndromes.ts");
const pruning = await jiti.import("../src/lib/m04-modification-safety.ts");
const visibleSummary = await jiti.import("../src/lib/diagnosis-visible-summary.ts");
const stageContract = await jiti.import("../src/lib/diagnosis-stage-contract.ts");
const formulaOpening = await jiti.import("../src/lib/formula-original-delivery.ts");
const processingForms = await jiti.import("../src/lib/herb-processing-forms.ts");

let cases = 0;
async function check(id, title, body) {
  cases += 1;
  try { await body(); console.log(`✓ ${id} ${title}`); }
  catch (error) { process.exitCode = 1; console.log(`✗ ${id} ${title}\n  ${error.message}`); }
}
const SYSTEM_WORDS = /原文依据|相关患者原文|开方前处置去向|处方前需完成评估|处方前需澄清|建议优先评估|按复核结果处置/u;
const t = (value) => wording.deliveredGateText(value);

await check("1.1", "类目提示：去掉「原文依据」与同义反复，引文与类目保留，幂等", () => {
  const src = "心血管相关表现需优先复核，建议优先评估。原文依据：“近1月加重，劳累后明显，伴胸闷气短，动则尤甚”";
  const out = t(src);
  assert.equal(out, "心血管相关表现：「近1月加重，劳累后明显，伴胸闷气短，动则尤甚」，需尽快评估");
  assert.equal(t(out), out);
  const pre = t("心血管相关表现需优先复核；处方前需完成评估。原文依据：“近1月加重，劳累后明显，伴胸闷气短，动则尤甚”");
  assert.equal(pre, out, "提示与处方前项改写成同一句");
});

await check("1.2", "生命体征类目：复测的意思保留", () => {
  assert.equal(t("生命体征异常需优先复测并结合症状评估，建议优先评估。原文依据：“体温 38.2℃”"), "生命体征异常：「体温 38.2℃」，需尽快复测并结合症状评估");
});

await check("1.3", "紧急档提示与处方前项：写成接诊医生立即当面评估并处置", () => {
  const advisory = t("心血管相关表现需优先复核，建议立即由接诊医生现场复核并按复核结果处置。原文依据：“突发胸骨后压榨样疼痛1小时”");
  assert.equal(advisory, "心血管相关表现：「突发胸骨后压榨样疼痛1小时」，需接诊医生立即当面评估并处置");
  const item = t("正式采纳前需优先完成临床评估（心血管相关表现需优先复核；需立即现场复核并完成相应处置后再评估处方。原文依据：“突发胸骨后压榨样疼痛1小时”）");
  assert.equal(item, "使用本方前需先完成临床评估（心血管相关表现：「突发胸骨后压榨样疼痛1小时」，需接诊医生立即当面评估并处置）");
});

await check("1.4", "升级说明：理由留下，「相关患者原文」清单去掉，括号不被吞", () => {
  const src = "正式采纳前需优先完成临床评估（感染相关表现需优先复核；处方前需完成评估。原文依据：“最高体温39.2℃”。高热伴白细胞显著升高，提示急性细菌性化脓性感染，需优先复核并考虑抗感染治疗。相关患者原文：最高体温39.2℃、白细胞14.2×10^9/L）";
  const out = t(src);
  assert.match(out, /高热伴白细胞显著升高，提示急性细菌性化脓性感染/u);
  assert.doesNotMatch(out, /相关患者原文|白细胞14\.2/u);
  assert.match(out, /）$/u);
  assert.doesNotMatch(out, /。）/u);
});

await check("1.5", "处置去向三档与红旗句：引文、要排除的情况保留", () => {
  assert.equal(t("开方前处置去向：宜先由西医相关专科尽快评估（需排除：稳定性心绞痛/冠心病（劳力性胸痛伴心电图缺血改变））；处方前需完成评估。原文依据：“每于劳累时出现胸骨后刺痛”"),
    "「每于劳累时出现胸骨后刺痛」，宜尽快到相关专科评估，排除稳定性心绞痛/冠心病（劳力性胸痛伴心电图缺血改变）");
  assert.equal(t("现有资料提示需立即急诊评估（需排除：急性心肌梗死），原文依据：“突发胸骨后压榨样疼痛1小时”"),
    "「突发胸骨后压榨样疼痛1小时」，需立即急诊评估，排除急性心肌梗死");
  assert.equal(t("开方前处置去向：需先澄清「有无黑便」以排除上消化道出血；处方前需澄清。原文依据：“胃脘隐痛”"),
    "「胃脘隐痛」，需先问清「有无黑便」以排除上消化道出血");
});

await check("1.6", "指南征象与通用尾巴：「处方前需完成评估」去掉，其余照留", () => {
  assert.equal(t("疑似感染伴脓毒症高危指标：心率 ≥140 次/分（实测心率 158次/分，NICE NG254），宜当天评估是否为脓毒症（需排除：脓毒症）；处方前需完成评估"),
    "疑似感染伴脓毒症高危指标：心率 ≥140 次/分（实测心率 158次/分，NICE NG254），宜当天评估是否为脓毒症（需排除：脓毒症）");
  assert.equal(t("发热伴皮疹（NICE NG143红色征象），需立即急诊评估。原文依据：“皮疹压之不褪色”"),
    "发热伴皮疹（NICE NG143红色征象）：「皮疹压之不褪色」，需立即急诊评估");
});

await check("1.7", "不认的句子原样返回（闭集）", () => {
  for (const value of ["已记录妊娠、哺乳或备孕阳性/可疑状态", "当前用药（明确有/无及药物清单）", "体温 39.2℃ 需尽快复测，并结合寒战、意识、循环及感染灶评估", ""]) {
    assert.equal(t(value), value);
  }
});

await check("2.1", "交付闸门：红旗、提示、缺项、语义分诊改写；状态、reasons、缺项代码不动；原闸门对象不被改", () => {
  const gate = {
    status: "needs_information",
    redFlags: ["现有资料提示需立即急诊评估（需排除：急性心肌梗死），原文依据：“突发胸痛1小时”"],
    advisories: ["心血管相关表现需优先复核，建议优先评估。原文依据：“胸闷”"],
    missingItems: ["正式采纳前需优先完成临床评估（心血管相关表现需优先复核；处方前需完成评估。原文依据：“胸闷”）"],
    missingItemCodes: ["priority_evaluation"],
    reasons: ["辨证信息已具备；剂量级候选处方前需补齐或复核：正式采纳前需优先完成临床评估（心血管相关表现需优先复核；处方前需完成评估。原文依据：“胸闷”）。"],
    semanticTriage: { status: "checked", findings: ["心血管相关表现需优先复核；处方前需完成评估。原文依据：“胸闷”"] },
  };
  const before = JSON.stringify(gate);
  const view = wording.deliveredSafetyGateView(gate);
  assert.equal(JSON.stringify(gate), before, "原对象不变（内部判据仍读原句）");
  for (const list of [view.redFlags, view.advisories, view.missingItems, view.semanticTriage.findings]) {
    assert.ok(list.length === 1 && !SYSTEM_WORDS.test(list[0]), JSON.stringify(list));
  }
  assert.equal(view.status, gate.status);
  assert.deepEqual(view.reasons, gate.reasons);
  assert.deepEqual(view.missingItemCodes, gate.missingItemCodes);
  assert.equal(view.semanticTriage.status, "checked");
});

await check("2.2", "红旗接口：顶层 redFlags/advisories 与 safetyGate 走同一交付视图（两个分支都接）", () => {
  const source = fs.readFileSync("src/app/api/diagnosis/red-flags/route.ts", "utf8");
  assert.equal((source.match(/safetyGate: deliveredSafetyGateView\(/gu) || []).length, 2, "两个返回分支的 safetyGate");
  assert.equal((source.match(/documentedRedFlagFields\(deliveredSafetyGateView\(/gu) || []).length, 2, "两个返回分支的顶层字段");
  // 给语义事实的仍是原闸门（事实投影按原句判红旗；页面拿到的签名事实不能改）。
  assert.equal((source.match(/deliveredClinicalFactsForApiCaller\([^)]*,\s*(?:deterministicGate|gated\.safetyGate)\)/gu) || []).length, 2);
});

await check("2.3", "内部仍读原句：处方前项与提示的配对没被交付改写影响", () => {
  const advisory = "心血管相关表现需优先复核，建议优先评估。原文依据：“胸闷”";
  assert.equal(facts.urgentPrescriptionItemForAdvisory(advisory), "心血管相关表现需优先复核；处方前需完成评估。原文依据：“胸闷”");
});

await check("3.1", "开方正文「处方前请核实以下事项」与随访「待核实信息」用同一改写", () => {
  const text = safety.prescriptionReviewItemsText([
    "正式采纳前需优先完成临床评估（心血管相关表现需优先复核；处方前需完成评估。原文依据：“胸闷”）",
    "当前用药（明确有/无及药物清单）",
  ]);
  assert.ok(!SYSTEM_WORDS.test(text), text);
  assert.match(text, /心血管相关表现：「胸闷」，需尽快评估/u);
  assert.match(text, /当前用药（明确有\/无及药物清单）/u);
  const source = fs.readFileSync("src/lib/diagnosis-safety.ts", "utf8");
  assert.match(source, /const missingAdvisory = [^\n]*reviewableMissingItems\(state, gate\.missingItems\)\.map\(deliveredGateText\)/u);
});

await check("3.2", "随访「综合风险判断」与「医生需确认事项」：红旗病例给了剂量时，闸门句按交付写法；状态与采纳门槛不变", () => {
  const types = jiti("../src/lib/diagnosis-types.ts");
  const raw = { chiefComplaint: "黑便1天", patient: { sex: "男", age: 50 }, symptoms: { 现病史: "今日解黑便2次，头晕乏力。" } };
  const gated = safety.withSafetyGate(types.normalizeCaseStateInput(raw));
  assert.equal(gated.safetyGate.status, "red_flag");
  // 事实层写进闸门的急诊句（生产 d096–d100 原样出现在「综合风险判断」里）。
  const injected = "现有资料提示需立即急诊评估（需排除：急性上消化道出血），原文依据：“今日解黑便2次”";
  const state = { ...gated, safetyGate: { ...gated.safetyGate, redFlags: [...gated.safetyGate.redFlags, injected] }, reasoningPrescribe: {
    schemaVersion: "tcm-cdss-reasoning-v2", stage: "prescribe",
    formula: { candidates: [{ name: "归脾汤加减", herbs: [{ name: "黄芪", dose: "15g", role: "君" }, { name: "白术", dose: "10g", role: "臣" }], decoction: { followUpAfterDoses: 7, followUpAfterDays: 7 } }] },
  } };
  const text = JSON.stringify(safety.buildDeterministicRiskFollowupPayload(state, null));
  assert.match(text, /存在未解除的急危重红旗/u);
  assert.match(text, /红旗解除前不得采纳本方/u);
  assert.match(text, /「今日解黑便2次」，需立即急诊评估，排除急性上消化道出血/u);
  assert.ok(!SYSTEM_WORDS.test(text), text.slice(0, 400));
  assert.equal(state.safetyGate.redFlags.at(-1), injected, "原闸门对象不被改");
});

await check("4.1", "中成药就诊边界：说明书「体温超过N℃者应去医院就诊」而本例已超过的不推荐；服药以后的条件不算；未超过的照推", () => {
  const label = { riskNote: "忌食辛辣。如有高热体温超过38.5℃及扁桃体肿大者，请及时上医院就诊。服药3天症状无缓解，应去医院就诊。" };
  assert.equal(exclusion.medicineLabelConflictsWithCase(label, "患者年龄：30岁\n主诉：咽痛2天\n体温 38.6℃"), true);
  assert.equal(exclusion.medicineLabelConflictsWithCase(label, "患者年龄：30岁\n主诉：咽痛2天\n体温 37.8℃"), false);
  assert.equal(exclusion.medicineLabelConflictsWithCase({ riskNote: "服药3天后仍发热、体温超过38.5℃者，应去医院就诊。" }, "患者年龄：30岁\n主诉：咽痛2天\n体温 39.5℃"), false, "服药以后才判的条件");
});

await check("4.2", "中成药就诊边界：说明书写到的当前表现（化脓）病历已有的不推荐，病历否认的照推", () => {
  const label = { riskNote: "扁桃体有化脓或发热体温超过38.5℃的患者应去医院就诊。" };
  assert.equal(exclusion.medicineLabelConflictsWithCase(label, "患者年龄：30岁\n现病史：咽痛2天，双侧扁桃体肿大，表面见黄白色脓点\n体温 37.6℃"), true);
  assert.equal(exclusion.medicineLabelConflictsWithCase(label, "患者年龄：30岁\n现病史：咽痛2天，扁桃体无脓点\n体温 37.6℃"), false);
});

await check("4.3", "未满12岁、说明书只有成人口服量的不推荐；带儿童分档的、外用按患处取量的、成人与未登记年龄的照推", () => {
  const adultOnly = localMedicines.findLocalPatentMedicineLabel("外感风寒颗粒");
  assert.ok(adultOnly?.usage, "说明书在库");
  assert.equal(exclusion.medicineLabelConflictsWithCase(adultOnly, "患者年龄：5岁\n主诉：恶寒发热1天"), true);
  assert.equal(exclusion.medicineLabelConflictsWithCase(adultOnly, "主诉：恶寒发热1天", 5), true, "规划阶段由调用方传年龄");
  assert.equal(exclusion.medicineLabelConflictsWithCase(adultOnly, "患者年龄：35岁\n主诉：恶寒发热1天"), false);
  assert.equal(exclusion.medicineLabelConflictsWithCase(adultOnly, "主诉：恶寒发热1天"), false, "年龄未登记按成人");
  const childBands = localMedicines.findLocalPatentMedicineLabel("小儿感冒颗粒");
  assert.equal(exclusion.medicineLabelConflictsWithCase(childBands, "患者年龄：5岁\n主诉：发热1天"), false);
  // 分档用中文数字、药名不带「小儿」的照推（第六十四轮的用量解析认不出这种分档，用量栏仍写待核定）；只说「小儿酌减或遵医嘱」的不算写了儿童量。
  assert.equal(exclusion.medicineLabelConflictsWithCase({ name: "感冒清热颗粒", usage: "开水冲服，一岁至三岁一次半袋，四岁至七岁一次1袋，一日2次。" }, "患者年龄：5岁\n主诉：发热1天"), false);
  assert.equal(exclusion.medicineLabelConflictsWithCase({ name: "喉咽清口服液", usage: "口服，一次10～20ml，一日3次；小儿酌减或遵医嘱。" }, "患者年龄：8岁\n主诉：咽痛2天"), true);
  const topical = localMedicines.findLocalPatentMedicineLabel("冰矾清毒生肌散");
  assert.equal(exclusion.medicineLabelConflictsWithCase(topical, "患者年龄：3岁\n主诉：口腔溃疡2天"), false);
  const planner = fs.readFileSync("src/lib/medicine-candidate-planner.server.ts", "utf8");
  assert.match(planner, /medicineLabelConflictsWithCase\([^\n]*exclusionText, authoritativePatientAgeYears\(caseState\)/u);
});

await check("5.1", "候选方药味命中教材【使用注意】一律留用并写统一停服提示，不写「本方仍含、不宜采用」", () => {
  const item = herbIdentity.textbookHerbCautionItems("香薷").find((row) => row.strength !== "慎");
  assert.ok(item, "香薷的教材忌用条目在库");
  const content = `<!-- DIAGNOSIS_JSON_START -->\n${JSON.stringify({ stage: "prescribe", formula: { candidates: [{ name: "新加香薷饮", herbs: [
    { name: "香薷", dose: "6g", role: "君", function: "发汗解暑" }, { name: "金银花", dose: "9g", role: "臣" }, { name: "连翘", dose: "9g", role: "臣" }, { name: "厚朴", dose: "6g", role: "佐" },
  ] }], modifications: [] }, nonPharma: { precautions: [] } })}\n<!-- DIAGNOSIS_JSON_END -->`;
  const out = caution.applyHerbCautionHits(content, [{ id: 0, herb: "香薷", item, quote: "汗出不多而热不解", mention: "汗出" }]);
  const root = JSON.parse(out.split("<!-- DIAGNOSIS_JSON_START -->")[1].split("<!-- DIAGNOSIS_JSON_END -->")[0]);
  const reasons = (root.formula.candidates[0].herbs.find((herb) => herb.name === "香薷")?.verificationReasons || []).join("");
  assert.ok(reasons, "香薷留在方中并写明说明");
  assert.doesNotMatch(reasons, /不宜采用此味|本方仍含/u, reasons);
  assert.match(reasons, /《中药学》香薷【使用注意】.*本例见「汗出」，用香薷期间若该情况加重即停服/u, reasons);
});

await check("6.1", "小任务 json_object：提示词缺「json」时补进系统消息（DeepSeek 否则 400），已有的原样不动；外治卡核对提示词本身也写明", () => {
  const without = [{ role: "system", content: "逐张核对治疗项目。按输入顺序返回 {\"cards\":[]}" }, { role: "user", content: "{}" }];
  const fixed = smallTask.withJsonWord(without);
  assert.match(fixed[0].content, /json/iu);
  assert.equal(fixed[1].content, "{}");
  const withWord = [{ role: "system", content: "只输出 JSON：{}" }, { role: "user", content: "x" }];
  assert.equal(smallTask.withJsonWord(withWord), withWord, "已有 json 的不改（记忆键不变）");
  const source = fs.readFileSync("src/lib/cross-model-small-task.server.ts", "utf8");
  assert.match(source, /messages: withJsonWord\(messages\)/u);
  assert.match(fs.readFileSync("src/lib/tcm-treatment-card-review.server.ts", "utf8"), /role: "system", content: '[^']*JSON/u);
});

await check("7.1", "已确立诊断的复诊去向：异常子宫出血写妇科与内膜评估（甲方百例 D056 只写「相关专科」）；表里没有的病仍写相关专科", () => {
  const target = safety.priorityTargetWithEstablishedDiagnosis({ focus: "异常子宫出血、子宫内膜病变或凝血功能异常", window: "within_3d" }, { name: "异常子宫出血" });
  const text = safety.priorityEvaluationFirstStep(target);
  assert.match(text, /^已考虑异常子宫出血，请在3天内到妇科就诊，完成盆腔超声评估子宫内膜/u, text);
  const other = safety.priorityEvaluationFirstStep(safety.priorityTargetWithEstablishedDiagnosis({ focus: "慢性胃炎、上消化道出血", window: "within_3d" }, { name: "慢性胃炎" }));
  assert.match(other, /相关专科/u, other);
});

await check("8.1", "鉴别病名改名后再按同一判据判一次：改成与本病同一个病的（乳汁不行→产后缺乳 对 缺乳）丢掉，补写计数与交付一致", () => {
  assert.deepEqual(dxName.resolveTcmDiseaseDifferentialName("乳汁不行", "缺乳"), { action: "drop", from: "乳汁不行" });
  assert.deepEqual(dxName.resolveTcmDiseaseDifferentialName("产后缺乳", "缺乳"), { action: "drop", from: "产后缺乳" });
  // 对别的病照旧改成国标名。
  assert.deepEqual(dxName.resolveTcmDiseaseDifferentialName("乳汁不行", "乳痈"), { action: "rename", name: "产后缺乳", from: "乳汁不行" });
  // 补写计数（M03 收口）不再把它算作留得下的一项，于是会去补第二项（D062 交付时只剩乳痈一项）。
  assert.deepEqual(dxAuthoring.retainableDiseaseDifferentialRows([{ diseaseName: "乳痈" }, { diseaseName: "乳汁不行" }], "缺乳", { sex: "女" }).map((item) => item.name), ["乳痈"]);
  // 归一结果幂等：改名得到的名字再判一次不再变。
  for (const [name, disease] of [["乳汁不行", "乳痈"], ["风湿性关节炎", "骨关节炎"], ["带状疱疹", "热疮"], ["荨麻疹", "湿疮"]]) {
    const first = dxName.resolveTcmDiseaseDifferentialName(name, disease);
    if (first.action === "drop") continue;
    assert.equal(dxName.resolveTcmDiseaseDifferentialName(first.name, disease).action === "drop", false, `${name}→${first.name}`);
    const again = dxName.resolveTcmDiseaseDifferentialName(first.name, disease);
    assert.equal(again.name, first.name, `${name}→${first.name}→${again.name}`);
  }
});

await check("8.2", "教材写明的鉴别「干呕」对呃逆保留（评审 D032）；对教材没列它的病照旧不收", () => {
  assert.deepEqual(dxName.resolveTcmDiseaseDifferentialName("干呕", "呃逆"), { action: "keep", name: "干呕" });
  assert.equal(dxName.resolveTcmDiseaseDifferentialName("干呕", "胃痛").action, "drop");
  assert.equal(dxName.resolveTcmDiseaseDifferentialName("干呕", "呕吐").action, "drop");
  // 补写核对的超时：本机配对臂里 3 秒掐断两条核对、候选随之丢掉。
  const source = fs.readFileSync("src/lib/tcm-disease-differential-authoring.server.ts", "utf8");
  assert.match(source, /const CROSS_CHECK_TIMEOUT_MS = 5_000;/u);
});

await check("9.1", "待核实项写要了解的内容本身：「X未记录」去掉「未记录」；不是这种写法的照留", () => {
  const subject = { schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose", overview: { tcmDiseaseName: "鼻渊", primarySyndrome: "肺经风热证", primarySyndromeResolution: "bounded" },
    pathogenesis: { uncertainties: [
      { item: "鼻黏膜色泽未记录", reason: "寒热属性需局部望诊确认", affects: "证候细节" },
      { item: "涕的色质", reason: "辨寒热", affects: "选方" },
      { item: "未记录项较多", reason: "影响判断", affects: "证候" },
    ] } };
  const items = surface.projectDeliveredReasoning(subject, { recordText: "鼻塞流涕3天。" }).pathogenesis.uncertainties.map((row) => row.item);
  assert.deepEqual(items, ["鼻黏膜色泽", "涕的色质", "未记录项较多"]);
});

await check("10.1", "外治：模型把项目绑在主证节点上，与服务端补的同一项目同样按病名取教材方案（d082 内痔：提名针刺、耳穴反而整张丢掉）", () => {
  const before = process.env.TCM_CLINIC_TREATMENT_CAPABILITIES;
  process.env.TCM_CLINIC_TREATMENT_CAPABILITIES = "acupuncture,auricular,tuina,cupping";
  try {
    // 主证节点写的是便秘的病机（认出的是便秘标签），病名是内痔：教材痔疮节有针刺、耳穴方案。
    const dx = { stage: "diagnose", contractSignatureVersion: "tcm-cdss-m03-signature-v5", contractSignature: "hmac-sha256:" + "a".repeat(64),
      overview: { tcmDiseaseName: "内痔", primarySyndrome: "风伤肠络证", overallPathogenesis: "风热伤及肠络，血不循经" },
      pathogenesis: { chain: [{ nodeId: "P1", pathogenesis: "肠道失润，传导失常", therapyDirection: "润肠通便", syndromeEvidence: "口干；舌红，苔薄黄", patientFact: "大便干结，2～3日一行" }] },
      therapy: { overallPrinciple: "实则泻之", overallMethod: "清热凉血，祛风止血" }, westernDiagnosis: { primary: { name: "内痔" } } };
    const state = safety.withSafetyGate(caseTypes.normalizeCaseStateInput({ chiefComplaint: "排便时肛门滴鲜血1周", patient: { sex: "男", age: 46 },
      symptoms: { 现病史: "排便时肛门滴血，色鲜红，量少，大便干结，2～3日一行，口干。" }, tongue: "舌红，苔薄黄", pulse: "脉数", conversation: [] }));
    const delivered = (proposals) => treatmentCards.compileTcmTreatmentRecommendations(proposals, dx, state)
      .filter((card) => !treatmentCards.treatmentCardUndeliverable(card)).map((card) => card.projectCode).sort();
    const unnominated = delivered([]);
    assert.ok(unnominated.includes("acupuncture") && unnominated.includes("auricular"), JSON.stringify(unnominated));
    assert.deepEqual(delivered([{ projectCode: "acupuncture", targetRef: "P1" }, { projectCode: "auricular", targetRef: "P1" }]), ["acupuncture", "auricular"]);
    // 绑到不存在的节点仍丢掉、不改绑（第二轮起的底线）。
    assert.equal(delivered([{ projectCode: "acupuncture", targetRef: "P9" }]).includes("acupuncture"), false);
  } finally {
    if (before === undefined) delete process.env.TCM_CLINIC_TREATMENT_CAPABILITIES; else process.env.TCM_CLINIC_TREATMENT_CAPABILITIES = before;
  }
});

await check("11.1", "功效栏按方义选句：方义写「温阳散寒」「温经通阳」「温胃」时选到助阳化气、温通经脉、温中止呕，不落到第一条功效（d030 脾胃虚寒方的桂枝曾写「发汗解肌」）；桂枝汤照旧发汗解肌", () => {
  const pick = (name, analysisUse) => herbFunction.selectGroundedHerbFunction({ name, role: "", target: "", therapy: "", modelText: "", analysisUse }).text;
  assert.equal(pick("桂枝", "温阳散寒"), "助阳化气");
  assert.equal(pick("桂枝", "温经通阳"), "温通经脉");
  assert.equal(pick("生姜", "温胃引药"), "温中止呕");
  assert.equal(pick("桂枝", "解肌发表，调和营卫"), "发汗解肌");
  assert.equal(pick("生姜", "辛温解表，发散风寒"), "解表散寒");
});

await check("11.2", "功效栏兜底：方义、病机与治法都对不上时，没有表证的方不默认取解表类（胸痹的柴胡、瘀血头痛的葱白）；方义写了疏风、少阳证照取", () => {
  const pick = (name, analysisUse, therapy) => herbFunction.selectGroundedHerbFunction({ name, role: "", target: "", therapy, modelText: "", analysisUse }).text;
  assert.equal(pick("柴胡", "行气宽胸", "活血化瘀，行气止痛；心血瘀阻证"), "疏肝解郁");
  assert.equal(pick("葱白", "辛通走窜引药上行", "活血化瘀，通窍止痛；瘀血头痛"), "散寒通阳");
  assert.equal(pick("柴胡", "和解少阳", "和解少阳；邪犯少阳证"), "疏散退热");
  assert.equal(pick("牛蒡子", "疏风", "疏肝清胃，通乳散结；肝胃郁热证"), "疏散风热");
  assert.equal(pick("葛根", "升发清阳", "补气健脾；脾气虚证"), "升阳止泻");
});

await check("13.1", "开方阶段找教材行：证名是本病某行加了虚实寒热要素的写法、且推荐方向就是那一行的代表方时用那一行（d011 喘证·肾阳虚证 曾查不到行而另起自拟方）", () => {
  assert.equal(textbook.textbookRowForSyndrome("喘证", "肾阳虚证"), undefined);
  const row = textbook.textbookRowForSyndrome("喘证", "肾阳虚证", { formulaDirection: "金匮肾气丸合参蛤散加减" });
  assert.equal(row?.syndromeName, "肾虚证");
  assert.match(textbook.buildTextbookFormulaContext("喘证", "肾阳虚证", { formulaDirection: "金匮肾气丸合参蛤散加减" }), /金匮肾气丸/u);
  // 方向不是那一行的代表方、或证名不是那一行的加写，都不取。
  assert.equal(textbook.textbookRowForSyndrome("喘证", "肾阳虚证", { formulaDirection: "右归丸加减" }), undefined);
  assert.equal(textbook.textbookRowForSyndrome("喘证", "脾阳虚证", { formulaDirection: "金匮肾气丸合参蛤散加减" }), undefined);
  // 精确对上的照旧，不受方向影响。
  assert.equal(textbook.textbookRowForSyndrome("喘证", "肾虚证", { formulaDirection: "生脉散加减" })?.syndromeName, "肾虚证");
  // 开方提示词的两处都把推荐方向传进来（教材行与教材方药一段同一行）。
  const prompts = fs.readFileSync("src/lib/diagnosis-prompts.ts", "utf8");
  assert.equal((prompts.match(/formulaDirection: diagnoseReasoning\.overview\.recommendedFormulaDirection \|\| ""/gu) || []).length, 2);
});

await check("12.1", "治则跟最终治法：交付面按最终治法重推，只在定稿通读亲自改过治则时保留（d024 肝阳上亢证治法补上「滋肾养阴」，治则曾停在「实则泻之」）", () => {
  const subject = { schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose",
    overview: { tcmDiseaseName: "眩晕", primarySyndrome: "肝阳上亢证", primarySyndromeResolution: "resolved" },
    pathogenesis: { natureDifferentiation: { resolution: "resolved", items: ["阳亢", "阴虚"], rootDeficiency: ["肾阴虚"], branchExcess: ["肝阳上亢"] } },
    therapy: { overallPrinciple: "实则泻之", overallMethod: "平肝潜阳，清火息风，滋肾养阴" } };
  const recordText = "头晕目眩2月，急躁易怒，腰膝酸软。舌红苔黄，脉弦细数。";
  assert.equal(surface.projectDeliveredReasoning(structuredClone(subject), { recordText }).therapy.overallPrinciple, "标本兼治");
  assert.equal(surface.projectDeliveredReasoning(structuredClone(subject), { recordText, preservePreparedPrinciple: true }).therapy.overallPrinciple, "实则泻之");
  const api = fs.readFileSync("src/lib/diagnosis-api.ts", "utf8");
  assert.match(api, /preservePreparedPrinciple: finalConsistencyReviewMode\(\) === "on" && reviewSetPrinciple,/u);
  assert.match(api, /if \(stage === "diagnose" && result\.applied\.includes\("治则"\)\) reviewSetPrinciple = true;/u);
});

await check("14.1", "以西医病名立节的教材病（肩关节周围炎交付为漏肩风）：补写鉴别按交付名排除本病，不再把「漏肩风」补成自己的鉴别（p100c C045 鉴别只剩一项）", () => {
  assert.deepEqual(dxName.resolveTcmDiseaseDifferentialName("漏肩风", "肩关节周围炎"), { action: "drop", from: "漏肩风" });
  assert.equal(dxName.tcmDifferentialDiseaseKey("肩关节周围炎"), dxName.tcmDifferentialDiseaseKey("漏肩风"));
  const rows = [{ diseaseName: "漏肩风", reason: "肩痛", distinguishingPoints: "本例右肩疼痛" }, { diseaseName: "落枕", reason: "颈肩痛", distinguishingPoints: "本例颈部活动不诱发" }];
  assert.deepEqual(dxAuthoring.retainableDiseaseDifferentialRows(rows, "肩关节周围炎").map((item) => item.name), ["落枕"]);
  // 中医病名本身不受影响；分型病照旧按所属的病比。
  assert.deepEqual(dxName.resolveTcmDiseaseDifferentialName("落枕", "肩关节周围炎"), { action: "keep", name: "落枕" });
  assert.equal(dxName.resolveTcmDiseaseDifferentialName("吐血", "血证（鼻衄）").action, "keep");
  // 补写用交付病名去找教材鉴别。
  const source = fs.readFileSync("src/lib/tcm-disease-differential-authoring.server.ts", "utf8");
  assert.match(source, /const diseaseName = diseaseNameWithRecordSubtype\(textbookSectionDeliveryName\(text\(overview\?\.tcmDiseaseName\)\), context\.recordText\);/u);
});

await check("14.2", "教材本病列出的两三字中医病名不合「…痛/证」构词也收（颤证的瘛疭、疳证的积滞、痿证的偏枯）；生理状态与西医俗名不收；「詈核」读作臖核", () => {
  assert.deepEqual(dxName.resolveTcmDiseaseDifferentialName("瘛疭", "颤证"), { action: "keep", name: "瘛疭" });
  assert.equal(dxName.resolveTcmDiseaseDifferentialName("积滞", "疳证").action, "keep");
  assert.equal(dxName.resolveTcmDiseaseDifferentialName("偏枯", "痿证").action, "keep");
  assert.equal(dxName.resolveTcmDiseaseDifferentialName("绝经后", "带下过少").action, "drop");
  assert.equal(dxName.resolveTcmDiseaseDifferentialName("早孕", "月经后期").action, "drop");
  assert.equal(dxName.resolveTcmDiseaseDifferentialName("癞皮病", "日晒疮").action, "drop");
  // 西医病名照旧挡掉（教材列在鉴别句里的肠梗阻）。
  assert.equal(dxName.resolveTcmDiseaseDifferentialName("肠梗阻", "腹痛").action === "keep" && dxName.resolveTcmDiseaseDifferentialName("肠梗阻", "腹痛").name === "肠梗阻", false);
  const names = textbook.textbookDifferentialsForDisease("瘰疬", 50).map((item) => item.name);
  assert.ok(names.includes("臖核") && !names.includes("詈核"), names.join("、"));
});

await check("14.3", "病机与辨证依据里的引段保持病历原文：只去掉值里自带舌/脉字的栏名（「脉象：脉弦」→「脉弦」），「脉象：滑数」不改写成「脉滑数」（26e9342 曾这样改，开方侧逐字复核判未接地，p100c 11/100 不给剂量）；再投影不变", () => {
  const subject = { schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose",
    overview: { tcmDiseaseName: "咳嗽", primarySyndrome: "痰热郁肺证", primarySyndromeBasis: ["咳黄痰", "脉象：滑数", "舌象：舌红，苔黄腻"] },
    pathogenesis: {
      natureDifferentiation: { items: ["热"], basis: "咳黄痰；舌象：舌红，苔黄腻；脉象：滑数", resolution: "resolved" },
      locationDifferentiation: { items: ["肺"], details: [{ location: "肺", basis: "脉象：脉弦滑" }], resolution: "resolved" },
      symptomClusters: [{ symptoms: ["咳黄痰", "脉象：滑数"], mechanism: "痰热" }],
      chain: [{ nodeId: "P1", patientFact: "咳黄痰", syndromeEvidence: "舌象：舌红；脉象：滑数", pathogenesis: "痰热郁肺", therapyDirection: "清热化痰" }],
    },
    therapy: { overallPrinciple: "实则泻之", overallMethod: "清热化痰" } };
  const recordText = "咳嗽咳黄痰3天。\n舌象：舌红，苔黄腻\n脉象：滑数";
  const out = surface.projectDeliveredReasoning(structuredClone(subject), { recordText });
  assert.ok(out.overview.primarySyndromeBasis.includes("脉象：滑数"), JSON.stringify(out.overview.primarySyndromeBasis));
  assert.ok(!out.overview.primarySyndromeBasis.some((item) => item === "脉滑数"));
  assert.equal(out.pathogenesis.chain[0].syndromeEvidence, "舌红；脉象：滑数");
  const twice = surface.projectDeliveredReasoning(structuredClone(out), { recordText });
  assert.deepEqual(twice.pathogenesis, out.pathogenesis);
  assert.deepEqual(twice.overview.primarySyndromeBasis, out.overview.primarySyndromeBasis);
  // 源码钉：不再有把栏名改写成非原文的写法。
  const source = fs.readFileSync("src/lib/delivered-surface.ts", "utf8");
  assert.doesNotMatch(source, /\$1脉"\)|\$1舌"\)/u);
});

await check("14.4", "病机链两栏保留病历原文：投影一次即稳定，再投影不变；开方侧对签名 M03 的逐字复核照样通过（26e9342 曾把「脉象：弦」写成「脉弦」，p100c 11/100 整页不给剂量）", () => {
  const subject = { schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose",
    overview: { tcmDiseaseName: "膝痹", primarySyndrome: "气滞血瘀证", primarySyndromeBasis: ["屈膝受限"] },
    pathogenesis: { chain: [
      { nodeId: "P1", patientFact: "右膝疼痛屈伸不利", syndromeEvidence: "屈膝受限", pathogenesis: "气滞血瘀，经络不通", therapyDirection: "活血化瘀，通络止痛" },
      { nodeId: "P2", patientFact: "久行后加重", syndromeEvidence: "脉象：弦", pathogenesis: "气血郁滞于膝部经络", therapyDirection: "活血化瘀，通络止痛" },
    ] },
    therapy: { overallPrinciple: "实则泻之", overallMethod: "活血化瘀，通络止痛", subTherapies: [
      { therapy: "活血化瘀，通络止痛", targetPathogenesis: "气滞血瘀，经络不通" }, { therapy: "活血化瘀，通络止痛", targetPathogenesis: "气血郁滞于膝部经络" }] } };
  const recordText = "右膝疼痛半年，屈伸不利，久行后加重，屈膝受限。脉象：弦。";
  const once = surface.projectDeliveredReasoning(structuredClone(subject), { recordText });
  assert.equal(once.pathogenesis.chain[1].syndromeEvidence, "脉象：弦");
  const twice = surface.projectDeliveredReasoning(structuredClone(once), { recordText });
  assert.deepEqual(twice.pathogenesis.chain, once.pathogenesis.chain);
  // 源码钉：病机链两栏只走不改原文的去栏名。
  const source = fs.readFileSync("src/lib/delivered-surface.ts", "utf8");
  assert.match(source, /for \(const key of \["patientFact", "syndromeEvidence"\]\) \{\n\s+if \(typeof row\[key\] === "string"\) row\[key\] = clinicalFieldLabelsRemovedVerbatim\(row\[key\]\) \|\| row\[key\];/u);
});

await check("14.5", "原方没有、教材写「忌服」而病历正是这种情况的药味（熟地黄「食少便溏者忌服」，病历食欲下降、大便稀溏）：定稿单味拿出写明依据，不再标「不宜采用此味」又照留（甲方标准病历 3）", () => {
  const content = (name, herbs) => `前文\n<!-- DIAGNOSIS_JSON_START -->\n${JSON.stringify({ schemaVersion: "tcm-cdss-reasoning-v2", stage: "prescribe",
    overview: { tcmDiseaseName: "头痛", primarySyndrome: "血虚头痛" },
    formula: { candidates: [{ name, herbs, formulaAnalysis: herbs.map((herb) => herb.name).join("、"), notApplicable: "" }], modifications: [] } })}\n<!-- DIAGNOSIS_JSON_END -->`;
  const candidateOf = (text) => JSON.parse(text.slice(text.indexOf("<!-- DIAGNOSIS_JSON_START -->") + 29, text.indexOf("<!-- DIAGNOSIS_JSON_END -->"))).formula.candidates[0];
  const record = "主诉：头痛2+月\n现病史：生产后出现头痛，呈隐痛，伴头晕、心悸、神疲乏力。食欲下降，睡眠差，大便稀溏。";
  const herbs = [{ name: "白芍", role: "君", dose: "12g" }, { name: "当归", role: "君", dose: "10g" }, { name: "熟地黄", role: "臣", dose: "12g" }, { name: "川芎", role: "臣", dose: "8g" }, { name: "菊花", role: "佐", dose: "10g" }, { name: "炙甘草", role: "使", dose: "6g" }];
  const out = candidateOf(pruning.dropSafetyConflictingM04CandidateHerbs(content("加味四物汤加减", herbs), record));
  assert.ok(!out.herbs.some((herb) => herb.name === "熟地黄"), JSON.stringify(out.herbs.map((herb) => herb.name)));
  assert.match(out.notApplicable, /熟地黄（《中药学》「食少便溏者忌服」，本例食欲下降、大便稀溏）/u);
  // 对照：大便正常时不拿；三味以下不拿；当归（原方药味的便溏类注意）照旧只标注不拿。
  assert.ok(candidateOf(pruning.dropSafetyConflictingM04CandidateHerbs(content("加味四物汤加减", herbs), record.replace("大便稀溏", "大便调"))).herbs.some((herb) => herb.name === "熟地黄"));
  const small = [{ name: "白芍", role: "君", dose: "12g" }, { name: "熟地黄", role: "臣", dose: "12g" }, { name: "炙甘草", role: "使", dose: "6g" }];
  assert.ok(candidateOf(pruning.dropSafetyConflictingM04CandidateHerbs(content("自拟方", small), record)).herbs.some((herb) => herb.name === "熟地黄"));
  assert.ok(out.herbs.some((herb) => herb.name === "当归"));
  // 证名对不上教材行、成方又查不到原方组成时不据此拿药（当归、熟地黄都留着，只有编译标注）。
  const unknown = (text) => text.replace('"primarySyndrome":"血虚头痛"', '"primarySyndrome":"某某证"');
  const kept = candidateOf(pruning.dropSafetyConflictingM04CandidateHerbs(unknown(content("加味四物汤加减", herbs)), record));
  assert.ok(kept.herbs.some((herb) => herb.name === "熟地黄") && kept.herbs.some((herb) => herb.name === "当归"), JSON.stringify(kept.herbs.map((herb) => herb.name)));
  // 自拟方没有原方：照拿。
  assert.ok(!candidateOf(pruning.dropSafetyConflictingM04CandidateHerbs(unknown(content("自拟方", herbs)), record)).herbs.some((herb) => herb.name === "熟地黄"));
  // 编译时的标注：留用时写地位与停服条件，不写「不宜采用此味」。
  const compiler = fs.readFileSync("src/lib/m04-proposal-compiler.ts", "utf8");
  assert.doesNotMatch(compiler, /该用药条件下不宜采用此味/u);
  assert.match(compiler, /为本方\$\{herb\.role === "君" \? "君药" : "必需药味"\}，中病即止，用药期间该情况加重即停服并复诊/u);
});

await check("14.6", "辨证依据里的「无汗」「无痰」「无苔」是体征不是否认：依据栏否认过滤不再拿掉，风寒束表的主证鉴别要点核对在重新分类后照样过（d001 约三成抽样退成有限结果）", () => {
  const record = "患者年龄：26岁\n患者性别：男\n恶寒发热、头痛身痛1天\n患者1天前夜间骑车受凉后出现恶寒，发热不甚，自测体温37.6℃，无汗，头痛，周身肢节酸痛，伴鼻塞声重、时流清涕、喷嚏，咽痒，咳嗽，咳少量稀白痰，口不渴。\n舌象：舌淡红，苔薄白而润\n脉象：脉浮紧";
  const reasoning = { schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose",
    overview: { tcmDiseaseName: "感冒", primarySyndrome: "风寒束表证", primarySyndromeResolution: "resolved",
      primarySyndromeBasis: ["患者1天前夜间骑车受凉后出现恶寒，发热不甚，自测体温37.6℃，无汗，头痛，周身肢节酸痛，伴鼻塞声重、时流清涕、喷嚏，咽痒，咳嗽，咳少量稀白痰，口不渴。", "脉浮紧"],
      tcmDiagnosticRationale: "恶寒、发热不甚、无汗、头痛身痛、脉浮紧，为风寒束表、卫阳被遏，故属风寒束表证。" },
    pathogenesis: { chain: [{ nodeId: "P1", patientFact: "恶寒，发热不甚，无汗", syndromeEvidence: "脉浮紧", pathogenesis: "风寒束表，卫阳被遏", therapyDirection: "辛温解表" }] },
    therapy: { overallMethod: "辛温解表，宣肺散寒" } };
  const content = `x\n<!-- DIAGNOSIS_JSON_START -->\n${JSON.stringify(reasoning)}\n<!-- DIAGNOSIS_JSON_END -->`;
  const out = visibleSummary.sanitizeOptionalPathogenesisClassifications(content, record);
  const parsed = JSON.parse(out.slice(out.indexOf("<!-- DIAGNOSIS_JSON_START -->") + 29, out.indexOf("<!-- DIAGNOSIS_JSON_END -->")));
  assert.ok(parsed.overview.primarySyndromeBasis.includes("无汗"), JSON.stringify(parsed.overview.primarySyndromeBasis));
  assert.equal(stageContract.m03KeySyndromeDiscriminatorIssue(parsed, record), undefined);
  // 真否认照旧拿掉；肯定小句照旧在。
  const denied = visibleSummary.sanitizeOptionalPathogenesisClassifications(content.replace("无汗，头痛", "无头痛，咽痛"), record.replace("无汗，头痛", "无头痛，咽痛"));
  const deniedBasis = JSON.parse(denied.slice(denied.indexOf("<!-- DIAGNOSIS_JSON_START -->") + 29, denied.indexOf("<!-- DIAGNOSIS_JSON_END -->"))).overview.primarySyndromeBasis;
  assert.ok(!deniedBasis.some((item) => /无头痛/u.test(item)), JSON.stringify(deniedBasis));
  assert.ok(parsed.overview.primarySyndromeBasis.some((item) => item.includes("周身肢节酸痛")));
  assert.equal(safety.isLexicalizedAbsenceSign("无汗"), true);
  assert.equal(safety.isLexicalizedAbsenceSign("无汗而喘"), true);
  assert.equal(safety.isLexicalizedAbsenceSign("无头痛"), false);
});

await check("14.7", "补写鉴别第一稿的病名都不能用时再要一次，并告诉模型哪些不能用（漏肩风：肩痹是本病异名、颈肩痛不是中医病名；第二稿补上落枕）；第一稿够用时不多调用", async () => {
  const saved = { ...process.env };
  Object.assign(process.env, { AI_TEXT_PROVIDER: "openai-compatible", OPENAI_API_KEY: "test-key", OPENAI_BASE_URL: "https://api.deepseek.com",
    CONTROLLED_TERMINOLOGY_MODEL: "deepseek-flash", CDSS_SMALL_TASK_MEMO: "false", CDSS_TCM_DIFFERENTIAL_CROSS_CHECK: "true" });
  const row = (diseaseName, points) => ({ diseaseName, typicalManifestation: "", reason: "肩部疼痛", distinguishingPoints: points, nextCheck: "" });
  const bodies = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    bodies.push(JSON.parse(init.body));
    const second = bodies.length > 1;
    return Response.json({ choices: [{ message: { content: JSON.stringify({ differentials: second
      ? [row("落枕", "本例颈部活动不诱发肩痛")]
      : [row("肩痹", "本例右肩疼痛四月"), row("颈肩痛", "本例颈部活动不诱发放射痛")] }) } }] });
  };
  try {
    const input = { diseaseName: "漏肩风", syndrome: "瘀滞型", recordText: "右肩疼痛活动受限4个月，梳头穿衣受限，夜间加重，颈部活动不诱发放射痛。", need: 1, candidates: [],
      sharedFeatureConfirm: async () => ({ confirmed: true, shared: "右肩疼痛" }) };
    const out = await dxAuthoring.authorTcmDiseaseDifferentials(input);
    assert.deepEqual(out.map((item) => item.diseaseName), ["落枕"]);
    assert.equal(bodies.length, 2);
    const retryText = JSON.stringify(bodies[1].messages.at(-1));
    assert.match(retryText, /肩痹/u);
    assert.match(retryText, /颈肩痛/u);
    // 第一稿就够时只调一次。
    bodies.length = 0;
    globalThis.fetch = async (_url, init) => { bodies.push(JSON.parse(init.body)); return Response.json({ choices: [{ message: { content: JSON.stringify({ differentials: [row("落枕", "本例颈部活动不诱发肩痛")] }) } }] }); };
    const once = await dxAuthoring.authorTcmDiseaseDifferentials(input);
    assert.deepEqual([once.map((item) => item.diseaseName), bodies.length], [["落枕"], 1]);
  } finally {
    globalThis.fetch = originalFetch;
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
});

await check("14.8", "病位没有逐字依据时，病机链里证候依据栏写到该病位的逐字原文也算本例自己的依据（R015：病历表现「脉弦涩」、证候依据「心悸1月余」，病位心曾落成「尚缺直接的病历依据」）；写到的不是这个病位不借", () => {
  const record = "心悸1月余\n舌象：舌质红；苔少\n脉象：脉弦涩";
  const make = (evidence) => ({ overview: { primarySyndrome: "阴虚火旺证", primarySyndromeBasis: ["舌质红", "苔少"] },
    pathogenesis: { locationDifferentiation: { items: ["心"], details: [], resolution: "bounded", resolutionReason: "病位“心”尚缺直接的病历依据", evidence: { confidence: "中" } },
      natureDifferentiation: { items: ["阴虚"], rootDeficiency: ["阴虚"], branchExcess: [], basis: "舌质红；苔少", resolution: "resolved" },
      chain: [{ nodeId: "P1", patientFact: "脉弦涩", syndromeEvidence: evidence, pathogenesis: "阴血不足，脉道不畅", therapyDirection: "滋阴养血" }] } });
  const filled = make("心悸1月余");
  visibleSummary.withAxisBookkeepingFromFinalContent(filled, record);
  const location = filled.pathogenesis.locationDifferentiation;
  assert.deepEqual([location.resolution, location.details], ["resolved", [{ location: "心", basis: "心悸1月余" }]]);
  assert.equal(location.resolutionReason, undefined);
  // 证候依据栏写的是舌象，不含「心」：不借，病位仍有界、不写服务端断言句。
  const other = make("舌质红");
  visibleSummary.withAxisBookkeepingFromFinalContent(other, record);
  assert.deepEqual([other.pathogenesis.locationDifferentiation.resolution, other.pathogenesis.locationDifferentiation.details], ["bounded", []]);
});

await check("14.9", "「病历尚未确认X」少了「是否存在」的句式也换成临床写法：症状写「未诉」，查体检查资料写「尚未记录」；「病历尚未确认是否…」问句式不改（real P005、R075）", () => {
  assert.equal(surface.clinicalWordingForSyntheticPhrases("病历尚未确认咯血、潮热、盗汗、消瘦，但咳嗽为肺痨表现，需进一步排查"),
    "未诉咯血、潮热、盗汗、消瘦，但咳嗽为肺痨表现，需进一步排查");
  assert.equal(surface.clinicalWordingForSyntheticPhrases("但病程仅2天，且病历尚未确认发热、肺部体征及病原学资料，需与流感鉴别"),
    "但病程仅2天，且尚未记录发热、肺部体征及病原学资料，需与流感鉴别");
  assert.equal(surface.clinicalWordingForSyntheticPhrases("病历尚未确认胸痛是否存在"), "未诉胸痛");
  assert.equal(surface.clinicalWordingForSyntheticPhrases("病历尚未确认是否妊娠，用药前请确认"), "病历尚未确认是否妊娠，用药前请确认");
});

await check("14.10", "患者看的首次复诊句（patientFacingFirstReview）里服务端写的句子不带内部流程用语（百例 d074「本次治疗方案在儿科复评后确定」）：按患者调护禁用词表逐条查函数里的字面句", () => {
  const prohibitions = JSON.parse(fs.readFileSync("src/data/tcm-patient-instruction-prohibitions.source.json", "utf8"));
  const workflow = prohibitions.groups.clinician_workflow_wording;
  assert.ok(workflow, "禁用词表里应有含「复评」的流程用语组");
  const source = safety.patientFacingFirstReview.toString();
  const literals = [...source.matchAll(/"([^"\\]*[\u4e00-\u9fff][^"\\]*)"|`([^`]*[\u4e00-\u9fff][^`]*)`/gu)].map((m) => m[1] || m[2]);
  assert.ok(literals.some((text) => text.includes("儿科医生再次评估")), "儿科早复诊的确认句应在");
  for (const term of workflow.terms) assert.ok(!literals.some((text) => text.includes(term)), `首次复诊句不得含「${term}」`);
});

await check("14.11", "同一味药只换了炮制规格（原方何首乌、本方制何首乌）写成括注「原方作X，本方用Y」，不当作一去一加；炮制改名不改「去…」清单与「原方作」里的原方药名，重复投影不变（百例 d077「去川芎、何首乌，加制何首乌…。去川芎、制何首乌…」）", () => {
  const herbs = ["当归", "生地黄", "白芍", "蒺藜", "防风", "荆芥穗", "制何首乌", "黄芪", "白薇", "首乌藤", "炙甘草"].map((name) => ({ name }));
  const candidate = { name: "当归饮子加减", baseFormulas: [{ name: "当归饮子", source: "《济生方》" }], herbs };
  const renames = new Map([["何首乌", "制何首乌"]]);
  const project = (text) => formulaOpening.finalFormulaOpening({ ...candidate, formulaAnalysis: processingForms.withProcessedHerbMentions(text, renames) });
  const once = project("本方以当归饮子为基础，去川芎，加白薇、首乌藤。当归养血润肤为君；何首乌养血润燥为佐。");
  assert.equal(once, "本方以当归饮子为基础，去川芎，加白薇、首乌藤（原方作何首乌，本方用制何首乌）。当归养血润肤为君；制何首乌养血润燥为佐。");
  assert.equal(project(once), once);
  // 模型自己写成「去何首乌，加制何首乌」的那句被开头交代过，不再重复。
  assert.equal(project("本方以当归饮子为基础，去川芎、何首乌，加制何首乌、白薇、首乌藤。当归养血润肤为君。"),
    "本方以当归饮子为基础，去川芎，加白薇、首乌藤（原方作何首乌，本方用制何首乌）。当归养血润肤为君。");
  // 炮制改名：去药清单与「原方作」里不换，正文里换。
  assert.equal(processingForms.withProcessedHerbMentions("去川芎、何首乌，加白薇；原方作何首乌；何首乌养血", renames), "去川芎、何首乌，加白薇；原方作何首乌；制何首乌养血");
});

await check("14.12", "慎用栏前面有本例去药说明时，逐味毒性与人群提示另起一句，不接在去药清单后面（百例 d063「按本例情况已去除：甘草（与海藻属十八反） 仙茅（毒性：有毒）」读成仙茅也已去除）", () => {
  const reasoning = { schemaVersion: "tcm-cdss-reasoning-v2", stage: "prescribe", overview: { primarySyndrome: "冲任失调证", tcmDiseaseName: "乳癖" }, therapy: { overallMethod: "调摄冲任" }, pathogenesis: { chain: [] },
    formula: { candidates: [{ name: "二仙汤加减", herbs: [{ name: "仙茅", dose: "6g", role: "君" }, { name: "淫羊藿", dose: "9g", role: "君" }, { name: "海藻", dose: "9g", role: "佐" }],
      notApplicable: "按本例情况已去除：甘草（与海藻属十八反）；各药毒性与特殊人群提示：仙茅（毒性：有毒）。相应人群或状态请停用、替换，或经医生/药师复核后使用。" }] } };
  const once = surface.projectDeliveredReasoning(structuredClone(reasoning), { recordText: "双乳胀痛3月" });
  assert.equal(once.formula.candidates[0].notApplicable, "按本例情况已去除：甘草（与海藻属十八反）。仙茅（毒性：有毒）");
  assert.equal(surface.projectDeliveredReasoning(structuredClone(once), { recordText: "双乳胀痛3月" }).formula.candidates[0].notApplicable, once.formula.candidates[0].notApplicable);
  // 只有逐味提示时不留句号开头。
  const only = structuredClone(reasoning);
  only.formula.candidates[0].notApplicable = "各药毒性与特殊人群提示：仙茅（毒性：有毒）。相应人群或状态请停用、替换，或经医生/药师复核后使用。";
  assert.equal(surface.projectDeliveredReasoning(only, { recordText: "双乳胀痛3月" }).formula.candidates[0].notApplicable, "仙茅（毒性：有毒）");
});

await check("14.13", "辨病依据只剩主症时，主症若是本例逐字引文（辨证依据、病机链里有）就不是同义反复，不换成服务端提示句；真循环的换成不带系统用语的提示（百例 d055 痛经：「经期小腹冷痛」6 个字被判同义反复）", () => {
  const make = (rationale, basis) => {
    const reasoning = { schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose",
      overview: { tcmDiseaseName: "痛经", tcmDiseaseRationale: rationale, primarySyndrome: "寒凝血瘀证", primarySyndromeBasis: basis },
      pathogenesis: { chain: [] }, therapy: { overallPrinciple: "实则泻之", overallMethod: "温经散寒，化瘀止痛" } };
    const content = `# 中医辅助诊疗报告\n\n<!-- DIAGNOSIS_JSON_START -->\n${JSON.stringify(reasoning)}\n<!-- DIAGNOSIS_JSON_END -->\n`;
    const out = visibleSummary.applyDeterministicTreatmentPrinciple(content);
    const start = out.indexOf("<!-- DIAGNOSIS_JSON_START -->") + "<!-- DIAGNOSIS_JSON_START -->".length;
    return JSON.parse(out.slice(start, out.indexOf("<!-- DIAGNOSIS_JSON_END -->")).trim()).overview.tcmDiseaseRationale;
  };
  const cited = "患者以经期小腹冷痛为主要症状，符合痛经诊断标准，故诊断为痛经。";
  assert.equal(make(cited, ["经期小腹冷痛2年", "舌黯"]), cited);
  const circular = make("患者以痛经为主要症状，符合痛经诊断标准，故诊断为痛经。", ["经期小腹冷痛2年"]);
  assert.equal(circular, "「痛经」的辨病依据未写明，请结合主症与病程核定病名。");
  // 引文里没有这几个字：仍按同义反复处理。
  assert.match(make(cited, ["舌黯", "脉沉紧"]), /辨病依据未写明/u);
});

console.log(`r1087-d: ${cases} cases${process.exitCode ? " (with failures)" : ""}`);
