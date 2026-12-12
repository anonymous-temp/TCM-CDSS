import type { RewriteRule } from "./pipeline-policy";

/** v2 关掉的环节登记：delivered-surface.ts。只导出数组，不引其他模块（pipeline-policy.ts 在加载时汇总）。 */
export const DELIVERED_SURFACE_REWRITE_RULES: readonly RewriteRule[] = [];
