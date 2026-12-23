#!/usr/bin/env node
/**
 * 第一一四轮提速（不改任何判定，只去掉白等的时间）。
 *
 * 正式机 12/18–12/21 真实流量：
 *  · 辨证冷启动 556 次，事实抽取 p50 4.3 秒结束后，两半还要再等 2.0 秒（p90 3.6 秒），等的只有流派条目挑选——
 *    它的提示词并进了事实层抽出的词条，只能排在事实抽取后面。词条都引自同一份病历，改成只取病历文字，就能与事实抽取并行、在追问时先跑。
 *  · 开方 726 次里 492 次把外部文献等满 2 秒、什么也没等到（规划器 p50 0.4 秒就好了）。
 * 独立复核（Fable 5.2、Gemini 4 Neon）跑出来的两处也钉在这里：预取的时限掐断合流进来的正式调用；读索引白等另外三项。
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createJiti } from "jiti";
Object.assign(process.env, {
  NODE_ENV: "test", AI_TEXT_PROVIDER: "openai-compatible", OPENAI_API_KEY: "fixture-key", OPENAI_BASE_URL: "https://api.deepseek.com",
  OPENAI_MODEL: "deepseek-flash", CONTROLLED_TERMINOLOGY_MODEL: "deepseek-flash", CDSS_SMALL_TASK_MEMO: "true", CDSS_MODEL_CALL_MEMO: "false",
  CDSS_LINEAGE_ENTRIES: "on", CDSS_DECISION_MODEL: "off", CDSS_WEB_SEARCH: "false",
});
for (const key of ["EVIMED_API_KEY", "EVIMED_EVIDENCE_API_KEY", "EVIMED_GUIDE_API_KEY", "PRIMARY_PRESCRIBE_EXTERNAL_EVIDENCE_SOFT_DEADLINE_MS"]) delete process.env[key];
const jiti = createJiti(import.meta.url, { alias: { "@": `${process.cwd()}/src`, "server-only": "/dev/null" } });
const lib = (name) => jiti.import(`../src/lib/${name}.ts`);
const { normalizeCaseStateInput } = await lib("diagnosis-types");
const { sanitizeCaseStateForModel, withSafetyGate } = await lib("diagnosis-safety");
const picker = await lib("lineage-entry-pick.server"), prefetch = await lib("stage-prefetch.server"), memo = await lib("small-task-memo.server");
const { runM03PreModelTasks } = await lib("m03-pre-model-schedule");
const { normalizeCaseTextForFormulaRecall } = await lib("formula-recall-normalization.server");
const { assistedPolarityDecisions } = await lib("polarity-negation-assist.server");
const { pickTextbookDiseasesForCase } = await lib("textbook-disease-pick.server");
const { pickJingfangPatternsForCase } = await lib("jingfang-pattern-pick.server");
const { rerankSyndromeHypothesesForFormulaRecall } = await lib("syndrome-hypothesis-rerank.server");
console.info = () => {};

const requests = []; let delays = {}, began = Date.now();
globalThis.fetch = async (_url, init) => {
  const body = JSON.parse(init.body), system = String(body.messages[0].content), user = String(body.messages.at(-1).content);
  const kind = system.includes("【方证索引】") ? "index" : system.includes("症状对应核对器") ? "check" : system.includes("逐条核对所选流派的原著条目") ? "pick" : "other";
  requests.push({ kind, at: Date.now() - began, text: JSON.stringify(body.messages) });
  if (delays[kind]) await new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, delays[kind]);
    init.signal?.addEventListener("abort", () => { clearTimeout(timer); reject(new DOMException("aborted", "AbortError")); }, { once: true });
  });
  let content = "{}";
  if (kind === "index") content = '{"picks":[1,2,3]}';
  if (kind === "pick") content = JSON.stringify({ entries: JSON.parse(user).条目.slice(0, 2).map(({ n, 成立表现 }) => ({ n, matched: 成立表现.slice(0, 1).map((sign) => ({ sign, quote: "鼻塞流清涕" })), conflicts: [], main: true, rel: "general" })) });
  if (kind === "check") content = JSON.stringify({ verdicts: JSON.parse(user).pairs.map(({ id }) => ({ id, match: "different" })) });
  return new Response(JSON.stringify({ choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }] }), { headers: { "content-type": "application/json" } });
};

let passed = 0; const failures = [];
const check = async (name, fn) => { try { await fn(); passed += 1; } catch (error) { failures.push(`${name}\n    ${String(error?.message || error).split("\n").slice(0, 14).join("\n    ")}`); } };
const caseOf = (lineage, chief, history, extra = {}) => normalizeCaseStateInput({ id: "speed", patient: { sex: "女", age: 36 }, chiefComplaint: chief, symptoms: { 现病史: history }, conversation: [], tcmLineagePreference: lineage, ...extra });
const cases = [
  caseOf("classical-formula", "怕冷、鼻塞3天", "3天前受凉后怕冷，鼻塞流清涕，身上酸痛，出汗，无咽痛。", { tongue: "舌淡红，苔薄白", pulse: "浮缓" }),
  caseOf("support-yang", "手脚冰凉半年", "半年来手脚冰凉，夜尿多，大便稀溏，没有口渴。"),
  caseOf("warm-disease", "发热、咽痛2天", "2天前开始发热，咽痛，口干，微微怕风，无寒战。"),
];
// 事实层抽出的词条：一条在病历原话里，一条换了说法，一条与主诉有关。
const withFacts = (state) => {
  const quote = String(Object.values(state.symptoms).find((value) => typeof value === "string" && value.trim())).split(/[，。]/u)[1];
  return { ...state, clinicalFacts: { redFlags: [], affirmedSymptoms: [{ term: quote, quote }, { term: "形寒肢冷", quote }, { term: String(state.chiefComplaint).slice(0, 2), quote }], encounterScope: { status: "clear" } } };
};
const model = (state) => sanitizeCaseStateForModel(withSafetyGate(state));
const lineageTexts = () => requests.filter(({ kind }) => kind !== "other").map(({ kind, text }) => `${kind}:${text}`);

await check("1.1 挑选只看病历文字：带不带事实层结果，发出的请求逐字相同", async () => {
  for (const state of cases) {
    const seen = [];
    for (const input of [state, withFacts(state)]) {
      memo.resetSmallTaskMemoForTests(); requests.length = 0;
      await picker.pickLineageEntriesForDiagnose(model(input), "桂枝汤 四逆汤", ["感冒"], {}, undefined);
      seen.push(lineageTexts());
    }
    assert.ok(seen[0].some((text) => text.startsWith("pick:")), "走到逐条核对，否则这条断言空转");
    assert.deepEqual(seen[1], seen[0], state.chiefComplaint);
  }
});

await check("1.2 主诉主症（去掉病程）与记录的舌脉仍列在肯定表现里", async () => {
  memo.resetSmallTaskMemoForTests(); requests.length = 0;
  await picker.pickLineageEntriesForDiagnose(model(cases[0]), "", [], {}, undefined);
  const listed = JSON.parse(JSON.parse(requests.find(({ kind }) => kind === "pick").text)[1].content).肯定表现;
  for (const term of ["鼻塞流清涕", "出汗", "苔薄白", "浮缓"]) assert.ok(listed.includes(term), `${term}：${listed}`);
  assert.ok(!listed.some((item) => /咽痛/u.test(item)), "否认的不列");
  memo.resetSmallTaskMemoForTests(); requests.length = 0;
  await picker.pickLineageEntriesForDiagnose(model(cases[1]), "", [], {}, undefined);
  assert.ok(JSON.parse(JSON.parse(requests.find(({ kind }) => kind === "pick").text)[1].content).肯定表现.includes("手脚冰凉"), "「手脚冰凉半年」去掉病程");
});

await check("1.3 追问（或辨证开跑）时预取过，事实层结果到了以后辨证真正调用时不再发流派请求", async () => {
  for (const state of cases) {
    memo.resetSmallTaskMemoForTests(); requests.length = 0;
    prefetch.prefetchDiagnoseInputs(state);
    for (let at = 0, last = -1; at < 200 && (requests.length !== last || !requests.some(({ kind }) => kind === "pick")); at += 1) { last = requests.length; await new Promise((resolve) => setTimeout(resolve, 25)); }
    const before = lineageTexts().length;
    assert.ok(before >= 2, "预取跑到逐条核对");
    const safe = model(withFacts(state)), signal = undefined;
    const { lineageEntryPicks } = await runM03PreModelTasks({
      formulaRecall: () => normalizeCaseTextForFormulaRecall(safe, signal), polarity: () => assistedPolarityDecisions(safe, signal),
      textbookPick: () => pickTextbookDiseasesForCase(safe, signal), jingfangPick: () => pickJingfangPatternsForCase(safe, signal),
      rerank: (negations) => rerankSyndromeHypothesesForFormulaRecall(safe, negations, signal),
      lineagePicks: (hint, picks, negations) => picker.pickLineageEntriesForDiagnose(safe, hint, picks, negations, signal),
    });
    assert.ok(Array.isArray(lineageEntryPicks));
    assert.equal(lineageTexts().length, before, `${state.chiefComplaint}：${lineageTexts().slice(before).map((text) => text.slice(0, 60))}`);
  }
});

await check("1.4 没选流派的不发；预取接在前三项后面，出错不影响追问", async () => {
  memo.resetSmallTaskMemoForTests(); requests.length = 0;
  prefetch.prefetchDiagnoseInputs(caseOf("unrestricted", "咳嗽3天", "咳嗽3天，流清涕。"));
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(lineageTexts().length, 0);
  const source = readFileSync(new URL("../src/lib/stage-prefetch.server.ts", import.meta.url), "utf8");
  assert.match(source, /prefetchLineageEntriesForDiagnose\(safeState, Promise\.all\(\[formulaRecall, textbookDiseases, polarity\]\)\)\.catch\(\(\) => undefined\)/u);
});

const prefetchOf = (state, inputs = Promise.resolve(["桂枝汤", ["感冒"], {}])) => picker.prefetchLineageEntriesForDiagnose(model(state), inputs);
await check("1.5 预取的时限不传给合流进来的正式调用：核对慢于正式时限剩下的时间，条目照样带到", async () => {
  process.env.CDSS_LINEAGE_ENTRY_PICK_TIMEOUT_MS = "1500"; delays = { index: 200, pick: 1500 };
  try {
    memo.resetSmallTaskMemoForTests(); requests.length = 0;
    void prefetchOf(cases[0]).catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 900));
    const picks = await picker.pickLineageEntriesForDiagnose(model(cases[0]), "桂枝汤", ["感冒"], {}, undefined);
    assert.ok(picks.length > 0, "预取沿用 1.5 秒时，两边一起在 1.5 秒被掐断，一条都不带");
    assert.equal(requests.filter(({ kind }) => kind === "pick").length, 1, "合流，不重发");
  } finally { delete process.env.CDSS_LINEAGE_ENTRY_PICK_TIMEOUT_MS; delays = {}; }
});

await check("1.6 读索引不等另外三项，最先发；那三项到了接着核对，索引不重读；那三项出错不抛到外面", async () => {
  memo.resetSmallTaskMemoForTests(); requests.length = 0; began = Date.now();
  await prefetchOf(cases[2], new Promise((resolve) => setTimeout(() => resolve(["", [], {}]), 400)));
  const index = requests.filter(({ kind }) => kind === "index"), pick = requests.filter(({ kind }) => kind === "pick");
  assert.ok(index.length > 0 && index.every(({ at }) => at < 300), index.map(({ at }) => at).join(","));
  assert.equal(new Set(index.map(({ text }) => text)).size, index.length);
  assert.ok(pick.length === 1 && pick[0].at >= 350);
  memo.resetSmallTaskMemoForTests(); requests.length = 0;
  await assert.rejects(prefetchOf(cases[2], Promise.reject(new Error("synthetic"))));
  process.env.CDSS_SMALL_TASK_MEMO = "false"; requests.length = 0;
  try { await prefetchOf(cases[2]); assert.equal(requests.length, 0, "小任务缓存关着时预取只会白跑"); } finally { process.env.CDSS_SMALL_TASK_MEMO = "true"; }
});

await check("2.1 开方等外部检索的上限缺省 0.5 秒，代码、compose、样例三处一致；规划器另外等，off 照旧", async () => {
  const { m04ExternalEvidenceSoftDeadlineMs, m03ExternalEvidenceSoftDeadlineMs } = await lib("prompt-budget");
  assert.equal(m04ExternalEvidenceSoftDeadlineMs(), 500);
  assert.equal(m03ExternalEvidenceSoftDeadlineMs(), 2500, "辨证那一处没有量过，不动");
  const name = "PRIMARY_PRESCRIBE_EXTERNAL_EVIDENCE_SOFT_DEADLINE_MS";
  assert.match(readFileSync("docker-compose.yml", "utf8"), new RegExp(`${name}: \\$\\{${name}:-500\\}`));
  assert.match(readFileSync(".env.example", "utf8"), new RegExp(`^${name}=500$`, "m"));
  process.env[name] = "2000"; assert.equal(m04ExternalEvidenceSoftDeadlineMs(), 2000, "可用环境变量调回");
  process.env[name] = "off"; assert.equal(m04ExternalEvidenceSoftDeadlineMs(), undefined); delete process.env[name];
  const route = readFileSync("src/app/api/diagnosis/prescribe/route.ts", "utf8");
  const start = route.indexOf("const [medicinePlan, baseEvidenceContext"), body = route.slice(start, route.indexOf("]);", start));
  assert.match(body, /Promise\.all\(\[\s*medicinePlanPromise,/u, "规划器与证据并行");
  // 第一一五轮 LABEL2 把这两个值提成局部变量，给「在用药物说明书」一节共用同一个剩余时间与同一个规划器结束信号；算法没变。
  assert.ok(body.includes(": Math.max(0, softDeadline - (Date.now() - orchestrationStartedAt));") && body.includes("externalSoftDeadlineMs: evidenceBudgetMs,")
    && body.includes("const plannerSettled = medicinePlanPromise.catch(() => undefined);") && body.includes("externalWhileWaitingFor: plannerSettled,"), "上限从路由开始计；规划器没结束前接着等");
});

if (failures.length) { console.error(`r1114 speed: ${passed} passed, ${failures.length} failed\n\n${failures.join("\n")}`); process.exit(1); }
console.log(`r1114 speed: ${passed} checks passed`);
