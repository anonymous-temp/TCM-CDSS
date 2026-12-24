import repairsJson from "../data/formula-source-title-repairs.source.json" with { type: "json" };

/** 出处里的书名号：连打两遍的收成一个，已登记的转写错字按表改（表外的字符串原样返回）。读出处的地方都经这里（第一一六轮）。 */
const REPAIRS = new Map(repairsJson.repairs.map((row) => [row.from, row.to]));
export function repairedBookTitleMarks(source: string): string {
  const collapsed = source.replace(/《{2,}/gu, "《").replace(/》{2,}/gu, "》");
  return REPAIRS.get(collapsed) ?? collapsed;
}
