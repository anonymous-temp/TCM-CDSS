import { createHash } from "node:crypto";
import type { ClassicEvidenceIndex, ClassicEvidenceIndexRecord } from "./tcm-classic-evidence.server";

type PageMap = { stride: number; offsets: number[]; total: number; counts: (string | number)[][]; digest: string };
type Lookup = Pick<ClassicEvidenceIndex,"sources" | "byFormula" | "crossTitled"> & {
  indexed: ReadonlyMap<string,number>;
  recordAt: (position:number) => ClassicEvidenceIndexRecord | undefined;
};

// 位置、来源计数和原索引共同核对。仅按记录号解码所需段，不按名字剪裁行或改变排序。
export function readClassicPages(bytes: Buffer, map: PageMap): Lookup | undefined {
  const {stride, offsets, total, counts, digest} = map;
  if (!Number.isSafeInteger(stride) || stride<1 || !Number.isSafeInteger(total) || total<1 ||
      !Array.isArray(offsets) || offsets.length!==Math.ceil(total/stride)+1 || !Array.isArray(counts)) return;
  const fingerprint = createHash("sha256").update(bytes).update(JSON.stringify([stride,offsets,total,counts])).digest("hex");
  if (fingerprint!==digest) return;
  const indexed=new Map<string,number>();
  for (const [source,count] of counts) {
    if (typeof source!=="string" || typeof count!=="number" || !Number.isSafeInteger(count) || count<1) return;
    indexed.set(source,count);
  }
  if ([...indexed.values()].reduce((a,b)=>a+b,0)!==total) return;
  const directory: ClassicEvidenceIndex = JSON.parse(bytes.toString("utf8",0,offsets[0]) +
    bytes.toString("utf8",offsets[offsets.length-1]));
  const cache = new Map<number, ClassicEvidenceIndexRecord[]>();
  const recordAt = (position:number) => {
    if (!Number.isSafeInteger(position) || position<0 || position>=total) return;
    const block = Math.floor(position/stride);
    let rows = cache.get(block);
    if (!rows) {
      const end = offsets[block+1] - (block+2===offsets.length ? 0 : 1);
      const chunk:ClassicEvidenceIndexRecord[] = JSON.parse("[" + bytes.toString("utf8",offsets[block],end) + "]");
      if (chunk.length!==Math.min(stride,total-block*stride)) throw new Error("classic evidence page length");
      if (cache.size>=64) cache.delete(cache.keys().next().value!);
      cache.set(block,chunk);
      rows=chunk;
    }
    return rows[position%stride];
  };
  return {...directory,indexed,recordAt};
}

export function readClassicIndex(bytes: Buffer, map: PageMap): Lookup {
  const paged = readClassicPages(bytes, map);
  if (paged) return paged;
  // 索引重新生成而定位表滞后时回到全量读取，沿用缺索引时的告警行为。
  const original: ClassicEvidenceIndex = JSON.parse(bytes.toString("utf8"));
  const indexed=new Map<string,number>();
  for (const row of original.records) indexed.set(row.source,(indexed.get(row.source)??0)+1);
  return {...original,indexed,recordAt:position=>original.records[position]};
}
