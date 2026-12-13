import { pipelineMode } from "./pipeline-policy";
import { boundedStringMemo } from "./pure-memo";
import { DELIVERY_REWRITE_RULES, observeTextRewrite } from "./delivery-rewrite-ledger";
/** Observation only; original clinical transforms and their return values are unchanged. */
export const FORMULA_ANALYSIS_REWRITE_RULES = Object.freeze({ family: DELIVERY_REWRITE_RULES.formula, leaves: ["tidyPunctuation","withProcessingFromTable","reviewAuthoredFormulaAnalysis","withShorthandPairsMatchingHerbs","withRecountedHerbCountWords","withMentionsAlignedToTableNames","withoutDecoctionMethodHarmonizingClaims","withOpeningMatchingFormulaName","withoutChartAssertionClauses","withoutProcessParentheticals","withoutStrayLeadingRoleVerb","withoutRepeatedEffectEcho"] as const });
import { getTcmHerbDoseLimit, herbFunctionKnowledgeForDisplay, isKnownTcmHerbName } from "./tcm-knowledge";
import { compositionIdentityName, formulaNameComponents, formulaNameIsVerbPhrase, isKnownFormulaNameFragment } from "./tcm-formula-provenance";
import { textbookDistinctHerbKey, textbookEntryName } from "./herb-textbook-identity";
import { resolveGovernedTcmHerbIdentity } from "./tcm-herb-identity";
import doctrinePhrasesJson from "../data/tcm-formula-doctrine-phrases.source.json";
import herbClaimConceptsJson from "../data/tcm-herb-claim-concepts.source.json";
import herbUsageNamesJson from "../data/tcm-herb-usage-names.json";

// 第七十轮：纯函数缓存放在文件开头，模块初始化时的调用也能用（不进暂时性死区）。
const formulaAnalysisHerbMentionsCached = boundedStringMemo((text: string) => formulaAnalysisHerbMentionsUncached(text), 5_000);
/**
 * 模型写的方解怎么审（2026-09-29，甲方 9.24/9.27 医学测评第 6 条）。
 *
 * 【之前】`formulaAnalysisIsGroundedInCandidate` 是一道硬闸：方解里只要扫到一个「本方没有的药名」
 * 就整段丢弃、换成服务端逐味拼接的模板。扫描按 2–4 字窗口逐位查药名库，于是本方药名的**一部分**
 * 也算外来药——苦杏仁里的「杏仁」、熟地黄里的「地黄」、酸枣仁里的「枣仁」、金银花里的「银花」、
 * 石菖蒲里的「菖蒲」，炮制写法「煅龙齿/酒黄芩」对处方里的「龙齿/黄芩」，甚至方名「玉屏风散」里的
 * 「屏风」（防风别名）。甲方 9 例重放 9/9 被判不合格；485 张真实处方模拟 84% 会被误判。医生看到的
 * 「炙甘草取其祛痰止咳之长」「直治肺主皮毛，开窍于鼻」都出自那个模板，不是模型写的。
 *
 * 【现在】不再整段丢弃（owner 2026-09-29：不要硬拦截把模型内容换成模板）。
 *   1. 药名按**最长匹配**逐段识别，并统一到「去炮制的受治理正名」再与本方比对；方名片段整段跳过；
 *      「去木通」「以通草易木通」这类说明加减的写法不算外来药。
 *   2. 真正的外来药只删**提到它的那一个分句**，其余原文保留；剂量、Markdown、内部节点编号
 *      （P1/P2）与阶段代号（M03）就地清掉。
 *   3. 只有清理后几乎不剩内容、或根本没在讲本方（点到的本方药味不足 2 味）时，才回落服务端兜底。
 * 模型侧的纠偏在提示词与修复轮提示里（「方解只讨论 candidate.herbs 中的药味」），不额外加修复轮——
 * 方解措辞不改变可服用性，不值得为它多等一轮模型。
 */

export type FormulaAnalysisReview = {
  /** 清理后的方解；usable=false 时调用方应回落兜底。 */
  text: string;
  usable: boolean;
  /** 点到的本方药味数（按去炮制正名去重）。 */
  ownMentioned: number;
  /** 被删掉分句的真正外来药（原文写法）。 */
  foreignHerbs: string[];
  /** 做了哪些清理，供遥测统计采用率。 */
  adjustments: string[];
};

type Span = { start: number; end: number; token: string };

const MAX_HERB_TOKEN = 6;
const MAX_FORMULA_NAME = 12;
const FORMULA_NAME_SUFFIX = /[汤散丸饮丹膏煎方]/;
// 说明加减、对照原方、禁忌时提到本方没有的药，是方解的正当内容，不是「把别的方套过来」。
const EXEMPT_PREFIX = /(?:去|减|除|除去|删|不用|不取|未用|弃|易|代|替|换|改|而非|原方|原书|较|比|慎|忌|不宜|无需|无须|勿)[^，。；,;]{0,2}$/;
const EXEMPT_SUFFIX = /^[^，。；,;]{0,2}(?:易为|改为|换为|代之|替之|之类)/;
const PLACEHOLDER_ANALYSIS = /(?:具体配伍作用|具体作用).*(?:结合方义|复核)|同上述|参见前文|^依据最终药味、君臣佐使与对应病机生成。?$|由服务端(?:知识库)?生成/;
const DOSE_TOKEN = /[（(]?\s*\d+(?:\.\d+)?\s*(?:g|克|mg|毫克|ml|毫升|片|粒|枚)\s*[）)]?/gi;
const CLAUSE_BREAK = /[，,；;。！？!?：:]/;
/** 饮片的切制规格后缀（药典饮片名「黄芩片」「黄连片」「鹿茸片」）：写在药名后面，不改变是哪一味药。 */
const CUT_FORM_SUFFIX = "片";
/**
 * 对举的两个名词（阴阳、气血、寒热、表里、虚实…，以及两脏简称肝肾、脾胃、心肾…）：它们后面接「并/兼/且＋动词」时是「X并补」「X兼顾」，
 * 「并」是副词，不是分句连词；单独剩下它们也不成一句话（2026-10-20 第八轮，X-G-2843「鹿胶温补精血，阴阳、宁心神」：
 * 「阴阳并补…」里含错说法的一段被连「并」删掉，剩一个没有谓语的「阴阳」）。有限闭集、构词式守卫。
 */
const CONTRAST_PAIR = /^(?:阴阳|气血|寒热|表里|虚实|升降|攻补|刚柔|润燥|动静|开合|补泻|通涩|寒温|清补|精血|水火|气阴|[心肝脾肺肾胃胆]{2})$/u;

function stripAnnotation(name: string): string {
  return name.replace(/[（(][^）)]*[）)]/g, "").replace(/\s+/g, "").trim();
}

function identityOf(name: string): string {
  const cleaned = stripAnnotation(name);
  if (!cleaned) return "";
  return compositionIdentityName(cleaned) || cleaned;
}

function formulaNameSpans(text: string): Span[] {
  const spans: Span[] = [];
  const bookPattern = /《[^》]{1,40}》/g;
  for (const match of text.matchAll(bookPattern)) {
    spans.push({ start: match.index ?? 0, end: (match.index ?? 0) + match[0].length, token: match[0] });
  }
  for (let end = 0; end < text.length; end += 1) {
    if (!FORMULA_NAME_SUFFIX.test(text[end])) continue;
    for (let length = Math.min(MAX_FORMULA_NAME, end + 1); length >= 3; length -= 1) {
      const start = end - length + 1;
      const fragment = text.slice(start, end + 1);
      if (/[，,；;。：:、\s]/.test(fragment)) continue;
      // 「吴茱萸散寒降逆」「木香行气散结」：散后面接着成词是药名加动词，不是方名（与出处层同一判据 formulaNameIsVerbPhrase）。
      // 此前把「吴茱萸散」当方名挡掉，吴茱萸在方义里点不到（2026-10-19 M 集 RobustSDT-single_0542）。
      if (formulaNameIsVerbPhrase(fragment, text.slice(end + 1))) break;
      if (isKnownFormulaNameFragment(fragment)) {
        spans.push({ start, end: end + 1, token: fragment });
        break;
      }
    }
  }
  return spans;
}

function insideAny(index: number, spans: readonly Span[]): Span | undefined {
  return spans.find((span) => index >= span.start && index < span.end);
}

const unrelatedAliasCache = new Map<string, boolean>();
/**
 * 歧义、不能自动落到哪一味药的别名，而且它可能指的几味药与它一个字都不相同（「风药」曾挂泽兰/黄藤，「万年」挂木通/通草，「伏菟」挂茯苓/茯苓皮）：
 * 方义里出现时是描述词或偶合的字串，不是药名（2026-10-19 甲方标准病历 9「制风药之燥」被当成方外药剪成「制之燥」）。
 * 品种未定的本药名（乌头→川乌/草乌、沙参→南/北沙参、芍药→白芍/赤芍）每个候选都与它共字，照算药名；没有候选的
 *（关木通、雷公藤这类禁用药本身）是否算药名仍由 isKnownTcmHerbName 定。只改「算不算药名」，不改任何身份解析。
 */
function isUnrelatedAmbiguousAlias(token: string): boolean {
  const cached = unrelatedAliasCache.get(token);
  if (cached !== undefined) return cached;
  const resolution = resolveGovernedTcmHerbIdentity(token);
  const candidates = resolution.status === "ambiguous" && !resolution.canonicalName ? resolution.candidates || [] : [];
  // 一个候选都不与它共字才算毫不相干：只要有候选共字（「萆薢」→粉萆薢/绵萆薢/黄山药、「贯众」→绵马贯众/狗脊）仍是药名。
  const unrelated = candidates.length > 0 && candidates.every((candidate) => ![...token].some((char) => candidate.includes(char)));
  unrelatedAliasCache.set(token, unrelated);
  return unrelated;
}

/**
 * 自由文本里，一个词算不算「点了一味方外药」（2026-11-01 第三十三轮）。
 * 把《方剂学》方解原文拿来自检：139 首里 62 首被判含方外药、连句删改。根因是别名表 6461 条里 4672 条来自未复核的中草药数据集
 *（unique_source_backed：血通→千年健、能消→威灵仙、重药→鱼腥草、旁通→蒺藜），又是在没有分词的文本上滑窗匹配，于是「活血通络」「能消水肿」都成了药名，
 * 「牛膝活血通经」被剪成「牛膝活经」。这一类名字可以用来归一药味表，不能用来删模型写的话。
 * 只有两条都成立才算：名字可靠（药典正名、人工裁定、或在教材与方剂目录的组成里真的作为药名出现过，表由 build-herb-usage-names.mjs 生成；炮制字头去掉后还得是两字以上的名字）；位置像药名（句首，或紧跟连接、配伍用字）——
 * 前面贴着实词的是词组的一部分（「宁神益智」「四君子」）。判不准时不算方外药：方义多留一个词的代价，远小于把对的句子删残。
 */
const HERB_USAGE_NAMES = new Set<string>((herbUsageNamesJson as { names: string[] }).names);
const HERB_PROCESSING_PREFIX = /^(?:蜜炙|麸炒|土炒|醋制|酒制|盐制|姜制|炒|炙|煅|制|生|焦|炮)/u;
const HERB_POSITION_LEAD = /[、，,。；;：:（(和与及同配伍合佐臣君使以用加助兼并且而入取选重若如去除减易代共由因于为中有含又更再另亦则故更将把]/u;
export function herbWordReliableInFreeText(token: string): boolean {
  const reliable = (name: string) => {
    const status = resolveGovernedTcmHerbIdentity(name).status;
    if (status === "unique_source_backed") return HERB_USAGE_NAMES.has(name);
    return status !== "unmapped" || Boolean(getTcmHerbDoseLimit(name)) || HERB_USAGE_NAMES.has(name);
  };
  if (reliable(token)) return true;
  const stripped = token.replace(HERB_PROCESSING_PREFIX, "");
  return stripped !== token && stripped.length >= 2 && reliable(stripped);
}
export function mentionInHerbPosition(text: string, start: number): boolean {
  if (start <= 0) return true;
  const previous = text[start - 1];
  return !/[一-鿿]/u.test(previous) || HERB_POSITION_LEAD.test(previous);
}

/** 最长匹配识别文中的药名（跳过方名与书名片段、与所指药味毫不相干的歧义别名）。 */
export function formulaAnalysisHerbMentions(text: string): Span[] {
  if (typeof text !== "string") return formulaAnalysisHerbMentionsUncached(text);
  return formulaAnalysisHerbMentionsCached(text).map((span) => ({ ...span }));
}
function formulaAnalysisHerbMentionsUncached(text: string): Span[] {
  const blocked = formulaNameSpans(text);
  const mentions: Span[] = [];
  let index = 0;
  while (index < text.length) {
    const block = insideAny(index, blocked);
    if (block) {
      index = block.end;
      continue;
    }
    let matched: Span | undefined;
    for (let width = Math.min(MAX_HERB_TOKEN, text.length - index); width >= 2; width -= 1) {
      const token = text.slice(index, index + width);
      if (/[^一-鿿]/.test(token)) continue;
      if (isKnownTcmHerbName(token) && !isUnrelatedAmbiguousAlias(token)) {
        matched = { start: index, end: index + width, token };
        break;
      }
    }
    if (matched) {
      mentions.push(matched);
      index = matched.end;
    } else {
      index += 1;
    }
  }
  return mentions;
}

function clauseBounds(text: string, index: number): { start: number; end: number } {
  let start = index;
  while (start > 0 && !CLAUSE_BREAK.test(text[start - 1])) start -= 1;
  let end = index;
  while (end < text.length && !CLAUSE_BREAK.test(text[end])) end += 1;
  // 连同分句后的标点一起删；句末句号保留给前一分句收尾。
  if (end < text.length && text[end] !== "。") end += 1;
  return { start, end };
}

const CHINESE_NUMERAL = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
/** 以连接或辅助说法开头、没有自己主语的半句（前一分句那味药的说明的延续）。有限闭集的构词式。 */
const SUBJECTLESS_CONTINUATION = /^\s*(?:助|又|并|且|兼|亦|还|更|以|而|使|其中|与|配合?|协|佐助|制约|监制)/u;

/**
 * 提到外来药的分句怎么改（2026-10-14 独立评审）：分句里没有本方药时整句删（原行为）；分句里也点了本方药时，
 * 只删外来药名和它旁边的一个顿号/连词，本方药名留下，同句的「二药」「三味」按剩下的本方药味数改写——
 * 此前整句删，「黄柏、苍术二药共为君」（苍术已被剔出本方）删成了没有君药名的「直清下注足部之湿热」。
 */
/** 顿号分开的一小段只是药名（「黄柏」「黄柏、苍术」里的「黄柏」）：去掉药名和引子后什么也不剩。 */
function bareHerbList(piece: string): boolean {
  let rest = piece;
  for (const mention of [...formulaAnalysisHerbMentions(piece)].sort((left, right) => right.start - left.start)) {
    rest = `${rest.slice(0, mention.start)}${rest.slice(mention.end)}`;
  }
  return !/[一-鿿]/u.test(rest.replace(/^(?:以|佐以|配以|伍以|加)/u, ""));
}

/**
 * 一组全是外来药的主语（「煅龙骨、煅牡蛎镇惊收敛」「佐以朱砂、琥珀安神定志」）：返回这一组（连引子）在 out 里的起点；
 * 组里有本方药、或说明里点了药名时返回 undefined（那时说明可能是在讲本方药，由调用方按只去药名处理）。
 * 2026-10-20 第八轮（X-G-2496）：只去药名时，两味外来药共有的说明「镇惊收敛」成了没有主语的半句，粘在下一个本方药前面。
 */
function foreignSubjectGroupStart(out: string, span: Span, foreignSpans: readonly Span[]): number | undefined {
  const isForeignAt = (start: number, end: number) => foreignSpans.some((item) => item.start === start && item.end === end);
  const pieceStart = span.start > 0 ? out.lastIndexOf("、", span.start - 1) + 1 : 0;
  // 本小段名字前面只能是引子（佐以/配以…），不能是别的内容。
  const lead = out.slice(pieceStart, span.start).replace(/^(?:以|佐以|配以|伍以|加|辅以|臣以|君以|使以)/u, "");
  // 引子之后还有字（别的药名或描述）时，这一小段不只是「外来药＋说明」。
  if (/[一-鿿]/u.test(lead)) return undefined;
  let runStart = pieceStart;
  while (runStart > 0 && out[runStart - 1] === "、") {
    const previousStart = out.lastIndexOf("、", runStart - 2) + 1;
    const previous = out.slice(previousStart, runStart - 1);
    if (!bareHerbList(previous)) break;
    const names = formulaAnalysisHerbMentions(previous);
    if (names.length === 0 || names.some((item) => !isForeignAt(previousStart + item.start, previousStart + item.end))) return undefined;
    runStart = previousStart;
  }
  return runStart;
}

function withoutForeignHerbNames(clause: string, foreignSpans: readonly Span[], ownCount: number): string {
  if (ownCount === 0) return "";
  let out = clause;
  // 已整组删掉的区间起点：比它靠后的外来药名随之没了，不再单独处理。
  let removedFrom = Number.POSITIVE_INFINITY;
  for (const span of [...foreignSpans].sort((left, right) => right.start - left.start)) {
    if (span.start >= removedFrom) continue;
    let start = span.start;
    let end = span.end;
    // 外来药自成顿号一小段、带着自己的说明（「黄柏苦寒清热燥湿、苍术燥湿」，2026-10-19 留出例 S145）：连同说明整小段去掉。
    // 此前只去药名，剩「黄柏苦寒清热燥湿燥湿」。前一小段只是药名（「黄柏、苍术二药共为君」）时仍只去药名。
    const nextSeparator = out.indexOf("、", end);
    const clauseTail = out.slice(end).search(/[，,；;。]/u);
    const pieceEnd = nextSeparator >= 0 ? nextSeparator : clauseTail >= 0 ? end + clauseTail : out.length;
    const ownPredicate = out.slice(end, pieceEnd);
    const predicateOnly = /[一-鿿]/u.test(ownPredicate) && formulaAnalysisHerbMentions(ownPredicate).length === 0;
    // 这一组主语全是外来药、后面的说明也只讲它们：整组连说明一起去掉（见 foreignSubjectGroupStart）。
    if (predicateOnly && ownCount > 0) {
      const groupStart = foreignSubjectGroupStart(out, span, foreignSpans);
      // 后面还有别的小段（「、五味子…」）：连这一组后面的顿号一起去。这一组是分句里最后一小段时，前一小段不是药名（有自己的说明），
      // 下面「外来药自成一小段」的分支已经整小段去掉。
      if (groupStart !== undefined && out[pieceEnd] === "、") {
        out = `${out.slice(0, groupStart)}${out.slice(pieceEnd + 1)}`;
        removedFrom = groupStart;
        continue;
      }
    }
    if (predicateOnly && out[start - 1] === "、") {
      const previousStart = out.lastIndexOf("、", start - 2) + 1;
      if (!bareHerbList(out.slice(previousStart, start - 1))) {
        out = `${out.slice(0, start - 1)}${out.slice(pieceEnd)}`;
        continue;
      }
    }
    if (predicateOnly && start === 0 && nextSeparator >= 0 && !bareHerbList(out.slice(nextSeparator + 1))) {
      out = out.slice(nextSeparator + 1);
      continue;
    }
    if (/[、和及与]/.test(out[start - 1] || "")) start -= 1;
    else if (out[end] === "、") end += 1;
    out = `${out.slice(0, start)}${out.slice(end)}`;
    // 去掉药名后前后两段说明连成同一个词叠写（「清热燥湿」＋「燥湿」）：只留一个。
    for (let width = 4; width >= 2; width -= 1) {
      const left = out.slice(Math.max(0, start - width), start);
      if (left.length === width && /^[一-鿿]+$/u.test(left) && out.slice(start, start + width) === left) {
        out = `${out.slice(0, start)}${out.slice(start + width)}`;
        break;
      }
    }
  }
  return out
    // 「五味子」的「五味」是药名，不是味数（2026-10-19 M 集 0486：删掉外来药后「煅牡蛎、五味子为佐」改成了「煅牡蛎、二味子为佐」）。
    .replace(/([一二两三四五六七八九])(药|味)(?!子)(共)?/g, (_match, _numeral: string, unit: string, together: string | undefined) =>
      ownCount >= 2 ? `${CHINESE_NUMERAL[ownCount] || ""}${unit}${together || ""}` : "")
    .replace(/([二两三四五六七八九])(臣|佐)/g, (match: string, _numeral: string, unit: string) =>
      ownCount >= 2 ? `${CHINESE_NUMERAL[ownCount] || ""}${unit}` : match);
}

export function tidyPunctuation(text: string): string {
  return observeTextRewrite({ ...DELIVERY_REWRITE_RULES.formula, ruleId: "formula.tidyPunctuation" }, text, () => {
  return text
    .replace(/([，,；;、])\s*(?=[，,；;。])/g, "")
    // 逗号后面直接是冒号（「本方以温脾汤加减，：附子…」，2026-10-20 X-G-0382）：删去的是冒号前那一小句，留下的逗号是多余的；冒号后面紧跟标点则冒号是多余的。
    .replace(/([，,；;、])\s*(?=[：:])/g, "")
    .replace(/([：:])\s*(?=[，,；;。、])/g, "")
    .replace(/^[，,；;、。\s]+/, "")
    .replace(/[，,；;、]+。/g, "。")
    .replace(/[，,；;、]+$/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();

  });
}

function replaceInternalReferences(text: string, nodeLabels: Readonly<Record<string, string>>): { text: string; changed: boolean } {
  let changed = false;
  let next = text.replace(/(?:与)?M0[1-5](?:已)?(?:锁定|签名)?(?:的|之)?/g, (match) => {
    changed = true;
    return match.startsWith("与") ? "与本例" : "本例";
  });
  // 提示词里的系统说法被模型写进方义：「分治脾肾两层次级病机」（2026-10-14 全量复测 190 例中 1 例）、
  //「与本例已锁定治法方向不符」（同日独立评审）。改成病机、本例的原话说法。
  next = next.replace(/次级病机(?:节点)?|病机节点/g, () => {
    changed = true;
    return "病机";
  }).replace(/(?:本例)?已锁定(?:的|之)?(?=治法|证候|方向|病机)/g, () => {
    changed = true;
    return "本例";
  });
  next = next.replace(/[（(]\s*P\d+\s*[）)]/g, () => {
    changed = true;
    return "";
  });
  next = next.replace(/P(\d+)(之)?/g, (match: string, id: string, of: string | undefined, offset: number, whole: string) => {
    changed = true;
    const label = nodeLabels[`P${id}`];
    // 「以顾P4之脾运不足」：后文已经说了这条病机，就只删编号，不再把标签塞回去（否则成了「脾运不足之脾运不足」）。
    const following = whole.slice(offset + match.length, offset + match.length + 4);
    if (!label || (of && following.startsWith(label.slice(0, 2)))) return "";
    return `${label}${of || ""}`;
  });
  return { text: next, changed };
}

/**
 * 修复提示词里的系统说法被模型写进方义（2026-10-19；X-E-0512「去肉桂，因本例签名治法与患者事实均未成立温阳方向，故不保留该药」、
 * X-G-1737、TCM-SD-484153「因本例治法方向未涵盖其收载方向，故不纳入」、BEST4SDT-174「因其温阳方向在本例…中无成立依据，故不保留」）。
 * 删掉「，因…故不保留/不纳入」这半句，「去肉桂」留下。只认这几个出自修复提示的说法，临床理由（「去肉桂之温燥」）不动。
 */
const REPAIR_PROMPT_JUSTIFICATION = /[，,]\s*因(?:[^。；;，,]*[，,])?[^。；;]*?(?:签名|成立依据|收载方向|均未成立[^。；;，,]{0,8}方向)[^。；;]*?[，,]?\s*故不(?:保留|纳入)(?:该药|此药)?/gu;

/**
 * 修复轮驳回理由的另一种写法：「去菟丝子，因本例无寒热偏象可据，其温阳方向未成立。」「去僵蚕，因其化痰软坚方向于本例未成立，改由…」
 *（2026-10-19 M 集 BEST4SDT-250）。「X方向（未/不）成立」是服务端合同的话（方向核验），不是方解；整句讲的是删药过程，整句去掉。
 */
const DIRECTION_NOT_ESTABLISHED_SENTENCE = /[^。！!]*方向[^，,。；;]{0,8}(?:未|不)成立[^。！!]*[。！!]?/gu;

function withoutRepairPromptJustification(text: string): { text: string; changed: boolean } {
  const next = text.replace(REPAIR_PROMPT_JUSTIFICATION, "").replace(DIRECTION_NOT_ESTABLISHED_SENTENCE, (sentence: string) =>
    // 同一句里有君臣佐使的分工（不是只讲删药），只去掉讲「方向未成立」的那一小句。
    /为[君臣佐使]/u.test(sentence) ? sentence.replace(/[，,；;]?[^，,。；;]*方向[^，,。；;]{0,8}(?:未|不)成立[^，,。；;]*/u, "") : "");
  return { text: next, changed: next !== text };
}

/**
 * 模型的自言自语（2026-10-19；RobustSDT-single_0448「加黄芪未入而以黄芪固表」——黄芪明明在方中；X-G-2860「去僵蚕未加」）：
 *「加X未入…」整个小句不留；「去X未加」只留「去X」。「未入煎」之类讲煎法的不在此列。
 */
const SELF_TALK_CLAUSE = /加[^，,。；;]{1,8}?未入(?!煎)/u;

function withoutSelfTalk(text: string): { text: string; changed: boolean } {
  // 按小句切开（标点留在小句末尾），去掉自言自语的小句；它若以句号/分号收尾，把这个收尾交给前一个保留的小句。
  const parts = text.split(/(?<=[，,。；;])/u);
  const kept: string[] = [];
  for (const part of parts) {
    if (!SELF_TALK_CLAUSE.test(part)) {
      kept.push(part);
      continue;
    }
    const ending = part.match(/[。；;]$/u)?.[0];
    if (ending && kept.length > 0) kept[kept.length - 1] = kept[kept.length - 1].replace(/[，,]$/u, ending);
  }
  const next = kept.join("").replace(/(去[^，,。；;]{1,8}?)未加/gu, "$1");
  return { text: next, changed: next !== text };
}

type DoctrineRow = { name: string; aliases?: string[]; phrase: string };
const DOCTRINE = doctrinePhrasesJson as unknown as { opposites: Record<string, string>; formulas: DoctrineRow[] };

/**
 * 阴阳互求的说法写反（tcm-formula-doctrine-phrases.source.json：《方剂学》左归丸「阳中求阴」、右归丸与肾气丸「阴中求阳」）。
 * 方义点到表中恰好一首方、而写的是相反的那一种时，换成教材原词（甲方标准病历 6：左归丸写成「阴中求阳」）。
 */
function withTextbookDoctrinePhrase(text: string): { text: string; changed: boolean } {
  const named = DOCTRINE.formulas.filter((row) => [row.name, ...(row.aliases || [])].some((name) => text.includes(name)));
  if (named.length !== 1) return { text, changed: false };
  const right = named[0].phrase;
  const wrong = DOCTRINE.opposites[right];
  if (!wrong) return { text, changed: false };
  // 模型两种说法都写了（「阳中求阴、阴中求阳」）时，改过来就成了同一短语连写两遍（2026-10-19 甲方标准病历 6：
  //「二者相配阳中求阴、阳中求阴」），相邻的重复只留一个；已经改过、留着重复的（交付面再投影）同样收拢。
  const escaped = right.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const repeated = new RegExp(`${escaped}(?:[、，,和与及又并]?${escaped})+`, "gu");
  const next = text.split(wrong).join(right).replace(repeated, right);
  return { text: next, changed: next !== text };
}

/** 主语药前面的引子（「佐以」「加」…，受治理表 subjectLeads），最长优先。 */
const SUBJECT_LEAD = new RegExp(`^(?:${[...((herbClaimConceptsJson as unknown as { subjectLeads?: string[] }).subjectLeads || [])]
  .sort((left, right) => right.length - left.length).map((item) => item.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") || "(?!)"})`, "u");

/** 两味药的合称（「硝黄」「芩连」，受治理表 tcm-herb-claim-concepts.source.json shorthandPairs）。 */
const SHORTHAND_PAIRS = ((herbClaimConceptsJson as unknown as { shorthandPairs?: Array<{ term: string; herbs: [string, string] }> }).shorthandPairs || [])
  .filter((item) => typeof item.term === "string" && item.term.length >= 2 && Array.isArray(item.herbs) && item.herbs.length === 2);

/**
 * 合称里只有一味在方中（2026-10-19 留出例 S046：方中无芒硝，方义「炙甘草为使，调和诸药、缓硝黄之峻」）：改成在方中的那一味。
 * 两味都在、都不在，或合称是方名的一部分（银翘散、知柏地黄丸）时不动。
 */
export function withShorthandPairsMatchingHerbs(text: string, candidateHerbs: readonly string[]): { text: string; changed: boolean } {
  return observeTextRewrite({ ...DELIVERY_REWRITE_RULES.formula, ruleId: "formula.withShorthandPairsMatchingHerbs" }, text, () => {
  const own = new Set(candidateHerbs.map(identityOf).filter(Boolean));
  let changed = false;
  let next = text;
  for (const pair of SHORTHAND_PAIRS) {
    if (!next.includes(pair.term)) continue;
    const present = pair.herbs.filter((herb) => own.has(identityOf(herb)));
    if (present.length !== 1) continue;
    const pieces = next.split(pair.term);
    let built = pieces[0];
    for (const piece of pieces.slice(1)) {
      // 合称后面紧跟方名词尾（银翘散、知柏地黄丸）：是方名，不改。
      if (COUNT_WORD_IN_FORMULA_NAME.test(piece)) {
        built += `${pair.term}${piece}`;
      } else {
        built += `${present[0]}${piece}`;
        changed = true;
      }
    }
    next = built;
  }
  return { text: next, changed };

  }, result => result.text);
}

/**
 * 「二药」「三味」「四者」这类数量词。「二者」此前不收（它也可以指两个方面）；按作主语的药数来核以后，
 * 指两个方面的「二者」前面点不出两味作主语的药，不会被改（2026-10-19 甲方病历 7「生地黄、牡丹皮…，当归身…，四者共奏」）。
 */
const HERB_COUNT_WORD = /([二两三四五六七八九])(药|味|者)/gu;
/** 数量词后紧跟方名的（六味地黄丸、五味消毒饮、四味香薷饮）：数量词是方名的一部分。 */
const COUNT_WORD_IN_FORMULA_NAME = /^[^，,。；;：:、\s]{0,5}?(?:汤|丸|散|饮|丹|膏)/u;

/**
 * 数量词与点到的药味数对不上（2026-10-19 甲方标准病历 9：「蝉蜕、炒牛蒡子助其疏散风热…，当归养血和营以调营卫，四味共解风热犯卫」，
 * 前面只点了三味）。数的是同一段（上一个分号或句号之后）里、数量词之前**作主语**的本方药：逗号、顿号分开的每一小段开头的那味药
 *（「知母苦寒质润，助石膏泻火…，麦冬甘寒…，二药为臣」里的石膏是宾语，不数）。数量词说的可以是最后几味
 *（「丹参助君活经，竹茹、陈皮…，黄芪…，三药分承…」），所以只要等于从后往前数的某个数就不动；
 * 段里作主语的药不到两味时看整句（「盐黄柏…；苍术…，二药寒温相制」跨分号指前后两味），整句也对不上、且整句不到两味时不动
 *（「二药」只点一味的那一种由交付面单独处理）。药名经 formulaAnalysisHerbMentions 认（别名、炮制名、鹿胶珠＝鹿角胶）；
 * 落在药名或方名里的数字（五味子、六味地黄丸）不算数量词。
 */
export function withRecountedHerbCountWords(text: string, candidateHerbs: readonly string[]): { text: string; changed: boolean } {
  return observeTextRewrite({ ...DELIVERY_REWRITE_RULES.formula, ruleId: "formula.withRecountedHerbCountWords" }, text, () => {
  const own = new Set(candidateHerbs.map(identityOf).filter(Boolean));
  if (own.size === 0 || !HERB_COUNT_WORD.test(text)) return { text, changed: false };
  HERB_COUNT_WORD.lastIndex = 0;
  // 本方药的写法（原名与组成身份名），最长优先：药名识别会把「没药散瘀」「升麻散火」当方名跳过，这里按本方药名直接认开头。
  const ownNames = [...new Set(candidateHerbs.flatMap((name) => [stripAnnotation(name), identityOf(name)]).filter((name) => name && name.length >= 2))]
    .sort((left, right) => right.length - left.length);
  /** 一小段开头作主语的本方药（去掉「佐以」「加」这类引子之后）。 */
  const headIdentity = (piece: string): string => {
    const body = piece.trim().replace(SUBJECT_LEAD, "");
    const mention = formulaAnalysisHerbMentions(body).find((item) => item.start === 0);
    const identity = mention ? identityOf(mention.token) : identityOf(ownNames.find((name) => body.startsWith(name)) || "");
    return identity && own.has(identity) ? identity : "";
  };
  /** 一段（分号之间）里各小段开头作主语的本方药，按出现顺序去重。 */
  const subjectsOf = (segment: string): string[] => {
    const found: string[] = [];
    for (const piece of segment.split(/[，,、]/u)) {
      const identity = headIdentity(piece);
      if (identity && !found.includes(identity)) found.push(identity);
    }
    return found;
  };
  let changed = false;
  const rewritten = text.split(/(?<=[。！!])/u).map((sentence) => {
    const spans = formulaAnalysisHerbMentions(sentence);
    return sentence.replace(HERB_COUNT_WORD, (match: string, numeral: string, unit: string, offset: number) => {
      if (spans.some((span) => offset < span.end && offset + match.length > span.start)) return match;
      const after = sentence.slice(offset + match.length);
      if (after.startsWith("子") || COUNT_WORD_IN_FORMULA_NAME.test(after)) return match;
      const stated = numeral === "两" ? 2 : CHINESE_NUMERAL.indexOf(numeral);
      // 数量词紧跟一串顿号并列的药（「…炙甘草、大枣、饴糖五味」）：说的就是这一串，按这一串数（第三十三轮 B07 去掉生姜后写成五味，实有六味）。
      const listed = (sentence.slice(0, offset).split(/[，,；;]/u).pop() || "").split("、").map(headIdentity);
      if (listed.length >= 2 && listed.every(Boolean) && new Set(listed).size === listed.length && listed.length <= 9) {
        if (listed.length === stated) return match;
        changed = true;
        return `${CHINESE_NUMERAL[listed.length]}${unit}`;
      }
      // 本句数量词之前按分号分段：当前段里从后往前数的任意几味，或从当前段往前整段整段地加，等于原数就不动
      //（「白芍、当归…；白术、茯苓…，四味共为臣」跨分号指前后两段四味）。
      const segments = sentence.slice(0, offset).split(/[；;]/u).map(subjectsOf);
      const current = segments[segments.length - 1] || [];
      const accepted = new Set(current.map((_item, index) => current.length - index));
      // 同一味药在前后两段都作主语（「香薷、金银花为君，香薷辛温…；金银花甘寒…，二药一温一清」）只算一次。
      const union = new Set(current);
      for (let index = segments.length - 2; index >= 0; index -= 1) {
        segments[index].forEach((identity) => union.add(identity));
        accepted.add(union.size);
      }
      const running = union.size;
      if (accepted.has(stated)) return match;
      const counted = current.length >= 2 ? current.length : running;
      if (counted < 2 || counted > 9 || (current.length < 2 && segments.length < 2)) return match;
      changed = true;
      return `${CHINESE_NUMERAL[counted]}${unit}`;
    });
  }).join("");
  return { text: rewritten, changed };

  }, result => result.text);
}

/**
 * 方义里的药名与药味表写法不一时改成药味表的写法（2026-10-19 甲方病历 6：方义写「鹿胶珠、龟胶珠」，药味表与煎服行是
 *「鹿角胶、龟甲胶（烊化）」，独立评审判名称不一；胶珠是蛤粉烫制后入煎的另一种饮片规格）。只在能确定是同一味时改：
 *  · 按组成身份与教材分味（textbookDistinctHerbKey）对上药味表里唯一的一味；
 *  · 教材里各自单列的两味不改（茯神是茯苓的附药，熟地黄、生地黄各是一味）；
 *  · 方义写的是药味表名加部位（「当归身」）时不改；加炮制或修治字（「麸炒山药」「朱茯神」）时改成药味表的写法（见下）；
 *  · 只凭未经复核的中等置信别名对上的不改（「玉屏风」里的「屏风」）。
 * 改过之后，后面的外来药判断与功效核对按药味表这一味来看（鹿角胶性温补阳，「滋阴…退虚热」由功效核对去掉）。
 */
/**
 * medicineNames：本例病历里写的、本页推荐的成药西药名（及说明书目录认得的药名）。药名里的药味字不按药味表改写——
 * 2026-10-29 甲方病例：药味表有广藿香，注意事项「您已自服藿香正气水」被改成「广藿香正气水」，那是另一个药名。
 */
export function withMentionsAlignedToTableNames(text: string, candidateHerbs: readonly string[], medicineNames: readonly string[] = []): { text: string; changed: boolean } {
  return observeTextRewrite({ ...DELIVERY_REWRITE_RULES.formula, ruleId: "formula.withMentionsAlignedToTableNames" }, text, () => {
  const tableNames = [...new Set(candidateHerbs.map(stripAnnotation).filter(Boolean))];
  if (tableNames.length === 0) return { text, changed: false };
  const shielded: Span[] = [];
  for (const match of text.matchAll(/（原方[^）]*）|\(原方[^)]*\)|(?:^|[。；;，,])原方[^。；;，,]*/gu)) {
    shielded.push({ start: match.index!, end: match.index! + match[0].length, token: match[0] });
  }
  // 本身就是饮片名的不挡（说明书目录里有「黄芩片」「黄连片」这样的成药名，方义里的「黄芩片」仍按药味表写成黄芩；
  // 2026-10-29 回放 1,808 份留存结果时抓到 5 例方义由此改不回来）。
  for (const name of new Set(medicineNames.map((item) => String(item || "").trim()).filter((item) => item.length >= 3 && !isKnownTcmHerbName(item)))) {
    for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + name.length)) {
      shielded.push({ start: at, end: at + name.length, token: name });
    }
  }
  const replacements: Array<{ start: number; end: number; name: string }> = [];
  for (const mention of formulaAnalysisHerbMentions(text)) {
    if (insideAny(mention.start, shielded)) continue;
    const token = mention.token;
    if (tableNames.includes(token)) continue;
    // 「并制半夏之毒」「以制附子之燥」：这里的「制」是动词，不是炮制字头，去掉就成了「并半夏之毒」（第三十三轮：半夏厚朴汤一类方义 5/84）。
    if (/^制/u.test(token) && /^(?:之|毒|燥|寒|热|烈|腻|性)/u.test(text.slice(mention.end, mention.end + 1))) continue;
    // 「兼制青皮辛散之性」「以制半夏」：前面是连接或虚词时「制」也是动词（第三十三轮 A02 曾改成「兼青皮辛散之性」）。
    if (/^制/u.test(token) && /[兼并以佐又能可而且反]$/u.test(text.slice(0, mention.start))) continue;
    // 饮片切制规格「片」（2026-10-20 第八轮，X-G-0811/1737/2146/0679/0629：方义写「黄芩片」「酒黄连片」「鹿茸片」，药味表是「黄芩」「黄连」「鹿茸」）：
    // 模型把药典的饮片名（黄芩片）抄进方义，服务端把药味表的名字归成基原药名（黄芩）、炮制栏记「切片」，方义里的写法没有跟着归一。
    // 去掉末尾的「片」后与药味表同名、或只差前面的炮制字时，按药味表的写法改（下面的判据对去片后的名字照用）。
    const sliced = token.length > 2 && token.endsWith(CUT_FORM_SUFFIX) ? token.slice(0, -CUT_FORM_SUFFIX.length) : "";
    if (sliced && tableNames.includes(sliced)) {
      replacements.push({ start: mention.start, end: mention.end, name: sliced });
      continue;
    }
    const powderForms = tableNames.filter((name) => samePowderWriting(token, name));
    if (powderForms.length === 1) {
      replacements.push({ start: mention.start, end: mention.end, name: powderForms[0] });
      continue;
    }
    const body = sliced && formulaAnalysisHerbMentions(sliced).some((item) => item.start === 0 && item.end === sliced.length) ? sliced : token;
    // 方义写的是药味表名前加炮制或修治字（朱茯神、姜天麻、煅石决明、盐杜仲、麸炒枳壳、酒黄芩、冬桑叶、生甘草）而药味表只写原名：
    // 改成药味表的写法。药味表是开出去的药，方义不得说成另一种饮片规格（2026-10-19 M/H 集 Claude 评审：天麻钩藤饮各例方义写
    //「朱茯神」、药表是茯神，朱茯神是朱砂拌制的另一种规格）。只认教材里是同一条目的（熟地黄与地黄、川牛膝与牛膝各是一味，不改）。
    const prefixed = tableNames.filter((name) => body.length > name.length && body.endsWith(name) &&
      textbookDistinctHerbKey(body) === textbookDistinctHerbKey(name) && textbookEntryName(body) === textbookEntryName(name) &&
      compositionIdentityName(body) === compositionIdentityName(name));
    if (prefixed.length === 1) {
      replacements.push({ start: mention.start, end: mention.end, name: prefixed[0] });
      continue;
    }
    if (tableNames.some((name) => token.includes(name))) continue;
    // 未经复核的中等置信别名不用来改字（「取玉屏风之意」里的「屏风」在别名表里挂到防风）。
    if (resolveGovernedTcmHerbIdentity(token).status === "unique_source_backed") continue;
    const key = textbookDistinctHerbKey(token);
    if (!key) continue;
    const matches = tableNames.filter((name) => textbookDistinctHerbKey(name) === key);
    if (matches.length !== 1) continue;
    const tokenEntry = textbookEntryName(token);
    const tableEntry = textbookEntryName(matches[0]);
    if (tokenEntry && tableEntry && tokenEntry !== tableEntry) continue;
    replacements.push({ start: mention.start, end: mention.end, name: matches[0] });
  }
  if (replacements.length === 0) return { text, changed: false };
  let out = text;
  for (const item of replacements.sort((left, right) => right.start - left.start)) {
    out = `${out.slice(0, item.start)}${item.name}${out.slice(item.end)}`;
  }
  return { text: out, changed: out !== text };

  }, result => result.text);
}

/**
 * 方义里的药名带上药味表「炮制」栏的字（第三十五轮）。编译把「炒白扁豆」拆成药名白扁豆 + 炮制炒，上面的对齐按药名改写后方义只剩「白扁豆」，
 * 药味表显示的却是「白扁豆（炒）」，独立评审判与处方不一致、丢了蜜炙润肺这层意思（燀苦杏仁、蜜紫菀、麸炒枳壳、姜厚朴、生甘草…）。
 * 只认炮制字头（闭集）；切片、捣碎、另煎这类不是药名的一部分。提到的正好是药味表这个名字时才补，别的写法（苦杏仁之于杏仁）不动。
 */
const PROCESSING_NAME_PREFIX = /^(?:煨|土|麸炒|土炒|米炒|蜜炙|醋炙|酒炙|盐炙|姜炙|醋炒|酒炒|盐炒|姜炒|炒|炙|煅|焦|生|蜜|盐|酒|醋|姜|燀|炮|制)$/u;
/** 药表里可以与品名连写的炮制前缀。交付与核对共用同一组判据。 */
export function analysisProcessingPrefixes(herbs: ReadonlyArray<{ name?: unknown; processing?: unknown }>): Map<string, string> {
  const prefixOf = new Map<string, string>();
  for (const herb of herbs) {
    const name = String(herb.name || "").trim();
    const prefix = String(herb.processing || "").trim();
    if (name && PROCESSING_NAME_PREFIX.test(prefix) && !name.startsWith(prefix)) prefixOf.set(name, prefix);
  }
  return prefixOf;
}

export function withProcessingFromTable(text: string, herbs: ReadonlyArray<{ name?: unknown; processing?: unknown }>): string {
  return observeTextRewrite({ ...DELIVERY_REWRITE_RULES.formula, ruleId: "formula.withProcessingFromTable" }, text, () => {
  const prefixOf = analysisProcessingPrefixes(herbs);
  if (prefixOf.size === 0) return text;
  let out = text;
  for (const mention of [...formulaAnalysisHerbMentions(text)].sort((left, right) => right.start - left.start)) {
    const prefix = prefixOf.get(mention.token);
    if (!prefix) continue;
    out = `${out.slice(0, mention.start)}${prefix}${out.slice(mention.start)}`;
  }
  return out;

  });
}

/**
 * 拿煎法当「调和药性」的手段（2026-10-19 甲方病历 6：「全方无使药，以胶类烊化、菟丝子包煎调和药性」，评审：用煎法来解释调和药性说不通）。
 * 闭集构词：「以……（烊化/包煎/先煎/后下/另煎/冲服/兑服/久煎）……调和」。命中的那一段（分号或句号之间）整段去掉；
 * 去掉后方义不再讲本方时不改。
 */
const DECOCTION_METHOD_AS_HARMONIZER = /以[^，,。；;]{0,24}(?:烊化|包煎|先煎|后下|另煎|冲服|兑服|久煎)[^，,。；;]{0,8}调和/u;
export function withoutDecoctionMethodHarmonizingClaims(text: string): { text: string; changed: boolean } {
  return observeTextRewrite({ ...DELIVERY_REWRITE_RULES.formula, ruleId: "formula.withoutDecoctionMethodHarmonizingClaims" }, text, () => {
  if (!DECOCTION_METHOD_AS_HARMONIZER.test(text)) return { text, changed: false };
  const kept: string[] = [];
  for (const segment of text.split(/(?<=[；;。])/u)) {
    if (DECOCTION_METHOD_AS_HARMONIZER.test(segment)) {
      // 去掉的一段以句号收尾时，前一段收尾的分号换成句号。
      if (/。\s*$/u.test(segment) && kept.length > 0) kept[kept.length - 1] = kept[kept.length - 1].replace(/[；;]\s*$/u, "。");
      continue;
    }
    kept.push(segment);
  }
  const out = kept.join("");
  return { text: out, changed: out !== text };

  }, result => result.text);
}

/** 组成身份，生用写法算同一味（生地黄 = 地黄、生石膏 = 石膏）：与交付面判断加药说法是否属实同一口径。 */
function rawFormIdentity(name: string): string {
  const trimmed = stripAnnotation(name);
  return identityOf(trimmed.length >= 3 ? trimmed.replace(/^生/u, "") : trimmed);
}

/** 小句开头连着的一串药名（「知母以清热生津」→ 知母；「煅石膏、黄芩」→ 两味），以及其后的部分。 */
function leadingHerbList(text: string): { names: Span[]; tailStart: number } {
  const names: Span[] = [];
  let cursor = 0;
  for (const mention of formulaAnalysisHerbMentions(text)) {
    const gap = text.slice(cursor, mention.start);
    if (names.length === 0 ? gap.trim() !== "" : !/^\s*[、和及与]?\s*$/u.test(gap)) break;
    names.push(mention);
    cursor = mention.end;
  }
  return { names, tailStart: cursor };
}

/**
 * 方义开头一句里对原方的增删说法不实（2026-10-19 甲方病历 9：「本方以消风散为基础加减，去煅石膏，加知母以清热生津」）：
 *  · 「加X」而X本来就在原方组成里：去掉X；一味不剩时这一小句（连同「以清热生津」这类说用意的尾巴）不留。
 *    交付面原有的同类判断只认小句里只有药名的写法，「加知母以清热生津」带着用意，于是漏过（同一函数现在两处共用）。
 *  · 「去X」而X这种写法（炮制）不在原方里、原方有它的原药、处方里两种都没有：改成原方的写法（「去煅石膏」→「去石膏」；
 *    《外科正宗》消风散用石膏）。原方根本没有X（「消渴方…去葛根」）：去掉X，一味不剩时这一小句不留（原方组成不足三味时不判）。
 * baseIngredients 取原书组成（originalBookFormulaIngredients）与受治理编译组成的并集；查不到组成时不动。只看第一句。
 */
/** 煎服时的引药、药引（清茶调下、苇根汤煎、姜枣煎服）：名录组成常不列，方义说去掉它们不算无中生有。 */
const DECOCTION_VEHICLES = /^(?:茶|茶叶|清茶|细茶|绿茶|生姜|姜|大枣|红枣|葱白|粳米|蜂蜜|白蜜|黄酒|酒|米酒|芦根|苇根|竹叶|灯心草|灯心)$/u;

export function withoutFalseBaseFormulaEdits(
  analysis: string,
  baseIngredients: readonly string[],
  prescribedHerbs: readonly string[],
  /** 名录里这个方名下各版本组成的并集（formulaNameVariantIngredients）；空时不判「原方没有」。 */
  variantIngredients: readonly string[] = [],
): { text: string; changed: boolean } {
  const baseByIdentity = new Map<string, string>();
  for (const ingredient of baseIngredients) {
    const identity = rawFormIdentity(ingredient);
    if (identity && !baseByIdentity.has(identity)) baseByIdentity.set(identity, stripAnnotation(ingredient));
  }
  if (baseByIdentity.size === 0 || typeof analysis !== "string") return { text: analysis, changed: false };
  const baseWritten = new Set(baseIngredients.map(stripAnnotation));
  const prescribed = new Set(prescribedHerbs.map(rawFormIdentity).filter(Boolean));
  const end = analysis.indexOf("。");
  const first = end >= 0 ? analysis.slice(0, end) : analysis;
  const rest = end >= 0 ? analysis.slice(end) : "";
  const clauses = first.split(/([，,；;]|、(?=(?:并|再|另)?加))/u);
  // 别的小句里点名去掉的原方药味（「故去姜半夏」）：不点名的「并去本方中偏于峻补之品」只有在原方缺的药都已点名时才算没去别的。
  const namedRemoved = new Set<string>();
  for (let index = 0; index < clauses.length; index += 2) {
    const removalHead = clauses[index].match(/^\s*(?:故|并|且)?(?:去掉|去|删去|减去)(?:原方中?|本方中?)?(.*)$/u);
    if (!removalHead) continue;
    for (const mention of formulaAnalysisHerbMentions(removalHead[1])) namedRemoved.add(rawFormIdentity(mention.token));
  }
  const out: string[] = [];
  for (let index = 0; index < clauses.length; index += 2) {
    const clause = clauses[index];
    const separator = clauses[index + 1] || "";
    const addition = clause.match(/^(\s*(?:并|再|另)?(?:加用|加入|加))(.*)$/u);
    const removal = clause.match(/^(\s*(?:并|且)?(?:去掉|去|删去|减去)(?:原方中?)?)(.*)$/u);
    if (addition) {
      const body = addition[2];
      const list = leadingHerbList(body);
      if (list.names.length > 0) {
        const remaining = list.names.filter((name) => !baseByIdentity.has(rawFormIdentity(name.token)));
        if (remaining.length === 0) continue;
        if (remaining.length < list.names.length) {
          out.push(`${addition[1]}${remaining.map((name) => name.token).join("、")}${body.slice(list.tailStart)}`, separator);
          continue;
        }
      }
    } else if (removal) {
      const body = removal[2];
      // 去的其实都还在方中（2026-10-19 M 集 Claude 评审）：说法删掉，同一小句后半的加药（「而增木香理气」）留下。
      // 下一小句是「以生地黄易之」这种换药说法时，这一句是换药的前半，不动。
      const nextClause = clauses[index + 2] || "";
      const falseRemoval = /^\s*(?:以|改以|改用|换用|代以)[^，,；;]*(?:易|代|替)/u.test(nextClause)
        ? undefined
        : removalClaimContradictedByPrescription(body, /原方/u.test(removal[1]), baseByIdentity, prescribedHerbs, namedRemoved);
      if (falseRemoval !== undefined) {
        // 留下的加药半句再按加药说法核一遍（「去其峻消之性而加山楂」：山楂本在保和丸里）。
        if (falseRemoval) {
          clauses[index] = falseRemoval;
          index -= 2;
        }
        continue;
      }
      const list = leadingHerbList(body);
      if (list.names.length > 0) {
        let rewritten = body;
        let removedAll = true;
        for (const name of [...list.names].sort((left, right) => right.start - left.start)) {
          const identity = rawFormIdentity(name.token);
          const original = baseByIdentity.get(identity);
          // 原方根本没有这味药（「消渴方…去葛根」，《丹溪心法》消渴方无葛根，验收集 X-G-1104）：去掉这个药名。
          // 要名录里这个方名的每一个版本都没有（按写法包含或组成身份）、且不是煎服时的引药（清茶、苇根、姜枣），才算没有。
          const known = [...variantIngredients, ...baseIngredients];
          const inAnyVariant = known.some((raw) => raw.includes(name.token) || rawFormIdentity(raw) === identity);
          if (!original && variantIngredients.length > 0 && known.length >= 3 && !inAnyVariant && !DECOCTION_VEHICLES.test(name.token)) {
            const before = rewritten.slice(0, name.start);
            const after = rewritten.slice(name.end);
            rewritten = /[、和及与]$/u.test(before) ? `${before.slice(0, -1)}${after}` : /^[、和及与]/u.test(after) ? `${before}${after.slice(1)}` : `${before}${after}`;
            continue;
          }
          removedAll = false;
          // 只改炮制写法（煅石膏对原方石膏）；写法不同而是同一味（生地黄对原方「生地」）不改。
          if (!original || baseWritten.has(name.token) || prescribed.has(identity) || original === name.token ||
            !(name.token.endsWith(original) && name.token.length > original.length)) continue;
          rewritten = `${rewritten.slice(0, name.start)}${original}${rewritten.slice(name.end)}`;
        }
        if (removedAll) continue;
        out.push(`${removal[1]}${rewritten}`, separator);
        continue;
      }
    }
    out.push(clause, separator);
  }
  let joined = out.join("").replace(/[，,；;、]+$/u, "");
  joined = joined.replace(/([，,；;])[，,；;、]+/gu, "$1");
  const text = `${joined}${rest}`;
  return { text, changed: text !== analysis };
}

/** 生/熟/炙/炒等炮制写法（判「同一规格」用：去熟地黄而方中是生地黄，是换药不是没去）。 */
const PROCESSING_PREFIX = /^[生熟炙炒焦煅制]/u;
/** 换药、减量的说法：去A易B、去A改以B、去A而以B——不是删了没删的问题，不动。 */
const SWAP_OR_SUBSTITUTE = /[易改换代替]|而以/u;
/** 「去…」小句后半接着说加药（「而增木香理气」「并加芦根」）的位置：连接词＋加/增＋药名。 */
const ADDITION_TAIL = /(?:而|并且|并|且)?(?:加用|加入|增入|加|增)(?=[一-鿿])/gu;

/**
 * 方义开头一句说「去…」，而去的东西其实都还在方中（2026-10-19 M 集 Claude 评审）：
 *  · 点了药名：「去原方中偏于活血利水之益母草用量从轻以避出血之虞」（MTCMB-81），益母草仍列为使药；点到的每一味都在方中、
 *    且炮制写法不冲突时不实（换药、减量「易/改/代/而以」不算，不动）；
 *  · 没点药名，去的是原方的某种药性：「去原方之升散有余而增木香理气」（RobustSDT-single_0646），补中益气汤八味（升麻、柴胡在内）
 *    俱在。原方组成（至少三味）逐味都在方中时不实。交付面原有的同类判断只认「之峻/之燥…」几种写法、点名的只认 16 字以内，这两例都漏过。
 * 返回 undefined：不是不实的去药说法，照旧处理；返回字符串：替换这一小句（只剩加药那半句，或空串表示整小句去掉）。
 */
function removalClaimContradictedByPrescription(
  body: string,
  /** 说的是原方（「去原方…」「去其…」）：没点药名时只认这种，「去瘀生新」「去湿」是治法不是删药。 */
  refersToBase: boolean,
  baseByIdentity: ReadonlyMap<string, string>,
  prescribedHerbs: readonly string[],
  /** 同一句里别处已点名去掉的原方药味身份。 */
  namedRemoved: ReadonlySet<string> = new Set(),
): string | undefined {
  let tailStart = body.length;
  for (const match of body.matchAll(ADDITION_TAIL)) {
    const at = match.index ?? 0;
    if (at === 0) continue;
    const after = body.slice(at + match[0].length);
    if (formulaAnalysisHerbMentions(after)[0]?.start === 0) { tailStart = at; break; }
  }
  const object = body.slice(0, tailStart);
  const tail = body.slice(tailStart).replace(/^(?:而|并且|并|且)/u, "");
  if (!object.trim() || SWAP_OR_SUBSTITUTE.test(object)) return undefined;
  const present = new Map<string, string[]>();
  for (const name of prescribedHerbs) {
    const identity = rawFormIdentity(name);
    if (identity) present.set(identity, [...(present.get(identity) || []), stripAnnotation(name)]);
  }
  const named = formulaAnalysisHerbMentions(object).map((mention) => mention.token);
  if (named.length > 0) {
    const samePresent = named.every((name) => {
      const forms = present.get(rawFormIdentity(name)) || [];
      const prefix = (value: string) => value.match(PROCESSING_PREFIX)?.[0] || "";
      return forms.some((form) => form === name || prefix(form) === prefix(name));
    });
    return samePresent ? tail : undefined;
  }
  // 没点药名：说的是原方（「去原方…」「去其…」「去本方中…之品」）、且原方组成逐味都在方中，或原方缺的药都已在别处点名去掉
  //（2026-11-08 第三十七轮，甲方 11.05 病历11：「故去姜半夏，另以生姜易之，并去本方中偏于峻补之品」——除半夏外一味没去），才算不实；组成太少（不足三味）不判。
  const refers = refersToBase || /^(?:其|之|本方中?|方中)/u.test(object);
  const missing = [...baseByIdentity.keys()].filter((identity) => !present.has(identity));
  if (!refers || baseByIdentity.size < 3 || !missing.every((identity) => namedRemoved.has(identity))) return undefined;
  return tail;
}

/** 方义里的角色说法：「为君（药）」「共为臣药」「三药为臣」「佐助…」「佐以X」「以X为君」。 */
// 「共为臣佐」「为佐使」这种两种角色并说的不算（分不出哪味是哪种）。
const ROLE_ASSIGNMENT = /(?:共|同|均|并|皆|俱)?(?:为|作)(君|臣|佐|使)(?![君臣佐使])(?:药)?|(佐)助/u;
const ROLE_LEAD = /^(?:君|臣|佐|使)以/u;

/**
 * 方义给各味药定的角色（2026-10-19 甲方病历 2：药味表写「酸枣仁…佐」「茯苓…臣」，方义却写「茯神…制远志…酸枣仁…三药为臣」
 *「茯苓健脾渗湿，石菖蒲化湿开胃，佐助中焦运化」，独立评审判君臣佐使前后不一）。按句读出：
 *  · 一段（分号之间）里各小段开头作主语的药，遇到「为君/为臣/为佐/为使」「佐助」时归入这个角色；前面有「三药」「二味」时只取最后那几味；
 *  · 「佐以X、Y」「以X为君」里点名的药直接归入；
 *  · 「助君药」「助石膏」里的药是宾语，不算；同一味被说成两种角色时不判。
 * 返回药味表名 → 角色（药名按与药味表对齐同一口径对到唯一一味）。
 */
export function formulaAnalysisRoleAssignments(text: string, candidateHerbs: readonly string[]): Map<string, "君" | "臣" | "佐" | "使"> {
  const tableNames = [...new Set(candidateHerbs.map(stripAnnotation).filter(Boolean))];
  const tableNameOf = (token: string): string | undefined => {
    if (tableNames.includes(token)) return token;
    const contained = tableNames.filter((name) => token.includes(name));
    if (contained.length === 1) return contained[0];
    const key = textbookDistinctHerbKey(token);
    const matches = key ? tableNames.filter((name) => textbookDistinctHerbKey(name) === key) : [];
    return matches.length === 1 ? matches[0] : undefined;
  };
  const headOf = (piece: string): string | undefined => {
    const body = piece.trim().replace(SUBJECT_LEAD, "");
    const mention = formulaAnalysisHerbMentions(body).find((item) => item.start === 0);
    if (mention) return tableNameOf(mention.token);
    const direct = [...tableNames].sort((left, right) => right.length - left.length).find((name) => body.startsWith(name));
    return direct;
  };
  const assigned = new Map<string, "君" | "臣" | "佐" | "使">();
  const conflicted = new Set<string>();
  const assign = (name: string, role: "君" | "臣" | "佐" | "使") => {
    const previous = assigned.get(name);
    if (previous && previous !== role) conflicted.add(name);
    else assigned.set(name, role);
  };
  for (const segment of String(text || "").split(/[；;。！!]/u)) {
    let pending: string[] = [];
    for (const piece of segment.split(/[，,]/u)) {
      const lead = piece.trim().match(ROLE_LEAD);
      if (lead) {
        const role = lead[0][0] as "君" | "臣" | "佐" | "使";
        const list = leadingHerbList(piece.trim().slice(lead[0].length));
        for (const name of list.names) {
          const table = tableNameOf(name.token);
          if (table) assign(table, role);
        }
        pending = [];
        continue;
      }
      const wrapped = piece.match(/以([^，,]{2,30}?)为(君|臣|佐|使)/u);
      if (wrapped) {
        for (const name of leadingHerbList(wrapped[1]).names) {
          const table = tableNameOf(name.token);
          if (table) assign(table, wrapped[2] as "君" | "臣" | "佐" | "使");
        }
        pending = [];
        continue;
      }
      const heads = piece.split(/、/u).map(headOf).filter((name): name is string => Boolean(name));
      const marker = piece.match(ROLE_ASSIGNMENT);
      if (!marker) {
        for (const name of heads) if (!pending.includes(name)) pending.push(name);
        continue;
      }
      const role = (marker[1] || marker[2]) as "君" | "臣" | "佐" | "使";
      // 这一小段自己点了药（「甘草调和诸药为使」「熟地黄、白芍同为君药」）：角色只给这几味，前面没定角色的不算在内；
      // 这一小段只有角色说法（「共为臣」「三药为佐」）：给前面作主语的那几味，有数量词时取最后那几味。
      const count = piece.slice(0, marker.index ?? 0).match(/([二两三四五六七八九])(?:药|味|者)/u);
      const stated = count ? (count[1] === "两" ? 2 : CHINESE_NUMERAL.indexOf(count[1])) : 0;
      const targets = heads.length > 0
        ? heads
        : stated > 0 && stated <= pending.length ? pending.slice(pending.length - stated) : pending;
      for (const name of targets) assign(name, role);
      pending = [];
    }
  }
  for (const name of conflicted) assigned.delete(name);
  return assigned;
}

const GUIDE_PHRASE = /(?:载|引)(?:药|血|火|热)?([上下])行/gu;

/**
 * 引经方向写反（2026-10-19；TCM-SD-472698「桔梗为使，载药下行」）。只改这一处方向字：说这句话的药是同一句里离它最近的前一味本方药，
 * 该药在知识库/核对词典里只有一个引经方向（桔梗「载药上行」、牛膝「引血下行」）而方义写成了另一个时才改；库里没有引经说法的药不动。
 */
function withGuideDirectionMatchingHerb(text: string, ownIdentities: ReadonlySet<string>): { text: string; changed: boolean } {
  const mentions = formulaAnalysisHerbMentions(text);
  let changed = false;
  const chars = [...text];
  for (const match of text.matchAll(GUIDE_PHRASE)) {
    const at = match.index ?? 0;
    const sentenceStart = Math.max(text.lastIndexOf("。", at - 1), text.lastIndexOf("；", at - 1), text.lastIndexOf(";", at - 1)) + 1;
    const subject = [...mentions].reverse().find((mention) => mention.end <= at && mention.start >= sentenceStart);
    if (!subject) continue;
    const identity = identityOf(subject.token);
    if (!ownIdentities.has(identity)) continue;
    const knowledge = herbFunctionKnowledgeForDisplay(identity);
    const known = new Set([...knowledge.matchAll(GUIDE_PHRASE)].map((item) => item[1]));
    if (/引火归[元原]/u.test(knowledge)) known.add("下");
    if (known.size !== 1 || known.has(match[1])) continue;
    const directionIndex = at + match[0].lastIndexOf(match[1]);
    // text 与 chars 的下标一致：方义里没有代理对字符（药名、标点都在基本平面）。
    chars[directionIndex] = [...known][0];
    changed = true;
  }
  return { text: changed ? chars.join("") : text, changed };
}

/**
 * 服务端从方中删掉药味之后（m04-modification-safety 的方向剔除：痰热证里的薤白、半夏、天南星），方义还在讲这些药
 *（2026-10-19；X-G-1785、X-G-2919）。用同一个审方函数按剩下的药味再审一遍，讲删掉的药的分句随之删去。
 * 审完不可用（剩下的本方药讲得太少）时仍交回清理后的文字——不再提方中没有的药，比原文更接近事实；为空时原样返回。
 */
export function formulaAnalysisAfterHerbRemoval(
  analysis: string,
  retainedHerbs: readonly string[],
  opts: { nodeLabels?: Readonly<Record<string, string>> } = {},
): string {
  if (typeof analysis !== "string" || !analysis.trim()) return analysis;
  const review = reviewAuthoredFormulaAnalysis(analysis, retainedHerbs, opts);
  return review.text || analysis;
}

/** 小模型报来的一条「方义把某药不具备的功效安在它身上」（m04-formula-analysis-claim-check.server.ts 第一道）。 */
export type FormulaAnalysisHerbClaim = { herb: string; clause: string; claim: string };
export type FormulaAnalysisHerbClaimRemoval = {
  herb: string;
  claim: string;
  /** piece：删掉这味药谓语里含错说法的那一小段；segment：这味药的整段说明；herb_name：多药并列时只去掉这味药的名字。 */
  action: "piece" | "segment" | "herb_name";
  removed: string;
};
export type FormulaAnalysisHerbClaimReview = {
  text: string;
  removals: FormulaAnalysisHerbClaimRemoval[];
  rejected: Array<{ herb: string; claim: string; reason: string }>;
};

type ClaimConceptGroup = { id: string; claim: RegExp; support: RegExp };
const HERB_CLAIM_CONCEPTS = herbClaimConceptsJson as unknown as { groups: Array<{ id: string; claim: string; support: string }>; combinedEffectMarkers?: string[]; summaryEffectGroups?: string[] };
const CLAIM_CONCEPT_GROUPS: readonly ClaimConceptGroup[] = (HERB_CLAIM_CONCEPTS.groups || [])
  .map((group) => ({ id: group.id, claim: new RegExp(group.claim, "u"), support: new RegExp(group.support, "u") }));
const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** 几味药合起来的作用的写法（tcm-herb-claim-concepts.source.json 的 combinedEffectMarkers）。 */
export function combinedEffectMarkerPattern(): RegExp {
  return new RegExp((HERB_CLAIM_CONCEPTS.combinedEffectMarkers || []).map(escapeRegExp).join("|") || "(?!)", "u");
}
const COMBINED_EFFECT = combinedEffectMarkerPattern();

/** 说法落在哪些功效概念组、其中哪些是参考功效不支持的（tcm-herb-claim-concepts.source.json）。 */
export function unsupportedHerbClaimConcepts(claim: string, reference: string): string[] {
  return CLAIM_CONCEPT_GROUPS
    .filter((group) => group.claim.test(claim) && !group.support.test(reference))
    .map((group) => group.id);
}

type AnalysisSegment = { start: number; end: number; subjectEnd: number; subjects: Span[] };

/**
 * 一句话（到「；」「。」为止）按「药名＋它的说明」切段：药名前面是句首、逗号或顿号才另起一段（「黄柏泻下焦相火、青蒿清透伏热」是两段）；
 * 紧挨着用顿号、「和」「与」「及」连着的几味药是同一段的主语（「瓜蒌、薤白为君」）；说明里顺带提到的药（「助熟地生血」）不另起段。
 */
function analysisSegments(text: string, sentenceStart: number, sentenceEnd: number): AnalysisSegment[] {
  const mentions = formulaAnalysisHerbMentions(text).filter((mention) => mention.start >= sentenceStart && mention.end <= sentenceEnd);
  const segments: AnalysisSegment[] = [];
  let current: AnalysisSegment | undefined;
  for (const mention of mentions) {
    if (current && current.subjectEnd === current.subjects[current.subjects.length - 1].end &&
      /^[、和与及]?$/u.test(text.slice(current.subjectEnd, mention.start))) {
      current.subjects.push(mention);
      current.subjectEnd = mention.end;
      continue;
    }
    const before = text.slice(sentenceStart, mention.start);
    const opensSegment = mention.start === sentenceStart || /[，,、]\s*$/u.test(before) || /^(?:本方以|方中|以)?$/u.test(before.trim());
    // 说明里顺带提到的药（前面不是句首或标点）不另起段，也不算主语。
    if (!current || opensSegment) {
      if (current) current.end = mention.start;
      current = { start: mention.start, end: sentenceEnd, subjectEnd: mention.end, subjects: [mention] };
      segments.push(current);
    }
  }
  return segments;
}

/** 一段说明（主语之后）按顿号、逗号与「并/兼/且」切成小段，返回含 index 的那一小段在全文里的起止（含它前面的分隔符）。 */
function predicatePieceAround(text: string, from: number, to: number, index: number): { start: number; end: number; others: string[] } {
  const bounds: number[] = [from];
  for (let position = from + 1; position < to; position += 1) {
    const char = text[position];
    if (/[，,、]/u.test(char)) {
      bounds.push(position);
      continue;
    }
    // 「并/兼/且」分开两个谓语（「清热并生津」）；前面只是一对对举的名词时（「阴阳并补」「气血兼顾」）它是副词，不分（CONTRAST_PAIR）。
    if (/[并兼且]/u.test(char) && !/[，,、]/u.test(text[position - 1]) &&
      !CONTRAST_PAIR.test(text.slice(bounds[bounds.length - 1], position).replace(/^[，,、]/u, "").trim())) bounds.push(position);
  }
  bounds.push(to);
  let pieceIndex = 0;
  for (let position = 0; position < bounds.length - 1; position += 1) {
    if (index >= bounds[position] && index < bounds[position + 1]) pieceIndex = position;
  }
  const pieces = bounds.slice(0, -1).map((start, position) => text.slice(start, bounds[position + 1]));
  return {
    start: bounds[pieceIndex],
    end: bounds[pieceIndex + 1],
    others: pieces.filter((_, position) => position !== pieceIndex),
  };
}

function recountSubjectNumerals(segmentText: string, remaining: number): string {
  // 「五味子」里的「五味」不是数量词（2026-10-19 回放：「五味子、煅牡蛎收敛固涩」被数成「二味子」）。
  return segmentText.replace(/([二两三四五六七八九])(药|味|者)(?!子)/gu, (_match, _numeral: string, unit: string) =>
    remaining >= 2 ? `${CHINESE_NUMERAL[remaining] || ""}${unit}` : "");
}

/**
 * 第二道（确定性，唯一能删字的一道）：小模型报来的「某药被说成有某功效」，逐条核对后才删（2026-10-19，甲方标准病历 10
 * 「青蒿…并生津除烦」「黄柏…泄肝火」、病历 6「鹿胶珠、龟胶珠…滋阴养血兼退虚热」）。
 *   1 报来的片段逐字在方义里，错说法逐字在片段里；
 *   2 这味药在本方里；
 *   3 错说法落在功效概念组里，且至少有一组这味药的参考功效（referenceFor 给出）不支持；
 *   4 错说法确实是在说这味药：它在这味药那一段的说明里（主语是这味药，或这味药与别的药并列）。
 * 改法从小到大：这味药说明里还有别的内容时只删含错说法的那一小段（「青蒿后下清透虚热并生津除烦」→「青蒿后下清透虚热」）；
 * 几味药并列作主语、同列的药有这个功效时只去掉这味药的名字（「鹿胶珠、龟胶珠…滋阴」→「龟胶珠…滋阴」）；
 * 说明只剩这一句时删这味药的整段。改完方义若短于 24 字或不再讲本方，一处都不改。
 */
export function removeVerifiedHerbClaims(
  analysis: string,
  candidateHerbs: readonly string[],
  claims: readonly FormulaAnalysisHerbClaim[],
  referenceFor: (herb: string) => string,
): FormulaAnalysisHerbClaimReview {
  const original = typeof analysis === "string" ? analysis : "";
  const removals: FormulaAnalysisHerbClaimRemoval[] = [];
  const rejected: FormulaAnalysisHerbClaimReview["rejected"] = [];
  const ownIdentities = new Set(candidateHerbs.map(identityOf).filter(Boolean));
  // 参考功效按写法与本方同一身份的药名一起取：组成身份把熟地黄与地黄并成一味，只按身份名取会把熟地黄的「益精填髓」丢掉。
  const namesByIdentity = new Map<string, string[]>();
  for (const name of candidateHerbs) {
    const identity = identityOf(name);
    if (identity) namesByIdentity.set(identity, [...(namesByIdentity.get(identity) || []), stripAnnotation(name)]);
  }
  const referenceOf = (token: string) => [...new Set([stripAnnotation(token), ...(namesByIdentity.get(identityOf(token)) || [])])]
    .map(referenceFor).filter(Boolean).join("；");
  let text = original;
  for (const item of claims) {
    const herb = typeof item?.herb === "string" ? item.herb.trim() : "";
    const clause = typeof item?.clause === "string" ? item.clause.trim() : "";
    const claim = typeof item?.claim === "string" ? item.claim.trim() : "";
    const reject = (reason: string) => { rejected.push({ herb, claim, reason }); };
    if (!herb || !clause || !claim || claim.length > 16) { reject("malformed"); continue; }
    const clauseAt = text.indexOf(clause);
    if (clauseAt < 0 || !clause.includes(claim)) { reject("not_verbatim"); continue; }
    const identity = identityOf(herb);
    if (!ownIdentities.has(identity)) { reject("herb_not_in_candidate"); continue; }
    // 片段里得真的点到这味药（识别得出的药名，身份相同）：模型拿片段里别的写法（「龟胶」）去对本方的药，不算。
    // 片段本身没点名、但同一段（上一个分号或句号之后）在片段前面用角色说法点了这味药（「鹿角胶、龟甲胶为佐，血肉有情之品滋阴填精，
    // 兼退虚热」，模型报的片段是后半句）：按这一段来看，下面的归属判断照常决定说法是不是这味药的。2026-10-19 甲方病历 6。
    // 只认前面是「为君/为臣/为佐/为使」的名单：「鹿胶珠、龟胶珠为血肉有情之品，龟胶偏滋阴退虚热」里片段自有主语（龟胶），不借前面的。
    if (!formulaAnalysisHerbMentions(clause).some((mention) => identityOf(mention.token) === identity)) {
      const segmentStart = Math.max(text.lastIndexOf("。", clauseAt - 1), text.lastIndexOf("；", clauseAt - 1), text.lastIndexOf(";", clauseAt - 1)) + 1;
      const lead = text.slice(segmentStart, clauseAt);
      if (!ROLE_ASSIGNMENT.test(lead) || !formulaAnalysisHerbMentions(lead).some((mention) => identityOf(mention.token) === identity)) {
        reject("herb_not_named_in_clause");
        continue;
      }
    }
    const unsupported = unsupportedHerbClaimConcepts(claim, referenceOf(herb));
    if (unsupported.length === 0) {
      reject(CLAIM_CONCEPT_GROUPS.some((group) => group.claim.test(claim)) ? "reference_supports_claim" : "claim_outside_concept_groups");
      continue;
    }
    const claimAt = clauseAt + clause.indexOf(claim);
    const sentenceStart = Math.max(text.lastIndexOf("。", claimAt - 1), text.lastIndexOf("；", claimAt - 1), text.lastIndexOf(";", claimAt - 1)) + 1;
    const stops = ["。", "；", ";"].map((stop) => text.indexOf(stop, claimAt)).filter((index) => index >= 0);
    const sentenceEnd = stops.length > 0 ? Math.min(...stops) : text.length;
    const segment = analysisSegments(text, sentenceStart, sentenceEnd)
      .find((candidate) => claimAt >= candidate.subjectEnd && claimAt < candidate.end);
    if (!segment || !segment.subjects.some((subject) => identityOf(subject.token) === identity)) {
      reject("claim_not_attributed_to_herb");
      continue;
    }
    const others = segment.subjects.filter((subject) => identityOf(subject.token) !== identity);
    const predicate = text.slice(segment.subjectEnd, segment.end);
    // 「一…、一…」分说两味药各自的作用（「桑白皮、黄芩为君，一泻肺中伏火、一清肝经郁热」）：说法归哪味药读不准，不动。
    if (others.length > 0 && /一[^，,。；;]{1,14}[、，,]\s*一/u.test(predicate)) { reject("distributive_clause"); continue; }
    const piece = predicatePieceAround(text, segment.subjectEnd, segment.end, claimAt);
    const pieceText = text.slice(piece.start, piece.end);
    // 几味药合起来的作用（「与白及、仙鹤草共奏化瘀止血之功」）不是单味药的功效，不动。
    if (COMBINED_EFFECT.test(pieceText)) { reject("combined_effect"); continue; }
    // 几味药并列作主语：这一段说明里讲到的功效，这味药一样都没有、而同列的药有（「鹿胶珠、龟胶珠…滋阴养血兼退虚热」里的「滋阴」），
    // 才只去掉这味药的名字。这味药也有其中某一项时（「熟地黄、山萸肉补肾填精、收涩固摄」），是分说，不动名字。
    const predicateGroups = CLAIM_CONCEPT_GROUPS.filter((group) => group.claim.test(predicate));
    const herbReference = referenceOf(herb);
    const herbSupportsSomething = predicateGroups.some((group) => group.support.test(herbReference));
    const predicateUnsupported = predicateGroups.filter((group) => !group.support.test(herbReference)).map((group) => group.id);
    const othersSupport = others.some((subject) => [...new Set([...unsupported, ...predicateUnsupported])]
      .some((id) => CLAIM_CONCEPT_GROUPS.find((group) => group.id === id)?.support.test(referenceOf(subject.token))));
    // 报来的这一项同列的药有（「熟地黄、山萸肉补肾填精、收涩固摄」里山萸肉收涩）：这一小段对别的药是真的，不删这一小段。
    const othersSupportClaim = others.some((subject) => unsupported
      .some((id) => CLAIM_CONCEPT_GROUPS.find((group) => group.id === id)?.support.test(referenceOf(subject.token))));
    // 并列的是君臣佐使名单（「枇杷叶、桑白皮为君，清肺降气、疏风止痒」）：去掉名字就改了这味药在方中的地位，不动名字。
    const roleList = /为[君臣佐使]/u.test(predicate);
    if (others.length > 0 && othersSupport && (herbSupportsSomething || roleList)) {
      if (othersSupportClaim) { reject(roleList ? "role_list" : "partially_supported_group"); continue; }
    } else if (others.length > 0 && othersSupport) {
      // 并列的药里别的药有这个功效：只去掉这味药的名字（连同它旁边的一个顿号/连词），段里的「二药」「三味」按剩下的药数改写。
      const flagged = segment.subjects.find((subject) => identityOf(subject.token) === identity)!;
      let start = flagged.start;
      let end = flagged.end;
      if (/[、和与及]/u.test(text[end] || "") && end < segment.subjectEnd) end += 1;
      else if (/[、和与及]/u.test(text[start - 1] || "")) start -= 1;
      const segmentText = `${text.slice(segment.start, start)}${text.slice(end, segment.end)}`;
      text = `${text.slice(0, segment.start)}${recountSubjectNumerals(segmentText, others.length)}${text.slice(segment.end)}`;
      removals.push({ herb, claim, action: "herb_name", removed: flagged.token });
      continue;
    }
    // 错说法在这一小段的末尾、前面还有别的功效时只删它（连同紧挨着的「兼/并/及/而」）：「龟胶偏滋阴退虚热」→「龟胶偏滋阴」。
    // 末尾是君臣佐使（「、泄热和胃为君」）时角色留下，只删前面的说法。
    const roleTail = pieceText.match(/(?:共|同)?为[君臣佐使]药?[，,、]?$/u)?.[0] || "";
    const tail = pieceText.slice(0, pieceText.length - roleTail.length).replace(/[，,、]+$/u, "");
    // 错说法夹在两个功效中间（「清热化湿解毒」）：只删这几个字。前面是「并/兼/而」等连接词时不在此列，按下面整小段处理。
    const claimInPiece = tail.indexOf(claim);
    if (claimInPiece > 0 && claimInPiece + claim.length < tail.length &&
      /[一-鿿]/u.test(tail[claimInPiece - 1]) && !/[兼并及而且又以与和]/u.test(tail[claimInPiece - 1]) &&
      /[一-鿿]/u.test(tail[claimInPiece + claim.length])) {
      const cutStart = piece.start + claimInPiece;
      removals.push({ herb, claim, action: "piece", removed: claim });
      text = `${text.slice(0, cutStart)}${text.slice(cutStart + claim.length)}`;
      continue;
    }
    if (roleTail && piece.start > segment.subjectEnd && tail.includes(claim)) {
      // 删掉说法（连同它前面的顿号）、保留「为君」：「青皮疏肝破气、泄热和胃为君」→「青皮疏肝破气为君」。
      const cutEnd = piece.start + tail.length;
      removals.push({ herb, claim, action: "piece", removed: text.slice(piece.start, cutEnd) });
      text = `${text.slice(0, piece.start)}${text.slice(cutEnd)}`;
      continue;
    }
    if (tail.endsWith(claim)) {
      const head = tail.slice(0, -claim.length).replace(/[兼并及而且又以]$/u, "");
      const headCore = head.replace(/^[，,、并兼且]/u, "");
      // 前面只剩一对对举名词（「阴阳」）时，删掉说法后留下的是没有谓语的半句：不走这一支，整小段由下面按「别的内容」处理。
      if (/[一-鿿]{2,}/u.test(headCore) && !CONTRAST_PAIR.test(headCore.trim())) {
        const cutStart = piece.start + head.length;
        const cutEnd = piece.start + tail.length;
        removals.push({ herb, claim, action: "piece", removed: text.slice(cutStart, cutEnd) });
        text = `${text.slice(0, cutStart)}${text.slice(cutEnd)}`;
        continue;
      }
    }
    const otherContent = piece.others.some((value) => /[一-鿿]{2,}/u.test(value.replace(/^[，,、并兼且]/u, "")));
    if (otherContent) {
      const start = piece.start;
      let end = piece.end;
      // 这一小段在说明的最前面（主语之后直接就是它）：连同它后面的分隔符一起删，免得留下「黄柏、…」。
      if (start === segment.subjectEnd && /[，,、]/u.test(text[end] || "")) end += 1;
      removals.push({ herb, claim, action: "piece", removed: text.slice(start, end) });
      text = `${text.slice(0, start)}${text.slice(end)}`;
      continue;
    }
    let start = segment.start;
    const end = segment.end;
    // 这一段自带结尾的分隔符（段一直延到下一味药之前）时，不再连前面的分隔符一起删：两边都删，前后两段就粘在一起了
    //（「以羌活、茯苓皮为君，羌活…，茯苓皮淡渗利水」删去讲羌活的一段后成了「为君茯苓皮淡渗利水」，2026-10-19 M 集 TCM-SD-463912）。
    if (/[，,、]/u.test(text[start - 1] || "") && !/[，,、；;]\s*$/u.test(text.slice(start, end))) start -= 1;
    removals.push({ herb, claim, action: "segment", removed: text.slice(start, end) });
    text = `${text.slice(0, start)}${text.slice(end)}`;
  }
  if (removals.length === 0) return { text: original, removals, rejected };
  // 删掉角色后面的第一项说法时，剩下的说法与「为臣」之间留的是顿号（「黄柏、青蒿为臣、透热」，2026-10-19 甲方标准病历 10 第三轮复测）：改回逗号。
  // 删掉连词后面那半句时，前半句末尾的「而」也去掉（「助阴液化生而，龟胶偏润」，甲方标准病历 6 最终复测）。
  const tidied = tidyPunctuation(text.replace(/^[，,、]/u, "")).replace(/(为[君臣佐使]药?)、(?=[一-鿿])/gu, "$1，")
    .replace(/(?<=[一-鿿])而(?=[，,；;。])/gu, "");
  const before = reviewAuthoredFormulaAnalysis(original, candidateHerbs);
  const after = reviewAuthoredFormulaAnalysis(tidied, candidateHerbs);
  if (tidied.length < 24 || (before.usable && !after.usable)) {
    return { text: original, removals: [], rejected: [...rejected, ...removals.map((removal) => ({ herb: removal.herb, claim: removal.claim, reason: "would_empty_analysis" }))] };
  }
  return { text: tidied, removals, rejected };
}

/**
 * 不靠小模型也能确定的一类错说法（2026-10-19 M 集 Claude 评审 G 模块）：方义给某味药安上的方向与它的参考功效**正相反**——
 *  · 收涩（固摄、缩尿、止遗…）安在只有通利、没有任何收涩说法的药上：牛膝「兼固摄小便」（RobustSDT-single_0141，牛膝利尿通淋、逐瘀通经）；
 *  · 清热安在只有温散、没有任何清热寒凉说法的药上：吴茱萸「散寒降逆兼清郁热」（RobustSDT-single_0542）；
 *  · 引药下行安在升举的药上（升麻「引药下行」，TCM-SD-447767），引药上行安在只有下行的药上。
 * 只报「正相反」，不报「参考里没写」：知识库与教材的功效栏不全，按没写去判，读过的样本里多数是对的说法（见 m04-formula-analysis-claim-check
 * 头注释：纯规则逐句比对 714 段方义标出 441 处，真错 0–1 处）。报出的条目与小模型报来的同样走 removeVerifiedHerbClaims 逐条核对后才删。
 */
const CONTRADICTION_RULES: ReadonlyArray<{ claim: RegExp; opposite: RegExp; support: RegExp }> = [
  // 续断「止崩漏」、杜仲「安胎」是固冲一类，算收涩（X 集 G-2360「川续断补益肝肾、固摄冲任」）。
  { claim: /固摄|固涩|收涩|涩精|固精|缩尿|止遗/gu, opposite: /利尿|通淋|利水|渗湿|逐瘀|通经|泻下|通便/u, support: /固|涩|敛|缩尿|止遗|止带|止汗|崩漏|安胎/u },
  // 支持判据不用单字「寒」：「散寒」里也有寒字。
  { claim: /清(?:其|解|泄|透|化)?(?:郁|湿|虚|里|肝|胃|肺|心)?热|泻火|泄热|泻热/gu, opposite: /散寒|温中|温阳|助阳|回阳|温经|温肾|温脾|补火/u, support: /清(?!阳)|苦寒|甘寒|咸寒|性寒|大寒|微寒|寒凉|凉血|泻火|泄热|泻热|降火|解毒/u },
  // 支持判据不用单字「降」「下」：济川煎方解「升麻以升清阳，清阳升则浊阴自降」说的不是升麻下行。
  { claim: /(?:载|引|导)(?:药|血|火|热)?下行/gu, opposite: /升举|升阳|升提|上行|上浮/u, support: /下行|下达|沉降|降逆|降气|降火|降泄|引血下|引火下/u },
  { claim: /(?:载|引)(?:药|血|火|热)?上行/gu, opposite: /下行|降逆|降气|沉降/u, support: /上行|上浮|升提|升举|升阳|舟楫/u },
];
/** 只看这味药自己那一句：角色说法（「共为佐」）与「既…又…」之后讲的是几味药合起来的作用（RobustSDT-single_0090「人参益气生津，共为佐，既助清热润燥」）。 */
const GROUP_STATEMENT = /(?:共|同|均|并|皆|俱)?(?:为|作)[君臣佐使]|既|共奏|合用|相配|相伍/u;
/** 说用意、说配伍关系的（「以助泄浊固摄」「制约…」「使…」）不是说这味药的功效（RobustSDT-single_0535「茯苓猪苓渗利下焦以助泄浊固摄」）。 */
const PURPOSE_OR_RELATION = /以|助|使|防|制|令|俾/u;

export function contradictedHerbClaims(
  analysis: string,
  candidateHerbs: readonly string[],
  referenceFor: (herb: string) => string,
  /**
   * 几味药并列作主语时，同列别的药的参考功效（越全越好，含方解）：同列有一味说得通（「栀子、黄连、连翘、桔梗为佐，…兼导热下行」，
   * 栀子导热下行是方解常说的），这一说法就可能是说那几味的，不报（BEST4SDT-44）。缺省同 referenceFor。
   */
  groupReferenceFor: (herb: string) => string = referenceFor,
): FormulaAnalysisHerbClaim[] {
  if (typeof analysis !== "string" || !analysis) return [];
  const own = new Set(candidateHerbs.map(identityOf).filter(Boolean));
  const claims: FormulaAnalysisHerbClaim[] = [];
  let sentenceStart = 0;
  for (const sentence of analysis.split(/(?<=[。；;])/u)) {
    const sentenceEnd = sentenceStart + sentence.length;
    for (const segment of analysisSegments(analysis, sentenceStart, sentenceEnd)) {
      const whole = analysis.slice(segment.subjectEnd, segment.end);
      // 主语后面紧跟的角色（「荆芥、升麻为使，疏风升清、引药下行」）之后才是这几味药自己的作用。
      const lead = whole.match(/^\s*(?:共|同|均|并|皆|俱)?(?:为|作)[君臣佐使]药?[，,、]?/u)?.[0] || "";
      const body = whole.slice(lead.length);
      const groupAt = body.search(GROUP_STATEMENT);
      const predicate = groupAt >= 0 ? body.slice(0, groupAt) : body;
      const offset = segment.subjectEnd + lead.length;
      for (const subject of segment.subjects) {
        if (!own.has(identityOf(subject.token))) continue;
        const reference = referenceFor(subject.token);
        if (!reference) continue;
        const others = segment.subjects.filter((other) => other !== subject);
        for (const rule of CONTRADICTION_RULES) {
          if (!rule.opposite.test(reference) || rule.support.test(reference)) continue;
          if (others.some((other) => {
            const otherReference = groupReferenceFor(other.token);
            return rule.support.test(otherReference) || new RegExp(rule.claim.source, "u").test(otherReference);
          })) continue;
          for (const match of predicate.matchAll(rule.claim)) {
            const at = match.index ?? 0;
            const pieceStart = Math.max(...["，", ",", "、", "；"].map((mark) => predicate.lastIndexOf(mark, at - 1))) + 1;
            if (PURPOSE_OR_RELATION.test(predicate.slice(pieceStart, at))) continue;
            const claimEnd = offset + at + match[0].length;
            claims.push({ herb: subject.token, clause: analysis.slice(subject.start, claimEnd), claim: match[0] });
          }
        }
      }
    }
    sentenceStart = sentenceEnd;
  }
  return claims;
}

function hasRepeatedNarrative(text: string): boolean {
  const window = 12;
  const counts = new Map<string, number>();
  for (let index = 0; index + window <= text.length; index += 1) {
    const piece = text.slice(index, index + window);
    if (/[，,；;。\s]/.test(piece)) continue;
    const next = (counts.get(piece) || 0) + 1;
    if (next >= 3) return true;
    counts.set(piece, next);
  }
  return false;
}

/**
 * 方义里一处不在本方药味表的药名是否不算「讲了方外药」（reviewAuthoredFormulaAnalysis 原样抽出，行为不变）：
 * 去、易、不用等说明去掉它的写法（管到顿号连着的整串药名），以及不可靠的药名字面、不在药名位置的。
 */
export function foreignMentionExempt(text: string, mentions: readonly Span[], mention: Span): boolean {
  let listStart = mention.start;
  for (;;) {
    const separator = text[listStart - 1];
    if (!separator || !/[、和及与]/u.test(separator)) break;
    const previous = mentions.find((item) => item.end === listStart - 1);
    if (!previous) break;
    listStart = previous.start;
  }
  const before = text.slice(Math.max(0, listStart - 6), listStart);
  const after = text.slice(mention.end, mention.end + 6);
  if (EXEMPT_PREFIX.test(before) || EXEMPT_SUFFIX.test(after)) return true;
  return !herbWordReliableInFreeText(mention.token) || !mentionInHerbPosition(text, mention.start);
}

/**
 * 删药与改方义成对（重做阶段三，CDSS_PIPELINE=v2）：服务端按安全红线或甲方约定从方中删掉几味（顺带的安神药、同源重复、
 * 与本例人群冲突的药…）之后，方义里讲这几味的分句按 withoutForeignHerbClauses 的同一规则去掉，模型写的其余文字一字不动
 *（不做 reviewAuthoredFormulaAnalysis 那套去 Markdown、药名对齐、自述清理等整段审阅）。方义没点到被删的药、或删完为空时原样返回。
 * v2 第一轮盲评「方义写了被保留规则删掉的药（顺带安神的酸枣仁、首乌藤）」3→29，根因是删药与改方义分在两步、后一步在 v2 关了。
 */
export function formulaAnalysisWithoutRemovedHerbs(analysis: string, removedHerbs: readonly string[], retainedHerbs: readonly string[]): string {
  if (typeof analysis !== "string" || !analysis.trim() || removedHerbs.length === 0) return analysis;
  const removedIdentities = new Set(removedHerbs.map(identityOf).filter(Boolean));
  const removedRaw = new Set(removedHerbs.map(stripAnnotation).filter(Boolean));
  const ownIdentities = new Set(retainedHerbs.map(identityOf).filter(Boolean));
  const ownRaw = new Set(retainedHerbs.map(stripAnnotation).filter(Boolean));
  const mentions = formulaAnalysisHerbMentions(analysis);
  const foreign = mentions.filter((mention) => {
    if (ownRaw.has(mention.token) || ownIdentities.has(identityOf(mention.token))) return false;
    if (!removedRaw.has(mention.token) && !removedIdentities.has(identityOf(mention.token))) return false;
    return !foreignMentionExempt(analysis, mentions, mention);
  });
  if (foreign.length === 0) return analysis;
  const next = tidyPunctuation(withoutForeignHerbClauses(analysis, mentions, foreign, ownIdentities, ownRaw));
  return next.trim() ? next : analysis;
}

/**
 * 外来药分句删除（reviewAuthoredFormulaAnalysis 原样抽出，行为逐字节不变）：foreign 里的药所在分句按原规则删去或只去药名，
 * 紧跟的无主语后半句一并删去，「二药/共为」按剩下的本方药重数。重做阶段三的「删药与改方义成对」也用它，只是 foreign 只含服务端删掉的药。
 */
function withoutForeignHerbClauses(source: string, mentions: readonly Span[], foreign: readonly Span[], ownIdentities: ReadonlySet<string>, ownRaw: ReadonlySet<string>): string {
  let text = source;
  // 从后往前改，下标不漂移；同一分句多味外来药一并处理。
  const clauses = [...new Map(foreign.map((item) => {
    const bounds = clauseBounds(text, item.start);
    return [`${bounds.start}:${bounds.end}`, bounds] as const;
  })).values()].sort((left, right) => right.start - left.start);
  for (const bounds of clauses) {
    const inside = (span: Span) => span.start >= bounds.start && span.end <= bounds.end;
    const ownCount = new Set(mentions.filter(inside).map((span) => identityOf(span.token)).filter((identity) => ownIdentities.has(identity))).size;
    const kept = withoutForeignHerbNames(
      text.slice(bounds.start, bounds.end),
      foreign.filter(inside).map((span) => ({ ...span, start: span.start - bounds.start, end: span.end - bounds.start })),
      ownCount,
    );
    // 「黄柏、苍术苦寒清下焦湿热，二药合为君」：「二药」在下一个分句里，同样按剩下的本方药味数改写（2026-10-17 留出例 S145，
    // 苍术剔出本方后剩「黄柏苦寒清下焦湿热，二药合为君」）。剩一味时去掉数量词，留「为君」。
    // 整个分句删掉、且它以逗号结尾时，紧跟着的、不点任何药名的分句是它的后半句（「首乌藤养心安神，改善血不养心之睡眠差、心悸；」），
    // 一并删到分号或句号为止；否则留下没有主语的「改善血不养心之睡眠差、心悸」（2026-10-18 甲方标准病历 3，三次生成里两次）。
    // 「全方…」「共奏…」这类总括句不在此列。
    let rest = text.slice(bounds.end);
    // 删掉的分句是一句话的开头（前面是句号或文首）时，这句话的句号不再留：前一句已经收尾，留下就是「。。」
    //（2026-10-19 M/H 集：「为基础加减。。」「调和诸药。。」，删掉的是只讲外来药朱砂、或只讲已剔出本方之药的那一整句）。
    const opensSentence = /^\s*$/u.test(text.slice(0, bounds.start)) || /。\s*$/u.test(text.slice(0, bounds.start));
    if (kept === "" && /[，,]$/.test(text.slice(bounds.start, bounds.end))) {
      for (;;) {
        const next = rest.match(/^[^，,；;。！？!?：:]*[，,；;。]?/)?.[0] || "";
        // 后半句点了别的药、但那味药不是它的主语（「助当归安其心神」「又制黄连苦寒伤胃」「其中与炙黄芪相使」）：仍是被删那味药的说明，
        // 一并删去（2026-10-19 M 集 BEST4SDT-279、RobustSDT-single_0641，H 集 12291：删掉安神药、干姜之后留下没有主语的半句）。
        // 后面是定角色的那一句（「共为君药」）：说的是前面几味药合起来的角色，留下（下面按剩下的味数改「共为」）。
        // 后半句给本方的药定角色（「以三七、蒲黄为君」）：那是本方药自己的一句，不是被删外来药的后半句，留下。
        // 只点了本方药作宾语的（「助当归安其心神」）仍是被删那味药的说明，照删。
        const nextOwn = /为[君臣佐使]/u.test(next) &&
          formulaAnalysisHerbMentions(next).some((mention) => ownRaw.has(mention.token) || ownIdentities.has(identityOf(mention.token)));
        if (!next || nextOwn || (formulaAnalysisHerbMentions(next).length > 0 && !SUBJECTLESS_CONTINUATION.test(next)) ||
          /^\s*(?:全方|本方|诸药|共奏|合用|全)/.test(next) || /^\s*(?:共|同|合|均|并|皆|俱)?为[君臣佐使]/u.test(next)) break;
        rest = /。$/.test(next) && !opensSentence ? `。${rest.slice(next.length)}` : rest.slice(next.length);
        if (/[；;。]$/.test(next)) break;
      }
    }
    if (kept === "" && opensSentence) rest = rest.replace(/^\s*。/u, "");
    // 「共为君药」「均为臣」只剩一味作主语时去掉「共/均」（2026-10-19 留出例 S145「黄柏苦寒清热燥湿，共为君药」；「同为君」「并为」常是
    // 「也是君药」，不动）。数的是这一段
    //（上一个分号或句号之后）到删改处为止的本方药；这一句前面还有没定角色的段（「金银花甘寒；连翘…、苍术…，共为君」）时不改。
    const sentenceStart = text.lastIndexOf("。", bounds.start - 1) + 1;
    const segmentStart = Math.max(sentenceStart, text.lastIndexOf("；", bounds.start - 1) + 1, text.lastIndexOf(";", bounds.start - 1) + 1);
    const earlierSegments = text.slice(sentenceStart, segmentStart);
    const segmentOwn = new Set(formulaAnalysisHerbMentions(`${text.slice(segmentStart, bounds.start)}${kept}`)
      .map((mention) => identityOf(mention.token)).filter((identity) => ownIdentities.has(identity))).size;
    const singleSubject = segmentOwn === 1 && (!earlierSegments.trim() || ROLE_ASSIGNMENT.test(earlierSegments));
    const following = rest.replace(/^([，,]?\s*)([二两三四五六七八九])(药|味)(?!子)(合|共)?/, (match, lead: string, _numeral: string, unit: string, together: string | undefined) =>
      ownCount >= 2 ? `${lead}${CHINESE_NUMERAL[ownCount] || ""}${unit}${together || ""}` : ownCount === 1 ? lead : match)
      .replace(/^([，,]?\s*)(?:共|合|均|皆|俱)(为[君臣佐使])/u, (match, lead: string, role: string) => singleSubject ? `${lead}${role}` : match);
    text = `${text.slice(0, bounds.start)}${kept}${following}`;
  }
  return text;
}

export function reviewAuthoredFormulaAnalysis(
  raw: string,
  candidateHerbs: readonly string[],
  opts: { nodeLabels?: Readonly<Record<string, string>> } = {},
): FormulaAnalysisReview {
  return observeTextRewrite({ ...DELIVERY_REWRITE_RULES.formula, ruleId: "formula.reviewAuthoredFormulaAnalysis" }, raw, () => {
  const adjustments: string[] = [];
  let text = typeof raw === "string" ? raw.trim() : "";
  if (!text || PLACEHOLDER_ANALYSIS.test(text)) {
    return { text: "", usable: false, ownMentioned: 0, foreignHerbs: [], adjustments: text ? ["placeholder"] : ["empty"] };
  }
  const withoutMarkdown = text
    .replace(/\*\*/g, "")
    .replace(/(?:^|\n)\s*(?:#{1,6}|[-*•]|\d+[.、)])\s+/g, "")
    .replace(/[\r\n]+/g, "");
  if (withoutMarkdown !== text) adjustments.push("markdown_stripped");
  text = withoutMarkdown;
  const withoutDose = text.replace(DOSE_TOKEN, "");
  if (withoutDose !== text) adjustments.push("dose_stripped");
  text = withoutDose;
  const aligned = withMentionsAlignedToTableNames(text, candidateHerbs);
  if (aligned.changed) adjustments.push("herb_mention_aligned_to_table");
  text = aligned.text;
  const decoctionHarmonizer = withoutDecoctionMethodHarmonizingClaims(text);
  if (decoctionHarmonizer.changed) adjustments.push("decoction_method_harmonizer_removed");
  text = decoctionHarmonizer.text;
  const internal = replaceInternalReferences(text, opts.nodeLabels || {});
  if (internal.changed) adjustments.push("internal_reference_rewritten");
  text = internal.text;
  const process = withoutProcessParentheticals(text);
  if (process.changed) adjustments.push("process_parenthetical_removed");
  text = process.text;
  const leaked = withoutRepairPromptJustification(text);
  if (leaked.changed) adjustments.push("repair_prompt_phrase_removed");
  text = leaked.text;
  const selfTalk = withoutSelfTalk(text);
  if (selfTalk.changed) adjustments.push("self_talk_removed");
  text = selfTalk.text;
  const doctrine = withTextbookDoctrinePhrase(text);
  if (doctrine.changed) adjustments.push("doctrine_phrase_corrected");
  text = doctrine.text;

  // 同一段话反复出现（逐味把整条病机贴一遍）不是方解，是模板灌水：清理救不回来，交给服务端兜底。
  // 12 字窗口出现 ≥3 次即判——正常方解里同一个 12 字片段极少出现三次。
  if (hasRepeatedNarrative(text)) {
    return { text: "", usable: false, ownMentioned: 0, foreignHerbs: [], adjustments: [...adjustments, "repeated_narrative"] };
  }
  const ownIdentities = new Set(candidateHerbs.map(identityOf).filter(Boolean));
  const ownRaw = new Set(candidateHerbs.map(stripAnnotation).filter(Boolean));
  const mentions = formulaAnalysisHerbMentions(text);
  const mentionedOwn = new Set<string>();
  const foreign: Span[] = [];
  for (const mention of mentions) {
    const identity = identityOf(mention.token);
    if (ownRaw.has(mention.token) || ownIdentities.has(identity)) {
      mentionedOwn.add(identity || mention.token);
      continue;
    }
    // 品种未定的属名，候选里有本方的药（芍药之于白芍、贝母之于浙贝母、沙参之于北沙参）：就是这味药。
    const ambiguity = resolveGovernedTcmHerbIdentity(mention.token);
    const ownByGenus = ambiguity.status === "ambiguous"
      ? (ambiguity.candidates || []).find((candidate) => ownRaw.has(candidate) || ownIdentities.has(identityOf(candidate)))
      : undefined;
    if (ownByGenus) {
      mentionedOwn.add(identityOf(ownByGenus) || ownByGenus);
      continue;
    }
    // 本方药味的简称：《方剂学》写银翘散用「竹叶」，方中写「淡竹叶」。此前「竹叶」被当成方外药，连句删掉，甲方 10.29 测评第二次方义只剩
    //「淡豆豉、淡竹叶为佐，豆豉宣郁透热，甘草为使」。只认没有单独用量记载的名字（竹叶）：附子与白附子各有药典用量，是两味药。
    const ownLongForm = [...ownRaw].find((own) => own.length > mention.token.length && own.endsWith(mention.token));
    if (ownLongForm && !getTcmHerbDoseLimit(mention.token)) {
      mentionedOwn.add(identityOf(ownLongForm) || ownLongForm);
      continue;
    }
    // 「去延胡索、川芎、五灵脂」「以三七易延胡索、五灵脂」：去、易、不用管到顿号连着的整串药名，不只是第一味
    //（2026-10-27 第二十四轮：胎盘早剥一例方义「…易延胡索、五灵脂为君」被当成外来药连「为君」一起删掉）。
    if (foreignMentionExempt(text, mentions, mention)) continue;
    foreign.push(mention);
  }
  const foreignHerbs = [...new Set(foreign.map((item) => item.token))];
  if (foreign.length > 0) {
    text = withoutForeignHerbClauses(text, mentions, foreign, ownIdentities, ownRaw);
    adjustments.push("foreign_clause_removed");
  }
  const guided = withGuideDirectionMatchingHerb(text, ownIdentities);
  if (guided.changed) adjustments.push("guide_direction_corrected");
  text = guided.text;
  const shorthand = withShorthandPairsMatchingHerbs(text, candidateHerbs);
  if (shorthand.changed) adjustments.push("shorthand_pair_matched_to_herbs");
  text = shorthand.text;
  const recounted = withRecountedHerbCountWords(text, candidateHerbs);
  if (recounted.changed) adjustments.push("herb_count_word_recounted");
  text = recounted.text;
  const echoed = withoutRepeatedEffectEcho(text);
  if (echoed.changed) adjustments.push("effect_echo_removed");
  text = echoed.text;
  text = tidyPunctuation(text);
  if (text.length > 1200) {
    const cut = text.slice(0, 1200);
    const lastStop = cut.lastIndexOf("。");
    text = lastStop >= 200 ? cut.slice(0, lastStop + 1) : cut;
    adjustments.push("truncated");
  }
  // 删过外来药分句之后，剩下的本方药味要重新数一遍——被删的分句里可能也点过本方药。
  const remainingOwn = foreign.length > 0
    ? new Set(formulaAnalysisHerbMentions(text)
      .map((mention) => identityOf(mention.token))
      .filter((identity) => ownIdentities.has(identity)))
    : mentionedOwn;
  const ownMentioned = remainingOwn.size;
  // 覆盖度：至少点到本方 60% 的药味（不少于 2 味）。旧口径是 80%；放宽是因为模型常把同作用药并成一个配伍分句，
  // 但只讲君臣两味、漏掉半数药味的方解不是方解（test:client-feedback-20260817 钉着「遗漏半数必须重建」）。
  const requiredCoverage = Math.min(ownIdentities.size, Math.max(2, Math.ceil(ownIdentities.size * 0.6)));
  const usable = text.length >= 24 && ownMentioned >= requiredCoverage;
  if (!usable) adjustments.push(ownMentioned < requiredCoverage ? "not_about_candidate" : "too_short_after_cleanup");
  return { text, usable, ownMentioned, foreignHerbs, adjustments };

  }, result => result.text);
}

/** 方义开头说本方是自拟方（「本方为自拟方」「本方系辨证自拟」）。 */
const SELF_COMPOSED_OPENING = /^本方(?:为|系|乃|属|以)(?:辨证)?自拟(?:组方|方剂|之方|方)?(?:为基础加减|加减)?/u;
/** 方义开头说本方以哪张（或哪几张合方）为底（「本方以X为基础加减」「本方参照X化裁」「本方为以X加减」）。 */
const BASE_FORMULA_OPENING = /^(?:本方)?(?:为|系|乃|属)?(以|参照|据|按|宗|遵|取|选|用|仿|依|由)?([^，,。；;：:、]{2,30}?)(?:为基础(?:加减|化裁|加味)?|为底方(?:加减|化裁)?|为底(?:加减|化裁)?|原方(?:加减|化裁|加味)?|加减|化裁|加味)/u;

/** 开头动词里表示「以它为出发点参照」而不是「就是它」的那几个（与 BASE_FORMULA_OPENING 的前缀同一份清单里取）。 */
const SELF_COMPOSED_REFERENCE_VERBS: ReadonlySet<string> = new Set(["参照", "据", "按", "宗", "遵", "仿", "依"]);

export function isEquivalentFormulaOpening(sentence: string, label: string): boolean {
  const escapedLabel = label.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  return new RegExp(
    `^(?:本方)?(?:为|系|乃|属)?(?:以|参照|据|按|宗|遵|取|选|用|仿|依|由)?${escapedLabel}(?:为基础|为底方?|原方)?(?:加减|化裁|加味)?$`,
    "u",
  ).test(sentence);
}

/**
 * 方义开头一句与交付方名一致（2026-10-19 M/H 集 Claude 评审：方名「清宫汤加减」而方义「本方为自拟方」，方名「自拟方」而方义
 *「本方以牵正散为基础加减」，「本方为以虎潜丸加减」）。三种写法由同一个判据定：最终方名。
 *  · 方名是成方（「X加减」「X合Y加减」）而开头说自拟、或说的是另一张方：改成「本方以X为基础加减」；
 *  · 方名是自拟方而开头说以某张成方为基础：改成「本方为自拟方，参照该方化裁」（那张方是组方的出发点，照实说，但不再自称是它）；
 *  · 开头与方名一致只是写成「本方为以X加减」：改成「本方以X为基础加减」。
 * 开头不是这几种写法（「方中…」「以X为君」）时不动；开头点到的不是已收录方名（「本方以补气活血为法」）时不动。
 * 最终方名由服务端定（目录方或教材代表方，教材方不一定在方剂目录里，如鹿茸补涩丸），这里不再查它是否收录。
 */
export function withOpeningMatchingFormulaName(analysis: string, finalName: string, original = false): { text: string; changed: boolean } {
  return observeTextRewrite({ ...DELIVERY_REWRITE_RULES.formula, ruleId: "formula.withOpeningMatchingFormulaName" }, analysis, () => {
  if (typeof analysis !== "string" || !analysis.trim()) return { text: analysis, changed: false };
  const name = String(finalName || "").trim();
  const selfComposed = !name || /^(?:自拟方?|本例辨证组方|辨证组方)(?:加减|加味)?$/u.test(name);
  const label = name.replace(/(?:加减|化裁|加味)$/u, "");
  // 方名既不是自拟方、也不像方名（不以汤、散、丸、饮、丹、膏、煎、方结尾，也拆不成已收录方名）时不动。
  if (!selfComposed && !/[汤散丸饮丹膏煎方]$/u.test(label) && formulaNameComponents(label).length === 0) return { text: analysis, changed: false };
  const normalize = (value: string) => value.replace(/[《》\s]/gu, "").replace(/(?:加减|化裁|加味)$/u, "");
  // 处方组成与方剂目录的原方逐味相同（调用方据组成判定后传入 original）而方义开头写「以X为基础加减」，与方名说法相左
  //（2026-10-26 甲方测评「方名（柴胡疏肝散-柴胡疏肝散加减）」）：开头改成「本方用X原方」。组成不同的，方名补「加减」（交付面）。
  const originalFormula = original && !selfComposed && !/(?:加减|化裁|加味)$/u.test(name);
  const baseOpening = originalFormula ? `本方用${label}原方` : `本方以${label}为基础加减`;
  // 已由最终药味逐项核成原方。只删紧跟方名、整段由「去/加 + 已知药名」构成的矛盾声明。
  // 普通功效（去湿、加速等）、不明药名和含其他叙述的句子不在此处理。
  if (originalFormula && pipelineMode() === "v2") {
    const header = analysis.match(BASE_FORMULA_OPENING);
    if (header && normalize(header[2]) === normalize(label)) {
      const tail = analysis.slice(header[0].length);
      const end = tail.indexOf("。");
      const claims = (end < 0 ? tail : tail.slice(0, end)).replace(/^[，,；;]/u, "").split(/[，,；;]/u);
      if (claims.length && claims.every(clause => {
        const edit = clause.trim().match(/^(?:原方)?(?:去|加)(.+)$/u);
        return edit && edit[1].split("、").every(token => Boolean(token.trim()) && isKnownTcmHerbName(token.trim()));
      })) {
        const text = baseOpening + (end < 0 ? "" : tail.slice(end));
        return { text, changed: text !== analysis };
      }
    }
  }
  const self = analysis.match(SELF_COMPOSED_OPENING);
  if (self) {
    if (selfComposed) return { text: analysis, changed: false };
    const text = `${baseOpening}${analysis.slice(self[0].length)}`;
    return { text, changed: text !== analysis };
  }
  const base = analysis.match(BASE_FORMULA_OPENING);
  if (!base || formulaNameComponents(base[2]).length === 0) return { text: analysis, changed: false };
  const rest = analysis.slice(base[0].length);
  let opening: string;
  // 自拟方而开头本就写成「本方参照/仿/宗X化裁」：这已是照实说出发点、没有自称是该方，不改写（第七十八轮）。
  // 改写成「本方为自拟方，参照X化裁」后，交付面按「方名承载药不在处方里就不提参照方」把参照方删掉，
  // 模型按提示词写的「参照乌头汤化裁，因药典孕妇禁用川乌，去川乌，以麻黄、羌活易其…之任」只剩「本方为自拟方，…易其…」，「其」无所指。
  if (selfComposed && base[1] && SELF_COMPOSED_REFERENCE_VERBS.has(base[1])) return { text: analysis, changed: false };
  if (selfComposed) opening = `本方为自拟方，参照${base[2]}化裁`;
  else if (normalize(base[2]) !== normalize(label)) opening = baseOpening;
  else if (originalFormula) {
    if (base[0] === baseOpening) return { text: analysis, changed: false };
    opening = baseOpening;
  } else if (/^本方以[^，,。；;]+为基础(?:加减|化裁|加味)?$/u.test(base[0]) ||
    (/^本方用[^，,。；;]+原方$/u.test(base[0]) && !/(?:加减|化裁|加味)$/u.test(name))) {
    return { text: analysis, changed: false };
  } else {
    opening = baseOpening;
  }
  const text = `${opening}${rest}`;
  return { text, changed: text !== analysis };

  }, result => result.text);
}

/** 「X、Y为君」「X为佐」这一类只点角色的小句：药名串＋（共/同/均）为君臣佐使（药）。 */
const ROLE_ONLY_CLAUSE = /^(?:以)?([^，,。；;：:]{2,40}?)(?:共|同|均|并)?为(君|臣|佐|使)药?$/u;

/**
 * 方义里只点了角色、没说作用的药（2026-10-19 M/H 集 Claude 评审：「牛膝为佐。」「…牛膝为佐，甘草为使，调和诸药」「黄芪、当归为君，
 * 川芎…为臣」「川牛膝、桃仁为臣，枳壳行气宽中」）：在角色后补上药味表里这味药的功效（模型为本例写的那一栏，交付前已核过）。
 * 只认小句里全是本方药名、紧跟着的是另一味药开头的小句、句末、或「诸药合用/全方/共奏」这类总括——后面接着说这味药自己的作用
 *（「黄芪、当归为君，黄芪补气…」「牛膝为佐，引血下行」）就不是只点了角色。药味表没有功效或是占位句时不补。
 */
export function withRoleOnlyHerbsExplained(
  analysis: string,
  herbs: ReadonlyArray<{ name?: unknown; function?: unknown }>,
): { text: string; changed: boolean } {
  if (typeof analysis !== "string" || !analysis.trim()) return { text: analysis, changed: false };
  const functionOf = new Map<string, string>();
  for (const herb of herbs) {
    const name = typeof herb.name === "string" ? stripAnnotation(herb.name) : "";
    const value = typeof herb.function === "string" ? herb.function.trim() : "";
    if (!name || !value || /需医生|复核|本方中的具体/u.test(value)) continue;
    functionOf.set(identityOf(name), value.replace(/[，,；;。]+/gu, "、").replace(/、+$/u, ""));
  }
  if (functionOf.size === 0) return { text: analysis, changed: false };
  const pieces = analysis.split(/([，,；;。！!])/u);
  let changed = false;
  for (let index = 0; index < pieces.length; index += 2) {
    const clause = pieces[index].trim();
    const match = clause.match(ROLE_ONLY_CLAUSE);
    if (!match) continue;
    const listText = match[1];
    const mentions = formulaAnalysisHerbMentions(listText);
    // 小句除了药名和顿号、「和/与/及」之外没有别的字，才是一串药名。
    const leftover = mentions.reduceRight((value, mention) => `${value.slice(0, mention.start)}${value.slice(mention.end)}`, listText);
    if (mentions.length === 0 || /[^、和与及\s]/u.test(leftover)) continue;
    const listed = mentions.map((mention) => identityOf(mention.token));
    if (!listed.every((identity) => functionOf.has(identity))) continue;
    // 紧跟着的小句：是这几味药自己的说明就不补。
    let nextIndex = index + 2;
    while (nextIndex < pieces.length && !pieces[nextIndex].trim()) nextIndex += 2;
    const next = nextIndex < pieces.length ? pieces[nextIndex].trim() : "";
    if (next) {
      const head = formulaAnalysisHerbMentions(next).find((mention) => mention.start === next.search(/[^\s以而]/u));
      const summary = /^(?:全方|本方|诸药|共奏|合用|合而|诸味)/u.test(next);
      if (!summary && !(head && !listed.includes(identityOf(head.token)))) continue;
    }
    const explained = mentions.length === 1
      ? functionOf.get(listed[0])!
      : mentions.map((mention, position) => `${mention.token}${functionOf.get(listed[position])}`).join("，");
    pieces[index] = `${pieces[index]}，${explained}`;
    changed = true;
  }
  const text = pieces.join("");
  return { text, changed: changed && text !== analysis };
}

/**
 * 方义里的病历断言小句（2026-10-19 M 集 MTCMB-42「大补心气、升阳行血，有胸闷；」）：阴性净化器把模型对病历的错误说法改写成
 *「病历已记录X阳性」「病历尚未确认X是否存在」，交付时再换成「有X」「未诉X」。这些句子在注意事项、鉴别里是对的，在方义里只剩一个
 * 没头没尾的病历断言，不讲配伍。方义里整小句去掉（只认净化器写的那几种固定句式）。
 */
export function withoutChartAssertionClauses(analysis: string): { text: string; changed: boolean } {
  return observeTextRewrite({ ...DELIVERY_REWRITE_RULES.formula, ruleId: "formula.withoutChartAssertionClauses" }, analysis, () => {
  if (typeof analysis !== "string" || !/病历(?:中)?(?:已记录|尚未确认|未记录)|是否存在尚未/u.test(analysis)) return { text: analysis, changed: false };
  const pieces = analysis.split(/([，,；;。])/u);
  const kept: string[] = [];
  for (let index = 0; index < pieces.length; index += 2) {
    const clause = pieces[index];
    const separator = pieces[index + 1] || "";
    if (/^\s*病历(?:中)?(?:已记录|尚未确认|未记录)/u.test(clause) || /是否存在尚未/u.test(clause)) {
      // 去掉的小句后面是分号或句号：前一小句收尾换成它（逗号不升级成分号、句号以外的不降级）。
      const strength = (value: string) => (/[。]/u.test(value) ? 3 : /[；;]/u.test(value) ? 2 : /[，,]/u.test(value) ? 1 : 0);
      if (kept.length > 0 && strength(separator) > strength(kept[kept.length - 1])) kept[kept.length - 1] = separator;
      continue;
    }
    kept.push(clause, separator);
  }
  const text = tidyPunctuation(kept.join(""));
  return { text, changed: text !== analysis };

  }, result => result.text);
}

/**
 * 药味功效栏的整理（2026-10-19 M/H 集 Claude 评审）：
 *  · 括注去掉：知识库原文带出处或异读的括注（牛膝「引热(血)下行，且补肝肾(玉女煎)」、桔梗「载药上行(舟楫)」），功效栏不印括注；
 *    括注后面「且补肝肾」的「且」一并去掉；
 *  · 近义重复只留一条：一条包含另一条时留更具体的那条（「化痰，化痰散痞」「止咳平喘，降气止咳平喘」），或等长四字只差一个字时留第一条（「清热泻火，清热降火」
 *   「补中益气，补脾益气」「祛寒止痛，散寒止痛」）——知识库把药典与教材的说法并在一起，取前几条时会连着取到同一功效的两种写法；
 *  · 只差中间一个字的两条（「泻肝胆实火，泻肝胆火」）留第一条；后两字相同的两条四字功效（「清热解毒，凉血解毒」）并成一条（「清热凉血解毒」）；
 *  · max 给定时最多留几条（知识库兜底取法用：模型自己写的功效栏不截）。
 */
export function conciseHerbFunctionLabel(text: string, max?: number): string {
  if (typeof text !== "string" || !text.trim()) return text;
  const clauses = text
    .replace(/[（(][一-鿿]{1,6}[）)]/gu, "")
    .split(/[，,、；;]/u)
    .map((clause) => clause.trim().replace(/^且(?=[一-鿿]{2,})/u, ""))
    .filter(Boolean);
  // 只差中间一个字（「泻肝胆实火，泻肝胆火」「补益肝肾，补肝肾」，2026-10-19 留出例 S074 龙胆）：短的那条按顺序全在长的那条里。
  const oneInserted = (short: string, long: string) => {
    if (short.length < 3 || long.length !== short.length + 1) return false;
    let at = 0;
    for (const char of long) if (at < short.length && char === short[at]) at += 1;
    return at === short.length;
  };
  const nearDuplicate = (left: string, right: string) => {
    if (left.includes(right) || right.includes(left)) return true;
    if (oneInserted(left, right) || oneInserted(right, left)) return true;
    if (left.length !== 4 || right.length !== 4) return false;
    return [...left].filter((char, index) => char !== right[index]).length === 1;
  };
  // 第一遍去近义重复（包含、只差一个字、多插一个字），第二遍再并后两字相同的两条——先并后去会把「补中益气，补脾益气」并成「补中补脾益气」。
  const deduped: string[] = [];
  for (const clause of clauses) {
    // 后一条把前一条整个包含在内（「化痰，化痰散痞」）：留更具体的那条，放在前一条的位置。
    const contained = deduped.findIndex((item) => clause.length > item.length && clause.includes(item));
    if (contained >= 0 && !deduped.some((item, index) => index !== contained && nearDuplicate(item, clause))) {
      deduped[contained] = clause;
      continue;
    }
    if (deduped.some((item) => nearDuplicate(item, clause))) continue;
    deduped.push(clause);
  }
  // 两条四字功效后两字相同、前两字毫不相干（「清热解毒，凉血解毒」，甲方标准病历 8 栀子；「活血止痛，散瘀止痛」）：并成一条「清热凉血解毒」。
  // 前两字有共字的（「滋补肝肾，补益肝肾」）是同一功效的两种说法，不并。
  const kept: string[] = [];
  for (const clause of deduped) {
    const sharedTail = clause.length === 4 ? kept.findIndex((item) => item.length === 4 && item.slice(2) === clause.slice(2) &&
      ![...item.slice(0, 2)].some((char) => clause.slice(0, 2).includes(char))) : -1;
    if (sharedTail >= 0) {
      kept[sharedTail] = `${kept[sharedTail].slice(0, 2)}${clause}`;
      continue;
    }
    kept.push(clause);
  }
  const limited = typeof max === "number" ? kept.slice(0, max) : kept;
  return limited.length > 0 ? limited.join("，") : text;
}

/**
 * 「调和诸药」只属调和药（2026-10-19 M 集 MTCMB-72、93，RobustSDT-single_0582：茯神、五味子作使药，功效栏写「宁心安神，调和诸药」
 *「敛阴固涩，调和诸药」）。调和药按知识库与核对词典认（甘草、炙甘草、生姜的功效里有「调和诸药」）；大枣、蜂蜜在《中药学》里
 * 有「缓和药性」、生姜与大枣同为使药调和营卫，也算。不是调和药时去掉功效栏里说调和诸药/调和药性的那一条（别的条目照留；只剩这一条时不动）。
 */
export function herbHarmonizesFormula(name: string, knowledgeText: string): boolean {
  const identity = identityOf(name);
  return /调和(?:诸药|药性)|缓和药性/u.test(knowledgeText) || TEXTBOOK_HARMONIZING_HERBS.has(identity);
}
/**
 * 知识库功效文本里没有「调和」、而教材明确作调和用的几味（有限闭集）：《中药学》大枣、蜂蜜「缓和药性」；《方剂学》姜枣同用为使
 *「调和营卫、调和诸药」（桂枝汤等）。
 */
const TEXTBOOK_HARMONIZING_HERBS = new Set(["大枣", "蜂蜜", "生姜"]);

export function withoutUnsupportedHarmonizingClause(name: string, functionText: string, knowledgeText: string): string {
  if (typeof functionText !== "string" || !/调和(?:诸药|药性)/u.test(functionText) || herbHarmonizesFormula(name, knowledgeText)) return functionText;
  const clauses = functionText.split(/[，,、；;]/u).map((clause) => clause.trim()).filter(Boolean);
  const kept = clauses.filter((clause) => !/^(?:宁心|兼|并|以)?调和(?:诸药|药性)$/u.test(clause));
  if (kept.length === 0 || kept.length === clauses.length) return functionText;
  return kept.join("，");
}

/**
 * 方义把「调和诸药」安在不是调和药的药上（2026-10-19 M 集 MTCMB-81「益母草引血下行、调和诸药为使」、MTCMB-93「朱茯神为使，宁心调和诸药」、
 * RobustSDT-single_0582「五味子敛阴调和为使」）：这一段的主语全不是调和药时（herbHarmonizesFormula），去掉「调和诸药/调和药性/调和」这几个字
 * 与它前面的连接号，其余照留。主语里有甘草、大枣这类调和药（「牛膝、甘草为使，调和诸药」）或说的是「调和营卫」时不动。
 */
export function withoutUnsupportedHarmonizingClaims(
  analysis: string,
  candidateHerbs: readonly string[],
  knowledgeFor: (herb: string) => string,
): { text: string; changed: boolean } {
  if (typeof analysis !== "string" || !/调和/u.test(analysis)) return { text: analysis, changed: false };
  const own = new Set(candidateHerbs.map(identityOf).filter(Boolean));
  // 光写「调和」的只认紧跟角色或小句末、前面不是脏腑气血的（「敛阴调和为使」「宁心调和」）；「助肝脾调和」「调和营卫」是另一回事。
  const claim = /[、，,并兼而]?(?:调和(?:诸药|药性)|(?<![脾胃卫血肝阳营])调和(?=为[君臣佐使]|[，,。；;]|$))/gu;
  let text = analysis;
  const cuts: Array<{ start: number; end: number }> = [];
  let sentenceStart = 0;
  for (const stop of [...text.matchAll(/[。；;]|$/gu)]) {
    const sentenceEnd = stop.index ?? text.length;
    for (const segment of analysisSegments(text, sentenceStart, sentenceEnd)) {
      const subjects = segment.subjects.map((subject) => subject.token);
      if (subjects.some((name) => !own.has(identityOf(name)))) continue;
      if (subjects.some((name) => herbHarmonizesFormula(name, knowledgeFor(name)))) continue;
      const predicate = text.slice(segment.subjectEnd, segment.end);
      for (const match of predicate.matchAll(claim)) {
        const start = segment.subjectEnd + (match.index ?? 0);
        // 「陈皮佐以理气，使甘草调和诸药」：调和诸药的是紧挨着的甘草，不是这一段的主语陈皮（第三十五轮甲方病历曾剩「使甘草。」）。
        if (candidateHerbs.some((name) => text.slice(0, start).endsWith(name) && herbHarmonizesFormula(name, knowledgeFor(name)))) continue;
        cuts.push({ start, end: start + match[0].length });
      }
    }
    sentenceStart = sentenceEnd + 1;
    if (sentenceEnd >= text.length) break;
  }
  if (cuts.length === 0) return { text: analysis, changed: false };
  for (const cut of cuts.sort((left, right) => right.start - left.start)) {
    text = `${text.slice(0, cut.start)}${text.slice(cut.end)}`;
  }
  text = tidyPunctuation(text);
  return { text, changed: text !== analysis };
}

/**
 * 方义里的流程话（2026-10-19 M 集 BEST4SDT-205「去制川乌（毒性管制药，用量由医师单独确定并经审方复核）」——模型照抄了开方提示词里
 * 对扣除药味的说明）：括号里讲审方、复核、单独确定用量、药味表这类流程的整个括注去掉。不是括注的流程句不在此列。
 */
const PROCESS_PARENTHETICAL = /[（(][^（）()]{0,40}?(?:审方|复核|单独确定|编制用量|药味表|系统|服务端)[^（）()]{0,40}?[）)]/gu;
export function withoutProcessParentheticals(text: string): { text: string; changed: boolean } {
  return observeTextRewrite({ ...DELIVERY_REWRITE_RULES.formula, ruleId: "formula.withoutProcessParentheticals" }, text, () => {
  if (typeof text !== "string") return { text, changed: false };
  const next = text.replace(PROCESS_PARENTHETICAL, "");
  return { text: next, changed: next !== text };

  }, result => result.text);
}

/**
 * 「本方以黄连解毒汤合定痫丸加减，为黄连片、胆南星为君」（2026-10-19 H 集 X-H-0047）：小句开头多一个「为」，后面又是「…为君」。
 * 开头的「为」紧跟一串本方药名、同一小句里再有「为君/臣/佐/使」时，去掉开头这个「为」（构词式守卫）。
 */
export function withoutStrayLeadingRoleVerb(text: string): { text: string; changed: boolean } {
  return observeTextRewrite({ ...DELIVERY_REWRITE_RULES.formula, ruleId: "formula.withoutStrayLeadingRoleVerb" }, text, () => {
  if (typeof text !== "string" || !/[，,；;。]\s*为/u.test(text)) return { text, changed: false };
  const next = text.replace(/([，,；;。]\s*)为(?=[^，,。；;]{2,40}?为[君臣佐使])/gu, (match: string, lead: string, offset: number, whole: string) => {
    const following = whole.slice(offset + match.length);
    const first = formulaAnalysisHerbMentions(following).find((mention) => mention.start === 0);
    return first ? lead : match;
  });
  return { text: next, changed: next !== text };

  }, result => result.text);
}

/**
 * 末句把前面刚写过的功效清单再抄一遍（2026-10-20 第八轮，X-G-1706「诸药合用，养阴清热、润肺止咳，与养阴清热、润肺止咳之治法相合」；
 * 同批 X-G-2326/2810「共奏行气活血、通腑泄热之功，与行气活血、通腑泄热之法相合」）。提示词要求最后一句呼应治法，
 * 模型把功效清单原样写了第二遍。同一句里「与…之治法相合」点的各项功效全都在前半句写过时，去掉这半句；
 * 点的是前面没写过的功效（真正呼应治法）、或根本不列功效（「与治法相合」）时不动。
 */
const ECHO_TAIL = /[，,]\s*(?:与|契合|符合|合于|切合)([^，,。；;]{3,40}?)之?(?:治法|治则|法)(?:相合|相符|相契|相应|相吻合|吻合|契合)(?=[。！!；;]|$)/u;
export function withoutRepeatedEffectEcho(text: string): { text: string; changed: boolean } {
  return observeTextRewrite({ ...DELIVERY_REWRITE_RULES.formula, ruleId: "formula.withoutRepeatedEffectEcho" }, text, () => {
  if (typeof text !== "string" || !ECHO_TAIL.test(text)) return { text, changed: false };
  let changed = false;
  const out = text.split(/(?<=[。！!])/u).map((sentence) => {
    const match = sentence.match(ECHO_TAIL);
    if (!match || match.index === undefined) return sentence;
    const head = sentence.slice(0, match.index);
    const items = match[1].split(/[、，,和及与并]/u).map((item) => item.trim()).filter((item) => item.length >= 2);
    if (items.length === 0 || !items.every((item) => head.includes(item))) return sentence;
    changed = true;
    return `${head}${sentence.slice(match.index + match[0].length)}`;
  });
  return { text: out.join(""), changed };

  }, result => result.text);
}

/**
 * 全方总括里的功效，方中没有一味药支持（2026-10-20 第八轮，X-G-2810「共奏清热解毒、利咽消肿、通腑泄热之效」而方中无大黄芒硝；
 * X-G-2964「共奏疏风清热、息风镇惊、宣肺止咳之效」银翘散无息风镇惊药；X-G-2616「全方以疏肝解郁、宁心安神为主」方中无安神药）。
 *
 * 单味药的功效说法（"某药被说成有某功效"）纯规则核不了——知识库功效栏不全，逐味比对 441 处只有 0–1 处真错
 * （m04-formula-analysis-claim-check 头注释）。这里是更窄的一种：总括句（「共奏…之效/功」「全方以…为主」）里的每一项功效，
 * 落在受治理功效概念组（tcm-herb-claim-concepts.source.json）里的，**方中所有药味**的参考功效（referenceFor，越全越好）合起来
 * 也没有一味支持其中某一组，才算无依据。几味药合起来的作用只要有一味有就算有，所以知识库漏收一味药的功效时不会误删。
 * 删法：只去掉这一项（连同旁边的顿号）；清单一项不剩时把整个总括分句去掉。没有概念组的项（利咽消肿、散结）不判。
 */
const SUMMARY_EFFECT_LISTS: ReadonlyArray<RegExp> = [
  /(共奏|合奏|共收|共成)([^。；;]{2,60}?)(之(?:效|功|用|力))/gu,
  /(全方以)([^。；;，,]{2,40}?)(为(?:主|法))/gu,
  // 总括句末尾的「，兼清热生津以润肠通便。」（X-G-1206）：句末、前面有逗号的「兼…」分句。
  /(?<=[，,])(兼)([^。；;，,]{2,30}?)()(?=[。；;]|$)/gu,
];
export function withoutUnsupportedSummaryEffects(
  analysis: string,
  candidateHerbs: readonly string[],
  referenceFor: (herb: string) => string,
): { text: string; removed: string[] } {
  if (typeof analysis !== "string" || candidateHerbs.length < 2 || !/共奏|合奏|共收|共成|全方以/u.test(analysis)) return { text: analysis, removed: [] };
  const references = candidateHerbs.map((herb) => referenceFor(herb)).filter(Boolean);
  // 参考功效取不到几味时不判（知识库对这个方几乎没有记载，判了就是把没记载当成没有）。
  if (references.length < Math.ceil(candidateHerbs.length / 2)) return { text: analysis, removed: [] };
  const checked = new Set(HERB_CLAIM_CONCEPTS.summaryEffectGroups || []);
  const unsupportedItem = (item: string): boolean => {
    const groups = CLAIM_CONCEPT_GROUPS.filter((group) => checked.has(group.id) && group.claim.test(item));
    return groups.some((group) => !references.some((reference) => group.support.test(reference)));
  };
  const removed: string[] = [];
  let text = analysis;
  for (const pattern of SUMMARY_EFFECT_LISTS) {
    text = text.replace(pattern, (whole: string, lead: string, list: string, tail: string, offset: number, source: string) => {
      // 「和」不当分隔：理气和络、调和营卫、和胃止呕里它是动词（第三十六轮「共奏理气和络、通窍止痛」被切成「共奏络、通窍止痛」）。
      const parts = list.split(/([、，,及并以])/u);
      const items = parts.filter((_, index) => index % 2 === 0);
      const bad = items.filter((item) => item.trim().length >= 2 && unsupportedItem(item.trim()));
      if (bad.length === 0) return whole;
      const keptItems = items.filter((item) => !bad.includes(item));
      removed.push(...bad.map((item) => item.trim()));
      if (keptItems.length > 0) return `${lead}${keptItems.join("、")}${tail}`;
      // 一项不剩：整个总括分句去掉，连同它前面的逗号；前面没有逗号（句首）时不动，免得整句没了。
      const before = source.slice(0, offset);
      if (!/[，,]\s*$/u.test(before)) {
        removed.length -= bad.length;
        return whole;
      }
      return "";
    });
  }
  if (removed.length === 0) return { text: analysis, removed: [] };
  return { text: tidyPunctuation(text), removed };
}

/**
 * 方义里以这味药为主语的各段说明，连起来返回（第六十轮：功效栏按本方里的用途选《中药学》原文小句）。
 * 几味药并列作主语的那一段每味药都算（「金银花、连翘、防风为臣，助君疏风清热、透邪外出」）；主语后面的角色（「为君」「共为佐」）不算说明；
 * 到总括说法（共奏、合用、相配…）为止。方义没有讲到这味药时返回空串。
 */
export function formulaAnalysisUseOfHerb(analysis: string, herb: string): string {
  const text = typeof analysis === "string" ? analysis : "";
  const identity = identityOf(herb);
  if (!text || !identity) return "";
  const parts: string[] = [];
  let sentenceStart = 0;
  for (const sentence of text.split(/(?<=[。！!；;])/u)) {
    const sentenceEnd = sentenceStart + sentence.length;
    for (const segment of analysisSegments(text, sentenceStart, sentenceEnd)) {
      if (!segment.subjects.some((subject) => identityOf(subject.token) === identity)) continue;
      const body = text.slice(segment.subjectEnd, segment.end).replace(/^\s*(?:共|同|均|并|皆|俱)?(?:为|作)[君臣佐使]药?[，,、]?/u, "");
      // 逐个逗号分句看：到讲几味药合起来作用的分句为止（「调和诸药」是甘草自己的作用，不算总括）。
      const kept: string[] = [];
      for (const piece of body.split(/(?<=[，,])/u)) {
        if (COMBINED_EFFECT.test(piece.replace(/调和诸药/gu, ""))) break;
        kept.push(piece);
      }
      const predicate = kept.join("").replace(/[，,、；;。\s]+$/u, "").trim();
      if (predicate) parts.push(predicate);
    }
    sentenceStart = sentenceEnd;
  }
  return parts.join("；");
}

/**
 * 方义里讲这味药自己的那半句（药味功效栏取不到时用）。
 * 2026-10-20 第八轮，X-G-2326 冬瓜子、X-C-0072 益智：知识库与核对词典都没有这味药的功效，功效栏落成「臣药，本方中的具体配伍作用需医生结合方义复核」
 *（流程用语），而方义写着「冬瓜子为佐，清热利湿、消痈排脓」。只认这味药在一个分句里**单独作主语**的写法（几味药并列、分说的不取）；
 * 主语之后去掉角色（「为佐」「共为君」），到下一个药名、角色或总括说法（二药、共奏、助、使、防、制…）为止；最多两项、每项 2–8 个字。取不到返回空串。
 */
export function herbFunctionFromFormulaAnalysis(analysis: string, herb: string): string {
  const text = typeof analysis === "string" ? analysis : "";
  const identity = identityOf(herb);
  if (!text || !identity) return "";
  let sentenceStart = 0;
  // 与功效核对同一个切法：句号、分号都是一句的界（分号后的药名另起一段）。
  for (const sentence of text.split(/(?<=[。！!；;])/u)) {
    const sentenceEnd = sentenceStart + sentence.length;
    for (const segment of analysisSegments(text, sentenceStart, sentenceEnd)) {
      if (segment.subjects.length !== 1 || identityOf(segment.subjects[0].token) !== identity) continue;
      const predicate = text.slice(segment.subjectEnd, segment.end)
        .replace(/^\s*(?:共|同|均|并|皆|俱)?(?:为|作)[君臣佐使]药?[，,、]?/u, "");
      const kept: string[] = [];
      for (const piece of predicate.split(/[，,、；;。]/u).map((item) => item.trim()).filter(Boolean)) {
        // 到了别的说法就停：药名、数量词、角色、总括、配伍关系。
        if (piece.length < 2 || piece.length > 8 || formulaAnalysisHerbMentions(piece).length > 0 ||
          /[二两三四五六七八九](?:药|味|者)/u.test(piece) || GROUP_STATEMENT.test(piece) || COMBINED_EFFECT.test(piece) || PURPOSE_OR_RELATION.test(piece.slice(0, 1)) ||
          /^(?:直|专|针对|对应|应|解|治|以|而)/u.test(piece)) break;
        kept.push(piece);
        if (kept.length >= 2) break;
      }
      if (kept.length > 0) return kept.join("，");
    }
    sentenceStart = sentenceEnd;
  }
  return "";
}


/**
 * 方义里没有讲到的药味补一句（2026-10-31，甲方 10.29 测评「第二次未分析淡竹叶」；历史 1073 张方义约 5% 有漏）。
 * 只补缺的那一味，用药味表自己的角色与功效，写在总括句之前；已讲到（含别名、简称）的不动，重复调用结果不变。
 */
export function withEveryHerbExplained(
  analysis: string,
  herbs: ReadonlyArray<{ name?: unknown; role?: unknown; function?: unknown }>,
): string {
  if (typeof analysis !== "string" || !analysis.trim()) return analysis;
  const mentionTokens = formulaAnalysisHerbMentions(analysis).map((span) => span.token);
  const mentioned = new Set(mentionTokens.map(identityOf));
  const missing = herbs.flatMap((herb) => {
    const name = typeof herb.name === "string" ? stripAnnotation(herb.name) : "";
    if (!name || analysis.includes(name) || mentioned.has(identityOf(name))) return [];
    if (mentionTokens.some((token) => samePowderWriting(token, name))) return [];
    // 简称（竹叶←淡竹叶）与上面的药名判定同一条：没有单独用量记载的后缀写法算讲到了。
    if (mentionTokens.some((token) => name.endsWith(token) && !getTcmHerbDoseLimit(token))) return [];
    const role = typeof herb.role === "string" ? herb.role.trim() : "";
    const action = typeof herb.function === "string" ? herb.function.trim().replace(/[。；;，,]+$/u, "") : "";
    if (!action) return [];
    return [`${name}${/^[君臣佐使]$/u.test(role) ? `为${role}` : ""}，${action}。`];
  });
  if (missing.length === 0) return analysis;
  const summaryAt = analysis.search(/(?:全方|诸药|综观|合而|共奏|共收)[^。]*。?\s*$/u);
  if (summaryAt <= 0) return `${analysis.replace(/\s+$/u, "")}${/[。！]$/u.test(analysis.trim()) ? "" : "。"}${missing.join("")}`;
  const head = analysis.slice(0, summaryAt).replace(/[，,；;\s]+$/u, "");
  return `${head}${/[。！]$/u.test(head) ? "" : "。"}${missing.join("")}${analysis.slice(summaryAt)}`;
}

function samePowderWriting(left: string, right: string): boolean {
  return left.length >= 2 && right.length >= 2 && (left === `${right}粉` || right === `${left}粉`);
}

/** 「A、B为君，A…，B…，A…，B…」中紧邻的两轮分述只保留末轮。 */
export function withoutRepeatedIndividualEffects(analysis: string): string {
  return analysis.split(/(?<=[。；;])/u).map((sentence) => {
    const [group, ...uses] = analysisSegments(sentence, 0, sentence.length);
    const n = group?.subjects.length ?? 0;
    if (n < 2 || uses.length < 2 * n ||
      !/^(?:共|均)?为[君臣佐使]药?[，,]\s*$/u.test(sentence.slice(group.subjectEnd, group.end))) return sentence;
    const order = group.subjects.map((subject) => identityOf(subject.token));
    const doubled = uses.slice(0, 2 * n);
    if (!doubled.every((use, index) => use.subjects.length === 1 &&
      identityOf(use.subjects[0].token) === order[index % n])) return sentence;
    return sentence.slice(0, doubled[0].start) + sentence.slice(doubled[n].start);
  }).join("");
}
