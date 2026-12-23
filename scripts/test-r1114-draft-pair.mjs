// 第一一四轮（2026-12-22）：同一份病历写两稿、选一稿。这里钉提示词插入、选稿规则和两稿协调；接进流里的样子由
// test:m03-orchestration（辨证中医半）与 test:r1108-m04-parallel 的 P8（开方整条路由）钉。
import assert from "node:assert/strict";
import { createJiti } from "jiti";

Object.assign(process.env, {
  NODE_ENV: "test", AI_TEXT_PROVIDER: "deepseek", OPENAI_API_KEY: "test-only", OPENAI_BASE_URL: "https://api.deepseek.com/v1", BAILIAN_QWEN_API_KEY: "test-only",
  CONTROLLED_TERMINOLOGY_MODEL: "deepseek-flash", CDSS_MODEL_CALL_MEMO: "false", CDSS_SMALL_TASK_MEMO: "false", CDSS_DECISION_MODEL: "on",
});
console.info = () => undefined;
console.warn = () => undefined;
const jiti = createJiti(import.meta.url, { alias: { "@": `${process.cwd()}/src`, "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js` } });
const lib = (name) => jiti.import(`../src/lib/${name}.ts`);
const { notesFirstTcmHalfPrompt, planFirstPrescribePrompt, draftPairEnabled } = await lib("second-draft-prompts");
const { buildM03ParallelHalfSuffix } = await lib("m03-parallel-merge");
const { generalFormulaBaseContext } = await lib("general-formula-base");
const { chooseDraft, flashScore, diagnosisDraftText, prescriptionDraftText } = await lib("draft-pair-selection.server");
const { startDraftPair } = await lib("draft-pair.server");
const { completedM03Conclusion } = await lib("diagnosis-stream-module-drafts");
const { resetDecisionModelForTests } = await lib("decision-model.server");

let passed = 0, failed = 0;
const check = async (name, run) => {
  try { await run(); passed += 1; } catch (error) { failed += 1; process.stderr.write(`✗ ${name}\n  ${error?.stack || error}\n`); }
};

await check("1.1 辨证第二稿：只在字段顺序那一句前面多要 caseNotes，其余逐字不变；那一句改了写法或出现两次就不写第二稿", () => {
  const first = `固定规范……\n${buildM03ParallelHalfSuffix("tcm")}`;
  const second = notesFirstTcmHalfPrompt(first);
  assert.ok(second.includes("按此顺序写：caseNotes、pathogenesis、overview、therapy、lineageAdaptation"));
  const [head, tail] = first.split("按此顺序写：pathogenesis、overview、therapy、lineageAdaptation（先写病位、病性与病机链，再据此写病名与证名）。");
  assert.ok(second.startsWith(head) && second.endsWith(tail), "插入点前后逐字不变");
  assert.equal(notesFirstTcmHalfPrompt(buildM03ParallelHalfSuffix("western")), undefined);
  assert.equal(notesFirstTcmHalfPrompt(first + first), undefined);
});

await check("1.2 开方第二稿：只用在没有锁定成方的提示词；有锁定方、或任一插入点对不上时不写", () => {
  const section = generalFormulaBaseContext("咳嗽", "风邪犯肺证");
  const template = 'JSON：\n{\n  "candidate": {\n    "name": ""\n  }\n}';
  const second = planFirstPrescribePrompt(`${section}\n${template}`);
  assert.ok(second.includes('{\n  "compositionPlan": {') && second.includes("五、先想后写"));
  assert.equal(second.replace(/ {2}"compositionPlan": .*\n/u, "").replace(/\n五、先想后写：.*/u, ""), `${section}\n${template}`, "去掉两处插入就是第一稿的提示词");
  assert.equal(planFirstPrescribePrompt(`【处方基准】已锁定止嗽散\n${template}`), undefined);
  assert.equal(planFirstPrescribePrompt(section), undefined);
  assert.equal(planFirstPrescribePrompt(`${section.replace("【没有锁定成方时怎样组方", "【锁定成方时怎样组方")}\n${template}`), undefined, "插入点都在、但不是没有锁定方的那一节");
  assert.equal(planFirstPrescribePrompt(`${section.replace("但不得改变寒热补泻的方向。", "")}\n${template}`), undefined);
});

const overview = (disease, syndrome) => ({ tcmDiseaseName: disease, primarySyndrome: syndrome, tcmDiseaseRationale: "以咳嗽为主症", tcmDiagnosticRationale: "起病三天，流清涕", overallPathogenesis: "风邪犯肺", recommendedFormulaDirection: "止嗽散" });
await check("1.3 给评审看的两稿文字：只写结论与依据，不带想法键；没有证名、没有药味不算一稿", () => {
  const text = diagnosisDraftText({ overview: { ...overview("咳嗽", "风邪犯肺证"), secondarySyndromes: [{ syndrome: "痰湿蕴肺证" }] }, pathogenesis: { locationDifferentiation: { items: ["肺"] }, natureDifferentiation: { items: ["风"], branchExcess: ["风"] } }, caseNotes: { chief: "不该出现" } });
  assert.match(text, /咳嗽·风邪犯肺证；兼证：痰湿蕴肺证/u);
  assert.match(text, /病位：肺；病性：风（本虚：；标实：风）/u);
  assert.doesNotMatch(text, /不该出现/u);
  assert.equal(diagnosisDraftText({ overview: { tcmDiseaseName: "咳嗽" } }), "", "没有证名不算一稿");
  assert.equal(prescriptionDraftText({ name: "止嗽散", herbs: [] }), "", "没有药味不算一稿");
  assert.match(prescriptionDraftText({ name: "止嗽散", herbs: [{ name: "紫菀", dose: "9g", role: "君", function: "润肺止咳" }], formulaAnalysis: "方义" }), /紫菀9g\[君\]润肺止咳/u);
});

await check("1.4 开关：缺省只在生产开；可只开一个阶段", () => {
  const saved = process.env.CDSS_DRAFT_PAIR;
  delete process.env.CDSS_DRAFT_PAIR;
  assert.equal(draftPairEnabled("diagnose"), false);
  process.env.NODE_ENV = "production";
  assert.equal(draftPairEnabled("diagnose"), true);
  process.env.NODE_ENV = "test";
  for (const [flag, diagnose, prescribe] of [["on", true, true], ["off", false, false], ["diagnose", true, false], ["prescribe", false, true]]) {
    process.env.CDSS_DRAFT_PAIR = flag;
    assert.deepEqual([draftPairEnabled("diagnose"), draftPairEnabled("prescribe")], [diagnose, prescribe], flag);
  }
  if (saved === undefined) delete process.env.CDSS_DRAFT_PAIR; else process.env.CDSS_DRAFT_PAIR = saved;
});

/** 桩：按「这一稿写在甲位还是乙位」回答；better 是两次都偏向的那一稿（first/second/平），odds 是决策模型对第二稿的概率优势。 */
async function choosing(stage, { better, odds, failFlash = false, failDecision = false, first = "第一稿", note }) {
  resetDecisionModelForTests();
  const asked = { flash: 0, decision: 0 }, users = [];
  const saved = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(typeof init?.body === "string" ? init.body : await new Response(init.body).text());
    if (String(url).endsWith("/systemone")) {
      asked.decision += 1;
      if (failDecision) return new Response("{}", { status: 500 });
      const secondAtA = Object.values(body.state)[1] === "第二稿";
      const [win, lose] = [0.5 + odds / 2, 0.5 - odds / 2];
      return Response.json({ model: "decision-model", answers: { q: { type: "choice", probabilities: { 甲: secondAtA ? win : lose, 乙: secondAtA ? lose : win, 平: 0 } } }, usage: { input_tokens: 1 } });
    }
    asked.flash += 1;
    if (failFlash) return new Response("{}", { status: 400 });
    const user = body.messages.at(-1).content; users.push(user);
    const secondAtA = user.indexOf("第二稿") < user.indexOf("第一稿");
    const answer = better === "平" ? "平" : (better === "second") === secondAtA ? "甲" : "乙";
    return Response.json({ choices: [{ message: { content: JSON.stringify({ 甲: {}, 乙: {}, better: answer }) }, finish_reason: "stop" }], usage: {} });
  };
  try { return { choice: await chooseDraft(stage, "主诉：咳嗽3天", first, "第二稿", undefined, note), asked, users }; } finally { globalThis.fetch = saved; }
}

await check("2.1 辨证先听决策模型：有偏向就定，不再问 deepseek-flash；没有偏向才问，两个次序各一遍", async () => {
  const lead = await choosing("diagnose", { better: "first", odds: 0.4 });
  assert.deepEqual([lead.choice.side, lead.choice.basis, lead.asked.flash, lead.asked.decision], ["second", "decision", 0, 2]);
  const keep = await choosing("diagnose", { better: "second", odds: -0.4 });
  assert.deepEqual([keep.choice.side, keep.asked.flash], ["first", 0]);
  const unsure = await choosing("diagnose", { better: "second", odds: 0.05 });
  assert.deepEqual([unsure.choice.side, unsure.choice.basis, unsure.asked.flash], ["second", "flash", 2]);
});

await check("2.1b 辨证里附了教材原文、要逐条对照的分歧：先听 deepseek-flash，决策模型相反也不改；打平才看决策模型", async () => {
  const lead = await choosing("diagnose", { better: "first", odds: 0.4, note: "先找只写在其中一型的特征表现" });
  assert.deepEqual([lead.choice.side, lead.choice.basis, lead.asked.flash], ["first", "flash", 2]);
  assert.ok(lead.users.every((text) => text.endsWith("先找只写在其中一型的特征表现")), "说明写在两稿之后");
  const tie = await choosing("diagnose", { better: "平", odds: 0.4, note: "说明" });
  assert.deepEqual([tie.choice.side, tie.choice.basis], ["second", "decision"]);
  const plain = await choosing("diagnose", { better: "second", odds: 0.05 });
  assert.ok(plain.users.every((text) => text.trimEnd().endsWith("稿")), "没有说明的一字不多");
});

await check("2.2 开方先听 deepseek-flash：决策模型相反也不改；打平才看决策模型，差不到 0.2 用第一稿", async () => {
  const lead = await choosing("prescribe", { better: "second", odds: -0.6 });
  assert.deepEqual([lead.choice.side, lead.choice.basis], ["second", "flash"]);
  const tie = await choosing("prescribe", { better: "平", odds: 0.3 });
  assert.deepEqual([tie.choice.side, tie.choice.basis], ["second", "decision"]);
  const none = await choosing("prescribe", { better: "平", odds: 0.15 });
  assert.deepEqual([none.choice.side, none.choice.basis], ["first", "tie"]);
});

await check("2.3 模型都没答：用第一稿；只答了一个次序的按那一个算；空稿不问", async () => {
  const down = await choosing("diagnose", { better: "second", odds: 0.5, failFlash: true, failDecision: true });
  assert.deepEqual([down.choice.side, down.choice.basis], ["first", "unavailable"]);
  const flashOnly = await choosing("diagnose", { better: "second", odds: 0.5, failDecision: true });
  assert.deepEqual([flashOnly.choice.side, flashOnly.choice.basis], ["second", "flash"]);
  assert.equal(flashScore("乙", undefined), -1);
  assert.equal(flashScore("甲", "甲"), 0, "两个次序都说写在前面的好，等于没有偏向");
  const empty = await choosing("diagnose", { better: "second", odds: 0.9, first: "" });
  assert.deepEqual([empty.choice.side, empty.choice.basis, empty.asked.flash, empty.asked.decision], ["first", "unavailable", 0, 0], "空稿不问");
});

const half = (disease, syndrome) => JSON.stringify({ pathogenesis: { locationDifferentiation: { items: ["肺"] } }, overview: overview(disease, syndrome), therapy: { overallMethod: "疏风止咳" } });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function pairing({ second, choose, first = half("咳嗽", "肺气上逆证"), secondMs = 5, lastMs = secondMs, same, afterFirst, signal = new AbortController().signal }) {
  const seen = { choose: 0, bodies: [], rows: [], sent: 0 };
  const pair = startDraftPair({
    stage: "diagnose", recordText: "主诉：咳嗽3天", signal, afterFirst, body: completedM03Conclusion,
    render: (body) => `${body.overview.tcmDiseaseName}·${body.overview.primarySyndrome}`, same,
    rows: (partial) => partial.includes('"therapy"') ? { from: completedM03Conclusion(partial)?.overview.primarySyndrome } : undefined,
    onBody: (body) => seen.bodies.push(body.overview.primarySyndrome), onRows: (rows) => seen.rows.push(rows.from),
    write: async (onPartial, signal) => {
      seen.sent += 1;
      signal.addEventListener("abort", () => { seen.aborted = true; });
      await wait(secondMs); if (second) onPartial(second.slice(0, second.indexOf('"therapy"') + 9)); await wait(lastMs); return second;
    },
    choose: async (...args) => { seen.choose += 1; return choose(...args); },
  });
  return { pair, seen, first };
}

await check("3.1 选中第二稿：交回第二稿全文；提前发的小任务第一稿写完就发（与只写一稿时同一时刻），选中第二稿再为它发一次", async () => {
  const second = half("咳嗽", "风邪犯肺证");
  let compared;
  const { pair, seen, first } = pairing({ second, choose: async (_stage, record, a, b) => { compared = [record, a, b]; return { side: "second", basis: "decision", flash: 0 }; } });
  pair.observe(first.slice(0, 40)); pair.observe(first);
  assert.equal(await pair.settle(true), second);
  assert.deepEqual(compared, ["主诉：咳嗽3天", "咳嗽·肺气上逆证", "咳嗽·风邪犯肺证"]);
  assert.deepEqual([seen.bodies, seen.rows], [["肺气上逆证", "风邪犯肺证"], ["肺气上逆证", "风邪犯肺证"]]);
});

await check("3.2 选中第一稿、结论相同、第二稿没写成：都用第一稿，小任务只为第一稿发；结论相同时不问", async () => {
  const keep = pairing({ second: half("咳嗽", "风热犯肺证"), choose: async () => ({ side: "first", basis: "decision", flash: 0 }) });
  keep.pair.observe(keep.first);
  assert.equal(await keep.pair.settle(true), undefined);
  assert.deepEqual(keep.seen.bodies, ["肺气上逆证"]);
  const sameNames = (a, b) => a.overview.primarySyndrome === b.overview.primarySyndrome;
  const equal = pairing({ second: half("咳嗽", "肺气上逆证"), same: sameNames, choose: async () => ({ side: "second", basis: "decision", flash: 0 }) });
  equal.pair.observe(equal.first);
  assert.equal(await equal.pair.settle(true), undefined);
  assert.equal(equal.seen.choose, 0);
  const broken = pairing({ second: undefined, choose: async () => ({ side: "second", basis: "decision", flash: 0 }) });
  broken.pair.observe(broken.first);
  assert.equal(await broken.pair.settle(true), undefined);
  assert.deepEqual([broken.seen.choose, broken.seen.bodies], [0, ["肺气上逆证"]]);
});

await check("3.3 第一稿断流或不合格：不用比，直接用第二稿", async () => {
  const second = half("咳嗽", "风邪犯肺证");
  const { pair, seen } = pairing({ second, choose: async () => ({ side: "first", basis: "decision", flash: 0 }) });
  await wait(20);
  assert.equal(await pair.settle(false), second);
  assert.equal(seen.choose, 0);
  // 第一稿不能用、第二稿在写：等它写完（重生成要 7～24 秒），一共等 8 秒还写不完才交给后面的重生成。
  const steady = pairing({ second, secondMs: 100, lastMs: 4_600, choose: async () => ({ side: "first", basis: "decision", flash: 0 }) });
  await wait(130);
  assert.equal(await steady.pair.settle(false), second);
  const slow = pairing({ second, secondMs: 100, lastMs: 12_000, choose: async () => ({ side: "first", basis: "decision", flash: 0 }) });
  await wait(130);
  const started = Date.now();
  assert.equal(await slow.pair.settle(false), undefined);
  assert.ok(Date.now() - started > 7_800 && Date.now() - started < 8_400, String(Date.now() - started));
  assert.equal(slow.seen.aborted, true);
  // 第二稿 1.5 秒还一个字没写：不等了，交给原来的重生成。
  const silent = pairing({ second, secondMs: 4_000, choose: async () => ({ side: "first", basis: "decision", flash: 0 }) });
  await wait(20);
  const asked = Date.now();
  assert.equal(await silent.pair.settle(false), undefined);
  assert.ok(Date.now() - asked > 1_300 && Date.now() - asked < 1_800, String(Date.now() - asked));
  assert.equal(silent.seen.aborted, true);
});

await check("3.4 选稿迟迟不回：等 2.5 秒就用第一稿，之后才回来的选择不再为第二稿发小任务", async () => {
  const { pair, seen, first } = pairing({ second: half("咳嗽", "风邪犯肺证"), choose: async () => { await wait(2_900); return { side: "second", basis: "flash", flash: -2 }; } });
  pair.observe(first);
  const started = Date.now();
  assert.equal(await pair.settle(true), undefined);
  assert.ok(Date.now() - started < 2_800);
  await wait(700);
  assert.deepEqual(seen.bodies, ["肺气上逆证"]);
});

await check("3.5 第一稿写完时第二稿还没写完：等到时限就用第一稿，并把没写完的第二稿停掉", async () => {
  const { pair, seen, first } = pairing({ second: half("咳嗽", "风邪犯肺证"), secondMs: 1_600, choose: async () => ({ side: "second", basis: "decision", flash: 0 }) });
  pair.observe(first);
  assert.equal(await pair.settle(true), half("咳嗽", "风邪犯肺证"), "主体在时限内比完、全文也等得到：照用第二稿");
  const slow = pairing({ second: half("咳嗽", "风邪犯肺证"), secondMs: 2_800, choose: async () => ({ side: "second", basis: "decision", flash: 0 }) });
  slow.pair.observe(slow.first);
  assert.equal(await slow.pair.settle(true), undefined);
  assert.equal(slow.seen.aborted, true);
  assert.deepEqual([seen.bodies, slow.seen.bodies], [["肺气上逆证", "风邪犯肺证"], ["肺气上逆证"]]);
});

await check("3.6 辨证的第二稿等第一稿写出一截再发（共有的提示词按缓存价计）；第一稿迟迟不出字、已经写完、断流时不干等；客户端先断开就不发", async () => {
  const second = half("咳嗽", "风邪犯肺证"), choose = async () => ({ side: "second", basis: "decision", flash: 0 });
  const normal = pairing({ second, choose, afterFirst: true });
  await wait(60);
  assert.equal(normal.seen.sent, 0, "第一稿还没出字，不发");
  normal.pair.observe(normal.first.slice(0, 40)); await wait(20);
  assert.equal(normal.seen.sent, 1, "第一稿写出一截就发");
  normal.pair.observe(normal.first);
  assert.equal(await normal.pair.settle(true), second);
  assert.equal(normal.seen.sent, 1, "只发一次");
  const silent = pairing({ second, choose, afterFirst: true });
  await wait(1_400); assert.equal(silent.seen.sent, 0);
  await wait(250); assert.equal(silent.seen.sent, 1, "第一稿迟迟不出字，1.5 秒时照发");
  const replayed = pairing({ second, choose, afterFirst: true });
  const asked = Date.now();
  assert.equal(await replayed.pair.settle(true), undefined, "第一稿来自回放、主体没交过：没有可比的，用第一稿");
  assert.equal(replayed.seen.sent, 1, "收口时马上发，不等到 1.5 秒");
  assert.ok(Date.now() - asked < 2_700);
  const broken = pairing({ second, choose, afterFirst: true });
  assert.equal(await broken.pair.settle(false), second, "第一稿断流：马上发第二稿并用它");
  const gone = new AbortController();
  const closed = pairing({ second, choose, afterFirst: true, signal: gone.signal });
  gone.abort();
  assert.equal(await closed.pair.settle(true), undefined);
  assert.equal(closed.seen.sent, 0, "客户端已断开，不再花一次调用");
  const together = pairing({ second, choose });
  await wait(20);
  assert.equal(together.seen.sent, 1, "开方的第二稿与第一稿同时发（插入点在中段，等也省不下）");
});

const { runWithModelCallMemo, resetModelCallMemoForTests } = await lib("model-call-memo.server");
await check("4.1 用了哪一稿按两稿内容记住：首次等超时用了第一稿，回放时选稿答得再快也还是第一稿；选中第二稿的回放也不再问", async () => {
  process.env.CDSS_MODEL_CALL_MEMO = "true";
  resetModelCallMemoForTests();
  const second = half("咳嗽", "风邪犯肺证");
  const once = (choose, first) => runWithModelCallMemo({}, async () => {
    const run = pairing({ second, choose, ...(first ? { first } : {}) });
    run.pair.observe(run.first);
    return { content: await run.pair.settle(true), asked: run.seen.choose };
  });
  try {
    const late = await once(async () => { await wait(2_800); return { side: "second", basis: "flash", flash: -2 }; });
    assert.equal(late.content, undefined, "首次：等超时用第一稿");
    await wait(20);
    const again = await once(async () => ({ side: "second", basis: "flash", flash: -2 }));
    assert.deepEqual([again.content, again.asked], [undefined, 0], "回放：照首次的结果，不再问");
    const other = half("咳嗽", "风热犯肺证");
    const picked = await once(async () => ({ side: "second", basis: "decision", flash: 0 }), other);
    assert.equal(picked.content, second);
    await wait(20);
    const same = await once(async () => ({ side: "first", basis: "decision", flash: 0 }), other);
    assert.deepEqual([same.content, same.asked], [second, 0]);
  } finally { process.env.CDSS_MODEL_CALL_MEMO = "false"; resetModelCallMemoForTests(); }
});

await check("4.2 第二稿不合格照用第一稿，日志如实写用了第一稿；中途放弃时停掉第二稿、不留下结果", async () => {
  const second = half("咳嗽", "风邪犯肺证"), choose = async () => ({ side: "second", basis: "decision", flash: 0 });
  const lines = [];
  const savedInfo = console.info;
  console.info = (...args) => { if (args[0] === "[tcm-cdss:telemetry] draft_pair") lines.push(args[1]); };
  try {
    const bad = pairing({ second, choose });
    bad.pair.observe(bad.first);
    assert.equal(await bad.pair.settle(true, () => false), undefined);
    assert.deepEqual([lines[0].used, lines[0].basis], ["first", "second_unusable"]);
    const good = pairing({ second, choose });
    good.pair.observe(good.first);
    await good.pair.settle(true, () => true);
    assert.deepEqual([lines[1].used, lines[1].basis], ["second", "decision"]);
  } finally { console.info = savedInfo; }
  const gone = pairing({ second, secondMs: 300, choose });
  gone.pair.observe(gone.first);
  await wait(20);
  gone.pair.abandon();
  await wait(700);
  assert.equal(gone.seen.aborted, true);
  assert.equal(gone.seen.choose, 0, "放弃以后不再问选稿");
});

const { fetchWithConnectTimeout } = await lib("diagnosis-api");
await check("4.3 停掉第二稿时真断开上游：拿到响应头以后中止仍传到网络，没写完的不进记忆；其余调用口径不变（断开只是不再读，写完照样进记忆）", async () => {
  process.env.CDSS_MODEL_CALL_MEMO = "true";
  resetModelCallMemoForTests();
  const saved = globalThis.fetch, sent = [];
  const chunk = (text, finish = null) => new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: finish }] })}\n\n`);
  globalThis.fetch = async (_url, init) => {
    sent.push(init.signal);
    let count = 0, timer;
    const stream = new ReadableStream({ start(controller) {
      timer = setInterval(() => {
        count += 1;
        if (count < 12) { controller.enqueue(chunk("字")); return; }
        clearInterval(timer); controller.enqueue(chunk("", "stop")); controller.enqueue(new TextEncoder().encode("data: [DONE]\n\n")); controller.close();
      }, 25);
      init.signal.addEventListener("abort", () => { clearInterval(timer); try { controller.error(init.signal.reason); } catch { /* 已写完 */ } }, { once: true });
    }, cancel() { clearInterval(timer); } });
    return new Response(stream, { headers: { "content-type": "text/event-stream" } });
  };
  const call = (content, options) => runWithModelCallMemo({}, async () => {
    const controller = new AbortController();
    const response = await fetchWithConnectTimeout("https://api.deepseek.com/v1/chat/completions", { method: "POST", body: JSON.stringify({ model: "deepseek-flash", messages: [{ role: "user", content }], stream: true }) }, controller, undefined, 5_000, options);
    const reader = response.body.getReader();
    await reader.read();
    controller.abort();
    await reader.cancel().catch(() => undefined);
    await wait(500);
  });
  try {
    await call("第二稿", { stopBodyOnAbort: true });
    assert.equal(sent[0].aborted, true, "中止传到网络");
    await call("第二稿", { stopBodyOnAbort: true });
    assert.equal(sent.length, 2, "没写完的没有进记忆，再来要重写");
    await call("第一稿");
    assert.equal(sent[2].aborted, false, "缺省不断开");
    await call("第一稿");
    assert.equal(sent.length, 3, "写完的进了记忆，再来直接回放");
  } finally { globalThis.fetch = saved; process.env.CDSS_MODEL_CALL_MEMO = "false"; resetModelCallMemoForTests(); }
});

process.stdout.write(`r1114 draft pair: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
