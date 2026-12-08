import "server-only";

import {
  enrichPrescriptionProvenance as enrichPrescriptionProvenanceCore,
  enrichReasoning as enrichReasoningCore,
} from "./tcm-formula-provenance";
import { classicEvidenceForFormulaNames } from "./tcm-classic-evidence.server";

export function enrichReasoning(
  ...args: Parameters<typeof enrichReasoningCore>
): ReturnType<typeof enrichReasoningCore> {
  return enrichReasoningCore(args[0], args[1], classicEvidenceForFormulaNames, args[3]);
}

export function enrichPrescriptionProvenance(
  content: string,
  clinicalContext?: string,
  signedPrior?: Parameters<typeof enrichPrescriptionProvenanceCore>[3],
): ReturnType<typeof enrichPrescriptionProvenanceCore> {
  return enrichPrescriptionProvenanceCore(content, clinicalContext, classicEvidenceForFormulaNames, signedPrior);
}
