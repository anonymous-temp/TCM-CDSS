// 医生页面入口：显示回执随本地快照存取的绑定（warning-display-storage-core.ts），恢复时的安全判定取服务端核对结果。
// 不引入 diagnosis-safety。导出名与服务端入口 warning-display-storage.ts 相同。
import type { CaseState } from "./diagnosis-types";
import { restoreStoredWarningDisplayCase } from "./followup-display-state-browser";
import { verifiedCaseSafety } from "./safety-view-case";
import { matchingWarningObservation, type InstalledWarningObservation } from "./warning-display-observation-core";
import type { WarningDisplayReceipt } from "./warning-display-binding";
import { matchingWarningStorageReceiptWith, storedWarningCaseWith } from "./warning-display-storage-core";

export { WARNING_STORAGE_RECEIPT_KEY, withWarningStorageReceipt } from "./warning-display-storage-core";

/**
 * 将要保存的快照能不能挂上当前显示回执。存储视图（脱敏后的病例）的闸门同样以服务端核对结果为准：
 * 先把它取回来，再跑与服务端相同的恢复与逐字比对；取不到就不挂回执（快照照常保存，恢复后按未带回执处理）。
 */
export async function matchingWarningStorageReceipt(payload: unknown, liveState: CaseState, installed: InstalledWarningObservation | null | undefined, isCurrent: () => boolean): Promise<WarningDisplayReceipt | undefined> {
  try {
    if (!isCurrent() || !matchingWarningObservation(liveState, installed)) return undefined;
    const stored = await verifiedCaseSafety(() => storedWarningCaseWith(restoreStoredWarningDisplayCase, payload));
    if (!stored.verified) return undefined;
    return await matchingWarningStorageReceiptWith(restoreStoredWarningDisplayCase, payload, liveState, installed, isCurrent);
  } catch { return undefined; }
}
