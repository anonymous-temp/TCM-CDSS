import { rewriteAllowed } from "./pipeline-policy";
import { textbookNamesTheseAsEmperors } from "./formula-textbook-commentary";
import conditionalDirectionSigns from "../data/tcm-conditional-direction-signs.source.json";
import { conditionalModificationWithoutTextbook, textbookModificationMatch, textbookRowForSyndrome, textbookSubtypeSyndromeDisplay } from "./tcm-textbook-syndromes";
import { textbookBaseIngredients } from "./herb-record-caution";
import { textbookPregnancyRestricted } from "./herb-textbook-identity";
import { liquidHerbDoseMl, liquidHerbDoseRule, liquidHerbDoseWithinRange } from "./herb-liquid-dose";
import { decoctionRuleForHerb, decoctionRuleSatisfied } from "./herb-decoction-rules";
import { chpPregnancyLabel, chpPregnancyHerbTier } from "./conception-herb-policy";
import { assessLactationState, assessPregnancyState, isPositiveOrPossibleClinicalState, PULSE_FORCE_PATTERN_SOURCE, PULSE_QUALITY_PATTERN_SOURCE } from "./clinical-state";
import tcmKnowledgeIdentitySource from "../data/tcm-knowledge.json";
import { clinicianDoseHerbClass, controlledDoseEquivalentTarget, findTcmHerbPairIncompatibilities, getTcmHerbDoseLimit, getTcmHerbFunctionCategories, getTcmHerbFunctionDisplayText, getTcmHerbFunctionText, getTcmHerbGenerationSafetyProfile, getTcmHerbGovernedHighImpactConcepts, getTcmHerbRiskProfile, isKnownTcmHerbName, isClinicianDoseHerb } from "./tcm-knowledge";
import { formulaStructureTarget } from "./herb-target-contract";
import { prescriptionRegimenContractIssue, prescriptionRegimenIssue } from "./prescription-regimen-contract";
import { candidateNameMentionsFormula, executableFormulaCompilationReferences, sameGovernedFormula, isCompositionRestoredGovernedIdentity, isSignedTextbookFormulaIdentity } from "./tcm-formula-provenance";
import { TCM_TREATMENT_PROJECT_CODES, tcmTreatmentProjectIsPointFree } from "./tcm-treatment-projects";
import { isConcreteClinicianDietPlan } from "./tcm-diet-plan-contract";
import { getM03TherapyLock, isExecutableM03TherapyText } from "./m03-therapy-lock";
import { isActionableFollowupSafetyNet } from "./followup-safety-net";
import { governedTcmDiseaseNeighbors, isGovernedTcmDiseaseName, westernDifferentialIdentity } from "./clinical-terminology";
import { canonicalTcmSyndromeTerm, governedTcmLocationsInText, governedTreatmentMethodsInText, governedTreatmentPrinciplesInText, tcmDiagnosticDependencyContexts, treatmentMethodCoveredBy, treatmentPrinciplesInText, westernLabelContainsTcmSyndrome } from "./clinical-governance-tables";
import { chiefComplaintAnchor, chiefComplaintTherapyPrimacy, locationItemsCoverChiefComplaintAnchor, textCarriesChiefComplaintSymptom } from "./tcm-chief-complaint-anchor";
import { resolveGovernedTcmHerbIdentity } from "./tcm-herb-identity";
import { isPediatricGroundingText, labeledAgeYears, pediatricDoseCeilingG, pediatricDoseFractionFor, pediatricDoseRuleFromGroundingText, pediatricHerbRestriction, type PediatricDoseRule } from "./pediatric-dose-rule";
import { boundaryRuleShown } from "./candidate-boundary-text";
import { firstFormulaContraindicationIssue } from "./tcm-formula-contraindications";
import { alignQuoteToSource } from "./source-quote-alignment";
import { allergenHerbMatch, recordedAllergensInText } from "./allergen-profile";
import { activeBleedingInGroundingText, currentAntithromboticTherapyRecorded, clauseLocalMentionPolarityAt, pregnancyPainOrBleedingSignalInGroundingText, recordMentionPolarityAt } from "./diagnosis-safety";
import { antithromboticHerbAvoid } from "./antithrombotic-herb-policy";
import { missedLockableFormulaCandidates, namedFormulaPositiveSufficiencyIssue } from "./tcm-formula-indications";
import { formulaModificationHerbName, normalizeFormulaModificationAction } from "./formula-modification";

type M03ReasoningLike = {
  stage?: unknown;
  overview?: {
    tcmDiseaseName?: unknown;
    primarySyndrome?: unknown;
    secondarySyndromes?: unknown;
    primarySyndromeResolution?: unknown;
    primarySyndromeBasis?: unknown;
    primarySyndromeResolutionReason?: unknown;
    tcmDiseaseRationale?: unknown;
    tcmDiagnosticRationale?: unknown;
    tcmDifferentials?: Array<{ syndrome?: unknown; reason?: unknown; distinguishingPoints?: unknown; nextCheck?: unknown }>;
    // 病名级鉴别（辨病鉴别）。与 tcmDifferentials 的证型鉴别是两层，不可互相顶替。
    tcmDiseaseDifferentials?: unknown;
    evidence?: { confidence?: unknown };
    overallPathogenesis?: unknown;
    recommendedFormulaDirection?: unknown;
    recommendedFormulaNames?: unknown;
    formulaSelectionMode?: unknown;
  };
  westernDiagnosis?: {
    primary?: {
      name?: unknown;
      supportingFacts?: unknown;
      clinicalRationale?: unknown;
      evidence?: { evidenceLevel?: unknown; source?: unknown };
    };
    differentials?: Array<{ name?: unknown; reason?: unknown; distinguishingPoints?: unknown; nextCheck?: unknown }>;
  };
  pathogenesis?: {
    summary?: unknown;
    locationDifferentiation?: {
      items?: unknown;
      details?: Array<{ location?: unknown; basis?: unknown }>;
      resolution?: unknown;
      resolutionReason?: unknown;
      evidence?: { confidence?: unknown };
    };
    natureDifferentiation?: {
      items?: unknown;
      rootDeficiency?: unknown;
      branchExcess?: unknown;
      basis?: unknown;
      resolution?: unknown;
      resolutionReason?: unknown;
      evidence?: { confidence?: unknown };
    };
    symptomClusters?: Array<{ symptoms?: unknown; mechanism?: unknown }>;
    chain?: Array<{ nodeId?: unknown; patientFact?: unknown; syndromeEvidence?: unknown; pathogenesis?: unknown; therapyDirection?: unknown }>;
    uncertainties?: Array<{ item?: unknown; reason?: unknown; affects?: unknown }>;
  };
  therapy?: {
    overallPrinciple?: unknown;
    overallMethod?: unknown;
    subTherapies?: Array<{ therapy?: unknown; targetPathogenesis?: unknown; priority?: unknown }>;
  };
  management?: { followupSafetyNet?: unknown } | null;
  formula?: unknown;
};

/**
 * 主证名是否达到「规范证候名」要求(2026-08-05,甲方证候名规范化确认项)。
 *
 * 判据是**反向**的:只拦一种精确的缺陷形态,其余一律放行。
 *
 * 为什么不能正向要求「必须命中受治理证候词表」——证候名是**组合式**的:
 * 词表 2060 条不可能穷举所有合法组合(「阴虚神扰证」「心脾两虚兼血瘀证」都是临床规范写法,
 * 但词表里没有这个具体串)。正向要求会把大量正确表述判成不规范,是比原缺陷更坏的结果。
 *
 * 甲方指出的缺陷形态是明确的:**病名 + 病机,唯独没有证候**。
 * 线上实测「头痛（气血失和，脑失濡养）」——「头痛」是病名,括注里的「气血失和」「脑失濡养」
 * 都是病机描述,整串没有任何一处是证候。
 *
 * 而「胸痹心脉痹阻证」形式相同(病名+其他)却是**规范的病证结合写法**,因为剥掉病名「胸痹」
 * 后剩下的「心脉痹阻证」确实是证候。两者的分界就在这里。
 *
 * 故判据为:**以受治理病名开头、且剥掉病名后剩余部分解析不出任何证候** ⇒ 驳回;其余放行。
 * 驳回后由修复轮按规范重述——主证是签名结论的核心,服务端不擅自改写。
 *
 * **导出供回归钉住真实判据**：test:syndrome-name-standard 此前在测试里重建了一份同源副本,
 * 那意味着这里改了、测试不会红。重建副本是本仓库反复出现的测试失效形态,不要再引入。
 */
export function governedSyndromeNameAcceptable(value: string): boolean {
  const raw = String(value || "").trim();
  if (!raw) return false;

  /** 文本中能否解析出受治理证候(整串或任一并列段)。 */
  const carriesSyndrome = (text: string): boolean => {
    const item = text.trim();
    if (item.length < 2) return false;
    if (canonicalTcmSyndromeTerm(item)) return true;
    return item
      .replace(/[（(]/g, "，")
      .replace(/[）)]/g, "")
      .split(/[，,、；;]/)
      .map((part) => part.trim())
      .filter((part) => part.length >= 2)
      .some((part) => Boolean(canonicalTcmSyndromeTerm(part)));
  };

  // 并列段里解析得出任何受治理证候 ⇒ 放行，**必须先于病名前缀剥离判**（2026-08-13 线上实测）。
  //
  // 本函数的注释从第一版就承诺「心脾两虚,气血不足 都算」，但 carriesSyndrome 此前只作用于
  // 剥掉病名前缀后的 remainder，从未对原串调用——承诺的行为没有实现。线上被它咬到的形态：
  // 「心阳不振，水气凌心」（两段都是 GB/T 16751.2 标准证候）被驳回，因为 isGovernedTcmDiseaseName
  // 是包含式匹配，前缀「心阳不振，水气」**尾部撞上病名「水气」**即被当成病名前缀，
  // 剩下的「凌心」解析不出证候 ⇒ 整串误判成「病名+病机」缺陷形态 ⇒ 修复轮空转、
  // 方名锁定被搁置、M04 只能出药典区间参考页。
  // 先查并列段不放宽任何东西：病名+病机串（头痛，气血失和）没有任何一段是证候，照旧走下面驳回。
  if (carriesSyndrome(raw)) return true;

  // 逐一试遍所有能构成病名的前缀长度,任一剥法能剩下证候即放行。
  //
  // 不能「取最长病名前缀后只试一次」:isGovernedTcmDiseaseName 是包含式匹配,
  // 「胸痹心脉痹阻」也会被判成病名(它包含「胸痹」),按最长剥法剩下的只有一个「证」字,
  // 于是规范的病证结合写法反被驳回。实测「胸痹心脉痹阻证」在 L=6/5/4/3 都命中病名前缀,
  // 唯有 L=2(剥掉「胸痹」)剩下的「心脉痹阻证」才解析得出证候。
  let hasDiseasePrefix = false;
  for (let length = 2; length <= Math.min(raw.length - 1, 8); length += 1) {
    if (!isGovernedTcmDiseaseName(raw.slice(0, length))) continue;
    hasDiseasePrefix = true;
    const remainder = raw.slice(length).trim();
    if (remainder && carriesSyndrome(remainder)) return true;
  }
  // 不以病名开头 ⇒ 不是本判据针对的形态,放行(含词表未收录的合法组合证候名)。
  if (!hasDiseasePrefix) return true;
  // 以病名开头但任何剥法都剩不下证候 ⇒ 「病名 + 病机」缺陷形态。
  return false;
}

const UNSTABLE_REASONING_MARKER = /(?:待辨|待定|待明)|(?:信息|资料|证据)(?:仍然?|尚)?(?:不足|不充分|欠充分|不全|缺失)|(?:尚|仍|现有)?不足以(?:支持|证实|形成|判断)|(?:尚待|有待|仍待|尚须|仍需|尚未|尚在|仍在)(?:进一步)?(?:验证|商榷|论证|决定|讨论)|(?:暂|尚|仍)?(?:不|未|无)(?:能|可|足以)?(?:形成|明确|明(?!显)|定|定证|定论|确定|判断|提及|充分|清楚|清|详|辨明)|(?:有待|尚待|仍待|待|需|需要)(?:补充|进一步|继续|重新)?(?:确认|明确|补充|核实|核验|证实|验证|商榷|论证|决定|讨论|辨证|判断|生成|评估|复核|完善|厘清|查|定|鉴别|甄别)|不生成|无法(?:形成|判断|定证|明确)|不能(?:形成|判断|定证)|难下定论|尚难|存疑|未知|不详/;
const GENERATED_PLACEHOLDER_MARKER = /^(?:由服务端(?:知识库)?生成|待生成|待补充|待确认)$/;
const CUSTOMER_DISPLAY_PLACEHOLDER = /(?:证据不足|待检索|待核验|检索失败|未配置|内部证据缺口|EVIDENCE_GAP)|^(?:暂未|尚未|仍未|未)(?:生成|形成|明确|获得|提供|记录|提及|完成)|^(?:待|需|需要)(?:生成|确认|补充|核实|核验|复核|完善|询问|评估)(?:相关|具体|本项|信息|资料|内容)?[。.]?$/;
const GENERIC_CORE_LABELS = /(?:当前|本例|该例|总体|整体|主要|核心|初步|考虑|中医|辨证|诊断|结论|证候|证型|病机|治疗|治法|治则|方向|患者|事实|症状|表现|证据|依据|支持|结果|内容|情况|意见|方案|具体|进一步|重新|仍然?|尚|需|需要|因|为|是|暂)/g;
// 病机动词存在**动宾与主谓两种语序**，词表必须两边都收，否则同一个病机换个写法就锚不住。
// 实测（月经先期-血热，观测字段 pathogenesisUnanchored）：P2「热扰心神，热盛伤津」整条落空——
// 表里有主谓序的「神扰」「津伤」，却没有动宾序的「扰心神」「伤津」，于是 chain_incomplete 三连塌、
// M03 归零。补齐的是两个族而不是两个词：扰动族（扰心/扰神/扰动/内扰）与津伤族
//（伤津/伤阴/伤液/耗津/耗液/耗阴/耗气/灼津/灼阴/劫阴/化燥）。
// 本表只判「病机链节点是否落在辨证学措辞上」，不是安全门；扩它不放宽任何剂量或风险边界。
const TCM_PATHOGENESIS_ANCHOR = /(?:气虚|气滞|气逆|气陷|气脱|气闭|气机不畅|血虚|血瘀|瘀血|血热|血寒|血脱|血燥|血不养|心血不足|肝血不足|阴虚|阳虚|心阴虚|肝阴虚|肺阴虚|肾阴虚|心阳虚|脾阳虚|肾阳虚|脾气虚|心气虚|肺气虚|肾气虚|阴盛|阳亢|阴阳两虚|阴不敛阳|阳不入阴|津亏|液亏|津伤|津液不足|精亏|神扰|神失所养|心神不宁|心火|肝郁|肝气郁结|肝火|肝阳|脾虚|肺虚|肾虚|脾湿|痰湿|痰热|痰浊|湿热|寒湿|风寒|风热|风湿|燥热|实热|虚热|虚寒|实寒|郁火|食积|水饮|饮停|水湿|热毒|寒凝|湿困|湿阻|湿滞|困阻|困遏|阻遏|蒙蔽清窍|清窍被蒙|清阳不升|清窍不利|经络不通|络阻|营卫不和|营卫失调|卫外不固|脾不统血|肾不纳气|肺失宣降|心肾不交|少阳枢机不利|脏腑失和|升降失常|气血失和|不荣则痛|不通则痛|化火|上扰|内阻|阻滞|亏虚|失养|失和|失司|(?:胃|肺|胆|肾|脾|大肠|小肠|膀胱|三焦)[火热]|冲任|胞宫|血海|天癸|带脉|督脉|任脉|精室|迫血|动血|血不循经|血溢|伏热|邪热|热邪|火邪|热灼|燔灼|热入营血|热入血分|上攻|上炎|上冲|扰心|扰神|扰动|内扰|伤津|伤阴|伤液|耗津|耗液|耗阴|耗气|灼津|灼阴|劫阴|化燥|风邪|寒邪|暑邪|湿邪|燥邪|疫毒|秽浊|下陷|升举无力|统摄无权|固摄无力|失濡|失煦|失润|失充|失荣)/;
const TCM_THERAPY_ANCHOR = /(?:益气|补气|养血|活血|化瘀|滋阴|育阴|养阴|温阳|扶阳|清热|泻火|疏肝|解郁|理气|行气|降逆|化痰|祛痰|燥湿|利湿|祛湿|健脾|和胃|温中|散寒|通络|止痛|宁心|安神|镇惊|平肝|潜阳|熄风|息风|凉血|解毒|消食|导滞|攻下|通腑|润肠|固涩|敛汗|止血|止咳|平喘|宣肺|肃肺|开窍|醒神|扶正|培本|调和营卫|解表|和解|利水|通淋|升阳|补肾|温肾|健运|温经|散结|软坚|养心|清心|清肝|清肺|清胃|清胆|温补|补益|调经|回阳救逆|透邪外达|升清降浊|调畅气机|交通心肾|固冲|固经|固摄|摄血|止带|止崩|润燥|润肺|濡润|清燥|生津|增液)/;
const TCM_DISEASE_LABEL = /(?:眩晕病?|不寐|胸痹|心悸|头痛|胃脘痛|腹痛|咳嗽|喘证|泄泻|便秘|郁证|汗证|痹证|痿证|水肿|淋证|消渴|癃闭|胁痛|黄疸|中风|痫病|痴呆|颤证|耳鸣|鼻鼽)(?!待)/;
/**
 * 病机谓词：中医描述「功能失常」的那一类动词短语，是一个**封闭的语法类**，不是症状词表。
 * 2026-08-10 补齐临床常用而原表漏收的几个——漏收的代价实测是把规范病机判成症状复述：
 *   营卫不和（原表只有「失和」）、冲任失调、气机升降失常、肝气犯胃、肝阳化风、
 *   心神不宁、水湿内停、气血两燔。
 */
export const NATURE_MECHANISM_PHRASE = /(?:失和|失降|失运|失司|失调|失常|失养|失煦|失聪|失职|失摄|失固|失统|不利|不畅|不通|不降|不纳|不宁|不升|不和|不固|不化|受阻|上逆|上炎|上扰|下注|内停|内生|内蕴|内动|外袭|外束|化风|化火|化燥|耗伤|亏耗|壅滞|痹阻|郁结|犯胃|犯肺|凌心|侮肺|失宣|失肃)/;
const CLINICAL_NEGATION = /(?:绝非|绝无|毫无|全无|断非|尚无|暂无|没有|阴性|排除|已除外|需除外|未排除|待排除|否认|否定|并非|并无|不认为是|不属|不属于|不存在|不能证实|未能证实|未获证实|未查见|未呈现|未见|未发现|未提示|未观察到|未显示|未证实|尚未证实|未检出|未检测到|未表明|未达到|未成立|未采用|未使用|未选择|未予|未考虑|未支持|未获支持|未得到支持|(?:尚|仍|现有)?不足以(?:支持|证实|形成|判断)|(?:依据|证据)(?:不足|薄弱)[^，,。；;]{0,12}(?:支持|证实)|缺乏[^，,。；;]{0,12}(?:依据|证据|支持)|缺少[^，,。；;]{0,12}(?:依据|证据|支持)|难以|难于|不支持|不符合|不考虑|不宜|不应|不建议|不推荐|不适用|不作为|不选择|不选用|不采取|不施用|不赞成|不认同|反对|非首选|拒用|禁用|禁止|禁忌|忌用|勿用|暂缓(?:治疗|处置|用药)|暂停(?:治疗|处置|用药)|避免|慎用|不可|不予|无需|不需|不主张|暂不|不成立|不采用|不使用|不用|停止(?:治疗|处置|用药)|停用|停服|撤除)/;

/**
 * 主诊断名里是否并列了**择一**的多个诊断（A/B、A或B、A？B？、A待鉴别）。
 *
 * 顿号「、」不在其中：它列举的是同时成立的项目——并发症（「房间隔缺损，合并中度肺动脉高压、
 * 三尖瓣中度关闭不全」）或同一症候群里的几个症状（「胸闷伴心悸、下肢浮肿，病因待查」），
 * 不是二选一。原先把顿号也算歧义，2026-09-26 实测 65 例公开病案里 5 例主诊断因此被降级并换成
 * 由主诉拼出的症状名，其中包括与专家诊断一致的「先天性心脏病（房间隔缺损）」。
 */
export function isAmbiguousM03WesternPrimaryLabel(value: unknown): boolean {
  if (typeof value !== "string" || !value.trim()) return false;
  return /[\/／?？]|(?:或|二者之一|待鉴别)/.test(value) ||
    /(?:待查|待排|疑似|可能性?)[：:][^。；\n]{1,80}|[：:(（][^。；\n]{1,80}(?:可能|倾向|待排|疑似)[)）]?$/.test(value);
}

type TcmKnowledgeIdentitySource = {
  herbs?: Array<{ name?: string; aliases?: string[] }>;
  commonHerbs?: Array<{ name?: string }>;
};

function normalizedTcmHerbIdentityToken(value: unknown): string {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(/[\s（）()]/g, "")
    .replace(/(?:饮片|颗粒)$/g, "")
    .trim();
}

const tcmHerbCanonicalNameByToken = new Map<string, string>();
const tcmIdentitySource = tcmKnowledgeIdentitySource as TcmKnowledgeIdentitySource;
for (const item of tcmIdentitySource.herbs || []) {
  const name = String(item.name || "").trim();
  if (!name) continue;
  const baseName = name.replace(/[（(][^（）()]+[）)]/g, "").trim();
  const parentheticalAliases = Array.from(name.matchAll(/[（(]([^（）()]+)[）)]/g), (match) => match[1])
    .flatMap((value) => value.split(/[、，,；;\/]/).map((part) => part.trim()).filter(Boolean));
  for (const variant of [name, baseName, ...parentheticalAliases, ...(item.aliases || [])]) {
    const token = normalizedTcmHerbIdentityToken(variant);
    if (token && !tcmHerbCanonicalNameByToken.has(token)) tcmHerbCanonicalNameByToken.set(token, name);
  }
}
for (const item of tcmIdentitySource.commonHerbs || []) {
  const name = String(item.name || "").trim();
  const token = normalizedTcmHerbIdentityToken(name);
  if (token && !tcmHerbCanonicalNameByToken.has(token)) tcmHerbCanonicalNameByToken.set(token, name);
}

/** One prescription identity, with T9 as the only alias/preparation resolver. */
export function canonicalTcmHerbIdentity(value: unknown): string {
  const token = normalizedTcmHerbIdentityToken(value);
  if (!token) return "";
  const governedIdentity = resolveGovernedTcmHerbIdentity(token);
  if (governedIdentity.status === "ambiguous") return token;
  if (governedIdentity.canonicalName) {
    const canonicalToken = normalizedTcmHerbIdentityToken(governedIdentity.canonicalName);
    return tcmHerbCanonicalNameByToken.get(canonicalToken) || governedIdentity.canonicalName;
  }
  const direct = tcmHerbCanonicalNameByToken.get(token);
  if (direct) return direct;
  return token.toLowerCase();
}

function concreteClinicalAnchor(value: string): string {
  return value
    .replace(GENERIC_CORE_LABELS, "")
    .replace(/[（）()【】\[\]：:；;，,。.!！?？、\s]+/g, "");
}

function confirmedClinicalPrefix(value: string): string {
  const normalized = value.trim().replace(/^[：:；;，,。.!！?？\s]+/, "");
  const markerIndex = normalized.search(UNSTABLE_REASONING_MARKER);
  return markerIndex < 0 ? normalized : normalized.slice(0, markerIndex);
}

function splitIntoClinicalClauses(normalized: string): string[] {
  return normalized
    .replace(/(?:而宜|而以|而属|但宜|改为|转为|转予|遂予|故予|继以|后考虑|后确立|后辨为|后以|但见|但有|但属|但为)/g, "；")
    .split(/[。；;\n]+/).flatMap((sentence) => {
      let inheritedNegation = "";
      const clinicalSentence = sentence.replace(
        /^(?:主诉|现病史|既往史|过敏史|用药史|问诊补充|四诊信息|舌象|脉象|面象|生命体征|辅助检查|患者回答|医生补充)\s*[：:]\s*/,
        "",
      );
      // 逐项写否认的句子（2026-10-18）：一句里有两个以上逗号小句各自以否认词起头（「无牵扯痛，反酸偶作，无头晕…」），
      // 作者是在每个阴性项前都写了「无」，没写的就是阳性，否认不跨逗号继承；顿号列举（「无恶心、呕吐」）照旧继承。
      // 此前「反酸偶作」「食纳欠佳」「夜寐安」被读成「无反酸偶作」…，模型引的病历原文全判极性冲突，病机链整条丢掉、M03 退回占位
      //（验收集 M-TCM-SD-422604 等）。只出现一个否认词的句子（「否认高血压，糖尿病病史」）不变。
      // 只写了一个否认词的句子同理（2026-10-19）：「无胸闷、心慌，偶咳嗽，腰痛、腿疼，纳可…」里逗号后的各项都是阳性，
      // 跨逗号继承把它们全读成「无偶咳嗽」「无腰痛」，病机链整条判极性冲突、M03 退回占位（验收集 M-MTCMB-20 等）。
      // 否认词只管到逗号为止。试过保留「否认高血压，糖尿病病史」这一种跨逗号形式，回放里它把「否认输血史，既往青霉素过敏史」读成否认过敏，
      // 方向更危险，故不留例外；顿号列举（「无恶心、呕吐」）照旧继承。
      const commaClauses = clinicalSentence.split(/[，,]+/);
      let previousCommaIndex = 0;
      return commaClauses.flatMap((commaClause, commaIndex) => commaClause.split(/[、]+/).map((rawClause) => ({ rawClause, commaIndex })))
        .map(({ rawClause, commaIndex }) => {
        if (commaIndex !== previousCommaIndex) inheritedNegation = "";
        previousCommaIndex = commaIndex;
        let clause = rawClause.trim();
        if (!clause) return "";
        if (/^(?:但|而|仍|却|同时|另有|随后|继而|突发|新发|出现|伴有)/.test(clause)) {
          inheritedNegation = "";
          clause = clause.replace(/^(?:但|而|仍|却|同时|另有|随后|继而)/, "");
        }
        // “病历已记录否认A、B” is the deterministic transport rewrite of a charted denial (the
        // customer-output negation sanitizer). Without the transport prefix in this starter the
        // negation scope is lost at the 、 boundary and every later enumerated term reads affirmed.
        // 固化否定式症状名：无汗/无痰/无力/无神/无苔/无华 等是四诊里的**症状名本身**，
        // 「无」是构词成分而不是作用于后续列举的否定运算符。把它们当运算符会让否定作用域
        // 泄漏到下一个从句——实测「恶寒发热，无汗，头身疼痛明显」中「头身疼痛」被重写成
        // 「无头身疼痛」，于是针对该痛证加的川芎被判方向未成立、整方作废；把「无汗」挪到
        // 句尾同一份病历就能通过，这种语序敏感本身就证明是缺陷而非策略。
        // 只豁免**整个从句就是该症状名**的情形；「无汗出而喘」「无恶寒」等仍按否定处理。
        const FIXED_NEGATIVE_SYMPTOM = /^(?:无汗|无痰|无力|无神|无苔|无华|无嗅觉|无味觉)$/;
        const explicitNegation = FIXED_NEGATIVE_SYMPTOM.test(clause)
          ? undefined
          : clause.match(/^(?:(?:当前|目前|现阶段|现有|本例|患者|临床|病历已记录)?)(绝无|全无|尚无|暂无|没有|否认|未见|未出现|不伴|并无|无)/)?.[1];
        if (explicitNegation) inheritedNegation = explicitNegation;
        else if (/^(?:有|见|伴|出现|主诉|自诉|症见|表现为|宜|应|可)/.test(clause) || /(?:为主|主导|为核心|明确为|证实为)/.test(clause)) inheritedNegation = "";
        else if (inheritedNegation) clause = `${inheritedNegation}${clause}`;
        return clause;
      }).filter(Boolean);
    });
}

// For MODEL reasoning text: truncate at the first unstable-reasoning hedge so only the confirmed prefix
// is treated as clinical fact.
function clinicalClauses(value: string): string[] {
  return splitIntoClinicalClauses(confirmedClinicalPrefix(value));
}

// For the CLINICAL RECORD (grounding context): search it in full. The record legitimately contains
// phrases like "无明显寒热/未见异常" that collide with UNSTABLE_REASONING_MARKER; applying the hedge
// truncation here would cut the record at that phrase and drop every later field (舌/脉/面象/既往史),
// making genuinely-recorded facts (面色少华、舌淡红) read as "ungrounded" — a false polarity rejection.
// 病历"脉象"字段常只填脉质(如"细弱")而不带"脉"字,但接地模式 /脉.../ 需要"脉"前缀,导致模型写的
// "脉细弱"被误判为未记录。整条仅由脉质字组成时补上"脉",让其能被病历"细弱"接地。为避免"虚弱""虚证"
// 之类被误当脉象,脉质集合刻意不含 虚/实/微。
function labelBarePulseClause(clause: string): string {
  return /^[浮沉迟数滑涩弦细弱濡缓紧洪结代促]{2,4}象?$/.test(clause) ? `脉${clause}` : clause;
}

function recordClauses(value: string): string[] {
  return splitIntoClinicalClauses(value).map(labelBarePulseClause);
}

function contextAffirmsTerm(value: string, pattern: RegExp): boolean {
  return recordClauses(value).some((clause) => !isNegatedClinicalClause(clause) && pattern.test(clause));
}

function contextNegatesTerm(value: string, pattern: RegExp): boolean {
  return recordClauses(value).some((clause) => isNegatedClinicalClause(clause) && pattern.test(clause));
}

function isNegatedClinicalClause(clause: string): boolean {
  return CLINICAL_NEGATION.test(clause) || /^(?:(?:当前|目前|现阶段|现有|本例|患者|临床|明确)?(?:无|非))(?:明显|相关|此类|任何|上述|该|此)?/.test(clause);
}

function hasAffirmedClinicalTerm(value: string, pattern: RegExp): boolean {
  return clinicalClauses(value).some((clause) => !isNegatedClinicalClause(clause) && pattern.test(clause));
}

function hasNegatedClinicalTerm(value: string, pattern: RegExp): boolean {
  return clinicalClauses(value).some((clause) => isNegatedClinicalClause(clause) && pattern.test(clause));
}

/**
 * 「痛无定处」「走窜不定」「游走不定」「痛处不定」是**气滞证的主症描述**（痛处游走不固定），
 * 不是不确定性对冲词。但 UNSTABLE_REASONING_MARKER 的
 *   (?:暂|尚|仍)?(?:不|未|无)(?:能|可|足以)?(?:…|定|…)
 * 分支会把「无…定」「不定」当成「无法确定」，于是这几个词被读成「模型说不确定」。
 *
 * 【实证代价】2026-08-16 气滞胁痛案线上 6/6 稳定复现：
 *   finalized M03 rejected { reason: 'm03_chain_incomplete' } × 6 轮不收敛
 * 模型写进 patientFact 的是**病历原文**「胁肋胀痛，痛无定处，走窜不定」，
 * 判据把原文本身判为不稳定 ⇒ chain_incomplete ⇒ 重写 ⇒ 还是原文 ⇒ 再判不稳定……
 * 怎么改都过不了，终点是「当前证候依据不足以形成稳定结论」空白页。
 * **整个气滞证类别的病机链都可能因此建不起来。**
 *
 * 只豁免这四类固定搭配，不动其余任何一条——「证候待定」「病位未能确定」「尚不能明确」
 * 等真对冲词判定逐字不变（本文件对应套件逐条钉住）。
 */
const CLINICAL_UNFIXED_LOCATION_IDIOM = /(?:痛|疼)?(?:无定处|不定处)|(?:走窜|游走|窜行|攻窜)(?:不定|无定)|痛处不定|部位不定/g;
/**
 * 同一类问题的另两组固定搭配（2026-09-26）：主语是感官/神志功能的「不清」「不明」是症状，
 * 不是「尚不清楚」式的对冲；「月经先后不定期」是月经病的规范症名。实测胰岛素瘤病例
 * 「…清阳不升，故餐前乏力、大汗，甚则神志不清」两次复现 2/2 判为 overall_pathogenesis_unstable
 * （T1），整份 M03 退回占位。主语是闭集；「病因不清」「证候不明」等无此主语的写法判定不变。
 */
const CLINICAL_IMPAIRED_FUNCTION_IDIOM = /(神志|意识|神识|视物|视力|言语|语言|说话|口齿|吐字|发音|头目|头脑)(?:不清|不明)/g;
const CLINICAL_IRREGULAR_MENSES_IDIOM = /(?:月经|经期|经行)(?:先后)?(?:不定期|无定期|不定|无定)/g;

/**
 * 服务端给总体病机追加的提示（原文保留、只提醒医生核定）。它是服务端自己写的，不是模型的对冲：
 * 措辞里的「需要补充」曾被下面的不稳定判据读成模型没下结论，于是 overall_pathogenesis_unstable
 * （T1）把整份 M03 退回占位——实测 12 岁白癜风「气血两虚证」两次复现 2/2。判据前先剥掉它。
 */
export const SERVER_PATHOGENESIS_NO_MECHANISM_NOTE = "（服务端提示：本栏未见病机要素，请医生核定是否需要补充病机推演）";

/**
 * 病机/治法里只有个别从句是对冲（「肝气郁结，横逆犯胃，起病时间尚待核实」）时，去掉这些从句再判（2026-10-26
 * 第二十一轮）：原先一个从句带「待核实」就判整条不稳定、整个病机节点被删。去掉后仍不稳定、或全是对冲的，返回 undefined。
 */
export function stableM03CoreTextWithoutHedges(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  if (!isUnstableM03CoreText(value)) return value;
  const kept = value.split(/(?<=[，,；;。])/u).filter((clause) => !UNSTABLE_REASONING_MARKER.test(clause));
  const text = kept.join("").replace(/[，,；;]+$/u, "").trim();
  return text && !isUnstableM03CoreText(text) ? text : undefined;
}

export function isUnstableM03CoreText(value: unknown): boolean {
  if (typeof value !== "string") return true;
  const withoutServerNote = value.split(SERVER_PATHOGENESIS_NO_MECHANISM_NOTE).join("");
  if (!withoutServerNote.trim()) return true;
  const normalized = withoutServerNote.trim().replace(/^[：:；;，,。.!！?？\s]+/, "")
    // 先把气滞主症的固定搭配遮蔽掉再判对冲词，避免临床体征被读成不确定表述。
    .replace(CLINICAL_UNFIXED_LOCATION_IDIOM, "痛处游走")
    .replace(CLINICAL_IMPAIRED_FUNCTION_IDIOM, "$1昏蒙")
    .replace(CLINICAL_IRREGULAR_MENSES_IDIOM, "经期错杂");
  const markerIndex = normalized.search(UNSTABLE_REASONING_MARKER);
  if (markerIndex < 0) return concreteClinicalAnchor(normalized).length < 2;
  const prefix = normalized.slice(0, markerIndex);
  const namedDiseaseConclusion = TCM_DISEASE_LABEL.test(prefix) && concreteClinicalAnchor(prefix).length >= 2;
  const boundedUncertainty = /(?:兼证|次证|伴证)[^。；;]*$/.test(prefix) || /[。；;]\s*$/.test(prefix);
  // hedge 的**主语**必然落在截断点之前，被 confirmedClinicalPrefix 留在 confirmed 部分里：
  // 「风邪袭肺证，肺气虚尚待进一步辨证」截断后 prefix = 「风邪袭肺证，肺气虚」，而「肺气虚」
  // 正是那个待辨证的对象，不是已确立结论。把它计入 multiAnchor，就会让「一个已确立证 + 一个
  // 待定证」凑够两个锚，整串被判成稳定结论、标签不再截断到「风邪袭肺证」。
  // 因此发生截断时（markerIndex >= 0）丢弃 prefix 的最后一个从句；未发生截断时不受影响。
  const prefixClauses = clinicalClauses(prefix);
  const concludedClauses = prefixClauses.length > 1 ? prefixClauses.slice(0, -1) : prefixClauses;
  const affirmedAnchors = concludedClauses
    .filter((clause) => !isNegatedClinicalClause(clause))
    // 对冲式二选一从句（血热或肝火）的锚是备选不是结论，不计入 multiAnchor。
    .filter((clause) => !isHedgedAlternativeClause(clause, TCM_PATHOGENESIS_ANCHOR))
    .flatMap((clause) => clause.match(new RegExp(TCM_PATHOGENESIS_ANCHOR.source, "g")) || []);
  const multiAnchorConclusion = new Set(affirmedAnchors).size >= 2 && concreteClinicalAnchor(prefix).length >= 6;
  return (!boundedUncertainty && !multiAnchorConclusion && !namedDiseaseConclusion) || concreteClinicalAnchor(prefix).length < 2;
}

/**
 * 「这一栏结构上是空的」——没有文字，或剥掉服务端提示后连两个临床锚点都凑不出（2026-09-27）。
 *
 * 与 isUnstableM03CoreText 的区别：后者还用对冲词表（待定/不明/尚不能…）判「模型没下结论」。
 * 对冲词表是开放域词表，已经为「神志不清」「月经先后不定期」「需要补充」这类误报打过三次补丁；
 * 9/27 本机 8 组 520 次 M03 里仍有 8 次因它把整份诊断退回占位（其中 6 次是总体病机一栏）。
 * 总体病机只是一句概括，真正承重的是病机链各节点（仍按原判据逐节点核验）和模型自己在
 * resolution 字段里声明的定档。所以总体病机的 T1（绝对核）只拦结构性缺失；对冲措辞改为
 * T2 质量码 overall_pathogenesis_hedged：先走修复轮，修不出来带批注受理，不再清空整份诊断。
 */
const UNSTABLE_REASONING_MARKER_GLOBAL = new RegExp(UNSTABLE_REASONING_MARKER.source, "g");
export function isStructurallyEmptyM03CoreText(value: unknown): boolean {
  if (typeof value !== "string") return true;
  const withoutServerNote = value.split(SERVER_PATHOGENESIS_NO_MECHANISM_NOTE).join("").trim();
  if (!withoutServerNote) return true;
  // 只剩对冲词（「待定」「资料不足」）本身也是结构性缺失：先剥掉对冲词再数临床锚点。
  // 这里用对冲词表只为「剥掉占位」，不再据它判「模型没下结论」。
  return concreteClinicalAnchor(withoutServerNote.replace(UNSTABLE_REASONING_MARKER_GLOBAL, "")).length < 2;
}

/**
 * 辨病 / 辨证推理这一栏「没有写」——只判结构性缺失：空、过短，或剥掉对冲词后连两个临床锚点都凑不出。
 *
 * 2026-10-14 之前这里另有一张连接词闭集（提示/支持/符合/辨为/辨证/合参/可见/病机/所致/乃…），不含表内词就判
 * 「推理缺失」，服务端随即用「四诊要点：…据此辨病位在X（据Y）、病性属Z，病机为…，故辨为…」的拼接句顶掉模型原文。
 * 中医推理最常用的写法恰恰不在表里：「…肾精亏虚、冲任血海不充，故为肾虚证；无潮热汗出，故不属肾阴虚火旺」
 * 「…为痰湿内蕴、肺失宣降，故属痰湿蕴肺证」「…均示肝经郁热内盛」。实测 242 例里 135 例的辨证依据是拼接句，
 * 独立评审判不通过的三例（气虚（据疲乏）、肾（据尿频）而病历写无尿频、肌肤络脉（据头痛）而病历写无头痛）全部出自它。
 * 「有没有实质推理」不是词表判得了的；逐字复述病历与不引本例事实仍由 restatement 两条可机检判据接住。
 */
function tcmRationaleStructurallyMissing(value: string): boolean {
  return value.length < 8 || isStructurallyEmptyM03CoreText(value);
}

/** Customer-facing cards and exports share this check so placeholders cannot reappear on fallback paths. */
export function isDisplayableClinicalText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && !CUSTOMER_DISPLAY_PLACEHOLDER.test(value.trim());
}

function hasSyndromeAnchor(value: unknown): boolean {
  if (isUnstableM03CoreText(value) || typeof value !== "string") return false;
  const hasNamedSyndrome = clinicalClauses(value).some((clause) =>
    !isNegatedClinicalClause(clause) &&
    concreteClinicalAnchor(clause).length >= 2 &&
    /[\u4e00-\u9fa5]{1,12}(?:证|候)(?!实|据|明|候)/.test(clause)
  );
  const hasSixChannelDisease = clinicalClauses(value).some((clause) =>
    !isNegatedClinicalClause(clause) && /(?:太阳病|阳明病|少阳病|太阴病|少阴病|厥阴病)/.test(clause)
  );
  return hasNamedSyndrome || hasSixChannelDisease ||
    hasAffirmedClinicalTerm(value, TCM_PATHOGENESIS_ANCHOR) ||
    clinicalClauses(value).some((clause) => !isNegatedClinicalClause(clause) && TCM_DISEASE_LABEL.test(clause));
}

export function stableM03SyndromeLabel(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  const normalized = value.trim().replace(/^[：:；;，,。.!！?？\s]+|[：:；;，,。.!！?？\s]+$/g, "");
  if (!isUnstableM03CoreText(normalized) && hasSyndromeAnchor(normalized)) return normalized;

  const confirmed = confirmedClinicalPrefix(normalized)
    .replace(/[（(][^）)]*$/, "")
    .replace(/[：:；;，,。.!！?？\s]+$/g, "")
    .trim();
  if (!confirmed) return undefined;
  const named = confirmed.match(/[\u4e00-\u9fa5]{2,12}(?:证|候)(?!实|据|明|候)/)?.[0]
    || confirmed.match(/(?:太阳病|阳明病|少阳病|太阴病|少阴病|厥阴病)/)?.[0];
  if (named && hasSyndromeAnchor(named)) return named;
  for (const clause of confirmed.split(/[，,、；;]/).map((item) => item.trim()).filter(Boolean)) {
    if (hasSyndromeAnchor(clause)) return clause;
    if (/^[\u4e00-\u9fa5]{2,12}$/.test(clause)) {
      const withSuffix = `${clause}证`;
      if (hasSyndromeAnchor(withSuffix)) return withSuffix;
    }
  }
  return undefined;
}

/**
 * 对冲式二选一从句：「可能为血热或肝火」在一个从句里命中两个不同的病机锚，但它是**备选枚举**
 * 不是结论——两个锚互为替代，谁都没被确立。原逻辑把两个锚都算成肯定结论，multiAnchor 判定
 * 反而给它加分（实测该句整体判为"已锚定"）。从句含「或」且命中 ≥2 个不同锚即视为对冲。
 * 病因层的「情志不遂或饮食不节」不受影响（那些词本来就不是病机锚）。
 */
function isHedgedAlternativeClause(clause: string, anchor: RegExp): boolean {
  if (!clause.includes("或")) return false;
  const hits = new Set(clause.match(new RegExp(anchor.source, "g")) || []);
  return hits.size >= 2;
}

// ─── 构词法锚定（枚举短语表的补充通道）──────────────────────────────────────────
//
// 上面两张锚点表是逐例累积的**固定短语枚举**，而中医病机与治法是**组合式构词**：
//   病机 = [病理要素] × [病机动作]   食滞胃脘 = 食 × 滞；痰气交阻 = 痰/气 × 阻
//   治法 = [治疗动作] × [作用对象]   清利肝胆湿热 = 清利 × 肝胆湿热；化湿泄浊 = 化 × 湿
// 枚举永远追不上组合：一次 40 组教科书写法的覆盖体检里，纯枚举漏掉 12 组，且漏的都是
// 已收词的另一种搭配（收了「食积」漏「食滞」、收了「清肝」漏「清利肝胆」、收了「气陷」
// 漏「中气下陷」）。逐词补下去，1 万份病历还会有几百个同样的漏。
//
// 因此在枚举通道之后追加构词通道：要素词与动作词各命中至少一个才算锚定。
// 两条边界保证它不会让空泛叙述蒙混：
//   · **必须同时**命中要素与动作——「患者近日不适」「情况较前变化」两侧皆空，照旧拒；
//   · 否定、对冲式二选一、占位语判定全部前置复用，与枚举通道同一口径。
// 枚举通道保持原样先行匹配，既有行为一字不变；构词通道只增加覆盖，不改变任何已有判定。
const TCM_PATHOGENESIS_ELEMENT = /(?:气|血|阴|阳|津|液|精|髓|痰|饮|湿|浊|瘀|热|火|寒|风|燥|暑|毒|食|水|营|卫|脏|腑|经|络|窍|神|心|肝|脾|肺|肾|胃|胆|肠|膀胱|三焦|胞宫|冲任)/;
const TCM_PATHOGENESIS_ACTION = /(?:虚|实|滞|逆|陷|脱|闭|结|阻|痹|困|蕴|蒙|扰|伤|耗|灼|亏|损|瘀|凝|停|泛|溢|越|亢|盛|衰|郁|滥|壅|遏|袭|犯|侵|乘|侮|夹|挟|交阻|互结|失职|失司|失和|失养|失濡|失煦|失润|失常|不固|不足|不利|不畅|不通|不荣|不纳|不摄|不升|不降|乏源|无权|无力|外泄|上炎|上攻|上冲|下注|下陷|内生|内蕴|内扰|妄行)/;
const TCM_THERAPY_ACTION = /(?:补|益|养|滋|填|温|清|泻|凉|散|解|疏|理|行|降|升|化|祛|利|渗|燥|通|开|宣|肃|敛|固|涩|摄|止|消|导|软|散结|活|破|镇|安|宁|潜|平|息|熄|和|调|扶|培|回|纳|引|透)/;
const TCM_THERAPY_OBJECT = /(?:气|血|阴|阳|津|液|精|髓|痰|饮|湿|浊|瘀|热|火|寒|风|燥|暑|毒|食|水|营|卫|表|里|中|神|窍|心|肝|脾|肺|肾|胃|胆|肠|膀胱|三焦|冲任|胞宫|经|络|筋|骨|痛|喘|咳|呕|汗|带|崩|经)/;

function hasCompositionalAnchor(clause: string, element: RegExp, action: RegExp): boolean {
  return element.test(clause) && action.test(clause);
}

function hasPathogenesisAnchor(value: unknown): boolean {
  if (isUnstableM03CoreText(value) || typeof value !== "string") return false;
  return clinicalClauses(value).some((clause) => {
    if (isNegatedClinicalClause(clause)) return false;
    if (isHedgedAlternativeClause(clause, TCM_PATHOGENESIS_ANCHOR)) return false;
    if (hasAffirmedClinicalTerm(clause, TCM_PATHOGENESIS_ANCHOR)) return true;
    return hasCompositionalAnchor(clause, TCM_PATHOGENESIS_ELEMENT, TCM_PATHOGENESIS_ACTION);
  });
}

function hasTherapyAnchor(value: unknown): boolean {
  if (isUnstableM03CoreText(value) || !isExecutableM03TherapyText(value)) return false;
  return clinicalClauses(value).some((clause) => {
    if (isNegatedClinicalClause(clause)) return false;
    if (isHedgedAlternativeClause(clause, TCM_THERAPY_ANCHOR)) return false;
    if (hasAffirmedClinicalTerm(clause, TCM_THERAPY_ANCHOR)) return true;
    return hasCompositionalAnchor(clause, TCM_THERAPY_ACTION, TCM_THERAPY_OBJECT);
  });
}

export function m03ChainNodeDiagnostics(reasoning: M03ReasoningLike | null | undefined): Array<{
  patientFactStable: boolean;
  syndromeEvidenceStable: boolean;
  pathogenesisAnchored: boolean;
  therapyAnchored: boolean;
}> {
  return (reasoning?.pathogenesis?.chain || []).map((item) => ({
    patientFactStable: !isUnstableM03CoreText(item.patientFact),
    syndromeEvidenceStable: !isUnstableM03CoreText(item.syndromeEvidence),
    pathogenesisAnchored: hasPathogenesisAnchor(item.pathogenesis),
    therapyAnchored: hasTherapyAnchor(item.therapyDirection),
  }));
}

// === Objective vital measurements ===
// Shared by the grounding concept canonicalization below and the western-support classifier further
// down. Only labeled measurements or ℃/°C-marked values count, so free text cannot fabricate a
// reading; implausible values are discarded.
const FEVER_TEMPERATURE_CELSIUS = 37.2;
const TEMPERATURE_MEASUREMENT = /(?:体温|temperature)\s*"?\s*[:：]?\s*"?(3\d(?:\.\d+)?|4[0-2](?:\.\d+)?)"?(?!\d)\s*(?:℃|°C|度)?|\bT\s*"?\s*[:：]?\s*"?(3\d(?:\.\d+)?|4[0-2](?:\.\d+)?)"?(?!\d)\s*(?:℃|°C)?|(?<![\d.])(3\d(?:\.\d+)?|4[0-2](?:\.\d+)?)(?!\d)\s*(?:℃|°C)/gi;
const BLOOD_PRESSURE_MEASUREMENT = /(?:血压|BP)\s*"?\s*[:：]?\s*"?(\d{2,3})\s*[\/／]\s*(\d{2,3})"?(?!\d)\s*(?:mm\s*Hg|毫米汞柱)?|(?:生命体征|一般情况)\s*"?\s*[:：]\s*"?(?:BP\s*[:：]?\s*)?(\d{2,3})\s*[\/／]\s*(\d{2,3})"?(?!\d)(?:\s*(?:mm\s*Hg|毫米汞柱))?/gi;
const HEART_RATE_MEASUREMENT = /(?:心率|脉搏|HR)\s*"?\s*[:：]?\s*"?(\d{2,3})"?(?!\d)\s*(?:次\s*[\/／]?\s*分|次|bpm)?|\bP\s*"?\s*[:：]?\s*"?(\d{2,3})"?(?!\d)\s*(?:次\s*[\/／]?\s*分|次|bpm)/gi;
const RESPIRATORY_RATE_MEASUREMENT = /(?:呼吸|RR)\s*"?\s*[:：]?\s*"?(\d{1,2})"?(?!\d)\s*(?:次\s*[\/／]?\s*分|次)?|\bR\s*"?\s*[:：]?\s*"?(\d{1,2})"?(?!\d)\s*(?:次\s*[\/／]?\s*分|次)/gi;
const SPO2_MEASUREMENT = /(?:血氧(?:饱和度)?|氧饱和度|SpO2|SaO2)\s*"?\s*[:：]?\s*"?(\d{2,3})"?(?!\d)\s*%?/gi;

function measuredTemperatures(value: string): number[] {
  const temperatures: number[] = [];
  for (const match of value.normalize("NFKC").matchAll(TEMPERATURE_MEASUREMENT)) {
    const parsed = Number.parseFloat(match[1] || match[2] || match[3] || "");
    if (Number.isFinite(parsed) && parsed >= 34 && parsed <= 43) temperatures.push(parsed);
  }
  return temperatures;
}

function recordAffirmsFeverByTemperature(record: string): boolean {
  return measuredTemperatures(record).some((temperature) => temperature >= FEVER_TEMPERATURE_CELSIUS);
}

// === Grounding concept canonicalization ===
// A small, clinically unambiguous set of GROUNDED_FACT_GROUPS entries additionally carries a
// canonical concept key: equivalent surface forms inside one group (上腹隐痛/胃脘痛/腹痛) and one
// deterministic objective measurement (体温 ≥37.2℃ ⇒ 发热) ground the same concept, so a clinically
// correct abstraction is not spuriously rejected for lacking a literal regex hit. Concepts outside
// this table keep the literal surface requirement (fail-closed), and polarity mismatch still
// rejects. The normal-temperature negation yields to any affirmed literal clause: a charted fever
// history with a normal current reading is still an affirmed fever.
const FEVER_FACT_PATTERN = /发热|高热/;
const CHILLS_FACT_PATTERN = /寒战/;
const ABDOMINAL_PAIN_FACT_PATTERN = /腹痛/;
// Clinical records commonly use cough as a verb (干咳、咳痰、咳几声) instead of the noun 咳嗽.
// Keep these surface forms in one grounding class so a semantically faithful reordered phrase can
// be rebound to the exact chart sentence instead of being dropped and emptying the whole M03 chain.
const COUGH_FACT_PATTERN = /咳嗽|干咳|咳痰|咳(?:了)?(?:一|两|几|三|四|五|\d+)\s*(?:口|声)|咳(?:出|着|起来|个不停)/;
const FEVER_CONCEPT_SURFACE = /发热|高热|发烧/;
const CHILLS_CONCEPT_SURFACE = /寒战|寒颤|战栗/;
const ABDOMINAL_PAIN_CONCEPT_SURFACE = /腹痛|腹隐痛|胃脘痛|胃脘部隐痛|胃痛|(?:肚子|小肚子|腹部|小腹|下腹|上腹|胃脘|胃部|肚脐周围)(?:(?!不|没|无|未)[^.。；;\n]){0,8}(?:疼|痛)/;

type GroundedFactConcept = {
  key: "fever" | "chills" | "abdominal_pain";
  // The GROUNDED_FACT_GROUPS entry this concept canonicalizes (identity reference).
  group: RegExp;
  // All surface forms treated as the same clinical concept (anatomical/synonym equivalents).
  surface: RegExp;
  // Objective record evidence affirming the concept (measured temperature ≥37.2℃ affirms 发热).
  objectiveAffirm?: (record: string) => boolean;
  // Objective record evidence negating the concept; must yield to any affirmed literal clause.
  objectiveNegate?: (record: string) => boolean;
};

const GROUNDED_FACT_CONCEPTS: ReadonlyArray<GroundedFactConcept> = [
  {
    key: "fever",
    group: FEVER_FACT_PATTERN,
    surface: FEVER_CONCEPT_SURFACE,
    objectiveAffirm: recordAffirmsFeverByTemperature,
    objectiveNegate: (record) =>
      !contextAffirmsTerm(record, FEVER_CONCEPT_SURFACE) &&
      !recordAffirmsFeverByTemperature(record) &&
      measuredTemperatures(record).length > 0 &&
      measuredTemperatures(record).every((temperature) => temperature < FEVER_TEMPERATURE_CELSIUS),
  },
  { key: "chills", group: CHILLS_FACT_PATTERN, surface: CHILLS_CONCEPT_SURFACE },
  { key: "abdominal_pain", group: ABDOMINAL_PAIN_FACT_PATTERN, surface: ABDOMINAL_PAIN_CONCEPT_SURFACE },
];

function groundedFactConceptForGroup(pattern: RegExp): GroundedFactConcept | undefined {
  return GROUNDED_FACT_CONCEPTS.find((concept) => concept.group === pattern);
}

function groundedFactConceptsForText(value: string): GroundedFactConcept[] {
  return GROUNDED_FACT_CONCEPTS.filter((concept) => concept.surface.test(value));
}

function contextAffirmsGroundedConcept(context: string, concept: GroundedFactConcept): boolean {
  return contextAffirmsTerm(context, concept.surface) || Boolean(concept.objectiveAffirm?.(context));
}

function contextNegatesGroundedConcept(context: string, concept: GroundedFactConcept): boolean {
  return contextNegatesTerm(context, concept.surface) || Boolean(concept.objectiveNegate?.(context));
}

/**
 * 分句里这个表现的每一处提及都是「未问及 / 他人 / 条件」时，不算病历肯定记载（2026-10-26 第二十一轮）：
 * 「是否黑便尚未询问」曾让模型写的「黑便」接地成功。与安全门同一套语境判定（recordMentionPolarityAt）。
 */
function hasOnlyExcludedMentions(sentence: string, pattern: RegExp): boolean {
  const global = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`);
  let found = false;
  for (const match of sentence.matchAll(global)) {
    found = true;
    if (recordMentionPolarityAt(sentence, match.index ?? 0) !== "excluded") return false;
  }
  return found;
}

function sentenceAffirmsGroundedConcept(sentence: string, concept: GroundedFactConcept): boolean {
  return hasAffirmedClinicalTerm(sentence, concept.surface) || Boolean(concept.objectiveAffirm?.(sentence));
}

function sentenceNegatesGroundedConcept(sentence: string, concept: GroundedFactConcept): boolean {
  return hasNegatedClinicalTerm(sentence, concept.surface) || Boolean(concept.objectiveNegate?.(sentence));
}

const GROUNDED_FACT_GROUPS = [
  /胸痛|心前区痛|胸(?:骨后|前|部)[^。；，,]{0,12}(?:疼痛|痛)/, /胸闷/, /心悸|心慌|心跳不适/, /晕厥/,
  /意识(?:丧失|异常|障碍)|神志(?:不清|改变|异常)|神志不省|昏迷|嗜睡|反应迟钝/,
  /抽搐|惊厥|癫痫发作/, /咯血|痰中带血/, /便血|黑便|柏油样便/, /呕血|吐血/,
  /黄疸|皮肤黄染|巩膜黄染/, /瘫痪|偏瘫|单瘫|偏侧无力/,
  /失语|言语不清|构音障碍/, /紫绀|发绀|口唇青紫/, /颈项强直|颈抵抗/,
  /头痛/, /头晕|眩晕/, /视物模糊/, FEVER_FACT_PATTERN, CHILLS_FACT_PATTERN, COUGH_FACT_PATTERN, /气促/, /呼吸困难/,
  ABDOMINAL_PAIN_FACT_PATTERN, /恶心/, /呕吐/, /失眠|不寐|寐差|难以入睡|不易入睡|入睡(?:困难|时间延长|慢)|睡眠(?:逐渐|明显)?(?:不佳|欠佳|较差|变差|差)|睡不好|醒后(?:难以|不易|无法)?再(?:入)?睡|再入睡困难|(?:(?:躺|上床|入睡|睡觉)[^。；;\n]{0,18})?(?:要|得|需|花)[^。；;\n]{0,10}(?:小时|分钟)[^。；;\n]{0,8}才(?:能)?睡着/, /早醒/, /多梦/, /乏力|疲乏|疲倦|疲惫|疲劳|困倦|倦怠|神疲|(?:白天|日间|身体|人)?(?:有点|很|较|明显|总觉得)累|(?:总|容易)累/, /健忘|记忆力(?:下降|减退)/, /食欲不振|食欲欠佳|食欲较差|胃口差|纳差|食少|纳少|食欲/, /盗汗|夜(?:里|间)(?:总|反复|经常)?(?:出汗|汗出)|睡(?:着|眠)(?:后|时)(?:总|反复|经常)?(?:出汗|汗出)/, /自汗/, /潮热/, /口苦/, /口渴|口干|咽干/, /便秘/, /腹泻/, /便溏|溏便|大便(?:溏薄|稀溏|较稀|性状|情况|不调|时干时稀)/,
  /打鼾|鼾声/, /呼吸暂停/, /日间嗜睡/, /焦虑/, /烦躁/, /情绪低落|抑郁/, /耳鸣/, /耳聋/, /腰膝酸软|腰酸|膝软/, /畏寒|怕冷/, /肢冷|手足冷/, /夜尿|小便频数/,
  /舌(?:质)?(?:淡|红|绛|紫|暗|胖|瘦|嫩|老|裂|齿痕|边红|尖红)|苔(?:薄|厚|白|黄|腻|燥|润|剥|少|无)/,
  new RegExp(`脉(?:${PULSE_QUALITY_PATTERN_SOURCE}){1,4}(?:${PULSE_FORCE_PATTERN_SOURCE})?`),
  /面色(?:苍白|少华|萎黄|淡白|潮红|晦暗|青紫)|眼周晦暗/,
  /大便(?:偏干|干结|溏薄|稀溏)|小便(?:正常|清长|黄赤)/,
  /肝功能|肾功能|甲状腺功能|甲功|血常规|血糖|心电图/,
];

function normalizedFactLiteral(value: string): string {
  return value
    .replace(/^(?:患者|病人|本例|现有病历|病历记录|可见|症见|主诉|自诉|伴有|出现)/, "")
    .split(/(?:提示|支持|反映|说明|考虑|符合|可见于|为.+依据)/)[0]
    .replace(/(?:明确|本次|目前|当前|已经|现|有)/g, "")
    .replace(/[（）()【】\[\]：:；;，,。.!！?？、\s]+/g, "");
}

function normalizedFactSupportText(value: string): string {
  return normalizedFactLiteral(value)
    .replace(/睡眠(?:逐渐|明显)?变差/g, "失眠加重")
    .replace(/(?:入睡困难|睡眠不佳|睡眠欠佳|睡眠较差|睡眠差|睡不好)/g, "失眠")
    .replace(/(?:工作压力增大|工作压力大|工作负担重)/g, "工作压力")
    .replace(/(?:明显加重|加剧)/g, "加重")
    // 比较级/程度副词不携带临床内容，两侧对称剥除：病历写「经量较前明显增多」，模型引用成
    // 「经量增多」是**同一个事实**的合理压缩，不是编造——实测这一类让唯一的妇科病例反复
    // patient_fact_ungrounded_*_literal（长枚举句里几乎必然发生副词重组）。
    // 否定词一律不碰（polarity 检查在前，剥副词不可能翻转极性）；「更」带前瞻限定，
    // 避免伤及「更年期」这类实义词。
    // 少许 是弱化量词，剥除后事实方向不变；大量/骤增 等告警性量词刻意**不**剥——
    // 病历写少许、模型写大量时必须仍然接地失败。
    .replace(/(?:较前|较上次|明显|显著|略有|稍有|少许|进一步|依然|仍然)/g, "")
    .replace(/更(?=[多少甚重差好轻])/g, "")
    .replace(/(?:逐渐|近期|近来|目前|当前|本次|长期|反复)/g, "");
}

function normalizedPolarityLiteral(value: string): string {
  return value
    .normalize("NFKC")
    .replace(
      /^(?:(?:当前|目前|现阶段|现有|本例|患者|病人|临床|明确|病历已记录|主诉|自诉|问诊补充)\s*)?(?:绝无|全无|尚无|暂无|没有|否认|未见|未出现|不伴|并无|无|非)?(?:任何|相关|上述|该|此类|明显)?/,
      "",
    )
    .replace(/^(?:伴有|伴|出现|有|见|症见|表现为)/, "")
    .split(/(?:提示|支持|反映|说明|考虑|符合|可见于|为.+依据)/)[0]
    .replace(/(?:明确|本次|目前|当前|已经|现)/g, "")
    .replace(/[（）()【】\[\]：:；;，,。.!！?？、\s]+/g, "");
}

function genericPolarityConflictTerm(value: string, clinicalContext: string): string | undefined {
  if (!value.trim() || !clinicalContext.trim()) return undefined;
  const affirmedRecordLiterals = recordClauses(clinicalContext)
    .filter((clause) => !isNegatedClinicalClause(clause))
    .map(normalizedPolarityLiteral)
    .filter((literal) => literal.length >= 2);
  const negatedRecordLiterals = recordClauses(clinicalContext)
    .filter(isNegatedClinicalClause)
    .map(normalizedPolarityLiteral)
    .filter((literal) => literal.length >= 2);

  for (const clause of clinicalClauses(value)) {
    if (isNegatedClinicalClause(clause)) continue;
    const literal = normalizedPolarityLiteral(clause);
    if (
      literal.length < 2 ||
      /^(?:异常|正常|不适|症状|表现|阳性|疼痛|病史|体征)$/.test(literal)
    ) continue;
    const negated = negatedRecordLiterals.find((recordLiteral) => recordLiteral.includes(literal));
    if (!negated) continue;
    // “头痛2个月；否认突发最剧烈头痛”这类记录同时有一般症状阳性和危险亚型阴性。
    // 只要病历另有同一逐字事实的阳性落点，就不把它误判成极性冲突。
    if (affirmedRecordLiterals.some((recordLiteral) => recordLiteral.includes(literal))) continue;
    return literal;
  }
  return undefined;
}

function isGenericPatientEvidencePolarityAligned(value: string, clinicalContext: string): boolean {
  return !genericPolarityConflictTerm(value, clinicalContext);
}

function hasLiteralFactSupport(value: string, clinicalContext: string, requireSameClause: boolean): boolean {
  const contexts = requireSameClause ? clinicalContext.split(/[。；;\n]+/) : [clinicalContext];
  const factClauses = clinicalClauses(value)
    .map(normalizedFactSupportText)
    .filter((item) => item.length >= 2);
  if (factClauses.length === 0) return false;
  return factClauses.every((factText) => contexts.some((clause) => normalizedFactSupportText(clause).includes(factText)));
}

function unrecognizedFactResidue(
  value: string,
  groups: readonly RegExp[],
  concepts: readonly GroundedFactConcept[],
): string {
  let residue = value;
  for (const pattern of groups) {
    residue = residue.replace(new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`), "");
  }
  for (const concept of concepts) {
    residue = residue.replace(
      new RegExp(concept.surface.source, concept.surface.flags.includes("g") ? concept.surface.flags : `${concept.surface.flags}g`),
      "",
    );
  }
  return normalizedFactSupportText(
    residue.replace(/(?:患者|本次|当前|目前|症见|表现为|伴有|伴|并有|以及|及|和|与|、)/g, "")
      // 时间/频度/程度副词与症状本体在病历里常分属两个子句（「下腹部发热」…「多在下午3时后
      // 出现」），模型引用时几乎必然重组成「下午3时后下腹部发热」。重组不产生新的临床断言，
      // 把这些修饰词算进「未识别残留」会让发热类病历稳定触发 *_literal、修复同码不收敛
      //（实测网络医案 10/31「内伤发热」连中 4 轮同码、整页作废）。症状本体仍须逐项接地。
      .replace(/(?:凌晨|清晨|晨起|上午|中午|下午|午后|傍晚|夜间|夜晚|入夜|睡前|饭前|饭后|餐后|空腹|活动后|劳累后|受凉后|生气后|情绪激动后|经期|经前|经后|多在|每于|每逢|每天|每日|每次|时后|时许|左右|约|反复|阵发性|阵发|间断|持续|长期|偶有|偶发|时有|时作|常|易|加重|减轻|明显|轻度|中度|重度|不定时|[0-9０-９一二三四五六七八九十]+[时点日天周月年度℃]+)/g, ""),
  );
}

function ungroundedPatientFactReason(reasoning: M03ReasoningLike, clinicalContext: string): string | undefined {
  if (!clinicalContext) return undefined;
  for (const [chainIndex, item] of (reasoning.pathogenesis?.chain || []).entries()) {
    for (const [factIndex, fact] of [item.patientFact, item.syndromeEvidence].entries()) {
      if (typeof fact !== "string") continue;
      const matchedGroups = GROUNDED_FACT_GROUPS.filter((pattern) => pattern.test(fact));
      const matchedConcepts = groundedFactConceptsForText(fact);
      const genericConflict = genericPolarityConflictTerm(fact, clinicalContext);
      const groupMismatch = matchedGroups.some((pattern) => {
        const concept = groundedFactConceptForGroup(pattern);
        const factPattern = concept ? concept.surface : pattern;
        const factAffirmed = hasAffirmedClinicalTerm(fact, factPattern);
        const factNegated = hasNegatedClinicalTerm(fact, factPattern);
        const contextAffirms = concept ? contextAffirmsGroundedConcept(clinicalContext, concept) : contextAffirmsTerm(clinicalContext, pattern);
        const contextNegates = concept ? contextNegatesGroundedConcept(clinicalContext, concept) : contextNegatesTerm(clinicalContext, pattern);
        return (factAffirmed && !contextAffirms) || (factNegated && !contextNegates);
      });
      // Concepts matched only through their canonical surface (发烧/胃脘痛/上腹隐痛) take the same
      // polarity path as their base group instead of falling through to the literal check.
      const conceptMismatch = matchedConcepts.some((concept) => {
        if (matchedGroups.includes(concept.group)) return false;
        const factAffirmed = hasAffirmedClinicalTerm(fact, concept.surface);
        const factNegated = hasNegatedClinicalTerm(fact, concept.surface);
        return (factAffirmed && !contextAffirmsGroundedConcept(clinicalContext, concept)) ||
          (factNegated && !contextNegatesGroundedConcept(clinicalContext, concept));
      });
      if (groupMismatch || conceptMismatch || genericConflict) return `patient_fact_ungrounded_${chainIndex}_${factIndex}_polarity`;
      // Validate every sub-clause, including syndromeEvidence. A known symptom in one part of the
      // field cannot grant source authority to an unrelated invented symptom in the same string.
      if (
        !hasLiteralFactSupport(fact, clinicalContext, false) &&
        (
          matchedGroups.length === 0 && matchedConcepts.length === 0 ||
          unrecognizedFactResidue(fact, matchedGroups, matchedConcepts).length >= 2
        )
      ) {
        return `patient_fact_ungrounded_${chainIndex}_${factIndex}_literal`;
      }
    }
  }
  return undefined;
}

// Read-only companion to ungroundedPatientFactReason: names the specific negated/ungrounded term that
// tripped the polarity check so the retry can tell the model exactly what to remove. This never changes
// a rejection decision — it only turns an opaque reason code into an actionable correction.
export function describeM03GroundingConflict(reasoning: M03ReasoningLike, clinicalContext: string): string | undefined {
  if (!clinicalContext) return undefined;
  for (const [chainIndex, item] of (reasoning.pathogenesis?.chain || []).entries()) {
    const nodeId = typeof item.nodeId === "string" && item.nodeId.trim() ? item.nodeId.trim() : `第${chainIndex + 1}条`;
    for (const [factIndex, fact] of [item.patientFact, item.syndromeEvidence].entries()) {
      if (typeof fact !== "string") continue;
      const field = factIndex === 0 ? "patientFact" : "syndromeEvidence";
      for (const pattern of GROUNDED_FACT_GROUPS.filter((p) => p.test(fact))) {
        const concept = groundedFactConceptForGroup(pattern);
        const factPattern = concept ? concept.surface : pattern;
        const term = fact.match(factPattern)?.[0] || "该症状";
        const contextAffirms = concept ? contextAffirmsGroundedConcept(clinicalContext, concept) : contextAffirmsTerm(clinicalContext, pattern);
        const contextNegates = concept ? contextNegatesGroundedConcept(clinicalContext, concept) : contextNegatesTerm(clinicalContext, pattern);
        if (hasAffirmedClinicalTerm(fact, factPattern) && !contextAffirms) {
          return `病机链 ${nodeId} 的 ${field} 写入了病历并未阳性记录、甚至已明确否认的“${term}”。请删除该词，或改为病历中实际记录且极性一致的表现；证型典型但本例未记录的表现只能移入 pathogenesis.uncertainties。`;
        }
        if (hasNegatedClinicalTerm(fact, factPattern) && !contextNegates) {
          return `病机链 ${nodeId} 的 ${field} 把“${term}”写成阴性/否认，但病历并未这样记录。请只保留与病历原文极性一致的表述。`;
        }
      }
      // Surface-only concept matches (发烧/胃脘痛/上腹隐痛) get the same conflict description as
      // their canonical group so a rejection never arrives without an actionable correction.
      for (const concept of groundedFactConceptsForText(fact)) {
        if (concept.group.test(fact)) continue;
        const term = fact.match(concept.surface)?.[0] || "该症状";
        if (hasAffirmedClinicalTerm(fact, concept.surface) && !contextAffirmsGroundedConcept(clinicalContext, concept)) {
          return `病机链 ${nodeId} 的 ${field} 写入了病历并未阳性记录、甚至已明确否认的“${term}”。请删除该词，或改为病历中实际记录且极性一致的表现；证型典型但本例未记录的表现只能移入 pathogenesis.uncertainties。`;
        }
        if (hasNegatedClinicalTerm(fact, concept.surface) && !contextNegatesGroundedConcept(clinicalContext, concept)) {
          return `病机链 ${nodeId} 的 ${field} 把“${term}”写成阴性/否认，但病历并未这样记录。请只保留与病历原文极性一致的表述。`;
        }
      }
      const genericConflict = genericPolarityConflictTerm(fact, clinicalContext);
      if (genericConflict) {
        return `病机链 ${nodeId} 的 ${field} 把病历已明确否认的“${genericConflict}”写成了阳性依据。请删除该词，或替换为病历中确有阳性记录且极性一致的患者事实。`;
      }
    }
  }
  return undefined;
}

/**
 * 逐字/概念接地都不成立时，按写法对齐（2026-10-26 第二十一轮）：病历「脉象：弦」与模型「脉弦」、
 * 「腹痛“昨晚才开始”」与「腹痛昨晚才开始」、「三天」与「3天」、「mmHg」与「mmHp」。只接受写法差异
 * （归一化 / 四诊字段紧凑写法 / 拉丁字母单错），逐字命中却被上面判否的不在这里翻案；对上的原文位置
 * 必须与引文同极性，且不是他人、条件或未评估的提及。返回病历原文片段。
 */
function patientFactQuoteAlignment(value: string, clinicalContext: string) {
  const valueNegated = isNegatedClinicalClause(value.trim());
  return alignQuoteToSource(value, clinicalContext, {
    excludedAt: (text, index) => {
      const polarity = recordMentionPolarityAt(text, index);
      if (polarity === "excluded") return true;
      if (valueNegated) return false;
      let clauseStart = index;
      while (clauseStart > 0 && !/[，,。；;\n]/u.test(text[clauseStart - 1])) clauseStart -= 1;
      let clauseEnd = index;
      while (clauseEnd < text.length && !/[，,。；;\n]/u.test(text[clauseEnd])) clauseEnd += 1;
      return polarity === "negated" || isNegatedClinicalClause(text.slice(clauseStart, clauseEnd));
    },
  });
}

function alignedPatientFactQuote(value: string, clinicalContext: string): string | undefined {
  const aligned = patientFactQuoteAlignment(value, clinicalContext);
  return aligned && aligned.status !== "exact" ? aligned.span : undefined;
}

/**
 * 引文本身就是病历原文（或只差写法）时，回填的就是这一小段，不扩成整句（2026-11-08 第三十七轮，甲方 11.05 测评「病机分析」17/17 不通过）。
 * 旧实现先按概念组找「第一处含这个概念的句子」：模型写「恶寒重、发热轻，伴无汗」，回填成主诉「恶寒、发热伴头痛、身痛1天」；
 * 「鼻塞、流清涕、喷嚏、咽痒、咳嗽」回填成整段现病史。三条病位依据被扩成同一句，随后按「依据相同」整条删掉，
 * 剩下一条再按「依据只有1条」降为有界、置信度降为低，并写上「病位…的病历依据有1条」——模型原文三条依据、已确定。
 * 这里先按最小单位对：整条能对上就用整条；否则按句号/分号切开，每段都能对上才用（各段仍是原文）。极性守卫与写法对齐沿用 alignQuoteToSource。
 */
function smallestPatientFactQuote(value: string, clinicalContext: string): string | undefined {
  if (!isGenericPatientEvidencePolarityAligned(value, clinicalContext)) return undefined;
  const segments = value.split(/[。；;\n]+/u).map((item) => item.trim()).filter((item) => item.length >= 2);
  // 整条只在本身是一句（没有句号、分号）时对：两句拼起来的引文按句逐段对，免得一句肯定、一句否认（「…老打嗝；没吐过血」）整条对上后被当成一段肯定引文。
  // 一段对不上时，再按顿号、逗号拆成各项逐项对（「神疲嗜睡、头晕乏力」在病历里中间隔着别的症状）：各项都是原文就用这几项，
  // 不退回整句病历（2026-11-08 第三十七轮：病性依据被扩成整段现病史，甲方 11.05「病机分析」批注机械）。有一项对不上就整段算对不上。
  const alignSegment = (segment: string): string[] | undefined => {
    const aligned = patientFactQuoteAlignment(segment, clinicalContext);
    if (aligned) return [aligned.span];
    const items = segment.split(/[、，,]+/u).map((item) => item.trim()).filter(Boolean);
    if (items.length < 2 || items.some((item) => !/[\u4e00-\u9fff].*[\u4e00-\u9fff]/u.test(item))) return undefined;
    const spans: string[] = [];
    for (const item of items) {
      if (!isGenericPatientEvidencePolarityAligned(item, clinicalContext)) return undefined;
      const itemAligned = patientFactQuoteAlignment(item, clinicalContext);
      if (!itemAligned) return undefined;
      spans.push(itemAligned.span);
    }
    return spans;
  };
  if (segments.length < 2) return alignSegment(value)?.join("；");
  const spans: string[] = [];
  for (const segment of segments) {
    if (!isGenericPatientEvidencePolarityAligned(segment, clinicalContext)) return undefined;
    const aligned = alignSegment(segment);
    if (!aligned) return undefined;
    for (const span of aligned) if (!spans.includes(span)) spans.push(span);
  }
  return spans.join("；");
}

export function patientFactSourceQuote(value: string, clinicalContext: string): string | undefined {
  const smallest = smallestPatientFactQuote(value, clinicalContext);
  if (smallest) return smallest;
  const quote = legacyPatientFactSourceQuote(value, clinicalContext);
  if (quote) return quote;
  if (!isGenericPatientEvidencePolarityAligned(value, clinicalContext)) return undefined;
  return alignedPatientFactQuote(value, clinicalContext);
}

function legacyPatientFactSourceQuote(value: string, clinicalContext: string): string | undefined {
  if (!isGenericPatientEvidencePolarityAligned(value, clinicalContext)) return undefined;
  const approximateSourceQuote = (): string | undefined => {
    const normalizedFact = normalizedFactSupportText(value);
    if (normalizedFact.length < 4) return undefined;
    const factBigrams = new Set(Array.from({ length: normalizedFact.length - 1 }, (_, index) => normalizedFact.slice(index, index + 2)));
    const factNumbers = normalizedFact.match(/\d+(?:\.\d+)?/g) || [];
    const factNegated = isNegatedClinicalClause(value);
    let best: { quote: string; score: number; overlap: number } | undefined;
    for (const sentence of clinicalContext.split(/[。；;\n]+/).map((item) => item.trim()).filter(Boolean)) {
      if (isNegatedClinicalClause(sentence) !== factNegated) continue;
      const normalizedSentence = normalizedFactSupportText(sentence);
      if (factNumbers.some((number) => !normalizedSentence.includes(number))) continue;
      const overlap = [...factBigrams].filter((token) => normalizedSentence.includes(token)).length;
      const score = factBigrams.size > 0 ? overlap / factBigrams.size : 0;
      if (overlap < 3 || score < 0.36) continue;
      if (!best || score > best.score || (score === best.score && overlap > best.overlap)) {
        best = { quote: sentence, score, overlap };
      }
    }
    return best?.quote;
  };
  const matchedGroups = GROUNDED_FACT_GROUPS.filter((pattern) => pattern.test(value));
  const surfaceOnlyConcepts = groundedFactConceptsForText(value).filter((concept) => !matchedGroups.includes(concept.group));
  if (matchedGroups.length === 0 && surfaceOnlyConcepts.length === 0) {
    if (hasLiteralFactSupport(value, clinicalContext, false)) return value.trim();
    return approximateSourceQuote();
  }
  const sourceSentences = clinicalContext.split(/[。；;\n]+/).map((item) => item.trim()).filter(Boolean);
  const selected: string[] = [];
  for (const pattern of matchedGroups) {
    // One chart sentence can legitimately mix polarities, for example "无发热、心悸，盗汗以
    // 入睡后为主". Resolve polarity per clinical concept rather than letting one negated concept
    // turn every other affirmed symptom in the same sentence into a negation.
    const concept = groundedFactConceptForGroup(pattern);
    const factPattern = concept ? concept.surface : pattern;
    const factIsNegated = hasNegatedClinicalTerm(value, factPattern);
    const source = sourceSentences.find((sentence) => {
      if (concept) {
        return factIsNegated
          ? sentenceNegatesGroundedConcept(sentence, concept)
          : sentenceAffirmsGroundedConcept(sentence, concept) && !hasOnlyExcludedMentions(sentence, concept.surface);
      }
      if (!pattern.test(sentence)) return false;
      return factIsNegated
        ? hasNegatedClinicalTerm(sentence, pattern)
        : hasAffirmedClinicalTerm(sentence, pattern) && !hasOnlyExcludedMentions(sentence, pattern);
    });
    if (!source) return approximateSourceQuote();
    if (!selected.includes(source)) selected.push(source);
  }
  // Canonical surface matches without a literal group hit (发烧/胃脘痛/上腹隐痛) quote the same
  // concept's chart sentence so the node is not silently dropped when a canonical match exists.
  for (const concept of surfaceOnlyConcepts) {
    const factIsNegated = hasNegatedClinicalTerm(value, concept.surface);
    const source = sourceSentences.find((sentence) =>
      factIsNegated
        ? sentenceNegatesGroundedConcept(sentence, concept)
        : sentenceAffirmsGroundedConcept(sentence, concept) && !hasOnlyExcludedMentions(sentence, concept.surface));
    if (!source) return approximateSourceQuote();
    if (!selected.includes(source)) selected.push(source);
  }
  return selected.join("；");
}

function isNeutralTongueOnlyFact(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const cleaned = value
    .replace(/(?:舌质?)?淡红/g, "")
    .replace(/苔薄白/g, "")
    .replace(/舌体适中|舌形正常|舌态自然|津液适中/g, "")
    .replace(/(?:患者|舌象|可见|见|为|呈|记录|本次|检查|观察)/g, "")
    .replace(/[（）()【】\[\]：:；;，,。.!！?？、\s]+/g, "");
  return cleaned.length === 0 && /舌淡红|舌质淡红|苔薄白|舌体适中/.test(value);
}

function visibleLabeledValue(content: string, label: string): string {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = content.match(new RegExp(`(?:\\*\\*)?${escaped}(?:\\*\\*)?\\s*[：:]\\s*([^\\n]+)`));
  return match?.[1]?.trim() || "";
}

/**
 * 病历原文里逐字出现的「药名 + 数量」是患者事实的引述，不是系统给出的剂量（2026-10-13）。
 * 「每日饮白酒3两」「自服甘草10g」被模型引进支持依据时，原实现一律按剂量级内容判 T1：酒、醋、蜂蜜、姜、
 * 葱这些生活里的东西都是收载药名。实测一例饮酒史触发 3 轮 qwen3.8-max 修复、144 秒后仍退回占位。
 * patientFact 一栏早有同样的豁免，这里把判据落到内容上：别的栏引述同一句原文也一样。
 */
function containsKnownHerbDose(value: string, sourceText = ""): boolean {
  const normalizedValue = value.normalize("NFKC");
  const compactSource = sourceText ? sourceText.normalize("NFKC").replace(/\s+/g, "") : "";
  const chineseNumber = String.raw`[零〇一二两三四五六七八九十百半]+(?:点[零〇一二两三四五六七八九十]+)?`;
  const numericDose = String.raw`(?:\d+(?:\.\d+)?|${chineseNumber})(?:余|多)?`;
  const dosePattern = new RegExp(`${numericDose}(?:\\s*(?:[-—~～至到±]|\\.{2,})\\s*${numericDose})?\\s*(?:mg|g|毫克|克|钱|两)(?!\\s*[\\/／]\\s*(?:L|升))`, "gi");
  for (const match of normalizedValue.matchAll(dosePattern)) {
    const doseStart = match.index ?? 0;
    const windowStart = Math.max(0, doseStart - 24);
    const before = normalizedValue.slice(windowStart, doseStart)
      .replace(/(?:(?:各|约|用量|剂量(?:为)?|每味|取|使用)\s*)+$/g, "")
      .replace(/[（(【\[][^）)】\]]{0,16}[）)】\]]\s*$/g, "")
      .replace(/[\s，,。；;：:、（）()【】\[\]]+$/g, "");
    for (let length = 1; length <= Math.min(8, before.length); length += 1) {
      if (!isKnownTcmHerbName(before.slice(-length))) continue;
      // before 只在尾部被裁剪，所以药名在原串里的起点可以直接算出来。
      const quotedSpan = normalizedValue
        .slice(windowStart + before.length - length, doseStart + match[0].length)
        .replace(/\s+/g, "");
      if (compactSource && compactSource.includes(quotedSpan)) break;
      // 转述而非逐字引述（2026-10-19）：病历「以饮用白酒为主，平均5两／日」被写成「每日饮白酒约5两」，
      // 逐字比对不成立，「酒 + 5两」被当成剂量级内容，三轮修复后 M03 退回占位（验收集 M-MTCMB-21，160 秒）。
      // 病历同一句里同时写着这味药名和这个数量，就是在转述病历事实。
      const herbName = before.slice(-length);
      const doseLiteral = match[0].replace(/\s+/g, "");
      if (compactSource && compactSource.split(/[。；;\n]+/).some((sentence) => sentence.includes(herbName) && sentence.includes(doseLiteral))) break;
      return true;
    }
  }
  return false;
}

const M03_REGIMEN_INSTRUCTION =
  /(?:每日|每天|一日|日服)\s*(?:\d+|[一二两三四五六七八九十半]+)\s*剂|(?:连服\s*)?(?:\d+|[一二两三四五六七八九十半]+)\s*剂(?:后|内|分|，|,|。|；|;|$)|水煎(?:服)?|煎煮(?:\d+|[一二两三四五六七八九十]+)?次|早晚分服|分[一二两三四五六七八九十2]\s*次服/;

export function m03DoseLevelInstructionFindings(
  value: unknown,
  key = "",
  path = "$",
  /** 本次病历原文；其中逐字出现的「药名 + 数量」按引述处理，不算剂量级内容。 */
  sourceText = "",
): Array<{ path: string; kind: "herb_dose" | "regimen" }> {
  if (key === "patientFact" || key === "source" || key === "contractSignature") return [];
  if (typeof value === "string") {
    const findings: Array<{ path: string; kind: "herb_dose" | "regimen" }> = [];
    if (containsKnownHerbDose(value, sourceText)) findings.push({ path, kind: "herb_dose" });
    // 病历自己写的旧处方（「每日1剂」「水煎服」）模型照引不是开方（第三十三轮：公开病历 2/50 因此修复三轮、160 秒后落占位页）。
    const regimen = value.normalize("NFKC").match(M03_REGIMEN_INSTRUCTION)?.[0];
    if (regimen && !(sourceText && sourceText.normalize("NFKC").replace(/\s+/gu, "").includes(regimen.replace(/\s+/gu, "").replace(/[，,。；;]$/u, "")))) findings.push({ path, kind: "regimen" });
    return findings;
  }
  if (Array.isArray(value)) {
    return value.flatMap((item, index) =>
      m03DoseLevelInstructionFindings(item, key, `${path}[${index}]`, sourceText));
  }
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([childKey, child]) =>
    m03DoseLevelInstructionFindings(child, childKey, `${path}.${childKey}`, sourceText));
}

function m03ContainsDoseLevelInstruction(value: unknown, sourceText = ""): boolean {
  return m03DoseLevelInstructionFindings(value, "", "$", sourceText).length > 0;
}

type ClinicalResolutionValue = "resolved" | "bounded" | "unresolved";

function clinicalResolution(value: unknown): ClinicalResolutionValue | undefined {
  return value === "resolved" || value === "bounded" || value === "unresolved" ? value : undefined;
}

function nonEmptyStringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.flatMap((item) => typeof item === "string" && item.trim() ? [item.trim()] : [])
    : [];
}

function hasResolutionReason(value: unknown): boolean {
  return typeof value === "string" && value.trim().length >= 4;
}

const TCM_ONLY_WESTERN_SUPPORT = new RegExp(
  `(?:舌(?:象|质|体|红|淡|紫|暗)|苔(?:薄|厚|白|黄|腻|燥|润)|脉象|脉(?:${PULSE_QUALITY_PATTERN_SOURCE})|证候|证型|病机|治则|治法)`,
);
const HISTORICAL_SUPPORT = /(?:既往|曾经|多年病史|[^。；]{1,16}病史(?:$|[，,；;])|病史\d|术后|后遗症|恢复期|已缓解|已治愈|无新发|未再发|目前稳定|当前稳定)/;

// A multi-year duration without any current-episode cue is background history (2型糖尿病10年、
// 高血压5年余), not evidence of the current episode. A current cue (本次/加重/持续/仍…) keeps the
// entry discriminating.
const YEARS_DURATION_HISTORY = /(?:\d+(?:\.\d+)?|[一二两三四五六七八九十半数几]+)\s*年(?:余|多)?(?:的)?(?:病史)?$/;
const CURRENT_EPISODE_CUE = /(?:本次|本轮|当前|目前|现在|今日|今天|今晨|今早|昨夜|昨晚|昨日|昨天|新发|再发|复发|又发|又有|加重|加剧|持续|仍|还在|以来)/;

function isHistoricalWesternSupportFact(value: string): boolean {
  const fact = value.trim();
  if (!fact) return false;
  if (HISTORICAL_SUPPORT.test(fact)) return true;
  return YEARS_DURATION_HISTORY.test(fact) && !CURRENT_EPISODE_CUE.test(fact);
}

const DEMOGRAPHIC_STATUS_WORD = /(?:汉族|回族|已婚|未婚|离异|丧偶|退休(?:人员|职工)?|职员|工人|农民|教师|学生|干部|个体户|无业(?:人员)?)/;
const DEMOGRAPHIC_CUE = /\d{1,3}\s*岁|年龄|男性?|女性?|职业|民族|婚姻|汉族|已婚|未婚|退休/;

// Pure demographics (age/sex/occupation/marital status), alone or combined, never discriminate a
// western diagnosis. The anchored legacy single-item forms are kept as a fast path.
function isDemographicWesternSupportFact(value: string): boolean {
  const fact = value.trim();
  if (!fact) return false;
  if (/^(?:患者)?(?:男|女|男性|女性|\d{1,3}岁|年龄\d{1,3}岁|职业[^。；]{1,30})$/.test(fact)) return true;
  if (!DEMOGRAPHIC_CUE.test(fact)) return false;
  const residual = fact
    .replace(/(?:患者|病人|一般情况|基本信息|人口学(?:资料|信息)?)\s*[:：]?/g, "")
    .replace(/年龄\s*[:：]?\s*\d{1,3}\s*岁?/g, "")
    .replace(/\d{1,3}\s*岁/g, "")
    .replace(/(?:职业|民族|婚姻(?:状况)?)\s*[:：]?\s*[一-龥]{1,8}/g, "")
    .replace(new RegExp(DEMOGRAPHIC_STATUS_WORD.source, "g"), "")
    .replace(/(?<![一-龥])(?:男|女)性?(?![一-龥])/g, "")
    .replace(/[\s，,、；;。.:："'（）()【】\[\]{}]+/g, "");
  return residual.length === 0;
}

type VitalMeasurement = { kind: "temperature" | "blood_pressure" | "heart_rate" | "respiratory_rate" | "spo2"; abnormal: boolean };

function vitalMeasurements(value: string): VitalMeasurement[] {
  const normalized = value.normalize("NFKC");
  const measurements: VitalMeasurement[] = [];
  for (const match of normalized.matchAll(BLOOD_PRESSURE_MEASUREMENT)) {
    const systolic = Number.parseInt(match[1] || match[3] || "", 10);
    const diastolic = Number.parseInt(match[2] || match[4] || "", 10);
    if (!Number.isFinite(systolic) || !Number.isFinite(diastolic) || systolic <= diastolic) continue;
    measurements.push({ kind: "blood_pressure", abnormal: !(systolic >= 90 && systolic <= 139 && diastolic >= 60 && diastolic <= 89) });
  }
  for (const match of normalized.matchAll(TEMPERATURE_MEASUREMENT)) {
    const temperature = Number.parseFloat(match[1] || match[2] || match[3] || "");
    if (!Number.isFinite(temperature) || temperature < 34 || temperature > 43) continue;
    // A temperature at or above the fever threshold is discriminating evidence, never padding.
    measurements.push({ kind: "temperature", abnormal: !(temperature >= 35 && temperature < FEVER_TEMPERATURE_CELSIUS) });
  }
  for (const match of normalized.matchAll(HEART_RATE_MEASUREMENT)) {
    const rate = Number.parseInt(match[1] || match[2] || "", 10);
    if (!Number.isFinite(rate) || rate < 30 || rate > 220) continue;
    measurements.push({ kind: "heart_rate", abnormal: !(rate >= 60 && rate <= 119) });
  }
  for (const match of normalized.matchAll(RESPIRATORY_RATE_MEASUREMENT)) {
    const rate = Number.parseInt(match[1] || match[2] || "", 10);
    if (!Number.isFinite(rate) || rate < 5 || rate > 40) continue;
    measurements.push({ kind: "respiratory_rate", abnormal: !(rate >= 12 && rate <= 24) });
  }
  for (const match of normalized.matchAll(SPO2_MEASUREMENT)) {
    const saturation = Number.parseInt(match[1] || "", 10);
    if (!Number.isFinite(saturation) || saturation < 50 || saturation > 100) continue;
    measurements.push({ kind: "spo2", abnormal: saturation < 95 });
  }
  return measurements;
}

function vitalMeasurementResidual(value: string): string {
  return value.normalize("NFKC")
    .replace(BLOOD_PRESSURE_MEASUREMENT, " ")
    .replace(TEMPERATURE_MEASUREMENT, " ")
    .replace(HEART_RATE_MEASUREMENT, " ")
    .replace(RESPIRATORY_RATE_MEASUREMENT, " ")
    .replace(SPO2_MEASUREMENT, " ")
    .replace(/(?:生命体征|一般情况|体温|血压|心率|脉搏|呼吸|血氧饱和度|血氧|氧饱和度)/g, "")
    .replace(/\b(?:HR|RR|BP|SpO2|SaO2|T|P|R)\b/gi, "")
    .replace(/(?:mm\s*Hg|毫米汞柱|℃|°C|度|次\s*[\/／]?\s*分|次|bpm|%)/gi, "")
    .replace(/[\s，,、；;。.:："'（）()【】\[\]{}]+/g, "");
}

// A fact made only of in-range vital-sign measurements (labeled or serialized, single or combined)
// is padding, not diagnostic support. Any abnormal measurement (BP 200/120, SpO2 90%, T ≥37.2℃) or
// any residual clinical content keeps the fact discriminating.
function isNormalVitalWesternSupportFact(value: string): boolean {
  const fact = value.trim();
  if (!fact) return false;
  if (/^(?:患者)?(?:生命体征|一般情况)(?:平稳|正常|无异常)$/.test(fact)) return true;
  const measurements = vitalMeasurements(fact);
  if (measurements.length === 0) return false;
  if (vitalMeasurementResidual(fact).length > 0) return false;
  return measurements.every((measurement) => !measurement.abnormal);
}

// ── 就诊经过 / 病史叙述句（2026-08-04）──────────────────────────────────────
//
// 甲方连续两轮写着「西医诊断下面仍复述主诉、现病史——诊断卡片里塞病史罗列，而非诊断依据」。
// 根因不在渲染层：本谓词是「什么可以充当西医诊断依据」的**唯一判据**，
// diagnosis-visible-summary.ts 的确定性病历投影（documentedSymptomFieldFacts / groundStructured-
// PatientFacts）三处调用它来决定往 supportingFacts 里写什么。它此前只排除了三类——中医四诊、
// 人口学、正常生命体征——**没有「就诊经过」这一类**，于是「未正规诊治」「故来就诊」
// 「于当地医院门诊就诊完善相关检查」这种纯病史叙述照单全收，医生看到的就是一段现病史。
//
// 判据是**结构性**的而非临床词表：一条依据在剥掉就诊过程叙述后若不再剩下任何临床内容，
// 它讲的就是「病人怎么来的」，不是「凭什么这么诊断」。与既有 isDemographicWesternSupportFact
// 的残余量判据同构。诊疗反应（自服某药后缓解/无效）**不属于**本类——那是有鉴别力的证据，
// 因此保留药名与疗效词后仍有残余，不会被判为就诊经过。
const CARE_PROCESS_NARRATIVE_SOURCE = [
  "(?:未|没有|尚未|暂未)?(?:正规|系统|规范|正式)?(?:诊治|就诊|就医|随诊|复诊|初诊|来诊|门诊|急诊|住院|出院|转诊|复查)",
  "(?:遂|故|特|现|今)?(?:来|至|到|往)(?:我处|我科|我院|门诊|院|诊)",
  "(?:于|在)?[^，,。；;]{0,12}(?:医院|门诊|诊所|卫生院|急诊|科)",
  "(?:为(?:求|进一步)|要求)[^，,。；;]{0,12}(?:治疗|诊治|诊疗|就诊)",
  "(?:建议|嘱)[^，,。；;]{0,10}(?:就诊|就医|转诊|专科|复查)",
  "(?:完善)?(?:相关)?检查(?:后)?",
  "(?:未见(?:明显)?异常|未见报告|具体不详|结果不详|未见明显异常)",
].join("|");
const CARE_PROCESS_NARRATIVE = new RegExp(CARE_PROCESS_NARRATIVE_SOURCE);
const CARE_PROCESS_NARRATIVE_GLOBAL = new RegExp(CARE_PROCESS_NARRATIVE_SOURCE, "g");

// 就诊过程之外仍属叙述框架的连接成分：主语、时间状语与「发病以来」这类过渡语。
// 单独剥掉它们不会消灭任何临床发现，只会让「纯叙述句」的残余归零。
const NARRATIVE_FRAME = new RegExp([
  "(?:患者|病人|家属|其|本人|及其|以及|同时)",
  "(?:\\d+(?:\\.\\d+)?|[一二两三四五六七八九十半数几]+)\\s*\\+?\\s*(?:余)?(?:天|日|周|月|年|小时|分钟)(?:前|余前)?",
  "(?:发病|起病|病程)(?:以来|后|至今)?",
  // 「故来就诊」这类分句剥掉就诊词后只剩「故来」：趋向动词本身不携带任何临床内容，
  // 与主语、时间状语同属叙述框架。只在已命中就诊经过的句子内部剥离，不影响其它文本。
  "(?:因|由于|自觉|自诉|诉|遂|故|现|今|近|其后|之后|后|自行|治疗|来|至|往)",
].join("|"), "g");

/**
 * 纯就诊经过叙述：剥掉就诊过程与叙述框架后不再剩下任何临床内容。
 *
 * 本判据刻意只覆盖「病人怎么来的」这一类整句，不试图判断句子里的症状够不够有鉴别力——
 * 凡剥离后仍剩下症状、体征、数值、药名或疗效的句子一律保留为有效依据。这样它在结构上
 * **不可能**删掉一条真实临床发现，代价是「主诉复述」这类仍带症状词的句子由展示层的
 * 主诉去重负责（prioritizeWesternEvidenceForDisplay），两层各管一类，边界清楚。
 */
function isCareProcessNarrativeFact(value: string): boolean {
  const fact = value.trim();
  if (!fact) return false;
  if (!CARE_PROCESS_NARRATIVE.test(fact)) return false;
  const residual = fact
    .replace(CARE_PROCESS_NARRATIVE_GLOBAL, "")
    .replace(NARRATIVE_FRAME, "")
    .replace(/[\s，,、；;。.:："'“”‘’（）()【】\[\]{}0-9a-zA-Z+\-/]+/g, "");
  return residual.length === 0;
}

/**
 * 就诊经过分句的剥离（整句判据的分句形态）。
 *
 * 上面那条整句判据只能处理「整条依据都是就诊经过」的形态。实测甲方原始病例（产后血虚头痛）
 * 里最刺眼的一条是**混合句**：
 *   「发病后因患者自觉症状不重，未正规诊治，现患者觉头痛症状较前加重，故来就诊」
 * 四个分句里两个是就诊经过（未正规诊治 / 故来就诊），两个是临床内容（症状不重 / 较前加重）。
 * 整句判据看到残余非空就整条放行，于是医生在「支持依据」里读到的仍然是一段现病史叙述。
 *
 * 因此按分句处理：**只在该条依据里确实存在纯就诊经过分句时**才拆，把纯就诊经过的分句丢掉，
 * 其余分句各自作为一条依据返回。这样做的两个必要性质：
 *  · 每个返回值仍是病历原文的**连续子串**，逐字可回溯不被破坏（这也是不能"剥掉中间分句再拼接"
 *    的原因——拼接结果不是原文里出现过的任何一段）；
 *  · 不含就诊经过分句的依据原样返回，拆分不会波及正常依据的粒度。
 */
export function discriminatingWesternSupportClauses(value: string): string[] {
  const fact = (value || "").trim();
  if (!fact) return [];
  const clauses = fact.split(/[，,、；;。]+/).map((clause) => clause.trim()).filter(Boolean);
  const containsExcludedClause = clauses.some((clause) =>
    isCareProcessNarrativeFact(clause) || isGenericNormalWesternClause(clause));
  if (clauses.length <= 1) return containsExcludedClause ? [] : [fact];
  if (!containsExcludedClause) return [fact];
  const kept = clauses.filter((clause) =>
    !isCareProcessNarrativeFact(clause) && !isGenericNormalWesternClause(clause));
  // 混合句只剥离纯就诊经过与一般状态分句，保留同一句中的真实症状原文。
  return kept.length === clauses.length ? [fact] : kept;
}

function isGenericNormalWesternClause(value: string): boolean {
  return /^(?:精神(?:状态)?(?:尚可|可|正常)|饮食(?:尚可|可|正常)|精神饮食尚可|纳(?:食)?可|纳眠可|二便(?:调|尚调|正常)|大小便正常)$/.test(value.trim());
}

export function isNondiscriminatingWesternSupportingFact(value: string): boolean {
  const fact = value.trim();
  const genericNormalClauses = fact.split(/[，,、；;。]+/).map((item) => item.trim()).filter(Boolean);
  const genericNormalStatus = genericNormalClauses.length > 0 && genericNormalClauses.every(isGenericNormalWesternClause);
  return TCM_ONLY_WESTERN_SUPPORT.test(fact) ||
    isDemographicWesternSupportFact(fact) ||
    isNormalVitalWesternSupportFact(fact) ||
    isCareProcessNarrativeFact(fact) ||
    genericNormalStatus;
}

/**
 * Apply the same per-fact polarity boundary used by the final M03 contract. Deterministic
 * patient-record projection calls this before it writes western supportingFacts, so a server-side
 * normalization pass cannot reintroduce a symptom that the chart explicitly negates.
 */
export function isWesternSupportingFactPolarityAligned(value: string, clinicalContext: string): boolean {
  const fact = value.trim();
  if (!fact) return false;
  if (!clinicalContext) return true;
  const groupConflict = GROUNDED_FACT_GROUPS.some((pattern) => {
    const concept = groundedFactConceptForGroup(pattern);
    const factPattern = concept ? concept.surface : pattern;
    if (!factPattern.test(fact)) return false;
    if (!hasAffirmedClinicalTerm(fact, factPattern)) return false;
    const contextAffirms = concept
      ? contextAffirmsGroundedConcept(clinicalContext, concept)
      : contextAffirmsTerm(clinicalContext, pattern);
    const contextNegates = concept
      ? contextNegatesGroundedConcept(clinicalContext, concept)
      : contextNegatesTerm(clinicalContext, pattern);
    // A chart can affirm a general symptom while explicitly denying a dangerous subtype, e.g.
    // “头痛2个月；否认突发最剧烈头痛”. That is not a polarity contradiction: the first clause
    // remains valid support and the second is rule-out context. Reject only when the record has
    // negated the concept without any affirmed occurrence.
    return contextNegates && !contextAffirms;
  });
  if (groupConflict || !isGenericPatientEvidencePolarityAligned(fact, clinicalContext)) return false;
  return !groundedFactConceptsForText(fact).some((concept) =>
    !concept.group.test(fact) &&
    hasAffirmedClinicalTerm(fact, concept.surface) &&
    contextNegatesGroundedConcept(clinicalContext, concept) &&
    !contextAffirmsGroundedConcept(clinicalContext, concept));
}

function m03WesternSupportIssue(reasoning: M03ReasoningLike, clinicalContext: string): string | undefined {
  const rawFacts = reasoning.westernDiagnosis?.primary?.supportingFacts;
  const facts = Array.isArray(rawFacts)
    ? rawFacts.filter((item): item is string => typeof item === "string" && Boolean(item.trim())).map((item) => item.trim())
    : [];
  if (facts.length === 0) return "western_support_empty";
  if (facts.some((fact) => TCM_ONLY_WESTERN_SUPPORT.test(fact))) return "western_support_tcm_pollution";
  if (facts.some((fact) => isDemographicWesternSupportFact(fact))) return "western_support_demographic_padding";
  if (facts.some((fact) => isNormalVitalWesternSupportFact(fact))) return "western_support_normal_vital_padding";
  // Excluded categories (TCM findings, demographics, normal-range vitals) never count as
  // discriminating evidence, so they cannot dilute a background-only fact list past the
  // historical_only gate.
  const discriminating = facts.filter((fact) => !isNondiscriminatingWesternSupportingFact(fact));
  if (discriminating.length === 0) return "western_support_nondiscriminating";
  if (discriminating.every((fact) => isHistoricalWesternSupportFact(fact) || isNegatedClinicalClause(fact))) {
    return "western_support_historical_only";
  }
  if (clinicalContext && facts.some((fact) => !isWesternSupportingFactPolarityAligned(fact, clinicalContext))) {
    return "western_support_polarity_mismatch";
  }
  return undefined;
}

// Read-only companion to m03WesternSupportIssue. Keep the hard rejection intact, but identify the
// exact supporting fact and term whose polarity conflicts with the chart so the bounded LLM repair
// can remove that hallucination instead of repeating it from an opaque reason code.
export function describeM03WesternSupportConflict(reasoning: M03ReasoningLike, clinicalContext: string): string | undefined {
  if (!clinicalContext) return undefined;
  const rawFacts = reasoning.westernDiagnosis?.primary?.supportingFacts;
  const facts = Array.isArray(rawFacts)
    ? rawFacts.filter((item): item is string => typeof item === "string" && Boolean(item.trim())).map((item) => item.trim())
    : [];
  for (const fact of facts) {
    for (const pattern of GROUNDED_FACT_GROUPS.filter((candidate) => candidate.test(fact))) {
      const concept = groundedFactConceptForGroup(pattern);
      const factPattern = concept ? concept.surface : pattern;
      if (!hasAffirmedClinicalTerm(fact, factPattern)) continue;
      const conflict = concept ? contextNegatesGroundedConcept(clinicalContext, concept) : contextNegatesTerm(clinicalContext, pattern);
      if (!conflict) continue;
      const term = fact.match(factPattern)?.[0] || "该表现";
      return `westernDiagnosis.primary.supportingFacts 中的“${fact}”把病历已明确否认的“${term}”写成了阳性依据。请删除这条依据，或替换为病历当前语境中确有阳性记录、且能支持本次工作诊断的事实；不得把阴性事实反写成阳性。`;
    }
    for (const concept of groundedFactConceptsForText(fact)) {
      if (concept.group.test(fact)) continue;
      if (!hasAffirmedClinicalTerm(fact, concept.surface) || !contextNegatesGroundedConcept(clinicalContext, concept)) continue;
      const term = fact.match(concept.surface)?.[0] || "该表现";
      return `westernDiagnosis.primary.supportingFacts 中的“${fact}”把病历已明确否认的“${term}”写成了阳性依据。请删除这条依据，或替换为病历当前语境中确有阳性记录、且能支持本次工作诊断的事实；不得把阴性事实反写成阳性。`;
    }
    const genericConflict = genericPolarityConflictTerm(fact, clinicalContext);
    if (genericConflict) {
      return `westernDiagnosis.primary.supportingFacts 中的“${fact}”把病历已明确否认的“${genericConflict}”写成了阳性依据。请删除这条依据，或替换为病历当前语境中确有阳性记录、且能支持本次工作诊断的事实；不得把阴性事实反写成阳性。`;
    }
  }
  return undefined;
}

/**
 * 已记录且会改变方证方向的鉴别点，必须同时进入主证依据、辨证推理和病机链。
 * 甲方风寒表实病例在 a816e78 中只写「发热阳性」也被跨模型复核 accepted，漏掉无汗与脉浮紧；
 * 这两项恰是麻黄汤/桂枝汤以及表实/表虚的分水岭，不能只留在原始病历里。
 */
export function m03KeySyndromeDiscriminatorIssue(
  reasoning: M03ReasoningLike | null | undefined,
  clinicalContext: string,
): "chain_key_discriminator_missing" | undefined {
  if (!reasoning || !clinicalContext) return undefined;
  const basisItems = nonEmptyStringList(reasoning.overview?.primarySyndromeBasis);
  const basisSweating = basisItems.flatMap((item) => item.match(/无汗|自汗/g) || []);
  if (basisSweating.some((term) => !(reasoning.pathogenesis?.chain || []).some((item) =>
    [item.patientFact, item.syndromeEvidence].some((value) => typeof value === "string" && value.includes(term))))) {
    return "chain_key_discriminator_missing";
  }
  const syndrome = String(reasoning.overview?.primarySyndrome || "");
  if (!/(?:风寒(?:束表|犯表|袭表)|太阳伤寒)/.test(syndrome)) return undefined;
  const required: RegExp[] = [];
  if (contextRecordsNoSweat(clinicalContext)) required.push(/无汗/);
  else if (contextAffirmsTerm(clinicalContext, /自汗|汗出/)) required.push(/自汗|汗出/);
  if (contextAffirmsTerm(clinicalContext, /脉(?:象[:：]?)?浮紧|脉浮而紧/)) {
    required.push(/脉(?:象[:：]?)?浮紧|脉浮而紧/);
  }
  if (required.length === 0) return undefined;
  const basis = basisItems.join("；");
  const rationale = String(reasoning.overview?.tcmDiagnosticRationale || "");
  const chain = (reasoning.pathogenesis?.chain || [])
    .flatMap((item) => [item.patientFact, item.syndromeEvidence])
    .filter((value): value is string => typeof value === "string")
    .join("；");
  return required.every((pattern) => pattern.test(basis) && pattern.test(rationale) && pattern.test(chain))
    ? undefined
    : "chain_key_discriminator_missing";
}

function contextRecordsNoSweat(value: string): boolean {
  return value.split(/[。；;\n]+/).some((clause) =>
    /无汗/.test(clause) && !/(?:否认|不伴|未见|未诉|并无|没有)\s*无汗/.test(clause));
}

/**
 * 把病历中逐字存在、且会改变表实/表虚方向的鉴别点投影到模型已经形成的风寒表证结构中。
 *
 * 这不是服务端补诊断：主证名、病机和治法一字不改，只把「无汗/自汗、脉浮紧」这些原始事实
 * 补进三个证据出口。线上两轮定向模型修复仍连续漏填同一事实时，继续依赖第三轮模型只会把
 * 可用病例降级成空结果；确定性投影让合同核对的是同一份病历事实，并保持未记录即绝不追加。
 */
export function projectM03KeySyndromeDiscriminators<T extends M03ReasoningLike>(
  reasoning: T,
  clinicalContext: string,
): T {
  if (!rewriteAllowed("sc.discriminators") || !reasoning || !clinicalContext) return reasoning;
  // 主证依据里写了无汗/自汗、病机链里却没有（任何证型都查的那一支）：把依据里的那一条原样补进病机链的证据
  //（2026-10-13）。此前这一支没有确定性投影，只能靠模型修复——合成集 S005（阳虚感冒，病历「身上无汗」）
  // 三轮修复 99 秒仍漏填，整份辨证退回占位结果。补的是模型自己写进依据的那句话，不新增事实。
  reasoning = projectBasisSweatingIntoChain(reasoning);
  const syndrome = String(reasoning.overview?.primarySyndrome || "");
  if (!/(?:风寒(?:束表|犯表|袭表)|太阳伤寒)/.test(syndrome)) return reasoning;

  const required: string[] = [];
  if (contextRecordsNoSweat(clinicalContext)) required.push("无汗");
  else if (contextAffirmsTerm(clinicalContext, /自汗/)) required.push("自汗");
  else if (contextAffirmsTerm(clinicalContext, /汗出/)) required.push("汗出");
  if (contextAffirmsTerm(clinicalContext, /脉(?:象[:：]?)?浮紧|脉浮而紧/)) required.push("脉浮紧");
  // 「恶寒重、发热轻」是风寒与风热最主要的分界，病历写了而辨证依据没讲时同样补上（2026-10-17：甲方标准病历 1 三次生成的辨证依据都只写「发热、咳嗽」）。
  // 只在投影里补，不进 T1 判据（不因此多一轮修复）。
  // 这是一个固定的阳性描述，跨了顿号（「恶寒重、发热轻」），按小句切开就对不上，所以直接在病历原文里找。
  const chillsOverFever = /恶寒重[，,、\s]*发热轻/.test(clinicalContext) && !/恶寒重/.test(String(reasoning.overview?.tcmDiagnosticRationale || ""));
  if (required.length === 0 && !chillsOverFever) return reasoning;
  if (!reasoning.overview) return reasoning;

  const sourceSegments = clinicalContext
    .split(/[；;\n]+/)
    .map((item) => item.trim())
    .filter(Boolean);
  const sourceQuotes = [...new Set(required.map((term) => sourceSegments
    .filter((segment) => segment.includes(term))
    .sort((left, right) => {
      const rightCoverage = required.filter((candidate) => right.includes(candidate)).length;
      const leftCoverage = required.filter((candidate) => left.includes(candidate)).length;
      return rightCoverage - leftCoverage || left.length - right.length;
    })[0] || term))];

  const projected = structuredClone(reasoning) as T;
  const overview = projected.overview;
  if (!overview) return reasoning;
  const basis = nonEmptyStringList(overview.primarySyndromeBasis);
  // 补的鉴别原句排在前面：依据上限 8 条，截断时截掉的是模型写的末几条，不是这几条（第四十九轮 r49d rt-848256）。
  overview.primarySyndromeBasis = [
    ...sourceQuotes.filter((quote) => !basis.some((item) => item.includes(quote))),
    ...basis,
  ];

  const rationale = typeof overview.tcmDiagnosticRationale === "string"
    ? overview.tcmDiagnosticRationale.trim()
      .replace(/病历已记录([^，,。；;\n]{1,80})阳性/g, "$1")
      .replace(/病历已记录([^，,。；;\n]{1,80})阴性/g, "未见$1")
      .replace(/病历已记录/g, "")
      .replace(/。{2,}/g, "。")
    : "";
  overview.tcmDiagnosticRationale = rationale;
  const rationaleMissing = [
    ...(chillsOverFever && !rationale.includes("恶寒重") ? ["恶寒重、发热轻"] : []),
    ...required.filter((term) => !rationale.includes(term)),
  ];
  if (rationaleMissing.length > 0) {
    // 只补缺的那几项，用一句临床话交代它们对本证的意义（2026-10-17）。此前把病历原句整段贴在后面
    //（「辨证采用病历原文中的关键鉴别事实：患者2天前淋雨后出现恶寒发热……睡眠欠佳，二便调。」），
    // 连「精神、饮食尚可，二便调」一起粘上；甲方标准病历 1 两次生成都是这样，独立评审判拼接、工程化。原句仍进证据栏（上下两处）。
    const exterior = rationaleMissing.filter((term) => term === "恶寒重、发热轻" || term === "无汗" || term === "脉浮紧");
    const sweating = rationaleMissing.filter((term) => term === "自汗" || term === "汗出");
    const clauses = [
      exterior.length > 0 ? `${exterior.join("、")}，为寒邪束表、${exterior.includes("恶寒重、发热轻") ? "卫阳被遏、" : ""}腠理闭塞之征` : "",
      sweating.length > 0 ? `${sweating.join("、")}，提示卫表不固，须与风寒表虚相辨` : "",
    ].filter(Boolean);
    overview.tcmDiagnosticRationale = `${rationale.replace(/[。；;，,\s]+$/u, "")}${rationale ? "；" : ""}${clauses.join("；")}。`;
  }

  const chain = projected.pathogenesis?.chain || [];
  const target = chain.find((item) =>
    /风寒|表|卫/.test(`${String(item.pathogenesis || "")}；${String(item.therapyDirection || "")}`)) || chain[0];
  if (target) {
    const evidence = typeof target.syndromeEvidence === "string" ? target.syndromeEvidence.trim() : "";
    target.syndromeEvidence = [
      evidence,
      ...sourceQuotes.filter((quote) => !evidence.includes(quote)),
    ].filter(Boolean).join("；");
  }
  return projected;
}

function projectBasisSweatingIntoChain<T extends M03ReasoningLike>(reasoning: T): T {
  const basisItems = nonEmptyStringList(reasoning.overview?.primarySyndromeBasis);
  const chain = reasoning.pathogenesis?.chain || [];
  if (chain.length === 0) return reasoning;
  const inChain = (term: string) => chain.some((item) =>
    [item.patientFact, item.syndromeEvidence].some((value) => typeof value === "string" && value.includes(term)));
  const missing = [...new Set(basisItems.flatMap((item) => item.match(/无汗|自汗/g) || []))].filter((term) => !inChain(term));
  if (missing.length === 0) return reasoning;
  const projected = structuredClone(reasoning) as T;
  const projectedChain = projected.pathogenesis?.chain || [];
  const target = projectedChain.find((item) =>
    /表|卫|营|腠理|汗/.test(`${String(item.pathogenesis || "")}；${String(item.therapyDirection || "")}`)) || projectedChain[0];
  if (!target) return reasoning;
  const evidence = typeof target.syndromeEvidence === "string" ? target.syndromeEvidence.trim() : "";
  // 依据条目过长时（整句现病史）只取含该词的那个分句。
  const quotes = missing.map((term) => {
    const item = basisItems.find((value) => value.includes(term)) || term;
    return item.length <= 24 ? item : (item.split(/[，,。；;、]+/).find((clause) => clause.includes(term)) || term).trim();
  });
  target.syndromeEvidence = [evidence, ...quotes.filter((quote) => !evidence.includes(quote))].filter(Boolean).join("；");
  return projected;
}

/** 对 sentinel 内的 M03 载荷应用关键鉴别事实投影；非法/非 M03 内容原样返回。 */
export function applyM03KeySyndromeDiscriminatorsToContent(
  content: string,
  clinicalContext: string,
): string {
  if (!rewriteAllowed("sc.discriminators")) return content;
  return content.replace(
    /<!-- DIAGNOSIS_JSON_START -->\s*([\s\S]*?)\s*<!-- DIAGNOSIS_JSON_END -->/g,
    (match, jsonText: string) => {
      try {
        const parsed = JSON.parse(jsonText);
        if (parsed?.stage !== "diagnose") return match;
        const projected = projectM03KeySyndromeDiscriminators(parsed, clinicalContext);
        return `<!-- DIAGNOSIS_JSON_START -->\n${JSON.stringify(projected)}\n<!-- DIAGNOSIS_JSON_END -->`;
      } catch {
        return match;
      }
    },
  );
}

/** Validate uncertainty state and source grounding without deciding clinical semantics locally. */
function m03ResolutionContractIssue(reasoning: M03ReasoningLike, clinicalContext: string): string | undefined {
  const overview = reasoning.overview;
  const syndrome = typeof overview?.primarySyndrome === "string" ? overview.primarySyndrome.trim() : "";
  const syndromeBasis = nonEmptyStringList(overview?.primarySyndromeBasis);
  if (clinicalContext && syndromeBasis.some((basis) => !isGenericPatientEvidencePolarityAligned(basis, clinicalContext))) {
    return "primary_syndrome_basis_polarity";
  }
  const symptomClusterFacts = (reasoning.pathogenesis?.symptomClusters || [])
    .flatMap((item) => nonEmptyStringList(item.symptoms));
  if (clinicalContext && symptomClusterFacts.some((fact) => !isGenericPatientEvidencePolarityAligned(fact, clinicalContext))) {
    return "symptom_cluster_polarity";
  }
  const discriminatorIssue = m03KeySyndromeDiscriminatorIssue(reasoning, clinicalContext);
  if (discriminatorIssue) return discriminatorIssue;
  const explicitSyndromeResolution = clinicalResolution(overview?.primarySyndromeResolution);
  const syndromeResolution = explicitSyndromeResolution || (syndrome ? "bounded" : "unresolved");
  // A bounded/resolved primary syndrome is a clinical conclusion, not a place to append
  // “待辨/待定/资料不足” to a symptom list. Keep uncertainty in the resolution fields so
  // the repair loop can form the minimum finite-information conclusion instead of signing a
  // placeholder as if it were a diagnosis. An explicitly unresolved limited result remains valid.
  if (syndromeResolution !== "unresolved" && (UNSTABLE_REASONING_MARKER.test(syndrome) || isUnstableM03CoreText(syndrome))) {
    return "primary_syndrome_unstable";
  }
  // 证候名规范化(2026-08-05,甲方条目 1.1.2 与证候名规范化确认项)。
  //
  // 实测:线上主证输出「头痛（气血失和，脑失濡养）」——括号外是**病名**、括号内是**病机**,
  // 整串既不是国标证候名,也不是任何一层的规范表述。此前合同只校验主证「非空、不含待辨字样」,
  // 从不校验它**是不是一个证候**。
  //
  // 受治理证候词表 2060 条,每条自带 canonical / standardTerm / aliases / standardNumber
  // (GB/T 编号)——标准一直都在,只是主证这一栏从未拿它比对过。这与病名鉴别、治法、病位
  // 三处是同一个模式:数据在仓库里,运行时不读。
  //
  // 判据刻意宽松,只拦**结构性不规范**,不拦措辞差异:
  //  · 整串或去掉括注后能解析到受治理证候 ⇒ 放行(「心脾两虚证」「心脾两虚,气血不足」都算);
  //  · 解析不到、且括注里也解析不到 ⇒ 驳回,交由修复轮改写为规范证候名。
  // 为什么不直接改写而是驳回:主证是签名结论的核心,服务端擅自改写等于替医生下诊断;
  // 让模型在修复轮按规范重述,结论仍归模型、仍可追溯。
  if (syndromeResolution !== "unresolved" && [syndrome, ...nonEmptyStringList(overview?.secondarySyndromes)].some((name) =>
    name && textbookSubtypeSyndromeDisplay(String(overview?.tcmDiseaseName || ""), name, ""))) {
    return "primary_syndrome_name_nonstandard";
  }
  if (syndromeResolution !== "unresolved" && syndrome && !governedSyndromeNameAcceptable(syndrome)) {
    return "primary_syndrome_name_nonstandard";
  }
  if (syndromeResolution === "resolved") {
    if (!syndrome) return "primary_syndrome_resolved_without_value";
    if (syndromeBasis.length === 0) return "primary_syndrome_resolved_without_basis";
    if (clinicalContext && syndromeBasis.some((basis) => !patientFactSourceQuote(basis, clinicalContext))) {
      return "primary_syndrome_basis_ungrounded";
    }
  } else {
    if (explicitSyndromeResolution && !hasResolutionReason(overview?.primarySyndromeResolutionReason)) return "primary_syndrome_resolution_reason_missing";
    if (syndromeResolution === "bounded" && !syndrome) return "primary_syndrome_bounded_without_value";
    if (syndromeResolution === "unresolved" && overview?.evidence?.confidence !== "低") return "primary_syndrome_unresolved_confidence";
  }

  const location = reasoning.pathogenesis?.locationDifferentiation;
  const locationItems = nonEmptyStringList(location?.items);
  const explicitLocationResolution = clinicalResolution(location?.resolution);
  const locationResolution = explicitLocationResolution || (locationItems.length > 0 ? "bounded" : "unresolved");
  if (locationResolution === "unresolved") {
    if (locationItems.length > 0) return "location_unresolved_with_items";
    // 主证候**显式**声明了肯定级结论（resolved/bounded）时，病位不得靠空数组隐式滑入 unresolved：
    // 隐式空集此前同时免除理由义务、并短路主症锚定检查（锚定只在 items 非空时执行），
    // 等于一条双重免检通道——2026-08-30 生产实测「气血亏虚证 + locations=[] + 9味方」带签名出场。
    // 显式 unresolved + 理由仍是合法出口（可见、可追问）；沉默的空集不是。
    // 只认显式声明：生产签名输出按 resolution 机制携带该字段；未声明 resolution 的历史/精简
    // 形态维持旧行为，义务与结论强度声明对等。
    if ((explicitLocationResolution || (explicitSyndromeResolution && syndromeResolution !== "unresolved")) && !hasResolutionReason(location?.resolutionReason)) return "location_resolution_reason_missing";
  } else {
    if (locationItems.length === 0) return `location_${locationResolution}_without_items`;
    if (locationResolution === "bounded" && explicitLocationResolution && !hasResolutionReason(location?.resolutionReason)) return "location_resolution_reason_missing";
    if (locationResolution === "resolved") {
      const details = Array.isArray(location?.details) ? location.details : [];
      if (details.length === 0) return "location_resolved_without_basis";
      if (clinicalContext && details.some((detail) => typeof detail.basis !== "string" || !patientFactSourceQuote(detail.basis, clinicalContext))) {
        return "location_resolved_basis_ungrounded";
      }
    }
  }

  const nature = reasoning.pathogenesis?.natureDifferentiation;
  const natureItems = [
    ...nonEmptyStringList(nature?.items),
    ...nonEmptyStringList(nature?.rootDeficiency),
    ...nonEmptyStringList(nature?.branchExcess),
  ];
  const explicitNatureResolution = clinicalResolution(nature?.resolution);
  const natureResolution = explicitNatureResolution || (natureItems.length > 0 ? "bounded" : "unresolved");
  if (natureResolution === "unresolved") {
    if (natureItems.length > 0) return "nature_unresolved_with_items";
    // 与病位维同一条规则：显式肯定级主证候下，病性的隐式空集不是合法沉默（同类同修）。
    if ((explicitNatureResolution || (explicitSyndromeResolution && syndromeResolution !== "unresolved")) && !hasResolutionReason(nature?.resolutionReason)) return "nature_resolution_reason_missing";
  } else {
    if (natureItems.length === 0) return `nature_${natureResolution}_without_items`;
    if (natureResolution === "bounded" && explicitNatureResolution && !hasResolutionReason(nature?.resolutionReason)) return "nature_resolution_reason_missing";
    if (natureResolution === "resolved") {
      if (typeof nature?.basis !== "string" || !nature.basis.trim()) return "nature_resolved_without_basis";
      if (clinicalContext && !patientFactSourceQuote(nature.basis, clinicalContext)) return "nature_resolved_basis_ungrounded";
    }
  }
  return undefined;
}

const M03_LOCATION_EVIDENCE_DIMENSIONS: ReadonlyArray<[string, RegExp]> = [
  ["tongue", /舌|苔/],
  ["pulse", /脉/],
  ["stool", /大便|排便|便秘|便溏|下利|泄泻/],
  ["urination", /小便|排尿|尿色|尿量|尿频|尿急/],
  ["thermal", /恶寒|恶热|怕冷|怕热|发热|寒热|手足(?:冷|热|温)|四肢(?:冷|热|温)/],
  ["sweating", /汗出|无汗|自汗|盗汗|大汗/],
  ["sleep", /睡眠|入睡|早醒|夜醒|失眠|不得眠|但欲寐/],
  ["appetite", /胃口|食欲|进食|纳差|不欲食/],
];

const M03_COLD_HEAT_EVIDENCE_DIMENSIONS: ReadonlyArray<[string, RegExp]> = [
  ["face_spirit", /面色|两颧|目(?:赤|眩|有神)|精神|神志/],
  ["breath", /口鼻气|呼出气|气息|口气|呼吸急促/],
  ["tongue", /舌|苔/],
  ["pulse", /脉/],
  ["chest_abdomen", /胸|腹|心下|喜按|拒按|按之|久按/],
  ["urination", /小便|排尿|尿色|尿量|尿频|尿急/],
  ["thirst", /口渴|不渴|欲饮|不欲饮|喜冷饮|喜热饮/],
  ["stool", /大便|排便|便秘|便溏|下利|泄泻|肛门灼热/],
  ["thermal", /恶寒|恶热|怕冷|怕热|发热|寒热|手足(?:冷|热|温)|四肢(?:冷|热|温)/],
  ["sweating", /汗出|无汗|自汗|盗汗|大汗/],
];

function evidenceDimensionCount(text: string, dimensions: ReadonlyArray<readonly [string, RegExp]>): number {
  return dimensions.filter(([, pattern]) => pattern.test(text)).length;
}

function m03SevenStageInferenceIssue(reasoning: M03ReasoningLike): string | undefined {
  const location = reasoning.pathogenesis?.locationDifferentiation;
  if (clinicalResolution(location?.resolution) === "resolved") {
    const locationBasis = (location?.details || [])
      .map((detail) => typeof detail.basis === "string" ? detail.basis.trim() : "")
      .filter(Boolean)
      .join("；");
    if (locationBasis && evidenceDimensionCount(locationBasis, M03_LOCATION_EVIDENCE_DIMENSIONS) < 2) {
      return "single_evidence_location";
    }
  }

  const nature = reasoning.pathogenesis?.natureDifferentiation;
  const natureResolution = clinicalResolution(nature?.resolution);
  const natureItems = [
    ...nonEmptyStringList(nature?.items),
    ...nonEmptyStringList(nature?.rootDeficiency),
    ...nonEmptyStringList(nature?.branchExcess),
  ].join("；");
  if (
    natureResolution === "resolved" &&
    /寒|热|火|温|凉/.test(natureItems) &&
    typeof nature?.basis === "string" &&
    evidenceDimensionCount(nature.basis, M03_COLD_HEAT_EVIDENCE_DIMENSIONS) < 2
  ) {
    return "nature_dimension_insufficient";
  }
  return undefined;
}

type M03PathogenesisConcept = {
  code: string;
  pattern: RegExp;
};

// `pathogenesis.summary` is a projection of the already-established syndrome/nature/chain,
// not a second reasoning surface. Keep this list limited to disease-nature conclusions whose
// silent introduction materially changes downstream treatment. The independent reviewer still
// owns clinical adequacy; this guard only rejects internal structural drift.
const M03_PATHOGENESIS_SUMMARY_CONCEPTS: readonly M03PathogenesisConcept[] = [
  { code: "phlegm_heat", pattern: /(?:痰热|热痰)/ },
  { code: "damp_heat", pattern: /(?:湿热|热湿)/ },
  { code: "cold_damp", pattern: /(?:寒湿|湿寒)/ },
  { code: "qi_deficiency", pattern: /(?:正气(?:略|稍|相对)?(?:虚|不足)|气虚|气亏|气不足|气弱|元气(?:亏|不足)|中气不足|气血两虚|气血不足)/ },
  { code: "blood_deficiency", pattern: /(?:血虚|血亏|血不足|气血两虚|气血不足|心血不足|肝血不足)/ },
  { code: "yin_deficiency", pattern: /(?:阴虚|阴亏|阴液不足|津(?:亏|伤|液不足)|津液不足|精亏)/ },
  { code: "yang_deficiency", pattern: /(?:阳虚|阳气不足|阳气亏虚|虚寒)/ },
  { code: "blood_stasis", pattern: /(?:血瘀|瘀血|瘀阻|瘀滞|血行不畅|络阻)/ },
  { code: "phlegm_damp", pattern: /(?:痰湿|湿痰|痰浊|湿浊|水湿)/ },
  { code: "heat_fire", pattern: /(?:心火|肝火|胃火|肺热|胃热|实热|虚热|郁火|火旺|火热|热证|热邪)/ },
  { code: "cold", pattern: /(?:实寒|寒证|寒邪|寒凝|里寒|外寒)/ },
  { code: "food_accumulation", pattern: /(?:食积|食滞|积食|饮食积滞|宿食)/ },
  { code: "fluid_retention", pattern: /(?:水饮|饮停|水液停聚|水液内停)/ },
];

function hasAssertedPathogenesisConcept(value: unknown, pattern: RegExp): boolean {
  if (typeof value !== "string" || !value.trim()) return false;
  return value
    .split(/[，,。；;\n]+/)
    .some((clause) => pattern.test(clause) && !CLINICAL_NEGATION.test(clause) && !UNSTABLE_REASONING_MARKER.test(clause));
}

function m03PathogenesisSummaryConsistencyIssue(reasoning: M03ReasoningLike): string | undefined {
  const summary = reasoning.pathogenesis?.summary;
  if (typeof summary !== "string" || !summary.trim()) return undefined;
  const nature = reasoning.pathogenesis?.natureDifferentiation;
  const authoritativeCore = [
    reasoning.overview?.primarySyndrome,
    reasoning.overview?.overallPathogenesis,
    ...nonEmptyStringList(nature?.items),
    ...nonEmptyStringList(nature?.rootDeficiency),
    ...nonEmptyStringList(nature?.branchExcess),
    ...(reasoning.pathogenesis?.chain || []).map((item) => item.pathogenesis),
  ].filter((item): item is string => typeof item === "string" && Boolean(item.trim()));

  for (const concept of M03_PATHOGENESIS_SUMMARY_CONCEPTS) {
    if (
      hasAssertedPathogenesisConcept(summary, concept.pattern) &&
      !authoritativeCore.some((item) => hasAssertedPathogenesisConcept(item, concept.pattern))
    ) {
      return `pathogenesis_summary_${concept.code}_drift`;
    }
  }
  return undefined;
}

const UNCERTAINTY_RECORDED_ASSERTION = /(?:已|已经)(?:在(?:本次)?(?:病历|记录|资料)中?)?(?:明确)?(?:记录|记载|提供|确认|核实|采集|获知)|(?:病历|资料)(?:中)?(?:已|明确)(?:记录|记载|提供|确认)/;
const UNCERTAINTY_VAGUE_RECORDED_ASSERTION = /(?:该|上述|相关)(?:症状|情况|信息|资料|内容)?(?:已|已经)(?:在(?:本次)?(?:病历|记录|资料)中?)?(?:明确)?(?:记录|记载|提供|确认|核实|采集|获知)/;
const UNKNOWN_DOCUMENTATION_CLAUSE = /(?:本次|当前|目前)?(?:未取得(?:该|相关)?信息|未能确认|未提供|未记录|未询问|未采集|未提及|不详|未知|说不清|不清楚)/;
const UNCERTAINTY_DOCUMENTATION_AXES: ReadonlyArray<{
  item: RegExp;
  context: RegExp;
}> = [
  { item: /既往史|既往疾病|基础疾病|手术史/, context: /既往史|既往(?:患有|有|曾患|诊断|确诊)|(?:疾病|手术)史/ },
  { item: /用药史|当前用药|服药史|药物清单/, context: /用药史|当前用药|目前用药|现用药|(?:正在|长期|规律|目前|当前)[^。；;\n]{0,16}(?:服用|口服|使用)|否认[^。；;\n]{0,10}(?:服药|用药)|(?:无|未)[^。；;\n]{0,8}(?:服药|用药)/ },
  { item: /过敏史|过敏原|过敏反应/, context: /过敏史|对[^。；;\n]{1,20}过敏|(?:否认|无|未见)[^。；;\n]{0,10}过敏/ },
  { item: /舌象|舌质|舌苔/, context: /舌象|舌质|舌苔|舌(?:红|绛|淡|暗|紫|胖|瘦|有齿痕)/ },
  { item: /脉象|脉诊/, context: /脉象|脉(?:弦|细|数|迟|滑|涩|沉|浮|弱|洪|紧|缓|结|代)/ },
  { item: /生命体征|血压|体温|脉搏|心率|呼吸频率|血氧/, context: /生命体征|血压|体温|脉搏|心率|呼吸频率|血氧|SpO2/i },
];

function contextDocumentsUncertaintyAxis(clinicalContext: string, pattern: RegExp): boolean {
  return clinicalContext
    .split(/[，,。；;\n]+/)
    .map((clause) => clause.trim())
    .filter(Boolean)
    .some((clause) => pattern.test(clause) && !UNKNOWN_DOCUMENTATION_CLAUSE.test(clause));
}

/**
 * An uncertainty row may describe a known fact plus a narrower unknown attribute, but it cannot
 * claim a governed chart field is already documented when that field is absent from the same
 * de-identified grounding corpus. Vague claims such as “该症状已在病历中明确记录” are also rejected:
 * they neither identify the known fact nor explain the uncertainty and can silently convert an
 * unknown history into a known one.
 */
function m03UncertaintyStateIssue(reasoning: M03ReasoningLike, clinicalContext: string): string | undefined {
  const uncertainties = reasoning.pathogenesis?.uncertainties;
  if (!Array.isArray(uncertainties)) return undefined;
  for (const row of uncertainties) {
    const item = typeof row?.item === "string" ? row.item.trim() : "";
    const reason = typeof row?.reason === "string" ? row.reason.trim() : "";
    if (!reason || !UNCERTAINTY_RECORDED_ASSERTION.test(reason)) continue;
    if (UNCERTAINTY_VAGUE_RECORDED_ASSERTION.test(reason)) return "uncertainty_state_mismatch";
    if (!clinicalContext) continue;
    const axes = UNCERTAINTY_DOCUMENTATION_AXES.filter((axis) => axis.item.test(item));
    if (axes.some((axis) => !contextDocumentsUncertaintyAxis(clinicalContext, axis.context))) {
      return "uncertainty_state_mismatch";
    }
  }
  return undefined;
}

const DIAGNOSIS_LABEL_ONLY = /^(?:[\p{Script=Han}A-Za-z0-9+\-]+(?:病|炎|癌|瘤|综合征|衰竭|不全)|高血压|糖尿病|房颤|心房颤动|湿疹|类风湿(?:关节炎)?|系统性红斑狼疮|SLE|RA)(?:病史)?(?:(?:已)?\d+(?:\.\d+)?年(?:余)?)?$/iu;

/**
 * 证候依据里有没有「当前、肯定」的患者事实。**逐句判既往、逐分句判否定**（2026-10-13）。
 *
 * 此前对整条依据只判一次，两处都判过头：
 *  ① 模型把现病史整句引作依据时，句中任何一个否定词（「面色没有光泽」）让整句算否定；
 *  ② 借用了西医支持事实的「N 年病程且无本次线索 = 背景病史」规则，于是主诉「入睡困难、易醒1年」算既往。
 *     那条规则针对的是「2型糖尿病10年」这类疾病名；症状带病程是慢性病的现症，疾病名另由 DIAGNOSIS_LABEL_ONLY 把关。
 * 两处叠加，慢性病程的病例（不寐、便秘、虚劳……）整份辨证被判成「没有当前事实」而退回占位结果
 *（合成集 S170 稳定复现、S022 偶发）。本判据只是「至少有一条现症」的底线，逐条事实的接地另有专门校验。
 */
// 前置的既往时间锚只管它所在的小句及其后，管不到它前面已写完的现症；「已缓解/已治愈/目前稳定…」这类转归词
// 说的是前面写过的表现，仍按整句判既往。
const FORWARD_HISTORY_ANCHOR = /(?:既往|曾经)/u;
const HISTORICAL_OUTCOME_CUE = /(?:已缓解|已治愈|无新发|未再发|目前稳定|当前稳定|恢复期|后遗症)/u;

function isCurrentPositiveClause(clause: string): boolean {
  const normalized = clause.replace(/[\s，,。；;：:、（）()【】\[\]]+/g, "");
  if (!normalized || isNegatedClinicalClause(clause)) return false;
  return !DIAGNOSIS_LABEL_ONLY.test(normalized);
}

export function isCurrentPositiveTcmAnchor(value: string): boolean {
  return value.normalize("NFKC").split(/[。；;\n]+/).some((sentence) => {
    if (!sentence.trim()) return false;
    // 舌象、脉象是本次诊察所见：句首的「既往…」管不到句中的「舌质淡，脉濡弱」（2026-10-19 X 集 X-G-2930：
    // 模型把「既往有胃病二十余年，每次均因饮食不慎，出现呕吐…舌质淡，脉濡弱」整句当依据，整句判既往，M03 退回占位）。
    // 构词式守卫：分句以「舌/脉」起头、分句内没有既往线索、不是否定。其余分句照旧随句判既往。
    // 「手术后2个月出现腹胀」是本次起病的时间锚，不是术后状态（X 集 X-D-4749 同样整份退回占位）：
    // 「术后 + 时长 + 出现/开始/发现」去掉这一锚再判（构词式守卫，只认这一种写法）。
    const withoutOnsetAnchor = sentence.replace(/(?:手)?术后\s*(?:\d+|[一二两三四五六七八九十半数几]+)\s*(?:个)?\s*(?:天|日|周|星期|月|年)(?:余|多)?(?:后|来)?\s*(?=出现|开始|发现|始觉|自觉)/u, "");
    if (HISTORICAL_SUPPORT.test(withoutOnsetAnchor)) {
      const clauses = splitIntoClinicalClauses(sentence);
      // 句中靠后才出现的「既往/曾经」（2026-10-22 S 集 S-renal-008：「尿频，夜尿1次，…腰痛乏力，肾功能不全既往规律口服金水宝」
      // 整句被引作依据，句末的「既往」让前面七项现症全算既往，M03 五次里四次退回受限结果）：
      // 锚之前的小句按现症判（构词式守卫：锚小句须含既往/曾经、句中无转归词、锚不在首个小句）。
      const anchorIndex = clauses.findIndex((clause) => HISTORICAL_SUPPORT.test(clause));
      const forwardAnchorOnly = anchorIndex > 0
        && FORWARD_HISTORY_ANCHOR.test(clauses[anchorIndex])
        && !HISTORICAL_OUTCOME_CUE.test(withoutOnsetAnchor);
      return clauses.some((clause, index) => {
        if (forwardAnchorOnly && index < anchorIndex) return isCurrentPositiveClause(clause);
        const trimmed = clause.replace(/^[\s，,、]+/, "");
        return /^(?:舌|脉)/u.test(trimmed) && !HISTORICAL_SUPPORT.test(trimmed) && !isNegatedClinicalClause(clause);
      });
    }
    return splitIntoClinicalClauses(sentence).some(isCurrentPositiveClause);
  });
}

function hasCurrentPositiveTcmAnchor(reasoning: M03ReasoningLike): boolean {
  const anchors = [
    ...nonEmptyStringList(reasoning.overview?.primarySyndromeBasis),
    ...(reasoning.pathogenesis?.chain || []).flatMap((item) => [item.patientFact, item.syndromeEvidence])
      .filter((item): item is string => typeof item === "string" && Boolean(item.trim())),
  ];
  return anchors.some(isCurrentPositiveTcmAnchor);
}

const DIARRHEA_DURATION_CLAUSE = /(?:腹泻|腹瀉|拉肚子|稀便|稀水样|大便[^。；;\n]{0,12}稀|稀稀|吃[^。；;\n]{0,12}跑厕所)/i;
const CHRONIC_OR_FUNCTIONAL_DIARRHEA_LABEL = /(?:慢性[^，,。；;]{0,8}(?:腹泻|腹瀉)|(?:腹泻|腹瀉)[^，,。；;]{0,8}慢性|功能性腹泻)/i;

export function chineseDurationNumber(value: string): number | undefined {
  const normalized = value.trim();
  if (/^半$/.test(normalized)) return 0.5;
  const direct: Record<string, number> = {
    一: 1, 二: 2, 两: 2, 兩: 2, 三: 3, 四: 4, 五: 5,
    六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
  };
  if (direct[normalized] != null) return direct[normalized];
  const tens = normalized.match(/^([一二两兩三四五六七八九]?)[十]([一二三四五六七八九]?)$/);
  if (!tens) return undefined;
  return (direct[tens[1]] || 1) * 10 + (direct[tens[2]] || 0);
}

function durationDaysFromClause(clause: string): number[] {
  const results: number[] = [];
  const durationPattern = /(\d+(?:\.\d+)?|半|[一二两兩三四五六七八九十]{1,3})\s*(?:个)?\s*(天|日|周|星期|个月|月|年)/g;
  for (const match of clause.matchAll(durationPattern)) {
    const value = /^\d/.test(match[1]) ? Number(match[1]) : chineseDurationNumber(match[1]);
    if (value == null || !Number.isFinite(value) || value <= 0) continue;
    const multiplier = /^(?:天|日)$/.test(match[2])
      ? 1
      : /^(?:周|星期)$/.test(match[2])
        ? 7
        : /^(?:个月|月)$/.test(match[2])
          ? 30
          : 365;
    results.push(value * multiplier);
  }
  return results;
}

/**
 * Reject only a definite temporal overstatement: an explicitly documented current diarrhoea
 * course shorter than four weeks cannot be labelled chronic or functional diarrhoea. Missing or
 * mixed-duration records stay with the independent reviewer instead of being guessed locally.
 */
export function m03WesternDurationIssue(reasoning: M03ReasoningLike, clinicalContext: string): string | undefined {
  const name = reasoning.westernDiagnosis?.primary?.name;
  if (typeof name !== "string" || !CHRONIC_OR_FUNCTIONAL_DIARRHEA_LABEL.test(name) || !clinicalContext) return undefined;
  const relevantDurations = clinicalContext
    .split(/[。；;\n]+/)
    .filter((clause) => DIARRHEA_DURATION_CLAUSE.test(clause) && !isHistoricalWesternSupportFact(clause))
    .flatMap(durationDaysFromClause);
  if (relevantDurations.length === 0 || relevantDurations.some((days) => days >= 28)) return undefined;
  return "western_primary_duration_mismatch";
}

export function narrativeFingerprint(value: unknown): string {
  return typeof value === "string"
    ? value.normalize("NFKC").replace(GENERIC_CORE_LABELS, "").replace(/[\s，,。；;：:、（）()【】\[\]“”"'‘’]/g, "")
    : "";
}

/**
 * 「这段话是不是在逐字复述病历」——**纯字符串度量**，不猜语义。
 *
 * 导出是为了让呈现层用同一条判据。此前呈现层的 pathogenesisRestatesChartFact 自己写了
 * 一张 38 字的病机动词表（虚|实|寒|热|…|失和|不固|上炎），凡是不含表内字的都判成
 * 「只是症状复述」。实测被误判为复述的全是**中医规范病机表述**：
 *   营卫不和（表里是「失和」不是「不和」）、肝气犯胃、心神不宁、胃气不降、
 *   冲任失调、肝阳化风、气机升降失常
 * 结果医生看到的是「现有四诊与病史尚不足以形成可采纳的总体病机」——
 * 模型明明写了教科书级病机，被一张字表判成没写。
 * 而合同侧（overall_pathogenesis_restates_facts）用的一直是这里的逐字覆盖率，
 * 同一个判断两处各写各的，答案还相反。
 */
export function narrativeMostlyCopies(value: unknown, sources: readonly unknown[]): boolean {
  const narrative = narrativeFingerprint(value);
  if (narrative.length < 4) return false;
  const facts = sources.map(narrativeFingerprint).filter((item) => item.length >= 2);
  if (facts.some((fact) => fact === narrative || fact.includes(narrative))) return true;
  const copied = facts.reduce((total, fact) => total + (narrative.includes(fact) ? fact.length : 0), 0);
  return copied / narrative.length >= 0.85;
}

function rationaleReferencesSupportingFact(rationale: string, facts: readonly string[]): boolean {
  const normalizedRationale = normalizedFactSupportText(rationale);
  return facts.some((fact) => {
    const normalizedFact = normalizedFactSupportText(fact);
    if (normalizedFact.length >= 2 && normalizedRationale.includes(normalizedFact)) return true;
    const factConcepts = groundedFactConceptsForText(fact);
    const rationaleConcepts = groundedFactConceptsForText(rationale);
    return factConcepts.some((factConcept) =>
      rationaleConcepts.some((rationaleConcept) => rationaleConcept.group === factConcept.group));
  });
}

export function m03WesternClinicalRationaleIssue(
  reasoning: M03ReasoningLike | null | undefined,
): "western_clinical_rationale_missing" | "western_clinical_rationale_restatement" | undefined {
  const westernPrimary = reasoning?.westernDiagnosis?.primary;
  const westernRationale = typeof westernPrimary?.clinicalRationale === "string"
    ? westernPrimary.clinicalRationale.trim()
    : "";
  // 2026-10-19 与中医辨证依据同一口径（tcmRationaleStructurallyMissing，10/14）：只有结构上空才算缺失，逐字照抄支持事实才算复述。
  // 此前另有三条词表判据——连接词闭集（提示/支持/符合…）、「必须引到某条 supportingFacts」、「必须写出但/尚未/需核实…」——
  // 任何一条不中都由 alignNormalizedM03WesternClinicalRationale 用「首条事实支持“X”的诊断；仍需结合鉴别诊断…」顶掉模型原文。
  // 验收集 D 320 份里 241 份西医推理句是这句回落句（首条事实常是「患儿，6岁」「男性，30岁，…」）；10/19 的本机回放里
  // 回落原因绝大多数是 restatement 且并非照抄（copiesFacts=false），即模型写了推理、只是没用上表里的词。
  if (tcmRationaleStructurallyMissing(westernRationale)) {
    return "western_clinical_rationale_missing";
  }
  const westernFacts = nonEmptyStringList(westernPrimary?.supportingFacts);
  if (narrativeMostlyCopies(westernRationale, westernFacts)) {
    return "western_clinical_rationale_restatement";
  }
  return undefined;
}

const CLINICAL_INTENSITY_PAIRS: ReadonlyArray<[RegExp, RegExp, RegExp]> = [
  [/咳嗽|咳/, /声重|轻微|轻度|稍|略|有点|偶有/, /剧烈|严重|重度|频繁|持续不止/],
  [/头痛|腹痛|胸痛|疼痛/, /轻微|轻度|稍|略|有点|隐痛|偶有/, /剧烈|严重|重度|难以忍受|最剧烈/],
  [/恶心|呕吐/, /轻微|轻度|稍|略|有点|偶有/, /剧烈|严重|频繁|喷射性|持续不止/],
  [/头晕|眩晕/, /轻微|轻度|稍|略|有点|偶有/, /剧烈|严重|重度|无法站立/],
  [/气促|气短|呼吸困难/, /轻微|轻度|稍|略|有点|活动后/, /严重|重度|静息时|端坐呼吸/],
];

function m03ClinicalWordingFidelityIssue(reasoning: M03ReasoningLike, clinicalContext: string): string | undefined {
  if (!clinicalContext) return undefined;
  const analysisSurface = [
    ...nonEmptyStringList(reasoning.westernDiagnosis?.primary?.supportingFacts),
    reasoning.westernDiagnosis?.primary?.clinicalRationale,
    reasoning.overview?.tcmDiagnosticRationale,
    reasoning.overview?.overallPathogenesis,
    ...(reasoning.pathogenesis?.symptomClusters || []).flatMap((item) => [item.mechanism]),
    ...(reasoning.pathogenesis?.chain || []).flatMap((item) => [item.syndromeEvidence, item.pathogenesis]),
  ].filter((item): item is string => typeof item === "string" && Boolean(item.trim())).join("；");

  for (const [symptom, lowerIntensity, higherIntensity] of CLINICAL_INTENSITY_PAIRS) {
    const recordHasLowerOnly = recordClauses(clinicalContext).some((clause) =>
      !isNegatedClinicalClause(clause) &&
      symptom.test(clause) &&
      lowerIntensity.test(clause) &&
      !higherIntensity.test(clause));
    const analysisUpgradesIntensity = clinicalClauses(analysisSurface).some((clause) =>
      !isNegatedClinicalClause(clause) && symptom.test(clause) && higherIntensity.test(clause));
    if (recordHasLowerOnly && analysisUpgradesIntensity) return "clinical_wording_intensity_mismatch";
  }

  const temperatures = measuredTemperatures(clinicalContext);
  const currentTemperatureNormal = temperatures.length > 0 &&
    temperatures.every((temperature) => temperature < FEVER_TEMPERATURE_CELSIUS);
  if (
    currentTemperatureNormal &&
    /(?:病历已记录|客观检查提示|测得|体温)(?:[^。；;\n]{0,8})(?:发热|升高|异常)/.test(analysisSurface) &&
    !/(?:自诉|主诉|病程中|曾有)[^。；;\n]{0,12}(?:发热|恶寒发热)[^。；;\n]{0,24}(?:当前|本次)[^。；;\n]{0,12}(?:体温正常|测温未升高|未见体温升高)/.test(analysisSurface)
  ) {
    return "clinical_wording_subjective_objective_mismatch";
  }
  return undefined;
}

function m03WesternOwnedIssue(
  reasoning: M03ReasoningLike,
  clinicalContext: string,
  wordingFidelityIssue: string | undefined,
): string | undefined {
  const westernPrimary = reasoning.westernDiagnosis?.primary;
  if (
    typeof westernPrimary?.name !== "string" ||
    westernPrimary.name.trim().length < 2 ||
    /(?:基于主诉的)?现代医学诊断倾向|待生成|待明确|未知/.test(westernPrimary.name)
  ) return "western_diagnosis_unstable";
  if (isAmbiguousM03WesternPrimaryLabel(westernPrimary.name)) return "western_primary_ambiguous";
  if (westernLabelContainsTcmSyndrome(westernPrimary.name)) return "western_primary_tcm_pollution";
  const westernDurationIssue = m03WesternDurationIssue(reasoning, clinicalContext);
  if (westernDurationIssue) return westernDurationIssue;
  const westernSupportIssue = m03WesternSupportIssue(reasoning, clinicalContext);
  if (westernSupportIssue) return westernSupportIssue;
  if (wordingFidelityIssue) return wordingFidelityIssue;
  const westernRationaleIssue = m03WesternClinicalRationaleIssue(reasoning);
  if (westernRationaleIssue) return westernRationaleIssue;
  const differentialIdentities = (reasoning.westernDiagnosis?.differentials || [])
    .map((item) => westernDifferentialIdentity(item.name))
    .filter(Boolean);
  if (new Set(differentialIdentities).size !== differentialIdentities.length) {
    return "western_differential_duplicate";
  }
  if ((reasoning.westernDiagnosis?.differentials || []).some((item) =>
    isAmbiguousM03WesternPrimaryLabel(item.name))) {
    return "western_differential_ambiguous";
  }
  if ((reasoning.westernDiagnosis?.differentials || []).some((item) =>
    typeof item.reason !== "string" || item.reason.trim().length < 4 ||
    typeof item.distinguishingPoints !== "string" || item.distinguishingPoints.trim().length < 4)) {
    return "western_differential_analysis_missing";
  }
  return undefined;
}

/**
 * Validate exactly the M03 parallel half that a TCM-only repair would preserve. The main semantic
 * contract intentionally reports `chain_empty` before Western findings, so the first rejection code
 * cannot prove this half is usable. This owner-scoped check reuses the same Western predicates and
 * management safety-net predicate without inspecting (or attempting to judge) the rejected TCM half.
 */
export function m03PreservedParallelHalfIssue(
  reasoning: M03ReasoningLike | null | undefined,
  clinicalContext = "",
): string | undefined {
  if (!reasoning || reasoning.stage !== "diagnose") return "stage";
  const westernOnly: M03ReasoningLike = {
    stage: reasoning.stage,
    westernDiagnosis: reasoning.westernDiagnosis,
    management: reasoning.management,
  };
  const westernIssue = m03WesternOwnedIssue(
    reasoning,
    clinicalContext,
    m03ClinicalWordingFidelityIssue(westernOnly, clinicalContext),
  );
  if (westernIssue) return westernIssue;
  if (!isActionableFollowupSafetyNet(reasoning.management?.followupSafetyNet)) {
    return "followup_safety_net_not_actionable";
  }
  return undefined;
}

function rationaleReferencesChartFact(rationale: string, clinicalContext: string): boolean {
  if (!clinicalContext) return false;
  if (GROUNDED_FACT_GROUPS.some((group) =>
    hasAffirmedClinicalTerm(rationale, group) && contextAffirmsTerm(clinicalContext, group))) {
    return true;
  }
  return groundedFactConceptsForText(rationale).some((concept) =>
    contextAffirmsGroundedConcept(clinicalContext, concept));
}

function m03PathogenesisAndTherapyStructureIssue(
  reasoning: M03ReasoningLike,
  clinicalContext: string,
): string | undefined {
  const chain = reasoning.pathogenesis?.chain || [];
  const overallPathogenesis = reasoning.overview?.overallPathogenesis;
  const factSurface = [
    ...nonEmptyStringList(reasoning.overview?.primarySyndromeBasis),
    ...nonEmptyStringList(reasoning.westernDiagnosis?.primary?.supportingFacts),
    ...chain.map((item) => item.patientFact),
    clinicalContext,
  ];
  if (narrativeMostlyCopies(overallPathogenesis, factSurface)) return "overall_pathogenesis_restates_facts";
  // 对冲措辞（「病机尚不明确」「待进一步辨证」）只是质量问题：结构性缺失已由绝对核
  // 的 overall_pathogenesis_unstable 拦住（见 isStructurallyEmptyM03CoreText）。
  if (typeof overallPathogenesis === "string" && !isStructurallyEmptyM03CoreText(overallPathogenesis) &&
    isUnstableM03CoreText(overallPathogenesis)) return "overall_pathogenesis_hedged";

  const nodePathogenesis = chain.map((item) => narrativeFingerprint(item.pathogenesis)).filter(Boolean);
  const nodeTherapies = chain.map((item) => narrativeFingerprint(item.therapyDirection)).filter(Boolean);
  if (chain.length > 1 && new Set(nodePathogenesis).size === 1) return "pathogenesis_nodes_duplicated";
  if (chain.length > 1 && new Set(nodeTherapies).size === 1) return "pathogenesis_therapy_directions_duplicated";

  const subTherapies = reasoning.therapy?.subTherapies || [];
  if (subTherapies.length === 0) return "sub_therapies_missing";
  if (chain.length > 1 && subTherapies.length < Math.min(2, chain.length)) return "sub_therapies_insufficient";
  const therapyTexts = subTherapies.map((item) => narrativeFingerprint(item.therapy)).filter(Boolean);
  const targets = subTherapies.map((item) => narrativeFingerprint(item.targetPathogenesis)).filter(Boolean);
  if (therapyTexts.length !== subTherapies.length || targets.length !== subTherapies.length) return "sub_therapy_incomplete";
  if (!subTherapies.some((item) => item.priority === "主要")) return "sub_therapy_primary_missing";
  if (therapyTexts.length > 1 && new Set(therapyTexts).size !== therapyTexts.length) return "sub_therapy_duplicated";
  if (targets.length > 1 && new Set(targets).size !== targets.length) return "sub_therapy_target_duplicated";
  const principlePolicies = treatmentPrinciplesInText(reasoning.therapy?.overallPrinciple)
    .map((entry) => entry.relationPolicy);
  if (principlePolicies.includes("requires_root_and_manifestation_targets") &&
    (subTherapies.length < 2 || new Set(targets).size < 2)) {
    return "treatment_principle_target_mismatch";
  }
  const overallMethod = narrativeFingerprint(reasoning.therapy?.overallMethod);
  // With one pathogenesis node, the sole concrete therapy is also the complete overall method;
  // equality is clinically expected and must not collapse an otherwise valid M03 result. Only a
  // multi-node plan is required to decompose the combined overall method into distinct directions.
  if (chain.length > 1 && overallMethod && therapyTexts.some((item) => item === overallMethod)) {
    return "sub_therapy_repeats_overall_method";
  }
  return undefined;
}

/**
 * 病名级鉴别（辨病鉴别）的存在性与身份校验（2026-08-04）。
 *
 * ★ 受治理数据一直存在，只是从未参与判断 ★
 * tcm-disease-lexicon.json 的 1267 条每条都带 GB/T 15657-2021 层级编码，这套编码**就是**
 * 「相邻病名」关系（头风病 A07.01.02 → 下位 外感头痛/内伤头痛/厥头痛(真头痛)/偏头风/雷头风，
 * 同级 中风病）。但 clinical-terminology.ts 此前只用 canonical/aliases 建归一表，
 * code 字段在运行时一次都没被读过。服务端因此既无法要求模型必须给病名鉴别，
 * 也无法判断它给的到底是病名还是证型。
 *
 * 甲方连续两轮的原话：「中医鉴别仍是证候鉴别，不是病名鉴别；要求辨病再辨证」。
 * 字段（tcmDiseaseDifferentials）、提示词、Markdown 摘要三处早就都有了——缺的正是这层判断。
 *
 * 两条不变式（都是 T2：缺一段鉴别不影响辨证结论可用性，带批注受理）：
 *  1) tcm_disease_differentials_missing —— 签名病名在受治理词表中存在相邻病名，却没给病名鉴别。
 *  2) tcm_disease_differential_not_a_disease —— 给了，但填进去的是证型而不是病名
 *     （辨病鉴别写成证候鉴别，正是甲方指出的那个错位）。
 */
function m03TcmDiseaseDifferentialIssue(
  reasoning: M03ReasoningLike,
  tcmDiseaseName: string,
): string | undefined {
  const differentials = Array.isArray(reasoning.overview?.tcmDiseaseDifferentials)
    ? reasoning.overview.tcmDiseaseDifferentials
    : [];
  const entries = differentials.filter((item): item is Record<string, unknown> =>
    Boolean(item) && typeof item === "object" && !Array.isArray(item));
  if (entries.length === 0) {
    // 词表里查不到相邻病名（症状层临时术语如「胃痛」「牙痛」就没有可鉴别的并列病名）时不要求，
    // fail-open：词表没收录不等于模型漏写。
    return governedTcmDiseaseNeighbors(tcmDiseaseName).length > 0
      ? "tcm_disease_differentials_missing"
      : undefined;
  }
  for (const item of entries) {
    const name = typeof item.diseaseName === "string" ? item.diseaseName.trim() : "";
    if (!name) return "tcm_disease_differential_not_a_disease";
    // 证型（受治理证候词表命中且不是受治理病名）填进病名鉴别 = 辨病鉴别写成了证候鉴别。
    // 只有两者都判定过才下结论：病名词表未收录的写法不当作错误（可能是合理的相邻病名写法）。
    if (!isGovernedTcmDiseaseName(name) && canonicalTcmSyndromeTerm(name)) {
      return "tcm_disease_differential_not_a_disease";
    }
  }
  return undefined;
}

/**
 * 治法的病例绑定（2026-08-04）。
 *
 * ★ 受治理数据一直存在，只是从未参与判断 ★
 * tcm-treatment-principle-lexicon.json 有 1276 条，其中 **956 条治法类术语的 relationPolicy
 * 字面写着 `method_requires_case_binding`**——词表自己声明「这条治法必须绑定到本例才成立」。
 * 但运行时唯一读取口 governedTreatmentPrinciplesInText 把这 956 条**全部过滤掉**，只留 28 条
 * 治则用于校验 overallPrinciple。于是 therapy.overallMethod 这一栏从来没有被任何受治理词表
 * 约束过，那句 requires_case_binding 也从来没有被核对过一次。
 *
 * 实测（甲方复测第 3 例）：总治法写「益气养血、养心安神、通络止痛」，而病机链里没有任何
 * 节点的 therapyDirection 指向安神——「养心安神」是凭空追加的方向，随后把选方拉向归脾汤，
 * 甲方的原话就是「治法仍包含养心安神」「方证针对性不足」。
 *
 * 三条不变式：
 *  1) therapy_method_direction_unbound —— 总治法里出现的每一条受治理治法术语，
 *     必须在 subTherapies 或某个病机节点的 therapyDirection 中同样出现。病机节点的
 *     patientFact 已由 T1 接地校验钉在病历原文上，因此这条传递性地把每个治法方向绑到患者事实。
 *  2) therapy_chief_symptom_unaddressed —— 主诉主症必须被某个病机节点承接。
 *     主症没有任何病机节点承接，却有一整套治法，就是兼症反客为主的确定性形态。
 *  3) therapy_chief_complaint_not_leading —— 主症与兼症都有节点、两侧方向都进了总治法时，
 *     居首的必须是主症方向（2026-08-04 追加）。前两条都只问「有没有」，答不了「谁主谁次」：
 *     产后头痛例里安神**确有**心悸失眠节点撑着，(1) 放行是对的，可总治法仍写成
 *     「补益心脾，益气养血，和络止痛」——兼症方向居首、主症方向垫底，选方随即落到归脾汤。
 *     判据全部由受治理数据派生（主症词族 + GB/T 16751.3 治法族编号 + 句序），
 *     见 tcm-chief-complaint-anchor.ts 的 chiefComplaintTherapyPrimacy。
 */
function m03TherapyCaseBindingIssue(
  reasoning: M03ReasoningLike,
  anchor: ReturnType<typeof chiefComplaintAnchor>,
): string | undefined {
  const chain = reasoning.pathogenesis?.chain || [];
  const overallMethod = typeof reasoning.therapy?.overallMethod === "string" ? reasoning.therapy.overallMethod : "";
  const boundTherapySurface = [
    ...(reasoning.therapy?.subTherapies || []).map((item) => item.therapy),
    ...chain.map((item) => item.therapyDirection),
  ].filter((item): item is string => typeof item === "string" && Boolean(item.trim())).join("；");
  // 受治理治法术语按规范名/别名/示例匹配；总治法里有、而分治方向与病机节点里**整族都没有**的
  // 方向，就是没有病例绑定的追加方向。按族（GB/T 16751.3 编号的父节点）而不是按条比对：
  // 「养血安神」归纳成「养心安神」是同族改写，不是多出来的方向；「安神」一族一个节点都没有
  // 却出现在总治法里，才是甲方指出的那种凭空追加。boundTherapySurface 为空时不判——那属于
  // 结构缺陷，由 sub_therapies_missing / chain_empty 负责，不在这里重复报。
  if (boundTherapySurface) {
    const boundMethods = governedTreatmentMethodsInText(boundTherapySurface);
    const unbound = governedTreatmentMethodsInText(overallMethod)
      .filter((entry) => !treatmentMethodCoveredBy(entry, boundMethods));
    if (unbound.length > 0) return "therapy_method_direction_unbound";
  }
  // 主症锚定：主症词表未收录时 anchor.symptomTerms 为空，textCarriesChiefComplaintSymptom
  // 恒真，本检查跳过（fail-open）。
  if (anchor.symptomTerms.length > 0 && chain.length > 0) {
    const carried = chain.some((node) =>
      textCarriesChiefComplaintSymptom(node.patientFact, anchor) ||
      textCarriesChiefComplaintSymptom(node.syndromeEvidence, anchor));
    if (!carried) return "therapy_chief_symptom_unaddressed";
  }
  // 主症优先：主症与兼症都有节点、都进了总治法时，居首的必须是主症方向。
  // 判据可用性由 chiefComplaintTherapyPrimacy 自行判定（缺任一环即 fail-open）。
  if (chiefComplaintTherapyPrimacy(chain, overallMethod, anchor).secondaryLeads) {
    return "therapy_chief_complaint_not_leading";
  }
  return undefined;
}

export function m03SemanticIssue(reasoning: M03ReasoningLike | null | undefined, clinicalContext = "", _visibleContent = ""): string | undefined {
  void _visibleContent;
  const chain = reasoning?.pathogenesis?.chain || [];
  const hasCompleteChain = chain.length > 0 && chain.every((item) =>
    !isUnstableM03CoreText(item.patientFact) &&
    !isUnstableM03CoreText(item.syndromeEvidence) &&
    hasPathogenesisAnchor(item.pathogenesis) &&
    hasTherapyAnchor(item.therapyDirection)
  );
  if (!reasoning || reasoning.stage !== "diagnose") return "stage";
  if (/(?:本次主诉及伴随症状变化|接诊时核实相关症状是否存在)/.test(JSON.stringify(reasoning))) {
    return "explanation_placeholder";
  }
  if (reasoning.formula != null) return "formula_not_null";
  if (m03ContainsDoseLevelInstruction(reasoning, clinicalContext)) return "dose_level_content";
  // The pathogenesis chain is the load-bearing M03 inference structure. Report its absence before
  // secondary prose-quality findings so the repair loop restores the missing structure first.
  if (!chain.length) return "chain_empty";
  const westernIssue = m03WesternOwnedIssue(
    reasoning,
    clinicalContext,
    m03ClinicalWordingFidelityIssue(reasoning, clinicalContext),
  );
  if (westernIssue) return westernIssue;
  const coreTcmText = [
    reasoning.overview?.primarySyndrome,
    reasoning.overview?.overallPathogenesis,
    reasoning.therapy?.overallPrinciple,
    reasoning.therapy?.overallMethod,
    ...chain.flatMap((item) => [item.pathogenesis, item.therapyDirection]),
  ].filter((item): item is string => typeof item === "string").join("；");
  if (/(?:功能失调候|调护功能)/.test(coreTcmText)) return "generic_tcm_template";
  if (!hasCompleteChain) return "chain_incomplete";
  const tcmRationale = typeof reasoning.overview?.tcmDiagnosticRationale === "string"
    ? reasoning.overview.tcmDiagnosticRationale.trim()
    : "";
  if (tcmRationaleStructurallyMissing(tcmRationale)) return "tcm_diagnostic_rationale_missing";
  if (tcmDiagnosticDependencyContexts(tcmRationale).length > 0) return "tcm_reasoning_diagnostic_dependency";
  const syndromeFacts = nonEmptyStringList(reasoning.overview?.primarySyndromeBasis);
  const chainPatientFacts = chain
    .map((item) => item.patientFact)
    .filter((item): item is string => typeof item === "string" && Boolean(item.trim()));
  const tcmFacts = syndromeFacts.length > 0 ? syndromeFacts : chainPatientFacts;
  // 「这段辨证有没有实质推理」交回模型，确定性层只留**可机检**的两条：
  // 逐字复述病历（narrativeMostlyCopies）与 凭空不引本例事实。
  //
  // 删掉的是 rationaleHasNovelDiagnosticConcept —— 一张 34 词硬清单
  //（病程/病位/病性/气血/证候/失养/痰湿…），不含表内字就判「只是复述」。
  // 实测它在做语义判断而且做不好：
  //   「四诊合参：入睡困难、多梦易醒、心悸健忘…思虑劳倦耗伤心肝，肝不藏血则魂不守舍，
  //     心血不足则神不安宁，故辨为心肝血虚证。」            ⇒ 判为复述
  //   同一句**只插入「病位在心肝，」六个字**（临床信息量为零）⇒ 通过
  //   「暗耗营血」改成「暗耗气血」（同义词，「气血」在表里）  ⇒ 通过
  // 误伤面正好落在教科书写法上：直接写脏腑病机因果链、不写「病位/病性」这类元语言词的
  // 中医规范表述，一律判复述。而真正的纯复述（「入睡困难，舌淡脉细，辨为心肝血虚证。」）
  // 仍被 narrativeMostlyCopies 与「不引事实」两条接住，实测不受影响。
  if (
    narrativeMostlyCopies(tcmRationale, tcmFacts) ||
    (
      !rationaleReferencesSupportingFact(tcmRationale, tcmFacts) &&
      !rationaleReferencesChartFact(tcmRationale, clinicalContext)
    )
  ) return "tcm_diagnostic_rationale_restatement";
  const resolutionIssue = m03ResolutionContractIssue(reasoning, clinicalContext);
  if (resolutionIssue) return resolutionIssue;
  const sevenStageInferenceIssue = m03SevenStageInferenceIssue(reasoning);
  if (sevenStageInferenceIssue) return sevenStageInferenceIssue;
  const tcmDifferentials = reasoning.overview?.tcmDifferentials || [];
  if (tcmDifferentials.some((item) =>
    typeof item.syndrome !== "string" || item.syndrome.trim().length < 2 ||
    typeof item.reason !== "string" || item.reason.trim().length < 4 ||
    typeof item.distinguishingPoints !== "string" || item.distinguishingPoints.trim().length < 4)) {
    return "tcm_differential_analysis_missing";
  }
  const syndromeResolution = reasoning.overview?.primarySyndromeResolution;
  const hasStructuredDifferentialLimitation =
    typeof reasoning.overview?.primarySyndromeResolutionReason === "string" &&
    /(?:无法|不能|不足以|缺少|待补充)[^。；;\n]{0,24}(?:鉴别|区分|辨别)|(?:鉴别|区分|辨别)[^。；;\n]{0,24}(?:无法|不能|不足|缺少)/.test(
      reasoning.overview.primarySyndromeResolutionReason,
    );
  if ((syndromeResolution === "resolved" || syndromeResolution === "bounded") &&
    tcmDifferentials.length === 0 &&
    !hasStructuredDifferentialLimitation) {
    return "discrimination_missing";
  }
  const tcmReasoningSurface = [
    tcmRationale,
    reasoning.overview?.primarySyndromeResolutionReason,
    ...(reasoning.overview?.tcmDifferentials || []).flatMap((item) => [item.reason, item.distinguishingPoints, item.nextCheck]),
    reasoning.pathogenesis?.summary,
    ...(reasoning.pathogenesis?.locationDifferentiation?.details || []).flatMap((item) => [item.basis]),
    reasoning.pathogenesis?.locationDifferentiation?.resolutionReason,
    reasoning.pathogenesis?.natureDifferentiation?.basis,
    reasoning.pathogenesis?.natureDifferentiation?.resolutionReason,
    ...(reasoning.pathogenesis?.symptomClusters || []).flatMap((item) => [item.mechanism]),
    ...(reasoning.pathogenesis?.chain || []).flatMap((item) => [item.syndromeEvidence, item.pathogenesis, item.therapyDirection]),
    ...(reasoning.pathogenesis?.uncertainties || []).flatMap((item) => [item.item, item.reason, item.affects]),
  ].filter((item): item is string => typeof item === "string").join("；");
  if (tcmDiagnosticDependencyContexts(tcmReasoningSurface).length > 0) return "tcm_reasoning_diagnostic_dependency";
  const natureItems = nonEmptyStringList(reasoning.pathogenesis?.natureDifferentiation?.items);
  if (natureItems.some((item) => NATURE_MECHANISM_PHRASE.test(item))) return "nature_item_is_mechanism";
  const locationItems = nonEmptyStringList(reasoning.pathogenesis?.locationDifferentiation?.items);
  // T2/T3 are component taxonomies, not exhaustive diagnostic dictionaries. Exact aliases are
  // canonicalized before this check, while valid composites (for example 寒湿) and peripheral
  // sites (for example 咽喉/关节) remain subject to the independent clinical reviewer. Treating
  // every table miss as a hard contract violation caused clinically usable M03 results to collapse
  // after both model attempts, contradicting T2's explicit "未命中不等于术语错误" scope.
  const locationsNamedInReasoning = governedTcmLocationsInText([
    reasoning.overview?.primarySyndrome,
    reasoning.overview?.overallPathogenesis,
    ...chain.flatMap((item) => [item.syndromeEvidence, item.pathogenesis]),
  ].filter((item): item is string => typeof item === "string").join("；"));
  if (reasoning.pathogenesis?.locationDifferentiation && locationsNamedInReasoning.length > 0 && locationItems.length === 0) {
    return "location_classification_missing";
  }
  const principle = typeof reasoning.therapy?.overallPrinciple === "string" ? reasoning.therapy.overallPrinciple.trim() : "";
  const method = typeof reasoning.therapy?.overallMethod === "string" ? reasoning.therapy.overallMethod.trim() : "";
  if (!method) return "therapy_method_missing";
  if (!principle || governedTreatmentPrinciplesInText(principle).length === 0) return "therapy_principle_invalid";
  const normalizedPrinciple = principle.replace(/[\s，,。；;：:、]/g, "");
  const normalizedMethod = method.replace(/[\s，,。；;：:、]/g, "");
  if (normalizedPrinciple === normalizedMethod) return "therapy_principle_method_duplicate";
  const structureIssue = m03PathogenesisAndTherapyStructureIssue(reasoning, clinicalContext);
  if (structureIssue) return structureIssue;
  if (chain.every((item) => isNeutralTongueOnlyFact(item.patientFact))) return "neutral_tongue_only";
  const summaryConsistencyIssue = m03PathogenesisSummaryConsistencyIssue(reasoning);
  if (summaryConsistencyIssue) return summaryConsistencyIssue;
  const uncertaintyStateIssue = m03UncertaintyStateIssue(reasoning, clinicalContext);
  if (uncertaintyStateIssue) return uncertaintyStateIssue;
  if (clinicalContext && !hasCurrentPositiveTcmAnchor(reasoning)) return "tcm_syndrome_current_fact_missing";
  // Semantic adequacy and clinical coherence are owned by the independent reviewer. This local
  // contract only rejects ungrounded patient facts and malformed resolution states; it does not
  // decide TCM syndrome, disease location, disease nature or therapy via finite keyword lists.
  if (clinicalContext) {
    const groundingIssue = ungroundedPatientFactReason(reasoning, clinicalContext);
    if (groundingIssue) return groundingIssue;
  }
  if (!isActionableFollowupSafetyNet(reasoning.management?.followupSafetyNet)) {
    return "followup_safety_net_not_actionable";
  }
  // ── 甲方 2026-08 复测三条：主症锚定与治法病例绑定（都是 T2 质量类）────────────────
  //
  // 位置很重要：这三条必须排在**接地与极性检查之后**。它们判的是「讲对/讲全」，
  // 而 patient_fact_ungrounded_* 判的是「有没有编造」——一份把病历否认的表现写成阳性依据的
  // M03，应当先因接地失败被驳回，而不是先报一句「主症没被病机节点承接」把真正的问题盖住。
  // 分层：T1 接地/极性 → T2 质量类，与 diagnosis-rejection-tiers.ts 的分级一致。
  //
  // 主诉主症病位锚。既有的 location_classification_missing 只查**反方向**：证候文字里写了病位、
  // items 却空着。正方向——主症所在部位压根没进 items——服务端从来没查过，它只以提示词与
  // 独立复核的「主诉主症锚定审计」指令形式存在，两处都是说给模型听的话。
  //
  // 实测（甲方复测第 3 例，产后血虚头痛）：病位输出「脾、心、清窍」。脾来自神疲乏力、
  // 心来自心悸，全是**伴随症状**；主诉「头痛2+月」所在的头部只以未受治理的「清窍」出现。
  // 病位一旦被兼症占据，治法与选方跟着兼症走，最终落到归脾汤。
  //
  // 判据只做加法：要求主症病位出现，不限制模型另外给出的肝脾肾等兼及病位；
  // 主症在受治理症状词表里查不到时返回空锚，本检查整体跳过（fail-open）。
  const anchor = chiefComplaintAnchor(clinicalContext);
  if (locationItems.length > 0 && !locationItemsCoverChiefComplaintAnchor(locationItems, anchor)) {
    return "location_chief_symptom_anchor_missing";
  }
  const therapyBindingIssue = m03TherapyCaseBindingIssue(reasoning, anchor);
  if (therapyBindingIssue) return therapyBindingIssue;
  // 需求3：辨病与辨证是两个判断，各自要有推理过程。此前二者共用 tcmDiagnosticRationale，
  // 病名归属的理由被证型推理挤掉——医生看到「不寐」却读不到为什么归入不寐而不是郁病或心悸。
  // 放在末尾且分级为 T2：缺一段辨病推理不影响结论可用性，应带批注受理而不是驳回整份 M03。
  const tcmDiseaseName = typeof reasoning.overview?.tcmDiseaseName === "string"
    ? reasoning.overview.tcmDiseaseName.trim()
    : "";
  if (tcmDiseaseName) {
    const diseaseRationale = typeof reasoning.overview?.tcmDiseaseRationale === "string"
      ? reasoning.overview.tcmDiseaseRationale.trim()
      : "";
    if (tcmRationaleStructurallyMissing(diseaseRationale)) {
      return "tcm_disease_rationale_missing";
    }
    const diseaseDifferentialIssue = m03TcmDiseaseDifferentialIssue(reasoning, tcmDiseaseName);
    if (diseaseDifferentialIssue) return diseaseDifferentialIssue;
  }
  // 经典方优先是本产品的既定策略，也决定 M04 能否拿到可编译基准方。漏锁不由服务端代选——选方是
  // 临床决策，仍归模型与医生——但服务端有权指出：模型对自己签名的证候留空了方名，而受控目录中
  // 存在满足正向充分性且可锁定的候选。放在最后，是因为这属策略层问题，结构性缺陷应先修完。
  if (missedLockableFormulaCandidates(reasoning).length > 0) return "formula_selection_missed_lockable";
  return undefined;
}

/**
 * m03SemanticIssue 的 T1 子集，为“带批注受理”提供硬门禁。
 *
 * 为什么不能只看 m03SemanticIssue 的返回值：它命中第一个问题就短路返回。返回一个 T3 原因码，
 * 只证明排在它前面的检查通过了；排在它后面的 T1 检查根本没有执行。所以受理前必须把 T1 子集
 * 完整跑一遍。
 *
 * ★ 本函数的核心不变量（改动前必读）★
 * 分级过滤（isSafetyReason）只允许用于两类位置：
 *   1) 本函数体内直接判定的单点检查 —— 跳过它等于“继续往下执行”，不会遗漏任何后续检查；
 *   2) 已证明其全部产出码都不是 T1 的辅助函数 —— 目前仅 m03WesternClinicalRationaleIssue
 *      （返回类型在源码中收敛为 missing / restatement 两个非 T1 码）。
 * 其余多码辅助函数一律按“绝对否决”处理：只要返回非空就阻断受理，不看分级。
 * 原因：这些函数内部同样短路。例如 m03WesternSupportIssue 的顺序是
 *   empty(T1) → tcm_pollution → demographic_padding → normal_vital_padding → nondiscriminating
 *   → historical_only(T1) → polarity_mismatch(T1)；
 * 若按分级丢弃 demographic_padding，polarity_mismatch（把病历已否认的事实反写成阳性依据）
 * 就永远不会被执行到。m03ResolutionContractIssue（*_basis_ungrounded）与
 * m03SevenStageInferenceIssue（nature_dimension_insufficient）有同样的结构。
 *
 * 实现约束：本函数只调用 m03SemanticIssue 已经在用的同一批判定函数，不重写任何谓词——
 * 安全规则在本仓库只存在一份。isSafetyReason 由调用方注入（diagnosis-rejection-tiers 的
 * rejectionTier），使分级表保持唯一事实来源，且本文件不反向依赖它、不产生循环引用。
 * 默认谓词为 () => true（全部视为安全承重），漏注入时退化为完全等价于绝对否决，fail-closed。
 *
 * 维护要求：往 m03SemanticIssue 里新增任何安全承重检查时，必须同步加到这里。
 */
/**
 * M03 硬安全合同。调用方传入的 isSafetyReason 谓词**必须**生效：此前它被 `void` 掉，
 * 于是本函数把 tier 表明确判为非安全的码（chain_incomplete=T2）也当作硬安全项返回，
 * 而带批注受理的前提是 safetyIssue 为空 —— 两个判定源对同一个码给出相反结论，
 * 结果是整条受理路径成为死代码（实测线上从未触发过一次），凡是链节点措辞不稳的病例
 * 一律归零，医生拿不到任何辨证结果。
 *
 * 跳过非安全码后**继续检查后续项**，而不是就此返回 undefined —— 否则一个靠前的非安全码
 * 会掩盖它后面真正的安全项（如事实接地失败），那才是危险的放宽。
 */
export function m03SafetyContractIssue(
  reasoning: M03ReasoningLike | null | undefined,
  clinicalContext = "",
  isSafetyReason: (reason: string) => boolean = () => true,
): string | undefined {
  const skipped = new Set<string>();
  for (let guard = 0; guard <= 24; guard += 1) {
    const issue = m03HardContractIssue(reasoning, clinicalContext, skipped);
    if (!issue) return undefined;
    // 谓词只能放宽**文档质量类**的码，绝不能放宽硬安全集合：传入一个恶意或有缺陷的
    // 「全部非安全」谓词时，stage/formula_not_null/chain_empty/事实接地失败等仍必须绝对阻断。
    // 若内部再次给出已跳过的码，说明它不响应跳过——直接返回，宁可严格也不空转。
    if (m03AbsoluteSafetyCode(issue) || skipped.has(issue) || isSafetyReason(issue)) return issue;
    skipped.add(issue);
  }
  return undefined;
}

/**
 * M03 绝对硬核安全码：任何谓词都不能放宽的集合。
 *
 * 这里此前是反着写的——「可豁免白名单」只收 chain_incomplete，其余一律按安全码返回。
 * 后果是与 diagnosis-rejection-tiers 的分级表**分叉成两套权威**：tier 表判 T2 的
 * patient_fact_ungrounded_*_literal（副词重组）、followup_safety_net_not_actionable
 * 在这里仍被当成安全项，带批注受理的 tierSafetyIssue 恒非空、整条受理路径对这些码是
 * 死路径。实测终版 50 例的全部 4 次 M03 归零，终结码全是 tier 表明说可受理的 T2 码。
 *
 * 改为**绝对核黑名单**：结构缺失（stage/chain_empty/主证病机治法占位）、剂量越界内容、
 * 事实极性相反、中性舌象编造、当前阳性锚点缺失——这些无论哪套分级表都不许放。
 * 其余码交给调用方谓词（isSafetyRejection = tier 表，default-deny：未分级即 T1 即阻断）。
 * 双保险语义不变：豁免仍需「不在绝对核」且「tier 判非 T1」同时成立；
 * 变化只是绝对核不再吞掉 tier 表已明确分级的文档质量码。
 */
function m03AbsoluteSafetyCode(code: string): boolean {
  return code === "stage" ||
    code === "formula_not_null" ||
    code === "dose_level_content" ||
    code === "chain_empty" ||
    code === "primary_syndrome_unstable" ||
    code === "overall_pathogenesis_unstable" ||
    code === "therapy_method_missing" ||
    code === "neutral_tongue_only" ||
    code === "tcm_syndrome_current_fact_missing" ||
    /_polarity$/.test(code);
}

function m03HardContractIssue(
  reasoning: M03ReasoningLike | null | undefined,
  clinicalContext: string,
  skipped: ReadonlySet<string>,
): string | undefined {
  const emit = (code: string): string | undefined => (skipped.has(code) ? undefined : code);
  if (!reasoning || reasoning.stage !== "diagnose") return "stage";
  const chain = reasoning.pathogenesis?.chain || [];
  if (reasoning.formula != null) { const e = emit("formula_not_null"); if (e) return e; }
  if (m03ContainsDoseLevelInstruction(reasoning, clinicalContext)) { const e = emit("dose_level_content"); if (e) return e; }
  if (!chain.length) { const e = emit("chain_empty"); if (e) return e; }

  // Hard M03 safety is deliberately narrower than the full documentation-quality contract.
  // A Western evidence-list formatting defect, a missing optional location/nature classification,
  // or an incomplete differential paragraph must never erase a grounded TCM chain. What remains
  // load-bearing is: a real non-placeholder syndrome, a non-empty fact→mechanism→therapy chain,
  // exact chart grounding/polarity, and an actionable follow-up safety net.
  const syndrome = typeof reasoning.overview?.primarySyndrome === "string"
    ? reasoning.overview.primarySyndrome.trim()
    : "";
  if (!syndrome || isUnstableM03CoreText(syndrome)) { const e = emit("primary_syndrome_unstable"); if (e) return e; }
  const overallPathogenesis = typeof reasoning.overview?.overallPathogenesis === "string"
    ? reasoning.overview.overallPathogenesis.trim()
    : "";
  if (!overallPathogenesis || isStructurallyEmptyM03CoreText(overallPathogenesis)) { const e = emit("overall_pathogenesis_unstable"); if (e) return e; }
  const overallMethod = typeof reasoning.therapy?.overallMethod === "string"
    ? reasoning.therapy.overallMethod.trim()
    : "";
  if (!overallMethod || isUnstableM03CoreText(overallMethod)) { const e = emit("therapy_method_missing"); if (e) return e; }
  if (chain.some((item) =>
    typeof item.patientFact !== "string" ||
    !item.patientFact.trim() ||
    typeof item.syndromeEvidence !== "string" ||
    !item.syndromeEvidence.trim() ||
    typeof item.pathogenesis !== "string" ||
    isUnstableM03CoreText(item.pathogenesis) ||
    typeof item.therapyDirection !== "string" ||
    isUnstableM03CoreText(item.therapyDirection)
  )) { const e = emit("chain_incomplete"); if (e) return e; }
  if (chain.every((item) => isNeutralTongueOnlyFact(item.patientFact))) { const e = emit("neutral_tongue_only"); if (e) return e; }
  if (clinicalContext && !hasCurrentPositiveTcmAnchor(reasoning)) { const e = emit("tcm_syndrome_current_fact_missing"); if (e) return e; }
  if (clinicalContext) {
    const groundingIssue = ungroundedPatientFactReason(reasoning, clinicalContext);
    if (groundingIssue) { const e = emit(groundingIssue); if (e) return e; }
  }
  if (!isActionableFollowupSafetyNet(reasoning.management?.followupSafetyNet)) { const e = emit("followup_safety_net_not_actionable"); if (e) return e; }
  return undefined;
}

export function isStableM03Reasoning(reasoning: M03ReasoningLike | null | undefined, clinicalContext = "", visibleContent = ""): boolean {
  return m03SemanticIssue(reasoning, clinicalContext, visibleContent) == null;
}

type M04ReasoningLike = {
  stage?: unknown;
  overview?: { primarySyndrome?: unknown; overallPathogenesis?: unknown; recommendedFormulaDirection?: unknown };
  therapy?: { overallPrinciple?: unknown };
  formula?: {
    candidates?: Array<{
      name?: unknown;
      formulaNames?: unknown;
      constructionType?: unknown;
      modificationStatus?: unknown;
      therapyMatch?: unknown;
      herbs?: Array<{ name?: unknown; dose?: unknown; role?: unknown; prescriptionRole?: unknown; targetKind?: unknown; targetRef?: unknown; structureRole?: unknown; targetPathogenesis?: unknown; function?: unknown; isToxic?: unknown; decoctionRequirement?: unknown }>;
      decoction?: {
        doseCount?: unknown;
        dosesPerDay?: unknown;
        administrationTimesPerDay?: unknown;
        method?: unknown;
        course?: unknown;
        followUpNode?: unknown;
      };
    }>;
    modifications?: Array<{ trigger?: unknown; targetPathogenesis?: unknown; action?: unknown; herbName?: unknown; doseOrHandling?: unknown; reason?: unknown; riskNote?: unknown }>;
  } | null;
  nonPharma?: {
    diet?: unknown;
    lifestyle?: unknown;
    emotion?: unknown;
    tcmTreatments?: Array<{ projectCode?: unknown; targetRef?: unknown; targetPathogenesis?: unknown; assessmentPositioning?: unknown; protocolStatus?: unknown; protocolGap?: unknown; treatmentContent?: unknown; suggestedSitesOrPoints?: unknown; scheduleSuggestion?: unknown; techniqueBoundary?: unknown; protocolSource?: unknown; operatorRequirement?: unknown; requiredChecks?: unknown; availability?: unknown; riskLevel?: unknown; recommendationMode?: unknown; executable?: unknown; clinicianReviewRequired?: unknown }>;
    // 刻意不声明 precautions：合同层不校验注意事项，声明它只会诱导后人在这里加驳回码。
  } | null;
};

function normalizedModificationTrigger(value: string): string {
  return value
    // 交付写法「本例已见X」（补写的加减、教材条件本例已有时）说的就是病历里的 X（第四十六轮：这个前缀让补写的现有表现加减认不出是病历表现，
    // 按备用加减的严格方向核对被拦，new45-n07「胸闷：加瓜蒌」）。
    .replace(/^本例已见/u, "")
    .replace(/^(?:患者|主诉|现病史|问诊补充|当前|目前)[：:\s]*/g, "")
    .replace(/[\s，,。；;：:、（）()【】\[\]“”"']/g, "")
    .trim();
}

/**
 * 加减行的剂量栏（2026-10-13 起允许带剂量）。此前一律不许带——自由文本会变成绕过审方的剂量通道。
 * 现在只接受一种形态：「加」某味药、单一数值加 g、且落在该药的药典内服范围内（服务端编译时写入）。
 * 其余形态（范围、片/枚、文字说明、减味行带剂量、药典无范围的药带剂量）仍按未经审方的剂量驳回；
 * 调整行的目标量与加味同核药典上限；减味不带克数。
 * trigger / reason / riskNote 等文字里出现克数同样驳回，那条检查不变。
 */
export function modificationDoseWithinPharmacopoeia(doseOrHandling: unknown, herbName: string, action: string): boolean {
  if (doseOrHandling == null) return true;
  if (typeof doseOrHandling !== "string") return false;
  const text = doseOrHandling.trim();
  if (!text) return true;
  if (action !== "加" && action !== "调整") return false;
  const match = /^(\d{1,3}(?:\.\d)?)g$/.exec(text);
  if (!match) return false;
  // 炮制品名（炒麦芽）知识库没有单列剂量时按生品的药典剂量核（与编译器 modificationAddDose 同一口径，非毒性药才这样借）。
  const processedBase = getTcmHerbDoseLimit(herbName) ? undefined : ordinaryProcessedBaseHerbName(herbName);
  const limit = getTcmHerbDoseLimit(processedBase && !getTcmHerbGenerationSafetyProfile(processedBase).isToxic ? processedBase : herbName);
  const min = typeof limit?.min === "number" ? limit.min : undefined;
  const max = typeof limit?.max === "number" ? limit.max : undefined;
  if (max == null || !(max > 0)) return false;
  const dose = Number(match[1]);
  // 儿童折算后的剂量低于成人下限是正常的，所以只卡上限。
  return dose > 0 && dose <= max && (min == null || dose >= 0.5);
}

/** 加减的触发条件是已定证型在教材里的一条加减，且所加的药在该条里。编译器、最终合同与定稿前的方向过滤共用这一判据。 */
/** 两个写法是不是同一味药（乌贼骨/海螵蛸）。教材加减的比对一律用它。 */
export function sameHerbIdentity(left: string, right: string): boolean {
  const a = canonicalTcmHerbIdentity(left);
  return Boolean(a) && a === canonicalTcmHerbIdentity(right);
}

/** M03 定下的基础方（证名查不到教材行时，教材加减按这张方找）。 */
function priorFormulaNames(prior: M03ReasoningLike): string[] {
  const names = (prior.overview as { recommendedFormulaNames?: unknown } | undefined)?.recommendedFormulaNames;
  return Array.isArray(names) ? names.filter((name): name is string => typeof name === "string") : [];
}

export function isTextbookConditionalModification(trigger: unknown, herbName: string, prior: M03ReasoningLike): boolean {
  // 借别的病的行不算本证教材条目：条件说的不是这一证的变化，要过方向核对（第三十三轮）。
  const match = textbookModificationMatch(
    String(prior.overview?.tcmDiseaseName || ""), String(prior.overview?.primarySyndrome || ""), String(trigger || ""), herbName, sameHerbIdentity,
    priorFormulaNames(prior),
  );
  return Boolean(match) && !match?.crossDisease;
}

export function finalModificationTriggerGrounded(
  trigger: string,
  prior?: M03ReasoningLike | null,
): boolean {
  if (!prior) return false;
  // 已定证型在教材里的一条加减（「若恶寒甚」）是合格的条件句触发，不要求病历里已经出现。
  if (textbookModificationMatch(String(prior.overview?.tcmDiseaseName || ""), String(prior.overview?.primarySyndrome || ""), trigger, undefined, undefined, priorFormulaNames(prior))) return true;
  // 模型按本证常见兼症写的条件式加减（与编译器同一判据）。
  if (conditionalModificationWithoutTextbook(trigger)) return true;
  if (/(?:^|[，,；;])\s*(?:若|如|当|一旦)|复诊时|接诊时核实|症状变化时|出现时|加重时|未缓解时|以后出现/.test(trigger)) return false;
  const normalizedTrigger = normalizedModificationTrigger(trigger);
  if (normalizedTrigger.length < 2) return false;
  const anchors = [
    ...nonEmptyStringList(prior.overview?.primarySyndromeBasis),
    ...nonEmptyStringList(prior.westernDiagnosis?.primary?.supportingFacts),
    ...(prior.pathogenesis?.chain || []).flatMap((node) => typeof node.patientFact === "string" ? [node.patientFact] : []),
  ];
  return anchors.some((anchor) => {
    const normalizedAnchor = normalizedModificationTrigger(anchor);
    return normalizedAnchor.length >= 2 && (
      normalizedTrigger.includes(normalizedAnchor) || normalizedAnchor.includes(normalizedTrigger)
    );
  });
}

type TcmTherapyConcept =
  | "qi_tonify" | "blood_nourish" | "calm_spirit" | "spleen_support"
  | "qi_regulate" | "heat_clear" | "phlegm_resolve" | "damp_resolve"
  | "yang_warm" | "yin_nourish" | "exterior_release" | "blood_move"
  | "purge" | "astringe" | "hemostasis" | "cough_relieve"
  | "food_resolve" | "wind_extinguish" | "orifice_open" | "mass_soften"
  | "menstrual_regulate";

// The concept regexes below are the contract-side therapy vocabulary; the generator-side prompt
// mapping (THERAPY_HERB_CATEGORY_RULES in diagnosis-prompts.ts) and the knowledge-base function
// texts must map onto the SAME concepts or a clinically correct emperor fails the deterministic
// emperor-therapy alignment check. Keep the two sides aligned at class level: cover the standard
// synonym families the KB function texts actually use (凉散风热/疏散风热, 下气/宽中/除满, 消痰,
// 醒脾, 消积) and the KB CATEGORY labels that appear in category-only records (补阴药/补血药 —
// e.g. 麦冬/枸杞子 carry only ["补虚药","补阴药"], so without 补阴 the emperor-knowledge gate
// rejects the canonical 养阴 emperors the prompt shortlist itself recommends). 补虚药 stays
// unmapped: it spans 气血阴阳 and cannot be assigned one concept conservatively. Do NOT widen
// the HIGH_IMPACT concepts below (heat_clear, yang_warm, blood_move, purge, orifice_open,
// mass_soften) without auditing every herb whose function text would newly match — a wider
// high-impact regex turns into new fail-closed false positives.
const TCM_THERAPY_CONCEPTS: ReadonlyArray<[TcmTherapyConcept, RegExp]> = [
  ["qi_tonify", /补(?:中|脾|肺|肾)?气|益(?:中|脾|肺|肾)?气|大补元气|扶正|升阳|举陷|固表|培[元本土]|补虚|益胃|扶脾|健胃|补火|补益法?(?![^，。；;]*(?:精|阴|血))|扶元|益火生土|提壶揭盖/],
  ["blood_nourish", /养(?:心|肝)?血|补(?:心|肝)?血|益血|生血|补血|和血|调营|养营|滋血|补益精血|理血/],
  ["calm_spirit", /安神|宁心|宁神|养心|定志|镇惊|安魂|定魄|重镇|清心除烦/],
  ["spleen_support", /健脾|补脾|益脾|补益心脾|健运|运化|运脾|醒脾|调理脾胃|调理肠胃|养胃和中|和中|抑肝扶脾|理脾/],
  ["qi_regulate", /理气|行气|疏肝|解郁|开郁|调畅气机|下气|降气|宽中|除满|消胀|除痞|行滞|破气|顺气|和胃|降逆|宽胸|调气|利气|宣通气机|辛开苦降|舒筋|宣痹|疏泄|和解|表里双解|平调寒热|寒温并用|开达膜原|交通心肾|逆流挽舟|开噤|通关|调和营卫|调和肝脾/],
  // 「退热」被刻意排除：它是疗效目标词，不是方法词——辛温解表（桂枝汤解肌退热）、甘温除热
  // 同样以退热为目标。目标词进方法表的后果是 required 被塞进 heat_clear，方中每一味温药
  // 都触发方向对立否决（实测网络医案 42：调和营卫，解肌退热 → 桂枝被判 yang_warm 对立 → 0 味）。
  ["heat_clear", /清热|泻火|凉血|解毒|辛凉|清[泄泻宣透利](?!湿)|清(?:肺|肝|心|胃|营|暑|肠|胆|骨|金|气|血)|泄热(?!因)|除烦|降火|潜降虚火|泻[肺肝心胃肠胆火]|清化(?![^，。；;]{0,2}痰)|清解|气血双清|泻南补北|佐金平木|寒因寒用/],
  ["phlegm_resolve", /化痰|祛痰|涤痰|豁痰|消痰|化饮|蠲饮|除痰|截疟|涌吐|吐法|催吐|消石/],
  ["damp_resolve", /利湿|渗湿|利水|祛湿|燥湿|化湿|化寒湿|散寒湿|除湿|分消|逐水|退黄|化浊|泄浊|利尿|通淋|渗利|淡渗|祛暑|清暑|开鬼门|洁净府|滑利窍道|宣通三焦/],
  // 同构：温补类动词与「阳」被脏腑名隔开（补肾壮阳、温补肾阳已可解析，补肾壮阳此前不能）。
  // 「胃」与「暖胃」是 2026-08-16 补入。此前 温(?:中|肾|里|肺|经|化|补|通|养) 里独缺「胃」、
  // 暖宫有而暖胃无，于是**温胃解析为空**——藏菖蒲（药典「温胃，消炎止痛」，中医师终审取
  // 「温胃，止痛」）因此进不了功效表。
  // 依据：温里回阳法 = 温中祛寒 + 回阳救逆；温中祛寒「是治疗中焦虚寒的方法」；
  // 「若胃中虚寒，浊阴上逆，又当温中祛寒与降逆法同用」（中医百科·温里回阳法）。
  // 温胃法（温胃散寒）适用于胃寒证，常用吴茱萸汤、良附丸——即温中祛寒施于胃，同族。
  // 爆炸半径实测（遍历 695 味）：含「温胃」者 1 味（厚朴，已由其他功效词解析出 yang_warm，
  // 不依赖本词）、含「暖胃」者 0 味 ⇒ **收词后新增匹配 0 味**，实际影响面仅藏菖蒲一味。
  ["yang_warm", /温阳|扶阳|回阳|散寒|辛温|温(?:中|胃|肾|里|肺|经|化|补|通|养)|补阳|[温补][补益]?[肾脾心]{1,2}阳|壮阳|益火|引火归[原元]|辛甘化阳|温脏|暖宫|暖胃|温下|甘温除(?:大)?热|热因热用/],
  // 「补益动词 + 脏腑 + 阴阳」是中医治法的高频构词，动词与「阴」被脏腑名隔开：
  // 滋补肾阴、滋养肝阴、滋补肝肾、补益肝肾、滋肾养肝。原正则只认紧邻的「滋阴/补阴」，
  // 这些写法一律解析为空集 —— 实测腰痛-肾阴虚：M03 治法「滋补肾阴，壮水制火」，
  // M04 的 requiredTherapyConcepts 为空，整方以 transparent_therapy_unresolved 作废、0 味。
  // 脏腑名用有限枚举而不是通配，避免把无关文本吞进来。
  ["yin_nourish", /滋阴|养阴|育阴|生津|增液|补阴|润燥|润肺|濡润|清燥|[滋养补][补养益]?[肝肾心肺胃脾]{1,2}阴|[滋补][补养益]?[肝肾心肺胃脾]{1,2}(?=[肝肾心肺胃脾])|补益[肝肾心肺脾][肝肾心肺脾]|滋[肝肾][养补][肝肾]|壮水|大补真阴|坚阴|酸甘化阴|金水相生|滋补[肾精]{1,2}|补[肾益]{1,2}精|益精|填精/],
  ["exterior_release", /解表|祛风|疏风|疏散风邪|疏风散邪|发散风寒|发散风热|疏散风热|凉散风热|疏风散热|散风|解肌|透疹|透表|发汗|疏解|辛散|求汗|轻宣|宣散|治风法|解肌/],
  // 通经(?!脉)：「通经」作为活血概念指通(月)经、通经络；而「温通经脉」是「温通 + 经脉」，
  // 表达的是温阳通脉，不是活血。两者只差一个「脉」字，方向却不同。少了这个否定前瞻，桂枝的
  // 药典功用句「温通经脉，助阳化气」会让它在**肾阳虚证（治法：温补肾阳，化气利水）**里被判
  // 「活血方向未成立」而驳回——桂枝正是金匮肾气丸的法定组成，M03 也确实锁了金匮肾气丸。
  // 实测驳回码：candidate_0_transparent_therapy_herb_4_unsupported_high_impact_yang_warm_blood_move。
  ["blood_move", /活血|化瘀|行瘀|破血|祛瘀|散瘀|消瘀|逐瘀|行血|化癥|消癥|破癥|通脉|通络|和络|通经(?!脉)|(?:气血|血行|血脉)(?:运行|畅行|周行|流通)|调[和畅][^，。；;]{0,6}气血/],
  ["purge", /通便|泻下|攻下|逐水|通腑|急下|消导法?|杀虫|驱蛔|安蛔|以毒攻毒|通因通用/],
  // 固经/固冲/固摄/止崩 与 摄血：妇科调固类治法。这些动词上一轮已进 TCM_THERAPY_ANCHOR
  //（管 M03 病机链锚定），但概念表没同步——M03 治法「调理冲任，固经调冲」通过链锚定后，
  // M04 侧 requiredTherapyConcepts 解析为空集，每一版候选都被 transparent_therapy_unresolved
  // 整方驳回（实测 月经先期-血热 三连拒 0 味）。锚点表与概念表是同一词汇域的两张投影，
  // 扩一张必须同步另一张（test-therapy-vocabulary-sync 的 GYN_THERAPY_PHRASES 钉住本类）。
  ["astringe", /收涩|敛汗|固涩|固精|止带|固经|固冲|固摄|止崩|涩肠|涩精|固脱|固护|固脬|缩尿|止遗|敛[肺阴疮]|收敛|塞因塞用/],
  ["hemostasis", /止血|凉血止血|化瘀止血|摄血/],
  ["cough_relieve", /止咳|平喘|宣肺|肃肺|降肺|开宣肺气|宣(?:通|畅|降)肺气|纳气|敛肺|降气|定喘/],
  ["food_resolve", /消食|导滞|健胃|消积|化积|消谷|运食/],
  ["wind_extinguish", /息风|熄风|止痉|解痉|平肝|潜阳|定痫|定惊|镇肝|柔肝/],
  ["orifice_open", /开窍|醒神/],
  ["mass_soften", /软坚|散结/],
  // 调经/调冲任：妇科月经病的核心治法方向（非高影响）。没有它，「调理冲任」类治法解析不出
  // 任何概念，M04 的方向覆盖与配伍正向相关全部失效；当归/香附/益母草等「调经」功用药也无法
  // 以该方向落实正向相关。
  ["menstrual_regulate", /调经|调冲任|理冲任|调理冲任|调摄冲任|安冲|调冲|安胎|通乳|种子|下胎|催生/],
];

function tcmTherapyConcepts(text: string): Set<TcmTherapyConcept> {
  return new Set(TCM_THERAPY_CONCEPTS.filter(([, pattern]) => pattern.test(text)).map(([concept]) => concept));
}

export function affirmedTcmTherapyConcepts(text: string): Set<TcmTherapyConcept> {
  const concepts = new Set<TcmTherapyConcept>();
  for (const clause of clinicalClauses(text)) {
    if (isNegatedClinicalClause(clause)) continue;
    for (const concept of tcmTherapyConcepts(clause)) concepts.add(concept);
  }
  return concepts;
}

function affirmedTcmTherapyAnchors(text: string): Set<string> {
  return new Set(clinicalClauses(text)
    .filter((clause) => !isNegatedClinicalClause(clause))
    .flatMap((clause) => clause.match(new RegExp(TCM_THERAPY_ANCHOR.source, "g")) || []));
}

const HIGH_IMPACT_THERAPY_CONCEPTS = new Set<TcmTherapyConcept>([
  "heat_clear",
  "yang_warm",
  "blood_move",
  "purge",
  "orifice_open",
  "mass_soften",
]);

// 高影响门的**药侧触发**收窄口径。治法侧的方向声明判定（affirmedTcmTherapyConcepts）仍用
// TCM_THERAPY_CONCEPTS 全口径：治法写「润肠通便」时 purge 照常算已声明，麻子仁丸类不受影响；
// 君药方向覆盖（emperor_*）与配伍正向相关也不经本表，当归仍可按养血/和血方向入方。
//
// 收窄依据（对 695 味知识库全量审计，见 test-therapy-vocabulary-sync 的触发侧钉表）：
// - 润肠通便：润下类兼功（当归/桃仁/苦杏仁/肉苁蓉/黑芝麻/核桃仁/锁阳/亚麻子/罗汉果，仅此
//   9 味变化），不构成攻下身份；真攻下（大黄「泻下攻积」/芒硝/甘遂「逐水」/番泻叶）经
//   泻下|攻下|逐水 或「泻下药」分类照常触发。实测反例：心脾两虚锁定归脾汤后，方中当归被判
//   unsupported_high_impact_blood_move_purge，透明降级路径整方 0 味。
// - 补血活血/养血活血：和血类固定搭配（全量审计仅当归变化），不构成破血逐瘀身份；丹参
//   「活血祛瘀」、川芎「活血行气」的独立「活血」照常触发。
// 模型显式为该味声明了高影响方向时（intended 命中），收窄失效、门禁照常执行。
// - 温阳（2026-10-12 线上实测）：姜半夏的分类「温化寒痰药」里的「温化」、苍术功用「祛风散寒」里的
//   解表散寒，把这两味化痰/燥湿药判成高影响温阳药；在没有寒象的病例里它们被判「温阳无依据」(T1)，
//   修复轮把姜半夏换成苍术又撞同一道门，整方 0 味（10/8 14:54）。695 味全量审计仅 16 味变化：
//   温化寒痰类 12 味（半夏/姜半夏/制天南星/天南星/胆南星/旋覆花/白前/皂角刺/猫爪草/金沸草/大皂角/
//   猪牙皂）与解表散寒 4 味（苍术/苍耳子/灯盏细辛/积雪草）；干姜/附子/肉桂/吴茱萸等温里药照常触发。
const HIGH_IMPACT_HERB_TRIGGER_OVERRIDES: ReadonlyArray<[TcmTherapyConcept, RegExp]> = [
  ["blood_move", /(?<!补血)(?<!养血)活血|化瘀|行瘀|破血|通经(?!脉)|(?:气血|血行|血脉)(?:运行|畅行|周行|流通)|调[和畅][^，。；;]{0,6}气血/],
  ["purge", /(?<!润肠)通便|泻下|攻下|逐水|通腑/],
  ["yang_warm", /温阳|扶阳|回阳|(?<!祛风)(?<!发散风)(?<!疏风)(?<![散祛]风)散寒|辛温(?!解表)|温(?:中|胃|肾|里|肺|经|补|通|养)|补阳|[温补][补益]?[肾脾心]{1,2}阳|壮阳|益火|引火归[原元]|辛甘化阳|温脏|暖宫|暖胃|温下|甘温除(?:大)?热|热因热用/],
];

/**
 * 在药材知识文本（功用 ∪ 分类 ∪ 风险画像）上，共享词表命中但触发口径不命中的高影响方向。
 * 这些方向从该药的高影响**身份**里剔除；显式声明（intended）该方向时不剔除，门禁照常。
 */
function highImpactTriggerNarrowedOut(
  name: string,
  intended?: ReadonlySet<TcmTherapyConcept> | null,
): Set<TcmTherapyConcept> {
  const text = [
    herbKnowledgeFunctionText(name),
    ...getTcmHerbFunctionCategories(name),
    getTcmHerbRiskProfile(name),
  ].join("；");
  const out = new Set<TcmTherapyConcept>();
  for (const [concept, trigger] of HIGH_IMPACT_HERB_TRIGGER_OVERRIDES) {
    if (intended?.has(concept)) continue;
    const shared = TCM_THERAPY_CONCEPTS.find(([item]) => item === concept)?.[1];
    if (shared?.test(text) && !trigger.test(text)) out.add(concept);
  }
  return out;
}

function herbKnowledgeFunctionText(name: string): string {
  // Controlled pharmacopoeia supplements live in tcm-knowledge so every consumer (validator,
  // reviewer payload, prompt shortlist and visible table) uses one authoritative function text.
  return getTcmHerbFunctionText(name);
}

function herbTherapyConcepts(name: string): Set<TcmTherapyConcept> {
  return tcmTherapyConcepts([
    herbKnowledgeFunctionText(name),
    ...getTcmHerbFunctionCategories(name),
  ].join("；"));
}

function herbHighImpactConcepts(name: string, declaredFunction?: string): Set<TcmTherapyConcept> {
  const categoryConcepts = tcmTherapyConcepts(getTcmHerbFunctionCategories(name).join("；"));
  const fullFunctionConcepts = tcmTherapyConcepts(herbKnowledgeFunctionText(name));
  const riskConcepts = tcmTherapyConcepts(getTcmHerbRiskProfile(name));
  const intendedConcepts = declaredFunction?.trim()
    ? tcmTherapyConcepts(declaredFunction)
    : null;
  // A multi-action herb is governed by the action actually declared for this prescription. This
  // keeps secondary catalog effects from becoming false positives while still catching an
  // explicitly selected direction such as 乌药“温肾散寒”. A declared intent that carries no
  // therapy-direction vocabulary at all (e.g. 调和诸药/协调药性 for a 使药) claims no high-impact
  // action either: for category-covered herbs the primary actions stay governed through their
  // categories/risk/governed mapping, and only the unrelated secondary function-text actions are
  // dropped (this is what wrongly flagged 甘草“清热解毒” and 党参“清肺” on harmonizer rows).
  // Herbs with NO categories keep the full conservative expansion — their function text is the
  // only knowledge source. If the intended action is absent, retain the conservative
  // server-owned specialist mapping until the row is fully structured.
  const knowledgeConcepts = new Set([...categoryConcepts, ...fullFunctionConcepts, ...riskConcepts]);
  const intendedMatchesKnowledge = Boolean(intendedConcepts && [...intendedConcepts].some((concept) => knowledgeConcepts.has(concept)));
  const intendedKnowledgeConcepts = intendedConcepts && intendedMatchesKnowledge
    ? [...fullFunctionConcepts, ...riskConcepts].filter((concept) => intendedConcepts.has(concept))
    : intendedConcepts && intendedConcepts.size > 0
      ? [...fullFunctionConcepts, ...riskConcepts]
      : intendedConcepts
        ? (categoryConcepts.size > 0 ? [...riskConcepts] : [...fullFunctionConcepts, ...riskConcepts])
        : [...fullFunctionConcepts].filter((concept) => concept === "orifice_open" || concept === "mass_soften");
  const governedConcepts = getTcmHerbGovernedHighImpactConcepts(name)
    .filter((concept) => !intendedConcepts || !intendedMatchesKnowledge || intendedConcepts.has(concept));
  const opposingKnowledgeConcepts = intendedConcepts
    ? [...knowledgeConcepts].filter((knowledgeConcept) => OPPOSING_THERAPY_CONCEPTS.some(([left, right]) =>
        (knowledgeConcept === left && intendedConcepts.has(right)) ||
        (knowledgeConcept === right && intendedConcepts.has(left))))
    : [];
  const narrowedOut = highImpactTriggerNarrowedOut(name, intendedConcepts);
  return new Set([...categoryConcepts, ...intendedKnowledgeConcepts, ...governedConcepts, ...opposingKnowledgeConcepts]
    .filter((concept) => HIGH_IMPACT_THERAPY_CONCEPTS.has(concept) && !narrowedOut.has(concept)));
}

function requiredTherapyConcepts(prior: M03ReasoningLike | null | undefined): Set<TcmTherapyConcept> {
  const chain = prior?.pathogenesis?.chain || [];
  const subTherapies = prior?.therapy?.subTherapies || [];
  // 「已锁定治法方向」必须取 M03 签名载荷里的**全部**治法字段。此前只读 overallPrinciple
  // 与链条方向，不读 overallMethod / subTherapies——实测网络医案 37（自汗）：M03 自己写了
  // overallMethod「益气固表，温阳敛汗」、subTherapy「温阳固卫」，高影响门却判方中温阳药
  // yang_warm 未成立、整方 0 味。同一窄口径此前已在君臣支撑率上修过一次（那里单独补了
  // overallMethod），说明按消费点逐个补是补不完的——收敛到这里，所有读「已锁定方向」的
  // 门禁（高影响、君药、覆盖率、支撑率、短名单注入）共用同一个全集。
  // overallPrinciple 常是「标本兼治/治病求本」这类原则语，解析为空是常态，其余字段才承载方向。
  return affirmedTcmTherapyConcepts([
    prior?.therapy?.overallPrinciple,
    prior?.therapy?.overallMethod,
    ...subTherapies.map((sub) => (sub && typeof sub === "object" ? (sub as { therapy?: unknown }).therapy : undefined)),
    ...chain.map((node) => node.therapyDirection),
  ].map((value) => String(value || "").trim()).filter(Boolean).join("；"));
}

/**
 * 君药方向门禁**实际据以判定**的治法文本。导出，供修复提示复用。
 *
 * 立此函数是因为两侧曾经各取各的字段：门禁读 [P1.therapyDirection, therapy.overallMethod]，
 * 而 diagnosis-api 拼修复提示时读的是 [P1.therapyDirection, therapy.overallPrinciple]
 * ——**模型被要求满足一个没告诉它的条件**。实测某例提示写的是「清退虚热；暂不锁定剂量级治法」
 * （概念解析为空集），实际被检查的是 {qi_tonify, yin_nourish}。修复轮因此必然空转，
 * 一路烧到 fixpoint 或编排超时，医生最后拿到的是「未形成处方」。
 * 判据与提示必须同源；分成两处写，漂开只是时间问题。
 */
export function primaryPathogenesisTherapyText(prior: M03ReasoningLike | null | undefined): string {
  const chain = prior?.pathogenesis?.chain || [];
  const primaryNode = chain.find((node, index) => String(node.nodeId || `P${index + 1}`) === "P1") || chain[0];
  const concrete = [
    primaryNode?.therapyDirection,
    prior?.therapy?.overallMethod,
  ].map((value) => String(value || "").trim()).filter(Boolean).join("；");
  return concrete || String(prior?.therapy?.overallPrinciple || "").trim();
}

function primaryPathogenesisTherapyConcepts(prior: M03ReasoningLike | null | undefined): Set<TcmTherapyConcept> {
  return affirmedTcmTherapyConcepts(primaryPathogenesisTherapyText(prior));
}

// Current-heat facts documented in the signed M03 payload's own grounded fields: verbatim chain
// anchors, syndrome basis, western supporting facts, resolution reasons and uncertainty notes all
// carry record fragments. When any affirmed (non-negated) clause documents heat polarity, a
// heat_clear high-impact herb counts as supported even when the M03 therapy vocabulary does not
// literally contain 清热 verbs (e.g. 平肝潜阳 for 肝阳上亢 with 舌红苔薄黄 in the record).
// Conservative scope: only heat_clear gets this documented-facts channel — it stays high-impact,
// undocumented usage still rejects, and the opposing-direction invariant below is unchanged.
const GROUNDED_HEAT_FACT_PATTERN = /舌红|舌绛|苔黄|苔燥|少津|口干|口苦|口渴|潮热|盗汗|心烦|烦躁|尿黄|小便黄|大便秘结|便秘|发热|面红|目赤|咽痛|牙龈肿痛|脉数/;

// 「锁定方 + 基于症状的加减」是本产品的既定需求：医生开的是「麻黄汤加川芎」，川芎冲的是
// 患者已记录的**头身疼痛**，不是冲 M03 治法文本里有没有「活血」二字。此前高影响方向的成立
// 依据只认两样：M03 治法文本，以及仅对 heat_clear 开放的症状事实通道。于是一味有明确症状
// 指征的加味药会被判「方向未成立」，连带整张方作废——实测感冒-风寒束表锁麻黄汤：基准四味
// 齐全、川芎针对「头身疼痛」，全方 0 味。
//
// 因此把 heat_clear 那条既有通道推广成**全部高影响方向共用**的症状事实支撑表。这不是放宽
// 安全面，而是补回一条本该存在的成立依据：
//   · 事实来源仍限签名 M03 的 grounded 字段（chain 的 patientFact/syndromeEvidence、主证依据、
//     西医支持事实、病位病性判定理由与不确定项），不接受模型自由文本；
//   · 否定从句照常排除（「无口干」不支撑清热）；
//   · **对立方向一票否决不变**：清热证里的温阳药、温阳证里的清热药照旧驳回（OPPOSING 分支）；
//   · 剂量上下限、十八反十九畏、特殊人群、灵犀审方一条不减，君药方向仍须与 P1 对齐。
const THERAPY_CONCEPT_FACT_SUPPORT: ReadonlyArray<readonly [TcmTherapyConcept, RegExp]> = [
  ["heat_clear", GROUNDED_HEAT_FACT_PATTERN],
  // 痛证与瘀象是活血类加味的经典指征（川芎治头身痛、丹参治胸痹刺痛）。
  ["blood_move", /头痛|头身疼痛|身痛|身疼|肢体疼痛|关节疼痛|刺痛|痛处固定|夜间痛甚|拒按|舌暗|舌紫|紫暗|瘀斑|瘀点|舌下络脉|血块|经血有块|痛经|肌肤甲错|面色晦暗|脉涩|癥瘕|包块/],
  // 腑实/便秘是通下类加味的指征。
  ["purge", /便秘|大便秘结|大便干|大便干结|大便硬|数日未(?:解|行)|腹胀满|腹满痛|腹痛拒按|矢气不通|苔黄燥|苔焦/],
  // 寒象是温阳类加味的指征。**只收特异性里寒征**：舌淡、苔白、脉沉细在血虚/气虚里同样常见
  //（实测「舌淡脉细」的心肝血虚失眠，若把舌淡计入，附子会被判方向成立而放行——那是误放行）；
  // 恶寒同理排除，它是表证的主症，对应治法是解表而非温里。
  ["yang_warm", /畏寒|形寒|肢冷|四肢不温|手足不温|喜温(?:喜按|饮)?|得温则(?:减|舒|缓)|遇冷加重|冷痛|脘腹冷|五更泻|完谷不化|下利清谷|小便清长/],
  // 神昏窍闭是开窍类加味的指征。**只收真窍闭**：健忘、失眠多梦、心神不宁属安神范畴，
  // 让它们支撑开窍会把麝香、冰片一类放进普通失眠方。
  ["orifice_open", /神昏|昏迷|昏蒙|意识不清|谵语|窍闭|牙关紧闭|不省人事|中风闭证/],
  // 结块痰核是软坚散结类加味的指征。
  ["mass_soften", /瘰疬|痰核|癥瘕|积聚|包块|结节|肿块|甲状腺肿|乳癖|肝脾肿大/],
  // ── 以下为**非高影响**方向。本表原本只为高影响门禁而建，于是君臣支撑率那道门里，
  // 一味按症状加的解表药/敛汗药永远算不出依据——它既不在治法文本里，也没有事实通道可走。
  // 实测 3 例自汗案（治法「益气固表，敛汗止汗」，方为玉屏风散合牡蛎散类）全部因此 0 味：
  // 防风走表祛风，「背部常有恶寒感」「发热恶风」都已记录在案，却被判成不落在任何已成立方向上。
  // 高影响门禁只查它关心的那 6 个方向，多出来的条目对它是惰性的；这里补的是支撑率的分子。
  ["exterior_release", /恶风|恶寒|畏风|汗出恶风|鼻塞|流涕|喷嚏|头项强痛|周身酸痛|骨节疼痛|发热恶寒/],
  ["astringe", /自汗|盗汗|汗出|多汗|大汗|久泻|久痢|滑精|遗精|遗尿|尿频|带下清稀|崩漏|久咳/],
  ["calm_spirit", /失眠|不寐|入睡困难|多梦|易醒|心悸|怔忡|心烦|易惊|善惊|健忘|心神不宁/],
  ["cough_relieve", /咳嗽|干咳|咳痰|痰多|气喘|喘息|气促|胸闷憋气|咽痒/],
  ["spleen_support", /纳差|纳呆|食少|食欲不振|腹胀|脘痞|便溏|大便稀|完谷不化|食后腹胀/],
  ["qi_tonify", /乏力|倦怠|神疲|气短|懒言|动则气促|自汗|声低|面色㿠白|易感冒/],
  ["blood_nourish", /面色萎黄|面色无华|唇甲色淡|头晕目眩|爪甲不荣|经量少|经色淡|舌淡(?![^，。；;]{0,4}胖)/],
  ["yin_nourish", /五心烦热|潮热|盗汗|口干|咽干|舌红少苔|舌红无苔|少津|大便干结|脉细数/],
  ["damp_resolve", /苔腻|头重|身重|困重|肢体困重|水肿|浮肿|小便不利|带下量多|大便黏滞/],
  ["phlegm_resolve", /痰多|咳痰|喉中痰鸣|痰粘|苔厚腻|恶心欲呕|头晕目眩(?=[^，。；;]*痰)/],
  ["qi_regulate", /胁胀|胁痛|脘腹胀满|嗳气|太息|情志不畅|抑郁|烦躁易怒|嘈杂|痛无定处/],
];

/**
 * 签名 M03 已记录事实所支撑的高影响治法方向（症状指征通道）。
 * 与治法文本通道并列：两者任一成立即视为该方向已成立。
 */
/**
 * 本例**已成立**与**未成立**的高影响治法方向（2026-08-27，纠错器前移）。
 *
 * 与门禁 unsupportedHighImpactHerbScan 同源：那里判 `!required.has(c) && !factSupported.has(c)`
 * 就驳回，这里把同一对集合按高影响闭集投影出来给首轮提示用——判据只有一处，提示不再靠模型猜。
 *
 * 为什么前移：实测 M04 的时延大头是修复轮（每轮约 40–50s），而最高频的驳回码正是
 * herb_N_unsupported_high_impact_*（方里放了本例未成立方向的高影响药）。首轮就把清单
 * 给到模型，能整轮省掉这一次修复。与既有 doctrine 同条——提示必须携带门禁的真实判据
 *（见 missedLockableNames 与 governedFormulaBaselines 的注释）。
 */
export function highImpactTherapyDirectionStatus(
  prior: M03ReasoningLike | null | undefined,
): { established: TcmTherapyConcept[]; unsupported: TcmTherapyConcept[] } {
  const required = requiredTherapyConcepts(prior);
  const factSupported = priorDocumentedFactConcepts(prior);
  const established: TcmTherapyConcept[] = [];
  const unsupported: TcmTherapyConcept[] = [];
  for (const concept of HIGH_IMPACT_THERAPY_CONCEPTS) {
    if (required.has(concept) || factSupported.has(concept)) established.push(concept);
    else unsupported.push(concept);
  }
  return { established, unsupported };
}

export function priorDocumentedFactConcepts(prior: M03ReasoningLike | null | undefined): Set<TcmTherapyConcept> {
  const supported = new Set<TcmTherapyConcept>();
  const texts = groundedM03FactText(prior);
  if (!texts) return supported;
  for (const clause of clinicalClauses(texts)) {
    if (isNegatedClinicalClause(clause)) continue;
    for (const [concept, pattern] of THERAPY_CONCEPT_FACT_SUPPORT) {
      if (pattern.test(clause)) supported.add(concept);
    }
  }
  return supported;
}

/** 签名 M03 里可作为患者事实依据的 grounded 字段全集（两条支撑通道共用，避免口径漂移）。 */
function groundedM03FactText(prior: M03ReasoningLike | null | undefined): string {
  if (!prior) return "";
  const overview = prior.overview as { primarySyndromeBasis?: unknown } | undefined;
  const pathogenesis = prior.pathogenesis as {
    chain?: Array<{ patientFact?: unknown; syndromeEvidence?: unknown }>;
    uncertainties?: unknown;
    locationDifferentiation?: { resolutionReason?: unknown; basis?: unknown };
    natureDifferentiation?: { resolutionReason?: unknown; basis?: unknown };
  } | undefined;
  const westernPrimary = prior.westernDiagnosis?.primary as { supportingFacts?: unknown } | undefined;
  const uncertaintyTexts = (Array.isArray(pathogenesis?.uncertainties) ? pathogenesis!.uncertainties! : [])
    .flatMap((item) => {
      if (typeof item === "string") return [item];
      if (!item || typeof item !== "object" || Array.isArray(item)) return [];
      const row = item as { item?: unknown; reason?: unknown; affects?: unknown };
      return [row.item, row.reason, row.affects].filter((value): value is string => typeof value === "string");
    });
  return [
    ...(pathogenesis?.chain || []).flatMap((node) => [node.patientFact, node.syndromeEvidence]),
    ...(Array.isArray(overview?.primarySyndromeBasis) ? overview!.primarySyndromeBasis! : [overview?.primarySyndromeBasis]),
    ...(Array.isArray(westernPrimary?.supportingFacts) ? westernPrimary!.supportingFacts! : []),
    pathogenesis?.locationDifferentiation?.resolutionReason,
    pathogenesis?.locationDifferentiation?.basis,
    pathogenesis?.natureDifferentiation?.resolutionReason,
    pathogenesis?.natureDifferentiation?.basis,
    ...uncertaintyTexts,
  ].filter((value): value is string => typeof value === "string" && Boolean(value.trim())).join("；");
}

type HighImpactHerbLike = {
  name?: unknown;
  dose?: unknown;
  role?: unknown;
  prescriptionRole?: unknown;
  targetKind?: unknown;
  targetRef?: unknown;
  structureRole?: unknown;
  targetPathogenesis?: unknown;
  function?: unknown;
};

type ControlledCounterAssistanceStructure = {
  secondaryHerb: string;
  primaryHerb: string;
  requiredPrimaryConcept: TcmTherapyConcept;
  signedContext: RegExp;
  primaryDose: readonly [number, number];
  secondaryDose: readonly [number, number];
  minimumPrimaryToSecondaryRatio: number;
};

// Product-level counter-assistance governance. A prose label such as “反佐” grants no authority:
// the signed M03 context, paired ingredients, principal/secondary roles, structure target, and
// bounded dose relationship must all match. Add future verified pairs here instead of weakening the
// global cold/heat polarity invariant or accumulating case-text exceptions.
const CONTROLLED_COUNTER_ASSISTANCE_STRUCTURES: readonly ControlledCounterAssistanceStructure[] = [{
  secondaryHerb: "吴茱萸",
  primaryHerb: "黄连",
  requiredPrimaryConcept: "heat_clear",
  signedContext: /肝胃郁热|肝火(?:犯胃|横逆)|胃(?:热|火)[^；。]{0,16}(?:气逆|上逆|失降)/,
  primaryDose: [4, 5],
  secondaryDose: [2, 2],
  minimumPrimaryToSecondaryRatio: 2,
}];

function isControlledCounterAssistanceHerb(
  herbs: ReadonlyArray<HighImpactHerbLike>,
  herbIndex: number,
  prior: M03ReasoningLike | null | undefined,
  requiredConcepts: ReadonlySet<TcmTherapyConcept>,
): boolean {
  const secondary = herbs[herbIndex];
  const rule = CONTROLLED_COUNTER_ASSISTANCE_STRUCTURES.find((item) =>
    canonicalTcmHerbIdentity(secondary?.name) === item.secondaryHerb
  );
  if (!rule || !prior || !requiredConcepts.has(rule.requiredPrimaryConcept)) return false;
  const signedContext = [
    prior.overview?.primarySyndrome,
    prior.overview?.overallPathogenesis,
    prior.therapy?.overallPrinciple,
    ...(prior.pathogenesis?.chain || []).flatMap((node) => [node.pathogenesis, node.therapyDirection]),
  ].filter((value): value is string => typeof value === "string" && Boolean(value.trim())).join("；");
  if (!rule.signedContext.test(signedContext)) return false;
  if (
    secondary.role !== "佐" ||
    secondary.targetKind !== "formula_structure" ||
    secondary.targetRef !== "FORMULA_STRUCTURE" ||
    secondary.structureRole !== "temper"
  ) return false;
  const secondaryDose = typeof secondary.dose === "string" ? doseInGrams(secondary.dose) : undefined;
  if (secondaryDose == null || secondaryDose < rule.secondaryDose[0] || secondaryDose > rule.secondaryDose[1]) return false;
  const primary = herbs.find((item) =>
    canonicalTcmHerbIdentity(item.name) === rule.primaryHerb &&
    item.role === "君" &&
    item.targetKind === "pathogenesis_node" &&
    item.targetRef === "P1"
  );
  const primaryDose = typeof primary?.dose === "string" ? doseInGrams(primary.dose) : undefined;
  return primaryDose != null &&
    primaryDose >= rule.primaryDose[0] &&
    primaryDose <= rule.primaryDose[1] &&
    primaryDose / secondaryDose >= rule.minimumPrimaryToSecondaryRatio;
}

/**
 * 全部不成立的高影响药味（2026-08-27）。
 *
 * 判据与 unsupportedHighImpactHerbIssue **同源**——后者就是取本函数的首条转成驳回码，
 * 两处不许各写一份。分出这个入口是因为修复轮需要**全量**：生产日志实测
 *（prod-smoke 产后气血两虚头痛）方里有多味无热证依据的清热药，逐轮只报一味：
 *   herb_9_unsupported_high_impact_heat_clear → herb_10_... → herb_11_...
 * 模型每轮只改一味，挤牙膏式修复耗尽预算后整方作废成 0 味。与本仓既有原则同条
 *（missedLockableNames 的注释：修复提示必须带真实候选，否则它是一条无法执行的指令）。
 */
export function unsupportedHighImpactHerbFindings(
  herbs: ReadonlyArray<HighImpactHerbLike>,
  prior: M03ReasoningLike | null | undefined,
  allowGovernedFormulaBaseline = false,
  selectedFormulaNames: readonly string[] = [],
  waiveVocabUnsupportedAnnotated = false,
): Array<{ index: number; name: string; concepts: string[] }> {
  return unsupportedHighImpactHerbScan(
    herbs, prior, allowGovernedFormulaBaseline, selectedFormulaNames, waiveVocabUnsupportedAnnotated,
  );
}

/**
 * 终审安全底线会按方向对立驳回的那几味（下标）。与 m04SafetyContractIssue 的方向一项逐字同参：
 * 只认候选自己仍声称的方名（governedFormulaNames(candidate.formulaNames)）与已签名教材代表方的原方药味为基准豁免，
 * 词表未收载只批注、不算对立（waive=true）。定稿剔药必须用这一个判据决定「哪味会被拒」，不能另算一份基准：
 * 第二十七轮 C068（M03 锁仙方活命饮，因出血未排除去乳香、没药后候选已是自拟方），剔药按 M03 锁定方把白芷、皂角刺当基准保护，
 * 终审按候选自己的方名不豁免，整页退成非剂量页，三次生成两次如此。
 */
export function m04CandidateOpposingDirectionIndices(
  herbs: ReadonlyArray<HighImpactHerbLike>,
  prior: M03ReasoningLike | null | undefined,
  candidateFormulaNames: unknown,
): Set<number> {
  if (!prior) return new Set();
  return new Set(unsupportedHighImpactHerbScan(herbs, prior, true, governedFormulaNames(candidateFormulaNames) || [], true)
    .map((finding) => finding.index));
}

function unsupportedHighImpactHerbIssue(
  herbs: ReadonlyArray<HighImpactHerbLike>,
  prior: M03ReasoningLike | null | undefined,
  allowGovernedFormulaBaseline = false,
  selectedFormulaNames: readonly string[] = [],
  waiveVocabUnsupportedAnnotated = false,
): string | undefined {
  const first = unsupportedHighImpactHerbScan(
    herbs, prior, allowGovernedFormulaBaseline, selectedFormulaNames, waiveVocabUnsupportedAnnotated,
  )[0];
  return first ? `herb_${first.index}_unsupported_high_impact_${first.concepts.join("_")}` : undefined;
}

function unsupportedHighImpactHerbScan(
  herbs: ReadonlyArray<HighImpactHerbLike>,
  prior: M03ReasoningLike | null | undefined,
  allowGovernedFormulaBaseline = false,
  selectedFormulaNames: readonly string[] = [],
  waiveVocabUnsupportedAnnotated = false,
): Array<{ index: number; name: string; concepts: string[] }> {
  const required = requiredTherapyConcepts(prior);
  // 症状指征通道：M03 治法文本未明写该方向时，签名病历里的对应症状事实同样构成成立依据
  //（锁定方 + 基于症状的加减）。对立方向否决在下方独立执行，不受本通道影响。
  const factSupported = priorDocumentedFactConcepts(prior);
  // 基准组成豁免必须按**药材身份**比对，不能按原始字符串：基准写「当归身」「择细黄连」这类
  // 饮片/部位名，模型按规范名写「当归」「黄连」，字符串相等永远对不上——实测清胃散被 M03 锁定后，
  // 它自己的当归仍以 blood_move 被驳回，整方 0 味。canonicalTcmHerbIdentity 两侧同归一，
  // 当归身与当归收敛到同一身份；解析不了的名字保持原样，不会误并。
  const findings: Array<{ index: number; name: string; concepts: string[] }> = [];
  const governedFormulaIngredients = allowGovernedFormulaBaseline
    ? new Set([
        ...executableFormulaCompilationReferences(
          selectedFormulaNames.filter((name): name is string => typeof name === "string" && Boolean(name.trim())),
        ).flatMap((formula) => formula.ingredients),
        // 教材给本证配的代表方（M03 已锁定）的原方药味。按证去掉其中补益之品后组成不足八成、方名身份没有成立时，
        // 原方药味仍是教材为本证所配：2026-10-19 留出例 S046，呃逆·胃火上逆配竹叶石膏汤，去人参、粳米后 5/7，
        // 原方的半夏按「温」与清火对立被驳回，两轮修复都没修成，整方退成非剂量页。
        ...signedTextbookFormulaIngredients(prior),
      ].map((name) => canonicalTcmHerbIdentity(name)))
    : new Set<string>();
  for (const [index, herb] of herbs.entries()) {
    const herbName = String(herb.name || "").trim();
    if (governedFormulaIngredients.has(canonicalTcmHerbIdentity(herbName))) continue;
    if (isControlledCounterAssistanceHerb(herbs, index, prior, required)) continue;
    const intendedUse = [herb.prescriptionRole, herb.targetPathogenesis]
      .filter((value): value is string => typeof value === "string" && Boolean(value.trim()))
      .map((value) => value.replace(/(?:^|；)\s*知识库功用[：:][\s\S]*$/, "").trim())
      .filter((value) => Boolean(value) && !GENERATED_PLACEHOLDER_MARKER.test(value))
      .join("；") || (typeof herb.function === "string" ? herb.function : undefined);
    const highImpact = herbHighImpactConcepts(herbName, intendedUse);
    // A declared secondary action (for example 乌药“理气止痛”) must not hide a server-known
    // high-impact action that directly opposes the M03-locked treatment direction. Compare the
    // full herb knowledge against the locked therapy as a separate invariant from declared
    // intent — EXCEPT when the declared intent carries no therapy-direction vocabulary at all
    // (the server-owned 调和诸药/协调药性 harmonizer role). A concept-free harmonizer declaration
    // claims nothing and cannot launder an opposing action; for category-covered herbs the
    // primary actions stay governed through categories/risk and only unrelated secondary
    // function-text actions (甘草“清热解毒”、党参“清肺”) are ignored. Concept-bearing
    // declarations keep the full-knowledge comparison, so 乌药-style laundering still rejects.
    const declaredConcepts = intendedUse ? tcmTherapyConcepts(intendedUse) : undefined;
    const opposingPool = declaredConcepts && declaredConcepts.size === 0 && tcmTherapyConcepts(getTcmHerbFunctionCategories(herbName).join("；")).size > 0
      ? new Set([...tcmTherapyConcepts(getTcmHerbFunctionCategories(herbName).join("；")), ...tcmTherapyConcepts(getTcmHerbRiskProfile(herbName))])
      : herbTherapyConcepts(herbName);
    // 分类里的「温化寒痰」、功用里的「祛风散寒」不是温里（HIGH_IMPACT_HERB_TRIGGER_OVERRIDES）：半夏、旋覆花配清热是常法（小柴胡汤、半夏泻心汤、小陷胸汤），
    // 按身份算成温阳就成了「与清热对立」（第三十五轮甲方病历：腹痛呕吐伴发热，治法有清热，姜半夏被删、方义丢了降逆止呕）。声明了这个方向的照判。
    for (const concept of highImpactTriggerNarrowedOut(herbName, declaredConcepts)) opposingPool.delete(concept);
    // 对立方向的判定要求**该药自己那一侧未被锁定**：M03 自己锁了寒温并用（清上温下、
    // 平调寒热——半夏泻心汤类）时，required 同时含 heat_clear 与 yang_warm，此时温药的
    // 温性是方义本身，不是「与锁定方向对立」。不加这条，widen 后的方向全集会让所有
    // 寒温并用方自我误伤。
    const opposingLocked = [...opposingPool].filter((knowledgeConcept) =>
      HIGH_IMPACT_THERAPY_CONCEPTS.has(knowledgeConcept) &&
      OPPOSING_THERAPY_CONCEPTS.some(([left, right]) =>
        (knowledgeConcept === left && required.has(right) && !required.has(left)) ||
        (knowledgeConcept === right && required.has(left) && !required.has(right))))
    ;
    // 「词表未成立」与「方向对立」是两种性质：前者是本系统词表没能把该方向对应到 M03
    // 已锁定治法（能力边界，修复耗尽后可带批注受理）；后者是该药身份方向与锁定治法直接
    // 相反（临床错误，任何时候不豁免）。合并成一个码时豁免会把对立一起放走，必须拆开。
    const vocabUnsupported = waiveVocabUnsupportedAnnotated
      ? []
      : [...highImpact].filter((concept) => !required.has(concept) && !factSupported.has(concept));
    const unsupported = [...new Set([...vocabUnsupported, ...opposingLocked])];
    if (unsupported.length > 0) findings.push({ index, name: herbName, concepts: unsupported });
  }
  return findings;
}

/** 已签名 M03 锁定的、又正是教材给本证配的代表方的组成（教材表该证一行；锁定的方不是这一行的方时为空）。 */
export function signedTextbookFormulaIngredients(prior: M03ReasoningLike | null | undefined): string[] {
  const overview = prior?.overview;
  const locked = Array.isArray(overview?.recommendedFormulaNames)
    ? overview.recommendedFormulaNames.filter((name): name is string => typeof name === "string" && Boolean(name.trim()))
    : [];
  const row = textbookRowForSyndrome(String(overview?.tcmDiseaseName || ""), String(overview?.primarySyndrome || ""));
  // 目录锁不住的教材代表方（加味四物汤多版同名方）：M03 推荐方向里写着的该行代表方同样是「教材为本证所配」，
  // 原方药味同样不按方向驳回（2026-10-19 甲方标准病历 3：黄芩、菊花判清热方向不符，两轮修复后剩 6 味）。
  if (locked.length === 0) {
    const direction = String(overview?.recommendedFormulaDirection || "");
    const directed = (row?.formulas || []).filter((name) => direction.includes(name));
    return directed.length > 0 ? textbookBaseIngredients(row, directed) : [];
  }
  return textbookBaseIngredients(row, locked);
}

/**
 * 模型写的条件式加减，条件自己写明了这味药的方向（若畏寒肢冷→干姜）：与教材条件式加减同一道理，方向随条件走。闭集见 tcm-conditional-direction-signs.source.json。
 * issue 是 unsupportedHighImpactHerbIssue 的返回值，里面的每个方向条件都要写到。
 */
export function conditionDeclaresHighImpactDirection(trigger: unknown, issue: string): boolean {
  const text = typeof trigger === "string" ? trigger.trim() : "";
  if (!/^若/u.test(text)) return false;
  const concepts = Object.keys(conditionalDirectionSigns.signs).filter((concept) => issue.includes(concept));
  return concepts.length > 0 && concepts.every((concept) =>
    (conditionalDirectionSigns.signs as Record<string, string[]>)[concept].some((sign) => text.includes(sign)));
}

export function highImpactHerbDirectionIssue(
  herbName: string,
  declaredFunction: string,
  prior: M03ReasoningLike | null | undefined,
): string | undefined {
  return unsupportedHighImpactHerbIssue([{ name: herbName, function: declaredFunction }], prior);
}

/**
 * 加减行的方向核对。针对病历已记录的当前表现的行（不是「若…」），写的理由本身不带高影响方向时只拦与治法相反的：药的别的功效词表对不上治法不算错，
 * 这一行本来就是为主证管不到的兼症加的（第三十五轮 W32：五苓散证病历写着「身体酸困」，加薏苡仁渗湿除痹被删；甲方 10.13 口径是伴随症状进加减）。
 * 理由自己写了清热、泻下这类方向而治法与病历没有（胸脘满闷→黄连「清热燥湿」）照旧拦；条件句照旧严格核。
 */
export function modificationRowDirectionIssue(
  herbName: string,
  declaredFunction: string,
  trigger: string,
  prior: M03ReasoningLike | null | undefined,
): string | undefined {
  const herb = [{ name: herbName, function: declaredFunction }];
  const strict = unsupportedHighImpactHerbIssue(herb, prior);
  if (!strict) return undefined;
  // 条件句是备用的（第三十五轮甲方病历：若胃痛较甚→延胡索、若畏风明显→桂枝被删了十来条）：只拦与治法相反的，方向是否贴合本例由 m04-modification-fit 按条核。
  if (/^\s*若/u.test(trigger) || conditionalModificationWithoutTextbook(trigger)) return unsupportedHighImpactHerbIssue(herb, prior, false, [], true);
  const recorded = !/^\s*(?:如|当|一旦)/u.test(trigger) && finalModificationTriggerGrounded(trigger, prior);
  if (!recorded || [...tcmTherapyConcepts(declaredFunction)].some((concept) => HIGH_IMPACT_THERAPY_CONCEPTS.has(concept))) return strict;
  return unsupportedHighImpactHerbIssue(herb, prior, false, [], true);
}

/**
 * 单味药的高影响方向判定，入参是**完整候选行**而不是拼接后的功用串。
 *
 * 确定性剔除必须与门禁走同一个入口：门禁读 prescriptionRole/targetPathogenesis（并剥离
 * 「知识库功用：」尾巴、排除占位符），而按字符串拼接再调 highImpactHerbDirectionIssue 只会
 * 落到 herb.function 分支，两条口径判定不一致——该剔的没剔，门禁照样驳回，整方仍然作废
 *（实测感冒-风寒束表：前胡 heat_clear 未成立，剔除未命中，全方 0 味）。
 */
export function m04HerbDirectionIssue(
  herb: HighImpactHerbLike,
  prior: M03ReasoningLike | null | undefined,
  allowGovernedFormulaBaseline = false,
  selectedFormulaNames: readonly string[] = [],
): string | undefined {
  return unsupportedHighImpactHerbIssue([herb], prior, allowGovernedFormulaBaseline, selectedFormulaNames);
}

/**
 * The deletion-only path may remove a herb only when its governed identity is directly opposite
 * to the signed M03 therapy. A mere vocabulary miss is an explainable capability boundary: retain
 * the herb, run every dose/interaction/population contract, and bind the quality annotation.
 * `waiveVocabUnsupportedAnnotated=true` is the single source of truth for that distinction.
 */
export function m04HerbOpposingDirectionIssue(
  herb: HighImpactHerbLike,
  prior: M03ReasoningLike | null | undefined,
  allowGovernedFormulaBaseline = false,
  selectedFormulaNames: readonly string[] = [],
): string | undefined {
  return unsupportedHighImpactHerbIssue(
    [herb],
    prior,
    allowGovernedFormulaBaseline,
    selectedFormulaNames,
    true,
  );
}

/**
 * 药味「身份级」高影响方向 = 功能分类 ∪ 风险画像 ∪ 受治理高影响映射。
 *
 * 与 herbHighImpactConcepts 的关键区别：**不看合并功用文本里顺带提到的次要功效**。
 * 中药功用文本天然复合（石菖蒲「化湿开胃，化痰开窍，解毒杀虫，益心益智」、安息香「开窍醒神，
 * 行气活血」），把整段功用文本当成「本方声明的方向」会把全部次要功效升格为高影响声明。
 * 该药真正进入本方时承担的是它被列入的那个方向：编译层把 prescriptionRole 写成
 * `${role}药：${node.therapyDirection}`，验证层 unsupportedHighImpactHerbIssue 看到的就是
 * 该 M03 治法方向，而不是全功用文本。分类/风险/受治理映射是这味药的身份，才是短名单该看的。
 */
function herbIdentityHighImpactConcepts(name: string): Set<TcmTherapyConcept> {
  return new Set([
    ...tcmTherapyConcepts(getTcmHerbFunctionCategories(name).join("；")),
    // 功用文本必须进这个集合。本地分类词表的粒度不足以承载「身份级方向」这个判断：乌药、九香虫、
    // 刀豆、土木香在分类词表里**只标了「理气药」**，它们的温里作用（温肾散寒／温中／温中下气／
    // 温中理气）只存在于功用文本里。只看分类词会让这四味药在纯理气证（P1=胃气上逆、治法仅
    // 「和胃降逆」，M03 未确立温阳方向）的短名单里放行——把未成立的高影响方向送进君药候选。
    // scripts/test-tcm-formula-provenance.mjs 的
    // assert.doesNotMatch(理气方向短名单, /乌药|九香虫|刀豆|土木香/) 就是这条不变量。
    //
    // 合并功用文本确实嘈杂（getTcmHerbFunctionText 会把历史条文按分数重排后取前 5 条），
    // 石菖蒲的「解毒杀虫」被算成 heat_clear 是真实的误杀。但解法不是在这里整体调松——那会
    // 连同上面四味药一起放行。误杀按**逐味受控治理**处理：把该药的药典功用句写进
    // tcm-knowledge.ts 的 CONTROLLED_HERB_FUNCTION_TEXT（玉竹、柴胡已是先例），
    // 让这一味药的功用面回到药典口径，而不是让全部药味的方向门禁一起降级。
    ...tcmTherapyConcepts(herbKnowledgeFunctionText(name)),
    ...tcmTherapyConcepts(getTcmHerbRiskProfile(name)),
    ...getTcmHerbGovernedHighImpactConcepts(name),
  ].filter((concept) => HIGH_IMPACT_THERAPY_CONCEPTS.has(concept)));
}

/**
 * M04 君药/药味短名单的方向准入判定（选择引导，不是安全裁决，故返回 boolean 而不是驳回码）。
 *
 * 这里刻意不复用 highImpactHerbDirectionIssue：短名单原先把**整段合并功用文本**当
 * declaredFunction 传进去，等于宣称「这味药在本例里要发挥它记载过的全部作用」，于是
 * herbHighImpactConcepts 里 intendedConcepts === fullFunctionConcepts，declaredFunction 的
 * 区分机制被完全短路。结果是短名单比它本该预测的那个校验器**更严**：最正统的开窍药石菖蒲
 * 因功用文本含「解毒杀虫」被判 heat_clear 未成立而剔除，安息香因「行气活血」被剔除，开窍
 * 方向只剩 1 味可选——纯属自伤。
 *
 * 两条安全控制原样保留、没有任何放宽：
 * 1) 身份级高影响方向未在 M03 锁定治法（或已记录热象事实）中成立 ⇒ 不进短名单
 *    （鳖甲 governed=mass_soften、红豆蔻/黄连的清热分类在温里病例里仍被挡）。
 * 2) 寒热极性不变量取**全知识面**（功用文本 + 分类 + 风险），与已锁定方向相反的高影响概念
 *    一票否决——「温里病例里混进清热药」这类错误照旧拦截。
 */
export function herbShortlistDirectionEligible(
  herbName: string,
  prior: M03ReasoningLike | null | undefined,
): boolean {
  const required = requiredTherapyConcepts(prior);
  if (required.size === 0) return false;
  // 正向相关性：这味药必须至少落实一条本例已成立的治法方向。此前这里只有「排除」没有「相关」，
  // 一味与本例毫不相干、又恰好没有高影响作用的药可以一路畅通——实测心脾两虚（补益心脾，养血安神）
  // 病例里麻黄判为可任君药，因为它的解表/止咳都不在高影响集内。调用方按方向分桶掩盖了这个洞，
  // 但准入判定本身不该依赖调用方的分桶才成立。
  if (![...herbTherapyConcepts(herbName)].some((concept) => required.has(concept))) return false;
  const factSupported = priorDocumentedFactConcepts(prior);
  const unsupportedIdentity = [...herbIdentityHighImpactConcepts(herbName)].some((concept) =>
    !required.has(concept) && !factSupported.has(concept));
  if (unsupportedIdentity) return false;
  return ![...herbTherapyConcepts(herbName)].some((concept) =>
    HIGH_IMPACT_THERAPY_CONCEPTS.has(concept) &&
    OPPOSING_THERAPY_CONCEPTS.some(([left, right]) =>
      (concept === left && required.has(right)) || (concept === right && required.has(left))));
}

/**
 * 风险画像里真正属于「风险」的那一段。
 *
 * getTcmHerbRiskProfile 返回 `风险类目；中文风险描述；分类；分类…`，尾部只是把功能分类又抄了
 * 一遍。整串取概念会让分类字段的噪声混进风险信号：龙眼肉的回声里带着错误的「补阳药」，
 * 于是这味《药典》功用写着「补益心脾，养血安神」的补血药被判成 yang_warm，在心脾两虚病例里
 * 被自己的短名单剔除。分类该由分类字段负责，风险画像只负责它的风险类目
 * （WARMING_INTERIOR / PURGATIVE_ATTACK / BLOOD_STASIS / BITTER_COLD_HEAT_CLEARING /
 * AROMATIC_ORIFICE…），取前两段即可。
 */
function herbRiskClassText(name: string): string {
  return getTcmHerbRiskProfile(name).split("；").slice(0, 2).join("；");
}

/**
 * 药味「受治理身份」的高影响方向 = 功能分类 ∪ 风险类目 ∪ 受治理映射。
 *
 * 与 herbIdentityHighImpactConcepts 只差一处：**不读合并功用文本**。这处差别是有边界依据的，
 * 不是放松——两者回答的是不同的问题：
 *   - 功能分类/风险类目/受治理映射回答「这味药是干什么的」：大黄=攻下药、丹参=活血化瘀药、
 *     黄连=清热药、红豆蔻=温里药、麝香=开窍药、鳖甲=软坚。这是**主要作用**，也是被选进方里的理由。
 *   - 合并功用文本回答「这味药记载过什么」：它是多条历史条文的并集，几乎每味经典药都会顺带
 *     记载一个高影响作用——当归「补血活血」、甘草「清热解毒」、党参「清肺」、山楂「行气散瘀」。
 *     这些是**伴随作用**，不是这味药被开进方里的理由。
 *
 * 把伴随作用当成主要作用来筛，代价是可证的：心脾两虚（治法「补益心脾，养血安神」）病例里，
 * 当归、党参、甘草、龙眼肉会被自己的短名单全部剔除——归脾汤 12 味中的 4 味，医生一眼就能
 * 看出名单是错的，而这正是「中药味数太少」的直接来源。伴随作用真正的风险出口另有其人：
 * 寒热极性一票否决（下方第 3 条，仍取全知识面）、妊娠/出血等特殊人群规则、以及灵犀审方。
 */
function herbCuratedHighImpactConcepts(name: string): Set<TcmTherapyConcept> {
  const narrowedOut = highImpactTriggerNarrowedOut(name);
  return new Set([
    ...tcmTherapyConcepts(getTcmHerbFunctionCategories(name).join("；")),
    ...tcmTherapyConcepts(herbRiskClassText(name)),
    ...getTcmHerbGovernedHighImpactConcepts(name),
  ].filter((concept) => HIGH_IMPACT_THERAPY_CONCEPTS.has(concept) && !narrowedOut.has(concept)));
}

/**
 * 臣佐使配伍候选的方向准入（需求11：药味数尽可能多，但每一味都要合理且有依据）。
 *
 * 与 herbShortlistDirectionEligible（君药面）并列而不是替代它。君药决定全方走向，用「记载过
 * 什么」这种保守口径筛是站得住的——乌药/九香虫/刀豆/土木香的温里作用只写在功用文本里，
 * 让它们做纯理气证的君药确实不该。但同一把尺子量到臣佐使就过界了：配伍药承担的是它被列入的
 * 那个方向，伴随作用不构成选它的理由。
 *
 * 三条准入，各自用有效范围内的信号：
 * 1) **正向相关**（新增）：这味药必须至少落实一条本例已成立的治法方向。原先的短名单只做排除，
 *    从不检查「这味药到底为本例做什么」——一味与本例毫无关系、又恰好没有高影响作用的药可以
 *    一路畅通。需求11 要的是「多且有依据」，依据就落在这一条上。
 * 2) **受治理身份级高影响方向必须成立**：见 herbCuratedHighImpactConcepts。大黄、丹参、黄连、
 *    红豆蔻、附子、麝香、石菖蒲、鳖甲、远志在方向未成立时照旧挡在门外。
 * 3) **寒热极性一票否决**：取全知识面（功用文本 ∪ 分类），与君药面同一条不变量，一字未放宽。
 *    「温里病例里混进清热药」「清热病例里混进温阳药」照旧拦截。
 */
export function herbCombinationDirectionEligible(
  herbName: string,
  prior: M03ReasoningLike | null | undefined,
): boolean {
  const required = requiredTherapyConcepts(prior);
  if (required.size === 0) return false;
  const knowledgeConcepts = herbTherapyConcepts(herbName);
  if (![...knowledgeConcepts].some((concept) => required.has(concept))) return false;
  const factSupported = priorDocumentedFactConcepts(prior);
  const unsupportedIdentity = [...herbCuratedHighImpactConcepts(herbName)].some((concept) =>
    !required.has(concept) && !factSupported.has(concept));
  if (unsupportedIdentity) return false;
  return ![...knowledgeConcepts].some((concept) =>
    HIGH_IMPACT_THERAPY_CONCEPTS.has(concept) &&
    OPPOSING_THERAPY_CONCEPTS.some(([left, right]) =>
      (concept === left && required.has(right)) || (concept === right && required.has(left))));
}

function setsIntersect<T>(left: ReadonlySet<T>, right: ReadonlySet<T>): boolean {
  return [...left].some((item) => right.has(item));
}

const OPPOSING_THERAPY_CONCEPTS: ReadonlyArray<readonly [TcmTherapyConcept, TcmTherapyConcept]> = [
  ["heat_clear", "yang_warm"],
];

function therapyMatchAligned(lockedTherapy: string, therapyMatch: string): boolean {
  const candidateLiteral = lockedClinicalText(therapyMatch);
  // The M04 compiler copies therapyMatch from the signed M03 overallPrinciple. The validator also
  // receives node directions appended to that principle; accept that exact inherited literal before
  // semantic extraction so a classical phrase outside the finite concept vocabulary cannot make the
  // server reject its own lock. Non-literal provider text still follows all polarity/concept checks.
  const lockedClauses = lockedTherapy
    .split(/[；;\n]+/)
    .map(lockedClinicalText)
    .filter(Boolean);
  if (candidateLiteral && lockedClauses.includes(candidateLiteral)) return true;
  const lockedConcepts = affirmedTcmTherapyConcepts(lockedTherapy);
  const candidateConcepts = affirmedTcmTherapyConcepts(therapyMatch);
  const polarityConflict = OPPOSING_THERAPY_CONCEPTS.some(([left, right]) =>
    (lockedConcepts.has(left) && !lockedConcepts.has(right) && candidateConcepts.has(right)) ||
    (lockedConcepts.has(right) && !lockedConcepts.has(left) && candidateConcepts.has(left))
  );
  if (polarityConflict) return false;
  if ([...candidateConcepts].some((concept) => !lockedConcepts.has(concept))) {
    return false;
  }
  if (setsIntersect(lockedConcepts, candidateConcepts)) return true;

  const lockedAnchors = affirmedTcmTherapyAnchors(lockedTherapy);
  if (lockedAnchors.size === 0 && lockedConcepts.size === 0) return false;
  return setsIntersect(lockedAnchors, affirmedTcmTherapyAnchors(therapyMatch));
}

export function isM04TherapyMatchAligned(lockedTherapy: string, therapyMatch: string): boolean {
  return therapyMatchAligned(lockedTherapy, therapyMatch);
}

/**
 * Verify a transparent self-devised fallback against server-owned herb knowledge, not provider
 * target labels. This is intentionally conservative and is used only after a completed targeted
 * classic-composition repair; ordinary self-devised M04 generation follows the full stage contract.
 */
export function transparentFormulaTherapyIssue(
  reasoning: M04ReasoningLike | null | undefined,
  prior: M03ReasoningLike | null | undefined,
  waiveVocabUnsupportedAnnotated = false,
): string | undefined {
  const candidate = reasoning?.formula?.candidates?.[0];
  if (!candidate || !prior || prior.stage !== "diagnose") return "transparent_therapy_contract_missing";
  const required = requiredTherapyConcepts(prior);
  // 治法解析为空 = **本系统的词表没覆盖到这条治法**，不等于「这张方的治法不成立」。
  // 把能力边界当成临床错误，代价是整方作废、医生一无所获——实测腰痛-肾阴虚就因治法写
  //「滋补肾阴」（受控词表收录、但概念正则当时未覆盖）被判 unresolved、0 味。
  //
  // 国标治法词表共 1240 条，其中 282 条是针灸/推拿/注射/切开等**操作疗法**、42 条是外科
  // 疮疡外治，它们本来就没有对应的药味方向；即便把内服治法覆盖到 96%，仍会有长尾。
  // 因此这里改为：方向核验能力不可用时**跳过该维度**，其余检查（药味知识、剂量边界、
  // 十八反十九畏、特殊人群、君臣结构、灵犀审方）一条不减，并保持医师复核与审方兜底。
  // 这与项目的 fail-closed 一致——fail-closed 是「不放行未经核验的剂量」，
  // 不是「把系统不认识的治法判成错误」。
  const therapyDirectionVerifiable = required.size > 0;
  const primaryRequired = primaryPathogenesisTherapyConcepts(prior);
  const coverageRequired = primaryRequired.size > 0 ? primaryRequired : required;

  const allHerbs = candidate.herbs || [];
  // 与 m04SemanticIssue 里那道同名检查用**同一套豁免**：命名方基准药味不重复判高影响方向。
  // 此前这里少传后两个参数（allowGovernedFormulaBaseline / selectedFormulaNames），于是同一味药
  // 在前一道门按「它是所选经典方的法定组成」放行、在这道门被判「方向未成立」驳回——两道门对同一
  // 张方给出相反结论，M04 只能反复修复直到编排时限，医生最终拿到的是一页「无法形成处方」。
  //
  // 实测（公开医案，肝阳上亢兼痰热扰心，治法「平肝潜阳，清热化痰，宁心安神」）：
  // m04_candidate_0_transparent_therapy_herb_2_unsupported_high_impact_yang_warm。
  // 触发药是半夏——温化寒痰药，身份带 yang_warm，而它正是温胆汤/黄连温胆汤的核心组成，
  // 原医案用的也是它（方中另有黄芩、竹茹、胆南星等寒凉药制约其温性）。
  // 这不是「把温药塞进热证」，是经典方自身的配伍结构，理应由命名方基准豁免承接。
  // 基准方名取「候选自带 ∪ M03 已锁定」。只看候选自带的那一半在**透明降级**路径上必然为空：
  // 降级的定义就是剥掉方名身份，formulaNames 被清空，于是这张方自己的法定组成失去豁免依据。
  //
  // 实测 10 例甲方测试病历：M03 锁定命名方 6 例，其中 5 例最终 0 味出方，驳回码全是
  // transparent_therapy_*_unsupported_high_impact_*——被判的正是经典方自己的组成
  // （龙胆泻肝汤的当归、清胃散的生地丹皮、六味地黄丸的牡丹皮，都带 blood_move）。
  // 降级是为了不冒用方名，不是为了否定组成；这些药的正当理由来自 M03 锁定的那张方，
  // 剥标签不该连理由一起剥掉。反过来，M03 没锁方时该集合为空，判定与此前完全一致。
  const baselineFormulaNames = [...new Set([
    ...(governedFormulaNames(candidate.formulaNames) || []),
    ...(governedFormulaNames(prior.overview?.recommendedFormulaNames) || []),
  ])];
  const highImpactIssue = unsupportedHighImpactHerbIssue(
    allHerbs,
    prior,
    true,
    baselineFormulaNames,
    waiveVocabUnsupportedAnnotated,
  );
  if (highImpactIssue) return `transparent_therapy_${highImpactIssue}`;
  const therapeuticHerbs = allHerbs.filter((herb) => herb.targetKind !== "formula_structure");
  if (therapeuticHerbs.length === 0) return "transparent_therapy_herbs_missing";
  const herbConcepts = therapeuticHerbs.map((herb) => herbTherapyConcepts(String(herb.name || "")));
  if (herbConcepts.some((concepts) => concepts.size === 0)) return "transparent_therapy_herb_knowledge_missing";

  const coveredRequired = [...coverageRequired].filter((concept) => herbConcepts.some((concepts) => concepts.has(concept)));
  // 基准方组成身份集：出现在 M03 锁定（或候选自带）经典方法定组成里的药味，其在方中的正当性
  // 来自方剂本身——方剂与证候的对齐已由 M03 的正向充分性核验完成，这里不重复要求它的功用词
  // 再命中治法词表。P1 内核下限与君臣支撑率两处同用这一豁免（六味地黄丸"三补三泻"，
  // 词表口径下只有熟地黄一味纯滋阴，任何按功用词计数的下限都会误伤这类结构）。
  const baselineIngredientIdentities = new Set(
    executableFormulaCompilationReferences(baselineFormulaNames)
      .flatMap((reference) => reference.ingredients)
      .map((name) => canonicalTcmHerbIdentity(name)),
  );
  const herbInBaseline = (index: number): boolean =>
    baselineIngredientIdentities.has(canonicalTcmHerbIdentity(String(therapeuticHerbs[index]?.name || "")));
  const directlySupportingHerbs = herbConcepts.filter((concepts, index) =>
    setsIntersect(concepts, coverageRequired) || herbInBaseline(index)).length;
  // 「已支撑」的口径必须与 unsupportedHighImpactHerbIssue 一致：那里允许一味清热药由**已记录的
  // 热象患者事实**支撑，即使锁定治法文本只写了平肝潜阳。若这里只认锁定治法，同一味药会被上一道
  // 门放行、被下一道门驳回——医生看到的是无从解释的拒绝，而两处策略本应是同一条。
  // 典型用例：P1=肝阳上亢/治法=平肝潜阳，舌红苔薄黄已记录，方中天麻(平肝)+黄芩(清肝泻火)。
  // 「已锁定方向」必须取全集。requiredTherapyConcepts 只读 therapy.overallPrinciple 和
  // chain[].therapyDirection，**不读 therapy.overallMethod**；而 coverageRequired 走的
  // primaryPathogenesisTherapyConcepts 是读的。若下面这道门只用前者，一味支撑写在 overallMethod
  // 里的治法的药就会被判成「不落在任何锁定方向上」——实测：治法「调畅头部气血，安神定志」，
  // 方为川芎(活血)+酸枣仁(安神)，安神定志只出现在 overallMethod，酸枣仁因此被判无支撑，
  // 1/2=0.5 未过 0.8。overallMethod 同样是 M03 已锁定的治法，必须计入。
  // 症状指征通道与上方高影响门同一口径：一味药的方向由已记录症状事实支撑时，
  // 它同样算「落在已成立方向上」，否则同一味药会被上一道门放行、被这道门驳回。
  const factSupportedConcepts: TcmTherapyConcept[] = [...priorDocumentedFactConcepts(prior)];
  const supportedDirections = new Set<TcmTherapyConcept>([
    ...required,
    ...coverageRequired,
    ...factSupportedConcepts,
  ]);
  // 支撑判定按「角色的有效范围」计（阈值放宽与角色豁免同时执行）：
  //
  // 1) **分母只算君臣**。君臣定义全方治疗方向，要求它们落在已锁定治法方向上是合理的；
  //    佐使的职责本来就不是攻主病机——龙胆泻肝汤的当归（佐，养血防苦寒伤阴）、甘草（使，
  //    调和诸药）按定义就"不支撑"清肝泻火，把它们算进 80% 分母等于禁止经典方的君臣佐使
  //    结构本身。实测 10 例甲方病历里 3 例（六味地黄丸/清胃散/龙胆泻肝汤）栽在这条上。
  //    佐使并非失管：高影响方向门禁（上方 unsupportedHighImpactHerbIssue）对每一味照常执行，
  //    附子做佐药混进热证照旧驳回；十八反十九畏、剂量、特殊人群检查也都按味覆盖。
  // 2) **基准方组成计为支撑**。一味药出现在 M03 锁定（或候选自带）经典方的法定组成里，
  //    它在方中的正当性来自方剂本身，与其功用词是否命中治法词表无关。
  // 3) 模型未标角色（全部无 role）时退回旧口径——按全体治疗性药味算，防止靠"不标角色"绕过。
  const coreRoleHerbs = therapeuticHerbs
    .map((herb, index) => ({ herb, concepts: herbConcepts[index], index }))
    .filter(({ herb }) => herb.role === "君" || herb.role === "臣");
  const supportAccountable = coreRoleHerbs.length > 0
    ? coreRoleHerbs
    : therapeuticHerbs.map((herb, index) => ({ herb, concepts: herbConcepts[index], index }));
  const lockedSupportingHerbs = supportAccountable.filter(({ concepts, index }) =>
    setsIntersect(concepts, supportedDirections) || herbInBaseline(index)).length;
  // 方向不可核验时跳过覆盖率与君臣支撑率——它们都以「已锁定治法方向」为分母，
  // 分母不存在时这两个比值没有意义，强行判定等于用未知否定候选。
  if (therapyDirectionVerifiable && coveredRequired.length / coverageRequired.size < 0.5) return "transparent_therapy_coverage";
  // 主病机 P1 方向必须有真实的君臣内核，但内核规模不应被整方味数稀释成百分比。旧规则是
  // directlySupportingHerbs / therapeuticHerbs >= 0.5，等价于把自拟方味数上限锁死在
  // ≈2×P1方向药味数：实测同一 prior 下 4 味通过、8 味恰好 0.50 通过、11 味即 0.36 被驳。
  // 它拦的是「P1 没有内核」，用绝对下限表达更准，且不再随味数增长自动收紧。
  // 内核下限随方剂规模伸缩。写死 min(2, n) 会要求一张 2 味方把两味都压在 P1 上，
  // 于是「一味主攻 P1 + 一味应对已记录患者事实」这种完全合理的小方被驳回
  // （实测：天麻平肝 + 黄芩清肝泻火，舌红苔薄黄已记录 —— 旧比例规则 1/2=0.5 是通过的）。
  // 3 味以上才要求 2 味内核：既保住「P1 不能没有君臣」，又不给小方施加它无法满足的绝对值。
  const p1CoreFloor = therapeuticHerbs.length >= 3 ? 2 : 1;
  // 这条绝对下限与上面两个比值同源：directlySupportingHerbs 数的是「落在 coverageRequired 上
  // 或属基准方组成」的味。治法方向不可核验时 coverageRequired 为空，于是它只剩基准方那一项——
  // 对一张没有锁定经典方的自拟方，计数必然是 0，无论方里写了什么都判死。
  // 上面已经因为「分母不存在」跳过了两个比值，这里必须跳过同一个理由，否则等于换个写法
  // 继续用未知否定候选。
  if (therapyDirectionVerifiable && directlySupportingHerbs < p1CoreFloor) return "transparent_therapy_herb_support";
  // 君臣核心里几乎每味都必须落在某条已锁定治法方向上（或属基准方组成），杜绝"凑数量"。
  if (therapyDirectionVerifiable && lockedSupportingHerbs / supportAccountable.length < 0.8) return "transparent_therapy_herb_support";

  return undefined;
}

const HERB_DOSE = /^(\d+(?:\.\d+)?)\s*(g|克|mg|毫克)$/i;

function normalizeChineseMethodNumbers(value: string): string {
  const replacements: Array<[string, string]> = [
    ["半小时", "30分钟"], ["一剂", "1剂"], ["一次", "1次"], ["二次", "2次"], ["两次", "2次"], ["三次", "3次"],
    ["四百毫升", "400毫升"], ["三百毫升", "300毫升"], ["五百毫升", "500毫升"], ["六百毫升", "600毫升"],
    ["早晚各温服1次", "早晚分服"], ["早晚各服1次", "早晚分服"],
  ];
  return replacements.reduce((next, [from, to]) => next.replaceAll(from, to), value);
}

function boundedNumber(value: string, pattern: RegExp, min: number, max: number): boolean {
  const match = normalizeChineseMethodNumbers(value).match(pattern);
  if (!match) return false;
  const number = Number(match[1]);
  return Number.isFinite(number) && number >= min && number <= max;
}

function decoctionMethodMissing(value: string): string[] {
  const normalized = normalizeChineseMethodNumbers(value);
  if (/(?:不应|无需|禁止|不得|不可|不宜|暂不|待确认|待核实|未知|不详)/.test(normalized)) return ["negated_or_unresolved"];
  const dailyDose = /(?:每日|每天)\s*1\s*剂|1\s*剂\s*[\/／]\s*日|日\s*1\s*剂/.test(normalized);
  const soak = boundedNumber(normalized, /(?:冷水|清水)?\s*浸泡\s*(?:约)?\s*(\d+)\s*(?:分钟|min)/i, 5, 120);
  const decoctionCount = boundedNumber(normalized, /煎(?:煮|取)?\s*(\d+)\s*次/, 1, 3) || /(?:一|二|两|三)煎/.test(normalized);
  const liquidVolume = boundedNumber(normalized, /(?:合并(?:两次)?(?:煎液|药液)|煎取(?:药液)?|滤取(?:药液)?|共?取药液)\s*(?:约)?\s*(\d+)\s*(?:mL|ml|毫升)/i, 50, 2000);
  const dividedAdministration = /早晚(?:分)?服|分服/.test(normalized) ||
    boundedNumber(normalized, /分\s*(\d+)\s*次(?:温)?服/, 1, 4) ||
    boundedNumber(normalized, /(?:每日|每天|一日)\s*(\d+)\s*次(?:温)?服/, 1, 4);
  return [
    dailyDose ? "" : "daily_dose",
    soak ? "" : "soak",
    decoctionCount ? "" : "decoction_count",
    liquidVolume ? "" : "final_volume",
    dividedAdministration ? "" : "divided_administration",
  ].filter(Boolean);
}

function hasCompleteDecoctionMethod(value: string): boolean {
  return decoctionMethodMissing(value).length === 0;
}

export function normalizeComparableDose(value: string): string {
  const volume = value.trim().match(/^(\d+(?:\.\d+)?)\s*(?:mL|毫升)$/iu);
  if (volume) return Number(volume[1]) > 0 && Number(volume[1]) <= 500 ? `${Number(volume[1])}mL` : "";
  const match = value.trim().match(HERB_DOSE);
  if (!match) return "";
  const amount = Number(match[1]);
  if (!Number.isFinite(amount) || amount <= 0) return "";
  const unit = /^(?:mg|毫克)$/i.test(match[2]) ? "mg" : "g";
  const grams = unit === "mg" ? amount / 1000 : amount;
  if (grams < 0.001 || grams > 500) return "";
  return `${amount}${unit}`;
}

type VisibleHerbRow = { name: string; dose: string; text: string };

function visibleHerbRows(value: string): VisibleHerbRow[] {
  const lines = value.split("\n");
  const rows: VisibleHerbRow[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const header = lines[index].trim();
    if (!header.startsWith("|") || !/药名/.test(header) || !/剂量/.test(header)) continue;
    const headerCells = header.split("|").slice(1, -1).map((cell) => cell.trim());
    const nameIndex = headerCells.findIndex((cell) => /药名/.test(cell));
    const doseIndex = headerCells.findIndex((cell) => /剂量/.test(cell));
    if (nameIndex < 0 || doseIndex < 0) continue;
    for (let rowIndex = index + 2; rowIndex < lines.length; rowIndex += 1) {
      const line = lines[rowIndex].trim();
      if (!line.startsWith("|")) break;
      const cells = line.split("|").slice(1, -1).map((cell) => cell.trim());
      if (cells.length <= Math.max(nameIndex, doseIndex)) continue;
      const dose = normalizeComparableDose(cells[doseIndex].replace(/\*|`/g, ""));
      const name = cells[nameIndex].replace(/\*|`|\s/g, "");
      if (name && dose) rows.push({ name, dose, text: cells.join(" ") });
    }
  }
  return rows;
}

function lockedClinicalText(value: unknown): string {
  return typeof value === "string"
    ? value.trim().replace(/[（）()【】\[\]：:；;，,。.!！?？、\s]+/g, "")
    : "";
}

function governedFormulaNames(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const names = value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean);
  if (names.length !== value.length || names.length > 4) return undefined;
  return [...new Set(names)];
}

const PATHOGENESIS_CONCEPT_GROUPS = [
  /气虚|气亏|气不足|气弱|元气亏|气血两虚|心脾两虚/, /血虚|血亏|血不足|血少|血不养|气血两虚/, /阴虚|阴亏|阴液不足|津亏|津伤/, /阳虚|阳亏|阳气不足|阳气虚衰/,
  /脾虚|心脾两虚|脾气(?:虚|亏|不足|弱)|脾失健运|脾运(?:不健|失常|失司)|健运失司|运化失司/, /心脾两虚|心气(?:虚|亏|不足|弱)|心血(?:虚|亏|不足)|心失所养/,
  /神失所养|心神失养|心神不宁|神扰|神不守舍/, /肝郁|肝气郁结|气机不畅|气滞/, /血瘀|瘀血|络阻|血行不畅/,
  /痰湿|痰浊|湿困|湿阻/, /痰热|热扰|火扰/, /心肾不交|水火不济/, /肾虚|肾精亏|精亏/,
] as const;

function targetContradictionReason(
  target: string,
  prior: M03ReasoningLike,
  pathogenesisAnchors: string[],
  role: unknown,
): string | undefined {
  const coordinationTarget = /调和(?:诸药|药性|营卫|脾胃)|协调诸药|顾护(?:中焦|脾胃|胃气)|和中|和胃|护胃|引经|载药|缓和药性|制约(?:峻烈|毒性|滋腻)|防(?:止)?(?:补益药|补药|滋补药)?滋腻|醒脾防腻|防止壅滞|避免碍胃/;
  if (coordinationTarget.test(target)) return role === "佐" || role === "使" ? undefined : "coordination_role";
  const priorPathogenesis = [
    prior.overview?.primarySyndrome,
    prior.overview?.overallPathogenesis,
    prior.therapy?.overallPrinciple,
    ...(prior.pathogenesis?.chain || []).flatMap((item) => [item.pathogenesis, item.therapyDirection]),
  ].map((item) => String(item || "")).join("；");
  const targetPathogenesisGroups = PATHOGENESIS_CONCEPT_GROUPS
    .map((group, index) => ({ group, index }))
    .filter(({ group }) => group.test(target));
  const supportedPathogenesisIndexes = new Set(
    targetPathogenesisGroups.filter(({ group }) => group.test(priorPathogenesis)).map(({ index }) => index),
  );
  const unsupportedPathogenesisGroups = targetPathogenesisGroups.filter(({ group, index }) => {
    if (group.test(priorPathogenesis)) return false;
    if (index === 0 && (supportedPathogenesisIndexes.has(4) || supportedPathogenesisIndexes.has(5))) return false;
    if (index === 1 && supportedPathogenesisIndexes.has(5)) return false;
    return true;
  });
  if (unsupportedPathogenesisGroups.length > 0) return `path_${unsupportedPathogenesisGroups.map(({ index }) => index).join("_")}`;
  if (targetPathogenesisGroups.length > 0) return undefined;
  const priorFacts = (prior.pathogenesis?.chain || [])
    .flatMap((item) => [item.patientFact, item.syndromeEvidence])
    .map((item) => String(item || ""))
    .join("；");
  const targetFactGroups = GROUNDED_FACT_GROUPS
    .map((group, index) => ({ group, index }))
    .filter(({ group }) => group.test(target));
  const missingFactGroups = targetFactGroups.filter(({ group }) => !group.test(priorFacts));
  if (missingFactGroups.length > 0) return `fact_${missingFactGroups.map(({ index }) => index).join("_")}`;
  if (targetFactGroups.length > 0) return undefined;
  if (pathogenesisAnchors.some((anchor) => target.includes(anchor))) return undefined;
  const normalizedTarget = lockedClinicalText(target);
  const priorSupportedPhrases = [
    prior.overview?.overallPathogenesis,
    ...(prior.pathogenesis?.chain || []).flatMap((item) => [item.pathogenesis, item.syndromeEvidence, item.patientFact]),
  ].map(lockedClinicalText).filter((item) => item.length >= 4);
  if (normalizedTarget.length >= 4 && priorSupportedPhrases.some((phrase) => phrase.includes(normalizedTarget) || normalizedTarget.includes(phrase))) {
    return undefined;
  }
  const priorSyndrome = lockedClinicalText(prior.overview?.primarySyndrome);
  if (priorSyndrome && normalizedTarget && (priorSyndrome.includes(normalizedTarget) || normalizedTarget.includes(priorSyndrome))) return undefined;
  return "unrecognized";
}

export function doseInGrams(dose: string): number | undefined {
  const normalized = dose.trim().match(HERB_DOSE);
  if (!normalized) return undefined;
  const amount = Number(normalized[1]);
  return /^(?:mg|毫克)$/i.test(normalized[2]) ? amount / 1000 : amount;
}

export function dosePassesSafetySanityCeiling(name: string, dose: string): boolean {
  const liquid = liquidHerbDoseRule(name);
  if (liquid) {
    const amount = liquidHerbDoseMl(name, dose);
    return amount != null && amount <= liquid.maxMl;
  }
  const grams = doseInGrams(dose);
  if (grams == null) return false;
  const regulatoryClass = clinicianDoseHerbClass(name);
  if (regulatoryClass === "controlled_or_toxic" || regulatoryClass === "endangered_or_banned") return false;
  const limit = getTcmHerbDoseLimit(name);
  if (!Number.isFinite(grams) || grams <= 0 || grams > 500) return false;
  const historicalMax = limit?.max;
  // 本地逐药范围来自历史药典基线，只用于模型保守引导，不能冒充现行药典合规结论。
  // 医生工作台仅在达到明显异常的倍数级剂量时阻止结构化流转；逐味常规上限、毒性及特殊
  // 人群风险交给真实审方逐条提示并保留医生复核流程。模型原始候选仍由下方严格范围约束。
  const grossCeiling = historicalMax != null
    ? Math.min(500, Math.max(historicalMax * 4, historicalMax + 30))
    : 120;
  return grams <= grossCeiling;
}

/**
 * @param pediatric 儿童折算档位（pediatric-dose-rule）。有值时区间变成 (0, 成人上限 × 分数]——儿童低于成人下限是常态，
 *   只有超过折算上限才算越界；不传则是成人口径，与此前逐字节相同。
 */
export function doseWithinConservativeModelLimit(name: string, dose: string, decoctionMethod: string, pediatric?: PediatricDoseRule): boolean {
  if (liquidHerbDoseRule(name)) return liquidHerbDoseWithinRange(name, dose, pediatric ? pediatricDoseFractionFor(pediatric, name) : 1);
  const grams = doseInGrams(dose);
  const regulatoryClass = clinicianDoseHerbClass(name);
  if (regulatoryClass === "controlled_or_toxic" || regulatoryClass === "endangered_or_banned") return false;
  const limit = getTcmHerbDoseLimit(name);
  // 「由医师确定用量」类成分（无法定数值边界）：系统不比对边界，因为根本没有边界可比。
  // 它们照旧要求写出一个可解析的数值剂量（不接受空值或占位），并在 HIS 载荷里按类别标注
  // unverified_dose / toxic_regulated，最终由医师确认并经灵犀审方复核。
  // 这是甲方 2026-08-01 的显式决策：此前 fail-closed 让 1352/2915 的方一被锁定就只能返回
  // 非剂量结果；现在把「这一味的量由谁负责」讲清楚，而不是整张方作废。
  if (grams != null && isClinicianDoseHerb(name)) return true;
  if (grams == null || limit?.min == null || limit.max == null) return false;
  const governedRanges = governedDoseRanges(limit, decoctionMethod);
  if (pediatric) return grams > 0 && governedRanges.some((range) => grams <= pediatricDoseCeilingG(range.max, pediatric, name));
  return governedRanges.some((range) => grams >= range.min && grams <= range.max);
}

/** 合同按数值区间核对时认可的区间：主条目，加上与煎服方式相合的分途径条目。 */
function governedDoseRanges(limit: NonNullable<ReturnType<typeof getTcmHerbDoseLimit>>, decoctionMethod: string): Array<{ min: number; max: number }> {
  const routeMatchedAlternatives = (limit.alternatives || []).filter((range) =>
    range.sourceType === "routeDose" &&
    /煎服|汤剂|另煎|另炖/.test(`${range.routeForm || ""}${range.method || ""}`) &&
    /煎|汤|剂/.test(decoctionMethod)
  );
  return [{ min: limit.min as number, max: limit.max as number }, ...routeMatchedAlternatives];
}

/**
 * 合同自己认可的最大克数——doseWithinConservativeModelLimit 数值区间那一支的上沿（第五十三轮）。
 * 「普通药味超过上限时按上限给出」此前另用一套判据（只认单一药典来源），合同驳回而编译器不压的药味就修复轮原样重写、整页退成
 * 无剂量页（甲方 11.20 复测病历 13：6 岁患儿茯神按茯苓折算上限 7.5g，模型写高，茯神的用量依据是「按茯苓复核」而非药典原文）。
 * 现在按上限给出读这一个函数，两边不会再不一致。液体药、医师定量与管制药材没有可压的数值上限，返回 undefined。
 */
export function conservativeDoseCeilingG(name: string, decoctionMethod: string, pediatric?: PediatricDoseRule, writtenGrams?: number): { ceiling: number; adultCeiling: number } | undefined {
  if (liquidHerbDoseRule(name)) return undefined;
  const regulatoryClass = clinicianDoseHerbClass(name);
  if (regulatoryClass === "controlled_or_toxic" || regulatoryClass === "endangered_or_banned" || isClinicianDoseHerb(name)) return undefined;
  const limit = getTcmHerbDoseLimit(name);
  if (limit?.min == null || limit.max == null) return undefined;
  // 有写定剂量时只取低于它的上沿：两个互不相交的认可区间（3–9g 与 15–30g）之间写 12g，按 9g 给，绝不往上抬。
  const ceilings = governedDoseRanges(limit, decoctionMethod)
    .map((range) => ({ adultCeiling: range.max, ceiling: pediatric ? pediatricDoseCeilingG(range.max, pediatric, name) : range.max }))
    .filter((entry) => Number.isFinite(entry.ceiling) && entry.ceiling > 0 && (writtenGrams == null || entry.ceiling < writtenGrams));
  if (ceilings.length === 0) return undefined;
  return ceilings.reduce((best, entry) => (entry.ceiling > best.ceiling ? entry : best));
}

export type OrdinaryHistoricalDoseDeviation = {
  dose: string;
  min: number;
  max: number;
  basis: string;
  direction: "below_reference" | "above_reference";
  /** 儿童折算口径：此时 max 是折算后的儿童上限，成人区间在 adultMin/adultMax，direction 恒为 above_reference。 */
  pediatric?: PediatricDoseRule;
  adultMin?: number;
  adultMax?: number;
};

/**
 * Eligibility to DISPLAY an unverified proposal with reference-range advice, never dose approval.
 * Only the identified historical ordinary-use source is eligible. Route/preparation overrides,
 * curated or conflicting sources and unknown provenance keep the existing conservative contract.
 * A broad sanity ceiling is only an exclusion guard; passing it is not evidence of a safe dose.
 */
const ORDINARY_PROCESSING_PREFIX = /^(?:麸炒|土炒|米炒|蜜炙|炒焦|炒|焦|煅|蜜|炙|酒|醋|盐)/;

/** 「普通炮制前缀 + 药典标准名」的原药名；不是这种构词时返回 undefined。 */
export function ordinaryProcessedBaseHerbName(name: string): string | undefined {
  const base = name.replace(ORDINARY_PROCESSING_PREFIX, "");
  if (base === name || base.length < 2) return undefined;
  const identity = resolveGovernedTcmHerbIdentity(base);
  return identity.status === "exact_standard_name" && identity.candidates.length === 0 ? base : undefined;
}

export function ordinaryHistoricalDoseDeviation(
  herb: { name?: unknown; dose?: unknown; isToxic?: unknown },
  decoctionMethod: string,
  pediatric?: PediatricDoseRule,
): OrdinaryHistoricalDoseDeviation | undefined {
  if (typeof herb.name !== "string" || typeof herb.dose !== "string" || herb.isToxic === true) return undefined;
  const name = herb.name.trim();
  const identity = resolveGovernedTcmHerbIdentity(name);
  // 身份目录没有收的常用炮制品（煅海螵蛸、炒谷芽、炒鸡内金）：去掉闭集内的普通炮制前缀后是药典标准名、且非毒性，
  // 按原药算普通药味（2026-10-13）。剂量层本来就把它们对到原药的药典范围，只是这里的身份判据把它们挡在
  // 「普通药味超量按上限处理」之外——合成集 190 例里 2 例因一味消食药、一味制酸药的用量整方退成非剂量页。
  // 制/炮这类减毒炮制不在前缀里；毒性药照旧不走本路径。
  const ordinaryBase = !identity.canonicalName && identity.candidates.length === 0
    ? ordinaryProcessedBaseHerbName(name)
    : undefined;
  if ((!identity.canonicalName && !ordinaryBase) || identity.candidates.length > 0 || !isKnownTcmHerbName(name)) return undefined;
  if (clinicianDoseHerbClass(name) || getTcmHerbGenerationSafetyProfile(name).isToxic) return undefined;
  if (ordinaryBase && (clinicianDoseHerbClass(ordinaryBase) || getTcmHerbGenerationSafetyProfile(ordinaryBase).isToxic)) return undefined;
  if (!dosePassesSafetySanityCeiling(name, herb.dose)) return undefined;
  const limit = getTcmHerbDoseLimit(name);
  // 合同核对用的任何数值区间都可以按它的上沿给出（第五十三轮）：药典原文、同条目分列用量（生地黄 10～15g）、受控等价条目
  //（茯神按茯苓）、来源冲突时合同同样认可的分途径区间。此前只认单一药典来源，茯神、来源冲突的药味被合同驳回却不压，整页作废。
  // 药典外参考用量（sourceType=reference）是医师定量类，合同本不按区间驳回，不在此列。
  if (!limit || (limit.sourceType !== "dose" && limit.sourceType !== "routeDose") || typeof limit.basis !== "string") return undefined;
  const { min, max } = limit;
  const basis: string = limit.basis;
  if (typeof min !== "number" || typeof max !== "number" || !Number.isFinite(min) || !Number.isFinite(max) || min <= 0 || min > max) return undefined;
  const grams = doseInGrams(herb.dose);
  if (grams == null || doseWithinConservativeModelLimit(name, herb.dose, decoctionMethod, pediatric)) return undefined;
  const ceiling = conservativeDoseCeilingG(name, decoctionMethod, pediatric, grams);
  if (pediatric) {
    if (!ceiling) return undefined;
    return { dose: herb.dose, min: 0, max: ceiling.ceiling, basis, direction: "above_reference", pediatric, adultMin: min, adultMax: ceiling.adultCeiling };
  }
  // 低于全部认可区间的成人剂量不改、只批注（儿童、老人、体弱者用量可低于常用下限）。
  if (!ceiling) return grams < min ? { dose: herb.dose, min, max, basis, direction: "below_reference" } : undefined;
  return { dose: herb.dose, min, max: ceiling.adultCeiling, basis, direction: "above_reference" };
}

/** 按上限给出时写给医生的依据：药典原文照写；受控等价条目写「按X的药典用量」，其余写依据原文。 */
export function doseCeilingBasisLabel(name: string, basis: string): string {
  if (basis.startsWith("中华人民共和国药典：2020年版．一部")) return "《中国药典》2020年版一部规定的";
  const equivalent = controlledDoseEquivalentTarget(name);
  if (equivalent) return `按${equivalent}的《中国药典》2020年版一部用量核对的`;
  return `「${basis}」所定的`;
}

const M04_SPECIAL_POPULATION_MATCHERS: ReadonlyArray<{
  population: RegExp;
  patient: RegExp;
  /** 有它时以它为准（数值年龄要按小数年龄算，正则写不对）；patient 正则仍并联生效，保持原有的词面触发。 */
  isPatient?: (context: string) => boolean;
  /**
   * 病历明确否认了这一人群状态时返回 true，此时词面命中不算（2026-10-13）。
   * 词面判据按分句看否定，但「未哺乳」这种「未＋动词」不在分句否定词表里：病历写「现否认妊娠，未哺乳」的普通女性，
   * 方中一味苦杏仁被判「哺乳期高风险」，三轮修复后整方退成非剂量页（甲方既往病例回放实测）。
   * 否认与否交给孕哺状态的受治理判据（clinical-state，与安全闸门同源，「最后一次当前陈述为准」）。
   */
  denied?: (context: string) => boolean;
  /**
   * 知识库人群名合写了几类（「出血倾向/月经期/抗凝状态」）时各类各自的病历写法。拟加药味的慎用提示「本例有…的记录」只写病历里记着的那一类
   *（第四十六轮复核 C067：月经量多的患者加三七，提示写成「本例有出血倾向/月经期/抗凝状态的记录」，病历并无抗凝）。
   */
  members?: ReadonlyArray<{ label: string; patient: RegExp; isPatient?: (context: string) => boolean }>;
  code: string;
}> = [
  {
    population: /孕期|妊娠/, patient: /妊娠|怀孕|孕妇|孕期|备孕|计划妊娠/, code: "pregnancy",
    // 是否孕妇只看受治理的妊娠判据（阳性或可疑），与安全闸门同源（2026-10-24）。此前看「妊娠/怀孕」字面，病历写
    //「妊娠可能性尚待核实」「妊娠状态未知」也按孕妇拦知识库孕期规则，而什么都没写的同龄女性不拦——同一状态两种处置；
    // 反过来「宫内早孕」「停经40天时查HCG（+）」没有这几个字，字面判据又认不出（10/14 记录的缺口）。
    // 备孕/未避孕这一档（妊娠不是阳性或可疑）照旧不按知识库孕期规则拦：知识库把红花、桃仁、附子这些药典只列为
    //「孕妇慎用」的也记成 HIGH，照它拦就把慎用药一并删了。这一档只拦药典孕妇禁用的（见函数开头），慎用的在编译器里逐味标注。
    isPatient: (context) => isPositiveOrPossibleClinicalState(assessPregnancyState(context)),
    denied: (context) => !isPositiveOrPossibleClinicalState(assessPregnancyState(context)),
  },
  { population: /哺乳期/, patient: /哺乳|乳母|产后喂养/, code: "lactation", denied: (context) => assessLactationState(context).status === "negative" },
  // 儿童臂不再自带一份正则：数值年龄按小数年龄判（「患者年龄：0.5岁」「6.0833岁」旧正则匹配不上，月龄婴儿与带月数的儿童整段漏判），
  // 定性词沿用分句开头口径。与安全门、剂量折算读同一份 pediatric-dose-rule。
  { population: /儿童|婴幼儿/, patient: /儿童|婴儿|幼儿|小儿|未成年/, isPatient: isPediatricGroundingText, code: "pediatric" },
  {
    population: /出血倾向|月经期|抗凝状态/, patient: /出血倾向|月经期|经期/, isPatient: currentAntithromboticTherapyRecorded, code: "bleeding_anticoagulation",
    members: [
      { label: "出血倾向", patient: /出血倾向/ },
      { label: "月经期", patient: /月经期|经期/ },
      { label: "抗凝状态", patient: /抗凝状态/, isPatient: currentAntithromboticTherapyRecorded },
    ],
  },
  { population: /老年人/, patient: /老年|高龄|(?:年龄|患者年龄)\s*[:：]?\s*(?:6[5-9]|[7-9]\d|1\d{2})\s*岁/, code: "older_adult" },
  // 肝功能异常、转氨酶升高也算（第二十三轮，S-hepatic-014「转氨酶升高」加补骨脂没有任何提示）：知识库这一人群的规则是可致肝损伤的药
  //（何首乌、补骨脂、雷公藤、黄药子…，除朱砂外都是慎用级），已有肝功能异常者同样要避开或监测。
  { population: /肝功能不全/, patient: /肝功能不全|肝衰竭|失代偿期肝硬化|Child-Pugh\s*[BC]|肝功能(?:异常|损害|受损)|肝损伤|(?:谷丙|谷草)?转氨酶(?:明显|轻度|显著)?(?:升高|增高|偏高)|(?:ALT|AST)\s*[:：]?\s*\d{3}/i, code: "hepatic_impairment" },
  { population: /肾功能不全/, patient: /肾功能不全|肾衰竭|尿毒症|慢性肾脏病|慢性肾病|eGFR\s*[:：]?\s*(?:[0-5]?\d(?:\.\d+)?)\b/i, code: "renal_impairment" },
  { population: /心血管病/, patient: /心力衰竭|心衰|冠心病|心律失常|高血压|心肌梗死|心绞痛/, code: "cardiovascular_disease" },
  {
    population: /心血管\/青光眼\/前列腺/, patient: /心血管病|心力衰竭|心衰|冠心病|心律失常|高血压|青光眼|前列腺增生/, code: "cardio_glaucoma_prostate",
    members: [
      { label: "心血管病", patient: /心血管病|心力衰竭|心衰|冠心病|心律失常|高血压/ },
      { label: "青光眼", patient: /青光眼/ },
      { label: "前列腺增生", patient: /前列腺增生/ },
    ],
  },
  { population: /糖尿病/, patient: /糖尿病|血糖控制不佳|糖化血红蛋白升高/, code: "diabetes" },
  { population: /体虚\/胃弱/, patient: /体虚|体质虚弱|胃弱|脾胃虚弱/, code: "frailty_gastric_weakness" },
  { population: /运动员/, patient: /运动员|竞技体育|兴奋剂检查/, code: "athlete" },
];

/**
 * 拟加药味（随证加减）的慎用级人群提示（剂量一致化 D4，第二十三轮）：知识库里该味中等风险（慎用）的人群，本例病历记有其一时返回人群名。
 * 判据与开方核对的高风险拦截同一组人群匹配（M04_SPECIAL_POPULATION_MATCHERS），只是等级不同：高风险拦下，慎用写明。
 */
/**
 * 病历肯定记载、且是患者本人的（不是「母亲…高血压」「父亲有冠心病」这类他人的病史）：customer 形状的家族史常不带栏目名，
 * 按行去掉家族史一栏不可靠（第四十九轮 hold40 h08：「母亲肥胖、高血压」写成「附子心血管病慎用；本例有心血管病记录」）。与安全门同一套语境判定。
 */
function patientOwnTermAffirmed(clinicalContext: string, pattern: RegExp): boolean {
  if (!contextAffirmsTerm(clinicalContext, pattern)) return false;
  const normalized = clinicalContext.replace(/[\r\n]+/gu, "。").replace(/[^\S\r\n]+/gu, "");
  const global = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`);
  return [...normalized.matchAll(global)].some((match) => recordMentionPolarityAt(normalized, match.index ?? 0) === "affirmed");
}

export function recordedPopulationCautions(herbName: string, rawClinicalContext: string): string[] {
  if (!rawClinicalContext.trim() || !herbName.trim()) return [];
  // 过敏史、家族史一栏里写到的药名与病不是本例的人群状态（第四十六轮复核 C034、C043：过敏史「阿司匹林诱发喘息/胃部不适」，加减行写成
  //「本例有出血倾向/抗凝状态的记录」）。这里写的是给医生看的「本例有…」，只读本例当前的记载；剔药的人群判据（m04GenerationSpecialPopulationIssue）不动。
  const clinicalContext = rawClinicalContext.split("\n").filter((line) => !/^\s*(?:药物)?(?:过敏史|家族史)\s*[:：]/u.test(line)).join("\n");
  const populations = new Set<string>();
  // 孕哺两类只给可能属于的人（10 岁以上女性；病历的母亲孕产史不是患者本人，第四十一轮 m24：8 月龄男婴的加减写「佩兰孕期慎用，本例有孕期记录」），
  // 且只列有药典依据的慎用（boundaryRuleShown，与逐味提示同一判据：王不留行是下乳药，「哺乳期慎用」是功效分类抽出来的，第四十一轮 m32）。
  const ageYears = labeledAgeYears(clinicalContext);
  const reproductive = !/患者性别[：:]\s*男/u.test(clinicalContext) && (ageYears == null || ageYears >= 10);
  for (const rule of getTcmHerbGenerationSafetyProfile(herbName.trim()).populationRules) {
    if (rule.severity !== "MEDIUM") continue;
    if ((rule.population.includes("孕") || rule.population.includes("哺乳")) && (!reproductive || !boundaryRuleShown(herbName.trim(), rule))) continue;
    const matcher = M04_SPECIAL_POPULATION_MATCHERS.find((item) => item.population.test(rule.population));
    if (matcher && !matcher.denied?.(clinicalContext) && (patientOwnTermAffirmed(clinicalContext, matcher.patient) || matcher.isPatient?.(clinicalContext))) {
      const recorded = (matcher.members || []).filter((member) => member.isPatient ? member.isPatient(clinicalContext) : patientOwnTermAffirmed(clinicalContext, member.patient)).map((member) => member.label);
      populations.add(recorded.length > 0 ? recorded.join("/") : rule.population.trim());
    }
  }
  return [...populations];
}

/** 这一味药对本例是否属于开方核对要拦的（人群高风险、药典孕妇禁用档、儿童禁用、过敏原同源、活动性出血时的活血化瘀药）。 */
export function herbBarredForCase(herb: string, clinicalContext: string): boolean {
  return Boolean(herb.trim() && clinicalContext.trim() && m04GenerationSpecialPopulationIssue([{ name: herb.trim() }], clinicalContext));
}

/** 可选加味：禁用与本例已记录人群的慎用都不加，编译/补写/缓存投影同源。 */
export function herbAdditionPopulationConflict(herb: string, clinicalContext: string): boolean {
  return herbBarredForCase(herb, clinicalContext) || recordedPopulationCautions(herb, clinicalContext).length > 0;
}

export function m04GenerationSpecialPopulationIssue(
  herbs: ReadonlyArray<{ name?: unknown; role?: unknown }>,
  clinicalContext: string,
): string | undefined {
  if (!clinicalContext.trim()) return undefined;
  // 病历记录在孕（妊娠阳性）：药典 2020 标注孕妇慎用的饮片不作君药、臣药（2026-11-14 第四十五轮，用户定：甲方 100 例 C097 孕 12 周腰酸，
  // 牛膝、枳壳与川芎、延胡索作君臣行气活血）。第五十一轮起不分君臣佐使（见下）；加减行同一判据（herbAdditionPopulationConflict）。
  // 第四十六轮（总指挥定）扩到可疑妊娠（「不能排除妊娠」「可能怀孕」）：与剂量一致化 D4 可疑妊娠给剂量、医生确认才可采纳同一口径。
  // 妊娠状态没有记录的育龄女性（pregnancy_unknown 档，第十七轮定）不在此列，那一档只避药典孕妇禁用药。
  // 第五十二轮：育龄女性停经伴腹痛或阴道出血（与闸门产科提示、24 小时早孕评估通道同一判据）按可疑妊娠处理药典孕妇慎用药
  //（e05-17 停经45天、右下腹撕裂样痛伴阴道流血：妊娠判据读为未知，制附子、花蕊石照样进方）。
  if (isPositiveOrPossibleClinicalState(assessPregnancyState(clinicalContext)) || pregnancyPainOrBleedingSignalInGroundingText(clinicalContext)) {
    // 教材新增清单只读患者本人的妊娠提及；assessPregnancyState 负责状态，全文极性判据负责主语。
    const normalizedContext = clinicalContext.replace(/[\r\n]+/gu, "。").replace(/[^\S\r\n]+/gu, "");
    const pregnancyEvidence = assessPregnancyState(normalizedContext).evidence || "";
    // 停经伴腹痛/出血这一路是患者本人的停经（判据自带性别、年龄与否认），不再另核主语。
    const patientPregnancy = pregnancyPainOrBleedingSignalInGroundingText(clinicalContext) || Boolean(pregnancyEvidence) && [...normalizedContext.matchAll(new RegExp(pregnancyEvidence.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"), "gu"))]
      .some((match) => recordMentionPolarityAt(normalizedContext, match.index!) === "affirmed");
    // 第五十一轮（用户 11/18 按建议定）：已记录在孕或可疑妊娠时，药典孕妇慎用饮片在任何位置都不用——甲方 P0「特殊人群禁忌 100%」，
    // 评审判 C064 孕 20 周佐使位的牛膝、C097 孕 12 周的行气药为错。佐使位的由定稿逐味剔除（dropSafetyConflictingM04CandidateHerbs，
    // 方义改写、notApplicable 写明），君药由修复轮换掉。
    for (const [herbIndex, herb] of herbs.entries()) {
      if (chpPregnancyLabel(herb.name)?.level === "caution" || (patientPregnancy && textbookPregnancyRestricted(String(herb.name || "")))) return `herb_${herbIndex}_special_population_high_risk_pregnancy`;
    }
  }
  // 儿童禁用药味（药典 2020、十三五教材、国家药监部门通告；数据 tcm-pediatric-dose-rule.source.json）：与知识库里
  // 按人群登记的 HIGH 规则同一出口——修复轮删掉该味，不再靠「模型自觉」。慎用级只在编译器里批注，不驱动修复。
  const pediatricRule = pediatricDoseRuleFromGroundingText(clinicalContext);
  if (pediatricRule) {
    for (const [herbIndex, herb] of herbs.entries()) {
      const name = typeof herb.name === "string" ? herb.name.trim() : "";
      if (name && pediatricHerbRestriction(name, pediatricRule)?.level === "prohibited") {
        return `herb_${herbIndex}_special_population_high_risk_pediatric`;
      }
    }
  }
  // 备孕/未避孕（owner 2026-10-14）：照常给剂量，药典 2020 孕妇禁用/忌用的饮片不进方——与知识库按人群登记的 HIGH 规则同一出口，
  // 修复轮删掉该味。码沿用 pregnancy：修复提示与人群口径相同。
  // 2026-10-24 起再加一档：15–49 岁女性、病历没有记录妊娠状态（chpPregnancyHerbTier 的 pregnancy_unknown），同样只拦药典孕妇禁用的。
  if (chpPregnancyHerbTier(clinicalContext)) {
    for (const [herbIndex, herb] of herbs.entries()) {
      if (chpPregnancyLabel(herb.name)?.level === "prohibited") return `herb_${herbIndex}_special_population_high_risk_pregnancy`;
    }
  }
  // 病历记录的食物等过敏（第二十一轮，B061）：与过敏原同源的饮片（鸡子黄、蜜炙饮片、淡豆豉、海马…，分类表 avoid 档）不进方，
  // 与人群 HIGH 规则同一出口，修复轮删掉该味；caution 档只在注意事项里提示。
  const allergens = recordedAllergensInText(clinicalContext, clauseLocalMentionPolarityAt);
  if (allergens.length > 0) {
    for (const [herbIndex, herb] of herbs.entries()) {
      const name = typeof herb.name === "string" ? herb.name.trim() : "";
      if (name && allergenHerbMatch(name, allergens)?.action === "avoid") return `herb_${herbIndex}_special_population_high_risk_allergy`;
    }
  }
  // 活动性出血红旗（剂量一致化 D4：红旗也给剂量）：《中药学》归为活血化瘀药的不进方，与「出血倾向/抗凝」人群同一出口。
  if (activeBleedingInGroundingText(clinicalContext)) {
    for (const [herbIndex, herb] of herbs.entries()) {
      const name = typeof herb.name === "string" ? herb.name.trim() : "";
      if (name && getTcmHerbFunctionCategories(name).includes("活血化瘀药")) return `herb_${herbIndex}_special_population_high_risk_bleeding_anticoagulation`;
    }
  }
  // 第四十九轮 D2：没有出血也不用；活动性出血分类仍先走原出口。
  if (currentAntithromboticTherapyRecorded(clinicalContext)) {
    for (const [herbIndex, herb] of herbs.entries()) {
      const name = typeof herb.name === "string" ? herb.name.trim() : "";
      if (name && antithromboticHerbAvoid(name)) return `herb_${herbIndex}_special_population_high_risk_antithrombotic_therapy`;
    }
  }
  for (const [herbIndex, herb] of herbs.entries()) {
    const name = typeof herb.name === "string" ? herb.name.trim() : "";
    if (!name) continue;
    const profile = getTcmHerbGenerationSafetyProfile(name);
    for (const rule of profile.populationRules) {
      if (rule.severity !== "HIGH") continue;
      const matcher = M04_SPECIAL_POPULATION_MATCHERS.find((item) => item.population.test(rule.population));
      if (matcher && !matcher.denied?.(clinicalContext) && (contextAffirmsTerm(clinicalContext, matcher.patient) || matcher.isPatient?.(clinicalContext))) {
        return `herb_${herbIndex}_special_population_high_risk_${matcher.code}`;
      }
    }
  }
  return undefined;
}

/**
 * 药味「配伍意义」是否与受治理知识库同源。
 *
 * **导出供回归钉住真实判据**（不在测试里重建副本——重建的判据改了不会红）。
 * 特别是第 3190 行那条角色兜底句放行：甲方 7.1 要求「没有对得上本方治法的功效条目时，
 * 宁可写角色兜底句，也不照印全部功效」，而兜底句不是知识库串的子集。曾有一版改动因为
 * 担心兜底句被判 function_ungrounded 拖垮整个候选，转而放宽 7.1 去照印全部功效——
 * 那条放行其实一直都在。test:customer-review 现在两头都钉：7.1 的输出形态 + 兜底句可接地。
 */
/**
 * @param lenient 只在 **finalize（修复机会已用尽）** 传 true：模型写了一句合理的方义，就用模型的，不再因为
 *   「没有任何概念组与库里功效文本重叠」而整句作废、退回占位句（甲方 9.24/9.27：6/68 味药显示「需医生结合方义复核」，
 *   例如使药泽泻写「引药下行、导浊阴下泄」——没有任何功效概念词，被判无依据）。
 *   宽松档**保留全部安全判据**：营销/疗效吹嘘词、高影响方向（清热/活血/温阳/攻下）必须有库内佐证、
 *   毒性药必须提毒性/慎用、泻下类药不得只写补益；放宽的只有「至少一个概念组与库文本重叠」这一条。
 */
/** 药味功效说法的概念组（接地判据与交付面去伪共用这一张）。 */
const HERB_FUNCTION_CONCEPT_GROUPS: readonly RegExp[] = [
  /补(?:中|脾|肺|肾)?气|益(?:中|脾|肺|肾)?气|扶正|补中|补益|升阳|举陷|固表|托毒|生肌/,
  /养(?:心|肝)?血|补(?:心|肝)?血|益血/,
  /活血|化瘀|行瘀|和血/,
  /安神|宁心|宁神|养心|定志|镇惊|安魂|定魄/,
  /健脾|补脾|益脾|补益心脾|益心脾|健运/,
  /理气|行气|疏肝|舒肝|解郁|开郁/, /清热|泻火|凉血/, /化痰|祛痰/, /利湿|渗湿|利水|祛湿/,
  /温阳|扶阳|散寒|温中|温肾/, /滋阴|养阴|育阴|生津/, /解表|祛风|疏风|散风/, /止痛/, /止咳|平喘/,
  /消食|导滞/, /收涩|敛汗|固涩/, /止血/, /通便|泻下|攻下/,
];
/** 引经方向说法只认原词（桔梗「载药上行」写成「载药下行」是错的，不能按概念组放过）。 */
const HERB_GUIDING_DIRECTION = /(?:载|引)(?:药|血|火)?(?:上|下)行|引火归[元原]/gu;

/**
 * 模型写的药味功效里，知识库与核对词典都不给这味药的说法（2026-10-18，验收集 G：黄柏「滋阴清热」、黄连「舒肝和胃」、
 * 益智「益气」、桔梗「载药下行」）。只返回需要去掉的词，不改准入判据（herbFunctionMatchesKnowledge 不变：收紧它会改变
 * 君药与配伍面准入，见 test:herb-breadth-surface）。knowledgeText 由调用方给（交付面用知识库原文＋核对词典的展示文本）。
 */
/** 这段文字是不是落在某个功效概念组里（交付面去掉无依据的词之后，判断剩下的半句还算不算一条功效）。 */
/**
 * 去掉无依据的方向词之后剩下的半句，知识文本里有没有依据（第四十六轮：白薇「健脾益气」去掉「益气」剩「健脾」照留，白薇并无健脾之功）：
 * 知识文本里有这半句，或这半句所在的功效概念组在知识文本里也有。
 */
export function herbFunctionPhraseSupported(phrase: string, knowledgeText: string): boolean {
  if (!phrase || !knowledgeText) return false;
  if (knowledgeText.includes(phrase)) return true;
  const groups = [...HERB_FUNCTION_CONCEPT_GROUPS, ...DISPLAY_DIRECTION_GROUPS].filter((group) => group.test(phrase));
  return groups.length > 0 && groups.every((group) => (DISPLAY_DIRECTION_SUPPORT.get(group.source) || group).test(knowledgeText));
}

export function herbFunctionPhraseRecognized(phrase: string): boolean {
  return HERB_FUNCTION_CONCEPT_GROUPS.some((group) => group.test(phrase)) || DISPLAY_DIRECTION_GROUPS.some((group) => group.test(phrase));
}

// 交付面只去「方向性」的错说法（补益、清热、温阳、活血、安神、攻下、疏肝理气、解表祛风）：把药的性质说反、说偏，医生会被误导。
// 止痛、止咳、化痰、利湿、消食、收涩、止血、健脾这类随证的作用不去——知识库条目是字面写法（秦艽「止痹痛」、黄芪「补气升阳」），
// 按字面去会把教材承认的作用也删掉（2026-10-18 回放 1,665 个候选：黄芪「健脾」、秦艽「止痛」、法半夏「止咳」）。
// 同义写法补进比对：柴胡「升举阳气」即升阳，砂仁「温脾」即温中，鹿角胶「温补肝肾」、知识库分类「补阳药」即温阳，白芍「敛阴」即养阴；
// 泛称「补益」「扶正」不算补气（杜仲「补益肝肾」曾因此被去成「肝肾」）。生津算养阴一类（鹿角胶被写成「润燥生津」，2026-10-18 甲方病历 6）。
const DISPLAY_DIRECTION_GROUPS: readonly RegExp[] = [
  // 「升举清阳」「升清」也是升阳一类（2026-10-19 M 集 TCM-SD-422563 当归「养血活血，升举清阳」、480531 广藿香「升清荣窍」）；
  // 荷叶「升发清阳」照认。
  /补(?:中|脾|肺|肾|心|元)?气|益(?:中|脾|肺|肾|心|元)?气|补中|升阳|升举阳气|升举清阳|升发清阳|升清|举陷|固表/,
  /养(?:心|肝)?血|补(?:心|肝)?血|益血/,
  /活血|化瘀|行瘀|和血/,
  /安神|宁心|宁神|养心|定志|镇惊|安魂|定魄/,
  // 「清解郁热」同清郁热（M 集 TCMChat-test-53 青皮）；「通阳」归温阳一类（M 集 MTCMB-35 陈皮「通阳宣痹」；桂枝库里是「助阳化气」，同类照留）；
  // 「通利大便」归通便一类（M 集 BEST4SDT-210 川木通）。
  /理气|行气|疏肝|舒肝|解郁|开郁/, /清热|泻火|凉血|清(?:解)?(?:郁|湿)热/,
  /温阳|通阳|扶阳|散寒|温中|温肾|温脾|温补|补肾阳|补阳|助阳|壮阳/, /滋阴|养阴|育阴|敛阴|补阴|生津/, /解表|祛风|疏风|散风/,
  /通便|泻下|攻下|通利肠腑|通肠腑|通利大便|通大便/,
  // 解暑另成一类（2026-10-19，验收集 X-G-0811 等三例枇杷叶「清热解暑」）：知识库错条剔除后，「清热」按上面清热一类去掉，
  // 「解暑」若不成类就只能靠「剩半句不是功效」整句去掉。回放 748 份处方 5,460 条功效栏：写解暑的 19 条，
  // 无依据的只有这三条枇杷叶（滑石、青蒿、佩兰库里本就有解暑）。
  /解暑|祛暑|清暑|消暑/,
  // 下面几类（2026-10-19 Claude 评审 M 集 G 模块）：功效栏把这味药没有的方向写上去，此前不在任何一类里，查不出来——
  // 酸枣仁与远志「聪耳」（MTCMB-10）、桑白皮「润目止痛」（BEST4SDT-118）、枳实「燥湿化痰」（MTCMB-59，库里只有化痰）、
  // 黄芩「化痰止咳」、白术「助运化痰」、人参「助运化湿」。支持判据放宽到同一病理产物或部位（痰饮、水湿、耳、目），
  // 知识库提到就照认：广藿香库里是「芳香化浊」、蒲公英是「利尿通淋」，写「化湿」「利湿」照留。
  // 只作用于功效栏与加减理由的展示（herbFunctionClaimUnsupportedPhrases），不进 herbFunctionMatchesKnowledge 的准入判断。
  // 回放 1,082 份已存输出 6,000 余条功效栏，止痛、利咽两类试过又撤下：知识库功效栏不全（高良姜库里只有「温中理气，散寒」），
  // 新判出的近两百条大半是对的说法。
  /聪耳|益聪/,
  /润目/,
  /燥湿/,
  /化痰|祛痰|消痰|涤痰|豁痰|除痰/,
  /化湿|祛湿|除湿|胜湿|利湿|渗湿/,
  // 第四十六轮逐字复核：鹿角「助息虚风」（温肾阳、强筋骨、行血消肿，没有息风之功）、辛夷「疏散风热」（辛温，散风寒、通鼻窍）。
  // 息风（内风）不同于祛风（外风）：知识库与核对词典要有息风、止痉、定惊、平肝潜阳一类才算。疏散风热是辛凉的说法：库里要有风热、辛凉、清热一类，
  // 辛温解表药（库里是散风寒、发散风寒药）写成疏散风热就是把药性说反了。
  /息(?:虚)?风|熄(?:虚)?风|定风/,
  /疏散风热|散风热|辛凉解表|辛凉透表|疏风清热|祛风清热|宣散风热|疏风散热/,
];
/** 上面几类的支持判据（按正则源文本取；没有的那一类就用它自己）。 */
const DISPLAY_DIRECTION_SUPPORT: ReadonlyMap<string, RegExp> = new Map([
  // 远志、石菖蒲库里是「开窍」（通九窍，耳目在内），写「聪耳」照留；酸枣仁没有。
  ["聪耳|益聪", /聪|耳|窍/],
  ["润目", /润目|明目/],
  ["化痰|祛痰|消痰|涤痰|豁痰|除痰", /痰|饮/],
  ["化湿|祛湿|除湿|胜湿|利湿|渗湿", /湿|浊|利水|利尿|渗|水肿/],
  ["息(?:虚)?风|熄(?:虚)?风|定风", /息风|熄风|止痉|定惊|镇惊|平肝|肝阳|潜阳|搐|定风/],
  ["疏散风热|散风热|辛凉解表|辛凉透表|疏风清热|祛风清热|宣散风热|疏风散热", /风热|辛凉|清热|清肺|泻火|凉/],
]);

export function herbFunctionClaimUnsupportedPhrases(claimedFunction: string, knowledgeText: string): string[] {
  if (!claimedFunction || !knowledgeText) return [];
  const unsupported: string[] = [];
  for (const group of DISPLAY_DIRECTION_GROUPS) {
    const global = new RegExp(group.source, "gu");
    const matches = [...claimedFunction.matchAll(global)].map((match) => match[0]);
    const support = DISPLAY_DIRECTION_SUPPORT.get(group.source) || group;
    if (matches.length > 0 && !support.test(knowledgeText)) unsupported.push(...matches);
  }
  // 固摄一类只在方向正相反时判：知识库没有任何收涩的说法、而有通利的说法（牛膝「固摄小便」，库里是利尿通淋、逐瘀通经，
  // 2026-10-19 M 集 RobustSDT-single_0141）。黄芪库里有固表、鹿茸库里没有通利，「益气固摄」「温肾固摄」不在此列——
  // 知识库功效栏不全，只按「没写」去判会把方解常用的说法也去掉。
  const astringent = [...claimedFunction.matchAll(/固摄|固涩|收涩|涩精|固精|缩尿|止遗/gu)].map((match) => match[0]);
  if (astringent.length > 0 && !/固|涩|敛|缩尿|止遗|止带|止汗|崩漏|安胎/u.test(knowledgeText) &&
    /利尿|通淋|利水|渗湿|逐瘀|通经|泻下|通便/u.test(knowledgeText)) unsupported.push(...astringent);
  // 引经方向：知识库写了相反方向（桔梗「载药上行」，说成「载药下行」），或完全没有引经的说法时才去；同方向的不同写法
  //（牛膝库里是「引血下行」，写「引药下行」）照留。
  // 库里只写「引经」没写方向、而功效是升举（升麻「升举阳气；引经」）时按向上算：升麻「引药下行」方向正相反（2026-10-19 M 集 TCM-SD-447767）。
  const knownDirections = new Set([...knowledgeText.matchAll(HERB_GUIDING_DIRECTION)].map((match) => /上/u.test(match[0]) ? "上" : "下"));
  if (knownDirections.size === 0 && /引经/u.test(knowledgeText) && /升举|升阳|升提/u.test(knowledgeText)) knownDirections.add("上");
  const guidesAtAll = knownDirections.size > 0 || /引经/u.test(knowledgeText);
  for (const match of claimedFunction.matchAll(HERB_GUIDING_DIRECTION)) {
    const direction = /上/u.test(match[0]) ? "上" : "下";
    if (!guidesAtAll || (knownDirections.size > 0 && !knownDirections.has(direction))) unsupported.push(match[0]);
  }
  return [...new Set(unsupported)];
}

/** 宽松档的方向底线（单独导出，功效栏与加药理由共用）：文字里写到清热、活血、温阳、攻下这四类方向时，该药的知识库功效里须有同一类。 */
const HERB_HIGH_IMPACT_DISPLAY_GROUPS: readonly RegExp[] = [/清热|泻火|凉血/, /活血|化瘀|行瘀|破血/, /温阳|扶阳|回阳|散寒/, /攻下|泻下|通便/];
export function herbHighImpactDirectionsSupported(name: string, claimed: string, options?: { splitHeatClearing?: boolean }): boolean {
  // splitHeatClearing：「清化痰热」「清利湿热」这类中间夹字的写法也算清热方向，两边同样处理（天麻写「清化痰热」，库里没有清热）。
  const heat = (text: string) => options?.splitHeatClearing && /清[\u4e00-\u9fa5]{1,3}热/u.test(text) ? `${text}，清热` : text;
  const knowledgeText = heat(herbKnowledgeFunctionText(name));
  return HERB_HIGH_IMPACT_DISPLAY_GROUPS.filter((group) => group.test(heat(claimed))).every((group) => group.test(knowledgeText));
}

export function herbFunctionMatchesKnowledge(name: string, claimedFunction: string, role = "", target = "", lenient = false): boolean {
  const knowledgeText = herbKnowledgeFunctionText(name);
  if (/(?:美容|养颜|改善视力|减肥|抗癌|延年益寿|包治|根治)/.test(claimedFunction)) return false;
  if (lenient && !/^(?:君|臣|佐|使|配伍)药，.*需医生结合方义复核$/.test(claimedFunction.trim()) &&
      /[\u4e00-\u9fa5]{4,}/.test(claimedFunction)) {
    if (!herbHighImpactDirectionsSupported(name, claimedFunction)) return false;
    const risk = getTcmHerbRiskProfile(name);
    if (/PURGATIVE_ATTACK|攻下|泻下药/.test(risk) && !/(?:攻下|泻下|通便|清热|泻火|活血|化瘀)/.test(claimedFunction)) return false;
    if (/毒性|有毒|大毒/.test(risk) && !/(?:有毒|毒性|峻烈|慎用)/.test(claimedFunction)) return false;
    return true;
  }
  const canonicalDisplay = getTcmHerbFunctionDisplayText(name, role, target);
  if (claimedFunction.trim() === canonicalDisplay.trim()) return true;
  // 方义按本方治法筛选后(甲方 7.1),写入的是知识库功效串的**子集**而不是整串
  // ——「人参：大补元气，复脉固脱，补脾益肺…」筛成「补脾益肺」。逐条包含即同源:
  // 每一条都出自库里那串,没有新增任何断言,与整串逐字相等是同一强度的接地。
  // 此前本函数按整串比对,筛选一上线就整片判 function_ungrounded,而该码在
  // route_not_decoction 之前返回,连朱砂「不可入汤剂」的安全边界都被它盖住了。
  const claimedClauses = claimedFunction.split(/[，,；;、]/).map((item) => item.trim()).filter(Boolean);
  if (knowledgeText && claimedClauses.length > 0 && claimedClauses.every((item) => knowledgeText.includes(item))) return true;
  // 库里没有可用功效条目时的受控兜底句(说不出该药在本方做什么,就说清它挂在哪条病机上)。
  if (/^(?:君|臣|佐|使|配伍)药，.*需医生结合方义复核$/.test(claimedFunction.trim())) return true;
  if (!knowledgeText) return false;
  // M04 model output is canonicalized to this exact local knowledge text before it reaches the
  // contract. The canonical source must not be rejected merely because a textbook category uses a
  // label outside the heuristic concept groups below. Non-canonical workbench edits still require
  // semantic overlap and all downstream dose/decoction/risk checks remain active.
  if (claimedFunction.trim() === knowledgeText.trim()) return true;
  const claimedGroups = HERB_FUNCTION_CONCEPT_GROUPS.filter((group) => group.test(claimedFunction));
  const highImpactGroups = [
    /清热|泻火|凉血/, /活血|化瘀|行瘀|破血/, /温阳|扶阳|回阳|散寒/, /攻下|泻下|通便/,
  ];
  const claimedHighImpact = highImpactGroups.filter((group) => group.test(claimedFunction));
  if (!claimedHighImpact.every((group) => group.test(knowledgeText))) return false;
  const riskProfile = getTcmHerbRiskProfile(name);
  if (/PURGATIVE_ATTACK|攻下|泻下药/.test(riskProfile) && !/(?:攻下|泻下|通便|清热|泻火|活血|化瘀)/.test(claimedFunction)) return false;
  if (/毒性|有毒|大毒/.test(riskProfile) && !/(?:有毒|毒性|峻烈|慎用)/.test(claimedFunction)) return false;
  return /[\u4e00-\u9fa5]{2,}/.test(claimedFunction) && claimedGroups.length > 0 && claimedGroups.some((group) => group.test(knowledgeText));
}

/**
 * 「这个候选已经是剥离过身份的自拟方」——**单一判据**，剥离器与合同放行口共用。
 *
 * 此前这条判据在两处各写各的：`markTransparentFormulaDeclassification` 用
 * 「formulaNames 非空」判断有没有身份要剥，而这里的放行口要求
 * 「formulaNames 为空 + constructionType=self_devised + 方名逐字命中自拟模板」三者同时成立。
 * 两边不认同一个东西，于是出现一整类漏网形态：模型给出经典方名却把 formulaNames 留空
 * （或整个字段缺失）时，剥离器认为「没有身份可剥」而原样放过，放行口又认不出它是自拟，
 * mode=single 对不上空 formulaNames ⇒ formula_direction_drift ⇒ 降级被拒 ⇒ 整方 0 味。
 *
 * 归档真实产物实测（六味地黄丸加黄柏知母方，同一份 M04 只改身份形态）：
 *   formulaNames 有值 → 通过；formulaNames=[] → formula_direction_drift；
 *   formulaNames 缺失 → formula_reference_missing。
 * 线上日志同期 44 次透明降级被拒中，26 次驳回码正是 formula_direction_drift。
 *
 * 判据本身不放宽：仍要求三者同时成立。改的是让剥离器**产出**这个形态，而不是让放行口迁就。
 */
export function isDeclassifiedSelfDevisedCandidate(
  candidate: { name?: unknown; formulaNames?: unknown; constructionType?: unknown; identityDeclassified?: unknown } | null | undefined,
): boolean {
  if (!candidate) return false;
  // 必须是**空数组**而不是缺失：`formulaNames` 缺失时合同在更前面就判 formula_reference_missing，
  // 若这里把缺失也当成「已剥离」，剥离器就会放过它，结果还是 0 味。缺失属于要修的形态。
  const names = candidate.formulaNames;
  const name = String(candidate.name || "").trim();
  // 交付面把「本例辨证组方」改写成给医生看的「自拟方」或「X加减」（delivered-surface），同一张已剥离方名的候选交付前后必须同一个判定。
  // 此前只认内部写法：交付投影之后再过一遍合同（交付闸门对签名后正文的第二次核对）就判 formula_direction_drift，整页退成
  //「尚未形成候选方药」（第五十七轮：留出集 h10 通窍活血汤，第四十九轮起 6 次全是这一页）。交付写法只在服务端剥离过身份时算
  //（identityDeclassified 是服务端字段，模型输出入口会剥掉，见 stripUntrustedM04IdentityMetadata）：模型自己写的方名照旧要过方名锁定。
  return Array.isArray(names) && names.length === 0 &&
    candidate.constructionType === "self_devised" &&
    (/^(?:本例辨证组方|辨证组方)(?:加减)?$/.test(name) || candidate.identityDeclassified === true);
}

/**
 * 候选引用的方名是否与 M03 锁定的方向一致——**单一判据**，合同与剥离器共用。
 *
 * 抽出来的原因与 isDeclassifiedSelfDevisedCandidate 完全同源：
 * markTransparentFormulaDeclassification 的第一档（组成可核验为「X 加减」时保留经典方名）
 * 此前不看 M03 锁的是哪张方。于是候选自称的经典身份即便**与 M03 锁定的不是同一张**也会被保留，
 * 合同随即判 formula_direction_drift ⇒ 整方作废。实测（归档 case-6，把 M03 锁改成二陈汤、
 * 候选仍自称六味地黄丸加黄柏知母方加减）：剥离后 formulaNames 原样保留，合同驳回。
 * 线上日志：修掉「formulaNames 为空」那一类之后，剩余 9 次降级被拒里仍有 6 次是这个码。
 *
 * 判据本身不放宽，只是把它变成两处共用的一份，避免第三次出现「两边各写各的」。
 */
export function formulaReferenceAlignsWithPrior(
  candidateFormulaNames: readonly string[],
  governedPriorNames: readonly string[],
  governedMode: string | undefined,
): boolean {
  // 同一首方的两种写法算同一首（sameGovernedFormula：辨证阶段锁教材写法「麻杏甘石汤」、开方阶段记目录条目名「麻黄杏仁甘草石膏汤」，第五十七轮 f27）。
  const same = (left: string, right: string) => left === right || sameGovernedFormula(left, right);
  if (governedMode === "alternatives") {
    return candidateFormulaNames.length === 1 && governedPriorNames.some((name) => same(name, candidateFormulaNames[0]));
  }
  if (governedMode === "single" || governedMode === "combined") {
    return candidateFormulaNames.length === governedPriorNames.length &&
      governedPriorNames.every((name) => candidateFormulaNames.some((candidate) => same(name, candidate)));
  }
  if (governedMode === "self_devised" || governedMode === "none") {
    return candidateFormulaNames.length === 0;
  }
  return false;
}

/**
 * 剥离器专用入口：候选**当前自称的经典身份**能否与 M03 锁定对齐。
 * 归一口径与合同侧逐字一致（同一个 governedFormulaNames + 同一个对齐谓词）。
 */
export function candidateClassicIdentityMatchesPrior(
  candidate: { formulaNames?: unknown } | null | undefined,
  prior: M03ReasoningLike | null | undefined,
): boolean {
  const governedPriorNames = governedFormulaNames(prior?.overview?.recommendedFormulaNames);
  const governedMode = prior?.overview?.formulaSelectionMode;
  // M03 没有建立受治理方名合同时，剥离器维持既有行为（不因本判据额外剥离）。
  if (governedPriorNames == null ||
    !["single", "combined", "alternatives", "self_devised", "none"].includes(String(governedMode))) {
    return true;
  }
  const candidateFormulaNames = governedFormulaNames(candidate?.formulaNames);
  if (candidateFormulaNames == null) return false;
  return formulaReferenceAlignsWithPrior(candidateFormulaNames, governedPriorNames, String(governedMode));
}

function crossStageReasoningIssue(
  reasoning: M04ReasoningLike,
  prior?: M03ReasoningLike | null,
  visibleContent = "",
  trustedWorkbenchEdit = false,
  waiveTherapyCoverageAnnotated = false,
  clinicalSourceText = "",
): string | undefined {
  void visibleContent;
  if (!prior) return undefined;
  const pairs: Array<[unknown, unknown, string]> = [
    [reasoning.overview?.primarySyndrome, prior.overview?.primarySyndrome, "primary_syndrome_drift"],
    [reasoning.overview?.overallPathogenesis, prior.overview?.overallPathogenesis, "pathogenesis_drift"],
    [reasoning.therapy?.overallPrinciple, prior.therapy?.overallPrinciple, "therapy_drift"],
  ];
  for (const [current, locked, issue] of pairs) {
    const currentText = lockedClinicalText(current);
    const lockedText = lockedClinicalText(locked);
    if (!currentText || !lockedText || currentText !== lockedText) return issue;
  }
  // Repeated Markdown summary labels are presentation-only and are rebuilt from the validated
  // structured object. Executable herb rows remain independently cross-checked below.
  const priorPathogenesis = [
    prior.overview?.overallPathogenesis,
    ...(prior.pathogenesis?.chain || []).map((item) => item.pathogenesis),
  ].map((item) => String(item || "")).join("；");
  const priorTherapy = getM03TherapyLock(prior).validationContext;
  const pathogenesisAnchors = priorPathogenesis.match(new RegExp(TCM_PATHOGENESIS_ANCHOR.source, "g")) || [];
  const priorNodes = (prior.pathogenesis?.chain || []).map((node, index) => ({
    id: typeof node.nodeId === "string" && /^P\d{1,2}$/.test(node.nodeId) ? node.nodeId : `P${index + 1}`,
    text: String(node.pathogenesis || node.syndromeEvidence || "").trim(),
  }));
  // A stable M03 always has at least one pathogenesis node. Older snapshots are re-run and signed
  // before M04, so there is no safe reason to fall back to free-text target matching here.
  const referenceContractEnabled = priorNodes.length > 0;
  for (const [candidateIndex, candidate] of (reasoning.formula?.candidates || []).entries()) {
    const therapyMatch = String(candidate.therapyMatch || "");
    if (!therapyMatchAligned(priorTherapy, therapyMatch)) {
      return `candidate_${candidateIndex}_therapy_unaligned`;
    }
    for (const [herbIndex, herb] of (candidate.herbs || []).entries()) {
      const target = String(herb.targetPathogenesis || "");
      if (referenceContractEnabled) {
        if (herb.targetKind === "pathogenesis_node") {
          const targetRef = String(herb.targetRef || "");
          const node = priorNodes.find((item) => item.id === targetRef);
          if (!node?.text) return `candidate_${candidateIndex}_herb_${herbIndex}_target_ref_invalid`;
          if (lockedClinicalText(target) !== lockedClinicalText(node.text)) return `candidate_${candidateIndex}_herb_${herbIndex}_target_ref_mismatch`;
          continue;
        }
        if (herb.targetKind === "formula_structure") {
          if (herb.targetRef !== "FORMULA_STRUCTURE") return `candidate_${candidateIndex}_herb_${herbIndex}_structure_ref_invalid`;
          if (herb.role !== "佐" && herb.role !== "使") return `candidate_${candidateIndex}_herb_${herbIndex}_structure_role_forbidden`;
          const expectedStructureTarget = formulaStructureTarget(herb.structureRole);
          if (!expectedStructureTarget) return `candidate_${candidateIndex}_herb_${herbIndex}_structure_type_invalid`;
          if (lockedClinicalText(target) !== lockedClinicalText(expectedStructureTarget)) return `candidate_${candidateIndex}_herb_${herbIndex}_structure_target_mismatch`;
          continue;
        }
        return `candidate_${candidateIndex}_herb_${herbIndex}_target_ref_missing`;
      }
      const contradiction = pathogenesisAnchors.length > 0
        ? targetContradictionReason(target, prior, pathogenesisAnchors, herb.role)
        : undefined;
      if (contradiction) {
        return `candidate_${candidateIndex}_herb_${herbIndex}_pathogenesis_unaligned_${contradiction}`;
      }
    }
    const emperorHerbs = (candidate.herbs || [])
      .map((herb, herbIndex) => ({ herb, herbIndex }))
      .filter(({ herb }) => herb.role === "君");
    if (emperorHerbs.length === 0) return `candidate_${candidateIndex}_emperor_missing`;
    if (emperorHerbs.length > 2 && !textbookNamesTheseAsEmperors(String(candidate.name || ""), emperorHerbs.map(({ herb }) => String(herb.name || "")))) return `candidate_${candidateIndex}_emperor_excess`;
    const primaryTherapy = primaryPathogenesisTherapyConcepts(prior);
    const requiresDirectKnowledgeAlignment = !trustedWorkbenchEdit && (
      candidate.constructionType === "self_devised" ||
      candidate.constructionType === "single_herb" ||
      (Array.isArray(candidate.formulaNames) && candidate.formulaNames.length === 0)
    );
    // 君药必须引用 P1。这是**模型给药味打标签的规范性**，不是用药安全：这张方的逐味药典剂量
    // 边界、十八反十九畏、特殊人群门禁、高影响方向对立此前都已单独通过；君药指向 P2 而非 P1
    // 说明模型认为次要病机才是主要矛盾，属推理一致性问题。
    //
    // 因此与紧邻的 emperor_therapy_mismatch 同口径：**生成与修复轮里照常报码**（让模型有机会
    // 按规范重打标签），只有在修复耗尽后的最后一公里（waiveTherapyCoverageAnnotated=true，
    // 仅透明降级/带批注受理路径会传）才不再阻断。owner doctrine：安全阻断、质量标注。
    // 实测：695 例全量里它占最后一公里拦截约 15%（59 次降级被拒中 9 次）。
    //
    // 只放这一个码。emperor_missing（一味君药都没有）与 emperor_excess（超过 2 味君药）
    // 仍然任何时候都拦——那是候选结构本身不成立，君臣佐使无从呈现，不是打标签的规范性问题。
    for (const { herb, herbIndex } of emperorHerbs) {
      if (herb.targetKind !== "pathogenesis_node" || String(herb.targetRef || "") !== "P1") {
        if (!waiveTherapyCoverageAnnotated) {
          return `candidate_${candidateIndex}_herb_${herbIndex}_emperor_not_primary`;
        }
      }
    }
    // ── 君药方向：整组判定，不再逐味判定（甲方 2026-08-08 定口径）──────────────
    //
    // 原实现要求**每一味**君药各自与主病机治法有概念交集。全量归档重放（922 组 M03→M04）
    // 显示这是第一大驳回族（18 例），而逐例还原后**没有一例是临床用错君药**：
    //   清胃散 黄连+升麻 —— 升麻库里只登记「发散风热药」，临床上它是升散郁火、火郁发之；
    //   桂枝汤 桂枝+白芍 —— 白芍与桂枝相配才成「调和营卫」；
    //   四神丸 补骨脂+肉豆蔻 —— 肉豆蔻与补骨脂相配才成「温补脾肾」。
    // 双君方的方义本来就在**配伍**上，拆开逐味核对等于否定复方配伍本身。
    //
    // 甲方决策：两味君药中**至少一味**功效对得上治法即通过。若确实选错，
    // 另一味兜底 + 医生复核 + 药师审方，而逐味剂量边界、十八反十九畏、特殊人群、
    // 寒热极性对立（unsupported_high_impact，任何时候不豁免）都在这道门之外独立执行。
    // M03 已锁定的受控经典方，其**基准组成内**的药味自动具备君药资格（甲方 2026-08-08 定口径 A）。
    //
    // 修的是一条自伤回路：M03 锁定经典方 → M04 组成继承不了该身份 → 服务端**自己**剥离方名
    // → 候选变成 self_devised / formulaNames=[] → requiresDirectKnowledgeAlignment 由 false 翻 true
    // → 该经典方的**传世君药**随即被判不合格。实测：系统主动推荐小青龙汤，然后判「麻黄的功效
    // 对不上温肺化饮」把自己推荐的方否掉；葛根汤的葛根、竹叶石膏汤的竹叶与石膏、清胃散的升麻
    // 同样。桂枝汤更是五味无一可任君。
    // 剥名是为了不冒用方名，不是为了否定组成——组成的正当性来自 M03 锁定的那张方。
    // 与 transparentFormulaTherapyIssue 里的基准豁免同源同写法。
    const emperorBaselineNames = [...new Set([
      ...(governedFormulaNames(candidate.formulaNames) || []),
      ...(governedFormulaNames(prior.overview?.recommendedFormulaNames) || []),
    ])];
    const emperorBaselineIdentities = new Set(
      executableFormulaCompilationReferences(emperorBaselineNames)
        .flatMap((reference) => reference.ingredients)
        .map((name) => canonicalTcmHerbIdentity(name)),
    );
    if (requiresDirectKnowledgeAlignment && primaryTherapy.size > 0) {
      const emperorInBaseline = emperorHerbs.some(({ herb }) =>
        emperorBaselineIdentities.has(canonicalTcmHerbIdentity(String(herb.name || ""))));
      if (!emperorInBaseline) {
      const emperorAlignment = emperorHerbs.map(({ herb, herbIndex }) => ({
        herbIndex,
        knowledge: herbTherapyConcepts(String(herb.name || "")),
      }));
      const anyKnown = emperorAlignment.some((item) => item.knowledge.size > 0);
      const anyAligned = emperorAlignment.some((item) => setsIntersect(item.knowledge, primaryTherapy));
      // 报码用第一味君药的下标：整组判定下「是哪一味」已无意义，但下标要保持数字形态，
      // 否则修复指导的匹配（herb_\d+_emperor_*）对不上，模型会收到裸码而只是重采样。
      const herbIndex = emperorAlignment[0]?.herbIndex ?? 0;
      // 全部君药都查不到功效 → 仍是知识缺口，保留原码（它有独立的处置路径）。
      if (!anyKnown) {
        return `candidate_${candidateIndex}_herb_${herbIndex}_emperor_knowledge_missing`;
      }
      if (!anyAligned && !waiveTherapyCoverageAnnotated) {
        return `candidate_${candidateIndex}_herb_${herbIndex}_emperor_therapy_mismatch`;
      }
      }
    }
  }
  const candidate = reasoning.formula?.candidates?.[0];
  const workbenchEdited = trustedWorkbenchEdit && candidate?.constructionType === "self_devised" && candidate?.modificationStatus === "modified" && /医生编辑版/.test(String(candidate?.name || ""));
  const governedPriorNames = governedFormulaNames(prior.overview?.recommendedFormulaNames);
  // 已剥离身份的自拟候选不再核 M03 锁定方的正向充分性（2026-09-29）：这条核的是「本方能不能沿用
  // 该方名」，候选已不沿用任何方名时它无从成立。此前核验排在剥离判定之前，于是透明降级路径拿到
  // 的永远是同一个码，整方作废——9/28 同一病例 12 分钟内 4 次开方全部 0 味（柴胡疏肝散），
  // 每次都先白跑一轮修复（M04 模型改不了 M03 的锁定）。药味、剂量、配伍等硬门照常执行。
  if (governedPriorNames?.length && !isDeclassifiedSelfDevisedCandidate(candidate)) {
    const sufficiencyIssue = namedFormulaPositiveSufficiencyIssue(prior, governedPriorNames, clinicalSourceText);
    if (sufficiencyIssue) return sufficiencyIssue;
  }
  const governedMode = prior.overview?.formulaSelectionMode;
  const governedContractEnabled = governedPriorNames != null &&
    ["single", "combined", "alternatives", "self_devised", "none"].includes(String(governedMode));
  if (governedContractEnabled && !workbenchEdited) {
    const candidateFormulaNames = governedFormulaNames(candidate?.formulaNames);
    if (candidateFormulaNames == null) return "formula_reference_missing";
    const candidateName = lockedClinicalText(candidate?.name);
    if (isDeclassifiedSelfDevisedCandidate(candidate)) return undefined;
    // 同一首方的另一种写法也算写了（目录条目名「麻黄杏仁甘草石膏汤」、方名写教材的「麻杏甘石汤」，第五十七轮 f27）。
    if (candidateFormulaNames.some((name) => !candidateNameMentionsFormula(candidateName, lockedClinicalText(name)))) {
      return "formula_reference_display_mismatch";
    }
    if (!formulaReferenceAlignsWithPrior(candidateFormulaNames, governedPriorNames, String(governedMode))) {
      // M03 未锁定任何方名时，服务端会按组成确定性反查补回身份（方名可追溯，restoreGovernedFormulaIdentity
      // 的「形态三」）。合同必须认得**自己这一侧生产出来的形态**，否则就是服务端生产了一个
      // 自己禁止的东西，把一张已通过全部安全校验的处方整方作废（甲方 2026-08-13 P0，实证见谓词注释）。
      // 判据独立重跑同一条组成反查、不信任任何标记字段，与两个产地共用——不再各写一份。
      if (isCompositionRestoredGovernedIdentity(candidate, governedPriorNames, String(governedMode))) {
        return undefined;
      }
      // M03 推荐方向是教材代表方而目录锁不住时，候选照教材命名不算偏离（isSignedTextbookFormulaIdentity，两个产地共用）。
      if (isSignedTextbookFormulaIdentity(candidate, prior, clinicalSourceText)) return undefined;
      // 方名不含病人信息：记下锁定方与候选方名，供生产日志统计这一驳回的来源（2026-10-18：生产 13 小时 11 次、本地主集约 50 次整方重生成）。
      console.info("[tcm-cdss:telemetry] formula_direction_drift", { locked: governedPriorNames, mode: governedMode, candidateNames: candidateFormulaNames, candidateName: String(candidate?.name || "").slice(0, 40) });
      return "formula_direction_drift";
    }
  } else if (!workbenchEdited) return "formula_reference_contract_missing";
  return undefined;
}

function durationDays(value: string): number | undefined {
  const normalized = normalizeChineseMethodNumbers(value)
    .replaceAll("一周", "7天")
    .replaceAll("两周", "14天")
    .replaceAll("二周", "14天");
  const values = Array.from(normalized.matchAll(/(\d+)\s*(天|日|周)/g), (match) => {
    const amount = Number(match[1]);
    return match[2] === "周" ? amount * 7 : amount;
  }).filter(Number.isFinite);
  return values.length ? Math.max(...values) : undefined;
}

function followUpConsistent(course: string, followUpNode: string): boolean {
  const courseDays = durationDays(course);
  const followUpDays = durationDays(followUpNode);
  return courseDays == null || followUpDays == null || followUpDays <= courseDays + 2;
}

/**
 * 已删除：随访监测（nonPharma.monitoring）的 metric/timing/trigger 语义合同。
 *
 * 原先这里有 MONITORING_ACTION_OR_CONDITION 词表、monitoringMetricGroundedInPrior 与
 * monitoringSemanticIssue，共产出 5 个 M04 驳回码：monitoring_N_incomplete /
 * _metric_semantics / _trigger_semantics / _duplicate / _metric_ungrounded。任一命中即整份
 * M04 被驳回（prescribe 路由抛 finalized_prescription_*），一张已通过剂量、十八反十九畏、
 * 特殊人群与审方的处方就此作废。
 *
 * 为什么删除是净安全收益：
 * 1) 它防的是「文案的字段语义分离与措辞归属」，不是临床安全。红旗/剂量放行的权威在
 *    withSafetyGate，处方后审方的权威在 rxaudit，两者都完全不读 nonPharma.monitoring。
 * 2) 这 5 个码在 structured-clinical-repair.ts 里本就没有任何修复引导语
 *    （buildM04ClinicalRepairHint 对 m04_monitoring_* 返回空串），命中后模型拿到的是裸码，
 *    只能盲目重采样直到 M04_ORCHESTRATION_DEADLINE_MS 把可用结果降级为签名受限输出。
 * 3) 替代字段 nonPharma.precautions 是零驳回码的自由文本：「必有内容」由
 *    m04-proposal-compiler 的 deterministicPrecautions 确定性兜底提供，而不是靠驳回；
 *    「不得混入剂量」由编译层的 PRECAUTION_DOSE_LIKE 逐条剥离承担（丢该行、不丢整份处方）。
 * 因此合同层对注意事项刻意**不做任何校验**，也不要重新加回来。
 */
/**
 * 治法覆盖类质量码：transparent_therapy_coverage / transparent_therapy_herb_support（带或不带
 * candidate_N_ 前缀）。它们是本系统治法词表上的覆盖率阈值，不是逐味安全事实——逐味的高影响
 * 方向门禁、剂量边界、配伍禁忌、特殊人群检查各自独立执行、不经此码。修复轮走完后，
 * 调用方可对这一族按「带批注受理」处理（m04TherapyIssueQualityAnnotation 出批注文案）；
 * transparent_therapy_contract_missing / unresolved 不在此列。
 */
/**
 * 修复耗尽后可带批注放行的**治法覆盖率**码。判据一律是「本系统词表能不能自动核验」，
 * 不是「这味药有没有害」——剂量、配伍、特殊人群、方向对立都是独立判定，任何时候不在此列。
 *
 * ⚠ 这个集合**刻意小于** m04-repair-policy 的 m04TherapyIssueQualityAnnotation，两者不是同集，
 * 也不该是。原因在两个调用点（下方 3505 / 3749）的写法里：它们都是
 * `waiveTherapyCoverageAnnotated && isWaivable(coverageIssue)`，而 coverageIssue 正是在
 * **同一个 waive 口径**下算出来的——waive=true 时 unsupportedHighImpactHerbIssue 会把
 * 「词表未成立」那一半清空（vocabUnsupported = []），只剩「方向对立」。
 * 实测（M03 锁定「清热泻火」）：
 *     附子 waive=true → transparent_therapy_herb_1_unsupported_high_impact_yang_warm（对立，仍报）
 *     丹参 waive=true → transparent_therapy_herb_support（非对立，塌回覆盖率码，在本集合内）
 * 也就是说：**能走到这里的 unsupported_high_impact 码，方向必然是对立的**。
 * 把它加进来等于让「附子进热证」这类方向相反的药进入已受理的剂量级处方。
 *
 * 我曾按「两处必须同集」把本函数改成直接问 policy 要批注——那是个 fail-open 回归，
 * 由对抗核验实测拦下。此处留痕：policy 的批注是**给医生写文案**用的（作用在 waive=false
 * 重算出来的码上），本函数是**复验时放不放行**，两者输入总体本就不同。
 * 「同集」在这一对上不是不变量，不要再往这个方向改。
 */
export function isWaivableM04TherapyCoverageCode(code: string | undefined): boolean {
  return typeof code === "string" &&
    /^(?:candidate_\d+_)?transparent_therapy_(?:coverage|herb_support|herb_knowledge_missing)$/.test(code);
}

export function m04SemanticIssue(
  reasoning: M04ReasoningLike | null | undefined,
  visibleContent = "",
  priorReasoning?: M03ReasoningLike | null,
  isKnownHerbName?: (name: string) => boolean,
  serverOwnsDecoctionMethod = false,
  serverOwnsFollowUpNode = false,
  trustedWorkbenchEdit = false,
  auditedClinicalRisksAreAdvisory = false,
  clinicalContext = "",
  waiveTherapyCoverageAnnotated = false,
): string | undefined {
  const candidates = reasoning?.formula?.candidates;
  if (reasoning?.stage !== "prescribe") return "stage";
  const pediatricDose = pediatricDoseRuleFromGroundingText(clinicalContext);
  const nonPharma = reasoning.nonPharma;
  // 语义收窄：只要求饮食/起居/情志三段调护非空。注意事项（precautions）刻意不在这里校验——
  // 它是零驳回码字段，专业度由提示词在生成侧要求，内容兜底由编译层确定性提供。
  if (
    !nonPharma ||
    typeof nonPharma.diet !== "string" || !nonPharma.diet.trim() ||
    typeof nonPharma.lifestyle !== "string" || !nonPharma.lifestyle.trim() ||
    typeof nonPharma.emotion !== "string" || !nonPharma.emotion.trim()
  ) return "non_pharma_incomplete";
  if (rewriteAllowed("mc.dietPlan") && !isConcreteClinicianDietPlan(nonPharma.diet)) return "non_pharma_diet_not_actionable";
  const treatmentProjects = Array.isArray(nonPharma.tcmTreatments) ? nonPharma.tcmTreatments : [];
  const treatmentNodeIds = new Set((priorReasoning?.pathogenesis?.chain || [])
    .map((node, index) => String(node.nodeId || `P${index + 1}`)));
  const knownTreatmentCodes = new Set<string>(TCM_TREATMENT_PROJECT_CODES);
  if (treatmentProjects.length > 3) return "non_pharma_treatment_count";
  for (const [index, project] of treatmentProjects.entries()) {
    if (!knownTreatmentCodes.has(String(project.projectCode || ""))) return `non_pharma_treatment_${index}_code`;
    if (![project.targetRef, project.targetPathogenesis, project.treatmentContent,
      project.techniqueBoundary, project.protocolSource, project.operatorRequirement]
      .every((value) => typeof value === "string" && value.trim())) return `non_pharma_treatment_${index}_incomplete`;
    if (project.assessmentPositioning != null &&
      (typeof project.assessmentPositioning !== "string" || !project.assessmentPositioning.trim())) {
      return `non_pharma_treatment_${index}_positioning`;
    }
    if (!treatmentNodeIds.has(String(project.targetRef))) return `non_pharma_treatment_${index}_target_ref`;
    if (!Array.isArray(project.requiredChecks) || project.requiredChecks.length === 0) return `non_pharma_treatment_${index}_checks`;
    if (!Array.isArray(project.suggestedSitesOrPoints) ||
      project.suggestedSitesOrPoints.some((value) => typeof value !== "string" || !value.trim())) {
      return `non_pharma_treatment_${index}_plan`;
    }
    const protocolStatus = String(project.protocolStatus || "");
    if (!["governed_patient_specific_plan", "governed_class_template_not_syndrome_tailored", "assessment_only_no_patient_specific_protocol"].includes(protocolStatus)) {
      return `non_pharma_treatment_${index}_protocol_status`;
    }
    // 「个体化」的全部门槛此前就是**穴位列表非空 + 频次串非空**——两条都与「是否按本例证型
    // 加减过」无关，于是病种级模板可以合法地自称个体化方案（甲方 2026-08-10 ⑪）。
    // 现在这两条完整性要求归两个治理态共同承担，而「是否按证型加减」由 protocolStatus
    // 本身如实区分，由服务端目录判定、不接受模型自报。
    if ((protocolStatus === "governed_patient_specific_plan" || protocolStatus === "governed_class_template_not_syndrome_tailored") &&
      ((project.suggestedSitesOrPoints.length === 0 && !tcmTreatmentProjectIsPointFree(String(project.projectCode || ""))) ||
        typeof project.scheduleSuggestion !== "string" || !project.scheduleSuggestion.trim())) {
      return `non_pharma_treatment_${index}_governed_plan_incomplete`;
    }
    // assessment_only 允许携带**服务端聚合的通用穴位参考**（甲方评测 9.1：评估卡也要给医生
    // 看得见的常用穴位；呈现层按状态标注「通用参考，未按本例适应证核定」）。仍然禁止患者级
    // 频次/疗程，且必须写明 protocolGap——这两条才是"评估态不得伪装成方案"的安全边界。
    if (protocolStatus === "assessment_only_no_patient_specific_protocol" &&
      ((typeof project.scheduleSuggestion === "string" && project.scheduleSuggestion.trim()) ||
        typeof project.protocolGap !== "string" || !project.protocolGap.trim())) {
      return `non_pharma_treatment_${index}_assessment_parameters`;
    }
    if (!["clinic_available", "referral_only"].includes(String(project.availability || ""))) return `non_pharma_treatment_${index}_availability`;
    if (!["low", "moderate", "specialist"].includes(String(project.riskLevel || ""))) return `non_pharma_treatment_${index}_risk`;
    if (!["clinician_assessment", "referral_assessment", "specialist_assessment_only"].includes(String(project.recommendationMode || ""))) return `non_pharma_treatment_${index}_mode`;
    if (project.executable !== false || project.clinicianReviewRequired !== true) return `non_pharma_treatment_${index}_execution_boundary`;
    if (project.riskLevel === "specialist" && project.recommendationMode !== "specialist_assessment_only") return `non_pharma_treatment_${index}_specialist_mode`;
  }
  const stageIssue = crossStageReasoningIssue(reasoning, priorReasoning, visibleContent, trustedWorkbenchEdit, waiveTherapyCoverageAnnotated, clinicalContext);
  if (stageIssue) return stageIssue;
  if (!Array.isArray(candidates) || candidates.length === 0) return "candidates_empty";
  if (candidates.length !== 1) return "candidate_count";
  const candidateNeedsKnowledgeCoverage =
    !trustedWorkbenchEdit &&
    (candidates[0].constructionType === "self_devised" ||
      !Array.isArray(candidates[0].formulaNames) ||
      candidates[0].formulaNames.length === 0);
  if (candidateNeedsKnowledgeCoverage && priorReasoning) {
    const coverageIssue = transparentFormulaTherapyIssue(reasoning, priorReasoning, waiveTherapyCoverageAnnotated);
    // 修复轮走完后的带批注受理：豁免的只是覆盖率阈值与词表未成立两族，跳过后其余检查照常
    // 执行，不存在「豁免一个码放过后面检查」的短路——这里本来就是顺序执行。
    if (coverageIssue && !(waiveTherapyCoverageAnnotated && isWaivableM04TherapyCoverageCode(coverageIssue))) {
      return `candidate_0_${coverageIssue}`;
    }
  }
  const availableRows = visibleContent ? visibleHerbRows(visibleContent) : [];
  const visibleMethod = visibleContent ? visibleLabeledValue(visibleContent, "煎服法") : "";
  if (!serverOwnsDecoctionMethod && visibleContent && (!visibleMethod || !hasCompleteDecoctionMethod(visibleMethod))) {
    return `visible_method_incomplete_${visibleMethod ? decoctionMethodMissing(visibleMethod).join("_") : "missing"}`;
  }
  for (const [candidateIndex, candidate] of candidates.entries()) {
    if (typeof candidate.name !== "string" || !candidate.name.trim()) return `candidate_${candidateIndex}_name`;
    if (typeof candidate.therapyMatch !== "string" || !candidate.therapyMatch.trim()) return `candidate_${candidateIndex}_therapy_match`;
    if (!Array.isArray(candidate.herbs) || candidate.herbs.length === 0) return `candidate_${candidateIndex}_herbs_empty`;
    // trustedWorkbenchEdit 只允许医生编辑版使用自拟方/结构归属口径，绝不代表临床安全
    // 规则可跳过。这个布尔值过去同时关闭经典方禁忌、特殊人群、配伍、方向和保守剂量，
    // 而调用方又能仅凭客户端 shape 构造它，形成一处跨规则的权限位。硬安全检查现对所有
    // 来源统一执行；工作台信任另由精确版本的服务端 HMAC 凭据证明。
    const classicContraindicationIssue = firstFormulaContraindicationIssue(
      [
        typeof candidate.name === "string" ? candidate.name : "",
        ...(Array.isArray(candidate.formulaNames)
          ? candidate.formulaNames.filter((name): name is string => typeof name === "string")
          : []),
      ],
      clinicalContext,
    );
    if (classicContraindicationIssue) {
      return `candidate_${candidateIndex}_classic_contraindication_${classicContraindicationIssue}`;
    }
    const normalizedHerbNames = candidate.herbs.map((herb) => canonicalTcmHerbIdentity(herb.name));
    if (new Set(normalizedHerbNames).size !== normalizedHerbNames.length) return `candidate_${candidateIndex}_duplicate_herb`;
    const specialPopulationIssue = m04GenerationSpecialPopulationIssue(candidate.herbs, clinicalContext);
    if (specialPopulationIssue) return `candidate_${candidateIndex}_${specialPopulationIssue}`;
    const pairConflict = !auditedClinicalRisksAreAdvisory
      ? findTcmHerbPairIncompatibilities(candidate.herbs.map((herb) => String(herb.name || "")))[0]
      : undefined;
    if (pairConflict) return `candidate_${candidateIndex}_high_risk_pair_incompatibility`;
    const highImpactIssue = priorReasoning && !auditedClinicalRisksAreAdvisory
      ? unsupportedHighImpactHerbIssue(
          candidate.herbs,
          priorReasoning,
          true,
          governedFormulaNames(candidate.formulaNames) || [],
          waiveTherapyCoverageAnnotated,
        )
      : undefined;
    if (highImpactIssue) return `candidate_${candidateIndex}_${highImpactIssue}`;
    const doseCount = candidate.decoction?.doseCount;
    const course = candidate.decoction?.course;
    const regimenIssue = prescriptionRegimenIssue(doseCount, course, candidate.decoction?.dosesPerDay);
    if (regimenIssue) return `candidate_${candidateIndex}_${regimenIssue}`;
    const administrationTimesPerDay = candidate.decoction?.administrationTimesPerDay;
    if (
      typeof administrationTimesPerDay !== "number" ||
      !Number.isInteger(administrationTimesPerDay) ||
      administrationTimesPerDay < 1 ||
      administrationTimesPerDay > 6 ||
      typeof candidate.decoction?.dosesPerDay !== "number" ||
      administrationTimesPerDay < candidate.decoction.dosesPerDay
    ) {
      return `candidate_${candidateIndex}_administration_times_per_day`;
    }
    const validateCompleteRegimen = trustedWorkbenchEdit || (!serverOwnsDecoctionMethod && !serverOwnsFollowUpNode);
    if (!serverOwnsDecoctionMethod) {
      if (typeof candidate.decoction?.method !== "string") return `candidate_${candidateIndex}_method_incomplete_missing`;
      const methodMissing = decoctionMethodMissing(candidate.decoction.method.trim());
      if (methodMissing.length > 0) return `candidate_${candidateIndex}_method_incomplete_${methodMissing.join("_")}`;
    }
    if (typeof course !== "string" || UNSTABLE_REASONING_MARKER.test(course)) return `candidate_${candidateIndex}_course`;
    if (!serverOwnsFollowUpNode) {
      if (typeof candidate.decoction?.followUpNode !== "string" || !candidate.decoction.followUpNode.trim() || UNSTABLE_REASONING_MARKER.test(candidate.decoction.followUpNode)) return `candidate_${candidateIndex}_follow_up`;
      if (!followUpConsistent(course, candidate.decoction.followUpNode)) return `candidate_${candidateIndex}_follow_up_inconsistent`;
    }
    for (const [herbIndex, herb] of candidate.herbs.entries()) {
      if (typeof herb.name !== "string" || !herb.name.trim()) return `candidate_${candidateIndex}_herb_${herbIndex}_name`;
      if (isKnownHerbName && !isKnownHerbName(herb.name.trim())) return `candidate_${candidateIndex}_herb_${herbIndex}_unknown`;
      if (typeof herb.dose !== "string" || !normalizeComparableDose(herb.dose)) return `candidate_${candidateIndex}_herb_${herbIndex}_dose`;
      const decoctionRule = decoctionRuleForHerb(herb.name);
      if (decoctionRule?.prohibited.includes("同煎")) return `candidate_${candidateIndex}_herb_${herbIndex}_route_not_decoction`;
      if (!dosePassesSafetySanityCeiling(herb.name.trim(), herb.dose)) return `candidate_${candidateIndex}_herb_${herbIndex}_dose_sanity_ceiling`;
      if (!trustedWorkbenchEdit && !doseWithinConservativeModelLimit(herb.name.trim(), herb.dose, String(candidate.decoction?.method || ""), pediatricDose)) {
        const deviation = ordinaryHistoricalDoseDeviation(herb, String(candidate.decoction?.method || ""), pediatricDose);
        return `candidate_${candidateIndex}_herb_${herbIndex}_${deviation ? "dose_reference_deviation" : "dose_outside_conservative_range"}`;
      }
      if (typeof herb.role !== "string" || !herb.role.trim()) return `candidate_${candidateIndex}_herb_${herbIndex}_role`;
      if (typeof herb.prescriptionRole !== "string" || !herb.prescriptionRole.trim() || GENERATED_PLACEHOLDER_MARKER.test(herb.prescriptionRole.trim())) return `candidate_${candidateIndex}_herb_${herbIndex}_prescription_role`;
      if (typeof herb.targetPathogenesis !== "string" || !herb.targetPathogenesis.trim() || GENERATED_PLACEHOLDER_MARKER.test(herb.targetPathogenesis.trim())) return `candidate_${candidateIndex}_herb_${herbIndex}_target`;
      if (typeof herb.function !== "string" || !herb.function.trim()) return `candidate_${candidateIndex}_herb_${herbIndex}_function`;
      // 生成侧（trustedWorkbenchEdit=false）用严格档，是为了让「方义对不上库」触发修复轮；修复用尽后 finalize 会用宽松档
      // 保留模型写的方义（herbFunctionMatchesKnowledge 的 lenient 说明）。HIS 写回校验走 trustedWorkbenchEdit=true 路径，
      // 必须与 finalize 同口径，否则 finalize 受理的方义会在 HIS 导出时被同一个谓词的严格档驳回。
      if (!herbFunctionMatchesKnowledge(herb.name.trim(), herb.function.trim(), String(herb.role || ""), String(herb.targetPathogenesis || ""), trustedWorkbenchEdit)) return `candidate_${candidateIndex}_herb_${herbIndex}_function_ungrounded`;
      const declaredMethod = String(herb.decoctionRequirement || "");
      if (!decoctionRuleSatisfied(herb.name, declaredMethod)) {
        return `candidate_${candidateIndex}_herb_${herbIndex}_decoction_missing_required`;
      }
      if (visibleContent) {
        const normalizedName = herb.name.replace(/\s/g, "");
        const normalizedDose = normalizeComparableDose(herb.dose);
        const rowIndex = availableRows.findIndex((row) => row.name === normalizedName && row.dose === normalizedDose);
        if (rowIndex < 0) return `candidate_${candidateIndex}_herb_${herbIndex}_visible_pair`;
        availableRows.splice(rowIndex, 1);
        // Processing/decoction display is rebuilt from the already validated structured herb row.
      }
    }
    // Keep herb-level and special-decoction errors first for stable, actionable UI messaging, then
    // apply the whole regimen contract before the candidate can leave M04, re-audit, or HIS.
    if (validateCompleteRegimen) {
      const completeRegimenIssue = prescriptionRegimenContractIssue(candidate.decoction);
      if (completeRegimenIssue) return `candidate_${candidateIndex}_${completeRegimenIssue}`;
    }
  }
  if (visibleContent && availableRows.length > 0) return "visible_extra_herb_rows";
  const prescribedHerbs = new Set(candidates.flatMap((candidate) => candidate.herbs || []).map((herb) => String(herb.name || "").replace(/\s/g, "")));
  for (const [modificationIndex, modification] of (reasoning.formula?.modifications || []).entries()) {
    if (![modification.trigger, modification.targetPathogenesis, modification.action, modification.reason]
      .every((value) => typeof value === "string" && value.trim())) {
      return `modification_${modificationIndex}_incomplete`;
    }
    const action = normalizeFormulaModificationAction(modification.action);
    if (!action) return `modification_${modificationIndex}_action`;
    const herbName = formulaModificationHerbName(modification);
    if (!herbName) return `modification_${modificationIndex}_herb`;
    if (rewriteAllowed("mc.modificationEligibility") && !finalModificationTriggerGrounded(String(modification.trigger), priorReasoning)) {
      return `modification_${modificationIndex}_trigger_ungrounded`;
    }
    if (!modificationDoseWithinPharmacopoeia(modification.doseOrHandling, herbName, action)) {
      return `modification_${modificationIndex}_unaudited_dose`;
    }
    const fields = [modification.trigger, modification.targetPathogenesis, action, herbName, modification.reason, modification.riskNote]
      .filter((value): value is string => typeof value === "string")
      .join("；")
      .replace(/\s/g, "");
    if (/(?:\d+(?:\.\d+)?|[零〇一二两三四五六七八九十百半]+)(?:mg|g|毫克|克)(?![\/／](?:L|升))/i.test(fields)) {
      return `modification_${modificationIndex}_unaudited_dose`;
    }
    if (((rewriteAllowed("mc.modificationEligibility") && action === "减") || action === "调整") && !prescribedHerbs.has(herbName)) {
      return `modification_${modificationIndex}_missing_herb`;
    }
    if (action === "加" && isKnownHerbName && !isKnownHerbName(herbName)) {
      return `modification_${modificationIndex}_unknown_herb`;
    }
    // 教材条件式加减（药味在该条教材加减里）不拿当前主证的方向去核——条件说的就是证候起了变化；与编译器同一口径。
    if (action === "加" && priorReasoning && !isTextbookConditionalModification(modification.trigger, herbName, priorReasoning)) {
      const highImpactIssue = unsupportedHighImpactHerbIssue([{
        name: herbName,
        function: [modification.reason, modification.targetPathogenesis]
          .filter((value): value is string => typeof value === "string")
          .join("；"),
      }], priorReasoning, false, [], waiveTherapyCoverageAnnotated);
      if (highImpactIssue) return `modification_${modificationIndex}_${highImpactIssue}`;
    }
  }
  // 覆盖不足放在最后：它是 T2，绝不能短路掉排在它前面的任何安全检查。
  // 修复耗尽后按带批注受理跳过（它自己的文档就写明了 T2 性质——缺口要让医生看见，
  // 批注正是让医生看见的方式，0 味反而是让医生什么都看不见）。
  if (priorReasoning && !waiveTherapyCoverageAnnotated) {
    const coverageIssue = m03NodeCoverageIssue(reasoning, priorReasoning);
    if (coverageIssue) return coverageIssue;
    // 逐方向覆盖排在节点覆盖之后：两者都是 T2，但节点覆盖是既有判据、先跑保持行为不变；
    // 本条补的是「节点都被引用了，可主治法方向仍无药承接」那一类（甲方寒凝血瘀痛经）。
    const [uncoveredDirection] = uncoveredPrimaryTherapyDirections(reasoning, priorReasoning);
    if (uncoveredDirection) return `therapy_direction_uncovered_${uncoveredDirection}`;
  }
  return undefined;
}

/**
 * 病机节点覆盖：M03 每个声明了治法方向的节点，都必须至少有一味药承接。
 *
 * 这是「处方不得超出诊断」的反方向，而它此前在全仓库不存在。超出的一侧被三重把守——
 * crossStageReasoningIssue 的 target_ref_invalid / _mismatch / _missing 要求每味药都指向真实节点，
 * unsupportedHighImpactHerbIssue 再禁止药味超出 M03 已签名方向；反方向（M03 的每个 Pn 是否
 * 真的被处方覆盖）没有任何检查。实测：M03 给出 P1 脾胃虚弱 与 P2 脾虚湿盛，一张把全部药味都绑在
 * P1、完全无视 P2 的处方，可以通过包括 T1 硬门在内的每一道检查。
 *
 * 唯一近似的覆盖检查 transparentFormulaTherapyIssue 被 candidateNeedsKnowledgeCoverage 门死：
 * 只在自拟方或未锁定方名时才跑，而 M03 成功锁定经典方恰恰是本产品主推路径。
 *
 * 分级为 T2（带批注受理）而非 T1：覆盖不足不影响这张方能不能安全服用，但医生必须被告知
 * 「M03 提出的某个病机方向本次没有对应药味」——静默不覆盖比明确降级更危险，因为医生看不到缺口
 * 就不会去补。只检查声明了 therapyDirection 的节点：没有治法方向的节点本就不要求药味承接。
 */
/**
 * 已签名主治法里，**没有任何药味承接**的高影响方向（甲方 2026-08-13 寒凝血瘀痛经）。
 *
 * 缺陷形态：M03 签名治法「温经散寒，活血化瘀，止痛」，主方只有当归/川芎/延胡索/白芍/甘草
 * ——全部落在活血一侧，承担寒凝主病机的温经散寒药一味没有（艾叶只出现在可选加减里）。
 * 而既有的 transparentFormulaTherapyIssue 用的是**覆盖比例阈值**（coveredRequired/coverageRequired
 * < 0.5 才驳回），本例 {yang_warm, blood_move} 覆盖 1 条恰好 0.50、不小于 0.5 ⇒ 放行。
 * 也就是说：**在治法里多写一条方中已经做到的「活血化瘀」，就把「温经散寒」缺药这件事稀释掉了**。
 * 中医治法几乎总是 2–4 条并列，所以这道门在真实分布上几乎恒不触发。
 *
 * 判据从「比例」改成「逐方向」，但刻意只报 HIGH_IMPACT_THERAPY_CONCEPTS 内的方向
 * （清热/温阳/活血/泻下/开窍/软坚）：这些方向的药侧词表命中率有 test:therapy-vocabulary
 * 的 95% 下限钉着，而长尾方向的词表缺口会把「能力边界」误报成「临床错误」——那正是本仓库
 * 反复付过代价的形态。非高影响方向继续走原比例阈值，一行未动。
 *
 * 承接判定与同文件既有口径**完全同源**，不新写一份：
 *  · 药味功用命中该方向（herbTherapyConcepts），或
 *  · 该药属 M03 锁定经典方的法定组成（基准方豁免；六味地黄丸「三补三泻」式结构不得误伤）。
 * 只看 targetKind ≠ formula_structure 的治疗药味，佐使调和药不计入。
 *
 * 分级为 T2 带批注受理（见 diagnosis-rejection-tiers 与 m04-repair-policy）：方向缺药不影响
 * 这张方能不能安全服用，但医生必须看得到缺口——静默不覆盖比明确标注更危险。
 */
export function uncoveredPrimaryTherapyDirections(
  reasoning: M04ReasoningLike | null | undefined,
  prior: M03ReasoningLike | null | undefined,
): string[] {
  const candidate = reasoning?.formula?.candidates?.[0];
  if (!candidate || !prior) return [];
  // 方向集只取**已签名总治法**（therapy.overallMethod），不取逐节点 therapyDirection。
  // 逐节点方向本就由 m03NodeCoverageIssue 逐一要求被引用，这里再判一次是重复；更重要的是
  // 节点治法常含更细的修饰语，实测「调畅头部气血，清利头目」里的「清利」被抽成 heat_clear，
  // 而该例（川芎君 + 酸枣仁臣的中性眩晕形态）临床上并不需要一味清热药——按节点取会误报整类。
  // 总治法是「这张方整体要交付什么」的签名结论，正是本判据该问的东西。
  const required = [...affirmedTcmTherapyConcepts(String(prior.therapy?.overallMethod || ""))]
    .filter((concept) => HIGH_IMPACT_THERAPY_CONCEPTS.has(concept));
  if (required.length === 0) return [];
  const therapeuticHerbs = (candidate.herbs || []).filter((herb) => herb.targetKind !== "formula_structure");
  if (therapeuticHerbs.length === 0) return [];
  const herbConcepts = therapeuticHerbs.map((herb) => herbTherapyConcepts(String(herb.name || "")));
  // 基准方豁免与 transparentFormulaTherapyIssue 同源：方剂与证候的对齐已由 M03 正向充分性
  // 核验完成，不重复要求其法定组成的功用词再命中治法词表。
  const baselineFormulaNames = [...new Set([
    ...(governedFormulaNames(candidate.formulaNames) || []),
    ...(governedFormulaNames(prior.overview?.recommendedFormulaNames) || []),
  ])];
  const baselineIdentities = new Set(
    executableFormulaCompilationReferences(baselineFormulaNames)
      .flatMap((reference) => reference.ingredients)
      .map((name) => canonicalTcmHerbIdentity(name)),
  );
  const baselineCovers = therapeuticHerbs.some((herb) =>
    baselineIdentities.has(canonicalTcmHerbIdentity(String(herb.name || ""))));
  return required.filter((concept) =>
    !herbConcepts.some((concepts) => concepts.has(concept)) && !baselineCovers);
}

export function m03NodeCoverageIssue(
  reasoning: M04ReasoningLike | null | undefined,
  priorReasoning: M03ReasoningLike | null | undefined,
): string | undefined {
  const chain = priorReasoning?.pathogenesis?.chain || [];
  if (chain.length === 0) return undefined;
  const referenced = new Set(
    (reasoning?.formula?.candidates || [])
      .flatMap((candidate) => candidate.herbs || [])
      .filter((herb) => herb.targetKind === "pathogenesis_node")
      .map((herb) => String(herb.targetRef || "").trim())
      .filter(Boolean),
  );
  for (const [index, node] of chain.entries()) {
    const nodeId = String(node.nodeId || `P${index + 1}`).trim();
    if (!nodeId) continue;
    // 没有治法方向的节点不要求药味承接（例如仅描述病程或限制条件的节点）。
    if (typeof node.therapyDirection !== "string" || !node.therapyDirection.trim()) continue;
    if (!referenced.has(nodeId)) return `pathogenesis_node_uncovered_${nodeId}`;
  }
  return undefined;
}

/**
 * m04SemanticIssue 的 T1 子集，为 M04「带批注受理」提供硬门禁。
 *
 * 为什么必须独立完整重跑（与 m03SafetyContractIssue 同理，但在 M04 上后果更重）：
 * m04SemanticIssue 命中第一个问题就短路返回，而它的检查顺序**不反映临床严重度**——
 * nonPharma.tcmTreatments 的 15 个字段完整性检查排在最前，早于跨阶段锁定字段、候选方、
 * 剂量、十八反十九畏与特殊人群。实测：一张含甘草+甘遂（十八反）的处方，只要同时带一条
 * 字段不全的中医治疗项目卡片，返回的就是 non_pharma_treatment_0_incomplete——配伍禁忌与
 * 全部剂量、特殊人群检查根本没有执行。今天这不构成放行（任何码都整份驳回），但一旦把建议性
 * 字段降级为可受理，只看拒绝码就等于放行了一张从未被安全检查过的剂量级处方。
 *
 * ★ 核心不变量（改动前必读）★
 * 1) 本函数只调用 m04SemanticIssue 已经在用的同一批谓词，不重写任何判定——安全规则在本仓库
 *    只存在一份。
 * 2) 多码辅助函数一律按「绝对否决」处理：只要返回非空就阻断受理，不看分级。理由与 M03 相同——
 *    它们内部同样短路，若按分级丢弃排在前面的码，排在后面的 T1 检查就永远执行不到。属此类的有：
 *    crossStageReasoningIssue（含君药绑定与 M03 锁定字段漂移）、transparentFormulaTherapyIssue、
 *    firstFormulaContraindicationIssue、m04GenerationSpecialPopulationIssue、
 *    unsupportedHighImpactHerbIssue、prescriptionRegimenIssue、prescriptionRegimenContractIssue。
 * 3) 展示层不参与安全判定：visibleContent 一律按空串处理。权威是结构化 JSON，可见正文由服务端
 *    同步生成；用渲染结果反向否决临床结论是本末倒置。
 *
 * 不属于 T1 的（因此可降级为带批注受理）：建议性字段（nonPharma 全部、随症加减的措辞与接地）、
 * 展示同步（visible_*）、药味行的叙述性字段（role/prescriptionRole/targetPathogenesis/function）、
 * 以及煎服法与复诊节点的文本完整性——它们要么由服务端确定性生成，要么不改变这张方能否安全服用。
 *
 * 维护要求：往 m04SemanticIssue 新增任何安全承重检查时必须同步加到这里；
 * scripts/test-m04-safety-contract.mjs 对遗漏做确定性断言。
 */
/**
 * m04SafetyContractIssue 的调用口径。四个开关全部**必填**（2026-09-25）：此前是 4 个位置参数且带
 * 缺省值，漏传第 7 个（waiveTherapyCoverageAnnotated）不报错、静默换成更严的口径——生产 68ea3f0
 * 里已删除的模型复核分支就是唯一一个漏传的调用点。写成具名必填后，漏传是编译错误。
 */
export type M04SafetyContractOptions = {
  isKnownHerbName: (name: string) => boolean;
  /** 候选来自医生工作台编辑。只证明来源，不授予任何临床豁免。 */
  trustedWorkbenchEdit: boolean;
  /** 十八反/高影响药味等已由审方类出口呈现的风险只作提示、不作驳回（归因/兜底口径）。 */
  auditedClinicalRisksAreAdvisory: boolean;
  /** 已脱敏的病历接地正文（特殊人群、方向判定读它）。 */
  clinicalContext: string;
  /** 词表覆盖类治法缺口可批注受理；真实方向对立仍阻断。 */
  waiveTherapyCoverageAnnotated: boolean;
};

export function m04SafetyContractIssue(
  reasoning: M04ReasoningLike | null | undefined,
  priorReasoning: M03ReasoningLike | null | undefined,
  options: M04SafetyContractOptions,
): string | undefined {
  const {
    isKnownHerbName,
    trustedWorkbenchEdit,
    auditedClinicalRisksAreAdvisory,
    clinicalContext,
    waiveTherapyCoverageAnnotated,
  } = options;
  if (reasoning?.stage !== "prescribe") return "stage";
  const pediatricDose = pediatricDoseRuleFromGroundingText(clinicalContext || "");
  // 锁定字段漂移与君药绑定：绝对否决。
  const stageIssue = crossStageReasoningIssue(reasoning, priorReasoning, "", trustedWorkbenchEdit, waiveTherapyCoverageAnnotated, clinicalContext);
  if (stageIssue) return stageIssue;
  const candidates = reasoning.formula?.candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) return "candidates_empty";
  if (candidates.length !== 1) return "candidate_count";

  const candidateNeedsKnowledgeCoverage =
    !trustedWorkbenchEdit &&
    (candidates[0].constructionType === "self_devised" ||
      !Array.isArray(candidates[0].formulaNames) ||
      candidates[0].formulaNames.length === 0);
  if (candidateNeedsKnowledgeCoverage && priorReasoning) {
    const coverageIssue = transparentFormulaTherapyIssue(reasoning, priorReasoning, waiveTherapyCoverageAnnotated);
    if (coverageIssue && !(waiveTherapyCoverageAnnotated && isWaivableM04TherapyCoverageCode(coverageIssue))) {
      return `candidate_0_${coverageIssue}`;
    }
  }

  for (const [candidateIndex, candidate] of candidates.entries()) {
    if (!Array.isArray(candidate.herbs) || candidate.herbs.length === 0) return `candidate_${candidateIndex}_herbs_empty`;
    // `trustedWorkbenchEdit` only proves where the edit came from; it never grants a clinical
    // exception. Contextual contraindications are therefore evaluated for generated and edited
    // candidates alike. Any future clinician override needs its own scoped, server-signed contract.
    const classicContraindicationIssue = firstFormulaContraindicationIssue(
      [
        typeof candidate.name === "string" ? candidate.name : "",
        ...(Array.isArray(candidate.formulaNames)
          ? candidate.formulaNames.filter((name): name is string => typeof name === "string")
          : []),
      ],
      clinicalContext,
    );
    if (classicContraindicationIssue) {
      return `candidate_${candidateIndex}_classic_contraindication_${classicContraindicationIssue}`;
    }
    const normalizedHerbNames = candidate.herbs.map((herb) => canonicalTcmHerbIdentity(herb.name));
    if (new Set(normalizedHerbNames).size !== normalizedHerbNames.length) return `candidate_${candidateIndex}_duplicate_herb`;
    const specialPopulationIssue = m04GenerationSpecialPopulationIssue(candidate.herbs, clinicalContext);
    if (specialPopulationIssue) return `candidate_${candidateIndex}_${specialPopulationIssue}`;
    const pairConflict = !auditedClinicalRisksAreAdvisory
      ? findTcmHerbPairIncompatibilities(candidate.herbs.map((herb) => String(herb.name || "")))[0]
      : undefined;
    if (pairConflict) return `candidate_${candidateIndex}_high_risk_pair_incompatibility`;
    const highImpactIssue = priorReasoning && !auditedClinicalRisksAreAdvisory
      ? unsupportedHighImpactHerbIssue(
          candidate.herbs,
          priorReasoning,
          true,
          governedFormulaNames(candidate.formulaNames) || [],
          waiveTherapyCoverageAnnotated,
        )
      : undefined;
    if (highImpactIssue) return `candidate_${candidateIndex}_${highImpactIssue}`;

    // 处方计划算术：剂数/每日剂数/分服次数不自洽会直接产生不可执行或超量的服法。
    const regimenIssue = prescriptionRegimenIssue(
      candidate.decoction?.doseCount,
      candidate.decoction?.course,
      candidate.decoction?.dosesPerDay,
    );
    if (regimenIssue) return `candidate_${candidateIndex}_${regimenIssue}`;
    const administrationTimesPerDay = candidate.decoction?.administrationTimesPerDay;
    if (
      typeof administrationTimesPerDay !== "number" ||
      !Number.isInteger(administrationTimesPerDay) ||
      administrationTimesPerDay < 1 ||
      administrationTimesPerDay > 6 ||
      typeof candidate.decoction?.dosesPerDay !== "number" ||
      administrationTimesPerDay < candidate.decoction.dosesPerDay
    ) {
      return `candidate_${candidateIndex}_administration_times_per_day`;
    }

    for (const [herbIndex, herb] of candidate.herbs.entries()) {
      // 药味身份与剂量：无法核验身份或超出安全边界的药味不能进入剂量级处方。
      if (typeof herb.name !== "string" || !herb.name.trim()) return `candidate_${candidateIndex}_herb_${herbIndex}_name`;
      if (isKnownHerbName && !isKnownHerbName(herb.name.trim())) return `candidate_${candidateIndex}_herb_${herbIndex}_unknown`;
      if (typeof herb.dose !== "string" || !normalizeComparableDose(herb.dose)) return `candidate_${candidateIndex}_herb_${herbIndex}_dose`;
      // Prefer the actionable administration-route error when an otherwise recognised medicine
      // is categorically forbidden from sharing a decoction. Regulatory dose locks still apply to
      // every other controlled/endangered medicine below.
      const decoctionRule = decoctionRuleForHerb(herb.name);
      if (decoctionRule?.prohibited.includes("同煎")) return `candidate_${candidateIndex}_herb_${herbIndex}_route_not_decoction`;
      if (!dosePassesSafetySanityCeiling(herb.name.trim(), herb.dose)) return `candidate_${candidateIndex}_herb_${herbIndex}_dose_sanity_ceiling`;
      if (!doseWithinConservativeModelLimit(herb.name.trim(), herb.dose, String(candidate.decoction?.method || ""), pediatricDose) &&
          !ordinaryHistoricalDoseDeviation(herb, String(candidate.decoction?.method || ""), pediatricDose)) {
        return `candidate_${candidateIndex}_herb_${herbIndex}_dose_outside_conservative_range`;
      }
      // 特殊煎法是毒性与刺激性药味安全控制的一部分，不是叙述性字段。
      if (!decoctionRuleSatisfied(herb.name, String(herb.decoctionRequirement || ""))) {
        return `candidate_${candidateIndex}_herb_${herbIndex}_decoction_missing_required`;
      }
    }
  }

  // 随症加减里只有三类属安全承重：夹带未经审方的剂量（自由文本变成绕过审方的剂量通道）、
  // 加入知识库未收载的药味、以及加入方向未成立的高影响药味。措辞与接地问题属建议层。
  for (const [modificationIndex, modification] of (reasoning.formula?.modifications || []).entries()) {
    const issue = m04ModificationSafetyIssue(modification, modificationIndex, priorReasoning, isKnownHerbName);
    if (issue) return issue;
  }
  return undefined;
}

/**
 * 一条随症加减在开方安全底线（m04SafetyContractIssue）里会被拒的原因（modification_N_incomplete / _unaudited_dose / _unknown_herb /
 * _herb_0_unsupported_high_impact_*，与此前底线逐条返回的码相同）；没有则 undefined。
 *
 * 底线与成品前删行（m04-modification-safety 的 dropUnsupportedM04ModificationDirections）读这一个判据（2026-10-29 第三十一轮）。
 * 此前删行只删「方向对立」的（m04HerbOpposingDirectionIssue，未成立但不对立的方向放行），底线却连「方向未成立」也拒：
 * 1 岁女童肺胃气逆证，模型写「若咽痛…加黄芩」，删行没删、修复两轮仍在，底线按 heat_clear 未成立拒掉，**整张处方退成不给剂量**。
 * 加减是可选的条件建议，一条不成立就去掉这一条，不让它连累整方。
 */
export type M04ModificationLike = { trigger?: unknown; targetPathogenesis?: unknown; action?: unknown; herbName?: unknown; doseOrHandling?: unknown; reason?: unknown; riskNote?: unknown };
export function m04ModificationSafetyIssue(
  modification: M04ModificationLike,
  modificationIndex: number,
  priorReasoning: M03ReasoningLike | null | undefined,
  isKnownHerbName?: (name: string) => boolean,
): string | undefined {
  const action = normalizeFormulaModificationAction(modification.action);
  const herbName = formulaModificationHerbName(modification);
  if (!action || !herbName) return `modification_${modificationIndex}_incomplete`;
  if (!modificationDoseWithinPharmacopoeia(modification.doseOrHandling, herbName, action)) return `modification_${modificationIndex}_unaudited_dose`;
  const fields = [modification.trigger, modification.targetPathogenesis, action, herbName,
    modification.reason, modification.riskNote]
    .filter((value): value is string => typeof value === "string")
    .join("；")
    .replace(/\s/g, "");
  if (/(?:\d+(?:\.\d+)?|[零〇一二两三四五六七八九十百半]+)(?:mg|g|毫克|克)(?![\/／](?:L|升))/i.test(fields)) return `modification_${modificationIndex}_unaudited_dose`;
  if (action === "加" && isKnownHerbName && !isKnownHerbName(herbName)) return `modification_${modificationIndex}_unknown_herb`;
  // 教材条件式加减（药味在该条教材加减里）不拿当前主证的方向去核——条件说的就是证候起了变化；与编译器同一口径。
  if (action === "加" && priorReasoning && !isTextbookConditionalModification(modification.trigger, herbName, priorReasoning)) {
    const highImpactIssue = modificationRowDirectionIssue(herbName, [modification.reason, modification.targetPathogenesis]
      .filter((value): value is string => typeof value === "string")
      .join("；"), String(modification.trigger || ""), priorReasoning);
    if (highImpactIssue && !conditionDeclaresHighImpactDirection(modification.trigger, highImpactIssue)) return `modification_${modificationIndex}_${highImpactIssue}`;
  }
  return undefined;
}

export function isCompleteM04Reasoning(
  reasoning: M04ReasoningLike | null | undefined,
  visibleContent = "",
  priorReasoning?: M03ReasoningLike | null,
  isKnownHerbName?: (name: string) => boolean,
): boolean {
  return m04SemanticIssue(reasoning, visibleContent, priorReasoning, isKnownHerbName) == null;
}
