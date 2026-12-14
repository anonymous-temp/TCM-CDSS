// 用真实驱动完成两条合成链。请求发出前截获 JSON，禁止外联，也不读凭据。
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = mkdtempSync(join(tmpdir(), "cdss-equal-input-"));
const p = name => join(root, name);
const write = (name, value) => writeFileSync(p(name), JSON.stringify(value));
const read = name => JSON.parse(readFileSync(p(name), "utf8"));
const skip = [{role:"user", content:"本次未能确认，请继续现场评估"}];
const preload = `
import { appendFileSync } from "node:fs";
globalThis.fetch = async (url, init) => {
  const stage = new URL(url).pathname.split("/").at(-1);
  const state = JSON.parse(init.body).caseState;
  appendFileSync(process.env.RECORD, JSON.stringify([stage,state.conversation])+"\\n");
  if (stage === "red-flags") return new Response("{}");
  const decision = process.env.DECISION;
  const questions = decision === "ask" ? [{question:"合成追问？",options:[{kind:"clinical_fact",label:"合成回答"}]}] : [];
  const data = stage === "question" ? {m02Plan:{decision,questions}} : {stage};
  const msg = "<!-- DIAGNOSIS_JSON_START -->"+JSON.stringify(data)+"<!-- DIAGNOSIS_JSON_END -->";
  return new Response([msg,"[END]"].map(content=>JSON.stringify({content})).join("\\n"));
};
process.argv.splice(1,0,"scripts/regress-customer-shape.mjs");
await import("./scripts/regress-customer-shape.mjs");`;
function drive(label, decision, mode, followup="skip", conversation=[], ok=true) {
  write("input.json", [{key:"demo",caseState:{chiefComplaint:"合成输入",conversation}}]);
  const env = {PATH:process.env.PATH, BASE_URL:"https://audit.invalid", FOLLOWUP:followup, DECISION:decision,
    RECORD:p(label+".trace"), CONC:"1", ...(mode ? {CDSS_AUDIT_SKIP_MODE:mode} : {})};
  const child = spawnSync(process.execPath, ["--input-type=module","-e",preload,p("input.json"),p(label)], {env,encoding:"utf8"});
  if (!ok) {
    assert.equal(child.status,1,child.stdout+child.stderr);
    assert.match(child.stdout+child.stderr,/fixed skip|invalid audit skip/i);
    return;
  }
  assert.equal(child.status,0,child.stderr+child.stdout);
  const r = read(label+"/demo.r1.json");
  const sent = readFileSync(env.RECORD,"utf8").trim().split("\n").map(x=>JSON.parse(x));
  assert.deepEqual(sent.map(([k])=>k),["question","red-flags","diagnose","prescribe","assess"]);
  assert.deepEqual(sent[0][1],conversation);
  assert.deepEqual(r.sourceConversation,conversation);
  assert.equal(r.question.decision,decision);
  for(const [,messages] of sent.slice(1)) assert.deepEqual(messages,r.input.conversation);
  return r;
}
function run(tool, ok, ...args) {
  const out = spawnSync("python3", ["-I","-B","scripts/quality/"+tool+".py",p("a"),p("b"),...args],{encoding:"utf8"});
  if (ok) assert.equal(out.status,0,out.stderr+out.stdout);
  else {
    assert.equal(out.status,1);
    assert.match(out.stderr,/ValueError: (invalid fixed skip|invalid original skip|mixed input protocols|follow-up source or strategy|fixed skip input)/);
  }
}
function coldSampleTest() {
  // 临时目录只装驱动、回执采集器及合成替身。一个进程里第二次调用可看见上次留下的状态。
  mkdirSync(p("scripts"));
  mkdirSync(p("node_modules/jiti"),{recursive:true});
  copyFileSync("scripts/regress-customer-shape.mjs",p("scripts/run.mjs"));
  copyFileSync("scripts/audit/capture-model-calls-als.mjs",p("trace.mjs"));
  writeFileSync(p("scripts/build-source-digest.mjs"),'console.log("0".repeat(64));');
  writeFileSync(p("local.mjs"),'globalThis.fetch=async()=>Response.json({choices:[{finish_reason:"stop",message:{content:"{}"}}]});');
  write("node_modules/jiti/package.json",{type:"module",main:"index.js"});
  writeFileSync(p("node_modules/jiti/index.js"),`
    import { writeFileSync, appendFileSync } from "node:fs";
    const file = process.env.CONTROLLED_TERMINOLOGY_CACHE_PATH;
    writeFileSync(file, "synthetic", { flag: "wx" });
    appendFileSync("isolated-files", file + "\\n");
    let used = false;
    export const createJiti = () => ({import:async()=>({POST:async()=>{
      if (used) throw new Error("leaked in-process state");
      used = true;
      await fetch("https://audit.invalid/chat/completions",{method:"POST",body:"{}"});
      return Response.json({safetyGate:{status:"ready"}});
    }})});
  `);
  write("cold.json",["a","b"].map(key=>({key,caseState:{chiefComplaint:"合成输入"}})));
  write("preexisting", {keep: true});
  const env = {PATH:process.env.PATH,CONC:"1",RUNS:"2",STAGES:"redflags",TRACE_DIR:p("calls"),
    TMPDIR:root, CONTROLLED_TERMINOLOGY_CACHE_PATH:p("preexisting"),
    CDSS_REGENERATE_FRESH_SCOPE:"all",CDSS_REGENERATION_ANCHOR:"false"};
  // 隔离容器只通过标准输入给父进程配置，子进程从继承的环境中读。不能用 node -e 绕开逐例执行。
  const setup = `import fs from "node:fs";
if(process.env.CDSS_AUDIT_CHILD_ORDINAL===undefined)Object.assign(process.env,JSON.parse(fs.readFileSync(0,"utf8")));`;
  const invoke = overrides => spawnSync(process.execPath,["--import","data:text/javascript," + encodeURIComponent(setup),
      "--import","./local.mjs","--import","./trace.mjs","scripts/run.mjs","cold.json","cold"],
    {cwd:root,env:{PATH:process.env.PATH},input:JSON.stringify({...env,...overrides}),encoding:"utf8"});
  const child = invoke({});
  assert.equal(child.status,0,child.stderr+child.stdout);
  assert.equal(child.stdout.split("CUSTOMER_CHAIN_DONE").length,2);
  const sessions = new Set();
  for (const key of ["a","b"]) for (const run of [1,2]) {
    const result = read("cold/"+key+".r"+run+".json");
    assert.equal(result.redFlags.status,200);
    assert.equal(result.measurement.traceRequests.length,1);
    const trace = read("calls/"+result.measurement.traceRequests[0].id+".json");
    assert.match(trace.processSession,/^[a-f0-9]{32}$/);
    assert.equal(trace.processSession,result.measurement.processSession);
    assert.equal(trace.terminologyCache,"empty-v1");
    assert.equal(result.measurement.terminologyCache,"empty-v1");
    assert.equal(trace.key,key);
    assert.equal(trace.run,run);
    sessions.add(trace.processSession);
  }
  assert.equal(sessions.size,4);
  assert.deepEqual(read("preexisting"), {keep:true});
  assert.deepEqual(readFileSync(p("isolated-files"),"utf8").trim().split("\n").sort(),
    [...sessions].map(s=>p("cdss-terms-"+s+"/cache.json")).sort());
  assert.equal(readdirSync(root).some(n=>n.startsWith("cdss-terms-")),false);
  for (const value of ["4","-1","0x1"]) assert.match(invoke({CDSS_AUDIT_CHILD_ORDINAL:value}).stderr,/invalid cold audit ordinal/);
}
try {
  coldSampleTest();
  const history = [{role:"assistant",content:"原有问题"},{role:"user",content:"原有答复"}];
  const recorded = "recorded-v1";
  for (const [j,previous] of [[], skip, history].entries()) {
    const both = ["ask","proceed"].map((decision,i)=>drive("trial"+j+i,decision,recorded,"skip",previous));
    function install(change) {
      for(const [i,dir] of ["a","b"].entries()){
        mkdirSync(p(dir),{recursive:true});
        const data = structuredClone(both[i]);
        change?.(data,i);
        write(dir+"/demo.r1.json",data);
      }
    }
    for (const r of both) {
      assert.deepEqual(r.input.conversation,previous.length ? previous : skip);
      assert.equal(r.auditSkipMode,recorded);
    }
    install();
    run("compare-arms",true,"--strict","--json",p("recorded.json"));
    const {summary} = read("recorded.json");
    assert.equal(summary.sameInputs,1);
    assert.equal(summary.questionDecisionChanges,1);
    assert.equal(summary.skipMode,recorded);
    const panelArgs = [p("review"+j),p("map"+j+".json")];
    run("panel-pair",true,...panelArgs);
    const output = readFileSync(p("review"+j+"/demo.md"),"utf8");
    assert.ok(output.includes(previous.length?"既往对话":"跳过句由测评驱动发送"));
    for (const marker of ["追问决定","合成追问？","直接进入下一步",...previous.map(m=>m.content)]) assert.ok(output.includes(marker));
    if (previous === history) assert.ok(!output.includes(skip[0].content));
    for (const mutate of [
      r=>{r.input.conversation=[]}, r=>{r.input.conversation=[...r.input.conversation,...skip]},
      r=>{r.sourceConversation=r.input.conversation=[...history].reverse()},
      (r,i)=>{if(i) r.auditSkipMode="fixed-v1"}, r=>{r.question.ended=false},
      r=>{r.question.error=true},r=>{r.question.status=503},
      (r,i)=>{r.gold={disease:String(i)}},(r,i)=>{r.expect={redFlag:Boolean(i)}},
    ]) {
      install(mutate);
      run("compare-arms",false,"--diagnostic-skip");
      run("panel-pair",false,...panelArgs,"--diagnostic-skip");
    }
  }
  for (const [j,wrong] of [[history[1]],history.slice().reverse(),[history[0],...skip],
    [history[0],{...history[1],extra:"x"}],[history[0],{role:"user",content:" "}],null,{},[...history,...skip]].entries()) {
    drive("malformed"+j,"ask",recorded,"skip",wrong,false);
  }
  for (const mode of ["answer","none"]) drive("forbidden"+mode,"ask",recorded,mode,[],false);
  for(const dir of ["a","b"]) rmSync(p(dir),{recursive:true});
  const fixed="fixed-v1";
  const a = drive("a","ask",fixed);
  const b = drive("b","proceed",fixed);
  for (const r of [a,b]) {
    assert.deepEqual(r.input.conversation,skip);
    assert.equal(r.auditSkipMode,fixed);
    assert.equal(r.question.ended,true);
  }
  assert.equal(a.question.questions.length,1);
  assert.deepEqual(b.question.questions,[]);
  assert.deepEqual(drive("natural-ask","ask").input.conversation,skip);
  assert.deepEqual(drive("natural-proceed","proceed").input.conversation,[]);
  assert.equal(drive("answered","ask",undefined,"answer").input.conversation[1].content,"合成回答");
  for(const mode of ["answer","none"]) drive("invalid-"+mode,"ask",fixed,mode,[],false);
  drive("existing","ask",fixed,"skip",skip,false);
  drive("unknown","ask","other","skip",[],false);
  drive("b","ask",fixed,"skip",[],false);
  drive("a","proceed",undefined,"skip",[],false);
  const panels = [p("panels"),p("map.json")];
  run("compare-arms",true,"--strict","--json",p("comparison.json"));
  const { summary } = read("comparison.json");
  assert.equal(summary.skipMode,fixed);
  assert.equal(summary.questionDecisionChanges,1);
  assert.equal(summary.sameInputs,1);
  assert.equal(summary.changedCases,1);
  run("panel-pair",true,...panels);
  assert.equal(read("map.json").diagnosticOnly,undefined);
  const panel = readFileSync(p("panels/demo.md"),"utf8");
  for(const marker of ["跳过句由测评驱动发送","直接进入下一步","合成追问？"]) assert.ok(panel.includes(marker));
  for(const change of [
    r=>{delete r.auditSkipMode},r=>{r.auditSkipMode="other"},r=>{r.input.conversation=[]},
    r=>{r.input.chiefComplaint="换了主诉"},r=>{r.sourceConversation=skip},
    r=>{r.gold={disease:"另一答案"}},r=>{r.expect={redFlag:true}},r=>{delete r.gold},
    r=>{r.effectiveConversationRecorded=false},r=>{r.question.ended=false},
    r=>{r.question.status=503},r=>{r.question.questions=a.question.questions},
    r=>{r.question.reuse="hit"},r=>{r.question.errors=["failed"]},
  ]) {
    const x=structuredClone(b);
    change(x);
    write("b/demo.r1.json",x);
    run("compare-arms",false,"--diagnostic-skip");
    run("panel-pair",false,...panels,"--diagnostic-skip");
  }
  for(const [name,record] of [["a",a],["b",b]]) write(name+"/demo.r1.json",{...record,auditSkipMode:undefined});
  run("compare-arms",false);
  run("panel-pair",false,...panels);
  write("a/demo.r1.json",a);
  write("b/demo.r1.json",b);
  for(const [name,record] of [["a",a],["b",b]]) write(name+"/extra.r1.json",{...record,key:"extra",auditSkipMode:undefined});
  run("compare-arms",false);
  run("panel-pair",false,...panels);
  console.log("合成两臂请求、正常追问与等输入对照、拒绝错配和旧结果复用均通过");
} finally {
  rmSync(root,{recursive:true,force:true});
}
