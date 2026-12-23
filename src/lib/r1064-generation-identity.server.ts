import { deliveryGatePolicy } from "./delivery-gate-policy";
import { createHash } from "node:crypto";
import { stableDeliveryJson } from "./delivery-text";
import criteria from "../data/tcm-diagnostics-syndrome-criteria.json";
import lineage from "../data/tcm-lineage-card-evidence.source.json";
import factsPolicy from "../data/delivery-facts-policy.source.json";
import nature from "../data/tcm-nature-lexicon.json";
import locations from "../data/tcm-location-lexicon.json";
import textbook from "../data/tcm-textbook-syndrome-formula-table.json";
// 这里不能引带 server-only 的模块：阶段缓存的指纹会被不设别名的脚本间接引入。
const governedData = createHash("sha256").update(stableDeliveryJson({ factsPolicy, nature, locations, textbook, criteria, lineage })).digest("hex");
/** 影响辨证结果的开关（缺省都开）：改任何一个，阶段结果复用要作废。 */
const M03_CHECK_SWITCHES = [
  "CDSS_M03_SECONDARY_GROUP_CHECK", "CDSS_M03_SECONDARY_BROAD_TRIGGER", "CDSS_HISTORY_STATED_DISEASE",
  "CDSS_M03_ELEMENT_SUPPORT", "CDSS_M03_SECONDARY_CRITERIA", "CDSS_M03_SECONDARY_CONSISTENCY",
  "CDSS_M03_DISEASE_POINTS_CHECK", "CDSS_M03_VISIT_REASON_CHECK", "CDSS_M03_METHOD_COVERAGE", "CDSS_M03_LENS_CONSISTENCY",
] as const;
export function r1064GenerationIdentity(env: Record<string, string | undefined> = process.env): string {
  return JSON.stringify({ version: "r1064-wire-v1", delivery: deliveryGatePolicy(env), governedData,
    checks: Object.fromEntries(M03_CHECK_SWITCHES.map(key => [key, env[key] !== "false"])) });
}
