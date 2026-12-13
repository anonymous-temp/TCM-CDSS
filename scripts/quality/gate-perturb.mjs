// I19、I20 离线回放。只汇总预先登记的差异维度，不返回病例键、原文、规则理由或散列。
import { createHash } from "node:crypto";

// 离线评测与 G6 共用页面输入变换和确定性结果摘要。用运行版本自身的函数创建，避免跨版本引用。
export function gateReplayTools({normalizeCaseStateInput,buildHisRecordSnapshot,evaluateSafetyGate,
  derivePrescriptionPermission,withSafetyGate,redFlagRuleIdForMessage}) {
  // 映射有明确对应的槽位，页面没有专栏的内容、追问和其他体征原样保留。
  function pageShape(record, edits) {
    const fields = {zhushu:record.chiefComplaint, tcmTongue:record.tongue, tcmPulse:record.pulse, tcmFace:record.faceNote};
    const symptoms = {...record.symptoms};
    for (const [key,slot] of Object.entries({现病史:"xianbingshi",既往史:"jiwangshi",过敏史:"guomin",用药史:"yongyaoshi",辅助检查:"fuzhuJiancha"})) {
      if (typeof symptoms[key] === "string") {
        fields[slot] = symptoms[key];
        delete symptoms[key];
      }
    }
    const vitals = {...record.vitals};
    for (const [key,slot] of Object.entries({T:"vitalsT",P:"vitalsP",R:"vitalsR",BP:"vitalsBP",detail:"vitalsDetail"})) {
      if (vitals[key] == null) continue;
      fields[slot] = String(vitals[key]);
      delete vitals[key];
    }
    const text = v=>Array.isArray(v) ? v.map(text).join("，") : v && typeof v==="object" ?
      Object.entries(v).map(([k,s])=>k+"："+text(s)).join("\n") : String(v??"");
    const draft = Object.fromEntries(Object.entries({
      ...fields,age:record.patient?.age,sex:record.patient?.sex||record.patient?.gender,
      vitalsT:fields.vitalsT??vitals.temperature,vitalsBP:fields.vitalsBP??vitals.bloodPressure,
      vitalsP:fields.vitalsP??vitals.pulse,vitalsR:fields.vitalsR??vitals.respiration,vitalsDetail:fields.vitalsDetail,
      tcmDetail:"",xianbingshi:fields.xianbingshi,allergyHistory:fields.guomin,medicationHistory:fields.yongyaoshi,
      tcmLineagePreference:record.tcmLineagePreference,clinicTreatmentCapabilities:"",
    }).map(([k,v])=>[k,text(v)]));
    const extraText = text(symptoms);
    // 模拟先编辑草稿再提交，结构化字段与 rawText 必须同时重建。
    const hisRecord = buildHisRecordSnapshot({ ...draft, ...edits },extraText,false,record.id || "offline");
    return {...record,symptoms:{extraText},vitals,tongue:undefined,pulse:undefined,faceNote:undefined,hisRecord};
  }

  function decision(record, inspect = false) {
    const state = normalizeCaseStateInput(record);
    if (!state) throw new Error("invalid replay record");
    const gate = evaluateSafetyGate(state);
    const permission = derivePrescriptionPermission(withSafetyGate(state));
    const reasons = [...gate.redFlags].sort();
    return {
      ...(inspect ? { tongue: Boolean(state.tongue), pulse: Boolean(state.pulse),
        missing: [...(gate.missingItemCodes ?? [])].sort() } : {}),
      status:gate.status, dose:gate.allowDosePrescription, mode:permission.candidateMode,
      adoption:permission.formalAdoption, count:reasons.length,
      ruleIds:reasons.map(redFlagRuleIdForMessage).sort(),
      // 只传固定的规则分支。不得把含自由文本的理由、病史或问答返回到日志。
      cardiacBranches:reasons.flatMap(reason => {
        if (redFlagRuleIdForMessage(reason) !== "acute-cardiac-event") return [];
        if (reason.startsWith("胸痛/胸闷伴")) return ["companion"];
        if (reason.startsWith("急性或加重胸闷")) return ["acute-tightness"];
        if (reason.startsWith("短时程、新发")) return ["acute-pain"];
        if (reason.startsWith("胸痛/胸闷呈")) return ["pressure"];
        return ["other"];
      }).sort(),
      reasons:createHash("sha256").update(JSON.stringify(reasons)).digest("hex"),
    };
  }
  return {pageShape,decision};
}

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
