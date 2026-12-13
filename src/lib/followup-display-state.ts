// 服务端入口（签名回执复算、assess 路由、既有测试）：把共用的状态转换绑定到确定性安全层。
// 转换本身只有一份实现，在 followup-display-state-core.ts；医生页面不引入本文件，改用
// followup-display-state-browser.ts（同一份转换，安全判定取服务端核对结果）。
import type { CaseState } from "./diagnosis-types";
import { withSafetyGate, reconcileRestoredCaseState, derivePrescriptionPermission, parseStructuredFollowupTimeline, stripStructuredFollowupTimeline } from "./diagnosis-safety";
import { sanitizeAuthoritativeClinicalOutput } from "./clinical-output-authority";
import { stripEvimedTrailingQuestions } from "./markdown-stream-content";
import { mapWarningText, type WarningTextProjection } from "./warning-text-projection";
import { createFollowupDisplayReducers } from "./followup-display-state-core";

export {
  structuredHerbWarningProfile, markdownTableCell, buildAcceptedPrescriptionMarkdown, buildAcceptedPrescriptionWarningProjection,
  shouldRenderEvidenceStatus, extractRiskAuditSection, extractRiskNonAuditSection, replaceRiskAssessmentFollowup,
  recoverInterruptedRun, preserveUnchangedHisSnapshot, revisionFromAudit,
  type AcceptedPrescriptionDisplayResult, type CaseSafetyPort,
} from "./followup-display-state-core";

const reducers = createFollowupDisplayReducers({
  withSafetyGate,
  reconcileRestoredCaseState,
  formalAdoptionBlocked: (state) => derivePrescriptionPermission(state).formalAdoption === "blocked",
});

export const restoreWarningDisplayCase = reducers.restoreWarningDisplayCase;
export const applyCompletedM05DisplayResult = reducers.applyCompletedM05DisplayResult;
export const applyAcceptedPrescriptionDisplayResult = reducers.applyAcceptedPrescriptionDisplayResult;

/** Mirror the existing NDJSON presentation and stream-finalization transforms before reduction. */
export function finalizeM05DisplayResult(previous: CaseState, raw: WarningTextProjection, customerId?: string) {
  const followupTimeline = parseStructuredFollowupTimeline(raw.markdown);
  const final = mapWarningText(raw, (text) => stripEvimedTrailingQuestions(sanitizeAuthoritativeClinicalOutput(stripStructuredFollowupTimeline(text))));
  const state = applyCompletedM05DisplayResult(previous, { content: final.markdown, followupTimeline }, customerId);
  // Merge exactly the same retained old audit text. Empty advice projections are intentional and
  // must not trigger a fallback to the unprojected display or to old care prose.
  const projectedState = applyCompletedM05DisplayResult(previous, { content: final.currentRiskMarkdown, followupTimeline }, customerId);
  return { state, content: final.markdown, followupTimeline,
    projection: { markdown: state.riskAssessment || "", currentRiskMarkdown: projectedState.riskAssessment || "" },
  };
}
