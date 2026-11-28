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

/** Keep the dose and frequency in the same explicitly applicable label clause. */
export function medicationLabelUsageForPatient(value: unknown, age: number | undefined, name = "", specification?: string | null):
    MedicationLabelUsage & { review?: string } {
  const source = typeof value === "string" ? value.trim() : "";
  const usual = parseMedicationLabelUsage(source);
  const ageScoped = LABEL_AGE_MARKER.test(source);
  const firstClause = source.split(/[，,。；;]/u, 1)[0];
  const commonRoute = !ageScoped ? usual.route : !LABEL_AGE_MARKER.test(firstClause) ? parseMedicationLabelUsage(firstClause).route : undefined;
  const pending = { ...(commonRoute ? { route: commonRoute } : {}), review: AGE_DOSE_REVIEW };
  if (!source || (specification !== undefined && !hasKnownSpecification(specification)) ||
      (age !== undefined && (!Number.isFinite(age) || age < 0)) ||
      /(?:体重|每公斤|每千克|mg\s*\/\s*kg)/iu.test(source)) return pending;
  if (!ageScoped) {
    return age !== undefined && age >= 18 ? usual : pending;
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
    return "本条未提供可核对的同规格用法用量，须核对实物说明书。";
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
