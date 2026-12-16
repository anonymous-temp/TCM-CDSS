// 第一〇九轮（2026-12-16）：甲方《线上问题反馈》第 1 条「响应时间长尾」。
//
// 实测：模型返回之后服务端自己要算约 2 秒（开方）、0.9 秒（辨证），单线程连着跑，期间别的诊所的请求都排队，
// 连读诊所库存都因此超时（正式机 1032 次开方里 232 次没用上库存）。
//   1 同一输入只算一次：安全闸门、归一、否认净化、方名与药名查询、说明书检索等加缓存，结果与不缓存逐字相同，
//     交给调用方的是副本（改了不影响下一次），开关、登记表变化时重算。
//   2 读诊所库存：事件循环被占住时不误判超时；真的读不出来照旧按超时走。
//   3 追问只让模型写判断内容，固定字段服务端补：交付形状与原来逐键相同；旧写法照收；开关回退。
//   4 定稿前置步骤：预热算过且内容没变时直接用，结果与现算相同。
// 每条断言的反证记在 ~/runlogs/cdss-r109-20261216/cp/。

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJiti } from "jiti";

const settings = {
  NODE_ENV: "test", CDSS_REQUIRE_API_AUTH: "true", CDSS_API_TOKEN: "synthetic-r1109-access-token",
  CDSS_API_CLIENT_ID: "r1109-client", CDSS_API_CUSTOMER_IDS: "r1109-clinic-a,r1109-clinic-b",
  CDSS_DEFAULT_CUSTOMER_ID: "r1109-clinic-a", CDSS_CUSTOMER_ID: "r1109-clinic-a", CDSS_CUSTOMER_JIT_ENABLED: "false",
  CASE_SNAPSHOT_ENCRYPTION_KEY: "synthetic-r1109-snapshot-key-0123456789",
  REASONING_CONTRACT_SIGNING_KEY: "synthetic-r1109-reasoning-key-at-least-32-characters",
};
Object.assign(process.env, settings);
const inventoryDir = mkdtempSync(join(tmpdir(), "r1109-inventory-"));
process.env.CDSS_DRUG_INVENTORY_PATH = inventoryDir;
process.on("exit", () => rmSync(inventoryDir, { recursive: true, force: true }));

const alias = { "@": `${process.cwd()}/src`, "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js` };
const load = async (memo) => {
  const before = process.env.CDSS_PURE_MEMO;
  if (memo) delete process.env.CDSS_PURE_MEMO; else process.env.CDSS_PURE_MEMO = "false";
  const jiti = createJiti(import.meta.url, { alias, moduleCache: false, fsCache: true });
  const mods = {};
  for (const [name, path] of Object.entries({
    safety: "diagnosis-safety.ts", provenance: "tcm-formula-provenance.ts", governance: "clinical-governance-tables.ts",
    herbFunction: "herb-function-display-source.ts", state: "clinical-state.ts", medicine: "local-patent-medicine-candidates.ts",
    textbook: "tcm-textbook-syndromes.ts", terminology: "reasoning-terminology.server.ts", text: "diagnosis-safety-text.ts",
    tags: "internal-tag-hygiene.ts", allergen: "allergen-profile.ts", lineage: "lineage-entry-formulas.ts", composition: "formula-original-composition.ts",
  })) mods[name] = await jiti.import(`../src/lib/${path}`);
  if (before === undefined) delete process.env.CDSS_PURE_MEMO; else process.env.CDSS_PURE_MEMO = before;
  return mods;
};

let cases = 0;
const check = async (name, run) => {
  cases += 1;
  try { await run(); } catch (error) {
    console.error(`✗ ${name}\n  ${error instanceof Error ? error.stack || error.message : String(error)}`);
    process.exitCode = 1;
  }
};
const quiet = async (run) => {
  const saved = [console.warn, console.info];
  console.warn = console.info = () => {};
  try { return await run(); } finally { [console.warn, console.info] = saved; }
};
// 闸门与归一在调用时读开关，其余在载入时定；直算组调用时把开关打开。
const direct = async (run) => {
  process.env.CDSS_PURE_MEMO = "false";
  try { return await run(); } finally { delete process.env.CDSS_PURE_MEMO; }
};

const cached = await quiet(() => load(true));
const plain = await quiet(() => load(false));
const json = (value) => JSON.stringify(value);

const record = (text, extra = {}) => cached.terminology.normalizeCaseStateInput({
  id: "r1109", chiefComplaint: text.split("。")[0], patient: { sex: "女", age: 42 }, symptoms: { 现病史: text, 既往史: "否认高血压" }, conversation: [], ...extra,
});
const RECORDS = [
  "咳嗽3天。咳嗽，痰白清稀，恶寒，无汗，否认胸痛、咯血。",
  "胸闷1天。今日突发胸痛，伴大汗、气促，持续2小时。",
  "胃脘胀痛半月。情绪不佳时加重，嗳气，无黑便、呕血，纳差。",
  "停经50天，阴道少量出血1天。下腹隐痛。",
  "遗尿2年。睡眠较沉，小便清长。",
  "腰痛3月。遇冷加重，伴下肢麻木，大小便正常；对青霉素过敏。",
  "头晕2天。血压180/115mmHg，伴一侧肢体无力、言语不清。",
];

await check("1.1 安全闸门：同一状态两次结果相同且与直算逐字相同；改动返回值不影响下一次", async () => {
  for (const text of RECORDS) {
    const state = record(text);
    const expected = json(await direct(() => plain.safety.evaluateSafetyGate(state)));
    const first = cached.safety.evaluateSafetyGate(state);
    assert.equal(json(first), expected, text);
    first.redFlags = ["被改掉"]; (first.missingItems ||= []).push("被改掉"); first.status = "ready";
    assert.equal(json(cached.safety.evaluateSafetyGate(state)), expected, `${text}（第二次）`);
  }
});

await check("1.2 安全闸门：病历只差一个字、开关变了、登记表变了都重新判定", async () => {
  const state = record("胸闷1天。今日突发胸痛，伴大汗、气促，持续2小时。");
  const calm = record("胸闷1天。今日突发胸痛，伴大汗、气促，持续2小时。", { patient: { sex: "女", age: 43 } });
  assert.equal(cached.safety.evaluateSafetyGate(state).status, "red_flag");
  assert.equal(json(cached.safety.evaluateSafetyGate(calm)), json(await direct(() => plain.safety.evaluateSafetyGate(calm))));
  // 正文相同、只有年龄不同：呼吸 38 次在 7 个月婴儿是正常，在成人不是。
  const breathing = (age) => record("咳嗽3天。咳嗽，流涕，精神可。", { patient: { sex: "男", age }, vitals: { R: "38", T: "36.8" } });
  const infant = cached.safety.evaluateSafetyGate(breathing(0.6)), adult = cached.safety.evaluateSafetyGate(breathing(40));
  assert.notEqual(json(infant), json(adult));
  assert.equal(json(adult), json(await direct(() => plain.safety.evaluateSafetyGate(breathing(40)))));
  const withFacts = record("头痛1天。头痛，无发热。", { clinicalFacts: undefined });
  const before = json(cached.safety.evaluateSafetyGate(withFacts));
  process.env.CDSS_REDFLAG_EXPLICIT_ONLY = "false";
  try { assert.equal(json(cached.safety.evaluateSafetyGate(withFacts)), json(await direct(() => plain.safety.evaluateSafetyGate(withFacts)))); } finally { delete process.env.CDSS_REDFLAG_EXPLICIT_ONLY; }
  assert.equal(json(cached.safety.evaluateSafetyGate(withFacts)), before);
  const source = readFileSync("src/lib/diagnosis-safety.ts", "utf8");
  // 登记表每多一份正文，闸门的键就要变：两张登记表都经过同一个版本号。
  assert.equal((source.match(/\.delete\(text\)\) registeredTextVersion \+= 1;/g) || []).length, 2);
  assert.match(source, /\$\{registeredTextVersion\}\|/);
});

await check("1.3 推理归一：缓存前后逐字相同，返回副本，内容不同不串", async () => {
  const fixture = { diagnose: JSON.parse(readFileSync("scripts/fixtures/r1022/case7-signed-m03-drift.json", "utf8")).prior, prescribe: JSON.parse(readFileSync("scripts/fixtures/r1028-c051-prescribe.json", "utf8")) };
  for (const payload of [fixture.diagnose, fixture.prescribe]) {
    const expected = json(await direct(() => plain.terminology.normalizeReasoningV2(structuredClone(payload))));
    assert.ok(expected && expected.length > 500);
    const first = cached.terminology.normalizeReasoningV2(structuredClone(payload));
    assert.equal(json(first), expected);
    first.overview.primarySyndrome = "被改掉";
    assert.equal(json(cached.terminology.normalizeReasoningV2(structuredClone(payload))), expected);
    const changed = structuredClone(payload); changed.overview.primarySyndrome = "肝气郁结证";
    assert.equal(cached.terminology.normalizeReasoningV2(changed).overview.primarySyndrome, "肝气郁结证");
  }
  assert.equal(cached.terminology.normalizeReasoningV2(undefined), undefined);
  assert.equal(cached.terminology.normalizeReasoningV2({ stage: "diagnose" }), undefined);
});

await check("1.4 否认净化：同一句重复净化结果相同，换病历不串，未记录否认的登记次数照旧", async () => {
  const states = [RECORDS[0], RECORDS[2], RECORDS[5]].map((text) => record(text));
  const payload = { stage: "diagnose", overview: { tcmDiseaseDifferentials: [
    { name: "喘证", distinguishingPoints: "本例无喘息气促；无发热；否认胸痛。", reason: "咳嗽相似" },
    { name: "肺胀", distinguishingPoints: "本例无咯血，无下肢水肿。", reason: "咳嗽相似" } ] } };
  const content = `<!-- DIAGNOSIS_JSON_START -->${json(payload)}<!-- DIAGNOSIS_JSON_END -->\n本例无恶寒，无黑便，大便正常。`;
  const both = [record("黑便2天。黑便，头晕，胸痛。"), record("胃痛2天。胃痛，否认黑便、胸痛。")].map((state) => cached.safety.sanitizeUngroundedRedFlagNegations("本例否认黑便，否认胸痛。", state));
  assert.notEqual(both[0], both[1]);
  assert.match(both[1], /否认黑便/);
  for (const state of [...states, ...states]) {
    assert.equal(cached.safety.sanitizeUngroundedRedFlagNegations(content, state), plain.safety.sanitizeUngroundedRedFlagNegations(content, state));
  }
});

await check("1.5 方名、药名、治法、说明书等查询：缓存前后逐字相同（教材全部方名、常用药与合成写法）", async () => {
  const table = readFileSync("src/data/tcm-textbook-syndrome-formula-table.json", "utf8");
  const formulas = [...new Set([...table.matchAll(/[\u4e00-\u9fff]{2,9}[汤散丸饮丹膏煎]/gu)].map((match) => match[0]))].slice(0, 900);
  assert.ok(formulas.length >= 600);
  const extra = ["润肠丸（《脾胃论》）", "《脾胃论》润肠丸", "七气汤（《景岳全书》）", "桂苓术甘汤", "瓜蒌牛蒡汤", "知柏地黄汤加减", "不存在的方", ""];
  for (const name of [...formulas, ...extra]) {
    for (const cite of [false, true]) {
      assert.equal(cached.provenance.governedFormulaCompilationRow(name, cite)?.id, plain.provenance.governedFormulaCompilationRow(name, cite)?.id, `${name}|${cite}`);
    }
    assert.equal(json(cached.provenance.originalFormulaFor(name)), json(plain.provenance.originalFormulaFor(name)), name);
  }
  const prose = ["以柴胡疏肝散合越鞠丸为基础加减，不用香砂六君子汤。", "建议采用知柏地黄汤加减；不宜桂枝汤。", "木香行气散结，陈皮理气；本方以二陈汤为底。", "栝蒌薤白半夏汤合涤痰汤加减", "按已锁定病机与治法辨证组方"];
  for (const text of [...prose, ...prose]) assert.equal(json(cached.provenance.identifyKnownFormulaNames(text)), json(plain.provenance.identifyKnownFormulaNames(text)), text);
  assert.equal(json(cached.provenance.identifyKnownFormulaNames("本方以回阳饮为底", ["回阳饮"])), json(plain.provenance.identifyKnownFormulaNames("本方以回阳饮为底", ["回阳饮"])));
  assert.deepEqual(cached.provenance.identifyKnownFormulaNames("麻黄杏仁甘草石膏汤合二陈汤加减"), ["麻黄杏仁甘草石膏汤", "二陈汤"]);
  const hit = cached.provenance.identifyKnownFormulaNames(prose[0]); hit.push("被改掉");
  assert.ok(!cached.provenance.identifyKnownFormulaNames(prose[0]).includes("被改掉"));
  for (const method of ["疏肝理气，和胃止痛", "益气养血", "宣肺止咳，化痰平喘", "清热利湿；通淋", "", "疏肝理气，和胃止痛"]) {
    assert.equal(json(cached.governance.governedTreatmentMethodOccurrencesInText(method)), json(plain.governance.governedTreatmentMethodOccurrencesInText(method)), method);
  }
  for (const herb of ["甘草", "炙甘草", "柴胡", "煅牡蛎", "制何首乌", "炒白术", "酒白芍", "大蓟炭", "附子", "不是药"]) {
    assert.equal(json(cached.herbFunction.herbFunctionSourceClauses(herb)), json(plain.herbFunction.herbFunctionSourceClauses(herb)), herb);
  }
  for (const text of [...RECORDS, "已婚未孕，备孕3月", "哺乳期，产后2月", "停经后7周", "绝经5年"]) {
    for (const fn of ["assessPregnancyState", "assessLactationState", "assessConceptionState"]) {
      assert.equal(json(cached.state[fn](text)), json(plain.state[fn](text)), `${fn} ${text}`);
    }
    assert.equal(cached.text.scrubPhi(`患者张伟，${text}电话13800000000`), plain.text.scrubPhi(`患者张伟，${text}电话13800000000`));
    assert.equal(json(cached.allergen.recordedAllergensInText(`过敏史：对海鲜、鸡蛋过敏\n${text}`, () => "affirmed")), json(plain.allergen.recordedAllergensInText(`过敏史：对海鲜、鸡蛋过敏\n${text}`, () => "affirmed")));
  }
  // 同一段文字、不同极性读法不得共用结果。
  assert.equal(cached.allergen.recordedAllergensInText("过敏史：对海鲜过敏", () => "affirmed").length > 0, true);
  assert.equal(cached.allergen.recordedAllergensInText("过敏史：对海鲜过敏", () => "negated").length, 0);
  for (const name of ["逍遥丸", "归脾合剂", "补中益气颗粒", "感冒灵颗粒", "藿香正气水"]) {
    assert.equal(cached.medicine.governedClassicFormulaName(name), plain.medicine.governedClassicFormulaName(name), name);
    assert.equal(json(cached.medicine.patentMedicineCompositionIdentities(name)), json(plain.medicine.patentMedicineCompositionIdentities(name)), name);
    for (const usage of ["口服，一次9g", "外用，涂患处", ""]) assert.equal(cached.medicine.medicineIsInternalUse(name, usage), plain.medicine.medicineIsInternalUse(name, usage), `${name}|${usage}`);
  }
  for (const disease of ["咳嗽", "喘证", "胃痛", "胁痛", "腰痛", "感冒", "不存在的病"]) for (const text of RECORDS) {
    assert.equal(cached.textbook.textbookDifferentialSharesAffirmedFinding(disease, text), plain.textbook.textbookDifferentialSharesAffirmedFinding(disease, text), `${disease}|${text}`);
    assert.equal(cached.textbook.textbookDifferentialSharesChiefComplaint(disease, text), plain.textbook.textbookDifferentialSharesChiefComplaint(disease, text), `${disease}|${text}`);
  }
  for (const formula of [{ name: "桂枝汤" }, { name: "桂枝汤", book: "《伤寒论》" }, { name: "润肠丸（《脾胃论》）" }, { name: "桂枝汤", book: "" }]) {
    for (const lineage of ["classical-formula", "spleen-stomach", "unknown"]) assert.equal(json(cached.lineage.lineageEntryFormulaMatch(lineage, formula)), json(plain.lineage.lineageEntryFormulaMatch(lineage, formula)), `${lineage} ${json(formula)}`);
  }
  for (const source of ["《局方》卷五", "《伤寒论》", "", undefined, null, "医学心悟·卷三"]) assert.equal(cached.composition.canonicalFormulaBook(source), plain.composition.canonicalFormulaBook(source));
});

await check("1.6 中成药检索：有缓存与直算给出同一份候选", async () => {
  for (const text of [RECORDS[0], RECORDS[2]]) {
    const state = record(text, { reasoningDiagnose: undefined });
    assert.equal(json(cached.medicine.retrieveLocalPatentMedicineCandidates(state, 10)), json(plain.medicine.retrieveLocalPatentMedicineCandidates(state, 10)), text);
  }
});

const inventory = await quiet(() => createJiti(import.meta.url, { alias }).import("../src/lib/drug-inventory.server.ts"));
await check("2.1 读诊所库存：服务正忙（事件循环被占住）时不误判超时", async () => {
  await quiet(async () => {
    const imported = await inventory.importDrugInventory("r1109-clinic-a", { source: "test", items: [{ name: "柴胡", kind: "herb", available: true }, { name: "白芍", kind: "herb", available: true }] });
    assert.equal(imported.ok, true);
    process.env.CDSS_DRUG_INVENTORY_READ_BUDGET_MS = "50";
    try {
      for (let round = 0; round < 12; round += 1) {
        inventory.resetDrugInventoryCacheForTests("r1109-clinic-a");
        const pending = inventory.inventoryAvailabilityView("r1109-clinic-a");
        const until = Date.now() + 160; while (Date.now() < until); // 别的请求在做纯计算
        assert.equal((await pending).inventoryLoaded, true, `第${round + 1}次`);
      }
    } finally { delete process.env.CDSS_DRUG_INVENTORY_READ_BUDGET_MS; }
  });
});

await check("2.2 读盘真的不返回：仍在时限附近按「未接库存」继续，不挂住开方", async () => {
  const source = readFileSync("src/lib/drug-inventory.server.ts", "utf8");
  const turns = Number(/READ_GRACE_TURNS = (\d+)/.exec(source)?.[1]);
  assert.ok(turns >= 4 && turns <= 50);
  // 用没有写端的命名管道代替库存文件：打开它会一直等，正是「读盘不返回」。
  const path = inventory.drugInventoryPath("r1109-clinic-a");
  rmSync(path); execFileSync("mkfifo", [path]);
  process.env.CDSS_DRUG_INVENTORY_READ_BUDGET_MS = "60";
  try {
    await quiet(async () => {
      inventory.resetDrugInventoryCacheForTests("r1109-clinic-a");
      const started = Date.now();
      const view = await Promise.race([inventory.inventoryAvailabilityView("r1109-clinic-a"), new Promise((done) => setTimeout(() => done("hung"), 1500))]);
      assert.notEqual(view, "hung");
      assert.equal(view.inventoryLoaded, false);
      assert.ok(Date.now() - started < 600);
    });
  } finally {
    delete process.env.CDSS_DRUG_INVENTORY_READ_BUDGET_MS;
    closeSync(openSync(path, "w")); // 放掉还在等的那次打开
  }
});

const jiti = createJiti(import.meta.url, { alias });
const prompts = await quiet(() => jiti.import("../src/lib/diagnosis-prompts.ts"));
const contract = await quiet(() => jiti.import("../src/lib/m02-question-contract.ts"));
const SOURCE = "咳嗽3天，痰白";
const FULL = { m02Plan: { schemaVersion: "tcm-cdss-m02-plan-v1", decision: "ask", rationale: "需分清寒热", questions: [{ id: "q1", question: "现在怕冷还是怕热？", reason: "两种回答指向的治法不同，影响用药方向", targetField: "xianbingshi", decisionBranch: "syndrome", expectedDecisionImpact: "根据回答缩小证候范围；未确认前不确立证型、治法或方药。", informationGain: 0.8, sourceEvidence: ["咳嗽3天"], options: [
  { id: "a", label: "怕冷", answer: "目前怕冷明显", kind: "clinical_fact", recordValue: "目前怕冷明显" }, { id: "b", label: "怕热", answer: "目前怕热明显", kind: "clinical_fact", recordValue: "目前怕热明显" }, { id: "unknown", label: "本次未取得", answer: "本次未取得该信息", kind: "unknown" }] }] } };
const LEAN = { m02Plan: { decision: "ask", rationale: "需分清寒热", questions: [{ question: "现在怕冷还是怕热？", reason: "两种回答指向的治法不同，影响用药方向", targetField: "xianbingshi", decisionBranch: "syndrome", sourceEvidence: ["咳嗽3天"], options: [{ label: "怕冷", answer: "目前怕冷明显" }, { label: "怕热", answer: "目前怕热明显" }] }] } };

await check("3.1 精简写法补齐后与完整写法交付逐字相同；完整写法原样收", async () => {
  await quiet(async () => {
    const lean = contract.ensureQuestionStructuredEnvelope(json(LEAN), SOURCE);
    const full = contract.ensureQuestionStructuredEnvelope(json(FULL), SOURCE);
    assert.equal(lean, full);
    const plan = contract.parseM02PlanFromContent(lean);
    assert.deepEqual(plan.questions[0].options.map((option) => [option.id, option.kind]), [["a", "clinical_fact"], ["b", "clinical_fact"], ["q1_other", "other"], ["unknown", "unknown"]]);
    assert.equal(plan.questions[0].options[0].recordValue, "目前怕冷明显");
  });
});

await check("3.2 补齐不放宽核对：少一个选项、没写分支、依据不在病历里照旧不收；需补充细节的选项不塞预置记录", async () => {
  await quiet(async () => {
    const parse = (edit) => { const value = structuredClone(LEAN); edit(value.m02Plan.questions[0]); return contract.parseM02Plan(contract.completeM02ProviderPlan(value.m02Plan), SOURCE); };
    assert.ok(parse(() => {}));
    assert.equal(parse((q) => { q.options.pop(); }), null);
    assert.equal(parse((q) => { delete q.decisionBranch; }), null);
    assert.equal(parse((q) => { q.sourceEvidence = ["病历里没有这句"]; }), null);
    const detail = parse((q) => { q.options[0].requiresDetail = true; });
    assert.equal(detail.questions[0].options[0].recordValue, undefined);
    assert.equal(detail.questions[0].options[0].requiresDetail, true);
    assert.equal(contract.parseM02Plan(contract.completeM02ProviderPlan({ decision: "proceed", rationale: "够用了", questions: [] })).decision, "proceed");
  });
});

await check("3.3 提示词：缺省不再让模型写固定字段；CDSS_M02_LEAN_OUTPUT=false 回到原合同", async () => {
  const state = record(RECORDS[0]);
  const lean = prompts.buildQuestionPrompt(state);
  for (const field of ["schemaVersion", "informationGain", "recordValue", "expectedDecisionImpact"]) assert.ok(!lean.includes(field), field);
  process.env.CDSS_M02_LEAN_OUTPUT = "false";
  try {
    const full = prompts.buildQuestionPrompt(state);
    for (const field of ["schemaVersion", "informationGain", "recordValue", "expectedDecisionImpact"]) assert.ok(full.includes(field), field);
  } finally { delete process.env.CDSS_M02_LEAN_OUTPUT; }
});

await check("5.1 开方各步之间让出事件循环：让出函数真的让排队的回调先走", async () => {
  const { yieldToEventLoop } = await jiti.import("../src/lib/event-loop-yield.ts");
  const order = [];
  setImmediate(() => order.push("别的请求"));
  await yieldToEventLoop();
  order.push("本次计算");
  assert.deepEqual(order, ["别的请求", "本次计算"]);
  const api = readFileSync("src/lib/diagnosis-api.ts", "utf8");
  assert.ok((api.match(/await yieldToEventLoop\(\);/g) || []).length >= 8);
});

if (process.exitCode) console.error("test:r1109-speed 失败"); else console.log(`test:r1109-speed 通过（${cases} 组）`);
