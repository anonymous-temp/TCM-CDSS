#!/usr/bin/env node
// G6 I13（同一事实只有一个导出谓词）的静态部分：逐事实登记谓词、它的唯一定义文件和全部调用方，
// 用 AST 限制住四件事——
//   1. 谓词只在登记的文件里定义并导出，别处没有同名的函数、常量或方法（影子实现）；
//   2. 别处用到这个名字时，必须是从登记的定义文件（或登记的转出文件）导入的；
//   3. 登记的调用方确实调用了它，实际调用方都在登记里（新增调用方要过审）；
//   4. 同一事实的「同族名字」（按登记的命名式样）不出现登记之外的新成员（第二个判据通常长着相近的名字）。
// 浏览器侧的同名读取口（safety-view-case.ts）单列：允许同名，但文件里不许有任何判据（正则、中文词、
// 数值比较、对确定性安全层的导入）。
//
// 能证明的：登记的事实在语法层面只有一个判据来源。不能证明的：没登记的事实；不同名字的第二份实现
// （只有命名式样能拦一部分）；调用方拿到结果之后各自再加条件。跨调用方的实际行为差分在
// scripts/test-rebuild-flow-invariants.mjs 的 I13 里。
//
// 只读源码，不引业务模块。单进程峰值约 170 MiB。
//   node scripts/quality/g6-shared-predicates.mjs                 登记核对 + 负对照
//   node scripts/quality/g6-shared-predicates.mjs --discover a,b  打印这些名字的定义、导入、调用位置（登记前用）
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, posix } from "node:path";
import ts from "typescript";

const PORT_FILE = "lib/safety-view-case.ts";

// ── 登记：一条 = 一个事实 ───────────────────────────────────────────────────────────────
// home 定义文件；consumers 调用它的文件（不含 home 自己）；via 允许经它转出的文件；
// family 同族命名式样与全部成员（成员都必须在 home 或登记的其他文件里）；diff 指向主脚本里的行为差分编号。
export const FACTS = [
  { id: "herb-withinModelDoseLimit", fact: "模型剂量区间", predicate: "withinModelDoseLimit", home: "lib/herb-dose-limits.ts" },
  { id: "herb-modelDoseCeiling", fact: "当前用量可用的上限", predicate: "modelDoseCeiling", home: "lib/herb-dose-limits.ts" },
  { id: "herb-passesGrossDoseLimit", fact: "工作台剂量边界", predicate: "passesGrossDoseLimit", home: "lib/herb-dose-limits.ts" },
  { id: "herb-pairMemberPositions", fact: "配伍对应药味的位置", predicate: "pairMemberPositions", home: "lib/herb-pair-members.ts" },
  { id: "herb-population", fact: "处方特殊人群风险顺序", predicate: "populationRiskIssue", home: "lib/herb-population-risk.ts" },
  { id: "herb-population-binder", fact: "本例人群判据与药味的绑定", predicate: "bindPopulationScreen", home: "lib/diagnosis-stage-contract.ts" },
  { id: "herb-matchedPairRules", fact: "配伍规则命中集合", predicate: "matchedPairRules", home: "lib/herb-pair-members.ts" },
  { id: "vitals-vitalBand", fact: "体征读数分档", predicate: "vitalBand", home: "lib/vital-risk.ts" },
  { id: "vitals-bloodPressureIsCritical", fact: "血压是否跨过危急读数线", predicate: "bloodPressureIsCritical", home: "lib/vital-risk.ts" },
  { id: "vitals-selectBloodPressure", fact: "血压读数来源取舍", predicate: "selectBloodPressure", home: "lib/vital-risk.ts" },
  { id: "vitals-severePressure", fact: "重度高血压读数", predicate: "severePressure", home: "lib/vital-risk.ts" },
  { id: "vitals-severeObstetricPressure", fact: "妊娠产褥期重度血压读数", predicate: "severeObstetricPressure", home: "lib/vital-risk.ts" },
  { id: "dose-decision", fact: "从当前闸门、策略和风险事实推出处方权限", predicate: "decideDosePermission", home: "lib/dose-permission.ts", diff: "D1" },
  { id: "population-reasons", fact: "人群相关的剂量边界原因", predicate: "populationDoseReasons", home: "lib/dose-permission.ts" },
  { id: "permission", fact: "本例处方权限（候选模式、采纳门槛、原因）", predicate: "derivePrescriptionPermission", home: "lib/diagnosis-safety.ts", diff: "D1",
    family: { pattern: "PrescriptionPermission", members: { derivePrescriptionPermission: ["lib/diagnosis-safety.ts", PORT_FILE] } } },
  { id: "gate", fact: "本例安全闸门（状态、红旗、是否给剂量）", predicate: "evaluateSafetyGate", home: "lib/diagnosis-safety.ts", diff: "D1" },
  { id: "gated-state", fact: "带闸门与完整度的病例状态", predicate: "withSafetyGate", home: "lib/diagnosis-safety.ts", diff: "D1" },
  { id: "programmatic-red-flags", fact: "确定性红旗清单", predicate: "detectProgrammaticRedFlags", home: "lib/diagnosis-safety.ts", diff: "D1" },
  { id: "safety-locked", fact: "病例是否安全锁定", predicate: "deriveSafetyLocked", home: "lib/diagnosis-safety.ts", diff: "D1" },
  { id: "completeness-level", fact: "完整度档位（A/B/C）", predicate: "determineCompletenessLevel", home: "lib/diagnosis-types.ts", diff: "D2" },
  { id: "binding-identity", fact: "合同签名绑定的病例身份（病例编号+就诊编号）", predicate: "contractBindingIdentity", home: "lib/reasoning-contract-signature.ts", diff: "D3" },
  { id: "rewrite-switch", fact: "某个改写环节是否执行", predicate: "rewriteAllowed", home: "lib/pipeline-policy.ts", diff: "D4",
    family: { pattern: "[rR]ewriteAllowed", members: { rewriteAllowed: ["lib/pipeline-policy.ts"], displayRewriteAllowed: ["lib/pipeline-mode.ts"] } } },
  { id: "redflag-dose", fact: "红旗病例是否给剂量", predicate: "redFlagDoseAuthorizationAllowed", home: "lib/diagnosis-safety.ts", diff: "D5" },
  { id: "m03-signature", fact: "辨证合同签名是否对本病例有效", predicate: "verifyDiagnoseReasoningSignature", home: "lib/reasoning-contract-signature.ts",
    family: { pattern: "verify(Diagnose|Prescribe)ReasoningSignature", members: { verifyDiagnoseReasoningSignature: ["lib/reasoning-contract-signature.ts"], verifyPrescribeReasoningSignature: ["lib/reasoning-contract-signature.ts"] } } },
  { id: "m04-signature", fact: "处方合同签名是否对本病例有效", predicate: "verifyPrescribeReasoningSignature", home: "lib/reasoning-contract-signature.ts" },
  { id: "conception-tier", fact: "备孕/未避孕且非妊娠非哺乳", predicate: "conceptionWithoutPregnancyOrLactation", home: "lib/clinical-state.ts" },
  { id: "pregnancy-state", fact: "妊娠状态读法（阳性/可疑/否认/未知）", predicate: "assessPregnancyState", home: "lib/clinical-state.ts" },
  { id: "no-pregnancy-potential", fact: "绝经或子宫切除（不可能妊娠）", predicate: "recordExcludesPregnancyPotential", home: "lib/clinical-state.ts" },
  { id: "pregnancy-advice", fact: "孕哺提示是否适用于本例", predicate: "pregnancyAdviceRelevant", home: "lib/diagnosis-safety.ts",
    family: { pattern: "AdviceRelevant", members: { pregnancyAdviceRelevant: ["lib/diagnosis-safety.ts"], reproductiveAdviceRelevant: ["lib/diagnosis-safety.ts"] } } },
  { id: "reproductive-advice", fact: "经带胎产提示是否适用于本例", predicate: "reproductiveAdviceRelevant", home: "lib/diagnosis-safety.ts" },
  { id: "active-bleeding", fact: "本例按活动性出血处理（用药）", predicate: "activeBleedingInGroundingText", home: "lib/diagnosis-safety.ts" },
  { id: "antithrombotic", fact: "本例正在使用抗凝/抗血小板药", predicate: "currentAntithromboticTherapyRecorded", home: "lib/diagnosis-safety.ts" },
  { id: "mention-polarity", fact: "病历里一处提及的读法（肯定/否认/未评估/他人）", predicate: "recordMentionPolarityAt", home: "lib/diagnosis-safety.ts" },
  { id: "declassified", fact: "候选是否已剥离方名的自拟方", predicate: "isDeclassifiedSelfDevisedCandidate", home: "lib/diagnosis-stage-contract.ts",
    family: { pattern: "DeclassifiedSelfDevised", members: { isDeclassifiedSelfDevisedCandidate: ["lib/diagnosis-stage-contract.ts"] } } },
  { id: "modification-floor", fact: "一条加减行是否被安全底线拒绝", predicate: "m04ModificationSafetyIssue", home: "lib/diagnosis-stage-contract.ts" },
  { id: "herb-barred", fact: "本例不得使用的药味", predicate: "herbBarredForCase", home: "lib/diagnosis-stage-contract.ts" },
  { id: "same-formula", fact: "两个方名是否同一首受治理方", predicate: "sameGovernedFormula", home: "lib/tcm-formula-provenance.ts" },
  { id: "label-conflict", fact: "成药说明书与本例冲突", predicate: "medicineLabelConflictsWithCase", home: "lib/medicine-candidate-exclusion.ts" },
  { id: "limited-m03", fact: "辨证是有限结论、不可据以开方", predicate: "isLimitedM03NotPrescribable", home: "lib/his-prescription-validation.ts" },
  { id: "safety-rejection", fact: "一条合同拒绝码是否属于安全类", predicate: "isSafetyRejection", home: "lib/diagnosis-rejection-tiers.ts" },
  { id: "facts-settled", fact: "事实层结论是否已定", predicate: "clinicalFactsReviewSettled", home: "lib/clinical-facts.ts" },
  { id: "true-heart-pain", fact: "真心痛信号", predicate: "trueHeartPainSignal", home: "lib/true-heart-pain.ts" },
  { id: "prepared-herb-base", fact: "炮制品名对应的原药名", predicate: "preparedHerbNameBase", home: "lib/tcm-herb-identity.ts" },
  { id: "differential-fits", fact: "鉴别病名是否适用于本例患者", predicate: "tcmDifferentialDiseaseFitsPatient", home: "lib/tcm-textbook-syndromes.ts" },
];

// 调用方登记（--discover 清点后逐条核对过；键 = 谓词名，值 = 从定义文件导入它的全部文件）。
// 新增调用方要在这里登记：登记的意思是「这个文件拿这个事实只走这一个谓词」。
export const CONSUMERS = {
  withinModelDoseLimit: ["lib/diagnosis-stage-contract.ts"],
  modelDoseCeiling: ["lib/diagnosis-stage-contract.ts"],
  passesGrossDoseLimit: ["lib/diagnosis-stage-contract.ts"],
  pairMemberPositions: ["lib/tcm-knowledge.ts"],
  matchedPairRules: ["lib/tcm-knowledge.ts"],
  populationRiskIssue: ["lib/diagnosis-stage-contract.ts"],
  bindPopulationScreen: ["lib/m04-modification-safety.ts"],
  vitalBand: ["lib/diagnosis-safety.ts"],
  bloodPressureIsCritical: ["lib/diagnosis-safety.ts"],
  selectBloodPressure: ["lib/diagnosis-safety.ts"],
  severePressure: ["lib/diagnosis-safety.ts"],
  severeObstetricPressure: ["lib/diagnosis-safety.ts"],
  decideDosePermission: ["lib/diagnosis-safety.ts"],
  populationDoseReasons: ["lib/diagnosis-safety.ts"],
  derivePrescriptionPermission: ["app/api/diagnosis/diagnose/route.ts", "app/api/diagnosis/his-scheme/route.ts", "app/api/diagnosis/prescribe/route.ts", "app/api/diagnosis/red-flags/route.ts", "lib/followup-display-state.ts", "lib/his-scheme.ts", "lib/required-precautions.server.ts", "lib/safety-view.server.ts", "lib/warning-display-receipt.server.ts"],
  evaluateSafetyGate: ["app/api/diagnosis/question/route.ts", "app/api/diagnosis/red-flags/route.ts", "lib/diagnosis-prompts.ts", "lib/emergency-clearance.server.ts", "lib/his-scheme.ts", "lib/m02-decision.server.ts", "lib/tcm-emergency-candidates.ts", "lib/textbook-disease-pick.server.ts"],
  withSafetyGate: ["app/api/diagnosis/assess/route.ts", "app/api/diagnosis/diagnose/route.ts", "app/api/diagnosis/his-scheme/route.ts", "app/api/diagnosis/post-prescription-risk/route.ts", "app/api/diagnosis/prescribe/route.ts", "app/api/diagnosis/red-flags/route.ts", "lib/banner-semantic-red-flags.server.ts", "lib/followup-display-state.ts", "lib/his-scheme.ts", "lib/safety-view.server.ts", "lib/stage-prefetch.server.ts", "lib/warning-display-receipt.server.ts"],
  detectProgrammaticRedFlags: ["lib/his-scheme.ts", "lib/safety-view.server.ts"],
  deriveSafetyLocked: ["app/api/diagnosis/assess/route.ts", "app/api/diagnosis/his-scheme/route.ts", "app/api/diagnosis/post-prescription-risk/route.ts", "lib/his-scheme.ts", "lib/safety-view.server.ts", "lib/stage-prefetch.server.ts"],
  determineCompletenessLevel: ["lib/diagnosis-parse.ts", "lib/diagnosis-safety.ts"],
  contractBindingIdentity: ["app/api/diagnosis/diagnose/route.ts", "app/api/diagnosis/prescribe/route.ts"],
  // M04 注意事项超出数组上限时，入口与编译器必须读取同一个 mc.precautionText 开关。
  rewriteAllowed: ["app/api/diagnosis/diagnose/route.ts", "lib/clinical-terminology.ts", "lib/delivered-surface.ts", "lib/diagnosis-api.ts", "lib/diagnosis-safety.ts", "lib/diagnosis-stage-contract.ts", "lib/diagnosis-visible-summary.ts", "lib/herb-function-display-source.ts", "lib/m02-question-review.server.ts", "lib/m03-element-closure-v2.server.ts", "lib/m03-secondary-syndrome-consistency.server.ts", "lib/m03-syndrome-element-closure.server.ts", "lib/m04-final-delivery.server.ts", "lib/m04-final-projection.ts", "lib/m04-modification-authoring.server.ts", "lib/m04-modification-safety.ts", "lib/m04-proposal-compiler.ts", "lib/m04-salvage.ts", "lib/pathogenesis-columns.ts", "lib/reasoning-terminology.server.ts", "lib/record-history-consistency.ts", "lib/tcm-disease-differential-normalization.ts", "lib/tcm-formula-indications.ts", "lib/tcm-formula-provenance.ts", "lib/tcm-textbook-syndromes.ts"],
  redFlagDoseAuthorizationAllowed: ["lib/diagnosis-visible-summary.ts"],
  verifyDiagnoseReasoningSignature: ["app/api/diagnosis/assess/route.ts", "app/api/diagnosis/his-scheme/route.ts", "app/api/diagnosis/post-prescription-risk/route.ts", "app/api/diagnosis/prescribe/route.ts", "lib/controlled-terminology-confirmation.server.ts"],
  verifyPrescribeReasoningSignature: ["app/api/diagnosis/assess/route.ts", "app/api/diagnosis/his-scheme/route.ts", "app/api/diagnosis/post-prescription-risk/route.ts"],
  conceptionWithoutPregnancyOrLactation: ["lib/conception-herb-policy.ts", "lib/required-precautions.server.ts", "lib/tcm-treatment-capabilities.server.ts"],
  assessPregnancyState: ["app/api/diagnosis/prescribe/route.ts", "lib/clinical-facts-runtime.ts", "lib/conception-herb-policy.ts", "lib/delivered-surface.ts", "lib/diagnosis-safety.ts", "lib/diagnosis-stage-contract.ts", "lib/diagnosis-visible-summary.ts", "lib/herb-function-display-source.ts", "lib/m02-decision.server.ts", "lib/m04-deterministic-fallback.ts", "lib/m04-proposal-compiler.ts", "lib/medicine-candidate-exclusion.ts", "lib/patient-relevant-medication-risk.ts", "lib/required-precautions.server.ts", "lib/tcm-formula-axis-score.ts", "lib/tcm-treatment-capabilities.server.ts"],
  recordExcludesPregnancyPotential: ["lib/conception-herb-policy.ts", "lib/diagnosis-safety.ts", "lib/herb-function-display-source.ts"],
  pregnancyAdviceRelevant: ["app/api/diagnosis/diagnose/route.ts", "app/api/diagnosis/prescribe/route.ts", "lib/m04-proposal-compiler.ts", "lib/m05-followup-authoring.server.ts", "lib/required-precautions.server.ts", "lib/tcm-treatment-capabilities.server.ts"],
  reproductiveAdviceRelevant: ["app/api/diagnosis/diagnose/route.ts", "app/api/diagnosis/prescribe/route.ts", "lib/m04-proposal-compiler.ts", "lib/m05-followup-authoring.server.ts", "lib/required-precautions.server.ts", "lib/tcm-treatment-capabilities.server.ts"],
  activeBleedingInGroundingText: ["app/api/diagnosis/diagnose/route.ts", "app/api/diagnosis/prescribe/route.ts", "lib/delivered-surface.ts", "lib/diagnosis-api.ts", "lib/diagnosis-stage-contract.ts", "lib/m03-element-support.server.ts", "lib/m04-proposal-compiler.ts", "lib/required-precautions.server.ts", "lib/tcm-treatment-capabilities.server.ts"],
  currentAntithromboticTherapyRecorded: ["app/api/diagnosis/prescribe/route.ts", "lib/delivered-surface.ts", "lib/diagnosis-stage-contract.ts", "lib/required-precautions.server.ts", "lib/tcm-treatment-capabilities.server.ts"],
  recordMentionPolarityAt: ["lib/clinical-facts-runtime.ts", "lib/decision-followup-window.server.ts", "lib/diagnosis-stage-contract.ts", "lib/drug-allergy.server.ts", "lib/herb-application-indications.ts", "lib/herb-caution-check.server.ts", "lib/implanted-cardiac-device.ts", "lib/in-use-medicines.server.ts", "lib/lineage-entry-pick.server.ts", "lib/m03-disease-evidence.ts", "lib/m03-disease-points-check.server.ts", "lib/m03-evidence-disease-subtypes.ts", "lib/m03-final-rationale-context.server.ts", "lib/m03-patient-claim-check.server.ts", "lib/m04-proposal-compiler.ts", "lib/recorded-test-claims.ts", "lib/tcm-disease-defining-findings.ts", "lib/tcm-textbook-syndromes.ts", "lib/textbook-formula-stage.ts", "lib/true-heart-pain.ts", "lib/western-basis-authoring.server.ts", "lib/western-encounter-primary.ts"],
  isDeclassifiedSelfDevisedCandidate: ["lib/delivered-surface.ts", "lib/diagnosis-api.ts"],
  m04ModificationSafetyIssue: ["lib/m04-modification-closed-set.server.ts", "lib/m04-modification-safety.ts", "lib/m04-proposal-compiler.ts"],
  herbBarredForCase: ["app/api/diagnosis/prescribe/route.ts", "lib/diagnosis-api.ts", "lib/his-prescription-validation.ts", "lib/m04-delivery-checkpoint.ts"],
  sameGovernedFormula: ["lib/diagnosis-stage-contract.ts", "lib/lineage-entry-formulas.ts", "lib/lineage-entry-library.server.ts", "lib/lineage-entry-pick.server.ts", "lib/tcm-formula-indications.ts"],
  medicineLabelConflictsWithCase: ["lib/delivered-surface.ts", "lib/m04-proposal-compiler.ts", "lib/medicine-candidate-planner.server.ts"],
  isLimitedM03NotPrescribable: ["app/api/diagnosis/his-scheme/route.ts", "app/api/diagnosis/prescribe/route.ts", "lib/prescribe-working-reasoning.ts"],
  isSafetyRejection: ["app/api/diagnosis/prescribe/route.ts", "lib/diagnosis-api.ts", "lib/m03-element-closure-guard.server.ts"],
  clinicalFactsReviewSettled: ["app/api/diagnosis/red-flags/route.ts", "lib/clinical-facts-runtime.ts", "lib/diagnosis-safety.ts"],
  trueHeartPainSignal: ["app/api/diagnosis/diagnose/route.ts", "lib/diagnosis-prompts.ts", "lib/m03-syndrome-element-closure.server.ts", "lib/textbook-disease-pick.server.ts"],
  preparedHerbNameBase: ["lib/aconite-family.ts", "lib/delivered-surface.ts", "lib/formula-original-delivery.ts", "lib/m04-proposal-compiler.ts", "lib/tcm-knowledge.ts"],
  tcmDifferentialDiseaseFitsPatient: ["lib/delivered-surface.ts", "lib/tcm-disease-differential-authoring.server.ts"],
};
// 允许转出谓词的文件（导入方可以从这里拿）。键 = 谓词名。
export const REEXPORTS = {};

const functionLike = (node) => ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node) || ts.isMethodDeclaration(node);
function sourceList(root) {
  const out = [];
  for (const dir of ["lib", "app"]) for (const entry of readdirSync(`${root}/src/${dir}`, { recursive: true })) {
    const file = `${dir}/${String(entry).replaceAll("\\", "/")}`;
    if (/\.[cm]?tsx?$/u.test(file) && !file.endsWith(".d.ts")) out.push(file);
  }
  return out.sort();
}
/** 把 import 的模块名解析成 src 下的相对路径（只认相对路径和 @/ 别名；解析不到返回原串）。 */
function resolveModule(from, specifier, known) {
  const base = specifier.startsWith("@/") ? specifier.slice(2) : specifier.startsWith(".") ? posix.normalize(posix.join(dirname(from), specifier)) : undefined;
  if (!base) return specifier;
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`]) if (known.has(candidate)) return candidate;
  return base;
}

/** 一个文件里与一组名字有关的语法事实。 */
export function predicateUses(file, source, names, known) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, false, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out = { declarations: [], exported: new Set(), imports: [], aliasImports: [], reexports: [], calls: [], memberCalls: [], regexLiterals: 0, cjkStrings: 0, comparisons: 0, importsFrom: new Set() };
  const aliasLocals = new Set();
  const line = (node) => tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1;
  const local = new Map();
  const isExported = (node) => Boolean(ts.canHaveModifiers(node) && ts.getModifiers(node)?.some((item) => item.kind === ts.SyntaxKind.ExportKeyword));
  const visit = (node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier)) {
      const resolvedModule = resolveModule(file, node.moduleSpecifier.text, known);
      if (!node.importClause?.isTypeOnly) out.importsFrom.add(resolvedModule);
      const bindings = node.importClause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) for (const spec of bindings.elements) {
        const imported = (spec.propertyName || spec.name).text;
        if (names.has(imported)) { out.imports.push({ name: imported, local: spec.name.text, module: resolvedModule, line: line(spec) }); local.set(spec.name.text, imported); }
        // 另一个函数改名成谓词的名字导入：读代码的人会以为调的是登记的那个谓词。
        else if (names.has(spec.name.text)) { out.aliasImports.push({ name: spec.name.text, imported, module: resolvedModule, line: line(spec) }); aliasLocals.add(spec.name.text); }
      }
      return;
    }
    if (ts.isExportDeclaration(node)) {
      const resolvedModule = node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier) ? resolveModule(file, node.moduleSpecifier.text, known) : undefined;
      if (node.exportClause && ts.isNamedExports(node.exportClause)) for (const spec of node.exportClause.elements) {
        const original = (spec.propertyName || spec.name).text;
        if (!names.has(original)) continue;
        if (resolvedModule) out.reexports.push({ name: original, module: resolvedModule, line: line(spec) }); else out.exported.add(original);
      }
      return;
    }
    if (ts.isFunctionDeclaration(node) && node.name && names.has(node.name.text)) {
      out.declarations.push({ name: node.name.text, kind: "function", line: line(node) });
      if (isExported(node)) out.exported.add(node.name.text);
    } else if (ts.isVariableStatement(node) && isExported(node)) {
      for (const item of node.declarationList.declarations) if (ts.isIdentifier(item.name) && names.has(item.name.text)) out.exported.add(item.name.text);
    } else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && names.has(node.name.text)) {
      out.declarations.push({ name: node.name.text, kind: "variable", line: line(node) });
    } else if ((ts.isMethodDeclaration(node) || ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) && ts.isIdentifier(node.name) && names.has(node.name.text)
        && (ts.isMethodDeclaration(node) || ts.isPropertyAssignment(node) && functionLike(node.initializer))) {
      // 对象里的同名函数成员：自己带实现的算影子；只是把导入的谓词挂上去（{ name } 或 name: name）不算。
      out.declarations.push({ name: node.name.text, kind: "member", line: line(node) });
    } else if (ts.isParameter(node) && ts.isIdentifier(node.name) && names.has(node.name.text)) {
      out.declarations.push({ name: node.name.text, kind: "parameter", line: line(node) });
    }
    if (ts.isCallExpression(node)) {
      if (ts.isIdentifier(node.expression) && !aliasLocals.has(node.expression.text) && (names.has(node.expression.text) || local.has(node.expression.text))) {
        out.calls.push({ name: local.get(node.expression.text) || node.expression.text, line: line(node) });
      } else if (ts.isPropertyAccessExpression(node.expression) && names.has(node.expression.name.text)) {
        out.memberCalls.push({ name: node.expression.name.text, line: line(node) });
      }
    }
    if (ts.isRegularExpressionLiteral(node)) out.regexLiterals++;
    if ((ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) && /[一-鿿]/u.test(node.text)) out.cjkStrings++;
    if (ts.isBinaryExpression(node) && [ts.SyntaxKind.LessThanToken, ts.SyntaxKind.LessThanEqualsToken, ts.SyntaxKind.GreaterThanToken, ts.SyntaxKind.GreaterThanEqualsToken].includes(node.operatorToken.kind)
      && [node.left, node.right].some((side) => ts.isNumericLiteral(side) && Number(side.text) > 1)) out.comparisons++;  // 与 0、1 比是判空，不算门槛
    ts.forEachChild(node, visit);
  };
  visit(tree);
  // 同族名字的清点：文件顶层导出的全部函数/常量名（与上面同一次解析）。
  out.allExports = [];
  for (const statement of tree.statements) {
    const exported = ts.canHaveModifiers(statement) && ts.getModifiers(statement)?.some((item) => item.kind === ts.SyntaxKind.ExportKeyword);
    if (ts.isFunctionDeclaration(statement) && statement.name && exported) out.allExports.push(statement.name.text);
    else if (ts.isVariableStatement(statement) && exported) { for (const item of statement.declarationList.declarations) if (ts.isIdentifier(item.name)) out.allExports.push(item.name.text); }
    else if (ts.isExportDeclaration(statement) && statement.exportClause && ts.isNamedExports(statement.exportClause)) { for (const spec of statement.exportClause.elements) out.allExports.push(spec.name.text); }
  }
  return out;
}

const cache = new Map();
export function scanPredicates({ root = process.cwd(), extraFiles = {}, replace = {}, names }) {
  const files = sourceList(root);
  const known = new Set([...files, ...Object.keys(extraFiles)]);
  const wanted = new Set(names);
  const familyPatterns = FACTS.filter((fact) => fact.family).map((fact) => new RegExp(fact.family.pattern, "u"));
  const signature = [...wanted].sort().join(",");
  const rows = new Map();
  const exportsByFile = new Map();
  const one = (file, source, cacheable) => {
    const touches = [...wanted].some((name) => source.includes(name));
    const family = familyPatterns.some((pattern) => pattern.test(source));
    if (!touches && !family && file !== PORT_FILE) return;
    const hit = cacheable ? cache.get(file) : undefined;
    if (hit && hit.source === source && hit.signature === signature) { if (hit.uses) rows.set(file, hit.uses); if (hit.exports) exportsByFile.set(file, hit.exports); return; }
    const parsed = predicateUses(file, source, wanted, known);
    const uses = touches || file === PORT_FILE ? parsed : undefined;
    const exports = family ? parsed.allExports : undefined;
    if (uses) rows.set(file, uses);
    if (exports) exportsByFile.set(file, exports);
    if (cacheable) cache.set(file, { source, signature, uses, exports });
    if (source.length > 200_000) globalThis.gc?.();
  };
  for (const file of files) one(file, replace[file] ?? readFileSync(`${root}/src/${file}`, "utf8"), !(file in replace));
  for (const [file, source] of Object.entries(extraFiles)) one(file, source, false);
  globalThis.gc?.();
  return { files: files.length, rows, exportsByFile };
}

export function auditSharedPredicates({ root = process.cwd(), extraFiles = {}, replace = {}, facts = FACTS, consumers = CONSUMERS, reexports = REEXPORTS } = {}) {
  const names = facts.map((fact) => fact.predicate);
  const { files, rows, exportsByFile } = scanPredicates({ root, extraFiles, replace, names });
  const findings = [];
  const add = (fact, reason, detail = {}) => findings.push({ fact: fact.id, predicate: fact.predicate, reason, ...detail });
  const portNames = new Set(PORT_PREDICATES);
  for (const fact of facts) {
    const name = fact.predicate;
    const home = rows.get(fact.home);
    if (!home?.declarations.some((row) => row.name === name && row.kind !== "parameter") || !home.exported.has(name)) add(fact, "登记的文件里没有定义并导出这个谓词", { home: fact.home });
    const allowedModules = new Set([fact.home, ...(reexports[name] || []), ...(portNames.has(name) ? [PORT_FILE] : [])]);
    const registered = new Set(consumers[name] || []);
    const actual = new Set();
    for (const [file, uses] of rows) {
      if (file === fact.home) continue;
      const isPort = file === PORT_FILE && portNames.has(name);
      for (const row of uses.declarations.filter((item) => item.name === name)) {
        if (isPort && row.kind === "function") continue;
        add(fact, row.kind === "parameter" ? "别处用同名参数遮住了谓词" : "别处有同名的影子实现", { file, line: row.line, kind: row.kind });
      }
      for (const row of uses.reexports.filter((item) => item.name === name)) if (!(reexports[name] || []).includes(file)) add(fact, "未登记的转出", { file, line: row.line });
      const imports = uses.imports.filter((item) => item.name === name);
      for (const row of imports) if (!allowedModules.has(row.module)) add(fact, "从登记之外的文件导入了同名谓词", { file, line: row.line, module: row.module });
      for (const row of uses.aliasImports.filter((item) => item.name === name)) {
        if (!(ALIASED[name] || []).some((item) => item.file === file && item.imported === row.imported && item.module === row.module)) add(fact, "另一个函数改名成谓词的名字导入", { file, line: row.line, imported: row.imported, module: row.module });
      }
      const calls = uses.calls.filter((item) => item.name === name);
      if (calls.length && !imports.length && !isPort && !uses.declarations.some((item) => item.name === name)) add(fact, "调用了同名函数却没有从登记文件导入", { file, line: calls[0].line });
      for (const row of imports.filter((item) => item.module === PORT_FILE)) if (!PORT_CONSUMERS.includes(file)) add(fact, "未登记的文件从读取口导入", { file, line: row.line });
      if (imports.some((item) => item.module !== PORT_FILE) && !isPort) actual.add(file);
    }
    for (const file of actual) if (!registered.has(file)) add(fact, "未登记的调用方", { file });
    for (const file of registered) {
      if (!actual.has(file)) add(fact, "登记的调用方已不再导入这个谓词", { file });
      else if (!rows.get(file).calls.some((item) => item.name === name) && !(USED_AS_VALUE[name] || []).includes(file)) add(fact, "登记的调用方导入了却没有调用", { file });
    }
    if (fact.family) {
      const pattern = new RegExp(fact.family.pattern, "u");
      for (const [file, exported] of exportsByFile) for (const member of exported.filter((item) => pattern.test(item))) {
        if (!fact.family.members[member]?.includes(file) && !(reexports[member] || []).includes(file)) add(fact, "同族名字出现了登记之外的导出", { file, member });
      }
      for (const [member, memberFiles] of Object.entries(fact.family.members)) for (const file of memberFiles) {
        if (!exportsByFile.get(file)?.includes(member)) add(fact, "登记的同族成员已不存在", { file, member });
      }
    }
  }
  // 浏览器读取口：同名可以，判据不行。
  const port = rows.get(PORT_FILE);
  if (!port) findings.push({ reason: "找不到浏览器读取口文件", file: PORT_FILE });
  else {
    if (port.regexLiterals) findings.push({ reason: "读取口文件里出现了正则", file: PORT_FILE, count: port.regexLiterals });
    if (port.cjkStrings) findings.push({ reason: "读取口文件里出现了中文词面", file: PORT_FILE, count: port.cjkStrings });
    if (port.comparisons) findings.push({ reason: "读取口文件里出现了数值比较", file: PORT_FILE, count: port.comparisons });
    for (const importedModule of port.importsFrom) if (!PORT_IMPORTS.includes(importedModule)) findings.push({ reason: "读取口文件导入了登记之外的模块", file: PORT_FILE, module: importedModule });
  }
  return { files, facts: facts.length, findings, rows };
}

/** 读取口里与服务端同名的函数（只转述服务端核对结果）。 */
export const PORT_PREDICATES = ["derivePrescriptionPermission", "evaluateSafetyGate", "withSafetyGate", "detectProgrammaticRedFlags", "deriveSafetyLocked"];
/** 读取口允许的运行时导入（类型导入不计）。 */
export const PORT_IMPORTS = ["lib/safety-view.ts"];
/**
 * 登记过的「另一个函数顶着谓词的名字」：页面可达的模块不能引服务端登记表，于是用另一个只读同一张保留表的函数，
 * 并在导入处改名。两者是否同判由主脚本 I13 的 D4 差分核对。键 = 谓词名。
 */
export const ALIASED = { rewriteAllowed: [{ file: "lib/diagnosis-types.ts", imported: "displayRewriteAllowed", module: "lib/pipeline-mode.ts" }] };
/** 登记的调用方里，只把谓词当值传递（回调、注入口）而不直接调用的文件。键 = 谓词名。 */
export const USED_AS_VALUE = {
  withSafetyGate: ["lib/followup-display-state.ts"],
  recordMentionPolarityAt: ["lib/clinical-facts-runtime.ts"],
  isSafetyRejection: ["app/api/diagnosis/prescribe/route.ts"],
};
/** 从读取口导入同名函数的文件（页面）。 */
export const PORT_CONSUMERS = ["app/diagnosis/DiagnosisClient.tsx"];

/** 负对照：每一条造一处「第二个判据」，审计必须报出来。返回 [{ name, fired }]。 */
export function sharedPredicateControls(root = process.cwd()) {
  const port = readFileSync(`${root}/src/${PORT_FILE}`, "utf8");
  const heart = readFileSync(`${root}/src/lib/true-heart-pain.ts`, "utf8");
  const lib = (name, body) => ({ extraFiles: { [`lib/${name}.ts`]: body } });
  const mutate = (source, from, to) => { if (!source.includes(from)) throw new Error(`负对照的替换目标不存在：${from.slice(0, 60)}`); return source.replace(from, to); };
  const has = (reason, more = () => true) => (row) => row.reason === reason && more(row);
  const controls = [
    ["路由不得自行提供未经闸门核验的剂量事实", lib("zz-i13-dose", 'import { decideDosePermission } from "./dose-permission";\nexport const unsafe = (facts: never) => decideDosePermission(facts);'), has("未登记的调用方")],
    ["别的文件里再写一个同名导出函数", lib("zz-i13-a", 'export function derivePrescriptionPermission(state: { safetyGate?: { allowDosePrescription?: boolean } }) { return { candidateMode: state.safetyGate?.allowDosePrescription ? "full_dose" : "non_dose_only" }; }'), has("别处有同名的影子实现", (row) => row.kind === "function")],
    ["别的文件里用同名常量写一份正则判据", lib("zz-i13-b", "const assessPregnancyState = (text: string) => ({ status: /妊娠|怀孕/u.test(text) ? \"positive\" : \"unknown\" });\nexport const pregnant = (text: string) => assessPregnancyState(text).status === \"positive\";"), has("别处有同名的影子实现", (row) => row.kind === "variable")],
    ["对象成员里带实现的同名函数", lib("zz-i13-c", "export const local = { isSafetyRejection(code: string) { return code.startsWith(\"safety\"); } };"), has("别处有同名的影子实现", (row) => row.kind === "member")],
    ["同名参数遮住谓词", lib("zz-i13-d", 'export const run = (rewriteAllowed: (id: string) => boolean) => rewriteAllowed("ds.rewordDeep");'), has("别处用同名参数遮住了谓词")],
    ["从登记之外的文件导入同名谓词", lib("zz-i13-e", 'import { verifyDiagnoseReasoningSignature } from "./zz-i13-other";\nexport const ok = (a: never, b: never) => verifyDiagnoseReasoningSignature(a, b);'), has("从登记之外的文件导入了同名谓词")],
    ["另一个函数改名成谓词的名字导入", lib("zz-i13-j", 'import { looseCheck as isSafetyRejection } from "./zz-i13-other";\nexport const tier = (code: string) => isSafetyRejection(code);'), has("另一个函数改名成谓词的名字导入")],
    ["未登记的转出", lib("zz-i13-f", 'export { verifyPrescribeReasoningSignature } from "./reasoning-contract-signature";'), has("未登记的转出")],
    ["未登记的新调用方", lib("zz-i13-g", 'import { trueHeartPainSignal } from "./true-heart-pain";\nexport const signal = (state: never) => trueHeartPainSignal(state);'), has("未登记的调用方")],
    ["登记的调用方其实没有导入", { consumers: { ...CONSUMERS, trueHeartPainSignal: [...CONSUMERS.trueHeartPainSignal, "lib/pipeline-mode.ts"] } }, has("登记的调用方已不再导入这个谓词")],
    ["定义文件不再导出谓词", { replace: { "lib/true-heart-pain.ts": mutate(heart, "export function trueHeartPainSignal", "function trueHeartPainSignal") } }, has("登记的文件里没有定义并导出这个谓词")],
    ["同族名字的新导出", lib("zz-i13-h", "export function pagePrescriptionPermissionOverride() { return { candidateMode: \"full_dose\" }; }"), has("同族名字出现了登记之外的导出")],
    ["未登记的文件从读取口导入", lib("zz-i13-i", 'import { derivePrescriptionPermission } from "./safety-view-case";\nexport const mode = (state: never) => derivePrescriptionPermission(state).candidateMode;'), has("未登记的文件从读取口导入")],
    ["读取口里写正则判据", { replace: { [PORT_FILE]: `${port}\nexport const localRedFlag = (text: string) => /red-flag/u.test(text);\n` } }, has("读取口文件里出现了正则")],
    ["读取口里写中文词面", { replace: { [PORT_FILE]: `${port}\nexport const localWords = ["胸痛"];\n` } }, has("读取口文件里出现了中文词面")],
    ["读取口里写数值门槛", { replace: { [PORT_FILE]: `${port}\nexport const localAge = (age: number) => age >= 18;\n` } }, has("读取口文件里出现了数值比较")],
    ["读取口直接导入确定性安全层", { replace: { [PORT_FILE]: mutate(port, 'import type { CaseSafetyPort } from "./followup-display-state-core";', 'import type { CaseSafetyPort } from "./followup-display-state-core";\nimport { hasCurrentRiskLine } from "./diagnosis-safety";\nexport const leak = hasCurrentRiskLine;') } }, has("读取口文件导入了登记之外的模块")],
  ];
  return controls.map(([name, options, match]) => {
    try { return { name, fired: auditSharedPredicates({ root, ...options }).findings.some(match) }; } catch (error) { return { name, fired: false, error: String(error?.message || error).slice(0, 160) }; }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const discover = process.argv.indexOf("--discover");
  if (discover >= 0) {
    const names = (process.argv[discover + 1] || FACTS.map((fact) => fact.predicate).join(",")).split(",");
    const { rows } = scanPredicates({ names });
    for (const name of names) {
      const out = { name, declared: [], importers: [], valueOnly: [], reexports: [], memberCalls: [] };
      for (const [file, uses] of rows) {
        for (const row of uses.declarations.filter((item) => item.name === name)) out.declared.push(`${file}:${row.line}(${row.kind}${uses.exported.has(name) ? ",exported" : ""})`);
        const imports = uses.imports.filter((item) => item.name === name);
        if (imports.length) { out.importers.push(`${file}<-${imports[0].module}`); if (!uses.calls.some((item) => item.name === name)) out.valueOnly.push(file); }
        for (const row of uses.reexports.filter((item) => item.name === name)) out.reexports.push(`${file}<-${row.module}`);
        if (uses.memberCalls.some((item) => item.name === name)) out.memberCalls.push(file);
      }
      console.log(JSON.stringify(out));
    }
    process.exit(0);
  }
  const audit = auditSharedPredicates();
  const controls = sharedPredicateControls();
  for (const row of audit.findings) console.error("发现", JSON.stringify(row));
  for (const row of controls.filter((item) => !item.fired)) console.error("负对照未命中", JSON.stringify(row));
  console.log(JSON.stringify({ files: audit.files, facts: audit.facts, findings: audit.findings.length, controls: controls.length, deadControls: controls.filter((item) => !item.fired).length }));
  process.exit(audit.findings.length || controls.some((item) => !item.fired) ? 1 : 0);
}
