import { quoteGroundedInText } from "./verbatim-quote";
import "server-only";
import { rationaleDeniesSecondary } from "./m03-secondary-syndrome-consistency.server";
import type { ClinicalReasoningResultV2 } from "./diagnosis-types";
import { engineeringJargonInText, resolveNationalStandardTcmSyndromeTerm } from "./clinical-governance-tables";
import { findInternalEngineeringTags } from "./internal-tag-hygiene";
import { projectDeliveredReasoning, rationaleConclusionAlignedWithSyndrome, withoutOrphanMechanismFragments, withoutTrailingFragment } from "./delivered-surface";
import { isLineageLensSentence, lineageLensSubject } from "./tcm-lineages";
import { clauseLocalMentionPolarityAt } from "./diagnosis-safety";
import { filterAnsweredFinalRationaleUncertainties } from "./pathogenesis-columns";
import namesLexicon from "../data/tcm-syndrome-lexicon.json";
import criteriaLexicon from "../data/tcm-diagnostics-syndrome-criteria.json";
import rules from "../data/m03-final-rationale-policy.source.json";
import { hasCurrentRationaleQuote, type FinalRationaleContext, type Inspection } from "./m03-final-rationale-context.server";
import { unsupportedRationaleElements } from "./m03-final-rationale-elements.server";
import { rationaleMentionsChiefSymptom } from "./m03-rationale-coverage.server";
import { parseRationaleOutline, type RationaleProse, type RationaleRejection } from "./m03-final-rationale-outline.server";

export type RationalePair = { tcmDiseaseRationale: string; tcmDiagnosticRationale: string };
export type RationaleVerdict = { ok: true; pair: RationalePair; softAccepted?: true; reasons?: RationaleRejection[]; tolerated?: RationaleRejection[] }
  | { ok: false; reasons: RationaleRejection[] };
/** 给定时，全部拒因都过它才放行（两稿取一只在「软原因」上做，见 softRationaleReason）。 */
export type RationaleTolerance = (reason: RationaleRejection, prose: { x: string; y: string }) => boolean;
export const rationaleLength = (value: string) => [...value.replace(/\s/gu, "")].length;
const clauses = (value: string) => value.split(/[。；;]/u).map((clause) => clause.trim()).filter(Boolean);
const unclosed = (value: string) => [["（", "）"], ["(", ")"], ["“", "”"], ["「", "」"], ["《", "》"]].some(([left, right]) =>
  value.split(left).length !== value.split(right).length);
const reassessment = new RegExp(rules.reassessment, "u");

/**
 * 「软原因」（第一一六轮，两稿取一的唯一判据处）：只是写法、覆盖面或篇幅上的毛病，不涉及患者事实、定稿证名和可见文字是否完整。
 * 引文对不回病历、证名或病名不符、撤回定稿、残句、内部用语、流派句、开方沿用会改字、核对删改都是硬原因。
 * 舌脉「已记载却写成未记录」是事实错（带原文片段），只是没展开说（不带片段）才算软。
 */
export function softRationaleReason(reason: RationaleRejection, prose: { x: string; y: string }): boolean {
  if (reason.code === "disease_element" || reason.code === "chief_missing" || reason.code === "inspection_missing_disclosure") return true;
  if (reason.code === "inspection_recorded") return !reason.phrase;
  if (reason.code !== "text_length") return false;
  const length = rationaleLength(reason.field === "x" ? prose.x : prose.y);
  return reason.field === "x" ? length >= 15 && length <= 160 : length >= 80 && length <= 400;
}
const boundedGap = new RegExp(rules.boundedGap, "u");
const endpoint = /[属为示见因与从以由呈伴并且及而、，：；]作?\s*。$/u;
const anchoredSyndrome = new RegExp(rules.namedSyndromeLead, "gu");
const namedSyndromes = [...new Set([
  ...namesLexicon.entries.filter((row) => row.termClass === "clinical_term").flatMap((row) =>
    [row.standardTerm, ...("standardAliases" in row ? row.standardAliases || [] : [])]),
  ...criteriaLexicon.entries.map((row) => row.name),
  ...Object.keys(criteriaLexicon.aliases),
])].filter((name) => name.endsWith("证")).sort((a, b) => b.length - a.length);

function hasForeignSyndrome(value: string, allowed: readonly string[], anyMention = false): string | undefined {
  let remaining = value;
  for (const name of [...allowed].sort((a, b) => b.length - a.length)) remaining = remaining.replaceAll(name, " ");
  const named = namedSyndromes.find((name) => {
    const at = remaining.indexOf(name);
    if (at < 0) return false;
    if (anyMention || name !== "表证") return true;
    // A diagnostic axis in a missing-data clause is not a second named syndrome.
    return !boundedGap.test(remaining.slice(at).split(/[。；;]/u)[0]) &&
      clauseLocalMentionPolarityAt(remaining, at) === "affirmed";
  });
  if (named) return named;
  for (const match of remaining.matchAll(anchoredSyndrome)) {
    const text = match[1].replace(new RegExp(rules.syndromePredicateTail, "u"), "");
    if (resolveNationalStandardTcmSyndromeTerm(text)) return text;
  }
}

const primaryRole = new RegExp(rules.primaryRole, "u");
const secondaryRole = new RegExp(rules.secondaryRole, "u");
function syndromeMentions(value: string, names: readonly string[]) {
  const mentions = names.flatMap((name) => {
    const positions: Array<{ name: string; at: number; end: number }> = [];
    if (!name) return positions;
    for (let at = value.indexOf(name); at !== -1; at = value.indexOf(name, at + name.length)) {
      positions.push({ name, at, end: at + name.length });
    }
    return positions;
  }).sort((a, b) => a.at - b.at || b.end - a.end);
  return mentions.filter((mention, index) =>
    !mentions.slice(0, index).some((prior) => prior.at <= mention.at && prior.end >= mention.end));
}

function hasRoleReversal(value: string, names: readonly string[]): boolean {
  for (const segment of value.split(/[，,。；;、]/u)) {
    const mentions = syndromeMentions(segment, names);
    for (const [index, { name, at, end }] of mentions.entries()) {
      const before = segment.slice(mentions[index - 1]?.end ?? 0, at).trim();
      const after = segment.slice(end, mentions[index + 1]?.at).trim();
      if (name === names[0] && (secondaryRole.test(before) || /兼$/u.test(before) || /^为兼证/u.test(after))) return true;
      if (name !== names[0] && (primaryRole.test(before) || /^为主证/u.test(after))) return true;
    }
  }
  return false;
}

type Reject = (code: string, field: string, phrase?: string) => void;

const inspectionProse = {
  tongue: { marker: "舌", missing: new RegExp(rules.tongueMissing, "u"), affix: new RegExp(rules.tongueTermAffix, "gu") },
  pulse: { marker: "脉", missing: new RegExp(rules.pulseMissing, "u"), affix: /^脉|脉$/gu },
};

/** A component may be compacted or reordered in prose. Count its characters without its field label. */
function verifyInspection(field: Inspection, prose: string, context: FinalRationaleContext, reject: Reject) {
  const key = field === "tongue" ? "t" : "p";
  const readings = context.input[field];
  const { marker, missing, affix } = inspectionProse[field];
  const declaredMissing = prose.match(missing)?.[0];
  if (!readings.length) {
    if (!declaredMissing) reject("inspection_missing_disclosure", key);
    return;
  }
  // 「苔薄白，未见寒热偏盛」这一句没有「舌」字，同样是在交代舌象。
  const passages = clauses(prose).filter((clause) => clause.includes(marker) || (field === "tongue" && clause.includes("苔")));
  if (declaredMissing || !passages.length || readings.some(({ term }) => {
    const component = [...term.replace(affix, "").replace(/[^\p{Script=Han}]/gu, "")];
    return !passages.some((passage) => component.filter((char) => passage.includes(char)).length * 2 >= component.length);
  })) reject("inspection_recorded", key, declaredMissing);
}

const lineageSubjects = Object.entries(rules.lineageAliases).flatMap(([code, aliases]) =>
  aliases.map((subject) => [code, subject, new RegExp(`^(?:从|按)?${subject}${rules.lineageAttributionTail}`, "u")] as const));
const attributedLineage = (part: string) => lineageSubjects.find(([, subject, pattern]) =>
  lineageLensSubject(part, [subject]) === subject || pattern.test(part))?.[0];
const lineageLens = (part: string) => isLineageLensSentence(part) || Boolean(attributedLineage(part));
const lineagePassages = (value: string) => clauses(value).filter(lineageLens);

function verifyLineage(outline: RationaleProse, context: FinalRationaleContext, reject: Reject) {
  const { lineage } = context.input;
  const embedded = lineagePassages(outline.y)[0];
  const diseaseLens = lineagePassages(outline.x)[0];
  if (diseaseLens) reject("lineage_disease", "x", diseaseLens);
  if (!lineage) {
    const unsolicited = embedded || outline.l;
    if (unsolicited !== null && unsolicited !== undefined) reject("lineage_unsolicited", embedded ? "y" : "l", unsolicited);
    return;
  }
  if (embedded) reject("lineage_embedded", "y", embedded);
  // 流派句沿用旧稿里已过流派核对的那一句（validateRationalePair 接上），模型不再写。
}

function verifyCertainty({ x, y, l }: RationaleProse, context: FinalRationaleContext, reject: Reject) {
  const { disease, names, resolution } = context.input.conclusion;
  if (resolution !== "resolved") return;
  const withdrawnDisease = clauses(x).find((clause) => reassessment.test(clause) &&
    (clause.includes(disease) || new RegExp(rules.missingResolvedDisease, "u").test(clause)));
  if (withdrawnDisease) reject("disease_retracted", "x", withdrawnDisease);
  for (const [field, value] of [["y", y], ["l", l || ""]] as const) {
    const withdrawnSyndrome = clauses(value).find((clause) => reassessment.test(clause) &&
      (names.some((name) => clause.includes(name)) || new RegExp(rules.missingResolvedName, "u").test(clause)));
    if (withdrawnSyndrome) reject("syndrome_retracted", field, withdrawnSyndrome);
  }
}

function verifySentence(value: string, field: string, reject: Reject) {
  if (unclosed(value) || /[{}<>\[\]\n\r]|^\s*(?:辨病依据|辨证依据)\s*[:：]/u.test(value) ||
    !/。$/u.test(value) || endpoint.test(value) ||
    withoutTrailingFragment(value) !== value || withoutOrphanMechanismFragments(value) !== value) reject("text_fragment", field);
  if (engineeringJargonInText(value).length || findInternalEngineeringTags(value).length || /模型输出|提示词/u.test(value)) reject("text_engineering", field);
  const internal = value.match(new RegExp(rules.internalRationaleWording, "u"))?.[0];
  if (internal) reject("text_internal", field, internal);
}

export function validateRationaleProse(prose: RationaleProse, context: FinalRationaleContext, tolerate?: RationaleTolerance): RationaleVerdict {
  const { x, l } = prose;
  const { disease, names } = context.input.conclusion;
  // 定稿依据是在交付面投影之后才写的，投影里那一步「结论句与交付证名对齐」管不到它（第五十九轮生产重测 R020：
  // 证候栏没有兼证，新写的依据末句却是「故辨为肝血不足证，兼湿滞」）。这里对新写的辨证依据做同一步：没立的兼证不在结论句里说「兼」。
  const y = rationaleConclusionAlignedWithSyndrome(prose.y, names[0] || "", names.slice(1));
  const reasons: RationaleRejection[] = [];
  const reject: Reject = (code, field, phrase) => reasons.push({ code, field, ...(phrase ? { phrase } : {}) });
  // 病名带括号分型时（泄泻（暴泻）、血证（鼻衄）），辨病段写出病名本体即可；分型在病名栏里。
  if (!x.includes(disease) && !x.includes(disease.replace(/（[^）]*）$/u, ""))) reject("disease_name", "x");
  const diseaseSyndrome = hasForeignSyndrome(x, [disease], true);
  // 「表证」「虚证」这类八纲类别词是在讲病的归属，不是证名（真模型首稿 8 例因此被拒）。
  if (diseaseSyndrome && !new RegExp(rules.genericSyndromeCategory, "u").test(diseaseSyndrome)) reject("disease_element", "x", diseaseSyndrome);
  const mentions = syndromeMentions(y, names);
  const starts = names.map((name) => mentions.find((mention) => mention.name === name)?.at ?? -1);
  if (starts.some((at, index) => at < 0 || (index > 0 && at <= starts[index - 1])) || hasRoleReversal(y, names)) reject("syndrome_name", "y");
  if (l && hasRoleReversal(l, names)) reject("syndrome_name", "l");
  // 新写的辨证依据否认了已交付的兼证（「故暂不属脱证」而兼证栏是心阳暴脱证，第七十轮交付 100 例 D096）：与证候栏自相矛盾，不采用，保留原依据。
  if (names.slice(1).some((secondary) => rationaleDeniesSecondary(secondary, y))) reject("secondary_denied", "y");
  for (const [field, value] of [["y", y], ["l", l || ""]] as const) {
    const foreignName = hasForeignSyndrome(value, names);
    if (foreignName) reject("foreign_syndrome", field, foreignName);
  }
  for (const [field, value] of [["x", x], ["y", y]] as const) {
    if (!context.input.chief.some(({ term }) => rationaleMentionsChiefSymptom(value, term))) reject("chief_missing", field);
  }
  verifyInspection("tongue", y, context, reject);
  verifyInspection("pulse", y, context, reject);
  verifyCertainty({ ...prose, y }, context, reject);
  verifyLineage({ ...prose, y }, context, reject);
  const xLength = rationaleLength(x);
  const yLength = rationaleLength(y);
  if (xLength < 20 || xLength > 120) reject("text_length", "x");
  if (yLength < 100 || yLength > 320) reject("text_length", "y");
  
  verifySentence(x, "x", reject);
  verifySentence(y, "y", reject);
  if (l) verifySentence(l, "l", reject);
  const tolerated = tolerate && reasons.length && reasons.every((reason) => tolerate(reason, { x, y })) ? reasons.splice(0) : [];
  if (reasons.length) return { ok: false, reasons };

  const pair = effectiveFinalRationalePair(context.root, { tcmDiseaseRationale: x, tcmDiagnosticRationale: y + (l || "") });
  const candidate = withFinalRationalePair(context.root, pair, context);
  const carried = projectDeliveredReasoning({ ...candidate, stage: "prescribe" }, { recordText: context.recordText });
  if (carried.overview.tcmDiseaseRationale !== pair.tcmDiseaseRationale) reject("m04_carryover_drift", "x");
  if (carried.overview.tcmDiagnosticRationale !== pair.tcmDiagnosticRationale) reject("m04_carryover_drift", "y");
  return reasons.length ? { ok: false, reasons } : { ok: true, pair, ...(tolerated.length ? { tolerated } : {}) };
}

export function validateRationalePair(
  raw: unknown, context: FinalRationaleContext, { revision = false, tolerate }: { revision?: boolean; tolerate?: RationaleTolerance } = {},
): RationaleVerdict {
  const parsed = parseRationaleOutline(raw);
  if (!parsed.outline) return { ok: false, reasons: parsed.reasons || [{ code: "invalid_json", field: "$" }] };
  const names = context.input.conclusion.names;
  const priorLens = context.input.lineage ? String(context.root.overview.tcmDiagnosticRationale || "").split("。").map((part) => part.trim())
    .filter((part) => part && lineageLens(part)).at(-1) : undefined;
  const lens = priorLens && !hasForeignSyndrome(priorLens, names) && !hasRoleReversal(priorLens, names) && rationaleLength(priorLens) <= 110 ? `${priorLens}。` : null;
  const outline = { ...parsed.outline, l: lens };
  const verdict = validateRationaleProse(outline, context, tolerate);
  const reasons = verdict.ok ? [] : verdict.reasons;
  const evidence = [
    ...outline.d.map((quote) => ({ quote, field: "d" })),
    ...outline.g.flatMap(([quotes]) => quotes.map((quote) => ({ quote, field: "g" }))),
  ];
  const alignment = new Map([...new Set(evidence.map(({ quote }) => quote))]
    .map((quote) => [quote, hasCurrentRationaleQuote(context, quote)]));
  // 辨病证据可以是阴性或正常的检查（「尿妊娠试验阴性」之于月经后期）：只要求逐字出自病历；分组证据仍须是本人本次肯定所见。
  // 引文只是提纲里的证据，成文另有病历事实核对；对不回的超过一半才整体拒（真链路上三分之一的门槛拒掉了 190 例里的 21 例）。
  const unaligned = evidence.filter(({ quote, field }) => !alignment.get(quote) && !(field === "d" && quoteGroundedInText(quote, context.recordText)));
  if (unaligned.length * 2 > evidence.length) {
    for (const { field, quote } of unaligned) reasons.push({ code: "quote_occurrence", field, phrase: quote });
  }
  if (reasons.length || !verdict.ok) return { ok: false, reasons };

  for (const [field, value] of [["y", outline.y], ...outline.g.map(([, mechanism]) => ["g", mechanism] as const)] as const) {
    for (const { phrase } of unsupportedRationaleElements(value, context.elements, context.recordText)) {
      if (!reasons.some((reason) => reason.field === field && reason.phrase === phrase)) reasons.push({ code: "foreign_element", field, phrase });
    }
  }
  if (!reasons.length) return verdict;
  // 证素越界是软规则：真模型上为它退修一次几乎改不掉（22 例采纳稿里 38 条仍在），只换来一倍时延；首稿即采纳并记遥测。
  void revision;
  return { ...verdict, softAccepted: true, reasons };
}

/**
 * 第一〇五轮真实流量配对（正式机 153 例记忆回放，Gemini 盲评有差别的 65 例）：定稿后重写的辨病依据不如模型原文 7:57
 * （重写常删掉病名鉴别那句、改成复述症状），重写的辨证依据更好 39:9。所以只采纳重写的辨证依据，
 * 辨病依据保留原文；原文没写到定稿病名（定稿时改过病名或分型）时仍用重写稿。
 */
export function effectiveFinalRationalePair(root: ClinicalReasoningResultV2, pair: RationalePair): RationalePair {
  const original = root.overview?.tcmDiseaseRationale;
  const disease = String(root.overview?.tcmDiseaseName || "").replace(/（[^）]*）|\([^)]*\)/gu, "").trim();
  if (typeof original !== "string" || !original.trim() || disease.length < 2 || !original.includes(disease)) return pair;
  return { ...pair, tcmDiseaseRationale: original };
}

export function withFinalRationalePair(root: ClinicalReasoningResultV2, pair: RationalePair, context: FinalRationaleContext): ClinicalReasoningResultV2 {
  const currentRecord = context.lines.filter((line) => line.current).map((line) => line.context).join("\n");
  const rows = root.pathogenesis.uncertainties;
  const uncertainties = rows && filterAnsweredFinalRationaleUncertainties(rows, currentRecord, root);
  return {
    ...root,
    overview: { ...root.overview, ...pair },
    pathogenesis: uncertainties === rows ? root.pathogenesis : { ...root.pathogenesis, uncertainties },
  };
}
