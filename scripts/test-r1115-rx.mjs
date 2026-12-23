// 第一一五轮（2026-12-23）「开方与随访提速」：只改先后顺序与重复计算，交付内容逐字不变。整链打桩、不外联（scripts/lib/r1115-m04-route.mjs）。
//  A 随访作文提前算：用生产缺省开关（不设 CDSS_M04_FINAL_CONTENT），首轮写完药味与加减时就按「预测的交付处方」发作文请求；
//    随后随访路由发出的请求与它逐字相同，不另发；终稿改了药名就不命中、照常现算；开方与随访内容与关掉预取时逐字相同。
//  B 开方尾段接着预发：首轮还在写调护时，通读、逐味功效、逐条筛、最终补写按已答完的内容先发；真正执行时逐字相同才并入。
//    开／关两臂交付逐字相同、关着时的请求全部原样出现（开着时只多出猜错白发的那几份，遥测里有数）、尾段墙钟下降。
// 用法：npx jiti scripts/test-r1115-rx.mjs [--only=A1,A2] [--report]
import assert from "node:assert/strict";
import { createRig, deliveredCases, FOLLOWUP_LIFESTYLE, productionShapedEnv, stable } from "./lib/r1115-m04-route.mjs";

productionShapedEnv();
const REPORT = process.argv.includes("--report");
const ONLY = process.argv.find((arg) => arg.startsWith("--only="))?.slice(7).split(",");
const keepAlive = setInterval(() => {}, 1_000);
process.setMaxListeners(200); // 每次回放一个临时目录，退出时各自清理
const rig = await createRig();
await rig.run(rig.wireCase, { assess: false }); // 先空跑一遍：冷启动的加载与编译不算进下面的先后判断
let failures = 0;
const check = async (name, run) => {
  if (ONLY && !ONLY.some((id) => name.startsWith(`${id} `))) return;
  try { await run(); console.log(`✓ ${name}`); } catch (error) {
    failures += 1;
    console.error(`✗ ${name}\n  ${error instanceof Error ? error.stack || error.message : String(error)}`);
  }
};
const NO_DRAFT = { CDSS_M05_DRAFT_PREFETCH: "false" };
const followups = (run) => run.requests.filter((request) => request.task === "followup");
const herbNames = (run) => run.reasoning.formula.candidates[0].herbs.map((herb) => herb.name);
const herbLine = (request) => /处方药味：([^\n]*)/u.exec(request.user)?.[1];
/** 通读把「白术」的炮制写法改成 name（同一味药、剂量角色不变），终稿药名因此与预测不同。 */
const renamedByReview = (name) => (task, user) => {
  if (task !== "review") return undefined;
  const mark = "【结果草稿 JSON】";
  const draft = JSON.parse(user.slice(user.indexOf(mark) + mark.length).trim());
  return { review: [{ field: "药味", kind: "②", evidence: "白术", problem: "炮制写法" }],
    patch: { 药味: draft.药味.map((herb) => herb.药名.endsWith("白术") ? { ...herb, 药名: name } : herb) } };
};

await check("A1 生产缺省开关下，作文请求在候选方闭合之后、首轮写完之前就发出；随访路由不再另发，请求逐字相同", async () => {
  assert.equal(process.env.CDSS_M04_FINAL_CONTENT, undefined, "必须用生产缺省的终表开关");
  const timing = { pauses: [150, 400], delays: { followup: 250 } };
  const before = await rig.run(rig.wireCase, { ...timing, env: NO_DRAFT });
  const after = await rig.run(rig.wireCase, timing);
  assert.equal(followups(after).length, 1, "全程只写一次作文");
  assert.equal(followups(before).length, 1);
  const sent = followups(after)[0];
  assert.ok(sent.at >= after.stream.rows && sent.at < after.stream.done, "候选方与加减写完、首轮还在写调护时发出");
  assert.ok(sent.at < after.prescribeDone - 300 && sent.done < after.prescribeDone, "开方返回时作文已写好");
  assert.ok(followups(before)[0].at >= before.stream.done, "对照：关掉时要等首轮写完之后");
  assert.equal(sent.body, followups(before)[0].body, "提前发的就是随访会发的那一份请求");
  assert.deepEqual(rig.lookups(after), ["draft:sent", "final:cached", "signed:cached", "request:cached"]);
  assert.ok(after.assessText.includes(FOLLOWUP_LIFESTYLE), "随访用的就是这份作文");
});

await check("A2 终稿改了药名（通读换了炮制写法）：草稿那一份不命中，随访按终稿药名现算，结果与关掉预取时逐字相同", async () => {
  const reply = renamedByReview("生白术");
  const before = await rig.run(rig.wireCase, { reply, env: NO_DRAFT });
  const after = await rig.run(rig.wireCase, { reply });
  assert.ok(herbNames(after).includes("生白术"), "夹具：终稿药名确实变了");
  assert.equal(followups(after).length, 2, "草稿一份白发、终稿一份现发");
  assert.notEqual(herbLine(followups(after)[0]), herbLine(followups(after)[1]));
  assert.equal(herbLine(followups(after)[1]), herbNames(after).join("、"), "随访用的是终稿药名");
  assert.equal(followups(after)[1].body, followups(before)[0].body);
  assert.deepEqual(rig.lookups(after).slice(0, 2), ["draft:sent", "final:sent"]);
  assert.equal(stable(after.content), stable(before.content), "开方内容");
  assert.equal(stable(after.assessText), stable(before.assessText), "随访内容");
});

await check("A3 仓库夹具逐份回放：开方、随访内容与关掉预取时逐字相同；能出剂量的处方里草稿请求全部命中终稿", async () => {
  const rows = [];
  for (const item of [rig.wireCase, ...deliveredCases().map(rig.caseFrom)]) {
    const before = await rig.run(item, { env: NO_DRAFT });
    const after = await rig.run(item);
    assert.equal(stable(after.content), stable(before.content), `${item.id} 开方内容`);
    assert.equal(stable(after.assessText), stable(before.assessText), `${item.id} 随访内容`);
    if (!after.content) continue;
    rows.push({ id: item.id, hit: followups(after).length === 1, renamed: item.proposal.candidate.herbs.map((herb) => herb.name).join() !== herbNames(after).join() });
  }
  assert.ok(rows.length >= 10, `夹具太少：${rows.length}`);
  assert.ok(rows.filter((row) => row.renamed).length >= 4, "夹具里要有交付面改写药名的处方（否则测不出原文药名对不上）");
  assert.deepEqual(rows.filter((row) => !row.hit).map((row) => row.id), []);
  if (REPORT) console.log(`  命中 ${rows.filter((row) => row.hit).length}/${rows.length}，其中交付面改写过药名的 ${rows.filter((row) => row.renamed).length} 份`);
});

await check("A4 两个开关都能关掉草稿预取；模型调用记忆或加减预热关着时草稿预取照常（作文缓存是独立的）", async () => {
  for (const env of [NO_DRAFT, { CDSS_M05_PREFETCH: "false" }]) {
    const run = await rig.run(rig.wireCase, { env });
    assert.ok(!rig.lookups(run).some((entry) => entry.startsWith("draft:")), JSON.stringify(env));
    assert.ok(run.assessText.includes(FOLLOWUP_LIFESTYLE));
  }
  for (const env of [{ CDSS_MODEL_CALL_MEMO: "false" }, { CDSS_M04_ROW_WARMUP: "false" }]) {
    const run = await rig.run(rig.wireCase, { env });
    assert.equal(rig.lookups(run)[0], "draft:sent", JSON.stringify(env));
    assert.equal(followups(run).length, 1);
  }
});

// ── B 开方尾段 ────────────────────────────────────────────────────────────────
const NO_TAIL = { CDSS_M04_TAIL_WARMUP: "false" };
const row = (trigger, herbName, reason) => ({ purpose: "uncovered", trigger, herbName, dose: herbName === "砂仁" ? "3g" : "6g", indication: "脾胃气滞", reason, symptomPathogenesis: "脾虚气滞" });
const ONE_ROW = [row("餐后腹胀", "陈皮", "理气健脾")];
const TWO_ROWS = [...ONE_ROW, row("时有嗳气", "砂仁", "行气和胃")];
const authored = (rows) => (task, user) => task === "author"
  ? { findings: [], keep: (JSON.parse(user).existing || []).map((item) => item.index), drop: [], rows } : undefined;
const WRONG_CLAIM = "党参补脾益气以改善食少倦怠，白术燥湿、茯苓渗湿兼顾便溏，茯苓泄肝火，炙甘草补脾和胃。";
/** 首轮方义带一句错的功效说法，方义核对删掉它：通读、功效的首份预发落空。 */
const claimCut = { editProposal: (proposal) => { proposal.candidate.formulaAnalysis = WRONG_CLAIM; },
  reply: (task, user) => task === "claims"
    ? { claims: JSON.parse(user).analysis.includes("茯苓泄肝火") ? [{ herb: "茯苓", clause: "茯苓泄肝火", claim: "泄肝火", reason: "茯苓无此功效" }] : [] } : authored(TWO_ROWS)(task, user) };
/** 通读改了方义：按未改内容预发的功效落空。 */
const reviewEdit = { reply: (task, user) => {
  if (task !== "review") return authored(TWO_ROWS)(task, user);
  const mark = "【结果草稿 JSON】", draft = JSON.parse(user.slice(user.indexOf(mark) + mark.length).trim());
  return { review: [{ field: "方义", kind: "②", evidence: draft.方义.slice(0, 20), problem: "方义未总括" }], patch: { 方义: `${draft.方义}诸药合用，共奏健脾益气之效。` } };
} };
const of = (run, task) => run.requests.filter((request) => request.task === task);
const tailWarm = (run) => run.logs.find(([tag]) => String(tag).includes("m04_tail_warm"))?.[1];
/** before 的每份请求都原样出现在 after 里；返回 after 多出来的份数（按任务）。 */
function extraRequests(before, after, label) {
  const extra = {};
  for (const task of new Set([...Object.keys(before.byTask), ...Object.keys(after.byTask)])) {
    const left = [...(before.byTask[task] || [])];
    for (const body of after.byTask[task] || []) { const at = left.indexOf(body); if (at >= 0) left.splice(at, 1); else extra[task] = (extra[task] || 0) + 1; }
    assert.deepEqual(left, [], `${label}：关着时的 ${task} 请求在开着时没有原样出现`);
  }
  return extra;
}
/** 首轮写调护留 900ms，看哪些请求赶在首轮写完之前发出。 */
const LONG = { pauses: [30, 900] };

await check("B1 没有改动的病例：通读、功效在首轮写调护时就发出，正式执行并入同一份；交付与请求集合都与关着时逐字相同", async () => {
  const scenario = { ...LONG, reply: authored(TWO_ROWS), delays: { claims: 200 } };
  const before = await rig.run(rig.wireCase, { ...scenario, env: NO_TAIL });
  const after = await rig.run(rig.wireCase, scenario);
  assert.equal(before.reasoning.formula.modifications.length, 2, "夹具：专写的两行确实交付");
  for (const task of ["review", "functions"]) {
    assert.ok(of(before, task)[0].at >= before.stream.done, `对照：关着时 ${task} 等首轮写完`);
    assert.ok(of(after, task)[0].at < after.stream.done, `${task} 在首轮写完之前发出`);
    assert.ok(of(after, task)[0].at < of(after, "claims")[0].done, `${task} 与方义核对同时在途，不等它答完`);
  }
  assert.equal(stable(after.content), stable(before.content));
  assert.equal(stable(after.assessText), stable(before.assessText));
  assert.deepEqual(extraRequests(before, after, "B1"), {});
  assert.deepEqual(tailWarm(after), { review: { sent: 1, hit: true }, functions: { sent: 1, hit: true } });
});

await check("B2 方义核对删了一句：核完立即按新方义重发通读与功效，不等加减专写；交付逐字相同，只多出首份猜错的通读", async () => {
  const scenario = { ...LONG, ...claimCut, delays: { author: 400 } };
  const before = await rig.run(rig.wireCase, { ...scenario, env: NO_TAIL });
  const after = await rig.run(rig.wireCase, scenario);
  assert.ok(!after.reasoning.formula.candidates[0].formulaAnalysis.includes("泄肝火"), "夹具：那一句确实删了");
  assert.equal(stable(after.content), stable(before.content));
  assert.equal(of(after, "review").length, 2);
  assert.ok(of(after, "review")[1].at < of(after, "author")[0].done, "第二份通读不等专写");
  assert.equal(of(after, "review")[1].body, of(before, "review").at(-1).body, "它就是正式通读用的那一份");
  assert.deepEqual(extraRequests(before, after, "B2"), {}, "关着时同样要白发一份，开着不多");
  const warm = tailWarm(after);
  assert.equal(warm.review.hit, true); assert.equal(warm.review.sent, 2, "遥测记下发了两份（一份白发）");
  assert.equal(warm.functions.hit, true);
  assert.equal(tailWarm(before).review.hit, false, "对照：关着时正式通读要现发");
});

await check("B3 通读改了方义：预发的通读一答完就按改后的方义发功效，首轮写完时已在途；交付逐字相同", async () => {
  const scenario = { ...LONG, ...reviewEdit };
  const before = await rig.run(rig.wireCase, { ...scenario, env: NO_TAIL });
  const after = await rig.run(rig.wireCase, scenario);
  assert.match(after.reasoning.formula.candidates[0].formulaAnalysis, /共奏健脾益气之效/u, "夹具：通读的改动确实交付");
  assert.equal(stable(after.content), stable(before.content));
  const real = of(before, "functions").at(-1).body;
  assert.ok(of(after, "functions").find((request) => request.body === real).at < after.stream.done);
  assert.deepEqual(extraRequests(before, after, "B3"), {});
  assert.deepEqual([tailWarm(after).functions.hit, tailWarm(before).functions.hit], [true, false]);
});

await check("B4 专写之后不同条件仍不足两个：最终补写与逐条筛在首轮写完之前就发出，正式执行并入；交付与请求集合逐字相同", async () => {
  const scenario = { ...LONG, reply: authored(ONE_ROW) };
  const before = await rig.run(rig.wireCase, { ...scenario, env: NO_TAIL });
  const after = await rig.run(rig.wireCase, scenario);
  assert.ok(of(before, "topup").length > 0 && of(before, "decision").length > 0, "夹具：走到补写与逐条筛");
  assert.ok(of(before, "topup")[0].at >= before.stream.done);
  assert.ok(of(after, "topup")[0].at < after.stream.done, "补写提前发出");
  assert.equal(stable(after.content), stable(before.content));
  assert.deepEqual(extraRequests(before, after, "B4"), {});
  // 首轮自己写的加减、中成药不等专写就先筛（f06 首轮带四条加减）。
  const f06 = rig.caseFrom(deliveredCases().find((item) => item.id === "f06"));
  const own = { ...LONG, delays: { author: 300 }, assess: false };
  const ownBefore = await rig.run(f06, { ...own, env: NO_TAIL }), ownAfter = await rig.run(f06, own);
  assert.ok(of(ownAfter, "decision").length > 0 && of(ownAfter, "decision")[0].at < of(ownAfter, "author")[0].done, "首轮的行先筛");
  assert.ok(of(ownBefore, "decision")[0].at >= ownBefore.stream.done);
  assert.equal(stable(ownAfter.content), stable(ownBefore.content));
  assert.deepEqual(extraRequests(ownBefore, ownAfter, "B4 f06"), {}, "先筛的就是定稿要筛的那几条");
});

const timing = {};
await check("B5 带延迟的桩：方义被删、方义被通读改动两种情形，尾段（首轮写完到交付）各缩短至少 250ms，交付仍逐字相同", async () => {
  const delays = { claims: 100, author: 100, author_review: 60, review: 400, functions: 400 };
  for (const [label, scenario] of [["方义核对删句", claimCut], ["通读改方义", reviewEdit]]) {
    const best = async (env) => { // 各跑两次取最快，压掉本机负载抖动
      const runs = [];
      for (let i = 0; i < 2; i += 1) runs.push(await rig.run(rig.wireCase, { ...scenario, pauses: [30, 500], delays, assess: false, env }));
      return runs.sort((a, b) => (a.prescribeDone - a.stream.done) - (b.prescribeDone - b.stream.done))[0];
    };
    const before = await best(NO_TAIL), after = await best({});
    const tail = (run) => run.prescribeDone - run.stream.done;
    timing[label] = `${tail(before)}ms → ${tail(after)}ms`;
    assert.equal(stable(after.content), stable(before.content), label);
    assert.ok(tail(before) - tail(after) >= 250, `${label} ${timing[label]}`);
  }
  if (REPORT) console.log(`  尾段（桩：方义核对、专写 100ms，通读、功效 400ms）：${JSON.stringify(timing)}`);
});

await check("B6 开关：CDSS_M04_TAIL_WARMUP、CDSS_M04_FINAL_PARALLEL、CDSS_M04_ROW_WARMUP 任一关掉都不在首轮期间预发通读，交付不变", async () => {
  const scenario = { ...LONG, ...claimCut, assess: false };
  const reference = await rig.run(rig.wireCase, scenario);
  for (const env of [NO_TAIL, { CDSS_M04_FINAL_PARALLEL: "false" }, { CDSS_M04_ROW_WARMUP: "false" }, { CDSS_SMALL_TASK_MEMO: "false" }, { CDSS_MODEL_CALL_MEMO: "false" }]) {
    const run = await rig.run(rig.wireCase, { ...scenario, env });
    assert.ok(of(run, "review")[0].at >= run.stream.done, JSON.stringify(env));
    assert.equal(stable(run.content), stable(reference.content), JSON.stringify(env));
  }
});

clearInterval(keepAlive);
if (failures) { console.error(`${failures} failed`); process.exit(1); }
console.log("test-r1115-rx: all passed");
process.exit(0);
