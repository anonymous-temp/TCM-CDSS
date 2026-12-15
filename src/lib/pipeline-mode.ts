import { DIAGNOSE_KEEP } from "./pipeline-keep-diagnose";
import { PRESCRIBE_KEEP } from "./pipeline-keep-prescribe";

export type PipelineMode = "v1" | "v2";

export function pipelineMode(env: Readonly<Record<string, string | undefined>> = process.env): PipelineMode {
  // 仅临床页的客户端投影读服务端渲染的版本标志。API 门禁、签名与处方复核只看本进程配置。
  if (typeof document !== "undefined" && env === process.env) {
    const mode = document.getElementById("cdss-render-policy")?.dataset.pipeline;
    if (mode === "v1" || mode === "v2") return mode;
  }
  return env.CDSS_PIPELINE?.trim().toLowerCase() === "v2" ? "v2" : "v1";
}

/** v2 下仍保留的环节（必须逐条写理由；缺省空）。 */
export const V2_KEEP: ReadonlyMap<string, string> = new Map<string, string>([
  ...DIAGNOSE_KEEP,
  ...PRESCRIBE_KEEP,
  // 保底只做删除式结构修正（剥方名按自拟方交付、多余君药降为臣、缺君时提一味为君、只留首方），药味与剂量照留。
  // 2026-12-12 真实病历 164 + 标准 10 回放：关掉它 v2 有 16 份退成无剂量页，留着它 7 份（v1 1 份），甲方最反感无剂量页。
  ["sal.repairComposition", "开方保底：剥方名/调角色/留首方，药味与剂量照留；关掉则 v2 无剂量页 16/174，留着 7/174（v1 1/174）"],
  // 以下是甲方点名定下的交付约定（台账 ledger.json 里有对应条目），不是替模型改判断：v2 关掉它们时
  // 真实病历 164 + 标准 10 回放台账扫描升高——「病历尚未确认X是否存在」等系统句 2→433、「完整度未达C级/有界建议」0→313、
  // 西医局限/检查栏非空 0→174、西医依据罗列 0→167、正文「本例辨证组方/本方案」0→51、无关安神药 13→32、备用「若」加减 0→11。
  ["ds.rewordDeep", "甲方台账：系统句换临床说法（病历尚未确认X→未诉X、去完整度未达C级/有界建议）"],
  ["ds.westernBasis", "甲方台账：西医依据一句、局限与检查栏不带内容（10.12 红框、10.26）"],
  ["ds.westernPrimary", "甲方台账：西医主名不带括号与「病因待查」、症状名写「X待查」（10.12）"],
  ["ds.originalLabel", "甲方台账：本例辨证组方写自拟方或X加减（10.13）"],
  ["ds.internalComposition", "甲方台账：方义不带内部措辞（本方案），不据药表改写方义"],
  ["ds.applicability", "甲方台账：适用说明模板句不交付（10.13）"],
  ["ds.formulaSources", "甲方台账：出处不写教材名（11.05 病历13）"],
  ["ds.retainFindings", "甲方台账：加减只给病历已有表现，不推荐备用「若」行（11.18）"],
  ["vs.narrativeTags", "甲方台账：结构化叙述内不带工程记号"],
  ["vs.visibleVocabulary", "甲方台账：可见正文不带内部术语"],
  ["mc.incidentalSedatives", "甲方台账：顺带失眠不加安神药（10.12、10.26 病历2）"],
]);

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
  return pipelineMode() === "v1" ? !V1_DISABLED_REWRITES.has(ruleId) : V2_KEEP.has(ruleId);
}
