/**
 * 装了心脏起搏器、植入式除颤器（ICD）或心脏再同步装置（CRT）的病人不出电、磁类中医外治操作（2026-12-22 第一一四轮）。
 *
 * 为什么：针刺、耳穴卡的操作正文来自教材，里面写着「可加电针」「用电针疏密波刺激」，此前没有任何起搏器规则（真实病例：
 * 72 岁，8 年前植入起搏器，卡片仍写「可加电针」）。《刺法灸法学》《针灸学》均写明安装心脏起搏器者禁用电针（原文与行号见数据文件）。
 *
 * 识别只认病历肯定写着本人已植入：否认、他人、未问及走安全层同一套语境判定（recordMentionPolarityAt），不另写否定判断；
 * 建议植入、植入指征、未植入、已取出是「装置不在体内」，按数据文件里的句式排除。
 */
import data from "../data/implanted-cardiac-device.source.json" with { type: "json" };
import { clauseLocalMentionPolarityAt, recordMentionPolarityAt, trustedInputText } from "./diagnosis-safety";
import type { CaseState } from "./diagnosis-types";

const re = (source: string, flags = "u") => new RegExp(source, flags);
const DEVICE = re(data.devicePattern, "gu");
const CONTEXT_REQUIRED = re(data.contextRequiredPattern);
const IMPLANT_CONTEXT = re(data.implantContextPattern);
const NON_CARDIAC_PREFIX = re(data.nonCardiacPrefixPattern);
const PLANNED = data.plannedPatterns.map((source) => re(source));
const NOT_IMPLANTED = data.notImplantedPatterns.map((source) => re(source));
const TEMPORARY = re(data.temporaryPattern);
const REMOVED = re(data.removedPattern);
const FORM_NEGATIVE = re(data.formNegativePattern);
const OWN_POSITIVE = re(data.ownPositivePattern);
const ENERGY = re(data.energyTerms);
const WAVE = re(data.waveTerms);
const ELECTRIC_PARAMETER_SENTENCE = re(data.electricParameterSentence);
const PARAMETER = re(data.parameterTerms);
const PROHIBITION = re(data.prohibitionTerms);
const METHOD_ONLY_CLAUSE = re(data.methodOnlyClauseStart);
const SELECTION_CLAUSE = re(data.selectionClause);
const NEEDLING_WORDS = re(data.needlingWords);
const ITEM_AFTER_SEPARATOR = re(`(?:、|或|及|和|与)${data.energyItem}(?=$|[、或及和与等，,]|${data.itemSuffixes})`, "gu");
const ITEM_BEFORE_SEPARATOR = re(`(^|${data.itemVerbs})${data.energyItem}(?:、|或|及|和|与)`, "gu");
const LEADING_CONNECTIVE = re(data.leadingConnectivePattern);
const ITEM_VERB_ONLY = re(`^(?:或|亦|也|并)?(?:${data.itemVerbs})*$`);

export const PACEMAKER_ELECTRIC_PRECAUTION: string = data.pacemakerPrecaution;

/** 句子边界（。；;换行）与分句边界（另加逗号）内含 index 的那一段。 */
function segmentAt(line: string, index: number, separators: RegExp): { text: string; start: number } {
  let start = index;
  while (start > 0 && !separators.test(line[start - 1])) start -= 1;
  let end = index;
  while (end < line.length && !separators.test(line[end])) end += 1;
  return { text: line.slice(start, end), start };
}

function deviceAffirmedInLine(line: string): boolean {
  for (const match of line.matchAll(DEVICE)) {
    const at = match.index ?? 0;
    const clause = segmentAt(line, at, /[，,。；;]/u);
    if (NON_CARDIAC_PREFIX.test(clause.text.slice(0, at - clause.start))) continue;
    if (CONTEXT_REQUIRED.test(match[0]) && !IMPLANT_CONTEXT.test(clause.text)) continue;
    if (PLANNED.some((pattern) => pattern.test(clause.text)) || NOT_IMPLANTED.some((pattern) => pattern.test(clause.text))) continue;
    if (TEMPORARY.test(clause.text) && REMOVED.test(segmentAt(line, at, /[。；;]/u).text)) continue;
    // 表单式「起搏器植入史：无」：否定在冒号后面。
    if (FORM_NEGATIVE.test(line.slice(at + match[0].length))) continue;
    const polarity = recordMentionPolarityAt(line, at);
    if (polarity === "affirmed") return true;
    // 「无发热，起搏器植入术后」这类：整句读法把前一分句的否认串到本分句；本分句自己写着装置在体内时按分句读。
    if (polarity === "negated" && clauseLocalMentionPolarityAt(line, at) === "affirmed" && OWN_POSITIVE.test(clause.text)) return true;
  }
  return false;
}

/** 病历文本里肯定写着本人已植入心脏起搏器、植入式除颤器或心脏再同步装置。 */
export function implantedCardiacDeviceInText(text: string): boolean {
  return String(text || "").normalize("NFKC").split("\n").some(deviceAffirmedInLine);
}

/** 取权威输入（不含家族史栏）判断。 */
export function implantedCardiacDeviceRecorded(state: CaseState): boolean {
  return implantedCardiacDeviceInText(trustedInputText(state, []));
}

/** 一个分句里只摘掉并列项里的电、磁项（「可用电针、温针灸」→「可用温针灸」）；摘不干净的返回 undefined。 */
function prunedClause(clause: string): string | undefined {
  const pruned = clause.replace(ITEM_AFTER_SEPARATOR, "").replace(ITEM_BEFORE_SEPARATOR, "$1");
  if (pruned === clause || ENERGY.test(pruned) || ITEM_VERB_ONLY.test(pruned)) return undefined;
  return pruned;
}

/** 去掉电针、电刺激、脉冲、低中高频、短波微波、离子导入、磁疗磁珠等操作分句；禁忌说明（「禁用电针」）原样保留。读不成句的整句去。 */
export function withoutEnergyOperations(text: string): string {
  if (!text || !(ENERGY.test(text) || WAVE.test(text) || ELECTRIC_PARAMETER_SENTENCE.test(text))) return text;
  // 括注里只是点名电针的（「针灸（尤其是电针）对肾绞痛…」），去括注即可。
  const unbracketed = text.replace(/[（(][^（）()]*[）)]/gu, (group) => ENERGY.test(group) && !PROHIBITION.test(group) ? "" : group);
  return unbracketed.split(/(?<=[。；;])/u).map((sentence) => {
    // 讲正负极、电流强度的整句是电刺激的参数（「（1）电针法 …。选用疏波，正极在上，负极在下，…留针20分钟」），连同里面的留针时间一起去。
    if (ELECTRIC_PARAMETER_SENTENCE.test(sentence) && !PROHIBITION.test(sentence)) return "";
    if (!(ENERGY.test(sentence) || WAVE.test(sentence))) return sentence;
    const ending = sentence.match(/[。；;]\s*$/u)?.[0]?.trim() || "";
    const clauses = sentence.replace(/[。；;]\s*$/u, "").split(/[，,]/u).filter((clause) => clause.trim());
    const kept: string[] = [];
    let removedPrevious = false;
    for (const clause of clauses) {
      if (PROHIBITION.test(clause)) { kept.push(clause); removedPrevious = false; continue; }
      if (ENERGY.test(clause) || WAVE.test(clause)) {
        const pruned = prunedClause(clause);
        if (pruned !== undefined && !WAVE.test(pruned)) { kept.push(pruned); removedPrevious = false; continue; }
        removedPrevious = true;
        // 「各选2个穴位，采用电针治疗」：选穴只为这个做法服务，做法去掉后留下的是半句。
        const previous = kept.at(-1);
        if (previous && METHOD_ONLY_CLAUSE.test(clause.trim()) && SELECTION_CLAUSE.test(previous) && !NEEDLING_WORDS.test(previous)) kept.pop();
        continue;
      }
      // 紧跟在去掉的电刺激后面的参数（通电时间、频率、波形）一并去掉。
      if (removedPrevious && PARAMETER.test(clause)) continue;
      removedPrevious = false;
      kept.push(clause);
    }
    if (kept.length === 0) return "";
    // 前面的分句去掉后，开头不能是「或…」「亦…」。
    kept[0] = kept[0].replace(LEADING_CONNECTIVE, "");
    return `${kept.join("，")}${ending}`;
  }).join("");
}

type OperationCard = { treatmentContent?: unknown; techniqueBoundary?: unknown; scheduleSuggestion?: unknown };

/**
 * 卡片去掉电、磁类操作。changed=有内容被去掉；card 为 undefined 表示整张卡只有这类操作、不出。
 */
export function withoutEnergyOperationsFromCard<T extends OperationCard>(card: T): { card: T | undefined; changed: boolean } {
  const fields = ["treatmentContent", "techniqueBoundary", "scheduleSuggestion"] as const;
  const next: Record<string, unknown> = { ...card };
  let changed = false;
  for (const field of fields) {
    const value = card[field];
    if (typeof value !== "string") continue;
    const cleaned = withoutEnergyOperations(value);
    if (cleaned !== value) { next[field] = cleaned; changed = true; }
  }
  const content = typeof next.treatmentContent === "string" ? next.treatmentContent : "";
  // 只剩「随证加减（X）：」这类空标签也算没有内容。
  if (typeof card.treatmentContent === "string" && card.treatmentContent.trim() &&
    !content.replace(/[^。；;：:]{0,24}[：:]/gu, "").match(/[一-鿿]/u)) return { card: undefined, changed: true };
  return { card: next as T, changed };
}
