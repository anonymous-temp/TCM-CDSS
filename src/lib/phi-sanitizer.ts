import clinicalLexemes from "../data/phi-clinical-lexemes.json" with { type: "json" };

const CLINICAL_NAME_COLLISIONS = new Set(clinicalLexemes.terms);
const CLINICAL_LEXEME_FOLLOWERS = new Set(clinicalLexemes.lexemeFollowers);
// 病历抬头规则只认语法源里标了 headerExempt 的词条（目前只有整词「高龄」），不是整张词形表。
const CLINICAL_HEADER_TERMS = new Set(clinicalLexemes.headerTerms);
// 方义起句「方中有人参…」：候选恰为「方中」时的带上下文豁免，见 phi-clinical-lexical-grammar.source.json 的 formulaReading。
const FORMULA_READING_CANDIDATES = new Set(clinicalLexemes.formulaReading.candidates);
const FORMULA_READING_LINKS = new Set(clinicalLexemes.formulaReading.linkChars);
// 跨候选边界的部位词：「左小腹痛」的候选是「左小」，部位词「小腹」被切开；候选之后紧跟「腹」时放行。
const STRADDLE_OPENINGS = new Map<string, Set<string>>();
for (const item of clinicalLexemes.straddleOpenings) STRADDLE_OPENINGS.set(item.candidate, new Set(item.nextChars));
// 比较句「左脉大于右脉」与固定动词「失于调养」：大于/失于横跨候选边界，见语法源的 comparisonReading。
const COMPARISON = clinicalLexemes.comparisonReading;
const COMPARATIVES = new Set(COMPARISON.comparatives);
const COMPARISON_EXCLUDED_HEADS = new Set(COMPARISON.excludedHeads);
const FIXED_YU_VERB_TAILS = new Set(COMPARISON.fixedVerbTails);
const YU_VISIT_CUE = new RegExp(`^于(?:${COMPARISON.visitCues.join("|")}|\\d)`, "u");
const FORMULA_READING_OPENERS = new Set(clinicalLexemes.formulaReading.openers);
// 药性类别词是开放的（润肠之品、温补之品、活血化瘀之品），按构词认：有 + 1–6 字 + 之品/之药（不认「药物」：「有服用降压药物史」是病史）。
const FORMULA_READING_OBJECT = new RegExp(`^[\\u4e00-\\u9fa5]{1,6}(?:${clinicalLexemes.formulaReading.objectSuffixes.join("|") || "(?!)"})`);

const OCCUPATION_GROUPS: Array<[RegExp, string]> = [
  [/(?:医生|医师|护士|药师|医务|护理)/, "医疗卫生工作"],
  [/(?:教师|老师|教授|讲师|教研)/, "教育工作"],
  [/(?:程序员|开发|工程师|设计师|会计|文员|行政|办公室)/, "室内脑力工作"],
  [/(?:司机|驾驶|快递|外卖|运输)/, "交通运输工作"],
  [/(?:焊工|矿工|化工|喷漆|粉尘|工人|车间|制造)/, "工业生产工作"],
  [/(?:农民|务农|种植|养殖|渔民)/, "农业生产工作"],
  [/(?:厨师|餐饮|食品加工)/, "餐饮工作"],
  [/(?:学生|研究生|本科生|中学生|小学生)/, "学生"],
  [/(?:退休|离休)/, "退休"],
  [/(?:无业|待业)/, "暂未就业"],
];

const GENERALIZED_OCCUPATIONS = new Set([
  ...OCCUPATION_GROUPS.map(([, group]) => group),
  "[职业已泛化]",
]);

/** Preserve clinically relevant exposure category without retaining a rare job title or employer. */
export function generalizeOccupation(value: string | undefined): string | undefined {
  const text = value?.trim();
  if (!text) return undefined;
  if (GENERALIZED_OCCUPATIONS.has(text)) return text;
  for (const [pattern, group] of OCCUPATION_GROUPS) if (pattern.test(text)) return group;
  return "[职业已泛化]";
}

/**
 * 病历抬头姓名（句首中文姓名 + 性别/年龄）的**共享**脱敏。
 *
 * 【为什么单独提出来】服务端 scrubPhi 与浏览器持久化 scrubPersistentPhiText 各自
 * 在共享的 scrubQuasiIdentifierText 之上叠了一套**自己的**姓名规则，两套策略不同：
 * 服务端走上下文模式（句首+性别年龄、患者+姓名、本例+姓名…），浏览器走百家姓枚举。
 * 行为实测（2026-08-16）：
 *   「张伟，男，45岁，主诉胃脘痛3天」   服务端 ✓脱敏 / 浏览器 **✗留存**
 *   「欧阳明月，女，32岁，头痛」        服务端 ✓脱敏 / 浏览器 **✗留存**（复姓不在枚举内）
 *   「本例赵敏既往有高血压」            服务端 ✓脱敏 / 浏览器 **✗留存**
 *   「患者李娜」「姓名：王建国」「身份证号」两侧一致 ✓
 * 浏览器那侧保护的是 **localStorage 里的静态 PHI**——「姓名，男，NN岁」正是标准 HIS
 * 抬头格式，漏掉它意味着患者姓名长期留在浏览器里。
 *
 * 【2026-08-16 只收敛了抬头这一条】当时判断服务端姓名规则有 10+ 条 52 行，全量合并是一次
 * PHI 安全代码大重构，缺乏回归覆盖时做砸比缺口更糟，于是只收敛过度脱敏风险最低的这条。
 *
 * 【2026-08-17 补完其余三条】发布前逐条实测，推翻了「其余只是缺口」的判断——
 * 剩下三条规则**同时**在漏检和过度脱敏两个方向出错，而过度脱敏发生在**送模型路径**上：
 *   主语前缀（本例X）：「本例患儿出现发热」「该患者既往有糖尿病」「病人自诉头痛」被吃；
 *                       浏览器侧则**完全没有**这条规则。
 *   关系前缀（家属X）：「患者自诉头痛，家属补充…」主诉整段被吃；
 *                       同时「家属王强代述」「监护人张伟签字」漏检（动词表没收这两个词）。
 *   中点姓名：外籍译名与维吾尔/藏/蒙姓名两侧都留存。
 * 四条现已全部收敛为本文件的共享导出，两侧共用，修法一致：**姓氏（或中点）正向判定 ∩ 上下文**。
 * 这四条的正反两向都由 test:duplicated-safety-predicates 钉住。
 */
const CHINESE_SURNAME = /(?:赵|钱|孙|李|周|吴|郑|王|冯|陈|褚|卫|蒋|沈|韩|杨|朱|秦|尤|许|何|吕|施|张|孔|曹|严|华|金|魏|陶|姜|戚|谢|邹|喻|柏|水|窦|章|云|苏|潘|葛|奚|范|彭|郎|鲁|韦|昌|马|苗|凤|花|方|俞|任|袁|柳|鲍|史|唐|费|廉|岑|薛|雷|贺|倪|汤|滕|殷|罗|毕|郝|邬|安|常|乐|于|时|傅|皮|卞|齐|康|伍|余|元|顾|孟|黄|和|穆|萧|尹|姚|邵|汪|祁|毛|禹|狄|米|贝|明|臧|计|伏|成|戴|宋|茅|庞|熊|纪|舒|屈|项|祝|董|梁|杜|阮|蓝|闵|席|季|麻|强|贾|路|娄|危|江|童|颜|郭|梅|盛|林|钟|徐|邱|骆|高|夏|蔡|田|樊|胡|凌|霍|虞|万|支|柯|管|卢|莫|房|裘|缪|干|解|应|宗|丁|宣|邓|郁|单|杭|洪|包|诸|左|石|崔|吉|龚|程|嵇|邢|裴|陆|荣|翁|荀|羊|甄|曲|封|储|靳|段|巫|乌|焦|巴|弓|牧|隗|山|谷|车|侯|宓|蓬|全|班|仰|秋|仲|伊|宫|宁|仇|栾|暴|甘|厉|戎|祖|武|符|刘|景|詹|束|龙|叶|幸|司|韶|黎|乔|苍|双|闻|莘|党|翟|谭|贡|劳|逄|姬|申|扶|堵|冉|宰|郦|雍|却|璩|桑|桂|濮|牛|寿|通|边|扈|燕|冀|浦|尚|农|温|别|庄|晏|柴|瞿|阎|连|习|艾|鱼|容|向|古|易|廖|终|步|都|耿|满|弘|匡|国|文|寇|广|禄|阙|东|欧|利|蔚|越|夔|隆|师|巩|厍|聂|晁|勾|敖|融|冷|訾|辛|阚|那|简|饶|空|曾|毋|沙|乜|养|鞠|须|丰|巢|关|蒯|相|查|后|荆|红|游|竺|权|逯|盖|益|桓|公|肖|付|闫|覃|岳|兰|涂|蒙|牟|卓|佟|苟|隋|商|丛|佘|池|苑|邝|官|胥|栗|楚|鄢|谌|粟|冼|蔺|楼|仝|郜|帅|屠|练|漆|卿|索|晋|邸|敬|朴|卜|刁|谈|惠|井|白)/;
/** 复姓：单字姓枚举覆盖不到，实测「欧阳明月，女，32岁」两侧都漏。 */
const CHINESE_COMPOUND_SURNAME = /(?:欧阳|司马|上官|夏侯|诸葛|东方|皇甫|尉迟|公羊|澹台|公冶|宗政|濮阳|淳于|单于|太叔|申屠|公孙|仲孙|轩辕|令狐|钟离|宇文|长孙|慕容|司徒|司空|鲜于|闾丘|子车|亓官|司寇|巫马|公西|颛孙|壤驷|公良|漆雕|乐正|拓跋|夹谷|完颜|赫连|端木|万俟|南宫)/;

/**
 * 主语前缀 + 姓名（「本例赵敏既往有高血压」）。与抬头姓名同一修法：**姓氏枚举 ∩ 上下文**。
 *
 * 服务端原先那条只有「主语前缀 + 2-4 字 + 叙述线索」，没有姓氏正向判定，
 * 实测在**送模型路径**上吃掉临床文本（2026-08-17）：
 *   「本例患儿出现发热」   → 「本例[已脱敏]出现发热」   ← 儿科信号没了
 *   「该患者既往有糖尿病」 → 「该患者[已脱敏]有糖尿病」 ← 「既往」被吃，既往史变成现症
 *   「病人自诉头痛3天」    → 「病人[已脱敏]头痛3天」
 * 「既往」被吃会把 historical 读成 positive——本系统整套临床状态词汇就建立在这个区分上
 * （clinical-state.ts 的 positive/possible/negative/historical/unknown）。
 * 加姓氏判定是**严格改进**：上面四条误伤全部消失，而既有的「本例于夜间发热」这类
 * （于本身是百家姓）在加判定前后同样会误报，不因此变差。
 * 取舍与抬头姓名一致：罕见非百家姓姓氏会漏——显式 patientName 替换与准标识符层仍在其后兜底。
 *
 * 浏览器侧原本**完全没有这条规则**（localStorage 里「本例赵敏」原样留存）。
 * 收敛成共享导出后两侧共用，不再各写各的。
 */
const SUBJECT_PREFIXED_NAME = new RegExp(
  `(本例|该患者|病例|病人|患儿)\\s*((?:${CHINESE_COMPOUND_SURNAME.source}|${CHINESE_SURNAME.source})`
  + "[\\u4e00-\\u9fa5]{1,2}?)"
  + "(?=(?:既往|曾经|曾有|近|昨|今|因|诉|称|反映|表示|出现|发生|患|有|于|睡|入睡|失眠|头痛|头晕|胸痛|腹痛|发热|咳嗽|心悸|就诊|来诊|男|女|\\d{1,3}\\s*岁))",
  "g",
);

const CLINICAL_TEMPORAL_PHRASE = /^于(?:夜间|夜里|昨夜|晨起|清晨|凌晨|今日|今晨|今夜|午后|下午|傍晚)$/;

/** 姓氏字形与常见时相短语重叠时，临床时相优先保留，不把「于夜间」当作姓名。 */
export function isClinicalTemporalPhrase(value: unknown): boolean {
  return typeof value === "string" && CLINICAL_TEMPORAL_PHRASE.test(value.trim());
}

/**
 * 候选串是否受治理临床词形：整词在闭集里，或「双字词形 + 一个功能语素」（全身伴、干咳已、劳累后、皮损位）。
 * 姓名候选是姓氏字 + 1–2 字的贪婪/惰性匹配，临床词后紧跟的一个功能语素会被并入三字候选。
 * 叙述规则、主语前缀（本例X）、关系前缀（患者X）三处共用这一条判据——此前后两处只认整词，
 * 「本例水肿起于眼睑」「本例皮损位于面部」「本例关节未诉肿大」的词形加语素豁免轮不到（2026-10-20）。
 * 语素集合只收体、时、方位、连接、否定等功能字，刻意不收可作名字用字的中/少/小/和/常/期：
 * 前两字即便与名字同形（疾病词表的「强中」），「强中华」这类三字姓名仍照常脱敏。
 */
export function isGovernedClinicalLexemeCandidate(candidate: string): boolean {
  if (CLINICAL_NAME_COLLISIONS.has(candidate)) return true;
  return candidate.length === 3 && CLINICAL_NAME_COLLISIONS.has(candidate.slice(0, 2))
    && CLINICAL_LEXEME_FOLLOWERS.has(candidate[2]);
}

/**
 * 方义起句：候选恰为「方中」，其后紧跟「有」，再其后是受治理药名（药典药味及别名的前两字）或药性/用法类别词。
 * 方是姓氏字、中是名字常用字，双字「方中」不能进词形闭集；加上「有 + 药名」这一上下文后，
 * 「方中有高血压」「患者方中有糖尿病」仍照常脱敏。following 是候选之后的原文（取前 10 个字符即可）。
 */
export function isFormulaReadingOpening(candidate: string, following: string): boolean {
  if (!FORMULA_READING_CANDIDATES.has(candidate) || !following) return false;
  if (!FORMULA_READING_LINKS.has(following[0])) return false;
  return FORMULA_READING_OPENERS.has(following.slice(1, 3)) || FORMULA_READING_OBJECT.test(following.slice(1));
}

/** 候选之后紧跟的一个字与候选合成部位词（左小 + 腹 = 左小腹）。 */
export function isStraddledClinicalWord(candidate: string, following: string): boolean {
  return Boolean(following) && (STRADDLE_OPENINGS.get(candidate)?.has(following[0]) ?? false);
}

/**
 * 候选末字与其后的「于」合成一个词：固定动词「失于」（后天失于调养），或比较「大于/甚于/多于」
 * （左脉大于右脉、水肿甚于下肢）。比较词还要求候选前两字是受治理词形且不与常见姓名同形，或整句恰为「左…于右…」；
 * 「李强于昨日」「张大于今晨」「强中强于昨日」照常脱敏。
 */
export function isStraddledYuPhrase(candidate: string, following: string): boolean {
  // 「失于调养」「大于右脉」：于字后面是比较或所失的对象；「…于昨日」「…于外院」说的是人就诊，照姓名处理。
  if (!following.startsWith("于") || YU_VISIT_CUE.test(following)) return false;
  const tail = candidate.slice(-1), head = candidate.slice(0, -1);
  if (FIXED_YU_VERB_TAILS.has(tail)) return true;
  if (!COMPARATIVES.has(tail)) return false;
  return head.length === 2
    ? CLINICAL_NAME_COLLISIONS.has(head) && !COMPARISON_EXCLUDED_HEADS.has(head)
    : head === COMPARISON.sideHead && following.startsWith(COMPARISON.sideObject);
}

/** Refine an already surname-matched narrative candidate, not a general-purpose name detector. */
export function shouldRedactNarrativeNameCandidate(candidate: string, following = ""): boolean {
  if (isClinicalTemporalPhrase(candidate)) return false;
  // Exempt known clinical lexemes, not every unlabelled two-character name. Generated from the
  // governed disease/location/inspection dictionaries plus finite lexical compositions; the large
  // source dictionaries do not enter browser bundles. Explicit identities are replaced separately.
  //
  // 人员标签（患者/病人/家属…）之后同样豁免（2026-10-13）。此前这里先判标签、命中即脱敏，受治理词形的
  // 豁免轮不到：门诊现病史最常见的起句「患者全身发热3天」「患者左侧头痛1周」「患者劳累后出现胸闷」
  // 「患者干咳已有2月」「患者黄疸出现3天」在送模型之前就丢了侧别、诱因乃至主症本身。
  // scrubSubjectPrefixedName / scrubRelationPrefixedName 9/29 起已按同一词形集合豁免，三处判据在此对齐。
  // 「患者张三失眠」不受影响：张三不是词形。姓 × 常见名字 × 带标签句式的泄漏反证见 test:phi-clinical-collision。
  // Morphological guard: the caller's surname+{1,2} capture is greedy, so a clinical lexeme followed
  // by one function or locative morpheme (全身伴有, 劳累后出现, 干咳已有, 左腹部) arrives as a
  // three-character candidate. Both the head and the governed follower set must match; followers
  // exclude given-name characters, so 强中华 stays redacted although 强中 is a disease lexeme.
  if (isGovernedClinicalLexemeCandidate(candidate)) return false;
  return !(isFormulaReadingOpening(candidate, following) || isStraddledClinicalWord(candidate, following) || isStraddledYuPhrase(candidate, following));
}

export function scrubSubjectPrefixedName(text: string, marker = "[姓名已脱敏]"): string {
  return String(text || "").replace(SUBJECT_PREFIXED_NAME, (match, prefix: string, candidate: string, offset: number, whole: string) =>
    // 已知临床词形（高龄、高血压…）不是姓名：主语前缀 + 姓氏字开头的临床词曾被整段抹掉（2026-09-29）
    isClinicalTemporalPhrase(candidate) || isGovernedClinicalLexemeCandidate(candidate)
      || isStraddledYuPhrase(candidate, whole.slice(offset + match.length, offset + match.length + 4)) ? match : `${prefix}${marker}`);
}

/**
 * 关系前缀 + 姓名（「家属王强代述病情」「监护人张伟签字」）。同样是姓氏枚举 ∩ 上下文。
 *
 * 原服务端那条只有「关系前缀 + 2-4 字 + 叙述动词/标点」，**两个方向都错**（2026-08-17 实测）：
 *   误吃向：「患者自诉头痛，家属补充夜间加重」→「患者[已脱敏]，…」——主诉整段没了；
 *           「家属代述，患者昨夜失眠」→「家属[已脱敏]，…」
 *   漏检向：「家属王强代述病情」「监护人张伟签字」原样留存——动词表里没有「代述」「签字」。
 * 加姓氏判定同时解决两头：自/代/补 不是姓氏所以不再误吃，王/张 是姓氏所以不再漏。
 * 有了姓氏这道正向判定，动词表才可以安全扩充——扩之前它是唯一的精度来源，扩一个词就多一分误吃。
 */
const RELATION_PREFIXED_NAME = new RegExp(
  "(患者|家属|联系人|陪同者|监护人|医生|医师)\\s*[:：]?\\s*"
  + `((?:${CHINESE_COMPOUND_SURNAME.source}|${CHINESE_SURNAME.source})`
  + "[\\u4e00-\\u9fa5]{1,2})"
  + "(?=[，,；。\\s]|男|女|\\d{1,3}\\s*岁|反映|诉|称|表示|告知|建议|记录|代述|转述|追述|复述|补充|陪同|签字|提供|同意|拒绝)",
  "g",
);

export function scrubRelationPrefixedName(text: string, marker = "[姓名已脱敏]"): string {
  // 关系前缀 + 姓氏字开头的**已知临床词形**（患者高龄，/患者高血压，）不是姓名。此前这条规则没有临床词形豁免，
  // 「患者高龄，受凉后…」被抹成「患者[姓名已脱敏]，…」，M04 抄回被改写的病机与已签名 M03 对不上（pathogenesis_drift）。
  // 姓名候选仍是「姓氏 ∩ 上下文」，只对闭集临床词形（phi-clinical-lexemes）让路；姓氏×常见名的反证见 test:eval924-round2。
  return String(text || "").replace(RELATION_PREFIXED_NAME, (match, prefix: string, candidate: string) =>
    isGovernedClinicalLexemeCandidate(candidate) ? match : `${prefix}${marker}`);
}

/**
 * 中点姓名：外籍译名与维吾尔/藏/蒙等少数民族姓名的标准写法（麦克·约翰逊、阿依古丽·买买提）。
 * 百家姓枚举对它们**结构上无效**——「麦克」「阿依古丽」不是汉姓，下面那条正向判定一个都认不出，
 * 实测两侧（服务端 scrubPhi 与浏览器 scrubPersistentPhiText）**都留存**。
 * 这里改用中点本身作正向判据。中点在本领域确实高频，但用途是书名与朝代作者引注
 * （《证治准绳·类方》、清·汪讱庵）与目录点线，**从不出现在「抬头 + 性别/年龄」位置**：
 * 本条正则对仓内全部 74 个数据文件（含 8 万余处中点）实测命中 0 处误报。
 * 上下文闸与汉名那条完全一致，不放宽。
 */
const DOTTED_HEADER_NAME =
  /^([一-龥]{1,8}[·•‧・][一-龥·•‧・]{1,16})(?=[，,；。\s]*(?:男|女|\d{1,3}\s*岁))/;

export function scrubRecordHeaderName(text: string, marker = "[姓名已脱敏]"): string {
  const source = String(text || "");
  const dotted = source.match(DOTTED_HEADER_NAME);
  if (dotted) return source.replace(dotted[0], marker);
  const header = source.match(/^([\u4e00-\u9fa5]{2,4})(?=[，,；。\s]*(?:男|女|\d{1,3}\s*岁))/);
  if (!header) return source;
  const candidate = header[1];
  // **必须以已知姓氏开头**才认定为姓名。只靠「句首 2-4 字 + 性别/年龄」这一个上下文条件，
  // 实测会把临床文本整段吃掉（服务端 scrubPhi 至今如此）：
  //   「反复咳嗽，男，45岁」 → 「[已脱敏]，男，45岁」   ← 主诉开头没了
  //   「初诊，女，32岁」     → 「[已脱敏]，女，32岁」
  //   「既往体健，男，60岁」 → 「[已脱敏]，男，60岁」
  //   「患者男，45岁」       → 「[已脱敏]，45岁」        ← 连「男」都被吃
  // 这是**送模型路径上的临床信息丢失**，不只是显示问题。
  // 姓氏枚举 + 上下文两个条件取交集，才既认得出姓名、又不误伤临床措辞。
  const startsWithSurname = new RegExp(`^(?:${CHINESE_COMPOUND_SURNAME.source}|${CHINESE_SURNAME.source})`).test(candidate);
  if (!startsWithSurname) return source;
  // 「高龄」不是姓名：「高龄男性，既往脑梗死」「高龄女性、既往…」里「高龄」+ 紧接的男/女被当成「姓名 + 性别」，
  // 年龄信息在送模型之前就丢了（M03/M04 输出 189,040 串里 17 处）。只认语法源里标了 headerExempt 的整词，
  // 「高」姓 + 名字「龄」之外的真实抬头（高伟，男，45岁）不受影响。
  if (CLINICAL_HEADER_TERMS.has(candidate)) return source;
  return source.replace(header[0], marker);
}

/** Shared quasi-identifier pass used by browser persistence and every external model egress. */
export function scrubQuasiIdentifierText(text: string): string {
  return text
    // Exact encounter timestamps are not clinically needed by the model; duration/relative time in
    // the clinical narrative remains untouched. The clock time may follow 日 directly
    // (就诊时间：2026年7月18日14:35) — the separator is optional and a full-width colon is allowed,
    // so the labeled pass never leaves a bare time fragment behind.
    .replace(/(?:就诊|接诊|门诊|问诊|入院|出院)(?:时间|日期)?\s*[:：]?\s*(?:20\d{2})[-/.年]\d{1,2}[-/.月]\d{1,2}日?(?:[T\s]?\d{1,2}[:：]\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?/gi, (match) => {
      const label = match.match(/^(?:就诊|接诊|门诊|问诊|入院|出院)(?:时间|日期)?/)?.[0] || "就诊时间";
      return `${label}：[已泛化]`;
    })
    // Precise datetimes, ISO (T or space separator) and Chinese format. Both run before the bare-date
    // pass so a full datetime collapses to one marker instead of a date marker plus a leaked time.
    .replace(/\b20\d{2}-\d{1,2}-\d{1,2}[T\s]\d{1,2}[:：]\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?\b/g, "[精确时间已泛化]")
    .replace(/20\d{2}年\d{1,2}月\d{1,2}日\s*\d{1,2}[:：]\d{2}(?::\d{2})?/g, "[精确时间已泛化]")
    // Bare dates are quasi-identifiers on every egress path (model + snapshot). Year-month onset text
    // (2026年3月) carries clinical meaning and intentionally stays intact.
    .replace(/\b(?:19|20)\d{2}[-/.]\d{1,2}[-/.]\d{1,2}\b/g, "当时")
    // Address labels are handled by the existing scrubbers. This catches an address embedded in
    // prose without a label, while requiring an address-specific road/street token plus house no.
    // The tail tolerates 号院/号楼 and a trailing room number so no fragment (院3栋502) survives.
    .replace(/(^|[\s，,；;。])(?:[一-龥]{2,}(?:省|自治区|市|区|县|镇|乡|街道|社区|村))?[一-龥A-Za-z0-9]{1,24}(?:大道|路|街|巷|弄|胡同)\s*\d{1,6}(?:号|弄)(?:院|楼)?(?:\s*\d{1,4}(?:栋|幢|单元|室)){0,3}(?:\s*\d{3,4}室?)?/g, "$1[地址已脱敏]")
    // Compound residence names (小区/花园/苑/园/公寓/大院/新村) carry no road token, so they fire only
    // when BOTH a residence anchor (住/居住/家住/居于/住在) AND an administrative token (省/市/区/县)
    // precede the name within a short window. Clinical/regional text such as 腹部四区, 产业园区合作 or
    // 校区 lacks at least one guard and passes through untouched.
    .replace(/(家住|居住|居于|住在|住)([一-龥]{0,8}(?:省|自治区|市|区|县)[一-龥]{0,10}?(?:小区|花园|苑|园|公寓|大院|新村)[一-龥]{0,4})/g, "$1[地址已脱敏]")
    // Anchored free-text occupations route through the same generalizer as the occupation field
    // (unknown titles fall to [职业已泛化]). Unanchored titles in prose are NOT regexed — clinical
    // false-positive risk; they remain a known limitation with field-level occupation as mitigation.
    // The value stops at digits (a following duration like 20年 survives) and never starts inside a
    // __CDSS_REDACTION_n__ protection token emitted by the persistence layer, keeping re-saves
    // idempotent.
    .replace(/(职业为|从事|任职于|工作于|工作岗位为|职业|工作岗位|occupation)\s*[:：]?\s*([^，,；;。\n\d_]{2,30})/gi, (_match, anchor: string, value: string) => {
      const generalized = generalizeOccupation(value);
      return /^(?:职业|工作岗位|occupation)$/i.test(anchor) ? `职业：${generalized}` : `${anchor}${generalized}`;
    });
}

export function dateOnly(value: string | undefined): string {
  return value?.match(/^\d{4}-\d{2}-\d{2}/)?.[0] || "";
}
