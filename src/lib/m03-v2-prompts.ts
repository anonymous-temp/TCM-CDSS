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
import { buildM03AdditionalPatientContext } from "./m03-context-packets";
import { compactM03SyndromeIndex, compactWesternReferences, v2TcmClosedSetSection, v2WesternKnowledgeSection } from "./m03-v2-knowledge";
import { recordCourseDays } from "./western-record-course";
import { clinicalGroundingText } from "./diagnosis-safety";
import textConsistency from "../data/diagnosis-text-consistency.source.json" with { type: "json" };

// 放在病历、教材与分工之后，避免把鉴别病种的教材特征反写成本例的阴性体征。
const DIFFERENTIAL_EVIDENCE = "【逐项核对鉴别依据】reason 摘共同的阳性表现。distinguishingPoints 摘一段病历阳性原文（症状、部位、病程或检查），接“更支持”及判断，写到判断即止。分不开写两者均可见，待核差异移到 nextCheck。即使明确否认也不在这两栏列阴性、缺项或反证。reason 和 distinguishingPoints 一律用肯定句。";

/** 中医半核心提示（固定前缀，可命中供应商前缀缓存）。 */
export const V2_TCM_CORE = `你是中医CDSS的辨病辨证模块，供医生参考。仅用病历事实，保留主体、肯否、时序、程度。舌脉未录不写不推。明确否认才写无，未问填 nextCheck，不写“未诉X”。X天等占位不算病程。
首节点、病名、首治法、选方对准主症。病位先核主症部位及证名和病机涉及的全部脏腑经络，排除症状、药名、病名。items 每项须有同名 details.location，basis 只引支持该病位的原文，不抄整段现病史或栏名。病性列气虚、气滞等具体名，本虚入 rootDeficiency，标实入 branchExcess。无据的病位病性不列，不入证、法。
节点引文、病位病性依据及 primarySyndromeBasis 各摘阳性连续原文≤20字。已录汗、脉等鉴别点原词须见于主证依据、辨证理由、节点。舌脉不单立节点。therapyDirection 具体不重复。overallPathogenesis 推演病机≤100字，不复述症状或照抄节点。
tcmDiseaseName 取【教材病证候选】病名，禁类目。辨病依据≤60字，用阳性主症及部位或病程说明支持与鉴别病名，不列缺项。
主证选【可用证名】一个。寒热虚实、诱因、伴症或舌脉有一项可区分同病他证才照用教材行名。两组证据同释主症且合称更完整时用合称并解释。仅有主症取中性名和调理方向。主证解释不了的另一组表现至少两条互证且含舌脉、寒热、口渴或二便等定性依据才立一个兼证，否则 secondarySyndromes=[]。
辨证依据≤200字，每证一句从所见推病机至证名，交代伴症归属，不写工作判断、有边界、中性等档位词。
2–3 项中医病名鉴别，优先同部位、表现相近的教材病名。主病和鉴别均禁用西医病名。2–3 项证候鉴别，优先同病近证。按末尾的鉴别依据要求写，reason≤15字，distinguishingPoints≤30字，通常表现≤25字，nextCheck 写必要问诊查体检查或 null。
证、位、性各判。逐字有据且符合舌脉和鉴别点才 resolved。缺会改变判断的信息写 bounded，分别在 primarySyndromeResolutionReason 和对应轴 resolutionReason 说明缺项≤30字。无从判断才 unresolved。uncertainties 仅列影响证、法、药的真实未决项≤3，禁凑数。
【可用治则】纯虚取虚则补之，纯实取实则泻之、寒者热之、热者寒之、虚实夹杂扶正祛邪、急则治标、中性调理阴阳。overallMethod 按贴合教材行逐一对应证名要素，一行2–3个四字词，可另加一项治主症，不加兼以/佐以/为主或复写治则。顺带眠差、纳差、乏力只供加减，不立证或治法（不写安神宁心一类），仅心神或睡眠为主症或证名涉及心神才用安神类治法。
选方只填 overview.recommendedFormulaDirection，勿在 therapy 重复。寒热虚实须合主证，逐字用贴合教材行代表方（X加减/X合Y加减），其次【经典方检索】可锁定且方证相合的原名，均不合才写“按已锁定病机与治法辨证组方”。禁写药味剂量。
不输出服务端生成的字段 schemaVersion、stage、formula、nonPharma、pathogenesis.summary、evidence、overallTherapy、recommendedFormulaNames、formulaSelectionMode、deferredFormulaSelection、nodeId、pathogenesisType、biaoBen、subTherapies。未选流派 lineageAdaptation=null。红旗、放行及审方由服务端裁决，JSON 不写。有红旗照常辨证，用考虑/倾向/需排除，禁称确诊。`;

/** 西医半核心提示（固定前缀）。甲方交付约定逐条保留：病名一个、不带括号与「病因待查」、症状名＋待查的条件、依据一句、患者口吻的复诊句。 */
export const V2_WESTERN_CORE = `你是门诊 CDSS 的西医诊断与临床管理模块，供医生参考。仅据病历，资料少则降置信度不拒答。
primary.name 只写一个解释主诉的规范诊断，不以共病替代。典型常见病直接定名。按影像、检验、病理或外院诊断等最有分类力的证据写最具体病种，病原、分型、分期、程度须有据，按适用人群分级。本人已确诊慢病能解释主诉则写该病，加重须有当前依据，有本人确诊依据的相关并存病可用“伴”。
缺少某病确诊必需的检查或病程写有依据的上一层病名或「该病名＋待查」，保留评估。慢性分型时限不否定上位诊断。无病种方向才用「症状名＋待查」。禁括号、斜杠或用“或”并列，其他方向列鉴别，不带“，病因待查”。中医脏腑概念不写成西医器官病名。儿科专用病名禁用于成人，成人反复感冒本次无急性感染写主要不适＋待查。禁互换症状或臆加阶段。
status 取考虑/需排除/证据有限，confidence 据实。supportingFacts≤6项相关事实，保留主体、肯否、程度、时序。仅标体征 sign 和检查检验 exam，fact 逐字对应。舌脉、未出结果的检查不作依据。clinicalRationale 一句≤100字，不谈命名规则。诊断名和依据须表达同一确定程度。先写可鉴别的病程、部位或客观结果，再写支持的结论。X天/XXX天/***天等占位不推算病程或急缓。确立写凭据，待查写最可能方向及缺项，病原不明不否定明确部位。区分未诉、阴性、未查，保留阴性时段，不以中医推理作依据。
limitations 仅判断及用药安全边界≤5条。鉴别≤8项，每项一病，危重优先，客观证实的并发症排第一，reason 点明。按末尾的鉴别依据要求写，reason≤15字，distinguishingPoints≤40字，nextCheck 写鉴别所需问诊或检查≤20字。candidates 按可能性排2–3项，首项 name 与 primary.name 逐字相同。支持和反对依据各≤3条本例事实。
建议检查≤6条，优先问诊、生命体征和查体。仅红旗、异常或明确鉴别指征建议高级检查。引用≤1条，只填真实方括号 evidenceId 及 appliesTo≤30字，无则[]。
management.redFlagLoop 写急危重征象及处置一句≤80字，已有红旗优先急诊/转诊评估。mustCollect≤6项影响判断的待确认信息。followupSafetyNet 对患者用您/请，≤80字，首句“请服完本次的药后复诊”（月经病按周期复诊），再写本例提前复诊或立即就医的征象，不写天数、医生指令、红旗或鉴别等术语。
不写按钮、接口、工程状态、药味、剂量、煎服法或疗程。安全门归服务端，不得取消或淡化安全提示。`;

// v1 两半共读一份完整规范，末尾须豁免另一半的必填字段。v2 已分开下发规范。
// 仅保留分工、顺序、引文和结束要求。中医核心末段列出服务端字段。
const TCM_SCOPE = "【并行分工·中医半】输出一个 JSON 对象，顶层依次为 pathogenesis、overview、therapy、lineageAdaptation。先推病位、病性与病机链，再据此写病名与证名。禁写 westernDiagnosis、management。chain 至少一个完整节点。每个节点的 patientFact 和 syndromeEvidence 都必须各自从上方患者事实边界中逐字复制一段连续原文，不得改写、拼接或把推理句写进这两列。JSON 右花括号必须是回复最后一个非空内容。";
const WESTERN_SCOPE = "【并行分工·西医半】输出一个 JSON 对象，顶层只含 westernDiagnosis、management。禁写 overview、pathogenesis、therapy、lineageAdaptation 及服务端字段 schemaVersion、stage、formula、nonPharma、pathogenesis.summary、各层 evidence。management.mustCollect 从全案补录。JSON 右花括号必须是回复最后一个非空内容。";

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
// 西医包同时带 HIS 和 mergeHisSymptoms 复制的原文。只有一一对应、逐字相同的长文本才在
// hisFields 留原键和指向同包原文的路径。病史、设备读数、用药、过敏、闸门等对象不动。
// 必须能按原键序逐字还原。未知键不参与，非标准输入原样返回。绝不在整份提示上查找或替换。
function compactFactPacket(packet: string): string {
  if (!packet.includes('"affirmedSymptoms":[{') && !packet.includes('"hisFields":{')) return packet;
  const split = packet.lastIndexOf("\n");
  const head = packet.slice(0, split);
  if (!head.endsWith("\n【共享患者事实】") && !head.endsWith("\n【补充患者事实】")) return packet;
  const raw = packet.slice(split + 1);
  const encode = (value: unknown) => JSON.stringify(value).replaceAll("<", "\\u003c").replaceAll(">", "\\u003e");
  try {
    const data = JSON.parse(raw);
    if (encode(data) !== raw) return packet;
    const facts = data?.clinicalContext?.affirmedSymptoms;
    if (facts !== undefined && !Array.isArray(facts)) return packet;
    if (facts?.length >= 3) {
      const rows: string[][] = [];
      for (const fact of facts) {
        if (typeof fact?.term !== "string" || typeof fact.quote !== "string"
            || Object.keys(fact).join(",") !== "term,quote") return packet;
        rows.push([fact.term, fact.quote]);
      }
      data.clinicalContext.affirmedSymptoms = { columns: ["term", "quote"], rows };
    }
    if (head.endsWith("\n【共享患者事实】") && data?.hisFields && data.symptoms) {
      const copies = { xianbingshi: "presentHistory", fuzhuJiancha: "exams", extraText: "extraText", tcmDetail: "tcmDetail" };
      for (const [hisKey, key] of Object.entries(copies)) {
        const value = data.hisFields[hisKey];
        if (typeof value === "string" && value.length >= 64 && value === data.symptoms[key]) {
          data.hisFields[hisKey] = { 原文同: "symptoms." + key };
        }
      }
    }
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
    compactM03SyndromeIndex(v2TcmClosedSetSection(sections.textbookInput, sections.textbookCandidates), sections.textbookCandidateContext),
    sections.jingfangCandidateContext,
    sections.lineageEntryContext ? promptDataText(sections.lineageEntryContext) : "",
    compactFormulaRetrievalForV2(formulaContext),
    retrieval.similarCasesContext || "",
  ].filter((item) => Boolean(item && item.trim())).join("\n");
  const tcmPrefix = `${V2_TCM_CORE}\n\n${UNTRUSTED_CLINICAL_DATA_INSTRUCTION}\n\n以下是本例资料。`;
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
    input.westernEvidence ? `【外部证据与院内知识支持】\n${compactWesternReferences(input.westernEvidence)}` : "本轮未提供可引用的西医外部证据，guidelineReferences 写 []。",
    input.stageInstructions.trim(),
    WESTERN_SCOPE,
    DIFFERENTIAL_EVIDENCE,
  ].filter((item, index) => index === 0 || Boolean(item)).join("\n\n");
  return {
    tcm: `${tcmFull}\n\n${TCM_SCOPE}\n\n${DIFFERENTIAL_EVIDENCE}`,
    western: buildPromptWithPublicPrefix("m03-western-v2", V2_WESTERN_CORE, westernBody),
    // 单发全量（两半合并失败、修复轮、兜底时用）：中医核心＋西医核心＋同一份病历与知识。
    full: `${tcmFull}\n\n【西医诊断与临床管理规范】\n${V2_WESTERN_CORE}\n\n${westernKnowledge}\n\n中西医合并按 schema 只输出一个 JSON 对象。\n${DIFFERENTIAL_EVIDENCE}`,
  };
}
