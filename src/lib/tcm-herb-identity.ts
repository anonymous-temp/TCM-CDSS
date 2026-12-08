import { boundedStringMemo } from "./pure-memo";
import herbIdentityJson from "../data/tcm-herb-identity-catalog.json" with { type: "json" };
import preparationMorphologyJson from "../data/tcm-herb-preparation-morphology.source.json" with { type: "json" };

// 第七十轮：纯函数缓存放在文件开头，模块初始化时的调用也能用（不进暂时性死区）。
const resolveGovernedTcmHerbIdentityCached = boundedStringMemo((value: string) => resolveGovernedTcmHerbIdentityUncached(value));
export type GovernedHerbIdentityStatus =
  | "exact_standard_name"
  | "unique_high_confidence"
  | "unique_source_backed"
  | "source_backed_clinical_extension"
  | "source_backed_preparation_form"
  | "unique_mapping_requires_review"
  | "ambiguous"
  | "unmapped";

export type GovernedHerbIdentityResolution = {
  inputName: string;
  canonicalName?: string;
  suggestedCanonicalName?: string;
  status: GovernedHerbIdentityStatus;
  candidates: string[];
  preparation?: string;
  medicinalPart?: string;
  doseCanonicalName?: string;
};

type ResolutionRow = {
  canonicalName: string | null;
  status: Exclude<GovernedHerbIdentityStatus, "unmapped">;
  autoResolvable?: boolean;
  candidates?: string[];
  preparation?: string;
  medicinalPart?: string;
  doseCanonicalName?: string;
};

const RAW_RESOLUTION_INDEX = herbIdentityJson.resolutionIndex as Readonly<Record<string, ResolutionRow>>;

/**
 * 查询键与输入走同一套 NFKC 归一（2026-09-28）。identityInput 会把全角括号转成半角，而药典有
 * 8 个正名自带全角括注——延胡索（元胡）、土鳖虫（䗪虫）、冰片（合成龙脑）等——于是**正名查不到
 * 自己**：模型照抄正名「延胡索（元胡）」写进处方，编译器判「药味身份尚未进入标准名目录」
 * （本机 4,877 味处方药里 21 味）。原键保留，归一后的键只在不冲突时补入。
 */
const RESOLUTION_INDEX: Readonly<Record<string, ResolutionRow>> = (() => {
  const index: Record<string, ResolutionRow> = { ...RAW_RESOLUTION_INDEX };
  for (const [key, row] of Object.entries(RAW_RESOLUTION_INDEX)) {
    const normalized = identityInput(key);
    if (normalized && normalized !== key && !(normalized in RAW_RESOLUTION_INDEX)) index[normalized] = row;
  }
  return index;
})();

function identityInput(value: unknown): string {
  return String(value ?? "").normalize("NFKC").replace(/\s+/g, "").trim();
}

/**
 * 药名身份不可判定：单个汉字。
 *
 * 现代饮片规范名没有单字的。目录里出现的单字有两个来源——古籍抽取丢字（源书 GB18030，
 * 生僻字丢失后「黄芪」只剩「黄」），以及古文本身的简写（《医方集解》写「桂」）。
 * 两者性质相同：**这一味到底是什么药，从名字判不出来**。「黄」可以是黄芪/黄芩/黄连/大黄，
 * 「桂」可以是肉桂/桂枝——猜错就是开成方向相反的药。
 *
 * 判据放在 T9 这一层，是因为身份解析是剂量、功用、存在性三条路径共同的入口；
 * 放在任何一条下游都会漏另外两条。构建期 python 侧有同名同集断言（test:herb-name-identity）。
 */
export function isIdentityIndeterminateHerbName(value: unknown): boolean {
  const raw = identityInput(value);
  if (!raw) return false;
  return [...raw].length === 1 && /[一-鿿]/.test(raw);
}

type PreparationMorphology = {
  minBaseLength?: number;
  prefixes: string[];
  suffixes: Array<{ suffix: string; preparation: string }>;
  twoFormMarkers?: { prefix: string; followers: string[] };
  noPreparationMergeBases?: { names: string[] };
};
const PREPARATION_MORPHOLOGY = preparationMorphologyJson as unknown as PreparationMorphology;
const PREPARATION_PREFIXES = [...new Set(PREPARATION_MORPHOLOGY.prefixes)].sort((a, b) => b.length - a.length || a.localeCompare(b));
const NO_PREPARATION_MERGE = new Set(PREPARATION_MORPHOLOGY.noPreparationMergeBases?.names || []);

/** 炮制前缀（从长到短），供需要「去掉炮制写法」的读者共用；不要再在各模块里各写一份前缀正则。 */
export function governedHerbPreparationPrefixes(): readonly string[] {
  return PREPARATION_PREFIXES;
}

/**
 * 几种写法都认得时取规范名：自己就是身份目录正名的那个（炙甘草）排在构词出来的写法（蜜甘草）前面，其余照原顺序（第五十三轮：
 * 构词规则让「蜜＋任何药名」都认得之后，按「认得就用」挑写法会把药典名炙甘草换成蜜甘草）。
 */
export function preferStandardHerbNames(candidates: readonly string[]): string[] {
  const isStandard = (name: string) => resolveGovernedTcmHerbIdentity(name).canonicalName === identityInput(name);
  return [...candidates.filter(isStandard), ...candidates.filter((name) => !isStandard(name))];
}

/** 「生熟地」「生炙草」这类两种规格并写：「生」后紧跟另一个炮制字或「熟」。 */
export function isTwoFormPreparationName(prefix: string, rest: string): boolean {
  const twoForm = PREPARATION_MORPHOLOGY.twoFormMarkers;
  return Boolean(twoForm && prefix === twoForm.prefix &&
    (twoForm.followers.some((follower) => rest.startsWith(follower)) || PREPARATION_PREFIXES.some((other) => rest.startsWith(other))));
}

/**
 * 「炮制写法＋药名」「药名＋炭/片」的原药行。规则与构建期 split_prepared_herb_name 逐条相同：前缀从长到短逐个试，
 * 余下部分至少两个字、在身份目录里可自动解析且非歧义才成立；「生熟地」「生炙草」这类两种规格并写的不成立。
 */
export function preparedHerbNameBase(value: unknown): { row: ResolutionRow; base: string; preparation: string } | undefined {
  const name = identityInput(value);
  const minBase = PREPARATION_MORPHOLOGY.minBaseLength ?? 2;
  // 不合并名单只管炮制品（炒神曲、焦神曲）；「生」是生品，等于原药本身。
  const usable = (candidate: string, prefix = "") => {
    if ([...candidate].length < minBase || isIdentityIndeterminateHerbName(candidate) || (NO_PREPARATION_MERGE.has(candidate) && prefix !== "生")) return undefined;
    const row = RESOLUTION_INDEX[candidate];
    return row && row.autoResolvable && row.canonicalName && row.status !== "ambiguous" ? row : undefined;
  };
  for (const prefix of PREPARATION_PREFIXES) {
    if (!name.startsWith(prefix) || name.length <= prefix.length) continue;
    const rest = name.slice(prefix.length);
    // 同一个炮制字叠写（炒炒白术）不是构词；「生熟地」「生炙草」是两种规格并写。
    if (rest.startsWith(prefix) || isTwoFormPreparationName(prefix, rest)) continue;
    const direct = usable(rest, prefix);
    if (direct) return { row: direct, base: rest, preparation: prefix };
    if (rest.endsWith("片")) {
      const sliced = usable(rest.slice(0, -1), prefix);
      if (sliced) return { row: sliced, base: rest.slice(0, -1), preparation: prefix };
    }
  }
  for (const { suffix, preparation } of PREPARATION_MORPHOLOGY.suffixes) {
    if (!name.endsWith(suffix) || name.length <= suffix.length) continue;
    const base = name.slice(0, -suffix.length);
    // 同一后缀叠写（荆芥穗炭炭）不是构词：第五十三轮实测，原方炮制改名把模型已写成「荆芥穗炭」的再接一个「炭」，此前只因这个名字认不出才没改成。
    if (base.endsWith(suffix)) continue;
    const row = usable(base);
    if (row) return { row, base, preparation };
  }
  return undefined;
}

/**
 * 教材常用药、原方写的是原药名（川乌），已锁定方的编制基准写的是药典炮制品（制川乌）：同一味药以编制基准那个写法为准。
 * 返回承接这一原药名的基准写法；基准里没有它的炮制品（或基准写的就是原名本身）时返回 undefined，由调用方照原名判。
 * 第七十八轮：妊娠状态未记录的育龄女性锁了乌头汤，提示词按教材写的「川乌」（药典孕妇禁用）叫模型去掉并改自拟方，
 * 而编制基准与开方核对认的是「制川乌」（药典孕妇慎用，本档照用）——同一味药两处各按各的名字判。
 */
export function baselinePreparedFormOf(rawName: string, baselineNames: readonly string[]): string | undefined {
  const raw = identityInput(rawName);
  if (!raw) return undefined;
  return baselineNames.find((name) => {
    const written = identityInput(name);
    return written !== raw && preparedHerbNameBase(written)?.base === raw;
  });
}

/**
 * T9 is the first and authoritative identity resolver. A multi-target alias remains unresolved;
 * callers may display its candidates for pharmacist confirmation but must never silently choose one.
 */
export function resolveGovernedTcmHerbIdentity(value: unknown): GovernedHerbIdentityResolution {
  if (typeof value !== "string") return resolveGovernedTcmHerbIdentityUncached(value);
  // 缓存里的对象不交给调用方：浅复制，候选数组另复制一份。
  const cached = resolveGovernedTcmHerbIdentityCached(value);
  return { ...cached, candidates: [...cached.candidates] };
}
function resolveGovernedTcmHerbIdentityUncached(value: unknown): GovernedHerbIdentityResolution {
  const inputName = identityInput(value);
  if (!inputName) return { inputName, status: "unmapped", candidates: [] };
  // 单字残片一律按歧义处理：既不给 canonicalName（因此不会被自动配剂量），
  // 也不假装未收录——它确实指向某味药，只是从这个名字判不出是哪一味，须回源或人工裁定。
  // 实测放开的后果：豉→淡豆豉、草→甘草、本→藁本、芎→川芎，四味被静默解析并配上数值区间。
  if (isIdentityIndeterminateHerbName(inputName)) {
    const row = RESOLUTION_INDEX[inputName];
    const candidates = row?.candidates?.length
      ? [...row.candidates]
      : row?.canonicalName
        ? [row.canonicalName]
        : [];
    return { inputName, status: "ambiguous", candidates };
  }
  const row = RESOLUTION_INDEX[inputName];
  if (!row) {
    // 炮制品透明构词兜底（与构建期 split_prepared_herb_name 读同一份 tcm-herb-preparation-morphology.source.json）。
    // 系统自己会写出的名字构建期已逐个入表；这里只接住模型自写、不在任何表里的写法（焦白术、蜜麻黄）。
    const prepared = preparedHerbNameBase(inputName);
    if (!prepared) return { inputName, status: "unmapped", candidates: [] };
    return {
      inputName,
      canonicalName: prepared.row.canonicalName!,
      status: "source_backed_preparation_form",
      candidates: [],
      preparation: prepared.preparation,
      ...(prepared.row.medicinalPart ? { medicinalPart: prepared.row.medicinalPart } : {}),
      ...(prepared.row.doseCanonicalName ? { doseCanonicalName: prepared.row.doseCanonicalName } : {}),
    };
  }
  if (row.status === "ambiguous" || !row.canonicalName) {
    return { inputName, status: "ambiguous", candidates: [...(row.candidates || [])] };
  }
  if (!row.autoResolvable) {
    return {
      inputName,
      suggestedCanonicalName: row.canonicalName,
      status: row.status,
      candidates: [row.canonicalName],
    };
  }
  return {
    inputName,
    canonicalName: row.canonicalName,
    status: row.status,
    candidates: [],
    ...(row.preparation ? { preparation: row.preparation } : {}),
    ...(row.medicinalPart ? { medicinalPart: row.medicinalPart } : {}),
    ...(row.doseCanonicalName ? { doseCanonicalName: row.doseCanonicalName } : {}),
  };
}

/**
 * 受治理目录裁定过的「同一味药」规范名，不论能否自动归一（2026-10-19）：白蜜→蜂蜜（中医师裁定「白蜜即蜂蜜」，因作赋形剂、
 * 剂量语义不同而不自动归一）。**只给文字核对用**（方义说「去白蜜…而留蜂蜜」是不是自相矛盾），剂量、配伍、身份锁定一律仍用
 * resolveGovernedTcmHerbIdentity。品种分叉（芍药→白芍/赤芍）没有唯一规范名，返回 undefined。
 */
export function governedTcmHerbAdjudicatedCanonical(value: unknown): string | undefined {
  const row = RESOLUTION_INDEX[identityInput(value)];
  if (!row?.canonicalName || (row.candidates?.length ?? 0) >= 2) return undefined;
  return row.canonicalName;
}

export function isAmbiguousGovernedTcmHerbIdentity(value: unknown): boolean {
  return resolveGovernedTcmHerbIdentity(value).status === "ambiguous";
}

/**
 * 身份分叉：知道是一味药，但落不到唯一一个药典规范名上——歧义且有两个以上受控候选品种。
 *
 * 与 isAmbiguousGovernedTcmHerbIdentity 的区别很要紧，别用错：
 * · 芍药→[白芍,赤芍]、皂角→[大皂角,猪牙皂]、贯众→[狗脊,绵马贯众]、青木香→[木香,防己]
 *   —— 分叉。规范名为空，十八反十九畏、特殊人群门禁、管制毒性排除全按规范名索引，
 *   这一味对每一道安全检查都是隐形的。
 * · 白蜜/沙蜜 status 同样是 ambiguous，但已解析到「蜂蜜」，规范名在、安全检查看得见，
 *   不是分叉。把它们一并当分叉处理只会白挡掉大陷胸丸、猪肤汤，换不来任何安全收益。
 *
 * 与构建期 scripts/build-tcm-governance-tables.py 的 is_variety_forked_link 同一判据，
 * 两侧分叉会让「构建期标可编译、运行时判不可编译」重演。
 */
export function isVarietyForkedHerbIdentity(value: unknown): boolean {
  const resolution = resolveGovernedTcmHerbIdentity(value);
  return resolution.status === "ambiguous" && resolution.candidates.length >= 2;
}
