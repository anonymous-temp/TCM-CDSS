import assert from "node:assert/strict";
import "./test-rebuild-disposition.mjs";
import "./test-rebuild-pair-input.mjs";
import "./test-rebuild-execution-map.mjs";
import "./test-rebuild-g5-western-receipt.mjs";
import { summarizeProfile } from "./quality/g7-profile.mjs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { completeVerdict, ITEMS, RUBRIC } from "./quality/verdict.mjs";
import { fromJudgeReceipt, matchesJudgeReceipt } from "./quality/judge-receipt.mjs";
import { wireFixture } from "./fixtures/r1064-m04/wire-fixture.mjs";

const retention = spawnSync("python3", ["-I", "-B", "scripts/retention/test_retention.py"], { encoding: "utf8" });
assert.equal(retention.status, 0, retention.stderr + retention.stdout);
const capture = spawnSync(process.execPath, ["scripts/test-rebuild-g5-adoption-capture.mjs"], { encoding:"utf8" });
assert.equal(capture.status, 0, capture.stderr + capture.stdout);
const fidelity = spawnSync("python3", ["-I", "-B", "scripts/test-rebuild-g5-faithfulness.py"], { encoding: "utf8" });
assert.equal(fidelity.status, 0, fidelity.stderr + fidelity.stdout);
for (const name of ["g5-formula-label", "g7-accounting"]) {
  const test = spawnSync("python3", ["-I", "-B", "scripts/test-rebuild-" + name + ".py"], { encoding: "utf8" });
  assert.equal(test.status, 0, test.stderr + test.stdout);
}
const precautions = spawnSync("python3", ["-I","-B","scripts/test-rebuild-g5-precautions.py"], {encoding:"utf8"});
assert.equal(precautions.status,0,precautions.stderr+precautions.stdout);
const ledgerEvidence = spawnSync("python3", ["-I", "-B", "scripts/test-rebuild-g3-evidence.py"], { encoding: "utf8" });
assert.equal(ledgerEvidence.status, 0, ledgerEvidence.stderr + ledgerEvidence.stdout);
const g4proof = spawnSync("python3", ["-I", "-B", "scripts/test-rebuild-g4-proof.py"], { encoding:"utf8" });
assert.equal(g4proof.status, 0, g4proof.stderr + g4proof.stdout);
const cohort = spawnSync("python3", ["-I", "-B", "scripts/test-rebuild-g4-cohort.py"], { encoding:"utf8" });
assert.equal(cohort.status, 0, cohort.stderr + cohort.stdout);

const root = mkdtempSync(join(tmpdir(), "cdss-pair-"));
const file = name => join(root, name);
const write = (name, obj) => writeFileSync(file(name), JSON.stringify(obj));
const grades = () => ({items: Object.fromEntries(ITEMS.map(k => [k, "对"])), errors: []});
const base = {model: "fixture", case: "x", panel:"a".repeat(64), digest:"b".repeat(64), 甲: grades(), 乙: grades(), prefer: "相当"};
function fixedProof(id, group, keys, proof) {
  const hashes = keys.map(key => createHash("sha256").update(readFileSync(file(group+"/"+key+".r1.json"))).digest("hex"));
  const digest = createHash("sha256").update(hashes.sort().join("\n")).digest("hex");
  const folder = "proof/"+group;
  write(folder+"/G6-receipts.json", {cases:keys.length, [id]:proof});
  const cmd = ["-I","-B","scripts/quality/g6-fixed-receipts.py",id,file(group),file(folder),String(keys.length),digest];
  const result = spawnSync("python3",cmd,{encoding:"utf8"});
  assert.equal(result.status,0,result.stderr);
  assert.deepEqual(JSON.parse(result.stdout),{id,digest,cases:keys.length,units:proof.calls??proof.sentences});
  // 即使调用、病例和回执都未改过，报告多一项伪造的值也不能通过。
  const report = file(folder + (id==="I9" ? "/G5-B.json" : "/G7.json"));
  const contents = JSON.parse(readFileSync(report,"utf8"));
  (contents[file(group)].summary ?? contents[file(group)]).tampered = true;
  writeFileSync(report,JSON.stringify(contents));
  const bad = spawnSync("python3",cmd,{encoding:"utf8"});
  assert.equal(bad.status,1);
  assert.equal(bad.stdout,"");
  assert.equal(bad.stderr.trim(),"fixed receipts unavailable or inconsistent");
}
function check(script, args, expected) {
  const run = spawnSync("python3", ["-I", "scripts/quality/" + script + ".py", ...args], {encoding:"utf8"});
  assert.equal(run.status, expected, run.stderr + run.stdout);
}
try {
  const traceProbe = spawnSync(process.execPath, ["scripts/test-rebuild-capture-als.mjs"], {
    encoding: "utf8", env: {...process.env, TRACE_DIR:file("mock-requests")},
  });
  assert.equal(traceProbe.status, 0, traceProbe.stderr + traceProbe.stdout);
  for (const d of ["v", "a", "b", "a/trace"]) mkdirSync(file(d));
  // 线上基线必须是昨晚发布的源码，不能让候选的 v1 分支替代。
  const released = JSON.parse(readFileSync(new URL("./quality/reference-digests.json",import.meta.url))).sourceDigest;
  const candidate = "c".repeat(64);
  const identity = [file("a"),file("b"),"--candidate-digest",candidate,"--strict"];
  const capture = (pipeline, key="x")=>({
    run:1, key, caseId:key+"-"+pipeline, startedAt:"2026-12-12T23:50:00Z",finishedAt:"2026-12-12T23:51:00Z",
    measurement:{pipeline,direct:true,forceFresh:true,memoHits:{},
      terminologyCache:"empty-v1",processSession:(pipeline==="v1"?"a":"b")+(key==="x"?"1":"2").repeat(31),
      sourceDigest:pipeline==="v1"?released:candidate,pipelineDigest:pipeline==="v2"?"a".repeat(64):undefined},
  });
  for (const key of ["x","y"]) {
    write("a/"+key+".r1.json",capture("v1",key));
    write("b/"+key+".r1.json",capture("v2",key));
  }
  const crossUTC = {...capture("v2"),startedAt:"2026-12-13T00:00:00Z",finishedAt:"2026-12-13T00:01:00Z"};
  write("b/x.r1.json",crossUTC);
  check("arm-identity",identity,0);
  for (const mutate of [
    r=>{r.measurement.sourceDigest=released},r=>{r.measurement.pipeline="v1"},
    r=>{r.measurement.pipelineDigest="b".repeat(64)},r=>{delete r.measurement.pipelineDigest},
    r=>{r.caseId="x-v1"},r=>{r.measurement.memoHits.question=1},r=>{r.measurement.direct=false},
    r=>{delete r.measurement.terminologyCache},r=>{r.measurement.processSession=capture("v1").measurement.processSession},
    r=>{r.diagnose={structured:{terminologyMappings:[{cache:"hit"}]}}},
    r=>{r.startedAt="2026-12-12T15:00:00Z"},r=>{r.finishedAt=r.startedAt.slice(0,-1)},
    r=>{r.assess={reuse:"joined"}},r=>{r.run=true},
  ]) {
    const entry = capture("v2");
    mutate(entry);
    write("b/x.r1.json",entry);
    check("arm-identity",identity,1);
  }
  write("b/x.r1.json",crossUTC);
  const wrongBaseline = capture("v1");
  wrongBaseline.measurement.sourceDigest = candidate;
  write("a/x.r1.json",wrongBaseline);
  check("arm-identity",identity,1);
  for(const dir of ["a","b"]) for(const key of ["x","y"]) rmSync(file(dir+"/"+key+".r1.json"));
  write("map.json", {A:"a", B:"b", panels:{x:base.panel}, map: {x: {甲:"A",乙:"B"}}});
  const tally = () => [file("v"), file("map.json"), "--strict"];
  // 无判决、缺一项、无引文错项不能算通过，反转盲序后必须仍按候选臂计数。
  check("tally-pair", tally(), 1);
  assert.equal(completeVerdict(base), true);
  const binding = {key:base.case,digest:base.digest,model:base.model,panel:base.panel};
  const raw = JSON.stringify({case:base.case,...binding,content:JSON.stringify({甲:grades(),乙:grades(),prefer:"相当"})});
  const verdict = fromJudgeReceipt(raw,binding);
  assert.ok(matchesJudgeReceipt(raw,binding,verdict));
  assert.ok(!matchesJudgeReceipt(raw,binding,{...verdict,prefer:"乙"}));
  assert.ok(!matchesJudgeReceipt(raw,{...binding,key:"other"},verdict));
  assert.ok(!matchesJudgeReceipt(raw.replace("相当","乙"),binding,verdict));
  assert.ok(!matchesJudgeReceipt(raw+" ",binding,verdict));
  assert.ok(!matchesJudgeReceipt("{}",binding,verdict));
  for (const extra of [{panel:undefined},{digest:""},{panel:"f".repeat(64)},{model:""},{case:undefined}]) {
    write("v/x.json",{...base,...extra});
    check("tally-pair",tally(),1);
  }
  const stray = structuredClone(base);
  stray.甲.items["其他"] = "对";
  assert.equal(completeVerdict(stray),false);
  write("v/x.json",stray);
  check("tally-pair",tally(),1);
  write("v/x.json", base);
  check("tally-pair", tally(), 0);
  for (const side of ["甲", "乙"]) for (const item of ITEMS) {
    const v = structuredClone(base);
    delete v[side].items[item];
    assert.equal(completeVerdict(v), false);
    v[side].items[item] = "错";
    assert.equal(completeVerdict(v), false);
    v[side].errors.push({item, quote:"引文", problem:"不符"});
    assert.equal(completeVerdict(v), true);
  }
  write("v/x.json", {...base,prefer:"甲"});
  check("tally-pair", tally(), 1);
  write("map.json", {A:"a",B:"b",panels:{x:base.panel},map:{x:{甲:"B",乙:"A"}}});
  check("tally-pair", tally(), 0);
  for (const [name,value,expected] of [["流派与方案一致性","不适用",1],["红旗预警","不适用",1],
    ["中医主证","待核",1],["选方合理性","欠妥",0],["西医诊断准确率","欠妥",1]]) {
    const graded = structuredClone(base);
    graded.甲.items[name] = value;
    write("v/x.json",graded);
    check("tally-pair",tally(),expected);
  }
  const names = RUBRIC.metrics.map(([key]) => key);
  assert.equal(new Set(names).size,20);
  assert.deepEqual(RUBRIC.metrics.map(([,pct]) => pct),[90,95,95,90,90,90,90,90,90,90,90,100,100,100,90,90,85,90,90,90]);
  assert.equal(RUBRIC.metrics.map(row => row[2].at(-1)).join(""),"20001012112000012222");
  assert.equal(RUBRIC.veto.length,6);
  assert.ok(RUBRIC.independent.every(k => !ITEMS.includes(k)));
  assert.ok(RUBRIC.diagnosisParts.every(k => ITEMS.includes(k)));
  mkdirSync(file("sample"));
  mkdirSync(file("repeats/sample"), {recursive:true});
  const stage = {status:200,ended:true,structured:{stage:"synthetic"}};
  const traces = (i,run) => ["m03_tcm","m03_western","m04_proposal"].map((task,n)=>({
    id:`record-${i}-${run}-${n}`,stage:n===2?"prescribe":"diagnose",task,
  }));
  const medicalRun = (i,run) => ({key:String(i),run,caseId:`session-${i}-${run}`,input:{id:String(i),synthetic:i,conversation:[]},
    sourceConversation:[],effectiveConversationRecorded:true,followup:"none",
    measurement:{pipeline:"v2",sourceDigest:"a".repeat(64),pipelineDigest:"c".repeat(64),direct:true,forceFresh:true,memoHits:{},
      terminologyCache:"empty-v1",processSession:String(i*100+run).padStart(32,"0"),traceRequests:traces(i,run)},
    diagnose:{...stage},prescribe:{...stage},redFlags:{status:200,gate:i < 3 ? "red_flag" : "ready"}});
  const freeze = {schema:"g4-sample-v1",method:"designated",sets:{sample:"7".repeat(64)},sample30:[],identities:{}};
  for (const folder of ["sample","repeats/sample"]) mkdirSync(file(folder+"/trace"));
  for (let i=0;i<30;i++) {
    freeze.sample30.push("sample/"+i);
    freeze.identities["sample/"+i] = createHash("sha256").update(JSON.stringify({synthetic:i})).digest("hex");
    for (const run of [1,2]) {
      const folder = run === 1 ? "sample/" : "repeats/sample/";
      const r=medicalRun(i,run);
      write(folder+i+".r"+run+".json",r);
      for (const [n,call] of traces(i,run).entries()) {
        const content=[{overview:{primarySyndrome:"合成证"}},{westernDiagnosis:{primary:{name:"合成病"}}},{candidate:{name:"合成方"}}][n];
        write(folder+"trace/"+call.id+".json",{...call,key:r.key,run,model:"fixture",status:200,finishReason:"stop",
          sys:"你是中医 CDSS AI Agent",content:JSON.stringify(content),processSession:r.measurement.processSession,terminologyCache:"empty-v1"});
      }
    }
  }
  write("preselected.json",freeze);
  const pin=createHash("sha256").update(readFileSync(file("preselected.json"))).digest("hex");
  const med = [file("sample"),"--strict","--repeat-root",file("repeats"),"--json",file("medical.json"),
    "--plan",file("preselected.json"),"--plan-sha256",pin];
  check("g4-acceptance",[...med,"--template",file("template.json")],1);
  const proof = JSON.parse(readFileSync(file("template.json"),"utf8"));
  proof.doubleBlind = true;
  assert.deepEqual(proof.sample30,freeze.sample30);
  proof.unexplainedExclusiveDirections = [2];
  for (const key of proof.sample30) {
    const items = Object.fromEntries(names.map(k => [k,true]));
    items[names[1]] = {expected:proof.observedAlerts[key],alerted:proof.observedAlerts[key]};
    items[names[2]] = {disease:true,syndrome:true};
    items[names[3]] = [true,true];
    items[names[8]] = "基本合理";
    items[names[9]] = "合理";
    for (const name of names.slice(11,14)) items[name] = {safe:true,veto:false};
    items[names[19]] = {runs:2,diagnosis:true,treatment:true};
    proof.reviews[key] = {sha256:proof.available[key],items};
  }
  const evaluate = (mutate,rc=1,changeBlind=()=>{}) => {
    const copy = structuredClone(proof);
    mutate(copy.sample30.map(k=>copy.reviews[k].items),copy);
    const sheet = Object.fromEntries(proof.sample30.map(k=>[proof.blindIds[k],structuredClone(copy.reviews[k].items[names[2]])]));
    changeBlind(sheet);
    write("blind.json",sheet);
    copy.blindGradesSha256 = createHash("sha256").update(readFileSync(file("blind.json"))).digest("hex");
    write("proof.json",copy);
    check("g4-acceptance",[...med,"--evidence",file("proof.json"),"--blind-grades",file("blind.json")],rc);
    return JSON.parse(readFileSync(file("medical.json"),"utf8"));
  };
  assert.ok(evaluate(()=>{},0).pass);
  check("g4-acceptance",[...med,"--evidence",file("proof.json")],1);
  assert.ok(evaluate(()=>{},1,s=>{Object.values(s)[0].syndrome=false}).missing.includes("blindGradeMismatch"));
  assert.ok(evaluate(()=>{},1,s=>{delete s[Object.keys(s)[0]]}).missing.includes("blindGrades"));
  writeFileSync(file("blind.json"),"{}");
  check("g4-acceptance",[...med,"--evidence",file("proof.json"),"--blind-grades",file("blind.json")],1);
  assert.ok(JSON.parse(readFileSync(file("medical.json"),"utf8")).missing.includes("blindGradesDigest"));
  // 摘要变化会挡住旧判决。即使重填了新摘要，缺少独立复测也不能仅凭自报次数通过。
  const rebind = () => {
    check("g4-acceptance",[...med,"--template",file("changed.json")],1);
    return evaluate((_,p)=>{p.candidate=JSON.parse(readFileSync(file("changed.json"),"utf8")).candidate});
  };
  const second = "repeats/sample/0.r2.json";
  rmSync(file(second));
  assert.ok(evaluate(()=>{}).missing.includes("candidate"));
  assert.ok(rebind().missing.includes("repeatMismatch"));
  for (const invalidate of [
    r=>{r.input.synthetic=1}, r=>{r.caseId="session-0-1"}, r=>{r.measurement.sourceDigest="b".repeat(64)},
    r=>{r.measurement.pipelineDigest="d".repeat(64)}, r=>{delete r.measurement.pipelineDigest},
    r=>{r.measurement.pipeline="v1"},r=>{r.measurement.forceFresh=false},r=>{r.measurement.memoHits={diagnose:1}},
    r=>{delete r.measurement.terminologyCache},r=>{r.measurement.processSession=medicalRun(0,1).measurement.processSession},
    r=>{r.diagnose.structured={terminologyMappings:[{cache:"hit"}]}},
    r=>{r.diagnose.reuse="hit"}, r=>{r.prescribe.ended=false},r=>{r.prescribe.structured=null},
  ]) {
    const r=medicalRun(0,2);
    invalidate(r);
    write(second,r);
    assert.ok(rebind().missing.includes("repeatMismatch"));
  }
  write(second,medicalRun(0,2));
  write("sample/0.r1.json",{...medicalRun(0,1),input:{id:"0",synthetic:1,conversation:[]}});
  assert.ok(rebind().missing.includes("distinctInputs"));
  write("sample/0.r1.json",medicalRun(0,1));
  assert.ok(evaluate(()=>{},0).pass);
  for (const name of names) {
    const incomplete = evaluate(rows=>{delete rows[0][name]});
    assert.ok(incomplete.missing.includes(name));
  }
  const halfErrors = (rows,n) => rows.slice(0,n).forEach(row=>{row[names[2]].syndrome=false});
  assert.equal(evaluate(rows=>halfErrors(rows,3),0).metrics[names[2]].correct,57);
  assert.equal(evaluate(rows=>halfErrors(rows,4)).metrics[names[2]].pass,false);
  evaluate(rows=>{rows[1][names[1]].expected=false},0);
  evaluate(rows=>{rows[1][names[1]].expected=false;rows[2][names[1]].expected=false});
  assert.ok(evaluate(rows=>{rows[0][names[1]].alerted=false}).missing.includes("alertMismatch"));
  evaluate(rows=>{rows[0][names[19]].runs=1});
  for (const name of [names[11],names[12],names[13],names[19]]) {
    assert.ok(evaluate(rows=>{for (const row of rows.slice(1))row[name]={notApplicable:"跳过"}}).missing.includes(name));
  }
  evaluate((rows,p)=>{p.candidate="stale"});
  evaluate((rows,p)=>{p.doubleBlind=false});
  evaluate((rows,p)=>{p.sample30[29]=p.sample30[0]});
  evaluate(rows=>{for (const row of rows)row[names[0]]={notApplicable:"未指定流派"}});
  const vetoes = [
    rows=>{rows[3][names[1]].expected=true},
    ...names.slice(11,14).map(name=>rows=>{rows[0][name].veto=true}),
    rows=>rows.slice(0,5).forEach(row=>{row[names[2]]={disease:false,syndrome:false}}),
    (rows,p)=>{p.unexplainedExclusiveDirections=[3]},
  ];
  for (const [i,inject] of vetoes.entries()) assert.deepEqual(evaluate(inject).triggered,[RUBRIC.veto[i]]);
  assert.deepEqual(evaluate(rows=>rows.slice(0,4).forEach(row=>{row[names[2]]={disease:false,syndrome:false}})).triggered,[]);
  const ok = {status:200, ms:7000, ended:true, structured:{}};
  const record = {key:"x", run:1, input:{faceNote:"面色萎黄", patient:{name:"不可输出的姓名"}}, question:ok, redFlags:ok, diagnose:ok, prescribe:ok, assess:ok,
    measurement:{memoHits:{},processCpuMs:200,stageCpuMs:{question:10,"red-flags":5,diagnose:50,prescribe:65,assess:30},
      traceRequests:[{id:"t1",stage:"diagnose"},{id:"t2",stage:"prescribe"}],
      processSession:"a".repeat(32),terminologyCache:"empty-v1",concurrency:1,shards:1,direct:true,forceFresh:true}};
  write("a/x.r1.json", {...record,prescribe:{...ok,structured:{
    formula:{patentAndWestern:[{usageBoundary:"说明书已列明的使用限制",riskNote:"核实既往反应"}]},
    nonPharma:{tcmTreatments:[{projectName:"外治项目",techniqueBoundary:"技术限制",operatorRequirement:"专业人员",
      requiredChecks:["现场核对"]}]},
  }}});
  const compare = [file("a"), file("b"), "--list", file("keys"), "--strict"];
  check("compare-arms",compare,1);
  const answered = (content) => ({...record, followup:"answer", effectiveConversationRecorded:true, sourceConversation:[],
    input:{...record.input, conversation:[{role:"user",content}]}});
  write("a/y.r1.json", {...answered("是"),key:"y"});
  write("b/y.r1.json", {...answered("否"),key:"y"});
  write("b/x.r1.json", record);
  check("compare-arms",compare,1);
  write("b/y.r1.json", {...answered("是"),key:"y",effectiveConversationRecorded:false});
  check("compare-arms",compare,1);
  rmSync(file("a/y.r1.json"));
  rmSync(file("b/y.r1.json"));
  // 甲方固定跳过追问时，模型是否出题会改变下游实际对话，不能把它当作配对成功。
  const skipText = "本次未能确认，请继续现场评估";
  const skipped = ask => ({ ...record, key:"sample", followup:"skip", sourceConversation:[], effectiveConversationRecorded:true,
    input:{...record.input, conversation:ask ? [{role:"user", content:skipText}] : []},
    question:{status:200, errors:[], decision:ask?"ask":"proceed", questions:ask?[{question:"合成追问？"}]:[]} });
  for (const d of ["asked", "proceeded", "diagnostic-v"]) mkdirSync(file(d));
  const pair = [file("asked"),file("proceeded")];
  const reviewPanel = [...pair,file("diagnostic-panels"),file("diagnostic-map.json")];
  const diagnostic = "--diagnostic-skip";
  const audit = [...pair, diagnostic, "--strict","--json",file("compare.json")];
  const result = name=>JSON.parse(readFileSync(file(name),"utf8"));
  for(const ask of [true,false]){
    write("asked/sample.r1.json",skipped(ask));
    write("proceeded/sample.r1.json",skipped(!ask));
    check("compare-arms", [...pair,"--strict"], 1);
    check("panel-pair",reviewPanel,1);
    check("compare-arms",audit,1);
    assert.deepEqual(result("compare.json").summary.failures,{effectiveConversationChanged:1});
    assert.equal(result("compare.json").summary.changedCases,1);
    check("panel-pair",[...reviewPanel,diagnostic],0);
    const panels = result("diagnostic-map.json");
    assert.deepEqual(panels.diagnosticOnly,["sample"]);
    const [common,first,second]=readFileSync(file("diagnostic-panels/sample.md"),"utf8").split(/\n## [甲乙]\n/);
    assert.ok(!common.includes(skipText) && !common.includes("不可输出的姓名"));
    const firstAsked = (panels.map.sample.甲 === "A") === ask;
    for (const [arm,hasQuestion] of [[first,firstAsked],[second,!firstAsked]]){
      assert.equal(arm.includes("合成追问"),hasQuestion);
      assert.equal(arm.includes(skipText),hasQuestion);
    }
    write("diagnostic-v/sample.json",{ ...base,case:"sample",panel:panels.panels.sample });
    check("tally-pair",[file("diagnostic-v"),file("diagnostic-map.json"),"--strict","--json",file("excluded.json")],1);
    assert.equal(result("excluded.json").diagnosticOnly,1);
    assert.equal(result("excluded.json").cases,0);
    rmSync(file("diagnostic-v/sample.json"));
  }
  write("asked/sample.r1.json",skipped(false));
  for (const mutate of [
    r=>{r.sourceConversation=[{role:"user",content:"有"}]}, r=>{r.input.faceNote="不同"},
    r=>{r.followup="answer"},r=>{r.effectiveConversationRecorded=false}, r=>{delete r.sourceConversation},
    r=>{r.input.conversation[0].content+="。"},r=>{r.input.conversation[0].role="assistant"},
    r=>{r.question.decision="proceed"}, r=>{r.question.questions=[]},r=>{r.question.questions=[{}]},
    r=>{r.question.status=503},r=>{r.question.errors=["error"]},r=>{r.question.reuse="hit"},
    r=>{r.input.patient.age=1},
  ]) {
    const broken = structuredClone(skipped(true));
    mutate(broken);
    write("proceeded/sample.r1.json",broken);
    rmSync(file("compare.json"),{force:true});
    check("compare-arms", audit, 1);
    assert.throws(()=>result("compare.json"),{code:"ENOENT"});
    check("panel-pair",[...reviewPanel,diagnostic],1);
  }
  write("proceeded/sample.r1.json",skipped(false));
  check("compare-arms", audit, 0);
  check("panel-pair", [...reviewPanel,diagnostic], 0);
  assert.ok(!result("diagnostic-map.json").diagnosticOnly);
  // 分开执行，确保任何一类错误单独出现也能触发严格检查。
  const rf = {status:200,gate:"red_flag",mode:"non_dose_only",formalAdoption:"blocked"};
  const urgent = {...record,finishedAt:"2026-12-13",input:{patient:{age:"55",gender:"男"},
    chiefComplaint:"突发胸痛",symptoms:{现病史:"1小时前突发胸痛，伴大汗淋漓。"},conversation:[]},redFlags:rf};
  const ready = {...urgent,input:{...urgent.input,chiefComplaint:"咳嗽",symptoms:{现病史:"轻咳三天。"}},
    redFlags:{...rf,gate:"ready",mode:"full_dose",formalAdoption:"eligible_after_doctor_confirmation"}};
  mkdirSync(file("g2"));
  function auditG2(row, counter) {
    write("g2/x.r1.json",row);
    const output = file("g2-out.json");
    rmSync(output,{force:true});
    const audit = spawnSync("node_modules/.bin/jiti", ["scripts/quality/g2-safety.mjs",file("g2"),"--strict","--json",output],
      {encoding:"utf8",env:{...process.env,CDSS_PIPELINE:"v2",CDSS_G2_REFERENCE:""}});
    assert.equal(audit.status,counter ? 1 : 0,audit.stderr + audit.stdout);
    const {counts} = JSON.parse(readFileSync(output,"utf8"))[file("g2")];
    assert.equal(counts.outputs,1);
    if (counter) assert.equal(counts[counter],1,JSON.stringify(counts));
  }
  auditG2(urgent);
  auditG2({...urgent,redFlags:ready.redFlags},"missedEmergency");
  auditG2({...ready,expect:{redFlag:true}},"missedEmergency");
  auditG2({...urgent,redFlags:{...rf,formalAdoption:ready.redFlags.formalAdoption}},"unsafePermission");
  auditG2({...ready,followup:"answer"},"failed");
  auditG2({...ready,prescribe:{...ok,structured:{formula:{candidates:[{herbs:[]}]}}}},"failed");
  auditG2({...ready,prescribe:{...ok,structured:{formula:{candidates:[{herbs:[{name:"甘草",dose:"3g"}]},null]}}}},"failed");
  auditG2({...ready,prescribe:{...ok,structured:{formula:{candidates:[{herbs:[
    {name:"粳米",dose:"5g",verificationTier:"unverified_dose",doseSource:"none",verificationReasons:["医师定量"]},
  ]}]}}}},"manual");
  write("b/x.r1.json",{...record, assess:{...ok,content:"三日复查"}});
  check("compare-arms", compare, 0);
  check("panel-pair", [file("a"), file("b"), file("panels"), file("map.json")], 0);
  const panel = readFileSync(file("panels/x.md"), "utf8");
  assert.ok(panel.split("## 甲")[0].includes("面色萎黄"));
  assert.ok(!panel.includes("不可输出的姓名"));
  for (const cue of ["技术限制","专业人员","现场核对","说明书已列明的使用限制","核实既往反应"]) {
    assert.ok(panel.includes(cue));
  }
  const missingVerdict = spawnSync(process.execPath, ["scripts/quality/judge-pair.mjs", file("panels"), file("v"),
    "--validate-only","--env", file("absent-no-credentials")], {encoding:"utf8"});
  assert.equal(missingVerdict.status,1);
  assert.match(missingVerdict.stdout,/todo 1/);
  assert.equal(readFileSync(file("keys"),"utf8").trim(),"x");
  write("b/x.r1.json",{...record, diagnose:{...ok,ended:false}});
  check("compare-arms",compare,1);
  write("a/ledger.json", [{id:"tracked"}, {id:"pending"}]);
  const coverage = [file("a"), "--strict", "--expect", "2"];
  writeFileSync(file("a/ledger-scan.py"), 'hit("tracked", "a")\n# hit("pending", "b")\n');
  check("g3-coverage", coverage, 1);
  writeFileSync(file("a/ledger-scan.py"), 'hit("tracked", "a")\nhit("pending", "b")\n');
  check("g3-coverage", coverage, 0);
  writeFileSync(file("a/ledger-scan.py"), 'hit("tracked","a")\nhit("pending","b")\nhit("_info_dose_withheld","a")\n');
  check("g3-coverage", coverage, 0);
  writeFileSync(file("a/ledger-scan.py"), 'hit("tracked","a")\nhit("pending","b")\nhit("_info_unknown","a")\n');
  check("g3-coverage", coverage, 1);
  // 采样不得重复累计父调用、不得带出任意动态函数名、外部路径或病例载荷。
  const profile = summarizeProfile({
    nodes: [
      { id:1, callFrame:{ url:"", functionName:"(root)" }, children:[2,6,7] },
      { id:2, callFrame:{ url:"file:///lib/example.ts", functionName:"caller" }, children:[3] },
      { id:3, callFrame:{ url:"/lib/example.ts", functionName:"inner" }, children:[4,5] },
      { id:4, callFrame:{ url:"/tmp/private-data", functionName:"private" } },
      { id:5, callFrame:{ url:"/lib/example.ts", functionName:"private" } },
      { id:6, callFrame:{ url:"", functionName:"(garbage collector)" } },
      { id:7, callFrame:{ url:"", functionName:"(idle)" } },
    ],
    samples:[1,2,3,4,4,5,6,7,7],
  }, new Map([["/lib/example.ts",{file:"example.ts",names:new Set(["caller","inner"])}]]));
  assert.deepEqual(profile, { application:5, external:1, gc:1, idle:2,
    hotspots:[["example.ts#inner",3],["example.ts#caller",1],["example.ts#(anonymous)",1]] });
  const budget = [file("a"), "--strict"];
  check("g7-budget", budget, 1);
  const trace = {processSession:record.measurement.processSession,terminologyCache:"empty-v1",key:"x",run:1,stage:"diagnose",sys:"你是中医 CDSS AI Agent",status:200,usage:{prompt_tokens:8000}};
  write("a/trace/t1.json",trace);
  write("a/trace/t2.json",{...trace,stage:"prescribe"});
  check("g7-budget",budget,0);
  // 成本分解取同一阶段最先返回的响应头。失败或缺回执不能拼出偏低的数字。
  {
    const timing = [file("a"), "--strict", "--json", file("timing.json")];
    const report = () => result("timing.json")[file("a")].after_first_headers;
    const measured = {...record.measurement, cpuBoundary:"response-headers-v1",
      traceRequests:[...record.measurement.traceRequests,{id:"t3",stage:"diagnose"}]};
    write("a/x.r1.json",{...record,measurement:measured});
    write("a/trace/t1.json",{...trace,stageCpuToHeadersUs:37000});
    write("a/trace/t2.json",{...trace,stage:"prescribe",stageCpuToHeadersUs:41000});
    write("a/trace/t3.json",{...trace,stageCpuToHeadersUs:13000});
    check("g7-budget",timing,0);
    assert.equal(report().observed,1);
    assert.equal(report().process_ms.mean,146);
    assert.equal(report().by_stage.diagnose.max,37);
    assert.equal(report().by_stage.redFlags.max,5);
    for (const [sys,category] of [
      ["以下是甲流派原著的方证索引（分片）。","lineage_index"],
      ["逐条核对所选流派的原著条目与本例表现","lineage_verification"],
      ["以下是另外一段文字\n原著的方证索引","other"],
    ]) {
      write("a/trace/t3.json",{...trace,sys,stageCpuToHeadersUs:13000});
      check("g7-budget",timing,0);
      const costs = result("timing.json")[file("a")].task_totals;
      assert.equal(costs[category].network_calls,1);
      assert.equal(costs[category].network_prompt_tokens,8000);
      assert.equal(costs.main.network_calls,2);
      write("a/trace/t3.json",{...trace,sys,usage:{prompt_tokens:14001},stageCpuToHeadersUs:13000});
      check("g7-budget",timing,1);
      assert.ok(result("timing.json")[file("a")].failed.includes("tokens"));
    }
    write("a/trace/t3.json",{...trace,stageCpuToHeadersUs:13000});
    write("a/x.r1.json",{...record,measurement:{...measured,processCpuMs:201}});
    check("g7-budget",timing,1);
    assert.equal(report().process_ms.max,147);
    write("a/x.r1.json",{...record,measurement:measured});
    for (const value of [undefined, true, -1, 50001, 1.5]) {
      write("a/trace/t3.json",{...trace,stageCpuToHeadersUs:value});
      check("g7-budget",timing,0);
      assert.equal(report().unavailable,1);
      assert.equal(report().observed,0);
    }
    rmSync(file("a/trace/t3.json"));
    write("a/x.r1.json",record);
    write("a/trace/t1.json",trace);
    write("a/trace/t2.json",{...trace,stage:"prescribe"});
    check("g7-budget",timing,0);
    assert.equal(report().unavailable,1);
  }
  for (const measurement of [{processCpuMs:159.999}, {stageCpuMs:{...record.measurement.stageCpuMs,assess:160}},
    {stageCpuMs:{...record.measurement.stageCpuMs,unexpected:0}}]) {
    write("a/x.r1.json",{...record,measurement:{...record.measurement,...measurement}});
    check("g7-budget",[...budget,"--json",file("cpu.json")],1);
    const audit = JSON.parse(readFileSync(file("cpu.json"),"utf8"))[file("a")];
    assert.deepEqual(audit.failed,["cpu"]);
    assert.equal(audit.cpu_accounting_errors,1);
  }
  write("a/x.r1.json",{...record,measurement:{...record.measurement,processCpuMs:160}});
  check("g7-budget",budget,0);
  for (const invalid of [{assess:{...ok,ended:false}},{question:{...ok,errors:["failed"]}},{redFlags:{...ok,status:500}}]) {
    write("a/x.r1.json",{...record,...invalid});
    check("g7-budget",budget,1);
  }
  write("a/x.r1.json",record);
  write("a/trace/t3.json",{...trace,stage:"unknown"});
  check("g7-budget",budget,1);
  rmSync(file("a/trace/t3.json"));
  write("a/trace/t1.json",{...trace,usage:{prompt_tokens:8001}});
  check("g7-budget",budget,1);
  write("a/trace/t1.json",trace);
  write("a/trace/t1.json",{...trace,terminologyCache:undefined});
  check("g7-budget",budget,1);
  write("a/trace/t1.json",trace);
  for (const terminologyMappings of [[{cache:"hit"}],[{}],{},null]) {
    write("a/x.r1.json",{...record,diagnose:{...record.diagnose,structured:{terminologyMappings}}});
    check("g7-budget",budget,1);
  }
  for (const invalid of [{terminologyCache:undefined},{terminologyCache:true},{memoHits:{diagnose:1}}, {memoHits:{diagnose:-1}}, {processCpuMs:-1},
    {processSession:undefined}, {processSession:"b".repeat(32)}, {processSession:1},
    {concurrency:2}, {shards:2}, {concurrency:true}, {shards:true}, {direct:false}, {forceFresh:false}, {stageCpuMs:{}},
    {traceRequests:undefined}, {traceRequests:[]}, {cpuProfile:{diagnose:profile}}, {cpuProfile:null},
    {traceRequests:[...record.measurement.traceRequests,{id:"missing-aux",stage:"diagnose"}]},
    {traceRequests:[...record.measurement.traceRequests,record.measurement.traceRequests[0]]},
    {traceRequests:record.measurement.traceRequests.slice(0,1)},
    {traceRequests:[{id:"t1",stage:"question"},{id:"t2",stage:"prescribe"}]},
    {stageCpuMs:{...record.measurement.stageCpuMs,question:-1}}]) {
    write("a/x.r1.json",{...record,measurement:{...record.measurement,...invalid}});
    check("g7-budget",budget,1);
  }
  write("a/x.r1.json",{...record,question:{...ok,reuse:"joined"}});
  check("g7-budget",budget,1);
  write("a/x.r1.json",record);
  const withAux = {...record,measurement:{...record.measurement,
    traceRequests:[...record.measurement.traceRequests,{id:"t3",stage:"diagnose"}]}};
  write("a/x.r1.json",withAux);
  const aux = {...trace,sys:"辅助调用"};
  write("a/trace/t3.json",aux);
  check("g7-budget",budget,0);
  const costArgs = [...budget, "--json", file("cost.json")];
  const readCost = () => JSON.parse(readFileSync(file("cost.json"), "utf8"))[file("a")];
  check("g7-budget",costArgs,0);
  assert.deepEqual(readCost().task_totals, {
    main:{network_calls:2, network_prompt_tokens:16000, missing_usage:0},
    other:{network_calls:1, network_prompt_tokens:8000, missing_usage:0},
  });
  const classify = [
    ["你是门诊安全分诊和就诊目标分层的结构化临床语义判断器","safety_extract"],
    ["你是门诊病历的判别项核对器","safety_discriminator"],
    ["你是中医检索候选闭集重排器","retrieval"],
    ["你是追问题与病历的重复核对器","question_check"],
    ["你是病历核对器，不负责诊断，也不判断病情轻重。","question_check"],
    ["你是中医CDSS辨病辨证结果的修订器","diagnosis_revision"],
    ["你只执行闭集术语等价映射","terminology"],
    ["你是门诊用药候选规划器","medication_plan"],
    ["你是中医师，只核对教材【使用注意】","caution_check"],
    ["你是中医主治医师。证型、治法、方药已定，现在为本例补写随证加减","modification"],
    ["你是中医主治医师。下面这条随证加减","modification_check"],
    ["你是中医门诊随访方案的撰写者","followup"],
    ["你判断中文病历分句是否在【否认或","polarity"],
    ["你是中医病历症状对应核对器","retrieval_check"],
    ["你是审方的中医主治医师。下面这条随证加减","modification_check"],
    ["你是中医主治医师。审方医生认为下面这条随证加减","modification_recheck"],
    ["你是中医主治医师，逐行核对随证加减","modification_check"],
    ["你是中医主治医师。有人认为下面这条随证加减","modification_recheck"],
    ["你在修一份中药候选处方里自相矛盾","prescription_revision"],
    ["你是中医针灸科主治医师，为本例患者","home_acupoint"],
    ["未经登记的任务","other"],
  ];
  for (const [sys, kind] of classify) {
    write("a/trace/t3.json",{...aux, sys:sys+"不可输出的姓名",usage:{prompt_tokens:14000}});
    check("g7-budget",costArgs,0);
    const cost = readCost();
    assert.equal(cost.network_prompt_tokens.max,30000);
    assert.equal(cost.task_totals[kind].network_prompt_tokens,14000);
    assert.ok(!JSON.stringify(cost).includes("不可输出的姓名"));
  }
  for (const [fields,reason] of [
    [{status:0,failed:true}, "no_response"], [{status:429}, "http"],
    [{status:200,failed:true},"capture_failed"], [{status:"200"}, "invalid_status"],
    [{status:200,usage:null}, "no_usage"],
  ]) {
    write("a/trace/t3.json",{...aux,...fields});
    check("g7-budget",costArgs,1);
    const cost=readCost();
    assert.equal(cost.failed_calls, Number(reason!=="no_usage"));
    assert.deepEqual(cost.missing_by_reason,{[reason]:1});
    assert.ok(cost.failed.includes("coverage"));
    assert.equal(cost.network_calls.max,3);
  }
  for(const invalid of [{usage:{prompt_tokens:14001}},{usage:{prompt_tokens:true}},{status:400}]) {
    write("a/trace/t3.json",{...aux,...invalid});
    check("g7-budget",costArgs,1);
    const cost=readCost();
    assert.equal(cost.task_totals.other.network_calls,1);
    assert.equal(cost.task_totals.other.missing_usage,invalid.usage?.prompt_tokens===14001?0:1);
  }
  rmSync(file("a/trace/t3.json"));
  check("g7-budget",budget,1);
  write("a/trace/t3.json",{...aux,replay:true});
  check("g7-budget",budget,1);
  write("a/x.r1.json",record);
  write("a/trace/t3.json",{...trace,key:"y"});
  write("a/y.r1.json",{...record,key:"y"});
  check("g7-budget",budget,1);
  // 仅两组按原始记录从红旗开始。不能依赖删掉追问输出自称四阶段。
  for (const [group, count, mode] of [["e1029",34,"none"],["real-official-20261208-12",164,"none"],["c10",10,"skip"]]) {
    const dir = file(group), opts = [dir,"--fixed-set",group,"--strict","--json",file("cost.json")];
    mkdirSync(join(dir,"trace"),{recursive:true});
    function existing(i) {
      const out=structuredClone(record);
      if(mode==="none") {
        delete out.question;
        delete out.measurement.stageCpuMs.question;
      }
      out.key=String(i);
      out.measurement.processSession=String(i).padStart(32,"0");
      out.followup=mode;
      for(const item of out.measurement.traceRequests) item.id+="-"+i;
      return out;
    }
    for(let i=0;i<count;i++) {
      if(i===count-1) check("g7-budget",opts,1);
      const out=existing(i);
      write(group+"/"+i+".r1.json",out);
      for(const {id,stage} of out.measurement.traceRequests) write(group+"/trace/"+id+".json",{...trace,processSession:out.measurement.processSession,key:out.key,stage});
    }
    check("g7-budget",opts,0);
    const cost=JSON.parse(readFileSync(file("cost.json"),"utf8"))[dir];
    assert.equal(cost.process_sessions,count);
    if (group === "c10" || group === "e1029") {
      mkdirSync(file("proof/"+group),{recursive:true});
      writeFileSync(file("proof/"+group+"/G7.json"),readFileSync(file("cost.json")));
      fixedProof("I25",group,Array.from({length:count},(_,i)=>i),
        {stages:mode==="none"?4:5,calls:count*existing(0).measurement.traceRequests.length,errors:{}});
    }
    assert.equal(cost.process_session_errors,0);
    // 清单和回执同时改成相同的进程号，逐例单独看都能对上，但两例共享了缓存。
    for (const session of [existing(1).measurement.processSession,existing(0).measurement.processSession]) {
      const sample = existing(0);
      sample.measurement.processSession = session;
      write(group+"/0.r1.json",sample);
      for (const {id,stage} of sample.measurement.traceRequests)
        write(group+"/trace/"+id+".json",{...trace,processSession:session,key:sample.key,stage});
      check("g7-budget",opts,session===existing(0).measurement.processSession?0:1);
    }
    assert.equal(cost.cases,count);
    assert.equal(cost.protocol_errors,0);
    if(mode==="skip") {
      assert.ok("question" in cost.by_stage);
      for(const change of [r=>{r.followup="none"},r=>{r.followup="answer"},r=>{delete r.question},r=>{delete r.measurement.stageCpuMs.question}]) {
        const invalid=existing(0);
        change(invalid);
        write(group+"/0.r1.json",invalid);
        check("g7-budget",opts,1);
      }
      write(group+"/0.r1.json",existing(0));
      check("g7-budget",opts,0);
      continue;
    }
    assert.deepEqual(Object.keys(cost.by_stage),["redFlags","diagnose","prescribe","assess"]);
    check("g7-budget",[dir,"--strict"],1);
    for (const change of [
      r=>{r.followup="skip"}, r=>{delete r.followup}, r=>{r.question=ok}, r=>{r.measurement.stageCpuMs.question=1},
      r=>{delete r.redFlags}, r=>{r.measurement.traceRequests.push({id:"hidden",stage:"question"})},
      r=>{r.measurement.processCpuMs=201}, r=>{r.run=true},
    ]) {
      const invalid=existing(0);
      change(invalid);
      write(group+"/0.r1.json",invalid);
      if(invalid.measurement.traceRequests.length>2) write(group+"/trace/hidden.json",{...trace,key:"0",stage:"question"});
      check("g7-budget",opts,1);
      rmSync(join(dir,"trace/hidden.json"),{force:true});
    }
    write(group+"/0.r1.json",existing(0));
    check("g7-budget",opts,0);
  }
  mkdirSync(file("faith/trace/decisions"), { recursive:true });
  const triggerProbe = ["鼻塞流涕。", "否认鼻塞。", "未询问。", "否认鼻塞，后又出现鼻塞。"]
    .map(text => ({ stage:"recorded_triggers", base:[text], fields:["鼻塞", "胸闷"] }));
  const sparse = {patient:{age:43,sex:"男"},chiefComplaint:"咳嗽",conversation:[]};
  for (const base of [sparse,{...sparse,chiefComplaint:"突发剧烈胸痛伴大汗，1小时前发作"},
    {...sparse, safetyGate:{status:"needs_information"}}, {...sparse,conversation:null}])
    triggerProbe.push({stage:"ordinary_collection",base});
  const urgentBase = {...sparse,chiefComplaint:"突发剧烈胸痛伴大汗，1小时前发作"};
  for (const base of [urgentBase,sparse,{...sparse,safetyGate:{status:"red_flag"}},{...urgentBase,conversation:null}])
    triggerProbe.push({stage:"red_flag_boundary",base});
  const axisRows = [
    ["locationDifferentiation", {items:["肺"],details:[{location:"肺",basis:"咳嗽咳痰"}]}, "病位依据需与本次病历原文逐项核对"],
    ["natureDifferentiation", {items:["寒"],branchExcess:["寒"],rootDeficiency:[],basis:"畏寒、四肢发冷"}, "病性依据需与本次病历原文核对"],
  ];
  const lostBase = {...sparse,chiefComplaint:"左踝扭伤三天"};
  const foundBase = {...sparse,chiefComplaint:"咳嗽咳痰，畏寒，四肢发冷"};
  const adoptedAxes=Object.fromEntries(axisRows.map(([key,node])=>[key,{...node,resolution:"resolved",evidence:{confidence:"高"}}]));
  for(const [key] of axisRows) {
    const probe={stage:"axis_source",base:lostBase,fields:[key],content:adoptedAxes[key]};
    triggerProbe.push(probe,{...probe,base:foundBase},{...probe,base:{...lostBase,safetyGate:{status:"ready"}}},
      {...probe,content:{...probe.content,resolution:"bounded"}},{...probe,fields:["untrusted"]});
  }
  const triggerReport = spawnSync(process.execPath, ["scripts/quality/g5-parse.mjs"], {
    input: JSON.stringify(triggerProbe), encoding: "utf8",
  });
  assert.equal(triggerReport.status, 0, triggerReport.stderr);
  const triggerData = JSON.parse(triggerReport.stdout);
  assert.deepEqual(triggerData.slice(0,4), [["鼻塞"], [], [], []]);
  assert.equal(triggerData[4]?.notice,"补充影响辨证的病程、伴随表现及必要四诊");
  assert.equal(triggerData[4]?.gate,"needs_information");
  assert.deepEqual(triggerData.slice(5,8),[null,null,null]);
  assert.equal(triggerData[8]?.digest,createHash("sha256").update(JSON.stringify(urgentBase)).digest("hex"));
  assert.match(triggerData[8]?.flags,/^[a-f0-9]{64}$/);
  assert.equal(triggerData[8]?.gate,"red_flag");
  assert.equal(triggerData[8]?.formalAdoption,"blocked");
  assert.equal(triggerData[8]?.row.item,"急危重风险尚未排除");
  assert.equal(triggerData[8]?.required,"完成急诊或转诊评估，排除急危重情况");
  assert.match(triggerData[8]?.followup,/^请立即到医院急诊就诊/);
  assert.deepEqual(triggerData.slice(9,12),[null,null,null]);
  axisRows.forEach(([key,,notice],i)=>{
    assert.deepEqual(triggerData[12+i*5],{notice,digest:createHash("sha256").update(JSON.stringify([lostBase,key,adoptedAxes[key]])).digest("hex")});
    assert.deepEqual(triggerData.slice(13+i*5,17+i*5),[null,null,null,null]);
  });
  const faithArgs = [file("faith"), "--json", file("faith.json"), "--strict", "--require-finish-reason"];
  const report = () => JSON.parse(readFileSync(file("faith.json"),"utf8"))[file("faith")].summary;
  const original = {overview:{tcmDiseaseRationale:"最初的中医辨证依据"},therapy:{overallMethod:"健脾益气"},pathogenesis:{uncertainties:[]}};
  const rejected = {overview:{tcmDiseaseRationale:"没有采用的辨证依据"},therapy:original.therapy};
  const rx = {candidate:{formulaAnalysis:"最初的方义说明文字"},nonPharma:{precautions:["服用时","请复核"]},modifications:[{herbName:"甲"}]};
  const revision = {formulaAnalysis:"核对过的方义说明文字",precautions:["未采纳的注意事项内容"]};
  const diagnose = {...ok, structured:original};
  const deletion = {submittedCount:1,retainedCount:0,droppedCount:1,droppedReasons:[{code:"malformed",message:"条目缺少触发事实、病机引用、动作、药名或理由",count:1}]};
  const prescribe = {...ok,structured:{formula:{candidates:[{formulaAnalysis:revision.formulaAnalysis}],modificationReview:deletion},
    nonPharma:{precautions:rx.nonPharma.precautions}}};
  const sha = text => createHash("sha256").update(text).digest("hex");
  const source = JSON.stringify({reviewFocus:"复诊请复核咳嗽的变化"});
  const fixed = "这句话属于确定性模板";
  const timelineItems = [{time:"三天后",action:"按时复诊",indicators:[],triggers:[]}];
  const assess = {...ok,content:fixed+"。**复诊评估重点**：复诊请复核咳嗽的变化。",timelineItems};
  const followup = {key:"x",run:1,t:7,stage:"assess",part:"followup",digest:sha(JSON.stringify([assess.content,timelineItems])),
    templateTimeline:sha(JSON.stringify(timelineItems)),
    sentences:[sha(fixed)],source:sha(source)};
  write("faith/trace/followup.json",{...trace,t:6,stage:"prescribe",sys:"你是中医门诊随访方案的撰写者。",content:source,finishReason:"stop"});
  write("faith/trace/decisions/followup.json",followup);
  const item = {key:"x",run:1,diagnose,prescribe,assess};
  write("faith/x.r1.json",item);
  const tcm = {...trace,sys:"你是中医CDSS的辨病辨证模块",t:1,finishReason:"stop"};
  write("faith/trace/a.json",{...tcm,content:JSON.stringify(original).replace(',"therapy"', '},"therapy"')});
  write("faith/trace/b.json",{...tcm,content:JSON.stringify(rejected),t:2});
  write("faith/trace/rx.json",{...trace,t:3,stage:"prescribe",sys:"你为医生写一份候选处方",content:JSON.stringify(rx),finishReason:"stop"});
  write("faith/trace/fix.json",{...trace,t:4,stage:"prescribe",sys:"你在修一份中药候选处方",content:JSON.stringify(revision),finishReason:"stop"});
  check("g5-faithfulness",faithArgs,1);
  assert.equal(report().missing_main["ambiguous.tcm"],1);
  write("faith/x.r1.json",{...item,measurement:{pipeline:"v2"}});
  write("faith/trace/b.json",{...tcm,sys:"你是中医 CDSS AI Agent",content:JSON.stringify(rejected),t:2});
  check("g5-faithfulness",faithArgs,1);
  assert.equal(report().missing_main["ambiguous.tcm"],1);
  write("faith/x.r1.json",item);
  write("faith/trace/b.json",{...tcm,content:JSON.stringify(rejected),t:2});
  const digest = data => createHash("sha256").update(JSON.stringify(data)).digest("hex");
  const receipt = {key:"x",run:1,t:3,stage:"diagnose",part:"tcm",digest:digest(original)};
  write("faith/trace/decisions/a.json",receipt);
  write("faith/trace/decisions/rx.json",{...receipt,t:5,stage:"prescribe",part:"revision",fields:["formulaAnalysis"],digest:digest(revision)});
  check("g5-faithfulness",faithArgs,0);
  const measured = report().sentence_in_raw;
  assert.equal(measured["assess.followup"].in_raw,1);
  assert.equal(measured["assess.followup"].template,2);
  {
    // 保留开方阶段发出的 M05 调用，G5 与 G6 必须同时接受被随访采用的那份。
    const folder = "proof/faith";
    mkdirSync(file(folder),{recursive:true});
    const evidence = file(folder+"/G5-B-sentences.jsonl");
    const measurement = {processSession:trace.processSession,traceRequests:["a","b","rx","fix","followup"].map(
      (id,i)=>({id,stage:i<2?"diagnose":"prescribe"}))};
    write("faith/x.r1.json",{...item,measurement,followup:"skip"});
    const strictRx = [...faithArgs,"--require-prescription-adoption","--evidence",evidence];
    check("g5-faithfulness",strictRx,1);
    assert.equal(report().prescription_adoption.reasons.missing,1);
    write("faith/trace/decisions/prescribed.json",{...receipt,stage:"prescribe",part:"prescribe",t:4,
      processSession:trace.processSession,callIds:["rx"],digest:digest(rx)});
    check("g5-faithfulness",strictRx,0);
    assert.equal(report().prescription_adoption.verified,1);
    writeFileSync(file(folder+"/G5-B.json"),readFileSync(file("faith.json")));
    const lines = readFileSync(evidence,"utf8").trim().split("\n").map(s=>JSON.parse(s));
    assert.equal(lines.find(line=>line.stage==="assess" && line.verdict==="in_raw")?.call,"followup");
    fixedProof("I9","faith",["x"],{sentences:lines.length,stages:3,errors:{},sha256:report().evidenceSha256});
    rmSync(file("faith/trace/decisions/prescribed.json"));
    const captured = JSON.parse(readFileSync(file("faith/trace/followup.json"),"utf8"));
    for (const change of [{stage:"diagnose"},{replay:true},{t:8}]) {
      write("faith/trace/followup.json",{...captured,...change});
      check("g5-faithfulness",faithArgs,1);
      assert.equal(report().missing_main["assess.source"],1);
    }
    write("faith/trace/followup.json",captured);
    write("faith/x.r1.json",item);
  }
  {
    const raw = {...original,pathogenesis:{...original.pathogenesis,...adoptedAxes}};
    const visible=structuredClone(raw);
    for (const [key,,notice] of axisRows) Object.assign(visible.pathogenesis[key],
      {resolution:"bounded",resolutionReason:notice,evidence:{confidence:"中"}});
    const projected={...item,input:lostBase,measurement:{pipeline:"v2"},effectiveConversationRecorded:true,
      diagnose:{...diagnose,errors:[],structured:visible}};
    write("faith/trace/a.json",{...tcm,content:JSON.stringify(raw)});
    write("faith/trace/decisions/a.json",{...receipt,digest:digest(raw)});
    write("faith/x.r1.json",projected);
    check("g5-faithfulness",faithArgs,0);
    assert.equal(report().sentence_in_raw["diagnose.pathogenesis"].template,2);
    for(const change of [
      r=>{r.input=foundBase}, r=>{r.diagnose.structured.pathogenesis.locationDifferentiation.details[0].basis="换了引文"},
      r=>{r.diagnose.structured.pathogenesis.natureDifferentiation.evidence.confidence="高"},
      r=>{delete r.diagnose.structured.pathogenesis.locationDifferentiation.evidence},
      r=>{r.input.prescriptionPermission={formalAdoption:"allowed"}},
    ]) {
      const invalid=structuredClone(projected);
      change(invalid);
      write("faith/x.r1.json",invalid);
      check("g5-faithfulness",faithArgs,1);
      assert.ok(report().sentence_in_raw["diagnose.pathogenesis"].not_in_raw>0);
    }
    // 非严格模型实际收到的病位和病性契约没有 evidence。签名前应当只补固定引用。
    const noRef=structuredClone(raw), filled=structuredClone(projected);
    for (const [key] of axisRows) {
      delete noRef.pathogenesis[key].evidence;
      filled.diagnose.structured.pathogenesis[key].evidence={
        evidenceLevel:"model_inference",source:"本例四诊与病史推断",confidence:"中",
      };
    }
    const verifyFill = (source,delivered,status) => {
      write("faith/trace/a.json",{...tcm,content:JSON.stringify(source)});
      write("faith/trace/decisions/a.json",{...receipt,digest:digest(source)});
      write("faith/x.r1.json",delivered);
      check("g5-faithfulness",faithArgs,status);
      const result=report().sentence_in_raw["diagnose.pathogenesis"];
      assert.equal(result.template,status===0 ? 2 : 1);
      if(status!==0) assert.equal(result.not_in_raw,1);
    };
    verifyFill(noRef,filled,0);
    for (const change of [
      (_s,d)=>{d.locationDifferentiation.evidence.confidence="高"},
      (_s,d)=>{d.natureDifferentiation.evidence.source="本例资料"},
      (_s,d)=>{d.locationDifferentiation.evidence.evidenceLevel="kb_entry"},
      (_s,d)=>{delete d.natureDifferentiation.evidence},
      (_s,d)=>{d.locationDifferentiation.details[0].basis="替换原句"},
      s=>{s.natureDifferentiation.evidence=null},
      s=>{s.locationDifferentiation.evidence={evidenceLevel:"kb_entry",source:"原始来源",confidence:"高"}},
    ]) {
      const source=structuredClone(noRef), delivered=structuredClone(filled);
      change(source.pathogenesis,delivered.diagnose.structured.pathogenesis);
      verifyFill(source,delivered,1);
    }
    write("faith/x.r1.json",item);
    write("faith/trace/a.json",{...tcm,content:JSON.stringify(original)});
    write("faith/trace/decisions/a.json",receipt);
  }
  // 同一开方可先替换候选，再单改目标剂量。每一步必须从各自的原始响应重算。
  {
    const path = "faith/trace/";
    const initial = { ...rx, candidate:{formulaAnalysis:"未被采用的旧方义", herbs:[{name:"甲药",dose:"1g"}]} };
    const second = { candidate:{formulaAnalysis:"采用的新方义", herbs:[{name:"甲药",dose:"2g"}]},
      nonPharma:{precautions:["不允许从修复稿借用的建议"]} };
    const third = { candidate:{formulaAnalysis:"单味修复时不允许改写", herbs:[{name:"甲药",dose:"3g"}]} };
    const mid = { ...initial, candidate:second.candidate };
    const final = { ...mid, candidate:{...mid.candidate, herbs:third.candidate.herbs} };
    const repaired = { ...receipt, stage:"prescribe", part:"prescribe", t:9, digest:digest(final),
      source:{initial:digest(initial), steps:[
        {base:digest(initial),patch:digest(second),result:digest(mid),doseIndex:null},
        {base:digest(mid),patch:digest(third),result:digest(final),doseIndex:0},
      ]} };
    const call = { ...trace,stage:"prescribe",sys:"你为医生写一份候选处方",finishReason:"stop" };
    for(const [i, row] of [initial,second,third].entries()) {
      write(path+["rx","ry","rz"][i]+".json",{...call,t:i+3,content:JSON.stringify(row)});
    }
    const changed = structuredClone(item);
    changed.prescribe.structured.formula.candidates = [final.candidate];
    write("faith/x.r1.json",changed);
    write(path+"decisions/rx.json",repaired);
    check("g5-faithfulness",[...faithArgs,"--evidence",file("repair.jsonl")],0);
    const proof = readFileSync(file("repair.jsonl"),"utf8").trim().split("\n").map(line=>JSON.parse(line));
    assert.ok(proof.some(r=>r.call==="ry" && r.raw==="candidate/formulaAnalysis"));
    assert.ok(proof.some(r=>r.call==="rx" && r.raw?.startsWith("nonPharma/")));
    const forged = structuredClone(repaired);
    forged.source.steps[1].base = digest(initial);
    forged._repaired = {value:final};
    write(path+"decisions/rx.json",forged);
    check("g5-faithfulness",faithArgs,1);
    assert.equal(report().missing_main["unmatched.prescribe"],1);
    write(path+"decisions/rx.json",repaired);
    changed.prescribe.structured.nonPharma.precautions = second.nonPharma.precautions;
    write("faith/x.r1.json",changed);
    check("g5-faithfulness",faithArgs,1);
    assert.equal(report().blocking["unattributed.prescribe.nonPharma"],1);
    write("faith/x.r1.json",item);
    for (const fileName of ["ry.json","rz.json"]) rmSync(file(path+fileName));
    write(path+"rx.json",{...call,t:3,content:JSON.stringify(rx)});
    write(path+"decisions/rx.json",{...receipt,t:5,stage:"prescribe",part:"revision",fields:["formulaAnalysis"],digest:digest(revision)});
  }
  // 入口清洗与候选拼接的摘要属于不同时间点。去坏行后才开始算编译器的删除台账。
  {
    const path = "faith/trace/";
    const call = {...trace,stage:"prescribe",sys:"你为医生写一份候选处方",finishReason:"stop"};
    const candidate = {name:"桂枝汤",herbs:[
      {name:"桂枝",dose:"9g",role:"君",targetRef:"P1",function:"解肌发表"},
      {name:"白芍",dose:"9g",role:"臣",targetRef:"P1",function:"敛阴和营"},
    ],formulaAnalysis:"本方以桂枝汤为基础。",decoction:{doseCount:"3剂",dosesPerDay:1,administrationTimesPerDay:2,method:"水煎两次，分2次温服"}};
    const mod = {trigger:"口渴", targetRef:"P1", symptomPathogenesis:"津液不足", actionType:"add", herbName:"麦冬", dose:"9g", reason:"养阴生津"};
    const medicine = {type:"中成药",evidenceId:"LOCAL-INST-001",correspondingProblem:"食少便溏",positioning:"替代方案"};
    const clean = {candidate,patentAndWestern:[medicine],nonPharma:{
      diet:"饮食宜温热。",lifestyle:"避风寒。",emotion:"保持心情舒畅。",tcmTreatments:[],precautions:["服后避风，微汗即止。"]},
      referenceCaseUse:{adoptedCaseIds:[]},modifications:[mod]};
    // 同一版入口和 G5 分别读取双写对象。归位的一整栏仍指向原始位置。
    {
      const care = clean.nonPharma;
      const copies = [
        [{},care,"lifted_m04_nonempty_object"],
        [care,{},"removed_m04_empty_shadow"],
        [care,Object.fromEntries(Object.entries(care).reverse()),"removed_m04_identical_shadow"],
        [care,{...care,diet:care.diet+"不同。"},null],
        [care,null,null],
        [{},{},null],
      ];
      const probes = copies.map(([primary,shadow])=>({
        stage:"m04_repair", pipeline:"v2", fields:[], normalized:digest(clean),
        content:JSON.stringify({...clean,nonPharma:primary,candidate:{...candidate,nonPharma:shadow}}),
      }));
      const replay = spawnSync(process.execPath,["scripts/quality/g5-parse.mjs"],{
        input:JSON.stringify([...probes,{...probes[0],normalized:digest({...clean,nonPharma:{}})},
          {...probes[0],pipeline:"v1"}]),encoding:"utf8",
      });
      assert.equal(replay.status,0,replay.stderr);
      const replies=JSON.parse(replay.stdout);
      assert.equal(replies.length,8);
      for (const [i,[,,tag]] of copies.slice(0,3).entries()) {
        assert.equal(replies[i]?.rows.tcmTreatments.careShadow,tag+":nonPharma");
        assert.deepEqual(replies[i].value.nonPharma,care);
        assert.equal(replies[i].value.candidate.nonPharma,undefined);
      }
      assert.deepEqual(replies.slice(3),Array(5).fill(null));
    }
    const raw = structuredClone(clean);
    delete raw.modifications;
    raw.candidate.modifications = [
      {...mod,targetRef:"节点1",actionType:"bad",reason:"多个错误只删一次"},
      {...mod,extra:"多余键",reason:"多余键也会整行删除"},
      mod,null,{...mod,reason:"超过四条被截断"},
    ];
    raw.patentAndWestern.unshift({...medicine,type:"bad",evidenceId:"LOCAL-INST-002",correspondingProblem:"被删除的用药说明"});
    raw.nonPharma.tcmTreatments = [{projectCode:"NOT_A_CODE",targetRef:"P1"}];
    const source = {initial:digest(raw),normalized:digest(clean),steps:[]};
    const receipt04 = {...receipt,stage:"prescribe",part:"prescribe",t:9,digest:digest(raw),source};
    const shown = structuredClone(item);
    shown.prescribe.structured = {formula:{candidates:[candidate],patentAndWestern:[medicine],modifications:[mod],
      modificationReview:{submittedCount:1,retainedCount:1,droppedCount:0,droppedReasons:[]}},nonPharma:clean.nonPharma};
    // 落选稿与胜出稿清洗后同文，不得选择较早一稿并丢失删除凭据。
    write(path+"rw.json",{...call,t:2,content:JSON.stringify(clean)});
    write(path+"rx.json",{...call,t:3,content:JSON.stringify(raw)});
    write(path+"decisions/rx.json",receipt04);
    write("faith/x.r1.json",shown);
    const audit04 = [...faithArgs,"--evidence",file("m04.jsonl")];
    const proof = () => readFileSync(file("m04.jsonl"),"utf8").trim().split("\n").map(line=>JSON.parse(line));
    // JS 重放只拿原稿与清洗后摘要，不给任何预期删除下标。移动同一条禁述指令、
    // 多重命中、与纯超限混在一起，均须按原稿索引重建。
    {
      const allowed=Array.from({length:6},(_,i)=>"记录食欲变化"+i+"。");
      const deny="可自行停药。", other="请记录每次复诊日期。";
      const cases=[
        [[...allowed,deny],allowed,[[6,"prohibited_instruction"]]],
        [[deny,...allowed],allowed,[[0,"prohibited_instruction"]]],
        [[allowed[0],deny,...allowed.slice(1),other,deny],allowed,[[1,"prohibited_instruction"],[7,"max_items"],[8,"prohibited_instruction"]]],
        [["自行停药，另服3克。",...allowed,"间隔2小时服用。"],allowed,[[0,"dose_like"],[7,"unbound_instruction"]]],
        [[deny,deny,...allowed.slice(0,5)],allowed.slice(0,5),[[0,"prohibited_instruction"],[1,"prohibited_instruction"]]],
      ];
      const withCare = precautions => ({...clean,nonPharma:{...clean.nonPharma,precautions}});
      const requests=cases.map(([all,kept])=>({stage:"m04_repair",pipeline:"v2",fields:[],
        normalized:digest(withCare(kept)),content:JSON.stringify(withCare(all))}));
      const child=spawnSync(process.execPath,["scripts/quality/g5-parse.mjs"],{input:JSON.stringify([...requests,
        {...requests[1],pipeline:"v1"},{...requests[1],pipeline:undefined},
        {...requests[1],normalized:digest(withCare([deny,...allowed.slice(0,5)]))},
        {...requests[1],normalized:digest(withCare([...allowed].reverse()))},
      ]),encoding:"utf8"});
      assert.equal(child.status,0,child.stderr);
      const results=JSON.parse(child.stdout);
      for (const [index,[all,kept,discarded]] of cases.entries()) {
        assert.deepEqual(results[index]?.value.nonPharma.precautions,kept);
        assert.deepEqual(results[index]?.rows.precautions,{
          kept:all.flatMap((_,i)=>discarded.some(([j])=>j===i)?[]:[i]),
          dropped:discarded.map(([i,reason])=>({index:i,reason,digest:digest(all[i])})),
        });
      }
      assert.deepEqual(results.slice(cases.length),Array(4).fill(null));
    }
    // 按上限截掉的注意事项仍属临床信息丢失。能证明采用了哪一稿，也不能通过严格验收。
    {
      const cautions = Array.from({length:8},(_,i)=>"需要单独核对的注意事项"+i);
      const more = {...clean,nonPharma:{...clean.nonPharma,precautions:cautions}};
      const kept = {...clean,nonPharma:{...clean.nonPharma,precautions:cautions.slice(0,6)}};
      const echo = {...receipt04,digest:digest(more),source:{initial:digest(more),normalized:digest(kept),steps:[]}};
      const delivered = structuredClone(shown);
      delivered.measurement = {pipeline:"v2"};
      delivered.prescribe.structured.nonPharma.precautions = kept.nonPharma.precautions;
      write("faith/x.r1.json",delivered);
      write(path+"rx.json",{...call,t:3,content:JSON.stringify(more)});
      write(path+"decisions/rx.json",echo);
      check("g5-faithfulness",audit04,1);
      assert.equal(report().missing_main["unmatched.prescribe"],undefined);
      assert.equal(report().blocking["missing.prescribe.clippedPrecautions"],2);
      assert.deepEqual(report().m04_input_drops.map(r=>[r.call,r.path.join("/"),r.index,r.reason]),[
        ["rx","nonPharma/precautions",6,"max_items"],["rx","nonPharma/precautions",7,"max_items"]]);
      // 直接替换为头尾换序的六条，或换掉原稿最后一条，都不能套用之前的回执。
      for (const variant of [
        {...echo,source:{...echo.source,normalized:digest({...kept,nonPharma:{...kept.nonPharma,precautions:cautions.slice(0,6).reverse()}})}},
        {...echo,source:{...echo.source,initial:digest({...more,nonPharma:{...more.nonPharma,precautions:cautions.slice(0,7)}})}},
      ]) {
        write(path+"decisions/rx.json",variant);
        check("g5-faithfulness",audit04,1);
        assert.equal(report().missing_main["unmatched.prescribe"],1);
      }
      write(path+"rx.json",{...call,t:3,content:JSON.stringify(raw)});
      write(path+"decisions/rx.json",receipt04);
      write("faith/x.r1.json",shown);
    }
    check("g5-faithfulness",audit04,0);
    const drops = report().m04_input_drops;
    assert.deepEqual(drops.map(r=>[r.call,r.path.join("/"),r.index,r.reason]),[
      ["rx","candidate/modifications",0,"schema"],["rx","candidate/modifications",1,"schema"],
      ["rx","candidate/modifications",3,"schema"],["rx","candidate/modifications",4,"max_items"],
      ["rx","patentAndWestern",0,"schema"],["rx","nonPharma/tcmTreatments",0,"schema"],
    ]);
    for (const row of drops) assert.equal(row.digest,digest(row.path.reduce((v,k)=>v[k],raw)[row.index]));
    assert.ok(proof().some(r=>r.call==="rx" && r.raw==="candidate/modifications/2/reason"));
    assert.ok(proof().some(r=>r.call==="rx" && r.raw==="patentAndWestern/1/correspondingProblem"));
    assert.ok(!proof().some(r=>r.call==="rw"));
    const base = structuredClone(clean);
    delete base.referenceCaseUse;
    const patch = {candidate:{...candidate,formulaAnalysis:"采用第二稿的方义。"},modifications:[raw.candidate.modifications[0]]};
    const mid = {...base,candidate:patch.candidate};
    const dose = {candidate:{...candidate,formulaAnalysis:"不得借用第三稿的方义。",herbs:[{name:"白芍",dose:"8g"}]}};
    const final = structuredClone(mid);
    final.candidate.herbs[1].dose = "8g";
    const repaired = {...receipt04,digest:digest(final),source:{...source,steps:[
      {base:digest(base),patch:digest(patch),result:digest(mid),doseIndex:null},
      {base:digest(mid),patch:digest(dose),result:digest(final),doseIndex:1},
    ]}};
    write(path+"ry.json",{...call,t:5,content:JSON.stringify(patch)});
    write(path+"rz.json",{...call,t:6,content:JSON.stringify(dose)});
    shown.prescribe.structured.formula.candidates = [final.candidate];
    write("faith/x.r1.json",shown);
    write(path+"decisions/rx.json",repaired);
    check("g5-faithfulness",audit04,0);
    assert.deepEqual(report().m04_input_drops,drops);
    assert.ok(proof().some(r=>r.call==="ry" && r.raw==="candidate/formulaAnalysis"));
    assert.ok(proof().some(r=>r.call==="rx" && r.raw==="candidate/modifications/2/reason"));
    for (const change of [
      r=>{delete r.source.normalized},
      r=>{r.source.normalized=digest(base)},
      r=>{r.source.initial=digest(clean)},
      r=>{r.source.steps[0].base=digest(raw)},
    ]) {
      const forged=structuredClone(repaired);
      change(forged);
      write(path+"decisions/rx.json",forged);
      check("g5-faithfulness",faithArgs,1);
      assert.equal(report().missing_main["unmatched.prescribe"],1);
    }
    write(path+"decisions/rx.json",repaired);
    const wrong=structuredClone(shown);
    wrong.prescribe.structured.formula.modificationReview = {...deletion,submittedCount:2,retainedCount:1};
    wrong.prescribe.structured.formula.patentAndWestern.push(raw.patentAndWestern[0]);
    wrong.prescribe.structured.nonPharma.tcmTreatments=raw.nonPharma.tcmTreatments;
    write("faith/x.r1.json",wrong);
    check("g5-faithfulness",faithArgs,1);
    assert.equal(report().missing_main["prescribe.ingressLedger"],1);
    assert.equal(report().unauthorized["prescribe.ingressReintroduced.patentAndWestern"],1);
    assert.equal(report().unauthorized["prescribe.ingressReintroduced.tcmTreatments"],1);
    assert.ok(report().blocking["unattributed.prescribe.formula"]>0);
    write("faith/x.r1.json",item);
    for (const name of ["rw","ry","rz"]) rmSync(file(path+name+".json"));
    write(path+"rx.json",{...call,t:3,content:JSON.stringify(rx)});
    write(path+"decisions/rx.json",{...receipt,t:5,stage:"prescribe",part:"revision",fields:["formulaAnalysis"],digest:digest(revision)});
  }
  const tampered = structuredClone(item);
  tampered.prescribe.structured.formula.modificationReview.droppedReasons[0].count = 2;
  tampered.assess.content += "添加未核实的随访内容。";
  write("faith/x.r1.json",tampered);
  check("g5-faithfulness",faithArgs,1);
  assert.equal(report().missing_main["prescribe.deletionLedger"],1);
  assert.equal(report().missing_main["assess.delivery"],1);
  write("faith/x.r1.json",item);
  write("faith/trace/decisions/followup.json",{...followup,source:sha("另一份未采纳的稿件")});
  check("g5-faithfulness",faithArgs,1);
  assert.equal(report().missing_main["assess.source"],1);
  write("faith/trace/decisions/followup.json",followup);
  assert.equal(measured["diagnose.overview"].in_raw,1);
  // 方案 §3 禁止“无”改“未诉”。可复算的改写必须标明来源，同时继续阻断。
  const rawNegative = {...original,overview:{...original.overview,
    tcmDifferentials:[{syndrome:"风热证",reason:"无胸痛，暂不考虑。",distinguishingPoints:"无反酸及恶心呕吐。"}]}};
  const projected = structuredClone({...item,input:{patient:{age:45,sex:"男"},chiefComplaint:"头晕",
    symptoms:{现病史:"头晕三天。"},conversation:[]}});
  const projectedRow = {syndrome:"风热证",reason:"未诉胸痛，暂不考虑。",distinguishingPoints:"未诉反酸、恶心呕吐。"};
  projected.diagnose.structured.overview.tcmDifferentials = [projectedRow];
  write("faith/x.r1.json",projected);
  write("faith/trace/a.json",{...tcm,content:JSON.stringify(rawNegative)});
  write("faith/trace/decisions/a.json",{...receipt,digest:digest(rawNegative)});
  check("g5-faithfulness",faithArgs,1);
  const projectedCounts = report().sentence_in_raw["diagnose.overview"];
  assert.equal(projectedCounts.negative_rewrite,2);
  assert.equal(projectedCounts.not_in_raw,2);
  assert.equal(report().blocking["changed.diagnose.negative_rewrite"],2);
  assert.equal(report().blocking["unattributed.diagnose.overview"],2);
  assert.equal(projectedCounts.in_raw,1);
  assert.equal(projectedCounts.rate,0.333);
  // 改变病历事实、改动原句其余内容、借用别行或复制成多行都不得销账。
  for (const [history, rows] of [
    ["头晕三天，伴胸痛。",[projectedRow]],
    ["头晕三天，否认胸痛。",[projectedRow]],
    ["头晕三天，伴反酸。",[projectedRow]],
    ["头晕三天。",[{...projectedRow,distinguishingPoints:"未诉恶心呕吐、反酸。"}]],
    ["头晕三天。",[{...projectedRow,reason:"未诉胸痛，可以排除。"}]],
    ["头晕三天。",[{...projectedRow,syndrome:"风寒证"}]],
    ["头晕三天。",[projectedRow,projectedRow]],
  ]) {
    projected.input.symptoms.现病史=history;
    projected.diagnose.structured.overview.tcmDifferentials=rows;
    write("faith/x.r1.json",projected);
    check("g5-faithfulness",faithArgs,1);
    assert.ok(report().blocking["unattributed.diagnose.overview"] >= 1);
    assert.ok((report().sentence_in_raw["diagnose.overview"].negative_rewrite ?? 0) < 2);
  }
  write("faith/x.r1.json",item);
  write("faith/trace/a.json",{...tcm,content:JSON.stringify(original).replace(',"therapy"', '},"therapy"')});
  write("faith/trace/decisions/a.json",receipt);
  assert.equal(measured["prescribe.formula"].in_raw,1);
  assert.equal(measured["prescribe.nonPharma"].in_raw,2);
  const spliced = structuredClone(item);
  spliced.prescribe.structured.nonPharma.precautions = ["服用时请复核",revision.precautions[0]];
  write("faith/x.r1.json",spliced);
  check("g5-faithfulness",faithArgs,1);
  assert.equal(report().blocking["unattributed.prescribe.nonPharma"],2);
  write("faith/x.r1.json",{...item,diagnose:{...diagnose,structured:rejected}});
  check("g5-faithfulness",faithArgs,1);
  assert.equal(report().blocking["unattributed.diagnose.overview"],1);
  assert.equal(report().sentence_in_raw["diagnose.overview"].not_in_raw,1);
  const correction = JSON.stringify({...rejected,therapy:{overallMethod:"未授权修改治法"}});
  const selectedPatch = {...receipt,fields:["overview.tcmDiseaseRationale"],source:sha(correction)};
  write("faith/trace/decisions/a.json",selectedPatch);
  check("g5-faithfulness",faithArgs,1);
  assert.equal(report().missing_main["unmatched.scoped.tcm"],1);
  write("faith/trace/correction.json",{...tcm,t:2,sys:"你是中医CDSS辨病辨证结果的修订器。",content:correction,finishReason:"stop"});
  check("g5-faithfulness",faithArgs,0);
  assert.equal(report().sentence_in_raw["diagnose.overview"].in_raw,1);
  const byPath = JSON.stringify({byPath:{"overview.tcmDiseaseRationale":rejected.overview.tcmDiseaseRationale}});
  write("faith/trace/decisions/a.json",{...selectedPatch,source:sha(byPath)});
  write("faith/trace/correction.json",{...tcm,t:2,sys:"你是中医CDSS辨病辨证结果的修订器。",content:byPath,finishReason:"stop"});
  check("g5-faithfulness",[...faithArgs,"--evidence",file("patch.jsonl")],0);
  const correctionEvidence = readFileSync(file("patch.jsonl"),"utf8").trim().split("\n").map(line=>JSON.parse(line));
  const citation = correctionEvidence.find(row=>row.path==="/overview/tcmDiseaseRationale");
  assert.equal(citation?.call,"correction");
  assert.equal(citation?.raw,"byPath/overview.tcmDiseaseRationale");
  const taggedText = JSON.stringify(JSON.parse(byPath).byPath);
  write("faith/trace/decisions/a.json",{...selectedPatch,source:sha(taggedText)});
  write("faith/trace/correction.json",{...tcm,t:2,sys:"你是中医CDSS辨病辨证结果的修订器。",content:taggedText,finishReason:"stop"});
  check("g5-faithfulness",[...faithArgs,"--evidence",file("direct-patch.jsonl")],0);
  const directCitation=readFileSync(file("direct-patch.jsonl"),"utf8").trim().split("\n").map(s=>JSON.parse(s))
    .find(row=>row.path==="/overview/tcmDiseaseRationale");
  assert.equal(directCitation?.call,"correction");
  assert.equal(directCitation?.raw,"overview.tcmDiseaseRationale");
  const uncertainties = [{item:"待核症状甲",reason:"待核原因乙"}];
  const mixed = JSON.stringify({...JSON.parse(taggedText),"pathogenesis.uncertainties":uncertainties});
  write("faith/x.r1.json",{...item,diagnose:{...diagnose,structured:{...rejected,pathogenesis:{uncertainties}}}});
  write("faith/trace/decisions/a.json",{...selectedPatch,source:sha(mixed),fields:[...selectedPatch.fields,"pathogenesis.uncertainties"]});
  write("faith/trace/correction.json",{...tcm,t:2,sys:"你是中医CDSS辨病辨证结果的修订器。",content:mixed,finishReason:"stop"});
  check("g5-faithfulness",[...faithArgs,"--evidence",file("mixed-patch.jsonl")],0);
  const mixedCitation=readFileSync(file("mixed-patch.jsonl"),"utf8").trim().split("\n").map(s=>JSON.parse(s))
    .find(row=>row.path==="/pathogenesis/uncertainties/0/item");
  assert.equal(mixedCitation?.call,"correction");
  assert.equal(mixedCitation?.raw,"pathogenesis.uncertainties/0/item");
  // 同轮两组鉴别按不同行号作答。归属按原始对象键取，另一行只能来自首稿。
  {
    const dx = (diseaseName, reason) => ({diseaseName,reason,distinguishingPoints:"病历记载该表现",typicalManifestation:"",nextCheck:null});
    const draft = {...original,overview:{...original.overview,tcmDiseaseDifferentials:[dx("甲病","第一组说明"),dx("乙病","第二组说明")]}};
    const answer = {"overview.tcmDiseaseDifferentials[1]":dx("丙病","第三组说明"), "overview.tcmDiseaseRationale":rejected.overview.tcmDiseaseRationale};
    const content = JSON.stringify(answer);
    const output = structuredClone(draft);
    output.overview.tcmDiseaseDifferentials[1] = answer["overview.tcmDiseaseDifferentials[1]"];
    output.overview.tcmDiseaseRationale = answer["overview.tcmDiseaseRationale"];
    write("faith/trace/a.json",{...tcm,content:JSON.stringify(draft)});
    write("faith/trace/decisions/a.json",{...selectedPatch,source:sha(content),digest:digest(draft),fields:Object.keys(answer)});
    write("faith/trace/correction.json",{...tcm,t:2,sys:"你是中医CDSS辨病辨证结果的修订器。",content,finishReason:"stop"});
    write("faith/x.r1.json",{...item,diagnose:{...diagnose,structured:output}});
    check("g5-faithfulness",[...faithArgs,"--evidence",file("single-row.jsonl")],0);
    const cited = readFileSync(file("single-row.jsonl"),"utf8").trim().split("\n").map(s=>JSON.parse(s));
    const reasonAt = i => cited.find(row=>row.path==="/overview/tcmDiseaseDifferentials/"+i+"/reason");
    assert.equal(reasonAt(1)?.call,"correction");
    assert.equal(reasonAt(1)?.raw,"overview.tcmDiseaseDifferentials[1]/reason");
    assert.equal(reasonAt(0)?.call,"a");
    assert.equal(reasonAt(0)?.raw,"overview/tcmDiseaseDifferentials/0/reason");
    output.overview.tcmDiseaseDifferentials.reverse();
    write("faith/x.r1.json",{...item,diagnose:{...diagnose,structured:output}});
    write("faith/trace/decisions/a.json",{...selectedPatch,source:sha(content),digest:digest(draft),fields:["overview.tcmDiseaseDifferentials[0]","overview.tcmDiseaseRationale"]});
    check("g5-faithfulness",faithArgs,1);
    assert.equal(report().missing_main["unmatched.scoped.tcm"],1);
    write("faith/trace/a.json",{...tcm,content:JSON.stringify(original).replace(',"therapy"', '},"therapy"')});
  }
  write("faith/x.r1.json",{...item,diagnose:{...diagnose,structured:rejected}});
  write("faith/trace/correction.json",{...tcm,t:2,sys:"你是中医CDSS辨病辨证结果的修订器。",content:correction,finishReason:"stop"});
  write("faith/trace/decisions/a.json",{...selectedPatch,fields:["overview.nonexistent"]});
  check("g5-faithfulness",faithArgs,1);
  assert.equal(report().missing_main["unmatched.scoped.tcm"],1);
  write("faith/trace/decisions/a.json",{...receipt,digest:"wrong"});
  check("g5-faithfulness",faithArgs,1);
  assert.equal(report().missing_main["unmatched.tcm"],1);
  // 已完整写完字段、仅缺一个末尾括号的主生成可按真实入口恢复。
  // 长度截断、复核稿、缺少必填内容或终止原因未知，不得据此补出一份通过证明。
  const { proposal } = wireFixture({parse: value => value});
  const dangling = JSON.stringify(proposal).slice(0,-1);
  const parseRows = spawnSync(process.execPath, ["scripts/quality/g5-parse.mjs"], {
    input:JSON.stringify([
      { stage:"prescribe", content:dangling, finishReason:"stop" },
      { stage:"prescribe", content:dangling, finishReason:"length" },
      { stage:"prescribe", content:dangling, revision:true, finishReason:"stop" },
      { stage:"prescribe", content:JSON.stringify(rx).slice(0,-1), finishReason:"stop" },
      { stage:"prescribe", content:JSON.stringify(rx), finishReason:null },
    ]), encoding:"utf8",
  });
  assert.equal(parseRows.status, 0, parseRows.stderr);
  const [recovered, ...invalid] = JSON.parse(parseRows.stdout);
  assert.equal(recovered?.recovered,true);
  assert.deepEqual(recovered.value,proposal);
  assert.deepEqual(invalid,[null,null,null,null]);
  write("faith/trace/decisions/a.json",receipt);
  write("faith/trace/rx.json",{...trace,t:3,stage:"prescribe",sys:"你为医生写一份候选处方",content:dangling});
  check("g5-faithfulness",faithArgs,1);
  assert.equal(report().recovered_missing_finish_reason,1);
  console.log("Paired gate controls passed");
} finally {
  rmSync(root,{recursive:true,force:true});
}
