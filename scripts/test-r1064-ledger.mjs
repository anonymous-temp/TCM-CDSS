// Round 47 S1a: observation-only rewrite ledger. The changed-sentence integrity check it fed was removed (round 115).
import assert from "node:assert/strict";
import fs from "node:fs";
import { createJiti } from "jiti";
const jiti = createJiti(import.meta.url, { alias: { "@": `${process.cwd()}/src`, "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js` } });
const ledger = await jiti.import("../src/lib/delivery-rewrite-ledger.ts");
const scope = await jiti.import("../src/lib/delivery-rewrite-ledger.server.ts");
const selected = new Set((process.env.R1064_LEDGER_CHECKS || "").split(",").filter(Boolean));
let failures = 0; let checks = 0;
const check = async (id, text, run) => { if (selected.size && !selected.has(id)) return; checks++; try { await run(); console.log(`✓ ${id} ${text}`); } catch (e) { failures++; console.error(`✗ ${id} ${text}\n  ${e.stack || e}`); } };
const ctx = { requestId: "synthetic-ledger", stage: "diagnose", mode: "shadow" };
const presentation = { ruleId: "test.presentation", ruleVersion: "1", expected: { kind: "presentation", ruleVersion: "1" } };
await check("1.1", "开关缺省关闭，off 保留引用、字节及异常", async () => {
  assert.equal(scope.deliveryRewriteLedgerMode(undefined), "off"); assert.equal(scope.deliveryRewriteLedgerMode("invalid"), "off");
  const original = { text: "未诉未诉😀" };
  const out = await scope.withRewriteLedger(ctx, () => ledger.traceProjection("off", original, x => x), "off");
  assert.equal(out.value, original); assert.deepEqual(out.ledger, []);
  await assert.rejects(scope.withRewriteLedger(ctx, () => { throw Error("same failure"); }, "off"), /same failure/);
});
await check("1.2", "未登记 replace 被最终快照记为 unattributed，无变化不计", () => {
  const store = ledger.createRewriteLedger(ctx);
  store.snapshot("late", { text: "记录甲。", untouched: "原样" }, { text: "记录乙。", untouched: "原样" });
  assert.equal(store.events.length, 1); assert.equal(store.events[0].attribution, "unattributed"); assert.equal(store.events[0].path, "/diagnose/text");
});
await check("1.3", "数组删除、换位维持 occurrence，删除留 tombstone", () => {
  const store = ledger.createRewriteLedger(ctx);
  const original = { rows: [{ id: "a", text: "甲句。" }, { id: "b", text: "乙句。" }, { id: "c", text: "丙句。" }] };
  const edited = { rows: [{ id: "a", text: "甲改。" }, original.rows[1], original.rows[2]] };
  store.snapshot("first", original, edited, presentation);
  const id = store.events.find(e => e.after === "甲改。").occurrenceId;
  const final = { rows: [edited.rows[2], edited.rows[0]] };
  store.snapshot("reorder", edited, final, presentation);
  const moved = store.events.find(e => e.occurrenceId === id);
  assert.equal(moved.path, "/diagnose/rows/1/text");
  assert.ok(store.events.some(e => e.before === "乙句。" && e.tombstone));
});
await check("1.4", "相同句按字段和句内 occurrence 分开，JSON Pointer 转义", () => {
  const store = ledger.createRewriteLedger(ctx);
  store.snapshot("duplicates", { rows: ["同句。", "同句。"], "a/b~": "旧句。" }, { rows: ["同句改。", "同句改。"], "a/b~": "新句。" }, presentation);
  assert.equal(new Set(store.events.map(e => e.occurrenceId)).size, 3);
  assert.ok(store.events.some(e => e.path === "/diagnose/a~1b~0"));
});
await check("1.5", "同一句多次改写携带全链", async () => {
  const result = await scope.withRewriteLedger(ctx, () => ledger.traceProjection("outer", { text: "甲句。" }, input => ({ text:
    ledger.trackedText(presentation, { path: "/diagnose/text" }, x => x.replace("乙", "丙"), ledger.trackedText(presentation, { path: "/diagnose/text" }, x => x.replace("甲", "乙"), input.text)) })), "memory");
  assert.equal(result.ledger.length, 2); assert.equal(result.ledger[1].revision, 2);
});
await check("1.6", "并发及嵌套 off 请求不串台", async () => {
  const outputs = await Promise.all(["one", "two"].map(requestId => scope.withRewriteLedger({ ...ctx, requestId }, async () => {
    await Promise.resolve(); ledger.trackedText(presentation, { path: "/diagnose/text" }, () => requestId, "old");
    await scope.withRewriteLedger(ctx, () => ledger.trackedText(presentation, { path: "/diagnose/text" }, () => "off", "old"), "off");
    return requestId;
  }, "memory")));
  outputs.forEach(o => { assert.equal(o.ledger.length, 1); assert.equal(o.ledger[0].requestId, o.value); assert.equal(o.ledger[0].after, o.value); });
});
await check("1.7", "原地修改也取到改前快照，memory/archive 不写文件", async () => {
  const out = await scope.withRewriteLedger(ctx, () => ledger.traceProjection("mutate", { text: "旧句。" }, x => { x.text = "新句。"; return x; }), "archive");
  assert.equal(out.ledger[0].before, "旧句。"); assert.equal(out.value.text, "新句。");
});
await check("1.8", "五族真实叶子入口均可观测且与 off 逐字等价", async () => {
  const surface = await jiti.import("../src/lib/delivered-surface.ts");
  const summary = await jiti.import("../src/lib/diagnosis-visible-summary.ts");
  const formula = await jiti.import("../src/lib/formula-analysis-review.ts");
  const provenance = await jiti.import("../src/lib/tcm-formula-provenance.ts");
  const herbs = await jiti.import("../src/lib/herb-processing-forms.ts");
  const jobs = [
    () => surface.projectDeliveredReasoning({ schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose", overview: { tcmDisease: "胃痛", primarySyndrome: "肝胃不和证" }, diagnosticRationale: { tcm: { syndromeRationale: "病历尚未确认口苦是否存在。" } } }),
    () => summary.unrecordedNegativesAsNotReported("无口苦。", "胃部胀满。"),
    () => formula.tidyPunctuation("甲，，乙。"),
    () => provenance.renamedDiseaseMentions("诊为耳鸣。", "耳鸣", "耳鸣耳聋"),
    () => herbs.withProcessedHerbMentions("当归活血。", new Map([["当归", "当归尾"]])),
  ];
  for (const job of jobs) {
    const off = await scope.withRewriteLedger(ctx, job, "off"); const on = await scope.withRewriteLedger(ctx, job, "memory");
    assert.deepEqual(on.value, off.value); assert.ok(on.ledger.length > 0, JSON.stringify(on.value)); assert.ok(on.ledger.every(e => e.ruleId !== "unattributed"));
  }
});
await check("1.9", "唯一字段的真实叶子链绑定路径并按规则计命中", async () => {
  const out = await scope.withRewriteLedger(ctx, () => ledger.traceProjection("final", { text: "旧句。" }, x => ({ text:
    ledger.observeTextRewrite(presentation, x.text, () => "新句。") })), "memory");
  assert.equal(out.ledger.length, 1); assert.equal(out.ledger[0].path, "/diagnose/text"); assert.equal(out.ledger[0].attribution, "leaf"); assert.equal(out.ledger[0].observationOnly, undefined);
});
await check("1.10", "替换有 id 的数组项产生新增和删除，不借用旧 occurrence", () => {
  const store = ledger.createRewriteLedger(ctx);
  const prior = { rows: [{ id: "a", text: "旧项。" }] };
  store.snapshot("seed", prior, prior, presentation);
  store.snapshot("replace", prior, { rows: [{ id: "b", text: "新项。" }] }, presentation);
  const removed = store.events.find(e => e.before === "旧项。"); const added = store.events.find(e => e.after === "新项。");
  assert.equal(removed.tombstone, true); assert.notEqual(removed.occurrenceId, added.occurrenceId);
});
await check("4.3", "台账模块无 Node/server-only 依赖（浏览器端可引用）", () => {
  for (const name of ["delivery-rewrite-ledger", "delivery-gate-types"]) {
    const source = fs.readFileSync(`src/lib/${name}.ts`, "utf8"); assert.ok(!/from ["']node:|import ["']server-only/u.test(source));
  }
});
console.log(JSON.stringify({ checks, failures }));
if (failures) process.exitCode = 1;
