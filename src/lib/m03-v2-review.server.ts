import "server-only";

/**
 * v2 辨证阶段「检得出、改不了的，交还模型重写一次」（2026-12-13 重做阶段四，设计 DESIGN.md 第四个去处）。
 *
 * v1 在模型写完之后由代码改：证名改成教材名、治则重算、补鉴别、删安神治法、删依据里病历没有的说法、把成人「反复上呼吸道感染」改名……
 * v2 不动模型的字。这里只做两件事：
 *   1. 确定性地找出问题（闭集外的治则与证名、病名/证候鉴别不足两项、中医病名栏写了西医病名、顺带失眠写了安神治法、
 *      病历没有的舌脉与寒热体征被当作依据；西医半的成人用儿科病名、既往确诊慢病未与本次主诉对照）；
 *   2. 有阻断性问题时，把问题清单、上一稿与「可改字段」交还同一模型一次，模型只重写这些字段（m03-v2-revision.ts）。
 *      每条发现自带它允许改动的字段路径；服务端只把这些路径并回上一稿，其余字段取上一稿原值，并回后逐叶核对非目标字段没有被换。
 *      阻断性问题更少、没有新增种类、下发 schema 没有新增违规才采用，否则交付原稿。采用的字段同样是模型写的，后面的合同、安全核与签名照常执行。
 *      （此前是整半重写：整份半区提示词加上一稿再发一遍，采用条件只看问题变少——重写稿可以连病名、证名、选方一起换掉。）
 * 判据全部复用既有的单一导出谓词（证名 governedSyndromeName、治则闭集 v2TreatmentPrincipleTerms、西医名 pediatricOnlyWesternName、
 * 安神 withoutIncidentalSedationMethod 与 signedScopeInvolvesMind、寒热体征表 tcm-cold-heat-signs.source.json），不另写一份。
 * 不读写病历以外的数据；遥测只记问题代码与条数，不记病历内容。
 */
import { sanitizeAndParseModelJson } from "./model-json-sanitize";
import { m03KeySyndromeDiscriminatorIssue } from "./diagnosis-stage-contract";
import { parseM03TcmHalf, parseM03WesternHalf } from "./m03-parallel-merge";
import { recordModelAdoption } from "./model-adoption.server";
import { principleWithinClosedSet, syndromeWithinClosedSet, v2TreatmentPrincipleTerms } from "./m03-v2-knowledge";
import { tcmDiseaseFieldHoldsWesternName } from "./tcm-disease-differential-normalization";
import { rationaleAffirmsComposite } from "./m03-element-assertions";
import { deliveredWesternDiagnosisName, supportedCompositeSyndrome, westernBasisProjection, withoutIncidentalSedationMethod } from "./delivered-surface";
import { mindSymptomsProminentInRecord, signedScopeInvolvesMind } from "./incidental-sleep-modification";
import { pediatricOnlyWesternName } from "./recorded-test-claims";
import { symptomLevelWesternName } from "./western-symptom-name.server";
import { preferredWesternNameForm } from "./western-name-preference";
import { recordedFindingReading, clinicalGroundingText, hasObtainedPulseFinding, hasObtainedTongueFinding, PHYSICAL_EXAM_ASSERTION_FIELDS, recordMentionPolarityAt, sanitizeUngroundedPhysicalExamClaims, sanitizeUngroundedRedFlagNegations } from "./diagnosis-safety";
import { nationalTreatmentPrinciple, unrecordedNegativesAsNotReported, withoutDenialsOfRecordedFindings } from "./diagnosis-visible-summary";
import { chiefComplaintFindings, recordedTonguePulse } from "./rationale-findings-checklist";
import { rationaleMentionsChiefSymptom, rationaleMentionsFinding } from "./m03-rationale-coverage.server";
import { PULSE_VESSEL_NOUN_LOOKBEHIND_SOURCE } from "./clinical-state";
import reviewVocabulary from "../data/m03-v2-review-vocabulary.source.json" with { type: "json" };
import { CLINICAL_CONFIDENCE_LEVELS, WESTERN_DIAGNOSIS_STATUSES, type CaseState } from "./diagnosis-types";
import type { HistoryStatedTextbookDisease } from "./history-stated-textbook-disease";
import { textbookDiseaseDifferentialNames, textbookFormulaLabel, textbookFormulaRowsForDisease } from "./tcm-textbook-syndromes";
import { GOVERNED_NEUTRAL_SYNDROME_NAMES, textbookSectionDeliveryName } from "./clinical-terminology";
import { blockingFindingsImproved, buildScopedRevisionMessages, changedLeafPaths, hasGroundingText, mergeScopedPatch, scopedRevisionVerdict, type M03V2RevisionIO } from "./m03-v2-revision";
import { getLineageCard } from "./tcm-lineages";
import coldHeatSigns from "../data/tcm-cold-heat-signs.source.json" with { type: "json" };

export type M03V2Finding = {
  code: string;
  blocking: boolean;
  fix: string;
  /** 解决这条问题允许改动的字段路径（m03-v2-revision.ts 的路径写法）。其余字段修订时不被换。 */
  targets: readonly string[];
  /** 修订这条问题用得上的知识（本病教材证型行、可用证名），只随修订请求下发。 */
  knowledge?: string;
  /** 原稿已有两组成组依据时，可请模型复核的唯一合称。 */
  proposedComposite?: ReturnType<typeof supportedCompositeSyndrome>;
};

export type M03V2TcmReviewContext = {
  caseState?: CaseState;
  /** clinicalGroundingText(本例)：带标签的病历正文，读法与闸门同源。 */
  recordText: string;
  chiefComplaint: string;
  presentHistory: string;
  tongueRecorded: boolean;
  pulseRecorded: boolean;
  /** 选了具体流派：经方、温病等流派的方证名不在教材国标闭集里，证名闭集不核。 */
  lineageSelected: boolean;
  /** 本病教材鉴别病名（textbookDiseaseDifferentialNames），只作重写提示。 */
  differentialHints: (diseaseName: string) => readonly string[];
  /** 本病教材各证型行（证名｜治法｜代表方），证名不规范时随修订请求下发；只作提示，不参与判断。 */
  syndromeRows?: (diseaseName: string) => readonly string[];
  /** 本例教材选病结果，中医病名栏写了西医病名时作改名提示。 */
  diseaseCandidates?: readonly string[];
};

export type M03V2WesternReviewContext = {
  caseState?: CaseState;
  recordText: string;
  ageYears?: number;
  historyStated?: HistoryStatedTextbookDisease;
};

type Json = Record<string, unknown>;
const record = (value: unknown): Json | undefined => value && typeof value === "object" && !Array.isArray(value) ? value as Json : undefined;
const records = (value: unknown): Json[] => Array.isArray(value) ? value.map(record).filter((item): item is Json => Boolean(item)) : [];
const text = (value: unknown): string => typeof value === "string" ? value : "";
const compact = (value: string) => value.normalize("NFKC").replace(/\s+/gu, "");

function parseTcmHalf(content: string): Json | undefined {
  const merged = parseM03TcmHalf(content);
  if (merged) return merged;
  const parsed = sanitizeAndParseModelJson(content, { allowTrimExtraClosers: true });
  return parsed.ok ? record(parsed.value) : undefined;
}

type Narrative = { path: string; text: string };

/**
 * 模型写的叙述与引文里「断言本例有」的那些段：辨证依据、总体病机、主证依据、病位病性依据、病机节点。鉴别栏讲的是别的病，不看。
 * 每段带它所在的字段路径：核对出病历没有的说法时，只有写了这句话的字段可改。
 */
function assertedTcmNarratives(value: Json): Narrative[] {
  const overview = record(value.overview);
  const pathogenesis = record(value.pathogenesis);
  const location = record(pathogenesis?.locationDifferentiation);
  const nature = record(pathogenesis?.natureDifferentiation);
  const entry = (path: string, value: unknown): Narrative => ({ path, text: text(value) });
  return [
    entry("overview.tcmDiagnosticRationale", overview?.tcmDiagnosticRationale),
    entry("overview.overallPathogenesis", overview?.overallPathogenesis),
    ...(Array.isArray(overview?.primarySyndromeBasis) ? overview!.primarySyndromeBasis.map((item) => entry("overview.primarySyndromeBasis", item)) : []),
    ...records(location?.details).map((item) => entry("pathogenesis.locationDifferentiation.details[].basis", item.basis)),
    entry("pathogenesis.natureDifferentiation.basis", nature?.basis),
    ...records(pathogenesis?.chain).flatMap((node) => [
      entry("pathogenesis.chain[].patientFact", node.patientFact),
      entry("pathogenesis.chain[].syndromeEvidence", node.syndromeEvidence),
    ]),
  ].filter((item) => Boolean(item.text));
}

// 写法闭集在 src/data/m03-v2-review-vocabulary.source.json（带依据与出处）。
const NEGATED_BEFORE = new RegExp(reviewVocabulary.entries.negationBeforeClaim.pattern, "u");
const NOT_ASSERTED_CLAUSE = new RegExp(reviewVocabulary.entries.nonAssertedClause.pattern, "u");
const EXAM_FINDING = new RegExp(reviewVocabulary.entries.examFinding.pattern, "u");
const EXAM_QUESTION = new RegExp(reviewVocabulary.entries.examQuestion.pattern, "u");

type AssertedClaim = { claim: string; path: string };

function assertedMatches(narratives: readonly Narrative[], pattern: RegExp): AssertedClaim[] {
  const out: AssertedClaim[] = [];
  for (const narrative of narratives) {
    for (const clause of narrative.text.split(/[，,。；;\n]/u)) {
      if (!clause || NOT_ASSERTED_CLAUSE.test(clause)) continue;
      for (const match of clause.matchAll(new RegExp(pattern.source, "gu"))) {
        const before = clause.slice(0, match.index ?? 0);
        if (NEGATED_BEFORE.test(before)) continue;
        out.push({ claim: match[0], path: narrative.path });
      }
    }
  }
  return out;
}

/** 写了这类说法的字段，加上「待核实」栏（病历没记的舌脉、体征改写进待核实）。 */
function claimTargets(claims: readonly AssertedClaim[]): string[] {
  return [...new Set([...claims.map((item) => item.path), "pathogenesis.uncertainties"])];
}

function recordAffirms(recordText: string, pattern: RegExp): boolean {
  for (const match of recordText.matchAll(new RegExp(pattern.source, "gu"))) {
    if (recordMentionPolarityAt(recordText, match.index ?? 0) === "affirmed") return true;
  }
  return false;
}

/** 体温读数达到 37.3℃ 也算病历记录了发热（「体温38.5℃」不写「发热」两字）。 */
function recordedFever(recordText: string): boolean {
  // 「T」「temp」须是独立的词（不认 PLT、AST、T3 里的 T）。
  for (const match of recordText.normalize("NFKC").matchAll(/(?:体温|(?<![A-Za-z])(?:T|temp)(?![A-Za-z]))[：:\s]*(\d{2}(?:\.\d)?)\s*(?:℃|°C|度)?/giu)) {
    if (Number(match[1]) >= 37.3 && Number(match[1]) <= 43) return true;
  }
  return false;
}

const TONGUE_CLAIM = new RegExp(reviewVocabulary.entries.tongueClaim.pattern, "u");
// 经脉、血脉、生脉散、通脉这类不是脉象：与诊断净化同一个脉管构词判据（clinical-state.ts）。
const PULSE_CLAIM = new RegExp(`${PULSE_VESSEL_NOUN_LOOKBEHIND_SOURCE}${reviewVocabulary.entries.pulseClaim.pattern}`, "u");
const METHOD_FILLER = new RegExp(reviewVocabulary.entries.methodFiller.pattern, "u");
const TONIFYING_PRINCIPLE = new RegExp(reviewVocabulary.entries.tonifyingPrinciple.pattern, "u");

// 只用原有的证名、治法判据查明确冲突，不要求每个有效治则都和推导首选项逐字相同。
// 先只读主兼证，再连同治法复核，避免把兼证中的虚象漏掉，或把中性证名按治法强定虚实。
function principleConflict(primary: string, secondaries: string[], method: string, principle: string): string | undefined {
  if (!method.trim() || ![primary, ...secondaries].every(syndromeWithinClosedSet)) return;
  const terms = principle.split("，");
  if (!terms.some(term => TONIFYING_PRINCIPLE.test(term)) || terms.includes("急则治标")) return;
  const overview = { primarySyndrome: primary, secondarySyndromes: secondaries };
  const byName = nationalTreatmentPrinciple("", { overview });
  const withMethod = nationalTreatmentPrinciple("", { overview, therapy: { overallMethod: method } });
  if (byName === "虚则补之" && withMethod === "标本兼治" && !terms.includes("标本兼治")) {
    return "治法首项先治标，核对现有治则能否同时说明治标与治本";
  }
  const excess = (term: string) => term === "实则泻之" || term === "寒者热之" || term === "热者寒之";
  if (excess(byName) && (excess(withMethod) || withMethod === "标本兼治")) {
    return "主证与兼证未见虚性要素，核对现有补益、扶正类治则的依据";
  }
}

// 复用已有覆盖检查中的原始引文、舌脉清单及同义提及判据。缺项只交还辨证依据，
// 不拿主诉首句代替已确认的主症，不把“未查”、指纹或裸心率当作脉象。
function rationaleCoverageFindings(rationale: string, context: M03V2TcmReviewContext): M03V2Finding[] {
  const state = context.caseState;
  if (!state || !context.recordText.trim()) return [];
  const path = "overview.tcmDiagnosticRationale";
  const missing: M03V2Finding[] = [];
  const report = (code: string, label: string) => missing.push({
    code, blocking: true, targets: [path],
    fix: `辨证依据未说明病历中已记录的${label}。请在 tcmDiagnosticRationale 引用本例原文，说明与当前病机和证名的关系，保留其他已有依据。不补写病历没有的表现，不改诊断。`,
  });
  const affirmed = state.clinicalFacts?.affirmedSymptoms ?? [];
  if (affirmed.length) {
    const chief = chiefComplaintFindings(state).filter(term =>
      affirmed.some(item => item.term === term && item.quote && context.recordText.includes(item.quote)) &&
      recordedFindingReading(context.recordText, term) === "affirmed");
    if (chief.length && !chief.some(term => rationaleMentionsChiefSymptom(rationale, term))) {
      report("rationale_chief_missing", "主诉主症");
    }
  }
  const source = compact(context.recordText);
  const inspections = recordedTonguePulse(state).filter(term => source.includes(compact(term))).map(text => ({ path, text }));
  for (const [key, pattern, obtained, label] of [
    ["tongue", TONGUE_CLAIM, hasObtainedTongueFinding(state), "舌象"],
    ["pulse", PULSE_CLAIM, hasObtainedPulseFinding(state), "脉象"],
  ] as const) {
    if (!obtained) continue;
    const findings = assertedMatches(inspections, pattern);
    if (!findings.length) continue;
    const mentioned = assertedMatches([{ path, text: rationale }], pattern);
    if (!findings.some(({ claim }) => mentioned.some(item => rationaleMentionsFinding(item.claim, claim)))) {
      report(`rationale_${key}_missing`, label);
    }
  }
  return missing;
}

type SignDimension = { dimension: string; cold: string; heat: string };
const SIGN_DIMENSIONS = (coldHeatSigns as { dimensions: SignDimension[] }).dimensions.filter((item) => item.dimension !== "局部");

function unrecordedSignClaims(narratives: readonly Narrative[], recordText: string): AssertedClaim[] {
  const found = new Map<string, AssertedClaim>();
  for (const dimension of SIGN_DIMENSIONS) {
    for (const pole of ["cold", "heat"] as const) {
      const source = dimension[pole];
      if (!source) continue;
      const pattern = new RegExp(source, "u");
      const claims = assertedMatches(narratives, pattern);
      if (claims.length === 0) continue;
      if (recordAffirms(recordText, pattern)) continue;
      if (pole === "heat" && dimension.dimension === "寒热感" && recordedFever(recordText)) continue;
      for (const item of claims) found.set(`${item.path}\u0000${item.claim}`, item);
    }
  }
  return [...found.values()];
}

function distinctNames(items: readonly Json[], key: string, except: string): string[] {
  const own = compact(except);
  return [...new Set(items.map((item) => compact(text(item[key]))).filter((name) => name && name !== own))];
}

// 证名改了以后允许跟着改的字段：依据一句、总体病机、证候鉴别、治法、选方方向。病名、病位病性与病机链不在内——
// 证名要落在模型自己已经写下的病位病性要素之内，不借改名把分析一起换掉。
const SYNDROME_RENAME_TARGETS = [
  "overview.primarySyndrome", "overview.tcmDiagnosticRationale", "overview.overallPathogenesis",
  "overview.tcmDifferentials", "therapy.overallMethod", "overview.recommendedFormulaDirection",
] as const;
const DISCRIMINATOR_TARGETS = [
  "overview.primarySyndromeBasis", "overview.tcmDiagnosticRationale",
  "pathogenesis.chain[].patientFact", "pathogenesis.chain[].syndromeEvidence",
] as const;

function syndromeKnowledge(context: M03V2TcmReviewContext, disease: string): string {
  const rows = context.syndromeRows?.(disease) ?? [];
  return [
    "【可用证名】",
    rows.length ? `本病教材证型（证名｜治法｜代表方）：\n${rows.map((row) => `- ${row}`).join("\n")}` : "",
    `中性证名（只记录了主症、没有能区分证型的表现时用）：${GOVERNED_NEUTRAL_SYNDROME_NAMES.join("、")}`,
  ].filter(Boolean).join("\n");
}

// 复用下发时的查体判据。另核对肯定的查体结果，仅交还原字段供模型复核。
function unsupportedExamFinding(text: string, path: string, source: string): boolean {
  if (!PHYSICAL_EXAM_ASSERTION_FIELDS.has(path.slice(path.lastIndexOf(".") + 1))) return false;
  if (sanitizeUngroundedPhysicalExamClaims(text, source).missingLabels.length) return true;
  const statements = text.split(/[，,。；;\n]/u).filter(clause => !EXAM_QUESTION.test(clause));
  return assertedMatches(statements.map(value => ({ text: value, path })), EXAM_FINDING)
    .some(({ claim }) => {
      for (let at = source.indexOf(claim); at >= 0; at = source.indexOf(claim, at + claim.length)) {
        if (!NEGATED_BEFORE.test(source.slice(0, at)) && recordMentionPolarityAt(source, at) === "affirmed") return false;
      }
      return true;
    });
}

// 沿用鉴别依据的核对函数，只比较结果，绝不把替换文本作为模型稿。
// 下发净化器会把“未诉”暂时展开成系统句，不能直接拿中间结果判断阴性错误。
function differentialFindings(value: Json, parent: "overview" | "westernDiagnosis", { recordText, caseState }: M03V2TcmReviewContext | M03V2WesternReviewContext): M03V2Finding[] {
  const section = record(value[parent]);
  if (!section || !recordText.trim()) return [];
  const lists = parent === "overview" ? ["tcmDiseaseDifferentials", "tcmDifferentials"] : ["differentials"];
  // 用同一个净化器预检鉴别行。只拿路径交还模型，丢弃净化出的句子。
  const denied = new Set<string>();
  if (caseState && lists.some(key => Array.isArray(section[key]) && section[key].length)) {
    const rows = Object.fromEntries(lists.map(key => [key, section[key]]));
    const draft = JSON.stringify({ stage: "diagnose", [parent]: rows });
    sanitizeUngroundedRedFlagNegations(`<!-- DIAGNOSIS_JSON_START -->\n${draft}\n<!-- DIAGNOSIS_JSON_END -->`, caseState, denied);
  }
  const targets: string[] = [];
  const problems: string[] = [];
  const check = (original: unknown, path: string, differential: boolean) => {
    if (typeof original !== "string" || !original.trim()) return;
    const grounded = unrecordedNegativesAsNotReported(original, recordText, { differential });
    const reasons = [
      ...(denied.has(path) || grounded !== original ? ["阴性陈述缺乏明确记录"] : []),
      ...(withoutDenialsOfRecordedFindings(original, recordText) !== original ? ["否定了病历已有表现"] : []),
      ...(unsupportedExamFinding(original, path, recordText) ? ["查体结果缺乏同方向记录"] : []),
    ];
    if (!reasons.length) return;
    targets.push(path);
    problems.push(`${path}（${reasons.join("、")}）`);
  };
  if (parent === "overview") {
    for (const field of ["tcmDiseaseRationale", "tcmDiagnosticRationale"]) check(section[field], `overview.${field}`, false);
  } else {
    check(record(section.primary)?.clinicalRationale, "westernDiagnosis.primary.clinicalRationale", false);
  }
  for (const key of lists) {
    const rows = section[key];
    if (!Array.isArray(rows)) continue;
    rows.forEach((item, i) => {
      for (const field of ["reason", "distinguishingPoints"]) {
        check(record(item)?.[field], `${parent}.${key}[${i}].${field}`, true);
      }
    });
  }
  return targets.length ? [{
    code: "differential_grounding", blocking: true, targets,
    fix: `逐项重写${problems.join("、")}。每项只用病历已写的阳性主症、部位、病程或检查，说明更支持哪一项判断。不要复述阴性或缺失的表现，也不要改成“未诉”。保持鉴别对象、行序和其余字段不变。`,
  }] : [];
}

export function m03V2TcmFindings(value: Json, context: M03V2TcmReviewContext): M03V2Finding[] {
  const findings: M03V2Finding[] = differentialFindings(value, "overview", context);
  const overview = record(value.overview) || {};
  const therapy = record(value.therapy) || {};
  const disease = text(overview.tcmDiseaseName).trim();
  const primary = text(overview.primarySyndrome).trim();
  // 对齐最终合同，先在尚能重写的原稿上发现格式或鉴别依据缺失。不能在这里替模型补病历事实。
  const basis = overview.primarySyndromeBasis;
  if (primary && overview.primarySyndromeResolution !== "unresolved" && (!Array.isArray(basis) ||
      !basis.length || basis.length > 8 || basis.some((item) => !text(item).trim() || text(item).length > 600))) {
    findings.push({ code: "syndrome_basis_shape", blocking: true, targets: ["overview.primarySyndromeBasis"],
      fix: 'primarySyndromeBasis 只写 1–8 个非空字符串，如 ["病历连续原文","另一段原文"]，不能写对象。只摘本例有记录的证据。' });
  }
  const discriminator = m03KeySyndromeDiscriminatorIssue({
    overview: { primarySyndrome: primary, primarySyndromeBasis: basis, tcmDiagnosticRationale: overview.tcmDiagnosticRationale },
    pathogenesis: { chain: records(record(value.pathogenesis)?.chain) },
  }, context.recordText);
  if (discriminator) {
    findings.push({ code: discriminator, blocking: true, targets: DISCRIMINATOR_TARGETS,
      fix: "本例已记录、区分主证与近似证型的关键原文（含汗出与否、脉象）须同时出现在 primarySyndromeBasis、tcmDiagnosticRationale 和病机节点 patientFact 或 syndromeEvidence。病历没写的不要补。" });
  }
  const secondaries = (Array.isArray(overview.secondarySyndromes) ? overview.secondarySyndromes : []).map(text).filter(Boolean);
  const principle = text(therapy.overallPrinciple).trim();
  const method = text(therapy.overallMethod);
  const reviewSettled = !context.lineageSelected && primary && overview.primarySyndromeResolution !== "unresolved";
  if (!principleWithinClosedSet(principle)) {
    findings.push({ code: "principle_outside_closed_set", blocking: true, targets: ["therapy.overallPrinciple"],
      fix: `therapy.overallPrinciple 写成了「${principle || "（空）"}」：只写一条国标治则术语，不带括号、不写治法内容，从这些里选：${v2TreatmentPrincipleTerms().join("、")}。` });
  } else if (reviewSettled) {
    const conflict = principleConflict(primary, secondaries, method, principle);
    if (conflict) findings.push({ code: "principle_direction_conflict", blocking: true, targets: ["therapy.overallPrinciple"],
      fix: `${conflict}。只复核 therapy.overallPrinciple，保持证名与治法不变。根据本例依据选一条一致的国标治则，不能为迁就治则另立兼证。可用治则为${v2TreatmentPrincipleTerms().join("、")}。` });
  }
  if (reviewSettled) findings.push(...rationaleCoverageFindings(text(overview.tcmDiagnosticRationale), context));
  if (!context.lineageSelected) {
    if (primary && !syndromeWithinClosedSet(primary)) {
      findings.push({ code: "syndrome_outside_closed_set", blocking: true, targets: SYNDROME_RENAME_TARGETS, knowledge: syndromeKnowledge(context, disease),
        fix: `overview.primarySyndrome「${primary}」不是规范证名：从【可用证名】选（教材证型里贴合本例的一行逐字用；只记录了主症时用中性证名）；不自造近义写法、不挂“倾向/可能”、不加括号、不并列两证。证名须落在上一稿已写的病位、病性之内；证名改了，辨证依据、总体病机与治法随之一致。` });
    }
    if (primary && !secondaries.length && syndromeWithinClosedSet(primary)) {
      const composite = supportedCompositeSyndrome(value, context.recordText);
      if (composite && syndromeWithinClosedSet(composite.name)) {
        findings.push({ code: "syndrome_group_alignment", blocking: true,
          targets: ["overview.primarySyndrome", "overview.tcmDiagnosticRationale"], proposedComposite: composite,
          fix: `病位、病性分组有相互印证的记录，请重读原文，判断「${primary}」是否遗漏另一组。仅在同一病机、已有依据足以支持且原治法与选方仍适用时，改用规范合称「${composite.name}」，辨证依据中分别引用主证依据原文及另一组所见（${[...new Set(composite.pairs.map(pair => pair.second))].join("、")}），解释两组表现。末句以“，故属${composite.name}。”收束。依据不足请保留原稿。不得更换病名、证据、治法或选方。`,
        });
      }
    }
    for (const secondary of secondaries) {
      if (!syndromeWithinClosedSet(secondary)) {
        findings.push({ code: "secondary_syndrome_outside_closed_set", blocking: true,
          targets: ["overview.secondarySyndromes", "overview.tcmDiagnosticRationale", "therapy.overallMethod"],
          fix: `兼证「${secondary}」不是规范证名：改用规范证名；够不上成组表现就不立兼证（secondarySyndromes 为空数组）。` });
      }
    }
  }
  const diseaseDifferentials = distinctNames(records(overview.tcmDiseaseDifferentials), "diseaseName", disease);
  // 旧谓词把能换成交付名的西医别名留给后续归一。v2 不改字，须在原稿复核时请模型核对。
  // 只认教材明列的对照，不因名称也在 ICD-10 中就否定国标或教材认可的中医病名。
  const westernRows = (Array.isArray(overview.tcmDiseaseDifferentials) ? overview.tcmDiseaseDifferentials : [])
    .flatMap((row, index) => {
      const name = text(record(row)?.diseaseName).trim();
      const base = name.replace(/[（(][^（）()]*[）)]$/u, "").trim();
      const mapped = !context.lineageSelected && base && textbookSectionDeliveryName(base) !== base;
      return name && (mapped || tcmDiseaseFieldHoldsWesternName(name)) ? [{ index, name }] : [];
    });
  if (diseaseDifferentials.length < 2) {
    const hints = context.differentialHints(disease).filter((name) => !diseaseDifferentials.includes(compact(name))).slice(0, 4);
    findings.push({ code: "disease_differentials_below_two", blocking: true, targets: ["overview.tcmDiseaseDifferentials", "overview.tcmDiseaseRationale"],
      fix: `中医病名鉴别（overview.tcmDiseaseDifferentials）只有 ${diseaseDifferentials.length} 项：写够 2–3 项与本病同一部位、主要表现相近的中医病名${hints.length ? `（教材鉴别病名：${hints.join("、")}）` : ""}，并在 tcmDiseaseRationale 里点明与其中一个的区分；${westernRows.length ? "保留其余合规的鉴别项" : "已有的鉴别项照抄"}。` });
  }
  const syndromeDifferentials = distinctNames(records(overview.tcmDifferentials), "syndrome", primary);
  if (syndromeDifferentials.length < 2) {
    findings.push({ code: "syndrome_differentials_below_two", blocking: true, targets: ["overview.tcmDifferentials"],
      fix: `证候鉴别（overview.tcmDifferentials）只有 ${syndromeDifferentials.length} 项：写够 2–3 项同病相近证型，区分要点只引本例记录的表现；已有的鉴别项照抄。` });
  }
  const diseaseIsWestern = Boolean(disease && tcmDiseaseFieldHoldsWesternName(disease));
  const westernInTcm = [...(diseaseIsWestern ? [disease] : []), ...westernRows.map(row => row.name)];
  if (westernInTcm.length > 0) {
    const candidates = (context.diseaseCandidates ?? []).filter((name) => name && !tcmDiseaseFieldHoldsWesternName(name)).slice(0, 4);
    findings.push({ code: "western_name_in_tcm_field", blocking: true,
      // 鉴别数已够且本病未错时，只允许换写错的原行。换病名时它的理由、区别、典型表现与下一步要一起重写。
      // 只有病名本身或疾病鉴别数量也需重做时，才开放整组，避免同一内容有两个填写位置。
      targets: diseaseIsWestern
        ? ["overview.tcmDiseaseName", "overview.tcmDiseaseRationale", "overview.tcmDiseaseDifferentials"]
        : diseaseDifferentials.length < 2
          ? ["overview.tcmDiseaseDifferentials"]
          : westernRows.map(row => `overview.tcmDiseaseDifferentials[${row.index}]`),
      fix: `中医病名或病名鉴别写了西医病名（${[...new Set(westernInTcm)].join("、")}）：改写中医病名（如带状疱疹写蛇串疮、荨麻疹写瘾疹），西医病名只写在西医诊断里${diseaseIsWestern && candidates.length ? `；本例教材病名候选：${candidates.join("、")}` : ""}。` });
  }
  if (METHOD_FILLER.test(method)) {
    findings.push({ code: "method_filler", blocking: true, targets: ["therapy.overallMethod"],
      fix: "therapy.overallMethod 只并列本例有依据的四字治法，用逗号分隔。去掉兼以、佐以、为主等套话，不能为了凑字数增加治法。" });
  }
  const mindInScope = signedScopeInvolvesMind({ overview: { primarySyndrome: primary, secondarySyndromes: secondaries, tcmDiseaseName: disease } }) ||
    mindSymptomsProminentInRecord(context.recordText, context.chiefComplaint, context.presentHistory);
  if (method && !mindInScope && withoutIncidentalSedationMethod(method, false) !== method) {
    findings.push({ code: "incidental_sedation_method", blocking: true, targets: ["therapy.overallMethod"],
      fix: `治法「${method}」写了安神一类的项，而本例心神、睡眠不是主症，证名也不涉及心神：去掉这一项（顺带的睡眠差留给开方阶段加减），治法只对应证名要素与主症。` });
  }
  const narratives = assertedTcmNarratives(value);
  const tongueClaims = context.tongueRecorded ? [] : assertedMatches(narratives, TONGUE_CLAIM);
  if (tongueClaims.length > 0) {
    findings.push({ code: "unrecorded_tongue_claim", blocking: true, targets: claimTargets(tongueClaims),
      fix: "病历没有记录舌象，上一稿却把舌象写成了依据：删去舌象相关的依据与推理，改用病历记录的表现；舌象未记录写进待核实。" });
  }
  const pulseClaims = context.pulseRecorded ? [] : assertedMatches(narratives, PULSE_CLAIM);
  if (pulseClaims.length > 0) {
    findings.push({ code: "unrecorded_pulse_claim", blocking: true, targets: claimTargets(pulseClaims),
      fix: "病历没有记录脉象，上一稿却把脉象写成了依据：删去脉象相关的依据与推理，改用病历记录的表现；脉象未记录写进待核实。" });
  }
  const signs = unrecordedSignClaims(narratives, context.recordText)
    .filter((item) => !(TONGUE_CLAIM.test(item.claim) && !context.tongueRecorded) && !(PULSE_CLAIM.test(item.claim) && !context.pulseRecorded));
  if (signs.length > 0) {
    findings.push({ code: "unrecorded_sign_claim", blocking: true, targets: claimTargets(signs),
      fix: `辨证依据、病机或引文里写了病历没有记录的表现（${[...new Set(signs.map((item) => item.claim))].slice(0, 6).join("、")}）：只写病历记录了的表现，病历没提到的不作依据（需要时写“未诉X”或列入待核实）。` });
  }
  const pathogenesis = record(value.pathogenesis);
  for (const [axis, key] of [["病位", "locationDifferentiation"], ["病性", "natureDifferentiation"]] as const) {
    const node = record(pathogenesis?.[key]);
    if (node?.resolution === "bounded" && !text(node.resolutionReason).trim()) {
      findings.push({ code: "bounded_axis_without_reason", blocking: false, targets: [`pathogenesis.${key}.resolutionReason`],
        fix: `${axis}定为 bounded 却没有写 resolutionReason：写明缺的是什么（≤30字）。` });
    }
  }
  if (overview.primarySyndromeResolution === "bounded" && !text(overview.primarySyndromeResolutionReason).trim()) {
    findings.push({ code: "bounded_axis_without_reason", blocking: false, targets: ["overview.primarySyndromeResolutionReason"],
      fix: "证候定为 bounded 却没有写 primarySyndromeResolutionReason：写明缺的是什么（≤30字）。" });
  }
  return findings;
}

// 西医半：主名的同义写法只动主名与候选首项。儿科病名、带证型可连同依据、候选与鉴别一起改。
// 支持事实、局限、检查建议与随访管理不在可改之列。
const WESTERN_NAME_TARGETS = ["westernDiagnosis.primary.name", "westernDiagnosis.candidates[0].name"] as const;
// 既往慢病未对照时只修主判断和候选首项。鉴别里待重新举证的单句由另一条发现单独点名。
const WESTERN_HISTORY_TARGETS = [
  ...WESTERN_NAME_TARGETS, "westernDiagnosis.primary.status", "westernDiagnosis.primary.confidence",
  "westernDiagnosis.primary.clinicalRationale", "westernDiagnosis.candidates[0].likelihood",
  "westernDiagnosis.candidates[0].keyEvidence", "westernDiagnosis.candidates[0].againstEvidence",
] as const;
const WESTERN_JUDGEMENT_TARGETS = [
  "westernDiagnosis.primary.name", "westernDiagnosis.primary.status", "westernDiagnosis.primary.confidence",
  "westernDiagnosis.primary.clinicalRationale", "westernDiagnosis.candidates", "westernDiagnosis.differentials",
] as const;

// 定向修订不带主生成的 schema。只提示这次能改的枚举，不能靠放宽校验收下越界答案。
function westernRevisionChoices(targets: readonly string[]): string {
  const fields = [
    targets.includes("westernDiagnosis.primary.status") && `status 只用${WESTERN_DIAGNOSIS_STATUSES.join("/")}`,
    targets.includes("westernDiagnosis.primary.confidence") && `confidence 只用${CLINICAL_CONFIDENCE_LEVELS.join("/")}`,
    (targets.includes("westernDiagnosis.candidates") || targets.includes("westernDiagnosis.candidates[0].likelihood")) &&
      `likelihood 只用${CLINICAL_CONFIDENCE_LEVELS.join("/")}`,
  ].filter(Boolean);
  return fields.length ? fields.join("，") + "。" : "";
}

export function m03V2WesternFindings(value: Json, context: M03V2WesternReviewContext): M03V2Finding[] {
  const findings: M03V2Finding[] = differentialFindings(value, "westernDiagnosis", context);
  const western = record(value.westernDiagnosis);
  const primary = record(western?.primary);
  const name = text(primary?.name).trim();
  if (!name) return findings;
  const basis = text(primary?.clinicalRationale);
  if (basis.trim() && context.recordText.trim()) {
    const projected = westernBasisProjection(deliveredWesternDiagnosisName(name, primary?.coding), basis, context.recordText, context.ageYears);
    // 与最终交付比较，不能把服务端推导的文字反过来当成模型原文，也不能据此授权更改病名和编码。
    if (compact(projected.basis) !== compact(basis)) {
      findings.push({ code: "western_basis_projection", blocking: true, targets: ["westernDiagnosis.primary.clinicalRationale"],
        fix: "核对西医诊断依据的检查出处、病程与结论确定程度。先写本次主诉和原始记录支持的客观所见，再说明判断。待核实项只作建议，不当作已有结果。不要讨论命名规则或以舌脉作西医依据。" });
    }
  }
  const preferred = preferredWesternNameForm(name);
  if (preferred !== name) {
    findings.push({ code: "western_name_variant", blocking: true, targets: WESTERN_NAME_TARGETS,
      fix: `本次交付约定的同义名称是「${preferred}」。请统一 primary 与 candidates 首项，保持原诊断、证据和待查状态。` });
  }
  if (typeof context.ageYears === "number" && context.ageYears >= 18 && pediatricOnlyWesternName(name)) {
    findings.push({ code: "pediatric_name_in_adult", blocking: true, targets: WESTERN_JUDGEMENT_TARGETS,
      fix: `成人写了儿科专用病名「${name}」：成人反复感冒而本次没有急性感染时，写本次主要不适＋待查（如“乏力待查”），依据里写明反复感冒史与需要的检查；本次确有急性感染时写该次感染的病名。candidates 首项与 primary.name 逐字相同。` });
  }
  if (/证$|证型/u.test(name)) {
    findings.push({ code: "tcm_term_in_western_name", blocking: true, targets: WESTERN_JUDGEMENT_TARGETS,
      fix: `西医诊断名「${name}」带了中医证型：只写纯现代医学诊断。candidates 首项与 primary.name 逐字相同。` });
  }
  const stated = context.historyStated;
  if (stated) {
    const westernCore = compact(stated.western).replace(/(?:病|症)$/u, "");
    const mentioned = compact(`${name}${text(primary?.clinicalRationale)}`).includes(westernCore);
    if (!mentioned && westernCore.length >= 2 && (symptomLevelWesternName(name) || /待查$/u.test(name))) {
      findings.push({ code: "chronic_history_unlinked", blocking: true, targets: WESTERN_HISTORY_TARGETS,
        fix: `既往史「${stated.quote}」记载的${stated.western}是本次主诉「${stated.chiefSymptom}」的常见原因（教材「${stated.disease}」），上一稿的病名与依据都没有对照它：判断本次能否由${stated.western}解释——能解释时病名写该病（或该病的本次发作），依据交代既往史与本次表现；不能解释时，依据里说明为何不是。candidates 首项与 primary.name 逐字相同。` });
    }
  }
  return findings;
}

/** 病历（含舌象、脉象栏）有没有舌象、脉象所见；「舌象：未查」「脉象难配合」不算。与上面判断「断言了舌脉」用同一组写法。 */
export function recordMentionsTongue(recordText: string): boolean { return TONGUE_CLAIM.test(recordText); }
export function recordMentionsPulse(recordText: string): boolean { return PULSE_CLAIM.test(recordText); }

/** 本病教材各证型行（同名只留第一行），至多 12 行：证名｜治法｜代表方。 */
function textbookSyndromeRowLines(diseaseName: string): string[] {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const row of textbookFormulaRowsForDisease(diseaseName)) {
    if (!row.syndromeName || seen.has(row.syndromeName)) continue;
    seen.add(row.syndromeName);
    lines.push(`${row.syndromeName}｜治法：${row.therapy}｜代表方：${textbookFormulaLabel(row)}`);
    if (lines.length >= 12) break;
  }
  return lines;
}

export function buildM03V2TcmReviewContext(caseState: CaseState, presentHistory: string, knowledge: { diseaseCandidates?: readonly string[] } = {}): M03V2TcmReviewContext {
  const recordText = clinicalGroundingText(caseState);
  const fields = `${recordText}\n${typeof caseState.tongue === "string" ? caseState.tongue : ""}\n${typeof caseState.pulse === "string" ? caseState.pulse : ""}`;
  return {
    recordText,
    caseState,
    chiefComplaint: caseState.chiefComplaint || "",
    presentHistory,
    tongueRecorded: hasObtainedTongueFinding(caseState) || recordMentionsTongue(fields),
    pulseRecorded: hasObtainedPulseFinding(caseState) || recordMentionsPulse(fields),
    lineageSelected: getLineageCard(caseState.tcmLineagePreference).code !== "unrestricted",
    differentialHints: (diseaseName: string) => textbookDiseaseDifferentialNames(diseaseName),
    syndromeRows: (diseaseName: string) => diseaseName ? textbookSyndromeRowLines(diseaseName) : [],
    diseaseCandidates: knowledge.diseaseCandidates ?? [],
  };
}

export function buildM03V2WesternReviewContext(westernState: CaseState, historyStated?: HistoryStatedTextbookDisease): M03V2WesternReviewContext {
  return {
    recordText: clinicalGroundingText(westernState),
    caseState: westernState,
    ageYears: typeof westernState.patient?.age === "number" ? westernState.patient.age : undefined,
    ...(historyStated ? { historyStated } : {}),
  };
}

function blockingCodes(findings: readonly M03V2Finding[]): string[] {
  // 同一种接地问题可同时落在多行。允许修好其中一部分，不能把问题移到原本正确的行。
  return findings.filter((item) => item.blocking).flatMap(item => item.code === "differential_grounding"
    ? item.targets.map(path => `${item.code}:${path}`) : [item.code]);
}

/**
 * 修订采用条件里看问题的那一条：阻断性问题条数变少，且没有出现上一稿没有的问题种类。否则交付原稿。
 * 完整的采用条件见 m03-v2-revision.ts scopedRevisionVerdict（另要求改动都在可改字段之内、下发 schema 没有新增违规）。
 */
export function acceptM03V2Redraw(before: readonly Pick<M03V2Finding, "code" | "blocking">[], after: readonly Pick<M03V2Finding, "code" | "blocking">[]): boolean {
  const codes = (findings: readonly Pick<M03V2Finding, "code" | "blocking">[]) => findings.filter((item) => item.blocking).map((item) => item.code);
  return blockingFindingsImproved(codes(before), codes(after)) === "ok";
}

/** 修订稿只含可改字段：证名连同依据、病机、鉴别一起改时约 600 token，其余多为几十 token。 */
const REVISION_MAX_TOKENS = 1_600;

function parseRevisionReply(raw: string): Json | undefined {
  const parsed = sanitizeAndParseModelJson(raw, { allowTrimExtraClosers: true });
  return parsed.ok ? record(parsed.value) : undefined;
}

/** 西医半：主名改了以后，候选首项要跟着主名（上一稿两者相同时）。修订稿只改了主名、没带候选首项的不采用。 */
function westernFirstCandidateFollowsPrimary(before: Json, after: Json): boolean {
  const names = (value: Json) => {
    const western = record(value.westernDiagnosis);
    return { primary: text(record(western?.primary)?.name).trim(), first: text(records(western?.candidates)[0]?.name).trim() };
  };
  const was = names(before);
  const now = names(after);
  if (!was.first || was.first !== was.primary || now.primary === was.primary) return true;
  return now.first === now.primary;
}

function compositeRevisionConsistent(before: Json, after: Json, proposed: NonNullable<ReturnType<typeof supportedCompositeSyndrome>>): boolean {
  const left = record(before.overview);
  const right = record(after.overview);
  if (!left || !right) return false;
  if (left.primarySyndrome === right.primarySyndrome) return left.tcmDiagnosticRationale === right.tcmDiagnosticRationale;
  if (right.primarySyndrome !== proposed.name || records(right.tcmDifferentials).some(row => row.syndrome === proposed.name)) return false;
  const rationale = text(right.tcmDiagnosticRationale);
  const cited = (sign: string) => rationale.includes(sign) && recordedFindingReading(rationale, sign) === "affirmed";
  return !rationale.includes(text(left.primarySyndrome)) && rationale.trim().endsWith(`，故属${proposed.name}。`)
    && rationaleAffirmsComposite(rationale, proposed.name)
    && proposed.pairs.some(({ first, second }) => cited(first) && cited(second));
}

async function reviewHalf(
  half: "tcm" | "western",
  content: string,
  parse: (raw: string) => Json | undefined,
  findingsOf: (value: Json) => M03V2Finding[],
  recordText: string,
  io: M03V2RevisionIO | undefined,
  consistent: (before: Json, after: Json) => boolean = () => true,
): Promise<string> {
  const value = parse(content);
  if (!value) return content;
  const before = findingsOf(value);
  const blocking = blockingCodes(before);
  const startedAt = Date.now();
  if (blocking.length === 0 || !io) {
    // 无需修订的稿也可能是多次生成中选出的那一份。首次核对才记来源，
    // 避免二次核对把已经并回修订的稿误记成另一份原稿。
    if (io) recordModelAdoption(half, value);
    console.info("[tcm-cdss:telemetry] m03_v2_review", { half, findings: before.map((item) => item.code), revised: false });
    return content;
  }
  // 可改字段 = 各条发现的可改字段之并；修订稿里这些路径之外的内容不读。
  const targets = [...new Set(before.flatMap((item) => item.targets))];
  const groundingTargets = [...new Set(before.filter((item) => item.code === "differential_grounding" || item.code === "western_basis_projection")
    .flatMap((item) => item.targets))];
  const messages = buildScopedRevisionMessages({
    recordText,
    draft: value,
    groundingTargets,
    problems: before.filter((item) => item.blocking).map((item) => item.fix),
    minor: before.filter((item) => !item.blocking).map((item) => item.fix),
    targets,
    knowledge: [...new Set([...before.map((item) => item.knowledge || ""),
      half === "western" ? westernRevisionChoices(targets) : ""].filter(Boolean))].join("\n"),
  });
  const reply = await io.request(messages, { maxTokens: REVISION_MAX_TOKENS }).catch(() => undefined);
  const patch = reply ? parseRevisionReply(reply) : undefined;
  let outcome: string = reply ? (patch ? "" : "unparseable_reply") : "no_reply";
  let remaining: string[] | null = null;
  let adopted: { content: string; applied: string[]; changed: number } | undefined;
  if (patch) {
    const { merged, applied } = mergeScopedPatch(value, patch, targets);
    const mergedText = JSON.stringify(merged);
    const baseCheck = io.check(JSON.stringify(value));
    const mergedCheck = applied.length > 0 ? io.check(mergedText) : undefined;
    // 校验可能做确定性规范化（如数组截到上限）：以规范化后的稿子为准再比一次，保证交付稿的非目标字段与上一稿逐叶相同。
    const finalValue = mergedCheck && mergedCheck.content !== mergedText ? parse(mergedCheck.content) : merged;
    const changed = finalValue ? changedLeafPaths(value, finalValue) : ["(unparseable)"];
    const after = finalValue ? findingsOf(finalValue) : before;
    remaining = blockingCodes(after);
    const verdict = scopedRevisionVerdict({
      changed,
      targets,
      violationsBefore: baseCheck?.violations ?? [],
      violationsAfter: mergedCheck ? mergedCheck.violations : changed.length > 0 ? ["/:unchecked"] : [],
      blockingBefore: blocking,
      blockingAfter: remaining,
    });
    outcome = verdict.accepted && finalValue && !consistent(value, finalValue) ? "inconsistent_after_merge" : verdict.reason;
    const proposed = before.find(item => item.proposedComposite)?.proposedComposite;
    if (outcome === "ok" && proposed && (!finalValue || !compositeRevisionConsistent(value, finalValue, proposed))) outcome = "composite_not_supported";
    if (verdict.accepted && finalValue && !hasGroundingText(finalValue, groundingTargets)) outcome = "missing_grounding_text";
    if (outcome === "ok" && mergedCheck) adopted = { content: mergedCheck.content, applied, changed: changed.length };
  }
  // 离线回执：采用稿的底稿就是上一稿（摘要与主生成原文对得上）；按字段修订被采用时另记改了哪些字段。
  recordModelAdoption(half, value, adopted?.applied, adopted ? reply : undefined);
  console.info("[tcm-cdss:telemetry] m03_v2_review", {
    half,
    findings: before.map((item) => item.code),
    revised: Boolean(reply),
    targets,
    outcome,
    remaining,
    accepted: Boolean(adopted),
    ...(adopted ? { appliedTargets: adopted.applied, changedLeaves: adopted.changed } : {}),
    requestChars: messages.system.length + messages.user.length,
    durationMs: Date.now() - startedAt,
  });
  return adopted ? adopted.content : content;
}

export function reviewM03V2TcmHalf(content: string, context: M03V2TcmReviewContext, io?: M03V2RevisionIO): Promise<string> {
  return reviewHalf("tcm", content, parseTcmHalf, (value) => m03V2TcmFindings(value, context), context.recordText, io);
}

export function reviewM03V2WesternHalf(content: string, context: M03V2WesternReviewContext, io?: M03V2RevisionIO): Promise<string> {
  return reviewHalf("western", content, (raw) => parseM03WesternHalf(raw).value, (value) => m03V2WesternFindings(value, context), context.recordText, io,
    westernFirstCandidateFollowsPrimary);
}
