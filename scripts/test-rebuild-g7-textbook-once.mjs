// 用合成输入比较旧调用次序与当前构建的完整提示词（教材病证每次只排一次），不依赖 git 或发布目录。
// 运行 node scripts/test-rebuild-g7-textbook-once.mjs。只在本进程给真正的教材排序函数加计数。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createJiti } from "jiti";

globalThis.fetch = async () => { throw Error("unexpected network request"); };
const root = process.cwd();
const lib = name => resolve(root, "src/lib/" + name + ".ts");
const source = name => readFileSync(lib(name), "utf8");
const replaceOnce = (text, token, next) => {
  assert.equal(text.split(token).length, 2, token);
  return text.replace(token, () => next);
};
const inspection = { calls: [] };
const slot = "g7.textbook-once";
globalThis[Symbol.for(slot)] = inspection;
const ref = 'globalThis[Symbol.for("' + slot + '")]';
const transform = createJiti(import.meta.url, { fsCache: false }).options.transform;
const jiti = createJiti(import.meta.url, {
  fsCache: false, tryNative: false,
  alias: { "@": resolve(root, "src"), "server-only": resolve(root, "node_modules/next/dist/compiled/server-only/empty.js") },
  transform(opts) {
    if (opts.filename?.endsWith("/tcm-textbook-syndromes.ts")) {
      const start = "): TextbookCandidateDisease[] {\n  const chief =";
      const probe = "): TextbookCandidateDisease[] {\n  " + ref + ".calls.push({input, options});\n  const chief =";
      return transform({ ...opts, source: replaceOnce(opts.source, start, probe) });
    }
    return transform(opts);
  },
});

const { normalizeCaseStateInput } = await jiti.import(lib("diagnosis-types"));
const { buildDiagnosePrompt } = await jiti.import(lib("diagnosis-prompts"));

// 812c70e6 原调用：教材段自选，中医、西医各自再选。保留其他模板文字与开关的当前值。
// 用不同的虚拟模块名评估，绝不替换正在验收的模块。候选数量规则在下方独立断言。
function formerModule(name, changes) {
  const previous = changes.reduce((text, [from, to]) => replaceOnce(text, from, to), source(name));
  return jiti.evalModule(previous, { filename: lib("g7-before-" + name) });
}
const beforeBase = formerModule("diagnosis-prompts", [
  ["const textbookCandidates = textbookPromptCandidates(textbookInput);", "const textbookCandidates = undefined;"],
  ["buildTextbookCandidateContext(textbookInput, true, textbookCandidates)",
    "buildTextbookCandidateContext(textbookInput, true)"],
]);

const stats = { builds: 0, v1: 0 };
function assertCalls(count) {
  assert.equal(inspection.calls.length, count, "textbookCandidatesForCase calls");
}
function render(count, callback) {
  inspection.calls.length = 0;
  const output = callback();
  assertCalls(count);
  const [first] = inspection.calls;
  const options = first.input.preferredDiseases?.length ? { maxDiseases: 4, maxRowsPerDisease: 12 } : {};
  for (const call of inspection.calls) {
    assert.equal(call.input, first.input, "same input within one build");
    assert.deepEqual(call.options, options);
  }
  return output;
}

function check(caseState, textbookDiseasePicks = []) {
  assert.ok(caseState, "synthetic case normalization");
  const retrieval = { textbookDiseasePicks };
  const old = render(1, () => beforeBase.buildDiagnosePrompt(caseState, retrieval));
  const after = render(1, () => buildDiagnosePrompt(caseState, retrieval));
  assert.equal(after, old);
  stats.v1 += inspection.calls.length;
  stats.builds++;
  return after;
}

const synthetic = (chiefComplaint, presentHistory, age = 45, extra = {}) => normalizeCaseStateInput({
  id: "synthetic-shared", patient: { age, sex: "女" }, chiefComplaint, symptoms: { presentHistory }, ...extra,
});
const state = synthetic("反复头晕", "头晕头胀，口苦，失眠多梦", 53, { tongue: "舌红苔黄", pulse: "脉弦" });
const first = check(state);
check(state, ["眩晕", "头痛", "不寐", "心悸"]);
const complaint = state.chiefComplaint;
const symptoms = state.symptoms;
state.chiefComplaint = "胃痛";
state.symptoms = { presentHistory: "胃脘疼痛，嗳气" };
assert.notEqual(check(state, ["胃痛"]), first);
state.chiefComplaint = complaint;
state.symptoms = symptoms;
assert.deepEqual(check(state), first);
check(synthetic("咳嗽", "咳嗽，鼻塞", 5), ["咳嗽", "感冒"]);
check(synthetic("腰痛", "腰痛反复", 60, { pastHistory: "既往有高血压病史" }));
check(synthetic("", ""));
delete globalThis[Symbol.for(slot)];
console.log(JSON.stringify(stats));
