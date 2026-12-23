import source from "../data/tcm-syndrome-name-policy.source.json" with { type: "json" };
import { resolveNationalStandardTcmSyndromeTerm, resolveTcmSyndromeTerm } from "./clinical-governance-tables";
import { sanitizeFreeTextForModel } from "./diagnosis-safety";
import { diseaseEvidenceGroups } from "./m03-disease-evidence";

type Candidate = { name: string; standardRef: string; groups: string[][] };
type SourceRef = { book: string; line: number; quote: string };
/**
 * 寒热分不清时，本病有没有比「某气失调」更贴切的规范名（第一一四轮，2026-12-22）。
 *
 * 甲方真实流量 461 份里咳嗽、感冒 90 份写成肺气上逆证、肺卫不和证这类功能失常名，大多是起病几天、带着流涕咽痛的外感；
 * 模型自己的分析也写着「邪犯于肺」，只是中性名单里没有外感的名可选。国标有风邪犯肺证、风邪袭表证，《方剂学》止嗽散
 * 主治就是「风邪犯肺之咳嗽证」。guidance 逐字进提示词的本病那一行（只有候选里有本病的病例才附），何时用、何时按寒热定型由模型判断；
 * ungovernedForms 是模型对同一意思的不规范写法，交付时换成规范名。
 */
type Undifferentiated = { name: string; standardRef: string; sourceRef: SourceRef; guidance: string; ungovernedForms: string[] };
type DiseasePolicy = { sourceRef: SourceRef; undifferentiated?: Undifferentiated; candidates: Candidate[] };
const policies: Record<string, DiseasePolicy> = source.diseaseNeutralPolicy;

export const diseaseNeutralPolicyEnabled = () => process.env.CDSS_M03_DISEASE_NEUTRAL_POLICY !== "false";

export function diseaseNeutralPolicy(disease: string): DiseasePolicy | undefined {
  return diseaseNeutralPolicyEnabled() ? policies[disease.trim().split(/[（(]/u)[0]] : undefined;
}

function matchingCandidates(policy: DiseasePolicy, record: string): Candidate[] {
  return policy.candidates.filter((candidate) =>
    resolveNationalStandardTcmSyndromeTerm(candidate.name)?.standardTerm === candidate.name &&
    resolveTcmSyndromeTerm(candidate.name).entry?.termClass === "clinical_term" &&
    Boolean(diseaseEvidenceGroups(record, candidate.groups)));
}

export function supportedDiseaseNeutralName(disease: string, record: string, reportMissing = false): string | undefined {
  const policy = diseaseNeutralPolicy(disease);
  if (!policy) {
    if (reportMissing && diseaseNeutralPolicyEnabled()) console.info("[tcm-cdss:telemetry] m03_disease_neutral_policy", { reason: "disease_not_covered" });
    return undefined;
  }
  const fitting = matchingCandidates(policy, record);
  if (fitting.length === 1) return fitting[0].name;
  if (reportMissing) console.info("[tcm-cdss:telemetry] m03_disease_neutral_policy", { reason: fitting.length ? "ambiguous" : "no_supported_candidate" });
}

/** 同一意思的不规范写法（感冒「肺卫表证」）换成本病的规范名（风邪袭表证）；别的名原样返回 undefined。 */
export function undifferentiatedSyndromeReplacement(disease: string, name: string): string | undefined {
  const own = diseaseNeutralPolicy(disease)?.undifferentiated;
  return own?.ungovernedForms.includes(name.trim()) ? own.name : undefined;
}

/** 只定了外感风邪、没有分寒热的规范名（风邪犯肺证、风邪袭表证）。 */
export function undifferentiatedExteriorName(name: string): boolean {
  return Object.values(policies).some((policy) => policy.undifferentiated?.name === name.trim());
}

export function diseaseNeutralCategoryName(name: string): boolean {
  return source.categoryNames.some((category) => category.replace(/证$/u, "") === name.trim().replace(/证$/u, ""));
}

export function diseaseNeutralPrompt(diseases: readonly string[], record: string): string {
  if (!diseaseNeutralPolicyEnabled()) return "";
  const lines = [...new Set(diseases)].flatMap((disease) => {
    const policy = diseaseNeutralPolicy(disease);
    if (!policy) return [];
    const supported = matchingCandidates(policy, record);
    const { book, line, quote } = policy.sourceRef;
    return [`- ${disease}｜《${book}》${line}「${quote.split("。")[0]}。」｜本例条件已印证的具体候选：${supported.map((item) => `${item.name}（${sanitizeFreeTextForModel(diseaseEvidenceGroups(record, item.groups)!.join("、"))}）`).join("；") || "无"}${policy.undifferentiated ? `｜${policy.undifferentiated.guidance}` : ""}`];
  });
  if (!lines.length) return "";
  return ["\n【本病基本病机与中性证名】", ...lines].join("\n");
}
