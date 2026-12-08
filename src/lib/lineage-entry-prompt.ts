import type { CaseState } from "./diagnosis-types";
import { classifyBlanketAnswer } from "./clinical-vocabulary";
import { clinicalClausePolarity } from "./clinical-polarity";
import {
  negationGroundingEquivalents, recordedFindingReading, trustedInputText, withoutFamilyHistoryFields,
} from "./diagnosis-safety";
import { JINGFANG_GENERIC_SYMPTOMS } from "./jingfang-patterns";
import { modificationConditionTonguePulseConflict } from "./tcm-textbook-syndromes";
import type { LineageEntryPick, LineageEntryPosition } from "./lineage-entry-types";
import recallLexicon from "../data/lineage-entry-recall-lexicon.source.json" with { type: "json" };

const relationLabel = {
  direct: "本例相符",
  general: "方向相合、依据不足",
  mismatch: "本例有相反表现",
} as const;

export function lineagePositionSigns(position: LineageEntryPosition): string[] {
  return [...new Set([...position.signs, ...position.when])];
}

// 原著有时把「无汗」「不渴」本身列作辨识表现。
export function lineageSignPolarity(sign: string): { term: string; negative: boolean } {
  if (clinicalClausePolarity(sign) !== "negative") return { term: sign, negative: false };
  // 顺着现有总括否定词表切出表现，古籍常见的单字「不」沿用同一肯否判读。
  const length = [3, 2, 1].find((size) => size < sign.length && (
    classifyBlanketAnswer(sign.slice(0, size)) === "negation" || (size === 1 && sign.startsWith("不"))
  ));
  return length ? { term: sign.slice(length), negative: true } : { term: sign, negative: false };
}

/**
 * 「原文明说没有的表现」（position.neg）统一成正面写法：条文写「无汗」「不恶寒」「阳明证不见」「无外感可据」，
 * 这里取「汗」「恶寒」「阳明证」「外感」。运行时把 neg 当「病历有此表现则此条不成立」用，展示时前加「无」；
 * 第七十三轮的库里七八成存的是带否定词的写法，展示成「无无汗」，否决条件也读反了（第七十四轮独立审查）。
 */
const suffixPattern = (words: readonly string[]) => new RegExp(`(?:${words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")).join("|")})$`, "u");
const NEGATIVE_TERM_EVIDENTIAL_SUFFIX = suffixPattern(recallLexicon.negativeTermEvidentialSuffixes);
const NEGATIVE_TERM_POSTPOSED_NEGATION = suffixPattern(recallLexicon.negativeTermPostposedNegations);

export function lineageNegativeTerm(item: string): string {
  const trimmed = item.trim().replace(NEGATIVE_TERM_EVIDENTIAL_SUFFIX, "");
  const { term, negative } = lineageSignPolarity(trimmed);
  const base = negative ? term : trimmed;
  return base.replace(NEGATIVE_TERM_POSTPOSED_NEGATION, "").trim() || base;
}

export function lineageSignIsGeneric(sign: string): boolean {
  return negationGroundingEquivalents(lineageSignPolarity(sign).term)
    .some((term) => JINGFANG_GENERIC_SYMPTOMS.has(term));
}

/**
 * 这条论断是谁说的、什么立场（第七十四轮独立审查：说话者与立场此前从不给模型看，转引他书、注家按语、驳论都像该派原话）。
 * 本文与自注不标；注家按语、转引写明；驳论（role 相反：本派书里驳斥他说的话，或他家驳斥本派的书）标明不是该派主张。
 */
export function lineagePositionAttribution(position: Pick<LineageEntryPosition, "spk" | "role">): string {
  const speaker = String(position.spk || "").trim();
  const labels: string[] = [];
  if (speaker && speaker !== "本文" && speaker !== "自注") labels.push(speaker.startsWith("引") ? `${speaker.replace(/^引[：:]?/u, "转引")}` : speaker);
  if (position.role === "相反") labels.push("驳论，非该派主治依据");
  return labels.length ? `（${labels.join("；")}）` : "";
}

function formatPosition(position: LineageEntryPosition): string {
  const conditions = [...position.signs, ...position.neg.map((term) => `无${lineageNegativeTerm(term)}`)];
  return [
    `《${position.book}》${position.sec}${lineagePositionAttribution(position)}「${position.quote}」`,
    `白话：${position.says}`,
    position.when.length ? `前提：${position.when.join("、")}` : "",
    conditions.length ? `成立表现：${conditions.join("、")}` : "",
    position.except.length ? `例外：${position.except.join("、")}` : "",
  ].filter(Boolean).join("\n");
}

export function formatLineageEntryCandidates(picks: readonly LineageEntryPick[] = [], lineageLabel: string): string {
  if (!picks.length) return "";
  return [
    "【所选流派的原著依据】",
    lineageLabel,
    ...picks.map(({ label, entry, relation, matched, conflicts, positions, ownSchool, lensReadings, mainEvidence, viaDescription, treatsComplaint }) => [
      `${label} ${entry.title}（${relationLabel[relation]}${ownSchool ? "；本派方" : ""}${relation === "direct" && treatsComplaint ? "；所治即本例主诉" : ""}）`,
      entry.formulas.map(({ name, book }) => book ? `${name}（《${book}》）` : name).join("、"),
      ...positions.flatMap((n) => entry.positions.find((position) => position.n === n) ?? []).map(formatPosition),
      ...matched.filter(({ sign }) => relation !== "direct" || entry.positions.some((position) =>
        positions.includes(position.n) && position.signs.includes(sign)))
        .map(({ sign, recordQuote }) => `本例相符之处：${sign}，病历记「${recordQuote}」。`),
      ...(mainEvidence ? [`主病对应：${mainEvidence.sign}，病历记「${mainEvidence.recordQuote}」。`] : []),
      ...(viaDescription ?? []).filter(({ position }) => positions.includes(position)).flatMap(({ readings }) => readings.map((reading) => {
        const label = reading.kind === "disease" ? "病" : "证";
        return `据本派对「${reading.concept}」的${label}描述核对：${reading.matched.map(({ sign, recordQuote }) =>
          `病历「${recordQuote}」↔ 原著「${sign}」`).join("；")}（《${reading.book}》${reading.section ? `·${reading.section}` : ""}第${reading.line}行）。`;
      })),
      ...(lensReadings ?? []).filter(({ position }) => positions.includes(position)).slice(0, 3)
        .map(({ concept, book, line, matched, conflicts, supports }) => [
          `《${book}》第${line}行，辨识要点「${concept}」${supports ? "与本条方证相印证" : "供辨别"}。`,
          ...matched.map(({ sign, recordQuote }) => `已见${sign}「${recordQuote}」`),
          ...conflicts.map(({ sign, recordQuote }) => `相反：${sign}「${recordQuote}」`),
        ].join("；")),
      ...conflicts.map(({ sign, recordQuote }) => `本例相反之处：${sign}，病历记「${recordQuote}」。`),
    ].filter(Boolean).join("\n")),
    "先看本派哪一条主张能解释本次就诊的主症，再看所需的病程和四诊是否齐备。仅见相邻方证、可供鉴别，或古书明言此时不用本派治法，均写不适用。部分适用须写出一项本派已能解释的主病事实及仍缺的辨别表现。",
    // 第七十七轮：开发集 48 例适配病例里有 7 例，本派方已核对为「本例相符」，辨证仍写了教材代表方（滋肾丸、清暑益气汤、橘皮枳术丸、玉女煎、毓麟珠……）。
    // 医生既然选了流派，本派原著又有对得上本例的方证，就用它；教材方只在没有这样的条目、或该方与本例证候相反时用。
    "医生已选定该流派：判为适用或部分适用、且上列有「本例相符」的方证时，方向就写该条目的方（按条目原样写方名，可随证加减），不改用教材代表方；只有该方与本例证候的寒热虚实明显相反时才另选，并在流派说明里写明缘由。几条都相符时，先取标注「所治即本例主诉」的，再取标注「本派方」的（该派自创或核对过归属的方），而非该派书里转论的他家方。没有「本例相符」的方证时照常选方。标注「驳论」的原文是该派或他家驳斥的说法，不作选方依据。仅可引用上列原著引文，不得补写条文。",
  ].join("\n");
}

export function lineageQuestionHints(picks: readonly LineageEntryPick[], state: CaseState): string {
  const record = withoutFamilyHistoryFields(state, trustedInputText(state));
  const seen = new Set<string>();
  const hints: string[] = [];
  for (const pick of picks) {
    if (pick.relation !== "general") continue;
    const positions = pick.entry.positions.filter((position) => pick.positions.includes(position.n));
    for (const sign of new Set([...positions.flatMap(lineagePositionSigns), ...pick.entry.signs])) {
      const { term } = lineageSignPolarity(sign);
      const equivalents = negationGroundingEquivalents(term);
      if (term.length < 2 || equivalents.some((alias) => seen.has(alias))
        || lineageSignIsGeneric(sign) || recordedFindingReading(record, term) !== "absent"
        || equivalents.some((alias) => record.includes(alias)) || modificationConditionTonguePulseConflict(sign, record)) continue;
      equivalents.forEach((alias) => seen.add(alias));
      hints.push(sign);
      if (hints.length === 2) break;
    }
    if (hints.length === 2) break;
  }
  return hints.length ? `所选流派辨证还可了解：${hints.join("、")}（信息收益相近时优先）。` : "";
}

export type LineageFormulaAdvice = { formula: string; position: LineageEntryPosition };

export function formatLineageFormulaAdvice(advice: readonly LineageFormulaAdvice[], lineageLabel: string): string {
  if (!advice.length) return "";
  return [
    "【所选流派对本方的加减与宜忌（原著）】",
    lineageLabel,
    ...advice.map(({ formula, position }) => `${formula} · ${position.part}\n${formatPosition(position)}`),
    "加减只针对本例已有表现；与安全规则冲突时，以安全规则为准。",
  ].join("\n");
}
