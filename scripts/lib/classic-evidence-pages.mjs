// 只从构建出的索引逐字节定位记录，索引的排序、收录和截断都由原生成器负责。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const data = new URL("../../src/data/",import.meta.url);
const source = new URL("tcm-classic-evidence-formula-index.json",data);
const output = new URL("tcm-classic-evidence-pages.json",data);

export function buildClassicPages(bytes,records=JSON.parse(bytes.toString("utf8")).records) {
  const marker = Buffer.from('"records":[');
  const begin = bytes.indexOf(marker);
  assert.ok(begin >= 0 && Array.isArray(records) && records.length);
  const counts = new Map();
  const stride = 64, offsets = [];
  let pos=begin+marker.length;
  for (const [i,row] of records.entries()) {
    if (i%stride===0) offsets.push(pos);
    assert.ok(typeof row.source==="string" && row.source);
    counts.set(row.source,(counts.get(row.source)??0)+1);
    const buffer=Buffer.from(JSON.stringify(row));
    assert.ok(bytes.subarray(pos,pos+buffer.length).equals(buffer),"古籍索引行无法逐字节复原");
    pos+=buffer.length;
    if (i+1<records.length) assert.equal(bytes[pos++],44);
  }
  assert.equal(bytes[pos],93);
  offsets.push(pos);
  const pages={stride,offsets,total:records.length,counts:[...counts]};
  const digest=createHash("sha256").update(bytes).update(JSON.stringify([stride,offsets,pages.total,pages.counts])).digest("hex");
  return {...pages,digest};
}

export function writeClassicPages(records) {
  const pages=buildClassicPages(readFileSync(source),records);
  writeFileSync(output,JSON.stringify(pages)+"\n");
}

if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) writeClassicPages();
