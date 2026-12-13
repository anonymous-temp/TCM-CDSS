import "server-only";
import { createHash } from "node:crypto";
import type { CaseState } from "./diagnosis-types";
import {
  buildDeterministicRiskFollowupPayload,
  buildSafetyLimitedPrescription,
  derivePrescriptionPermission,
  deriveSafetyLocked,
  detectProgrammaticRedFlags,
  hasActionableM03Diagnosis,
  isLimitedDiagnosisText,
  isNonDosePrescriptionText,
  reconcileRestoredCaseState,
  redFlagRuleIdForMessage,
  withSafetyGate,
} from "./diagnosis-safety";
import { clinicianVisibleMedicationRiskNote } from "./patient-relevant-medication-risk";
import {
  SAFETY_VIEW_VERSION, TRUNCATED_PRESCRIPTION_GATE, parseSafetyView, safetyViewStateKey,
  type SafetyView, type SafetyViewMedicationRiskNote, type SafetyViewRiskFollowup,
} from "./safety-view";

// 医生页面安全核对结果的服务端实现。只调确定性安全层（diagnosis-safety.ts，不改它、不复制它），不调模型、不落盘、不留存。
// 输入必须是经过认证客户绑定后的病例（readCustomerBoundCaseStateRequest：客户编号替换为认证上下文、
// 剥离无效的急诊放行、丢弃租户不符的事实层结论）——因此这里的结论只会比浏览器旧算法更保守，不会更宽。

const MAX_RISK_NOTES = 64;
const MAX_RISK_NOTE = 8_000;

export function safetyViewDigest(rawCaseState: unknown): string {
  return createHash("sha256").update(safetyViewStateKey(rawCaseState), "utf8").digest("hex");
}

/** 确定性随访：与页面原先在浏览器里调用的是同一个函数，输入是已带闸门的本病例。生成失败不影响其余核对结果。 */
function riskFollowupFor(gated: CaseState): SafetyViewRiskFollowup | null {
  try {
    const payload = buildDeterministicRiskFollowupPayload(gated);
    return { markdown: payload.markdown, timelineItems: payload.timelineItems };
  } catch {
    return null;
  }
}

/**
 * 说明书风险提示对本例患者的可见投影（clinicianVisibleMedicationRiskNote，与服务端 Markdown 出口同一个函数）。
 * 只列结果与原文不同的条目；超长或超量的条目不列，页面照显原文（不隐藏任何说明书内容）。
 */
function medicationRiskNotesFor(state: CaseState): SafetyViewMedicationRiskNote[] {
  const notes = new Map<string, string>();
  for (const reasoning of [state.reasoningPrescribe, state.reasoningV2]) {
    for (const item of reasoning?.formula?.patentAndWestern || []) {
      const source = String(item?.riskNote || "").trim();
      if (!source || source.length > MAX_RISK_NOTE || notes.has(source) || notes.size >= MAX_RISK_NOTES) continue;
      const visible = clinicianVisibleMedicationRiskNote(source, state);
      if (visible !== source) notes.set(source, visible);
    }
  }
  return [...notes].map(([source, visible]) => ({ source, visible }));
}

/** 页面解析器按线上形状（JSON）读；这里用同一个解析器自检。 */
function pageAccepts(view: SafetyView): boolean {
  return parseSafetyView(JSON.parse(JSON.stringify(safetyViewWireBody(view))), view.stateDigest) !== undefined;
}

/**
 * 核对结果必须能被页面的严格解析器接受：两项附带内容（确定性随访、说明书可见投影）超出页面上限时不下发它们
 * （页面按「没有」处理：随访走各自的失败提示、说明书照显原文），不让附带内容拖垮闸门结论本身。
 */
export function buildSafetyView(boundState: CaseState, stateDigest: string): SafetyView {
  const view = buildFullSafetyView(boundState, stateDigest);
  if (pageAccepts(view)) return view;
  const core: SafetyView = { ...view, riskFollowup: null, medicationRiskNotes: [] };
  return pageAccepts(core) ? core : view;
}

function buildFullSafetyView(boundState: CaseState, stateDigest: string): SafetyView {
  const gated = withSafetyGate(boundState);
  const safetyGate = gated.safetyGate!;
  const permission = derivePrescriptionPermission(gated);
  return {
    version: SAFETY_VIEW_VERSION,
    stateDigest,
    verified: true,
    completeness: gated.completeness!,
    safetyGate,
    permission: {
      candidateMode: permission.candidateMode,
      formalAdoption: permission.formalAdoption,
      reasons: [...permission.reasons],
      ...(permission.pediatricDose ? { pediatricDose: { ...permission.pediatricDose } as Record<string, unknown> } : {}),
    },
    safetyLocked: deriveSafetyLocked(gated),
    restoredSafetyLocked: reconcileRestoredCaseState(boundState).safetyLocked === true,
    programmaticRedFlags: detectProgrammaticRedFlags(boundState),
    redFlagRuleId: redFlagRuleIdForMessage(safetyGate.redFlags.join("；")),
    diagnosis: {
      actionable: hasActionableM03Diagnosis(boundState.diagnosis),
      limited: isLimitedDiagnosisText(boundState.diagnosis),
    },
    prescription: { nonDose: isNonDosePrescriptionText(boundState.prescription) },
    limitedPrescription: buildSafetyLimitedPrescription(safetyGate),
    truncatedPrescription: buildSafetyLimitedPrescription(TRUNCATED_PRESCRIPTION_GATE),
    riskFollowup: riskFollowupFor(gated),
    medicationRiskNotes: medicationRiskNotesFor(boundState),
  };
}

/** 线上传输形状：`verified` 是页面解析后才加的标记，不随响应发出（解析器要求字段恰好这些）。 */
export function safetyViewWireBody(view: SafetyView): Omit<SafetyView, "verified"> {
  const wire: Partial<SafetyView> = { ...view };
  delete wire.verified;
  return wire as Omit<SafetyView, "verified">;
}
