// 第一一一轮（2026-12-17）：预先算好的开方用得上。正式机 12/16 晚—12/17 留存（67 条链）：跳过追问的病例开方 p50 9.7s，
// 13/48 重算；其中带味数偏好的诊所，重启后第一张方 5/5 没用上预先算的结果（记忆只在进程内，发版即清空）；
// 作答的病例「不回答」那份开方注定用不上，照样白算一遍。
//
//   1 味数偏好记忆落盘：重启后从盘上读回；没见过的诊所按各诊所当前取值里最多的那个猜；一家都没见过时不带。
//   2 作答后不再发「不回答」那份开方：同一租户、同一病例编号收到带作答的红旗筛查之后，预先计算的辨证算完不再接着开方；
//     其他病例、其他租户、作答早于这次预先计算开始的，照常开方。
//   3 同一病例改了主诉再推理：问过的题按「租户 + 病例编号」仍认得，追问照常出题但删掉这道；回答仍按主诉分开记
//    （正式机 12/16 晚—12/17 再推理 13 次里 2 次原样再问，两次都是主诉改过）。

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, {
  alias: {
    "@": `${process.cwd()}/src`,
    "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js`,
  },
});

let cases = 0;
const check = async (name, run) => {
  cases += 1;
  try {
    await run();
  } catch (error) {
    console.error(`✗ ${name}\n  ${error instanceof Error ? error.stack || error.message : String(error)}`);
    process.exitCode = 1;
  }
};
const quiet = async (run) => {
  const saved = [console.warn, console.info];
  console.warn = console.info = () => {};
  try { return await run(); } finally { [console.warn, console.info] = saved; }
};

const continuity = await jiti.import("../src/lib/case-input-continuity.server.ts");
const types = await jiti.import("../src/lib/diagnosis-types.ts");
const pre = await jiti.import("../src/lib/no-answer-precompute.server.ts");

const raw = (extra = {}) => ({
  id: "2117000000000000001",
  patient: { sex: "女", age: 32 },
  chiefComplaint: "月经量少3月",
  symptoms: { 现病史: "患者3月前无明显诱因出现月经量少，色淡，伴乏力。" },
  ...extra,
});

const storeDir = mkdtempSync(join(tmpdir(), "r1111-store-"));
const withStore = async (run) => {
  const saved = process.env.CDSS_STAGE_RESULT_STORE_PATH;
  process.env.CDSS_STAGE_RESULT_STORE_PATH = storeDir;
  try { return await run(); } finally {
    if (saved === undefined) delete process.env.CDSS_STAGE_RESULT_STORE_PATH; else process.env.CDSS_STAGE_RESULT_STORE_PATH = saved;
  }
};

await check("1.1 味数偏好记忆写盘后，进程内记忆清空（相当于重启）照样能读回；文件只有诊所号与取值、权限 0600", () => withStore(() => quiet(() => {
  rmSync(join(storeDir, "precompute-hints"), { recursive: true, force: true });
  continuity.resetCaseInputContinuityForTests();
  continuity.continueCaseInput(raw({ herbCountPreference: "between_10_15" }), "90011383", { route: "prescribe" });
  continuity.continueCaseInput(raw({ id: "x2" }), "90000239", { route: "prescribe" });
  continuity.saveHerbCountMemoryNow();
  const path = join(storeDir, "precompute-hints", "herb-count-by-tenant.json");
  const stored = JSON.parse(readFileSync(path, "utf8"));
  assert.deepEqual(stored, { tenants: { "90011383": "between_10_15", "90000239": null } });
  assert.equal(statSync(path).mode & 0o777, 0o600);
  continuity.resetCaseInputContinuityForTests();
  assert.equal(continuity.predictedHerbCountPreference("90011383"), "between_10_15", "重启后读回");
  assert.equal(continuity.predictedHerbCountPreference("90000239"), undefined, "从不带偏好的诊所照旧不带");
})));

await check("1.2 没见过的诊所按各诊所当前取值里最多的那个猜；不带偏好的诊所多时猜不带；一家都没见过时不带", () => quiet(() => {
  const saved = process.env.CDSS_STAGE_RESULT_STORE_PATH;
  delete process.env.CDSS_STAGE_RESULT_STORE_PATH;
  try {
    continuity.resetCaseInputContinuityForTests();
    assert.equal(continuity.predictedHerbCountPreference("new"), undefined);
    continuity.continueCaseInput(raw({ herbCountPreference: "between_10_15" }), "a", { route: "prescribe" });
    continuity.continueCaseInput(raw({ herbCountPreference: "between_10_15" }), "b", { route: "prescribe" });
    continuity.continueCaseInput(raw(), "c", { route: "prescribe" });
    assert.equal(continuity.predictedHerbCountPreference("new"), "between_10_15");
    continuity.continueCaseInput(raw(), "d", { route: "prescribe" });
    continuity.continueCaseInput(raw(), "e", { route: "prescribe" });
    assert.equal(continuity.predictedHerbCountPreference("new"), undefined, "不带的诊所占多数");
    assert.equal(continuity.predictedHerbCountPreference("a"), "between_10_15", "见过的诊所只看它自己");
  } finally {
    if (saved !== undefined) process.env.CDSS_STAGE_RESULT_STORE_PATH = saved;
  }
}));

await check("1.3 没设阶段结果目录时不落盘（行为与此前相同）", () => quiet(() => {
  const saved = process.env.CDSS_STAGE_RESULT_STORE_PATH;
  delete process.env.CDSS_STAGE_RESULT_STORE_PATH;
  try {
    continuity.resetCaseInputContinuityForTests();
    continuity.continueCaseInput(raw({ herbCountPreference: "within_10" }), "z", { route: "prescribe" });
    continuity.saveHerbCountMemoryNow();
    continuity.resetCaseInputContinuityForTests();
    assert.equal(continuity.predictedHerbCountPreference("z"), undefined);
  } finally {
    if (saved !== undefined) process.env.CDSS_STAGE_RESULT_STORE_PATH = saved;
  }
}));

const withPrecomputeEnv = async (run, { diagnoseDelayMs = 0 } = {}) => {
  const env = { CDSS_STAGE_RESULT_REUSE: "true", CDSS_M02_PRECOMPUTE_NO_ANSWER: "true", CDSS_PIPELINE: "v1",
    REASONING_CONTRACT_SIGNING_KEY: "test-signing-key-for-precompute-0123456789" };
  const saved = Object.keys(env).map((key) => [key, process.env[key]]);
  const previousFetch = globalThis.fetch;
  const bodies = [];
  try {
    Object.assign(process.env, env);
    globalThis.fetch = async (url, init) => {
      const route = new URL(url).pathname.split("/").at(-1);
      bodies.push({ route, body: JSON.parse(init.body).caseState });
      if (route === "diagnose" && diagnoseDelayMs) await new Promise((resolve) => setTimeout(resolve, diagnoseDelayMs));
      return new Response(JSON.stringify({ content: '<!-- DIAGNOSIS_JSON_START -->{"stage":"diagnose"}<!-- DIAGNOSIS_JSON_END -->' }) + "\n");
    };
    await run(bodies);
  } finally {
    globalThis.fetch = previousFetch;
    for (const [key, value] of saved) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
};
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const api = (route, tenant) => new Request(`http://localhost/api/diagnosis/${route}`, { method: "POST", headers: { "x-cdss-api-token": "t", "x-cdss-customer-id": tenant } });
const question = (tenant, id) => types.normalizeCaseStateInput({ ...raw({ id }), customerId: tenant, questionRounds: 0, conversation: [] });
const answered = (tenant, id) => types.normalizeCaseStateInput({ ...raw({ id }), customerId: tenant,
  conversation: [{ role: "assistant", content: "经色如何？" }, { role: "user", content: "经色淡红" }] });
const routes = (bodies, id) => bodies.filter((item) => item.body.id === id).map((item) => item.route);

await check("2.1 「不回答」那份辨证在算时同一病例收到作答的红旗筛查：辨证算完不再发开方", () => withPrecomputeEnv(async (bodies) => quiet(async () => {
  pre.resetNoAnswerPrecomputeForTests();
  continuity.resetCaseInputContinuityForTests();
  pre.precomputeNoAnswerPath(api("question", "90011383"), question("90011383", "c1"));
  await wait(20);
  pre.precomputeAnsweredPath(api("red-flags", "90011383"), answered("90011383", "c1"));
  await wait(250);
  const noAnswer = bodies.filter((item) => item.body.id === "c1" && (item.body.conversation || []).length === 0).map((item) => item.route);
  assert.deepEqual(noAnswer, ["diagnose"], "不回答那份只算了辨证");
  const withAnswer = bodies.filter((item) => item.body.id === "c1" && (item.body.conversation || []).length > 0).map((item) => item.route);
  assert.deepEqual(withAnswer, ["diagnose", "prescribe"], "作答那份照常算两步");
}), { diagnoseDelayMs: 80 }));

await check("2.2 对照：别的病例、别的租户作答，不影响这一例的开方；作答早于这次预先计算开始的也不影响", () => withPrecomputeEnv(async (bodies) => quiet(async () => {
  pre.resetNoAnswerPrecomputeForTests();
  continuity.resetCaseInputContinuityForTests();
  pre.precomputeNoAnswerPath(api("question", "90011383"), question("90011383", "c2"));
  await wait(20);
  pre.precomputeAnsweredPath(api("red-flags", "90011383"), answered("90011383", "other-case"));
  pre.precomputeAnsweredPath(api("red-flags", "90000239"), answered("90000239", "c2"));
  await wait(250);
  assert.deepEqual(routes(bodies.filter((item) => (item.body.conversation || []).length === 0), "c2"), ["diagnose", "prescribe"]);

  bodies.length = 0;
  pre.resetNoAnswerPrecomputeForTests();
  pre.precomputeAnsweredPath(api("red-flags", "90011383"), answered("90011383", "c3"));
  await wait(250);
  bodies.length = 0;
  pre.precomputeNoAnswerPath(api("question", "90011383"), question("90011383", "c3"));
  await wait(250);
  assert.deepEqual(routes(bodies, "c3"), ["diagnose", "prescribe"], "作答在本次预先计算开始之前");
}), { diagnoseDelayMs: 80 }));

await check("2.3 跳过（不是作答）不算作答：跳过语之后不触发停算", () => withPrecomputeEnv(async (bodies) => quiet(async () => {
  pre.resetNoAnswerPrecomputeForTests();
  pre.precomputeNoAnswerPath(api("question", "90011383"), question("90011383", "c4"));
  await wait(20);
  const skipped = types.normalizeCaseStateInput({ ...raw({ id: "c4" }), customerId: "90011383",
    conversation: [{ role: "user", content: "本次未能确认，请继续现场评估" }] });
  pre.precomputeAnsweredPath(api("red-flags", "90011383"), skipped);
  await wait(250);
  assert.deepEqual(routes(bodies, "c4"), ["diagnose", "prescribe"]);
}), { diagnoseDelayMs: 80 }));

// ---- 3 同一病例改了主诉再推理：问过的题不再原样再问 ----
const memory = await jiti.import("../src/lib/case-followup-memory.server.ts");
const QUESTION = "发热时是有汗还是无汗？";
const fever = () => ({ id: "r1111-synthetic-0001", patient: { sex: "男", age: 20 }, chiefComplaint: "发热3天",
  symptoms: { 现病史: "患者3天前受凉后发热，恶风，头痛。" } });
const withMemory = async (run) => {
  const saved = process.env.CDSS_FOLLOWUP_MEMORY;
  process.env.CDSS_FOLLOWUP_MEMORY = "true";
  try { return await run(); } finally { if (saved === undefined) delete process.env.CDSS_FOLLOWUP_MEMORY; else process.env.CDSS_FOLLOWUP_MEMORY = saved; }
};
const t0 = Date.parse("2026-12-17T02:00:00Z");
const ask = (raw, opts = {}) => quiet(() => memory.continueFollowupMemory(raw, opts.tenant || "90011383", { route: opts.route || "question", now: opts.now ?? t0 }));

await check("3.1 主诉改过再推理：上次问过（跳过没答）的题，按病例号仍认得，追问照常出题但删掉这道（recordUnchanged=false）", () => withMemory(async () => {
  memory.resetFollowupMemoryForTests();
  const first = await ask(fever());
  await memory.rememberIssuedFollowupQuestions(first.ref, [QUESTION], t0 + 1_000);
  const edited = { ...fever(), chiefComplaint: "发热伴咽痛3天", symptoms: { 现病史: "患者3天前受凉后发热，恶风，头痛，咽痛。" } };
  const again = await ask(edited, { now: t0 + 120_000 });
  assert.deepEqual(again.priorQuestions, { stems: [memory.followupStem(QUESTION)], recordUnchanged: false });
  const sameChief = await ask(fever(), { now: t0 + 120_000 });
  assert.deepEqual(sameChief.priorQuestions, { stems: [memory.followupStem(QUESTION)], recordUnchanged: true }, "主诉未改仍按原口径");
}));

await check("3.2 对照：主诉改过时上次的回答不补回；别的病例号、别的租户认不得；只给追问接口", () => withMemory(async () => {
  memory.resetFollowupMemoryForTests();
  const answered = { ...fever(), conversation: [{ role: "assistant", content: QUESTION }, { role: "user", content: "有汗出" }] };
  const first = await ask(answered, { route: "diagnose" });
  await memory.rememberIssuedFollowupQuestions(first.ref, [QUESTION], t0 + 1_000);
  const edited = { ...fever(), chiefComplaint: "咽痛3天" };
  const again = await ask(edited, { now: t0 + 120_000 });
  assert.equal(again.mergedAnswers, 0, "回答仍按主诉分开记");
  assert.ok(again.priorQuestions, "问过的题按病例号认得");
  assert.equal((await ask({ ...edited, id: "another" }, { now: t0 + 120_000 })).priorQuestions, undefined);
  assert.equal((await ask(edited, { now: t0 + 120_000, tenant: "90000239" })).priorQuestions, undefined);
  assert.equal((await ask(edited, { now: t0 + 120_000, route: "diagnose" })).priorQuestions, undefined);
}));

rmSync(storeDir, { recursive: true, force: true });
if (!process.exitCode) console.log(`r1111-main: ${cases} checks passed`);
