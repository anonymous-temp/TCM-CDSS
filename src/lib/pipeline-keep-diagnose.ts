/**
 * 辨证阶段（M03）在 v2 下需要保留的 v1 改写环节（由主控并入 pipeline-policy.ts 的 V2_KEEP；本文件只导出数组、不引任何模块）。
 *
 * 2026-12-13 重做阶段四的结论：辨证阶段不需要再留 v1 的改写环节。第一轮工作清单里辨证的退步项都换到了「写之前」与「交还模型」：
 *   · 西医确立性、既往确诊病联系 → 西医半知识包（受治理诊断标准要点表、既往确诊病对照），m03-v2-knowledge.ts；
 *   · 治则闭集、证名闭集、鉴别 ≥2、有界病位病性的 resolutionReason → 下发 schema（m03-v2-schema.ts）与核心瘦提示（m03-v2-prompts.ts）；
 *   · 成人用儿科病名、顺带失眠写安神治法、病历没有的舌脉与寒热体征当依据、中医栏写西医病名、既往慢病未对照
 *     → 确定性核对后交还同一模型重写一次（m03-v2-review.server.ts）；代码不改模型的字。
 * 甲方交付约定（系统句、西医主名与依据一句、工程记号等）已在 V2_KEEP 的 ds.* / vs.* 条目里，对辨证阶段照样生效，不在此重复。
 * 这三项补偿各有开关（m03-v2-policy.ts：CDSS_V2_M03_SLIM_PROMPT / CLOSED_SCHEMA / REVIEW），不走 rewriteAllowed 登记表。
 *
 * 形状与 V2_KEEP 的条目相同：[ruleId, 理由]。只放已登记的 ruleId；新增时写清理由与同日配对对照的净改善。
 */
export const DIAGNOSE_KEEP = [] as const satisfies readonly (readonly [ruleId: string, reason: string])[];
