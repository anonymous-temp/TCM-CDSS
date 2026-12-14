// Run in a child with a fresh TRACE_DIR. All responses are synthetic and local.
import assert from "node:assert/strict";
import { channel } from "node:diagnostics_channel";
import { createHash } from "node:crypto";
import { compileFunction } from "node:vm";
import { createJiti } from "jiti";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
const dir = process.env.TRACE_DIR;
assert.ok(dir && !existsSync(dir));
const plain = JSON.stringify({choices:[{message:{content:"data: 内容"},finish_reason:"stop"}],usage:{prompt_tokens:6}});
const stream = [
  {choices:[{delta:{content:"甲"}}]},
  {choices:[{delta:{content:"乙"},finish_reason:"length"}]},
  {choices:[],usage:{prompt_tokens:7}},
].map(chunk=>"data: "+JSON.stringify(chunk)+"\n\n").join("") + "data: [DONE]\n";
const stubs = new Map();
let sent = 0;
globalThis.fetch = async (_url, init)=>{
  sent++;
  const body = JSON.parse(init.body);
  if (body.stub) return stubs.get(body.stub)();
  if (body.fail) throw new Error("synthetic");
  return new Response(body.stream ? stream : plain);
};
await import("./audit/capture-model-calls-als.mjs");
const jiti = createJiti(import.meta.url, { alias: {
  "server-only": join(process.cwd(), "node_modules/next/dist/compiled/server-only/empty.js"),
} });
const { recordMedicinePlan, bindVerifiedWestern, rememberPlannerDraft } = await jiti.import("../src/lib/model-adoption.server.ts");
const row = { type:"中成药", name:"合成条目", evidenceId:"LOCAL-INST-123", evidenceFingerprint:"sha256:" + "f".repeat(64),
  relationship:"固定的关系说明。", correspondingProblem:"绝不能写入回执的患者叙述" };
const url = "https://fixture.invalid/chat/completions";
const ctx = {key:"x",run:1,stage:"diagnose",traceRequests:[],requestStartCpu:process.cpuUsage()};
ctx.caseCpuOrigin = ctx.requestStartCpu;
function checkPoint(row, id, startUs, endUs = Infinity) {
  const p = row.caseCpu;
  assert.equal(p.id, id);
  assert.equal(p.requestStartUs, startUs);
  assert.ok([p.requestStartUs,p.dispatchUs,p.receiptUs].every(v=>Number.isSafeInteger(v) && v>=0));
  assert.ok(startUs <= p.dispatchUs && p.dispatchUs <= p.receiptUs && p.receiptUs <= endUs);
  if (row.status === 0 || row.replay) {
    assert.ok(!("headersUs" in p) && !("stageCpuToHeadersUs" in row));
  } else {
    assert.ok(p.dispatchUs <= p.headersUs && p.headersUs <= p.receiptUs);
    assert.equal(p.headersUs, startUs + row.stageCpuToHeadersUs);
  }
}
await globalThis.__cdssTraceAls.run(ctx, async () => {
  const first = fetch(url, {body:"{}"});
  assert.equal(ctx.traceRequests.length, 1);
  assert.equal(await (await first).text(), plain);
  channel("cdss.audit.model-adoption").publish({part:"tcm",digest:"a".repeat(64)});
  assert.equal(ctx.traceRequests.length, 1);
  ctx.stage = "prescribe";
  recordMedicinePlan([]);
  recordMedicinePlan([row]);
  const choice = {genericName:"合成药品", correspondingProblem:row.correspondingProblem};
  const selected = {...row, type:"西药", name:choice.genericName, evidenceId:"EVID-INST-101"};
  rememberPlannerDraft(JSON.stringify({westernMedicines:[choice]}),[choice]);
  bindVerifiedWestern(choice,0,selected);
  const other = {...selected, evidenceId:"EVID-INST-102"};
  bindVerifiedWestern(choice,1,other);
  recordMedicinePlan([other,selected]);
  await fetch(url,{body:JSON.stringify({stream:true})});
  channel("cdss.audit.model-replay").publish({body:"{}",text:plain});
  await assert.rejects(fetch(url,{body:JSON.stringify({fail:true})}),/synthetic/);
  await globalThis.__cdssTraceFlush();
});
const decisions = readdirSync(join(dir,"decisions")).map(f => JSON.parse(readFileSync(join(dir, "decisions", f), "utf8")));
assert.equal(decisions.length, 3);
const plan = decisions.find(d => d.part === "medicine_plan" && !d.source);
const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const fields = [hash([row.type, row.name, row.evidenceId, row.evidenceFingerprint, row.relationship])];
const bound = decisions.find(d=>d.part==="medicine_plan" && d.source);
const choice = {genericName:"合成药品", correspondingProblem:row.correspondingProblem};
const draft = hash({westernMedicines:[choice]});
const binding = hash([draft,0,choice.genericName,choice.correspondingProblem,"西药",choice.genericName,"EVID-INST-101",row.evidenceFingerprint]);
assert.deepEqual(bound.source,[null,{draft,index:0,binding}]);
assert.ok(!JSON.stringify(decisions).includes(choice.correspondingProblem));
assert.ok(Number.isSafeInteger(plan.t));
assert.deepEqual(plan, { key: "x", run:1, stage:"prescribe", t:plan.t, part:"medicine_plan", fields, digest:hash(fields) });
assert.deepEqual(ctx.traceRequests.map(x=>x.stage),["diagnose","prescribe","prescribe","prescribe"]);
assert.deepEqual(ctx.traceRequests.map(x=>x.id+".json").sort(),readdirSync(dir).filter(n=>n.endsWith(".json")).sort());
const calls = ctx.traceRequests.map(({id,stage})=>{
  const row = JSON.parse(readFileSync(join(dir,id+".json"),"utf8"));
  checkPoint(row, id, 0);
  assert.equal(row.stage,stage);
  if (row.replay || row.failed) assert.ok(!("stageCpuToHeadersUs" in row));
  else assert.ok(Number.isSafeInteger(row.stageCpuToHeadersUs) && row.stageCpuToHeadersUs>=0);
  return [row.content,row.finishReason,row.usage?.prompt_tokens,!!row.replay,!!row.failed];
});
assert.deepEqual(calls,[
  ["data: 内容","stop",6,false,false],
  ["甲乙","length",7,false,false],
  ["data: 内容","stop",6,true,false],
  [undefined,undefined,undefined,false,true],
]);

// 用实际截获器和独立的合成响应控制响应头、读流、后代和错误的先后顺序。
const als = globalThis.__cdssTraceAls;
const flush = globalThis.__cdssTraceFlush;
const readCall = ({id}) => JSON.parse(readFileSync(join(dir,id+".json"),"utf8"));
function send(name, stage, stub) {
  stubs.set(name, stub);
  return als.run({...ctx, stage}, () => fetch(url,{body:JSON.stringify({stub:name})}));
}
const timeout = () => assert.rejects(flush({timeoutMs:25}), /trace drain timeout/);
const headers = Promise.withResolvers();
const slow = send("slow", "question", () => headers.promise);
const waiting = ctx.traceRequests.at(-1);
assert.equal(waiting.stage, "question");
const fast = send("fast", "assess", () => new Response(plain));
const finished = ctx.traceRequests.at(-1);
assert.equal(await (await fast).text(), plain);
await timeout();
assert.equal(readCall(finished).stage, "assess");
assert.ok(!existsSync(join(dir, waiting.id+".json")));
headers.reject(new Error("delayed network failure"));
await assert.rejects(slow,/delayed network failure/);
await flush();
assert.equal(readCall(waiting).status, 0);
assert.equal(readCall(waiting).failed, true);
assert.equal(readCall(waiting).stage, "question");
checkPoint(readCall(waiting),waiting.id,0);
checkPoint(readCall(finished),finished.id,0);
assert.ok(readCall(waiting).caseCpu.dispatchUs <= readCall(finished).caseCpu.dispatchUs);
assert.ok(readCall(waiting).caseCpu.receiptUs >= readCall(finished).caseCpu.receiptUs);

let bodyControl;
const response = await send("body", "diagnose", () => new Response(new ReadableStream({
  start(controller) { bodyControl = controller; },
})));
const bodyCall = ctx.traceRequests.at(-1);
await timeout();
bodyControl.error(new Error("bad body"));
await assert.rejects(response.text(), /bad body/);
await flush();
assert.equal(readCall(bodyCall).status,200);
assert.equal(readCall(bodyCall).failed,true);
assert.ok(Number.isSafeInteger(readCall(bodyCall).stageCpuToHeadersUs));
checkPoint(readCall(bodyCall),bodyCall.id,0);
const original = new Response(plain);
original.clone = () => { throw new Error("cannot clone"); };
assert.equal(await (await send("clone", "diagnose", () => original)).text(), plain);
await flush();
assert.equal(readCall(ctx.traceRequests.at(-1)).failed,true);

// 初次 flush 的快照里只有 parent。先放出响应头，再由读取原流的消费者发起子请求。
// 子请求尚在等响应头时，旧快照已结束也不得返回成功。
const parent = Promise.withResolvers();
const child = Promise.withResolvers();
const created = Promise.withResolvers();
const chain = send("parent", "prescribe", () => parent.promise).then(async res => {
  await res.text();
  const pendingChild = send("child", "prescribe", () => child.promise);
  created.resolve();
  return pendingChild;
});
const firstFlush = timeout();
parent.resolve(new Response(plain));
await created.promise;
await firstFlush;
const id = ctx.traceRequests.at(-1).id;
const lastFlush = flush();
child.resolve(new Response(plain));
await lastFlush;
assert.equal(readCall({id}).content, "data: 内容");
assert.equal(await (await chain).text(),plain);
const count = ctx.traceRequests.length;
const attempts = sent;
await als.run(ctx, async () => {
  setTimeout(() => {}, 0);
  setTimeout(() => channel("cdss.audit.model-replay").publish({body:"{}",text:plain}),0);
  await Promise.all([flush(),flush()]);
});
assert.equal(ctx.traceRequests.length,count+1);
assert.equal(readCall(ctx.traceRequests.at(-1)).replay,true);
assert.equal(sent,attempts, "仅触发定时器或回放，不能算作网络调用");

// 故意换病例、轮次、清单身份或阶段。任意一处损坏都不得成功封账。
for (const wrong of [{key:"y"}, {run:2}, {traceRequests:[...ctx.traceRequests]}]) {
  await assert.rejects(flush({expected:{...ctx,...wrong}}),/trace manifest/);
}
const head = ctx.traceRequests[0];
for (const wrong of [{stage:"assess"}, {id:ctx.traceRequests[1].id}]) {
  ctx.traceRequests[0] = {...head, ...wrong};
  await assert.rejects(flush({expected:ctx}),/trace manifest/);
  ctx.traceRequests[0] = head;
}
const removed = ctx.traceRequests.pop();
await assert.rejects(flush({expected:ctx}),/trace manifest/);
ctx.traceRequests.push(removed);

// 直接执行驱动的 runCase，替换 I/O 和路由。只跑一个合成阶段，不能加载诊疗逻辑。
const driver = readFileSync(new URL("./regress-customer-shape.mjs", import.meta.url), "utf8");
const start = driver.indexOf("async function runCase(entry, run)");
const end = driver.indexOf("\nawait Promise.all(Array.from({ length: CONC }",start);
assert.ok(start > 0 && end > start);
function exercise(overrides = {}) {
  const deps = {
    fs:{existsSync:()=>false,writeFileSync:()=>assert.fail("未核清单不得写盘")},
    outDir:"virtual", fixedSkip:false, STAGES:new Set(["redflags"]), CONC:1, FOLLOWUP:"none",
    THINK_MS:0, post:async()=>({status:200,body:{}}), jsonBody:value=>value, isolated:true,
    sourceDigest:"synthetic",pipelineDigest:"synthetic",shardCount:1,forceFresh:true,
    BASE:"",sampleCpu:null,console:{log(){}},...overrides,
  };
  return compileFunction(driver.slice(start,end)+"\nreturn runCase;", Object.keys(deps))(...Object.values(deps));
}
const entry = {key:"x",caseState:{}};
await assert.rejects(als.run(ctx, () => exercise()({...entry,key:"y"},1)), /cold trace case mismatch/);
await assert.rejects(als.run(ctx, () => exercise()(entry,2)), /cold trace case mismatch/);
let writes = 0;
const sink = {existsSync:()=>false, writeFileSync:()=>{ writes++; }};
const broken = {...ctx,traceRequests:ctx.traceRequests.slice(1)};
await assert.rejects(als.run(broken, () => exercise({fs:sink})(entry,1)),/trace manifest/);
assert.equal(writes,0);
const savedFlush = globalThis.__cdssTraceFlush;
try {
  globalThis.__cdssTraceFlush = async () => { throw new Error("synthetic drain failure"); };
  await assert.rejects(als.run(ctx, () => exercise({fs:sink})(entry,1)),/synthetic drain failure/);
  assert.equal(writes,0);
  await exercise({isolated:false,fs:sink})(entry,1);
  assert.equal(writes,1,"非审计路径不调用病例排空");
} finally {
  globalThis.__cdssTraceFlush = savedFlush;
}
let output;
let background;
const originalCount = ctx.traceRequests.length;
// 用驱动实际的 post() 建立请求窗口。故意在响应返回后的定时器中发请求，
// 证明封账期间的回执使用整例时钟，并仍绑定发起请求的起点。
const postStart = driver.indexOf("async function post(route, body");
const postEnd = driver.indexOf("async function sendRequest(",postStart);
assert.ok(postStart > 0 && postEnd > postStart);
const post = compileFunction(driver.slice(postStart,postEnd)+"\nreturn post;",
  ["sendRequest","CONC","BASE","sampleCpu"])(async route => {
  assert.equal(route,"red-flags");
  stubs.set("final",async () => {
    await new Promise(resolve=>setTimeout(resolve,10));
    return new Response(plain);
  });
  setTimeout(()=>{
    background = fetch(url,{body:JSON.stringify({stub:"final"})});
  },0);
  return {status:200, body:{}};
},1,"",null);
const finish = exercise({
  fs:{existsSync:()=>false,writeFileSync:(_file,raw) => {
    output = JSON.parse(raw);
    for (const item of output.measurement.traceRequests) assert.equal(readCall(item).stage, item.stage);
  }},
  post,
});
await als.run(ctx,()=>finish(entry,1));
assert.ok(background);
await background;
assert.equal(output.measurement.traceRequests.length,originalCount+1);
assert.deepEqual(output.measurement.traceRequests,ctx.traceRequests);
assert.equal(output.measurement.traceRequests.at(-1).stage,"red-flags");
const measured = output.measurement;
assert.equal(measured.cpuBoundary,"case-windows-v2");
const {windows,flushStartUs,flushEndUs,totalUs} = measured.cpuTimeline;
assert.equal(measured.cpuTimeline.requestCount,measured.traceRequests.length);
assert.equal(windows.length,1);
const [window] = windows;
assert.equal(window.stage,"red-flags");
assert.equal(measured.stageCpuMs[window.stage],(window.endUs-window.startUs)/1000);
assert.equal(measured.processCpuMs,totalUs/1000);
assert.ok(0<=window.startUs && window.startUs<=window.endUs && window.endUs<=flushStartUs &&
  flushStartUs<=flushEndUs && flushEndUs<=totalUs);
const last = measured.traceRequests.at(-1);
checkPoint(readCall(last),last.id,window.startUs,flushEndUs);
assert.ok(readCall(last).caseCpu.dispatchUs>=flushStartUs);
await flush({expected:ctx});
await flush();
assert.equal(readdirSync(join(dir,"decisions")).length,3);
assert.deepEqual(ctx.traceRequests.map(x=>x.id+".json").sort(),readdirSync(dir).filter(n=>n.endsWith(".json")).sort());

// 封账后既不能实际发送，也不能在下一次 flush 悄悄成功。
const beforeLate = sent;
const oldExitCode = process.exitCode;
assert.ok(!oldExitCode);
try {
  await assert.rejects(send("late","diagnose",()=>new Response(plain)), /late trace request/);
  assert.equal(sent,beforeLate);
  assert.equal(process.exitCode,1);
  await assert.rejects(flush(), /late trace request/);
} finally {
  process.exitCode = oldExitCode;
}
