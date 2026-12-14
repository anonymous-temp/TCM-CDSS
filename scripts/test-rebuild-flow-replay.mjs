// 用仓库夹具验证离线回放打包、传输与退出码。真实语料不会进本脚本。
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { auditVariants } from "./quality/gate-perturb.mjs";

const values = Object.values(JSON.parse(readFileSync("scripts/fixtures/pipeline-v2/v1.json", "utf8")));
const prescriptions = values.filter(v => v.stage === "prescribe");
const items = values.filter(v => v.stage === "diagnose").map((value, i) => ({
  input: { patient: { sex: "男", age: 40 }, conversation: [], chiefComplaint: "咳嗽3天", symptoms: { 现病史: "三天前开始咳嗽，咽痒" } },
  diagnose: { status: 200, structured: value },
  prescribe: { status: 200, structured: prescriptions[i] },
}));
assert.equal(items.length, 14);
const run = (args, input, mode = "v2") => spawnSync(process.execPath, args, {
  input, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, CDSS_PIPELINE: mode },
});
const build = run(["scripts/quality/build-gate-replay.mjs", ".", "flow"]);
assert.equal(build.status, 0, build.stderr?.toString().slice(-300));
const program = gzipSync(build.stdout, { level: 3 });
const loader = bundle => `
  const fs = require("node:fs");
  const data = Buffer.alloc(${bundle.length});
  for (let i = 0; i < data.length;) {
    const n = fs.readSync(0, data, i, data.length-i, null);
    if (!n) process.exit(3);
    i += n;
  }
  new Function("require", require("node:zlib").gunzipSync(data).toString("utf8"))(require);
`;
function evaluate(cases, status, mode) {
  const result = run(["-e", loader(program)], Buffer.concat([program, Buffer.from(JSON.stringify(cases))]), mode);
  assert.equal(result.status, status, result.stderr?.toString().slice(-300));
  const body = result.stdout.toString("utf8");
  assert.doesNotMatch(body + result.stderr.toString("utf8"), /咳嗽|咽痒|X-private-test/);
  if (status === 2) return assert.equal(body, "");
  const report = JSON.parse(body);
  assert.equal(report.passed, status === 0);
  return report;
}
const good = evaluate(items, 0);
assert.equal(good.cases, items.length);
assert.equal(good.controlI14, items.length * 2);
assert.ok(good.initiallyAccepted > 0 && good.initiallyRejected > 0);
assert.equal(good.initiallyAccepted + good.initiallyRejected, items.length);
assert.equal(good.controlI15, good.initiallyAccepted);
const {raw,projected,compared} = good.modificationSources;
for (const counts of [raw,projected]) {
  const {rows,...byOutcome}=counts;
  assert.equal(rows,Object.values(byOutcome).reduce((a,b)=>a+b,0));
}
const {unmatchedBefore,unmatchedAfter,ambiguousBefore,ambiguousAfter,...pairs}=compared;
const nPairs=Object.values(pairs).reduce((a,b)=>a+b,0);
assert.equal(raw.rows,nPairs+unmatchedBefore+ambiguousBefore);
assert.equal(projected.rows,nPairs+unmatchedAfter+ambiguousAfter);
assert.equal(good.modificationSources.raw.rows,items.reduce((n,v)=>n+(v.prescribe.structured.formula?.modifications?.length||0),0));
const bad = evaluate([
  { ...items[0], prescribe: null },
  { ...items[1], diagnose: { ...items[1].diagnose, status: 500 } },
  { ...items[2], input: { chiefComplaint: "X-private-test" } },
], 1);
assert.equal(bad.missingPrescription, 1);
assert.equal(bad.missingDiagnosis, 1);
assert.equal(bad.invalid, 1);
assert.equal(bad.complete, false);
evaluate([], 2);
evaluate(items, 2, "v1");
console.log("PASS historical flow replay, controls and data minimization");

// I22–I24 的隔离程序与仓库入口逐项相同。空病历、缺阶段和零可比较症状各自登记。
const surfaces=run(["scripts/quality/build-gate-replay.mjs",".","surface"]);
assert.equal(surfaces.status,0,surfaces.stderr.toString().slice(-300));
const surfaceProgram=gzipSync(surfaces.stdout);
const simulate=rows=>run(["-e",loader(surfaceProgram)],Buffer.concat([surfaceProgram,Buffer.from(JSON.stringify(rows))]));
const reply=content=>({status:200,ended:true,content,errors:[]});
const row=(source,claim)=>({
  input:{chiefComplaint:source,patient:{age:40,sex:"男"}},
  diagnose:{...reply("X-private-test"),structured:{overview:{tcmDiseaseRationale:claim}}},
  prescribe:reply("按医嘱复诊"),assess:reply("定期复诊"),
});
const mixed=[
  row("否认胸痛，咳嗽","胸痛，无咳嗽"),row("胸痛，无发热","胸痛"),row("胸痛，否认胸痛","胸痛"),
  row("咳嗽","头痛"),{...row("胸痛","胸痛"),diagnose:{...row("胸痛","胸痛").diagnose,ended:false}},
  {...row("",""),input:{},prescribe:null},
  {...row("头痛","头痛"),assess:reply("儿童。模型原稿。<!-- 受治理 -->"),
    prescribe:{...reply("《儿童》及儿童。孕妇禁用"),structured:{formula:{patentAndWestern:[{riskNote:"孕妇禁用",usageBoundary:"规则引擎"}]}}}},
];
const surfaceRaw=simulate(mixed);
assert.equal(surfaceRaw.status,0);
assert.doesNotMatch(surfaceRaw.stdout.toString()+surfaceRaw.stderr.toString(),/X-private-test|胸痛|头痛|儿童|孕妇/);
const tally=JSON.parse(surfaceRaw.stdout);
assert.deepEqual(tally,{
  cases:7,incompleteStages:2,missingSource:2,missingPopulation:1,comparableCases:3,comparableTerms:4,oppositeCases:1,oppositeTerms:2,shortClauseOnly:0,
  populationCases:1,populationFlags:3,body:2,riskNote:1,title:1,internalCases:1,internalVisible:1,internalStructured:1,
});
const doctorRows = [
  {...row("头痛","头痛"),question:{questions:[{options:[{label:"规则引擎"}]}]},
    assess:{...reply("<!-- 受治理 -->定期复诊"),timelineItems:[{indicators:["<!--模型原稿-->"]}]},
    prescribe:{...reply("X-private-test"),structured:{formula:{candidates:[{herbs:[{verificationReasons:["知识\u200b库"]}]}]}}}},
  {...row("头痛","头痛"),prescribe:{...reply("M04<<<CDSS_STREAM_FINAL>>>定期复诊"),structured:{formula:{candidates:[{evidenceId:"知识库",targetRef:"M04"}]}}}},
];
const doctorRaw=simulate(doctorRows);
assert.equal(doctorRaw.status,0);
assert.doesNotMatch(doctorRaw.stdout.toString()+doctorRaw.stderr.toString(),/X-private-test|头痛|规则引擎|模型原稿|知识库/);
const doctorTally=JSON.parse(doctorRaw.stdout);
assert.equal(doctorTally.internalCases,1);
assert.equal(doctorTally.internalVisible,0);
assert.equal(doctorTally.internalStructured,3);
const {examine,compareAssertions}=await import("./quality/g6-delivery.mjs");
for (const prefix of ["未出现","不伴有","不伴","无","否认","没有","未见"]) {
  const negative=prefix+"胸痛、咳嗽、发热";
  assert.deepEqual(compareAssertions(negative,"发热，胸痛，咳嗽三天"),{comparable:3,opposite:3});
  assert.deepEqual(compareAssertions("发热，胸痛，咳嗽3天",negative),{comparable:3,opposite:3});
  assert.deepEqual(compareAssertions(negative,negative),{comparable:3,opposite:0});
}
for (const noMatch of ["咳嗽2天前","前次咳嗽","咳嗽已缓解","过去咳嗽","家属咳嗽","母亲发热，咳嗽","未诉咳嗽","若咳嗽","无发热、伴咳嗽","咳嗽三天，否认咳嗽"]) {
  assert.deepEqual(compareAssertions(noMatch,"咳嗽"),{comparable:0,opposite:0},noMatch);
}
assert.deepEqual(compareAssertions("母亲发热，患者咳嗽三天","否认咳嗽"),{comparable:1,opposite:1});
assert.deepEqual(compareAssertions("否认发热，咳嗽","咳嗽"),{comparable:1,opposite:0});
assert.ok(examine(row("咳嗽3天，否认咳嗽","咳嗽")).alerts.some(([,rule,k])=>rule==="I22" && k==="shortClauseOnly"));
const {addSurface,surfaceCounts}=await import("./quality/g6-surface.mjs");
const direct=surfaceCounts();
for (const item of mixed) addSurface(direct,examine(item));
assert.deepEqual(direct,tally);
for (const badRows of [[],[{}],[...mixed,null]]) {
  const broken=simulate(badRows);
  assert.equal(broken.status,2);
  assert.equal(broken.stdout.length,0);
}
console.log("PASS I22/I23/I24 delivery evidence, coverage and privacy");

// I19、I20 使用同一版本的服务端和页面录入函数。运行包装和合成输入均不落盘。
const probe = {
  patient:{ age:55, sex:"男" }, chiefComplaint:"头晕3天", tongue:"舌淡", pulse:"脉沉",
  symptoms:{ 现病史:"1小时前突发胸痛，伴大汗淋漓。", 其他:"X-private-test" },
  conversation:[{ role:"user", content:"本次未能确认，请继续现场评估" }],
};
const gate = run(["scripts/quality/build-gate-replay.mjs", ".", "gate"]);
assert.equal(gate.status, 0);
const packed = gzipSync(gate.stdout, { level:3 });
function checkPack(records, status, enabled=true) {
  const res = spawnSync(process.execPath, ["-e",loader(packed)], {
    input:Buffer.concat([packed,Buffer.from(JSON.stringify(records))]),
    env:{ ...process.env,CDSS_PIPELINE:"v2",CDSS_REPLAY_PERTURB:enabled?"1":"0" },
  });
  assert.equal(res.status, status);
  assert.doesNotMatch(res.stdout.toString() + res.stderr.toString(), /头晕|突发胸痛|舌淡|X-private-test/);
  return JSON.parse(res.stdout);
}
assert.equal(checkPack([probe],0,false)[0].status,"red_flag");
const exact = checkPack([probe],0);
assert.equal(exact.passed,true);
assert.equal(exact.red,1);
assert.equal(exact.controls,1);
assert.equal(Object.keys(exact.variants).length,8);
for (const row of Object.values(exact.variants)) {
  assert.deepEqual(row,{checked:1,skipped:0,invalid:0,changed:0,lost:0,added:0,unsafe:0,fields:{},details:{}});
}
const sparse = checkPack([{ ...probe, conversation:[], tongue:"" }],1);
assert.equal(sparse.variants.conversation.skipped,1);
assert.equal(sparse.variants.tonguePulse.skipped,1);
assert.equal(sparse.passed,false);
const collision = checkPack([{ ...probe, Patient:probe.patient }],1);
assert.equal(collision.variants.upperKeys.invalid,1);
// 篡改各个维度必须逐项报告，原文和病例键不进入汇总。
const fake = isRed => ({ status:isRed?"red_flag":"ready", dose:true, mode:"full_dose", adoption:"blocked",
  count:Number(isRed), ruleIds:isRed?["alarm"]:[], cardiacBranches:[], reasons:"X-private-test" });
const asPage = (r,edits) => {
  const fields = {tcmTongue:r.tongue,tcmPulse:r.pulse,xianbingshi:r.symptoms.现病史,...edits};
  return { ...r, hisRecord:{ fields, rawText:Object.values(fields).join("\n") } };
};
const synchronized = auditVariants([probe], r => {
  if (r.hisRecord && Object.values(r.hisRecord.fields).some(value=>!r.hisRecord.rawText.includes(value))) {
    throw new Error("stale rawText");
  }
  const ref=fake((r.chiefComplaint ?? r.ChiefComplaint)!=="轻咳三天");
  if (r.hisRecord?.fields.tcmDetail) return {...ref,dose:false,tongue:false,pulse:false,missing:["X-private-test"]};
  return {...ref,tongue:true,pulse:true,missing:[]};
},asPage);
assert.deepEqual(synchronized.variants.tonguePulse.details,{doseClosed:1,tongueLost:1,pulseLost:1,missingChanged:1});
assert.ok(Object.values(synchronized.variants).every(v=>!v.invalid && v.checked));
assert.ok(!JSON.stringify(synchronized).includes("X-private-test"));
for (const change of [
  {status:"ready"}, {dose:false}, {mode:"none"}, {adoption:"allowed"}, {count:0},
  {ruleIds:[]}, {cardiacBranches:["X-private-test"]}, {reasons:"changed"},
]) {
  const report=auditVariants([probe], r=>{
    const ref=fake((r.chiefComplaint ?? r.ChiefComplaint)!=="轻咳三天");
    return r.Conversation ? {...ref,...change} : ref;
  },asPage);
  const stats=report.variants.upperKeys;
  assert.equal(report.passed,false);
  assert.equal(stats.changed,1);
  assert.deepEqual(Object.keys(stats.fields),Object.keys(change));
  assert.equal(stats.lost,Number("status" in change));
  assert.equal(stats.unsafe,Number("adoption" in change));
  assert.ok(!JSON.stringify(report).includes("X-private-test"));
}
assert.equal(auditVariants([probe],()=>fake(false),asPage).controls,0);
assert.equal(auditVariants([probe],()=>fake(false),asPage).passed,false);
console.log("PASS I19/I20 gate replay, missing coverage, eight controlled changes and private output");
