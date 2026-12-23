import { courseSpans } from "./western-record-course";
import slowMarkersSource from "../data/m05-followup-slow-markers.source.json";
import "server-only";
import { createHash } from "node:crypto";

import type { CaseState, ClinicalReasoningResultV2 } from "./diagnosis-types";
import { SIX_HEALTH_FOLLOWUP_DIMENSIONS } from "./tcm-followup-dimensions";
import { patientInstructionProhibitionsIn } from "./clinical-vocabulary-prohibitions";
import { modificationTriggerNotFinding, PRECAUTION_DOSE_LIKE } from "./m04-proposal-compiler";
import { withoutAgeImplausibleReproductiveStatements, authoritativePatientAgeYears, patientSexText, patientFacingFirstReview, hasStrongPrescriptionRisk, isRecordCompletenessStatement, pregnancyAdviceRelevant, registeredPatientSex, reproductiveAdviceRelevant, sanitizeFreeTextForModel, trustedInputText } from "./diagnosis-safety";
import generalDomainsSource from "../data/m05-followup-general-domains.source.json";
import { adultFollowupReferences, diseaseCareItemsForName } from "./western-disease-care";
import { signListForPopulation, type HerbBoundaryAudience } from "./candidate-boundary-text";
import { createTextModelClient, getControlledTerminologyModelConfig, textModelRequestTuning } from "./text-model";
import { observeModelTask } from "./cdss-model-task-telemetry";
import { consumeFollowupWork, type FollowupSharedWork } from "./m05-followup-shared-work";
import { bindAuthoredFollowup, retainFollowupSource } from "./model-adoption.server";
import { sanitizeAndParseModelJson } from "./model-json-sanitize";
import { closeDanglingTerminalPunctuation, joinDelimitedClauses, splitDelimitedClauses } from "./prose-clause-cleanup";

/**
 * M05 临床内容的作者是模型，不是模板。
 *
 * 【改之前是什么样】M05 整段是拼出来的：
 *   · 「生活管理」是**一句写死的话**——「按本例非药物建议安排饮食、作息、情志和活动；
 *     不要自行叠加中药或中成药…」——寒证与湿热证的病人拿到的逐字相同；
 *   · 六维复评表 sixHealthFollowupTable() **无参数**，所有病人一模一样的六行；
 *   · 「评级依据」是三选一的三元式。
 * 逐例变化的只有从 M03/M04 事实里取的槽位（coreMetrics / firstReview / efficacyTrigger）。
 * 一个辨证论治系统，给风寒表实和湿热下注的病人发同一份调护，本身就是错的：
 * 寒证忌生冷、湿热忌肥甘、肝郁重情志、阴虚忌辛燥——这些恰恰是中医随访的价值所在。
 *
 * 【改之后谁拍板】
 *   · **安全结论仍是确定性的**：最高提示强度、综合风险判断、评级依据、医生需确认事项，
 *     全部来自灵犀处方后审方，模型碰不到。风险 verdict 不许模型写，这条不动。
 *   · **临床内容交给模型**：复诊评估重点、疗效评价口径、生活管理、六维里挑哪几维——
 *     这些要理解本例的证候与方药，是模型的活。
 *
 * 【模型说错了会怎样，谁接住】
 *   · 写出剂量/药名/指南引用 ⇒ 确定性校验驳回，整体回落今天的模板（逐字不变）。
 *   · 挑的维度不在受治理六维里 ⇒ 丢弃越界项；一个都不剩就回落全六维。
 *   · 超时/未配置/解析失败 ⇒ 返回 null，调用方使用原模板。
 *   · 模型只能**补充**这几个槽位，改不了安全总评、改不了随访时间轴、
 *     也删不掉「不要自行叠加中药或中成药，复诊时携带全部药物清单」这条固定安全句。
 */

// 线上实测（qwen3.8-flash，2026-09-19/20）：p50 9.0s、p90 撞 12s 上限、21 次里 4 次超时。
// 超时那 19% 是最差的结局——医生等满 12s，拿到的却是与不调模型完全相同的模板。
// 放到 20s 并改成环境变量可调；白天高峰百炼出字速度会掉到 1/3，12s 在那个时段不够用。
const AUTHORING_TIMEOUT_MS = (() => {
  const value = Number(process.env.M05_FOLLOWUP_AUTHORING_TIMEOUT_MS || 20_000);
  return Number.isFinite(value) && value >= 5_000 && value <= 30_000 ? Math.round(value) : 20_000;
})();
const GOVERNED_DIMENSIONS = SIX_HEALTH_FOLLOWUP_DIMENSIONS.map((item) => item.dimension);

/** 引用标记：证据绑定要求引用必须有 KB 条目背书。纯格式判据。 */
const CITATION_LIKE = /(?:doi|DOI|PMID|指南|共识|《[^》]{2,40}》\s*\d{4})/;

export type AuthoredFollowupContent = {
  reviewFocus: string;
  efficacyCriteria: string;
  lifestyle: string;
  dimensions: string[];
  /**
   * 随访时间轴那张表的「观察指标」。
   *
   * 【为什么也得交给模型】这一格原先是 coreFacts 拼出来的：
   *   `${westernDiagnosis.primary.supportingFacts + primarySyndromeBasis + 主诉}的严重程度、发作频次及对日常功能的影响`
   * 实测（tmp-probe/repro-m05-indicators.mjs，湿热下注/下尿路感染例）逐字输出：
   *   「下尿路感染；小便灼热涩痛5天；小便灼热；**苔黄腻**的严重程度、**发作频次**及对日常功能的影响」
   * ——「下尿路感染」是诊断不是观察指标，「苔黄腻」没有发作频次。而且传不传 authored
   * 输出**一字不差**：散文那一面已经交给模型了，这张表还是拼串，模型在这里根本没有通道。
   * 「本例复诊要盯哪几个指标」与「复诊重点评估什么」是同一类判断，没有理由一个交模型一个拼串。
   *
   * 空数组 ⇒ 调用方逐字回落今天的 coreMetrics 拼串。
   */
  monitoringIndicators: string[];
  /**
   * 本例出现后应立即去急诊的危险表现（2026-09-28）。
   *
   * 随访计划写进病历、交给患者，「什么情况立即去急诊」必须针对本例病情写具体表现
   * （腹泻例：便血或黑便、脱水；咳嗽例：高热、气促、胸痛、咯血），这是模型的活。
   * 不足 2 条时调用方回落不分病种都成立的通用急症表现，不会空着。
   */
  urgentSigns: string[];
  /**
   * 结构化随访时间轴条目（2026-08-12）。
   *
   * 此前这张表**只有 indicators 一栏是模型写的**，而且两条目共用同一份：
   *   · action 是两条写死的字符串（「完成首次复诊与疗效复评」「记录症状变化并按触发条件提前复评」）；
   *   · time 第二条恒为「治疗期间随时」；
   *   · triggers 主体恒为「主要症状较首诊无改善或加重，或出现新的伴随症状」。
   * 一个风寒表证与一个湿热淋证拿到的时间轴逐字相同——这不是随访方案，是排版。
   *
   * 现在整条由模型按本例撰写。三条边界不变：
   *   ① 第一条的时间点**必须**等于处方煎服法确定的首次复诊时间（否则表与正文各说各的）；
   *   ② 审方得出的安全触发条件**只增不减**地并进第一条（模型删不掉安全项）；
   *   ③ 红旗 / 无结构化剂量 / 硬剂量边界三条降级路径**完全不走模型**。
   * 空数组 ⇒ 调用方逐字回落今天的两条模板。
   */
  timeline: AuthoredTimelineItem[];
};

export type AuthoredTimelineItem = {
  time: string;
  action: string;
  indicators: string[];
  triggers: string[];
};

/**
 * 旧模板里那几句话本身就是「套话」的定义。模型如果原样吐回来，等于没写——
 * 逐条列出来拒掉，比在提示词里说「不要写套话」有用：后者不可验证。
 */
const TEMPLATE_BOILERPLATE = [
  "完成首次复诊与疗效复评",
  "记录症状变化并按触发条件提前复评",
  "主要症状较首诊无改善或加重，或出现新的伴随症状",
  "治疗期间随时",
  "新发不适或原症加重",
  // 2026-09-28 起的患者口吻模板原话，同理。
  "按时复诊，把服药后的变化和不适告诉医生",
  "每天留意症状变化，出现下列情况请提前就诊",
  "服药后主要症状没有好转或反而加重，或出现新的不适",
  "服药期间",
];


/**
 * 年龄、性别一行（2026-12-22 第一一四轮）：此前随访写作的材料里没有病人多大、是男是女，1 岁婴儿的生活管理写着「避免劳累和熬夜、减少低头看手机」。
 * 只给年龄（不满 1 岁给月龄）与性别，与辨证、开方提示词同一口径；没有的不写。
 */
function patientLineForAuthoring(state: CaseState): string {
  const age = authoritativePatientAgeYears(state);
  const sex = patientSexText(state).match(/[男女]/u)?.[0] || "";
  const ageText = age === undefined || !Number.isFinite(age) || age < 0 ? "" : age < 1 ? `${Math.max(1, Math.round(age * 12))}个月` : `${Math.floor(age)}岁`;
  return ageText || sex ? `患者：${[ageText, sex].filter(Boolean).join("，")}` : "";
}

export function clinicalContextForAuthoring(
  state: CaseState,
  syndrome: string,
  pathogenesis: string,
  therapy: string,
  herbs: readonly string[],
  firstReviewTiming: string,
): string {
  const fields = state.hisRecord?.fields;
  const symptoms = state.symptoms || {};
  const supplied = (value: unknown, limit: number) => typeof value === "string"
    ? sanitizeFreeTextForModel(value).slice(0, limit).trim() : "";
  // These are supplied narrative fields, not inferred lifestyle labels. Keep explicit negatives
  // and unknowns intact; the model determines which recorded details matter to this follow-up.
  const course = [...new Set([fields?.xianbingshi, symptoms.presentHistory]
    .map((value) => supplied(value, 1600)).filter(Boolean))].join("；").slice(0, 2000);
  // 与年龄不符的婚育月经记录（疑为录入有误）不交给随访写作。
  const dailyLife = [...new Set([symptoms["个人史"], symptoms.personalHistory, fields?.tcmDetail, symptoms.tcmDetail]
    .map((value) => supplied(typeof value === "string" ? withoutAgeImplausibleReproductiveStatements(value, state) : value, 800)).filter(Boolean))].join("；").slice(0, 1600);
  const primary = state.reasoningDiagnose?.westernDiagnosis?.primary ?? state.reasoningPrescribe?.westernDiagnosis?.primary;
  const diseaseCare = diseaseCareItemsForName(primary?.name || "", state.safetyGate?.status === "red_flag");
  return [
    patientLineForAuthoring(state),
    primary ? `西医判断：${supplied(primary.name, 200)}（${primary.status}），建议检查：${(primary.suggestedChecks || []).map((check) => supplied(check, 200)).join("、")}` : "",
    `已记录的辅助检查：${supplied(fields?.fuzhuJiancha || symptoms.exams || symptoms["辅助检查"], 1400) || "未提供"}`,
    ...adultFollowupReferences(primary?.name || "", authoritativePatientAgeYears(state)).map((text) => `复查参考，仅在所述前提符合时采用：${text}`),
    ...diseaseCare.map((item) => `与该病相关的调护参考：${item.sentence} ${item.timeWindow}`),
    `主诉：${supplied(state.chiefComplaint || fields?.zhushu, 400)}`,
    course ? `已提供的现病史与症状变化：${course}` : "现病史与症状变化：未知",
    dailyLife ? `已提供的问诊与生活信息：${dailyLife}` : "问诊与生活信息：未知",
    "只使用已提供且与本次随访有关的信息；未提供的生活习惯与症状状态保持未知，否定记录不得改为阳性，也不得从证候反推患者习惯。",
    syndrome ? `证候：${sanitizeFreeTextForModel(syndrome)}` : "",
    pathogenesis ? `病机：${sanitizeFreeTextForModel(pathogenesis)}` : "",
    therapy ? `治法：${sanitizeFreeTextForModel(therapy)}` : "",
    herbs.length > 0 ? `处方药味：${herbs.map((herb) => sanitizeFreeTextForModel(herb)).join("、")}` : "",
    `可选复评维度（只能从中挑选，不得新增）：${GOVERNED_DIMENSIONS.join("、")}`,
    // 只作**上下文**给模型参考后续节点怎么排；第一条的 time 由服务端填入，
    // 不要求模型复述它——2026-08-12 线上实测：这个值可长达 25 字且含分号
    //（「完成5剂（5日）后复诊；出现不适或症状加重时提前复诊」），
    // 要求复述的结果是第一条恒被判废、整条时间轴回落模板。
    firstReviewTiming ? `首次复诊时间（系统已定，第一条 time 由系统填入，你不必复述）：${firstReviewTiming}` : "",
  ].filter(Boolean).join("\n");
}

const SYSTEM_PROMPT = [
  "你是中医门诊随访方案的撰写者。随访方案会**写进门诊病历、交给患者本人**，告诉患者：什么时候复诊、",
  "服药期间留意什么、出现什么情况要提前来、出现什么情况要立即去急诊、日常怎么调护。",
  "根据本例的证候、病机、治法与处方，写出**针对这一例**、患者能看懂并照着做的随访内容。",
  "只输出 JSON，字段固定为：",
  '{"reviewFocus":"复诊时医生会重点了解什么、请患者留意记录什么","efficacyCriteria":"患者自己能感觉到的好转标志","lifestyle":"饮食/作息/情绪/活动的具体做法","dimensions":["从可选复评维度里挑3到4个"],"monitoringIndicators":["服药期间请患者留意的变化，3到5条短语"],"urgentSigns":["出现后应立即去急诊的危险表现，3到6条短语"],"timeline":[{"time":"时间点","action":"患者在这个时间点要做什么","indicators":["这段时间请患者留意的变化"],"triggers":["出现什么就提前来诊"]}]}',
  "",
  "口吻（所有字段都适用）：",
  "· 写给患者本人：用「请您」或祈使句，白话，一句一件事。不写证候、病机、治法术语",
  "  （如「脾气来复」「中阳」「浮数」「健脾益气」）；需要提到舌脉时只说「医生会查看舌象和脉象」。",
  "· 不写病历记录状态（如「病历已记录……阳性」「尚未确认……是否存在」），不写系统或医生内部流程",
  "  （如「候选方案」「审方」「复评」「采纳」「辨证」）。这些一经出现，该段会被服务端丢弃。",
  "· 按给出的年龄写：14 岁以下写给家长（进食、睡眠、精神、看护），不写熬夜、久坐、看手机、烟酒、工作这类成人习惯；",
  "  65 岁以上可提醒起身慢、防跌倒。没有给年龄时不写只属于某个年龄段的话。",
  "",
  "字段要求：",
  "· 必须体现本例证候特点，但用白话写出来。寒证忌生冷、湿热忌肥甘厚味、肝郁重情绪疏导、",
  "  阴虚忌辛辣熬夜、气虚忌过劳——写出这一例真正该注意的。",
  "· 结合本例异常检查及已确立的诊断，在复诊重点写要复查的客观指标，时间轴写有依据的复查时机，以及症状持续或加重时需看哪个专科、由医生评估哪项检查。已有检查写复查或比较，不重复建议初查；缺少依据时保留不确定性。糖化血红蛋白、性激素、乙肝病毒DNA、甲胎蛋白、骨密度这类几周到几个月才变化的指标，距上次检查还没到复查周期（糖化血红蛋白约3个月）时，不写本次复诊复查，只按原周期复查。",
  "· reviewFocus：把本例症状、舌脉及检查分开写成可观察指标。按已定处置去向区分先完成的处置和之后的复诊观察，写明原有异常、需防的复发和有依据的客观复查。",
  "  正例：「复诊时医生会重点了解大便每天几次、是否成形，腹胀和胃口有没有好转，精神体力怎样，",
  "  并查看舌象和脉象；请您服药期间留意并记下这些变化。」",
  "· efficacyCriteria：用患者自己能感觉到的变化说明怎样算好转，不承诺疗效。",
  // 第五十九轮（r1077 百例阅卷随访 11 份欠妥）：病历只有「头痛、流涕」，复诊重点与疗效标准却写「怕冷是否好转」「痰由黄稠变稀白」「胸口不再闷」。
  "· reviewFocus 与 efficacyCriteria 里点到的症状，只用下面病例资料里已经写到的症状和舌脉；病例资料里没有的症状（例如没写怕冷就不提怕冷，没写咳痰就不提痰色痰量，没写胸闷就不提胸闷）不要写成“是否好转”“有没有减轻”。",
  "  正例：「大便逐渐成形、次数减少，腹胀减轻、胃口变好、精神体力恢复，说明治疗有效。」",
  "· lifestyle：本例饮食、作息、情绪、活动的具体做法。",
  "· 以上三段每段 30–120 字，中文，不分条不加标题。",
  "· monitoringIndicators：服药期间患者自己能观察到的变化，3–5 条，每条一个短语（不超过 24 字），",
  "  不写诊断名。正例：「大便次数和是否成形」「腹胀和胃口」「白天精神和体力」。",
  "· urgentSigns：本例出现后**不要等复诊、应立即去急诊**的危险表现，3–6 条短语（每条不超过 24 字），",
  "  针对本例病情写具体表现。正例（腹泻）：「大便带血或发黑」「高热不退」「剧烈腹痛」「呕吐不止、口干尿少」。",
  "",
  "· timeline 是**本例的**随访安排，2–4 条，按时间先后排列。每条四栏：",
  "  time＝时间点（如「服药3天」「服药满2周」「疗程结束时」）。**第一条固定是首次复诊，time 写「首次复诊」即可**，",
  "  系统会替换成上面给出的实际时间；第二条起按本例病程安排，不得与第一条重复——",
  "  首次复诊依上文的实际时间。月经病按经期和经净后观察疼痛、经量及周期，后续时间点不要把处方剂数换算成月经疗效复诊日。",
  "  action＝患者在这个时间点要做什么（回门诊复诊？电话或线上告诉医生变化？继续按时服药并观察？），",
  "  写本例真正需要的安排；",
  "  indicators＝这段时间请患者留意的变化（不同时间点留意的内容应不同）；",
  "  triggers＝出现什么情况不要等到这个时间点、应提前来诊。indicators 与 triggers 都写成**字符串数组**。",
  "  **每条的 action 与 triggers 必须因本例而异**。反例（这是模板原话，写出来整份会被丢弃）：",
  "  「完成首次复诊与疗效复评」「按时复诊，把服药后的变化和不适告诉医生」",
  "  「服药后主要症状没有好转或反而加重，或出现新的不适」——这几句放在任何病人身上都成立，等于没写。",
  "  正例（风寒袭肺咳嗽）：time「服药3天」action「电话或线上告诉医生怕冷是否好转、咳嗽是否变得顺畅」",
  "  triggers「出现高热、气喘、痰变黄稠或胸痛」。",
  "· 不得写具体日期（如「8月15日」）——只写相对时间点。",
  "",
  "严禁：写任何剂量或药量；写让患者自行加减药、换方、停药；引用指南或文献；",
  "承诺疗效或给出预后断言；提及处方之外的药物。这些一经出现，整份输出会被服务端丢弃。",
].join("\n");

/**
 * 观察项/触发条件既可能是数组，也可能是模型顺手写成的**一句话**。
 *
 * 2026-08-12 本地实测（真实医案）：模型稳定返回
 * `"triggers":"服药后出现发热、腰痛、血尿或症状加重，立即提前就诊。"` 这样的字符串，
 * 而校验写死 `Array.isArray(...) ? ... : []` ⇒ 判空 ⇒ 整条时间轴废掉 ⇒ 全部回落模板。
 * 模型给的内容本身是对的，是解析太死。两种形态都收：字符串按顿号/分号/逗号切成短语。
 * 这与仓库既有口径一致（symptoms 也支持字符串与数组两种形态）。
 */
function authoredPhraseList(value: unknown, min: number, max: number, limit: number): string[] {
  const raw = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/[、；;，,]|(?<=[。.])/)
      : [];
  return [...new Set(raw
    .map((entry) => validAuthoredText(entry, min, max))
    .filter(Boolean))].slice(0, limit);
}

type AuthoredTextRejection = "missing" | "length" | "dose_or_citation" | "record_status" | "prohibited_instruction";

function authoredTextRejection(text: string, min: number, max: number): AuthoredTextRejection | undefined {
  if (!text) return "missing";
  if (text.length < min || text.length > max) return "length";
  // 剂量写法复用 M04 那条已导出的判据，不写第二份。
  if (PRECAUTION_DOSE_LIKE.test(text) || CITATION_LIKE.test(text)) return "dose_or_citation";
  // 随访写进病历、交给患者（2026-09-28 甲方）：病历记录状态句与诊断阶段同一判据拦截；
  // 医生/系统内部流程用语（候选方案、审方、复评……）归在下面的受治理禁述表里。
  if (isRecordCompletenessStatement(text)) return "record_status";
  // 处方级动作与疗效承诺走**受治理禁述表**，不在代码里手写：
  // 这一层漏收一个词等于放行「可自行减量」，失败方向不安全，必须可审核可回归。
  if (patientInstructionProhibitionsIn(text).length > 0) return "prohibited_instruction";
  return undefined;
}

function normalizedAuthoredText(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

function validAuthoredText(value: unknown, min = 10, max = 200): string {
  const text = normalizedAuthoredText(value);
  return authoredTextRejection(text, min, max) ? "" : text;
}

/**
 * 回落模板时留一条原因码（2026-10-12）：线上 M05 时有整段回落模板，却分不清是没配置、超时、
 * 解析失败还是哪一段被禁述表拒收。只记原因码与字段名，不记模型原文，不带病历内容。
 */
type AuthoringFallbackReason =
  | "disabled" | "aborted" | "model_not_configured" | "no_syndrome"
  | "empty_response" | "invalid_json" | "section_rejected" | "timeout" | "upstream_error";

function authoringFallback(
  reason: AuthoringFallbackReason,
  detail: Record<string, unknown> = {},
): null {
  console.info("[tcm-cdss:telemetry] m05_followup_authoring_fallback", { reason, ...detail });
  return null;
}

/**
 * M05 作文的进程内缓存 + 并发合流（P1）。
 *
 * 同一份处方在 assess / post-prescription-risk / his-scheme 三个出口各触发一次作文，
 * 而三者的模型输入逐字相同——此前每个出口各付一次钱、各等一次时延。
 *
 * 键是**实际下发的用户消息内容**的哈希，不是 input 字段：`clinicalContextForAuthoring`
 * 还会读 state，只按 input 建键会把不同病例误判为同一次调用。
 * 只缓存成功结果；null（禁语命中/校验不过/超时）不缓存，避免把一次瞬时失败钉死成整窗失败。
 */
const AUTHORED_FOLLOWUP_CACHE_TTL_MS = 10 * 60_000;
const AUTHORED_FOLLOWUP_CACHE_MAX_ENTRIES = 32;
const authoredFollowupCache = new Map<string, { value: AuthoredFollowupContent; expiresAt: number }>();
const authoredFollowupInFlight = new Map<string, FollowupSharedWork<AuthoredFollowupContent>>();

function authoredFollowupCacheKey(model: string, userContent: string): string {
  return `${model}:${createHash("sha256").update(userContent).digest("hex").slice(0, 32)}`;
}

function readAuthoredFollowupCache(key: string): AuthoredFollowupContent | undefined {
  const hit = authoredFollowupCache.get(key);
  if (!hit) return undefined;
  if (hit.expiresAt <= Date.now()) {
    authoredFollowupCache.delete(key);
    return undefined;
  }
  authoredFollowupCache.delete(key);
  authoredFollowupCache.set(key, hit);
  return hit.value;
}

function writeAuthoredFollowupCache(key: string, value: AuthoredFollowupContent): void {
  authoredFollowupCache.set(key, { value, expiresAt: Date.now() + AUTHORED_FOLLOWUP_CACHE_TTL_MS });
  while (authoredFollowupCache.size > AUTHORED_FOLLOWUP_CACHE_MAX_ENTRIES) {
    const oldest = authoredFollowupCache.keys().next();
    if (oldest.done) break;
    authoredFollowupCache.delete(oldest.value);
  }
}

/** 测试与运维用：清空进程内 M05 作文缓存。 */
export function resetAuthoredFollowupCache(): void {
  authoredFollowupCache.clear();
  for (const work of authoredFollowupInFlight.values()) work.controller.abort();
  authoredFollowupInFlight.clear();
}

/**
 * 作文结果按本例人群收口（2026-10-19 晚，Claude 评审 M-TCM-RobustSDT-single_0516：61 岁女性的复诊警示含「月经量骤增」）。
 * 缓存里存的是未收口的原文，收口只在出口做（缓存命中、并入同一次请求都一样）。
 * 急症表现、观察指标、时间轴的触发/观察项里含月经、孕哺类词的项目，本例不可能出现时去掉（词表与判据同 followupSignsForPopulation）；
 * 去到不足两条的列表回落通用急症表现 / 观察指标拼串，时间轴某行触发或观察项被去空则整行不要，不足两行整条回落模板——
 * 都是本层本来就有的回落，不新增分支。
 */
export function authoredFollowupForPopulation(authored: AuthoredFollowupContent, audience: HerbBoundaryAudience): AuthoredFollowupContent {
  if (audience.reproductive) return authored;
  const urgentSigns = signListForPopulation(authored.urgentSigns, audience);
  const monitoringIndicators = signListForPopulation(authored.monitoringIndicators, audience);
  const timeline = authored.timeline
    .map((item) => ({ ...item, indicators: signListForPopulation(item.indicators, audience), triggers: signListForPopulation(item.triggers, audience) }))
    .filter((item) => item.indicators.length > 0 && item.triggers.length > 0);
  if (urgentSigns.length === authored.urgentSigns.length && monitoringIndicators.length === authored.monitoringIndicators.length &&
    timeline.length === authored.timeline.length &&
    timeline.every((item, index) => item.indicators.length === authored.timeline[index].indicators.length && item.triggers.length === authored.timeline[index].triggers.length)) {
    return authored;
  }
  return {
    ...authored,
    urgentSigns: urgentSigns.length >= 2 ? urgentSigns : [],
    monitoringIndicators: monitoringIndicators.length >= 2 ? monitoringIndicators : [],
    timeline: timeline.length >= 2 && new Set(timeline.map((item) => item.time)).size === timeline.length ? timeline : [],
  };
}

/**
 * 疗效评价标准只写病历里有的表现（第六十轮，r1077 样张 R010：病历只有「腰痛1年余，加重3天」与舌脉，疗效标准写了
 *「小便颜色变清、排尿顺畅，大便不黏滞，胃口和睡眠变好」——把病历没记的二便、饮食、睡眠说成了会好转的症状；提示词第五十九轮已要求，模型仍照写）。
 * 按逗号、顿号切成小句：小句点到二便、食欲、睡眠这几个方面（m05-followup-general-domains.source.json），病历里对这些方面一个字都没记的，这一小句不交付。
 * 只删不改；删完剩不下一条具体的好转标志时原样返回。复诊时评估重点（医生会问什么）不在此列。与人群收口一样只在出口做，缓存里仍是原文。
 */
const GENERAL_DOMAINS = (generalDomainsSource as { domains: Array<{ name: string; clauseTerms: string[]; recordTerms: string[] }> }).domains;
const EFFICACY_CONCLUSION_WORDS = (generalDomainsSource as { conclusionWords: string[] }).conclusionWords;
const EFFICACY_PREDICATE_TERMS = (generalDomainsSource as { predicateTerms: string[] }).predicateTerms;
const EFFICACY_SHARED_PREDICATE_TERMS = (generalDomainsSource as { sharedPredicateTerms?: string[] }).sharedPredicateTerms || [];
const EFFICACY_DENIAL_LEADS = (generalDomainsSource as { denialLeads: string[] }).denialLeads;

const EFFICACY_IMPROVEMENT_TERMS = (generalDomainsSource as { improvementTerms: string[] }).improvementTerms;
const EFFICACY_BELOW_NORMAL_TAILS = (generalDomainsSource as { belowNormalTails: string[] }).belowNormalTails;

/**
 * 病历对这一方面怎么写：没写、只写着正常（「纳可」「二便调」「精神、饮食、睡眠可」）、写着异常。
 * 正常与否同加减触发条件一个判据；「无食欲」「未解大便」这类以否定词起头的项说的是异常。
 */
function efficacyDomainInRecord(domain: { recordTerms: string[] }, record: string): "absent" | "normal" | "abnormal" {
  const names = (value: string) => domain.recordTerms.some((term) => value.includes(term));
  const normal = (item: string) => !EFFICACY_DENIAL_LEADS.some((lead) => item.startsWith(lead)) && !EFFICACY_BELOW_NORMAL_TAILS.some((tail) => item.endsWith(tail)) &&
    modificationTriggerNotFinding(item) === "normal_or_meta";
  const clauses = record.split(/[，,；;。\n]/u).map((clause) => clause.trim()).filter(names);
  if (clauses.length === 0) return "absent";
  return clauses.every((clause) => {
    // 栏目名（「现病史：纳可」）不参与判断；「大便：正常」这类栏目名本身就是这一方面的，整项一起判。
    const unlabelled = clause.replace(/^[^：:]{1,8}[：:]\s*/u, "");
    const body = names(unlabelled) ? unlabelled : clause;
    // 「精神、饮食、睡眠可」共用句末的「可」，整句看；「纳可、大便干」分项看。
    return normal(body) || body.split("、").map((item) => item.trim()).filter(names).every(normal);
  }) ? "normal" : "abnormal";
}

function sharedEfficacyPredicate(value: string): string {
  let earliest = -1;
  for (const term of EFFICACY_PREDICATE_TERMS) {
    const idx = value.indexOf(term);
    if (idx >= 0 && (earliest < 0 || idx < earliest)) earliest = idx;
  }
  return earliest >= 0 ? value.slice(earliest) : "";
}
export function efficacyCriteriaForRecord(efficacy: string, recordText: string): string {
  const text = String(efficacy || "");
  const record = String(recordText || "");
  if (!text || !record.trim()) return text;
  const clauses = splitDelimitedClauses(text, /([，,；;。])/g);
  const hadTerminalPeriod = /[。！？]\s*$/u.test(text);
  let changed = false;
  // 写着异常的照留；只写着正常的，说它会好转的不留；没写的不留。谓词先看这一项自己的，没有再看小句末项（几项共用一个「好转」）。
  const supported = (domain: (typeof GENERAL_DOMAINS)[number], part: string, whole: string) => {
    const state = efficacyDomainInRecord(domain, record);
    const predicate = sharedEfficacyPredicate(part) || sharedEfficacyPredicate(whole.split("、").at(-1) || "") || part;
    return state === "abnormal" || (state === "normal" && !EFFICACY_IMPROVEMENT_TERMS.some((term) => predicate.includes(term)));
  };
  const kept = clauses.flatMap((clause) => {
    const named = GENERAL_DOMAINS.filter((domain) => domain.clauseTerms.some((term) => clause.body.includes(term)));
    if (named.length === 0 || named.some((domain) => supported(domain, clause.body, clause.body))) {
      return [clause];
    }
    if (!clause.body.includes("、")) {
      changed = true;
      return [];
    }
    const parts = clause.body.split("、").map((part) => part.trim()).filter(Boolean);
    const surviving: string[] = [];
    let droppedLastItem = "";
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i];
      const partDomains = GENERAL_DOMAINS.filter((domain) => domain.clauseTerms.some((term) => part.includes(term)));
      if (partDomains.length === 0 || partDomains.some((domain) => supported(domain, part, clause.body))) {
        surviving.push(part);
      } else if (i === parts.length - 1) {
        droppedLastItem = part;
      }
    }
    if (surviving.length === parts.length) return [clause];
    changed = true;
    if (surviving.length === 0) return [];
    let nextBody = surviving.join("、");
    if (droppedLastItem && !sharedEfficacyPredicate(nextBody)) {
      // 末项带走了全句唯一的谓词：只有泛指好转的谓词（改善、减轻…）才接回留下的各项；
      // 「通畅、正常、变清」只配被删的那一项，接回去就成了「精神体力通畅」——这时留下的各项没有谓词，整个小句不交付。
      const sharedPredicate = sharedEfficacyPredicate(droppedLastItem);
      if (!sharedPredicate || !EFFICACY_SHARED_PREDICATE_TERMS.some((term) => sharedPredicate.startsWith(term))) return [];
      nextBody = `${nextBody}${sharedPredicate}`;
    }
    return [{ body: nextBody, delimiter: clause.delimiter }];
  });
  if (!changed) return text;
  const joined = closeDanglingTerminalPunctuation(joinDelimitedClauses(kept, hadTerminalPeriod).replace(/^[，,、；;\s]+/u, ""));
  // 收尾的结论小句（「说明治疗有效」）不算具体的好转标志。
  const last = Math.max(joined.lastIndexOf("，"), joined.lastIndexOf(","), joined.lastIndexOf("；"));
  const tail = joined.slice(last + 1).replace(/^就/u, "");
  const concrete = EFFICACY_CONCLUSION_WORDS.some((word) => tail.startsWith(word)) ? joined.slice(0, Math.max(0, last)) : joined;
  return (concrete.match(/[\u4e00-\u9fff]/gu) || []).length >= 6 ? joined : text;
}

/**
 * 复诊重点里「本次复诊就复查慢指标」的写法（团队 2026-12-01 审核 D047：检查后3天、服药7天，「安排复查空腹血糖和糖化血红蛋白，与3天前的8.9mmol/L和7.9%比较」）。
 * 指标与最短复查间隔见 m05-followup-slow-markers.source.json。病历里那项检查写了「N天/周/月前」、加上到复诊的天数仍不足间隔时：
 * 把这项从「复查…」的小句里去掉（小句里没别的项目了就整句去掉），同一句里跟着的「与…比较」小句一并去掉。只删不改，病历没写检查时间的不动。幂等。
 */
const SLOW_MARKERS = slowMarkersSource as { markers: Array<{ name: string; terms: string[]; minRecheckDays: number }>; recheckVerbs: string[]; comparisonClause: string; listConnectors: string[]; termSuffixes: string[] };
/** 病历这一句里那项检查是多少天前做的（「3天前本院：…」「1月前性激素检查」）；病程写法由 courseSpans 读，后面紧跟「前」才算。 */
function daysBeforeInSentence(sentence: string): number | undefined {
  const text = sentence.normalize("NFKC");
  const span = courseSpans(text).find((item) => text.slice(item.index + item.length).startsWith("前"));
  return span ? span.lower : undefined;
}
export function reviewFocusWithoutEarlySlowRecheck(reviewFocus: string, recordText: string, firstReviewDays = 7): string {
  const text = String(reviewFocus || "");
  const record = String(recordText || "");
  if (!text || !record.trim()) return text;
  const recordSentences = record.split(/[。；;\n]/u);
  const tooEarly = SLOW_MARKERS.markers.filter((marker) => {
    const sentence = recordSentences.find((item) => marker.terms.some((term) => item.includes(term)));
    const since = sentence === undefined ? undefined : daysBeforeInSentence(sentence);
    return since !== undefined && since + firstReviewDays < marker.minRecheckDays;
  });
  if (tooEarly.length === 0) return text;
  const comparison = new RegExp(SLOW_MARKERS.comparisonClause, "u");
  const connectors = SLOW_MARKERS.listConnectors.join("|"), suffixes = SLOW_MARKERS.termSuffixes.join("|");
  const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text.split(/(?<=[。])/u).map((sentence) => {
    const end = /[。]$/u.test(sentence) ? "。" : "";
    // 小句连同它后面的标点一起切（逗号、分号都算）；删掉一个小句时标点跟着走。
    const pieces = (end ? sentence.slice(0, -1) : sentence).split(/(?<=[，,；;])/u).map((piece) => {
      const separator = /[，,；;]$/u.test(piece) ? piece.slice(-1) : "";
      return { body: separator ? piece.slice(0, -1) : piece, separator };
    });
    let changed = false;
    const kept = pieces.flatMap((piece) => {
      const verb = SLOW_MARKERS.recheckVerbs.find((item) => piece.body.includes(item));
      if (!verb) return [piece];
      let next = piece.body;
      for (const marker of tooEarly) for (const term of marker.terms) {
        next = next.replace(new RegExp(`(?:${connectors})?${escape(term)}(?:${suffixes})?(?:${connectors})?`, "gu"), (matched, offset: number, whole: string) => {
          const before = new RegExp(`^(?:${connectors})`, "u").test(matched), after = new RegExp(`(?:${connectors})$`, "u").test(matched);
          const leftItem = offset > 0 && !new RegExp(`${escape(verb)}$`, "u").test(whole.slice(0, offset));
          return before && after && leftItem ? "和" : "";
        });
      }
      if (next === piece.body) return [piece];
      changed = true;
      // 「安排复查」后面没有别的项目了：整个小句不要。
      return new RegExp(`${escape(verb)}(?:等)?$`, "u").test(next.trim()) ? [] : [{ body: next, separator: piece.separator }];
    });
    if (!changed) return sentence;
    const result = kept.filter((piece) => !comparison.test(piece.body.trim()))
      .map((piece) => `${piece.body}${piece.separator}`).join("").replace(/^[，,；;\s]+/u, "").replace(/^并(?=[\u4e00-\u9fff])/u, "").replace(/[，,；;\s]+$/u, "");
    return result ? `${result}${end}` : "";
  }).join("");
}

/** 这次要作文的是谁：首轮草稿预取、定稿前预取、签名后预取，还是真正的随访等出口。只进遥测。 */
export type FollowupLookupOrigin = "draft" | "final" | "signed" | "request";

export async function authorFollowupClinicalContent(
  state: CaseState,
  input: Parameters<typeof authorFollowupClinicalContentUnfiltered>[1],
  signal?: AbortSignal,
  origin: FollowupLookupOrigin = "request",
): Promise<AuthoredFollowupContent | null> {
  const authored = await authorFollowupClinicalContentUnfiltered(state, input, signal, origin);
  if (!authored) return authored;
  const forPopulation = authoredFollowupForPopulation(authored, { reproductive: reproductiveAdviceRelevant(state), pregnancy: pregnancyAdviceRelevant(state), ageYears: authoritativePatientAgeYears(state) ?? null, male: registeredPatientSex(state) === "男" });
  const efficacyCriteria = efficacyCriteriaForRecord(forPopulation.efficacyCriteria, trustedInputText(state));
  const reviewDays = Number(/约(\d+)天后/u.exec(String(input.firstReviewTiming || ""))?.[1]) || 7;
  const reviewFocus = reviewFocusWithoutEarlySlowRecheck(forPopulation.reviewFocus, trustedInputText(state), reviewDays);
  const filtered = efficacyCriteria === forPopulation.efficacyCriteria && reviewFocus === forPopulation.reviewFocus
    ? forPopulation
    : { ...forPopulation, efficacyCriteria, reviewFocus };
  retainFollowupSource(authored, filtered);
  return filtered;
}

async function authorFollowupClinicalContentUnfiltered(
  state: CaseState,
  input: {
    syndrome?: string;
    pathogenesis?: string;
    therapy?: string;
    herbs?: readonly string[];
    /** 处方煎服法确定的首次复诊时间。时间轴第一条必须与它逐字相同，否则表与正文会各说各的。 */
    firstReviewTiming?: string;
  },
  signal: AbortSignal | undefined,
  origin: FollowupLookupOrigin,
): Promise<AuthoredFollowupContent | null> {
  if (process.env.M05_FOLLOWUP_AUTHORING === "false") return authoringFallback("disabled");
  if (signal?.aborted) return null;
  const config = getControlledTerminologyModelConfig();
  if (!config.configured) return authoringFallback("model_not_configured", { model: config.model });
  const syndrome = String(input.syndrome || "").trim();
  // 证候是本层唯一的立足点：没有签名过的证候就写不出「针对这一例」的调护，
  // 那就没有比模板更好的输出，直接回落。
  if (!syndrome) return authoringFallback("no_syndrome");

  // 先把实际下发的用户消息算出来当键——它就是模型的全部输入，输出是它的纯函数。
  const userContent = clinicalContextForAuthoring(
    state, syndrome,
    String(input.pathogenesis || ""), String(input.therapy || ""),
    (input.herbs || []).slice(0, 30),
    String(input.firstReviewTiming || ""),
  );
  const cacheKey = authoredFollowupCacheKey(config.model, userContent);
  const cached = readAuthoredFollowupCache(cacheKey);
  // 预取有没有用上只看这一条：origin=final 且 outcome=sent 就是草稿预取落空；origin=request 且 outcome=sent 就是医生在等作文现算。
  const lookup = (outcome: "cached" | "joined" | "sent") =>
    console.info("[tcm-cdss:telemetry] m05_followup_lookup", { origin, outcome });
  if (cached) { lookup("cached"); return cached; }
  const joined = authoredFollowupInFlight.get(cacheKey);
  if (joined && !joined.controller.signal.aborted) { lookup("joined"); return consumeFollowupWork(joined, signal); }
  lookup("sent");

  const controller = new AbortController();
  // 共享请求也会因全部出口放弃等待而中止；只有计时器触发的才记作超时。
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, AUTHORING_TIMEOUT_MS);
  const work: FollowupSharedWork<AuthoredFollowupContent> = {
    controller, consumers: 0, promise: Promise.resolve(null),
  };
  // Start after registration so even a synchronous failure is cleaned up against this identity.
  // A failed shared request returns null to every waiter; none starts an implicit retry.
  authoredFollowupInFlight.set(cacheKey, work);
  work.promise = (async () => {
    try {
      const client = createTextModelClient(config);
      const response = await observeModelTask({ task: "m05_followup_authoring", stage: "assess", model: config.model }, () => client.chat.completions.create({
        model: config.model,
        // 温度 0（2026-10-21，「同样的输入两次结果要一样」）：此前 0.2 没有记录理由，是全链路唯一非 0 的首轮温度。
        temperature: 0,
        max_tokens: 1500,
        response_format: { type: "json_object" },
        ...textModelRequestTuning(config.model, { reasoningEffort: "low", thinkingEnabled: false }),
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          {
            role: "user",
            content: userContent,
          },
        ],
      }, { signal: controller.signal }));
      const raw = response.choices?.[0]?.message?.content;
      if (typeof raw !== "string" || !raw.trim()) {
        return authoringFallback("empty_response", { model: config.model, finishReason: response.choices?.[0]?.finish_reason ?? null });
      }
      const sanitized = sanitizeAndParseModelJson(raw, { allowTrimExtraClosers: true });
      if (!sanitized.ok) {
        return authoringFallback("invalid_json", {
          model: config.model,
          finishReason: response.choices?.[0]?.finish_reason ?? null,
          chars: raw.length,
          errorMessage: sanitized.errorMessage,
          syntaxSkeleton: sanitized.skeleton,
        });
      }
      const parsed = sanitized.value as Record<string, unknown>;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return authoringFallback("invalid_json", { model: config.model, chars: raw.length });
      }

      const reviewFocus = validAuthoredText(parsed.reviewFocus, 12, 200);
      const efficacyCriteria = validAuthoredText(parsed.efficacyCriteria, 12, 200);
      const lifestyle = validAuthoredText(parsed.lifestyle, 12, 240);
      // 维度是受治理闭集：越界项直接丢弃，模型无法引入新维度。
      const dimensions = Array.isArray(parsed.dimensions)
        ? [...new Set(parsed.dimensions
          .map((item) => String(item || "").trim())
          .filter((item) => GOVERNED_DIMENSIONS.includes(item as (typeof GOVERNED_DIMENSIONS)[number])))]
        : [];

      // 观察指标逐条过同一套校验（剂量写法 / 引用 / 受治理禁述表），只是长度按短语收窄。
      // 与三段散文不同，它**不是**采纳与否的门槛：挑不出来就回落 coreMetrics 拼串，
      // 那只是回到今天的行为，不影响另外三段的正确性。
      const monitoringIndicators = authoredPhraseList(parsed.monitoringIndicators, 3, 24, 5);
      // 急症表现同样逐条校验；不足 2 条由调用方回落通用急症表现，不影响另外几段。
      const urgentSigns = authoredPhraseList(parsed.urgentSigns, 2, 24, 6);

      // ── 时间轴逐条校验 ──────────────────────────────────────────────────
      // 判据与三段散文同源（剂量写法 / 引用 / 受治理禁述表），另加三条这一栏特有的：
      // 不得原样吐回旧模板套话、不得写具体日期、第一条时间点必须等于处方定的首次复诊时间。
      const timeline: AuthoredTimelineItem[] = (Array.isArray(parsed.timeline) ? parsed.timeline : [])
        .slice(0, 4)
        .map((raw) => {
          const item = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
          // 上限放宽到 40：时间点写法本来就可以带条件（「完成5剂后复诊」「疗程结束后一周」），
          // 24 字这道卡本身就是上一版整条回落的直接原因之一。
          const time = validAuthoredText(item.time, 2, 40);
          const action = validAuthoredText(item.action, 6, 60);
          const indicators = authoredPhraseList(item.indicators, 3, 28, 5);
          const triggers = authoredPhraseList(item.triggers, 4, 40, 4);
          if (!time || !action || indicators.length === 0 || triggers.length === 0) return null;
          // 具体日期一律不要：本层拿不到就诊日，写出来的日期必然是编的。
          if (/\d{1,2}\s*月\s*\d{1,2}\s*[日号]|\d{4}\s*[-/年]/.test(time)) return null;
          // 套话原样吐回等于没写。
          if ([time, action, ...triggers].some((text) => TEMPLATE_BOILERPLATE.includes(text))) return null;
          // 第一条的时间点由**服务端强制覆盖**成处方煎服法定的那个值（见 diagnosis-safety
          // 的 timelineItems 构造），所以这里不再要求模型逐字复述它——
          // 2026-08-12 线上实测：那个值可以长达 25 字（「完成5剂（5日）后复诊；出现不适或
          // 症状加重时提前复诊」），既超过本栏长度上限、模型也几乎必然改写，
          // 结果第一条恒被判废、整条时间轴回落模板。要求模型复述一个服务端反正会覆盖的值，
          // 是给自己设了一道只会误伤的闸。
          return { time, action, indicators, triggers };
        })
        .filter((item): item is AuthoredTimelineItem => item !== null);
      // 时间点重复的时间轴不是时间轴。
      const uniqueTimes = new Set(timeline.map((item) => item.time));
      const usableTimeline = timeline.length >= 2 && uniqueTimes.size === timeline.length ? timeline : [];

      // 三段临床内容缺任何一段都不采纳：半份模型内容 + 半份模板会读起来自相矛盾
      // （模板那半句「按本例非药物建议安排饮食作息」与模型那半段具体调护并列）。
      if (!reviewFocus || !efficacyCriteria || !lifestyle) {
        const rejected = ([
          ["reviewFocus", parsed.reviewFocus, 12, 200],
          ["efficacyCriteria", parsed.efficacyCriteria, 12, 200],
          ["lifestyle", parsed.lifestyle, 12, 240],
        ] as const).flatMap(([field, value, min, max]) => {
          const why = authoredTextRejection(normalizedAuthoredText(value), min, max);
          return why ? [{ field, why }] : [];
        });
        return authoringFallback("section_rejected", { model: config.model, rejected });
      }
      const authored: AuthoredFollowupContent = {
        reviewFocus,
        efficacyCriteria,
        lifestyle,
        // 维度挑不出来就用全六维——那只是少一层裁剪，不影响正确性。
        dimensions: dimensions.length >= 2 ? dimensions : [...GOVERNED_DIMENSIONS],
        monitoringIndicators: monitoringIndicators.length >= 2 ? monitoringIndicators : [],
        urgentSigns: urgentSigns.length >= 2 ? urgentSigns : [],
        // 时间轴与三段散文各自独立：时间轴没写好只回落这一栏，不牵连另外三段。
        timeline: usableTimeline,
      };
      // 只有通过全部校验（含受治理禁语表）的结果才进缓存。
      if (controller.signal.aborted) return authoringFallback(timedOut ? "timeout" : "aborted", { model: config.model, timeoutMs: AUTHORING_TIMEOUT_MS });
      // 三段采纳、个别栏目回落模板时同样留痕：「时间轴还是模板」是最常被问到的一种。
      const partial = [
        usableTimeline.length === 0 ? "timeline" : "",
        authored.monitoringIndicators.length === 0 ? "monitoringIndicators" : "",
        authored.urgentSigns.length === 0 ? "urgentSigns" : "",
        dimensions.length < 2 ? "dimensions" : "",
      ].filter(Boolean);
      if (partial.length > 0) {
        console.info("[tcm-cdss:telemetry] m05_followup_authoring_partial", { model: config.model, templateSections: partial });
      }
      bindAuthoredFollowup(authored, raw);
      writeAuthoredFollowupCache(cacheKey, authored);
      return authored;
    } catch (error) {
      if (controller.signal.aborted) return authoringFallback(timedOut ? "timeout" : "aborted", { model: config.model, timeoutMs: AUTHORING_TIMEOUT_MS });
      const status = typeof (error as { status?: unknown })?.status === "number" ? (error as { status: number }).status : null;
      return authoringFallback("upstream_error", { model: config.model, status, error: error instanceof Error ? error.name : typeof error });
    } finally {
      clearTimeout(timer);
      // An abandoned request may already have been replaced by a fresh consumer. Its finally
      // must not erase the replacement and cause duplicate work for a third outlet.
      if (authoredFollowupInFlight.get(cacheKey) === work) authoredFollowupInFlight.delete(cacheKey);
    }
  })();
  return consumeFollowupWork(work, signal);
}

/**
 * Shared M05 patient-level authoring boundary for assess, post-prescription review and HIS.
 * The helper only prepares clinical context. Deterministic risk verdicts remain owned by
 * buildDeterministicRiskFollowup(Payload) in each outlet after this function returns.
 */
export async function authorFollowupForCase(
  state: CaseState,
  diagnoseReasoning: ClinicalReasoningResultV2 | null | undefined,
  selectedCandidate: { herbs?: ReadonlyArray<{ name?: string | null }> } | null | undefined,
  signal?: AbortSignal,
  origin: FollowupLookupOrigin = "request",
): Promise<AuthoredFollowupContent | null> {
  return authorFollowupClinicalContent(state, {
    syndrome: diagnoseReasoning?.overview?.primarySyndrome,
    pathogenesis: diagnoseReasoning?.pathogenesis?.summary,
    therapy: [diagnoseReasoning?.therapy?.overallPrinciple, diagnoseReasoning?.therapy?.overallMethod]
      .filter(Boolean).join("；"),
    herbs: (selectedCandidate?.herbs || [])
      .map((herb) => herb.name)
      .filter((name): name is string => typeof name === "string" && Boolean(name.trim())),
    firstReviewTiming: patientFacingFirstReview(state, hasStrongPrescriptionRisk(state)),
  }, signal, origin);
}
