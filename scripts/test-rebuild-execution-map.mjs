// 隔离生成一份带未进入分支、同一行两条路径及 Unicode 的 TypeScript 源文件。
// 输出不得含原文、运行参数、机器路径、未加载函数的命中或初始化伪命中。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createJiti } from "jiti";
import { executionMap, lineMap } from "./quality/g0-execution-map.mjs";
import { checkedBatch } from "./quality/g0-replay-map.mjs";

const hash = b => createHash("sha256").update(b).digest("hex");
const serialize = rows => Buffer.from(JSON.stringify(rows));
const data = serialize([{input:{chiefComplaint:"private-value"}}, {input:{chiefComplaint:"private-value"}}]);
assert.equal(checkedBatch(data,2,hash(data),"gate").distinctInputs,1);
assert.throws(()=>checkedBatch(data,1,hash(data),"gate"));
assert.throws(()=>checkedBatch(data,2,"0".repeat(64),"gate"));
assert.throws(()=>checkedBatch(data,2,hash(data),"projection"));
assert.throws(()=>checkedBatch(data,2,hash(data),"other"));
for (const values of [[{}],[{input:[]}],[],[null]]) {
  const bytes = serialize(values);
  assert.throws(()=>checkedBatch(bytes,values.length,hash(bytes),"gate"));
}
const result = {input:{chiefComplaint:"private-value"},diagnose:{status:200,structured:{stage:"diagnose"}},
  prescribe:{status:200,structured:{stage:"prescribe"}}};
for (const broken of ["ok","status","stage"]) {
  const row = structuredClone(result);
  if (broken === "status") row.diagnose.status = 503;
  if (broken === "stage") row.prescribe.structured.stage = "diagnose";
  const b = serialize([row]);
  const f = ()=>checkedBatch(b,1,hash(b),"projection");
  if (broken === "ok") assert.equal(f().distinctInputs,1);
  else assert.throws(f);
}

const base = mkdtempSync(join(tmpdir(),"execution-map-"));
const source = [
  'const tag:string = "private-source🔎";',
  'let calls = 0;',
  'export function observe(input: string): string {',
  '  calls++;',
  '  if (input === tag) {',
  '    return tag;',
  '  }',
  '  const label = "🌲"; return calls ? label : "unused";',
  '}',
  'export function never() {',
  '  return "unused";',
  '}',
].join("\n");

try {
  mkdirSync(join(base,"src/lib"),{recursive:true});
  mkdirSync(join(base,"src/app/api"),{recursive:true});
  const file = join(base,"src/lib/fixture.ts");
  writeFileSync(file,source);
  writeFileSync(join(base,"src/lib/not-imported.ts"),"export const n = 42;\n");
  const report = await executionMap(base,async()=>{
    const j = createJiti(import.meta.url,{sourceMaps:true,tryNative:false,fsCache:false,moduleCache:false});
    const {observe} = await j.import(file);
    return ()=>assert.equal(observe("private-value"),"🌲");
  });
  assert.equal(report.loaded,1);
  assert.equal(report.files.length,2);
  assert.equal(report.files[1].coverage,undefined);
  const {coverage:c} = report.files[0];
  for (const l of [4,5,8]) assert.ok(c.observed.includes(l));
  for (const l of [1,2]) assert.ok(c.initializationOnly.includes(l));
  for (const l of [6,11]) assert.ok(c.unobserved.includes(l));
  assert.ok(c.partial.includes(8));
  assert.equal(new Set([...c.initializationOnly,...c.unobserved,...c.observed]).size,c.mapped);
  assert.equal(c.initializationOnly.length+c.unobserved.length+c.observed.length,c.mapped);
  assert.doesNotMatch(JSON.stringify(report),/private-source|private-value|execution-map-|🌲/);
  assert.equal(report.files[0].sha256,hash(source));

  const raw = {version:3,sources:[file],names:[],sourcesContent:[source],mappings:"AAAA"};
  const generated = obj => "(function (exports) { 0;\n//# sourceMappingURL=data:application/json;base64,"+
    Buffer.from(JSON.stringify(obj)).toString("base64")+"\n});";
  const s = generated(raw);
  const hit = [{ranges:[{startOffset:0,endOffset:s.length,count:1}]}];
  assert.deepEqual(lineMap(file,source,s,[],hit).observed,[1]);
  for (const v of [s.slice(0,32),generated({...raw,sources:["/wrong"]}),
    generated({...raw,sourcesContent:["other"]}),generated({...raw,sources:[]})]) {
    assert.throws(()=>lineMap(file,source,v,[],hit));
  }
  for (const count of [-1,Number.NaN]) {
    assert.throws(()=>lineMap(file,source,s,[],[{ranges:[{startOffset:0,endOffset:s.length,count}]}]));
  }
  assert.throws(()=>lineMap(file,source,s,[],[{ranges:[{startOffset:1,endOffset:s.length+1,count:1}]}]));
  await assert.rejects(executionMap(base,async()=>()=>{}));
} finally {
  rmSync(base,{recursive:true,force:true});
}
console.log("Source-mapped execution checks passed");
