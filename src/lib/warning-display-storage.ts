// 服务端入口（签名回执的存储视图复算、既有测试）：绑定确定性安全层上的恢复。实现在 warning-display-storage-core.ts；
// 医生页面改用 warning-display-storage-browser.ts（同一份实现，恢复时的安全判定取服务端核对结果）。
import type { CaseState } from "./diagnosis-types";
import { restoreWarningDisplayCase } from "./followup-display-state";
import type { InstalledWarningObservation } from "./warning-display-observation-core";
import type { WarningDisplayReceipt } from "./warning-display-binding";
import { matchingWarningStorageReceiptWith, storedWarningCaseWith } from "./warning-display-storage-core";

export { WARNING_STORAGE_RECEIPT_KEY, withWarningStorageReceipt } from "./warning-display-storage-core";

export function storedWarningCase(payload: unknown): CaseState | undefined {
  return storedWarningCaseWith(restoreWarningDisplayCase, payload);
}

export function matchingWarningStorageReceipt(payload: unknown, liveState: CaseState, installed: InstalledWarningObservation | null | undefined, isCurrent: () => boolean): Promise<WarningDisplayReceipt | undefined> {
  return matchingWarningStorageReceiptWith(restoreWarningDisplayCase, payload, liveState, installed, isCurrent);
}
