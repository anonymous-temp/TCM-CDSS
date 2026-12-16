import assert from "node:assert/strict";
import { createJiti } from "jiti";
import { resolve } from "node:path";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import syndromeJson from "../src/data/tcm-syndrome-lexicon.json" with { type: "json" };

const {
  controlledTermMatch,
  normalizeControlledSemanticText,
  prefilterControlledSemanticCandidates,
  validatedClosedSetDecision,
} = await import("../src/lib/controlled-semantic-normalization.ts");
const { retrieveTcmFormulaCandidatesForReasoning } = await import("../src/lib/tcm-formula-indications.ts");
const { semanticPrompt } = await import("../src/lib/m03-terminology-prompt.ts");

let cases = 0;
const check = (condition, message) => {
  cases += 1;
  assert.ok(condition, message);
};

const syndromeCandidates = syndromeJson.entries
  .filter((item) => item.termClass !== "category_heading")
  .map((item) => ({ id: item.id, canonical: item.canonical, aliases: item.aliases || [] }));
const shortlist = prefilterControlledSemanticCandidates("痰热蒙扰心神", syndromeCandidates, 24);
const governedPhlegmFire = shortlist.find((item) => item.canonical === "痰火扰神");
check(Boolean(governedPhlegmFire), "generic lexical prefilter must retain the governed semantic equivalent without a case-specific regex");

// 预筛按静态词典构建索引。截取前缀仅改变排序的工作量。
// 下面是 68ea3f0 的原算法逐字参照实现：新实现必须与它逐项同序，含「正分不足 limit 时零分项补齐」。
{
  const TERM_PUNCTUATION = /[\s，,。.!！?？；;：:、（）()【】\[\]《》"'“”‘’_\-/\\]+/g;
  const norm = (v) => typeof v === "string" ? v.normalize("NFKC").replace(TERM_PUNCTUATION, "").toLowerCase().trim() : "";
  const chars = (v) => new Set([...v]);
  const grams = (v, w) => !v ? new Set() : v.length <= w ? new Set([v]) : new Set(Array.from({ length: v.length - w + 1 }, (_, i) => v.slice(i, i + w)));
  const dice = (l, r) => { if (!l.size || !r.size) return 0; let o = 0; for (const x of l) if (r.has(x)) o += 1; return (2 * o) / (l.size + r.size); };
  const score = (input, c) => {
    let best = 0;
    for (const v of [c.canonical, ...c.aliases].map(norm).filter(Boolean)) {
      if (v === input) return 100;
      const containment = v.includes(input) || input.includes(v) ? Math.min(v.length, input.length) / Math.max(v.length, input.length) : 0;
      best = Math.max(best, containment * 8 + dice(grams(input, 2), grams(v, 2)) * 6 + dice(chars(input), chars(v)) * 3 +
        Number(input[0] === v[0]) * 0.25 + Number(input.at(-1) === v.at(-1)) * 0.25);
    }
    return best;
  };
  const reference = (inputValue, candidates, limit = 24) => {
    const input = norm(inputValue);
    if (!input) return [];
    return candidates.map((c) => ({ c, s: score(input, c) }))
      .sort((a, b) => b.s - a.s || a.c.canonical.localeCompare(b.c.canonical) || a.c.id.localeCompare(b.c.id))
      .slice(0, Math.max(1, limit)).map((x) => x.c.id);
  };
  // 多次截取前缀时，未见的最佳同分项可能出现在最后。零分补齐先查大前缀再查小前缀，
  // 同名同 ID 的不同原行也必须保持原序，不能用 ID 去重后比较。
  const repeated = Array.from({length:317}, (_,i) => ({
    canonical: "表" + String((316-i)%67).padStart(3,"0"),
    id: String(i%3), aliases: i%13===0 ? ["甲", "甲", "乙甲"] : i%4 ? ["乙"] : [],
  }));
  const original = repeated.map(row=>({...row, aliases:[...row.aliases]}));
  for (const q of ["甲","乙","甲和乙","表000","Ω","𠮷","表"]) {
    for (const size of [1,2,24,51,5,128,157,159,317,9,1]) {
      const expect = repeated.map(c=>({ c, s:score(norm(q),c) }))
        .sort((a,b)=>b.s-a.s || a.c.canonical.localeCompare(b.c.canonical) || a.c.id.localeCompare(b.c.id))
        .slice(0,size);
      const got = prefilterControlledSemanticCandidates(q,repeated,size);
      assert.equal(got.length,expect.length);
      for (const [i,{c}] of expect.entries()) assert.equal(got[i],c);
      cases++;
    }
  }
  assert.deepEqual(repeated,original);
  const inputs = ["痰热蒙扰心神", "肝胃不和", "脾虚湿盛", "心脾两虚", "a", "", "湿热下注证", "不寐"];
  for (let i = 0; i < syndromeCandidates.length; i += 97) inputs.push(syndromeCandidates[i].canonical.slice(1));
  for (const input of inputs) for (const limit of [1, 24, 60]) {
    assert.deepEqual(prefilterControlledSemanticCandidates(input, syndromeCandidates, limit).map((c) => c.id), reference(input, syndromeCandidates, limit), `prefilter order drift: ${input}/${limit}`);
    cases += 1;
  }
  const tiny = [{ id: "b", canonical: "乙", aliases: [] }, { id: "a", canonical: "甲", aliases: ["丙"] }, { id: "c", canonical: "乙", aliases: [] }];
  for (const input of ["甲", "丁", "乙丙"]) for (const limit of [1, 2, 3, 10]) {
    assert.deepEqual(prefilterControlledSemanticCandidates(input, tiny, limit).map((c) => c.id), reference(input, tiny, limit), `zero-score fill drift: ${input}/${limit}`);
    cases += 1;
  }
  // 检查索引的召回与顺序。多次出现的字与别名不能重复加分，两个别名不能拼作一个。
  // 首尾半个代理对也能影响旧版排序。检查插入顺序、同名并列和全零补位。
  const row = (id, canonical, ...aliases) => ({ id, canonical, aliases });
  const tricky = [row("a", "甲", "乙乙", "丙", "乙乙"), row("b", "乙丙"),
    row("c", "a-1", "Ａ１"), row("d", "A1"), row("e", "𠀀乙"), row("f", "甲𠀁"),
    row("g", "𠀁甲"), row("h", "𠂊"), row("i", "？"), row("j", "乙乙甲", "甲乙乙"),
    row("k", "甲乙甲乙甲乙", "甲甲甲", "𠀁𠀁𠀁", "Ｘ", "X"), row("l", "乙甲", "乙乙乙", "乙甲")];
  const queries = ["甲", "乙乙丙", "Ａ(１)", "甲乙", "丙", "乙乙乙", "𠀁", "𠀃乙", "乙𠀁", "𠂊𠀀", "𠀀", "\ud840", "X", "", "？", "甲乙甲乙甲", "𠀁𠀁甲", "甲甲丙", "丙甲乙"];
  for (const table of [tricky, [...tricky].reverse(), [...tricky, tricky[0]]]) {
    for (const input of queries) for (const limit of [0, 1, 3, 9, 12]) {
      const got = prefilterControlledSemanticCandidates(input, table, limit);
      assert.deepEqual(got.map(c => c.id), reference(input, table, limit));
      got.length = 0;
      cases += 1;
    }
  }
}

// 从服务端实际装载的七张词典逐个反推唯一性，避免测试复制拼表规则。
// 测试只读取模块内的词典与请求组装函数，不发网络请求，不读模型缓存。
{
  const filename = resolve("src/lib/controlled-semantic-normalization.server.ts");
  const loader = createJiti(import.meta.url, { fsCache: false, alias: {
    "@": resolve("src"), "server-only": resolve("node_modules/next/dist/compiled/server-only/empty.js"),
  } });
  const { tables, target, targetCacheKey, rememberMapping, readStoredCache, memoryCache,
    persistCacheAndVerifyEntry, confidenceFloor } = await loader.evalModule(
    readFileSync(filename, "utf8") + "\nexport { CANDIDATES as tables, makeTarget as target, targetCacheKey, rememberMapping, readStoredCache, memoryCache, persistCacheAndVerifyEntry, confidenceFloor };",
    { filename, async: true },
  );
  // 仅用一次性合成缓存。回读旧格式和多余字段时，不把病历文字写回。
  const dir = mkdtempSync(resolve(tmpdir(), "terms-storage-"));
  const cache = resolve(dir, "example.json");
  const saved = new Map(["CONTROLLED_TERMINOLOGY_CACHE_PATH","CONTROLLED_TERMINOLOGY_MIN_CONFIDENCE"].map(k=>[k,process.env[k]]));
  try {
    process.env.CONTROLLED_TERMINOLOGY_CACHE_PATH = cache;
    process.env.CONTROLLED_TERMINOLOGY_MIN_CONFIDENCE = "bad-number";
    assert.equal(confidenceFloor(),0.8);
    const sample = {key:"m1", namespace:"medicine_clinical_concept",fieldPath:"retrieval.example",
      input:"SYNTHETIC-PRIVATE-999",candidates:["x","y"].map(id=>({id,canonical:id,aliases:["test"],metadata:{axis:"test"}}))};
    const model = "stub";
    const key = rememberMapping(sample,model,{candidate:sample.candidates[1],confidence:0.9});
    for (const edit of [
      {input:"SYNTHETICPRIVATE999"}, {fieldPath:"retrieval.other"}, {candidates:[...sample.candidates].reverse()},
      {candidates:sample.candidates.map(c=>({...c,aliases:["changed"]}))},
      {candidates:sample.candidates.map(c=>({...c,metadata:{axis:"other"}}))},
    ]) assert.notEqual(targetCacheKey({...sample,...edit},model),key);
    assert.notEqual(targetCacheKey(sample,"other-model"),key);
    process.env.CONTROLLED_TERMINOLOGY_MIN_CONFIDENCE = "0.95";
    assert.notEqual(targetCacheKey(sample,model),key);
    process.env.CONTROLLED_TERMINOLOGY_MIN_CONFIDENCE = "0.80";
    assert.equal(targetCacheKey(sample,model),key);
    assert.equal(await persistCacheAndVerifyEntry(key),true);
    assert.equal(statSync(cache).mode & 0o777,0o600);
    const payload = JSON.parse(readFileSync(cache,"utf8"));
    const row = payload.entries[0];
    assert.deepEqual(Object.keys(row).sort(),["confidence","createdAt","key","position"]);
    assert.equal(row.position,1);
    assert.doesNotMatch(JSON.stringify(payload),/synthetic|private|retrieval|stub/i);
    const reload = async (entries, schemaVersion = payload.schemaVersion) => {
      memoryCache.clear();
      writeFileSync(cache,JSON.stringify({entries,schemaVersion}));
      await readStoredCache();
    };
    const dirty = {...row,normalizedInput:sample.input};
    await reload([dirty],"controlled-semantic-cache-v1");
    assert.equal(memoryCache.size,0);
    for (const edit of [{confidence:0.79},{confidence:1.1},{position:-1},{position:"1"},{createdAt:"private"},{key:"bad"}]) {
      await reload([{...row,...edit}]);
      assert.equal(memoryCache.size,0);
    }
    await reload([dirty]);
    assert.deepEqual(memoryCache.get(key),row);
    assert.equal(await persistCacheAndVerifyEntry(key),true);
    assert.deepEqual(JSON.parse(readFileSync(cache,"utf8")),payload);
  } finally {
    memoryCache.clear();
    for (const [name,value] of saved) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
    rmSync(dir,{recursive:true,force:true});
  }
  const stats = { terms: 0, ambiguous: 0 };
  assert.equal(Object.keys(tables).length, 7);
  for (const [namespace, table] of Object.entries(tables)) {
    const legacy = new Map();
    for (const row of table) {
      for (const name of [row.canonical, ...row.aliases]) {
        const token = normalizeControlledSemanticText(name);
        if (!token) continue;
        const old = legacy.get(token);
        legacy.set(token, old && old.id !== row.id ? null : row);
      }
    }
    for (const [token] of legacy) {
      assert.equal(controlledTermMatch(table, token), legacy.get(token) ? "exact" : "ambiguous");
      stats.terms++;
      if (!legacy.get(token)) stats.ambiguous++;
    }
    const novel = "synthetic-unlisted-term-12345";
    const group = target("test", namespace, "test", novel);
    check(group?.input === novel && group.candidates.length > 0, "未收录输入应保留受控映射");
    const tied = [...legacy.keys()].find((key) => legacy.get(key) === null);
    if (tied) check(target("test", namespace, "test", tied)?.candidates.length > 0, "送核的名称仍须送核");
  }
  console.log("Closed terminology index", stats);
}

const target = {
  key: "m1",
  namespace: "tcm_syndrome",
  fieldPath: "overview.primarySyndrome",
  input: "痰热蒙扰心神",
  candidates: shortlist,
};
{
  const special = { ...target, key: "m2", namespace: "icd10", input: "含换行\n和引号\"的字段",
    candidates: [
      { id: "J00", canonical: "甲", aliases: [], metadata: { level: "category" } },
      { id: "J01", canonical: "乙", aliases: Array.from({ length: 11 }, (_, i) => `A${i}`) },
      { id: "J02", canonical: "丙", aliases: [] },
    ] };
  const group = [target, special, { ...target, key: "m3", candidates: syndromeCandidates }];
  const original = semanticPrompt(group);
  const rows = (message) => JSON.parse(message.split("\n").at(-1));
  const expected = group.map(({key,namespace,input,candidates}) => ({key,namespace,input,
    candidates:candidates.map(({id,canonical,aliases,metadata}) =>
      ({id,canonical,aliases:aliases.slice(0,8),...(metadata ? {metadata} : {})})) }));
  assert.deepEqual(rows(original), expected);
  check(validatedClosedSetDecision(target, {key: "m1", candidateId: "J00", confidence: 1}) == null,
    "ID from another target must never be accepted");
}
// 2026-09-20 起单次闭集调用（原为同一提示词连发两遍取一致）。受理判据仍守住：闭集内、置信度下限、弃权不映射。
check(
  validatedClosedSetDecision(target, { key: "m1", candidateId: governedPhlegmFire.id, confidence: 0.88 }, 0.8)?.candidate.id === governedPhlegmFire.id,
  "one in-set high-confidence decision may form one controlled suggestion",
);
check(
  validatedClosedSetDecision(target, { key: "m1", candidateId: "NOT-IN-CLOSED-SET", confidence: 0.99 }) == null,
  "an invented ID must be rejected",
);
check(
  validatedClosedSetDecision(target, { key: "m1", candidateId: governedPhlegmFire.id, confidence: 0.79 }, 0.8) == null,
  "a decision below the confidence floor must abstain",
);
check(
  validatedClosedSetDecision(target, { key: "m1", candidateId: null, confidence: 0.99 }) == null,
  "an explicit model abstention must never form a mapping",
);
check(
  validatedClosedSetDecision(target, { key: "m2", candidateId: governedPhlegmFire.id, confidence: 0.99 }) == null,
  "a decision for another target key must not be borrowed",
);

const reasoningWithMapping = (status) => ({
  overview: {
    primarySyndrome: "痰热蒙扰心神",
    overallPathogenesis: "痰热内扰，心神不宁",
    tcmDifferentials: [],
  },
  pathogenesis: {
    summary: "痰热内扰心神",
    locationDifferentiation: { items: ["心"], details: [] },
    natureDifferentiation: { items: ["痰", "热"], rootDeficiency: [], branchExcess: ["痰", "热"] },
    chain: [{ pathogenesis: "痰热内扰心神", therapyDirection: "理气化痰、清胆和胃" }],
  },
  therapy: {
    overallPrinciple: "祛邪",
    overallMethod: "理气化痰、清胆和胃",
    subTherapies: [],
  },
  terminologyMappings: [{
    namespace: "tcm_syndrome",
    fieldPath: "overview.primarySyndrome",
    originalText: "痰热蒙扰心神",
    candidateId: governedPhlegmFire.id,
    canonical: governedPhlegmFire.canonical,
    resolvedBy: "deepseek_closed_set",
    status,
    confidence: 0.88,
    model: "deepseek-v4-flash",
    cache: "miss",
  }],
});
const suggestedRecall = retrieveTcmFormulaCandidatesForReasoning(reasoningWithMapping("suggested"), 10);
const suggestedWendan = suggestedRecall.find((item) => item.name === "温胆汤");
check(Boolean(suggestedWendan), "a semantic mapping may add the governed formula to the recall union");
check(suggestedWendan?.positiveSufficiency === false, "an unconfirmed semantic mapping must not lock a named formula");
check(/待医生确认/.test(suggestedWendan?.positiveSufficiencyBasis || ""), "the recall trace must expose the confirmation boundary");
const confirmedWendan = retrieveTcmFormulaCandidatesForReasoning(reasoningWithMapping("clinician_confirmed"), 10)
  .find((item) => item.name === "温胆汤");
check(confirmedWendan?.positiveSufficiency === true, "the same governed ID may authorize positive sufficiency only after explicit clinician confirmation");

await import("./test-rebuild-g7-terminology.mjs");
console.log(JSON.stringify({ cases, failures: 0 }));
