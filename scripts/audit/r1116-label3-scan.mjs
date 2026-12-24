#!/usr/bin/env node
/**
 * 第一一六轮 L3：说明书喂核对规则（CDSS_EVIDENCE_INSTRUCTION_QUERY=check）的触发面，离线、确定性，不调模型、不发请求。
 * 同一份病例各跑一遍：缺省（现行读法）与 check，比在用药名单与各规则触发次数。
 * 材料：仓库里的公开医案（带治法与处方）、公开评测医案、合成病例夹具，以及测试脚本里的合成病历句。
 * 用法：node scripts/audit/r1116-label3-scan.mjs [差异明细.json]。标准输出只有药名、规则名与计数；明细文件带前后各十几个字，只写到给定路径。
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { alias: { "@": `${process.cwd()}/src`, "server-only": "/dev/null" } });
const { requiredPrecautionsForCase } = await jiti.import("../../src/lib/required-precautions.server.ts");
const { inUseMedicineReading, localMedicineLabel, medicineChemicalIngredients, patientRecordText } = await jiti.import("../../src/lib/in-use-medicines.server.ts");
const { herbsAgainstTonicWarning, labelConcurrentTonicWarning, patentMedicineBaseName } = await jiti.import("../../src/lib/local-patent-medicine-candidates.ts");
const { medicineLabelConflictsWithCase } = await jiti.import("../../src/lib/medicine-candidate-exclusion.ts");
const { clinicalGroundingText } = await jiti.import("../../src/lib/diagnosis-safety.ts");

const cases = [];
const add = (set, item) => cases.push({ set, method: item.method || "", herbs: item.herbs || [], state: {
  id: `${set}-${cases.length}`, phase: "diagnose", patient: { sex: item.sex || "女", age: item.age ?? 50 }, chiefComplaint: item.chief || "不适",
  symptoms: { presentHistory: item.present || "" }, conversation: [], pastHistory: item.past, medicationHistory: item.medication, allergyHistory: item.allergy,
} });
const json = (file) => JSON.parse(readFileSync(file, "utf8"));
const MEDICATION_WORDS = /服|药|片|胶囊|丸|颗粒|口服液|外用/u;
for (const item of json("src/data/tcm-modern-case-eval-corpus.json").cases) {
  const present = item.replayInput || item.fourExams || "";
  if (MEDICATION_WORDS.test(present)) add("公开医案", { sex: item.patientSex, age: Number.parseInt(item.patientAge, 10) || undefined, chief: item.chiefComplaint, present, method: item.treatmentPrinciple, herbs: (item.herbs || []).map((herb) => herb.herb) });
}
for (const file of ["batch3", "batch4-records", "batch4-patent"]) for (const item of json(`artifacts/web-cases-${file}.json`).cases) add("公开评测医案", { sex: item.sex, age: item.age, chief: item.chiefComplaint, present: item.presentHistory });
const { TCM_DIVERSE_100 } = await import("../fixtures/tcm-diverse-100.mjs");
const { REDFLAG_MATRIX_100 } = await import("../fixtures/redflag-matrix-100.mjs");
for (const item of [...TCM_DIVERSE_100, ...REDFLAG_MATRIX_100]) add("合成病例夹具", { sex: item.sex, age: item.age, chief: item.chief, present: item.hist, past: item.past, medication: item.medication, allergy: item.allergy });
const sentences = new Set();
for (const file of readdirSync("scripts").filter((name) => /^test-.*\.mjs$/u.test(name) && !/formula|lineage|identity|r1116-label3/u.test(name))) {
  for (const match of readFileSync(`scripts/${file}`, "utf8").matchAll(/"([^"\\\n]{6,400})"/gu)) {
    if (/[\u4e00-\u9fff]{4}/u.test(match[1]) && /服|外用|涂|吸入|予/u.test(match[1]) && !/[`$]|=>|不得|必须|应当|提示词|说明书|断言|模型|注意事项|本方|对照|\d\.\d/u.test(match[1])) sentences.add(match[1]);
  }
}
for (const present of [...sentences].sort()) add("测试里的病历句", { present });

const readNames = (items) => [...new Set(items.flatMap((item) => item.kind === "self_medication" ? [item.name] : item.kind === "current_medications" ? item.names : item.kind === "drug_condition_caution" ? [item.drug] : []))];
const run = (mode, entry) => {
  if (mode) process.env.CDSS_EVIDENCE_INSTRUCTION_QUERY = mode; else delete process.env.CDSS_EVIDENCE_INSTRUCTION_QUERY;
  return requiredPrecautionsForCase(entry.state, { overview: {}, therapy: { overallMethod: entry.method } });
};
const same = (left, right) => left.includes(right) || right.includes(left) || patentMedicineBaseName(left) === patentMedicineBaseName(right);
const totals = {}; const differences = [];
for (const entry of cases) {
  const row = totals[entry.set] ??= { 病例: 0, "现行读到在用药": 0, "check 读到在用药": 0, "查到本机说明书": 0, "说明书查到的药": 0, "check 少列的药": 0, "check 多列的药": 0, "自服药组成（现行有）": 0, "自服药组成（check 有）": 0, "带化学药成份的在用药": 0, "在用药说明书写明不宜同服滋补（不论治法）": 0, "不宜同服滋补：说明书写明且治法补益": 0, "不宜同服滋补：方中确有补益药": 0, "在用药说明书与本例相抵（未接）": 0 };
  row.病例 += 1;
  const before = run(undefined, entry), after = run("check", entry);
  const oldNames = readNames(before), newNames = readNames(after), text = patientRecordText(entry.state);
  row["现行读到在用药"] += oldNames.length > 0 ? 1 : 0;
  row["check 读到在用药"] += newNames.length > 0 ? 1 : 0;
  const labels = newNames.map((name) => localMedicineLabel(name, entry.state.patient.age)).filter(Boolean);
  row["查到本机说明书"] += labels.length > 0 ? 1 : 0;
  row["说明书查到的药"] += labels.length;
  row["自服药组成（现行有）"] += before.filter((item) => item.kind === "self_medication" && item.composition.length > 0).length;
  row["自服药组成（check 有）"] += after.filter((item) => item.kind === "self_medication" && item.composition.length > 0).length;
  row["带化学药成份的在用药"] += newNames.filter((name) => medicineChemicalIngredients(name).length > 0).length;
  const tonic = after.filter((item) => item.kind === "in_use_label_tonic");
  row["在用药说明书写明不宜同服滋补（不论治法）"] += labels.filter((label) => labelConcurrentTonicWarning(label.entry)).length;
  row["不宜同服滋补：说明书写明且治法补益"] += tonic.length;
  row["不宜同服滋补：方中确有补益药"] += tonic.filter((item) => herbsAgainstTonicWarning(entry.herbs, item.warmOnly).length > 0).length;
  row["在用药说明书与本例相抵（未接）"] += labels.filter((label) => medicineLabelConflictsWithCase({ ...label.entry, usage: "" }, clinicalGroundingText(entry.state))).length;
  const removed = oldNames.filter((name) => !newNames.some((other) => same(other, name))), added = newNames.filter((name) => !oldNames.some((other) => same(other, name)));
  row["check 少列的药"] += removed.length; row["check 多列的药"] += added.length;
  const context = (name) => { const index = text.indexOf(name); return text.slice(Math.max(0, index - 16), index + name.length + 12); };
  const reading = inUseMedicineReading(entry.state);
  for (const name of removed) differences.push({ set: entry.set, 变化: "不再列为在用", 药名: name, 判据: reading.notPatients(name) ? "家属在用或只是建议用" : "其他", 前后文: context(name) });
  for (const name of added) differences.push({ set: entry.set, 变化: "新列为在用", 药名: name, 判据: "在用药读法", 前后文: context(name) });
}
delete process.env.CDSS_EVIDENCE_INSTRUCTION_QUERY;
console.log(JSON.stringify(totals, null, 1));
for (const item of differences) console.log(`${item.set}｜${item.变化}｜${item.药名}｜${item.判据}`);
if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(differences, null, 1));
