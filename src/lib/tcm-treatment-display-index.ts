// Generated from T12 by scripts/build-treatment-display-index.mjs. No treatment choices are made on the client.
import displayIndex from "../data/tcm-treatment-display-index.json" with { type: "json" };

export const TCM_TREATMENT_PROJECT_CODES = [
  "acupuncture", "moxibustion", "tuina", "cupping", "guasha", "needle_knife",
  "acupoint_application", "medicated_plaster", "fumigation_wash", "medicated_bath",
  "auricular", "thread_embedding", "medicated_ironing", "bloodletting", "fire_cautery",
  "hook_cutting", "thread_drainage", "ligation", "diet_therapy", "mind_therapy",
  "qigong_daoyin", "miscellaneous",
] as const;

export type TcmTreatmentProjectCode = typeof TCM_TREATMENT_PROJECT_CODES[number];

const PROJECTS = displayIndex as readonly {code:TcmTreatmentProjectCode; name:string; aliases:string[]; pointFree:boolean}[];
const PROJECT_BY_CODE = new Map(PROJECTS.map(item=>[item.code,item]));
const PROJECT_CODE_BY_ALIAS = new Map(PROJECTS.flatMap((item) =>
  [item.code, item.name, ...item.aliases].map((alias) => [alias.toLowerCase(), item.code] as const)
));


export function parseTcmTreatmentCapabilities(value: unknown): TcmTreatmentProjectCode[] {
  const entries = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/[,，;；|]/)
      : [];
  return [...new Set(entries.flatMap((entry) => {
    const normalized = String(entry || "").trim().toLowerCase();
    const code = PROJECT_CODE_BY_ALIAS.get(normalized);
    return code ? [code] : [];
  }))];
}

/** True when every governed template of the project legitimately has no acupoints/sites
 *  (e.g. 食疗法/意疗法 regimen-style projects). Such projects must not be rejected for an
 *  empty suggestedSitesOrPoints list in a governed plan. */
export function tcmTreatmentProjectIsPointFree(code: string): boolean {
  return PROJECT_BY_CODE.get(code as TcmTreatmentProjectCode)?.pointFree === true;
}
