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
import { pipelineMode, V2_KEEP } from "./pipeline-mode";
export { pipelineMode, V2_KEEP, type PipelineMode } from "./pipeline-mode";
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
 * 调用处判断这一步要不要做。v1 除 v1DisabledRewrites() 之外一律 true；v2 只有 V2_KEEP 里的为 true。
 * 未登记的 ruleId：v1 照常 true（不影响线上），v2 下抛错——调用处写错名字不能静默变成「关」。
 */
/**
 * 旧管线（v1）里关掉的改写环节。只放真实流量记忆回放配对对照证明改坏多于改对的条目（第一〇五轮起），
 * 每条写明量法与数字；回退＝从这里删掉。
 */
export const V1_DISABLED_REWRITES: ReadonlyMap<string, string> = new Map<string, string>([
  // 2026-12-15 正式机真实输入 153 例记忆回放，关/不关配对、只评病机链节点治法（Gemini 4 Neon 盲评 75 例有差别的）：
  // 不截断的一方胜 63:6、平 6，错 1:6。截断把「辛温解表，散寒透邪」留成「辛温解表」，节点的具体治法被删光。
  ["ds.chainTherapy", "节点治法截成总治法里的项：真实流量配对 63:6 改坏多于改对（第一〇五轮）"],
]);

let v1OffCache: { raw: string; set: ReadonlySet<string> } | undefined;
const warnedUnknown = new Set<string>();

/** v1 下关掉的环节：代码里的 V1_DISABLED_REWRITES 加上测量用的 CDSS_V1_REWRITE_OFF（逗号分隔的 ruleId）。未登记的编号只告警、不生效。 */
export function v1DisabledRewrites(env: Readonly<Record<string, string | undefined>> = process.env): ReadonlySet<string> {
  const raw = env.CDSS_V1_REWRITE_OFF?.trim() ?? "";
  if (!raw) return new Set(V1_DISABLED_REWRITES.keys());
  if (v1OffCache?.raw === raw) return v1OffCache.set;
  const set = new Set<string>(V1_DISABLED_REWRITES.keys());
  for (const id of raw.split(",").map((x) => x.trim()).filter(Boolean)) {
    if (registry.has(id)) set.add(id);
    else if (!warnedUnknown.has(id)) { warnedUnknown.add(id); console.warn("[tcm-cdss:pipeline] CDSS_V1_REWRITE_OFF 含未登记的环节，已忽略", id); }
  }
  v1OffCache = { raw, set };
  return set;
}

export function rewriteAllowed(ruleId: string, env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  if (pipelineMode(env) === "v1") return !v1DisabledRewrites(env).has(ruleId);
  if (!registry.has(ruleId)) throw new Error(`pipeline-policy: unregistered ruleId ${ruleId}`);
  return V2_KEEP.has(ruleId);
}
