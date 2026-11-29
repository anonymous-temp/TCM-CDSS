import type { ClinicalReasoningResultV2 } from "./diagnosis-types";

/**
 * 开方提示词里给模型看的辨证结论（2026-11-29 第六十六轮 A「发布不重抽」）。
 *
 * 以前 M04 提示词把签名 M03 的 overview / pathogenesis / therapy / management 整块序列化进去。这些字段里有大量
 * 交付投影、对齐重写、定稿通读、依据重写会改的文字（辨病/辨证依据、鉴别、待核实、病位病性理由与依据、总体病机、
 * 红旗处置……）。只要某次发布改了其中一句措辞，同一份病历的开方提示词就不同，开方首轮整张重抽：第六十五轮配对回放里，
 * 病名、证名、兼证、锁定方都相同的 440 份里，药味变了 277 份。
 *
 * 这里只留开方真正据以组方的**结论**：病名、证名、兼证、锁定方与方向、治则治法、子治法、病位病性条目、病机链（节点号、
 * 患者事实、病机、治法方向）、流派、西医名与其依据事实。文字类字段不再进提示词；它们仍在签名载荷里，交付与审方照旧读全量。
 *
 * 只作用于展示给模型的那一块 JSON。与审方同源的派生上下文（高影响治法方向成立情况、知识库药味短名单、方剂检索、外治候选）
 * 仍读完整签名 M03——它们输出的是概念集合与名单，措辞改动不改变它们，且必须与合同判据逐字同源。
 */
export function m04PromptDecisionView(reasoning: ClinicalReasoningResultV2 | undefined, fallbackCompleteness?: unknown): Record<string, unknown> | undefined {
  if (!reasoning) return undefined;
  const overview = (reasoning.overview || {}) as Record<string, unknown>;
  const pathogenesis = (reasoning.pathogenesis || {}) as Record<string, unknown>;
  const therapy = (reasoning.therapy || {}) as Record<string, unknown>;
  const location = (pathogenesis.locationDifferentiation || {}) as Record<string, unknown>;
  const nature = (pathogenesis.natureDifferentiation || {}) as Record<string, unknown>;
  const chain = Array.isArray(pathogenesis.chain) ? pathogenesis.chain as Array<Record<string, unknown>> : [];
  const subTherapies = Array.isArray(therapy.subTherapies) ? therapy.subTherapies as Array<Record<string, unknown>> : [];
  const western = (reasoning.westernDiagnosis as { primary?: { name?: unknown; supportingFacts?: unknown } } | undefined)?.primary;
  const pick = <T extends Record<string, unknown>>(source: T, keys: readonly string[]): Record<string, unknown> =>
    Object.fromEntries(keys.filter((key) => source[key] !== undefined).map((key) => [key, source[key]]));
  return {
    stage: "diagnose",
    completeness: (reasoning as { completeness?: unknown }).completeness || fallbackCompleteness,
    overview: pick(overview, [
      "tcmDiseaseName", "primarySyndrome", "secondarySyndromes",
      "recommendedFormulaDirection", "recommendedFormulaNames", "formulaSelectionMode",
    ]),
    pathogenesis: {
      locationDifferentiation: pick(location, ["items"]),
      natureDifferentiation: pick(nature, ["items", "rootDeficiency", "branchExcess"]),
      chain: chain.map((node) => pick(node, ["nodeId", "patientFact", "pathogenesis", "therapyDirection"])),
    },
    therapy: {
      ...pick(therapy, ["overallPrinciple", "overallMethod"]),
      subTherapies: subTherapies.map((item) => pick(item, ["therapy", "targetPathogenesis", "priority"])),
    },
    lineageAdaptation: reasoning.lineageAdaptation,
    westernDiagnosis: western
      ? { primary: { name: western.name, supportingFacts: Array.isArray(western.supportingFacts) ? western.supportingFacts : [] } }
      : undefined,
  };
}
