import { createHash } from "node:crypto";

export function checkReviewedDecision(key, raw, result, decision) {
  if (decision.sha256 !== createHash("sha256").update(raw).digest("hex")) {
    throw new Error(key + " 回包与复核决定不匹配");
  }
  const fingerprints = new Set((result.prescribe?.structured?.formula?.patentAndWestern || [])
    .map(item => item.evidenceFingerprint).filter(Boolean));
  if (typeof decision.withdrawn !== "boolean" || !Array.isArray(decision.withdrawnMedicines) ||
      decision.withdrawnMedicines.some(id => !fingerprints.has(id))) {
    throw new Error(key + " 整方状态或撤回药品与回包不符");
  }
  if (!decision.withdrawn) return;
  const filled = value => typeof value === "string" && value.trim().length > 0;
  if (!Array.isArray(decision.precautions) || !decision.precautions.length || !decision.precautions.every(filled) ||
      !Array.isArray(decision.followup) || decision.followup.length !== 4 ||
      !decision.followup.every(row => Array.isArray(row) && row.length === 2 && row.every(filled))) {
    throw new Error(key + " 撤方后的注意事项或复诊安排不完整");
  }
}

// Limit the correction to a literal, unqualified denial in a factual clause.
// Retain other list items and the exact patient-record qualifier, including its time scope.
export function reviewDenialScope(history, output) {
  const emesis = history.match(/(?:无|否认|未见)喷射性呕吐/u)?.[0];
  const pain = history.match(/非经期(?:无|未见|否认)腹痛/u)?.[0];
  if (!emesis && !pain) return { text: output, notes: [] };
  const notes = new Set();
  const rewritten = output.replace(/(^|[，,。；;：:\n])((?:患者|本例|病历记载)?)(否认|未诉|未见|无)([^，,。；;：:\n（）]{1,65})(?=$|[，,。；;：:\n（）])/gu,
    (whole, separator, subject, negation, list) => {
      const terms = list.split(/[、和及]/u);
      const cited = [];
      const keep = terms.filter(term => {
        if (emesis && term.trim() === "呕吐") cited.push(emesis);
        else if (pain && term.trim() === "腹痛") cited.push(pain);
        else return true;
        return false;
      });
      if (!cited.length) return whole;
      const evidence = [...new Set(cited)];
      for (const quote of evidence) notes.add(`病历原文“${quote}”，原报告写作“${negation}${list}”。`);
      return separator + subject + [...(keep.length ? [negation + keep.join("、")] : []), ...evidence].join("，");
    });
  return { text: rewritten, notes: [...notes] };
}

export function reviewComparisonFacts(history, text) {
  return text.replace(/(?:本例|本案|该患者)(?:(?!后者|该病|该证|前者)[^。；;\n])*/gu,
    patientClause => reviewDenialScope(history, patientClause).text);
}

export function recipeHerbQuantities(content, herbNames, commonFoods) {
  const hits = new Set();
  for (const match of content.matchAll(/([\p{Script=Han}]+)(?:[（(][^）)\n]{1,12}[）)])?\s*(\d+(?:\.\d+)?(?:\s*[-～~至]\s*\d+(?:\.\d+)?)?\s*(?:毫克|克|mg|g))(?![a-z])/giu)) {
    const name = herbNames.find(name => match[1].endsWith(name));
    if (name && !commonFoods.has(name)) hits.add(name + match[2]);
  }
  return [...hits];
}

export function recipeName(content) {
  return /[：:]([^：:。；;（）()]{2,36})(?:[（(]《|[：:])/u.exec(content)?.[1]?.trim() || "";
}

export function recipeReviewNote(content, quantities) {
  const name = recipeName(content);
  const herbs = quantities.map(quantity => quantity.replace(/\s*\d.*$/u, ""));
  const heading = name ? `食疗原列“${name}”` : "原食疗卡";
  return `${heading}，含${[...new Set(herbs)].join("、")}。配方用量及与本例饮片的合计用量、联用情况待核定。日常饮食见健康调护。`;
}
