// node scripts/quality/g7-patent-compare.mjs BASE_TREE CANDIDATE_TREE
// 单进程顺序比较。各用自己的源文件与说明书，子进程退出后释放内存，不共用检索缓存。
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";

function run() {
  globalThis.fetch = () => { throw new Error("Unexpected network request in synthetic retrieval"); };
  const jiti = createJiti(import.meta.url, { fsCache: false, alias: {
    "@": resolve("src"),
    "server-only": resolve("node_modules/next/dist/compiled/server-only/empty.js"),
  } });
  const { retrieveLocalPatentMedicineCandidates, localPrescriptionPatentMedicineEntries } =
    jiti(resolve("src/lib/local-patent-medicine-candidates.ts"));
  const { MEDICINE_CLINICAL_CONCEPTS: concepts } = jiti(resolve("src/lib/medicine-clinical-concepts.ts"));
  const { entries } = JSON.parse(readFileSync("src/data/local-patent-medicine-index.json", "utf8"));
  const rx = localPrescriptionPatentMedicineEntries();
  assert.ok(entries.length && rx.length && concepts.length);
  const names = concepts.map(c => c.key).concat([
    "食少倦怠，大便溏薄", "夜间咳嗽，伴咳黄痰", "进食后胃脘胀满", "否认胸痛，偶有气短",
    "反复便秘", "咽痒、少量痰", "眩晕", "失眠1年", "咳嗽3天", "未诉不适", "无", "无明确记录",
    "发热1天", "畏寒", "头痛", "气短乏力，腹胀", "口干口苦",
  ]);
  const inputs = createHash("sha256").update(JSON.stringify([names, entries, rx]));
  const queries = [];
  for (const [i, chiefComplaint] of names.entries()) {
    const other = names[(i + 17) % names.length];
    const base = { chiefComplaint, patient: { age: 35, sex: "男" },
      symptoms: { 现病史: chiefComplaint + "，有" + other }, conversation: [] };
    const mapping = { namespace: "medicine_clinical_concept", fieldPath: "retrieval.medicineClinicalConcept.0",
      candidateId: "MED-CONCEPT-" + String((i + 7) % concepts.length + 1).padStart(3, "0") };
    const plus = { ...base, reasoningDiagnose: { overview: { primarySyndrome: other }, terminologyMappings: [mapping] } };
    const offset = i * 37 % rx.length;
    const mixed = rx.slice(offset, offset + 25).concat(entries.slice(i, i + 12));
    queries.push([base, {}], [plus, { entries: mixed, idOffset: 501, requireConceptMatch: false }],
      [plus, { entries: mixed, idOffset: 501 }],
      [{ ...base, conversation: [{ role: "user", content: other }] }, { entries: entries.slice(i, i + 100) }]);
  }
  inputs.update(JSON.stringify(queries));
  const hashes = [];
  let nonempty = 0, results = 0;
  const start = process.cpuUsage();
  for (const [state, options] of queries) {
    const rows = retrieveLocalPatentMedicineCandidates(state, 50_000, undefined, options);
    results += rows.length;
    nonempty += Number(rows.length > 0);
    hashes.push(createHash("sha256").update(JSON.stringify(rows)).digest("hex"));
  }
  const cpu = process.cpuUsage(start);
  assert.ok(nonempty > 0 && results > 0);
  return { inputDigest: inputs.digest("hex"), queries: queries.length, nonempty, results, hashes,
    cpuMs: Math.round((cpu.user + cpu.system) / 1_000) };
}

function measure(root) {
  const worker = spawnSync(process.execPath, ["--max-old-space-size=880", fileURLToPath(import.meta.url), "--worker"], {
    cwd: root, encoding: "utf8", env: { PATH: process.env.PATH, LANG: process.env.LANG }, timeout: 180_000,
  });
  if (worker.error) throw worker.error;
  assert.equal(worker.status, 0, worker.stderr.slice(-1000));
  return JSON.parse(worker.stdout);
}

function differences(a, b) {
  assert.equal(a.inputDigest, b.inputDigest, "Synthetic inputs or medicine catalogues differ");
  assert.equal(a.queries, b.queries);
  assert.equal(a.hashes.length, a.queries);
  assert.equal(b.hashes.length, b.queries);
  return a.hashes.flatMap((hash, i) => hash === b.hashes[i] ? [] : [i + 1]);
}

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === "--worker") {
  console.log(JSON.stringify(run()));
} else {
  assert.equal(args.length, 2, "Supply baseline and candidate source directories");
  const [baseline, candidate] = args.map(path => realpathSync(path));
  assert.notEqual(baseline, candidate);
  const a = measure(baseline), b = measure(candidate);
  const changed = differences(a, b);
  assert.deepEqual(differences(a, { ...a, hashes: ["modified", ...a.hashes.slice(1)] }), [1]);
  assert.throws(() => differences(a, { ...a, inputDigest: "different" }), /inputs/);
  const outputDigest = createHash("sha256");
  b.hashes.forEach((hash, i) => outputDigest.update("ROW " + (i + 1) + " " + hash + "\n"));
  console.log(JSON.stringify({ inputDigest: a.inputDigest, outputDigest: outputDigest.digest("hex"),
    queries: a.queries, nonempty: b.nonempty, results: b.results, changed, cpuMs: [a.cpuMs, b.cpuMs] }));
  if (changed.length) process.exitCode = 1;
}
