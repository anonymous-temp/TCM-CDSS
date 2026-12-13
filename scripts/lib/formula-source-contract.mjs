import { z } from "zod";

// 归档本体和教材索引有不同的结构。这里只描述从两份工作簿提取的方名、组成与出处。
const text = z.string().min(1).regex(/\S/);
const sha = z.string().regex(/^[a-f0-9]{64}$/);
const constituents = z.array(text).refine(items => new Set(items).size === items.length);
const variant = z.strictObject({source:text, ingredients:constituents.min(1)});
const classic = z.strictObject({
  source:text, sourceOriginal:text, prescription:text, ingredients:constituents,
  dosageForm:z.string(), catalogBatch:z.string(),
});
export const formulaSourceSchema = z.strictObject({
  schemaVersion:z.literal("tcm-formula-provenance-v2"),
  sourceFile:text, sourceSha256:sha, sourceRowCount:z.int().positive(),
  formulaNameCount:z.int().positive(),
  sourceColumns:z.tuple([z.literal("名称"),z.literal("配方"),z.literal("出处")]),
  officialClassicSourceFile:text, officialClassicSourceSha256:sha, officialClassicFormulaCount:z.int().positive(),
  officialClassicFormulas:z.record(text,classic),
  formulas:z.record(text,z.array(variant).min(1)),
});

export function verifyFormulaSources(input) {
  const result = formulaSourceSchema.safeParse(input);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new Error("方剂来源表结构不符 " + issue.code + " " + JSON.stringify(issue.path));
  }
  const { formulas, officialClassicFormulas, formulaNameCount, sourceRowCount, officialClassicFormulaCount } = result.data;
  if (Object.keys(formulas).length !== formulaNameCount ||
      Object.keys(officialClassicFormulas).length !== officialClassicFormulaCount ||
      Object.values(formulas).reduce((n,rows) => n+rows.length,0) > sourceRowCount) {
    throw new Error("方剂来源表统计与明细不符");
  }
}
