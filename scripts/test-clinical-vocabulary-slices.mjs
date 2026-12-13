#!/usr/bin/env node
// 临床词表切片守卫（2026-12-13 G7 前端包拆分）。
//
// 医生页面只用人群词与总括回答，却因整份 clinical-vocabulary-derived.json（~1MB，证候轴占 ~650KB）
// 被打进前端包。拆法：生成器（scripts/lib/clinical-vocabulary-build.mjs，唯一生成规则）在写全量的同时
// 写三个逐字切片，运行时各有一个小入口；clinical-vocabulary.ts 原样转出小入口的函数。本套件钉住：
//   1. 盘上四个生成物与生成结果逐字节一致（不能手改，也不能漏跑生成器）；全量的形状与拆分前一致；
//   2. 每个切片 ≡ 全量里对应段（逐字段深等），切片只是投影不是另一份规则；
//   3. 三个小入口的静态依赖闭包不含全量 JSON，也不含 clinical-vocabulary.ts；
//   4. 已改道的直接调用方不再从 clinical-vocabulary 引这几组函数；
//   5. clinical-vocabulary.ts 转出的函数与小入口是同一个函数（实现只有一份）；
//   6. 小入口的行为与直接读全量 JSON 的参照算法一致。
// 每条都有负对照，证明判据不是空转。不编译、不调模型、内存很小。
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createJiti } from "jiti";
import {
  buildClinicalVocabulary,
  CLINICAL_VOCABULARY_FILE,
  CLINICAL_VOCABULARY_SLICES,
  clinicalVocabularySlice,
} from "./lib/clinical-vocabulary-build.mjs";

const ROOT = process.cwd();
const DATA = path.join(ROOT, "src/data");
const read = (name) => JSON.parse(fs.readFileSync(path.join(DATA, name), "utf8"));
let checks = 0;
const pass = (label) => { checks += 1; console.log(`ok ${checks} ${label}`); };

// ── 1. 生成物与生成结果逐字节一致 ─────────────────────────────────────────────
const { output, files } = buildClinicalVocabulary(read);
const staleFiles = (expected, readDisk) =>
  Object.entries(expected).filter(([name, text]) => readDisk(name) !== text).map(([name]) => name);
const readDisk = (name) => (fs.existsSync(path.join(DATA, name)) ? fs.readFileSync(path.join(DATA, name), "utf8") : null);
assert.deepEqual(Object.keys(files).sort(), [CLINICAL_VOCABULARY_FILE, ...Object.keys(CLINICAL_VOCABULARY_SLICES)].sort());
assert.deepEqual(staleFiles(files, readDisk), [], "生成物与生成结果不一致——运行 npm run build:clinical-vocabulary，不得手改");
// 负对照：任一切片少一个词 / 全量多一个字节都必须被认出。
const firstSlice = Object.keys(CLINICAL_VOCABULARY_SLICES)[0];
const tampered = (name, text) => (n) => (n === name ? text : readDisk(n));
assert.deepEqual(staleFiles(files, tampered(firstSlice, files[firstSlice].replace(/"[^"\n]+",?\n/, ""))), [firstSlice]);
assert.deepEqual(staleFiles(files, tampered(CLINICAL_VOCABULARY_FILE, `${files[CLINICAL_VOCABULARY_FILE]} `)), [CLINICAL_VOCABULARY_FILE]);
// 全量的形状不变（原始产物语义）：顶层字段与顺序同拆分前。
assert.deepEqual(Object.keys(JSON.parse(files[CLINICAL_VOCABULARY_FILE])), [
  "schemaVersion", "generatedFrom", "counts", "locations", "natures", "syndromeAxes", "populations",
  "populationSourceNote", "patientInstructionProhibitions", "patientInstructionProhibitionNote",
  "blanketAnswerForms", "blanketAnswerFormNote",
]);
pass("四个生成物与唯一生成规则逐字节一致；全量形状不变（含两条负对照）");

// ── 2. 切片 ≡ 全量对应段 ─────────────────────────────────────────────────────
function sliceDrift(full, sliceDoc, spec) {
  const problems = [];
  for (const field of spec.fields) {
    try { assert.deepStrictEqual(sliceDoc[field], full[field]); } catch { problems.push(field); }
  }
  const expectedCounts = Object.fromEntries(Object.entries(full.counts).filter(([k]) => k.startsWith(spec.countPrefix)));
  try { assert.deepStrictEqual(sliceDoc.counts, expectedCounts); } catch { problems.push("counts"); }
  if (sliceDoc.derivedFrom !== CLINICAL_VOCABULARY_FILE) problems.push("derivedFrom");
  return problems;
}
const fullOnDisk = read(CLINICAL_VOCABULARY_FILE);
for (const [file, spec] of Object.entries(CLINICAL_VOCABULARY_SLICES)) {
  const sliceDoc = read(file);
  assert.deepEqual(sliceDrift(fullOnDisk, sliceDoc, spec), [], `${file} 与全量 ${spec.fields.join("/")} 段不一致`);
  assert.ok(spec.fields.every((field) => field in fullOnDisk), `${file} 投影的字段必须都在全量里`);
  assert.ok(Object.keys(sliceDoc.counts).length > 0, `${file} 计数为空`);
  // 负对照：在切片的词组里多塞一个词、或改一处计数，都要被认出。
  const main = spec.fields[0];
  const group = Object.keys(sliceDoc[main])[0];
  const extra = structuredClone(sliceDoc);
  extra[main][group] = [...extra[main][group], "负对照新增词"];
  assert.deepEqual(sliceDrift(fullOnDisk, extra, spec), [main]);
  const recount = structuredClone(sliceDoc);
  recount.counts[Object.keys(recount.counts)[0]] += 1;
  assert.deepEqual(sliceDrift(fullOnDisk, recount, spec), ["counts"]);
  // 切片投影函数本身就是这样取字段：同一 output 投影出的切片与盘上一致。
  assert.deepStrictEqual(clinicalVocabularySlice(output, spec), sliceDoc);
}
pass("三个切片逐字段等于全量对应段（含新增词、改计数两条负对照）");

// ── 3. 小入口的静态闭包不含全量 ───────────────────────────────────────────────
const SRC = path.join(ROOT, "src");
const EXTS = ["", ".ts", ".tsx", ".js", ".mjs", ".json", "/index.ts"];
function stripComments(code) {
  return code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");
}
function staticSpecs(code) {
  const specs = [];
  const re = /\b(import|export)\s+(type\s+)?(?:[^"';]*?\s+from\s+)?["']([^"']+)["']/g;
  for (const match of stripComments(code).matchAll(re)) {
    if (match[2]) continue; // import type / export type 不进运行时
    specs.push(match[3]);
  }
  return specs;
}
function resolveSpec(spec, from) {
  let base;
  if (spec.startsWith("@/")) base = path.join(SRC, spec.slice(2));
  else if (spec.startsWith(".")) base = path.resolve(path.dirname(from), spec);
  else return null; // 外部包与 node 内置不属于本守卫
  for (const ext of EXTS) {
    const candidate = base + ext;
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  throw new Error(`解析不到 ${spec}（自 ${path.relative(ROOT, from)}）`);
}
function closure(entry, sourceOf = (file) => fs.readFileSync(file, "utf8")) {
  const seen = new Set([entry]);
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.shift();
    if (file.endsWith(".json")) continue;
    for (const spec of staticSpecs(sourceOf(file))) {
      const target = resolveSpec(spec, file);
      if (target && !seen.has(target)) { seen.add(target); queue.push(target); }
    }
  }
  return seen;
}
const FULL_JSON = path.join(DATA, CLINICAL_VOCABULARY_FILE);
const FULL_TS = path.join(SRC, "lib/clinical-vocabulary.ts");
const SMALL_ENTRIES = {
  "src/lib/clinical-vocabulary-population.ts": "clinical-vocabulary-populations.json",
  "src/lib/clinical-vocabulary-blanket.ts": "clinical-vocabulary-blanket-answers.json",
  "src/lib/clinical-vocabulary-prohibitions.ts": "clinical-vocabulary-patient-prohibitions.json",
};
for (const [rel, sliceFile] of Object.entries(SMALL_ENTRIES)) {
  const reach = closure(path.join(ROOT, rel));
  assert.ok(!reach.has(FULL_JSON) && !reach.has(FULL_TS), `${rel} 的静态闭包带上了全量词表`);
  assert.ok(reach.has(path.join(DATA, sliceFile)), `${rel} 必须读自己的切片 ${sliceFile}`);
  const jsonBytes = [...reach].filter((f) => f.endsWith(".json")).reduce((n, f) => n + fs.statSync(f).size, 0);
  assert.ok(jsonBytes < 8 * 1024, `${rel} 闭包里 JSON 共 ${jsonBytes} 字节，切片应很小`);
}
// 负对照：全量入口的闭包确实含全量 JSON（走图器不是空转）；
// 小入口若改引全量（模拟回退），闭包立刻含全量。
assert.ok(closure(FULL_TS).has(FULL_JSON), "走图器应能从 clinical-vocabulary.ts 走到全量 JSON");
const populationEntry = path.join(ROOT, "src/lib/clinical-vocabulary-population.ts");
const regressed = closure(populationEntry, (file) => (file === populationEntry
  ? `import derived from "../data/${CLINICAL_VOCABULARY_FILE}" with { type: "json" };\n`
  : fs.readFileSync(file, "utf8")));
assert.ok(regressed.has(FULL_JSON), "负对照：小入口改引全量时必须被判出");
// 负对照：type-only 的引入不算运行时依赖，普通引入算。
assert.deepEqual(staticSpecs(`import type { A } from "./x";\nexport type { B } from "./y";\nimport { c } from "./z";`), ["./z"]);
pass("三个小入口闭包不含全量 JSON 与 clinical-vocabulary.ts（含回退与 type-only 两条负对照）");

// ── 4. 已改道的直接调用方 ─────────────────────────────────────────────────────
// 这些模块只用人群词 / 总括回答 / 禁述词；其中 clinical-polarity、patient-relevant-medication-risk、
// cdss-evidence-context、tcm-formula-axis-score、lineage-entry-prompt 会进医生页面。
const REDIRECTED = [
  "src/lib/clinical-polarity.ts",
  "src/lib/patient-relevant-medication-risk.ts",
  "src/lib/cdss-evidence-context.ts",
  "src/lib/tcm-formula-axis-score.ts",
  "src/lib/lineage-entry-prompt.ts",
  "src/lib/m02-answer-interpreter.server.ts",
  "src/lib/m05-followup-authoring.server.ts",
  "src/lib/home-acupoint-authoring.server.ts",
];
const importsFullVocabulary = (code) =>
  staticSpecs(code).some((spec) => /(?:^\.\/|^@\/lib\/)clinical-vocabulary$/.test(spec));
for (const rel of REDIRECTED) {
  const code = fs.readFileSync(path.join(ROOT, rel), "utf8");
  assert.equal(importsFullVocabulary(code), false, `${rel} 又从 clinical-vocabulary 全量入口引入了`);
  assert.ok(staticSpecs(code).some((spec) => /clinical-vocabulary-(population|blanket|prohibitions)$/.test(spec)),
    `${rel} 应从小入口引入`);
}
// 负对照：两种写法的全量引入都要认出，小入口写法不误报。
assert.equal(importsFullVocabulary(`import { classifyBlanketAnswer } from "./clinical-vocabulary";`), true);
assert.equal(importsFullVocabulary(`import { classifyBlanketAnswer } from "@/lib/clinical-vocabulary";`), true);
assert.equal(importsFullVocabulary(`import { classifyBlanketAnswer } from "./clinical-vocabulary-blanket";`), false);
pass(`${REDIRECTED.length} 个直接调用方已改引小入口（含三条负对照）`);

// ── 5. 实现只有一份 ──────────────────────────────────────────────────────────
const jiti = createJiti(import.meta.url, { alias: { "@": SRC } });
const vocab = await jiti.import("../src/lib/clinical-vocabulary.ts");
const population = await jiti.import("../src/lib/clinical-vocabulary-population.ts");
const blanket = await jiti.import("../src/lib/clinical-vocabulary-blanket.ts");
const prohibitions = await jiti.import("../src/lib/clinical-vocabulary-prohibitions.ts");
const REEXPORTS = [
  [population, ["matchesPopulationScope", "populationScopeForms"]],
  [blanket, ["classifyBlanketAnswer", "stripBlanketQuantifierPrefix", "endsWithBlanketQuantifiedNegation", "blanketAnswerFormCounts"]],
  [prohibitions, ["patientInstructionProhibitionsIn", "patientInstructionProhibitionCount"]],
];
const notSameImplementation = (full, small, names) => names.filter((name) => typeof small[name] !== "function" || full[name] !== small[name]);
for (const [small, names] of REEXPORTS) assert.deepEqual(notSameImplementation(vocab, small, names), []);
// 负对照：包一层（即另写一份实现）就不是同一个函数。
assert.deepEqual(
  notSameImplementation({ classifyBlanketAnswer: (a) => blanket.classifyBlanketAnswer(a) }, blanket, ["classifyBlanketAnswer"]),
  ["classifyBlanketAnswer"],
);
pass("clinical-vocabulary.ts 转出的 8 个函数与小入口为同一实现（含包装负对照）");

// ── 6. 行为与直接读全量 JSON 的参照算法一致 ─────────────────────────────────
function oracle(full) {
  const forms = full.blanketAnswerForms;
  const trail = /[\s。.!！~～，,、]+$/u;
  const strip = (text) => {
    let core = text.trimStart();
    for (let changed = true; changed;) {
      changed = false;
      for (const p of forms.quantifierPrefixes) {
        if (core.length > p.length && core.startsWith(p)) { core = core.slice(p.length).trimStart(); changed = true; break; }
      }
    }
    return core;
  };
  return {
    classify(answer) {
      const t = answer.trim().replace(trail, "");
      if (!t) return null;
      const core = strip(t);
      if (forms.blanketNegation.includes(core)) return "negation";
      if (forms.blanketUnknown.includes(core)) return "unknown";
      return null;
    },
    endsWith(clause) {
      const core = clause.trim().replace(trail, "");
      return forms.blanketNegation.some((n) => core.endsWith(n) && core.length > n.length
        && forms.quantifierPrefixes.some((p) => { const head = core.slice(0, core.length - n.length); return head.endsWith(p) && head.length > p.length; }));
    },
    matches: (text, group) => Boolean(text) && (full.populations[group] || []).some((f) => text.includes(f)),
    prohibited: (text) => {
      const v = text.replace(/\s+/g, "");
      return v ? [...new Set(Object.values(full.patientInstructionProhibitions).flat().filter((t) => t && v.includes(t)))] : [];
    },
  };
}
const ref = oracle(fullOnDisk);
const forms = fullOnDisk.blanketAnswerForms;
const answers = [];
for (const p1 of ["", ...forms.quantifierPrefixes]) {
  for (const p2 of ["", ...forms.quantifierPrefixes]) {
    for (const core of [...forms.blanketNegation, ...forms.blanketUnknown, "胸痛", ""]) {
      for (const tail of ["", "。", "！！", " "]) answers.push(`${p1}${p2}${core}${tail}`, `胸痛胸闷${p1}${core}${tail}`);
    }
  }
}
const groups = Object.keys(fullOnDisk.populations);
const texts = [...new Set([...groups.flatMap((g) => fullOnDisk.populations[g]), "普通成人", "", "妊娠期妇女慎用"])].map((t) => `用于${t}的说明`).concat([""]);
const prohibitionTexts = [...Object.values(fullOnDisk.patientInstructionProhibitions).flat().map((t) => `请${t}后再看`), "按时复诊", ""];
function behaviourMismatches(reference) {
  let bad = 0;
  for (const a of answers) {
    if (blanket.classifyBlanketAnswer(a) !== reference.classify(a)) bad += 1;
    if (blanket.endsWithBlanketQuantifiedNegation(a) !== reference.endsWith(a)) bad += 1;
  }
  for (const t of texts) for (const g of groups) if (population.matchesPopulationScope(t, g) !== reference.matches(t, g)) bad += 1;
  for (const t of prohibitionTexts) {
    try { assert.deepStrictEqual(prohibitions.patientInstructionProhibitionsIn(t), reference.prohibited(t)); } catch { bad += 1; }
  }
  return bad;
}
assert.equal(behaviourMismatches(ref), 0, "小入口行为与直接读全量 JSON 的参照算法不一致");
assert.ok(answers.some((a) => ref.classify(a) === "negation") && answers.some((a) => ref.classify(a) === "unknown"));
assert.ok(texts.some((t) => groups.some((g) => ref.matches(t, g))) && prohibitionTexts.some((t) => ref.prohibited(t).length > 0));
// 负对照：参照数据少一个否定核心词、少一个人群词、少一个禁述词，都必须出现不一致。
const dropOne = structuredClone(fullOnDisk);
dropOne.blanketAnswerForms.blanketNegation = dropOne.blanketAnswerForms.blanketNegation.slice(1);
assert.ok(behaviourMismatches(oracle(dropOne)) > 0);
const dropPopulation = structuredClone(fullOnDisk);
dropPopulation.populations[groups[0]] = dropPopulation.populations[groups[0]].slice(1);
assert.ok(behaviourMismatches(oracle(dropPopulation)) > 0);
const dropProhibition = structuredClone(fullOnDisk);
const pg = Object.keys(dropProhibition.patientInstructionProhibitions)[0];
dropProhibition.patientInstructionProhibitions[pg] = dropProhibition.patientInstructionProhibitions[pg].slice(1);
assert.ok(behaviourMismatches(oracle(dropProhibition)) > 0);
pass(`小入口行为等于全量参照（${answers.length} 句总括回答 × 2 判据、${texts.length}×${groups.length} 人群、${prohibitionTexts.length} 禁述；三条负对照）`);

console.log(`clinical-vocabulary slices: ${checks}/${checks} passed`);
