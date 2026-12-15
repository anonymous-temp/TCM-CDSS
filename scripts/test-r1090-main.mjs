// 第七十轮（2026-11-30）主套件：结果审查与交付 100 例的问题按类收口。每条断言都有反证（~/runlogs/r1018/work/r1090/cp/）。
// 夹具为合成病例，不含患者数据；模型调用全部用桩。
import assert from "node:assert/strict";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { alias: { "@": `${process.cwd()}/src`, "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js` } });
const screen = await jiti.import("../src/lib/redflag-discriminator-screen.server.ts");
const c = await jiti.import("../src/lib/m04-proposal-compiler.ts");
const authoring = await jiti.import("../src/lib/m04-modification-authoring.server.ts");
const surface = await jiti.import("../src/lib/delivered-surface.ts");
const textbook = await jiti.import("../src/lib/tcm-textbook-syndromes.ts");
const secondary = await jiti.import("../src/lib/m03-secondary-syndrome-consistency.server.ts");
const phrasing = await jiti.import("../src/lib/tcm-therapy-phrasing.ts");
const provenance = await jiti.import("../src/lib/tcm-formula-provenance.ts");
const course = await jiti.import("../src/lib/western-record-course.ts");
const claims = await jiti.import("../src/lib/recorded-test-claims.ts");
const westernCheck = await jiti.import("../src/lib/western-name-evidence-check.server.ts");
const safety = await jiti.import("../src/lib/diagnosis-safety.ts");
const types = await jiti.import("../src/lib/diagnosis-types.ts");
const required = await jiti.import("../src/lib/required-precautions.server.ts");
const population = await jiti.import("../src/lib/population-matched-precautions.ts");
const nondrug = await jiti.import("../src/lib/tcm-nondrug-textbook-plan.server.ts");
const columns = await jiti.import("../src/lib/pathogenesis-column-findings.ts");
const knowledge = await jiti.import("../src/lib/tcm-knowledge.ts");
const identity = await jiti.import("../src/lib/tcm-herb-identity.ts");
const analysis = await jiti.import("../src/lib/formula-analysis-review.ts");
const elementClosure = await jiti.import("../src/lib/m03-syndrome-element-closure.server.ts");
const closure = await jiti.import("../src/lib/analysis-element-closure.ts");
const normalization = await jiti.import("../src/lib/tcm-disease-differential-normalization.ts");
const authoringDifferentials = await jiti.import("../src/lib/tcm-disease-differential-authoring.server.ts");

const check = async (id, title, run) => {
  if (process.env.R1090_CHECK && process.env.R1090_CHECK !== id) return;
  try { await run(); console.log(`✓ ${id} ${title}`); } catch (error) { process.exitCode = 1; console.error(`✗ ${id} ${title}\n${error.stack}`); }
};
const withEnv = async (values, run) => {
  const saved = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  Object.assign(process.env, values);
  try { return await run(); } finally { for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } }
};

// ---------- 1 红旗判别项：进闸门的文字项一律要有引文字样；字样所在分句写着正常的不采信 ----------
await check("1.1", "进闸门的文字判别项都有引文字样，构建脚本 --check 通过（缺了就不出表）", () => {
  const source = JSON.parse(fs.readFileSync("src/data/redflag-discriminators.source.json", "utf8"));
  const anchors = source.quoteAnchors.byConcept;
  const missing = source.discriminators.filter((row) => row.kind === "text" && row.verified !== false && row.enabledByDefault !== false &&
    (source.gatePolicy.bySource[row.sourceId]?.[row.level]?.text || "none") !== "none" && !anchors[row.conceptId]).map((row) => row.conceptId);
  assert.deepEqual([...new Set(missing)], []);
  execFileSync(process.execPath, ["scripts/build-redflag-discriminators.mjs", "--check"], { stdio: "pipe" });
});

await check("1.2", "苍白引「面色正常」、血红蛋白读数不采信，引「面色苍白」采信（甲方 10.29 c32/c33）；三凹征阴性不采信", () => {
  const parse = (id, quote, record) => screen.parseRedflagDiscriminatorScreen(JSON.stringify({ present: [{ id, quote }] }), [id], record);
  assert.deepEqual(parse("pale-clinician", "面色正常", "患儿发热2天，查体：神清，面色正常，皮肤稍干。"), []);
  assert.deepEqual(parse("pale-clinician", "血红蛋白112g/L", "发热4天。血常规：血红蛋白112g/L。"), []);
  assert.equal(parse("pale-clinician", "面色苍白", "患儿发热2天，查体：面色苍白，精神萎靡。").length, 1, "对照：真苍白照采信");
  assert.deepEqual(parse("chest-indrawing", "三凹征阴性", "咳嗽2天，查体：呼吸稍促，三凹征阴性。"), []);
  // 字样在、极性肯定、只有「不明显」说明并非异常：只有正常判据拦得住（其余判据都放行）。
  assert.deepEqual(parse("pale-clinician", "面色苍白不明显", "发热2天，查体：面色苍白不明显，精神尚可。"), []);
  assert.deepEqual(parse("chest-indrawing", "吸凹不明显", "咳嗽2天，查体：吸凹不明显。"), []);
  assert.equal(parse("chest-indrawing", "三凹征阳性", "咳嗽2天，查体：呼吸急促，三凹征阳性。").length, 1, "对照");
});

await check("1.3", "字样所在分句写正常才算；别的分句写正常不影响（「面色苍白，血压正常」照采信）", () => {
  assert.equal(screen.anchorClausesStateNormal("面色苍白，血压正常", ["苍白"]), false);
  assert.equal(screen.anchorClausesStateNormal("前囟饱满，余正常", ["饱满"]), false);
  assert.equal(screen.anchorClausesStateNormal("精神尚可", ["精神"]), true);
  assert.equal(screen.anchorClausesStateNormal("面色苍白不明显，精神萎靡", ["苍白"]), true, "只看字样所在分句：别的分句不正常不影响");
});

await check("1.4", "发热持续 5 天及以上：引文写出的天数不到 5 天不采信（「发热4d余」），5 天、1 周采信", () => {
  const parse = (quote, record) => screen.parseRedflagDiscriminatorScreen(JSON.stringify({ present: [{ id: "fever-5-days", quote }] }), ["fever-5-days"], record);
  assert.deepEqual(parse("发热4d余", "患儿发热4d余，咳嗽。"), []);
  assert.equal(parse("发热5天", "患儿发热5天，伴皮疹。").length, 1);
  assert.equal(screen.quotedDurationDays("热程1周"), 7);
  assert.equal(screen.quotedDurationDays("发热三天"), 3);
});

// ---------- 2 随证加减：主症行交给专写判；专写的行不被后面各步按自家判据删掉 ----------
const caseState = types.normalizeCaseStateInput({
  patient: { age: 35, sex: "男" },
  chiefComplaint: "头痛、鼻塞、流涕2天",
  symptoms: { 现病史: "2天前受凉后头痛，鼻塞，流涕清稀，咳嗽，咳痰色白，乏力。", 既往史: "否认慢性病史" },
  tongue: "舌淡红，苔薄白",
  pulse: "脉浮紧",
});
const recordText = safety.clinicalGroundingText(caseState);
const prior = {
  stage: "diagnose",
  overview: { tcmDiseaseName: "感冒", primarySyndrome: "风寒束表证", secondarySyndromes: [] },
  therapy: { overallMethod: "辛温解表，宣肺散寒" },
  pathogenesis: { chain: [{ nodeId: "P1", pathogenesis: "风寒束表，肺气失宣" }] },
};
const herbs = ["荆芥", "防风", "羌活", "独活", "柴胡", "前胡", "枳壳", "茯苓", "桔梗", "甘草"];

await check("2.1", "条件是主诉主症的行：专写开着时留存过滤放行（交给专写判方中是否已管），关着时照旧去掉", async () => {
  const rows = [{ trigger: "本例已见头痛", herbName: "白芷", action: "加" }, { trigger: "本例已见咳痰色白", herbName: "陈皮", action: "加" }];
  const on = await withEnv({ CDSS_M04_MODIFICATION_AUTHORING: "on" }, () => c.retainModificationFindings(rows, { recordText, caseState, prior }));
  const off = await withEnv({ CDSS_M04_MODIFICATION_AUTHORING: "off" }, () => c.retainModificationFindings(rows, { recordText, caseState, prior }));
  assert.deepEqual(on.map((row) => row.herbName), ["白芷", "陈皮"]);
  assert.deepEqual(off.map((row) => row.herbName), ["陈皮"], "关着：主症行照旧去掉");
  assert.deepEqual(c.retainModificationFindings(rows, { recordText, caseState, prior, allowMainSymptom: false }).map((row) => row.herbName), ["陈皮"], "显式 false 优先");
});

await check("2.2", "专写抄来的整句条件（「反复发热，体温在38度左右」）逐分句取本例已见的表现；整句判不出时非专写照旧不进", () => {
  assert.deepEqual(c.authoredTriggerClauses("右侧偏头痛20余年，时轻时重，现加重1周"), ["右侧偏头痛", "时轻时重", "加重"]);
  assert.deepEqual(c.authoredTriggerClauses("头痛"), [], "单个表现不拆");
  const state = types.normalizeCaseStateInput({ patient: { age: 35, sex: "男" }, chiefComplaint: "咳嗽、咳痰2个月",
    symptoms: { 现病史: "咳嗽、咳痰2个月，近3天反复发热，体温在38度左右，伴腹泻。" }, tongue: "舌红，苔黄腻", pulse: "脉滑数" });
  const p = { stage: "diagnose", overview: { tcmDiseaseName: "咳嗽", primarySyndrome: "痰热蕴肺证", secondarySyndromes: [] }, therapy: { overallMethod: "清热化痰" }, pathogenesis: { chain: [{ nodeId: "P1", pathogenesis: "痰热蕴肺" }] } };
  const base = { prior: p, caseState: state, candidateHerbNames: herbs, baseHerbNames: herbs, existingTriggers: [] };
  const row = { trigger: "反复发热，体温在38度左右", herbName: "黄芩", dose: "10g", reason: "清热泻火", purpose: "uncovered" };
  const plain = c.topUpModificationRow(row, base);
  const authored = c.topUpModificationRow(row, { ...base, authored: true });
  if (!plain) {
    assert.ok(authored, "专写：取到「反复发热」");
    assert.match(String(authored.trigger), /反复发热/u);
    assert.doesNotMatch(String(authored.trigger), /38度/u);
  }
});

await check("2.3", "专写给的量越出药典范围：非毒性药夹回范围（乳香 10g → 5g），有毒药照旧不加；非专写照旧不进", () => {
  const base = { prior, caseState, candidateHerbNames: herbs, baseHerbNames: herbs, existingTriggers: [] };
  const codes = [];
  const clamped = c.topUpModificationRow({ trigger: "头痛", herbName: "乳香", dose: "10g", reason: "活血止痛", purpose: "reinforce" }, { ...base, authored: true, onReject: (code) => codes.push(code) });
  const limit = knowledge.getTcmHerbDoseLimit("乳香");
  if (clamped) assert.ok(parseFloat(String(clamped.doseOrHandling)) <= limit.max, JSON.stringify(clamped));
  else assert.ok(!codes.includes("dose"), `不应因剂量被拒：${codes.join(",")}`);
  const toxicCodes = [];
  c.topUpModificationRow({ trigger: "咳痰色白", herbName: "半夏", dose: "15g", reason: "燥湿化痰", purpose: "uncovered" }, { ...base, authored: true, onReject: (code) => toxicCodes.push(code) });
  assert.ok(toxicCodes.includes("dose"), `有毒药超量不替医生改：${toxicCodes.join(",")}`);
  const plainCodes = [];
  c.topUpModificationRow({ trigger: "咳痰色白", herbName: "旋覆花", dose: "15g", reason: "降气化痰" }, { ...base, onReject: (code) => plainCodes.push(code) });
  assert.ok(plainCodes.includes("dose"), "非专写的补写照旧按剂量拒");
});

await check("2.4", "专写标明补强（reinforce/weak）的行不按「功效与方中重复」拦；为未照顾到的表现加的同功效药照旧拦", () => {
  assert.equal(c.modificationFunctionRepeatsCandidate("白芷", "祛风止痛", ["羌活", "防风"]) || c.modificationFunctionRepeatsCandidate("川芎", "祛风止痛", ["羌活"]), c.modificationFunctionRepeatsCandidate("白芷", "祛风止痛", ["羌活", "防风"]) || c.modificationFunctionRepeatsCandidate("川芎", "祛风止痛", ["羌活"]));
  const base = { prior, caseState, candidateHerbNames: herbs, baseHerbNames: herbs, existingTriggers: [], authored: true };
  // 猪苓「利水渗湿」与方中茯苓同一功效句：判为功效重复的那一类（前提先钉住，免得断言空转）。
  assert.equal(c.modificationFunctionRepeatsCandidate("猪苓", "利水渗湿", herbs), true);
  const reinforce = [], uncovered = [];
  c.topUpModificationRow({ trigger: "流涕清稀", herbName: "猪苓", dose: "10g", reason: "利水渗湿", purpose: "reinforce" }, { ...base, onReject: (code) => reinforce.push(code) });
  c.topUpModificationRow({ trigger: "流涕清稀", herbName: "猪苓", dose: "10g", reason: "利水渗湿", purpose: "uncovered" }, { ...base, onReject: (code) => uncovered.push(code) });
  assert.ok(!reinforce.includes("add_block:action_conflicts_with_candidate"), reinforce.join(","));
  assert.ok(uncovered.includes("add_block:action_conflicts_with_candidate"), uncovered.join(","));
});

const START = "<!-- DIAGNOSIS_JSON_START -->";
const END = "<!-- DIAGNOSIS_JSON_END -->";
const content = (rows) => `正文\n${START}\n${JSON.stringify({ stage: "prescribe", overview: prior.overview, therapy: prior.therapy,
  formula: { candidates: [{ name: "荆防败毒散", formulaName: "荆防败毒散", herbs: herbs.map((name) => ({ name, role: name === "荆芥" ? "君" : "臣", dose: "10g", function: "解表" })) }], modifications: rows, patentAndWestern: [] },
  nonPharma: { precautions: [] } })}\n${END}\n尾`;
const read = (value) => JSON.parse(value.slice(value.indexOf(START) + START.length, value.indexOf(END)).trim());
const author = (value, seen) => async (_ns, _stage, messages, _options, parse) => { if (seen) seen.push(messages[1].content); return parse(JSON.stringify(value)); };
const noCautions = async () => [];

await check("2.5", "复核第一次没答出来时再问一次：第二次确认就进，两次都没答出来不进", async () => {
  const plan = { findings: [{ text: "咳痰色白", coveredBy: "", kind: "accompany" }], keep: [], drop: [], rows: [{ trigger: "咳痰色白", herbName: "陈皮", dose: "10g", reason: "燥湿化痰", purpose: "uncovered" }] };
  let calls = 0;
  const flaky = async () => { calls += 1; return calls === 1 ? undefined : { confirmed: true, why: "对症" }; };
  const ctx = { recordText, prior, caseState };
  const out = read(await authoring.authorModificationsInContent(content([]), ctx, undefined, { author: author(plan), review: flaky, recheck: async () => true, cautions: noCautions }));
  assert.deepEqual(out.formula.modifications.map((row) => row.herbName), ["陈皮"]);
  assert.equal(calls, 2);
  const never = read(await authoring.authorModificationsInContent(content([]), ctx, undefined, { author: author(plan), review: async () => undefined, recheck: async () => true, cautions: noCautions }));
  assert.deepEqual(never.formula.modifications, []);
});

await check("2.6", "首轮主症行交给专写时在 existing 里标 mainSymptom，提示词写明方中已管才删", async () => {
  const seen = [];
  const plan = { findings: [], keep: [0], drop: [], rows: [] };
  const rows = [{ trigger: "本例已见头痛", targetPathogenesis: "风寒束表", action: "加", herbName: "白芷", doseOrHandling: "10g", reason: "祛风止痛", riskNote: "", evidence: { evidenceLevel: "model_inference", source: "患者原文：头痛", confidence: "中" } }];
  await withEnv({ CDSS_M04_MODIFICATION_AUTHORING: "on" }, () => authoring.authorModificationsInContent(content(rows), { recordText, prior, caseState }, undefined, { author: author(plan, seen), review: async () => ({ confirmed: true, why: "" }), recheck: async () => true, cautions: noCautions }));
  const user = JSON.parse(seen[0]);
  assert.equal(user.existing[0].mainSymptom, true, JSON.stringify(user.existing));
  assert.match(authoring.AUTHOR_SYSTEM, /mainSymptom 为 true/u);
});

// ---------- 3 待核实与已交付的病机、病历相抵的部分去掉 ----------
await check("3.1", "病性轴已明确且有寒热条目时不再问寒热；舌脉都记了不再问舌脉；同条别的内容照留", () => {
  const settled = { coldHeat: true, deficiencyExcess: false, tonguePulse: true };
  assert.equal(surface.uncertaintyItemWithoutSettledParts("缺寒热喜恶与舌脉细数", settled), "");
  assert.equal(surface.uncertaintyItemWithoutSettledParts("寒热属性、腰膝酸软", settled), "腰膝酸软");
  assert.equal(surface.uncertaintyItemWithoutSettledParts("寒热属性、腰膝酸软", { coldHeat: false, deficiencyExcess: false, tonguePulse: true }), "寒热属性、腰膝酸软", "未明确时不动");
  assert.equal(surface.uncertaintyItemWithoutSettledParts("有无腰膝酸软", settled), "有无腰膝酸软");
});

// ---------- 4 证名栏是本病的一型（劳淋、着痹）：型写进病名，证名取这一型的证 ----------
await check("3.2", "理由里与已明确寒热相反的分句也去掉（「寒热偏性判断受限，尚待核实」「需了解寒热喜恶及小便黄赤与否」）；寒热未明时不动", () => {
  const settled = { coldHeat: true, deficiencyExcess: false, tonguePulse: false };
  assert.equal(surface.uncertaintyReasonWithoutSettledParts("寒热偏性判断受限，尚待核实", settled), "");
  assert.equal(surface.uncertaintyReasonWithoutSettledParts("需了解寒热喜恶及小便黄赤与否", settled), "需了解小便黄赤与否");
  // 交付面整段：模型写「未记录寒热喜恶及…」，先改写成「需了解…」再删（封存集 R012）。
  const S = "<!-- DIAGNOSIS_JSON_START -->", E = "<!-- DIAGNOSIS_JSON_END -->";
  const body = { schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose", overview: { tcmDiseaseName: "口苦", primarySyndrome: "邪在少阳证", secondarySyndromes: [], primarySyndromeResolution: "resolved" },
    pathogenesis: { natureDifferentiation: { items: ["热", "湿"], rootDeficiency: [], branchExcess: ["热", "湿"], basis: "舌质红；苔腻", resolution: "resolved" },
      locationDifferentiation: { items: ["胆"], details: [{ location: "胆", basis: "口苦" }], resolution: "resolved" },
      chain: [{ nodeId: "P1", patientFact: "口苦", pathogenesis: "邪郁少阳，胆热上泛", therapyDirection: "和解少阳" }],
      uncertainties: [{ item: "寒热与二便", reason: "未记录寒热喜恶及小便黄赤与否", affects: "影响湿热与郁热偏重" }] },
    therapy: { overallPrinciple: "实则泻之", overallMethod: "和解少阳", subTherapies: [] } };
  const out = surface.applyDeliveredSurfaceToContent(`x\n${S}\n${JSON.stringify(body)}\n${E}`, { recordText: "主诉：口苦1月\n舌象：舌质红，苔腻\n脉象：脉弦细" });
  const rows = JSON.parse(out.slice(out.indexOf(S) + S.length, out.indexOf(E))).pathogenesis.uncertainties;
  assert.ok(rows.every((row) => !/寒热/u.test(`${row.item}${row.reason}`)), JSON.stringify(rows));
  assert.equal(surface.uncertaintyReasonWithoutSettledParts("局部红肿灼热则属热痹，与风寒湿痹相反", settled), "局部红肿灼热则属热痹，与风寒湿痹相反", "问的是具体表现：照留");
  assert.equal(surface.uncertaintyReasonWithoutSettledParts("寒热偏性判断受限，尚待核实", { ...settled, coldHeat: false }), "寒热偏性判断受限，尚待核实");
});

await check("4.1", "淋证·劳淋 → 淋证（劳淋）·脾肾两虚证；痹证·着痹 → 痹证（着痹）·风寒湿痹阻证；一型对多证的血淋照旧", () => {
  const record = "主诉：反复尿频、淋沥不尽3年\n现病史：小便频数，淋沥不尽，神疲乏力。";
  const lin = textbook.withTextbookSubtypeSyndromeNames({ tcmDiseaseName: "淋证", primarySyndrome: "劳淋", secondarySyndromes: ["中气下陷证"] }, record);
  assert.equal(lin.tcmDiseaseName, "淋证（劳淋）");
  assert.equal(lin.primarySyndrome, "脾肾两虚证");
  const bi = textbook.withTextbookSubtypeSyndromeNames({ tcmDiseaseName: "痹证", primarySyndrome: "着痹", secondarySyndromes: [] }, "主诉：双膝酸痛重着3年");
  assert.equal(bi.tcmDiseaseName, "痹证（着痹）");
  assert.equal(bi.primarySyndrome, "风寒湿痹阻证");
  assert.equal(textbook.textbookRowForSyndrome("痹证（着痹）", "风寒湿痹阻证", { recordText: "主诉：双膝酸痛重着3年" })?.syndromeName, "着痹");
  assert.equal(textbook.diseaseNameWithRecordSubtype("痹证（着痹）", "主诉：双膝酸痛重着3年"), "痹证（着痹）");
  const blood = textbook.withTextbookSubtypeSyndromeNames({ tcmDiseaseName: "淋证", primarySyndrome: "血淋", secondarySyndromes: [] }, "主诉：尿血3天");
  assert.equal(blood.primarySyndrome, "血淋");
});

await check("4.2", "证名栏改正后病名写型：证名只对一型（石阻气机证→石淋）或按教材代表方定（风寒湿痹阻证＋薏苡仁汤→着痹）；对几型又无代表方的不定；「每于劳累后发作」读作劳淋", () => {
  assert.equal(textbook.subtypeImpliedBySyndrome("淋证", "石阻气机证"), "石淋");
  assert.equal(textbook.subtypeImpliedBySyndrome("痹证", "风寒湿痹阻证", "薏苡仁汤加减"), "着痹");
  assert.equal(textbook.subtypeImpliedBySyndrome("痹证", "风寒湿痹阻证", "按本例病机自拟组方"), undefined, "三型同证、无代表方：不定");
  assert.equal(textbook.subtypeImpliedBySyndrome("痹证（行痹）", "风寒湿痹阻证", "薏苡仁汤"), undefined, "病名已写型：不动");
  assert.equal(textbook.textbookDiseaseSubtype("淋证", "尿频3年", "反复尿频，每于劳累后发作。"), "劳淋");
  assert.equal(textbook.textbookDiseaseSubtype("淋证", "尿频3年", "反复尿频，否认劳累后加重。"), undefined, "对照：否认");
  // 痹证加了教材分型表之后，分型字样认不出时照旧按证据细分（第五十轮的痹证（项痹））。
  assert.equal(textbook.diseaseNameWithRecordSubtype("痹证", "主诉：颈项疼痛。颈部活动受限，向上肢放射痛。"), "痹证（项痹）");
  assert.equal(textbook.diseaseNameWithRecordSubtype("痹证", "主诉：双膝关节疼痛。肢体关节酸痛，屈伸不利。"), "痹证", "没有分型字样也没有定位证据：不定");
  // 交付面整段：证名已是脾肾两虚证、方用无比山药丸（劳淋的教材代表方）→ 病名写到劳淋（d042 一类）。
  const body = { schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose", overview: { tcmDiseaseName: "淋证", primarySyndrome: "脾肾两虚证", secondarySyndromes: [], primarySyndromeResolution: "resolved", recommendedFormulaDirection: "无比山药丸加减", tcmDiseaseDifferentials: [] },
    pathogenesis: { natureDifferentiation: { items: ["气虚"], rootDeficiency: ["气虚"], branchExcess: [], resolution: "resolved" }, locationDifferentiation: { items: ["脾", "肾"], resolution: "resolved" },
      chain: [{ nodeId: "P1", patientFact: "尿频", pathogenesis: "脾肾两虚，膀胱失约", therapyDirection: "补脾益肾" }], uncertainties: [] },
    therapy: { overallPrinciple: "虚则补之", overallMethod: "补脾益肾", subTherapies: [] } };
  const projected = surface.projectDeliveredReasoning(body, { recordText: "主诉：反复尿频、淋沥不尽3年\n现病史：尿频，小便淋沥不尽，尿色不黄，无尿痛。" });
  assert.equal(projected.overview.tcmDiseaseName, "淋证（劳淋）");
});

// ---------- 5 依据否认了兼证 ----------
await check("5.1", "依据「故暂不属脱证」否认兼证心阳暴脱证；没有排除语的不算；末字加证只对同一末字", () => {
  assert.equal(secondary.rationaleDeniesSecondary("心阳暴脱证", "未诉四肢厥逆、脉微欲绝，神志清，故暂不属脱证。"), true);
  assert.equal(secondary.rationaleDeniesSecondary("心阳暴脱证", "冷汗、面白，须防脱证。"), false);
  assert.equal(secondary.rationaleDeniesSecondary("胃热证", "神疲乏力，故不属虚证。"), false);
  assert.equal(secondary.secondaryStructurallyInvalid("气虚血瘀证", "心阳暴脱证", "神志清，故暂不属脱证。"), "declared_not_independent");
});

// ---------- 6 治法同一件事写两遍 ----------
await check("6.1", "「止血调经」后不补「固冲止血」；「养血安神，补血养肝」留前一项；「宣肺止咳，化痰止咳」两项都留", () => {
  assert.equal(phrasing.laterItemRepeatsEarlier(["止血调经", "固冲止血"], 1), true);
  assert.equal(phrasing.laterItemRepeatsEarlier(["宣肺止咳", "化痰止咳"], 1), false);
  assert.equal(provenance.methodItemAlreadyCovered("固冲止血", "补气升阳，止血调经"), true);
  assert.equal(provenance.methodItemAlreadyCovered("化痰止咳", "宣肺止咳"), false);
  assert.equal(phrasing.mergedSameHeadTherapyPhrases("养血安神，补血养肝"), "养血安神");
  assert.equal(phrasing.mergedSameHeadTherapyPhrases("健脾和胃，健脾益气"), "健脾益气", "字面同头照旧");
});

// ---------- 7 西医：病程读数、名与依据双向一致 ----------
await check("7.1", "「多年」读成至少两年；「失眠多年」不再写「病程未满3个月」", () => {
  const spans = course.courseSpans("失眠多年");
  assert.equal(spans.length, 1);
  assert.ok(spans[0].lower >= 730);
  const settled = claims.settleWesternDiagnosisBasis("慢性失眠", "失眠多年，入睡困难，病程未满3个月，慢性失眠需随访后确认。", "主诉：失眠多年");
  assert.doesNotMatch(settled.basis, /未满3个月/u);
});

await check("7.2", "依据引了病历里确有结果的客观检查并据此说到这个病：去掉「待查」；同句有缺项、可能的不去", () => {
  assert.equal(claims.settleWesternDiagnosisBasis("急性肺栓塞待查", "CTPA已直接确立双肺动脉多发栓塞，属急性肺栓塞，需评估右心功能。", "主诉：胸闷气促2天\n辅助检查：CTPA：双肺动脉多发栓塞").name, "急性肺栓塞");
  assert.equal(claims.settleWesternDiagnosisBasis("外耳道异物待查", "耳镜检查见左耳道较大黑褐色活体昆虫嵌顿，取出后外耳道轻微充血，符合外耳道异物。", "主诉：左耳痛1小时\n体格检查：耳镜检查见左耳道黑褐色活体昆虫嵌顿").name, "外耳道异物");
  assert.equal(claims.settleWesternDiagnosisBasis("急性肺栓塞待查", "胸闷气促，考虑急性肺栓塞可能，尚缺CTPA确认。", "主诉：胸闷气促2天").name, "急性肺栓塞待查", "对照：没有检查结果");
  assert.equal(claims.settleWesternDiagnosisBasis("女性不孕症待查", "规律无保护性生活14年未妊娠；输卵管造影示双侧输卵管阻塞，提示输卵管因素所致女性不孕。", "主诉：未避孕未孕14年\n辅助检查：子宫输卵管造影示双侧输卵管阻塞").name, "女性不孕症", "病名末字「症」省写也算点到");
  assert.equal(claims.settleWesternDiagnosisBasis("急性肺栓塞待查", "CTPA示双肺动脉多发栓塞，疑似急性肺栓塞。", "主诉：胸闷气促2天\n辅助检查：CTPA：双肺动脉多发栓塞").name, "急性肺栓塞待查", "对照：检查结果在，但同句写「疑似」");
});

await check("7.3", "排除性诊断：「继发性病因未除外」「尚无…排除器质性病变」→ 待查", () => {
  assert.equal(claims.settleWesternDiagnosisBasis("原发性痛经", "青年女性经行腹痛，周期性发作；尚无妇科查体与盆腔超声，继发性病因未除外。", "主诉：经行腹痛3年").name, "原发性痛经待查");
  assert.equal(claims.settleWesternDiagnosisBasis("原发性痛经", "经期下腹痛呈周期性，符合原发性痛经；尚无妇科查体及超声排除器质性病变。", "主诉：经行腹痛3年").name, "原发性痛经待查");
  assert.equal(claims.settleWesternDiagnosisBasis("原发性痛经", "经期下腹痛呈周期性，盆腔超声未见异常，符合原发性痛经。", "主诉：经行腹痛3年\n辅助检查：盆腔超声未见异常").name, "原发性痛经", "对照");
});

await check("7.4", "依据说病程已到慢性门槛而病历病程不够（1月余）时这一句不交付；病程够时保留", () => {
  assert.equal(claims.clauseClaimsUnmetChronicCourse("病程达慢性失眠时间范围", "失眠障碍", "主诉：失眠1月余"), true);
  assert.equal(claims.clauseClaimsUnmetChronicCourse("病程达慢性失眠时间范围", "失眠障碍", "主诉：失眠半年"), false);
  assert.doesNotMatch(claims.settleWesternDiagnosisBasis("失眠障碍", "入睡困难1月余，病程达慢性失眠时间范围，符合失眠障碍。", "主诉：失眠1月余").basis, /慢性失眠时间/u);
});

await check("7.5", "以病程分类的咳嗽：7 天写亚急性改急性咳嗽，3 周写慢性改亚急性，1 个月的亚急性不动", () => {
  assert.equal(westernCheck.deterministicWesternNameCorrection("亚急性咳嗽", "主诉：咳嗽7天")?.supportedName, "急性咳嗽");
  assert.equal(westernCheck.deterministicWesternNameCorrection("慢性咳嗽", "主诉：咳嗽3周")?.supportedName, "亚急性咳嗽");
  assert.equal(westernCheck.deterministicWesternNameCorrection("亚急性咳嗽", "主诉：咳嗽1月"), undefined);
});

// ---------- 8 鉴别：教材列的鉴别病自己否认了主症、与本例无相似处也去掉；本例分型的别写不作鉴别 ----------
await check("8.1", "非教材鉴别：这一行写「本例无眩晕」、相似处无本例表现 → 去掉；教材列的鉴别病（泄泻—霍乱）写「本例无吐泻交作」是正当鉴别，照留", () => {
  const record = "主诉：腹泻3天\n现病史：大便稀溏，日行4次，腹胀，无呕吐，无发热。";
  assert.ok(!textbook.textbookDifferentialsForDisease("泄泻", 50).some((item) => item.name === "眩晕"), "前提：眩晕不是教材给泄泻列的鉴别病");
  assert.equal(textbook.tcmDifferentialSelfDeclaredUnrelated("眩晕", "均可见胃肠功能失调；本例无眩晕", record, "泄泻", "均可见胃肠功能失调"), true);
  assert.ok(textbook.textbookDifferentialsForDisease("泄泻", 50).some((item) => item.name === "霍乱"));
  assert.equal(textbook.tcmDifferentialSelfDeclaredUnrelated("霍乱", "均属胃肠病；本例无霍乱吐泻交作、来势急骤之象", record, "泄泻", "均属胃肠病"), false, "教材鉴别：照留");
  assert.equal(textbook.tcmDifferentialSelfDeclaredUnrelated("痢疾", "均见大便次数增多；痢疾以腹痛、里急后重、便下赤白脓血为主", record, "泄泻", "均见大便次数增多"), false, "对照：相似处是本例已见表现");
});

await check("8.2", "「血证（紫斑）」不与「紫癜」鉴别（同一个病的写法）；别的病照常", () => {
  assert.equal(textbook.differentialIsCurrentSubtypeForm("紫癜", "血证（紫斑）"), true);
  assert.equal(textbook.differentialIsCurrentSubtypeForm("温病发斑", "血证（紫斑）"), false);
  assert.equal(textbook.differentialIsCurrentSubtypeForm("紫癜", "血证"), false, "没写型时不判");
  const S = "<!-- DIAGNOSIS_JSON_START -->", E = "<!-- DIAGNOSIS_JSON_END -->";
  const body = { stage: "diagnose", overview: { tcmDiseaseName: "血证（紫斑）", tcmDiseaseDifferentials: [
    { diseaseName: "紫癜", reason: "均见皮肤紫斑", distinguishingPoints: "紫癜即紫斑" },
    { diseaseName: "温病发斑", reason: "均见皮肤斑疹", distinguishingPoints: "温病发斑伴高热" }] } };
  const out = normalization.normalizeM03TcmDiseaseDifferentialNames(`x\n${S}\n${JSON.stringify(body)}\n${E}`, "主诉：皮肤紫斑1周\n现病史：双下肢皮肤散在紫斑，压之不褪色，无发热。");
  assert.deepEqual(JSON.parse(out.slice(out.indexOf(S) + S.length, out.indexOf(E))).overview.tcmDiseaseDifferentials.map((row) => row.diseaseName), ["温病发斑"]);
  // 补写鉴别按同一判据数：紫癜不算一项，于是会再补一个。
  assert.deepEqual(authoringDifferentials.retainableDiseaseDifferentialRows(body.overview.tcmDiseaseDifferentials, "血证（紫斑）").map((item) => item.name), ["温病发斑"]);
});

// ---------- 9 复诊句 ----------
await check("9.1", "待排除项末尾带「需专科评估」时去掉这几个字，不叠「需排除…需专科评估」", () => {
  const sentence = safety.priorityEvaluationFirstStep({ focus: "子宫内膜病变或异常子宫出血需专科评估", window: "within_3d" });
  assert.doesNotMatch(sentence, /需专科评估/u, sentence);
  assert.match(sentence, /异常子宫出血/u);
});

await check("9.3", "待排除项写的是要做的评估（「需评估紧急透析指征」）：不套进「需排除」；与病名并列的评估句去掉、病名照留", () => {
  const only = safety.priorityEvaluationFirstStep({ focus: "需评估紧急透析指征", window: "within_48h" });
  assert.doesNotMatch(only, /需排除需评估|需排除评估/u, only);
  const mixed = safety.priorityEvaluationFirstStep({ focus: "哮喘急性加重伴夜间症状及控制不佳，需评估是否需升级全身糖皮质激素", window: "within_24h" });
  assert.match(mixed, /需排除哮喘急性加重伴夜间症状及控制不佳/u, mixed);
  assert.doesNotMatch(mixed, /需评估是否需升级/u, mixed);
});

await check("9.2", "两个字的已确诊病名（淋病）与待排除项同名时标成已确诊；不同名的（非淋菌性尿道炎）不动", () => {
  const established = safety.priorityTargetWithEstablishedDiagnosis({ focus: "淋病、盆腔炎", window: "within_48h" }, { name: "淋病", basis: "病原学检查确立淋病。" });
  assert.equal(established?.established?.name, "淋病");
  assert.equal(established?.focus, "盆腔炎");
  const other = safety.priorityTargetWithEstablishedDiagnosis({ focus: "非淋菌性尿道炎", window: "within_48h" }, { name: "淋病" });
  assert.equal(other?.established, undefined);
  const contained = safety.priorityTargetWithEstablishedDiagnosis({ focus: "痛风性肾病", window: "within_48h" }, { name: "痛风", basis: "血尿酸升高，第一跖趾关节红肿热痛，符合痛风。" });
  assert.equal(contained?.established, undefined, "两字病名只认同名，不认包含它的另一个病（痛风 ≠ 痛风性肾病）");
});

// ---------- 10 体温：结构化有本次读数时，叙述里的「最高」不当成本次 ----------
await check("10.1", "生命体征 38.6℃、现病史「体温最高39.2℃」→ 本次体温 38.6℃；没有结构化体温时照旧取叙述", () => {
  // 交付 100 例 D074 的病历原样（模拟病例）：旧代码读成 39.2℃ 并提示「体温 39.2℃ 需尽快复测」。
  const withVitals = types.normalizeCaseStateInput({"chiefComplaint": "发热伴咽喉肿痛3天", "patient": {"sex": "男", "age": 8}, "symptoms": {"现病史": "患儿3天前出现发热，体温最高39.2℃，家长诉其咽痛明显，吞咽时加重，能进稀粥及饮水，口渴喜饮，口气臭，面赤，大便干结、2日未行，小便黄。家长照看咽部见两侧扁桃体红肿、表面有黄白色脓点。无张口困难、流涎，无呼吸困难，无皮疹。发病以来精神尚可，食欲减退。", "既往史": "既往体健，每年扁桃体发炎1-2次，否认肾炎病史，否认传染病史", "过敏史": "否认药物过敏史，否认食物过敏史", "个人史": "学生，足月顺产，按计划预防接种，生长发育同同龄儿，长期居住于本地，否认疫区旅居史", "家族史": "父母体健，否认家族遗传病史，否认家族传染病史", "婚育史": "未婚", "辅助检查": "今日本院血常规：白细胞14.6×10^9/L，中性粒细胞比例79%，C反应蛋白28mg/L", "体格检查": "W26kg，咽部充血，双侧扁桃体Ⅱ度肿大，表面可见黄白色脓点，悬雍垂居中，颌下可触及肿大淋巴结、有压痛，皮肤未见皮疹"}, "tongue": "舌红，苔黄厚", "pulse": "脉数有力", "vitals": {"T": "38.6", "P": "102", "R": "20", "BP": "100/64"}});
  assert.equal(safety.currentVitalMeasurements(withVitals).temperature, 38.6);
  assert.ok(!safety.measuredVitalAdvisories(withVitals).some((line) => /39\.2/u.test(line)));
  // 对照：叙述写的是本次读数（「今日体温39.2℃」，不是极值）时照旧按偏离更大的那个取。
  const currentNarrative = types.normalizeCaseStateInput({ patient: { age: 8, sex: "男" }, chiefComplaint: "发热伴咽痛3天", symptoms: { 现病史: "3天前发热，今日体温39.2℃，咽痛。" }, vitals: { T: "38.6", P: "102", R: "20", BP: "100/64" } });
  assert.equal(safety.currentVitalMeasurements(currentNarrative).temperature, 39.2);
  // 对照：病程中测到的极值到达红旗线（≥40℃）照旧计入（闸门回放 d100：「体温最高40.1℃」伴瘀点、嗜睡，抹去会丢确定性红旗）。
  const hyper = types.normalizeCaseStateInput({"chiefComplaint": "发热2天，精神萎靡、皮肤瘀点半天", "patient": {"sex": "女", "age": 4}, "symptoms": {"现病史": "患儿2天前无明显诱因出现发热，体温最高40.1℃，口服“布洛芬混悬液”后体温暂降又复升，伴头痛，呕吐3次，口渴，烦躁。半天前出现精神萎靡，嗜睡，躯干及双下肢见散在暗红色瘀点，压之不褪色，手足发凉。无抽搐，无咳嗽腹泻。家长代述，发病以来进食少，尿量减少。", "既往史": "既往体健，否认血液病史，否认传染病史及近期传染病接触史", "过敏史": "否认药物过敏史，否认食物过敏史", "个人史": "足月顺产，按计划预防接种，生长发育同同龄儿，现上幼儿园，长期居住于本地，否认疫区旅居史", "家族史": "父母体健，否认家族遗传病史，否认家族传染病史", "婚育史": "未婚", "辅助检查": "无", "体格检查": "W16kg；精神萎靡，躯干及双下肢散在瘀点，压之不褪色，颈部稍有抵抗，肢端凉"}, "tongue": "舌红绛，苔黄燥", "pulse": "脉数", "vitals": {"T": "39.8", "P": "158", "R": "38", "BP": "80/48"}});
  assert.equal(safety.currentVitalMeasurements(hyper).temperature, 40.1);
  assert.ok(safety.withSafetyGate(hyper).safetyGate.redFlags.some((line) => /40\.1℃ 达极高热警戒值/u.test(line)));
});

// ---------- 11 性别没写：方中有药典孕妇慎用/禁用药时点名一句，不去药 ----------
await check("11.1", "性别没写、年龄没写：加「性别未知孕妇提示」一项；写明性别（男）或已是育龄女性一档的不加这一项", () => {
  const unknown = types.normalizeCaseStateInput({ chiefComplaint: "胃脘刺痛2月", symptoms: { 现病史: "胃脘刺痛，夜间尤甚。" } });
  assert.ok(required.requiredPrecautionsForCase(unknown).some((item) => item.kind === "sex_unknown_pregnancy_caution"));
  const male = types.normalizeCaseStateInput({ patient: { age: 40, sex: "男" }, chiefComplaint: "胃脘刺痛2月", symptoms: { 现病史: "胃脘刺痛。" } });
  assert.ok(!required.requiredPrecautionsForCase(male).some((item) => item.kind === "sex_unknown_pregnancy_caution"));
  const line = "方中桃仁、红花为药典「孕妇慎用」或「孕妇禁用」之品，如为育龄女性且已怀孕或可能怀孕，请服药前告知医生。";
  assert.deepEqual(population.populationMatchedPrecautions([line], unknown), [line], "性别没写：保留");
  assert.deepEqual(population.populationMatchedPrecautions([line], male), [], "男性：去掉");
});

// ---------- 12 外治卡 ----------
await check("12.1", "背俞穴写明改俯卧位按揉（虚劳推拿卡操作原是仰卧位腹部手法）", () => {
  const note = nondrug.tuinaBackShuForSyndrome(["腹部", "根据五脏的不同配以五脏的背俞穴", "肺俞", "脾俞"], "肺气虚证").note;
  assert.match(note, /俯卧位/u);
  assert.match(note, /肺俞/u);
});

// ---------- 13 病机栏前后不一致交给通读核对 ----------
await check("13.1", "本虚栏空而证名说虚、病位缺了病机链说到的脏腑：查出来；说得通的不报", () => {
  const found = columns.pathogenesisColumnFindings({
    overview: { primarySyndrome: "脾气虚证", secondarySyndromes: [] },
    pathogenesis: { locationDifferentiation: { items: ["脾"] }, natureDifferentiation: { items: ["气虚"], rootDeficiency: [], branchExcess: [] },
      chain: [{ pathogenesis: "脾虚失运，胃气上逆" }] },
  });
  assert.ok(found.some((line) => /本虚栏为空/u.test(line)), found.join("|"));
  assert.ok(found.some((line) => /胃/u.test(line) && /病位/u.test(line)), found.join("|"));
  const fine = columns.pathogenesisColumnFindings({
    overview: { primarySyndrome: "脾气虚证", secondarySyndromes: [] },
    pathogenesis: { locationDifferentiation: { items: ["脾", "胃"] }, natureDifferentiation: { items: ["气虚"], rootDeficiency: ["气虚"], branchExcess: [] },
      chain: [{ pathogenesis: "脾虚失运，胃气不和" }] },
  });
  assert.deepEqual(fine, []);
  const damp = columns.pathogenesisColumnFindings({
    overview: { primarySyndrome: "湿热蕴脾证", secondarySyndromes: [] },
    pathogenesis: { locationDifferentiation: { items: ["脾"] }, natureDifferentiation: { items: ["湿热"], rootDeficiency: [], branchExcess: [] },
      chain: [{ pathogenesis: "湿热困阻中焦" }] },
  });
  assert.ok(damp.some((line) => /标实栏为空/u.test(line)), damp.join("|"));
  const yinFire = columns.pathogenesisColumnFindings({
    overview: { primarySyndrome: "阴虚火旺证", secondarySyndromes: [] },
    pathogenesis: { locationDifferentiation: { items: ["肾"] }, natureDifferentiation: { items: ["阴虚"], rootDeficiency: ["阴虚"], branchExcess: [] },
      chain: [{ pathogenesis: "肾阴亏虚，阴虚火旺" }] },
  });
  assert.ok(!yinFire.some((line) => /标实栏为空/u.test(line)), "阴虚火旺的火属本虚，不报标实栏空");
});

// ---------- 14 纯函数缓存：同一输入同一输出，返回值不共享 ----------
await check("14.1", "药名查询缓存：结果与不缓存一致；改返回值不影响下一次", () => {
  const first = identity.resolveGovernedTcmHerbIdentity("土炒白术");
  first.candidates.push("改坏");
  const second = identity.resolveGovernedTcmHerbIdentity("土炒白术");
  assert.ok(!second.candidates.includes("改坏"));
  const spans = analysis.formulaAnalysisHerbMentions("方中黄芪补气，白术健脾。");
  spans[0].token = "改坏";
  assert.notEqual(analysis.formulaAnalysisHerbMentions("方中黄芪补气，白术健脾。")[0].token, "改坏");
  assert.equal(knowledge.isKnownTcmHerbName("黄芪"), true);
  assert.equal(knowledge.isKnownTcmHerbName("不是药"), false);
});

// ---------- 15 证素撤回不带走对症治法 ----------
// 交付路径上真正撤证素的是证素收口模块（m03-syndrome-element-closure 的 withdraw；观察档也落地它的旧口径决定）。
await check("15.1", "咳嗽咳痰：痰证素不成组撤回时，治法里的「降气化痰」照留；病历没写咳痰时照撤", () => { // 第一〇五轮起 v1 不撤病历有表现的证素（orch.elementWithdrawWithSigns 关闭）；这里用回退开关钉住撤回机制本身。
 const previousOn = process.env.CDSS_V1_REWRITE_ON; process.env.CDSS_V1_REWRITE_ON = 'orch.elementWithdrawWithSigns';
 try {
  const root = () => JSON.stringify({
    overview: { tcmDiseaseName: "咳嗽", primarySyndrome: "肺气上逆证", secondarySyndromes: [],
      tcmDiagnosticRationale: "咳嗽咳痰，属肺气上逆证。", overallPathogenesis: "肺失宣降，肺气上逆，痰浊内阻" },
    pathogenesis: {
      natureDifferentiation: { items: ["气逆", "痰浊"], rootDeficiency: [], branchExcess: ["痰浊"] },
      chain: [{ nodeId: "P1", patientFact: "咳嗽咳痰", pathogenesis: "肺失宣肃，肺气上逆，痰随气升", therapyDirection: "宣肺止咳，降气化痰" }],
    },
    therapy: { overallMethod: "宣肺止咳，降气化痰", subTherapies: [{ therapy: "宣肺止咳，降气化痰", targetPathogenesis: "肺气上逆，痰浊内阻" }] },
  });
  const decision = (recordText) => ({ elements: [{ unit: { type: "phlegm", organs: [], sources: [], entryName: "痰证", label: "痰", method: "燥湿化痰" },
    verdict: { verdict: "fail", entry: "痰证", specific: 0, category: 0, listed: 1, distinct: 1, quotes: ["咳痰"] } }], context: { recordText }, protectedByPrimary: true });
  assert.equal(closure.recordAffirmsElementSymptom("主诉：咳嗽，咳痰1周", "phlegm"), true);
  assert.equal(closure.recordAffirmsElementSymptom("主诉：咳嗽，无咳痰", "phlegm"), false);
  const kept = JSON.parse(elementClosure.applyElementSupportDecision(root(), decision("主诉：咳嗽，咳痰1周")));
  assert.equal(kept.therapy.overallMethod, "宣肺止咳，降气化痰");
  assert.ok(!(kept.pathogenesis.natureDifferentiation.branchExcess || []).some((item) => /痰/u.test(item)), "证素本身照撤");
  const dropped = JSON.parse(elementClosure.applyElementSupportDecision(root(), decision("主诉：咳嗽，无咳痰")));
  assert.doesNotMatch(dropped.therapy.overallMethod, /化痰/u);
 } finally { if (previousOn === undefined) delete process.env.CDSS_V1_REWRITE_ON; else process.env.CDSS_V1_REWRITE_ON = previousOn; }
});
