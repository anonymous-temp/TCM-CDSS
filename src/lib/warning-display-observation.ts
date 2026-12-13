// 服务端与既有调用方入口：十八反配对用本地知识库算；安装/匹配/合并逻辑在 warning-display-observation-core.ts（唯一实现）。
// 医生页面不引入本文件，改用 warning-display-observation-browser.ts（配对取服务端逐字绑定的核对结果）。
import type { CaseState } from "./diagnosis-types";
import { warningPairHerbNames, type ClinicalWarningProfile } from "./clinical-warning-core";
import { findTcmHerbPairIncompatibilities } from "./tcm-knowledge";
import { resolveWarningDisplayProfileWithPairs, type InstalledWarningObservation } from "./warning-display-observation-core";

export * from "./warning-display-observation-core";

export function resolveWarningDisplayProfile(state: CaseState, installed?: InstalledWarningObservation | null): ClinicalWarningProfile {
  return resolveWarningDisplayProfileWithPairs(state, installed, findTcmHerbPairIncompatibilities(warningPairHerbNames(state)));
}
