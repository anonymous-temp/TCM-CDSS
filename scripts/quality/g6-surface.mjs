// 直接检查交付字段。仓库和隔离回放传入同一版的临床判据。
import { visible, reviewDisposition } from "./g6-disposition.mjs";

// 医生页还会从结构化载荷单独渲染面板，不能仅核正文。输出只记录预先登记的路径。
// 遍历数组不消耗路径段，不把签名、指纹、状态码、索引键或任意扩展字段当作临床叙述。
const panels = [
  ["overview", "tcmDiseaseName primarySyndrome primarySyndromeBasis secondarySyndromes tcmDiseaseRationale tcmDiagnosticRationale overallPathogenesis"],
  ["overview.tcmDifferentials", "syndrome reason distinguishingPoints nextCheck typicalManifestation"],
  ["overview.tcmDiseaseDifferentials", "diseaseName reason distinguishingPoints nextCheck"],
  ["pathogenesis", "summary locationDifferentiation.items locationDifferentiation.details locationDifferentiation.resolutionReason natureDifferentiation.items natureDifferentiation.basis natureDifferentiation.resolutionReason"],
  ["pathogenesis.chain", "patientFact syndromeEvidence pathogenesis therapyDirection"],
  ["pathogenesis.uncertainties", "item reason affects"],
  ["therapy", "overallPrinciple overallMethod subTherapies.therapy subTherapies.targetPathogenesis"],
  ["westernDiagnosis.primary", "name clinicalRationale basis supportingFacts"],
  ["formula.candidates", "name formulaNames therapyMatch applicable notApplicable formulaAnalysis"],
  ["formula.candidates.decoction", "doseCount method course followUpNode administration"],
  ["formula.candidates.herbs", "name processing dose role targetPathogenesis function decoctionRequirement verificationReasons"],
  ["formula.modifications", "trigger targetPathogenesis action herbName doseOrHandling reason riskNote"],
  ["formula.modifications.substitutions", "replaces substitute rationale differenceNote"],
  ["formula.patentAndWestern", "name specification course singleDose frequency route administrationTiming positioning correspondingProblem"],
  ["nonPharma", "diet lifestyle emotion exercise acupointCare"],
  ["nonPharma.tcmTreatments", "projectName sitesOrPoints schedule correspondingProblem warning"],
  ["management", "followupSafetyNet"],
].flatMap(([root,fields]) => fields.split(" ").map(key => (root + "." + key).split(".")));

function matching(value, path, predicate, index = 0) {
  if (Array.isArray(value)) return value.some(row => matching(row, path, predicate, index));
  if (index === path.length) return typeof value === "string" && predicate(value);
  return value != null && typeof value === "object" && matching(value[path[index]], path, predicate, index + 1);
}

export function structuredWording(row, predicate) {
  const alerts = [];
  const inspect = (stage, value, paths) => {
    for (const path of paths) {
      if (matching(value, path, predicate)) alerts.push([stage,"I24",path.join(".")]);
    }
  };
  for (const stage of ["diagnose","prescribe"]) inspect(stage,row[stage]?.structured,panels);
  inspect("assess",row.assess,[["timelineItems","time"],["timelineItems","action"],
    ["timelineItems","indicators"],["timelineItems","triggers"]]);
  inspect("question",row.question,[["questions","question"],["questions","options"],["questions","options","label"]]);
  inspect("redFlags",row.redFlags,[["redFlags"]]);
  return alerts;
}

export function surfaceAudit({clinicalClausePolarity,clinicalAssertionSubjectAt,clinicalEventTemporalScopeAt,matchesPopulationScope}) {
  const internal = /知识库|受治理|闭集|受控词表|\bKB\b|指纹绑定|(?:确定性|服务端)(?:闸门|校验|兜底|拦截)|工作证候|规则引擎|(?:输出|开方|诊断)合同|(?:模型|管线)(?:原稿|重抽|回退|降级)|病机节点编号|schema(?:校验|验证|约束)|CDSS_(?:STREAM|INTERNAL|DEGRADE)_|\bM0[1-5](?:\b|[阶段模块])|(?:trace|prompt|schema|pipeline|token)[_-](?:id|error|version|budget)\b/iu;

  const internalWording = text => {
    // 正文在调用处剥离隐藏段。直接展示的结构化字符串不可按 HTML 注释忽略。
    if (typeof text !== "string") return false;
    const clean = text.normalize("NFKC").replace(/[\u200B-\u200D\uFEFF]/gu, "");
    return internal.test(clean) || internal.test(clean.replace(/(?:\*{1,3}|\x60+|~~)/gu, ""));
  };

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

  // 只接收整句匹配。顿号列表共用同一个谓词，逗号后的短句独立判断。
  // 允许明确时长，但不把「三天前」「既往」当作持续到现在。只作复核线索。
  const symptom = /胸痛|腹痛|发热|咳嗽|头痛|呕血|黑便|心悸|气短|恶心|呕吐|腹泻|口干|胸闷|咯血|晕厥|头晕|乏力/gu;
  const single = new RegExp(`^(?:有|伴有?|出现|否认|未见|无|未出现)?(?:${symptom.source})(?:阴性|未见|[（(]-[)）])?$`,"u");
  const list = new RegExp(`^(?:有|伴有?|出现|否认|未见|无|未出现|没有|不伴有?)?(?:${symptom.source})(?:、(?:${symptom.source})){0,12}$`,"u");
  const duration = /^(?:近)?(?:\d{1,4}|[一二三四五六七八九十两半]{1,4})(?:余|多)?(?:个)?(?:小时|天|日|周|月|年)(?:余|多|来)?$/u;
  function directFacts(text, expanded) {
    const facts = new Map();
    for (const part of text.matchAll(/[^，。；！？,;\n]+/gu)) {
      const raw=part[0];
      let clause = raw.trim().replace(/^(患者自诉|患者|本例|自诉)/u, "");
      const terms=[...clause.matchAll(symptom)];
      if (terms.length===0) continue;
      if (!single.test(clause)) {
        if (!expanded) continue;
        const end=terms.at(-1).index+terms.at(-1)[0].length;
        const tail=clause.slice(end);
        if (tail && !duration.test(tail)) continue;
        clause=clause.slice(0,end);
        if (!list.test(clause)) continue;
      }
      // 此处已经过整句语法检查，前缀后只允许明确症状。「不伴有」「未出现」不能按有症状计算。
      // 不对任意句子作替换，不改交付内容。
      const polarity = clinicalClausePolarity(clause.replace(/^(?:不伴有?|未出现)/u,"无"));
      // 逗号前是家属的陈述时，下一小句没有明确切回本人就不参与比对。
      if (part.index>1 && /[,，]/u.test(text[part.index-1]) && !/^(患者|本例|自诉)/u.test(raw.trim()) &&
        clinicalAssertionSubjectAt(text,part.index-2)==="non_patient") continue;
      for (const found of terms) {
        const term=found[0];
        const pos=part.index+raw.indexOf(clause)+found.index;
        if (clinicalAssertionSubjectAt(text,pos)!=="patient" ||
          clinicalEventTemporalScopeAt(text,pos,term.length)!=="current") continue;
        if (!facts.has(term)) facts.set(term, new Set());
        facts.get(term).add(polarity);
      }
    }
    return facts;
  }

  function compareAssertions(record, delivered, expanded=true) {
    let comparable=0, opposite=0;
    const source = directFacts(record,expanded);
    for (const [term, claims] of directFacts(delivered,expanded)) {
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
    return compareAssertions(record, delivered).opposite > 0 || compareAssertions(record, delivered, false).opposite > 0;
  }

  function examine(row) {
    let assertions={comparable:0,opposite:0};
    const source = [row.input?.chiefComplaint, row.input?.symptoms?.现病史, row.input?.symptoms?.presentHistory]
      .filter(v => typeof v === "string").join("\n");
    const { applicable, alerts, missing } = reviewDisposition(row);
    alerts.push(...structuredWording(row, internalWording));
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
        // 新窗口与原始短句测试分列。即使额外线索使本次判断存疑，也不得抹掉原有报警。
        if (assertions.opposite) alerts.push([stage, "I22", "opposite"]);
        else if (compareAssertions(source,evidence.join("\n"),false).opposite) alerts.push([stage, "I22", "shortClauseOnly"]);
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
    comparableCases:0, comparableTerms:0, oppositeCases:0, oppositeTerms:0, shortClauseOnly:0,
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
    if (rule==="I22" && kind==="shortClauseOnly") out.shortClauseOnly++;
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
