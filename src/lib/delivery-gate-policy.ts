import type { GateMode } from "./delivery-gate-types";

const mode = (value: string | undefined, fallback: GateMode): GateMode =>
  value === "false" || value === "off" ? "off" : value === "true" || value === "enforce" ? "enforce" : value === "shadow" ? "shadow" : fallback;
/** Freeze once per request. Semantic deletion and quality rejection stay shadow until paired vendor precision/coverage and bounded-tier delivery are measured. */
export function deliveryGatePolicy(env: Record<string, string | undefined> = process.env) {
  const total = mode(env.CDSS_DELIVERY_GATES, "enforce");
  const limited = (value: string | undefined, fallback: GateMode): GateMode => {
    const child = mode(value, fallback);
    return total === "off" || child === "off" ? "off" : total === "shadow" ? "shadow" : child;
  };
  const timeout = Number(env.CDSS_DELIVERY_GATE_TIMEOUT_MS ?? 900);
  // The two model-backed checks default off (2026-11-15, round 47 acceptance): capped at 0.9 s with up to
  // 5,000 output tokens, their calls aborted 3,376/3,376 times in the 270-chain final run, so shadow mode
  // produced no observation at all and only spent upstream calls. The deterministic invariant scan stays.
  // 改写账本只有「改写完整性核对」一个读者（delivery-gates 的 changedSentenceUnits）。那一项关着（缺省）时不记账：
  // 每次投影都深拷贝整份结果再逐叶配对，记了也没人读（第一一五轮）。显式设 memory 时照记。
  const integrity = limited(env.CDSS_REWRITE_INTEGRITY, "off");
  const ledgerOff = total === "off" || env.CDSS_DELIVERY_REWRITE_LEDGER === "off" || env.CDSS_DELIVERY_REWRITE_LEDGER === "false" ||
    (integrity === "off" && env.CDSS_DELIVERY_REWRITE_LEDGER !== "memory");
  return { version: "r1064-wire-v1", mode: total,
    integrity,
    facts: limited(env.CDSS_FINAL_PATIENT_FACTS, "off"),
    invariants: limited(env.CDSS_DELIVERY_INVARIANTS, "shadow"),
    ledger: ledgerOff ? "off" as const : "memory" as const,
    incremental: env.CDSS_DELIVERY_GATE_INCREMENTAL !== "false",
    timeoutMs: Number.isFinite(timeout) ? Math.max(1, Math.min(900, timeout)) : 900,
  };
}
