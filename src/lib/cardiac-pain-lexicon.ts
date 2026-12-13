// T6 cardiac 胸部疼痛的受治理词法：词表 + 构词式 + 线索的紧邻否认。纯模块——只读两张受治理数据表，
// 不读病例状态、不引任何判据模块，确定性安全门（diagnosis-safety.ts）与语义事实层（clinical-facts.ts）读的是这一份。
//
// 为什么单独成模块（2026-12-13 第二次审查）：构词式原先只写在 diagnosis-safety.ts 里，而 clinical-facts.ts 的 T6 cardiac
// 边界（单纯胸闷降档、慢性基线降档、重度高血压靶器官征）各自只认字面「胸痛」；clinical-facts 又不能反向引用 diagnosis-safety
//（后者引用前者）。同一件事两处各写各的，是本仓库的头号缺陷形状。
//
// 本模块只回答三个词法问题：
//   1.「这里写了一处胸部疼痛吗」——是否红旗照旧由各消费方自己的主语、否认、时序、稳定史、再发与伴随症判据决定；
//   2.「这处写法的事件本体从哪个字算起」（cardiacPainEventOffsetAt）——时间表达的尾字「前」、写进提及里的时间词不属于事件本体，
//      时序判据要从事件本体往前找时间词；
//   3.「这个时间/变化线索是不是一句否认陈述的一部分」——紧贴在否认词后面，或状态时间词后面紧跟否认词：是的话它不是症状的起病线索。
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

const TEMPORAL_GUARD = COMPOSITION.siteLeadingTemporalGuard;
const FRONT_SITES = COMPOSITION.sites.filter((site) => site.startsWith(TEMPORAL_GUARD.frontChar));
/** 两周以内算近期起病的那个数（与 clinical-polarity GATE_RECENT_ONSET_MAX_DAYS 同一口径；diagnosis-safety 加载时核对两者相等）。 */
export const CARDIAC_RECENT_ONSET_MAX_DAYS: number = TEMPORAL_GUARD.recentOnsetMaxDays;
const QUANTITY_TAILS = `(?:${alternation(TEMPORAL_GUARD.quantityTails)})?`;
/**
 * 时间量的**尾部**：数字或中文数字的最后一个字 + 约数词? + 时间单位 + 约数词?（「3年」「10余年」「两天」「十五天」「1个半小时」「半月」）。
 * 只用在「前」字左邻的后顾里，所以只需认尾部。中文数字与阿拉伯数字同权，单位不分远近。
 */
const TEMPORAL_QUANTITY_TAIL = `(?:\\d|${alternation(TEMPORAL_GUARD.numerals)})${QUANTITY_TAILS}\\s*(?:${alternation(TEMPORAL_GUARD.units)})${QUANTITY_TAILS}`;
/** 「前」字左邻是时间表达（时间量，或闸门时间词表里以「前」结尾的词去掉「前」）：这个「前」属于时间表达，不属于后面的部位。 */
const TEMPORAL_LEAD_BEFORE_FRONT_CHAR = `(?:${TEMPORAL_QUANTITY_TAIL}|${alternation(TEMPORAL_GUARD.leadWords)})`;

const SYMPTOMATIC_DIAGNOSIS = COMPOSITION.symptomaticDiagnosis;
const NUMERAL_CHARS = TEMPORAL_GUARD.numerals.join("");
/**
 * 症状性病名的时间词起首（构词式 ④）：事件时间词闭集、完整的「数量 + 时间单位 + 前」（从数量的第一个字认起，不从数字中间起），
 * 或「近 + 数量 + 单位」（近3天、近2周来）。
 * 时间词写进提及里，是为了让提及的字符串区别于诊断标签里的同一个病名；时序判定时事件本体从病名算起（cardiacPainEventOffsetAt）。
 */
const WHOLE_QUANTITY = `(?:\\d+(?:\\.\\d+)?|[${NUMERAL_CHARS}]+)`;
const SYMPTOMATIC_DIAGNOSIS_TIME_LEAD = `(?:${alternation(SYMPTOMATIC_DIAGNOSIS.timeLeads)}`
  + `|(?<![\\d.${NUMERAL_CHARS}])${WHOLE_QUANTITY}${QUANTITY_TAILS}\\s*(?:${alternation(TEMPORAL_GUARD.units)})${QUANTITY_TAILS}${TEMPORAL_GUARD.frontChar}`
  + `|${SYMPTOMATIC_DIAGNOSIS.recentPeriodLead}${WHOLE_QUANTITY}${QUANTITY_TAILS}\\s*(?:${alternation(SYMPTOMATIC_DIAGNOSIS.recentPeriodUnits)})(?:以来|来)?)`;
/** 时间词 + 病名之后必须是：句界、伴随连接词（timeLeadFollowers）或次数/时长数字。别的字（复诊、病史、控制…）都不算事件。 */
const SYMPTOMATIC_DIAGNOSIS_TIME_LEAD_FOLLOWER = `(?=$|[，,。；;、：:\\s]|\\d|[${NUMERAL_CHARS}]|${alternation(SYMPTOMATIC_DIAGNOSIS.timeLeadFollowers)})`;

/**
 * 胸部疼痛的**构词式**（cardiac-pressure-forms.source.json composition），四种写法，各段紧邻、每段是有限闭集：
 *   ① 部位 + 连接词? + 修饰语{0,N}（时程 | 程度 | 性质词干+样/性?）+ (单字性质? + 疼痛/痛/疼 | 压迫类词干 + 样/性? + 感)；
 *   ② 胸 + 修饰语{0,N} + 单字性质?（不含「闷」，见 bareSiteExcludedEndingQualitiesNote）+ 疼痛/痛/疼；
 *   ③ 症状性病名的事件构词：起病/发作动词 + 心绞痛 + 发作/变化谓词?，或 心绞痛 + 发作/变化谓词；后面紧跟「史/病史」的不算；
 *   ④ 时间词 + 心绞痛，后面是句界、伴随连接词或次数/时长数字（「今晨心绞痛伴大汗」「1小时前心绞痛，伴大汗」）。提及连同时间词一起认，
 *      时序判定时事件本体从病名算起（cardiacPainEventOffsetAt）。
 * 以「前」起首的部位（前胸、前胸部）另有左邻守卫：前面是时间表达（数量 + 时间单位，不论远近；此前、术前、治疗前、目前、当前）时，
 *「前」属于那个时间表达，部位退回「胸/胸部」。近期与否不再由分词决定，见 siteLeadingTemporalGuard.history。
 * 词表按完整词穷举，对不上中文把时程、程度、性质插在部位与「痛」之间的写法（2026-12-13 Fable 审查：「胸骨后疼痛」「心前区疼痛」
 *「胸骨后持续性压榨样疼痛」各伴大汗零红旗；第二次审查：「突发心绞痛伴大汗」「突发胸刺痛伴大汗」零红旗）。与腹痛同一处理。
 */
export const CARDIAC_PAIN_COMPOSITION_SOURCE = (() => {
  const quality = `(?:${alternation(COMPOSITION.qualityStems)})(?:${alternation(COMPOSITION.qualitySuffixes)})?`;
  const modifier = `(?:${alternation(COMPOSITION.course)}|${alternation(COMPOSITION.degree)}|${quality})`;
  const painEndings = `(?:${alternation(COMPOSITION.painEndings)})`;
  const pain = `(?:${alternation(COMPOSITION.endingQualities)})?${painEndings}`;
  const pressure = `(?:${alternation(COMPOSITION.pressureStems)})(?:${alternation(COMPOSITION.qualitySuffixes)})?${COMPOSITION.pressureEnding}`;
  // 以「前」起首的部位不吞前一个时间表达的尾字（siteLeadingTemporalGuard）：「3年前胸痛」「两天前胸痛」「此前胸痛」的部位都是「胸」，不是「前胸」。
  // 分词不看远近；两周以内的时间量算近期起病由时间判据统一给（clinical-polarity recentLeadIsEventOnset），不靠「吞字」。
  const otherSites = COMPOSITION.sites.filter((site) => !site.startsWith(TEMPORAL_GUARD.frontChar));
  const site = `(?:(?<!${TEMPORAL_LEAD_BEFORE_FRONT_CHAR})(?:${alternation(FRONT_SITES)})|${alternation(otherSites)})`;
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
  // ④ 时间词 + 病名：后面必须是句界、伴随连接词或次数/时长数字（闭集）。后面紧跟发作/变化谓词的不在这里认——那是上面的「病名 + 谓词」，提及文字不变。
  return `${sited}|${bare}|${event}|${SYMPTOMATIC_DIAGNOSIS_TIME_LEAD}${name}${SYMPTOMATIC_DIAGNOSIS_TIME_LEAD_FOLLOWER}`;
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

const PAIN_MENTION_AT = new RegExp(`(?:${CARDIAC_PAIN_COMPOSITION_SOURCE}|${alternation(GOVERNED_CARDIAC_PAIN_SYMPTOMS)})`, "uy");
const TIME_LEAD_DIAGNOSIS_AT = new RegExp(
  `(${SYMPTOMATIC_DIAGNOSIS_TIME_LEAD})(?:${alternation(SYMPTOMATIC_DIAGNOSIS.terms)})${SYMPTOMATIC_DIAGNOSIS_TIME_LEAD_FOLLOWER}`, "uy");
const FRONT_CHAR_AFTER_TEMPORAL_LEAD_AT = new RegExp(`(?<=${TEMPORAL_LEAD_BEFORE_FRONT_CHAR})(?=${alternation(FRONT_SITES)})`, "uy");

/**
 * 按字符串检索到 index 的一处胸部疼痛写法，其**事件本体**从哪里算起（相对 index 的偏移）；不是胸部疼痛写法时返回 undefined。
 *
 * 消费方拿着「词表词 + 构词式原样字符串」逐处 indexOf，再在那个下标上判时序。下标与事件本体对不上的有两种，都只影响「事件前面是什么时间词」：
 *  · 构词式 ④「今晨心绞痛」「3年前心绞痛」：提及带着时间词，事件本体是病名——时间词照常是它前面的线索（今晨＝当前，3年前＝既往）；
 *  · 以「前」起首的字符串（词表里第一版叉乘的「前胸压榨样疼痛」等 16 条，或别处真的部位「前胸」留下的字符串）落在时间表达的尾字上
 *   （「3年前胸压榨样疼痛1次」）：这个「前」属于「3年前」，事件本体从「胸」算起。偏移 1 之后那里不是胸部疼痛写法（「2天前胸闷痛」
 *    走胸闷一路）时照样偏移，只是 pain 为 false——调用方不给它「时间量紧贴胸部疼痛」的近期起病读法。
 * 其余返回偏移 0。pain 表示偏移之后确是一处胸部疼痛写法（词表里的胸痛类词，或构词式）。
 */
export function cardiacPainEventOffsetAt(normalizedText: string, index: number): { offset: number; pain: boolean } | undefined {
  TIME_LEAD_DIAGNOSIS_AT.lastIndex = index;
  const timeLead = TIME_LEAD_DIAGNOSIS_AT.exec(normalizedText);
  if (timeLead) return { offset: timeLead[1].length, pain: true };
  FRONT_CHAR_AFTER_TEMPORAL_LEAD_AT.lastIndex = index;
  const offset = FRONT_CHAR_AFTER_TEMPORAL_LEAD_AT.test(normalizedText) ? TEMPORAL_GUARD.frontChar.length : 0;
  PAIN_MENTION_AT.lastIndex = index + offset;
  const pain = PAIN_MENTION_AT.test(normalizedText);
  return pain || offset > 0 ? { offset, pain } : undefined;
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

const CUE_NEGATION = cardiacPressureForms.cueLocalNegation;
const CURRENT_CHAR_CUE = "现";
/**
 * 同上（确定性门的胸痛线索窗用），多认两种同义的写法，都是闭集：
 *  · 否认词与线索之间隔一个状态时间词（「无近期加重」的「加重」——与「近期无加重」是同一句话）和/或一个程度、体貌副词
 *   （「无明显加重」「未见加重」「未再加重」；changeCueAdverbs）；
 *  · 单字线索「现」落在「出现」「发现」这类动词尾字上时，被否认的是整个动词，看动词前面（「未再出现」；currentCharVerbLeadsNote）。
 * 状态时间词由调用方给（与「目前已无症状」那条读同一份 cardiac-resolved-time 表），本模块不另抄一份。
 * 事实层仍用 cueGovernedByLocalNegation，不改它的口径。
 */
export function cueLocalNegationReader(stateTimeWords: readonly string[]): (beforeCueInClause: string, cue?: string) => boolean {
  const pattern = new RegExp(
    `(?:${alternation(CUE_NEGATION.words)})(?:${alternation(stateTimeWords)})?(?:${alternation(CUE_NEGATION.changeCueAdverbs)})?$`, "u");
  return (beforeCueInClause, cue = "") => {
    const before = beforeCueInClause.replace(/\s+/gu, "");
    const verbLead = cue === CURRENT_CHAR_CUE ? CUE_NEGATION.currentCharVerbLeads.find((lead) => before.endsWith(lead)) : undefined;
    return pattern.test(verbLead ? before.slice(0, -verbLead.length) : before);
  };
}

const STATE_TIME_NEGATED_STATEMENT = new RegExp(
  `^(?:${alternation(CUE_NEGATION.stateTimeAdverbs)}){0,2}(?:${alternation(CUE_NEGATION.words)})`
  + `(?!(?:${alternation(CUE_NEGATION.unresolvedPredicateLeads)}){0,2}(?:${alternation(CUE_NEGATION.unresolvedPredicates)}))`, "u");
/**
 * 状态时间词（目前、近期…；闭集在调用方）后面**紧跟**否认词：时间词是那句否认陈述的时间范围（「目前未服药」「近期无加重」「近来未再发」），
 * 不是另一小句里那处胸部症状的起病或变化线索。被否认的是转归（缓解、好转、改善…）时不算——「目前未缓解」「近期未见好转」说的是症状仍在。
 * 传入线索之后、同一逗号小句内的文字；「无缓解」「无法」「无力」这类不是否认的固定写法须已由调用方遮住。见 cueLocalNegation.stateTimeNote。
 */
export function cueScopesNegatedStatement(afterCueInClause: string): boolean {
  return STATE_TIME_NEGATED_STATEMENT.test(afterCueInClause.replace(/\s+/gu, ""));
}
