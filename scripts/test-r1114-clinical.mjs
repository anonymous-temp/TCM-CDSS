// 第一一四轮（2026-12-22）四项临床小修。全部用自编病例、不发外网请求（规划模型用本机假服务）。
// 反证记录在 /var/tmp/r1114/c/反证.md。
//   C1 体征补回前核对是不是同一份病历（主诉、性别、年龄）
//   C2 装了心脏起搏器、除颤器、再同步装置的病人不出电、磁类中医外治操作
//   C3 成药、西药候选规划带上过敏史；命中药物过敏的候选不推荐
//   C4 说明书里漏字、错字且反义的句子按勘误表订正，全库不再有这一类
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import http from "node:http";
import { createJiti } from "jiti";

process.env.TCM_CLINIC_TREATMENT_CAPABILITIES = "acupuncture,auricular,moxibustion,cupping,tuina";
delete process.env.TCM_CLINIC_TREATMENT_CAPABILITIES_JSON;
delete process.env.MEDICINE_PLANNER_MODEL;

const jiti = createJiti(import.meta.url, {
  alias: {
    "@": `${process.cwd()}/src`,
    "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js`,
  },
});

let cases = 0;
const failures = [];
const check = async (name, run) => {
  cases += 1;
  try {
    await run();
  } catch (error) {
    failures.push(name);
    console.error(`✗ ${name}\n  ${error instanceof Error ? error.message : String(error)}`);
  }
};

const types = await jiti.import("../src/lib/diagnosis-types.ts");
const safety = await jiti.import("../src/lib/diagnosis-safety.ts");
const recovery = await jiti.import("../src/lib/input-vitals-recovery.server.ts");
const device = await jiti.import("../src/lib/implanted-cardiac-device.ts");
const cap = await jiti.import("../src/lib/tcm-treatment-capabilities.server.ts");
const surface = await jiti.import("../src/lib/delivered-surface.ts");
const allergy = await jiti.import("../src/lib/drug-allergy.server.ts");

const bound = (raw) => types.normalizeCaseStateInput(raw);

// ── C1 体征补回 ─────────────────────────────────────────────────────────────
const readable = { T: "38.5", P: "96", R: "20", BP: "150/90" };
const unreadable = { T: { ValueKind: 3 }, P: { ValueKind: 3 }, R: { ValueKind: 3 }, BP: { ValueKind: 3 } };
const base = { id: "case-7", chiefComplaint: "咳嗽2天", patient: { sex: "女", age: 33 }, symptoms: { 现病史: "咳嗽2天，有痰" } };

/** 先记住 first 的体征，再用 second（体征读不出）补回，返回补回后的病例与记下的遥测。 */
function recoverAfter(first, second) {
  recovery.resetVitalsRecoveryForTests();
  const now = 1_800_000_000_000;
  const raw = { ...first, vitals: readable };
  recovery.recoverUnreadableVitals(bound(raw), raw, "clinic-1", now);
  const next = { ...second, vitals: unreadable };
  const logged = [];
  const warn = console.warn;
  console.warn = (...args) => logged.push(args);
  try {
    return { out: recovery.recoverUnreadableVitals(bound(next), next, "clinic-1", now + 10_000), logged };
  } finally {
    console.warn = warn;
  }
}
const recovered = (first, second) => recoverAfter(first, second).out.vitals.T === "38.5";

await check("1.1 同一份病历照补：主诉相同、改了两个字、只改病程、一方包含另一方、两边缺主诉/性别/年龄", () => {
  assert.equal(recovered(base, base), true, "完全相同");
  assert.equal(recovered(base, { ...base, chiefComplaint: "咳嗽、咳痰2天" }), true, "咳嗽2天→咳嗽、咳痰2天");
  assert.equal(recovered(base, { ...base, chiefComplaint: "咳嗽3天" }), true, "只改了天数");
  assert.equal(recovered(base, { ...base, chiefComplaint: "咳嗽2天，加重伴发热半天" }), true, "一方包含另一方");
  assert.equal(recovered({ ...base, chiefComplaint: "头痛头晕乏力3天" }, { ...base, chiefComplaint: "头晕头痛乏力3天" }), true, "两字片段过半重合");
  assert.equal(recovered({ ...base, chiefComplaint: "" }, base), true, "记忆里没主诉");
  assert.equal(recovered(base, { ...base, chiefComplaint: "" }), true, "本次没主诉");
  assert.equal(recovered(base, { ...base, patient: {} }), true, "本次没性别年龄");
});

await check("1.2 不是同一份就不补：主诉明显不同（含只有时长相同的短主诉）、性别不同、年龄不同；按未能读取提示，打不含内容的遥测", () => {
  for (const [label, second] of [
    ["主诉不同", { ...base, chiefComplaint: "右下腹痛1天" }],
    ["短主诉只有时长相同", { ...base, chiefComplaint: "头痛2天" }],
    ["性别不同", { ...base, patient: { sex: "男", age: 33 } }],
    ["年龄不同", { ...base, patient: { sex: "女", age: 34 } }],
  ]) {
    const { out, logged } = recoverAfter(base, second);
    assert.equal(out.vitals.T, undefined, label);
    assert.deepEqual(out.inputDiagnostics?.unreadableVitals, ["T", "P", "R", "BP"], label);
    const events = logged.filter(([tag]) => String(tag).includes("telemetry"));
    assert.ok(events.some(([tag]) => String(tag).includes("input_vitals_recovery_skipped_mismatch")), `${label}: ${JSON.stringify(events)}`);
    const text = JSON.stringify(events);
    assert.ok(!/咳嗽|头痛|腹痛|38\.5|150/u.test(text), `遥测不带病历内容：${text}`);
    assert.ok((safety.withSafetyGate(out).safetyGate.advisories || []).some((line) => /未能读取/.test(line)), label);
  }
  // 年龄缺一边不算不同；相差不到一周（同一写法换算）也算同一人
  assert.equal(recovered({ ...base, patient: { sex: "女" } }, base), true);
});

await check("1.3 换了病人之后记忆按新病人重新开始：上一位的数值不会随下一次请求补给他", () => {
  recovery.resetVitalsRecoveryForTests();
  const now = 1_800_000_000_000;
  const first = { ...base, vitals: readable };
  recovery.recoverUnreadableVitals(bound(first), first, "clinic-1", now);
  const other = { ...base, chiefComplaint: "右下腹痛1天", patient: { sex: "男", age: 60 }, vitals: { T: "36.6" } };
  recovery.recoverUnreadableVitals(bound(other), other, "clinic-1", now + 1_000);
  const again = { ...other, vitals: unreadable };
  const out = recovery.recoverUnreadableVitals(bound(again), again, "clinic-1", now + 2_000);
  assert.equal(out.vitals.T, "36.6", "补回新病人自己的体温");
  assert.equal(out.vitals.BP, undefined, "上一位的血压不补");
});

// ── C2 起搏器 ───────────────────────────────────────────────────────────────
const recorded = (history) => device.implantedCardiacDeviceRecorded(bound({
  chiefComplaint: "经行腹痛3月", patient: { sex: "女", age: 30 }, symptoms: { 既往史: history },
}));

await check("2.1 识别：病历肯定写着本人已植入起搏器、除颤器、再同步装置才算", () => {
  for (const text of [
    "8年前植入心脏起搏器", "永久起搏器植入术后", "心脏起搏器植入史8年", "无发热，起搏器植入术后", "心电图：起搏器心律",
    "埋藏式心律转复除颤器植入术后", "植入式除颤器（ICD）2年", "ICD植入术后", "CRT-D植入术后", "心脏再同步化治疗装置植入术后",
    "装有起搏器，定期程控", "起搏器植入术后需定期程控",
  ]) assert.equal(recorded(text), true, text);
  for (const text of [
    "否认起搏器植入史", "否认高血压、糖尿病、起搏器植入史", "否认高血压，糖尿病，起搏器植入史", "起搏器植入史：无", "是否装有起搏器：否",
    "建议评估起搏器植入", "建议CRT治疗", "拟行起搏器植入", "起搏器植入术指征，患者拒绝", "未植入起搏器", "有无起搏器不详",
    "父亲装有起搏器", "临时起搏器已拔除", "脑起搏器植入术后", "ICD-10编码：I10", "CRT<2秒", "窦房结起搏功能正常",
  ]) assert.equal(recorded(text), false, text);
  // 家族史栏不读
  assert.equal(device.implantedCardiacDeviceRecorded(bound({ chiefComplaint: "头晕", symptoms: { 家族史: "起搏器植入术后" } })), false);
});

await check("2.2 去电、磁类操作：分句去掉后读得通，针、灸、耳穴压丸、禁忌说明与药膳不动", () => {
  const cut = device.withoutEnergyOperations;
  assert.equal(cut("毫针常规刺，可加电针，或加灸，或温针灸。"), "毫针常规刺，或加灸，或温针灸。");
  assert.equal(cut("可用温针灸、电针。"), "可用温针灸。");
  assert.equal(cut("可用电针、温针灸、艾灸等。"), "可用温针灸、艾灸等。");
  assert.equal(cut("针灸（尤其是电针）对肾绞痛有较好的止痛效果。"), "针灸对肾绞痛有较好的止痛效果。");
  assert.equal(cut("或用电针疏密波刺激60分钟左右。"), "");
  assert.equal(cut("常规针刺，可用电针。"), "常规针刺。");
  assert.equal(cut("可在患侧上、下肢各选2个穴位，采用电针治疗。"), "");
  assert.equal(cut("2.其他疗法（1）电针法 相应节段夹脊穴。选用疏波，正极在上，负极在下，电流强度以患者耐受为度，留针20分钟。"), "");
  assert.equal(cut("每次选3～5穴，用王不留行籽或磁珠贴压。"), "每次选3～5穴，用王不留行籽贴压。");
  for (const keep of ["毫针常规刺，留针30分钟。", "王不留行籽贴压，每日按压3～5次。", "关元、神阙用大艾炷重灸法。", "安装心脏起搏器者禁用电针。", "取磁石30g，粳米100g煮粥。"]) {
    assert.equal(cut(keep), keep, keep);
  }
});

const signedPrior = (disease, syndrome, fact, therapy = {}) => ({
  schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose",
  contractSignatureVersion: "tcm-cdss-m03-signature-v5", contractSignature: `hmac-sha256:${"a".repeat(64)}`,
  overview: { tcmDiseaseName: disease, primarySyndrome: syndrome, secondarySyndromes: [], primarySyndromeResolution: "resolved", primarySyndromeBasis: [], overallPathogenesis: fact },
  westernDiagnosis: { primary: { name: disease, supportingFacts: [] } },
  therapy: { overallPrinciple: "", overallMethod: "", subTherapies: [], ...therapy },
  pathogenesis: { chain: [{ nodeId: "P1", patientFact: fact, syndromeEvidence: syndrome, pathogenesis: fact, therapyDirection: "" }], uncertainties: [] },
});
const kneePrior = signedPrior("膝痹", "寒湿痹阻证", "膝关节冷痛");
const kneeCase = (history) => ({
  chiefComplaint: "膝关节冷痛2月", patient: { sex: "男", age: 72 },
  symptoms: { 现病史: "膝关节冷痛，遇寒加重，屈伸不利", ...(history ? { 既往史: history } : {}) },
  safetyGate: { status: "ready", redFlags: [] },
});
const proposals = [{ projectCode: "acupuncture", targetRef: "P1" }, { projectCode: "auricular", targetRef: "P1" }, { projectCode: "moxibustion", targetRef: "P1" }];
const cardText = (cards) => cards.map((card) => `${card.treatmentContent || ""}${card.techniqueBoundary || ""}${card.scheduleSuggestion || ""}`).join("\n");

await check("2.3 卡片编译：起搏器病人的针刺卡不写电针、其余照常并置位；没有起搏器的同一病例不受影响（对照）", () => {
  const plain = cap.compileTcmTreatmentRecommendations(proposals, kneePrior, kneeCase("高血压病史"));
  assert.match(cardText(plain), /电针/, "对照：膝痹针刺卡本来写着可加电针");
  const effects = {};
  const paced = cap.compileTcmTreatmentRecommendations(proposals, kneePrior, kneeCase("8年前植入心脏起搏器"), "", [], "", effects);
  assert.doesNotMatch(cardText(paced), /电针|电刺激|磁/);
  assert.equal(effects.electricOperationsRemoved, true);
  assert.deepEqual(paced.map((card) => card.projectCode), plain.map((card) => card.projectCode), "针刺、耳穴、艾灸照常出");
  const acupuncture = paced.find((card) => card.projectCode === "acupuncture");
  assert.match(acupuncture.techniqueBoundary, /毫针常规刺，或加灸，或温针灸/);
  const none = {};
  cap.compileTcmTreatmentRecommendations(proposals, kneePrior, kneeCase("否认起搏器植入史"), "", [], "", none);
  assert.equal(none.electricOperationsRemoved, undefined);
});

await check("2.4 整卡只有电磁操作的不出", () => {
  const card = { treatmentContent: "可用电针。随证加减（寒湿）：加用磁疗。", techniqueBoundary: "以耐受为度。" };
  const out = device.withoutEnergyOperationsFromCard(card);
  assert.equal(out.card, undefined);
  assert.equal(out.changed, true);
  assert.equal(device.withoutEnergyOperationsFromCard({ treatmentContent: "取太冲、合谷。" }).changed, false);
});

const prescribeContent = (precautions) => `方药\n<!-- DIAGNOSIS_JSON_START -->\n${JSON.stringify({
  schemaVersion: "tcm-cdss-reasoning-v2", stage: "prescribe",
  nonPharma: { diet: "", lifestyle: "", emotion: "", acupointCare: null, tcmTreatments: proposals, precautions },
})}\n<!-- DIAGNOSIS_JSON_END -->`;
const nonPharmaOf = (content) => JSON.parse(content.split("<!-- DIAGNOSIS_JSON_START -->")[1].split("<!-- DIAGNOSIS_JSON_END -->")[0]).nonPharma;
const sentence = "已植入心脏起搏器（除颤器），不用电针及其他带电、带磁的操作。";

await check("2.5 注意事项补一句给医生的话：放在最前、不重复、交付面与六条上限都不丢；没有起搏器时不加", () => {
  const once = cap.applyTcmTreatmentCapabilityPriority(prescribeContent(["清淡饮食。"]), kneeCase("心脏起搏器植入术后"), kneePrior);
  assert.equal(nonPharmaOf(once).precautions[0], sentence);
  const twice = cap.applyTcmTreatmentCapabilityPriority(once, kneeCase("心脏起搏器植入术后"), kneePrior);
  assert.equal(nonPharmaOf(twice).precautions.filter((line) => line === sentence).length, 1);
  assert.ok(!cap.precautionMentionsUndeliveredTreatment(sentence, new Set()), "不因没有针刺卡而被当作点名了未给出的项目");
  // 排在第七位也要留下：没有按安全项排时会被上限截掉。
  const many = ["一。", "二。", "三。", "四。", "五。", "六。", sentence];
  assert.ok(surface.precautionsWithSafetyFirst(many, []).includes(sentence), "超过六条时留下");
  const projected = surface.projectDeliveredReasoning({
    schemaVersion: "tcm-cdss-reasoning-v2", stage: "prescribe",
    nonPharma: { diet: "清淡饮食", lifestyle: "注意保暖", emotion: "调畅情志", acupointCare: null, tcmTreatments: [], precautions: [sentence] },
  }, { recordText: "现病史：膝关节冷痛。既往史：心脏起搏器植入术后。" });
  assert.ok(projected.nonPharma.precautions.includes(sentence), JSON.stringify(projected.nonPharma.precautions));
  const none = cap.applyTcmTreatmentCapabilityPriority(prescribeContent(["清淡饮食。"]), kneeCase("高血压病史"), kneePrior);
  assert.ok(!nonPharmaOf(none).precautions.includes(sentence));
});

// ── C3 过敏史 ───────────────────────────────────────────────────────────────
const withAllergy = (value, extra = {}) => bound({
  chiefComplaint: "咳嗽咳痰3天", patient: { sex: "男", age: 45 }, symptoms: { 现病史: "咳嗽咳黄痰3天", ...(value === undefined ? {} : { 过敏史: value }), ...extra },
});

await check("3.1 过敏史一行：肯定写着才有；没写、无、否认、不详、皮试阴性、家族史都没有", () => {
  for (const value of [undefined, "", "无", "否认药物及食物过敏史", "否认药物过敏史", "无过敏史", "未提及", "不详", "未发现", "青霉素皮试阴性", "否认药物，食物过敏史"]) {
    assert.equal(allergy.allergyPlanningLine(withAllergy(value)), "", String(value));
  }
  assert.equal(allergy.allergyPlanningLine(bound({ chiefComplaint: "咳嗽", symptoms: { 家族史: "母亲青霉素过敏" } })), "");
  assert.equal(allergy.allergyPlanningLine(withAllergy("青霉素")), "过敏史：青霉素");
  assert.equal(allergy.allergyPlanningLine(withAllergy("否认药物过敏，鸡蛋过敏")), "过敏史：鸡蛋过敏");
  assert.match(allergy.allergyPlanningLine(withAllergy(undefined, { 既往史: "服用阿莫西林后全身荨麻疹" })), /阿莫西林/);
  const drugs = ["青霉素", "头孢克肟", "磺胺甲噁唑", "阿司匹林", "左氧氟沙星", "阿奇霉素", "甲硝唑", "利多卡因", "碘造影剂", "链霉素", "庆大霉素", "胰岛素", "破伤风抗毒素", "卡马西平", "别嘌醇", "氯霉素", "四环素", "呋喃唑酮", "普鲁卡因", "阿米卡星"];
  const long = allergy.allergyPlanningLine(withAllergy(drugs.map((drug) => `${drug}过敏`).join("；")));
  assert.ok(long.length > 100 && long.length <= 160, String(long.length));
  assert.doesNotMatch(allergy.allergyPlanningLine(withAllergy("青霉素过敏（本人电话13800138000）")), /13800138000/, "先脱敏");
});

const hits = (value, name, type = "西药") => allergy.medicineHitsDrugAllergy({ name, type }, allergy.recordedDrugAllergy(withAllergy(value)));

await check("3.2 排除：青霉素类、头孢类、磺胺类、非甾体抗炎药按类别，其余按药名；别的药不误伤", () => {
  assert.equal(hits("青霉素过敏", "阿莫西林胶囊"), true);
  assert.equal(hits("青霉素过敏", "哌拉西林他唑巴坦"), true);
  assert.equal(hits("青霉素过敏", "头孢克肟片"), false);
  assert.equal(hits("头孢过敏", "头孢呋辛酯片"), true);
  assert.equal(hits("磺胺类过敏", "磺胺甲噁唑片"), true);
  assert.equal(hits("磺胺过敏", "呋塞米片"), true, "药理分类表里的磺胺类利尿药");
  assert.equal(hits("阿司匹林过敏", "布洛芬缓释胶囊"), true);
  assert.equal(hits("阿司匹林过敏", "塞来昔布胶囊"), true);
  assert.equal(hits("阿司匹林过敏", "对乙酰氨基酚片"), false);
  assert.equal(hits("左氧氟沙星过敏", "左氧氟沙星片"), true);
  assert.equal(hits("左氧氟沙星过敏", "阿奇霉素片"), false);
  assert.equal(hits("板蓝根颗粒过敏", "板蓝根颗粒", "中成药"), true);
  assert.equal(hits("花粉过敏", "天花粉片", "中成药"), false, "环境过敏原不当药名");
  assert.equal(hits("否认青霉素过敏", "阿莫西林胶囊"), false);
  assert.equal(hits(undefined, "阿莫西林胶囊"), false);
  // 成药按说明书成份（含化学药成份）
  assert.equal(hits("解热镇痛药过敏", "仔花感冒片", "中成药"), true, "成份含对乙酰氨基酚");
  assert.equal(hits("青霉素过敏", "仔花感冒片", "中成药"), false);
});

await check("3.3 规划模型提示词：只在病历有肯定过敏时多一行，没有时逐字不变；命中过敏的候选不推荐", async () => {
  const captured = [];
  let reply = { localEvidenceIds: [], westernMedicines: [] };
  const server = http.createServer(async (req, res) => {
    if (req.method !== "POST" || !String(req.url).endsWith("/chat/completions")) { res.writeHead(404).end(); return; }
    let body = "";
    for await (const chunk of req) body += chunk;
    captured.push(JSON.parse(body));
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply) } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  Object.assign(process.env, {
    AI_TEXT_PROVIDER: "bailian-qwen", BAILIAN_QWEN_API_KEY: "stub-key-never-log", BAILIAN_QWEN_MODEL: "qwen3.8-flash",
    BAILIAN_QWEN_BASE_URL: `http://127.0.0.1:${server.address().port}/v1`, CDSS_TEXT_MODEL_ALLOWED_HOSTS: "127.0.0.1",
  });
  try {
    const planner = await jiti.import("../src/lib/medicine-candidate-planner.server.ts");
    const state = (history, complaint) => ({
      ...withAllergy(history, {}), chiefComplaint: complaint, phase: "prescribe",
      reasoningDiagnose: {
        overview: { tcmDiseaseName: "感冒", primarySyndrome: "风热犯表证", primarySyndromeBasis: ["咽痛", "发热"], overallPathogenesis: "风热袭表" },
        therapy: { overallMethod: "辛凉解表" },
        westernDiagnosis: { primary: { name: "急性上呼吸道感染", supportingFacts: ["咽痛"] } },
      },
    });
    const userOf = async (value, complaint) => {
      captured.length = 0;
      // 规划结果按提示词内容缓存：先清掉，每次都看到真正发出的提示词。
      planner.medicinePlannerTestHooks.resetCompleted();
      await planner.planEvidenceBoundMedicineCandidates(value);
      assert.ok(captured.length > 0, `规划模型没有被调用：${complaint}`);
      return captured.at(-1).messages[1].content;
    };
    const without = await userOf(state(undefined, "咽痛发热1天"), "咽痛发热1天");
    const denied = await userOf(state("否认青霉素过敏史", "咽痛发热1天"), "x");
    assert.doesNotMatch(without, /过敏史：/);
    assert.equal(denied, without, "否认过敏时提示词逐字不变");
    const allergic = await userOf(state("青霉素过敏", "咽痛发热1天"), "x");
    assert.match(allergic, /\n过敏史：青霉素过敏\n本地中成药候选：/);
    assert.equal(allergic.replace("\n过敏史：青霉素过敏", ""), without, "只多这一行");

    // 规划模型选中本地成药后，命中过敏的不推荐；不过敏时照推（对照）
    const loc = await jiti.import("../src/lib/local-patent-medicine-candidates.ts");
    const probe = state(undefined, "咽痛发热2天");
    const [first] = loc.retrieveLocalPatentMedicineCandidates(probe, 10);
    assert.ok(first, "夹具应有本地候选");
    reply = { localEvidenceIds: [first.id], westernMedicines: [] };
    const plain = await planner.planEvidenceBoundMedicineCandidates(state(undefined, "咽痛发热2天"));
    assert.deepEqual(plain.candidates.map((item) => item.name), [first.name]);
    const blocked = await planner.planEvidenceBoundMedicineCandidates(state(`对${first.name}过敏`, "咽痛发热2天"));
    assert.deepEqual(blocked.candidates.map((item) => item.name), []);
  } finally {
    server.close();
  }
});

await check("3.4 交付面同一判据：命中过敏的成药、西药行从推荐里去掉", () => {
  const rows = [
    { type: "西药", name: "阿莫西林胶囊", evidenceId: "E1", evidenceFingerprint: "f1", correspondingProblem: "咽痛", positioning: "需医生评估" },
    { type: "西药", name: "阿奇霉素片", evidenceId: "E2", evidenceFingerprint: "f2", correspondingProblem: "咽痛", positioning: "需医生评估" },
  ];
  const reasoning = { schemaVersion: "tcm-cdss-reasoning-v2", stage: "prescribe", formula: { candidates: [], patentAndWestern: rows, modifications: [] } };
  const caseState = withAllergy("青霉素过敏");
  const out = surface.projectDeliveredReasoning(reasoning, { caseState, recordText: safety.clinicalGroundingText(caseState) });
  assert.deepEqual(out.formula.patentAndWestern.map((item) => item.name), ["阿奇霉素片"]);
  const control = surface.projectDeliveredReasoning(reasoning, { caseState: withAllergy("无"), recordText: "现病史：咽痛" });
  assert.equal(control.formula.patentAndWestern.length, 2);
});

await check("3.5 开方编译同一判据：模型写出的过敏药不进处方（对照：无过敏时照留）", async () => {
  const { compileM04Proposal } = await jiti.import("../src/lib/m04-proposal-compiler.ts");
  const prior = {
    schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose",
    overview: { primarySyndrome: "脾胃虚弱证", recommendedFormulaNames: [], formulaSelectionMode: "self_devised" },
    pathogenesis: { chain: [{ nodeId: "P1", patientFact: "食少倦怠", pathogenesis: "脾胃虚弱，运化无力", therapyDirection: "健脾益气" }] },
    therapy: { overallMethod: "健脾益气", overallPrinciple: "虚则补之" },
  };
  const herbs = [["党参", "12g", "君"], ["白术", "10g", "臣"], ["茯苓", "12g", "佐"]]
    .map(([name, dose, role]) => ({ name, dose, role, targetKind: "pathogenesis_node", targetRef: "P1", structureRole: null, function: "健脾益气", processing: null, isToxic: false, decoctionRequirement: null }));
  const medicines = ["阿莫西林胶囊", "阿奇霉素片"].map((name, index) => ({
    type: "西药", name, specification: null, singleDose: null, frequency: null, route: null, administrationTiming: null,
    usageBoundary: "说明书用法由医生核对", course: null, positioning: "需医生评估", correspondingProblem: "咽痛发热",
    evidenceId: `EVID-INST-10${index + 1}`, evidenceFingerprint: `sha256:${String(index).repeat(64)}`, relationship: "由医生决定", riskNote: "核对说明书",
  }));
  const proposal = {
    candidate: {
      name: "本例辨证组方", applicable: "食少倦怠", notApplicable: "腹痛时重新评估", herbs,
      formulaAnalysis: "党参为君补脾益气，白术为臣健脾燥湿，茯苓为佐渗湿。",
      decoction: { doseCount: "6剂", dosesPerDay: 1, administrationTimesPerDay: 2, method: "水煎服，每日1剂，分2次温服", followUpNode: "服完复诊" },
    },
    patentAndWestern: medicines, modifications: [],
    nonPharma: { diet: "清淡饮食。", lifestyle: "规律作息。", emotion: "舒畅心情。", tcmTreatments: [], precautions: ["若加重请复诊。"] },
  };
  const names = (history) => {
    const compiled = compileM04Proposal(structuredClone(proposal), prior, history === undefined ? undefined : withAllergy(history, {}));
    assert.ok(compiled, "应能编译");
    return compiled.formula.patentAndWestern.map((item) => item.name);
  };
  assert.deepEqual(names("无"), ["阿莫西林胶囊", "阿奇霉素片"], "对照");
  assert.deepEqual(names("青霉素过敏"), ["阿奇霉素片"]);
});

// ── C4 说明书勘误 ────────────────────────────────────────────────────────────
const FIELDS = ["precaution", "contraindication", "children", "elderly", "pregnancyLactation"];
const catalogs = ["local-patent-medicine-index.json", "local-patent-medicine-rx-index.json"]
  .flatMap((file) => JSON.parse(readFileSync(`src/data/${file}`, "utf8")).entries);
const errata = JSON.parse(readFileSync("src/data/local-patent-medicine-label-errata.source.json", "utf8")).errata;
const NEGATORS = [..."不慎禁忌勿"];
const SENTENCE_SPLIT = /[。；;\n]|(?<!\d)(?=\d{1,2}\s*[.、．](?!\d))/u;
const CLAUSE_SPLIT = /[。；;，,\n]|(?<!\d)(?=\d{1,2}\s*[.、．](?!\d))/u;
const normalizedPart = (part, name) => part.replace(/^\s*(?:\d{1,2}\s*[.、．)）]|[（(]\d{1,2}[）)]|[①-⑳])\s*/u, "")
  .replace(/\s+/gu, "").split(name).join("本品").replace(/服用|使用|应用|食用/gu, "用").replace(/、/gu, "，")
  .replace(/^[，,：:．.()（）\d ]+|[，,：:．.()（） ]+$/gu, "");

/** 漏了一个「不慎禁忌勿」的句子：插回去正好是全库出现至少 3 次的标准句。返回 {name, field, text, standard}。 */
function droppedNegations(entries, splitter) {
  const frequency = new Map();
  const rows = [];
  for (const entry of entries) for (const field of FIELDS) {
    const full = String(entry[field] || "");
    for (const part of full.split(splitter)) {
      const text = normalizedPart(part, entry.name);
      if (!text) continue;
      frequency.set(text, (frequency.get(text) || 0) + 1);
      rows.push({ name: entry.name, field, text, part, full });
    }
  }
  const found = [];
  for (const row of rows) {
    if (row.text.length < 5 || NEGATORS.some((char) => row.text.includes(char))) continue;
    const own = frequency.get(row.text);
    let standard;
    for (let at = 0; at <= row.text.length && !standard; at += 1) {
      for (const char of NEGATORS) {
        const candidate = row.text.slice(0, at) + char + row.text.slice(at);
        if ((frequency.get(candidate) || 0) >= 3 && frequency.get(candidate) > own) { standard = candidate; break; }
      }
    }
    if (standard) found.push({ name: row.name, field: row.field, text: row.text, standard, part: row.part, full: row.full });
  }
  return found;
}

/** 允许清单：逐条读过、意思没反。 */
const ALLOWED = [
  // 主治里写「适用于风寒/风热感冒」是正面适应证，与另一些药「不适用于」同句式。
  { test: (item) => /^(?:本品)?适用于风[寒热]感冒/u.test(item.text), why: "适应证正面陈述" },
  // 逗号写成句号或「忌」管到同一句后面的并列项（「忌烟、酒及辛辣。生冷、油腻食物」），不反义。
  {
    test: (item) => {
      const at = item.full.indexOf(item.part);
      const before = item.full.slice(0, at).split(/[。；;]/u).filter(Boolean).slice(-1)[0] || "";
      return /食物$/u.test(item.text) && /忌/u.test(before);
    },
    why: "上一句或同一句的「忌」管到这里",
  },
];

await check("4.1 全库不再有漏掉否定字的句子（按编号句号拆句、按逗号拆分句两层）", () => {
  const left = [];
  for (const splitter of [SENTENCE_SPLIT, CLAUSE_SPLIT]) {
    for (const item of droppedNegations(catalogs, splitter)) {
      if (ALLOWED.some((rule) => rule.test(item))) continue;
      left.push(`${item.name}|${item.field}|${item.text} → ${item.standard}`);
    }
  }
  assert.deepEqual([...new Set(left)], []);
  assert.ok(catalogs.every((entry) => FIELDS.every((field) => !/股用|股药/u.test(String(entry[field] || "")))), "「股用」错字");
});

await check("4.2 勘误已套进生成物、指纹按内容重算；检测本身对原文报得出来", () => {
  const stable = (record) => JSON.stringify(Object.fromEntries(Object.entries(record).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))));
  for (const item of errata) {
    const entry = catalogs.find((row) => row.name === item.name && row.approvalNumber === item.approvalNumber);
    assert.ok(entry, `${item.name} ${item.approvalNumber}`);
    assert.ok(entry[item.field].includes(item.corrected), `${item.name} 应含改后文字`);
    assert.ok(!entry[item.field].includes(item.original), `${item.name} 不应再含原文`);
    const { fingerprint, ...rest } = entry;
    assert.equal(fingerprint, `sha256:${createHash("sha256").update(stable(rest)).digest("hex")}`, item.name);
  }
  // 检测有效性：把勘误倒回去，四处反义都应报出来。
  const reverted = catalogs.map((entry) => {
    const mine = errata.filter((item) => item.name === entry.name && item.approvalNumber === entry.approvalNumber);
    if (mine.length === 0) return entry;
    const copy = { ...entry };
    for (const item of mine) copy[item.field] = copy[item.field].replace(item.corrected, item.original);
    return copy;
  });
  const names = new Set([...droppedNegations(reverted, SENTENCE_SPLIT), ...droppedNegations(reverted, CLAUSE_SPLIT)]
    .filter((item) => !ALLOWED.some((rule) => rule.test(item))).map((item) => item.name));
  for (const name of ["云实感冒合剂", "枸杞药酒", "三金片", "百癣夏塔热胶囊"]) assert.ok(names.has(name), `${name} 应被检出：${[...names].join("、")}`);
});

await check("5.1 闸门：晕厥＋长间歇，只有已经植入起搏器才不报；建议、拟行、拒绝、否认的照报", async () => {
  const gate = await jiti.import("../src/lib/diagnosis-safety.ts");
  const redFlags = (record) => gate.evaluateSafetyGate({ id: "t", patient: { sex: "男", age: "70" }, chiefComplaint: "晕厥1次", symptoms: { 现病史: record }, vitals: {} }).redFlags;
  const base = "晕厥1次，动态心电图示窦性停搏3.5秒";
  const plain = redFlags(`${base}。`);
  assert.ok(plain.some((item) => /高危心律失常/u.test(item)), "对照：单说应报");
  for (const tail of ["。建议植入起搏器。", "，拟行起搏器植入术。", "，有起搏器植入指征。", "，患者拒绝安装起搏器。", "。否认起搏器植入史。", "。父亲曾植入起搏器。"]) assert.deepEqual(redFlags(base + tail), plain, tail);
  for (const tail of ["。已植入起搏器2年。", "，起搏器植入术后1月。", "，去年植入永久起搏器。"]) assert.ok(!redFlags(base + tail).some((item) => /高危心律失常/u.test(item)), tail);
});

await check("5.2 「过敏史：药物过敏史：无」不是药物过敏；写了药名的照算", async () => {
  const { recordedDrugAllergyPhrases } = await jiti.import("../src/lib/clinical-polarity.ts");
  for (const none of ["过敏史：药物过敏史：无", "过敏史：药物过敏史无，食物过敏史无", "药物过敏史 无", "过敏史：药物过敏史：不详", "过敏史：药物过敏：否认", "青霉素过敏史：无"]) assert.deepEqual(recordedDrugAllergyPhrases(none), [], none);
  assert.deepEqual(recordedDrugAllergyPhrases("过敏史：药物过敏史：青霉素"), ["药物过敏史:青霉素"]);
  assert.deepEqual(recordedDrugAllergyPhrases("过敏史：青霉素过敏，无其他药物过敏"), ["青霉素过敏,无其他药物过敏"]);
  assert.deepEqual(recordedDrugAllergyPhrases("药物过敏，具体不详"), ["药物过敏,具体不详"]);
});

console.log(`${cases - failures.length}/${cases} passed`);
if (failures.length > 0) process.exit(1);
