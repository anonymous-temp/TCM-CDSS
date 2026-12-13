import { z } from "zod";

// 同一份结构用于生成前校验、入库产物的回归和 TypeScript 模块声明。
// 每条记录仍须验证，检索词无需变成十几万个 TypeScript 属性。
const natural = z.int().nonnegative();
const positive = z.int().positive();
const text = z.string().min(1);
const histogram = z.strictObject({ "1": natural, "2": natural, "3-4": natural, "5-9": natural, "10+": natural });
export const modernCaseIndexSchema = z.strictObject({
  schemaVersion: z.literal("tcm-modern-case-formula-index-v1"),
  generatedBy: z.literal("scripts/build-modern-case-formula-index.mjs"),
  derivedFrom: z.literal("src/data/tcm-modern-case-eval-corpus.json"),
  derivationBoundary: text,
  params: z.strictObject({
    termMinLength: positive, termMaxLength: positive, textFields: z.array(text).min(1),
    termFormulaDfRatio: z.number().positive().max(1), supportPrior: z.number().positive(),
    liftReference: z.number().positive(), minPairLift: z.number().positive(),
    minPairWeight: z.number().positive().max(1), maxFormulasPerTerm: positive,
    diseaseSynonymExpansion: z.boolean(),
  }),
  counts: z.strictObject({
    corpusCases: positive, casesWithExpectedFormula: positive, casesMappedToCatalog: positive,
    droppedFormulaNameCases: natural, distinctFormulas: positive, indexTerms: positive, indexPairs: positive,
    droppedByDf: natural, droppedByWeight: natural, droppedByCap: natural, diseaseExpandedCases: natural,
    diseaseSynonymGroups: natural, supportHistogram: histogram,
  }),
  droppedFormulaNames: z.array(z.strictObject({ name: text, cases: positive })).max(50),
  formulaCaseCounts: z.record(text, positive),
  terms: z.record(z.string().regex(/^[一-龥]+$/), z.array(z.tuple([text, z.number().positive().max(1), positive])).min(1)),
});

export function verifyModernCaseIndex(input) {
  const result = modernCaseIndexSchema.safeParse(input);
  if (!result.success) throw new Error("医案索引字段校验失败：" + result.error.issues[0].code);
  const { terms, counts, params, formulaCaseCounts } = result.data;
  const support = { "1": 0, "2": 0, "3-4": 0, "5-9": 0, "10+": 0 };
  let pairs = 0;
  if (Object.keys(terms).length !== counts.indexTerms || Object.keys(formulaCaseCounts).length !== counts.distinctFormulas
      || counts.casesMappedToCatalog > counts.casesWithExpectedFormula || counts.casesWithExpectedFormula > counts.corpusCases
      || Object.values(formulaCaseCounts).some(n => n > counts.casesMappedToCatalog)) {
    throw new Error("医案索引统计与明细不符");
  }
  for (const term of Object.keys(terms)) {
    const rows = terms[term];
    if (term.length < params.termMinLength || term.length > params.termMaxLength || rows.length > params.maxFormulasPerTerm) {
      throw new Error("医案索引超出参数范围");
    }
    const seen = new Set();
    for (const [id, , n] of rows) {
      if (!Object.hasOwn(formulaCaseCounts, id) || seen.has(id) || n > formulaCaseCounts[id]) {
        throw new Error("医案索引关联方剂或支持数错误");
      }
      seen.add(id);
      pairs++;
      support[n === 1 ? "1" : n === 2 ? "2" : n <= 4 ? "3-4" : n <= 9 ? "5-9" : "10+"]++;
    }
  }
  if (pairs !== counts.indexPairs || Object.keys(support).some(k => support[k] !== counts.supportHistogram[k])) {
    throw new Error("医案索引支持统计不符");
  }
}
