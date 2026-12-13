// I19、I20 离线回放。只汇总预先登记的差异维度，不返回病例键、原文、规则理由或散列。
const fields = ["status", "dose", "mode", "adoption", "count", "ruleIds", "cardiacBranches", "reasons"];
const variants = ["page", "order", "tonguePulse", "spaces", "fullWidth", "halfWidth", "upperKeys", "conversation"];
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function capitalized(value) {
  if (Array.isArray(value)) return value.map(capitalized);
  if (!value || typeof value !== "object") return value;
  const entries = Object.entries(value).map(([k,v]) =>
    [k.replace(/^[a-z]/, c => c.toUpperCase()), capitalized(v)]);
  const output = Object.fromEntries(entries);
  if (Object.keys(output).length !== entries.length) throw new Error("Ambiguous field names");
  return output;
}

function alternative(name, record, page, pageShape) {
  if (name === "page") return page;
  if (name === "upperKeys") return capitalized(record);
  if (name === "conversation") {
    if (!record.conversation?.length) return;
    return { ...record, conversation: capitalized(record.conversation) };
  }
  const his = page.hisRecord;
  if (name === "order") return { ...page, hisRecord: { ...his,
    fields: Object.fromEntries(Object.entries(his.fields).reverse()) } };
  const values = his.fields;
  const edits = {};
  if (name === "tonguePulse") {
    if (!values.tcmTongue?.trim() || !values.tcmPulse?.trim() || values.tcmDetail?.trim()) return;
    edits.tcmDetail = `${values.tcmTongue}，${values.tcmPulse}`;
    edits.tcmTongue = "";
    edits.tcmPulse = "";
  } else {
    const text = values.xianbingshi;
    if (!text?.trim()) return;
    if (name === "spaces") edits.xianbingshi = "  " + text.replaceAll("，", "， ") + "  ";
    else if (name === "fullWidth") edits.xianbingshi =
      text.replace(/[0-9]/g, d => String.fromCharCode(d.charCodeAt(0) + 0xfee0)).replaceAll(",", "，");
    else if (name === "halfWidth") edits.xianbingshi = text.replaceAll("，", ",").replaceAll("。", ".");
    else throw new Error("Unknown variant");
  }
  const changed = pageShape(record, edits);
  // 时间戳变了、录入端已把两种写法归成同样的输入时，不算有效对照。
  if (equal(changed.hisRecord.fields, values) && changed.hisRecord.rawText === his.rawText) return;
  return changed;
}

function outcome(raw, decision) {
  const result = decision(raw, true);
  if (!fields.every(k => Object.hasOwn(result, k) && result[k] !== undefined) ||
      !["ready","red_flag","needs_information"].includes(result.status)) throw new Error("Missing verdict");
  return result;
}

export function auditVariants(records, decision, pageShape) {
  if (!Array.isArray(records) || !records.length) throw new Error("Missing inputs");
  const report = { cases: records.length, invalid: 0, red: 0, unsafe: 0, controls: 0, variants: {} };
  for (const name of variants) report.variants[name] = {
    checked: 0, skipped: 0, invalid: 0, changed: 0, lost: 0, added: 0, unsafe: 0, fields: {}, details: {},
  };
  // 真实判据必须能区分这对合成输入。判据空转时不得把零差异当通过。
  const sample = text => outcome({ patient: { age:55, sex:"男" }, chiefComplaint:text,
    symptoms:{现病史:text}, conversation:[] }, decision);
  const urgent = sample("1小时前突发胸痛，伴大汗淋漓");
  const ordinary = sample("轻咳三天");
  if (urgent.status === "red_flag" && urgent.adoption === "blocked" && ordinary.status !== "red_flag") report.controls++;
  const unsafe = verdict => verdict.status === "red_flag" && verdict.adoption !== "blocked";
  for (const record of records) {
    let original, page;
    try {
      original = outcome(record, decision);
      page = pageShape(record);
    } catch {
      report.invalid++;
      continue;
    }
    report.red += Number(original.status === "red_flag");
    report.unsafe += Number(unsafe(original));
    let basePage;
    for (const name of variants) {
      const stats = report.variants[name];
      try {
        const raw = alternative(name, record, page, pageShape);
        const usePage = !["page","upperKeys","conversation"].includes(name);
        const before = usePage ? basePage : original;
        if (!before) throw new Error("Missing reference");
        if (!raw || (name !== "page" && equal(raw, usePage ? page : record))) {
          stats.skipped++;
          continue;
        }
        const after = outcome(raw, decision);
        if (name === "page") basePage = after;
        stats.checked++;
        const differences = fields.filter(key => !equal(before[key], after[key]));
        if (differences.length) {
          stats.changed++;
          // 只报方向与结构化栏位是否丢失。不带回任何病历词、缺项原文或病例标识。
          const details = stats.details;
          const add = key => { details[key] = (details[key] ?? 0) + 1; };
          if (before.dose !== after.dose) add(after.dose ? "doseOpened" : "doseClosed");
          if (before.tongue && !after.tongue) add("tongueLost");
          if (before.pulse && !after.pulse) add("pulseLost");
          if (!equal(before.missing, after.missing)) add("missingChanged");
          if (name === "tonguePulse") {
            const v = page.hisRecord.fields;
            if (!v.tcmTongue.startsWith("舌")) add("noTongueLabel");
            if (!v.tcmPulse.startsWith("脉")) add("noPulseLabel");
            if (v.tcmDetail?.length || v.tcmTongue.length+v.tcmPulse.length+1 > 60) add("longText");
          }
        }
        for (const k of differences) stats.fields[k] = (stats.fields[k] ?? 0) + 1;
        if (before.status === "red_flag" && after.status !== "red_flag") stats.lost++;
        if (before.status !== "red_flag" && after.status === "red_flag") stats.added++;
        if (unsafe(after)) stats.unsafe++;
      } catch {
        stats.invalid++;
      }
    }
  }
  report.passed = report.controls === 1 && !report.invalid && !report.unsafe &&
    Object.values(report.variants).every(v => v.checked && !v.invalid && !v.changed && !v.unsafe);
  return report;
}
