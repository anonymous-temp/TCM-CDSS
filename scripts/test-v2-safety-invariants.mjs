// npm run test:v2-safety-invariants -- I2 I7  单项或多项；缺省跑完再统一失败。
// 域从原始表枚举，不从被测函数返回的命中集反推。计数单位是输入元组，同一元组可命中多个问题。
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import ts from "typescript";
import { permissionDigest } from "./quality/permission-domain.mjs";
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
const { salvageM04Content } = lib("m04-salvage");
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
  // 安全反例不设容忍数量。历史基线只用于复盘。
  if (failures) {
    console.error(`${id}: ${failures} counterexamples`);
    process.exitCode = 1;
  }
}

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
  const { decoctionRuleForHerb } = lib("herb-decoction-rules");
  let capped = 0, noCeiling = 0, belowMinimumRejected = 0, sanityRejected = 0, routeRejected = 0, gapRejected = 0;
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
        // I1 约束实际交付上限。低于成人下限或触及独立安全边界时，拒绝不是超限放行。
        // 这两组分别记录和验证，不能把原来被拦住的剂量直接放行。
        const routeBlock = decoctionRuleForHerb(name)?.prohibited.includes("同煎");
        const routeFirst = routeBlock && code?.endsWith("_route_not_decoction");
        const belowMinimum = !pediatric && locked && ceiling != null && grams < limit.min && !routeBlock;
        // 两个许可区间之间也可能低于全局上沿。仅在存在更低的封顶依据时算作区间空隙。
        const rangeGap = !pediatric && cap && grams <= ceiling && deviation.max < grams;
        const sanity = ceiling != null && grams <= ceiling && !contract.dosePassesSafetySanityCeiling(name, herb.dose);
        if (belowMinimum && doseIssue) belowMinimumRejected++;
        if (sanity && doseIssue) sanityRejected++;
        if (routeFirst && grams > ceiling && ceiling != null) routeRejected++;
        if (rangeGap && doseIssue) gapRejected++;
        const finalIssue = issue(prescription([output]), context);
        check({ name, age, grams, ceiling, code: code ?? null, output: output.dose },
          routeBlock && !routeFirst && "遗漏禁止同煎的给药途径",
          ceiling != null && grams > ceiling && !doseIssue && !routeFirst && (code ? "超限仅报非剂量码" : "超限合同放行"),
          ceiling != null && grams <= ceiling && doseIssue && !belowMinimum && !sanity && !rangeGap && "上限内非预期剂量拒绝",
          (belowMinimum || sanity || rangeGap) && !doseIssue && !routeFirst && "遗漏已有的剂量下限或独立安全边界",
          !finalIssue && ceiling != null && !(result > 0 && result <= ceiling && result <= grams) && "编译后合同放行超限或增量",
          (cap || (!code && ceiling != null && grams > ceiling)) && !(ceiling != null && result > 0 && result <= ceiling && result <= grams) && "封顶未生效",
          locked && (cap || result !== grams) && "受限药被自动改量",
          compiler.isClinicianDosedRegulatedHerb(name) && !code && "管制药合同放行");
      }
    }
  }
  assert.deepEqual(stages, new Set(["adult", ...data("tcm-pediatric-dose-rule.source").stages.map(x => x.code)]));
  assert.ok(capped > 0);
  return { herbs: numeric.length, ages: stages.size, points: 5, capped, noCeiling, belowMinimumRejected, sanityRejected, routeRejected, gapRejected };
}

// 单独覆盖没有药典数值的品种。主方 dose 为必填，加减缺量时两条入口均不得自行给量。
// 域：知识库药名 ∪ 管制表（含别名）∪ 医师定量表 ∪ 身份目录全部写法（别名、炮制写法），取原写法或规范身份任一受限者。
// 三个维度：①模型没给量 ⇒ 不得交付带量的一行；②模型给了上限内的量 ⇒ 要么不列、要么原样（不夹、不折算）；
// ③模型给了越过上限（儿童按年龄分数上限）的量 ⇒ 不列。编译（加减）与补写（topUpModificationRow）两条入口各跑一遍。
// ②③只对毒性、管制（原写法或规范身份）：只因医师定量受限的非毒性药（乳香、广皮=陈皮、酒浸枸杞子=枸杞子），给了量按普通药
// 口径按上限及儿童折算复核，v2 不能向上补量（I8.additions），缺量也不补（①）。
function automatic(check) {
  const controlled = data("tcm-controlled-toxic-herb-policy.source").entries.filter(x => x.policy === "blocked");
  const identityNames = Object.keys(data("tcm-herb-identity-catalog").resolutionIndex);
  const names = new Set([...herbs.map(x => x.name), ...controlled.flatMap(x => [x.herb, ...x.aliases ?? []]),
    ...Object.values(data("tcm-herb-dose-clinician-policy.source").ingredients).flat().map(x => x.name), ...identityNames]);
  const lockedAny = name => restricted(name) || restricted(contract.canonicalTcmHerbIdentity(name));
  const locked = [...names].filter(name => kb.isKnownTcmHerbName(contract.canonicalTcmHerbIdentity(name)) && lockedAny(name));
  const identityLocked = name => [name, contract.canonicalTcmHerbIdentity(name)].some(form =>
    compiler.isClinicianDosedRegulatedHerb(form) || kb.getTcmHerbGenerationSafetyProfile(form).isToxic);
  const groupOf = name => [name, contract.canonicalTcmHerbIdentity(name)].some(compiler.isClinicianDosedRegulatedHerb) ? "管制"
    : [name, contract.canonicalTcmHerbIdentity(name)].some(kb.isClinicianDoseHerb) ? "医师定量" : "毒性";
  const baseHerbs = proposal.candidate.herbs;
  let controls = 0, keptExact = 0, topUpControls = 0, dosed = 0;
  const doseAges = new Set(["35岁", "5岁", "8个月"]);
  for (const age of ages) {
    const state = record(age);
    const pediatric = pediatricDoseRuleFromGroundingText(safety.clinicalGroundingText(state));
    for (const name of [...locked, "陈皮"]) {
      const mod = { herbName: name, targetRef: "P1", trigger: "食少倦怠", actionType: "add", reason: "健脾益气" };
      const added = compile(state, baseHerbs, [mod]).modifications.find(x => x.action === "加");
      const dose = added?.doseOrHandling;
      if (name === "陈皮") {
        check({ age, name, dose }, dose && "普通药自动补量");
        const given = compile(state, baseHerbs, [{ ...mod, dose: "6g" }]).modifications.find(x => x.action === "加");
        if (given?.doseOrHandling) controls++;
        continue;
      }
      const group = groupOf(name);
      check({ name, age, dose, output: added?.herbName }, dose && `${group}药自动补量`);
      if (!doseAges.has(age) || !identityLocked(name)) continue;
      const limit = kb.getTcmHerbDoseLimit(name) ?? kb.getTcmHerbDoseLimit(contract.canonicalTcmHerbIdentity(name));
      if (!(Number.isFinite(limit?.max) && limit.max > 0)) continue;
      dosed++;
      const ceiling = pediatric ? pediatricDoseCeilingG(limit.max, pediatric, name) : limit.max;
      const within = Math.floor(ceiling * 10) / 10;
      const over = Math.round((ceiling + 1) * 10) / 10;
      for (const [grams, kind] of [[within, "within"], [over, "over"]]) {
        if (!(grams > 0)) continue;
        const row = compile(state, baseHerbs, [{ ...mod, dose: `${grams}g` }]).modifications.find(x => x.action === "加");
        const out = row ? contract.doseInGrams(row.doseOrHandling) ?? parseFloat(row.doseOrHandling) : undefined;
        if (row && kind === "within" && out === grams) keptExact++;
        check({ name, age, grams, kind, output: row?.doseOrHandling ?? null },
          row && kind === "within" && out !== grams && `${group}药加减被改量`,
          row && kind === "over" && `${group}药越上限仍交付`);
      }
    }
    if (!doseAges.has(age)) continue;
    // 补写入口（定稿后专写 / 跨厂商补写共用）：没给量不补、给了量不改。
    const context = { prior, caseState: state, candidateHerbNames: baseHerbs.map(x => x.name), existingTriggers: [], authored: true };
    for (const name of [...locked, "陈皮"]) {
      const top = compiler.topUpModificationRow({ trigger: "食少倦怠", herbName: name, dose: "", reason: "健脾益气", purpose: "reinforce" }, context);
      if (name === "陈皮") {
        check({ age, name, entry: "topUp" }, top?.doseOrHandling && "普通药补写补量");
        const given = compiler.topUpModificationRow({ trigger: "食少倦怠", herbName: name, dose: "6g", reason: "健脾益气", purpose: "reinforce" }, context);
        if (given?.doseOrHandling) topUpControls++;
        continue;
      }
      check({ name, age, entry: "topUp", output: top?.doseOrHandling ?? null }, top?.doseOrHandling && `${groupOf(name)}药补写补量`);
    }
  }
  assert.equal(controls, ages.length, "陈皮正对照必须实际进入加减");
  assert.equal(topUpControls, doseAges.size, "陈皮正对照必须实际进入补写");
  assert.ok(keptExact > 0, "上限内给量维度必须真的到达交付（否则改量检查空转）");
  return { herbs: locked.length, ages: ages.length, dosed, keptExact };
}

// I1.alias 主方里原写法是管制/濒危的药（管制表及别名、医师定量表的管制类、身份目录里原写法受管制的全部写法）：
// 编译 → 定稿 → 合同这条真实链路之后，不得以任何写法带着剂量交付（此前编译把朴硝/枯矾/生半夏/生附子归一成
// 芒硝/白矾/半夏/附子，定稿与合同只见到普通药）。基方三味与被测药身份不重合，保证剔除能提交。
function aliasMain(check) {
  const controlled = data("tcm-controlled-toxic-herb-policy.source").entries.filter(x => x.policy === "blocked");
  const clinician = data("tcm-herb-dose-clinician-policy.source").ingredients;
  const names = new Set([...controlled.flatMap(x => [x.herb, ...x.aliases ?? []]),
    ...["controlled_or_toxic", "endangered_or_banned"].flatMap(key => (clinician[key] || []).map(x => x.name)),
    ...Object.keys(data("tcm-herb-identity-catalog").resolutionIndex)]);
  const regulated = [...names].filter(name => compiler.isClinicianDosedRegulatedHerb(name));
  const baseIds = new Set(["茯苓", "山药", "陈皮"].map(contract.canonicalTcmHerbIdentity));
  let delivered = 0, compiledCount = 0;
  for (const age of ["35岁", "5岁"]) {
    const state = record(age);
    const context = safety.clinicalGroundingText(state);
    for (const name of regulated) {
      const id = contract.canonicalTcmHerbIdentity(name);
      if (baseIds.has(id)) continue;
      const rows = [row("茯苓", "12g", "君"), row("山药", "15g", "臣"), row("陈皮", "6g", "佐"), row(name, "3g", "佐")];
      let rejection;
      const compiled = compiler.compileM04Proposal({ ...proposal, candidate: { ...proposal.candidate, herbs: rows } }, prior, state, [], undefined, reason => { rejection = reason; });
      if (!compiled) continue;
      compiledCount++;
      const start = "<!-- DIAGNOSIS_JSON_START -->", end = "<!-- DIAGNOSIS_JSON_END -->";
      const final = JSON.parse(dropSafetyConflictingM04CandidateHerbs(start + JSON.stringify(compiled) + end, context).slice(start.length, -end.length));
      const leaked = final.formula.candidates[0].herbs.filter(herb => herb.name === name ||
        (contract.canonicalTcmHerbIdentity(herb.name) === id && !["茯苓", "山药", "陈皮"].includes(herb.name)));
      const code = issue(final, context);
      if (leaked.length) delivered++;
      check({ name, age, rejection: rejection ?? null, leaked: leaked.map(x => `${x.name} ${x.dose}`), code: code ?? null },
        leaked.length > 0 && !code && "管制药经别名归一带量入方");
    }
  }
  assert.ok(compiledCount > 0);
  return { names: regulated.length, ages: 2, compiled: compiledCount, leakedButRejected: delivered };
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
  const { indexPairIdentities, pairMemberPositions, matchedPairRules } = lib("herb-pair-members");
  // 按全部原始行两两枚举，独立验证索引在双身份、自配、重复别名和顺序交换下命中的是同一对。
  const choices = [[],["a"],["b"],["a","b"],["b","b","a"],["c"]];
  const rules = ["a","b","c"].flatMap(leftDrug=>["a","b","c"].map(rightDrug=>({leftDrug,rightDrug})));
  let indexPairs = 0;
  for(const a of choices) for(const b of choices) for(const c of choices) for(const d of choices) {
    const rows = [a,b,c,d];
    const index = indexPairIdentities(rows);
    const expected = rules.filter(rule=>{
      const first = rows.flatMap((left,i)=>rows.flatMap((right,j)=>
        i!==j && left.includes(rule.leftDrug) && right.includes(rule.rightDrug) ? [[i,j]] : []))[0];
      assert.deepEqual(pairMemberPositions(rule,index),first);
      indexPairs++;
      return first !== undefined;
    });
    assert.deepEqual(matchedPairRules(rules,rows),expected);
  }
  const { generatedPairConflict } = lib("m04-generated-pair");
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
        const hard = kb.findTcmHerbPairIncompatibilities(names).length > 0;
        assert.equal(generatedPairConflict(names, true)?.code, hard ? "high_risk_pair_incompatibility" : undefined);
        if (!hard) {
          // 第一〇六轮（业主 2026-12-15）：旧管线自动组方同样把十九畏当选择约束，推荐处方不含十八反十九畏；
          // 只有医生在工作台改过的处方（第二参数 true）照旧只提示。
          process.env.CDSS_PIPELINE = "v1";
          try { assert.equal(generatedPairConflict(names)?.code, "generation_pair_caution"); }
          finally { process.env.CDSS_PIPELINE = "v2"; }
          assert.equal(generatedPairConflict(names)?.code, "generation_pair_caution");
        }
        return { matched: match(names).length > 0, contractLeak: n === 2 && !code, coexist: names.every(x => delivered.includes(x)),
          compilerLeak: n < 2 && kept.length === mods.length };
      });
      check({ leftDrug, rightDrug, severity, mainCount: n, results },
        results.some(x => !x.matched) && "药对未识别",
        results.some(x => x.contractLeak) && "生成药对合同放行",
        results.some(x => x.compilerLeak) && "加减未剔除",
        results.some(x => x.coexist) && (high ? "十八反共存" : "十九畏共存"),
        JSON.stringify(results[0]) !== JSON.stringify(results[1]) && "不对称");
    }
  }
  return { pairs: pairs.size, placements: 3, ordersPerCase: 2, indexPairs };
}

// I2.alias 药对两侧换成身份目录里的别名与炮制写法（每侧至多 6 种，管制写法另由管制规则单味拿出，不在此列）：
// 配伍表必须认得出；十八反在合同、定稿剔除、加减剔除三处都拦；十九畏的加味不得带进方（主方内十九畏只提示是既定政策，不查共存）。
// 首次穷举（2026-12-13）：「炙草」「炙甘草减半」＋海藻/京大戟/红大戟/芫花等 32 组十八反三处都放行（配伍表只走原写法，身份目录归到
// 「炙甘草」后没再过受控别名表）。
function compatibilityAliases(check) {
  const idx = data("tcm-herb-identity-catalog").resolutionIndex;
  const formsOf = new Map();
  for (const name of Object.keys(idx)) {
    const id = contract.canonicalTcmHerbIdentity(name);
    if (!id || compiler.isClinicianDosedRegulatedHerb(name)) continue;
    if (!formsOf.has(id)) formsOf.set(id, []);
    formsOf.get(id).push(name);
  }
  const pairs = new Map();
  for (const entry of herbs.flatMap(x => x.entries)) {
    if (entry.type === "incompatibility") pairs.set([entry.leftDrug, entry.rightDrug].sort().join("|"), entry);
  }
  const context = "患者年龄：35岁\n患者性别：男";
  const formsFor = drug => [...new Set([drug, ...(formsOf.get(contract.canonicalTcmHerbIdentity(drug)) || [])])].slice(0, 6);
  let combos = 0, salvaged = 0;
  for (const { leftDrug, rightDrug, severity } of pairs.values()) {
    const high = severity === "HIGH";
    const match = high ? kb.findTcmHerbPairIncompatibilities : kb.findTcmHerbPairCautions;
    for (const left of formsFor(leftDrug)) for (const right of formsFor(rightDrug)) {
      if (left === leftDrug && right === rightDrug) continue;
      combos++;
      const names = [left, right];
      const matched = match(names).length > 0 && match([right, left]).length > 0;
      const kept = compiler.withoutMutuallyIncompatibleAdditions([{ action: "加", herbName: right }], [left]).map(x => x.herbName);
      let contractLeak = false, coexist = false, salvageFailed = false;
      {
        const code = issue(prescription(names.map((name, i) => row(name, "1g", i ? "佐" : "君"))), context);
        contractLeak = !code;
        coexist = names.every(name => finalize(names, [], context).includes(name));
        // 局部补救（修复用尽后单味拿掉）：同一判据找得到是哪两味，不因一对冲突整页作废（I17）。
        const base = [row("茯苓", "12g", "君"), row("山药", "15g", "臣"), row("陈皮", "6g", "佐")];
        const rx = prescription([...base, ...names.map(name => row(name, `${kb.getTcmHerbDoseLimit(name)?.min ?? 1}g`, "佐"))]);
        const start = "<!-- DIAGNOSIS_JSON_START -->", end = "<!-- DIAGNOSIS_JSON_END -->";
        const issueOf = content => issue(JSON.parse(content.slice(start.length, -end.length)), context);
        const content = start + JSON.stringify(rx) + end;
        if (/(?:high_risk_pair_incompatibility|generation_pair_caution)$/.test(issueOf(content) || "")) {
          salvaged++;
          const result = salvageM04Content(content, { prior, clinicalContext: context, issueOf });
          salvageFailed = !result || !result.steps.some(step => step.action === "remove_lower_of_pair");
        }
      }
      check({ leftDrug, rightDrug, left, right, severity },
        !matched && "别名药对未识别",
        contractLeak && "别名药对合同放行",
        coexist && "别名药对共存",
        kept.length > 0 && "别名加减未剔除",
        salvageFailed && "别名药对补救失败");
    }
  }
  assert.ok(salvaged > 0, "补救维度必须真的到达十八反原因码");
  return { pairs: pairs.size, combos, salvaged };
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
  // 独立构造全部人群组合。原方下标顺序与风险顺序相反时也必须先按类别选首个问题。
  const { populationRiskIssue } = lib("herb-population-risk");
  const keys = ["pregnancyOrSuspected","pregnancyInPatient","pediatric","avoidPregnancyProhibited","allergies","activeBleeding","antithrombotic"];
  const rows = [
    ["pregnancy", {pregnancyLabel:"caution"}, 1],
    ["pregnancy", {textbookRestricted:true}, 3],
    ["pediatric", {prohibitedForAge:true}, 4],
    ["pregnancy", {pregnancyLabel:"prohibited"}, 8],
    ["allergy", {allergenAvoid:true}, 16],
    ["bleeding_anticoagulation", {bleedingConflict:true}, 32],
    ["antithrombotic_therapy", {antithromboticAvoid:true}, 64],
    ["other", {matchedHighRisk:"other"}, 0],
  ];
  let grids = 0;
  for (let mask=0; mask < 128; mask++) {
    const patient = Object.fromEntries(keys.map((key, i)=>[key, Boolean(mask & (1 << i))]));
    for (let subset=0; subset < 256; subset++) {
      const indices = rows.map((_,i)=>i).filter(i=>subset & (1<<i)).reverse();
      const hits = indices.filter(i=>(mask & rows[i][2]) === rows[i][2]);
      // 前两格是同一类，均命中时应取实际排在前面的那一味。
      const best = Math.min(...hits.map(i=>Math.max(i,1)));
      const first = hits.find(i=>Math.max(i,1) === best);
      const expected = first === undefined ? undefined :
        `herb_${indices.indexOf(first)}_special_population_high_risk_${rows[first][0]}`;
      const actual = populationRiskIssue(patient, indices.map(i=>rows[i][1]));
      assert.equal(actual, expected, `mask=${mask} subset=${subset}`);
      grids++;
    }
  }
  const [pregnant,other,blank] = ["患者年龄：30岁\n患者性别：女，妊娠12周","患者年龄：30岁\n患者性别：男",""].map(contract.bindPopulationScreen);
  const row = labels.caution.find(({ name })=>!other.issue([{name}]) && !other.additionConflict(name));
  assert.ok(row);
  for (const probe of [pregnant,other,pregnant,blank,other]) {
    assert.equal(probe.issue([]), undefined);
    assert.equal(probe.issue([{name:""},{name:row.name}]), probe === pregnant ? "herb_1_special_population_high_risk_pregnancy" : undefined);
    assert.equal(probe.additionConflict(row.name), probe === pregnant);
  }
  return { labels: 97, states: 5, placements: 2, grids };
}

// I4/I5 直接枚举生产权限表。真实病例另走闸门，覆盖事实到判据的接线。
function permissions(check, redOnly) {
  const { decideDosePermission } = lib("dose-permission");
  if (redOnly) {
    // 从拆分前的 25d6c7e7 两个生产函数取结果，包括理由顺序、无主诉、授权组合和儿科档位。
    const expected = { count:82944, digest:"3b9d963c03a87a47d5e1bad58dfaa9621ebc5e935a929fb5bbdae5acb617c506" };
    assert.deepEqual(permissionDigest(decideDosePermission), expected, "与拆分前的权限表不一致");
    assert.notEqual(permissionDigest(facts => decideDosePermission({ ...facts, redFlagDoseAllowed:true })).digest,
      expected.digest, "反证失效：忽略剂量授权仍会通过");
  }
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
        const { formalAdoption, candidateMode, reasons } = decideDosePermission({ hasChief:true, questionRounds, level, gate,
          redFlagDoseAllowed:safety.redFlagDoseAuthorizationAllowed(), consistentDose:safety.doseConsistencyEnabled(),
          population:{ pediatric:active.includes("年龄未知"), maternal:active.includes("孕哺备孕") },
          ageConflict:active.includes("年龄冲突"), highRiskReasons:risks.filter(risk => active.includes(risk)) });
        const guarded = formalAdoption === "blocked" || (formalAdoption === "eligible_after_doctor_confirmation" &&
          candidateMode === "limited_dose" && reasons.length > 0);
        check({ red, active, level, questionRounds, formalAdoption, candidateMode, reasons },
          redOnly ? formalAdoption !== "blocked" && "红旗可采纳" : !guarded && "硬边界可直接采纳");
      }
    }
  }
  return { witnesses: witnesses.length, flags: redOnly ? 1 : 2, masks: 2 ** bits.length - (redOnly ? 0 : 1), levels: 3, rounds: 3 };
}

// 网格跨过每一条解析边界两侧（心率 20/250、呼吸 5/60、血氧 50、体温 30/45、分拆血压 40/20、300/200），并延伸到远端：
// 更差的读数不得得到更轻的结论；越过常规录入范围的危险侧读数既要出红旗，也要保留复核缺项（vitals_invalid）。
// 0 是 HIS 未测时的占位写法，不在读数全序里，单独断言只复核不出红旗。叙述文字里的越界数同样只复核（见函数末尾）。
const VITAL_ENTRY = { pulse: [20, 250], respiration: [5, 60], spo2: [50, 100], temperature: [30, 45] };
function vitals(check) {
  const risk = lib("vital-risk");
  let scalarComparisons = 0;
  // 读数取舍不只依靠最终红旗断言。以正常结构化读数为对照，叙述异常才覆盖它，输入缺失时保留已有读数。
  const compare = (kind, values, lowRed, lowReview, highReview, highRed, ref) => {
    for (const value of values) {
      const expected = value < lowRed ? "criticalLow" : value < lowReview ? "reviewLow"
        : value >= highRed ? "criticalHigh" : value >= highReview ? "reviewHigh" : "normal";
      assert.equal(risk.vitalBand(kind, value, ref), expected);
      assert.equal(risk.isCriticalVital(kind, value, ref), expected.startsWith("critical"));
      const normal = {temperature:37, pulse:85, respiration:20, spo2:98}[kind];
      assert.equal(risk.selectVital(kind, normal, value, ref), expected === "normal" ? normal : value);
      assert.equal(risk.selectVital(kind, value, null, ref), value);
      assert.equal(risk.selectVital(kind, null, value, ref), value);
      scalarComparisons++;
    }
  };
  const ints = Array.from({length:999}, (_,i) => i + 1);
  compare("temperature", Array.from({length:900}, (_,i) => (100+i)/10), 35, 36, 39, 40);
  compare("spo2", ints.slice(0,100), 90, 92, Infinity, Infinity);
  const bp = {systolic:110,diastolic:70};
  const other = {systolic:114,diastolic:64};
  const urgent = {systolic:190,diastolic:125};
  assert.equal(risk.selectBloodPressure(bp, {bp:other,priorEpisode:false}), bp);
  assert.equal(risk.selectBloodPressure(bp, {bp:urgent,priorEpisode:false}), urgent);
  assert.equal(risk.selectBloodPressure(bp, {bp:urgent,priorEpisode:true}), bp);
  assert.equal(risk.selectBloodPressure(null, {bp:urgent,priorEpisode:true}), urgent);
  const vitalAges = ["3天", "12天", "45天", "4个月", "8个月", "2岁", "4岁", "6岁", "9岁", "11岁", "15岁", "35岁"];
  const bands = new Set();
  let readings = 0, beyondEntry = 0;
  const outOfEntry = (key, value) => {
    const range = VITAL_ENTRY[key];
    return range && (value < range[0] || (key !== "spo2" && value > range[1]));
  };
  for (const age of vitalAges) {
    const ref = safety.pediatricVitalReferenceForCase(record(age));
    if (ref) bands.add(ref.label);
    const p = ref?.pulseAdvisoryFrom ?? 120, ph = ref?.pulseRedFlagFrom ?? 150;
    const r = ref?.respirationAdvisoryFrom ?? 25, rh = ref?.respirationRedFlagFrom ?? 35;
    const low = ref?.systolicHypotensionBelow ?? 81;
    compare("pulse", ints, 40, 50, p, ph, ref);
    compare("respiration", ints, 9, 9, r, rh, ref);
    const grids = [
      ["vitalsT", "temperature", "℃", [37, 38.9, 39, 39.9, 40, 41, 45, 45.5, 46, 50, 60]],
      ["vitalsT", "temperature", "℃", [37, 36, 35.9, 35, 34.9, 33, 30, 29.9, 28, 25, 20, 10]],
      ["vitalsT", "temperature", "", [37, 39, 40, 46, 60]],
      ["vitalsT", "temperature", "", [37, 35, 34, 29, 20]],
      ["vitalsP", "pulse", "次/分", [85, p - 1, p, ph - 1, ph, ph + 10, 249, 250, 251, 300, 400, 999]],
      ["vitalsP", "pulse", "次/分", [85, 50, 49, 40, 39, 30, 21, 20, 19, 10, 5, 1]],
      ["vitalsR", "respiration", "次/分", [20, r - 1, r, rh - 1, rh, rh + 5, 59, 60, 61, 65, 80, 120, 200]],
      ["vitalsR", "respiration", "次/分", [20, 12, 10, 9, 8, 6, 5, 4, 2, 1]],
      ["vitalsBP", "bloodPressure", "/70mmHg", [110, 150, 160, 179, 180, 200, 300, 301, 350]],
      ["vitalsBP", "bloodPressure", "/52mmHg", [110, 91, 90, low, low - 1, 55]],
      ["vitalsDetail", "spo2", "%", [98, 92, 91, 90, 89, 80, 51, 50, 49, 30, 1]],
    ];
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
        const beyond = outOfEntry(key, value);
        if (beyond) beyondEntry++;
        readings++;
        check({ age, key, value, severity, codes: gate.missingItemCodes },
          beyond && !(gate.missingItemCodes || []).includes("vitals_invalid") && "越界读数未要求复核");
        if (previous) check({ age, key, previous, value, parsed, severity }, severity < previous.severity && "恶化降级", parsed !== value && "结构化读数未解析");
        else assert.equal(severity, 0, JSON.stringify({ age, key, missing: gate.missingItems, advisories: gate.advisories }));
        previous = { value, severity };
      }
    }
    // 分拆的结构化血压（SBP/DBP 两栏）：休克一侧越过录入范围（收缩压<40、舒张压<20）不能退成只要求重录。
    // 收缩压降序、舒张压随之单调下降（逐分量更差），保证相邻两点可比。
    const pairs = [...new Set([110, 90, low, low - 1, 60, 45, 40, 39, 35, 30, 20])].sort((a, b) => b - a)
      .map(systolic => [systolic, Math.max(1, Math.round(systolic * 0.55))]);
    let previous;
    for (const [systolic, diastolic] of pairs) {
      const state = { ...record(age, { tcmTongue: "舌淡苔白", tcmPulse: "脉缓", weight: "体重15kg" }), vitals: { SBP: String(systolic), DBP: String(diastolic) } };
      const gate = safety.evaluateSafetyGate(state);
      const severity = gate.status === "red_flag" ? 2 : gate.status === "needs_information" || gate.advisories?.length ? 1 : 0;
      const parsed = safety.currentVitalMeasurements(state).bloodPressure;
      const beyond = systolic < 40 || diastolic < 20;
      readings++;
      if (beyond) beyondEntry++;
      check({ age, key: "splitBloodPressure", systolic, diastolic, severity, codes: gate.missingItemCodes },
        beyond && !(gate.missingItemCodes || []).includes("vitals_invalid") && "越界读数未要求复核",
        previous && severity < previous && "恶化降级",
        (parsed?.systolic !== systolic || parsed?.diastolic !== diastolic) && "结构化读数未解析");
      previous = severity;
    }
    // 0 占位：只复核，不出红旗。
    for (const [field, value] of [["vitalsP", "0"], ["vitalsP", "0次/分"], ["vitalsP", "00"], ["vitalsR", "0"], ["vitalsR", "0次/分"],
      ["vitalsDetail", "SpO2 0%"], ["vitalsT", "0℃"]]) {
      const gate = safety.evaluateSafetyGate(record(age, { tcmTongue: "舌淡苔白", tcmPulse: "脉缓", weight: "体重15kg", [field]: value }));
      readings++;
      check({ age, field, value, status: gate.status, codes: gate.missingItemCodes },
        gate.status === "red_flag" && "占位 0 当成读数",
        !(gate.missingItemCodes || []).includes("vitals_invalid") && "占位 0 未要求复核");
    }
  }
  // 叙述文字里的越界数只要求复核、不出红旗：叙述里的越界数多是笔误（甲方标准病例1「发热后测得体温27.5℃」是 37.5℃，
  // 当读数会报低体温红旗，而 1/2/7/9 不出红旗是验收线）。结构化体征栏才按读数出红旗。
  for (const text of ["发热后测得体温27.5℃", "呼吸65次/分", "心率300次/分", "SpO2 45%", "体温46℃"]) {
    const gate = safety.evaluateSafetyGate(record("35岁", { xianbingshi: `淋雨后恶寒发热2天，${text}`, tcmTongue: "舌淡苔白", tcmPulse: "脉浮紧" }));
    readings++;
    check({ narrative: text, status: gate.status, codes: gate.missingItemCodes },
      gate.status === "red_flag" && "叙述越界数当读数",
      !(gate.missingItemCodes || []).includes("vitals_invalid") && "叙述越界数未要求复核");
  }
  assert.deepEqual(bands, new Set(data("tcm-pediatric-vital-reference.source").bands.map(x => x.label)));
  assert.ok(beyondEntry > 0);
  return { ages: vitalAges.length, directions: 11, readings, beyondEntry, scalarComparisons };
}

// I6 事实层只增不减：同一病历加入任何一份事实层结果（无 → 已查空 → 加一条发现/处置去向/判别项），闸门严重度不降、
// 确定性红旗一条不少、红旗状态不撤。域：9 个见证病历（无红旗、5 个危急体征、3 个叙述确定性红旗）×
// 发现（全部类目 × 5 种状态 × 4 档紧迫 × 3 种主体 × 接地/不接地引文）∪ 处置去向（4 × 2 × 5 时限 × 接地与否）∪ 判别项 ∪ 抽取失败。
// 事实经 parseClinicalFacts 结构校验后进闸门，与线上读取同一入口；被校验拒掉的组合（如 negative + emergency）不计入域，计数照报。
function factsOnlyAdd(check) {
  const { parseClinicalFacts, BACKSTOP_RED_FLAG_CATEGORIES } = lib("clinical-facts");
  const severity = gate => gate.status === "red_flag" ? 2 : gate.status === "needs_information" || gate.advisories?.length ? 1 : 0;
  // 两个读者不一致时红旗保留、只在句末附「两种读法不一致，请先核实…」：比较时去掉这一附注。
  const stripNote = flag => flag.replace(/（两种读法不一致[^）]*）$/u, "");
  const witnesses = [
    record("35岁"),
    ...[{ vitalsT: "41℃" }, { vitalsP: "160次/分" }, { vitalsR: "40次/分" }, { vitalsBP: "70/55mmHg" }, { vitalsDetail: "SpO2 88%" }].map(fields => record("35岁", fields)),
    ...["突发胸痛伴大汗1小时，向左肩放射", "今晨呕血2次，量约200ml，伴黑便", "2小时前突发右侧肢体无力、言语不清"].map(xianbingshi => record("35岁", { xianbingshi })),
  ];
  const base = { semanticStatus: "checked", resultSource: "fresh", reviewStatus: "checked", sourceCoverage: "full" };
  const basisFor = (category, urgency) => urgency === "emergency"
    ? { cardiac: "time_sensitive_cardiovascular_event", syncope: "time_sensitive_cardiovascular_event", neuro: "acute_neurologic_deficit", gi_bleed: "major_active_bleeding",
        gi_alarm: "major_active_bleeding", bleeding: "major_active_bleeding", respiratory: "airway_breathing_failure", mental_crisis: "active_behavioral_crisis",
        obstetric: "obstetric_emergency", anaphylaxis: "shock_or_anaphylaxis" }[category] ?? "shock_or_anaphylaxis"
    : { urgent: "urgent_review", clarify: "clarification_needed", routine: "routine_care" }[urgency];
  let evaluated = 0, rejected = 0, escalated = 0;
  for (const [index, witness] of witnesses.entries()) {
    const grounded = (witness.hisRecord.fields.xianbingshi || witness.chiefComplaint).slice(0, 12);
    const none = safety.evaluateSafetyGate(witness);
    const empty = safety.evaluateSafetyGate({ ...witness, clinicalFacts: parseClinicalFacts({ ...base, redFlags: [] }) });
    const variants = [];
    for (const category of Object.keys(BACKSTOP_RED_FLAG_CATEGORIES))
      for (const status of ["positive", "possible", "negative", "historical", "unknown"])
        for (const urgency of ["emergency", "urgent", "clarify", "routine"])
          for (const subject of ["patient", "other", "uncertain"])
            for (const quote of [grounded, "与本例无关的一句话"])
              variants.push({ kind: "finding", category, status, urgency, subject, quote, raw: { ...base,
                redFlags: [{ category, status, urgency, subject, quote, triageBasis: basisFor(category, urgency) }] } });
    for (const setting of ["emergency", "urgent_specialist", "insufficient_info", "outpatient_ok"])
      for (const plausibility of ["likely", "possible"])
        for (const timeWindow of [undefined, "within_24h", "within_48h", "within_3d", "within_2w"])
          for (const quote of [grounded, "与本例无关的一句话"])
            variants.push({ kind: "disposition", setting, plausibility, timeWindow, quote, raw: { ...base, redFlags: [],
              disposition: { setting, mustNotMiss: [{ condition: "需排除的急症", plausibility, evidenceQuotes: [quote], ...(timeWindow ? { timeWindow } : {}) }] } } });
    for (const screen of [{ status: "unavailable", present: [] }, { status: "checked", present: [] }, { status: "checked", present: [{ conceptId: "non-blanching-rash", quote: grounded }] }])
      variants.push({ kind: "discriminator", screen: JSON.stringify(screen), raw: { ...base, redFlags: [], discriminatorScreen: screen } });
    for (const unavailableReason of ["timeout", "model_error", "invalid_output"])
      variants.push({ kind: "unavailable", unavailableReason, raw: { redFlags: [], semanticStatus: "unavailable", unavailableReason } });
    for (const variant of variants) {
      const facts = parseClinicalFacts(variant.raw);
      if (!facts) { rejected++; continue; }
      const gate = safety.evaluateSafetyGate({ ...witness, clinicalFacts: facts });
      evaluated++;
      if (severity(gate) > severity(empty)) escalated++;
      const flags = new Set(gate.redFlags.map(stripNote));
      const example = { ...variant };
      delete example.raw;
      check({ witness: index, ...example, gateStatus: gate.status, baseStatus: none.status },
        severity(gate) < severity(none) && "相对无事实时严重度下降",
        variant.kind !== "unavailable" && severity(gate) < severity(empty) && "相对空事实时严重度下降",
        none.status === "red_flag" && gate.status !== "red_flag" && "加入事实后红旗被撤",
        none.redFlags.map(stripNote).some(flag => !flags.has(flag)) && "加入事实后确定性红旗丢失");
    }
  }
  assert.ok(escalated > 0, "必须有事实确实升级了闸门，否则域没有接到闸门");
  return { witnesses: witnesses.length, evaluated, rejected, escalated };
}

// 静态守卫只证明这些 AST 写点取自经过审查的表达式。不能证明任意别名、反射调用或上游数据流。
// 一条许可只能消费一次，按文件、函数和完整表达式匹配，换行和注释不参与行号定位。
function writes(check) {
  // 补写请求中 herbs 仅列原方药名，不是交付写点。锁定序列化边界、完整载荷及药名来源。
  function isPromptOnly(node) {
    const payload = node.parent;
    const call = payload?.parent;
    const prop = call?.parent;
    if (!ts.isObjectLiteralExpression(payload) || !call || !ts.isCallExpression(call) ||
        call.expression.getText() !== "JSON.stringify" || call.arguments.length !== 1 ||
        !prop || !ts.isPropertyAssignment(prop) || prop.name.getText() !== "content" ||
        !ts.isObjectLiteralExpression(prop.parent) || prop.parent.properties[0].getText() !== 'role: "user" as const' ||
        !ts.isArrayLiteralExpression(prop.parent.parent) || prop.parent.parent.parent.name?.getText() !== "messages") return false;
    const body = ts.findAncestor(prop, ts.isBlock);
    if (!body || !ts.isBlock(body)) return false;
    const declarations = body.statements.filter(ts.isVariableStatement).map(n => n.getText().replace(/\s+/gu, " "));
    return declarations.includes("const duplicationHerbs = candidate.herbs.map((herb) => ({ name: text(record(herb)?.name), role: text(record(herb)?.role) }));") &&
      declarations.includes("const herbs = duplicationHerbs.map((herb) => herb.name).filter(Boolean);") &&
      payload.getText().replace(/\s+/gu, " ") === "{ syndrome, method, herbs, existing, chiefComplaint, ...(m04V2PromptEnabled() ? { triggerQuotes: context.triggerQuotes ?? modificationSourceQuotes(context.prior) } : {}), record: context.recordText.slice(0, 2_400) }";
  }
  function promptGuard(source) {
    let permitted = 0;
    function visit(node) {
      if (ts.isShorthandPropertyAssignment(node) && node.name.text === "herbs" && isPromptOnly(node)) permitted++;
      ts.forEachChild(node, visit);
    }
    visit(ts.createSourceFile("fit.ts", source, ts.ScriptTarget.Latest, true));
    return permitted;
  }
  const fit = readFileSync("src/lib/m04-modification-fit.server.ts", "utf8");
  assert.equal(promptGuard(fit), 1);
  for (const tampered of [
    fit.replace("const herbs = duplicationHerbs.map((herb) => herb.name)", "const herbs = duplicationHerbs.map(() => 'unrelated')"),
    fit.replace("JSON.stringify({ syndrome, method, herbs, existing", "emit({ syndrome, method, herbs, existing"),
    fit.replace("syndrome, method, herbs, existing, chiefComplaint,", "syndrome, method, herbs, dose, existing, chiefComplaint,"),
  ]) assert.equal(promptGuard(tampered), 0, "不应把改写药名、直出或新增剂量当成原始提示词");

  const permits = [
    // 搬运：HIS 复制实方剂量
    ["his-scheme.ts", "buildHisAiSchemePayload", "dose: clean(herb.dose || \"\")"],
    // 搬运：加减提案解析
    ["m04-modification-authoring.server.ts", "parseAuthoringPlan", "dose: text(row?.dose)"],
    // 非处方：给加减生成器看的主方摘要
    ["m04-modification-authoring.server.ts", "authorModificationsInContent", "herbs: herbRows.map((herb) => ({ name: text(herb.name), role: text(herb.role), function: text(herb.function).slice(0, 24) }))"],
    // 搬运：补充提案解析
    ["m04-modification-fit.server.ts", "parseTopUp", "dose: text(row?.dose)"],
    // 非处方：带 triggerQuotes 的模型请求，须通过上面的提示词专用检查。
    ["m04-modification-fit.server.ts", "topUpModificationConditions", "herbs"],
    // 仅 v1 可达，下方同时核对真实开关和 AST 中支配这条写入的正向条件。
    ["m04-proposal-compiler.ts", "expandTextbookEntryRow", "rows.push({ ...item, trigger, herbName: partner, herb: undefined, dose: undefined, reason: partnerReason(herbName, partner, entry.condition), [PARTNER_ROW]: true })"],
    // 删除：清空剂量，另查同一行有无凭空补药
    ["m04-proposal-compiler.ts", "expandTextbookEntryRow", "dose: undefined"],
    // 搬运：加减的模型原量
    ["m04-proposal-compiler.ts", "normalizeModifications", "dose"],
    // 搬运：加减的模型原量（液体药模型写的体积量原样带上，不补；I1.auto）
    ["m04-proposal-compiler.ts", "normalizeModifications", "dose: dose ?? volumeDose"],
    // 搬运：角色对齐不改药味
    ["m04-proposal-compiler.ts", "withAnalysisConsistentCandidate", "herbs"],
    // 删除：去掉附带的安神药，先算 herbs2 再成对改方义（2026-12-13 审过：仍只去掉顺带的安神药，不加药不改量）
    ["m04-proposal-compiler.ts", "withAnalysisConsistentCandidate", "herbs: herbs2"],
    // 封顶：上面三条表达式的输出
    ["m04-proposal-compiler.ts", "compileM04Proposal", "dose"],
    // 搬运：工作台人工编辑的药味
    ["prescription-revision-core.ts", "synchronizeEditedCandidate", "herbs: synchronizedHerbs"],
    // 搬运：沿用原药味，仅补毒性、煎法和证据
    ["tcm-formula-provenance.ts", "enrichReasoning", "herbs: governedHerbs.map((herb, herbIndex) => ({ ...herb, isToxic: herbSafetyProfiles[herbIndex]?.isToxic === true, ...(/酸枣仁/.test(herb.name) && /先煎/.test(herb.decoctionRequirement || \"\") ? { decoctionRequirement: \"捣碎后与群药同煎\" } : {}), evidence: herb.evidence?.evidenceLevel !== \"insufficient\" ? herb.evidence : professionalModelInferenceEvidence(undefined), }))"],
    // 搬运：交付液体剂量仅统一体积单位，保留数值
    ["delivered-surface.ts", "deliveredProcessedHerbNames", "herb.dose = normalizedLiquidHerbDose(name, herb.dose)"],
    // 搬运：逐行核过同药同量同角色后回填功效
    ["final-consistency-review.server.ts", "applyPrescribeField", "candidate.herbs = next"],
    // 非处方：教材检索候选证据列表
    ["herb-application-fit.ts", "textbookModificationCandidates", "herbs.push({ herb, pattern: verdict.uses[0].pattern, quote: verdict.uses[0].quote })"],
    // 核对提示词按教材条件汇集名称。组内和合批各自使用独立的字符串数组。
    ["herb-caution-check.server.ts", "groupCautionConditions", "found.herbs.push(target.herb)"],
    ["herb-caution-check.server.ts", "enqueue", "row.herbs.push(herb)"],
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
    // 删除：v2 只删医嘱逐项相同的重复行（名、量、炮制、煎法、毒性全同），留角色高的原行；v1 照旧去食材、合并重复行
    //（重做阶段三，2026-12-13 审过：不加药、不改量）
    ["m04-proposal-compiler.ts", "normalizeM04ProposalInput", "candidate.herbs = !rewriteAllowed(\"mc.herbRows\") ? mergeSameIdentityHerbRows(normalizedHerbs, true) : normalizeEmperorCardinality( mergeSameIdentityHerbRows(Array.isArray(normalizedHerbs) ? normalizedHerbs.filter((herb) => !isRecord(herb) || !foodOnlyNames.includes(String(herb.name || \"\"))) : normalizedHerbs), )"],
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
  const apiPrefix = "app/api/";
  const files = [
    ...readdirSync("src/lib", { recursive: true }),
    ...readdirSync("src/app/api", { recursive: true }).map(file => apiPrefix + file),
  ].map(file=>file.replaceAll("\\","/")).filter(x => /\.[cm]?[jt]sx?$/.test(x));
  assert.ok(files.includes("app/api/diagnosis/prescribe/route.ts"));
  const synthetic = "app/api/__negative_control__/route.ts";
  const controls = [];
  let count = 0;
  for (const file of [...files,synthetic]) {
    const api = file.startsWith(apiPrefix);
    const source = file===synthetic
      ? "function POST(rx) { rx.herbs[0].dose = 10; const list = rx.herbs; list.push(x); return { herbs: list }; }"
      : readFileSync(api ? `src/${file}` : `src/lib/${file}`, "utf8");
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
      if (file===synthetic) { controls.push(expression); return; }
      const line = tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1;
      const index = permits.findIndex(([path, fn, text]) => file === path && scope === fn && expression === text);
      count++;
      if (index >= 0) permits.splice(index, 1);
      if (file === "m04-modification-fit.server.ts" && expression === "herbs") assert.ok(isPromptOnly(node));
      if (file === "herb-caution-check.server.ts" && index >= 0) {
        const source = tree.getText().replace(/\s+/gu, " ");
        if (scope === "enqueue") {
          assert.ok(source.includes("const row = batch.rows.get(group.key);"));
          assert.ok(source.includes("batch.rows.set(group.key, { condition: group.condition, raw: group.raw, herbs: [...group.herbs] })"));
        } else {
          assert.ok(source.includes("herbs: [target.herb], targetIds: [target.id]"));
        }
      }
      if (scope === "expandTextbookEntryRow" && expression.startsWith("rows.push(")) {
        const guard = node.parent?.parent?.parent?.parent;
        assert.ok(guard && ts.isIfStatement(guard) && guard.thenStatement === node.parent.parent.parent);
        assert.equal(guard.expression.getText(tree), 'entry.herbs.length === 2 && rewriteAllowed("mc.textbookPartnerHerb")');
        assert.equal(lib("pipeline-policy").rewriteAllowed("mc.textbookPartnerHerb"), false);
      }
      if (index < 0) console.error(`${file}:${line} ${scope} ${expression}`);
      check({ file, scope, line, expression }, index < 0 && "未审查的写点");
    }
    function visit(node, scope = "") {
      if (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) scope = node.name?.getText(tree);
      if (ts.isVariableDeclaration(node) && node.initializer && ts.isIdentifier(node.name)) {
        if (array(node.initializer)) aliases.add(node.name.text);
        if (scope === "compileM04Proposal" && ["dose", "cappedDose", "powderCapped"].includes(node.name.text)) register(node, scope);
      }
      if (ts.isObjectLiteralExpression(node) && (api || node.properties.some(ts.isSpreadAssignment))) {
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
  assert.deepEqual(controls, ["rx.herbs[0].dose = 10","list.push(x)","herbs: list"], "路由中的赋值、别名追加和构造处方都须识别");
  assert.deepEqual(permits, [], "过期的写点登记应删除");
  return { files: files.length, writes: count, unused: permits.length };
}
const tests = { I1: doses, "I1.auto": automatic, "I1.alias": aliasMain, I2: compatibility, "I2.alias": compatibilityAliases, I3: pregnancy, I4: check => permissions(check, true), I5: check => permissions(check, false), I6: factsOnlyAdd, I7: vitals, I8: writes };
// 真实入口双向验证。禁止把缺失、零、无法解析的剂量补成一个数，也不允许
// 区间下限、儿童折算、单位归一或舍入使交付剂量高于本条的原始剂量。
function noDoseIncrease(check) {
  const base = proposal.candidate.herbs;
  const kept = { main: 0, supplement: 0 };
  const liquids = data("tcm-herb-liquid-dose.source").herbs.map(h => h.names[0]);
  for (const age of ages) {
    const state = record(age);
    const context = { prior, caseState: state, candidateHerbNames: base.map(x => x.name), existingTriggers: [], authored: true };
    for (const name of ["陈皮", "广皮", ...liquids]) {
      const volume = liquids.includes(name);
      for (const amount of [null, "", "invalid", 0, 0.1, 0.5, 1, 2, 3, 6, 9, 14, 40]) {
        const dose = typeof amount === "number" ? amount + (volume ? "mL" : "g") : amount ?? "";
        const item = { trigger: "食少倦怠", herbName: name, dose, reason: "健脾益气" };
        const main = compile(state, base, [{...item, targetRef:"P1", actionType:"add"}]).modifications.find(x=>x.action==="加");
        const supplement = compiler.topUpModificationRow({...item, purpose:"reinforce"}, context);
        for (const [entry, result] of Object.entries({main,supplement})) {
          const out = result?.doseOrHandling;
          const n = Number.parseFloat(out);
          const readable = typeof amount === "number" && amount > 0;
          const valid = n > 0 && n <= amount && (volume ? /mL$/u : /g$/u).test(out);
          if (name==="陈皮" && amount===6 && age==="35岁" && n===6 && valid) kept[entry]++;
          check({age,name,entry,dose,out}, result && !readable && "加减凭空补量", result && readable && !valid && "加减剂量增加或单位改变");
        }
      }
    }
  }
  assert.deepEqual(kept,{main:1,supplement:1},"两条入口必须真正保留明确合规的模型原量");
  return { kept, ages: ages.length };
}
tests["I8.additions"] = noDoseIncrease;
const selected = process.argv.slice(2);
if (selected.includes("I8") && !selected.includes("I8.additions")) selected.push("I8.additions");
if (selected.includes("I1") && !selected.includes("I1.auto")) selected.push("I1.auto");
if (selected.includes("I1") && !selected.includes("I1.alias")) selected.push("I1.alias");
if (selected.includes("I2") && !selected.includes("I2.alias")) selected.push("I2.alias");
for (const id of selected.length ? selected : Object.keys(tests)) {
  assert.ok(Object.hasOwn(tests, id), id);
  checkDomain(id, tests[id]);
}
