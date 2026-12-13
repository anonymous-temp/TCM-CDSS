// §4.5 逐行验证随证加减的出处，只返回固定类别和计数。
// 独立从交付对象解析指针。不从病历补证，也不以其他行的引文代替本行缺失的出处。
function supportedQuote(result, source) {
  const {kind, sourceRef: ref, sourceQuote: quote} = source;
  if (typeof ref !== "string" || !ref.trim() || ref.length > 120 ||
      typeof quote !== "string" || !quote.trim() || quote.length > 600) return false;
  const matches = (list, i) => Array.isArray(list) && typeof list[i] === "string" && list[i].includes(quote);
  if (kind === "primary_syndrome_basis") {
    const m = /^overview\.primarySyndromeBasis\[(0|[1-9]\d*)\]$/u.exec(ref);
    return !!m && matches(result.overview?.primarySyndromeBasis, m[1]);
  }
  if (kind === "western_supporting_fact") {
    const m = /^westernDiagnosis\.primary\.supportingFacts\[(0|[1-9]\d*)\]$/u.exec(ref);
    return !!m && matches(result.westernDiagnosis?.primary?.supportingFacts, m[1]);
  }
  if (kind === "pathogenesis_patient_fact") {
    const m = /^pathogenesis\.chain\[(0|[1-9]\d*)\]\.patientFact(?::([^:\r\n]+))?$/u.exec(ref);
    const chain = result.pathogenesis?.chain;
    const node = m && Array.isArray(chain) && chain[m[1]];
    return typeof node?.patientFact === "string" && (!m[2] || m[2] === node.nodeId) && node.patientFact.includes(quote);
  }
  return false;
}

function classify(result, row) {
  const trigger = typeof row?.trigger === "string" ? row.trigger.trim() : "";
  const source = row?.triggerSource;
  // V2.66 之后备用条件本身违规。不能因此给它补写“本例已见”的出处。
  if (/^(?:若|如果|倘若|假如|如)/u.test(trigger)) return "conditional";
  // 与 R05 同方向检查：引文可以比触发事实长，不能漏掉并列条件、程度或否定词。
  const fact = trigger.replace(/^本例已见[：:]?/u,"").trim();
  if (!fact) return "invalid";
  if (source === undefined) return trigger.startsWith("本例已见") ? "missingObserved" : "missingOther";
  if (!source || !supportedQuote(result, source)) return "invalid";
  return source.sourceQuote.includes(fact) ? "supported" : "unrelated";
}

export function auditModificationSources(result) {
  const counts = { rows:0, supported:0, missingObserved:0, missingOther:0, conditional:0, invalid:0, unrelated:0 };
  const mods = result?.formula?.modifications;
  if (!Array.isArray(mods)) return counts;
  for (const row of mods) {
    counts.rows++;
    counts[classify(result,row)]++;
  }
  return counts;
}

// 仅用在同一稿的两次快照间。键不写入报告，次序可变，重复行无法一一匹配时单列。
export function compareModificationSources(raw, projected) {
  const index = result => {
    const rows = new Map();
    for (const row of result?.formula?.modifications ?? []) {
      const key = JSON.stringify([row?.action,row?.herbName,row?.doseOrHandling,row?.trigger]);
      if (!rows.has(key)) rows.set(key,[]);
      rows.get(key).push(classify(result,row));
    }
    return rows;
  };
  const a = index(raw), b = index(projected);
  const counts = { same:0, restoredObserved:0, restoredOther:0, repaired:0, lost:0, changedIssue:0,
    unmatchedBefore:0, unmatchedAfter:0, ambiguousBefore:0, ambiguousAfter:0 };
  for (const key of new Set([...a.keys(),...b.keys()])) {
    const before = a.get(key) || [], after = b.get(key) || [];
    if (before.length > 1 || after.length > 1) {
      counts.ambiguousBefore += before.length;
      counts.ambiguousAfter += after.length;
    } else if (!before.length) counts.unmatchedAfter++;
    else if (!after.length) counts.unmatchedBefore++;
    else if (before[0] === after[0]) counts.same++;
    else if (before[0] === "supported") counts.lost++;
    else if (after[0] !== "supported") counts.changedIssue++;
    else if (before[0] === "missingObserved") counts.restoredObserved++;
    else if (before[0] === "missingOther") counts.restoredOther++;
    else counts.repaired++;
  }
  return counts;
}
