import therapyClaimsSource from "../data/herb-therapy-claims.source.json" with { type: "json" };
import triggerPolicy from "../data/tcm-modification-trigger-policy.source.json" with { type: "json" };
import { applicableFunction, herbFunctionSourceClauses, preciseHerbSourceName, selectGroundedHerbFunction, type HerbFunctionPatient } from "./herb-function-display-source";
import { herbIndicationText } from "./herb-indication";
import { boundedStringMemo } from "./pure-memo";
import { herbFunctionKnowledgeForDisplay } from "./tcm-knowledge";
import textbookJson from "../data/tcm-herb-textbook-references.json" with { type: "json" };

/**
 * 加减「理由」不拿整张方的治法充当单味药的功效（第一一七轮；点名类扫描 53：山药「益气固表」、白茅根「清泄肝火」）。
 *
 * 原有底线按方向大类核：山药库里有「益气」，「固表」与「益气」同在一类就跟着过了；「清泄肝火」不在任何一类里，也不核对脏腑。
 * 这里只看一种情形：理由里的说法，本案治法里也有，而这味药自己的教材功效、主治、知识库功效里没有。
 * 药自己的功效说法、治法里没写的说法都不动；教材查不到这味药时无从核对，也不动。
 */
type TherapyClaim = { claims: readonly string[]; support: readonly string[] };
const THERAPY_CLAIMS = therapyClaimsSource.claims as readonly TherapyClaim[];

const ownFunctionText = boundedStringMemo((herb: string): string => herbFunctionSourceClauses(herb).length === 0 ? ""
  : [...herbFunctionSourceClauses(herb).map((source) => source.text), herbFunctionKnowledgeForDisplay(herb), herbIndicationText(herb) || ""].filter(Boolean).join("；"));

/** 《中药学》药性里的归经（「归心、肝、肾经」）。 */
const TEXTBOOK = (textbookJson as unknown as { herbs: Record<string, { property?: string; parent?: string }> }).herbs;
function channelText(herb: string): string {
  const entry = TEXTBOOK[preciseHerbSourceName(herb) || herb];
  return /归([^。；]*)经/u.exec(entry?.property || (entry?.parent && TEXTBOOK[entry.parent]?.property) || "")?.[1] || "";
}

const includesAny = (text: string, terms: readonly string[]): boolean => terms.some((term) => text.includes(term));

/** 清泻某脏之火（清泄肝火、泻肝、胃热）里的脏腑。 */
const HEAT_ORGANS = /[清泻泄凉][泻泄解]?([肝胆心胃肺肾肠])|([肝胆心胃肺肾肠])经?[郁积伏实]?[火热]/gu;
/** 补益某脏（滋补肝肾、补肺、温肾）里的脏腑；养心、健脾、益胃由说法表核。 */
const TONIC_ORGANS = /[滋补益温]{1,2}([肝肺肾]{1,2})/gu;
const organsIn = (text: string, pattern: RegExp): Set<string> =>
  new Set([...text.matchAll(pattern)].flatMap((match) => [...(match[1] || match[2] || "")]));

/** 清某脏之火：功效里写到该脏的火热，或本就清热而归该经（牡丹皮清热凉血、归肝经）；补某脏：功效里写到该脏的虚或补。 */
function organSupported(herb: string, own: string, organ: string, heat: boolean): boolean {
  return heat ? (channelText(herb).includes(organ) && /[清泻凉]/u.test(own)) || new RegExp(`[清泻泄凉][^；，。、]{0,3}${organ}|${organ}[^；，。]{0,6}[火热]`, "u").test(own)
    : new RegExp(`[补滋益养温润敛][^；，。]{0,3}${organ}|${organ}[^；，。]{0,3}[虚亏阴阳精]`, "u").test(own);
}

/** 这一项说法是从本案治法搬来、而这味药自己没有的。 */
export function therapyClaimBorrowed(herbName: string, claim: string, therapy: string): boolean {
  const own = ownFunctionText(herbName.trim());
  if (!own || !claim || !therapy || own.includes(claim)) return false;
  if (THERAPY_CLAIMS.some((group) => includesAny(claim, group.claims) && includesAny(therapy, group.claims) && !includesAny(own, group.support))) return true;
  return ([[HEAT_ORGANS, true], [TONIC_ORGANS, false]] as const).some(([pattern, heat]) => {
    const inTherapy = organsIn(therapy, pattern);
    return [...organsIn(claim, pattern)].some((organ) => inTherapy.has(organ) && !organSupported(herbName.trim(), own, organ, heat));
  });
}

/** 说程度变化的词（下降、加重…）：配教材功效时不算条件里的字。 */
const DEGREE_CHANGE = new RegExp(triggerPolicy.degreeChangeWords.join("|"), "gu");

/**
 * 针对这个条件的一条教材原句：条件里的字在哪一条里出现得最多（「动则易汗」对「固表止汗」），只有一条领先时用它；
 * 否则按条件选与它相关的一条；都没有时返回空串。
 * 说程度、时间的词不算（「记忆力下降」的「降」曾对上「化浊降脂」，第一一四轮盲评硬伤）；「胃气不降」的「降」照配「重镇降逆」。
 */
export function textbookClauseForTrigger(herbName: string, trigger: string, hint = "", patient?: HerbFunctionPatient): string {
  const condition = trigger.replace(/^本例已见/u, "").replace(DEGREE_CHANGE, "");
  const characters = new Set([...condition].filter((character) => /[\u4e00-\u9fff]/u.test(character) && !/[上下重轻多少大小高低不无有时后前伴见已力易则]/u.test(character)));
  const scored = herbFunctionSourceClauses(herbName).filter((source) => (!patient || applicableFunction(source.text, patient)) && !/^有(?:大|小)?毒$/u.test(source.text))
    .map((source) => ({ text: source.text, shared: new Set([...source.text].filter((character) => characters.has(character))).size }));
  const most = Math.max(0, ...scored.map((item) => item.shared));
  const leading = scored.filter((item) => item.shared === most);
  if (most > 0 && leading.length === 1) return leading[0].text;
  const selected = selectGroundedHerbFunction({ name: herbName, role: "", target: `${trigger}；${hint}`, therapy: "", patient });
  return selected.relevant ? selected.sources.filter((source) => !/^有(?:大|小)?毒$/u.test(source.text)).slice(0, 1).map((source) => source.text).join("") : "";
}

/** 理由里去掉搬来的治法说法（按「，、；」分项，整项去掉，不在句内抠字）；没有搬来的原样返回，一项不剩返回空串。 */
export function reasonWithoutBorrowedTherapy(herbName: string, reason: string, therapy: string): string {
  const items = reason.trim().replace(/[。.]+$/u, "").split(/([，,；;。、])/u);
  const kept: string[] = [];
  let dropped = false;
  for (let index = 0; index < items.length; index += 2) {
    if (therapyClaimBorrowed(herbName, items[index].trim(), therapy)) { dropped = true; continue; }
    if (items[index].trim()) kept.push(kept.length > 0 ? `${items[index - 1] || "，"}${items[index]}` : items[index]);
  }
  return dropped ? kept.join("") : reason;
}

/** 整项被去掉时，抽出原说法里这味药自己确实支持的部分词（「生地黄·滋阴补肾」里的「滋阴」），帮挑教材原句不落偏。 */
function supportedClaimHint(herbName: string, reason: string): string {
  const own = ownFunctionText(herbName.trim());
  if (!own || !reason) return "";
  return THERAPY_CLAIMS.flatMap((group) => {
    const matched = group.claims.find((term) => reason.includes(term));
    return matched && includesAny(own, group.support) ? [matched] : [];
  }).join("、");
}

/**
 * 一条加味写进交付面之前的理由：去掉搬来的治法说法；去光了就换成这味药针对这个条件的教材原句（保留原说法里该药支持的方向作线索），
 * 再没有对得上的，用它教材功效的第一条（总是这味药自己的功效，不是整张方的）。教材加减条目（kb_entry）的理由由调用方跳过。
 */
export function groundedModificationReason(input: { herbName: string; reason: string; trigger: string; therapy: string; patient?: HerbFunctionPatient }): string {
  if (!input.reason.trim()) return input.reason;
  const kept = reasonWithoutBorrowedTherapy(input.herbName, input.reason, input.therapy);
  if (kept) return kept;
  const hint = supportedClaimHint(input.herbName, input.reason);
  const first = herbFunctionSourceClauses(input.herbName).find((source) => applicableFunction(source.text, input.patient || {}) && !/^有(?:大|小)?毒$/u.test(source.text));
  return textbookClauseForTrigger(input.herbName, input.trigger, hint, input.patient) || first?.text || input.reason;
}
