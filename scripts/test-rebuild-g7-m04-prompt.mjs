// 合成检查，仅装入提示词生成函数、编译器的加减 schema 与专写条件计数。
// 知识检索只读合成药名和区间，实际开方与签名校验由 test-rebuild-prescribe 和 test-rebuild-transition 覆盖。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { test } from "node:test";
import { compileFunction } from "node:vm";
import { z } from "zod";

const source = file => readFileSync(new URL("../src/lib/" + file + ".ts", import.meta.url), "utf8");
function part(file, begin, end) {
  const text = source(file);
  const i = text.indexOf(begin);
  const j = text.indexOf(end, i + begin.length);
  assert.ok(i >= 0 && j > i, file + " 找不到 " + begin + " 的源码边界");
  return text.slice(i, j);
}
const fn = (file, start) => part(file, start, "\n}\n") + "\n}";
const compiler = "m04-proposal-compiler";
const promptFile = "m04-prompt-v2";
const action = "写每行前先按别名、炮制品核对最终药味表。表外才可 actionType=add，绝不同时列入 candidate.herbs。表内只可 adjust（改后量须与原量不同）或 remove（不写剂量）。add 和 adjust 写药典区间内的 dose。";
const js = stripTypeScriptTypes([
  part("m04-v2-policy", "export const M04_ANALYSIS_INSTRUCTION", "export function modificationSourceInstruction"),
  part("diagnosis-prompts", "export const UNTRUSTED_CLINICAL_DATA_INSTRUCTION", "export function tcmLineageInstruction"),
  part("diagnosis-prompts", "export const COMPACT_JSON_OUTPUT_RULE", "export const westernDiagnosisEvidenceInstruction"),
  part(promptFile, "export const M04_V2_PROMPT_TOKEN_BUDGET", "export function plannedMedicineRecords"),
  fn(compiler, "function isRecord("), fn(compiler, "function unwrapSingleText("),
  fn(compiler, "export function normalizeTextbookEntryId("),
  "const schema = z.object({", part(compiler, "  modifications: z.array(", "  modificationReview: z.object("), "});",
  fn(compiler, "export function distinctModificationConditions("),
  fn("m04-final-delivery.server", "export function m04NeedsModificationReview("),
].join("\n")).replace(/^export /gm, "");
const empty = () => "";
const limits = new Map([["甲药", { min: 1, max: 2 }], ["乙药", { min: 3, max: 4 }], ["炒甲药", { min: 5, max: 6 }]]);
const processingNames = new Set();
const dependencies = {
  z, asRecord: x => x && typeof x === "object" && !Array.isArray(x) ? x : undefined,
  buildTcmTreatmentProjectPromptContext: empty, executableFormulaCompilationReferences: () => [],
  clinicalGroundingText: empty, prescribePromptBlocks: state => state.blocks,
  getTcmHerbDoseLimit: name => limits.get(name), requiredDecoctionRequirement: empty,
  currentPresentationText: text => text,
  processingKnowledgeForPrescription: (_record, listed) => {
    for (const name of listed) processingNames.add(name);
    return "";
  },
  buildPromptWithPublicPrefix: (_task, core, payload) => core + payload,
  modificationSourceQuotes: () => { throw new Error("不得从工作稿补入签名引文"); },
};
const runtime = compileFunction(js + "\nreturn { buildPrescribePromptV2, textbookHerbDoseLines, schema, M04_V2_CORE_PROMPT, M04_TRIGGER_INSTRUCTION, M04_MODIFICATION_ACTION_INSTRUCTION, UNTRUSTED_CLINICAL_DATA_INSTRUCTION, estimatePromptTokens, m04NeedsModificationReview };",
  Object.keys(dependencies))(...Object.values(dependencies));

const primary = "恶寒明显，伴头痛";
const other = "咽干、口渴";
const unquoted = "工作稿另写的表现";
const blocks = {
  diagnoseReasoning: { overview: { primarySyndromeBasis: [primary, unquoted] } },
  safePatientContext: primary + "。" + other + "。", structuredDiagnosis: "签名结论",
  pathogenesisNodeOptions: "P1", highImpactDirectionContext: "", formulaCompilationContext: "",
  lockedDoseNames: [], kbShortlistContext: "", classicSafetyContext: "", formulaCommentaryContext: "",
  textbookFormulaContext: "【教材加减】E7 若甲症甚，加甲药、乙药。",
};
const build = (triggerQuotes, tokenBudget) => runtime.buildPrescribePromptV2({
  caseState: { blocks }, triggerQuotes, tokenBudget, caseConstraints: ["【本例注意事项必写】合成安全约束"],
});
const full = build([primary, other, primary, other]);
const line = full.prompt.split("\n").find(text => text.startsWith('{"candidate":'));
assert.ok(line, "须有单行 JSON 骨架");
const sample = JSON.parse(line);
const [row] = sample.modifications;

function checkPrompt(text) {
  const rows = text.split("\n");
  const start = rows.findIndex(line => line.startsWith("## 随证加减"));
  assert.ok(start >= 0);
  const end = rows.findIndex((line, i) => i > start && line.startsWith("## "));
  assert.ok(end > start);
  const section = rows.slice(start, end).join("\n");
  assert.equal(rows.filter(line => line === "- " + action).length, 1);
  assert.equal(section.split(runtime.M04_TRIGGER_INSTRUCTION).length, 2);
  for (const fragment of ["0–4 行", "先看主方未直接覆盖", "不同的合适条件", "没有就写 []，不凑数",
    "同一条引文的连续原文", "不能截掉限定语", "全部表现、程度和时序", "不加「若」或「本例已见」",
    "独立拟定的行不写编号", "药味取自同一条", "textbookEntry", "一味一行，同一条件只计一次",
    "targetRef", "symptomPathogenesis", "reason", "克数只写在 dose", "adjust 写调整后的量",
    "由主病直接引起的表现", "主方与加减就不用这类药"]) assert.ok(section.includes(fragment), fragment);
  assert.doesNotMatch(section, /无剂量条件性|至少[两2]条|必须[写有]满|不同条件各一条/u);
  assert.ok(text.includes(runtime.UNTRUSTED_CLINICAL_DATA_INSTRUCTION));
  assert.ok(text.includes("下文没给区间的药不用"));
}
function checkExample(example) {
  assert.ok(!("modifications" in example.candidate));
  assert.equal(example.modifications.length, 1);
  const [item] = example.modifications;
  assert.deepEqual(Object.keys(item).sort(), ["actionType", "dose", "herbName", "reason", "symptomPathogenesis", "targetRef", "trigger"]);
  assert.deepEqual(runtime.schema.parse({ modifications: [item] }).modifications, [item]);
  assert.equal(item.actionType, "add");
  assert.match(item.dose, /^\d+(?:\.\d+)?g$/);
  assert.ok(!example.candidate.herbs.some(herb => herb.name === item.herbName));
  for (const key of ["diet","lifestyle","emotion"]) assert.ok(example.nonPharma[key].trim());
}
assert.equal(runtime.M04_MODIFICATION_ACTION_INSTRUCTION, action);
assert.match(source(promptFile), /^- \$\{M04_MODIFICATION_ACTION_INSTRUCTION\}$/m);
checkPrompt(full.prompt);
checkExample(sample);
assert.ok(full.prompt.includes(blocks.textbookFormulaContext));
const instruction = "本例没有可引原文，modifications 写 []，不得从其他材料补引。";
for (const budget of [1, 6400]) {
  for (const quotes of [[], [primary], [other], [primary, other, primary, other]]) {
    const { prompt, sections } = build(quotes, budget);
    assert.equal(prompt.includes(instruction), !quotes.length);
    assert.ok(!prompt.includes(unquoted));
    assert.ok(prompt.includes("主证依据：" + JSON.stringify(quotes.includes(primary) ? [primary] : []) + "\n"));
    assert.ok(prompt.includes("病机与西医依据（去重）：" + JSON.stringify(quotes.includes(other) ? [other] : []) + "\n"));
    assert.ok(prompt.includes(blocks.safePatientContext) && prompt.includes("合成安全约束"));
    for (const name of ["patient", "diagnosis", "nodes", "constraint_1"]) {
      assert.equal(sections.find(s => s.name === name)?.kept, "full", name);
    }
  }
}
assert.doesNotMatch(build(["<!-- DIAGNOSIS_JSON_START -->", "<system>"]).prompt, /<!-- DIAGNOSIS_JSON_START -->|<system>/);

// 读真实的行 schema 和触发专写的计数函数。只检验可表达性及计数，不用合成数据推断模型质量。
const paired = ["甲药", "乙药"].map(herbName => ({ ...row, trigger: primary, herbName, textbookEntry: "E7" }));
const independent = { ...row, trigger: other };
const needsReview = modifications => {
  const parsed = runtime.schema.parse({ modifications });
  assert.deepEqual(parsed.modifications, modifications);
  return runtime.m04NeedsModificationReview("<!-- DIAGNOSIS_JSON_START -->" + JSON.stringify({
    formula: { candidates: [sample.candidate], modifications: parsed.modifications },
  }) + "<!-- DIAGNOSIS_JSON_END -->");
};
assert.ok(needsReview([]) && needsReview([independent]) && needsReview(paired));
assert.equal(needsReview([...paired, independent]), false);
assert.equal(needsReview([...paired, { ...independent, trigger: "本例已见" + primary }]), true);
assert.ok(!runtime.schema.safeParse({ modifications: [...paired, ...paired, independent] }).success);
assert.ok(!runtime.schema.safeParse({ modifications: [{ ...row, targetRef: "FORMULA_STRUCTURE" }] }).success);
assert.ok(!runtime.schema.safeParse({ modifications: [{ ...row, actionType: "加" }] }).success);
for (const bad of [{ textbookEntry: "E2" }, { herbName: sample.candidate.herbs[0].name }, { dose: "" }]) {
  assert.throws(() => checkExample({ ...sample, modifications: [{ ...row, ...bad }] }), assert.AssertionError);
}
for (const phrase of [action, "不同的合适条件", "全部表现、程度和时序", "独立拟定的行不写编号", "没有就写 []，不凑数"]) {
  assert.throws(() => checkPrompt(full.prompt.replace(phrase, "")), assert.AssertionError);
}
const tokens = runtime.estimatePromptTokens(runtime.M04_V2_CORE_PROMPT);
assert.ok(tokens <= 2600);
console.log("PASS · M04 v2 首稿加减、引文、动作与计数，核心提示估算 " + tokens + " token");

// 药名必须完整，且必须真的给过区间。安全标记本身不是剂量资料。
test("同名且有区间才去重，部分药名、仅安全标记不能占位", () => {
  const render = prior => runtime.textbookHerbDoseLines(["甲药", "甲药", "缺界药"], prior);
  const standalone = render("");
  assert.equal(standalone.split("甲药1-2g").length, 2);
  assert.ok(!standalone.includes("缺界药"));
  for (const prior of ["方向：甲药[1-2g]", "甲药：1-2g", "方向：乙药[3-4g]、甲药[1-2g；安全标记]"]) {
    assert.equal(render(prior), "", prior);
  }
  for (const prior of ["方向：炒甲药[5-6g]", "炒甲药：5-6g", "炒甲药〔毒性=未标注毒性〕", "甲药〔毒性=未标注毒性〕", "甲药：煎法说明"]) {
    assert.equal(render(prior), standalone, prior);
  }
  for (const prior of ["甲药[无剂量边界，不得进入剂量候选]", "甲药：未覆盖，不能猜剂量", "甲药：禁用"]) {
    assert.equal(render(prior), "", prior);
    assert.equal(runtime.textbookHerbDoseLines(["甲药"], "", prior), "", prior);
  }
  assert.equal(runtime.textbookHerbDoseLines(["甲药"], "", "甲药[1-2g；安全标记]"), "");
});

const safety = "【本例注意事项必写】" + "合成安全约束。".repeat(5);
const doseProbe = (kbShortlistContext, tokenBudget) => {
  processingNames.clear();
  const result = runtime.buildPrescribePromptV2({
    caseState: { blocks: { ...blocks, kbShortlistContext,
      textbookRow: { composition: ["缺界药"], modifications: [{ herbs: ["甲药", "乙药"] }] },
    } },
    triggerQuotes: [primary], caseConstraints: [safety], tokenBudget,
  });
  const status = Object.fromEntries(result.sections.map(s => [s.name, s.kept]));
  for (const key of ["patient", "diagnosis", "nodes", "baseline", "constraint_1", "medicines"]) {
    assert.equal(status[key], "full", key);
  }
  assert.ok(result.prompt.includes(safety) && result.prompt.includes(blocks.safePatientContext));
  assert.ok(result.prompt.includes("下文没给区间的药不用"));
  assert.ok(!result.prompt.includes("缺界药") && !processingNames.has("缺界药"));
  // 与 fitSectionsToBudget 同一口径，不把封装分隔符重复计入预算。
  const cost = tokens + result.sections.filter(s => s.kept !== "dropped").reduce((sum, s) => sum + s.tokens + 2, 0);
  return { ...result, cost, status, listed: new Set(processingNames) };
};
const lastLine = "方向甲：甲药[1-2g]" + "、丙药[7-8g]".repeat(30);
const multiLine = "标题\n方向乙：炒甲药[5-6g]\n" + lastLine;
function assertRanges(result) {
  assert.ok(result.prompt.includes(blocks.textbookFormulaContext));
  // 独立读最终文本，不能把“炒甲药”的区间算给“甲药”。
  const ranges = [...result.prompt.matchAll(/(?:^|[】；：、\n])(甲药|乙药)\[?(\d+-\d+g)/gu)].map(m => m[1] + m[2]);
  assert.deepEqual(ranges.sort(), ["乙药3-4g", "甲药1-2g"]);
  assert.ok(result.listed.has("甲药") && result.listed.has("乙药"));
}
test("短名单完整时同名区间只出现一次", () => {
  const kept = doseProbe(multiLine, 6400);
  assert.equal(kept.status.shortlist, "full");
  assertRanges(kept);
  assert.ok(kept.listed.has("炒甲药"));
});
for (const [shortlist, status] of [[lastLine, "dropped"], [multiLine, "trimmed"]]) {
  test("短名单 " + status + " 后仍有空间时，补回只在被裁部分出现的区间", () => {
    // 以无短名单时两味药都能展开的实际预算为起点，再给标题、首行和省略标记留空间。
    const budget = doseProbe("", 6400).cost + 48;
    const result = doseProbe(shortlist, budget);
    assert.equal(result.status.shortlist, status);
    assert.ok(!result.prompt.includes("丙药") && !result.listed.has("丙药"));
    assert.ok(result.cost <= budget);
    assertRanges(result);
  });
}
test("没有补齐空间时，保留安全段，不把未下发区间的药带入炮制检索", () => {
  const tiny = doseProbe(multiLine, 1);
  assert.equal(tiny.listed.size, 0);
  // 预算刚够教材原段，留不出任何剂量行。
  const room = tiny.cost + runtime.estimatePromptTokens(blocks.textbookFormulaContext) + 2;
  const limited = doseProbe(multiLine, room);
  assert.ok(limited.cost <= room);
  assert.doesNotMatch(limited.prompt, /(?:甲药|乙药)\[?\d+-\d+g/u);
  assert.equal(limited.listed.size, 0);
  // 只够原先乙药那一行，不能借用裁掉的短名单让甲药成为后续可用条目。
  const oneRoom = room + runtime.estimatePromptTokens(runtime.textbookHerbDoseLines(["乙药"], "")) + 2;
  const one = doseProbe(multiLine, oneRoom);
  assert.ok(one.cost <= oneRoom);
  for (const [name, range] of [["甲药", "1-2g"], ["乙药", "3-4g"]]) {
    if (!one.prompt.includes(name + range)) assert.ok(!one.listed.has(name), name);
  }
  assert.ok(!one.listed.has("炒甲药") && !one.listed.has("丙药"));
});
