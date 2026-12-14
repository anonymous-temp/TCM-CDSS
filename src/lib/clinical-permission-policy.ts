// 运行时、阶段指纹与发布校验共用已经解释过的开关。返回值不含环境原文。
type Settings = Readonly<Record<string, string | undefined>>;

export function clinicalPermissionPolicy(env: Settings = process.env) {
  const consistentDose = (env.CDSS_DOSE_CONSISTENCY || "").trim().toLowerCase() !== "false";
  const explicit = (env.CDSS_REDFLAG_DOSE_AUTHORIZATION || "").trim().toLowerCase();
  return {
    consistentDose,
    redFlagDoseAllowed: explicit === "allow" || (explicit !== "withhold" && consistentDose),
    explicitOnly: env.CDSS_REDFLAG_EXPLICIT_ONLY !== "false",
  };
}
