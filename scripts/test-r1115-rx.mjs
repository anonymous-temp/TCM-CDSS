// 第一一五轮（2026-12-23）「开方与随访提速」：只改先后顺序与重复计算，交付内容逐字不变。整链打桩、不外联（scripts/lib/r1115-m04-route.mjs）。
//  A 随访作文提前算：用生产缺省开关（不设 CDSS_M04_FINAL_CONTENT），首轮写完药味与加减时就按「预测的交付处方」发作文请求；
//    随后随访路由发出的请求与它逐字相同，不另发；终稿改了药名就不命中、照常现算；开方与随访内容与关掉预取时逐字相同。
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

clearInterval(keepAlive);
if (failures) { console.error(`${failures} failed`); process.exit(1); }
console.log("test-r1115-rx: all passed");
process.exit(0);
