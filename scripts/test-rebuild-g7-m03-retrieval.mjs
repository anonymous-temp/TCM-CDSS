// 教材病证目录的检索索引与旧逐行扫描逐项同序；另起进程核对开方前提示词每次只排一次教材病证。
// （v2 的检索裁剪与合并写法已删除，2026-12-16。）
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createJiti } from "jiti";

const ROOT = process.cwd();
{
  const result = spawnSync(process.execPath, ["--max-old-space-size=1536", "scripts/test-rebuild-g7-textbook-once.mjs"], { stdio: "inherit" });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, "教材排序次数与整份提示词检查失败");
}

const source = (file) => readFileSync(resolve(ROOT, file), "utf8");
const jiti = createJiti(import.meta.url, {
  fsCache: false,
  alias: { "@": `${ROOT}/src`, "server-only": `${ROOT}/node_modules/next/dist/compiled/server-only/empty.js` },
});
const evaluate = (file, text = source(file)) => jiti.evalModule(text, { filename: resolve(ROOT, file), async: true });

let cases = 0;
const check = async (name, run) => {
  cases += 1;
  try {
    await run();
  } catch (error) {
    console.error(`✗ ${name}\n  ${error instanceof Error ? error.stack || error.message : String(error)}`);
    process.exitCode = 1;
  }
};

  await check("教材目录按正名、别名及交付名检索，与旧逐行扫描同序，查询不改变索引", async () => {
    // 在测试进程内读取私有教材表，避免把鉴别或患者筛选函数加到生产导出。
    const file = "src/lib/tcm-textbook-syndromes.ts";
    const api = await evaluate(file, source(file) + `
export function inspectSectionLookup() {
  return { SYNDROME_LOOKUP, CANDIDATE_BOOK_PRIORITY, syndromeCore, COMPOSITE_SYNDROME_RULES, elementPromotionSource, elementClosureSource,
    DISEASES, SECTION_INDEX, compact, splitTextbookDiseaseSubtype, subtypeParentDisease,
    diseasesNamed, bookOrderFor, textbookSectionDeliveryName, sectionsDeliveredAs, tcmDifferentialDiseaseFitsPatient };
}`);
    const {DISEASES,SECTION_INDEX:index,compact,splitTextbookDiseaseSubtype,subtypeParentDisease,
      diseasesNamed,bookOrderFor,textbookSectionDeliveryName,sectionsDeliveredAs,tcmDifferentialDiseaseFitsPatient} = api.inspectSectionLookup();
    const all = new Set(), alternatives = new Set(), deliver = new Set();
    const lookup = new Map(DISEASES.map((item,i) => [item,i]));
    const ids = list => list.map(item => lookup.get(item));
    const before = DISEASES.map(item => {
      const name = compact(item.disease), display = compact(textbookSectionDeliveryName(item.disease));
      const keys = [name,...item.aliases.map(compact)];
      for (const key of [item.disease,...item.aliases]) all.add(key);
      for (const key of keys) alternatives.add(key);
      if (display !== name) deliver.add(display);
      return {item,name,display,keys};
    });
    const select = pred => before.filter(pred).map(row => row.item);
    assert.equal(index.names.size, new Set(before.map(r=>r.name)).size);
    assert.equal(index.aliases.size,alternatives.size);
    assert.equal(index.delivered.size,deliver.size);
    for (const key of alternatives) {
      assert.deepEqual(ids(index.names.get(key) ?? []), ids(select(r=>r.name===key)));
      assert.deepEqual(ids(index.aliases.get(key)), ids(select(r=>r.keys.includes(key))));
    }
    assert.ok(deliver.size);
    for (const key of deliver) {
      assert.deepEqual(ids(index.delivered.get(key)), ids(select(r=>r.name!==key && r.display===key)));
      for (const ageYears of [8,14,35]) for (const sex of ["男","女"]) {
        const wanted = compact(splitTextbookDiseaseSubtype(key).disease).replace(/类病$/u, "");
        const old = select(r=>wanted.length>=2 && r.name!==wanted && r.display===wanted &&
          (r.item.bookKey!=="erke" || ageYears<14) &&
          !(sex==="男" && (r.item.bookKey==="fuke" || /妇|产科/u.test(r.item.department))) &&
          tcmDifferentialDiseaseFitsPatient(r.item.disease,{sex}));
        const visited = old.slice(0,1);
        assert.deepEqual(ids(sectionsDeliveredAs(key,[],{sex,ageYears})),ids(old));
        assert.deepEqual(ids(sectionsDeliveredAs(key,visited,{sex,ageYears})),ids(old.slice(1)));
      }
    }
    for (const label of ["","疖","疣","痈","症","类病","血证（鼻衄）","鼻衄","合成病名","  血 证  ","咳嗽类病"]) all.add(label);
    for (const name of [...all].filter(x=>x.length>=2).slice(0,50)) all.add("合成"+name);
    const scan = (name,age) => {
      const split=splitTextbookDiseaseSubtype(name);
      const parent=split.subtype?split.disease:subtypeParentDisease(name);
      const wanted=compact(parent||name).replace(/类病$/u,"");
      if (!wanted) return [];
      const order=bookOrderFor(age);
      const exact=select(r=>r.keys.includes(wanted));
      if (wanted.length<2 && !exact.length) return [];
      const loose=exact.length?exact:select(r=>r.name.length>=2 && (r.name.includes(wanted)||wanted.includes(r.name)));
      const rank=key=>order.includes(key)?order.indexOf(key):order.length;
      return loose.sort((a,b)=>rank(a.bookKey)-rank(b.bookKey)||a.disease.localeCompare(b.disease));
    };
    for (const age of [undefined,13,14,45]) for (const name of all) {
      const found=diseasesNamed(name,age);
      const reference=ids(scan(name,age));
      assert.deepEqual(ids(found),reference);
      found.length=0;
      assert.deepEqual(ids(diseasesNamed(name,age)),reference,"返回数组必须隔离");
    }
    for (const key of alternatives) assert.deepEqual(ids(index.aliases.get(key)),ids(select(r=>r.keys.includes(key))));
    // 用独立逐行谓词核对两个可检索名称、同名歧义和教材范围，比较行本身及顺序。
    const { SYNDROME_LOOKUP:syndromes, CANDIDATE_BOOK_PRIORITY:priority, syndromeCore:core,
      COMPOSITE_SYNDROME_RULES:composites, elementPromotionSource:promotion, elementClosureSource:closure } = api.inspectSectionLookup();
    const eligible = DISEASES.filter(d=>priority[d.bookKey]<=1).flatMap(d=>d.rows);
    const labels = eligible.map(row=>({row, name:core(row.syndromeName), label:core(row.syndrome)}));
    const names = new Set(labels.flatMap(item=>[item.name,item.label]));
    assert.equal(syndromes.owners.size,names.size);
    let ambiguous=0, duplicates=0;
    for (const name of names) {
      const expected=labels.filter(item=>item.name===name || item.label===name).map(item=>item.row);
      const got=syndromes.owners.get(name);
      assert.equal(got.length,expected.length);
      for (const [i,row] of expected.entries()) assert.equal(got[i],row);
      if(new Set(expected.map(row=>row.disease)).size>1) ambiguous++;
      if(expected.some(row=>core(row.syndrome)===core(row.syndromeName))) duplicates++;
    }
    assert.ok(ambiguous>0 && duplicates>0 && eligible.length<DISEASES.flatMap(d=>d.rows).length);
    const rules = [...composites,...promotion.rules];
    const targets = new Set(rules.map(rule=>core(rule.composite)));
    assert.equal(syndromes.primaries.size,targets.size);
    for(const target of targets) {
      const expected=new Set(rules.filter(rule=>core(rule.composite)===target).flatMap(rule=>rule.primary.map(core)));
      assert.deepEqual(syndromes.primaries.get(target),expected);
    }
    const qualified = new Set(closure.qualifiedComposites.map(rule=>core(rule.to)));
    assert.equal(syndromes.qualified.size,qualified.size);
    for(const target of qualified) {
      const first=closure.qualifiedComposites.find(rule=>core(rule.to)===target);
      assert.equal(syndromes.qualified.get(target),core(first.from));
    }
    console.log("证型目录对照",JSON.stringify({rows:eligible.length,keys:names.size,ambiguous,duplicates,composites:targets.size,qualified:qualified.size}));
    console.log("教材目录对照", {sections:DISEASES.length, names:all.size, aliases:alternatives.size, delivered:deliver.size});
  });
console.log(JSON.stringify({ suite: "rebuild-g7-m03-retrieval", cases, failures: process.exitCode ? "see above" : 0 }));
