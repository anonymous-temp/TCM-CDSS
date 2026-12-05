import type { CaseState } from "./diagnosis-types";
import { classifyBlanketAnswer } from "./clinical-vocabulary";
import { clinicalClausePolarity } from "./clinical-polarity";
import {
  negationGroundingEquivalents, recordedFindingReading, trustedInputText, withoutFamilyHistoryFields,
} from "./diagnosis-safety";
import { JINGFANG_GENERIC_SYMPTOMS } from "./jingfang-patterns";
import { modificationConditionTonguePulseConflict } from "./tcm-textbook-syndromes";
import type { LineageEntryPick, LineageEntryPosition } from "./lineage-entry-types";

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

export function lineageSignIsGeneric(sign: string): boolean {
  return negationGroundingEquivalents(lineageSignPolarity(sign).term)
    .some((term) => JINGFANG_GENERIC_SYMPTOMS.has(term));
}

function formatPosition(position: LineageEntryPosition): string {
  const conditions = [...lineagePositionSigns(position), ...position.neg.map((term) => `无${term}`)];
  return [
    `《${position.book}》${position.sec}「${position.quote}」`,
    `白话：${position.says}`,
    conditions.length ? `成立表现：${conditions.join("、")}` : "",
    position.except.length ? `例外：${position.except.join("、")}` : "",
  ].filter(Boolean).join("\n");
}

export function formatLineageEntryCandidates(picks: readonly LineageEntryPick[] = [], lineageLabel: string): string {
  if (!picks.length) return "";
  return [
    "【所选流派的原著依据】",
    lineageLabel,
    ...picks.map(({ label, entry, relation, matched, conflicts, positions }) => [
      `${label} ${entry.title}（${relationLabel[relation]}）`,
      entry.formulas.map(({ name, book }) => book ? `${name}（《${book}》）` : name).join("、"),
      ...positions.flatMap((n) => entry.positions.find((position) => position.n === n) ?? []).map(formatPosition),
      ...matched.map(({ sign, recordQuote }) => `本例相符之处：${sign}，病历记「${recordQuote}」。`),
      ...conflicts.map(({ sign, recordQuote }) => `本例相反之处：${sign}，病历记「${recordQuote}」。`),
    ].filter(Boolean).join("\n")),
    // 「本例相符」≠ 流派适配（第七十三轮试跑：扶阳书里也论阳证实热用清下，实热病例因此拿到「本例相符」的承气类条目，
    // 24 例不适配病例里 15 例有相符条目）。适配与否仍按流派卡的适用界限判，相符条目只是该派原著对本例的论述。
    "先据以上条目判断流派适配。「本例相符」只说明该派原著论及这组表现，不等于该派适配，适配与否按上方流派卡的适用范围与慎用界限判断：相符条目的治法正是该派主张的方向时，写适配或部分适配，辨证视角句点出所据的书和要点；相符条目是该派原著对其适用范围之外病证的处置（该派自己也认为此时不用本派之法）时，写不适配或部分适配，可引该条说明该派对这类病证的看法，并按常规辨证处理；只有依据不足或表现相反的条目时，写部分适配或不适配，并说明尚缺或相反的表现。",
    "有「本例相符」的方证且与本例主证一致时，按条目原样写方名；其余按原选方规则。仅可引用上列原著引文，不得补写条文。",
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
