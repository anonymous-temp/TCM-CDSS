import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { verifyModernCaseIndex } from "./lib/modern-case-index-contract.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const rawPath = resolve(root, "src/data/tcm-modern-case-formula-index.json");
const raw = JSON.parse(readFileSync(rawPath, "utf8"));
verifyModernCaseIndex(raw);
const fixture = {
  ...raw,
  counts: {
    ...raw.counts, distinctFormulas: 1, indexTerms: 1, indexPairs: 1,
    supportHistogram: { "1": 1, "2": 0, "3-4": 0, "5-9": 0, "10+": 0 },
  },
  formulaCaseCounts: { known: 1 },
  terms: { 测试: [["known", 0.5, 1]] },
};
verifyModernCaseIndex(fixture);
for (const invalid of [
  { extra: true }, { schemaVersion: "invalid" }, { params: { ...fixture.params, extra: true } },
  { terms: { 测试: [["unknown", 0.5, 1]] } }, { terms: { 测试: [["known", 0, 1]] } },
  { terms: { 测试: [["known", "0.5", 1]] } }, { terms: { 测试: [["known", 0.5, 1, 2]] } },
  { terms: { 测试: [["known", 1, 1.5]] } }, { terms: { 测试: [["known", 1, 2]] } },
  { terms: { 测试: [["known", 1, 1], ["known", 1, 1]] } }, { terms: { 测: [["known", 1, 1]] } },
  { counts: { ...fixture.counts, indexPairs: 2 } }, { counts: { ...fixture.counts, indexTerms: 2 } },
  { counts: { ...fixture.counts, supportHistogram: { ...fixture.counts.supportHistogram, "1": 0 } } },
]) assert.throws(() => verifyModernCaseIndex({ ...fixture, ...invalid }), /医案索引/);

// 仅读取模块配置，内存中的消费代码要解析到声明，且对错误引用、错误类型都有诊断。
const config = ts.readConfigFile(resolve(root, "tsconfig.json"), ts.sys.readFile);
assert.equal(config.error, undefined);
const converted = ts.convertCompilerOptionsFromJson(config.config.compilerOptions, root);
assert.deepEqual(converted.errors, []);
const options = { ...converted.options, types: [], incremental: false };
const probe = resolve(root, "src/modern-case-index-contract-probe.ts");
const code = [
  'import index from "./data/tcm-modern-case-formula-index.json" with { type: "json" };',
  'const tuple: [string, number, number] = index.terms.anyTerm[0];',
  'const bad: boolean = tuple[1];',
  'const wrong: boolean = index.terms.anyTerm[0][1];',
  'const unknown = index.unknownKey;',
].join("\n");
const host = ts.createCompilerHost(options);
const original = host.getSourceFile.bind(host);
host.getSourceFile = (file, version, ...args) => file === probe
  ? ts.createSourceFile(file, code, version, true)
  : original(file, version, ...args);
const program = ts.createProgram([probe], options, host);
assert.ok(program.getSourceFile(rawPath.replace(/\.json$/, ".d.json.ts")));
assert.equal(Boolean(program.getSourceFile(rawPath)), false, "不应为每个词创建类型节点");
const diagnostics = program.getSemanticDiagnostics(program.getSourceFile(probe));
assert.deepEqual(diagnostics.map(d => [d.file.getLineAndCharacterOfPosition(d.start).line + 1, d.code]),
  [[3, 2322], [4, 2322], [5, 2339]], "校验器推导的类型必须拒绝错误的字段和类型");
console.log("modern-case-index-contract OK", raw.counts.indexTerms, raw.counts.indexPairs);
