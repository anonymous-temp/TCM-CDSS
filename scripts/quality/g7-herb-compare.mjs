// 合成查询只读本地受治理表。两个版本在独立进程串行执行，逐条比较完整结果的摘要。
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";

const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const [base, next] = process.argv.slice(2);
if (base === "--collect") {
  const root = realpathSync(next);
  const src = join(root,"src");
  const jiti = createJiti(import.meta.url,{
    alias: { "@": src, "server-only": join(root,"node_modules/next/dist/compiled/server-only/empty.js") },
  });
  const lib = name => jiti.import(join(src,"lib",name+".ts"));
  const raw = name => JSON.parse(readFileSync(join(src,"data",name+".json"),"utf8"));
  const k = await lib("tcm-knowledge");
  const {textbookModificationCandidates: candidates} = await lib("herb-application-fit");
  const {herbTreatsFinding} = await lib("herb-application-indications");
  const catalog = raw("tcm-knowledge").herbs;
  const table = raw("tcm-herb-application-indications").herbs;
  const names = [...new Set([...k.listKnowledgeHerbNames(), ...catalog.flatMap(r=>[r.name,...r.aliases]),
    ...Object.keys(table), "", "不在知识表的药", "炒白术", "细生地", "炙草", "干地黄", "生姜片", "白术饮片"])];
  const symptoms = [...new Set(Object.values(table).flatMap(rows=>rows.flatMap(e=>e.uses.flatMap(u=>u.symptoms))))];
  const probes = [
    "失眠","头晕","头晕目眩","面色少华","眩晕","便秘","胃脘胀痛","咳嗽",
    "乏力","瘙痒","纳差","夜尿频多","大便溏薄","气短","舌淡苔白","心悸",
    "头痛","偏头痛","无头痛","否认头痛，现头痛","伴 头 晕","头痛！","舌象：淡红","症状：头痛",
    "未问头痛","家人头痛","头痛三天","咳嗽３日","“失眠”","小便：频数","一日数次","",
    ...Array.from({length:32},(_,i)=>symptoms[i*31%symptoms.length]),
  ];
  const cases = [
    {syndromeText:"心脾两虚证、气虚、血虚、心、脾"},
    {syndromeText:"肝阳上亢证、阴虚、肝"}, {syndromeText:"风热犯表、肺"}, {syndromeText:""},
  ];
  const queries = Array.from({length: Math.ceil(probes.length/8)},(_,i)=>[
    probes.slice(8*i,8*i+8),cases[i%4],i%2 ? ["酸枣仁","炒白术","黄耆","炙草"] : [], i%3 ? 500 : 5,
  ]);
  const bytes = digest([catalog,table,names,queries]);
  const safety = names.map(name => digest([k.getTcmHerbDoseLimit(name),k.getTcmHerbRiskProfile(name),
    k.getTcmHerbGenerationSafetyProfile(name),k.getTcmHerbFunctionText(name),k.nonPharmacopoeiaDoseReference(name)]));
  const elapsed = start => {const {user,system}=process.cpuUsage(start);return (user+system)/1000;};
  const hashes = [], cpu = [];
  let nonempty=0;
  for (let round=0; round<2; round++) {
    const start=process.cpuUsage();
    for (const query of queries) {
      const rows=candidates(...query);
      hashes.push(digest(rows));
      if (rows.length) nonempty++;
    }
    cpu.push(elapsed(start));
  }
  const matches = probes.map(p=>digest(Object.keys(table).map(h=>herbTreatsFinding(h,p))));
  process.stdout.write(JSON.stringify({bytes,safety,hashes,cpu,nonempty,matches,herbs:Object.keys(table).length}));
} else {
  assert.ok(base && next, "node scripts/quality/g7-herb-compare.mjs BASE CANDIDATE");
  const collect = path => JSON.parse(execFileSync(process.execPath,[fileURLToPath(import.meta.url),"--collect",realpathSync(path)],
    {cwd:realpathSync(path),encoding:"utf8",maxBuffer:4*1024*1024}));
  assert.notEqual(realpathSync(base),realpathSync(next));
  const a=collect(base), b=collect(next);
  assert.equal(a.bytes,b.bytes,"输入或受治理表不一致");
  assert.ok(a.nonempty && a.nonempty===b.nonempty);
  for (const k of ["safety","matches","hashes"]) {
    assert.equal(a[k].length,b[k].length);
    a[k].forEach((hash,i)=>assert.equal(hash,b[k][i],k+" "+i));
  }
  console.log(JSON.stringify({matched:true, names:a.safety.length,pairs:a.herbs*a.matches.length,
    orderedLists:a.hashes.length,nonempty:a.nonempty,inputs:a.bytes,cpuMs:{base:a.cpu,candidate:b.cpu}}));
}
