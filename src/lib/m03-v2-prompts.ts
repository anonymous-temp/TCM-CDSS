/**
 * v2 辨证阶段的核心瘦提示（2026-12-13 重做阶段四，方案 3.2：辨证 2.8 万 token → 8 千以内）。
 *
 * v1 的中医半是一份约 4.3 万字的整卷规范（结构化合同 2 万字、院内合理用药资料 8 千字、七阶段约束、覆盖度段……），
 * 字段格式另有 schema，按病例加的禁令与示例层层叠加。v2 改为：
 *   · 核心提示：只写通用写法原则与甲方交付约定（每条一句，按「事实—辨病—辨证—治则治法选方」排）；字段格式交给 schema；
 *   · 病历：与 v1 同一份病例资料与读法提示（stageInstructions 由路由照传）；
 *   · 知识包：按病例挑（m03-v2-knowledge.ts），教材病证候选与 v1 同源，合并重复列名（buildM03KnowledgeSections）。
 * 不改安全：红旗、活动性出血、有限信息等阶段提示与 v1 同源、照传；安全裁决仍只在服务端。
 * 只在 v2 且 slimPrompt 开关开着时由路由调用；v1 不经过本模块。
 */
import type { CaseState } from "./diagnosis-types";
import { buildM03KnowledgeSections, promptDataText, tcmLineageInstruction, UNTRUSTED_CLINICAL_DATA_INSTRUCTION, type M03FormulaRetrievalOptions } from "./diagnosis-prompts";
import { buildTcmFormulaIndicationContext } from "./tcm-formula-indications";
import { buildPromptWithPublicPrefix } from "./model-prompt-cache";
import { buildM03AdditionalPatientContext, WESTERN_DIAGNOSIS_BASIS_GUIDANCE } from "./m03-context-packets";
import { v2TcmClosedSetSection, v2WesternKnowledgeSection } from "./m03-v2-knowledge";
import { recordCourseDays } from "./western-record-course";
import { clinicalGroundingText } from "./diagnosis-safety";
import textConsistency from "../data/diagnosis-text-consistency.source.json" with { type: "json" };

// 放在病历、教材与分工之后，避免把鉴别病种的教材特征反写成本例的阴性体征。
const DIFFERENTIAL_EVIDENCE = "【逐项核对鉴别依据】reason 摘录共同的阳性表现。distinguishingPoints 只取一段病历阳性原文（症状、部位、病程或检查），紧接“更支持”及判断，写到判断即止。现有事实分不开两者时，写该表现两者均可见，待核差异移到 nextCheck。即使有明确否认，也不在这两栏列阴性、缺项或反证。reason 和 distinguishingPoints 一律用肯定句。";

/** 中医半核心提示（固定前缀，可命中供应商前缀缓存）。 */
export const V2_TCM_CORE = `你是中医CDSS的辨病辨证模块，结论供医生参考。按下列规则，用本例病历和后附知识包写一份结构化辨证结论；只输出一个 JSON 对象，字段与取值以系统消息的 JSON Schema 为准。

一、事实
1. 只用病历记录的事实，不编造症状、舌脉、体征、病史、检查；病历没写舌象或脉象，就不写舌脉、也不凭舌脉下结论。
2. primarySyndromeBasis 是纯字符串数组 ["原文","原文"]。各项、病位病性依据和节点 patientFact、syndromeEvidence 均摘病历连续原文（≤20字），正常所见与否认项不作依据。关键鉴别点（如汗出与否、脉象）如有记录，在主证依据、辨证理由和节点引文三处保留原词。
3. 明确否认的才写“无X”。未问到的鉴别点放在 nextCheck，不用“无X”或“未诉X”作为依据。“X天”“XXX天”一类占位不算病程。保留原文的极性、程度与时序。
4. 主诉主症是全案锚点：病名解释本次主诉；首个病机节点、治法第一项、选方都针对主症。顺带的睡眠差、纳差、乏力不立证、不进治法（不写安神宁心一类），留给开方加减；心神或睡眠本身是主症、或证名涉及心神时才写安神类治法。

二、辨病
5. tcmDiseaseName 用【教材病证候选】里的教材病名（不写西医病名，不写“某某类病”），且须解释本次主诉。tcmDiseaseRationale（≤60字）只用本例阳性证据，写“以何表现为主，结合何种部位或病程，更支持何病，与何病鉴别”。不要列举本例缺少哪些表现。
6. tcmDiseaseDifferentials 写 2–3 项中医病名鉴别（优先教材鉴别病名，同一部位、主要表现相近）。reason ≤15字，distinguishingPoints ≤30字，按末尾的鉴别依据要求写。typicalManifestation 写该病的通常表现（≤25字，不断言本例）。nextCheck 写必要的问诊查体检查，没有写 null。

三、辨证（先写 pathogenesis，再写 overview）
7. 每个病位、病性各摘一段病历原文作依据；病性写气虚、血虚、气滞、痰湿这类名，本虚进 rootDeficiency，标实进 branchExcess。证名、病机里写到的脏腑经络都列进病位；没依据的病位病性不列，也不进证名、兼证和治法。
8. primarySyndrome 只写一个证名，从【可用证名】选：教材候选有贴合本例的一行（该行能与同病其他证型分开的表现——寒热、虚实、诱因、伴随症状或舌脉——至少一项见于本例）先核该行证名。若病位、病性里另有一组成组证据、两组共同解释本次主症且规范合称更完整，用合称并在辨证依据写清两组。否则逐字用贴合的行名。本例只记录了主症、没有这样的表现时用中性证名，治法只写调理方向。另有一组主证解释不了、自身成组（至少两条相互印证，含舌脉或寒热口渴二便一类定性表现）的表现时写 1 个兼证，否则 secondarySyndromes 为空数组。
9. tcmDiagnosticRationale（≤200字）每个证一句：从本例症状、舌脉讲到病机再落到证名，主要伴随表现都交代归属；不写“工作判断/有边界/中性”等档位词。
10. tcmDifferentials 写 2–3 项证候鉴别（同病相近证型优先），写法同第 6 条。
11. overallPathogenesis（≤100字）写病机推演，不复述症状。chain 至少 1 个节点，首节点承接主症，各节点 therapyDirection 具体且不重复；舌脉是证据，不单立舌脉节点。
12. 证候、病位、病性三轴各自定档：依据都能逐字摘出、与舌脉和鉴别点相符写 resolved；缺会改变结论的关键信息写 bounded，并在该轴写明缺什么（证候写 primarySyndromeResolutionReason，病位病性写各自 resolutionReason，≤30字）；连有意义的判断都没有才写 unresolved。uncertainties 0–3 项，只写能改变证名、治法或用药的问题。

四、治则、治法、选方
13. overallPrinciple 只写【可用治则】里一条术语，不带括号、不写治法：纯虚“虚则补之”，纯实“实则泻之”，寒证“寒者热之”，热证“热者寒之”，虚实夹杂“扶正祛邪”，病势急迫“急则治标”，中性证名“调理阴阳”。
14. overallMethod 一行 2–3 个四字治法，与证名要素逐一对应（教材贴合行有治法时以该行为准），可另加一项针对主症的治法；不写“兼以/佐以/为主”，不与治则同句复写。
15. recommendedFormulaDirection：教材贴合行的代表方逐字抄（主方“X加减”，合方“X合Y加减”）；否则从【经典方检索】里“可锁定”的方选方证相合者逐字抄；都不相合才写“按已锁定病机与治法辨证组方”。只写方名或方向，不写药味剂量；方的寒热虚实与主证一致。

五、其他
16. 不输出服务端生成的字段：schemaVersion、stage、formula、nonPharma、pathogenesis.summary、各处 evidence、overview.overallTherapy/recommendedFormulaNames/formulaSelectionMode/deferredFormulaSelection、节点 nodeId/pathogenesisType/biaoBen、therapy.subTherapies。未选流派时 lineageAdaptation 输出 null。
17. 安全裁决（红旗、放行、审方）由服务端决定，JSON 不写；有红旗照常辨证。不用“确诊”，用“考虑、倾向、需排除”。`;

/** 西医半核心提示（固定前缀）。甲方交付约定逐条保留：病名一个、不带括号与「病因待查」、症状名＋待查的条件、依据一句、患者口吻的复诊句。 */
export const V2_WESTERN_CORE = `你是门诊 CDSS 的西医诊断与临床管理模块，结论仅供医生参考。依据已记录患者事实给出工作判断；信息有限只降低置信度，不拒绝分析，不虚构症状、检查或病史。只输出符合 JSON Schema 的 westernDiagnosis 与 management；evidence、编码、签名由服务端生成，不填写。

westernDiagnosis.primary.name 是一个纯现代医学诊断，解释本次主诉（主诉是头痛就不能只写一个胃肠病名），不以共病取代就诊目标：
- 写最可能的具体病种的规范名称；门诊常见病表现典型时直接下病名。病历的影像、检验、病理、外院诊断能确立的病写该病，按最能分类的那项客观依据写到它能确立的最具体一层，不越过它（没有检查支撑的病原、分型、程度不写）；严重程度按适用人群的分级标准，有据才写。
- 病历记录的已确诊慢病能直接解释本次主诉时写该病（是否本次加重须另有当前证据）；与主病相关、有本人确诊依据的并存诊断可用“伴”连接。
- 缺少某病确诊必需的检查或病程（见【西医诊断标准要点】）时，写有依据的上一层病名或「该病名＋待查」，并保留相应评估；慢性分型的时长要求不用于否定上位病名。连病种都指不出时才写「症状名＋待查」。
- 名称不带任何括号说明，不带“，病因待查”，不用“/”“或”并列几个方向（择一的方向放 differentials）；有客观依据的并发症列为 differentials 第一项并在 reason 点明。
- 中医脏腑概念（肾虚、脾虚、肝郁）不写成西医器官病名；儿科专用病名（如反复呼吸道感染）不用于成人：成人反复感冒而本次无急性感染时写本次主要不适＋待查。不添加没有依据的急性期、恢复期等阶段，不互换症状概念。
status 只用“考虑/需排除/证据有限”，confidence 按事实强度填高/中/低。
supportingFacts ≤6 条，逐条写直接相关的已记录事实（保留原文极性、程度、时序与主体）；舌脉和中医推理不作现代医学依据。supportingFactKinds 只给体征（sign）与检验检查（exam）条目贴标签，fact 与 supportingFacts 某条逐字相同。
clinicalRationale（1句，≤100字）直接写本次主诉和诊断依据，不讨论命名规则，不用舌脉或未提供结果的检查作证：关键已记录事实（病程、主要表现、有意义的阴性所见或检查）→为什么是这个诊断；已确立时点明哪项客观依据确立；待查时说明缺哪一项。${WESTERN_DIAGNOSIS_BASIS_GUIDANCE}
limitations ≤5 条短句，只列影响判断或用药安全的信息边界。
differentials ≤8 项，先列必须排除的严重方向。每项 name 只写一个诊断名。reason ≤15字，distinguishingPoints ≤40字，按末尾的鉴别依据要求写。nextCheck 写待核差异所需的问诊或检查（≤20字）。
candidates 写 2–3 条，按可能性排序，首条 name 与 primary.name 逐字相同；likelihood 填高/中/低，keyEvidence 与 againstEvidence 各≤3条、只引本例事实。
suggestedChecks ≤6 条，先列问诊、生命体征和查体；有红旗、异常或明确鉴别指征才推荐高级检查。
guidelineReferences 至多 1 条，只写 evidenceId（下方证据里真实出现的方括号 ID）与 appliesTo（≤30字）；没有写 []。
management：redFlagLoop 一句（≤80字）写本例急危重征象与处置（已有红旗时急诊/转诊评估优先）；mustCollect ≤6 条，只写仍待确认、真正影响判断的信息；followupSafetyNet 是写给患者看的复诊提示（≤80字，用“您/请”）：第一句写“请服完本次的药后复诊”（月经病写按月经周期复诊），再写出现哪些与本例相关的表现要提前复诊或立即就医；不写具体天数，不写给医生的话，不用“红旗”“鉴别”等术语。
不写系统按钮、接口或工程状态，不生成药味、剂量、煎服法或疗程。安全门由服务器决定，不得取消或淡化安全提示。`;

// v1 两半共读一份完整规范，末尾须豁免另一半的必填字段。v2 已分开下发规范。
// 仅保留分工、顺序、引文和结束要求。中医核心第 16 条已逐项列出服务端字段。
const TCM_SCOPE = "【并行分工·中医半】仅按中医规则与本半 Schema 输出一个 JSON 对象，顶层依次为 pathogenesis、overview、therapy、lineageAdaptation。先推病位、病性与病机链，再据此写病名与证名。禁写 westernDiagnosis、management。chain 至少一个完整节点。每个节点的 patientFact 和 syndromeEvidence 都必须各自从上方患者事实边界中逐字复制一段连续原文，不得改写、拼接或把推理句写进这两列。JSON 右花括号必须是回复最后一个非空内容。";
const WESTERN_SCOPE = "【并行分工·西医半】仅按西医诊断、鉴别与管理规则和本半 Schema 输出一个 JSON 对象，顶层只含 westernDiagnosis、management。禁写 overview、pathogenesis、therapy、lineageAdaptation 及服务端字段 schemaVersion、stage、formula、nonPharma、pathogenesis.summary、各层 evidence。management.mustCollect 从全案补录。JSON 右花括号必须是回复最后一个非空内容。";

/** 经典方检索段的瘦身版：去掉长篇选择规则、内部关联索引与病历复述，治理状态写成「可锁定/仅作参考」。只改知识段的呈现，不改候选与顺序。 */
export function compactFormulaRetrievalForV2(context: string): string {
  if (!context.trim()) return "";
  const lines = context.split("\n")
    .filter((line) => !/^\s*选择规则：/u.test(line) && !/^\s*T1\/T3\/T4关联索引：/u.test(line))
    .map((line) => line
      .replace(/^(\s*M03病例事实命中：[^｜]*)｜事实：.*$/u, "$1")
      .replace(/^(\s*治理状态：)(?:仅作检索参考[^\n]*|尚未建立标准证候关联[^\n]*)$/u, "$1仅作参考，不锁定")
      .replace(/^(\s*治理状态：)方剂身份可在方证整体匹配后锁定[^\n]*$/u, "$1可锁定")
      .replace(/【M03经典方检索（受控目录）】/u, "【经典方检索】（按本例阳性事实召回；方证整体相合才选，“仅作参考”的只用于鉴别）"));
  // 仅把每方连续三行的列名移到表头。方名、出处、人群冲突、流派取向和可锁定性仍逐方紧邻。
  const body = lines.join("\n");
  if (!body.startsWith("【经典方检索】")) return body;
  const labels = ["  基础组成：", "  目录主治：", "  M03病例事实命中："];
  const table = [lines[0], "每方 · 行依次为基础组成｜目录主治｜M03病例事实命中。"];
  let rows = 0;
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i].startsWith("- [")) {
      table.push(lines[i]);
      continue;
    }
    const cells: string[] = [];
    for (const label of labels) {
      const line = lines[i + 1 + cells.length];
      if (!line?.startsWith(label) || line.includes("｜") || line.length === label.length) return body;
      cells.push(line.slice(label.length));
    }
    table.push(lines[i], "  · " + cells.join("｜"));
    i += cells.length;
    rows++;
  }
  const packed = table.join("\n");
  return rows > 1 && packed.length < body.length ? packed : body;
}

// 只识别 m03-context-packets 生成的独立 JSON 包。肯定症状按两列传，重复项与引文逐行保留。
// 必须能按原键序逐字还原。新字段、不同转义、非标准输入均原样返回。绝不在整份提示上查找或替换。
function compactFactPacket(packet: string): string {
  if (!packet.includes('"affirmedSymptoms":[{')) return packet;
  const split = packet.lastIndexOf("\n");
  const head = packet.slice(0, split);
  if (!head.endsWith("\n【共享患者事实】") && !head.endsWith("\n【补充患者事实】")) return packet;
  const raw = packet.slice(split + 1);
  const encode = (value: unknown) => JSON.stringify(value).replaceAll("<", "\\u003c").replaceAll(">", "\\u003e");
  try {
    const data = JSON.parse(raw);
    const facts = data?.clinicalContext?.affirmedSymptoms;
    if (!Array.isArray(facts) || facts.length < 3 || encode(data) !== raw) return packet;
    const rows: string[][] = [];
    for (const fact of facts) {
      if (typeof fact?.term !== "string" || typeof fact.quote !== "string"
          || Object.keys(fact).join(",") !== "term,quote") return packet;
      rows.push([fact.term, fact.quote]);
    }
    data.clinicalContext.affirmedSymptoms = { columns: ["term", "quote"], rows };
    const packed = encode(data);
    return packed.length < raw.length ? head + "\n" + packed : packet;
  } catch {
    return packet;
  }
}

function patientRecordText(caseState: CaseState): string {
  return [
    `性别：${caseState.patient.sex || "不详"}，年龄：${caseState.patient.age ? caseState.patient.age + "岁" : "不详"}${caseState.patient.occupation ? "，职业：" + caseState.patient.occupation : ""}`,
    `主诉：${caseState.chiefComplaint}`,
    Object.keys(caseState.symptoms).length > 0
      ? `症状：${Object.entries(caseState.symptoms).map(([key, value]) => `${key}（${value}）`).join("，")}`
      : null,
    caseState.tongue ? `舌象：${caseState.tongue}` : null,
    caseState.pulse ? `脉象：${caseState.pulse}` : null,
    caseState.faceNote ? `面色/神志：${caseState.faceNote}` : null,
    caseState.vitals && Object.keys(caseState.vitals).length > 0
      ? `生命体征：${Object.entries(caseState.vitals).map(([key, value]) => `${key}:${value}`).join("，")}`
      : null,
    caseState.pastHistory ? `既往史：${caseState.pastHistory}` : null,
    caseState.medicationHistory ? `用药史：${caseState.medicationHistory}` : null,
    caseState.allergyHistory ? `过敏史：${caseState.allergyHistory}` : null,
  ].filter(Boolean).join("\n");
}

function lineageBlock(caseState: CaseState, adaptationGuidance: string): string {
  if (!caseState.tcmLineagePreference || caseState.tcmLineagePreference === "unrestricted") return "";
  const instruction = tcmLineageInstruction(caseState);
  if (/不限定/u.test(instruction)) return "";
  return [
    "【医生选定的诊疗思路】",
    instruction,
    adaptationGuidance,
    "lineageAdaptation.applicable 按本例与该流派是否相符如实填写（applicable/partial/not-applicable）；tcmDiagnosticRationale 末尾加一句从该派眼目看本例：相符写这一视角下的判断，部分相符写哪些已记录表现合该派、据此取了什么、还缺什么，不相符写本例缺该派依据。lineageAdaptation 里点名采用的方必须等于 recommendedFormulaDirection。",
  ].filter(Boolean).join("\n");
}

export type M03V2PromptInput = {
  caseState: CaseState;
  retrieval: M03FormulaRetrievalOptions;
  /** 路由照传的阶段提示（病历读法核对、有限信息、活动性出血、红旗并存、就诊目标待确认），与 v1 同源。 */
  stageInstructions: string;
  /** 辨证依据要逐项交代的已记录表现（rationaleFindingsChecklistNotice），只进中医半。 */
  rationaleChecklist: string;
  /** 西医半的共享患者事实（buildM03SharedPatientContext，与 v1 同一份）。 */
  sharedPatientContext: string;
  /** 西医半可引用的外部证据（路由按 v1 同一规则选段、限长）。 */
  westernEvidence: string;
};

export type M03V2Prompts = { tcm: string; western: string; full: string };

export function buildM03V2Prompts(input: M03V2PromptInput): M03V2Prompts {
  const { caseState, retrieval } = input;
  const sections = buildM03KnowledgeSections(caseState, retrieval, "diagnosis-table");
  const conversation = caseState.conversation.filter((message) => message.role === "user").map((message) => `医生/患者：${message.content}`).join("\n\n");
  const courseRecorded = Boolean(recordCourseDays(clinicalGroundingText(caseState), new RegExp(textConsistency.recordBoundAssertions.nonCoursePrefixPattern, "u"), caseState.symptoms?.["现病史"]));
  const record = [
    "【患者临床资料】",
    promptDataText(patientRecordText(caseState)),
    caseState.unconfirmedFollowupQuestions?.length
      ? `【本次未确认的事项】\n${promptDataText(JSON.stringify(caseState.unconfirmedFollowupQuestions))}\n题干不作病历事实；只有直接取决于这些答案的病位、病性或证候暂定为 bounded，并在待核实中写具体问题。`
      : "",
    `【对话历史与追问补充】\n${promptDataText(conversation) || "（无）"}`,
    courseRecorded ? "" : "【病历读法核对】本例病程未记录，不写病程长短与起病缓急。",
  ].filter(Boolean).join("\n");
  // 上面没渲染到的 HIS 字段、结构化症状、舌象图描述与事实层结论（与 v1 同一函数，逐字去重）。
  const recordWithSupplements = record + compactFactPacket(buildM03AdditionalPatientContext(caseState, record));
  const formulaContext = buildTcmFormulaIndicationContext(caseState, 3, retrieval.formulaRecallHint || "", retrieval.assistedNegations, retrieval.syndromeHypothesisRerank);
  const knowledge = [
    "【知识包】（按本例挑出的教材与规范知识，不是患者事实）",
    sections.textbookCandidateContext,
    v2TcmClosedSetSection(sections.textbookInput, sections.textbookCandidates),
    sections.jingfangCandidateContext,
    sections.lineageEntryContext ? promptDataText(sections.lineageEntryContext) : "",
    compactFormulaRetrievalForV2(formulaContext),
    retrieval.similarCasesContext || "",
  ].filter((item) => Boolean(item && item.trim())).join("\n");
  const tcmPrefix = `${V2_TCM_CORE}\n\n${UNTRUSTED_CLINICAL_DATA_INSTRUCTION}\n\n以上为固定规范。以下是本例患者资料与知识包。`;
  const tcmBody = [
    "",
    recordWithSupplements,
    lineageBlock(caseState, sections.adaptationGuidance),
    knowledge,
    input.stageInstructions.trim(),
    input.rationaleChecklist.trim(),
  ].filter((item, index) => index === 0 || Boolean(item)).join("\n\n");
  const tcmFull = buildPromptWithPublicPrefix("m03-tcm-v2", tcmPrefix, tcmBody);
  const westernKnowledge = v2WesternKnowledgeSection(sections.textbookInput, sections.historyStatedUnique, sections.textbookCandidates);
  const westernBody = [
    "",
    compactFactPacket(input.sharedPatientContext),
    westernKnowledge,
    input.westernEvidence ? `【外部证据与院内知识支持】\n${input.westernEvidence}` : "本轮未提供可引用的西医外部证据，guidelineReferences 写 []。",
    input.stageInstructions.trim(),
    WESTERN_SCOPE,
    DIFFERENTIAL_EVIDENCE,
  ].filter((item, index) => index === 0 || Boolean(item)).join("\n\n");
  return {
    tcm: `${tcmFull}\n\n${TCM_SCOPE}\n\n${DIFFERENTIAL_EVIDENCE}`,
    western: buildPromptWithPublicPrefix("m03-western-v2", V2_WESTERN_CORE, westernBody),
    // 单发全量（两半合并失败、修复轮、兜底时用）：中医核心＋西医核心＋同一份病历与知识。
    full: `${tcmFull}\n\n【西医诊断与临床管理规范】\n${V2_WESTERN_CORE}\n\n${westernKnowledge}\n\n${DIFFERENTIAL_EVIDENCE}`,
  };
}
