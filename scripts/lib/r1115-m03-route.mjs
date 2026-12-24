// 第一一五轮：辨证路由整链的打桩回放（不外联），test:r1115-dx 与 test:r1116-spd 共用。并行两半、全部小任务按提示词认任务名，可单独加延迟。
// 载入本模块即设好生产形状的环境变量；模型请求一律由桩回答。
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJiti } from "jiti";

const cacheDir = mkdtempSync(join(tmpdir(), "r1115-dx-"));
Object.assign(process.env, {
  NODE_ENV: "test",
  AI_TEXT_PROVIDER: "deepseek",
  OPENAI_API_KEY: "test-only",
  OPENAI_BASE_URL: "https://api.deepseek.com/v1",
  BAILIAN_QWEN_API_KEY: "test-only",
  PRIMARY_STRUCTURED_FALLBACK_MODEL: "qwen3.8-flash",
  PRIMARY_DIAGNOSE_MODEL: "deepseek-flash",
  CONTROLLED_TERMINOLOGY_MODEL: "deepseek-flash",
  REASONING_CONTRACT_SIGNING_KEY: "test-only-r1115-dx-signing-key-0123456789",
  M03_PARALLEL_GENERATION: "true",
  CDSS_PIPELINE: "v1",
  CDSS_MODEL_CALL_MEMO: "false",
  CDSS_SMALL_TASK_MEMO: "true",
  CDSS_FINAL_CONSISTENCY_REVIEW: "on",
  CDSS_M03_FINAL_RATIONALE: "off",
  CDSS_DELIVERY_GATES: "off",
  CDSS_CLINICAL_FACTS_BACKSTOP: "false",
  CDSS_DEFAULT_CUSTOMER_ID: "r1115-dx",
  CDSS_API_CLIENT_ID: "r1115-dx-client",
  CDSS_API_CUSTOMER_IDS: "r1115-dx",
  CDSS_REQUIRE_API_AUTH: "false",
  CDSS_API_TOKEN: "",
  CDSS_REQUEST_ARCHIVE: "false",
  CDSS_STAGE_RESULT_REUSE: "false",
  CDSS_LINEAGE_ENTRIES: "off",
  CDSS_DECISION_MODEL: "off",
  CDSS_M05_PREFETCH: "false",
});
delete process.env.CDSS_M03_REVIEW_PREFETCH;
delete process.env.CDSS_M03_ELEMENT_CLOSURE_V2;
delete process.env.CDSS_V1_REWRITE_ON;
delete process.env.CDSS_V1_REWRITE_OFF;
globalThis.fetch = async () => { throw new Error("unexpected network request"); };

const jiti = createJiti(import.meta.url, { alias: {
  "@": `${process.cwd()}/src`,
  "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js`,
} });
export const lib = (name) => jiti.import(`../../src/lib/${name}.ts`);
const { normalizeCaseStateInput } = await lib("diagnosis-types");
const { resetSmallTaskMemoForTests } = await lib("small-task-memo.server");
const { POST } = await jiti.import("../../src/app/api/diagnosis/diagnose/route.ts");

// ── 合成病例与合成结论（不含真实病历）──
const evidence = { evidenceLevel: "model_inference", source: "本例四诊资料", confidence: "中" };
const state = (extra = "") => normalizeCaseStateInput({
  id: "synthetic-r1115-dx",
  patient: { age: 32, sex: "女" },
  chiefComplaint: "入睡困难",
  symptoms: { presentHistory: `时有心悸。睡中易醒。食少便溏。${extra}` },
  tongue: "舌淡白，苔薄白",
  pulse: "脉细弱",
});
const root = () => ({
  schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose",
  overview: {
    tcmDiseaseName: "不寐", primarySyndrome: "心血虚证", primarySyndromeResolution: "resolved",
    secondarySyndromes: [], primarySyndromeBasis: ["时有心悸", "舌淡白", "脉细弱"],
    tcmDiseaseRationale: "入睡困难，睡中易醒，属不寐。",
    tcmDiagnosticRationale: "心悸与舌淡脉细合参，心血不足而心神失养，属心血虚证。",
    tcmDifferentials: [{ syndrome: "心肾不交证", reason: "同属不寐的鉴别", distinguishingPoints: "心血失养与心肾不交须区别", typicalManifestation: "", nextCheck: null }],
    tcmDiseaseDifferentials: [
      { diseaseName: "多寐病", reason: "同属睡眠病症，需区分主症", distinguishingPoints: "主诉为入睡困难", nextCheck: null },
      { diseaseName: "健忘", reason: "同见心神失养", distinguishingPoints: "须核实记忆情况", nextCheck: null },
    ],
    // 病历没写过便血、呕吐：客户输出变换会改写这些否认句，预测稿漏掉那一步就和真正通读的稿不一样。
    overallPathogenesis: "心血亏虚，心神失养，患者无便血", overallTherapy: "养血安神",
    recommendedFormulaDirection: "安神定志", recommendedFormulaNames: [], evidence,
  },
  westernDiagnosis: { primary: {
    name: "失眠症状", status: "考虑", confidence: "中", supportingFacts: ["入睡困难"],
    clinicalRationale: "入睡困难伴睡中易醒，患者否认呕吐，考虑失眠症状。", limitations: [], suggestedChecks: [], evidence,
  }, differentials: [] },
  pathogenesis: {
    summary: "心血亏虚，心神失养",
    locationDifferentiation: { items: ["心"], details: [{ location: "心", basis: "时有心悸" }], resolution: "resolved", evidence },
    natureDifferentiation: { items: ["血虚"], resolution: "resolved", evidence },
    chain: [{ nodeId: "P1", patientFact: "时有心悸", syndromeEvidence: "舌淡白，脉细弱", pathogenesis: "心血亏虚则心神失养", therapyDirection: "养血安神", evidence }],
    uncertainties: [{ item: "出血情况", reason: "尚待问诊", affects: "血虚程度" }],
  },
  therapy: { overallPrinciple: "虚则补之", overallMethod: "养血安神", subTherapies: [{ therapy: "养血安神", targetPathogenesis: "心血亏虚", priority: "主要" }] },
  management: { followupSafetyNet: "如症状持续或加重及时复诊。" },
});

export const parseDelivered = (content) => JSON.parse(content.match(/<!-- DIAGNOSIS_JSON_START -->([\s\S]*?)<!-- DIAGNOSIS_JSON_END -->/u)[1]);

const ok = (content) => new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { headers: { "Content-Type": "application/json" } });
const sse = (value) => new Response(
  `data: ${JSON.stringify({ choices: [{ delta: { content: JSON.stringify(value) } }] })}\n\n` +
  'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', { headers: { "Content-Type": "text/event-stream" } });

const isReview = (system) => system.includes("在门诊辅助诊疗结果交给医生之前做最后一遍通读");
const isTerminology = (system) => system === "你只执行闭集术语等价映射；候选外一律弃权。";

/** 术语归一的桩：对每个目标选第一个候选、置信 0.95。候选来自请求本身。 */
function terminologyReply(user) {
  const targets = JSON.parse(user.slice(user.indexOf("\n[") + 1));
  return JSON.stringify({ decisions: targets.map((target) => ({ key: target.key, candidateId: target.candidates[0].id, confidence: 0.95 })) });
}

let floor = 800;
let cacheFileIndex = 0;
/**
 * 跑一次辨证路由。scenario：
 *  delays：按任务名加延迟（毫秒）；reviewPatch：通读改待核实（P3 用不到）；
 *  keepTerminologyCache：复用上一次的术语缓存键（P4，制造全部命中缓存）；
 *  small：按系统提示词指定某件小核对的答复（返回 undefined 用缺省答复）；
 *  rejectFirstPass：改首轮中医半的函数（P3 用它让首轮过得了供应商 schema、过不了辨证合同），修复轮回一份接地的、总病机换了一句的稿。
 */
export async function runRoute(env = {}, scenario = {}) {
  resetSmallTaskMemoForTests();
  const saved = {};
  // 术语缓存是进程内的：两臂各用一个不同的置信下限（缓存键的一部分），让两臂都从冷缓存起，只有键不同、请求体相同。
  if (!scenario.keepTerminologyCache) floor += 1;
  const applied = {
    CDSS_M03_REVIEW_PREFETCH: undefined, CDSS_SMALL_TASK_MEMO: "true", CDSS_FINAL_CONSISTENCY_REVIEW: "on",
    CONTROLLED_TERMINOLOGY_MIN_CONFIDENCE: `0.${floor}`, CONTROLLED_TERMINOLOGY_CACHE_PATH: join(cacheDir, `terms-${cacheFileIndex += 1}.json`),
    CDSS_M03_ELEMENT_CLOSURE_V2: undefined, CDSS_V1_REWRITE_ON: undefined, ...env,
  };
  for (const [key, value] of Object.entries(applied)) {
    saved[key] = process.env[key];
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  const requests = [];
  const logs = [];
  const previousFetch = globalThis.fetch;
  const previousLog = console.info;
  const previousWarn = console.warn;
  console.info = (tag, value) => { if (typeof tag === "string" && tag.startsWith("[tcm-cdss:")) logs.push([tag, value]); };
  console.warn = console.info;
  const candidate = root();
  globalThis.fetch = async (_url, init) => {
    if (typeof init?.body !== "string") return new Response(null, { status: 404 });
    const body = JSON.parse(init.body);
    if (!body.messages) return new Response(null, { status: 404 });
    const system = String(body.messages[0]?.content || "");
    const user = String(body.messages.at(-1)?.content || "");
    const repair = !body.stream && user.includes("【M03硬合同修复·中医半】");
    const task = body.stream ? (/synthetic-western/u.test(user) ? "main-western" : "main-tcm")
      : repair ? "repair" : isReview(system) ? "review" : isTerminology(system) ? "terminology" : `small:${system.slice(0, 16)}`;
    requests.push({ task, body: init.body, at: Date.now() });
    await new Promise((resolve) => setTimeout(resolve, scenario.delays?.[task] ?? (task.startsWith("small:") ? scenario.delays?.small : undefined) ?? 10));
    if (task === "review") {
      // 答复随通读看到的草稿而变（病机链空与否）：预测落空时若错用了预发那一份答复，交付内容就会变。
      const reason = user.includes('"病机链":[]') ? "尚待核实睡眠时长" : "尚待核实入睡时长";
      return ok(JSON.stringify({ review: [{ field: "待核实", kind: "②", evidence: "出血情况", problem: "改写条目" }],
        patch: { 待核实: [{ 项目: "睡眠情况", 原因: reason }] } }));
    }
    if (task === "terminology") return ok(terminologyReply(user));
    const custom = task.startsWith("small:") ? scenario.small?.(system, user) : undefined; // 指定某件小核对的答复
    if (custom !== undefined) return ok(JSON.stringify(custom));
    const tcmHalf = Object.fromEntries(Object.entries(candidate).filter(([key]) => key !== "westernDiagnosis" && key !== "management"));
    // 修复稿换了一句总病机：术语归一在修复轮要对新输入再发一次请求（P3 据此钉住修复轮不再预发）。
    const repaired = { ...tcmHalf, overview: { ...tcmHalf.overview, overallPathogenesis: "心血亏虚，神不守舍，患者无便血" } };
    if (task === "repair") return ok(JSON.stringify(repaired));
    if (!body.stream && system.startsWith("你是病历事实核对器")) return ok(JSON.stringify({ claims: [] }));
    if (!body.stream) return ok(JSON.stringify(/并行分工·西医半/u.test(user) ? { westernDiagnosis: candidate.westernDiagnosis, management: candidate.management } : {}));
    if (/并行分工·中医半/u.test(user)) {
      return sse(scenario.rejectFirstPass ? scenario.rejectFirstPass(tcmHalf) : tcmHalf);
    }
    return sse(candidate);
  };
  const startedAt = Date.now();
  try {
    const response = await POST(new Request("http://localhost/api/diagnosis/diagnose", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ caseState: state(scenario.extraHistory) }),
    }));
    assert.equal(response.status, 200);
    const lines = (await response.text()).trim().split("\n").map((line) => JSON.parse(line));
    const content = lines.findLast((frame) => frame.content?.includes("<!-- DIAGNOSIS_JSON_START -->"))?.content;
    assert.ok(content, `应有终稿 ${JSON.stringify(lines.slice(-4))}`);
    const elapsed = Date.now() - startedAt;
    // 让预发的回调跑完，避免落进下一轮。
    await new Promise((resolve) => setTimeout(resolve, 50));
    return { content, reasoning: parseDelivered(content), requests, logs, elapsed };
  } finally {
    globalThis.fetch = previousFetch;
    console.info = previousLog;
    console.warn = previousWarn;
    for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  }
}

export const bodiesByTask = (run) => Object.fromEntries([...new Set(run.requests.map((r) => r.task))].sort()
  .map((task) => [task, run.requests.filter((r) => r.task === task).map((r) => r.body).sort()]));
// 开方侧的前置预取（交付后才发）跨请求有自己的缓存，前面先跑一次暖上。
export const prefetchLogs = (run) => run.logs.filter(([tag]) => tag === "[tcm-cdss:telemetry] m03_review_prefetch").map(([, value]) => value.outcome);
/** 除预发计数与耗时类以外的遥测行（按标签计数）。 */
export const otherLogs = (run) => run.logs.map(([tag]) => tag).filter((tag) => !tag.includes("m03_review_prefetch") && !tag.includes("timing")).sort();
// 术语缓存键带置信下限：两臂下限不同，交付里不含它（terminologyMappings 不记下限），可逐字节比较。
export const OFF = { CDSS_M03_REVIEW_PREFETCH: "false" };
export const cleanup = () => rmSync(cacheDir, { recursive: true, force: true });
