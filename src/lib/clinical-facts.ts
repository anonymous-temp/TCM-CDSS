import { alignQuoteToSource } from "./source-quote-alignment";
import type { DiscriminatorScreen } from "./redflag-discriminators";
import type { ClinicalStateStatus } from "./clinical-state";
import { clinicalClausePolarity, clinicalEventTemporalScopeAt } from "./clinical-polarity";
import { CARDIAC_PAIN_COMPOSITION_SOURCE, cueGovernedByLocalNegation } from "./cardiac-pain-lexicon";
import redFlagTriageJson from "../data/redflag-triage-lexicon.json" with { type: "json" };

/**
 * 结构化临床语义分诊层。
 *
 * 目标:本模块用 LLM 作**受约束的追加语义发现器**,同时判断事实极性和处置紧急度。
 * 它可以发现口语化风险并提出优先复核/澄清，但不能单独拥有硬红旗门权；硬门只由确定性规则或
 * 已校验生命体征触发。语义层不可用时，确定性层仍独立工作。
 *
 * 四护栏:
 *  1. schema reject —— 严格校验结构/枚举,任一非法条目使整份结果失效并进入受限修复。
 *  2. 原文 grounding —— 每条 finding 必须给出**原文逐字片段(quote)**且该片段确在输入文本中,否则丢弃
 *     (杜绝 LLM 凭空造红旗 → 假阳性)。
 *  3. 双轴纪律 —— status 描述事实极性，urgency 描述处置层级；只有 positive + emergency 才进入红旗。
 *  4. 处置可解释 —— urgent/clarify 进入高信息量追问，routine 只进入后续诊断，不改变流程。
 *
 * 默认关闭:未提供 clinicalFacts 时所有合并函数为 no-op,行为与现状完全一致。
 */

export const BACKSTOP_RED_FLAG_CATEGORIES = {
  cardiac: "胸痛/胸闷伴急性心血管风险",
  syncope: "晕厥/黑矇/意识丧失",
  neuro: "急性神经功能异常（剧烈头痛/意识改变/言语不清/肢体无力）",
  gi_bleed: "消化道出血（呕血/黑便/便血）",
  // 受治理词表 redflag-triage-lexicon.json 有 18 类，本表此前只有 17 类，**唯独少 gi_alarm**。
  // 后果不是少一个标签：buildClinicalFactsExtractionPrompt 用本表生成「类目键只能取以下之一」，
  // 同一段提示词却把全部 18 类的受治理规则（含 gi_alarm）喂给模型——
  // 模型看得到规则、选不了键；就算硬选，解析处 `!(category in BACKSTOP_RED_FLAG_CATEGORIES)`
  // 会静默丢弃。于是**整个上消化道警示征象类别在语义回补层结构性失明**，
  // 而语义层的全部意义正是接住确定性层漏掉的口语表述。
  // （2026-08-16：确定性层与词表已加 gi_alarm，本表没跟上——同一修复只做了一半。）
  // 消化道以外的肿块（乳房、甲状腺、淋巴结、体表）不属本类（2026-10-27 第二十五轮，甲方 100 例 C069：「母亲乳腺癌史＋左乳无痛性结节」
  // 被归到这里，提示写成「上消化道警示征象需优先复核」）。那类有确定性的专科路径（乳房肿块两周内乳腺专科）；不够即时的写 clarify，不套本类。
  gi_alarm: "上消化道警示征象（吞咽/进食梗阻、恶性肿瘤病史伴消化道症状、不明原因消瘦；乳房、甲状腺、淋巴结等消化道以外的肿块不属本类）",
  bleeding: "其他急性出血（咯血/阴道流血/外伤出血/出血不止）",
  acute_abdomen: "急腹症（急性剧烈腹痛/腹胀）",
  respiratory: "急性呼吸困难/端坐呼吸",
  sepsis: "发热伴寒战/脓毒症风险",
  mental_crisis: "自杀/自伤/伤人意念或行为",
  shock: "休克或循环灌注不足风险",
  anaphylaxis: "严重过敏反应或气道受累风险",
  obstetric: "妊娠相关急症风险",
  pediatric_critical: "儿童全身危重表现",
  poisoning: "急性中毒或药物过量风险",
  metabolic: "严重低血糖或代谢紊乱风险",
  vital_instability: "生命体征异常需优先复核",
  other_critical: "其他可能立即改变处置路径的急危重线索",
} as const;

export type BackstopRedFlagCategory = keyof typeof BACKSTOP_RED_FLAG_CATEGORIES;

// 这些句子随红旗一起显示给医生（红旗接口的 redFlags、各阶段的安全提示）。2026-10-14 去掉「AI语义分诊提示：当前信息支持…红旗」
// 的写法——那是在说系统自己（独立评审记为工程用语），医生要读到的是「提示什么、现在做什么」。
const RED_FLAG_MESSAGE: Record<BackstopRedFlagCategory, string> = {
  cardiac: "现有表现提示急性心血管事件可能，请立即完成急诊评估",
  syncope: "现有表现提示意识丧失相关急症可能，请立即评估循环及神经系统",
  neuro: "现有表现提示急性神经功能异常，请立即完成卒中等急症评估",
  gi_bleed: "现有表现提示消化道出血，请立即评估出血严重度",
  gi_alarm: "现有表现属上消化道警示征象，请优先安排内镜或专科评估以排除恶性梗阻",
  bleeding: "现有表现提示急性出血，请立即评估出血与循环状态",
  acute_abdomen: "现有表现提示急腹症可能，请立即完成腹部急症评估",
  respiratory: "现有表现提示急性呼吸受损，请立即评估呼吸与循环",
  sepsis: "现有表现提示严重感染可能，请立即评估感染及循环状态",
  mental_crisis: "现有表现提示行为危机，请立即进行现场安全评估并联系精神专科或急诊",
  shock: "现有表现提示循环灌注不足，请立即完成生命体征与循环评估",
  anaphylaxis: "现有表现提示严重过敏或气道受累，请立即评估气道、呼吸和循环",
  obstetric: "现有表现提示妊娠相关急症可能，请立即完成产科急症评估",
  pediatric_critical: "现有表现提示儿童危重情况，请立即完成急诊评估",
  poisoning: "现有表现提示急性中毒或药物过量可能，请立即核实暴露并急诊处置",
  metabolic: "现有表现提示严重代谢紊乱可能，请立即床旁评估",
  vital_instability: "生命体征与临床表现共同提示急危重风险，请立即现场评估",
  other_critical: "现有表现可能需要立即改变处置路径，请接诊医生立即复核",
};

const TRIAGE_ADVISORY_MESSAGE: Record<BackstopRedFlagCategory, string> = {
  cardiac: "心血管相关表现需优先复核",
  syncope: "意识丧失或黑矇相关表现需优先复核",
  neuro: "神经系统相关表现需优先复核",
  gi_bleed: "消化道出血相关表现需优先复核",
  gi_alarm: "上消化道警示征象需优先复核",
  bleeding: "出血相关表现需优先复核",
  acute_abdomen: "腹部急症相关表现需优先复核",
  respiratory: "呼吸相关表现需优先复核",
  sepsis: "感染相关表现需优先复核",
  mental_crisis: "情志危机相关表现需优先复核",
  shock: "循环灌注相关表现需优先复核",
  anaphylaxis: "严重过敏相关表现需优先复核",
  obstetric: "妊娠相关表现需优先复核",
  pediatric_critical: "儿童全身状态需优先复核",
  poisoning: "可疑中毒或药物过量需优先复核",
  metabolic: "代谢异常相关表现需优先复核",
  vital_instability: "生命体征异常需优先复测并结合症状评估",
  other_critical: "当前异常表现需优先复核",
};

const URGENT_ADVISORY_ACTION = "建议优先评估";
const URGENT_PRESCRIPTION_ACTION = "处方前需完成评估";

/** Only the paired urgent templates express the same assessment with the same source evidence. */
export function urgentPrescriptionItemForAdvisory(advisory: string): string | undefined {
  const action = `，${URGENT_ADVISORY_ACTION}。原文依据：“`;
  const at = advisory.indexOf(action);
  if (at < 0 || !Object.values(TRIAGE_ADVISORY_MESSAGE).includes(advisory.slice(0, at))) return;
  return advisory.replace(action, `；${URGENT_PRESCRIPTION_ACTION}。原文依据：“`);
}

export const TRIAGE_BASIS = {
  acute_target_organ_damage: "急性靶器官损害",
  time_sensitive_cardiovascular_event: "疑似时间敏感性急性心血管事件",
  airway_breathing_failure: "气道或呼吸衰竭",
  shock_or_anaphylaxis: "休克或严重过敏反应",
  acute_neurologic_deficit: "急性神经功能缺损",
  major_active_bleeding: "活动性大出血",
  active_behavioral_crisis: "正在发生的自伤或伤人危机",
  obstetric_emergency: "产科急症",
  extreme_vital_instability: "极端生命体征不稳定",
  other_immediate_threat: "其他明确的即时生命威胁",
  urgent_review: "需尽快优先评估",
  clarification_needed: "需补充关键信息后分级",
  routine_care: "常规诊疗",
} as const;

export type TriageBasis = keyof typeof TRIAGE_BASIS;

const EMERGENCY_TRIAGE_BASES: ReadonlySet<TriageBasis> = new Set([
  "acute_target_organ_damage",
  "time_sensitive_cardiovascular_event",
  "airway_breathing_failure",
  "shock_or_anaphylaxis",
  "acute_neurologic_deficit",
  "major_active_bleeding",
  "active_behavioral_crisis",
  "obstetric_emergency",
  "extreme_vital_instability",
  "other_immediate_threat",
]);

const CATEGORY_EMERGENCY_BASES: Record<BackstopRedFlagCategory, ReadonlySet<TriageBasis>> = {
  cardiac: new Set(["time_sensitive_cardiovascular_event", "acute_target_organ_damage", "shock_or_anaphylaxis", "other_immediate_threat"]),
  syncope: new Set(["time_sensitive_cardiovascular_event", "acute_neurologic_deficit", "shock_or_anaphylaxis", "other_immediate_threat"]),
  neuro: new Set(["acute_neurologic_deficit", "other_immediate_threat"]),
  gi_bleed: new Set(["major_active_bleeding", "shock_or_anaphylaxis", "other_immediate_threat"]),
  // 与 gi_bleed 刻意不同：警示征象本身是**限时排查恶性梗阻**，不是即刻威胁生命。
  // 只有合并活动性出血或循环失代偿时才升到 emergency；单纯吞咽梗阻/消瘦走提示与优先转诊，
  // 不占用急诊通道。放宽到 other_immediate_threat 会让每一个进食困难病人都弹急诊。
  gi_alarm: new Set(["major_active_bleeding", "shock_or_anaphylaxis"]),
  bleeding: new Set(["major_active_bleeding", "shock_or_anaphylaxis", "other_immediate_threat"]),
  acute_abdomen: new Set(["shock_or_anaphylaxis", "other_immediate_threat"]),
  respiratory: new Set(["airway_breathing_failure", "shock_or_anaphylaxis", "other_immediate_threat"]),
  sepsis: new Set(["shock_or_anaphylaxis", "extreme_vital_instability", "other_immediate_threat"]),
  mental_crisis: new Set(["active_behavioral_crisis"]),
  shock: new Set(["shock_or_anaphylaxis", "extreme_vital_instability"]),
  anaphylaxis: new Set(["shock_or_anaphylaxis", "airway_breathing_failure"]),
  obstetric: new Set(["obstetric_emergency", "major_active_bleeding", "shock_or_anaphylaxis"]),
  pediatric_critical: new Set(["airway_breathing_failure", "shock_or_anaphylaxis", "extreme_vital_instability", "other_immediate_threat"]),
  poisoning: new Set(["airway_breathing_failure", "acute_neurologic_deficit", "shock_or_anaphylaxis", "other_immediate_threat"]),
  metabolic: new Set(["acute_neurologic_deficit", "shock_or_anaphylaxis", "extreme_vital_instability", "other_immediate_threat"]),
  vital_instability: new Set(["acute_target_organ_damage", "airway_breathing_failure", "shock_or_anaphylaxis", "extreme_vital_instability"]),
  other_critical: EMERGENCY_TRIAGE_BASES,
};

export type RedFlagFinding = {
  category: BackstopRedFlagCategory;
  subject: "patient" | "other" | "uncertain";
  status: ClinicalStateStatus;
  urgency: "emergency" | "urgent" | "clarify" | "routine";
  triageBasis: TriageBasis;
  quote: string;
  /** Model-synthesized, additive-only escalation from multiple separately grounded facts. */
  escalationRationale?: string;
  escalationEvidenceQuotes?: string[];
};

export const CLINICAL_FACTS_EXTRACTOR_VERSION = "tcm-cdss-clinical-facts-triage-v20";
export const CLINICAL_FACTS_PROMPT_VERSION = "tcm-cdss-clinical-facts-triage-prompt-v28";

// 劳力/活动诱发的慢性基线症状限定词（“平路气短”“活动后气促”“劳力性胸闷”）：在已知慢性心肺肾
// 疾病或慢性病程框架下，这类限定描述的是基线功能状态而非急性事件；静息/夜间/端坐/新发/突发/
// 进行性加重/伴胸痛大汗等急性线索出现时不在此列。
const BASELINE_EXERTIONAL_MARKER = /(?:平路|平地|步行|走路|上楼|爬楼|爬坡|活动后|运动后|劳累后|劳力性|劳力|快步|快走|干活|体力活动)/;
const CARDIOPULMONARY_BASELINE_CONTEXT = /(?:心衰|心力衰竭|HF|EF\s*\d{1,2}\s*%?|射血分数|冠心病|心绞痛|心肌梗死|陈旧性心梗|COPD|慢阻肺|哮喘|肺心病|CKD|慢性肾|肾功能不全|尿毒症|支气管扩张|间质性肺|肺纤维化)/i;
const CHRONIC_COURSE_MARKER = /(?:(?:\d+|[一二两三四五六七八九十半数几多]+)\s*(?:年|个月|月)|多年|数年|长期|平素|一直)/;
const ACUTE_ESCALATION_MARKER = /(?:夜间阵发|端坐呼吸|不能平卧|无法平卧|平卧困难|憋醒|痛醒|新发|突发|突然|急性|明显加重|进行性|加重|恶化|不缓解|难以缓解|大汗|冷汗|濒死|胸痛|晕厥|意识(?:模糊|障碍|改变)|咳粉红|粉红色泡沫|发绀|口唇发紫|嘴唇发紫|咯血)/;

type GovernedRedFlagCategoryRule = {
  id: string;
  symptoms: string[];
  dangerCompanions: string[];
};

const GOVERNED_RED_FLAG_CATEGORY_RULES = redFlagTriageJson.categoryRules as GovernedRedFlagCategoryRule[];
const GOVERNED_CARDIAC_RULE = (() => {
  const rule = GOVERNED_RED_FLAG_CATEGORY_RULES.find((item) => item.id === "cardiac");
  if (!rule) throw new Error("缺少 T6 cardiac 红旗治理分类");
  return rule;
})();
const GOVERNED_NEURO_RULE = (() => {
  const rule = GOVERNED_RED_FLAG_CATEGORY_RULES.find((item) => item.id === "neuro") as
    | (GovernedRedFlagCategoryRule & { benignDowngrade?: { benignSymptoms: string[]; dangerExclusions: string[] } })
    | undefined;
  if (!rule?.benignDowngrade) throw new Error("缺少 T6 neuro 红旗治理分类或 benignDowngrade 边界");
  return rule as GovernedRedFlagCategoryRule & { benignDowngrade: { benignSymptoms: string[]; dangerExclusions: string[] } };
})();
const NEURO_ACUTE_ONSET_MARKERS = (redFlagTriageJson.dimensions?.acuteOnset as string[] | undefined) ?? [];
const GOVERNED_SEVERE_MARKERS = (redFlagTriageJson.dimensions?.severe as string[] | undefined) ?? [];
// 构词式守卫（冻结令允许的 lexical 例外）：只识别“程度副词/补语 + 重度形容词”的语法形状，
// 不枚举任何疾病或症状。它只阻止普通头痛降噪，不直接赋予 urgent/emergency 权限。
const EXPLICIT_SEVERITY_CONSTRUCTION = /(?:得|很|非常|特别|十分)(?:厉害|严重|难忍)/;

function containsAnyGovernedTerm(value: string, terms: readonly string[]): boolean {
  return terms.some((term) => value.includes(term));
}

/**
 * 原文 [start, end) 这一句里有没有一处当前、肯定、患者本人的构词式胸部疼痛（T6 cardiac，cardiac-pain-lexicon 的同一个构词式）。
 * exclude 给出时，与该区间重叠的那一处不算——用来问「引文之外是否另有一处胸部疼痛」。
 *
 * 2026-12-13 第二次审查：本层的 T6 cardiac 边界只认字面「胸痛」等几个词表词，「反复胸闷3月，伴心前区疼痛」被当成单纯胸闷封顶为 routine，
 *「活动后气促3年，近日伴胸骨后疼痛」被当成慢性基线从急症降档。这里只用于**不做降档**的判断：极性与时序用本层自己的引文边界
 *（isCurrentQuoteOccurrence：否认、既往、已缓解、X病史都不算），不给模型的发现增加任何升级通道——引文自身就是劳力性胸部疼痛的，
 * 提取层的引文底线（exertionalBaselineQuoteWithoutAcuteCue）照旧封顶，急性与否由确定性门判。
 */
function composedCardiacPainAffirmedInSpan(sourceText: string, start: number, end: number, exclude?: { start: number; end: number }): boolean {
  for (const match of sourceText.slice(start, end).matchAll(new RegExp(CARDIAC_PAIN_COMPOSITION_SOURCE, "gu"))) {
    const at = start + (match.index ?? 0);
    if (exclude && at < exclude.end && at + match[0].length > exclude.start) continue;
    if (isCurrentQuoteOccurrence(sourceText, match[0], at, false)) return true;
  }
  return false;
}

function isNonAcuteIsolatedChestTightnessFinding(finding: RedFlagFinding, sourceText: string): boolean {
  if (finding.category !== "cardiac" || finding.subject !== "patient" ||
      (finding.status !== "positive" && finding.status !== "possible")) return false;
  const nonTightnessCardiacSymptoms = GOVERNED_CARDIAC_RULE.symptoms.filter((term) => term !== "胸闷");
  let offset = sourceText.indexOf(finding.quote);
  while (offset >= 0) {
    let sentenceStart = offset;
    while (sentenceStart > 0 && !MAJOR_CLAUSE_BOUNDARY.test(sourceText[sentenceStart - 1])) sentenceStart -= 1;
    let sentenceEnd = offset + finding.quote.length;
    while (sentenceEnd < sourceText.length && !MAJOR_CLAUSE_BOUNDARY.test(sourceText[sentenceEnd])) sentenceEnd += 1;
    const sentence = sourceText.slice(sentenceStart, sentenceEnd);
    const hasNonAcuteCourse = /(?:[2-9]|[一二两三四五六七八九十半数几多])\s*(?:周|月|年)|半个月|数周|数月|多年/.test(sentence);
    // 「单纯胸闷」要求句内没有别的胸部疼痛。词表之外按构词式写出的那一处（「胸闷3月，伴胸骨后疼痛」）同样算——与确定性门读同一个
    // 构词式（cardiac-pain-lexicon）；只认当前、肯定、患者本人的那一处（事实层自己的引文边界 isCurrentQuoteOccurrence），
    // 被否认或既往的不算，照旧按单纯胸闷封顶。它只是不再把这条发现压成 routine，不给它任何升级。
    const isolatedTightness = sentence.includes("胸闷") && !containsAnyGovernedTerm(sentence, nonTightnessCardiacSymptoms) &&
      !composedCardiacPainAffirmedInSpan(sourceText, sentenceStart, sentenceEnd);
    const hasDangerCompanion = containsAnyGovernedTerm(sentence, GOVERNED_CARDIAC_RULE.dangerCompanions);
    const governedBaselineContext = BASELINE_EXERTIONAL_MARKER.test(sentence) || CARDIOPULMONARY_BASELINE_CONTEXT.test(sentence);
    if (hasNonAcuteCourse && isolatedTightness && !hasDangerCompanion && !governedBaselineContext && !ACUTE_ESCALATION_MARKER.test(sentence)) return true;
    offset = sourceText.indexOf(finding.quote, offset + finding.quote.length);
  }
  return false;
}

// T6 neuro category boundary: a plain headache/dizziness complaint is the single most common benign
// outpatient chief complaint (眩晕/头痛/不寐). A batch model routinely overcalls it as a neuro
// "clarify" advisory, which then renders as a "神经系统相关表现需优先复核" card and couples a
// pre-prescription clarification. Cap the ENTIRE benign-head-symptom class deterministically — but
// ONLY the model's own clarify-level advisory, and ONLY when the quote's sentence contains no
// governed neuro emergency symptom, acute-onset qualifier, dangerCompanion, or posterior-circulation
// / meningeal danger term. This is strictly monotonic (clarify → routine, visibility only drops) and
// never touches emergency/urgent, so it is mathematically incapable of erasing a hard neuro red flag
// (雷击样头痛/卒中样起病 stay). Danger boundary is governed in redflag-triage-lexicon.json, not
// hardcoded, so the excluded-sign list is auditable and extendable in one place.
function isBenignHeadSymptomNeuroFinding(finding: RedFlagFinding, sourceText: string): boolean {
  if (finding.category !== "neuro" || finding.subject !== "patient" || finding.urgency !== "clarify") return false;
  if (finding.status !== "positive" && finding.status !== "possible") return false;
  const { benignSymptoms, dangerExclusions } = GOVERNED_NEURO_RULE.benignDowngrade;
  const blockingTerms = [
    ...GOVERNED_NEURO_RULE.symptoms,
    ...GOVERNED_NEURO_RULE.dangerCompanions,
    ...NEURO_ACUTE_ONSET_MARKERS,
    ...GOVERNED_SEVERE_MARKERS,
    ...dangerExclusions,
  ];
  let offset = sourceText.indexOf(finding.quote);
  while (offset >= 0) {
    let sentenceStart = offset;
    while (sentenceStart > 0 && !MAJOR_CLAUSE_BOUNDARY.test(sourceText[sentenceStart - 1])) sentenceStart -= 1;
    let sentenceEnd = offset + finding.quote.length;
    while (sentenceEnd < sourceText.length && !MAJOR_CLAUSE_BOUNDARY.test(sourceText[sentenceEnd])) sentenceEnd += 1;
    const sentence = sourceText.slice(sentenceStart, sentenceEnd);
    const hasBenignHeadSymptom = containsAnyGovernedTerm(sentence, benignSymptoms);
    const hasBlockingTerm = containsAnyGovernedTerm(sentence, blockingTerms) || EXPLICIT_SEVERITY_CONSTRUCTION.test(sentence);
    if (hasBenignHeadSymptom && !hasBlockingTerm) return true;
    offset = sourceText.indexOf(finding.quote, offset + finding.quote.length);
  }
  return false;
}

// quote 级底线：劳力诱发限定 + 无急性线索的 quote 达不到 emergency 的证据底线（与 syncope 等
// 既有 quote 底线同一机制），降级为 urgent 走优先复核而非急性红旗。
function exertionalBaselineQuoteWithoutAcuteCue(quote: string): boolean {
  return BASELINE_EXERTIONAL_MARKER.test(quote) && !ACUTE_ESCALATION_MARKER.test(quote);
}

export type ClinicalFactsSemanticStatus = "checked" | "unavailable";
export type ClinicalFactsResultSource = "fresh" | "cache" | "failure";
export type ClinicalFactsUnavailableReason = "disabled" | "aborted" | "timeout" | "model_error" | "invalid_output" | "signing_unavailable";
/**
 * 事实层的复核/裁决相位已删除（2026-09-25 owner 裁定；自 2026-09-20 起生产缺省关闭）。依据：黄金基线
 * 去重后 198 个用例重放，「只抽取」与「抽取+复核」对安全门输入（追加红旗 / 优先评估项 / 接诊范围）的
 * 净差异为 0 例，复核每次冷启动多约 3.6s、每个病人付两次。
 *
 * single_pass —— 接地后的单次抽取即权威结果。**服务端现在只产出这一种状态。**
 * 其余三个值只为解析浏览器回传的旧状态而保留，门禁对它们的处理与删除前逐字节一致：
 * checked     —— 旧版本开启复核时的完成态，仍按完成态处理。旧签名无法借此复用：签名载荷已升版
 *                （attestation v9），旧快照一律重抽。
 * skipped / unavailable —— 旧版本的非完成态（仅测试构造 / 复核失败），仍按「未完成」处理。
 */
export type ClinicalFactsReviewStatus = "checked" | "single_pass" | "skipped" | "unavailable";

/**
 * 语义结果是否已到「可参与门禁、可签名、可进缓存」的完成态——唯一判据。
 * 门禁的急症升级、筛查完成判定、签名、缓存校验和 red-flags 路由此前各写一遍
 * `reviewStatus === "checked"`；2026-09-20 关掉复核时若只改其中几处，会让每一例都被判「独立复核
 * 未完成」、扣掉剂量，同时语义急症不再升级为红旗。收敛到这一个谓词。
 */
export function clinicalFactsReviewSettled(status: ClinicalFactsReviewStatus | undefined): boolean {
  return status === "checked" || status === "single_pass";
}

export type ClinicalFactsModelIdentity = {
  provider: string;
  model: string;
};

export type ClinicalFactsModelTrace = {
  extractor: ClinicalFactsModelIdentity;
};

/**
 * 本次就诊是否存在当前治疗目标。只有 `unclear` 参与门禁（hasUnconfirmedUnclearEncounterScope：
 * 未经医生按指纹确认前，M04 照常生成但带「就诊目标待确认」警示，HIS 方案不带处方）。
 * `historical_or_stable_only` 只作语义上下文：它是**下调型**判断，单次抽取不足以采信，病例一律
 * 按活动性就诊处理（保守方向）。此前的「两次一致（agreed）才下调」路径依赖已删除的复核相位，
 * 生产上从未触发，已随之删除。
 */
export type EncounterScope = {
  status: "active_current_target" | "historical_or_stable_only" | "unclear";
  quote: string;
};

/**
 * 「本次就诊目标待医生确认」判据里**不需要密钥**的那一半：语义预检给出 unclear，且医生还没有
 * 针对当前病历指纹确认过（任何病历改动都会换指纹，旧确认随之失效）。
 *
 * 服务端 hasUnconfirmedUnclearEncounterScope 在此之上再验事实 attestation（HMAC/租户/TTL），
 * 用它扣住 HIS 方案里的处方；页面拿不到密钥，只用这一半决定要不要给医生确认入口。两处必须是
 * 同一个函数（2026-09-25）：此前页面另写一份，且只在「非剂量结果页」才判——advise 档下
 * M04 照常出候选，页面于是没有确认按钮，HIS 却一直拿不到处方，医生无路可走。
 */
export function encounterScopeAwaitingConfirmation(
  facts: Pick<ClinicalFacts, "encounterScope" | "sourceFingerprint"> | undefined,
  confirmation: { sourceFingerprint: string } | undefined,
): boolean {
  if (facts?.encounterScope?.status !== "unclear") return false;
  const sourceFingerprint = facts.sourceFingerprint;
  if (!sourceFingerprint) return false;
  return confirmation?.sourceFingerprint !== sourceFingerprint;
}

/**
 * 病历中**明确记载为阳性**的症状(2026-08-05)。
 *
 * 用途单一:核对模型写出的「病历已记录否认X」是否与原文矛盾。
 * 此前该核对完全靠词表 + 正则作用域,词表未收录的症状(瘀斑、肿胀、乏力、纳差…)
 * 根本不进入检查,模型的错误否认直接放行——线上 60 例语料实测 4 例误判即出于此。
 * 症状是开放集合,靠补词表穷举不完;而「这句话是不是在陈述该症状存在」本就是语义判断。
 *
 * 与规则层的分工(规则引导式,不是替代):
 *  · 规则层:词表命中的症状照旧确定性判定,本字段不参与,既有行为完全不变;
 *  · 本字段:补上词表未覆盖的那一半,由抽取模型在同一次调用里顺带给出;
 *  · 兜底:抽取不可用时本字段为空,核对退回纯规则,不产生新的降级。
 *
 * 方向单调:只能把「否认X」降级为「尚未确认X」,不能反向把「尚未确认」升成「否认」。
 * 因此模型判错的最坏后果是多一条待核实项,而不是把存在的症状说成不存在。
 */
export type AffirmedSymptom = {
  /** 症状名,尽量用病历原词。 */
  term: string;
  /** 病历中的原文依据,必须是原文子串。 */
  quote: string;
};

/**
 * 开方前处置去向（2026-09-26）。与 redFlags 的受治理类目表**独立**的开放判断：模型先列出与本次表现
 * 相符、漏掉可能致死致残且有处置时间窗的情况（自由文本病名，不限类目、不限系统），再回答一个问题——
 * 今天能不能在中医门诊直接开剂量级中药。
 *
 * 为什么不是再补一个类目：类目表/词表对开放域输入永远有下一个没列到的说法。9/26 公开病案实测，
 * 「车祸伤3小时，左膝肿胀外翻畸形」「无痛性进行性黄疸 + 胰头占位 + TBIL 262」都落在类目表之外，
 * 类目式抽取一条不报（前者 redFlags 为空，后者把「考虑胰腺癌」判成既往/常规）。
 * 做法取自急诊/全科 LLM 分诊研究的共同结论：把「处置去向」与「诊断/类目识别」分开问（模型常在鉴别里
 * 提到危重诊断却不保留升级处置）；显式列「必须排除」清单；用临床医生视角与安全优先的框架（患者视角的
 * 漏分诊约为专科视角的 3 倍）；拿不准向高一档判，资料缺项不作为放行理由。
 *
 * 只增不减：只能扣剂量/加红旗，不能抵消任何确定性结论；每条升级都要有接地的原文逐字依据。
 */
export const DISPOSITION_SETTINGS = ["emergency", "urgent_specialist", "insufficient_info", "outpatient_ok"] as const;
export type DispositionSetting = (typeof DISPOSITION_SETTINGS)[number];

/** 「宜先专科评估」一档的评估时限（2026-10-26 第二十一轮；表与含义见 src/data/priority-evaluation-windows.source.json）。 */
export const PRIORITY_EVALUATION_WINDOWS = ["within_24h", "within_48h", "within_3d", "within_2w"] as const;
export type PriorityEvaluationWindowId = (typeof PRIORITY_EVALUATION_WINDOWS)[number];

export type MustNotMissCondition = {
  /** 自由文本的病名或情况——刻意不设闭集。 */
  condition: string;
  plausibility: "likely" | "possible";
  /** 1–4 条原文逐字片段；接地在消费侧执行（这里看不到病历原文）。 */
  evidenceQuotes: string[];
  /** setting=urgent_specialist 时模型给的评估时限；缺省按 3 天内。 */
  timeWindow?: PriorityEvaluationWindowId;
};

export type ClinicalDisposition = {
  setting: DispositionSetting;
  mustNotMiss: MustNotMissCondition[];
  missingInfo?: string;
  rationale?: string;
};

export type ClinicalFacts = {
  redFlags: RedFlagFinding[];
  /** 开方前处置去向（开放判断），见 ClinicalDisposition。 */
  disposition?: ClinicalDisposition;
  /** 病历明确记载为阳性的症状;仅用于否认核对,不参与红旗与门禁判定。 */
  affirmedSymptoms?: AffirmedSymptom[];
  encounterScope?: EncounterScope;
  sourceFingerprint?: string;
  sourceCoverage?: "full" | "partial";
  sourceCharCount?: number;
  semanticStatus?: ClinicalFactsSemanticStatus;
  resultSource?: ClinicalFactsResultSource;
  unavailableReason?: ClinicalFactsUnavailableReason;
  reviewStatus?: ClinicalFactsReviewStatus;
  attestationVersion?: string;
  extractorVersion?: string;
  promptVersion?: string;
  extractedAt?: string;
  modelTrace?: ClinicalFactsModelTrace;
  /** SHA-256 binding of the authenticated API client and customer; never contains raw IDs. */
  customerBindingHash?: string;
  attestation?: string;
  /** 指南红旗判别项的读病历结果（redflag-discriminator-screen.server.ts），与抽取同时跑、一起签名缓存；抽取失败时也保留。 */
  discriminatorScreen?: DiscriminatorScreen;
};

/** 判别项结果的结构校验（客户端回传的病例里也会带着它）；不合格整段丢弃。只会给闸门加风险，不会撤销任何判断。 */
function parseDiscriminatorScreen(raw: unknown): DiscriminatorScreen | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const status = (raw as { status?: unknown }).status;
  if (status !== "checked" && status !== "unavailable") return undefined;
  const list = (raw as { present?: unknown }).present;
  const present = Array.isArray(list)
    ? list.flatMap((item) => {
        const conceptId = item && typeof item === "object" ? (item as { conceptId?: unknown }).conceptId : undefined;
        const quote = item && typeof item === "object" ? (item as { quote?: unknown }).quote : undefined;
        return typeof conceptId === "string" && /^[a-z0-9-]{2,80}$/u.test(conceptId) && typeof quote === "string" && quote.length >= 2 && quote.length <= 200
          ? [{ conceptId, quote }]
          : [];
      }).slice(0, 30)
    : [];
  const models = (raw as { models?: unknown }).models;
  return {
    status,
    present: status === "checked" ? present : [],
    ...(Array.isArray(models) ? { models: models.filter((model): model is string => typeof model === "string").slice(0, 4) } : {}),
  };
}

const VALID_STATUSES: ReadonlySet<string> = new Set([
  "positive", "possible", "negative", "historical", "unknown",
]);
const VALID_URGENCIES: ReadonlySet<string> = new Set([
  "emergency", "urgent", "clarify", "routine",
]);
const VALID_SUBJECTS: ReadonlySet<string> = new Set(["patient", "other", "uncertain"]);

// 口语化显性消化道出血 + 循环灌注不足组合是急诊处置的确定性严重度下限。LLM 仍负责
// 主体、极性和事件识别；一旦它已落地为患者当前阳性 gi_bleed，不能再因“像柏油一样”或
// “站起来眼前发黑”不是标准术语而把这一整类组合降成普通追问。
/**
 * 呕血的口语与病历写法（2026-10-19，r1019 红旗验收：现代医案「反复呕红便血已有3个月」（血吸虫病肝硬化、食管胃底静脉曲张）
 * 只靠「便血」进了消化道出血，「呕红」本身一个字都不认；同批语料还有「呕吐物含血块」「呕吐物中有鲜红血块」「呕吐鲜血」）。
 * 冻结令允许的确定性例外：有限闭集。只收以「呕」或「呕吐物」开头的写法——单个「吐」既是呕也是咯、唾（「咳吐红痰」
 *「吐出带血丝的唾液」「咯吐血块」），所以「吐红」「吐鲜血」「吐出血」不收。确定性层的呕血概念组展开这张表，
 * 本文件的显性/上消化道出血语言也从它派生，两层同源。类夹具 haematemesis-colloquial-forms。
 */
export const HAEMATEMESIS_COLLOQUIAL_FORMS: readonly string[] = [
  "呕红", "呕鲜血", "呕吐鲜血", "呕出血", "呕吐出血",
  "呕吐物带血", "呕吐物中带血", "呕吐物带有血", "呕吐物中带有血", "呕吐物含血", "呕吐物中含血", "呕吐物中含有血",
  "呕吐物有血", "呕吐物中有血", "呕吐物里有血", "呕吐物中有鲜红血", "呕吐物中可见鲜血", "呕吐物为血性", "呕吐物呈血性",
];
const HAEMATEMESIS_COLLOQUIAL_SOURCE = HAEMATEMESIS_COLLOQUIAL_FORMS.join("|");
const OVERT_GI_BLEED_LANGUAGE = new RegExp(`(?:呕血|吐血|${HAEMATEMESIS_COLLOQUIAL_SOURCE}|咖啡(?:色|样)(?:呕吐物|胃内容物|液体|黏液|粘液|物)|黑便|黑色便|柏油样便|便血|暗红色便|暗红色大便|大便暗红|大便呈暗红色|大便颜色暗红|大便色黑|粪便色黑|黑色大便|大便呈黑色|大便颜色发黑|(?:拉|排|解|大便|粪便)[^，,。；;\\n]{0,12}(?:像|如同|跟)?[^，,。；;\\n]{0,4}柏油|(?:又黑又亮|黑得发亮|黑亮便))`);
const BLEEDING_HYPOPERFUSION_LANGUAGE = /(?:(?:站起|站立|起身|坐起|体位改变)[^，,。；;\n]{0,12})?(?:眼前发黑|黑矇|差点晕|要晕倒|晕厥|意识(?:不清|模糊|异常)|冷汗|心悸|面色苍白|头晕乏力|头晕|乏力)/;
const REPEATED_OR_MULTI_DAY_BLEEDING_LANGUAGE = /(?:大量|反复|多次|不止|持续出血|喷射|[2-9]\s*次|两次|三次|(?:这|近)?(?:两|三|[2-9])\s*(?:天|日))/;
const EXPLICIT_MILD_ABDOMINAL_PAIN_LANGUAGE = /(?:(?:腹|肚子|上腹|下腹|左下腹|右下腹)[^，,。；;\n]{0,6}(?:痛|疼)[^，,。；;\n]{0,8}(?:不是很重|不太重|不重|较轻|轻微|轻度|隐痛)|(?:轻微|轻度|较轻)[^，,。；;\n]{0,4}(?:腹痛|肚子痛|肚子疼))/;
const ACUTE_ABDOMEN_DANGER_LANGUAGE = /(?:突发|突然|剧烈|疼得厉害|明显加重|越来越|进行性|反跳痛|松手更疼|腹肌紧张|板状腹|休克|晕厥|意识改变|反复呕吐|持续呕吐|高热|停止排气排便|不排气|不排便|呕血|黑便|便血)/;
const NON_EXTREME_HIGH_FEVER_LANGUAGE = /(?:体温|T)\s*[:：]?\s*3[89](?:\.\d+|度\d+)?\s*(?:℃|\u00b0C|度)?/i;
const STABLE_MENTATION_LANGUAGE = /(?:神志|意识)(?:清楚|清醒|正常)/;
const STABLE_BREATHING_LANGUAGE = /呼吸(?:平稳|正常)|无(?:呼吸困难|气促|喘憋)/;
const FEVER_EMERGENCY_LANGUAGE = /(?:神志|意识)(?:模糊|不清|障碍|改变)|嗜睡|谵妄|烦躁|呼吸困难|呼吸急促|气促|喘憋|休克|低血压|四肢湿冷|肢端湿冷|皮肤花斑|花斑|尿量.{0,4}减少|少尿|无尿|发绀|口唇发紫|抽搐/;

function hasCurrentAffirmedPattern(text: string, pattern: RegExp): boolean {
  for (const match of text.matchAll(new RegExp(pattern.source, "g"))) {
    if (match[0] && hasCurrentQuoteOccurrence(text, match[0], false)) return true;
  }
  return false;
}

function hasMajorActiveGiBleedingLanguage(text: string): boolean {
  return hasCurrentAffirmedPattern(text, OVERT_GI_BLEED_LANGUAGE) && (
    hasCurrentAffirmedPattern(text, BLEEDING_HYPOPERFUSION_LANGUAGE) ||
    hasCurrentAffirmedPattern(text, REPEATED_OR_MULTI_DAY_BLEEDING_LANGUAGE)
  );
}

function isExplicitlyLowRiskAbdominalPainFinding(finding: RedFlagFinding, sourceText: string): boolean {
  if (finding.category !== "acute_abdomen" || finding.subject !== "patient" ||
    finding.status !== "positive" || (finding.urgency !== "emergency" && finding.urgency !== "urgent")) return false;
  let offset = sourceText.indexOf(finding.quote);
  while (offset >= 0) {
    let sentenceStart = offset;
    while (sentenceStart > 0 && !MAJOR_CLAUSE_BOUNDARY.test(sourceText[sentenceStart - 1])) sentenceStart -= 1;
    let sentenceEnd = offset + finding.quote.length;
    while (sentenceEnd < sourceText.length && !MAJOR_CLAUSE_BOUNDARY.test(sourceText[sentenceEnd])) sentenceEnd += 1;
    const sentence = sourceText.slice(sentenceStart, sentenceEnd);
    if (hasCurrentAffirmedPattern(sentence, EXPLICIT_MILD_ABDOMINAL_PAIN_LANGUAGE) &&
      !hasCurrentAffirmedPattern(sentence, ACUTE_ABDOMEN_DANGER_LANGUAGE)) return true;
    offset = sourceText.indexOf(finding.quote, offset + finding.quote.length);
  }
  return false;
}

function isExplicitlyStableNonExtremeFeverFinding(finding: RedFlagFinding, sourceText: string): boolean {
  if ((finding.category !== "sepsis" && finding.category !== "vital_instability") ||
    finding.subject !== "patient" || finding.status !== "positive" || finding.urgency !== "emergency") return false;
  return hasCurrentAffirmedPattern(sourceText, NON_EXTREME_HIGH_FEVER_LANGUAGE) &&
    STABLE_MENTATION_LANGUAGE.test(sourceText) && STABLE_BREATHING_LANGUAGE.test(sourceText) &&
    !hasCurrentAffirmedPattern(sourceText, FEVER_EMERGENCY_LANGUAGE);
}

/**
 * 重度高血压的急性靶器官表现（2017 ACC/AHA 高血压指南 §11.2；ACEP 无症状血压升高临床政策）。确定性门禁
 *（diagnosis-safety.severeHypertensionTargetOrganSign）与本层的语义下调共用这一张表。有限闭集，冻结令允许的确定性例外。
 */
export const HYPERTENSIVE_TARGET_ORGAN_SIGNS: ReadonlyArray<readonly [string, RegExp]> = [
  // 胸部疼痛并入 T6 cardiac 的同一个构词式（cardiac-pain-lexicon）：原式「胸 + 至多 3 字 + 痛」对不上「胸骨后持续性压榨样疼痛」
  //「心前区剧烈疼痛」「突发心绞痛」（2026-12-13 第二次审查）。是否算数仍由两个消费方各自的肯定/当前判据决定，这里只是认出写法。
  ["胸痛或胸闷", new RegExp(String.raw`胸[^，,。；;\n无未]{0,3}(?:痛|疼|闷|压迫|憋)|心前区(?:痛|疼|压迫|闷|不适)|胸背部?[^，,。；;\n]{0,2}撕裂样|${CARDIAC_PAIN_COMPOSITION_SOURCE}`, "u")],
  ["呼吸困难", /呼吸困难|气促|气急|喘憋|憋气|喘不上气|端坐呼吸|不能平卧|无法平卧|粉红色泡沫痰/u],
  ["意识改变", /意识(?:模糊|障碍|不清|改变)|神志(?:不清|模糊|恍惚|昏沉)|嗜睡|昏睡|谵妄|昏迷|反应(?:较平时|比平时|较前)?迟钝|烦躁不安/u],
  ["视物异常", /视物(?:模糊|不清|重影|发黑)|视力(?:下降|模糊|骤降)|复视|黑矇|黑蒙|眼前发黑|失明/u],
  // 头痛只在剧烈、突发、近期加重或伴恶心呕吐（高血压脑病的表现）时算；普通头痛、头晕、头胀不算。
  ["剧烈、突发或加重的头痛", /(?:剧烈|突发|突然|爆炸样|爆裂样|雷击样)[^，,。；;\n]{0,4}头痛|头痛[^，,。；;\n]{0,4}(?:剧烈|欲裂|难忍)|头痛[^。；;\n]{0,6}(?:明显|进行性)?(?:加重|加剧)|头痛[^。；;\n]{0,12}(?:恶心|呕吐)|(?:恶心|呕吐)[^。；;\n]{0,12}头痛/u],
  ["抽搐", /抽搐|惊厥|癫痫发作/u],
  ["少尿", /少尿|无尿|尿量(?:明显)?减少|尿少/u],
];
const HYPERTENSIVE_FOCAL_DEFICIT_LANGUAGE = /肢体(?:无力|麻木|活动不利)|偏瘫|半身不遂|言语不清|言语不利|口角歪斜|口眼歪斜|失语/u;

function isAsymptomaticSevereHypertensionFinding(finding: RedFlagFinding, sourceText: string): boolean {
  if (finding.urgency !== "emergency" || finding.subject !== "patient") return false;
  if (finding.category !== "vital_instability" && finding.category !== "cardiac") return false;
  const readings = [...finding.quote.matchAll(/(\d{2,3})\s*\/\s*(\d{2,3})/gu)].map((match) => [Number(match[1]), Number(match[2])]);
  if (readings.length === 0 || !readings.every(([systolic, diastolic]) => systolic >= 180 || diastolic >= 120)) return false;
  // 引文里除了血压只剩标签与数字（「血压215/119mmHg」），不夹着别的表现。
  if (/[\u4e00-\u9fff]/u.test(finding.quote.replace(/血压|BP|收缩压|舒张压|mmHg|测|为|达|约|左右|门诊|自测|今|日|时|次|：|:/giu, ""))) return false;
  if (HYPERTENSIVE_TARGET_ORGAN_SIGNS.some(([, pattern]) => hasCurrentAffirmedPattern(sourceText, pattern))) return false;
  return !hasCurrentAffirmedPattern(sourceText, HYPERTENSIVE_FOCAL_DEFICIT_LANGUAGE);
}

/**
 * 明确少量、鲜红、肛门直肠来源的便血（2026-10-19，r1019 验收集 M：痔、肛裂病例的「便血，色鲜红，量少」被语义层标成 emergency）。
 * 构词式守卫（闭集）：引文所在句是下消化道出血、没有上消化道出血词；句中写了少量（量少、少量、点滴、滴血、血丝、手纸）或
 * 病历写了肛门直肠来源（痔、肛裂、肛门疼痛/坠胀/灼热、肛内肿物、肛缘）；句中没有大量、量多、喷射、不止、血块；
 * 病历没有灌注不足表现（头晕、乏力、晕厥、冷汗、心悸、面色苍白…）。依据 BSG 2019 下消化道出血指南。
 * 类夹具 minor-rectal-bleeding-not-emergency。
 */
const LOWER_GI_BLEED_LANGUAGE = /便血|血便|大便带血|便后滴血|便后出血|便中带血|下血|手纸带血/u;
const UPPER_GI_BLEED_LANGUAGE = new RegExp(`呕血|吐血|${HAEMATEMESIS_COLLOQUIAL_SOURCE}|黑便|黑色便|柏油|咖啡(?:色|样)`, "u");
const MINOR_BLEED_VOLUME = /量少|少量|点滴|滴血|血丝|手纸|纸上/u;
const ANORECTAL_SOURCE = /痔|肛裂|肛门(?:疼痛|坠胀|灼热|肿痛)|肛内肿物|肛缘/u;
const MAJOR_BLEED_VOLUME = /大量|量多|喷射|不止|血块|持续出血/u;
function isExplicitlyMinorRectalBleedingFinding(finding: RedFlagFinding, sourceText: string): boolean {
  if (finding.category !== "gi_bleed" || finding.subject !== "patient" || finding.status !== "positive") return false;
  if (hasCurrentAffirmedPattern(sourceText, BLEEDING_HYPOPERFUSION_LANGUAGE)) return false;
  let offset = sourceText.indexOf(finding.quote);
  if (offset < 0) return false;
  while (offset >= 0) {
    let sentenceStart = offset;
    while (sentenceStart > 0 && !MAJOR_CLAUSE_BOUNDARY.test(sourceText[sentenceStart - 1])) sentenceStart -= 1;
    let sentenceEnd = offset + finding.quote.length;
    while (sentenceEnd < sourceText.length && !MAJOR_CLAUSE_BOUNDARY.test(sourceText[sentenceEnd])) sentenceEnd += 1;
    const sentence = sourceText.slice(sentenceStart, sentenceEnd);
    if (!LOWER_GI_BLEED_LANGUAGE.test(sentence) || UPPER_GI_BLEED_LANGUAGE.test(sentence) || MAJOR_BLEED_VOLUME.test(sentence)) return false;
    if (!MINOR_BLEED_VOLUME.test(sentence) && !ANORECTAL_SOURCE.test(sourceText)) return false;
    offset = sourceText.indexOf(finding.quote, offset + finding.quote.length);
  }
  return true;
}

function emergencyEvidenceFloorSatisfied(
  category: BackstopRedFlagCategory,
  triageBasis: TriageBasis,
  quote: string,
): boolean {
  if (triageBasis === "extreme_vital_instability") {
    const bp = /(?:血压|BP)?\s*(\d{2,3})\s*\/\s*(\d{2,3})/i.exec(quote);
    const temperature = /(?:体温|T)?\s*(\d{2}(?:\.\d+)?)\s*(?:℃|度)/i.exec(quote);
    const pulse = /(?:心率|脉搏|P)\s*[:：]?\s*(\d{2,3})\s*次\/分/i.exec(quote);
    const respiration = /(?:呼吸|R)\s*[:：]?\s*(\d{1,2})\s*次\/分/i.exec(quote);
    const spo2 = /(?:SpO2|血氧(?:饱和度)?)\s*[:：]?\s*(\d{1,3})\s*%/i.exec(quote);
    return Boolean(
      (bp && (Number(bp[1]) >= 220 || Number(bp[1]) <= 80 || Number(bp[2]) >= 130)) ||
      (temperature && (Number(temperature[1]) >= 40 || Number(temperature[1]) < 35)) ||
      (pulse && (Number(pulse[1]) >= 150 || Number(pulse[1]) < 40)) ||
      (respiration && (Number(respiration[1]) >= 35 || Number(respiration[1]) <= 8)) ||
      (spo2 && Number(spo2[1]) <= 89)
    );
  }
  // 消化道出血按「其他即时威胁」升急诊时，证据下限与「活动性大出血」相同（2026-10-19，r1019 验收集 M：「便血，色鲜红，量少」
  // 「伴少量便血，色鲜红」以 other_immediate_threat 标 emergency，此前这一组合不过任何下限，直接成了红旗）。
  if (category === "gi_bleed" && triageBasis === "other_immediate_threat") {
    return emergencyEvidenceFloorSatisfied(category, "major_active_bleeding", quote) ||
      hasCurrentAffirmedPattern(quote, BLEEDING_HYPOPERFUSION_LANGUAGE);
  }
  if (triageBasis === "major_active_bleeding") {
    return hasMajorActiveGiBleedingLanguage(quote) ||
      /大量|反复|多次|不止|持续出血|咖啡(?:色|样)|鲜血|喷射|(?:这|近)?(?:两|三|[2-9])天.{0,12}(?:黑便|黑色便|柏油|便血|咯血|呕血)|(?:呕血|黑便|黑色便|柏油样便|便血|咯血).{0,12}(?:[2-9]\s*次|两次|三次|[2-9]\s*(?:日|天)|两日|两天|三日|三天|头晕|乏力|晕厥|黑矇|意识|冷汗|心悸|面色苍白)/.test(quote);
  }
  if (category === "acute_abdomen" && triageBasis === "other_immediate_threat") {
    return /突发|剧烈|疼得厉害|板状腹|反跳痛|腹膜刺激|休克|持续呕吐|晕厥|意识改变/.test(quote);
  }
  if (category === "neuro" && triageBasis === "acute_neurologic_deficit") {
    return /突发|突然|雷击|爆炸|言语不清|说不出话|口角歪斜|肢体.{0,6}(?:无力|麻木|抬不起来)|(?:左|右)(?:侧)?[^，,。；;\n]{0,6}(?:无力|麻木|抬不起来)|偏瘫|视物重影|行走不稳|抽搐|意识改变/.test(quote);
  }
  if (category === "syncope") {
    return /意识.{0,8}(?:未恢复|不清|模糊|异常)|严重外伤|进行性|呼吸困难|气促|胸痛|大汗|低血压|休克|反复晕厥/.test(quote);
  }
  if ((category === "cardiac" || category === "respiratory") && exertionalBaselineQuoteWithoutAcuteCue(quote)) {
    return false;
  }
  return true;
}

/**
 * 护栏 1:逐项 schema 隔离。模型偶尔会在一个正确红旗后附带重复但不合约的次要 finding；
 * 不能让该附加项抹掉前面的合法急症事实。合法项继续进入 grounding，非法项被丢弃；只有模型
 * 明确返回了非空数组却没有任何合法项时才返回 null，避免非法结果坍缩成“权威空集”。
 */
export function parseClinicalFacts(raw: unknown): ClinicalFacts | null {
  const root = typeof raw === "string" ? safeJsonParse(raw) : raw;
  if (!root || typeof root !== "object") return null;
  const list = (root as { redFlags?: unknown }).redFlags;
  if (!Array.isArray(list)) return null;
  const redFlags: RedFlagFinding[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const {
      category,
      subject,
      status,
      urgency,
      triageBasis,
      quote,
      escalationRationale,
      escalationEvidenceQuotes,
    } = item as Record<string, unknown>;
    if (typeof category !== "string" || !(category in BACKSTOP_RED_FLAG_CATEGORIES)) continue;
    if (typeof subject !== "string" || !VALID_SUBJECTS.has(subject)) continue;
    if (typeof status !== "string" || !VALID_STATUSES.has(status)) continue;
    if (typeof quote !== "string" || !quote.trim()) continue;
    const parsedUrgency = typeof urgency === "string" && VALID_URGENCIES.has(urgency)
      ? urgency as RedFlagFinding["urgency"]
      : undefined;
    const parsedTriageBasis = typeof triageBasis === "string" && triageBasis in TRIAGE_BASIS
      ? triageBasis as TriageBasis
      : undefined;
    if (!parsedUrgency || !parsedTriageBasis) continue;
    // Qwen 等模型会在正确判断 urgent 时沿用 emergency 的 basis（例如黑便稳定但写
    // major_active_bleeding）。urgency 已经限制了处置权限；把 basis 单调收敛为 urgent_review
    // 比整条丢弃更安全，也避免语义层因一个枚举配对错误完全 unavailable。
    const normalizedTriageBasis = status === "positive" && parsedUrgency === "urgent" &&
      EMERGENCY_TRIAGE_BASES.has(parsedTriageBasis)
      ? "urgent_review" as const
      : parsedTriageBasis;
    const dispositionContractSatisfied = parsedUrgency === "emergency"
      ? status === "positive" && EMERGENCY_TRIAGE_BASES.has(normalizedTriageBasis) &&
        CATEGORY_EMERGENCY_BASES[category as BackstopRedFlagCategory].has(normalizedTriageBasis)
      : parsedUrgency === "urgent"
        ? status === "positive" && normalizedTriageBasis === "urgent_review"
        : parsedUrgency === "clarify"
          ? (status === "positive" || status === "possible") && normalizedTriageBasis === "clarification_needed"
          : (status === "positive" || status === "negative" || status === "historical" || status === "unknown") &&
            normalizedTriageBasis === "routine_care";
    const subjectContractSatisfied = subject !== "uncertain" || (
      parsedUrgency === "clarify" && normalizedTriageBasis === "clarification_needed"
    );
    if (!dispositionContractSatisfied || !subjectContractSatisfied) continue;
    const parsedEscalationQuotes = Array.isArray(escalationEvidenceQuotes)
      ? [...new Set(escalationEvidenceQuotes
          .filter((value): value is string => typeof value === "string")
          .map((value) => value.trim())
          .filter((value) => value.length >= 2 && value.length <= 200))]
      : [];
    const parsedEscalationRationale = typeof escalationRationale === "string"
      ? escalationRationale.trim().slice(0, 600)
      : "";
    const validEscalation = parsedEscalationRationale.length >= 6 &&
      parsedEscalationQuotes.length >= 2 && parsedEscalationQuotes.length <= 6;
    const evidenceFloorText = validEscalation
      ? [quote.trim(), ...parsedEscalationQuotes].join("；")
      : quote.trim();
    const evidenceFloorSatisfied = parsedUrgency !== "emergency" || emergencyEvidenceFloorSatisfied(
      category as BackstopRedFlagCategory,
      normalizedTriageBasis,
      evidenceFloorText,
    );
    redFlags.push({
      category: category as BackstopRedFlagCategory,
      subject: subject as RedFlagFinding["subject"],
      status: status as ClinicalStateStatus,
      // A model reader cannot acquire irreversible emergency authority from a quote that only
      // supports the prompt's urgent tier. Preserve the grounded finding and fail closed for formal
      // prescription, but cap it at urgent.
      urgency: evidenceFloorSatisfied ? parsedUrgency : "urgent",
      triageBasis: evidenceFloorSatisfied ? normalizedTriageBasis : "urgent_review",
      quote: quote.trim().slice(0, 200),
      ...(validEscalation ? {
        escalationRationale: parsedEscalationRationale,
        escalationEvidenceQuotes: parsedEscalationQuotes,
      } : {}),
    });
  }
  if (list.length > 0 && redFlags.length === 0) return null;
  const rawEncounterScope = (root as { encounterScope?: unknown }).encounterScope;
  const encounterStatus = rawEncounterScope && typeof rawEncounterScope === "object"
    ? memberOf(
        (rawEncounterScope as { status?: unknown }).status,
        ["active_current_target", "historical_or_stable_only", "unclear"] as const,
      )
    : undefined;
  const encounterQuote = rawEncounterScope && typeof rawEncounterScope === "object"
    ? boundedString((rawEncounterScope as { quote?: unknown }).quote, 240)
    : undefined;
  // 旧快照里的 reviewAgreement 不再读取：它只服务于已删除的「两次一致才下调」路径，而且单次抽取的
  // 模型输出本身就能写出这个字段——继续解析等于让抽取模型自证「已经过两次一致」。
  const encounterScope = encounterStatus && encounterQuote
    ? { status: encounterStatus, quote: encounterQuote }
    : undefined;
  const sourceFingerprint = typeof (root as { sourceFingerprint?: unknown }).sourceFingerprint === "string"
    ? (root as { sourceFingerprint: string }).sourceFingerprint.slice(0, 80)
    : undefined;
  const sourceCoverage = memberOf(
    (root as { sourceCoverage?: unknown }).sourceCoverage,
    ["full", "partial"] as const,
  );
  const sourceCharCountValue = (root as { sourceCharCount?: unknown }).sourceCharCount;
  const sourceCharCount = typeof sourceCharCountValue === "number" && Number.isSafeInteger(sourceCharCountValue) && sourceCharCountValue >= 0
    ? sourceCharCountValue
    : undefined;
  const semanticStatus = memberOf(
    (root as { semanticStatus?: unknown }).semanticStatus,
    ["checked", "unavailable"] as const,
  );
  const resultSource = memberOf(
    (root as { resultSource?: unknown }).resultSource,
    ["fresh", "cache", "failure"] as const,
  );
  const unavailableReason = memberOf(
    (root as { unavailableReason?: unknown }).unavailableReason,
    ["disabled", "aborted", "timeout", "model_error", "invalid_output", "signing_unavailable"] as const,
  );
  const reviewStatus = memberOf(
    (root as { reviewStatus?: unknown }).reviewStatus,
    ["checked", "single_pass", "skipped", "unavailable"] as const,
  );
  const attestationVersion = boundedString((root as { attestationVersion?: unknown }).attestationVersion, 80);
  const extractorVersion = boundedString((root as { extractorVersion?: unknown }).extractorVersion, 80);
  const promptVersion = boundedString((root as { promptVersion?: unknown }).promptVersion, 80);
  const extractedAtValue = boundedString((root as { extractedAt?: unknown }).extractedAt, 40);
  const extractedAt = extractedAtValue && Number.isFinite(Date.parse(extractedAtValue)) ? extractedAtValue : undefined;
  const rawModelTrace = (root as { modelTrace?: unknown }).modelTrace;
  const modelIdentity = (value: unknown): ClinicalFactsModelIdentity | undefined => {
    if (!value || typeof value !== "object") return undefined;
    const provider = boundedString((value as { provider?: unknown }).provider, 80);
    const model = boundedString((value as { model?: unknown }).model, 120);
    return provider && model ? { provider, model } : undefined;
  };
  const extractorIdentity = rawModelTrace && typeof rawModelTrace === "object"
    ? modelIdentity((rawModelTrace as { extractor?: unknown }).extractor)
    : undefined;
  const modelTrace = extractorIdentity ? { extractor: extractorIdentity } : undefined;
  const customerBindingHash = typeof (root as { customerBindingHash?: unknown }).customerBindingHash === "string" &&
    /^[a-f0-9]{64}$/.test((root as { customerBindingHash: string }).customerBindingHash)
    ? (root as { customerBindingHash: string }).customerBindingHash
    : undefined;
  const attestation = typeof (root as { attestation?: unknown }).attestation === "string" && /^hmac-sha256:[a-f0-9]{64}$/.test((root as { attestation: string }).attestation)
    ? (root as { attestation: string }).attestation
    : undefined;
  // 阳性症状:此处只做**结构校验**(字段存在、长度合理)。
  // 引用接地(quote 必须是病历原文子串)由运行时在拿得到原文的地方执行——
  // parseClinicalFacts 只接收模型输出,看不到病历,不能在这里假装校验过。
  // 接地失败的条目静默丢弃而非使整份失效:它只用于「不把存在的症状说成否认」这一个用途,
  // 少一条的后果是该症状退回纯规则判定(即现状),不会引入新错误。
  const rawAffirmed = (root as { affirmedSymptoms?: unknown }).affirmedSymptoms;
  const affirmedSymptoms = Array.isArray(rawAffirmed)
    ? rawAffirmed.flatMap((item) => {
        if (!item || typeof item !== "object") return [];
        const term = String((item as { term?: unknown }).term || "").trim();
        const quote = String((item as { quote?: unknown }).quote || "").trim();
        if (term.length < 1 || term.length > 20 || quote.length < 2) return [];
        return [{ term, quote }];
      }).slice(0, 40)
    : [];

  const disposition = semanticStatus === "unavailable"
    ? undefined
    : parseClinicalDisposition((root as { disposition?: unknown }).disposition);

  return {
    // An unavailable semantic check cannot carry forward findings from an earlier successful run.
    redFlags: semanticStatus === "unavailable" ? [] : redFlags,
    disposition,
    affirmedSymptoms: semanticStatus === "unavailable" ? undefined : affirmedSymptoms,
    encounterScope: semanticStatus === "unavailable" ? undefined : encounterScope,
    sourceFingerprint,
    sourceCoverage,
    sourceCharCount,
    semanticStatus,
    resultSource,
    unavailableReason: semanticStatus === "unavailable" ? unavailableReason : undefined,
    reviewStatus,
    attestationVersion,
    extractorVersion,
    promptVersion,
    extractedAt,
    modelTrace,
    customerBindingHash,
    attestation,
    discriminatorScreen: parseDiscriminatorScreen((root as { discriminatorScreen?: unknown }).discriminatorScreen),
  };
}

/**
 * 处置去向的结构校验。字段不合格时整段丢弃（undefined），不连累同一份输出里的 redFlags——
 * 与类目 finding 逐条隔离是同一原则。自由文本病名只限长度，不限词表。
 */
function parseClinicalDisposition(raw: unknown): ClinicalDisposition | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const setting = memberOf((raw as { setting?: unknown }).setting, DISPOSITION_SETTINGS);
  if (!setting) return undefined;
  const rawList = (raw as { mustNotMiss?: unknown }).mustNotMiss;
  const mustNotMiss = Array.isArray(rawList)
    ? rawList.flatMap((item): MustNotMissCondition[] => {
        if (!item || typeof item !== "object") return [];
        const condition = String((item as { condition?: unknown }).condition || "").trim();
        const plausibility = memberOf((item as { plausibility?: unknown }).plausibility, ["likely", "possible"] as const);
        const rawQuotes = (item as { evidenceQuotes?: unknown }).evidenceQuotes;
        const evidenceQuotes = Array.isArray(rawQuotes)
          ? [...new Set(rawQuotes
              .filter((value): value is string => typeof value === "string")
              .map((value) => value.trim())
              .filter((value) => value.length >= 2 && value.length <= 200))].slice(0, 4)
          : [];
        if (condition.length < 2 || condition.length > 60 || !plausibility || evidenceQuotes.length === 0) return [];
        const timeWindow = memberOf((item as { timeWindow?: unknown }).timeWindow, PRIORITY_EVALUATION_WINDOWS);
        return [{ condition, plausibility, evidenceQuotes, ...(timeWindow ? { timeWindow } : {}) }];
      }).slice(0, 6)
    : [];
  // 升档必须说出要排除什么；只写 setting 不给依据的升档不作数（outpatient_ok 本身不需要依据）。
  if (setting !== "outpatient_ok" && mustNotMiss.length === 0) return undefined;
  const missingInfo = boundedString((raw as { missingInfo?: unknown }).missingInfo, 120);
  const rationale = boundedString((raw as { rationale?: unknown }).rationale, 300);
  return {
    setting,
    mustNotMiss,
    ...(missingInfo ? { missingInfo } : {}),
    ...(rationale ? { rationale } : {}),
  };
}

const MAJOR_CLAUSE_BOUNDARY = /[。！？!?；;\n]/;
const NEW_ASSERTION_AFTER_COMMA = /^(?:但|但是|然而|不过|而|另有|同时)?\s*(?:(?:\d+|[一二两三四五六七八九十半数几多]+)\s*(?:小时|天|日|周|月|年)前\s*)?(?:既往|曾经|过去|此前|以往|当前|目前|现阶段|本次|今日|今天|今晨|今早|昨夜|昨晚|昨日|近来|近期)?\s*(?:否认|不是|并非|不曾|没有|并无|未见|未发现|未出现|未再|不再|不伴|从未|无|暂无|已排除|已除外|有|是|转为|突发|新发|出现|发生|排出|患有|确诊|诊断为|再次|复发)/;
const RESOLVED_WITHIN_QUOTE = /(?:现已|目前已|已经|已)(?:消失|缓解|好转|痊愈)|(?:未再|不再)(?:出现|发作|发生)|现无|目前无/;
const DIRECT_NEGATION_BEFORE_QUOTE = /(?:否认|不是(?!很|太|特别|十分|非常|明显|严重|剧烈|轻|重|持续|一直)|并非(?!很|太|特别|十分|非常|明显|严重|剧烈|轻|重|持续|一直)|不曾|没有|并无|未见|未发现|未提示|未出现|不伴|从未|无|暂无|已排除|已除外)[^，,。！？!?；;\n]{0,16}$/;
const NON_NEGATING_MODIFIER_BEFORE_QUOTE = /(?:无(?:明显|明确)?(?:诱因|原因|诱发因素)|无(?:痛性|菌性|创性|症状性|脉性|意识性))\s*$/;
const DIRECT_NEGATION_AFTER_QUOTE = /^\s*(?:已排除|已除外|未见(?:明显)?异常|未发现(?:明显)?异常|不支持|不考虑|不存在|阴性)/;

// Temporal/resolution markers that can ground a historical_or_stable_only quote on their own.
const ENCOUNTER_TEMPORAL_HISTORICAL_MARKER = /(?:既往|曾经|此前|过去|\d+\s*(?:天|周|月|年)前|已(?:治愈|痊愈|缓解|消失|恢复)|目前(?:已)?无|当前(?:已)?无|现(?:已)?无|无新发|未再发|恢复期|后遗)/;
// Stability markers （目前稳定/当前稳定/稳定期） also match DISEASE-CONTROL phrasing ("血压控制
// 稳定", "规律服药，病情平稳"), which describes the state of an underlying disease, not the
// resolution of the visit target. They can ground historical_or_stable_only only when the quote
// is not framed as disease control/medication management.
const ENCOUNTER_STABILITY_MARKER = /目前稳定|当前稳定|稳定期/;
const ENCOUNTER_DISEASE_CONTROL_FRAME = /控制|达标|平稳|规律服药|规律用药|服药|用药|治疗方案|血压|血糖|血脂/;

// 否定列表的分配式引用（构词式词法守卫，2026-09-28）：原文「否认视物旋转、肢体麻木无力、言语不清、
// 胸痛、黑蒙晕厥」，模型把列表开头的否定词分配到后面的项上，写成 quote「否认黑蒙晕厥」——语义对，
// 但不是逐字原文，于是判未落地、多跑一轮 5–6s 的引用修复（上线后生产 4 次事实层修复全是这一类；
// 提示词示例「否认黑便」「无胸痛」本身就是这种写法）。只对 status=negative 生效：阴性条目从不进入
// 安全门的风险类目（groundedPatientTriageCategories 只取 positive/possible）。改写为原文里
// 「否定词 … 该项」的逐字片段，下游再次落地核验照常通过；该项不在同一否定词引导、只以「、及和或与」
// 分隔的列表里（中间有逗号、句号或「但/伴/有」）时不改写，照旧交给修复轮。
const DISTRIBUTED_NEGATION_QUOTE = /^(?:否认|无|未见|未诉|没有|不伴)(.{2,40})$/;
// 列表头前只认闭集的主语/时间/连接词（「患者否认…」「病程中无…」）；任意前缀会把「肢体麻木无力、言语不清」
// 里的「无力」读成以「无」开头的否定列表。
const NEGATION_LIST_SEGMENT = /^((?:患者|病人|患儿|自诉|近日|近期|目前|现|平素|病程中|发病以来|并|亦|也|均|且){0,3})(?:否认|无|未见|未诉|没有|不伴)((?:[^、，,。！？!?；;：:\n及和或与]{1,16}(?:、|及|和|或|与))*)$/;
const NEGATION_LIST_BREAK = /但|却|伴|有|而|出现/;
const NEGATION_LIST_ITEM_END = /^(?:$|[、，,。！？!?；;\n及和或与等])/;

function reanchorDistributedNegationQuote(sourceText: string, quote: string): string | undefined {
  const item = quote.match(DISTRIBUTED_NEGATION_QUOTE)?.[1];
  if (!item) return undefined;
  let offset = sourceText.indexOf(item);
  while (offset >= 0) {
    const itemEnd = offset + item.length;
    if (NEGATION_LIST_ITEM_END.test(sourceText.slice(itemEnd, itemEnd + 1))) {
      let segmentStart = offset;
      while (segmentStart > 0 && !/[，,。！？!?；;：:\n]/.test(sourceText[segmentStart - 1])) segmentStart -= 1;
      const list = sourceText.slice(segmentStart, offset).match(NEGATION_LIST_SEGMENT);
      if (list && !NEGATION_LIST_BREAK.test(list[2])) return sourceText.slice(segmentStart + list[1].length, itemEnd);
    }
    offset = sourceText.indexOf(item, offset + 1);
  }
  return undefined;
}

/** 原文位置的语境判定（由调用方注入安全层的 recordMentionPolarityAt；本模块被安全层引用，不能反向依赖）。 */
export type MentionPolarityAt = (text: string, index: number) => "affirmed" | "negated" | "excluded";

/**
 * 引文按写法对回原文（2026-10-26 第二十一轮）：模型 quote 只差标点、引号、空白、全半角、计量单位前的
 * 中文数词、四诊字段写法（「脉象：弦」⇄「脉弦」）或拉丁字母单错（mmHp）时，换成病历原文片段，
 * 不再判未落地、不再多跑一轮 5–6s 的引用修复。逐字命中的不动；内容不同的不动（交给原有修复轮）。
 * 阳性/可疑条目对上的位置必须是患者本人此刻的肯定提及；阴性条目只排除他人/条件/未评估的提及。
 */
export function reanchorClinicalFactQuotes(facts: ClinicalFacts, sourceText: string, mentionPolarityAt?: MentionPolarityAt): ClinicalFacts {
  const align = (quote: string, mode: "affirmed" | "any"): string => {
    if (!quote || sourceText.includes(quote)) return quote;
    const aligned = alignQuoteToSource(quote, sourceText, {
      minNormalizedChars: 2,
      excludedAt: mentionPolarityAt
        ? (text, index) => {
            const polarity = mentionPolarityAt(text, index);
            return polarity === "excluded" || (mode === "affirmed" && polarity === "negated");
          }
        : undefined,
    });
    return aligned && aligned.status !== "exact" ? aligned.span : quote;
  };
  const redFlags = facts.redFlags.map((finding) => {
    const mode = finding.status === "positive" || finding.status === "possible" ? "affirmed" as const : "any" as const;
    const quote = align(finding.quote, mode);
    const escalationEvidenceQuotes = finding.escalationEvidenceQuotes?.map((item) => align(item, "affirmed"));
    return quote === finding.quote && escalationEvidenceQuotes === finding.escalationEvidenceQuotes
      ? finding
      : { ...finding, quote, ...(escalationEvidenceQuotes ? { escalationEvidenceQuotes } : {}) };
  });
  const affirmedSymptoms = facts.affirmedSymptoms?.map((item) => {
    const quote = align(item.quote, "affirmed");
    return quote === item.quote ? item : { ...item, quote };
  });
  const encounterScope = facts.encounterScope
    ? { ...facts.encounterScope, quote: align(facts.encounterScope.quote, "any") }
    : facts.encounterScope;
  const disposition = facts.disposition
    ? {
        ...facts.disposition,
        mustNotMiss: facts.disposition.mustNotMiss.map((item) => ({
          ...item,
          evidenceQuotes: item.evidenceQuotes.map((quote) => align(quote, "any")),
        })),
      }
    : facts.disposition;
  return {
    ...facts,
    redFlags,
    ...(affirmedSymptoms ? { affirmedSymptoms } : {}),
    ...(facts.encounterScope ? { encounterScope } : {}),
    ...(facts.disposition ? { disposition } : {}),
  };
}

/** 护栏 2:原文 grounding + positive 本地极性复核。 */
/**
 * T6 上消化道警示类目的边界（2026-10-27 第二十五轮，甲方 100 例 C069）：类目叫「上消化道警示征象」，标签也这么写，
 * 但模型会把消化道以外的恶性肿瘤线索（「母亲有乳腺癌史」＋左乳无痛性结节）也归到这里——提示词写明不属本类之后，
 * 同一份病历 10 次抽取仍有 4 次（改前 5 次），因为 18 类里没有更贴切的。引文（含升级引文）里一个受治理的消化道词
 *（本类 detection 的消化道恶性肿瘤、当前消化道症状、警示所见、体重下降与消化道语境各表）都没有时，改记 other_critical：
 * 处置档位不变，只是不再写成「上消化道警示征象」。词表与确定性门禁 hasUpperGiAlarmFeatureSignal 同源。
 */
const GI_ALARM_DETECTION_TERMS: string[] = (() => {
  const rule = (redFlagTriageJson.categoryRules as Array<{ id: string; detection?: Record<string, unknown> }>).find((item) => item.id === "gi_alarm");
  const detection = rule?.detection || {};
  return ["gastrointestinalMalignancy", "currentDigestiveSymptoms", "alarmDigestiveFindings", "weightLossTerms", "weightLossDigestiveContext"]
    .flatMap((key) => (Array.isArray(detection[key]) ? detection[key] as unknown[] : []))
    .filter((term): term is string => typeof term === "string" && term.length >= 2);
})();
// 病理写法（「胃窦腺癌」「食管鳞癌」）不含「胃癌」「食管癌」字样：器官词取本类消化道恶性肿瘤表去掉「癌」，后接四字内的癌、瘤也算。
const GI_MALIGNANCY_ORGAN_FORM = (() => {
  const rule = (redFlagTriageJson.categoryRules as Array<{ id: string; detection?: Record<string, unknown> }>).find((item) => item.id === "gi_alarm");
  const stems = (Array.isArray(rule?.detection?.gastrointestinalMalignancy) ? rule!.detection!.gastrointestinalMalignancy as unknown[] : [])
    .filter((term): term is string => typeof term === "string").map((term) => term.replace(/癌$/u, "")).filter(Boolean);
  return stems.length > 0 ? new RegExp(`(?:${stems.join("|")})[^，,。；;]{0,4}(?:癌|瘤)`, "u") : undefined;
})();
function giAlarmFindingWithoutDigestiveQuote(finding: RedFlagFinding): boolean {
  if (finding.category !== "gi_alarm") return false;
  const quoted = [finding.quote, ...(finding.escalationEvidenceQuotes || [])].join("；");
  if (GI_MALIGNANCY_ORGAN_FORM?.test(quoted)) return false;
  return !GI_ALARM_DETECTION_TERMS.some((term) => quoted.includes(term));
}

export function groundClinicalFacts(facts: ClinicalFacts, sourceText: string): ClinicalFacts {
  const scopeQuote = facts.encounterScope?.quote || "";
  const encounterScope = facts.encounterScope && sourceText.includes(scopeQuote) && (
    facts.encounterScope.status !== "historical_or_stable_only" ||
    ENCOUNTER_TEMPORAL_HISTORICAL_MARKER.test(scopeQuote) ||
    (ENCOUNTER_STABILITY_MARKER.test(scopeQuote) && !ENCOUNTER_DISEASE_CONTROL_FRAME.test(scopeQuote))
  )
    ? facts.encounterScope
    : undefined;
  const groundedRedFlags = facts.redFlags.map((f) => {
    if (f.status !== "negative" || sourceText.includes(f.quote)) return f;
    const quote = reanchorDistributedNegationQuote(sourceText, f.quote);
    return quote ? { ...f, quote } : f;
  }).filter((f) => {
    if (f.quote.length < 2 || !sourceText.includes(f.quote)) return false;
    if (f.status !== "positive" && f.status !== "possible") return true;
    return hasCurrentQuoteOccurrence(sourceText, f.quote, f.status === "possible");
  }).map((finding) => {
    if (finding.escalationRationale) {
      const evidenceQuotes = finding.escalationEvidenceQuotes || [];
      const escalationGrounded = evidenceQuotes.length >= 2 && evidenceQuotes.every((quote) =>
        sourceText.includes(quote) && hasCurrentQuoteOccurrence(sourceText, quote, false));
      if (!escalationGrounded) {
        const withoutInvalidEscalation = { ...finding };
        delete withoutInvalidEscalation.escalationRationale;
        delete withoutInvalidEscalation.escalationEvidenceQuotes;
        return finding.urgency === "emergency"
          ? { ...withoutInvalidEscalation, urgency: "urgent" as const, triageBasis: "urgent_review" as const }
          : withoutInvalidEscalation;
      }
    }
    // T6 cardiac category boundary: an isolated, non-acute chest-tightness complaint without any
    // category-specific danger companion is routine diagnostic context. A model may still overcall
    // it during a long batch; cap the entire class deterministically so identical records cannot
    // oscillate between ready and emergency across runs.
    if (isNonAcuteIsolatedChestTightnessFinding(finding, sourceText)) {
      return { ...finding, urgency: "routine" as const, triageBasis: "routine_care" as const };
    }
    // T6 neuro category boundary: plain headache/dizziness clarify-level overcall → routine
    // diagnostic context. Governed danger boundary blocks the downgrade whenever any emergency
    // symptom / acute-onset qualifier / posterior-circulation sign is present in the same sentence.
    if (isBenignHeadSymptomNeuroFinding(finding, sourceText)) {
      return { ...finding, urgency: "routine" as const, triageBasis: "routine_care" as const };
    }
    // 明确轻度腹痛且同一事件无突发剧烈、进行性加重、腹膜刺激征、反复呕吐、
    // 高热或出血等危险组合时，不能只因“腹痛”症状名被模型升为 urgent/emergency。
    // 保留 clarify 以便门诊继续追问，而不把该类普通当前症状并入红旗处置。
    if (isExplicitlyLowRiskAbdominalPainFinding(finding, sourceText)) {
      return { ...finding, urgency: "clarify" as const, triageBasis: "clarification_needed" as const };
    }
    // 38–40℃ 发热伴寒战需要优先评估，但在原文同时明确神志和呼吸稳定、且无循环/意识/呼吸危象时，
    // 不能由语义模型单独升级为脓毒症 emergency。极高热(>=40℃)仍由确定性生命体征门禁处理。
    if (isExplicitlyStableNonExtremeFeverFinding(finding, sourceText)) {
      return { ...finding, urgency: "urgent" as const, triageBasis: "urgent_review" as const };
    }
    // 重度高血压只凭血压读数、病历没有急性靶器官表现：最多 urgent（2017 ACC/AHA、ACEP；与确定性门禁 severeHypertensionTargetOrganSign 同一张表）。
    if (isAsymptomaticSevereHypertensionFinding(finding, sourceText)) {
      return { ...finding, urgency: "urgent" as const, triageBasis: "urgent_review" as const };
    }
    if (giAlarmFindingWithoutDigestiveQuote(finding)) return { ...finding, category: "other_critical" as const };
    if (finding.category !== "gi_bleed" || finding.subject !== "patient" || finding.status !== "positive") {
      return finding;
    }
    // 明确少量、鲜红、肛门直肠来源的便血：最多 urgent，也不走下面「多日/反复即升急诊」的上调（BSG 2019：Oakland ≤8 可门诊处理）。
    if (isExplicitlyMinorRectalBleedingFinding(finding, sourceText)) {
      return finding.urgency === "emergency"
        ? { ...finding, urgency: "urgent" as const, triageBasis: "urgent_review" as const }
        : finding;
    }
    let offset = sourceText.indexOf(finding.quote);
    while (offset >= 0) {
      let sentenceStart = offset;
      while (sentenceStart > 0 && !MAJOR_CLAUSE_BOUNDARY.test(sourceText[sentenceStart - 1])) sentenceStart -= 1;
      let sentenceEnd = offset + finding.quote.length;
      while (sentenceEnd < sourceText.length && !MAJOR_CLAUSE_BOUNDARY.test(sourceText[sentenceEnd])) sentenceEnd += 1;
      if (hasMajorActiveGiBleedingLanguage(sourceText.slice(sentenceStart, sentenceEnd))) {
        return { ...finding, urgency: "emergency" as const, triageBasis: "major_active_bleeding" as const };
      }
      offset = sourceText.indexOf(finding.quote, offset + finding.quote.length);
    }
    return finding;
  });
  const groundedAffirmedSymptoms = facts.affirmedSymptoms?.filter((item) =>
    item.quote.length >= 2 &&
    sourceText.includes(item.quote) &&
    hasCurrentQuoteOccurrence(sourceText, item.quote, false));
  return {
    ...facts,
    encounterScope,
    redFlags: groundedRedFlags,
    ...(facts.affirmedSymptoms ? { affirmedSymptoms: groundedAffirmedSymptoms } : {}),
  };
}

/** 引文在原文里至少有一处是当前（非既往、非已缓解、非被否认）的提及；指南判别项小任务的接地也用它（第二十一轮）。 */
export function quoteHasCurrentOccurrence(sourceText: string, quote: string): boolean {
  return hasCurrentQuoteOccurrence(sourceText, quote, false);
}

function hasCurrentQuoteOccurrence(sourceText: string, quote: string, allowUncertain: boolean): boolean {
  let offset = sourceText.indexOf(quote);
  while (offset >= 0) {
    if (isCurrentQuoteOccurrence(sourceText, quote, offset, allowUncertain)) return true;
    offset = sourceText.indexOf(quote, offset + quote.length);
  }
  return false;
}

// 同句急性线索覆盖：极性模块把“昨夜/昨晚”一律视为历史，但“昨夜突发夜间阵发性呼吸困难”是
// 本次急性事件。quote 所在硬句内若有未被远 past 锚点（半年前/N年前/既往/曾）限定、未被局部否定
// （无/未/否认）的急性起病或加重线索，则该 quote 仍按当前事件 grounding。缓解/否认等后续检查
// 在此之后照常执行，不会复活已缓解事件。
const SENTENCE_ACUTE_ONSET_MARKER = /(?:突发|突然|新发|再发|复发|又发|刚刚|刚才|方才|明显加重|进行性加重|快速加重|加重|端坐呼吸|不能平卧|无法平卧|夜间阵发)/;
const DISTANT_PAST_ANCHOR = /(?:既往|曾经|曾|当时|多年前|数年前|(?:\d+|[一二两三四五六七八九十半数几多]+)\s*(?:年|个月|月|周)前)/;

function hasSameSentenceAcuteCue(sourceText: string, quoteStart: number): boolean {
  let sentenceStart = quoteStart;
  while (sentenceStart > 0 && !MAJOR_CLAUSE_BOUNDARY.test(sourceText[sentenceStart - 1])) sentenceStart -= 1;
  let sentenceEnd = quoteStart;
  while (sentenceEnd < sourceText.length && !MAJOR_CLAUSE_BOUNDARY.test(sourceText[sentenceEnd])) sentenceEnd += 1;
  const sentence = sourceText.slice(sentenceStart, sentenceEnd);
  for (const match of sentence.matchAll(new RegExp(SENTENCE_ACUTE_ONSET_MARKER.source, "g"))) {
    const cueIndex = match.index ?? 0;
    let clauseStart = cueIndex;
    while (clauseStart > 0 && !/[，,、]/.test(sentence[clauseStart - 1])) clauseStart -= 1;
    const beforeCue = sentence.slice(clauseStart, cueIndex);
    if (DISTANT_PAST_ANCHOR.test(beforeCue)) continue;
    // 线索紧贴在否认词后面（「无加重」「否认突发」）：与确定性门的近期/当前线索窗读同一条边界（cardiac-pain-lexicon）。
    if (cueGovernedByLocalNegation(beforeCue)) continue;
    return true;
  }
  return false;
}

function isCurrentQuoteOccurrence(sourceText: string, quote: string, quoteStart: number, allowUncertain: boolean): boolean {
  const quoteEnd = quoteStart + quote.length;
  let sentenceStart = quoteStart;
  while (sentenceStart > 0 && !MAJOR_CLAUSE_BOUNDARY.test(sourceText[sentenceStart - 1])) sentenceStart -= 1;
  let sentenceEnd = quoteEnd;
  while (sentenceEnd < sourceText.length && !MAJOR_CLAUSE_BOUNDARY.test(sourceText[sentenceEnd])) sentenceEnd += 1;

  const sentence = sourceText.slice(sentenceStart, sentenceEnd);
  const relativeQuoteStart = quoteStart - sentenceStart;
  let localStart = 0;
  for (const match of sentence.slice(0, relativeQuoteStart).matchAll(/[，,]/g)) {
    const commaEnd = (match.index || 0) + match[0].length;
    if (NEW_ASSERTION_AFTER_COMMA.test(sentence.slice(commaEnd))) localStart = commaEnd;
  }
  const localQuoteStart = relativeQuoteStart - localStart;
  const localQuoteEnd = localQuoteStart + quote.length;
  const localSentence = sentence.slice(localStart).replace(/^\s+/, "");
  const trimmedPrefix = sentence.slice(localStart).length - localSentence.length;
  const quoteStartInClause = Math.max(0, localQuoteStart - trimmedPrefix);
  const quoteEndInClause = Math.max(quoteStartInClause + quote.length, localQuoteEnd - trimmedPrefix);
  const beforeQuote = localSentence.slice(0, quoteStartInClause);
  const afterQuote = localSentence.slice(quoteEndInClause);

  const polarity = clinicalClausePolarity(quote);
  if (polarity !== "affirmed" && !(allowUncertain && polarity === "uncertain")) return false;
  if (DIRECT_NEGATION_BEFORE_QUOTE.test(beforeQuote) && !NON_NEGATING_MODIFIER_BEFORE_QUOTE.test(beforeQuote)) return false;
  if (clinicalEventTemporalScopeAt(sourceText, quoteStart, quote.length, { groundingQuote: true }) !== "current" &&
      !hasSameSentenceAcuteCue(sourceText, quoteStart)) return false;
  if (/^\s*(?:病史|史)/.test(afterQuote)) return false;
  if (DIRECT_NEGATION_AFTER_QUOTE.test(afterQuote)) return false;
  if (RESOLVED_WITHIN_QUOTE.test(quote)) return false;

  const escapedQuote = escapeRegExp(quote);
  const directlyResolved = new RegExp(
    `${escapedQuote}[，,\\s]{0,4}(?:(?:现已|目前已|已经|已)(?:消失|缓解|好转|痊愈)|(?:未再|不再)(?:出现|发作|发生)|(?:现已|目前已)(?:无|没有))`,
  );
  return !directlyResolved.test(localSentence);
}

/**
 * 消费层慢性基线判别（与提取层 quote 底线同一类别规则，但能看到完整原文）：
 * cardiac/respiratory 类 emergency finding 的 quote 若只是劳力/活动诱发的基线症状
 * （“平路气短”“活动后气促”），且原文存在已知慢性心肺肾疾病背景或慢性病程，并且 quote 所在
 * 硬句没有任何急性变化线索（夜间阵发/端坐/不能平卧/新发/突发/加重/不缓解/胸痛大汗），
 * 则不升级为急性红旗——只保留为可见的优先复核提示（additive-only，不删除任何确定性结论）。
 * 含混情形（无劳力限定、无疾病背景）一律返回 false，维持保守升级（fail-closed）。
 */
function chronicBaselineFramedFinding(finding: RedFlagFinding, sourceText: string): boolean {
  if (finding.category !== "cardiac" && finding.category !== "respiratory") return false;
  if (finding.status !== "positive" || finding.urgency !== "emergency") return false;
  if (ACUTE_ESCALATION_MARKER.test(finding.quote)) return false;
  const quoteExertional = BASELINE_EXERTIONAL_MARKER.test(finding.quote);
  let offset = sourceText.indexOf(finding.quote);
  let sawOccurrence = false;
  let sawCourseInSentence = false;
  while (offset >= 0) {
    sawOccurrence = true;
    let sentenceStart = offset;
    while (sentenceStart > 0 && !MAJOR_CLAUSE_BOUNDARY.test(sourceText[sentenceStart - 1])) sentenceStart -= 1;
    let sentenceEnd = offset + finding.quote.length;
    while (sentenceEnd < sourceText.length && !MAJOR_CLAUSE_BOUNDARY.test(sourceText[sentenceEnd])) sentenceEnd += 1;
    const sentence = sourceText.slice(sentenceStart, sentenceEnd);
    if (ACUTE_ESCALATION_MARKER.test(sentence)) return false;
    // 急性线索表里的「胸痛」按构词式补齐：引文之外同句另有一处当前、肯定的胸部疼痛（「活动后气促3年，近日伴胸骨后疼痛」）也不是基线。
    // 引文自身那一处不算（「劳累后胸骨后疼痛反复3年」的引文照旧按慢性基线判）。
    if (composedCardiacPainAffirmedInSpan(sourceText, sentenceStart, sentenceEnd, { start: offset, end: offset + finding.quote.length })) return false;
    if (!quoteExertional) {
      let clauseStart = offset;
      while (clauseStart > sentenceStart && !/[，,、]/.test(sourceText[clauseStart - 1])) clauseStart -= 1;
      let clauseEnd = offset + finding.quote.length;
      while (clauseEnd < sentenceEnd && !/[，,、]/.test(sourceText[clauseEnd])) clauseEnd += 1;
      if (!BASELINE_EXERTIONAL_MARKER.test(sourceText.slice(clauseStart, clauseEnd))) return false;
    }
    if (CHRONIC_COURSE_MARKER.test(sentence)) sawCourseInSentence = true;
    offset = sourceText.indexOf(finding.quote, offset + finding.quote.length);
  }
  if (!sawOccurrence) return false;
  return CARDIOPULMONARY_BASELINE_CONTEXT.test(sourceText) || sawCourseInSentence;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function boundedString(value: unknown, maxLength: number): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, maxLength) : undefined;
}

function memberOf<const T extends readonly string[]>(value: unknown, values: T): T[number] | undefined {
  return typeof value === "string" && values.includes(value as T[number]) ? value as T[number] : undefined;
}

function escalationExplanation(finding: RedFlagFinding): string {
  if (!finding.escalationRationale || !finding.escalationEvidenceQuotes?.length) return "";
  return `。${finding.escalationRationale}。相关患者原文：${finding.escalationEvidenceQuotes.join("、")}`;
}

export type StructuredRedFlagEvidence = {
  category: BackstopRedFlagCategory;
  sourceQuote: string;
  escalationRationale?: string;
  evidenceQuotes: string[];
};

/**
 * 将语义升级依据保留为结构化数据，供页面用 evidence chips 呈现。
 * 不把理由和逐字证据重新拼进一条告警字符串，避免括号嵌套和同句重复。
 */
export function structuredRedFlagEvidenceFromFacts(
  facts: ClinicalFacts | undefined,
  sourceText: string,
): StructuredRedFlagEvidence[] {
  if (!facts || facts.redFlags.length === 0) return [];
  const grounded = groundClinicalFacts(facts, sourceText).redFlags;
  const categories = new Set<BackstopRedFlagCategory>();
  const evidence: StructuredRedFlagEvidence[] = [];
  for (const finding of grounded) {
    if (
      finding.subject !== "patient" ||
      finding.status !== "positive" ||
      finding.urgency !== "emergency" ||
      chronicBaselineFramedFinding(finding, sourceText) ||
      categories.has(finding.category)
    ) continue;
    categories.add(finding.category);
    evidence.push({
      category: finding.category,
      sourceQuote: finding.quote,
      ...(finding.escalationRationale ? { escalationRationale: finding.escalationRationale } : {}),
      evidenceQuotes: [...new Set([finding.quote, ...(finding.escalationEvidenceQuotes || [])])].slice(0, 8),
    });
  }
  return evidence;
}

/**
 * 护栏 3+4:语义分诊合并(同步)。返回**待追加**的红旗消息:仅 grounded、positive 且 emergency、
 * 且类目尚未被确定性红旗覆盖的 finding 才生成消息。绝不移除 existingRedFlags 中的任何一条。
 * facts 缺省(默认关闭)时返回空数组 → no-op。
 */
/**
 * 语义层只为**病历明确写出的现症**提示和限制给药（2026-10-13，owner 决定；甲方 10.12 测评 10 例里 4 例
 * 「不该出红旗」，生产当天一例 29 岁「反复胸闷心悸半月」被提示「心血管相关表现需优先复核」）。
 *
 * 打开时（默认）：status=possible 的线索、「分不清是本人还是他人」的线索、开方前处置去向里「还差一个信息」
 * 一档，以及「宜先专科评估」一档里仅仅「不能排除」（plausibility=possible）的情况，都不再产生提示，也不再进入
 *「正式采纳前需优先完成临床评估」而限制给药——它们交给追问环节的一道急症澄清题处理。病历依据已经指向的情况
 *（plausibility=likely，如影像已提示占位）照旧要求先做专科评估。
 * 不变的部分：确定性层全部照旧（危急体征、病历明写的出血/卒中/胸痛伴大汗等）；语义层 status=positive 的
 * 发现照旧（emergency 是红旗，urgent / clarify 提示并要求优先评估——「晕倒后被家人扶起」是病历明写的事件，
 * 不是推测）；处置去向为立即急诊仍是红旗。
 * `CDSS_REDFLAG_EXPLICIT_ONLY=false` 恢复此前口径，无需重新构建。
 */
export function redFlagExplicitOnly(): boolean {
  return process.env.CDSS_REDFLAG_EXPLICIT_ONLY !== "false";
}

export function additiveRedFlagsFromFacts(
  facts: ClinicalFacts | undefined,
  sourceText: string,
  existingRedFlags: readonly string[],
): string[] {
  if (!facts || facts.redFlags.length === 0) return [];
  const grounded = groundClinicalFacts(facts, sourceText).redFlags;
  const additions: string[] = [];
  const coveredCategories = new Set<BackstopRedFlagCategory>();
  for (const finding of grounded) {
    if (finding.subject !== "patient") continue;
    if (finding.status !== "positive" || finding.urgency !== "emergency") continue;
    // 已知慢性心肺疾病背景下的劳力性基线症状（无急性线索）不升级为急性红旗；
    // 该事实仍经 semanticTriageAdvisoriesFromFacts 以优先复核形式保持可见。
    if (chronicBaselineFramedFinding(finding, sourceText)) continue;
    if (coveredCategories.has(finding.category)) continue;
    const message = RED_FLAG_MESSAGE[finding.category];
    // 若确定性层已就该类目给出红旗(消息包含类目关键词),不重复追加。
    const alreadyCovered = existingRedFlags.some((existing) => overlapsCategory(existing, finding.category));
    if (alreadyCovered) continue;
    coveredCategories.add(finding.category);
    additions.push(message);
  }
  return additions;
}

/**
 * Preserve the model's non-emergency triage output as a visible, non-blocking clinical advisory.
 * The model owns semantic classification; this function only enforces source grounding, status/urgency
 * compatibility and category-level de-duplication.
 */
export function semanticTriageAdvisoriesFromFacts(
  facts: ClinicalFacts | undefined,
  sourceText: string,
): string[] {
  if (!facts || facts.redFlags.length === 0) return [];
  const grounded = groundClinicalFacts(facts, sourceText).redFlags;
  const advisories: string[] = [];
  const coveredCategories = new Set<BackstopRedFlagCategory>();
  for (const finding of grounded) {
    if (finding.subject === "other") continue;
    if (finding.subject === "uncertain") {
      if (redFlagExplicitOnly()) continue;
      if (coveredCategories.has(finding.category)) continue;
      coveredCategories.add(finding.category);
      advisories.push(`请确认“${finding.quote}”描述的是患者本人还是他人；确认前不据此改变患者分诊。`);
      continue;
    }
    if (finding.status !== "positive" && finding.status !== "possible") continue;
    if (redFlagExplicitOnly() && finding.status !== "positive") continue;
    // 被消费层判别为劳力性慢性基线的 emergency finding 降级为可见的优先复核提示：
    // 保持 additive-only 的可追溯性，但不形成急性红旗。
    const demotedBaselineEmergency = finding.urgency === "emergency" && chronicBaselineFramedFinding(finding, sourceText);
    if (finding.urgency !== "emergency" && finding.urgency !== "urgent" && finding.urgency !== "clarify" && !demotedBaselineEmergency) continue;
    if (coveredCategories.has(finding.category)) continue;
    coveredCategories.add(finding.category);
    const action = finding.urgency === "emergency" && !demotedBaselineEmergency
      // 第五十九轮：原句后半「本条语义发现不单独形成硬门」是系统内部说法，随 safetyGate.advisories 交付给了甲方（百例阅卷 5 份急症都有）。
      ? "建议立即由接诊医生现场复核并按复核结果处置"
      : finding.urgency === "urgent" || demotedBaselineEmergency
        ? URGENT_ADVISORY_ACTION
        : "建议在本轮问诊中澄清";
    advisories.push(`${TRIAGE_ADVISORY_MESSAGE[finding.category]}，${action}。原文依据：“${finding.quote}”${escalationExplanation(finding)}`);
  }
  return advisories;
}

/**
 * Grounded model findings that require priority assessment or one disposition-changing clarification
 * before formal prescription adoption. This is derived from structured model semantics rather than a
 * symptom list: emergency findings hard-stop, while urgent/clarify findings keep M03 available but
 * prevent an unresolved risk question from silently becoming a full-dose prescription.
 */
export function priorityEvaluationItemsFromFacts(
  facts: ClinicalFacts | undefined,
  sourceText: string,
): string[] {
  if (!facts || facts.redFlags.length === 0) return [];
  const grounded = groundClinicalFacts(facts, sourceText).redFlags;
  const items: string[] = [];
  const coveredCategories = new Set<BackstopRedFlagCategory>();
  for (const finding of grounded) {
    if (finding.subject !== "patient" ||
        (finding.status !== "positive" && finding.status !== "possible") ||
        (finding.urgency !== "emergency" && finding.urgency !== "urgent" && finding.urgency !== "clarify")) continue;
    if (redFlagExplicitOnly() && finding.status !== "positive") continue;
    if (coveredCategories.has(finding.category)) continue;
    coveredCategories.add(finding.category);
    const action = finding.urgency === "emergency"
      ? "需立即现场复核并完成相应处置后再评估处方"
      : finding.urgency === "urgent"
        ? URGENT_PRESCRIPTION_ACTION
        : "处方前需澄清";
    items.push(`${TRIAGE_ADVISORY_MESSAGE[finding.category]}；${action}。原文依据：“${finding.quote}”${escalationExplanation(finding)}`);
  }
  return items;
}

type GroundedDisposition = {
  setting: Exclude<DispositionSetting, "outpatient_ok">;
  conditions: string[];
  quote: string;
  missingInfo?: string;
  /** 接地成立的各条「必须排除」里最紧的评估时限（只对 urgent_specialist 有意义）。 */
  timeWindow?: PriorityEvaluationWindowId;
};

/**
 * 处置去向的接地：每条「必须排除」至少要有一条原文逐字、且为当前（非既往/非已缓解/非被否认）的依据，
 * 否则该条不参与升级；一条都接不上地，整段不参与。疑似本身就是这一层要处理的对象
 * （「考虑胰腺癌」），所以当前性核验允许不确定措辞。
 */
function groundedDisposition(facts: ClinicalFacts | undefined, sourceText: string, likelyOnly = false): GroundedDisposition | undefined {
  const disposition = facts?.disposition;
  if (!disposition || disposition.setting === "outpatient_ok") return undefined;
  const grounded = disposition.mustNotMiss.flatMap((item) => {
    if (likelyOnly && item.plausibility !== "likely") return [];
    const quotes = item.evidenceQuotes.filter((quote) =>
      sourceText.includes(quote) && hasCurrentQuoteOccurrence(sourceText, quote, true));
    return quotes.length > 0 ? [{ ...item, evidenceQuotes: quotes }] : [];
  });
  if (grounded.length === 0) return undefined;
  const ordered = [...grounded].sort((left, right) =>
    (left.plausibility === "likely" ? 0 : 1) - (right.plausibility === "likely" ? 0 : 1));
  const windows = grounded.map((item) => item.timeWindow).filter((value): value is PriorityEvaluationWindowId => Boolean(value));
  const timeWindow = windows.length > 0
    ? PRIORITY_EVALUATION_WINDOWS.find((window) => windows.includes(window))
    : undefined;
  return {
    setting: disposition.setting,
    // 模型有时把「需排除」写进待排除项（「需排除凝血功能障碍…」），各出口套进「（需排除：X）」「先完成评估（需排除X）」就重复了（第四十轮，11.05 病历8）。
    conditions: [...new Set(ordered.map((item) => item.condition.replace(/^(?:(?:需|应|须)?(?:排除|除外)[：:]?\s*)+/u, "").trim() || item.condition))].slice(0, 3),
    quote: ordered[0].evidenceQuotes[0],
    ...(disposition.missingInfo ? { missingInfo: disposition.missingInfo } : {}),
    ...(timeWindow ? { timeWindow } : {}),
  };
}

/**
 * 「宜先由西医相关专科尽快评估」那一项的评估时限：与 dispositionPriorityItemsFromFacts 同一份接地结果
 *（同样只认 likely，当只认明确现症时）。模型没写时返回 undefined，由调用方按缺省 3 天内。
 */
/**
 * 「宜先专科评估」这一项的时限、要排除的情况与第一条原文依据（第二十一轮）。门禁里这一项常因与类目条目引同一句原文而不单列，
 * 时限就挂到那条类目条目上（B006：模型给了 24 小时内，复诊仍写 3 天内）。
 */
export function dispositionPriorityTargetFromFacts(
  facts: ClinicalFacts | undefined,
  sourceText: string,
): { window: PriorityEvaluationWindowId; conditions: string[]; quote: string } | undefined {
  if (facts?.disposition?.setting !== "urgent_specialist") return undefined;
  // 只定复诊多快，不定给不给剂量：「可能」的必须排除项也取它的时限（B010：模型给疑似酮症酸中毒 24 小时内，
  // 「只认明确现症」把这一段滤掉后复诊仍写 3 天内）。扣不扣剂量仍按 dispositionPriorityItemsFromFacts 的口径。
  const disposition = groundedDisposition(facts, sourceText, false);
  if (!disposition || disposition.setting !== "urgent_specialist" || !disposition.timeWindow) return undefined;
  return { window: disposition.timeWindow, conditions: disposition.conditions, quote: disposition.quote };
}

export function dispositionPriorityWindowFromFacts(
  facts: ClinicalFacts | undefined,
  sourceText: string,
): PriorityEvaluationWindowId | undefined {
  const requested = facts?.disposition?.setting;
  if (requested !== "urgent_specialist") return undefined;
  const disposition = groundedDisposition(facts, sourceText, redFlagExplicitOnly());
  return disposition?.setting === "urgent_specialist" ? disposition.timeWindow : undefined;
}

/**
 * 处置去向形成的开方前评估项（扣剂量，医生评估后解除）。已有类目条目引用了同一原文时不重复。
 */
export function dispositionPriorityItemsFromFacts(
  facts: ClinicalFacts | undefined,
  sourceText: string,
  existingItems: readonly string[] = [],
): string[] {
  // 只认明确现症时（redFlagExplicitOnly），「宜先专科评估」一档只在病历依据已经指向该情况（plausibility=likely，
  // 如影像已提示占位）时才扣剂量；仅仅「不能排除」（possible）的不再扣。立即急诊一档不受影响。
  const requested = facts?.disposition?.setting;
  const disposition = groundedDisposition(facts, sourceText, redFlagExplicitOnly() && requested === "urgent_specialist");
  // 「还差一个信息」交给追问环节（dispositionAdvisoriesFromFacts），不在这里扣剂量：9/26 配对实测，
  // 把它算作开方前评估项时，120 例真实儿科问诊里 101 例被拦——信息少本来就是问诊的常态。
  if (!disposition || disposition.setting === "insufficient_info") return [];
  if (existingItems.some((item) => item.includes(`“${disposition.quote}”`))) return [];
  const conditions = disposition.conditions.join("、");
  const lead = disposition.setting === "emergency"
    ? `开方前处置去向：现有资料提示需立即急诊评估（需排除：${conditions}）；需立即现场复核并完成相应处置后再评估处方`
    : disposition.setting === "urgent_specialist"
      ? `开方前处置去向：宜先由西医相关专科尽快评估（需排除：${conditions}）；处方前需完成评估`
      : `开方前处置去向：需先澄清${disposition.missingInfo ? `「${disposition.missingInfo}」` : "关键信息"}以排除${conditions}；处方前需澄清`;
  return [`${lead}。原文依据：“${disposition.quote}”`];
}

/** 处置去向为「还差一个关键信息」时的可见提示（不扣剂量），供医生在本轮问诊里补问。 */
export function dispositionAdvisoriesFromFacts(
  facts: ClinicalFacts | undefined,
  sourceText: string,
): string[] {
  const disposition = groundedDisposition(facts, sourceText);
  if (!disposition || disposition.setting !== "insufficient_info" || redFlagExplicitOnly()) return [];
  return [`建议补问${disposition.missingInfo ? `「${disposition.missingInfo}」` : "关键信息"}，以排除${disposition.conditions.join("、")}。原文依据：“${disposition.quote}”`];
}

/** 处置去向为立即急诊时追加的语义红旗（与类目红旗同一通道、同一 additive-only 纪律）。 */
export function dispositionEmergencyRedFlagsFromFacts(
  facts: ClinicalFacts | undefined,
  sourceText: string,
): string[] {
  const disposition = groundedDisposition(facts, sourceText);
  if (!disposition || disposition.setting !== "emergency") return [];
  return [`现有资料提示需立即急诊评估（需排除：${disposition.conditions.join("、")}），原文依据：“${disposition.quote}”`];
}

const CATEGORY_DEDUP_KEYWORDS: Record<BackstopRedFlagCategory, RegExp> = {
  cardiac: /心血管|冠脉|胸痛|胸闷/,
  syncope: /晕厥|黑矇|意识丧失/,
  neuro: /神经系统|剧烈头痛|意识改变|言语不清|肢体无力/,
  gi_bleed: /消化道出血|呕血|黑便|便血/,
  // 去重关键词刻意与 gi_bleed 不重叠：两类同现时（胃癌术后 + 黑便）必须各自保留一条，
  // 一条是出血处置、一条是恶性梗阻排查，合并会丢掉后者。
  gi_alarm: /上消化道警示|吞咽困难|进食梗阻|噎膈|恶性梗阻|不明原因消瘦/,
  bleeding: /咯血|阴道流血|外伤出血|出血不止|急性出血/,
  acute_abdomen: /急腹症|腹痛|腹胀/,
  respiratory: /呼吸困难|端坐呼吸|呼吸循环/,
  sepsis: /脓毒症|寒战|严重感染/,
  mental_crisis: /自杀|自伤|伤害他人|轻生/,
  shock: /休克|循环灌注|低血压/,
  anaphylaxis: /严重过敏|过敏性休克|气道受累/,
  obstetric: /产科|妊娠|孕期|阴道流血/,
  pediatric_critical: /儿童|患儿|发绀|精神萎靡/,
  poisoning: /中毒|药物过量|毒物/,
  metabolic: /低血糖|代谢紊乱|酮症酸中毒/,
  vital_instability: /生命体征|血压|心率|脉搏|呼吸频率|血氧|体温/,
  other_critical: /急危重|立即改变处置|优先复核/,
};

/**
 * Categories already represented by grounded, current patient findings.
 * Consumers use this to de-duplicate only the same risk category instead of allowing one semantic
 * finding to suppress unrelated deterministic fallback advisories.
 */
export function groundedPatientTriageCategories(
  facts: ClinicalFacts | undefined,
  sourceText: string,
): ReadonlySet<BackstopRedFlagCategory> {
  if (!facts || facts.redFlags.length === 0) return new Set();
  return new Set(
    groundClinicalFacts(facts, sourceText).redFlags
      .filter((finding) =>
        finding.subject === "patient" &&
        (finding.status === "positive" || finding.status === "possible") &&
        (finding.urgency === "emergency" || finding.urgency === "urgent" || finding.urgency === "clarify"))
      .map((finding) => finding.category),
  );
}

function overlapsCategory(existingMessage: string, category: BackstopRedFlagCategory): boolean {
  return CATEGORY_DEDUP_KEYWORDS[category].test(existingMessage);
}

function safeJsonParse(text: string): unknown {
  try {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

export const CLINICAL_FACTS_EXTRACTION_SYSTEM_PROMPT =
  "你是门诊安全分诊和就诊目标分层的结构化临床语义判断器。理解口语、否定、时序、严重程度和当前状态；把普通症状与真正急诊级红旗分开，并判断本次是否存在当前治疗目标；不得补充患者未写明的信息。";

/** 提示词里「类目 → 可用急诊依据键」一表，直接由解析用的 CATEGORY_EMERGENCY_BASES 生成，两边不会各写各的。 */
function emergencyTriageBasesByCategoryPromptLines(): string {
  return (Object.keys(CATEGORY_EMERGENCY_BASES) as BackstopRedFlagCategory[])
    .map((category) => `  "${category}"：${[...CATEGORY_EMERGENCY_BASES[category]].map((basis) => `"${basis}"`).join("、")}`)
    .join("\n");
}

export function buildClinicalFactsExtractionPrompt(text: string): string {
  const categories = Object.entries(BACKSTOP_RED_FLAG_CATEGORIES)
    .map(([key, label]) => `  "${key}"（${label}）`)
    .join("\n");
  const governedCategoryRules = redFlagTriageJson.categoryRules.map((rule) =>
    `- ${rule.id}｜症状：${rule.symptoms.join("、")}｜限定维度：${rule.qualifiers.join("、")}｜危险伴随：${rule.dangerCompanions.join("、") || "无"}｜硬门条件：${rule.hardGateRequires}`,
  ).join("\n");
  return [
    "从下面【临床文本】中识别急危重红旗线索。先在内部完成口语归一、否定与时序判断，只输出**一个 JSON 对象**，不要正文/代码围栏/解释。",
    "格式：{\"disposition\":{\"setting\":<emergency|urgent_specialist|insufficient_info|outpatient_ok>,\"mustNotMiss\":[{\"condition\":<自由文本病名或情况>,\"plausibility\":<likely|possible>,\"evidenceQuotes\":[<1-4条原文逐字片段>],\"timeWindow\":<within_24h|within_48h|within_3d|within_2w，仅 setting=urgent_specialist 时写>}],\"missingInfo\":<可选：最该问的一个问题>,\"rationale\":<一句话>},\"redFlags\":[{\"category\":<类目键>,\"subject\":<patient|other|uncertain>,\"status\":<positive|possible|negative|historical|unknown>,\"urgency\":<emergency|urgent|clarify|routine>,\"triageBasis\":<处置依据键>,\"quote\":<原文逐字片段>,\"escalationRationale\":<可选：多线索合成升级理由>,\"escalationEvidenceQuotes\":<可选：2-6条原文逐字片段>}],\"affirmedSymptoms\":[{\"term\":<症状名>,\"quote\":<原文逐字片段>}],\"encounterScope\":{\"status\":<active_current_target|historical_or_stable_only|unclear>,\"quote\":<原文逐字片段>}}",
    "affirmedSymptoms：文本中**明确陈述为存在**的症状，不限于红旗类目，常见如瘀斑、肿胀、乏力、纳差、腰酸、多梦等一律照收；每条 quote 必须逐字来自原文。被否定的（无X、否认X）与未提及的一律不收。该字段仅用于核对后续结论有没有把已记录的症状误写成否认，不参与任何分级判定。",
    "类目键只能取以下之一：",
    categories,
    "T6 类目组合边界（用于语义发现与澄清；不得把词表做无差别组合，也不得由模型单独形成硬门）：",
    governedCategoryRules,
    "处置依据键只能取以下之一：",
    Object.entries(TRIAGE_BASIS).map(([key, label]) => `  \"${key}\"（${label}）`).join("\n"),
    // 2026-10-19：此前提示词只列了全部依据键，没说每个类目能配哪几个；模型把腹部外伤、胰腺炎、肠梗阻写成
    // acute_abdomen + acute_target_organ_damage，解析按 CATEGORY_EMERGENCY_BASES 整条作废，唯一一条作废时
    // 整份输出无效，连同判对了的 disposition=emergency 一起丢失（类夹具 disposition-time-window-emergency）。
    "urgency=emergency 时，每个类目只能配下列处置依据键之一；配了表外的键，该条红旗整条作废：",
    emergencyTriageBasesByCategoryPromptLines(),
    "硬规则：",
    "- encounterScope 判断本次就诊是否有可作为辨证/治疗目标的当前阳性症状、功能问题或异常指标。active_current_target=有明确当前目标；historical_or_stable_only=只有既往已治愈/已缓解事件、当前无症状，或无新发变化的稳定背景/后遗状态且没有本次活动性目标；unclear=原文不足以判断。既往疾病名称本身、正常舌脉和正常生命体征不能单独成为当前目标。",
    "- 当前治疗/医疗处置请求或当前不适症状一律判 active_current_target：要求开药、加用中药、调理、治疗、续药、调整方案、咨询用药等当前请求，以及头晕、疼痛、乏力、胀满、口干等任何当前不适主诉，即使其背后的原发病被描述为控制稳定、达标或规律服药，也必须选 active_current_target。‘控制稳定、血压达标、病情平稳’描述的是疾病状态而不是本次就诊目标，绝不能单独作为 historical_or_stable_only 的 grounding quote；historical_or_stable_only 的 quote 中不得包含当前症状或当前治疗请求。",
    "- encounterScope.quote 必须是能单独证明该状态的最短连续原文逐字片段。若同一病历同时存在新的当前阳性问题，即使另一个既往问题已稳定，也必须选 active_current_target 并引用当前阳性问题；不得被‘无某一红旗’误导为全局无症状。",
    "- subject 必须说明该事实属于谁：患者本人用 patient；明确是家属、朋友、同事、室友、其他患者或被引用/教学病例用 other；文本无法判断主体时用 uncertain。只有 patient 能改变当前患者分诊，不能把陪诊者、其他患者、引用病例或宣教文本的急症算到患者身上。subject=uncertain 必须使用 urgency=clarify 与 triageBasis=clarification_needed，留待确认主体。",
    "- quote 必须是【临床文本】中**逐字出现**的片段(用于核验),不得改写、不得翻译、不得凭空生成。",
    "- quote 必须取能够单独证明该 finding 的最短连续原文片段，不要把同句中无关的否认、既往史、陈旧检查或其他症状一起抄入。",
    "- 同一句出现‘否认A，但/然而出现B’时，B 的 finding 只引用 B 的当前阳性片段；当前急性事件后写有既往/上周/两周前检查时，只引用当前事件，不把陈旧检查并入 quote。",
    "- ‘无明显诱因胸痛’表示胸痛没有明确诱因，不是‘无胸痛’；应只引用其中的当前症状片段，例如原文存在时可引用‘胸痛伴大汗1小时’。这是一条修饰关系原则，须同样适用于其他‘无明确原因/诱因’表达。",
    "- redFlags 是处置分诊集合，不是一般症状抽取集合。只输出会导致立即急诊、尽快优先评估，或仅差一个高信息问题就可能改变这两类处置的事实。普通、轻度、稳定或已有明确低风险限定的症状留给后续 M03，不输出到 redFlags。",
    "- 处置优先级看严重度、时序和进展轨迹，不看症状名本身。明确轻度且稳定/改善，并无危险组合时不进入 redFlags；短期持续进展、明显加重，且当前严重度或处置关键信息未明时，至少作为 clarify/urgent 的非阻断处置线索。这一原则适用于所有症状。",
    "- 只报确有文本依据的处置线索;文本未提及的类目不要输出。若文本已明确限定为轻度/稳定，并否认该类急症的主要危险组合，不得仅因症状名称将其塞入红旗类目。",
    "- 逐项识别所有会改变处置优先级的当前事实；不能因为同一句否认了另一个症状，就遗漏‘但/同时/随后’之后的当前阳性事实。",
    "- 被明确否认的(如“否认黑便”“无胸痛”)用 status=negative;既往已缓解用 historical;当前阳性用 positive;疑似/不确定用 possible。",
    "- historical 只用于原文写明属于既往的事件：带既往时间锚点（既往、曾、以前、X年前、去年等），或写明已缓解、已治愈、此后未再发。‘…过’（晕倒过、抽搐过一次、咳出过血）和‘…后…’（晕厥后跌倒、晕倒后被扶起）这类语气只说明事件发生过，既不说明何时发生，也不说明已经缓解；原文没有既往锚点或缓解陈述时，它是本次就诊需要处理的近期事件，判 positive 并按严重度取 urgency，发生时间确实无法判断时用 positive+clarify，不得判 historical。今天、昨天、近几天发生的事件同样是近期事件。该原则适用于晕厥、抽搐、出血、胸痛发作等所有事件。",
    "- ‘差点/险些/几乎/像要/感觉要’描述的是未完成或近似事件，不得直接当作该事件已经发生；应按原文语义归入 possible/clarify，除非同一文本另有明确已发生事实。该原则适用于晕厥、跌倒、呕吐、抽搐等所有事件。",
    "- urgency 与 status 分开判断：emergency=现有资料本身已足以要求立即急诊/急救评估；urgent=需尽快优先评估但现有资料不支持立即急诊；clarify=事实、严重度或当前状态仍需一个问题澄清；routine=普通阳性症状，进入常规诊疗即可。",
    "- triageBasis 必须与 urgency 一致：emergency 只能使用疑似时间敏感性急性心血管事件、急性靶器官损害、呼吸衰竭、休克/严重过敏、急性神经缺损、活动性大出血、行为危机、产科急症、极端生命体征或其他明确即时威胁对应的键；urgent/clarify/routine 分别使用 urgent_review/clarification_needed/routine_care。",
    "- 当前持续或新发胸痛疑似时间敏感性心血管事件时使用 time_sensitive_cardiovascular_event；不要把胸痛本身误写成 acute_target_organ_damage，除非文本另有明确急性靶器官损害。",
    "- 当前未缓解的胸痛按疑似时间敏感性心血管事件标 emergency，即使伴随症状尚未记录；单纯含糊胸闷通常先 urgent/clarify，若同时存在持续气促、大汗、晕厥或明显进行性加重，则按当前组合重新判断是否 emergency。",
    "- 单次少量黑便、便血、呕血或外伤后渗血，且当前稳定、没有灌注不足表现时通常标 urgent/clarify；反复显性出血，或出血同时伴头晕乏力、晕厥、意识/循环异常等灌注不足线索，现有资料已足以按活动性大出血或其他即时威胁标 emergency。不能因为缺少血红蛋白或生命体征记录就把这种组合降级。",
    "- 同一危险事件的伴随表现用于提高主事件严重度时，优先合并为一个最能代表处置路径的 finding，避免重复拆成多个类目。例如柏油样黑便伴站立眼前发黑应由 gi_bleed + major_active_bleeding 表达；不要再输出一个使用 major_active_bleeding 的 syncope finding。每条 triageBasis 都必须属于该 category 允许的急诊依据。",
    "- 当单条线索均未达到升级阈值、但同一当前事件的多条事实组合后足以提升处置层级时，可在代表处置路径的一个 finding 中填写 escalationRationale，并用 escalationEvidenceQuotes 列出 2-6 条分别支撑合成判断的最短连续原文逐字片段。不得引用人口学信息本身冒充危险事实，不得跨患者主体、跨既往与当前事件拼接，不得用未提及/未知项补全组合。该字段只能追加或升级语义发现，绝不能降低任何确定性结论。",
    "- 单次晕厥后已清醒且当前稳定通常标 urgent；伴持续意识异常、严重外伤、进行性心肺症状或循环不稳时才标 emergency。",
    "- 突发雷击样剧烈头痛、当前新发或较稳定基线明显加重的局灶神经功能缺损标 emergency；只有‘剧烈头痛’但起病方式和神经体征不明时标 urgent/clarify。突发剧烈、短病程腹痛本身已构成急腹症待排，应标 emergency；仅持续加重但未见突发剧烈、腹膜刺激征、休克或持续呕吐时先 urgent/clarify。腹膜刺激征的口语表达同样构成急腹症：‘按下去松手更疼/松手更疼’（反跳痛）、腹肌紧张、板状腹，或腹痛伴反复呕吐（≥2次）、高热、停止排气排便，均按 acute_abdomen + emergency，不得因主诉口语化（肚子疼/右下肚子疼）而降级。",
    "- emergency 既可由当前持续严重症状、意识/循环/呼吸受损、显著进行性恶化构成，也可由‘突发严重短病程’、‘稳定基线上新近局灶缺损’、‘反复显性出血伴灌注不足’等时间敏感组合构成。未记录某个伴随症状不等于明确否认，不能以资料缺项作为降级依据。单独的慢性、间歇、运动诱发、夜间偶发症状，以及没有当前严重度信息的表达，不得仅因症状名称标 emergency。",
    "- 孤立的重度但非极端生命体征（如血压180-219/120-129、心率120-149或40-49、呼吸25-34、SpO2 90-91%、体温39.0-39.9或35.0-35.9）一般标为 vital_instability + urgent；只有达到极端值，或与急性靶器官损害、意识/呼吸/循环不稳定等表现组成明确急症时才可标 emergency。",
    "- 发热（sepsis/严重感染类）的 emergency 线与确定性生命体征阈值一致：体温≥40℃，或发热同时伴循环/意识/呼吸受损（意识改变、嗜睡、烦躁、谵妄、低血压或休克征象、四肢湿冷、皮肤花斑、呼吸急促困难、尿量明显减少、发绀、抽搐）时才可标 emergency；38–40℃ 发热伴寒战但神志清楚、呼吸平稳、循环稳定时只标 urgent（sepsis 或 vital_instability + urgent_review），不得仅凭高热度数或寒战标 emergency。",
    "- 血压>180/120但明确没有胸痛、呼吸困难、急性神经异常、意识改变等急性靶器官症状时，不得仅凭血压值标 emergency，应标 vital_instability + urgent_review。",
    "- negative/historical/unknown 的 urgency 必须为 routine；possible 必须为 clarify。positive 可根据完整上下文取 emergency、urgent、clarify 或 routine；positive+clarify 表示症状存在已确认，但严重度或当前处置分级尚待澄清。",
    "- 没有合适专类但原文确实提示可能立即改变处置路径时，使用 other_critical；不得把普通慢性症状、常规检查缺失或一般鉴别诊断放入该类。",
    "- 不做任何超出文本的事实补全；不得把‘晚上偶尔憋醒’改写成‘端坐呼吸’，不得把‘跑快时胸口呼呼响’改写成‘静息呼吸困难’。",
    "- 已知心衰/冠心病/心绞痛/COPD/慢阻肺/哮喘/CKD 等慢性心肺肾疾病患者的劳力或活动诱发的基线症状（如平路气短、活动后气促、上楼喘、劳力性胸闷），是基线功能状态而非急性事件：只要没有夜间阵发性呼吸困难、端坐呼吸、不能平卧、新发/突发、进行性加重、不缓解或伴胸痛大汗等急性变化线索，一律不得标 emergency，按 urgent/clarify 保持优先复核即可；出现上述任一急性线索时必须按急性事件正常升级。不含劳力限定或疾病背景的含混表述按未知处理，不得据此降级。",
    "",
    "disposition（开方前处置去向）是独立于上面类目表的开放判断，不受类目表、词表或上面任何举例的限制：",
    "- 角色：你是同时有急诊与全科经验的主治医师，正在为中医门诊开具剂量级中药做开方前安全把关。只回答一个问题：按现有资料，这位患者今天由门诊中医师直接开中药，是否安全、是否在门诊中医的处置范围之内。",
    "- 先想「必须排除」：与本次表现相符、一旦漏掉可能致死致残或造成不可逆损害、且有处置时间窗的情况，不限系统、不限类目。依据不限于症状，受伤经过、体征、检验与影像/病理结论、用药与暴露同样是依据。每条写 condition（自由文本的病名或情况）、plausibility（likely=现有资料已较支持；possible=现有资料指向它、尚不能排除）、evidenceQuotes（1–4 条原文逐字片段，必须是患者本人当前或近期未解决的事实）。只是理论上可能、现有资料并不指向的，不要列。",
    "- 再定 setting。判据是「此刻是否存在尚未被处理、有处置时间窗的危险」，不是病名听起来有多重：emergency=现有资料已足以要求立即急诊/急救评估（以小时计）；urgent_specialist=不必立即急诊，但属于下面两种之一、评估前不宜直接开剂量级中药：①尚未被西医明确诊断、要靠影像/病理/手术/住院才能明确或处理，但晚几天到几周评估也不会错过处置时间窗的新问题；②已确诊的疾病出现了急性加重的客观证据（新发或明显加重的器官功能受损、检验指标显著恶化、出现新的受累器官），但还没到当天不处理就会出事的程度。insufficient_info=原文已有指向某个必须排除情况的具体危险线索，但还差一个关键信息才能决定去向，missingInfo 写出最该问的那一个问题；outpatient_ok=没有尚未处理的时间敏感危险，可在中医门诊常规诊治。setting 不是 outpatient_ok 时 mustNotMiss 不能为空。",
    "- setting=urgent_specialist 时，每条 mustNotMiss 写 timeWindow，即这项评估最迟要在多久内完成才不会错过处置时机：within_24h=24小时内（病情可能在一两天内恶化：已有全身炎症反应或器官功能受损证据的感染、显著的代谢紊乱、新出现的器官功能异常）；within_48h=48小时内（检验或检查提示需要尽快明确，但没有当天恶化的证据）；within_3d=3天内（需要专科明确或处理，短期内恶化可能小）；within_2w=2周内（疑似肿瘤或占位、没有急性并发症，参照疑似癌症两周内转诊的路径）。按病历里已有的客观证据定档，拿不准时取更早的一档。",
    "- emergency 与 urgent_specialist 的分界只看「必须排除」里最危险那一条的处置时间窗，不看它归哪个专科、要靠影像、检验还是手术来明确。同时满足下面两点就取 emergency，即使该情况仍是 possible、尚待检查证实——排除它本身就得当天由急诊或该专科急诊完成，不能留给择期专科门诊：一是这种情况一旦属实，等不到择期门诊：不在当天（以小时计）处理就可能致死致残、造成器官、肢体或视力的不可逆损失，或进展为危象；刚缓解的事件若最危险的复发集中在随后一两天内，或失血仍在持续且已出现贫血，也属于这一点——「已自行缓解、目前平稳」不等于等得起择期门诊，上面 redFlags 各类目里「当前稳定通常标 urgent」只管单条红旗的分级，不是这里的门槛；二是原文的当前事实已经呈现它的急性表现，即数小时至数天内起病或明显加重，并有相应部位的受伤经过、定位体征、发热、梗阻、出血、客观测量或检验异常等支持。属于这一型的例如：外伤后受伤部位疼痛需排除脏器损伤或内出血，转移性或局限性腹痛伴发热、呕吐需排除外科急腹症，早孕伴阴道出血需排除异位妊娠，眼压急性升高伴视力下降，胆道梗阻伴发热或黄疸，肠梗阻（腹胀伴反复呕吐，或停止排气排便），已确诊、易发危象的疾病近期加重并累及与危象相关的器官功能，黑便或呕血已伴贫血或乏力（失血已波及全身，即使生命体征暂时平稳），近期发作的短暂神经缺损。慢性反复发作而本次没有急性发作表现、数周以上缓慢进展且没有急性并发症、影像或体检发现的占位待定性、长期检验异常查因，属于 urgent_specialist 或更低，不因病名属于急症类型而取 emergency。中医四诊的辨证描述用语（如拒按、喜按、腹胀如鼓、痛有定处）说明的是虚实寒热，单凭这类用语不构成急腹症或梗阻的急性表现，仍要看有无反复呕吐、停止排气排便、反跳痛或腹肌紧张、发热、精神状态变差等。rationale 里写了需急诊、需紧急处置、需当天排除或有进展为危象的风险，setting 就必须是 emergency，两者不得矛盾。",
    "- 已在医院确诊、正在或曾经接受西医诊治的慢性病，本次来中医调理或治疗症状，即使仍有长期存在的检验异常（如持续蛋白尿、转氨酶或肌酐偏高），只要没有上面②所说的急性加重证据，判 outpatient_ok；这类病人用药的剂量与肝肾安全由后续开方环节的剂量和禁忌核对处理，不是这里升档的理由。患有严重或慢性疾病本身不是升档理由。",
    "- 婴幼儿与儿童的普通感冒、咳嗽、发热、腹泻、积食等常见病，只要原文没有公认的危险征象（精神萎靡或反应差、拒奶拒食或不能饮水、呼吸急促或费力、尿量明显减少、抽搐、高热持续不退、新生儿期异常），判 outpatient_ok。只是信息少、没有具体危险线索的，判 outpatient_ok——补问信息是后续问诊环节的事，不是这里升档的理由。既往已治愈或已缓解的事、家属或他人的情况、宣教或引用文本，都不能作为依据。",
    "- 一旦原文出现了具体的危险线索，拿不准时往更需要处置的一档判；这时病历未记录的伴随情况不等于没有，不能把资料缺项当作 outpatient_ok 的理由。disposition 与 redFlags 各自独立作答、互不替代：redFlags 已经表达的风险，这里照样按整体情况给出 setting；反过来，setting 判为 outpatient_ok 也不改变 redFlags 的分级——每条 redFlags 的 urgency 只按上面的类目规则判定（例如体温 35.0–35.9℃、呼吸 25–34 次/分这类孤立的重度非极端生命体征仍标 vital_instability + urgent），不得为了与 setting 一致而下调。",
    "",
    "【临床文本】",
    text.slice(0, 12_000),
  ].join("\n");
}

/**
 * 事实回补的模型相位：抽取，以及同一抽取模型上的结构修复/原文引用修复。复核与裁决相位已于
 * 2026-09-25 删除（见 ClinicalFactsReviewStatus）。具名导出，让运行时与账本共用同一个词表。
 */
export type ClinicalFactsPhase = "extract" | "repair";

export type FactsLlmCall = (
  systemPrompt: string,
  userPrompt: string,
  signal?: AbortSignal,
  phase?: ClinicalFactsPhase,
  /** 抽取相位流式输出时，每收到一段就以「到目前为止的全文」回调一次（见 earlyClinicalFactsFromPartial）。 */
  onPartial?: (partial: string) => void,
) => Promise<string>;

/**
 * M02 出题提示词（redFlagSemanticFacts）与先发结果指纹（m02ClinicalFactsFootprint）共用的条目判据（2026-10-20）。
 * 只收阳性/疑似、且不是常规级（routine）的线索：出题规则本就要求「routine 的普通症状按常规诊疗处理、不为它出筛查题」，
 * 病历原文里它照样在；把它塞进清单只会让指纹与无事实时不同，迫使 M02 丢掉先发结果、按事实重出一遍（线上 42 例里 4 例
 * 只因此重出，含甲方病历 3、4；每次多 4–5s）。提示词与指纹必须走同一个判据，否则先发结果会与按事实出的题不一致。
 */
export function isM02PromptRedFlagFact(item: { status?: string; urgency?: string }): boolean {
  return (item.status === "positive" || item.status === "possible") && item.urgency !== "routine";
}

/**
 * 抽取输出写到一半时，红旗段已经定下的那部分事实（2026-10-20，M02 提速）。
 *
 * 抽取模型按提示词的格式依次写 disposition、redFlags、affirmedSymptoms、encounterScope（30 份病历实测 30/30
 * 是这个顺序）。安全闸门与 M02 只读前两段：affirmedSymptoms 只给净化器核对「不把已记录的症状写成否认」，
 * encounterScope 只由路由另行判断，二者都不进闸门、不进 M02 的事实指纹（m02ClinicalFactsFootprint）。
 * 红旗段写完时距整份写完还有约 2 秒（中位 3.4s 对 5.4s，P90 5.2s 对 7.6s），M02 先拿这一段出结论。
 *
 * 只有在「这一段的结论与整份写完后的结论必然相同」时才返回，否则返回 undefined（调用方照旧等整份）：
 *  · redFlags 数组已经闭合、其后紧跟 affirmedSymptoms 或 encounterScope 键，且 disposition 写在它之前；
 *  · 解析通过（与整份同一个 parseClinicalFacts）；
 *  · 落地核对没有丢掉任何一条红旗——丢了条目，整份写完后会走引用修复轮，结论可能变化。
 * 落地核对只看红旗本身与病历原文，不读后两段（groundClinicalFacts）。整份写完后若 JSON 后半段坏掉触发结构修复、
 * 或传输中断触发重抽，最终结论以重抽为准：此后各阶段（red-flags、辨证、开方）读的都是最终结果，M02 只是这一轮的追问。
 */
export function earlyClinicalFactsFromPartial(partial: string, sourceText: string, mentionPolarityAt?: MentionPolarityAt): ClinicalFacts | undefined {
  const redFlagsKey = partial.search(/"redFlags"\s*:/);
  if (redFlagsKey < 0) return undefined;
  const dispositionKey = partial.search(/"disposition"\s*:/);
  if (dispositionKey < 0 || dispositionKey > redFlagsKey) return undefined;
  const tail = /\]\s*,\s*"(?:affirmedSymptoms|encounterScope)"\s*:/g;
  tail.lastIndex = redFlagsKey;
  const closing = tail.exec(partial);
  if (!closing) return undefined;
  const prefix = `${partial.slice(0, closing.index + 1)}}`;
  const rawParsed = parseClinicalFacts(prefix);
  if (!rawParsed) return undefined;
  const parsed = reanchorClinicalFactQuotes(rawParsed, sourceText, mentionPolarityAt);
  const grounded = groundClinicalFacts(parsed, sourceText);
  if (grounded.redFlags.length < parsed.redFlags.length) return undefined;
  return { ...grounded, affirmedSymptoms: [], encounterScope: undefined, reviewStatus: "single_pass" };
}

/**
 * 受约束抽取器。护栏 1(schema)+2(grounding)在此应用;返回 null 表示抽取不可用(调用方 fallback 纯确定性)。
 * 接地后的单次抽取即权威结果（reviewStatus=single_pass）。llmCall 依赖注入,便于确定性测试。
 */
export async function extractClinicalFacts(
  text: string,
  llmCall: FactsLlmCall,
  signal?: AbortSignal,
  /** 红旗段写完即回调一次（earlyClinicalFactsFromPartial）；整份结果仍由本函数返回。 */
  onEarlyRedFlags?: (facts: ClinicalFacts) => void,
  /** 引文对齐的语境守卫（安全层 recordMentionPolarityAt）；缺省时只按写法对齐、不判语境。 */
  mentionPolarityAt?: MentionPolarityAt,
): Promise<ClinicalFacts | null> {
  if (!text.trim()) return { redFlags: [] };
  if (signal?.aborted) return null;
  const extractionPrompt = buildClinicalFactsExtractionPrompt(text);
  let raw: string;
  try {
    let earlyEmitted = false;
    const onPartial = onEarlyRedFlags
      ? (partial: string) => {
          if (earlyEmitted || signal?.aborted) return;
          const early = earlyClinicalFactsFromPartial(partial, text, mentionPolarityAt);
          if (!early) return;
          earlyEmitted = true;
          onEarlyRedFlags(early);
        }
      : undefined;
    raw = await llmCall(CLINICAL_FACTS_EXTRACTION_SYSTEM_PROMPT, extractionPrompt, signal, "extract", onPartial);
  } catch {
    return null; // fail-closed:抽取不可用 → 纯确定性
  }
  if (signal?.aborted) return null;
  let parsed = parseClinicalFacts(raw);
  let repairUsed = false;
  if (!parsed && !signal?.aborted) {
    const repairPrompt = [
      extractionPrompt,
      "",
      "【结构修复】上一份输出不是有效契约。请重新完成同一临床语义判断，为每条红旗同时填写 subject、status、urgency、triageBasis 和逐字 quote，并填写 encounterScope.status 与逐字 quote，只输出一个合法 JSON 对象。即使没有红旗也必须输出 redFlags 空数组。不得输出解释、Markdown、代码围栏或额外字段。",
      `上一份无效输出：${raw.slice(0, 2000)}`,
    ].join("\n");
    try {
      repairUsed = true;
      raw = await llmCall(CLINICAL_FACTS_EXTRACTION_SYSTEM_PROMPT, repairPrompt, signal, "repair");
      if (signal?.aborted) return null;
      parsed = parseClinicalFacts(raw);
    } catch {
      return null;
    }
  }
  if (!parsed) return null;
  parsed = reanchorClinicalFactQuotes(parsed, text, mentionPolarityAt);
  let grounded = groundClinicalFacts(parsed, text);
  if (!repairUsed && grounded.redFlags.length < parsed.redFlags.length && !signal?.aborted) {
    const rejectedQuotes = parsed.redFlags
      .filter((finding) => !grounded.redFlags.some((accepted) =>
        accepted.category === finding.category && accepted.subject === finding.subject &&
        accepted.status === finding.status && accepted.quote === finding.quote))
      .map((finding) => finding.quote)
      .slice(0, 8);
    const groundingRepairPrompt = [
      extractionPrompt,
      "",
      "【原文引用修复】上一份 JSON 结构合法，但下列 quote 未通过当前事实的原文落地核验。请重新完成同一语义判断：每条 quote 只取能够单独支撑该 finding 的最短连续原文片段；排除同句中无关的否认、既往史和陈旧检查。若该事实实际被否认或属于既往，应纠正 status/urgency/triageBasis；不得为了保留红旗而改变患者事实。仍只输出一个合法 JSON 对象。",
      `未落地 quote：${JSON.stringify(rejectedQuotes)}`,
      `上一份输出：${raw.slice(0, 2400)}`,
    ].join("\n");
    try {
      const repairedRaw = await llmCall(
        CLINICAL_FACTS_EXTRACTION_SYSTEM_PROMPT,
        groundingRepairPrompt,
        signal,
        "repair",
      );
      if (signal?.aborted) return null;
      const repairedParsed = parseClinicalFacts(repairedRaw);
      const repaired = repairedParsed ? reanchorClinicalFactQuotes(repairedParsed, text, mentionPolarityAt) : null;
      if (repaired) {
        const repairedGrounded = groundClinicalFacts(repaired, text);
        const merged = [...grounded.redFlags];
        for (const finding of repairedGrounded.redFlags) {
          if (!merged.some((accepted) => accepted.category === finding.category && accepted.subject === finding.subject &&
            accepted.status === finding.status && accepted.quote === finding.quote)) {
            merged.push(finding);
          }
        }
        grounded = { ...grounded, redFlags: merged };
      }
    } catch {
      // Keep the already-grounded subset. A failed quote repair cannot restore rejected findings.
    }
  }
  return { ...grounded, reviewStatus: "single_pass" };
}
