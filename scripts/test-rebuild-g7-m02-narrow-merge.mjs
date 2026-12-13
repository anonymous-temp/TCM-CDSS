// 重做 G7（2026-12-13）：模型写的追问题，重复核对与单问点核对合成一次调用（v2 缺省；v1 仍各发一次）。
// 只加载窄核对模块（不加载路由与教材表），单进程、模型全部打桩（不外联）。
// 用法：JITI_FS_CACHE=false node scripts/test-rebuild-g7-m02-narrow-merge.mjs
// 反证：JITI_FS_CACHE=false node scripts/test-rebuild-g7-m02-narrow-merge.mjs --counterproof
//   逐条把实现改坏（只在内存里改，不写任何文件、不复制目录），每条另起一个进程串行跑本文件的检查，必须变红；第一条不改，必须全过。
// scripts/test-rebuild-g7-m02-call-budget.mjs 末尾也跑这里的检查（同一个闸门套件，路由级的检查在那边）。
//
// 这里核的是：① v1（及 v2 显式 separate）发出的请求与 ad25ae3d 逐字节一致；② 合并后每道模型题少一次调用，
// 账本（model_task 遥测）照记在 question 阶段；③ 同一组「模型判断」在两种发法下删题结果相同（正例与反例）；
// ④ 合并调用的输出缺字段、写错字段、不是 JSON、上游报错、断网、超时，都照常出题且不另补发别的调用。
// 这里核不了的：真实模型在合并提示词下的判断与分开发时是否一致（只能离线对照，见 m02-call-budget.ts）。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";

const MODEL_ENV = {
  AI_TEXT_PROVIDER: "openai-compatible",
  OPENAI_API_KEY: "test-key",
  OPENAI_BASE_URL: "https://api.deepseek.com",
  OPENAI_MODEL: "deepseek-flash",
  CONTROLLED_TERMINOLOGY_MODEL: "deepseek-flash",
  CDSS_MODEL_CALL_MEMO: "false",
};
const SWITCHES = [
  "CDSS_PIPELINE", "CDSS_M02_NARROW_CHECKS", "CDSS_M02_QUESTION_SINGLE_POINT_CHECK",
  "CDSS_M02_QUESTION_REDUNDANCY_CHECK", "CDSS_M02_OPTION_OVERLAP_CHECK", "CDSS_SMALL_TASK_MEMO",
];

// v1（分开发）请求的系统提示词摘要，取自改动前（ad25ae3d）同一组输入实际发出的请求。提示词是 v1 行为的一部分：
// 摘要变了就是 v1 变了（判据正文与合并发送共用一份，改合并那边的判据也会动到这里）。
const V1_SYSTEM_SHA = {
  single: "75fc11d885573ec1d4c0fa03",
  record: "10d8caf273653e9fe1620de3",
  recordYoungChild: "943c044a02b7da81420fef30",
  recordTrend: "2838c738147abdcc6858acdf",
  recordServerOwned: "f00cad28ad53f16a79570f76",
};

const START = "<!-- DIAGNOSIS_JSON_START -->";
const END = "<!-- DIAGNOSIS_JSON_END -->";
const sha = (text) => createHash("sha256").update(text).digest("hex").slice(0, 24);
const option = (id, value) => ({ id, label: value, answer: value, kind: "clinical_fact", recordValue: value });
const question = (stem, a, b, id = "q1") => ({
  id, question: stem, reason: "两种情况对应不同证型，用方不同。", targetField: "xianbingshi", decisionBranch: "syndrome",
  expectedDecisionImpact: "区分两种候选证型。", informationGain: 0.7, sourceEvidence: [],
  options: [option("a", a), option("b", b), { id: "unknown", label: "本次未取得", answer: "本次未取得该信息", kind: "unknown" }],
});
const envelope = (...questions) => [START, JSON.stringify({ m02Plan: {
  schemaVersion: "tcm-cdss-m02-plan-v1", decision: "ask", rationale: "需要一条区分证型的事实。", questions,
} }), END].join("\n");
const completion = (payload) => new Response(JSON.stringify({
  id: "t", object: "chat.completion", model: "deepseek-flash",
  choices: [{ index: 0, message: { role: "assistant", content: typeof payload === "string" ? payload : JSON.stringify(payload) }, finish_reason: "stop" }],
  usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
}), { headers: { "content-type": "application/json" } });

const CLEAN_RECORD = { verdict: "not_answered", quotes: [], reason: "", stemClaim: null, unobservablePoint: null, optionValues: [] };
const SINGLE = { verdict: "single", points: [] };
const STEM = "胃痛时对冷热的反应更接近哪一种？";
const RECORD = "胃痛3天，进食生冷后加重，大便溏。";
const COLD_HOT = envelope(question(STEM, "得温痛减、遇寒加重", "得温不减、遇热反加重"));
const COMPOUND_STEM = "口渴和大便情况怎样？";
const COMPOUND = envelope(question(COMPOUND_STEM, "口渴喜冷饮、大便干", "口不渴、大便溏"));
const SEPARATE = { CDSS_PIPELINE: "v2", CDSS_M02_NARROW_CHECKS: "separate" };
const MERGED = { CDSS_PIPELINE: "v2" };

/**
 * 跑一遍检查。modules 可注入已加载（或已改坏）的模块，反证用；缺省从源码加载。
 * 返回失败条数；直接运行本文件时按失败条数退出。
 */
export async function runNarrowMergeChecks({ jiti, check, modules } = {}) {
  const load = jiti || createJiti(import.meta.url, {
    alias: { "@": `${process.cwd()}/src`, "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js` },
  });
  let failures = 0;
  const run = check || (async (name, body) => {
    try {
      await body();
      console.log(`✓ ${name}`);
    } catch (error) {
      failures += 1;
      console.error(`✗ ${name}\n  ${error instanceof Error ? error.stack || error.message : String(error)}`);
    }
  });

  const savedEnv = Object.fromEntries([...Object.keys(MODEL_ENV), ...SWITCHES].map((key) => [key, process.env[key]]));
  Object.assign(process.env, MODEL_ENV);
  const budget = modules?.budget || await load.import("../src/lib/m02-call-budget.ts");
  const redundancy = modules?.redundancy || await load.import("../src/lib/m02-question-redundancy.server.ts");
  const memo = modules?.memo || await load.import("../src/lib/small-task-memo.server.ts");
  const moduleSource = readFileSync("src/lib/m02-question-redundancy.server.ts", "utf8");

  const withEnv = async (values, body) => {
    const saved = Object.fromEntries(SWITCHES.map((key) => [key, process.env[key]]));
    for (const key of SWITCHES) delete process.env[key];
    Object.assign(process.env, { CDSS_SMALL_TASK_MEMO: "false" }, values);
    try {
      return await body();
    } finally {
      for (const key of SWITCHES) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
      }
    }
  };

  /**
   * 桩模型。judge.record(input) 给重复核对那几项的判断，judge.stem(题干) 给单问点的判断——两种发法用同一组判断：
   * 分开发时各回各的，合并发送时拼在一份输出里（单问点写进 stemVerdict / points）。judge.reply(kind, input) 可整体改写某次回复
   *（返回 Response 原样下发，返回 Error 抛出，返回字符串当作模型原文）。每次请求记 kind、请求体与用户载荷。
   */
  const call = async (env, { content, record = RECORD, owned = "", context, entry = "questionIdsFailingNarrowChecks" }, judge = {}) => {
    const calls = [];
    const events = [];
    const savedFetch = globalThis.fetch;
    const savedInfo = console.info;
    globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(init.body);
      const system = body.messages?.[0]?.content || "";
      const input = JSON.parse(body.messages?.[1]?.content || "{}");
      const kind = system.includes('"stemVerdict"') ? "merged"
        : system.includes("追问题与病历的重复核对器") ? "record"
          : system.includes("追问题题干的核对器") ? "single" : "other";
      calls.push({ kind, body, system, input, signal: init.signal });
      const custom = judge.reply?.(kind, input, init);
      if (custom instanceof Response) return custom;
      if (custom instanceof Error) throw custom;
      if (custom && typeof custom.then === "function") return custom;
      if (custom !== undefined) return completion(custom);
      const recordPart = judge.record ? judge.record(input) : CLEAN_RECORD;
      const stemPart = judge.stem ? judge.stem(input.question) : SINGLE;
      if (kind === "single") return completion(stemPart);
      if (kind === "merged") return completion({ ...recordPart, stemVerdict: stemPart.verdict, points: stemPart.points });
      return completion(recordPart);
    };
    console.info = (...args) => {
      if (args[0] === "[tcm-cdss:telemetry] model_task") events.push(args[1]);
    };
    try {
      const removed = await withEnv(env, () => redundancy[entry](content, record, owned, undefined, context));
      return { removed, calls, events, kinds: calls.map((item) => item.kind).sort() };
    } finally {
      globalThis.fetch = savedFetch;
      console.info = savedInfo;
    }
  };
  const compoundJudge = (points = ["口渴", "大便"]) => ({ stem: () => ({ verdict: "compound", points }) });
  const answeredJudge = (quotes = ["进食生冷后加重"], verdict = "answered") => ({ record: () => ({ ...CLEAN_RECORD, verdict, quotes, reason: "病历已写" }) });

  try {
    // ---------- 1 开关 ----------
    await run("N1.1 开关：v1 缺省 separate、v2 缺省 merged；显式值两边都可覆盖；认不得的值按所在管线的缺省走", () => {
      assert.equal(budget.m02NarrowCheckMode({}), "separate");
      assert.equal(budget.m02NarrowCheckMode({ CDSS_PIPELINE: "v1" }), "separate");
      assert.equal(budget.m02NarrowCheckMode({ CDSS_PIPELINE: "v2" }), "merged");
      assert.equal(budget.m02NarrowCheckMode({ CDSS_PIPELINE: "v2", CDSS_M02_NARROW_CHECKS: "separate" }), "separate");
      assert.equal(budget.m02NarrowCheckMode({ CDSS_PIPELINE: "v1", CDSS_M02_NARROW_CHECKS: "merged" }), "merged");
      assert.equal(budget.m02NarrowCheckMode({ CDSS_M02_NARROW_CHECKS: " Merged " }), "merged");
      assert.equal(budget.m02NarrowCheckMode({ CDSS_M02_NARROW_CHECKS: "true" }), "separate");
      assert.equal(budget.m02NarrowCheckMode({ CDSS_PIPELINE: "v2", CDSS_M02_NARROW_CHECKS: "true" }), "merged");
    });

    // ---------- 2 v1 与显式 separate：原调用不变 ----------
    await run("N2.1 v1 缺省、未设管线、v2 显式 separate：模型题仍发两次，系统提示词与改动前逐字节一致，单问点只给题干，输出额度不变", async () => {
      for (const env of [{ CDSS_PIPELINE: "v1" }, {}, SEPARATE]) {
        const out = await call(env, { content: COLD_HOT });
        assert.deepEqual(out.kinds, ["record", "single"], JSON.stringify(env));
        const single = out.calls.find((item) => item.kind === "single");
        const record = out.calls.find((item) => item.kind === "record");
        assert.equal(sha(single.system), V1_SYSTEM_SHA.single);
        assert.equal(sha(record.system), V1_SYSTEM_SHA.record);
        assert.deepEqual(Object.keys(single.input), ["question"]);
        assert.deepEqual(Object.keys(record.input), ["record", "question", "options"]);
        assert.equal(single.body.max_tokens, 120);
        assert.equal(record.body.max_tokens, 340);
        for (const item of out.calls) {
          assert.equal(item.body.temperature, 0);
          assert.equal(item.body.stream, false);
          assert.deepEqual(item.body.response_format, { type: "json_object" });
          assert.ok(!item.system.includes("stemVerdict"), "分开发的请求里不出现合并字段");
        }
      }
    });
    await run("N2.2 v1：低龄、趋势题、服务端自有题三种请求的系统提示词同样逐字节不变；服务端自有题只发重复核对", async () => {
      const young = await call({ CDSS_PIPELINE: "v1" }, { content: COLD_HOT, context: { youngChild: "infant" } });
      assert.equal(sha(young.calls.find((item) => item.kind === "record").system), V1_SYSTEM_SHA.recordYoungChild);
      const trend = await call({ CDSS_PIPELINE: "v1" }, { content: COLD_HOT, context: { trendQuestion: STEM } });
      const trendRecord = trend.calls.find((item) => item.kind === "record");
      assert.equal(sha(trendRecord.system), V1_SYSTEM_SHA.recordTrend);
      assert.equal(trendRecord.body.max_tokens, 280);
      const owned = await call({ CDSS_PIPELINE: "v1" }, { content: COLD_HOT, owned: COLD_HOT });
      assert.deepEqual(owned.kinds, ["record"]);
      assert.equal(sha(owned.calls[0].system), V1_SYSTEM_SHA.recordServerOwned);
      assert.equal(owned.calls[0].body.max_tokens, 280);
    });
    await run("N2.3 v1 账本：两次调用各记一条，任务名与阶段不变", async () => {
      const out = await call({ CDSS_PIPELINE: "v1" }, { content: COLD_HOT });
      assert.deepEqual(out.events.map((event) => event.task).sort(), ["m02_question_redundancy", "m02_question_single_point"]);
      assert.ok(out.events.every((event) => event.stage === "question"));
    });
    await run("N2.4 旧导出 questionIdsFailingRecordCheck 在 v2 下也只发重复核对（不带单问点），返回形状不变", async () => {
      const out = await call(MERGED, { content: COMPOUND, entry: "questionIdsFailingRecordCheck" }, compoundJudge());
      assert.deepEqual(out.kinds, ["record"]);
      assert.equal(sha(out.calls[0].system), V1_SYSTEM_SHA.record);
      assert.deepEqual(out.removed, { repeating: [], overlapping: [], unsuitable: [] });
    });

    // ---------- 3 合并请求的形状 ----------
    await run("N3.1 v2 缺省：一次调用；重复核对各条原样在前，单问点判据原样接在后面（同一份正文），只多一段引言和两个输出字段；病历与题目载荷不变", async () => {
      const separate = await call(SEPARATE, { content: COLD_HOT });
      const merged = await call(MERGED, { content: COLD_HOT });
      assert.deepEqual(merged.kinds, ["merged"]);
      const recordCall = separate.calls.find((item) => item.kind === "record");
      const recordLines = recordCall.system.split("\n");
      const singleLines = separate.calls.find((item) => item.kind === "single").system.split("\n");
      const mergedCall = merged.calls[0];
      const mergedLines = mergedCall.system.split("\n");
      assert.deepEqual(mergedLines.slice(0, recordLines.length - 1), recordLines.slice(0, -1), "重复核对的规则逐行不变且在最前");
      assert.deepEqual(mergedLines.slice(recordLines.length, -1), singleLines.slice(1, -1), "单问点判据逐行取自同一份正文");
      const intro = mergedLines[recordLines.length - 1];
      assert.ok(intro.includes("stemVerdict") && intro.includes("只看 question") && intro.includes("不看 options"), intro);
      assert.ok(!mergedCall.system.includes("追问题题干的核对器"), "合并提示词不带单独调用的身份句");
      const recordFormat = recordLines.at(-1);
      assert.equal(mergedLines.at(-1), `${recordFormat.slice(0, -1)},"stemVerdict":"compound|single","points":[]}`, "单问点两个字段排在全部输出字段之后");
      assert.equal(mergedCall.body.messages[1].content, recordCall.body.messages[1].content, "用户载荷与分开发的重复核对逐字相同");
      assert.equal(mergedCall.body.max_tokens, 340 + 120, "输出额度是两次调用之和");
      const rest = (body) => Object.fromEntries(Object.entries(body).filter(([key]) => key !== "messages" && key !== "max_tokens"));
      assert.deepEqual(rest(mergedCall.body), rest(recordCall.body), "模型、温度、JSON 模式等其余参数不变");
    });
    await run("N3.2 合并请求随情形带上原有的附加规则：低龄、趋势题、关闭选项同值时各自照旧，只是多了单问点一项", async () => {
      const young = await call(MERGED, { content: COLD_HOT, context: { youngChild: "infant" } });
      assert.deepEqual(young.kinds, ["merged"]);
      assert.ok(young.calls[0].system.includes("unobservablePoint 逐字复制题干里问到的不可观察内容"));
      assert.equal(young.calls[0].input.youngChild, "infant");
      const trend = await call(MERGED, { content: COLD_HOT, context: { trendQuestion: STEM } });
      assert.deepEqual(trend.kinds, ["merged"]);
      assert.ok(trend.calls[0].system.includes("趋势题：题干问某一情况近来有没有加重"));
      assert.equal(trend.calls[0].body.max_tokens, 280 + 120);
      const noOverlap = await call({ ...MERGED, CDSS_M02_OPTION_OVERLAP_CHECK: "false" }, { content: COLD_HOT });
      assert.deepEqual(noOverlap.kinds, ["merged"]);
      assert.ok(!noOverlap.calls[0].system.includes("optionValues") && noOverlap.calls[0].system.includes('"stemVerdict"'));
      assert.equal(noOverlap.calls[0].body.max_tokens, 280 + 120);
    });
    await run("N3.3 单问点判据在源码里只有一份（合并发送不另抄一遍）", () => {
      for (const marker of ['"- compound：', '"- single：', '"对象数的判法：', '"拿不准时判 single。"']) {
        assert.equal(moduleSource.split(marker).length - 1, 1, `${marker} 应只出现一次`);
      }
      assert.ok(moduleSource.includes("...(withStemPoint ? [MERGED_SINGLE_POINT_INTRO, ...SINGLE_POINT_RULES] : [])"));
    });

    // ---------- 4 调用实际减量 ----------
    await run("N4.1 一道模型题 2→1 次，两道 4→2 次；账本每次调用记一条、都在 question 阶段，合并调用有自己的任务名", async () => {
      const two = envelope(question(STEM, "得温痛减、遇寒加重", "得温不减、遇热反加重"), question("大便性状如何？", "偏稀", "偏干", "q2"));
      for (const [content, separateCalls, mergedCalls] of [[COLD_HOT, 2, 1], [two, 4, 2]]) {
        const separate = await call(SEPARATE, { content });
        const merged = await call(MERGED, { content });
        assert.equal(separate.calls.length, separateCalls);
        assert.equal(merged.calls.length, mergedCalls);
        assert.equal(separate.events.length, separateCalls, "账本条数 = 实际发出的调用数");
        assert.equal(merged.events.length, mergedCalls, "合并后的调用没有漏记");
        assert.ok([...separate.events, ...merged.events].every((event) => event.stage === "question" && event.outcome === "ok"));
        assert.deepEqual([...new Set(merged.events.map((event) => event.task))], ["m02_question_narrow_merged"]);
        assert.deepEqual(merged.removed, separate.removed);
      }
    });
    await run("N4.2 服务端自有题（兜底题、急症处置题）本来只发一次：两种发法的请求逐字节相同；已答过的题两种发法都不发请求", async () => {
      const separate = await call(SEPARATE, { content: COLD_HOT, owned: COLD_HOT });
      const merged = await call(MERGED, { content: COLD_HOT, owned: COLD_HOT });
      assert.deepEqual(merged.kinds, ["record"]);
      assert.deepEqual(merged.calls[0].body, separate.calls[0].body);
      assert.deepEqual(merged.events.map((event) => event.task), ["m02_question_redundancy"]);
      const context = { previousAnswers: [{ question: STEM, answer: "得温痛减" }] };
      for (const env of [SEPARATE, MERGED]) {
        const out = await call(env, { content: COLD_HOT, context });
        assert.equal(out.calls.length, 0);
        assert.deepEqual(out.removed, ["q1"]);
      }
    });
    await run("N4.3 一份计划里一道模型题、一道服务端自有题：3→2 次（模型题合并，服务端题照旧）", async () => {
      const ownedQuestion = question("最近有没有加重？", "近来加重", "没有加重", "q2");
      const content = envelope(question(STEM, "得温痛减、遇寒加重", "得温不减、遇热反加重"), ownedQuestion);
      const owned = envelope(ownedQuestion);
      const separate = await call(SEPARATE, { content, owned });
      const merged = await call(MERGED, { content, owned });
      assert.deepEqual(separate.kinds, ["record", "record", "single"]);
      assert.deepEqual(merged.kinds, ["merged", "record"]);
      assert.equal(merged.calls.find((item) => item.kind === "merged").input.question, STEM);
      assert.equal(merged.calls.find((item) => item.kind === "record").input.question, "最近有没有加重？");
    });

    // ---------- 5 同一组判断，两种发法删题结果相同（正例与反例） ----------
    const warm = envelope(question(STEM, "得温痛减、遇寒加重", "喜温喜按、空腹痛甚"));
    const knee = (stem) => envelope(question(stem, "下楼时加重", "下楼时不加重"));
    const twoQuestions = envelope(question(STEM, "得温痛减、遇寒加重", "得温不减、遇热反加重"), question(COMPOUND_STEM, "口渴喜冷饮、大便干", "口不渴、大便溏", "q2"));
    const parity = [
      ["判断都没问题：题照出", { content: COLD_HOT }, {}, []],
      ["病历已写明且引文逐字：删", { content: COLD_HOT }, answeredJudge(), ["q1"]],
      ["判 partly 且引文逐字：删", { content: COLD_HOT }, answeredJudge(["大便溏"], "partly"), ["q1"]],
      ["判已写明但引文不在病历里：不删", { content: COLD_HOT }, answeredJudge(["受凉后疼痛加重"]), []],
      ["并问两件事、两段都逐字在题干里：删", { content: COMPOUND }, compoundJudge(), ["q1"]],
      ["判 compound 但有一段不在题干里：不删", { content: COMPOUND }, compoundJudge(["口干", "大便"]), []],
      ["判 compound 但只给一段：不删", { content: COMPOUND }, compoundJudge(["口渴"]), []],
      ["判 compound 但两段互相包含：不删", { content: COMPOUND }, compoundJudge(["大便情况", "大便"]), []],
      ["判 single 却附了两段：不删", { content: COMPOUND }, { stem: () => ({ verdict: "single", points: ["口渴", "大便"] }) }, []],
      ["两个选项同向取值：删", { content: warm }, { record: () => ({ ...CLEAN_RECORD, optionValues: ["得温痛减", "喜温"] }) }, ["q1"]],
      ["两个选项取相反值：不删", { content: COLD_HOT }, { record: () => ({ ...CLEAN_RECORD, optionValues: ["得温痛减", "得温不减"] }) }, []],
      ["题干改写了病历原话：删", { content: knee("膝关节刺痛是否随下楼加重？"), record: "膝关节隐隐作痛3周。" }, { record: () => ({ ...CLEAN_RECORD, stemClaim: "膝关节刺痛" }) }, ["q1"]],
      ["题干用的是病历原话：不删", { content: knee("膝关节隐隐作痛是否随下楼加重？"), record: "膝关节隐隐作痛3周。" }, { record: () => ({ ...CLEAN_RECORD, stemClaim: "膝关节隐隐作痛" }) }, []],
      ["低龄患儿被问自己说不出的感受：删", { content: envelope(question("宝宝有没有觉得嗓子痛？", "有", "没有")), record: "发热1天。", context: { youngChild: "infant" } }, { record: () => ({ ...CLEAN_RECORD, unobservablePoint: "觉得嗓子痛" }) }, ["q1"]],
      ["同样的回复、不是低龄患儿：不删", { content: envelope(question("宝宝有没有觉得嗓子痛？", "有", "没有")), record: "发热1天。" }, { record: () => ({ ...CLEAN_RECORD, unobservablePoint: "觉得嗓子痛" }) }, []],
      ["既重复病历又并问两件事：题号只出现一次", { content: COMPOUND, record: "口渴喜冷饮，大便干3天。" }, { ...answeredJudge(["口渴喜冷饮"]), ...compoundJudge() }, ["q1"]],
      ["两道题各中一项：先重复、后并问（与分开发的顺序相同）", { content: twoQuestions }, { record: (input) => input.question === STEM ? answeredJudge().record() : CLEAN_RECORD, stem: (stem) => stem === COMPOUND_STEM ? { verdict: "compound", points: ["口渴", "大便"] } : SINGLE }, ["q1", "q2"]],
      ["两道题各中一项、反过来：仍是先重复、后并问", { content: twoQuestions, record: "口渴喜冷饮，大便干3天。" }, { record: (input) => input.question === COMPOUND_STEM ? answeredJudge(["大便干3天"]).record() : CLEAN_RECORD, stem: (stem) => stem === STEM ? { verdict: "compound", points: ["冷热", "反应"] } : SINGLE }, ["q2", "q1"]],
    ];
    for (const [name, args, judge, expected] of parity) {
      await run(`N5 ${name}`, async () => {
        const separate = await call(SEPARATE, args, judge);
        const merged = await call(MERGED, args, judge);
        assert.deepEqual(separate.removed, expected, "分开发（基线）");
        assert.deepEqual(merged.removed, expected, "合并发送");
        assert.ok(merged.calls.every((item) => item.kind === "merged"), "合并发送没有另发单问点调用");
        assert.ok(merged.calls.length < separate.calls.length);
      });
    }

    // ---------- 6 合并调用证据不全、出错：照常出题，不另补发 ----------
    await run("N6.1 输出缺 stemVerdict / points（老形状）：并问不凭空成立，重复核对那几项照常生效", async () => {
      const oldShape = (recordPart) => ({ reply: (kind) => kind === "merged" ? recordPart : undefined });
      assert.deepEqual((await call(MERGED, { content: COMPOUND }, oldShape(CLEAN_RECORD))).removed, []);
      const answered = await call(MERGED, { content: COLD_HOT }, oldShape({ ...CLEAN_RECORD, verdict: "answered", quotes: ["进食生冷后加重"] }));
      assert.deepEqual(answered.removed, ["q1"]);
      assert.deepEqual(answered.kinds, ["merged"]);
    });
    await run("N6.2 结论写错了字段、points 形状不对：都按一个问点处理", async () => {
      const twoPoints = ["口渴", "大便"];
      for (const payload of [
        { ...CLEAN_RECORD, verdict: "compound", points: twoPoints },
        { ...CLEAN_RECORD, stemVerdict: "compound" },
        { ...CLEAN_RECORD, stemVerdict: "compound", points: "口渴、大便" },
        { ...CLEAN_RECORD, stemVerdict: "compound", points: ["口渴", "大便", "情况"] },
        { ...CLEAN_RECORD, stemVerdict: "COMPOUND", points: twoPoints },
        { ...CLEAN_RECORD, stemVerdict: ["compound"], points: twoPoints },
      ]) {
        const out = await call(MERGED, { content: COMPOUND }, { reply: (kind) => kind === "merged" ? payload : undefined });
        assert.deepEqual(out.removed, [], JSON.stringify(payload));
        assert.deepEqual(out.kinds, ["merged"]);
      }
      const control = await call(MERGED, { content: COMPOUND }, { reply: (kind) => kind === "merged" ? { ...CLEAN_RECORD, stemVerdict: "compound", points: twoPoints } : undefined });
      assert.deepEqual(control.removed, ["q1"], "对照：字段与形状都对时删题");
    });
    await run("N6.3 mergedOutputAsksTwoThings：只认 stemVerdict=compound 且两段逐字在题干里、互不包含", () => {
      const judge = (payload) => redundancy.mergedOutputAsksTwoThings(typeof payload === "string" ? payload : JSON.stringify(payload), COMPOUND_STEM);
      assert.equal(judge({ stemVerdict: "compound", points: ["口渴", "大便"] }), true);
      assert.equal(judge({ verdict: "partly", quotes: ["x"], stemVerdict: "compound", points: ["口渴", "大便"] }), true, "与重复核对的 verdict 互不干扰");
      assert.equal(judge({ stemVerdict: "single", points: ["口渴", "大便"] }), false);
      assert.equal(judge({ verdict: "compound", points: ["口渴", "大便"] }), false, "verdict 是重复核对的字段");
      assert.equal(judge({ stemVerdict: "compound", points: ["口渴", "小便"] }), false);
      assert.equal(judge({ stemVerdict: "compound", points: ["口渴和大便", "大便"] }), false);
      assert.equal(judge([{ stemVerdict: "compound", points: ["口渴", "大便"] }]), false);
      assert.equal(judge("不是JSON"), false);
      assert.equal(judge(""), false);
      assert.equal(redundancy.mergedOutputAsksTwoThings(undefined, COMPOUND_STEM), false);
      assert.equal(redundancy.mergedOutputAsksTwoThings({ stemVerdict: "compound", points: ["口渴", "大便"] }, COMPOUND_STEM), false, "只收模型原文字符串");
    });
    await run("N6.4 输出不是 JSON、为空：两项都按没问题放行，只发了这一次", async () => {
      for (const raw of ["不是JSON", "   ", "{\"verdict\":"]) {
        const out = await call(MERGED, { content: COMPOUND }, { reply: (kind) => kind === "merged" ? raw : undefined });
        assert.deepEqual(out.removed, [], raw);
        assert.deepEqual(out.kinds, ["merged"]);
      }
    });
    await run("N6.5 上游报错（400）：照常出题；没有改发单问点或重复核对去补（费用不挪到别处），账本记一条 error", async () => {
      const out = await call(MERGED, { content: COMPOUND }, { ...compoundJudge(), reply: (kind) => kind === "merged" ? new Response("{}", { status: 400 }) : undefined });
      assert.deepEqual(out.removed, []);
      assert.deepEqual(out.kinds, ["merged"]);
      assert.deepEqual(out.events.map((event) => [event.task, event.stage, event.outcome]), [["m02_question_narrow_merged", "question", "error"]]);
    });
    await run("N6.6 断网（fetch 抛错）：照常出题；每次尝试都是同一个合并请求，没有别的调用", async () => {
      const out = await call(MERGED, { content: COMPOUND }, { ...compoundJudge(), reply: (kind) => kind === "merged" ? new TypeError("fetch failed") : undefined });
      assert.deepEqual(out.removed, []);
      assert.ok(out.calls.length >= 1 && out.calls.every((item) => item.kind === "merged"));
      assert.equal(new Set(out.calls.map((item) => JSON.stringify(item.body))).size, 1);
    });
    await run("N6.7 超时：到点放弃并照常出题，没有别的调用", async () => {
      const startedAt = Date.now();
      const out = await call(MERGED, { content: COMPOUND }, { ...compoundJudge(), reply: (kind, _input, init) => kind === "merged"
        ? new Promise((_resolve, reject) => init.signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })), { once: true }))
        : undefined });
      assert.deepEqual(out.removed, []);
      assert.deepEqual(out.kinds, ["merged"]);
      assert.ok(Date.now() - startedAt < 11_000, "超时上限 10 秒以内");
    });
    await run("N6.8 失败的结果不进小任务缓存，下次照常发；模型确实作答的结果才缓存", async () => {
      memo.resetSmallTaskMemoForTests();
      const env = { ...MERGED, CDSS_SMALL_TASK_MEMO: "true" };
      const failed = await call(env, { content: COMPOUND }, { reply: (kind) => kind === "merged" ? new Response("{}", { status: 400 }) : undefined });
      assert.deepEqual(failed.removed, []);
      const answered = await call(env, { content: COMPOUND }, compoundJudge());
      assert.equal(answered.calls.length, 1, "失败没有被缓存：重新发了一次");
      assert.deepEqual(answered.removed, ["q1"]);
      const replayed = await call(env, { content: COMPOUND }, {});
      assert.equal(replayed.calls.length, 0, "成功结果命中缓存");
      assert.deepEqual(replayed.removed, ["q1"]);
      memo.resetSmallTaskMemoForTests();
    });

    // ---------- 7 与原有子开关的组合 ----------
    await run("N7.1 关掉单问点核对：没有可合并的，只发重复核对，请求与分开发时逐字节相同", async () => {
      const off = { CDSS_M02_QUESTION_SINGLE_POINT_CHECK: "false" };
      const separate = await call({ ...SEPARATE, ...off }, { content: COMPOUND }, compoundJudge());
      const merged = await call({ ...MERGED, ...off }, { content: COMPOUND }, compoundJudge());
      assert.deepEqual(merged.kinds, ["record"]);
      assert.deepEqual(merged.calls[0].body, separate.calls[0].body);
      assert.deepEqual(merged.removed, []);
    });
    await run("N7.2 关掉重复核对：只发单问点（只给题干），并问的题照删", async () => {
      const off = { CDSS_M02_QUESTION_REDUNDANCY_CHECK: "false" };
      const separate = await call({ ...SEPARATE, ...off }, { content: COMPOUND }, compoundJudge());
      const merged = await call({ ...MERGED, ...off }, { content: COMPOUND }, compoundJudge());
      assert.deepEqual(merged.kinds, ["single"]);
      assert.deepEqual(merged.calls[0].body, separate.calls[0].body);
      assert.deepEqual(merged.removed, ["q1"]);
    });
    await run("N7.3 没有病历文本可核：模型题仍发单问点（不因合并丢掉这一项）；服务端自有题不发任何请求", async () => {
      const separate = await call(SEPARATE, { content: COMPOUND, record: "  " }, compoundJudge());
      const merged = await call(MERGED, { content: COMPOUND, record: "  " }, compoundJudge());
      assert.deepEqual(merged.kinds, ["single"]);
      assert.deepEqual(merged.calls[0].body, separate.calls[0].body);
      assert.deepEqual(merged.removed, ["q1"]);
      const owned = await call(MERGED, { content: COMPOUND, record: "  ", owned: COMPOUND }, compoundJudge());
      assert.equal(owned.calls.length, 0);
      assert.deepEqual(owned.removed, []);
    });
    await run("N7.4 服务端自有题不做单问点核对：桩模型把它判成并问，两种发法都不删", async () => {
      for (const env of [SEPARATE, MERGED]) {
        const out = await call(env, { content: COMPOUND, owned: COMPOUND }, { reply: () => ({ ...CLEAN_RECORD, verdict: "not_answered", stemVerdict: "compound", points: ["口渴", "大便"] }) });
        assert.deepEqual(out.kinds, ["record"]);
        assert.deepEqual(out.removed, []);
      }
    });
  } finally {
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
  return failures;
}

// 反证用的改坏点：[名称, 文件, 原文（须在文件里恰好出现一次）, 改成]。
const BUDGET_FILE = "src/lib/m02-call-budget.ts";
const NARROW_FILE = "src/lib/m02-question-redundancy.server.ts";
const MERGED_BRANCH = `if (m02NarrowCheckMode() === "merged" && enabled() && singlePointCheckEnabled()) {`;
const MODE_DEFAULT = `return pipelineMode(env) === "v2" ? "merged" : "separate";`;
const MODE_EXPLICIT = `if (value === "separate" || value === "merged") return value;`;
const COMPOUND_FIELD = `compound: withStemPoint && mergedOutputAsksTwoThings(content, input.question),`;
const RULES_SPREAD = `...(withStemPoint ? [MERGED_SINGLE_POINT_INTRO, ...SINGLE_POINT_RULES] : []),`;
const FAILED_VALUE = `return { value: NO_RECORD_ISSUE, cacheable: false };`;
export const NARROW_MERGE_MUTATIONS = [
  ["不改（对照，必须全过）", NARROW_FILE, "", ""],
  ["v2 缺省不合并", BUDGET_FILE, MODE_DEFAULT, `return "separate";`],
  ["v1 缺省也合并（v1 被改）", BUDGET_FILE, MODE_DEFAULT, `return "merged";`],
  ["显式 separate 不生效", BUDGET_FILE, MODE_EXPLICIT, `if (value === "merged") return value;`],
  ["显式 merged 不生效", BUDGET_FILE, MODE_EXPLICIT, `if (value === "separate") return value;`],
  ["合并路径从不走", NARROW_FILE, MERGED_BRANCH, `if (false) {`],
  ["合并不看单问点开关", NARROW_FILE, MERGED_BRANCH, `if (m02NarrowCheckMode() === "merged" && enabled()) {`],
  ["合并不看重复核对开关", NARROW_FILE, MERGED_BRANCH, `if (m02NarrowCheckMode() === "merged" && singlePointCheckEnabled()) {`],
  ["v1 也走合并（v1 被改）", NARROW_FILE, MERGED_BRANCH, `if (enabled() && singlePointCheckEnabled()) {`],
  ["合并结果丢掉并问", NARROW_FILE, `...merged.unsuitable, ...merged.compound])];`, `...merged.unsuitable])];`],
  ["合并结果不去重", NARROW_FILE, `return [...new Set([...merged.repeating, ...merged.overlapping, ...merged.unsuitable, ...merged.compound])];`, `return [...merged.repeating, ...merged.overlapping, ...merged.unsuitable, ...merged.compound];`],
  ["服务端自有题也带单问点", NARROW_FILE, `const stemPoint = withStemPoint && !serverOwned;`, `const stemPoint = withStemPoint;`],
  ["没有病历文本时丢掉单问点", NARROW_FILE, `if (stemPoint && !recordText.slice(0, MAX_RECORD_CHARS).trim()) {`, `if (false) {`],
  ["合并输出不判并问", NARROW_FILE, COMPOUND_FIELD, `compound: false,`],
  ["不带单问点的调用也判并问", NARROW_FILE, COMPOUND_FIELD, `compound: mergedOutputAsksTwoThings(content, input.question),`],
  ["并问读错字段（读 verdict）", NARROW_FILE, `return questionAsksTwoThings(JSON.stringify({ verdict: stemVerdict, points }), stem);`, `return questionAsksTwoThings(content, stem);`],
  ["合并标志恒假", NARROW_FILE, `const withStemPoint = input.stemPoint === true;`, `const withStemPoint = false;`],
  ["输出额度不加", NARROW_FILE, `max_tokens: (withOptionCheck ? 340 : 280) + (withStemPoint ? SINGLE_POINT_MAX_TOKENS : 0),`, `max_tokens: (withOptionCheck ? 340 : 280),`],
  ["单问点额度改小（v1 被改）", NARROW_FILE, `const SINGLE_POINT_MAX_TOKENS = 120;`, `const SINGLE_POINT_MAX_TOKENS = 60;`],
  ["合并提示词缺引言", NARROW_FILE, RULES_SPREAD, `...(withStemPoint ? SINGLE_POINT_RULES : []),`],
  ["合并提示词缺判据", NARROW_FILE, RULES_SPREAD, `...(withStemPoint ? [MERGED_SINGLE_POINT_INTRO] : []),`],
  ["引言丢了「只看题干」", NARROW_FILE, `这一项不看 options 和 record，同一句题干配什么选项结论都一样。`, ``],
  ["输出格式缺 stemVerdict", NARROW_FILE, "${withStemPoint ? MERGED_SINGLE_POINT_FORMAT : \"\"}", ""],
  ["合并调用沿用旧任务名", NARROW_FILE, `const task = withStemPoint ? "m02_question_narrow_merged" : mode === "trend"`, `const task = mode === "trend"`],
  ["失败结果进缓存", NARROW_FILE, FAILED_VALUE, `return { value: NO_RECORD_ISSUE, cacheable: true };`],
  ["合并调用失败后改发单问点去补", NARROW_FILE, FAILED_VALUE, `return { value: { ...NO_RECORD_ISSUE, compound: withStemPoint && await questionStemAsksTwoThings({ question: input.question }) }, cacheable: false };`],
  ["改了共用判据（v1 提示词变）", NARROW_FILE, `"拿不准时判 single。",`, `"拿不准时判 compound。",`],
  ["改了单独调用的身份句（v1 提示词变）", NARROW_FILE, `"你是追问题题干的核对器，不负责评价这道题问得好不好。`, `"你是追问题题干的核对器。`],
  ["旧导出也合并", NARROW_FILE, `await recordCheckFindings(content, recordText, serverOwnedText, signal, context, false);`, `await recordCheckFindings(content, recordText, serverOwnedText, signal, context, true);`],
  ["已答过的题不删", NARROW_FILE, `return { id: question.id, ...NO_RECORD_ISSUE, repeats: true };`, `return { id: question.id, ...NO_RECORD_ISSUE, repeats: false };`],
];

/** 在内存里把第 index 条改坏点套上去，跑一遍检查；返回失败的检查编号。被改的模块用同路径求值，引用它的模块随之拿到改坏的那一份。 */
async function runMutation(index) {
  const [, file, from, to] = NARROW_MERGE_MUTATIONS[index];
  const source = readFileSync(file, "utf8");
  if (from && source.split(from).length !== 2) return undefined;
  const jiti = createJiti(import.meta.url, {
    alias: { "@": `${process.cwd()}/src`, "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js` },
  });
  const mutated = jiti.evalModule(from ? source.replace(from, to) : source, { filename: resolve(file) });
  const failed = [];
  const info = console.info;
  console.info = () => undefined;
  try {
    await runNarrowMergeChecks({
      jiti,
      modules: file === BUDGET_FILE ? { budget: mutated } : { redundancy: mutated },
      check: async (name, body) => {
        try { await body(); } catch { failed.push(name.split(" ")[0]); }
      },
    });
  } finally {
    console.info = info;
  }
  return [...new Set(failed)];
}

if (process.argv[1]?.endsWith("test-rebuild-g7-m02-narrow-merge.mjs")) {
  // 超时上限在模块加载时读一次；单独运行时取下限，超时那一条不用等满缺省的 4 秒。
  process.env.M02_QUESTION_REDUNDANCY_TIMEOUT_MS ||= "1500";
  const mutationArg = process.argv.find((arg) => arg.startsWith("--mutation="));
  if (mutationArg) {
    const index = Number(mutationArg.slice("--mutation=".length));
    const [name, , from] = NARROW_MERGE_MUTATIONS[index];
    const failed = await runMutation(index);
    const ok = failed !== undefined && (from ? failed.length > 0 : failed.length === 0);
    console.log(`${failed === undefined ? "? 改坏点不唯一或不存在" : ok ? (from ? "caught" : "ok    ") : "MISSED"} ${name}${failed?.length ? `  ${failed.join(" ")}` : ""}`);
    process.exit(ok ? 0 : 1);
  }
  if (process.argv.includes("--counterproof")) {
    let missed = 0;
    for (let index = 0; index < NARROW_MERGE_MUTATIONS.length; index += 1) {
      const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), `--mutation=${index}`], { encoding: "utf8", timeout: 120_000 });
      if (child.status !== 0) missed += 1;
      console.log((child.stdout || "").split("\n").filter((line) => /^(caught|ok|MISSED|\?)/u.test(line)).join("\n") || `MISSED ${NARROW_MERGE_MUTATIONS[index][0]}（子进程异常退出）`);
    }
    console.log(missed ? `${missed} not caught` : "all mutations caught");
    process.exit(missed ? 1 : 0);
  }
  const failures = await runNarrowMergeChecks();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
}
