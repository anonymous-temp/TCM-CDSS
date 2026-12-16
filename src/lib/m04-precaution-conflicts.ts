/**
 * 注意事项写「不宜滋补」「忌温燥」一类总括禁忌、加减却加补益药或温燥药的加减行号。只找不改。
 * 专写加减的取舍用（m04-final-delivery.server.ts，只在 CDSS_V1_REWRITE_OFF=orch.candidatePreparation 时走到）。
 */
import precautionSource from "../data/tcm-modification-precautions.source.json" with { type: "json" };
import { getTcmHerbFunctionCategories } from "./tcm-knowledge";
import { canonicalTcmHerbIdentity } from "./tcm-herb-canonical-identity";

const START = "<!-- DIAGNOSIS_JSON_START -->";
const END = "<!-- DIAGNOSIS_JSON_END -->";

type Json = Record<string, unknown>;
const record = (value: unknown): Json | undefined => value && typeof value === "object" && !Array.isArray(value) ? value as Json : undefined;

const stripNote = (name: string) => String(name || "").replace(/[（(][^）)]*[）)]/gu, "").replace(/\s+/gu, "").trim();
const identityOf = (name: string) => canonicalTcmHerbIdentity(stripNote(name)) || stripNote(name);

const PRECAUTION_AGAINST = precautionSource.rules.map((rule) => ({
  ...rule, pattern: new RegExp(rule.pattern, "u"),
}));

export function modificationsAgainstPrecautions(content: string): Array<{ modificationIndex: number }> {
  const start = content.lastIndexOf(START);
  const end = start >= 0 ? content.indexOf(END, start) : -1;
  if (start < 0 || end < 0) return [];
  let root: Json | undefined;
  try {
    root = record(JSON.parse(content.slice(start + START.length, end).trim()));
  } catch {
    return [];
  }
  const formula = record(root?.formula);
  const candidates: unknown[] = formula && Array.isArray(formula.candidates) ? formula.candidates : [];
  const herbs = record(candidates[0])?.herbs;
  if (!formula || !Array.isArray(herbs) || herbs.length === 0) return [];
  const modifications = (Array.isArray(formula.modifications) ? formula.modifications as unknown[] : []).map((row) => record(row) || {});
  const nonPharma = record(root!.nonPharma);
  const precautions = (nonPharma && Array.isArray(nonPharma.precautions) ? nonPharma.precautions as unknown[] : [])
    .filter((line): line is string => typeof line === "string");
  const conflicts: Array<{ modificationIndex: number }> = [];
  for (const rule of PRECAUTION_AGAINST) {
    if (!precautions.some((text) => rule.pattern.test(text))) continue;
    modifications.forEach((row, index) => {
      const action = String(row.action || row.actionType || "").trim();
      if (action !== "加" && action !== "add") return;
      const herb = stripNote(String(row.herbName || ""));
      if (!herb) return;
      const categories = getTcmHerbFunctionCategories(identityOf(herb) || herb).join("；");
      if (rule.herbCategories.some((name) => categories.includes(name))) conflicts.push({ modificationIndex: index });
    });
  }
  return conflicts;
}
