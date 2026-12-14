import { pipelineMode } from "./pipeline-mode";

type Envelope = Record<string, unknown>;

function record(value: unknown): value is Envelope {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/**
 * Some proposals fill the misplaced array, then emit an empty array at the required path.
 * Resolve both copies before unknown-key stripping or compiler defaults. Never concatenate,
 * choose between two populated copies, or treat a value of the wrong type as empty.
 */
export function resolveM04ArrayPlacement(
  input: Envelope,
  rawCandidate: unknown = input.candidate,
): { value: Envelope; repairs: string[]; conflict?: string } {
  const original = { value: input, repairs: [] as string[] };
  if (pipelineMode() !== "v2") return original;
  const root = { ...input };
  const repairs: string[] = [];
  const candidate = record(rawCandidate) && rawCandidate !== input ? { ...rawCandidate } : undefined;
  function resolve(target: Envelope, shadow: Envelope, key: string) {
    if (!Object.hasOwn(target, key) || !Object.hasOwn(shadow, key)) return true;
    const rows = target[key];
    const extra = shadow[key];
    if (!Array.isArray(rows) || !Array.isArray(extra) || (rows.length && extra.length)) return false;
    if (extra.length) {
      target[key] = extra;
      repairs.push(`lifted_m04_nonempty_array:${key}`);
    } else {
      repairs.push(`removed_m04_empty_shadow:${key}`);
    }
    delete shadow[key];
    return true;
  }
  if (candidate) {
    if (Object.hasOwn(root, "nonPharma") && Object.hasOwn(candidate, "nonPharma")) {
      return { ...original, conflict: "/candidate/nonPharma" };
    }
    for (const key of ["modifications", "patentAndWestern"]) {
      if (!resolve(root, candidate, key)) return { ...original, conflict: `/candidate/${key}` };
    }
    root.candidate = candidate;
  }
  const owner = candidate && Object.hasOwn(candidate, "nonPharma") ? candidate : root;
  if (record(owner.nonPharma) && Object.hasOwn(root, "tcmTreatments")) {
    const group = { ...owner.nonPharma };
    if (!resolve(group, root, "tcmTreatments")) return { ...original, conflict: "/tcmTreatments" };
    owner.nonPharma = group;
  }
  return repairs.length ? { value: root, repairs } : original;
}
