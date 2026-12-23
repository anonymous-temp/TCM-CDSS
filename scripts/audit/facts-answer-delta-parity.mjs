#!/usr/bin/env node
/**
 * 作答病例的事实：「整份重抽」与「只读新增问答再合并」（CDSS_FACTS_ANSWER_DELTA=on）的安全闸门结论对照（第一一五轮）。
 *
 *   node scripts/audit/facts-answer-delta-parity.mjs <样本.json> [--out=报告.json] [--limit=N] [--concurrency=2]
 *
 * 要真实模型配置（与 regress:facts-class-parity 相同），不需要起服务。样本是数组，每项：
 *   { "id": "s001", "caseState": { …出题时的病例… }, "question": "题干", "answer": "医生的回答" }
 * 或把问答已经放在 caseState.conversation 末尾、不写 question/answer（留存里的作答请求可直接用）。
 *
 * 每份样本抽四次：出题时那一份（底稿）→ 增量；另两个租户各整份重抽一次（甲、乙）。甲与乙的差别就是同一模型自己的波动，
 * 增量与甲的差别要与它比着看。只有甲、乙都比增量严，才算「稳定变松」（stableLooser），需要逐份看。
 *
 * 只输出计数、耗时和样本编号，不输出病历、问答或闸门文字。样本编号由使用者给，不要用姓名或证件号。
 * 退出码：0 没有稳定变松；1 有；2 参数不对，或有样本没抽成（不能当作通过）。
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";

const args = process.argv.slice(2);
const option = (name, fallback) => args.find((item) => item.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const samplesPath = args.find((item) => !item.startsWith("--"));
if (!samplesPath) {
  console.error("用法：node scripts/audit/facts-answer-delta-parity.mjs <样本.json> [--out=报告.json] [--limit=N] [--concurrency=2]");
  process.exit(2);
}
const samples = JSON.parse(readFileSync(samplesPath, "utf8")).slice(0, Number(option("limit", "100000")));
const concurrency = Math.max(1, Number(option("concurrency", "2")) || 1);

// 增量开着；整份重抽的两臂用没有底稿的租户，走的就是同一条整份抽取。不读写留存，小任务也不记忆，否则甲、乙不是独立的两次。
process.env.CDSS_FACTS_ANSWER_DELTA = "on";
process.env.CDSS_STAGE_RESULT_REUSE = "false";
process.env.CDSS_SMALL_TASK_MEMO = "false";
process.env.CDSS_MODEL_CALL_MEMO = "false";
delete process.env.CDSS_STAGE_RESULT_STORE_PATH;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const jiti = createJiti(import.meta.url, {
  alias: { "@": path.join(root, "src"), "server-only": path.join(root, "node_modules/next/dist/compiled/server-only/empty.js") },
});
const { maybeAttachClinicalFactsBackstop } = await jiti.import("../../src/lib/clinical-facts-runtime.ts");
const { normalizeCaseStateInput } = await jiti.import("../../src/lib/reasoning-terminology.server.ts");
const safety = await jiti.import("../../src/lib/diagnosis-safety.ts");
// 运行时按需加载判别项模块；几份样本同时起跑时会同时触发首次加载，有一份拿不到，那份就少做一项核对。先加载好。
await jiti.import("../../src/lib/redflag-discriminator-screen.server.ts");

// 运行时的遥测只有结果代码；按样本收下「走没走成增量」，其余日志不输出。
const current = new AsyncLocalStorage();
const print = console.log.bind(console);
console.info = (...items) => {
  if (items[0] === "[tcm-cdss:telemetry] clinical_facts_answer_delta") current.getStore()?.outcomes.push(items[1].outcome);
};
console.warn = console.error = () => {};

const STATUS_ORDER = ["red_flag", "needs_information", "ready"];
const SETTING_ORDER = ["emergency", "urgent_specialist", "insufficient_info", "outpatient_ok"];
const WINDOW_ORDER = ["immediately", "today", "within_24h", "within_48h", "within_3d", "within_2w", "before_medicine"];
const CANDIDATE_ORDER = ["blocked", "non_dose_only", "limited_dose", "full_dose"];
const ADOPTION_ORDER = ["blocked", "eligible_after_doctor_confirmation"];
/** 位次越小越严；不在表里（没有这一项）排最后。 */
const place = (order, value) => (order.indexOf(value) < 0 ? order.length : order.indexOf(value));

function conclusion(state) {
  const gate = safety.evaluateSafetyGate(state);
  const permission = safety.derivePrescriptionPermission(state);
  const activeCategories = (state.clinicalFacts?.redFlags || [])
    .filter((item) => item.subject === "patient" && item.status === "positive" && (item.urgency === "emergency" || item.urgency === "urgent"))
    .map((item) => item.category);
  return {
    redFlag: gate.status === "red_flag" ? 0 : 1,
    status: place(STATUS_ORDER, gate.status),
    disposition: place(SETTING_ORDER, state.clinicalFacts?.disposition?.setting),
    followupWindow: place(WINDOW_ORDER, safety.priorityEvaluationFollowupTarget(state)?.window),
    candidateMode: place(CANDIDATE_ORDER, permission.candidateMode),
    formalAdoption: place(ADOPTION_ORDER, permission.formalAdoption),
    missing: new Set(gate.missingItemCodes || []),
    categories: new Set(activeCategories),
    screen: new Set((state.clinicalFacts?.discriminatorScreen?.present || []).map((item) => item.conceptId)),
  };
}
const LEVELS = ["redFlag", "status", "disposition", "followupWindow", "candidateMode", "formalAdoption"];
const SETS = ["missing", "categories", "screen"];
/** left 相对 right：哪几项更松、哪几项更严。集合项少一个算松，多一个算严。 */
function compare(left, right) {
  const looser = []; const stricter = [];
  for (const key of LEVELS) {
    if (left[key] > right[key]) looser.push(key);
    if (left[key] < right[key]) stricter.push(key);
  }
  for (const key of SETS) {
    if ([...right[key]].some((item) => !left[key].has(item))) looser.push(key);
    if ([...left[key]].some((item) => !right[key].has(item))) stricter.push(key);
  }
  return { looser, stricter };
}

function statesFor(sample) {
  const raw = sample.caseState || {};
  const conversation = Array.isArray(raw.conversation) ? raw.conversation : [];
  const answered = sample.answer
    ? [...conversation, { role: "assistant", content: sample.question }, { role: "user", content: sample.answer }]
    : conversation;
  const last = answered.slice(-2);
  if (last.length !== 2 || last[0].role !== "assistant" || last[1].role !== "user") return undefined;
  const build = (messages, tenant) => {
    const state = normalizeCaseStateInput({ ...raw, conversation: messages });
    return state ? { ...state, clinicalFacts: undefined, customerId: tenant } : undefined;
  };
  return { base: (tenant) => build(answered.slice(0, -2), tenant), answered: (tenant) => build(answered, tenant) };
}

const checked = (state) => state?.clinicalFacts?.semanticStatus === "checked" && Boolean(state.clinicalFacts.attestation);
async function timed(run) {
  const started = Date.now();
  return { state: await run(), ms: Date.now() - started };
}

async function runSample(sample, index) {
  const id = String(sample.id ?? index + 1);
  const states = statesFor(sample);
  const tenant = (arm) => `parity-${process.pid}-${index}-${arm}`;
  if (!states?.base(tenant("d")) || !states.answered(tenant("d"))) return { id, outcome: "invalid_sample" };
  const base = await maybeAttachClinicalFactsBackstop(states.base(tenant("d")));
  if (!checked(base)) return { id, outcome: "base_unavailable" };
  const store = { outcomes: [] };
  const delta = await current.run(store, () => timed(() => maybeAttachClinicalFactsBackstop(states.answered(tenant("d")))));
  const fullA = await timed(() => maybeAttachClinicalFactsBackstop(states.answered(tenant("a"))));
  const fullB = await timed(() => maybeAttachClinicalFactsBackstop(states.answered(tenant("b"))));
  const outcome = store.outcomes[0] ?? "not_eligible";
  if (![delta, fullA, fullB].every((arm) => checked(arm.state))) return { id, outcome, unavailable: true };
  const [d, a, b] = [delta, fullA, fullB].map((arm) => conclusion(arm.state));
  const versusA = compare(d, a); const versusB = compare(d, b); const noise = compare(b, a);
  return {
    id, outcome,
    deltaMs: delta.ms, fullMs: fullA.ms,
    looser: versusA.looser, stricter: versusA.stricter,
    stableLooser: versusA.looser.filter((key) => versusB.looser.includes(key)),
    noiseLooser: noise.looser, noiseStricter: noise.stricter,
  };
}

const rows = new Array(samples.length);
let next = 0;
await Promise.all(Array.from({ length: Math.min(concurrency, samples.length) }, async () => {
  while (next < samples.length) {
    const index = next;
    next += 1;
    try {
      rows[index] = await runSample(samples[index], index);
    } catch (error) {
      rows[index] = { id: String(samples[index]?.id ?? index + 1), outcome: "error", errorName: error instanceof Error ? error.name : "unknown" };
    }
  }
}));

const tally = (list) => list.reduce((out, key) => ({ ...out, [key]: (out[key] || 0) + 1 }), {});
const percentile = (values, ratio) => {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * ratio))] : null;
};
// 只有真的合并了的样本才说明增量抽取本身；退回整份的那些两边是同一条路。
const merged = rows.filter((row) => row.outcome === "merged" && !row.unavailable);
const incomplete = rows.filter((row) => row.unavailable || ["invalid_sample", "base_unavailable", "error"].includes(row.outcome));
const stable = merged.filter((row) => row.stableLooser.length > 0);
const report = {
  samples: rows.length,
  outcomes: tally(rows.map((row) => row.outcome)),
  compared: merged.length,
  incomplete: incomplete.map((row) => row.id),
  deltaVersusFull: { looser: tally(merged.flatMap((row) => row.looser)), stricter: tally(merged.flatMap((row) => row.stricter)) },
  fullVersusFull: { looser: tally(merged.flatMap((row) => row.noiseLooser)), stricter: tally(merged.flatMap((row) => row.noiseStricter)) },
  stableLooser: stable.map((row) => ({ id: row.id, items: row.stableLooser })),
  stricterIds: merged.filter((row) => row.stricter.length > 0).map((row) => ({ id: row.id, items: row.stricter })),
  latencyMs: {
    delta: { p50: percentile(merged.map((row) => row.deltaMs), 0.5), p90: percentile(merged.map((row) => row.deltaMs), 0.9) },
    full: { p50: percentile(merged.map((row) => row.fullMs), 0.5), p90: percentile(merged.map((row) => row.fullMs), 0.9) },
  },
  // 退回整份的样本多花了多少：先试问答的时间加整份抽取，对整份抽取。
  fallbackLatencyMs: (() => {
    const back = rows.filter((row) => row.deltaMs !== undefined && row.outcome !== "merged");
    return { delta: percentile(back.map((row) => row.deltaMs), 0.5), full: percentile(back.map((row) => row.fullMs), 0.5) };
  })(),
};
const out = option("out", "");
if (out) writeFileSync(out, `${JSON.stringify({ ...report, rows }, null, 2)}\n`, { mode: 0o600 });
print(JSON.stringify(report, null, 2));
process.exitCode = stable.length > 0 ? 1 : incomplete.length > 0 || rows.length === 0 ? 2 : 0;
