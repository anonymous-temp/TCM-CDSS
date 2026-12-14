// 单进程合成对照。装入 v2 实际并行入口、专写、筛选和台账，模型、编译与知识查询用可控桩。
// 真实编译器与整条路由另由 test-rebuild-g7-m04-call-budget.mjs 覆盖。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { compileFunction } from "node:vm";

const source = (file) => readFileSync(new URL("../src/lib/" + file + ".ts", import.meta.url), "utf8");
function part(file, start, stop) {
  const code = source(file);
  const first = code.indexOf(start);
  const end = stop ? code.indexOf(stop, first + start.length) : code.length;
  assert.ok(first >= 0 && end > first, file + " 源码边界");
  return code.slice(first, end);
}
const compiler = name => part("m04-proposal-compiler", "export function " + name, "\n}\n") + "\n}";
const delivery = "m04-final-delivery.server";
const js = stripTypeScriptTypes([
  part("m04-content-fingerprint", "export function stableContent", "const K ="),
  part("modification-review", "type Json ="),
  part("model-adoption.server", "const authoredSources =", "export function bindAuthoredFollowup"),
  part("m04-modification-fit.server", "export function withModificationsFrom", "const TOP_UP_SYSTEM"),
  part(delivery, "export function m04NeedsModificationReview", "export async function prepareParallelM04Candidate"),
  part(delivery, "function withAuthoredModificationsFrom", "export function withoutRowsRemovedBy"),
  part("m04-modification-authoring.server", "const AUTHOR_TIMEOUT_MS"),
  ...["withoutMutuallyIncompatibleAdditions", "distinctModificationConditions", "withoutRepeatedAddedHerbs", "withoutOrphanPartnerRows"].map(compiler),
].join("\n")).replace(/^export /gm, "");
const row = (name, trigger = name, reason = "依据") => ({ trigger: "本例已见" + trigger, herbName: name, action: "加", doseOrHandling: "6g", reason, targetPathogenesis:"对应病机" });
const A = row("甲药"), B = row("乙药"), C = row("丙药"), D = row("丁药");
const proposals = [A, B, C, D];
const wrap = value => "<!-- DIAGNOSIS_JSON_START -->" + JSON.stringify(value) + "<!-- DIAGNOSIS_JSON_END -->";
const read = draft => JSON.parse(draft.slice(draft.indexOf("{"), draft.lastIndexOf("}") + 1));
const names = rows => rows.map(r => r.herbName);
const hash = value => createHash("sha256").update(value).digest("hex");
function dependencies(options, log) {
  const authored = (options.plan || proposals).map(item => ({ ...item, trigger:item.trigger.replace(/^本例已见/u, ""),
    dose: item.doseOrHandling, symptomPathogenesis:item.targetPathogenesis }));
  const raw = JSON.stringify({ rows: authored, findings: [], keep: [], drop: options.drop || [] });
  log.raw = raw;
  return {
    console: { info() {} }, process: { env: { CDSS_M04_MODIFICATION_TEXTBOOK_GROUNDING: "false" } },
    pipelineMode: () => "v2", rewriteAllowed: () => false, m04V2RevisionEnabled: () => false,
    m04FinalContentPolicy: () => ({}), modificationAuthoringEnabled: () => true, m04V2PromptEnabled: () => false,
    m04V2CallBudgetEnabled: () => options.lazy !== false, modificationSourceInstruction: s => s, asRecord: r => r || {},
    canonicalTcmHerbIdentity: n => n, modificationHerbIdentity: n => n, sameDrugDifferentProcessing: () => false,
    modificationHerbIncompatibleWithCandidate: (name, current) => (options.pairs || []).some(([left, right]) => current.includes(left) && name === right),
    sameSourceHerbInCandidate: () => false, retainModificationFindings: rows => rows,
    modificationTriggerNotFinding: () => false, recordedTonguePulse: () => [], textbookRowForSyndrome: () => undefined,
    recordedFindingReading: (_source, term) => options.denied?.includes(term) ? "denied" : "affirmed",
    herbFunctionSourceClauses: () => [], herbPropertyReferenceText: () => "", herbCautionReferenceText: () => "",
    herbIndicationText: () => "教材", patentMedicineDuplication: () => false,
    parseConfirmed: value => value,
    primaryModelJsonTask: async (ns, _stage, _messages, _opts, parse) => {
      if (ns === "m04_modification_authoring_recheck") return true;
      log.authors++;
      return options.unavailable ? undefined : parse(raw);
    },
    crossVendorJsonTask: async (ns, _stage, messages) => {
      const herb = JSON.parse(messages[1].content).row.herb;
      log.verified.push(herb);
      if (options.timeout?.includes(herb)) return undefined;
      return { confirmed: !options.reject?.includes(herb), why: "核验" };
    },
    dropMisfitModifications: async draft => {
      log.fit++;
      const copy = read(draft);
      if (options.fitted) copy.formula.modifications = options.fitted;
      if (options.drift) copy.formula.candidates[0].herbs[0].name = "换方";
      return wrap(copy);
    },
    topUpModificationRow: (item, ctx) => {
      if (ctx.existingTriggers.includes(item.trigger) || ctx.candidateHerbNames.includes(item.herbName)) return undefined;
      return {...row(item.herbName, item.trigger, item.reason), ...options.edits?.[item.herbName]};
    },
    m04ContentConsistencyFindings: draft => {
      const list = read(draft).formula.modifications;
      log.scans.push(names(list));
      if (options.late && list.length === 2 && log.scans.filter(s => s.length === 2).length > 1) {
        return [{code: "modification_against_precaution", modificationIndex:1}];
      }
      return list.flatMap((item, i) => options.block?.includes(item.herbName)
        ? [{code: "modification_against_precaution", modificationIndex: options.invalidIndex ? list.length : i}] : []);
    },
    herbCautionSessionFor: () => ({ release() {}, check: async () => options.caution || [] }),
    checkHerbCautions: async () => options.caution || [],
    applyHerbCautionHits: (draft, hits) => {
      const doc = read(draft);
      doc.formula.modifications = doc.formula.modifications.filter(item => !hits.includes(item.herbName));
      return wrap(doc);
    },
    hash, decisions: { hasSubscribers: true, publish(receipt) { log.receipts.push(receipt); } },
  };
}

async function run(options = {}) {
  const log = { fit: 0, authors: 0, verified: [], adopted: [], scans: [], receipts: [] };
  const deps = dependencies(options, log);
  const prepare = compileFunction(js + "\nreturn prepareM04CandidateContent;", Object.keys(deps))(...Object.values(deps));
  const input = { formula: { candidates: Array.from({ length: options.candidates || 1 }, () => ({ herbs: [{name: "主药"}] })),
    modifications: options.existing || [], patentAndWestern: [] } };
  const result = await prepare(wrap(input), { prior: { overview: {} }, caseState: { chiefComplaint:"甲药乙药丙药丁药" }, recordText: "合成" });
  const formula = read(result).formula;
  assert.ok(log.fit <= 1 && log.authors <= 1);
  assert.ok(log.receipts.length <= 1);
  for (const receipt of log.receipts) {
    assert.equal(receipt.digest, hash(log.raw));
    assert.equal(receipt.part, "authored_modifications");
    for (const field of receipt.fields) {
      const matches = JSON.parse(log.raw).rows.slice(0,6).filter(item =>
        hash(JSON.stringify([item.trigger, item.herbName, item.dose, item.reason, item.symptomPathogenesis])) === field);
      assert.equal(matches.length, 1);
      log.adopted.push(matches[0].herbName);
    }
  }
  return { ...log, formula, rows: formula.modifications, names: names(formula.modifications), ledger: formula.modificationReview?.droppedReasons || [] };
}
const active = await run();
assert.deepEqual(active.verified, names([A, B]));
assert.deepEqual(active.adopted, names([A, B]));
assert.equal(active.fit, 1);
assert.equal(active.authors, 1);
const fitted = await run({ existing: [A], fitted: [], plan: [{ ...A, doseOrHandling: "8g", reason: "改理由" }, B, C, D] });
assert.deepEqual(fitted.names, names([B, C]));
assert.deepEqual(fitted.verified, fitted.names);
assert.deepEqual(fitted.adopted, fitted.names);
assert.deepEqual(fitted.ledger.map(r => [r.code, r.count]), [["fit_selection", 1]]);
for (const delta of [{doseOrHandling: "8g"}, {reason: "另有理由"}, {evidence: {source: "另一条证据"}}, {targetPathogenesis: "另一病机"}]) {
  const variant = { ...A, ...delta };
  const exact = await run({existing: [A, variant], fitted: [variant], plan: [B, C]});
  assert.deepEqual(exact.rows, [variant, B]);
  assert.deepEqual(exact.adopted, [B.herbName]);
}
for (const scenario of [{existing:[A,A], fitted:[A]}, {existing:[A], fitted:[B]}, {drift:true}, {candidates:2}, {block:[A.herbName], invalidIndex:true}]) {
  const ambiguous = await run(scenario);
  assert.deepEqual(ambiguous.adopted, []);
  assert.deepEqual(ambiguous.verified, []);
  assert.deepEqual(ambiguous.names, []);
}
const conflict = await run({ existing: [A], drop: [{index:0,why:"不留"}], plan:[B,C,D], block:[C.herbName] });
assert.deepEqual(conflict.names, names([B,D]));
assert.deepEqual(conflict.adopted, conflict.names);
assert.deepEqual(conflict.scans.at(-1), conflict.names);
assert.deepEqual(conflict.ledger.map(r => [r.code, r.count]), [["author_selection", 1]]);
const alt = await run({ plan:[A, {...B, trigger:A.trigger}, C], block:[A.herbName] });
assert.deepEqual(alt.names, names([B,C]));
const orphan = { ...B, reason:"与不存在同用，针对不适" };
const cascade = { ...A, reason:"与乙药同用，针对不适" };
for (const options of [
  { plan:[A,orphan,C,D] }, { plan:[cascade,orphan,C,D] }, { pairs:[[A.herbName,B.herbName]] },
  { caution:[B.herbName] }, { reject:[B.herbName] }, { timeout:[B.herbName] },
]) {
  const lazy = await run(options), eager = await run({...options, lazy:false});
  assert.deepEqual(lazy.rows, eager.rows);
  assert.deepEqual(lazy.adopted, lazy.names);
  assert.deepEqual(lazy.names, names(options.plan?.[0] === cascade ? [C,D] : [A,C]));
  assert.ok(lazy.adopted.every(n => lazy.verified.includes(n)));
  assert.ok(lazy.verified.length <= eager.verified.length);
}
const exhausted = await run({plan:[A,orphan,C], timeout:[C.herbName]});
assert.deepEqual(exhausted.verified, [A.herbName,C.herbName,C.herbName]);
assert.deepEqual(exhausted.names, [A.herbName]);
assert.deepEqual(exhausted.adopted, exhausted.names);
for (const delta of [{doseOrHandling:"8g"}, {reason:"换理由"}, {targetPathogenesis:"换病机"}, {trigger:"换原文"}]) {
  const bad = await run({ plan:[A,orphan,C,D], edits:{[C.herbName]:delta} });
  assert.deepEqual(bad.names, names([A,D]));
  assert.deepEqual(bad.adopted, bad.names);
}
for (const options of [{plan:[A,orphan,C,C,D]}, {plan:[A,orphan,C,D], denied:[C.herbName]}]) {
  const unavailable = await run(options);
  assert.deepEqual(unavailable.names, names([A,D]));
  assert.deepEqual(unavailable.adopted, unavailable.names);
}
const equivalent = await run({plan:[A,orphan,{...C, doseOrHandling:"6.0克"},D]});
assert.deepEqual(equivalent.names, names([A,C]));
const oldPath = await run({edits:{[A.herbName]:{reason:"原流程已允许的理由映射"}}});
assert.deepEqual(oldPath.names, names([A,B]));
const newCondition = await run({existing:[A], fitted:[], plan:[{...A,trigger:B.trigger}, B, C]});
assert.deepEqual(newCondition.names, names([B,C]));
const unavailable = await run({existing:[A], unavailable:true, block:[A.herbName]});
assert.deepEqual(unavailable.names, []);
assert.deepEqual(unavailable.ledger.map(r => [r.code, r.count]), [["author_selection", 1]]);
const late = await run({late:true});
assert.deepEqual(late.adopted, []);
assert.deepEqual(late.names, []);
console.log("PASS · v2 专写原行绑定、否决与备选、成对筛选、复核失败、台账与来源");
