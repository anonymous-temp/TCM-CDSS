// 只接收已经取证的数值。时序、主语、否认以及复测语境仍由读病历的一层处理。
import type { PediatricVitalReference } from "./pediatric-vital-reference";

export type CurrentVitalMeasurements = {
  bloodPressure: { systolic: number; diastolic: number } | null;
  temperature: number | null;
  pulse: number | null;
  respiration: number | null;
  spo2: number | null;
  invertedCriticalBloodPressure: { first: number; second: number } | null;
};

export type StructuredBloodPressureAssessment =
  | { status: "absent" }
  | { status: "invalid"; reason: "incomplete" | "format" | "range" | "order"; value?: { systolic: number; diastolic: number } }
  | { status: "valid"; value: { systolic: number; diastolic: number } };

export function assessPressureNumbers(systolic: number | null, diastolic: number | null): StructuredBloodPressureAssessment {
  if (systolic == null || diastolic == null) return { status: "invalid", reason: "format" };
  if (systolic < 40 || systolic > 300 || diastolic < 20 || diastolic > 200) {
    // 录入范围外照旧要求复核；收缩压高于舒张压且都大于 0 时仍是读数（35/20 是休克，不是格式错误；I7）。
    return systolic > diastolic && diastolic > 0
      ? { status: "invalid", reason: "range", value: { systolic, diastolic } }
      : { status: "invalid", reason: "range" };
  }
  if (systolic <= diastolic) return { status: "invalid", reason: "order" };
  return { status: "valid", value: { systolic, diastolic } };
}

type Pressure = NonNullable<CurrentVitalMeasurements["bloodPressure"]>;

export function severePressure(bp: Pressure): boolean {
  return bp.systolic >= 180 || bp.diastolic >= 120;
}

export function severeObstetricPressure(bp: Pressure): boolean {
  return bp.systolic >= 160 || bp.diastolic >= 110;
}

export function bloodPressureIsCritical(
  bp: { systolic: number; diastolic: number } | null,
  pediatric?: PediatricVitalReference,
): boolean {
  if (!bp) return false;
  if (severePressure(bp)) return true;
  // 未满 10 岁按 PALS 年龄低血压线（新生儿<60、婴儿<70、1～10 岁<70+2×岁）；成人的收缩压≤80/舒张压≤45
  // 会把健康婴幼儿（收缩压 80～100、舒张压 40～55）判成休克风险。
  if (pediatric?.systolicHypotensionBelow != null) return bp.systolic < pediatric.systolicHypotensionBelow;
  return bp.systolic <= 80 || bp.diastolic <= 45;
}

export function pressureNeedsRepeat(bp: Pressure, pediatric?: PediatricVitalReference): boolean {
  return !bloodPressureIsCritical(bp, pediatric) && pediatric?.systolicHypotensionBelow == null
    && (bp.systolic <= 90 || bp.diastolic <= 50);
}

function bloodPressureReviewPriority(value: Pressure | null): number {
  if (!value) return 0;
  if (bloodPressureIsCritical(value)) return 3;
  return pressureNeedsRepeat(value) ? 2 : 1;
}

/**
 * 体征的常规录入范围（I7，2026-12-13 安全穷举）。超出它的值照旧进 missingItems 请医生复核（vitals_invalid），
 * 但在危险一侧（心率/呼吸两侧、血氧偏低、体温两侧）仍是读数、照常按阈值出红旗：此前解析器把边界外一律当成无效录入，
 * 新生儿呼吸 65 次/分从红旗降成「需复核」，血氧 45%、体温 28℃、心率 300 次/分同理（更差的读数得到更轻的结论）。
 * 0 是 HIS 未测时的占位写法，只复核、不当读数；血氧 >100%、小数写法（0.95）不是危险侧读数。
 */
export const VITAL_ENTRY_RANGES = {
  pulse: { min: 20, max: 250 },
  respiration: { min: 5, max: 60 },
  spo2: { min: 50, max: 100 },
  temperature: { min: 30, max: 45 },
} as const;

const VITAL_ENTRY_RANGE_TEXT = { pulse: "20-250次/分", respiration: "5-60次/分", spo2: "50-100%", temperature: "30-45℃" } as const;
/** 录入范围外的危急读数在红旗里写明「超出常规录入范围，请先核实」：不当成确定的危急值，也不因此降成只要求重录。 */
export function vitalEntryRangeNote(kind: keyof typeof VITAL_ENTRY_RANGES, value: number): string {
  const range = VITAL_ENTRY_RANGES[kind];
  return value < range.min || value > range.max ? `（读数超出常规录入范围 ${VITAL_ENTRY_RANGE_TEXT[kind]}，请立即核实是否录入错误；核实前按危急值处理）` : "";
}

/**
 * 叙述文字（现病史、主诉、对话）里的体征数只认常规录入范围内的：叙述里越界的数多是笔误——甲方标准病例1「发热后测得体温27.5℃」
 *（体温应为37.5℃），按读数会报低体温红旗。叙述越界数照旧只进复核（invalid*Values）。结构化体征栏的越界危险侧读数仍出红旗（I7）。
 */
export function withinEntryRangeOnly(kind: keyof typeof VITAL_ENTRY_RANGES, value: number | null, entryRangeOnly: boolean): number | null {
  if (!entryRangeOnly || value == null) return value;
  return value >= VITAL_ENTRY_RANGES[kind].min && value <= VITAL_ENTRY_RANGES[kind].max ? value : null;
}

export function pulseReading(match: RegExpMatchArray): number | null {
  const value = Number(match[1] ?? match[2]);
  return Number.isFinite(value) && value > 0 ? value : null;
}

export function respirationReading(match: RegExpMatchArray): number | null {
  const value = Number(match[1]);
  return Number.isFinite(value) && value > 0 ? value : null;
}

export function spo2Reading(raw: string | undefined): number | null {
  const value = Number(raw);
  return Number.isFinite(value) && value >= 1 && value <= VITAL_ENTRY_RANGES.spo2.max ? value : null;
}

type VitalKey = keyof typeof VITAL_ENTRY_RANGES;
type Band = "criticalHigh" | "criticalLow" | "reviewHigh" | "reviewLow" | "normal";

// 结构化和叙述读数的选择、单项红旗、复测建议共用这一套边界。
export function vitalBand(kind: VitalKey, value: number, pediatric?: PediatricVitalReference): Band {
  switch (kind) {
    case "temperature":
      if (value >= 40) return "criticalHigh";
      if (value < 35) return "criticalLow";
      if (value >= 39) return "reviewHigh";
      if (value < 36) return "reviewLow";
      return "normal";
    case "pulse":
      if (value >= (pediatric?.pulseRedFlagFrom ?? 150)) return "criticalHigh";
      if (value < 40) return "criticalLow";
      if (value >= (pediatric?.pulseAdvisoryFrom ?? 120)) return "reviewHigh";
      if (value < 50) return "reviewLow";
      return "normal";
    case "respiration":
      if (value >= (pediatric?.respirationRedFlagFrom ?? 35)) return "criticalHigh";
      if (value <= 8) return "criticalLow";
      if (value >= (pediatric?.respirationAdvisoryFrom ?? 25)) return "reviewHigh";
      return "normal";
    case "spo2":
      if (value <= 89) return "criticalLow";
      if (value <= 91) return "reviewLow";
      return "normal";
  }
}

export function isCriticalVital(kind: VitalKey, value: number, pediatric?: PediatricVitalReference): boolean {
  const band = vitalBand(kind, value, pediatric);
  return band === "criticalHigh" || band === "criticalLow";
}

export function selectVital(kind: VitalKey, primary: number | null, secondary: number | null, pediatric?: PediatricVitalReference): number | null {
  if (secondary != null && vitalBand(kind, secondary, pediatric) !== "normal") return secondary;
  return primary ?? secondary;
}

// 同等优先级时保持结构化栏优先。这里沿用跨来源比较的统一分档，最终风险仍按年龄核算。
export function selectBloodPressure(primary: Pressure | null, narrative: { bp: Pressure | null; priorEpisode: boolean }): Pressure | null {
  if (narrative.priorEpisode && primary) return primary;
  return bloodPressureReviewPriority(narrative.bp) > bloodPressureReviewPriority(primary) ? narrative.bp : primary;
}
