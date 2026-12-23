import "server-only";

import {
  enrichPrescriptionProvenance as enrichPrescriptionProvenanceCore,
  enrichReasoning as enrichReasoningCore,
} from "./tcm-formula-provenance";
import { classicEvidenceForFormulaNames, classicExcerptForDelivery } from "./tcm-classic-evidence.server";

/** 写进处方的原典依据：摘录去掉排版标记，乱码的一条不写。 */
const classicEvidenceForPrescription = (formulaNames: string[]) => classicEvidenceForFormulaNames(formulaNames).flatMap((item) => {
  const excerpt = classicExcerptForDelivery(item.excerpt);
  return excerpt ? [{ ...item, excerpt }] : [];
});

export function enrichReasoning(
  ...args: Parameters<typeof enrichReasoningCore>
): ReturnType<typeof enrichReasoningCore> {
  return enrichReasoningCore(args[0], args[1], classicEvidenceForPrescription, args[3]);
}

export function enrichPrescriptionProvenance(
  content: string,
  clinicalContext?: string,
  signedPrior?: Parameters<typeof enrichPrescriptionProvenanceCore>[3],
): ReturnType<typeof enrichPrescriptionProvenanceCore> {
  return enrichPrescriptionProvenanceCore(content, clinicalContext, classicEvidenceForPrescription, signedPrior);
}
