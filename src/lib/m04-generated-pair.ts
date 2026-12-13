import { pipelineMode } from "./pipeline-policy";
import { findTcmHerbPairCautions, findTcmHerbPairIncompatibilities } from "./tcm-knowledge";

// 自动组方的选择约束。不得用它替换审方、工作台或 HIS 的分级判据。
// 先处理硬冲突。v2 自动生成时也避开提示档药对，另用原因码，不能把提示改写成禁忌。
export function generatedPairConflict(names: readonly string[], trustedWorkbenchEdit = false) {
  const hard = findTcmHerbPairIncompatibilities(names)[0];
  if (hard) return { pair: hard, code: "high_risk_pair_incompatibility" as const };
  if (trustedWorkbenchEdit || pipelineMode() !== "v2") return undefined;
  const caution = findTcmHerbPairCautions(names)[0];
  return caution ? { pair: caution, code: "generation_pair_caution" as const } : undefined;
}
