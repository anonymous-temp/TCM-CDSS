// Node 24 合成检索回归：教材选病、经方方证、方名改写、证候重排四项小任务的请求逐字节钉住（v2 的合并与
// 裁剪写法已删除，2026-12-16）。模型传输、病例边界与教材夹具由本文件提供，请求组装、经方目录与闭集用生产模块。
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
    export const textbookCandidatesForCase = () => [], textbookDiseaseDefinition = () => "";
    export const textbookDiseaseWesternEquivalents = () => ({甲:["甲别名","另一别名"]});
    export const knowledgeGapPreferredDiseases = x => x.chiefComplaint.includes("缺项") ? ["丙"] : []`,
  "./tcm-disease-defining-findings": `
    export const diseaseRecordContext = s => ({ ageYears:s.authoritativeAge ?? s.patient.age, refinements:s.refinements, recordText:s.chiefComplaint });
    export const textbookDiseaseRefinementMatches = c => (c.refinements ?? []).map(section => ({section,definition:"定义",evidence:["所见"]}))`,
  "./history-stated-textbook-disease": `
    export const historyStatedDiseasesForCase = s => s.history, withHistoryStatedDiseaseFirst = (x,y) => y && x.length ? [y,...x.filter(v => v!==y)] : x`,
  // 主诉对位（第一一〇轮）在这里一律当作「只有一个问题」，不问决策模型；它自己由 test:r1110-main 核。
  "./visit-lead-problem.server": "export const chiefComplaintLeadProblem = x => x.normalize('NFKC').trim(), leadDiseaseVerdict = async () => undefined",
  "./western-record-course": "export const withoutTrailingCourse = x => x",
  // 决策模型影子对照（第一一五轮）不是检索请求：只发不等、不进结果，它自己由 test:r1115-dm 核。
  "./decision-shadow.server": "export const shadowSameFinding = () => undefined, decisionRole = () => 'off'",
  // 决策模型进检索各环节（第一一六轮）缺省 off，这里钉的是 off 档的请求；它自己由 test:r1116-dma 核。
  "./decision-retrieval.server": "export const DISEASE_CANDIDATES_MAX = 7, caseFactsOf = () => ({}), diseasesByDecision = async () => [], preferredDiseaseByDecision = async () => undefined, shadowDiseasePick = () => undefined, rankSyndromesByDecision = async () => undefined, shadowSyndromeRerank = () => undefined",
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
    if (name.startsWith("./")) return {shortCircuit:true, url:new URL(name + ".ts", lib).href};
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
hooks.deregister();

const state = {
  chiefComplaint: "怕风、出汗两日", patient: { sex:"女", age:32 }, pulse:"脉浮缓",
  symptoms: { presentHistory:"出汗多，一吹风就觉得冷，鼻子呼呼响。", 体格检查:"检查甲", 月经史:"甲|乙" },
};
const strong = [{ pattern:"桂枝汤证", evidence:[
  {quote:"出汗多", symptom:"汗出"}, {quote:"一吹风就觉得冷", symptom:"恶风"}, {quote:"鼻子呼呼响", symptom:"鼻鸣"},
]}];
const same = {verdicts:[1,2,3].map(id => ({id,match:"same"}))};
memo.resetSmallTaskMemoForTests();
Object.assign(process.env, {
  CDSS_SMALL_TASK_MEMO:"true", CDSS_JINGFANG_PATTERN_PICK:"true", CDSS_TEXTBOOK_DISEASE_PICK:"true",
  FORMULA_RECALL_NORMALIZATION:"true", SYNDROME_HYPOTHESIS_RERANK:"true",
});
const sha = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
replies.push({diseases:["甲"]}, {patterns:strong}, same, "恶风、汗出", {rankings:[{syndromeId:"id0",relevance:0.8}]});
assert.deepEqual(await tx.pickTextbookDiseasesForCase(state), ["甲"]);
assert.equal((await jf.pickJingfangPatternsForCase(state))[0]?.patternName,"桂枝汤证");
assert.equal(await rn.normalizeCaseTextForFormulaRecall(state),"恶风、汗出");
assert.deepEqual(await rank.rerankSyndromeHypothesesForFormulaRecall(state), [{syndromeId:"id0",relevance:0.8}]);
assert.equal(calls.length,5);
// 1fdb1a8e 合成调用中五份消息逐字冻结。字节摘要包含实际经方目录。
assert.equal(sha(calls.map(c=>c.messages)),"029dda6966e9621d9c55111fad6fde8160fc4606ab6204e09c8448b22194b5ca");
console.log("检索请求合成回归通过");
