import "server-only";
import { createHash } from "node:crypto";
import type { CaseState } from "./diagnosis-types";
import {
  buildSafetyLimitedPrescription,
  derivePrescriptionPermission,
  deriveSafetyLocked,
  detectProgrammaticRedFlags,
  hasActionableM03Diagnosis,
  isLimitedDiagnosisText,
  isNonDosePrescriptionText,
  redFlagRuleIdForMessage,
  withSafetyGate,
} from "./diagnosis-safety";
import { SAFETY_VIEW_VERSION, safetyViewStateKey, type SafetyView } from "./safety-view";

// 医生页面安全核对结果的服务端实现。只调确定性安全层（diagnosis-safety.ts，不改它、不复制它），不调模型、不落盘、不留存。
// 输入必须是经过认证客户绑定后的病例（readCustomerBoundCaseStateRequest：客户编号替换为认证上下文、
// 剥离无效的急诊放行、丢弃租户不符的事实层结论）——因此这里的结论只会比浏览器旧算法更保守，不会更宽。

export function safetyViewDigest(rawCaseState: unknown): string {
  return createHash("sha256").update(safetyViewStateKey(rawCaseState), "utf8").digest("hex");
}

export function buildSafetyView(boundState: CaseState, stateDigest: string): SafetyView {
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
    programmaticRedFlags: detectProgrammaticRedFlags(boundState),
    redFlagRuleId: redFlagRuleIdForMessage(safetyGate.redFlags.join("；")),
    diagnosis: {
      actionable: hasActionableM03Diagnosis(boundState.diagnosis),
      limited: isLimitedDiagnosisText(boundState.diagnosis),
    },
    prescription: { nonDose: isNonDosePrescriptionText(boundState.prescription) },
    limitedPrescription: buildSafetyLimitedPrescription(safetyGate),
  };
}

/** 线上传输形状：`verified` 是页面解析后才加的标记，不随响应发出（解析器要求字段恰好这些）。 */
export function safetyViewWireBody(view: SafetyView): Omit<SafetyView, "verified"> {
  const wire: Partial<SafetyView> = { ...view };
  delete wire.verified;
  return wire as Omit<SafetyView, "verified">;
}
