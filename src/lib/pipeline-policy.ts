/**
 * 交付管线口径（2026-12-12 重做，方案 ~/runlogs/cdss-rebuild-20261212/PLAN.md，设计 ~/runlogs/cdss-rebuild-work/DESIGN.md）。
 *
 *   v1（缺省）：现行管线，行为与 e32f0690 逐字节一致。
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
import { DELIVERED_SURFACE_REWRITE_RULES } from "./pipeline-policy-rules-surface";
import { SUMMARY_COMPILER_REWRITE_RULES } from "./pipeline-policy-rules-summary";
import { ORCHESTRATION_REWRITE_RULES } from "./pipeline-policy-rules-orchestration";

export type PipelineMode = "v1" | "v2";
export type RewriteClass = "D" | "E" | "F";

export function pipelineMode(env: Readonly<Record<string, string | undefined>> = process.env): PipelineMode {
  return env.CDSS_PIPELINE?.trim().toLowerCase() === "v2" ? "v2" : "v1";
}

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

/** v2 下仍保留的环节（必须逐条写理由；缺省空）。 */
export const V2_KEEP: ReadonlyMap<string, string> = new Map<string, string>([
  // 保底只做删除式结构修正（剥方名按自拟方交付、多余君药降为臣、缺君时提一味为君、只留首方），药味与剂量照留。
  // 2026-12-12 真实病历 164 + 标准 10 回放：关掉它 v2 有 16 份退成无剂量页（v1 1 份），甲方最反感无剂量页。
  ["sal.repairComposition", "开方保底：剥方名/调角色/留首方，药味与剂量照留；关掉则 v2 无剂量页 16/174（v1 1/174）"],
  // 同一保底：只在合同要把整页退成无剂量时，把那一味没有知识库依据的功效换成该药《中药学》功效句（药味剂量不动）。
  ["sal.repairFunction", "开方保底：功效无依据整页退无剂量时换成该药知识库功效句；关掉则 v2 另有 4/174 无剂量页"],
  // 以下是甲方点名定下的交付约定（台账 ledger.json 里有对应条目），不是替模型改判断：v2 关掉它们时
  // 真实病历 164 + 标准 10 回放台账扫描升高——「病历尚未确认X是否存在」等系统句 2→433、「完整度未达C级/有界建议」0→313、
  // 西医局限/检查栏非空 0→174、西医依据罗列 0→167、正文「本例辨证组方/本方案」0→51、无关安神药 13→32、备用「若」加减 0→11。
  ["ds.rewordDeep", "甲方台账：系统句换临床说法（病历尚未确认X→未诉X、去完整度未达C级/有界建议）"],
  ["ds.westernBasis", "甲方台账：西医依据一句、局限与检查栏不带内容（10.12 红框、10.26）"],
  ["ds.westernPrimary", "甲方台账：西医主名不带括号与「病因待查」、症状名写「X待查」（10.12）"],
  ["ds.originalLabel", "甲方台账：本例辨证组方写自拟方或X加减（10.13）"],
  ["ds.analysisProcessing", "甲方台账：方义不带内部措辞（本方案）"],
  ["ds.applicability", "甲方台账：适用说明模板句不交付（10.13）"],
  ["ds.formulaSources", "甲方台账：出处不写教材名（11.05 病历13）"],
  ["ds.retainFindings", "甲方台账：加减只给病历已有表现，不推荐备用「若」行（11.18）"],
  ["vs.narrativeTags", "甲方台账：结构化叙述内不带工程记号"],
  ["vs.visibleVocabulary", "甲方台账：可见正文不带内部术语"],
  ["mc.incidentalSedatives", "甲方台账：顺带失眠不加安神药（10.12、10.26 病历2）"],
  // 功效栏知识底线（第七十一轮用户定：模型在底线内写）：模型写的功效能对上知识库就原样保留，对不上才换该药《中药学》功效句；
  // 关掉时无依据的功效把整页退成无剂量（v2k 真实病历 6/164）。
  ["vs.herbFunctions", "功效栏知识底线：对得上知识库保留模型原文，对不上换药典功效；关掉则无剂量页 6/164"],
]);

/**
 * 调用处判断这一步要不要做。v1 一律 true（行为不变）；v2 只有 V2_KEEP 里的为 true。
 * 未登记的 ruleId：v1 照常 true（不影响线上），v2 下抛错——调用处写错名字不能静默变成「关」。
 */
export function rewriteAllowed(ruleId: string, env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  if (pipelineMode(env) === "v1") return true;
  if (!registry.has(ruleId)) throw new Error(`pipeline-policy: unregistered ruleId ${ruleId}`);
  return V2_KEEP.has(ruleId);
}
