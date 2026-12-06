import { foldCharacters, quoteStream, unique } from "./normalize.mjs";

export const evidenceFields = ["signs", "when", "neg", "dz", "mech"];
const discriminationParts = new Set(["识证", "方解", "论", "治法", "鉴别", "禁忌", "加减", "预后"]);
const remedy = /主之|治之|(?:宜|用|服|与|投|以)[^。；！？]{0,22}[汤丸散饮丹膏煎]/u;
const branchBoundary = /(?<=(?:主之|治之))[，,]|[。！？；;]+/gu;
const observation = /^(?:脉|舌|苔|头|牙|牵引|身|腰|面|唇|口|腹|脘|胁|胸|手|足|四肢|大便|小便|二便|寒多|热多|不饮水|欲饮水|吐|呕|喘|咳|喜寒|恶热|不食|满口)[^，。；：]{1,17}$/u;
const mechanism = /(?:[气血痰湿食火寒热风阴阳水精]|脾胃|命门|肾|肝|肺|心)(?:有余|不足|不运|失司|亏|虚|衰|损|郁|滞|阻|盛|旺|逆|陷|脱|结)|^属[痰火气血冷热湿]|^阴虚$|^阳虚$/u;
const nameOf = (s) => s.replace(/^《[^》]+》|〔[^〕]+〕$/gu, "");
const contains = (text, value) => {
  const needle = quoteStream(value);
  return Boolean(needle) && text.includes(needle);
};

export function isFormulaPrescription(quote, formula) {
  return remedy.test(foldCharacters(quote)) && unique([formula.name, ...(formula.written ?? [])].map(nameOf))
    .some((name) => contains(quoteStream(quote), name));
}

export function formulaBranch(quote, formula, peers = []) {
  const names = unique([formula.name, ...(formula.written ?? [])].map(nameOf)).sort((a, b) => b.length - a.length);
  const otherNames = unique(peers.map(nameOf)).filter((name) => !names.includes(name));
  const pieces = quote.split(branchBoundary).filter(Boolean);
  const anchor = (s) => {
    let clause = quoteStream(s);
    for (const other of otherNames) {
      const normalized = quoteStream(other);
      if (names.some((name) => normalized !== quoteStream(name) && normalized.includes(quoteStream(name)))) {
        clause = clause.replaceAll(normalized, "");
      }
    }
    return names.some((name) => contains(clause, name));
  };
  const hasOther = (s) => otherNames.some((name) => contains(quoteStream(s), name));
  const prescribed = pieces.map((text, i) => ({ text, i, folded: foldCharacters(text) }))
    .filter(({ folded }) => remedy.test(folded) || (folded.includes("者") && (anchor(folded) || hasOther(folded))));
  if (prescribed.length < 2) return {};
  const target = prescribed.filter(({ folded }) => anchor(folded) && !hasOther(folded));
  // 中途只有一处点名也可能是比较、合方或另一方的用药史。
  if (target.length !== 1 || prescribed.some(({ folded, i }) => i !== target[0].i && anchor(folded))) {
    return { needsReread: true };
  }
  return { branch: target[0].text.trim() };
}

export function positionKey(lineage, formula, position) {
  return JSON.stringify([lineage, formula?.name ?? "", formula?.sourceBook ?? formula?.book ?? "", formula?.variant ?? "",
    position.workId, position.line, position.spk, position.quote]);
}

export function cleanPosition(position, { lineage, formula, peers, diseases = [], patterns = [], correction } = {}) {
  const quote = correction?.quote ?? position.quote;
  const automatic = formula && discriminationParts.has(position.part) ? formulaBranch(quote, formula, peers) : {};
  const resolved = correction?.branch || correction?.needsReread ? correction : { ...automatic, ...correction };
  const { branch, needsReread } = resolved;
  const text = quoteStream(branch ?? quote);
  const next = { ...position, quote, ...(branch ? { branch } : {}), ...(needsReread ? { needsReread } : {}) };
  if (resolved.part) next.part = resolved.part;
  if (resolved.spk) next.spk = resolved.spk;
  if (resolved.role) next.role = resolved.role;
  for (const field of evidenceFields) {
    const values = resolved[field] ?? position[field] ?? [];
    const valid = needsReread ? [] : unique(values.filter((value) => contains(text, value)));
    if (valid.length || field === "signs" || field === "when" || field === "neg") next[field] = valid;
    else delete next[field];
  }

  if (!correction && !needsReread && lineage === "nourish-yin-danxi" && discriminationParts.has(next.part)) {
    const named = unique(diseases.filter((value) => contains(text, value) && !observation.test(foldCharacters(value))));
    const explanatory = unique([...patterns, ...next.when, ...next.signs].filter((value) =>
      mechanism.test(foldCharacters(value)) && contains(text, value) && !observation.test(foldCharacters(value))));
    if (named.length) next.dz = named;
    if (explanatory.length) next.mech = explanatory;
    next.signs = next.signs.filter((value) => !named.includes(value) && !explanatory.includes(value));
    next.when = next.when.filter((value) => !named.includes(value) && !explanatory.includes(value));
  }

  if (!correction && formula && !needsReread && next.origin !== "curated" && (next.part === "方解" || next.part === "论")
      && unique([formula.name, ...(formula.written ?? [])].map(nameOf)).some((name) =>
        foldCharacters(branch ?? quote).includes(foldCharacters(name) + "主之"))) {
    const preceding = (branch ?? quote).split(/[。！？；]/u).find((clause) => remedy.test(foldCharacters(clause)));
    const signs = preceding?.split(/[，、]/u).slice(0, -1).map((value) => value.trim())
      .filter((value) => observation.test(foldCharacters(value))) ?? [];
    if (signs.length) {
      next.part = "识证";
      next.signs = unique([...next.signs, ...signs]);
    }
  }

  if (branch) {
    next.says = branch;
    next.except = next.except.filter((value) => contains(text, value));
  }
  return next;
}

/** 已归档的复读仍要过生成时核对，避免手改、旧位置或其他分支的结果进库。 */
export function validateCorrection(position, correction, { allowExpansion = false } = {}) {
  const quote = correction.quote ?? position.quote;
  const branch = correction.branch ?? quote;
  if (typeof quote !== "string" || typeof branch !== "string" || !branch.trim()
      || [...quote].length < 8 || [...quote].length > 200
      || (!allowExpansion && quote !== position.quote) || !contains(quoteStream(quote), branch)
      || (quote !== position.quote && !contains(quoteStream(quote), position.quote))) return false;
  if (correction.part !== undefined && !discriminationParts.has(correction.part)) return false;
  if (!allowExpansion && Object.keys(correction).some((field) => !["part", "branch", ...evidenceFields].includes(field))) return false;
  return evidenceFields.every((field) => correction[field] === undefined ||
    Array.isArray(correction[field]) && correction[field].every((value) =>
      typeof value === "string" && contains(quoteStream(branch), value)));
}
