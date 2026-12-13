import type { ClinicalReasoningResultV2 } from "./diagnosis-types";
// 服务端与既有调用方入口：药名身份用本地知识库归一；同步逻辑在 prescription-revision-core.ts（唯一实现）。
// 医生页面不引入本文件（会把药名身份知识表整份带进页面），改用 prescription-revision-core + herb-safety-facts。
import { canonicalTcmHerbIdentity } from "./tcm-herb-canonical-identity";
import {
  filterModificationsForEditedHerbs as filterModificationsWithIdentity,
  synchronizeEditedCandidate as synchronizeWithIdentity,
} from "./prescription-revision-core";

export {
  canRequestEditedPrescriptionAdvice,
  editedPrescriptionIssueMessage,
  hasIncompleteEditedHerb,
  invalidatePrescriptionContractAfterEdit,
  isValidEditedHerbDose,
  type HerbIdentity,
} from "./prescription-revision-core";

type Formula = NonNullable<ClinicalReasoningResultV2["formula"]>;
type Candidate = Formula["candidates"][number];
type Herb = Candidate["herbs"][number];

export function synchronizeEditedCandidate(candidate: Candidate, herbs: Herb[]): Candidate {
  return synchronizeWithIdentity(candidate, herbs, canonicalTcmHerbIdentity);
}

export function filterModificationsForEditedHerbs(
  modifications: Formula["modifications"],
  originalHerbs: Herb[],
  editedHerbs: Herb[],
): Formula["modifications"] {
  return filterModificationsWithIdentity(modifications, originalHerbs, editedHerbs, canonicalTcmHerbIdentity);
}
