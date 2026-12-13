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
// 这个进程只跑合成路由。通过 jiti 的模块缓存旁听真实闸门，不替代验收、签名、写帧或网络响应。
// 每个原始请求必须且只能写出该请求自己的 emit 交回的那份正文。合并和复用另验。
const finalModule = lib("delivery-final-content.server");
const { STREAM_REPLACE_MARKER } = lib("diagnosis-stream-protocol");
const deliveries = [];
const barrierPath = jiti.resolve("../../src/lib/delivery-final-content.server.ts");
assert.ok(jiti.cache[barrierPath], "delivery module must be instrumented before loading routes");
jiti.cache[barrierPath].exports = {
  ...finalModule,
  createFinalDeliveryBarrier(options) {
    const record = { stage: options.stage, runs: [], writes: [], checkpoints: 0, signed: 0 };
    deliveries.push(record);
    const barrier = finalModule.createFinalDeliveryBarrier({
      ...options,
      sign(...args) {
        const value = options.sign(...args);
        record.signed++;
        return value;
      },
    });
    return {
      ...barrier,
      async run(...args) {
        const early = new Error().stack?.includes("signM04Checkpoint");
        const value = await barrier.run(...args);
        if (early) record.checkpoints++;
        record.runs.push(value);
        return value;
      },
      emit(input, write) {
        return barrier.emit(input, value => {
          record.writes.push(value);
          write(value);
        });
      },
    };
  },
};
const delivered = [];
function sameStream(frames, record) {
  if (!record || record.writes.length !== 1) return false;
  const replacements = frames.filter(x => x.content?.startsWith(STREAM_REPLACE_MARKER));
  const end = frames.filter(x => x.content === "[END]");
  return replacements.length === 1 && end.length === 1 &&
    frames.indexOf(replacements[0]) < frames.indexOf(end[0]) &&
    !frames.slice(frames.indexOf(replacements[0])+1).some(x=>x.content && x.content!=="[END]") &&
    replacements[0].content === STREAM_REPLACE_MARKER + record.writes[0];
}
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
  if (stage==="prescribe" && mode==="oddHerb") value.candidate.herbs.push({...value.candidate.herbs[2],name:"不存在的药名甲"});
  if (stage==="prescribe" && mode==="highHerb") value.candidate.herbs.push({...value.candidate.herbs[2],name:"薏苡仁",dose:"9999g",function:"健脾止泻"});
  if (stage==="prescribe" && mode==="badAddition") value.modifications.push({...value.modifications[0],herbName:"不存在的药名乙"});
  if (stage==="diagnose" && mode==="badDifferential") value.overview.tcmDifferentials.push({...value.overview.tcmDifferentials[0],syndrome:""});
  if (stage==="diagnose" && mode==="badDisease") value.overview.tcmDiseaseDifferentials.push({...value.overview.tcmDiseaseDifferentials[0],diseaseName:""});
  if (stage==="diagnose" && mode==="badBasis") value.overview.primarySyndromeBasis.push("");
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
async function call(stage,s,force=false,tenant=customer,expectedBinding){
  const offset=deliveries.length;
  const res=await routes[stage](request(stage,s,tenant,force));
  if(res.headers.get("x-cdss-stage-result")==="joined") pendingJoins.get(stage)?.release.resolve();
  const body=await res.text();
  const replay=res.headers.get("x-cdss-stage-result")||"origin";
  const frames=res.status===200?body.trim().split("\n").filter(Boolean).map(line=>JSON.parse(line)):[];
  const content=frames.findLast(row=>row.content?.includes("<!-- DIAGNOSIS_JSON_START -->"))?.content||"";
  const parsed=content.match(/<!-- DIAGNOSIS_JSON_START -->([\s\S]*?)<!-- DIAGNOSIS_JSON_END -->/u);
  const value=parsed?JSON.parse(parsed[1]):undefined;
  if (stage !== "assess" && replay === "origin" && res.status === 200) {
    const batch = deliveries.slice(offset);
    assert.equal(batch.length,1,"expected exactly one request-local barrier");
    const record = batch[0];
    assert.equal(record.stage,stage);
    assert.ok(sameStream(frames,record),"gate and delivered frame differ");
    const page = finalModule.splitDeliveryContent(record.writes[0],stage).kind;
    const frame = frames.find(x=>x.content?.startsWith(STREAM_REPLACE_MARKER));
    const altered = frames.map(x=>x===frame?{...x,content:x.content+"。"}:x);
    assert.ok(!sameStream(altered,record) && !sameStream([...frames,frame],record) &&
      !sameStream(frames.filter(x=>x!==frame),record) &&
      !sameStream(frames.filter(x=>x.content!=="[END]"),record), "idle byte controls");
    if (mode==="invalid") {
      assert.equal(page,"visible");
      assert.equal(record.signed,0);
      assert.ok(record.writes[0].trim());
    } else {
      assert.equal(page,"reasoning");
      assert.ok(record.runs.length && record.signed);
      assert.ok(record.runs.at(-1) === record.writes[0],"sent a stale checkpoint");
      if (stage==="prescribe") assert.ok(record.checkpoints && record.runs.length>record.checkpoints);
      const binding=expectedBinding ?? (await bind(stage,s,tenant)).caseState;
      const verify=stage==="prescribe"?verifyRx:verifyDx;
      for (const text of record.runs) {
        // splitDeliveryContent 会去掉签名和复核凭据，验签必须从原帧解析。
        const payload=JSON.parse(text.split("<!-- DIAGNOSIS_JSON_START -->")[1].split("<!-- DIAGNOSIS_JSON_END -->")[0]);
        assert.ok(verify(payload,binding),"gate output failed signature verification");
        assert.ok(!verify({...payload,contractSignature:"invalid"},binding));
      }
    }
    delivered.push({stage,mode,page,checkpoints:record.checkpoints,signed:record.signed,controls:4});
  }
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
// 回传缺签名时，路由按原文换绑并标注来源。用已持有的同内容签名病例独立验签。
const unverified=await call("prescribe",noSignatureState,false,customer,refreshedRx.caseState);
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
  modelStreams:{...main},
  invalidDoseBlocked: Boolean(strictIssue(altered,ap)) && !verifyRx(altered,ap.caseState),
  missingSignatureIsolated: !validAfter.body.includes(originMessage) && visibleSource.includes(originMessage),
  hasAnchorOnForce: rxReferences[1] && !rxReferences[0],
  separateBinding: !verifyRx(firstRx.value,bp.caseState) && verifyRx(secondRx.value,bp.caseState),
  assessAlerts:warnings,
};
// 以下六次强制生成单独计数，不改变此前 22 步顺序、合并、强制重抽和复用的判据。
const {m03SafetyContractIssue}=lib("diagnosis-stage-contract");
const {isSafetyRejection}=lib("diagnosis-rejection-tiers");
const retained=(value,baseline)=>Boolean(value && baseline.length &&
  baseline.every(row=>value.some(other=>other.name===row.name && other.dose===row.dose)));
const originalHerbs=firstRx.value.formula.candidates[0].herbs;
assert.ok(!retained(undefined,originalHerbs) && !retained(originalHerbs.slice(1),originalHerbs));
const intact = value => Boolean(value && ["tcmDiseaseName","primarySyndrome","tcmDifferentials",
  "tcmDiseaseDifferentials","primarySyndromeBasis"].every(k=>value[k]!=null &&
  JSON.stringify(value[k])===JSON.stringify(one.value.overview[k])));
assert.ok(!intact({...one.value.overview,tcmDifferentials:[]}) && !intact(undefined));
const defects = [];
for (mode of ["oddHerb","highHerb","badAddition","badDifferential","badDisease","badBasis"]) {
  const stage=["oddHerb","highHerb","badAddition"].includes(mode)?"prescribe":"diagnose";
  const before=main[stage];
  const result=await call(stage,stage==="prescribe"?aDx:state,true);
  assert.equal(result.status,200);
  assert.equal(result.replay,"origin");
  assert.equal(main[stage],before+1,"single-defect probe must reach the generator once");
  assert.equal(delivered.at(-1).mode,mode);
  if (stage==="prescribe") {
    assert.ok(verifyRx(result.value,ap.caseState));
    assert.equal(strictIssue(result.value,ap),undefined);
    const {candidates,modifications}=result.value.formula;
    assert.ok(retained(candidates[0].herbs,originalHerbs));
    assert.equal(candidates[0].herbs.length,originalHerbs.length);
    assert.ok(!modifications.some(row=>row.herbName==="不存在的药名乙"));
  } else {
    assert.ok(verifyDx(result.value,a.caseState));
    assert.ok(intact(result.value.overview));
    assert.ok(!m03SafetyContractIssue(result.value,clinicalGroundingText(withSafetyGate(a.caseState)),isSafetyRejection));
  }
  defects.push(mode);
}
report.defects=defects;
report.wire=delivered;
report.totalRequests=actions.length;
process.stdout.write("G6_ROUTE_RESULT "+JSON.stringify(report)+"\n");
