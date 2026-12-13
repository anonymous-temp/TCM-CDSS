/**
 * 删药与改方义成对（重做阶段三，2026-12-13）。
 *
 * 服务端从方中删掉一味（安全红线、甲方约定的顺带安神药、同源重复…）时，方义必须在同一步跟着改，否则交付的方义还在讲
 * 已不在药味表里的药——v2 第一轮成对盲评「出处与方义」错 3→29，评审原话第一类就是「方义写了被保留规则删掉的药（顺带安神的
 * 酸枣仁、首乌藤）」：删药留在 v2，方义同步却随 D/E 改写层一起关了。
 *
 * v1（缺省）：照旧调用整段审阅 formulaAnalysisAfterHerbRemoval，逐字节不变。
 * v2：只去掉讲被删那几味的分句（formulaAnalysisWithoutRemovedHerbs），其余模型原文一字不动。
 * 纯函数，浏览器可用。
 */
import { pipelineMode } from "./pipeline-policy";
import { formulaAnalysisAfterHerbRemoval, formulaAnalysisWithoutRemovedHerbs } from "./formula-analysis-review";

export function analysisAfterServerHerbRemoval(
  analysis: string,
  removedHerbs: readonly string[],
  retainedHerbs: readonly string[],
): string {
  if (pipelineMode() === "v2") return formulaAnalysisWithoutRemovedHerbs(analysis, removedHerbs, retainedHerbs);
  return formulaAnalysisAfterHerbRemoval(analysis, retainedHerbs);
}

/** v2 下才做的成对同步（v1 这一步原本不存在，不能凭空加）：删药前后药味名单不同时，只为删掉的几味同步方义。 */
export function analysisPairedWithRemovalV2(
  analysis: string | undefined,
  beforeHerbs: readonly string[],
  afterHerbs: readonly string[],
): string | undefined {
  if (pipelineMode() !== "v2" || typeof analysis !== "string" || !analysis.trim()) return analysis;
  const kept = new Set(afterHerbs);
  const removed = beforeHerbs.filter((name) => name && !kept.has(name));
  if (removed.length === 0) return analysis;
  return formulaAnalysisWithoutRemovedHerbs(analysis, removed, afterHerbs);
}
