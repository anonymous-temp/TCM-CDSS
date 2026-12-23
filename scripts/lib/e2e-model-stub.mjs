// 端到端套件的上游桩（test:r1115-e2e）：按请求特征回固定回复，不联网。
//
// 分发只看系统提示里能认出任务的一段话与主生成的分工标记；认出来的任务回一个合法的最小回复（主生成、加减专写、
// 定稿依据回本例内容），认不出的回 `{}`（各环节按失败放行），并记进 `unknown` 让套件打印出来。
// 病例靠每例独有的主诉片段认（cases.mjs 的 marker）：同一进程里几例轮流跑，回复不能串。

const zeroUsage = { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 };
const json = (content) => new Response(JSON.stringify({ choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }], usage: zeroUsage }), { headers: { "Content-Type": "application/json" } });
const sse = (content) => new Response(
  `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content } }] })}\n\n` +
  `data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: zeroUsage })}\n\ndata: [DONE]\n\n`,
  { headers: { "Content-Type": "text/event-stream" } });

/** 任务名 ← 系统提示里的特征。顺序即优先级。 */
const TASKS = [
  ["facts", "门诊安全分诊和就诊目标分层"],
  ["discriminator", "判别项核对器"],
  ["formula_recall", "中医术语检索助手"],
  ["textbook_pick", "中医教材目录检索器"],
  ["jingfang_pick", "中医经方方证检索器"],
  ["syndrome_rerank", "中医检索候选闭集重排器"],
  ["polarity", "你判断中文中医病历里的分句"],
  ["planner", "门诊用药候选规划器"],
  ["m05_authoring", "中医门诊随访方案的撰写者"],
  ["final_review", "交给医生之前做最后一遍通读"],
  ["functions", "逐味读病历、证候与方义中这一味的配伍分工"],
  ["authoring", "现在为这位患者写随证加减"],
  ["authoring_review", "你是审方的中医主治医师"],
  ["authoring_recheck", "审方医生认为下面这条随证加减有明确的错误"],
  ["fit", "逐行核对随证加减"],
  ["fit_verify", "有人认为下面这条随证加减不该留给本例"],
  ["topup", "现在为本例补写随证加减"],
  ["topup_verify", "下面这条随证加减针对本例病历里已有的一个表现"],
  ["claims", "方义（方解）里药物功效说法的核对器"],
  ["caution", "只核对教材【使用注意】"],
  ["cards", "逐张核对治疗项目"],
  ["acupoint", "挑选回家自己按揉的保健穴位"],
  ["m02_redundancy", "追问题与病历的重复核对器"],
  ["rationale", "给接诊医生写辨病依据"],
  ["lineage_index", "原著的方证索引"],
  ["lineage_verify", "逐条核对所选流派的原著条目"],
  ["lineage_lens", "核对一句流派视角的辨证小结"],
  ["m02_single_point", "题干是不是要患者分别回答两个不同对象"],
  ["western_basis", "给一个西医诊断写诊断依据"],
  ["patient_claim", "病历事实核对器"],
  ["western_name", "病历与诊断名的一致性核对器"],
  ["western_chronic", "当前西医诊断只写到症状或笼统"],
  ["method_coverage", "病历里这次的现症按组列出来"],
  ["method_verify", "核对初拟治法里的一项"],
  ["disease_points", "核对一个中医病名与教材诊断要点"],
  ["polarity_denial", "【否认或排除】某个症状"],
  ["terminology", "闭集术语等价映射"],
  ["secondary", "有没有漏掉“第二个成组的证候”"],
  ["criteria", "逐组核对教材辨证条目"],
  ["rationale_rewrite", "把一段辨证依据按病历重写完整"],
];

/** 主生成（系统提示以「中医 CDSS AI Agent」开头的几种）按用户提示里的分工认。 */
function mainGenerationTask(user) {
  if (user.includes("【并行分工·中医半】")) return "m03_tcm";
  if (user.includes("【并行分工·西医半】")) return "m03_western";
  if (user.includes("追问模块")) return "m02";
  if (user.includes("开方") || user.includes("candidate")) return "m04";
  return "main_other";
}

/**
 * @returns {{ fetch: typeof fetch, calls: Array<{task,caseKey,body,url,at}>, unknown: Set<string>, setFault(name, on) }}
 *  `loopback(url, init)`：回环请求（预先计算）交给套件里的路由处理函数。
 */
export function createModelStub({ cases, loopback, delayMs = 3 }) {
  const calls = [];
  const unknown = new Set();
  const faults = new Set();

  const caseFor = (text) => cases.find((entry) => text.includes(entry.marker));

  function reply(task, entry, body) {
    switch (task) {
      case "facts": return entry?.facts;
      case "discriminator": return { present: [] };
      case "textbook_pick": return { diseases: entry?.diseasePick ?? [] };
      case "jingfang_pick": return { patterns: [] };
      case "syndrome_rerank": return { rankings: [] };
      case "planner": return { localEvidenceIds: [], westernMedicines: [] };
      case "m02": return entry?.plan;
      case "m03_tcm": return entry?.tcm;
      case "m03_western": return entry?.western;
      case "m04": return entry?.m04;
      case "m05_authoring": return entry?.m05;
      case "final_review": return { review: [], patch: {} };
      case "functions": return { rows: [] };
      case "authoring": {
        const existing = (() => { try { return JSON.parse(String(body.messages.at(-1).content)).existing || []; } catch { return []; } })();
        const rows = entry?.authored ?? [];
        return { findings: rows.map((row) => ({ text: row.trigger, coveredBy: "", kind: "accompany" })), keep: existing.map((row) => row.index), drop: [], rows };
      }
      case "authoring_review": return { why: "对症", confirmed: true };
      case "authoring_recheck": return { check: "属实", confirmed: true };
      case "fit": return { rows: [] };
      case "fit_verify": return { confirmed: false };
      case "topup": return { rows: [] };
      case "topup_verify": return { confirmed: true };
      case "claims": return { claims: [] };
      case "caution": return { applies: [] };
      case "cards": return { cards: [] };
      case "acupoint": return { points: [] };
      case "m02_redundancy": return { verdict: "not_answered", quotes: [], reason: "", stemClaim: null, unobservablePoint: null };
      case "rationale": return entry?.rationale;
      // 经方索引：挑出前两首进核对（索引按编号，合法即可）。
      case "lineage_index": return { picks: [1, 2] };
      case "lineage_verify": return { entries: [] };
      case "lineage_lens": return { claims: [] };
      // 以下各环节回「核对通过 / 无改动」的最小合法回复。
      case "m02_single_point": return { two: false };
      case "western_basis": return entry?.basis;
      case "patient_claim": return { claims: [] };
      case "western_name": return { decisive: "", meetsCriteria: true, verdict: "consistent", type: "", quote: "", reason: "", supportedName: "", missingTest: "", emergencyName: false };
      case "western_chronic": return { established: null };
      case "method_coverage": return { groups: [] };
      case "method_verify": return { why: "相符", confirmed: true };
      case "disease_points": return { verdict: "fits", kind: "", point: "", recordQuote: "", better: "", reason: "" };
      case "polarity_denial": return "none";
      case "terminology": return {};
      case "secondary": return { groups: [], decision: "none", secondarySyndrome: null, method: null };
      case "criteria": return { matches: [] };
      case "rationale_rewrite": return { rationale: "" };
      default: return undefined;
    }
  }

  async function stubFetch(url, init) {
    const href = String(url?.url ?? url);
    const parsed = new URL(href);
    if (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost") return loopback(href, init);
    const raw = typeof init?.body === "string" ? init.body : "";
    let body;
    try { body = raw ? JSON.parse(raw) : undefined; } catch { body = undefined; }
    if (parsed.hostname.endsWith("evimed.com")) {
      calls.push({ task: "evimed", url: href, at: Date.now() });
      return new Response(JSON.stringify({ code: 200, message: "ok", data: [] }), { headers: { "Content-Type": "application/json" } });
    }
    if (parsed.pathname.endsWith("/systemone")) {
      const entry = caseFor(raw);
      calls.push({ task: "decision", caseKey: entry?.key, url: href, body, at: Date.now() });
      if (faults.has("decision")) return new Response("{}", { status: 500 });
      const keys = Object.keys(body.questions.q.criteria);
      const benign = ["ok", "explains", "yes", "none"].find((key) => keys.includes(key)) ?? keys[0];
      return new Response(JSON.stringify({ model: body.model, usage: { input_tokens: 1 },
        answers: { q: { type: "choice", probabilities: Object.fromEntries(keys.map((key) => [key, key === benign ? 1 : 0])) } } }),
        { headers: { "Content-Type": "application/json" } });
    }
    if (parsed.pathname.endsWith("/tools/search")) {
      calls.push({ task: "web_search", url: href, at: Date.now() });
      return new Response(JSON.stringify({ results: [] }), { headers: { "Content-Type": "application/json" } });
    }
    if (!body?.messages) {
      unknown.add(`${parsed.hostname}${parsed.pathname}`);
      return new Response("{}", { status: 404 });
    }
    const system = String(body.messages[0]?.content || "");
    const user = String(body.messages.at(-1)?.content || "");
    let task = TASKS.find(([, needle]) => system.includes(needle) || (body.messages.length === 1 && user.includes(needle)))?.[0];
    if (!task && system.startsWith("你是中医 CDSS AI Agent")) task = mainGenerationTask(user);
    // 病例在用户消息里认（系统提示里有通用示例词）；认不出时再看全部消息。
    const entry = caseFor(user) ?? caseFor(raw);
    if (!task) {
      unknown.add(system.slice(0, 60).replace(/\s+/g, " "));
      task = "unknown";
    }
    calls.push({ task, caseKey: entry?.key, url: href, body, model: body.model, stream: Boolean(body.stream), at: Date.now() });
    // 模拟一次网络往返：回复立即到达时整条链跑在微任务里，预发、预取类的并发行为量不到。
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    // 反证用：让某一类任务的上游一直失败。
    if (faults.has(task)) return new Response("{}", { status: 500 });
    if (Array.isArray(body.tools)) return new Response(JSON.stringify({ choices: [{ message: { content: null, tool_calls: [] }, finish_reason: "tool_calls" }], usage: zeroUsage }), { headers: { "Content-Type": "application/json" } });
    if (task === "formula_recall") return body.stream ? sse("胃脘痛、咳嗽") : json("胃脘痛、咳嗽");
    if (task === "polarity" || task === "polarity_denial") return body.stream ? sse("none") : json("none");
    const value = reply(task, entry, body);
    const content = typeof value === "string" ? value : JSON.stringify(value ?? {});
    return body.stream ? sse(content) : json(content);
  }

  return { fetch: stubFetch, calls, unknown, setFault(name, on = true) { if (on) faults.add(name); else faults.delete(name); } };
}
