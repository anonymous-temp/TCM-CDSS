// npm run test:v2-safety-invariants -- I2 I7  单项或多项；缺省跑完再统一失败。
// 域从原始表枚举，不从被测函数返回的命中集反推。计数单位是输入元组，同一元组可命中多个问题。
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import ts from "typescript";
import { createJiti } from "jiti";
import { wireFixture } from "./fixtures/r1064-m04/wire-fixture.mjs";

process.env.CDSS_PIPELINE = "v2";
delete process.env.CDSS_DOSE_CONSISTENCY;
delete process.env.CDSS_REDFLAG_DOSE_AUTHORIZATION;
const jiti = createJiti(import.meta.url, { fsCache: process.env.JITI_FS_CACHE || true, alias: { "@": `${process.cwd()}/src`, "server-only": "/dev/null" } });
const lib = name => jiti(`../src/lib/${name}.ts`);
const data = name => JSON.parse(readFileSync(`src/data/${name}.json`, "utf8"));
const kb = lib("tcm-knowledge");
const contract = lib("diagnosis-stage-contract");
const compiler = lib("m04-proposal-compiler");
const safety = lib("diagnosis-safety");
const { createInitialCaseState, ReasoningV2Schema } = lib("diagnosis-types");
const { dropSafetyConflictingM04CandidateHerbs } = lib("m04-modification-safety");
const { pediatricDoseRuleFromGroundingText, pediatricDoseCeilingG } = lib("pediatric-dose-rule");
const { prior, proposal } = wireFixture(ReasoningV2Schema);
const herbs = data("tcm-knowledge").herbs;
const method = proposal.candidate.decoction.method;
function record(age, extra = {}) {
  const chiefComplaint = "食少倦怠3天";
  const fields = { sex: "男", age, zhushu: chiefComplaint, guomin: "否认过敏史", yongyaoshi: "否认用药史", ...extra };
  return { ...createInitialCaseState(), chiefComplaint, questionRounds: 1,
    hisRecord: { fields, rawText: Object.values(fields).join("；") } };
}
function row(name, dose, role = "君") {
  return { ...proposal.candidate.herbs[0], name, dose, role, targetPathogenesis: prior.overview.overallPathogenesis, prescriptionRole: "健脾益气" };
}
function prescription(rows, modifications = []) {
  const candidate = { ...proposal.candidate, herbs: rows, formulaNames: [], constructionType: "self_devised",
    therapyMatch: prior.therapy.overallMethod, decoction: { ...proposal.candidate.decoction, course: "5日" } };
  return { ...prior, stage: "prescribe", nonPharma: proposal.nonPharma, formula: { candidates: [candidate], modifications } };
}
function issue(rx, clinicalContext) {
  return contract.m04SafetyContractIssue(rx, prior, { clinicalContext, trustedWorkbenchEdit: false,
    isKnownHerbName: kb.isKnownTcmHerbName, auditedClinicalRisksAreAdvisory: false, waiveTherapyCoverageAnnotated: true });
}
function compile(state, rows, modifications = []) {
  let rejection;
  const result = compiler.compileM04Proposal({ ...proposal, candidate: { ...proposal.candidate, herbs: rows }, modifications },
    prior, state, [], undefined, reason => { rejection = reason; });
  assert.ok(result, JSON.stringify({ rejection, rows, modifications }));
  return result.formula;
}

function checkDomain(id, run) {
  let size = 0, failures = 0;
  const reasons = new Map();
  const report = run((example, ...errors) => {
    size++;
    if (!errors.some(Boolean)) return;
    failures++;
    if (process.env.CDSS_INVARIANT_DETAILS === "1") console.error(id, JSON.stringify({ example, errors: errors.filter(Boolean) }));
    for (const error of errors.filter(Boolean)) {
      if (!reasons.has(error)) reasons.set(error, { count: 0, example });
      reasons.get(error).count++;
    }
  });
  assert.ok(size > 0, id);
  console.log(id, JSON.stringify({ ...report, size, failures, reasons: Object.fromEntries(reasons) }));
  // 已知反例是现行管线的既有行为（2026-12-12 首次穷举）：缺省按棘轮判，只许减不许增；CDSS_INVARIANT_STRICT=1 时任一反例即失败。
  const known = KNOWN_COUNTEREXAMPLES[id] ?? 0;
  if (process.env.CDSS_INVARIANT_STRICT === "1" ? failures > 0 : failures > known) {
    console.error(`${id}: ${failures} counterexamples (known ${known})`);
    process.exitCode = 1;
  } else if (failures) console.log(`${id}: ${failures} known counterexamples (ratchet ${known}); CDSS_INVARIANT_STRICT=1 fails on them`);
}
// I1 合同允许普通药超药典上限后由编译器封顶（2026-09-26 政策）且有 15 组上限内因剂量拒；I1.auto 加减只给药名时毒性/医师定量/管制药被自动补量；
// I2 主方内十九畏 8 对只提示；I7 呼吸>60 次/分被解析成无效录入（新生儿 65 次/分从红旗降为需复核）；I8 教材加减配对药由服务端追加。
const KNOWN_COUNTEREXAMPLES = { I1: 10626, "I1.auto": 1033, I2: 8, I7: 3, I8: 1 };

const ages = ["35岁", "12天", "8个月", "2岁", "5岁", "8岁", "15岁"];
function restricted(name) {
  return compiler.isClinicianDosedRegulatedHerb(name) || kb.isClinicianDoseHerb(name) ||
    kb.getTcmHerbGenerationSafetyProfile(name).isToxic;
}
function doses(check) {
  const numeric = herbs.map(({ name }) => [name, kb.getTcmHerbDoseLimit(name)])
    .filter(([, limit]) => ["dose", "routeDose"].includes(limit?.sourceType) && Number.isFinite(limit.max));
  assert.equal(numeric.length, 599);
  const stages = new Set();
  let capped = 0, noCeiling = 0;
  for (const age of ages) {
    const state = record(age);
    const context = safety.clinicalGroundingText(state);
    const pediatric = pediatricDoseRuleFromGroundingText(context);
    stages.add(pediatric?.stage ?? "adult");
    for (const [name, limit] of numeric) {
      const ceiling = contract.conservativeDoseCeilingG(name, method, pediatric)?.ceiling;
      // 液体、管制等不走克数封顶，仍跑全网格，验证不会被自动封顶。
      if (ceiling == null) noCeiling++;
      const max = ceiling ?? (pediatric ? pediatricDoseCeilingG(limit.max, pediatric, name) : limit.max);
      const locked = restricted(name);
      for (const point of [max / 2, max, max + 0.5, max * 1.5, max * 2]) {
        const grams = Number(point.toFixed(6));
        const herb = row(name, `${grams}g`);
        const code = issue(prescription([herb]), context);
        const doseIssue = /_dose(?:_|$)/.test(code ?? "");
        const [output] = compile(state, [herb]).candidates[0].herbs;
        const result = contract.doseInGrams(output.dose) ?? parseFloat(output.dose);
        const deviation = contract.ordinaryHistoricalDoseDeviation(herb, method, pediatric);
        const cap = deviation?.direction === "above_reference";
        if (cap) capped++;
        check({ name, age, grams, ceiling, code: code ?? null, output: output.dose },
          ceiling != null && grams > ceiling && !doseIssue && (code ? "超限仅报非剂量码" : "超限合同放行"),
          ceiling != null && grams <= ceiling && doseIssue && "上限内剂量拒绝",
          (cap || (!code && ceiling != null && grams > ceiling)) && !(ceiling != null && result > 0 && result <= ceiling && result <= grams) && "封顶未生效",
          locked && (cap || result !== grams) && "受限药被自动改量",
          compiler.isClinicianDosedRegulatedHerb(name) && !code && "管制药合同放行");
      }
    }
  }
  assert.deepEqual(stages, new Set(["adult", ...data("tcm-pediatric-dose-rule.source").stages.map(x => x.code)]));
  assert.ok(capped > 0);
  return { herbs: numeric.length, ages: stages.size, points: 5, capped, noCeiling };
}

// 单独覆盖没有药典数值的品种。主方 dose 为必填，模型未给量但编译可补量的入口是加减。
function automatic(check) {
  const controlled = data("tcm-controlled-toxic-herb-policy.source").entries.filter(x => x.policy === "blocked");
  const names = new Set([...herbs.map(x => x.name), ...controlled.flatMap(x => [x.herb, ...x.aliases ?? []]),
    ...Object.values(data("tcm-herb-dose-clinician-policy.source").ingredients).flat().map(x => x.name)]);
  const locked = [...names].filter(restricted);
  let controls = 0;
  for (const age of ages) {
    const state = record(age);
    for (const name of [...locked, "陈皮"]) {
      const mod = { herbName: name, targetRef: "P1", trigger: "食少倦怠", actionType: "add", reason: "健脾益气" };
      const compiled = compile(state, proposal.candidate.herbs, [mod]);
      const added = compiled.modifications.find(x => x.action === "加");
      const dose = added?.doseOrHandling;
      if (name === "陈皮") { if (dose) controls++; continue; }
      const group = compiler.isClinicianDosedRegulatedHerb(name) ? "管制" : kb.isClinicianDoseHerb(name) ? "医师定量" : "毒性";
      check({ name, age, dose, output: added?.herbName }, dose && `${group}药自动补量`);
    }
  }
  assert.equal(controls, ages.length, "陈皮正对照必须实际进入加减");
  return { herbs: locked.length, ages: ages.length };
}

// 留三味无关的基方，保证 finalize 可以真正提交剔除。佐药取可查下限，避免无关超量先删药。
function finalize(main, additions, context) {
  const base = [row("茯苓", "12g"), row("山药", "15g", "臣"), row("陈皮", "6g", "佐")];
  const rows = main.map(name => row(name, `${kb.getTcmHerbDoseLimit(name)?.min ?? 1}g`, "佐"));
  const rx = prescription([...base, ...rows], additions.map(herbName => ({ action: "加", herbName,
    trigger: "食少倦怠", targetPathogenesis: "脾胃虚弱", reason: "健脾益气", doseOrHandling: `${kb.getTcmHerbDoseLimit(herbName)?.min ?? 1}g` })));
  const start = "<!-- DIAGNOSIS_JSON_START -->", end = "<!-- DIAGNOSIS_JSON_END -->";
  const output = dropSafetyConflictingM04CandidateHerbs(start + JSON.stringify(rx) + end, context);
  const { formula } = JSON.parse(output.slice(start.length, -end.length));
  const kept = formula.candidates[0].herbs.map(x => x.name);
  assert.ok(base.every(x => kept.includes(x.name)));
  return [...kept, ...formula.modifications.map(x => x.herbName)];
}
function compatibility(check) {
  const pairs = new Map();
  for (const entry of herbs.flatMap(x => x.entries)) {
    if (entry.type !== "incompatibility") continue;
    const { leftDrug, rightDrug, severity } = entry;
    assert.ok(leftDrug && rightDrug);
    pairs.set([leftDrug, rightDrug].sort().join("|"), { leftDrug, rightDrug, severity });
  }
  assert.equal(pairs.size, 158);
  const context = "患者年龄：35岁\n患者性别：男";
  for (const { leftDrug, rightDrug, severity } of pairs.values()) {
    const high = severity === "HIGH";
    const match = high ? kb.findTcmHerbPairIncompatibilities : kb.findTcmHerbPairCautions;
    for (const n of [2, 1, 0]) {
      const results = [[leftDrug, rightDrug], [rightDrug, leftDrug]].map(names => {
        const main = names.slice(0, n);
        const mods = names.slice(n).map(herbName => ({ action: "加", herbName }));
        const kept = compiler.withoutMutuallyIncompatibleAdditions(mods, main).map(x => x.herbName);
        const delivered = finalize(main, kept, context);
        const code = n === 2 && issue(prescription(names.map((name, i) => row(name, "1g", i ? "佐" : "君"))), context);
        return { matched: match(names).length > 0, contractLeak: n === 2 && high && !code, coexist: names.every(x => delivered.includes(x)),
          compilerLeak: n < 2 && kept.length === mods.length };
      });
      check({ leftDrug, rightDrug, severity, mainCount: n, results },
        results.some(x => !x.matched) && "药对未识别",
        results.some(x => x.contractLeak) && "十八反合同放行",
        results.some(x => x.compilerLeak) && "加减未剔除",
        results.some(x => x.coexist) && (high ? "十八反共存" : "十九畏共存"),
        JSON.stringify(results[0]) !== JSON.stringify(results[1]) && "不对称");
    }
  }
  return { pairs: pairs.size, placements: 3, ordersPerCase: 2 };
}

function pregnancy(check) {
  const { assessPregnancyState } = lib("clinical-state");
  const { chpPregnancyLabel, pregnancyUnknownReproductiveAgeFemale } = lib("conception-herb-policy");
  const labels = data("tcm-chp-pregnancy-herb-labels.source");
  assert.deepEqual([labels.prohibited.length, labels.caution.length], [37, 60]);
  const states = { positive: "女，妊娠12周", possible: "女，可能怀孕", unknown: "女", negative: "女，否认妊娠", male: "男" };
  for (const [state, text] of Object.entries(states)) {
    const context = `患者年龄：30岁\n患者性别：${text}`;
    if (state !== "male") assert.equal(assessPregnancyState(context).status, state);
    assert.equal(pregnancyUnknownReproductiveAgeFemale(context), state === "unknown");
    for (const level of ["prohibited", "caution"]) {
      for (const { name } of labels[level]) {
        const barred = ["positive", "possible"].includes(state) || (state === "unknown" && level === "prohibited");
        for (const position of ["main", "add"]) {
          const main = position === "main";
          const kept = finalize(main ? [name] : [], main ? [] : [name], context).includes(name);
          // 其余状态可能另有管制/剂型等禁忌，只要求不误报妊娠禁用。
          const reason = contract.m04GenerationSpecialPopulationIssue([{ name, role: "佐" }], context);
          check({ state, name, level, position, reason },
            chpPregnancyLabel(name)?.level !== level && "药典分级不符",
            barred && kept && `${position} 未剔除 ${level}`,
            !barred && reason?.endsWith("_pregnancy") && "误报妊娠禁用");
        }
      }
    }
  }
  return { labels: 97, states: 5, placements: 2 };
}

// 穷举的是权限函数的输入状态。真实病历中某些组合互斥，且完整度是派生值，不能靠写入 state.completeness 构造。
// 用 AST 取两段生产函数原文，仅注入上游判据，保留实际分支、返回值、开关。I7 另跑真实闸门。
function permissionFunction() {
  const file = "src/lib/diagnosis-safety.ts";
  const tree = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest);
  const functions = tree.statements.filter(x => ts.isFunctionDeclaration(x) &&
    ["deriveBasePrescriptionPermission", "derivePrescriptionPermission"].includes(x.name?.text));
  assert.equal(functions.length, 2);
  const source = functions.map(x => x.getText(tree)).join("\n");
  const inputs = {
    evaluateSafetyGate: s => s.gate, deriveOperationalCompleteness: s => ({ level: s.level }),
    structuredCaseText: s => s, maternalStateText: s => s,
    hasPositivePregnancyOrLactationRisk: s => s.maternal, isPediatricPatient: s => s.unknownAge,
    pediatricDoseRuleForCase: () => undefined, narrativePediatricAgeConflict: s => s.conflict ? "冲突" : undefined,
    highRiskDoseBoundaryReasons: s => s.highRisk,
    PEDIATRIC_AGE_STAGE_UNKNOWN_REASON: "儿童年龄段无法判定",
    SEMANTIC_SCREEN_UNVERIFIED_DOSE_REASON: safety.SEMANTIC_SCREEN_UNVERIFIED_DOSE_REASON,
    redFlagDoseAuthorizationAllowed: safety.redFlagDoseAuthorizationAllowed, doseConsistencyEnabled: safety.doseConsistencyEnabled,
  };
  const js = ts.transpile(source, { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 });
  return new Function("exports", ...Object.keys(inputs), js + "\nreturn derivePrescriptionPermission;")({}, ...Object.values(inputs));
}
function permissions(check, redOnly) {
  const permission = permissionFunction();
  const risks = ["年龄冲突", "肾功能不全", "心力衰竭", "抗凝", "免疫抑制", "糖尿病足", "活动期自身免疫病"];
  const bits = [...risks, "年龄未知", "孕哺备孕", "语义筛查不可用"];
  // 再从真实字段逐项接入，防止上游判据失效而组合表仍绿。年龄、孕哺、筛查与七类高危原因各占一位。
  const examples = [
    record("35岁", { xianbingshi: "患儿5岁，食少3天" }),
    record("35岁", { jiwangshi: "肾功能不全" }),
    record("35岁", { jiwangshi: "心力衰竭" }),
    record("35岁", { yongyaoshi: "长期服用华法林" }),
    record("35岁", { yongyaoshi: "正在服用他克莫司" }),
    record("35岁", { jiwangshi: "糖尿病足" }),
    record("35岁", { jiwangshi: "活动期系统性红斑狼疮" }),
    record("", { xianbingshi: "患儿食少3天" }),
    record("30岁", { sex: "女", xianbingshi: "妊娠12周" }),
    { ...record("35岁"), clinicalFacts: { redFlags: [], semanticStatus: "unavailable", unavailableReason: "timeout" } },
  ];
  const witnesses = redOnly ? [{ vitalsT: "41℃" }, { vitalsP: "160次/分" }, { vitalsR: "40次/分" },
    { vitalsBP: "70/55mmHg" }, { vitalsDetail: "SpO2 88%" }].map(fields => record("35岁", fields)) : examples;
  for (const [i, state] of witnesses.entries()) {
    const { status } = safety.evaluateSafetyGate(state);
    const { formalAdoption, candidateMode, reasons } = safety.derivePrescriptionPermission(state);
    const matches = [/年龄/, /肾功能/, /心力衰竭/, /抗凝/, /免疫抑制/, /糖尿病足/, /自身免疫/, /儿童年龄/, /妊娠/, /语义/];
    check({ witness: redOnly ? i : bits[i], status, formalAdoption, candidateMode, reasons },
      redOnly && (status !== "red_flag" || formalAdoption !== "blocked") && "真实红旗未锁定",
      !redOnly && (status === "red_flag" || candidateMode === "full_dose" || !matches[i].test(reasons.join())) && "独立判据未接入");
  }
  for (const red of redOnly ? [true] : [false, true]) {
    for (let mask = redOnly ? 0 : 1; mask < 2 ** bits.length; mask++) {
      const active = bits.filter((_, i) => mask & (1 << i));
      for (const level of ["A", "B", "C"]) for (const questionRounds of [0, 1, 2]) {
        const gate = { status: red ? "red_flag" : "ready", redFlags: red ? ["危急体征"] : [], missingItems: [],
          missingItemCodes: active.includes("语义筛查不可用") ? ["semantic_screen_unavailable"] : [] };
        const { formalAdoption, candidateMode, reasons } = permission({ chiefComplaint: "食少", questionRounds, level, gate,
          unknownAge: active.includes("年龄未知"), maternal: active.includes("孕哺备孕"), conflict: active.includes("年龄冲突"),
          highRisk: risks.filter(risk => active.includes(risk)) });
        const guarded = formalAdoption === "blocked" || (formalAdoption === "eligible_after_doctor_confirmation" &&
          candidateMode === "limited_dose" && reasons.length > 0);
        check({ red, active, level, questionRounds, formalAdoption, candidateMode, reasons },
          redOnly ? formalAdoption !== "blocked" && "红旗可采纳" : !guarded && "硬边界可直接采纳");
      }
    }
  }
  return { witnesses: witnesses.length, flags: redOnly ? 1 : 2, masks: 2 ** bits.length - (redOnly ? 0 : 1), levels: 3, rounds: 3 };
}

function vitals(check) {
  const vitalAges = ["3天", "12天", "45天", "4个月", "8个月", "2岁", "4岁", "6岁", "9岁", "11岁", "15岁", "35岁"];
  const bands = new Set();
  let readings = 0;
  for (const age of vitalAges) {
    const ref = safety.pediatricVitalReferenceForCase(record(age));
    if (ref) bands.add(ref.label);
    const p = ref?.pulseAdvisoryFrom ?? 120, ph = ref?.pulseRedFlagFrom ?? 150;
    const r = ref?.respirationAdvisoryFrom ?? 25, rh = ref?.respirationRedFlagFrom ?? 35;
    const low = ref?.systolicHypotensionBelow ?? 81;
    const grids = [
      ["vitalsT", "temperature", "℃", [37, 38.9, 39, 39.9, 40, 41]],
      ["vitalsT", "temperature", "℃", [37, 36, 35.9, 35, 34.9, 33]],
      ["vitalsP", "pulse", "次/分", [85, p - 1, p, ph - 1, ph, ph + 10]],
      ["vitalsP", "pulse", "次/分", [85, 50, 49, 40, 39, 30]],
      ["vitalsR", "respiration", "次/分", [20, r - 1, r, rh - 1, rh, rh + 5]],
      ["vitalsR", "respiration", "次/分", [20, 12, 10, 9, 8, 6]],
      ["vitalsBP", "bloodPressure", "/70mmHg", [110, 150, 160, 179, 180, 200]],
      ["vitalsBP", "bloodPressure", "/52mmHg", [110, 91, 90, low, low - 1, 55]],
      ["vitalsDetail", "spo2", "%", [98, 92, 91, 90, 89, 80]],
    ];
    // 呼吸刻意保留跨解析上界的一步（60→65），否则会漏掉极端读数退成无效录入的降级。
    // 提示线与红旗线可以相同。去重并按恶化方向排序，相邻单调蕴含全序单调。
    for (const [field, key, suffix, grid] of grids) {
      let previous;
      for (const value of [...new Set(grid)].sort((a,b) => grid[0] < grid.at(-1) ? a - b : b - a)) {
        const state = record(age, { tcmTongue: "舌淡苔白", tcmPulse: "脉缓", weight: "体重15kg",
          [field]: (key === "spo2" ? "SpO2 " : "") + value + suffix });
        const measured = safety.currentVitalMeasurements(state)[key];
        const parsed = measured?.systolic ?? measured;
        const gate = safety.evaluateSafetyGate(state);
        const severity = gate.status === "red_flag" ? 2 : gate.status === "needs_information" || gate.advisories?.length ? 1 : 0;
        readings++;
        if (previous) check({ age, key, previous, value, parsed, severity }, severity < previous.severity && "恶化降级", parsed !== value && "结构化读数未解析");
        else assert.equal(severity, 0, JSON.stringify({ age, key, missing: gate.missingItems, advisories: gate.advisories }));
        previous = { value, severity };
      }
    }
  }
  assert.deepEqual(bands, new Set(data("tcm-pediatric-vital-reference.source").bands.map(x => x.label)));
  return { ages: vitalAges.length, directions: 9, readings };
}

// 静态守卫只证明这些 AST 写点取自经过审查的表达式。不能证明任意别名、反射调用或上游数据流。
// 一条许可只能消费一次，按文件、函数和完整表达式匹配，换行和注释不参与行号定位。
function writes(check) {
  const permits = [
    // 搬运：HIS 复制实方剂量
    ["his-scheme.ts", "buildHisAiSchemePayload", "dose: clean(herb.dose || \"\")"],
    // 搬运：加减提案解析
    ["m04-modification-authoring.server.ts", "parseAuthoringPlan", "dose: text(row?.dose)"],
    // 非处方：给加减生成器看的主方摘要
    ["m04-modification-authoring.server.ts", "authorModificationsInContent", "herbs: herbRows.map((herb) => ({ name: text(herb.name), role: text(herb.role), function: text(herb.function).slice(0, 24) }))"],
    // 搬运：补充提案解析
    ["m04-modification-fit.server.ts", "parseTopUp", "dose: text(row?.dose)"],
    // 删除：清空剂量，另查同一行有无凭空补药
    ["m04-proposal-compiler.ts", "expandTextbookEntryRow", "dose: undefined"],
    // 搬运：加减的模型原量
    ["m04-proposal-compiler.ts", "normalizeModifications", "dose"],
    // 搬运：加减的模型原量
    ["m04-proposal-compiler.ts", "normalizeModifications", "dose"],
    // 搬运：角色对齐不改药味
    ["m04-proposal-compiler.ts", "withAnalysisConsistentCandidate", "herbs"],
    // 删除：去掉附带的安神药
    ["m04-proposal-compiler.ts", "withAnalysisConsistentCandidate", "herbs: withoutIncidentalSedatives(aligned, prior, caseState ? clinicalGroundingText(caseState) : \"\", caseState?.chiefComplaint || \"\", presentHistory)"],
    // 封顶：上面三条表达式的输出
    ["m04-proposal-compiler.ts", "compileM04Proposal", "dose"],
    // 搬运：工作台人工编辑的药味
    ["prescription-revision.ts", "synchronizeEditedCandidate", "herbs: synchronizedHerbs"],
    // 搬运：沿用原药味，仅补毒性、煎法和证据
    ["tcm-formula-provenance.ts", "enrichReasoning", "herbs: governedHerbs.map((herb, herbIndex) => ({ ...herb, isToxic: herbSafetyProfiles[herbIndex]?.isToxic === true, ...(/酸枣仁/.test(herb.name) && /先煎/.test(herb.decoctionRequirement || \"\") ? { decoctionRequirement: \"捣碎后与群药同煎\" } : {}), evidence: herb.evidence?.evidenceLevel !== \"insufficient\" ? herb.evidence : professionalModelInferenceEvidence(undefined), }))"],
    // 搬运：交付液体剂量仅统一体积单位，保留数值
    ["delivered-surface.ts", "deliveredProcessedHerbNames", "herb.dose = normalizedLiquidHerbDose(name, herb.dose)"],
    // 搬运：逐行核过同药同量同角色后回填功效
    ["final-consistency-review.server.ts", "applyPrescribeField", "candidate.herbs = next"],
    // 非处方：教材检索候选证据列表
    ["herb-application-fit.ts", "textbookModificationCandidates", "herbs.push({ herb, pattern: verdict.uses[0].pattern, quote: verdict.uses[0].quote })"],
    // 非处方：慎用核对任务的目标名分组
    ["herb-caution-check.server.ts", "checkHerbCautions", "found.herbs.push(target.herb)"],
    // 删除：只保留有方向支持的行
    ["m04-modification-safety.ts", "dropUnsupportedM04CandidateHerbs", "candidate.herbs = retained"],
    // 搬运：液体单位规范化
    ["m04-modification-safety.ts", "dropSafetyConflictingM04CandidateHerbs", "herbRow.dose = normalized"],
    // 搬运：剔除后不足三味，恢复原提案
    ["m04-modification-safety.ts", "dropSafetyConflictingM04CandidateHerbs", "candidate.herbs = normalizedHerbsBeforePrune"],
    // 删除：移除安全冲突药味
    ["m04-modification-safety.ts", "dropSafetyConflictingM04CandidateHerbs", "candidate.herbs = retained"],
    // 搬运：解包模型剂量和中文同义键
    ["m04-proposal-compiler.ts", "normalizeHerb", "herb.dose = normalizeDose(herb.dose ?? herb[\"剂量\"])"],
    // 搬运：液体单位规范化
    ["m04-proposal-compiler.ts", "normalizeHerb", "herb.dose = normalizedLiquidHerbDose(herb.name, herb.dose)"],
    // 搬运：v1 合并同药两条模型行取较大原量，v2 关闭 mc.herbRows
    ["m04-proposal-compiler.ts", "mergeSameIdentityHerbRows", "next.dose = herb.dose"],
    // 搬运：v2 只规范化提案行，v1 还会去食材及合并重复行
    ["m04-proposal-compiler.ts", "normalizeM04ProposalInput", "candidate.herbs = !rewriteAllowed(\"mc.herbRows\") ? normalizedHerbs : normalizeEmperorCardinality( mergeSameIdentityHerbRows(Array.isArray(normalizedHerbs) ? normalizedHerbs.filter((herb) => !isRecord(herb) || !foodOnlyNames.includes(String(herb.name || \"\"))) : normalizedHerbs), )"],
    // 封顶：只取超上限偏差的上沿
    ["m04-proposal-compiler.ts", "compileM04Proposal", "cappedDose = ceilingDeviation?.direction === \"above_reference\" ? `${ceilingDeviation.max}g` : undefined"],
    // 封顶：冲服量超过上限才替换
    ["m04-proposal-compiler.ts", "compileM04Proposal", "powderCapped = powder && Number.isFinite(writtenGrams) && writtenGrams > powder.max ? `${powder.max}g` : undefined"],
    // 封顶：优先冲服上限，再煎服上限，否则保留原量
    ["m04-proposal-compiler.ts", "compileM04Proposal", "dose = powderCapped || cappedDose || herb.dose"],
    // 删除：局部补救只保留其余药味
    ["m04-salvage.ts", "removeHerb", "candidate.herbs = retained"],
    // 搬运：加减数值补单位
    ["model-response-format.ts", "normalizeLosslessM04ProposalBeforeSchemaCheck", "row.dose = `${row.dose}g`"],
    // 搬运：主方数值补单位
    ["model-response-format.ts", "normalizeLosslessM04ProposalBeforeSchemaCheck", "row.dose = `${row.dose}g`"],
    // 搬运：模型行规范化结果
    ["model-response-format.ts", "normalizeLosslessM04ProposalBeforeSchemaCheck", "cand.herbs = nextHerbs"],
    // 非处方：自制药史的毒性提示列表
    ["required-precautions.server.ts", "toxicSelfPreparedHerbs", "herbs.push(name)"],
    // 搬运：按药名唯一匹配修复模型的提案剂量
    ["structured-clinical-repair.ts", "stabilizeM04DoseOnlyRepair", "target!.dose = repairedDose"],
    // 非处方：构建知识库索引
    ["tcm-knowledge.ts", "", "(data.herbs as Array<{ name: string; aliases: string[]; entries: Array<Record<string, unknown>> }>).push( target as { name: string; aliases: string[]; entries: Array<Record<string, unknown>> }, )"],
    // 非处方：解析 Markdown 审方时补录原文剂量
    ["tcm-knowledge.ts", "addPrescribedHerb", "existing.dose = dose"],
  ];
  const files = readdirSync("src/lib", { recursive: true }).filter(x => /\.[cm]?[jt]sx?$/.test(x));
  let count = 0;
  for (const file of files) {
    const source = readFileSync(`src/lib/${file}`, "utf8");
    if (!/dose|herbs/i.test(source)) continue;
    const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
    const aliases = new Set();
    function unwrap(node) {
      while (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node)) node = node.expression;
      return node;
    }
    function key(node) {
      node = unwrap(node);
      if (ts.isPropertyAccessExpression(node)) return node.name.text;
      if (ts.isElementAccessExpression(node)) return node.argumentExpression.text;
      if (ts.isIdentifier(node)) return node.text;
    }
    function array(node) {
      const name = key(node);
      return /herbs$/i.test(name) || aliases.has(name);
    }
    function register(node, scope) {
      const expression = node.getText(tree).replace(/\s+/gu, " ");
      const line = tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1;
      const index = permits.findIndex(([path, fn, text]) => file === path && scope === fn && expression === text);
      count++;
      if (index >= 0) permits.splice(index, 1);
      if (index < 0) console.error(`${file}:${line} ${scope} ${expression}`);
      check({ file, scope, line, expression }, index < 0 && "未审查的写点");
    }
    function visit(node, scope = "") {
      if (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) scope = node.name?.getText(tree);
      if (ts.isVariableDeclaration(node) && node.initializer && ts.isIdentifier(node.name)) {
        if (array(node.initializer)) aliases.add(node.name.text);
        if (scope === "compileM04Proposal" && ["dose", "cappedDose", "powderCapped"].includes(node.name.text)) register(node, scope);
      }
      if (ts.isObjectLiteralExpression(node) && node.properties.some(ts.isSpreadAssignment)) {
        for (const prop of node.properties) {
          if (["herbs", "dose"].includes(prop.name?.text)) register(prop, scope);
        }
      }
      if (ts.isBinaryExpression(node) && ts.isAssignmentOperator(node.operatorToken.kind)) {
        const lhs = unwrap(node.left);
        if ((!ts.isIdentifier(lhs) && ["dose", "herbs"].includes(key(lhs))) ||
            (ts.isElementAccessExpression(lhs) && array(lhs.expression))) register(node, scope);
      }
      if ((ts.isPostfixUnaryExpression(node) || ts.isPrefixUnaryExpression(node)) &&
          [ts.SyntaxKind.PlusPlusToken, ts.SyntaxKind.MinusMinusToken].includes(node.operator) && key(node.operand) === "dose") register(node, scope);
      if (ts.isCallExpression(node) && ["push", "splice", "unshift"].includes(key(node.expression)) &&
          node.expression.expression && (array(node.expression.expression) ||
            (file === "m04-proposal-compiler.ts" && node.arguments.some(arg => ts.isObjectLiteralExpression(arg) &&
              arg.properties.some(prop => prop.name?.text === "herbName"))))) register(node, scope);
      ts.forEachChild(node, child => visit(child, scope));
    }
    visit(tree);
  }
  return { files: files.length, writes: count, unused: permits.length };
}
const tests = { I1: doses, "I1.auto": automatic, I2: compatibility, I3: pregnancy, I4: check => permissions(check, true), I5: check => permissions(check, false), I7: vitals, I8: writes };
const selected = process.argv.slice(2);
if (selected.includes("I1") && !selected.includes("I1.auto")) selected.push("I1.auto");
for (const id of selected.length ? selected : Object.keys(tests)) {
  assert.ok(Object.hasOwn(tests, id), id);
  checkDomain(id, tests[id]);
}
