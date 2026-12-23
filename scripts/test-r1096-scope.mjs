import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { withoutRegisteredPromptAdditions } from "./lib/prompt-baseline.mjs";
import { data, normalizeFormula, ts } from "./lineage-entries/normalize.mjs";

const {
  bookQualifiedFormulaName, enrichReasoning, executableFormulaCompilationReferences, formulaCompilationContractIssue, governedFormulaCompilationRow,
  governedFormulaCompilationRowInBook, identifyGovernedFormulaByComposition, originalFormulaFor,
  resolveFormulaSources, scopedDirectionNames, selfDevisedFormulaReferences, signedLineageFormulaNames,
  withDeterministicFormulaReferences,
} = ts("@/lib/tcm-formula-provenance.ts");
const { formulaIdentityLockAllowed, formulaInCommonTier } = ts("@/lib/tcm-formula-tier.ts");
const { bindVerifiedLineagePreference, lineageEntryFormulaMatch } = ts("@/lib/lineage-entry-formulas.ts");
const { buildDiagnosePrompt, buildPrescribePrompt } = ts("@/lib/diagnosis-prompts.ts");
const { buildTcmFormulaIndicationContext } = ts("@/lib/tcm-formula-indications.ts");
const { normalizeCaseStateInput, ReasoningV2Schema } = ts("@/lib/diagnosis-types.ts");
const { buildDiagnoseContractSignatureContext, signDiagnoseReasoning, verifyDiagnoseReasoningSignature } =
  ts("@/lib/reasoning-contract-signature.ts");
const { sanitizePrescribeCaseStateForModel } = ts("@/lib/prescribe-working-reasoning.ts");
const { compileM04Proposal } = ts("@/lib/m04-proposal-compiler.ts");
const { buildDeterministicFormulaReferenceFallback } = ts("@/lib/m04-deterministic-fallback.ts");
const { getTcmHerbDoseLimit } = ts("@/lib/tcm-knowledge.ts");
const { canonicalFormulaBook } = ts("@/lib/formula-original-composition.ts");

process.env.CDSS_LINEAGE_ENTRIES = "on";
process.env.CDSS_FORMULA_LOCK_TIER = "true";
process.env.REASONING_CONTRACT_SIGNING_KEY = "round-1096-synthetic-scope-signing-key-only";

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const fixture = (file) => readFileSync(new URL(`./fixtures/${file}`, import.meta.url), "utf8");
const catalogFile = "tcm-formula-governed-catalog";
const catalog = data(catalogFile).entries;
const byName = new Map(catalog.map((row) => [row.name, row]));
const diagnosis = JSON.parse(fixture("r1030-c001-diagnose.json"));
const baselinePrompts = JSON.parse(fixture("r1096-unrestricted-prompts.json"));
const makeState = (id, chiefComplaint, tcmLineagePreference) =>
  normalizeCaseStateInput({ id, patient: { sex: "男", age: 45 }, chiefComplaint, tcmLineagePreference });

function proposalFor(name, ingredients) {
  return {
    candidate: {
      name, applicable: "本例已见相应表现。", notApplicable: "证候变化时复核。",
      herbs: ingredients.map((herb, index) => ({
        name: herb, dose: `${getTcmHerbDoseLimit(herb)?.min ?? 3}g`, role: index ? "臣" : "君",
        targetKind: "pathogenesis_node", targetRef: "P1", structureRole: null,
        function: "配伍以承接本例治法", processing: null, isToxic: false, decoctionRequirement: null,
      })),
      formulaAnalysis: `本方以${name}为基础。`,
      decoction: { doseCount: "3剂", dosesPerDay: 1, administrationTimesPerDay: 2, method: "分两次服用" },
    },
    patentAndWestern: [], modifications: [],
    nonPharma: { diet: "早餐可用小米粥。", lifestyle: "规律作息。", emotion: "保持心情舒畅。", tcmTreatments: [], precautions: [] },
  };
}

test("ce8216be 的 3106 个方名及异写保留原编译身份，含原先查无条目的名字", () => {
  const baseline = fixture("r1096-bare-formula-ids.tsv").trimEnd().split("\n").map((line) => line.split("\t"));
  assert.equal(baseline.length, 3106);
  assert.deepEqual(baseline.flatMap(([name, before]) => {
    const after = governedFormulaCompilationRow(name)?.id ?? "-";
    return before === after ? [] : [{ name, before, after }];
  }), []);
});

test("两轮新增方按书取用，共享药名目录与检索关系保持原样", () => {
  const previousBatches = new Set(["ADJ-LINEAGE-20261206", "ADJ-LINEAGE-20261206-CATALOG", "ADJ-LINEAGE-20261206-K3"]);
  const collation = data("tcm-formula-catalog-collation.source").entries;
  const addedIn = (batches) => collation.filter((row) => row.action === "add" && batches.has(row.adjudicationRef)).map((row) => row.name);
  const previousNames = addedIn(previousBatches);
  const currentNames = addedIn(new Set(["ADJ-LINEAGE-20261208"]));
  const scoped = catalog.filter((row) => row.scope === "lineage");
  assert.equal(previousNames.length, 270);
  assert.equal(currentNames.length, 23);
  assert.deepEqual(scoped.map((row) => row.name).sort(), [...previousNames, ...currentNames].sort());
  for (const row of scoped) {
    assert.equal(row.retrievalEligible, false, row.name);
    assert.equal(governedFormulaCompilationRow(bookQualifiedFormulaName(row.name, row.source), true)?.id, row.id, row.name);
    // 含《书》的正式变体名是按书写法，另测它的裸名或别名。
    for (const name of [row.name, ...row.aliases].filter((name) => !name.includes("《"))) {
      assert.notEqual(governedFormulaCompilationRow(name)?.id, row.id, name);
    }
  }
  assert.equal(collation.filter((row) => row.adjudicationRef === "ADJ-LINEAGE-20261206-SOURCE").length, 57);
  for (const row of collation.filter((row) => row.adjudicationRef === "ADJ-LINEAGE-20261206-SOURCE")) {
    assert.equal(byName.get(row.name)?.source, row.source);
    assert.equal(byName.get(row.name)?.scope, undefined);
  }
  const asset = (file) => readFileSync(new URL(`../src/data/${file}.json`, import.meta.url), "utf8");
  assert.equal(digest(asset("tcm-herb-identity-catalog")), "b6deda1d3b678e7ecd1965d1e0f71c84f3ab910355dea3cb7f04d93090f4594d");
  const retrieval = asset("tcm-formula-retrieval-index");
  const { sourceCatalog } = JSON.parse(retrieval);
  assert.equal(sourceCatalog.sha256, digest(asset(catalogFile)));
  // ce8216be：只还原 sourceCatalog.sha256，逐字节核对整个生成物。
  const oldCatalogSha = "afe092ca121efe94cd9cff9eefc9fdc960b258f60d34ea748800704699471809";
  const oldRetrievalSha = "9110eda7f5c996e113ea19b2c8487d36b88eeed1ba9fa41574f1929187cc77df";
  assert.equal(digest(retrieval.replace(sourceCatalog.sha256, oldCatalogSha)), oldRetrievalSha);
});

test("关闭常用层后，专属方也不进入共享身份反查或相似方", (t) => {
  const previous = process.env.CDSS_FORMULA_LOCK_TIER;
  process.env.CDSS_FORMULA_LOCK_TIER = "false";
  t.after(() => {
    if (previous === undefined) delete process.env.CDSS_FORMULA_LOCK_TIER;
    else process.env.CDSS_FORMULA_LOCK_TIER = previous;
  });
  const row = byName.get("三黄枳术丸");
  assert.equal(formulaInCommonTier(row), false);
  assert.equal(formulaIdentityLockAllowed(row), false);
  const herbs = row.ingredients.map((name) => ({ name }));
  assert.notEqual(identifyGovernedFormulaByComposition(herbs)?.formulaName, row.name);
  assert.ok(selfDevisedFormulaReferences(row.ingredients).every(({ name }) => name !== row.name));
});

test("R1 与 K3 的 21 个不限流派输入重现旧版 M03、M04 与方剂检索字节", () => {
  for (const { id, chiefComplaint, formula, m03, m04, retrieval } of baselinePrompts.cases) {
    const reasoning = structuredClone(diagnosis);
    Object.assign(reasoning.overview, {
      recommendedFormulaNames: formula ? [formula] : [],
      recommendedFormulaDirection: formula,
      formulaSelectionMode: formula ? "single" : "none",
    });
    for (const preference of [undefined, "unrestricted"]) {
      const state = makeState(id, chiefComplaint, preference);
      assert.equal(digest(withoutRegisteredPromptAdditions(buildDiagnosePrompt(state))), m03, `M03 ${chiefComplaint}`);
      assert.equal(digest(buildPrescribePrompt({ ...state, reasoningDiagnose: reasoning })), m04, `M04 ${chiefComplaint}`);
      assert.equal(digest(buildTcmFormulaIndicationContext(state)), retrieval, `检索 ${chiefComplaint}`);
    }
  }
});

test("旧签名在不限流派下重放，M04 提示词和离线编译结果逐字一致", () => {
  const state = makeState("r1096-old-signed", "怕风，鼻塞流涕", "unrestricted");
  const reasoning = structuredClone(diagnosis);
  reasoning.formula = null;
  reasoning.lineageAdaptation = null;
  Object.assign(reasoning.overview, {
    primarySyndromeResolution: "resolved", recommendedFormulaNames: ["桂枝汤"],
    recommendedFormulaDirection: "桂枝汤", formulaSelectionMode: "single",
  });
  const replay = baselinePrompts.replay;
  const prior = signDiagnoseReasoning(ReasoningV2Schema.parse(reasoning), buildDiagnoseContractSignatureContext(state));
  prior.contractSignature = replay.signature;
  assert.equal(verifyDiagnoseReasoningSignature(prior, state), true);
  assert.equal(digest(buildPrescribePrompt({ ...state, reasoningDiagnose: prior })), replay.m04);
  const [reference] = executableFormulaCompilationReferences(["桂枝汤"]);
  const compiled = compileM04Proposal(proposalFor("桂枝汤", reference.ingredients), prior, state);
  assert.ok(compiled);
  const output = withDeterministicFormulaReferences(compiled, state.chiefComplaint, state.tcmLineagePreference, undefined, undefined, prior);
  assert.equal(digest(JSON.stringify(output)), replay.compiled);
});

for (const [name, book, lineage, chiefComplaint, syndrome] of [
  ["三黄枳术丸", "内外伤辨惑论", "spleen-stomach", "心下痞闷", "脾气虚证"],
  ["参姜饮", "景岳全书", "warm-tonify", "腹痛呕吐", "脾胃虚寒证"],
  ["附子甘草汤", "医理真传", "support-yang", "腹痛畏寒", "脾胃虚寒证"],
]) {
  test(`${name}《${book}》经条目、M03 锁定、验签及 M04 编译`, () => {
    const identity = bookQualifiedFormulaName(name, book);
    const row = governedFormulaCompilationRow(identity, true);
    assert.equal(row?.scope, "lineage");
    assert.equal(governedFormulaCompilationRow(name), undefined);
    assert.equal(governedFormulaCompilationRowInBook(name, "外台秘要"), undefined);
    assert.equal(originalFormulaFor(name), undefined);
    assert.equal(originalFormulaFor(identity)?.book, book);
    const entry = lineageEntryFormulaMatch(lineage, { name, book });
    assert.equal(entry?.catalogId, row.id);
    assert.equal(normalizeFormula(name, book).catalogId, row.id);
    assert.equal(normalizeFormula(name, book, book).catalogId, row.id);
    assert.equal(normalizeFormula(name, book).compilable, true);
    const lineageEntryScope = { lineage, formulas: [{ ...entry, coversComplaint: true }], entryIds: entry.entryIds };
    const draft = structuredClone(diagnosis);
    draft.formula = null;
    Object.assign(draft.overview, {
      tcmDiseaseName: "胃脘痛", primarySyndrome: syndrome, primarySyndromeResolution: "resolved",
      secondarySyndromes: [], recommendedFormulaDirection: `${name}加减`, recommendedFormulaNames: [],
    });
    Object.assign(draft.lineageAdaptation, { lineageCode: lineage, applicable: "applicable" });
    for (const preference of [undefined, "unrestricted"]) {
      assert.deepEqual(scopedDirectionNames(draft, draft.overview.recommendedFormulaDirection,
        { lineagePreference: preference, lineageEntryScope }, chiefComplaint), []);
    }
    assert.deepEqual(scopedDirectionNames(draft, draft.overview.recommendedFormulaDirection,
      { lineagePreference: lineage, lineageEntryScope }, chiefComplaint), [identity]);
    const locked = withDeterministicFormulaReferences(draft, chiefComplaint, lineage, undefined, lineageEntryScope);
    assert.deepEqual(locked.overview.recommendedFormulaNames, [identity]);
    const state = makeState("r1096-scope", chiefComplaint, lineage);
    const prior = signDiagnoseReasoning(ReasoningV2Schema.parse(locked), buildDiagnoseContractSignatureContext(state));
    assert.equal(verifyDiagnoseReasoningSignature(prior, state), true);
    const baseLine = `- 方名：${name}\n  出处：${row.source}`;
    assert.equal(buildPrescribePrompt({ ...state, reasoningDiagnose: prior }).includes(baseLine), false);
    const referenceHeading = `### ${name}（${row.source}）`;
    assert.ok(!buildDeterministicFormulaReferenceFallback(state, prior)?.includes(referenceHeading));
    const [reference] = executableFormulaCompilationReferences([identity]);
    assert.equal(canonicalFormulaBook(reference?.source), book);
    const proposal = proposalFor(name, reference.ingredients);
    assert.equal(compileM04Proposal(proposal, prior, state), undefined);
    bindVerifiedLineagePreference(prior, lineage);
    assert.deepEqual(signedLineageFormulaNames(prior), [identity]);
    assert.ok(buildPrescribePrompt({ ...state, reasoningDiagnose: prior }).includes(baseLine));
    assert.ok(buildDeterministicFormulaReferenceFallback(state, prior)?.includes(referenceHeading));
    const compiled = compileM04Proposal(proposal, prior, state);
    assert.ok(compiled);
    const named = withDeterministicFormulaReferences(compiled, chiefComplaint, lineage, undefined, undefined, prior);
    const candidate = named.formula.candidates[0];
    assert.deepEqual(candidate.formulaNames, [identity]);
    assert.equal(canonicalFormulaBook(resolveFormulaSources(candidate.name, candidate.herbs, candidate.formulaNames)[0]?.source), book);
  });
}

for (const [name, baseline, alternative] of [
  ["升阳散火汤", "生甘草、防风、炙甘草、升麻、葛根、独活、白芍、羌活、人参、柴胡",
    "黄芪、人参、白术、升麻、柴胡、当归、陈皮、干姜"],
  ["半夏白术天麻汤", "黄柏、干姜、天麻、苍术、茯苓、黄芪、泽泻、人参、白术、神曲、半夏、麦芽、陈皮",
    "法半夏、天麻、白术、茯苓、陈皮、生姜、大枣、甘草"],
]) {
  test(`${name}经路由脱敏仍承接《脾胃论》基准，异书或异组成不得署同一出处`, () => {
    const lineage = "spleen-stomach";
    const identity = bookQualifiedFormulaName(name, "脾胃论");
    const state = makeState("r1096-scoped-m04", "门诊复诊", lineage);
    const draft = structuredClone(diagnosis);
    draft.formula = null;
    Object.assign(draft.overview, {
      primarySyndromeResolution: "resolved", recommendedFormulaDirection: `${name}加减`,
      recommendedFormulaNames: [identity], formulaSelectionMode: "single",
    });
    Object.assign(draft.lineageAdaptation, { lineageCode: lineage, applicable: "partial" });
    const prior = signDiagnoseReasoning(ReasoningV2Schema.parse(draft), buildDiagnoseContractSignatureContext(state));
    assert.equal(verifyDiagnoseReasoningSignature(prior, state), true);
    const baselineBlock = `- 方名：${name}\n  出处：《脾胃论》\n  基准药味：${baseline}\n`;
    const safePrompt = (reasoningDiagnose) => buildPrescribePrompt(sanitizePrescribeCaseStateForModel({ ...state, reasoningDiagnose }));
    assert.ok(!safePrompt(prior).includes(baselineBlock));
    bindVerifiedLineagePreference(prior, lineage);
    const prompt = safePrompt(prior);
    assert.ok(prompt.includes(baselineBlock));
    assert.doesNotMatch(prompt, /受控组成逻辑 半夏白术天麻汤：[^\n]*医学心悟/u);
    const compiled = compileM04Proposal(proposalFor(name, baseline.split("、")), prior, state);
    assert.ok(compiled);
    const deliver = (result) => enrichReasoning(
      withDeterministicFormulaReferences(result, state.chiefComplaint, lineage, undefined, undefined, prior),
      state.chiefComplaint, undefined, prior,
    ).reasoning;
    const named = deliver(compiled);
    assert.deepEqual(named.formula.candidates[0].formulaNames, [identity]);
    assert.deepEqual(named.formula.candidates[0].compositionLogic, []);
    assert.equal(formulaCompilationContractIssue(named, prior, false, false), undefined);
    const wrong = compileM04Proposal(proposalFor(name, alternative.split("、")), prior, state);
    assert.ok(wrong);
    const wrongNamed = deliver(wrong);
    assert.deepEqual(wrongNamed.formula.candidates[0].formulaNames, []);
  });
}
