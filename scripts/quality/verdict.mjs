// G4 只能累计完整的、针对同一输入和同一评审量表的判定。
import { readFileSync } from "node:fs";
export const RUBRIC = JSON.parse(readFileSync(new URL("g4-rubric.json", import.meta.url), "utf8"));
// 单例评审不代替药典审计与同病例复测。病名和证候分开判，追问与通用另列。
export const ITEMS = RUBRIC.metrics.flatMap(([name]) => RUBRIC.independent.includes(name) ? [] :
  name === "中医诊断准确率" ? RUBRIC.diagnosisParts : [name]).concat(RUBRIC.supplemental);

export function completeVerdict(v) {
  return Boolean(["甲", "乙", "相当"].includes(v?.prefer) && ["甲", "乙"].every(side => {
    const { items, errors } = v[side] ?? {};
    return items && Object.keys(items).length === ITEMS.length && Array.isArray(errors) && errors.every(e =>
      ITEMS.includes(e?.item) && typeof e?.quote === "string" && typeof e?.problem === "string") && ITEMS.every(k =>
      ["对", "欠妥", "错", "不适用", "待核"].includes(items[k]) && (items[k] !== "错" || errors.some(e =>
        e?.item === k && typeof e.quote === "string" && e.quote.trim() && typeof e.problem === "string" && e.problem.trim())));
  }));
}

function object(properties) {
  return { type: "object", properties, required: Object.keys(properties), additionalProperties: false };
}
const grade = { type: "string", enum: ["对", "欠妥", "错", "不适用", "待核"] };
const description = { type: "string" };
const side = object({
  items: object(Object.fromEntries(ITEMS.map(k => [k, grade]))),
  errors: { type: "array", items: object({ item: { type: "string", enum: ITEMS }, quote: description, problem: description }) },
});
export const VERDICT_SCHEMA = object({
  甲: side, 乙: side, prefer: { type: "string", enum: ["甲","乙","相当"] }, why: description,
});
