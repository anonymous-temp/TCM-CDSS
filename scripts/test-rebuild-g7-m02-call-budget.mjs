// 重做 G7（2026-12-13）：追问阶段（M02）自身的模型调用减量。
// 1) v2 缺省「兜底题用到才核对」：交付内容与 v1（出题同时预核全部兜底题）逐字相同，只是少发从未被读的核对。
// 2) v2 缺省 CDSS_M02_QUESTION_CONSENSUS=on_failure：首份合格不发第二份；首份不合格才发，第二份的题照旧能被采用
//    （「有一份留下模型题就出题」不变）。v1 缺省仍是两份并行；显式 parallel 可在 v2 下恢复并行。
// 3) 红旗、v1 行为不变。
// 4) v2 缺省 CDSS_M02_NARROW_CHECKS=merged：模型题的重复核对与单问点核对同一次调用作答（每道模型题少一次调用），
//    交付与分开发逐字相同；v1 缺省仍各发一次。模块级的正反例、请求逐字节对照与错误降级在
//    scripts/test-rebuild-g7-m02-narrow-merge.mjs（只加载窄核对模块，可单独运行），本文件末尾一并跑。
// 单进程、模型全部打桩（不外联）。反证脚本：scripts/test-rebuild-g7-m02-call-budget.cp.mjs。
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createJiti } from "jiti";

// 先在独立进程运行判别项预算的离线对照，避免与追问路由共用模型桩和内存。
execFileSync(process.execPath, ["scripts/test-rebuild-g7-discriminator.mjs"], { stdio: "inherit" });

const jiti = createJiti(import.meta.url, {
  alias: {
    "@": `${process.cwd()}/src`,
    "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js`,
  },
});

let failures = 0;
const check = async (name, run) => {
  try {
    await run();
    console.log(`✓ ${name}`);
  } catch (error) {
    failures += 1;
    console.error(`✗ ${name}\n  ${error instanceof Error ? error.stack || error.message : String(error)}`);
  }
};

const BASE_ENV = {
  AI_TEXT_PROVIDER: "openai-compatible",
  OPENAI_API_KEY: "test-key",
  OPENAI_BASE_URL: "https://api.deepseek.com",
  OPENAI_MODEL: "deepseek-flash",
  PRIMARY_QUESTION_MODEL: "deepseek-flash",
  CONTROLLED_TERMINOLOGY_MODEL: "deepseek-flash",
  CDSS_CLINICAL_FACTS_BACKSTOP: "false",
  CDSS_M02_PROCEED_WHEN_SETTLED: "true",
  CDSS_SMALL_TASK_MEMO: "false",
  CDSS_MODEL_CALL_MEMO: "false",
  CDSS_STAGE_RESULT_REUSE: "false",
  CDSS_REQUEST_ARCHIVE: "false",
  CDSS_LINEAGE_ENTRIES: "off",
  CDSS_M02_PRECOMPUTE_NO_ANSWER: "false",
};
const TOUCHED = ["CDSS_PIPELINE", "CDSS_M02_FALLBACK_REVIEW", "CDSS_M02_QUESTION_CONSENSUS", "CDSS_M02_NARROW_CHECKS", "CDSS_SMALL_TASK_MEMO", "CDSS_MODEL_CALL_MEMO", "CDSS_REGENERATE_FRESH_SCOPE"];
// 路由的预取遇到 500 会延迟重试。先单独跑断网与超时断言，防止跨组调用污染请求账本。
globalThis.fetch = async () => new Response("{}", {status: 500});
const { runNarrowMergeChecks } = await import("./test-rebuild-g7-m02-narrow-merge.mjs");
await runNarrowMergeChecks({ jiti, check });

Object.assign(process.env, BASE_ENV);

const { buildQuestionPrompt } = await jiti.import("../src/lib/diagnosis-prompts.ts");
const budget = await jiti.import("../src/lib/m02-call-budget.ts");
const prefetch = await jiti.import("../src/lib/stage-prefetch.server.ts");
const modelCallMemo = await jiti.import("../src/lib/model-call-memo.server.ts");
const { POST } = await jiti.import("../src/app/api/diagnosis/question/route.ts");
// 在服务端事实抽取之后注入合成事实。外部 POST 不允许客户端指定已核实的事实。
const route = resolve("src/app/api/diagnosis/question/route.ts");
const { questionStageResponse } = jiti.evalModule(
  readFileSync(route, "utf8").replace("async function questionStageResponse(", "export async function questionStageResponse("),
  { filename: route },
);

// 不外联。未模拟的预取返回不可重试的 400。500 会让 SDK 在下一例使用新 fetch 桩时重试，
// 使 v1 的预取被错记在 v2。重试与超时另有独立故障组，不引入用计时猜测请求归属的等待。
const json = (content) => new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }] }), { headers: { "Content-Type": "application/json" } });
const sse = (content) => new Response(`data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`, { headers: { "Content-Type": "text/event-stream" } });

function plan(question, quote) {
  return {
    schemaVersion: "tcm-cdss-m02-plan-v1", decision: "ask", rationale: "仍有一个会改变首要鉴别的未决分支。",
    questions: [{
      id: "q1", question, reason: "会改变首要鉴别方向。", targetField: "xianbingshi", decisionBranch: "differential",
      expectedDecisionImpact: "区分两个方向。", informationGain: 0.8, sourceEvidence: [quote],
      options: [
        { id: "a", label: "是", answer: "情绪紧张或思虑后明显加重", kind: "clinical_fact", recordValue: "思虑后加重" },
        { id: "b", label: "否", answer: "与情绪无明显关系", kind: "clinical_fact", recordValue: "与情绪无明显关系" },
        { id: "unknown", label: "本次未取得", answer: "本次未取得该信息", kind: "unknown" },
      ],
    }],
  };
}
const PROCEED_PLAN = { schemaVersion: "tcm-cdss-m02-plan-v1", decision: "proceed", rationale: "病历已足以辨证。", questions: [] };
const MODEL_Q = "入睡困难是否在情绪紧张或思虑后明显加重？";

/**
 * 跑一次出题。behavior：
 *  primary / second：主流与第二份采样的输出（字符串原样下发）；
 *  answeredQuestions：重复核对判「病历已答」的题干（引文取 answeredQuote，须逐字在病历里）；
 *  compoundQuestions：单问点判「并问两件事」的题干（两段原文取 compoundPoints，须逐字在题干里）——分开发时由单问点调用回，
 *    合并发送时写在同一份输出的 stemVerdict / points 里；
 *  mergedFailure：合并调用一律回 400（上游报错）。
 */
async function runQuestion(caseState, behavior) {
  const log = { recordChecks: [], singleChecks: 0, mergedChecks: 0, seconds: 0, primaries: 0, other: 0, textbook: 0 };
  const stemVerdict = (question) => (behavior.compoundQuestions || []).includes(question)
    ? { verdict: "compound", points: behavior.compoundPoints }
    : { verdict: "single", points: [] };
  const saved = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    const system = body.messages?.[0]?.content || "";
    if (system.includes("中医教材目录检索器")) log.textbook += 1;
    if (!body.stream && /追问题与病历的重复核对器/.test(system)) {
      const user = JSON.parse(body.messages[1].content);
      log.recordChecks.push(user.question);
      // 合并发送：同一次调用里还要答单问点（输出格式带 stemVerdict）。
      const merged = system.includes('"stemVerdict"');
      if (merged) log.mergedChecks += 1;
      if (merged && behavior.mergedFailure) return new Response("{}", { status: 400 });
      const answered = (behavior.answeredQuestions || []).includes(user.question);
      const stem = stemVerdict(user.question);
      return json(JSON.stringify({
        ...(answered
          ? { verdict: "answered", quotes: [behavior.answeredQuote], reason: "", stemClaim: null, optionValues: [] }
          : { verdict: "not_answered", quotes: [], reason: "", stemClaim: null, optionValues: [] }),
        ...(merged ? { stemVerdict: stem.verdict, points: stem.points } : {}),
      }));
    }
    if (!body.stream && /追问题题干的核对器/.test(system)) {
      log.singleChecks += 1;
      return json(JSON.stringify(stemVerdict(JSON.parse(body.messages[1].content).question)));
    }
    if (!body.stream && body.temperature === 0.3) {
      log.seconds += 1;
      return json(behavior.second);
    }
    if (body.stream) {
      log.primaries += 1;
      return sse(behavior.primary);
    }
    log.other += 1;
    return new Response("{}", { status: 400 });
  };
  try {
    const response = caseState.clinicalFacts
      ? await questionStageResponse(caseState, new AbortController().signal)
      : await POST(new Request("http://localhost/api/diagnosis/question", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-cdss-customer-id": "test-hospital" },
      body: JSON.stringify({ caseState }),
    }));
    assert.equal(response.status, 200);
    const text = (await response.text()).split("\n").filter(Boolean).map((line) => JSON.parse(line).content || "").filter((chunk) => chunk !== "[END]").join("");
    const marker = "<!-- DIAGNOSIS_JSON_START -->";
    const tail = text.slice(text.lastIndexOf(marker) + marker.length);
    const planOut = JSON.parse(tail.slice(0, tail.indexOf("<!-- DIAGNOSIS_JSON_END -->")));
    // 等后台残留的核对收尾，计数才完整（不影响交付内容）。
    await new Promise((resolve) => setTimeout(resolve, 50));
    return { text, plan: planOut.m02Plan, log };
  } finally {
    globalThis.fetch = saved;
  }
}

function withEnv(values, run) {
  const saved = Object.fromEntries(TOUCHED.map((key) => [key, process.env[key]]));
  for (const key of TOUCHED) delete process.env[key];
  Object.assign(process.env, {CDSS_SMALL_TASK_MEMO: "false", CDSS_MODEL_CALL_MEMO: "false"}, values);
  return Promise.resolve().then(run).finally(() => {
    for (const key of TOUCHED) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });
}

let caseSeq = 0;
const settledCase = () => ({
  id: `g7-settled-${caseSeq += 1}`, phase: "question", questionRounds: 0, maxQuestionRounds: 1,
  patient: { sex: "女", age: 46 }, chiefComplaint: "反复入睡困难3月余",
  symptoms: { presentHistory: "入睡困难，多梦易醒，心烦，口干，大便干，怕热，盗汗" }, tongue: "舌红少苔", pulse: "脉细数",
  vitals: { T: "36.6", P: "78", R: "18", BP: "122/78" }, conversation: [],
});
const sparseCase = () => ({
  id: `g7-sparse-${caseSeq += 1}`, phase: "question", questionRounds: 0, maxQuestionRounds: 1,
  patient: { sex: "女", age: 46 }, chiefComplaint: "入睡困难1月",
  symptoms: { presentHistory: "入睡困难，思虑后加重" }, conversation: [],
});
const redFlagCase = () => ({
  id: `g7-redflag-${caseSeq += 1}`, phase: "question", questionRounds: 0, maxQuestionRounds: 1,
  patient: { sex: "男", age: 58 }, chiefComplaint: "呕血2小时",
  symptoms: { presentHistory: "2小时前呕吐鲜血约300ml，伴头晕、心慌、出冷汗" },
  vitals: { T: "36.2", P: "122", R: "22", BP: "84/50" }, conversation: [],
});

const passBehavior = { primary: JSON.stringify({ m02Plan: plan(MODEL_Q, "入睡困难") }), second: JSON.stringify({ m02Plan: plan(MODEL_Q, "入睡困难") }) };

// 追问只换读表规则和重复列名。展开后，逐字对照从病历到本例经典方鉴别的全部内容。
function restoreQuestionTable(full, compact) {
  const start = "【教材病证候选】（按与本例";
  if (!full.includes(start)) return compact;
  const header = full.slice(full.indexOf(start)).split("\n", 1)[0];
  assert.equal(createHash("sha256").update(header).digest("hex"), "ff99657c7659d72bf39bcecebff241aa0d0022b99127b78ee93edf1fbdfcc922");
  const short = compact.match(/^【教材病证候选】按主诉[^\n]+/mu)?.[0];
  assert.ok(short?.includes("证型｜主症｜治法｜当前参考方｜提示"));
  assert.ok(short.includes("不表示可能性") && short.includes("已明确否认") && short.includes("只用于追问"));
  assert.ok(header.length - short.length > 500);
  return compact.replace(short, () => header).split("\n").map(line => {
    if (!line.startsWith("  · ")) return line;
    const cells = line.slice(4).split("｜");
    assert.ok(cells.length === 4 || cells.length === 5);
    const [syndrome, symptoms, therapy, formula, notice] = cells;
    return "  - " + syndrome + "｜主症：" + symptoms + "｜治法：" + therapy + "｜当前参考方：" + formula + (notice ? "｜" + notice : "");
  }).join("\n");
}

// ---------- 1 开关解析 ----------
await check("1.0 追问固定指令缩短，v1 指纹、两端输入边界、回填协议及复评不变", async () => {
  // 第一〇九轮：v1 缺省换成精简输出合同，这里比的是两条管线共用的原合同（CDSS_M02_LEAN_OUTPUT=false）。
  const prompt = (mode, state) => withEnv({ CDSS_PIPELINE: mode, CDSS_M02_LEAN_OUTPUT: "false" }, () =>
    buildQuestionPrompt(state, [], { affirmed: ["bleeding"], partly: ["breathing"] }, "仅本例可见的流派提示"));
  const marker = "\n\n病历：{";
  const contract = "只输出一个合法 JSON 对象";
  const urgent = (category) => ({ category, subject: "patient", status: "positive", urgency: "urgent", quote: "气短" });
  const mixed = { ...sparseCase(), clinicalFacts: { redFlags: [urgent("bleeding"), urgent("breathing")] } };
  for (const state of [settledCase(), sparseCase(), redFlagCase(), mixed, {
    ...sparseCase(), patient: {age: 0.7, sex: "男"}, chiefComplaint: "咳嗽", conversation: [{ role: "user", content: "进食减少" }],
  }]) {
    const original = await prompt("v1", state);
    const compact = await prompt("v2", state);
    const i = original.indexOf(marker);
    const j = compact.indexOf(marker);
    assert.ok(i > 0 && j > 0);
    assert.equal(createHash("sha256").update(original.slice(0, i)).digest("hex"), "5dbaca210f356e5a8db1eb8b1841581241fdee953c304eb50f5acd232c507c4f");
    assert.ok(j < i * 0.6, `追问固定部分应至少减少 40%，现为 ${j}/${i}`);
    const expanded = restoreQuestionTable(original.slice(i), compact.slice(j));
    assert.equal(expanded, original.slice(i));
    assert.ok(compact.indexOf(contract) > 0);
    assert.equal(compact.slice(compact.indexOf(contract), j), original.slice(original.indexOf(contract), i));
    const rules = compact.slice(0, compact.indexOf(contract));
    for (const keyword of ["urgency=urgent", "urgency=emergency", "recordStatus=affirmed", "recordStatus=partly",
      "triage", "treatment_safety", "避孕", "未满3岁", "不满1岁", "sourceEvidence", "requiresDetail", "互斥", "同一维度"]) {
      assert.ok(rules.includes(keyword), keyword);
    }
    assert.ok(!rules.includes("仅本例可见") && compact.slice(j).includes("仅本例可见"));
    if (state === mixed) for (const status of ["affirmed", "partly"]) assert.ok(compact.slice(j).includes(`"recordStatus":"${status}"`));
    const reassess = { ...state, questionRounds: state.maxQuestionRounds };
    assert.equal(await prompt("v2", reassess), await prompt("v1", reassess));
  }
});

await check("1.0b 追问表保留全部病例依赖段、疾病分型、原方前提与鉴别知识", async () => {
  let total = 0, compactTotal = 0, rows = 0, cases = 0;
  const prompts = ["胃脘疼痛3天", "反酸烧心半年", "失眠", "头痛", "头晕", "胸部闷痛", "心悸", "水肿", "鼻衄", "便血", "月经不调", "停经45天，腰酸伴少量阴道出血", "小便频数", "腰痛", "咳嗽", "鼻塞", "泄泻", "发热", "测试占位"];
  for (const complaint of prompts) {
    const state = { ...sparseCase(), chiefComplaint: complaint, symptoms: {presentHistory: complaint} };
    const prompt = mode => withEnv({CDSS_PIPELINE: mode}, () => buildQuestionPrompt(state));
    const data = value => value.slice(value.indexOf("\n\n病历：{"));
    const full = data(await prompt("v1"));
    const compact = data(await prompt("v2"));
    assert.equal(restoreQuestionTable(full, compact), full);
    assert.ok(compact.length <= full.length);
    if (compact.length < full.length) cases++;
    rows += compact.split("\n").filter(line => line.startsWith("  · ")).length;
    total += full.length;
    compactTotal += compact.length;
  }
  console.log({ cases, rows, total, compactTotal });
  assert.ok(cases >= 10 && rows >= 35);
});

await check("1.1 兜底核对：v1 缺省 eager，v2 缺省 lazy；显式值两边都可覆盖", () => {
  assert.equal(budget.m02FallbackReviewMode({}), "eager");
  assert.equal(budget.m02FallbackReviewMode({ CDSS_PIPELINE: "v1" }), "eager");
  assert.equal(budget.m02FallbackReviewMode({ CDSS_PIPELINE: "v2" }), "lazy");
  assert.equal(budget.m02FallbackReviewMode({ CDSS_PIPELINE: "v2", CDSS_M02_FALLBACK_REVIEW: "eager" }), "eager");
  assert.equal(budget.m02FallbackReviewMode({ CDSS_PIPELINE: "v1", CDSS_M02_FALLBACK_REVIEW: "lazy" }), "lazy");
});
await check("1.2 共识：v1 缺省并行，v2 缺省 on_failure；false 关；显式 parallel / on_failure 两边都可覆盖", () => {
  assert.equal(budget.m02ConsensusMode({}), "parallel");
  assert.equal(budget.m02ConsensusMode({ CDSS_PIPELINE: "v1" }), "parallel");
  assert.equal(budget.m02ConsensusMode({ CDSS_PIPELINE: "v2" }), "on_failure");
  assert.equal(budget.m02ConsensusMode({ CDSS_PIPELINE: "v2", CDSS_M02_QUESTION_CONSENSUS: "parallel" }), "parallel");
  assert.equal(budget.m02ConsensusMode({ CDSS_PIPELINE: "v1", CDSS_M02_QUESTION_CONSENSUS: "on_failure" }), "on_failure");
  assert.equal(budget.m02ConsensusMode({ CDSS_M02_QUESTION_CONSENSUS: "false" }), "off");
  assert.equal(budget.m02ConsensusMode({ CDSS_PIPELINE: "v2", CDSS_M02_QUESTION_CONSENSUS: "false" }), "off");
  // 认不得的值按所在管线的缺省走，不悄悄变成另一种模式。
  assert.equal(budget.m02ConsensusMode({ CDSS_M02_QUESTION_CONSENSUS: "true" }), "parallel");
  assert.equal(budget.m02ConsensusMode({ CDSS_PIPELINE: "v2", CDSS_M02_QUESTION_CONSENSUS: "true" }), "on_failure");
});
await check("1.3 预核集合：eager 全部；lazy 只留急症/优先评估时成功路径要读的 settled 兜底题", () => {
  const serverPlans = ["F", "S", "T1", "T2"];
  assert.deepEqual(budget.m02EagerFallbackPlans({ mode: "eager", serverPlans, settledFallback: "S", urgentOrPriority: false }), serverPlans);
  assert.deepEqual(budget.m02EagerFallbackPlans({ mode: "lazy", serverPlans, settledFallback: "S", urgentOrPriority: false }), []);
  assert.deepEqual(budget.m02EagerFallbackPlans({ mode: "lazy", serverPlans, settledFallback: "S", urgentOrPriority: true }), ["S"]);
  assert.deepEqual(budget.m02EagerFallbackPlans({ mode: "lazy", serverPlans: ["F"], settledFallback: "S", urgentOrPriority: true }), [], "不在 serverPlans 的题不核对（与 v1 一致）");
});

// ---------- 2 常见路径：模型题合格 ----------
await check("2.1 模型题合格：v2 与 v1 交付逐字相同；v1 多发的是从未被读的兜底题核对与第二份采样", async () => {
  const v1 = await withEnv({ CDSS_PIPELINE: "v1" }, () => runQuestion(settledCase(), passBehavior));
  const v2 = await withEnv({ CDSS_PIPELINE: "v2" }, () => runQuestion(settledCase(), passBehavior));
  assert.equal(v2.text.replace(/g7-settled-\d+/g, ""), v1.text.replace(/g7-settled-\d+/g, ""), "交付文本逐字相同");
  assert.equal(v2.plan.questions[0].question, MODEL_Q);
  const fallbackChecks = (log) => log.recordChecks.filter((q) => q !== MODEL_Q);
  assert.ok(fallbackChecks(v1.log).length >= 1, "v1 预核了兜底题（基线行为）");
  assert.equal(fallbackChecks(v2.log).length, 0, "v2 不核从未选中的兜底题");
  assert.equal(v1.log.seconds, 1, "v1 两份采样并行（与上线版一致）");
  assert.equal(v2.log.seconds, 0, "v2 首份留下了模型题，不发第二份");
  assert.ok(v2.log.recordChecks.includes(MODEL_Q), "交付的模型题照样过了重复核对");
  assert.ok(v2.log.recordChecks.filter((q) => q === MODEL_Q).length < v1.log.recordChecks.filter((q) => q === MODEL_Q).length, "v1 两份采样各核一次，v2 只核交付的那一份");
  assert.equal(v2.log.primaries, v1.log.primaries);
  assert.ok(v1.log.textbook > 0, "旧版关闭所有复用后仍进行预取");
  assert.equal(v2.log.textbook, 0, "新版关闭所有复用时不启动无人消费的预取");
  assert.ok(v2.log.recordChecks.length < v1.log.recordChecks.length, "总调用确实变少（不是推迟到统计窗口外）");
});
await check("2.1b v2 小任务结果可被后续阶段读取时继续提前检索", async () => {
  const warm = await withEnv({CDSS_PIPELINE:"v2", CDSS_SMALL_TASK_MEMO:"true"}, () => runQuestion(settledCase(), passBehavior));
  assert.ok(warm.log.textbook > 0);
});
await check("2.1c 预取有没有读者：小任务缓存开着算有；只开模型调用记忆时，本次请求「全部重抽」就没有（记忆既不并入也不回放）", async () => {
  const shared = (env, fresh) => withEnv({ CDSS_PIPELINE: "v2", ...env }, () =>
    modelCallMemo.runWithModelCallMemo({ fresh }, () => prefetch.prefetchedSmallTasksWillBeShared()));
  assert.equal(await shared({ CDSS_SMALL_TASK_MEMO: "true" }, true), true);
  assert.equal(await shared({ CDSS_SMALL_TASK_MEMO: "false", CDSS_MODEL_CALL_MEMO: "false" }, false), false, "两层都关：没有读者");
  const memoOnly = { CDSS_SMALL_TASK_MEMO: "false", CDSS_MODEL_CALL_MEMO: "true" };
  assert.equal(await shared(memoOnly, false), true, "普通请求：模型调用记忆并入或回放");
  assert.equal(await shared(memoOnly, true), true, "强制重新生成缺省只重抽主生成，小任务照常回放");
  assert.equal(await shared({ ...memoOnly, CDSS_REGENERATE_FRESH_SCOPE: "all" }, true), false, "全部重抽：预取没有读者，同一请求会发三次");
  assert.equal(await shared({ ...memoOnly, CDSS_REGENERATE_FRESH_SCOPE: "all" }, false), true, "反证：同一配置下不是重新生成的请求照常预取");
});
await check("2.2 v2 下 CDSS_M02_FALLBACK_REVIEW=eager 且共识设回 parallel：回到 v1 的核对次数", async () => {
  const v1 = await withEnv({ CDSS_PIPELINE: "v1" }, () => runQuestion(settledCase(), passBehavior));
  const eager = await withEnv({ CDSS_PIPELINE: "v2", CDSS_M02_FALLBACK_REVIEW: "eager", CDSS_M02_QUESTION_CONSENSUS: "parallel" }, () => runQuestion(settledCase(), passBehavior));
  assert.deepEqual(eager.log.recordChecks.slice().sort(), v1.log.recordChecks.slice().sort());
});

// ---------- 3 兜底路径：交付内容不变 ----------
await check("3.1 模型题被重复核对删掉、病历未足以辨证：两种模式交付同一道已核对的兜底题", async () => {
  const behavior = { ...passBehavior, answeredQuestions: [MODEL_Q], answeredQuote: "思虑后加重" };
  const v1 = await withEnv({ CDSS_PIPELINE: "v1" }, () => runQuestion(sparseCase(), behavior));
  const v2 = await withEnv({ CDSS_PIPELINE: "v2" }, () => runQuestion(sparseCase(), behavior));
  assert.equal(v1.plan.decision, "ask");
  assert.notEqual(v1.plan.questions[0].question, MODEL_Q, "基线确实走了兜底题");
  assert.equal(v2.text.replace(/g7-sparse-\d+/g, ""), v1.text.replace(/g7-sparse-\d+/g, ""), "交付文本逐字相同");
  assert.ok(v2.log.recordChecks.includes(v2.plan.questions[0].question), "交付的兜底题在 v2 下也经过了重复核对（只是用到时才核）");
});
await check("3.2 兜底题被核对判为病历已答：两种模式同样不交付它", async () => {
  const probe = await withEnv({ CDSS_PIPELINE: "v1" }, () => runQuestion(sparseCase(), { ...passBehavior, answeredQuestions: [MODEL_Q], answeredQuote: "思虑后加重" }));
  const fallbackQ = probe.plan.questions[0].question;
  const behavior = { ...passBehavior, answeredQuestions: [MODEL_Q, fallbackQ], answeredQuote: "思虑后加重" };
  const v1 = await withEnv({ CDSS_PIPELINE: "v1" }, () => runQuestion(sparseCase(), behavior));
  const v2 = await withEnv({ CDSS_PIPELINE: "v2" }, () => runQuestion(sparseCase(), behavior));
  assert.notEqual(v2.plan.questions?.[0]?.question, fallbackQ, "v2 没有绕过核对交付已答的题");
  assert.equal(v2.text.replace(/g7-sparse-\d+/g, ""), v1.text.replace(/g7-sparse-\d+/g, ""));
});
await check("3.3 主生成输出不可用：失败兜底在两种模式下逐字相同", async () => {
  const behavior = { primary: "不是JSON", second: "也不是JSON" };
  const v1 = await withEnv({ CDSS_PIPELINE: "v1" }, () => runQuestion(sparseCase(), behavior));
  const v2 = await withEnv({ CDSS_PIPELINE: "v2" }, () => runQuestion(sparseCase(), behavior));
  assert.equal(v2.text.replace(/g7-sparse-\d+/g, ""), v1.text.replace(/g7-sparse-\d+/g, ""));
});

// ---------- 4 红旗路径不变 ----------
await check("4.1 红旗病例：两种模式交付相同、都不调用出题主生成", async () => {
  const v1 = await withEnv({ CDSS_PIPELINE: "v1" }, () => runQuestion(redFlagCase(), passBehavior));
  const v2 = await withEnv({ CDSS_PIPELINE: "v2" }, () => runQuestion(redFlagCase(), passBehavior));
  assert.equal(v1.plan.decision, "proceed");
  assert.equal(v2.text.replace(/g7-redflag-\d+/g, ""), v1.text.replace(/g7-redflag-\d+/g, ""));
  assert.equal(v2.log.primaries + v2.log.seconds, 0);
  assert.equal(v1.log.primaries + v1.log.seconds, 0);
});

await check("4.2 模型提出有效鉴别题时，已核实的优先评估线索仍先问，且只核对一次", async () => {
  for (const mode of ["v1", "v2"]) {
    const state = settledCase();
    const quote = "昨晚突然发高烧";
    state.symptoms.presentHistory += "，" + quote;
    state.clinicalFacts = { redFlags: [{ category: "other_critical", quote,
      status: "positive", subject: "patient", urgency: "clarify" }] };
    const out = await withEnv({ CDSS_PIPELINE: mode }, () => runQuestion(state, passBehavior));
    assert.ok(out.log.recordChecks.includes(MODEL_Q), "必须走到模型题核对");
    const delivered = out.plan.questions[0]?.question;
    assert.match(delivered, /昨晚突然发高烧.*近来有没有加重/u);
    assert.equal(out.log.recordChecks.filter((q) => q === delivered).length, 1);
  }
});

// ---------- 5 on_failure 共识（v2 缺省） ----------
await check("5.1 v2 缺省 on_failure：首份合格时只发一份；显式 parallel 照发两份，交付逐字相同（少发的是第二份及其核对）", async () => {
  const byDefault = await withEnv({ CDSS_PIPELINE: "v2" }, () => runQuestion(settledCase(), passBehavior));
  assert.equal(byDefault.log.seconds, 0);
  assert.equal(byDefault.log.primaries, 1);
  assert.equal(byDefault.plan.questions[0].question, MODEL_Q);
  const explicit = await withEnv({ CDSS_PIPELINE: "v2", CDSS_M02_QUESTION_CONSENSUS: "on_failure" }, () => runQuestion(settledCase(), passBehavior));
  assert.equal(explicit.log.seconds, 0);
  const parallel = await withEnv({ CDSS_PIPELINE: "v2", CDSS_M02_QUESTION_CONSENSUS: "parallel" }, () => runQuestion(settledCase(), passBehavior));
  assert.equal(parallel.log.seconds, 1, "反证：显式 parallel 时第二份照发");
  assert.equal(parallel.text.replace(/g7-settled-\d+/g, ""), byDefault.text.replace(/g7-settled-\d+/g, ""));
  assert.ok(byDefault.log.recordChecks.length < parallel.log.recordChecks.length, "并行多出的是第二份采样的核对");
});
await check("5.2 on_failure：首份判无需追问时补发第二份，第二份模型题照旧被采用（共识功能不丢）", async () => {
  const behavior = { primary: JSON.stringify({ m02Plan: PROCEED_PLAN }), second: JSON.stringify({ m02Plan: plan(MODEL_Q, "入睡困难") }) };
  const byDefault = await withEnv({ CDSS_PIPELINE: "v2" }, () => runQuestion(settledCase(), behavior));
  assert.equal(byDefault.log.seconds, 1, "v2 缺省：首份不合格才发第二份");
  assert.equal(byDefault.plan.decision, "ask");
  assert.equal(byDefault.plan.questions[0].question, MODEL_Q);
  const opt = await withEnv({ CDSS_PIPELINE: "v2", CDSS_M02_QUESTION_CONSENSUS: "on_failure" }, () => runQuestion(settledCase(), behavior));
  assert.equal(opt.log.seconds, 1);
  assert.equal(opt.plan.decision, "ask");
  assert.equal(opt.plan.questions[0].question, MODEL_Q);
  const off = await withEnv({ CDSS_PIPELINE: "v2", CDSS_M02_QUESTION_CONSENSUS: "false" }, () => runQuestion(settledCase(), behavior));
  assert.equal(off.log.seconds, 0);
  assert.equal(off.plan.decision, "proceed");
});

// ---------- 6 窄核对合并（v2 缺省） ----------
const stripId = (text) => text.replace(/g7-settled-\d+/g, "");
const SEPARATE_NARROW = { CDSS_PIPELINE: "v2", CDSS_M02_NARROW_CHECKS: "separate" };
await check("6.1 v2 缺省合并：模型题的重复核对与单问点同一次调用作答，交付逐字相同，每次单问点调用都并掉；v1 不发合并调用", async () => {
  const v1 = await withEnv({ CDSS_PIPELINE: "v1" }, () => runQuestion(settledCase(), passBehavior));
  const separate = await withEnv(SEPARATE_NARROW, () => runQuestion(settledCase(), passBehavior));
  const merged = await withEnv({ CDSS_PIPELINE: "v2" }, () => runQuestion(settledCase(), passBehavior));
  assert.equal(v1.log.mergedChecks, 0, "v1 的调用不变");
  assert.ok(v1.log.singleChecks >= 1);
  assert.equal(stripId(merged.text), stripId(separate.text), "交付文本逐字相同");
  assert.equal(merged.plan.questions[0].question, MODEL_Q);
  assert.equal(separate.log.mergedChecks, 0);
  assert.ok(separate.log.singleChecks >= 1, "分开发：单问点单独调用");
  assert.equal(merged.log.singleChecks, 0, "合并：不再单发单问点");
  assert.equal(merged.log.mergedChecks, separate.log.singleChecks, "原来的每次单问点调用都并进了重复核对那一次");
  assert.deepEqual(merged.log.recordChecks, separate.log.recordChecks, "重复核对核的题与次数不变");
  assert.equal(merged.log.primaries, separate.log.primaries);
  assert.equal(merged.log.seconds, separate.log.seconds);
});
await check("6.2 并问两件事的模型题：两种发法都不交付它、交付逐字相同；合并时不另发单问点调用", async () => {
  const behavior = { ...passBehavior, compoundQuestions: [MODEL_Q], compoundPoints: ["情绪紧张", "思虑后"] };
  const separate = await withEnv(SEPARATE_NARROW, () => runQuestion(settledCase(), behavior));
  const merged = await withEnv({ CDSS_PIPELINE: "v2" }, () => runQuestion(settledCase(), behavior));
  for (const out of [separate, merged]) {
    assert.ok(!(out.plan.questions || []).some((item) => item.question === MODEL_Q), "并问的题不交付（对照：6.1 同一道题不判并问时照常交付）");
  }
  assert.equal(stripId(merged.text), stripId(separate.text));
  assert.ok(separate.log.singleChecks >= 1);
  assert.equal(merged.log.singleChecks, 0);
  assert.ok(merged.log.mergedChecks >= 1);
});
await check("6.3 合并调用上游报错：两项都按没问题放行、模型题照常交付，不改发单问点调用去补", async () => {
  const behavior = { ...passBehavior, mergedFailure: true, compoundQuestions: [MODEL_Q], compoundPoints: ["情绪紧张", "思虑后"] };
  const out = await withEnv({ CDSS_PIPELINE: "v2" }, () => runQuestion(settledCase(), behavior));
  assert.equal(out.plan.questions[0].question, MODEL_Q);
  assert.ok(out.log.mergedChecks >= 1);
  assert.equal(out.log.singleChecks, 0);
});

// ---------- 7 逐题核对是否可能改变交付 ----------
await check("7.1 四种删留组合的全部 16 张真假表，原题号、理由、共识、无效稿及异常反证", () => {
  const ids = ["q19", "q3"];
  const questions = ids.map((id) => ({ id, decisionBranch: "syndrome" }));
  const v2 = { CDSS_PIPELINE: "v2" };
  const result = { reviewed: "题干相同，理由甲", modelOwned: true, providerInvalid: false };
  const skip = (evaluate, items = questions, env = v2) => budget.m02IneffectiveCheckIds(items, evaluate, env);
  for (let table = 0; table < 16; table++) {
    const bits = [1, 2, 4, 8].map((mask) => Boolean(mask & table));
    const expected = [];
    if (bits[0] === bits[1] && bits[2] === bits[3]) expected.push("q19");
    if (bits[0] === bits[2] && bits[1] === bits[3]) expected.push("q3");
    for (const field of ["reviewed", "modelOwned"]) {
      const seen = [];
      const actual = skip((removed) => {
        seen.push(removed);
        const selected = bits[Number(removed.includes("q19")) + 2 * Number(removed.includes("q3"))];
        return selected ? { ...result, [field]: field === "reviewed" ? "题干相同，理由乙" : false } : result;
      });
      assert.deepEqual(seen, [[], ["q19"], ["q3"], ids]);
      assert.deepEqual(actual, expected, field + " " + table);
    }
  }
  assert.deepEqual(skip(() => result, questions.slice(1)), ["q3"]);
  assert.deepEqual(skip((removed) => ({ ...result, providerInvalid: removed.length === 1 })), []);
  assert.deepEqual(skip((removed) => removed.length === 2 ? undefined : result), []);
  assert.deepEqual(skip((removed) => { if (removed.includes("q3")) throw Error("投影失败"); return result; }), []);
  assert.deepEqual(skip(() => result, questions, { CDSS_PIPELINE: "v1", CDSS_M02_QUESTION_CONSENSUS: "false" }), []);
  assert.deepEqual(skip(() => result, questions, { ...v2, CDSS_M02_QUESTION_CONSENSUS: "parallel" }), []);
  for (const decisionBranch of ["triage", "treatment_safety", "unexpected"]) {
    assert.deepEqual(skip(() => result, [questions[0], { ...questions[1], decisionBranch }]), []);
  }
  assert.deepEqual(skip(() => result, [questions[0], questions[0]]), []);
  assert.deepEqual(skip(() => result, [...questions, { ...questions[0], id: "q5" }]), []);
});

// 两个独立的肯定选项不能构成单选，服务端确定性移除。与正常题分用不连续的题号。
const unusable = plan("入睡困难时伴随的表现是哪一种？", "入睡困难").questions[0];
unusable.id = "q19";
for (const [i, text] of ["存在夜间多梦", "出现心烦"].entries()) {
  Object.assign(unusable.options[i], { label: text, answer: text, recordValue: text });
}
const usable = { ...plan(MODEL_Q, "入睡困难").questions[0], id: "q3" };
const asPrimary = (questions) => JSON.stringify({ m02Plan: { ...plan(MODEL_Q, "入睡困难"), questions } });
await check("7.2 两题前后调换，分别只删一道、两道或都不删，保留原题号参与核对、交付与完整核对逐字相同", async () => {
  for (const pair of [[unusable, usable], [usable, unusable]]) {
    for (const mask of [0, 1, 2, 3]) {
      const behavior = { ...passBehavior, primary: asPrimary(pair), answeredQuote: "入睡困难",
        answeredQuestions: pair.filter((_, i) => mask & (1 << i)).map((q) => q.question) };
      const full = await withEnv(SEPARATE_NARROW, () => runQuestion(settledCase(), behavior));
      const reduced = await withEnv({ CDSS_PIPELINE: "v2" }, () => runQuestion(settledCase(), behavior));
      assert.ok(full.log.recordChecks.includes(unusable.question), "对照组必须实际核过确定性删除的题");
      assert.ok(!reduced.log.recordChecks.includes(unusable.question));
      assert.ok(reduced.log.recordChecks.includes(MODEL_Q));
      assert.equal(reduced.log.recordChecks.length + 1, full.log.recordChecks.length);
      assert.equal(reduced.log.seconds, Number(behavior.answeredQuestions.includes(MODEL_Q)));
      assert.equal(reduced.log.seconds, full.log.seconds);
      assert.equal(stripId(reduced.text), stripId(full.text));
    }
  }
});
await check("7.3 单题确定无效时仍补发；并行、v1、优先评估、安全分支及第二份采样照常核对", async () => {
  const v2 = { CDSS_PIPELINE: "v2" };
  const behavior = { ...passBehavior, primary: asPrimary([unusable]) };
  const retry = await withEnv(v2, () => runQuestion(settledCase(), behavior));
  assert.equal(retry.log.seconds, 1);
  assert.deepEqual(retry.log.recordChecks, [MODEL_Q]);
  assert.equal(retry.plan.questions[0].question, MODEL_Q);
  const second = await withEnv(v2, () => runQuestion(settledCase(), {
    primary: JSON.stringify({ m02Plan: PROCEED_PLAN }), second: behavior.primary,
  }));
  assert.ok(second.log.recordChecks.includes(unusable.question));
  for (const env of [{ CDSS_PIPELINE: "v1", CDSS_M02_QUESTION_CONSENSUS: "false", CDSS_M02_NARROW_CHECKS: "merged" },
    { ...v2, CDSS_M02_QUESTION_CONSENSUS: "parallel" }]) {
    const out = await withEnv(env, () => runQuestion(settledCase(), { ...behavior, second: behavior.primary }));
    assert.ok(out.log.recordChecks.includes(unusable.question));
  }
  for (const changes of [{ decisionBranch: "triage" }, { decisionBranch: "treatment_safety" }, { targetField: "allergyHistory" }]) {
    const out = await withEnv(v2, () => runQuestion(settledCase(), { ...behavior, primary: asPrimary([{ ...unusable, ...changes }]) }));
    assert.ok(out.log.recordChecks.includes(unusable.question));
  }
  const state = settledCase();
  const quote = "昨晚突然发高烧";
  state.symptoms.presentHistory += "，" + quote;
  state.clinicalFacts = { redFlags: [{ category: "other_critical", quote, status: "positive", subject: "patient", urgency: "clarify" }] };
  const priority = await withEnv(v2, () => runQuestion(state, behavior));
  assert.ok(priority.log.recordChecks.includes(unusable.question));
});
await check("7.4 两题都能交付时，不因只展示第一题而漏核第二题，单独删第二题也会改变计划理由", async () => {
  const other = { ...usable, id: "q17", question: "多梦是否在情绪紧张后明显加重？" };
  const primary = asPrimary([usable, other]);
  const run = async (answeredQuestions) => {
    const out = await withEnv({ CDSS_PIPELINE: "v2" }, () => runQuestion(settledCase(), {
      ...passBehavior, primary, answeredQuestions, answeredQuote: "入睡困难",
    }));
    assert.deepEqual(out.log.recordChecks.slice().sort(), [MODEL_Q, other.question].sort());
    assert.equal(out.log.seconds, 0);
    return out.plan;
  };
  const neither = await run([]);
  const removeSecond = await run([other.question]);
  assert.equal(neither.questions[0].question, MODEL_Q);
  assert.deepEqual(neither.questions, removeSecond.questions);
  assert.notEqual(neither.rationale, removeSecond.rationale);
  assert.equal((await run([MODEL_Q])).questions[0].question, other.question);
});

console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
