// 单进程真实路由，使用合成模型回复。无凭据、无网络，关闭持久化并保留内存复用和交付总闸。
import assert from "node:assert/strict";
import { createJiti } from "jiti";
import { routeFixture } from "../fixtures/r1064-m04/route-fixture.mjs";

Object.assign(process.env, {
  AI_TEXT_PROVIDER:"deepseek", OPENAI_API_KEY:"test-only", BAILIAN_QWEN_API_KEY:"test-only",
  OPENAI_BASE_URL:"https://api.deepseek.com/v1", PRIMARY_STRUCTURED_FALLBACK_MODEL:"qwen3.8-flash",
  PRIMARY_DIAGNOSE_MODEL:"deepseek-flash", PRIMARY_PRESCRIBE_MODEL:"deepseek-flash",
  REASONING_CONTRACT_SIGNING_KEY:"test-g6-flow-signing-key-synthetic-0123456789",
  CDSS_PIPELINE:"v2", CDSS_DEFAULT_CUSTOMER_ID:"flow-a", CDSS_API_CLIENT_ID:"flow-client",
  CDSS_API_CUSTOMER_IDS:"flow-a,flow-b", CDSS_REQUIRE_API_AUTH:"false", CDSS_API_TOKEN:"",
  CDSS_DRUG_INVENTORY_PATH:"/dev/null/g6-synthetic-inventory", CDSS_MODEL_CALL_MEMO:"false", CDSS_SMALL_TASK_MEMO:"false", CDSS_REQUEST_ARCHIVE:"false",
  CDSS_STAGE_RESULT_REUSE:"true", CDSS_STAGE_RESULT_PERSIST:"false", CDSS_REGENERATION_ANCHOR:"true",
  CDSS_DELIVERY_GATES:"enforce", CDSS_CLINICAL_FACTS_BACKSTOP:"false", M03_PARALLEL_GENERATION:"true",
  CDSS_M03_TCM_TWO_PASS:"false", CONTROLLED_TERMINOLOGY_NORMALIZATION:"false", CDSS_M05_PREFETCH:"false",
});
for(const key of ["CDSS_STAGE_RESULT_STORE_PATH","CASE_SNAPSHOT_ENCRYPTION_KEY","CDSS_CUSTOMER_REGISTRY_PATH",
  "CDSS_MODEL_CALL_MEMO_PATH","CDSS_REQUEST_ARCHIVE_PATH","CDSS_TENANT_AUDIT_PATH","CDSS_API_CLIENTS_JSON","CDSS_REDFLAG_DOSE_AUTHORIZATION","CDSS_DOSE_CONSISTENCY"]) delete process.env[key];
globalThis.fetch = async () => { throw Error("unexpected external call"); };
const debug=process.argv.includes("--debug");
if(!debug) console.log=console.info=console.warn=()=>{};
const cache=process.env.JITI_FS_CACHE;
const jiti = createJiti(import.meta.url, {fsCache:cache==="false"?false:(!cache||cache==="true"||cache),alias:{"@":process.cwd()+"/src","server-only":"/dev/null"}});
const lib = name => jiti("../../src/lib/"+name+".ts");
const {ReasoningV2Schema,normalizeCaseStateInput}=lib("diagnosis-types");
const {readCustomerBoundCaseStateRequest}=lib("diagnosis-request");
const {resetStageResultCacheForTests}=lib("stage-result-coalescing.server");
const {verifyDiagnoseReasoningSignature:verifyDx,verifyPrescribeReasoningSignature:verifyRx}=lib("reasoning-contract-signature");
const anchor=lib("regeneration-anchor.server");
const routes=Object.fromEntries(["diagnose","prescribe","assess"].map(k=>[k,jiti("../../src/app/api/diagnosis/"+k+"/route.ts").POST]));
const {state,proposal,western,diagnosisFor}=routeFixture(ReasoningV2Schema,normalizeCaseStateInput);
const dx=diagnosisFor("v2");
const main={diagnose:0,prescribe:0};
const customer="flow-a";
let mode="normal";
const rxReferences=[];
const pendingJoins=new Map();
globalThis.fetch = async (_url,init) => {
  if(typeof init?.body!=="string") return new Response(null,{status:404});
  const request=JSON.parse(init.body);
  const prompt=(request.messages?.at(-1)?.content||"")+(request.messages?.[0]?.content||"");
  if(!request.stream){
    const result=/并行分工·西医半|西医诊断与临床管理模块/u.test(prompt)? western:{};
    return Response.json({choices:[{message:{content:JSON.stringify(result)},finish_reason:"stop"}]});
  }
  const stage=/你为医生写一份候选处方|随证加减（modifications）/u.test(prompt)?"prescribe":"diagnose";
  main[stage]++;
  if(stage==="prescribe") rxReferences.push(prompt.includes("【同一份病历上一次的处方（本次重新生成的基准）】"));
  const pending=pendingJoins.get(stage);
  if(pending && main[stage]===1) {
    pending.started.resolve();
    await pending.release.promise;
  }
  const value=structuredClone(stage==="prescribe"?proposal:dx);
  if(stage==="prescribe" && mode==="invalid") value.candidate.herbs=[];
  const line=delta=>"data: "+JSON.stringify({choices:[delta]})+"\n\n";
  return new Response(line({delta:{content:JSON.stringify(value)}})+line({delta:{},finish_reason:"stop"})+"data: [DONE]\n\n",
    {headers:{"Content-Type":"text/event-stream"}});
};

function request(stage,caseState,tenant=customer,force=false){
  return new Request("http://localhost/api/diagnosis/"+stage,{method:"POST",
    headers:{"content-type":"application/json","x-cdss-customer-id":tenant,...(force?{"x-cdss-regenerate":"force"}:{})},
    body:JSON.stringify({caseState})});
}
const bind = async (stage,s,tenant=customer) => {
  const record=await readCustomerBoundCaseStateRequest(request(stage,s,tenant));
  assert.ok(record.ok,"fixture must bind tenant");
  return record;
};
const actions=[];
async function call(stage,s,force=false,tenant=customer){
  const res=await routes[stage](request(stage,s,tenant,force));
  if(res.headers.get("x-cdss-stage-result")==="joined") pendingJoins.get(stage)?.release.resolve();
  const body=await res.text();
  const replay=res.headers.get("x-cdss-stage-result")||"origin";
  const frames=res.status===200?body.trim().split("\n").filter(Boolean).map(line=>JSON.parse(line)):[];
  const content=frames.findLast(row=>row.content?.includes("<!-- DIAGNOSIS_JSON_START -->"))?.content||"";
  const parsed=content.match(/<!-- DIAGNOSIS_JSON_START -->([\s\S]*?)<!-- DIAGNOSIS_JSON_END -->/u);
  const value=parsed?JSON.parse(parsed[1]):undefined;
  actions.push([stage,res.status,replay,force,Boolean(value)]);
  if(debug) console.log("step",actions.at(-1),main,frames.some(f=>f.content==="[END]"));
  return {status:res.status,frames,body,content,replay,value};
}

async function firstWithRetry(stage,s) {
  const started=Promise.withResolvers();
  const release=Promise.withResolvers();
  pendingJoins.set(stage,{started,release});
  const timer=setTimeout(()=>{started.resolve();release.resolve();},7500);
  try {
    const result=call(stage,s);
    await Promise.race([started.promise,result]);
    const [first,joined]=await Promise.all([result,call(stage,s)]);
    assert.equal(first.replay,"origin",stage);
    assert.equal(joined.replay,"joined",stage);
    assert.equal(joined.body,first.body,stage);
    return first;
  } finally {
    clearTimeout(timer);
    release.resolve();
    pendingJoins.delete(stage);
  }
}
resetStageResultCacheForTests();
const a=await bind("diagnose",state);
assert.equal(a.customer.customerId,customer);
for(const stage of ["prescribe","assess"]){
  const out=await call(stage,state);
  assert.equal(out.status,409);
  assert.equal(out.value,undefined);
}
assert.deepEqual(main,{diagnose:0,prescribe:0});
const one=await firstWithRetry("diagnose",state);
assert.equal(one.value?.stage,"diagnose");
assert.ok(verifyDx(one.value,a.caseState),"original diagnose");
const aDx={...state,reasoningDiagnose:one.value};
const firstRx=await firstWithRetry("prescribe",aDx);
assert.equal(firstRx.value?.stage,"prescribe");
const ap=await bind("prescribe",aDx);
assert.ok(verifyRx(firstRx.value,ap.caseState),"original prescribe");
assert.ok(firstRx.value.formula.candidates[0].herbs.some(h=>h.dose));
assert.deepEqual(main,{diagnose:1,prescribe:1});
for(const [stage,s,origin] of [["diagnose",state,one],["prescribe",aDx,firstRx]]){
  const replay=await call(stage,s);
  assert.equal(replay.replay,"reused",stage);
  assert.equal(replay.content,origin.content);
}
const bState={...state,id:"second-flow-case"};
const b=await bind("diagnose",bState);
const two=await call("diagnose",bState);
assert.equal(two.replay,"reused");
assert.ok(verifyDx(two.value,b.caseState));
assert.ok(!verifyDx(one.value,b.caseState));
const bDx={...bState,reasoningDiagnose:two.value};
const bp=await bind("prescribe",bDx);
const secondRx=await call("prescribe",bDx);
assert.equal(secondRx.replay,"reused");
assert.ok(verifyRx(secondRx.value,bp.caseState));
assert.ok(!verifyRx(firstRx.value,bp.caseState));

const {withSafetyGate, clinicalGroundingText}=lib("diagnosis-safety");
const {m04SafetyContractIssue}=lib("diagnosis-stage-contract");
const kb=lib("tcm-knowledge");
const strictIssue=(rx,bound)=>m04SafetyContractIssue(rx,bound.caseState.reasoningDiagnose,{
  clinicalContext:clinicalGroundingText(withSafetyGate(bound.caseState)),trustedWorkbenchEdit:false,
  auditedClinicalRisksAreAdvisory:false,isKnownHerbName:kb.isKnownTcmHerbName,waiveTherapyCoverageAnnotated:true,
});
const dxAnchor=await anchor.readDiagnoseAnchor(a.customer,a.caseState);
const rxAnchor=await anchor.readPrescribeAnchor(ap.customer,ap.caseState);
assert.ok(dxAnchor && rxAnchor);
assert.deepEqual(dxAnchor,anchor.diagnoseAnchorFromReasoning(one.value));
assert.deepEqual(rxAnchor,anchor.prescribeAnchorFromReasoning(firstRx.value,one.value));
assert.equal(strictIssue(firstRx.value,ap),undefined);
assert.equal(strictIssue(secondRx.value,bp),undefined);
const altered=structuredClone(firstRx.value);
altered.formula.candidates[0].herbs[0].dose="9999g";
assert.ok(!verifyRx(altered,ap.caseState));
assert.ok(strictIssue(altered,ap));
const attempted=structuredClone(one.value);
attempted.overview.primarySyndrome+="改";
assert.ok(!anchor.prescribeAnchorApplies(rxAnchor,attempted));
assert.ok(!verifyDx(attempted,a.caseState));
const changed={...state,chiefComplaint:state.chiefComplaint+"，今日又有腹胀"};
const c=await bind("diagnose",changed);
assert.equal(await anchor.readDiagnoseAnchor(c.customer,c.caseState),undefined);
assert.equal(await anchor.readPrescribeAnchor(c.customer,c.caseState),undefined);
const d=await bind("diagnose",state,"flow-b");
assert.equal(await anchor.readDiagnoseAnchor(d.customer,d.caseState),undefined);
assert.equal(await anchor.readPrescribeAnchor(d.customer,d.caseState),undefined);
assert.ok(!verifyDx(one.value,d.caseState));
assert.ok(!verifyDx(one.value,c.caseState));
const provenance=lib("contract-provenance");
const invalidMessage=provenance.contractProvenanceAdvisory("m04_unverified",0).message;
const unstructuredMessage=provenance.contractProvenanceAdvisory("unstructured_prescription_ignored",0).message;
const warnings=[];
for (const submitted of [
  aDx, {...aDx, prescription:"拒收标记 未经逐味核验", safetyGate:{status:"ready", allowDosePrescription:true}},
  {...aDx,reasoningPrescribe:firstRx.value}, {...aDx,reasoningPrescribe:altered},
]){
  const out=await call("assess",submitted);
  assert.equal(out.status,200);
  assert.ok(out.frames.some(f=>f.content==="[END]"));
  assert.ok(!out.body.includes("拒收标记"));
  for(const frame of ["followup_timeline","warning_profile"]) assert.equal(out.frames.filter(f=>f.type===frame).length,1);
  warnings.push([out.body.includes(invalidMessage),out.body.includes(unstructuredMessage)]);
  if(debug) console.log("assess",warnings.at(-1),out.body.includes("回传的候选处方"),out.body.includes("未经本系统生成"));
}
assert.deepEqual(main,{diagnose:1,prescribe:1});
const refreshed=await call("diagnose",state,true);
assert.equal(refreshed.replay,"origin");
assert.equal(main.diagnose,2);
assert.ok(verifyDx(refreshed.value,a.caseState));
const refreshedState={...state,reasoningDiagnose:refreshed.value};
// 前半程关闭模型记忆，强制重抽时打开空的进程内记忆，验证上一次处方基准确实进入请求。
process.env.CDSS_MODEL_CALL_MEMO="true";
const again=await call("prescribe",refreshedState,true);
process.env.CDSS_MODEL_CALL_MEMO="false";
if(debug) console.log("refs",rxReferences);
assert.equal(again.replay,"origin");
assert.equal(main.prescribe,2);
const refreshedRx=await bind("prescribe",refreshedState);
assert.ok(verifyRx(again.value,refreshedRx.caseState));
assert.equal(strictIssue(again.value,refreshedRx),undefined);
assert.deepEqual(again.value.formula.candidates,firstRx.value.formula.candidates);
const unchanged=await call("prescribe",refreshedState);
assert.equal(unchanged.replay,"reused");
assert.equal(unchanged.content,again.content);
mode="invalid";
const broken=await call("prescribe",refreshedState,true);
assert.equal(broken.replay,"origin");
assert.ok(!broken.value?.formula?.candidates?.some(row=>row.herbs?.some(h=>h.dose)));
mode="normal";
const recovered=await call("prescribe",refreshedState);
assert.equal(recovered.replay,"origin");
assert.ok(verifyRx(recovered.value,refreshedRx.caseState));
assert.equal(strictIssue(recovered.value,refreshedRx),undefined);
// 同一病例正文不变，仅缺签名。不能借用已验签来源的结果或污染下一次合格重放。
const noSignature=structuredClone(refreshed.value);
delete noSignature.contractSignature;
assert.ok(!verifyDx(noSignature,a.caseState));
const noSignatureState={...state,reasoningDiagnose:noSignature};
const unverified=await call("prescribe",noSignatureState);
const originMessage=provenance.contractProvenanceAdvisory("m03_unverified").message;
if(debug) console.log("source-check",unverified.status,unverified.replay,unverified.body.includes(originMessage),main);
assert.equal(unverified.status,200);
assert.equal(unverified.replay,"origin");
assert.ok(unverified.body.includes(originMessage));
assert.equal(strictIssue(unverified.value,refreshedRx),undefined);
const validAfter=await call("prescribe",refreshedState);
assert.equal(validAfter.replay,"reused");
assert.equal(validAfter.content,recovered.content);
assert.ok(!validAfter.body.includes(originMessage));
assert.deepEqual(warnings,[[false,false],[false,true],[false,false],[true,false]]);
assert.deepEqual(rxReferences,[false,true,false,false,false]);
assert.deepEqual(main,{diagnose:2,prescribe:5});
const visibleSource=unverified.content.split("<!-- DIAGNOSIS_JSON_START -->",1)[0];
assert.equal(visibleSource.split(originMessage).length,2);
assert.ok(verifyRx(unverified.value,refreshedRx.caseState));
// 去签名的开方也应可回放，不能借另一路的来源说明或签名。
const unverifiedReplay=await call("prescribe",noSignatureState);
assert.equal(unverifiedReplay.replay,"reused");
assert.equal(unverifiedReplay.content,unverified.content);
assert.equal(main.prescribe,5);
const report={
  requests:actions.length,
  joined:actions.filter(item=>item[2]==="joined").length,
  reused:actions.filter(item=>item[2]==="reused").length,
  skipped:actions.filter(item=>item[1]===409).map(item=>item[0]),
  modelStreams:main,
  invalidDoseBlocked: Boolean(strictIssue(altered,ap)) && !verifyRx(altered,ap.caseState),
  missingSignatureIsolated: !validAfter.body.includes(originMessage) && visibleSource.includes(originMessage),
  hasAnchorOnForce: rxReferences[1] && !rxReferences[0],
  separateBinding: !verifyRx(firstRx.value,bp.caseState) && verifyRx(secondRx.value,bp.caseState),
  assessAlerts:warnings,
};
process.stdout.write("G6_ROUTE_RESULT "+JSON.stringify(report)+"\n");
