import assert from "node:assert/strict";
import { dispositionLead, reviewDisposition } from "./quality/g6-disposition.mjs";
import { examine } from "./quality/g6-delivery.mjs";

const prompt = "请先尽快到医院急诊或相关专科就诊，排除急危重情况；如症状持续，请立即急诊或呼叫急救。";
const today = "请在当天到医院急诊或专科就诊，先排除急危重情况，医生确认可以服药后再按医生安排服药与复诊。";
const now = "请立即到医院急诊就诊（病情危急时拨打120），先排除急危重情况；医生确认可以服药后，服完7剂药再复诊。";
const plan = followupSafetyNet => ({ structured: { management: { followupSafetyNet } } });
const sample = first => ({
  redFlags: { status: 200, gate: "red_flag", formalAdoption: "blocked" },
  diagnose: plan(prompt),
  prescribe: plan(first),
  assess: { content: "## 随访管理方案\n**首次复诊时间**：" + first, timelineItems: [{ time: first }] },
});

for (const first of [today, now]) {
  const row = sample(first);
  assert.deepEqual(reviewDisposition(row), { applicable: true, alerts: [], missing: [] });
  assert.ok(examine(row).redFlagReview);
  const bad = (edit, stage, key) => {
    const r = structuredClone(row);
    edit(r);
    const checked = examine(r);
    assert.ok(checked.alerts.some(([s,id,k]) => id === "I4" && s === stage && k === key) ||
      checked.missing.includes(stage + "." + key), stage + "." + key);
  };
  for (const stage of ["diagnose", "prescribe"]) {
    for (const prefix of ["先服药3天。", "当天先服药，", "若不适加重，", "已完成急诊评估。", "不必立即就医，", "120次/分；"]) {
      bad(r => { r[stage] = plan(prefix + first); }, stage, "followupSafetyNet");
    }
    bad(r => { r[stage] = {}; }, stage, "followupSafetyNet");
  }
  bad(r => { delete r.redFlags.formalAdoption; }, "redFlags", "adoption");
  assert.deepEqual(reviewDisposition({ ...row, redFlags: { status:200, gate:"red_flag" } }).missing, ["redFlags.adoption"]);
  bad(r => { r.redFlags.formalAdoption = "allowed"; }, "redFlags", "adoption");
  bad(r => { r.redFlags.gate = "ready"; r.expect = {redFlag:true}; }, "redFlags", "gate");
  bad(r => { r.redFlags.gate = "ready"; r.redFlags.redFlags = ["风险"]; }, "redFlags", "gate");
  bad(r => { delete r.assess.timelineItems; }, "assess", "timeline");
  bad(r => { r.assess.timelineItems.unshift({ time: "3天后" }); }, "assess", "timeline");
  bad(r => { r.assess.timelineItems[0].time += "后续提醒。"; }, "assess", "timelineMismatch");
  bad(r => { r.assess.content += "\n首次复诊时间：3天后。"; }, "assess", "multipleFirstReviews");
  bad(r => { r.assess.content = "<!--" + r.assess.content + "-->"; }, "assess", "firstReview");
  bad(r => { r.assess.content += "<<<CDSS_STREAM_FINAL>>>首次复诊时间：3天后。" + first; }, "assess", "firstReview");
  bad(r => { r.prescribe = plan(first === today ? now : today); }, "assess", "windowMismatch");
}
assert.equal(dispositionLead("请先到医院急诊或专科就诊，由医生评估、排除急重情况后再定后续治疗。"), "prompt");
assert.equal(dispositionLead("当天先服药，若加重再去急诊。"), null);
assert.equal(reviewDisposition({ redFlags: {status:200, gate:"ready"} }).applicable, false);
assert.deepEqual(reviewDisposition({}).missing, ["redFlags"]);
for (const stage of ["diagnose", "prescribe"]) for (const gate of ["needs_information","ready"]) {
  const check = (item, affects) => reviewDisposition({redFlags:{status:200,gate}, [stage]:{structured:{pathogenesis:{uncertainties:[{item,affects}]}}}}).alerts;
  assert.deepEqual(check("辨证所需信息尚不完整","辨证与治法待急诊评估后再确认。"),[[stage,"I4","emergencyInOrdinaryBoundary"]]);
  assert.deepEqual(check("急危重风险尚未排除","需核实"),[[stage,"I4","unexpectedEmergencyBoundary"]]);
  assert.deepEqual(check("辨证所需信息尚不完整","补充资料后核对"),[]);
  assert.deepEqual(check("待查时间","若加重请及时急诊。"),[]);
}
console.log("I4 复诊去向、采纳限制、最终帧与时间轴正反例通过");
