import { isPediatricPatient, NON_DOSE_PRESCRIPTION_MARKER, pediatricDoseRuleForCase } from "./diagnosis-safety";
import { formulaBaselineDisplayNames, originalFormulaForCatalogEntry } from "./formula-baseline-display";
import type { CaseState } from "./diagnosis-types";
import { assessLactationState, assessPregnancyState, isPositiveOrPossibleClinicalState, recentChildbirthMentioned } from "./clinical-state";
import { cdssReasonCodeMarker } from "./cdss-reason-codes";
import { executableFormulaCompilationReferences, formulaManualDoseIngredients, formulaNameWithLockedBook, signedFormulaCompilationNames } from "./tcm-formula-provenance";
import { retrieveTcmFormulaCandidatesForReasoning } from "./tcm-formula-indications";
import { clinicianDoseHerbClass, getTcmHerbDoseLimit } from "./tcm-knowledge";
import { requiredDecoctionRequirement } from "./herb-decoction-rules";

type PriorReasoningLike = {
  overview?: {
    recommendedFormulaNames?: readonly string[] | null;
    primarySyndrome?: unknown;
  };
  therapy?: { overallMethod?: unknown; overallPrinciple?: unknown };
} | null | undefined;

/**
 * M04 模型输出彻底不可回收（截断/无候选/结构不闭合）时的**确定性**兜底：
 * 若 M03 已锁定受治理经典方且其基准组成可编译，则渲染「方名 + 受治理基准组成 +
 * 药典剂量区间 + 特殊煎法 + 监管扣除说明」——全部来自本地受治理知识库，不经模型。
 *
 * 为什么值得做：此前这条路径返回一页「未形成处方」，医生一无所获，只能脱离系统徒手开方
 * （甲方生产实测病例6/10：HTTP 200 但页面等于空白，M05/HIS 无法继续）。锁定方的法定组成
 * 与药典区间是系统**本来就核验过**的数据，把它们按「用量由医师确定」的非剂量形态给出，
 * 是证据绑定语义下能给的最大帮助。
 *
 * 边界（保持诚实）：
 *  · 仍是非剂量输出（保留 CDSS_NON_DOSE_PRESCRIPTION 标记）——系统不给具体克数，
 *    区间仅为药典边界，用量由医师确定并经院内审方复核；
 *  · M03 未锁方或锁定方不可编译时，回退到原有安全有限文案（调用方兜底）；
 *  · 不产生结构化 M04 载荷，不参与签名——它是给医生看的确定性参考，不是可采纳候选。
 */
/** 参考页的特殊人群提醒：只认病历已记录文本，命中即在安全边界段前置一条确定性提示。 */
function specialPopulationNotice(state: CaseState): string | undefined {
  const text = [
    state.chiefComplaint,
    state.hisRecord?.fields?.xianbingshi,
    state.pastHistory,
    state.hisRecord?.fields?.jiwangshi,
  ].filter(Boolean).join("；");
  const age = Number(state.patient?.age);
  // 读受治理的孕哺判据与「一年内分娩」，不看字面（2026-10-24）：字面判据把「否认妊娠」「妊娠可能性尚待核实」「未哺乳」也当成孕产妇。
  if (isPositiveOrPossibleClinicalState(assessPregnancyState(text)) || isPositiveOrPossibleClinicalState(assessLactationState(text)) || recentChildbirthMentioned(text)) {
    return "**特殊人群提醒**：本例涉及妊娠/产褥/哺乳背景。上表为方剂通用基准，其中药味须逐味核对妊娠禁忌与慎用（如半夏、枳实类须炮制并由医师权衡），采纳前必须完成产科评估并经药师复核。";
  }
  if (isPediatricPatient(state)) {
    const rule = pediatricDoseRuleForCase(state);
    return rule
      ? `**特殊人群提醒**：本例为儿童（${rule.label}）。上表剂量区间为成人药典边界，儿童每味药取成人一般用量的 ${rule.fractionText} 以内（《中药学》《中医儿科学》年龄分数法），并结合体重个体化确定，不得直接套用成人剂量。`
      : "**特殊人群提醒**：本例为儿童，但年龄段未能判定。上表剂量区间为成人药典边界，儿童用量须按年龄分数法折算后个体化确定，不得直接套用。";
  }
  if (Number.isFinite(age) && age >= 75) {
    return "**特殊人群提醒**：本例为高龄患者。用量宜从药典区间低值起步，结合肝肾功能与合并用药由医师确定并经药师复核。";
  }
  return undefined;
}

export function buildDeterministicFormulaReferenceFallback(
  state: CaseState,
  prior: PriorReasoningLike,
): string | undefined {
  const names = signedFormulaCompilationNames(prior)
    .filter((name): name is string => typeof name === "string" && Boolean(name.trim()));
  let references = names.length > 0 ? executableFormulaCompilationReferences(names) : [];
  let recallBased = false;
  if (references.length === 0) {
    // M03 没锁方（自拟方向）或锁定方不可编译时，退一级：按签名证候/病机做**确定性检索**，
    // 取受治理目录中可编译的最匹配方作为参考（检索证据+治理加权排序，非模型生成）。
    // 「一页空白」在任何路径下都是产品缺陷（甲方定性）；检索级参考明确标注"未经本例辨证锁定"，
    // 医生知道它的证据等级低于锁定方参考。
    const syndrome = typeof prior?.overview?.primarySyndrome === "string" ? prior.overview.primarySyndrome.trim() : "";
    if (!syndrome || /依据不足|尚未|不稳定/.test(syndrome)) return undefined;
    try {
      const recalled = retrieveTcmFormulaCandidatesForReasoning(
        prior as Parameters<typeof retrieveTcmFormulaCandidatesForReasoning>[0],
        6,
      );
      const compilable = recalled
        .map((candidate) => candidate.name)
        .filter((name): name is string => typeof name === "string" && Boolean(name));
      references = executableFormulaCompilationReferences(compilable).slice(0, 2);
      recallBased = references.length > 0;
    } catch {
      return undefined;
    }
  }
  if (references.length === 0) return undefined;

  const syndrome = typeof prior?.overview?.primarySyndrome === "string" ? prior.overview.primarySyndrome : "";
  const method = typeof prior?.therapy?.overallMethod === "string"
    ? prior.therapy.overallMethod
    : typeof prior?.therapy?.overallPrinciple === "string" ? prior.therapy.overallPrinciple : "";

  const sections = references.map((reference) => {
    // 药名写饮片基础名加原方炮制，不带调剂品名（formula-baseline-display）。
    const identity = formulaNameWithLockedBook(reference.formulaName, names);
    const displayNames = [...new Set(formulaBaselineDisplayNames(reference.ingredients, originalFormulaForCatalogEntry(identity, reference.source)))];
    const rows = displayNames.map((name, index) => {
      const clinicianClass = clinicianDoseHerbClass(name);
      const regulatoryBlocked = clinicianClass === "controlled_or_toxic" || clinicianClass === "endangered_or_banned";
      const limit = getTcmHerbDoseLimit(name);
      // 区间来源如实写：药典未收载药材的参考用量不得标成「药典区间」（2026-09-28 前龙骨、五灵脂等
      // 未复核的校准层数值在这里一律印成「药典区间」）。
      const range = regulatoryBlocked
        ? "受监管限制，不展示剂量"
        : limit?.min != null && limit?.max != null
          ? `${limit.min}–${limit.max}g（${limit.sourceType === "reference" ? "参考用量，药典未收载" : "药典区间"}）`
          : "由医师确定";
      const decoction = requiredDecoctionRequirement(name) || "";
      return `| ${index + 1} | ${name} | ${range} | ${decoction} |`;
    });
    const deducted = formulaManualDoseIngredients(identity);
    return [
      `### ${reference.formulaName}（${reference.source}）`,
      "",
      "| 序号 | 药名 | 剂量区间（来源） | 特殊煎法 |",
      "|---|---|---|---|",
      ...rows,
      ...(deducted.length > 0
        ? ["", `> 原方另含 ${deducted.join("、")}（毒性/管制类）：系统不为其编制用量，是否使用及用量由医师按监管要求单独决定并经审方复核。`]
        : []),
    ].join("\n");
  });

  return [
    NON_DOSE_PRESCRIPTION_MARKER,
    cdssReasonCodeMarker("deterministic_reference"),
    "## 当前结论",
    recallBased
      ? "本轮模型未能形成可核验的剂量级候选处方（输出截断或未通过结构化合同）。M03 本次未锁定经典方；以下为按已签名证候/病机**确定性检索**到的标准方剂参考（未经本例辨证锁定，证据等级低于锁定方），组成与药典剂量区间均来自标准方剂资料，供医生参考判断。"
      : "本轮模型未能形成可核验的剂量级候选处方（输出截断或未通过结构化合同）。以下为 M03 已锁定方剂的**标准基准组成与药典剂量区间**——全部来自标准方剂资料的确定性数据，不含模型生成内容，供医生直接参考定量。",
    "",
    ...(syndrome || method
      ? [`**辨证锚点**：${[syndrome, method].filter(Boolean).join("；")}`, ""]
      : []),
    ...sections,
    "",
    "## 处方安全边界",
    ...(specialPopulationNotice(state) ? [specialPopulationNotice(state) as string, ""] : []),
    "上表剂量区间为药典边界而非本例建议量；具体用量由医师结合本例证候强度、年龄与体质确定，采纳前须经院内审方复核。可点击「重新生成」再次尝试形成完整剂量级候选。",
  ].join("\n");
}
