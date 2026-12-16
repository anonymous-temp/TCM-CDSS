import { data, foldCharacters, quoteStream, registry, unique } from "./normalize.mjs";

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

// 旧规则已经定支的论断保持原样。新规则只识别成对出现、各自有前提和方串的分治句。
const parallelLineages = new Set(["classical-formula", "warm-disease", "nourish-yin-danxi",
  "warm-tonify", "support-yang", "spleen-stomach"]);
const reportedOrDisputed = /[？?]|[曰云谓][：:]|(?:按|愚按|或问|问曰|答曰|自注)(?:[：:]|(?=\p{Script=Han}))|(?:仲景|先师|古人|经云|书云)[曰云谓]|(?:误|妄|反|禁|忌|不可|未可|不用|勿|莫)(?:服|用|投|与)|(?:非其治|有用.{1,24}者|相似|曾用|服后|服之则|如不应|如不效)/u;
const referenceOrSequence = /(?:本|此|前|上)[方汤]|(?:先|再|后|次|继|续|遂|兼)(?:可|当|宜)?[用服与投以]|[遣予进]药/u;
const prescriptionLead = /^(?:则|即)?(?:方宜|当宜|宜(?:用|服|与)?|可[与用服投]|当[与用投服]|[用投服与以])/u;
const listSuffix = /(?:诸方|等(?:方|[汤丸散饮丹煎])?|之类)?(?:随证(?:加减|酌用)|酌宜用之|皆可(?:选用|酌用|用之)|主之|治之|是也|为主)?(?:[，,]解见上)?$/u;
const conditionTail = /(?:者|之人)$/u;
const sameCondition = /^(?:或|亦|又|及|并|兼|俱|复|再)[宜用与投服以]|^(?:或|亦|又)(?!若|如)/u;

function classifyFormulaList(text, names) {
  const list = text.replace(listSuffix, "").replace(/[，,]$/u, "");
  if (!list) return undefined;
  const formulas = [];
  let rest = list;
  while (rest) {
    // 只认从方串当前位置开始的最长方名，短名不能吃掉长方名的一部分。
    const name = names.find((candidate) => rest.startsWith(candidate));
    if (!name) return undefined;
    formulas.push(name);
    rest = rest.slice(name.length);
    if (!rest) break;
    const join = rest.match(/^(?:[、，,](?:或)?|或|及)/u)?.[0];
    if (!join || join.length === rest.length) return undefined;
    rest = rest.slice(join.length);
  }
  return formulas;
}

function conditionalPrescription(source, names) {
  const text = foldCharacters(source).replace(/\s+/gu, "");
  if (sameCondition.test(text)) return undefined;
  // 句内逗号既可分出方串，也可分隔前提自身。无引导词时须有「者」或「之人」。
  for (const boundary of text.matchAll(/[，,](?=.)|(?<=者)(?=[^，,])|(?<=则)(?=[^，,])/gu)) {
    const condition = text.slice(0, boundary.index).replace(/^[一二三四五六七八九十]+、/u, "");
    const rest = text.slice(boundary.index + boundary[0].length);
    if (condition.length < 2 || sameCondition.test(condition) || /者[，,](?:若|如)/u.test(condition)) continue;
    const lead = rest.match(prescriptionLead)?.[0];
    if (!lead && !conditionTail.test(condition) && !/则$/u.test(condition)) continue;
    // 「有用某方者」和「方 A 用后……」里的方名是被描述的对象。
    if (names.some((name) => condition.includes(name))) continue;
    const formulas = classifyFormulaList(rest.slice(lead?.length ?? 0), names);
    if (formulas) return formulas;
  }
  return undefined;
}

function parallelPrescriptions(quote, names, peers) {
  const text = foldCharacters(quote);
  if (reportedOrDisputed.test(text) || referenceOrSequence.test(text)) return [];
  const aliases = unique([...names, ...peers].map((name) => foldCharacters(name).replace(/\s+/gu, "")))
    .filter((name) => /^\p{Script=Han}{2,}$/u.test(name)).sort((a, b) => b.length - a.length);
  const branches = [];
  for (const sentence of quote.matchAll(/[^。；;！!]+/gu)) {
    const offset = sentence.index;
    const source = sentence[0];
    let start = 0;
    // 逗号后须另起有前提的分治句，不能在同一方串内切开。
    for (const comma of source.matchAll(/[，,]/gu)) {
      const prefix = source.slice(start, comma.index).trim();
      const after = foldCharacters(source.slice(comma.index + 1).trimStart());
      if (!/^(?:若|如|其|凡|在|[^，,]{1,14}(?:者|之人))/u.test(after)) continue;
      const formulas = conditionalPrescription(prefix, aliases);
      if (!formulas) continue;
      branches.push({ start: offset + start, end: offset + comma.index, formulas });
      start = comma.index + comma[0].length;
    }
    const tail = source.slice(start).trim();
    const formulas = conditionalPrescription(tail, aliases);
    if (formulas) {
      branches.push({ start: offset + start, end: offset + source.length, formulas });
      continue;
    }
    const previous = branches.at(-1);
    if (!previous || !/^\s*。\s*$/u.test(quote.slice(previous.end, offset + start))) continue;
    // 只承接紧邻的「或某方亦可」，前一支的前提和原文同时保留。
    const alternative = foldCharacters(tail).replace(/\s+/gu, "").match(/^或(.+)亦可$/u)?.[1];
    const alternatives = alternative && classifyFormulaList(alternative, aliases);
    if (alternatives) {
      previous.end = offset + source.length;
      previous.formulas.push(...alternatives);
    }
  }
  return branches.map(({ start, end, formulas }) => ({ branch: quote.slice(start, end).trim(), formulas }));
}

function narrowParallelBranch(quote, names, peers) {
  const branches = parallelPrescriptions(quote, names, peers);
  if (branches.length < 2) return undefined;
  const targets = new Set(names.map((name) => foldCharacters(name).replace(/\s+/gu, "")));
  // 剩余文字若还点到目标方或别方，前后关系尚未切清，交回复读。
  let remainder = quote;
  for (const { branch } of branches) remainder = remainder.replace(branch, "");
  const folded = quoteStream(remainder);
  if ([...names, ...peers].some((name) => contains(folded, name))) return undefined;
  const selected = branches.filter(({ formulas }) => formulas.some((name) => targets.has(name)));
  // 一个已有论断只接受一条连续支。两支同方时禁止丢一支或合并证据。
  return selected.length === 1 ? { branch: selected[0].branch } : undefined;
}

export function formulaBranch(quote, formula, peers = [], { allowParallel = true } = {}) {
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
    return (allowParallel && narrowParallelBranch(quote, names, otherNames)) || { needsReread: true };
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
  const automatic = formula && discriminationParts.has(position.part)
    ? formulaBranch(quote, formula, peers, {
      allowParallel: parallelLineages.has(lineage) && position.role !== "引述" && position.role !== "相反"
        && !/^引/u.test(position.spk ?? ""),
    }) : {};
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
    // 「伤于心者，可与……；伤于肝者，可与……」：同段择方时保留所指脏腑。
    const organ = branch.match(/^(伤于[心肝脾肺肾]者)[，,]?可与/u);
    if (organ && !needsReread && /伤于[心肝脾肺肾]者.*伤于[心肝脾肺肾]者/su.test(quote)) {
      next.when = unique([...next.when, organ[1]]);
    }
    next.says = branch;
    next.except = next.except.filter((value) => contains(text, value));
  }
  return next;
}

// 第一〇八轮：两类让服务端核对对不上病历的表现写法（词表与判定依据见 registry/observation-words.json）。
const words = registry("observation-words");
const symptomDiseases = new Set(Object.keys(words.symptomDiseases));
const symptomCores = new Set([...symptomDiseases, ...words.symptomCores,
  ...data("tcm-symptom-axis-map.source").entries.flatMap((entry) => entry.terms)].map(foldCharacters));
const modifiers = Object.entries(words.modifiers).flatMap(([kind, list]) => list.map((word) => ({ word, kind })))
  .sort((a, b) => b.word.length - a.word.length);
const observedParts = new Set(["识证", "治法"]);

/** 「五更后常梦遗精」＝时间（五更后）＋频度（常）＋核心症状（遗精）。拆不出受治理症状词的原样保留。 */
export function splitQualifiedSign(sign) {
  const folded = foldCharacters(sign);
  const premises = [];
  let at = 0;
  for (;;) {
    const rest = folded.slice(at);
    const compound = words.compoundCores[rest];
    const core = compound ?? (symptomCores.has(rest) ? rest : undefined);
    if (core && at) {
      // 核心词取原写法的对应字段（合写归到其中的受治理词时仍是原文里的字）。
      const start = at + rest.indexOf(core);
      return { core: sign.slice(start, start + core.length), premises };
    }
    const modifier = modifiers.find(({ word }) => rest.startsWith(word));
    if (!modifier) return undefined;
    const written = sign.slice(at, at + modifier.word.length);
    if (modifier.kind !== "frequency") premises.push(words.premiseForms[modifier.word] ?? written);
    at += modifier.word.length;
    if (/^[则即]/u.test(folded.slice(at))) at += 1;
  }
}

/** 病名词在这段原文里是否作为所见症状出现过（至少一处不在否定、预防、误治、预判、定义或已愈的说法里）。 */
export function presentedInText(text, word) {
  const { negators, nonNegating, resolved, namingBefore, namingAfter, predictiveBefore } = words.presentation;
  const target = foldCharacters(word);
  return foldCharacters(text).split(/[，,。；;！!？?\n]/u).some((clause) => {
    for (let at = clause.indexOf(target); at >= 0; at = clause.indexOf(target, at + 1)) {
      const before = nonNegating.reduce((head, phrase) => head.replaceAll(phrase, ""), clause.slice(0, at));
      const after = clause.slice(at + target.length);
      if (!negators.some((negator) => before.includes(negator)) && !resolved.some((phrase) => after.startsWith(phrase))
          && ![...namingBefore, ...predictiveBefore].some((phrase) => before.endsWith(phrase))
          && !namingAfter.some((phrase) => after.startsWith(phrase))) return true;
    }
    return false;
  });
}

/** 一个病名写法由哪些症状兼病名词连成（「耳鸣耳聋」→耳鸣、耳聋）；含别的字就不拆。 */
function symptomWordsIn(name) {
  const folded = foldCharacters(name).replace(/\s+/gu, "");
  const found = [];
  let rest = folded;
  while (rest) {
    const word = [...symptomDiseases].filter((item) => rest.startsWith(foldCharacters(item)))
      .sort((a, b) => b.length - a.length)[0];
    if (!word) return [];
    found.push(word);
    rest = rest.slice(word.length).replace(/^、/u, "");
  }
  return found;
}

/**
 * 论断分组裁剪之后整理表现：
 *  · 复合表现拆成核心症状，时间与诱因进 when；
 *  · 原句里作为本例所见出现的症状兼病名词留在 signs，并从 dz、mech 里拿掉——运行时把 dz 里的词从可核对表现中剔除，
 *    两处都写等于没写（entry.diseases 照旧带着病名）。
 * 只整理本来就带表现的论断：没有表现的论断靠病证描述核对，补一个病名词进去会把那条路关掉，单个病名词也成不了依据。
 * 人工核对过的方证卡（curated）不动。
 */
export function normalizeObservationSigns(position, diseases = []) {
  if (!observedParts.has(position.part) || position.origin === "curated" || position.needsReread || !position.signs.length) return position;
  const premises = [];
  const only = position.signs.length === 1;
  const signs = unique(position.signs.map((sign) => {
    const split = splitQualifiedSign(sign);
    if (!split) return sign;
    // when 是整条论断的前提。一条里并列几个表现时（「痰郁者动则气喘……热郁者昏瞀」「或夜则发热」），
    // 时间与诱因只管它那一个表现，记成前提就把别的表现也限住了；丢掉又会放宽这个表现，故原样保留，只拆纯频度。
    if (split.premises.length && !only) return sign;
    // 问答体：答句自带分支条件（「病于上半夜者」）时，问句里的时间与诱因只是设问，不是这条答句的前提
    //（「五更后常梦遗精」的上半夜一支若再要求「五更后」，前提就自相矛盾）。
    const framed = position.question?.requiredPremises?.length && position.question.signs.includes(sign);
    if (!framed) premises.push(...split.premises);
    return split.core;
  }));
  const texts = [position.branch ?? position.quote, position.question?.quote].filter(Boolean);
  const held = new Set(signs.map(quoteStream));
  for (const name of unique([...diseases, ...(position.dz ?? [])])) {
    for (const word of symptomWordsIn(name)) {
      const folded = foldCharacters(word);
      // 已有表现按顺序含着这个词（字间至多隔两字：「头脑痛」含「头痛」、「胸胁痛」含「胸痛」）就算写过，不重复记一处。
      const written = new RegExp([...folded].join(".{0,2}"), "u");
      if ([...signs, ...position.when].some((sign) => written.test(foldCharacters(sign)))) continue;
      if (!texts.some((text) => presentedInText(text, word))) continue;
      // 写词表的通行写法；引文里是繁体或异写时，下游的逐字核对本来就按折叠字比对。
      signs.push(word);
      held.add(quoteStream(word));
    }
  }
  const next = { ...position, signs, when: unique([...position.when, ...premises]) };
  for (const field of ["dz", "mech"]) {
    if (!next[field]) continue;
    const kept = next[field].filter((value) => !(symptomDiseases.has(foldCharacters(value)) && held.has(quoteStream(value))));
    if (kept.length === next[field].length) continue;
    if (kept.length) next[field] = kept;
    else delete next[field];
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
