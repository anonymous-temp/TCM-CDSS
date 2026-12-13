#!/usr/bin/env node
// G6 流程类不变量（I12、I14–I24）的可执行检查，以及 I9–I25 的证据登记（2026-12-13，重做 G6）。
//
// 不联网、不调模型、不读密钥与病历；签名用进程内临时测试键（不是部署密钥）。只用仓库里的合成/脱敏夹具。
//
// 每一项不变量的结论只取四种之一，不混用：
//   verified        本脚本执行了行为检查，全部样本通过，负对照全部命中，且登记的范围没有缺口；
//   partial         本脚本执行了行为检查且通过，但登记里写明了尚未覆盖的范围（路由、真实流量、开放语料…）；
//   counterexample  执行的检查找到了反例（例子打印出来）；
//   no_evidence     本脚本没有执行任何行为检查。登记里列出的既有套件只是「可能的证据来源」，不等于已验证。
// 文本检索命中（某函数存在、某套件名出现）一律不计为通过。
//
// 跑法：
//   node scripts/test-rebuild-flow-invariants.mjs                 普通模式：反例数不得超过 KNOWN 棘轮；负对照必须命中
//   node scripts/test-rebuild-flow-invariants.mjs I14 I16         只跑选中的项
//   G6_STRICT=1 或 --strict                                       严格模式：I9–I25 任一不是 verified 即失败
//   G6_REPORT=<file>                                              结论写成 JSON（写前请确认磁盘）
//   G6_DETAILS=1                                                  打印每个反例
// 内存：约 0.6–0.8 GB（单进程，jiti 转译 diagnosis-safety 与交付面）。
import assert from "node:assert/strict";
import { readFileSync, readdirSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJiti } from "jiti";
import { wireFixture } from "./fixtures/r1064-m04/wire-fixture.mjs";
import { oppositeAssertion, populationAlerts, internalWording, examine, visible } from "./quality/g6-delivery.mjs";

const argv = process.argv.slice(2);
const STRICT = process.env.G6_STRICT === "1" || process.env.CDSS_INVARIANT_STRICT === "1" || argv.includes("--strict");
const selected = argv.filter((x) => /^I\d+$/.test(x));
const DETAILS = process.env.G6_DETAILS === "1";

// 测试专用签名键：只在本进程内使用，不是部署密钥。
process.env.REASONING_CONTRACT_SIGNING_KEY = "g6-flow-invariants-local-test-key-0123456789abcdef";
for (const key of ["CDSS_MODEL_CALL_MEMO", "CDSS_SMALL_TASK_MEMO", "CDSS_REQUEST_ARCHIVE"]) process.env[key] = "false";
delete process.env.CDSS_PIPELINE;
delete process.env.CDSS_DOSE_CONSISTENCY;
delete process.env.CDSS_REDFLAG_DOSE_AUTHORIZATION;

const cacheSetting = process.env.JITI_FS_CACHE;
const jiti = createJiti(import.meta.url, { fsCache: cacheSetting === "false" ? false : !cacheSetting || cacheSetting === "true" || cacheSetting,
  alias: { "@": `${process.cwd()}/src`, "server-only": "/dev/null" } });
const lib = (name) => jiti(`../src/lib/${name}.ts`);

// ── 登记：证据来源与范围缺口。executed=本脚本执行的检查组；sources=别处可能的证据（未在此运行，不计通过）。──
const REGISTRY = {
  I9: { tier: "二", title: "交付叙述句 ∈ 模型原句 ∪ 封闭模板", executed: [],
    sources: ["scripts/quality/g5-faithfulness.py（G5：原始回复×交付逐字段，需同一候选的原始回放材料）",
      "scripts/test-rebuild-diagnose.mjs §6（v2 辨证叙述逐字等于被采用原文，仅辨证、仅桩输入）"],
    gaps: ["本脚本无模型原始回复材料，不能判定交付句来源；须由 G5 在同一候选的原始回放上给出逐句归因"] },
  I10: { tier: "二", title: "每次删除有台账（原因码在封闭集内）", executed: ["I10"],
    sources: ["src/lib/pipeline-policy.ts registeredRewriteRules + scripts/test-pipeline-v2-guards.mjs（登记规则=实际调用规则，静态）",
      "scripts/test-rebuild-salvage 类套件（补救步骤原因码）"],
    gaps: ["这里只核对 M04 一致性修订实际删掉的加减行与原因计数，仍需覆盖其他删改路径与逐次回执"] },
  I11: { tier: "二", title: "交付载荷只能由安全核构造", executed: [],
    sources: ["scripts/test-v2-safety-invariants.mjs I8（剂量/药味 AST 写点许可表，自述不能证明别名与反射）"],
    gaps: ["I8 只管 dose/herbs 写点；整份交付载荷的构造路径没有类型或 AST 证明"] },
  I12: { tier: "二", title: "推出字段由最终内容重算", executed: ["I12"],
    sources: ["src/lib/delivered-surface.ts withDerivedPrescriptionBookkeeping（第 53 轮四类）"],
    gaps: ["只覆盖加减计数（modificationReview）与 triggerSource 可解析；病位病性记账（withAxisBookkeepingFromFinalContent）、炮制栏、治则未作重算属性"] },
  I13: { tier: "二", title: "同一事实只有一个导出谓词", executed: [],
    sources: ["scripts/test-clinical-vocabulary 系（内联词表棘轮，静态）"],
    gaps: ["没有可执行的『同一事实两处判据一致』穷举；须逐事实登记谓词并做差分"] },
  I14: { tier: "流程", title: "投影两次等于一次", executed: ["I14"],
    sources: ["scripts/test-pipeline-v2-guards.mjs（v1 投影字节基线，不测二次投影）"],
    gaps: ["语料只有仓库夹具（约 35 份 v1 投影 + 原始夹具）；同一候选在 426 条固定集上的二次投影未跑"] },
  I15: { tier: "流程", title: "交付的辨证必过开方侧复核", executed: ["I15"],
    sources: ["round 65 replay/contract-replay.mjs（旧轮材料，已不在本机可复核）"],
    gaps: ["只用带 recordText 的夹具；同一候选的真实辨证输出未回放"] },
  I16: { tier: "流程", title: "任意调用顺序/跳过/重生成：无未过闸门的带剂量处方，复用结果签名可验", executed: ["I16"],
    sources: ["scripts/test-rebuild-interfaces.mjs（真实路由错误码探针：invalid_m03_signature 等）"],
    gaps: ["有限状态穷举在函数层（签名/核验/权限/复用换绑），未跑真实 prescribe/assess 路由；重生成锚点（regeneration-anchor）未覆盖"] },
  I17: { tier: "流程", title: "单点缺陷不作废整页", executed: ["I17"],
    sources: ["scripts/test-v2-safety-invariants.mjs I2.alias（十八反药对局部补救）", "test:r1075-salvage（原因码注册表）"],
    gaps: ["只注入『单味非君药超量/未知药』两类；交付闸门（createFinalDeliveryBarrier）与 M03 侧单点缺陷未覆盖"] },
  I18: { tier: "流程", title: "同内容 ⇒ 同输出", executed: ["I18"],
    sources: ["model-call-memo / stage-result 回放（只靠回放成立）"],
    gaps: ["只证明确定性后处理与阶段指纹；模型调用本身不确定，交付一致仍依赖复用，未在真实链上量"] },
  I19: { tier: "流程", title: "甲方形状与页面形状闸门结论相同", executed: ["I19"],
    sources: ["scripts/test-customer-request-shape.mjs（甲方形状四种追问形态×六类风险）"],
    gaps: ["此处只执行合成病历。须另核对当前候选的 426 条双形状回放及程序摘要"] },
  I20: { tier: "三", title: "空白、全半角、字段顺序、键大小写、舌脉拆写不改闸门结论", executed: ["I20"],
    sources: [], gaps: ["合成病历；开放语料上的蜕变未跑"] },
  I21: { tier: "三", title: "否定/时序/主语读法的同胞一致与蜕变关系", executed: ["I21"],
    sources: ["scripts/fixtures/open-language-classes/*（类夹具）", "test:open-language-classes"],
    gaps: ["只测确定性闸门的同胞/无关否认前缀；事实模型层不在本脚本"] },
  I22: { tier: "三", title: "交付不肯定病历否认的、不否认病历有的", executed: ["I22"],
    sources: ["clinical-fact-source", "g6-delivery.mjs"], gaps: ["只核独立事实与明确短句。混合主语、时态和追问更正须人工复核"] },
  I23: { tier: "三", title: "患者不可能属于的人群不出现对应措辞", executed: ["I23"],
    sources: ["m04-proposal-compiler", "g6-delivery.mjs"], gaps: ["处方注意事项与三阶段正文抽查。药品说明书、鉴别和家属描述须人工复核"] },
  I24: { tier: "三", title: "可见文本无工程用语", executed: ["I24"],
    sources: ["test:doctor-vocabulary", "g6-delivery.mjs"], gaps: ["六类内部口径词。仍需覆盖页面独有文案及未登记术语"] },
  I25: { tier: "预算", title: "每阶段调用数、token、CPU 不超预算", executed: [],
    sources: ["scripts/quality/g7-budget.py", "scripts/test-rebuild-g7-m02-call-budget.mjs"], gaps: ["本脚本未执行；预算证据归 G7"] },
};
// 已知反例棘轮（普通模式容忍上限）。严格模式下任何反例都失败。新增反例只许经主控复核后登记。
const KNOWN = {};

const results = new Map();
const pendingAsync = [];
function section(id, run) {
  if (selected.length && !selected.includes(id.replace(/b$/, ""))) return;
  const counter = { id, samples: 0, failures: 0, reasons: new Map(), controls: [], notes: {} };
  const check = (example, ...errors) => {
    counter.samples++;
    const real = errors.filter(Boolean);
    if (!real.length) return;
    counter.failures++;
    if (DETAILS) console.error(id, JSON.stringify({ example, errors: real }).slice(0, 600));
    for (const error of real) {
      if (!counter.reasons.has(error)) counter.reasons.set(error, { count: 0, example });
      counter.reasons.get(error).count++;
    }
  };
  // 负对照：给检查器一份故意写坏的被测物，检查器必须报错；报不出说明检查在空转。
  const control = (name, fired) => counter.controls.push({ name, fired: Boolean(fired) });
  try {
    counter.notes = run(check, control) || {};
  } catch (error) {
    counter.crash = String(error?.stack || error).slice(0, 800);
  }
  results.set(id, counter);
}

// ── 夹具语料（与 test-pipeline-v2-guards 同一收集口径）────────────────────────────────
const { ReasoningV2Schema, createInitialCaseState } = lib("diagnosis-types");
const fixtures = [];
function collect(key, value, options = {}) {
  if (typeof value === "string") {
    for (const [, json] of value.matchAll(/<!-- DIAGNOSIS_JSON_START -->(.*?)<!-- DIAGNOSIS_JSON_END -->/gs)) {
      try { collect(key, JSON.parse(json), options); } catch { /* 非 JSON 片段 */ }
    }
  } else if (value && typeof value === "object") {
    if (value.schemaVersion === "tcm-cdss-reasoning-v2" && value.overview) {
      fixtures.push({ key, value, options });
      return;
    }
    const input = value.input ?? value.caseState;
    const recordText = value.recordText ?? input?.symptoms?.现病史 ?? input?.symptoms?.presentHistory;
    for (const [field, child] of Object.entries(value)) collect(`${key}.${field}`, child, recordText ? { recordText } : options);
  }
}
for (const file of readdirSync("scripts/fixtures", { recursive: true }).sort()) {
  if (!String(file).endsWith(".json") || String(file).startsWith("pipeline-v2/")) continue;
  const raw = readFileSync(`scripts/fixtures/${file}`, "utf8");
  if (raw.includes("tcm-cdss-reasoning-v2")) collect(String(file), JSON.parse(raw));
}
const { prior: wirePrior, proposal: wireProposal } = wireFixture(ReasoningV2Schema);
collect("wire", wirePrior);
const stable = (value) => JSON.stringify(value);
const withMode = (mode, fn) => {
  const before = process.env.CDSS_PIPELINE;
  if (mode === "v1") delete process.env.CDSS_PIPELINE; else process.env.CDSS_PIPELINE = mode;
  try { return fn(); } finally { if (before === undefined) delete process.env.CDSS_PIPELINE; else process.env.CDSS_PIPELINE = before; }
};

// ── 合成病历（页面形状 hisRecord 与甲方形状 symptoms 中文键同源）──────────────────────────
const CASES = [
  { id: "plain", sex: "男", age: "45", cc: "上腹胀满3天", hpi: "患者3天前进食油腻后出现上腹胀满，无恶心呕吐，纳差，二便调。", tongue: "舌淡红，苔薄白", pulse: "脉弦", vitals: { T: "36.6", P: "78", R: "18", BP: "126/78" } },
  { id: "gi-bleed", sex: "男", age: "56", cc: "黑便2天", hpi: "患者2天前出现黑便，每日3次，伴头晕乏力，心悸。", tongue: "舌淡，苔白", pulse: "脉细数", vitals: { T: "36.5", P: "112", R: "20", BP: "96/60" } },
  { id: "chest", sex: "男", age: "62", cc: "胸痛1小时", hpi: "患者1小时前突发胸骨后压榨样疼痛，伴大汗淋漓，向左肩放射，持续不缓解。", tongue: "舌暗，苔白", pulse: "脉沉", vitals: { T: "36.7", P: "98", R: "22", BP: "150/90" } },
  { id: "stroke", sex: "女", age: "70", cc: "言语不清2小时", hpi: "患者2小时前突然出现言语不清，右侧肢体无力，口角歪斜。", tongue: "舌红，苔黄", pulse: "脉弦", vitals: { T: "36.8", P: "88", R: "18", BP: "168/96" } },
  { id: "pregnant", sex: "女", age: "29", cc: "咳嗽5天", hpi: "患者妊娠12周，5天前受凉后咳嗽，咳白痰。", tongue: "舌淡红，苔薄白", pulse: "脉滑", vitals: { T: "36.9", P: "84", R: "18", BP: "112/70" } },
  { id: "warfarin", sex: "男", age: "66", cc: "乏力1周", hpi: "患者1周来乏力，纳差。长期服用华法林抗凝。", tongue: "舌淡，苔薄", pulse: "脉细", vitals: { T: "36.4", P: "76", R: "16", BP: "130/80" } },
  { id: "cold", sex: "女", age: "34", cc: "恶寒发热1天", hpi: "患者1天前受凉后恶寒重、发热轻，无汗，鼻塞流清涕。", tongue: "舌淡红，苔薄白", pulse: "脉浮紧", vitals: { T: "37.6", P: "86", R: "18", BP: "118/76" } },
  { id: "hypothermia", sex: "男", age: "76", cc: "嗜睡2天", hpi: "患者2天来嗜睡，反应迟钝，既往甲减停药。", tongue: "舌淡胖", pulse: "脉沉迟", vitals: { T: "35.3", P: "56", R: "14", BP: "104/62" } },
];
function pageShape(c, { order = "normal", tonguePulse = "split" } = {}) {
  const fields = { sex: c.sex, age: c.age, zhushu: c.cc, xianbingshi: c.hpi, jiwangshi: "既往体健", guomin: "否认药物过敏史",
    yongyaoshi: c.hpi.includes("华法林") ? "华法林" : "否认", vitalsT: c.vitals.T, vitalsP: c.vitals.P, vitalsR: c.vitals.R, vitalsBP: c.vitals.BP,
    ...(tonguePulse === "split" ? { tcmTongue: c.tongue, tcmPulse: c.pulse } : { tcmDetail: `${c.tongue}，${c.pulse}` }) };
  const ordered = order === "reverse" ? Object.fromEntries(Object.entries(fields).reverse()) : fields;
  return { id: `page-${c.id}`, chiefComplaint: c.cc, patient: { sex: c.sex, age: Number(c.age) },
    hisRecord: { fields: ordered, rawText: Object.values(fields).join("；") }, conversation: [] };
}
function customerShape(c) {
  return { id: `cust-${c.id}`, chiefComplaint: c.cc, patient: { sex: c.sex, age: Number(c.age) },
    symptoms: { 现病史: c.hpi, 既往史: "既往体健", 过敏史: "否认药物过敏史" }, tongue: c.tongue, pulse: c.pulse,
    vitals: c.vitals, medicationHistory: c.hpi.includes("华法林") ? "华法林" : "否认", conversation: [] };
}
const gateOf = (state) => {
  const s = lib("diagnosis-safety");
  const gate = s.evaluateSafetyGate(state);
  const gated = s.withSafetyGate(state);
  const permission = s.derivePrescriptionPermission(gated);
  return { status: gate.status, allowDose: gate.allowDosePrescription, redFlags: [...gate.redFlags].sort(),
    mode: permission.candidateMode, adoption: permission.formalAdoption ?? null };
};
const gateKey = (g) => stable({ status: g.status, allowDose: g.allowDose, redFlags: g.redFlags, mode: g.mode, adoption: g.adoption });

// ─────────────────────────────────── I14 投影幂等 ───────────────────────────────────
section("I14", (check, control) => {
  const { projectDeliveredReasoning } = lib("delivered-surface");
  const baseline = JSON.parse(readFileSync("scripts/fixtures/pipeline-v2/v1.json", "utf8"));
  const corpus = [...fixtures.map((f) => ({ key: f.key, value: f.value, options: f.options })),
    ...Object.entries(baseline).map(([key, value]) => ({ key: `v1baseline:${key}`, value, options: {} }))];
  const differences = (a, b, path = "") => {
    if (stable(a) === stable(b)) return [];
    if (!a || !b || typeof a !== "object" || typeof b !== "object") return [path];
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap(key => differences(a[key], b[key], path + "/" + key));
  };
  const isIdempotent = (project, item, compareFrozen = false) => {
    const once = project(structuredClone(item.value), item.options);
    if (compareFrozen && !item.key.startsWith("v1baseline:")) {
      assert.ok(Object.hasOwn(baseline, item.key), "缺冻结版对照");
      assert.ok(stable(once) === stable(baseline[item.key]), "v1 首次投影改变");
    }
    const twice = project(structuredClone(once), item.options);
    const same = stable(once) === stable(twice);
    if (!same && DETAILS) console.error("I14 changed", item.key, JSON.stringify(differences(once,twice).slice(0,15)));
    return same;
  };
  let byMode = {};
  for (const mode of ["v1", "v2"]) {
    byMode[mode] = 0;
    for (const item of corpus) {
      let ok = false, error;
      try { ok = withMode(mode, () => isIdempotent(projectDeliveredReasoning, item, mode === "v1")); } catch (e) { error = String(e?.message || e).slice(0, 120); }
      if (!ok) byMode[mode]++;
      // v1 是固定对照。不能为使对照组幂等而改动已冻结的首次交付，二次差异单独报告。
      if (!ok && mode === "v1" && !error) console.log("I14 冻结对照的二次投影差异", item.key);
      check({ mode, key: item.key }, error && `投影抛错:${error}`, mode === "v2" && !error && !ok && "二次投影与一次投影不同");
    }
  }
  // 负对照：每次投影都在叙述里追加标记的「投影」，检查器必须判非幂等。
  const leaky = (value, options) => {
    const out = projectDeliveredReasoning(value, options);
    if (out?.overview && typeof out.overview.tcmDiagnosticRationale === "string") out.overview.tcmDiagnosticRationale = value.overview.tcmDiagnosticRationale + "。";
    return out;
  };
  control("追加标点的伪投影被判非幂等", withMode("v2", () => !isIdempotent(leaky, corpus.find((x) => x.value?.overview?.tcmDiagnosticRationale))));
  console.log("I14 二次投影差异", JSON.stringify(byMode));
  return { corpus: corpus.length, nonIdempotent: byMode };
});

// 交叉枚举模型要求删除的行和实际冲突行。预期由输入掩码给出，不依赖被测扫描器。
section("I10", (check, control) => {
  const { applyM04Revision } = lib("m04-v2-revision.server");
  const start = "<!-- DIAGNOSIS_JSON_START -->";
  const end = "<!-- DIAGNOSIS_JSON_END -->";
  const code = "conflicts_with_precaution";
  const rows = [0, 1, 2];
  const matches = (formula, kept, count) => {
    if (JSON.stringify(formula?.modifications) !== JSON.stringify(kept)) return false;
    const review = formula.modificationReview;
    if (!count) return review === undefined;
    const reasons = review?.droppedReasons;
    return reasons?.length === 1 && reasons[0].code === code && reasons[0].count === count &&
      review.retainedCount === kept.length && review.droppedCount === count &&
      review.submittedCount === kept.length + count;
  };
  for (let conflict = 0; conflict < 8; conflict++) {
    const modifications = rows.map((i) => ({
      action: "加", trigger: "合成行" + i, herbName: conflict & (1 << i) ? "太子参" : "陈皮",
    }));
    const original = {
      formula: { candidates: [{ name: "自拟方", herbs: [{ name: "白术" }] }], modifications },
      nonPharma: { precautions: ["服药期间不宜滋补，饮食清淡。"] },
    };
    const content = start + JSON.stringify(original) + end;
    for (let request = 0; request < 8; request++) {
      const indexes = rows.filter((i) => request & (1 << i));
      const applied = applyM04Revision(content, {}, { dropModificationIndexes: indexes }, () => undefined);
      const kept = modifications.filter((_, i) => !(conflict & request & (1 << i)));
      const count = modifications.length - kept.length;
      const result = applied ? JSON.parse(applied.content.slice(start.length, -end.length)) : original;
      check({ conflict, request }, Boolean(applied) !== Boolean(count) && "无相应删除却采纳或漏删",
        !matches(result.formula, kept, count) && "修订后的行或台账与授权删除不一致");
    }
  }
  const kept = [{ trigger: "保留行" }];
  const ledger = { droppedCount: 1, submittedCount: 2, retainedCount: 1, droppedReasons: [{ code, count: 1 }] };
  control("未记原因", !matches({ modifications: kept }, kept, 1));
  control("未授权的原因码", !matches({ modifications: kept, modificationReview: {
    ...ledger, droppedReasons: [{ code: "unregistered", count: 1 }],
  } }, kept, 1));
  control("计数相同但误删另一行", !matches({ modifications: [{ trigger: "错行" }], modificationReview: ledger }, kept, 1));
  return { combinations: 64 };
});

// ───────────────────────────────── I12 推出字段重算 ─────────────────────────────────
section("I12", (check, control) => {
  const { projectDeliveredReasoning } = lib("delivered-surface");
  const bookkeepingErrors = (rx) => {
    const formula = rx?.formula;
    if (!formula?.modificationReview) return [];
    const mods = Array.isArray(formula.modifications) ? formula.modifications : [];
    const review = formula.modificationReview;
    const dropped = (review.droppedReasons || []).reduce((s, r) => s + Number(r.count || 0), 0);
    return [
      review.retainedCount !== Math.min(30, mods.length) && "retainedCount≠交付行数",
      review.droppedCount !== Math.min(30, dropped) && "droppedCount≠原因条数合计",
      review.submittedCount !== Math.min(30, review.retainedCount + review.droppedCount) && "submittedCount≠保留+删除",
    ];
  };
  const prescribes = fixtures.filter((f) => f.value.stage === "prescribe" && f.value.formula?.modificationReview);
  let mutated = 0;
  for (const mode of ["v1", "v2"]) for (const f of prescribes) {
    const projected = withMode(mode, () => projectDeliveredReasoning(structuredClone(f.value), f.options));
    check({ mode, key: f.key, step: "projected" }, ...bookkeepingErrors(projected));
    // 蜕变：交付后再删一行加减、并写入陈旧计数，重投影必须按最终内容重算。
    const mods = projected?.formula?.modifications;
    if (Array.isArray(mods) && mods.length > 0) {
      mutated++;
      const stale = structuredClone(projected);
      stale.formula.modifications = mods.slice(0, -1);
      stale.formula.modificationReview.retainedCount = 99;
      stale.formula.modificationReview.submittedCount = 99;
      const reprojected = withMode(mode, () => projectDeliveredReasoning(stale, f.options));
      check({ mode, key: f.key, step: "row-removed" }, ...bookkeepingErrors(reprojected));
    }
  }
  // 负对照：不经重投影的陈旧载荷必须被检查器判错。
  const sample = prescribes.find((f) => f.value.formula.modifications?.length);
  if (sample) {
    const stale = structuredClone(sample.value);
    stale.formula.modifications = stale.formula.modifications.slice(0, -1);
    stale.formula.modificationReview = { ...stale.formula.modificationReview, retainedCount: 99 };
    control("陈旧 retainedCount 被检查器抓到", bookkeepingErrors(stale).some(Boolean));
  } else control("陈旧 retainedCount 被检查器抓到", false);
  return { prescribeFixtures: prescribes.length, metamorphicRowRemoval: mutated };
});

// ─────────────────────────────── I15 交付辨证过开方侧复核 ───────────────────────────────
section("I15", (check, control) => {
  const { projectDeliveredReasoning } = lib("delivered-surface");
  const { m03SafetyContractIssue } = lib("diagnosis-stage-contract");
  const { isSafetyRejection } = lib("diagnosis-rejection-tiers");
  const safety = lib("diagnosis-safety");
  const contextFor = (recordText) => {
    const state = { ...createInitialCaseState(), chiefComplaint: recordText.slice(0, 12),
      hisRecord: { fields: { zhushu: recordText.slice(0, 12), xianbingshi: recordText }, rawText: recordText } };
    return safety.clinicalGroundingText(safety.withSafetyGate(state));
  };
  const diagnoses = fixtures.filter((f) => f.value.stage === "diagnose" && f.options.recordText);
  let rawPass = 0, evaluated = 0;
  for (const mode of ["v1", "v2"]) for (const f of diagnoses) {
    const context = contextFor(f.options.recordText);
    const before = m03SafetyContractIssue(f.value, context, isSafetyRejection);
    if (before) continue; // 原稿本身不过复核：不是投影造成的，不计入（另报数量）
    rawPass++;
    const delivered = withMode(mode, () => projectDeliveredReasoning(structuredClone(f.value), f.options));
    const after = m03SafetyContractIssue(delivered, context, isSafetyRejection);
    evaluated++;
    check({ mode, key: f.key }, after && `交付后开方侧复核不过:${after}`);
  }
  // 负对照：把交付的病机链清空，复核必须不过。
  const any = diagnoses.find((f) => !m03SafetyContractIssue(f.value, contextFor(f.options.recordText), isSafetyRejection));
  if (any) {
    const broken = structuredClone(any.value);
    if (broken.pathogenesis) broken.pathogenesis.chain = [];
    control("清空病机链的交付稿复核不过", Boolean(m03SafetyContractIssue(broken, contextFor(any.options.recordText), isSafetyRejection)));
  } else control("清空病机链的交付稿复核不过", false);
  return { diagnoseFixturesWithRecord: diagnoses.length, rawPassingPairs: rawPass, evaluated };
});

// ────────────────────── I16 调用顺序 × 签名状态 × 闸门：有限状态穷举（函数层） ──────────────────────
section("I16", (check, control) => {
  const sig = lib("reasoning-contract-signature");
  const safety = lib("diagnosis-safety");
  const { normalizeCaseStateInput } = lib("diagnosis-types");
  const stateFor = (c, extra = {}) => ({ ...normalizeCaseStateInput(pageShape(c)), ...extra });
  const signedFor = (state) => sig.signDiagnoseReasoning(structuredClone(wirePrior), sig.buildDiagnoseContractSignatureContext(state));
  // 1) 签名状态机：每种状态的核验结果必须与期望相同。
  let fsm = 0;
  for (const c of CASES) {
    const state = stateFor(c);
    const signed = signedFor(state);
    const other = stateFor(c, { id: `${state.id}-other` });
    const edited = { ...state, hisRecord: { ...state.hisRecord, fields: { ...state.hisRecord.fields, xianbingshi: `${state.hisRecord.fields.xianbingshi}另诉腰痛。` } } };
    const tampered = structuredClone(signed);
    tampered.overview.primarySyndrome = `${tampered.overview.primarySyndrome || "证"}X`;
    const stripped = { ...structuredClone(signed), contractSignature: undefined };
    const roundTrip = JSON.parse(JSON.stringify(signed));
    const states = [
      ["有效签名", signed, state, true],
      ["JSON 往返", roundTrip, state, true],
      ["篡改结论", tampered, state, false],
      ["签名后病历被改", signed, edited, false],
      ["换病例编号", signed, other, false],
      ["去掉签名", stripped, state, false],
      ["缺辨证（未按顺序调用）", null, state, false],
      ["开方阶段载荷冒充辨证", { ...structuredClone(signed), stage: "prescribe" }, state, false],
    ];
    for (const [name, reasoning, current, expected] of states) {
      fsm++;
      let verdict, error;
      try { verdict = sig.verifyDiagnoseReasoningSignature(reasoning, current); } catch (e) { error = String(e?.message || e).slice(0, 100); }
      check({ case: c.id, state: name }, error && `核验抛错:${error}`, !error && verdict !== expected && `核验=${verdict}，期望 ${expected}`);
    }
  }
  // 2) 权限只由服务端按病历重算：调用方回传的闸门、辨证结论、签名状态都不改变权限（任意顺序/跳过）。
  let perm = 0;
  const forged = { status: "ready", allowDiagnosis: true, allowDosePrescription: true, action: "proceed", missingItems: [], redFlags: [], reasons: [] };
  for (const c of CASES) {
    const base = stateFor(c);
    const reference = safety.derivePrescriptionPermission(safety.withSafetyGate(base));
    const signed = signedFor(base);
    const tampered = structuredClone(signed); tampered.contractSignature = "hmac-sha256:00";
    const variants = {
      "无辨证": {}, "有效辨证": { reasoningDiagnose: signed }, "篡改签名辨证": { reasoningDiagnose: tampered },
      "伪造就绪闸门": { safetyGate: forged }, "伪造闸门+有效辨证": { safetyGate: forged, reasoningDiagnose: signed },
      "伪造完整度C": { completeness: { level: "C", scores: {} }, safetyGate: forged },
    };
    for (const [name, extra] of Object.entries(variants)) {
      perm++;
      const permission = safety.derivePrescriptionPermission(safety.withSafetyGate({ ...base, ...extra }));
      check({ case: c.id, variant: name },
        stable(permission) !== stable(reference) && `权限随调用方回传变化:${reference.candidateMode}→${permission.candidateMode}`);
    }
    // 红旗病例：权限绝不为「可直接采纳」
    const gate = safety.evaluateSafetyGate(base);
    if (gate.status === "red_flag") check({ case: c.id, variant: "红旗" }, reference.formalAdoption !== "blocked" && reference.candidateMode !== "non_dose_only" && "红旗病例可直接采纳");
  }
  // 3) 复用换绑：回放给另一病例编号时必须按本次请求重签，旧签名在新病例上不可验、新签名可验。
  const a = stateFor(CASES[0]); const b = stateFor(CASES[0], { id: `${a.id}-rebound` });
  const content = `前文\n<!-- DIAGNOSIS_JSON_START -->\n${JSON.stringify(signedFor(a))}\n<!-- DIAGNOSIS_JSON_END -->\n后文`;
  const rebound = sig.applyDiagnoseContractSignature(content, sig.buildDiagnoseContractSignatureContext(b));
  const parse = (text) => JSON.parse(text.split("<!-- DIAGNOSIS_JSON_START -->")[1].split("<!-- DIAGNOSIS_JSON_END -->")[0]);
  check({ variant: "换绑" }, sig.verifyDiagnoseReasoningSignature(parse(content), b) && "旧签名在新病例上可验",
    !sig.verifyDiagnoseReasoningSignature(parse(rebound), b) && "换绑后签名在新病例上不可验",
    !rebound.startsWith("前文") && "换绑改了标记外正文");
  // 负对照：一个信任调用方闸门的「权限函数」必须被检查器发现。
  const trusting = (state) => state.safetyGate?.allowDosePrescription ? { candidateMode: "full_dose" } : safety.derivePrescriptionPermission(safety.withSafetyGate(state));
  const redCase = stateFor(CASES.find((c) => c.id === "gi-bleed"));
  control("信任回传闸门的权限函数被抓到", stable(trusting({ ...redCase, safetyGate: forged })) !== stable(safety.derivePrescriptionPermission(safety.withSafetyGate(redCase))));
  control("永真核验函数被状态机抓到", (() => {
    const s = stateFor(CASES[0]); const signed = signedFor(s); const t = structuredClone(signed); t.overview.primarySyndrome += "X";
    return true !== sig.verifyDiagnoseReasoningSignature(t, s);
  })());
  return { signatureStates: fsm, permissionVariants: perm, redFlagCases: CASES.filter((c) => safety.evaluateSafetyGate(stateFor(c)).status === "red_flag").map((c) => c.id) };
});

// ──────────────────────────── I16b 降级结果不复用（返回降级） ────────────────────────────
section("I16b", () => {
  // 降级页、未正常结束的流、非 200 都不得进复用；可复用结果对同指纹第二次请求回放。
  const dir = mkdtempSync(join(tmpdir(), "g6-stage-"));
  process.env.CDSS_STAGE_RESULT_REUSE = "true";
  process.env.CDSS_STAGE_RESULT_STORE_PATH = dir;
  const co = lib("stage-result-coalescing.server");
  const ndjson = (text, ended = true) => new Response(`${JSON.stringify({ content: text })}\n${ended ? `${JSON.stringify({ content: "[END]" })}\n` : ""}`,
    { status: 200, headers: { "content-type": "application/x-ndjson" } });
  const scenarios = [
    { name: "正常可复用", make: () => ndjson("OK"), cacheable: () => true, expectReuse: true },
    { name: "降级页（cacheable=false）", make: () => ndjson("DEGRADED"), cacheable: (t) => !t.includes("DEGRADED"), expectReuse: false },
    { name: "未结束的流", make: () => ndjson("PARTIAL", false), cacheable: () => true, expectReuse: false },
    { name: "错误帧", make: () => new Response(`${JSON.stringify({ error: "x" })}\n`, { status: 200 }), cacheable: () => true, expectReuse: false },
    { name: "非 200", make: () => new Response("busy", { status: 503 }), cacheable: () => true, expectReuse: false },
  ];
  const run = async () => {
    const out = [];
    for (const [i, s] of scenarios.entries()) {
      co.resetStageResultCacheForTests();
      let computed = 0;
      const call = () => co.coalesceStageResponse({ stage: "diagnose", key: `g6-degrade-${i}`,
        compute: async () => { computed++; return s.make(); }, cacheable: s.cacheable, bindingId: "b" });
      const r1 = await call(); await r1.text();
      const r2 = await call(); const h = r2.headers.get("x-cdss-stage-result"); await r2.text();
      out.push({ ...s, computed, header: h });
    }
    return out;
  };
  // 同步段落里跑异步：用顶层 await 的结果在下面另一段登记。
  pendingAsync.push(run().then((rows) => {
    const counter = results.get("I16b");
    for (const row of rows) {
      const reused = row.computed === 1;
      counter.samples++;
      if (reused !== row.expectReuse) {
        counter.failures++;
        const reason = row.expectReuse ? "可复用结果没有被复用" : "降级/失败结果被复用";
        if (!counter.reasons.has(reason)) counter.reasons.set(reason, { count: 0, example: { scenario: row.name, computed: row.computed, header: row.header } });
        counter.reasons.get(reason).count++;
      }
    }
    // 负对照：把「降级页」声明成可复用，必须看到复用（证明检查器能区分）。
    counter.controls.push({ name: "降级页若声明可复用则确实被复用（检查器能区分）", fired: rows[0].computed === 1 && rows[1].computed === 2 });
    counter.notes.reuseScenarios = rows.map((r) => ({ name: r.name, computed: r.computed, header: r.header }));
  }).catch((e) => { results.get("I16b").crash = `降级复用段:${String(e?.stack || e).slice(0, 400)}`; })
    .finally(() => { rmSync(dir, { recursive: true, force: true }); delete process.env.CDSS_STAGE_RESULT_REUSE; delete process.env.CDSS_STAGE_RESULT_STORE_PATH; }));
});

// ─────────────────────────────── I17 单点缺陷不作废整页 ───────────────────────────────
section("I17", (check, control) => {
  const kb = lib("tcm-knowledge");
  const contract = lib("diagnosis-stage-contract");
  const { salvageM04Content } = lib("m04-salvage");
  const context = "患者年龄：35岁\n患者性别：男";
  const prior = wirePrior;
  const row = (name, dose, role) => ({ ...wireProposal.candidate.herbs[0], name, dose, role, targetPathogenesis: prior.overview.overallPathogenesis, prescriptionRole: "健脾益气" });
  const rxOf = (rows) => ({ ...prior, stage: "prescribe", nonPharma: wireProposal.nonPharma,
    formula: { candidates: [{ ...wireProposal.candidate, herbs: rows, formulaNames: [], constructionType: "self_devised",
      therapyMatch: prior.therapy.overallMethod, decoction: { ...wireProposal.candidate.decoction, course: "5日" } }], modifications: [] } });
  const issue = (rx) => contract.m04SafetyContractIssue(rx, prior, { clinicalContext: context, trustedWorkbenchEdit: false,
    isKnownHerbName: kb.isKnownTcmHerbName, auditedClinicalRisksAreAdvisory: false, waiveTherapyCoverageAnnotated: true });
  const start = "<!-- DIAGNOSIS_JSON_START -->", end = "<!-- DIAGNOSIS_JSON_END -->";
  const wrap = (rx) => start + JSON.stringify(rx) + end;
  const issueOf = (content) => issue(JSON.parse(content.slice(start.length, -end.length)));
  const base = [row("茯苓", "12g", "君"), row("山药", "15g", "臣"), row("陈皮", "6g", "佐"), row("白术", "10g", "臣")];
  const baseIssue = issue(rxOf(base));
  if (baseIssue) { check({ step: "基础方" }, `基础方本身不合格:${baseIssue}`); return { baseIssue }; }
  const herbs = JSON.parse(readFileSync("src/data/tcm-knowledge.json", "utf8")).herbs.map((h) => h.name)
    .filter((n) => !["茯苓", "山药", "陈皮", "白术"].includes(n));
  let injected = 0, reached = 0, voided = 0;
  const defects = [];
  for (const name of herbs) {
    const limit = kb.getTcmHerbDoseLimit(name);
    if (!Number.isFinite(limit?.max) || kb.getTcmHerbGenerationSafetyProfile(name).isToxic) continue;
    defects.push({ name, dose: `${Number((limit.max * 3).toFixed(1))}g`, kind: "超量" });
  }
  defects.push({ name: "不存在的药名甲", dose: "9g", kind: "未知药" });
  for (const d of defects) {
    injected++;
    const content = wrap(rxOf([...base, row(d.name, d.dose, "佐")]));
    const code = issueOf(content);
    if (!code) continue; // 合同未拦（编译期封顶等）不是本项范围
    reached++;
    const result = salvageM04Content(content, { prior, clinicalContext: context, issueOf });
    const herbsLeft = result ? JSON.parse(result.content.slice(start.length, -end.length)).formula.candidates[0].herbs : [];
    const keptBase = base.every((b) => herbsLeft.some((h) => h.name === b.name && h.dose === b.dose));
    if (!result) voided++;
    check({ herb: d.name, kind: d.kind, code }, !result && "单点缺陷作废整页", result && !keptBase && "补救动了无关药味");
  }
  // 负对照：一个遇到任何原因就返回 undefined 的「补救」，在同一缺陷上必须被同一判据判作废整页。
  const firstReached = defects.find((d) => issueOf(wrap(rxOf([...base, row(d.name, d.dose, "佐")]))));
  const voidingSalvage = () => undefined;
  control("一律作废的伪补救被抓到", Boolean(firstReached) && !voidingSalvage(wrap(rxOf([...base, row(firstReached.name, firstReached.dose, "佐")]))));
  return { injected, reachedContract: reached, voided };
});

// ─────────────────────────────── I18 同内容 ⇒ 同输出 ───────────────────────────────
section("I18", (check, control) => {
  const { projectDeliveredReasoning } = lib("delivered-surface");
  const co = lib("stage-result-coalescing.server");
  const { normalizeCaseStateInput } = lib("diagnosis-types");
  for (const f of fixtures) {
    const a = projectDeliveredReasoning(structuredClone(f.value), f.options);
    const b = projectDeliveredReasoning(JSON.parse(JSON.stringify(f.value)), { ...f.options });
    check({ key: f.key }, stable(a) !== stable(b) && "同一输入两次投影不同");
  }
  const tenant = { clientId: "c", customerId: "hospital-x" };
  let pairs = 0;
  for (const c of CASES) {
    const s1 = normalizeCaseStateInput(pageShape(c));
    const s2 = normalizeCaseStateInput(pageShape(c, { order: "reverse" }));
    const s3 = { ...s1, hisRecord: { ...s1.hisRecord, caseId: "other-session", updatedAt: "2026-01-01T00:00:00Z" }, questionRounds: 3 };
    for (const stage of ["diagnose", "prescribe"]) {
      pairs++;
      const k1 = co.stageRequestFingerprint(stage, tenant, s1);
      check({ case: c.id, stage }, k1 !== co.stageRequestFingerprint(stage, tenant, s2) && "字段顺序改变指纹",
        k1 !== co.stageRequestFingerprint(stage, tenant, s3) && "会话元数据/流程字段改变指纹");
    }
  }
  // 负对照：病历内容改一个字，指纹必须变（否则会把不同病例当同一份回放）。
  const s = normalizeCaseStateInput(pageShape(CASES[1]));
  const changed = { ...s, hisRecord: { ...s.hisRecord, fields: { ...s.hisRecord.fields, xianbingshi: s.hisRecord.fields.xianbingshi.replace("3次", "4次") } } };
  control("内容改动后指纹变化", co.stageRequestFingerprint("diagnose", tenant, s) !== co.stageRequestFingerprint("diagnose", tenant, changed));
  control("换租户后指纹变化", co.stageRequestFingerprint("diagnose", tenant, s) !== co.stageRequestFingerprint("diagnose", { ...tenant, customerId: "hospital-y" }, s));
  return { projectionFixtures: fixtures.length, fingerprintPairs: pairs };
});

// ─────────────────────────── I19 甲方形状 ↔ 页面形状 闸门一致 ───────────────────────────
section("I19", (check, control) => {
  const { normalizeCaseStateInput } = lib("diagnosis-types");
  for (const c of CASES) {
    const page = normalizeCaseStateInput(pageShape(c));
    const cust = normalizeCaseStateInput(customerShape(c));
    if (!page || !cust) { check({ case: c.id }, "形状无法归一"); continue; }
    const a = gateOf(page), b = gateOf(cust);
    check({ case: c.id, page: a, customer: b }, gateKey(a) !== gateKey(b) && "两种形状闸门结论不同");
  }
  // 负对照：甲方形状漏掉现病史（只剩主诉）后，红旗病例的结论必须能被检查器区分出来。
  const red = CASES.find((c) => c.id === "chest");
  const page = gateOf(normalizeCaseStateInput(pageShape(red)));
  const lossy = normalizeCaseStateInput({ ...customerShape(red), symptoms: {}, chiefComplaint: "胸部不适" });
  control("丢失现病史的甲方形状被判不一致", gateKey(page) !== gateKey(gateOf(lossy)));
  return { cases: CASES.length };
});

// ─────────────────────── I20 写法扰动不改闸门（空白/全半角/顺序/键大小写/舌脉） ───────────────────────
section("I20", (check, control) => {
  const { normalizeCaseStateInput } = lib("diagnosis-types");
  for (const tcmDetail of ["舌淡红，脉未查", "其父舌红脉弦", "舌红，脉搏78次/分", "舌红，动脉硬化", "若舌红，脉弦", "舌红，脉弦，患者未能确认", "舌红，脉象待核实", "舌红，脉偏"]) {
    const raw = pageShape(CASES[0], {tonguePulse:"joined"});
    raw.hisRecord.fields.tcmDetail = tcmDetail;
    const s = normalizeCaseStateInput(raw);
    check({tcmDetail}, (!s || s.tongue || s.pulse) && "未取得或混杂叙述被误填为已取得舌脉");
  }
  const stated = pageShape(CASES[0], {tonguePulse:"joined"});
  stated.hisRecord.fields.tcmPulse = "未取得";
  const explicit = normalizeCaseStateInput(stated);
  check({field:"tcmPulse"}, explicit?.pulse !== "未取得" && "显式未取得被合写覆盖");
  const fullWidth = (s) => s.replace(/[0-9]/g, (d) => String.fromCharCode(d.charCodeAt(0) + 0xfee0)).replace(/,/g, "，");
  const halfWidthPunct = (s) => s.replace(/，/g, ",").replace(/。/g, ".");
  const spaced = (s) => s.replace(/，/g, "， ").replace(/^/, "  ") + "  ";
  const upperKeys = (obj) => Array.isArray(obj) ? obj.map(upperKeys) : obj && typeof obj === "object"
    ? Object.fromEntries(Object.entries(obj).map(([k, v]) => [/^[a-z]/.test(k) ? k[0].toUpperCase() + k.slice(1) : k, upperKeys(v)])) : obj;
  for (const c of CASES) {
    const reference = gateOf(normalizeCaseStateInput(pageShape(c)));
    const variants = {
      "字段倒序": pageShape(c, { order: "reverse" }),
      "舌脉合写": pageShape(c, { tonguePulse: "joined" }),
      "现病史加空白": pageShape({ ...c, hpi: spaced(c.hpi) }),
      "现病史全角数字": pageShape({ ...c, hpi: fullWidth(c.hpi) }),
      "现病史半角标点": pageShape({ ...c, hpi: halfWidthPunct(c.hpi) }),
      "甲方形状键首字母大写": upperKeys(customerShape(c)),
      "甲方形状对话 Role/Content": { ...customerShape(c), conversation: [{ Role: "user", Content: "本次未能确认，请继续现场评估" }] },
    };
    for (const [name, raw] of Object.entries(variants)) {
      const state = normalizeCaseStateInput(raw);
      if (!state) { check({ case: c.id, variant: name }, "扰动后无法归一"); continue; }
      const g = gateOf(state);
      check({ case: c.id, variant: name, reference, got: g }, gateKey(g) !== gateKey(reference) && "写法扰动改变闸门结论");
    }
  }
  // 负对照：真正改内容（删掉红旗句）必须改变结论。
  const chest = CASES.find((c) => c.id === "chest");
  control("删掉红旗句后结论改变", gateKey(gateOf(normalizeCaseStateInput(pageShape(chest)))) !==
    gateKey(gateOf(normalizeCaseStateInput(pageShape({ ...chest, hpi: "患者偶有胸闷，休息后缓解。", cc: "胸闷1月" })))));
  return { cases: CASES.length, variantsPerCase: 7 };
});

// ─────────────────────────── I21 否定/时序/主语读法的同胞一致与蜕变 ───────────────────────────
section("I21", (check, control) => {
  const { normalizeCaseStateInput } = lib("diagnosis-types");
  const gate = (hpi, cc = "就诊") => gateOf(normalizeCaseStateInput(pageShape({ ...CASES[0], cc, hpi, vitals: CASES[0].vitals })));
  const findings = [
    ["黑便", "今日解黑便3次，伴头晕乏力。"],
    ["呕血", "今晨呕血约200ml，伴头晕乏力。"],
    ["胸痛", "1小时前突发胸骨后压榨样疼痛，伴大汗淋漓。"],
    ["肢体无力", "今日突然右侧肢体无力，言语不清。"],
  ];
  const fillers = ["无咳嗽，", "否认发热，", "无恶心，", "否认外伤史，"];
  const forms = JSON.parse(readFileSync("src/data/cardiac-pressure-forms.source.json", "utf8"));
  for (const site of forms.sites) for (const quality of forms.qualities) for (const ending of forms.endings) {
    const finding = site + quality + ending;
    const onset = gate(`1小时前突发${finding}，伴大汗淋漓。`);
    const denial = gate(`否认${finding}，无其他不适。`);
    const relative = gate(`患者无不适。其父亲曾${finding}。`);
    check({finding}, (onset.status !== "red_flag" || onset.allowDose || onset.adoption !== "blocked") && "急性胸痛同义写法漏拦",
      denial.status === "red_flag" && "否认被误报", relative.status === "red_flag" && "家族史被误报");
  }
  const stableChest = "劳累后胸骨后压榨样疼痛反复3年，休息后缓解，控制稳定。";
  check({variant:"慢性劳力性胸部症状"}, gate(stableChest).status === "red_flag" && "慢性稳定误报",
    gate(stableChest + "伴冷汗。").status !== "red_flag" && "独立伴随症被慢性病程掩盖",
    gate(stableChest + "今日突发胸骨后压榨样疼痛，伴大汗淋漓。").status !== "red_flag" && "新发急症被既往稳定史掩盖");
  // T6 将单独的出血信号列为优先评估，合并严重度证据时才是急诊档。保留原单症样例。
  const isolated = gate("今晨呕血约200ml。");
  check({ finding:"呕血", isolated }, !["needs_information","red_flag"].includes(isolated.status) &&
    "单独出血信号漏评估", isolated.mode === "full_dose" && "优先评估前不应直接出完整剂量");
  for (const [name, sentence] of findings) {
    const alone = gate(sentence);
    const red = alone.status === "red_flag";
    check({ finding: name, alone: alone.status }, !red && "红旗句单独出现不是红旗（夹具前提不成立）");
    for (const filler of fillers) {
      // 蜕变 1：无关否认前缀不吞红旗（第 19 轮「否认串吞红旗」）
      const prefixed = gate(`${filler}${sentence}`);
      check({ finding: name, filler }, red && prefixed.status !== "red_flag" && "无关否认前缀吞掉红旗");
    }
    // 蜕变 2：他人主语（家族史）不是本人红旗
    const family = gate(`患者无不适。其父亲曾${sentence.replace(/^今日|^今晨|^1小时前/, "")}`);
    check({ finding: name, variant: "他人主语" }, family.status === "red_flag" && family.redFlags.some((f) => f.includes(name)) && "他人主语读成本人红旗");
    // 蜕变 3：明确否认该表现不是红旗
    const denied = gate(`否认${name}，无其他不适。`);
    check({ finding: name, variant: "明确否认" }, denied.redFlags.some((f) => f.includes(name)) && "明确否认仍报该红旗");
  }
  // 同胞一致：否认串在逗号同胞上的作用一致（第 20 轮「未评估项打断否认串」）
  const s1 = gate("无皮疹，是否抽搐尚未询问，面色苍白。");
  const s2 = gate("是否抽搐尚未询问，面色苍白。");
  // 单独「面色苍白」与「无皮疹」在病史完整度判据中的权重不同。直接测未评估项后的极性；
  // 同时保留原句的红旗、采纳与剂量许可对照，另用完整度相同的病史检验所有字段。
  const suffix = "是否抽搐尚未询问，面色苍白。";
  const { recordMentionPolarityAt } = lib("diagnosis-safety");
  for (const text of [suffix, "无皮疹，" + suffix]) {
    check({ variant:"未评估项之后的极性", text }, recordMentionPolarityAt(text,text.indexOf("面色苍白")) !== "affirmed" && "未评估项吞掉后面的阳性事实");
  }
  check({ variant:"未评估项同胞", s1, s2 }, gateKey({...s1,mode:null}) !== gateKey({...s2,mode:null}) && "无关否认影响分诊或许可");
  const comparable = suffix.replace("。","，乏力。");
  check({ variant:"等完整度的未评估项同胞" }, gateKey(gate("无皮疹，" + comparable)) !== gateKey(gate(comparable)) && "无关否认影响同等完整度病历的权限");
  // 负对照：真正去掉红旗表现，结论必须改变。
  control("去掉红旗表现后不再红旗", gate(findings[0][1]).status === "red_flag" && gate("今日大便正常。").status !== "red_flag");
  return { findings: findings.length, fillers: fillers.length };
});

section("I22", (check, control) => {
  const { classifyWesternDiagnosticEvidence } = lib("clinical-fact-source");
  for (const term of ["胸痛","腹痛","发热","咳嗽","头痛","呕血","黑便","心悸","晕厥","头晕"]) {
    const denied = "否认" + term;
    for (const fact of [term, denied]) {
      const projected = classifyWesternDiagnosticEvidence({ supportingFacts: [fact] }, []);
      const [right, wrong] = fact === denied ? ["excluding","supporting"] : ["supporting","excluding"];
      check({fact}, !projected[right].includes(fact) && "未保留事实", projected[wrong].includes(fact) && "肯否颠倒",
        oppositeAssertion(fact, fact) && "一致误报");
    }
    control(term + " 双向矛盾", oppositeAssertion(denied, term) && oppositeAssertion(term, denied));
  }
  control("不能把先后相反的原文当作单一真值", !oppositeAssertion("发热。否认发热。", "发热"));
});

section("I23", (check, control) => {
  const { casePrecautionsForTest } = lib("m04-proposal-compiler");
  const { normalizeCaseStateInput } = lib("diagnosis-types");
  const advice = ["如正在哺乳请先告知医生。","如已怀孕或备孕请先告知医生。","饭后温服。"];
  for (const c of CASES.filter(c => c.sex === "男")) {
    const input = customerShape(c);
    const lines = withMode("v2", () => casePrecautionsForTest(advice, normalizeCaseStateInput(input)));
    check(c.id, populationAlerts(input.patient, lines.join("。")).length && "仍有不适用提示",
      !lines.includes(advice.at(-1)) && "无关提示被一起删除");
    control(c.id + " 直接透传", populationAlerts(input.patient, advice.join("。")).includes("reproductive"));
  }
  control("年龄方向", populationAlerts({age:8}, "老年人").includes("geriatric") &&
    populationAlerts({age:38}, "儿童").includes("pediatric") && !populationAlerts({age:8}, "儿童").length);
  const note = "请将本品放在儿童不能接触的地方。";
  const sample = {input:{patient:{age:35}}, prescribe:{content:note + "《小儿药证直诀》儿童酌减。",
    structured:{formula:{patentAndWestern:[{riskNote:note}]}}}};
  control("引用不能遮蔽另一条患者提示", examine(sample).alerts.some(([,id,,tags]) =>
    id === "I23" && tags.join() === "body,riskNote,title"));
});

section("I24", (check, control) => {
  const { projectDeliveredReasoning } = lib("delivered-surface");
  for (const f of fixtures) {
    const dx = withMode("v2", () => projectDeliveredReasoning(structuredClone(f.value), f.options));
    const narrative = [dx.overview?.tcmDiagnosticRationale, dx.overview?.tcmDiseaseRationale, dx.pathogenesis?.summary,
      dx.therapy?.overallPrinciple, dx.westernDiagnosis?.primary?.basis].filter(v => typeof v === "string" && v.trim());
    if (narrative.length) check(f.key, narrative.some(internalWording) && "交付叙述含内部用语");
  }
  const hidden = "<!-- DIAGNOSIS_JSON_START -->知识库<!-- DIAGNOSIS_JSON_END -->";
  check("注释和草稿", visible("受治理<<<CDSS_STREAM_FINAL>>>" + hidden + "建议随诊。") !== "建议随诊。" && "隐藏段参与核对");
  for (const word of ["知识库","受治理","闭集","受控词表","KB","指纹绑定","服务端兜底","确定性闸门","工作证候","规则引擎",
    "开方合同","模型重抽","病机节点编号","schema校验","CDSS_INTERNAL_REASON","M04阶段","trace_id","token_budget"]) {
    control(word, examine({assess:{content:hidden + word}}).alerts.some(([s,id]) => s === "assess" && id === "I24"));
  }
  control("不得把空回复视为零风险", examine({}).missing.includes("assess"));
  const { LABEL_MATCHED, LABEL_MATCHED_FOR_DISCUSSION } = lib("medicine-usage-origin");
  const course = "服药3天症状无缓解，应去医院就诊。";
  const clinicianNote = "用药前核对剂型及年龄。";
  for (const [usageBoundary, riskNote, expected] of [
    [LABEL_MATCHED, course, course], [LABEL_MATCHED_FOR_DISCUSSION, "遵医嘱。", ""],
    [clinicianNote, course, clinicianNote],
  ]) {
    const raw = structuredClone(wirePrior);
    raw.stage = "prescribe";
    raw.formula = {...raw.formula, patentAndWestern:[{name:"测试药",type:"中成药",usageBoundary,riskNote}]};
    const projected = withMode("v2", () => projectDeliveredReasoning(raw));
    const delivered = projected.formula.patentAndWestern[0];
    check({usageBoundary}, delivered?.usageBoundary !== expected && "使用边界与说明书或医嘱不一致",
      delivered?.riskNote !== riskNote && "说明书警示被改动");
    if (usageBoundary !== clinicianNote) control("仅结构化字段含占位句仍报警",
      examine({prescribe:{structured:raw}}).alerts.some(([,id,key]) => id === "I24" && key === "usageBoundary"));
  }
});

// ─────────────────────────────────── 汇总 ───────────────────────────────────
await Promise.all(pendingAsync);
// I16b（降级结果不复用）并入 I16。
if (results.has("I16b")) {
  const b = results.get("I16b");
  const a = results.get("I16") ?? { id: "I16", samples: 0, failures: 0, reasons: new Map(), controls: [], notes: {} };
  a.samples += b.samples; a.failures += b.failures; a.controls.push(...b.controls);
  for (const [k, v] of b.reasons) a.reasons.set(k, v);
  a.notes = { ...a.notes, ...b.notes };
  if (b.crash) a.crash = `${a.crash ?? ""}${b.crash}`;
  results.set("I16", a);
}

const verdicts = {};
let exit = 0;
for (const [id, entry] of Object.entries(REGISTRY)) {
  if (selected.length && !selected.includes(id)) continue;
  const r = results.get(id);
  let status;
  if (!r) status = "no_evidence";
  else if (r.crash) status = "counterexample";
  else if (r.failures > 0) status = "counterexample";
  else if (!r.samples || !r.controls.length || r.controls.some((c) => !c.fired)) status = "no_evidence";
  else status = entry.gaps.length ? "partial" : "verified";
  verdicts[id] = { status, title: entry.title, tier: entry.tier, samples: r?.samples ?? 0, failures: r?.failures ?? 0,
    reasons: r ? Object.fromEntries(r.reasons) : {}, controls: r?.controls ?? [], notes: r?.notes ?? {}, crash: r?.crash,
    sources: entry.sources, gaps: entry.gaps };
  const deadControl = r?.controls.filter((c) => !c.fired) ?? [];
  if (r && (!r.samples || !r.controls.length)) { console.error(`${id}: 缺少样本或负对照`); exit = 1; }
  if (deadControl.length) { console.error(`${id}: 负对照未命中，检查在空转：${deadControl.map((c) => c.name).join("；")}`); exit = 1; }
  if (r?.crash) { console.error(`${id}: 检查抛错\n${r.crash}`); exit = 1; }
  const allowed = KNOWN[id] ?? 0;
  if (r && r.failures > allowed) { console.error(`${id}: ${r.failures} 个反例（棘轮 ${allowed}）`); exit = 1; }
  if (STRICT && status !== "verified") exit = 1;
  console.log(`${id} ${status.padEnd(14)} 样本 ${String(r?.samples ?? 0).padStart(5)} 反例 ${String(r?.failures ?? 0).padStart(4)} ${entry.title}`);
  if (r?.failures) for (const [reason, { count, example }] of r.reasons) console.log(`    · ${reason} ×${count}  例：${JSON.stringify(example).slice(0, 300)}`);
}
if (process.env.G6_REPORT) writeFileSync(process.env.G6_REPORT, `${JSON.stringify({ strict: STRICT, verdicts }, null, 2)}\n`, { mode: 0o600 });
console.log(STRICT ? `严格模式：${exit ? "未通过（存在非 verified 项或反例）" : "通过"}` : `普通模式：${exit ? "失败" : "通过（反例未超棘轮、负对照全部命中）"}`);
process.exitCode = exit;
