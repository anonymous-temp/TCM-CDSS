import slice from "../data/clinical-vocabulary-patient-prohibitions.json" with { type: "json" };

/**
 * 患者随访/调护文本禁述词的小入口（2026-12-13 G7 前端包拆分）。受治理来源
 * tcm-patient-instruction-prohibitions.source.json；数据是全量 clinical-vocabulary-derived.json
 * 里 patientInstructionProhibitions 段的逐字切片。clinical-vocabulary.ts 原样转出这里的函数。
 */

const GROUPS = (slice as unknown as { patientInstructionProhibitions?: Record<string, string[]> })
  .patientInstructionProhibitions || {};

/**
 * 患者随访/调护文本的禁述词命中项。
 *
 * M05 临床内容交给模型撰写后，「不得变成第二张处方」这条边界的失败方向是**不安全**的——
 * 漏收一个词等于放行模型写出「可自行减量」，而不是像其他兜底那样回落模板。
 * 所以它不能是代码内手写词表，必须可审核、带依据、能被回归钉住。
 */
export function patientInstructionProhibitionsIn(text: string): string[] {
  const value = String(text || "").replace(/\s+/g, "");
  if (!value) return [];
  return [...new Set(Object.values(GROUPS).flat().filter((term) => term && value.includes(term)))];
}

/** 供回归钉住：受治理禁述词总数（防止源表被清空后本层静默失效）。 */
export function patientInstructionProhibitionCount(): number {
  return Object.values(GROUPS).flat().length;
}
