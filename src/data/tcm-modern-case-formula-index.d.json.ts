// 运行时仍读取同名 JSON。生成器和发布回归均逐条校验，类型直接由该校验器推导。
import type { z } from "zod";
import type { modernCaseIndexSchema } from "../../scripts/lib/modern-case-index-contract.mjs";

declare const index: z.infer<typeof modernCaseIndexSchema>;
export default index;
