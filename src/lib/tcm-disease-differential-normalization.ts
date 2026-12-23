import { telemetryQuieted } from "./quiet-telemetry";
import { rewriteAllowed } from "./pipeline-policy";
import crosswalkJson from "../data/tcm-western-disease-crosswalk.json" with { type: "json" };
import diseaseDefiningFindings from "../data/tcm-disease-defining-findings.source.json" with { type: "json" };
import { westernDiagnosisAbbreviationFullName } from "./western-diagnosis-aliases";
import textbookDiseaseNamesJson from "../data/tcm-textbook-disease-names.json" with { type: "json" };
import icd10IndexJson from "../data/icd10-diagnosis-index.json" with { type: "json" };
import { governedTcmDiseaseCode, resolveTcmDiseaseName, textbookSectionDeliveryName } from "./clinical-terminology";
import { diseaseNameWithRecordSubtype, splitTextbookDiseaseSubtype, subtypeParentDisease, subtypeTextbookDifferentialName, textbookDiseaseDefinitionText, textbookDifferentialsForDisease, tcmDifferentialSelfDeclaredUnrelated, differentialIsCurrentSubtypeForm } from "./tcm-textbook-syndromes";
import { isEvidenceDiseaseSubtype } from "./m03-evidence-disease-subtypes";

/**
 * 中医病名鉴别栏只收中医病名（2026-09-29，甲方 9.24/9.27 测评 1.1：风寒感冒例的中医鉴别写了「流感」）。
 *
 * 合同侧此前只拦「把证型写进病名鉴别」，词表外写法一律放行，西医病名就这样原样出去了。
 * 这里对每一条病名鉴别：
 *   · 是受治理中医病名（GB/T 15657 正名/别名/临床扩展）→ 原样保留；
 *   · 不是 → 先把西医简称还原成全称，再按教材原句对照表（tcm-western-disease-crosswalk.json）
 *     归一到中医病名：流行性感冒 → 时行感冒。多个候选时取与当前病名不同、且更具体（编码更深）的那个；
 *   · 归一不了 → 这一条丢掉（不能让西医病名冒充中医病名鉴别）。
 */

/** 中医鉴别（病名级、证候级）每栏至少几项：甲方验收「鉴别诊断覆盖率：存在明显需鉴别病种/证候时，至少各有 2 条」。 */
export const MIN_TCM_DIFFERENTIALS = 2;

/** 已归一的病名按同一身份计数，补写和交付都不能把别名算成第二项。 */
export function tcmDifferentialDiseaseKey(name: string): string {
  const split = splitTextbookDiseaseSubtype(name);
  const written = split.subtype && isEvidenceDiseaseSubtype(split.disease, split.subtype) ? split.disease : name;
  // 以西医病名立节的教材节交付时写中医病名（肩关节周围炎 → 漏肩风，clinical-terminology.textbookSectionDeliveryName）：
  // 两种写法是同一个病。不先换成交付名，补写鉴别会把「漏肩风」补成肩关节周围炎的鉴别，交付时又按本病同名丢掉（第六十五轮 C045）。
  const base = textbookSectionDeliveryName(written.trim().replace(/类病$/u, "")) || written;
  return resolveTcmDiseaseName(base)?.canonical || base.replace(/(?:病|证)$/u, "");
}

/**
 * 「未诉气喘、痰壅、发热，暂不能排除肺炎喘嗽」：前半句正说明不像，后半句又说不能排除，读起来自相矛盾（第一一〇轮终审两例）。
 * 去掉「不能排除」那一整个分句，要做的检查在 nextCheck。只在它前面写的是未诉、无某表现时去掉；
 * 写着检查未做（「未行心电图，不能排除」）的是真话，照留。
 */
function withoutUnresolvedExclusion(value: string): string {
  const match = /^(.*(?:未诉|未见|无)[^。；;]*)[，,；;](?:但|故|因此)?(?:目前|现)?(?:尚|暂|仍|还)?不能(?:据此)?(?:完全)?排除[^，,。；;]*(?:[，,]需[^。；;]*)?([。；;]?)$/u.exec(value);
  if (!match || /(?:未行|未做|未查|未完善|缺)[^，,。；;]*$|无[^，,。；;]{0,8}(?:图|检查|结果|标志物)/u.test(match[1])) return value;
  return `${match[1]}${match[2]}`;
}

/** 只整理既有缺项句式：未提及可写未诉，不能据此排除。具体检查仍由 nextCheck 承载。 */
export function withoutTcmDifferentialDeferral(value: string): string {
  // 不能把未查所见转成患者自诉，也不能替模型确认「尚未至…」这一临床判断。
  if (/病历未记录[^，,。；;]+[，,]尚未至/u.test(value)) return value;
  return withoutUnresolvedExclusion(value)
    .replace(/发病季节病历未记录，需核实后方可用于排除[，,；;]?/gu, "")
    .replace(/^病历未记录[^，,。；;（(]+[，,]需问诊核实(?:以[^。；;，,]*)?[；;。](?=本例)/u, "")
    .replace(/([，,])(?:但)?病历未记录[^，,。；;（(]+[，,]需问诊核实(?:以[^。；;，,]*)?/gu, "")
    .replace(/病历未记录([^，,。；;：:\n（(]+?)(?:记录)?(?:[（(]需问诊核实后方可用于排除[）)]|[，,]?(?:需问诊核实以鉴别|需核实后方可用于排除|可排除[^。；;，,]*)|(?=[，,。；;]|$))/gu, "未诉$1")
    .replace(/(^|[，,；;。])需问诊核实(?:以鉴别)?(?=[，,；;。]|$)/gu, "")
    .replace(/^[，,。；;\s]+/u, "")
    .replace(/[，,；;]+(?=[。；;]|$)/gu, "");
}

const TEXTBOOK_DISEASE_NAMES = new Set<string>((textbookDiseaseNamesJson as { names: string[] }).names);

type CrosswalkRow = { westernName: string; tcmDisease: string };

const CROSSWALK = new Map<string, string[]>();
for (const row of (crosswalkJson as { entries: CrosswalkRow[] }).entries) {
  const list = CROSSWALK.get(row.westernName) || [];
  if (!list.includes(row.tcmDisease)) list.push(row.tcmDisease);
  CROSSWALK.set(row.westernName, list);
}
function governedCanonical(value: string): string {
  const resolved = resolveTcmDiseaseName(value);
  return resolved && resolved.status !== "unverified" && !resolved.temporary ? resolved.canonical : "";
}

/**
 * 教材对当前病列出的鉴别病名，按教材原样保留（2026-10-17）。
 *
 * 此前只认教材节名与国标条目：「腰痛应与背痛、尻痛相鉴别」里的背痛、尻痛两样都不是，整条丢掉；国标把真头痛收为厥头痛的别名，
 * 于是头痛例的「真头痛：突发剧烈头痛…神昏」被改名成「厥头痛」，描述还是真头痛的（甲方标准病历 3，独立评审）。补写鉴别的小任务
 * 与交付面兜底又各用各的判据：补写只取这里判得过的名字（腰痛、瘾疹一个都没有，于是不补写），兜底却把教材原文整段贴出来
 *（「背痛是指由于身体某组织受伤或怀孕…」）。现在三处都只认这一个函数。
 * 教材外科、妇科各节也列西医病名（瘾疹节的丘疹性荨麻疹、蛇串疮节的肋间神经痛），所以西医写法（对照表或缩写表里有、或带西医构词）
 * 仍走下面的对照归一或丢弃。
 */
export const WESTERN_DISEASE_FORM = /性|炎|综合征|症$|椎病$|瘤|癌|感染|溃疡|结石|梗[死塞]|增生|硬化|障碍|紊乱|病毒|细菌|神经|血管|细胞|淋巴|[A-Za-z]/u;
/**
 * 只收中医病证名的构词：二到四个字、以痛/疮/痹/汗/衄/证/痨收尾（背痛、尻痛、真头痛、胃脘痛、脱汗、战汗、舌衄、抱儿痨、脓窝疮）。
 * 教材全表 460 对鉴别里，放宽到「教材列了就收」会新收进肠梗阻、直肠息肉、尖锐湿疣、血友病这类西医病名，并让荨麻疹不再归一成瘾疹，
 * 所以只开这一个有限的口子；其余仍走国标与对照表。
 */
// 第六十五轮加「呕」：教材呃逆一节写「与干呕、嗳气鉴别」，评审（r1086 D032）点名要干呕；对全部 530 个教材病的鉴别名回放，
// 新放进来的只有呃逆→干呕这一对（其余以呕结尾的都不在教材鉴别栏）。
const TCM_DIFFERENTIAL_NAME_FORM = /^[\u4e00-\u9fff]{1,3}[痛疮痹汗衄证痨呕]$/u;
/** 教材句子里的描述性短语（「与内科其他疾病中的虚证鉴别」），不是病名。 */
const DESCRIPTIVE_PHRASE = /其他|疾病|各种|一般|之/u;
function textbookListedTcmDifferential(name: string, currentDisease: string): boolean {
  if (!currentDisease || CROSSWALK.has(name) || westernDiagnosisAbbreviationFullName(name) || WESTERN_DISEASE_FORM.test(name) || DESCRIPTIVE_PHRASE.test(name)) return false;
  // 构词判据只为挡西医病名；教材本病列出的两三字中医病名（瘛疭、嘈杂、奔豚）不合「…痛/证」构词，只要不是 ICD-10 病名也收
  //（第六十五轮 p100c C088：颤证教材唯一的鉴别瘛疭被构词挡掉）。四字以上仍要合构词（尖锐湿疣、肠梗阻另有 ICD 与西医构词挡）。
  // 「绝经后」「早孕」「癞皮病」这类教材也列在鉴别句里的生理状态与西医俗名不收（尾字是后/期/孕/病）。
  // 「霍乱」是中医病名（起病急骤、上吐下泻），与西医同名的传染病不是一回事：教材泄泻、呕吐都列它作鉴别。此前按 ICD 同名挡掉，又被国标
  // 归一成「疫霍乱」，泄泻的鉴别只剩痢疾一项（第一一〇轮，303 份真实病历里鉴别不足两项的 7 份有 2 份是它）。
  if (name !== "霍乱" && !TCM_DIFFERENTIAL_NAME_FORM.test(name) && !(/^[\u4e00-\u9fff]{2,3}$/u.test(name) && !/[后期孕病]$/u.test(name) && !isIcd10DiseaseName(name))) return false;
  return textbookDifferentialsForDisease(currentDisease).some((item) => item.name === name);
}

let icd10DiseaseNames: Set<string> | undefined;
/** ICD-10 中文病名（含索引别名）。只在要把一个中医病名改成国标正名时才读，第一次用到时建一次。 */
function isIcd10DiseaseName(value: string): boolean {
  if (!icd10DiseaseNames) {
    icd10DiseaseNames = new Set();
    for (const entry of (icd10IndexJson as { entries: Array<{ name?: unknown; aliases?: unknown }> }).entries) {
      if (typeof entry.name === "string") {
        icd10DiseaseNames.add(entry.name);
        // 索引只列各型（神经根型颈椎病等）时，其去“X型”的病名仍属西医身份。
        const base = entry.name.replace(/^[\u4e00-\u9fff]{1,12}?型/u, "");
        if (base !== entry.name) icd10DiseaseNames.add(base);
      }
      if (Array.isArray(entry.aliases)) for (const alias of entry.aliases) if (typeof alias === "string") icd10DiseaseNames.add(alias);
    }
  }
  const name = value.trim();
  return icd10DiseaseNames.has(name) || icd10DiseaseNames.has(name.replace(/病$/u, "")) || icd10DiseaseNames.has(`${name}病`);
}

/**
 * 国标把一个中医病名收为别名、正名却是西医（ICD-10）病名的一类（2026-10-19 Claude 评审验收主集 M，TCM-SD-488343）：
 * 肥胖的教材鉴别「黄胖」归一成了国标正名「钩虫病」，中医鉴别栏里出现寄生虫病名。同类还有 黄肿→钩虫病、寸白虫病→绦虫病、
 * 赤虫病→姜片虫病、蛊虫病→血吸虫病、肺虫病→肺吸虫病、疠风→麻风病、痘疮→天花、核瘟→鼠疫、暑痉→中暑、注车→晕动病、
 * 鼻痔→鼻息肉、肉刺→鸡眼、锁子骨断伤→锁骨骨折这类骨伤旧名（国标 41 个正名）。正名是 ICD-10 病名、又不是教材立节的病名，
 * 而原写法本身不是 ICD-10 病名时，保留原来的中医病名。正名就是教材节名的（肠澼→痢疾、风痧→风疹）照旧归一。
 */
function keepsTcmAliasOverWesternCanonical(name: string, canonical: string): boolean {
  if (TEXTBOOK_DISEASE_NAMES.has(canonical) || TEXTBOOK_DISEASE_NAMES.has(canonical.replace(/病$/u, ""))) return false;
  return isIcd10DiseaseName(canonical) && !isIcd10DiseaseName(name) && !WESTERN_DISEASE_FORM.test(name);
}

/**
 * 中医病名栏写的其实是西医病名（第五十七轮：模型把「2型糖尿病」「慢性胃炎」「高血压」写进中医病名；教材节名是西医名的已由
 * tcmNameBySectionName 换成教材写明的中医病名，见 build-tcm-textbook-disease-names.mjs）。判据：不是教材病名、交付时也换不成中医病名，
 * 而写法是 ICD-10 病名（含索引别名）或带西医构词（炎、综合征、症…）。国标 GB/T 15657 收为中医病名的（颈椎病、艾滋病）不算。
 * 诊断半据此按主症重写一次病名（diagnose 路由，与既往确诊病、诊断要点同一条重写通道）。
 */
let icd10NonSymptomNames: Set<string> | undefined;
/** ICD-10 病名里症状、体征一章（R00–R99：口臭、咳嗽、头晕…）以外的；症状名中医也作病名用，不算西医病名。 */
function isIcd10NonSymptomDiseaseName(value: string): boolean {
  if (!icd10NonSymptomNames) {
    const symptomOnly = new Set<string>();
    const other = new Set<string>();
    for (const entry of (icd10IndexJson as { entries: Array<{ code?: unknown; name?: unknown; aliases?: unknown }> }).entries) {
      const target = typeof entry.code === "string" && /^R/u.test(entry.code) ? symptomOnly : other;
      if (typeof entry.name === "string") target.add(entry.name);
      if (Array.isArray(entry.aliases)) for (const alias of entry.aliases) if (typeof alias === "string") target.add(alias);
    }
    icd10NonSymptomNames = new Set([...other].filter((name) => !symptomOnly.has(name)));
  }
  const name = value.trim();
  return icd10NonSymptomNames.has(name) || icd10NonSymptomNames.has(name.replace(/病$/u, "")) || icd10NonSymptomNames.has(`${name}病`);
}

export function tcmDiseaseFieldHoldsWesternName(value: string): boolean {
  const name = String(value || "").trim().replace(/类病$/u, "");
  if (name.length < 2 || TEXTBOOK_DISEASE_NAMES.has(name)) return false;
  if (textbookSectionDeliveryName(name) !== name) return false;
  if (governedCanonical(name)) return false;
  return isIcd10NonSymptomDiseaseName(name) || Boolean(westernDiagnosisAbbreviationFullName(name)) || WESTERN_DISEASE_FORM.test(name);
}

export type TcmDiseaseDifferentialNameResolution =
  | { action: "keep"; name: string }
  | { action: "rename"; name: string; from: string }
  | { action: "drop"; from: string };

/**
 * 鉴别病名其实是本病自己所属的那一类，或把本病并在里面的合称（2026-11-15 第四十六轮逐字复核）：
 *  · 教材给本病写了「属中医学X范畴」（紫癜「属中医学血证范畴」）：X 不是本病的鉴别病（new45 n25 鉴别列「血证」）；
 *  · 鉴别名是本病与另一个病的合称（耳聋对「耳鸣耳聋」，去掉本病名剩下的「耳鸣」本身也是病名；C057）。「时行感冒」去掉「感冒」剩「时行」，
 *    不是病名，照旧是感冒的鉴别；
 *  · 用「与、和、及」连写的两个病（教材节名「子宫内膜异位症与子宫腺肌病」，n22）：不是一个病名。
 */
export function differentialIsOwnCategoryOrComposite(name: string, currentDisease: string): boolean {
  const differential = name.trim().replace(/类病$/u, "");
  const current = currentDisease.trim().replace(/类病$/u, "");
  if (!differential) return false;
  if (/[与和及、]/u.test(differential) && differential.split(/[与和及、]/u).every((part) => part.length >= 2)) {
    // 教材自己就把两个病合写成一节（「胎漏、胎动不安」）、本病是其中之一时同样不是鉴别；与本病无关的合写名也不是一个病名。
    return true;
  }
  if (!current || differential === current) return false;
  const isDiseaseName = (value: string) => value.length >= 2 && (TEXTBOOK_DISEASE_NAMES.has(value) || Boolean(governedCanonical(value)));
  const remainder = differential.includes(current) ? differential.replace(current, "") : "";
  // 合称是教材节名（「耳鸣耳聋」）时，去掉本病名剩下两个字以上的部分就是另一个合写进来的病（耳鸣）。
  if (remainder && (isDiseaseName(remainder) || (TEXTBOOK_DISEASE_NAMES.has(differential) && remainder.length >= 2 && (differential.startsWith(current) || differential.endsWith(current))))) return true;
  const definition = textbookDiseaseDefinitionText(current);
  for (const match of definition.matchAll(/属(?:于)?中医(?:学)?(?:的)?((?:[“"]?[\u4e00-\u9fff]{2,6}[”"]?[、，,]?)+)(?:等)?(?:的)?范畴/gu)) {
    const categories = match[1].split(/[“”"、，,]/u).map((item) => item.trim()).filter(Boolean);
    if (categories.includes(differential)) return true;
  }
  return false;
}

const DISEASE_REFINEMENTS = (diseaseDefiningFindings as { refinements?: Array<{ fromNames: string[]; to: string; display?: string }> }).refinements || [];
function isRefinementParentOf(name: string, currentDisease: string): boolean {
  const same = (value: string | undefined) => Boolean(value) && value!.replace(/(?:类病|病)$/u, "") === currentDisease.trim().replace(/(?:类病|病)$/u, "");
  return Boolean(currentDisease.trim()) && DISEASE_REFINEMENTS.some((rule) => rule.fromNames.includes(name) &&
    (same(rule.to) || same(rule.display) || same(textbookSectionDeliveryName(rule.to))));
}

/**
 * 改名的结果再按同一判据过一遍（第六十五轮）：「乳汁不行」改成国标「产后缺乳」，而「产后缺乳」对本病「缺乳」是同一个病的合写，
 * 再判一次就该丢；只判一次时补写计数把它算作留得下，交付时又被丢掉，病名鉴别只剩一项（甲方百例 D062）。
 */
export function resolveTcmDiseaseDifferentialName(rawName: string, currentDiseaseWrittenRaw = ""): TcmDiseaseDifferentialNameResolution {
  // 本病按交付名判（肩关节周围炎交付为漏肩风）：否则「漏肩风」被当成另一个病收下，交付时才按同名丢掉（第六十五轮 C045）。
  const currentDiseaseWritten = splitTextbookDiseaseSubtype(currentDiseaseWrittenRaw).subtype
    ? currentDiseaseWrittenRaw
    : textbookSectionDeliveryName(currentDiseaseWrittenRaw.trim().replace(/类病$/u, "")) || currentDiseaseWrittenRaw;
  const first = resolveTcmDiseaseDifferentialNameOnce(rawName, currentDiseaseWritten);
  if (first.action !== "rename") return first;
  // 改名可以连着改（风湿性关节炎→痹证类病→痹证），改到不再变为止；途中任一步判丢就丢。
  let name = first.name;
  for (let hop = 0; hop < 4; hop += 1) {
    const again = resolveTcmDiseaseDifferentialNameOnce(name, currentDiseaseWritten);
    if (again.action === "drop") return { action: "drop", from: first.from };
    if (again.action === "keep" || again.name === name) break;
    name = again.name;
  }
  return { action: "rename", name, from: first.from };
}

function resolveTcmDiseaseDifferentialNameOnce(rawName: string, currentDiseaseWritten = ""): TcmDiseaseDifferentialNameResolution {
  const name = rawName.trim();
  if (!name) return { action: "drop", from: rawName };
  if (differentialIsOwnCategoryOrComposite(name, splitTextbookDiseaseSubtype(currentDiseaseWritten).disease)) return { action: "drop", from: name };
  // 病名由粗到细（痹证→膝痹、咳嗽→肺胀）之后，原来的粗病名不是它的鉴别（第五十轮：膝痹的鉴别栏列了痹证，评审判「与上位病名自鉴」）。
  // 教材自己把它列为本病鉴别病的照留（肺胀与喘证）。
  if (isRefinementParentOf(name, splitTextbookDiseaseSubtype(currentDiseaseWritten).disease) &&
    !textbookListedTcmDifferential(name, currentDiseaseWritten.trim().replace(/类病$/u, ""))) return { action: "drop", from: name };
  // 分型病（血证（鼻衄））：与本病同名按所属的病比（「血证」不是血证（鼻衄）的鉴别）；教材按分段写明的本型鉴别病名照留。
  if (subtypeTextbookDifferentialName(currentDiseaseWritten, name)) return { action: "keep", name };
  const currentDisease = splitTextbookDiseaseSubtype(currentDiseaseWritten).disease;
  // 吐血等教材分组虽在国标里标作临时术语，仍是有原文的中医子病名；与其它病鉴别时保留，不当成无名词条删除。
  const subtypeParent = subtypeParentDisease(name);
  if (subtypeParent && subtypeParent !== currentDisease) return { action: "keep", name };
  // 教材的节名是可交付的规范病名（clinical-terminology.canonicalTcmDiseaseName 同一口径）：原样保留，
  // 不归一到国标条目（「头痛」→「头风病」），也不因国标没有收录而丢掉（教材的鉴别病名如「奔豚」「热疮」）。
  const textbookName = name.replace(/类病$/u, "");
  if (TEXTBOOK_DISEASE_NAMES.has(textbookName)) {
    // 教材节名是西医病名而教材写明它属哪个中医病的（血栓闭塞性脉管炎 → 脱疽），鉴别栏也写中医病名；与当前病名同一个病时不构成鉴别。
    const delivered = textbookSectionDeliveryName(textbookName);
    if (delivered === textbookName && WESTERN_DISEASE_FORM.test(textbookName) && !governedCanonical(textbookName)) return { action: "drop", from: name };
    return delivered === currentDisease.trim().replace(/类病$/u, "")
      ? { action: "drop", from: name }
      : delivered === name ? { action: "keep", name } : { action: "rename", name: delivered, from: name };
  }
  if (textbookListedTcmDifferential(name, currentDiseaseWritten.trim().replace(/类病$/u, ""))) return { action: "keep", name };
  const currentCanonical = governedCanonical(currentDisease);
  const direct = governedCanonical(name);
  if (direct) {
    // 国标也收西医正名（颈椎病等）；没有教材中医节名或可追溯中医别名时，不能凭国标身份放进中医鉴别。
    if (direct === name && isIcd10DiseaseName(name) && WESTERN_DISEASE_FORM.test(name)) return { action: "drop", from: name };
    // 与当前病名是同一病名（含别名，如「伤风」对「感冒」之外的同一条目）不构成鉴别。
    if (currentCanonical && direct === currentCanonical) return { action: "drop", from: name };
    // GB/T 15657 把「带状疱疹」「荨麻疹」「湿疹」「偏头痛」收为别名：鉴别栏写正名（蛇串疮/瘾疹/湿疮/偏头风）。
    const compact = (value: string) => value.replace(/\s+/g, "").replace(/病$/, "");
    if (compact(direct) === compact(name) || keepsTcmAliasOverWesternCanonical(name, direct)) return { action: "keep", name };
    return { action: "rename", name: direct, from: name };
  }
  const stripped = name.replace(/（[^（）]*）|\([^()]*\)/g, "").replace(/(?:可能|待排|待排除|待鉴别)$/, "").trim();
  const expanded = [name, stripped, westernDiagnosisAbbreviationFullName(stripped) || "", westernDiagnosisAbbreviationFullName(name) || ""].filter(Boolean);
  // 教材写「慢性荨麻疹」「急性胃炎」，模型常写不带病程前缀的「荨麻疹」「胃炎」：前缀不改变归属。
  const withCourse = [...CROSSWALK.keys()].filter((key) =>
    expanded.some((value) => key !== value && key.replace(/^(?:急慢性|急性|慢性)/, "") === value));
  const keys = [...new Set([...expanded, ...withCourse])];
  const current = governedCanonical(currentDisease);
  const currentCode = current ? governedTcmDiseaseCode(current) : "";
  const candidates = [...new Set(keys.flatMap((key) => CROSSWALK.get(key) || []).map(governedCanonical).filter(Boolean))]
    .filter((candidate) => candidate !== current);
  if (candidates.length === 0) return { action: "drop", from: name };
  // 更具体者优先：当前病名的下位病名 > 编码更深者 > 表中先出现者。
  const ranked = candidates
    .map((candidate, index) => {
      const code = governedTcmDiseaseCode(candidate);
      const underCurrent = Boolean(currentCode && code.startsWith(`${currentCode}.`));
      return { candidate, index, underCurrent, depth: code ? code.split(".").length : 0 };
    })
    .sort((left, right) => Number(right.underCurrent) - Number(left.underCurrent) ||
      right.depth - left.depth || left.index - right.index);
  return { action: "rename", name: ranked[0].candidate, from: name };
}

const START_MARKER = "<!-- DIAGNOSIS_JSON_START -->";
const END_MARKER = "<!-- DIAGNOSIS_JSON_END -->";

/** M03 载荷投影：逐条归一 overview.tcmDiseaseDifferentials[].diseaseName，归一不了的条目丢弃。 */
export function normalizeM03TcmDiseaseDifferentialNames(content: string, recordText = ""): string {
  if (!rewriteAllowed("dd.diseaseNames")) return content;
  const start = content.indexOf(START_MARKER);
  const end = start >= 0 ? content.indexOf(END_MARKER, start + START_MARKER.length) : -1;
  if (start < 0 || end < 0) return content;
  try {
    const reasoning = JSON.parse(content.slice(start + START_MARKER.length, end).trim()) as Record<string, unknown>;
    if (reasoning.stage !== "diagnose") return content;
    const overview = reasoning.overview && typeof reasoning.overview === "object" && !Array.isArray(reasoning.overview)
      ? reasoning.overview as Record<string, unknown>
      : undefined;
    const rows = Array.isArray(overview?.tcmDiseaseDifferentials) ? overview.tcmDiseaseDifferentials : [];
    if (!overview || rows.length === 0) return content;
    // 分型病按本例的型判（血证 → 血证（鼻衄））：与交付面、补写鉴别同一个函数；否则「吐血」「齿衄」被当成本病同名丢掉（第四十轮）。
    const currentDisease = diseaseNameWithRecordSubtype(typeof overview.tcmDiseaseName === "string" ? overview.tcmDiseaseName : "", recordText);
    let changed = false;
    const seen = new Set<string>();
    const setAside: Array<Record<string, unknown>> = [];
    const kept = rows.flatMap((raw) => {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [raw];
      const row = raw as Record<string, unknown>;
      const name = typeof row.diseaseName === "string" ? row.diseaseName : "";
      const resolution = resolveTcmDiseaseDifferentialName(name, currentDisease);
      if (resolution.action === "drop") {
        changed = true;
        if (!telemetryQuieted()) console.info("[tcm-cdss:telemetry] tcm_disease_differential_normalized", { action: "drop" });
        return [];
      }
      const finalName = resolution.name;
      // 自己说本例没有这个病的主症、与本例已见表现也没有交集的鉴别病不留（第五十一轮；与补写鉴别计数同一判据）。
      if (differentialIsCurrentSubtypeForm(finalName, currentDisease) ||
        (recordText && tcmDifferentialSelfDeclaredUnrelated(finalName, `${String(row.reason || "")}；${String(row.distinguishingPoints || "")}`, recordText, currentDisease, String(row.reason || "")))) {
        changed = true;
        if (!telemetryQuieted()) console.info("[tcm-cdss:telemetry] tcm_disease_differential_normalized", { action: "drop_unrelated" });
        if (!differentialIsCurrentSubtypeForm(finalName, currentDisease)) setAside.push({ ...row, diseaseName: finalName });
        return [];
      }
      const key = tcmDifferentialDiseaseKey(finalName);
      if (seen.has(key)) {
        changed = true;
        return [];
      }
      seen.add(key);
      if (resolution.action === "rename") {
        changed = true;
        if (!telemetryQuieted()) console.info("[tcm-cdss:telemetry] tcm_disease_differential_normalized", { action: "rename" });
        const replaceName = (value: unknown) => typeof value === "string" ? value.split(resolution.from).join(finalName) : value;
        return [{ ...row, diseaseName: finalName, reason: replaceName(row.reason), distinguishingPoints: replaceName(row.distinguishingPoints) }];
      }
      return [row];
    });
    if (!changed) return content;
    // 补写已经做过、到这里仍不足两项时，把「相似处写得弱」的放回来：甲方验收要求至少两个鉴别，三份真实病历因此整栏空白（第一一〇轮）。
    for (const row of setAside) {
      const key = tcmDifferentialDiseaseKey(String(row.diseaseName));
      if (kept.length < 2 && !seen.has(key)) { seen.add(key); kept.push(row); }
    }
    overview.tcmDiseaseDifferentials = kept;
    return `${content.slice(0, start + START_MARKER.length)}\n${JSON.stringify(reasoning, null, 2)}\n${content.slice(end)}`;
  } catch {
    return content;
  }
}
