// 第一一七轮 A2、A4（2026-12-25）：开方尾段的「专写已处理完就不再补写」（CDSS_M04_TOPUP_SKIP_SETTLED，缺省关）与辨证定稿通读的第二次提前发。
// 整链打桩、不外联；先后关系以请求时刻为准，内容以交付逐字比较。
//  S 判据与开关   T 开方整链（夹具 scripts/lib/r1115-m04-route.mjs）   D 辨证整链（夹具 scripts/lib/r1115-m03-route.mjs）
// 用法：npx jiti scripts/test-r1117-flow.mjs [--only=S,T|D]
import assert from "node:assert/strict";
import { createRig, productionShapedEnv, stable } from "./lib/r1115-m04-route.mjs";

productionShapedEnv();
const ONLY = process.argv.find((arg) => arg.startsWith("--only="))?.slice(7).split(",");
const wanted = (prefix) => !ONLY || ONLY.some((id) => id.startsWith(prefix));
const keepAlive = setInterval(() => {}, 1_000);
process.setMaxListeners(300);
let failures = 0;
const check = async (name, run) => {
  try { await run(); console.log(`✓ ${name}`); } catch (error) { failures += 1; console.error(`✗ ${name}\n  ${error?.stack || error}`); }
};

if (wanted("S") || wanted("T")) {
  const rig = await createRig();
  const authoring = await rig.lib("m04-modification-authoring.server"), policy = await rig.lib("m04-final-content-policy");
  const finding = (text, kind = "accompany", coveredBy = "") => ({ text, kind, coveredBy });
  const plan = (findings, rows = []) => ({ findings, keep: [], drop: [], rows });

  await check("S1 处理完的判据：每个该加药的表现都有一行交付；方里已有药管的、习惯与诱因不算欠", () => {
    const settled = authoring.modificationFindingsSettled, row = { trigger: "本例已见餐后腹胀", action: "加", herbName: "陈皮" };
    assert.equal(settled(plan([finding("餐后腹胀"), finding("大便溏薄", "main", "白术"), finding("平素饮酒", "incidental")]), [row], 0), true);
    assert.equal(settled(plan([finding("餐后腹胀"), finding("时有嗳气")]), [row], 0), false, "嗳气还没有行");
    assert.equal(settled(plan([finding("餐后腹胀"), finding("时有嗳气", "weak", "陈皮")]), [row], 0), false, "主方兼顾力薄的也要有行");
    assert.equal(settled(plan([finding("餐后腹胀"), finding("大便溏薄", "main")]), [row], 0), false, "没有药管的主症也要有行");
    assert.equal(settled(plan([finding("餐后腹胀")]), [row], 1), false, "有一行被拦下就不算处理完");
    assert.equal(settled(plan([]), [row], 0), false, "没列表现（答得不完整）不算");
  });
  await check("S2 开关：生产与测试都缺省关，true/on 才开；登记在册", async () => {
    const read = policy.m04TopUpSkipSettledEnabled, name = "CDSS_M04_TOPUP_SKIP_SETTLED";
    assert.deepEqual([read({}), read({ NODE_ENV: "production" }), read({ [name]: "false" }), read({ [name]: "true" }), read({ [name]: "on" })], [false, false, false, true, true]);
  });

  const row = (trigger, herbName, reason) => ({ purpose: "uncovered", trigger, herbName, dose: "6g", indication: "脾胃气滞", reason, symptomPathogenesis: "脾虚气滞" });
  const CHENPI = row("餐后腹胀", "陈皮", "理气健脾");
  /** 专写列出 findings、写一行；补写若被问到，能再给出两行。 */
  const replies = (findings, extra = () => undefined) => (task, user, body) => extra(task, user, body) ?? (task === "author"
    ? { findings, keep: (JSON.parse(user).existing || []).map((item) => item.index), drop: [], rows: [CHENPI] }
    : task === "topup" ? { rows: [{ trigger: "时有嗳气", herbName: "砂仁", dose: "3g", reason: "行气和胃", symptomPathogenesis: "胃气失和" }] } : undefined);
  const SKIP = { CDSS_M04_TOPUP_SKIP_SETTLED: "true" }, PROD_SPEED = { CDSS_M04_TOPUP_EARLY: "true", CDSS_M04_TAIL_REUSE: "true" };
  const TIMES = { pauses: [20, 60], delays: { author: 150, author_review: 250, topup: 600, decision: 60, caution: 20 }, assess: false };
  const DONE = [finding("餐后腹胀"), finding("大便溏薄", "main", "白术"), finding("时有嗳气", "main", "陈皮")];
  const LEFT = [finding("餐后腹胀"), finding("时有嗳气")];
  const count = (run, task) => run.requests.filter((request) => request.task === task).length;
  const herbs = (run) => run.reasoning.formula.modifications.map((item) => item.herbName);
  const decision = (run) => run.logs.filter(([tag]) => String(tag).endsWith("m04_topup_decision")).map(([, value]) => value);
  await rig.run(rig.wireCase, { reply: replies(DONE), ...TIMES }); // 冷启动

  await check("T1 专写已处理完：开着时一次补写都不发、只少补写那几行，尾段少等一轮；其余交付逐字相同", async () => {
    const scenario = { ...TIMES, reply: replies(DONE) };
    const off = await rig.run(rig.wireCase, { ...scenario, env: PROD_SPEED }), on = await rig.run(rig.wireCase, { ...scenario, env: { ...PROD_SPEED, ...SKIP } });
    assert.deepEqual([herbs(off), herbs(on)], [["陈皮", "砂仁"], ["陈皮"]]);
    assert.ok(count(off, "topup") > 0 && count(on, "topup") === 0 && count(on, "topup_verify") === 0, `${count(off, "topup")} → ${count(on, "topup")}`);
    assert.deepEqual([decision(off), decision(on)], [[{ settled: true, skipped: false, before: 1, after: 2 }], [{ settled: true, skipped: true, before: 1, after: 1 }]]);
    const tail = (run) => run.prescribeDone - run.stream.done;
    assert.ok(tail(off) - tail(on) >= 300, `尾段 ${tail(off)}ms → ${tail(on)}ms`);
    const same = (run) => stable({ herbs: run.reasoning.formula.candidates[0].herbs, analysis: run.reasoning.formula.candidates[0].formulaAnalysis, first: run.reasoning.formula.modifications[0] });
    assert.equal(same(on), same(off));
  });
  await check("T2 还有表现没有行：开与不开交付、请求逐字相同，照常补写", async () => {
    const scenario = { ...TIMES, reply: replies(LEFT) };
    const off = await rig.run(rig.wireCase, { ...scenario, env: PROD_SPEED }), on = await rig.run(rig.wireCase, { ...scenario, env: { ...PROD_SPEED, ...SKIP } });
    assert.equal(stable(on.content), stable(off.content));
    assert.deepEqual([herbs(on), decision(on)[0].settled], [["陈皮", "砂仁"], false]);
  });
  await check("T3 专写的行被复核否掉、或定稿前被逐条筛去掉：不算处理完，开着也照常补写", async () => {
    const rejected = (task) => task === "author_review" || task === "author_recheck" ? { why: "药不对症", check: "属实", confirmed: task === "author_recheck" } : undefined;
    const screened = (task, user) => task === "screen_confirm" && user.includes("加陈皮") ? { why: "不对症", v: "bad" } : undefined;
    for (const [extra, decide] of [[rejected], [screened, (body) => JSON.stringify(body).includes("加陈皮") ? "bad" : undefined]]) {
      const scenario = { ...TIMES, reply: replies(DONE, extra), decide };
      const off = await rig.run(rig.wireCase, { ...scenario, env: PROD_SPEED }), on = await rig.run(rig.wireCase, { ...scenario, env: { ...PROD_SPEED, ...SKIP } });
      assert.ok(!herbs(on).includes("陈皮") && herbs(on).includes("砂仁"), herbs(on).join());
      assert.equal(stable(on.content), stable(off.content));
    }
  });
  await check("T4 交付的加减理由：首轮、专写写了总治法里的说法，交付时都是药自己的功效", async () => {
    // 本例治法「健脾益气，化湿和中」；专写给神曲写「健脾益气」（神曲消食和胃，不健脾益气）。
    const borrowed = (task, user) => task === "author" ? { findings: LEFT, keep: (JSON.parse(user).existing || []).map((item) => item.index), drop: [], rows: [row("餐后腹胀", "神曲", "健脾益气")] } : undefined;
    const run = await rig.run(rig.wireCase, { ...TIMES, reply: replies(LEFT, borrowed), env: PROD_SPEED });
    const written = run.reasoning.formula.modifications.find((item) => item.herbName === "六神曲");
    assert.ok(written, `夹具：六神曲一行交付 ${herbs(run)}`);
    assert.doesNotMatch(written.reason, /益气/u);
  });
}

if (wanted("D")) {
  // 这个模块载入时会改环境变量，所以放在开方各条之后。
  const { runRoute, bodiesByTask, cleanup } = await import("./lib/r1115-m03-route.mjs");
  const early = (run) => run.logs.filter(([tag]) => tag === "[tcm-cdss:telemetry] m03_review_early").map(([, value]) => value);
  const ON = { CDSS_M03_REVIEW_EARLY: "true", CDSS_M03_REVIEW_PREFETCH: "true" }, OFF = { CDSS_M03_REVIEW_PREFETCH: "true" };
  const SPAN = "夜间盗汗";
  const edit = (half) => ({ ...half, overview: { ...half.overview, tcmDiagnosticRationale: `心悸与舌淡脉细合参，心血不足而心神失养，属心血虚证。${SPAN}。` } });
  const small = (system, user) => !user.includes(SPAN) ? undefined
    : system.startsWith("你是病历核对员") ? { items: [...user.matchAll(/"id"\s*:\s*(\d+)/gu)].map((match) => ({ id: Number(match[1]), verdict: "absent", quote: "" })) }
      : system.startsWith("你是病历事实核对器") ? { claims: [{ field: "tcmDiagnosticRationale", span: SPAN }] } : undefined;
  const CLAIM = "small:你是病历核对员。给你一份门诊病历", POINTS = "small:你核对一个中医病名与教材诊断要点";
  await runRoute(); // 暖跨请求缓存

  await check("D1 小核对改了辨证依据、只决定要不要重抽的核对还在途：按改后的稿再发一次并命中，不等两半合并；交付逐字相同", async () => {
    const scenario = { rejectFirstPass: edit, small, delays: { [CLAIM]: 300, [POINTS]: 1_600, review: 1_000 } };
    await runRoute(OFF, scenario);
    const off = await runRoute(OFF, scenario), on = await runRoute(ON, scenario);
    assert.ok(on.requests.some((request) => request.task === POINTS), `夹具：诊断要点核对要在途 ${[...new Set(on.requests.map((r) => r.task))].join(" | ")}`);
    assert.ok(!off.reasoning.overview.tcmDiagnosticRationale.includes(SPAN), "夹具：那一句确实被删了");
    assert.equal(on.content, off.content);
    assert.deepEqual(early(on), [{ outcome: "sent" }, { outcome: "sent", settled: true }, { outcome: "hit" }]);
    const reviews = (run) => run.requests.filter((request) => request.task === "review");
    assert.equal(reviews(on).length, reviews(off).length + 1, "只多落空的那一份");
    const pointsAt = on.requests.find((request) => request.task === POINTS).at;
    assert.ok(reviews(on)[1].at - pointsAt < 1_400, "第二份在诊断要点核对答完之前就发出");
    assert.ok(off.elapsed - on.elapsed >= 500, `墙钟 ${off.elapsed}ms → ${on.elapsed}ms`);
  });
  await check("D2 小核对什么都没改：只发一份就命中，请求集合与关着时逐字相同", async () => {
    const scenario = { delays: { [POINTS]: 900 } };
    const off = await runRoute(OFF, scenario), on = await runRoute(ON, scenario);
    assert.equal(on.content, off.content);
    assert.deepEqual(early(on), [{ outcome: "sent" }, { outcome: "hit" }]);
    assert.deepEqual(bodiesByTask(on), bodiesByTask(off));
  });
  await check("D3 落空时遥测写明是哪几栏不同，只有栏名、没有内容", async () => {
    // 改内容的核对最后才答完：没有可省的等待，不发第二份，由合并后的预发接手。
    const run = await runRoute(ON, { rejectFirstPass: edit, small, delays: { [CLAIM]: 900 } });
    const miss = early(run).at(-1);
    assert.equal(miss.outcome, "miss");
    assert.ok(Array.isArray(miss.changed) && miss.changed.length > 0, JSON.stringify(early(run)));
    assert.ok(!JSON.stringify(early(run)).includes(SPAN));
  });
  cleanup();
}
clearInterval(keepAlive);
if (failures) { console.error(`${failures} failed`); process.exit(1); }
console.log("test-r1117-flow: all passed");
process.exit(0);
