/**
 * 交付管线的改写环节开关（v1）。
 *
 * 每个可单独关掉的环节在调用处写 `if (rewriteAllowed("<ruleId>"))`，ruleId 在三个登记文件之一登记（类、出处、
 * pipeline-map 行号）：pipeline-policy-rules-surface.ts（delivered-surface）、-summary.ts（visible-summary、provenance、
 * compiler、stage-contract 等）、-orchestration.ts（diagnosis-api、路由、小任务模块）。登记文件只导出数组、不引任何模块。
 * 默认除 V1_DISABLED_REWRITES 外一律开启；CDSS_V1_REWRITE_OFF/ON 用于测量与回退。
 * 浏览器可用：不读服务端模块。
 */
import { pipelineMode, V1_DISABLED_REWRITES } from "./pipeline-mode";
export { pipelineMode, V1_DISABLED_REWRITES, type PipelineMode } from "./pipeline-mode";
import { DELIVERED_SURFACE_REWRITE_RULES } from "./pipeline-policy-rules-surface";
import { SUMMARY_COMPILER_REWRITE_RULES } from "./pipeline-policy-rules-summary";
import { ORCHESTRATION_REWRITE_RULES } from "./pipeline-policy-rules-orchestration";

export type RewriteClass = "D" | "E" | "F";

export type RewriteRule = {
  ruleId: string;
  cls: RewriteClass;
  /** 文件与函数，例如 delivered-surface.ts compositeSyndromeRename */
  site: string;
  /** pipeline-map.md 的行号（如 S05），多处用逗号分隔 */
  mapRows: string;
  /** 一句话：改什么 */
  what: string;
};

const registry = new Map<string, RewriteRule>();
for (const rule of [...DELIVERED_SURFACE_REWRITE_RULES, ...SUMMARY_COMPILER_REWRITE_RULES, ...ORCHESTRATION_REWRITE_RULES]) {
  if (registry.has(rule.ruleId)) throw new Error(`pipeline-policy: duplicate ruleId ${rule.ruleId}`);
  registry.set(rule.ruleId, Object.freeze({ ...rule }));
}

export function registeredRewriteRules(): readonly RewriteRule[] {
  return [...registry.values()];
}

/**
 * 代码已经删掉的环节编号（第一一五轮起）。旧部署的 CDSS_V1_REWRITE_ON/OFF 里还写着时告警一次，设了也不生效；
 * 编号不再复用。
 */
export const REMOVED_REWRITES: ReadonlySet<string> = new Set([
  "ds.herbFunction", "ds.recordAnswers", "ds.chainTherapy", "ds.dietDedupe",
  "orch.finalDiseaseRationale", "orch.analysisAlignment", "orch.elementWithdrawWithSigns", "orch.elementWithdrawProse",
]);

let v1OffCache: { raw: string; set: ReadonlySet<string> } | undefined;
const warnedUnknown = new Set<string>();

function parseRuleIds(raw: string, variable: string): string[] {
  const ids: string[] = [];
  for (const id of raw.split(",").map((x) => x.trim()).filter(Boolean)) {
    if (registry.has(id)) ids.push(id);
    else if (!warnedUnknown.has(`${variable}:${id}`)) { warnedUnknown.add(`${variable}:${id}`); console.warn(`[tcm-cdss:pipeline] ${variable} 含${REMOVED_REWRITES.has(id) ? "已删除" : "未登记"}的环节，已忽略`, id); }
  }
  return ids;
}

/**
 * v1 下关掉的环节：代码里的 V1_DISABLED_REWRITES，加上 CDSS_V1_REWRITE_OFF（测量用，逗号分隔的 ruleId），
 * 减去 CDSS_V1_REWRITE_ON（回退用：把代码里关掉的环节重新打开，不用重新构建）。未登记或已删除的编号只告警、不生效。
 */
export function v1DisabledRewrites(env: Readonly<Record<string, string | undefined>> = process.env): ReadonlySet<string> {
  const off = env.CDSS_V1_REWRITE_OFF?.trim() ?? "";
  const on = env.CDSS_V1_REWRITE_ON?.trim() ?? "";
  if (!off && !on) return new Set(V1_DISABLED_REWRITES.keys());
  const raw = `${off}|${on}`;
  if (v1OffCache?.raw === raw) return v1OffCache.set;
  const set = new Set<string>([...V1_DISABLED_REWRITES.keys(), ...parseRuleIds(off, "CDSS_V1_REWRITE_OFF")]);
  for (const id of parseRuleIds(on, "CDSS_V1_REWRITE_ON")) set.delete(id);
  v1OffCache = { raw, set };
  return set;
}

/**
 * 调用处判断这一步要不要做：除 v1DisabledRewrites() 之外一律 true。
 */
export function rewriteAllowed(ruleId: string, env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  pipelineMode(env);
  return !v1DisabledRewrites(env).has(ruleId);
}
