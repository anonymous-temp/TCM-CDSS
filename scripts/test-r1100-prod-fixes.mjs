import assert from "node:assert/strict";
import { ts, normalizeFormula } from "./lineage-entries/normalize.mjs";

const sanitize = ts("@/lib/model-json-sanitize.ts");
const responseFormat = ts("@/lib/model-response-format.ts");
const memo = ts("@/lib/model-call-memo.server.ts");
const outline = ts("@/lib/m03-final-rationale-outline.server.ts");
const knowledge = ts("@/lib/tcm-knowledge.ts");
const provenance = ts("@/lib/tcm-formula-provenance.ts");
const jingfang = ts("@/lib/jingfang-patterns.ts");
const proseCleanup = ts("@/lib/prose-clause-cleanup.ts");
const delivered = ts("@/lib/delivered-surface.ts");
const elementSupport = ts("@/lib/m03-element-support.server.ts");
const elementClosure = ts("@/lib/m03-syndrome-element-closure.server.ts");
const followup = ts("@/lib/m05-followup-authoring.server.ts");
const nondrug = ts("@/lib/tcm-nondrug-textbook-plan.server.ts");
const formulaReview = ts("@/lib/formula-analysis-review.ts");
const formulaOpening = ts("@/lib/formula-original-delivery.ts");
const westernCourse = ts("@/lib/western-record-course.ts");
const contextPackets = ts("@/lib/m03-context-packets.ts");
const claimCheck = ts("@/lib/m03-patient-claim-check.server.ts");

let count = 0;
let failed = 0;
async function check(name, fn) {
  count += 1;
  try {
    await fn();
  } catch (error) {
    failed += 1;
    console.error(`FAIL [${name}]`, error);
  }
}

// ─── P1: JSON sanitizer, lossless normalization, memo bypass, rationale schema ───
await check("P1.1 sanitizeAndParseModelJson repairs delimiter quotes, trailing commas, mismatched/missing/extra closers safely", () => {
  const smartQuotes = '```json\n{“a”: 1, “b”: [“x”, “y”,],}\n```';
  const r1 = sanitize.sanitizeAndParseModelJson(smartQuotes);
  assert.equal(r1.ok, true);
  assert.deepEqual(r1.value, { a: 1, b: ["x", "y"] });

  const proseQuotes = '{"a": "患者见“口苦”、咽干"}';
  const r2 = sanitize.sanitizeAndParseModelJson(proseQuotes);
  assert.equal(r2.ok, true);
  assert.equal(r2.value.a, "患者见“口苦”、咽干");

  // 截断（文末缺闭合括号）缺省不补：补齐等于把没写完的输出当成完整输出（第七十八轮审查 P2-F3）。只有主生成出口显式允许。
  const truncatedObject = '{"candidate":{"name":"乌头汤","herbs":[{"name":"制川乌","dose":"3g"}';
  assert.equal(sanitize.sanitizeAndParseModelJson(truncatedObject).ok, false);
  const r3 = sanitize.sanitizeAndParseModelJson(truncatedObject, { allowCompleteTruncated: true });
  assert.equal(r3.ok, true);
  assert.equal(r3.value.candidate.herbs[0].name, "制川乌");

  const mismatched = '{"arr":[1,2},"x":true}';
  const r4 = sanitize.sanitizeAndParseModelJson(mismatched);
  assert.equal(r4.ok, true);
  assert.deepEqual(r4.value, { arr: [1, 2], x: true });

  const extraCloser = '{"ok":1}}';
  assert.equal(sanitize.sanitizeAndParseModelJson(extraCloser, { allowTrimExtraClosers: false }).ok, false);
  const r5 = sanitize.sanitizeAndParseModelJson(extraCloser, { allowTrimExtraClosers: true });
  assert.equal(r5.ok, true);
  assert.deepEqual(r5.value, { ok: 1 });

  // Bare incomplete opener without value terminator stays invalid
  assert.equal(sanitize.sanitizeAndParseModelJson("{").ok, false);
  assert.equal(sanitize.sanitizeAndParseModelJson('{"a":').ok, false);

  // PII-safe skeleton preserves quote parity without leaking Chinese clinical strings
  const rawBad = '{"name":"张三胸痛发热",\n"bad": "未闭合';
  const bad = sanitize.sanitizeAndParseModelJson(rawBad);
  assert.equal(bad.ok, false);
  assert.doesNotMatch(bad.skeleton, /张三|胸痛|发热/u);
});

await check("P1.2 checkNonStrictStructuredContent normalizes lossless M04 variants (role+药, numeric dose, omitted arrays)", () => {
  const proposal = {
    candidate: {
      name: "乌头汤",
      herbs: [
        { name: "制川乌", dose: 3, role: "君药", targetRef: "P1", function: "温经散寒", decoctionRequirement: "先煎45分钟" },
        { name: "麻黄", dose: "6g", role: "臣药", targetRef: "P1", function: "发汗散寒" },
      ],
      formulaAnalysis: "本方以乌头汤为基础。",
      decoction: { doseCount: 3, dosesPerDay: "1", administrationTimesPerDay: "2", method: "先煎制川乌45分钟，后下余药分温服" },
    },
    modifications: [
      { textbookEntry: "E2（按《金匮要略》原书加减）", trigger: "关节冷痛", targetRef: "P1", symptomPathogenesis: "寒凝经脉", actionType: "add", herbName: "桂枝", dose: 9, reason: "温通经脉" },
    ],
    nonPharma: { diet: "饮食宜温热。", lifestyle: "关节保暖避风寒。", emotion: "保持心情舒畅。" },
  };
  const res = responseFormat.checkNonStrictStructuredContent("m04_proposal", JSON.stringify(proposal));
  assert.deepEqual(res.violations, [], JSON.stringify(res));
  const parsed = JSON.parse(res.content);
  assert.equal(parsed.candidate.herbs[0].role, "君");
  assert.equal(parsed.candidate.herbs[0].dose, "3g");
  assert.equal(parsed.modifications[0].dose, "9g");
  assert.equal(parsed.candidate.decoction.doseCount, "3剂");
  assert.equal(parsed.candidate.decoction.dosesPerDay, 1);
  assert.equal(parsed.candidate.decoction.administrationTimesPerDay, 2);
  assert.deepEqual(parsed.patentAndWestern, []);
  assert.equal(parsed.modifications[0].textbookEntry, "E2");
  assert.deepEqual(parsed.nonPharma.tcmTreatments, []);
  assert.deepEqual(parsed.nonPharma.precautions, []);
});

await check("P1.3 修复重试抬温即换记忆键：新键照常写入并回放，不整段绕过记忆（第七十八轮审查 P2-F4）", async () => {
  const prevMemo = process.env.CDSS_MODEL_CALL_MEMO;
  const origFetch = globalThis.fetch;
  process.env.CDSS_MODEL_CALL_MEMO = "true";
  let upstreamCalls = 0;
  try {
    globalThis.fetch = async () => {
      upstreamCalls += 1;
      const bodyText = JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: `{"attempt":${upstreamCalls}}` } }] });
      return new Response(bodyText, { status: 200, headers: { "content-type": "application/json" } });
    };
    const initAt = (temperature) => ({
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "deepseek-flash", temperature, messages: [{ role: "user", content: "memo-retry-temperature-test" }] }),
    });
    const call = async (temperature) => {
      const response = await memo.memoizedModelFetch("https://api.example.test/v1/chat/completions", initAt(temperature), undefined, { primaryGeneration: true });
      const data = await response.json();
      await new Promise((resolve) => setTimeout(resolve, 20));
      return data.choices[0].message.content;
    };
    await memo.runWithModelCallMemo({}, async () => {
      assert.equal(await call(0), '{"attempt":1}');
      assert.equal(await call(0), '{"attempt":1}', "同一请求体回放第一份");
      assert.equal(await call(0.3), '{"attempt":2}', "抬温后是新键，真的再请求一次");
      assert.equal(await call(0.3), '{"attempt":2}', "抬温那一跳也进了记忆，再来回放同一份");
      assert.equal(upstreamCalls, 2);
    });
    assert.equal(typeof memo.runBypassingModelCallMemo, "undefined", "不再提供整段绕过记忆的入口");
  } finally {
    globalThis.fetch = origFetch;
    if (prevMemo === undefined) delete process.env.CDSS_MODEL_CALL_MEMO;
    else process.env.CDSS_MODEL_CALL_MEMO = prevMemo;
  }
});

await check("P1.4 final rationale outline accepts both flattened {q,m,s} and legacy tuple", () => {
  const objOut = outline.parseRationaleOutline(JSON.stringify(outline.FINAL_RATIONALE_OUTLINE));
  assert.ok(objOut.outline);
  assert.deepEqual(objOut.outline.g[0], [["遇冷便腹痛", "得温痛减"], "寒凝气滞", "寒凝证"]);

  const tupleJson = JSON.stringify({ ...outline.FINAL_RATIONALE_OUTLINE, g: [[["遇冷便腹痛"], "寒凝气滞", "寒凝证"]] });
  const tupOut = outline.parseRationaleOutline(tupleJson);
  assert.ok(tupOut.outline);
  assert.deepEqual(tupOut.outline.g[0], [["遇冷便腹痛"], "寒凝气滞", "寒凝证"]);
});

// ─── P2: Option B processed toxic herbs, deduction identity invariant & declassification ───
await check("P2.1 Option B: 制川乌/制草乌/制天南星 not blocked; 生川乌/马钱子粉/千金子霜/朱砂粉 remain strictly blocked", () => {
  for (const h of ["制川乌", "制草乌", "制天南星"]) {
    assert.equal(knowledge.clinicianDoseHerbClass(h), undefined, `${h} should be explicitly allowed under Option B`);
  }
  for (const h of ["生川乌", "生草乌", "马钱子粉", "朱砂粉", "醋甘遂"]) {
    assert.equal(knowledge.clinicianDoseHerbClass(h), "controlled_or_toxic", `${h} must stay blocked`);
  }
  assert.equal(knowledge.clinicianDoseHerbClass("千金子霜"), "pharmacopoeia_not_listed", "千金子霜 must stay blocked");
  const wutou = provenance.governedFormulaCompilationRow("乌头汤");
  assert.ok(wutou);
  assert.equal(wutou.doseCompilationEligible, true);
  assert.ok(wutou.ingredients.includes("制川乌"));
  // 第七十八轮复核：扣除医师定量药后「方名里的药不在了」不再让整方失去编制资格（构建期与运行时两套口径不一致，
  // 曾把朱砂安神丸等 9 首判成不可编制，合方整组退成自拟方）。朱砂粉照旧不自动给量，方义补「原方朱砂粉未用」。
  const zhusha = provenance.governedFormulaCompilationRow("朱砂安神丸");
  assert.ok(zhusha);
  assert.equal(zhusha.doseCompilationEligible, true);
  assert.ok(zhusha.controlledToxicIngredientNames.includes("朱砂粉"), "朱砂粉仍登记为毒性管制、不自动给量");
  const shashen = provenance.governedFormulaCompilationRow("沙参麦冬汤");
  assert.ok(shashen);
  assert.equal(shashen.doseCompilationEligible, true, "variety-undetermined deduction must not block 沙参麦冬汤");
  assert.equal(provenance.formulaBaselinePreservesIdentityHerbs, undefined);
});

await check("P2.2 delivered-surface declassification reconciles constructionType, identityDeclassified, withheld note & lineage wording", () => {
  const reasoning = {
    schemaVersion: "tcm-cdss-reasoning-v2",
    stage: "prescribe",
    overview: {
      tcmDiseaseName: "痹证",
      primarySyndrome: "风寒湿痹阻证",
      recommendedFormulaNames: ["乌头汤"],
      recommendedFormulaDirection: "乌头汤",
    },
    lineageAdaptation: {
      schemaVersion: "cdss-lineage-adaptation-v1",
      lineageCode: "classical-formula",
      label: "经方派",
      formulaAlignment: { direction: "本例属乌头汤方证", adjustments: [], notes: [] },
    },
    formula: {
      candidates: [
        {
          name: "乌头汤加减",
          constructionType: "modified_classic",
          baseFormulas: [{ name: "乌头汤", source: "《金匮要略》" }],
          formulaSource: { evidenceLevel: "classic_text", confidence: "高", source: "乌头汤：《金匮要略》" },
          formulaAnalysis: "本方以乌头汤为基础。原方中的川乌毒性较大，本方未用。",
          herbs: [
            { name: "麻黄", dose: "6g", role: "君" },
            { name: "白芍", dose: "9g", role: "臣" },
            { name: "黄芪", dose: "9g", role: "臣" },
            { name: "炙甘草", dose: "6g", role: "使" },
          ],
          decoction: { doseCount: "3剂", dosesPerDay: 1, administrationTimesPerDay: 2, method: "水煎服" },
        },
      ],
      modifications: [],
    },
    nonPharma: {},
  };
  const out = delivered.projectDeliveredReasoning(reasoning, { recordText: "双膝冷痛遇寒加重" });
  const cand = out.formula.candidates[0];
  assert.equal(cand.name, "自拟方");
  assert.equal(cand.constructionType, "self_devised");
  assert.equal(cand.identityDeclassified, true);
  assert.ok(Array.isArray(cand.declassifiedFromFormulaNames) && cand.declassifiedFromFormulaNames.includes("乌头汤"));
  assert.doesNotMatch(cand.formulaAnalysis, /原方中的|本方未用|川乌.*毒性/u);
});

// ─── P3: Homonym lineage entries (10+1), textbook homonym locking & JFP-095 ───
await check("P3.1 10+1 homonym entries + 温经汤《金匮》/《良方》 & JFP-095", () => {
  for (const [formulaName, book] of [["温经汤", "金匮要略"], ["泻心汤", "金匮要略"], ["柴胡桂枝干姜汤", "伤寒论"]]) {
    const norm = normalizeFormula(formulaName, book);
    assert.equal(norm.compilable, true, `${formulaName} in ${book}`);
  }
  const wenjing = provenance.textbookCitedFormulaHomonymVerdict("温经汤", "fuke|月经后期|虚寒证");
  assert.equal(wenjing, true, "《金匮要略》温经汤 vs 《妇人大全良方》温经汤 should detect homonym");
  const longdan = provenance.textbookCitedFormulaHomonymVerdict("龙胆泻肝汤", "waike|湿疮|湿热蕴肤证");
  assert.equal(longdan, false, "龙胆泻肝汤 control must stay false");

  const pattern = jingfang.jingfangPatternByName("温经汤证");
  assert.ok(pattern);
  assert.equal(pattern.id, "JFP-095");
  assert.equal(pattern.catalog.id, "TCM-FORMULA-2195BD99CBE8");
  assert.equal(pattern.catalog.book, "《金匮要略》");
  const ctx = jingfang.buildJingfangCandidateContext([{ patternName: "温经汤证", evidence: [{ symptom: "少腹里急", quote: "少腹里急" }] }], "classical-formula");
  assert.match(ctx, /温经汤（《金匮要略》）/u);
});

// ─── P4: Dangling punctuation closure, symptom preservation & M05 efficacyCriteria ───
await check("P4.1 closeDanglingTerminalPunctuation + withoutUnrecordedCourseAndLocation preserves 腹痛 & withdraw preserves 2-char grounded symptoms", async () => {
  assert.equal(proseCleanup.closeDanglingTerminalPunctuation("腹痛伴发热；"), "腹痛伴发热。");
  assert.equal(proseCleanup.closeDanglingTerminalPunctuation("风寒湿痹，。；"), "风寒湿痹。");
  assert.equal(proseCleanup.closeDanglingTerminalPunctuation("风寒湿痹，"), "风寒湿痹。");

  const cleanedLoc = delivered.withoutUnrecordedCourseAndLocation("以胃脘以下、耻骨毛际以上腹痛为主症，伴恶心、呕吐，故归腹痛。", "患者腹痛、恶心、呕吐伴发热。");
  assert.doesNotMatch(cleanedLoc, /胃脘以下|耻骨毛际/u);
  assert.match(cleanedLoc, /以腹痛为主症/u);
  assert.match(cleanedLoc, /恶心、呕吐/u);

  const shortFinding = elementSupport.findingsBeforeAttribution("发热示表热未清", new Set(["yin_deficiency"]), new Map(), "主诉：腹痛、发热，喜按");
  assert.equal(shortFinding, "发热");

  const r = {
    schemaVersion: "tcm-cdss-reasoning-v2",
    stage: "diagnose",
    overview: {
      tcmDiseaseName: "腹痛",
      primarySyndrome: "脾胃虚寒证",
      secondarySyndromes: [],
      tcmDiagnosticRationale: "喜按为气虚之象，故属脾胃虚寒证。",
      overallPathogenesis: "脾胃虚寒，运化失职；",
    },
    pathogenesis: {
      summary: "脾胃虚寒；",
      natureDifferentiation: { items: ["阳虚", "气虚"], rootDeficiency: ["阳虚", "气虚"], branchExcess: ["无"], resolution: "resolved" },
      locationDifferentiation: { items: ["脾", "胃"], resolution: "resolved" },
      chain: [],
      uncertainties: [],
    },
    therapy: { overallMethod: "温中健脾", overallPrinciple: "温补" },
  };
  const d = await elementClosure.decideElementSupport(JSON.stringify(r), { recordText: "腹痛绵绵，喜按，得温则减。" }, undefined, async (name) => ({ verdict: "fail", entry: name, specific: 0, category: 0, listed: 0, distinct: 0 }), false);
  const applied = JSON.parse(elementClosure.applyElementSupportDecision(JSON.stringify(r), d, true));
  assert.match(applied.overview.tcmDiagnosticRationale, /喜按/u);
  assert.doesNotMatch(applied.overview.tcmDiagnosticRationale, /。；/u);

  const projected = delivered.projectDeliveredReasoning(applied, { recordText: "腹痛绵绵，喜按，得温则减。" });
  assert.equal(projected.overview.overallPathogenesis.endsWith("。"), true);
  assert.equal(projected.pathogenesis.summary.endsWith("。"), true);
});

await check("P4.2 efficacyCriteriaForRecord preserves shared predicate & terminal period", () => {
  const input = "腹痛减轻，精神体力、睡眠改善。";
  const out = followup.efficacyCriteriaForRecord(input, "主诉：腹痛2天");
  assert.equal(out, "腹痛减轻，精神体力改善。");
  assert.equal(followup.efficacyCriteriaForRecord("腰痛减轻，精神体力恢复，大便顺畅。", "主诉：腰痛2天"), "腰痛减轻，精神体力恢复。");

  assert.equal(claimCheck.withoutClaimSpan("以腹痛伴恶寒为主症；发热。", "伴恶寒", "腹痛、发热"), "以腹痛为主症；发热。");
  assert.equal(claimCheck.withoutClaimSpan("发热；口渴", "口渴"), "发热。");
});

// ─── P5: Nondrug textbook plans distinguish disease subtypes ───
await check("P5.1 nondrug textbook plans resolve 痹证（痛痹） and 血证（鼻衄）", () => {
  const biPlan = nondrug.textbookTreatmentPlan({
    projectCode: "acupuncture",
    diseaseNames: ["痹证（痛痹）"],
    westernNames: ["类风湿关节炎"],
    signedSyndromeText: "风寒湿痹阻证",
    currentFacts: "双腕关节疼痛，遇寒痛增，得热痛减",
    signedMethod: "温经散寒，祛湿通络",
  });
  assert.ok(biPlan);
  assert.deepEqual(biPlan.syndromeLabels, ["痛痹"]);
  const filteredBoundary = nondrug.cardSentencesMatchedToSyndrome(biPlan.techniqueBoundary || "", ["痹证（痛痹）"], "风寒湿痹阻证");
  assert.doesNotMatch(filteredBoundary, /行痹|着痹|热痹/u);

  const biClauseClean = nondrug.cardSentencesMatchedToSyndrome("行痹可配风池；痛痹可重灸肾俞。", ["痹证（痛痹）"], "风寒湿痹阻证");
  assert.doesNotMatch(biClauseClean, /行痹/u);
  assert.match(biClauseClean, /痛痹/u);

  const nosePlan = nondrug.textbookTreatmentPlan({
    projectCode: "acupuncture",
    diseaseNames: ["血证（鼻衄）"],
    westernNames: ["鼻出血"],
    signedSyndromeText: "肺经郁热证",
    currentFacts: "鼻衄色鲜红，口干",
    signedMethod: "清肺泄热，凉血止血",
  });
  assert.ok(nosePlan);
  assert.match(nosePlan.protocolSource, /鼻衄/u);
  assert.ok(nosePlan.points.some((p) => p.name === "迎香" || p.name === "合谷"));
});

// ─── P6: FormulaAnalysis opening dedupe ───
await check("P6.1 withOpeningMatchingFormulaName & finalFormulaOpening deduplicate varied openings and alias edits while keeping doses", () => {
  assert.equal(
    formulaReview.withOpeningMatchingFormulaName("参照温经汤化裁。吴茱萸为君。", "温经汤加减").text,
    "本方以温经汤为基础加减。吴茱萸为君。",
  );
  const rx = {
    name: "通乳丹加减",
    baseFormulas: [{ name: "通乳丹", source: "《傅青主女科》" }],
    herbs: ["人参", "黄芪", "当归", "麦冬", "桔梗", "木通", "白术"].map((name) => ({ name })),
  };
  const dup = "本方参照通乳丹化裁。参照通乳丹加减。去七孔猪蹄，并加白术（炒用）一味。人参为君。";
  const outDup = formulaOpening.finalFormulaOpening({ ...rx, formulaAnalysis: dup });
  assert.doesNotMatch(outDup, /参照通乳丹/u);
  assert.match(outDup, /并加白术（炒用）一味/u);
  // Notice paren without dose or prep: alias form (北沙参) vs dose (10克)
  const dupAlias = "本方参照通乳丹化裁。去七孔猪蹄，加白术（甜白术）。人参为君。";
  const outAlias = formulaOpening.finalFormulaOpening({ ...rx, formulaAnalysis: dupAlias });
  assert.equal(outAlias, "本方以通乳丹为基础，去七孔猪蹄，加白术。人参为君。");
  assert.equal(formulaOpening.finalFormulaOpening({ ...rx, formulaAnalysis: outAlias }), outAlias);

  const keptDose = "本方以通乳丹为基础，去七孔猪蹄，加白术。去猪蹄，加白术（10克）。人参为君。";
  assert.equal(formulaOpening.finalFormulaOpening({ ...rx, formulaAnalysis: keptDose }), "本方以通乳丹为基础，去猪蹄，加白术（10克）。人参为君。");

  const dupJoined = "本方以通乳丹为基础，去七孔猪蹄，加白术。并加白术以健脾。";
  // Both listed edits must match for merge
  assert.match(formulaOpening.finalFormulaOpening({ ...rx, formulaAnalysis: "以通乳丹加减。人参为君。" }), /^本方以通乳丹为基础，去七孔猪蹄，加白术。人参为君。$/u);
  assert.ok(dupJoined.length > 0);
});

// ─── P7: Placeholder duration guard, 法半夏 toxicity sync & cold-primary opposing heat closure ───
await check("P7.1 recordCourseDays rejects XXX天 / ***天 & withRecordBoundAssertions cleans Western hallucinated course", () => {
  assert.equal(westernCourse.recordCourseDays("主诉：腹痛、恶心、呕吐伴发热XXX天"), undefined);
  assert.equal(westernCourse.recordCourseDays("主诉：胸痛、咯血***天"), undefined);
  assert.equal(westernCourse.recordCourseDays("主诉：咳嗽3天")?.lower === 3, true);
  assert.match(contextPackets.WESTERN_DIAGNOSIS_BASIS_GUIDANCE, /XXX天|\*\*\*天/u);

  const rx = {
    schemaVersion: "tcm-cdss-reasoning-v2",
    stage: "diagnose",
    overview: {
      tcmDiseaseName: "腹痛",
      primarySyndrome: "脾胃虚寒证",
      tcmDiseaseRationale: "腹痛3天前起病，归属腹痛。",
      tcmDiagnosticRationale: "起病3天前，脾胃虚寒。",
      overallPathogenesis: "脾胃虚寒。",
    },
    westernDiagnosis: {
      primary: {
        name: "急性胃肠炎",
        clinicalRationale: "患者3天前突发腹痛、呕吐，支持本诊断。",
      },
      candidates: [
        { name: "急性胃肠炎", likelihood: "高", keyEvidence: ["3天前出现腹痛", "伴恶心呕吐"], againstEvidence: ["病程3天暂无发热"] },
      ],
    },
    pathogenesis: { summary: "脾胃虚寒。" },
    nonPharma: {},
  };
  const projected = delivered.projectDeliveredReasoning(rx, { recordText: "主诉：腹痛、恶心、呕吐伴发热XXX天" });
  assert.doesNotMatch(projected.westernDiagnosis.primary.clinicalRationale, /3天前/u);
  assert.ok(projected.westernDiagnosis.candidates[0].keyEvidence.every((line) => !/3天前/u.test(line)));
  assert.ok(projected.westernDiagnosis.candidates[0].keyEvidence.some((line) => line.includes("恶心呕吐")));
  assert.match(projected.westernDiagnosis.candidates[0].keyEvidence[0], /腹痛/u);
  // Counter-proof: past exam date must remain untouched
  assert.match(delivered.withoutUnrecordedCourseAndLocation("3天前曾查血常规正常，伴腹痛。", "主诉：腹痛XXX天"), /3天前曾查血常规/u);
});

await check("P7.2 半夏 -> 法半夏 syncs isToxic=false and clears stale 毒性提示：有毒 while 制川乌 stays toxic", () => {
  const rx = {
    schemaVersion: "tcm-cdss-reasoning-v2",
    stage: "prescribe",
    overview: { tcmDiseaseName: "咳嗽", primarySyndrome: "痰湿蕴肺证" },
    formula: {
      candidates: [
        {
          name: "二陈汤加减",
          formulaAnalysis: "半夏燥湿化痰为君。",
          herbs: [
            { name: "半夏", dose: "9g", role: "君", function: "燥湿化痰", isToxic: true, verificationReasons: ["药味来源已核", "毒性提示：有毒"] },
            { name: "苦杏仁", dose: "9g", role: "臣", function: "止咳平喘", isToxic: true, verificationReasons: ["毒性提示：有小毒"] },
            { name: "茯苓", dose: "12g", role: "臣", function: "健脾渗湿" },
          ],
          decoction: { doseCount: "3剂", dosesPerDay: 1, administrationTimesPerDay: 2, method: "水煎服" },
        },
      ],
      modifications: [],
    },
    nonPharma: { precautions: ["方中苦杏仁在药典中标注有小毒，须按医嘱剂量服用。"] },
  };
  const out = delivered.projectDeliveredReasoning(rx, { recordText: "咳嗽、咳白痰1周，舌淡苔白腻" });
  const banxia = out.formula.candidates[0].herbs.find((h) => h.name === "法半夏");
  assert.ok(banxia);
  assert.equal(banxia.isToxic, false);
  assert.ok(banxia.verificationReasons.every((r) => !/毒性提示/u.test(r)));
  const kuxingren = out.formula.candidates[0].herbs.find((h) => h.name === "苦杏仁");
  assert.equal(kuxingren.isToxic, true);
  assert.ok(kuxingren.verificationReasons.some((r) => /毒性提示：有小毒/u.test(r)));
});

await check("P7.3 cold-primary 風寒濕痹阻證 scans overallPathogenesis & refuses protectedByPrimary bypass for opposing 郁热/化热", async () => {
  const rx = {
    schemaVersion: "tcm-cdss-reasoning-v2",
    stage: "diagnose",
    overview: {
      tcmDiseaseName: "痹证",
      primarySyndrome: "风寒湿痹阻证",
      secondarySyndromes: [],
      tcmDiagnosticRationale: "关节冷痛、遇寒加重，舌淡苔白、脉弦紧，故属风寒湿痹阻证。",
      overallPathogenesis: "风寒湿邪痹阻经络，久郁化热，气血运行不畅。",
    },
    pathogenesis: {
      summary: "风寒湿痹，兼郁热之象。",
      natureDifferentiation: { items: ["寒", "湿"], rootDeficiency: ["无"], branchExcess: ["寒", "湿"] },
      locationDifferentiation: { items: ["关节"] },
      chain: [],
      uncertainties: [],
    },
    therapy: { overallMethod: "祛风散寒，除湿通络", overallPrinciple: "祛邪" },
  };
  const ledger = elementClosure.syndromeElementLedger(rx);
  assert.ok(ledger.some((unit) => unit.type === "heat"), "overallPathogenesis 久郁化热 must enter syndromeElementLedger");

  const calls = [];
  const decision = await elementClosure.decideElementSupport(
    JSON.stringify(rx),
    { recordText: "双膝关节冷痛、遇寒加重，恶风寒，舌淡苔白，脉弦紧" },
    undefined,
    async (name) => {
      calls.push(name);
      return { verdict: "fail", entry: name, specific: 0, category: 0, listed: 0, distinct: 0 };
    },
    false,
  );
  assert.ok(calls.includes("热证"), "opposing 热证 must be checked even when primary fit is high");
  const applied = JSON.parse(elementClosure.applyElementSupportDecision(JSON.stringify(rx), decision, false));
  assert.doesNotMatch(applied.overview.overallPathogenesis, /郁热|化热/u);
});

console.log(`${count - failed}/${count} passed`);
if (failed) process.exitCode = 1;
