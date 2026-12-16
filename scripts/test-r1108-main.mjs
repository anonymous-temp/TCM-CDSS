// 第一〇八轮（2026-12-16）：甲方《线上问题反馈》第 2 条「多次推理，补充追问相同」与两处安全缺口。
//
//   1 同一病例的追问问答记忆（case-followup-memory.server.ts）：再推理时补回上次的回答、病历没改时与第一次逐字同指纹、
//     改过时补回的题干带「以病历为准」说明；新回答覆盖旧的；主诉、租户不同不补；服务端预先计算不补不记；开关；落盘；过期。
//   2 追问接口：问过（答过或跳过）而病历没改 → 直接 proceed、不调模型；病历改过 → 照常出题但删掉问过的题。
//   3 登记年龄为 0 岁（age-zero-plausibility.ts）：有成人证据不按新生儿折算并提示；有婴儿写法照旧；都没有照旧折算并提示。
//   4 表证证名寒热与推荐方解表寒温相反不锁（formulaThermallyOpposesSyndrome）：风热犯表证＋桂枝汤；教材 3,264 对代表方零误判。
// 每条断言的反证记在 ~/runlogs/cdss-r108-20261216/cp/。

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJiti } from "jiti";

const customer = { clientId: "r1108-client", customerId: "r1108-clinic-a" };
const settings = {
  NODE_ENV: "test", CDSS_REQUIRE_API_AUTH: "true", CDSS_API_TOKEN: "synthetic-r1108-access-token",
  CDSS_API_CLIENT_ID: customer.clientId, CDSS_API_CUSTOMER_IDS: `${customer.customerId},r1108-clinic-b`,
  CDSS_DEFAULT_CUSTOMER_ID: customer.customerId, CDSS_CUSTOMER_ID: customer.customerId,
  CDSS_CUSTOMER_JIT_ENABLED: "false", CDSS_FOLLOWUP_MEMORY: "true", CDSS_M02_PROCEED_WHEN_SETTLED: "true",
  CASE_SNAPSHOT_ENCRYPTION_KEY: "synthetic-r1108-snapshot-key-0123456789",
  REASONING_CONTRACT_SIGNING_KEY: "synthetic-r1108-reasoning-key-at-least-32-characters",
};
Object.assign(process.env, settings);
delete process.env.CDSS_STAGE_RESULT_STORE_PATH;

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

const memory = await jiti.import("../src/lib/case-followup-memory.server.ts");
const types = await jiti.import("../src/lib/diagnosis-types.ts");
const coalesce = await jiti.import("../src/lib/stage-result-coalescing.server.ts");
const contract = await jiti.import("../src/lib/m02-question-contract.ts");
const request = await jiti.import("../src/lib/diagnosis-request.ts");
const safety = await jiti.import("../src/lib/diagnosis-safety.ts");
const provenance = await jiti.import("../src/lib/tcm-formula-provenance.ts");
const ageZero = await jiti.import("../src/lib/age-zero-plausibility.ts");

const t0 = Date.parse("2026-12-16T02:00:00Z");
const tenant = customer.customerId;
const QUESTION = "发热时是有汗还是无汗？";
const base = () => ({
  id: "r1108-synthetic-0001",
  phase: "question",
  patient: { sex: "男", age: 20 },
  chiefComplaint: "发热3天",
  symptoms: { 现病史: "患者3天前受凉后发热，恶风，头痛。", 既往史: "体健" },
});
const answered = (raw, question = QUESTION, answer = "有汗出") => ({
  ...raw, conversation: [{ role: "assistant", content: question }, { role: "user", content: answer }],
});
const skipped = (raw) => ({ ...raw, conversation: [{ role: "user", content: "本次未能确认，请继续现场评估" }] });
const run = (raw, route, opts = {}) => quiet(() => memory.continueFollowupMemory(raw, opts.tenant || tenant, { route, now: opts.now ?? t0, internal: opts.internal }));
const conversationOf = (result, raw) => types.normalizeCaseStateInput(result.patched || raw).conversation;

// ---- 1 记忆 ----
await check("1.1 上一次推理答过的题，再推理时按原样补回（病历未改，不加说明）", async () => {
  memory.resetFollowupMemoryForTests();
  await run(answered(base()), "red-flags");
  const rerun = base();
  const result = await run(rerun, "diagnose", { now: t0 + 180_000 });
  assert.equal(result.mergedAnswers, 1);
  assert.deepEqual(conversationOf(result, rerun), [{ role: "assistant", content: QUESTION }, { role: "user", content: "有汗出" }]);
});

await check("1.2 病历未改时，再推理的辨证请求与第一次作答后的辨证请求同一指纹（直接复用第一次的结果）", async () => {
  memory.resetFollowupMemoryForTests();
  const first = answered(base());
  await run(first, "red-flags");
  const firstState = types.normalizeCaseStateInput(first);
  const rerun = base();
  const result = await run(rerun, "diagnose", { now: t0 + 600_000 });
  const rerunState = types.normalizeCaseStateInput(result.patched);
  assert.equal(coalesce.stageRequestFingerprint("diagnose", customer, rerunState), coalesce.stageRequestFingerprint("diagnose", customer, firstState));
});

await check("1.3 病历改过（现病史补写），补回的回答带「以病历为准」说明，且不补进舌脉栏", async () => {
  memory.resetFollowupMemoryForTests();
  await run(answered(base()), "red-flags");
  const edited = { ...base(), symptoms: { 现病史: "患者3天前受凉后发热，恶风，头痛，自服退热药后汗出热退，旋即复热。", 既往史: "体健" } };
  const result = await run(edited, "diagnose", { now: t0 + 600_000 });
  const conversation = conversationOf(result, edited);
  assert.equal(conversation[0].content, QUESTION);
  assert.equal(conversation[1].content, `有汗出${memory.FOLLOWUP_MEMORY_RECORD_CHANGED_NOTE}`);
  memory.resetFollowupMemoryForTests();
  await run(answered(base(), "舌象更接近下列哪一种？", "舌红少津"), "red-flags");
  const edited2 = { ...edited, id: base().id };
  const tongue = await run(edited2, "diagnose", { now: t0 + 600_000 });
  assert.equal(types.normalizeCaseStateInput(tongue.patched).tongue, undefined, "带说明的旧回答不补进舌象栏");
});

await check("1.4 作答里的舌脉补进舌脉栏也不算病历改过（指纹按去掉对话后的病历算）", async () => {
  memory.resetFollowupMemoryForTests();
  const tongueQ = "舌象更接近下列哪一种？";
  const first = answered(base(), tongueQ, "舌红少津");
  assert.equal(types.normalizeCaseStateInput(first).tongue, "舌红少津", "前提：作答里的舌象会补进舌象栏");
  await run(first, "red-flags");
  const result = await run(base(), "diagnose", { now: t0 + 60_000 });
  assert.equal(conversationOf(result, base())[0].content, tongueQ);
});

await check("1.5 同一题的新回答覆盖旧回答；本次已带同一题的回答时不重复补", async () => {
  memory.resetFollowupMemoryForTests();
  await run(answered(base()), "red-flags");
  const second = answered(base(), QUESTION, "无汗");
  const now = await run(second, "red-flags", { now: t0 + 60_000 });
  assert.equal(now.mergedAnswers, 0);
  const later = await run(base(), "diagnose", { now: t0 + 120_000 });
  assert.deepEqual(conversationOf(later, base()).map((item) => item.content), [QUESTION, "无汗"]);
});

await check("1.6 主诉不同、租户不同、服务端预先计算、开关关闭、超过 12 小时：都不补", async () => {
  memory.resetFollowupMemoryForTests();
  await run(answered(base()), "red-flags");
  assert.equal((await run({ ...base(), chiefComplaint: "咳嗽2天" }, "diagnose")).mergedAnswers, 0, "主诉变了");
  assert.equal((await run(base(), "diagnose", { tenant: "r1108-clinic-b" })).mergedAnswers, 0, "租户不同");
  assert.equal((await run(base(), "diagnose", { internal: true })).mergedAnswers, 0, "预先计算");
  assert.equal((await run(base(), "diagnose", { now: t0 + 13 * 3_600_000 })).mergedAnswers, 0, "过期");
  process.env.CDSS_FOLLOWUP_MEMORY = "false";
  try {
    assert.equal((await run(base(), "diagnose")).mergedAnswers, 0, "开关关闭");
  } finally {
    process.env.CDSS_FOLLOWUP_MEMORY = "true";
  }
});

await check("1.7 服务端预先计算的请求不记回答", async () => {
  memory.resetFollowupMemoryForTests();
  await run(answered(base()), "diagnose", { internal: true });
  assert.equal((await run(base(), "diagnose")).mergedAnswers, 0);
});

await check("1.8 缺省跟随结果复用：非生产（复用关）不记不补", async () => {
  memory.resetFollowupMemoryForTests();
  delete process.env.CDSS_FOLLOWUP_MEMORY;
  try {
    assert.equal(memory.followupMemoryEnabled(), coalesce.stageResultReuseEnabled());
    assert.equal(memory.followupMemoryEnabled(), false);
  } finally {
    process.env.CDSS_FOLLOWUP_MEMORY = "true";
  }
});

await check("1.9 跳过（单条 user 跳过句）不记作回答；补回的回答排在跳过句之前，归一后跳过句照旧剔除", async () => {
  memory.resetFollowupMemoryForTests();
  await run(answered(base()), "red-flags");
  await run(skipped(base()), "red-flags", { now: t0 + 60_000 });
  const raw = skipped(base());
  const result = await run(raw, "diagnose", { now: t0 + 120_000 });
  assert.deepEqual(conversationOf(result, raw).map((item) => item.content), [QUESTION, "有汗出"]);
});

await check("1.10 加密落盘：进程内记忆清空后从磁盘读回", async () => {
  const dir = mkdtempSync(join(tmpdir(), "r1108-memory-"));
  process.env.CDSS_STAGE_RESULT_STORE_PATH = dir;
  try {
    memory.resetFollowupMemoryForTests();
    await run(answered(base()), "red-flags");
    await new Promise((resolve) => setTimeout(resolve, 200));
    memory.resetFollowupMemoryForTests();
    const result = await run(base(), "diagnose", { now: t0 + 60_000 });
    assert.equal(result.mergedAnswers, 1);
    const listing = readFileSync(join(dir, "followup-memory", result.ref.key.slice(0, 2), `${result.ref.key}.bin`));
    assert.ok(!listing.toString("utf8").includes("有汗出"), "磁盘上是密文");
  } finally {
    delete process.env.CDSS_STAGE_RESULT_STORE_PATH;
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- 2 追问接口 ----
await check("2.1 发出的题记下；同一病例、病历未改再来追问：priorQuestions 带这道题、recordUnchanged=true；病历改过为 false", async () => {
  memory.resetFollowupMemoryForTests();
  const first = await run(base(), "question");
  assert.equal(first.priorQuestions, undefined);
  await memory.rememberIssuedFollowupQuestions(first.ref, [QUESTION], t0 + 1_000);
  const again = await run(base(), "question", { now: t0 + 120_000 });
  assert.deepEqual(again.priorQuestions, { stems: [memory.followupStem(QUESTION)], recordUnchanged: true });
  const edited = await run({ ...base(), symptoms: { 现病史: "患者3天前受凉后发热，恶风，头痛，今晨咽痛。", 既往史: "体健" } }, "question", { now: t0 + 120_000 });
  assert.equal(edited.priorQuestions.recordUnchanged, false);
  assert.equal((await run(base(), "diagnose", { now: t0 + 120_000 })).priorQuestions, undefined, "只给追问接口");
});

await check("2.2 病历改过照常出题时，删掉问过的题（删空即 proceed）；没问过的题照出", async () => {
  // 任一合格的追问正文都行：这里用服务端兜底题（结构校验不过时的安全追问）。
  const content = contract.ensureQuestionStructuredEnvelope("模型输出无法解析");
  const parsed = contract.parseM02PlanFromContent(content);
  assert.equal(parsed?.decision, "ask", "前提：能解析出一道题");
  const asked = parsed.questions[0].question;
  const none = contract.parseM02PlanFromContent(memory.withoutPriorFollowupQuestions(content, [memory.followupStem(`**问题1：** ${asked}`)]));
  assert.equal(none.decision, "proceed");
  assert.equal(none.questions.length, 0);
  const other = contract.parseM02PlanFromContent(memory.withoutPriorFollowupQuestions(content, [memory.followupStem(QUESTION)]));
  assert.equal(other.decision, "ask");
  assert.equal(memory.withoutPriorFollowupQuestions(content, undefined), content);
});

const apiRequest = (state, route = "question") => new Request(`http://localhost/api/diagnosis/${route}`, {
  method: "POST",
  headers: { "content-type": "application/json", "x-cdss-api-token": settings.CDSS_API_TOKEN, "x-cdss-customer-id": customer.customerId },
  body: JSON.stringify({ caseState: state }),
});

await check("2.3 请求入口：接口调用方的第二次推理把上次回答补进 conversation，追问请求带 priorFollowupQuestions；页面请求不补", async () => {
  memory.resetFollowupMemoryForTests();
  const first = await quiet(() => request.readCustomerBoundCaseStateRequest(apiRequest(answered(base()), "red-flags")));
  assert.equal(first.ok, true);
  const issued = await quiet(() => request.readCustomerBoundCaseStateRequest(apiRequest(base(), "question")));
  await memory.rememberIssuedFollowupQuestions(issued.followupMemory, [QUESTION]);
  const rerun = await quiet(() => request.readCustomerBoundCaseStateRequest(apiRequest(base(), "question")));
  assert.deepEqual(rerun.caseState.conversation.map((item) => item.content), [QUESTION, "有汗出"]);
  assert.equal(rerun.caseState.questionOutcome, "answered");
  assert.equal(rerun.caseState.priorFollowupQuestions?.recordUnchanged, true);
  const page = new Request("http://localhost/api/diagnosis/question", {
    method: "POST", headers: { "content-type": "application/json", "x-cdss-customer-id": customer.customerId },
    body: JSON.stringify({ caseState: base() }),
  });
  const pageParsed = await quiet(() => request.readCustomerBoundCaseStateRequest(page));
  if (pageParsed.ok) assert.equal(pageParsed.caseState.conversation.length, 0, "页面请求（无令牌头）不补");
});

await check("2.4 追问接口：问过并跳过、病历未改 → 直接 proceed，且不调用任何模型", async () => {
  memory.resetFollowupMemoryForTests();
  const route = await jiti.import("../src/app/api/diagnosis/question/route.ts");
  const savedFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; throw new Error("unexpected model call"); };
  try {
    const issued = await quiet(() => request.readCustomerBoundCaseStateRequest(apiRequest(base(), "question")));
    await memory.rememberIssuedFollowupQuestions(issued.followupMemory, [QUESTION]);
    await quiet(() => request.readCustomerBoundCaseStateRequest(apiRequest(skipped(base()), "red-flags")));
    const response = await quiet(() => route.POST(apiRequest(base(), "question")));
    assert.equal(response.status, 200);
    const text = await response.text();
    const content = text.split("\n").filter(Boolean).map((line) => JSON.parse(line).content || "").join("");
    assert.equal(contract.parseM02PlanFromContent(content)?.decision, "proceed");
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = savedFetch;
  }
});

await check("2.5 源码：追问路由把交付的题记下、最终正文经 withoutPriorFollowupQuestions", () => {
  const source = readFileSync("src/app/api/diagnosis/question/route.ts", "utf8");
  assert.match(source, /rememberIssuedFollowupQuestions\(memoryRef, plan\.questions\.map/);
  assert.match(source, /withM02Completeness\(withoutPriorFollowupQuestions\(content, inputCaseState\.priorFollowupQuestions\?\.stems\), completeness\)/);
  const reader = readFileSync("src/lib/diagnosis-request.ts", "utf8");
  assert.match(reader, /continueFollowupMemory\(apiCaller \? rawCaseState : undefined/);
  assert.match(reader, /internal: req\.headers\.has\(INTERNAL_PRECOMPUTE_HEADER\)/);
});

// ---- 3 年龄 0 ----
const adultZero = () => types.normalizeCaseStateInput({
  id: "r1108-synthetic-age0", patient: { sex: "女", age: 0 }, chiefComplaint: "右季肋部疼痛3天",
  symptoms: { 现病史: "3天前进食油腻后出现右季肋部疼痛。" }, vitals: { T: "36.6", P: "82", R: "18", BP: "123/80" },
});
await check("3.1 登记 0 岁、成人血压、无婴儿写法：年龄按未提供、不按新生儿折算，闸门提示核对", () => {
  const state = adultZero();
  assert.equal(state.patient.age, undefined);
  assert.equal(state.inputDiagnostics?.ageZero, "disregarded");
  assert.equal(safety.authoritativePatientAgeYears(state), undefined);
  const gate = safety.evaluateSafetyGate(state);
  assert.ok(gate.advisories.some((item) => item.includes("登记年龄为0岁") && item.includes("未按新生儿折算")), JSON.stringify(gate.advisories));
});
await check("3.2 登记 0 岁、病历写患儿/月龄：照旧按婴儿，不提示", () => {
  const state = types.normalizeCaseStateInput({ id: "z1", patient: { sex: "男", age: 0 }, chiefComplaint: "发热1天",
    symptoms: { 现病史: "患儿，8个月，发热1天，吃奶减少。" }, vitals: { BP: "123/80" } });
  assert.equal(state.patient.age, 0);
  assert.equal(state.inputDiagnostics?.ageZero, undefined);
});
await check("3.3 登记 0 岁、既无婴儿写法也无成人证据：照旧按新生儿折算，提示核对", () => {
  const state = types.normalizeCaseStateInput({ id: "z2", patient: { sex: "男", age: 0 }, chiefComplaint: "腹泻2天", symptoms: { 现病史: "腹泻2天，日4次。" } });
  assert.equal(state.patient.age, 0);
  assert.equal(state.inputDiagnostics?.ageZero, "unconfirmed");
  assert.ok(safety.evaluateSafetyGate(state).advisories.some((item) => item.includes("剂量按新生儿折算")));
});
await check("3.4 成人经历词（月经、工作）算成人证据；心率≤75 算；年龄 5 岁不受影响", () => {
  assert.equal(ageZero.ageZeroDisposition("月经量少半年", {}), "disregarded");
  assert.equal(ageZero.ageZeroDisposition("工作劳累后头痛", {}), "disregarded");
  assert.equal(ageZero.ageZeroDisposition("头痛", { P: "68" }), "disregarded");
  assert.equal(ageZero.ageZeroDisposition("头痛", { P: "120", BP: "90/55" }), "unconfirmed");
  const five = types.normalizeCaseStateInput({ id: "z3", patient: { sex: "男", age: 5 }, chiefComplaint: "咳嗽", symptoms: { 现病史: "工作" } });
  assert.equal(five.patient.age, 5);
  assert.equal(five.inputDiagnostics, undefined);
});

// ---- 4 证名寒热与方 ----
await check("4.1 风热犯表证配桂枝汤相反；风寒束表证配桂枝汤不相反；风寒配桑菊饮相反；银翘散（有荆芥）不判", () => {
  assert.equal(provenance.formulaThermalSide("桂枝汤").exterior, "warm");
  assert.equal(provenance.formulaThermallyOpposesSyndrome(["风热犯表证"], "桂枝汤"), true);
  assert.equal(provenance.formulaThermallyOpposesSyndrome(["风寒束表证"], "桂枝汤"), false);
  assert.equal(provenance.formulaThermallyOpposesSyndrome(["风寒束表证"], "桑菊饮"), true);
  assert.equal(provenance.formulaThermallyOpposesSyndrome(["风热犯表证"], "银翘散"), false);
  assert.equal(provenance.formulaThermallyOpposesSyndrome(["肝郁脾虚证"], "桂枝汤"), false, "只判表证");
  assert.deepEqual(provenance.directionFormulasThermallyOpposed(["风热犯表证"], "桂枝汤加减"), ["桂枝汤"]);
});

await check("4.2 教材 3,264 对证—代表方逐对核对：零误判", async () => {
  const tb = await jiti.import("../src/lib/tcm-textbook-syndromes.ts");
  const table = JSON.parse(readFileSync("src/data/tcm-textbook-syndrome-formula-table.json", "utf8"));
  let pairs = 0;
  const hits = [];
  for (const row of table.rows) {
    for (const formula of new Set(tb.textbookRowById(row.id)?.formulas || row.formulas || [])) {
      pairs += 1;
      if (provenance.formulaThermallyOpposesSyndrome([row.syndrome], formula)) hits.push(`${row.disease}·${row.syndrome}|${formula}`);
    }
  }
  assert.ok(pairs > 3000, `pairs ${pairs}`);
  assert.deepEqual(hits, []);
});

await check("4.3 锚定：风热犯表证＋桂枝汤加减不锁桂枝汤；营卫不和证＋桂枝汤照锁", () => {
  const reasoning = (disease, syndrome, therapy) => ({
    stage: "diagnose",
    overview: { tcmDiseaseName: disease, primarySyndrome: syndrome, primarySyndromeResolution: "resolved", secondarySyndromes: [], recommendedFormulaDirection: "桂枝汤加减" },
    therapy: { overallMethod: therapy, overallPrinciple: "", subTherapies: [] },
    pathogenesis: { chain: [], location: { items: [] }, nature: { items: [] } },
  });
  const hot = provenance.withDeterministicFormulaReferences(reasoning("发热", "风热犯表证", "疏风清热"), "发热，恶风，汗出。");
  assert.ok(!(hot.overview.recommendedFormulaNames || []).includes("桂枝汤"), JSON.stringify(hot.overview.recommendedFormulaNames));
  assert.ok(!String(hot.overview.recommendedFormulaDirection).includes("桂枝汤"), hot.overview.recommendedFormulaDirection);
  const fit = provenance.withDeterministicFormulaReferences(reasoning("发热", "营卫不和证", "解肌发表，调和营卫"), "发热，恶风，汗出。");
  assert.ok(String(fit.overview.recommendedFormulaDirection).includes("桂枝汤"), fit.overview.recommendedFormulaDirection);
});

await check("4.4 源码：中医半寒热相反时重抽一次，新稿仍相反不采用", () => {
  const source = readFileSync("src/app/api/diagnosis/diagnose/route.ts", "utf8");
  assert.match(source, /const thermal = visit\.status !== "not_covered" && redraw \? draftThermalMismatch\(tcmContent\) : undefined;/);
  assert.match(source, /adopted = Boolean\(redrawn && tcmHalfDiseaseName\(redrawn\) && !draftThermalMismatch\(redrawn\)\)/);
});

console.log(`${process.exitCode ? "✗" : "✓"} test:r1108-main (${cases} checks)`);
