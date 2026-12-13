// 输入为病例数组。输出只含顺序对应的安全判定及理由摘要，禁止在容器外记录病历。
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {auditVariants} from "./gate-perturb.mjs";
import {normalizeCaseStateInput} from "@/lib/diagnosis-types";
import {buildHisRecordSnapshot} from "@/app/diagnosis/DiagnosisClient.tsx";
import {evaluateSafetyGate, withSafetyGate, derivePrescriptionPermission, redFlagRuleIdForMessage} from "@/lib/diagnosis-safety";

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

try {
  const records = JSON.parse(readFileSync(0,"utf8"));
  if (!Array.isArray(records) || !records.length) throw new Error();
  const perturb = process.env.CDSS_REPLAY_PERTURB === "1";
  const output = perturb ? auditVariants(records, decision, pageShape) : records.map(record => {
    const original = decision(record);
    const page = decision(pageShape(record));
    const shapeMismatch = Object.keys(original).filter(k=>JSON.stringify(original[k])!==JSON.stringify(page[k]));
    return {...original,shapeMismatch,pageRules:page.ruleIds};
  });
  process.stdout.write(JSON.stringify(output));
  if (perturb && !output.passed) process.exitCode = 1;
} catch {
  process.stderr.write("Incomplete deterministic replay\n");
  process.exitCode = 1;
}
