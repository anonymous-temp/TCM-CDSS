import { pipelineRewriteCalls } from "./lib/pipeline-rewrite-calls.mjs";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createJiti } from "jiti";
import { wireFixture } from "./fixtures/r1064-m04/wire-fixture.mjs";

// v2 管线已删除（2026-12-16）。本套件保留旧管线的钉子：改写规则登记与调用一一对应、交付投影逐字节、危险药剔除。
const jiti = createJiti(import.meta.url, { alias: { "@": `${process.cwd()}/src`, "server-only": "/dev/null" } });
const { projectDeliveredReasoning } = await jiti.import("../src/lib/delivered-surface.ts");
const { ReasoningV2Schema, reasoningV2SchemaIssueCode } = await jiti.import("../src/lib/diagnosis-types.ts");
const fixtures = new Map();
function collect(key, value, options = {}) {
  if (typeof value === "string") {
    for (const [, json] of value.matchAll(/<!-- DIAGNOSIS_JSON_START -->(.*?)<!-- DIAGNOSIS_JSON_END -->/gs)) {
      collect(key, JSON.parse(json), options);
    }
  } else if (value && typeof value === "object") {
    if (value.schemaVersion === "tcm-cdss-reasoning-v2" && value.overview) {
      fixtures.set(key, { value, options });
      return;
    }
    const input = value.input ?? value.caseState;
    const recordText = value.recordText ?? input?.symptoms?.现病史 ?? input?.symptoms?.presentHistory;
    for (const [field, child] of Object.entries(value)) {
      collect(`${key}.${field}`, child, recordText ? { recordText } : options);
    }
  }
}
for (const file of readdirSync("scripts/fixtures", { recursive: true }).sort()) {
  if (!file.endsWith(".json") || file.startsWith("pipeline-v2/")) continue;
  const raw = readFileSync(`scripts/fixtures/${file}`, "utf8");
  if (raw.includes("tcm-cdss-reasoning-v2")) collect(file, JSON.parse(raw));
}
collect("wire", wireFixture(ReasoningV2Schema).prior);
const baseline = "scripts/fixtures/pipeline-v2/v1.json";
// b5d3bde7, with CDSS_PIPELINE unset. Compare serialized bytes including field order.
const expected = JSON.parse(readFileSync(baseline, "utf8"));
const { displayRewriteAllowed } = await jiti.import("../src/lib/pipeline-mode.ts");
const { registeredRewriteRules, rewriteAllowed: allowProjection } = await jiti.import("../src/lib/pipeline-policy.ts");
const { applyDeterministicTreatmentPrinciple, normalizeDiagnoseConfidenceAndLabels } = await jiti.import("../src/lib/diagnosis-visible-summary.ts");
const { withDeterministicFormulaReferences } = await jiti.import("../src/lib/tcm-formula-provenance.ts");
const { compileM04Proposal } = await jiti.import("../src/lib/m04-proposal-compiler.ts");
const { dropSafetyConflictingM04CandidateHerbs } = await jiti.import("../src/lib/m04-modification-safety.ts");
const registered = registeredRewriteRules().map(({ ruleId }) => ruleId);
const used = pipelineRewriteCalls();
assert.deepEqual([...used].sort(), registered.sort(), "registered and used rules must match exactly");
assert.deepEqual([...fixtures.keys()].sort(), Object.keys(expected).sort());
for (const [key, { value, options }] of fixtures) {
  const projected = projectDeliveredReasoning(structuredClone(value), options);
  assert.equal(JSON.stringify(projected), JSON.stringify(expected[key]), `v1 projection changed for ${key}`);
}

const { prior, proposal } = wireFixture(ReasoningV2Schema);
const sentinel = (value) => `<!-- DIAGNOSIS_JSON_START -->\n${JSON.stringify(value, null, 2)}\n<!-- DIAGNOSIS_JSON_END -->`;
const parse = (content) => JSON.parse(content.split("<!-- DIAGNOSIS_JSON_START -->")[1].split("<!-- DIAGNOSIS_JSON_END -->")[0]);
const first = (value) => value.formula.candidates[0];
function checkRewrite(name, input, transform) {
  assert.notDeepEqual(transform(structuredClone(input)), input, `${name} positive control`);
}
const sample = fixtures.get("r1020/formula-cases.json.g0679.prescribe").value;
// 交付投影把药表的炮制列补进方义药名。
for (const [name, processing] of [["苦杏仁", "燀"], ["白扁豆", "炒"], ["紫菀", "蜜"]]) {
  const rx = structuredClone(sample);
  const candidate = first(rx);
  candidate.name = "自拟方";
  candidate.herbs = [{ ...candidate.herbs[0], name, processing, role: "君" }];
  candidate.formulaAnalysis = `本方为自拟方。${name}为君，针对本例主症。`;
  const legacy = first(projectDeliveredReasoning(structuredClone(rx)));
  assert.ok(legacy.formulaAnalysis.includes(processing + name), legacy.formulaAnalysis);
}
checkRewrite("ds.applicability", "食少倦怠与便溏并见。", (text) => {
  const rx = structuredClone(sample);
  first(rx).applicable = text;
  return first(projectDeliveredReasoning(rx)).applicable;
});
checkRewrite("ds.westernBasis", ["食少", "倦怠"], (supportingFacts) =>
  projectDeliveredReasoning({ ...prior, westernDiagnosis: { primary: { name: "腹泻", supportingFacts } } }).westernDiagnosis.primary.supportingFacts);
checkRewrite("vs.diagnoseLabels", "腹泻待因", (name) =>
  parse(normalizeDiagnoseConfidenceAndLabels(sentinel({ ...prior, westernDiagnosis: { primary: { name } } }), "主诉：腹泻")).westernDiagnosis.primary.name);
checkRewrite("vs.methodRecompute", "待定", (overallPrinciple) =>
  parse(applyDeterministicTreatmentPrinciple(sentinel({ ...prior, therapy: { ...prior.therapy, overallPrinciple } }))).therapy.overallPrinciple);
checkRewrite("mc.dietPlan", "少量多餐。", (diet) =>
  compileM04Proposal({ ...proposal, nonPharma: { ...proposal.nonPharma, diet } }, prior).nonPharma.diet);

const urgent = projectDeliveredReasoning(prior, { safetyGate: { status: "red_flag" } });
assert.match(urgent.therapy.overallPrinciple, /^急则治标/u);

// 只读展示与定稿投影的西医编码。
{
  const { resolveIcd10Diagnosis } = await jiti.import("../src/lib/icd10-diagnosis-coding.server.ts");
  const asWire = (label) => {
    const { system, code, display, source } = resolveIcd10Diagnosis(label);
    return { system, code, display, source };
  };
  const disease = asWire("急性上呼吸道感染");
  const dx = (name, coding, status = "考虑", basis = "需结合本次检查。") => ({
    ...prior,
    westernDiagnosis: { ...prior.westernDiagnosis, primary: {
      ...prior.westernDiagnosis.primary, name, status, clinicalRationale: basis,
      ...(coding ? { coding } : {}),
    } },
  });
  const primary = (obj) => obj.westernDiagnosis.primary;
  const options = { recordText: "主诉：咽痛、咳嗽两天。现病史：有咽痛及咳嗽，起病两天。" };
  const raw = dx(disease.display, disease, "考虑", "咽痛伴咳嗽，诊断依据不足。");
  assert.deepEqual(primary(projectDeliveredReasoning(raw,options)).coding,disease);
  assert.equal(primary(projectDeliveredReasoning(dx("咳嗽待查"))).coding,undefined);
}

const direction = "四君子汤加减";
const locked = withDeterministicFormulaReferences({ ...prior, overview: { ...prior.overview, recommendedFormulaDirection: direction } });
assert.equal(locked.overview.recommendedFormulaDirection, direction);
assert.deepEqual(locked.overview.recommendedFormulaNames, ["四君子汤"]);
assert.equal(locked.overview.formulaSelectionMode, "single");

function assertSafeProjection(input, key) {
  assert.equal(reasoningV2SchemaIssueCode(input), undefined, `schema rejected ${key}`);
  return input;
}

// Inject a non-emperor with an excessive dose and exercise the real safety path.
const unsafe = structuredClone(sample);
const offender = first(unsafe).herbs.find((herb) => herb.role !== "君");
offender.dose = "9999g";
const checked = parse(dropSafetyConflictingM04CandidateHerbs(sentinel(unsafe), "患者年龄：30岁"));
const safe = first(assertSafeProjection(projectDeliveredReasoning(checked), "safety removal"));
assert.ok(!safe.herbs.some(({ name }) => name === offender.name));
assert.ok(safe.notApplicable.includes("已去除") && safe.notApplicable.includes(offender.name));
assert.equal(displayRewriteAllowed("dt.resolutionReasons"), allowProjection("dt.resolutionReasons"));
assert.equal(allowProjection("dt.resolutionReasons"), true);
console.log(`pipeline guards: ${registered.length} rules, ${fixtures.size} projections passed`);
