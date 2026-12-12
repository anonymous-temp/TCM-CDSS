import type { RewriteRule } from "./pipeline-policy";

/** v2 关掉的环节登记：diagnosis-api.ts、diagnose/prescribe 路由、主生成之后的小任务模块（*.server.ts）。只导出数组，不引其他模块（pipeline-policy.ts 在加载时汇总）。 */
export const ORCHESTRATION_REWRITE_RULES: readonly RewriteRule[] = [];
