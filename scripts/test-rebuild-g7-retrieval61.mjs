// Node 24 合成检索回归。测试内存中的模型传输、病例边界与教材夹具由本文件提供，
// 请求组装、缓存、实际经方目录、闭集和证据核对使用生产模块。完整路由另跑原检索套件 --heavy。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { registerHooks } from "node:module";

const lib = new URL("../src/lib/", import.meta.url);
const model = `
  export const calls = [];
  export const replies = [];
  export const getControlledTerminologyModelConfig = () => ({ configured: true, model: "test" });
  export const textModelRequestTuning = () => ({});
  export function createTextModelClient() {
    return { chat: { completions: { create: async body => {
      calls.push(body);
      const input = replies.shift();
      if (input === undefined) throw new Error("missing synthetic reply");
      return { choices: [{ message: { content: typeof input === "string" ? input : JSON.stringify(input) } }] };
    } } } };
  }
`;
const mocks = {
  "server-only": "",
  "./text-model": model,
  "./cdss-model-task-telemetry": "export const observeModelTask = (_info, run) => run()",
  "./clinical-polarity": "export const affirmedClinicalSourceClauses = t => [t], affirmedClinicalText = t => t",
  "./followup-conversation": 'export const REPRODUCTIVE_RECORD_KEYS = ["月经史"]',
  "./diagnosis-safety": `
    export const evaluateSafetyGate = () => ({redFlags:[]}), sanitizeFreeTextForModel = t => t, trustedInputText = s => s.chiefComplaint`,
  "./true-heart-pain": "export const trueHeartPainSignal = () => null, withTrueHeartPainFirst = x => x",
  "./tcm-emergency-candidates": "export const emergencyTextbookCandidates = s => s.urgent || [], withEmergencyDiseasesFirst = (x,y) => [...new Set([...y,...x])]",
  "./tcm-textbook-syndromes": `
    export const textbookDiseaseNamesForCase = () => ["甲", "乙", "丙", "丁", "戊"];
    export const textbookDiseaseWesternEquivalents = () => ({甲:["甲别名","另一别名"]});
    export const knowledgeGapPreferredDiseases = x => x.chiefComplaint.includes("缺项") ? ["丙"] : []`,
  "./tcm-disease-defining-findings": `
    export const diseaseRecordContext = s => ({ ageYears:s.authoritativeAge ?? s.patient.age, refinements:s.refinements, recordText:s.chiefComplaint });
    export const textbookDiseaseRefinementMatches = c => (c.refinements ?? []).map(section => ({section,definition:"定义",evidence:["所见"]}))`,
  "./history-stated-textbook-disease": `
    export const historyStatedDiseasesForCase = s => s.history, withHistoryStatedDiseaseFirst = (x,y) => y && x.length ? [y,...x.filter(v => v!==y)] : x`,
  "./tcm-formula-indications": `
    export const SYNDROME_HYPOTHESIS_RERANK_POOL_LIMIT = 8;
    export const formulaSyndromeHypothesisPool = (s, neg) => ({ facts:[s.chiefComplaint], hypotheses:neg?.size ? [] :
      ["脾虚", "胃热"].map((canonical,i) => ({ syndromeId:(s.prefix || "id")+i, canonical, matchedAxes:2, coverage:0.4321 })) })`,
};
const toModule = source => "data:text/javascript;charset=utf-8," + encodeURIComponent(source);
const hooks = registerHooks({
  resolve(name, ctx, next) {
    if (!ctx.parentURL?.startsWith(lib.href)) return next(name, ctx);
    if (Object.hasOwn(mocks, name)) return {shortCircuit:true, url:toModule(mocks[name])};
    if (name.startsWith("./")) return {shortCircuit:true, url:new URL(name === "./pipeline-policy" ? "pipeline-mode.ts" : name + ".ts", lib).href};
    if (name.startsWith("../data/") || name.startsWith("node:")) return next(name, ctx);
    throw new Error("unexpected dependency " + name);
  },
});
const load = name => import(new URL(name + ".ts", lib));
const {calls, replies} = await import(toModule(model));
const memo = await load("small-task-memo.server");
const tx = await load("textbook-disease-pick.server");
const jf = await load("jingfang-pattern-pick.server");
const rn = await load("formula-recall-normalization.server");
const rank = await load("syndrome-hypothesis-rerank.server");
const merge = await load("m03-knowledge-retrieval.server");
hooks.deregister();

const state = {
  chiefComplaint: "怕风、出汗两日", patient: { sex:"女", age:32 }, pulse:"脉浮缓",
  symptoms: { presentHistory:"出汗多，一吹风就觉得冷，鼻子呼呼响。", 体格检查:"检查甲", 月经史:"甲|乙" },
};
const strong = [{ pattern:"桂枝汤证", evidence:[
  {quote:"出汗多", symptom:"汗出"}, {quote:"一吹风就觉得冷", symptom:"恶风"}, {quote:"鼻子呼呼响", symptom:"鼻鸣"},
]}];
const same = {verdicts:[1,2,3].map(id => ({id,match:"same"}))};
const answer = {textbookDiseases:["甲"],jingfangPatterns:strong};
function reset(mode = "v2", slim = "on") {
  calls.length = replies.length = 0;
  memo.resetSmallTaskMemoForTests();
  Object.assign(process.env, {
    CDSS_PIPELINE:mode, CDSS_V2_M03_SLIM_PROMPT:slim, CDSS_SMALL_TASK_MEMO:"true",
    CDSS_V2_M03_RETRIEVAL_TRIM:"on", CDSS_JINGFANG_PATTERN_PICK:"true", CDSS_TEXTBOOK_DISEASE_PICK:"true",
    FORMULA_RECALL_NORMALIZATION:"true", SYNDROME_HYPOTHESIS_RERANK:"true",
  });
}
const sha = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
async function sent(mode,slim) {
  reset(mode,slim);
  replies.push({diseases:["甲"]}, {patterns:strong}, same, "恶风、汗出", {rankings:[{syndromeId:mode==="v2" && slim==="on"?"s1":"id0",relevance:0.8}]});
  assert.deepEqual(await tx.pickTextbookDiseasesForCase(state), ["甲"]);
  assert.equal((await jf.pickJingfangPatternsForCase(state))[0]?.patternName,"桂枝汤证");
  assert.equal(await rn.normalizeCaseTextForFormulaRecall(state),"恶风、汗出");
  assert.deepEqual(await rank.rerankSyndromeHypothesesForFormulaRecall(state), [{syndromeId:"id0",relevance:0.8}]);
  assert.equal(calls.length,5);
  return calls.map(c=>c.messages);
}
const old = await sent("v1","on");
const now = await sent("v2","on");
// 1fdb1a8e 合成调用中五份 v1 消息和 v2 瘦版用户消息逐字冻结。字节摘要包含实际经方目录。
assert.equal(sha(old),"029dda6966e9621d9c55111fad6fde8160fc4606ab6204e09c8448b22194b5ca");
assert.deepEqual(now.map(m=>sha(m[1]).slice(0,12)), ["fb255efef9e0","956a3a263e41","0ad741e294c0","dbf14c57ea20","6c9de75c5a90"]);
assert.deepEqual(now[2],old[2],"证据核对仍逐条照发");
assert.deepEqual(await sent("v2","off"),old);
const systems = now.map(m=>m[0].content);
const prior = [367,1114,559,326,272];
const compact = systems.map(x=>x.length);
const sum = list => list.reduce((a,b)=>a+b,0);
assert.ok(compact.every((n,i)=>i===2 ? n===prior[i] : n<prior[i]));
assert.ok(sum(compact)-prior[2] < 0.68*(sum(prior)-prior[2]));
for (const [i, checks] of [
  [0,["以主诉","伴随症状不单独立病","最多3个","降序","优先中医","空数组","扁桃体肿大","体虚","虚劳","不选感冒"]],
  [1,["先在病历里找最特异","区分点相反","空数组","最多2个","单症至少一条","第二个至少3条","互相印证","连续照录","不同片段","同一小段","否定字","只对上一半不算","只可逐列照抄"]],
  [3,["阳性症状","古今","否定","未提及","12个术语","不给病名方名","不得眠","怔忡","肿满","腰膝酸软","耳鸣"]],
  [4,["不添加患者事实","只复制行内ID","不得另写术语或给方名","阳性事实","0到1","最多8条","降序","不确定","不抄全表"]],
]) for (const phrase of checks) assert.ok(systems[i].includes(phrase),phrase);
async function merged(value) {
  const pending = merge.startMergedM03Retrieval(value);
  return Promise.all([pending.textbookDiseasePicks,pending.jingfangPatternPicks]);
}
reset();
replies.push(answer,same);
const first = await merged(state);
assert.equal(first[1].length,1);
assert.deepEqual(await merged(state),first);
assert.equal(calls.length,2);
const changed = {...state, symptoms:{...state.symptoms,体格检查:"检查乙"}};
assert.deepEqual(jf.jingfangPickRequest(state), jf.jingfangPickRequest(changed));
assert.notDeepEqual(tx.buildTextbookDiseasePickRequest(state), tx.buildTextbookDiseasePickRequest(changed));
replies.push({textbookDiseases:["乙"],jingfangPatterns:[]});
assert.deepEqual(await merged(changed),[["乙"],[]],"仅检查栏改变也不能读取另一份合并回答");
assert.equal(calls.length,3);

reset();
replies.push(answer,same,answer,{verdicts:[]});
assert.deepEqual(await merged(state),first);
assert.deepEqual(await merged(changed),[["甲"],[]],"首答相同而合并请求不同，仍按本次证据复核结果处理");
assert.equal(calls.length,4);

reset();
replies.push({jingfangPatterns:strong},same,{textbookDiseases:["乙"],jingfangPatterns:[]});
assert.deepEqual(await merged(state),[[],first[1]]);
assert.deepEqual(await merged(state),[["乙"],[]],"合并结果缺教材段时不得缓存整个请求或复用前次经方答案");
assert.equal(calls.length,3);

reset();
replies.push({textbookDiseases:["乙"]}, answer, same);
assert.deepEqual(await merged(state),[["乙"],[]],"缺经方时只保留教材结果");
assert.deepEqual(await merged(state),first);
assert.equal(calls.length,3);
reset();
replies.push(answer,same);
assert.deepEqual(await Promise.all([merged(state),merged(state)]),[first,first]);
assert.equal(calls.length,2,"并行相同请求只做一次首问和一次复核");

// 相同输入在首答变化后仍需独立复核。不可复用缺教材段时的核对结果。
reset();
const other = structuredClone(strong);
other[0].evidence[0].quote = "出汗";
replies.push({jingfangPatterns:strong},same,{...answer,jingfangPatterns:other},{verdicts:[]});
assert.deepEqual(await merged(state),[[],first[1]]);
assert.deepEqual(await merged(state),[["甲"],[]]);
assert.equal(calls.length,4);
assert.notEqual(calls[1].messages[1].content,calls[3].messages[1].content);

reset();
const negativeScope = new Set(["合成否定"]);
replies.push({...answer,searchTerms:"恶风",syndromeRanking:[{syndromeId:"s1",relevance:1}]},same);
const pending = merge.startJointM03Retrieval(state,negativeScope);
assert.deepEqual(await Promise.all([pending.textbookDiseasePicks,pending.jingfangPatternPicks,pending.formulaRecallHint,pending.syndromeHypothesisRerank]),
  [...first,"恶风",[]]);
assert.ok(!Object.hasOwn(JSON.parse(calls[0].messages[1].content),"syndromeRanking"));
assert.equal(calls.length,2);

reset();
replies.push("首个术语","另一术语");
assert.equal(await rn.normalizeCaseTextForFormulaRecall(state),"首个术语");
assert.deepEqual(calls[0].messages,now[3]);
process.env.CDSS_V2_M03_SLIM_PROMPT = "off";
assert.equal(await rn.normalizeCaseTextForFormulaRecall(state),"另一术语");
assert.deepEqual(calls[1].messages,old[3]);
assert.equal(calls.length,2);
reset();
replies.push({rankings:[{syndromeId:"s2", relevance:0.7}]}, {rankings:[]});
assert.deepEqual(await rank.rerankSyndromeHypothesesForFormulaRecall(state),[{syndromeId:"id1", relevance:0.7}]);
assert.deepEqual(await rank.rerankSyndromeHypothesesForFormulaRecall({...state,prefix:"else"}),[]);
assert.deepEqual(calls[0].messages,calls[1].messages,"同名的短号绑定不同的原始ID，仍需分别检索");

// 先算细分与已印证的缺项。闭集内任意合法选项、排序、空答、重复及既往病补位都不能影响前三位才可省。
const filled = {...state,refinements:["甲","乙"],chiefComplaint:"缺项",urgent:["危"],history:"丁"};
const target = ["危","甲","乙","丙"];
reset();
assert.deepEqual(await tx.pickTextbookDiseasesForCase(filled),target);
assert.equal(calls.length,0);
const subsets = [[]];
for (let i=0; i<3; i++) {
  for (const prefix of subsets.filter(x=>x.length===i)) {
    for (const name of ["甲","乙","丙","丁","戊"]) subsets.push([...prefix,name]);
  }
}
assert.equal(subsets.length,156);
for (const history of [undefined,"乙","丁"]) {
  for (const x of subsets) {
    const modelPicks = Promise.resolve(tx.parseTextbookDiseasePick(JSON.stringify({diseases:x}),new Set(["甲","乙","丙","丁","戊"])));
    assert.deepEqual(await tx.pickTextbookDiseasesForCase({...filled,history},undefined,{modelPicks}),target);
  }
}
assert.equal(calls.length,0);
reset();
replies.push({patterns:strong},same);
assert.deepEqual(await merged(filled),[target,first[1]],"不需要选病时仍须发经方检索和核对");
assert.deepEqual(calls.map(c=>c.messages[0].content.slice(0,6)),["你是中医经方","你是中医病历"]);
for (const [mode, trim, current, expected] of [
  ["v1","on",filled,target],
  ["v2","off",filled,target],
  ["v2","on",{...filled,authoritativeAge:11},target],
  ["v2","on",{...filled,refinements:["甲","甲"]},["危","甲","丙","丁"]],
  ["v2","on",{...filled,chiefComplaint:"正常"},["危","甲","乙","丁"]],
]) {
  reset(mode);
  process.env.CDSS_V2_M03_RETRIEVAL_TRIM = trim;
  replies.push({diseases:["戊"]});
  assert.deepEqual(await tx.pickTextbookDiseasesForCase(current),expected);
  assert.equal(calls.length,1);
}
reset();
assert.deepEqual(await merged({...filled,safetyGate:{status:"red_flag"}}),[target,[]]);
assert.equal(calls.length,0);
console.log("检索请求合成回归通过", {prior,compact,systemCharsSaved:sum(prior)-sum(compact),checkedPriorities:subsets.length*3});
