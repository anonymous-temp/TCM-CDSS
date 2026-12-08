// 流派条目库的类型约定（第七十三轮，r1094）。
//
// 条目库是离线从各流派原著压出来的：每条「论断」带逐字原文、所在书与篇章、成立条件与例外；
// 同一流派里讲同一个方（或同一个证、同一味药）的论断并成一条「条目」。做法参考 InsightPro
// （arXiv 2611.40962）：不训练模型，推理时先从条目里闭集挑选，再把挑中的放进提示词。
//
// 生成器：scripts/lineage-entries/build-entries.mjs（输入是建库流水线导出的条目卡，见该目录 README）。
// 产物：src/data/lineage-entries/<流派码>.json 与 manifest.json —— 只能由服务端经文件系统读取
// （lineage-entry-library.server.ts），不得被任何会进浏览器包的模块静态 import。
//
// 本文件只有类型和纯常量，可被两端引用。

/** 条目讲的是哪一类事。 */
export type LineageEntryAspect =
  | "方证" // 某方的适用表现；同一条目下挂该方的加减、禁忌、煎服、方解
  | "证治" // 某个证、病机或病的辨识与治法（没有落到单一方）
  | "用药" // 某味药在该派里的用法与指征
  | "禁忌" // 不依附于某一方的治禁、误治
  | "纲要" // 学说性的总纲（含该派何时适用的判据）
  | "鉴别" // 相近病证、方证之间的区别点
  | "预后";

/** 一条论断在所属条目里承担的部分。 */
export type LineagePositionPart = "识证" | "治法" | "加减" | "禁忌" | "煎服" | "方解" | "用药" | "论" | "鉴别" | "预后";

/** 同一条目内各论断之间的关系。 */
export type LineagePositionRole = "一般" | "细化" | "例外" | "相反" | "引述";

/** 论断的来历：extracted＝流水线从原著抽出并经程序逐字核对；curated＝此前人工/逐条核对过的旧知识并入。 */
export type LineagePositionOrigin = "extracted" | "curated";

export interface LineageEntryFormula {
  /** 受治理的方名写法（能对上方剂目录或原方组成表时用其写法，否则用原文写法）。 */
  name: string;
  /** 该方的出处书名（不带书名号）；不知道时为空串。 */
  book: string;
  /** 区分同书同名方的篇章或原方组成变体。 */
  variant?: string;
  /** 供查阅的原书。book 留空时，这一版不进入按书锁方。 */
  sourceBook?: string;
  /** 有同名异方，尚不能从现有引文确定组成身份。 */
  unverifiedVariant?: boolean;
  /** 原文里的写法（与 name 不同时才列）。 */
  written?: string[];
  /** 受治理方剂目录里的条目 ID（有才写）。 */
  catalogId?: string;
  /** 目录是否允许按方名锁定并编译剂量（生成时的快照，运行时仍以目录为准）。 */
  compilable?: boolean;
}

export interface LineageEntryPosition {
  /** 条目内序号，从 1 起；与条目 id 合起来唯一。 */
  n: number;
  part: LineagePositionPart;
  /** 白话转述（一句，自足）。 */
  says: string;
  /** 成立所依据的表现（原文写法）。 */
  signs: string[];
  /** 原文明说没有的表现。 */
  neg: string[];
  /** 其余成立条件（承上前提并入）。 */
  when: string[];
  /** 原文明说的例外。 */
  except: string[];
  /** 加减或禁忌的动作，如「加：附子」「禁：汗」。 */
  act: string[];
  /** 逐字原文（生成时已在所据版本里核对）。 */
  quote: string;
  /** 同版问句的原文、行号及其提供的证据；答句另有分支时，必要前提须独立核实。 */
  question?: { line: number; quote: string; signs: string[]; when: string[]; dz: string[]; requiredPremises: string[] };
  /** 本方或本论断所在的原文分支。 */
  branch?: string;
  /** 本条分支待复核，保留原文供查阅。 */
  needsReread?: boolean;
  /** 原文明写的病名、病机。 */
  dz?: string[];
  mech?: string[];
  /** 书名（不带书名号）。 */
  book: string;
  /** 篇章或条文标题。 */
  sec: string;
  /** 说话者：本文 / 自注 / 某氏注 / 引：某书。 */
  spk: string;
  role: LineagePositionRole;
  origin: LineagePositionOrigin;
  /** 建库登记的书目 ID 与原文件行号，供回查。 */
  workId: string;
  line: number;
}

export interface LineageEntry {
  /** `L:<流派码>:<内容指纹>`，随库版本稳定；只在服务端与模型临时键里出现，不进任何对外字段或医生可见文字。 */
  id: string;
  lineage: string;
  aspect: LineageEntryAspect;
  /** insight＝论断条目；problem＝疑难条目（同一对象下该派内部或他家有相反说法）。 */
  kind: "insight" | "problem";
  title: string;
  formulas: LineageEntryFormula[];
  /** 已归一到饮片身份的药名。 */
  herbs: string[];
  /** 已归一到教材病名的病名；归一不了的保留原文写法。 */
  diseases: string[];
  /** 证、病机、病位词（原文写法）。 */
  patterns: string[];
  /** 治法词（原文写法）。 */
  methods: string[];
  /** 条目层面的辨识表现并集（来自各「识证」论断），供检索。 */
  signs: string[];
  positions: LineageEntryPosition[];
  /** domain＝该派内有两部以上互不转抄的书支持；case＝只有一部书。 */
  tier: "domain" | "case";
  /** 独立来源书数。 */
  support: number;
  /** 引到本条目对象的医案数（该派医案书）。 */
  cases: number;
  /** 特殊标记：applicability＝该派「何时适用／何时不适用」的判据。 */
  tags?: string[];
}

export interface LineageEntryWork {
  workId: string;
  title: string;
  author: string;
  era: string;
  tier: string;
  /** 来源类型：classic 原著 / commentary 注本 / cases 医案集 / compilation 汇编 / critique 他家驳论 / cited 今人资料（第七十四轮起）。 */
  sourceType?: string;
  /** 所据版本说明（本机录文 / 公开网络录文及网址）。 */
  textBasis: string;
}

export interface LineageEntryFile {
  schemaVersion: "tcm-lineage-entries-v1";
  lineage: string;
  /** 内容指纹（条目与论断的稳定哈希），进缓存键。 */
  version: string;
  generatedAt: string;
  works: LineageEntryWork[];
  entries: LineageEntry[];
}

export interface LineageEntryManifest {
  schemaVersion: "tcm-lineage-entries-manifest-v1";
  generatedAt: string;
  lineages: Record<string, { version: string; entries: number; positions: number; works: number; formulaEntries: number }>;
}

/** 一次挑选里，小模型对候选条目与本例关系的分类。 */
export type LineageEntryRelation = "direct" | "general" | "mismatch";

/** 本例表现与条目表现的一处对应：病历原话须逐字可核。 */
export interface LineageEntryMatch {
  /** 条目里的表现或条件（原文写法）。 */
  sign: string;
  /** 病历里的连续原话。 */
  recordQuote: string;
}

/** 与方证论断分开的原著描述及已核见证。 */
export interface LineageDescriptionReading {
  conceptId: string;
  concept: string;
  kind: "disease" | "pattern";
  book: string;
  section?: string;
  line: number;
  quote: string;
  matched: LineageEntryMatch[];
  conflicts: LineageEntryMatch[];
  premisesMet: boolean;
  supports: boolean;
}

export interface LineageDescriptionSupport {
  position: number;
  diseaseId?: string;
  source: "dz" | "section";
  mainEvidence: LineageEntryMatch;
  readings: LineageDescriptionReading[];
}

/** 挑中的条目（已过服务端核对），供提示词与采用判定使用。 */
export interface LineageEntryPick {
  /** 提示词里给模型看的临时编号，如「条目1」；只在本次请求内有效。 */
  label: string;
  entry: LineageEntry;
  relation: LineageEntryRelation;
  /** 本例与条目相符之处。 */
  matched: LineageEntryMatch[];
  /** 本例与条目相反之处（mismatch 的依据）。 */
  conflicts: LineageEntryMatch[];
  /** 选入提示词的论断序号（entry.positions[].n）。 */
  positions: number[];
  /** 逐条核对时判定：这条原著所治的就是本例主诉这件事（古今说法不同时字面对不上，由核对模型判断）。 */
  treatsComplaint?: boolean;
  /** 由本条论断的病名对上本例主诉时所据原话。 */
  mainEvidence?: LineageEntryMatch;
  /** 原著辨识要点与本例实据，供辨证提示使用。 */
  lensReadings?: import("./lineage-lens").LineageLensReading[];
  /** 经本派原著病或证描述核实的论断。 */
  viaDescription?: LineageDescriptionSupport[];
  /** 本派自创或逐首核对过归属的方（出处是本派著作）。 */
  ownSchool?: boolean;
  /**
   * 这首方在该派书里的某一句识证论断对上了主诉主症（病历原话经核对属同一表现或病名），且那一句没有与病历相反的表现或前提。
   * 是「这首方的主治覆盖本例主诉」的原著依据，不等于「本例相符」（后者要同一句两处表现对上）。只供锁方前的覆盖核对用，不进提示词。
   */
  complaintSupported?: boolean;
}

/** 模型回写并经服务端核对后的采用记录。 */
export interface LineageEntryAdoption {
  label: string;
  entryId: string;
  relation: LineageEntryRelation;
  /** 该条目所指、且与最终选方一致的方（方名＋出处）。 */
  formulas: LineageEntryFormula[];
}

/** 只在本次请求内有效的「该派条目许可范围」：采用的 direct 方证条目所指的方。 */
export interface LineageEntryScope {
  lineage: string;
  /** 许可的方：方名（受治理写法）＋出处书。 */
  formulas: ReadonlyArray<{
    name: string;
    book: string;
    catalogId?: string;
    /** 挑选时已核对：与本例相符的病历原话里有主诉主症。锁方前的「方须覆盖本病或主诉」可据此成立（方证条目本身就是该方治这组表现的原著依据）。 */
    coversComplaint?: boolean;
  }>;
  /** 来源条目 ID。 */
  entryIds: readonly string[];
}

export const LINEAGE_ENTRY_SCHEMA_VERSION = "tcm-lineage-entries-v1" as const;
