// 医生页面入口：十八反配对取 herb-safety-facts 里与当前药名清单逐字对应的服务端核对结果；
// 未取到即「未核对」，分级按不可执行处理（不当作无配对）。不读任何知识表。
import type { CaseState } from "./diagnosis-types";
import { warningPairHerbNames, type ClinicalWarningProfile } from "./clinical-warning-core";
import { verifiedHerbPairs } from "./herb-safety-facts";
import { resolveWarningDisplayProfileWithPairs, type InstalledWarningObservation } from "./warning-display-observation-core";

export { matchingWarningObservation, prepareWarningObservation, type InstalledWarningObservation } from "./warning-display-observation-core";

export function resolveWarningDisplayProfile(state: CaseState, installed?: InstalledWarningObservation | null): ClinicalWarningProfile {
  return resolveWarningDisplayProfileWithPairs(state, installed, verifiedHerbPairs(warningPairHerbNames(state)));
}
