import diagnosticsCriteria from "../data/tcm-diagnostics-syndrome-criteria.json";
import mechanismTable from "../data/tcm-syndrome-mechanisms.json";

export interface TextbookMechanismFinding {
  readonly finding: string;
  readonly mechanism: string;
  readonly line: number;
}

interface MechanismEvidence {
  readonly mechanism: string;
  readonly findings: readonly TextbookMechanismFinding[];
}

export interface TextbookRowMechanism extends MechanismEvidence {
  readonly source: { readonly book: string; readonly line: number; readonly kind: string };
}

export interface DiagnosticsSyndromeMechanism extends MechanismEvidence {
  readonly line: number;
}

const byRow = new Map<string, TextbookRowMechanism>(Object.entries(mechanismTable.byRow));
const bySyndrome = new Map<string, DiagnosticsSyndromeMechanism>(Object.entries(mechanismTable.bySyndrome));
const criteriaNames = new Set(diagnosticsCriteria.entries.map(entry => entry.name));
const aliases = new Map<string, string>(Object.entries(diagnosticsCriteria.aliases));

export function syndromeMechanismForRow(rowId: string): TextbookRowMechanism | undefined {
  return byRow.get(rowId);
}

export function syndromeMechanismForName(syndromeName: string): DiagnosticsSyndromeMechanism | undefined {
  // 与 diagnosticsCriteriaFor 一样，先查教材原名和已有别名，再查虚证后缀变体。
  const clean = syndromeName.normalize("NFKC").replace(/[\s，,。．.；;：:、（）()“”"'‘’！!？?]/gu, "");
  if (!clean) return undefined;
  const name = clean.endsWith("证") ? clean : `${clean}证`;
  const canonical = (value: string) => criteriaNames.has(value) ? value : aliases.get(value);
  const exact = canonical(name);
  if (exact) return bySyndrome.get(exact);
  for (const suffix of diagnosticsCriteria.nameSuffixVariants) {
    if (name.endsWith(suffix)) {
      const variant = canonical(`${name.slice(0, -suffix.length)}虚证`);
      if (variant) return bySyndrome.get(variant);
    }
  }
  return undefined;
}
