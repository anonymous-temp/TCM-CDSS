// 离线反证。缺省加载真实安全层。低内存时 --light 只核对原文与清单，
// 两个大型语境模块换成调用即报错的哨兵，保留真实模型请求构造、解析和记账，fetch 只用进程内桩。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createJiti } from "jiti";
import { compareSynthetic, syntheticInputs } from "./quality/g7-discriminator.mjs";

const light = process.argv.includes("--light");
const jiti = createJiti(import.meta.url, { fsCache: false, alias: {
  "@": resolve("src"), "server-only": resolve("node_modules/next/dist/compiled/server-only/empty.js"),
} });
const anchors = JSON.parse(readFileSync("src/data/redflag-discriminators.source.json", "utf8")).quoteAnchors.byConcept;
const file = resolve("src/lib/redflag-discriminator-screen.server.ts");
const { alignQuoteToSource } = await jiti.import("../src/lib/source-quote-alignment.ts");
const { allergenScreenConcepts } = await jiti.import("../src/lib/allergen-profile.ts");
const allergies = new Set(allergenScreenConcepts().map(x => x.id));
const requests = [];
let transport = "ok";
const originalFetch = globalThis.fetch;
globalThis.fetch = async (_, init) => {
  const request = JSON.parse(init.body);
  requests.push(request);
  const content = transport === "partial" && request.model === "deepseek-flash" ? "!" : '{"present":[]}';
  return Response.json({
    id: "fixture", object: "chat.completion", model: request.model,
    choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }],
    ...(transport === "missingUsage" ? {} : { usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } }),
  });
};
Object.assign(process.env, {
  CDSS_SMALL_TASK_MEMO: "false", CDSS_MODEL_CALL_MEMO: "false", CDSS_REDFLAG_DISCRIMINATOR_SCREEN: "true",
  AI_TEXT_PROVIDER: "openai-compatible", CONTROLLED_TERMINOLOGY_MODEL: "deepseek-flash",
  REDFLAG_DISCRIMINATOR_SECOND_MODEL: "qwen3.8-flash",
  OPENAI_API_KEY: "test", OPENAI_MODEL: "deepseek-flash", OPENAI_BASE_URL: "https://api.deepseek.com",
  BAILIAN_QWEN_API_KEY: "test", BAILIAN_QWEN_MODEL: "qwen3.8-flash", BAILIAN_QWEN_BASE_URL: "https://dashscope.aliyuncs.com/compatible-mode/v1",
});
const screen = light ? jiti.evalModule(readFileSync(file, "utf8")
  .replace(/^import \{ (.+?) \} from "\.\/(clinical-facts|diagnosis-safety)";$/gm,
    (_, names) => names.split(", ").map(name => "const " + name + " = () => {throw Error('requires full test')};").join("\n")),
{ filename: file }) : await jiti.import(file);
const { buildRedflagDiscriminatorRequest: build, parseRedflagDiscriminatorScreen: parse } = screen;
const payload = request => JSON.parse(request.messages[1].content);
const rows = request => payload(request).checklist;
const ids = request => rows(request).map(x => x.id);
const inputs = syntheticInputs();
const original = inputs.map(({ record, ageMonths, pregnant }) => build(record, { ageMonths, pregnant }));
// 5ba2b781 的原始构造器，35 条合成输入（含妊娠和未知年龄）。
assert.equal(createHash("sha256").update(JSON.stringify(original)).digest("hex"),
  "1b4584bba1353befd77f2ff4d2cd49f5ebb12d5e875e97d9d90a3c38878af692");
const ages = [2, 48, 60, 192, 480, 828].map(ageMonths => ({ ageMonths })).concat([{}, { ageMonths: 348, pregnant: true }]);
let checked = 0, exclusions = 0, witnesses = 0;
function checkPair(record, patient, trial = build(record, patient, "anchored")) {
  const full = build(record, patient);
  assert.deepEqual(build(record, patient, "full"), full);
  assert.deepEqual(full.concepts, ids(full));
  assert.deepEqual(trial.concepts, full.concepts);
  assert.deepEqual(trial.messages[0], full.messages[0]);
  const data = payload(full);
  data.checklist = data.checklist.filter(({ id }) => allergies.has(id) || !anchors[id]?.length || anchors[id].some(word => record.indexOf(word) >= 0));
  assert.deepEqual(trial.messages[1], { role: "user", content: JSON.stringify(data) });
  const present = new Set(ids(trial));
  for (const id of allergies) assert(present.has(id));
  for (const id of full.concepts) if (!present.has(id)) {
    exclusions++;
    assert.deepEqual(parse(JSON.stringify({ present: [{ id, quote: record.slice(0, 120) }] }), trial.concepts, record), []);
  }
  checked++;
  return present;
}

for (const { record, ageMonths, pregnant } of inputs) checkPair(record, { ageMonths, pregnant });
for (const patient of ages) {
  assert.equal(build("  ", patient, "anchored"), undefined);
  for (const record of ["复诊", "既往有嗜睡，现否认嗜睡。", "是否发热未问。", "过敏史：否认鸡蛋过敏。"]) {
    checkPair(record, patient);
  }
}
const dormant = [];
for (const [id, terms] of Object.entries(anchors)) {
  const patient = ages.find(p => build("复诊", p).concepts.includes(id));
  if (!patient) dormant.push(id);
  for (const word of terms) {
    assert(word.length);
    if (patient) {
      assert(checkPair("否认" + word, patient).has(id));
      assert(checkPair(word + "记录", patient).has(id));
    } else {
      // 退出现行年龄清单的项只测原文约束，不手工增补到清单。
      assert.deepEqual(parse(JSON.stringify({ present: [{ id, quote: "复诊" }] }), [id], "复诊"), []);
    }
    witnesses++;
  }
}
assert.deepEqual(dormant, ["no-urine-12-18h"]);
assert.equal(witnesses, 345);

// 书写有差异时永远以对齐后的原文为准，包含紧凑标签和拉丁字母单错。
// 每个负例的模型 quote 看似满足字样，但从原文取出的 span 不满足。
for (const [kind, id, record, quote] of [
  ["normalized", "non-blanching-rash", "皮肤有紫 斑", "皮肤有紫斑"],
  ["field_compact", "dry-mucous-membranes", "舌质：干", "舌干"],
  ["latin_fuzzy", "new-oxygen-need-40pct", "FiQ2为50%", "FiO2为50%"],
]) {
  const aligned = alignQuoteToSource(quote, record);
  assert.equal(aligned?.status, kind);
  assert.equal(record.slice(aligned.start, aligned.end), aligned.span);
  assert(anchors[id].some(term => quote.includes(term)));
  const patient = ages.find(p => build(record, p).concepts.includes(id));
  assert(!checkPair(record, patient).has(id));
  assert.deepEqual(parse(JSON.stringify({ present: [{ id, quote }] }), build(record, patient).concepts, record), []);
}
for (const [kind, id, record, quote] of [
  ["exact", "grunting", "出现呻吟", "呻吟"],
  ["normalized", "non-blanching-rash", "皮肤有“紫斑”", "皮肤有紫斑"],
  ["field_compact", "dry-mucous-membranes", "舌质：干燥", "舌干燥"],
  ["latin_fuzzy", "new-oxygen-need-40pct", "FiO2为50%", "FiQ2为50%"],
]) {
  const aligned = alignQuoteToSource(quote, record);
  assert.equal(aligned?.status, kind);
  assert.equal(record.slice(aligned.start, aligned.end), aligned.span);
  const patient = ages.find(p => build(record, p).concepts.includes(id));
  assert(checkPair(record, patient).has(id));
  if (!light) {
    const raw = JSON.stringify({ present: [{ id, quote }] });
    assert.deepEqual(parse(raw, build(record, patient, "anchored").concepts, record), [{ conceptId: id, quote: aligned.span }]);
  }
}
if (!light) {
  for (const record of ["否认呻吟", "母亲有呻吟，孩子正常", "是否呻吟尚未询问"]) {
    const msg = JSON.stringify({ present: [{ id: "grunting", quote: "呻吟" }] });
    for (const mode of ["full", "anchored"]) {
      const req = build(record, ages[0], mode);
      assert(ids(req).includes("grunting"));
      assert.deepEqual(parse(msg, req.concepts, record), []);
    }
  }
}
for (const change of [
  data => { data.checklist = data.checklist.filter(x => x.id !== "grunting"); },
  data => { data.checklist = data.checklist.filter(x => !allergies.has(x.id)); },
  data => { data.checklist[0].算 = ""; },
  data => { data.record = "复诊"; },
]) {
  const bad = build("呻吟", ages[0], "anchored");
  const data = payload(bad);
  change(data);
  bad.messages[1].content = JSON.stringify(data);
  assert.throws(() => checkPair("呻吟", ages[0], bad), assert.AssertionError);
}

const identity = text => text;
const dry = await compareSynthetic(screen, identity, { pilot: false, live: false });
assert.equal(requests.length, 0);
assert(!dry.cleanPair);
const unusable = syntheticInputs().flatMap(item => {
  const asked = new Set(build(item.record, item).concepts);
  return (item.present || []).filter(id => asked.has(id) && anchors[id] &&
    anchors[id].every(word => !item.record.includes(word)));
});
assert.equal(dry.expectedWithoutAnchor, unusable.length);
assert(unusable.includes("does-not-wake"));
assert(dry.anchored.chars < dry.full.chars && dry.anchored.items < dry.full.items);
const exercise = async () => compareSynthetic(screen, identity, { pilot: true, live: true });
const result = await exercise();
assert.equal(result.comparable, 5);
assert.equal(result.expectedWithoutAnchor,1);
assert.equal(result.expected,6);
assert(result.full.missed >= result.expectedWithoutAnchor && result.anchored.missed >= result.expectedWithoutAnchor);
assert.equal(requests.length, 20);
assert.equal(result.anchored.promptTokens, 100);
assert.equal(result.full.physicalAttempts, 10);
assert(result.sameVerifiedOutput && !result.cleanPair && result.anchored.missed > 0);
for (const [i, request] of requests.entries()) {
  const item = syntheticInputs(true)[Math.floor(i / 4)];
  const mode = Math.floor(i / 4) % 2 === Math.floor(i / 2) % 2 ? "full" : "anchored";
  assert.deepEqual(request.messages, build(item.record, item, mode).messages);
  assert.equal(request.max_tokens, 400);
  assert.equal(request.temperature, 0);
}
for (transport of ["partial", "missingUsage"]) {
  const bad = await exercise();
  assert.equal(bad.comparable, 0);
  assert.equal(bad.anchored.incomplete, 5);
  assert(!bad.sameVerifiedOutput);
}
// 计分反证。在解析后注入已知矩阵，保持双模型记账和解析失败检查，不向生产代码注入判据。
transport = "ok";
const cases = syntheticInputs(true);
const score = async mutate => compareSynthetic({
  buildRedflagDiscriminatorRequest: build,
  async runRedflagDiscriminatorScreen(record, patient, signal, mode) {
    const answer = await screen.runRedflagDiscriminatorScreen(record, patient, signal, mode);
    const index = cases.findIndex(x => x.record === record);
    answer.present = (cases[index].present || []).map(conceptId => ({ conceptId, quote: "witness" }));
    if (mode === "anchored" && mutate) mutate(answer.present, index);
    return answer;
  },
}, identity, { pilot: true, live: true });
assert((await score()).cleanPair);
const drift = await score((present, index) => {
  if (index === 0) present.reverse();
  if (index === 1) present[0].quote = "changed";
  if (index === 3) present.pop();
  if (index === 4) present.push({ conceptId: "allergy-egg", quote: "extra" });
});
assert(!drift.cleanPair && !drift.sameVerifiedOutput);
for (const key of ["lost", "added", "changedQuotes", "changedOrder"]) assert.equal(drift[key], 1);
assert.equal(drift.anchored.missed, 1);
assert.equal(drift.anchored.falsePositive, 1);
globalThis.fetch = originalFetch;
console.log(JSON.stringify({ light, checked, exclusions, witnesses, dormant: dormant.length, full: dry.full.items, expectedWithoutAnchor: dry.expectedWithoutAnchor,
  anchored: dry.anchored.items, fullChars: dry.full.chars, anchoredChars: dry.anchored.chars, stubCalls: requests.length }));
