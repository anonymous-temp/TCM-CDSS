// T6 cardiac 胸部疼痛的受治理词法：词表 + 构词式 + 线索的紧邻否认。纯模块——只读两张受治理数据表，
// 不读病例状态、不引任何判据模块，确定性安全门（diagnosis-safety.ts）与语义事实层（clinical-facts.ts）读的是这一份。
//
// 为什么单独成模块（2026-12-13 第二次审查）：构词式原先只写在 diagnosis-safety.ts 里，而 clinical-facts.ts 的 T6 cardiac
// 边界（单纯胸闷降档、慢性基线降档、重度高血压靶器官征）各自只认字面「胸痛」；clinical-facts 又不能反向引用 diagnosis-safety
//（后者引用前者）。同一件事两处各写各的，是本仓库的头号缺陷形状。
//
// 本模块只回答两个词法问题：
//   1.「这里写了一处胸部疼痛吗」——是否红旗照旧由各消费方自己的主语、否认、时序、稳定史、再发与伴随症判据决定；
//   2.「这个时间/变化线索是不是紧贴在否认词后面」——是的话它是被否认内容的一部分，不是症状的起病线索。
// 它不产生任何临床结论，也不给模型任何门禁权限。
import redflagTriageLexicon from "../data/redflag-triage-lexicon.json" with { type: "json" };
import cardiacPressureForms from "../data/cardiac-pressure-forms.source.json" with { type: "json" };

type GovernedCardiacRule = { id: string; symptoms: string[]; dangerCompanions: string[] };

/** 长词优先的正则备选（与 diagnosis-safety.governedTermAlternation 同一做法）。 */
function alternation(terms: readonly string[]): string {
  return [...terms]
    .sort((left, right) => right.length - left.length)
    .map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");
}

const CARDIAC_RULE = (() => {
  const rule = (redflagTriageLexicon.categoryRules as GovernedCardiacRule[]).find((item) => item.id === "cardiac");
  if (!rule) throw new Error("缺少 T6 cardiac 红旗治理分类");
  return rule;
})();

/** 第一版封闭叉乘：部位 × 压榨/压迫 × 痛（96 条）。相邻的部位、性质、疼痛缺一不可。 */
export const CARDIAC_PRESSURE_TERMS: readonly string[] = cardiacPressureForms.sites.flatMap((site) =>
  cardiacPressureForms.qualities.flatMap((quality) => cardiacPressureForms.endings.map((ending) => site + quality + ending)));
/** T6 cardiac.symptoms + 封闭叉乘。 */
export const GOVERNED_CARDIAC_SYMPTOMS: string[] = [...new Set([...CARDIAC_RULE.symptoms, ...CARDIAC_PRESSURE_TERMS])];
/** 同上，去掉胸闷（胸闷另有一路判据）。 */
export const GOVERNED_CARDIAC_PAIN_SYMPTOMS: string[] = GOVERNED_CARDIAC_SYMPTOMS.filter((term) => term !== "胸闷");
export const GOVERNED_CARDIAC_COMPANIONS: string[] = CARDIAC_RULE.dangerCompanions;

const COMPOSITION = cardiacPressureForms.composition;

/**
 * 胸部疼痛的**构词式**（cardiac-pressure-forms.source.json composition），三种写法，各段紧邻、每段是有限闭集：
 *   ① 部位 + 连接词? + 修饰语{0,N}（时程 | 程度 | 性质词干+样/性?）+ (单字性质? + 疼痛/痛/疼 | 压迫类词干 + 样/性? + 感)；
 *   ② 胸 + 修饰语{0,N} + 单字性质?（不含「闷」，见 bareSiteExcludedEndingQualitiesNote）+ 疼痛/痛/疼；
 *   ③ 症状性病名的事件构词：起病/发作动词 + 心绞痛 + 发作/变化谓词?，或 心绞痛 + 发作/变化谓词；后面紧跟「史/病史」的不算。
 * 以「前」起首的部位（前胸、前胸部）另有左邻守卫：前面是超过 14 天的数量 + 时间单位（3年、半月、3周、20天）时，「前」属于那个时间表达，部位退回「胸/胸部」。
 * 词表按完整词穷举，对不上中文把时程、程度、性质插在部位与「痛」之间的写法（2026-12-13 Fable 审查：「胸骨后疼痛」「心前区疼痛」
 *「胸骨后持续性压榨样疼痛」各伴大汗零红旗；第二次审查：「突发心绞痛伴大汗」「突发胸刺痛伴大汗」零红旗）。与腹痛同一处理。
 */
export const CARDIAC_PAIN_COMPOSITION_SOURCE = (() => {
  const quality = `(?:${alternation(COMPOSITION.qualityStems)})(?:${alternation(COMPOSITION.qualitySuffixes)})?`;
  const modifier = `(?:${alternation(COMPOSITION.course)}|${alternation(COMPOSITION.degree)}|${quality})`;
  const painEndings = `(?:${alternation(COMPOSITION.painEndings)})`;
  const pain = `(?:${alternation(COMPOSITION.endingQualities)})?${painEndings}`;
  const pressure = `(?:${alternation(COMPOSITION.pressureStems)})(?:${alternation(COMPOSITION.qualitySuffixes)})?${COMPOSITION.pressureEnding}`;
  // 以「前」起首的部位不吞前一个**远期**时间量的尾字（siteLeadingTemporalGuard）：「3年前胸痛」的部位是「胸」，不是「前胸」。
  // 远期 = 超过 recentOnsetMaxDays（14 天）：年/月一律；周 ≥3；天/日 ≥15（阿拉伯数字）。下面两组数字类就是这条阈值，改阈值须同步改。
  const guard = COMPOSITION.siteLeadingTemporalGuard;
  if (guard.recentOnsetMaxDays !== 14) throw new Error("siteLeadingTemporalGuard.recentOnsetMaxDays 与构词式里的数字类（周≥3、天≥15）不一致");
  const frontSites = COMPOSITION.sites.filter((site) => site.startsWith(guard.frontChar));
  const otherSites = COMPOSITION.sites.filter((site) => !site.startsWith(guard.frontChar));
  const tails = `(?:${alternation(guard.quantityTails)})?`;
  const anyNumber = `(?:\\d|${alternation(guard.numerals)})`;
  const remoteYearsMonths = `${anyNumber}${tails}\\s*(?:${alternation(guard.remoteUnits)})${tails}`;
  const remoteWeeks = `(?:(?<![\\d.])[3-9]|\\d{2,}|${alternation(guard.weekNumeralsAtLeastThree)})${tails}\\s*(?:个)?(?:${alternation(guard.weekUnits)})${tails}`;
  const remoteDays = `(?:(?<![\\d.])(?:1[5-9]|[2-9]\\d)|\\d{3,})${tails}\\s*(?:${alternation(guard.dayUnits)})${tails}`;
  const temporalLead = `(?:${remoteYearsMonths}|${remoteWeeks}|${remoteDays})`;
  const site = `(?:(?<!${temporalLead})(?:${alternation(frontSites)})|${alternation(otherSites)})`;
  const sited = `${site}(?:${alternation(COMPOSITION.links)})?`
    + `(?:${modifier}){0,${COMPOSITION.maxModifiers}}(?:${pain}|${pressure})`;
  // 单字「胸」不接连接词；单字性质里不含「闷」——「胸闷痛」仍走胸闷一路的守卫。
  const bareQualities = COMPOSITION.endingQualities.filter((item) => !COMPOSITION.bareSiteExcludedEndingQualities.includes(item));
  const bare = `${COMPOSITION.bareSite}(?:${modifier}){0,${COMPOSITION.maxModifiers}}(?:${alternation(bareQualities)})?${painEndings}`;
  const diagnosis = COMPOSITION.symptomaticDiagnosis;
  const name = `(?:${alternation(diagnosis.terms)})`;
  const tail = `(?:${alternation(diagnosis.eventTails)})`;
  // 后面紧跟（或隔一个发作/变化谓词后紧跟）「史/病史」的是病史标签：两种写法都在病名之后就地否决，不让可选谓词回退绕过去。
  const label = `(?:${alternation(diagnosis.labelTails)})`;
  const event = `(?:${alternation(diagnosis.eventLeads)})${name}(?!${tail}?${label})${tail}?|${name}${tail}(?!${label})`;
  return `${sited}|${bare}|${event}`;
})();

/** 已规范化文本里按构词式写出的胸部疼痛，逐处给出位置与原样字符串。 */
export function composedCardiacPainMentions(normalizedText: string): Array<{ index: number; text: string }> {
  return [...normalizedText.matchAll(new RegExp(CARDIAC_PAIN_COMPOSITION_SOURCE, "gu"))]
    .map((match) => ({ index: match.index ?? 0, text: match[0] }));
}

/** 受治理胸痛词表 + 本文里构词式匹配到的原样写法：交给按词逐处判否认、时序、急性线索的既有谓词。 */
export function cardiacPainTermsInNormalized(normalizedText: string): string[] {
  const composed = composedCardiacPainMentions(normalizedText).map((mention) => mention.text);
  return composed.length === 0 ? GOVERNED_CARDIAC_PAIN_SYMPTOMS : [...new Set([...GOVERNED_CARDIAC_PAIN_SYMPTOMS, ...composed])];
}

/** 把构词式写出的胸部疼痛改写成规范的「胸痛」，供只认字面「胸痛」的守卫读。只用于判定，不进任何输出。 */
export function withCanonicalChestPainNormalized(normalizedText: string): string {
  return normalizedText.replace(new RegExp(CARDIAC_PAIN_COMPOSITION_SOURCE, "gu"), "胸痛");
}

/**
 * 线索的**紧邻否认**：时间或变化线索紧贴在否认词后面（「否认当前用药」「无近期外伤史」「未再发」）时，线索是被否认内容的定语或宾语，
 * 不是别处那个症状的起病线索。传入的是线索所在逗号小句里、线索之前的文字。否认词是封闭语法类（受治理表 cueLocalNegation.words）；
 * 事实层（同句急性线索）与确定性门（近期/当前线索窗）共用这一条边界。只判紧邻：「近期无加重」里的「近期」、「目前未服药」里的「目前」不在此列。
 */
const CUE_LOCAL_NEGATION = new RegExp(`(?:${alternation(cardiacPressureForms.cueLocalNegation.words)})$`, "u");
export function cueGovernedByLocalNegation(beforeCueInClause: string): boolean {
  return CUE_LOCAL_NEGATION.test(beforeCueInClause.replace(/\s+/gu, ""));
}
