// 显示回执的安装、匹配与分级合并（不读知识表；十八反配对由调用方传入）。2026-12-13 从 warning-display-observation.ts 迁出。
import type { CaseState } from "./diagnosis-types";
import { deriveCaseWarningProfileWithPairs, deriveStructuredCaseWarningFloorWithPairs, warningLevelRank, type ClinicalWarningProfile, type HerbPairEvidence } from "./clinical-warning-core";
import { parseWarningDisplayReceipt, warningDisplayHash, warningDisplayMaterial, type WarningDisplayReceipt } from "./warning-display-binding";

/** Transient page/cache data only. Neither this nor the material string belongs in CaseState. */
export type InstalledWarningObservation = { receipt: WarningDisplayReceipt; view: "live" | "stored"; materialKey: string };

export async function prepareWarningObservation(input: {
  receipt: unknown; requestState?: CaseState; finalState: CaseState; customerId?: string;
  view?: "live" | "stored"; isCurrent: () => boolean;
}): Promise<InstalledWarningObservation | undefined> {
  try {
    if (!input.isCurrent()) return undefined;
    const receipt = parseWarningDisplayReceipt(input.receipt);
    const view = input.view || "live";
    if (!receipt || (input.customerId && receipt.customerId !== input.customerId) ||
      receipt.caseId !== input.finalState.id || receipt.encounterId !== (input.finalState.hisRecord?.caseId || input.finalState.id) ||
      input.finalState.phase !== "done" || input.finalState.lastError) return undefined;
    const materialKey = warningDisplayMaterial(input.finalState, receipt.customerId);
    if (view === "live") {
      if (!input.requestState || receipt.requestHash !== await warningDisplayHash(warningDisplayMaterial(input.requestState, receipt.customerId))) return undefined;
      if (!input.isCurrent()) return undefined;
    }
    if (receipt[view].materialHash !== await warningDisplayHash(materialKey) || !input.isCurrent() ||
      materialKey !== warningDisplayMaterial(input.finalState, receipt.customerId)) return undefined;
    return { receipt, view, materialKey };
  } catch { return undefined; }
}

export function matchingWarningObservation(state: CaseState, installed?: InstalledWarningObservation | null): InstalledWarningObservation | undefined {
  try {
    return installed && installed.materialKey === warningDisplayMaterial(state, installed.receipt.customerId) ? installed : undefined;
  } catch { return undefined; }
}

export function resolveWarningDisplayProfileWithPairs(
  state: CaseState, installed: InstalledWarningObservation | null | undefined, pairs: HerbPairEvidence,
): ClinicalWarningProfile {
  const matched = matchingWarningObservation(state, installed);
  if (!matched) return deriveCaseWarningProfileWithPairs(state, pairs);
  const profile = matched.receipt[matched.view].profile;
  // A matched server receipt already accounts for the explicitly skipped module. Keep raw-client
  // fallback conservative, and preserve every actual prior risk revision and local clinical floor.
  const floor = deriveStructuredCaseWarningFloorWithPairs(state.prescriptionRevision?.auditResult === "NOT_SUBMITTED"
    ? { ...state, prescriptionRevision: { ...state.prescriptionRevision, auditAvailable: undefined } } : state, pairs);
  return warningLevelRank(floor.level) > warningLevelRank(profile.level) || (!floor.executable && profile.executable) ? floor : profile;
}
