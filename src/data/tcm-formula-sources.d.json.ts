// 所有方名与异本共用生成前和发布时逐项验证的类型，运行时仍加载 JSON。
import type { z } from "zod";
import type { formulaSourceSchema } from "../../scripts/lib/formula-source-contract.mjs";

declare const catalog: z.infer<typeof formulaSourceSchema>;
export default catalog;
