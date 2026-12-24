// 第一一五轮：开方 → 随访整链的打桩回放（不外联）。模型全部按任务名打桩，可给每类任务单独加延迟。
// 处方来自仓库夹具里的已交付结果，转成首轮模型写的提案形状；辨证结果取自同一份载荷。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createJiti } from "jiti";
import { tempDir } from "./temp-dir.mjs";
import { wireFixture } from "../fixtures/r1064-m04/wire-fixture.mjs";

export const START = "<!-- DIAGNOSIS_JSON_START -->";
export const END = "<!-- DIAGNOSIS_JSON_END -->";
const TENANT = "r1115-rx";

/** 生产缺省开关：终表、交付闸门等不设（用代码缺省），只把生产编排里显式打开的几项打开。 */
export function productionShapedEnv() {
  Object.assign(process.env, {
    NODE_ENV: "test", AI_TEXT_PROVIDER: "deepseek", OPENAI_API_KEY: "test-only", OPENAI_BASE_URL: "https://api.deepseek.com/v1",
    BAILIAN_QWEN_API_KEY: "test-only", PRIMARY_STRUCTURED_FALLBACK_MODEL: "qwen3.8-flash", PRIMARY_PRESCRIBE_MODEL: "deepseek-flash",
    PRIMARY_DIAGNOSE_MODEL: "deepseek-flash", CONTROLLED_TERMINOLOGY_MODEL: "deepseek-flash",
    REASONING_CONTRACT_SIGNING_KEY: "test-only-r1115-rx-signing-key-0123456789",
    CDSS_SMALL_TASK_MEMO: "true", CDSS_MODEL_CALL_MEMO: "true", CDSS_MODEL_CALL_MEMO_PATH: tempDir("r1115-memo-"),
    CDSS_FINAL_CONSISTENCY_REVIEW: "on", CDSS_M04_MODIFICATION_AUTHORING: "on",
    CDSS_DECISION_MODEL: "on", CDSS_DECISION_ROLE_DEFAULTS: "off", CDSS_CLINICAL_FACTS_BACKSTOP: "false", CDSS_LINEAGE_ENTRIES: "off", CONTROLLED_TERMINOLOGY_NORMALIZATION: "false",
    CDSS_DEFAULT_CUSTOMER_ID: TENANT, CDSS_API_CLIENT_ID: "r1115-rx-client", CDSS_API_CUSTOMER_IDS: TENANT,
    CDSS_REQUIRE_API_AUTH: "false", CDSS_API_TOKEN: "", CDSS_REQUEST_ARCHIVE: "false", CDSS_STAGE_RESULT_REUSE: "false",
  });
  for (const key of ["CDSS_M04_FINAL_CONTENT", "CDSS_M05_PREFETCH", "CDSS_M05_DRAFT_PREFETCH", "CDSS_M04_FINAL_CANDIDATE_M05_PREFETCH", "CDSS_M04_ROW_WARMUP",
    "CDSS_M04_FINAL_PARALLEL", "CDSS_M04_TOPUP_WARMUP", "CDSS_DELIVERY_GATES", "CDSS_DELIVERY_INVARIANTS", "CDSS_DELIVERY_REWRITE_LEDGER", "M05_FOLLOWUP_AUTHORING",
    "EVIMED_API_KEY", "EVIMED_GUIDE_API_KEY", "EVIMED_EVIDENCE_API_KEY"]) delete process.env[key];
}

const TASKS = [
  // 影子对照的决策题单独记名，可单独给延迟（test:r1115-dm）。
  ["shadow_caution", (body) => body.model === "decision-model" && /使用注意/u.test(body.questions?.q?.instructions || "")],
  ["decision", (body) => body.model === "decision-model"],
  ["main", (body) => body.stream === true],
  ["planner", (_b, system) => system.includes("门诊用药候选规划器")],
  ["acupoint", (_b, system) => system.includes("挑选回家自己按揉的保健穴位")],
  ["caution", (_b, system) => system.includes("只核对教材【使用注意】")],
  ["author", (_b, system) => system.includes("现在为这位患者写随证加减")],
  ["author_review", (_b, system) => system.includes("你是审方的中医主治医师")],
  ["author_recheck", (_b, system) => system.includes("审方医生认为下面这条随证加减有明确的错误")],
  ["fit", (_b, system) => system.includes("逐行核对随证加减")],
  ["fit_verify", (_b, system) => system.includes("有人认为下面这条随证加减不该留给本例")],
  ["topup", (_b, system) => system.includes("现在为本例补写随证加减")],
  ["topup_verify", (_b, system) => system.includes("下面这条随证加减针对本例病历里已有的一个表现")],
  ["claims", (_b, system) => system.includes("方义（方解）里药物功效说法的核对器")],
  ["review", (_b, system) => system.includes("在门诊辅助诊疗结果交给医生之前做最后一遍通读")],
  ["functions", (_b, system) => system.includes("逐味读病历、证候与方义中这一味的配伍分工")],
  ["screen_confirm", (_b, system) => system.includes("只判「待判」这一条")],
  ["cards", (_b, system) => system.includes("逐张核对治疗项目")],
  ["followup", (_b, system) => system.includes("随访方案的撰写者")],
];
const ok = (value) => new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: JSON.stringify(value) }, finish_reason: "stop" }],
  usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }), { headers: { "Content-Type": "application/json" } });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** 首轮分三段流出：写完候选方 → 写完加减 → 写完调护，段间各隔一段时间（生产约各占输出的 49%／16%／35%）。 */
function sse(value, pauses, at) {
  const text = JSON.stringify(value), encoder = new TextEncoder();
  // 流层每多 200 字才扫一次已闭合的字段：第二段至少比第一段多 205 字，与真实输出一样能在写调护时扫到（调护太短的夹具只能等写完）。
  const candidateCut = text.indexOf(',"patentAndWestern"') + 2;
  const cuts = [candidateCut, Math.min(text.length - 2, Math.max(text.indexOf('"nonPharma"') + '"nonPharma"'.length, candidateCut + 205)), text.length];
  const chunk = (content) => encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`);
  return new Response(new ReadableStream({ async start(controller) {
    let from = 0;
    for (const [index, cut] of cuts.entries()) {
      if (index) await wait(pauses[index - 1]);
      controller.enqueue(chunk(text.slice(from, cut))); from = cut;
      at[["candidate", "rows", "done"][index]] = Date.now();
      at.cpu = process.cpuUsage(); // 最后一次即首轮写完时；用来量首轮写完到交付之间的主线程计算
    }
    controller.enqueue(encoder.encode('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n')); controller.close();
  } }), { headers: { "Content-Type": "text/event-stream" } });
}
export const FOLLOWUP_LIFESTYLE = "饮食清淡易消化，少吃生冷油腻；按时作息，别太劳累，保持心情舒畅，每天适度散步。";
const FOLLOWUP = {
  reviewFocus: "复诊时医生会重点了解主要不适有没有减轻、胃口和睡眠怎样，并查看舌象和脉象；请您服药期间留意这些变化。",
  efficacyCriteria: "主要不适逐渐减轻，胃口、睡眠和精神体力恢复，说明治疗有效。",
  lifestyle: FOLLOWUP_LIFESTYLE, dimensions: ["饮食", "睡眠", "情志"], monitoringIndicators: ["主要不适的变化", "胃口与食量", "睡眠情况"], urgentSigns: ["高热不退", "呼吸困难"], timeline: [],
};

const read = (path) => JSON.parse(readFileSync(new URL(`../fixtures/${path}`, import.meta.url), "utf8"));
/** 夹具里全部带完整辨证结论的已交付处方。 */
export function deliveredCases() {
  const pairs = read("m04-salvage/delivered-pairs.json").cases;
  const out = Object.entries(pairs).map(([id, row]) => ({ id, m04: row.m04, m03: row.m03, record: JSON.parse(row.record), patient: row.patient }));
  for (const [id, row] of Object.entries(read("r1020/formula-cases.json"))) out.push({ id, m04: row.prescribe, input: row.input });
  out.push({ id: "postpartum", m04: read("chief-complaint-primacy/prod-20260804-postpartum-headache.m04.json") });
  out.push({ id: "c051", m04: read("r1028-c051-prescribe.json") });
  out.push({ id: "case3r3", m04: read("r1019/herbs-surface-cases.json").case3r3.prescribeStructured });
  const ge = read("r1070/gegen-qinlian.json");
  out.push({ id: "gegen", m04: ge.reasoning, recordText: ge.recordText });
  return out;
}
/** 已交付处方 → 首轮模型写的提案形状（只留模型会写的字段）。 */
export function proposalFrom(m04) {
  const candidate = m04.formula.candidates[0], care = m04.nonPharma || {};
  return {
    candidate: { name: candidate.name, applicable: "", notApplicable: "",
      herbs: candidate.herbs.map((herb) => ({ name: herb.name, dose: herb.dose, role: herb.role, targetKind: herb.targetKind, targetRef: herb.targetRef,
        structureRole: herb.structureRole ?? null, function: herb.function, processing: herb.processing ?? null, isToxic: false, decoctionRequirement: null })),
      formulaAnalysis: candidate.formulaAnalysis,
      decoction: { doseCount: candidate.decoction.doseCount, dosesPerDay: candidate.decoction.dosesPerDay || 1, administrationTimesPerDay: candidate.decoction.administrationTimesPerDay || 2, method: "每日一剂，煎服", followUpNode: "复诊" } },
    patentAndWestern: [],
    modifications: (m04.formula.modifications || []).filter((row) => row.action === "加").map((row) => ({ trigger: row.triggerSource?.sourceQuote || String(row.trigger).replace(/^本例已见/u, ""), herbName: row.herbName,
      actionType: "add", dose: row.doseOrHandling, targetRef: m04.pathogenesis?.chain?.[0]?.nodeId || "P1", reason: row.reason })),
    nonPharma: { diet: care.diet || "清淡饮食。", lifestyle: care.lifestyle || "规律作息。", emotion: care.emotion || "调畅情志。", exercise: care.exercise || "适度散步。",
      precautions: (care.precautions || []).slice(0, 4), tcmTreatments: [] },
  };
}

export async function createRig() {
  const jiti = createJiti(import.meta.url, { alias: { "@": `${process.cwd()}/src`, "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js` } });
  const lib = (name) => jiti.import(`${process.cwd()}/src/lib/${name}.ts`);
  const { ReasoningV2Schema, normalizeCaseStateInput } = await lib("diagnosis-types");
  const { signDiagnoseReasoning, buildDiagnoseContractSignatureContext } = await lib("reasoning-contract-signature");
  const { stripDiagnosisJSON } = await lib("diagnosis-parse");
  const { resetSmallTaskMemoForTests } = await lib("small-task-memo.server");
  const { resetModelCallMemoForTests } = await lib("model-call-memo.server");
  const { resetDecisionModelForTests } = await lib("decision-model.server");
  const { resetDecisionShadowForTests } = await lib("decision-shadow.server");
  const { resetAuthoredFollowupCache } = await lib("m05-followup-authoring.server");
  const { POST: prescribe } = await jiti.import(`${process.cwd()}/src/app/api/diagnosis/prescribe/route.ts`);
  const { POST: assess } = await jiti.import(`${process.cwd()}/src/app/api/diagnosis/assess/route.ts`);

  /** 合成病例（与 test:r1108-m04-parallel 同一份）。 */
  const { prior, proposal } = wireFixture(ReasoningV2Schema);
  const evidence = { evidenceLevel: "model_inference", source: "本例四诊资料", confidence: "中" };
  const wireCase = {
    // 调护写到与真实输出相近的长度：流层每多 200 字才扫一次，太短时写完才扫到。
    id: "wire", proposal: { ...proposal, nonPharma: { ...proposal.nonPharma,
      diet: "三餐定时定量，早餐可用山药小米粥，午晚餐以软烂易消化的米面、瘦肉、鱼肉和熟蔬菜为主，每餐七分饱，少量多餐；少吃生冷瓜果、油炸和甜腻食物，不喝冰镇饮料。",
      lifestyle: "按时作息，晚上十一点前入睡，避免过度劳累；注意腹部保暖，天气变凉时及时添衣，不坐卧潮湿的地方。",
      emotion: "保持心情平和，进食时不生气、不看手机，遇到烦心事可以找家人聊一聊。",
      exercise: "饭后半小时缓慢散步十五到二十分钟，以身体微微发热、不觉得累为度。" } },
    state: { patient: { age: 42, sex: "男" }, chiefComplaint: "食少便溏两周",
      symptoms: { presentHistory: "食少倦怠，大便溏薄，餐后腹胀，时有嗳气，口淡无味，夜间多汗。" }, tongue: "舌淡白，苔薄白", pulse: "脉细弱",
      medicationHistory: "否认用药", allergyHistory: "否认过敏" },
    m03: ReasoningV2Schema.parse({ ...prior, formula: null,
      overview: { ...prior.overview, tcmDiseaseName: "泄泻", primarySyndromeResolution: "resolved", primarySyndromeBasis: ["食少倦怠", "大便溏薄"], tcmDiseaseRationale: "大便溏薄两周，属泄泻。",
        tcmDifferentials: [], tcmDiseaseDifferentials: [], tcmDiagnosticRationale: "食少倦怠，大便溏薄，舌淡白，脉细弱，合参属脾胃虚弱证。", overallTherapy: "健脾益气，化湿和中", recommendedFormulaDirection: "健脾化湿", evidence },
      pathogenesis: { ...prior.pathogenesis, summary: "脾胃虚弱，运化无力", uncertainties: [],
        locationDifferentiation: { items: ["脾"], details: [{ location: "脾", basis: "食少倦怠" }], resolution: "resolved", evidence },
        natureDifferentiation: { items: ["气虚"], resolution: "resolved", evidence } },
      westernDiagnosis: { primary: { name: "腹泻", status: "考虑", confidence: "中", supportingFacts: ["大便溏薄"], clinicalRationale: "食少便溏两周，大便溏薄，考虑腹泻。", limitations: [], suggestedChecks: [], evidence }, differentials: [] },
      management: { followupSafetyNet: "如症状持续或加重及时复诊。" } }),
  };
  /** 夹具病例 → 可跑的病例（病历缺失时用辨证依据里的病历原句拼现病史）。 */
  const caseFrom = (row) => {
    const rest = structuredClone(row.m03 || row.m04);
    for (const key of ["contractSignature", "clinicalReview"]) delete rest[key];
    const facts = [...new Set([...(rest.overview?.primarySyndromeBasis || []), ...(rest.pathogenesis?.chain || []).flatMap((node) => [node.patientFact, node.syndromeEvidence]),
      ...(rest.westernDiagnosis?.primary?.supportingFacts || [])].filter(Boolean))];
    const input = row.input && typeof row.input === "object" ? row.input : {};
    const history = row.record?.["现病史"] || row.recordText || `${facts.join("。")}。`;
    return { id: row.id, proposal: proposalFrom(row.m04), m03: { ...rest, stage: "diagnose", formula: null, nonPharma: null },
      state: { patient: { sex: row.patient?.sex || input.patient?.sex || "女", age: row.patient?.age ?? input.patient?.age ?? (row.id === "f31" ? 5 : 45) },
        chiefComplaint: input.chiefComplaint || facts[0] || rest.overview?.tcmDiseaseName, ...(input.tongue ? { tongue: input.tongue } : {}), ...(input.pulse ? { pulse: input.pulse } : {}),
        symptoms: input.symptoms && Object.keys(input.symptoms).length ? input.symptoms : { 现病史: history, ...(row.record || {}) }, medicationHistory: "否认用药", allergyHistory: "否认过敏" } };
  };

  /** 跑一次开方，随后（followUpAfterMs 后）按外部接口直调的形状调随访。 */
  async function run(item, scenario = {}) {
    resetSmallTaskMemoForTests(); resetModelCallMemoForTests(); resetAuthoredFollowupCache();
    process.env.CDSS_MODEL_CALL_MEMO_PATH = tempDir("r1115-memo-");
    const saved = globalThis.fetch, savedInfo = console.info, savedWarn = console.warn;
    const savedEnv = Object.fromEntries(Object.keys(scenario.env || {}).map((key) => [key, process.env[key]]));
    Object.assign(process.env, scenario.env || {});
    const requests = [], logs = [], stream = {};
    console.info = (...args) => { logs.push(args); if (process.env.R1115_SHOW) savedInfo(...args); };
    console.warn = (...args) => { logs.push(args); if (process.env.R1115_SHOW) savedWarn(...args); };
    resetDecisionModelForTests(); resetDecisionShadowForTests();
    globalThis.fetch = async (_url, init) => {
      if (typeof init?.body !== "string") return new Response(null, { status: 404 });
      const body = JSON.parse(init.body);
      const system = String(body.messages?.[0]?.content || ""), user = String(body.messages?.at(-1)?.content || "");
      const task = TASKS.find(([, match]) => match(body, system))?.[0] || `other:${system.slice(0, 18)}`;
      const entry = { task, body: init.body, user, at: Date.now() };
      requests.push(entry);
      await wait(scenario.delays?.[task] ?? 15);
      entry.done = Date.now();
      const custom = scenario.reply?.(task, user, body);
      if (custom !== undefined) return ok(custom);
      if (task === "decision" || task === "shadow_caution") {
        const keys = Object.keys(body.questions.q.criteria);
        const chosen = scenario.decide?.(body) || keys[0], rest = 0.1 / (keys.length - 1);
        return Response.json({ model: "decision-model", answers: { q: { type: "choice", probabilities: Object.fromEntries(keys.map((key) => [key, key === chosen ? 0.9 : rest])) } }, usage: { input_tokens: 1 } });
      }
      if (task === "main") {
        const next = structuredClone(item.proposal);
        scenario.editProposal?.(next);
        return sse(next, scenario.pauses || [20, 20], stream);
      }
      if (task === "author") return ok({ findings: [], keep: (JSON.parse(user).existing || []).map((row) => row.index), drop: [], rows: [] });
      if (task === "author_review" || task === "author_recheck" || task === "topup_verify") return ok({ why: "对症", check: "属实", confirmed: true });
      if (task === "fit" || task === "topup") return ok({ rows: [] });
      if (task === "caution") return ok({ applies: [] });
      if (task === "claims") return ok({ claims: [] });
      if (task === "review") return ok({ review: [], patch: {} });
      if (task === "functions") return ok({ rows: [] });
      if (task === "screen_confirm") return ok({ why: "合适", v: "ok" });
      if (task === "followup") return ok(FOLLOWUP);
      return new Response("{}", { status: 400 });
    };
    try {
      const state = normalizeCaseStateInput({ ...structuredClone(item.state), id: `synthetic-r1115-${item.id}`, customerId: TENANT });
      const reasoningDiagnose = signDiagnoseReasoning(structuredClone(item.m03), buildDiagnoseContractSignatureContext(state));
      const post = (route, name, caseState) => route(new Request(`http://localhost/api/diagnosis/${name}`, { method: "POST", headers: { "Content-Type": "application/json", "x-cdss-customer-id": TENANT }, body: JSON.stringify({ caseState }) }));
      const started = Date.now();
      const response = await post(prescribe, "prescribe", { ...state, reasoningDiagnose });
      const text = await response.text();
      const prescribeDone = Date.now();
      const tailCpu = stream.cpu ? process.cpuUsage(stream.cpu) : { user: 0, system: 0 };
      assert.equal(response.status, 200, text.slice(0, 400));
      const frames = text.trim().split("\n").map((line) => JSON.parse(line));
      const content = frames.findLast((frame) => frame.content?.includes(START))?.content;
      const result = { requests, logs, stream, started, ms: prescribeDone - started, tailCpuMs: (tailCpu.user + tailCpu.system) / 1000, prescribeDone, content, raw: text };
      if (!content) return result;
      result.reasoning = JSON.parse(content.slice(content.lastIndexOf(START) + START.length, content.indexOf(END, content.lastIndexOf(START))));
      if (scenario.assess !== false) {
        await wait(scenario.followUpAfterMs ?? 0);
        const assessStarted = Date.now();
        const assessed = await post(assess, "assess", { ...state, reasoningDiagnose, phase: "assess", prescription: content, reasoningPrescribe: result.reasoning });
        const assessText = await assessed.text();
        assert.equal(assessed.status, 200, assessText.slice(0, 400));
        result.assessMs = Date.now() - assessStarted;
        result.assessText = assessText.trim().split("\n").map((line) => JSON.parse(line)).map((frame) => typeof frame.content === "string" ? frame.content : "").join("");
      }
      await wait(60 + Math.max(15, ...Object.values(scenario.delays || {}))); // 预发落空的请求落地后再统计
      result.byTask = {};
      for (const { task, body } of requests) (result.byTask[task] ||= []).push(body);
      for (const list of Object.values(result.byTask)) list.sort();
      result.stripped = stripDiagnosisJSON(content);
      return result;
    } finally {
      globalThis.fetch = saved; console.info = savedInfo; console.warn = savedWarn;
      for (const [key, value] of Object.entries(savedEnv)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    }
  }
  const lookups = (run) => run.logs.filter(([tag]) => String(tag).includes("m05_followup_lookup")).map(([, detail]) => `${detail.origin}:${detail.outcome}`);
  return { lib, jiti, wireCase, caseFrom, run, lookups };
}

/** 交付里与请求时刻有关的字段先抹掉；其余逐字节比较。 */
const VOLATILE = /"(?:signedAt|issuedAt|generatedAt|createdAt|updatedAt|timestamp|requestId|attemptId|reviewedAt|nonce)"\s*:\s*"[^"]*"/gu;
export const stable = (content) => String(content).replace(VOLATILE, (match) => match.replace(/:\s*"[^"]*"$/u, ':"*"'))
  .replace(/%22(?:signedAt|auditedAt|issuedAt)%22%3A%22[^%]*(?:%3A[^%]*)*%22/gu, "*");
