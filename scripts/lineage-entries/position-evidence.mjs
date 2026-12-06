import { foldCharacters, quoteStream, unique } from "./normalize.mjs";

export const evidenceFields = ["signs", "when", "neg", "dz", "mech"];
const discriminationParts = new Set(["识证", "方解", "论", "治法", "鉴别", "禁忌", "加减", "预后"]);
const remedy = /主之|治之|(?:宜|用|服|与|投|以)[^。；！？]{0,22}[汤丸散饮丹膏煎]/u;
const branchBoundary = /(?<=(?:主之|治之))[，,](?!\s*或[^。；！？]{1,84}(?:皆可|之类))|[，,](?=\s*亦(?:宜|用|与|投))|[。！？；;]+/gu;
const nonFormulaTreatment = /(?:^|[，,])(?:当|宜|用)[汗吐下温清和](?:最[妙善]|为(?!主)|之|法|$)/u;
const sequentialPrescription = /^(?:先|继|续|遂|即|予|曾)(?:用|以|与|投|服)/u;
const sharedPrescription = /^亦(?:宜|用|与|投)/u;
const independentClause = /^(?:另|若|又若|一方|一云|或问|按[：:]|\S{0,12}(?:服后|服之[即遂]|既服|饮下))/u;
const observation = /^(?:脉|舌|苔|头|牙|牵引|身|腰|面|唇|口|腹|脘|胁|胸|手|足|四肢|大便|小便|二便|寒多|热多|不饮水|欲饮水|吐|呕|喘|咳|喜寒|恶热|不食|满口)[^，。；：]{1,17}$/u;
const observationCondition = /^(?:(?:中寒)?腹痛|(?:少|小)腹痛|(?:全)?不恶寒|(?:常)?(?:自汗|盗汗)|恶风寒?|发热|恶热|无汗|米谷不化|不喜饮食|懒言语|困倦嗜卧|身困|反胃|口渴|口干|泄泻|呕吐|脉[浮沉迟数滑涩弦紧缓微细洪虚实弱大小伏濡散]|舌[红绛淡紫青黑干润肿胖瘦有上]|苔[白黄厚薄腻黑灰])/u;
const contextualQualifier = /^(?:妇人|男妇|男子|老人|老年|年老|小儿|产[后後]|妊娠|孕|经[期后前]|春|夏|秋|冬|阳明|太阳|少阳|太阴|少阴|厥阴|上焦|中焦|下焦|卫分|气分|营分|血分|(?:初|久|暴)[病起]|病后|伤暑|饮食过伤|误服|误食|(?:表|里)证)/u;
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
  const pieces = [];
  let start = 0;
  for (const boundary of quote.matchAll(branchBoundary)) {
    if (boundary.index > start) pieces.push({ start, end: boundary.index, boundary: boundary[0] });
    start = boundary.index + boundary[0].length;
  }
  if (start < quote.length) pieces.push({ start, end: quote.length, boundary: "" });
  const clauses = pieces.map((piece) => ({ ...piece, folded: foldCharacters(quote.slice(piece.start, piece.end).trim()) }));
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
  const prescribed = clauses.flatMap((clause, index) => {
    const { folded } = clause;
    if (!remedy.test(folded) && !nonFormulaTreatment.test(folded)
        && !(folded.includes("者") && (anchor(folded) || hasOther(folded)))) return [];
    return [{ ...clause, index }];
  });
  if (prescribed.length < 2) return {};
  const targetIndex = prescribed.findIndex(({ folded }) => {
    if (!anchor(folded)) return false;
    if (!hasOther(folded)) return true;
    // 治法和适用情形先讲明，再以「或」并列选方；每方沿用该支适用情形。
    const options = folded.match(/[，,]或(.+)$/u)?.[1];
    return Boolean(options && !/者|主之|治之|(?:若|如)兼/u.test(options));
  });
  // 中途只有一处点名也可能是比较、合方或另一方的用药史。
  if (targetIndex < 0 || prescribed.some(({ folded }, i) => i !== targetIndex && anchor(folded))) {
    return { needsReread: true };
  }
  const target = prescribed[targetIndex];
  const shared = (folded) => sharedPrescription.test(folded)
    || [...names, ...otherNames].some((name) => {
      const clause = quoteStream(folded);
      const formula = quoteStream(name);
      return clause.startsWith(formula) && /^亦(?:主之|治之)(?:也|矣)?$/u.test(clause.slice(formula.length));
    });
  let first = targetIndex;
  while (first > 0 && prescribed[first].index === prescribed[first - 1].index + 1
      && shared(prescribed[first].folded)) first -= 1;
  const previous = prescribed[first - 1];
  let from = prescribed[first].index;
  while (!sequentialPrescription.test(prescribed[first].folded)
      && from > (previous?.index ?? -1) + 1 && !independentClause.test(clauses[from].folded)
      && !hasOther(clauses[from - 1].folded) && !anchor(clauses[from - 1].folded)
      && !/[！？]/u.test(clauses[from - 1].boundary)) from -= 1;
  return { branch: quote.slice(clauses[from].start, target.end).trim() };
}

export function positionKey(lineage, formula, position) {
  return JSON.stringify([lineage, formula?.name ?? "", formula?.sourceBook ?? formula?.book ?? "", formula?.variant ?? "",
    position.workId, position.line, position.spk, position.quote]);
}

// 补回提取时省掉的虚词。只收原文切片，词序、实词与否定必须原样对应。
function writtenObservations(source, terms) {
  const fragments = source.match(/[^，、。；！？：:（）\s]+/gu) ?? [];
  const words = terms.map(quoteStream).filter((term) => /^\p{Script=Han}{2,18}$/u.test(term));
  const supplied = [];
  for (const fragment of fragments) {
    const folded = foldCharacters(fragment);
    for (const word of words) {
      if (folded.includes(word)) continue;
      const re = new RegExp([...word].join("(?:仍有|必|仍|有)?"), "u");
      const match = re.exec(folded);
      if (match) supplied.push([...fragment].slice(match.index, match.index + match[0].length).join(""));
    }
  }
  for (const pulse of source.matchAll(/(?:[\p{Script=Han}][、，]){1,5}[\p{Script=Han}][二三四五六]脉/gu)) {
    const readings = quoteStream(pulse[0]).slice(0, -2);
    if (words.filter((word) => word.startsWith("脉") && readings.includes(word.slice(1))).length >= 2) supplied.push(pulse[0]);
  }
  // 「痛甚者」一类只记本句说到的程度，不从前支推定部位。
  if (!supplied.length) {
    const degree = source.match(/^(痛(?:甚|剧|急))者/u)?.[1];
    if (degree && words.some((word) => word.includes("痛"))) supplied.push(degree);
  }
  return supplied;
}

function completeObservations(signs) {
  const normalized = unique(signs.map(quoteStream));
  const seen = new Set();
  return signs.filter((sign) => {
    const term = quoteStream(sign);
    if (!term || seen.has(term) || normalized.some((other) => other.length > term.length && other.includes(term))) return false;
    seen.add(term);
    return true;
  });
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

  if (!needsReread && next.part === "识证") {
    const source = branch ?? quote;
    // 遇温即缓一类，留原文所载的变化，不能只截下变化前的病状。
    const reaction = source.match(/所\p{Script=Han}{2,8}(?:便|即|则)(?:不见|消失|自止)(?:矣)?/u)?.[0];
    const reactionTerms = reaction ? next.when.filter((term) => contains(quoteStream(reaction), term)) : [];
    if (reactionTerms.length) {
      next.when = next.when.filter((term) => !reactionTerms.includes(term));
      const context = source.match(/[^。；！？]*所\p{Script=Han}{2,8}(?:便|即|则)(?:不见|消失|自止)(?:矣)?/u)?.[0];
      next.signs.push(context ?? reaction);
    }
    if (formula) {
      const current = next.when.filter((term) => !contextualQualifier.test(foldCharacters(term)));
      const observable = current.filter((term) => {
        const folded = foldCharacters(term);
        return observationCondition.test(folded) || (observation.test(folded) && !mechanism.test(folded));
      });
      const explanatory = current.filter((term) => !observable.includes(term) && mechanism.test(foldCharacters(term)));
      const named = current.filter((term) => !observable.includes(term) && !explanatory.includes(term)
        && (diseases.includes(term) || /^(?:寒|热|虚|实|久|劳)?[疟痢]$/u.test(foldCharacters(term))));
      next.when = next.when.filter((term) => !observable.includes(term) && !named.includes(term) && !explanatory.includes(term));
      if (named.length) next.dz = unique([...(next.dz ?? []), ...named]);
      if (explanatory.length) next.mech = unique([...(next.mech ?? []), ...explanatory]);
      next.signs.push(...observable);
    }
    if (!correction) {
      next.signs.push(...writtenObservations(source, (position.signs ?? []).filter((term) => !contains(text, term))));
    }
  }

  next.signs = completeObservations(next.signs);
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
