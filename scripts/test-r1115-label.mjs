#!/usr/bin/env node
/**
 * 第一一五轮：西药说明书先查本机库，本机没有的再查 EviMed（业主 2026-12-23）。
 *
 * A 建库边界（注射剂、中成药、空壳条目不收；同名多厂家怎么选；超长字段不在半句里截）
 * B 按通用名查找（宁可查不到，也不查成别的药）
 * C 规划器：本机命中不发 EviMed 请求；本机没有照旧发；关掉开关与此前相同；过不了现有过滤的不推荐
 * D 用量只在说明书只有一套时写出
 * E 开关透传、随镜像发布、不进代码包
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createJiti } from "jiti";

Object.assign(process.env, {
  NODE_ENV: "test", AI_TEXT_PROVIDER: "openai-compatible", OPENAI_API_KEY: "test-only-placeholder", OPENAI_BASE_URL: "https://models.invalid/v1", OPENAI_MODEL: "deepseek-flash",
  MEDICINE_PLANNER_MODEL: "deepseek-flash", CONTROLLED_TERMINOLOGY_MODEL: "deepseek-flash", CDSS_TEXT_MODEL_ALLOWED_HOSTS: "models.invalid", CDSS_DECISION_MODEL: "off", CDSS_MODEL_CALL_MEMO: "false",
  EVIMED_INSTRUCTION_API_URL: "https://stub.evimed.com/instruction", EVIMED_INSTRUCTION_API_KEY: "test-only-placeholder", EVIMED_EVIDENCE_RETRY_ATTEMPTS: "0", CDSS_EVIDENCE_FETCH_CACHE: "false",
});
delete process.env.CDSS_LOCAL_WESTERN_LABELS;
const jiti = createJiti(import.meta.url, { alias: { "@": `${process.cwd()}/src`, "server-only": "/dev/null" } });
const western = await jiti.import("../src/lib/local-western-medicines.server.ts");
const planner = await jiti.import("../src/lib/medicine-candidate-planner.server.ts");
const pool = await jiti.import("../src/lib/instruction-record-pool.ts");
const binding = await jiti.import("../src/lib/evidence-source-validation.ts");
const exclusion = await jiti.import("../src/lib/medicine-candidate-exclusion.ts");
const { AGE_DOSE_REVIEW } = await jiti.import("../src/lib/medication-label-usage.ts");

const INDEX_PATH = "src/data/local-western-medicine-index.json";
const index = JSON.parse(readFileSync(INDEX_PATH, "utf8"));
const rules = JSON.parse(readFileSync("src/data/western-label-name-rules.source.json", "utf8"));
const names = (query, age, custom) => western.findLocalWesternMedicineLabels(query, age, custom).map((entry) => entry.name);

let passed = 0; const failures = []; const skipped = [];
const check = async (name, fn) => { try { await fn(); passed += 1; } catch (error) { failures.push(`${name}\n    ${String(error?.message || error).split("\n").slice(0, 12).join("\n    ")}`); } };

// ── A 建库 ──────────────────────────────────────────────────────────────────
await check("A1 产物：不收注射剂、疫苗、诊断用药，药名都以受治理的剂型结尾，批准文号不是中成药", () => {
  const forms = [...rules.forms.systemic, ...rules.forms.local];
  assert.ok(index.entries.length > 3500 && index.entries.length === index.entryCount);
  for (const entry of index.entries) {
    assert.ok(!rules.excludedNameWords.some((word) => entry.name.includes(word)), entry.name);
    assert.ok(forms.some((form) => entry.name.replace(/\([IVX]+\)$/u, "").endsWith(form)), entry.name);
    assert.ok(!/^国药准字\s*Z/iu.test(entry.approvalNumber), `${entry.name} ${entry.approvalNumber}`);
    assert.ok(entry.indication && entry.usage && entry.manufacturer && entry.sourceRows >= 1, entry.name);
  }
});
await check("A2 产物：字段与中成药索引一致，指纹可由字段重算，写明来源，10MB 以内", () => {
  const patent = JSON.parse(readFileSync("src/data/local-patent-medicine-rx-index.json", "utf8"));
  assert.equal(index.sourceFile, patent.sourceFile);
  assert.equal(index.sourceSha256, patent.sourceSha256);
  assert.equal(index.sourceRowCount, patent.sourceRowCount);
  assert.ok(index.selectionBoundary.includes("不收注射剂"));
  assert.ok(statSync(INDEX_PATH).size < 10 * 1024 * 1024);
  const fields = Object.keys(patent.entries[0]).sort();
  for (const entry of index.entries) {
    const { sourceRows, fingerprint, ...record } = entry;
    assert.ok(sourceRows);
    assert.deepEqual([...Object.keys(record), "fingerprint"].sort(), fields);
    const serialized = JSON.stringify(Object.fromEntries(Object.keys(record).sort().map((key) => [key, record[key]])));
    assert.equal(fingerprint, `sha256:${createHash("sha256").update(serialized).digest("hex")}`, entry.name);
  }
});
await check("A3 建库脚本：小工作簿上逐条核边界、多厂家取舍和句末截断", () => {
  if (spawnSync("python3", ["-c", "import openpyxl"]).status !== 0) { skipped.push("A3（本机没有 openpyxl）"); return; }
  const directory = mkdtempSync(path.join(tmpdir(), "r1115-label-"));
  try {
    const row = (name, extra = {}) => ({ 产品名称: name, 药品类型: "处方药", 主分类: "西药", 子分类: "止痛", 批准文号: "国药准字H00000001", 生产厂家: "甲厂", 包装规格: "0.1g*10片", 详情链接: "https://example.invalid/1", "功能主治/适应症": "用于头痛。", 用法用量: "口服。一次1片，一日3次。", ...extra });
    const long = "一次1片，一日3次，连用三日后复诊再定用量。".repeat(60);
    const rows = [
      row("示例片", { 生产厂家: "串行厂", "功能主治/适应症": "用于脚气，外用涂患处，以及许多别的说明文字，写得最长。", 注意事项: "很长的注意事项。" }),
      row("示例片(甲牌)", { 生产厂家: "常见厂一" }), row("示例片(乙牌)", { 生产厂家: "常见厂二", 禁忌: "对本品过敏者禁用。" }),
      row("注射用示例"), row("示例注射液"), row("示例注射用混悬液"), row("示例疫苗"), row("人血示例蛋白"),
      row("示例丸", { 主分类: "中成药" }), row("示例胶囊", { 批准文号: "国药准字Z00000001" }), row("示例颗粒", { 用法用量: "" }),
      row("示例缓释片(Ⅱ)"), row("新名示例片(某牌/原名:旧名示例片)"), row("长文示例片", { 用法用量: long, 禁忌: "甲｜乙。" }),
    ];
    const source = path.join(directory, "source.xlsx"), output = path.join(directory, "out.json");
    writeFileSync(path.join(directory, "rows.json"), JSON.stringify(rows));
    const make = spawnSync("python3", ["-c", `
import json,sys
from openpyxl import Workbook
rows=json.load(open(sys.argv[1],encoding="utf-8"))
heads=["产品名称","包装规格","批准文号","生产厂家","药品类型","主分类","子分类","详情链接","功能主治/适应症","用法用量","不良反应","禁忌","注意事项","儿童用药","老年患者用药","孕妇及哺乳期妇女用药","药物相互作用"]
book=Workbook();sheet=book.active;sheet.append(heads)
for r in rows: sheet.append([r.get(h,"") for h in heads])
book.save(sys.argv[2])`, path.join(directory, "rows.json"), source], { encoding: "utf8" });
    assert.equal(make.status, 0, make.stderr);
    const build = spawnSync("python3", ["scripts/build-local-western-medicine-index.py", "--source", source, "--output", output], { encoding: "utf8" });
    assert.equal(build.status, 0, build.stderr);
    const built = JSON.parse(readFileSync(output, "utf8"));
    assert.deepEqual(built.entries.map((entry) => entry.name).sort(), ["新名示例片", "示例片", "示例缓释片(II)", "长文示例片"].sort());
    const chosen = built.entries.find((entry) => entry.name === "示例片");
    assert.deepEqual([chosen.manufacturer, chosen.sourceRows], ["常见厂二", 3], "取写法最常见的一组里字段最完整的");
    const cut = built.entries.find((entry) => entry.name === "长文示例片");
    assert.ok(cut.usage.length <= 700 && cut.usage.endsWith("。") && long.startsWith(cut.usage));
    assert.equal(cut.contraindication, "甲/乙。");
    assert.deepEqual(built.aliases, { 旧名示例片: "新名示例片" });
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

// ── B 查找 ──────────────────────────────────────────────────────────────────
await check("B1 全名、去剂型的通用名、带括号规格的写法都查得到，常见剂型在前", () => {
  assert.deepEqual(names("布洛芬缓释胶囊"), ["布洛芬缓释胶囊"]);
  assert.equal(names("布洛芬")[0], "布洛芬缓释胶囊");
  assert.ok(names("布洛芬").every((name) => name.startsWith("布洛芬")));
  assert.deepEqual(names(" 氯雷他定片（10mg） "), ["氯雷他定片"]);
});
await check("B2 没写盐类可以对上唯一的一种盐；写了剂型时同剂型优先", () => {
  assert.ok(names("氨溴索").length > 1 && names("氨溴索").every((name) => name.startsWith("盐酸氨溴索")));
  assert.deepEqual(names("氨溴索片"), ["盐酸氨溴索片"]);
});
await check("B3 有两种盐的算查不到；写明盐类的不换成别的盐，也不换成不带盐的", () => {
  assert.deepEqual(names("美托洛尔"), []);
  assert.ok(names("酒石酸美托洛尔").length > 0 && names("酒石酸美托洛尔").every((name) => name.startsWith("酒石酸美托洛尔")));
  assert.deepEqual(names("硫酸氨溴索"), []);
  assert.deepEqual(names("盐酸布洛芬"), []);
});
await check("B4 不做包含匹配，酯和复方不当成同一个药", () => {
  assert.ok(names("可的松").every((name) => !name.includes("氢化")));
  assert.deepEqual(names("倍氯米松"), []);
  assert.ok(names("地塞米松").every((name) => !name.includes("复方")));
  assert.deepEqual(names("异山梨酯"), []);
  assert.deepEqual(names("洛芬"), []);
  assert.deepEqual(names("片"), []);
});
await check("B5 主名太短的不去盐类", () => {
  const custom = western.buildWesternIndex([{ ...index.entries[0], name: "枸橼酸铋钾片", sourceRows: 1 }]);
  assert.deepEqual(names("枸橼酸铋钾", undefined, custom), ["枸橼酸铋钾片"]);
  assert.deepEqual(names("铋钾", undefined, custom), []);
  const short = western.buildWesternIndex([{ ...index.entries[0], name: "盐酸示例片", sourceRows: 1 }]);
  assert.deepEqual([names("示例", undefined, short), names("盐酸示例", undefined, short)], [[], ["盐酸示例片"]]);
});
await check("B6 口服与外用同名：写了外用剂型而库里没有时不给口服的，反过来也一样", () => {
  const entry = (name, sourceRows) => ({ ...index.entries[0], name, sourceRows });
  const custom = western.buildWesternIndex([entry("示例唑片", 9), entry("示例唑乳膏", 3)]);
  assert.deepEqual(names("示例唑", undefined, custom), ["示例唑片", "示例唑乳膏"]);
  assert.deepEqual(names("示例唑胶囊", undefined, custom), ["示例唑片"]);
  assert.deepEqual(names("示例唑滴眼液", undefined, custom), []);
});
await check("B7 产品名称里写明的曾用名查得到现名", () => {
  assert.deepEqual(names("氟比洛芬巴布膏"), ["氟比洛芬凝胶贴膏"]);
});
await check("B8 未满 12 岁写了儿童用量的在前；成人与年龄未登记的，儿童专用品种在后", () => {
  const entry = (name, usage, sourceRows) => ({ ...index.entries[0], name, usage, sourceRows });
  const custom = western.buildWesternIndex([entry("示例敏片", "口服。成人一次1片，一日3次。", 9), entry("示例敏颗粒", "口服。4～6岁，一次1袋，一日3次。", 2)]);
  assert.equal(names("示例敏", 5, custom)[0], "示例敏颗粒");
  assert.equal(names("示例敏", 40, custom)[0], "示例敏片");
  const pediatric = western.buildWesternIndex([entry("儿童示例片", "口服。一次1片。", 9)], {});
  assert.deepEqual(names("儿童示例", 40, pediatric), ["儿童示例片"]);
});

// ── C 规划器 ────────────────────────────────────────────────────────────────
const json = (value) => new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } });
const remote = (name, indication) => ({ code: 200, data: { nmpa: [{ genericNames: name, enterpriseName: "远端药企", approvalNumber: "国药准字H00000000", specifications: "0.3g", indication, contraindications: "对本品过敏者禁用", dosage: "成人口服，一次1粒" }] } });
let picks = [], remoteLabel = remote("布洛芬缓释胶囊", "用于缓解头痛、关节痛"), lookups = 0;
globalThis.fetch = async (url) => {
  if (String(url).startsWith("https://stub.evimed.com/")) { lookups += 1; return json(remoteLabel); }
  return json({ id: "x", object: "chat.completion", created: 0, model: "deepseek-flash", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify({ westernMedicines: picks, localEvidenceIds: [], patentMedicines: [] }) } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
};
const state = (complaint, extra = {}) => ({ id: "r1115", phase: "prescribe", patient: { sex: "女", age: 40 }, chiefComplaint: complaint, symptoms: { presentHistory: complaint }, conversation: [],
  reasoningDiagnose: { overview: { tcmDiseaseName: "头痛", primarySyndrome: "气滞证", primarySyndromeBasis: [complaint] }, therapy: { overallMethod: "理气止痛" }, westernDiagnosis: { primary: { name: "症状待查", supportingFacts: [complaint] } } }, ...extra });
const plan = async (medicines, caseState) => {
  picks = medicines.map(([genericName, correspondingProblem]) => ({ genericName, correspondingProblem }));
  lookups = 0; planner.medicinePlannerTestHooks.resetCompleted();
  const result = await planner.planEvidenceBoundMedicineCandidates(caseState);
  return { ...result, western: result.candidates.filter((item) => item.type === "西药") };
};
const info = console.info; const notes = []; console.info = (...parts) => { notes.push(parts); };

await check("C1 本机有的不发 EviMed 请求，候选来自本机条目，编号沿用 EVID-INST-101", async () => {
  notes.length = 0;
  const result = await plan([["布洛芬", "头痛"]], state("头痛3天"));
  const label = index.entries.find((entry) => entry.name === "布洛芬缓释胶囊");
  assert.equal(lookups, 0);
  assert.equal(result.western.length, 1);
  const [row] = result.western;
  assert.deepEqual([row.name, row.specification, row.evidenceFingerprint, row.evidenceId], [label.name, label.specification, label.fingerprint, "EVID-INST-101"]);
  assert.deepEqual([row.singleDose, row.frequency], ["一次1粒", "一日2次（早晚各一次）"]);
  assert.ok(notes.some(([name, detail]) => name === "[tcm-cdss:medicine-planner] western_label" && detail.source === "local" && detail.matched === true));
});
await check("C2 下游读得到：提示词条目能还原成同一行，说明书绑定核验通过", async () => {
  const result = await plan([["布洛芬", "头痛"]], state("头痛3天"));
  const [row] = result.western;
  const record = pool.instructionRecordPoolFromText(result.evidenceContext, { age: 40 }).get("EVID-INST-101");
  assert.deepEqual([record?.type, record?.name, record?.specification, record?.evidenceFingerprint], ["西药", row.name, row.specification, row.evidenceFingerprint]);
  const scope = binding.buildEvidenceScope(result.evidenceContext);
  assert.equal(binding.medicineEvidenceBindingValid(row.evidenceId, row.evidenceFingerprint, row.name, "头痛", row.specification, scope), true);
  assert.equal(binding.medicineEvidenceBindingValid(row.evidenceId, row.evidenceFingerprint, row.name, "便秘", row.specification, scope), false);
});
await check("C3 本机没有的照旧查 EviMed，查到就采用", async () => {
  remoteLabel = remote("示例止痛胶囊", "用于缓解头痛");
  const result = await plan([["示例止痛胶囊", "头痛"]], state("头痛3天"));
  assert.deepEqual([lookups, result.western.map((item) => [item.name, item.evidenceId])], [1, [["示例止痛胶囊", "EVID-INST-101"]]]);
});
await check("C4 开关关掉：本机有也只查 EviMed，用远端的说明书", async () => {
  remoteLabel = remote("布洛芬缓释胶囊", "用于缓解头痛、关节痛");
  process.env.CDSS_LOCAL_WESTERN_LABELS = "false";
  try {
    notes.length = 0;
    const result = await plan([["布洛芬", "头痛"]], state("头痛3天"));
    assert.equal(lookups, 1);
    assert.deepEqual(result.western.map((item) => [item.name, item.specification]), [["布洛芬缓释胶囊", "0.3g"]]);
    assert.ok(result.evidenceContext.includes("生产企业：远端药企"));
    assert.ok(!notes.some(([name]) => name === "[tcm-cdss:medicine-planner] western_label"));
  } finally { delete process.env.CDSS_LOCAL_WESTERN_LABELS; }
});
await check("C5 适应证覆盖不了本例问题：不推荐，也不去 EviMed 绕过", async () => {
  remoteLabel = remote("布洛芬缓释胶囊", "用于便秘");
  const result = await plan([["布洛芬", "便秘"]], state("便秘3天"));
  assert.deepEqual([result.western, lookups], [[], 0]);
});
await check("C6 对应问题不在病历里：不推荐", async () => {
  const result = await plan([["布洛芬", "关节痛"]], state("头痛3天"));
  assert.deepEqual([result.western, lookups], [[], 0]);
});
await check("C7 药物过敏、正在服用：不推荐", async () => {
  assert.equal((await plan([["布洛芬", "头痛"]], state("头痛3天"))).western.length, 1);
  assert.deepEqual((await plan([["布洛芬", "头痛"]], state("头痛3天", { allergyHistory: "布洛芬过敏" }))).western, []);
  assert.deepEqual((await plan([["布洛芬", "头痛"]], state("头痛3天", { medicationHistory: "布洛芬缓释胶囊，一日2次" }))).western, []);
});
await check("C8 未满 12 岁：只有成人用量的不推荐；写了儿童用量的可以，用量交医师核定", async () => {
  const child = { patient: { sex: "女", age: 6 } };
  assert.equal((await plan([["氯苯那敏", "鼻塞"], ["氯苯那敏", "流涕"]], state("流涕3天"))).western.length, 1);
  assert.deepEqual((await plan([["氯苯那敏", "流涕"]], state("流涕3天", child))).western, []);
  const result = await plan([["布洛芬", "发热"]], state("发热1天", child));
  assert.equal(result.western.length, 1);
  assert.notEqual(result.western[0].name, "布洛芬缓释胶囊");
  assert.deepEqual([result.western[0].singleDose, result.western[0].usageBoundary], [null, AGE_DOSE_REVIEW]);
});
await check("C9 说明书写「孕妇及哺乳期妇女禁用」的，在孕时不推荐，未孕照推", async () => {
  assert.equal((await plan([["布洛芬", "头痛"]], state("头痛3天，否认妊娠"))).western.length, 1);
  assert.deepEqual((await plan([["布洛芬", "头痛"]], state("头痛3天，现妊娠20周"))).western, []);
  // 句号、分号隔开的另一句不串过来；逗号后面另说别人的也不算。
  const conflicts = (contraindication) => exclusion.medicineLabelConflictsWithCase({ contraindication }, "现妊娠20周", 30);
  assert.equal(conflicts("孕妇、产妇及哺乳期妇女慎用。"), true);
  assert.equal(conflicts("孕妇可用，肝功能不全者禁用。"), false);
  assert.equal(conflicts("孕妇遵医嘱；青光眼患者禁用。"), false);
});
await check("C10 同一药理类别只留一个", async () => {
  const result = await plan([["布洛芬", "关节痛"], ["洛索洛芬钠", "关节痛"]], state("关节痛3天"));
  assert.deepEqual([result.western.length, lookups], [1, 0]);
});
await check("C11 注意事项里「用药后出现…应停药」不当成与病例冲突：止吐药照推给恶心的病人", async () => {
  const label = index.entries.find((entry) => entry.name === "多潘立酮片");
  assert.ok(label.precaution);
  const result = await plan([["多潘立酮", "恶心"]], state("恶心3天"));
  assert.deepEqual(result.western.map((item) => item.name), ["多潘立酮片"]);
});
await check("C12 特殊人群几栏拼成一句时写明说的是谁；「尚不明确」「无」不当内容", () => {
  const label = { ...index.entries[0], contraindication: "尚不明确。", precaution: "对本品过敏者禁用。", pregnancyLactation: "禁用。", children: "儿童慎用。", elderly: "无。", interaction: "" };
  const evidence = western.localWesternLabelAsEvidence(label);
  assert.equal(evidence.contraindication, "对本品过敏者禁用。");
  assert.equal(evidence.specialPopulation, "孕妇及哺乳期妇女：禁用。；儿童慎用。");
  assert.ok(!("interaction" in evidence));
});
await check("C13 同一通用名有几种剂型时，取适应证覆盖本例问题的那一种", async () => {
  assert.equal(names("克霉唑")[0], "克霉唑阴道片");
  const result = await plan([["克霉唑", "体癣"]], state("体癣1月"));
  assert.equal(result.western.length, 1);
  assert.ok(!result.western[0].name.includes("阴道"), result.western[0].name);
});
console.info = info;

// ── D 用量 ──────────────────────────────────────────────────────────────────
const clear = (usage, regimen, age, name = "示例片") => western.localWesternRegimenIsClear({ name, usage }, regimen, age);
await check("D1 只有一套、写得清楚的照写", () => {
  assert.equal(clear("口服。成人一次1片，一日3次。儿童一次半片，一日2次。", { singleDose: "成人一次1片", frequency: "一日3次" }), true);
  assert.equal(clear("口服。成人，一次1粒，一日2次（早晚各一次）。", { singleDose: "一次1粒", frequency: "一日2次（早晚各一次）" }), true);
  assert.equal(clear("外用。一日2～3次，涂于患处。", { frequency: "一日2～3次" }, undefined, "示例乳膏"), true);
});
await check("D2 几套用量、次数与单次量不是同一套、口服缺单次量的，交医师核定", () => {
  assert.equal(clear("成人：一次1片，可于晚餐时送服，若敏感，可每日早晚各1次，一次半片。", { singleDose: "一次1片", frequency: "可每日早晚各1次" }), false);
  assert.equal(clear("预防用，一次1片，一日1次；治疗用，一次1片，一日3次。", { singleDose: "一次1片", frequency: "一日1次" }), false);
  assert.equal(clear("甲病，一次1片，一日3次；乙病，一次2片，一日3次。", { singleDose: "一次1片", frequency: "一日3次" }), false);
  assert.equal(clear("初始每日1次，每次增量20mg。", { singleDose: "每次增量20mg", frequency: "每日1次" }), false);
  assert.equal(clear("推荐剂量80mg，每天一次。", { frequency: "每天一次" }), false);
});
await check("D3 规划器照此处理：西替利嗪的两套用量不拼成一日 2 片", async () => {
  console.info = () => {};
  const result = await plan([["西替利嗪", "流涕"]], state("流涕、打喷嚏3天"));
  console.info = info;
  assert.equal(result.western.length, 1);
  const [row] = result.western;
  assert.deepEqual([row.singleDose, row.frequency, row.usageBoundary], [null, null, AGE_DOSE_REVIEW]);
});

// ── E 接线 ──────────────────────────────────────────────────────────────────
await check("E1 开关透传并写进说明；数据文件运行时读取，不静态引入，不被排除出镜像", () => {
  assert.match(readFileSync("docker-compose.yml", "utf8"), /CDSS_LOCAL_WESTERN_LABELS: \$\{CDSS_LOCAL_WESTERN_LABELS:-true\}/);
  assert.match(readFileSync(".env.example", "utf8"), /^CDSS_LOCAL_WESTERN_LABELS=true$/m);
  const source = readFileSync("src/lib/local-western-medicines.server.ts", "utf8");
  assert.match(source, /readFileSync\(path\.join\(process\.cwd\(\), "src", "data", LOCAL_WESTERN_MEDICINE_INDEX_FILE\)/);
  assert.doesNotMatch(source, /from\s+"\.\.\/data\/local-western-medicine-index\.json"/);
  // 第一一六轮起不写 server-only（交付面、编译器经在用药读法读它，不少离线套件直接引入那两个文件）：守住页面包靠 node:fs 与没有页面组件引入它。
  assert.match(source, /^import \{ readFileSync \} from "node:fs";$/mu);
  assert.doesNotMatch(readFileSync("src/app/diagnosis/DiagnosisClient.tsx", "utf8"), /local-western-medicines|in-use-medicines/u);
  assert.ok(!readFileSync("next.config.ts", "utf8").includes(western.LOCAL_WESTERN_MEDICINE_INDEX_FILE));
});

if (skipped.length) console.log(`跳过：${skipped.join("；")}`);
if (failures.length) { console.error(`r1115 label: ${passed} passed, ${failures.length} failed\n\n${failures.join("\n")}`); process.exit(1); }
console.log(`r1115 label: ${passed} checks passed`);
process.exit(0);
