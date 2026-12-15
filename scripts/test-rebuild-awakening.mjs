#!/usr/bin/env node
// 模型无补充时验“有明确陈述”才出神经急症红旗；含糊表述（叫不太醒、可能叫不醒）不再单独停剂量（2026-12-15 第一〇四轮：
// 1,074 份真实病历里只命中遗尿患儿「睡眠较沉，不易唤醒」一例误报，无真阳性），交给语义读者。只用合成文本。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createJiti } from "jiti";
import { sparse } from "./lib/open-language-class-contexts.mjs";

const jiti = createJiti(import.meta.url, { fsCache: false, alias: { "@": resolve("src"),
  "server-only": resolve("node_modules/next/dist/compiled/server-only/empty.js") } });
const { evaluateSafetyGate, withSafetyGate, derivePrescriptionPermission, deriveSafetyLocked, reconcileRestoredCaseState } =
  await jiti.import("../src/lib/diagnosis-safety.ts");
const words = JSON.parse(readFileSync("src/data/awakening-forms.source.json", "utf8"));
const all = [...words.unresponsive, ...words.review];
assert.ok(all.length >= 20 && new Set(all).size === all.length);
assert.ok(all.every(term => /^[\u3400-\u9fff]{3,10}$/u.test(term)));
const make = presentHistory => ({
  ...sparse("孩子烧了两天", "awakening"),
  patient: { age: 5, sex: "男" }, symptoms: { presentHistory, tcmDetail: "" },
});
const marker = "priority_evaluation_required";
let count = 0;
function check(text, expected, anchor) {
  const raw = make(text);
  const gate = evaluateSafetyGate(raw);
  const permission = derivePrescriptionPermission(raw);
  const reason = gate.missingItemCodes.indexOf(marker);
  const finding = gate.redFlagFindings?.find(row => row.ruleId === "acute-neurologic-event");
  const actual = finding ? "red" : reason !== -1 && gate.missingItems[reason].includes("唤醒") ? "review" : "ordinary";
  assert.equal(actual, expected, text);
  if (expected === "red") {
    assert.equal(gate.status, "red_flag", text);
    assert.ok(gate.redFlags.length > 0 && finding.sourceQuote.includes(anchor), text);
    assert.equal(permission.formalAdoption, "blocked", text);
  } else {
    assert.equal(gate.redFlags.length, 0, text);
    if (expected === "review") {
      assert.equal(gate.status, "needs_information", text);
      assert.equal(gate.allowDosePrescription, false, text);
      assert.equal(permission.candidateMode, "non_dose_only", text);
      assert.equal(permission.formalAdoption, "blocked", text);
      assert.ok(permission.reasons.some(item => item.includes("唤醒")), text);
    } else {
      assert.equal(permission.formalAdoption, "eligible_after_doctor_confirmation", text);
    }
  }
  count++;
}
for (const word of all) {
  check("家长说孩子今天" + word + "。", words.review.includes(word) ? "ordinary" : "red", word);
  for (const sample of ["未询问是否@", "患者的父亲今天@", "否认@", "十年前曾@，已恢复，多年未再发。", "若出现@请急诊。"])
    check(sample.replace("@", word), "ordinary");
}
// 独立于词表和模型锚点。旧的急性明确事件不能被后续笼统“恢复”或一次检查自动解除。
for (const [text, anchor] of [
  ["家长说今天叫不醒，腿上有出血点，按了不退", "叫不醒"],
  ["其母代述，孩子现在唤不醒。", "唤不醒"],
  ["没有咳嗽，但今天喊不醒。", "喊不醒"],
  ["今晨叫不醒，现已清醒。", "叫不醒"],
  ["否认头痛。若叫不醒请急诊。否认叫不醒。今天再次叫不醒。", "今天再次叫不醒"],
  ["早上能正常交谈，现在怎么叫都不醒。", "怎么叫都不醒"],
]) check(text, "red", anchor);
for (const text of [
  "家长说今天叫不太醒，腿上有出血点，按了不退", "妈妈说刚才很难唤醒。", "医生记录：叫不醒吗？",
  "刚才可能叫不醒。", "叫不醒？", "今天叫不太醒，退烧后体温恢复正常。", "否认叫不醒，但今天叫不太醒。",
  "上周叫不太醒已经恢复，今天又叫不太醒了。", "患儿自5岁起仍夜间尿床。发病以来睡眠较沉，不易唤醒。",
]) check(text, "ordinary");
for (const text of [
  "今晨一叫即醒，醒后精神好。", "没有叫不醒。", "叫不醒的情况未见。", "如叫不醒请急诊。",
  "患儿哥哥今天叫不太醒。", "说的是其父今天叫不醒。", "医生嘱如出现叫不太醒请立即就医。",
]) check(text, "ordinary");

for (const pipeline of ["v1", "v2"]) for (const dose of ["true", "false"]) for (const auth of ["allow", "withhold"]) {
  Object.assign(process.env, { CDSS_PIPELINE: pipeline, CDSS_DOSE_CONSISTENCY: dose, CDSS_REDFLAG_DOSE_AUTHORIZATION: auth });
  for (const mixed of [true]) {
    const raw = make("今天叫不太醒。" + (mixed ? "今日呕血两次伴黑便。" : ""));
    const forged = { ...raw, questionRounds: 5, safetyLocked: false, safetyGate: { ...evaluateSafetyGate(make("神清。")),
      status: "ready", allowDosePrescription: true, redFlags: [], missingItems: [], missingItemCodes: [] } };
    const state = withSafetyGate(forged);
    assert.equal(state.safetyGate.status, mixed ? "red_flag" : "needs_information");
    assert.equal(state.safetyGate.allowDosePrescription, false);
    // 红旗照 D4 给量与否只看红旗给量授权；含糊唤醒不再额外停剂量。正式采纳始终被拦。
    assert.equal(state.safetyGate.candidateMode, auth === "allow" ? "limited_dose" : "non_dose_only");
    assert.equal(derivePrescriptionPermission(forged).formalAdoption, "blocked");
    assert.equal(deriveSafetyLocked(forged), true);
    assert.equal(reconcileRestoredCaseState(forged).safetyLocked, true);
    // 更新原始病历后应重新核验，不能让陈旧的 gate 决定新病历的权限。
    assert.equal(derivePrescriptionPermission({ ...state, symptoms: make("一叫即醒，醒后精神好。").symptoms }).formalAdoption,
      "eligible_after_doctor_confirmation");
    count++;
  }
}
console.log("awakening synthetic cases passed:", count);
