/**
 * 开方阶段（M04）在 v2 下仍保留的改写环节（重做阶段三，2026-12-13）。主控把这里的条目并进 pipeline-policy.ts 的 V2_KEEP。
 * 每条都是只删不改写文字的环节，且背后有甲方点名的交付约定（ledger 条目）或 v2 第一轮成对盲评的退步项。浏览器可用：只导出常量。
 *
 * 不在这里、但同样在 v2 下照跑的（不是改写环节，没有 ruleId）：
 *  - 方名身份绑定：组成核不上受控方时方名按「本例辨证组方」交付（tcm-formula-provenance enrichReasoning 的 boundName）；
 *  - 删药与改方义成对：服务端删掉的药，方义里讲它的分句同一步去掉（m04-paired-removal.ts）；
 *  - 孕期措辞单一出处：逐味提示的孕期「禁用/慎用」照药典标签写（candidate-boundary-text pregnancyWordingRule）；
 *  - 一致性扫描后交还模型重写一次（m04-v2-revision.server.ts，CDSS_M04_V2_REVISION=off 关闭）；
 *  - 开方瘦提示与按病例知识包（m04-prompt-v2.ts，CDSS_M04_V2_PROMPT=off 退回 v1 提示词）。
 */
export const PRESCRIBE_KEEP = [
  [
    "orch.finalModificationTopUp",
    "主方与加减仍由主生成一起写。标准十例两轮各有九例在冲突和安全删除后不足两项，保留原有一次缺项复核，逐项回到病历、处方与安全合同，无可用依据时允许空。",
  ],
  [
    "ms.consolidateHerbs",
    "只删不改：食材与无克数药引移出药味表、参类同用只留一味（甲方 10.12「不要人参党参同用」）、同源药同用只留一味（甲方 10.29 生姜与干姜；v2 第一轮 0→3）、同一味药两种炮制品只留一味（第四十六轮）。删药时方义同步走 m04-paired-removal",
  ],
  [
    "mc.patentSelection",
    "只删与排序：中成药寒热虚实方向与证相反的不列（v2 第一轮盲评 0→5：风寒用柴连口服液、热痹用温热膏）、说明书「用于」说不到本例主要问题的不列（甲方 10.26 病历 8 穿黄清热胶囊、龙血竭胶囊），对证的排前",
  ],
] as const;
