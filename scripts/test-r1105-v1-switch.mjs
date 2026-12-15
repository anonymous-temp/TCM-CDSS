// 第一〇五轮：旧管线（v1）逐条关闭改写环节的开关。
// 1. v1 缺省全部放行；CDSS_V1_REWRITE_OFF 只关点名的已登记环节，未登记编号只告警不生效、不抛错；v2 口径不受影响。
// 2. 「病机链节点治法截断」单独登记为 ds.chainTherapy：关掉时节点治法保留模型原文，其余病机栏整理照做。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createJiti } from "jiti";

delete process.env.CDSS_PIPELINE;
delete process.env.CDSS_V1_REWRITE_OFF;
const jiti = createJiti(import.meta.url, { alias: { "@": `${process.cwd()}/src`, "server-only": "/dev/null" } });
const { rewriteAllowed, registeredRewriteRules, v1DisabledRewrites, V1_DISABLED_REWRITES } = await jiti.import("../src/lib/pipeline-policy.ts");
const { reconcilePathogenesisColumns, reconcileChainTherapy } = await jiti.import("../src/lib/pathogenesis-columns.ts");

const ids = registeredRewriteRules().map((rule) => rule.ruleId);
assert.ok(ids.includes("ds.chainTherapy"), "1.0 ds.chainTherapy registered");

// 1.1 v1 default: every registered rule allowed except the code-level disabled list.
for (const id of ids) assert.equal(rewriteAllowed(id, {}), !V1_DISABLED_REWRITES.has(id), `1.1 ${id}`);

// 1.2 measurement switch turns off exactly the named rules.
const off = { CDSS_V1_REWRITE_OFF: " ds.chainTherapy , orch.finalRationale " };
for (const id of ids) {
  const expected = !(["ds.chainTherapy", "orch.finalRationale"].includes(id) || V1_DISABLED_REWRITES.has(id));
  assert.equal(rewriteAllowed(id, off), expected, `1.2 ${id}`);
}

// 1.3 an unregistered id is ignored (warns once), never throws, never disables anything else.
const warn = console.warn; let warned = 0; console.warn = () => { warned += 1; };
try {
  const typo = { CDSS_V1_REWRITE_OFF: "ds.chainTherapyy" };
  for (const id of ids) assert.equal(rewriteAllowed(id, typo), !V1_DISABLED_REWRITES.has(id), `1.3 ${id}`);
  assert.equal(v1DisabledRewrites(typo).size, V1_DISABLED_REWRITES.size, "1.3 size");
  assert.equal(warned, 1, "1.3 warned once");
} finally { console.warn = warn; }

// 1.4 v2 is unaffected by the v1 switch.
assert.equal(rewriteAllowed("ds.chainTherapy", { CDSS_PIPELINE: "v2" }), false, "1.4 v2 off");
assert.equal(rewriteAllowed("ds.chainTherapy", { CDSS_PIPELINE: "v2", CDSS_V1_REWRITE_OFF: "" }), false, "1.4 v2 still off");
assert.throws(() => rewriteAllowed("no.such.rule", { CDSS_PIPELINE: "v2" }), /unregistered/, "1.4 v2 still throws on unregistered ids");

// 2. chain therapy truncation is its own switch.
function sample() {
  return {
    overview: { primarySyndrome: "血虚头痛" },
    therapy: { overallMethod: "滋阴养血，和络止痛", subTherapies: [{ targetPathogenesis: "血虚不能养心", therapy: "养血宁心，和络止痛" }] },
    pathogenesis: {
      chain: [
        { nodeId: "P1", pathogenesis: "产后气血耗伤，清窍失养", therapyDirection: "滋阴养血，和络止痛" },
        { nodeId: "P2", pathogenesis: "血虚不能养心", therapyDirection: "养血宁心，和络止痛" },
      ],
      natureDifferentiation: { items: ["血虚"], rootDeficiency: ["血虚"], branchExcess: [] },
      uncertainties: [],
    },
  };
}
const record = "患者产后头痛两月余，隐痛，伴头晕心悸。";
// 2.1 the truncation function itself still works when called (kept for v2 replay tools and rollback).
const truncated = sample();
reconcileChainTherapy(truncated);
assert.equal(truncated.pathogenesis.chain[1].therapyDirection, "和络止痛", "2.1 truncation function unchanged");
// 2.2 v1 default (V1_DISABLED_REWRITES has ds.chainTherapy): the model's node therapy is delivered as written.
assert.ok(V1_DISABLED_REWRITES.has("ds.chainTherapy"), "2.2 disabled in v1 by default");
const kept = sample();
reconcilePathogenesisColumns(kept, record);
assert.deepEqual(kept.pathogenesis.chain.map((node) => node.therapyDirection), ["滋阴养血，和络止痛", "养血宁心，和络止痛"], "2.2 v1 keeps the model's node therapy");
assert.equal(kept.therapy.subTherapies[0].therapy, "养血宁心，和络止痛", "2.2 sub-therapy untouched");

console.log(`r1105 v1 switch: ${ids.length} registered rules, all checks passed`);

// 3. 第二批开关：证素撤回、治法补项（诊断路由）、饮食栏去重（交付面）都已登记，且调用处确实读开关。
for (const id of ["orch.elementSupport", "orch.methodCoverage", "ds.dietDedupe"]) assert.ok(ids.includes(id), `3.0 ${id} registered`);
const route = readFileSync("src/app/api/diagnosis/diagnose/route.ts", "utf8");
assert.match(route, /rewriteAllowed\("orch\.elementSupport"\) \? legacyDecision \|\| secondary\.legacyDecision : undefined/u, "3.1 element support gated");
assert.equal((route.match(/withVerifiedMethodItemFrom\(/gu) || []).length, 1, "3.2 method coverage applied only through the gated helper");
const surface = readFileSync("src/lib/delivered-surface.ts", "utf8");
assert.match(surface, /rewriteAllowed\("ds\.dietDedupe"\) && forbidden\.length/u, "3.3 diet dedupe gated");
console.log("r1105 v1 switch: second-batch switches wired");

// 4. 定稿后重写依据只采纳辨证依据（orch.finalDiseaseRationale 在 v1 关闭）：辨病依据原文写到定稿病名就保留原文。
const { effectiveFinalRationalePair } = await jiti.import("../src/lib/m03-final-rationale-validation.server.ts");
assert.ok(V1_DISABLED_REWRITES.has("orch.finalDiseaseRationale"), "4.0 disabled in v1");
assert.ok(V1_DISABLED_REWRITES.has("orch.analysisAlignment"), "4.0 analysis alignment disabled in v1");
assert.ok(V1_DISABLED_REWRITES.has("ds.dietDedupe"), "4.0 diet de-duplication disabled in v1");
assert.ok(V1_DISABLED_REWRITES.has("orch.elementWithdrawWithSigns") && !V1_DISABLED_REWRITES.has("orch.elementWithdrawNoSigns"), "4.0 elements with record signs kept, elements with none still withdrawn");
for (const [id, note] of V1_DISABLED_REWRITES) assert.ok(ids.includes(id) && /配对/u.test(note), `4.0 ${id} registered and carries its measurement note`);
const root = (name, x) => ({ overview: { tcmDiseaseName: name, tcmDiseaseRationale: x } });
const rewritten = { tcmDiseaseRationale: "患者以头痛为主诉，属头痛。", tcmDiagnosticRationale: "重写的辨证依据" };
assert.deepEqual(effectiveFinalRationalePair(root("头痛", "以产后头痛为主症，与眩晕相区分，属头痛。"), rewritten),
  { tcmDiseaseRationale: "以产后头痛为主症，与眩晕相区分，属头痛。", tcmDiagnosticRationale: "重写的辨证依据" }, "4.1 original disease rationale kept, syndrome rationale adopted");
assert.equal(effectiveFinalRationalePair(root("痹证（着痹）", "以关节酸痛重着为主症，属痹证。"), rewritten).tcmDiseaseRationale, "以关节酸痛重着为主症，属痹证。", "4.2 subtype bracket ignored when matching the name");
assert.equal(effectiveFinalRationalePair(root("淋证（劳淋）", "以腰痛为主症，属腰痛。"), rewritten).tcmDiseaseRationale, rewritten.tcmDiseaseRationale, "4.3 renamed at settlement: rewritten disease rationale used");
assert.equal(effectiveFinalRationalePair(root("头痛", ""), rewritten).tcmDiseaseRationale, rewritten.tcmDiseaseRationale, "4.4 empty original: rewritten used");
// 4.5 rollback: CDSS_V1_REWRITE_ON re-enables a code-disabled rule; OFF still wins for other ids.
assert.equal(rewriteAllowed("orch.finalDiseaseRationale", { CDSS_V1_REWRITE_ON: "orch.finalDiseaseRationale" }), true, "4.5 ON re-enables");
assert.equal(rewriteAllowed("ds.chainTherapy", { CDSS_V1_REWRITE_ON: "orch.finalDiseaseRationale" }), false, "4.5 ON is per rule");
assert.equal(rewriteAllowed("ds.dietDedupe", { CDSS_V1_REWRITE_OFF: "ds.dietDedupe", CDSS_V1_REWRITE_ON: "orch.finalDiseaseRationale" }), false, "4.5 OFF and ON together");
console.log("r1105 v1 switch: final disease rationale keeps the model's text; rollback switch works");
