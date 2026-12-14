// 离线测量压缩流派索引后的候选覆盖。只输出合计，不回显病例、键、药名、模型原文。
// 在归档环境中从项目根目录运行 node scripts/quality/g7-lineage-recall.mjs GROUP ...
// 仅比较模型实际提名的行，不把提名当作医学标准，也不以行召回率代替交付盲评。
import { createJiti } from "jiti";
import { lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";

const LIMITS = [4, 8, 16, 32, 64, 96];
const digest = text => createHash("sha256").update(text).digest("hex");

// 一个分片内的二元词频只依赖索引行。每个字对对同一行最多贡献一次。
// 只用于比较检索顺序，不改变后续逐条核对及证据要求。
export function buildLineageSearch(rows, variants = []) {
  function grams(text) {
    let value = text.normalize("NFKC");
    for (const [variant, canonical] of variants) value = value.replaceAll(variant, canonical);
    const pairs = new Set();
    for (const segment of value.match(/\p{Script=Han}+/gu) ?? []) {
      const chars = [...segment];
      for (let i=1;i<chars.length;i++) pairs.add(chars[i-1]+chars[i]);
    }
    return pairs;
  }
  const postings = new Map();
  const lengths = [];
  for (const [i,row] of rows.entries()) {
    const positions = row.positions ?? row.entries.flatMap(e => e.positions);
    const clues = positions.filter(p => p.part === "识证" && p.role !== "相反" && !p.needsReread)
      .flatMap(p => [...p.signs,...p.when]);
    const terms = grams([row.name,...row.entries.flatMap(e => [...e.diseases,...e.patterns]),...clues].join(" "));
    lengths.push(terms.size);
    for (const term of terms) {
      if (!postings.has(term)) postings.set(term,[]);
      postings.get(term).push(i);
    }
  }
  const mean = lengths.reduce((n,x)=>n+x,0) / rows.length || 1;
  return record => {
    const scores = new Float64Array(rows.length);
    for (const term of grams(record)) {
      const locations = postings.get(term);
      if (!locations) continue;
      const weight = Math.log((rows.length + 1) / (locations.length + 0.5));
      for (const i of locations) scores[i] += weight / (1 + lengths[i] / mean);
    }
    return [...scores.keys()].filter(i=>scores[i] > 0).sort((i,j)=>scores[j]-scores[i] || i-j);
  };
}

function ensure(test,code) {
  if (!test) throw Object.assign(new Error(code),{name:"Measurement"});
}
function readJson(root,name) {
  const p = join(root,name);
  ensure(lstatSync(p).isFile() && realpathSync(p) === p,"invalid_file");
  return JSON.parse(readFileSync(p,"utf8"));
}
export const emptyStats = () => ({ calls:0, tokens:0, rows:0, nominations:0, nonempty:0, unobserved:0,
  thresholds:LIMITS.map(limit=>({ limit, retained:0, all:0, first:0, offered:0 })) });
export function reviewNominations(stats,size,ranking,picks,limit,usage) {
  ensure(Number.isInteger(size) && size>0 && Number.isInteger(limit) && limit>0 && Array.isArray(ranking)
    && new Set(ranking).size===ranking.length && ranking.every(i=>Number.isInteger(i) && i>=0 && i<size),"invalid_rank");
  stats.calls++;
  if (!Number.isInteger(usage) || usage<=0 || !Array.isArray(picks) ||
    !picks.every(n=>Number.isInteger(n) && n>=1 && n<=size)) {
    stats.unobserved++;
    return;
  }
  stats.tokens+=usage;
  stats.rows+=size;
  const selected=[...new Set(picks)].slice(0,limit).map(n=>n-1);
  stats.nominations+=selected.length;
  stats.nonempty+=Number(selected.length>0);
  for (const t of stats.thresholds) {
    const top=new Set(ranking.slice(0,t.limit));
    t.offered+=top.size;
    if (!selected.length) continue;
    const hits=selected.filter(n=>top.has(n)).length;
    t.retained+=hits;
    t.all+=Number(hits===selected.length);
    t.first+=Number(top.has(selected[0]));
  }
}

export async function measureLineageRecall(dirs) {
  ensure(dirs.length>0,"missing_group");
  const root=process.cwd();
  const jiti=createJiti(import.meta.url,{fsCache:false,alias:{"@":join(root,"src"),"server-only":"/dev/null"}});
  const lib=file=>jiti.import(join(root,"src/lib",file+".ts"));
  const {loadLineageEntryFile}=await lib("lineage-entry-library.server");
  const {resolveLineageCode}=await lib("tcm-lineage-codes");
  const {lineagePickInternalsForTests:picker}=await lib("lineage-entry-pick.server");
  ensure(typeof picker.lineagePickRecord==="function","missing_record_parser");
  const {signSpellingVariants}=readJson(join(root,"src/data"),"lineage-entry-recall-lexicon.source.json");
  const stats=emptyStats();
  let cases=0,groups=0;
  const seenDirs=new Set();
  const indexes=new WeakMap();
  for (const group of dirs) {
    const path=resolve(group);
    const traces=join(path,"trace");
    ensure(realpathSync(traces)===traces && !seenDirs.has(path),"invalid_group");
    seenDirs.add(path);
    const byKey=new Map();
    const manifest=new Map();
    for (const name of readdirSync(traces)) {
      if (!name.endsWith(".json")) continue;
      const t=readJson(traces,name);
      ensure(name.endsWith(".json") && t.run===1 && typeof t.key==="string" && typeof t.stage==="string","invalid_trace");
      manifest.set(name.slice(0,-5),[t.key,t.stage]);
      if (!t.sys?.startsWith("以下是") || !t.sys.split("\n")[0].slice(0,50).includes("原著的方证索引")) continue;
      ensure(t.run===1 && !t.replay && typeof t.key==="string","invalid_trace");
      if (!byKey.has(t.key)) byKey.set(t.key,[]);
      byKey.get(t.key).push(t);
    }
    for (const name of readdirSync(path)) {
      if (!name.endsWith(".r1.json")) continue;
      const data=readJson(path,name);
      const requests=data.measurement?.traceRequests;
      ensure(Array.isArray(requests),"missing_manifest");
      for (const req of requests) {
        const binding=manifest.get(req.id);
        ensure(binding && binding[0]===data.key && binding[1]===req.stage,"unmatched_trace");
        manifest.delete(req.id);
      }
      if (!byKey.has(data.key)) continue;
      const state=data.input;
      ensure(state && data.run===1 && name===data.key+".r1.json","invalid_case");
      const file=await loadLineageEntryFile(resolveLineageCode(state.tcmLineagePreference));
      ensure(file,"missing_dictionary");
      const {shards}=picker.formulaIndex(file);
      const byHeader=new Map(shards.map(s=>[digest(s.system.slice(0,160)),s]));
      ensure(byHeader.size===shards.length,"duplicate_header");
      const record=picker.lineagePickRecord(state);
      ensure(record.trim().length>0,"empty_record");
      for (const t of byKey.get(data.key)) {
        const header=digest(t.sys);
        const shard=byHeader.get(header);
        ensure(shard,"unmatched_shard");
        byHeader.delete(header);
        if (!indexes.has(shard)) indexes.set(shard,buildLineageSearch(shard.rows,signSpellingVariants));
        const ranking=indexes.get(shard)(record);
        let picks;
        if (t.status===200) {
          try { picks=JSON.parse(t.content)?.picks; } catch { /* 记缺证 */ }
        }
        reviewNominations(stats,shard.rows.length,ranking,picks,shard.limit,t.usage?.prompt_tokens);
      }
      ensure(!byHeader.size,"missing_shard");
      byKey.delete(data.key);
      cases++;
    }
    ensure(!manifest.size && !byKey.size,"unmatched_trace");
    groups++;
  }
  return {groups,cases,...stats,complete:stats.unobserved===0 && stats.nominations>0};
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url) {
  try {
    const report=await measureLineageRecall(process.argv.slice(2));
    console.log(JSON.stringify(report));
    if (!report.complete) process.exitCode=2;
  } catch(error) {
    const code = error instanceof Error && error.name === "Measurement" ? error.message : "input_or_runtime_error";
    console.error("lineage_measure_failed",code);
    process.exitCode=2;
  }
}
