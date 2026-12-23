import { rewriteAllowed } from "./pipeline-policy";
import { isEvidenceDiseaseSubtype } from "./m03-evidence-disease-subtypes";
import { diseaseRefinementEnabled } from "./m03-disease-evidence";
import { diseaseNeutralPolicy, supportedDiseaseNeutralName, undifferentiatedExteriorName } from "./m03-disease-neutral-policy";
import syndromeLexicon from "../data/tcm-syndrome-lexicon.json" with { type: "json" };
import textbookSyndromes from "../data/tcm-textbook-syndrome-formula-table.json" with { type: "json" };
import textbookSupplement from "../data/tcm-textbook-syndrome-supplement.source.json" with { type: "json" };
import diagnosticsSyndromes from "../data/tcm-diagnostics-syndrome-criteria.json" with { type: "json" };
import compositeNames from "../data/tcm-syndrome-composite-names.source.json" with { type: "json" };
import jingfangPatterns from "../data/tcm-jingfang-patterns.json" with { type: "json" };
import syndromeNamePolicy from "../data/tcm-syndrome-name-policy.source.json" with { type: "json" };
import { classifyNatureColumns } from "./nature-column-classification";
import diseaseSubtypeSource from "../data/tcm-textbook-disease-subtypes.source.json" with { type: "json" };
import textbookDiseaseNamesJson from "../data/tcm-textbook-disease-names.json" with { type: "json" };
import { canonicalTcmLocationTerm, canonicalTcmNatureTerm } from "./clinical-governance-tables";
import tcmDiseaseLexiconJson from "../data/tcm-disease-lexicon.json" with { type: "json" };

const SPACE_AND_PUNCTUATION = /[\s，,。.!！?？；;：:、（）()【】\[\]《》"'“”‘’_-]+/g;

type TerminologyReasoning = {
  overview: { primarySyndrome: string; tcmDiseaseName?: string };
  westernDiagnosis: { primary: { name: string }; differentials?: Array<{ name: string }> };
  pathogenesis?: {
    locationDifferentiation?: { items?: string[] };
    natureDifferentiation?: { items?: string[]; rootDeficiency?: string[]; branchExcess?: string[] };
  };
  therapy?: { overallPrinciple?: string; overallMethod?: string };
};

function compactTerm(value: unknown): string {
  return typeof value === "string" ? value.normalize("NFKC").replace(SPACE_AND_PUNCTUATION, "").trim() : "";
}

// ─── 辩病受控词表(GB/T 15657-2021 疾病部分 1,239 条 + 教材级临床扩展 10 条,别名 766 条) ───
// 解析顺序:正名 → 别名 → 「病」字后缀开合 → 未命中(unverified,原样放行并标记)。
// 「病」字开合是中医病名的天然变体(泄泻↔泄泻病、中风↔中风病),词表只收了一种写法时必须能互相归一。
export type TcmDiseaseResolution = {
  canonical: string;
  status: "standard" | "standard_alias" | "extension" | "unverified";
  temporary: boolean;
};

type DiseaseLexiconEntry = {
  id: string; code: string; canonical: string; aliases: string[];
  category: string; temporary: boolean; isCategoryHeading: boolean;
};
const DISEASE_LEXICON = tcmDiseaseLexiconJson as unknown as { entries: DiseaseLexiconEntry[] };
const DISEASE_CANONICAL = new Map<string, DiseaseLexiconEntry>();
const DISEASE_ALIAS = new Map<string, DiseaseLexiconEntry>();
for (const entry of DISEASE_LEXICON.entries) {
  DISEASE_CANONICAL.set(compactTerm(entry.canonical), entry);
  for (const alias of entry.aliases || []) {
    const key = compactTerm(alias);
    // 别名撞名时标准条目优先于临床扩展,先到的标准条目优先
    if (!DISEASE_ALIAS.has(key)) DISEASE_ALIAS.set(key, entry);
  }
}

// 只保存词表键的长度。融合写法按长度降序查原有两张表，同长时正名优先。
const DISEASE_PREFIX_LENGTHS = [...new Set([...DISEASE_CANONICAL.keys(), ...DISEASE_ALIAS.keys()]
  .map((key) => key.length).filter((length) => length >= 2))].sort((a, b) => b - a);

/**
 * ── 病名鉴别关系层（2026-08-04）────────────────────────────────────────────
 *
 * 甲方连续两轮评测都写着同一句：「中医鉴别仍是证候鉴别，不是病名鉴别；要求辨病再辨证」。
 * 而 tcmDiseaseDifferentials 这个字段早就在 schema、提示词与 Markdown 摘要里了——
 * 缺的从来不是字段，是**服务端无从判断相邻病名是谁**，因此既没法要求模型必须给，
 * 也没法核对它给的是不是病名。
 *
 * 受治理数据一直躺在仓库里：本词表 1267 条每条都带 GB/T 15657-2021 的层级编码
 * （头风病 A07.01.02，其下 A07.01.02.01 外感头痛、.02 内伤头痛、.04 厥头痛(真头痛)；
 * 其上 A07.01 颅脑类病，同级还有 A07.01.01 中风病）。这套编码**就是**「相邻病名」关系，
 * 而 clinical-terminology.ts 此前只用 canonical/aliases 建了两张归一表，code 字段
 * 在运行时从未被读取过一次——与鉴别图 167 条边只喂提示词、中成药 contraindication
 * 召回层从不读取，是同一类问题。
 *
 * 这里把 code 的父子/同级关系派生出来，供 M03 合同确定性地要求并核验病名级鉴别。
 * 只做关系派生，不做临床裁定：给出候选相邻病名，鉴别理由仍由模型在本例事实上写。
 */
export type GovernedDiseaseNeighbor = {
  canonical: string;
  code: string;
  /** subtype=本病名下位亚型；sibling=同一上位类目下的并列病名。 */
  relation: "subtype" | "sibling";
};

/** 相邻病名上限。层级下同级病名可达十余条，全量注入会把修复提示变成词表倾倒。 */
const MAX_DISEASE_NEIGHBORS = 8;

function diseaseLexiconEntry(value: unknown): DiseaseLexiconEntry | undefined {
  const resolved = resolveTcmDiseaseName(value);
  if (!resolved || resolved.status === "unverified") return undefined;
  return DISEASE_CANONICAL.get(compactTerm(resolved.canonical));
}

function parentCode(code: string): string {
  const segments = (code || "").split(".");
  return segments.length > 1 ? segments.slice(0, -1).join(".") : "";
}

/** 受治理中医病名的 GB/T 15657 编码（取不到返回空串）。用于判断两个病名的上下位关系。 */
export function governedTcmDiseaseCode(value: unknown): string {
  return diseaseLexiconEntry(value)?.code || "";
}

/** 该病名是否是受治理病名（GB/T 正名、别名或已登记的临床扩展）。 */
export function isGovernedTcmDiseaseName(value: unknown): boolean {
  const resolved = resolveTcmDiseaseName(value);
  return Boolean(resolved && resolved.status !== "unverified");
}

/** 编码末段的序号。GB/T 15657 的末段一律是两位十进制序号（A04.01.13 → 13）。 */
function codeOrdinal(code: string): number {
  const tail = (code || "").split(".").pop() || "";
  const parsed = Number.parseInt(tail.replace(/[^0-9]/g, ""), 10);
  return Number.isFinite(parsed) ? parsed : Number.MAX_SAFE_INTEGER;
}

/**
 * 受治理相邻中医病名。用于 M03 病名级鉴别的候选与核验。
 *
 * 关系取两类，按临床鉴别价值排序：
 *  1) subtype —— 本病名下位亚型（头风病 → 外感头痛/内伤头痛/厥头痛(真头痛)/偏头风/雷头风）。
 *     这是「辨病」最要紧的一层：外感与内伤、真头痛与一般头痛，处置分支完全不同。
 *  2) sibling —— 同一上位类目下的并列病名（不寐病 ↔ 神劳病/多寐病/梦魇病/百合病）。
 * 上位病名（parent）**不取**：与自己所属的上位类目做鉴别是个伪命题——上位类目本来就包含本例，
 * 二者不是可互斥的两个诊断。
 * 类目标题（isCategoryHeading）与临时诊断用术语（temporary）都不是可鉴别的病名，一律排除。
 *
 * ★ 同级病名按**编码邻近度**排序，不按文件顺序 ★
 * 这不是排版偏好，是正确性问题。GB/T 15657 在一个"系"下按临床亲缘成簇编号，
 * 心系病 A04.01 下 .01–.08 是胸痹心痛/真心痛/心痹/心水病等心脏病症，
 * .11–.16 才是百合病/神劳病/不寐病/多寐病/梦魇病/梦游症这一簇神志睡眠病症。
 * 按文件顺序取前 8 条，不寐病（A04.01.13）拿到的相邻病名会是"胸痹心痛、真心痛、高原胸痹…"
 * ——全部是心脏病，与不寐毫无鉴别价值，喂进修复提示只会把模型带偏。
 * 按 |序号差| 升序取，拿到的是神劳病、多寐病、百合病、梦魇病——正是该鉴别的那一簇。
 */
export function governedTcmDiseaseNeighbors(value: unknown): GovernedDiseaseNeighbor[] {
  const entry = diseaseLexiconEntry(value);
  if (!entry?.code) return [];
  const selfCode = entry.code;
  const parent = parentCode(selfCode);
  const usable = (candidate: DiseaseLexiconEntry) =>
    candidate.code !== selfCode &&
    !candidate.isCategoryHeading &&
    candidate.temporary !== true &&
    Boolean(candidate.canonical);
  const subtypes: GovernedDiseaseNeighbor[] = [];
  const siblings: GovernedDiseaseNeighbor[] = [];
  for (const candidate of DISEASE_LEXICON.entries) {
    if (!usable(candidate)) continue;
    if (parentCode(candidate.code) === selfCode) {
      subtypes.push({ canonical: candidate.canonical, code: candidate.code, relation: "subtype" });
      continue;
    }
    if (parent && parentCode(candidate.code) === parent) {
      siblings.push({ canonical: candidate.canonical, code: candidate.code, relation: "sibling" });
    }
  }
  const selfOrdinal = codeOrdinal(selfCode);
  siblings.sort((left, right) =>
    Math.abs(codeOrdinal(left.code) - selfOrdinal) - Math.abs(codeOrdinal(right.code) - selfOrdinal) ||
    codeOrdinal(left.code) - codeOrdinal(right.code));
  const seen = new Set<string>();
  return [...subtypes, ...siblings]
    .filter((item) => (seen.has(item.canonical) ? false : (seen.add(item.canonical), true)))
    .slice(0, MAX_DISEASE_NEIGHBORS);
}

export function resolveTcmDiseaseName(value: unknown): TcmDiseaseResolution | undefined {
  // 剥除亚型括注:痹症（腰痹）→痹症、功能（障碍）性子宫出血→功能性子宫出血——括注是亚型标注,不改变病名身份。
  const valueStripped = typeof value === "string" ? value.replace(/（[^（）]*）|\([^()]*\)/g, "") : value;
  // 复合名拆分在归一化之前(归一化会吃掉分隔符):「胸痹心悸」「肝瘟-鼓胀」取第一个可解成分。
  if (typeof valueStripped === "string") {
    for (const part of valueStripped.split(/[、，,，\-－/]+/).map((p) => p.trim()).filter((p) => p && p !== valueStripped.trim())) {
      const re = resolveTcmDiseaseName(part);
      if (re && re.status !== "unverified") return re;
    }
  }
  const compact = compactTerm(valueStripped);
  if (!compact) return undefined;
  const candidates = [compact, `${compact}病`, compact.endsWith("病") ? compact.slice(0, -1) : ""].filter(Boolean);
  // 优先级:非临时正名 > 别名(非临时属主) > 临时诊断用正名——失眠这类「临时术语+正式病别名」
  // 两属的词必须归到正式病名(失眠→不寐病),临时术语只在无正式归属时独立成立。
  for (const key of candidates) {
    const hit = DISEASE_CANONICAL.get(key);
    if (hit && !hit.temporary) {
      const extension = hit.category === "临床扩展";
      return { canonical: hit.canonical, status: extension ? "extension" : "standard", temporary: false };
    }
  }
  for (const key of candidates) {
    const hit = DISEASE_ALIAS.get(key);
    if (hit && !hit.temporary) {
      const extension = hit.category === "临床扩展";
      return { canonical: hit.canonical, status: extension ? "extension" : "standard_alias", temporary: false };
    }
  }
  for (const key of candidates) {
    const hit = DISEASE_CANONICAL.get(key);
    if (hit) return { canonical: hit.canonical, status: "standard", temporary: hit.temporary === true };
  }
  for (const key of candidates) {
    const hit = DISEASE_ALIAS.get(key);
    if (hit) {
      const extension = hit.category === "临床扩展";
      return { canonical: hit.canonical, status: extension ? "extension" : "standard_alias", temporary: hit.temporary === true };
    }
  }
  // 症后缀回退:眩晕症/失眠症/痹症 是口语级症后缀(咳嗽症等不常用但同理)——剥掉后重试。
  if (compact.endsWith("症")) {
    const re = resolveTcmDiseaseName(compact.slice(0, -1));
    if (re && re.status !== "unverified") return re;
  }
  // 前缀回退:慢性荨麻疹/功能性便秘 这类病程前缀不改变病名身份(西医名自然进不来,因为西医名不在词表)。
  const stripped = compact.replace(/^(慢性|急性|原发性|原发|继发性|继发|功能性|习惯性|一期|二期|三期|早期|晚期|突发性|青春期|老年性|更年期|新鲜|产后|外伤性)+/, "");
  if (stripped && stripped !== compact) {
    const re = resolveTcmDiseaseName(stripped);
    if (re && re.status !== "unverified") return re;
  }
  // 融合写法前缀扫描:「胸痹心悸」「脘腹痛」无分隔符的连写,取词表内最长前缀名(≥2字)归一。
  for (const length of DISEASE_PREFIX_LENGTHS) {
    if (length >= compact.length) continue;
    const key = compact.slice(0, length);
    const entry = DISEASE_CANONICAL.get(key) ?? DISEASE_ALIAS.get(key);
    if (!entry) continue;
    const extension = entry.category === "临床扩展";
    return { canonical: entry.canonical, status: extension ? "extension" : "standard_alias", temporary: entry.temporary === true };
  }
  const original = typeof value === "string" ? value.trim() : "";
  return original ? { canonical: original, status: "unverified", temporary: false } : undefined;
}

// 高血压、2型糖尿病两条按**整个名称**归一（2026-10-19）。此前是子串匹配，名字里带「高血压」就整条改成「高血压」：
// 高血压急症、继发性高血压、高血压脑病、高血压性脑出血、高血压肾损害都成了「高血压」，鉴别去重又把几行并成一行
//（验收集 D 319 份输出里 24 处；X-D-0154 主诊断「高血压急症」交付成「高血压」）。同理「2型糖尿病酮症酸中毒」会成
//「2型糖尿病」。失眠、睡眠呼吸暂停、不宁腿保留子串写法：带把握度尾巴（「慢性-失眠障碍倾向」）与包在鉴别句子里的
//（「…需排除阻塞性睡眠呼吸暂停」）要归到同一身份，含这几个词的名称说的就是这个病。
const WESTERN_DIAGNOSIS_RULES: readonly TerminologyRule[] = [
  { pattern: /(?:慢性|非器质性).*失眠|失眠.*(?:慢性|非器质性)/, canonical: "慢性失眠" },
  { pattern: /失眠(?:障碍|综合征|症)?/, canonical: "失眠障碍" },
  { pattern: /^(?:原发性)?高血压(?:病)?$/, canonical: "高血压" },
  { pattern: /^(?:2型|二型)糖尿病$/, canonical: "2型糖尿病" },
  { pattern: /阻塞性睡眠呼吸暂停(?:低通气)?(?:综合征)?|OSA/, canonical: "阻塞性睡眠呼吸暂停" },
  { pattern: /不宁腿(?:综合征)?|RLS/, canonical: "不宁腿综合征" },
] as const;

type TerminologyRule = {
  pattern: RegExp;
  canonical: string;
};

function canonicalFromRules(value: string, rules: readonly TerminologyRule[]): string | undefined {
  const compact = compactTerm(value);
  return rules.find((rule) => rule.pattern.test(compact))?.canonical;
}

export function canonicalWesternDiagnosisName(value: unknown): string {
  const original = typeof value === "string" ? value.trim() : "";
  return canonicalFromRules(original, WESTERN_DIAGNOSIS_RULES) || original;
}

/**
 * Differential rows are diagnostic identities, not free-form conclusions. A provider can wrap a
 * governed disease name in prose (for example, "症状待查，需排除阻塞性睡眠呼吸暂停") and also emit the
 * same disease as a standalone row. Resolve both to the same canonical identity so downstream
 * de-duplication and contract checks cannot mistake wording variation for two diagnoses.
 */
export function canonicalWesternDifferentialName(value: unknown): string {
  return canonicalWesternDiagnosisName(value);
}

export function westernDifferentialIdentity(value: unknown): string {
  return compactTerm(canonicalWesternDifferentialName(value));
}

const TEXTBOOK_DISEASE_NAMES = new Set<string>((textbookDiseaseNamesJson as { names: string[] }).names);
/**
 * 教材节名是西医病名、教材在该节定义里写明「属中医学“X”范畴」的：交付时中医病名栏写 X（血栓闭塞性脉管炎 → 脱疽，股骨头缺血性坏死 → 骨蚀）。
 * 表由 scripts/build-tcm-textbook-disease-names.mjs 从教材对照表生成（每条带书名、行号、原句），不手写。
 * 教材查表仍用节名：tcm-textbook-syndromes 把这个中医病名登记为该节的别名，按中医病名也能查到同一批证型。
 */
const TEXTBOOK_SECTION_TCM_NAME = new Map<string, string>(
  Object.entries((textbookDiseaseNamesJson as { tcmNameBySectionName?: Record<string, string> }).tcmNameBySectionName || {}),
);
const TEXTBOOK_WESTERN_TCM_NAME = new Map<string, string>(
  Object.entries((textbookDiseaseNamesJson as { tcmNameByWesternName?: Record<string, string> }).tcmNameByWesternName || {}),
);

/** 教材节名 → 交付用的中医病名；不是「西医节名」时原样返回。 */
export function textbookSectionDeliveryName(sectionName: string): string {
  const name = String(sectionName || "").trim();
  return TEXTBOOK_SECTION_TCM_NAME.get(name) || (!TEXTBOOK_DISEASE_NAMES.has(name) ? TEXTBOOK_WESTERN_TCM_NAME.get(name) : undefined) || sectionName;
}

const TCM_NAMES_OF_WESTERN_DISEASES = new Set([...TEXTBOOK_SECTION_TCM_NAME.values(), ...TEXTBOOK_WESTERN_TCM_NAME.values()]);
/**
 * 「西医病名（中医病名）」并写的取中医病名（第一一四轮，2026-12-23）：提示词把细分候选写成「骨关节炎（可写膝痹）」，模型有时照抄成
 * 「骨关节炎（膝痹）」，原来被当成西医病名重抽一次，反而退成笼统的「痹证」。一边是教材的西医病名、另一边是中医病名才算；
 * 「痹证（项痹）」这类病名带分型的两边都是中医病名，不在此列。
 */
export function tcmNameOfBilingualDisease(value: string): string | undefined {
  const match = /^([^（(）)]{2,})[（(]([^（(）)]{2,})[）)]$/u.exec(value.trim());
  if (!match) return undefined;
  const western = (name: string) => TEXTBOOK_SECTION_TCM_NAME.has(name) || TEXTBOOK_WESTERN_TCM_NAME.has(name);
  const tcm = (name: string) => !western(name) && (TCM_NAMES_OF_WESTERN_DISEASES.has(name) || TEXTBOOK_DISEASE_NAMES.has(name));
  const [, outside, inside] = match;
  return western(outside) && tcm(inside) ? inside : western(inside) && tcm(outside) ? outside : undefined;
}

/**
 * 教材病名是可以直接交付的规范写法（2026-10-13，甲方 10.12 测评）。国标 GB/T 15657 把「头痛」归到「头风病」、
 * 「虚劳」归到「虚劳类病」（后者是分类名）；甲方医生按规划教材对照，标准答案写的是「头痛」「虚劳」。
 * 模型写的病名就是教材的节名（或教材节名加「类病」）时原样保留教材写法，不再归一到国标条目。
 */
function textbookTcmDiseaseName(value: unknown): string | undefined {
  const name = typeof value === "string" ? value.trim().replace(/类病$/u, "") : "";
  return name && TEXTBOOK_DISEASE_NAMES.has(name) ? name : undefined;
}

const TEXTBOOK_DISEASE_SUBTYPES = (diseaseSubtypeSource as { diseases: Record<string, Record<string, string[]>> }).diseases;

export function canonicalTcmDiseaseName(
  value: unknown,
  context: TerminologyReasoning,
): string | undefined {
  // 按部位分节的病写到具体一型（「血证（鼻衄）」，交付面 delivered-surface 写的，第三十七轮）：病名与分型都在分型表里时原样保留，不归一回「血证」。
  const subtype = typeof value === "string" ? value.trim().match(/^(.+?)（([^）]+)）$/u) : null;
  if (subtype && (TEXTBOOK_DISEASE_SUBTYPES[subtype[1]]?.[subtype[2]] || (diseaseRefinementEnabled() && isEvidenceDiseaseSubtype(subtype[1], subtype[2])))) return value as string;
  const bilingual = typeof value === "string" ? tcmNameOfBilingualDisease(value) : undefined;
  if (bilingual) return bilingual;
  const textbook = textbookTcmDiseaseName(value);
  if (textbook) return textbookSectionDeliveryName(textbook);
  const byWesternEquivalent = TEXTBOOK_WESTERN_TCM_NAME.get(typeof value === "string" ? value.trim() : "");
  if (byWesternEquivalent) return byWesternEquivalent;
  const resolved = resolveTcmDiseaseName(value);
  // 国标正名本身是教材的西医节名、教材写明它属哪个中医病的（「原发性骨质疏松症」归到国标正名骨质疏松症 → 骨痿，第五十七轮）：
  // 与上面按教材节名交付走同一张表，不因写法先落到国标就把西医节名原样交付。
  if (resolved && resolved.status !== "unverified") return TEXTBOOK_SECTION_TCM_NAME.get(resolved.canonical) || resolved.canonical;
  // Do not turn a Western diagnosis or a short-lived symptom into a TCM disease automatically.
  // The compatibility fallback only recovers legacy outputs that mixed the disease name into the
  // syndrome field (for example "失眠（心脾两虚证）")——在证型串里做最长词表名包含扫描。
  const contained = longestLexiconNameContained(context.overview.primarySyndrome);
  if (contained) return contained;
  return resolved?.canonical || undefined;
}

/** 在自由文本(证型串)中找被包含的最长词表病名;只回正名,别名命中时归到其正名。 */
function longestLexiconNameContained(value: unknown): string | undefined {
  const compact = compactTerm(value);
  if (!compact) return undefined;
  let best: string | undefined;
  for (const [key, entry] of DISEASE_CANONICAL) {
    if (key.length >= 2 && compact.includes(key) && !entry.temporary) {
      if (!best || key.length > compactTerm(best).length) best = entry.canonical;
    }
  }
  if (best) return best;
  for (const [key, entry] of DISEASE_ALIAS) {
    if (key.length >= 2 && compact.includes(key) && !entry.temporary) {
      if (!best || entry.canonical.length > best.length) best = entry.canonical;
    }
  }
  return best;
}

export function withCanonicalClinicalTerminology<T extends TerminologyReasoning>(
  reasoning: T,
): T {
  if (!rewriteAllowed("ct.canonicalTerms")) return reasoning;
  // 主诊断归一时保留「待查/待排」：「阻塞性睡眠呼吸暂停低通气综合征待查」按子串归成「阻塞性睡眠呼吸暂停」就把病名核对与依据核对
  // 定下的待查丢了（第四十六轮重跑 C085：依据写「尚缺多导睡眠监测」，病名成了确诊写法）。鉴别行的身份归一不带这一层（它只用于去重）。
  const rawPrimary = String(reasoning.westernDiagnosis.primary.name || "").trim();
  const pending = /待[查排]$/u.exec(rawPrimary)?.[0] || "";
  const canonicalPrimary = canonicalWesternDiagnosisName(rawPrimary);
  const westernName = pending && canonicalPrimary && !canonicalPrimary.endsWith(pending) ? `${canonicalPrimary}${pending}` : canonicalPrimary;
  const normalized = {
    ...reasoning,
    westernDiagnosis: {
      ...reasoning.westernDiagnosis,
      primary: {
        ...reasoning.westernDiagnosis.primary,
        name: westernName || reasoning.westernDiagnosis.primary.name,
      },
      ...(reasoning.westernDiagnosis.differentials
        ? {
            differentials: reasoning.westernDiagnosis.differentials.map((item) => ({
              ...item,
              name: canonicalWesternDifferentialName(item.name) || item.name,
            })),
          }
        : {}),
    },
  };
  const tcmDiseaseName = canonicalTcmDiseaseName(normalized.overview.tcmDiseaseName, normalized);
  const location = normalized.pathogenesis?.locationDifferentiation;
  const nature = normalized.pathogenesis?.natureDifferentiation;
  const therapy = normalized.therapy;
  const canonicalList = (
    values: string[] | undefined,
    canonicalize: (value: string) => { canonical: string } | undefined,
  ) => Array.isArray(values)
    ? [...new Set(values.map((value) => canonicalize(value)?.canonical || value.trim()).filter(Boolean))]
    : values;
  const natureColumns = nature ? {
    ...nature,
    items: canonicalList(nature.items, canonicalTcmNatureTerm),
    rootDeficiency: canonicalList(nature.rootDeficiency, canonicalTcmNatureTerm),
    branchExcess: canonicalList(nature.branchExcess, canonicalTcmNatureTerm),
  } : undefined;
  if (natureColumns) classifyNatureColumns(natureColumns);
  return {
    ...normalized,
    overview: {
      ...normalized.overview,
      ...(tcmDiseaseName ? { tcmDiseaseName } : {}),
    },
    ...(normalized.pathogenesis ? {
      pathogenesis: {
        ...normalized.pathogenesis,
        ...(location ? {
          locationDifferentiation: {
            ...location,
            items: canonicalList(location.items, canonicalTcmLocationTerm),
          },
        } : {}),
        ...(nature ? {
          natureDifferentiation: natureColumns,
        } : {}),
      },
    } : {}),
    // Do not invent a cross-case treatment principle when terminology normalization misses.
    // The original value must reach the M03 repair contract, which can request a clinically
    // supported principle instead of silently turning every case into “因人制宜”.
    ...(therapy ? { therapy } : {}),
  } as T;
}

// 证名合法性与既有病名/证名术语归一放在同一个模块；只核对整名，不用子串猜证。
const syndromeNameKey = (name: string) => name.normalize("NFKC").trim().replace(/证$/u, "");
const GOVERNED_SYNDROME_NAMES = new Set([
  ...[...syndromeLexicon.entries, ...syndromeLexicon.clinicalExtensions]
    .filter((entry) => entry.termClass !== "category_heading")
    .flatMap((entry) => [entry.canonical, ...entry.aliases]),
  ...[...textbookSyndromes.rows, ...textbookSupplement.rows].map((row) => row.syndromeName),
  ...diagnosticsSyndromes.entries.map((entry) => entry.name),
  ...Object.keys(diagnosticsSyndromes.aliases),
  ...compositeNames.rules.map((rule) => rule.composite),
  ...jingfangPatterns.patterns.flatMap((row) => [row.syndromeName, row.patternName]),
].filter(Boolean).map(syndromeNameKey));

/** 核对受治理来源里的整名；裸肾虚和病名分型不作为可交付证名。 */
export function governedSyndromeName(name: string): boolean {
  if (syndromeNamePolicy.bareLabels.includes(syndromeNameKey(name))) return false;
  return GOVERNED_SYNDROME_NAMES.has(syndromeNameKey(name));
}

export const GOVERNED_NEUTRAL_SYNDROME_NAMES = syndromeNamePolicy.neutralNames.filter(governedSyndromeName);

/** 证名没有定寒热虚实：类目中性名（肺气上逆证…），或只定了外感风邪（风邪犯肺证…）。选方分寸与加减补位共用这一处。 */
export const syndromeWithoutColdHeat = (name: string): boolean =>
  (GOVERNED_NEUTRAL_SYNDROME_NAMES as readonly string[]).includes(name) || undifferentiatedExteriorName(name);

/** 稀疏病历兜底用的类目中性证名（心神不宁证、气机失调证…）：寒热虚实本来就没判。 */
export function neutralCategorySyndromeName(name: string): boolean {
  const key = name.trim().replace(/证$/u, "");
  return syndromeNamePolicy.categoryNames.some((category) => category.replace(/证$/u, "") === key);
}

/** 确定性同义改名；不补证素、不推兼证，歧义原名交给遥测。 */
export function governedSyndromeReplacement(name: string, natures: readonly string[], analysis: string): string | undefined {
  if (governedSyndromeName(name)) return undefined;
  // 同名命中多个虚性方向时保留歧义，不按规则顺序擅选一个。
  const replacements = new Set<string>();
  for (const rule of syndromeNamePolicy.renames) {
    if (!rule.from.some((from) => syndromeNameKey(from) === syndromeNameKey(name))) continue;
    if ("requiresNature" in rule && !rule.requiresNature?.every((label) => natures.some((item) => item.includes(label)))) continue;
    if ("requiresAnalysis" in rule && !rule.requiresAnalysis?.some((phrase) => analysis.includes(phrase))) continue;
    if (governedSyndromeName(rule.to)) replacements.add(rule.to);
  }
  return replacements.size === 1 ? [...replacements][0] : undefined;
}

/**
 * 模型把病名加括号当证名（「感冒（湿滞中焦、气机不畅）」，第四十九轮 r49d rt-621376）或写成几个病机短语时：取括号里（没有括号取去掉末尾「证」的部分）
 * 第一个能对上受治理证名的病机短语——原样，或只把邪气停滞类的动词互换（滞/阻/困/蕴/郁）——如「湿滞中焦」→ 湿困中焦证。对不上返回 undefined。
 * 只换动词，不添病性、病位，不选别的证。
 */
const STAGNATION_VERBS = ["滞", "阻", "困", "蕴", "郁"];
export function governedSyndromeFromMechanismPhrases(name: string, disease = "", recordText = ""): string | undefined {
  const policy = diseaseNeutralPolicy(disease);
  const supported = policy ? supportedDiseaseNeutralName(disease, recordText, true) : undefined;
  const raw = String(name || "").trim();
  const inner = (raw.match(/[（(]([^）)]+)[）)]/u)?.[1] || raw).replace(/证$/u, "");
  const phrases = inner.split(/[、，,；;]|和|及|与|兼/u).map((phrase) => phrase.trim()).filter((phrase) => phrase.length >= 3 && phrase.length <= 6);
  for (const phrase of phrases) {
    const variants = [phrase, ...[...phrase].flatMap((char, index) => STAGNATION_VERBS.includes(char)
      ? STAGNATION_VERBS.filter((verb) => verb !== char).map((verb) => phrase.slice(0, index) + verb + phrase.slice(index + 1)) : [])];
    for (const variant of variants) {
      const named = `${variant}证`;
      if (!governedSyndromeName(named)) continue;
      return supported || named;
    }
  }
  return undefined;
}

/** 解释中的证名允许省去「证」字；只在明确命名位置同步，普通病机词不替换。 */
export function renamedSyndromeMentions(text: string, from: string, to: string): string {
  const full = from.endsWith("证") ? text.split(from).join(to)
    : text.replace(new RegExp(`${from}(?=$|[\\s，,。；;、：:）)])`, "gu"), to);
  if (!from.endsWith("证")) return full;
  return full.replace(new RegExp(`(${syndromeNamePolicy.namingPrefixPattern})${from.slice(0, -1)}(?=$|[\\s，,。；;、：:）)])`, "gu"), `$1${to}`);
}
