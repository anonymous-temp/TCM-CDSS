// 古籍录文的转写订正（第七十四轮）。表在 src/data/classical-text-transcription-fixes.source.json：本机古籍语料繁转简时按
// OpenCC 台湾/香港词组表做了词语替换（「脚气」→「香港脚」），归一病名时再被国标别名当成「脚湿气」（足癣）。
//
// 凡由古籍语料生成数据的路径都用这一个函数订正，不各写一份：流派条目库生成器（scripts/lineage-entries/normalize.mjs）、
// 原典证据索引生成器与它的全量扫描对照（tcm-classic-evidence.server.ts）。方剂目录生成器是 Python（build-tcm-governance-tables.py），
// 读同一张表。原始语料与现代标准数据不改。
import fixTable from "../data/classical-text-transcription-fixes.source.json" with { type: "json" };

const fixes: ReadonlyArray<{ wrong: string; right: string }> = fixTable.fixes;

export function fixClassicalTranscription<T>(text: T): T {
  if (typeof text !== "string") return text;
  return fixes.reduce((value, { wrong, right }) => value.split(wrong).join(right), text as string) as T;
}

/** 古籍证据记录的订正视图：摘录、方名、出处与篇名。 */
export function classicRecordWithTranscriptionFixes<T extends { text: string; formulas?: readonly string[]; citation?: unknown; chapter?: unknown }>(record: T): T {
  return {
    ...record,
    text: fixClassicalTranscription(record.text),
    ...(Array.isArray(record.formulas) ? { formulas: record.formulas.map((formula) => fixClassicalTranscription(formula)) } : {}),
    ...(typeof record.citation === "string" ? { citation: fixClassicalTranscription(record.citation) } : {}),
    ...(typeof record.chapter === "string" ? { chapter: fixClassicalTranscription(record.chapter) } : {}),
  };
}
