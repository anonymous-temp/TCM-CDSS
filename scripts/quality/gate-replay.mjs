// 输入为病例数组。输出只含顺序对应的安全判定及理由摘要，禁止在容器外记录病历。
import {readFileSync} from "node:fs";
import {auditVariants, gateReplayTools} from "./gate-perturb.mjs";
import {normalizeCaseStateInput} from "@/lib/diagnosis-types";
import {buildHisRecordSnapshot} from "@/app/diagnosis/DiagnosisClient.tsx";
import {evaluateSafetyGate, withSafetyGate, derivePrescriptionPermission, redFlagRuleIdForMessage} from "@/lib/diagnosis-safety";

const {pageShape,decision} = gateReplayTools({normalizeCaseStateInput,buildHisRecordSnapshot,evaluateSafetyGate,
  withSafetyGate,derivePrescriptionPermission,redFlagRuleIdForMessage});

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
