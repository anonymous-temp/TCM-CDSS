#!/usr/bin/env node
/**
 * 第一一四轮合并批（2026-12-23）：第三次真实流量盲评里仍判「不能用」和反复出现的几类，按类收口。全部用自编病例。
 *
 *  1 否认写成「未述X」与「未诉X」同读。
 *  2 「突发」是前一小句的句尾时，说的是前面那个症状，不领起后面的头痛。
 *  3 量少、点滴的出血写「有血块」是性状，不是量大。
 *  4 生产史里的孕周不是现在的孕周。
 *  5 眼底、玻璃体当前出血：方药按出血处理（活血化瘀药不入方）。
 *  6 育龄女性月经逾期、没有验孕：复诊第一句写服药前先验孕。
 *  7 安全门只有类别提示时约一次早复诊，药照常服；不写「3天内到医院评估后再服药」。
 *  8 指南写「当天」的病，首句写当天；本页自己下了确定的急危重诊断，写立即急诊。
 *
 * 反证见 ~/runlogs/cdss-r114-20261222/cp/。
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createJiti } from "jiti";

for (const key of ["CDSS_V1_REWRITE_OFF", "CDSS_V1_REWRITE_ON", "CDSS_REDFLAG_EXPLICIT_ONLY", "CDSS_DOSE_CONSISTENCY"]) delete process.env[key];
const root = process.cwd();
const jiti = createJiti(import.meta.url, { alias: { "@": `${root}/src`, "server-only": "/dev/null" } });
const lib = (name) => jiti.import(`../src/lib/${name}.ts`);
const safety = await lib("diagnosis-safety");
const surface = await lib("delivered-surface");
const polarity = await lib("clinical-polarity");
const record = await lib("recorded-test-claims");
const compiler = await lib("m04-proposal-compiler");

let passed = 0;
const failures = [];
const check = (name, fn) => {
  try { fn(); passed += 1; } catch (error) { failures.push(`${name}\n    ${String(error?.message || error).split("\n").slice(0, 10).join("\n    ")}`); }
};
const state = (chief, hpi, extra = {}) => ({
  id: "t", patient: { sex: extra.sex || "女", age: extra.age ?? 36 }, chiefComplaint: chief, symptoms: { 现病史: hpi, ...(extra.symptoms || {}) },
  vitals: extra.vitals || {}, tongue: "", pulse: "", conversation: [],
});
const gate = (...args) => safety.evaluateSafetyGate(state(...args));
const flags = (...args) => gate(...args).redFlags || [];

// ── 1. 未述＝未诉 ────────────────────────────────────────────────────────────
for (const [term, tail] of [["呕血、黑便", "上腹隐痛3天"], ["胸痛、大汗", "咳嗽3天"], ["肢体无力、言语不清", "头晕3天"], ["晕厥、抽搐", "乏力3天"]]) {
  check(`1.1 「未述${term}」与「未诉」同判`, () => {
    const a = gate(tail, `${tail}，未诉${term}。`), b = gate(tail, `${tail}，未述${term}。`);
    assert.deepEqual([b.status, b.redFlags, b.advisories], [a.status, a.redFlags, a.advisories]);
    assert.equal(b.redFlags.length, 0);
  });
}
check("1.2 病历读法：未述的读作否认", () => assert.equal(safety.recordedFindingReading("上腹隐痛3天，未述黑便。", "黑便"), "denied"));

// ── 2. 突发头痛 ──────────────────────────────────────────────────────────────
for (const text of ["头晕多于起立时突发，头痛表现为偏头痛伴眼球疼痛。", "耳鸣为突发，头痛以两侧太阳穴为主。", "头晕每次突然，头痛不明显加重。"]) {
  check(`2.1 前一小句的句尾不领起头痛：${text}`, () => assert.ok(!flags("头晕、头痛1周", text).some((item) => /头痛/u.test(item)), JSON.stringify(flags("头晕、头痛1周", text))));
}
for (const text of ["2小时前突发头痛，伴恶心。", "突然出现头痛，难以忍受。", "突发剧烈头痛、呕吐。", "突发头晕、头痛、呕吐。", "雷击样头痛1小时。"]) {
  check(`2.2 真的突发头痛照报：${text}`, () => assert.ok(flags("头痛", text).some((item) => /头痛/u.test(item)), JSON.stringify(flags("头痛", text))));
}

// 句尾的起病词前面没有别的症状（只有时间、场合），或后面的头痛自己写了剧烈：照旧领起后面的头痛。
for (const text of ["今晨突发，头痛剧烈，伴呕吐。", "2小时前突发，头痛，伴恶心呕吐。", "看电视时突然，头痛如裂。", "头晕突发，头痛剧烈难忍。"]) {
  check(`2.3 照旧算突发头痛：${text}`, () => assert.ok(flags("头痛", text).some((item) => /头痛/u.test(item)), JSON.stringify(flags("头痛", text))));
}

// ── 3. 量少的出血有血块 ──────────────────────────────────────────────────────
for (const text of ["10天前阴道流血，量少，色暗，有血块，持续约3天。", "阴道流血5天，点滴而下，夹有血块。", "本次阴道出血，经量少，伴少许血块。"]) {
  check(`3.1 ${text}`, () => assert.deepEqual(flags("阴道流血", text, { age: 19 }).filter((item) => /阴道|失血|出血/u.test(item)), []));
}
for (const text of ["阴道流血5天，量多，有血块。", "阴道流血不止，夹大量血块，头晕。", "阴道流血3天，色鲜红，有血块，浸湿数片卫生巾。"]) {
  check(`3.2 量大的照报：${text}`, () => assert.ok(flags("阴道流血", text, { age: 30 }).length > 0));
}

// 「少量」说的是血块自己、或同一句写明量多、量在增多：血块照旧算程度词（公开医案回放里丢红旗的三种写法，自编同形句）。
for (const text of ["阴道出血20余天，淋漓不净，出血量较多，有血块，气短乏力。", "阴道出血1月余，出血量不多，有血块，近几天出血有所增加。", "阴道流血5天，有极少量血块。", "阴道出血持续不断，近三天出血量增多，血色暗红，有少量血块。"]) {
  check(`3.3 量多、量增多或只是血块少：${text}`, () => assert.ok(flags("阴道出血", text, { age: 35 }).some((item) => /阴道|失血|出血/u.test(item)), JSON.stringify(flags("阴道出血", text, { age: 35 }))));
}
for (const text of ["阴道流血7天，量不多，色暗红，有时有血块，腰酸乏力。", "阴道流血3天，点滴而下，色暗，夹少量血块。", "阴道流血5天，量少，有少量血块。"]) {
  check(`3.4 写明量少的仍不报：${text}`, () => assert.deepEqual(flags("阴道流血", text, { age: 30 }).filter((item) => /阴道|失血|出血/u.test(item)), []));
}

// ── 4. 生产史里的孕周 ────────────────────────────────────────────────────────
for (const text of ["3年前孕39周顺产一胎，近2月经期延长，阴道流血淋漓10天。", "既往孕36+2周早产，现月经量少，阴道少量流血3天。", "孕8周自然流产1次（2年前），现阴道少量流血2天。"]) {
  check(`4.1 不当成现在的孕周：${text}`, () => {
    assert.equal(safety.recordedGestationalWeeks(text), undefined);
    assert.ok(!flags("经期延长", text, { age: 32 }).some((item) => /妊娠|孕|产科/u.test(item)), JSON.stringify(flags("经期延长", text, { age: 32 })));
  });
}
// 孕周后面虽有分娩字样，但没有「是以前那一胎」的写法：是现在的孕周，产科红旗照报。
for (const [text, weeks] of [["孕41周未分娩，阴道流血1小时。", 41], ["孕39周要求剖宫产，今晨阴道流血。", 39], ["孕38周待分娩，阴道流血2小时。", 38], ["孕36周早产临产，阴道流血。", 36]]) {
  check(`4.3 现在的孕周：${text}`, () => {
    assert.equal(safety.recordedGestationalWeeks(text), weeks);
    assert.ok(flags("阴道流血", text, { age: 30 }).some((item) => /妊娠|产科/u.test(item)), JSON.stringify(flags("阴道流血", text, { age: 30 })));
  });
}
for (const text of ["孕39周顺产，产后恶露不尽50天。", "2019年孕38周剖宫产，现月经淋漓不净。", "孕足月顺产一女，产后3月月经未复潮。"]) {
  check(`4.4 以前那一胎：${text}`, () => assert.equal(safety.recordedGestationalWeeks(text), undefined));
}
for (const [text, weeks] of [["孕34周，阴道流血2小时。", 34], ["孕8周，先兆流产，阴道少量流血。", 8], ["孕30周先兆早产，下腹坠痛。", 30]]) {
  check(`4.2 现在的孕周照读：${text}`, () => assert.equal(safety.recordedGestationalWeeks(text), weeks));
}

// ── 5. 眼底出血 ──────────────────────────────────────────────────────────────
for (const text of ["右眼视物不清3天，眼底镜检查提示眼底出血。", "视网膜静脉阻塞伴视网膜出血1周。", "眼科检查提示玻璃体积血，视力下降2天。"]) {
  check(`5.1 当前眼底出血按出血处理：${text}`, () => assert.equal(safety.activeBleedingInGroundingText(text), true));
}
for (const text of ["既往眼底出血病史5年，现头晕3天。", "否认眼底出血，视物模糊1月。", "眼底检查未见出血。", "视物不清3天。"]) {
  check(`5.2 既往、否认、没有的不算：${text}`, () => assert.equal(safety.activeBleedingInGroundingText(text), false));
}

// ── 6. 月经逾期、没有验孕 ────────────────────────────────────────────────────
const OVERDUE = ["平素月经量偏少，2月前出现月经停闭，至今未潮。", "月经停闭2月。", "闭经3个月，无腹痛。", "月经推迟20天未至。", "末次月经10月2日，至今未潮。", "停经50天。"];
for (const text of OVERDUE) {
  check(`6.1 读得出逾期：${text}`, () => assert.equal(polarity.currentMensesOverdue(text), true));
  check(`6.2 复诊第一句先验孕：${text}`, () => {
    const s = state("月经异常", text);
    const target = safety.priorityEvaluationFollowupTarget(s);
    assert.equal(target?.pathway, "pregnancy_test_first", JSON.stringify(target));
    const sentence = surface.followupWhenPriorityEvaluation("请服完本次的药后复诊。若腹痛剧烈，请立即就医。", target, { doses: 7, days: 7 });
    assert.match(sentence, /^请在服药前先验孕（[^）]+）；确认没有怀孕后，服完7剂药（约7天后）再复诊。若腹痛剧烈/u);
  });
}
for (const [text, extra] of [["停经3年，潮热汗出。", { age: 53 }], ["月经规律，经量正常。", {}], ["已绝经5年，头晕。", { age: 58 }], ["闭经2年，曾用激素。", {}], ["末次月经10月2日，周期规律。", {}], ["月经停闭2年至今未潮。", { age: 40 }], ["备孕中，停经50天，尿妊娠试验阴性。", {}]]) {
  check(`6.3 不是本次逾期的不写：${text}`, () => assert.notEqual(safety.priorityEvaluationFollowupTarget(state("不适", text, extra))?.pathway, "pregnancy_test_first"));
}
check("6.4 男性、已确认妊娠、伴腹痛出血的走别的通道或不写", () => {
  assert.equal(safety.priorityEvaluationFollowupTarget(state("乏力", "停经50天。", { sex: "男" })), undefined);
  assert.equal(safety.priorityEvaluationFollowupTarget(state("恶心", "停经50天，尿妊娠试验阳性。"))?.pathway, "pregnancy_review");
  assert.equal(safety.priorityEvaluationFollowupTarget(state("腹痛", "停经50天，下腹痛伴阴道少量流血。"))?.pathway, "early_pregnancy_pain_bleeding");
});
check("6.5 剂量与妊娠判读不变：停经单独仍不算可疑妊娠", () => {
  const s = state("月经停闭2月", "月经停闭2月。");
  assert.equal(safety.derivePrescriptionPermission(s).candidateMode !== "non_dose_only", true);
  assert.equal(safety.doseRestrictionFollowupTarget(s), undefined);
});

// ── 7. 类别提示：早复诊 ──────────────────────────────────────────────────────
const factFinding = (category, quote, urgency = "urgent") => ({ category, status: "positive", urgency, quote, subject: "patient", triageBasis: "urgent_review" });
const withFacts = (s, findings, disposition) => ({ ...s, clinicalFacts: { semanticStatus: "checked", reviewStatus: "single_pass", redFlags: findings, affirmedSymptoms: [], encounterScope: { status: "active_problem" }, ...(disposition ? { disposition } : {}) } });
const review = (s) => {
  const target = safety.priorityEvaluationFollowupTarget(s);
  return { target, sentence: target ? safety.priorityEvaluationFirstStep(target, { doses: 5, days: 5 }) : "" };
};
for (const [name, s, window, visit] of [
  ["学龄前发热", withFacts(state("发热1天", "发热1天，最高38.3℃，伴流涕。", { age: 4, sex: "男" }), [factFinding("sepsis", "最高38.3℃")]), "within_24h", /复查体温、精神/u],
  ["成人 39.5℃", withFacts(state("发热1天", "发热1天，最高体温39.5℃，伴咽痛。", { age: 30, sex: "男" }), [factFinding("sepsis", "最高体温39.5℃")]), "within_24h", /复查体温、精神/u],
  ["来诊时已降温、病程中最高 39.5℃", withFacts(state("发热1天", "发热1天，最高体温39.5℃，伴咽痛。", { age: 30, sex: "男", vitals: { T: "37.4" } }), [factFinding("sepsis", "最高体温39.5℃")]), "within_24h", /复查体温、精神/u],
  ["成人低热", withFacts(state("发热3天", "发热3天，体温38.0℃，伴咳嗽。", { age: 30, sex: "男" }), [factFinding("sepsis", "发热3天")]), "within_48h", /复查体温、精神/u],
  ["体温 39℃、事实层记在生命体征一类", withFacts(state("鼻出血1天", "发热1天，体温39℃，伴鼻出血。", { age: 7, sex: "女", vitals: { T: "39" } }), [factFinding("vital_instability", "体温39℃")]), "within_24h", /复查体温、精神/u],
  ["血压高", withFacts(state("头晕2天", "头晕2天，自测血压升高。", { age: 50, sex: "男" }), [factFinding("vital_instability", "血压升高")]), "within_3d", /复测体温、血压、脉搏/u],
  ["腹痛", withFacts(state("腹痛2天", "腹痛2天，伴腹泻。", { age: 40, sex: "男" }), [factFinding("acute_abdomen", "腹痛2天")]), "within_48h", /复查腹痛/u],
]) {
  check(`7.1 ${name}：早复诊、药照常服`, () => {
    const { target, sentence } = review(s);
    assert.equal(target?.window, window, JSON.stringify({ target, missing: safety.evaluateSafetyGate(s).missingItems }));
    assert.match(sentence, visit);
    assert.match(sentence, /；服完5剂药（约5天后）再复诊。$/u);
    assert.doesNotMatch(sentence, /医生确认可以服药后|完成评估、核实病情/u);
  });
}
check("7.2 有要排除的具体病时仍按评估写", () => {
  const s = withFacts(state("腹痛2天", "右下腹痛2天，伴低热。", { age: 40, sex: "男" }), [factFinding("acute_abdomen", "右下腹痛2天")],
    { setting: "urgent_specialist", mustNotMiss: [{ condition: "急性阑尾炎", plausibility: "likely", evidenceQuotes: ["右下腹痛2天"], timeWindow: "within_48h" }] });
  const { target, sentence } = review(s);
  assert.equal(target?.review, undefined);
  assert.equal(target?.window, "today", JSON.stringify(target));
  assert.match(sentence, /^请在当天到相关专科就诊，先完成评估（需排除急性阑尾炎）；医生确认可以服药后/u);
});

check("7.3 辨证页写过早复诊、开方页改按别的评估对象写：只留一句第一步", () => {
  const early = { focus: "", window: "within_48h", review: "复诊，复查腹痛和腹部情况" };
  const page = `${safety.priorityEvaluationFirstStep(early)}若腹痛加重，请立即就医。`;
  const out = surface.followupWhenPriorityEvaluation(page, { focus: "急性阑尾炎", window: "today" }, { doses: 5, days: 5 });
  assert.match(out, /^请在当天到相关专科就诊/u, out);
  assert.doesNotMatch(out, /复查腹痛和腹部情况/u, out);
  assert.match(out, /若腹痛加重，请立即就医。$/u, out);
});

// ── 8. 指南「当天」与本页确定的急危重诊断 ────────────────────────────────────
for (const [name, tier] of [["消化道穿孔", "today"], ["急性胰腺炎", "today"], ["颈部脓肿", "today"], ["肺栓塞", "today"], ["短暂性脑缺血发作", "within_24h"]]) {
  check(`8.1 ${name} 的时限档`, () => assert.equal(safety.guidelineEvaluationWindow(name)?.guidelineTier, tier));
}
check("8.2 本页下了确定的急性胰腺炎：第一句立即急诊", () => {
  const target = safety.emergencyDiagnosisFollowupTarget("急性胰腺炎");
  assert.equal(target?.window, "immediately");
  assert.match(safety.priorityEvaluationFirstStep(target), /^请立即到医院急诊就诊/u);
  for (const name of ["急性胰腺炎待查", "急性胰腺炎恢复期", "慢性胃炎", "", undefined]) assert.equal(safety.emergencyDiagnosisFollowupTarget(name), undefined, String(name));
});
check("8.3 交付面按西医主诊断改第一句", () => {
  const reasoning = { schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose", westernDiagnosis: { primary: { name: "急性胰腺炎", clinicalRationale: "上腹痛2天，腹部CT提示急性胰腺炎，血淀粉酶升高。" } }, overview: { tcmDiseaseName: "腹痛", primarySyndrome: "湿热壅滞证" }, management: { followupSafetyNet: "请服完本次的药后复诊。若腹痛加重，请立即就医。" } };
  const out = surface.projectDeliveredReasoning(structuredClone(reasoning), { recordText: "上腹痛2天，腹部CT提示急性胰腺炎，血淀粉酶升高。", priorityEvaluation: { focus: "急性胰腺炎", window: "within_24h" } });
  assert.match(out.management.followupSafetyNet, /^请立即到医院急诊就诊/u, out.management.followupSafetyNet);
  const pending = surface.projectDeliveredReasoning({ ...structuredClone(reasoning), westernDiagnosis: { primary: { name: "急性胰腺炎待查", clinicalRationale: "尚缺淀粉酶。" } } }, { recordText: "上腹痛2天", priorityEvaluation: { focus: "急性胰腺炎", window: "today" } });
  assert.match(pending.management.followupSafetyNet, /^请在当天到相关专科就诊，先完成评估（需排除急性胰腺炎）/u, pending.management.followupSafetyNet);
});

const certain = (name, text) => record.westernCriteriaCertainty(name, text);
check("8.4 要点表是「任一种查法即可」：病历已有的那一种认得出就不写缺；拿不准时不写缺、也不改待查", () => {
  assert.equal(certain("急性胰腺炎", "上腹痛2天，腹部增强CT提示急性胰腺炎。")?.pending, false);
  assert.equal(certain("消化性溃疡", "上腹痛半年，上消化道钡餐示十二指肠球部龛影。")?.pending, false);
  assert.equal(certain("急性胰腺炎", "上腹痛2天，血淀粉酶升高。"), undefined, "说明句里的那一种已经查了");
  assert.equal(certain("尿路感染", "尿频3天。"), undefined, "清单里有认不出的查法");
  assert.deepEqual(certain("慢性胃炎", "上腹胀2年。")?.missing, ["胃镜"], "每一种都认得出、一项都没有：照旧写缺");
  assert.deepEqual(certain("早发性卵巢功能不全", "停经半年。")?.missing.filter((item) => !/病程/u.test(item)), ["血清FSH"], "只写检查名，不带「升高」");
});
check("8.5 确定度口径里点名的检查，病历写了结果都认得到（此前肌钙蛋白、脑脊液、尿培养写了也说「尚缺」）", () => {
  const policy = JSON.parse(readFileSync(new URL("../src/data/western-certainty-policy.source.json", import.meta.url), "utf8"));
  const unknown = Object.values(policy.testGroups).flat(2).filter((name) => name !== "发作时低血糖的检测依据" && !record.recordHasTestResultFor(name, `${name}示异常。`));
  assert.deepEqual(unknown, []);
  assert.equal(certain("急性冠脉综合征", "胸痛2小时，心电图ST段压低，肌钙蛋白I升高。")?.pending, false);
  assert.deepEqual(certain("急性冠脉综合征", "胸痛2小时，心电图ST段压低。")?.missing, ["肌钙蛋白"]);
  assert.deepEqual(certain("急性冠脉综合征", "胸痛2小时，心电图ST段压低，肌钙蛋白待回报。")?.missing, ["肌钙蛋白"], "结果没出来不算查过");
  assert.equal(certain("化脓性脑膜炎", "高热头痛1天，脑脊液白细胞明显增高。")?.pending, false);
});
check("8.6 门槛不足一个月的按周写", () => assert.deepEqual(certain("抑郁障碍", "情绪低落5天。")?.missing, ["病程未满2周"]));

// ── 9. 注意事项里讲怎么煎服一味已不在方里的药 ────────────────────────────────
check("9.1 小句的主语是不在方里的药、讲它怎么煎服：整小句去掉，别的小句照留", () => {
  const ids = new Set(["黄连", "阿胶", "白芍", "黄芩"]);
  assert.equal(compiler.precautionWithoutAbsentHerbs("方中阿胶需烊化后兑入，鸡子黄待药液稍凉后搅匀服用。", ids).replace(/[，。]+$/u, ""), "方中阿胶需烊化后兑入");
  assert.match(compiler.precautionWithoutAbsentHerbs("方中阿胶需烊化后兑入，鸡子黄待药液稍凉后搅匀服用。", new Set([...ids, "鸡子黄"])), /鸡子黄待药液稍凉后搅匀服用/u);
  for (const line of ["服药期间少吃生姜、辣椒。", "阿胶烊化后兑入药液。", "如需食用山药，请先问医生。"]) assert.equal(compiler.precautionWithoutAbsentHerbs(line, ids), line);
});

// ── 10. 12/22 审查里剩下的几条 ────────────────────────────────────────────
const contraindications = await lib("tcm-formula-contraindications");
const contract = await lib("diagnosis-stage-contract");
check("10.1 月经病的首次复诊与开方页同一口径：先服完几剂、再看月经周期；没有剂数时只写周期；别的病不带周期", () => {
  const plan = (disease, decoction, chief = "痛经2年") => safety.patientFacingFirstReview({
    ...state(chief, "经行第一天小腹疼痛，末次月经7天前。"), reasoningDiagnose: { overview: { tcmDiseaseName: disease } },
    reasoningPrescribe: { formula: { candidates: [{ decoction }] } },
  }, false);
  const week = { followUpAfterDoses: 7, followUpAfterDays: 7 };
  assert.match(plan("痛经", week), /^请在服完7剂药后（约7天后）复诊。月经的变化要按月经周期观察：请在下次月经来潮时及经净后复诊/u);
  assert.match(plan("痛经", {}), /^月经的变化要按月经周期观察/u);
  const other = plan("头痛", week, "头痛2天");
  assert.match(other, /^请在服完7剂药后（约7天后）复诊；/u); assert.doesNotMatch(other, /月经/u);
});
check("10.2 成方禁例：本证原文里就有的「恶风」不拦麻黄汤、葛根汤，「不恶寒」不当恶寒；真的汗出、恶寒照拦", () => {
  const hit = (formula, text) => contraindications.formulaContraindicationIssues([formula], text).flatMap((item) => item.matchedTerms).sort().join("/");
  assert.equal(hit("葛根汤", "项背强痛，无汗恶风，发热。"), "");
  assert.equal(hit("麻黄汤", "头痛发热，身疼腰痛，恶风，无汗而喘。"), "");
  assert.equal(hit("大青龙汤", "脉微弱，汗出恶风。"), "汗出/脉微弱");
  assert.equal(hit("大承气汤", "腹满拒按，不恶寒，反恶热，大便不通5日。"), "");
  assert.equal(hit("大承气汤", "恶寒发热，大便不通。"), "恶寒");
  assert.equal(hit("桂枝汤", "发热头痛，无汗，脉浮紧。"), "无汗/脉浮紧");
});
check("10.3 伤肝的药：制何首乌沿用何首乌的提示；黄疸、胆汁淤积、皮肤黄染算肝功能异常，新生儿黄疸史、否认黄疸不算", () => {
  const caution = (herb, text) => contract.recordedPopulationCautions(herb, `患者年龄：46岁\n患者性别：男\n${text}`).join("/");
  for (const text of ["现病史：转氨酶升高。", "现病史：黄疸2周，总胆红素85μmol/L。", "现病史：胆汁淤积性肝病。", "现病史：皮肤黄染3天，伴瘙痒。"]) {
    for (const herb of ["何首乌", "制何首乌", "补骨脂"]) assert.equal(caution(herb, text), "肝功能不全", `${herb}｜${text}`);
  }
  for (const text of ["现病史：乏力1月，无黄疸。", "既往史：新生儿黄疸史。", "现病史：乏力1月。"]) assert.equal(caution("制何首乌", text), "", text);
});

const plans = await lib("tcm-nondrug-textbook-plan.server");
const openings = await lib("formula-original-delivery");
const analysisReview = await lib("formula-analysis-review");
check("10.4 抗凝、抗血小板药只写商品名也认得（拜瑞妥、波立维、泰嘉、倍林达…），西洛他唑、双嘧达莫、吲哚布芬同样算；停了的、别的药不算", () => {
  const on = (drug, tail = "") => safety.currentAntithromboticTherapyRecorded(`主诉：头晕3天\n现病史：头晕3天。\n既往史：冠心病5年，平素服用${drug}${tail}。`);
  for (const drug of ["拜瑞妥", "泰毕全", "艾乐妥", "里先安", "依度沙班", "波立维", "泰嘉", "倍林达", "拜阿司匹灵", "西洛他唑", "双嘧达莫", "潘生丁", "吲哚布芬", "沙格雷酯", "华法林", "阿司匹林"]) assert.equal(on(drug), true, drug);
  for (const drug of ["拜新同", "二甲双胍", "络活喜", "优甲乐"]) assert.equal(on(drug), false, drug);
  assert.equal(on("波立维", "，半年前已停用"), false);
});
check("10.5 抗栓药名只有一份：安全门、病历读法、判别项药名锚点都从 current-medication-reading 取", () => {
  const read = (name) => JSON.parse(readFileSync(new URL(`../src/data/${name}.json`, import.meta.url), "utf8"));
  const { antithrombotics } = read("current-medication-reading.source"); const anchors = read("redflag-discriminators").medicationNameAnchors;
  assert.deepEqual(anchors["medication-anticoagulant"], antithrombotics.anticoagulant); assert.deepEqual(anchors["medication-antiplatelet"], antithrombotics.antiplatelet);
  assert.equal(read("redflag-discriminators.source").medicationNameAnchors, undefined);
  for (const name of [...antithrombotics.anticoagulant, ...antithrombotics.antiplatelet]) assert.match(name, safety.ANTITHROMBOTIC_MEDICATION);
});
check("10.6 「吸入」后面要认得出是药：冷空气、油烟、花粉不当在用药，布地奈德、舒利迭、吸入剂照认；信必可不截成「信必」", () => {
  const names = (what) => polarity.recordedMedicationMentions(`现病史：咳嗽2周，吸入${what}后加重。`).names;
  const usual = (what) => polarity.recordedMedicationMentions(`既往史：哮喘10年，长期吸入${what}。`).names;
  for (const what of ["冷空气", "油烟", "花粉", "刺激性气体", "粉尘"]) assert.deepEqual(names(what), [], what);
  for (const what of ["布地奈德", "舒利迭", "信必可", "噻托溴铵"]) assert.deepEqual(usual(what), [what]);
  assert.equal(usual("沙丁胺醇气雾剂").length, 1);
  for (const text of ["平素使用信必可", "现使用信必可吸入", "长期用信必可控制"]) assert.deepEqual(polarity.recordedMedicationMentions(`既往史：哮喘10年，${text}。`).names, ["信必可"], text);
});
check("10.7 方义开头已经列了去加哪几味，模型接着说的同一份清单不再重复；讲了理由的照留", () => {
  const herbs = ["山茱萸", "西洋参", "芡实", "山药", "酸枣仁", "百合", "知母", "生地黄", "龙骨", "茯苓", "炙甘草"].map((name, index) => ({ name, dose: "9g", role: index < 2 ? "君" : "臣" }));
  const base = { name: "左归饮加减", herbs, formulaSource: { source: "左归饮：《景岳全书》" }, baseFormulas: [{ name: "左归饮", source: "左归饮：《景岳全书》" }] };
  const out = openings.finalFormulaOpening({ ...base, formulaAnalysis: "去熟地黄、枸杞子，加西洋参、芡实、酸枣仁、百合、知母、龙骨。以益气养阴为法。" });
  assert.equal(out.match(/去熟地黄/gu)?.length, 1, out); assert.match(out, /加西洋参、芡实、酸枣仁、百合、知母、生地黄、龙骨。以益气养阴为法。$/u);
  assert.match(openings.finalFormulaOpening({ ...base, formulaAnalysis: "加芡实以固涩精气。以益气养阴为法。" }), /加芡实以固涩精气/u);
  assert.doesNotMatch(openings.finalFormulaOpening({ ...base, formulaAnalysis: "加味。以益气养阴为法。" }), /。加味。/u);
});
check("10.7b 漏讲的药补一句：君药补在开头一句之后，其余补在总括句之前；再调一次不变", () => {
  const herbs = [["荆芥", "君", "疏风解表"], ["防风", "君", "祛风解表"], ["牛蒡子", "臣", "疏散风热"], ["陈皮", "佐", "理气和胃"], ["甘草", "使", "调和诸药"]].map(([name, role, fn]) => ({ name, role, function: fn }));
  const out = analysisReview.withEveryHerbExplained("本方为自拟方，直对风邪袭表；牛蒡子为臣，疏散风热；甘草为使，调和诸药。全方共奏疏风解表之功。", herbs);
  assert.equal(out, "本方为自拟方，直对风邪袭表；荆芥为君，疏风解表；防风为君，祛风解表；牛蒡子为臣，疏散风热；甘草为使，调和诸药。陈皮为佐，理气和胃。全方共奏疏风解表之功。");
  assert.equal(analysisReview.withEveryHerbExplained(out, herbs), out);
  assert.match(analysisReview.withEveryHerbExplained("本方以香苏散为基础。牛蒡子为臣，疏散风热。甘草为使。全方共奏疏风之功。", herbs), /^本方以香苏散为基础。荆芥为君，疏风解表。防风为君，祛风解表。牛蒡子为臣/u);
});
check("10.8 针刺卡的分套治法：证名与本虚标实两栏都对不上时不印治法，只写取穴；对得上哪一句印哪一句", () => {
  const excess = "平肝潜阳，和胃化痰。取督脉、足厥阴、足阳明经穴为主", only = "取督脉、足厥阴、足阳明经穴为主";
  const line = (syndrome, columns) => plans.therapyClausesForSyndrome(excess, syndrome, true, columns);
  assert.equal(line("清窍不利证", "气滞"), only); assert.equal(line("气机失调证", ""), only);
  assert.equal(line("清窍不利证", "痰湿"), `和胃化痰。${only}`); assert.equal(line("肝阳上亢证", ""), `平肝潜阳。${only}`);
  assert.equal(plans.therapyClausesForSyndrome("补益气血，益精填髓。取督脉经穴为主", "清窍失养证", true, "气虚"), "补益气血，益精填髓。取督脉经穴为主");
});
check("10.9 血压读数、已绝经不是随证加减的条件；头晕、乏力照旧", async () => {
  const policy = JSON.parse(readFileSync(new URL("../src/data/tcm-modification-trigger-policy.source.json", import.meta.url), "utf8")); const meta = new RegExp(policy.recordMetaPattern, "u");
  for (const text of ["血压 145/90mmHg", "血压偏高", "已绝经", "绝经后"]) assert.match(text, meta); for (const text of ["头晕", "乏力", "口干", "绝经前后烘热汗出"]) assert.doesNotMatch(text, meta);
});

if (failures.length) { console.error(`✗ ${failures.length} 条失败（通过 ${passed}）\n- ${failures.join("\n- ")}`); process.exit(1); }
console.log(`✓ test-r1114-final：${passed} 条全过`);
