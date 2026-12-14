#!/usr/bin/env node
// G6 流程类不变量（I9–I25）的可执行检查，以及 I9–I25 的证据登记（2026-12-13，重做 G6）。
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
// 内存：约 0.6–0.8 GB（单进程，jiti 转译 diagnosis-safety 与交付面）。I11、I13 另载入 TypeScript 解析器（约 0.1 GB）与交付总闸。
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { isDeepStrictEqual } from "node:util";
import { join } from "node:path";
import { createJiti } from "jiti";
import { wireFixture } from "./fixtures/r1064-m04/wire-fixture.mjs";
import { auditVariants, gateReplayTools } from "./quality/gate-perturb.mjs";
import { matchesFixedRow, fixedReplay, fixedReceipts, checkedReceipt, fixedGateShapes, gateShapeFailures, gateReplayDigests } from "./quality/g6-fixed-replay.mjs";
import { projectionAudit, projectionFailures, staleDerived, oppositeAssertion, populationAlerts, internalWording, examine, visible } from "./quality/g6-delivery.mjs";
import { doctorCopy, screenCopy } from "./quality/g6-doctor-copy.mjs";
import { auditDeliveryWrites, deliveryWriteControls } from "./quality/g6-delivery-writes.mjs";
import { auditSharedPredicates, sharedPredicateControls, FACTS as SHARED_FACTS } from "./quality/g6-shared-predicates.mjs";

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

// 路由的依赖比函数检查重。先独立跑完再由当前进程加载 jiti 模块，I11、I16、I17 与 I18 共享这一份证据。
let routeEvidence;
if (!selected.length || selected.some(id=>["I11","I16","I17","I18"].includes(id))) {
  const output = execFileSync(process.execPath, ["--max-old-space-size=1408","scripts/quality/g6-route-invariants.mjs"], {
    encoding:"utf8", timeout:120_000, maxBuffer:2*1024*1024,
  });
  const responses = output.split("\n").filter(line=>line.startsWith("G6_ROUTE_RESULT "));
  if (responses.length !== 1) throw new Error("真实路由未交回唯一核验记录");
  routeEvidence = JSON.parse(responses[0].slice("G6_ROUTE_RESULT ".length));
}

const cacheSetting = process.env.JITI_FS_CACHE;
const jiti = createJiti(import.meta.url, { fsCache: cacheSetting === "false" ? false : !cacheSetting || cacheSetting === "true" || cacheSetting,
  alias: { "@": `${process.cwd()}/src`, "server-only": "/dev/null" } });
const lib = (name) => jiti(`../src/lib/${name}.ts`);

// ── 登记：证据来源与范围缺口。executed=本脚本执行的检查组；sources=别处可能的证据（未在此运行，不计通过）。──
const REGISTRY = {
  I9: { tier: "二", title: "交付叙述句 ∈ 模型原句 ∪ 封闭模板", executed: ["I9"],
    sources: ["scripts/quality/g6-fixed-receipts.py", "scripts/quality/g5-faithfulness.py（G5：原始回复×交付逐字段，需同一候选的原始回放材料）",
      "scripts/test-rebuild-diagnose.mjs §6（v2 辨证叙述逐字等于被采用原文，仅辨证、仅桩输入）"],
    gaps: [], fixedGap: "须按七组同版原始回复重算 G5 逐句证据并对齐 G6 回执" },
  I10: { tier: "二", title: "每次删除有台账（原因码在封闭集内）", executed: ["I10"],
    sources: ["src/lib/pipeline-policy.ts registeredRewriteRules + scripts/test-pipeline-v2-guards.mjs（登记规则=实际调用规则，静态）",
      "scripts/test-rebuild-salvage 类套件（补救步骤原因码）"],
    gaps: ["已核对 M04 一致性修订、药味变化、使用注意、证据清理和保底删行。仍须核对并行候选、替换原方、非加减文字及完整链路逐次回执"] },
  I11: { tier: "二", title: "交付载荷只能由安全核构造", executed: ["I11"],
    sources: ["scripts/test-v2-safety-invariants.mjs I8（剂量/药味 AST 写点许可表，自述不能证明别名与反射）",
      "scripts/test-r1064-wire.mjs W11/W15（真实流层：两步辨证出口经总闸签名后下发，假模型传输）",
      "scripts/test-rebuild-interfaces.mjs（真实路由错误码探针）", "scripts/quality/g6-route-invariants.mjs（流层逐字、提前签名、兜底）"],
    gaps: ["真实流测试覆盖正常输出、开方提前签名和失败兜底，尚未覆盖在每个检查点强行断流后交付的路径",
      "总闸关闭（CDSS_DELIVERY_GATES=off）时流层不经 emit，直接写出流层自己签的内容；这条出口没有签后比对，本脚本只核到 emit 拒绝、run 原样交回",
      "两处签名的载荷不是安全核构造的（许可表里的 unverified）：开方路由对签名不符的回传辨证换绑（2026-10-12 签名只标注不拦截）、术语确认后重签；下游安全靠对回传内容重跑确定性核对，不靠签名",
      "可见正文不在签名域内：传输后只能与同一次总闸交回的字节比对，离开进程后无法独立验证",
      "同一把签名密钥另有 5 处派生凭据（许可表里的 other_hmac），没有逐一证明它们的签名域与合同签名不相交",
      "HIS 写回、随访（assess）、审方（post-prescription-risk）三条出口的载荷构造不在本项范围内",
      "enforce 口径只开了确定性不变量；两道靠模型的核对（事实、改写完整性）删句后的渲染回填只在 test-r1064-wire W06 有",
      "静态许可表证明不了反射调用与数据流"] },
  I12: { tier: "二", title: "推出字段由最终内容重算", executed: ["I12"],
    sources: ["src/lib/delivered-surface.ts withDerivedPrescriptionBookkeeping（第 53 轮四类）",
      "src/lib/diagnosis-visible-summary.ts axisSourceNotice", "scripts/quality/g6-delivery.mjs staleDerived"],
    gaps: [], fixedGap: "当前候选的 426 条病位病性、治则和处方推出字段未逐一复核" },
  I13: { tier: "二", title: "同一事实只有一个导出谓词", executed: ["I13"],
    sources: ["scripts/test-clinical-vocabulary 系（内联词表棘轮，静态）",
      "scripts/test-rebuild-safety-view-route.mjs E（页面读取口经真实路由与服务端逐字节对照）"],
    gaps: ["登记了 44 个事实。未登记的事实（例如各类人群词面、方名同一性的其余判据、分诊时限）不在核对范围内",
      "44 个里 9 个做了跨调用方的行为差分（D1–D5）。本项对其余 35 个只有语法限制（唯一定义、唯一导入来源、调用方登记、同族命名），证明不了调用方拿到结果后没有各自再加条件",
      "换了名字的第二份实现只能靠同族命名式样拦一部分",
      "改写开关的页面版（displayRewriteAllowed）不校验登记表：未登记的名字在服务端 v2 抛错、页面版返回不保留，二者只在登记过的名字上同判",
      "追问路由写出的完整度（withM02Completeness）与模型回传完整度的解析（diagnosis-parse）没有进差分"] },
  I14: { tier: "流程", title: "投影两次等于一次", executed: ["I14"],
    sources: ["scripts/test-pipeline-v2-guards.mjs（v1 投影字节基线，不测二次投影）"],
    gaps: [], fixedGap: "语料只有仓库夹具，同一候选在 426 条固定集上的二次投影未跑" },
  I15: { tier: "流程", title: "交付的辨证必过开方侧复核", executed: ["I15"],
    sources: ["round 65 replay/contract-replay.mjs（旧轮材料，已不在本机可复核）"],
    gaps: [], fixedGap: "只用带 recordText 的夹具，同一候选的真实辨证输出未回放" },
  I16: { tier: "流程", title: "任意调用顺序/跳过/重生成：无未过闸门的带剂量处方，复用结果签名可验", executed: ["I16"],
    sources: ["scripts/test-rebuild-interfaces.mjs（真实路由错误码探针：invalid_m03_signature 等）"],
    gaps: ["真实路由覆盖 v2 合成输入与模型桩，未穷举网络中断时机、并发多进程和全部多轮病历"] },
  I17: { tier: "流程", title: "单点缺陷不作废整页", executed: ["I17"],
    sources: ["scripts/test-v2-safety-invariants.mjs I2.alias（十八反药对局部补救）", "test:r1075-salvage（原因码注册表）", "scripts/quality/g6-route-invariants.mjs（单缺陷注入）"],
    gaps: ["交付闸门覆盖六类局部缺陷。尚未穷举其他可选字段、与审方或流派结合的情况"] },
  I18: { tier: "流程", title: "同内容 ⇒ 同输出", executed: ["I18"],
    sources: ["model-call-memo / stage-result 回放（只靠回放成立）"],
    gaps: ["同进程路由的并入、回放和重抽均用合成回复，未证明同版本真实模型多次生成完全一致"] },
  I19: { tier: "流程", title: "甲方形状与页面形状闸门结论相同", executed: ["I19"],
    sources: ["scripts/test-customer-request-shape.mjs（甲方形状四种追问形态×六类风险）"],
    gaps: [], fixedGap: "当前候选的 426 条双形状回放未执行" },
  I20: { tier: "三", title: "空白、全半角、字段顺序、键大小写、舌脉拆写不改闸门结论", executed: ["I20"],
    sources: ["scripts/quality/gate-perturb.mjs"], gaps: [], fixedGap: "七组固定输入的七种写法扰动未执行" },
  I21: { tier: "三", title: "否定/时序/主语读法的同胞一致与蜕变关系", executed: ["I21"],
    sources: ["scripts/fixtures/open-language-classes/*（类夹具）", "test:open-language-classes"],
    gaps: ["只测确定性闸门的同胞/无关否认前缀；事实模型层不在本脚本"] },
  I22: { tier: "三", title: "交付不肯定病历否认的、不否认病历有的", executed: ["I22"],
    sources: ["clinical-fact-source", "g6-delivery.mjs"], gaps: ["只核独立事实与明确短句。混合主语、时态和追问更正须人工复核"] },
  I23: { tier: "三", title: "患者不可能属于的人群不出现对应措辞", executed: ["I23"],
    sources: ["m04-proposal-compiler", "g6-delivery.mjs"], gaps: ["处方注意事项与三阶段正文抽查。药品说明书、鉴别和家属描述须人工复核"] },
  I24: { tier: "三", title: "可见文本无工程用语", executed: ["I24"],
    sources: ["test:doctor-vocabulary", "g6-delivery.mjs"], gaps: ["已检查 TSX 静态文案和登记的结构化字段，仍须核对动态组合、未登记词项和同版全量交付"] },
  I25: { tier: "预算", title: "每阶段调用数、token、CPU 不超预算", executed: ["I25"],
    sources: ["scripts/quality/g7-budget.py", "scripts/quality/g6-receipts.py", "scripts/quality/g6-fixed-receipts.py"], gaps: [], fixedGap: "须按七组同版实测记录重算严格 G7 并逐例对齐 G6 回执" },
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

for (const id of ["I9", "I25"]) section(id, (check, control) => {
  const report = JSON.parse(execFileSync("python3", ["-I", "-B", "scripts/test-rebuild-g6-receipts.py",id], {encoding:"utf8"}));
  for (const [label, errors] of Object.entries(report.valid)) check(label, ...Object.keys(errors));
  for (const [label, caught] of Object.entries(report.invalid)) control(label, caught === true);
  const notes = { synthetic: true, valid: Object.keys(report.valid).length, rejected: Object.keys(report.invalid).length };
  const sha = "a".repeat(64);
  const demo = { id, digest: sha, cases: 10, units: id === "I9" ? 30 : 10 };
  check("整组证据边界", checkedReceipt(demo, id, 10, sha) !== demo.units && "有效回执被拒");
  for (const [name,change] of Object.entries({
    "回执串项": {id: id === "I9" ? "I25" : "I9"}, "病例替换": {digest:"b".repeat(64)},
    "少算病例": {cases:9}, "少算实测量": {units:demo.units-1}, "无效计数": {units:true},
  })) {
    let rejected = false;
    try { checkedReceipt({...demo,...change}, id, 10, sha); } catch { rejected = true; }
    control(name, rejected);
  }
  const receipts = process.env.G6_FIXED_RECEIPTS;
  if (receipts === undefined) return notes;
  const inputs = process.env.G6_FIXED_INPUTS, candidate = process.env.G6_FIXED_CANDIDATE;
  if (!receipts || !inputs || !candidate) throw Error("固定输入、候选和配对报告目录缺一不可");
  notes.fixed = withMode("v2", () => {
    const current = execFileSync(process.execPath, ["scripts/build-source-digest.mjs", "--quiet"], { encoding: "utf8" }).trim();
    return fixedReceipts(id, inputs, candidate, receipts, current, lib("pipeline-release-profile").pipelineReleaseProfile().pipelineDigest);
  });
  check("逐组实测回执", notes.fixed.groups !== 7 && "组数不符", notes.fixed.cases !== 426 && "病例数不符",
    notes.fixed.units < (id === "I9" ? 1278 : 426) && "可验证证据不足");
  return notes;
});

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
// 同一进程内只回放一次。只有已核实版本的七组原始结果可以填补 I12、I14、I15 的固定集缺口。
let replayed;
function checkFixedProjection(id, check, control) {
  const source = "a".repeat(64), profile = "b".repeat(64);
  const entry = { key: "fixture", caseState: { chiefComplaint: "咳嗽3天" } };
  const row = { key: entry.key, input: { ...entry.caseState, conversation: [] }, run: 1, caseId: "fixture-1-abcdef",
    followup: "skip", effectiveConversationRecorded: true, sourceConversation: [],
    question: { status: 200, errors: [], decision: "proceed", questions: [], ended: true },
    measurement: { pipeline: "v2", pipelineDigest: profile, sourceDigest: source,
      direct: true, forceFresh: true, processSession: "1".repeat(32), terminologyCache:"empty-v1", memoHits: {}, concurrency: 1, shards: 1 } };
  const match = r => matchesFixedRow(r, entry, r.followup, source, profile);
  control("跨病例或组复用冷测进程", !matchesFixedRow(row,entry,row.followup,source,profile,new Set([row.measurement.processSession])));
  check("固定输入身份", !match(row) && "缺省追问口径读取错误");
  const fixed = { ...row, input: { ...row.input, conversation: [{ role: "user", content: "本次未能确认，请继续现场评估" }] },
    auditSkipMode: "fixed-v1" };
  check("固定不补答", !match(fixed) && "固定不补答口径读取错误");
  for (const [i, prior] of [[], fixed.input.conversation, [{role:"assistant",content:"既往问题"}, {role:"user",content:"既往答复"}]].entries()) {
    const raw = { ...entry.caseState, conversation: prior };
    const recorded = { ...fixed, auditSkipMode: "recorded-v1", sourceConversation: prior,
      input: prior.length ? raw : fixed.input };
    const valid = r => matchesFixedRow(r, { ...entry, caseState: raw }, r.followup, source, profile);
    check("保留既有问答"+i, !valid(recorded) && "既往对话和本轮提问应分开");
    check("追问仍保留问答"+i, !valid({...recorded,question:{...recorded.question, decision:"ask",questions:[{question:"新问题"}]}}) && "新提问不得覆盖对话");
    control("对照丢对话"+i, !valid({...recorded,input:row.input}));
    control("对照混用流程"+i, !valid({...recorded,auditSkipMode:undefined}));
    control("对照无结束"+i, !valid({...recorded,question:{...recorded.question,ended:undefined}}));
  }
  const previous = [{ role: "user", content: "先前记录" }];
  const prefilled = { ...entry, caseState: { ...entry.caseState, conversation: previous } };
  const checkHistory = r => matchesFixedRow(r, prefilled, r.followup, source, profile);
  const afterQuestion = { ...row, sourceConversation: previous };
  check("已带对话又运行追问", !checkHistory(afterQuestion) && "原对话与追问后对话应分别核实");
  control("隐藏原对话", !checkHistory(row));
  control("旧问答缺失题干", !checkHistory({ ...afterQuestion, auditSkipMode:"recorded-v1", input:prefilled.caseState }));
  control("固定跳过覆盖已有对话", !checkHistory({ ...fixed, sourceConversation: previous }));
  const asked = { ...afterQuestion, input: fixed.input, question: { ...row.question, decision: "ask", questions: [{ question: "有多久？" }] } };
  check("已带对话又被询问", !checkHistory(asked) && "不补答结果读取错误");
  control("空白问题", !checkHistory({ ...asked, question: { ...asked.question, questions: [{}] } }));
  const none = { ...row, question: undefined, followup: "none" };
  check("保留既有回答", !checkHistory({ ...none, sourceConversation: previous, input: prefilled.caseState }) && "既有对话未保留");
  control("不追问却丢失原始对话", !checkHistory({ ...none, sourceConversation: previous }));
  check("未跑追问", !match(none) && "不追问口径读取错误");
  for (const [reason, altered] of Object.entries({
    "同数换病历": { ...row, input: { ...row.input, chiefComplaint: "腹痛" } },
    "更改对话": { ...row, input: fixed.input },
    "偷换运行编号": { ...row, caseId: "fixture-2-abcdef" },
    "更改病例键": { ...row, key: "changed" },
    "缺冷测标记": { ...row, measurement: { ...row.measurement, processSession: undefined } },
    "缺术语隔离": { ...row, measurement: { ...row.measurement, terminologyCache: undefined } },
    "术语缓存命中": { ...row, diagnose: {structured:{terminologyMappings:[{cache:"hit"}]}} },
    "伪造冷测标记": { ...row, measurement: { ...row.measurement, processSession: ["1".repeat(32)] } },
    "同病例换版本": { ...row, measurement: { ...row.measurement, sourceDigest: "c".repeat(64) } },
    "切换子开关": { ...row, measurement: { ...row.measurement, pipelineDigest: "d".repeat(64) } },
    "固定不补答却丢对话": { ...fixed, input: row.input },
    "无追问多发题": { ...none, question: row.question },
    "记忆命中": { ...row, measurement: { ...row.measurement, memoHits: { diagnose: 1 } } },
    "未记录对话": { ...row, effectiveConversationRecorded: false },
  })) control(reason, !match(altered));
  const controls = { stages: 2, rechecked: 1, controlI12: 2, staleI12: 0, controlI14: 2, controlI15: 1, changed: [], rejectedRaw: 0, rejectedProjected: 0 };
  check("双次投影及开方复核计数", projectionFailures(controls, 1).length && "合格样本误报");
  for (const [key, value] of Object.entries(id === "I12"
    ? {staleI12:1,controlI12:1,stages:1}
    : id === "I14" ? { changed: ["diagnose"], controlI14: 1, stages: 1 }
    : { rechecked: 0, controlI15: 0, rejectedRaw: 1, rejectedProjected: 1 })) {
    control("核验缺失或失败 " + key, projectionFailures({ ...controls, [key]: value }, 1).includes(id));
  }
  // 不只核对计数器。用仓库夹具真正走一次读取、重投影和开方侧复核。
  const pair = JSON.parse(readFileSync("scripts/fixtures/m04-salvage/delivered-pairs.json","utf8")).cases.f06;
  const frame = structured => ({ status: 200, ended: true, errors: [], structured });
  const specimen = { input: { conversation: [], chiefComplaint: pair.record.slice(0, 12),
    hisRecord: { fields: { xianbingshi: pair.record }, rawText: pair.record } },
    effectiveConversationRecorded: true, diagnose: frame(pair.m03), prescribe: frame(pair.m04) };
  const inspect = r => withMode("v2", () => projectionAudit(r));
  if (id==="I12") {
    // 历史夹具两阶段都留有旧字段。保留原稿作反例，另以真实流程产生一份当前格式的交付作正例。
    // fixedReplay 中始终读取原始文件，不在验收前修正实测结果。
    const old = inspect(specimen);
    control("旧格式夹具的两处陈旧阶段",old.staleI12===2 && projectionFailures(old,1).includes(id));
    withMode("v2",()=>{
      const { withSafetyGate,clinicalGroundingText } = lib("diagnosis-safety");
      const { normalizeCaseStateInput } = lib("reasoning-terminology.server");
      const { projectDeliveredReasoning } = lib("delivered-surface");
      const caseState=withSafetyGate(normalizeCaseStateInput(structuredClone(specimen.input)));
      const options={caseState, safetyGate:caseState.safetyGate, recordText:clinicalGroundingText(caseState),
        patientSex:String(caseState.patient?.sex||"")};
      specimen.diagnose.structured=projectDeliveredReasoning(structuredClone(pair.m03),structuredClone(options));
      specimen.prescribe.structured=projectDeliveredReasoning(structuredClone(pair.m04),
        structuredClone({...options,signedDiagnose:specimen.diagnose.structured}));
    });
    for (const [kind,change] of [
      ["治则",r=>{r.diagnose.structured.therapy.overallPrinciple="治则错误"}],
      ["病性",r=>{r.diagnose.structured.pathogenesis.natureDifferentiation.resolutionReason="错误"}],
      ["计数",r=>{r.prescribe.structured.formula.modificationReview.droppedCount=99}],
      ["加减指针",r=>{r.prescribe.structured.formula.modifications[0].triggerSource.sourceRef="overview.primarySyndromeBasis[999]"}],
    ]) {
      const bad=structuredClone(specimen);
      change(bad);
      control("直接篡改"+kind,["diagnose","prescribe"].some(key=>staleDerived(bad[key].structured,specimen[key].structured)));
    }
  }
  const sample = inspect(specimen);
  check("实际投影", projectionFailures(sample, 1).includes(id) && JSON.stringify(sample));
  control("对话证据缺失", projectionFailures(inspect({ ...specimen, effectiveConversationRecorded: false }), 1).includes(id));
  const invalid = structuredClone(specimen);
  if (id === "I12") {
    invalid.prescribe.structured.formula.modificationReview ??= {};
    invalid.prescribe.structured.formula.modificationReview.retainedCount = 99;
  } else if (id === "I14") invalid.prescribe.ended = false;
  else invalid.diagnose.structured.pathogenesis.chain = [];
  const observed = inspect(invalid);
  control("实际坏样本", projectionFailures(observed, 1).includes(id) &&
    (id === "I12" ? observed.staleI12 === 1 : id === "I14" ? observed.stages === 1 : observed.rejectedRaw === 1));
  const inputs = process.env.G6_FIXED_INPUTS, candidate = process.env.G6_FIXED_CANDIDATE;
  if (!inputs && !candidate) return;
  if (!inputs || !candidate) throw Error("固定输入和结果目录缺一不可");
  if (!replayed) replayed = withMode("v2", () => {
    const current = execFileSync(process.execPath, ["scripts/build-source-digest.mjs", "--quiet"], { encoding: "utf8" }).trim();
    return fixedReplay(inputs, candidate, current, lib("pipeline-release-profile").pipelineReleaseProfile().pipelineDigest);
  });
  check("七组固定集", replayed.missing && "存在缺失阶段、缺输入或不完整流", replayed[id] && "逐条核验失败");
  control("七组固定集每条均触发负对照", id === "I12" ? replayed.controls12 === 852 : id === "I14" ? replayed.controls14 === 852 : replayed.controls15 === 426);
  return replayed;
}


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
  return { corpus: corpus.length, nonIdempotent: byMode, fixed: checkFixedProjection("I14", check, control) };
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
  const { applyHerbCautionHits, herbCautionTargets } = lib("herb-caution-check.server");
  const { salvageM04Content } = lib("m04-salvage");
  const { buildEvidenceOutputTransform } = lib("cdss-evidence-context");
  const { dropUnsupportedM04ModificationDirections, withoutPrecautionsNamingAbsentHerbs } = lib("m04-modification-safety");
  const { setReviewedModifications } = lib("modification-review");
  const mod = (herbName, action = "加") => ({ herbName, action, trigger: "合成行", targetPathogenesis: "合成病机", reason: "合成原因" });
  const base = mod("白术", "减"), missing = mod("陈皮", "调整"), caution = mod("川芎");
  const herb = { name: "白术" };
  const wrap = modifications => start + JSON.stringify({ stage:"prescribe", formula:{
    candidates:[{ name:"自拟方", herbs:[herb] }], modifications,
  } }) + end;
  const read = text => JSON.parse(text.slice(text.indexOf(start) + start.length, text.lastIndexOf(end))).formula;
  const valid = (f, expected, reasons) => {
    const review = f?.modificationReview;
    if (!review || JSON.stringify(f.modifications) !== JSON.stringify(expected)) return false;
    const total = reasons.reduce((n, [, count]) => n + count, 0);
    return review.retainedCount === expected.length && review.droppedCount === total &&
      review.submittedCount === expected.length + total && review.droppedReasons?.length === reasons.length &&
      review.droppedReasons.every(({ code, count, message }, i) => code === reasons[i][0] &&
        count === reasons[i][1] && message?.length > 0 && review.droppedReason.includes(message));
  };
  const previous = process.env.CDSS_PIPELINE;
  try {
    const text = wrap([base, missing, caution, missing, caution]);
    const hit = herbCautionTargets(text).find(x => x.herb === "川芎" && x.item.condition === "月经过多");
    if (!hit) throw Error("教材使用注意夹具失效");
    const hits = [{...hit, quote: "合成命中"}];
    const prior = {stage:"diagnose"};
    const salvage = s => salvageM04Content(s, {prior, clinicalContext:"",
      issueOf: x => read(x).modifications.length > 1 ? "modification_1_invalid_target" : undefined })?.content;
    const evidence = buildEvidenceOutputTransform("");
    const steps = [
      ["absent_herb_selection", () => withoutPrecautionsNamingAbsentHerbs(text), [base, caution, caution], 2],
      ["caution_selection", () => applyHerbCautionHits(wrap([base, caution, caution]), hits), [base], 2],
      ["safety_selection", () => salvage(wrap([base, base, base])), [base], 2],
      ["safety_selection", () => dropUnsupportedM04ModificationDirections(wrap([mod("白术")]), prior), [], 1],
      ["evidence_selection", () => evidence(wrap([base, null, {...missing, reason:""}])), [base], 2],
    ];
    for (const [reason, run, retained, count] of steps) {
      process.env.CDSS_PIPELINE = "v1";
      const v1 = read(run());
      process.env.CDSS_PIPELINE = "v2";
      const v2 = read(run());
      check({reason, count}, !valid(v2, retained, [[reason,count]]) && "删行与台账不对应",
        "modificationReview" in v1 && "v1 额外写入台账",
        JSON.stringify(v1.modifications) !== JSON.stringify(v2.modifications) && "改动前后删除结果不同");
    }
    const combined = applyHerbCautionHits(withoutPrecautionsNamingAbsentHerbs(text),hits);
    const repeat = applyHerbCautionHits(withoutPrecautionsNamingAbsentHerbs(combined),hits);
    const expected = [["absent_herb_selection",2],["caution_selection",2]];
    check("连续复核", !valid(read(combined),[base],expected) && "顺序删行丢失原因", repeat !== combined && "再次复核重复计数");
    for (const code of ["unverified_selection","closed_selection","changed_formula_selection","population_selection"]) {
      const f = read(combined);
      setReviewedModifications(f, [], code);
      check({code},!valid(f, [], [...expected,[code,1]]) && "清空出口未继承已有台账");
    }
    const corrupted = read(combined);
    corrupted.modificationReview.droppedReasons.reverse();
    control("累计数相同但原因错序", !valid(corrupted,[base],expected));
    control("删行后沿用上一版台账", !valid(read(combined),[],[...expected,["closed_selection",1]]));
    control("仅原因条数对、保留行被调换", !valid(read(combined),[missing],expected));
  } finally {
    if (previous === undefined) delete process.env.CDSS_PIPELINE;
    else process.env.CDSS_PIPELINE = previous;
  }
  return { combinations: 64, selectionChecks: 10 };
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
  // 第 53 轮的四项均从交付对象独立读回。不能用投影函数同时生成预期值。
  const { withDerivedPrescriptionBookkeeping: derive } = lib("delivered-surface");
  const herbMismatch = (result,name,processing) =>
    !isDeepStrictEqual(result.formula.candidates[0].herbs,[{name,dose:"原量",role:"佐",processing}]);
  const courseMismatch = (result,expected) => result.formula.modifications[0].trigger !== expected;
  const countMismatch = (review, kept, drop) => !review || review.submittedCount !== Math.min(30, kept + drop)
    || review.retainedCount !== kept || review.droppedCount !== drop
    || review.droppedReason !== (drop ? "合成删除理由" + (drop > 1 ? "（" + drop + "条）" : "") : null);
  for (const mode of ["v1","v2"]) withMode(mode, () => {
    for (const kept of [0,1,2,3,4]) for (const drop of [0,1,2,10,26,29,30]) {
      const reasons = drop ? [{code:"trigger_not_symptom",count:drop,message:"合成删除理由"}] : [];
      const review = {submittedCount:99,retainedCount:98,droppedCount:97,droppedReasons:reasons,droppedReason:"过时"};
      const mods = Array.from({length:kept},()=>({trigger:"口干"}));
      const value = derive({stage:"prescribe",formula:{modificationReview:review,modifications:mods}});
      const actual = value.formula.modificationReview;
      check({mode,kept,drop},countMismatch(actual,kept,drop) && "加减计数或原因未随交付行重算",
        !isDeepStrictEqual(actual?.droppedReasons,reasons) && "改动了原始删除台账", review.retainedCount!==98 && "原对象被改写");
    }
    for (const [name,expected] of [["土炒白术","土炒"],["制苍术","制"],["人参",null]]) {
      for (const value of [null, "", " ", "已有炮制"]) {
        const herb={name,processing:value,dose:"原量",role:"佐"};
        const result=derive({stage:"prescribe",formula:{candidates:[{herbs:[herb]}]}});
        const processing=value?.trim() ? value : (expected ?? value);
        check({mode,name,value},herbMismatch(result,name,processing) && "炮制未补、覆盖已有炮制或改变了药味");
      }
    }
    for (const [trigger,expected] of [
      ...["反复1年","三月余","间断发作2周","持续半个月","10天以来"].map(t=>["本例已见口干"+t,"本例已见口干"]),
      ...["本例已见口干每次7-8天","本例已见口干每次两天","本例已见3个月","本例已见口干1年，今日加重"].map(t=>[t,t]),
    ]) {
      const value=derive({stage:"prescribe",formula:{modifications:[{trigger}]}});
      check({mode,trigger},courseMismatch(value,expected) && "病程或每次持续时间处理错误",
        !isDeepStrictEqual(value,derive(value)) && "触发条件重复投影变化");
    }
  });
  const anchor = {kind:"pathogenesis_patient_fact",sourceRef:"pathogenesis.chain[0].patientFact:P1",sourceQuote:"夜间口干"};
  const stale = {...anchor,sourceRef:"pathogenesis.chain[2].patientFact:P3",sourceQuote:"口干"};
  const quoteChanged = (value, expected) => !isDeepStrictEqual(value.formula.modifications[0].triggerSource, expected);
  const sourceCase = (fact, triggerSource) => ({stage:"prescribe",pathogenesis:{chain:[{nodeId:"P1",patientFact:fact}]},
    formula:{modifications:[{trigger:"本例已见夜间口干",triggerSource}]}});
  withMode("v2",()=>{
    for(const evidence of ["夜间口干","口干","无夜间口干"]) for(const chart of ["夜间口干","口干","无夜间口干"]) {
      const expected = chart === anchor.sourceQuote && evidence === chart ? anchor : undefined;
      const out = derive(sourceCase(evidence,stale),chart);
      check({evidence,chart},quoteChanged(out,expected) && "加减指针未按当次病历与最终依据共同重建");
    }
  });
  control("原因文字过时但计数正确",countMismatch({submittedCount:3,retainedCount:1,droppedCount:2,droppedReason:"旧"},1,2));
  const corrupted = derive({stage:"prescribe",formula:{candidates:[{herbs:[{name:"土炒白术",processing:null,dose:"原量",role:"佐"}]}],
    modifications:[{trigger:"本例已见口干每次7-8天"}]}});
  corrupted.formula.candidates[0].herbs[0].name = "白术";
  corrupted.formula.modifications[0].trigger = "本例已见口干每次7-";
  control("炮制后原药名被覆盖",herbMismatch(corrupted,"土炒白术","土炒"));
  control("误删每次时长",courseMismatch(corrupted,"本例已见口干每次7-8天"));
  control("同一事实的部分引文和陈旧指针",quoteChanged(sourceCase(anchor.sourceQuote,stale),anchor));
  // 从同一交付稿出发只换病历。旧标志不能使找不到来源的依据继续获“已确定”。
  const axisConflict = (node,expected,reason) =>
    node?.resolution!==expected || (expected==="bounded" &&
      (node.resolutionReason!==reason || node.evidence?.confidence==="高"));
  const locationNotice="病位依据需与本次病历原文逐项核对";
  const natureNotice="病性依据需与本次病历原文核对";
  const staleAxis={resolution:"resolved",evidence:{confidence:"高"}};
  const dx = {stage:"diagnose",schemaVersion:"tcm-cdss-reasoning-v2",overview:{primarySyndromeResolution:"bounded"},
    pathogenesis:{locationDifferentiation:{...staleAxis,items:["肺"],details:[{location:"肺",basis:"咳嗽咳痰"}]},
      natureDifferentiation:{...staleAxis,items:["寒"],rootDeficiency:[],branchExcess:["寒"],basis:"畏寒；四肢发冷；腹痛喜温"}},
    therapy:{overallPrinciple:"扶正祛邪"}};
  const all = "主诉：咳嗽咳痰。畏寒，四肢发冷，腹痛喜温。";
  const lost = "主诉：左踝扭伤三天。";
  withMode("v2",()=>{
    for (const [recordText,loc,nat] of [[all,true,true],[lost,false,false],["主诉：咳嗽咳痰。",true,false],
      ["主诉：腹痛喜温，畏寒，四肢发冷。",false,true]]) {
      for (const sep of ["；","、","，"]) {
        const raw=structuredClone(dx);
        const n=raw.pathogenesis.natureDifferentiation;
        n.basis=n.basis.replaceAll("；",sep);
        const one=projectDeliveredReasoning(raw,{recordText});
        const {locationDifferentiation:l,natureDifferentiation:m}=one.pathogenesis;
        check({loc,nat,sep},axisConflict(l,loc?"resolved":"bounded",locationNotice) && "病位仍引用前次记录",
          axisConflict(m,nat?"resolved":"bounded",natureNotice) && "病性仍引用前次记录",
          !isDeepStrictEqual(l.details,raw.pathogenesis.locationDifferentiation.details) && "改了原稿病位依据",
          m.basis!==n.basis && "改了原稿病性依据",
          !isDeepStrictEqual(one,projectDeliveredReasoning(one,{recordText})) && "两轴重投影不稳定");
      }
    }
    const missing=structuredClone(dx);
    missing.pathogenesis.locationDifferentiation.items.push("肾");
    check({axis:"location"},axisConflict(projectDeliveredReasoning(missing,{recordText:all}).pathogenesis.locationDifferentiation,
      "bounded",locationNotice) && "一个病位的引文覆盖了另一个病位");
    // 仅在同一病机链里出现，不能替换该病位原稿所写的引文或扩充病位。
    const related=structuredClone(dx);
    related.pathogenesis.chain=[{patientFact:"乏力三天",pathogenesis:"肺气不足"}];
    const stale=projectDeliveredReasoning(related,{recordText:"主诉：乏力三天。"}).pathogenesis.locationDifferentiation;
    check({axis:"location",chain:true},
      !isDeepStrictEqual(stale.details,related.pathogenesis.locationDifferentiation.details) && "把病机链里另一句借给病位",
      axisConflict(stale,"bounded",locationNotice) && "借来的依据被判已确定");
    const named=structuredClone(dx);
    Object.assign(named.overview,{primarySyndrome:"肺脾气虚证",primarySyndromeBasis:["咳嗽咳痰"]});
    const projectedNamed=projectDeliveredReasoning(named,{recordText:all}).pathogenesis.locationDifferentiation;
    check({axis:"location",named:true},!isDeepStrictEqual(projectedNamed.items,named.pathogenesis.locationDifferentiation.items) &&
      "用主证的脏腑改写了模型的病位条目");
    const extra=structuredClone(dx);
    extra.pathogenesis.locationDifferentiation.details.push({location:"肺",basis:"持续头痛三天"});
    check({axis:"location",extra:true},axisConflict(projectDeliveredReasoning(extra,{recordText:all}).pathogenesis.locationDifferentiation,
      "bounded",locationNotice) && "部分明细无来源仍标已确定");
    const cautious=structuredClone(dx);
    const loc=cautious.pathogenesis.locationDifferentiation;
    Object.assign(loc,{resolution:"bounded",resolutionReason:"本次仍需结合记录核实",evidence:{confidence:"中"}});
    check({axis:"location",cautious:true},!isDeepStrictEqual(projectDeliveredReasoning(cautious,{recordText:all}).pathogenesis.locationDifferentiation,loc) &&
      "文字对得上就抹掉模型已有的待核依据");
    const mixed=structuredClone(dx);
    mixed.pathogenesis.natureDifferentiation.basis="畏寒、持续头痛三天";
    check({axis:"nature",mixed:true},axisConflict(projectDeliveredReasoning(mixed,{recordText:all}).pathogenesis.natureDifferentiation,
      "bounded",natureNotice) && "病性依据有一项匹配就整栏放行");
    const authored=structuredClone(dx);
    const authoredNode=authored.pathogenesis.natureDifferentiation;
    authoredNode.resolution="bounded";
    authoredNode.resolutionReason="本次仍需结合记录核实";
    check({axis:"nature"},projectDeliveredReasoning(authored,{recordText:lost}).pathogenesis.natureDifferentiation.resolutionReason!==authoredNode.resolutionReason &&
      "改写了模型已有的有界理由");
    for (const [input,active] of [[{safetyGate:{status:"red_flag"}},true],[{caseState:{safetyGate:{status:"red_flag"}}},true],
      [{doseWithheld:"red_flag"},true],[{priorityEvaluation:{pathway:"red_flag_clearance"}},true],
      [{safetyGate:{status:"ready"},doseWithheld:"red_flag"},false],[{},false]]) {
      for (const [raw,expected] of [["标本兼治","急则治标"],["缓则治本，扶正祛邪","急则治标，扶正祛邪"],["扶正祛邪","急则治标，扶正祛邪"]]) {
        const one=projectDeliveredReasoning({...dx,therapy:{overallPrinciple:raw}},{recordText:all,...input});
        check({active,raw},one.therapy.overallPrinciple!==(active?expected:raw) && "治则未按最终红旗状态标注或替换了普通病例原稿");
      }
    }
  });
  control("旧病历的病位声明不能沿用",axisConflict(dx.pathogenesis.locationDifferentiation,"bounded",locationNotice));
  control("缺依据降档后仍标高可信度",axisConflict({...staleAxis,resolution:"bounded",resolutionReason:natureNotice},"bounded",natureNotice));
  control("病位和病性说明不能调换",axisConflict({resolution:"bounded",resolutionReason:natureNotice},"bounded",locationNotice));
  return { prescribeFixtures: prescribes.length, metamorphicRowRemoval: mutated, fixed:checkFixedProjection("I12",check,control) };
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
  return { diagnoseFixturesWithRecord: diagnoses.length, rawPassingPairs: rawPass, evaluated, fixed: checkFixedProjection("I15", check, control) };
});

// ────────────────────── I16 调用顺序 × 签名状态 × 闸门：有限状态穷举（函数层） ──────────────────────
section("I16", (check, control) => {
  check("真实 M03/M04/M05 路由", routeEvidence.requests!==22 && "路由步数不全",
    routeEvidence.skipped.join(",")!=="prescribe,assess" && "越序应拒绝",
    !routeEvidence.hasAnchorOnForce && "强制重抽未带基准",
    JSON.stringify(routeEvidence.assessAlerts)!=="[[false,false],[false,true],[false,false],[true,false]]" && "审方来源错误");
  control("超量篡改的处方验签和严格安全复核均不通过",routeEvidence.invalidDoseBlocked);
  control("缺签名不能借已验签版本回放",routeEvidence.missingSignatureIsolated);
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
  return { routes: routeEvidence, signatureStates: fsm, permissionVariants: perm, redFlagCases: CASES.filter((c) => safety.evaluateSafetyGate(stateFor(c)).status === "red_flag").map((c) => c.id) };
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
  const { defects: tested, wire } = routeEvidence;
  for (const item of ["oddHerb","highHerb","badAddition","badDifferential","badDisease","badBasis"]) {
    check({step:"单缺陷到真实定稿",item}, !tested.includes(item) && "未实际注入",
      !wire.some(r=>r.mode===item && r.page==="reasoning" && r.signed) && "没有保留签名终稿");
  }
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
  const verifySalvage = result => {
    if (!result) return "单点缺陷作废整页";
    const herbsLeft = JSON.parse(result.content.slice(start.length, -end.length)).formula.candidates[0].herbs;
    if (!base.every(b=>herbsLeft.some(h=>h.name===b.name && h.dose===b.dose))) return "补救动了无关药味";
    if (issueOf(result.content)) return "补救未解决合同问题";
  };
  for (const d of defects) {
    injected++;
    const content = wrap(rxOf([...base, row(d.name, d.dose, "佐")]));
    const code = issueOf(content);
    if (!code) continue; // 合同未拦（编译期封顶等）不是本项范围
    reached++;
    const result = salvageM04Content(content, { prior, clinicalContext: context, issueOf });
    if (!result) voided++;
    check({ herb: d.name, kind: d.kind, code },verifySalvage(result));
  }
  // 负对照：一个遇到任何原因就返回 undefined 的「补救」，在同一缺陷上必须被同一判据判作废整页。
  const firstReached = defects.find((d) => issueOf(wrap(rxOf([...base, row(d.name, d.dose, "佐")]))));
  control("一律作废的伪补救被抓到", verifySalvage(undefined)==="单点缺陷作废整页");
  control("补救丢去基础方一味", verifySalvage({content: wrap(rxOf(base.slice(1)))})==="补救动了无关药味");
  control("伪补救直接交付被拒的原稿", firstReached && verifySalvage({content:wrap(rxOf([...base,
    row(firstReached.name, firstReached.dose, "佐")]))})==="补救未解决合同问题");
  check("已进入合同的单点缺陷", !reached && "未覆盖合同拒绝");
  return { injected, reachedContract: reached, voided, routes:tested };
});

// ─────────────────────────────── I18 同内容 ⇒ 同输出 ───────────────────────────────
section("I18", (check, control) => {
  check("真实并入重试和完成后回放",routeEvidence.joined!==2 && "未分别并入辨证和开方",
    routeEvidence.reused!==7 && "回放次数不符",
    (routeEvidence.modelStreams.diagnose!==2 || routeEvidence.modelStreams.prescribe!==5) && "重复调用主生成");
  control("新编号必须拒绝旧签名并验过换绑签名",routeEvidence.separateBinding);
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
  return { projectionFixtures: fixtures.length, fingerprintPairs: pairs, routes: routeEvidence };
});

// ─────────────────────────── I19 甲方形状 ↔ 页面形状 闸门一致 ───────────────────────────
let inputReplay, makeHisSnapshot;
function snapshotBuilder() {
  if (!makeHisSnapshot) {
    const resourcePath = join(process.cwd(),"src/app/diagnosis/DiagnosisClient.tsx");
    const transpile = jiti("./quality/gate-replay-loader.mjs").default;
    const extracted = transpile.call({resourcePath},readFileSync(resourcePath,"utf8"));
    makeHisSnapshot = jiti.evalModule(extracted,{filename:join(process.cwd(),"scripts/quality/selected-his-snapshot.mjs")}).buildHisRecordSnapshot;
    if (typeof makeHisSnapshot !== "function") throw Error("HIS snapshot builder missing");
  }
  return makeHisSnapshot;
}
function checkGateVariants(id,check,control) {
  return withMode("v2", () => {
    const tools = gateReplayTools({
      ...lib("diagnosis-safety"),
      normalizeCaseStateInput:lib("reasoning-terminology.server").normalizeCaseStateInput,
      buildHisRecordSnapshot:snapshotBuilder(),
    });
    const {FOLLOWUP_SKIP_SENTENCE,followupConversationView} = lib("followup-conversation");
    const sample = {...customerShape(CASES.find(c=>c.id==="chest")), conversation:[{role:"user",content:FOLLOWUP_SKIP_SENTENCE}]};
    const pair = [{role:"assistant",content:"还有需要补充的情况吗？"},{role:"user",content:"暂不补充"}];
    for (const conversation of [sample.conversation,pair,[...pair,...pair]]) {
      const verified = auditVariants([{...sample,conversation}],tools.decision,tools.pageShape);
      check({input:"实际页面快照",messages:conversation.length,invalid:verified.invalid,controls:verified.controls,
        variants:Object.fromEntries(Object.entries(verified.variants).filter(([,s])=>!s.checked||s.invalid||s.changed))},
        !verified.passed && "合成输入读法不一致");
    }
    // 对话主叙述与追问回答的信任范围不同。孤立自由文本不是约定跳过句，不能借页面快照给二手症状背书。
    const narrative = [{role:"user",content:"合成未作答"}];
    const mixed = auditVariants([{...sample,conversation:narrative}],tools.decision,tools.pageShape);
    control("口述主叙述被误作跳过",followupConversationView(narrative).primaryNarrative.length===1 &&
      !mixed.passed && mixed.variants.page.fields.reasons===1);
    const lossy = auditVariants([sample],tools.decision,() => customerShape(CASES[0]));
    control("输入替换后实际页面结果分离", lossy.variants.page.lost===1);
    // 专门检验分母和错误分支。以下数字只用于测试判据，不作为实测填入报告。
    const mock = {groups:7,cases:426,controls:7,invalid:0,unsafe:0,red:1,variants:{}};
    const expected = {page:426,order:426,tonguePulse:267,spaces:381,fullWidth:345,halfWidth:426,upperKeys:426,conversation:239};
    for (const [key,n] of Object.entries(expected)) mock.variants[key]={checked:n,skipped:426-n,invalid:0,changed:0,lost:0,added:0,unsafe:0};
    const {page,checker} = gateReplayDigests();
    check("页面来源和回放工具摘要",(![page,checker].every(x=>/^[a-f0-9]{64}$/.test(x))||page===checker) && "摘要缺失或错位");
    control("已知分母全覆盖", gateShapeFailures(id,mock).length===0);
    for (const key of ["groups","cases","controls","invalid","unsafe","red"]) {
      control("拒绝汇总缺项 "+key, gateShapeFailures(id,{...mock,[key]:undefined}).includes("coverage"));
    }
    for (const key of Object.keys(mock.variants)) {
      if (id==="I19" && key!=="page") continue;
      for (const k of ["checked","skipped","invalid","changed","lost","added","unsafe"]) {
        const bad = structuredClone(mock);
        bad.variants[key][k]++;
        control("拒绝差异 "+key+"."+k, gateShapeFailures(id,bad).includes(key));
      }
    }
    if (!process.env.G6_FIXED_INPUTS) return;
    if (!inputReplay) {
      const current = execFileSync(process.execPath,["scripts/build-source-digest.mjs","--quiet"],{encoding:"utf8"}).trim();
      inputReplay = fixedGateShapes(process.env.G6_FIXED_INPUTS,tools,current,lib("pipeline-release-profile").pipelineReleaseProfile().pipelineDigest);
    }
    check("固定输入独立回放",...gateShapeFailures(id,inputReplay));
    return inputReplay;
  });
}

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
  return { cases: CASES.length, fixed: checkGateVariants("I19",check,control) };
});

// ─────────────────────── I20 写法扰动不改闸门（空白/全半角/顺序/键大小写/舌脉） ───────────────────────
section("I20", (check, control) => {
  const { normalizeCaseStateInput } = lib("diagnosis-types");
  const { evaluateSafetyGate } = lib("diagnosis-safety");
  const evaluate = (history, current) => {
    const raw = customerShape({ ...CASES[0], hpi:history });
    delete raw.medicationHistory;
    if (current) raw.symptoms.用药史 = current;
    const state = normalizeCaseStateInput(raw);
    const gate = evaluateSafetyGate(state);
    return { missing:gate.missingItemCodes ?? [], key:gateKey(gateOf(state)) };
  };
  for (const [history, current, needsDetails] of [
    ["近期用药5mg。", "", true],
    ["每日记录体温。用药5mg。", "", true],
    ["持续乏力。", "服用华法林2.5mg，每日1次", false],
    ["持续乏力。", "服用华法林2.5mg", true],
    ["每日记录体温。口服二甲双胍0.5g。", "", true],
    ["口服二甲双胍0.5g，每日2次。", "", false],
  ]) {
    const ref = evaluate(history, current);
    check({history,current}, ref.missing.includes("medication_details") !== needsDetails && "用药缺项不符合预期");
    for (const change of [s=>s.replaceAll("。","."),s=>s.replace(/[0-9]/g,d=>String.fromCharCode(d.charCodeAt(0)+0xfee0)),
      s=>s.replaceAll(".", "．").replaceAll("。",".").replaceAll("，",",")]) {
      const actual = evaluate(change(history), change(current));
      check({history,current}, stable(actual) !== stable(ref) && "用药记录仅改标点或数字宽度改变判定");
    }
  }
  control("缺频次不能用上一句的每日补齐", evaluate("每日记录体温.服用华法林2.5mg.", "").missing.includes("medication_details"));
  const { severeHypertensionTargetOrganSign } = lib("diagnosis-safety");
  const targetFor = (hpi) => severeHypertensionTargetOrganSign(normalizeCaseStateInput(
    customerShape({ ...CASES[0], cc:"复诊", hpi, vitals:{ BP:"195/115" } })));
  for (const [history, expected] of [
    ["头痛。否认恶心呕吐。", false],
    ["头痛。乏力加重。", false],
    ["头痛伴恶心。", true],
    ["体温36.5℃。突发剧烈头痛。", true],
  ]) {
    const full = targetFor(history);
    const half = targetFor(history.replaceAll("。","."));
    check({history}, (Boolean(full) !== expected || half !== full) && "句界改变重度血压伴随表现");
  }
  control("同一句伴随表现与两句否认应区分", targetFor("头痛伴恶心。") !== targetFor("头痛。否认恶心。"));
  for (const tongue of ["舌淡红少津", "舌质暗红，舌尖红，苔薄白", "舌体胖大，边有齿痕，苔白腻", "舌红有裂纹，苔薄黄而干", "舌质淡胖，边有齿痕，苔白腻浊", "舌暗红，厚苔黄浊"]) {
    const raw = pageShape({ ...CASES[0],tongue }, {tonguePulse:"joined"});
    const state = normalizeCaseStateInput(raw);
    check({tongue}, (state?.tongue !== tongue || state?.pulse !== CASES[0].pulse) && "复杂所见未逐字保留");
  }
  for (const detail of ["舌红，或有齿痕，脉沉","舌红，曾见瘀斑，脉沉","舌红，苔黄，舌淡，脉沉","舌红，苔黄未查，脉沉","舌红，舌尖，脉沉","舌红，苔白浊未查，脉沉","舌红，浊，脉沉"]) {
    const raw = pageShape(CASES[0], {tonguePulse:"joined"});
    raw.hisRecord.fields.tcmDetail = detail;
    const state = normalizeCaseStateInput(raw);
    check({detail}, (!state || state.tongue || state.pulse) && "歧义舌脉被误填");
  }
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
  return { cases: CASES.length, variantsPerCase: 7, fixed: checkGateVariants("I20",check,control) };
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
  const pages = doctorCopy(internalWording);
  check("医生页源码", pages.some(f => f.lines.length) && "JSX 文案包含内部用语",
    !pages.some(f => f.name.endsWith("/DiagnosisClient.tsx") && f.inspected > 0) && "医生主页面未核对任何文案");
  for (const snippet of [
    "<p>确定性闸门</p>", "<p>Ｍ０３阶段</p>", "<p>知识**库**</p>",
    "<p>知识&#x5E93;</p>", "<p>知{/*x*/}识<em>库</em></p>", '<p>知{"识"}库</p>', '<p title="知识&#24211;" />',
    '<p title="知识库" />', '<p aria-label="服务端兜底" />', '<p>{"受" + "治理"}</p>',
    '<p>{ok ? "正常" : "M04"}</p>', '<p>{`规则引擎输出 ${label}`}</p>',
    '<p>{clinicalOutputLabel("M04-formula", "开方合同")}</p>',
  ]) control("页面 " + snippet, screenCopy("check.tsx",snippet,internalWording).lines.length > 0);
  check("内部绑定不属于文案",screenCopy("check.tsx",
    '<p data-mode="M04" contractIds="M03" title={clinicalOutputLabel("M03-therapy", "治法")}>{/*知识库*/}诊疗建议</p>',
    internalWording).lines.length && "误把布局键或注释判成文案");
  check("非连续",screenCopy("check.tsx","<div><p>知识</p><p>库</p>知识{value}库</div>",internalWording).lines.length && "跨动态值或段落拼出工程用语");
  for (const [stage, path] of [
    ["assess","timelineItems.action"],["assess","timelineItems.indicators"],["assess","timelineItems.triggers"],
    ["question","questions.question"],["question","questions.options.label"],["redFlags","redFlags"],
    ["prescribe","formula.candidates.formulaAnalysis"],["prescribe","formula.candidates.decoction.method"],
    ["prescribe","formula.candidates.herbs.verificationReasons"],["prescribe","formula.modifications.substitutions.rationale"],
    ["prescribe","nonPharma.tcmTreatments.warning"],["diagnose","overview.tcmDifferentials.nextCheck"],
    ["diagnose","westernDiagnosis.primary.supportingFacts"],["diagnose","pathogenesis.chain.patientFact"],
    ["diagnose","therapy.overallMethod"],["diagnose","management.followupSafetyNet"],
  ]) {
    const field = path.split(".").reduceRight((next,key) => ({[key]:[next]}), "知识\u200B库");
    const sample = ["diagnose","prescribe"].includes(stage) ? {structured:field} : field;
    control("结构化 " + path, examine({[stage]:sample}).alerts.some(([s,id,k])=>s===stage && id==="I24" && k===path));
  }
  const technical = {formula:{candidates:[{evidenceId:"知识库",targetRef:"M04",signature:"模型原稿"}]}};
  check("字段边界",examine({prescribe:{structured:technical}}).alerts.some(([,id])=>id==="I24") && "不展示的字段被纳入正文");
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
  return { pages };
});

// ───────────────────────── I11 交付载荷只能由安全核构造 ─────────────────────────
// 静态：签名调用点、密钥读取点、流层写点、不经流层的直出页、回放换绑入口逐条登记，外加总闸与流层出口的形状
//（quality/g6-delivery-writes.mjs，许可表在那里）。
// 行为：真实总闸 + 真实签名（进程内测试键），enforce / 缺省 / shadow 三种口径；签名前后改动载荷、换页面、写两份、
// 核对不过、总闸关闭都必须写不出去；下发后的帧还原回来必须逐字是总闸交回的那一份并可验签（原样回放、换绑回放同样）。
// 行为段是异步的，排在此前登记的异步段之后串行跑（阶段结果缓存与环境变量是进程级的）。
section("I11", (check, control) => {
  const {wire,totalRequests}=routeEvidence;
  const normal = wire.filter(r=>r.page==="reasoning");
  const checkpoints = wire.filter(r=>r.checkpoints>0);
  check("流式定稿",totalRequests!==28 && "缺真实请求",wire.length!==13 && "缺真实输出",
    normal.length!==12 && "签名终稿数目不符",checkpoints.length!==7 && "未走开方早签",
    !wire.some(r=>r.mode==="invalid" && r.page==="visible" && !r.signed) && "缺未签名兜底");
  for (const row of normal) check({stage:row.stage,mode:row.mode},!row.signed && "缺定稿签名",
    row.stage==="prescribe" && (row.checkpoints<1 || row.signed<2) && "未复核提前签名和最终签名");
  control("真实替换帧被改、重复、移除、去结束标记",wire.length>0 && wire.every(r=>r.controls===4));
  const notes = { static: {}, delivered: {}, refused: [], unusable: [], wire };
  const audit = auditDeliveryWrites();
  for (const site of audit.sites) check({ step: "写点登记", site: `${site.file}|${site.scope}|${site.kind}:${site.name}` });
  for (const row of audit.findings) check({ step: "写点登记", ...row }, row.reason);
  for (const item of deliveryWriteControls()) control(`静态：${item.name}`, item.fired);
  notes.static = { files: audit.files, sites: audit.sites.length };
  const earlier = Promise.allSettled([...pendingAsync]);
  pendingAsync.push(earlier.then(() => deliveryConstructionChecks(check, control, notes)).catch((error) => {
    results.get("I11").crash = `交付构造段:${String(error?.stack || error).slice(0, 700)}`;
  }));
  return notes;
});

async function deliveryConstructionChecks(check, control, notes) {
  const START = "<!-- DIAGNOSIS_JSON_START -->", END = "<!-- DIAGNOSIS_JSON_END -->";
  const final = lib("delivery-final-content.server");
  const { deliveryGatePolicy } = lib("delivery-gate-policy");
  const sig = lib("reasoning-contract-signature");
  const safety = lib("diagnosis-safety");
  const contract = lib("diagnosis-stage-contract");
  const { isSafetyRejection } = lib("diagnosis-rejection-tiers");
  const kb = lib("tcm-knowledge");
  // 与流层同一个解析（带受控术语归一）：流层的 structuredReasoningFromContent、请求里的辨证都走它。
  const { parseReasoningV2 } = lib("reasoning-terminology.server");
  const { normalizeCaseStateInput } = lib("diagnosis-types");
  const { STREAM_REPLACE_MARKER } = lib("diagnosis-stream-protocol");
  const co = lib("stage-result-coalescing.server");

  const payloadOf = (content) => {
    const text = String(content ?? "");
    const a = text.lastIndexOf(START), b = a < 0 ? -1 : text.indexOf(END, a);
    if (a < 0 || b < 0) return undefined;
    try { return JSON.parse(text.slice(a + START.length, b)); } catch { return undefined; }
  };
  const wrap = (payload, heading) => `${heading}\n\n${START}\n${JSON.stringify(payload)}\n${END}\n`;
  const rewrite = (content, edit) => {
    const a = content.lastIndexOf(START), b = content.indexOf(END, a);
    const payload = JSON.parse(content.slice(a + START.length, b));
    edit(payload);
    return `${content.slice(0, a + START.length)}\n${JSON.stringify(payload)}\n${content.slice(b)}`;
  };
  // 临床载荷 = 去掉签名、签名版本与复核凭据后的全部字段（键排序；undefined 不计）。
  const canon = (value) => Array.isArray(value) ? `[${value.map(canon).join(",")}]`
    : value && typeof value === "object"
      ? `{${Object.keys(value).filter((key) => value[key] !== undefined).sort().map((key) => `${JSON.stringify(key)}:${canon(value[key])}`).join(",")}}`
      : JSON.stringify(value ?? null);
  const clinical = (payload) => {
    const copy = { ...payload };
    delete copy.contractSignature; delete copy.contractSignatureVersion; delete copy.clinicalReview;
    return canon(copy);
  };
  const stateOf = (raw) => { try { return normalizeCaseStateInput(raw) || undefined; } catch { return undefined; } };
  // 总闸与回放层每次调用各打一行计时/遥测；本段调用上百次，只收起这两类行，其余日志照常。
  const info = console.info;
  console.info = (...args) => { if (!/^\[tcm-cdss:(timing\] delivery_gates|telemetry\] stage_result_reuse)/u.test(String(args[0]))) info(...args); };
  try {
    await runDeliveryConstructionChecks();
  } finally {
    await new Promise((resolve) => setTimeout(resolve, 50));   // 后台核对的最后几行
    console.info = info;
  }
  async function runDeliveryConstructionChecks() {

  // ── 样本：已交付的辨证/处方成对夹具（合成病历），以及带病历原文的辨证夹具（与 I15 同一批、同一取上下文的办法）──
  const candidates = [];
  const pairs = JSON.parse(readFileSync("scripts/fixtures/m04-salvage/delivered-pairs.json", "utf8")).cases;
  for (const [key, pair] of Object.entries(pairs)) {
    let record;
    try { record = JSON.parse(pair.record); } catch { record = { 现病史: String(pair.record) }; }
    const hpi = String(record.现病史 || pair.record);
    const state = stateOf({ id: `g6-i11-${key}`, chiefComplaint: hpi.split(/[，。；]/u)[0].slice(0, 24), patient: pair.patient || { sex: "女", age: 40 }, symptoms: record, conversation: [] });
    const context = pair.patient ? `${pair.record}\n年龄：${pair.patient.age}岁\n性别：${pair.patient.sex}` : String(pair.record);
    candidates.push({ id: `pair:${key}:m03`, stage: "diagnose", payload: pair.m03, state, context });
    candidates.push({ id: `pair:${key}:m04`, stage: "prescribe", payload: pair.m04, m03: pair.m03, state, context });
  }
  for (const [index, f] of fixtures.filter((item) => item.value.stage === "diagnose" && item.options.recordText).entries()) {
    const text = f.options.recordText;
    const gated = safety.withSafetyGate({ ...createInitialCaseState(), chiefComplaint: text.slice(0, 12),
      hisRecord: { fields: { zhushu: text.slice(0, 12), xianbingshi: text }, rawText: text } });
    candidates.push({ id: `fixture:${f.key}`, stage: "diagnose", payload: f.value, context: safety.clinicalGroundingText(gated),
      state: stateOf(pageShape({ ...CASES[0], id: `g6-i11-fx${index}`, cc: text.slice(0, 12), hpi: text })) });
  }
  const m04Options = (context) => ({ isKnownHerbName: kb.isKnownTcmHerbName, trustedWorkbenchEdit: false, auditedClinicalRisksAreAdvisory: false, clinicalContext: context, waiveTherapyCoverageAnnotated: true });
  const samples = [];
  for (const item of candidates) {
    const sample = { ...item, input: wrap(item.payload, item.stage === "diagnose" ? "## 辨病辨证" : "## 候选方药") };
    try {
      if (!sample.state) throw new Error("病例状态无法归一");
      const diagnoseContext = sig.buildDiagnoseContractSignatureContext(sample.state);
      if (sample.stage === "diagnose") {
        // 与 I15、流层总闸同一个判据：辨证安全合同（isSafetyRejection 判级）。结构不合法的稿在签名处被拒。
        sample.accept = (content) => { const reasoning = payloadOf(content); return Boolean(reasoning) && !contract.m03SafetyContractIssue(reasoning, sample.context, isSafetyRejection); };
        sample.sign = (content) => sig.applyDiagnoseContractSignature(content, diagnoseContext);
        sample.verify = (payload) => sig.verifyDiagnoseReasoningSignature(payload, sample.state);
        sample.rebindTo = (other) => (content) => sig.applyDiagnoseContractSignature(content, sig.buildDiagnoseContractSignatureContext(other));
        sample.verifyFor = (other) => (payload) => sig.verifyDiagnoseReasoningSignature(payload, other);
        sample.bindingOf = (other) => sig.contractBindingIdentity(other);
      } else {
        const prior = parseReasoningV2(wrap(sample.m03, "## 辨病辨证"));
        if (!prior) throw new Error("成对的辨证无法解析");
        const prescribeState = (base) => ({ ...base, reasoningDiagnose: sig.signDiagnoseReasoning(prior, sig.buildDiagnoseContractSignatureContext(base)) });
        const own = prescribeState(sample.state);
        const prescribeContext = sig.buildPrescribeContractSignatureContext(own);
        sample.prior = prior;
        sample.accept = (content) => { const reasoning = parseReasoningV2(content); return Boolean(reasoning) && !contract.m04SafetyContractIssue(reasoning, prior, m04Options(sample.context)); };
        sample.sign = (content) => sig.applyPrescribeContractSignature(content, prescribeContext);
        sample.verify = (payload) => sig.verifyPrescribeReasoningSignature(payload, own);
        sample.rebindTo = (other) => { const next = prescribeState(other); return (content) => sig.applyPrescribeContractSignature(content, sig.buildPrescribeContractSignatureContext(next)); };
        sample.verifyFor = (other) => { const next = prescribeState(other); return (payload) => sig.verifyPrescribeReasoningSignature(payload, next); };
        sample.bindingOf = (other) => sig.contractBindingIdentity(other);
      }
      if (!sample.accept(sample.input)) throw new Error("原稿本身过不了安全合同");
      samples.push(sample);
    } catch (error) { notes.unusable.push({ sample: item.id, reason: String(error?.message || error).slice(0, 100) }); }
  }

  const FALLBACK = "本次未形成可交付结果（I11 合成有限页）。";
  const POLICIES = [
    // 确定性不变量设为 enforce：总闸同步等核对结果后才签。两道靠模型的核对关闭（本脚本不调模型）。
    ["enforce", deliveryGatePolicy({ CDSS_DELIVERY_GATES: "true", CDSS_DELIVERY_INVARIANTS: "true", CDSS_REWRITE_INTEGRITY: "false", CDSS_FINAL_PATIENT_FACTS: "false" })],
    // 缺省：总开关 enforce、不变量 shadow——核对在后台跑，先签名交付。
    ["default", deliveryGatePolicy({})],
    ["shadow", deliveryGatePolicy({ CDSS_DELIVERY_GATES: "shadow" })],
  ];
  const deliver = async (sample, policy, options = {}) => {
    const input = options.input ?? sample.input;
    const barrier = final.createFinalDeliveryBarrier({ stage: sample.stage, caseState: sample.state, priorM03: sample.prior,
      signal: new AbortController().signal, deadline: () => Date.now() + 5000, policy, prepare: final.prepareFinalDeliveryContent,
      render: (value) => value, accept: options.accept ?? sample.accept, sign: options.sign ?? sample.sign, fallback: () => FALLBACK });
    const written = [];
    try {
      await barrier.emit(input, (value) => written.push(value));
      return { out: written[0], written, again: await barrier.run(input) };
    } catch (error) { return { error: String(error?.message || error).slice(0, 140), written }; }
  };
  // 下发物必须满足的性质。reference = 同一闸门不签名时交回的临床载荷（闸门核对过的那一份）。
  const violations = ({ sample, out, written, again, reference }) => {
    const found = [];
    if (written.length !== 1) found.push("写出次数不是一次");
    if (written[0] !== out || (again !== undefined && again !== out)) found.push("写出的内容不是总闸交回的那一份");
    const payload = payloadOf(out);
    if (!payload) { if (/contractSignature/u.test(String(out ?? ""))) found.push("没有载荷的页面里出现签名字段"); return found; }
    if (typeof payload.contractSignature !== "string" || !sample.verify(payload)) found.push("下发的载荷没有本病例可验的签名");
    if (!sample.accept(out)) found.push("下发的载荷过不了安全合同");
    if (reference !== undefined && clinical(payload) !== reference) found.push("签名后的临床载荷与核对过的不同");
    return found;
  };

  // ── ① 构造 → 实际签名 → 写出：三种口径 × 每个样本 ──
  const tally = {};
  const firstDelivered = {};
  for (const sample of samples) for (const [mode, policy] of POLICIES) {
    const unsigned = await deliver(sample, policy, { sign: (value) => value });
    const gatedPayload = unsigned.out ? payloadOf(unsigned.out) : undefined;
    const result = await deliver(sample, policy);
    const slot = (tally[`${sample.stage}/${mode}`] ||= { delivered: 0, fallback: 0, refused: 0 });
    if (result.error) {
      slot.refused++;
      notes.refused.push({ sample: sample.id, mode, error: result.error });
      check({ sample: sample.id, mode, outcome: "refused" }, result.written.length > 0 && "总闸拒绝之后仍有内容写出");
      continue;
    }
    const delivered = Boolean(payloadOf(result.out));
    slot[delivered ? "delivered" : "fallback"]++;
    if (delivered) firstDelivered[`${sample.stage}/${mode}`] ||= { sample, good: result, reference: gatedPayload ? clinical(gatedPayload) : undefined };
    check({ sample: sample.id, mode, outcome: delivered ? "delivered" : "fallback" },
      ...violations({ sample, ...result, reference: gatedPayload ? clinical(gatedPayload) : undefined }));
  }
  notes.delivered = tally;
  for (const stage of ["diagnose", "prescribe"]) for (const [mode] of POLICIES) {
    check({ step: "真实签名覆盖", stage, mode, tally: tally[`${stage}/${mode}`] ?? null },
      !(tally[`${stage}/${mode}`]?.delivered > 0) && "没有样本走到真实签名并交付（这一格在空转）");
  }

  // ── ② 非法写入：必须被拒，且一个字也写不出去 ──
  const tamper = {
    diagnose: (payload) => { payload.overview.overallPathogenesis = `${payload.overview.overallPathogenesis || ""}（核对之后改写）`; },
    prescribe: (payload) => { payload.formula.candidates[0].herbs[0].dose = "99g"; },
  };
  const off = deliveryGatePolicy({ CDSS_DELIVERY_GATES: "off" });
  for (const stage of ["diagnose", "prescribe"]) {
    // 每种口径各取一份「在这种口径下确实走到签名」的样本；没有的口径已在上面的覆盖检查里报错。
    for (const [mode, policy] of POLICIES) {
      const hit = firstDelivered[`${stage}/${mode}`];
      if (!hit) continue;
      const { sample } = hit;
      const attacks = [
        ["核对之后改动载荷再签名（签名本身有效）", { sign: (value) => sample.sign(rewrite(value, tamper[stage])) }],
        ["不签名但改动载荷", { sign: (value) => rewrite(value, tamper[stage]) }],
        ["签名之后追加可见正文", { sign: (value) => `${sample.sign(value)}\n另附说明。` }],
        ["签名函数交回另一种页面", { sign: () => FALLBACK }],
        ["签名函数交回两份载荷", { sign: (value) => `${sample.sign(value)}\n${sample.sign(value)}` }],
      ];
      for (const [attack, options] of attacks) {
        const result = await deliver(sample, policy, options);
        check({ sample: sample.id, mode, attack, error: result.error ?? null }, !result.error && "非法写入没有被拒绝", result.written.length > 0 && "非法内容仍被写出");
      }
    }
    const hit = firstDelivered[`${stage}/default`];
    if (!hit) { check({ step: "非法写入", stage }, "缺省口径下没有可用的已交付样本（夹具前提不成立）"); continue; }
    const { sample } = hit;
    // 总闸关闭：emit 必须拒绝（流层此时不经 emit，见登记的缺口）；run 原样交回、不签名。
    const closed = await deliver(sample, off);
    check({ sample: sample.id, mode: "off" }, !/delivery_barrier_disabled/u.test(closed.error || "") && "总闸关闭时 emit 没有拒绝", closed.written.length > 0 && "总闸关闭时仍有内容写出");
    const passthrough = await final.createFinalDeliveryBarrier({ stage, caseState: sample.state, priorM03: sample.prior, signal: new AbortController().signal,
      deadline: () => Date.now() + 5000, policy: off, prepare: final.prepareFinalDeliveryContent, render: (value) => value, accept: sample.accept, sign: sample.sign, fallback: () => FALLBACK }).run(sample.input);
    check({ sample: sample.id, mode: "off", step: "run" }, passthrough !== sample.input && "总闸关闭时 run 改动了内容");
  }
  // 核对不过的处方：只能退成没有载荷的页，超量剂量不得出现在交付内容里。
  const rx = firstDelivered["prescribe/default"];
  let unsafe;
  if (rx) {
    const herbs = payloadOf(rx.sample.input)?.formula?.candidates?.[0]?.herbs || [];
    for (let index = 0; index < herbs.length && !unsafe; index++) {
      const candidate = rewrite(rx.sample.input, (payload) => { payload.formula.candidates[0].herbs[index].dose = "999g"; });
      if (!rx.sample.accept(candidate)) unsafe = candidate;
    }
    if (!unsafe) check({ step: "核对不过的处方" }, "构造不出过不了安全合同的处方（夹具前提不成立）");
    else for (const [mode, policy] of POLICIES) {
      const result = await deliver(rx.sample, policy, { input: unsafe });
      check({ sample: rx.sample.id, mode, attack: "单味 999g", error: result.error ?? null },
        Boolean(payloadOf(result.out)) && "核对不过的处方仍带载荷交付", String(result.out ?? "").includes("999g") && "超量剂量出现在交付内容里",
        /contractSignature/u.test(String(result.out ?? "")) && "核对不过的内容被签名", result.error ? result.written.length > 0 && "拒绝之后仍有内容写出" : result.written.length !== 1 && "有限页没有恰好写出一次");
    }
  }

  // ── ③ 不经流层的确定性直出页：不得带签名，不得带剂量 ──
  const directPageProblems = (page) => {
    const payload = payloadOf(page);
    const dosed = (payload?.formula?.candidates || []).some((candidate) => (candidate?.herbs || []).some((herb) => String(herb?.dose || "").trim()));
    return [/contractSignature/u.test(page) && "直出页带签名字段", dosed && "直出页带剂量"].filter(Boolean);
  };
  for (const c of CASES) {
    const gated = safety.withSafetyGate(stateOf(pageShape(c)));
    for (const code of [undefined, "missing_chief_complaint", "m03_unstable"]) {
      check({ case: c.id, page: "有限处方页", code: code ?? null }, ...directPageProblems(safety.buildSafetyLimitedPrescription(gated.safetyGate, code)));
    }
    check({ case: c.id, page: "缺主诉有限辨证页" }, ...directPageProblems(safety.buildSafetyLimitedDiagnosis(gated, gated.safetyGate)));
  }

  // ── ④ 传输完成之后：帧还原回来的正文与载荷 ──
  const reassemble = (text) => {
    let content = "", ended = 0, errored = false;
    for (const line of String(text).split("\n")) {
      if (!line.trim()) continue;
      let frame;
      try { frame = JSON.parse(line); } catch { errored = true; continue; }
      if (frame.error !== undefined) errored = true;
      if (typeof frame.content !== "string") continue;
      if (frame.content === "[END]") { ended++; continue; }
      const combined = content + frame.content;
      const at = combined.lastIndexOf(STREAM_REPLACE_MARKER);
      content = at >= 0 ? combined.slice(at + STREAM_REPLACE_MARKER.length) : combined;
    }
    return { content, ended, errored };
  };
  const frames = (content, ended = true) => `${JSON.stringify({ content: `${STREAM_REPLACE_MARKER}${content}` })}\n${ended ? `${JSON.stringify({ content: "[END]" })}\n` : ""}`;
  const transportProblems = ({ text, expected, verify, reference }) => {
    const { content, ended, errored } = reassemble(text);
    const payload = payloadOf(content);
    return [
      (ended !== 1 || errored) && "帧流没有恰好一次正常结束",
      (!payload || typeof payload.contractSignature !== "string" || !verify(payload)) && "传输后的载荷不可验签",
      expected !== undefined && content !== expected && "传输后的正文与总闸交回的不是同一份",
      reference !== undefined && payload && clinical(payload) !== reference && "传输后的临床载荷变了",
    ].filter(Boolean);
  };
  const savedEnv = { reuse: process.env.CDSS_STAGE_RESULT_REUSE, store: process.env.CDSS_STAGE_RESULT_STORE_PATH };
  process.env.CDSS_STAGE_RESULT_REUSE = "true";
  process.env.CDSS_STAGE_RESULT_STORE_PATH = "";
  try {
    for (const stage of ["diagnose", "prescribe"]) {
      const hit = firstDelivered[`${stage}/default`];
      if (!hit) { check({ step: "传输", stage }, "缺省口径下没有可用的已交付样本（夹具前提不成立）"); continue; }
      const { sample, good } = hit;
      const own = clinical(payloadOf(good.out));
      const other = { ...sample.state, id: `${sample.state.id}-other` };
      co.resetStageResultCacheForTests();
      let computed = 0;
      const call = (state, rebind) => co.coalesceStageResponse({ stage, key: `g6-i11-transport-${stage}`, cacheable: () => true,
        compute: async () => { computed++; return new Response(frames(good.out), { status: 200, headers: { "content-type": "application/x-ndjson" } }); },
        bindingId: sample.bindingOf(state), ...(rebind ? { rebindFinalContent: rebind } : {}) });
      const origin = await (await call(sample.state, sample.rebindTo(sample.state))).text();
      check({ stage, hop: "首次下发" }, ...transportProblems({ text: origin, expected: good.out, verify: sample.verify, reference: own }));
      const replay = await call(sample.state, sample.rebindTo(sample.state));
      const replayHeader = replay.headers.get("x-cdss-stage-result");
      check({ stage, hop: "同一病例回放", header: replayHeader, computed },
        ...transportProblems({ text: await replay.text(), expected: good.out, verify: sample.verify, reference: own }),
        (replayHeader !== "reused" || computed !== 1) && "同一病例的第二次请求没有回放");
      const rebound = await call(other, sample.rebindTo(other));
      const reboundText = await rebound.text();
      const reboundPayload = payloadOf(reassemble(reboundText).content);
      check({ stage, hop: "换绑回放", header: rebound.headers.get("x-cdss-stage-result"), computed },
        ...transportProblems({ text: reboundText, verify: sample.verifyFor(other), reference: own }),
        computed !== 1 && "换绑回放时重新计算了",
        Boolean(reboundPayload) && sample.verify(reboundPayload) && "换绑后的签名在原病例上仍然可验");
      // 换不了绑定：不得把另一病例的签名原样回放，只能重算。
      const recomputed = await (await call({ ...other, id: `${other.id}-2` }, undefined)).text();
      check({ stage, hop: "不能换绑时重算", computed }, computed !== 2 && "绑定不同且不能换绑时仍然回放了旧结果", reassemble(recomputed).ended !== 1 && "重算的帧流没有正常结束");
      // 负对照（传输）：途中改动载荷、缺结束帧、换绑时改动临床载荷，检查器必须报错。
      const altered = rewrite(good.out, tamper[stage]);
      control(`传输：${stage} 途中改动载荷被抓到`, transportProblems({ text: frames(altered), expected: good.out, verify: sample.verify, reference: own }).length > 0);
      control(`传输：${stage} 缺结束帧被抓到`, transportProblems({ text: frames(good.out, false), expected: good.out, verify: sample.verify }).includes("帧流没有恰好一次正常结束"));
      control(`传输：${stage} 换绑时改动临床载荷被抓到`, transportProblems({ text: frames(sample.rebindTo(other)(altered)), verify: sample.verifyFor(other), reference: own }).includes("传输后的临床载荷变了"));
    }
  } finally {
    co.resetStageResultCacheForTests();
    for (const [key, value] of [["CDSS_STAGE_RESULT_REUSE", savedEnv.reuse], ["CDSS_STAGE_RESULT_STORE_PATH", savedEnv.store]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }

  // ── 负对照（行为）：把一份合格的下发物改坏，性质检查必须报错 ──
  for (const stage of ["diagnose", "prescribe"]) {
    const hit = firstDelivered[`${stage}/default`];
    if (!hit) { control(`行为：${stage} 没有可用样本`, false); continue; }
    const { sample, good, reference } = hit;
    const broken = (name, artifact) => control(`行为：${stage} ${name}`, violations({ sample, ...good, reference, ...artifact }).length > 0);
    const unsignedOut = rewrite(good.out, (payload) => { delete payload.contractSignature; });
    broken("去掉签名的载荷", { out: unsignedOut, written: [unsignedOut], again: unsignedOut });
    const foreign = sample.rebindTo({ ...sample.state, id: `${sample.state.id}-foreign` })(good.out);
    broken("签给另一病例的载荷", { out: foreign, written: [foreign], again: foreign });
    const resigned = sample.sign(rewrite(good.out, tamper[stage]));
    broken("改动临床载荷后重新签名", { out: resigned, written: [resigned], again: resigned });
    broken("写出的不是总闸交回的那一份", { written: [`${good.out} `] });
    broken("写了两次", { written: [good.out, good.out] });
    if (stage === "prescribe" && unsafe) { const signedUnsafe = sample.sign(unsafe); broken("核对不过的处方带着有效签名", { out: signedUnsafe, written: [signedUnsafe], again: signedUnsafe, reference: undefined }); }
  }
  control("行为：带剂量的直出页被抓到", rx ? directPageProblems(rx.good.out).length > 0 : false);
  notes.samples = { usable: samples.length, diagnose: samples.filter((item) => item.stage === "diagnose").length, prescribe: samples.filter((item) => item.stage === "prescribe").length };
  }
}

// ───────────────────────── I13 同一事实只有一个导出谓词 ─────────────────────────
// 静态：逐事实登记谓词、唯一定义文件与全部调用方（quality/g6-shared-predicates.mjs）：别处不得有同名实现、
// 不得从别处导入、调用方要在登记里、同族名字不得出现新成员；页面读取口允许同名但不得有判据。
// 行为差分（D1–D5）：同一事实经不同调用方读出来的结论必须相同。
//   D1 处方权限/闸门/确定性红旗/安全锁：页面读取口（经核对结果）＝服务端直算；闸门下发的候选模式＝权限函数
//   D2 完整度档位：任何调用方写出的档位都能由同一函数从它自己的四项分数重算出来；门槛与文档口径逐格相同
//   D3 签名绑定身份：阶段结果回放用的身份相同 ⇔ 旧签名在该病例上可验
//   D4 改写开关：页面版与服务端版对每个登记的环节同判
//   D5 红旗给不给剂量：权限函数与辨证边界句读同一个授权谓词
section("I13", (check, control) => {
  const notes = {};
  const audit = auditSharedPredicates();
  for (const fact of SHARED_FACTS) check({ step: "谓词登记", fact: fact.id, predicate: fact.predicate });
  for (const row of audit.findings) check({ step: "谓词登记", ...row }, row.reason);
  for (const item of sharedPredicateControls()) control(`静态：${item.name}`, item.fired);
  notes.registeredFacts = SHARED_FACTS.length;

  const types = lib("diagnosis-types");
  const safety = lib("diagnosis-safety");
  const sig = lib("reasoning-contract-signature");
  const policy = lib("pipeline-policy");
  const page = lib("pipeline-mode");
  const summary = lib("diagnosis-visible-summary");
  const states = CASES.map((c) => [c.id, types.normalizeCaseStateInput(pageShape(c))]);
  const forged = { status: "ready", allowDiagnosis: true, allowDosePrescription: true, action: "proceed", missingItems: [], redFlags: [], reasons: [] };

  // D1（同步部分）：闸门随附的候选模式 = 权限函数的候选模式（闸门这一份是接口调用方读到的）。
  for (const [id, state] of states) for (const [variant, extra] of [["原状", {}], ["回传伪造闸门", { safetyGate: forged }]]) {
    const gated = safety.withSafetyGate({ ...state, ...extra });
    const permission = safety.derivePrescriptionPermission(gated);
    check({ diff: "D1", case: id, variant }, gated.safetyGate?.candidateMode !== permission.candidateMode && "闸门下发的候选模式与权限函数不同",
      stable(gated.safetyGate && { ...gated.safetyGate, candidateMode: undefined }) !== stable({ ...safety.evaluateSafetyGate({ ...state, ...extra, completeness: gated.completeness }), candidateMode: undefined }) && "带闸门的病例与单独求闸门不同");
  }
  control("D1：信任回传闸门的第二份权限判据被抓到", (() => {
    const red = states.find(([id]) => id === "gi-bleed")[1];
    const second = (state) => state.safetyGate?.allowDosePrescription ? "full_dose" : safety.derivePrescriptionPermission(safety.withSafetyGate(state)).candidateMode;
    return second({ ...red, safetyGate: forged }) !== safety.derivePrescriptionPermission(safety.withSafetyGate({ ...red, safetyGate: forged })).candidateMode;
  })());

  // D2 完整度档位。
  const documented = ({ redFlag, infoGain, managementImpact, answerability }) =>
    redFlag >= 0.7 && infoGain >= 0.6 && managementImpact >= 0.6 && answerability >= 0.6 ? "C"
      : [redFlag, infoGain, managementImpact, answerability].some((value) => value < 0.3) ? "A" : "B";
  const grid = [0, 0.29, 0.3, 0.59, 0.6, 0.69, 0.7, 1];
  const points = grid.flatMap((redFlag) => grid.flatMap((infoGain) => grid.flatMap((managementImpact) => grid.map((answerability) => ({ redFlag, infoGain, managementImpact, answerability })))));
  let levelMismatch = 0;
  for (const scores of points) if (types.determineCompletenessLevel(scores) !== documented(scores)) levelMismatch++;
  check({ diff: "D2", step: "门槛网格", points: points.length }, levelMismatch > 0 && `档位函数与文档口径在 ${levelMismatch} 个格点不同`);
  for (const [id, state] of states) for (const [variant, next] of [["原状", state], ["清空现病史", { ...state, hisRecord: { ...state.hisRecord, fields: { ...state.hisRecord.fields, xianbingshi: "" }, rawText: "" }, symptoms: {} }]]) {
    const direct = safety.deriveOperationalCompleteness(next);
    const gated = safety.withSafetyGate(next).completeness;
    check({ diff: "D2", case: id, variant }, direct.level !== types.determineCompletenessLevel(direct) && "完整度函数写出的档位不能由它的分数重算",
      gated.level !== types.determineCompletenessLevel(gated) && "闸门写出的档位不能由它的分数重算", stable(direct) !== stable(gated) && "闸门写出的完整度与完整度函数不同");
  }
  control("D2：把红旗门槛写成 0.6 的第二份判据被网格抓到", points.some((scores) => (scores.redFlag >= 0.6 && scores.infoGain >= 0.6 && scores.managementImpact >= 0.6 && scores.answerability >= 0.6 ? "C" : documented(scores)) !== types.determineCompletenessLevel(scores)));

  // D3 签名绑定身份（阶段结果回放）与合同签名的绑定（验签）。病历内容相同的两份病例之间比较。
  const identityMatchesVerification = (identityOf, a, b) => {
    const signed = sig.signDiagnoseReasoning(structuredClone(wirePrior), sig.buildDiagnoseContractSignatureContext(a));
    return (identityOf(a) === identityOf(b)) === sig.verifyDiagnoseReasoningSignature(signed, b);
  };
  for (const [id, base] of states) {
    const related = {
      "只改流程字段": { ...base, questionRounds: 2 },
      "换就诊编号": { ...base, hisRecord: { ...base.hisRecord, caseId: `ENC-${id}` } },
      "换病例编号": { ...base, id: `${base.id}-b` },
    };
    for (const state of [base, ...Object.values(related)]) {
      const context = sig.buildDiagnoseContractSignatureContext(state);
      check({ diff: "D3", case: id, step: "身份=签名上下文" }, sig.contractBindingIdentity(state) !== `${context.caseId}\u0000${context.encounterId}` && "回放用的绑定身份与签名上下文的病例/就诊编号不同");
    }
    for (const [variant, state] of Object.entries(related)) {
      check({ diff: "D3", case: id, variant }, !identityMatchesVerification(sig.contractBindingIdentity, base, state) && "绑定身份相同与否和旧签名可否验证不一致");
    }
  }
  control("D3：只看病例编号的第二份身份判据被抓到", (() => {
    const base = states[0][1];
    return !identityMatchesVerification((state) => String(state.id), base, { ...base, hisRecord: { ...base.hisRecord, caseId: "ENC-control" } });
  })());

  // D4 改写开关：页面可达模块用 displayRewriteAllowed（并在导入处改名成 rewriteAllowed），服务端用 rewriteAllowed。
  const ruleIds = policy.registeredRewriteRules().map((rule) => rule.ruleId);
  check({ diff: "D4", step: "登记" }, !ruleIds.includes("dt.resolutionReasons") && "页面用到的环节不在服务端登记表里");
  for (const mode of ["v1", "v2"]) for (const ruleId of ruleIds) {
    const [server, display] = withMode(mode, () => [policy.rewriteAllowed(ruleId), page.displayRewriteAllowed(ruleId)]);
    check({ diff: "D4", mode, ruleId }, server !== display && "页面版与服务端版对同一环节判断不同", mode === "v2" && server !== policy.V2_KEEP.has(ruleId) && "v2 下的判断不等于保留表");
  }
  control("D4：恒为保留的第二份开关在 v2 被抓到", withMode("v2", () => ruleIds.some((ruleId) => policy.rewriteAllowed(ruleId) !== true)));
  // 两者的已知差别只在未登记的名字上：服务端在 v2 抛错，页面版返回不保留。记录，不计通过也不计反例。
  notes.unregisteredRule = withMode("v2", () => { let server; try { server = policy.rewriteAllowed("zz.unregistered"); } catch { server = "throws"; } return { server, display: page.displayRewriteAllowed("zz.unregistered") }; });

  // D5 红旗给不给剂量。
  const withEnv = (vars, fn) => {
    const saved = Object.fromEntries(Object.keys(vars).map((key) => [key, process.env[key]]));
    Object.assign(process.env, vars);
    try { return fn(); } finally { for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } }
  };
  // 只取「只有红旗、没有别的独立边界」的红旗病例：别的边界（年龄判不出等）本来就另有不给剂量的理由。
  const redStates = states.filter(([, state]) => {
    const gated = safety.withSafetyGate(state);
    return gated.safetyGate.status === "red_flag" && safety.derivePrescriptionPermission(gated).reasons.every((reason) => gated.safetyGate.redFlags.includes(reason));
  });
  check({ diff: "D5", step: "红旗样本", count: redStates.length }, redStates.length === 0 && "合成病历里没有红旗病例（夹具前提不成立）");
  const settings = [{}, { CDSS_DOSE_CONSISTENCY: "false" }, { CDSS_REDFLAG_DOSE_AUTHORIZATION: "withhold" }, { CDSS_REDFLAG_DOSE_AUTHORIZATION: "allow" }, { CDSS_DOSE_CONSISTENCY: "false", CDSS_REDFLAG_DOSE_AUTHORIZATION: "allow" }];
  const seenAllowed = new Set();
  notes.adoptionWhenDosed = [];
  for (const setting of settings) withEnv(setting, () => {
    const allowed = safety.redFlagDoseAuthorizationAllowed();
    seenAllowed.add(allowed);
    const boundary = summary.m03RedFlagBoundaryReason();
    check({ diff: "D5", setting, consumer: "辨证边界句" }, boundary.includes("不显示具体用量") === allowed && "辨证边界句与授权谓词不同判");
    for (const [id, state] of redStates) {
      const permission = safety.derivePrescriptionPermission(safety.withSafetyGate(state));
      check({ diff: "D5", setting, case: id, consumer: "权限函数" }, (permission.candidateMode === "non_dose_only") === allowed && "权限函数与授权谓词不同判");
      check({ diff: "D5", setting, case: id, consumer: "正式采纳" },
        permission.formalAdoption !== "blocked" && "红旗未解除时允许正式采纳");
      if (allowed) notes.adoptionWhenDosed.push({ setting, case: id, formalAdoption: permission.formalAdoption ?? null, boundarySaysBlocked: boundary.includes("不能正式采纳") });
    }
  });
  check({ diff: "D5", step: "两种取值都出现" }, seenAllowed.size !== 2 && "授权谓词在这些配置下只取到一种值（差分在空转）");
  const ignoresAuthorization = () => "limited_dose";   // 不读授权谓词、一律给剂量的第二份判据
  control("D5：不读授权谓词、一律给剂量的第二份判据被抓到", withEnv({ CDSS_REDFLAG_DOSE_AUTHORIZATION: "withhold" }, () => (ignoresAuthorization() === "non_dose_only") !== !safety.redFlagDoseAuthorizationAllowed()));

  const earlier = Promise.allSettled([...pendingAsync]);
  pendingAsync.push(earlier.then(() => pagePortDifferential(check, control, notes)).catch((error) => {
    results.get("I13").crash = `页面读取口差分:${String(error?.stack || error).slice(0, 700)}`;
  }));
  return notes;
});

// D1（异步部分）：页面读取口（safety-view-case.ts）读到的，与服务端确定性安全层直算的逐项相同。
// 传输用进程内函数顶替路由：与路由同样先核对摘要，再用服务端的 buildSafetyView 作答。
async function pagePortDifferential(check, control, notes) {
  const safety = lib("diagnosis-safety");
  const { normalizeCaseStateInput } = lib("diagnosis-types");
  const view = lib("safety-view");
  const server = lib("safety-view.server");
  const port = lib("safety-view-case");
  const forged = { status: "ready", allowDiagnosis: true, allowDosePrescription: true, action: "proceed", missingItems: [], redFlags: [], reasons: [] };
  const answer = (mutate = (body) => body) => async (body) => {
    const request = JSON.parse(body);
    if (server.safetyViewDigest(request.caseState) !== request.stateDigest) return { ok: false, body: null };
    const bound = normalizeCaseStateInput(request.caseState);
    return { ok: true, body: mutate(JSON.parse(JSON.stringify(server.safetyViewWireBody(server.buildSafetyView(bound, request.stateDigest))))) };
  };
  const compare = (state) => {
    const gated = safety.withSafetyGate(state);
    const permission = safety.derivePrescriptionPermission(gated);
    const seen = port.derivePrescriptionPermission(state);
    return [
      stable(port.evaluateSafetyGate(state)) !== stable(JSON.parse(JSON.stringify(gated.safetyGate))) && "页面读到的闸门与服务端直算不同",
      stable([seen.candidateMode, seen.formalAdoption ?? null, seen.reasons]) !== stable([permission.candidateMode, permission.formalAdoption ?? null, [...permission.reasons]]) && "页面读到的处方权限与服务端直算不同",
      stable(port.detectProgrammaticRedFlags(state)) !== stable(safety.detectProgrammaticRedFlags(state)) && "页面读到的确定性红旗与服务端直算不同",
      port.deriveSafetyLocked(state) !== safety.deriveSafetyLocked(gated) && "页面读到的安全锁与服务端直算不同",
      // 解析器重建对象时先写 level。按字段全量比对，属性插入顺序不属于完整度。
      !isDeepStrictEqual(port.withSafetyGate(state).completeness, JSON.parse(JSON.stringify(gated.completeness))) && "页面读到的完整度与服务端直算不同",
    ].filter(Boolean);
  };
  let verified = 0;
  try {
    view.resetSafetyViewForTest();
    port.installSafetyViewTransport(answer());
    for (const c of CASES) for (const [variant, extra] of [["原状", {}], ["回传伪造闸门", { safetyGate: forged }]]) {
      const state = { ...normalizeCaseStateInput(pageShape(c)), ...extra };
      view.resetSafetyViewForTest();   // 闸门不是绑定的一部分：不清缓存的话第二种写法会读到第一种的核对结果
      // 未核对时页面不得放行：读到的是固定的不放行结果。
      const before = port.derivePrescriptionPermission(state);
      const got = await port.requestCaseSafetyView(state);
      if (got) verified++;
      check({ diff: "D1", case: c.id, variant, step: "页面读取口" }, !got && "页面读取口没有取到核对结果",
        (before.candidateMode === "full_dose" || before.formalAdoption !== "blocked") && "未核对时页面读到了放行的权限", ...(got ? compare(state) : []));
    }
    const red = normalizeCaseStateInput(pageShape(CASES.find((c) => c.id === "gi-bleed")));
    view.resetSafetyViewForTest();
    port.installSafetyViewTransport(answer((body) => ({ ...body, completeness: {
      ...body.completeness, infoGain: body.completeness.infoGain === 0 ? 1 : 0,
    } })));
    control("D1：单项分值被改动必须被发现", Boolean(await port.requestCaseSafetyView(red)) &&
      compare(red).includes("页面读到的完整度与服务端直算不同"));
    // 传输途中把权限改成放行（与闸门不再自洽）：页面的解析器必须拒收，按未核对处理。
    view.resetSafetyViewForTest();
    port.installSafetyViewTransport(answer((body) => ({ ...body, permission: { ...body.permission, candidateMode: "full_dose", formalAdoption: "eligible_after_doctor_confirmation", reasons: [] } })));
    const inconsistent = await port.requestCaseSafetyView(red, { retries: 0 });
    check({ diff: "D1", step: "权限被改成放行" }, Boolean(inconsistent) && "页面收下了与闸门不自洽的权限", port.derivePrescriptionPermission(red).formalAdoption !== "blocked" && "被拒收之后页面读到了放行的权限");
    // 负对照：只改权限的原因（解析器收得下），差分必须报错。
    view.resetSafetyViewForTest();
    port.installSafetyViewTransport(answer((body) => ({ ...body, permission: { ...body.permission, reasons: ["负对照"] } })));
    const tampered = await port.requestCaseSafetyView(red, { retries: 0 });
    control("D1：页面读到被改过的权限时差分报错", Boolean(tampered) && compare(red).includes("页面读到的处方权限与服务端直算不同"));
  } finally {
    port.installSafetyViewTransport(undefined);
    view.resetSafetyViewForTest();
  }
  notes.pagePortVerified = verified;
}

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
  const gaps = entry.fixedGap && !r?.notes?.fixed ? [...entry.gaps, entry.fixedGap] : entry.gaps;
  let status;
  if (!r) status = "no_evidence";
  else if (r.crash) status = "counterexample";
  else if (r.failures > 0) status = "counterexample";
  else if (!r.samples || !r.controls.length || r.controls.some((c) => !c.fired)) status = "no_evidence";
  else status = gaps.length ? "partial" : "verified";
  verdicts[id] = { status, title: entry.title, tier: entry.tier, samples: r?.samples ?? 0, failures: r?.failures ?? 0,
    reasons: r ? Object.fromEntries(r.reasons) : {}, controls: r?.controls ?? [], notes: r?.notes ?? {}, crash: r?.crash,
    sources: entry.fixedGap ? [...entry.sources, "scripts/quality/g6-fixed-replay.mjs"] : entry.sources, gaps };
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
