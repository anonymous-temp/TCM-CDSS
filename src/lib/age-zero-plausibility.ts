import table from "../data/age-zero-plausibility.source.json" with { type: "json" };

/**
 * 登记年龄为 0 岁时病历像不像婴儿（第一〇八轮）。见 src/data/age-zero-plausibility.source.json。
 * - infant：病历有婴儿写法，照旧按登记年龄（新生儿/婴儿）处理；
 * - disregarded：没有婴儿写法、有成人证据（成人经历或成人范围的生命体征）——年龄按未提供处理，剂量不按新生儿折算，提示核对；
 * - unconfirmed：两者都没有——照旧按新生儿折算（偏保守），提示核对年龄。
 */
export type AgeZeroDisposition = "infant" | "disregarded" | "unconfirmed";

const INFANT = table.infantWording;
const ADULT = table.adultWording;

function numberIn(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return undefined;
  const match = value.normalize("NFKC").match(/\d+(?:\.\d+)?/u);
  return match ? Number(match[0]) : undefined;
}

function vitalField(vitals: Record<string, unknown> | undefined, pattern: RegExp): unknown {
  if (!vitals) return undefined;
  const key = Object.keys(vitals).find((name) => pattern.test(name));
  return key === undefined ? undefined : vitals[key];
}

/** 生命体征是否在成人范围（只作成人证据）。 */
export function adultRangeVitals(vitals: Record<string, unknown> | undefined): boolean {
  const bp = vitalField(vitals, /^(?:bp|bloodpressure|血压)$/iu);
  const bpText = typeof bp === "string" ? bp.normalize("NFKC") : "";
  const bpMatch = bpText.match(/(\d{2,3})\s*\/\s*(\d{2,3})/u);
  if (bpMatch && (Number(bpMatch[1]) >= table.adultVitals.systolicAtLeast || Number(bpMatch[2]) >= table.adultVitals.diastolicAtLeast)) return true;
  const heartRate = numberIn(vitalField(vitals, /^(?:p|hr|pulse|heartrate|心率|脉搏)$/iu));
  return heartRate !== undefined && heartRate > 20 && heartRate <= table.adultVitals.heartRateAtMost;
}

export function ageZeroDisposition(recordText: string, vitals: Record<string, unknown> | undefined): AgeZeroDisposition {
  const text = recordText.normalize("NFKC");
  if (INFANT.some((word) => text.includes(word))) return "infant";
  if (ADULT.some((word) => text.includes(word)) || adultRangeVitals(vitals)) return "disregarded";
  return "unconfirmed";
}
