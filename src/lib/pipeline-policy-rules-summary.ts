import type { RewriteRule } from "./pipeline-policy";

/** v2 关掉的环节登记：diagnosis-visible-summary.ts、tcm-formula-provenance.ts、m04-proposal-compiler.ts、diagnosis-stage-contract.ts 及其辅助模块。只导出数组，不引其他模块（pipeline-policy.ts 在加载时汇总）。 */
export const SUMMARY_COMPILER_REWRITE_RULES: readonly RewriteRule[] = [];
