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
  // 第一一四轮（2026-12-22）。量法：正式机真实病历 461 份（12/11–12/21），步骤照跑、只把它对那一栏的改动还原，端到端盲评（甲乙随机，
  // 四位评审）；下面这几处合计 105:12 改坏多于改对，硬伤 29→6。动手前由 Fable 5.2 与 Gemini 4 Neon 各复核一遍，凡是「甲方当初提过意见」的
  // 都收窄成只撤改坏的那一半，另一半照旧（写在各条后面）。
  ["vs.westernNegativeAssertions", "西医鉴别要点「无X」改写：配对盲评 11:2 不如原文；把病历肯定写着的表现写成「无」仍删，年龄、性别、查体核对照旧（第一一四轮）"],
  ["vs.pendingSymptomLabel", "西医主诊断「X待查」换成「X症状」：配对盲评 5:0 不如原文（「眩晕待查」成了「头晕」）；「待因」与主次倒置的纠正照旧（第一一四轮）"],
  ["vs.chainEvidenceSubstitute", "病机链证候依据借别条顶替：配对盲评 15:0 不如原文（主诉被换成「左下腹无压痛」）（第一一四轮）"],
  ["ds.tcmRecordAssertions", "中医三栏句中裁剪部位、起病缓急、病程长短：配对盲评 14:0 不如原文（留下半句）；对不上的数字病程照删，西医依据照旧裁（第一一四轮）"],
  ["pc.emptyNatureCuts", "本虚或标实栏空着就删整句分析：配对盲评 10:1 不如原文（辨证依据只剩舌脉两句）；病性栏按依据补词照旧（第一一四轮）"],
  ["m2.directionalRationale", "追问理由换成中性模板：配对盲评 15:1 不如原文；写出方名、时间说反、空泛的仍换（第一一四轮）"],
  // 同一批病历，461 份里 35 份走到这一支：不锁以后「不能用」20→0（两位评审一致），其中 19 份是咳嗽·肺气上逆证被锁成越婢加半夏汤。
  // 证名写了病机的（气血两虚证→八珍汤）照锁：那几份本来说得通，通治底方也接不住。
  ["fi.neutralReverseLock", "证名没写病机时按证名反查锁方：35 份真实病历配对，锁了不能用 20 份、不锁 0 份；写了虚实寒热痰湿的证名照锁（第一一四轮）"],
]);

/** 医生页只读这一项。登记表的完整性与调用点仍由服务端注册表和双向扫描核验。 */
export function displayRewriteAllowed(ruleId: "dt.resolutionReasons"): boolean {
  return !V1_DISABLED_REWRITES.has(ruleId);
}
