import { governedFourCharacterMethodTerms } from "./clinical-governance-tables";
import { therapyItemAlreadyCovered } from "./tcm-therapy-phrasing";
import { splitTextbookDiseaseSubtype, textbookFormulaRowsForDisease, textbookRowCitable, textbookRowForSyndrome, textbookRowProvenance, textbookTherapyItems } from "./tcm-textbook-syndromes";

const termsOf = (value: string) => value.split(/[，,、；;。]/u).map(term => term.trim()).filter(Boolean);
const fourCharacters = (term: string) => /^\p{Script=Han}{4}$/u.test(term);

/** The signed method and the textbook quotation are independent of the display wording. */
export function treatmentMethodDisplay(method: string, disease: string, syndrome: string) {
  const original = termsOf(method);
  if (!original.length) return { text: "", reference: "" };
  const row = textbookRowForSyndrome(disease, syndrome);
  const source = row && row.syndromeName === syndrome && textbookRowCitable(row) ? termsOf(row.therapy) : [];
  const references = new Set<string>();
  const selected = new Set<string>();
  const unresolved: string[] = [];
  const existing = original.filter(fourCharacters);
  const attested = (term: string) => textbookTherapyItems().has(term) || governedFourCharacterMethodTerms().includes(term);

  // When the signed plan already uses four-character items, the book is still
  // cited independently as the reference for this exact disease and syndrome.
  if (row && source.length && (original.every(fourCharacters) || original.some(term => source.includes(term)))) {
    const label = original.some(term => source.includes(term)) ? "" : "本病证教材原文：";
    references.add(label + textbookRowProvenance(row) + "：" + row.therapy);
  }
  if (!source.length && original.every(fourCharacters)) {
    const { disease: chapter, subtype } = splitTextbookDiseaseSubtype(disease);
    const chapterRows = textbookFormulaRowsForDisease(disease).filter(candidate =>
      candidate.disease === chapter && textbookRowCitable(candidate));
    const subtypeRow = subtype && chapterRows.find(candidate => candidate.syndromeName === subtype);
    if (subtypeRow) references.add("本病分型教材原文：" + textbookRowProvenance(subtypeRow) + "：" + subtypeRow.therapy);
    else if (row && chapterRows.some(candidate => candidate.id === row.id) &&
        termsOf(row.therapy).some(term => original.includes(term))) {
      references.add("同病相关证型教材原文：" + textbookRowProvenance(row) + "：" + row.therapy);
      const additional = original.filter(term => !termsOf(row.therapy).includes(term));
      if (additional.length) references.add("本例辨证另取" + additional.join("、") + "，该项未见于上述原文");
    }
  }
  for (const term of original) {
    if (fourCharacters(term)) {
      selected.add(term);
      continue;
    }
    // Retain each original two-character concept. Only attested terms can be used.
    if (source.includes(term) && /^\p{Script=Han}{6}$/u.test(term)) {
      const units = [term.slice(0, 2), term.slice(2, 4), term.slice(4)];
      const candidates = [units[0] + units[1], units[1] + units[2], units[0] + units[2]].filter(attested);
      // 六字治法是三个概念，拆成两个四字项必然有一个概念说两遍（「清热凉血，凉血祛风」「健脾温阳，温阳利水」），
      // 百例终审里凡这样拆的都被判治法重复。只在第三个概念已由同一治法的其他项承担时取一个四字项；否则照教材原文呈现。
      const others = [...existing, ...selected].join("，");
      const part = candidates.find(part => existing.length + selected.size + 1 <= 3 && units.every(unit =>
        [...existing, ...selected, part].some(item => item.startsWith(unit) || item.endsWith(unit)) ||
        (others && therapyItemAlreadyCovered(unit, others))));
      if (part) {
        selected.add(part);
        continue;
      }
    }
    unresolved.push(term);
  }
  // 拆不成四字、或拆后超过三项时照原文呈现：正文不出现「待核」之类的流程用语。
  if (unresolved.length || selected.size > 3) return { text: original.join("，"), reference: [...references].join("；") };
  return { text: [...selected].join("，"), reference: [...references].join("；") };
}
