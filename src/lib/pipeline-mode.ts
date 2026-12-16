export type PipelineMode = "v1";

let warnedRemovedPipeline = false;

/** 交付管线只剩 v1（v2 从未上线，代码已删除）。仍有部署设着 CDSS_PIPELINE=v2 时告警一次，照 v1 运行。 */
export function pipelineMode(env: Readonly<Record<string, string | undefined>> = process.env): PipelineMode {
  if (!warnedRemovedPipeline && env.CDSS_PIPELINE?.trim().toLowerCase() === "v2") {
    warnedRemovedPipeline = true;
    console.warn("[tcm-cdss:pipeline] CDSS_PIPELINE=v2 已删除，按 v1 运行");
  }
  return "v1";
}

/**
 * 旧管线（v1）里关掉的改写环节。只放真实流量记忆回放配对对照证明改坏多于改对的条目（第一〇五轮起），
 * 每条写明量法与数字；回退＝从这里删掉。服务端另读 CDSS_V1_REWRITE_OFF/ON（pipeline-policy.ts），医生页只按这张表。
 */
export const V1_DISABLED_REWRITES: ReadonlyMap<string, string> = new Map<string, string>([
  // 2026-12-15 正式机真实输入 153 例记忆回放，关/不关配对、只评病机链节点治法（Gemini 4 Neon 盲评 75 例有差别的）：
  // 不截断的一方胜 63:6、平 6，错 1:6。截断把「辛温解表，散寒透邪」留成「辛温解表」，节点的具体治法被删光。
  ["ds.chainTherapy", "节点治法截成总治法里的项：真实流量配对 63:6 改坏多于改对（第一〇五轮）"],
  // 同一量法，定稿后重写依据整条关/不关配对 65 例：辨病依据不重写胜 57:7，辨证依据重写胜 39:9——只关辨病依据这一半。
  ["orch.finalDiseaseRationale", "定稿后重写辨病依据：真实流量配对 57:7 不如原文；辨证依据照旧重写（第一〇五轮）"],
  // 同一量法，分析对齐重写关/不关配对有差别的 38 例：不重写胜 54:26（辨证依据 15:4、病性 10:4、总体病机 13:6），错误 18:16 持平。
  ["orch.analysisAlignment", "按结论重写分析并删去不一致的句段：真实流量配对 54:26 不如原文（第一〇五轮）"],
  // 同一量法，开方未被重抽的 24 例（治法与药味相同）：不删饮食栏里的「少食X」胜 21:0、平 3。
  ["ds.dietDedupe", "注意事项忌口时删饮食栏同一食物的少食句：真实流量配对 21:0 不如不删（第一〇五轮）"],
  // 同一量法，病历里对得上该证素表现（与主证共有的也算）却因未凑齐辨证要点而撤的：不撤胜 33:12，错误 11:16。
  // 病历里一条表现都对不上的仍撤（orch.elementWithdrawNoSigns 仍开），只撤标签见下一条。
  ["orch.elementWithdrawWithSigns", "病历有该证素表现却撤下：真实流量配对 33:12 不如不撤（第一〇五轮）"],
  // 同一量法，病历里一条表现都对不上的证素：只撤病性/病位标签与待核实、句子照留（A5e）对整条撤回（B1）有差别的 37 例：
  // 只撤标签胜 87:8、平 6，错误 10:25（病机链节点治法 20:0、总体病机 26:0、辨证依据 21:1、治法 11:0）。
  ["orch.elementWithdrawProse", "撤下病历无表现的证素时连带删去分析句、治法与病机链：真实流量配对只撤标签更好 87:8（第一〇五轮）"],
]);

/** 医生页只读这一项。登记表的完整性与调用点仍由服务端注册表和双向扫描核验。 */
export function displayRewriteAllowed(ruleId: "dt.resolutionReasons"): boolean {
  return !V1_DISABLED_REWRITES.has(ruleId);
}
