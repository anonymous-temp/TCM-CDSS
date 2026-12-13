import "server-only";

/**
 * v2 辨证阶段「检得出、改不了的，交还模型重写一次」（2026-12-13 重做阶段四，设计 DESIGN.md 第四个去处）。
 *
 * v1 在模型写完之后由代码改：证名改成教材名、治则重算、补鉴别、删安神治法、删依据里病历没有的说法、把成人「反复上呼吸道感染」改名……
 * v2 不动模型的字。这里只做两件事：
 *   1. 确定性地找出问题（闭集外的治则与证名、病名/证候鉴别不足两项、中医病名栏写了西医病名、顺带失眠写了安神治法、
 *      病历没有的舌脉与寒热体征被当作依据；西医半的成人用儿科病名、既往确诊慢病未与本次主诉对照）；
 *   2. 有阻断性问题时，把问题清单与上一稿一起交还同一模型，请它重写这一半一次。重写稿的阻断性问题更少、且没有新增种类才采用，
 *      否则交付原稿。采用的稿子同样是模型原文，后面的合同、安全核与签名照常执行。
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
import { withoutIncidentalSedationMethod } from "./delivered-surface";
import { mindSymptomsProminentInRecord, signedScopeInvolvesMind } from "./incidental-sleep-modification";
import { pediatricOnlyWesternName } from "./recorded-test-claims";
import { symptomLevelWesternName } from "./western-symptom-name.server";
import { preferredWesternNameForm } from "./western-name-preference";
import { clinicalGroundingText, hasObtainedPulseFinding, hasObtainedTongueFinding, recordMentionPolarityAt } from "./diagnosis-safety";
import { PULSE_VESSEL_NOUN_LOOKBEHIND_SOURCE } from "./clinical-state";
import reviewVocabulary from "../data/m03-v2-review-vocabulary.source.json" with { type: "json" };
import type { CaseState } from "./diagnosis-types";
import type { HistoryStatedTextbookDisease } from "./history-stated-textbook-disease";
import { textbookDiseaseDifferentialNames } from "./tcm-textbook-syndromes";
import { getLineageCard } from "./tcm-lineages";
import coldHeatSigns from "../data/tcm-cold-heat-signs.source.json" with { type: "json" };

export type M03V2Finding = { code: string; blocking: boolean; fix: string };

export type M03V2TcmReviewContext = {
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
};

export type M03V2WesternReviewContext = {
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

/** 模型写的叙述与引文里「断言本例有」的那些段：辨证依据、总体病机、主证依据、病位病性依据、病机节点。鉴别栏讲的是别的病，不看。 */
function assertedTcmNarratives(value: Json): string[] {
  const overview = record(value.overview);
  const pathogenesis = record(value.pathogenesis);
  const location = record(pathogenesis?.locationDifferentiation);
  const nature = record(pathogenesis?.natureDifferentiation);
  return [
    text(overview?.tcmDiagnosticRationale),
    text(overview?.overallPathogenesis),
    ...(Array.isArray(overview?.primarySyndromeBasis) ? overview!.primarySyndromeBasis.map(text) : []),
    ...records(location?.details).map((item) => text(item.basis)),
    text(nature?.basis),
    ...records(pathogenesis?.chain).flatMap((node) => [text(node.patientFact), text(node.syndromeEvidence)]),
  ].filter(Boolean);
}

// 写法闭集在 src/data/m03-v2-review-vocabulary.source.json（带依据与出处）。
const NEGATED_BEFORE = new RegExp(reviewVocabulary.entries.negationBeforeClaim.pattern, "u");
const NOT_ASSERTED_CLAUSE = new RegExp(reviewVocabulary.entries.nonAssertedClause.pattern, "u");

function assertedMatches(narratives: readonly string[], pattern: RegExp): string[] {
  const out: string[] = [];
  for (const narrative of narratives) {
    for (const clause of narrative.split(/[，,。；;\n]/u)) {
      if (!clause || NOT_ASSERTED_CLAUSE.test(clause)) continue;
      for (const match of clause.matchAll(new RegExp(pattern.source, "gu"))) {
        const before = clause.slice(0, match.index ?? 0);
        if (NEGATED_BEFORE.test(before)) continue;
        out.push(match[0]);
      }
    }
  }
  return out;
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

type SignDimension = { dimension: string; cold: string; heat: string };
const SIGN_DIMENSIONS = (coldHeatSigns as { dimensions: SignDimension[] }).dimensions.filter((item) => item.dimension !== "局部");

function unrecordedSignClaims(narratives: readonly string[], recordText: string): string[] {
  const found = new Set<string>();
  for (const dimension of SIGN_DIMENSIONS) {
    for (const pole of ["cold", "heat"] as const) {
      const source = dimension[pole];
      if (!source) continue;
      const pattern = new RegExp(source, "u");
      const claims = assertedMatches(narratives, pattern);
      if (claims.length === 0) continue;
      if (recordAffirms(recordText, pattern)) continue;
      if (pole === "heat" && dimension.dimension === "寒热感" && recordedFever(recordText)) continue;
      for (const claim of claims) found.add(claim);
    }
  }
  return [...found];
}

function distinctNames(items: readonly Json[], key: string, except: string): string[] {
  const own = compact(except);
  return [...new Set(items.map((item) => compact(text(item[key]))).filter((name) => name && name !== own))];
}

export function m03V2TcmFindings(value: Json, context: M03V2TcmReviewContext): M03V2Finding[] {
  const findings: M03V2Finding[] = [];
  const overview = record(value.overview) || {};
  const therapy = record(value.therapy) || {};
  const disease = text(overview.tcmDiseaseName).trim();
  const primary = text(overview.primarySyndrome).trim();
  // 对齐最终合同，先在尚能重写的原稿上发现格式或鉴别依据缺失。不能在这里替模型补病历事实。
  const basis = overview.primarySyndromeBasis;
  if (primary && overview.primarySyndromeResolution !== "unresolved" && (!Array.isArray(basis) ||
      !basis.length || basis.length > 8 || basis.some((item) => !text(item).trim() || text(item).length > 600))) {
    findings.push({ code: "syndrome_basis_shape", blocking: true,
      fix: 'primarySyndromeBasis 只写 1–8 个非空字符串，如 ["病历连续原文","另一段原文"]，不能写对象。只摘本例有记录的证据。' });
  }
  const discriminator = m03KeySyndromeDiscriminatorIssue({
    overview: { primarySyndrome: primary, primarySyndromeBasis: basis, tcmDiagnosticRationale: overview.tcmDiagnosticRationale },
    pathogenesis: { chain: records(record(value.pathogenesis)?.chain) },
  }, context.recordText);
  if (discriminator) {
    findings.push({ code: discriminator, blocking: true,
      fix: "本例已记录、区分主证与近似证型的关键原文（含汗出与否、脉象）须同时出现在 primarySyndromeBasis、tcmDiagnosticRationale 和病机节点 patientFact 或 syndromeEvidence。病历没写的不要补。" });
  }
  const secondaries = (Array.isArray(overview.secondarySyndromes) ? overview.secondarySyndromes : []).map(text).filter(Boolean);
  const principle = text(therapy.overallPrinciple).trim();
  if (!principleWithinClosedSet(principle)) {
    findings.push({ code: "principle_outside_closed_set", blocking: true,
      fix: `therapy.overallPrinciple 写成了「${principle || "（空）"}」：只写一条国标治则术语，不带括号、不写治法内容，从这些里选：${v2TreatmentPrincipleTerms().join("、")}。` });
  }
  if (!context.lineageSelected) {
    if (primary && !syndromeWithinClosedSet(primary)) {
      findings.push({ code: "syndrome_outside_closed_set", blocking: true,
        fix: `overview.primarySyndrome「${primary}」不是规范证名：从【可用证名】选（教材候选里贴合本例的一行逐字用；只记录了主症时用中性证名）；不自造近义写法、不挂“倾向/可能”、不加括号、不并列两证。证名改了，辨证依据、病机与治法随之一致。` });
    }
    for (const secondary of secondaries) {
      if (!syndromeWithinClosedSet(secondary)) {
        findings.push({ code: "secondary_syndrome_outside_closed_set", blocking: true,
          fix: `兼证「${secondary}」不是规范证名：改用规范证名；够不上成组表现就不立兼证（secondarySyndromes 为空数组）。` });
      }
    }
  }
  const diseaseDifferentials = distinctNames(records(overview.tcmDiseaseDifferentials), "diseaseName", disease);
  if (diseaseDifferentials.length < 2) {
    const hints = context.differentialHints(disease).filter((name) => !diseaseDifferentials.includes(compact(name))).slice(0, 4);
    findings.push({ code: "disease_differentials_below_two", blocking: true,
      fix: `中医病名鉴别（overview.tcmDiseaseDifferentials）只有 ${diseaseDifferentials.length} 项：写够 2–3 项与本病同一部位、主要表现相近的中医病名${hints.length ? `（教材鉴别病名：${hints.join("、")}）` : ""}，并在 tcmDiseaseRationale 里点明与其中一个的区分。` });
  }
  const syndromeDifferentials = distinctNames(records(overview.tcmDifferentials), "syndrome", primary);
  if (syndromeDifferentials.length < 2) {
    findings.push({ code: "syndrome_differentials_below_two", blocking: true,
      fix: `证候鉴别（overview.tcmDifferentials）只有 ${syndromeDifferentials.length} 项：写够 2–3 项同病相近证型，区分要点只引本例记录的表现。` });
  }
  const westernInTcm = [disease, ...records(overview.tcmDiseaseDifferentials).map((item) => text(item.diseaseName))]
    .filter((name) => name && tcmDiseaseFieldHoldsWesternName(name));
  if (westernInTcm.length > 0) {
    findings.push({ code: "western_name_in_tcm_field", blocking: true,
      fix: `中医病名或病名鉴别写了西医病名（${[...new Set(westernInTcm)].join("、")}）：改写中医病名（如带状疱疹写蛇串疮、荨麻疹写瘾疹），西医病名只写在西医诊断里。` });
  }
  const method = text(therapy.overallMethod);
  if (METHOD_FILLER.test(method)) {
    findings.push({ code: "method_filler", blocking: true,
      fix: "therapy.overallMethod 只并列本例有依据的四字治法，用逗号分隔。去掉兼以、佐以、为主等套话，不能为了凑字数增加治法。" });
  }
  const mindInScope = signedScopeInvolvesMind({ overview: { primarySyndrome: primary, secondarySyndromes: secondaries, tcmDiseaseName: disease } }) ||
    mindSymptomsProminentInRecord(context.recordText, context.chiefComplaint, context.presentHistory);
  if (method && !mindInScope && withoutIncidentalSedationMethod(method, false) !== method) {
    findings.push({ code: "incidental_sedation_method", blocking: true,
      fix: `治法「${method}」写了安神一类的项，而本例心神、睡眠不是主症，证名也不涉及心神：去掉这一项（顺带的睡眠差留给开方阶段加减），治法只对应证名要素与主症。` });
  }
  const narratives = assertedTcmNarratives(value);
  if (!context.tongueRecorded && assertedMatches(narratives, TONGUE_CLAIM).length > 0) {
    findings.push({ code: "unrecorded_tongue_claim", blocking: true,
      fix: "病历没有记录舌象，上一稿却把舌象写成了依据：删去舌象相关的依据与推理，改用病历记录的表现；舌象未记录写进待核实。" });
  }
  if (!context.pulseRecorded && assertedMatches(narratives, PULSE_CLAIM).length > 0) {
    findings.push({ code: "unrecorded_pulse_claim", blocking: true,
      fix: "病历没有记录脉象，上一稿却把脉象写成了依据：删去脉象相关的依据与推理，改用病历记录的表现；脉象未记录写进待核实。" });
  }
  const signs = unrecordedSignClaims(narratives, context.recordText)
    .filter((claim) => !(TONGUE_CLAIM.test(claim) && !context.tongueRecorded) && !(PULSE_CLAIM.test(claim) && !context.pulseRecorded));
  if (signs.length > 0) {
    findings.push({ code: "unrecorded_sign_claim", blocking: true,
      fix: `辨证依据、病机或引文里写了病历没有记录的表现（${signs.slice(0, 6).join("、")}）：只写病历记录了的表现，病历没提到的不作依据（需要时写“未诉X”或列入待核实）。` });
  }
  const pathogenesis = record(value.pathogenesis);
  for (const [axis, key] of [["病位", "locationDifferentiation"], ["病性", "natureDifferentiation"]] as const) {
    const node = record(pathogenesis?.[key]);
    if (node?.resolution === "bounded" && !text(node.resolutionReason).trim()) {
      findings.push({ code: "bounded_axis_without_reason", blocking: false,
        fix: `${axis}定为 bounded 却没有写 resolutionReason：写明缺的是什么（≤30字）。` });
    }
  }
  if (overview.primarySyndromeResolution === "bounded" && !text(overview.primarySyndromeResolutionReason).trim()) {
    findings.push({ code: "bounded_axis_without_reason", blocking: false,
      fix: "证候定为 bounded 却没有写 primarySyndromeResolutionReason：写明缺的是什么（≤30字）。" });
  }
  return findings;
}

export function m03V2WesternFindings(value: Json, context: M03V2WesternReviewContext): M03V2Finding[] {
  const findings: M03V2Finding[] = [];
  const western = record(value.westernDiagnosis);
  const primary = record(western?.primary);
  const name = text(primary?.name).trim();
  if (!name) return findings;
  const preferred = preferredWesternNameForm(name);
  if (preferred !== name) {
    findings.push({ code: "western_name_variant", blocking: true,
      fix: `本次交付约定的同义名称是「${preferred}」。请统一 primary 与 candidates 首项，保持原诊断、证据和待查状态。` });
  }
  if (typeof context.ageYears === "number" && context.ageYears >= 18 && pediatricOnlyWesternName(name)) {
    findings.push({ code: "pediatric_name_in_adult", blocking: true,
      fix: `成人写了儿科专用病名「${name}」：成人反复感冒而本次没有急性感染时，写本次主要不适＋待查（如“乏力待查”），依据里写明反复感冒史与需要的检查；本次确有急性感染时写该次感染的病名。` });
  }
  if (/证$|证型/u.test(name)) {
    findings.push({ code: "tcm_term_in_western_name", blocking: true,
      fix: `西医诊断名「${name}」带了中医证型：只写纯现代医学诊断。` });
  }
  const stated = context.historyStated;
  if (stated) {
    const westernCore = compact(stated.western).replace(/(?:病|症)$/u, "");
    const mentioned = compact(`${name}${text(primary?.clinicalRationale)}`).includes(westernCore);
    if (!mentioned && westernCore.length >= 2 && (symptomLevelWesternName(name) || /待查$/u.test(name))) {
      findings.push({ code: "chronic_history_unlinked", blocking: true,
        fix: `既往史「${stated.quote}」记载的${stated.western}是本次主诉「${stated.chiefSymptom}」的常见原因（教材「${stated.disease}」），上一稿的病名与依据都没有对照它：判断本次能否由${stated.western}解释——能解释时病名写该病（或该病的本次发作），依据交代既往史与本次表现；不能解释时，依据里说明为何不是。` });
    }
  }
  return findings;
}

/** 病历（含舌象、脉象栏）有没有舌象、脉象所见；「舌象：未查」「脉象难配合」不算。与上面判断「断言了舌脉」用同一组写法。 */
export function recordMentionsTongue(recordText: string): boolean { return TONGUE_CLAIM.test(recordText); }
export function recordMentionsPulse(recordText: string): boolean { return PULSE_CLAIM.test(recordText); }

export function buildM03V2TcmReviewContext(caseState: CaseState, presentHistory: string): M03V2TcmReviewContext {
  const recordText = clinicalGroundingText(caseState);
  const fields = `${recordText}\n${typeof caseState.tongue === "string" ? caseState.tongue : ""}\n${typeof caseState.pulse === "string" ? caseState.pulse : ""}`;
  return {
    recordText,
    chiefComplaint: caseState.chiefComplaint || "",
    presentHistory,
    tongueRecorded: hasObtainedTongueFinding(caseState) || recordMentionsTongue(fields),
    pulseRecorded: hasObtainedPulseFinding(caseState) || recordMentionsPulse(fields),
    lineageSelected: getLineageCard(caseState.tcmLineagePreference).code !== "unrestricted",
    differentialHints: (diseaseName: string) => textbookDiseaseDifferentialNames(diseaseName),
  };
}

export function buildM03V2WesternReviewContext(westernState: CaseState, historyStated?: HistoryStatedTextbookDisease): M03V2WesternReviewContext {
  return {
    recordText: clinicalGroundingText(westernState),
    ageYears: typeof westernState.patient?.age === "number" ? westernState.patient.age : undefined,
    ...(historyStated ? { historyStated } : {}),
  };
}

function redrawInstruction(findings: readonly M03V2Finding[], previous: string): string {
  const blocking = findings.filter((item) => item.blocking);
  const minor = findings.filter((item) => !item.blocking);
  return [
    "【服务端核对：请按以下几点把本半重写一次】",
    "上一稿（附在最后）有下面这些问题。只改与这些问题有关的字段，其余内容照上一稿逐字保留，不要借机改动已经正确的判断：",
    ...blocking.map((item, index) => `${index + 1}. ${item.fix}`),
    ...(minor.length ? ["另请顺带：", ...minor.map((item) => `- ${item.fix}`)] : []),
    "只输出重写后的完整 JSON 对象。",
    `上一稿：${previous.trim()}`,
  ].join("\n");
}

function blockingCodes(findings: readonly M03V2Finding[]): string[] {
  return findings.filter((item) => item.blocking).map((item) => item.code);
}

/**
 * 重写稿采用条件：阻断性问题条数变少，且没有出现上一稿没有的问题种类。否则交付原稿（同样是模型原文）。
 */
export function acceptM03V2Redraw(before: readonly M03V2Finding[], after: readonly M03V2Finding[]): boolean {
  const beforeCodes = blockingCodes(before);
  const afterCodes = blockingCodes(after);
  if (afterCodes.length >= beforeCodes.length) return false;
  for (const code of afterCodes) {
    const index = beforeCodes.indexOf(code);
    if (index < 0) return false;
    beforeCodes.splice(index, 1);
  }
  return true;
}

async function reviewHalf(
  half: "tcm" | "western",
  content: string,
  parse: (raw: string) => Json | undefined,
  findingsOf: (value: Json) => M03V2Finding[],
  redraw: ((instruction: string) => Promise<string | undefined>) | undefined,
): Promise<string> {
  const value = parse(content);
  if (!value) return content;
  const before = findingsOf(value);
  const blocking = blockingCodes(before);
  const startedAt = Date.now();
  if (blocking.length === 0 || !redraw) {
    console.info("[tcm-cdss:telemetry] m03_v2_review", { half, findings: before.map((item) => item.code), redrawn: false });
    return content;
  }
  const redrawn = await redraw(redrawInstruction(before, content)).catch(() => undefined);
  const redrawnValue = redrawn ? parse(redrawn) : undefined;
  const after = redrawnValue ? findingsOf(redrawnValue) : undefined;
  const accepted = Boolean(redrawn && after && acceptM03V2Redraw(before, after));
  recordModelAdoption(half, accepted ? redrawnValue : value);
  console.info("[tcm-cdss:telemetry] m03_v2_review", {
    half,
    findings: before.map((item) => item.code),
    redrawn: Boolean(redrawn),
    remaining: after ? blockingCodes(after) : null,
    accepted,
    durationMs: Date.now() - startedAt,
  });
  return accepted ? redrawn! : content;
}

export function reviewM03V2TcmHalf(content: string, context: M03V2TcmReviewContext, redraw?: (instruction: string) => Promise<string | undefined>): Promise<string> {
  return reviewHalf("tcm", content, parseTcmHalf, (value) => m03V2TcmFindings(value, context), redraw);
}

export function reviewM03V2WesternHalf(content: string, context: M03V2WesternReviewContext, redraw?: (instruction: string) => Promise<string | undefined>): Promise<string> {
  return reviewHalf("western", content, (raw) => parseM03WesternHalf(raw).value, (value) => m03V2WesternFindings(value, context), redraw);
}
