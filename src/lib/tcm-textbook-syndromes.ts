import { boundedStringMemo } from "./pure-memo";
import { rewriteAllowed } from "./pipeline-policy";
import differentialSiteTerms from "../data/tcm-differential-site-terms.source.json";
import { evidenceDiseaseSubtype, evidenceSubtypeParent, evidenceSubtypeRowGroup, isEvidenceDiseaseSubtype } from "./m03-evidence-disease-subtypes";
import { diseaseEvidenceGroups, diseaseRecordChief, diseaseRefinementEnabled } from "./m03-disease-evidence";
import { diseaseNeutralCategoryName, diseaseNeutralPrompt, supportedDiseaseNeutralName } from "./m03-disease-neutral-policy";
import subtypeSource from "../data/tcm-textbook-disease-subtypes.source.json" with { type: "json" };
import compositeSyndromeSource from "../data/tcm-syndrome-composite-names.source.json" with { type: "json" };
import elementClosureSource from "../data/m03-element-closure-v2.source.json" with { type: "json" };
import elementPromotionSource from "../data/tcm-syndrome-element-promotion.source.json" with { type: "json" };
import textbookTableJson from "../data/tcm-textbook-syndrome-formula-table.json" with { type: "json" };
import supplementJson from "../data/tcm-textbook-syndrome-supplement.source.json" with { type: "json" };
import emergencyOverridesJson from "../data/tcm-textbook-emergency-overrides.source.json" with { type: "json" };
import emergencyMapJson from "../data/tcm-emergency-redflag-map.source.json" with { type: "json" };
import { affirmedTextbookTerm, evaluateTextbookFormulaUse, type TextbookFormulaStageRow, type TextbookRowPrecondition } from "./textbook-formula-stage";
import sectionNamesJson from "../data/tcm-textbook-section-names.source.json" with { type: "json" };
import modificationRelevanceSource from "../data/tcm-modification-relevance.source.json" with { type: "json" };
import chiefConceptSource from "../data/tcm-differential-chief-concepts.source.json" with { type: "json" };
import gapRetrievalSource from "../data/tcm-knowledge-gap-retrieval.source.json" with { type: "json" };
import categorySource from "../data/tcm-syndrome-disease-category.source.json" with { type: "json" };
import { chiefComplaintPhrase } from "./rationale-findings-checklist";
import { affirmedClinicalSourceClauses, clinicalClausePolarity, clinicalEventTemporalScopeAt } from "./clinical-polarity";
import { resolveTcmDiseaseName, textbookSectionDeliveryName } from "./clinical-terminology";
import textConsistency from "../data/diagnosis-text-consistency.source.json" with { type: "json" };
import { POSITIVE_FACT_EQUIVALENT_GROUPS, recordMentionPolarityAt, sourceDocumentsNegation } from "./diagnosis-safety";
import { textbookModificationIsIncidentalSleep } from "./incidental-sleep-modification";
import { governedSyndromeLabelAxes } from "./clinical-vocabulary";
import { herbThermalSide } from "./tcm-knowledge";
import { originalFormula, textbookRowFormulaBook } from "./formula-original-composition";
import { originalPreparedHerbName } from "./formula-baseline-display";

/**
 * 教材「病—证—治法—代表方—加减」对照表的运行时读取（2026-10-13，甲方 10.12 测评）。
 *
 * 为什么要它：甲方医生按教材对照结果。此前病名、证名、方名都由模型自由书写——同一病例重新生成 3 次，方名只有
 * 一半病例完全一致；甲方 10 例标准病历里证名与教材字面一致的 2 例、方是教材代表方的 2 例（「心胆气虚证」
 * 对「心虚胆怯证」，「酸枣仁汤」对「安神定志丸」）。数据：src/data/tcm-textbook-syndrome-formula-table.json，
 * 由 scripts/build-tcm-textbook-syndrome-table.py 从本地教材合集逐字切出（十本规划教材 2,495 行，每行带书名与行号），
 * 以及一份联网核对的补充表（教材合集里没有方药的常见病，如牙痛）。
 *
 * 做法：按主诉与现病史从表里**确定性**取出最相近的几个病、每个病的各证型一行，写进追问、辨证、开方三个提示词。
 * 同一份病历每次取到的候选相同；模型在候选里选，选不出再自行辨证。选定后服务端按行核对证名与方名。
 * 本模块只做检索与渲染，不产生任何诊断。
 */

export type { TextbookRowPrecondition, TextbookPreconditionFallback } from "./textbook-formula-stage";
export interface TextbookSyndromeRow extends TextbookFormulaStageRow {
  evidence?: unknown[];
  referenceOnly?: boolean;
  candidateChief?: string[];
  group?: string;
  id: string;
  book: string;
  bookKey: string;
  department: string;
  disease: string;
  syndrome: string;
  syndromeName: string;
  manifestations: string;
  tongue: string;
  pulse: string;
  therapy: string;
  formulas: string[];
  formulaJoin: string;
  composition: string[];
  /** 合方行里教材单列了组成的方。 */
  formulaCompositions?: Array<{ formula: string; herbs: string[] }>;
  modifications: Array<{ condition: string; herbs: string[]; raw: string }>;
}

// 保留教材条目的去药前提，作为内部元数据，不增加交付字段。
const TEXTBOOK_MODIFICATION_REMOVALS = new WeakMap<TextbookSyndromeRow["modifications"][number], readonly string[]>();
export function textbookModificationRemovals(entry: TextbookSyndromeRow["modifications"][number]): readonly string[] {
  return TEXTBOOK_MODIFICATION_REMOVALS.get(entry) || [];
}

interface TextbookDisease {
  bookKey: string;
  book: string;
  department: string;
  disease: string;
  aliases: string[];
  differentials: string[];
  /** 教材【鉴别诊断】各条的原文（病名 → 原文段落）。 */
  differentialTexts: Record<string, string>;
  /** 教材该病定义的首句（「X是以…为主症的病证」）；教材没有定义句时为空。 */
  definition: string;
  /** 教材【诊断依据】各条原文。 */
  diagnosisPoints: string[];
  /** 教材或补充表写明的西医对应病名（只供闭集选病对照，不当病名用）。 */
  westernEquivalents?: string[];
  rows: TextbookSyndromeRow[];
}

type RawRow = {
  referenceOnly?: boolean;
  elementAnalysis?: { line: number; text: string };
  formulaBooks?: Record<string, string>;
  candidateChief?: string[];
  precondition?: TextbookFormulaStageRow["precondition"]; preconditionNotice?: string; formulaStage?: string; formulaSequence?: TextbookFormulaStageRow["formulaSequence"]; runtimePolicy?: TextbookFormulaStageRow["runtimePolicy"]; evidence?: unknown[];
  compositionByFormula?: unknown;
  id?: unknown; book?: unknown; bookKey?: unknown; department?: unknown; disease?: unknown; diseaseAliases?: unknown;
  westernEquivalents?: unknown; tcmEquivalents?: unknown; group?: unknown; syndrome?: unknown; syndromeName?: unknown; syndromeKind?: unknown;
  manifestations?: unknown; tongue?: unknown; pulse?: unknown; therapy?: unknown; formulas?: unknown; formulaJoin?: unknown;
  composition?: unknown; modifications?: unknown;
};
type RawDisease = { bookKey?: unknown; disease?: unknown; diseaseAliases?: unknown; westernEquivalents?: unknown; tcmEquivalents?: unknown; differentials?: unknown; definition?: unknown; diagnosisPoints?: unknown };

const strings = (value: unknown): string[] => Array.isArray(value)
  ? value.filter((item): item is string => typeof item === "string" && Boolean(item.trim())).map((item) => item.trim())
  : [];
const text = (value: unknown): string => typeof value === "string" ? value.trim() : "";

/**
 * 候选只取以中医病名立节的教材。中西医结合三本以西医病名立节，证型与同名中医病证重复且写法不一，
 * 进候选会让同一个证出现两种叫法；温病学按卫气营血分期，不是门诊按主诉找病的入口。
 */
const CANDIDATE_BOOK_PRIORITY: Readonly<Record<string, number>> = { supplement: 0, neike: 1, fuke: 1, waike: 1, erke: 1, yanke: 2, gushang: 3 };

/** 主诉里的常见说法 → 教材病名（有限闭集；只用于把病例对到教材的节，不产生诊断）。 */
const COMPLAINT_DISEASE_BRIDGE: ReadonlyArray<[string, readonly string[]]> = [
  ["筋伤", ["肌肉拉伤", "肌肉损伤", "拉伤", "软组织损伤", "伤筋", "筋伤"]],
  ["感冒", ["恶寒发热", "发热恶寒", "鼻塞流涕", "鼻塞", "流涕", "打喷嚏", "伤风", "感冒", "受凉后发热"]],
  ["咳嗽", ["咳嗽", "咳痰", "干咳"]],
  ["喘证", ["气喘", "喘息", "喘促", "气促"]],
  ["哮病", ["哮喘", "喉中哮鸣", "喘鸣"]],
  ["心悸", ["心悸", "心慌", "心跳"]],
  ["胸痹", ["胸痛", "胸闷痛", "心前区疼痛", "胸闷憋气"]],
  ["不寐", ["失眠", "入睡困难", "睡不着", "早醒", "彻夜不眠", "不寐", "睡眠差"]],
  ["头痛", ["头痛", "头疼", "偏头痛"]],
  ["眩晕", ["头晕", "眩晕", "头昏", "天旋地转"]],
  ["胃痛", ["胃痛", "胃脘痛", "胃脘疼痛", "胃脘胀痛", "胃脘隐痛", "上腹痛", "上腹部疼痛", "胃疼", "胃胀痛"]],
  ["胃痞", ["胃胀", "胃脘胀满", "脘腹胀满", "上腹胀", "痞满", "胃脘痞闷"]],
  ["吐酸", ["反酸", "泛酸", "吐酸", "烧心"]],
  ["呕吐", ["呕吐", "恶心呕吐"]],
  ["呃逆", ["呃逆", "打嗝"]],
  ["腹痛", ["腹痛", "肚子痛", "脐周痛", "小腹痛", "少腹痛"]],
  ["泄泻", ["腹泻", "拉肚子", "大便稀", "便溏", "泄泻", "稀便"]],
  ["便秘", ["便秘", "大便干结", "排便困难", "大便秘结"]],
  ["胁痛", ["胁痛", "胁肋胀痛", "胁肋疼痛"]],
  ["水肿", ["水肿", "浮肿", "眼睑浮肿", "下肢肿"]],
  ["淋证", ["尿频", "尿急", "尿痛", "小便涩痛"]],
  ["郁证", ["情绪低落", "抑郁", "心情抑郁", "闷闷不乐"]],
  ["汗证", ["自汗", "盗汗", "多汗", "汗出过多"]],
  ["消渴", ["多饮", "多尿", "口渴多饮", "消渴"]],
  ["虚劳", ["乏力", "神疲乏力", "疲乏", "倦怠", "体虚", "易感冒", "反复感冒", "经常感冒", "容易感冒"]],
  ["痹证", ["关节疼痛", "关节痛", "关节肿痛", "肢体关节", "肩痛", "膝痛"]],
  ["腰痛", ["腰痛", "腰部疼痛", "腰酸痛", "腰部酸痛", "腰疼"]],
  ["内伤发热", ["低热", "午后发热", "长期发热"]],
  ["月经先期", ["月经提前", "经期提前", "月经先期", "月经周期缩短"]],
  ["月经后期", ["月经推迟", "月经延后", "月经后期", "经期延后"]],
  ["月经过多", ["月经量多", "经量增多", "月经过多"]],
  ["月经过少", ["月经量少", "经量减少", "月经过少"]],
  ["痛经", ["痛经", "经行腹痛", "经期腹痛"]],
  ["闭经", ["闭经", "月经停闭", "停经"]],
  ["崩漏", ["崩漏", "阴道不规则流血", "经血非时而下"]],
  ["带下过多", ["带下量多", "白带多", "带下过多"]],
  ["蛇串疮", ["带状疱疹", "蛇串疮", "簇集水疱", "簇集性水疱", "成簇水疱"]],
  ["瘾疹", ["风团", "荨麻疹", "瘾疹", "皮肤风团"]],
  ["湿疮", ["湿疹", "湿疮"]],
  ["粉刺", ["痤疮", "粉刺", "面部丘疹"]],
  ["牙痛", ["牙痛", "牙疼", "牙龈肿痛", "齿痛"]],
  // 2026-10-24 补充行（中医食疗学耳鸣、耳聋节；中西医结合外科学休克辨证论治）：甲方 100 例 C057 突发听力下降、C053 过敏性休克。
  ["耳鸣耳聋", ["耳鸣", "耳聋", "听力下降", "听力减退", "听力突降", "听力骤降", "暴聋"]],
  // 成人尿失禁（2026-10-24 第十八轮基层病例 A071「运动、咳嗽时漏尿」落成了阴挺）：补充行小便不禁（《针灸治疗学》尿失禁节 + T/CACM 1553—2023）。
  ["小便不禁", ["漏尿", "尿失禁", "小便失禁", "小便不禁", "小便自遗", "尿自遗"]],
  ["虚脱", ["休克"]],
  ["口疮", ["口腔溃疡", "口疮"]],
  ["乳癖", ["乳房肿块", "乳房胀痛", "乳腺增生"]],
];

const NEGATIVE_TERM = /^(?:无|不|未|否认)/;

function compact(value: string): string {
  // 占位结果里病名/证名可能缺失；这里按空串处理，调用方据此得到「对不上教材」。
  return (typeof value === "string" ? value : "").normalize("NFKC").replace(/[\s，,。；;：:、（）()【】\[\]"'“”‘’_\-—]+/g, "");
}

function terms(value: string): string[] {
  return value.normalize("NFKC").split(/[，,。；;：:、\s]+/)
    .map((item) => item.replace(/^(?:或|甚则|甚至|兼见|兼|伴有?|常伴|可伴|或见|并见|时有?|常|多)/, "").trim())
    .filter((item) => item.length >= 2 && item.length <= 10);
}

/**
 * 教材证型主症按标点切成的短语（去掉「或/兼见/伴」这类引导词，2–10 字）。m03-secondary-syndrome-consistency 用它算病历对证型的吻合度
 *（2026-10-19，第九轮 WP9-C）。
 */
export function textbookManifestationTerms(row: Pick<TextbookSyndromeRow, "manifestations">): string[] {
  return terms(String(row.manifestations || "").normalize("NFKC"));
}

function bigrams(value: string): string[] {
  const out: string[] = [];
  for (let index = 0; index + 1 < value.length; index += 1) out.push(value.slice(index, index + 2));
  return out;
}

/**
 * 节名订正（2026-11-15 第四十六轮，tcm-textbook-section-names.source.json sectionNameFixes，逐条带行号与原句）：扫描件把「天行赤眼」识成
 * 「大行赤眼」（交付的中医病名栏照写，逐字复核 new40 m38），把猩红热一节里断行的「巴细胞升高」当成了节名（三条证型挂错了节）。
 * 读入证型行与病名信息时按订正后的节名，病名清单（build-tcm-textbook-disease-names.mjs）同一张表。
 */
const SECTION_NAME_FIXES = new Map<string, string>(
  ((sectionNamesJson as { sectionNameFixes?: Array<{ bookKey: string; from: string; to: string }> }).sectionNameFixes || [])
    .map((fix) => [`${fix.bookKey}|${fix.from}`, fix.to] as [string, string]),
);
function withFixedSectionName<T extends { bookKey?: unknown; disease?: unknown }>(raw: T): T {
  const to = SECTION_NAME_FIXES.get(`${String(raw.bookKey ?? "")}|${String(raw.disease ?? "").trim()}`);
  return to ? { ...raw, disease: to } : raw;
}
const EMERGENCY_ROW_IDS = new Set(emergencyMapJson.flatMap((item) => item.candidateRows));
const EMERGENCY_OVERRIDES = new Map<string, Partial<RawRow>>(emergencyOverridesJson.rows.map((row) => [row.id, row as Partial<RawRow>]));
const RAW_ROWS = [
  ...((textbookTableJson as { rows?: RawRow[] }).rows || []),
  ...((supplementJson as { rows?: RawRow[] }).rows || []),
].map((row) => {
  const emergency = EMERGENCY_OVERRIDES.get(text(row.id));
  return withFixedSectionName({ ...row, ...emergency,
    // 同一行的结构化操作条件与 KD 原文并存；不能被字符串覆盖。
    ...(typeof row.precondition === "object" ? { precondition: row.precondition,
      preconditionNotice: typeof emergency?.precondition === "string" ? emergency.precondition : undefined } : {}),
  });
});
const RAW_DISEASES: RawDisease[] = [
  ...((textbookTableJson as { diseases?: RawDisease[] }).diseases || []),
  ...((supplementJson as { diseases?: RawDisease[] }).diseases || []),
  ...emergencyOverridesJson.diseases,
].map(withFixedSectionName);

/**
 * 教材合集是扫描件，生成器按「不改写任何临床文字」原样保留了 OCR 错字。方名、药名要拿去对目录、对处方、
 * 还会显示给医生，读入时把认得准的错字改回来（闭集，逐条都是字形相近的误识；2026-10-13 按「知识库不认得的
 * 药名/方名」清单逐个确认）。此前「龙胆泻肝汤合革薢渗湿汤加减」这样的方名直接出现在辨证结果里。
 */
const TEXTBOOK_OCR_FIXES: ReadonlyArray<[RegExp, string]> = [
  [/黄苓/g, "黄芩"], [/葛根苓连汤/g, "葛根芩连汤"], [/苓连二母丸/g, "芩连二母丸"],
  [/意苡仁/g, "薏苡仁"], [/螟蚣/g, "蜈蚣"], [/瓜萎/g, "瓜蒌"], [/萎贝/g, "蒌贝"],
  [/[草革]薢/g, "萆薢"], [/莞蔚子/g, "茺蔚子"], [/青箱子/g, "青葙子"],
  [/桑[蝶螺]蛸/g, "桑螵蛸"], [/海[蝶螺]蛸/g, "海螵蛸"], [/孚L香/g, "乳香"], [/金养麦/g, "金荞麦"],
  [/篇蓄/g, "萹蓄"], [/竹茄/g, "竹茹"], [/三菱/g, "三棱"], [/木爪/g, "木瓜"], [/黄氏/g, "黄芪"],
  // 治法里的拆字：「安神固月孚」= 安神固脬（2026-10-19 X 集 X-E-0512，治法栏与针刺卡都照抄了拆字）。全表只此一处。
  [/月孚/g, "脬"],
  // 「臖核」（淋巴结）在扫描本里一律误识作「詈核」（2026-11-29 第六十五轮：瘰疬的教材鉴别病名）。
  [/詈核/g, "臖核"],
];

function fixTextbookOcr(value: string): string {
  let out = value;
  for (const [pattern, replacement] of TEXTBOOK_OCR_FIXES) out = out.replace(pattern, replacement);
  return out;
}

let textbookFormulaNameSet: Set<string> | undefined;
/**
 * 教材证型行里写到的全部方名（候选教材，已做 OCR 订正）。识别方名时用：教材方名整体是一个方，
 * 不能在它里面再认出一个更短的别的方（「知柏地黄汤」里的「地黄汤」、「栝蒌薤白半夏汤」里的「半夏汤」）。
 */
export function textbookFormulaNames(): ReadonlySet<string> {
  if (textbookFormulaNameSet) return textbookFormulaNameSet;
  textbookFormulaNameSet = new Set();
  for (const raw of RAW_ROWS) {
    if (!(text(raw.bookKey) in CANDIDATE_BOOK_PRIORITY)) continue;
    for (const name of strings(raw.formulas).map(fixTextbookOcr)) if (name.length >= 3) textbookFormulaNameSet.add(name);
  }
  return textbookFormulaNameSet;
}

let textbookTherapyItemSet: Set<string> | undefined;
/**
 * 教材各证治法栏里逐字出现过的每一项（「益气止血固脱」「清暑祛湿解表」）。交付治法按四字项收口时，教材原文的长项照留
 *（第四十一轮 r1054 回顾：拼出来的六字项要改，教材本来就这么写的不改）。
 */
export function textbookTherapyItems(): ReadonlySet<string> {
  if (textbookTherapyItemSet) return textbookTherapyItemSet;
  textbookTherapyItemSet = new Set();
  for (const raw of RAW_ROWS) {
    for (const item of fixTextbookOcr(text(raw.therapy)).split(/[，,、；;。]/u)) {
      const trimmed = item.trim();
      if (/^[\u4e00-\u9fff]{4,8}$/u.test(trimmed)) textbookTherapyItemSet.add(trimmed);
    }
  }
  return textbookTherapyItemSet;
}

/** 教材加减条件里的泛称（不是哪一种变化）：「临床可加槟榔」「方中…」「症状较严重者」「病情…」。有限闭集；编译器的教材加减兜底也认同一组。 */
export const TEXTBOOK_GENERIC_CONDITION = /^(?:临床|方中|症状|病情|诸症|上述|上症)/u;
/**
 * 切出来不是一种症状变化的「条件」（第三十六轮甲方 11/2：加减写「若比类“风性善行而数变”」）：教材行文的引子（比类…、除辨证论治外…、本证与…的鉴别、
 * 在用某方治疗时、此外…），以及切剩的一个字（可、并、重、常）。病历对不上，医生也读不懂，不进候选。
 */
const TEXTBOOK_NON_SYMPTOM_CONDITION = /^(?:[，,、]|比类|除辨证论治外|本证|本病|此外|在用|由肺|[^，,。]{0,8}治疗(?:气|时|斑))/u;

function buildDiseases(): TextbookDisease[] {
  const byKey = new Map<string, TextbookDisease>();
  for (const raw of RAW_ROWS) {
    const bookKey = text(raw.bookKey);
    if (!(bookKey in CANDIDATE_BOOK_PRIORITY) && !EMERGENCY_ROW_IDS.has(text(raw.id))) continue;
    // 分期标题（初期/成痈期…）不是证名，不进候选。
    if (text(raw.syndromeKind) === "stage") continue;
    const disease = text(raw.disease);
    // 分组标题下只写「实证/虚证」的行，证名拼上分组（厥证：气厥实证、血厥虚证）。表里只有厥证这四行如此
    //（2026-10-19 X 集 X-C-0123/0173：主证只写「实证/虚证」，评审判证名过泛、未辨气厥血厥）。
    const bareSyndrome = /^(?:实|虚)证$/u.test(text(raw.syndrome)) && text(raw.group) ? `${text(raw.group)}${text(raw.syndrome)}` : "";
    const syndromeName = bareSyndrome || text(raw.syndromeName) || text(raw.syndrome);
    const formulas = strings(raw.formulas).map(fixTextbookOcr).filter((name) =>
      !raw.formulaBooks || Boolean(raw.formulaBooks[name] && originalFormula(name, raw.formulaBooks[name])));
    if (!disease || !syndromeName || !text(raw.therapy) || (formulas.length === 0 && !raw.referenceOnly)) continue;
    const key = `${bookKey}|${disease}`;
    const entry = byKey.get(key) || {
      bookKey, book: text(raw.book), department: text(raw.department), disease,
      aliases: [], differentials: [], differentialTexts: {}, definition: "", diagnosisPoints: [], rows: [],
    };
    entry.aliases = [...new Set([...entry.aliases, ...strings(raw.diseaseAliases), ...strings(raw.westernEquivalents), ...strings(raw.tcmEquivalents)])];
    entry.westernEquivalents = [...new Set([...(entry.westernEquivalents || []), ...strings(raw.westernEquivalents)])];
    entry.rows.push({
      id: text(raw.id), group: text(raw.group) || undefined, book: text(raw.book), bookKey, department: text(raw.department), disease,
      referenceOnly: raw.referenceOnly,
      candidateChief: raw.candidateChief,
      precondition: raw.precondition, preconditionNotice: raw.preconditionNotice, formulaStage: raw.formulaStage, formulaSequence: raw.formulaSequence, runtimePolicy: raw.runtimePolicy, evidence: raw.evidence,
      syndrome: bareSyndrome || text(raw.syndrome), syndromeName,
      manifestations: text(raw.manifestations), tongue: text(raw.tongue), pulse: text(raw.pulse),
      therapy: fixTextbookOcr(text(raw.therapy)), formulas, formulaJoin: text(raw.formulaJoin) || "single",
      composition: raw.formulaBooks ? [...new Set(formulas.flatMap((name) => {
        const entry = originalFormula(name, raw.formulaBooks![name]);
        return entry ? [...entry.herbs.map((herb) => herb.herb), ...entry.guides] : [];
      }))] : strings(raw.composition).map(fixTextbookOcr),
      formulaCompositions: Array.isArray(raw.compositionByFormula)
        ? (raw.compositionByFormula as Array<{ formula?: unknown; herbs?: unknown }>).map((item) => ({ formula: fixTextbookOcr(String(item.formula || "")), herbs: strings(item.herbs).map(fixTextbookOcr) })).filter((item) => item.formula && item.herbs.length > 0)
        : undefined,
      modifications: (Array.isArray(raw.modifications) ? raw.modifications : []).flatMap((item) => {
        const record = item && typeof item === "object" ? item as { condition?: unknown; herbs?: unknown; raw?: unknown; remove?: unknown } : {};
        const herbs = strings(record.herbs).map(fixTextbookOcr);
        // 「通血络非虫蚁所不能」「化络瘀非天麻三七所不能」是教材讲加药用意的话，不是临床指征：当成加减条件，处方里就出现
        //「若通血络非虫蚁所不能：加全蝎」（2026-10-19 M 集 TCM-SD-433619）。全表只有这两条是「非…不能」的说法（构词式守卫）。
        if (/非[^，,。；;]{1,8}不能/u.test(text(record.condition))) return [];
        // 「临床可加槟榔、木香、枳实以调气化滞」（痢疾·休息痢）被切成条件「临床」：它不是一种变化，是教材泛泛的用药提示。
        // 留着，提示词里就是「若临床，加槟榔、木香、枳实」，模型照抄成触发条件「若临床」（2026-10-20 第八轮 X-G-0020），
        // 又因教材「有加减」把模型自己的条件式加减挡住。全表 34 条（条件以临床/方中/症状/病情/诸症/上述/上症 开头）。
        const condition = text(record.condition).replace(/^(?:若|如果|如)/u, "").trim();
        if (TEXTBOOK_GENERIC_CONDITION.test(condition) || TEXTBOOK_NON_SYMPTOM_CONDITION.test(condition) || condition.length < 2) return [];
        if (!text(record.condition) || herbs.length === 0) return [];
        const modification = { condition: fixTextbookOcr(text(record.condition)), herbs, raw: fixTextbookOcr(text(record.raw)) };
        TEXTBOOK_MODIFICATION_REMOVALS.set(modification, strings(record.remove).map(fixTextbookOcr));
        return [modification];
      }),
    });
    byKey.set(key, entry);
  }
  for (const raw of RAW_DISEASES) {
    const entry = byKey.get(`${text(raw.bookKey)}|${text(raw.disease)}`);
    if (!entry) continue;
    entry.aliases = [...new Set([...entry.aliases, ...strings(raw.diseaseAliases), ...strings(raw.westernEquivalents), ...strings(raw.tcmEquivalents)])];
    entry.westernEquivalents = [...new Set([...(entry.westernEquivalents || []), ...strings(raw.westernEquivalents)])];
    const allDifferentialRows = (Array.isArray(raw.differentials) ? raw.differentials : [])
      .map((item) => ({ name: text((item as { name?: unknown })?.name), text: text((item as { text?: unknown })?.text) }));
    const differentialRows = allDifferentialRows.filter((item) => item.name.length >= 2 && item.name.length <= 8 && !/[与和及、]/.test(item.name));
    entry.definition = text(raw.definition);
    entry.diagnosisPoints = strings(raw.diagnosisPoints);
    entry.differentials = differentialRows.map((item) => item.name);
    // 原文按教材的段名都留（「吐血与鼻腔、口腔及咽喉出血」不是病名、不进鉴别病名单，但分型对照要取它的原文，第四十轮）。
    entry.differentialTexts = Object.fromEntries(allDifferentialRows.filter((item) => item.name && item.text).map((item) => [item.name, item.text]));
  }
  // 节名是西医病名、教材写明其属某个中医病的（血栓闭塞性脉管炎 → 脱疽）：交付用中医病名，按中医病名也要查得到这一节。
  // 那个中医病名本身另有教材节（营养性缺铁性贫血 → 虚劳、病毒性心肌炎 → 心悸、尿石症 → 石淋）时不登记成别名：按「虚劳」查的是内科虚劳一节，
  // 儿科贫血一节的证型不该混进来（第四十六轮，交付用中医病名的表扩到 16 节之后）。
  const sectionNames = new Set([...byKey.values()].map((entry) => entry.disease));
  // 那个中医病名是别的病一节里的一型（尿石症 → 石淋，而石淋是内科淋证的一型）也不登记：按「石淋」查要落到淋证·石淋那一行
  //（第十九轮留出例 S067 的既定口径，test:r1019-round4 16.30）。
  const rowTypeNames = new Set([...byKey.values()].flatMap((entry) => entry.rows.flatMap((row) => [row.syndromeName, row.syndrome].map((name) => String(name || "").replace(/证$/u, "")))));
  for (const entry of byKey.values()) {
    const delivered = textbookSectionDeliveryName(entry.disease);
    if (delivered !== entry.disease && !sectionNames.has(delivered) && !rowTypeNames.has(delivered) && !entry.aliases.includes(delivered)) entry.aliases = [...entry.aliases, delivered];
    // 明确部位的西医别名也须找回原节（膝骨关节炎→膝痹，仍读骨关节炎的同一批教材行）。
    for (const alias of sectionNamesJson.deliveryAliases) {
      if (alias.sourceSection === entry.disease && !sectionNames.has(alias.to) && !rowTypeNames.has(alias.to)) entry.aliases = [...new Set([...entry.aliases, alias.fromName, alias.to])];
    }
  }
  return [...byKey.values()];
}

const DISEASES = buildDiseases();
const DISEASE_SECTION_NAMES = new Set(DISEASES.map((item) => item.disease));

// 只索引教材常量，绝不缓存病历或来询文本。按原书顺序入桶，同一节的几个别名归一后只计一次。
// 按年龄选择书目、按患者筛除科别仍在查询时做。调用方排序前必须取副本。
function indexTextbookSections(sections: readonly TextbookDisease[]) {
  const names = new Map<string, TextbookDisease[]>();
  const aliases = new Map<string, TextbookDisease[]>();
  const delivered = new Map<string, TextbookDisease[]>();
  const labels = sections.map((section) => {
    const name = compact(section.disease);
    const add = (index: Map<string, TextbookDisease[]>, key: string) => {
      const bucket = index.get(key);
      if (bucket) bucket.push(section);
      else index.set(key, [section]);
    };
    add(names, name);
    for (const key of new Set([name, ...section.aliases.map(compact)])) add(aliases, key);
    const display = compact(textbookSectionDeliveryName(section.disease));
    if (display !== name) add(delivered, display);
    return { section, name };
  });
  return { names, aliases, delivered, labels };
}
const SECTION_INDEX = indexTextbookSections(DISEASES);
const ROW_BY_ID = new Map(DISEASES.flatMap((disease) => disease.rows.map((row) => [row.id, row] as const)));

const ROW_ELEMENT_ANALYSIS = new Map(RAW_ROWS.flatMap(row => row.elementAnalysis
  ? [[text(row.id), row.elementAnalysis] as const] : []));
export function textbookRowElementAnalysis(row: Pick<TextbookSyndromeRow, "id">) {
  return ROW_ELEMENT_ANALYSIS.get(row.id);
}
export function textbookRowById(id: string): TextbookSyndromeRow | undefined { return ROW_BY_ID.get(id); }

/** 主治覆盖核对用，包含教材正式病名、别名与明确的西医对应名。 */
export function textbookDiseaseIndicationTerms(name: string): string[] {
  return [...new Set([name, ...diseasesNamed(name).flatMap((disease) => [disease.disease, ...disease.aliases])])].filter((term) => term.length >= 2);
}

export function textbookFormulaRowsForDisease(name: string): TextbookSyndromeRow[] {
  const split = splitTextbookDiseaseSubtype(name);
  const subtype = split.subtype || (subtypeParentDisease(name) ? name : undefined);
  return diseasesNamed(name).flatMap((disease) => disease.rows).filter((row) =>
    !subtype || !SUBTYPE_ROW_NAMES[split.subtype ? split.disease : subtypeParentDisease(name)!]?.[subtype] ||
    SUBTYPE_ROW_NAMES[split.subtype ? split.disease : subtypeParentDisease(name)!][subtype].includes(row.syndromeName));
}

/** 有教材依据的目录缺口：主诉与本次特征同时成立才补入候选，不作诊断或安全决策。 */
export function knowledgeGapPreferredDiseases(input: TextbookCaseInput): string[] {
  const chief = chiefComplaintPhrase(input.chiefComplaint || "").split(/[（(]|伴|兼|合并/u)[0];
  const record = input.recordText || `${chief}。${input.presentHistory || ""}`;
  return gapRetrievalSource.rules.filter((rule) => {
    if (!affirmedTextbookTerm(chief, rule.chief)) return false;
    // 主诉仍为走窜腹痛时，病史的“数字月前…出现”是本病起点。仅在本目录检索里承接该句，
    // 不把历史/已愈症状升为安全事实，也不改变六淋的严格本次分型。
    const continuation = "onsetContinuation" in rule ? rule.onsetContinuation : undefined;
    const onset = continuation && affirmedTextbookTerm(chief, continuation.chiefFeatures)
      ? record.split(/[。；;\n]/u).find((sentence) => new RegExp(continuation.pattern, "u").test(sentence) &&
        !continuation.exclusions.some((term) => sentence.includes(term))) : undefined;
    return rule.allOf.every((group) => Boolean(affirmedTextbookTerm(record, group)) ||
      Boolean(onset && affirmedTextbookTerm(onset, group, true)));
  })
    .map((rule) => rule.disease).slice(0, 1);
}

export interface TextbookCaseInput {
  /** M04 已签名的配合方向，匹配同一前置条件下受治理且安全的替代方案。 */
  formulaNames?: readonly string[];
  /** 辨证阶段写定的推荐方向（recommendedFormulaDirection）。只在开方阶段找教材行时用，见 textbookRowForSyndrome 末段。 */
  formulaDirection?: string;
  /** 开方阶段的病历全文：教材加减里舌脉与本次记录相反的条目不给模型（编译时同一判据也会删，先给了模型就白占一行）。 */
  recordText?: string;
  chiefComplaint?: string;
  presentHistory?: string;
  pastHistory?: string;
  tongue?: string;
  pulse?: string;
  sex?: string;
  ageYears?: number;
  /** 已定的中医病名（开方阶段）：给了就只取这个病。 */
  diseaseName?: string;
  /**
   * 闭集选择得到的教材病名（textbook-disease-pick.server.ts，按相关程度排序）。给了就排在候选最前；
   * 名字必须逐字等于教材病名，其余忽略。没有时候选完全由主诉词表与症状重合度决定。
   */
  preferredDiseases?: readonly string[];
  /**
   * 既往确诊病对到的教材病名（history-stated-textbook-disease，第三十八轮）：排在 preferredDiseases 第一时，不被「另一个病的
   * 证型行与本例更贴合」顶下去——病历2 没写喉核查体，喉痹的「咽部红肿疼痛」比乳蛾的「喉核红肿」更贴字面，按行贴合会把乳蛾挤到第二。
   */
  pinnedDisease?: string;
  pinnedRowIds?: readonly string[];
}

export interface TextbookCandidateDisease {
  disease: string;
  book: string;
  differentials: string[];
  rows: Array<TextbookSyndromeRow & { score: number }>;
  score: number;
}

function rowScore(row: TextbookSyndromeRow, affirmed: string, raw: string, tonguePulse: string): number {
  let score = 0;
  for (const term of terms(row.manifestations)) {
    const haystack = NEGATIVE_TERM.test(term) ? raw : affirmed;
    const needle = compact(term);
    if (needle.length < 2) continue;
    if (haystack.includes(needle)) { score += needle.length >= 3 ? 2 : 1.4; continue; }
    const grams = bigrams(needle);
    const hit = grams.filter((gram) => haystack.includes(gram)).length;
    if (grams.length >= 2 && hit / grams.length >= 0.6) score += 0.7;
  }
  if (tonguePulse) {
    for (const term of terms(`${row.tongue}，${row.pulse}`)) {
      const needle = compact(term).replace(/^舌苔/, "苔");
      if (needle.length >= 2 && tonguePulse.includes(needle)) score += 1.5;
      else {
        const grams = bigrams(needle);
        if (grams.length >= 2 && grams.filter((gram) => tonguePulse.includes(gram)).length / grams.length >= 0.6) score += 0.6;
      }
    }
  }
  return score;
}

/** 「反复感冒」「易感冒」说的是体质，不是这一次得了感冒：按主诉对病名时把这类说法先拿掉。 */
const HABITUAL_COLD = /(?:反复|经常|容易|平素易|易)感冒/g;

function diseaseNameHit(disease: TextbookDisease, chiefRaw: string, narrativeRaw: string): number {
  const chief = disease.disease === "感冒" ? chiefRaw.replace(HABITUAL_COLD, "") : chiefRaw;
  const narrative = disease.disease === "感冒" ? narrativeRaw.replace(HABITUAL_COLD, "") : narrativeRaw;
  const names = [disease.disease, ...disease.aliases].map(compact).filter((name) => name.length >= 2);
  if (names.some((name) => chief.includes(name))) return 12;
  const bridged = COMPLAINT_DISEASE_BRIDGE.find(([name]) => name === disease.disease)?.[1] || [];
  if (bridged.some((phrase) => chief.includes(compact(phrase)))) return 10;
  if (names.some((name) => narrative.includes(name))) return 4;
  if (bridged.some((phrase) => narrative.includes(compact(phrase)))) return 3;
  return 0;
}

function departmentFits(disease: TextbookDisease, input: TextbookCaseInput): boolean {
  const age = input.ageYears;
  const child = typeof age === "number" && age < 14;
  if (disease.bookKey === "erke") return child;
  if (child && disease.bookKey !== "waike" && disease.bookKey !== "yanke" && disease.bookKey !== "supplement") return false;
  if (disease.bookKey === "fuke" || /妇|产科/u.test(disease.department)) return !/男/.test(input.sex || "");
  if (/儿科/u.test(disease.department)) return child;
  return true;
}

/**
 * 闭集选择点了几个病时，它给的先后是按主诉定的；辨证提示词（M02、M03）又默认第一个病是本例的病。主诉的一个症状常是几个病共有的主症
 * （头晕：眩晕，也是虚劳血虚证的一项），于是整组表现明明与另一个病的某一证型逐项对上，病名仍被主诉带走
 * （2026-10-19 留出集 S078：头晕、眼花、胁痛、肢麻、抽筋、筋惕、面色不华、月经量多后量少，教材虚劳·肝血虚证的主症几乎逐条对上，
 * 病名写成眩晕·气血亏虚证、归脾汤，双错）。
 * 做法：被点名的病里，若另一个病「与本例最贴合的一行」的相近分（rowScore）比排第一的病高出 PICKED_DISEASE_ROW_FIT_MARGIN 以上，
 * 把它提到第一位；其余先后不变。只改候选的先后，不增删候选，病名仍由辨证提示词在候选里定。
 * 数值阈值：一个整词命中记 2 分、两字词 1.4 分，4 分约为多对上两三项主症。
 * 回放（离线 107 例，闭集选择给出的前三个里含 gold 病名者）：甲方风格的留出 29 例 26 → 28、甲方 10 例 9 → 9，X 集 25 → 25；
 * 真实住院病历 M 集 44 例 36 → 35（1 例由眩晕改头痛）。整体用相近分排序则 M 集降到 29/44，所以只在差距大时才动。
 */
export const PICKED_DISEASE_ROW_FIT_MARGIN = 4;

function promoteBestFitPickedDisease(
  picked: Array<{ disease: string; score: number; rows: Array<{ score: number }> }>,
  preferred: readonly string[],
): void {
  if (picked.length < 2) return;
  const lead = picked.reduce((best, item) => preferred.indexOf(item.disease) < preferred.indexOf(best.disease) ? item : best);
  let challenger = lead;
  let bar = (lead.rows[0]?.score ?? 0) + PICKED_DISEASE_ROW_FIT_MARGIN;
  for (const item of picked) {
    if (item === lead) continue;
    const fit = item.rows[0]?.score ?? 0;
    if (fit > bar) { challenger = item; bar = fit; }
  }
  if (challenger !== lead) challenger.score = lead.score + 5;
}

/**
 * 按病例取教材候选：最多 maxDiseases 个病，每个病最多 maxRowsPerDisease 行（按与本例表现的相近程度排序）。
 * 纯函数、确定性：同一份病历每次返回相同的候选与顺序。
 */
export function textbookCandidatesForCase(
  input: TextbookCaseInput,
  options: { maxDiseases?: number; maxRowsPerDisease?: number } = {},
): TextbookCandidateDisease[] {
  const chief = compact(input.chiefComplaint || "");
  const rawNarrative = compact(`${input.chiefComplaint || ""}，${input.presentHistory || ""}`);
  if (!rawNarrative) return [];
  const affirmed = compact(affirmedClinicalSourceClauses(`${input.chiefComplaint || ""}。${input.presentHistory || ""}`).join("，")) || rawNarrative;
  const tonguePulse = compact(`${input.tongue || ""}，${input.pulse || ""}`).replace(/舌苔/g, "苔");
  const wanted = compact(input.diseaseName || "");
  let preferred = (input.preferredDiseases || []).filter((name) => typeof name === "string");
  const gapPicks = knowledgeGapPreferredDiseases(input);
  if (!input.pinnedDisease && gapPicks.length) preferred = [...gapPicks, ...preferred.filter((name) => !gapPicks.includes(name))];
  // 「反复感冒 / 容易感冒」说的是体质，不是这一次得了感冒（见 HABITUAL_COLD）：主诉只有这种说法、没有本次外感的说法时，
  // 闭集选择点的「感冒」不作数，改把「虚劳」排在最前。甲方标准病历 5（反复感冒1+年 → 虚劳·肺脾两虚）实测：
  // 闭集选择把感冒排第一，辨证随之落到「气虚感冒·参苏饮」，三次生成都如此。
  if (preferred.includes("感冒") && new RegExp(HABITUAL_COLD.source).test(input.chiefComplaint || "")) {
    const coldSection = DISEASES.find((disease) => disease.disease === "感冒");
    if (coldSection && diseaseNameHit(coldSection, chief, chief) === 0) {
      preferred = ["虚劳", ...preferred.filter((name) => name !== "感冒" && name !== "虚劳")];
    }
  }
  const scored = DISEASES.flatMap((disease) => {
    if (!departmentFits(disease, input)) return [];
    const names = [disease.disease, ...disease.aliases].map(compact);
    if (wanted) {
      if (!names.some((name) => name === wanted || (name.length >= 2 && (wanted.includes(name) || name.includes(wanted))))) return [];
    }
    const preferredIndex = wanted ? -1 : preferred.indexOf(disease.disease);
    const nameHit = wanted ? 12 : preferredIndex >= 0 ? 0 : diseaseNameHit(disease, chief, affirmed);
    const subtype = textbookDiseaseSubtype(disease.disease, input.chiefComplaint || "", input.recordText || input.presentHistory || "", input.ageYears);
    const rowNames = subtype ? SUBTYPE_ROW_NAMES[disease.disease]?.[subtype] : undefined;
    const group = evidenceSubtypeRowGroup(disease.disease, subtype);
    const restrictGroup = group && disease.rows.some((row) => row.group === group);
    const lead = chiefComplaintPhrase(input.chiefComplaint || "").split(/[（(]|伴|兼|合并/u)[0];
    const rows = disease.rows.filter((row) => (!rowNames || rowNames.includes(row.syndromeName)) &&
      (!restrictGroup || row.group === group) &&
      (!row.candidateChief || Boolean(affirmedTextbookTerm(lead, row.candidateChief))))
      .map((row) => ({ ...row, score: rowScore(row, affirmed, rawNarrative, tonguePulse) }))
      .sort((left, right) => right.score - left.score || left.id.localeCompare(right.id));
    if (!rows.length) return [];
    const best = rows[0]?.score || 0;
    // 病名没对上时，至少要有一个证型与本例表现明显相近才进候选。
    if (preferredIndex < 0 && nameHit === 0 && best < 6) return [];
    // 闭集选择点名的病排在最前（按它给出的先后），其余按主诉与症状的相近程度。
    const score = preferredIndex >= 0
      ? 1000 - preferredIndex * 10
      : nameHit * 2 + best + (rows[1]?.score || 0) * 0.3 - (CANDIDATE_BOOK_PRIORITY[disease.bookKey] || 0);
    return [{ disease: disease.disease, book: disease.book, bookKey: disease.bookKey, differentials: disease.differentials, rows, score }];
  });
  // 同名病在几本教材里各有一节（便秘：内科「气秘」、外科「气机阻滞证」；阳痿：内科、外科）：按书的先后取一节，
  // 与按病名取节（diseasesNamed）同一个顺序——此前取分高的那一节，候选给的是外科的证名，核对时找的却是内科。
  const bookOrder = bookOrderFor(input.ageYears);
  const bookRank = (key: string) => { const index = bookOrder.indexOf(key); return index < 0 ? bookOrder.length : index; };
  const byDisease = new Map<string, TextbookCandidateDisease & { bookKey: string }>();
  for (const item of scored) {
    const existing = byDisease.get(item.disease);
    if (!existing || bookRank(item.bookKey) < bookRank(existing.bookKey)) {
      byDisease.set(item.disease, existing ? { ...item, score: Math.max(item.score, existing.score) } : item);
    } else if (item.score > existing.score) {
      existing.score = item.score;
    }
  }
  // 闭集选择点了名、且点到的病在本科别的教材里时，候选只给这几个病（2026-10-14）。此前其后还跟着按字面重合取来的病：
  // 右膝右踝红肿热痛的病例，选择给的是痹证、痛风，候选里还有因「红肿、灼热」对上的热疮、接触性皮炎——模型把它们当成了
  // 鉴别对象，中医鉴别诊断写的是两种皮肤病（独立评审）。选择落空（超时、未配置、点到的病不在本科别）时仍用字面候选。
  const all = [...byDisease.values()];
  const picked = all.filter((item) => preferred.includes(item.disease));
  if (!wanted && !gapPicks.length && !(input.pinnedDisease && preferred[0] === input.pinnedDisease)) promoteBestFitPickedDisease(picked, preferred);
  const ordinary = (picked.length > 0 ? picked : all)
    .sort((left, right) => right.score - left.score || left.disease.localeCompare(right.disease))
    .map(({ bookKey, ...item }) => { void bookKey; return item; })
    .slice(0, options.maxDiseases ?? 3)
    .map((item) => ({ ...item, rows: item.rows.slice(0, options.maxRowsPerDisease ?? 8) }));
  const pinned = (input.pinnedRowIds || []).flatMap((id) => {
    const row = ROW_BY_ID.get(id);
    const section = row && DISEASES.find((disease) => disease.rows.includes(row));
    return row && section && departmentFits(section, input) ? [{ row, section }] : [];
  });
  if (!pinned.length) return ordinary;
  const promoted = new Map<string, TextbookCandidateDisease>();
  for (const { row, section } of pinned) {
    const item = promoted.get(row.disease) || { disease: row.disease, book: section.book, differentials: section.differentials, rows: [], score: 2000 };
    item.rows.push({ ...row, score: 2000 });
    promoted.set(row.disease, item);
  }
  return [...promoted.values(), ...ordinary.filter((item) => !promoted.has(item.disease))].slice(0, options.maxDiseases ?? 4);
}

function cut(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function formulaLabel(row: TextbookSyndromeRow): string {
  if (row.formulaJoin === "sequential") return row.formulaSequence?.map((step) => `${step.stage}${step.formulas.join("、")}`).join("，") || row.formulas.join("，继用");
  if (row.formulaJoin === "conditional") return `${row.formulas.join("、")}（须按分支择用，不合用）`;
  if (row.formulas.length <= 1) return row.formulas[0] || "";
  return row.formulaJoin === "combined" ? row.formulas.join("合") : row.formulas.join("或");
}

/** 候选病的教材鉴别要点（原文去重后截到 140 字）；没有原文时为空。 */
function textbookDifferentialGist(disease: string, book: string, names: readonly string[]): string[] {
  const entry = DISEASES.find((item) => item.disease === disease && item.book === book);
  const texts = [...new Set(names.map((name) => entry?.differentialTexts?.[name] || "").filter(Boolean))];
  return texts.length > 0 ? [`  教材鉴别要点：${cut(texts.join("；"), 140)}`] : [];
}

/**
 * 候选病的教材定义与【诊断依据】（原文去掉序号后截短）。选病名要对照它：只靠闭集选择的先后，模型会按「像不像」定病
 * （儿童发热咳嗽痰黄 → 肺炎喘嗽，而病历已写明无气促、无鼻翼扇动，教材该病的诊断依据正是气急鼻扇；
 * 多系统血虚表现 → 眩晕，教材虚劳的诊断依据是「一组或多组有内在联系的证候群、慢性演变」）。没有原文时为空。
 */
function textbookDiagnosisGist(disease: string, book: string): string[] {
  const entry = DISEASES.find((item) => item.disease === disease && item.book === book);
  if (!entry) return [];
  // 一节合写两个病名（胎漏、胎动不安）时定义是两句、各定一个病名，两句都给，病名按它分（2026-10-22）。
  const combinedSection = disease.includes("、");
  const definition = (combinedSection ? entry.definition : entry.definition.split(/(?<=。)/u)[0])?.trim() || "";
  const points = entry.diagnosisPoints
    .map((point) => point.replace(/^\s*(?:[（(][一二三四五六七八九十\d]+[）)]|\d+\s*[.、．])\s*/u, "").trim())
    .map((point) => point.replace(/[。；;]+$/u, ""))
    .filter((point) => point.length >= 6);
  const joined = points.join("；");
  const gist = joined.length > 260 ? `${joined.slice(0, 259)}…` : joined;
  return [
    ...(definition ? [`  教材定义：${cut(definition, combinedSection ? 240 : 110)}`] : []),
    ...(gist ? [`  教材诊断依据：${gist}`] : []),
  ];
}

/** 仅用于追问与辨证提示词。单独选病和方证核对仍用各自的条数限制。 */
export function textbookPromptCandidates(input: TextbookCaseInput): readonly TextbookCandidateDisease[] {
  // 闭集选择点了名时多给一个病、每个病的证型给全（教材一个病至多十来个证）：模型比字面重合度更会对口语化的症状。
  return textbookCandidatesForCase(input, input.preferredDiseases?.length
    ? { maxDiseases: 4, maxRowsPerDisease: 12 }
    : {});
}

/** 追问、辨证提示词里的候选段。没有候选时返回空串（提示词里的规则会退回自行辨证）。 */
export function buildTextbookCandidateContext(
  input: TextbookCaseInput,
  includeDiseaseNeutralPolicy = false,
  format: "full" | "question-table" | "diagnosis-table" = "full",
  candidates = textbookPromptCandidates(input),
): string {
  if (candidates.length === 0) return "";
  // 鉴别病名与鉴别要点也按本例性别取（与补写鉴别、交付兜底同一判据 tcmDifferentialDiseaseFitsPatient）：男性肠痈的辨病依据曾写
  //「与异位妊娠的停经出血相区分」（第二十八轮页面形状 C015）。
  // 按部位分节的病（血证）只列讲到本例那一型的鉴别病（鼻衄不列血淋，第三十七轮甲方 11.05 病历8）。
  const recordText = [input.recordText || input.presentHistory, input.pastHistory ? `既往史：${input.pastHistory}` : ""].filter(Boolean).join("\n");
  const lines = candidates.flatMap((item) => {
    const subtype = textbookDiseaseSubtype(item.disease, input.chiefComplaint || "", recordText, input.ageYears);
    const subtypeNote = subtype && isEvidenceDiseaseSubtype(item.disease, subtype) ? `｜本例表现支持的分型：${subtype}` : "";
    const differentials = item.differentials.filter((name) => tcmDifferentialDiseaseFitsPatient(name, { sex: input.sex }) &&
      textbookDifferentialSharesChiefComplaint(name, `主诉：${input.chiefComplaint || ""}`) &&
      textbookDifferentialFitsSubtype(item.disease, subtype, name)).slice(0, 4);
    return [
      `◆ ${item.disease}（《${item.book}》）${subtypeNote}${differentials.length ? `｜教材鉴别病名：${differentials.join("、")}` : ""}`,
      // 教材给的鉴别要点原文（去重、截短）：辨病依据与中医鉴别里的区分点照它写（2026-10-19 甲方标准病历 6：腰痛与背痛、尻痛教材按部位区分，
      // 模型两次写成「未诉放射痛」）。
      ...textbookDifferentialGist(item.disease, item.book, differentials),
      ...textbookDiagnosisGist(item.disease, item.book),
      ...item.rows.map((row) => {
        const decision = evaluateTextbookFormulaUse(row, input.recordText || input.presentHistory)!;
        const display = textbookSubtypeRowDisplayName(row, recordText);
        const typeNote = subtypeSyndromeNamesEnabled() && SUBTYPE_SYNDROME_DISPLAYS[row.id]
          ? display ? `｜本例可用证名：${display}（${row.syndromeName}为病名分型，选这一型时病名写「${item.disease}（${row.syndromeName}）」）` : `｜此为病名分型，证名须按本例另辨；选这一型时病名写「${item.disease}（${row.syndromeName}）」`
          : "";
        const symptoms = cut(row.manifestations, 90);
        const therapy = decision.row.therapy || "按当前病情重新辨证";
        const formula = decision.formulas.length ? formulaLabel(decision.row) : row.referenceOnly ? "暂无可核验原方，结合本例另行辨证" : "先完成前置处置并重新辨证";
        const cells = [row.syndromeName, symptoms, therapy, formula];
        if (decision.notice) cells.push(decision.notice);
        // 分型附注与正文自带分隔符的行保留列名，避免把有条件的参考方读到错误的列下。
        if (format !== "full" && !typeNote && !cells.some(value => /[｜\r\n]/u.test(value))) {
          return "  · " + cells.join("｜");
        }
        return `  - ${row.syndromeName}${typeNote}｜主症：${symptoms}｜治法：${therapy}｜当前参考方：${formula}${decision.notice ? `｜${decision.notice}` : ""}`;
      }),
    ];
  });
  const neutralContext = includeDiseaseNeutralPolicy ? diseaseNeutralPrompt(candidates.map((item) => item.disease), recordText) : "";
  return [
    format === "diagnosis-table" ? "【教材病证候选】规划教材原文。先后不表示可能性，鉴别要点以各病下「教材鉴别要点」为准。· 行依次为证型｜主症｜治法｜当前参考方｜提示（如有）。" :
    format === "question-table" ? "【教材病证候选】按主诉找能解释本次就诊原因的病，排除只对应伴随表现、宿疾或偶然发现者。结合教材定义、诊断依据和鉴别要点，比较各病最贴合的证型。共有主症或西医检查不能单独定病，已明确否认的表现不算符合。排列不表示可能性。· 行依次为证型｜主症｜治法｜当前参考方｜提示（如有）。候选只用于追问，不能当作患者事实。只问能区分方向且尚未记录的一项。" :
    "【教材病证候选】（按与本例主诉、症状的相近程度从规划教材中取出；病名、证名、治法、代表方均为教材原文。候选里有两个以上的病时先定病名：病名必须能解释本次就诊原因——主诉写在最前面的主要不适，或主诉点名要处理的病；只对应伴随症状（「伴」之后、括号里补充的）、自幼或多年的宿疾、已基本痊愈或偶然发现的问题的病，不作本次病名，它的表现可在辨证依据里兼顾。几个候选病都能解释就诊原因时，再对照各病下的「教材定义」「教材诊断依据」，逐病找出其下与本例最贴合的一行证型，比较各病的最贴合行——主症逐项对得上的越多（特别是能把证型分开的表现）、该病的诊断依据越符合，越应归入该病；主诉的主症（头晕、咳嗽、头痛这类）常是几个病共有的，这时不能单凭它在这几个病之间选；教材写明的必备表现而病历已明确否认的，不算符合；西医诊断与检查结果只作旁证，不直接决定中医病名；各病的先后只是检索时的初排，不表示哪个更可能。节名合写两个病名的（如“胎漏、胎动不安”“堕胎、小产”），病名按该节「教材定义」只写与本例相符的那一个。其中有贴合本例的一行时，病名与证名逐字采用、治法以该行为准、推荐方用该行代表方；都不贴合时再自行辨证。同一病下各证型按教材顺序排列，先后不表示可能性大小。「贴合」指该行主症里能把它与同病其他证型分开的表现——寒热、虚实、诱因、伴随症状或舌脉——至少有一项已见于本例记录；本例只记录了本病主症本身时，没有哪一行贴合。同一病性涉及两脏、两脏各有自身成组的表现（每脏至少两条相互印证）而候选只有单脏证型时，证名写两脏合称（如“肺脾两虚证”），治法兼顾两脏，方用两行代表方合用或加减。辨病依据与中医鉴别写本病与相近病的区分点时，以各病下「教材鉴别要点」写的区分依据为准（部位、病程、主症、病势等），不另立教材没有的区分点）",
    ...lines,
    ...(neutralContext ? [neutralContext] : []),
  ].join("\n");
}

/**
 * 按病名取教材的节（不看主诉）。同一个病在几本教材里各有一节时（阳痿：内科「命门火衰」、外科「肾阳不足」；
 * 感冒：内科、儿科），按书的先后排：未成年先儿科，其余先内科，再妇科、外科、补充表、眼科、骨伤。
 */
const BOOK_ORDER = ["neike", "fuke", "waike", "erke", "supplement", "yanke", "gushang"];

function bookOrderFor(ageYears?: number): string[] {
  const child = typeof ageYears === "number" && ageYears < 14;
  return child ? ["erke", ...BOOK_ORDER.filter((key) => key !== "erke")] : BOOK_ORDER;
}

/**
 * 本例可选的教材病名闭集（按科别过滤：未成年取儿科与外科等，男性不取妇科）。
 * 供闭集选择使用；只是名字清单，不含任何病例信息。
 */
export function textbookDiseaseNamesForCase(input: Pick<TextbookCaseInput, "sex" | "ageYears">): string[] {
  return [...new Set(DISEASES.filter((disease) => departmentFits(disease, input)).map((disease) => disease.disease))]
    .sort((left, right) => left.localeCompare(right, "zh-Hans-CN"));
}

/** 本病、正式分型、交付别名和节名共用的身份键；不按包含关系猜病名。 */
export function textbookDiseaseIdentity(name: string, ageYears?: number): string {
  const split = splitTextbookDiseaseSubtype(name);
  const parent = split.subtype ? split.disease : subtypeParentDisease(name);
  const key = compact(parent || name).replace(/类病$/u, "");
  if (DISEASE_SECTION_NAMES.has(key)) return key;
  const exact = diseasesNamed(parent || name, ageYears).find((item) => [item.disease, ...item.aliases].some((alias) => compact(alias) === key));
  return exact?.disease || (resolveTcmDiseaseName(key)?.canonical || key);
}

function diseasesNamed(diseaseName: string, ageYears?: number): TextbookDisease[] {
  // 「血证（鼻衄）」与单写的分型名「鼻衄」都按血证这一节找（分型表 tcm-textbook-disease-subtypes，第三十七轮）。
  const split = splitTextbookDiseaseSubtype(diseaseName);
  const parent = split.subtype ? split.disease : subtypeParentDisease(diseaseName);
  const wanted = compact(parent || diseaseName).replace(/类病$/u, "");
  if (!wanted) return [];
  const order = bookOrderFor(ageYears);
  const exact = SECTION_INDEX.aliases.get(wanted) ?? [];
  // 单字病名（疖、痈、疣、癣，中医外科学的节名）只认精确同名，不做包含匹配。此前单字一律返回空，这几节的教材行一个都查不到：
  // 疖·热毒蕴结证锁不上五味消毒饮、没有教材治法与加减（2026-11-21 第五十四轮，留出例 h22 每次重抽都是自拟方）。
  if (wanted.length < 2 && exact.length === 0) return [];
  const loose = exact.length > 0 ? exact.slice() : SECTION_INDEX.labels
    .filter(({ name }) => name.length >= 2 && (wanted.includes(name) || name.includes(wanted)))
    .map(({ section }) => section);
  const rank = (key: string) => order.includes(key) ? order.indexOf(key) : order.length;
  return loose.sort((left, right) => rank(left.bookKey) - rank(right.bookKey) || left.disease.localeCompare(right.disease));
}

/**
 * 闭集选病对照用：清单里各中医病名在教材或补充表里写明的西医对应病名（乳蛾 → 急性扁桃体炎、慢性扁桃体炎）。
 * 选病请求原本只有病名，病历写「扁桃体肿大」「慢性扁桃体炎史」时选不到乳蛾（第三十七轮甲方 11.05 病历2）。没有对应的不列。
 */
export function textbookDiseaseWesternEquivalents(names: readonly string[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const name of names) {
    const equivalents = [...new Set(DISEASES.filter((disease) => disease.disease === name).flatMap((disease) => disease.westernEquivalents || []))].slice(0, 4);
    if (equivalents.length > 0) out[name] = equivalents;
  }
  return out;
}

/** 既往确诊病对照（history-stated-textbook-disease）用：每个教材病名的定义首句与写明的西医对应病名。没有西医对应或没有定义句的不列。 */
export interface TextbookDiseaseCrosswalkEntry { disease: string; definition: string; westernEquivalents: readonly string[] }
let crosswalkCache: TextbookDiseaseCrosswalkEntry[] | undefined;
export function textbookDiseaseHistoryCrosswalk(): readonly TextbookDiseaseCrosswalkEntry[] {
  if (crosswalkCache) return crosswalkCache;
  const byName = new Map<string, TextbookDiseaseCrosswalkEntry>();
  for (const disease of DISEASES) {
    const equivalents = disease.westernEquivalents || [];
    const definition = compact(disease.definition.split(/(?<=。)/u)[0] || "");
    if (equivalents.length === 0 || !definition) continue;
    const prior = byName.get(disease.disease);
    byName.set(disease.disease, prior
      ? { disease: disease.disease, definition: prior.definition || definition, westernEquivalents: [...new Set([...prior.westernEquivalents, ...equivalents])] }
      : { disease: disease.disease, definition, westernEquivalents: [...new Set(equivalents)] });
  }
  crosswalkCache = [...byName.values()];
  return crosswalkCache;
}

/** 教材该病【鉴别诊断】列出的病名（各书合并）。 */
export function textbookDiseaseDifferentialNames(diseaseName: string): string[] {
  const wanted = compact(diseaseName).replace(/类病$/u, "");
  return [...new Set((SECTION_INDEX.names.get(wanted) ?? []).flatMap((disease) => disease.differentials))];
}

/** 这个病名在教材里只出现在《中医妇科学》（异位妊娠、痛经、带下病…）：男性患者的鉴别里不列（第二十七轮 C015：21 岁男性肠痈的鉴别写了异位妊娠）。 */
export function textbookDiseaseOnlyGynecologic(diseaseName: string): boolean {
  const matches = diseasesNamed(diseaseName);
  return matches.length > 0 && matches.every((disease) => disease.bookKey === "fuke");
}

/**
 * 这个病名能不能列进本例的中医病名鉴别：男性不列只属妇科的病。中医半收口时数「留得下的鉴别」、补写小任务的教材候选、
 * 交付面兜底补齐都用这一个判据（第二十八轮：此前只有交付面过滤，C015 男性肠痈的模型鉴别「异位妊娠」在补写之后才被删掉，只剩一项）。
 */
export function tcmDifferentialDiseaseFitsPatient(diseaseName: string, patient?: { sex?: string }): boolean {
  if (/女/u.test(String(patient?.sex || "")) && textConsistency.maleOnlyDifferentialNames.includes(splitTextbookDiseaseSubtype(diseaseName).disease)) return false;
  if (!/男/u.test(String(patient?.sex || ""))) return true;
  if (textbookDiseaseOnlyGynecologic(diseaseName)) return false;
  // 病名本身是月经、带下、妊娠、产后的病（「经行衄血」列在内科血证节、不只属妇科，第四十轮 11.05 病历8 男性复测）：词取随证加减同一份
  // femaleReproductiveTerms / pregnancyLactationTerms（tcm-modification-relevance.source.json）。
  const name = String(diseaseName || "");
  return !FEMALE_ONLY_DISEASE_TERMS.some((term) => name.includes(term));
}
const FEMALE_ONLY_DISEASE_TERMS: readonly string[] = [
  ...(modificationRelevanceSource as { femaleReproductiveTerms: string[] }).femaleReproductiveTerms,
  ...(modificationRelevanceSource as { pregnancyLactationTerms: string[] }).pregnancyLactationTerms,
];

/**
 * 教材里该病的定义首句（按病名取节，未成年先儿科），教材没有这一节或没有定义句时为空串。
 * 供病名与就诊原因的核对（m03-visit-reason-check）给核对器看「这个病是什么」。
 */
/** 教材该病定义段全文（不截断；鉴别病名是不是本病所属的那一类时读「属中医学X范畴」，见 differentialIsOwnCategoryOrComposite）。 */
export function textbookDiseaseDefinitionText(diseaseName: string, ageYears?: number): string {
  return diseasesNamed(diseaseName, ageYears).map((disease) => disease.definition.trim()).filter(Boolean).join("。");
}

export function textbookDiseaseDefinition(diseaseName: string, ageYears?: number): string {
  const entry = diseasesNamed(diseaseName, ageYears).find((disease) => disease.definition.trim());
  return entry ? entry.definition.split(/(?<=。)/u)[0].trim().slice(0, 120) : "";
}

/**
 * 鉴别病的典型表现取该病教材定义里的主症部分（「以……为主要表现」「是指……的病证」「……，称为X」），不贴整段定义。
 * 第五十一轮：评审与甲方都判「只抄定义、不结合本例」（n8 鉴别判错 24 份里多份点名「大段抄定义」）；定义里没有主症写法的
 *（「暑温是感受暑热病邪引起的一种急性外感热病」「虚劳…的总称」只讲病因、病类）不交付典型表现，留空。
 */
export function textbookDiseaseTypicalManifestation(diseaseName: string): string {
  for (const definition of differentialDefinitionEntries(diseaseName).map((entry) => text(entry.definition)).filter(textbookDefinitionSuitableForDisplay)) {
    const key = textbookDefinitionKeyManifestation(definition);
    if (key) return key;
  }
  return "";
}

/** 教材定义句里的主症部分；取不出时为空。只截原文，不改写。 */
export function textbookDefinitionKeyManifestation(definition: string): string {
  const source = text(definition).split(/(?<=。)/u).slice(0, 2).join("");
  const clean = (value: string) => value.replace(/[，,]?(?:又称|亦称|俗称|简称)[^。]*$/u, "").replace(/为(?:主要|主)?(?:临床)?(?:特征|症状|表现|主症)$/u, "")
    .replace(/^[，,、\s]+|[，,、等\s]+$/gu, "").replace(/等症$/u, "").trim();
  const ok = (value: string) => value.length >= 4 && value.length <= 60 ? value : "";
  // 「以A为主要病机，以B为主要临床表现」取后一个；捕获里不跨「以」，不把病机段并进来。
  const featured = [...source.matchAll(/以([^。以]{2,80}?)(?:等症|等)?为(?:主要|主)?(?:临床)?(?:特征|症状|表现|主症)/gu)].map((match) => clean(match[1]));
  if (featured.length) return featured[featured.length - 1].length >= 2 && featured[featured.length - 1].length <= 60 ? featured[featured.length - 1] : "";
  const pointedAt = source.search(/是指|系指/u);
  if (pointedAt >= 0) {
    // 「是指A，前者称为……，由于……，是……的月经病」只取 A：截到交代名称、因由或归类的分句之前。
    const clause = source.slice(pointedAt + 2).split("。")[0]
      .split(/[，,](?=前者|后者|由于|因而|故|又称|亦称|俗称|简称|是|为|属)/u)[0]
      .replace(/的(?:一种|一类)?(?:病证|疾病|病症|证候|病)$/u, "");
    return ok(clean(clause.replace(/^以/u, "")));
  }
  const called = /^([^。]{4,60}?)[，,](?:中医)?(?:称为|称之为|名为)/u.exec(source);
  if (called) return ok(clean(called[1]));
  return "";
}

/**
 * 模型写的鉴别病与本例无相似处：自己写着本例没有这个病的主症（「头痛……未诉头痛」「眩晕……未诉头晕目眩」「腹痛……近期无明显腹痛」），
 * 「相似」一栏（reason）又只写病类、病机（「同属胃气上逆」「同属老年脑神病证」「便秘常伴腹部不适，需区分主症」），没有一个本例已见的表现或部位。
 * 第五十一轮：n8 鉴别判错 24 份里 17 份是「与本例无相似处」；甲方 11/18 中医鉴别是唯一展示的鉴别。缺项由补写鉴别补足。
 * 不去掉：教材对本病列出的鉴别病；相似处写的是本例已见表现（「同有耳鸣听力下降」）或同一部位（胃痞—胃痛「部位相同易混」）。
 * 缺的必须是该病病名本身的主症（与病名共有两个字以上）；「本例无胸痛彻背」这类鉴别要点不算；教材主症与本例已见表现有交集的不算。
 */
const DIFFERENTIAL_REASON_FILLER = /本例|患者|病人|需要|需与|鉴别|区分|同属|均属|均为|皆属|常与|常伴|可见|可致|病证|病症|相同|相近|相似|易混|混淆|主症|表现|症状|并见|属于|日久|容易|一般|多见|出现|伴有/gu;
export function tcmDifferentialSelfDeclaredUnrelated(diseaseName: string, rowText: string, recordText: string, currentDisease = "", reasonText?: string): boolean {
  const name = splitTextbookDiseaseSubtype(text(diseaseName)).disease;
  if (name.length < 2 || !rowText || !recordText) return false;
  // 以局部命名的鉴别病（鼻渊、乳蛾…）而病历里没有该部位的任何表现、这一行自己也否认了它的主症：与本例无相似处，
  // 教材把它列为本病的鉴别病也一样（教材的感冒一节列了鼻渊；甲方先例：患者无鼻部症状却与鼻渊鉴别判错。第五十九轮 r1077 R039）。
  const site = (differentialSiteTerms as { sites: Array<{ nameChars: string[]; recordTerms: string[] }> }).sites.find((row) => row.nameChars.some((char) => name.startsWith(char)));
  const affirmedInRecord = (term: string) => {
    for (let index = recordText.indexOf(term); index >= 0; index = recordText.indexOf(term, index + 1)) {
      if (recordMentionPolarityAt(recordText, index) === "affirmed") return true;
    }
    return false;
  };
  const mainManifestation = differentialDefinitionEntries(name).map((entry) => textbookDefinitionKeyManifestation(text(entry.definition))).filter(Boolean).join("，");
  const deniesMainManifestation = Boolean(mainManifestation) && [...rowText.matchAll(/(?:未诉|未见|未有|不伴|并无|无明显|非|无)([\u4e00-\u9fff、或及]{2,16})/gu)].some((match) => {
    const denied = match[1];
    for (let at = 0; at + 2 <= denied.length; at += 1) {
      const run = denied.slice(at, at + 2);
      if (/^[\u4e00-\u9fff]{2}$/u.test(run) && mainManifestation.includes(run)) return true;
    }
    return false;
  });
  if (site && deniesMainManifestation && !site.recordTerms.some(affirmedInRecord)) return true;
  const nameChars = [...new Set([...name])];
  const declared = [...rowText.matchAll(/(?:未诉|未见|未有|不伴|并无|无明显|无)([\u4e00-\u9fff]{2,10})/gu)].some((match) =>
    nameChars.filter((ch) => match[1].includes(ch)).length >= Math.min(2, nameChars.length));
  // 教材对本病列出的鉴别病不按这一条去掉：教材已说明两病相似，这一行写「本例无X的主症」正是在鉴别（第五十一轮 test:r1068-main 4.1；
  // 第七十轮试过对教材鉴别也按「否认主症且无交集」删，泄泻与霍乱「本例无吐泻交作」这样的正当鉴别也被删掉，撤回）。
  if (currentDisease && textbookDifferentialsForDisease(currentDisease, 50).some((item) => item.name === name || splitTextbookDiseaseSubtype(item.name).disease === name)) return false;
  // 第五十九轮（r1077 百例阅卷鉴别 5 错：便秘与「泄泻」鉴别——甲方点名过的先例）：病名不是症状名的鉴别病，上面按病名的字认不出
  // 「本例没有它的主症」。改看教材给它的主要表现：这一行自己否认了其中一项（「非便次增多、粪质稀薄」）也算；
  // 之后与按病名认出的走同一套判据（相似处写了同一部位或本例已见表现的保留；教材主症与本例已见表现有交集的保留）。
  if (!declared && !deniesMainManifestation) return false;
  const reason = text(reasonText ?? rowText.split("；")[0]);
  if (/部位|病位|同在|同居|同处/u.test(reason)) return false;
  const residue = reason.replace(DIFFERENTIAL_REASON_FILLER, "，");
  for (const run of residue.match(/[\u4e00-\u9fff]{2,}/gu) || []) {
    for (let width = Math.min(4, run.length); width >= 2; width -= 1) {
      for (let at = 0; at + width <= run.length; at += 1) {
        const term = run.slice(at, at + width);
        // 相似处只是把本病自己的病名又说了一遍（「心悸常伴眩晕」里的「心悸」）不算写了共同表现：本病的主症病历里当然有，
        // 不能证明鉴别病与本例相似（第五十九轮重测 R021、R029：心悸与「眩晕」鉴别，本例并无头晕）。
        if (currentDisease && currentDisease.includes(term)) continue;
        for (let index = recordText.indexOf(term); index >= 0; index = recordText.indexOf(term, index + 1)) {
          if (recordMentionPolarityAt(recordText, index) === "affirmed") return false;
        }
      }
    }
  }
  // 教材主症与本例已见表现有交集的不去掉：补写小任务补入的鉴别（候选按这一条选）要点也常写「本例未诉X」，不能被这一条删回去
  //（第五十一轮新臂：模型的无关鉴别删掉后补入一项，又在规范化出口被删，7 份只剩一个鉴别）。
  return !textbookDifferentialSharesAffirmedFinding(name, recordText);
}

/** 鉴别病名就是本例所属分型的另一写法（「血证（紫斑）」与「紫癜」）：同一个病，不作鉴别（第七十轮，封存集 PC-A029）。纯函数，供测试。 */
export function differentialIsCurrentSubtypeForm(differentialName: string, currentDisease: string): boolean {
  const split = splitTextbookDiseaseSubtype(currentDisease);
  const name = text(differentialName).trim();
  if (!split.subtype || !name) return false;
  return (DISEASE_SUBTYPES[split.disease]?.[split.subtype] || []).includes(name);
}

/** 有乱码或西医转述的整段不交付，不用换字规则猜测教材原句。 */
export function textbookDefinitionSuitableForDisplay(definition: string): boolean {
  return Boolean(definition) && !/[A-Za-z■�→]/u.test(definition) &&
    !textConsistency.damagedTextTerms.some((term) => definition.includes(term)) &&
    !textConsistency.westernDefinitionMarkers.some((term) => definition.includes(term));
}

/** 鉴别用定义不依赖“有可开内服方”候选资格；西医章节/无方药章节仍可提供原文。 */
let differentialDefinitionsByName: Map<string, RawDisease[]> | undefined;
function differentialDefinitionEntries(name: string): RawDisease[] {
  if (!differentialDefinitionsByName) {
    differentialDefinitionsByName = new Map();
    for (const entry of RAW_DISEASES) {
      const names = [text(entry.disease), ...strings(entry.diseaseAliases), ...strings(entry.tcmEquivalents)];
      for (const key of new Set(names.flatMap((value) => [value, resolveTcmDiseaseName(value)?.canonical || value]))) {
        const list = differentialDefinitionsByName.get(key) || [];
        if (!list.includes(entry)) list.push(entry);
        differentialDefinitionsByName.set(key, list);
      }
    }
  }
  const base = splitTextbookDiseaseSubtype(name).disease;
  const wanted = resolveTcmDiseaseName(base)?.canonical || base;
  const entries = differentialDefinitionsByName.get(base) || differentialDefinitionsByName.get(wanted) || [];
  // 别名可能同时属于西医章节（如异常子宫出血→崩漏），不得覆盖同名中医病的定义和主症。
  const exact = entries.filter((entry) => text(entry.disease) === base);
  if (exact.length) return exact;
  const canonical = entries.filter((entry) => text(entry.disease) === wanted);
  return canonical.length ? canonical : entries;
}

/** 主症概念只取主诉（或已有的主诉事实提取），不以伴随症状给无关病种凑数。 */
export function textbookDifferentialSharesChiefComplaint(diseaseName: string, recordText: string, chiefFindings: readonly string[] = []): boolean {
  const chief = /主诉[：:]\s*([^\n]+)/u.exec(recordText)?.[1] || recordText.split("\n").find((line) => line.trim() && !/^患者/u.test(line)) || "";
  const first = chiefComplaintPhrase(chief);
  const findings = chiefFindings.length ? chiefFindings.filter((finding) => first.includes(finding) || chiefConceptSource.concepts.some((group) => group.forms.some((form) => first.includes(form)) && group.forms.some((form) => finding.includes(form)))) : [first];
  return textbookDifferentialSharesFindings(diseaseName, findings);
}

/** 补足名单用本次病历全部肯定表现；否认、家族史与既往病史不提供交集。 */
export function textbookDifferentialSharesAffirmedFinding(diseaseName: string, recordText: string): boolean {
  return textbookDifferentialSharesFindings(diseaseName, currentAffirmedFindings(recordText), true);
}
/** 本次病历的全部肯定表现（去掉家族史、既往史各栏）；补鉴别逐个病名问时只读一次。 */
const currentAffirmedFindings = boundedStringMemo((recordText: string): readonly string[] => {
  const current = recordText.split("\n").filter((line) => !chiefConceptSource.excludedSections.some((name) => new RegExp(`^\\s*${name}\\s*[:：]`, "u").test(line))).join("\n");
  return affirmedClinicalSourceClauses(current);
}, 200);

type ChiefConcept = { forms: string[]; allOf?: string[][] };
const chiefConceptMatches = (group: ChiefConcept, value: string) => group.forms.some((form) => value.includes(form)) || Boolean(group.allOf?.some((parts) => parts.every((part) => value.includes(part))));

function textbookDifferentialSharesFindings(diseaseName: string, findings: readonly string[], affirmed = false): boolean {
  const texts = textbookDifferentialTexts(diseaseName);
  const concepts = sharedFindingConcepts(JSON.stringify([affirmed, findings]));
  if (concepts.length) return concepts.some((group) => texts.some((value) => chiefConceptMatches(group, value)));
  return findings.some((finding) => finding.length >= 2 && texts.some((value) => value.includes(finding)));
}

/** 本次表现落在哪几组主诉概念里：与病名无关，补鉴别时对两百多个病名逐个问，只算一次。 */
const sharedFindingConcepts = boundedStringMemo((key: string): readonly ChiefConcept[] => {
  const [affirmed, findings] = JSON.parse(key) as [boolean, string[]];
  const positive = (finding: string, form: string) => finding.includes(form) && recordMentionPolarityAt(finding, finding.indexOf(form)) === "affirmed";
  return chiefConceptSource.concepts.filter((group) => findings.some((finding) => chiefConceptMatches(group, finding) && (!affirmed ||
    group.forms.some((form) => positive(finding, form)) || group.allOf?.some((parts) => parts.every((part) => positive(finding, part))))));
}, 200);

/** 教材给这个病写的定义、各型主症开头三项、鉴别段里的定义句和分型表现；只取决于病名和教材表。 */
const textbookDifferentialTexts = boundedStringMemo((diseaseName: string): readonly string[] => {
  const definitions = differentialDefinitionEntries(diseaseName);
  const keys = new Set(definitions.map((entry) => `${text(entry.bookKey)}|${text(entry.disease)}`));
  const definitionTexts = definitions.map((entry) => text(entry.definition)).filter(Boolean);
  // 定义与各型的主症均可证明交集；只取主症开头三项，截在“伴”之前，不借后面的诱因或兼见表现放宽。
  // 例如噎膈“情志抑郁时加重”位于吞咽梗阻等主症之后，不能给情绪低落主诉补上噎膈。
  const mainTexts = RAW_ROWS.filter((row) => keys.has(`${text(row.bookKey)}|${text(row.disease)}`))
    .map((row) => text(row.manifestations).split(/[；;。]|伴/u)[0].split(/[，,]/u).filter((clause) => !/^多(?:见|发)于/u.test(clause)).slice(0, 3).join("，"));
  // 教材只在鉴别段为该病下定义的（背痛、尻痛），仍使用那条原文；不借描述本病的对比段。
  const inline = definitions.length === 0 ? RAW_DISEASES.flatMap((entry) => Array.isArray(entry.differentials) ? entry.differentials : [])
    .filter((entry) => text(entry?.name) === diseaseName)
    .map((entry) => text(entry.text).replace(new RegExp(`^${diseaseName.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}\\s+`, "u"), ""))
    .filter((value) => value.startsWith(diseaseName)).map((value) => value.split(/[。；;]/u)[0]) : [];
  const parent = subtypeParentDisease(diseaseName);
  const subtypeFindings = parent ? DISEASE_SUBTYPES[parent]?.[diseaseName] || [] : [];
  return [...definitionTexts, ...mainTexts, ...inline, ...subtypeFindings];
}, 2_000);

/** 外感/内伤 + 教材病名是病类名；一处判据同时用于主证与兼证。 */
export function diseaseCategorySyndromeName(name: string): string | undefined {
  const core = syndromeCore(name);
  for (const prefix of categorySource.prefixes) {
    if (!core.startsWith(prefix)) continue;
    const disease = core.slice(prefix.length);
    if (isTextbookDiseaseName(disease) || Object.hasOwn(categorySource.neutralByDisease, disease)) return disease;
  }
  return undefined;
}

export function settledTextbookSyndromeName(disease: string, name: string, evidence = "", formulaDirection = "", useNeutralPolicy = true): string {
  const category = diseaseCategorySyndromeName(name);
  if (!category) return useNeutralPolicy && diseaseNeutralCategoryName(name) && !diseasesNamed(disease).some((entry) =>
    entry.rows.some((row) => syndromeCore(row.syndromeName) === syndromeCore(name)))
    ? supportedDiseaseNeutralName(disease, evidence, true) || name
    : name;
  const rows = diseasesNamed(disease || category).flatMap((entry) => entry.rows).filter((row) => !diseaseCategorySyndromeName(row.syndromeName));
  const exact = rows.filter((row) => syndromeCore(row.syndromeName) === syndromeCore(name));
  if (exact.length === 1) return exact[0].syndromeName;
  const commonFindings = COMPLAINT_DISEASE_BRIDGE.find(([owner]) => owner === category)?.[1] || [];
  const fitting = rows.filter((row) => row.formulas.some((formula) => formulaDirection.includes(formula)) &&
    textbookManifestationTerms(row).some((term) => term !== category && !commonFindings.includes(term) &&
      evidence.includes(term) && recordMentionPolarityAt(evidence, evidence.indexOf(term)) === "affirmed"));
  if (fitting.length === 1) return fitting[0].syndromeName;
  return (useNeutralPolicy && supportedDiseaseNeutralName(disease || category, evidence, true)) ||
    (categorySource.neutralByDisease as Record<string, string>)[category] || categorySource.defaultNeutral;
}

/**
 * 教材里该病的定义与诊断要点原文（按病名取节，未成年先儿科），供病名与诊断要点的核对（m03-disease-points-check，第四十二轮）。
 * 取第一本有诊断要点的书；都没有时为空。
 */
export function textbookDiseaseDiagnosisPoints(diseaseName: string, ageYears?: number): { book: string; definition: string; points: string[] } | undefined {
  const entry = diseasesNamed(diseaseName, ageYears).find((disease) => disease.diagnosisPoints.some((point) => point.trim().length >= 6));
  if (!entry) return undefined;
  return { book: entry.book, definition: entry.definition.split(/(?<=。)/u)[0].trim().slice(0, 160), points: entry.diagnosisPoints.map((point) => point.trim()).filter((point) => point.length >= 6).slice(0, 6) };
}

const syndromeCore = (value: string) => compact(value).replace(/(?:证候|证型|证|型)$/u, "");

type SubtypeSyndromeBranch = { displaySyndrome: string; groups: string[][] };
const SUBTYPE_SYNDROME_DISPLAYS: Record<string, SubtypeSyndromeBranch[]> = subtypeSource.syndromeDisplays;
const subtypeSyndromeNamesEnabled = () => process.env.CDSS_M03_SUBTYPE_SYNDROME_NAMES !== "false";

/**
 * 已定证名只对应本病一型（分型表 syndromeDisplays：石阻气机证 → 石淋、膀胱气滞证 → 气淋、风湿热痹证 → 风湿热痹）：病名写到这一型。
 * 一个证名对应几型的（风寒湿痹阻证对行痹、痛痹、着痹；脾肾两虚证对劳淋、膏淋）不定，交给病历证据（diseaseNameWithRecordSubtype）。
 * 第七十轮：交付 100 例 D042/D046 证名栏写分型的那一类，证名改正之后病名不写型。纯函数，供测试。
 */
export function subtypeImpliedBySyndrome(diseaseName: string, syndromeName: string, formulaText = ""): string | undefined {
  if (!subtypeSyndromeNamesEnabled()) return undefined;
  const split = splitTextbookDiseaseSubtype(String(diseaseName || ""));
  const core = syndromeCore(String(syndromeName || ""));
  if (split.subtype || !DISEASE_SUBTYPES[split.disease] || core.length < 2) return undefined;
  const subtypes = [...new Set(Object.entries(SUBTYPE_SYNDROME_DISPLAYS).flatMap(([id, branches]) => {
    const [, disease, subtype] = id.split("|");
    return disease === split.disease && subtype && branches.some((branch) => syndromeCore(branch.displaySyndrome) === core) ? [subtype] : [];
  }))];
  // 一个证名对应几型时，按所用的教材代表方定（痹证·风寒湿痹阻证用薏苡仁汤 → 着痹；用防风汤 → 行痹）：只有一型的代表方写在方向里才定。
  const narrowed = subtypes.length > 1 && formulaText.trim()
    ? subtypes.filter((subtype) => textbookFormulaRowsForDisease(split.disease).some((row) => row.syndromeName === subtype &&
      row.formulas.some((formula) => formula.length >= 3 && formulaText.includes(formula))))
    : subtypes;
  const only = narrowed.length === 1 ? narrowed[0] : undefined;
  return only && DISEASE_SUBTYPES[split.disease]?.[only] ? only : undefined;
}

function textbookSubtypeRowDisplayName(row: TextbookSyndromeRow, recordText: string, options: { singleBranchDefault?: boolean } = {}): string | undefined {
  if (!subtypeSyndromeNamesEnabled()) return undefined;
  const branches = SUBTYPE_SYNDROME_DISPLAYS[row.id] || [];
  const matches = branches.filter((branch) => diseaseEvidenceGroups(recordText, branch.groups));
  if (matches.length === 1) return matches[0].displaySyndrome;
  // 证名栏写的就是这一型（模型自己判的「劳淋」），而这一型在教材里只对应一个证（劳淋＝脾肾两虚）：病历没写到判别要点也取这个证
  //（第七十轮，交付 100 例 D042：证候栏交付「劳淋」，评审判证候写成病的分型）。一型对多证（血淋：膀胱湿热／肾阴虚火旺）仍须病历判别。
  if (options.singleBranchDefault && matches.length === 0 && branches.length === 1) return branches[0].displaySyndrome;
}

/** 只有本病的已登记分型占证名栏时进入；原行身份继续供方源查询。 */
export function textbookSubtypeSyndromeDisplay(disease: string, syndrome: string, recordText: string, ageYears?: number): { display?: string } | undefined {
  if (!subtypeSyndromeNamesEnabled()) return undefined;
  const split = splitTextbookDiseaseSubtype(disease);
  const base = split.subtype ? split.disease : subtypeParentDisease(disease) || disease;
  const subtype = split.subtype || (base !== disease ? disease : textbookDiseaseSubtype(base, diseaseRecordChief(recordText), recordText, ageYears));
  const coreName = syndromeCore(syndrome);
  const row = diseasesNamed(base, ageYears).filter((item) => item.disease === base).flatMap((item) => item.rows)
    .find((item) => SUBTYPE_SYNDROME_DISPLAYS[item.id] && syndromeCore(item.syndromeName) === coreName);
  if (!row) return isEvidenceDiseaseSubtype(base, coreName) ? {} : undefined;
  return { display: (!subtype || subtype === row.syndromeName) ? textbookSubtypeRowDisplayName(row, recordText, { singleBranchDefault: coreName === syndromeCore(row.syndromeName) }) : undefined };
}

export function withTextbookSubtypeSyndromeNames<T extends { tcmDiseaseName?: unknown; primarySyndrome?: unknown; secondarySyndromes?: unknown }>(
  overview: T, recordText: string, ageYears?: number,
): T {
  if (!rewriteAllowed("ts.subtypeNames")) return overview;
  if (typeof overview.tcmDiseaseName !== "string" || !recordText || !subtypeSyndromeNamesEnabled()) return overview;
  const disease = overview.tcmDiseaseName;
  const convert = (value: unknown): unknown => typeof value === "string"
    ? textbookSubtypeSyndromeDisplay(disease, value, recordText, ageYears)?.display || value
    : value;
  const primary = convert(overview.primarySyndrome);
  const secondaries = Array.isArray(overview.secondarySyndromes) ? overview.secondarySyndromes.map(convert) : undefined;
  if (primary === overview.primarySyndrome && !secondaries?.some((name, index) => name !== (overview.secondarySyndromes as unknown[])[index])) return overview;
  // 证名栏原写的是本病登记的一型（「劳淋」「着痹」）、病名没写型时，这一型写进病名（「淋证（劳淋）」「痹证（着痹）」）：分型是病名，
  // 换成证名后不能把模型对型的判断丢掉（第七十轮）。病名已写了型的不动。
  const written = typeof overview.primarySyndrome === "string" ? syndromeCore(overview.primarySyndrome) : "";
  const split = splitTextbookDiseaseSubtype(disease);
  const typed = primary !== overview.primarySyndrome && !split.subtype && Boolean(DISEASE_SUBTYPES[split.disease]?.[written]);
  return { ...overview, ...(typed ? { tcmDiseaseName: `${split.disease}（${written}）` } : {}), primarySyndrome: primary, ...(secondaries ? { secondarySyndromes: [...new Set(secondaries.filter((name) => name !== primary))] } : {}) };
}

/**
 * 交付名（tcmNameBySectionName）是 diseaseName、节名本身却不是的教材节（西医节名映射到另有一节的中医病名时，tcm-textbook-syndromes
 * 不把中医病名登记成它的别名，按中医病名查不到它）。儿科节只给未满 14 岁、妇科节不给男性，与 departmentFits 同口径；
 * 只属一种性别的病（前列腺癌 → 癥瘕：女性癥瘕不能锚到前列腺癌的行）按鉴别栏同一个判据 tcmDifferentialDiseaseFitsPatient。
 */
function sectionsDeliveredAs(diseaseName: string, exclude: readonly TextbookDisease[], input: TextbookCaseInput): TextbookDisease[] {
  const wanted = compact(splitTextbookDiseaseSubtype(diseaseName).disease).replace(/类病$/u, "");
  if (wanted.length < 2) return [];
  const child = typeof input.ageYears === "number" && input.ageYears < 14;
  const male = /男/u.test(input.sex || "");
  return (SECTION_INDEX.delivered.get(wanted) ?? []).filter((disease) => !exclude.includes(disease) &&
    (disease.bookKey !== "erke" || child) &&
    !(male && (disease.bookKey === "fuke" || /妇|产科/u.test(disease.department))) &&
    tcmDifferentialDiseaseFitsPatient(disease.disease, { sex: input.sex }));
}

/** 已定病名与证名对应的教材行；对不上返回 undefined。证名比较忽略末尾的「证/型」。任何一本教材里该病有这个证名都算对上。 */
export function textbookRowForSyndrome(diseaseName: string, syndromeName: string, input: TextbookCaseInput = {}): TextbookSyndromeRow | undefined {
  const split = splitTextbookDiseaseSubtype(diseaseName);
  const subtype = split.subtype || (subtypeParentDisease(diseaseName) ? diseaseName : undefined);
  const rowNames = subtype ? SUBTYPE_ROW_NAMES[split.subtype ? split.disease : subtypeParentDisease(diseaseName)!]?.[subtype] : undefined;
  // 六淋是教材本身的辨治行。已明确分型时不再借另一型（石淋借热淋会换成八正散）。
  if (rowNames) return textbookFormulaRowsForDisease(diseaseName).find((row) => rowNames.includes(row.syndromeName));
  if (subtypeSyndromeNamesEnabled()) {
    const named = diseasesNamed(diseaseName, input.ageYears).filter((entry) => entry.disease === split.disease);
    const displayRows = named.flatMap((entry) => entry.rows).filter((row) =>
      SUBTYPE_SYNDROME_DISPLAYS[row.id]?.some((branch) => syndromeCore(branch.displaySyndrome) === syndromeCore(syndromeName)));
    const fitting = displayRows.filter((row) => textbookSubtypeRowDisplayName(row, input.recordText || "") === syndromeName);
    if (fitting.length === 1) return fitting[0];
  }
  const target = syndromeCore(syndromeName);
  if (target.length < 2) {
    // 去掉「证」只剩一个字的证名（吐酸的「热证」「寒证」）：只在已定的病里按全名找，不做跨病的反查。
    const full = compact(syndromeName);
    if (full.length < 2) return undefined;
    for (const disease of diseasesNamed(diseaseName, input.ageYears)) {
      const exact = disease.rows.find((row) => compact(row.syndromeName) === full || compact(row.syndrome) === full);
      if (exact) return exact;
    }
    return undefined;
  }
  const named = diseasesNamed(diseaseName, input.ageYears);
  for (const disease of named) {
    const exact = disease.rows.find((row) => syndromeCore(row.syndromeName) === target || syndromeCore(row.syndrome) === target);
    if (exact) return exact;
  }
  // 交付的国标合称（心脾两虚证、脾虚湿困证…）是从本病的教材证名换来的（delivered-surface compositeSyndromeRename，第三十七轮）：
  // 按换名表找回原教材行，开方阶段的教材组成、加减与方证对应照旧（不找回时完带汤失去「教材证—方」依据，整页退成无剂量页）。
  const originalNames = SYNDROME_LOOKUP.primaries.get(target);
  if (originalNames) for (const disease of named) {
    const matches = disease.rows.filter(row => originalNames.has(syndromeCore(row.syndromeName)) || originalNames.has(syndromeCore(row.syndrome)));
    if (!matches.length) continue;
    // Several distinct source syndromes can produce the same composite label. Chapter order
    // cannot recover which organ and prescription were intended (e.g. heart vs lung qi deficiency).
    if (new Set(matches.map(row => syndromeCore(row.syndromeName))).size === 1) return matches[0];
    break;
  }
  const qualified = SYNDROME_LOOKUP.qualified.get(target);
  if (qualified !== undefined) {
    const original = named.flatMap(disease => disease.rows).find(row => syndromeCore(row.syndromeName) === qualified);
    if (original) return original;
  }
  // 交付用的中医病名本身另有教材节（休克 → 虚脱、糖尿病 → 消渴、营养性缺铁性贫血 → 虚劳）：那一节没有这个证名时，到「交付成这个病名」的
  // 西医节里按同名证找（第五十七轮）。病名在解析时就换成中医病名，锚定拿中医病名查行；不找回时休克的热伤气阴证、糖尿病的阴竭阳亡证
  // 这类急危重行在节名映射后就锚不上了。只找交付名相同的节，不跨到别的病（下面那条「不到别的病里找同名证」的口径不变）。
  for (const disease of sectionsDeliveredAs(diseaseName, named, input)) {
    const exact = disease.rows.find((row) => syndromeCore(row.syndromeName) === target || syndromeCore(row.syndrome) === target);
    if (exact) return exact;
  }
  // 病名本身是教材某病下的一型（「石淋」是淋证的一型，不是一节）、表里没有以它为名的节：用那一行（2026-10-19 Claude 评审留出例 S067：
  // 模型写「石淋·湿热蕴结证」，查不到行，选方落到外科同名证的五神汤；上一轮写「淋证·石淋」时是石韦散）。只认内科类（优先级≤1）、
  // 全表只属一个病的型名。
  if (named.length === 0) {
    const diseaseCore = syndromeCore(diseaseName);
    const subtypeRows = diseaseCore.length >= 2 ? SYNDROME_LOOKUP.owners.get(diseaseCore) ?? [] : [];
    if (subtypeRows.length > 0 && new Set(subtypeRows.map((row) => row.disease)).size === 1) return subtypeRows[0];
  }
  // 证名是本病某一行证名加了虚实寒热要素的写法（喘证「肾阳虚证」对教材「肾虚证」），且辨证阶段的推荐方向就是那一行的代表方：
  // 开方阶段用那一行（第六十五轮百例 d011：查不到行，开方提示里没有教材方药一段，模型另起一张自拟方，推荐方向写的金匮肾气丸合参蛤散没用上）。
  // 两条都要满足；只在本病的节里找，同一方向对上几行时不取。
  if (named.length > 0 && input.formulaDirection) {
    const direction = compact(input.formulaDirection);
    const inOrder = (inner: string, outer: string) => { let at = 0; for (const char of outer) if (char === inner[at]) at += 1; return at === inner.length; };
    const byDirection = named.flatMap((disease) => disease.rows).filter((row) => row.formulas.length > 0 &&
      row.formulas.every((formula) => direction.includes(compact(formula))) && syndromeCore(row.syndromeName).length >= 2 &&
      inOrder(syndromeCore(row.syndromeName), target));
    if (new Set(byDirection.map((row) => row.id)).size === 1) return byDirection[0];
  }
  // 病名对上了教材的节、只是该节没有这个证名时，到此为止：不到别的病里找同名证（2026-10-17：虚劳·肺脾两虚证
  // 找到了肺胀的「肺脾两虚证」，锚定把治法换成「补肺健脾，降气化痰」、方换成六君子汤合玉屏风散，病名还会被改成肺胀）。
  if (named.length > 0) return undefined;
  // 病名没对上（模型写了「头风病」而教材的节是「头痛」）时，证名在全表只属于一个病的，按证名找回那一行——
  // 但只限两个病名在国标里是同一个病（头风病与头痛同归一条）。表里没有这个病的节（鼻渊、面痛、耳鸣、喉喑，多出自耳鼻喉、针灸教材）时，
  // 同名证是别的病的：此前鼻渊·胆腑郁热证借了黄疸的行，锚定把病名改成黄疸、治法改成「疏肝泄热，利胆退黄」；面痛、耳鸣借成了
  // 血证（肝火犯胃、胃火炽盛），面痛借成了中风（风痰阻络）（2026-10-19 Claude 评审 H 集 9 例）。
  const owners = SYNDROME_LOOKUP.owners.get(target) ?? [];
  if (new Set(owners.map((row) => row.disease)).size !== 1) return undefined;
  const wanted = resolveTcmDiseaseName(diseaseName)?.canonical;
  return wanted && wanted === resolveTcmDiseaseName(owners[0].disease)?.canonical ? owners[0] : undefined;
}

/** 证名（主证、兼证）解出的寒热单极；两极都有或都没有时 undefined。 */
export function signedSyndromeThermalPole(syndromeText: string): "cold" | "heat" | undefined {
  let cold = false;
  let heat = false;
  for (const name of String(syndromeText || "").split(/[；;，,、]/u).map((item) => item.trim()).filter(Boolean)) {
    const natures = governedSyndromeLabelAxes(name).natures;
    if (natures.includes("cold") || natures.includes("yang_deficiency")) cold = true;
    if (natures.includes("heat") || natures.includes("fire_heat")) heat = true;
  }
  return cold === heat ? undefined : cold ? "cold" : "heat";
}
/**
 * 备用加减的药与证候寒热相反（下元虚寒证「若兼有郁热，加栀子、黄柏」）：编译器不交付、开方提示词不列（第四十轮，11.05 病历13）。
 */
export function standbyHerbOpposesSyndromePole(herbName: string, syndromeText: string): boolean {
  const pole = signedSyndromeThermalPole(syndromeText);
  const side = pole ? herbThermalSide(herbName) : undefined;
  return (pole === "cold" && side === "cold") || (pole === "heat" && side === "warm");
}

/**
 * 教材这一证的加减里，编译器真会留下的条目。被「睡眠差随主病而来、不另加安神药」规则不列的（本证不涉心神、条件只说睡不好、药全是安神药）
 * 不算：湿疮·血虚风燥证教材只有一条「瘙痒不能入眠者，加珍珠母、夜交藤、酸枣仁」，提示词里列着它、编译器又把它挡掉，
 * 模型自己写的条件式加减还因「教材有加减」被拒，随证加减一栏就空了（2026-10-20 第八轮，留出例 S132）。判据与编译器同一个
 *（incidental-sleep-modification.ts）。
 */
export function usableTextbookModifications(row: TextbookSyndromeRow): TextbookSyndromeRow["modifications"] {
  const scope = { overview: { primarySyndrome: row.syndromeName, tcmDiseaseName: row.disease } };
  return row.modifications.filter((item) => !textbookModificationIsIncidentalSleep(item, scope));
}

/**
 * 教材加减条目编号（2026-11-01 第三十三轮）：提示词里每条带编号（E3），模型选中时写编号，服务端按编号取条件与药味。
 * 此前模型把条件和药名抄回来，服务端再按字面把它对回教材（乌贼骨与海螵蛸对不上、条件差几个字对不上，都整行丢掉）。编号在这一行内固定：过滤不改号。
 */
function textbookEntryPromptLines(row: TextbookSyndromeRow, recordText?: string): string[] {
  const usable = new Set(usableTextbookModifications(row));
  return row.modifications
    .map((item, index) => ({ item, id: `E${index + 1}` }))
    .filter(({ item }) => usable.has(item) && (!recordText || !modificationConditionTonguePulseConflict(item.condition, recordText)))
    // 药全都与本证寒热相反的备用条（下元虚寒证「若兼有郁热，加栀子、黄柏」）不列：编译器也不交付（standbyHerbOpposesSyndromePole）。
    .filter(({ item }) => !(item.herbs.length > 0 && item.herbs.every((herb) => standbyHerbOpposesSyndromePole(herb, row.syndromeName))))
    .slice(0, 8)
    .map(({ item, id }) => `${id} 若${item.condition.replace(/^若/, "")}，加${item.herbs.join("、")}`);
}

/** 按编号取本证（或这张方）教材行的加减条目。编号无效时 undefined，这一行当模型自写处理。 */
export function textbookEntryById(
  diseaseName: string,
  syndromeName: string,
  formulaNames: readonly string[],
  id: unknown,
): { condition: string; herbs: readonly string[] } | undefined {
  const at = /^E(\d{1,2})$/u.exec(String(id || "").trim())?.[1];
  if (!at) return undefined;
  const row = textbookRowForSyndrome(diseaseName, syndromeName) || textbookRowForFormula(diseaseName, formulaNames, syndromeName);
  const entry = row?.modifications[Number(at) - 1];
  return entry && entry.herbs.length > 0 ? { condition: entry.condition, herbs: entry.herbs } : undefined;
}

/** 开方提示词里的教材方药段：已定证型的代表方组成与教材加减。 */
/** 证名查不到行时，把这张方在教材里列的加减给开方阶段看（只有加减，方与治法不动）。 */
export function buildFormulaModificationContext(diseaseName: string, syndromeName: string, formulaNames: readonly string[], recordText = ""): string {
  if (textbookRowForSyndrome(diseaseName, syndromeName)) return "";
  const row = textbookRowForFormula(diseaseName, formulaNames, syndromeName);
  if (!row) return "";
  const lines = textbookEntryPromptLines(row, recordText);
  return lines.length > 0 ? `【教材加减】（这张方在${textbookRowProvenance(row)}下的加减）${lines.join("；")}。条件所说的表现本例已有的条目，写 modifications 时优先用，选中的在该行写 textbookEntry，trigger 写病历原话。` : "";
}

export function buildTextbookFormulaContext(diseaseName: string, syndromeName: string, input: TextbookCaseInput = {}): string {
  const decision = evaluateTextbookFormulaUse(textbookRowForSyndrome(diseaseName, syndromeName, input), input.recordText || "", { formulaNames: input.formulaNames });
  if (!decision) return "";
  const { row, pendingPrecondition: pending, notice: stageNotice } = decision;
  if (pending) {
    const fallback = pending.fallback;
    return [
      stageNotice,
      `【教材方药前置条件】《${row.book}》第${pending.line}行：“${pending.quote}”本例尚未记录本次相应治疗已完成。${pending.priority}`,
      fallback ? `配合方向参考《${fallback.book}》${fallback.syndrome}第${fallback.line}行：“${fallback.quote}”第${fallback.priorityLine}行：“${fallback.priorityQuote}”candidate.name 可用“${fallback.formulas.join("合")}加减”，方义必须写明手术止血、纠正休克优先，中药仅作配合，不得延误抢救。` : "不采用本行治疗后恢复期的代表方，按当前已有证候另行辨证。",
    ].filter(Boolean).join("\n");
  }
  if (!decision.formulas.length || decision.sequential) return `【教材方药】${row.disease}·${row.syndromeName}（《${row.book}》）：治法 ${row.therapy}；${stageNotice}`;
  const modifications = textbookEntryPromptLines(row, input.recordText);
  // 教材行的组成是教材的「常用药」（已经加减过），不是原方。教材写了代表方出处、原方组成表里有那本书这首方时，把原方组成一并给出
  //（第四十二轮：柴胡葛根汤教材常用药十一味，《外科正宗》原方十味；白术散教材署《全生指迷方》，与目录《小儿药证直诀》白术散是两首方）。
  const originals = row.formulas.flatMap((formula) => {
    const book = textbookRowFormulaBook(row.id, formula);
    const entry = book ? originalFormula(formula, book) : undefined;
    if (!entry) return [];
    const herbs = entry.herbs.map((item) => (item.deliver && item.preparation ? originalPreparedHerbName(item.herb, item.preparation) : undefined) || item.herb);
    return [`${formula}（《${entry.book}》）原方：${herbs.join("、")}${entry.guides.length > 0 ? `；药引 ${entry.guides.join("、")}` : ""}`];
  });
  return [
    `【教材方药】${row.disease}·${row.syndromeName}（《${row.book}》）：治法 ${row.therapy}；代表方 ${formulaLabel(row)}${row.composition.length > 0 ? `（教材常用药：${row.composition.join("、")}）` : ""}。`
      + (originals.length > 0 ? `${originals.join("。")}。` : "")
      + `辨证阶段已定用该代表方：candidate.name 写“${formulaLabel(row)}加减”，candidate.herbs 以该方组成为主体（保留其大部分药味），再按本例病机加减，增减合计不超过 4 味；不要另起一张方。`
      + (originals.length > 0 ? "方义里说「原方」「去某药」「加某药」时对的是上面的原方组成，不是教材常用药。" : ""),
    stageNotice,
    modifications.length > 0 ? `【教材加减】${modifications.join("；")}。只用条件所说的表现本例已有的条目。` : "",
  ].filter(Boolean).join("\n");
}

/** 兼容旧读者：只投影统一判据，不另作操作完成判断。 */
export function textbookPendingPrecondition(row: TextbookSyndromeRow | undefined, recordText: string): TextbookRowPrecondition | undefined {
  return evaluateTextbookFormulaUse(row, recordText)?.pendingPrecondition;
}

/** 兼容旧读者：M04 提示词的治法、组成和加减均来自同一次用方判定。 */
export function textbookTreatmentRow(row: TextbookSyndromeRow | undefined, recordText: string, barredHerb?: (herb: string) => boolean, formulaNames?: readonly string[]): TextbookSyndromeRow | undefined {
  return evaluateTextbookFormulaUse(row, recordText, { barredHerb, formulaNames })?.row;
}

/** 这个名字是教材的一个病（节名）。 */
export function isTextbookDiseaseName(name: string): boolean {
  const wanted = compact(name);
  return DISEASES.some((disease) => [disease.disease, ...disease.aliases].map(compact).includes(wanted));
}

/** 证名（去掉「证」字比）在教材证型表里的行，不限病。 */
export function textbookRowsNamed(syndromeName: string): TextbookSyndromeRow[] {
  const wanted = compact(syndromeName).replace(/证$/u, "");
  if (wanted.length < 2) return [];
  return DISEASES.flatMap((disease) => disease.rows.filter((row) => compact(row.syndromeName).replace(/证$/u, "") === wanted));
}

export function textbookTableStats(): { diseases: number; rows: number } {
  return { diseases: DISEASES.length, rows: ROW_BY_ID.size };
}

/**
 * 教材没有给已定证型列加减药味时，模型按本证常见的兼症变化写的条件式加减是否合格（「若咳嗽较甚，痰稀色白」）。
 *
 * 2026-10-13：教材对照表里约四成外科行、两成妇科行没有可用的加减（或只写「改用某方」），这些证的处方加减栏
 * 常年是空的（合成集 153 张处方里 21 张）。竞品与甲方医生看的都是「若……，加某药若干克」这种条件式建议。
 * 放开的只是「触发条件可以是模型写的条件句」，其余边界不变：药味须在标准药材资料内、用量在药典范围内、
 * 不与方中药味相反、不与本例已定治法方向相悖（这一类不豁免方向核对）。
 * 仍不接受的写法：不以「若」开头；说的是流程或泛指而不是具体症状（复诊时、症状变化时、必要时、效果不佳、需要时…）。
 * 第三十三轮起教材该证有加减时也走这条路：此前只认教材条件与已记录表现，「若腰膝酸软→枸杞子」这类合理的行 155 份处方里被丢 39 行，
 * 又要靠条目够不够两条来回放开（textbookThin）。模型自写的行不豁免方向核对，并在交付前过一次跨厂商核对（m04-modification-fit）。
 */
export function conditionalModificationWithoutTextbook(trigger: string): boolean {
  return modelConditionalTriggerShape(trigger);
}

/**
 * 模型写的条件句本身是否合格：说的是「若 + 具体症状」。
 * 不合格的三种（2026-10-31，甲方 10.29 测评「肺卫不固，无阴虚之象，随症加减考虑加用麦冬」）：流程与泛指；另立一个证候（「若兼有阴虚」）——
 * 兼证由辨证阶段按判据定，加减不能绕过去补一个；写舌象脉象（「而见舌红、脉细数」）——舌脉是本次已记录或未记录的事实，不是将来可能出现的症状。
 * 教材条件不走这里：教材写的是证候变化，由教材负责。
 */
export function conditionWithoutTonguePulseClauses(trigger: string): string {
  if (!/^若/u.test(trigger) || !/[舌苔脉]/u.test(trigger)) return trigger;
  const clauses = trigger.replace(/^若/u, "").split(/[，,、；;]/u).map((clause) => clause.trim()).filter(Boolean);
  const kept = clauses.filter((clause) => !/[舌苔脉]/u.test(clause));
  return kept.length > 0 && kept.length < clauses.length ? `若${kept.join("、")}` : trigger;
}

export function modelConditionalTriggerShape(trigger: string): boolean {
  const text = (typeof trigger === "string" ? trigger : "").normalize("NFKC").trim().replace(/[。；;，,\s]+$/u, "");
  if (!/^若/u.test(text)) return false;
  const condition = text.replace(/^若(?:兼见|兼有|见|兼|伴有?|出现)?/u, "");
  if (condition.length < 2 || condition.length > 28) return false;
  if (/[舌苔脉]/u.test(condition)) return false;
  // 只认虚损要素的构词（气虚、血亏、阴不足、津已伤），寒热症状（恶寒甚、口渴多饮）照常是症状。
  if (/[气血阴阳津精](?:[虚亏]|不足|已伤)/u.test(condition)) return false;
  // 条件必须说的是症状本身：流程、泛指、涉及人或检查的说法都不算。
  return !/复诊|接诊|核实|症状|病情|诸症|上述|必要|酌情|未缓解|无效|效果|出现时|加重时|以后|日后|患者|医[生师]|同意|检查|化验|结果|需要/u.test(condition);
}

/**
 * 加减行的触发条件是否就是已定证型在教材里的某条加减（「若恶寒甚，可加麻黄、桂枝」）。
 * 给了药名时还要求该药在这条加减的药味里。对上时返回教材原句与出处，供开方阶段写入依据。
 * 教材条件是「可预见的变化」，不要求病历里已经出现；这是它与「逐字引用已记录表现」并列的第二种合格触发。
 */
/**
 * 条件里写的舌象、脉象与本次已记录的相反（2026-10-31，甲方 10.29 测评：肺卫不固证舌淡、脉细弱，教材「若兼有阴虚，而见舌红、脉细数，加麦冬、五味子」）。
 * 舌脉是这次已经看过的，不是将来可能出现的症状；教材的这条说的是另一种情形。舌色（淡/红/绛/紫暗）、苔色（白/黄/灰黑）、脉率（数/迟）是封闭的几个维度，
 * 两边都写了同一维度且取值不同才算相反；只有一边写了不算。
 */
const RECORD_TONGUE = /舌(?:质|象|体)?[：:]?\s*([^，,。；;、\n苔]{1,5})/u;
const RECORD_COATING = /苔(?:质|色)?[：:]?\s*([^，,。；;、\n]{1,5})/u;
const RECORD_PULSE = /(?<![静动经血通督任冲带络生赤])脉(?:象)?[：:]?\s*([^。；;\n]{1,8})/u;
const tongueColorOf = (value: string): string | undefined => {
  if (/淡红/u.test(value)) return "淡红";
  if (/绛/u.test(value)) return "绛";
  if (/[紫暗黯]/u.test(value)) return "紫暗";
  if (/红/u.test(value)) return "红";
  if (/淡/u.test(value)) return "淡";
  return undefined;
};
const coatingColorOf = (value: string): string | undefined => (/黄/u.test(value) ? "黄" : /[灰黑]/u.test(value) ? "灰黑" : /白/u.test(value) ? "白" : undefined);
const pulseRateOf = (value: string): string | undefined => (/数/u.test(value) ? "数" : /[迟缓]/u.test(value) ? "迟" : undefined);
export function modificationConditionTonguePulseConflict(trigger: string, recordText: string): boolean {
  const conflict = (pattern: RegExp, read: (value: string) => string | undefined) => {
    // 取第一处读得出取值的（「舌痛。舌淡苔白」的「舌痛」读不出舌色，不能挡住后面的「舌淡」）。
    const firstValue = (text: string) => [...text.matchAll(new RegExp(pattern.source, "gu"))].map((match) => read(match[1])).find(Boolean);
    const [left, right] = [firstValue(trigger), firstValue(recordText)];
    return Boolean(left && right && left !== right);
  };
  if (conflict(RECORD_TONGUE, tongueColorOf) || conflict(RECORD_COATING, coatingColorOf)) return true;
  // 脉率：条件写了数/迟，已记录的脉象有脉而没有这个率（脉细弱之于脉细数）。
  const conditionPulse = trigger.match(RECORD_PULSE)?.[1];
  const recordPulse = recordText.match(RECORD_PULSE)?.[1];
  if (conditionPulse && recordPulse && pulseRateOf(conditionPulse) && pulseRateOf(conditionPulse) !== pulseRateOf(recordPulse)) return true;
  // 脉形、力度、浮沉（第三十八轮：甲方 11.05 病历8 脉洪数，教材条件「若阴伤较甚…脉细数」——至数相同，洪与细相反）：与脉象单选题同一张相反表。
  // 只比脉形这一对（洪大 / 细微）：力度、浮沉两对在急变条件（「脉微欲绝」的喘脱、厥脱行）上会把整组危象加减都判成相反，那些行该由「与本例无关」去判。
  if (conditionPulse && recordPulse && pulseShapeOpposed(conditionPulse, recordPulse)) return true;
  // 苔量：条件说少苔/无苔/剥苔，病历的苔写着颜色或厚腻（苔黄燥、苔白厚）；或反过来条件说厚腻、病历是少苔无苔（同一病历8：苔黄燥对「舌红苔少」）。
  const conditionCoating = coatingAmountOf(trigger);
  const recordCoating = coatingAmountOf(recordText);
  if (conditionCoating && recordCoating && conditionCoating !== recordCoating) return true;
  return false;
}

const PULSE_SHAPE_BROAD = /洪|大/u;
const PULSE_SHAPE_THIN = /细|微/u;
function pulseShapeOpposed(left: string, right: string): boolean {
  const side = (value: string) => {
    const broad = PULSE_SHAPE_BROAD.test(value) && !/大便|大小/u.test(value);
    const thin = PULSE_SHAPE_THIN.test(value);
    return broad === thin ? undefined : broad ? "broad" : "thin";
  };
  const [a, b] = [side(left.split(/[，,]/u)[0]), side(right.split(/[，,]/u)[0])];
  return Boolean(a && b && a !== b);
}

/** 苔量两端（有限闭集）：scanty = 少苔/苔少/无苔/剥苔/光剥/镜面舌；present = 苔带颜色或厚、腻。都没写或两端都沾时为 undefined。 */
function coatingAmountOf(text: string): "scanty" | "present" | undefined {
  const value = String(text || "");
  const scanty = /少苔|苔少(?!津)|无苔|苔剥|剥苔|光剥|镜面/u.test(value);
  const present = /苔[^，,。；;、\n]{0,3}(?:白|黄|灰|黑|厚|腻)/u.test(value);
  return scanty === present ? undefined : scanty ? "scanty" : "present";
}

/**
 * 证名不在教材表里、但这张方在：同方在教材里的加减就是这张方的加减（2026-10-31，甲方 10.29 测评：心脾气血两虚证用归脾汤，查不到行，
 * 模型自己写「若心慌较重，加白芍、当归」；教材不寐·心脾两虚证的归脾汤写的是「偏血虚者，加熟地黄、芍药、阿胶」）。
 * 同病优先，其次任一病；只取确实列了加减的行。
 */
const FORMULA_DOSAGE_FORM = /(?:汤|丸|散|饮|丹|膏|颗粒|胶囊|口服液|片)$/u;
const formulaBaseName = (name: string) => compact(name).replace(FORMULA_DOSAGE_FORM, "");
/** 证名去掉「证」字后共有的字数：借别的病的行时，至少要说的是同一类证。 */
function syndromeCharOverlap(left: string, right: string): number {
  const other = new Set(compact(right).replace(/证$/u, ""));
  return new Set([...compact(left).replace(/证$/u, "")].filter((char) => other.has(char))).size;
}
export function textbookRowForFormula(diseaseName: string, formulaNames: readonly string[], syndromeName = "", options: { sameDiseaseOnly?: boolean } = {}): TextbookSyndromeRow | undefined {
  const names = new Set(formulaNames.map((name) => formulaBaseName(String(name || ""))).filter((name) => name.length >= 2));
  if (names.size === 0) return undefined;
  const usable = (row: TextbookSyndromeRow) => row.modifications.length > 0 && row.formulas.some((name) => names.has(formulaBaseName(name)));
  for (const disease of diseasesNamed(diseaseName)) {
    const hit = disease.rows.find(usable);
    if (hit) return hit;
  }
  if (options.sameDiseaseOnly) return undefined;
  // 别的病的行（第三十三轮：外感高热借了烧伤·火毒伤津证、消渴借了肺胀·阳虚水泛证的加减）：证要说的是同一类，至少共有两个字；取共有字最多的。
  // 只借内科或本科的（第三十三轮：成人痹证借了儿科硬肿症的「若硬肿甚」）。
  const ownDepartment = diseasesNamed(diseaseName)[0]?.department;
  let best: TextbookSyndromeRow | undefined;
  let bestOverlap = 1;
  for (const disease of DISEASES) {
    if (disease.department !== "内科" && disease.department !== ownDepartment) continue;
    for (const row of disease.rows) {
      if (!usable(row)) continue;
      const overlap = syndromeCharOverlap(syndromeName, row.syndromeName);
      if (overlap > bestOverlap) { best = row; bestOverlap = overlap; }
    }
  }
  return best;
}

/** 无本证加减条目时，用同方教材行；编译、D1 来源和成方核对共用。 */
export function textbookRowForModifications(diseaseName: string, syndromeName: string, formulaNames: readonly string[] = []): TextbookSyndromeRow | undefined {
  const matched = textbookRowForSyndrome(diseaseName, syndromeName);
  return matched?.modifications.length ? matched : textbookRowForFormula(diseaseName, formulaNames, syndromeName);
}

export function textbookModificationMatch(
  diseaseName: string,
  syndromeName: string,
  trigger: string,
  herbName?: string,
  /** 同一味药的判定（2026-10-31）：教材写「乌贼骨」，编译时药名已归一成「海螵蛸」，只比字面就认不出这条教材加减，整行被判「触发条件不能回溯」。 */
  sameHerb?: (textbookName: string, herbName: string) => boolean,
  /** 证名查不到教材行时，用这张方在教材里的行（textbookRowForFormula）。 */
  formulaNames: readonly string[] = [],
): { book: string; disease: string; syndromeName: string; condition: string; raw: string; herbs: readonly string[]; crossDisease: boolean; evidence?: unknown[] } | undefined {
  const row = textbookRowForModifications(diseaseName, syndromeName, formulaNames);
  if (!row) return undefined;
  const crossDisease = !diseasesNamed(diseaseName).some((disease) => disease.rows.includes(row));
  const wanted = compact(trigger).replace(/^(?:若|如|如果|兼见|兼有|兼|见|伴有?|出现)/, "").replace(/(?:者|时)$/, "");
  if (wanted.length < 2) return undefined;
  const herb = herbName ? compact(herbName) : "";
  for (const item of row.modifications) {
    const condition = compact(item.condition).replace(/^(?:若|如|兼见|兼有|兼|见|伴有?)/, "").replace(/(?:者|时)$/, "");
    if (condition.length < 2) continue;
    const grams = bigrams(condition.length <= wanted.length ? condition : wanted);
    const longer = condition.length <= wanted.length ? wanted : condition;
    const overlap = grams.length > 0 ? grams.filter((gram) => longer.includes(gram)).length / grams.length : 0;
    if (!(condition === wanted || condition.includes(wanted) || wanted.includes(condition) || overlap >= 0.6)) continue;
    // 判同一味药有 sameHerb 就只用它（附子不是白附子）；没给时才退回字面包含。
    if (herb && !item.herbs.some((name) => {
      const candidate = compact(name);
      return candidate === herb || (sameHerb ? sameHerb(name, herbName as string) : candidate.includes(herb) || herb.includes(candidate));
    })) continue;
    return { book: row.book, disease: row.disease, syndromeName: row.syndromeName, condition: item.condition, raw: item.raw, herbs: item.herbs, crossDisease, evidence: row.evidence };
  }
  return undefined;
}

/** 教材证型行的出处写法（证据标签与出处核验共用这一种）：《中医内科学》心悸·心虚胆怯证。 */
/**
 * 只有网页转录依据（没有本机教材语料行号）的补充行（第四十八轮 G3：喉瘖、耳胀的几型取自健康网站转载的教材文字）：
 * 用于选病、选证和加减候选，但不作「《书》病·证」出处——网页上的「诊疗资料」不是书名，印成出处甲方会读成编造的书。
 */
export function textbookRowCitable(row: Pick<TextbookSyndromeRow, "evidence">): boolean {
  const kinds = (Array.isArray(row.evidence) ? row.evidence : []).map((item) => item && typeof item === "object" ? String((item as { kind?: unknown }).kind || "") : "");
  return !(kinds.length > 0 && kinds.every((kind) => kind === "web"));
}

export function textbookRowProvenance(row: Pick<TextbookSyndromeRow, "book" | "disease" | "syndromeName">): string {
  return `《${row.book}》${row.disease}·${row.syndromeName}`;
}

/**
 * 服务端写的教材出处是否属实（2026-10-22 第十五轮）：书名、病名、证名逐字是表里的一行；带「加减：」的，那条加减原文逐字在这一行里。
 * 证据清洗（evidence-source-validation）此前不认教材表，把编译器写的教材加减出处一律降成「证据不足」并清空——
 * 已存 567 条加减里 499 条如此，与接口文档 V2.35「evidence.source 写教材出处」相反。
 */
export function textbookProvenanceVerified(source: string): boolean {
  const match = source.trim().match(/^《([^》]+)》([^·《》]+)·(.+?)(?:加减：(.+))?$/u);
  if (!match) return false;
  const [, book, disease, syndromeName, raw] = match;
  return DISEASES.some((entry) => entry.rows.some((row) =>
    textbookRowCitable(row) && row.book === book && row.disease === disease && row.syndromeName === syndromeName &&
    (raw === undefined || row.modifications.some((item) => item.raw === raw))));
}

export interface TextbookDiscriminatingQuestion {
  question: string;
  reason: string;
  field: "舌象" | "脉象" | "现病史";
  optionA: string;
  optionB: string;
  syndromeA: string;
  syndromeB: string;
}

/** 症状短语里表「怎么样」的那个字（闭集）；只有部位、没有这类字的片段不是一条症状。 */
const SYMPTOM_PREDICATE = /[痛疼胀满闷痞热寒冷凉烦渴干苦黏腻汗咳喘哕呕吐泻秘溏结稀黄赤红紫暗肿痒麻重困乏倦怠眩晕悸惊怒郁梦眠寐频涩急坠酸软鸣聋燥裂瘦萎厥逆饥呆嗳呃堵塞淡清浊臭]/;

/**
 * 由教材候选确定性生成的一道辨证追问：取与本例最相近的两个证型，问一条病历尚未记录、且能把它们分开的事实。
 * 舌脉缺失时问舌脉（两个证型各自的教材舌脉）；舌脉已有时问各自独有、病历未提到的主症。
 * 两个选项都是能直接写进病历的事实句，各自对应一个证型。给不出这样一道题时返回 undefined。
 */
// 舌象题的两个选项必须互斥，单选才能写进病历（2026-10-18 验收集 B：「舌质淡，苔白」对「苔薄白」、
// 「舌质红」对「舌苔厚腻」可以同时成立）。按舌色、苔色、苔质三个维度各取一个值，至少一个维度两边都写到且不同才算互斥；
// 否则这道题改问脉象。
const TONGUE_BODY = /舌(?:质|体)?(?:尖|边)?(淡红|淡白|淡|红绛|绛|红|紫暗|青紫|紫|暗|黯)/u;
const TONGUE_COATING_COLOR = /苔[薄厚少]?(白|黄|灰|黑)|(白|黄|灰|黑)[腻厚滑燥]?苔/u;

/**
 * 苔质：先取紧跟「苔/舌」的那个字（少、剥、光、无苔、厚腻＝厚、腻、薄），没有时再看整段苔象里有没有「厚」（「苔黄厚或黄腻」）
 * 或「少苔/无苔」（「舌红少苔」）（2026-10-19：此前只认紧跟「苔」字的那个字，「苔黄厚或黄腻」与「苔薄黄」判成不互斥，
 * 模型写的舌象题也要过这条判据后，甲方病历 7 评审判合格的这道题会被误删）。
 */
const TONGUE_COATING_TEXTURE = /(?:苔|舌)(少|剥|光|无苔|厚腻|腻|薄)/u;
function tongueCoatingTexture(text: string): string | undefined {
  const direct = TONGUE_COATING_TEXTURE.exec(text)?.[1];
  if (direct) return direct === "厚腻" ? "厚" : direct;
  const coating = [...text.matchAll(/([^，,。；;、]{0,3})苔([^，,。；;、]{0,8})/gu)]
    .map((match) => `${match[1].replace(/^.*舌/u, "")}苔${match[2]}`)
    .join(" ");
  if (/少苔|无苔/u.test(coating)) return "少";
  return /苔[^ ]*厚/u.test(coating) ? "厚" : undefined;
}

function tongueDimensionValues(text: string): (string | undefined)[] {
  const color = TONGUE_COATING_COLOR.exec(text);
  return [TONGUE_BODY.exec(text)?.[1], color?.[1] ?? color?.[2], tongueCoatingTexture(text)];
}

/**
 * 舌色里淡（淡白）与淡红单凭这一处不算互斥（2026-10-19 r1019 第四轮，Claude 评审 B-IMCS21-train-10216260#8：
 * 「舌淡嫩，边有齿痕」对「舌淡红，苔白腻」——唯一的不同是淡与淡红，齿痕舌与白腻苔又常并见，一个孩子两项都能选）。
 * 偏淡与淡红在望诊上没有硬边界，选项要靠另一个维度（苔色、苔质）或不相邻的舌色（淡对红）分开。
 * 淡红与红不在此列：「舌质红，苔厚腻」对「舌淡红，苔白」评审判合格（同轮 B-IMCS21-test-10398436#4），没有证据要收紧。
 */
const ADJACENT_TONGUE_BODY_SHADES: ReadonlyArray<ReadonlySet<string>> = [new Set(["淡", "淡红"]), new Set(["淡白", "淡红"])];

export function tongueOptionsMutuallyExclusive(a: string, b: string): boolean {
  const left = tongueDimensionValues(a);
  const right = tongueDimensionValues(b);
  return left.some((value, index) => {
    const other = right[index];
    if (value === undefined || other === undefined || value === other) return false;
    if (index === 0 && ADJACENT_TONGUE_BODY_SHADES.some((pair) => pair.has(value) && pair.has(other))) return false;
    // 厚腻与腻都是腻苔，不算相反。
    return !(index === 2 && new Set([value, other]).has("厚") && new Set([value, other]).has("腻"));
  });
}

/**
 * 脉象选项的互斥判据（2026-10-19，r1019 验收集 B）；与上面的舌象判据并列，教材脉象题与 M02 舌脉拆题共用。
 *
 * 单选题的两个选项要能各自直接写进病历、且不能同时成立。舌象早有这条判据（
 * tongueOptionsMutuallyExclusive：舌色、苔色、苔质三个维度上至少一处两边都写到且不同）；脉象一直只比「字面不同」，
 * 于是教材脉象题出过「脉细数，指纹紫滞」对「脉数，指纹紫滞」（一个是另一个的子集）、「脉浮或浮紧」对「脉濡数或滑」
 *（选项里用「或」并列两种脉象，选了也写不进病历），独立评审三次判不合格。
 *
 * 判法（有限闭集，冻结令允许的确定性例外）：先去掉小儿指纹那一小句（指纹是另一项诊察，不与脉象同题）；
 * 任一选项里有「或」就不算；然后按四对相反的脉象类别比——位置（浮类 / 沉类）、至数（数类 / 迟缓类）、
 * 力度（有力类 / 无力类）、脉形（洪大 / 细微）、流利度（滑 / 涩）——两边各落在一对的不同端时互斥。
 * 「弦」「紧」这类可与多数脉并见的不参与判定：「脉弦紧」对「脉弦」不互斥。
 */
const PULSE_OPPOSITES: ReadonlyArray<readonly [RegExp, RegExp]> = [
  [/浮|濡|芤|革|散/u, /沉|伏|牢|弱/u],
  [/数|疾|促/u, /迟|缓|结/u],
  [/有力|实|洪|滑|紧/u, /无力|虚|弱|微|细|濡/u],
  [/洪|大/u, /细|微/u],
  [/滑/u, /涩/u],
];

/** 去掉小儿指纹那一小句（「脉细数，指纹紫滞」→「脉细数」）。 */
export function withoutFingerVeinClause(text: string): string {
  return text
    .split(/[，,；;、]/u)
    .filter((part) => !/指纹/u.test(part))
    .join("，")
    .replace(/[，,；;、\s]+$/u, "")
    .trim();
}

function pulseQualities(text: string): string {
  const at = text.indexOf("脉");
  return at >= 0 ? text.slice(at + 1).replace(/象|[，,；;、。\s]/gu, "") : "";
}

export function pulseOptionsMutuallyExclusive(a: string, b: string): boolean {
  const left = withoutFingerVeinClause(a);
  const right = withoutFingerVeinClause(b);
  if (!left || !right || /或/u.test(left) || /或/u.test(right)) return false;
  const leftQualities = pulseQualities(left);
  const rightQualities = pulseQualities(right);
  if (!leftQualities || !rightQualities || leftQualities === rightQualities) return false;
  return PULSE_OPPOSITES.some(([one, other]) => {
    const leftOne = one.test(leftQualities);
    const leftOther = other.test(leftQualities);
    const rightOne = one.test(rightQualities);
    const rightOther = other.test(rightQualities);
    // 一边只落在一端、另一边只落在另一端才算相反；同一边两端都有（「濡」既浮又无力）时不据这一对判。
    return (leftOne && !leftOther && rightOther && !rightOne) || (leftOther && !leftOne && rightOne && !rightOther);
  });
}

export function textbookDiscriminatingQuestion(input: TextbookCaseInput): TextbookDiscriminatingQuestion | undefined {
  const disease = textbookCandidatesForCase(input, { maxDiseases: 1, maxRowsPerDisease: 8 })[0];
  if (!disease || disease.rows.length < 2) return undefined;
  const [first, second] = disease.rows;
  // 第二候选与本例完全不沾边时，两个证型谈不上「分不开」，不必问。
  if (!(second.score > 0) && first.score >= 6) return undefined;
  // 理由不点证名：题目只收集可观察的事实，证候由辨证阶段定（追问理由不得预设结论）。
  const reason = "两种情况对应不同的证型，治法与选方不同。";
  // 一题只问一件事（2026-10-18 验收集 B：「舌象、脉象更接近哪一种」评审判两件事并问）：舌象没记录且两个证型的舌象不同就问舌象，
  // 否则脉象没记录且两者脉象不同就问脉象。
  const clean = (value: string) => value.replace(/[。；;]+$/g, "").trim();
  if (!compact(input.tongue || "")) {
    const a = clean(first.tongue);
    const b = clean(second.tongue);
    if (a && b && tongueOptionsMutuallyExclusive(a, b)) {
      return { question: "本例的舌象更接近下面哪一种？", reason, field: "舌象", optionA: a, optionB: b, syndromeA: first.syndromeName, syndromeB: second.syndromeName };
    }
  }
  if (!compact(input.pulse || "")) {
    // 脉象选项同样要互斥、能直接写进病历（2026-10-19，r1019 验收集 B：「脉细数，指纹紫滞」对「脉数，指纹紫滞」、
    // 「脉浮或浮紧」对「脉濡数或滑」评审判不合格）：去掉小儿指纹那一小句，带「或」的不出，相反脉类判互斥（pulseOptionsMutuallyExclusive）。
    const a = withoutFingerVeinClause(clean(first.pulse));
    const b = withoutFingerVeinClause(clean(second.pulse));
    if (a && b && pulseOptionsMutuallyExclusive(a, b)) {
      return { question: "本例的脉象更接近下面哪一种？", reason, field: "脉象", optionA: a, optionB: b, syndromeA: first.syndromeName, syndromeB: second.syndromeName };
    }
  }
  const rawNarrative = compact(`${input.chiefComplaint || ""}，${input.presentHistory || ""}`);
  const unrecorded = (row: TextbookSyndromeRow, other: TextbookSyndromeRow) => {
    const otherText = compact(other.manifestations);
    return terms(row.manifestations.split(/[；;]/)[0] || "")
      .map((term) => term.replace(/^(?:甚则|甚至|或|兼见|兼|伴有?|并见|常|多)+/, ""))
      .filter((term) => {
        const needle = compact(term);
        if (needle.length < 2 || needle.length > 6 || /[舌苔脉]/.test(needle)) return false;
        // 选项必须是一条完整的症状：教材主症按顿号切开后会剩下只有部位的残片（「颜面、胸背部皮肤油腻」→「颜面」），
        // 这种残片不能当选项（合成集 S134 实测出过「伴颜面」）。
        if (!SYMPTOM_PREDICATE.test(needle)) return false;
        if (otherText.includes(needle) || rawNarrative.includes(needle)) return false;
        // 病历里已有相近说法的不再问（「不寐多梦而易惊醒」对「多梦且易惊醒」）：双字重合三分之一即算已记录。
        const grams = bigrams(needle);
        return grams.filter((gram) => rawNarrative.includes(gram) || otherText.includes(gram)).length / Math.max(1, grams.length) < 0.34;
      })
      .slice(0, 2);
  };
  const a = unrecorded(first, second);
  const b = unrecorded(second, first);
  if (a.length === 0 || b.length === 0) return undefined;
  return {
    question: "除病历已记录的表现外，目前还伴有下面哪一组情况？",
    reason,
    field: "现病史",
    optionA: `伴${a.join("、")}`,
    optionB: `伴${b.join("、")}`,
    syndromeA: first.syndromeName,
    syndromeB: second.syndromeName,
  };
}

/** 药名比较用：去掉炮制前缀与空白（生地黄=地黄；炙甘草=甘草）。只用于判断方子是不是以教材组成为主体。 */
function herbCore(name: string): string {
  return compact(name).replace(/^(?:生|炙|炒|制|酒|醋|盐|煅|焦|蜜|姜|麸炒|土炒|法|清)/u, "");
}

/** 一组药味覆盖教材行组成的比例（0–1）。教材没列组成时返回 0。 */
export function textbookCompositionCoverage(row: TextbookSyndromeRow, herbNames: readonly string[]): number {
  if (row.composition.length === 0) return 0;
  const present = new Set(herbNames.map(herbCore));
  return row.composition.filter((name) => present.has(herbCore(name))).length / row.composition.length;
}

export function textbookFormulaLabel(row: TextbookSyndromeRow): string {
  return formulaLabel(row);
}

/**
 * 教材对某个病要求鉴别的病证及其原文要点（去掉开头重复的病名，截到两句以内）。
 * 病名鉴别为空时用它补齐：内容是教材原文，不是服务端写的话。
 */
const COMPOSITE_SYNDROME_RULES = (compositeSyndromeSource as { rules: Array<{ primary: string[]; composite: string }> }).rules;
// 只索引出版物与治理表。跨病检索只用内外妇儿科及补遗，保持原来的行序和同名歧义。
// 同一行两个名称去掉词尾后相同只入桶一次，不把病历、证名输入或方名方向加入索引。
function buildSyndromeLookup() {
  const owners = new Map<string, TextbookSyndromeRow[]>();
  for (const disease of DISEASES) {
    if (!(CANDIDATE_BOOK_PRIORITY[disease.bookKey] <= 1)) continue;
    for (const row of disease.rows) {
      for (const key of new Set([syndromeCore(row.syndromeName), syndromeCore(row.syndrome)])) {
        const rows = owners.get(key);
        if (rows) rows.push(row);
        else owners.set(key, [row]);
      }
    }
  }
  const primaries = new Map<string, Set<string>>();
  for (const rule of [...COMPOSITE_SYNDROME_RULES, ...elementPromotionSource.rules]) {
    const key = syndromeCore(rule.composite);
    const matches = primaries.get(key) ?? new Set<string>();
    for (const name of rule.primary) matches.add(syndromeCore(name));
    primaries.set(key, matches);
  }
  const qualified = new Map<string, string>();
  for (const rule of elementClosureSource.qualifiedComposites) {
    const key = syndromeCore(rule.to);
    if (!qualified.has(key)) qualified.set(key, syndromeCore(rule.from));
  }
  return { owners, primaries, qualified };
}
const SYNDROME_LOOKUP = buildSyndromeLookup();
const DISEASE_SUBTYPES = (subtypeSource as { diseases: Record<string, Record<string, string[]>> }).diseases;
const SUBTYPE_ROW_NAMES = (subtypeSource as unknown as { rowNames?: Record<string, Record<string, string[]>> }).rowNames || {};
const SUBTYPE_REQUIREMENTS = (subtypeSource as unknown as { requirements?: Record<string, Record<string, string[][]>> }).requirements || {};
/** 只在同一句先写到主语时才算该型的写法（「大便…色黑发亮」，第四十七轮 new45-n03）。 */
const SUBJECT_BOUND_SUBTYPE_FORMS = (subtypeSource as { subjectBoundForms?: Record<string, unknown> }).subjectBoundForms as
  Record<string, Record<string, { forms: string[]; subjectPattern: string }>> | undefined;
/** 教材鉴别病属于哪一型的那一段（tcm-textbook-disease-subtypes.source.json differentialSections）。 */
const DIFFERENTIAL_SECTIONS = ((subtypeSource as unknown as { differentialSections?: Record<string, Record<string, string[]>> }).differentialSections) || {};
type SubtypeContrast = { differential?: string; text?: string; names: Record<string, string> };
const SUBTYPE_CONTRASTS = ((subtypeSource as unknown as { subtypeContrasts?: Record<string, SubtypeContrast[]> }).subtypeContrasts) || {};
/** 本型的教材对照型（鼻衄 → 吐血，要点取吐血段「吐血与鼻腔、口腔及咽喉出血」原文）。 */
function subtypeContrastsFor(disease: string, subtype: string | undefined): Array<{ name: string; differential?: string; text?: string }> {
  if (!subtype) return [];
  return (SUBTYPE_CONTRASTS[disease] || []).flatMap((item) => item.names[subtype] ? [{ name: item.names[subtype], differential: item.differential, text: item.text }] : []);
}
function differentialSectionsFor(disease: string, differentialName: string): string[] | undefined {
  const sections = DIFFERENTIAL_SECTIONS[disease];
  if (!sections) return undefined;
  const name = String(differentialName || "").trim();
  if (!name) return undefined;
  if (sections[name]) return sections[name];
  // 归一后的短名（温病发斑 → 温病）按教材那一项找。
  const key = Object.keys(sections).find((item) => item.startsWith(name) || name.startsWith(item));
  return key ? sections[key] : undefined;
}

/** 单写的分型名（「鼻衄」）所属的病（血证）；不是分型名返回 undefined。 */
export function subtypeParentDisease(name: string): string | undefined {
  const trimmed = String(name || "").trim();
  return Object.entries(DISEASE_SUBTYPES).find(([, groups]) => Object.prototype.hasOwnProperty.call(groups, trimmed))?.[0] || (diseaseRefinementEnabled() ? evidenceSubtypeParent(trimmed) : undefined);
}

/** 「血证（鼻衄）」→ { disease: 血证, subtype: 鼻衄 }；没写分型返回原名。 */
export function splitTextbookDiseaseSubtype(name: string): { disease: string; subtype?: string } {
  const match = String(name || "").trim().match(/^(.+?)[（(]([^）)]+)[）)]$/u);
  if (match && (DISEASE_SUBTYPES[match[1]]?.[match[2]] || (diseaseRefinementEnabled() && isEvidenceDiseaseSubtype(match[1], match[2])))) return { disease: match[1], subtype: match[2] };
  return { disease: String(name || "").trim() };
}

/**
 * 病名按本例写到具体一型（「血证」→「血证（鼻衄）」；模型单写分型名「鼻衄」时按所属的病写全）。定不了型时原样返回。
 * 交付面与补写鉴别的小任务用这同一个函数（第四十轮：补写按「血证」数鉴别，交付按「血证（鼻衄）」过滤，补写以为够了、交付时全被滤掉）。
 */
export function diseaseNameWithRecordSubtype(diseaseName: string, recordText: string): string {
  const name = String(diseaseName || "").trim();
  if (!name) return name;
  const parent = subtypeParentDisease(name);
  const split = parent ? { disease: parent, subtype: name } : splitTextbookDiseaseSubtype(name);
  const chief = diseaseRecordChief(recordText);
  const inferred = textbookDiseaseSubtype(split.disease, chief, recordText || "");
  if (recordText.trim() && diseaseRefinementEnabled() && isEvidenceDiseaseSubtype(split.disease)) {
    // 病名里写的是本病登记的教材一型（「痹证（着痹）」，证名栏的分型移入病名而来）：病历证据定不出别的型时保留（第七十轮）。
    return inferred ? `${split.disease}（${inferred}）` : split.subtype && DISEASE_SUBTYPES[split.disease]?.[split.subtype] ? name : split.disease;
  }
  const subtype = SUBTYPE_ROW_NAMES[split.disease] ? inferred : split.subtype || inferred;
  return subtype ? `${split.disease}（${subtype}）` : name;
}

/**
 * 按部位分节的病（血证）本例是哪一型（tcm-textbook-disease-subtypes.source.json）。
 * 只认肯定的提及（「无鼻衄」「否认黑便」不算）；主诉里最先写到的那一型为准，主诉没有时看现病史，再看全文，同样取最先写到的
 * （第四十一轮，r1054 回顾：此前要求全文只命中一型，病历顺带否认别的出血就放弃分型，尿血、齿衄、便血三份新病历都只交付「血证」）。
 */
export function textbookDiseaseSubtype(diseaseName: string, chiefComplaint: string, recordText = "", ageYears?: number): string | undefined {
  const base = splitTextbookDiseaseSubtype(diseaseName).disease;
  const groups = DISEASE_SUBTYPES[base];
  if (!groups) return evidenceDiseaseSubtype(base, chiefComplaint || diseaseRecordChief(recordText), recordText, ageYears);
  const record = String(recordText || "");
  const chief = String(chiefComplaint || "") || /主诉[：:]\s*([^\n]+)/u.exec(record)?.[1] || "";
  const present = /现病史[：:]\s*([^\n]+)/u.exec(record)?.[1] || "";
  const requirements = SUBTYPE_REQUIREMENTS[base];
  const eligible = requirements ? Object.fromEntries(Object.entries(groups).filter(([group]) =>
    (requirements[group] || []).every((forms) => Boolean(affirmedTextbookTerm(`${chief}。${record}`, forms))))) : groups;
  const bound = SUBJECT_BOUND_SUBTYPE_FORMS?.[splitTextbookDiseaseSubtype(diseaseName).disease];
  for (const text of [chief, present, record]) {
    const found = earliestAffirmedSubtype(text, eligible, bound, Boolean(requirements));
    if (found) return found;
  }
  // 同一个病既有教材分型（痹证：行痹、痛痹、着痹，第七十轮）又有按证据细分的一型（痹证（项痹））：分型字样认不出时照旧按证据细分。
  return evidenceDiseaseSubtype(base, chief || diseaseRecordChief(recordText), recordText, ageYears);
}

function earliestAffirmedSubtype(rawText: string, groups: Record<string, string[]>,
  bound?: Record<string, { forms: string[]; subjectPattern: string }>, currentOnly = false): string | undefined {
  const text = String(rawText || "").normalize("NFKC");
  let best: { group: string; at: number; length: number } | undefined;
  for (const [group, forms] of Object.entries(groups)) {
    const boundForms = bound?.[group];
    const subject = boundForms ? new RegExp(`(?:${boundForms.subjectPattern})[^。；;\n]*$`, "u") : undefined;
    for (const form of [...forms, ...(boundForms?.forms || [])]) {
      const subjectBound = !forms.includes(form);
      for (let at = text.indexOf(form); at >= 0; at = text.indexOf(form, at + 1)) {
        // 舌象里的瘀点、瘀斑不是皮肤紫斑。
        if (group === "紫斑" && /舌[^，,。；;]{0,3}$/u.test(text.slice(Math.max(0, at - 4), at))) continue;
        if (subjectBound && !subject?.test(text.slice(Math.max(0, text.lastIndexOf("。", at - 1) + 1), at))) continue;
        if (recordMentionPolarityAt(text, at) !== "affirmed") continue;
        if (currentOnly && clinicalEventTemporalScopeAt(text, at, form.length) !== "current") continue;
        // 既往的出血不是本次的型（「既往牙龈出血，近日鼻出血」是鼻衄）。
        const clauseStart = Math.max(...["，", ",", "。", "；", ";", "\n"].map((mark) => text.lastIndexOf(mark, at - 1))) + 1;
        if (/既往|曾(?:有|患|经|发)?|以往|往年|\d+\s*年前|多年前/u.test(text.slice(clauseStart, at))) continue;
        if (!best || at < best.at || (at === best.at && form.length > best.length)) best = { group, at, length: form.length };
        break;
      }
    }
  }
  return best?.group;
}

/**
 * 分型病（血证（鼻衄））的鉴别里，教材按分段写明属于本型的病名（经行衄血之于鼻衄）、或拿本型作对照的另一型（吐血之于鼻衄）：
 * 这些是教材原文给的可交付病名，鉴别病名归一时按教材保留（第四十轮：「吐血」「经行衄血」不合「以痛/疮/痹…收尾」的构词口子，被丢掉，鼻衄鉴别为空）。
 */
export function subtypeTextbookDifferentialName(currentDisease: string, name: string): boolean {
  const { disease: base, subtype } = splitTextbookDiseaseSubtype(currentDisease);
  const trimmed = String(name || "").trim();
  if (!subtype || !trimmed || /[与、和及]/u.test(trimmed)) return false;
  if (subtypeContrastsFor(base, subtype).some((item) => item.name === trimmed)) return true;
  const sections = DIFFERENTIAL_SECTIONS[base]?.[trimmed];
  return Boolean(sections && sections.includes(subtype));
}

/** 教材鉴别病是否讲的是本型：原文提到本型的写法就算；只提到别的型时不算；都没提到时不判（算）。 */
export function textbookDifferentialFitsSubtype(diseaseName: string, subtype: string | undefined, differentialName: string): boolean {
  const base = splitTextbookDiseaseSubtype(diseaseName).disease;
  const groups = DISEASE_SUBTYPES[base];
  if (!groups || !subtype || !groups[subtype]) return true;
  if (subtypeContrastsFor(base, subtype).some((item) => item.name === String(differentialName || "").trim())) return true;
  // 教材分段写明属哪一型的，按分段判；原文顺带提到别的型不算（温病发斑一段写了「鼻衄、齿衄」，讲的是紫斑）。
  const sections = differentialSectionsFor(base, differentialName);
  if (sections) return sections.includes(subtype);
  const entry = DISEASES.find((item) => item.disease === base);
  const text = `${differentialName}${entry?.differentialTexts?.[differentialName] || ""}`;
  if (groups[subtype].some((form) => text.includes(form))) return true;
  return !Object.entries(groups).some(([group, forms]) => group !== subtype && forms.some((form) => text.includes(form)));
}

/** 仅去目录编号；38.5℃等临床小数不能当成第38条。生成兜底与缓存投影共用。 */
export function textbookDifferentialTextWithoutNumber(value: string): string {
  return value.replace(/^\s*\d+[.．、](?!\d)\s*/u, "");
}

export function textbookDifferentialsForDisease(diseaseName: string, limit = 2, recordText?: string): Array<{ name: string; text: string; book: string }> {
  const { disease: baseName, subtype } = splitTextbookDiseaseSubtype(diseaseName);
  const wanted = compact(baseName).replace(/类病$/u, "");
  if (!wanted) return [];
  const disease = SECTION_INDEX.names.get(wanted)?.slice()
    .sort((left, right) => (CANDIDATE_BOOK_PRIORITY[left.bookKey] || 0) - (CANDIDATE_BOOK_PRIORITY[right.bookKey] || 0))[0];
  if (!disease) return [];
  // 按分段属于本型的教材鉴别病，再加教材里拿本型作对照的另一型（鼻衄 → 吐血，要点取吐血段原文；subtypeContrasts）。
  const listed = disease.differentials.filter((name) => textbookDifferentialFitsSubtype(baseName, subtype, name)).map((name) => ({ name, key: name, inline: "" }));
  const contrasts = subtypeContrastsFor(baseName, subtype)
    .filter((item) => !listed.some((entry) => entry.name === item.name) && (item.text || (item.differential && disease.differentialTexts[item.differential])))
    .map((item) => ({ name: item.name, key: item.differential || "", inline: item.text || "" }));
  return [...listed, ...contrasts].flatMap(({ name, key, inline }) => {
    if (recordText && !textbookDifferentialSharesChiefComplaint(name, recordText)) return [];
    // 病名里可能带正则元字符（「β受体…」、括注），按字面去掉段首的病名。
    const raw = textbookDifferentialTextWithoutNumber(inline || disease.differentialTexts[key] || "")
      .replace(new RegExp(`^${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*`), "").trim();
    const sentences = raw.split(/(?<=。)/).slice(0, 2).join("").trim();
    const textValue = sentences.length > 110 ? `${sentences.slice(0, 108)}…` : sentences;
    // 病名读入时也改扫描错字（「詈核」= 臖核，全书各处一致；第六十五轮回放瘰疬的鉴别列出了「詈核」）。
    return textValue.length >= 8 ? [{ name: fixTextbookOcr(name), text: fixTextbookOcr(textValue), book: disease.book }] : [];
  }).slice(0, limit);
}

function charJaccard(left: string, right: string): number {
  const a = new Set(compact(left).replace(/[证型]/g, ""));
  const b = new Set(compact(right).replace(/[证型]/g, ""));
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const ch of a) if (b.has(ch)) shared += 1;
  return shared / (a.size + b.size - shared);
}

/**
 * 病名对上了教材、证名却不是教材写法（「肾阳不足证」对教材的「命门火衰证」，「瘀血停胃证」对「瘀血停滞证」）时，
 * 在这个病的各证型里找最接近的一行：证名用字、治法用字、以及模型自己摘录的病历依据与该行主症的重合，三者合计。
 * 第一名要够高、且明显高于第二名才认——认不准就不改，保留模型写的证名。
 * 合成测试集实测：病名对而证名不是教材写法的约占一成，多数是这种近义写法。
 */
/** 证名里表示病性的字（有限闭集）：寒热、痰湿瘀、燥毒、虚实所在的阴阳气血、食积水饮。 */
const TEXTBOOK_NATURE_WORDS = /寒|热|火|湿|痰|瘀|燥|毒|虚|亏|不足|衰|阴|阳|血|食|饮|风/g;
/** 证名里不写病性字、意思里带着病性的写法（有限闭集）：读病性时把它带着的病性字补上。 */
const IMPLIED_SYNDROME_NATURE: ReadonlyArray<readonly [RegExp, string]> = [[/心肾不交/u, "阴虚火"], [/不固/u, "虚"]];
function syndromeNatureText(name: string): string {
  return IMPLIED_SYNDROME_NATURE.reduce((text, [pattern, nature]) => pattern.test(name) ? `${text}${nature}` : text, name);
}
/** 证名里表示病位的脏腑字（有限闭集）。 */
const TEXTBOOK_ORGAN_WORDS = /心|肝|脾|肺|肾|胃|胆|肠|膀胱/g;

export function textbookNearestRow(
  diseaseName: string,
  syndromeName: string,
  method: string,
  evidenceText: string,
  /** 模型自己写的病位（locationDifferentiation.items）。给了时，只有其中也写到的脏腑才算「模型写的病位」。 */
  modelLocations: readonly string[] = [],
): TextbookSyndromeRow | undefined {
  if (compact(syndromeName).length < 2) return undefined;
  const section = diseasesNamed(diseaseName)[0];
  if (!section || section.rows.length === 0) return undefined;
  const rawEvidence = compact(evidenceText);
  const affirmedEvidence = compact(affirmedClinicalSourceClauses(evidenceText).join("，")) || rawEvidence;
  const tonguePulse = rawEvidence.replace(/舌苔/g, "苔");
  const scored = section.rows.map((row) => ({ row, score: rowScore(row, affirmedEvidence, rawEvidence, tonguePulse) }));
  const top = Math.max(...scored.map((item) => item.score), 0);
  // 改名只做同义写法的归一，不替模型新下病性（2026-10-14）。两种情形不得改成带有模型自己没写的病性字的一行：
  //  · 模型的证名与治法里一个病性字都没有——它有意写了中性证名（只记录「腰部疼痛2周」，写「经络不通证」、通络止痛），
  //    教材「湿热腰痛」的主症「腰部疼痛…」只是复述了主诉，不能据此改成湿热再带出清热利湿与四妙丸；
  //  · 病历与哪一行的主症都对不上，改名只凭字面相近。
  const modelWords = `${syndromeNatureText(syndromeName)}${method}`;
  const modelNatureWords = modelWords.match(TEXTBOOK_NATURE_WORDS) || [];
  // 证名不写病性字、意思里却带着病性的（心肾不交＝阴虚火旺，「…不固」＝虚）按带着的病性看（第二十四轮甲方 api-f076：模型有意写了
  // 中性的「心神不宁证」并在依据里说明虚实未定，被改成「心肾不交证」后治法锚成「滋阴降火」、治则推成「虚则补之」，与依据自相矛盾）。
  // 寒、热、虚是定性的判断，模型的证名与治法都没写这一类时，字面再近、主症再像也不替它下（第三十五轮甲方病历：「风邪外袭证，疏风散邪」，依据写着
  //「寒热属性暂不能定」，改成风寒束表证后治法成了辛温解表；「心神不宁证，宁心安神，养血调肝」改成心肾不交证，治法成了滋阴降火）。
  const decidedNatureClass = (word: string) => /^(?:虚|亏|不足|衰)$/u.test(word) ? "虚" : /^(?:热|火)$/u.test(word) ? "热" : word === "寒" ? "寒" : undefined;
  const modelDecidedClasses = new Set(modelNatureWords.map(decidedNatureClass));
  const addsNature = (row: TextbookSyndromeRow) => {
    const added = (syndromeNatureText(row.syndromeName).replace(/火衰/gu, "阳衰").match(TEXTBOOK_NATURE_WORDS) || []).filter((word) => !modelWords.includes(word));
    if (added.some((word) => decidedNatureClass(word) && !modelDecidedClasses.has(decidedNatureClass(word)))) return true;
    return (top === 0 || modelNatureWords.length === 0) && added.length > 0;
  };
  // 也不得丢掉模型写的病位（2026-10-17，甲方标准病历 5）：模型写「肺脾两虚证」，教材虚劳只有单脏的「肺气虚证」
  //「脾气虚证」，按字面相近改成「肺气虚证」后，辨证依据成了「两脏各有成组表现，故为肺气虚证」，治法也跟着锚成「补益肺气」。
  // 两脏合称不是单脏证型的同义写法。只在教材这一行自己写了脏腑、却缺模型写的某一脏时否决；
  // 不写脏腑的行（「气血亏虚证」）照旧可以认。模型的病位栏只写了其中一脏时（证名「肝肾阴虚」、病位只有「肾」），
  // 多写的那一脏没有它自己的定位，改成单脏写法照旧。
  const locatedOrgans = new Set(modelLocations.flatMap((item) => compact(item).match(TEXTBOOK_ORGAN_WORDS) || []));
  const modelOrgans = new Set((compact(syndromeName).match(TEXTBOOK_ORGAN_WORDS) || [])
    .filter((organ) => modelLocations.length === 0 || locatedOrgans.has(organ)));
  const dropsOrgan = (row: TextbookSyndromeRow) => {
    const rowOrgans = new Set(compact(row.syndromeName).match(TEXTBOOK_ORGAN_WORDS) || []);
    // 两个脏腑的合称不能改成一个不写脏腑的行（肝肾阴虚证 → 阴虚火旺证、心脾两虚证 → 气血两虚证）：脏腑是合称的一半（2026-10-19，第九轮 WP9-C）。
    if (rowOrgans.size === 0) return modelOrgans.size >= 2;
    return [...modelOrgans].some((organ) => !rowOrgans.has(organ));
  };
  // 也不替模型多下一个脏腑（第三十五轮 C093：「中焦气滞证」，病位写脾胃，改成肝郁气滞证后治法锚成疏肝解郁，病历没有肝郁的依据）。模型没写病位时不判。
  const modelOrganWords = new Set(compact(`${syndromeName}${modelLocations.join("")}`).match(TEXTBOOK_ORGAN_WORDS) || []);
  const addsOrgan = (row: TextbookSyndromeRow) => modelLocations.length > 0 &&
    (compact(row.syndromeName).match(TEXTBOOK_ORGAN_WORDS) || []).some((organ) => !modelOrganWords.has(organ));
  // 病性因素同理（2026-10-19）：模型写「气虚血瘀证」「阴虚阳亢证」，改成教材单因素的「血瘀…」「肝阳上亢证」就丢了一个因素，
  // 不是同义写法——≥300 条验收里评审最常判的就是「遗漏气虚/阴虚」。虚/亏/不足/衰、火/热各算一类，不因写法不同否决。
  // 「命门火衰」即肾阳衰，按「阳 + 虚」算（肾阳不足证 → 命门火衰证 是同义归一）。
  const natureClass = (word: string) => /^(?:虚|亏|不足|衰)$/u.test(word) ? "虚" : word === "火" ? "热" : word;
  // 气与郁滞也是证名里的因素，TEXTBOOK_NATURE_WORDS 没收它们：「气滞血瘀证」归一成「血瘀证」、「气阴两虚证」归一成「阴虚火旺证」、
  //「气血两虚证」归一成「血虚证」时，丢了一个因素却不被否决（2026-10-19 第九轮 WP9-C：对每个教材病 × 12 个复合证名扫描，改名 504 例，
  // 其中丢「气」或「郁滞」的见 test-r1021-compound）。「气」只在气虚/气滞/气阴/气血/气不足这些构词里算（肝气郁结、中气、元气不算）；
  //「阳气虚衰」就是阳虚，不另算气。
  const natureClassesOf = (name: string) => {
    const text = compact(name).replace(/火衰/gu, "阳衰").replace(/阳气(?=虚|衰|不足|亏)/gu, "阳");
    const classes = new Set((text.match(TEXTBOOK_NATURE_WORDS) || []).map(natureClass));
    if (/气(?=虚|滞|阴|血|衰|亏|不足)/u.test(text)) classes.add("气");
    if (/郁|滞|气犯|不和|肝旺/u.test(text)) classes.add("郁滞");
    return classes;
  };
  const modelNatureClasses = natureClassesOf(syndromeName);
  const dropsNature = (row: TextbookSyndromeRow) => {
    const rowClasses = natureClassesOf(row.syndromeName);
    return [...modelNatureClasses].some((word) => !rowClasses.has(word));
  };
  const ranked = scored
    .map(({ row, score }) => ({
      row,
      combined: 2 * charJaccard(syndromeName, row.syndromeName) + 1.5 * (method ? charJaccard(method, row.therapy) : 0) + (top > 0 ? score / top : 0),
    }))
    .sort((left, right) => right.combined - left.combined || left.row.id.localeCompare(right.row.id));
  const [first, second] = ranked;
  if (!first || first.combined < 1.3) return undefined;
  if (second && first.combined - second.combined < 0.2) return undefined;
  // 只否决胜出的那一行，不先把行剔掉再排：剔掉竞争者会让原本「认不准」的近似行变成明显第一。
  if (addsNature(first.row) || dropsOrgan(first.row) || dropsNature(first.row) || addsOrgan(first.row)) return undefined;
  return first.row;
}

/**
 * 教材治法里针对具体症状的项（止血、安神、开窍、止痒…）与它需要的病历表现（2026-10-19，Claude 评审验收主集 M 的治则治法栏）。
 *
 * 辨证锚定用教材这一证的治法原文（tcm-formula-provenance withDeterministicFormulaReferences）。教材的治法是按这一证的典型表现写的：
 * 内痔·湿热下注证「清热利湿止血」（典型表现便血色鲜）、乳岩·气血两亏证「补益气血，宁心安神」、厥证·实证「开窍，顺气，解郁」。
 * 本例病历没有这些表现、甚至明确否认时（「无便血」「神志清楚」「无痛痒感」），照抄进治法栏就与病历相矛盾——评审 360 份里
 * 判不通过的这一类有十余例。这里逐项核对：一项治法里的对症字样，病历肯定记录了对应表现（或已定的病本身就以它为主症）才保留。
 *
 * 表是有限闭集：只收「止X / 安神 / 开窍…」这类以缓解某个症状为目的的字样，与教材全表 2,495 行里实际出现过的写法逐一对过。
 * 病性、病机类治法（清热利湿、活血化瘀、健脾和胃、平肝潜阳…）不在此列——它们由证型决定，不由单个症状决定。
 * 症状写法先取安全层同义组（POSITIVE_FACT_EQUIVALENT_GROUPS，阳性方向展开），再补中医病历常见写法；有无记录用极性层的分句判据
 *（clinicalClausePolarity，见 therapyWithoutUnsupportedSymptomItems 里为什么不沿用顿号继承），并逐个排除分句内的局部否认
 *（「双下肢无浮肿」「白睛无黄染」整句会被判成肯定）。
 */
type SymptomDirectedTherapyGoal = {
  /** 治法项里的对症字样。 */
  goals: readonly string[];
  /** 病历肯定记录其一即算有这一表现。 */
  terms: readonly string[];
  /** 已定病名（或证名）含其一时，这一表现就是本病的主症，照保留。 */
  diseases: readonly string[];
  /** 这几本教材里同一字样另有所指：眼科「宁神开窍」「开窍」说的是目窍，不是神志。 */
  exemptBooks?: readonly string[];
  /** 已签名病位或证名写到其一时保留（心脾同治这类按脏腑立的项）。 */
  organs?: readonly string[];
};

let symptomDirectedTherapyGoals: readonly SymptomDirectedTherapyGoal[] | undefined;
function therapyGoalTable(): readonly SymptomDirectedTherapyGoal[] {
  if (symptomDirectedTherapyGoals) return symptomDirectedTherapyGoals;
  const groupOf = (member: string): readonly string[] => POSITIVE_FACT_EQUIVALENT_GROUPS.find((group) => group.includes(member)) || [member];
  const spirit = [
    ...groupOf("失眠"), ...groupOf("早醒"), ...groupOf("心悸"),
    "少寐", "寐少", "寐欠安", "寐不安", "夜寐不安", "难寐", "睡眠不佳", "眠浅", "寐浅", "夜不能寐", "梦",
    "怔忡", "惊", "胆怯", "心烦", "烦躁", "心神不宁", "焦虑", "恍惚", "哭闹", "啼哭", "健忘",
  ];
  symptomDirectedTherapyGoals = [
    {
      goals: ["止血", "摄血", "止崩", "止衄", "宁血"],
      terms: [...groupOf("出血"), ...groupOf("便血"), ...groupOf("呕血"), ...groupOf("黑便"), ...groupOf("咯血"),
        "尿血", "血尿", "衄", "崩漏", "血崩", "漏下", "月经量多", "经量多", "经量增多", "经血量多", "经期延长",
        "阴道流血", "见红", "带血", "滴血", "射血", "下血", "血丝", "夹血", "血块", "尿色红", "尿色暗红", "尿色鲜红", "积血", "紫癜", "皮下出血"],
      diseases: ["血证", "便血", "尿血", "吐血", "呕血", "咳血", "咯血", "衄", "崩漏", "月经先期", "月经过多", "经期延长", "经间期出血",
        "胎漏", "恶露不绝", "紫癜", "葡萄疫", "血淋", "血精", "脐血", "异位妊娠", "血溢", "血胸", "妄行"],
    },
    {
      goals: ["安神", "宁神", "宁心", "定志", "定悸", "镇心", "镇惊", "定惊", "除烦", "宁志"],
      terms: spirit,
      diseases: ["心悸", "不寐", "痴呆", "癫", "狂", "痫", "郁证", "夜啼", "多动", "惊风", "情志", "绝经前后诸证", "脏躁", "百合病"],
    },
    {
      goals: ["开窍", "醒神", "醒脑"],
      terms: [...groupOf("意识改变"), "神昏", "昏迷", "昏倒", "昏仆", "昏厥", "晕厥", "晕倒", "不省人事", "意识丧失", "嗜睡", "昏睡",
        "谵语", "谵妄", "呼之不应", "神识", "昏蒙", "神志恍惚", "神情淡漠", "表情淡漠"],
      diseases: ["痴呆", "呆病", "癫", "狂", "痫", "五迟", "多寐"],
      exemptBooks: ["yanke"],
    },
    {
      goals: ["益智"],
      terms: ["智力", "智能", "反应迟钝", "记忆力", "健忘", "呆", "不会说话", "语言发育", "发育迟缓"],
      diseases: ["痴呆", "呆病", "五迟", "五软"],
    },
    { goals: ["止痒"], terms: [...groupOf("瘙痒")], diseases: ["瘾疹", "风瘙痒", "痒风", "湿疮", "湿疹", "牛皮癣", "阴痒", "目痒"] },
    { goals: ["止咳", "镇咳", "止嗽", "宁嗽"], terms: ["咳", "嗽"], diseases: ["咳", "嗽"] },
    {
      goals: ["平喘", "定喘"],
      terms: [...groupOf("呼吸困难"), "喘", "哮", "气急", "呼吸急促", "憋气", "气憋", "不能平卧", "不得平卧"],
      diseases: ["喘", "哮", "肺胀"],
    },
    { goals: ["止呕", "止吐"], terms: [...groupOf("恶心"), ...groupOf("呕吐"), "呕", "泛恶", "欲吐"], diseases: ["呕吐", "恶阻"] },
    { goals: ["止呃", "止哕"], terms: ["呃", "哕", "打嗝"], diseases: ["呃逆"] },
    { goals: ["止泻", "涩肠", "止利", "止痢"], terms: [...groupOf("腹泻"), "泻", "泄", "溏", "下利", "痢", "不成形"], diseases: ["泄泻", "痢"] },
    {
      goals: ["通便", "润肠", "润下", "通下"],
      terms: [...groupOf("便秘"), "秘结", "干结", "大便干", "便干", "排便费力", "排出困难", "排出费力", "排出不畅", "大便不通", "燥结", "数日一行"],
      diseases: ["便秘", "大便难", "肛裂"],
    },
    { goals: ["退黄"], terms: ["黄疸", "目黄", "身黄", "黄染", "肤黄", "皮肤发黄", "面目发黄"], diseases: ["黄疸", "胎黄"] },
    {
      goals: ["消肿"],
      terms: ["肿"],
      diseases: ["肿", "痈", "疖", "疔", "毒", "疮", "腮", "针眼", "骨折", "伤筋", "脱位", "扭伤", "挫伤", "损伤"],
    },
    { goals: ["止痛", "定痛", "镇痛"], terms: ["痛", "疼", "酸楚"], diseases: ["痛", "痹"] },
    { goals: ["敛汗", "止汗"], terms: ["汗出", "自汗", "盗汗", "多汗", "汗多", "出汗"], diseases: ["汗"] },
    { goals: ["止渴"], terms: ["渴", "口干", "多饮"], diseases: ["消渴"] },
    { goals: ["止遗", "缩尿", "缩泉"], terms: ["遗尿", "尿床", "失禁", "夜尿", "尿频", "小便频", "遗溺", "遗精"], diseases: ["遗尿", "失禁", "遗精"] },
    { goals: ["止带"], terms: ["带下", "白带", "黄带", "赤带"], diseases: ["带下"] },
    {
      goals: ["止痉", "镇痉", "止颤", "止搐", "止动"],
      terms: ["抽搐", "抽动", "抽掣", "痉", "搐", "颤", "惊厥", "拘急", "拘挛", "瘛", "角弓反张", "项强"],
      diseases: ["痉", "痫", "颤", "抽动", "惊风", "破伤风"],
    },
    {
      // 心脾同治按脏腑立项（眩晕·气血亏虚证「补益气血，调养心脾」针对的是心悸少寐、纳少腹胀）：心或脾的表现、
      // 或已签名的病位与证名写到心或脾，才保留。
      goals: ["调养心脾", "补益心脾", "调补心脾"],
      terms: [...spirit, "纳差", "纳少", "纳呆", "纳减", "食少", "食欲不振", "食欲减退", "食欲差", "不思饮食", "纳谷不香", "腹胀", "便溏"],
      diseases: [],
      organs: ["心", "脾"],
    },
  ];
  return symptomDirectedTherapyGoals;
}

export interface TextbookTherapyRecordContext {
  /** 病历原文（接地语料，与 M03 grounding 同一份）。 */
  recordText: string;
  /** 已定病名与证名。 */
  diseaseName?: string;
  syndromeName?: string;
  /** 已签名病位条目（pathogenesis.locationDifferentiation.items）。 */
  locations?: readonly string[];
  /** 治法所出的教材（TextbookSyndromeRow.bookKey）。 */
  bookKey?: string;
}

/** 治法项开头的语气词（佐以清心安神、急以开窍醒神）：判断去掉对症字样后剩下的是否还是一条治法时不算字数。 */
const THERAPY_ITEM_LEAD = /^(?:兼以|佐以|并以|辅以|急以|继以|配合|先予)/u;

/**
 * 去掉治法里病历没有对应表现的对症项（逐项，以逗号、顿号分隔）。
 *  · 一项里没有对症字样：保留；
 *  · 有对症字样且至少一个有病历依据（或本病就以它为主症）：整项保留（「消肿止痛」有痛无肿照留）；
 *  · 都没有依据：去掉这些字样，剩下的仍是一条完整治法（不少于四字，如「清热利湿止血」→「清热利湿」）时保留剩下的，
 *    否则整项去掉（「宁心安神」「凉血止血」「开窍」）。
 * 「…者…」形式的条件项是教材自己写的分支条件，不动。没有任何项被去掉时逐字返回原文；全部去掉时返回空串，由调用方决定退回什么。
 */
export function therapyWithoutUnsupportedSymptomItems(method: string, context: TextbookTherapyRecordContext): string {
  const text = String(method || "");
  const items = text.split(/[，,、；;]/u).map((item) => item.trim()).filter(Boolean);
  if (items.length === 0) return text;
  const table = therapyGoalTable();
  const goalsByLength = table.flatMap((entry) => entry.goals.map((goal) => ({ goal, entry })))
    .sort((left, right) => right.goal.length - left.goal.length);
  const recordText = String(context.recordText || "");
  // 分句只看它自己的极性（clinicalClausePolarity），不沿用顿号列举里的否认继承：「无汗、头重而痛、肢体酸痛」里「无汗」是风寒表实的
  // 阳性体征，继承下去会把头痛、身痛一起判成否认（X 集 X-G-2677），于是把有疼痛记录的病例的「止痛」去掉。判不准时宁可保留治法项
  //（与此前相同），不去掉病历其实写了的那一项。分句内的局部否认（「双下肢无浮肿」整句判为肯定）逐词用 sourceDocumentsNegation 排除。
  let clauses: string[] | undefined;
  const recordAffirms = (terms: readonly string[]) => {
    clauses ??= recordText.split(/[，,、。；;\n]+/u).map((clause) => clause.trim()).filter((clause) => clause && clinicalClausePolarity(clause) !== "negative");
    return clauses.some((clause) => terms.some((term) => clause.includes(term) && !sourceDocumentsNegation(clause, term)));
  };
  const named = `${context.diseaseName || ""}${context.syndromeName || ""}`;
  const organText = `${context.syndromeName || ""}${(context.locations || []).join("")}`;
  const supported = (entry: SymptomDirectedTherapyGoal) =>
    Boolean(context.bookKey && entry.exemptBooks?.includes(context.bookKey)) ||
    entry.diseases.some((disease) => named.includes(disease)) ||
    Boolean(entry.organs?.some((organ) => organText.includes(organ))) ||
    recordAffirms(entry.terms);
  let changed = false;
  const kept = items.flatMap((item) => {
    if (item.includes("者")) return [item];
    let rest = item;
    const found: SymptomDirectedTherapyGoal[] = [];
    for (const { goal, entry } of goalsByLength) {
      if (!rest.includes(goal)) continue;
      found.push(entry);
      rest = rest.split(goal).join("\u0000");
    }
    if (found.length === 0 || found.some(supported)) return [item];
    changed = true;
    const head = rest.split("\u0000").join("");
    const core = head.replace(THERAPY_ITEM_LEAD, "");
    return core.length >= 4 && /^[一-鿿]+$/u.test(core) ? [head] : [];
  });
  if (!changed) return text;
  return kept.join("，");
}
