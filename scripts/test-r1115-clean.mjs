// 第一一五轮清理包：库存读取三态（有库存 / 没有库存 / 读超时）在遥测里分开计数，交付内容不变。合成数据，不连网络。
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { closeSync, constants, mkdtempSync, mkdirSync, openSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createJiti } from "jiti";

const directory = mkdtempSync(join(tmpdir(), "cdss-r1115-clean-"));
process.env.CDSS_DRUG_INVENTORY_PATH = join(directory, "inventory");
process.env.CDSS_DRUG_INVENTORY_READ_BUDGET_MS = "50";
const jiti = createJiti(import.meta.url, { alias: { "@": `${process.cwd()}/src`, "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js` } });
const inventory = await jiti.import("../src/lib/drug-inventory.server.ts");

let checks = 0, failures = 0;
async function check(id, title, fn) {
  checks++;
  try { await fn(); console.log(`✓ ${id} ${title}`); } catch (error) { failures++; console.error(`✗ ${id} ${title}\n${error.stack || error}`); }
}
const events = [];
const pipes = [];
const originals = { info: console.info, warn: console.warn };
console.info = (tag, value) => { if (tag === "[tcm-cdss:inventory] clinical_read") events.push(value); else originals.info(tag, value ?? ""); };
console.warn = (tag, value) => { if (tag === "[tcm-cdss:inventory] read_budget_exceeded") events.push({ warned: value }); else originals.warn(tag, value ?? ""); };

const snapshot = (customerId) => JSON.stringify({
  schemaVersion: inventory.DRUG_INVENTORY_SCHEMA_VERSION, customerId, inventoryVersion: "v1", importedAt: new Date().toISOString(), source: "synthetic",
  coverage: { herb: "synced" }, items: [{ kind: "herb", name: "黄芪", canonicalName: "黄芪", available: true }],
});
const save = (customerId) => {
  const file = inventory.drugInventoryPath(customerId);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, snapshot(customerId));
};

await check("1.1", "有库存与没有库存各记一次，视图内容与此前相同", async () => {
  events.length = 0;
  save("hosp-r1115-loaded");
  const loaded = await inventory.inventoryAvailabilityView("hosp-r1115-loaded");
  assert.equal(loaded.inventoryLoaded, true);
  assert.equal(loaded.statusOf("黄芪", "herb").availability, "in_stock");
  const absent = await inventory.inventoryAvailabilityView("hosp-r1115-none");
  assert.equal(absent.inventoryLoaded, false);
  assert.deepEqual(events.map((event) => event.result), ["loaded", "absent"]);
  for (const event of events) {
    assert.deepEqual(Object.keys(event).sort(), ["customerHash", "durationMs", "result"], "只带结果、耗时和诊所哈希");
    assert.match(event.customerHash, /^[0-9a-f]{32}$/);
    assert.ok(Number.isFinite(event.durationMs) && event.durationMs >= 0);
  }
  assert.doesNotMatch(JSON.stringify(events), /hosp-r1115|黄芪/, "遥测不带诊所编号原文或药名");
});

await check("1.2", "读超时单独记 timeout，交付内容与没有库存逐字相同，读完后下一次照常用上", async () => {
  events.length = 0;
  const customerId = "hosp-r1115-slow";
  const file = inventory.drugInventoryPath(customerId);
  mkdirSync(dirname(file), { recursive: true });
  // 命名管道：读取一直不返回，直到有人写入，用来稳定地制造超时。
  execFileSync("mkfifo", [file]);
  pipes.push(file);
  const timedOut = await inventory.inventoryAvailabilityView(customerId);
  const absent = await inventory.inventoryAvailabilityView("hosp-r1115-none-2");
  assert.equal(JSON.stringify(timedOut), JSON.stringify(absent), "超时仍按没有库存交付");
  assert.equal(timedOut.inventoryLoaded, false);
  assert.deepEqual(events.filter((event) => event.result).map((event) => event.result), ["timeout", "absent"]);
  assert.ok(events.some((event) => event.warned), "原超时告警保留");
  // 先打开写端（有读端在等，能打开），再用普通文件换掉管道路径，之后的读取不会再挂住。
  const writer = await open(file, "w");
  writeFileSync(`${file}.next`, snapshot(customerId));
  renameSync(`${file}.next`, file);
  await writer.writeFile(snapshot(customerId));
  await writer.close();
  for (let turn = 0; turn < 100; turn += 1) {
    if ((await inventory.inventoryAvailabilityView(customerId)).inventoryLoaded) break;
    await new Promise((next) => setTimeout(next, 10));
  }
  assert.equal(events.at(-1).result, "loaded");
});

// ───── 追问题目核对只核会交付的那一题（C02）：走追问路由，模型全部打桩，记录病历核对各核了哪道题。 ─────
Object.assign(process.env, {
  AI_TEXT_PROVIDER: "openai-compatible", OPENAI_API_KEY: "test-key", OPENAI_BASE_URL: "https://api.deepseek.com",
  OPENAI_MODEL: "deepseek-flash", PRIMARY_QUESTION_MODEL: "deepseek-flash", CONTROLLED_TERMINOLOGY_MODEL: "deepseek-flash",
  CDSS_CLINICAL_FACTS_BACKSTOP: "false", CDSS_M02_PROCEED_WHEN_SETTLED: "true", CDSS_SMALL_TASK_MEMO: "false", CDSS_MODEL_CALL_MEMO: "false",
  CDSS_STAGE_RESULT_REUSE: "false", CDSS_REQUEST_ARCHIVE: "false", CDSS_LINEAGE_ENTRIES: "off", CDSS_M02_PRECOMPUTE_NO_ANSWER: "false",
});
const route = await jiti.import("../src/app/api/diagnosis/question/route.ts");
const json = (content) => new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }] }), { headers: { "Content-Type": "application/json" } });
const sse = (content) => new Response(`data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`, { headers: { "Content-Type": "text/event-stream" } });
const questionPlan = (...questions) => JSON.stringify({ m02Plan: {
  schemaVersion: "tcm-cdss-m02-plan-v1", decision: "ask", rationale: "仍有一个会改变首要鉴别的未决分支。",
  questions: questions.map(([question, branch], index) => ({
    id: `q${index + 1}`, question, reason: "会改变首要鉴别方向。", targetField: "xianbingshi", decisionBranch: branch,
    expectedDecisionImpact: "区分两个方向。", informationGain: 0.8, sourceEvidence: ["头痛"],
    options: [
      { id: "a", label: "是", answer: "有明显关系", kind: "clinical_fact", recordValue: "有明显关系" },
      { id: "b", label: "否", answer: "无明显关系", kind: "clinical_fact", recordValue: "无明显关系" },
      { id: "unknown", label: "本次未取得", answer: "本次未取得该信息", kind: "unknown" },
    ],
  })),
} });
const ANSWERED_QUOTE = "否认发热、颈强及肢体无力";
const headacheCase = () => ({
  id: `r1115-q-${Math.random().toString(36).slice(2)}`, phase: "question", questionRounds: 0, maxQuestionRounds: 1,
  patient: { sex: "女", age: 46 }, chiefComplaint: "头痛3天",
  symptoms: { presentHistory: `头痛3天，劳累后加重。${ANSWERED_QUOTE}。` }, conversation: [],
});
async function ask({ primary, answered = [] }) {
  const recordChecks = [];
  const saved = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    const system = body.messages?.[0]?.content || "";
    if (!body.stream && /追问题与病历的重复核对器/.test(system)) {
      const { question } = JSON.parse(body.messages[1].content);
      recordChecks.push(question);
      return json(JSON.stringify(answered.some((part) => question.includes(part))
        ? { verdict: "answered", quotes: [ANSWERED_QUOTE], reason: "", stemClaim: null, optionValues: [] }
        : { verdict: "not_answered", quotes: [], reason: "", stemClaim: null, optionValues: [] }));
    }
    if (!body.stream && /追问题题干的核对器/.test(system)) return json('{"verdict":"single","points":[]}');
    if (!body.stream && body.temperature === 0.3) return json(primary);
    if (body.stream) return sse(primary);
    return new Response("{}", { status: 400 });
  };
  try {
    const response = await route.POST(new Request("http://localhost/api/diagnosis/question", {
      method: "POST", headers: { "Content-Type": "application/json", "x-cdss-customer-id": "test-hospital" },
      body: JSON.stringify({ caseState: headacheCase() }),
    }));
    assert.equal(response.status, 200);
    const text = (await response.text()).split("\n").filter(Boolean).map((line) => JSON.parse(line).content || "").join("");
    const plan = JSON.parse(text.slice(text.lastIndexOf("<!-- DIAGNOSIS_JSON_START -->") + 29, text.lastIndexOf("<!-- DIAGNOSIS_JSON_END -->"))).m02Plan;
    await new Promise((next) => setTimeout(next, 50));
    return { delivered: plan.questions.map((question) => question.question), decision: plan.decision, plan: JSON.stringify(plan), rationale: plan.rationale, recordChecks: [...new Set(recordChecks)].sort(), calls: recordChecks.length };
  } finally {
    globalThis.fetch = saved;
  }
}
const MODEL_FIRST = "头痛是否在情绪紧张后明显加重？";
const MODEL_SECOND = "头痛是否在睡眠不足后明显加重？";
const scenarios = {
  modelPasses: { primary: questionPlan([MODEL_FIRST, "differential"]) },
  modelAnswered: { primary: questionPlan([MODEL_FIRST, "differential"]), answered: ["情绪紧张"] },
  providerDownFirstServerAnswered: { primary: "不是结构化内容", answered: ["突发最剧烈头痛"] },
  twoModelQuestionsFirstAnswered: { primary: questionPlan([MODEL_FIRST, "differential"], [MODEL_SECOND, "syndrome"]), answered: ["睡眠不足"] },
  twoModelQuestionsNoneAnswered: { primary: questionPlan([MODEL_FIRST, "differential"], [MODEL_SECOND, "syndrome"]) },
  providerDownBackupAnswered: { primary: "不是结构化内容", answered: ["恶心、呕吐、畏光"] },
};
const measured = {};
for (const [name, behavior] of Object.entries(scenarios)) measured[name] = await ask(behavior);
if (process.env.R1115_CLEAN_PROBE) originals.info(JSON.stringify(measured));

await check("2.1", "备用题不再先核：病历核对只发给会交付的题，前一题被核掉才轮到下一题", () => {
  for (const [name, result] of Object.entries(measured)) {
    assert.ok(!result.recordChecks.some((question) => question.includes("恶心、呕吐、畏光")) || name === "providerDownFirstServerAnswered",
      `${name}：第一道服务端题没被核掉时，第二道备用题不该发核对`);
  }
  // 交付的题与改动前（两题都核）逐字相同：改动前在同一组桩上量过。
  const DANGER = "目前或本次头痛发作时，是否出现突发最剧烈头痛、发热伴颈强、说话不清或单侧肢体无力？";
  assert.deepEqual(Object.fromEntries(Object.entries(measured).map(([name, result]) => [name, result.delivered])), {
    modelPasses: [MODEL_FIRST], modelAnswered: ["口渴吗？想喝凉的还是热的？"],
    providerDownFirstServerAnswered: ["头痛发作时是否伴有恶心、呕吐、畏光或畏声？"],
    twoModelQuestionsFirstAnswered: [MODEL_FIRST], twoModelQuestionsNoneAnswered: [MODEL_SECOND],
    providerDownBackupAnswered: [DANGER],
  });
  assert.ok(measured.modelPasses.recordChecks.includes(MODEL_FIRST));
  assert.ok(!measured.twoModelQuestionsNoneAnswered.recordChecks.includes(MODEL_FIRST), "按分支排序会交付的是辨证题，鉴别题是备用");
  assert.ok(measured.twoModelQuestionsFirstAnswered.recordChecks.includes(MODEL_SECOND) && measured.twoModelQuestionsFirstAnswered.recordChecks.includes(MODEL_FIRST));
});

// 断言失败时读端还挂着：非阻塞打开写端放它们走，套件才能退出而不是卡住闸门。
for (const file of pipes) {
  try { closeSync(openSync(file, constants.O_WRONLY | constants.O_NONBLOCK)); } catch { /* 没有读端在等。 */ }
}
console.info = originals.info;
console.warn = originals.warn;
rmSync(directory, { recursive: true, force: true });
console.log(JSON.stringify({ suite: "r1115-clean", checks, failures }));
if (failures) process.exitCode = 1;
