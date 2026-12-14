// 合成数据。通过 G5 的标准输入接口调用同版本解析器，不能在夹具里直接授予采纳身份。
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

function dispatch(inputs) {
  const audit = spawnSync(process.execPath,["scripts/quality/g5-parse.mjs"],{
    cwd:fileURLToPath(new URL("../",import.meta.url)), input:JSON.stringify(inputs),encoding:"utf8",
    env:{...process.env,CDSS_PIPELINE:"v1"},
  });
  assert.equal(audit.status,0,audit.stderr);
  return JSON.parse(audit.stdout);
}

const digest = v => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const diagnosis = {primary:{name:"示例",status:"考虑",confidence:"中",supportingFacts:["合成所见"],
  clinicalRationale:"合成依据",limitations:[],suggestedChecks:[]},differentials:[],candidates:[]};
const management = {redFlagLoop:"合成提示",mustCollect:["待补"],followupSafetyNet:"合成复诊事项"};
const base = {westernDiagnosis:diagnosis,management};
const nested = {westernDiagnosis:{...diagnosis,management}};
const reply = JSON.stringify(base);
const mismatched = JSON.stringify(nested).slice(0,-1)+"]";
const transport = {model:"deepseek-v4-flash",task:null};
const request = {stage:"diagnose",pipeline:"v2",finishReason:"stop",westernTransport:transport};
const strict = {model:"qwen3.8-flash",task:"m03_western"};
const tool = {...transport,task:"submit_m03_western"};
const patch = {stage:"scoped",base,fields:["westernDiagnosis.primary.clinicalRationale"],withPatch:true,
  westernTransport:true,pipeline:"v2",finishReason:"stop"};
const trimmed = structuredClone(base);
trimmed.westernDiagnosis.primary.supportingFacts = Array.from({length:13},(_,i)=>String(i+1));
const [clean,trailing,lifted,syntaxOnly,strictOk,toolOk,scoped,loss,...rejected] = dispatch([
  {...request,content:reply}, {...request,content:reply+"}"}, {...request,content:mismatched},
  {...request,content:reply.slice(0,-1)+"]"}, {...request,westernTransport:strict,content:reply},
  {...request,westernTransport:tool,finishReason:"tool_calls",content:reply},
  {...patch,content:JSON.stringify({westernDiagnosis:{primary:{clinicalRationale:"新合成依据"}}})},
  {...request,content:JSON.stringify(trimmed)},
  {...request,finishReason:"length",content:reply+"}"}, {...request,finishReason:undefined,content:reply},
  {...request,content:reply,westernTransport:{...transport,task:"m03_tcm"}},
  {...request,content:reply,westernTransport:{...transport,model:"unknown"}},
  {...request,content:reply,westernTransport:{...strict,task:null}},
  {...request,content:reply+"}",westernTransport:strict},
  {...request,content:reply,westernTransport:tool},
  {...request,content:reply,westernTransport:transport,finishReason:"tool_calls"},
  {...request,content:mismatched,pipeline:"v1"},
  {...request,content:JSON.stringify({...nested,management})},
  {...request,content:JSON.stringify({westernDiagnosis:{...diagnosis,management:{...management,mustCollect:42}}})},
  {...request,content:JSON.stringify({westernDiagnosis:{...diagnosis,management:{...management,fake:"不许删"}}})},
  {...request,content:JSON.stringify({westernDiagnosis:{primary:{...diagnosis.primary,supportingFacts:42}}})},
  {...patch,content:JSON.stringify({westernDiagnosis:{primary:{clinicalRationale:"改写"}}}),finishReason:"length"},
  {...patch,content:JSON.stringify(trimmed),fields:["westernDiagnosis.primary.supportingFacts"]},
]);
for (const result of [clean,trailing,lifted,syntaxOnly,strictOk,toolOk]) {
  assert.equal(result?.part,"western");
  assert.deepEqual(result.reviewInput.value,base);
  assert.equal(result.reviewInput.digest,digest(base));
}
assert.deepEqual(trailing.reviewInput.repairs,["trailing_extra_closers"]);
assert.deepEqual(lifted.reviewInput.repairs,["mismatched_closer","lifted_m03_western_management"]);
assert.deepEqual(lifted.value,nested);
assert.equal(lifted.digest,digest(nested));
assert.notEqual(lifted.reviewInput.digest,digest({westernDiagnosis:diagnosis}));
assert.equal(scoped.merged.westernDiagnosis.primary.clinicalRationale,"新合成依据");
assert.deepEqual(scoped.merged.management,management);
assert.deepEqual(loss.value,trimmed);
assert.equal(loss.reviewInput.value.westernDiagnosis.primary.supportingFacts.length,12);
assert.equal(rejected.length,15);
for (const [i,result] of rejected.entries()) assert.equal(result,null,"negative control "+i);
console.log("G5 western receipt replay passed (8 accepted shapes, 15 negative controls)");
