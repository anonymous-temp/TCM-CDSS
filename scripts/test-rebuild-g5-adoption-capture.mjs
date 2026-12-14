// 只在独立子进程中运行。模拟普通 JSON 与延迟结束的流，不连接模型或读取业务配置。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { channel } from "node:diagnostics_channel";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

assert.equal(globalThis.__cdssTraceAls, undefined);
const dir = mkdtempSync(join(tmpdir(), "cdss-g5-capture-"));
const hash = value => createHash("sha256").update(value).digest("hex");
const requests = new Map();
let endStream;
try {
  process.env.TRACE_DIR = dir;
  globalThis.fetch = async (_url, init) => {
    const { content, finish, stream } = JSON.parse(init.body);
    if (stream) {
      return new Response(new ReadableStream({
        start(controller) {
          const event = JSON.stringify({choices:[{delta:{content}, finish_reason:finish}]});
          controller.enqueue(new TextEncoder().encode("data: "+event+"\n\n"));
          endStream = () => controller.close();
        },
      }));
    }
    return new Response(JSON.stringify({choices:[{message:{content}, finish_reason:finish}]}));
  };
  await import("./audit/capture-model-calls-als.mjs");
  const decision = channel("cdss.audit.model-adoption");
  const send = (content, finish="stop", stream=false) =>
    fetch("https://fixture.invalid/chat/completions",{body:JSON.stringify({content,finish,stream})});
  const raw = '{"candidate":{"name":"合成首稿"}}';
  const firstPatch = '{"candidate":{"name":"合成补丁"}}';
  const dosePatch = '{"candidate":{"name":"合成剂量"}}';
  for (const key of ["direct","clean","once","twice","ambiguous","partial","none","late","stream"]) {
    const traceRequests = [];
    requests.set(key,traceRequests);
    await globalThis.__cdssTraceAls.run({key,run:1,stage:"prescribe",traceRequests},async () => {
      if (key !== "none") await send(raw,key==="partial"?"length":"stop",key==="stream");
      if (key === "ambiguous") await send(raw);
      if (key === "direct") await send(raw,"length");
      const record = {part:"prescribe",digest:hash(raw)};
      if (["clean","once","twice"].includes(key)) {
        const source = {initial:hash(raw),normalized:hash("合成清洗字节"),steps:[]};
        record.source = source;
        if (key === "once") delete source.normalized;
        if (key !== "clean") {
          for (const patch of key === "once" ? [firstPatch] : [firstPatch,dosePatch]) {
            await send(patch);
            const result = hash("合成拼接产物"+patch);
            source.steps.push({base:source.steps.at(-1)?.result ?? source.normalized ?? source.initial,
              patch:hash(patch),result,doseIndex:patch===dosePatch?0:null});
            record.digest = result;
          }
        }
      }
      decision.publish(record);
      if (key === "late") await send(raw);
      if (key === "stream") endStream();
    });
  }
  await globalThis.__cdssTraceFlush();
  await globalThis.__cdssTraceFlush();
  const folder = join(dir,"decisions");
  const rows = readdirSync(folder).map(f=>JSON.parse(readFileSync(join(folder,f),"utf8")));
  assert.equal(rows.length, requests.size);
  for (const [key,meta] of requests) {
    const chosen = rows.filter(r=>r.key===key);
    assert.equal(chosen.length,1);
    const [row] = chosen;
    assert.equal(row.processSession,globalThis.__cdssTraceProcessSession);
    assert.match(row.processSession,/^[a-f0-9]{32}$/);
    assert.ok(!JSON.stringify(row).includes("合成"));
    const expected = ["partial","ambiguous","none"].includes(key) ? [null]
      : meta.slice(0,key==="twice"?3:key==="once"?2:1).map(r=>r.id);
    assert.deepEqual(row.callIds,expected,key);
    for (const id of expected.filter(Boolean)) {
      const call = JSON.parse(readFileSync(join(dir,id+".json"),"utf8"));
      assert.equal(call.key,key);
      assert.equal(call.processSession,row.processSession);
    }
  }
  console.log("G5 capture: 9 synthetic adoption cases passed");
} finally {
  rmSync(dir,{recursive:true,force:true});
}
