// Run in a child with a fresh TRACE_DIR. All responses are synthetic and local.
import assert from "node:assert/strict";
import { channel } from "node:diagnostics_channel";
import { createHash } from "node:crypto";
import { createJiti } from "jiti";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
const dir = process.env.TRACE_DIR;
assert.ok(dir && !existsSync(dir));
const plain = JSON.stringify({choices:[{message:{content:"data: 内容"},finish_reason:"stop"}],usage:{prompt_tokens:6}});
const stream = [
  {choices:[{delta:{content:"甲"}}]},
  {choices:[{delta:{content:"乙"},finish_reason:"length"}]},
  {choices:[],usage:{prompt_tokens:7}},
].map(chunk=>"data: "+JSON.stringify(chunk)+"\n\n").join("") + "data: [DONE]\n";
globalThis.fetch = async (_url, init)=>{
  const body = JSON.parse(init.body);
  if (body.fail) throw new Error("synthetic");
  return new Response(body.stream ? stream : plain);
};
await import("./audit/capture-model-calls-als.mjs");
const jiti = createJiti(import.meta.url, { alias: {
  "server-only": join(process.cwd(), "node_modules/next/dist/compiled/server-only/empty.js"),
} });
const { recordMedicinePlan } = await jiti.import("../src/lib/model-adoption.server.ts");
const row = { type:"中成药", name:"合成条目", evidenceId:"LOCAL-INST-123", evidenceFingerprint:"sha256:" + "f".repeat(64),
  relationship:"固定的关系说明。", correspondingProblem:"绝不能写入回执的患者叙述" };
const url = "https://fixture.invalid/chat/completions";
const ctx = {key:"x",run:1,stage:"diagnose",traceRequests:[]};
await globalThis.__cdssTraceAls.run(ctx, async () => {
  const first = fetch(url, {body:"{}"});
  assert.equal(ctx.traceRequests.length, 1);
  assert.equal(await (await first).text(), plain);
  channel("cdss.audit.model-adoption").publish({part:"tcm",digest:"a".repeat(64)});
  assert.equal(ctx.traceRequests.length, 1);
  ctx.stage = "prescribe";
  recordMedicinePlan([]);
  recordMedicinePlan([row]);
  await fetch(url,{body:JSON.stringify({stream:true})});
  channel("cdss.audit.model-replay").publish({body:"{}",text:plain});
  await assert.rejects(fetch(url,{body:JSON.stringify({fail:true})}),/synthetic/);
  await globalThis.__cdssTraceFlush();
});
const decisions = readdirSync(join(dir,"decisions")).map(f => JSON.parse(readFileSync(join(dir, "decisions", f), "utf8")));
assert.equal(decisions.length, 2);
const plan = decisions.find(d => d.part === "medicine_plan");
const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const fields = [hash([row.type, row.name, row.evidenceId, row.evidenceFingerprint, row.relationship])];
assert.ok(Number.isSafeInteger(plan.t));
assert.deepEqual(plan, { key: "x", run:1, stage:"prescribe", t:plan.t, part:"medicine_plan", fields, digest:hash(fields) });
assert.deepEqual(ctx.traceRequests.map(x=>x.stage),["diagnose","prescribe","prescribe","prescribe"]);
assert.deepEqual(ctx.traceRequests.map(x=>x.id+".json").sort(),readdirSync(dir).filter(n=>n.endsWith(".json")).sort());
const calls = ctx.traceRequests.map(({id,stage})=>{
  const row = JSON.parse(readFileSync(join(dir,id+".json"),"utf8"));
  assert.equal(row.stage,stage);
  return [row.content,row.finishReason,row.usage?.prompt_tokens,!!row.replay,!!row.failed];
});
assert.deepEqual(calls,[
  ["data: 内容","stop",6,false,false],
  ["甲乙","length",7,false,false],
  ["data: 内容","stop",6,true,false],
  [undefined,undefined,undefined,false,true],
]);
