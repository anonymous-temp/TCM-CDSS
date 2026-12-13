/**
 * 编辑后处方的开方合同核对（服务端：审方路由、HIS 校验）。
 *
 * 2026-12-13 从 prescription-revision.ts 原样迁出：那份文件也被浏览器端药味工作台引入，
 * 这一个函数要整份开方合同（m04SemanticIssue 连带方剂目录等知识表），不该进前端包。代码逐字未改。
 */
import type { ClinicalReasoningResultV2 } from "./diagnosis-types";
import { canonicalTcmHerbIdentity, m04SemanticIssue } from "./diagnosis-stage-contract";
import { isKnownTcmHerbName } from "./tcm-knowledge";

export function editedPrescriptionSemanticIssue(
  reasoning: ClinicalReasoningResultV2 | null | undefined,
  candidateIndex: number,
  priorReasoning?: ClinicalReasoningResultV2 | null,
  clinicalContext = "",
  opposingDirectionOnly = false,
): string | undefined {
  const candidate = reasoning?.formula?.candidates?.[candidateIndex];
  if (!reasoning || reasoning.stage !== "prescribe" || !reasoning.formula || !candidate) return "candidate_missing";
  const names = candidate.herbs.map((herb) => canonicalTcmHerbIdentity(herb.name)).filter(Boolean);
  if (new Set(names).size !== names.length) return "duplicate_herb";
  const selectedReasoning: ClinicalReasoningResultV2 = {
    ...reasoning,
    formula: {
      ...reasoning.formula,
      candidates: [candidate],
      // Keep conditional modifications in the shared contract. They are not part of the current
      // dose-bearing candidate, but their drug identity, absence of dose text, trigger grounding,
      // and high-impact direction still have to be validated before a workbench version can reach HIS.
      modifications: reasoning.formula.modifications,
    },
  };
  return m04SemanticIssue(
    selectedReasoning,
    "",
    priorReasoning,
    isKnownTcmHerbName,
    true,
    true,
    true,
    false,
    clinicalContext,
    opposingDirectionOnly,
  );
}
