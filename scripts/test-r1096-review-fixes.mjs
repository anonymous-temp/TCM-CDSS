import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { cleanPosition, formulaBranch } from "./lineage-entries/position-evidence.mjs";
import { data, ts } from "./lineage-entries/normalize.mjs";

const { lineagePickInternalsForTests: { verifyPicks }, lineageEntryScopeFromPicks } =
  ts("@/lib/lineage-entry-pick.server.ts");
const { lensesForPosition, loadLineageLenses } = ts("@/lib/lineage-lens.ts");
const provenance = ts("@/lib/tcm-formula-provenance.ts");
const { herbBarredForCase } = ts("@/lib/diagnosis-stage-contract.ts");
const signatures = ts("@/lib/reasoning-contract-signature.ts");
const { normalizeCaseStateInput, ReasoningV2Schema } = ts("@/lib/diagnosis-types.ts");
const { bindVerifiedLineagePreference } = ts("@/lib/lineage-entry-formulas.ts");

const fixture = (name) => readFileSync(new URL("./fixtures/" + name, import.meta.url), "utf8");
const position = (quote, signs = [], when = []) =>
  ({ n: 1, part: "识证", role: "一般", origin: "extracted", book: "伤寒论", quote, signs, when, neg: [], except: [] });
const entry = (item, diseases = []) => ({
  id: "offline-formula", lineage: "classical-formula", title: "原著条目", aspect: "方证", signs: item.signs, patterns: [], diseases,
  positions: [item], formulas: [{ name: "桂枝汤", book: item.book }],
});
const check = async (item, chief, lead, findings, diseases) => {
  const [pick] = await verifyPicks([{ n: 1, rel: "general", main: true, matched: findings.map(([sign, quote]) => ({ sign, quote })), conflicts: [] }],
    [entry(item, diseases)], [], `主诉：${chief}。\n现病史：${lead}。`, async (pairs) => pairs.map(() => 0));
  const scope = pick && lineageEntryScopeFromPicks([pick], "classical-formula", chief, lead);
  return { pick, scope };
};

test("旧目录所有方名和别名保留原编译条目，新增方和异书方可按书核对", () => {
  // ce8216be 的函数输出。旧版未导出该函数，采集时仅加 export。
  const baseline = fixture("r1096-bare-formula-ids.tsv").trimEnd().split("\n").map((line) => line.split("\t"));
  assert.equal(new Set(baseline.map(([name]) => name)).size, 3106);
  const resolved = baseline.filter(([, id]) => id !== "-");
  assert.equal(resolved.length, 3017);
  assert.deepEqual(resolved.flatMap(([name, expected]) => {
    const actual = provenance.governedFormulaCompilationRow(name)?.id;
    return actual === expected ? [] : [{ name, expected, actual }];
  }), []);
  for (const [name, book] of [["三加减正气散", "温病条辨"], ["润肠丸", "脾胃论"]]) {
    assert.ok(provenance.governedFormulaCompilationRowInBook(name, book), book + name);
  }
  assert.notEqual(provenance.governedFormulaCompilationRow("润肠丸").id,
    provenance.governedFormulaCompilationRowInBook("润肠丸", "脾胃论").id);
});

test("嵌套表现与复合舌脉只计一处，联写的独立症状仍可分别核对", async () => {
  const pulse = position("脉浮紧，脉浮紧而缓", ["脉浮紧", "脉浮紧而缓"]);
  const reading = await check(pulse, "头痛", "脉浮紧而缓", pulse.signs.map((sign) => [sign, "脉浮紧而缓"]));
  assert.deepEqual([reading.pick?.relation, reading.pick?.matched.length, reading.pick?.treatsComplaint, reading.scope], ["general", 1, undefined, null]);
  const singlePulse = position("脉浮紧而缓", ["脉浮紧而缓"]);
  assert.equal((await check(singlePulse, "头痛", "脉浮紧而缓", [["脉浮紧而缓", "脉浮紧而缓"]])).pick?.relation, "general");

  const tongue = position("舌红苔黄", ["舌红", "苔黄"]);
  const inspection = await check(tongue, "头痛", "舌红苔黄", [["舌红", "舌红"], ["苔黄", "苔黄"]]);
  assert.deepEqual([inspection.pick?.relation, inspection.pick?.matched.length], ["general", 1]);

  const nested = position("胸痛，胸痛如刺", ["胸痛", "胸痛如刺"]);
  const nestedReading = await check(nested, "胸痛如刺", "胸痛如刺", nested.signs.map((sign) => [sign, "胸痛如刺"]));
  assert.deepEqual([nestedReading.pick?.relation, nestedReading.pick?.matched.length], ["general", 1]);

  const independent = position("汗出恶风", ["汗出", "恶风"]);
  const distinct = await check(independent, "汗出恶风", "汗出恶风", independent.signs.map((sign) => [sign, "汗出恶风"]));
  assert.deepEqual([distinct.pick?.relation, distinct.pick?.matched.length, distinct.scope?.formulas[0].coversComplaint], ["direct", 2, true]);
});

test("两类检查可互证，主诉覆盖仍须有主诉或现病史首句的症状", async () => {
  const examinations = position("舌红，脉浮紧", ["舌红", "脉浮紧"]);
  const examReading = await check(examinations, "头痛", "舌红，脉浮紧", examinations.signs.map((sign) => [sign, sign]));
  assert.deepEqual([examReading.pick?.relation, examReading.pick?.treatsComplaint, examReading.scope?.formulas[0].coversComplaint],
    ["direct", undefined, undefined]);
  const symptom = position("口干欲饮水，舌红", ["口干欲饮水", "舌红"]);
  const symptoms = await check(symptom, "口燥", "口干欲饮水，舌红", symptom.signs.map((sign) => [sign, sign]));
  assert.deepEqual([symptoms.pick?.treatsComplaint, symptoms.scope?.formulas[0].coversComplaint], [true, true], JSON.stringify(symptoms.pick));
  const discomfort = position("舌尖疼痛，脉浮紧", ["舌尖疼痛", "脉浮紧"]);
  const tonguePain = await check(discomfort, "舌尖疼痛", "舌尖疼痛，脉浮紧", discomfort.signs.map((sign) => [sign, sign]));
  assert.equal(tonguePain.scope?.formulas[0].coversComplaint, true);
});

test("审查的 11 处要点须由本支原文定位", async () => {
  const leaks = JSON.parse(fixture("r1096-branch-aliases.json"));
  assert.equal(leaks.length, 11);
  const supporting = (row, text, lens) => lensesForPosition({ aspect: "方证" }, text, lens)
    .some(({ id, support }) => id === row.concept && support.some(({ referenceOnly }) => !referenceOnly));
  for (const row of leaks) {
    const lenses = await loadLineageLenses(row.entryId.split(":")[1]);
    assert.equal(supporting(row, { ...row.position, branch: undefined }, lenses), true, row.entryId);
    assert.equal(supporting(row, row.position, lenses), false, row.entryId);
  }
});

test("缺少见证时，本支未载的病名不能作主诉依据", async () => {
  const item = { ...position("痰饮，半夏汤主之；肺痈，桔梗汤主之"), branch: "肺痈，桔梗汤主之" };
  const unrelated = await check(item, "痰饮", "咳嗽", [], ["痰饮", "肺痈"]);
  const related = await check(item, "肺痈", "咳嗽", [], ["痰饮", "肺痈"]);
  assert.equal(unrelated.pick, undefined);
  assert.equal(related.pick?.relation, "general");
});

test("连续主治句归下一方，承前同治可共用原文，另起条件的方分开", () => {
  const quote = "头项强痛。发热。无汗。桂枝汤主之。芍药汤亦主之。若口渴者，宜白虎汤";
  const peers = ["桂枝汤", "芍药汤", "白虎汤"];
  assert.equal(formulaBranch(quote, { name: "桂枝汤" }, peers).branch, "头项强痛。发热。无汗。桂枝汤主之");
  assert.equal(formulaBranch(quote, { name: "芍药汤" }, peers).branch, "头项强痛。发热。无汗。桂枝汤主之。芍药汤亦主之");
  assert.equal(formulaBranch(quote, { name: "白虎汤" }, peers).branch, "若口渴者，宜白虎汤");
  const alternatives = "胸满者，宜理中丸，亦宜桂枝汤";
  assert.equal(formulaBranch(alternatives, { name: "桂枝汤" }, ["理中丸"]).branch, alternatives);
  const different = "胸满者，理中丸主之。兼口渴者，桂枝汤亦主之";
  assert.equal(formulaBranch(different, { name: "桂枝汤" }, ["理中丸"]).branch, "兼口渴者，桂枝汤亦主之");
  const stages = "痛急在上者，用吐最妙；在中在下者，宜排气饮治之，或平胃散、和胃饮，皆可择用";
  assert.equal(formulaBranch(stages, { name: "平胃散" }, ["排气饮", "和胃饮"]).branch,
    "在中在下者，宜排气饮治之，或平胃散、和胃饮，皆可择用");
  const treatment = "素来耳鸣。先用五苓散。续用桂枝汤";
  assert.equal(formulaBranch(treatment, { name: "五苓散" }, ["桂枝汤"]).branch, "先用五苓散");
});

test("仅留原文见证，并把现病表现从前提移到见证", () => {
  const clean = (q, signs, when = []) => cleanPosition(position(q, signs, when), { formula: { name: "例方" } });
  assert.deepEqual(clean("舌上仍有胎滑，身必发黄", ["舌上胎滑", "身发黄", "痛不可支"]).signs,
    ["舌上仍有胎滑", "身必发黄"]);
  assert.deepEqual(clean("洪、长、伏三脉，例方主之", ["脉洪", "脉长", "脉伏"]).signs, ["洪、长、伏三脉"]);
  assert.deepEqual(clean("脉浮紧而缓", ["脉浮紧", "脉浮紧而缓"]).signs, ["脉浮紧而缓"]);
  const premise = clean("冬月，妇人腹痛自利，米谷不化，懒言语，困倦嗜卧", [],
    ["冬月", "妇人", "腹痛自利", "米谷不化", "懒言语", "困倦嗜卧"]);
  assert.deepEqual([premise.when, premise.signs], [["冬月", "妇人"], ["腹痛自利", "米谷不化", "懒言语", "困倦嗜卧"]]);
  const alternatives = clean("治自汗盗汗虚疟虚痢", [], ["自汗", "盗汗", "虚疟", "虚痢"]);
  assert.deepEqual([alternatives.when, alternatives.signs, alternatives.dz], [[], ["自汗", "盗汗"], ["虚疟", "虚痢"]]);
});

test("重建后的原著见证保留承前与可见的表现", () => {
  const samples = {
    "classical-formula": [
      ["a8db9b998e", 588, ["头项强痛", "翕翕发热", "心下满微痛", "小便不利"]],
      ["3349eedfb5", 515, ["心中痞气", "胸满", "胁下逆抢心"]],
      ["c81a06f49a", 386, ["舌上仍有胎滑"]],
      ["9b231ad3df", 1373, []],
    ],
    "spleen-stomach": [
      ["591a273804", 7179, ["中寒腹痛自利", "米谷不化", "不喜饮食", "懒言语", "困倦嗜卧"]],
      ["5f539bf7cf", 7843, ["心胸高起", "大痛", "手不可按"]],
      ["794639d09c", 2712, ["大便必闭"]],
      ["7d267be5d0", 3722, []],
    ],
    "nourish-yin-danxi": [
      ["61e3fe3c4f", 2579, ["洪、长、伏三脉"]],
      ["8a70532d32", 1122, ["痛甚"]],
      ["62e155ef5f", 401, []],
    ],
    "support-yang": [
      ["f4c4380252", 465, ["身必发黄"]],
      ["981c4ed2dd", 1342, []],
    ],
    "warm-tonify": [["91fc090e6e", 1438, []]],
  };
  for (const [school, cases] of Object.entries(samples)) {
    const { entries } = data("lineage-entries/" + school);
    for (const [id, line, expected] of cases) {
      const witness = entries.find((item) => item.id === `L:${school}:${id}`)?.positions.find((item) => item.line === line);
      assert.ok(witness, id);
      if (!expected.length) assert.deepEqual(witness.signs, [], id);
      else assert.ok(expected.every((sign) => witness.signs.includes(sign)), id + ": " + witness.signs.join("、"));
      if (id === "591a273804") assert.deepEqual([witness.when, witness.mech], [[], ["脾胃虚弱"]]);
    }
  }
  const { entries } = data("lineage-entries/warm-tonify");
  const midLower = entries.find(({ id }) => id === "L:warm-tonify:e4064b77b6")?.positions.find(({ line }) => line === 13088);
  assert.match(midLower?.branch, /^在中在下者/u);
  assert.deepEqual([midLower?.when, midLower?.signs], [["在中在下"], []]);
});

function smallFormulaLock(name = "桂枝甘草汤", book = "伤寒论", clinicalText = "胃脘冷痛，得温则缓") {
  process.env.CDSS_LINEAGE_ENTRIES = "on";
  process.env.REASONING_CONTRACT_SIGNING_KEY = "round-1096-review-synthetic-test-signing-key-only";
  const formula = provenance.bookQualifiedFormulaName(name, book);
  const state = normalizeCaseStateInput({ id: "r1096-review", patient: { age: 45, sex: "男" }, chiefComplaint: clinicalText,
    tcmLineagePreference: "classical-formula" });
  const draft = JSON.parse(fixture("r1030-c001-diagnose.json"));
  draft.formula = null;
  const pathogenesis = "中焦虚寒，胃失温养";
  const method = "温阳散寒，温中和胃";
  Object.assign(draft.overview, {
    tcmDiseaseName: "胃痛", primarySyndrome: "虚寒证", primarySyndromeResolution: "resolved", secondarySyndromes: [],
    overallPathogenesis: pathogenesis, overallTherapy: method,
    recommendedFormulaDirection: `${name}加减`, recommendedFormulaNames: [formula], formulaSelectionMode: "single",
  });
  draft.pathogenesis.chain = [{
    nodeId: "P1", patientFact: clinicalText, syndromeEvidence: clinicalText,
    pathogenesis, therapyDirection: method,
  }];
  Object.assign(draft.therapy, { overallMethod: method, overallPrinciple: method,
    subTherapies: [{ therapy: method, targetPathogenesis: pathogenesis, priority: "主要" }] });
  Object.assign(draft.lineageAdaptation, { lineageCode: "classical-formula", applicable: "applicable" });
  const prior = signatures.signDiagnoseReasoning(ReasoningV2Schema.parse(draft), signatures.buildDiagnoseContractSignatureContext(state));
  assert.ok(signatures.verifyDiagnoseReasoningSignature(prior, state));
  bindVerifiedLineagePreference(prior, "classical-formula");
  assert.deepEqual(provenance.signedLineageFormulaNames(prior), [formula]);
  return { state: { ...state, reasoningDiagnose: prior }, prior, clinicalText };
}

test("缺味修复复用本例禁用及配伍核对，仍要求补可用的原方药味", () => {
  const { prior } = smallFormulaLock();
  const issue = (herbs, context = "", locked = prior, named = false) => {
    const [name] = locked.overview.recommendedFormulaNames;
    return provenance.formulaCompilationContractIssue({
      stage: "prescribe", formula: { candidates: [{
        name: named ? name : "本例辨证组方", formulaNames: named ? [name] : [],
        constructionType: named ? "single_base" : "self_devised", herbs: herbs.map((herb) => ({ name: herb })),
      }] },
    }, locked, false, false, (herb) => herbBarredForCase(herb, context), context);
  };
  assert.equal(issue(["桂枝", "海藻"]), undefined);
  assert.equal(issue(["桂枝", "海藻"], "", prior, true), "formula_compilation_composition_drift");
  const allergy = smallFormulaLock("百合鸡子汤", "金匮要略").prior;
  assert.equal(issue(["百合"], "过敏史：鸡蛋过敏", allergy), undefined);
  assert.equal(issue(["百合"], "", allergy), "formula_reference_small_base_missing");
  const caution = smallFormulaLock("大建中汤", "金匮要略").prior;
  assert.equal(issue(["蜀椒", "干姜", "五灵脂"], "", caution), undefined);
  assert.equal(issue(["桂枝", "茯苓"]), "formula_reference_small_base_missing");
  assert.equal(issue(["桂枝", "甘草"]), undefined);
});

test("开方流没有要求补回与保留药相反的原方药味", async () => {
  const { prior, state, clinicalText } = smallFormulaLock();
  const { getTcmHerbDoseLimit } = ts("@/lib/tcm-knowledge.ts");
  Object.assign(process.env, {
    OPENAI_API_KEY: "stub", OPENAI_BASE_URL: "https://api.deepseek.com", AI_TEXT_PROVIDER: "bailian-qwen",
    BAILIAN_QWEN_API_KEY: "stub", BAILIAN_QWEN_BASE_URL: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    BAILIAN_QWEN_MODEL: "qwen3.7-plus", PRIMARY_PRESCRIBE_MODEL: "qwen3.7-plus",
    PRIMARY_PRESCRIBE_REPAIR_MODEL: "qwen3.8-max", CDSS_M04_FINAL_CONTENT: "false", CDSS_M05_PREFETCH: "false",
    CDSS_MODEL_CALL_MEMO: "false", M04_ORCHESTRATION_DEADLINE_MS: "25000",
  });
  const proposal = {
    candidate: {
      name: "本例辨证组方", applicable: clinicalText, notApplicable: "证候变化时复核。",
      herbs: ["桂枝", "海藻"].map((name, index) => ({
        name, dose: `${getTcmHerbDoseLimit(name)?.min}g`, role: index ? "佐" : "君",
        targetKind: "pathogenesis_node", targetRef: "P1", structureRole: null,
        function: index ? "化痰软坚" : "温阳散寒，缓解胃脘冷痛",
        processing: null, isToxic: false, decoctionRequirement: null,
      })),
      formulaAnalysis: "桂枝为君，温阳散寒以缓解胃脘冷痛。海藻为佐。",
      decoction: { doseCount: "3剂", dosesPerDay: 1, administrationTimesPerDay: 2, method: "分两次服用" },
    },
    patentAndWestern: [], modifications: [],
    nonPharma: { diet: "早餐可用小米粥。", lifestyle: "规律作息。", emotion: "保持心情舒畅。", tcmTreatments: [], precautions: [] },
  };
  const requests = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    assert.match(String(url), /^https:\/\/(?:dashscope\.aliyuncs\.com\/compatible-mode\/v1|api\.deepseek\.com)\/chat\/completions$/u);
    const request = JSON.parse(options.body);
    requests.push(request);
    const content = JSON.stringify(proposal);
    return request.stream
      ? new Response(`data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
        { headers: { "content-type": "text/event-stream" } })
      : Response.json({ choices: [{ message: { content }, finish_reason: "stop" }] });
  };
  try {
    const { callDiagnosisStream } = ts("@/lib/diagnosis-api.ts");
    const { buildPrescribePrompt } = ts("@/lib/diagnosis-prompts.ts");
    const reply = await callDiagnosisStream(buildPrescribePrompt(state), "deepseek", undefined, "markdown", {
      structuredStage: "prescribe", structuredCaseState: state, structuredPriorReasoning: prior,
      structuredClinicalContext: clinicalText, truncateFallback: "OFFLINE_FALLBACK", structuredOrchestrationStartedAt: Date.now(),
      prescribeSignatureContext: signatures.buildPrescribeContractSignatureContext(state),
    });
    const frames = (await reply.text()).trim().split("\n").map((line) => JSON.parse(line));
    assert.ok(requests.length);
    const repairMessages = requests.slice(1).flatMap(({ messages }) => messages.map(({ content }) => content)).join("\n");
    assert.ok(repairMessages.length > 0, "预期另一项检查触发修复请求");
    assert.ok(!/小方缺少原有药味|甘草/u.test(repairMessages), "修复请求没有原方禁配药或小方补味指令");
    const final = frames.findLast(({ content }) => content?.startsWith("<<<CDSS_STREAM_FINAL>>>"))?.content;
    assert.ok(final?.includes("<!-- DIAGNOSIS_JSON_START -->"), JSON.stringify(frames.slice(-2)));
    const delivered = JSON.parse(final.split("<!-- DIAGNOSIS_JSON_START -->")[1].split("<!-- DIAGNOSIS_JSON_END -->")[0]);
    const candidate = delivered.formula.candidates[0];
    assert.deepEqual([candidate.name, candidate.formulaNames, candidate.herbs.some(({ name }) => name === "甘草")],
      ["自拟方", [], false]);
    assert.equal(frames.at(-1)?.content, "[END]");
  } finally {
    globalThis.fetch = realFetch;
  }
});

for (const [lineage, name, line, chief, observations] of [
  ["support-yang", "附子理中汤", 473, "两唇暗红略肿三天", [
    ["紫红肿厚", "两唇暗红略肿三天"], ["午后畏寒", "午后怕冷"], ["口渴而喜热饮", "口干只想喝热水"],
  ]],
  ["warm-tonify", "玉女煎", 30312, "牙龈肿痛1周", [
    ["牙疼", "牙龈肿痛1周"], ["干渴", "口渴想喝凉水"],
  ]],
]) {
  test(`${name}的原著主治进入核对，主诉和另一项表现须在同一支成立`, async () => {
    const { entries, works } = data(`lineage-entries/${lineage}`);
    const entry = entries.find((candidate) => candidate.formulas.some((formula) => formula.name === name && formula.catalogId)
      && candidate.positions.some((position) => position.part === "识证" && position.line === line));
    assert.ok(entry, name);
    const position = entry.positions.find((item) => item.part === "识证" && item.line === line);
    if (lineage === "support-yang") {
      assert.match(works.find(({ workId }) => workId === position.workId)?.textBasis, /641-医理真传\.txt/u);
    }
    const history = observations.slice(1).map(([, quote]) => quote).join("，");
    const asPairs = ([sign, quote]) => ({ sign, quote });
    const verify = async (matched, record, candidate = entry, complaint = chief) => {
      const [pick] = await verifyPicks([{ n: 1, rel: "general", main: true, matched: matched.map(asPairs), conflicts: [] }],
        [candidate], [], record, async (pairs) => pairs.map(({ sign }) => observations.some(([expected]) => expected === sign) ? 2 : 0),
        undefined, undefined, undefined, undefined, complaint);
      return { pick, scope: pick ? lineageEntryScopeFromPicks([pick], lineage, complaint) : null };
    };
    const record = `主诉：${chief}。\n现病史：${history}。`;
    const checked = await verify(observations, record);
    assert.equal(checked.pick?.relation, "direct");
    assert.equal(checked.scope?.formulas.find((formula) => formula.name === name)?.coversComplaint, true);
    const withoutPosition = { ...entry, positions: entry.positions.filter((item) => item !== position) };
    assert.equal((await verify(observations, record, withoutPosition)).scope, null);
    const withoutChief = await verify(observations, `主诉：耳鸣。\n现病史：${history}。\n家族史：父亲${chief}。`, entry, "耳鸣");
    assert.ok(!withoutChief.scope?.formulas.some((formula) => formula.coversComplaint));
    if (lineage === "warm-tonify") {
      assert.equal((await verify(observations, `${record}\n现病史：大便溏泄。`)).scope, null);
    }
  });
}

test("索引提名后核对超时，无相符条目不能授予流派方身份", async () => {
  const lineage = "spleen-stomach";
  const name = "升阳益胃汤";
  const chief = "入秋以来总想躺下";
  const { entries } = data(`lineage-entries/${lineage}`);
  const nominated = entries.filter((entry) => entry.formulas.some((formula) => formula.name === name));
  assert.ok(nominated.length > 0);
  const picks = await verifyPicks([], nominated, [], `主诉：${chief}。现病史：四肢沉重，关节隐痛。`, async () => []);
  assert.equal(lineageEntryScopeFromPicks(picks, lineage, chief), null);
});
