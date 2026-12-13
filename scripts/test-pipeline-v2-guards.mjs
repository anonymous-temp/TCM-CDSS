import { pipelineRewriteCalls } from "./lib/pipeline-rewrite-calls.mjs";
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
const { displayRewriteAllowed } = await jiti.import("../src/lib/pipeline-mode.ts");
const { registeredRewriteRules, V2_KEEP, pipelineMode, rewriteAllowed: allowProjection } = await jiti.import("../src/lib/pipeline-policy.ts");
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
  delete process.env.CDSS_PIPELINE;
  assert.notDeepEqual(transform(structuredClone(input)), input, `${name} v1 positive control`);
  process.env.CDSS_PIPELINE = "v2";
  // V2_KEEP 里的环节（甲方交付约定、开方保底）v2 照做：与 v1 同样改写。
  if (V2_KEEP.has(name)) assert.notDeepEqual(transform(structuredClone(input)), input, `${name} is in V2_KEEP, v2 must still rewrite`);
  else assert.deepEqual(transform(structuredClone(input)), input, `${name} v2 must keep input`);
}
const sample = fixtures.get("r1020/formula-cases.json.g0679.prescribe").value;
// 药表的炮制列不能被当成作者的原话。先确认旧交付会补字，再查新版两次投影都保留原稿。
for (const [name, processing] of [["苦杏仁", "燀"], ["白扁豆", "炒"], ["紫菀", "蜜"]]) {
  const rx = structuredClone(sample);
  const candidate = first(rx);
  candidate.name = "自拟方";
  candidate.herbs = [{ ...candidate.herbs[0], name, processing, role: "君" }];
  candidate.formulaAnalysis = `本方为自拟方。${name}为君，针对本例主症。`;
  process.env.CDSS_PIPELINE = "v1";
  const legacy = first(projectDeliveredReasoning(structuredClone(rx)));
  assert.ok(legacy.formulaAnalysis.includes(processing + name), legacy.formulaAnalysis);
  process.env.CDSS_PIPELINE = "v2";
  const once = projectDeliveredReasoning(structuredClone(rx));
  for (const projected of [once, projectDeliveredReasoning(structuredClone(once))]) {
    assert.equal(first(projected).formulaAnalysis, candidate.formulaAnalysis);
    assert.equal(first(projected).herbs[0].processing, processing);
    assert.equal(first(projected).herbs[0].dose, candidate.herbs[0].dose);
  }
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
    // v2 下方义不许被改写内容。V2_KEEP 里的甲方交付约定只做三种小改：系统句换说法（ds.rewordDeep）、开头「原方/以X为基础/自拟方」
    // 按药味表重写（ds.originalLabel）、删除内部措辞（ds.internalComposition）。所以按句比：交付的每一句都要能在原方义里
    // 找到字符二元组重合 ≥0.8 的句子（开头那一句豁免），句数不增。
    const strip = (text) => String(text ?? "").replace(/\s+/gu, "");
    const sentences = (text) => strip(text).split(/[。；;]/u).filter(Boolean);
    const grams = (text) => new Set([...text].slice(1).map((ch, i) => text[i] + ch));
    const overlap = (a, b) => { const A = grams(a), B = grams(b); let n = 0; for (const g of A) if (B.has(g)) n++; return A.size ? n / A.size : 1; };
    const before = sentences(original.formulaAnalysis), after = sentences(candidate.formulaAnalysis);
    assert.ok(after.length <= before.length, `analysis gained sentences in ${key}`);
    for (const [i, sentence] of after.entries()) {
      if (i === 0 && /^本方/u.test(sentence)) continue;
      assert.ok(before.some((other) => overlap(sentence, other) >= 0.8), `rewritten analysis in ${key}: ${sentence}`);
    }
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

// 在相同浏览器 bundle 上刷新 v2 和回滚 v1，不允许继续用上一页面的版本。
try {
  for (const mode of ["v1", "v2", "v1"]) {
    globalThis.document = { getElementById: id => id === "cdss-render-policy" ? {dataset:{pipeline:mode}} : undefined };
    assert.equal(pipelineMode(), mode);
    assert.equal(displayRewriteAllowed("dt.resolutionReasons"), allowProjection("dt.resolutionReasons"));
    assert.equal(allowProjection("dt.resolutionReasons"), mode === "v1");
    assert.equal(pipelineMode({ CDSS_PIPELINE: "v2" }), "v2");
  }
} finally {
  delete globalThis.document;
}
