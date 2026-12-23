import type { RewriteRule } from "./pipeline-policy";

/** 按调用边界登记。只由同一回调产出并消费的改写随回调一起关闭，避免预取、重试或合并漏跑。 */
export const ORCHESTRATION_REWRITE_RULES: readonly RewriteRule[] = [
  { ruleId: "orch.westernHalf", cls: "F", site: "diagnosis-api.ts m03WesternHalfTransform", mapRows: "W03,W04,W05,W06,W07,W08,W09,W10", what: "西医依据预写与定稿、主名重选和证据核对、主张删句、就诊原因改名及确诊与同义名归并" },
  { ruleId: "orch.overviewPrefetch", cls: "F", site: "diagnosis-api.ts enqueueM03ModuleDrafts", mapRows: "T04,T06", what: "中医半尚未写完时预发治法补项和鉴别补位" },
  { ruleId: "orch.tcmHalf", cls: "F", site: "diagnosis-api.ts m03TcmHalfTransform", mapRows: "T01,T02,T03,T04,T05,T06,T07,T08,T09,T10,T11,T12,T13,T14,T15,T16,T17,T18,T19", what: "就诊原因与辨病要点核对、分型改名、治法依据鉴别补写、兼证与证素收口、主张删句、流派视角与锁方扩围、舌脉补述、危重兼证升主及四种整半重抽" },
  { ruleId: "orch.elementSupport", cls: "E", site: "diagnose/route.ts m03TcmHalfTransform elementDecision", mapRows: "T09", what: "按辨证要点撤下证名以外的证素并删去相关分句" },
  { ruleId: "orch.elementWithdrawWithSigns", cls: "E", site: "m03-syndrome-element-closure.server.ts applyElementSupportDecision", mapRows: "T09", what: "病历有该证素表现但未凑齐辨证要点时撤下证素并删句" },
  { ruleId: "orch.finalDiseaseRationale", cls: "F", site: "m03-final-rationale-validation.server.ts effectiveFinalRationalePair", mapRows: "T19", what: "定稿后重写辨病依据（辨证依据另算）" },
  { ruleId: "orch.elementWithdrawNoSigns", cls: "E", site: "m03-syndrome-element-closure.server.ts applyElementSupportDecision", mapRows: "T09", what: "病历里对不上任何表现的证素撤下并删句" },
  { ruleId: "orch.elementWithdrawProse", cls: "D", site: "m03-syndrome-element-closure.server.ts withdraw", mapRows: "T09", what: "撤下无据证素时连同依据、总体病机、病机链、治法里的分句一起删" },
  { ruleId: "orch.secondaryCriteria", cls: "E", site: "m03-secondary-syndrome-consistency.server.ts reconcileSecondarySyndromes", mapRows: "T08", what: "模型写的兼证按《中医诊断学》辨证要点条数判，不够数的撤下并删治法与「兼X」字样" },
  { ruleId: "orch.elementPromoteSecondary", cls: "F", site: "m03-syndrome-element-closure.server.ts promote", mapRows: "T09", what: "证素过辨证要点而没有合称可改时另立一条兼证并补治法" },
  { ruleId: "orch.methodCoverage", cls: "F", site: "diagnose/route.ts m03TcmHalfTransform methodFrom", mapRows: "T06", what: "跨厂商补写治法项" },
  { ruleId: "m2.directionalRationale", cls: "E", site: "m02-question-review.server.ts reviewM02QuestionPlan", mapRows: "M02", what: "追问理由说到证型、治法倾向时整句换成中性模板" },
  { ruleId: "orch.elementClosure", cls: "E", site: "diagnosis-api.ts closeM03Elements", mapRows: "T09,T12,T15,V15,A09,A10,A11,A12,A13", what: "依兼证和证素台账合并、升主、撤回及重复收口" },
  { ruleId: "orch.candidatePreparation", cls: "F", site: "m04-final-delivery.server.ts prepareM04CandidateContent", mapRows: "P20,P21,P22,P23,P24,A14,A16", what: "并行或串行核对方义、专写加减、剔除不适配行、补位并回写，教材补位另受 mc.textbookConditions 约束" },
  { ruleId: "orch.finalModificationTopUp", cls: "F", site: "m04-final-delivery.server.ts applyM04FinalContent", mapRows: "P23,A14,A16,Z24", what: "定稿再次补写加减并投影" },
  { ruleId: "orch.analysisAlignment", cls: "F", site: "diagnosis-api.ts m03AnalysisAlignment", mapRows: "V18,V19", what: "按结论重写分析并删去不一致的句段" },
  { ruleId: "orch.consistencyReview", cls: "F", site: "diagnosis-api.ts reviewEmissionConsistency", mapRows: "L16", what: "诊断和开方定稿通读及采纳" },
  { ruleId: "orch.finalRationale", cls: "F", site: "diagnosis-api.ts createFinalRationaleAuthor", mapRows: "V17,Z03,Z04,Z05,Z06,Z07", what: "预取与重写辨病辨证依据、核对主张、删句及整对采纳" },
  { ruleId: "orch.finalHerbFunctions", cls: "F", site: "diagnosis-api.ts selectFinalHerbFunctions", mapRows: "Z08", what: "按处方定稿选择并替换逐味功效" },
];
