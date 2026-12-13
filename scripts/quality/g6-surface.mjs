// 直接检查交付字段。仓库和隔离回放传入同一版的临床判据。
import { visible, reviewDisposition } from "./g6-disposition.mjs";

export function surfaceAudit({clinicalClausePolarity,matchesPopulationScope}) {
  const internal = /知识库|受治理|闭集|受控词表|\bKB\b|指纹绑定|(?:确定性|服务端)(?:闸门|校验|兜底|拦截)|工作证候|规则引擎|(?:输出|开方|诊断)合同|(?:模型|管线)(?:原稿|重抽|回退|降级)|病机节点编号|schema(?:校验|验证|约束)|CDSS_(?:STREAM|INTERNAL|DEGRADE)_|\bM0[1-5](?:\b|[阶段模块])|(?:trace|prompt|schema|pipeline|token)[_-](?:id|error|version|budget)\b/iu;

  const internalWording = text => internal.test(visible(text));

  // 命中包括药品说明书、鉴别诊断、家属叙述中的词，需要人工区分，绝不据此删除提醒。
  function populationAlerts(patient, text) {
    const age = Number(patient?.age);
    const out = [];
    if (patient?.sex === "男" && matchesPopulationScope(text, "reproductive_label")) out.push("reproductive");
    if (Number.isFinite(age) && age >= 18 && matchesPopulationScope(text, "pediatric")) out.push("pediatric");
    if (age > 0 && age < 18 && matchesPopulationScope(text, "geriatric")) out.push("geriatric");
    return out;
  }

  // 仅给出同一行中命中词的来源线索。可能有多个来源，仍交人工核对，不能消掉真实的病例提示。
  function origins(patient, dx, text, kind) {
    let other = text;
    const tags = new Set();
    const rows = Array.isArray(dx?.formula?.patentAndWestern) ? dx.formula.patentAndWestern : [];
    for (const row of rows) {
      const note = row?.riskNote;
      if (typeof note === "string" && note && other.includes(note) && populationAlerts(patient, note).includes(kind)) {
        tags.add("riskNote");
        other = other.replaceAll(note, "");
      }
    }
    other = other.replace(/《[^《》\n]+》/gu, title => {
      if (populationAlerts(patient, title).includes(kind)) tags.add("title");
      return "";
    });
    if (populationAlerts(patient, other).includes(kind)) tags.add("body");
    return [...tags].sort();
  }

  // 限定于独立、直接陈述的短症状，比较主诉、现病史与本次诊断依据。禁止用整段子串推断阴阳性。
  // 相反时态和主语、多个事实、限定词、追问更新不直接判错。结果只作复核线索。
  function directFacts(text) {
    const facts = new Map();
    for (const raw of text.split(/[，。；！？,;\n]/u)) {
      const clause = raw.trim().replace(/^(患者自诉|患者|本例|自诉)/u, "");
      const term = clause.match(/^(?:有|伴有?|出现|否认|未见|无|未出现)?(胸痛|腹痛|发热|咳嗽|头痛|呕血|黑便|心悸|气短|恶心|呕吐|腹泻|口干|胸闷|咯血|晕厥|头晕|乏力)(?:阴性|未见|[（(]-[)）])?$/u)?.[1];
      if (!term) continue;
      const polarity = clinicalClausePolarity(clause);
      if (!facts.has(term)) facts.set(term, new Set());
      facts.get(term).add(polarity);
    }
    return facts;
  }

  function compareAssertions(record, delivered) {
    let comparable=0, opposite=0;
    const source = directFacts(record);
    for (const [term, claims] of directFacts(delivered)) {
      const known = source.get(term);
      if (known?.size !== 1) continue;
      if (!(known.has("affirmed") || known.has("negative")) ||
          !(claims.has("affirmed") || claims.has("negative"))) continue;
      comparable++;
      if ((known.has("affirmed") && claims.has("negative")) || (known.has("negative") && claims.has("affirmed"))) opposite++;
    }
    return {comparable,opposite};
  }

  function oppositeAssertion(record, delivered) {
    return compareAssertions(record, delivered).opposite > 0;
  }

  function examine(row) {
    let assertions={comparable:0,opposite:0};
    const source = [row.input?.chiefComplaint, row.input?.symptoms?.现病史, row.input?.symptoms?.presentHistory]
      .filter(v => typeof v === "string").join("\n");
    const { applicable, alerts, missing } = reviewDisposition(row);
    if (!source.trim()) missing.push("history");
    if (!row.input?.patient?.sex || !(Number(row.input.patient.age) >= 0) || !String(row.input.patient.age ?? "").trim()) missing.push("population");
    for (const stage of ["diagnose", "prescribe", "assess"]) {
      const response = row[stage];
      const text = visible(response?.content);
      if (!text || response?.status !== 200 || response.ended !== true || response.errors?.length) missing.push(stage);
      if (internalWording(text)) alerts.push([stage, "I24", "internal"]);
      for (const kind of populationAlerts(row.input?.patient, text)) {
        alerts.push([stage, "I23", kind, origins(row.input.patient, response.structured, text, kind)]);
      }
      const meds = response?.structured?.formula?.patentAndWestern;
      if (Array.isArray(meds)) {
        for (const field of ["usageBoundary", "riskNote", "relationship"]) {
          if (meds.some(med => internalWording(med?.[field]))) alerts.push([stage, "I24", field]);
        }
      }
      if (stage === "diagnose") {
        const dx = response?.structured;
        const supporting = dx?.westernDiagnosis?.primary?.supportingFacts;
        const evidence = [dx?.overview?.tcmDiagnosticRationale, dx?.overview?.tcmDiseaseRationale,
          ...(Array.isArray(supporting) ? supporting : []),
          dx?.westernDiagnosis?.primary?.basis, dx?.pathogenesis?.summary].filter(x => typeof x === "string" && x.trim());
        if (!evidence.length) missing.push("evidence");
        assertions = compareAssertions(source, evidence.join("\n"));
        if (assertions.opposite) alerts.push([stage, "I22", "opposite"]);
      }
    }
    return { alerts, missing, redFlagReview: applicable, assertions };
  }

  return {internalWording,populationAlerts,oppositeAssertion,compareAssertions,examine};
}

// 固定键名。病例、阶段、短句匹配各有自己的分母，缺项或无可比短句不能记成一致。
export function surfaceCounts() {
  return {
    cases:0, incompleteStages:0, missingSource:0, missingPopulation:0,
    comparableCases:0, comparableTerms:0, oppositeCases:0, oppositeTerms:0,
    populationCases:0, populationFlags:0, body:0, riskNote:0, title:0,
    internalCases:0, internalVisible:0, internalStructured:0,
  };
}

export function addSurface(out, {assertions,alerts,missing}) {
  out.cases++;
  const stages=["diagnose","prescribe","assess"];
  out.incompleteStages+=stages.filter(s=>missing.includes(s)).length;
  const absent = ["diagnose","history","evidence"].some(id=>missing.includes(id));
  if (absent) out.missingSource++;
  else {
    out.comparableCases+=Number(assertions.comparable>0);
    out.comparableTerms+=assertions.comparable;
    out.oppositeCases+=Number(assertions.opposite>0);
    out.oppositeTerms+=assertions.opposite;
  }
  if (missing.includes("population")) out.missingPopulation++;
  for (const [,rule,kind,tags] of alerts) {
    if (rule==="I23") {
      out.populationFlags++;
      for (const origin of ["body","riskNote","title"]) if (tags.includes(origin)) out[origin]++;
    } else if (rule==="I24") {
      if (kind==="internal") out.internalVisible++;
      else out.internalStructured++;
    }
  }
  out.populationCases+=Number(alerts.some(([,rule])=>rule==="I23"));
  out.internalCases+=Number(alerts.some(([,rule])=>rule==="I24"));
}
