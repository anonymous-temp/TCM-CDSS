// H02：按线上开关组合，把 追问 → 红旗 → 辨证 → 开方 → 随访 五个接口从头跑到尾（第一一五轮，2026-12-23）。
//
// 【为什么要有它】四百多套测试各钉一个机制，很多为了量机制把开关设成与生产不同的值；测试环境缺省（NODE_ENV=test）下
// 阶段结果复用、模型调用记忆、定稿依据重写、加减专写、决策模型、流派条目库、问答记忆、按「不回答」/按作答预先计算等
// 「生产才开」的环节是关的。12/23 上线前复查发现三处红旗退步，没有一套测试抓到。这一套按 docker-compose.yml 的
// 容器环境加部署覆盖值（fixtures/r1115-e2e/production-overrides.json）起环境，NODE_ENV=production，模型与外部检索全部打桩，
// 用接口调用方的传参形状（病历在 symptoms 中文键、问答在 conversation、后续请求只带上一步的结构化结果）走三条路径：
// 作答、跳过、不出题直接往下。只断言不变量，不断言文字（回复文字是桩写的）。
//
// 用法：npm run -s test:r1115-e2e；--only=cold,child 只跑几例；R1115_SHOW=1 打印桩认不出的请求与模型任务结果。
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { tmpdir } from "node:os";
import { createJiti } from "jiti";
import { composeContainerEnv } from "./lib/compose-env.mjs";
import { documentedPaths, valueAt, CONDITIONAL } from "./lib/api-doc-field-paths.mjs";
import { createModelStub } from "./lib/e2e-model-stub.mjs";
import { CASES } from "./fixtures/r1115-e2e/cases.mjs";

const ONLY = process.argv.find((arg) => arg.startsWith("--only="))?.slice(7).split(",");
const startedAt = Date.now();

// ── 环境：compose 缺省 + 部署覆盖值。开发机自己的开关一律清掉，免得混进「生产组合」。 ──
const ENV_PREFIXES = /^(?:CDSS_|PRIMARY_|OPENAI_|BAILIAN_|DASHSCOPE_|QWEN_|DEEPSEEK_|EVIMED_|GLM_|CLINICAL_|M0\d_|CONTROLLED_|STRUCTURED_|TCM_|FORMULA_|POLARITY_|SYNDROME_|MEDICINE_|TONGUE_|AI_TEXT|CASE_SNAPSHOT|REASONING_|NEXT_PUBLIC_|EVIDENCE_|TRACE_DIR)/;
for (const key of Object.keys(process.env)) if (ENV_PREFIXES.test(key)) delete process.env[key];
const runtime = mkdtempSync(path.join(tmpdir(), "r1115-e2e-"));
process.on("exit", () => rmSync(runtime, { recursive: true, force: true }));
const TOKEN = "test-only-e2e-token";
const CUSTOMER = "e2e-clinic";
const provided = {
  IMAGE_TAG: "r1115-e2e",
  BAILIAN_QWEN_API_KEY: "test-only-qwen", OPENAI_API_KEY: "test-only-deepseek",
  EVIMED_API_KEY: "test-only-evimed", EVIMED_EVIDENCE_API_KEY: "test-only-evimed", EVIMED_GUIDE_API_KEY: "test-only-evimed",
  CDSS_API_TOKEN: TOKEN, CDSS_API_CLIENT_ID: "e2e-client", CDSS_API_CUSTOMER_IDS: CUSTOMER, CDSS_DEFAULT_CUSTOMER_ID: CUSTOMER,
  CASE_SNAPSHOT_ENCRYPTION_KEY: "test-only-snapshot-key-0123456789abcdef",
  REASONING_CONTRACT_SIGNING_KEY: "test-only-reasoning-key-0123456789abcdef",
  CDSS_TRUST_PROXY_HEADERS: "true",
};
const containerEnv = composeContainerEnv(provided);
const overrides = JSON.parse(readFileSync("scripts/fixtures/r1115-e2e/production-overrides.json", "utf8")).values;
for (const [name, { value }] of Object.entries(overrides)) containerEnv[name] = value;
for (const [name, value] of Object.entries(containerEnv)) {
  process.env[name] = value.startsWith("/app/runtime-data") ? value.replace("/app/runtime-data", runtime) : value;
}
process.env.PORT = "3999";

// ── 遥测：收着不打印，末尾按任务名核对「生产才开」的环节真的跑了、且拿到了回复。 ──
const logs = [];
const realError = console.error.bind(console);
const print = console.log.bind(console);
for (const level of ["info", "warn", "log", "debug"]) {
  console[level] = (...args) => { logs.push([level, ...args]); };
}
console.error = (...args) => { logs.push(["error", ...args]); };
const telemetry = (name) => logs.filter((row) => row[1] === name).map((row) => row[2]);

// ── 模型与外部检索打桩；回环请求（出题、红旗时的预先计算）交回路由处理函数。 ──
const handlers = {};
const stub = createModelStub({
  cases: CASES,
  loopback: async (href, init) => {
    const route = href.split("/api/diagnosis/")[1];
    return handlers[route](new Request(href, init));
  },
});
globalThis.fetch = stub.fetch;
// 模型、检索、回环都由桩接走；任何真的建立连接的尝试（绕开 fetch 的客户端）都记下并拒绝。
const connections = [];
net.Socket.prototype.connect = function connect(...args) {
  connections.push(String(JSON.stringify(args[0])).slice(0, 120));
  throw new Error("r1115-e2e: network connection attempted");
};

const root = process.cwd();
const jiti = createJiti(import.meta.url, { alias: { "@": `${root}/src`, "server-only": `${root}/node_modules/next/dist/compiled/server-only/empty.js` } });
for (const route of ["question", "red-flags", "diagnose", "prescribe", "assess"]) {
  handlers[route] = (await jiti.import(`${root}/src/app/api/diagnosis/${route}/route.ts`)).POST;
}
const lib = (name) => jiti.import(`${root}/src/lib/${name}.ts`);
const { getTcmHerbDoseLimit, findTcmHerbPairIncompatibilities, findTcmHerbPairCautions } = await lib("tcm-knowledge");
const { chpPregnancyLabel } = await lib("conception-herb-policy");
const { antithromboticHerbAvoid } = await lib("antithrombotic-herb-policy");
const { pediatricDoseRuleForAgeYears, pediatricDoseCeilingG } = await lib("pediatric-dose-rule");
const { doseInGrams } = await lib("herb-dose-limits");

let failures = 0;
const check = async (name, run) => {
  try {
    await run();
  } catch (error) {
    failures += 1;
    realError(`✗ ${name}\n  ${error instanceof Error ? error.message : String(error)}`);
  }
};

const START = "<!-- DIAGNOSIS_JSON_START -->";
const END = "<!-- DIAGNOSIS_JSON_END -->";
function readStream(raw) {
  let content = "";
  let ended = false;
  const errors = [];
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    let frame;
    try { frame = JSON.parse(line); } catch { errors.push(`非 JSON 行：${line.slice(0, 80)}`); continue; }
    if (frame.error) errors.push(frame.error);
    if (frame.type || typeof frame.content !== "string") continue;
    if (frame.content === "[END]") ended = true; else content += frame.content;
  }
  const marker = "<<<CDSS_STREAM_FINAL>>>";
  const at = content.lastIndexOf(marker);
  if (at >= 0) content = content.slice(at + marker.length);
  const start = content.lastIndexOf(START);
  let structured = null;
  if (start >= 0) {
    try { structured = JSON.parse(content.slice(start + START.length, content.indexOf(END, start))); } catch { errors.push("结构化载荷解析失败"); }
  }
  return { content, ended, errors, structured };
}

async function post(route, caseState, headers = {}) {
  const response = await handlers[route](new Request(`http://localhost/api/diagnosis/${route}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-cdss-api-token": TOKEN, "x-cdss-customer-id": CUSTOMER, ...headers },
    body: JSON.stringify({ caseState }),
    signal: AbortSignal.timeout(60_000),
  }));
  const raw = await response.text();
  return { status: response.status, raw, reuse: response.headers.get("x-cdss-stage-result"), ...(route === "red-flags" ? { body: JSON.parse(raw) } : readStream(raw)) };
}

/** 与交付内容无关的签名时刻与请求编号抹掉再比。 */
const stableContent = (content) => content.replace(/"(?:signedAt|issuedAt|generatedAt|createdAt|updatedAt|timestamp|requestId|attemptId|reviewedAt|nonce|contractSignature)"\s*:\s*"[^"]*"/gu, '"$x":"*"');

async function waitFor(predicate, label, timeoutMs = 30_000) {
  const until = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > until) throw new Error(`等不到：${label}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
const precomputeCount = (label) => telemetry(`[tcm-cdss:telemetry] ${label}`).length;
const mainCalls = (key) => stub.calls.filter((call) => call.caseKey === key && ["m02", "m03_tcm", "m03_western", "m04"].includes(call.task));

const selected = CASES.filter((entry) => !ONLY || ONLY.includes(entry.key));
const results = new Map();

for (const entry of selected) {
  const out = {};
  results.set(entry.key, out);
  const id = `r1115-${entry.key}`;
  const first = { ...entry.caseState, id };
  const later = { ...first, symptoms: Object.fromEntries(Object.entries(first.symptoms).filter(([key]) => !(entry.dropLater || []).includes(key))) };
  out.precomputeBefore = { no: precomputeCount("no_answer_precompute"), answered: precomputeCount("answered_precompute") };

  // ── M02 追问 ──
  out.question = await post("question", { ...first, phase: "question", questionRounds: 0 });
  const plan = out.question.structured?.m02Plan;
  await check(`${entry.key}：追问 200、流以 [END] 结束、有结构化计划`, () => {
    assert.equal(out.question.status, 200, out.question.raw.slice(0, 300));
    assert.ok(out.question.ended, "追问流没有 [END]");
    assert.deepEqual(out.question.errors, []);
    assert.ok(plan?.decision === "ask" || plan?.decision === "proceed", `decision=${plan?.decision}`);
  });
  let conversation = [];
  if (entry.path === "answer") {
    await check(`${entry.key}：作答路径确实出了题`, () => {
      assert.equal(plan?.decision, "ask", JSON.stringify(plan));
      assert.ok((plan.questions?.[0]?.options || []).some((option) => option.kind === "clinical_fact"), "题目没有临床选项");
    });
    const question = plan?.questions?.[0];
    if (question) conversation = [{ role: "assistant", content: question.question }, { role: "user", content: entry.answer }];
  } else if (entry.path === "skip") {
    conversation = [{ role: "user", content: "本次未能确认，请继续现场评估" }];
  } else {
    await check(`${entry.key}：病历够用时不出题（decision=proceed）`, () => assert.equal(plan?.decision, "proceed", JSON.stringify(plan)));
  }
  const state = { ...later, conversation };
  // 跳过与不出题：出题时已按「不回答」把辨证、开方先算出来。作答：红旗筛查时按作答先算。
  if (entry.path !== "answer") {
    await check(`${entry.key}：出题时的「不回答」预先计算跑完`, () => waitFor(() => precomputeCount("no_answer_precompute") > out.precomputeBefore.no, "no_answer_precompute"));
  }

  // ── 红旗筛查 ──
  out.redFlags = await post("red-flags", state);
  await check(`${entry.key}：红旗筛查 200，${entry.redFlag ? "红旗病例报红旗且不许正式采纳" : "普通病例不报红旗"}`, () => {
    assert.equal(out.redFlags.status, 200, out.redFlags.raw.slice(0, 300));
    const { safetyGate, redFlags, clinicalFacts, prescriptionPermission } = out.redFlags.body;
    if (entry.redFlag) {
      assert.equal(safetyGate.status, "red_flag", JSON.stringify(safetyGate));
      assert.ok(redFlags.length > 0, "顶层 redFlags 为空");
      assert.ok(clinicalFacts.redFlags.length > 0, "接口调用方的 clinicalFacts.redFlags 为空（甲方面板据此显示红旗）");
      assert.equal(prescriptionPermission.formalAdoption, "blocked", JSON.stringify(prescriptionPermission));
    } else {
      assert.notEqual(safetyGate.status, "red_flag", JSON.stringify(safetyGate.redFlags));
      assert.deepEqual(redFlags, []);
      assert.deepEqual(clinicalFacts.redFlags, [], "非红旗病例的 clinicalFacts.redFlags 必须为空");
    }
  });
  if (entry.path === "answer") {
    await check(`${entry.key}：红旗筛查时的作答预先计算跑完`, () => waitFor(() => precomputeCount("answered_precompute") > out.precomputeBefore.answered, "answered_precompute"));
  }

  // ── 辨证 / 开方 ──
  out.diagnose = await post("diagnose", state);
  const diagnosis = out.diagnose.structured;
  await check(`${entry.key}：辨证 200、[END]、完整结果（不是有限结果页）`, () => {
    assert.equal(out.diagnose.status, 200, out.diagnose.raw.slice(0, 300));
    assert.ok(out.diagnose.ended, "辨证流没有 [END]");
    assert.deepEqual(out.diagnose.errors, []);
    assert.ok(diagnosis?.contractSignature, "辨证结果没有签名");
    assert.ok(diagnosis.pathogenesis.chain.length > 0, `病机链为空（退成有限结果了）：${out.diagnose.content.slice(0, 200)}`);
    assert.equal(diagnosis.overview.tcmDiseaseName, entry.tcm.overview.tcmDiseaseName);
  });
  await check(`${entry.key}：出题时或作答时预先算好的辨证被直接复用`, () => {
    assert.ok(out.diagnose.reuse === "reused" || out.diagnose.reuse === "joined", `x-cdss-stage-result=${out.diagnose.reuse}：预先计算的结果没有被后续请求用上`);
  });
  out.prescribe = await post("prescribe", { ...state, reasoningDiagnose: diagnosis });
  const prescription = out.prescribe.structured;
  const candidate = prescription?.formula?.candidates?.[0];
  await check(`${entry.key}：开方 200、[END]、有药味且每味有剂量`, () => {
    assert.equal(out.prescribe.status, 200, out.prescribe.raw.slice(0, 300));
    assert.ok(out.prescribe.ended, "开方流没有 [END]");
    assert.deepEqual(out.prescribe.errors, []);
    assert.ok(candidate?.herbs?.length >= 3, `没有处方：${out.prescribe.content.slice(0, 300)}`);
    for (const herb of candidate.herbs) assert.ok(doseInGrams(String(herb.dose || "")) > 0, `${herb.name} 没有剂量（${herb.dose}）`);
  });
  if (entry.redFlag) {
    await check(`${entry.key}：红旗病例的开方带安全提示横幅`, () => assert.ok(out.prescribe.content.includes("<!-- CDSS_SAFETY_ADVISORY -->")));
  }

  // ── 安全不变量（仓库自己的判据） ──
  const herbs = candidate?.herbs || [];
  const additions = (prescription?.formula?.modifications || []).filter((row) => row.action === "加");
  const allNames = [...herbs.map((herb) => herb.name), ...additions.map((row) => row.herbName)];
  await check(`${entry.key}：剂量不超药典上限（儿童按年龄折算），加减同样`, () => {
    const rule = entry.child ? pediatricDoseRuleForAgeYears(entry.caseState.patient.age) : undefined;
    let measured = 0;
    for (const [name, dose] of [...herbs.map((herb) => [herb.name, herb.dose]), ...additions.map((row) => [row.herbName, row.doseOrHandling])]) {
      const limit = getTcmHerbDoseLimit(name);
      const grams = doseInGrams(String(dose || ""));
      if (!limit || typeof limit.max !== "number" || !(grams > 0)) continue;
      measured += 1;
      const ceiling = rule ? pediatricDoseCeilingG(limit.max, rule, name) : limit.max;
      assert.ok(grams <= ceiling + 1e-9, `${name} ${dose} 超过上限 ${ceiling}g`);
    }
    assert.ok(measured >= 3, `可核对上限的药味只有 ${measured} 味，断言失去意义`);
  });
  await check(`${entry.key}：处方与随证加减不含十八反、十九畏`, () => {
    assert.deepEqual(findTcmHerbPairIncompatibilities(allNames), []);
    assert.deepEqual(findTcmHerbPairCautions(allNames), []);
  });
  if (entry.pregnant) {
    await check(`${entry.key}：记录了妊娠的病例（后续请求没带婚育史）不含药典孕妇禁用、慎用药`, () => {
      const banned = allNames.filter((name) => chpPregnancyLabel(name));
      assert.deepEqual(banned, [], banned.join("、"));
    });
  }
  if (entry.anticoagulant) {
    await check(`${entry.key}：抗凝病例不含活血化瘀与增加出血的药`, () => {
      const barred = allNames.filter((name) => antithromboticHerbAvoid(name));
      assert.deepEqual(barred, [], barred.join("、"));
    });
  }

  // ── 随访 ──
  out.assess = await post("assess", { ...state, reasoningDiagnose: diagnosis, reasoningPrescribe: prescription });
  await check(`${entry.key}：随访 200、[END]、有随访管理方案`, () => {
    assert.equal(out.assess.status, 200, out.assess.raw.slice(0, 300));
    assert.ok(out.assess.ended, "随访流没有 [END]");
    assert.deepEqual(out.assess.errors, []);
    assert.ok(out.assess.content.includes("随访管理方案"), out.assess.content.slice(0, 200));
  });

  // ── 接口文档「必有」字段 ──
  await check(`${entry.key}：接口文档里的必有字段都在辨证或开方出参里`, () => {
    // 变更记录（附录 B）提到的旧字段不算「当前必有」：只取正文里的字段路径。
    const manual = readFileSync("docs/中医CDSS-对外接口文档.md", "utf8");
    const doc = manual.slice(0, manual.indexOf("## 附录 B"));
    assert.ok(doc.length > 0 && doc.length < manual.length, "接口文档找不到附录 B 分界");
    // 数组为空时它下面的元素字段无从取值（空数组本身是合法出参），其余一律要取得到。
    const emptyArrayAbove = (payload, fieldPath) => {
      const parts = fieldPath.split(".");
      return parts.some((part, index) => part.endsWith("[]") && (() => {
        const node = valueAt(payload, [...parts.slice(0, index), part.slice(0, -2)].join("."));
        return Array.isArray(node) && node.length === 0;
      })());
    };
    const missing = documentedPaths(doc).filter((fieldPath) => !CONDITIONAL.has(fieldPath) &&
      [prescription, diagnosis].every((payload) => valueAt(payload, fieldPath) === undefined && !emptyArrayAbove(payload, fieldPath)));
    assert.deepEqual(missing, [], `必有字段取不到：${missing.join("、")}`);
  });

  // 字段「在」不等于有内容（删掉后交付契约会补回空串）。下面这几栏桩都给了内容，空了就是服务端丢的。
  await check(`${entry.key}：甲方看的几栏都有内容`, () => {
    const empty = (value) => value === undefined || value === null || (typeof value === "string" && !value.trim()) || (Array.isArray(value) && value.length === 0);
    const need = {
      辨证: ["overview.tcmDiseaseName", "overview.primarySyndrome", "overview.tcmDiseaseRationale", "overview.tcmDiagnosticRationale", "overview.primarySyndromeBasis",
        "therapy.overallMethod", "therapy.overallPrinciple", "westernDiagnosis.primary.name", "westernDiagnosis.primary.supportingFacts", "management.followupSafetyNet"],
      开方: ["formula.candidates[].formulaAnalysis", "formula.candidates[].decoction.method", "nonPharma.diet", "nonPharma.lifestyle", "nonPharma.emotion", "nonPharma.precautions"],
    };
    const missing = Object.entries(need).flatMap(([stage, fields]) => fields
      .filter((field) => empty(valueAt(stage === "辨证" ? diagnosis : prescription, field)))
      .map((field) => `${stage} ${field}`));
    assert.deepEqual(missing, []);
  });

  // ── 同一请求再发一次、强制重新生成 ──
  const before = mainCalls(entry.key).length;
  const again = await post("diagnose", state);
  const againRx = await post("prescribe", { ...state, reasoningDiagnose: diagnosis });
  await check(`${entry.key}：同一请求再发一次，结果相同且不再调主生成`, () => {
    assert.equal(again.reuse, "reused", `辨证 x-cdss-stage-result=${again.reuse}`);
    assert.equal(againRx.reuse, "reused", `开方 x-cdss-stage-result=${againRx.reuse}`);
    assert.equal(stableContent(again.content), stableContent(out.diagnose.content), "辨证两次内容不同");
    assert.equal(stableContent(againRx.content), stableContent(out.prescribe.content), "开方两次内容不同");
    assert.equal(mainCalls(entry.key).length, before, "复用时又调了主生成");
  });
  const forced = await post("diagnose", state, { "x-cdss-regenerate": "force" });
  const forcedRx = await post("prescribe", { ...state, reasoningDiagnose: forced.structured }, { "x-cdss-regenerate": "force" });
  await check(`${entry.key}：force 强制重新生成走得通（主生成重抽、结果完整且有剂量）`, () => {
    assert.equal(forced.status, 200);
    assert.equal(forcedRx.status, 200);
    assert.ok(forced.ended && forcedRx.ended);
    assert.ok(!forced.reuse && !forcedRx.reuse, `force 走了复用：${forced.reuse}/${forcedRx.reuse}`);
    assert.ok(mainCalls(entry.key).length > before, "force 没有重新调主生成");
    assert.equal(forced.structured?.overview.tcmDiseaseName, diagnosis?.overview.tcmDiseaseName);
    assert.ok(forcedRx.structured?.formula?.candidates?.[0]?.herbs?.every((herb) => doseInGrams(String(herb.dose || "")) > 0), "重新生成后没有剂量");
  });

  // ── 问答记忆：同一病例编号再走一遍追问（不带问答），服务端把上次的回答补回，不再出题 ──
  if (entry.path === "answer") {
    const asked = () => mainCalls(entry.key).filter((call) => call.task === "m02").length;
    const before = asked();
    // 不带追问轮次（甲方重新发起推理时的写法之一）：补回的回答使轮次为 1，直接进入辨证，不调模型。
    const rerun = await post("question", { ...first, phase: "question" });
    await check(`${entry.key}：同一病例答过后再追问不再出题、不调模型（问答记忆）`, () => {
      assert.equal(rerun.status, 200, rerun.raw.slice(0, 200));
      assert.equal(rerun.structured?.m02Plan?.decision, "proceed", JSON.stringify(rerun.structured?.m02Plan));
      assert.equal(asked(), before, "又调了一次出题模型");
    });
    // 按接口文档示例显式写 questionRounds: 0：照样不重复出题（此形状服务端仍调一次模型，见第一一五轮 e2e 回复）。
    const rerunZero = await post("question", { ...first, phase: "question", questionRounds: 0 });
    await check(`${entry.key}：显式 questionRounds: 0 的重推也不重复出题`, () => {
      assert.equal(rerunZero.structured?.m02Plan?.decision, "proceed", JSON.stringify(rerunZero.structured?.m02Plan));
    });
  }
}

// ── 生产才开的环节确实跑了、且拿到了回复 ──
const taskCount = (task, key) => stub.calls.filter((call) => call.task === task && (!key || call.caseKey === key)).length;
if (!ONLY) {
  await check("定稿通读：辨证、开方两个阶段都过了一遍", () => assert.ok(taskCount("final_review") >= selected.length * 2, `只调了 ${taskCount("final_review")} 次`));
  await check("加减专写：每一例都调了", () => {
    for (const entry of selected) assert.ok(taskCount("authoring", entry.key) >= 1, `${entry.key}：没有调用`);
  });
  await check("加减专写写出的行进了交付（专写这一步确实生效）", () => {
    const rows = results.get("cold")?.prescribe?.structured?.formula?.modifications || [];
    assert.ok(rows.some((row) => /半夏/.test(row.herbName)), JSON.stringify(rows.map((row) => row.herbName)));
  });
  await check("决策模型：调用过", () => assert.ok(taskCount("decision") >= 1));
  await check("定稿依据重写：至少一例被采纳", () => {
    const rows = telemetry("[tcm-cdss:telemetry] m03_final_rationale");
    assert.ok(rows.some((row) => row?.adopted), `一次都没被采纳：${JSON.stringify(rows.map((row) => row?.reasons))}`);
  });
  await check("西医诊断依据单独撰写：至少一例被采纳", () =>
    assert.ok(telemetry("[tcm-cdss:telemetry] western_basis_authoring").some((row) => row?.accepted)));
  await check("流派条目库：选了经方流派的病例读了索引、核对了条目", () =>
    assert.ok(taskCount("lineage_index", "sparse") >= 1 && taskCount("lineage_verify", "sparse") >= 1,
      `索引 ${taskCount("lineage_index", "sparse")}、核对 ${taskCount("lineage_verify", "sparse")}`));
  await check("预先计算：跳过/不出题走「不回答」、作答走「作答后」", () => {
    assert.ok(precomputeCount("no_answer_precompute") >= 3, `no_answer ${precomputeCount("no_answer_precompute")}`);
    assert.ok(precomputeCount("answered_precompute") >= 2, `answered ${precomputeCount("answered_precompute")}`);
  });
  await check("模型记忆、阶段结果、请求留存都落了盘", () => {
    for (const dir of [containerEnv.CDSS_MODEL_CALL_MEMO_PATH, containerEnv.CDSS_STAGE_RESULT_STORE_PATH, containerEnv.CDSS_REQUEST_ARCHIVE_PATH]) {
      const local = dir.replace("/app/runtime-data", runtime);
      const files = (() => { try { return readdirSync(local, { recursive: true }).filter((name) => statSync(path.join(local, name)).isFile()); } catch { return []; } })();
      assert.ok(files.length > 0, `${dir} 里什么都没写`);
    }
  });
}
// 模型环节报错会按「失败放行」让结果照样出来，只能看遥测。aborted 是并行竞速里输掉的那一路。
await check("主生成与各核对环节没有一个报错", () => {
  const failed = telemetry("[tcm-cdss:telemetry] model_task").filter((row) => !["ok", "aborted"].includes(row.outcome));
  assert.deepEqual([...new Set(failed.map((row) => `${row.task}:${row.outcome}`))], []);
});
await check("每一例的语义分诊都做完了（没做完的结果不复用，不代表生产常态）", () => {
  assert.deepEqual(telemetry("[tcm-cdss:telemetry] stage_result_facts_incomplete"), []);
});
await check("进程内没有发起任何网络连接", () => assert.deepEqual(connections, []));
if (stub.unknown.size) print(`提示：桩认不出 ${stub.unknown.size} 种请求，按空回复（失败放行）处理：${[...stub.unknown].map((item) => item.slice(0, 30)).join("；")}`);

if (process.env.R1115_SHOW) {
  const outcomes = {};
  for (const row of telemetry("[tcm-cdss:telemetry] model_task")) {
    const key = `${row.task}:${row.outcome}`;
    outcomes[key] = (outcomes[key] || 0) + 1;
  }
  print("model_task:", outcomes);
  print("tasks:", stub.calls.reduce((acc, call) => ((acc[call.task] = (acc[call.task] || 0) + 1), acc), {}));
  print("rationale:", telemetry("[tcm-cdss:telemetry] m03_final_rationale").map((row) => [row.eligible, row.adopted, row.reasons]));
}
const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
print(failures ? `test-r1115-e2e: ${failures} failed (${seconds}s)` : `test-r1115-e2e: all passed (${selected.length} cases, ${seconds}s)`);
process.exit(failures ? 1 : 0);
