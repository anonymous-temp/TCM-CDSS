// 第一一六轮 DMB 用例的共用场景：八个收尾小环节各跑一次，记下发给模型的全部请求与返回值。
// 只用改动前就有的导出，所以同一份场景既跑现行代码，也能对着改动前的 src 录指纹（test-r1116-dmb.mjs 里钉住）。
// 模型全部打桩、不外联。决策模型端点的答复由 reply.decision(state, question) 决定（返回概率对象、"fail" 或 Response）。
import { createHash } from "node:crypto";

export const SCENARIO_ENV = {
  NODE_ENV: "test", AI_TEXT_PROVIDER: "openai-compatible", OPENAI_API_KEY: "stub", OPENAI_BASE_URL: "https://api.deepseek.com",
  OPENAI_MODEL: "deepseek-flash", CONTROLLED_TERMINOLOGY_MODEL: "deepseek-flash", BAILIAN_QWEN_API_KEY: "stub",
  PRIMARY_STRUCTURED_FALLBACK_MODEL: "qwen3.8-flash",
  CDSS_SMALL_TASK_MEMO: "false", CDSS_MODEL_CALL_MEMO: "false", CDSS_DECISION_MODEL: "on", CDSS_DECISION_ROLE_DEFAULTS: "off",
  CDSS_DECISION_MODEL_FAILURE_WINDOW_MS: "0",
};

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 打桩 fetch。reply.chat(body) 返回 JSON 内容（或 "fail"/Response）；reply.delay(body) 返回毫秒。 */
export function installFetchStub(reply) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    const systemone = String(url).endsWith("/systemone");
    const entry = { kind: systemone ? "decision" : "chat", model: body.model, body, at: Date.now() };
    calls.push(entry);
    const delay = reply.delay?.(entry) || 0;
    if (delay) await wait(delay);
    if (systemone) {
      const answer = reply.decision?.(body.state, body.questions.q) ?? "fail";
      if (answer instanceof Response) return answer;
      if (answer === "fail") return new Response("{}", { status: 500 });
      entry.done = Date.now();
      return Response.json({ model: "decision-model", answers: { q: { type: "choice", probabilities: answer } }, usage: { input_tokens: 1 } });
    }
    const content = reply.chat?.(body);
    if (content instanceof Response) return content;
    if (content === undefined || content === "fail") return new Response("{}", { status: 500 });
    entry.done = Date.now();
    return Response.json({ choices: [{ index: 0, message: { role: "assistant", content: typeof content === "string" ? content : JSON.stringify(content) }, finish_reason: "stop" }] });
  };
  return calls;
}

export const requestDigest = (calls, result) => createHash("sha256")
  .update(JSON.stringify({ requests: calls.map((call) => JSON.stringify(call.body)).sort(), result: result ?? null }))
  .digest("hex").slice(0, 16);

const system = (body) => body.messages?.[0]?.content || "";
const user = (body) => body.messages?.at(-1)?.content || "";

// ── 各场景 ──────────────────────────────────────────────────────────────

export const HERB_RECORD = "现病史：脘腹胀满，食少便溏，乏力，时有脾胃虚寒之象。既往：无特殊。";
const START = "<!-- DIAGNOSIS_JSON_START -->";
const END = "<!-- DIAGNOSIS_JSON_END -->";
export const herbContent = (names = ["黄连", "熟地黄"]) => `${START}\n${JSON.stringify({
  therapy: { overallMethod: "健脾和胃" },
  formula: { candidates: [{ herbs: names.map((name) => ({ name, role: "臣", function: "清热", dose: "6g" })), formulaAnalysis: "本方健脾。" }], modifications: [] },
})}\n${END}`;

/** 第一家对每条条件都说适用（摘录取自病历），第二家答案可另给。 */
export function herbReply({ first = "all", second = "all" } = {}) {
  return (body) => {
    const rows = JSON.parse(user(body)).rows;
    const mode = body.model === "qwen3.8-flash" ? second : first;
    if (mode === "fail") return "fail";
    return { applies: (mode === "none" ? [] : rows).map((row) => ({ id: row.id, quote: "食少便溏", mention: "食少便溏" })) };
  };
}

export const COVERAGE_RECORD = "主诉：咳嗽3天。现病史：咳嗽痰多色白质稀，量多易咯，胸闷，恶寒。舌苔白腻，脉浮滑。";
export const coverageContent = JSON.stringify({
  overview: { tcmDiseaseName: "咳嗽", primarySyndrome: "风寒袭肺证" },
  therapy: { overallMethod: "疏风散寒，宣肺止咳" },
});
/** 提名：一组主症没人管（宣肺化痰）；第二家（复核）答 confirmed=true。 */
export function coverageReply({ verify = true } = {}) {
  return (body) => {
    if (/逐组|按组列出来/u.test(system(body))) return { groups: [{ findings: ["咳嗽痰多色白质稀，量多易咯"], coveredBy: null, item: "燥湿化痰" }] };
    return { confirmed: verify, why: "痰多" };
  };
}

export const LENS_RECORD = "现病史：发热两天，口渴，小便短黄。舌苔黄腻，脉数。";
export const lensContent = JSON.stringify({
  overview: {
    primarySyndrome: "暑湿伤表证", tcmDiagnosticRationale: "发热口渴，舌苔黄腻、脉数，属暑湿伤表。从温病学派看，本例湿重于热、津液未伤。",
  },
});
export function lensReply({ verify = true } = {}) {
  return (body) => {
    if (/逐条列出来/u.test(system(body))) return { claims: [{ claim: "津液未伤", against: "口渴，小便短黄" }] };
    return { confirmed: verify };
  };
}

export const NAME_SAMPLE = "功能性胃肠紊乱";
/** 两家都在候选里挑第一条。 */
export function nameReply({ second = "same" } = {}) {
  return (body) => {
    const { candidates } = JSON.parse(user(body));
    if (body.model === "qwen3.8-flash" && second === "null") return { same: null };
    if (body.model === "qwen3.8-flash" && second === "other") return { same: candidates.at(-1) };
    return { same: candidates[0] };
  };
}

export const FUNCTION_REASONING = {
  overview: { tcmDiseaseName: "胁痛", primarySyndrome: "肝郁气滞证" },
  therapy: { overallMethod: "疏肝理气" },
  formula: { candidates: [{ formulaAnalysis: "柴胡疏肝解郁，白芍柔肝。", herbs: [
    { name: "柴胡", role: "君", targetPathogenesis: "肝郁气滞" }, { name: "白芍", role: "臣", targetPathogenesis: "肝体失养" },
  ] }] },
};
export const FUNCTION_PATIENT = { recordText: "主诉：胁痛1周。现病史：两胁胀痛，情志不舒则加重。", sex: "男", ageYears: 40 };
export const functionReply = () => (body) => {
  const { herbs } = JSON.parse(user(body));
  return { rows: herbs.map((herb) => ({ name: herb.name, function: herb.name === "柴胡" ? "疏肝解郁" : "柔肝止痛" })) };
};

// ── 定稿依据两稿 ─────────────────────────────────────────────────────────

const evidence = { evidenceLevel: "model_inference", source: "本例四诊资料", confidence: "中" };
export const rationaleInput = (normalize) => normalize({
  id: "synthetic-rationale", patient: { age: 32, sex: "女" }, chiefComplaint: "入睡困难",
  symptoms: { presentHistory: "时有心悸。睡中易醒。" }, tongue: "舌淡白，苔薄白", pulse: "脉细弱",
});
export const rationaleRoot = () => ({
  schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose",
  overview: {
    tcmDiseaseName: "不寐", primarySyndrome: "心血虚证", primarySyndromeResolution: "resolved",
    secondarySyndromes: [], primarySyndromeBasis: ["时有心悸", "舌淡白", "脉细弱"],
    tcmDiseaseRationale: "入睡困难，睡中易醒，续睡艰难，以睡眠不得安稳为主症，病属不寐。",
    tcmDiagnosticRationale: "心悸与舌淡脉细合参，心血不足而心神失养，属心血虚证。",
    tcmDifferentials: [], tcmDiseaseDifferentials: [],
    overallPathogenesis: "心血亏虚，心神失养", overallTherapy: "养血安神",
    recommendedFormulaDirection: "安神定志", recommendedFormulaNames: [], evidence,
  },
  westernDiagnosis: { primary: { name: "失眠症状", status: "考虑", confidence: "中", supportingFacts: ["入睡困难"], clinicalRationale: "入睡困难伴睡中易醒，考虑失眠症状。", limitations: [], suggestedChecks: [], evidence }, differentials: [] },
  pathogenesis: {
    summary: "心血亏虚，心神失养",
    locationDifferentiation: { items: ["心"], details: [{ location: "心", basis: "时有心悸" }], resolution: "resolved", evidence },
    natureDifferentiation: { items: ["血虚"], resolution: "resolved", evidence },
    chain: [{ nodeId: "P1", patientFact: "时有心悸", syndromeEvidence: "舌淡白，脉细弱", pathogenesis: "心血亏虚则心神失养", therapyDirection: "养血安神", evidence }],
    uncertainties: [],
  },
  therapy: { overallPrinciple: "虚则补之", overallMethod: "养血安神", subTherapies: [{ therapy: "养血安神", targetPathogenesis: "心血亏虚", priority: "主要" }] },
  management: { followupSafetyNet: "如症状持续或加重及时复诊。" },
});

/** 按定稿上下文写一份合格首稿；soft 时去掉舌脉里脉的交代（只算「已记录没展开说」，软原因）。 */
export function rationaleOutline(context, { soft = false, hard = false, extraX = "", extraY = "" } = {}) {
  const { chief, tongue, pulse, conclusion } = context;
  const symptom = chief[0].term;
  const tongueText = tongue.map(({ term }) => term).join("、");
  const pulseText = pulse.map(({ term }) => term).join("、");
  return {
    s: "ok", d: [symptom], g: [[[symptom, "时有心悸"], "心血亏虚则神失所养", conclusion.names[0]]],
    t: ["s", tongueText, "舌质与血少相应"], p: ["s", pulseText, "脉道充盈欠足"], l: null,
    x: `${symptom}，睡中又容易醒，入睡与续睡均受扰，归于${conclusion.disease}。${extraX}`,
    y: `${symptom}，是心神失于濡养，到了夜间难以安定；睡中易醒，也与心神失养相应。时有心悸，为心血不足，心脉失于濡养。` +
      "心血不足，既不能充养心脉，也不能使神志入夜得安。" + `${tongueText}，舌质与血少相应。` +
      (soft ? "合看心神仍难濡养。" : `${pulseText}，提示脉道充盈不足。`) +
      extraY + (hard ? "母亲有高血压病史，本人便血多日。" : "") +
      `合参本次睡眠和心悸所见，故属${hard === "syndrome" ? "心肾不交证" : conclusion.names[0]}。`,
  };
}

export async function runRationale(lib, { outline = {}, claim, deadline = 8_000 } = {}) {
  const { normalizeCaseStateInput } = await lib("diagnosis-types");
  const { createFinalRationaleAuthor } = await lib("m03-final-rationale.server");
  const contexts = await lib("m03-final-rationale-context.server");
  const state = rationaleInput(normalizeCaseStateInput);
  const root = rationaleRoot();
  const context = contexts.buildFinalRationaleContext(root, state, "test-tenant");
  const events = [];
  let transports = 0;
  let claims = 0;
  const author = createFinalRationaleAuthor({
    state, scope: "test-tenant", mode: "on", signal: new AbortController().signal,
    deadline: (() => { const until = Date.now() + deadline; return () => until; })(),
    transport: async () => { transports++; return JSON.stringify(rationaleOutline(context.input, outline)); },
    claimCheck: async (...args) => { claims++; return claim ? claim(...args) : []; },
    observe: (event) => events.push(event),
  });
  const proposal = await author.propose(root);
  author.finish("new", true);
  return { pair: proposal?.pair ?? null, reasons: events[0]?.reasons ?? [], claims, transports, context };
}

// ── 西医依据两稿 ─────────────────────────────────────────────────────────

export const BASIS_RECORD = "患者性别：女\n主诉：头晕3天。现病史：头晕，起身时明显，伴乏力，无耳鸣，无呕吐。既往体健。";
export const BASIS_OLD = "头晕伴乏力，起身时明显，考虑头晕待查。";
export const BASIS_NEW = "本例以起身时头晕并乏力为主，无耳鸣呕吐，病因尚需进一步明确，需排除贫血与内耳病变。";
export const basisContent = JSON.stringify({ westernDiagnosis: { primary: { name: "头晕待查", clinicalRationale: BASIS_OLD }, candidates: [] } });
export const basisProposal = (overrides = {}) => ({
  summary: "头晕伴乏力", criteria: [], negatives: [{ point: "无耳鸣", quote: "无耳鸣" }], established: "yes", supportedName: "", establishmentQuote: "",
  hypotheses: [], level: "卧立位脉率与铁代谢检验待完善", exclude: [], text: BASIS_NEW, ...overrides,
});
export async function runBasis(lib, { proposal = basisProposal(), claim = async () => [], record = BASIS_RECORD } = {}) {
  const western = await lib("western-basis-authoring.server");
  let claims = 0;
  const content = await western.withAuthoredWesternBasis(basisContent, {
    recordText: record, chiefComplaint: "头晕3天", claimRecordText: record,
    claimCheck: async (...args) => { claims++; return claim(...args); },
  }, Promise.resolve({ name: "头晕待查", proposal }));
  return { rationale: JSON.parse(content).westernDiagnosis.primary.clinicalRationale, claims };
}

export async function runScenarios(lib, reply, names) {
  const caution = await lib("herb-caution-check.server");
  const coverage = await lib("m03-method-coverage.server");
  const lens = await lib("m03-lens-consistency.server");
  const western = await lib("western-name-standard.server");
  const review = await lib("final-consistency-review.server");
  process.env.CDSS_WESTERN_BASIS_AUTHORING = "true";
  const runs = {
    herb: () => caution.checkHerbCautions(herbContent(), { recordText: HERB_RECORD }),
    coverage: () => coverage.completeMethodCoverage(coverageContent, { recordText: COVERAGE_RECORD, chiefComplaint: "咳嗽3天" }),
    lens: () => lens.checkLineageLensInContent(lensContent, { recordText: LENS_RECORD, lineage: "warm-disease" }),
    name: () => western.standardIcdSynonym(NAME_SAMPLE),
    functions: () => review.selectFinalHerbFunctions(structuredClone(FUNCTION_REASONING), FUNCTION_PATIENT).then((map) => [...map]),
    rationale: () => runRationale(lib, { outline: { soft: true } }).then(({ pair, reasons, claims, transports }) => ({ pair, reasons, claims, transports })),
    basis: () => runBasis(lib),
  };
  const replies = {
    herb: herbReply(), coverage: coverageReply(), lens: lensReply(), name: nameReply(), functions: functionReply(),
  };
  const results = {};
  for (const name of names || Object.keys(runs)) {
    const calls = installFetchStub({ chat: reply?.chat?.[name] || replies[name], decision: reply?.decision, delay: reply?.delay });
    const result = await runs[name]();
    results[name] = { result, calls };
  }
  return results;
}
