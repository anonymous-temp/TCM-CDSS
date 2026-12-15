import { findTcmHerbPairCautions, findTcmHerbPairIncompatibilities } from "./tcm-knowledge";

// 自动组方的选择约束。不得用它替换审方、工作台或 HIS 的分级判据。
// 先处理硬冲突（十八反）。系统给出的处方也避开提示档药对（十九畏），另用原因码，不能把提示改写成禁忌：
// 接口文档「逐味硬规则始终生效：…十八反十九畏」与甲方验收 1.1「十八反十九畏 100%」，推荐处方（主方∪加减）里两者都不出现；
// 第一〇六轮起旧管线同此（此前只有 v2 这样做，v1 主方里的十九畏只写配伍预检提示）。医生在工作台改过的处方照旧只提示。
export function generatedPairConflict(names: readonly string[], trustedWorkbenchEdit = false) {
  const hard = findTcmHerbPairIncompatibilities(names)[0];
  if (hard) return { pair: hard, code: "high_risk_pair_incompatibility" as const };
  if (trustedWorkbenchEdit) return undefined;
  const caution = findTcmHerbPairCautions(names)[0];
  return caution ? { pair: caution, code: "generation_pair_caution" as const } : undefined;
}
