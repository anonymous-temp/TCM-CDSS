import type { GateMode } from "./delivery-gate-types";

const mode = (value: string | undefined, fallback: GateMode): GateMode =>
  value === "false" || value === "off" ? "off" : value === "true" || value === "enforce" ? "enforce" : value === "shadow" ? "shadow" : fallback;
/** Freeze once per request. Only the deterministic invariant scan runs here (shadow by default); quality rejection stays shadow. */
export function deliveryGatePolicy(env: Record<string, string | undefined> = process.env) {
  const total = mode(env.CDSS_DELIVERY_GATES, "enforce");
  const limited = (value: string | undefined, fallback: GateMode): GateMode => {
    const child = mode(value, fallback);
    return total === "off" || child === "off" ? "off" : total === "shadow" ? "shadow" : child;
  };
  const timeout = Number(env.CDSS_DELIVERY_GATE_TIMEOUT_MS ?? 900);
  return { version: "r1064-wire-v1", mode: total,
    invariants: limited(env.CDSS_DELIVERY_INVARIANTS, "shadow"),
    ledger: total === "off" || env.CDSS_DELIVERY_REWRITE_LEDGER === "off" || env.CDSS_DELIVERY_REWRITE_LEDGER === "false" ? "off" as const : "memory" as const,
    timeoutMs: Number.isFinite(timeout) ? Math.max(1, Math.min(900, timeout)) : 900,
  };
}
