import "server-only";

import { crossVendorConfirm, primaryModelJsonTask } from "./cross-model-small-task.server";
import { applyPatientClaimRemovalsToContent, decidePatientClaimRemovals } from "./m03-patient-claim-check.server";
import { recordMentionPolarityAt } from "./diagnosis-safety";
import { misplacedCourse } from "./record-course-span";
import { alignQuoteToSource, normalizedQuoteText } from "./source-quote-alignment";
import { westernCriteriaCertainty, recordHasTestResultFor, westernBasisWithoutEstablishmentContradiction, settleWesternDiagnosisBasis } from "./recorded-test-claims";
import westernNames from "../data/western-name-preferred.source.json";
import emergencyDiagnosisNames from "../data/emergency-diagnosis-names.source.json" with { type: "json" };
import establishmentCheckSource from "../data/western-establishment-check.source.json" with { type: "json" };
import certaintyPolicy from "../data/western-certainty-policy.source.json" with { type: "json" };
import { quoteGroundedInText } from "./verbatim-quote";
import { westernCriteriaEntry, type WesternCriteriaEntry } from "./western-diagnostic-criteria.server";
import { applyWesternNameCorrection, listedWesternDiagnosisNames, pediatricOnlyWesternName, symptomLevelWesternName, recordStatesWesternDiagnosis } from "./western-name-evidence-check.server";
import { sanitizeAndParseModelJson } from "./model-json-sanitize";
import { decisionRole } from "./decision-shadow.server";
import { pickNewDraft } from "./decision-draft-pick.server";

/**
 * 西医诊断依据在病名定稿之后、按该病的诊断要点单独写（2026-11-09 第三十九轮）。
 *
 * 为什么：交付给甲方的依据（primary.supportingFacts 唯一一句，10.26 起）原是西医半顺手写的 clinicalRationale。
 *  · 写法顺序本身是复述在前：提示词要先「点名关键已记录事实」，结构里又紧跟逐条抄病历的 supportingFacts，限 100 字——
 *    复述占掉篇幅，推理只剩「符合X」四五个字；甲方面板把这一栏标作「症状依据」，读起来就是症状罗列（10.12 甲方点名）。
 *  · 模型看不到诊断要点表（只给病名核对用），说不出满足的是哪条；
 *  · 写在病名定稿之前：名称核对降级、就诊原因核对、确定性改名之后，依据还在说原来的病（第十五轮实测 74 条改名里 28 条仍写「符合缺铁性贫血」），
 *    只能靠正则改句式；
 *  · 写完没有任何核对。
 * 参照：首次病程记录要求「病例特点」是归纳不是罗列、拟诊讨论要有诊断依据与鉴别分析；Revised-IDEA（JGIM 2021）先用定性词概括问题、
 * 再解释主诊断；ConfiDx / EGDR / DiReCT 把诊断标准逐条对到病历原文片段。
 *
 * 做法：deepseek-flash 按推理顺序填提纲（概括 → 满足的要点及原文 → 阴性所见 → 为什么写到这一级 → 需排除 → 成句），
 * 服务端逐项核对（引文出自病历、要点取自要点表、成句覆盖各项且写着最终病名、数字出自病历、不写中医证候、不是复述病历），
 * 过了才换掉 clinicalRationale；任何一项不过、超时或失败，保留模型原来那句（与今天一样）。
 * 时延：用病名核对之前的病名先起一次（与核对并行），病名没变就直接用；变了按最终病名再写一次。整段在西医半，与中医半并行。
 * 开关：CDSS_WESTERN_BASIS_AUTHORING=false 关闭。
 */
const TIMEOUT_MS = 6_000;
const BROADER_NAMES: Record<string, string> = westernNames.broaderDiagnoses;
type Json = Record<string, unknown>;
const record = (value: unknown): Json | undefined => value && typeof value === "object" && !Array.isArray(value) ? value as Json : undefined;
const compact = (value: string) => value.normalize("NFKC").replace(/\s+/gu, "");
const text = (value: unknown) => typeof value === "string" ? value.trim() : "";

export function westernBasisAuthoringEnabled(): boolean {
  return process.env.CDSS_WESTERN_BASIS_AUTHORING !== "false";
}

export type WesternBasisItem = { point: string; quote: string };
export type WesternBasisProposal = {
  summary: string;
  criteria: WesternBasisItem[];
  negatives: WesternBasisItem[];
  /** 这一级诊断现在是否已确立（第四十二轮）：yes / no；模型没答为空串。 */
  established: "yes" | "no" | "";
  supportedName?: string;
  establishmentQuote?: string;
  hypotheses?: Array<WesternBasisItem & { name: string }>;
  level: string;
  exclude: string[];
  text: string;
};
export type WesternBasisContext = {
  /** 最终主诊断名。 */
  name: string;
  recordText: string;
  /** 本例候选与鉴别里的病名（不含主诊断）。 */
  listedNames: readonly string[];
  /** 要点表里这个病的条目（没有时不限定要点来源）。 */
  criteria?: WesternCriteriaEntry;
};
export type AuthoredWesternBasis = { name: string; proposal: WesternBasisProposal };

/** 去掉「待查」「可能」后的病名核心（「消化不良待查」→「消化不良」）。 */
export function westernNameCore(name: string): string {
  return compact(name).replace(/(?:待[查排]|可能)$/u, "");
}

/** 要点表条目：先按病名，「待查」写法再按核心名查。 */
export function westernBasisCriteriaEntry(name: string): WesternCriteriaEntry | undefined {
  return westernCriteriaEntry(name) || (westernNameCore(name) !== compact(name) ? westernCriteriaEntry(westernNameCore(name)) : undefined);
}

function bigrams(value: string): Set<string> {
  const source = compact(value).replace(/[，,；;。、：:（）()“”「」\s]/gu, "");
  const out = new Set<string>();
  for (let index = 0; index + 2 <= source.length; index += 1) out.add(source.slice(index, index + 2));
  return out;
}

function sharedBigrams(left: string, right: string, ignore?: Set<string>): number {
  const b = bigrams(right);
  let count = 0;
  for (const gram of bigrams(left)) if (b.has(gram) && !ignore?.has(gram)) count += 1;
  return count;
}

/** 依据句里有多大比例是逐字照抄病历（连续 6 字以上的片段）。 */
export function westernBasisRecitalRatio(sentence: string, recordText: string): number {
  const s = compact(sentence);
  const source = compact(recordText);
  if (!s) return 0;
  let covered = 0;
  let index = 0;
  while (index < s.length) {
    let length = 0;
    for (let size = Math.min(s.length - index, 60); size >= 6; size -= 1) {
      if (source.includes(s.slice(index, index + size))) { length = size; break; }
    }
    if (length > 0) { covered += length; index += length; } else index += 1;
  }
  return covered / s.length;
}

function pendingName(name: string): boolean {
  return /待查|待排/u.test(compact(name));
}

const RECORD_TALK = new RegExp(certaintyPolicy.basisClauses.recordTalk, "u");
const NOT_DONE = new RegExp(certaintyPolicy.basisClauses.notDone, "u");
const NOT_CONFIRMED = new RegExp(certaintyPolicy.basisClauses.notConfirmed, "u");
const DIAGNOSABLE = new RegExp(certaintyPolicy.basisClauses.diagnosable, "u");

/**
 * 这个名字现在该写到哪一步：带待查的照待查；要点表写明凭临床即可诊断、没有必需检查和病程门槛的（上感、急性胃肠炎）按已确立写，
 * 不因为「没查血常规」就说「尚不能确诊」（第一一〇轮终版臂：13 份因此被改成待查）；其余看模型自己的判断。
 */
export function basisCertainty(name: string, established = false): "pending" | "established" | "other" {
  if (pendingName(name)) return "pending";
  const entry = westernBasisCriteriaEntry(name);
  return established || (entry?.clinicallyDiagnosable && entry.requiredTests.length === 0 && !entry.durationThreshold) ? "established" : "other";
}

/**
 * 成句里写得不合适的分句整个去掉，其余照用：说病历本身的（「肺部体征未记录」）；诊断已确立、一句里既说可以诊断又说尚缺检查的，
 * 去掉「某检查未查／尚缺」那个分句（「可临床诊断；尚缺血象及咽部体征确认」）；待查的去掉「可临床诊断」那个分句。只删整个分句，不改字。
 */
export function tidiedWesternBasisText(value: string, certainty: "pending" | "established" | "other"): string {
  const without = (source: string, pattern: RegExp) => source.split(/(?<=[。])/u).map((sentence) => {
    const parts = sentence.replace(/。$/u, "").split(/(?<=[,，;；])/u);
    const kept = parts.filter((part) => !pattern.test(part));
    return kept.length === parts.length ? sentence : kept.length === 0 ? "" : `${kept.join("").replace(/[,，;；]$/u, "")}。`;
  }).join("");
  const spoken = without(value.trim(), RECORD_TALK);
  return certainty === "established" ? without(without(spoken, NOT_DONE), NOT_CONFIRMED) : certainty === "pending" ? without(spoken, DIAGNOSABLE) : spoken;
}

/** 句中的数字都出自病历（计量单位前的中文数词按阿拉伯数字比，同一归一化）。 */
function numbersGrounded(sentence: string, recordText: string, allowed = ""): boolean {
  const source = `${normalizedQuoteText(recordText)}｜${normalizedQuoteText(allowed)}`;
  // 紧跟拉丁字母的数字是名称的一部分（维生素B12、HLA-B27），不是本例的读数。
  const numbers = normalizedQuoteText(sentence).match(/(?<![A-Za-z\d.])\d+(?:\.\d+)?/gu) || [];
  const recorded = new Set(source.match(/\d+(?:\.\d+)?/gu) || []);
  return numbers.every((number) => recorded.has(number));
}

/**
 * 性别、年龄段要有病历依据（v4 盲评：病历没写性别年龄，依据写了「中年男性」「年龄≥50岁」）。
 * 性别看病历里有没有男/女；「青年/中年/老年」要病历写了年龄（N岁、年龄：N）。
 */
export function demographicNotInRecord(sentence: string, recordText: string): boolean {
  const record = compact(recordText);
  for (const sex of ["男", "女"]) if (sentence.includes(sex) && !record.includes(sex)) return true;
  return /[青中老]年/u.test(sentence) && !/\d+岁|年龄[：:]?\d+/u.test(record);
}

/**
 * 写到「体征」要病历里记过查体（「生命体征」不算查体）。要点表「肺部常无异常体征」被写成本例所见，而病历没有肺部查体
 *（第三十九轮实链盲评 v6：84 份里 6 份；本例说法核对抓不到这种否定式查体说法）。
 */
export function examFindingNotInRecord(sentence: string, recordText: string): boolean {
  // 「缺乏神经系统体征」说的是没查，不是查到了什么。
  if (!compact(sentence).replace(/生命体征/gu, "").split(/[,，;；。]/u).some((part) => /体征|(?:体格检查|查体)(?:见|示|发现|确立|提示)/u.test(part) && !NOT_DONE.test(part))) return false;
  const record = compact(recordText).replace(/生命体征/gu, "");
  return !["体征", "查体", "体格检查"].some((word) => record.includes(word));
}

/** 「未满N…」的病程门槛要出自要点表的病程门槛（v6：「病程未满3年」「未满1年」是编出来的门槛）。 */
export function courseThresholdNotInCriteria(sentence: string, criteria?: WesternCriteriaEntry): boolean {
  const thresholds = [...normalizedQuoteText(sentence).matchAll(/未满(\d+)/gu)].map((match) => match[1]);
  if (thresholds.length === 0) return false;
  const source = normalizedQuoteText(criteria?.durationThreshold || "");
  return thresholds.some((value) => !source || !source.includes(value));
}

/** 中医证候（「…证」，证据/证实/证明、确证/佐证/验证除外）或「中医」字样。 */
function namesTcmSyndrome(sentence: string): boolean {
  return sentence.includes("中医") || /[一-龥](?<![确佐验])证(?![据实明])/u.test(sentence);
}

/**
 * 要点的原文：逐字出自病历，且不是被否认或别人的那一处（「腹痛」对在「无腹痛」里不算）。
 * 读法看引文起点：引文自己以否认开头（「双肺呼吸音清，未闻及…」「无腹痛及阴道流血」）是一条完整的病历原句，算数。
 */
function quoteAffirmedInRecord(quote: string, recordText: string): boolean {
  const aligned = alignQuoteToSource(quote, recordText);
  if (aligned) return recordMentionPolarityAt(recordText, aligned.start) === "affirmed";
  // 用「；」「，」拼起来的两段原文：逐段逐字出自病历即可（verbatim-quote 同一判据）。
  return quoteGroundedInText(quote, recordText, { minChars: 2, maxChars: 60, minPartChars: 2 });
}

function quoteInRecord(quote: string, recordText: string): boolean {
  return Boolean(alignQuoteToSource(quote, recordText)) || quoteGroundedInText(quote, recordText, { minChars: 2, maxChars: 60, minPartChars: 2 });
}

function criteriaTableText(entry: WesternCriteriaEntry): string {
  return [...entry.definingFeatures, ...entry.requiredTests, entry.durationThreshold, entry.featureRule || "", entry.requiredHistory || ""].join("；");
}

/**
 * 提纲里出自病历的那几条：要点原文逐字在病历且不是被否认的那一处，有要点表时要点取自表；阴性所见原文逐字在病历。
 * 不合格的单条去掉（模型把阳性症状填进阴性所见、或摘录拼了生命体征行），不因一条作废整份；要点一条不剩才作废。
 */
export function groundedWesternBasisItems(proposal: WesternBasisProposal, context: WesternBasisContext): { criteria: WesternBasisItem[]; negatives: WesternBasisItem[] } {
  const table = context.criteria ? criteriaTableText(context.criteria) : undefined;
  return {
    criteria: proposal.criteria.filter((item) => item.point && item.quote && quoteAffirmedInRecord(item.quote, context.recordText) &&
      (!table || sharedBigrams(item.point, table) > 0)),
    negatives: proposal.negatives.filter((item) => item.point && item.quote && quoteInRecord(item.quote, context.recordText)),
  };
}

/**
 * 提纲与成句的核对。返回不合格的原因码，合格返回 undefined。
 * 每一项都只核对「形」与出处（引文在不在病历、要点是不是表里的、成句有没有写到各项），不改写内容。
 */
/**
 * 「软原因」（第一一六轮，两稿取一，点名 western_basis_pick）：只是成句没写全提纲或略超长，不涉及病名、患者事实、数值与证型。
 * 引文无据、与病名矛盾、写进病历没有的体征或数字、症状罗列（甲方点名）、讲病历本身等都是硬原因。
 */
export const WESTERN_BASIS_SOFT_ISSUES: ReadonlySet<string> = new Set(["text_length", "text_misses_criteria", "text_misses_level", "text_misses_exclude"]);
const SOFT_MAX_LENGTH = 220;

export function westernBasisIssue(proposal: WesternBasisProposal, context: WesternBasisContext, tolerate?: ReadonlySet<string>): string | undefined {
  const sentence = compact(proposal.text);
  if (sentence.length < 30 || sentence.length > (tolerate?.has("text_length") ? SOFT_MAX_LENGTH : 160)) return "text_length";
  const core = westernNameCore(context.name);
  // 「某症状待查」「某病待查」还没有定病：没有「满足了哪条诊断要点」可列，成句说的是同一件事即可（排尿困难待查写「排尿等待、排尿不畅」）。
  // 真实病历里一半的西医名是这一类，原来按确诊病名要求，全部作废（第一一〇轮）。
  const pending = pendingName(context.name);
  // 说的是同一件事：除去需排除的病名后仍与本名有共同的字，也没有另立一个「Y待查」。
  const own = proposal.exclude.map(compact).filter((name) => name && !name.includes(core)).reduce((value, name) => value.replaceAll(name, ""), sentence);
  const otherPending = [...own.matchAll(/([一-龥]+)(?:待查|待排)/gu)].some((match) => sharedBigrams(match[1], core) === 0);
  if (!core || (pending ? sharedBigrams(own, core) === 0 || otherPending : !sentence.includes(core.replace(/^[急慢]性/u, "")))) return "text_misses_name";
  if (!pending && /待查|待排/u.test(sentence)) return "text_contradicts_name";
  const { criteria } = groundedWesternBasisItems(proposal, context);
  if (criteria.length === 0 && !pending) return "no_grounded_criteria";
  const nameGrams = bigrams(core);
  // 成句写的是本例所见（要点原文出自要点表，照抄进成句就成了病历没有的体征：「肺部无异常体征」，第三十九轮实链盲评 6 份）。
  // 列了三条、成句写了两条的照常（要求逐条都写会把 6/95 份合格依据挡掉）：至少一半的要点在成句里有本例所见。
  const reflected = criteria.filter((item) => sharedBigrams(sentence, item.quote, nameGrams) > 0).length;
  if (reflected < Math.ceil(criteria.length / 2) && !tolerate?.has("text_misses_criteria")) return "text_misses_criteria";
  if ((!proposal.level || sharedBigrams(sentence, proposal.level, nameGrams) < 2) && !tolerate?.has("text_misses_level")) return "text_misses_level";
  if (proposal.exclude.some((name) => compact(name) === compact(context.name) || compact(name) === core)) return "exclude_is_primary";
  if (proposal.exclude.some((name) => !sentence.includes(compact(name))) && !tolerate?.has("text_misses_exclude")) return "text_misses_exclude";
  if (namesTcmSyndrome(proposal.text)) return "text_names_tcm";
  // 给医生读的临床表述不讲病历本身（「病历载」「病历未记录相关阴性」，v2 盲评 16 份新依据的硬伤里 7 份是这种说明腔）。
  if (sentence.includes("病历") || /未记录|未见记录|无记录/u.test(sentence)) return "text_meta";
  // 一句里既说诊断已确立、又说尚缺检查确认（第四十四轮，甲方 11.05 复测 05-1）：与交付面同一判据，有矛盾就不用这一句。
  if (westernBasisWithoutEstablishmentContradiction(proposal.text, context.name, context.recordText) !== proposal.text) return "text_contradicts_establishment";
  if (demographicNotInRecord(sentence, context.recordText)) return "demographic_not_in_record";
  if (examFindingNotInRecord(sentence, context.recordText)) return "exam_not_in_record";
  if (courseThresholdNotInCriteria(proposal.text, context.criteria)) return "course_threshold_not_in_criteria";
  // 数字出自病历；诊断名本身（2型糖尿病）与要点表的门槛（≥5次、4周）里的数字也算。
  if (!numbersGrounded(proposal.text, context.recordText, `${context.name}｜${context.criteria ? criteriaTableText(context.criteria) : ""}`)) return "number_not_in_record";
  // 第六十二轮的写法要模型把「表现＋时长」逐字摘成 timedFacts、成句里也得逐字出现：线上 78 份里挡掉 54 份、只采纳 4 份，
  // 这一步等于没有。改成拿成句与病历对：时长病历里有、说的不是另一个时长的事，就算对（第一一〇轮）。
  if (misplacedCourse(proposal.text, context.recordText, context.criteria?.durationThreshold || "")) return "duration_not_bound_to_fact";
  if (westernBasisRecitalRatio(proposal.text, context.recordText) > 0.6) return "recital";
  return undefined;
}

/**
 * 定稿通读改写依据时过的核对（第一一〇轮：通读在 28% 的病例里重写这一句，写回「病历未记录呕吐」这类话）：与单独写的依据同一套，
 * 只看成句本身能核的几项。返回可用的句子；不合格返回 undefined，保留原句。
 */
export function reviewedWesternBasis(value: string, name: string, recordText: string): string | undefined {
  const sentence = tidiedWesternBasisText(value, basisCertainty(name)).trim();
  const flat = compact(sentence);
  const entry = westernBasisCriteriaEntry(name);
  const bad = flat.length < 30 || flat.length > 200 || RECORD_TALK.test(flat) || namesTcmSyndrome(sentence) ||
    demographicNotInRecord(flat, recordText) || examFindingNotInRecord(flat, recordText) || !numbersGrounded(sentence, recordText, `${name}｜${entry ? criteriaTableText(entry) : ""}`) || misplacedCourse(sentence, recordText, entry?.durationThreshold || "");
  return bad ? undefined : sentence;
}

function items(value: unknown, limit: number): WesternBasisItem[] {
  return (Array.isArray(value) ? value : []).slice(0, limit).map((item) => ({ point: text(record(item)?.point), quote: text(record(item)?.quote) }))
    .filter((item) => item.point || item.quote);
}

export function parseWesternBasisProposal(content: unknown): WesternBasisProposal | undefined {
  if (typeof content !== "string" || !content.trim()) return undefined;
  const sanitized = sanitizeAndParseModelJson(content, { allowTrimExtraClosers: true });
  if (!sanitized.ok) return undefined;
  const parsed = record(sanitized.value);
  if (!parsed) return undefined;
  try {
    const proposal: WesternBasisProposal = {
      summary: text(parsed.summary),
      criteria: items(parsed.criteria, 3),
      negatives: items(parsed.negatives, 2),
      established: parsed.established === "yes" || parsed.established === true ? "yes" : parsed.established === "no" || parsed.established === false ? "no" : "",
      hypotheses: (Array.isArray(parsed.hypotheses) ? parsed.hypotheses : []).slice(0, 2).map(item => ({
        name: text(record(item)?.name), point: text(record(item)?.point), quote: text(record(item)?.quote),
      })),
      supportedName: text(parsed.supportedName),
      establishmentQuote: text(parsed.establishmentQuote),
      level: text(parsed.level),
      exclude: (Array.isArray(parsed.exclude) ? parsed.exclude : []).map(text).filter(Boolean).slice(0, 4),
      text: text(parsed.text),
    };
    return proposal.text ? proposal : undefined;
  } catch {
    return undefined;
  }
}

const SYSTEM = `你给一个西医诊断写诊断依据，给医生看。给你 name（诊断名）、criteria（该病的诊断要点，可能为空；clinicallyDiagnosable=false 表示确诊必须靠 requiredTests 里的检查）、listed（本例列过的候选与鉴别病名）、chiefComplaint（主诉）、record（病历）、redFlag（是否有急危重征象）。
逐项区分确诊、检查结果支持、仍待核实。establishmentQuote 是足以确立当前病名的本人检查结论或确诊记录的一段逐字原文；只有症状、阴性结果或待回报时留空。分型、严重程度和并存诊断须各有支持，不能用既往病史证明本次急性并发症。依据要如实：支持这个诊断的是什么，还缺什么。确诊必需的检查病历里没有时，写明「尚缺…，需…确认」，不要说依据临床表现即可诊断。
原病名缺少必需依据，而 broader 中的上位诊断更符合时，supportedName 取该上位名；上位名亦待核实可加“待查”。其余情形留空。按所选病名及对应的要点填以下提纲，正文与病名采用同一次判断：
1. summary：一句话概括本例问题的特点（≤25字），用急性/慢性、反复/持续、诱因、部位这类定性说法，不要逐条罗列症状。定性词要有病历依据：病程不足3个月不写「慢性」，只写了一次发作不写「反复」，病历没写年龄性别就不写。
2. criteria：本例满足的诊断要点，1–3条，只列病历里确有原文支持的要点。point 写要点本身（criteria 不为空时只能用其中的要点，沿用它的说法；为空时写该病公认的诊断要点）；quote 是病历里支持这一点的一段原文，逐字照抄、不增不减（≤30字）。病历没有原文支持的要点不列，也不写进 text。
3. negatives：病历里写明的、有鉴别意义的否认或正常结果，0–2条，quote 逐字照抄病历里那句否认或正常结果（如「无呕血、黑便」「心电图未见异常」）。病历没写否认就留空数组，不要把阳性症状放进来。
4. established：这个诊断名本身现在是否已确立，yes 或 no。只看诊断名本身，不看病因、分型、严重程度或并发症：门诊按公认标准凭症状、体征与常规化验即可临床诊断的（以症状、体征或病程定义的症状性、综合征性诊断，常见急性感染与急症的临床诊断），即使还需检查明确病因、病原、部位或排除并发症，也写 yes；病历写明既往已确诊的写 yes。只有确诊这个病名必须依赖病历里没有的检查（病原学、脑脊液、影像、内镜、病理、心电图与心肌标志物、规范血糖检测等），或必须满足而病历未满足的病程门槛（criteria.durationThreshold），或它是需先排除器质性疾病才能下的排除性诊断（功能性、神经症一类）时，写 no。
5. level：诊断为什么写到这一级（≤40字）：是哪项检查或客观所见确立的；没有确诊检查的，写尚缺什么检查或尚需排除什么。病历写明既往已确诊、本次没有复查的，写「既往已确诊X，本次未复查Y」，不要同时写「诊断已确立」和「尚缺…确认」。病程门槛只用 criteria.durationThreshold 里给的，并且要与病历记录的病程对照属实；criteria 没给病程门槛就不写「病程未满…」。功能性疾病、原发性疾病这类排除性诊断，写「尚需排除器质性病变」，不写「可诊断」「可确诊」。
6. exclude：只列本例优先鉴别的病，0–2个。类型已明而病因待明时写查明病因。单一阴性指标只能降低可能性。
7. text：把上面各项写成一句话（60–120字），这就是医生读到的诊断依据：先写 summary，再写本例的所见如何满足要点（用 quote 里的本例所见来写，不要把要点原文当成本例所见），再写阴性所见（没有就不写这一部分），再写 level，最后写「需与/需排除…」。句中写病名本身，不把“待查”嵌在句子主语里。缺项只写确实未查的关键检查，最多两项。每个数值和时长都须与它所描述的症状、检查项目一一对应，不换算间隔；没把握对应时只作定性概括。
name 是「症状＋待查」（如「心悸待查」「胸痛待查」）时，按《病历书写基本规范》对待查病例列出可能性较大的诊断的要求，仅当 listed 内某个病符合本人的人群、病程和该器官表现时才写可能病因；参考 listedCriteria，无符合者省略。不得用中医脏腑证候支持西医器官疾病。每个考虑的病因在 hypotheses 中给出 name、定义性表现 point 和本例逐字原文 quote；有 listedCriteria 时 point 原样取其中与该病直接相关的一项。缺少该病特异支持时不列。
text 是临床表述：不逐条复述病史，不用「」引病历原文，不写「病历载」「病历未记录相关阴性」「无明确否认项」「无急危重征象」这类讲病历本身或套话，病程读不出时不写「急性起病」，不写病历里没有的检查结果或数字，不写中医证候。name 不带「待查」时句中不出现「待查」。
只输出 JSON：{"summary":"","criteria":[{"point":"","quote":""}],"negatives":[{"point":"","quote":""}],"established":"","supportedName":"","establishmentQuote":"","hypotheses":[],"level":"","exclude":[""],"text":""}`;

function westernPrimaryOf(westernContent: string): { name: string; listed: string[] } | undefined {
  try {
    const western = record(record(JSON.parse(westernContent))?.westernDiagnosis);
    const name = text(record(western?.primary)?.name);
    return name ? { name, listed: listedWesternDiagnosisNames(western) } : undefined;
  } catch {
    return undefined;
  }
}

/** 按西医半当前的主诊断写一份提纲与成句（不核对，核对在落到最终内容时做）。 */
export async function authorWesternBasis(
  westernContent: string,
  context: { recordText: string; chiefComplaint: string; redFlag?: boolean },
  signal?: AbortSignal,
): Promise<AuthoredWesternBasis | undefined> {
  if (!westernBasisAuthoringEnabled()) return undefined;
  const primary = westernPrimaryOf(westernContent);
  if (!primary) return undefined;
  const entry = westernBasisCriteriaEntry(primary.name);
  const criteria = entry ? {
    clinicallyDiagnosable: entry.clinicallyDiagnosable,
    definingFeatures: entry.definingFeatures,
    requiredTests: entry.requiredTests,
    durationThreshold: entry.durationThreshold,
    ...(entry.featureRule ? { featureRule: entry.featureRule } : {}),
    ...(entry.requiredHistory ? { requiredHistory: entry.requiredHistory } : {}),
  } : null;
  const proposal = await primaryModelJsonTask("western_basis_authoring", "diagnose", [
    { role: "system", content: SYSTEM },
    { role: "user", content: JSON.stringify({
      name: primary.name,
      criteria,
      broader: BROADER_NAMES[westernNameCore(primary.name)] ? {
        name: BROADER_NAMES[westernNameCore(primary.name)],
        criteria: westernBasisCriteriaEntry(BROADER_NAMES[westernNameCore(primary.name)])?.definingFeatures,
      } : null,
      listed: primary.listed,
      listedCriteria: primary.listed.map(name => {
        const row = westernBasisCriteriaEntry(name);
        return { name, pediatricOnly: pediatricOnlyWesternName(name), features: row?.definingFeatures,
          duration: row?.durationThreshold, history: row?.requiredHistory };
      }),
      chiefComplaint: context.chiefComplaint,
      record: context.recordText.slice(0, 3_000),
      redFlag: Boolean(context.redFlag),
    }) },
  ], { maxTokens: 500, timeoutMs: TIMEOUT_MS }, parseWesternBasisProposal, signal);
  return proposal ? { name: primary.name, proposal } : undefined;
}

/**
 * 落到最终西医内容上：提纲是按最终病名写的、核对全过，才换掉 clinicalRationale；否则原样返回。
 * draft 是用核对前的病名先起的那一份：病名没变就直接用，变了按最终病名再写一次。
 */
type WesternBasisApplyContext = {
  recordText: string;
  chiefComplaint: string;
  redFlag?: boolean;
  claimRecordText?: string;
  /** 测试注入；缺省用本例说法核对（m03-patient-claim-check）。 */
  claimCheck?: (content: string, recordText: string, signal?: AbortSignal) => Promise<Array<{ field: string; span: string }>>;
  /** 测试注入；缺省问 qwen3.8-flash（crossVendorConfirm）。 */
  establishmentConfirm?: (messages: Array<{ role: "system" | "user"; content: string }>, signal?: AbortSignal) => Promise<boolean | undefined>;
};

export async function withAuthoredWesternBasis(
  westernContent: string,
  context: WesternBasisApplyContext,
  draft: Promise<AuthoredWesternBasis | undefined> | undefined,
  signal?: AbortSignal,
): Promise<string> {
  if (!westernBasisAuthoringEnabled()) return westernContent;
  const primary = westernPrimaryOf(westernContent);
  if (!primary) return westernContent;
  let authored = draft ? await draft.catch(() => undefined) : undefined;
  const reused = Boolean(authored && compact(authored.name) === compact(primary.name));
  if (!reused) authored = await authorWesternBasis(westernContent, context, signal).catch(() => undefined);
  if (!authored) {
    console.info("[tcm-cdss:telemetry] western_basis_authoring", { accepted: false, reason: "unavailable" });
    return withNameMatchingBasisCertainty(westernContent, context.recordText);
  }
  const supported = authored.proposal.supportedName;
  if (supported && supported !== primary.name) {
    const broader = BROADER_NAMES[westernNameCore(primary.name)];
    if (!context.redFlag && broader && (supported === broader && authored.proposal.established === "yes" ||
        supported === broader + "待查" && authored.proposal.established === "no") &&
        !recordStatesWesternDiagnosis(primary.name, context.recordText)) {
      const proposal = authored.proposal;
      const corrected = applyWesternNameCorrection(westernContent, {
        type: "D", supportedName: supported, reason: proposal.level, quote: proposal.criteria[0]?.quote || "",
      });
      const candidate = westernPrimaryOf(corrected);
      if (candidate?.name === supported) {
        const reviewed = await withAuthoredBasisText(corrected, candidate, authored, context, reused, signal);
        if (reviewed !== corrected) return withNameMatchingBasisCertainty(reviewed, context.recordText);
      }
    }
    return withNameMatchingBasisCertainty(westernContent, context.recordText);
  }
  const withBasis = await withAuthoredBasisText(westernContent, primary, authored, context, reused, signal);
  if (withBasis === westernContent) return withNameMatchingBasisCertainty(westernContent, context.recordText);
  return withNameMatchingBasisCertainty(await withEstablishmentDowngrade(withBasis, primary.name, authored.proposal, context, signal), context.recordText);
}

/**
 * 交付的依据句自己说这个病名还没确立（「考虑X可能」「可能为X」「X…尚缺/尚需Y确认」），病名却是确诊写法：病名改为「X待查」
 *（2026-11-14 第四十五轮，甲方 100 例 C029 蛛网膜下腔出血「尚缺头颅CT平扫及腰穿脑脊液分析确认」、C044 急性化脓性关节炎「考虑…可能；但关节液未查」、
 * C080 急性风湿热、C094 药物性心动过缓，独立复核都判「依据说可能、病名写确诊」）。依据是病名定稿后按这个病名写的，它说没确立就是本系统自己的结论，
 * 不再另问；缺的是病因、部位、分型、程度这一层（MISSING_FOR_SUBLEVEL 同一判据）的不算。病名已带待查、病历写明既往已确诊的不动。
 */
/** 依据句同时写着这个病可凭临床诊断（「临床可诊断」「依据临床表现可临床诊断」「诊断成立」「符合…诊断标准」）。 */
export { basisSaysNameNotEstablished } from "./recorded-test-claims";
export function withNameMatchingBasisCertainty(westernContent: string, recordText: string): string {
  try {
    const root = record(JSON.parse(westernContent));
    const western = record(root?.westernDiagnosis);
    const primary = record(western?.primary);
    const name = text(primary?.name);
    const basis = text(primary?.clinicalRationale);
    if (!name || !primary || !western || !root) return westernContent;
    // 用的是模型原句时同样去掉讲病历本身的分句（「但病历未记录咽痛、流涕等伴随症状」）；去完太短就不动。
    const tidied = tidiedWesternBasisText(basis, basisCertainty(name));
    const settled = settleWesternDiagnosisBasis(name, compact(tidied).length >= 30 ? tidied : basis, recordText);
    if (settled.name === name && settled.basis === basis) return westernContent;
    // 这里只改变同一病名的确定度，不是另选疾病；不能把恢复确定的在治慢病又列成自身鉴别。
    primary.name = settled.name;
    primary.clinicalRationale = settled.basis;
    if (Array.isArray(primary.supportingFacts)) primary.supportingFacts = primary.supportingFacts.map((fact) => fact === basis ? settled.basis : fact);
    if (Array.isArray(western.candidates)) western.candidates = western.candidates.map((candidate, index) => {
      const row = record(candidate);
      return row && (index === 0 || row.name === name) ? { ...row, name: settled.name } : candidate;
    });
    return JSON.stringify(root);
  } catch {
    return westernContent;
  }
}

/**
 * 依据自己说还没确立、病名却写成确诊名时，病名改为「X待查」（第四十二轮；线上盲评 new40：依据写「病程未满6个月，尚不能确诊」，病名仍是
 * 功能性消化不良；「尚缺脑脊液检查…确立诊断」，病名仍是化脓性脑膜炎伴脓毒性休克；40 年前治过、这次没有病原学，病名写丝虫病）。
 * 依据与病名是两步各下各的结论；这里让依据提纲里的 established 管住病名：
 *  · 提纲答 no，另一家（qwen3.8-flash）对这一条再答一次「尚不能确立」，两家一致才改；
 *  · 病名已带待查/待排/可能/疑似、病历写明既往已确诊（recordStatesWesternDiagnosis）、要点表注明可凭临床诊断且没有病程门槛的，不问；
 *  · 改法走病名核对 D 类同一条路（applyWesternNameCorrection：候选首位改名，推理说明「符合X」改「考虑X可能」）。
 * 任一步失败按已确立处理（原样交付）。开关：CDSS_WESTERN_ESTABLISHMENT_CHECK=false。
 */
export function westernEstablishmentCheckEnabled(): boolean {
  return process.env.CDSS_WESTERN_ESTABLISHMENT_CHECK !== "false";
}

const ESTABLISHMENT_SYSTEM = `判断一个西医诊断名本身按病历现有信息是否还不能确立。给你 name（诊断名）、criteria（该病的诊断要点，可能为空）、record（病历）、claim（写依据时给出的理由）。
只看诊断名本身，不看病因、病原、分型、部位、严重程度或并发症。答 confirmed=true（尚不能确立）只限三种：确诊这个病名必须依赖病历里没有的检查（病原学、脑脊液、影像、内镜、病理、心电图与心肌标志物、规范血糖检测等）；必须满足的病程门槛病历未满足；它是须先排除器质性疾病才能下的排除性诊断（功能性疾病、神经症一类）。
以下答 confirmed=false：门诊按公认标准凭症状、体征与常规化验即可临床诊断的病（以症状、体征或病程定义的症状性、综合征性诊断，常见急性感染与急症的临床诊断），即使还要查病因、病原、部位或排除并发症；病历写明既往已确诊；病历已有确诊必需的检查结果。claim 里写「需排除…」「明确病因」「评估严重程度」不等于病名不能确立。
先写 why（≤40字，说清缺的是确诊这个病名必需的哪一项，或为什么已确立），再写 confirmed。只输出 JSON：{"why":"","confirmed":false}`;

const EMERGENCY_NAME_STEMS = (emergencyDiagnosisNames as { names: Array<{ stem: string }> }).names.map((item) => item.stem);
const ESTABLISHMENT_WORDS = establishmentCheckSource as { courseReasonWords: string[]; exclusionDiagnosisWords: string[] };
/**
 * 只有这几类病名才问「是否尚未确立」（离线 173 例：不加这一层时，提名与复核一致把凭临床即可诊断的病也降成待查，
 * 如短期失眠、急性鼻窦炎、典型症状加空腹血糖 9.8 的 2 型糖尿病）：
 *  · 要点表写明确诊须靠某些检查（clinicallyDiagnosable=false），且病历里这些检查一项结果都没有；
 *  · 要点表有病程门槛，且依据给的理由说的正是病程；
 *  · 急危重病名表里的病（脑膜炎、蛛网膜下腔出血、急性冠脉综合征、异位妊娠…，确诊都靠检查）；
 *  · 排除性诊断（功能性、神经症一类）。
 */
export function establishmentQuestionable(name: string, entry: ReturnType<typeof westernBasisCriteriaEntry>, level: string, recordText: string): boolean {
  if (entry && entry.clinicallyDiagnosable === false) {
    // 一条要点常列几种可选检查（「空腹血糖、OGTT 2小时血糖、随机血糖或糖化血红蛋白（达到诊断切点）」）：逐项拆开认。
    const tests = entry.requiredTests.flatMap((test) => test.replace(/[（(][^）)]*[）)]/gu, "").split(/[、，,；;或及和]/u)).map((item) => item.trim()).filter((item) => item.length >= 2);
    return !tests.some((test) => recordHasTestResultFor(test, recordText));
  }
  if (entry?.durationThreshold) return ESTABLISHMENT_WORDS.courseReasonWords.some((word) => level.includes(word));
  if (EMERGENCY_NAME_STEMS.some((stem) => name.includes(stem))) return true;
  return ESTABLISHMENT_WORDS.exclusionDiagnosisWords.some((word) => name.includes(word));
}

export async function withEstablishmentDowngrade(
  westernContent: string,
  name: string,
  proposal: WesternBasisProposal,
  context: Pick<WesternBasisApplyContext, "recordText" | "establishmentConfirm">,
  signal?: AbortSignal,
): Promise<string> {
  if (westernBasisCriteriaEntry(name)) return withNameMatchingBasisCertainty(westernContent, context.recordText);
  if (!westernEstablishmentCheckEnabled() || proposal.established !== "no") return westernContent;
  const current = westernPrimaryOf(westernContent);
  if (!current || compact(current.name) !== compact(name)) return westernContent;
  // 已带待查/待排/可能（westernNameCore 去得掉的写法）、疑似或症状级名称的不问。
  if (westernNameCore(name) !== compact(name) || /^疑似|症状$/u.test(compact(name))) return westernContent;
  if (recordStatesWesternDiagnosis(name, context.recordText)) return westernContent;
  const entry = westernBasisCriteriaEntry(name);
  if (!establishmentQuestionable(name, entry, proposal.level, context.recordText)) return westernContent;
  const messages = [
    { role: "system" as const, content: ESTABLISHMENT_SYSTEM },
    { role: "user" as const, content: JSON.stringify({
      name,
      criteria: entry ? { clinicallyDiagnosable: entry.clinicallyDiagnosable, requiredTests: entry.requiredTests, durationThreshold: entry.durationThreshold } : null,
      record: context.recordText.slice(0, 3_000),
      claim: proposal.level,
    }) },
  ];
  const confirm = context.establishmentConfirm || ((request: typeof messages, abort?: AbortSignal) => crossVendorConfirm("western_establishment", "diagnose", request, { maxTokens: 160, timeoutMs: TIMEOUT_MS }, abort));
  const confirmed = await confirm(messages, signal).catch(() => undefined);
  console.info("[tcm-cdss:telemetry] western_establishment_check", { proposed: "no", confirmed: confirmed ?? null });
  if (confirmed !== true) return westernContent;
  return applyWesternNameCorrection(westernContent, { supportedName: `${name}待查`, quote: "", reason: proposal.level, type: "D" });
}

/** 两稿取一：旧稿是模型原句，新稿是单独写的依据。软原因之外还有任何一条硬核对不过就不比。 */
async function pickWesternBasisDraft(
  westernContent: string,
  name: string,
  proposal: WesternBasisProposal,
  basisContext: WesternBasisContext,
  signal?: AbortSignal,
): Promise<boolean> {
  if (decisionRole("western_basis_pick") === "off") return false;
  if (westernBasisIssue(proposal, { ...basisContext, name }, WESTERN_BASIS_SOFT_ISSUES)) return false;
  let previous = "";
  try { previous = text(record(record(record(JSON.parse(westernContent))?.westernDiagnosis)?.primary)?.clinicalRationale); } catch { return false; }
  return pickNewDraft({
    point: "western_basis_pick",
    facts: { 西医诊断: name, 病历: basisContext.recordText },
    oldDraft: previous, newDraft: proposal.text.replace(/\s+/gu, " ").trim(),
  }, "diagnose", signal);
}

async function withAuthoredBasisText(
  westernContent: string,
  primary: { name: string; listed: string[] },
  authored: AuthoredWesternBasis,
  context: WesternBasisApplyContext,
  reused: boolean,
  signal?: AbortSignal,
): Promise<string> {
  const entry = westernBasisCriteriaEntry(primary.name);
  const proposed = { ...authored.proposal, text: tidiedWesternBasisText(authored.proposal.text, basisCertainty(primary.name, authored.proposal.established === "yes")) };
  authored = { ...authored, proposal: proposed };
  if (proposed.hypotheses) {
    const supported = new Set(proposed.hypotheses.filter(item => {
      const criteria = westernBasisCriteriaEntry(item.name);
      return primary.listed.includes(item.name) && item.quote.length >= 2 && quoteAffirmedInRecord(item.quote, context.recordText) &&
        item.point && (!criteria || criteria.definingFeatures.includes(item.point));
    }).map(item => item.name));
    const reviewed = proposed.text.replace(/(^|[。；，,])考虑([^，,；。]{2,60}?)可能([，,；。]|$)/gu, (whole, before: string, list: string, after: string) => {
      const names = list.split("、");
      const kept = names.filter(name => name === westernNameCore(primary.name) || supported.has(name));
      return kept.length === names.length ? whole : kept.length ? `${before}考虑${kept.join("、")}可能${after}` : before && /[。；]/u.test(after) ? after : before;
    }).replace(/[，,；]$/u, "。");
    authored = { ...authored, proposal: { ...proposed, text: reviewed } };
  }
  const proof = authored.proposal.establishmentQuote;
  const core = westernNameCore(primary.name);
  const basisContext = { name: core, recordText: context.recordText, listedNames: primary.listed, criteria: entry };
  let confirmed = core !== primary.name && authored.proposal.established === "yes" && proof && proof.length >= 4 &&
    !symptomLevelWesternName(core) && alignQuoteToSource(proof, context.recordText, {
      excludedAt: (source, at) => recordMentionPolarityAt(source, at) !== "affirmed",
    }) && groundedWesternBasisItems(authored.proposal, basisContext).criteria.some(item => item.quote === proof) &&
    !westernCriteriaCertainty(core, context.recordText)?.pending;
  const issue = westernBasisIssue(authored.proposal, { ...basisContext, name: confirmed ? core : primary.name });
  console.info("[tcm-cdss:telemetry] western_basis_authoring", { accepted: !issue, reason: issue || null, criteriaTable: Boolean(entry), reusedDraft: reused });
  // 只因软原因被拒时两稿取一；选中的新稿不顺带升级病名确定度（确定度仍按现行路径）。
  const picked = Boolean(issue) && await pickWesternBasisDraft(westernContent, primary.name, authored.proposal, basisContext, signal);
  if (issue && !picked) return westernContent;
  if (picked) confirmed = false;
  try {
    const root = record(JSON.parse(westernContent));
    const western = record(root?.westernDiagnosis);
    const target = record(western?.primary);
    if (!root || !target) return westernContent;
    if (confirmed) {
      target.name = core;
      if (Array.isArray(western?.candidates)) western.candidates = western.candidates.map((item, index) =>
        record(item) && (index === 0 || record(item)?.name === primary.name) ? { ...record(item), name: core } : item);
    }
    target.clinicalRationale = authored.proposal.text.replace(/\s+/gu, " ").trim();
    const replaced = JSON.stringify(root);
    if (!context.claimRecordText) return replaced;
    // 新写的这一句再过一遍本例说法核对（与西医半其余字段同一套：两次核对 + 复核，删最小单位）：盲评里新依据的硬伤多是
    // 把要点表原文或常识当成本例所见（「肺部无异常体征」而病历无肺部查体）。只核对这一句，其余字段收口前已核对过。
    const onlyBasis = JSON.stringify({ westernDiagnosis: { primary: { clinicalRationale: target.clinicalRationale } } });
    const check = context.claimCheck || ((content: string, recordText: string, abort?: AbortSignal) => decidePatientClaimRemovals(content, { recordText }, "western", abort));
    const removals = await check(onlyBasis, context.claimRecordText, signal);
    if (removals.length === 0) return replaced;
    // 被事实核对撤掉的证据也不能用于提升确定程度。
    if (target.name !== primary.name) return westernContent;
    const cleaned = applyPatientClaimRemovalsToContent(replaced, "western", removals, context.claimRecordText);
    const after = text(record(record(record(JSON.parse(cleaned))?.westernDiagnosis)?.primary)?.clinicalRationale);
    console.info("[tcm-cdss:telemetry] western_basis_claim_check", { removals: removals.length, kept: compact(after).length >= 30 });
    return compact(after).length >= 30 ? cleaned : westernContent;
  } catch {
    return westernContent;
  }
}
