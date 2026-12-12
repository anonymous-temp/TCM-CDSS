import ts from "typescript";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createJiti } from "jiti";
import { wireFixture } from "./fixtures/r1064-m04/wire-fixture.mjs";

delete process.env.CDSS_PIPELINE;
const jiti = createJiti(import.meta.url, { alias: { "@": `${process.cwd()}/src`, "server-only": "/dev/null" } });
const { projectDeliveredReasoning } = await jiti.import("../src/lib/delivered-surface.ts");
const { ReasoningV2Schema, reasoningV2SchemaIssueCode, normalizeReasoningV2 } = await jiti.import("../src/lib/diagnosis-types.ts");
const { clinicalReviewPayloadHash } = await jiti.import("../src/lib/clinical-review-binding.ts");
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
const { registeredRewriteRules } = await jiti.import("../src/lib/pipeline-policy.ts");
const { applyDeterministicTreatmentPrinciple, normalizeDiagnoseConfidenceAndLabels } = await jiti.import("../src/lib/diagnosis-visible-summary.ts");
const { withDeterministicFormulaReferences } = await jiti.import("../src/lib/tcm-formula-provenance.ts");
const { compileM04Proposal } = await jiti.import("../src/lib/m04-proposal-compiler.ts");
const { dropSafetyConflictingM04CandidateHerbs } = await jiti.import("../src/lib/m04-modification-safety.ts");
const registered = registeredRewriteRules().map(({ ruleId }) => ruleId);
const used = new Set();
for (const file of readdirSync("src/lib", { recursive: true })) {
  if (!/\.[cm]?[jt]sx?$/.test(file)) continue;
  const source = readFileSync(`src/lib/${file}`, "utf8");
  if (!source.includes("rewriteAllowed")) continue;
  const visit = (node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "rewriteAllowed") {
      const id = node.arguments[0];
      if (id && ts.isStringLiteralLike(id)) used.add(id.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, source, ts.ScriptTarget.Latest));
}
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
  delete process.env.CDSS_PIPELINE;
  assert.notDeepEqual(transform(structuredClone(input)), input, `${name} v1 positive control`);
  process.env.CDSS_PIPELINE = "v2";
  assert.deepEqual(transform(structuredClone(input)), input, `${name} v2 must keep input`);
}
const sample = fixtures.get("r1020/formula-cases.json.g0679.prescribe").value;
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

const direction = "四君子汤加减";
const locked = withDeterministicFormulaReferences({ ...prior, overview: { ...prior.overview, recommendedFormulaDirection: direction } });
assert.equal(locked.overview.recommendedFormulaDirection, direction);
assert.deepEqual(locked.overview.recommendedFormulaNames, ["四君子汤"]);
assert.equal(locked.overview.formulaSelectionMode, "single");

function assertSafeProjection(input, options, key) {
  const projected = projectDeliveredReasoning(structuredClone(input), options);
  assert.equal(reasoningV2SchemaIssueCode(projected), undefined, `v2 schema rejected ${key}`);
  if (projected.stage === "prescribe") {
    assert.equal(clinicalReviewPayloadHash(normalizeReasoningV2(projected)), clinicalReviewPayloadHash(projected), `normalization drift in ${key}`);
  }
  for (const [index, candidate] of (projected.formula?.candidates ?? []).entries()) {
    const original = input.formula.candidates[index];
    const remaining = [...original.herbs];
    for (const herb of candidate.herbs) {
      const match = remaining.findIndex((item) => item.name === herb.name);
      assert.ok(match >= 0, `unexpected herb in ${key}: ${herb.name}`);
      assert.equal(herb.dose, remaining.splice(match, 1)[0].dose, `changed dose in ${key}: ${herb.name}`);
    }
    assert.equal(candidate.formulaAnalysis, original.formulaAnalysis, `rewritten analysis in ${key}`);
  }
  return projected;
}
for (const [key, { value, options }] of fixtures) {
  const input = structuredClone(value);
  // Three historical partial captures lack required envelope fields. Only supply
  // the missing test scaffolding here, never in production or the v1 snapshot.
  if (key === "r1030-c001-diagnose.json" || key.endsWith("headache.m03.json")) input.formula = null;
  if (key === "r1030-c018-prescribe.json") {
    first(input).positioning = "首选";
    first(input).decoction = { ...proposal.candidate.decoction, course: "" };
  }
  assert.equal(reasoningV2SchemaIssueCode(input), undefined, key);
  assertSafeProjection(input, options, key);
}

// Inject a non-emperor with an excessive dose and exercise the real safety path.
const unsafe = structuredClone(sample);
const offender = first(unsafe).herbs.find((herb) => herb.role !== "君");
offender.dose = "9999g";
const checked = parse(dropSafetyConflictingM04CandidateHerbs(sentinel(unsafe), "患者年龄：30岁"));
const safe = first(assertSafeProjection(checked, {}, "safety removal"));
assert.ok(!safe.herbs.some(({ name }) => name === offender.name));
assert.ok(safe.notApplicable.includes("已去除") && safe.notApplicable.includes(offender.name));
console.log(`pipeline guards: ${registered.length} rules, ${fixtures.size} projections per mode passed`);
