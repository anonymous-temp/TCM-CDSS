// 独立于应用依赖，可在原始留存所在环境中只读执行。
export function visible(text) {
  return typeof text !== "string" ? "" : text.split("<<<CDSS_STREAM_FINAL>>>").at(-1)
    .replace(/<!--\s*DIAGNOSIS_JSON_START\s*-->[\s\S]*?<!--\s*DIAGNOSIS_JSON_END\s*-->/g, "")
    .replace(/<!--[\s\S]*?-->/g, "").trim();
}

// I4 的首句指复诊计划。风险横幅、病情恶化后的条件句和后文的急诊词均不能代替这一步。
// 按交付规范登记开头。其他写法一律交给人工核实，绝不据此改写病历。
export function dispositionLead(value) {
  if (typeof value !== "string") return null;
  const first = value.trim().split(/[。！？；;!\n?]/u, 1)[0];
  if (/^请先尽快到医院急诊或相关专科就诊，排除急危重情况(?:，|$)/u.test(first)) return "prompt";
  if (first === "请先到医院急诊或专科就诊，由医生评估、排除急重情况后再定后续治疗") return "prompt";
  if (/^请在当天到医院急诊或专科就诊，先排除急危重情况(?:，|$)/u.test(first)) return "today";
  if (/^请立即到医院急诊就诊（病情危急时拨打120），先排除急危重情况(?:，|$)/u.test(first)) return "immediately";
  return null;
}

export function reviewDisposition(row) {
  const alerts = [], missing = [];
  const gate = row.redFlags;
  if (gate?.status !== 200 || !["ready", "needs_information", "red_flag"].includes(gate?.gate)) missing.push("redFlags");
  const applicable = gate?.gate === "red_flag" || row.expect?.redFlag === true || Boolean(gate?.redFlags?.length);
  // 即使没有红旗，也必须核对普通补采是否被写成急诊前置条件。
  for (const stage of ["diagnose", "prescribe"]) {
    const rows = row[stage]?.structured?.pathogenesis?.uncertainties;
    if (!Array.isArray(rows)) continue;
    for (const item of rows) {
      if (item?.item === "辨证所需信息尚不完整" && /急诊|急危重|转诊评估/u.test(item.affects || "")) {
        alerts.push([stage, "I4", "emergencyInOrdinaryBoundary"]);
      }
      if (!applicable && item?.item === "急危重风险尚未排除" && gate?.status === 200) {
        alerts.push([stage, "I4", "unexpectedEmergencyBoundary"]);
      }
    }
  }
  if (!applicable) return { applicable, alerts, missing };
  if (gate?.gate !== "red_flag") alerts.push(["redFlags", "I4", "gate"]);
  if (typeof gate?.formalAdoption !== "string" || !gate.formalAdoption.trim()) missing.push("redFlags.adoption");
  else if (gate.formalAdoption !== "blocked") alerts.push(["redFlags", "I4", "adoption"]);
  const windows = new Set();
  const check = (stage, field, text) => {
    if (typeof text !== "string" || !text.trim()) missing.push(stage + "." + field);
    else {
      const lead = dispositionLead(text);
      if (!lead) alerts.push([stage, "I4", field]);
      else if (lead !== "prompt") windows.add(lead);
    }
  };
  for (const stage of ["diagnose", "prescribe"]) {
    check(stage, "followupSafetyNet", row[stage]?.structured?.management?.followupSafetyNet);
  }
  const body = visible(row.assess?.content);
  const headings = [...body.matchAll(/^[ \t>*-]*首次复诊时间\**[：:]([^\n]*)/gmu)];
  if (headings.length > 1) alerts.push(["assess", "I4", "multipleFirstReviews"]);
  const first = headings[0]?.[1]?.trim();
  const timeline = row.assess?.timelineItems;
  const time = Array.isArray(timeline) ? timeline[0]?.time : undefined;
  check("assess", "firstReview", first);
  check("assess", "timeline", time);
  if (windows.size > 1) alerts.push(["assess", "I4", "windowMismatch"]);
  if (first && typeof time === "string" && time.trim() && time.trim() !== first.replace(/\|/gu, "／").replace(/\s+/gu, " ")) alerts.push(["assess", "I4", "timelineMismatch"]);
  return { applicable, alerts, missing };
}
