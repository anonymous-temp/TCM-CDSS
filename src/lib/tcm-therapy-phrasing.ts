import therapyPhrasePolicy from "../data/tcm-therapy-phrase-policy.source.json" with { type: "json" };
import textConsistency from "../data/diagnosis-text-consistency.source.json" with { type: "json" };
import { governedTreatmentMethodOccurrencesInText, type TreatmentPrincipleEntry } from "./clinical-governance-tables";
/**
 * 治法表述的**确定性归一**（L2 规则层）。
 *
 * 目标不是「把自然语言穷举完」——那做不到，本轮已经反复证明。目标是把**同一条治法的
 * 不同写法折叠到同一个受控条目上**，让判定结果不再随模型每次的措辞漂移。
 *
 * 归档语料实测（1531 份，治法字段去重 1139 条子句）：
 *   · GB/T 16751.3 精确/别名命中           60.2% 出现次数
 *   · 本层规则再折叠 79 种写法 / +597 次   → 约 69%
 *   · 与 20 条概念正则并集                  94.1%
 * 更要紧的一个数：同一病例多次重跑，**治法文字 100% 不同、概念集合 83% 不同**。
 * 本层直接打击的是由此产生的跨表述失配（isM04TherapyMatchAligned 实测 32.7%）。
 *
 * ⚠ 第一版用**自由子串包含**做后缀剥离，被实测打掉：
 *     除湿通络止痛 → 活血止痛（张冠李戴）
 *     健脾燥湿     → 辛香运脾（丢了 damp_resolve）
 * 子串包含本身就是语义漂移源。因此本层一律 **前缀锚定 + 后缀白名单**，
 * 剥离后必须仍能查到受控条目才采纳，否则原样返回。
 */

/** 繁简/异体：治法用字里真实出现过的那些，不做通用繁简转换（那需要整表，且会误伤药名）。 */
/**
 * 繁简/异体折叠：只收**治法用字里真实出现过**的对，不做通用繁简转换——
 * 通用转换需要整表，且会误伤药名（后→後、姜→薑 之类在方剂名里是有区别的）。
 * 表是按 GB/T 16751.3 与归档语料里实际出现的繁体字逐个对出来的。
 */
const VARIANT_CHARS: ReadonlyMap<string, string> = new Map(Object.entries({
  瀉: "泻", 熱: "热", 濕: "湿", 氣: "气", 腎: "肾", 風: "风", 補: "补", 養: "养",
  溫: "温", 絡: "络", 經: "经", 鬱: "郁", 結: "结", 嘔: "呕", 陰: "阴", 陽: "阳",
  虛: "虚", 實: "实", 積: "积", 滯: "滞", 瘀: "瘀", 痺: "痹", 攣: "挛", 嚨: "咙",
  澀: "涩", 斂: "敛", 鎮: "镇", 驚: "惊", 癇: "痫", 竅: "窍", 濁: "浊", 瀝: "沥",
  癥: "症", 瘕: "瘕", 脹: "胀", 悶: "闷", 嗽: "嗽", 喘: "喘", 帶: "带", 崩: "崩",
  護: "护", 導: "导", 開: "开", 閉: "闭", 通: "通", 潤: "润", 燥: "燥", 醒: "醒",
}));

/** 语气前缀：只表达「顺带/应当」，不改变治法本体。 */
const LEADING_MODIFIER = /^(?:兼以|佐以|并以|辅以|治宜|治以|宜以|兼|佐|辅|并|当|须|应|拟|宜|以)/;
/** 语气后缀：同上。 */
const TRAILING_MODIFIER = /(?:为主|为要|为法|为治|之法|而治|为先|为宜|治疗|法)$/;



const PUNCT = /[。．.，,、；;：:！!？?（）()【】\[\]「」『』\s]/g;

function foldVariants(value: string): string {
  let out = "";
  for (const char of value) out += VARIANT_CHARS.get(char) ?? char;
  return out;
}

/** 规范化到比较用形态：NFKC + 去标点 + 繁简折叠。 */
export function normalizeTherapyPhrase(value: unknown): string {
  return foldVariants(String(value ?? "").normalize("NFKC")).replace(PUNCT, "").trim();
}

/**
 * 四字治法的**词序颠倒**：ABCD → CDAB。
 * 中医治法里两个动宾短语的先后常随口语颠倒，且颠倒后语义不变——
 * 实测语料：化痰祛湿↔燥湿化痰(71)、益气健脾↔补益脾气(53)、养阴清热↔清热养阴(18)、
 * 止咳化痰↔化痰止咳(11)、降逆和胃↔和胃降逆(6)、寒热平调↔平调寒热。
 * **只对恰好 4 个汉字的子句做**：更长的短语颠倒后未必等价。
 */
export function swappedTherapyPhrase(value: string): string | undefined {
  const text = normalizeTherapyPhrase(value);
  if (!/^[一-龥]{4}$/.test(text)) return undefined;
  return text.slice(2) + text.slice(0, 2);
}

/**
 * 逐层剥出候选查名，**由近及远**：原文 → 去语气词 → 去疗效后缀 → 词序颠倒。
 * 调用方按顺序拿去查受控表，命中即停；**全都查不到时必须用原文**，不得擅自采纳剥离结果。
 */
export function therapyPhraseLookupForms(value: unknown): string[] {
  const base = normalizeTherapyPhrase(value);
  if (!base) return [];
  const forms: string[] = [base];
  const push = (candidate: string | undefined): void => {
    const text = (candidate || "").trim();
    // 剥到单字就不再是治法了（「补」「清」无方向）；两字仍可能是受控治法
    //（理气/燥湿/化痰/补气 都在 GB/T 16751.3 里），因此下限取 2。
    if (text.length >= 2 && !forms.includes(text)) forms.push(text);
  };

  let stripped = base;
  for (let guard = 0; guard < 3; guard += 1) {
    const next = stripped.replace(LEADING_MODIFIER, "").replace(TRAILING_MODIFIER, "").trim();
    if (!next || next === stripped) break;
    stripped = next;
    push(stripped);
  }

  for (const form of [...forms]) push(swappedTherapyPhrase(form));
  return forms;
}

/**
 * 按「由近及远、命中即停」解析治法子句。**调用方一律用这个函数，不要自己遍历候选。**
 *
 * 规则只有一条：**原文能命中就用原文**，只有零命中才逐级降级到剥离/颠倒形态。
 * 反过来（谁命中多用谁）会引入漂移——实测「健脾燥湿」原文命中「燥湿」，
 * 若因颠倒形态命中数更多而改用「燥湿健脾」，会连带引入「辛香运脾」，
 * 那是另一条治法。归一的目的是**折叠同义写法**，不是扩大召回。
 *
 * @param lookup 受控表查询函数（如 governedTreatmentPrinciplesInText）
 */
export function resolveTherapyPhrase<T>(
  value: unknown,
  lookup: (text: string) => readonly T[],
): { form: string; matches: readonly T[]; normalized: boolean } {
  const forms = therapyPhraseLookupForms(value);
  if (forms.length === 0) return { form: "", matches: [], normalized: false };
  for (const [index, form] of forms.entries()) {
    const matches = lookup(form);
    if (matches.length > 0) return { form, matches, normalized: index > 0 };
  }
  // 尾部疗效目标词（「和胃降逆**止呕**」的止呕、「活血通络**止痛**」的止痛）。
  // **不写词表**：判据是「剥掉这两三个字之后，剩下的能不能命中受治理表」——
  // 能命中就说明剩余部分本身是一条受控治法，被剥掉的是目的而非治法本体。
  // 这样既不需要手写「止痛/止呕/退黄…」清单（那是又一张会漏的临床词表，
  // test:clinical-vocabulary 明令禁止），也天然随受治理表一起演进。
  const base = forms[0];
  for (const tailLength of [2, 3]) {
    if (base.length < tailLength + 2) continue;
    const head = base.slice(0, base.length - tailLength);
    const matches = lookup(head);
    if (matches.length > 0) return { form: head, matches, normalized: true };
  }
  return { form: base, matches: [], normalized: false };
}

/**
 * 忌口随证（2026-10-19，注意事项规则项「服法与忌口」）：与 M04 提示词第 1 条同一口径——寒证忌生冷，热证忌辛辣温燥，
 * 痰湿证忌肥甘黏腻，食积忌过饱。只读已签名的证名、兼证与治法拼成的一段文字。
 */
export function dietRestrictionForSyndromeText(syndromeText: string): string {
  const parts: string[] = [];
  // 「阳气虚衰证」「阳气不足」也是阳虚（2026-10-19 留出集 S188：低体温、手脚冰凉，忌口落到了兜底的「清淡、少食辛辣油腻」）。
  if (/寒|阳虚|阳衰|火衰|阳气(?:虚|不足|衰)/u.test(syndromeText)) parts.push("忌食生冷寒凉");
  // 不写「少饮酒」（2026-10-19 甲方复评：与「须戒酒」「忌酒」同屏相抵，也写给了不饮酒的人）；饮酒的戒酒由调用方按病历另加。
  if (/热|火(?!衰)|阴虚/u.test(syndromeText)) parts.push("忌食辛辣温燥");
  if (/湿|痰|饮/u.test(syndromeText)) parts.push("少食肥甘厚腻与甜黏之品");
  if (/食积|食滞|积滞|伤食/u.test(syndromeText)) parts.push("饮食有节、不宜过饱");
  return parts.length > 0 ? parts.join("，") : "饮食宜清淡、易消化，少食辛辣油腻";
}

/**
 * 病历写的发病诱因食物（2026-10-19，留出集 S128「进食大量海鲜并饮啤酒后…全身风团」、S145 痛风「进食海鲜、饮啤酒，当夜…剧痛」：
 * 注意事项都没叫患者避开它）。只认「进食/食用/吃/饮/喝 + 食物（有限闭集） + 后」或「食物 + 后出现/诱发/加重」，否认句不算。
 */
const TRIGGER_FOOD = /海鲜|鱼虾|虾蟹|虾|蟹|贝类|啤酒|白酒|烈酒|酒|火锅|烧烤|辛辣|羊肉|牛肉|芒果|花生|牛奶|冷饮|生冷|油腻/gu;
export function recordedTriggerFoods(text: string): string[] {
  const foods: string[] = [];
  const spans: string[] = [];
  for (const sentence of text.normalize("NFKC").split(/[。；;\n]+/u)) {
    if (/否认|无[^，,。；;]{0,4}(?:进食|饮)/u.test(sentence)) continue;
    // 食物要落在「进食…后」或「…后出现/诱发/加重」这一段里：「口干喜冷饮」「饮不解渴」不是诱因。
    for (const match of sentence.matchAll(/(?:进食|食用|吃了?|饮用?|喝了?|过食|嗜食)([^，,。；;]{0,14}?)后/gu)) spans.push(match[1]);
    for (const match of sentence.matchAll(/([^，,。；;]{1,12})后[^，,。；;]{0,6}(?:出现|发作|诱发|加重|起病)/gu)) spans.push(match[1]);
    // 「进食海鲜、饮啤酒，当夜…剧痛」：进食之后紧接着一个时间接续词。
    for (const match of sentence.matchAll(/((?:进食|食用|吃了?|饮用?|喝了?)[^。；;]{0,16}?)[，,]\s*(?:当夜|当晚|当天|次日|随即|随后|旋即)/gu)) spans.push(match[1]);
  }
  for (const span of spans) {
    for (const match of span.matchAll(TRIGGER_FOOD)) {
      const food = match[0] === "酒" && foods.some((item) => item.endsWith("酒")) ? "" : match[0];
      if (food && !foods.includes(food) && !foods.some((item) => item.includes(food))) foods.push(food);
    }
  }
  return foods.slice(0, 4);
}

/**
 * 辨证依据或总病机里，用主证没有覆盖的病机解释某组表现的分句（2026-10-19 验收主集 C 模块：74 例不合格里 29 例是
 * 「辨证依据自述兼有X / 为X之兼象 / 化热 / 气阴两伤，兼证栏却写无」）。只认肯定说法：否认、鉴别、暂不支持的分句不算。
 * 闭集：病机词（不足/亏虚/两伤/化热/湿热/气滞/瘀阻…）与兼夹标记词；是否被主证覆盖按病性字比对（气血阴阳、寒热湿痰瘀滞郁饮）。
 */
const MECHANISM_PHRASE = /(?:心|肝|脾|肺|肾|胃|胆|肠|膀胱|胞宫|冲任)?(?:气阴|气血|阴液|阴血|精血|气|血|阴|阳|津|精)(?:不足|亏虚|亏损|两伤|两虚|耗伤|不固)|化热|化火|湿热|痰热|痰湿|湿浊|寒湿|水湿|水饮|痰饮|血瘀|瘀血|瘀阻|瘀滞|气滞|气郁|肝郁|肝气不舒|兼象|之兼|兼见|兼及|同病|夹杂|夹有|兼夹|为兼|属兼/u;
// 「为兼夹之象」「胃肠症状属兼夹」「下元不足为兼」也是自称兼夹（2026-10-19 Claude 评审 M 集 0516、0501、test-65、BEST4SDT-6：兼证栏仍是无）。
const SECONDARY_MECHANISM_MARKER = /兼象|之兼|兼见|兼及|同病|夹杂|夹有|兼夹|为兼|属兼/u;
const MECHANISM_MARKER_ONLY = new RegExp(`^(?:${SECONDARY_MECHANISM_MARKER.source})$`, "u");
/** 分句自称兼夹（「为肝气不舒之兼象」「心脾同病」）。 */
export function declaresSecondaryMechanism(clause: string): boolean {
  return SECONDARY_MECHANISM_MARKER.test(clause);
}
// 「无力」「无华」是体征词，不是否认（「双尺重按无力示下元不足为兼」，BEST4SDT-6）；「是否兼夹…尚待补充」「暂难细辨」是存疑，不是断言。
const MECHANISM_NOT_ASSERTED = /非|无(?!力|华|神|泽|根)|未|不另|不作|不立|不支持|不归|不属|不取|暂不|尚不|暂难|尚待|是否|待定|待查|孰|排除|鉴别|相别|相区分|而非|不足以|尚欠/u;
const NATURE_KEY: Readonly<Record<string, string>> = { 气: "气", 血: "血", 阴: "阴", 阳: "阳", 津: "阴", 精: "精", 热: "热", 火: "热", 湿: "湿", 痰: "痰", 寒: "寒", 瘀: "瘀", 滞: "滞", 郁: "郁", 饮: "饮", 水: "湿" };
const natureKeys = (value: string) => new Set([...value].map((char) => NATURE_KEY[char]).filter(Boolean));
export function mechanismClaimsUncoveredBy(primarySyndrome: string, ...values: string[]): string[] {
  const covered = natureKeys(primarySyndrome);
  return values.flatMap((value) => String(value || "").split(/[，,。；;]/u)).map((clause) => clause.trim()).filter((clause) => {
    // 「属兼夹而非主证」「兼夹表邪未净」是在断言兼夹（非主证＝是兼证；未净＝仍在），这几处「非/未」不算否认（BEST4SDT-194、MTCMB-41）。
    if (!clause || MECHANISM_NOT_ASSERTED.test(clause.replace(/而?非主证|未净|未尽|未除|未清/gu, ""))) return false;
    const phrase = clause.match(MECHANISM_PHRASE)?.[0];
    if (!phrase) return false;
    if (MECHANISM_MARKER_ONLY.test(phrase)) return true;
    return [...natureKeys(phrase)].some((key) => !covered.has(key));
  });
}

// 「兼/夹 + 病性」的兼夹说法（m03-secondary-syndrome-consistency 的触发判据）。病性收尾也认「不足/不固/失养/不和/上亢」：
//「兼有肺气不足」此前漏判，辨证依据写了兼夹、兼证栏却是空的（2026-10-19 验收主集 RobustSDT-single_0467/0311）。
const SECONDARY_PATTERN_CLAIM = /(?<![无未不非没])[兼夹](?![顾治以备职])[有见杂]?[一-鿿]{0,8}?(?:[虚亏湿痰瘀热寒郁滞风燥火饮浊积]|不足|不固|失养|不和|上亢)/u;
/**
 * 依据里「不另立兼证」一类的分句（「痰湿尚未成独立证候，暂作兼夹因素处理」「主证可释」）。兼证核对补上兼证之后，这些分句与兼证栏相抵，
 * 要一并去掉（2026-10-19 Claude 评审 M 集 MTCMB-21、MTCMB-90）。
 */
const SECONDARY_DENIAL_CLAUSE = /不另立|不单立|不另列|未成独立|尚未成独立|非独立(?:之)?(?:病)?证|无需另立|不必另立|暂作兼夹|主证(?:即|已|足以)?可(?:以)?(?:解)?释|主证可概/u;
/** 依据里排除某一型的说法（「故不归寒凝或湿热」「不属肝郁」）：返回排除语开始的位置，没有时 -1（m03-secondary-syndrome-consistency 用）。 */
const SECONDARY_RULE_OUT_CUE = /不归|不属|不考虑|不支持|可排除|故非|不作/u;
export function ruleOutCueIndex(clause: string): number {
  const match = clause.match(SECONDARY_RULE_OUT_CUE);
  return match?.index ?? -1;
}
export function deniesSeparateSecondaryPattern(clause: string): boolean {
  return SECONDARY_DENIAL_CLAUSE.test(clause);
}

/** 病历事实核对里写成否定或无关的说法（「腹不胀大」「非时聚时散」「与咳唾呼吸无关」），见 m03-patient-claim-check。 */
const NEGATIVE_FORM_CLAIM = /不|非|无关|未见|未有|无/u;
/** 阴性说法拆成主语和被否认的几项（m03-patient-claim-check 把病历没写到的阴性改写成「未诉X」）。写法认不出时 undefined。 */
const EXAM_VERB_HEAD = /^[望闻问触按切查视听]$/u;
const NEGATIVE_CLAIM_LEAD = /^(?:(?:本例|患者|病人|该患者)(?:亦|也|并|均|尚|且)?)?(?:无|未见|未有|没有|不伴|非)(?=[\u4e00-\u9fff])/u;
/** 「提示里无实热壅盛之象」是从记录推出的判断，不是病人否认了什么：既不改成「未诉」，也不算编造的病人事实（与 unrecordedNegativesAsNotReported 的 inferred 同一口径）。 */
export function negativeInferenceClaim(span: string): boolean {
  return /(?:示|表明|说明|可知)[^，,。；;]*(?:无|未见|不)/u.test(span);
}
export function negativeClaimItems(span: string): { subject: string; items: string[] } | undefined {
  const value = span.trim();
  // 「无出路/无所/无从」里的无是构词，不能拆成病人的阴性自诉。
  if (textConsistency.nonNegativeWuTails.some((tail) => value.includes(`无${tail}`))) return undefined;
  if (!NEGATIVE_FORM_CLAIM.test(value) || /[，,。；;：:]/u.test(value) || negativeInferenceClaim(value)) return undefined;
  const subject = /^(本例|患者|病人|该患者)/u.exec(value)?.[0] || "";
  const body = value.slice(subject.length);
  const unrelated = /^与([\u4e00-\u9fff、]{2,14})无关$/u.exec(body);
  const items: string[] = [];
  if (unrelated) items.push(`与${unrelated[1]}相关`);
  else {
    // 「大便无脓血、无里急后重」：顿号的每一项各自是一种写法。
    for (const part of body.split("、").map((item) => item.trim())) {
      if (NEGATIVE_CLAIM_LEAD.test(part)) {
        items.push(part.replace(NEGATIVE_CLAIM_LEAD, ""));
        continue;
      }
      // 「咽部不适」是有不舒服，不是否认（第一一四轮：「咽部不适轻而流涕突出」曾成「未诉咽部适轻…」）；「胃脘无不适」照旧是否认。
      if (/(?<!无)不适/u.test(part)) return undefined;
      const parts = /^([\u4e00-\u9fff]{1,3}?)(?:无|不)([\u4e00-\u9fff]{1,10})$/u.exec(part);
      // 否认词后只剩一个字时，前面得是部位（腹不胀）；「按之无形」的「形」不是一个表现。
      if (parts && (parts[2].length >= 2 || parts[1].length === 1)) items.push(`${EXAM_VERB_HEAD.test(parts[1]) ? "" : parts[1]}${parts[2]}`);
      // 「不省人事」「不寐」「不仁」里的「不」是词的一部分，不是又一层否认：整项照留（第六十三轮 d024 曾成「未诉…省人事」）。
      else if (items.length > 0 && /^不(?:省人事|寐|仁|孕|育)/u.test(part)) items.push(part);
      else if (items.length > 0 && /^不[\u4e00-\u9fff]{2,}/u.test(part)) items.push(part.slice(1));
      // 前面是「无X」时后面的裸项才接着否认；「发热不恶寒、口渴汗出、舌红苔黄腻」后面是肯定写的（第三十五轮 C002 曾成「未诉舌红苔黄腻」）。
      else if (items.length > 0 && !NEGATIVE_FORM_CLAIM.test(part) && NEGATIVE_CLAIM_LEAD.test(body)) items.push(part);
      else return undefined;
    }
  }
  // 半身不遂、肢体无力这类词里的「不」「无」不是又一层否认（第三十五轮 aug-headache：「无半身不遂、口舌歪斜」改写不了，整段删后「与中风相区分」没了依据）。
  return items.length > 0 && items.every((item) => item.length >= 2 && !/未|非|无(?!力|华|神|味)|不(?!遂|利|清|宁|寐|振|适|畅|固|足|安|仁|眠|省人事|孕|育)/u.test(item)) ? { subject, items } : undefined;
}
/** 证名里写了病邪（脾虚湿蕴证的湿）。 */
export const PATHOGEN_ELEMENT_IN_SYNDROME_NAME = /湿|痰|瘀|饮|热|寒/u;
/** 依据里自称兼夹的小句（与只解释表现的小句分开）。 */
export const DECLARES_ACCOMPANYING_PATTERN = /兼|夹|同病|并见|合并/u;
export function negativeFormClaim(span: string): boolean {
  return NEGATIVE_FORM_CLAIM.test(span);
}

export function claimsSecondaryPattern(clause: string): boolean {
  return SECONDARY_PATTERN_CLAIM.test(clause);
}

/**
 * 治法里意思重复的短语只留一个（2026-10-19 Claude 评审 M/H 集「清利湿热，清热利湿」「平肝潜阳，和胃化湿，通络止痛，化湿和胃」
 * 「息风化痰，活血通络，熄风化痰止痛」）：教材治法与模型按本例补的半句拼在一起时常见。第四十七轮改读受治理同义表的动作与对象，
 * 完整单元相同才折叠；不再按字符集合、首字差异猜同义。
 */
/** 教材治法按字切开成一串两字项（「清热，益气，生津，止渴」，第三十五轮 D03）：两两并回四字短语。只并连续的两字项，单出来的一项留着。 */
function withTwoCharacterRunsJoined(method: string): string {
  const parts = method.split(/([，,、；;])/u);
  const written = parts.filter((_, index) => index % 2 === 0).map((phrase) => phrase.trim());
  // 同一项写了两遍时先去重（教材治法与模型写的都有「醒神」：C028 拼成了「醒神醒神宁心」）。
  const phrases = written.filter((phrase, at) => written.indexOf(phrase) === at);
  const out: string[] = [];
  for (let index = 0; index < phrases.length; index += 1) {
    const current = phrases[index];
    let run = 0;
    while (index + run < phrases.length && /^[\u4e00-\u9fff]{2}$/u.test(phrases[index + run])) run += 1;
    if (run < 2) { out.push(current); continue; }
    for (let at = 0; at < run; at += 2) out.push(phrases[index + at] + (at + 1 < run ? phrases[index + at + 1] : ""));
    index += run - 1;
  }
  return out.length === written.length ? method : out.join("，");
}

/** 医嘱、流程不是治法（「忌口避敏」「评估发育」「完善检查」「核查用药」，第三十五轮甲方 100 例）。 */
export const NOT_A_TREATMENT_METHOD = new RegExp(therapyPhrasePolicy.processTerms.join("|"), "u");
/** 长的一项和后面的四字项收在同一个目的上（「清热凉血调经，固冲调经」）：目的写一次（教材治法与模型写的项拼起来时常见，第三十五轮甲方标准病历 10）。 */
function withoutRepeatedPurposeTail(method: string): string {
  const parts = method.split(/([，,、；;])/u);
  const items = parts.filter((_, index) => index % 2 === 0).map((item) => item.trim());
  return parts.map((part, index) => {
    if (index % 2 === 1 || part.trim().length < 6) return part;
    const tail = part.trim().slice(-2);
    return PURPOSE_TAIL.test(tail) && items.some((item) => item.length === 4 && item.endsWith(tail)) ? part.trim().slice(0, -2) : part;
  }).join("");
}

const SYNONYM_UNITS = new Map(therapyPhrasePolicy.synonymUnits.flatMap((row) => row.terms.map((term) => [term, `${row.action}:${row.object}`] as const)));
const SYNONYM_TERMS = [...SYNONYM_UNITS.keys()].sort((left, right) => right.length - left.length);

/** 最长匹配明列术语；未收录的片段只按原词比较，不猜动作和对象。 */
function governedTherapyUnits(phrase: string): Array<{ text: string; key: string }> {
  const out: Array<{ text: string; key: string }> = [];
  for (let at = 0; at < phrase.length;) {
    const term = SYNONYM_TERMS.find((value) => phrase.startsWith(value, at));
    const text = term || phrase.slice(at, at + 2);
    out.push({ text, key: term ? SYNONYM_UNITS.get(term)! : text });
    at += text.length;
  }
  return out;
}

/** 治法项里带着的西医作用词（平肝潜阳降压、清热解毒消炎）：只去这个词；余下不足四字时，别的项够用就整项不要，只有这一项时照旧。 */
const WESTERN_ACTION = new RegExp(therapyPhrasePolicy.westernActionTerms.join("|"), "gu");
export const namesWesternAction = (item: string): boolean => therapyPhrasePolicy.westernActionTerms.some((term) => item.includes(term));
function withoutWesternActions(items: string[]): string[] {
  const cleaned = items.map((item) => {
    const rest = item.replace(WESTERN_ACTION, "");
    return rest === item || rest.length >= 4 ? rest : "";
  }).filter(Boolean);
  return cleaned.length > 0 ? cleaned : items;
}

export function withoutRedundantTherapyPhrases(method: string): string {
  const treatments = withoutWesternActions(String(method || "").split(/[，,、；;]/u).map((item) => item.trim().replace(LEADING_MODIFIER, "")).filter((item) => item && !NOT_A_TREATMENT_METHOD.test(item)));
  const text = withoutRepeatedPurposeTail(withTwoCharacterRunsJoined(treatments.join("，")));
  const phrases = text.split(/[，,、；;]/u).map((item) => item.trim()).filter(Boolean);
  const units = phrases.map(governedTherapyUnits);
  const kept: string[] = [];
  const covered = new Set<string>();
  phrases.forEach((phrase, index) => {
    const own = units[index];
    if (therapyPhrasePolicy.coveredPhrases.some((rule) => rule.covered.includes(phrase) && kept.some((prior) => rule.by.includes(prior)))) return;
    // 单独两字项被另一个完整项覆盖（益气，益气扶正）。只比明列概念或完整词。
    if (phrase.length === 2 && units.some((other, at) => at !== index && phrases[at].length > 2 && own.every((unit) => other.some((item) => item.key === unit.key)))) return;
    if (own.length > 0 && own.every((unit) => covered.has(unit.key))) return;
    if (laterItemRepeatsEarlier(kept, kept.length, phrase)) return;
    // 拼合的长项有一节已在前面写过，去掉这一节，余下仍为完整四字治法才收。
    const remaining = own.filter((unit) => !covered.has(unit.key)).map((unit) => unit.text).join("");
    const item = phrase.length >= 6 && remaining.length === 4 ? remaining : phrase;
    kept.push(item);
    for (const unit of governedTherapyUnits(item)) covered.add(unit.key);
  });
  return mergedSameHeadTherapyPhrases(kept.join("，"));
}

/** 补项与合并共用受治理同义单元，不能一个按字面补、另一个按同义删。 */
export function therapyItemAlreadyCovered(item: string, method: string): boolean {
  if (!item.trim()) return true;
  const prior = method.split(/[，,、；;]/u).map((part) => part.trim().replace(LEADING_MODIFIER, ""));
  if (therapyPhrasePolicy.coveredPhrases.some((rule) => rule.covered.includes(item) && prior.some((part) => rule.by.includes(part)))) return true;
  const covered = new Set(prior.flatMap(governedTherapyUnits).map((unit) => unit.key));
  return governedTherapyUnits(item).every((unit) => covered.has(unit.key));
}

/** 证名写明亏虚的是哪几样（气阴两虚证 → 气、阴；气血亏虚证、心脾两虚证 → 气、血）。 */
export function deficientSubstancesNamed(names: readonly string[]): ReadonlySet<string> {
  return new Set(names.flatMap((name) => [
    ...(name.includes("心脾两虚") ? ["气", "血"] : []),
    ...[...name.matchAll(/([气血阴阳]{1,2})(?=两|俱|亏|不足|虚|衰|耗|损|伤)/gu)].flatMap((match) => [...match[1]]),
  ]));
}

/**
 * 四字治法的两节各补一样（益气＋养阴、益气＋养血），其中一节前面没写过、而证名写明这一样虚：不算重复，整项照留。
 * 第一一四轮：证名定成气阴两虚证、治法里补的「益气养阴」因前面有「滋阴固肾」被当成已覆盖去掉，治法就没有益气了
 *（甲方 100 例 C031、评测病历 K056）；「健脾益气，益气养血」同样丢了养血。只管补益的两节：祛邪的一节（疏风清热之后的清热化痰）照第四十一轮的口径；
 * 证名没写这一样虚的照旧并掉（肺阴亏损证「滋阴润肺，益气养阴」不多写益气，C005）。
 */
const TONIFYING_ACTION = /^(?:补益|滋养|温补):/u;
export function methodItemHasUncoveredUnit(item: string, earlier: readonly string[], named: ReadonlySet<string>): boolean {
  if (named.size === 0 || !/^[一-鿿]{4}$/u.test(item)) return false;
  const halves = [item.slice(0, 2), item.slice(2)].map((half) => SYNONYM_UNITS.get(half) || "");
  if (!halves.every((key) => TONIFYING_ACTION.test(key))) return false;
  // 前面写过补这一样的，脏腑夹在中间也算（补益肺气之后的益气）。
  const tonified = (substance: string) => earlier.some((prior) => new RegExp(`[补益养滋温助壮扶填][一-鿿]{0,2}${substance}`, "u").test(prior));
  return halves.some((key) => {
    const substance = /[气血阴阳]/u.exec(key.slice(key.indexOf(":") + 1))?.[0] || "";
    return named.has(substance) && !tonified(substance);
  });
}

/**
 * 后一项四字治法是不是把前面已有的事换个说法又写一遍（2026-11-15 第四十六轮，逐字复核 G 项「治法冗杂」）。三种：
 *  · 两节都已在前面说过，祛除类动词（化、祛、燥、除、渗、利、涤、豁、消、散、泻、降、清、泄、逐）作用于同一病邪算一节：
 *    「化痰祛湿」之后的「燥湿化痰」、「燥湿健脾」之后的「健脾化湿」；
 *  · 收在同一个结局上（退黄、固脱、止痛…），前一项更长（教材六字项「益气止血固脱」之后的「升提固脱」），或两项开头同一个动词
 *    （「利湿退黄」之后的「利胆退黄」）；
 * 只去后一项（教材治法在前，后面是补写的）。开头动词不同、结局相同的（行气止痛、温中止痛）是两种治法，不算。
 */
const OUTCOME_TAIL = /^(?:退黄|固脱|救逆|排石|通淋)$/u;
function therapyUnits(phrase: string): string[] {
  return governedTherapyUnits(phrase).map((unit) => unit.key);
}
export function laterItemRepeatsEarlier(phrases: readonly string[], index: number, nextPhrase?: string): boolean {
  const phrase = nextPhrase ?? phrases[index] ?? "";
  if (phrase.length !== 4 || !/^[一-鿿]{4}$/u.test(phrase)) return false;
  const earlier = phrases.slice(0, index).filter(Boolean);
  if (earlier.length === 0) return false;
  const own = therapyUnits(phrase);
  const prior = new Set(earlier.flatMap(therapyUnits));
  if (own.length === 2 && own.every((unit) => prior.has(unit))) return true;
  // 教材六字项的后两字又作下一项的开头（「健脾温阳利水，利水消肿」）：同一个利水写了两遍（四字项接四字项由交付面并成一项，clinicalMethodItems）。
  if (earlier.some((other) => other.length >= 6 && other.endsWith(phrase.slice(0, 2)))) return true;
  const tail = phrase.slice(2);
  // 后一项说目的的后半，正是前面某项四字治法的开头（「止血调经」之后补的「固冲止血」）：止血写了两遍（第七十轮，交付 100 例 D056）。
  // 两项后半同为一个目的而开头不同的（宣肺止咳、化痰止咳）是两种治法，不算。
  if (PURPOSE_TAIL.test(tail) && earlier.some((other) => other.length === 4 && other.slice(0, 2) === tail)) return true;
  if (OUTCOME_TAIL.test(tail)) return earlier.some((other) => other !== phrase && other.endsWith(tail) && (other.length >= 6 || (other.length === 4 && other[0] === phrase[0])));
  return PURPOSE_TAIL.test(tail) && earlier.some((other) => other.length >= 6 && other.endsWith(tail));
}

/**
 * 同一个两字动宾开头的两项四字治法合成一项（2026-10-21 第十二轮；验收 M 集 21/360 例「健脾和胃，健脾益气」「活血通窍，活血化瘀」
 * 「养阴生津，养阴润肺」）：留第一项的位置，写成「开头两字 + 两个后半」，合成后最多六字。后半是「止痛、和胃、安神…」这类说目的的放后，
 * 其余（益气、化瘀、解毒、生津…）按原顺序在前——「健脾益气和胃」「活血化瘀通窍」「清热解毒生津」。三项及以上同头的不合（太长）。
 */
const PURPOSE_TAIL = /^(?:助运|止痛|止咳|平喘|安神|宁神|通络|通窍|止血|止泻|止呕|通便|消肿|利咽|明目|调经|止带|止痒|和胃|和中|润肺|润肠|降逆|开窍|散结|定志|固表|止汗|缩尿)$/u;
/** 两个动作的同义关系只读受治理对象表（不按相同尾字推断）。 */
function sameRemovalTail(left: string, right: string): boolean {
  const key = SYNONYM_UNITS.get(left);
  return left !== right && Boolean(key) && key === SYNONYM_UNITS.get(right);
}

/** 一项治法整项就是受控词表里的一条（正名或别名）时返回该条。 */
function wholeGovernedMethodEntry(item: string): TreatmentPrincipleEntry | undefined {
  return governedTreatmentMethodOccurrencesInText(item).map(({ entry }) => entry)
    .find((entry) => entry.canonical === item || (entry.aliases || []).includes(item));
}

export function mergedSameHeadTherapyPhrases(method: string): string {
  const parts = String(method || "").split(/([，,、；;])/u);
  const phrases = parts.filter((_, index) => index % 2 === 0).map((phrase) => phrase.trim());
  const used = new Set<number>();
  const merged = new Map<number, string>();
  phrases.forEach((phrase, index) => {
    if (used.has(index) || phrase.length !== 4 || !/^[\u4e00-\u9fff]{4}$/u.test(phrase)) return;
    // 开头两字同字，或同属受治理同义单元（养血/补血、益气/补气，第七十轮：「养血安神，补血养肝」评审判同义重复）。
    const headKey = (value: string) => SYNONYM_UNITS.get(value.slice(0, 2)) || value.slice(0, 2);
    const sameHead = phrases.filter((other) => other.length === 4 && headKey(other) === headKey(phrase));
    if (sameHead.length !== 2) return;
    const partners = phrases.flatMap((other, at) => at > index && !used.has(at) && other.length === 4 && headKey(other) === headKey(phrase) && other !== phrase ? [at] : []);
    if (partners.length !== 1) return;
    // 开头只是同义、字面不同的两项（养血安神、补血养肝）各说一件事，没法按「一个开头两个后半」处理：留前一项（教材项在前）。
    if (phrases[partners[0]].slice(0, 2) !== phrase.slice(0, 2)) {
      merged.set(index, phrase);
      used.add(partners[0]);
      return;
    }
    const tails = [phrase.slice(2), phrases[partners[0]].slice(2)];
    // 两个后半说的是同一件事（都是祛除类动词、对象相同，火与热算一个）：「滋阴降火，滋阴清热」「活血化瘀，活血祛瘀」不拼成六字
    //（「滋阴降火清热」，2026-11-08 第三十七轮甲方 11.05 病历4 复测：兼证带来的滋阴降火与补全治法给的滋阴清热）。
    // 留受控词表里编号更细的一项（滋阴降火 4.11.3.8.7 细于 滋阴清热 4.11.3.8），分不出时留前一项。
    if (sameRemovalTail(tails[0], tails[1])) {
      const depth = (item: string) => String(wholeGovernedMethodEntry(item)?.standardNumber || "").split(".").filter(Boolean).length;
      merged.set(index, depth(phrases[partners[0]]) > depth(phrase) ? phrases[partners[0]] : phrase);
      used.add(partners[0]);
      return;
    }
    // 不再拼成六字（「健脾益气和胃」，第四十一轮 r1054 回顾：甲方读成不规范的拼合项）：两项同头时留不说目的的那一项
    //（健脾益气，不留健脾和胃），都不是或都是说目的的留前一项。
    const second = phrases[partners[0]];
    const keepSecond = PURPOSE_TAIL.test(tails[0]) && !PURPOSE_TAIL.test(tails[1]);
    merged.set(index, keepSecond ? second : phrase);
    used.add(partners[0]);
  });
  if (merged.size === 0) return method;
  const kept: string[] = [];
  phrases.forEach((phrase, index) => {
    if (used.has(index)) return;
    if (kept.length > 0) kept.push(parts[index * 2 - 1] || "，");
    kept.push(merged.get(index) ?? phrase);
  });
  return kept.join("").replace(/^[，,、；;]+/u, "");
}

/**
 * 撤下一个兼证时，治法里只为它而写的那几项（2026-10-21 第十二轮）。按证名里的脏腑与病性字找对应的治法用词：
 * 一项治法含兼证要素的用词、又不含主证任何要素的用词，才算只属于兼证；主证教材治法里原有的不算。拿不准的一律保留。
 */
const ELEMENT_METHOD_WORDS: ReadonlyArray<readonly [RegExp, RegExp]> = [
  [/脾/u, /健脾|运脾|补脾|醒脾|实脾/u], [/胃/u, /和胃|养胃|益胃|清胃|温胃/u], [/肺/u, /宣肺|补肺|润肺|清肺|肃肺|敛肺/u],
  [/肾/u, /补肾|益肾|温肾|滋肾|固肾/u], [/肝/u, /疏肝|柔肝|养肝|平肝|清肝|泻肝/u], [/心/u, /养心|宁心|清心|补心/u],
  [/气虚|气不足|气亏/u, /益气|补气/u], [/血虚|血不足|血亏/u, /养血|补血/u], [/阴虚|阴亏|阴不足/u, /滋阴|养阴/u],
  [/阳虚|阳不足|阳衰/u, /温阳|助阳|补阳|温肾/u], [/精亏|精虚|精不足|髓海|髓亏/u, /填精|益精|生精|养髓|益髓|益智/u], [/气滞|气郁|郁滞/u, /理气|行气|疏肝|解郁/u], [/瘀/u, /活血|化瘀|祛瘀/u],
  [/痰/u, /化痰|祛痰|涤痰/u], [/湿/u, /化湿|燥湿|利湿|祛湿|渗湿|除湿/u], [/热|火/u, /清热|泻火|清火/u],
  [/寒/u, /散寒|温中|温经|祛寒/u], [/风/u, /祛风|疏风|息风/u], [/燥|津亏|津伤|津液/u, /生津|润燥/u], [/食/u, /消食|导滞/u],
  // 脱证的治法用词（团队 2026-12-01 审核 D096：撤下兼证「心阳暴脱证」后治法里还留着「回阳固脱」）。
  [/脱|亡阳|亡阴/u, /固脱|救脱|救逆|回阳/u],
];
export function therapyItemsOnlyFor(method: string, secondaryName: string, primaryName: string, primaryTextbookMethod = ""): string[] {
  const words = (name: string) => ELEMENT_METHOD_WORDS.filter(([element]) => element.test(name)).map(([, method]) => method);
  const secondaryWords = words(secondaryName);
  const primaryWords = words(primaryName);
  if (secondaryWords.length === 0) return [];
  return String(method || "").split(/[，,、；;]/u).map((item) => item.trim()).filter((item) =>
    item.length >= 2 &&
    secondaryWords.some((pattern) => pattern.test(item)) &&
    !primaryWords.some((pattern) => pattern.test(item)) &&
    !(primaryTextbookMethod && primaryTextbookMethod.includes(item)));
}

/**
 * 交付治法每一项的写法（2026-11-08 第三十七轮，甲方 11.05 测评：病历1「辛温解表，宣肺散寒，通络止痛，化痰」不符合临床习惯、
 * 病历2「…利咽止咳，清热化痰生津」不规范、病历14「治法冗杂」）。门诊治法逐项是四字短语（GB/T 16751.3 的治法条目绝大多数是四字），
 * 总共二到三项。两字项（化痰、止泻）是没写完的对症词，五六字项多是两项粘在一起（清热化痰生津、滋阴降火清热）。
 * 补写治法（m03-method-coverage）只收四字项，交付面按同一判据收口（delivered-surface clinicalMethodItems）。
 */
export const DELIVERED_METHOD_ITEM_CAP = 3;
export function isStandardMethodItem(item: string): boolean {
  return /^[\u4e00-\u9fff]{4}$/u.test(String(item || "").trim());
}
