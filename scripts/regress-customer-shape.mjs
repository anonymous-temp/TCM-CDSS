#!/usr/bin/env node
// 按接口调用方的真实传参形状跑全链路（2026-10-13）：question →（跳过 / 作答 / 不追问）→ red-flags → diagnose → prescribe → assess。
//
// 为什么单独有这个驱动：既有回归脚本用的是页面形状（hisRecord，或 presentHistory + 空 conversation）。
// 生产留存的甲方请求是另一种形状——整份病历在 symptoms 的中文键下、追问问答在 conversation、后续调用只回传
// 上一步的结构化结果、不带 questionRounds / safetyGate / clinicalFacts。追问后安全闸门读不到病历正文的缺陷
// 就藏在这两种形状的差别里（见 test:customer-request-shape）。本驱动逐字段照甲方的写法组请求。
//
// 两种跑法：
//   · 直调路由（缺省）：不起 Next 服务，经 jiti 直接调各路由的 POST；本机内存小，这是日常用法。
//       CDSS_ENV_FILE=/path/local.env node scripts/regress-customer-shape.mjs cases.json outDir
//   · 打已部署的服务：BASE_URL=https://host/tcm-cdss CDSS_API_TOKEN=… node scripts/regress-customer-shape.mjs cases.json outDir
// 环境变量：CONC（并发，缺省 3）、RUNS（每例重复生成次数，缺省 1）、FOLLOWUP=skip|answer|none（缺省 skip）、
//           CDSS_CUSTOMER_ID（缺省 hospital-a）、STAGES（缺省 question,redflags,diagnose,prescribe,assess）、SHARD=i/n（分片）、ONLY（按 key 子串筛选）、
//           REGENERATE=0（不带重新生成头，观察结果复用）、THINK_MS（出题后停顿毫秒数）。
//           CDSS_AUDIT_SKIP_MODE=fixed-v1 仅接收无既往对话的样本。recorded-v1 保留原有对话。
//           两者均为不补答的独立试验，每次须用空结果目录。
//           STAGES 不含 question 时病例自带的 conversation 原样带上（回放甲方的原始问答）。
// 病例文件：[{ key, gold?, expect?, caseState: { chiefComplaint, patient, symptoms: {现病史…}, tongue?, pulse?, vitals?, tcmLineagePreference? } }]
// 输出：outDir/<key>.r<run>.json，已存在且完整的跳过（断点续跑）。
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const [casesFile, outDir] = process.argv.slice(2);
if (!casesFile || !outDir) {
  console.error("usage: node scripts/regress-customer-shape.mjs <cases.json> <outDir>");
  process.exit(2);
}
if (process.env.CDSS_ENV_FILE) {
  for (const line of fs.readFileSync(process.env.CDSS_ENV_FILE, "utf8").split("\n")) {
    const at = line.indexOf("=");
    if (at > 0 && !(line.slice(0, at) in process.env)) process.env[line.slice(0, at)] = line.slice(at + 1);
  }
}
const BASE = process.env.BASE_URL || "";
const TOKEN = process.env.CDSS_API_TOKEN || "";
const CUSTOMER = process.env.CDSS_CUSTOMER_ID || "hospital-a";
const CONC = Number(process.env.CONC || 3);
const RUNS = Number(process.env.RUNS || 1);
// 复测独立写入报告的 G4-repeats/<组名>，不混入计费、冷测和盲评的首轮目录。
const FIRST_RUN = Number(process.env.CDSS_AUDIT_FIRST_RUN || 1);
if (![FIRST_RUN, RUNS, FIRST_RUN + RUNS - 1].every(n => Number.isSafeInteger(n) && n > 0)) {
  throw new Error("invalid audit run range");
}
const FOLLOWUP = process.env.FOLLOWUP || "skip";
const REGENERATE = process.env.REGENERATE !== "0";
// 出题后停顿多少毫秒再继续（模拟医生看题；REGENERATE=0 时让「按不回答预先计算」有时间跑完）。
const THINK_MS = Number(process.env.THINK_MS || 0);
const STAGES = new Set((process.env.STAGES || "question,redflags,diagnose,prescribe,assess").split(","));
const SKIP_SENTENCE = "本次未能确认，请继续现场评估";
// 单独的等输入试验。预先固定下游的「没有补答」，保留 M02 的两臂真实出题决定。
// 缺省仍测甲方流程。保留既往问答时不擅自作答新问题，也不追加第二条跳过句。
const skipMode = process.env.CDSS_AUDIT_SKIP_MODE ?? "customer";
const recorded = skipMode === "recorded-v1";
const fixedSkip = skipMode === "fixed-v1" || recorded;
if (!["customer", "fixed-v1", "recorded-v1"].includes(skipMode) ||
    (fixedSkip && (FOLLOWUP !== "skip" || !STAGES.has("question")))) {
  throw new Error("invalid audit skip protocol");
}
fs.mkdirSync(outDir, { recursive: true, mode: 0o700 });

// fresh=all 只覆盖模型调用记忆。规划、否定、随访等模块还各有进程内缓存。
// 单并发隔离测量在加载业务模块前分发，每例和每个复测轮次都用新进程。仅把序号传给子进程。
const forceFresh = REGENERATE && (process.env.REGENERATE_VALUE || "force") === "force" &&
  process.env.CDSS_REGENERATE_FRESH_SCOPE === "all" && process.env.CDSS_REGENERATION_ANCHOR === "false";
const isolated = Boolean(globalThis.__cdssTraceAls && !BASE && CONC === 1 && forceFresh);
const slot = process.env.CDSS_AUDIT_CHILD_ORDINAL;
const cases = JSON.parse(fs.readFileSync(casesFile, "utf8"));
if (slot === undefined && fixedSkip && fs.readdirSync(outDir).some(name => /\.r\d+\.json$/.test(name))) {
  throw new Error("fixed skip requires a new result directory");
}
const only = (process.env.ONLY || "").split(",").filter(Boolean);
// SHARD=i/n：只跑下标对 n 取余等于 i 的病例（直调路由时单进程内的 CPU 工作互相排队，多开几个进程分片更快）。
const [shardIndex, shardCount] = (process.env.SHARD || "0/1").split("/").map(Number);
const queue = [];
for (const [index, entry] of cases.entries()) {
  if (shardCount > 1 && index % shardCount !== shardIndex) continue;
  if (only.length && !only.some((key) => String(entry.key).includes(key))) continue;
  for (let run = FIRST_RUN; run < FIRST_RUN + RUNS; run += 1) queue.push([entry, run]);
}
if (slot !== undefined) {
  if (!isolated || !/^(?:0|[1-9]\d*)$/.test(slot) || !queue[Number(slot)]) throw new Error("invalid cold audit ordinal");
  queue.splice(0,queue.length,queue[Number(slot)]);
} else if (isolated && queue.length > 1) {
  if (path.resolve(process.argv[1]) !== fileURLToPath(import.meta.url) ||
      process.execArgv.some(arg => /^(-[ep]|--eval|--print)/.test(arg))) throw new Error("cold audit requires direct script invocation");
  for (const index of queue.keys()) {
    execFileSync(process.execPath, [...process.execArgv, ...process.argv.slice(1)], {
      env: {...process.env,CDSS_AUDIT_CHILD_ORDINAL:String(index)}, stdio:"inherit",
    });
  }
  console.log("CUSTOMER_CHAIN_DONE");
  process.exit(0);
}

// 受控术语在模型记忆之外还有一份磁盘缓存。每个冷测进程都要在装载任一业务
// 模块之前独占新目录，否则“新进程”仍会继承本组前一病例或上一轮的映射。
// 只在测量进程中覆盖路径。绝不读、删或回写调用方传入的共享缓存。
if (isolated) {
  const id = globalThis.__cdssTraceProcessSession;
  if (queue.length !== 1 || typeof id !== "string" || !/^[a-f0-9]{32}$/.test(id)) {
    throw new Error("cold audit requires one case per captured process");
  }
  const dir = path.resolve(tmpdir(), "cdss-terms-" + id);
  fs.mkdirSync(dir, { mode: 0o700 });
  const file = path.join(dir, "cache.json");
  process.once("exit", () => fs.rmSync(dir, { recursive: true, force: true }));
  if (fs.readdirSync(dir).length) throw new Error("non-empty cold cache");
  process.env.CONTROLLED_TERMINOLOGY_CACHE_PATH = file;
  globalThis.__cdssTraceTerms = () => {
    if (process.env.CONTROLLED_TERMINOLOGY_CACHE_PATH !== file) throw new Error("cold cache changed");
    return "empty-v1";
  };
}

let handlers;
let sourceDigest;
let pipelineDigest;
if (!BASE) {
  const { createJiti } = await import("jiti");
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  if (globalThis.__cdssTraceAls) {
    sourceDigest = execFileSync(process.execPath, ["scripts/build-source-digest.mjs", "--quiet"], {
      cwd: root, encoding: "utf8", env: { PATH: process.env.PATH },
    }).trim();
    if (!/^[a-f0-9]{64}$/.test(sourceDigest)) throw new Error("invalid source digest");
  }
  const jiti = createJiti(import.meta.url, { alias: { "@": `${root}/src`, "server-only": "/dev/null" } });
  if (globalThis.__cdssTraceAls && process.env.CDSS_PIPELINE?.trim().toLowerCase() === "v2") {
    // 基线仍使用原发布源码。候选的子开关摘要必须与部署检查使用同一个计算函数。
    const { pipelineReleaseProfile } = await jiti.import(`${root}/src/lib/pipeline-release-profile.ts`);
    const profile = pipelineReleaseProfile();
    if (profile.deliveryReady !== true) throw new Error("delivery_policy_not_ready");
    pipelineDigest = profile.pipelineDigest;
  }
  handlers = {};
  for (const route of ["question", "red-flags", "diagnose", "prescribe", "assess"]) {
    handlers[route] = (await jiti.import(`${root}/src/app/api/diagnosis/${route}/route.ts`)).POST;
  }
}

let sampleCpu;
if (process.env.CDSS_G7_CPU_PROFILE === "1") {
  if (BASE || CONC !== 1 || !globalThis.__cdssTraceAls) throw new Error("CPU profiling needs a direct single-chain trace");
  const { cpuSampler } = await import("./quality/g7-profile.mjs");
  sampleCpu = cpuSampler(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."));
}

async function post(route, body, extraHeaders = {}) {
  // 每次请求有自己的阶段标签。预取或重试延迟到后一个请求才发起时，仍应记在原请求下。
  const als = globalThis.__cdssTraceAls;
  const store = als?.getStore();
  const send = () => sendRequest(route, body, extraHeaders);
  if (!store) return send();
  const before = !BASE && CONC === 1 ? process.cpuUsage() : null;
  try {
    // 首次收到模型响应头前的进程 CPU。只在单并发直连下记录，重试与并发任务仍各有自己的回执。
    const execute = () => als.run({ ...store, stage: route, requestStartCpu: before }, send);
    return await (sampleCpu ? sampleCpu(execute, store, route) : execute());
  } finally {
    if (before) {
      const cpu = process.cpuUsage(before);
      const stages = store.stageCpuMs ??= {};
      // 实际请求耗用的进程 CPU 含其他阶段未完成的预取。与发起调用所属的逻辑阶段分列。
      stages[route] = (stages[route] || 0) + (cpu.user + cpu.system) / 1000;
      if (store.caseCpuOrigin) {
        // 与原阶段计数共用两次采样，窗口含读取整个响应流和失败回退。
        const startUs = before.user - store.caseCpuOrigin.user + before.system - store.caseCpuOrigin.system;
        store.caseCpuWindows.push({ stage: route, startUs, endUs: startUs + cpu.user + cpu.system });
      }
    }
  }
}

async function sendRequest(route, body, extraHeaders) {
  // 评测缺省每次都重新生成（否则同一病例第二次起拿到的是复用结果，量不出生成本身）；REGENERATE=0 时不带这个头，
  // 用来看调用方真实会遇到的行为（出题时预先计算、跳过后直接复用）。
  const headers = { "content-type": "application/json", "x-cdss-api-token": TOKEN, "x-cdss-customer-id": CUSTOMER, ...(REGENERATE ? { "x-cdss-regenerate": process.env.REGENERATE_VALUE || "force" } : {}), ...extraHeaders };
  const started = Date.now();
  try {
    const url = `${BASE || "http://127.0.0.1"}/api/diagnosis/${route}`;
    const init = { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(300_000) };
    const response = BASE ? await fetch(url, init) : await handlers[route](new Request(url, init));
    const raw = await response.text();
    return { status: response.status, ms: Date.now() - started, raw, reuse: response.headers.get("x-cdss-stage-result") };
  } catch (error) {
    return { status: 0, ms: Date.now() - started, raw: "", error: String(error?.message || error) };
  }
}

function stream(result) {
  let content = "";
  let timelineItems;
  let ended = false;
  const errors = result.error ? [result.error] : [];
  for (const line of result.raw.split("\n")) {
    if (!line.trim()) continue;
    try {
      const frame = JSON.parse(line);
      if (typeof frame.error === "string") errors.push(frame.error);
      if (frame.type === "followup_timeline") {
        if (timelineItems !== undefined || ended || content || !Array.isArray(frame.timelineItems) || !frame.timelineItems.length) {
          errors.push("invalid followup_timeline frame");
        }
        timelineItems = frame.timelineItems;
      }
      if (frame.type || typeof frame.content !== "string") continue;
      if (frame.content === "[END]") ended = true; else content += frame.content;
    } catch { /* 非 JSON 行忽略 */ }
  }
  const marker = "<<<CDSS_STREAM_FINAL>>>";
  const at = content.lastIndexOf(marker);
  const visible = at >= 0 ? content.slice(at + marker.length) : content;
  let structured = null;
  for (const match of visible.matchAll(/<!-- DIAGNOSIS_JSON_START -->([\s\S]*?)<!-- DIAGNOSIS_JSON_END -->/g)) {
    try { const value = JSON.parse(match[1]); if (value && typeof value === "object") structured = value; } catch { /* 忽略 */ }
  }
  return { status: result.status, ms: result.ms, ended, errors, content: visible, timelineItems, structured, reuse: result.reuse, error: result.error };
}

function jsonBody(result) {
  let body = null;
  try { body = JSON.parse(result.raw); } catch { /* 忽略 */ }
  return { status: result.status, ms: result.ms, body, error: result.error };
}

// 只接收冻结集追问组实有的三种形态。两条成对的旧问答不能被当成本轮 M02 的回答。
function frozenDialogue(messages = []) {
  if (!Array.isArray(messages)) return false;
  if (!messages.length) return true;
  if (!recorded || messages.length > 2 || messages.some(m => !m || Object.keys(m).length !== 2 ||
      typeof m.content !== "string" || !m.content.trim())) return false;
  if (messages.length === 1) return messages[0].role === "user" && messages[0].content === SKIP_SENTENCE;
  return messages[0].role === "assistant" && messages[1].role === "user" && messages[1].content !== SKIP_SENTENCE;
}

async function runCase(entry, run) {
  const file = `${outDir}/${entry.key}.r${run}.json`;
  if (fixedSkip) {
    const original = entry.caseState.conversation;
    if (!frozenDialogue(original)) {
      throw new Error("fixed skip cannot replace an existing conversation");
    }
    if (fs.existsSync(file)) throw new Error("fixed skip requires a new destination");
  }
  if (fs.existsSync(file)) {
    let previous;
    try { previous = JSON.parse(fs.readFileSync(file, "utf8")); } catch { /* 重跑 */ }
    if (previous) {
      if (previous.auditSkipMode !== undefined) throw new Error("cannot resume a fixed skip result in customer mode");
      if (isolated && previous.measurement?.terminologyCache !== "empty-v1") {
        throw new Error("a cold run cannot resume results without terminology isolation");
      }
      if (previous.finishedAt && (!STAGES.has("diagnose") || previous.diagnose?.status === 200) && (!STAGES.has("prescribe") || previous.prescribe?.status === 200)) return;
    }
  }
  const startCpu = CONC === 1 ? process.cpuUsage() : undefined;
  const trace = globalThis.__cdssTraceAls?.getStore();
  if (isolated && trace) {
    trace.caseCpuOrigin = startCpu;
    trace.caseCpuWindows = [];
  }
  const out = { key: entry.key, run, gold: entry.gold || null, expect: entry.expect || null, tags: entry.tags || [], input: entry.caseState, followup: FOLLOWUP, startedAt: new Date().toISOString() };
  // 甲方的写法：每一步只带病历、对话与上一步的结构化结果。
  const record = { ...entry.caseState, id: `${entry.caseState.id || entry.key}-${run}-${Date.now().toString(36)}` };
  out.caseId = record.id;
  // 回放甲方原始请求时病例自带他们的问答（不跑追问这一步）：原样保留，不清空（2026-10-26 第二十四轮）。
  let conversation = !STAGES.has("question") && Array.isArray(entry.caseState.conversation) ? entry.caseState.conversation : [];
  if (STAGES.has("question") && FOLLOWUP !== "none") {
    const question = stream(await post("question", { caseState: { ...record, phase: "question", questionRounds: 0 } }));
    const plan = question.structured?.m02Plan;
    out.question = { status: question.status, ms: question.ms, decision: plan?.decision, questions: plan?.questions || [], errors: question.errors, reuse: question.reuse };
    if (fixedSkip) {
      out.auditSkipMode = skipMode;
      out.question.ended = question.ended;
      out.question.questions = plan?.questions;
      if (question.error) out.question.error = true;
      conversation = recorded && record.conversation?.length
        ? record.conversation
        : [{ role: "user", content: SKIP_SENTENCE }];
    } else if (plan?.decision === "ask" && plan.questions?.length) {
      if (FOLLOWUP === "answer") {
        conversation = plan.questions.flatMap((item) => {
          const choices = (item.options || []).filter((option) => option.kind === "clinical_fact");
          // 作答形态：有期望答案就按它选，否则选第一个临床选项；内容取选项原文（甲方面板回传的就是它）。
          const wanted = entry.answers?.find((answer) => choices.some((option) => (option.answer || option.label || "").includes(answer)));
          const picked = choices.find((option) => wanted && (option.answer || option.label || "").includes(wanted)) || choices[0];
          return picked ? [{ role: "assistant", content: item.question }, { role: "user", content: picked.answer || picked.recordValue || picked.label }] : [];
        });
      } else {
        conversation = [{ role: "user", content: SKIP_SENTENCE }];
      }
    }
  }
  const caseState = { ...record, conversation };
  // 审计、盲评及配对比较必须看到送入红旗与后续诊疗阶段的真实对话。
  // 保留原始传入的对话及甲方答题策略，运行时临时生成的会话 id 不参与病例配对。
  out.sourceConversation = entry.caseState.conversation || [];
  out.input = { ...entry.caseState, conversation };
  out.effectiveConversationRecorded = true;
  if (THINK_MS > 0 && out.question) await new Promise((resolve) => setTimeout(resolve, THINK_MS));
  if (STAGES.has("redflags")) {
    const redFlags = jsonBody(await post("red-flags", { caseState }));
    out.redFlags = {
      status: redFlags.status, ms: redFlags.ms,
      gate: redFlags.body?.safetyGate?.status, mode: redFlags.body?.prescriptionPermission?.candidateMode,
      formalAdoption: redFlags.body?.prescriptionPermission?.formalAdoption,
      level: redFlags.body?.operationalCompleteness?.level,
      redFlags: redFlags.body?.safetyGate?.redFlags, missingItemCodes: redFlags.body?.safetyGate?.missingItemCodes,
      advisories: redFlags.body?.safetyGate?.advisories, semanticTriage: redFlags.body?.safetyGate?.semanticTriage,
      reasons: redFlags.body?.prescriptionPermission?.reasons,
    };
  }
  // STAGES 不含 diagnose 时只跑到追问/红旗（逐模块验收的追问集、红旗集）。
  const diagnose = STAGES.has("diagnose") ? stream(await post("diagnose", { caseState })) : { status: null, ms: null, structured: null };
  out.diagnose = { status: diagnose.status, ms: diagnose.ms, ended: diagnose.ended, errors: diagnose.errors, reuse: diagnose.reuse, structured: diagnose.structured, content: diagnose.content };
  if (diagnose.structured && STAGES.has("prescribe")) {
    const prescribe = stream(await post("prescribe", { caseState: { ...caseState, reasoningDiagnose: diagnose.structured } }));
    out.prescribe = { status: prescribe.status, ms: prescribe.ms, ended: prescribe.ended, errors: prescribe.errors, reuse: prescribe.reuse, structured: prescribe.structured, content: prescribe.content };
    if (prescribe.structured && STAGES.has("assess")) {
      const assess = stream(await post("assess", { caseState: { ...caseState, reasoningDiagnose: diagnose.structured, reasoningPrescribe: prescribe.structured } }));
      out.assess = { status: assess.status, ms: assess.ms, ended: assess.ended, errors: assess.errors, content: assess.content, timelineItems: assess.timelineItems };
    }
  }
  let flushStartUs, flushEndUs;
  if (isolated) {
    // 单独进程的最后一个接口结束后再排空。保留阶段内的并行与预取时序，
    // 先核对完整请求清单，再读整例 CPU、记录结束时间和写盘。失败时没有可复用的成功文件。
    if (!trace || !globalThis.__cdssTraceFlush) throw new Error("cold trace drain unavailable");
    if (trace.key !== entry.key || trace.run !== run) throw new Error("cold trace case mismatch");
    const beforeDrain = process.cpuUsage(startCpu);
    flushStartUs = beforeDrain.user + beforeDrain.system;
    await globalThis.__cdssTraceFlush({ expected: trace });
    const afterDrain = process.cpuUsage(startCpu);
    flushEndUs = afterDrain.user + afterDrain.system;
  }
  if (trace) {
    out.measurement = {
      sourceDigest,
      pipelineDigest,
      pipeline: process.env.CDSS_PIPELINE?.trim().toLowerCase() === "v2" ? "v2" : "v1",
      memoHits: trace.memoHits,
      traceRequests: trace.traceRequests,
      concurrency: CONC, shards: shardCount,
      direct: !BASE,
      forceFresh,
      processSession: globalThis.__cdssTraceProcessSession,
      terminologyCache: globalThis.__cdssTraceTerms?.(),
    };
    // 进程 CPU 只有单并发时可归属；含模型等待期间本地工作，是后处理成本的上界。
    if (sampleCpu) out.measurement.cpuProfile = trace.cpuProfile ?? {};
    if (startCpu) {
      const cpu = process.cpuUsage(startCpu);
      out.measurement.processCpuMs = (cpu.user + cpu.system) / 1000;
      if (!BASE) {
        out.measurement.stageCpuMs = trace.stageCpuMs;
        out.measurement.cpuBoundary = isolated ? "case-windows-v2" : "response-headers-v1";
        if (isolated) {
          out.measurement.cpuTimeline = {
            requestCount: trace.traceRequests.length, windows: trace.caseCpuWindows,
            flushStartUs, flushEndUs, totalUs: cpu.user + cpu.system,
          };
        }
      }
    }
  }
  out.finishedAt = new Date().toISOString();
  fs.writeFileSync(file, JSON.stringify(out), { mode: 0o600 });
  const overview = out.diagnose.structured?.overview;
  const candidate = out.prescribe?.structured?.formula?.candidates?.[0];
  console.log([
    `${entry.key}#${run}`,
    `Q ${out.question?.decision ?? "-"}/${out.question?.questions?.length ?? 0}/${out.question?.ms ?? "-"}ms`,
    `RF ${out.redFlags?.gate ?? "-"}/${out.redFlags?.mode ?? "-"}/${out.redFlags?.level ?? "-"}`,
    `M03 ${out.diagnose.status ?? "-"}/${out.diagnose.ms ?? "-"}ms ${overview ? `${overview.tcmDiseaseName}/${overview.primarySyndrome}→${overview.recommendedFormulaDirection}` : "无结构化"}`,
    `M04 ${out.prescribe?.status ?? "-"}/${out.prescribe?.ms ?? "-"}ms ${candidate ? `${candidate.name} ${candidate.herbs?.length}味` : (out.prescribe ? "无候选" : "")}`,
    `M05 ${out.assess?.status ?? "-"}/${out.assess?.ms ?? "-"}ms`,
    entry.gold ? `gold=${entry.gold}` : "",
  ].filter(Boolean).join(" | "));
}

await Promise.all(Array.from({ length: CONC }, async () => {
  while (queue.length) {
    const [entry, run] = queue.shift();
    // TRACE_DIR 设了时（scripts/audit/capture-model-calls-als.mjs 预加载），按病例归属每次模型调用。
    const traced = () => runCase(entry, run);
    const als = globalThis.__cdssTraceAls;
    try { await (als ? als.run({ key: entry.key, run, memoHits: {}, traceRequests: [] }, traced) : traced()); } catch (error) {
      console.log(`ERR ${entry.key}#${run} ${error?.message || error}`);
      process.exitCode = 1;
    }
  }
}));
if (!isolated) await globalThis.__cdssTraceFlush?.();
if (slot === undefined) console.log("CUSTOMER_CHAIN_DONE");
process.exit(process.exitCode ?? 0);
