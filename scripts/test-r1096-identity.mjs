import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createJiti } from "jiti";

const realFetch = globalThis.fetch;
let providerStub;
globalThis.fetch = (...args) => {
  if (!providerStub) throw new Error("External fetch is disabled in the offline suite");
  return providerStub(...args);
};

const jiti = createJiti(import.meta.url, { alias: {
  "@": `${process.cwd()}/src`,
  "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js`,
} });
const provenance = await jiti.import("../src/lib/tcm-formula-provenance.ts");
const signatures = await jiti.import("../src/lib/reasoning-contract-signature.ts");
const { bindVerifiedLineagePreference } = await jiti.import("../src/lib/lineage-entry-formulas.ts");
const { normalizeCaseStateInput, ReasoningV2Schema } = await jiti.import("../src/lib/diagnosis-types.ts");
const { compileM04JsonObjectContent } = await jiti.import("../src/lib/m04-proposal-compiler.ts");
const { formulaCoversDiseaseOrComplaint } = await jiti.import("../src/lib/tcm-formula-indications.ts");
const { formulaReferenceAlignsWithPrior } = await jiti.import("../src/lib/diagnosis-stage-contract.ts");
const { buildPrescribePrompt } = await jiti.import("../src/lib/diagnosis-prompts.ts");
const { projectDeliveredReasoning } = await jiti.import("../src/lib/delivered-surface.ts");
const { structuredClinicalRepairHint } = await jiti.import("../src/lib/structured-clinical-repair.ts");
const { buildHisAiSchemePayload } = await jiti.import("../src/lib/his-scheme.ts");
const { deriveFormulaDelta } = await jiti.import("../src/lib/m04-final-snapshot.ts");
const { getTcmHerbDoseLimit } = await jiti.import("../src/lib/tcm-knowledge.ts");

process.env.CDSS_LINEAGE_ENTRIES = "on";
process.env.REASONING_CONTRACT_SIGNING_KEY = "round-1096-synthetic-test-signing-key-only";
const fixture = JSON.parse(readFileSync(new URL("./fixtures/r1030-c001-diagnose.json", import.meta.url)));
const record = "主诉：大便干结，排便困难\n现病史：大便三日一行，无呕吐。";
const qualified = (name, book) => provenance.bookQualifiedFormulaName(name, book);

function signedLock(name, book, lineage, disease, syndrome, clinicalText = record, customize = () => {}) {
  const identity = book ? qualified(name, book) : name;
  const state = normalizeCaseStateInput({
    id: `r1096-${name}`, patient: { age: 45, sex: "男" }, chiefComplaint: clinicalText,
    tcmLineagePreference: lineage,
  });
  const draft = structuredClone(fixture);
  draft.formula = null;
  Object.assign(draft.overview, {
    tcmDiseaseName: disease, primarySyndrome: syndrome, primarySyndromeResolution: "resolved",
    secondarySyndromes: [], recommendedFormulaDirection: `${name}加减`,
    recommendedFormulaNames: [identity], formulaSelectionMode: "single",
  });
  Object.assign(draft.lineageAdaptation, { lineageCode: lineage, applicable: "applicable" });
  customize(draft);
  const prior = signatures.signDiagnoseReasoning(ReasoningV2Schema.parse(draft), signatures.buildDiagnoseContractSignatureContext(state));
  assert.ok(signatures.verifyDiagnoseReasoningSignature(prior, state), "synthetic M03 lock verifies");
  bindVerifiedLineagePreference(prior, lineage);
  return { state: { ...state, reasoningDiagnose: prior }, prior, identity, clinicalText };
}

function mockProposal(name, herbs) {
  return {
    candidate: {
      name, applicable: "本例已见相应表现。", notApplicable: "证候变化时复核。",
      herbs: herbs.map((herb, index) => ({
        name: herb, dose: `${getTcmHerbDoseLimit(herb)?.min ?? 3}g`, role: index ? "臣" : "君",
        targetKind: "pathogenesis_node", targetRef: "P1", structureRole: null,
        function: "配伍以承接本例治法", processing: null, isToxic: false, decoctionRequirement: null,
      })),
      formulaAnalysis: `本方以${name}为基础；${herbs[0]}为君。`,
      decoction: { doseCount: "3剂", dosesPerDay: 1, administrationTimesPerDay: 2, method: "分两次服用" },
    },
    patentAndWestern: [], modifications: [],
    nonPharma: { diet: "早餐可用小米粥。", lifestyle: "规律作息。", emotion: "保持心情舒畅。", tcmTreatments: [], precautions: [] },
  };
}

function compileStub(lock, name, herbs) {
  const compiled = compileM04JsonObjectContent(JSON.stringify(mockProposal(name, herbs)), lock.prior, lock.state);
  assert.ok(compiled, "M04 provider proposal compiles");
  return compiled;
}

function candidate(reasoning) {
  return reasoning.formula.candidates[0];
}

for (const [name, book, lineage, disease, syndrome, otherName, otherBook] of [
  ["润肠丸", "脾胃论", "spleen-stomach", "便秘", "津亏肠燥证", "润肠丸", "沈氏尊生书"],
  ["清暑益气汤", "内外伤辨惑论", "spleen-stomach", "暑温", "暑湿伤气证", "清暑益气汤", "温热经纬"],
  ["桂枝龙骨牡蛎汤", "医理真传", "support-yang", "遗精", "肾阳虚证", "桂枝加龙骨牡蛎汤", "金匮要略"],
]) {
  test(`${name}《${book}》贯通签名、编译、合同、身份恢复与交付`, () => {
    const lock = signedLock(name, book, lineage, disease, syndrome);
    const sameNameDifferentBook = qualified(otherName, otherBook);
    assert.deepEqual(provenance.signedLineageFormulaNames(lock.prior), [lock.identity]);
    assert.equal(formulaCoversDiseaseOrComplaint(lock.prior, lock.identity, lock.clinicalText), true);
    assert.equal(formulaCoversDiseaseOrComplaint(structuredClone(lock.prior), lock.identity, lock.clinicalText), false);
    assert.equal(formulaReferenceAlignsWithPrior([sameNameDifferentBook], [lock.identity], "single"), false);
    assert.equal(provenance.candidateNameMentionsFormula(name + "加减", lock.identity), true);
    assert.equal(provenance.candidateNameMentionsFormula(qualified(name, otherBook) + "加减", lock.identity), false);
    const [reference] = provenance.executableFormulaCompilationReferences([lock.identity]);
    assert.ok(reference.source.includes(`《${book}》`));
    const oldVersion = provenance.executableFormulaCompilationReferences([sameNameDifferentBook])[0];
    const wrongVersion = compileStub(lock, name, oldVersion.ingredients);
    const declassified = provenance.enrichReasoning(wrongVersion, lock.clinicalText, undefined, lock.prior).reasoning;
    assert.deepEqual(candidate(declassified).formulaNames, [], "different book's composition cannot inherit the lock");
    assert.equal(candidate(projectDeliveredReasoning(declassified, { recordText: lock.clinicalText })).constructionType, "self_devised");
    const compiled = compileStub(lock, name, reference.ingredients);
    const restored = provenance.restoreGovernedFormulaIdentity(compiled, lock.prior, { clinicalSourceText: lock.clinicalText });
    assert.deepEqual(candidate(restored).formulaNames, [lock.identity]);
    const wire = `<!-- DIAGNOSIS_JSON_START -->\n${JSON.stringify(restored)}\n<!-- DIAGNOSIS_JSON_END -->`;
    const output = provenance.enrichPrescriptionProvenance(wire, lock.clinicalText);
    const reasoning = JSON.parse(output.split("<!-- DIAGNOSIS_JSON_START -->")[1].split("<!-- DIAGNOSIS_JSON_END -->")[0]);
    assert.equal(provenance.formulaCompilationContractIssue(reasoning, lock.prior, false, false), undefined);
    const mislabeled = structuredClone(reasoning);
    candidate(mislabeled).name = qualified(name, otherBook) + "加减";
    assert.equal(provenance.formulaCompilationContractIssue(mislabeled, structuredClone(lock.prior), false, false), "formula_direction_drift");
    assert.deepEqual(provenance.resolveFormulaSources(candidate(reasoning).name, candidate(reasoning).herbs, candidate(reasoning).formulaNames).map((item) => item.source), [reference.source]);
    const delivered = candidate(projectDeliveredReasoning(reasoning, { recordText: lock.clinicalText }));
    assert.deepEqual({
      name: delivered.name, identity: delivered.formulaNames, source: delivered.baseFormulas[0]?.source,
      kind: delivered.constructionType, declassified: Boolean(delivered.identityDeclassified),
    }, {
      name, identity: [lock.identity], source: reference.source, kind: "single_base", declassified: false,
    });
    if (name === "润肠丸") {
      const signed = signatures.signPrescribeReasoning(projectDeliveredReasoning(reasoning, { recordText: lock.clinicalText }),
        signatures.buildPrescribeContractSignatureContext(lock.state));
      const his = buildHisAiSchemePayload({ ...lock.state, reasoningPrescribe: signed });
      assert.equal(his.prescriptions.herbal[0]?.reference, "润肠丸：《脾胃论》");
      assert.ok(his.references.some((reference) => reference.title === "润肠丸：《脾胃论》"));
      assert.doesNotMatch(JSON.stringify(his), /沈氏尊生书/u);
      const modified = compileStub(lock, name, [...reference.ingredients, "白芍"]);
      const enriched = provenance.enrichReasoning(modified, lock.clinicalText, undefined, lock.prior).reasoning;
      const projection = candidate(projectDeliveredReasoning(enriched, { recordText: lock.clinicalText }));
      assert.deepEqual([projection.name, projection.modificationStatus, projection.baseFormulas[0]?.source],
        ["润肠丸加减", "modified", "《脾胃论》"]);
      assert.deepEqual(deriveFormulaDelta({ ...projection, baseFormulas: [{ name, source: "《沈氏尊生书》" }] }, {
        record: lock.clinicalText, prior: lock.prior,
        originals: [provenance.originalFormulaFor(lock.identity), provenance.originalFormulaFor(name)],
      }).changes
        .filter((change) => change.kind === "added" || change.kind === "removed")
        .map(({ kind, to, from }) => [kind, to ?? from]), [["added", "白芍"]]);
      assert.deepEqual(provenance.formulaEditClaimBaseIngredients(lock.identity).filter((herb, i, list) => list.indexOf(herb) === i), reference.ingredients);
    }
  });
}

test("签名扶阳两味方缺味时定向修复，补齐后保留身份", () => {
  const lock = signedLock("姜桂汤", undefined, "support-yang", "胃痛", "脾胃虚寒证", "主诉：胃脘冷痛，得温则缓。");
  const [reference] = provenance.executableFormulaCompilationReferences([lock.identity]);
  assert.match(buildPrescribePrompt(lock.state), /此方共 2 味（生姜、桂枝）。沿用此方时须全用/u);
  const incomplete = compileStub(lock, "本例辨证组方", reference.ingredients.slice(0, 1));
  const rejected = provenance.enrichReasoning(incomplete, lock.clinicalText, undefined, lock.prior).reasoning;
  const rejection = provenance.formulaCompilationContractIssue(rejected, lock.prior, false, false);
  assert.deepEqual([rejection, candidate(rejected).herbs.map((herb) => herb.name)],
    ["formula_reference_small_base_missing", ["生姜"]]);
  assert.match(structuredClinicalRepairHint("prescribe", `m04_${rejection}`), /小方缺少原有药味。.+本次列出的药味须全用/u);
  const namedIncomplete = structuredClone(rejected);
  Object.assign(candidate(namedIncomplete), { name: "姜桂汤加减", formulaNames: [lock.identity], constructionType: "single_base" });
  assert.equal(provenance.formulaCompilationContractIssue(namedIncomplete, lock.prior, false, false), rejection);
  const repaired = compileStub(lock, "姜桂汤", reference.ingredients);
  const accepted = provenance.enrichReasoning(repaired, lock.clinicalText, undefined, lock.prior).reasoning;
  assert.deepEqual([candidate(accepted).formulaNames, provenance.formulaCompilationContractIssue(accepted, lock.prior, false, false)],
    [[lock.identity], undefined]);
});

test("签名东垣三味方缺味时仍须修复，原有禁忌出口照常受理", () => {
  const lock = signedLock("橘皮枳术丸", "脾胃论", "spleen-stomach", "痞满", "脾虚气滞证", "主诉：食后脘腹胀满，食量减少。");
  const [reference] = provenance.executableFormulaCompilationReferences([lock.identity]);
  const compiled = compileStub(lock, "橘皮枳术丸", reference.ingredients.slice(0, 2));
  const rejected = provenance.enrichReasoning(compiled, lock.clinicalText, undefined, lock.prior).reasoning;
  assert.equal(provenance.formulaCompilationContractIssue(rejected, lock.prior, false, false),
    "formula_reference_small_base_missing");
  assert.equal(provenance.formulaCompilationContractIssue(rejected, lock.prior, false, false, () => true), undefined);
  assert.equal(provenance.formulaCompilationContractIssue(rejected, lock.prior, false, true), undefined);
});

test("不限流派的裸名润肠丸维持基线字节", () => {
  const lock = signedLock("润肠丸", undefined, "unrestricted", "便秘", "津亏肠燥证");
  const refs = provenance.executableFormulaCompilationReferences([lock.identity]);
  const compiled = compileStub(lock, "润肠丸", refs[0].ingredients);
  const restored = provenance.restoreGovernedFormulaIdentity(compiled, lock.prior, { clinicalSourceText: lock.clinicalText });
  const { reasoning } = provenance.enrichReasoning(restored, lock.clinicalText);
  const projected = projectDeliveredReasoning(reasoning, { recordText: lock.clinicalText });
  const digest = createHash("sha256").update(JSON.stringify({ refs, projected })).digest("hex");
  // 第一〇五轮：v1 缺省不再把节点治法截成总治法里的项（ds.chainTherapy，真实流量配对 63:6），
  // 与旧基线只差 chain[0].therapyDirection 与 subTherapies[0].therapy 两处（「辛温解表，宣肺通窍」照留）。
  // 第一一〇轮：逐味提示的孕期一档按药典分禁用、慎用，与旧基线只差 notApplicable 里桃仁一处（「哺乳期、孕期/妊娠禁用」→「哺乳期禁用；孕期/妊娠…慎用」）。
  assert.equal(digest, "6a099267606c41e6af3cbb95ae1f0a35d6cb160b7d98f9a9e9549f394da9c965");
  assert.equal(projected.pathogenesis.chain[0].therapyDirection, "辛温解表，宣肺通窍");
  const prevOn = process.env.CDSS_V1_REWRITE_ON;
  process.env.CDSS_V1_REWRITE_ON = "ds.chainTherapy";
  try {
    const legacy = projectDeliveredReasoning(provenance.enrichReasoning(provenance.restoreGovernedFormulaIdentity(compileStub(lock, "润肠丸", refs[0].ingredients), lock.prior, { clinicalSourceText: lock.clinicalText }), lock.clinicalText).reasoning, { recordText: lock.clinicalText });
    assert.equal(createHash("sha256").update(JSON.stringify({ refs, projected: legacy })).digest("hex"), "9276bafaad40920edcd3164ba14bd7a3c99e40d3f0b95d394ba25d5e9028c73c");
  } finally {
    if (prevOn === undefined) delete process.env.CDSS_V1_REWRITE_ON; else process.env.CDSS_V1_REWRITE_ON = prevOn;
  }
});

test("开方流收到缺味反馈后用第二次桩输出保留姜桂汤", async () => {
  const clinicalText = "胃脘冷痛，得温则缓";
  const lock = signedLock("姜桂汤", undefined, "support-yang", "胃痛", "脾胃虚寒证", clinicalText, (draft) => {
    const pathogenesis = "中焦虚寒，胃失温养";
    const method = "温阳散寒，温中和胃";
    Object.assign(draft.overview, { overallPathogenesis: pathogenesis, overallTherapy: method });
    draft.pathogenesis.chain = [{
      nodeId: "P1", patientFact: clinicalText, syndromeEvidence: clinicalText,
      pathogenesis, therapyDirection: method,
    }];
    Object.assign(draft.therapy, {
      overallMethod: method, overallPrinciple: method,
      subTherapies: [{ therapy: method, targetPathogenesis: pathogenesis, priority: "主要" }],
    });
  });
  const full = mockProposal("姜桂汤", ["生姜", "桂枝"]);
  full.candidate.herbs[0].function = "温中散寒，缓解胃脘冷痛";
  full.candidate.herbs[1].function = "温通经脉，助阳散寒";
  full.candidate.formulaAnalysis = "生姜为君，温中散寒；桂枝为臣，温通经脉。";
  const incomplete = structuredClone(full);
  incomplete.candidate.herbs.shift();
  incomplete.candidate.herbs[0].role = "君";
  incomplete.candidate.formulaAnalysis = "桂枝为君，温阳散寒以缓解胃脘冷痛。";
  Object.assign(process.env, {
    OPENAI_API_KEY: "stub", OPENAI_BASE_URL: "https://api.deepseek.com",
    AI_TEXT_PROVIDER: "bailian-qwen", BAILIAN_QWEN_API_KEY: "stub", BAILIAN_QWEN_BASE_URL: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    BAILIAN_QWEN_MODEL: "qwen3.7-plus", PRIMARY_PRESCRIBE_MODEL: "qwen3.7-plus",
    PRIMARY_PRESCRIBE_REPAIR_MODEL: "qwen3.8-max", CDSS_M04_FINAL_CONTENT: "false",
    CDSS_M05_PREFETCH: "false", CDSS_MODEL_CALL_MEMO: "false", M04_ORCHESTRATION_DEADLINE_MS: "25000",
  });
  const requests = [];
  providerStub = async (url, options) => {
    assert.match(String(url), /^https:\/\/(?:dashscope\.aliyuncs\.com\/compatible-mode\/v1|api\.deepseek\.com)\/chat\/completions$/u);
    const request = JSON.parse(options.body);
    requests.push(request);
    const content = JSON.stringify(requests.length === 1 ? incomplete : full);
    return request.stream
      ? new Response(`data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
        { headers: { "content-type": "text/event-stream" } })
      : Response.json({ choices: [{ message: { content }, finish_reason: "stop" }] });
  };
  try {
    const { callDiagnosisStream } = await jiti.import("../src/lib/diagnosis-api.ts");
    const reply = await callDiagnosisStream(buildPrescribePrompt(lock.state), "deepseek", undefined, "markdown", {
      structuredStage: "prescribe", structuredCaseState: lock.state, structuredPriorReasoning: lock.prior,
      structuredClinicalContext: clinicalText, truncateFallback: "OFFLINE_FALLBACK",
      structuredOrchestrationStartedAt: Date.now(),
      prescribeSignatureContext: signatures.buildPrescribeContractSignatureContext(lock.state),
    });
    const frames = (await reply.text()).trim().split("\n").map((line) => JSON.parse(line));
    assert.equal(requests.length, 2, "one initial request and one targeted repair");
    assert.ok(requests.some((request) => JSON.stringify(request.messages).includes("小方缺少原有药味")), "repair request includes the small-base hint");
    const final = frames.findLast((frame) => frame.content?.startsWith("<<<CDSS_STREAM_FINAL>>>"))?.content;
    assert.ok(final?.includes("<!-- DIAGNOSIS_JSON_START -->"), "the repaired prescription reaches the final stream frame");
    const delivered = JSON.parse(final.split("<!-- DIAGNOSIS_JSON_START -->")[1].split("<!-- DIAGNOSIS_JSON_END -->")[0]);
    assert.deepEqual([candidate(delivered).formulaNames, candidate(delivered).herbs.map((herb) => herb.name)],
      [[lock.identity], ["生姜", "桂枝"]]);
  } finally {
    providerStub = undefined;
    globalThis.fetch = realFetch;
  }
});
