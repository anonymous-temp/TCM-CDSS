/**
 * 交付管线口径（2026-12-12 重做，方案 ~/runlogs/cdss-rebuild-20261212/PLAN.md，设计 ~/runlogs/cdss-rebuild-work/DESIGN.md）。
 *
 *   v1（缺省）：沿用旧编排。共享安全规则已有变更，回退生产须切换镜像。
 *   v2：模型写的内容原样交付。只保留 读（事实层、闸门）、写前知识（选病、选方检索、流派条目等写之前的小任务）、
 *       主生成、格式修复（A）、安全红线（C）、推出字段与签名（B）。不做句内改字（D）、不替模型改结论（E）、
 *       主生成之后不再调小任务改内容（F-post）。
 *
 * 每个被关掉的环节在调用处写 `if (rewriteAllowed("<ruleId>"))`，ruleId 在三个登记文件之一登记（类、出处、
 * pipeline-map 行号）：pipeline-policy-rules-surface.ts（delivered-surface）、-summary.ts（visible-summary、provenance、
 * compiler、stage-contract 等）、-orchestration.ts（diagnosis-api、路由、小任务模块）。登记文件只导出数组、不引任何模块。
 * v2 下要保留的个别环节写进 V2_KEEP 并说明理由。
 * 浏览器可用：不读服务端模块。
 */
import { pipelineMode, V1_DISABLED_REWRITES, V2_KEEP } from "./pipeline-mode";
export { pipelineMode, V1_DISABLED_REWRITES, V2_KEEP, type PipelineMode } from "./pipeline-mode";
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

let v1OffCache: { raw: string; set: ReadonlySet<string> } | undefined;
const warnedUnknown = new Set<string>();

function parseRuleIds(raw: string, variable: string): string[] {
  const ids: string[] = [];
  for (const id of raw.split(",").map((x) => x.trim()).filter(Boolean)) {
    if (registry.has(id)) ids.push(id);
    else if (!warnedUnknown.has(`${variable}:${id}`)) { warnedUnknown.add(`${variable}:${id}`); console.warn(`[tcm-cdss:pipeline] ${variable} 含未登记的环节，已忽略`, id); }
  }
  return ids;
}

/**
 * v1 下关掉的环节：代码里的 V1_DISABLED_REWRITES，加上 CDSS_V1_REWRITE_OFF（测量用，逗号分隔的 ruleId），
 * 减去 CDSS_V1_REWRITE_ON（回退用：把代码里关掉的环节重新打开，不用重新构建）。未登记的编号只告警、不生效。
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
 * 调用处判断这一步要不要做。v1 除 v1DisabledRewrites() 之外一律 true；v2 只有 V2_KEEP 里的为 true。
 * 未登记的 ruleId：v1 照常 true（不影响线上），v2 下抛错——调用处写错名字不能静默变成「关」。
 */
export function rewriteAllowed(ruleId: string, env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  if (pipelineMode(env) === "v1") return !v1DisabledRewrites(env).has(ruleId);
  if (!registry.has(ruleId)) throw new Error(`pipeline-policy: unregistered ruleId ${ruleId}`);
  return V2_KEEP.has(ruleId);
}
