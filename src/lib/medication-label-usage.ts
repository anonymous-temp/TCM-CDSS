export type MedicationLabelUsage = {
  route?: string;
  singleDose?: string;
  frequency?: string;
  administrationTiming?: string;
  course?: string;
};

function clean(value: string): string {
  return value.trim().replace(/^[：:，,；;。\s]+|[：:，,；;。\s]+$/g, "");
}

// 只抽取说明书原文中实际出现的给药动作。列表按长词优先排列，避免“温开水送服”
// 被截成“送服”；不得根据剂型或药名推断未写明的给药途径。
const ROUTE_PHRASES = [
  "温开水冲服", "温开水送服", "温开水泡服", "开水冲服", "开水送服", "开水泡服",
  "烊化兑服", "另煎兑服", "舌下含服", "直肠给药", "肛门直肠给药", "阴道给药",
  "雾化吸入", "口腔吸入", "鼻腔喷雾", "喷射给药", "口腔用药", "肛门用药",
  "局部外用", "外用药", "开水冲泡", "开水泡饮", "温开水冲饮", "开水冲饮",
  "水煎服", "泡服", "煎服", "调服", "嚼服", "口嚼服", "咀嚼服用", "咀嚼口服",
  "咀嚼咽下", "口含服", "含服", "含化", "吞服", "冲服", "送服", "兑服", "化服",
  "服用", "饮服", "冲饮", "代茶饮", "饮用", "含漱", "漱口", "熏洗", "灌洗",
  "坐浴", "泡足", "喷鼻", "滴眼", "滴鼻", "滴耳用", "吸入", "灌肠", "纳肛",
  "肛门塞入", "肛门给药", "塞入栓剂", "穴位贴敷", "贴敷", "喷或敷药", "涂抹",
  "涂药", "敷药", "点耳", "口嚼", "嚼碎服", "直射疚法", "外贴", "外用", "口服",
] as const;
const EXTERNAL_ROUTE_PREFIXES = new Set(["外用"]);
const ADJACENT_APPLICATION_SITE = /^(?:贴|贴敷|敷|涂|涂擦|搽|擦|喷|滴|塞|纳|置|注入|取适量(?:涂|敷|搽|擦))[^。；;]{0,50}(?:患处|局部|脐部|脐中|眼内|眼部|鼻腔|鼻孔|肛门|直肠|阴道|皮肤|穴位|部位)$/;
const SITE_BOUND_ROUTE = /(?:贴敷|外贴|贴|涂擦|涂敷|涂抹|涂|搽|擦|喷射|喷|滴|点|塞|纳|置|撒放|敷盖|敷|抹洗|冲洗|送|挤|插|放|覆盖)(?:于|入|至|在)?[^，,。；;]{0,32}(?:患处|患部|局部|脐部|脐中|创面|溃疡面|牙痛处|烫伤处|忠处|眼睑内|眼内|患眼|鼻内|鼻腔|鼻孔|口腔|咽喉部|肛门内|肛门|直肠内|直肠|阴道深部|阴道深处|阴道|外阴|宫颈区|皮肤|穴位|痛点|耳内|前额|太阳穴|下腹)/;
const TIMED_ORAL_ROUTE = /(?:饭前|饭后|空腹|睡前|早晨|晨起|清晨|早晚)[^，,。；;]{0,8}(?:口服|服用|服)/;
const INLINE_ORAL_ACTION = /[含服](?=[一二两三四五六七八九十半\d])/;
const BARE_SINGLE_DOSE = /^(?:\d+(?:\.\d+)?|[一二两三四五六七八九十半]+)(?:\s*[～~\-—至]\s*(?:\d+(?:\.\d+)?|[一二两三四五六七八九十半]+))?\s*(?:微克|毫克|克|千克|毫升|mL|ml|滴|喷|贴|枚|片|粒|丸|袋|包|支)$/i;

function routeFromFragments(fragments: readonly string[]): string | undefined {
  for (let index = 0; index < fragments.length; index += 1) {
    const fragment = fragments[index];
    const siteBound = fragment.match(SITE_BOUND_ROUTE)?.[0];
    if (siteBound) return clean(siteBound);
    const timedOral = fragment.match(TIMED_ORAL_ROUTE)?.[0];
    const inlineOral = fragment.match(INLINE_ORAL_ACTION)?.[0];
    const prefix = ROUTE_PHRASES.find((candidate) => fragment.includes(candidate));
    if (!prefix && !timedOral && !inlineOral) continue;
    if (timedOral && !prefix) return clean(timedOral);
    if (inlineOral && !prefix) return inlineOral;
    const adjacent = fragments[index + 1];
    if (fragment === prefix && EXTERNAL_ROUTE_PREFIXES.has(prefix) && adjacent && ADJACENT_APPLICATION_SITE.test(adjacent)) {
      return `${fragment}，${adjacent}`;
    }
    // Return an exact source substring. A route fragment that also contains an executable dose is
    // not copied wholesale into the route field; the dose is projected independently below.
    return prefix;
  }
  return undefined;
}

export function parseMedicationLabelUsage(value: unknown): MedicationLabelUsage {
  const source = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  if (!source) return {};
  const fragments = source.split(/[，,。；;]+/).map(clean).filter(Boolean);
  const route = routeFromFragments(fragments);
  const timedDose = fragments.map(fragment => /^(每晚|每晨)\s*([\d一二两三四五六七八九十]+\s*(?:粒|枚|片))$/u.exec(fragment)).find(Boolean);
  const singleDose = fragments.find((item) =>
    (item.includes("一次") || item.includes("每次")) &&
    !item.includes("一日") && !item.includes("每日") && !item.includes("每天") &&
    !/(?:小时|分钟).*(?:一次|每次)/.test(item)) ||
    fragments.find((item) => BARE_SINGLE_DOSE.test(item)) || timedDose?.[2];
  const frequency = fragments.find((item) =>
    ((item.includes("一日") || item.includes("每日") || item.includes("每天")) && item.includes("次")) ||
    /(?:每\s*)?\d+(?:\.\d+)?\s*小时[^。；;]{0,12}(?:一次|1次|换药一次)/.test(item)) || timedDose?.[1];
  const administrationTiming = fragments.find((item) =>
    item.includes("饭前") || item.includes("饭后") || item.includes("餐前") || item.includes("餐后") ||
    item.includes("空腹") || item.includes("睡前") || item.includes("晨起"));
  const course = fragments.find((item) =>
    (item.includes("疗程") || item.includes("连用") || item.includes("连续服用")) &&
    (item.includes("日") || item.includes("天") || item.includes("周")));
  return {
    ...(route ? { route } : {}),
    ...(singleDose ? { singleDose } : {}),
    ...(frequency ? { frequency } : {}),
    ...(administrationTiming ? { administrationTiming } : {}),
    ...(course ? { course } : {}),
  };
}

export const AGE_DOSE_REVIEW = "用量和频次待医师按本例年龄及同规格说明书核定。";
const LABEL_AGE_MARKER = /岁|月龄|成人|儿童|小儿|婴幼儿|婴儿|新生儿|青少年/u;
function hasKnownSpecification(value: unknown): boolean {
  return typeof value === "string" && Boolean(value.trim()) &&
    !/^(?:—|-|无|未知|不详|未提供|未注明|详见(?:说明书|包装))$/u.test(value.trim());
}

const CHILD_SUBJECT = /小儿|儿童|婴幼儿|婴儿|新生儿|岁以[内下]|周岁/u;
const CHILD_ADJUSTMENT = /酌减|酌情|减量|减半|遵医嘱/u;
const STATED_AMOUNT = /(?:一次|每次)|[\d一二两三四五六七八九十半]\s*(?:克|g|毫升|ml|片|粒|丸|袋|支|瓶|包|枚|贴)/iu;
const DAILY_FREQUENCY = /(?:一日|每日|每天)[^，,。；;]*次/u;

/**
 * 成人按说明书取量时，说明书末尾只对儿童附带的一句调整（「小儿酌减」「儿童遵医嘱」「周岁以内酌减」）不带数量，
 * 不构成另一个年龄档。8,807 份本地说明书里约一成是这种写法；把它们算成「按年龄分档」会让成人也拿不到用量。
 */
/**
 * 说明书写了儿童用量（按年龄分档、小儿一次若干，或本身是小儿用药）。只写成人量、儿童只说「酌减」「遵医嘱」的不算
 *（第六十五轮：未满 12 岁不推荐这类品种，见 medicine-candidate-exclusion.ts）。中文数字分档（「四岁至七岁」）也算写了。
 */
export function labelHasChildDosing(source: string, name = ""): boolean {
  if (/^(?:小儿|儿童|婴儿)/u.test(name.trim())) return true;
  return /岁|月龄|儿童|小儿|婴幼儿|婴儿|新生儿|青少年/u.test(withoutChildAdjustmentClauses(String(source || "")));
}

function withoutChildAdjustmentClauses(source: string): string {
  return source.split(/(?<=[，,。；;：:])/u)
    .filter((piece) => {
      const clause = piece.replace(/[，,。；;：:]$/u, "").trim();
      return !(CHILD_SUBJECT.test(clause) && CHILD_ADJUSTMENT.test(clause) && !STATED_AMOUNT.test(clause));
    })
    .join("").replace(/[，,；;：:]\s*(?:或遵医嘱)?(?=[。；;]?$)/u, "").trim();
}

/** 「一次20～30毫升，一日3～4次；儿童一岁以内一次5毫升…」：开头不分年龄的一句是通用（成人）用量，其后才是儿童档。 */
function leadingGeneralUsage(source: string): MedicationLabelUsage | undefined {
  const dosed = source.split(/[。；;]/u).map((part) => part.trim()).filter((part) => /(?:一次|每次)/u.test(part));
  if (dosed.length < 2 || LABEL_AGE_MARKER.test(dosed[0]) || !dosed.slice(1).every((part) => CHILD_SUBJECT.test(part))) return undefined;
  const usage = parseMedicationLabelUsage(dosed[0]);
  return usage.singleDose && usage.frequency ? usage : undefined;
}

/** 说明书把成人与儿童并列写时，取「成人」一句里的单次量和同句的每日次数；找不到唯一的一句就不取。 */
function adultClauseUsage(source: string): MedicationLabelUsage | undefined {
  const found: MedicationLabelUsage[] = [];
  const sentences = source.split(/[。；;]/u);
  for (const sentence of sentences) {
    const fragments = sentence.split(/[，,]/u).map((part) => part.trim()).filter(Boolean);
    const at = fragments.findIndex((part) => /^(?:\d+[、.．]\s*)?成人/u.test(part));
    if (at < 0) continue;
    const own = fragments[at].replace(/^(?:\d+[、.．]\s*)?成人[：:]?\s*/u, "");
    const dose = /(?:一次|每次)/u.test(own) ? own
      : fragments.slice(at + 1).find((part) => /(?:一次|每次)/u.test(part) && !CHILD_SUBJECT.test(part) && !DAILY_FREQUENCY.test(part));
    // 每日次数与单次量同句；各年龄档共用的次数也可能单独成句（「…成人一次10克；一日3次；饭后服」）。
    const frequency = fragments.slice(at).find((part) => DAILY_FREQUENCY.test(part) && !/(?:一次|每次)/u.test(part.replace(DAILY_FREQUENCY, "")) && !CHILD_SUBJECT.test(part))
      || sentences.find((other) => /^(?:一日|每日|每天)[^，,]*次$/u.test(other.trim()))?.trim();
    if (!dose || !frequency || /岁|月龄|体重|公斤|kg/iu.test(dose)) return undefined;
    found.push({ singleDose: dose, frequency });
  }
  return found.length === 1 ? found[0] : undefined;
}

/**
 * Keep the dose and frequency in the same explicitly applicable label clause.
 * 年龄未登记时按成人取量（与饮片剂量的默认口径一致：甲方的真实门诊病历多数不带年龄）；
 * 已知未成年而说明书没有适用的儿童档时不给数量，由医师核定。
 */
export function medicationLabelUsageForPatient(value: unknown, age: number | undefined, name = "", _specification?: string | null):
    MedicationLabelUsage & { review?: string } {
  void _specification;
  const source = typeof value === "string" ? value.trim() : "";
  const usual = parseMedicationLabelUsage(source);
  const ageScoped = LABEL_AGE_MARKER.test(source);
  const firstClause = source.split(/[，,。；;]/u, 1)[0];
  const commonRoute = !ageScoped ? usual.route : !LABEL_AGE_MARKER.test(firstClause) ? parseMedicationLabelUsage(firstClause).route : undefined;
  const pending = { ...(commonRoute ? { route: commonRoute } : {}), review: AGE_DOSE_REVIEW };
  if (!source || (age !== undefined && (!Number.isFinite(age) || age < 0)) ||
      /(?:体重|每公斤|每千克|mg\s*\/\s*kg)/iu.test(source)) return pending;
  const adult = age === undefined || age >= 18;
  if (!ageScoped) return adult ? usual : pending;
  // 专为儿童的品种（药名以「小儿」「儿童」起首）没有成人用量可取。
  if (adult && !/^(?:小儿|儿童|婴儿)/u.test(name)) {
    const general = withoutChildAdjustmentClauses(source);
    if (general && !LABEL_AGE_MARKER.test(general)) return parseMedicationLabelUsage(general);
    const selected = adultClauseUsage(source);
    if (selected) return { ...parseMedicationLabelUsage(`${selected.singleDose}，${selected.frequency}`), route: commonRoute };
    const leading = leadingGeneralUsage(source);
    if (leading) return { ...leading, route: leading.route || commonRoute };
  }
  if (age === undefined) return pending;
  const clauses = source.split(/[。；;]/u).map(part => part.trim()).filter(Boolean);
  const matches: string[] = [];
  for (const clause of clauses) {
    const range = /^(\d+(?:\.\d+)?)\s*[-～~至]\s*(\d+(?:\.\d+)?)岁[，,]\s*(.+)$/u.exec(clause.replace(/^口服[，,]/u, ""));
    if (range && age >= Number(range[1]) && age <= Number(range[2])) matches.push(range[3]);
    const adult = /^成人[，,：:]?\s*((?:一次|每次).+)$/u.exec(clause.replace(/^口服[，,]/u, ""));
    if (age >= 18 && adult) matches.push(adult[1]);
  }
  if (matches.length === 1 && !/岁|月龄|儿童|成人|小儿|婴儿|体重|公斤|kg/iu.test(matches[0])) {
    const selected = parseMedicationLabelUsage(matches[0]);
    if (selected.singleDose && selected.frequency) return { ...selected, route: selected.route || commonRoute };
  }
  if (matches.length || /\d+\s*[-～~至]\s*\d+岁/u.test(source)) return pending;
  // A single child dose followed by its frequency, e.g. “一次3克，小儿一次1克，一日3次，或遵医嘱”。
  const child = source.match(/(?:^|[。；;，,])(?:小儿|儿童)((?:一次|每次)[^，,。；;]+[，,](?:一日|每日)\s*[\d一二两三四五六七八九十～~至－-]+次)(?:[，,]或遵医嘱)?[。.]?$/u);
  if (age < 18 && child && !/岁|月龄|公斤|体重|kg/iu.test(source)) {
    const selected = parseMedicationLabelUsage(child[1]);
    if (selected.singleDose && selected.frequency &&
        (source.match(/(?:小儿|儿童)(?:一次|每次)/gu) || []).length === 1) return { ...selected, route: selected.route || commonRoute };
  }
  if (age >= 1 && age < 18 && /^(?:儿童|小儿)/u.test(name) &&
      /^(?:口服[。，,])?(?:一次|每次)[^。；;]+[。；;]周岁以内酌减[。]?$/u.test(source) &&
      !/岁|月龄|体重|kg/iu.test(source.replace("周岁以内酌减", ""))) return usual;
  return pending;
}

type ArchivedMedicineUse = MedicationLabelUsage & {
  name?: string;
  specification?: string;
  evidenceFingerprint?: string;
};

export function medicineUsageParts(item: {
  route?: string | null; singleDose?: string | null; frequency?: string | null;
  administrationTiming?: string | null; course?: string | null; usageBoundary?: string | null;
}): string[] {
  if (item.usageBoundary?.includes(AGE_DOSE_REVIEW)) return [AGE_DOSE_REVIEW];
  const dose = item.frequency && item.singleDose && /^(?:每晨|每晚)$/u.test(item.frequency)
    ? [item.frequency + item.singleDose] : [item.singleDose, item.frequency];
  return [item.route, ...dose, item.administrationTiming, item.course]
    .filter((part): part is string => typeof part === "string" && Boolean(part.trim()));
}

/** Display an archived proposal against the exact label and the patient's age. */
export function medicineInstructionsForReport(
  item: ArchivedMedicineUse,
  label: { fingerprint?: string; name?: string; specification?: string; usage?: string } | undefined,
  age: number | undefined,
): string {
  if (!label?.name || !label.fingerprint || label.fingerprint !== item.evidenceFingerprint ||
      label.name !== item.name || !hasKnownSpecification(label.specification) || label.specification !== item.specification) {
    return "未取得可核对的同规格说明书用法用量，须核对实物说明书。";
  }
  const source = label.usage || "";
  const selected = medicationLabelUsageForPatient(source, age, item.name, label.specification);
  if (selected.review) return selected.review;
  // Preserve the exact infant exception and an explicitly applicable child clause.
  if (age !== undefined && age < 18 && source.includes("周岁以内酌减")) return source;
  const child = age !== undefined && age < 18 && source.match(/(?:小儿|儿童)(?:一次|每次)[^。；;]+/u);
  if (child && selected.singleDose && selected.frequency &&
      child[0].includes(selected.singleDose) && child[0].includes(selected.frequency)) {
    return [selected.route, child[0]].filter(Boolean).join("，");
  }
  // A historical proposal that chose another age band requires review. Never print its number.
  if ((item.singleDose && item.singleDose !== selected.singleDose) ||
      (item.frequency && item.frequency !== selected.frequency)) return AGE_DOSE_REVIEW;
  if (selected.frequency && selected.singleDose && source.includes(selected.frequency + selected.singleDose)) {
    return [selected.route, selected.frequency + selected.singleDose].filter(Boolean).join("，");
  }
  return [selected.route, selected.singleDose, selected.frequency].filter(Boolean).join("，") || AGE_DOSE_REVIEW;
}
