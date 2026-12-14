// 合成的多个核对目标共用受治理词表。独立按提示反解发出的 JSON，与旧请求逐字段、逐行核对。
// 只报告 UTF-8 字节。是否实际省 token、映射质量是否保持，仍以同日配对的模型回执为准。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { semanticPrompt, terminologyTransport } from "../src/lib/m03-terminology-prompt.ts";
import { prefilterControlledSemanticCandidates, validatedClosedSetDecision } from "../src/lib/controlled-semantic-normalization.ts";
import { MEDICINE_CLINICAL_CONCEPTS } from "../src/lib/medicine-clinical-concepts.ts";
import syndrome from "../src/data/tcm-syndrome-lexicon.json" with { type: "json" };
import nature from "../src/data/tcm-nature-lexicon.json" with { type: "json" };
import location from "../src/data/tcm-location-lexicon.json" with { type: "json" };
import icd from "../src/data/icd10-diagnosis-index.json" with { type: "json" };

const wire = message => JSON.parse(message.split("\n").at(-1));
const payload = message => {
  const groups = wire(message);
  if (!Array.isArray(groups[0])) return groups;
  assert.match(message, /每组为 \[key,namespace,input,candidates\].*level/);
  return groups.map(row => {
    assert.ok(Array.isArray(row) && [4,5].includes(row.length));
    const [key, namespace, input, candidates, level] = row;
    if (!Array.isArray(candidates)) {
      assert.equal(row.length, 4);
      assert.deepEqual(Object.keys(candidates), ["sameCandidatesAs","order"]);
      return { key, namespace, input, ...candidates };
    }
    if (row.length === 5) assert.equal(typeof level, "string");
    return { key, namespace, input, ...(level ? { level } : {}), candidates };
  });
};
const unpack = groups => {
  const definitions = new Map();
  const byKey = new Map();
  return groups.map(({ key, namespace, input, level: groupLevel, candidates, sameCandidatesAs, order }) => {
    if (sameCandidatesAs) {
      const from = byKey.get(sameCandidatesAs);
      assert.equal(from.namespace, namespace);
      assert.deepEqual([...order].sort((a,b) => a-b), from.candidates.map((_,i) => i));
      return { key, namespace, input, candidates: order.map(i => from.candidates[i]) };
    }
    const resolved = candidates.map(row => {
      const [id, ...cells] = row.split("|");
      const identity = JSON.stringify([namespace, id]);
      if (!cells.length) {
        assert.ok(definitions.has(identity), "必须先在同一命名空间给出定义");
        return definitions.get(identity);
      }
      let candidate;
      if (namespace === "icd10") {
        const level = groupLevel ?? (["category","subcategory"].includes(cells[0]) ? cells.shift() : "diagnosis");
        const [canonical, ...names] = cells;
        candidate = { id, canonical, aliases: names.length ? names.map(n => n === "=" ? canonical : n) : [canonical], metadata: { level } };
      } else if (namespace === "medicine_clinical_concept") {
        assert.ok(cells.length <= 2);
        candidate = { id, canonical: cells[0], aliases: [], metadata: { axis: cells[1] ?? "problem" } };
      } else {
        candidate = { id, canonical: cells[0], aliases: cells.slice(1) };
      }
      assert.equal(definitions.has(identity), false, "重复候选应复用先前的定义");
      definitions.set(identity, candidate);
      return candidate;
    });
    const group = { key, namespace, input, candidates: resolved };
    byKey.set(key, group);
    return group;
  });
};
const canonical = table => table.entries.filter(row => row.termClass !== "category_heading")
  .map(({ id, canonical, aliases = [] }) => ({ id, canonical, aliases }));
const coded = ({ code, name, aliases = [], level }) => ({ id: code, canonical: name, aliases, metadata: { level } });
const medicine = MEDICINE_CLINICAL_CONCEPTS.map(({ key, axis }, i) => ({
  id: "MED-CONCEPT-" + String(i + 1).padStart(3,"0"), canonical: key, aliases: [], metadata: { axis },
}));
const requests = [];
const groups = (namespace, dictionary, inputs, limit) => {
  for (const input of inputs) {
    const key = "m" + (requests.length + 1);
    requests.push({ key, namespace, fieldPath: "demo." + key, input,
      candidates: prefilterControlledSemanticCandidates(input, dictionary, limit) });
  }
};
groups("tcm_syndrome", canonical(syndrome), ["痰热蒙扰心神","痰气交阻不宁","阴虚火旺偏气滞"], 24);
groups("tcm_nature", canonical(nature), ["阴虚气滞","气虚血瘀","上火燥热"], 18);
groups("tcm_location", canonical(location), ["中焦脾胃","脾胃失调"], 18);
groups("icd10", icd.entries.filter(x => x.code.startsWith("J")).map(coded), ["呼吸道炎症待查","一般性鼻炎","慢阻肺疑发"], 24);
groups("medicine_clinical_concept", medicine, ["痰热蒙扰心神", "含分隔符|换行\n和引号\"的输入"], medicine.length);
const longAliases = Array.from({ length: 10 }, (_, i) => "别名" + i);
requests.push({ key: "m14", namespace: "tcm_formula", fieldPath: "demo.m14", input: "合成候选|引号\"\n换行",
  candidates: [{ id: "TCM-FORMULA-ABCDEF123456", canonical: "甲", aliases: longAliases }] });

// v1 文本与 885060cf 的固定指令摘要及原始字段逐字相同。
const plain = semanticPrompt([], false);
assert.equal(createHash("sha256").update(plain).digest("hex"), "10ffbf5629c18e5e5f951ffae83232d6b064140df6b7648d6c9082648e0b68d5");
const expected = requests.map(({ key, namespace, input, candidates }) => ({
  key, namespace, input, candidates: candidates.map(c => ({ ...c, aliases: c.aliases.slice(0,8) })),
}));
assert.equal(semanticPrompt(requests,false), plain.slice(0,-2) + JSON.stringify(expected));
const { targets, decode } = terminologyTransport(requests, true);
const prior = semanticPrompt(targets, true);
const current = semanticPrompt(targets, "lines");
assert.ok(current.startsWith(plain.slice(0, -2)));
assert.ok(wire(current).every(group => Array.isArray(group)));
assert.ok(wire(prior).every(group => !Array.isArray(group)));
assert.equal(wire(current).at(-2)[2], requests.at(-2).input, "输入中的分隔符、换行和引号须逐字保留");
const packed = payload(current);
const restored = unpack(packed);
assert.deepEqual(restored, payload(semanticPrompt(targets, false)));
assert.equal(packed.at(-2).sameCandidatesAs, packed.at(-3).key);
assert.ok(packed.some(g => g.candidates?.some(row => !row.includes("|"))));
let decisions = 0;
for (const [index, group] of restored.entries()) {
  for (const [pos, c] of group.candidates.entries()) {
    const answer = { key: group.key, candidateId: c.id, confidence: .9 };
    const [decision] = decode([answer]);
    assert.equal(validatedClosedSetDecision(requests[index], decision)?.candidate, requests[index].candidates[pos]);
    assert.equal(validatedClosedSetDecision(requests[index], { ...decision, confidence: .79 }), undefined);
    assert.deepEqual(decode([answer, answer]), []);
    decisions++;
  }
}
assert.deepEqual(decode([{ key: "m14", candidateId: restored[0].candidates[0].id, confidence: 1 }]), []);
const abstain = { key: "m14", candidateId: null, confidence: 1 };
assert.deepEqual(decode([abstain]), [abstain]);
const bytes = text => Buffer.byteLength(text);
assert.ok(bytes(current) < bytes(prior) * .85, "多目标合成请求相对上一版至少节省 15% 的字节");
// 还原旧行式 JSON。只比较候选组正文，开头的说明单独测，不把少发字段计成压缩收益。
const originalLines = packed.map((g,i) => {
  if (g.namespace !== "icd10") return g;
  return { ...g, candidates: g.candidates.map((row,j) => {
    if (!row.includes("|")) return row;
    const { id, canonical, aliases, metadata } = targets[i].candidates[j];
    const names = aliases.length === 1 && aliases[0] === canonical ? [] : aliases.slice(0,8);
    return [id, ...(g.level ? [] : [metadata.level]), canonical, ...names].join("|");
  }) };
});
const oldBody = bytes(JSON.stringify(originalLines));
const newBody = bytes(JSON.stringify(wire(current)));
assert.ok(newBody < oldBody * .93, "保留相同候选和输入，合成请求正文相对旧行式至少节省 7% 的字节");
for (const count of [2, 3, 4]) {
  const subset = [...targets.slice(-3,-1), ...targets.slice(0,count - 2)];
  const prompt = semanticPrompt(subset, "lines");
  assert.equal(Array.isArray(wire(prompt)[0]), count === 4);
  assert.deepEqual(unpack(payload(prompt)), payload(semanticPrompt(subset, false)));
}
for (const mutate of [
  rows => rows[1].splice(1,2,rows[1][2],rows[1][1]),
  rows => rows[0].push("unexpected", "extra"),
  rows => rows.at(-2)[3].order.reverse(),
]) {
  const rows = wire(current);
  mutate(rows);
  const altered = current.slice(0,current.lastIndexOf("\n") + 1) + JSON.stringify(rows);
  assert.throws(() => assert.deepEqual(unpack(payload(altered)), restored));
}

// 混合级别的同名 ICD 项必须逐个保留。多别名里的规范名可出现多次，位置也必须相同。
const triplets = Array.from({ length: 24 }, (_, i) => ({
  id: "TEST-" + String(30 + i) + [".000", "", ".1"][i % 3],
  canonical: "合成规范名",
  aliases: ["合成规范名","别名","合成规范名"],
  metadata: { level: ["diagnosis", "category", "subcategory"][i % 3] },
}));
const compactGroup = { ...targets[8], key: "m17", candidates: triplets };
const compactMessage = semanticPrompt([compactGroup], "lines");
const compressed = payload(compactMessage);
assert.match(compactMessage, /混合.*category.*subcategory.*diagnosis/);
assert.match(compactMessage, /别名列的 = 指规范名。/);
assert.deepEqual(compressed[0].candidates.slice(0,3), [
  "TEST-30.000|合成规范名|=|别名|=",
  "TEST-31|category|合成规范名|=|别名|=",
  "TEST-32.1|subcategory|合成规范名|=|别名|=",
]);
const fullTriplets = payload(semanticPrompt([compactGroup], false));
assert.deepEqual(unpack(compressed), fullTriplets);
const explicit = triplets.map(c => [c.id, c.metadata.level, c.canonical, ...c.aliases].join("|"));
assert.ok(bytes(JSON.stringify(compressed[0].candidates)) < bytes(JSON.stringify(explicit)) * .65);
for (const [i, expected, edit] of [[0, "规范名", "规范名|="], [1, "category|", ""], [2, "subcategory", "category"], [0, "|=|", "|甲|"]]) {
  const changed = structuredClone(compressed);
  changed[0].candidates[i] = changed[0].candidates[i].replace(expected, edit);
  assert.throws(() => assert.deepEqual(unpack(changed), fullTriplets));
}

// 相同 id 跨命名空间不能借用定义；同一组输入与候选顺序完全重复时仍保留单独的 key。
const again = [...targets, { ...targets[0], key: "m15" }, { ...targets[0], namespace: "tcm_formula", key: "m16" }];
const repeated = payload(semanticPrompt(again, "lines"));
assert.deepEqual(unpack(repeated), payload(semanticPrompt(again, false)));
assert.ok(repeated.at(-2).candidates.every(row => !row.includes("|")));
assert.ok(repeated.at(-1).candidates.every(row => row.includes("|")));

// 同编号跨越公共 level 和逐行 level，前后两种排列均须逐项还原。
const example = { id: "TEST.1", canonical: "甲", aliases: ["甲"], metadata: { level: "diagnosis" } };
const homogeneous = { ...targets[8], key: "m15", candidates: [example, { ...example, id: "TEST.2" }] };
const mixed = { ...targets[8], key: "m16", candidates: [
  example, { ...example, id: "TEST.3", aliases: ["甲", "别名"], metadata: { level: "category" } },
] };
for (const pair of [[homogeneous, mixed], [mixed, homogeneous]]) {
  const cross = [...targets, ...pair];
  const rows = payload(semanticPrompt(cross, "lines"));
  assert.equal(rows.at(-1).candidates[0], example.id);
  assert.deepEqual(unpack(rows), payload(semanticPrompt(cross, false)));
}
for (const level of ["category", "subcategory", "diagnosis"]) {
  const oneLevel = { ...compactGroup, candidates: triplets.filter(row => row.metadata.level === level) };
  const cross = [...targets, oneLevel];
  const message = semanticPrompt(cross,"lines");
  assert.equal(wire(message).at(-1)[4], level);
  assert.deepEqual(unpack(payload(message)), payload(semanticPrompt(cross, false)));
}
const conflicting = [...targets, homogeneous, { ...mixed, candidates: [
  { ...example, metadata: { level: "category" } }, mixed.candidates[1],
] }];
assert.equal(semanticPrompt(conflicting,"lines"), semanticPrompt(conflicting,true));

for (const change of [
  batch => { batch[0].candidates[0].canonical += "|"; },
  batch => { batch[0].candidates[0].aliases = ["x|y"]; },
  batch => { batch[0].candidates[0].id += "|"; },
  batch => { batch[0].candidates[0].metadata = { unknown: "x" }; },
  batch => { batch[8].candidates[0].aliases = []; },
  batch => { batch[8].candidates[0].metadata.extra = "x"; },
  batch => { batch[8].candidates[0].metadata.level = 123; },
  batch => { batch[8].candidates[0].metadata.level = "unsupported"; },
  batch => { batch[8].candidates[0].aliases = ["="]; },
  batch => { batch[8].candidates[0].canonical = "category"; },
  batch => { batch[8].candidates[0].canonical = "subcategory"; },
  batch => { batch.at(-2).candidates[0].aliases = ["x"]; },
  batch => { batch.at(-2).candidates[0].metadata.extra = "x"; },
  batch => { batch[0].key = batch[1].key; },
  batch => { batch[0].candidates.push(batch[0].candidates[0]); },
  batch => { batch.push({ ...batch[0], key:"new", candidates:[{ ...batch[0].candidates[0], canonical:"同号异名" }] }); },
  batch => { batch.push({ ...batch[0], key:"new", candidates:[{ ...batch[0].candidates[0], aliases:["别名变动"] }] }); },
]) {
  const modified = targets.map(target => structuredClone(target));
  change(modified);
  assert.equal(semanticPrompt(modified,"lines"), semanticPrompt(modified,true), "有歧义须整批回到元组");
}
for (const change of [
  batch => batch[0].candidates.reverse(),
  batch => { batch[8].candidates[0] += "|多写的别名"; },
  batch => batch.at(-2).order.reverse(),
  batch => { batch.at(-1).candidates[0] = "#999999"; },
]) {
  const modified = structuredClone(packed);
  change(modified);
  assert.throws(() => assert.deepEqual(unpack(modified), restored));
}

// 覆盖全部收录的 level 与别名组合，不能因程序复用名称而丢失编码或次序。
let lineRows = 0, tupleRows = 0;
for (let start = 0; start < icd.entries.length; start += 24) {
  const batch = [{ ...requests[8], candidates: icd.entries.slice(start, start + 24).map(coded) }];
  const message = semanticPrompt(batch,"lines");
  const before = semanticPrompt(batch,true);
  assert.ok(bytes(message) <= bytes(before));
  if (message === before) tupleRows += batch[0].candidates.length;
  else {
    assert.deepEqual(unpack(payload(message)), payload(semanticPrompt(batch,false)));
    lineRows += batch[0].candidates.length;
  }
}
assert.ok(lineRows > icd.entries.length * .95);
assert.equal(lineRows + tupleRows, icd.entries.length);

// 目录按级别排列，顺排测试的大多数批次只有同一级。再次把整份目录分成
// 24 段，同一位置交错取出，模拟实际预筛的混合级别，旧行式列出每行级别。
const stride = Math.ceil(icd.entries.length / 24);
let mixedRows = 0, mixedFallback = 0, explicitBytes = 0, compactBytes = 0;
for (let i = 0; i < stride; i++) {
  const candidates = [];
  for (let j = i; j < icd.entries.length; j += stride) candidates.push(coded(icd.entries[j]));
  const batch = [{ ...requests[8], candidates }];
  const message = semanticPrompt(batch,"lines");
  if (message === semanticPrompt(batch,true)) {
    assert.ok(candidates.some(c => !c.aliases.length), "仅空别名表回到元组");
    mixedFallback += candidates.length;
    continue;
  }
  const groups = payload(message);
  assert.deepEqual(unpack(groups), payload(semanticPrompt(batch,false)));
  assert.equal(groups[0].level, undefined);
  const originalRows = candidates.map(({ id, canonical, aliases, metadata }) => {
    const names = aliases.length === 1 && aliases[0] === canonical ? [] : aliases.slice(0,8);
    return [id, metadata.level, canonical, ...names].join("|");
  });
  explicitBytes += bytes(JSON.stringify(originalRows));
  compactBytes += bytes(JSON.stringify(groups[0].candidates));
  mixedRows += candidates.length;
}
assert.equal(mixedRows + mixedFallback, icd.entries.length);
assert.ok(mixedRows > icd.entries.length * .95);
assert.ok(compactBytes < explicitBytes * .88);
const caller = readFileSync(new URL("../src/lib/controlled-semantic-normalization.server.ts", import.meta.url), "utf8");
assert.match(caller, /const compact = m03V2Enabled\("slimPrompt"\);[\s\S]*?semanticPrompt\(targets, compact \? "lines" : false\)/);
assert.match(caller, /m03V2Enabled\("slimPrompt"\) \? \["m03-closed-set-lines-v6"\] : \[\]/);
console.log(JSON.stringify({ groups: requests.length, decisions, lineRows, tupleRows, oldBody, newBody,
  mixedRows, mixedFallback, explicitBytes, compactBytes, priorBytes: bytes(prior), currentBytes: bytes(current) }));
