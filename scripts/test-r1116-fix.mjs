// 第一一六轮 FIX（2026-12-24）：上一轮发现还没修的五处。
//
//   1 家属用药读成患者本人在用：没写主语的分句承接同一句前面的亲属（整类样例在
//     open-language-classes/relative-medication-not-patient.json，这里钉各读法与病历缺项、停药、事实层引文的接线）；
//   2 复诊时限取最紧一档：「不能排除·24 小时」不再被「很可能·48 小时」或门禁里别的评估项盖过，时限只会变紧；
//   3 方剂出处不许出现「《《」「》》」或不成对的书名号（棘轮：读到的出处与数据表一起查）；
//   4 功效栏补充底线（CDSS_HERB_FUNCTION_EXTRA_FLOOR，缺省关）：非调和药写「调和诸药」、三味以上药同一句功效、
//     没有教材原文的药写外用功效；缺省关时结果与改动前一致；
//   5 问过的题答过之后带 questionRounds: 0 重新追问：直接进入辨证，不调出题模型。
// 反证清单见 /var/tmp/r1116/reports/FIX.md。

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { createJiti } from "jiti";
import { answerNonModelRequest } from "./lib/local-model-endpoint.mjs";

const customer = { clientId: "r1116-client", customerId: "r1116-clinic-a" };
const settings = {
  NODE_ENV: "test", CDSS_REQUIRE_API_AUTH: "true", CDSS_API_TOKEN: "synthetic-r1116-access-token",
  CDSS_API_CLIENT_ID: customer.clientId, CDSS_API_CUSTOMER_IDS: customer.customerId,
  CDSS_DEFAULT_CUSTOMER_ID: customer.customerId, CDSS_CUSTOMER_ID: customer.customerId,
  CDSS_CUSTOMER_JIT_ENABLED: "false", CDSS_FOLLOWUP_MEMORY: "true", CDSS_M02_PROCEED_WHEN_SETTLED: "true",
  CASE_SNAPSHOT_ENCRYPTION_KEY: "synthetic-r1116-snapshot-key-0123456789",
  REASONING_CONTRACT_SIGNING_KEY: "synthetic-r1116-reasoning-key-at-least-32-characters",
  AI_TEXT_PROVIDER: "openai-compatible", OPENAI_API_KEY: "synthetic-r1116-model-key",
  OPENAI_BASE_URL: "", OPENAI_MODEL: "deepseek-flash", BAILIAN_QWEN_API_KEY: "synthetic-r1116-qwen-key", BAILIAN_QWEN_BASE_URL: "",
  CDSS_M02_EARLY_FACTS: "false", CDSS_MODEL_CALL_MEMO: "false", CDSS_TEXT_MODEL_ALLOWED_HOSTS: "127.0.0.1",
};
// 本地假模型：只数 POST …/chat/completions，一律回 500（走服务端兜底题），见 lib/local-model-endpoint.mjs。
let modelCalls = 0;
const stub = createServer(async (req, res) => {
  if (await answerNonModelRequest(req, res)) return;
  modelCalls += 1;
  for await (const chunk of req) void chunk;
  res.writeHead(400, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: { message: "stub" } }));
});
await new Promise((resolve) => stub.listen(0, "127.0.0.1", resolve));
settings.OPENAI_BASE_URL = settings.BAILIAN_QWEN_BASE_URL = `http://127.0.0.1:${stub.address().port}/v1`;
Object.assign(process.env, settings);
delete process.env.CDSS_STAGE_RESULT_STORE_PATH;
delete process.env.CDSS_HERB_FUNCTION_EXTRA_FLOOR;

const jiti = createJiti(import.meta.url, {
  alias: {
    "@": `${process.cwd()}/src`,
    "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js`,
  },
});

let cases = 0;
const check = async (name, run) => {
  cases += 1;
  try {
    await run();
    console.log(`✓ ${name}`);
  } catch (error) {
    console.error(`✗ ${name}\n  ${error instanceof Error ? error.stack || error.message : String(error)}`);
    process.exitCode = 1;
  }
};
const quiet = async (run) => {
  const saved = [console.warn, console.info, console.error, console.log];
  console.warn = console.info = console.log = console.error = () => {};
  try { return await run(); } finally { [console.warn, console.info, console.error, console.log] = saved; }
};

const polarity = await jiti.import("../src/lib/clinical-polarity.ts");
const safety = await jiti.import("../src/lib/diagnosis-safety.ts");
const types = await jiti.import("../src/lib/diagnosis-types.ts");
const facts = await jiti.import("../src/lib/clinical-facts.ts");

const record = (text, patient = { age: 62, sex: "女" }) => types.normalizeCaseStateInput({ patient, chiefComplaint: "头晕", symptoms: { 现病史: text } });

// ─── 1 家属用药 ────────────────────────────────────────────────────────────────
await check("1.1 没有亲属称谓与家族史栏的句子，承接读法一个分句都不改（不会让患者自己的药漏读）", () => {
  const clauses = ["患者头晕3天", "长期服用阿司匹林", "伴心慌", "既往房颤", "现服华法林", "血压控制可", "自行停药", "本次就诊", "母乳喂养", "大姨妈推迟",
    "口服二甲双胍片", "否认过敏史", "家里照顾", "体健"];
  for (let seed = 0; seed < 400; seed += 1) {
    const sample = Array.from({ length: 1 + (seed % 5) }, (_, index) => clauses[(seed * 7 + index * 3) % clauses.length]);
    assert.deepEqual(polarity.relativeOwnedClauses(sample), sample.map(() => false), sample.join("，"));
  }
});

await check("1.2 家属的药不进「缺剂量频次」缺项；患者本人的照出", () => {
  const family = safety.evaluateSafetyGate(record("父亲患高血压，长期口服硝苯地平。"));
  assert.ok(!family.missingItems.some((item) => item.includes("当前用药但缺少")), family.missingItems.join("；"));
  const own = safety.evaluateSafetyGate(record("患高血压，长期口服硝苯地平。"));
  assert.ok(own.missingItems.some((item) => item.includes("当前用药但缺少")), "前提：本人的药仍要剂量频次");
});

await check("1.3 家属的自行停药、免疫抑制剂不写进患者的注意事项读法", () => {
  assert.equal(polarity.selfDiscontinuedMedication("父亲患高血压，长期服药，3月前自行停药。"), undefined);
  assert.ok(polarity.selfDiscontinuedMedication("患高血压，长期服药，3月前自行停药。"), "前提：本人停药认得出");
  assert.equal(polarity.selfDiscontinuedMedication("父亲患高血压，未规律服药。"), undefined);
  assert.ok(polarity.selfDiscontinuedMedication("患高血压，未规律服药。"), "前提：本人未规律服药认得出");
  assert.equal(polarity.selfDiscontinuedMedication("父亲高血压未规律服药。"), undefined);
  assert.ok(polarity.selfDiscontinuedMedication("高血压未规律服药。"), "前提：同一小句写病名与未规律服药认得出");
  assert.deepEqual(polarity.recordedSystemicTherapyClasses("母亲患肾病综合征，服用激素治疗。"), []);
  assert.deepEqual(polarity.recordedSystemicTherapyClasses("患肾病综合征，服用激素治疗。"), ["激素"]);
  assert.deepEqual(polarity.formallyAdministeredMedicationMentions("父亲患房颤，口服利伐沙班。"), []);
  assert.deepEqual(polarity.formallyAdministeredMedicationMentions("患房颤，口服利伐沙班。"), ["利伐沙班"]);
});

await check("1.4 事实层引文里的家属用药不立抗凝边界（与正文读法同一谓词）", () => {
  const source = "母亲房颤，服华法林。";
  assert.equal(safety.currentMedicationQuoteName(source, "服华法林", "medication-anticoagulant"), undefined);
  assert.equal(safety.currentMedicationQuoteName("患者房颤，服华法林。", "服华法林", "medication-anticoagulant"), "华法林");
});

await check("1.5 在用药说明书那一处用同一个谓词，不再自带一份", () => {
  // 读药名的函数在合并 L3 后搬到了 in-use-medicines.server.ts（说明书一节与核对规则共用）；两处都不得再自带一份主语承接。
  const source = readFileSync("src/lib/in-use-medicines.server.ts", "utf8");
  assert.match(source, /const other = relativeSubjectAt\(text, at\);/);
  // 通用的「最近称谓」读法会把代述、陪同的家属也判成他人在用（患者在用的药漏读，test:r1066-safety S32），这一处不得再用。
  assert.doesNotMatch(source, /clinicalAssertionSubjectAt/);
  for (const file of ["src/lib/in-use-medicines.server.ts", "src/lib/in-use-medicine-labels.server.ts"]) assert.doesNotMatch(readFileSync(file, "utf8"), /function takenByRelative/);
});

await check("1.5b 代述、陪同、按家属说明的药是患者在用的；紧跟亲属的自己、自行、自服指亲属", () => {
  const at = (text) => text.search(/归脾丸|氨氯地平|阿司匹林|华法林|布洛芬/u);
  for (const text of ["氨氯地平按家属说明每日1次", "丈夫陪同就诊时诉长期服用阿司匹林", "家属代诉患者长期服用华法林", "患儿母亲自行给患儿服用布洛芬", "母亲自己吃的降压药给患者吃了氨氯地平"]) {
    assert.equal(polarity.relativeSubjectAt(text, at(text)), false, text);
  }
  for (const text of ["母亲自服归脾丸", "母亲自行服用归脾丸", "母亲自己有高血压，长期吃氨氯地平"]) assert.equal(polarity.relativeSubjectAt(text, at(text)), true, text);
});

await check("1.6 位置读法按句切：上一句的亲属不带到下一句，句号后的药仍是患者的", () => {
  const text = "父亲患高血压。长期口服硝苯地平。";
  assert.equal(polarity.relativeSubjectAt(text, text.indexOf("硝苯")), false);
  const same = "父亲患高血压，长期口服硝苯地平。";
  assert.equal(polarity.relativeSubjectAt(same, same.indexOf("硝苯")), true);
});

// ─── 2 复诊时限取最紧 ──────────────────────────────────────────────────────────
const RANK = ["immediately", "today", "within_24h", "within_48h", "within_3d", "within_2w", "before_medicine"];
const withFacts = (state, value) => ({ ...state, clinicalFacts: value });
const item = (condition, plausibility, quote, timeWindow) => ({ condition, plausibility, evidenceQuotes: [quote], ...(timeWindow ? { timeWindow } : {}) });
const disposition = (mustNotMiss, redFlags = []) => ({ semanticStatus: "checked", reviewStatus: "single_pass", redFlags, disposition: { setting: "urgent_specialist", mustNotMiss } });
const TEXT = "右上腹不适1月，间断发热，体重下降，睡眠一般。";
const liver = () => record(TEXT, { age: 50, sex: "男" });
const target = (value, state = liver()) => safety.priorityEvaluationFollowupTarget(withFacts(state, value));

await check("2.1 很可能·48 小时 与 不能排除·24 小时并存 → 24 小时，且点名定出这个时限的那一项", () => {
  const result = target(disposition([item("胆囊炎", "likely", "右上腹不适1月", "within_48h"), item("肝脓肿", "possible", "间断发热", "within_24h")]));
  assert.equal(result?.window, "within_24h");
  assert.match(result.focus, /肝脓肿/);
  assert.match(result.focus, /胆囊炎/);
});

await check("2.2 很可能那一项没给时限、只有不能排除给了 24 小时 → 24 小时", () => {
  const result = target(disposition([item("胆囊炎", "likely", "右上腹不适1月"), item("肝脓肿", "possible", "间断发热", "within_24h")]));
  assert.equal(result?.window, "within_24h");
});

await check("2.3 很可能的时限本来就最紧 → 时限与点名都和原来一样", () => {
  const result = target(disposition([item("胆囊炎", "likely", "右上腹不适1月", "within_24h"), item("肝脓肿", "possible", "间断发热", "within_48h")]));
  assert.equal(result?.window, "within_24h");
  assert.equal(result.focus, "胆囊炎");
});

await check("2.4 处置项被滤掉（只有不能排除），门禁里另有更松的评估项 → 仍取 24 小时，两边要排除的都写", () => {
  const state = record("持续腹胀2月，间断发热。", { age: 50, sex: "男" });
  const gateOnly = safety.priorityEvaluationFollowupTarget(state);
  assert.ok(gateOnly && RANK.indexOf(gateOnly.window) > RANK.indexOf("within_24h"), `前提：门禁本身给的比 24 小时松：${JSON.stringify(gateOnly)}`);
  const result = safety.priorityEvaluationFollowupTarget(withFacts(state, disposition([item("肝脓肿", "possible", "间断发热", "within_24h")])));
  assert.equal(result?.window, "within_24h");
  assert.match(result.focus, /肝脓肿/);
});

await check("2.5 妊娠的独立边界（3 天内）遇到事实层 24 小时 → 24 小时", () => {
  const state = types.normalizeCaseStateInput({ patient: { age: 28, sex: "女" }, chiefComplaint: "右上腹不适1周", symptoms: { 现病史: "妊娠12周，右上腹不适1周，间断发热。" } });
  const result = safety.priorityEvaluationFollowupTarget(withFacts(state, disposition([item("胆囊炎", "possible", "间断发热", "within_24h")])));
  assert.ok(result && RANK.indexOf(result.window) <= RANK.indexOf("within_24h"), JSON.stringify(result));
});

await check("2.6 时限只会变紧：门禁已是 24 小时的，事实层给 2 周不放宽", () => {
  const state = record("发现血糖增高4小时。随机血糖21.0 mmol/L，尿酮体(++)。", { age: 44, sex: "男" });
  const before = safety.priorityEvaluationFollowupTarget(state);
  assert.equal(before?.window, "within_24h");
  const after = safety.priorityEvaluationFollowupTarget(withFacts(state, disposition([item("甲状腺功能异常", "possible", "发现血糖增高4小时", "within_2w")])));
  assert.equal(after?.window, "within_24h");
  assert.equal(after?.pathway, before?.pathway);
});

await check("2.7 组合扫：任意两项（可能性×时限）并存时，复诊时限不松于任何一项给出的 24/48 小时", () => {
  const windows = [undefined, "within_24h", "within_48h", "within_3d", "within_2w"];
  const states = [liver(), record("右上腹胀痛持续加重3天，间断发热。", { age: 50, sex: "男" })];
  const quotes = [["右上腹不适1月", "间断发热"], ["右上腹胀痛持续加重3天", "间断发热"]];
  let checked = 0;
  for (const [stateIndex, state] of states.entries()) {
    for (const first of ["likely", "possible"]) for (const second of ["likely", "possible"]) {
      for (const a of windows) for (const b of windows) {
        const value = disposition([item("胆囊炎", first, quotes[stateIndex][0], a), item("肝脓肿", second, quotes[stateIndex][1], b)]);
        const result = safety.priorityEvaluationFollowupTarget(withFacts(state, value));
        const given = [a, b].filter((window) => window === "within_24h" || window === "within_48h");
        for (const window of given) {
          assert.ok(result && RANK.indexOf(result.window) <= RANK.indexOf(window), `${first}/${a} + ${second}/${b}（${stateIndex}）→ ${JSON.stringify(result)}`);
          checked += 1;
        }
      }
    }
  }
  assert.ok(checked >= 160, String(checked));
});

await check("2.9 很可能·2 周 与 不能排除·3 天并存（事实层单独那条只管 24/48 小时）→ 处置项按 3 天", () => {
  const result = target(disposition([item("胆囊炎", "likely", "右上腹不适1月", "within_2w"), item("肝脓肿", "possible", "间断发热", "within_3d")]));
  assert.equal(result?.window, "within_3d", JSON.stringify(result));
  assert.match(result.focus, /肝脓肿/);
});

await check("2.10 门禁项 24 小时、事实层 48 小时 → 仍是 24 小时（比较只取更紧的一方）", () => {
  const state = record("发现血糖增高4小时。随机血糖21.0 mmol/L，尿酮体(++)。", { age: 44, sex: "男" });
  const result = safety.priorityEvaluationFollowupTarget(withFacts(state, disposition([item("甲状腺功能异常", "possible", "发现血糖增高4小时", "within_48h")])));
  assert.equal(result?.window, "within_24h");
  assert.equal(result?.pathway, "hyperglycemic_ketosis");
});

await check("2.8 处置去向读法点名与时限出自同一项", () => {
  const value = facts.parseClinicalFacts({ redFlags: [], disposition: { setting: "urgent_specialist", mustNotMiss: [
    { condition: "胆囊炎", plausibility: "likely", evidenceQuotes: ["右上腹不适1月"], timeWindow: "within_2w" },
    { condition: "需排除肝脓肿", plausibility: "possible", evidenceQuotes: ["间断发热"], timeWindow: "within_24h" },
  ] } });
  const read = facts.dispositionPriorityTargetFromFacts(value, TEXT);
  assert.equal(read.window, "within_24h");
  assert.equal(read.windowCondition, "肝脓肿");
});

// ─── 3 出处书名号 ─────────────────────────────────────────────────────────────
const { repairedBookTitleMarks } = await jiti.import("../src/lib/book-title-marks.ts");
const balancedTitle = (value) => {
  if (/《《|》》/u.test(value)) return false;
  let depth = 0;
  for (const ch of value) {
    if (ch === "《") depth += 1;
    else if (ch === "》") { depth -= 1; if (depth < 0) return false; }
  }
  return depth === 0;
};
const SOURCE_KEYS = /^(?:source|sources|sourceBook|sourceTitle|book|bookName|sourceName|formulaSource|originalSource|canonicalBook|出处|citation|sourceLabel)$/u;
function dataFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? dataFiles(`${dir}/${entry.name}`) : [`${dir}/${entry.name}`]);
}
function badSources(value, key, out, repair) {
  if (typeof value === "string") {
    if (SOURCE_KEYS.test(key) && /[《》]/u.test(value) && !balancedTitle(repair ? repairedBookTitleMarks(value) : value)) out.push(value);
    return;
  }
  if (Array.isArray(value)) value.forEach((entry) => badSources(entry, key, out, repair));
  else if (value && typeof value === "object") for (const [next, entry] of Object.entries(value)) badSources(entry, next, out, repair);
}

await check("3.1 数据表里的出处字段成对、不连打书名号（方剂总表读时按修正表改）", () => {
  let scanned = 0;
  for (const file of dataFiles("src/data")) {
    if (!/\.jsonl?$/u.test(file) || statSync(file).size > 60e6 || file.endsWith("formula-source-title-repairs.source.json")) continue;
    const text = readFileSync(file, "utf8");
    if (text.startsWith("version https://git-lfs")) continue;
    const found = [];
    const repair = file.endsWith("/tcm-formula-sources.json");
    if (file.endsWith(".json")) badSources(JSON.parse(text), "", found, repair);
    else text.split("\n").filter(Boolean).forEach((line) => badSources(JSON.parse(line), "", found, repair));
    assert.deepEqual(found.slice(0, 5), [], file);
    scanned += 1;
  }
  assert.ok(scanned > 100, `只扫到 ${scanned} 个数据文件`);
});

await check("3.2 修正表每一条都对得上上游原串，改后成对；连打两遍收成一个，没登记的照原样", () => {
  const { repairs } = JSON.parse(readFileSync("src/data/formula-source-title-repairs.source.json", "utf8"));
  const sources = JSON.parse(readFileSync("src/data/tcm-formula-sources.json", "utf8")).formulas;
  const present = new Set(Object.values(sources).flatMap((rows) => rows.map((row) => row.source)));
  for (const { from, to } of repairs) {
    assert.ok(present.has(from), `上游没有这条：${from}`);
    assert.ok(balancedTitle(to), to);
    assert.equal(repairedBookTitleMarks(from), to);
  }
  assert.equal(repairedBookTitleMarks("《《金匮要略》》"), "《金匮要略》");
  assert.equal(repairedBookTitleMarks("《千金翼方》卷十八。"), "《千金翼方》卷十八。");
});

await check("3.3 运行时读到的出处也成对（目录总表、教材出处表）", async () => {
  const provenance = await jiti.import("../src/lib/tcm-formula-provenance.ts");
  assert.equal(provenance.textbookFormulaOriginalSource("乌头汤", ["麻黄", "芍药", "黄芪", "甘草", "川乌"]), "《金匮要略》");
});

// ─── 4 功效栏补充底线 ──────────────────────────────────────────────────────────
const herbs = await jiti.import("../src/lib/herb-function-display-source.ts");
const herb = (name, fn, role = "臣") => ({ name, function: fn, role, targetPathogenesis: "心脾两虚", prescriptionRole: "" });
const projection = (list) => herbs.projectGroundedHerbFunctions(
  { overview: { primarySyndrome: "心脾两虚证" }, therapy: { overallMethod: "益气健脾，养血安神" }, formula: { candidates: [{ name: "归脾汤加减", herbs: list, formulaAnalysis: "" }] } },
  { sex: "男", ageYears: 45, recordText: "患者性别：男\n患者年龄：45岁\n心悸失眠" });
const functions = (list) => Object.fromEntries(projection(list).formula.candidates[0].herbs.map((entry) => [entry.name, entry.function]));
const harmonizers = () => [herb("茯苓", "健脾渗湿，调和诸药", "使"), herb("五味子", "敛阴固涩，调和诸药", "使"), herb("炙甘草", "益气补中，调和诸药", "使"), herb("大枣", "补中益气，调和诸药", "使")];
const same = () => [herb("党参", "健脾益气"), herb("黄芪", "健脾益气"), herb("白术", "健脾益气")];

await check("4.1 开关缺省关：非调和药的「调和诸药」、三味同句照原样（与改动前一致）", () => {
  assert.equal(herbs.herbFunctionExtraFloorEnabled(), false);
  const off = functions(harmonizers());
  assert.equal(off["五味子"], "敛阴固涩，调和诸药");
  assert.deepEqual(Object.values(functions(same())), ["健脾益气", "健脾益气", "健脾益气"]);
});

await check("4.2 开启：茯苓、五味子写不出「调和诸药」，甘草、大枣照写", () => {
  process.env.CDSS_HERB_FUNCTION_EXTRA_FLOOR = "on";
  try {
    const on = functions(harmonizers());
    assert.doesNotMatch(on["茯苓"], /调和/);
    assert.doesNotMatch(on["五味子"], /调和/);
    assert.match(on["炙甘草"], /调和诸药/);
    assert.match(on["大枣"], /调和诸药/);
  } finally { delete process.env.CDSS_HERB_FUNCTION_EXTRA_FLOOR; }
});

await check("4.3 开启：三味以上同一句功效改按各药的教材原句；两味同句不动；教材本身相同的照实保留；再投影一次不变", () => {
  process.env.CDSS_HERB_FUNCTION_EXTRA_FLOOR = "on";
  try {
    const on = functions(same());
    assert.equal(new Set(Object.values(on)).size, 3, JSON.stringify(on));
    assert.deepEqual(Object.values(functions(same().slice(0, 2))), ["健脾益气", "健脾益气"]);
    const heat = [herb("黄芩", "清热燥湿"), herb("黄连", "清热燥湿"), herb("黄柏", "清热燥湿")];
    assert.deepEqual(Object.values(functions(heat)), ["清热燥湿", "清热燥湿", "清热燥湿"]);
    const once = projection(same());
    assert.deepEqual(projection(structuredClone(once.formula.candidates[0].herbs)), once);
  } finally { delete process.env.CDSS_HERB_FUNCTION_EXTRA_FLOOR; }
});

await check("4.4 开启：没有教材原文的药，模型小句里的外用功效与不该有的「调和诸药」不留", () => {
  const unknown = () => [herb("本地草药甲", "活血止痛，外用消风祛斑，调和诸药")];
  assert.match(functions(unknown())["本地草药甲"], /活血止痛/);
  process.env.CDSS_HERB_FUNCTION_EXTRA_FLOOR = "on";
  try {
    const on = herbs.selectGroundedHerbFunction({ name: "本地草药甲", role: "臣", target: "瘀血", therapy: "活血化瘀", modelText: "活血止痛，外用消风祛斑，调和诸药" });
    assert.doesNotMatch(on.text, /外用|调和/);
    assert.match(on.text, /活血止痛/);
    // 外用小句排在前面、别的都对不上时，缺省取第一条：开启后不许取到它。
    const first = herbs.selectGroundedHerbFunction({ name: "本地草药甲", role: "臣", target: "肾虚", therapy: "补肾", modelText: "外用消风祛斑，养护经络" });
    assert.equal(first.text, "养护经络");
  } finally { delete process.env.CDSS_HERB_FUNCTION_EXTRA_FLOOR; }
});

await check("4.5 开启：男性的安胎调经、内服方的外用功效照旧写不出（已有底线，一起钉住）", () => {
  process.env.CDSS_HERB_FUNCTION_EXTRA_FLOOR = "on";
  try {
    const on = functions([herb("黄芩", "清热安胎"), herb("当归", "补血活血，调经止痛"), herb("补骨脂", "温肾助阳，外用消风祛斑")]);
    assert.doesNotMatch(Object.values(on).join("；"), /安胎|调经|外用/);
  } finally { delete process.env.CDSS_HERB_FUNCTION_EXTRA_FLOOR; }
});

// ─── 5 答过后带 questionRounds: 0 重新追问 ────────────────────────────────────
const memory = await jiti.import("../src/lib/case-followup-memory.server.ts");
const request = await jiti.import("../src/lib/diagnosis-request.ts");
const contract = await jiti.import("../src/lib/m02-question-contract.ts");
const route = await jiti.import("../src/app/api/diagnosis/question/route.ts");

const QUESTION = "发热时是有汗还是无汗？";
const base = (extra = {}) => ({
  id: "r1116-synthetic-0001", phase: "question", questionRounds: 0, patient: { sex: "男", age: 20 }, chiefComplaint: "发热3天",
  symptoms: { 现病史: "患者3天前受凉后发热，恶风，头痛。", 既往史: "体健" }, ...extra,
});
const answered = (raw, question = QUESTION, answer = "有汗出") => ({
  ...raw, conversation: [{ role: "assistant", content: question }, { role: "user", content: answer }],
});
const apiRequest = (state, name = "question") => new Request(`http://localhost/api/diagnosis/${name}`, {
  method: "POST",
  headers: { "content-type": "application/json", "x-cdss-api-token": settings.CDSS_API_TOKEN, "x-cdss-customer-id": customer.customerId },
  body: JSON.stringify({ caseState: state }),
});
const read = (state, name) => quiet(() => request.readCustomerBoundCaseStateRequest(apiRequest(state, name)));
const issue = async (questions = [QUESTION], state = base()) => {
  const parsed = await read(state, "question");
  await memory.rememberIssuedFollowupQuestions(parsed.followupMemory, questions);
};
/** 发起一次追问请求，返回判定与打到假模型上的次数。 */
async function ask(state) {
  const before = modelCalls;
  const response = await quiet(() => route.POST(apiRequest(state)));
  const text = await quiet(() => response.text());
  const content = text.split("\n").filter(Boolean).map((line) => JSON.parse(line).content || "").join("");
  // 预先计算走回环地址（本进程没有监听），不打到假模型上；等在途的后台调用落定。
  await new Promise((resolve) => setTimeout(resolve, 300));
  return { status: response.status, plan: contract.parseM02PlanFromContent(content), modelCalls: modelCalls - before, content };
}

await check("5.1 问过的题已经答过、病历没改：带 questionRounds: 0 再追问 → proceed，出题模型一次都不调", async () => {
  memory.resetFollowupMemoryForTests();
  await issue();
  await read(answered(base()), "diagnose");
  for (const rerun of [base(), answered(base())]) {
    const result = await ask(rerun);
    assert.equal(result.status, 200);
    assert.equal(result.plan?.decision, "proceed", result.content.slice(0, 300));
    assert.equal(result.modelCalls, 0, "不该调模型");
  }
});

await check("5.2 对照：回答还是第一次到（此前没记过）→ 照原路出题（模型调得到）", async () => {
  memory.resetFollowupMemoryForTests();
  await issue();
  const result = await ask(answered(base()));
  assert.ok(result.modelCalls > 0, "首次带回答应照原路");
});

await check("5.3 对照：问过两题只答过一题、或病历改过 → 照原路", async () => {
  memory.resetFollowupMemoryForTests();
  await issue([QUESTION, "口渴想喝热水还是冷水？"]);
  await read(answered(base()), "diagnose");
  assert.ok((await ask(base())).modelCalls > 0, "还有没答的题");
  memory.resetFollowupMemoryForTests();
  await issue();
  await read(answered(base()), "diagnose");
  const edited = base({ symptoms: { 现病史: "患者3天前受凉后发热，恶风，头痛，今晨又咽痛。", 既往史: "体健" } });
  assert.ok((await ask(edited)).modelCalls > 0, "病历改过");
});

await check("5.4 对照：不开「无需追问可直接返回」时行为不变（仍走出题）", async () => {
  memory.resetFollowupMemoryForTests();
  await issue();
  await read(answered(base()), "diagnose");
  process.env.CDSS_M02_PROCEED_WHEN_SETTLED = "false";
  try {
    assert.ok((await ask(base())).modelCalls > 0);
  } finally { process.env.CDSS_M02_PROCEED_WHEN_SETTLED = "true"; }
});

stub.close();
console.log(process.exitCode ? "r1116-fix FAILED" : `r1116-fix: ${cases} checks passed`);
process.exit(process.exitCode || 0);
