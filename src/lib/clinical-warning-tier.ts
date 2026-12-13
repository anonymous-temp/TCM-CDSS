// 服务端与既有调用方的入口：十八反配对用本地知识库算，其余逻辑全部在 clinical-warning-core.ts（唯一实现）。
// 浏览器不得引入本文件（会把药名身份与配伍知识表整份带进页面），页面经 clinical-warning-core + herb-safety-facts。
import type { CaseState } from "./diagnosis-types";
import { findTcmHerbPairIncompatibilities } from "./tcm-knowledge";
import {
  deriveCaseWarningProfileWithPairs,
  deriveStructuredCaseWarningFloorWithPairs,
  warningPairHerbNames,
  type ClinicalWarningProfile,
} from "./clinical-warning-core";

export * from "./clinical-warning-core";

export function deriveCaseWarningProfile(caseState: CaseState): ClinicalWarningProfile {
  return deriveCaseWarningProfileWithPairs(caseState, findTcmHerbPairIncompatibilities(warningPairHerbNames(caseState)));
}

/** An installed server display observation may only be strengthened by current independent facts. */
export function deriveStructuredCaseWarningFloor(caseState: CaseState): ClinicalWarningProfile {
  return deriveStructuredCaseWarningFloorWithPairs(caseState, findTcmHerbPairIncompatibilities(warningPairHerbNames(caseState)));
}
