// 第一一五轮（2026-12-23）辨证收尾提速：定稿通读按预测稿预发（CDSS_M03_REVIEW_PREFETCH，缺省开；false 回到原顺序）。
//
// 辨证两半合并后要串行走：确定性步骤 → 术语归一（一次模型调用）→ 定稿通读（一次模型调用）。通读读的字段不含术语映射，
// 所以术语归一发请求时，沿同一套确定性步骤把通读请求先发出去；到真正通读时消息逐字相同由小任务缓存并入，不同照常现发。
// 这里走辨证路由整链（并行两半，模型全部打桩、不外联）钉住：
//   P1 预发命中：开/关两臂交付内容逐字节相同（含 terminologyMappings 的 cache 字段），各类请求体逐字节相同、次数相同；
//   P2 有延迟时开着的墙钟时间下降约一次术语归一；
//   P3 预测落空（预发按首轮稿推演；首轮被合同驳回、修复轮换了稿）：交付逐字节相同，开着只多出那一次通读请求，遥测记 miss；
//   P4 术语归一不发网络请求（全部命中缓存）时不预发；
//   P5 开关：缺省开、false 关；小任务缓存关、定稿通读关、证素闭合强制时不预发；
//   P6 预发不让别的遥测记两次；
//   P7 急危重病例（签名前具体度收敛会改结论）预发同样命中。
// 用法：JITI_FS_CACHE=false node --max-old-space-size=1536 scripts/test-r1115-dx.mjs [--report]
import assert from "node:assert/strict";
import { bodiesByTask, cleanup, lib, OFF, otherLogs, prefetchLogs, runRoute } from "./lib/r1115-m03-route.mjs";

const REPORT = process.argv.includes("--report");
const ONLY = process.argv.find((arg) => arg.startsWith("--only="))?.slice(7).split(",");
const keepAlive = setInterval(() => {}, 1_000);
const { m03ReviewPrefetchEnabled } = await lib("final-consistency-review.server");

let failures = 0;
let checks = 0;
const check = async (name, run) => {
  if (ONLY && !ONLY.some((id) => name.startsWith(id))) return;
  checks += 1;
  try {
    await run();
    console.log(`✓ ${name}`);
  } catch (error) {
    failures += 1;
    console.error(`✗ ${name}\n  ${error instanceof Error ? error.stack || error.message : String(error)}`);
  }
};

// 先跑一次把跨请求的缓存（开方前置预取的用药规划等）暖上，两臂从同一状态起。
await runRoute();

await check("P1 预发命中：两臂交付与请求体逐字节相同", async () => {
  // 术语归一给 500ms：预发的推演有几步确定性计算，术语归一立刻返回时真正的通读先开始，预发就按“来不及”放弃。
  const delays = { terminology: 500 };
  const off = await runRoute(OFF, { delays });
  const on = await runRoute({}, { delays });
  assert.equal(on.content, off.content, "交付内容应逐字节相同");
  assert.ok((on.reasoning.terminologyMappings || []).some((row) => row.cache === "miss"), "本例应有术语映射（cache=miss）");
  assert.deepEqual(bodiesByTask(on), bodiesByTask(off), "各类请求体应逐字节相同、次数相同");
  assert.equal(bodiesByTask(on).review.length, 1, "通读只发一次");
  assert.deepEqual(prefetchLogs(on), ["sent", "hit"]);
  assert.deepEqual(prefetchLogs(off), []);
  assert.ok(on.reasoning.pathogenesis.uncertainties.some((row) => row.item === "睡眠情况"), "通读改动应进了交付");
});

await check("P2 有延迟时开着的墙钟更短（术语归一 500ms、通读 800ms）", async () => {
  const delays = { terminology: 500, review: 800 };
  const off = await runRoute(OFF, { delays });
  const on = await runRoute({}, { delays });
  assert.equal(on.content, off.content);
  assert.deepEqual(prefetchLogs(on), ["sent", "hit"]);
  if (REPORT) console.log(`  墙钟：关 ${off.elapsed}ms，开 ${on.elapsed}ms，省 ${off.elapsed - on.elapsed}ms`);
  assert.ok(off.elapsed - on.elapsed >= 300, `开着应省至少 300ms：关 ${off.elapsed}ms 开 ${on.elapsed}ms`);
});

// 首轮中医半：唯一的病机链节点写了病历没有的表现，接地后链为空（schema 合格，辨证合同不收），只重生成中医半。
const UNGROUNDED_CHAIN = (half) => ({ ...half, pathogenesis: { ...half.pathogenesis,
  chain: [{ ...half.pathogenesis.chain[0], patientFact: "夜间盗汗", syndromeEvidence: "夜间盗汗" }] } });

await check("P3 预测落空（首轮被合同驳回、修复轮换了稿）：交付逐字节相同，只多出一次通读，记 miss", async () => {
  // 预发只在首轮发（structuredRetryCount === 0），按首轮稿推演；首轮被合同驳回，通读读的是修复轮的稿。
  const scenario = { rejectFirstPass: UNGROUNDED_CHAIN, delays: { terminology: 500 } };
  await runRoute({}, scenario); // 暖本场景终稿的跨请求缓存（开方前置预取）
  const off = await runRoute(OFF, scenario);
  const on = await runRoute({}, scenario);
  assert.deepEqual(off.logs.filter(([tag]) => tag === "[tcm-cdss:timing] structured_repair_round").map(([, value]) => value.reason),
    ["m03_chain_empty"], "本例应因病机链为空走一轮修复");
  assert.equal(on.reasoning.pathogenesis.chain?.[0]?.patientFact, "时有心悸", "交付应是修复轮的病机链");
  assert.equal(bodiesByTask(off).terminology?.length, 2, "首轮与修复轮各发一次术语归一");
  assert.equal(on.content, off.content, "交付内容应逐字节相同");
  if (REPORT) console.log(`  miss 场景遥测：${JSON.stringify(prefetchLogs(on))}，通读请求：关 ${bodiesByTask(off).review.length} 开 ${bodiesByTask(on).review.length}`);
  assert.deepEqual(prefetchLogs(on), ["sent", "miss"]);
  assert.deepEqual(prefetchLogs(off), []);
  const offBodies = bodiesByTask(off), onBodies = bodiesByTask(on);
  assert.equal(onBodies.review.length, offBodies.review.length + 1, "开着只多一次预发的通读");
  for (const body of offBodies.review) assert.ok(onBodies.review.includes(body), "关着发过的通读开着也发过（原样）");
  delete offBodies.review; delete onBodies.review;
  assert.deepEqual(onBodies, offBodies);
});

await check("P4 术语归一不发网络请求时不预发", async () => {
  await runRoute(); // 暖术语缓存
  const off = await runRoute(OFF, { keepTerminologyCache: true });
  const on = await runRoute({}, { keepTerminologyCache: true });
  assert.equal(on.content, off.content);
  assert.equal(on.requests.filter((r) => r.task === "terminology").length, 0, "应全部命中术语缓存");
  assert.deepEqual(prefetchLogs(on), [], "不发网络请求就不预发");
  assert.deepEqual(bodiesByTask(on), bodiesByTask(off));
});

await check("P5 开关：缺省开、false 关；缓存关、通读关、证素闭合强制时不预发", async () => {
  assert.equal(m03ReviewPrefetchEnabled({}), true);
  assert.equal(m03ReviewPrefetchEnabled({ CDSS_M03_REVIEW_PREFETCH: "false" }), false);
  const slow = { delays: { terminology: 500 } };
  const memoOff = await runRoute({ CDSS_SMALL_TASK_MEMO: "false" }, slow);
  assert.deepEqual(prefetchLogs(memoOff), []);
  assert.equal(memoOff.requests.filter((r) => r.task === "review").length, 1);
  const reviewOff = await runRoute({ CDSS_FINAL_CONSISTENCY_REVIEW: "off" }, slow);
  assert.deepEqual(prefetchLogs(reviewOff), []);
  assert.equal(reviewOff.requests.filter((r) => r.task === "review").length, 0);
  const enforced = await runRoute({ CDSS_M03_ELEMENT_CLOSURE_V2: "enforce" }, slow);
  assert.deepEqual(prefetchLogs(enforced), []);
});

await check("P7 急危重病例（签名前具体度收敛会改结论）：预发同样命中、交付逐字节相同", async () => {
  // 红旗病例在签名前要把结论标为有界建议（applyM03DecisionSpecificityPolicy），预测稿必须走到这一步才和真正通读的请求一样。
  const scenario = { delays: { terminology: 500 }, extraHistory: "今晨呕血约200毫升。" };
  await runRoute({}, scenario); // 暖本病例的跨请求缓存
  const off = await runRoute(OFF, scenario);
  const on = await runRoute({}, scenario);
  assert.ok(on.content.includes("急危重风险未排除"), "本例应走到红旗边界说法");
  assert.equal(on.content, off.content);
  assert.deepEqual(prefetchLogs(on), ["sent", "hit"]);
  assert.deepEqual(bodiesByTask(on), bodiesByTask(off));
});

await check("P6 预发不让别的遥测记两次", async () => {
  const delays = { terminology: 500 };
  const off = await runRoute(OFF, { delays });
  const on = await runRoute({}, { delays });
  assert.deepEqual(prefetchLogs(on), ["sent", "hit"]);
  assert.deepEqual(otherLogs(on), otherLogs(off));
});

console.log(`${checks - failures}/${checks} 通过`);
clearInterval(keepAlive);
cleanup();
if (failures) process.exitCode = 1;
