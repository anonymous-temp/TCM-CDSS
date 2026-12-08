// 第七十八轮：17073113（r1100）上正式机前的审查发现，逐条配断言。每条都有反证（见 ~/runlogs/r1018/work/r1100/cp）。
import assert from "node:assert/strict";
import { ts } from "./lineage-entries/normalize.mjs";

const identity = ts("@/lib/tcm-herb-identity.ts");
const pregnancy = ts("@/lib/conception-herb-policy.server.ts");
const barred = ts("@/lib/formula-base-herbs-barred.server.ts");
const review = ts("@/lib/formula-analysis-review.ts");

let count = 0;
let failed = 0;
async function check(name, fn) {
  count += 1;
  try {
    await fn();
    console.log(`ok ${count} - ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`not ok ${count} - ${name}\n${error?.stack || error}`);
  }
}

const priorLocking = (names) => ({
  stage: "diagnose",
  overview: { tcmDiseaseName: "痹证（痛痹）", primarySyndrome: "风寒湿痹阻证", secondarySyndromes: [], recommendedFormulaDirection: "乌头汤加减", recommendedFormulaNames: names, formulaSelectionMode: names.length ? "single" : "none" },
  therapy: { overallMethod: "温经散寒，祛风除湿" },
  pathogenesis: { locationDifferentiation: { items: [] }, natureDifferentiation: { items: [] }, chain: [] },
});

// ───── 1 锁定方基准写炮制品、教材写原药名：同一味只按基准写法判 ─────
await check("1.1 baselinePreparedFormOf：基准里有这一原药名的药典炮制品才算承接；基准写的就是原名、或基准里没有它，都不算", () => {
  assert.equal(identity.baselinePreparedFormOf("川乌", ["麻黄", "白芍", "黄芪", "制川乌", "炙甘草"]), "制川乌");
  assert.equal(identity.baselinePreparedFormOf("川乌", ["麻黄", "川乌"]), undefined);
  assert.equal(identity.baselinePreparedFormOf("川乌", ["麻黄", "附子", "制草乌"]), undefined);
  assert.equal(identity.baselinePreparedFormOf("", ["制川乌"]), undefined);
});
await check("1.2 妊娠状态未记录档：锁了乌头汤（基准写制川乌，药典孕妇慎用）时不再按教材常用药的「川乌」（孕妇禁用）叫模型去掉；没锁时教材原名照旧算", () => {
  assert.deepEqual(pregnancy.formulaBaseHerbsBarredInPregnancy(priorLocking(["乌头汤"])), []);
  assert.deepEqual(pregnancy.formulaBaseHerbsBarredInPregnancy(priorLocking([])), [{ herb: "川乌", formula: "乌头汤" }]);
});
await check("1.3 对照：真是药典孕妇禁用的基准药（香棱丸的三棱、莪术）照旧列出；本例确有妊娠时制川乌按人群高风险列出（写法是基准的制川乌，不是川乌）", () => {
  const xiangleng = { stage: "diagnose", overview: { tcmDiseaseName: "癥瘕", primarySyndrome: "气滞血瘀证", secondarySyndromes: [], recommendedFormulaDirection: "香棱丸加减", recommendedFormulaNames: [], formulaSelectionMode: "none" }, therapy: { overallMethod: "行气活血，化瘀消癥" }, pathogenesis: { locationDifferentiation: { items: [] }, natureDifferentiation: { items: [] }, chain: [] } };
  const herbs = pregnancy.formulaBaseHerbsBarredInPregnancy(xiangleng).map((item) => item.herb);
  assert.ok(herbs.includes("三棱") && herbs.includes("莪术"), `香棱丸应列出三棱、莪术：${herbs.join("、")}`);
  const pregnant = barred.formulaBaseHerbsBarredForCase(priorLocking(["乌头汤"]), "患者性别：女\n患者年龄：30岁\n主诉：关节冷痛3月\n现妊娠22周");
  assert.deepEqual(pregnant.map((item) => item.herb), ["制川乌"]);
  const unknown = barred.formulaBaseHerbsBarredForCase(priorLocking(["乌头汤"]), "患者性别：女\n患者年龄：43岁\n主诉：关节冷痛3月");
  assert.deepEqual(unknown, []);
});

// ───── 2 自拟方的方义开头：模型照实写的「本方参照X化裁」不改写 ─────
await check("2.1 自拟方、开头「本方参照乌头汤化裁，因…去川乌，以麻黄、羌活易其…之任」：不改写成「本方为自拟方，参照…」（否则交付面删掉参照方后「易其」无所指）", () => {
  const text = "本方参照乌头汤化裁，因药典孕妇禁用川乌，去川乌，以麻黄、羌活易其温经散寒通痹之任。麻黄辛温发汗为君。";
  for (const name of ["自拟方", "本例辨证组方"]) {
    const out = review.withOpeningMatchingFormulaName(text, name);
    assert.equal(out.text, text, name);
    assert.equal(out.changed, false);
  }
  for (const verb of ["仿", "宗", "遵", "据", "按", "依"]) {
    const variant = `本方${verb}乌头汤化裁，麻黄为君。`;
    assert.equal(review.withOpeningMatchingFormulaName(variant, "自拟方").text, variant, verb);
  }
});
await check("2.2 对照：自拟方而开头自称以成方为基础（「本方以乌头汤为基础加减」）照旧改成「本方为自拟方，参照乌头汤化裁」；成方名下的开头改写不受影响", () => {
  assert.equal(review.withOpeningMatchingFormulaName("本方以乌头汤为基础加减，麻黄为君。", "自拟方").text, "本方为自拟方，参照乌头汤化裁，麻黄为君。");
  assert.equal(review.withOpeningMatchingFormulaName("本方参照温经汤加减，另加小茴香。肉桂为君。", "温经汤加减").text, "本方以温经汤为基础加减，另加小茴香。肉桂为君。");
});

// ───── 3 模型 JSON 清洗与归一（审查包 P2）─────
const sanitize = ts("@/lib/model-json-sanitize.ts");
const responseFormat = ts("@/lib/model-response-format.ts");
const fs = await import("node:fs");
const validProposal = () => ({
  candidate: {
    name: "桂枝汤",
    herbs: [
      { name: "桂枝", dose: "9g", role: "君", targetRef: "P1", function: "解肌发表" },
      { name: "白芍", dose: "9g", role: "臣", targetRef: "P1", function: "敛阴和营" },
    ],
    formulaAnalysis: "本方以桂枝汤为基础。",
    decoction: { doseCount: "3剂", dosesPerDay: 1, administrationTimesPerDay: 2, method: "水煎两次，分2次温服" },
  },
  patentAndWestern: [],
  modifications: [],
  nonPharma: { diet: "饮食宜温热。", lifestyle: "避风寒。", emotion: "保持心情舒畅。", tcmTreatments: [], precautions: ["服药期间忌食“生冷”,“油腻”之品。", "服后避风，微汗即止。"] },
});

await check("3.1 直引号开头的字符串里，弯引号后跟逗号是正文不是字符串结束：另有一处语法错（尾逗号）时注意事项不被拆成两条", () => {
  const text = JSON.stringify(validProposal()).replace(/\]\}\}?$/u, (tail) => `,${tail}`);
  assert.notEqual(text, JSON.stringify(validProposal()), "前提：造出了尾逗号");
  assert.throws(() => JSON.parse(text));
  const out = sanitize.sanitizeAndParseModelJson(text);
  assert.equal(out.ok, true);
  assert.deepEqual(out.value.nonPharma.precautions, ["服药期间忌食“生冷”,“油腻”之品。", "服后避风，微汗即止。"]);
  // 对照：整份用弯引号作分隔符的照旧能纠偏。
  assert.deepEqual(sanitize.sanitizeAndParseModelJson("{“a”: [“x”, “y”,],}").value, { a: ["x", "y"] });
});
await check("3.1b 对照：M03/M04 定稿修复沿用旧口径——直引号开头、弯引号收尾（「…养血安神”}」）照旧能修；新接入的两处才要求成对", () => {
  const legacy = sanitize.normalizeJsonDelimiterQuotes('{"detail":"健脾益气，养血安神”}');
  assert.deepEqual(JSON.parse(legacy), { detail: "健脾益气，养血安神" });
  assert.throws(() => JSON.parse(sanitize.normalizeJsonDelimiterQuotes('{"detail":"健脾益气，养血安神”}', { pairedOnly: true })));
  const clinicalRepair = fs.readFileSync("src/lib/structured-clinical-repair.ts", "utf8");
  assert.match(clinicalRepair, /normalizeJsonDelimiterQuotes\(current, \{ pairedOnly: true \}\)/u);
  const structuredRepair = fs.readFileSync("src/lib/diagnosis-structured-repair.ts", "utf8");
  assert.doesNotMatch(structuredRepair, /pairedOnly/u);
});
await check("3.2 截断的 M04 提案（写到 emotion 就断）不补默认空数组：照旧报违规走兜底重生成；写完整而省略数组的仍按默认补齐", () => {
  const full = validProposal();
  delete full.nonPharma.tcmTreatments;
  delete full.nonPharma.precautions;
  const complete = JSON.stringify(full);
  const filled = responseFormat.checkNonStrictStructuredContent("m04_proposal", complete);
  assert.deepEqual(filled.violations, []);
  assert.deepEqual(JSON.parse(filled.content).nonPharma.precautions, []);
  const truncated = complete.replace(/\}\}$/u, "");
  assert.throws(() => JSON.parse(truncated));
  const checked = responseFormat.checkNonStrictStructuredContent("m04_proposal", truncated);
  assert.ok(checked.violations.length > 0, "截断后不得零违规放行");
  assert.ok(!checked.repairs.some((item) => item.startsWith("filled_default_array")), checked.repairs.join(";"));
});
await check("3.3 一条注意事项不合规（写成对象）不再被静默删掉，照旧报违规；一条加减不合规仍只删那一条", () => {
  const badPrecaution = validProposal();
  badPrecaution.nonPharma.precautions = ["服后避风。", { text: "如已怀孕请先告知医生" }];
  const checked = responseFormat.checkNonStrictStructuredContent("m04_proposal", JSON.stringify(badPrecaution));
  assert.ok(checked.violations.length > 0, "注意事项违规应照报");
  const badModification = validProposal();
  badModification.modifications = [
    { trigger: "咳嗽", targetRef: "节点1", symptomPathogenesis: "肺气上逆", actionType: "add", herbName: "苦杏仁", dose: "9g", reason: "降气止咳" },
    { trigger: "口渴", targetRef: "P1", symptomPathogenesis: "津液不足", actionType: "add", herbName: "麦冬", dose: "9g", reason: "养阴生津" },
  ];
  const dropped = responseFormat.checkNonStrictStructuredContent("m04_proposal", JSON.stringify(badModification));
  assert.deepEqual(dropped.violations, []);
  assert.deepEqual(JSON.parse(dropped.content).modifications.map((row) => row.herbName), ["麦冬"]);
});
await check("3.4 小任务出口缺省不补截断：补括号后的「只许删」清单会被当成模型删掉了后面几条", () => {
  const truncatedList = '{"uncertainties":[{"item":"寒热"},{"item":"舌脉"}';
  assert.equal(sanitize.sanitizeAndParseModelJson(truncatedList).ok, false);
  assert.equal(sanitize.sanitizeAndParseModelJson(truncatedList, { allowTrimExtraClosers: true }).ok, false);
  // 多写的尾括号、围栏、尾逗号这类不丢内容的修补照旧做。
  assert.deepEqual(sanitize.sanitizeAndParseModelJson('```json\n{"confirmed":true,}\n```').value, { confirmed: true });
  assert.deepEqual(sanitize.sanitizeAndParseModelJson('{"confirmed":false}}', { allowTrimExtraClosers: true }).value, { confirmed: false });
  // 主生成出口之外没有调用点显式放开截断补全（接线守卫）。
  const allowed = new Set(["src/lib/model-response-format.ts"]);
  for (const file of fs.readdirSync("src/lib").filter((name) => name.endsWith(".ts"))) {
    const source = fs.readFileSync(`src/lib/${file}`, "utf8");
    if (source.includes("allowCompleteTruncated: true")) assert.ok(allowed.has(`src/lib/${file}`), `${file} 不应放开截断补全`);
  }
});
await check("3.5 修复重试不再整段绕过模型调用记忆（接线守卫；行为见 test:r1100-prod-fixes P1.3）", () => {
  const api = fs.readFileSync("src/lib/diagnosis-api.ts", "utf8");
  assert.ok(!api.includes("runBypassingModelCallMemo"));
  assert.match(api, /nextArgs\[10\] = Math\.max\(Number\(nextArgs\[10\] \?\? 0\), 0\.3\);\s*\}\s*return retryCompletePrimaryResponse\(\.\.\.nextArgs\);/u);
});

// ───── 4 交付面文字清理（审查包 P3）─────
const delivered = ts("@/lib/delivered-surface.ts");
const claimCheck = ts("@/lib/m03-patient-claim-check.server.ts");
const followup = ts("@/lib/m05-followup-authoring.server.ts");

await check("4.1 西医依据里起病缓急与病历病程对得上的不删：病历写着 3 天，「受凉后急性起病3天」「急性起病的咳嗽」原样保留；依据条目不整条消失", () => {
  const record = "主诉：咳嗽伴咽痛3天\n现病史：患者3天前受凉后出现咳嗽、咽痛。";
  const western = (text) => delivered.withoutUnrecordedCourseAndLocation(text, record, undefined, { onsetByCourse: true });
  for (const text of ["受凉后急性起病3天，咽痛明显。", "急性起病的咳嗽、咽痛，符合上呼吸道感染。", "患者3天前出现咳嗽、咽痛。"]) assert.equal(western(text), text, text);
  // 经交付面走一遍：西医主依据与候选的 keyEvidence 都用这条口径。
  const reasoning = {
    schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose",
    overview: { tcmDiseaseName: "感冒", primarySyndrome: "风寒束表证", secondarySyndromes: [], tcmDiseaseRationale: "咳嗽、咽痛3天，属感冒。", tcmDiagnosticRationale: "恶寒无汗，属风寒束表。" },
    westernDiagnosis: { primary: { name: "急性上呼吸道感染", clinicalRationale: "受凉后急性起病3天，咳嗽、咽痛，符合急性上呼吸道感染。", supportingFacts: [] },
      candidates: [{ name: "急性上呼吸道感染", keyEvidence: ["受凉后急性起病3天", "咳嗽、咽痛"], againstEvidence: [] }], differentials: [] },
    pathogenesis: { chain: [], uncertainties: [] }, therapy: { overallMethod: "辛温解表" },
  };
  const out = delivered.projectDeliveredReasoning(reasoning, { recordText: record, chiefComplaint: "咳嗽伴咽痛3天" });
  assert.match(out.westernDiagnosis.primary.clinicalRationale, /急性起病3天/u);
  assert.deepEqual(out.westernDiagnosis.candidates[0].keyEvidence, ["受凉后急性起病3天", "咳嗽、咽痛"]);
});
await check("4.1b 中医依据照第四十九轮口径：起病缓急须有病历原文，数字病程本身不推出急缓；「N天前突然起病」天数对得上的照 r1100 之前不动", () => {
  const record = "主诉：腹痛3天\n现病史：腹痛3天，伴恶心。";
  const tcm = (text) => delivered.withoutUnrecordedCourseAndLocation(text, record);
  assert.equal(tcm("起病急，病程短，腹痛。"), "病程短，腹痛。");
  assert.equal(tcm("受凉后急性起病，腹痛。"), "腹痛。");
  // r1100 新加的「N天前…」一支：天数与病历对得上时整句不动（之前会删成「患者，腹痛。」）；对不上或病程是占位时照删。
  assert.equal(tcm("患者3天前突然起病，腹痛。"), "患者3天前突然起病，腹痛。");
  assert.equal(tcm("患者3天前出现腹痛、呕吐。"), "患者3天前出现腹痛、呕吐。");
  assert.doesNotMatch(tcm("患者半年前突然起病，腹痛。"), /半年前/u);
  assert.equal(delivered.withoutUnrecordedCourseAndLocation("患者3天前突发腹痛、呕吐，支持本诊断。", "主诉：腹痛、呕吐XXX天"), "患者腹痛、呕吐，支持本诊断。");
});
await check("4.2 对照：病程未记录（占位）或与病程对不上的缓急照删，删后分句开头不留「的」", () => {
  const western = (text, record) => delivered.withoutUnrecordedCourseAndLocation(text, record, undefined, { onsetByCourse: true });
  assert.equal(western("急性起病的腹痛、腹泻，考虑急性胃肠炎。", "主诉：腹痛、腹泻XXX天"), "腹痛、腹泻，考虑急性胃肠炎。");
  assert.equal(western("急性起病的咳嗽，痰少。", "主诉：咳嗽半年"), "咳嗽，痰少。");
  assert.equal(western("缓慢起病的腹痛，考虑功能性。", "主诉：腹痛3天"), "腹痛，考虑功能性。");
  // 「的确」不是残留的「的」。
  assert.match(western("急性起病，的确伴有发热。", "主诉：发热XXX天"), /的确伴有发热/u);
});
await check("4.3 「周期」不是周数：「病程仅4个周期」不被切成「期」", () => {
  const text = "病程仅4个周期，无进行性加重记录";
  assert.equal(delivered.withoutUnrecordedCourseAndLocation(text, "主诉：经前腹痛4个月经周期"), text);
  // 对照：真正对不上的周数照删。
  assert.doesNotMatch(delivered.withoutUnrecordedCourseAndLocation("病程约6周，逐渐加重。", "主诉：咳嗽3天"), /6周/u);
});
await check("4.4 西医依据清洗后，依据栏（supportingFacts）与诊断依据是同一句；再投影一次不变（幂等）", () => {
  const before = "急性起病的腹痛、腹泻伴头晕，考虑急性胃肠炎可能。";
  const reasoning = {
    schemaVersion: "tcm-cdss-reasoning-v2",
    stage: "diagnose",
    overview: { tcmDiseaseName: "泄泻", primarySyndrome: "寒湿内盛证", tcmDiseaseRationale: "以腹泻为主症，归属泄泻。", tcmDiagnosticRationale: "大便清稀，属寒湿。", overallPathogenesis: "寒湿内盛，脾失健运。" },
    westernDiagnosis: { primary: { name: "急性胃肠炎", clinicalRationale: before, supportingFacts: [before] }, candidates: [], differentials: [] },
    pathogenesis: { summary: "寒湿内盛，脾失健运。" },
    nonPharma: {},
  };
  const options = { recordText: "主诉：腹痛、腹泻XXX天，头晕XXX天" };
  const once = delivered.projectDeliveredReasoning(reasoning, options);
  const primary = once.westernDiagnosis.primary;
  assert.doesNotMatch(primary.clinicalRationale, /急性起病|^的/u);
  assert.deepEqual(primary.supportingFacts, [primary.clinicalRationale]);
  const twice = delivered.projectDeliveredReasoning(JSON.parse(JSON.stringify(once)), options);
  assert.deepEqual(twice.westernDiagnosis.primary, primary);
});
await check("4.5 病人事实核对删片段后，剩下半句以虚词或程度词收尾的不保留前半句；有据的前半句照旧保留", () => {
  const cut = (value, span, record) => claimCheck.withoutClaimSpan(value, span, record);
  for (const [value, span, record] of [
    ["发热但不恶寒。", "恶寒", "发热2天"],
    ["患者未见明显盗汗。", "盗汗", "舌苔明显黄腻，发热"],
    ["腹痛病位在胃脘以下、耻骨毛际以上。本例腹痛喜按。", "胃脘以下、耻骨毛际以上", "腹痛，喜按"],
  ]) {
    const out = cut(value, span, record);
    assert.doesNotMatch(out, /(?:但不|未见明显|病位在)[。；，]/u, `${value} → ${out}`);
  }
  assert.equal(cut("以腹痛伴恶寒为主症；发热。", "伴恶寒", "腹痛、发热"), "以腹痛为主症；发热。");
});
await check("4.6 疗效句删掉末项后，只把泛指好转的谓词接回留下的各项；「通畅、正常」这类只配被删那一项的不接", () => {
  const out = (text, record) => followup.efficacyCriteriaForRecord(text, record);
  assert.equal(out("腹痛减轻，精神体力、睡眠改善。", "主诉：腹痛2天"), "腹痛减轻，精神体力改善。");
  // （删后不足六个汉字时整句退回原文是既有的下限，所以这里用长一点的首句。）
  assert.equal(out("腰部酸痛明显减轻，精神体力、大便通畅。", "主诉：腰痛2天"), "腰部酸痛明显减轻。");
  assert.equal(out("头晕发作次数减少，精神、食欲正常。", "主诉：头晕2天"), "头晕发作次数减少。");
  // 留下的各项自带谓词时照留。
  assert.equal(out("腰痛减轻，精神体力恢复、大便通畅。", "主诉：腰痛2天"), "腰痛减轻，精神体力恢复。");
});

// ───── 5 制川乌、制草乌放开自动给量后的边界（审查包 P1）─────
const aconite = ts("@/lib/aconite-family.ts");
const knowledge = ts("@/lib/tcm-knowledge.ts");
const compiler = ts("@/lib/m04-proposal-compiler.ts");
const modificationSafety = ts("@/lib/m04-modification-safety.ts");
const provenance = ts("@/lib/tcm-formula-provenance.ts");
const START = "<!-- DIAGNOSIS_JSON_START -->";
const END = "<!-- DIAGNOSIS_JSON_END -->";
const wrap = (reasoning) => `${START}\n${JSON.stringify(reasoning)}\n${END}`;
const unwrap = (content) => JSON.parse(content.slice(content.indexOf(START) + START.length, content.indexOf(END)));
const rx = (name, herbs, analysis = "") => ({ schemaVersion: "tcm-cdss-reasoning-v2", stage: "prescribe", overview: { primarySyndrome: "风寒湿痹阻证", secondarySyndromes: [] },
  formula: { candidates: [{ name, formulaAnalysis: analysis, herbs: herbs.map((item) => { const [herb, role, dose] = item.split(":"); return { name: herb, role, dose: dose || "9g" }; }) }] } });
const BI_PRIOR = {
  stage: "diagnose",
  overview: { tcmDiseaseName: "痹证", primarySyndrome: "风寒湿痹阻证", primarySyndromeBasis: ["关节冷痛，遇寒加重"], secondarySyndromes: [] },
  pathogenesis: { chain: [{ nodeId: "P1", patientFact: "关节冷痛，遇寒加重", pathogenesis: "风寒湿邪痹阻经络", therapyDirection: "温经散寒，祛风除湿" }] },
  therapy: { overallMethod: "温经散寒，祛风除湿" },
  westernDiagnosis: { primary: { name: "类风湿关节炎", supportingFacts: [] } },
};
const BI_CASE = { chiefComplaint: "关节冷痛3月", patient: { age: 52, sex: "男" }, symptoms: { 现病史: "四肢关节冷痛3月，遇寒加重，近一周右小腿麻木，屈伸不利。" } };

await check("5.1 乌头类归属：川乌、草乌、附子及其炮制品和规格名是一类；白附子、乌药、何首乌、乌梅不是", () => {
  for (const [name, base] of [["制川乌", "川乌"], ["制草乌", "草乌"], ["川乌", "川乌"], ["生草乌", "草乌"], ["附子", "附子"], ["制附子", "附子"], ["炮附片", "附子"], ["黑顺片", "附子"], ["淡附片", "附子"], ["熟附子", "附子"]]) {
    assert.equal(aconite.aconiteFamilyBase(name), base, name);
  }
  for (const name of ["白附子", "制白附子", "乌药", "何首乌", "制何首乌", "乌梅", "乌梢蛇", "香附", "麻黄", ""]) {
    assert.equal(aconite.aconiteFamilyBase(name), undefined, name);
  }
  assert.equal(aconite.isBaseFormulaOnlyAconite("制川乌"), true);
  assert.equal(aconite.isBaseFormulaOnlyAconite("制草乌"), true);
  assert.equal(aconite.isBaseFormulaOnlyAconite("制附子"), false);
  assert.equal(aconite.isBaseFormulaOnlyAconite("附子"), false);
});
await check("5.2 随证加减不新增制川乌、制草乌（只随成方基准进处方）；处方里已有乌头类时也不再加附子；没有乌头类的处方照常可加附子（对照）", () => {
  const context = { prior: BI_PRIOR, caseState: BI_CASE, candidateHerbNames: ["桃仁", "红花", "当归", "川芎"], existingTriggers: [] };
  const rejected = [];
  for (const herbName of ["制川乌", "制草乌"]) {
    assert.equal(compiler.topUpModificationRow({ trigger: "小腿麻木", herbName, dose: "3g", reason: "温经通络止痛" }, { ...context, onReject: (code) => rejected.push(code) }), undefined, herbName);
  }
  assert.deepEqual(rejected, ["add_block:clinician_dosed_regulated_herb", "add_block:clinician_dosed_regulated_herb"]);
  const withAconite = { ...context, candidateHerbNames: ["麻黄", "白芍", "黄芪", "制川乌", "炙甘草"] };
  const stacked = [];
  assert.equal(compiler.topUpModificationRow({ trigger: "小腿麻木", herbName: "制附子", dose: "6g", reason: "温经散寒止痛" }, { ...withAconite, onReject: (code) => stacked.push(code) }), undefined);
  assert.deepEqual(stacked, ["add_block:clinician_dosed_regulated_herb"]);
  // 对照：同一行在没有乌头类的处方上不被这条规则拦（其余既有判据照常），非乌头类的药在乌头汤上照常可加。
  assert.equal(aconite.aconiteAdditionBlocked("制附子", context.candidateHerbNames), false);
  assert.equal(aconite.aconiteAdditionBlocked("鸡血藤", withAconite.candidateHerbNames), false);
  assert.ok(compiler.topUpModificationRow({ trigger: "小腿麻木", herbName: "桑枝", dose: "15g", reason: "祛风湿，利关节" }, withAconite), "对照：乌头汤上加桑枝应能补");
  assert.ok(compiler.topUpModificationRow({ trigger: "小腿麻木", herbName: "制附子", dose: "6g", reason: "温经散寒止痛" }, context), "对照：没有乌头类的处方上加制附子应能补");
});
await check("5.3 同一张处方只留一味乌头类：小活络丹（制川乌、制草乌同为君）留先写的一味；制川乌为君、附子为佐留制川乌；只有一味时不动（对照）", () => {
  const record = "患者性别：男\n患者年龄：52岁\n主诉：关节冷痛3月";
  const both = unwrap(modificationSafety.dropSafetyConflictingM04CandidateHerbs(wrap(rx("小活络丹加减", ["制川乌:君:3g", "制草乌:君:3g", "地龙:臣", "乳香:佐:6g", "没药:佐:6g", "胆南星:佐:6g"])), record)).formula.candidates[0];
  assert.deepEqual(both.herbs.map((item) => item.name), ["制川乌", "地龙", "乳香", "没药", "胆南星"]);
  assert.match(both.notApplicable, /制草乌（与制川乌同属乌头类，同一张处方只留一味）/);
  const mixed = unwrap(modificationSafety.dropSafetyConflictingM04CandidateHerbs(wrap(rx("乌头汤加减", ["麻黄:臣", "白芍:臣", "黄芪:臣", "制附子:佐:9g", "制川乌:君:3g", "炙甘草:使:6g"])), record)).formula.candidates[0];
  assert.deepEqual(mixed.herbs.map((item) => item.name), ["麻黄", "白芍", "黄芪", "制川乌", "炙甘草"]);
  assert.match(mixed.notApplicable, /制附子（与制川乌同属乌头类，同一张处方只留一味）/);
  const single = rx("乌头汤", ["麻黄:臣", "白芍:臣", "黄芪:臣", "制川乌:君:3g", "炙甘草:使:6g"]);
  assert.equal(modificationSafety.dropSafetyConflictingM04CandidateHerbs(wrap(single), record), wrap(single));
  const fuziOnly = rx("真武汤", ["制附子:君:9g", "茯苓:臣", "白芍:臣", "白术:佐", "生姜:佐"]);
  assert.equal(modificationSafety.dropSafetyConflictingM04CandidateHerbs(wrap(fuziOnly), record), wrap(fuziOnly));
});
await check("5.4 未成年人不由系统给制川乌、制草乌定量：8 岁、17 岁单味拿出并写明（君药则臣药升君）；18 岁、年龄未知照留；附子不受这条管（对照）", () => {
  assert.equal(aconite.aconiteWithheldForAge("制川乌", 8), true);
  assert.equal(aconite.aconiteWithheldForAge("制草乌", 17), true);
  assert.equal(aconite.aconiteWithheldForAge("制川乌", 18), false);
  assert.equal(aconite.aconiteWithheldForAge("制川乌", undefined), false);
  assert.equal(aconite.aconiteWithheldForAge("制附子", 8), false);
  const child = "患者性别：男\n患者年龄：8岁\n主诉：膝关节冷痛2周";
  const herbs = ["薏苡仁:君:15g", "苍术:臣:6g", "羌活:臣:6g", "制川乌:佐:2g", "麻黄:佐:3g", "甘草:使:3g"];
  const out = unwrap(modificationSafety.dropSafetyConflictingM04CandidateHerbs(wrap(rx("薏苡仁汤加减", herbs)), child)).formula.candidates[0];
  assert.deepEqual(out.herbs.map((item) => item.name), ["薏苡仁", "苍术", "羌活", "麻黄", "甘草"]);
  assert.match(out.notApplicable, /制川乌（有毒饮片，未成年人的用量须由医生单独确定，未列入本方）/);
  const emperor = unwrap(modificationSafety.dropSafetyConflictingM04CandidateHerbs(wrap(rx("乌头汤加减", ["制川乌:君:2g", "麻黄:臣:3g", "白芍:臣:6g", "黄芪:臣:6g", "炙甘草:使:3g"])), child)).formula.candidates[0];
  assert.deepEqual(emperor.herbs.map((item) => `${item.name}:${item.role}`), ["麻黄:君", "白芍:臣", "黄芪:臣", "炙甘草:使"]);
  const adult = rx("薏苡仁汤加减", herbs);
  assert.equal(modificationSafety.dropSafetyConflictingM04CandidateHerbs(wrap(adult), child.replace("8岁", "18岁")), wrap(adult));
  assert.equal(modificationSafety.dropSafetyConflictingM04CandidateHerbs(wrap(adult), "主诉：膝关节冷痛2周"), wrap(adult), "年龄未知按成人");
});
await check("5.5 放开名单只认原名逐字相等：制川乌、制草乌、制天南星放开；生大附子、生川乌、生附子、马钱子粉照旧须医生定量", () => {
  for (const name of ["制川乌", "制草乌", "制天南星"]) assert.equal(knowledge.clinicianDoseHerbClass(name), undefined, name);
  for (const name of ["生川乌", "生草乌", "生附子", "马钱子粉", "朱砂粉"]) assert.equal(knowledge.clinicianDoseHerbClass(name), "controlled_or_toxic", name);
  // 生大附子规范名是附子：按规范名比对时它从放开名单里漏过去、按制附子 3～15g 标成已核对。
  assert.ok(knowledge.clinicianDoseHerbClass("生大附子"), "生大附子须医生定量");
  assert.equal(knowledge.clinicianDoseHerbClass("附子"), undefined, "对照：附子本身照常自动给量");
});
await check("5.6 制川乌、制草乌沿用附子的心血管病、老年人慎用提示（知识库里它们原先只有妊娠、哺乳规则）；附子自己的规则不变（对照）", () => {
  const fuzi = knowledge.getTcmHerbGenerationSafetyProfile("附子").populationRules.map((rule) => rule.population);
  assert.ok(fuzi.includes("心血管病") && fuzi.includes("老年人"), `附子应有心血管病、老年人：${fuzi.join("、")}`);
  for (const name of ["制川乌", "制草乌"]) {
    const populations = knowledge.getTcmHerbGenerationSafetyProfile(name).populationRules.map((rule) => rule.population);
    assert.ok(populations.includes("心血管病") && populations.includes("老年人"), `${name}：${populations.join("、")}`);
  }
  const mahuang = knowledge.getTcmHerbGenerationSafetyProfile("麻黄").populationRules.map((rule) => rule.population);
  const zhimu = knowledge.getTcmHerbGenerationSafetyProfile("知母").populationRules.map((rule) => rule.population);
  assert.ok(!zhimu.includes("心血管病") || mahuang.includes("心血管病"), "其他药不因这条多出规则");
});
await check("5.7 扣掉医师定量药后方名里的药不在了，不再让整方失去编制资格：朱砂安神丸、甘遂半夏汤、天王补心丹合朱砂安神丸照旧可编制，朱砂粉仍不自动给量", () => {
  for (const name of ["朱砂安神丸", "甘遂半夏汤", "乌头汤", "小活络丹"]) {
    assert.equal(provenance.governedFormulaCompilationRow(name)?.doseCompilationEligible, true, name);
  }
  const references = provenance.executableFormulaCompilationReferences(["天王补心丹", "朱砂安神丸"]);
  assert.deepEqual(references.map((item) => item.formulaName), ["天王补心丹", "朱砂安神丸"]);
  for (const reference of references) assert.ok(!reference.ingredients.includes("朱砂粉") && !reference.ingredients.includes("朱砂"), `${reference.formulaName} 的编制基准不带朱砂`);
  assert.ok(provenance.executableFormulaCompilationReferences(["乌头汤"])[0].ingredients.includes("制川乌"));
  assert.equal(provenance.formulaBaselinePreservesIdentityHerbs, undefined);
});

// ───── 6 男性患者的逐味提示：去掉孕哺一句后不留连着的分号，也不把前后两句接成一句（腾讯机探针 tx14）─────
const safety = ts("@/lib/diagnosis-safety.ts");
const boundary = ts("@/lib/candidate-boundary-text.ts");
const maleState = { patient: { sex: "男", age: 50 }, chiefComplaint: "双膝冷痛3月", symptoms: { 现病史: "双膝冷痛3月，遇寒加重。" }, conversation: [] };
const sanitizedNotApplicable = (text, state = maleState) => {
  const reasoning = { schemaVersion: "tcm-cdss-reasoning-v2", stage: "prescribe", formula: { candidates: [{ name: "自拟方", notApplicable: text, formulaAnalysis: "制川乌为君。", herbs: [] }] } };
  const out = safety.sanitizeUngroundedRedFlagNegations(`正文\n${START}\n${JSON.stringify(reasoning)}\n${END}`, state);
  return unwrap(out).formula.candidates[0].notApplicable;
};
await check("6.1 男性患者：逐味提示里「哺乳期、孕期/妊娠禁用」一句连同它后面的分号一起去掉，前后两句仍各是一句；收尾括号留给前一句；句末被去时前一句改句号", () => {
  assert.equal(sanitizedNotApplicable("制川乌（毒性：有毒；哺乳期、孕期/妊娠禁用；心血管病慎用）；细辛（心血管病慎用）"), "制川乌（毒性：有毒；心血管病慎用）；细辛（心血管病慎用）");
  assert.equal(sanitizedNotApplicable("制川乌（毒性：有毒；哺乳期、孕期/妊娠禁用）；细辛（心血管病慎用）"), "制川乌（毒性：有毒）；细辛（心血管病慎用）");
  assert.equal(sanitizedNotApplicable("细辛（心血管病慎用）；薏苡仁（孕期/妊娠慎用）。服药期间忌生冷。"), "细辛（心血管病慎用）。服药期间忌生冷。");
  assert.equal(sanitizedNotApplicable("孕妇慎用；细辛（心血管病慎用）"), "细辛（心血管病慎用）");
  // 对照：女性患者原样不动。
  const female = "制川乌（毒性：有毒；哺乳期、孕期/妊娠禁用；心血管病慎用）；细辛（心血管病慎用）";
  assert.equal(sanitizedNotApplicable(female, { ...maleState, patient: { sex: "女", age: 43 } }), female);
});
await check("6.2 清旧尾段残段：连着的分号并成一个，不把前后两句接成一句；只剩分隔号的残段清空", () => {
  assert.equal(boundary.stripHerbBoundaryTail("制川乌（毒性：有毒；；心血管病慎用）；细辛（心血管病慎用）"), "制川乌（毒性：有毒；心血管病慎用）；细辛（心血管病慎用）");
  assert.equal(boundary.stripHerbBoundaryTail("；；；。"), "");
  assert.equal(boundary.stripHerbBoundaryTail("证候变化时暂停采用；；。"), "证候变化时暂停采用。");
  assert.equal(boundary.stripHerbBoundaryTail("证候变化时暂停采用；；"), "证候变化时暂停采用");
  // 前面已是句末的整条残段照旧清掉，不留两个句号（test:stage-contract 钉着的旧载荷写法）。
  assert.equal(boundary.stripHerbBoundaryTail("证候变化时不适用。；；；；；；。"), "证候变化时不适用。");
});
await check("6.3 整条链：男性、自拟方带制川乌——慎用栏只有一条制川乌提示，写作「毒性：有毒；心血管病慎用」；去药说明与逐味提示之间有句号", () => {
  const profiles = ["制川乌", "细辛", "川芎"].map((herb) => knowledge.getTcmHerbGenerationSafetyProfile(herb));
  const compiled = `制川乌（毒性：有毒；哺乳期、孕期/妊娠禁用；心血管病慎用） ${boundary.herbBoundaryTail(profiles)}`;
  const afterSanitizer = sanitizedNotApplicable(compiled);
  const rxOf = (notApplicable) => ({ schemaVersion: "tcm-cdss-reasoning-v2", stage: "prescribe", overview: { tcmDiseaseName: "痹证", primarySyndrome: "风寒湿痹阻证", secondarySyndromes: [] },
    formula: { candidates: [{ name: "自拟方", formulaAnalysis: "桂枝、制川乌为君，温经散寒止痛；细辛、川芎为佐。", notApplicable,
      herbs: ["桂枝:君:9g", "制川乌:君:3g", "细辛:佐:3g", "川芎:佐:9g"].map((item) => { const [name, role, dose] = item.split(":"); return { name, role, dose }; }) }], modifications: [] } });
  const options = { recordText: "患者性别：男\n患者年龄：50岁\n主诉：双膝冷痛3月", chiefComplaint: "双膝冷痛3月", herbBoundaryAudience: { reproductive: false, pregnancy: false, lactation: false, ageYears: 50, sexKnown: true } };
  // 先清一次旧尾段再补尾段（开方出处补全的做法），随后交付。
  const reEnriched = `${boundary.stripHerbBoundaryTail(afterSanitizer)} ${boundary.herbBoundaryTail(profiles)}`;
  const out = delivered.projectDeliveredReasoning(rxOf(reEnriched), options).formula.candidates[0].notApplicable;
  assert.equal((out.match(/制川乌（/gu) || []).length, 1, out);
  assert.match(out, /制川乌（毒性：有毒；心血管病慎用）/u);
  assert.doesNotMatch(out, /有毒心血管|；；/u);
  const removal = delivered.projectDeliveredReasoning(rxOf("按本例情况已去除：干姜（正在用抗凝或抗血小板药，避免增强抗凝或增加出血风险）制川乌（毒性：有毒；心血管病慎用）"), options).formula.candidates[0].notApplicable;
  assert.match(removal, /出血风险）。制川乌（毒性：有毒；心血管病慎用）/u);
  // 对照：去药各项之间的分号不动。
  const two = delivered.projectDeliveredReasoning(rxOf("按本例情况已去除：干姜（正在用抗凝药）；肉桂（正在用抗凝药）"), options).formula.candidates[0].notApplicable;
  assert.equal(two, "按本例情况已去除：干姜（正在用抗凝药）；肉桂（正在用抗凝药）");
});

console.log(`\n${count - failed}/${count} passed`);
if (failed) process.exit(1);
