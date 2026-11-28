import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createJiti } from "jiti";
import { checkReviewedDecision, reviewComparisonFacts, reviewDenialScope, recipeHerbQuantities, recipeName, recipeReviewNote } from "./delivery-report/guards.mjs";

const jiti = createJiti(import.meta.url, { alias: { "@": process.cwd() + "/src" } });
const { AGE_DOSE_REVIEW, medicationLabelUsageForPatient, medicineInstructionsForReport, medicineUsageParts } =
  await jiti.import("../src/lib/medication-label-usage.ts");
const { reportedHerbDose, patientHerbReviewNotes, withoutOptionalGuideInstruction, medicineSectionTitle } =
  await jiti.import("../src/lib/prescription-report-display.ts");
const { instructionRecordPoolFromText, fillMedicineRowFromInstructionRecord } = await jiti.import("../src/lib/instruction-record-pool.ts");

const banded = "口服，0-2岁，一次3毫升，一日3次；2-7岁，一次5毫升，一日3次；7～14岁，一次10毫升，一日3次；成人，一次10毫升～20毫升，一日3-4次。";
const generic = "开水冲服，一次12克，一日3次。";
const childDose = "口服。一次3克，小儿一次1克，一日3次，或遵医嘱。";
const infantException = "口服。一次10毫升，一日2次；周岁以内酌减。";
function checkPending(usage, age, name) {
  const selected = medicationLabelUsageForPatient(usage, age, name);
  assert.equal(selected.singleDose, undefined);
  assert.equal(selected.frequency, undefined);
  assert.equal(selected.review, AGE_DOSE_REVIEW);
}
assert.deepEqual(medicationLabelUsageForPatient(banded, 38), { route: "口服", singleDose: "一次10毫升～20毫升", frequency: "一日3-4次" });
assert.equal(medicationLabelUsageForPatient(banded, 6).singleDose, "一次5毫升");
for (const age of [2, 7, 16, -1, NaN]) checkPending(banded, age);
checkPending(generic, 5);
// 年龄未登记按成人取量（饮片剂量同一口径；甲方真实门诊病历多数不带年龄）：通用说明书照取，分档说明书取成人档。
assert.deepEqual(medicationLabelUsageForPatient(generic, undefined), { route: "开水冲服", singleDose: "一次12克", frequency: "一日3次" });
assert.equal(medicationLabelUsageForPatient(banded, undefined).singleDose, "一次10毫升～20毫升");
// 规格没登记不扣用量：说明书原文就是这份说明书的用法。
for (const specification of [null, "", "未提供", "详见包装"]) {
  assert.equal(medicationLabelUsageForPatient(generic, 38, "测试品", specification).singleDose, "一次12克");
}
// 成人：末尾只对儿童附带的一句调整不算另一个年龄档（8,807 份本地说明书约一成这样写）。
for (const trailer of ["；小儿酌减或遵医嘱。", "，小儿酌减。", "，三岁以下小儿酌减。", "；周岁以内小儿酌减。", "：儿童减半或遵医嘱。", "；儿童遵医嘱。"]) {
  for (const age of [40, 70, undefined]) {
    const adult = medicationLabelUsageForPatient("口服。一次5丸，一日3次" + trailer, age, "测试丸");
    assert.equal(adult.review, undefined, trailer);
    assert.equal(adult.singleDose, "一次5丸", trailer);
    assert.equal(adult.frequency, "一日3次", trailer);
  }
  checkPending("口服。一次5丸，一日3次" + trailer, 5, "测试丸");
}
// 带数量的儿童档不是「调整句」：成人取开头不分年龄的一句，儿童不取成人量。
const leading = "口服。一次20～30毫升，一日3～4次；儿童一岁以内一次5毫升，一岁至三岁一次7毫升，一日3～4次。";
assert.equal(medicationLabelUsageForPatient(leading, 45).singleDose, "一次20～30毫升");
checkPending(leading, 2);
// 成人与儿童并列：取「成人」一句；各档共用的每日次数单独成句也认。
assert.deepEqual(medicationLabelUsageForPatient("口服。成人一次20～60毫升，儿童一次10～20毫升，一日3次。", 30), { route: "口服", singleDose: "一次20～60毫升", frequency: "一日3次" });
assert.equal(medicationLabelUsageForPatient("口服，1至3岁一次2.5克；4至6岁一次3.3克；成人一次10克；一日3次；饭后服。", 30).singleDose, "一次10克");
assert.equal(medicationLabelUsageForPatient("口服，五岁以下一次20g，一日2次；成人一次40g，一日2次。", undefined).singleDose, "一次40g");
// 只有儿童档的说明书、专为儿童的品种：成人没有可取的量。
checkPending("口服，一岁以内一次5毫升，一岁至三岁一次5-10毫升，一日2次。", 40);
checkPending("口服。一次10毫升，一日3次，婴儿酌减。", 40, "小儿健胃糖浆");
checkPending("按体重和年龄给药，小儿一次1克，一日3次。", 2);
checkPending("口服。儿童一次1克，一日3次；小儿一次2克，一日2次。", 3);
checkPending(infantException, 0.8, "小儿止嗽糖浆");
assert.equal(medicationLabelUsageForPatient(infantException, 6, "小儿止嗽糖浆").frequency, "一日2次");
assert.equal(medicationLabelUsageForPatient(childDose, 2).singleDose, "一次1克");
const item = { name: "测试品", evidenceFingerprint: "sha256:" + "a".repeat(64), specification: "同规格", singleDose: "一次3毫升", frequency: "一日3次" };
const label = { name: item.name, fingerprint: item.evidenceFingerprint, specification: item.specification, usage: banded };
assert.equal(medicineInstructionsForReport(item, label, 38), AGE_DOSE_REVIEW);
for (const invalid of [undefined, { ...label, fingerprint: "sha256:other" }, { ...label, specification: "不同规格" }, { ...label, name: "另一品种" }]) {
  const value = medicineInstructionsForReport(item, invalid, 38);
  assert.doesNotMatch(value, /3毫升/u);
  assert.match(value, /实物说明书/u);
}
assert.match(medicineInstructionsForReport(item, { ...label, usage: childDose }, 2), /小儿一次1克，一日3次/u);
const timed = "洗净外阴部，将栓剂塞入阴道深部；或在医生指导下用药。每晚1粒。";
assert.match(medicineInstructionsForReport({ ...item, singleDose: null, frequency: null }, { ...label, usage: timed }, 30), /每晚1粒/u);

assert.deepEqual(medicineUsageParts({ ...item, usageBoundary: AGE_DOSE_REVIEW }), [AGE_DOSE_REVIEW]);
assert.deepEqual(medicineUsageParts({ route: "塞入阴道深部", singleDose: "1粒", frequency: "每晚" }), ["塞入阴道深部", "每晚1粒"]);

const id = "LOCAL-INST-001";
const line = `[${id}] 条目指纹：${item.evidenceFingerprint}｜药名：测试品｜规格：同规格｜用法：${generic}`;
const pool = instructionRecordPoolFromText(line, { age: 5 });
const row = fillMedicineRowFromInstructionRecord({ evidenceId: id, singleDose: "一次12克", frequency: "一日3次" }, pool);
assert.equal(row.usageBoundary, AGE_DOSE_REVIEW);
assert.equal(row.singleDose, null);
assert.equal(row.frequency, null);

assert.equal(reportedHerbDose({ dose: "9g", verificationTier: "identity_pending" }), "待核定");
assert.equal(reportedHerbDose({ dose: "9g", verificationTier: "unverified_dose" }), "9g");
assert.equal(reportedHerbDose({ dose: "9g", verificationTier: "verified" }), "9g");
const clinical = '《中药学》川芎【使用注意】。本例记有「有口干」，请医生核对是否保留。';
const messages = patientHerbReviewNotes({ name: "川芎", verificationReasons: [clinical, "已核对剂量", clinical] }, "动则汗出。平素偶有口干。");
assert.equal(messages.length, 1);
assert.match(messages[0], /本例记有「有口干」.*加重即停服/u);
assert.deepEqual(patientHerbReviewNotes({ name: "川芎", verificationReasons: ["一般注意事项"] }), []);
assert.equal(medicineSectionTitle([{ type: "西药" }]), "西药候选");
assert.equal(medicineSectionTitle([{ type: "中成药" }, { type: "西药" }]), "药品候选");
assert.equal(medicineSectionTitle([]), "中成药推荐");

const ordered = "水煎；清单内生姜三片同煎";
assert.equal(withoutOptionalGuideInstruction(ordered), ordered);
assert.equal(withoutOptionalGuideInstruction(ordered + "；原方以大枣为引，煎时可酌加"), ordered);
assert.equal(withoutOptionalGuideInstruction("原方以大枣为引，煎时可酌加；" + ordered), ordered);
assert.equal(withoutOptionalGuideInstruction("原方以大枣为引，本次调剂以核定药单为准。"), "");
assert.equal(withoutOptionalGuideInstruction("水煎。"), "水煎。");

const ingredients = ["酸枣仁", "桑椹", "百合", "茯苓", "粳米"];
const foods = new Set(["粳米"]);
const batch = "心肾不交：桑椹百合蜜膏（《食疗》）：桑椹500g，百合100g，粳米30克。每次一匙。";
assert.deepEqual(recipeHerbQuantities(batch, ingredients, foods), ["桑椹500g", "百合100g"]);
assert.deepEqual(recipeHerbQuantities("茯苓（打碎）30～60克，粳米100g。", ingredients, foods), ["茯苓30～60克"]);
assert.deepEqual(recipeHerbQuantities("粳米100g，茯苓适量。", ingredients, foods), []);
assert.equal(recipeName("热淋：金苓莲瓜汤：金银花15g。"), "金苓莲瓜汤");
const review = recipeReviewNote(batch, recipeHerbQuantities(batch, ingredients, foods));
assert.match(review, /桑椹百合蜜膏/u);
assert.doesNotMatch(review, /500|100|30/);

const emesis = "伴呕吐痰涎。无喷射性呕吐、视物模糊。";
const emesisReport = reviewDenialScope(emesis, "否认视物模糊、呕吐，需核实");
assert.equal(emesisReport.text, "否认视物模糊，无喷射性呕吐，需核实");
assert.equal(emesisReport.notes.length, 1);
assert.deepEqual(reviewDenialScope(emesis, emesisReport.text), { text: emesisReport.text, notes: [] });
const monthly = "非经期无腹痛。";
assert.equal(reviewComparisonFacts(monthly, "本例未诉灼热感，否认腹痛。该病常见发热，无腹痛。"),
  "本例未诉灼热感，非经期无腹痛。该病常见发热，无腹痛。");
assert.equal(reviewDenialScope(monthly, "否认发热、腹痛").text, "否认发热，非经期无腹痛");
for (const original of ["非经期无腹痛", "若无腹痛，继续观察", "否认发热、慢性腹痛"]) {
  assert.deepEqual(reviewDenialScope(monthly, original), { text: original, notes: [] });
}
assert.deepEqual(reviewDenialScope("否认腹痛。", "否认发热、腹痛").notes, []);
const result = { prescribe: { structured: { formula: { patentAndWestern: [{ evidenceFingerprint: "matched" }] } } } };
const bytes = Buffer.from(JSON.stringify(result));
const receipt = { sha256: createHash("sha256").update(bytes).digest("hex"), withdrawn: false, withdrawnMedicines: ["matched"] };
assert.doesNotThrow(() => checkReviewedDecision("D001", bytes, result, receipt));
assert.throws(() => checkReviewedDecision("D001", Buffer.concat([bytes, Buffer.from(" ")]), result, receipt), /不匹配/u);
assert.throws(() => checkReviewedDecision("D001", bytes, result, { ...receipt, withdrawnMedicines: ["another-label"] }), /不符/u);
assert.throws(() => checkReviewedDecision("D001", bytes, result, { ...receipt, withdrawn: true }), /不完整/u);
console.log("离线交付规则通过，包括年龄分档、待核药量、说明书绑定、药引、逐味提示、食疗和否定范围。");
