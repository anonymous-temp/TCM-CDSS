// 用同一组页面模块跑进程内路由和隔离部署。传输由调用方提供，只用固定合成输入。
// 不读取凭证，不调模型，不回传请求或响应正文。仅在独立测试进程中使用。
import assert from "node:assert/strict";

export async function checkDoctorSafetyRoundtrip(lib, post) {
  const sv = await lib("safety-view");
  const kernel = await lib("safety-view-case");
  const display = await lib("followup-display-state-browser");
  const herbs = await lib("herb-safety-facts");
  const {createInitialCaseState} = await lib("diagnosis-types");
  const common = {...createInitialCaseState(), id:"qa-roundtrip", phase:"question",
    patient:{sex:"女",age:40}, tongue:"舌淡红，苔薄白", pulse:"脉弦",
    vitals:{temperature:"36.6",pulse:"76",respiration:"18",bloodPressure:"120/78"}};
  const state = text => ({...common, chiefComplaint:text, symptoms:{presentHistory:text}});
  const a = state("胃脘胀痛3天，嗳气，纳差，二便调");
  // 编辑同一病例。不能仅凭 id 复用结果。
  const b = state("今日呕血2次，量约200ml，黑便，头晕乏力");
  let caseCalls=0, herbCalls=0;
  const send = async body => {
    caseCalls++;
    return {ok:true, body:await post(sv.SAFETY_VIEW_PATH,body)};
  };
  const sendNames = async body => {
    herbCalls++;
    return {ok:true, body:await post(herbs.HERB_SAFETY_FACTS_PATH,body)};
  };
  const pending = s => {
    assert.equal(sv.isVerifiedSafetyView(sv.safetyViewFor(s)),false);
    assert.equal(kernel.derivePrescriptionPermission(s).formalAdoption,"blocked");
    assert.equal(kernel.evaluateSafetyGate(s).allowDosePrescription,false);
  };
  sv.resetSafetyViewForTest();
  herbs.resetHerbSafetyFactsForTest();
  try {
    pending(a);
    const normal = await sv.requestSafetyView(a,send);
    assert.ok(normal && normal.safetyGate.status!=="red_flag");
    pending(b);
    // 从未校验状态恢复时，不能采用旧快照里的普通结论；请求失败也不固化永久锁。
    const provisional = display.restoreWarningDisplayCase({...b,safetyGate:normal.safetyGate});
    assert.equal(provisional.safetyGate,undefined);
    assert.equal(provisional.safetyLocked,false);
    kernel.installSafetyViewTransport(async ()=>{throw Error("offline");});
    assert.equal(await display.verifiedRestoredCase(provisional,{retries:0}),undefined);
    pending(provisional);
    kernel.installSafetyViewTransport(send);
    const restored=await display.verifiedRestoredCase(provisional);
    assert.equal(restored?.safetyGate?.status,"red_flag");
    assert.equal(restored.safetyLocked,true);

    // 模拟重载、旧版本响应、串用普通结论、核对请求失败后成功重试。
    sv.resetSafetyViewForTest();
    pending(b);
    const earlier=await send(JSON.stringify({caseState:sv.safetyViewInput(a)}));
    assert.equal(earlier.body.stateDigest,normal.stateDigest);
    assert.equal(await sv.requestSafetyView(b,async ()=>earlier),undefined);
    assert.equal(await sv.requestSafetyView(a,async ()=>({ok:true,body:{...earlier.body,version:"obsolete"}})),undefined);
    pending(a);
    pending(b);
    let attempts=0;
    kernel.installSafetyViewTransport(body=>++attempts===1 ? Promise.reject(Error("offline")) : send(body));
    const red=await kernel.requestCaseSafetyView(b);
    assert.equal(attempts,2);
    assert.equal(red?.safetyGate.status,"red_flag");
    assert.equal(red.permission.formalAdoption,"blocked");
    assert.notEqual(red.stateDigest,normal.stateDigest);
    // 导出和正式写回需要新核验，即使预览已有成功缓存。
    assert.equal(await sv.requestSafetyView(b,async ()=>({ok:false}),{fresh:true}),undefined);
    const count=caseCalls;
    const fresh=await sv.requestSafetyView(b,send,{fresh:true});
    assert.equal(caseCalls,count+1);
    assert.deepEqual(fresh,red);
    pending(a);
    const names=["甘草","甘遂"];
    const facts=await herbs.requestHerbSafetyFacts(names,sendNames);
    assert.equal(facts?.pairs.length,1);
    const swapped=[...names].reverse();
    assert.equal(await herbs.requestHerbSafetyFacts(swapped,async ()=>({ok:true,body:facts})),undefined);
    assert.equal(herbs.cachedHerbSafetyFacts(swapped),undefined);
    assert.equal((await herbs.requestHerbSafetyFacts(swapped,sendNames))?.pairs.length,1);
    return {caseCalls,herbCalls,passed:true};
  } finally {
    kernel.installSafetyViewTransport(undefined);
    sv.resetSafetyViewForTest();
    herbs.resetHerbSafetyFactsForTest();
  }
}
