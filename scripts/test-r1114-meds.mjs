/**
 * 第一一四轮：「病人现在在用什么药」的一处读法。自编句，不发网络。
 */
import assert from "node:assert/strict";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { alias: { "@": new URL("../src", import.meta.url).pathname }, interopDefault: true });
const polarity = await jiti.import("../src/lib/clinical-polarity.ts");
const safety = await jiti.import("../src/lib/diagnosis-safety.ts");
const types = await jiti.import("../src/lib/diagnosis-types.ts");
const precautions = await jiti.import("../src/lib/required-precautions.server.ts");

const caseState = (text) => types.normalizeCaseStateInput({ chiefComplaint: "头晕", symptoms: { 现病史: text } });
const current = (text) => polarity.affirmedCurrentMedicationText(text) || "";
const names = (text) => polarity.recordedMedicationMentions(text).names;
const medicationMissing = (text) => (safety.evaluateSafetyGate(caseState(text)).missingItems || []).filter((item) => /当前用药/u.test(item));
const antithrombotic = (text) => safety.currentAntithromboticTherapyRecorded(caseState(text));

let count = 0;
const check = (label, fn) => { fn(); count += 1; };

// 1 没有给药动词、只有药名加在用线索
for (const [text, drug] of [
  ["糖尿病5年，二甲双胍治疗，eGFR 25。", "二甲双胍"],
  ["房颤，予利伐沙班抗凝。", "利伐沙班"],
  ["房颤，利伐沙班抗凝。", "利伐沙班"],
  ["高血压病，氨氯地平控制血压可。", "氨氯地平"],
  ["平素阿司匹林、他汀维持。", "阿司匹林"],
  ["冠心病，阿司匹林抗血小板治疗中。", "阿司匹林"],
  ["甲减，左甲状腺素替代治疗。", "左甲状腺素"],
  ["高血压病史3年。缬沙坦80mg每天。", "缬沙坦"],
  ["长期阿托伐他汀。", "阿托伐他汀"],
  ["2型糖尿病，胰岛素治疗，夜尿多。", "胰岛素"],
  ["予拜新同1# QD。", "拜新同"],
  ["房颤，利伐沙班、阿司匹林抗栓。", "利伐沙班"],
]) {
  check(`${text} 读到现用`, () => assert.ok(current(text).includes(drug), `${text}: ${current(text)}`));
  check(`${text} 药名可提取`, () => assert.ok(names(text).some((name) => name.includes(drug)), `${text}: ${names(text)}`));
}
// 抗栓与高危边界
for (const text of ["房颤，予利伐沙班抗凝。", "房颤，利伐沙班抗凝。", "平素阿司匹林、他汀维持。"]) {
  check(`${text} 进抗栓边界`, () => assert.equal(antithrombotic(text), true));
}
// 二甲双胍遇 eGFR 很低的禁用提示
check("二甲双胍禁忌提示", () => {
  const items = precautions.requiredPrecautionsForCase(caseState("糖尿病5年，二甲双胍治疗，eGFR 25。"));
  assert.ok(items.some((item) => item.kind === "drug_condition_caution" && item.drug.includes("二甲双胍")), JSON.stringify(items));
});
// 西药通用名表（服务端补充，页面包小表里没有）
check("服务端通用名表认药", () => {
  const items = precautions.requiredPrecautionsForCase(caseState("高血压病，阿利沙坦酯控制血压可。"));
  assert.ok(items.some((item) => item.kind === "current_medications" && item.names.some((name) => name.includes("阿利沙坦"))), JSON.stringify(items));
});

// 2 不算现用
for (const text of [
  "既往未服用降压药。",
  "吃滋补类中药会上火、嘴唇起皮。",
  "曾于外院静脉输液治疗4天。",
  "1粒止痛药已吃完。",
  "建议加用阿司匹林抗血小板。",
  "拟予利伐沙班抗凝。",
  "家属服阿司匹林维持。",
  "阿司匹林过敏。",
  "过敏史：阿司匹林、青霉素。",
  "停用阿司匹林。",
  "目前服用阿司匹林100mg每日一次，现已停止。",
  "长期服华法林3mg每日一次，后停用，现未服。",
  "否认阿司匹林、华法林服用史。",
  "是否利伐沙班抗凝治疗不详。",
  "2023年服用华法林3mg每日一次。",
  "曾服阿司匹林治疗。",
  "急诊时予硝酸甘油泵后症状缓解。",
  "胰岛素抵抗治疗中。",
  "空腹胰岛素12.5mU/L。",
  "既往有高血压。",
  "地高辛浓度测定。",
]) {
  check(`${text} 不进抗栓边界`, () => assert.equal(antithrombotic(text), false, `${text}: ${current(text)}`));
  check(`${text} 不读成缺药名剂量`, () => assert.deepEqual(medicationMissing(text).filter((item) => /缺少/u.test(item)), [], `${text} ${JSON.stringify(medicationMissing(text))}`));
  check(`${text} 不提取药名`, () => assert.deepEqual(polarity.bareCurrentMedicationUses(text), [], JSON.stringify(polarity.bareCurrentMedicationUses(text))));
}
check("讲体质与吃完不进在用药文本", () => {
  assert.equal(current("吃滋补类中药会上火、嘴唇起皮。"), "");
  assert.equal(current("1粒止痛药已吃完。"), "");
});
check("吃完饭不是药吃完了", () => assert.ok(current("饭前吃完饭后服二甲双胍片。").includes("二甲双胍") && current("吃完饭后华法林治疗。").includes("华法林")));
check("已经吃完饭后服药仍算现用", () => assert.ok(current("已经吃完饭后服二甲双胍片。").includes("二甲双胍")));
// 只靠裸读自身那道判据挡住的写法（别的判据碰不到）。
for (const text of [
  "房颤，本次建议予利伐沙班抗凝。",
  "房颤，暂未予利伐沙班抗凝。",
  "母亲长期阿托伐他汀。",
  "长期阿司匹林过敏。",
  "血栓弹力图：阿司匹林。",
  "长期胰岛素抵抗。",
  "目前胰岛素12.5mU/L。",
]) {
  check(`${text} 裸读不认`, () => assert.deepEqual(polarity.bareCurrentMedicationUses(text), [], `${text} ${JSON.stringify(polarity.bareCurrentMedicationUses(text))}`));
}
check("服务端补充药名后的派生词也不认", () => assert.deepEqual(polarity.bareCurrentMedicationUses("长期阿利沙坦酯抵抗。", ["阿利沙坦酯"]), []));
check("从未忘记服药仍算现用", () => assert.ok(medicationMissing("从未忘记服用阿司匹林。").some((item) => /缺少/u.test(item))));
check("前者停用只停前一味", () => {
  const value = current("目前服用阿司匹林和氯吡格雷。前者已停用。");
  assert.ok(value.includes("氯吡格雷"));
  assert.ok(!polarity.bareCurrentMedicationUses("目前服用阿司匹林和氯吡格雷。前者已停用。").some((use) => use.name === "阿司匹林"));
});

// 3 缺项只在读到肯定的现用药时出
for (const text of ["正在服用一段时间的中药。", "自行吃过药，名字不清。"]) {
  check(`${text} 照出缺药名`, () => assert.ok(medicationMissing(text).some((item) => /缺少药名/u.test(item)), JSON.stringify(medicationMissing(text))));
}
check("读到药名只缺剂量频次", () => assert.ok(medicationMissing("房颤，利伐沙班抗凝。").includes("已提及当前用药但缺少剂量/频次")));
check("剂量频次齐全不说缺", () => assert.ok(!medicationMissing("予氨氯地平5mg qd控制血压。").some((item) => /缺少/u.test(item))));
check("另一处还没写清的用药仍说缺", () => assert.ok(medicationMissing("予氨氯地平5mg qd控制血压，另服中药。").some((item) => /缺少/u.test(item))));

console.log(`test-r1114-meds: ${count} checks passed`);
