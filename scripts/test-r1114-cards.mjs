// 第一一四轮合并批：小儿与非急症的外治卡（2026-12-23）。合并版盲评的外治卡错全是同一类：
//   1 学龄前（未满 7 岁）拿到毫针针刺卡；2 2 岁拿到耳穴卡、3～6 岁写「嘱患者自行按压」；3 已经清醒的晕厥史病人拿到「直至复苏」。
// 全部用例自编，不发网络。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createJiti } from "jiti";

process.env.TCM_CLINIC_TREATMENT_CAPABILITIES = "acupuncture,auricular,moxibustion,cupping,tuina,diet_therapy";
delete process.env.TCM_CLINIC_TREATMENT_CAPABILITIES_JSON;

const jiti = createJiti(import.meta.url, {
  alias: { "@": `${process.cwd()}/src`, "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js` },
});

let cases = 0;
const failures = [];
const check = (name, run) => {
  cases += 1;
  try { run(); } catch (error) {
    failures.push(name);
    console.error(`✗ ${name}\n  ${error instanceof Error ? error.message : String(error)}`);
  }
};

const plan = await jiti.import("../src/lib/tcm-nondrug-textbook-plan.server.ts");
const cap = await jiti.import("../src/lib/tcm-treatment-capabilities.server.ts");
const protocols = JSON.parse(readFileSync(new URL("../src/data/tcm-nondrug-textbook-protocols.json", import.meta.url), "utf8"));
const schedules = JSON.parse(readFileSync(new URL("../src/data/tcm-nondrug-web-schedules.source.json", import.meta.url), "utf8"));
const catalog = readFileSync(new URL("../src/data/tcm-nondrug-treatment-evidence-catalog.json", import.meta.url), "utf8");

const prior = (disease, syndromeText, fact, western = disease) => ({
  schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose",
  contractSignatureVersion: "tcm-cdss-m03-signature-v5", contractSignature: `hmac-sha256:${"a".repeat(64)}`,
  overview: { tcmDiseaseName: disease, primarySyndrome: syndromeText, secondarySyndromes: [], primarySyndromeResolution: "resolved", primarySyndromeBasis: [], overallPathogenesis: fact },
  westernDiagnosis: { primary: { name: western, supportingFacts: [] } },
  therapy: { overallPrinciple: "", overallMethod: "", subTherapies: [] },
  pathogenesis: { chain: [{ nodeId: "P1", patientFact: fact, syndromeEvidence: syndromeText, pathogenesis: fact, therapyDirection: "" }], uncertainties: [], natureDifferentiation: { items: [] } },
});
const allProposals = ["acupuncture", "auricular", "tuina"].map((projectCode) => ({ projectCode, targetRef: "P1" }));
const compile = (signed, chief, present, patient, proposals = allProposals) => cap.compileTcmTreatmentRecommendations(
  proposals, signed, { chiefComplaint: chief, symptoms: { 现病史: present }, patient, safetyGate: { status: "ready", redFlags: [] } });
const codes = (cards) => cards.map((item) => item.projectCode);
const card = (cards, code) => cards.find((item) => item.projectCode === code);
const textOf = (item) => `${item?.treatmentContent || ""}${item?.techniqueBoundary || ""}${item?.scheduleSuggestion || ""}`;

const cough = prior("咳嗽", "风寒袭肺证", "风寒束肺，肺气失宣", "急性上呼吸道感染");
const coughFor = (age) => compile(cough, "咳嗽2天", "受凉后咳嗽，咳少量白痰", { sex: "男", age });

check("1.1 学龄前（1～6 岁）不出毫针针刺卡；有教材小儿推拿方案的照常出推拿卡", () => {
  for (const age of [1, 2, 4, 6]) {
    const cards = coughFor(age);
    assert.ok(!codes(cards).includes("acupuncture"), `${age}岁 ${codes(cards)}`);
  }
  assert.ok(codes(coughFor(4)).includes("tuina"), codes(coughFor(4)).join(","));
});
check("1.1b 教材儿科病证章把针刺列为治法的病（遗尿、五迟/脑性瘫痪、疳证）未满 7 岁照出针刺卡并带儿科说明", () => {
  for (const [signed, chief, present, age] of [
    [prior("遗尿", "下元虚寒证", "肾气不足，膀胱失约"), "尿床1年", "夜间尿床，小便清长，面色少华", 6],
    [prior("五迟", "肝肾不足证", "肾精不足", "小儿脑性瘫痪"), "坐立行走迟缓2年", "坐立行走迟于同龄小儿，肌张力高", 3],
    [prior("疳证", "脾虚证", "脾胃虚弱"), "形体消瘦半年", "形体消瘦，食欲不振，大便不调", 4],
  ]) {
    const needle = card(compile(signed, chief, present, { sex: "男", age }), "acupuncture");
    assert.ok(needle, `${signed.overview.tcmDiseaseName} ${age}岁`);
    assert.match(needle.techniqueBoundary, /小儿针刺宜浅刺/u);
  }
});
check("1.2 7～11 岁照旧出针刺卡并带儿科说明（对照）", () => {
  const needle = card(coughFor(9), "acupuncture");
  assert.ok(needle, codes(coughFor(9)).join(","));
  assert.match(needle.techniqueBoundary, /小儿针刺宜浅刺/u);
});
check("1.3 项目级排除判据：针刺按 7 岁线，耳穴按 3 岁线", () => {
  const reason = (code, age) => cap.tcmTreatmentProjectExclusionReason(code, cough, { patient: { age, sex: "男" }, chiefComplaint: "咳嗽2天" });
  assert.ok(reason("acupuncture", 6));
  assert.equal(reason("acupuncture", 7), undefined);
  assert.ok(reason("auricular", 2));
  assert.equal(reason("auricular", 3), undefined);
  assert.equal(reason("auricular", 45), undefined);
  assert.ok(reason("auricular", "8个月"));
});
check("2.1 未满 3 岁不出耳穴卡；4 岁的耳穴压丸写家长按压、防脱落误吞", () => {
  assert.ok(!codes(coughFor(2)).includes("auricular"));
  const ear = card(coughFor(4), "auricular");
  assert.ok(ear, codes(coughFor(4)).join(","));
  assert.match(textOf(ear), /由家长按压、注意看护，防脱落误吞或误入耳道/u);
  assert.doesNotMatch(textOf(ear), /自行(?:按压|按揉)|嘱患者|令患者/u);
  assert.doesNotMatch(textOf(ear), /(?<!不用)毫针|埋针|电针/u);
});
check("2.2 成人与 9 岁儿童的耳穴卡不写家长按压（对照）", () => {
  for (const age of [9, 45]) assert.doesNotMatch(textOf(card(coughFor(age), "auricular")), /由家长按压/u, `${age}`);
});
check("2.3 全部耳穴教材节与联网频次原文，学龄前改写后不再让孩子自行按压、也无针刺做法", () => {
  const texts = [];
  for (const entry of protocols.acupuncture) {
    if (!entry.projects?.auricular) continue;
    const result = plan.textbookTreatmentPlan({ projectCode: "auricular", diseaseNames: [entry.disease], westernNames: [], signedSyndromeText: "", currentFacts: "", patientAgeYears: 4 });
    if (result) texts.push([entry.disease, `${result.treatmentContent}${result.techniqueBoundary}${result.scheduleSuggestion}`]);
  }
  for (const item of schedules.entries) if (item.modality === "auricular") texts.push([item.publisher || "web", item.schedule]);
  for (const match of catalog.matchAll(/"scheduleSuggestion": "([^"]*自行按[^"]*)"/g)) texts.push(["catalog", match[1]]);
  assert.ok(texts.filter(([, text]) => /自行按/u.test(text)).length > 3, `${texts.length}`);
  for (const [name, text] of texts) {
    assert.doesNotMatch(cap.guardianEarPressText(text), /自行(?:按压|按揉|按)|嘱患者[^。]{0,8}按|令患者/u, `${name}: ${text}`);
  }
});

const syncope = prior("晕厥", "气机逆乱证", "气机逆乱，清窍失养");
check("3.1 1 周前晕厥、现在清醒：急救操作句去掉，去完没有操作内容的整卡不出", () => {
  const cards = compile(syncope, "1周前晕厥1次", "1周前久站后晕厥1次，数分钟后自行清醒，目前神志清楚，乏力", { sex: "女", age: 30 });
  assert.doesNotMatch(JSON.stringify(cards), /直至复苏|苏醒为度|复苏/u, JSON.stringify(cards));
  assert.ok(!codes(cards).includes("auricular") && !codes(cards).includes("tuina"), codes(cards).join(","));
});
check("3.2 此刻昏迷：教材急救操作句照留（对照）", () => {
  const cards = compile(syncope, "晕厥", "现昏迷，呼之不应", { sex: "女", age: 30 });
  assert.match(JSON.stringify(cards), /直至复苏|苏醒为度/u, codes(cards).join(","));
});
check("3.3 急救句判据：只整句去掉含急救终点的句子，取穴句保留", () => {
  assert.equal(cap.withoutAcuteRescueSentences("取心、肾。毫针刺法，虚证弱刺激，直至复苏。实证加肝。"), "取心、肾。实证加肝。");
  assert.equal(cap.withoutAcuteRescueSentences("用拇指掐按，以患者出现疼痛反应并苏醒为度。"), "");
  assert.equal(cap.withoutAcuteRescueSentences("艾灸至产妇宫缩规律而有力为止。"), "艾灸至产妇宫缩规律而有力为止。");
});

console.log(`${cases - failures.length}/${cases} passed`);
if (failures.length) process.exit(1);
