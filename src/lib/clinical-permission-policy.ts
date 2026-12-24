// 运行时、阶段指纹与发布校验共用已经解释过的开关。返回值不含环境原文。
type Settings = Readonly<Record<string, string | undefined>>;

export function clinicalPermissionPolicy(env: Settings = process.env) {
  const consistentDose = (env.CDSS_DOSE_CONSISTENCY || "").trim().toLowerCase() !== "false";
  const explicit = (env.CDSS_REDFLAG_DOSE_AUTHORIZATION || "").trim().toLowerCase();
  return {
    consistentDose,
    redFlagDoseAllowed: explicit === "allow" || (explicit !== "withhold" && consistentDose),
    explicitOnly: env.CDSS_REDFLAG_EXPLICIT_ONLY !== "false",
    // 第一一六轮红旗过度预警几类降级：缺省开（正式机 12/22–12/23 的 17 个红旗病例回放只降级被复核判为过度的 3 例，另 1,418 份真实输入 0 变化）；
    // CDSS_REDFLAG_PRECISION=off 回退。只在打开时出现这个键。
    ...((env.CDSS_REDFLAG_PRECISION || "").trim().toLowerCase() !== "off" ? { redFlagPrecision: true } : {}),
  };
}
