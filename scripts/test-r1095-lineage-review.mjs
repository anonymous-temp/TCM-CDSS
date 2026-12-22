// 第七十四轮（r1095）：流派条目库全面审查后的修正。每条断言都有反证（~/runlogs/r1018/work/r1095/cp/cp.py）。
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createJiti } from "jiti";

const root = process.cwd();
const jiti = createJiti(import.meta.url, {
  alias: { "@": `${root}/src`, "server-only": `${root}/node_modules/next/dist/compiled/server-only/empty.js` },
});
process.env.CDSS_LINEAGE_ENTRIES = "on";
const pick = await jiti.import("../src/lib/lineage-entry-pick.server.ts");
const prompt = await jiti.import("../src/lib/lineage-entry-prompt.ts");
const formulas = await jiti.import("../src/lib/lineage-entry-formulas.ts");
const provenance = await jiti.import("../src/lib/tcm-formula-provenance.ts");
const wording = await jiti.import("../src/lib/lineage-formula-wording.ts");
const internals = pick.lineagePickInternalsForTests;

const position = (n, overrides = {}) => ({
  n, part: "识证", says: "", signs: [], neg: [], when: [], except: [], act: [], quote: "", book: "伤寒论", sec: "", spk: "本文",
  role: "一般", origin: "extracted", workId: "w", line: n, ...overrides,
});
const entry = (id, positions, extra = {}) => ({
  id: `L:classical-formula:${id}`, lineage: "classical-formula", aspect: "方证", kind: "insight", title: id,
  formulas: [{ name: id, book: "伤寒论" }], herbs: [], diseases: [], patterns: [], methods: [],
  signs: [...new Set(positions.flatMap((p) => p.signs))], positions, tier: "case", support: 1, cases: 0, ...extra,
});

test("1 不限定流派时引书的视角句逐字不变；选了流派时各派共宗的书不算别派", () => {
  // 不限定时与条目库上线前一样：引流派书的句子不按流派核对（「据《温病条辨》看」句里点了没交付的方也不删）、也不当别派的书删。
  for (const sentence of ["从《伤寒论》六经看，属太阳中风证。", "据《温病条辨》看，属桂枝汤证。"]) {
    const unrestricted = {
      schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose", lineageAdaptation: null,
      overview: { recommendedFormulaDirection: "银翘散加减", tcmDiagnosticRationale: `发热恶风，汗出。${sentence}` },
    };
    assert.equal(wording.lineageWordingMatchingDirection(unrestricted).overview.tcmDiagnosticRationale, unrestricted.overview.tcmDiagnosticRationale, sentence);
  }
  const sentence = "从《伤寒论》六经看，属太阳中风证。";
  assert.equal(formulas.hasForeignLineageEntryLensBook(sentence, undefined), false);
  assert.equal(formulas.hasForeignLineageEntryLensBook(sentence, "unrestricted"), false);
  assert.equal(formulas.hasForeignLineageEntryLensBook("从《温病条辨》三焦看，属上焦。", "unrestricted"), false, "不限定时不按派别删");
  // 扶阳视角句引《伤寒论》（各派共宗）不删；引温病的书算别派。
  assert.equal(formulas.hasForeignLineageEntryLensBook("从《伤寒论》少阴篇看，阳虚阴盛实据俱在。", "support-yang"), false);
  assert.equal(formulas.hasForeignLineageEntryLensBook("从《温病条辨》三焦看，属上焦。", "support-yang"), true);
});

test("2 流派锁方：方的寒温、表里与已签名证候明确相反时不锁", () => {
  const reasoning = (primarySyndrome) => ({ overview: { primarySyndrome, secondarySyndromes: [] } });
  assert.equal(provenance.lineageFormulaOpposesSignedSyndrome(reasoning("风寒束表证"), "潜阳丹"), true, "表证无解表药");
  assert.equal(provenance.lineageFormulaOpposesSignedSyndrome(reasoning("风寒束表证"), "麻黄汤"), false);
  assert.equal(provenance.lineageFormulaOpposesSignedSyndrome(reasoning("胃火上炎证"), "附子理中汤"), true, "热证用温里方");
  assert.equal(provenance.lineageFormulaOpposesSignedSyndrome(reasoning("脾胃虚寒证"), "附子理中汤"), false);
});

test("3 「原文明说没有」的表现统一成正面写法", () => {
  for (const [input, expected] of [["无汗", "汗"], ["不恶寒", "恶寒"], ["阳明证不见", "阳明证"], ["无外感可据", "外感"], ["汗", "汗"]]) {
    assert.equal(prompt.lineageNegativeTerm(input), expected, input);
  }
  const record = "主诉：项背强2天\n现病史：恶寒，无汗，项背强几几。";
  // 条文要求「无汗」（存为 neg「汗」），病历记无汗：不否决。
  assert.equal(internals.recordedCondition(record, prompt.lineageNegativeTerm("无汗")), false);
  assert.equal(internals.recordedCondition("主诉：发热\n现病史：发热，汗出。", prompt.lineageNegativeTerm("无汗")), true);
});

test("4 条文写「不恶寒」、病历写「不恶寒」算相符；条文写「恶寒」、病历写「不恶寒」算相反", () => {
  const record = "主诉：发热2天\n现病史：发热，不恶寒，口渴。";
  assert.equal(internals.signReadingAtQuote(record, "不恶寒", "不恶寒"), "matched");
  assert.equal(internals.signReadingAtQuote(record, "恶寒", "不恶寒"), "conflict");
  assert.equal(internals.signReadingAtQuote("主诉：发热2天\n现病史：发热，恶寒。", "恶寒", "恶寒"), "matched");
});

test("5 驳论不作识证依据，展示时写明说话者与立场", () => {
  const refuted = entry("加减八味丸", [position(1, { signs: ["日晡发热", "口疮"], role: "相反", quote: "用加减八味丸…以上两方皆不合" })]);
  assert.deepEqual(internals.recognitionPositions(refuted), []);
  assert.equal(prompt.lineagePositionAttribution({ spk: "引：《医宗金鉴》", role: "一般" }), "（转引《医宗金鉴》）");
  assert.equal(prompt.lineagePositionAttribution({ spk: "本文", role: "相反" }), "（驳论，非该派主治依据）");
  assert.equal(prompt.lineagePositionAttribution({ spk: "本文", role: "一般" }), "");
});

test("6 挑论断给模型看时按与病历的相关度，不按原书顺序取前三", () => {
  const many = entry("四物汤", [
    position(1, { signs: ["筋动于足"] }), position(2, { signs: ["经水过期", "紫黑有块"] }), position(3, { signs: ["胁下一点痛"] }),
    position(4, { signs: ["伏脉"] }), position(5, { when: ["劳嗽"] }),
  ]);
  const record = "主诉：咳嗽2月\n现病史：劳嗽日久，干咳少痰，午后潮热。";
  assert.equal(internals.rankPositions(many, [], record)[0], 5);
  assert.deepEqual(internals.rankPositions(many, [], ""), [1, 2, 3], "无病历时与此前相同");
});

test("7 一首方条目多时每本书只送最相关的两条去核对", () => {
  const entries = [1, 2, 3, 4].map((i) => entry(`四物汤${i}`, [position(1, { signs: [i === 4 ? "劳嗽" : `别症${i}`] })],
    { formulas: [{ name: "四物汤", book: "仙授理伤续断秘方" }] }));
  const kept = internals.entriesForRecord(entries, "劳嗽日久");
  assert.equal(kept.length, 2);
  assert.equal(kept[0].title, "四物汤4");
});

test("8 模型抄表现与原话只差写法时照样核对", () => {
  const allowed = new Set(["恶寒发热", "头痛"]);
  assert.equal(internals.allowedSign(allowed, "恶寒，发热"), "恶寒发热");
  assert.equal(internals.allowedSign(allowed, "恶寒"), undefined, "内容不同不算");
  const record = "主诉：头痛3天\n现病史：头痛，恶寒发热。";
  assert.equal(internals.recordSpan(record, "头痛，恶寒发热"), "头痛，恶寒发热");
  assert.equal(internals.recordSpan(record, "头痛,恶寒发热"), "头痛，恶寒发热");
  assert.equal(internals.recordSpan(record, "头晕"), undefined);
});

test("9 「所治即主诉」须有一处相符原话出自主诉或现病史首句", () => {
  const directPick = (matched, treatsComplaint) => ({
    label: "条目1", relation: "direct", conflicts: [], positions: [1], treatsComplaint, matched,
    entry: entry("麦门冬汤", [position(1, { signs: ["上气", "咽喉不利"] })], { formulas: [{ name: "麦门冬汤", book: "金匮要略方论", catalogId: "x" }] }),
  });
  const later = [{ sign: "上气", recordQuote: "夜间加重" }, { sign: "咽喉不利", recordQuote: "咽干不适" }];
  const lead = [{ sign: "上气", recordQuote: "阵发呛咳" }, { sign: "咽喉不利", recordQuote: "咽干不适" }];
  const scope = (picks) => pick.lineageEntryScopeFromPicks(picks, "classical-formula", "呛咳2周", "阵发呛咳")?.formulas[0];
  assert.equal(scope([directPick(later, true)]).coversComplaint, undefined, "只凭模型说所治即主诉");
  assert.equal(scope([directPick(lead, true)]).coversComplaint, true);
});

test("10 同为本例相符时本派方排前", async () => {
  const own = entry("本派方", [position(1, { signs: ["鼻鸣", "汗出"] })], { formulas: [{ name: "桂枝汤", book: "伤寒论" }] });
  const other = entry("他家方", [position(1, { signs: ["鼻鸣", "汗出"] })], { formulas: [{ name: "参苏饮", book: "太平惠民和剂局方" }] });
  const record = "主诉：发热2天\n现病史：鼻鸣，汗出。";
  const rows = [1, 2].map((n) => ({ n, rel: "direct", matched: [{ sign: "鼻鸣", quote: "鼻鸣" }, { sign: "汗出", quote: "汗出" }], conflicts: [] }));
  const picks = await internals.verifyPicks(rows, [other, own], [], record, async (pairs) => pairs.map(() => 0), undefined, undefined,
    new Set(["伤寒论"]));
  assert.deepEqual(picks.map(({ entry: { title } }) => title), ["本派方", "他家方"]);
  assert.equal(picks[0].ownSchool, true);
});

// 第七十四轮时逐条核对的提示词带事实层结果，追问时预取它会白付，所以只预取读索引。第一一四轮起挑选只看病历文字，整步都能预取
//（两边请求逐字相同、预取过就不再发，见 test:r1114-speed 1.1、1.3）；这里钉住：挑选不再读事实层，否则预取又会白付。
test("11 流派条目整步预取，前提是挑选不读事实层", () => {
  const source = readFileSync(path.join(root, "src/lib/stage-prefetch.server.ts"), "utf8");
  assert.match(source, /prefetchLineageEntriesForDiagnose\(safeState, Promise\.all\(\[formulaRecall, textbookDiseases, polarity\]\)\)/u);
  const picker = readFileSync(path.join(root, "src/lib/lineage-entry-pick.server.ts"), "utf8");
  assert.doesNotMatch(picker, /clinicalFacts|rationaleFindingsChecklist|chiefComplaintFindings/u);
});

test("12 解析通过的挑选结果进模型调用记忆，解析失败的删掉", () => {
  const source = readFileSync(path.join(root, "src/lib/lineage-entry-pick.server.ts"), "utf8");
  assert.doesNotMatch(source, /localScope\.forgotten = true/u);
  assert.match(source, /if \(value === undefined\) await forgetModelCallsInScope\(localScope\)/u);
});

// —— 数据：条目库重建后的性质 ——
const ACTIVE = ["classical-formula", "warm-disease", "warm-tonify", "spleen-stomach", "nourish-yin-danxi", "support-yang"];
const load = (lineage) => JSON.parse(readFileSync(path.join(root, "src/data/lineage-entries", `${lineage}.json`), "utf8"));

test("13 古籍转写订正：条目库与由古籍语料生成的数据里没有「香港脚」", () => {
  for (const lineage of ACTIVE) assert.doesNotMatch(readFileSync(path.join(root, "src/data/lineage-entries", `${lineage}.json`), "utf8"), /香港脚/u, lineage);
  // 现代标准里「香港脚」是脚湿气的别名（GB/T 15657），那两处不改；原始语料是输入。
  // 现代病历语料的方名索引也用现代写法（足癣），一并不改。
  // 校勘与原方组成的来源表保留可逐字复核的录文；其生成的目录、组成和索引仍检查。
  const exempt = new Set(["tcm-disease-lexicon.json", "phi-clinical-lexemes.json", "classical-text-transcription-fixes.source.json",
    "tcm-classic-text-evidence-tcmoc.jsonl", "tcm-classic-text-evidence.jsonl", "tcm-modern-case-formula-index.json",
    "tcm-formula-catalog-collation.source.json", "tcm-formula-original-compositions.source.json"]);
  const offenders = readdirSync(path.join(root, "src/data")).filter((name) => /\.(?:json|jsonl)$/u.test(name) && !exempt.has(name))
    .filter((name) => readFileSync(path.join(root, "src/data", name), "utf8").includes("香港脚"));
  assert.deepEqual(offenders, []);
});

test("14 引文不带录文折行与语料格式标记；适用界限条目标题不带系统提示语", () => {
  for (const lineage of ACTIVE) {
    for (const item of load(lineage).entries) {
      for (const p of item.positions) assert.doesNotMatch(p.quote, /\n|^属性[：:]|\\x/u, `${lineage} ${item.title}`);
      if (item.tags?.includes("applicability")) assert.doesNotMatch(item.title, /医生|复核|本系统|剂量级|本例/u, item.title);
    }
  }
});

test("15 书目带来源类型，他家驳论标为 critique", () => {
  const works = load("warm-tonify").works;
  assert.equal(works.find(({ title }) => title === "医贯砭")?.sourceType, "critique");
  assert.equal(works.find(({ title }) => title === "景岳全书")?.sourceType, "classic");
});

test("16 「无汗」类条件存正面写法", () => {
  let negated = 0;
  for (const lineage of ACTIVE) for (const item of load(lineage).entries) for (const p of item.positions) {
    negated += p.neg.filter((term) => /^(?:无|不|未|非|没有)/u.test(term) && prompt.lineageNegativeTerm(term) !== term).length;
  }
  assert.equal(negated, 0);
});

test("17 论及病证多的方按病证拆开，病名与病历见证分存", () => {
  const danxi = load("nourish-yin-danxi").entries.filter((item) => item.aspect === "方证" && item.formulas[0]?.name === "四物汤");
  assert.ok(danxi.length >= 2, `四物汤条目 ${danxi.length}`);
  const lao = danxi.flatMap((item) => item.positions).find((p) => /劳嗽，宜四物汤/u.test(p.quote));
  assert.deepEqual(lao?.dz, ["劳嗽"]);
  assert.deepEqual(lao?.when, []);
  assert.deepEqual(lao?.signs, []);
});

test("18 本派原著以病案引出的方：病案见证作识证依据", () => {
  const entries = load("spleen-stomach").entries.filter((item) => item.aspect === "方证" && item.formulas[0]?.name === "半夏白术天麻汤");
  const fromCase = entries.flatMap((item) => item.positions).find((p) => p.spk === "医案" && p.book === "脾胃论");
  assert.ok(fromCase, "《脾胃论》范天騋之内一案");
  assert.ok(fromCase.signs.includes("眼黑头旋"));
});

test("19 方名带书名时按那本书取同名方", () => {
  const ref = provenance.executableFormulaCompilationReferences(["润肠丸（《脾胃论》）"]);
  assert.equal(ref.length, 1);
  assert.match(ref[0].source, /脾胃论/u);
  assert.equal(ref[0].formulaName, "润肠丸");
  assert.match(provenance.executableFormulaCompilationReferences(["润肠丸"])[0].source, /沈氏尊生书/u, "不带书名照旧");
  // 那本书目录没收、原方表里那本书的同名方组成不同时，不拿别书的同名方编译。
  assert.deepEqual(provenance.formulaCompilationReferences(["清暑益气汤（《温疫论》）"]).map((r) => r.source),
    provenance.formulaCompilationReferences(["清暑益气汤"]).map((r) => r.source), "原方表没有那本书的这首方时照旧");
});

test("20 词面召回的病名归一与同义组查表有缓存（召回从每次 0.7–1.3 秒降到几十毫秒）", () => {
  const library = readFileSync(path.join(root, "src/lib/lineage-entry-library.server.ts"), "utf8");
  assert.match(library, /const diseaseIdentity = boundedStringMemo\(computeDiseaseIdentity/u);
  const safety = readFileSync(path.join(root, "src/lib/diagnosis-safety.ts"), "utf8");
  assert.match(safety, /boundedStringMemo\(computeNegationGroundingEquivalents/u);
});

void mkdtempSync; void os; void rmSync;

test("21 经典出处（classic_text）的成方：方中原有药味随方标同一出处，加味药不动", async () => {
  const surface = await jiti.import("../src/lib/delivered-surface.ts");
  const herb = (name) => ({ name, dose: "10g", role: "佐", evidence: { evidenceLevel: "model_inference", source: "基于本例证候、病机、治法与候选药味的配伍分析", confidence: "中" } });
  const reasoning = {
    schemaVersion: "tcm-cdss-reasoning-v2", stage: "prescribe",
    overview: { tcmDiseaseName: "牙痛", primarySyndrome: "胃火上炎证", secondarySyndromes: [] },
    formula: { candidates: [{
      name: "清胃散加减", formulaNames: ["清胃散"],
      formulaSource: { evidenceLevel: "classic_text", source: "清胃散：《脾胃论》卷下", confidence: "中" },
      herbs: ["黄连", "升麻", "牡丹皮", "薄荷"].map(herb),
    }], modifications: [], patentAndWestern: [] },
  };
  const candidate = surface.projectDeliveredReasoning(reasoning).formula.candidates[0];
  const herbs = candidate.herbs;
  const label = (name) => herbs.find((item) => item.name === name || item.name.endsWith(name)).evidence;
  // 出处文字以交付时的方出处为准（投影会按目录订正书名）。
  assert.deepEqual(label("黄连"), { evidenceLevel: "classic_text", source: candidate.formulaSource.source, confidence: "中" });
  assert.match(candidate.formulaSource.source, /^清胃散：《/u);
  assert.equal(label("升麻").evidenceLevel, "classic_text");
  assert.equal(label("薄荷").evidenceLevel, "model_inference", "原方没有的加味药不标");
});

test("22 条目库：按引用书读出的方在目录里另有该书条目时挂那一条（东垣润肠丸、清暑益气汤）；补字猜出的全名不挂", () => {
  const spleen = load("spleen-stomach").entries;
  const formulaIn = (id) => spleen.find((item) => item.id === id)?.formulas[0];
  const runchang = formulaIn("L:spleen-stomach:d4ee5e58af");
  assert.equal(runchang.book, "脾胃论");
  assert.equal(runchang.compilable, true);
  assert.equal(runchang.catalogId, provenance.governedFormulaCompilationRowInBook("润肠丸", "脾胃论").id);
  assert.notEqual(runchang.catalogId, provenance.governedFormulaCompilationRowInBook("润肠丸", "杂病源流犀烛")?.id ?? "", "不是别书同名方");
  assert.equal(formulaIn("L:spleen-stomach:e8eef5b2fa").compilable, true);
  // 东垣一系的书（《东垣试效方》《卫生宝鉴》）引的润肠丸是《脾胃论》那首，不是清代《沈氏尊生书》（杂病源流犀烛）的同名方：
  // 那部书不在书目里，此前无从比先后（registry/book-eras.json 补了年代）。
  const runchangBooks = new Set(spleen.filter((item) => item.formulas.some((f) => f.name === "润肠丸")).map((item) => item.formulas.find((f) => f.name === "润肠丸").book));
  assert.deepEqual([...runchangBooks], ["脾胃论"]);
  const zishen = spleen.flatMap((item) => item.formulas).filter((f) => f.name === "滋肾通关丸");
  assert.ok(zishen.length > 0 && zishen.every((f) => f.book === "兰室秘藏"));
  // 后出汇编重刊前人方、组成相同的（《医方集解》的补脾胃泻阴火升阳汤）照旧挂目录。
  assert.ok(spleen.flatMap((item) => item.formulas).some((f) => f.name === "补脾胃泻阴火升阳汤" && f.catalogId));
  // 《温疫论》「养荣」补字成「养荣汤」后会落到《三因方》人参养荣汤（另一首方）：不挂目录。
  const yangrong = load("warm-disease").entries.flatMap((item) => item.formulas).filter((f) => (f.written ?? []).includes("养荣"));
  assert.ok(yangrong.every((f) => !f.catalogId), JSON.stringify(yangrong));
});

const dongyuanRunchang = () => {
  const reasoning = {
    schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose",
    overview: { tcmDiseaseName: "便秘", primarySyndrome: "血虚秘", primarySyndromeResolution: "resolved", secondarySyndromes: [],
      recommendedFormulaDirection: "润肠丸加减", recommendedFormulaNames: [] },
    therapy: { overallMethod: "养血润燥", overallPrinciple: "虚则补之", subTherapies: [] },
    lineageAdaptation: { lineageCode: "spleen-stomach", applicable: "applicable", influencedDecisions: [] },
    pathogenesis: { chain: [] },
  };
  const scope = { lineage: "spleen-stomach", entryIds: ["L:spleen-stomach:d4ee5e58af"],
    formulas: [{ name: "润肠丸", book: "脾胃论", catalogId: provenance.governedFormulaCompilationRowInBook("润肠丸", "脾胃论").id, coversComplaint: true }] };
  return { reasoning, scope };
};

test("23 流派锁方按条目那本书锁：锁定写成「方名（《书》）」，开方基准与方名绑定都按那本书；不限定时不走此路", () => {
  const { reasoning, scope } = dongyuanRunchang();
  const record = "主诉：大便秘涩2周\n现病史：饮食劳倦后大便秘涩，或干燥，全不思食。";
  const context = { lineagePreference: "spleen-stomach", lineageEntryScope: scope };
  assert.deepEqual(provenance.scopedDirectionNames(reasoning, "润肠丸加减", context, record), ["润肠丸（《脾胃论》）"]);
  assert.deepEqual(provenance.scopedDirectionNames(reasoning, "润肠丸加减", undefined, record), []);
  const anchored = provenance.withDeterministicFormulaReferences(reasoning, record, "spleen-stomach", undefined, scope);
  assert.deepEqual(anchored.overview.recommendedFormulaNames, ["润肠丸（《脾胃论》）"]);
  const baseline = provenance.formulaCompilationReferences(anchored.overview.recommendedFormulaNames)[0];
  assert.equal(baseline.source, "《脾胃论》");
  assert.ok(baseline.ingredients.includes("羌活"), "东垣方有羌活");
  formulas.bindVerifiedLineagePreference(anchored, "spleen-stomach");
  const m04 = { stage: "prescribe", formula: { candidates: [{ name: "润肠丸加减", formulaNames: [], constructionType: "classic_formula",
    herbs: ["大黄", "当归", "羌活", "桃仁", "火麻仁", "枳壳"].map((name) => ({ name })) }] } };
  const projected = provenance.withDeterministicFormulaReferences(m04, record, undefined, undefined, undefined, anchored);
  assert.deepEqual(projected.formula.candidates[0].formulaNames, ["润肠丸（《脾胃论》）"]);
  assert.equal(provenance.formulaCompilationContractIssue(projected, anchored, false, false, undefined, record), undefined);
});

test("24 交付时按锁定那本书判原方：东垣润肠丸原样即写原方，不按别书同名方判成加减", async () => {
  const surface = await jiti.import("../src/lib/delivered-surface.ts");
  const herb = (name) => ({ name, dose: "10g", role: "臣", evidence: { evidenceLevel: "model_inference", source: "本例", confidence: "中" } });
  const prescribe = {
    schemaVersion: "tcm-cdss-reasoning-v2", stage: "prescribe",
    overview: { tcmDiseaseName: "便秘", primarySyndrome: "血虚秘", secondarySyndromes: [], recommendedFormulaNames: ["润肠丸（《脾胃论》）"], recommendedFormulaDirection: "润肠丸加减" },
    formula: { candidates: [{ name: "润肠丸加减", formulaNames: ["润肠丸（《脾胃论》）"], constructionType: "classic_formula",
      formulaSource: { evidenceLevel: "kb_entry", source: "润肠丸：《脾胃论》", confidence: "中" },
      herbs: ["大黄", "当归", "羌活", "桃仁", "火麻仁"].map(herb) }], modifications: [], patentAndWestern: [] },
  };
  const delivered = surface.projectDeliveredReasoning(prescribe).formula.candidates[0];
  assert.equal(delivered.name, "润肠丸");
});

test("25 策略与数据版本不进提示词（只进阶段结果指纹）：数据改动不让同一病历的模型调用全部重抽", () => {
  const api = readFileSync(path.join(root, "src/lib/diagnosis-api.ts"), "utf8");
  assert.doesNotMatch(api, /策略身份：\$\{/u);
  assert.doesNotMatch(api, /r1064GenerationIdentity/u);
  const coalescing = readFileSync(path.join(root, "src/lib/stage-result-coalescing.server.ts"), "utf8");
  assert.match(coalescing, /r1064GenerationIdentity\(\)/u, "阶段结果指纹仍含策略与数据版本");
});

test("26 该派两部书里都有的方（清暑益气汤见《脾胃论》《内外伤辨惑论》）按锁定写法里的书认，开方阶段照样承认该锁方", () => {
  const book = "内外伤辨惑论";
  const row = provenance.governedFormulaCompilationRowInBook("清暑益气汤", book);
  assert.ok(row, "目录里该书有这首方");
  assert.ok(formulas.lineageHasFormulaEntry("spleen-stomach", { name: "东垣清暑益气汤", book: "脾胃论" }), "前提：该派另一部书里也有");
  const qualified = provenance.bookQualifiedFormulaName("清暑益气汤", book);
  assert.ok(formulas.lineageHasFormulaEntry("spleen-stomach", { name: qualified }), "名里写了书就按那本书认");
  const signed = {
    schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose",
    overview: { tcmDiseaseName: "暑温", primarySyndrome: "暑伤气阴证", primarySyndromeResolution: "resolved", secondarySyndromes: [],
      recommendedFormulaDirection: "清暑益气汤加减", recommendedFormulaNames: [qualified] },
    lineageAdaptation: { lineageCode: "spleen-stomach", applicable: "applicable", influencedDecisions: [] },
  };
  formulas.bindVerifiedLineagePreference(signed, "spleen-stomach");
  assert.deepEqual(provenance.signedLineageFormulaNames(signed), [qualified]);
  // 同名方在该派两部书里各有条目（经方：桃仁承气汤见《伤寒论》与《温疫论》）：裸名认不出是哪一首，名里写了书就认那一首。
  assert.equal(formulas.lineageHasFormulaEntry("classical-formula", { name: "桃仁承气汤" }), false, "前提：裸名两书都有");
  assert.ok(formulas.lineageHasFormulaEntry("classical-formula", { name: "桃仁承气汤（《伤寒论》）" }));
});

test("27 按书锁的流派方交付时方名不带书名：候选方名、出处标签、方义写方名本身（锁定字段保留书名）", async () => {
  const surface = await jiti.import("../src/lib/delivered-surface.ts");
  const herb = (name) => ({ name, dose: "10g", role: "臣", evidence: { evidenceLevel: "model_inference", source: "本例", confidence: "中" } });
  const prescribe = {
    schemaVersion: "tcm-cdss-reasoning-v2", stage: "prescribe",
    overview: { tcmDiseaseName: "便秘", primarySyndrome: "津亏肠燥证", secondarySyndromes: [], recommendedFormulaNames: ["润肠丸（《脾胃论》）"], recommendedFormulaDirection: "润肠丸加减" },
    formula: { candidates: [{ name: "润肠丸（《脾胃论》）加减", formulaNames: [], constructionType: "self_devised",
      formulaSource: { evidenceLevel: "model_inference", source: "润肠丸（《脾胃论》）：《脾胃论》", confidence: "中" },
      formulaAnalysis: "本方以润肠丸（《脾胃论》）为基础加减。火麻仁为君。",
      herbs: ["火麻仁", "当归", "桃仁", "大黄", "羌活", "苍术"].map(herb) }], modifications: [], patentAndWestern: [] },
  };
  const delivered = surface.projectDeliveredReasoning(prescribe);
  const candidate = delivered.formula.candidates[0];
  assert.doesNotMatch(JSON.stringify([candidate.name, candidate.formulaSource.source, candidate.formulaAnalysis]), /（《脾胃论》）/u);
  assert.match(candidate.name, /^润肠丸/u);
  assert.match(candidate.formulaSource.source, /《脾胃论》/u, "出处仍写那本书");
  assert.deepEqual(delivered.overview.recommendedFormulaNames, ["润肠丸（《脾胃论》）"]);
});
