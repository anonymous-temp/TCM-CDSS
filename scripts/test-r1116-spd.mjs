// 第一一六轮 SPD（2026-12-24）：压掉开方、辨证主生成之后的串行等待，交付内容逐字不变。整链打桩、不外联，各小任务可单独加延迟。
//  T 最终补写再提前（CDSS_M04_TOPUP_EARLY）：加减专写一答完就按「复核都通过、逐条筛一条不去」发补写，与复核、逐条筛并行；不中时照常再发。
//  R 收口纯计算提前做、同一份正文只做一遍（CDSS_M04_TAIL_REUSE）：等复核答复时先算，正式执行正文相同就直接取。
//  D 辨证定稿通读再提前（CDSS_M03_REVIEW_EARLY=true|measure）：中医半写完、小核对在途时先发；measure 只推演不发，量命中率。
// 三个开关缺省都关，关着时与原来一样。时间类断言都用 1 秒量级的桩延迟压过本机负载抖动，先后关系以请求时刻为准。
// 用法：npx jiti scripts/test-r1116-spd.mjs [--only=T1,R1] [--report]
import assert from "node:assert/strict";
import { Session } from "node:inspector/promises";
import { createRig, deliveredCases, productionShapedEnv, stable } from "./lib/r1115-m04-route.mjs";

productionShapedEnv();
const REPORT = process.argv.includes("--report");
const ONLY = process.argv.find((arg) => arg.startsWith("--only="))?.slice(7).split(",");
const wanted = (prefix) => !ONLY || ONLY.some((id) => id.startsWith(prefix));
const keepAlive = setInterval(() => {}, 1_000);
process.setMaxListeners(300);
let failures = 0;
const check = async (name, run) => {
  if (ONLY && !ONLY.some((id) => name.startsWith(`${id} `))) return;
  try { await run(); console.log(`✓ ${name}`); } catch (error) {
    failures += 1;
    console.error(`✗ ${name}\n  ${error instanceof Error ? error.stack || error.message : String(error)}`);
  }
};

// ── 开方 ──────────────────────────────────────────────────────────────────────
if (wanted("S") || wanted("T") || wanted("R")) {
  const rig = await createRig();
  const EARLY = { CDSS_M04_TOPUP_EARLY: "true" }, REUSE = { CDSS_M04_TAIL_REUSE: "true" }, BOTH = { ...EARLY, ...REUSE };
  const row = (trigger, herbName, reason) => ({ purpose: "uncovered", trigger, herbName, dose: herbName === "砂仁" ? "3g" : "6g", indication: "脾胃气滞", reason, symptomPathogenesis: "脾虚气滞" });
  const CHENPI = row("餐后腹胀", "陈皮", "理气健脾"), SHAREN = row("时有嗳气", "砂仁", "行气和胃");
  /** 专写新写 rows，补写给出第二个条件。 */
  const replies = (rows, extra = () => undefined) => (task, user, body) => extra(task, user, body) ?? (task === "author"
    ? { findings: [], keep: (JSON.parse(user).existing || []).map((item) => item.index), drop: [], rows }
    : task === "topup" ? { rows: [{ trigger: "时有嗳气", herbName: "砂仁", dose: "3g", reason: "行气和胃", symptomPathogenesis: "胃气失和" }, { trigger: "夜间多汗", herbName: "浮小麦", dose: "15g", reason: "固表止汗", symptomPathogenesis: "表虚不固" }] } : undefined);
  const of = (run, task) => run.requests.filter((request) => request.task === task);
  const topUp = (run) => run.logs.find(([tag]) => String(tag).includes("m04_tail_warm"))?.[1]?.topUp;
  const tail = (run) => run.prescribeDone - run.stream.done;
  const herbsAdded = (run) => run.reasoning.formula.modifications.map((item) => item.herbName);
  /** before 的每份请求都原样出现在 after 里；返回 after 多出来的份数（按任务）。 */
  const extra = (before, after, label) => {
    const more = {};
    for (const task of new Set([...Object.keys(before.byTask), ...Object.keys(after.byTask)])) {
      const left = [...(before.byTask[task] || [])];
      for (const body of after.byTask[task] || []) { const at = left.indexOf(body); if (at >= 0) left.splice(at, 1); else more[task] = (more[task] || 0) + 1; }
      assert.deepEqual(left, [], `${label}：关着时的 ${task} 请求在开着时没有原样出现`);
    }
    return more;
  };
  /** 与线上同形：专写跨过首轮写完的时刻，复核再占一段。 */
  const SHAPE = { pauses: [30, 300], delays: { author: 700, author_review: 900, topup: 700, decision: 200, caution: 60 }, assess: false };
  /** 不量时间的各条用短延迟，先后关系不变。 */
  const QUICK = { ...SHAPE, pauses: [20, 60], delays: { author: 150, author_review: 250, topup: 120, decision: 60, caution: 20 } };
  await rig.run(rig.wireCase, { reply: replies([CHENPI]), assess: false, env: BOTH }); // 冷启动不算进先后判断

  await check("S1 开关：两个都缺省关、只认 true", async () => {
    const { m04TopUpEarlyEnabled, m04TailReuseEnabled } = await rig.lib("m04-final-content-policy");
    for (const [read, name] of [[m04TopUpEarlyEnabled, "CDSS_M04_TOPUP_EARLY"], [m04TailReuseEnabled, "CDSS_M04_TAIL_REUSE"]]) {
      assert.deepEqual([read({}), read({ [name]: "" }), read({ [name]: "false" }), read({ [name]: "true" })], [false, false, false, true], name);
      // 实测后生产缺省开（测试机同刻对照 8 秒返回路径辨证、开方各快约 1 秒）；测试与本地不写就不开，写 false 即关。
      const prod = { NODE_ENV: "production" };
      assert.deepEqual([read(prod), read({ ...prod, [name]: "" }), read({ ...prod, [name]: "false" }), read({ ...prod, [name]: "off" }), read({ NODE_ENV: "test" })], [true, true, false, false, false], name);
    }
  });

  await check("T1 预测命中：补写在复核答完之前就发出并与逐条筛并行，正式补写并入；交付与请求集合逐字相同，尾段至少短 700ms", async () => {
    const scenario = { ...SHAPE, reply: replies([CHENPI]) };
    const before = await rig.run(rig.wireCase, scenario), after = await rig.run(rig.wireCase, { ...scenario, env: EARLY });
    assert.deepEqual(herbsAdded(before), ["陈皮", "砂仁", "浮小麦"], "夹具：补写确实补进");
    assert.ok(of(before, "topup")[0].at >= of(before, "author_review")[0].done, "对照：关着时补写排在复核之后");
    assert.ok(of(before, "topup")[0].at >= of(before, "decision")[0].done, "对照：关着时补写排在逐条筛之后");
    assert.ok(of(after, "topup")[0].at < of(after, "author_review")[0].done, "开着时复核还在途就发出");
    assert.ok(of(after, "topup")[0].at < of(after, "decision")[0].done, "开着时不等逐条筛答完");
    assert.equal(stable(after.content), stable(before.content));
    assert.deepEqual(extra(before, after, "T1"), {});
    assert.deepEqual(topUp(after), { sent: 1, hit: true });
    if (REPORT) console.log(`  尾段 ${tail(before)}ms → ${tail(after)}ms`);
    assert.ok(tail(before) - tail(after) >= 700, `尾段 ${tail(before)}ms → ${tail(after)}ms`);
  });

  await check("T2 复核否掉新写的行：预发那份落空，按实际留下的行重发；交付逐字相同，只多出猜错的那一组", async () => {
    const reject = (task) => task === "author_review" || task === "author_recheck" ? { why: "药不对症", check: "属实", confirmed: task === "author_recheck" } : undefined;
    const scenario = { ...QUICK, reply: replies([CHENPI], reject) };
    const before = await rig.run(rig.wireCase, scenario), after = await rig.run(rig.wireCase, { ...scenario, env: EARLY });
    assert.ok(!herbsAdded(before).includes("陈皮") && herbsAdded(before).includes("砂仁"), "夹具：陈皮被否、补写补进");
    assert.equal(stable(after.content), stable(before.content));
    assert.equal(extra(before, after, "T2").topup, 2, "多出一组（两份）补写提名");
    const wasted = (run) => topUp(run).sent - (topUp(run).hit ? 1 : 0);
    assert.deepEqual([wasted(before), wasted(after)], [0, 1], "遥测里白发一份");
  });

  await check("T3 复核前以为已够两个条件、复核否掉一行才不足：预测时不发，复核后照常发；交付逐字相同、不多发", async () => {
    const reject = (task, user) => (task === "author_review" || task === "author_recheck") && user.includes("陈皮") && JSON.parse(user).row.herb === "陈皮" ? { why: "药不对症", check: "属实", confirmed: task === "author_recheck" } : undefined;
    const scenario = { ...QUICK, reply: replies([CHENPI, SHAREN], reject) };
    const before = await rig.run(rig.wireCase, scenario), after = await rig.run(rig.wireCase, { ...scenario, env: EARLY });
    assert.ok(of(before, "topup").length > 0, "夹具：确实走到补写");
    assert.equal(stable(after.content), stable(before.content));
    assert.deepEqual(extra(before, after, "T3").topup, undefined);
  });

  await check("T4 逐条筛去掉一行：与它并行先发的补写落空，按去掉后的内容重发；交付逐字相同", async () => {
    const drop = (task, user) => task === "screen_confirm" && user.includes("加陈皮") ? { why: "不对症", v: "bad" } : undefined;
    const scenario = { ...QUICK, reply: replies([CHENPI], drop), decide: (body) => JSON.stringify(body).includes("加陈皮") ? "bad" : undefined };
    const before = await rig.run(rig.wireCase, scenario), after = await rig.run(rig.wireCase, { ...scenario, env: EARLY });
    assert.ok(!herbsAdded(before).includes("陈皮"), "夹具：逐条筛确实去掉了陈皮");
    assert.equal(stable(after.content), stable(before.content));
    assert.equal(extra(before, after, "T4").topup, 2);
    assert.equal(topUp(after).hit, true);
  });

  await check("T5 专写在首轮还写调护时就答完：补写随之在首轮写完之前发出，正式收口不重发；交付与请求集合逐字相同", async () => {
    const scenario = { ...SHAPE, pauses: [20, 1_000], delays: { ...QUICK.delays, author_review: 1_200 }, reply: replies([CHENPI]) };
    const before = await rig.run(rig.wireCase, scenario), after = await rig.run(rig.wireCase, { ...scenario, env: EARLY });
    assert.ok(of(before, "topup")[0].at >= before.stream.done);
    assert.ok(of(after, "topup")[0].at < after.stream.done);
    assert.equal(stable(after.content), stable(before.content));
    assert.deepEqual(extra(before, after, "T5"), {});
  });

  await check("T6 补写预热、模型调用记忆任一关着时不提前发，交付不变", async () => {
    const scenario = { ...QUICK, reply: replies([CHENPI]) };
    const reference = await rig.run(rig.wireCase, scenario);
    for (const env of [{ CDSS_M04_TOPUP_WARMUP: "false" }, { CDSS_MODEL_CALL_MEMO: "false" }]) {
      const run = await rig.run(rig.wireCase, { ...scenario, env: { ...env, ...EARLY } });
      assert.ok(of(run, "topup")[0].at >= of(run, "author_review")[0].done, JSON.stringify(env));
      assert.equal(stable(run.content), stable(reference.content), JSON.stringify(env));
    }
  });

  // ── 纯计算 ──
  await check("R0 合同核对的结果表：参数有一处不同就重算，返回副本，换归属、没登记、不可共享时都现算", async () => {
    const { ownedResultMemo } = await rig.lib("pure-memo");
    let shareable = true, runs = 0;
    const memo = ownedResultMemo(() => shareable), owner = { stage: "diagnose" }, other = { stage: "diagnose" };
    const once = (by, kind, ...args) => memo.once(by, kind, args, () => ({ run: (runs += 1), args }));
    assert.deepEqual([once(owner, "validated", "甲", owner).run, once(owner, "validated", "甲", owner).run], [1, 2], "没登记时每次现算");
    memo.open(owner);
    const first = once(owner, "validated", "甲", "病历", owner, true);
    first.args.push("调用方改了");
    const again = once(owner, "validated", "甲", "病历", owner, true);
    assert.deepEqual([again.run, again.args.length], [3, 4], "同样的输入取登记的那份，且没被上一次的调用方改到");
    const fresh = [once(owner, "validated", "乙", "病历", owner, true), once(owner, "validated", "甲", "另一份病历", owner, true), once(owner, "validated", "甲", "病历", owner, false),
      once(owner, "validated", "甲", "病历", owner), once(owner, "reason", "甲", "病历", owner, true), once(other, "validated", "甲", "病历", other, true)].map((value) => value.run);
    assert.deepEqual(fresh, [4, 5, 6, 7, 8, 9]);
    shareable = false;
    assert.equal(once(owner, "validated", "甲", "病历", owner, true).run, 10);
  });

  const session = new Session();
  session.connect();
  /** 复核答完之后（正式收口起）各函数真正执行的次数：复核答复那一刻把 V8 调用计数清零。 */
  const callsAfterReview = async (item, scenario) => {
    await session.post("Profiler.enable");
    await session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: false });
    let cleared;
    const run = await rig.run(item, { ...scenario, reply: (task, user, body) => {
      if (task === "author_review") cleared = session.post("Profiler.takePreciseCoverage");
      return scenario.reply(task, user, body);
    } });
    await cleared;
    const { result } = await session.post("Profiler.takePreciseCoverage");
    await session.post("Profiler.stopPreciseCoverage");
    const count = (name) => result.flatMap((script) => script.functions).filter((fn) => fn.functionName === name).reduce((sum, fn) => sum + fn.ranges[0].count, 0);
    return { run, count };
  };
  const all = [rig.wireCase, ...deliveredCases().map(rig.caseFrom)];
  const HEAVY = ["outputTransform", "retainM04DeliveryCheckpoint", "computeStructuredRejectionReason", "validateStructuredReasoning"];
  /** 病历里挑一个已记录的表现写一行加减，让每个夹具都有一次复核可等。 */
  const authorFrom = (task, user) => {
    if (task !== "author") return undefined;
    const input = JSON.parse(user), trigger = /口干|乏力|腹胀|头晕|咽痛|便溏|稀溏|纳差|心烦|多汗|眠差|口苦|嗳气|咳嗽|疲乏|食欲不振|瘙痒/u.exec(String(input.record))?.[0];
    return { findings: [], keep: (input.existing || []).map((item) => item.index), drop: [], rows: trigger ? [row(trigger, "陈皮", "理气健脾")] : [] };
  };

  await check("R1 复核答完之后，交付前的重复加工与核对大多直接取现成的（合同一次通过、带质量批注受理两条路径）；交付逐字相同", async () => {
    for (const id of ["wire", "case3r3"]) {
      const item = all.find((entry) => entry.id === id);
      const scenario = { ...SHAPE, pauses: [30, 120], delays: { author: 300, author_review: 1_500, caution: 30 }, reply: id === "wire" ? replies([CHENPI]) : authorFrom };
      const before = await callsAfterReview(item, scenario), after = await callsAfterReview(item, { ...scenario, env: BOTH });
      const counts = Object.fromEntries(HEAVY.map((name) => [name, [before.count(name), after.count(name)]]));
      if (REPORT) console.log(`  ${id} 复核之后执行次数（关→开）：${JSON.stringify(counts)}`);
      assert.ok(of(before.run, "author_review").length > 0, `${id}：夹具要有一次复核`);
      assert.ok(before.count("outputTransform") >= 2 && before.count("retainM04DeliveryCheckpoint") >= 1, JSON.stringify(counts));
      for (const name of HEAVY) assert.equal(after.count(name), 0, `${id} ${name}：${JSON.stringify(counts)}`);
      assert.equal(stable(after.run.content), stable(before.run.content), id);
    }
  });

  await check("R2 收口与预测不同（复核否掉新行）：照实际内容重算，交付逐字相同", async () => {
    const reject = (task) => task === "author_review" || task === "author_recheck" ? { why: "药不对症", check: "属实", confirmed: task === "author_recheck" } : undefined;
    const scenario = { ...QUICK, reply: replies([CHENPI], reject) };
    const before = await rig.run(rig.wireCase, scenario);
    const after = await callsAfterReview(rig.wireCase, { ...scenario, env: BOTH });
    assert.ok(after.count("outputTransform") > 0, "没拿预测那份充数");
    assert.equal(stable(after.run.content), stable(before.content));
  });

  await check("R3 外治卡核对答得比专写晚、并撤下了卡：预测等它答完才算（输出变换要读它的结论），交付逐字相同", async () => {
    const cards = (task, user) => task === "cards" ? { cards: JSON.parse(user).candidates.map((card) => ({ project: card.project, keep: false, choices: [], cautions: [] })) } : undefined;
    const editProposal = (proposal) => { proposal.nonPharma.tcmTreatments = [{ projectCode: "acupuncture", targetRef: "P1" }]; };
    const scenario = { ...QUICK, editProposal, delays: { ...QUICK.delays, author: 80, author_review: 700, cards: 400 } };
    const CLINIC = { TCM_CLINIC_TREATMENT_CAPABILITIES: "acupuncture" }; // 诊所开了针刺才会编出卡
    const kept = await rig.run(rig.wireCase, { ...scenario, reply: replies([CHENPI]), env: CLINIC });
    const before = await rig.run(rig.wireCase, { ...scenario, reply: replies([CHENPI], cards), env: CLINIC });
    const after = await rig.run(rig.wireCase, { ...scenario, reply: replies([CHENPI], cards), env: { ...CLINIC, ...BOTH } });
    assert.ok(of(before, "cards").length === 1 && of(before, "cards")[0].done > of(before, "author")[0].done, "夹具：发了外治卡核对且答得比专写晚");
    assert.ok(kept.reasoning.nonPharma.tcmTreatments.length > before.reasoning.nonPharma.tcmTreatments.length, "夹具：核对的结论确实改变交付");
    assert.equal(stable(after.content), stable(before.content));
  });

  await check("R4 仓库夹具逐份回放：两个开关都开与都关交付逐字相同；关着时的请求全部原样出现", async () => {
    let topped = 0, dosed = 0;
    for (const item of all) {
      const scenario = { assess: false, delays: { author_review: 60 }, reply: authorFrom };
      const before = await rig.run(item, scenario), after = await rig.run(item, { ...scenario, env: BOTH });
      assert.equal(stable(after.content ?? after.raw), stable(before.content ?? before.raw), item.id);
      if (!after.content) continue; // 无剂量页的两份只比交付
      extra(before, after, item.id);
      dosed += 1;
      if (of(after, "topup").length) topped += 1;
    }
    if (REPORT) console.log(`  夹具 ${all.length} 份，出剂量 ${dosed} 份，走到补写 ${topped} 份`);
    assert.ok(dosed >= 10 && topped >= 5, `${dosed}/${topped}`);
  });
  await check("R5 首稿被合同驳回、修复轮换了处方：两轮收口各算各的，交付逐字相同，关着时的请求全部原样出现", async () => {
    // 君药换成与证候相反的黄连：首稿收口照走一遍后被驳回，修复稿换回原方再收口一遍。
    const editProposal = (proposal) => {
      Object.assign(proposal.candidate.herbs.find((herb) => herb.role === "君"), { name: "黄连", dose: "5g", function: "清热燥湿，泻火解毒" });
      proposal.candidate.formulaAnalysis = `黄连为君，清热燥湿。${proposal.candidate.formulaAnalysis}`;
    };
    const repair = (task) => task.startsWith("other:你是中医 CDSS AI") ? structuredClone(rig.wireCase.proposal) : undefined;
    const scenario = { ...QUICK, editProposal, reply: replies([CHENPI], repair) };
    const before = await rig.run(rig.wireCase, scenario), after = await rig.run(rig.wireCase, { ...scenario, env: BOTH });
    assert.ok(before.logs.some(([tag]) => String(tag).includes("structured_repair_round")), "夹具：走了修复轮");
    assert.ok(before.content && !before.reasoning.formula.candidates[0].herbs.some((herb) => herb.name === "黄连"), "夹具：交付的是修复稿");
    assert.equal(stable(after.content), stable(before.content));
    extra(before, after, "R5");
  });
  session.disconnect();
}

// ── 辨证 ──────────────────────────────────────────────────────────────────────
if (wanted("D")) {
  // 这个模块载入时会改环境变量（关决策模型、模型调用记忆），所以放在开方各条之后。
  const { runRoute, bodiesByTask, cleanup, lib } = await import("./lib/r1115-m03-route.mjs");
  const early = (run) => run.logs.filter(([tag]) => tag === "[tcm-cdss:telemetry] m03_review_early").map(([, value]) => value.outcome);
  const ON = { CDSS_M03_REVIEW_EARLY: "true" }, MEASURE = { CDSS_M03_REVIEW_EARLY: "measure" };
  const LENS = "small:你是中医主治医师，复核一份辨证结";
  const at = (run, task) => run.requests.find((request) => request.task === task).at;
  await runRoute(); // 暖跨请求缓存

  await check("D1 开关：缺省关，true 发请求，measure 只推演", async () => {
    const { m03ReviewEarlyMode } = await lib("final-consistency-review.server");
    assert.deepEqual([{}, { CDSS_M03_REVIEW_EARLY: "" }, { CDSS_M03_REVIEW_EARLY: "false" }, ON, MEASURE].map((env) => m03ReviewEarlyMode(env)), ["off", "off", "off", "on", "measure"]);
    const prod = { NODE_ENV: "production" };
    assert.deepEqual([prod, { ...prod, CDSS_M03_REVIEW_EARLY: "false" }, { ...prod, CDSS_M03_REVIEW_EARLY: "measure" }, { NODE_ENV: "test" }].map((env) => m03ReviewEarlyMode(env)), ["on", "off", "measure", "off"]);
  });

  await check("D2 小核对都不改内容：通读在它们答完之前就发出，正式通读并入；交付与请求集合逐字相同，墙钟至少短 600ms", async () => {
    const delays = { [LENS]: 1_500, terminology: 200, review: 1_300 };
    const off = await runRoute({}, { delays }), on = await runRoute(ON, { delays });
    assert.ok(at(off, "review") - at(off, LENS) >= 1_450, "对照：关着时通读等小核对答完");
    assert.ok(at(on, "review") - at(on, LENS) < 1_400, "开着时小核对还在途就发出");
    assert.equal(on.content, off.content);
    assert.deepEqual(bodiesByTask(on), bodiesByTask(off), "通读只发一次");
    assert.deepEqual([early(on), early(off)], [["sent", "hit"], []]);
    if (REPORT) console.log(`  墙钟 ${off.elapsed}ms → ${on.elapsed}ms`);
    assert.ok(off.elapsed - on.elapsed >= 600, `墙钟 ${off.elapsed}ms → ${on.elapsed}ms`);
  });

  await check("D3 小核对改了辨证依据：先发的那份落空、按改后的稿再发；交付逐字相同，只多一次通读，记 miss", async () => {
    // 辨证依据里写了病历没有的一句，本例说法核对把它删掉。
    const SPAN = "夜间盗汗";
    const edit = (half) => ({ ...half, overview: { ...half.overview, tcmDiagnosticRationale: `心悸与舌淡脉细合参，心血不足而心神失养，属心血虚证。${SPAN}。` } });
    const small = (system, user) => !user.includes(SPAN) ? undefined
      : system.startsWith("你是病历核对员") ? { items: [...user.matchAll(/"id"\s*:\s*(\d+)/gu)].map((match) => ({ id: Number(match[1]), verdict: "absent", quote: "" })) }
        : system.startsWith("你是病历事实核对器") ? { claims: [{ field: "tcmDiagnosticRationale", span: SPAN }] } : undefined;
    const scenario = { rejectFirstPass: edit, small, delays: { [LENS]: 900, terminology: 200 } };
    await runRoute({}, scenario);
    const off = await runRoute({}, scenario), on = await runRoute(ON, scenario);
    assert.ok(!off.reasoning.overview.tcmDiagnosticRationale.includes(SPAN), "夹具：那一句确实被删了");
    assert.equal(on.content, off.content);
    assert.deepEqual(early(on), ["sent", "miss"]);
    const offBodies = bodiesByTask(off), onBodies = bodiesByTask(on);
    assert.equal(onBodies.review.length, offBodies.review.length + 1);
    for (const body of offBodies.review) assert.ok(onBodies.review.includes(body));
    delete offBodies.review; delete onBodies.review;
    assert.deepEqual(onBodies, offBodies);
  });

  await check("D4 measure 档：不多发任何请求，仍记下会不会命中；交付逐字相同", async () => {
    const delays = { [LENS]: 900, terminology: 200 };
    const off = await runRoute({}, { delays }), measured = await runRoute(MEASURE, { delays });
    assert.equal(measured.content, off.content);
    assert.deepEqual(bodiesByTask(measured), bodiesByTask(off));
    assert.ok(at(measured, "review") - at(measured, LENS) >= 850, "没有提前发");
    assert.deepEqual(early(measured), ["predicted", "hit"]);
  });

  await check("D5 小任务缓存关、定稿通读关、证素闭合强制时不提前发", async () => {
    const delays = { [LENS]: 400 };
    for (const env of [{ CDSS_SMALL_TASK_MEMO: "false" }, { CDSS_FINAL_CONSISTENCY_REVIEW: "off" }, { CDSS_M03_ELEMENT_CLOSURE_V2: "enforce" }]) {
      assert.deepEqual(early(await runRoute({ ...ON, ...env }, { delays })), [], JSON.stringify(env));
    }
  });
  cleanup();
}

clearInterval(keepAlive);
if (failures) { console.error(`${failures} failed`); process.exit(1); }
console.log("test-r1116-spd: all passed");
process.exit(0);
