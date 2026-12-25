/**
 * 「无」的**非否定用法**：无法/无从/无以 是情态，无需/无须 是建议，无论/无非 是连词。
 * 与上面那张体征表不同，这是一个**封闭的语法类**（现代汉语里「无+虚词」就这几个），
 * 枚举它是安全的，不属于「穷举自然语言」。
 * 实测代价：`无法完全否认呕血` 原本判 negative——「排除不了呕血」被读成「已否认呕血」，
 * 红旗直接被抹掉。这是本次审计里方向最危险的一条。
 */
import { classifyBlanketAnswer, endsWithBlanketQuantifiedNegation, stripBlanketQuantifierPrefix } from "./clinical-vocabulary-blanket";
import currentMedicationReading from "../data/current-medication-reading.source.json" with { type: "json" };

const NON_NEGATING_WU_MODAL = /^无(?:法|从|以|需|须|论|非)/;

/**
 * 「无（明显、明确、特殊、任何…）诱因」「无明显原因」「未见明确诱因」说的是起病没有诱因，不是否认后面那件事（第一一四轮）。
 * 此前四处各写一份，收的写法都不同，结果是同一句话换一个修饰词就丢红旗：
 *  · 安全门只收「无明显诱因」「无诱因」——「1天前无明确诱因出现剧烈胸痛2小时，伴大汗」「无特殊诱因出现抽搐」零红旗；
 *  · 事实层的引文核验只在短语紧贴引文时放行——标准写法「无明显诱因出现呕血」中间隔着「出现」，模型的正确发现被当成否认丢掉；
 *  · 分句极性一种都不收——「患者无明显诱因出现胃脘胀痛」整句读成否认，这个主症在方剂召回、教材行核对里都不算本例表现。
 * 构词式守卫：否认动词 + 至多一个修饰词 + 诱因类名词，都是闭集。不收「否认」：「否认明显诱因及发热」是一串否认。
 */
export const NO_TRIGGER_PHRASE_SOURCE = "(?:没有|并无|未见|未发现|无|没)(?:任何|明显|明确|特殊|特别|显著|确切|具体|固定)?的?(?:诱发因素|诱发原因|诱因|原因|病因)";
const NO_TRIGGER_PHRASE = new RegExp(NO_TRIGGER_PHRASE_SOURCE, "gu");
/** 等长遮蔽，下标不变；只给「后面这件事是否被否认」的判断用。 */
export function maskNoTriggerPhrases(text: string): string {
  return text.replace(NO_TRIGGER_PHRASE, (phrase) => "＿".repeat(phrase.length));
}
/** 短语后面直接接着事件时才遮（「无明显诱因下出现头痛」）；单写「无明显诱因」、或后面是并列的否认项（「无明显诱因及发热」）照旧是否认。 */
const NO_TRIGGER_BEFORE_EVENT = new RegExp(`${NO_TRIGGER_PHRASE_SOURCE}(?=(?:的?情况下|下|后|而|即|便|就)?[^\\s，,、。；;：:！!？?）)及和或与且并等者的＿]{2})`, "gu");

export type ClinicalClausePolarity = "affirmed" | "negative" | "uncertain";
export type ClinicalEventTemporalScope = "current" | "historical" | "historical_resolved";

const PATIENT_SUBJECT_MARKER = /^(?:患者本人|患者|病人|患儿|本人|我)$/;
const CLINICAL_SUBJECT_MARKERS = /(?:我|其)?(?:父亲|母亲|爸爸|妈妈|爸|妈|父母|家属|家人|家里人|亲属|祖父|祖母|爷爷|奶奶|外祖父|外祖母|姥爷|姥姥|儿子|女儿|哥哥|姐姐|弟弟|妹妹|兄|姐|弟|妹|兄弟|姐妹|丈夫|妻子|配偶|岳父|岳母|岳父母|公公|婆婆|公婆|伯父|伯母|叔叔|婶婶|舅舅|舅妈|姑姑|姑父|姨妈|姨父|侄子|侄女|外甥|外甥女)|(?:其|我)[父母](?![乳体婴系胎])|患者本人|患者|病人|患儿|本人|我/g;
const REPORTER_RELATIVE_SOURCE = "(?:家属|家人|亲属|儿子|女儿|妻子|丈夫|配偶|母亲|父亲|(?:其|我)[父母]|妈妈|爸爸|老伴|哥哥|弟弟|姐姐|妹妹|兄弟|姐妹)";
const REPORTER_RELATIVE_AT_END = new RegExp(`${REPORTER_RELATIVE_SOURCE}$`);

const informantWords = (words: readonly string[]) => [...words].sort((left, right) => right.length - left.length).join("|");
const INFORMANT_BEFORE_RELATIVE = new RegExp(`(?:${informantWords(currentMedicationReading.relativeSubject.informantBefore)})$`, "u");
const INFORMANT_AFTER_RELATIVE = new RegExp(`^(?:${informantWords(currentMedicationReading.relativeSubject.informantAfter)})`, "u");
/** 亲属是给药/买药来源（「母亲给的华法林」「父亲送的药」）时不是用药主语；「母亲给自己买的」中间隔了「自己」不命中。 */
const RELATIVE_GIVER_AFTER = /^(?:给|送|买|寄|留)(?:予|与|患者|病人|患儿|其|我)?的/u;

/**
 * 亲属自述（第一一七轮，构词式守卫；词表在 current-medication-reading.source.json relativeSubject.selfReport）。
 *「丈夫诉突发胸痛」里丈夫是讲述人，胸痛是患者的；「丈夫诉自己胸痛」「母亲说自己一直吃华法林」里「自己」回指说话的亲属，
 * 说的是亲属本人。只认这一种写法：具体称谓 + 紧跟的讲述动词 + （时间副词）+ 自己/本人/自身。以下都不算，照旧按患者本人：
 *  · 称谓与动词之间有别的字（「丈夫陪同下诉自己胸痛」是患者在丈夫陪同下自述；「家属代诉自己胸痛」是替患者说）；
 *  · 动词与「自己」之间有别的字（「丈夫诉患者自己胸痛」「家属诉其自己停药」）；
 *  · 泛称的讲述人（家属、家人、亲属），或称谓前是对象介词（「向丈夫诉自己胸痛」「对母亲说自己…」是患者对亲属说）；
 *  ·「自己」后面是「的」或另一个人（「丈夫诉自己的妻子胸痛」「母亲诉自己孩子发热」）。
 * 两处读法（最近称谓、分句承接）共用这一个判断；「自己」之后到所述内容之间还隔着什么，由两处各按自己的口径再收一道。
 */
const RELATIVE_SELF_REPORT = currentMedicationReading.relativeSubject.selfReport;
const SELF_REPORT_ADVERBS = `(?:${informantWords(RELATIVE_SELF_REPORT.adverbs)})*`;
const SELF_REPORT_AFTER_RELATIVE = new RegExp(
  `^(?:${informantWords(RELATIVE_SELF_REPORT.reportVerbs)})${SELF_REPORT_ADVERBS}(?:${informantWords(RELATIVE_SELF_REPORT.reflexives)})${SELF_REPORT_ADVERBS}`, "u");
const SELF_REPORT_GENERIC_INFORMANT = new RegExp(`(?:${informantWords(RELATIVE_SELF_REPORT.genericInformants)})$`, "u");
/** 亲属自述称谓前只许出现段首栏名、时间副词或「患者/病人/患儿/其/我(的)」领属（白名单，拦住「患者告诉丈夫」「叫醒丈夫」等听话人写法）。 */
const SELF_REPORT_ALLOWED_PREFIX = new RegExp(
  `^\\s*(?:(?:${informantWords(currentMedicationReading.relativeSubject.sectionLabels)})\\s*[：:]\\s*)?${SELF_REPORT_ADVERBS}(?:(?:患者|病人|患儿|其|我)的?)?$`, "u");
const SELF_REPORT_OTHER_PERSON = new RegExp(`^(?:${informantWords(RELATIVE_SELF_REPORT.otherPersonStarts)}|${CLINICAL_SUBJECT_MARKERS.source})`, "u");
const SELF_REPORT_USE_VERB = `(?:${informantWords(RELATIVE_SELF_REPORT.useVerbs)})`;
/** 「自己」到所述表现之间只许是起病、程度的引语和至多一个服药动词；一次性的「吃了」「服过」不是在用。 */
const SELF_REPORT_BRIDGE = new RegExp(
  `^(?:${informantWords([...RELATIVE_SELF_REPORT.adverbs, ...RELATIVE_SELF_REPORT.bridgeWords])})*${SELF_REPORT_USE_VERB}?$`, "u");
const SELF_REPORT_EVENT_USE = new RegExp(`^${SELF_REPORT_ADVERBS}${SELF_REPORT_USE_VERB}(?:${informantWords(RELATIVE_SELF_REPORT.eventAspects)})`, "u");

/** segment 里 [markerStart, markerEnd) 这个称谓是不是在自述：是则返回「自己」（连同其后的时间副词）结束的位置。 */
export function relativeSelfReportEnd(segment: string, markerStart: number, markerEnd: number): number | undefined {
  if (SELF_REPORT_GENERIC_INFORMANT.test(segment.slice(markerStart, markerEnd)) || !SELF_REPORT_ALLOWED_PREFIX.test(segment.slice(0, markerStart))) return undefined;
  const reported = segment.slice(markerEnd).match(SELF_REPORT_AFTER_RELATIVE);
  if (!reported) return undefined;
  const end = markerEnd + reported[0].length;
  return SELF_REPORT_OTHER_PERSON.test(segment.slice(end)) ? undefined : end;
}

export function assertionSentenceStart(normalized: string, index: number): number {
  return Math.max(
    normalized.lastIndexOf("。", index - 1),
    normalized.lastIndexOf(".", index - 1),
    normalized.lastIndexOf("；", index - 1),
    normalized.lastIndexOf(";", index - 1),
    normalized.lastIndexOf("\n", index - 1),
  ) + 1;
}

/** 确定性检查与事实层引用共用最近主语、代诉人和陪同家属的判断。 */
export function clinicalAssertionSubjectAt(normalized: string, index: number, hardStart = assertionSentenceStart(normalized, index)): "patient" | "non_patient" {
  const prefix = normalized.slice(hardStart, index);
  let subject: "patient" | "non_patient" = /家族史\s*[:：]?/.test(prefix) ? "non_patient" : "patient";
  const clauseStart = Math.max(
    hardStart,
    normalized.lastIndexOf("，", index - 1) + 1,
    normalized.lastIndexOf(",", index - 1) + 1,
  );
  const clauseEndCandidates = ["，", ",", "。", ".", "；", ";", "\n"]
    .map((marker) => normalized.indexOf(marker, index))
    .filter((value) => value >= 0);
  const clauseEnd = clauseEndCandidates.length > 0 ? Math.min(...clauseEndCandidates) : normalized.length;
  const clause = normalized.slice(clauseStart, clauseEnd);
  const assertionOffset = index - clauseStart;
  let nearestDistance = Number.POSITIVE_INFINITY;
  CLINICAL_SUBJECT_MARKERS.lastIndex = 0;
  for (const match of clause.matchAll(CLINICAL_SUBJECT_MARKERS)) {
    const markerStart = match.index ?? 0;
    const markerEnd = markerStart + match[0].length;
    // 介词「与/跟/同/和」后面的亲属是同伴、不是主语（2026-10-18，构词式守卫）：「与丈夫发生争吵时突然出现剧烈头痛」
    // 头痛的是患者，此前按最近的亲属词判成「非患者」，蛛网膜下腔出血的典型诱因描述因此零红旗（验收集 A-eme-0089）。
    if (!PATIENT_SUBJECT_MARKER.test(match[0]) && /[与跟同和]$/u.test(clause.slice(0, markerStart))) continue;
    // 代述、陪同、送诊、发现病情的家属是讲述人或同伴，不是这句话的主语（第一一六轮，构词式守卫）：「丈夫陪同就诊时诉长期服用华法林」
    //「家属发现其意识不清」「据家属介绍今晨呕血」「女儿送来急诊时呼吸困难」此前按最近的亲属词判成「非患者」，确定性层的红旗与抗凝边界都读不到。
    // 亲属后面紧跟患病、用药的陈述（「母亲有…」「丈夫近日胸痛」）不在此列；「母亲发现高血压10年」的发现后面不是其/患者，也不在此列。
    // 亲属自述（第一一七轮）：「丈夫诉自己胸痛」「妻子反映自己近日心悸」说的是亲属本人。「自己」到这处表现之间只隔起病、程度引语时才算；
    // 隔着别的（「自己发现其意识不清」「自己停药后胸痛」「自己左侧…」）拿不准，照下面的讲述人读法按患者本人。
    if (!PATIENT_SUBJECT_MARKER.test(match[0])) {
      const reportedEnd = relativeSelfReportEnd(clause, markerStart, markerEnd);
      if (reportedEnd !== undefined && assertionOffset >= reportedEnd && SELF_REPORT_BRIDGE.test(clause.slice(reportedEnd, assertionOffset))) return "non_patient";
    }
    if (!PATIENT_SUBJECT_MARKER.test(match[0]) && (INFORMANT_BEFORE_RELATIVE.test(clause.slice(0, markerStart)) || INFORMANT_AFTER_RELATIVE.test(clause.slice(markerEnd)) || RELATIVE_GIVER_AFTER.test(clause.slice(markerEnd)))) continue;
    const distance = markerEnd <= assertionOffset
      ? assertionOffset - markerEnd
      : markerStart >= assertionOffset
        ? markerStart - assertionOffset
        : 0;
    if (distance <= nearestDistance) {
      nearestDistance = distance;
      const relativeSelfMarker =
        match[0] === "本人" &&
        REPORTER_RELATIVE_AT_END.test(clause.slice(Math.max(0, markerStart - 8), markerStart));
      subject = PATIENT_SUBJECT_MARKER.test(match[0]) && !relativeSelfMarker ? "patient" : "non_patient";
    }
  }
  CLINICAL_SUBJECT_MARKERS.lastIndex = 0;
  const reporterPrefix = normalized.slice(hardStart, index);
  if (
    new RegExp(`${REPORTER_RELATIVE_SOURCE}\\s*(?:代诉|诉|说|称|反映|报告|告知|提供病史)\\s*[：:]?[^。；;\\n]*$`).test(reporterPrefix) &&
    !new RegExp(`${REPORTER_RELATIVE_SOURCE}\\s*(?:本人|自己|有|出现|发生|突发|患有)`).test(reporterPrefix)
  ) {
    subject = "patient";
  }

  return subject;
}

/**
 * 没写主语的分句承接同一句前面分句的主语（第一一六轮；此前只在在用药说明书那一处有，安全门、注意事项的用药读法都把
 *「父亲患高血压，长期口服硝苯地平」「母亲房颤，服华法林」读成患者本人在用）。只在有正面依据时判家属：
 *  · 亲属后面紧接着就是患病、用药的陈述（父亲患…、母亲房颤、其父冠心病、奶奶长期服…），之后的分句只有病史、用药的接续；
 *  · 写到患者、本人、既往、就诊与近期起病、否认或健在的分句换回患者；亲属只是陪同、代诉、发现、给药的人，或药是亲属的（「丈夫的药」），也算患者。
 * 拿不准一律按患者本人：这条只许把家属在用从本人在用里拿掉，不许让患者在用的药漏读。词表在 current-medication-reading.source.json。
 */
const RELATIVE_SUBJECT = currentMedicationReading.relativeSubject;
const relativeWords = (words: readonly string[]) => [...words].sort((a, b) => b.length - a.length)
  .map((word) => word.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")).join("|");
const RELATIVE_SELF_MARKER = new RegExp(relativeWords(RELATIVE_SUBJECT.patientMarkers), "gu");
const RELATIVE_OBJECT_BEFORE = new RegExp(`(?:${relativeWords(RELATIVE_SUBJECT.objectBefore)})$`, "u");
const RELATIVE_STATEMENT = new RegExp(
  `^(?:(?:${relativeWords(RELATIVE_SUBJECT.statementLead)})|\\d+\\s*(?:余|多)?年前?)*` +
  `(?:(?:${relativeWords(RELATIVE_SUBJECT.statementStarts)})|[^，,${RELATIVE_SUBJECT.conditionPrefixBlockers}]{0,6}?(?:${relativeWords(RELATIVE_SUBJECT.conditionWords)}))`, "u");
/**
 * 亲属自述的病史句（可承接到后续逗号分句，如「母亲诉自己有房颤，长期服用华法林」）：
 * 必须是完整的患病陈述（有/患/确诊 + 病名收尾，只允许带史/年数/并列病名），绝不接受「有病历本」「因病无法陪同」「确诊单未带」等半截句。
 */
const SELF_REPORT_COND_ITEM = `[^，,。；;\\n${RELATIVE_SUBJECT.conditionPrefixBlockers}]{0,4}?(?:${relativeWords(RELATIVE_SUBJECT.conditionWords)})(?:病|史|症|多年|余年|\\d+\\s*(?:余|多)?年|等)?`;
const RELATIVE_SELF_REPORT_DISEASE = new RegExp(
  `^(?:(?:${relativeWords([...RELATIVE_SUBJECT.statementLead, ...RELATIVE_SELF_REPORT.adverbs])})|\\d+\\s*(?:余|多)?年前?)*` +
  `(?![^，,]*(?:测|量|监|记录))(?![^，,]*手术$)` +
  `(?:患有|患|有|确诊为?|诊断为)${SELF_REPORT_COND_ITEM}(?:[、和及与]${SELF_REPORT_COND_ITEM})*$`, "u");
/**
 * 亲属自述的用药句（「母亲说自己一直吃华法林」「其父称自身也在服阿司匹林」）：
 * 只认当前分句本身为亲属用药，不向下一逗号分句承接主语（免得「使用轮椅送诊，长期服用华法林」「服侍起居，长期服用华法林」「吃住在医院，长期服用华法林」
 * 把下一分句里患者的抗凝药读成亲属的）。同时排除泛用动词「使用/应用」（「使用药盒分装华法林」「应用手机提醒服用华法林」）与「服侍/服从/服务/吃住/吃饭」等非用药动词。
 */
const RELATIVE_SELF_REPORT_USE = new RegExp(
  `^(?:(?:${relativeWords([...RELATIVE_SUBJECT.statementLead, ...RELATIVE_SELF_REPORT.adverbs])})|\\d+\\s*(?:余|多)?年前?)*` +
  `(?!使用|应用)(?!(?:服[侍从务役装饰软刑气]|吃[住饭菜亏惊力劲苦香喝玩乐]))` +
  `(?:${relativeWords(RELATIVE_SELF_REPORT.useVerbs)})`, "u");
const SECTION_LABEL = new RegExp(`^(?:${relativeWords(RELATIVE_SUBJECT.sectionLabels)})\\s*[：:]`, "u");
const FAMILY_SECTION_LABEL = new RegExp(`^(?:${relativeWords(RELATIVE_SUBJECT.familySectionLabels)})\\s*[：:]?\\s*`, "u");
const ENDS_STATEMENT = new RegExp(relativeWords(RELATIVE_SUBJECT.endsStatementAnywhere), "u");
const RESET_START = new RegExp(`^(?:${relativeWords(RELATIVE_SUBJECT.resetStarts)})`, "u");
const EPISODE_CUE = new RegExp(`${relativeWords(RELATIVE_SUBJECT.episodeCues)}|(?:\\d+|[一二两三四五六七八九十半数几]+)\\s*(?:余|多)?(?:${relativeWords(RELATIVE_SUBJECT.episodeDurationUnits)})`, "u");
const HEALTH_OR_USE_CUE = new RegExp(relativeWords([...RELATIVE_SUBJECT.healthCues, ...RELATIVE_SUBJECT.useCues]), "iu");
const RELATIVE_MARKERS_ONLY = new RegExp(CLINICAL_SUBJECT_MARKERS.source, "u");
const RELATIVE_SELF_REFERENCE = /^(?:本人|自己|自行|自购)$/u;
/** 构词守卫：「妈富隆」「妈咪爱」是药名、「大姨妈」是月经，里面的称谓不指亲属。 */
const NOT_A_RELATIVE_MENTION = /^(?:妈富|妈咪爱|大姨妈)/u;

/** 同一句里按顺序排好的分句（只按逗号切），逐个给出它说的是不是家属。 */
export function relativeOwnedClauses(clauses: readonly string[]): boolean[] {
  let relative = false;
  return clauses.map((raw) => {
    let segment = raw.trim();
    const family = segment.match(FAMILY_SECTION_LABEL);
    const section = segment.match(SECTION_LABEL);
    if (family) { segment = segment.slice(family[0].length); relative = !RESET_START.test(segment); }
    else if (section) { relative = false; segment = segment.slice(section[0].length); }
    const markers: { at: number; end: number; patient: boolean }[] = [];
    for (const match of segment.matchAll(CLINICAL_SUBJECT_MARKERS)) {
      const at = match.index ?? 0;
      if (NOT_A_RELATIVE_MENTION.test(segment.slice(Math.max(0, at - 1), at + 3)) || NOT_A_RELATIVE_MENTION.test(segment.slice(at, at + 3))) continue;
      markers.push({ at, end: at + match[0].length, patient: PATIENT_SUBJECT_MARKER.test(match[0]) });
    }
    for (const match of segment.matchAll(RELATIVE_SELF_MARKER)) {
      const at = match.index ?? 0;
      if (!markers.some((marker) => at >= marker.at && at < marker.end)) markers.push({ at, end: at + match[0].length, patient: true });
    }
    markers.sort((left, right) => left.at - right.at);
    let decided: boolean | undefined;
    let ownClauseOnlyRelative = false;
    // 亲属自述（relativeSelfReportEnd）里的「自述」「自己」「本人」指说话的亲属，不换回患者。
    let selfReportedUntil = 0;
    for (const marker of markers) {
      const before = segment.slice(0, marker.at);
      if (marker.patient) {
        if (marker.at < selfReportedUntil) continue;
        // 「母亲本人」「母亲自己吃…」「丈夫自行服用…」里紧跟在亲属后面的本人、自己、自行、自购指的是亲属。
        if (RELATIVE_SELF_REFERENCE.test(segment.slice(marker.at, marker.end)) && REPORTER_RELATIVE_AT_END.test(before)) continue;
        decided = false;
        ownClauseOnlyRelative = false;
        continue;
      }
      // 「与丈夫…」「给母亲…」里亲属是对象；「父亲和母亲均患」是并列的主语。
      const object = RELATIVE_OBJECT_BEFORE.test(before) && !RELATIVE_MARKERS_ONLY.test(before.replace(RELATIVE_OBJECT_BEFORE, ""));
      // 「父亲和母亲均患…」里前一个亲属后面是并列的另一个亲属：由后一个决定。
      const after = segment.slice(marker.end);
      if (RELATIVE_OBJECT_BEFORE.test(after.slice(0, 1)) && markers.some((other) => !other.patient && other.at === marker.end + 1)) continue;
      // 「父亲因车祸去世」「配偶体健」说的是家里人的情况，后面的用药是患者的。
      // 亲属自述：完整病史句（「母亲诉自己有房颤，长期服用华法林」）才承接到后续分句；用药动词句（「母亲说自己一直吃华法林」）只作用于当前分句，不向后承接；
      // 一次性的「吃了」「服过」不算在用。非自述且紧跟讲述/陪同动词（「家属表示有房颤」「女儿反映有房颤」）的是讲述人，不判家属。
      const reportedEnd = relativeSelfReportEnd(segment, marker.at, marker.end);
      if (reportedEnd !== undefined) selfReportedUntil = reportedEnd;
      const statement = reportedEnd === undefined ? after : segment.slice(reportedEnd);
      if (reportedEnd === undefined) {
        ownClauseOnlyRelative = false;
        decided = !object && !ENDS_STATEMENT.test(after) && !INFORMANT_AFTER_RELATIVE.test(after) && RELATIVE_STATEMENT.test(statement);
      } else {
        const carryDisease = !object && !ENDS_STATEMENT.test(after) && RELATIVE_SELF_REPORT_DISEASE.test(statement);
        const ownUse = !carryDisease && !object && !ENDS_STATEMENT.test(after) && RELATIVE_SELF_REPORT_USE.test(statement) && !SELF_REPORT_EVENT_USE.test(statement);
        ownClauseOnlyRelative = ownUse;
        decided = carryDisease;
      }
    }
    if (ownClauseOnlyRelative) { relative = false; return true; }
    if (decided !== undefined) relative = decided;
    else if (relative && !family && (RESET_START.test(segment) || EPISODE_CUE.test(segment) || !HEALTH_OR_USE_CUE.test(segment))) relative = false;
    return relative;
  });
}

/** 这个位置所在分句说的是家属的事（写在本分句里，或承接同一句前面分句的主语）。 */
export function relativeSubjectAt(text: string, index: number): boolean {
  const boundary = /[。；;\n!?！？]/gu;
  let start = 0;
  let end = text.length;
  for (const match of text.matchAll(boundary)) {
    const at = match.index ?? 0;
    if (at < index) start = at + 1;
    else { end = at; break; }
  }
  const clauses = text.slice(start, end).split(/[，,]/u);
  let offset = start;
  let target = 0;
  for (; target < clauses.length - 1 && offset + clauses[target].length < index; target += 1) offset += clauses[target].length + 1;
  return relativeOwnedClauses(clauses.slice(0, target + 1))[target];
}

/** 去掉说家属的分句后的正文（按句拼回），给按小句取药名的读法用。 */
function patientClauses(text: string): string[] {
  return text.split(/[。；;\n]+/u).flatMap((sentence) => {
    const clauses = sentence.split(/[，,]+/u);
    const relative = relativeOwnedClauses(clauses);
    return clauses.filter((_, index) => !relative[index]);
  });
}

// 时相引语白名单（2026-08-11 对抗性复核）：原表只收了「患者/病人/既往/目前/当前/现阶段/本次」，
// 于是「**发病以来**无明显发热及咳嗽」「**近期**无明显咳嗽」整条判 affirmed——
// 病历白纸黑字写着「无…咳嗽」，下游却当成有咳嗽。补的是**同一语法类**里漏掉的成员
// （病程时相引语），不是放宽否定判据本身：这些词后面跟的仍必须是原有的否定动词表。
// 体格检查的否定动词（2026-09-26 公开语料实测漏判）。书面病历的查体段不写「无反跳痛」，
// 写「全腹未触及压痛反跳痛」「未扪及肌紧张」「病理反射未引出」——原否定动词表只收了
// 未见/未发现/未患 这一支，于是每份外科病历都有的这句**阴性**体征被判成阳性反跳痛，
// 直接弹急腹症红旗（CMB-Clin「案例分析-痈」实测：颈部痈，因查体句误报急腹症）；
// 「四肢肌力正常，未触及抽搐」同理弹神经系统急症。
// 触诊/叩诊/听诊/引出是封闭的查体动词类，枚举安全（冻结令「有限闭集」例外）。
// 刻意不收裸「未及」：「未及时就诊，胸痛持续加重」会被整条判成否定，方向最危险。
// 这一份被 diagnosis-safety.ts 的 NEGATION_PATTERN 共用——同一判据只写一处。
export const CLINICAL_EXAM_NEGATION_VERB_SOURCE = String.raw`未(?:触及|扪及|查及|叩及|闻及|触得|扪得|测及|引出)|不存在`;

/**
 * 「病历缺这一项」与「这一项要鉴别、要排除」的说法（2026-10-19，M03 本例说法核对）：未诉、未记录、未提及、未查、尚缺、待查、
 * 需核实、需排除、需与…鉴别、不详……这类话是在说病历里没有什么或下一步要查什么，不是在说患者有什么——核对「本例说法有无病历依据」时，
 * 片段所在分句里带这类字的，一律不当作没有依据的本例说法删掉（m03-patient-claim-check.server.ts）。封闭的语法类（缺失/待核实/鉴别意图标记），不是临床词表。
 */
export const RECORD_GAP_MARKER = /未(?:诉|述|记录|记|提及|提到|写明?|查|行|做|见|明确?)|尚(?:未|缺|待|需|不明)|待(?:查|核实?|排|补)|需(?:要)?(?:先)?(?:与|核实|排除|警惕|结合|进一步|鉴别|考虑)|不详|不明确/u;

/** RECORD_GAP_MARKER 里「这一项要鉴别、要排除、要核实」那一半：写在句末时管整个分句（「乏力、抽筋、月经紊乱需排除甲减」）。 */
export const RECORD_CONSIDERATION_MARKER = /需(?:要)?(?:先)?(?:与|核实|排除|警惕|结合|进一步|鉴别|考虑)|待(?:查|核实?|排)/u;

/** 紧跟时间、次数、年龄单位的中文数字（「五天」「十二个月」「三次」）；M03 本例说法核对比较「五天」与「5天」时用。封闭的计量构词。 */
export const CHINESE_NUMERAL_BEFORE_UNIT = /([一二两三四五六七八九十]{1,3})(?=个?(?:天|日|周|月|年|次|小时|岁|分钟))/gu;

/** 句首的「有/伴/伴有/见/可见/出现」：说法本身只是「有某表现」（「有胸痛」）。封闭的存在动词类。 */
export const EXISTENCE_LEAD_IN = /^(?:伴有|伴|有|可见|见|出现)/u;

/** 项末接上半句的连接词（并、且、伴、而、及、和、与），可带一个程度词（明显、较、稍、偶有…）。封闭的连词类。 */
export const CLAUSE_LINKER_TAIL = /[并且伴而及和与](?:明显|较为|较|稍|偶有|时有|有)?$/u;

/**
 * 指本例患者的主语（本例、患者、患儿、该患者、此例、该例）。M03 本例说法核对用它分开「别的病的表现，本例……」这种对照句的两半：
 * 主语出现在片段之后、片段之前没有时，片段写的是对照的那个病（m03-patient-claim-check.server.ts）。封闭的指称语法类，不是临床词表。
 */
export const PATIENT_SELF_REFERENCE = /本例|该例|此例|该患者|患者|患儿/u;

// 「当时/此时/发病时/起病时」开头的否认（「当时无腹痛、水肿、发热及关节痛」）同样是否认：此前前缀不认「当时」，
// 关节痛被读成阳性，治疗卡写「针对本例关节」（2026-10-19 验收主集 RobustSDT-single_0532）。
const NEGATIVE_PREFIX = new RegExp(String.raw`^(?:(?:患者|病人|本人|既往体检|体检|既往|平素|平时|目前|当前|现阶段|本次|近期|近日|入院以来|就诊以来|发病以来|病程中|病程以来|随访以来|既往史|过敏史|用药史|当时|此时|彼时|发病时|起病时|就诊时|入院时)\s*[：:]?\s*)?(?:${CLINICAL_EXAM_NEGATION_VERB_SOURCE}|否认|不是(?!很|太|特别|十分|非常|明显|严重|剧烈|轻|重|持续|一直)|并非(?!很|太|特别|十分|非常|明显|严重|剧烈|轻|重|持续|一直)|不曾|没有|并无|未见|未发现|未提示|未诊断|未患|未(?:服用|使用|口服|应用)|暂(?:不|未)(?:服用|使用|口服|应用|吃)|没(?:有)?(?:服用|使用|吃)|从未|无(?!菌性|痛性|症状性|创性|脉性|意识性)|暂无(?:明确)?|已排除|已除外)`);
// 只在用药事件中允许“服用/使用”缩成“服/用”；药物否认不应让同句的症状成为阴性。
const MEDICATION_NEGATIVE_PREFIX = new RegExp(NEGATIVE_PREFIX.source.replaceAll("服用", "服(?:用)?").replaceAll("使用", "(?:使)?用"), NEGATIVE_PREFIX.flags);
// Colloquial history commonly uses the aspect marker “过” instead of a formal “否认/未见”,
// for example “没吐过血” or “没有晕厥过”. Requiring the aspect marker keeps this boundary
// narrow enough that affirmative negative-form symptoms such as “没精神/没力气/没胃口” remain
// symptoms rather than being silently discarded as denials.
const COLLOQUIAL_PAST_EVENT_NEGATION = /^(?:(?:患者|病人|本人|既往|目前|当前|现阶段|本次|近期|近日|入院以来|就诊以来|发病以来|病程中)\s*[：:]?\s*)?(?:没|没有)[^，,。；;\n]{1,32}过[^，,。；;\n]{0,16}$/;
const BARE_NO_HISTORY = /^无(?!菌性|痛性|症状性|创性|脉性|意识性)[^。；;\n]{0,48}(?:病史|过敏史|用药史|功能不全|功能异常|异常|过敏|用药|服药)$/;
// 「X阴性」「X（-）」「X(-)」是检查/系统回顾里的标准否定记法（呕血(-)，黑便(-)）；
// 此前只认「检查阴性」整词，于是「呕血阴性」「呕血（-）」判 affirmed。构词式守卫，闭集。
const NEGATIVE_SUFFIX = /(?:已排除|已除外|检查阴性|阴性|[（(]\s*[-−－—]\s*[)）]|未见(?:明显)?异常|未发现(?:明显)?异常|不支持|不考虑)$/;
const POSTFIX_NEGATIVE = /(?:病史|过敏史|用药史|功能不全|功能异常|过敏|用药|服药)\s*[：:]?\s*(?:无|否认|没有|并无|未见|未发现|未患)$/;
// 事件型后缀否定（2026-09-08 实测漏判）：「呕血并未出现」「晕厥一次也未发生」「肢体无力也未见」
// 「意识丧失并未发生」在安全门里早已按否定处理，极性层却判 affirmed，于是可见摘要/西医依据表
// 把它们当阳性事实。动词限定在**出现类**（出现/发生/发作/再发/复发/见）——「咳嗽并未缓解」是
// 症状仍在，必须继续判 affirmed，因此缓解/好转/消失/控制类不在此列。构词式守卫，闭集。
const POSTFIX_EVENT_NEGATION = /(?:(?:并未|未曾|尚未|从未|从来没有?|从来未|一次也(?:没有|未|没)|也未|也没有?|也无|并无|并没有?)(?:出现|发生|发作|再发|复发|见到?|有)?|(?:未|没有|没)(?:出现|发生|发作|再发|复发|见到?))$/;
const UNCERTAIN_CUE = /(?:待排(?:除)?|待查|待明确|待核实|可能|疑似|不能排除|无法排除|尚不明确|不详|未知|未提供|未采集|未询问|说不清)/;
// 转折词。原来漏了「唯/惟/仅/只是/只有」，于是「未见明显异常，唯血压偏高」里的
// 阳性部分被前半句的否定整条吞掉——阳性事实静默消失，比多报一条危险。
const DISCOURSE_PREFIX = /^(?:但|但是|然而|不过|而|另有|同时|唯|惟|仅|只是|只有|其中)\s*/;
const AFFIRMED_ASSERTION_PREFIX = /^(?:(?:\d+|[一二两三四五六七八九十半数几多]+)\s*(?:小时|天|日|周|月|年)前\s*)?(?:既往|当前|目前|现阶段|本次|今日|今天|今晨|今早|昨夜|昨晚|昨日|近来|近期)?\s*(?:有|是|转为|突发|新发|出现|发生|排出|患有|确诊|诊断为|现服|正在服用|开始服用|开始口服|开始使用|新启用|新开|启用|加用|改用|服用|使用|口服|应用|对)/;
const AFFIRMED_PREDICATE = /(?:不是|并非)(?:很|太|特别|十分|非常|明显|严重|剧烈|轻|重|持续|一直)|(?:持续|反复|仍有|仍感|依然|存在|加重|恶化|发作|出现|发生|阳性|异常|过敏|服用|口服|使用)|以[^，,。；;\n]{1,16}为主|偏高|偏低|升高|增高|降低|下降|增多|减少|减轻|加剧|(?:已|约)?\s*(?:\d+(?:\.\d+)?|[一二两三四五六七八九十半数几多]+)\s*(?:分钟|分|小时|天|日|周|月|年|次|回|阵|口|度|℃|mL|ml|毫升|g|kg|mmHg)/;

function normalizedClinicalText(value: string): string {
  return value.normalize("NFKC").replace(/\r\n?/g, "\n").trim();
}

const HISTORICAL_TEMPORAL_CUE_SOURCE = String.raw`(?:既往|曾经|曾有|此前|过去|当时|小时候|幼时|儿时|童年|年幼时|上次|入院时|术前|治疗前|发作时|一度|昨日|昨天|前天|上周|上月|去年|前年|多年前|(?:\d+|[一二两三四五六七八九十半数几多]+)\s*(?:年|个月|月|周|天|日)前|(?<!现)病史)`;
// 当前时间框架的指示词。2026-09-26 前只认「本次/今天/目前…」，于是「既往体健，这次胸痛伴大汗」
// 「去年诊断冠心病，近两天胸闷持续加重」「3天前开始胸痛」里的当前事件被前面的既往锚点吞掉
// （安全门判 ready、给剂量）。补的是同一闭集里漏掉的成员，不是新判据：
// 这次/此次/这回/此番 与「本次」同义；刻下/现症见 是病历里的当前症状起首语；
// 近日/近来/近期/近N天/这两天、N小时前/N分钟前 是近期时段；「N天前开始/起」是起病时间，
// 与「N天前」同一起点位置，lastHistorical > lastCurrent 不成立，按当前事件处理。
// 刻意不收单字「现」：它在「出现/发现/表现」里，会把每个「出现」都当成当前锚点。
const CURRENT_TEMPORAL_CUE_SOURCE = String.raw`(?:本次|本轮|这次|此次|这回|此番|这一次|当前|目前|现在|当下|如今|眼下|刻下|刻诊|现症见?|今日|今天|今晨|今早|刚刚|刚才|方才|近日|近来|近期|近(?:\d+|[一二两三四五六七八九十半数几多]+)\s*(?:天|日|周|个月|月)|这(?:两|几|数)天|(?:\d+|[一二两三四五六七八九十半数几]+)\s*(?:天|日|周|个月|月)前(?:开始|起)|(?:\d+(?:\.\d+)?|[一二两三四五六七八九十半数几]+)\s*(?:个)?(?:小时|分钟)前|昨日起|昨日(?:起|开始)|昨天(?:起|开始)|昨夜开始|昨晚开始|新发|再发|复发|又发|又有)`;

/**
 * 近期起病句式：「N天/日/周前（受凉后/无明显诱因/无意中…）出现/发生/发病/起病/发作/感到/感觉/自觉」。
 * 它与「N天前开始/起」是同一个起病时间表达，但**只给事实层原文落地核验用**（见 clinicalEventTemporalScopeAt
 * 的 groundingQuote 选项），安全门的时间判定不收：2026-09-28 用灵丹医案语料 27,329 句实测，把它并进
 * CURRENT 闭集会让 255 句的门禁结论改变（「6个月前受凉后出现发热，最高41℃」「9个月前出现胸闷气促」
 * 都被抬成急症红旗），那是另一个需要单独裁定的安全口径。事实层不同：模型已经判定该条为当前阳性，
 * 这里只核验引用不是既往叙述；此前「4天前出现发热，最高38.5℃」「1周前出现肢体无力，最重时不能站立」
 * 被判既往而丢弃，再多跑一轮 6–10s 的引用修复（本机 65 例 8 次修复里 5 次是这一类）。
 * 月、年不收：「3个月前出现阴道出血」「1年前开始出现胸闷」是否仍在进行，由修复轮交给模型重判。
 * 「半月/半个月」是两周，与「周」同档收（CMB-Clin 45 例里「约半月前劳累后出现发热不适，自测体温
 * 最高39.5℃」因此多一轮修复，修复后结论不变）。
 */
/**
 * 近期起病句式里的起病动词，事实层与安全门同一份。2026-12-22（第一一四轮）补「突发/突然/骤发/突起/骤起」：
 * 「1天前突发剧烈头痛」「一周前突然手足抽搐一次」与「1天前出现…」「一周前出现…」是同一句话，此前前者在确定性门里算既往、零红旗。
 */
const RECENT_ONSET_VERB_SOURCE = "(?:出现|发生|发病|起病|发作|感到|感觉|自觉|突发|突然|骤发|突起|骤起)";
const RECENT_ONSET_TEMPORAL_CUE_SOURCE = String.raw`(?:(?:\d+|[一二两三四五六七八九十半数几]+)\s*(?:天|日|周)|半个?月)前[^，,。；;\n]{0,12}?` + RECENT_ONSET_VERB_SOURCE;

/** 安全门近期起病口径的上限（天）。下面两段数量类（天 1–14、周 1–2）就是这个数，改它须同步改数量类。 */
export const GATE_RECENT_ONSET_MAX_DAYS = 14;
const GATE_RECENT_QUANTITY_LEFT_GUARD = String.raw`(?<![\d一二两三四五六七八九十百])`;
/** 两周以内的天、周数量（不含「半月」：半月、N个月、N年在「时间量紧贴事件」这一口径里一律是既往）。 */
const GATE_RECENT_DAY_WEEK_QUANTITY_SOURCE = String.raw`(?:1[0-4]|[1-9]|十[一二三四]?|[一二两三四五六七八九]|半|数|几)\s*(?:天|日)|(?:[12]|[一二两])\s*周`;
/**
 * 安全门也收的那一段近期起病（2026-10-26 第二十三轮）：「N天/日前」N≤14、「1–2周前」「半（个）月前」接出现/发生/起病/发作…。
 * 甲方 K16「2天前受凉后出现咽痛、流涕、发热…，病程中…伴胸闷、气促」整句被「2天前」判成既往，句中的胸闷气促读不到；
 * 9/28 那次不收是因为「6个月前…出现发热41℃」「9个月前出现胸闷气促」会被抬成急症——月、年在这里仍不收，只收两周以内的起病。
 * 数字前不得紧挨数字：「15天前」「22天前」「十几天前」不能读成「5天前」「2天前」「几天前」（回放发现）。
 * 「昨日/昨天/前日/前天出现X」就是一两天前出现X，同样收（第一一四轮写类目样例时发现：「昨日出现黑便3次，伴头晕、心慌」零红旗）。
 */
const GATE_RECENT_ONSET_TEMPORAL_CUE_SOURCE = `(?:${GATE_RECENT_QUANTITY_LEFT_GUARD}(?:${GATE_RECENT_DAY_WEEK_QUANTITY_SOURCE}|半个?月)前|昨[日天]|前[日天])` +
  String.raw`[^，,。；;\n]{0,12}?` + RECENT_ONSET_VERB_SOURCE;
/**
 * 「两周以内的时间量 + 前」**紧贴**在事件前面（「2天前胸骨后疼痛」「两天前胸痛」「1周前心前区闷痛」）：这个时间量就是该事件的起病时间，
 * 与「2天前出现胸骨后疼痛」是同一句话省了动词。只在调用方声明事件是一处起病型症状提及时才用（recentLeadIsEventOnset；
 * 确定性门目前只对胸部疼痛提及声明），不改其它事件的时间判定。
 *
 * 2026-12-13 第三次审查：这类写法近期与否原先取决于部位怎么写——「两天前胸痛，伴大汗」因为构词式的部位「前胸」吞掉了「前」，
 * 既往锚点被拆开，读成当前；「2天前胸骨后疼痛，伴大汗」没有可吞的字，读成既往、零红旗。「十五天前胸痛」（中文数字）读成当前，
 *「15天前胸痛」读成既往。口径本身早已定下（两周以内算近期起病，cardiac-pressure-forms siteLeadingTemporalGuard.recentOnsetMaxDays、
 * r82 1.14 的阳性对照），这里只是让它不再依赖分词的巧合：数量类与上面的近期起病句式是同一份，去掉「半月」
 *（「半月前胸痛1次。今日来诊取药。」既有口径是既往）。
 * 只允许紧邻的起病动词和侧别词，以及「无明显诱因（下）」（NO_TRIGGER_PHRASE_SOURCE）。「昨天」「前天」按相应的天数读，不跨逗号或另一个事件。
 */
const GATE_RECENT_LEAD_ADJACENT_TO_EVENT_SOURCE =
  `(?:${GATE_RECENT_QUANTITY_LEFT_GUARD}(?:${GATE_RECENT_DAY_WEEK_QUANTITY_SOURCE})前|昨天|昨日|前天)` +
  `\\s*(?:${NO_TRIGGER_PHRASE_SOURCE}(?:的?情况下|下|后)?)?` +
  String.raw`\s*(?:突然|突发|骤发|出现|发作|发生|起病)?\s*(?:左侧?|右侧?|双侧?|两侧)?\s*$`;

const adjacentRecentOnset = new RegExp(GATE_RECENT_LEAD_ADJACENT_TO_EVENT_SOURCE, "u");
export function recentOnsetLeadIndex(before: string): number {
  return adjacentRecentOnset.exec(before)?.index ?? -1;
}

/** 同一逗号小句里、两周以内的时间量在事件前面十二字以内（「1天前全身抽搐1次」）。事实层引文核验与安全门同用。 */
const RECENT_LEAD_IN_CLAUSE = new RegExp(`(?:${GATE_RECENT_QUANTITY_LEFT_GUARD}(?:${GATE_RECENT_DAY_WEEK_QUANTITY_SOURCE})前|昨天|昨日|前天)[^，,。；;\\n]{0,12}$`, "u");

/**
 * 封闭背景句：本身是一句完整的基线概括——「既往体健」「既往史无特殊」「否认高血压、糖尿病病史」
 * 「此前从未有过类似情况」。
 * 它的时间锚点只管自己这一逗号分句，不能越过逗号把后面的当前主诉一起算成既往。
 * 2026-09-26 实测：「患者既往体健，2小时前无明显诱因出现胸痛，伴大汗」「既往体健，呕血2次，
 * 黑便1天，头晕乏力」在安全门上 ready、给剂量；「否认高血压病史，血压190/125mmHg，头痛」连当前
 * 血压读数都被「病史」吞成既往。把逗号换成句号就正确报红旗。
 *
 * 只认闭集结尾（体健/健康/无特殊/否认或无…史/从未…类似情况），这是构词式守卫。否定式病史没有
 * 可供后文展开的既往内容，所以可以截断；刻意不收肯定式「…病史」：
 * 医案语料 27,329 句实测，「…史」后面接的常是那段病史的细节——「3年前有2次人流史，术后流血
 * 持续了十多天」「高血压病史2年，最高血压220/110mmHg」「根据既往史，2岁时曾发生过一次热惊厥」，
 * 截断会把这些既往细节抬成当前急症。「…病史，近期/N天前开始/这次…」由上面的当前锚点覆盖；
 * 没有任何时间词的「既往有高血压病史，胸痛2小时伴大汗」仍归语义层（字面上与既往细节分不开）。
 * 开放的叙事链「3年前劳累后出现胸痛，伴大汗，经治疗缓解」同理不在此列。
 */
const CLOSED_BACKGROUND_CLAUSE = /^\s*(?:患者|病人|患儿|本人)?\s*[^，,]{0,24}?(?:体健|身体健康|体质尚可|无特殊|无殊|(?:无|否认|没有|未见)[^，,]{0,16}?(?:史|病)|(?:从未|未曾|没有|无)[^，,]{0,8}(?:类似|这种|此类|同样)[^，,]{0,6}(?:情况|症状|发作|表现))\s*$/;

function maskClosedBackgroundClauses(before: string): string {
  const segments = before.split(/([，,])/);
  // 最后一段是事件自己所在的分句：它的锚点照常生效。
  for (let index = 0; index < segments.length - 1; index += 2) {
    if (CLOSED_BACKGROUND_CLAUSE.test(segments[index])) segments[index] = " ".repeat(segments[index].length);
  }
  return segments.join("");
}

function lastMatchIndex(value: string, source: string): number {
  let last = -1;
  for (const match of value.matchAll(new RegExp(source, "g"))) last = match.index ?? last;
  return last;
}

function hasAffirmedCurrentRecurrence(value: string): boolean {
  for (const match of value.matchAll(new RegExp(`${CURRENT_TEMPORAL_CUE_SOURCE}[^。；;\\n]{0,14}(?:再次|再度|又)?(?:再发|复发|发作|出现|发生)`, "g"))) {
    if (!/(?:无|未|否认|没有)[^。；;\n]{0,6}(?:再发|复发|发作|出现|发生)/.test(match[0])) return true;
  }
  if (/(?:持续至今|至今仍|目前仍|当前仍|现在仍|仍在持续|尚未缓解|仍未缓解|没有缓解|无缓解)/.test(value)) return true;
  return false;
}

/**
 * Classifies the patient event at `index` without letting a historical cue leak across a hard clause.
 * `eventLength` lets callers recognize postfix forms such as “胸痛发生在上周”.
 */
export function clinicalEventTemporalScopeAt(
  value: string,
  index: number,
  eventLength = 0,
  options: {
    /**
     * 事实层原文落地核验专用（clinical-facts.isCurrentQuoteOccurrence）：事件是模型给出的整段引用。
     * 引用自带的时间词（「近两天来出现血尿」的「近两天」）参与判定，并额外承认近期起病句式
     * （RECENT_ONSET_TEMPORAL_CUE_SOURCE）。安全门不传，行为不变。
     */
    groundingQuote?: boolean;
    /**
     * 事件是一处起病型症状提及，紧贴在它前面的「两周以内的时间量 + 前」是它的起病时间（见
     * GATE_RECENT_LEAD_ADJACENT_TO_EVENT_SOURCE）。确定性门只对胸部疼痛提及传入；不传时行为不变。
     */
    recentLeadIsEventOnset?: boolean;
    /**
     * 事实层引文核验与安全门用（第一一四轮）：同一小句里两周以内的时间量就是这件事的起病时间（RECENT_LEAD_IN_CLAUSE）。
     * 「1天前呕血1次，量约200ml」「2天前晕厥一次」「昨日解黑便3次」是最常见的写法，模型判成当前阳性，却因为没写「出现」被核验当成
     * 既往丢掉，安全门对这种省动词的写法也不报，两层都没有。超过两周的照旧算既往。
     */
    recentLeadInClauseIsOnset?: boolean;
  } = {},
): ClinicalEventTemporalScope {
  const normalized = value.normalize("NFKC").replace(/\r\n?/g, "\n");
  const safeIndex = Math.max(0, Math.min(index, normalized.length));
  const hardStart = Math.max(
    normalized.lastIndexOf("。", safeIndex - 1),
    normalized.lastIndexOf("；", safeIndex - 1),
    normalized.lastIndexOf(";", safeIndex - 1),
    normalized.lastIndexOf("\n", safeIndex - 1),
  ) + 1;
  const endCandidates = ["。", "；", ";", "\n"]
    .map((mark) => normalized.indexOf(mark, safeIndex + Math.max(0, eventLength)))
    .filter((position) => position >= 0);
  const hardEnd = endCandidates.length > 0 ? Math.min(...endCandidates) : normalized.length;
  const before = normalized.slice(hardStart, safeIndex);
  // 引用自带的文字只用来找「当前/近期」线索（「近两天来出现血尿」的「近两天」），不参与找既往锚点：
  // 引用里的词会碰巧含既往锚点字面——「晕过去了」含「过去」，并进来会把当前晕厥判成既往（open-language-classes 钉住）。
  const currentSearchText = options.groundingQuote
    ? before + normalized.slice(safeIndex, Math.min(hardEnd, safeIndex + Math.max(0, eventLength)))
    : before;
  const afterEvent = normalized.slice(Math.min(hardEnd, safeIndex + Math.max(0, eventLength)), hardEnd);

  const lastHistorical = Math.max(
    lastMatchIndex(maskClosedBackgroundClauses(before), HISTORICAL_TEMPORAL_CUE_SOURCE),
    options.recentLeadIsEventOnset ? lastMatchIndex(before, "上个月") : -1,
  );
  const lastCurrent = Math.max(
    lastMatchIndex(currentSearchText, CURRENT_TEMPORAL_CUE_SOURCE),
    options.groundingQuote ? lastMatchIndex(currentSearchText, RECENT_ONSET_TEMPORAL_CUE_SOURCE) : lastMatchIndex(currentSearchText, GATE_RECENT_ONSET_TEMPORAL_CUE_SOURCE),
    // 与「N天前开始/起」同一个位置关系：时间量与既往锚点「N天前」起点相同，lastHistorical > lastCurrent 不成立，按当前事件处理。
    options.recentLeadIsEventOnset ? recentOnsetLeadIndex(before) : -1,
    options.recentLeadInClauseIsOnset ? before.search(RECENT_LEAD_IN_CLAUSE) : -1,
  );
  const postfixHistorical = new RegExp(
    `^(?:\\s*(?:发生|发作|出现|起病|开始)?\\s*(?:于|在|是)?\\s*)${HISTORICAL_TEMPORAL_CUE_SOURCE}`,
  ).test(afterEvent);
  // 「十余年前胸痛一次」与「十年前胸痛一次」口径相同。约数只在直接修饰
  // 该事件时生效，不把「十余年前曾就诊，今天胸痛」的时间传给下一分句。
  // 「十余年来」没有「前」，仍在持续。明确复发仍由下方的复发判断优先处理。
  const approximatePast = /(?:\d+|[一二两三四五六七八九十数几]+)\s*(?:[余多来]\s*(?:年|个月|月)|(?:年|月)[余多])前\s*$/u.test(before);
  const historical = lastHistorical > lastCurrent || postfixHistorical || approximatePast;
  if (!historical) return "current";

  if (hasAffirmedCurrentRecurrence(afterEvent)) return "current";

  const resolved =
    /(?:(?:之后|以后|随后|后来)|(?:(?:经[^，,。；;\n]{0,12})?(?:治疗|处理|休息|用药|吸氧)后))?\s*(?:现已|目前已|当前已|已经|已)?\s*(?:完全|明显|基本|逐渐|自行)?\s*(?:缓解|消失|好转|改善|恢复|稳定|痊愈)/.test(afterEvent) ||
    /(?:无再发|未再发|没有再发|不再发作|未再出现)/.test(afterEvent) ||
    /(?:目前|当前|现在|今日|今天|现)[^。；;\n]{0,20}(?:否认|无|没有|未见|无再发|未再发|未出现|无不适)/.test(afterEvent) ||
    /(?:本次|当前|现在|今日|今天|复测|复查|再测)[^。；;\n]{0,28}(?:复测|复查|测得|测量|结果|为)?[^。；;\n]{0,12}\d/.test(afterEvent);
  return resolved ? "historical_resolved" : "historical";
}

/**
 * 病历字段标签。它不是临床断言的一部分，但会把断言从分句开头顶开——
 * NEGATIVE_PREFIX / AFFIRMED_ASSERTION_PREFIX 都锚在 `^`，于是看不到紧随标签之后的「否认/无」。
 *
 * 实测（tmp-probe/probe-fieldlabel-polarity.mjs，改之前）：
 *   「否认胸痛」            → negative，正确
 *   「现病史：否认胸痛」     → **affirmed**，并作为阳性事实原样返回
 *   「现病史：无黑便」       → **affirmed**
 *   「个人史：无吸烟饮酒史」  → **affirmed**
 *   「既往史：否认高血压病史」 → negative（碰巧被 POSTFIX_NEGATIVE 的「病史…否认」尾式接住）
 * 也就是说：一个**被否认**的症状，只要前面带字段标签，就会变成阳性事实。方向是不安全的那一侧
 * ——它会进入方剂召回的 positiveCaseFacts、进入 M03 的既往诊断判定、进入可见的支持依据。
 * 之所以一直没暴露，是因为「既往史：否认…病史」这种最常见的写法恰好被尾式判据接住了。
 *
 * 处理方式与 DISCOURSE_PREFIX 完全一致：**只在判定极性前剥掉，不改变返回给调用方的原文**
 * （调用方要的是病历里的逐字子串）。
 */
export const SECTION_LABEL_PREFIX = /^(?:主诉|现病史|既往史|个人史|家族史|婚育史|月经史|生育史|手术史|外伤史|输血史|过敏史|用药史|药物过敏史|查体|体格检查|专科检查|辅助检查|实验室检查|影像学检查|现症|刻下|刻诊)\s*[：:]\s*/;

/** 剥掉病历字段标签，只留临床断言本身。判据一处，极性层与调用方共用。 */
export function stripClinicalSectionLabel(clause: string): string {
  return clause.replace(/^\s+/, "").replace(SECTION_LABEL_PREFIX, "").trim();
}

export function clinicalClausePolarity(value: string): ClinicalClausePolarity {
  const clause = normalizedClinicalText(value)
    .replace(SECTION_LABEL_PREFIX, "")
    .replace(DISCOURSE_PREFIX, "")
    .trim()
    .replace(NO_TRIGGER_BEFORE_EVENT, (phrase) => "＿".repeat(phrase.length));
  if (!clause) return "uncertain";
  // 「无法/无从/无需/无论」是情态与连词，不是否认。「无法完全否认呕血」= 可能有呕血。
  if (NON_NEGATING_WU_MODAL.test(clause)) {
    return UNCERTAIN_CUE.test(clause) || /否认|排除|除外/.test(clause) ? "uncertain" : "affirmed";
  }
  // 总括量词否定（均无/皆无/都没有…）：整句、前缀、后缀三种形态，词表只在 clinical-vocabulary 一处。
  if (classifyBlanketAnswer(clause) === "negation" || endsWithBlanketQuantifiedNegation(clause)) return "negative";
  // 「也没有急躁易怒」「亦无发热」：句首的「也/亦/还/且」不挡否认词（2026-10-19：否认改为不跨逗号继承后，「否认口苦目赤，也没有急躁易怒」
  // 的后半句要靠它自己的否认词判阴性）。
  const quantifierStripped = stripBlanketQuantifierPrefix(clause).replace(/^(?:也|亦|还|且)\s*(?=(?:没有|没|无|未|不|否认))/u, "");
  // 「不发热」「不吸烟」「不咳」：句首「不」接这一小组症状或嗜好时是否认（有限闭集）。「不寐」「不思饮食」「不耐寒」「不适」是阳性症状名，不在其列。
  if (/^不(?:发热|发烧|恶寒|畏寒|怕冷|咳|喘|痛|疼|痒|肿|渴|吸烟|抽烟|饮酒|喝酒|出汗|汗出|头痛|头晕|呕|吐|腹泻|泄泻|便血|黑便)/u.test(quantifierStripped)) return "negative";
  if (NEGATIVE_PREFIX.test(quantifierStripped) || COLLOQUIAL_PAST_EVENT_NEGATION.test(quantifierStripped) || BARE_NO_HISTORY.test(quantifierStripped) || NEGATIVE_SUFFIX.test(clause) || POSTFIX_NEGATIVE.test(clause) || POSTFIX_EVENT_NEGATION.test(clause)) return "negative";
  if (classifyBlanketAnswer(clause) === "unknown") return "uncertain";
  if (UNCERTAIN_CUE.test(clause)) return "uncertain";
  return "affirmed";
}

/**
 * Returns affirmed text as exact substrings of the supplied clinical source. This companion to
 * `affirmedClinicalText` deliberately preserves the caller's punctuation and wording, so patient
 * evidence can be projected into signed/visible contracts without presenting a normalized or
 * provider-joined reconstruction as a verbatim chart quote.
 */
export function affirmedClinicalSourceClauses(value: string | null | undefined): string[] {
  const source = value?.replace(/\r\n?/g, "\n").trim() || "";
  if (!source) return [];

  const parts = source.split(/([，,、。；;\n]+)/);
  const clauses: string[] = [];
  let inheritedPolarity: ClinicalClausePolarity | undefined;
  let inheritedFromDenial = false;
  let previousWasAffirmed = false;

  for (let index = 0; index < parts.length; index += 2) {
    const separator = index === 0 ? "" : parts[index - 1];
    const hardBoundary = index === 0 || /[。；;\n]/.test(separator);
    // 「无…」开头的否认只在顿号列举里继承（「无恶心、呕吐」），逗号处重置（2026-10-19）。此前「无胸闷、心慌，偶咳嗽，腰痛、腿疼，
    // 纳可，小便热」里逗号后的阳性项全被当成否认丢掉，「无异常气味，舌淡苔白，脉弦滑」连舌脉也丢了：教材改名的证据、加减触发、
    // 兼证核对都读不到。「否认…」开头的仍可延续到逗号后光秃的症状（「否认胸痛，腹痛」是同一串否认）；有独立谓词的照常算阳性。
    if (hardBoundary || (/[，,]/.test(separator) && !inheritedFromDenial)) inheritedPolarity = undefined;

    const rawClause = parts[index].trim();
    if (!rawClause) {
      previousWasAffirmed = false;
      continue;
    }
    const discourseMatch = rawClause.match(DISCOURSE_PREFIX);
    const clause = rawClause.replace(DISCOURSE_PREFIX, "").trim();
    if (!clause) continue;

    const explicitPolarity = clinicalClausePolarity(clause);
    let polarity = explicitPolarity;
    if (!hardBoundary && explicitPolarity === "affirmed" && inheritedPolarity &&
        !hasIndependentAffirmedAssertion(clause, Boolean(discourseMatch))) {
      polarity = inheritedPolarity;
    }

    if (polarity === "affirmed") {
      if (!hardBoundary && previousWasAffirmed && clauses.length > 0) {
        clauses[clauses.length - 1] += `${separator}${clause}`;
      } else {
        clauses.push(clause);
      }
    }
    inheritedPolarity = polarity;
    if (explicitPolarity === "negative") inheritedFromDenial = /^否认/u.test(clause);
    else if (polarity !== "negative") inheritedFromDenial = false;
    previousWasAffirmed = polarity === "affirmed";
  }

  return [...new Set(clauses)];
}

/**
 * 一条病历事实是否**整条**都是否定（可作「排除依据」）。
 *
 * 2026-09-08 用真函数复现：classifyWesternDiagnosticEvidence 与 documentedExclusionFacts 各自
 * 用「整句极性」或「句内出现否认/无」判排除依据，于是「否认腹痛，呕血1次」（黄金基线用例
 * negated-abdominal-then-hematemesis 的原文）整条进了「排除依据」——安全门在同一句里抬出
 * 消化道出血优先评估，西医依据表却把它展示成「已排除」。判据只放这一处：按子句极性（含
 * 逗号继承与独立断言识别）判定，任一子句为阳性即不是排除依据；没有任何否定子句也不是。
 */
export function isWhollyNegatedClinicalFact(value: string | null | undefined): boolean {
  const source = value?.replace(/\r\n?/g, "\n").trim() || "";
  if (!source) return false;
  if (affirmedClinicalSourceClauses(source).length > 0) return false;
  return source
    .split(/[，,、。；;\n]+/)
    .map((clause) => clause.replace(DISCOURSE_PREFIX, "").trim())
    .filter(Boolean)
    .some((clause) => clinicalClausePolarity(clause) === "negative");
}

function hasIndependentAffirmedAssertion(clause: string, hasDiscourseBoundary: boolean): boolean {
  return hasDiscourseBoundary || AFFIRMED_ASSERTION_PREFIX.test(clause) || AFFIRMED_PREDICATE.test(clause);
}

/**
 * Which clause polarities a caller wants back.
 *
 * `affirmed` (the default) suits recall-style callers: retrieving a formula from a hedged "可能有
 * 心衰" would be over-reach. It is the WRONG default for contraindication and audit callers, where
 * dropping an uncertain comorbidity silently removes the very fact that would have raised a
 * warning. Those callers must opt into `affirmed_or_uncertain` so an unresolved finding fails
 * safe (included) instead of failing silent (dropped alongside explicit negatives).
 *
 * `negative` is never returned by either policy — an explicit denial must not become a positive
 * fact anywhere.
 */
export type ClinicalPolarityScope = "affirmed" | "affirmed_or_uncertain";

function polarityInScope(polarity: ClinicalClausePolarity, scope: ClinicalPolarityScope): boolean {
  return polarity === "affirmed" || (scope === "affirmed_or_uncertain" && polarity === "uncertain");
}

/**
 * 由语义否定增补层（polarity-negation-assist.server）判定为否定的分句原文集合。
 *
 * 确定性正则覆盖不到口语否定——实测「胸口不疼」「早就不疼了」「哪有什么胸痛」「胸痛这个倒是没有」
 * 全部被判为阳性。口语否定与口语症状一样穷举不完，因此这一步交给模型，但只允许它把阳性降为否定，
 * 不允许反向。
 *
 * ★ 只作用于 scope === "affirmed" ★
 * 这不是实现细节，是安全边界。两类消费者的失败方向相反：
 *   - affirmed（检索/依据/grounding）：把否定当阳性会伪造依据，补上否定更严格。
 *   - affirmed_or_uncertain（审方 rxaudit / 方剂禁忌）：这些调用点故意保留未消解的表述，
 *     以免漏掉本该触发的警告；在这里补否定 = 少一条警告，方向恰好相反。
 * 因此增补集在 affirmed_or_uncertain 下被完全忽略。
 */
/**
 * 双向语义极性裁决（2026-08-10）。原来只有否定方向一个 Set，现在两个方向各一个。
 *
 * 为什么需要阳性方向：中医里「无汗」「不渴」「不恶寒」是**证候的定义性指征**，不是
 * 「没有该症状」。实测风寒表实的教科书主诉「恶寒发热，无汗，头痛，身痛，脉浮紧」，
 * 召回侧只拿到 3 条事实——无汗、头痛、身痛全被剥掉；而「无汗」恰恰是表实证区别于
 * 桂枝汤证的眼目。头痛/身痛是被「无汗」的否定作用域顺着逗号带走的。
 *
 * 为什么不能用规则解决：同一个「无汗」，在四诊主诉里是阳性体征，在系统回顾式否认
 * （「无汗出、无心悸、无胸闷」）里是真否定。**规则层没有能区分两者的信号**，
 * 而把患者的否认读成阳性体征比原缺陷更危险——这条判断本仓库早有定论
 * （见 clinical-vocabulary.ts 的 affirmativeNegationFormsIn 注释）。所以交给模型，
 * 但把它关进受治理闭集：只有含 tcm-affirmative-negation-forms.json 里那 68 条词的分句
 * 才进候选，模型只能返回候选序号、不能引入任何新文本。
 *
 * 副作用是正向的：分句被判阳性后 inheritedPolarity 随之变阳性，
 * 后续的「头痛」「身痛」不再继承否定——一处裁决同时修好被误删的词与被带走的下文。
 */
export type AssistedPolarityDecisions = {
  /** 确定性层判阳性、实为口语否定的分句。 */
  negated: ReadonlySet<string>;
  /** 确定性层判否定、实为阴性形式阳性体征的分句（受治理闭集内）。 */
  affirmed: ReadonlySet<string>;
};

/** 兼容旧形态：单个 Set 等价于「只有否定方向」。 */
export type AssistedNegationClauses = ReadonlySet<string> | AssistedPolarityDecisions;

function assistedDirections(value?: AssistedNegationClauses): {
  negated?: ReadonlySet<string>;
  affirmed?: ReadonlySet<string>;
} {
  if (!value) return {};
  if (value instanceof Set) return { negated: value as ReadonlySet<string> };
  const decisions = value as AssistedPolarityDecisions;
  return { negated: decisions.negated, affirmed: decisions.affirmed };
}

export function affirmedClinicalText(
  value: string | null | undefined,
  scope: ClinicalPolarityScope = "affirmed",
  assistedNegations?: AssistedNegationClauses,
): string | undefined {
  const assisted = assistedDirections(assistedNegations);
  const normalized = value ? normalizedClinicalText(value) : "";
  if (!normalized) return undefined;

  const parts = normalized.split(/([，,、。；;\n]+)/);
  const clauses: string[] = [];
  let inheritedPolarity: ClinicalClausePolarity | undefined;
  let inheritedFromDenial = false;
  let previousWasAffirmed = false;

  for (let index = 0; index < parts.length; index += 2) {
    const separator = index === 0 ? "" : parts[index - 1];
    const hardBoundary = index === 0 || /[。；;\n]/.test(separator);
    // 「无…」开头的否认只在顿号列举里继承（「无恶心、呕吐」），逗号处重置（2026-10-19）。此前「无胸闷、心慌，偶咳嗽，腰痛、腿疼，
    // 纳可，小便热」里逗号后的阳性项全被当成否认丢掉，「无异常气味，舌淡苔白，脉弦滑」连舌脉也丢了：教材改名的证据、加减触发、
    // 兼证核对都读不到。「否认…」开头的仍可延续到逗号后光秃的症状（「否认胸痛，腹痛」是同一串否认）；有独立谓词的照常算阳性。
    if (hardBoundary || (/[，,]/.test(separator) && !inheritedFromDenial)) inheritedPolarity = undefined;

    const rawClause = parts[index].trim();
    if (!rawClause) {
      previousWasAffirmed = false;
      continue;
    }
    const discourseMatch = rawClause.match(DISCOURSE_PREFIX);
    const clause = rawClause.replace(DISCOURSE_PREFIX, "").trim();
    if (!clause) continue;

    const explicitPolarity = clinicalClausePolarity(clause);
    let polarity = explicitPolarity;
    if (!hardBoundary && explicitPolarity === "affirmed" && inheritedPolarity &&
        !hasIndependentAffirmedAssertion(clause, Boolean(discourseMatch))) {
      polarity = inheritedPolarity;
    }
    // 语义否定增补：只在证据类 scope 下、确定性层未判为否定时生效。
    if (scope === "affirmed" && explicitPolarity !== "negative" && assisted.negated?.has(clause)) {
      polarity = "negative";
    }
    // 语义阳性增补：只在证据类 scope 下生效。候选池在 polarity-negation-assist.server.ts
    // 里已被限定为「含受治理阴性形式阳性体征词」的分句，模型只能在其中挑选。
    // 与否定方向一样，**绝不作用于 affirmed_or_uncertain**——审方/方剂禁忌那一侧
    // 故意保留未消解表述以免漏警告，在那里把否定改成阳性等于凭空造出一条用药依据。
    if (scope === "affirmed" && assisted.affirmed?.has(clause)) {
      polarity = "affirmed";
    }

    if (polarityInScope(polarity, scope)) {
      if (!hardBoundary && previousWasAffirmed && clauses.length > 0) {
        clauses[clauses.length - 1] += `${separator}${clause}`;
      } else {
        clauses.push(clause);
      }
    }
    inheritedPolarity = polarity;
    if (explicitPolarity === "negative") inheritedFromDenial = /^否认/u.test(clause);
    else if (polarity !== "negative") inheritedFromDenial = false;
    previousWasAffirmed = polarityInScope(polarity, scope);
  }

  const uniqueClauses = [...new Set(clauses)];
  return uniqueClauses.length > 0 ? uniqueClauses.join("；") : undefined;
}

type ActiveMedicationEvent = { identity: string; text: string };

/**
 * 一小句里并列的药名按顿号、以及、及、与、和切开。和/与后面紧跟真亲属词时：
 *  · 右边是同伴（「母亲一起服用华法林」「丈夫一同服用」）或讲述/自述（「女儿说自己长期服用华法林」）绝不切；
 *  · 左边只有正面带给药动词+药名、用药清单引导、剂型后缀或剂量时才当成药名并列切开（「口服华法林和母亲给的钙片」），
 *    普通时间/症状/情景前缀（「患者昨日和女儿说…」「头晕和母亲一起…」）绝不切。
 * 右边是含称谓字的药名（妈富隆、妈咪爱）照常切开。
 */
const MEDICATION_LIST_DELIM = /\s*(以及|及|与|和|、)\s*/gu;
const STARTS_WITH_RELATIVE_MARKER = new RegExp(`^(?:${CLINICAL_SUBJECT_MARKERS.source})`, "u");
const COMPANION_AFTER_RELATIVE = /^(?:一起|一同|一块儿?|共同|一道)/u;
const POSITIVE_LEFT_MEDICINE = /(?:服用|口服|自服|在服|在用|在吃|服|吃|使用|应用|注射|吸入)\s*[\u4e00-\u9fffA-Za-z]{2}/u;
function splitMedicationClauseItems(clause: string): string[] {
  const parts: string[] = [];
  let start = 0;
  for (const match of clause.matchAll(MEDICATION_LIST_DELIM)) {
    const at = match.index ?? 0;
    const end = at + match[0].length;
    const left = clause.slice(start, at).trim();
    const right = clause.slice(end);
    // 所有并列分隔符（和/与/、/及/以及）都套用同一守卫，拦住「患者昨日和女儿、丈夫说自己长期服用华法林」「患者向儿子及女儿诉自己…」等双听话人被切成半句。
    const relMatch = STARTS_WITH_RELATIVE_MARKER.exec(right);
    const startsWithRealRelative = Boolean(relMatch && !PATIENT_SUBJECT_MARKER.test(relMatch[0]) && !NOT_A_RELATIVE_MENTION.test(right));
    if (startsWithRealRelative && relMatch) {
      const afterRel = right.slice(relMatch[0].length);
      const rightIsListenerOrCompanion =
        COMPANION_AFTER_RELATIVE.test(afterRel) ||
        INFORMANT_AFTER_RELATIVE.test(afterRel) ||
        /^自[述诉]/u.test(afterRel);
      const leftIsPositiveMedicine =
        POSITIVE_LEFT_MEDICINE.test(left) ||
        MEDICATION_LIST_DECLARATION.test(left) ||
        MEDICATION_DOSAGE_FORM_SUFFIXES.some((suffix) => left.endsWith(suffix)) ||
        /\d+(?:\.\d+)?\s*(?:mg|g|毫克|克|片|粒|丸|袋|支|IU|U|单位)/iu.test(left);
      if (rightIsListenerOrCompanion || !leftIsPositiveMedicine) continue;
    }
    if (left) parts.push(left);
    start = end;
  }
  const tail = clause.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

const MEDICATION_STOP_EVENT = /(?:现已|目前已|当前已|已经|已)\s*(?:停止服用|停止|停用|停服|停药|停)(?!车|电|水)|(?:不再服用|未再服用|停止服用|停止|停用|停服|停药|停了)(?!车|电|水)/;
const NEGATED_MEDICATION_STOP_EVENT = /(?:(?:医生|医师|大夫|医嘱)\s*)?(?:(?:建议|推荐)\s*)?(?:(?:并未|并没有|没有|没|不曾|尚未|暂未|未|不|不要|不得|切勿|避免)\s*(?:(?:考虑|建议|推荐|需要|必要|应该|应当|应|宜|可|能|得)\s*)?|(?:不宜|不应|不建议|不推荐|无需|无须|不必|不可|不能|不得|切勿|避免|暂不考虑|没有必要|没必要)\s*)(?:立即|马上|轻易|擅自|自行|贸然|随意|随便|突然|骤然|骤)?\s*(?:停止服用|停止|停用|停服|停药|停)(?:过)?(?!车|电|水)/;
const MEDICATION_ACTIVE_CUE = /(?:目前|当前|现在|现|仍在|仍|继续|正在|长期|规律|持续|一直|至今|今日|今天|新启用|重新启用|重新服用|再次启用|再次服用|恢复服用|开始服用|开始口服|开始使用|新开|启用|加用|改用)?\s*(?:服用|服|口服|使用|在吃|吃|用)/;
const MEDICATION_RESTART_CUE = /(?:再|又|重新|再次|恢复)(?:开始)?(?:启用|服用|口服|使用|吃)|复服|续服|恢复吃|改回(?:服用|口服|使用|吃)|接着(?:服用|口服|使用|吃|服)|(?:新行|新)(?:启用|服用|口服|使用)/;
const MEDICATION_CURRENT_TRANSITION_CUE = /(?:目前|当前|现在|现服|正在|仍在|继续|续服|接着|一直|至今|迄今|新启用|重新启用|重新服用|再次启用|再次服用|复服|恢复(?:服用|口服|使用|吃)|改回(?:服用|口服|使用|吃)|开始服用|开始口服|开始使用|新开|启用|加用|改用)/;
const MEDICATION_CURRENT_CONTINUATION = /(?:至今|目前|当前|现在)[^。；;\n]{0,12}(?:未|没有|并未|尚未)?(?:停用|停服|停药)|(?:一直|持续|仍)[^。；;\n]{0,12}(?:服用|口服|使用)(?:至今)?/;
const MEDICATION_HISTORY_ONLY_PREFIX = /^(?:(?:在|于)\s*)?(?:(?:约|大约|大概)?(?:\d+(?:\.\d+)?|[零〇一二两三四五六七八九十百半两]+|好几|十多|几十|几|多|数|若干)\s*(?:余|来|多)?\s*(?:小时|天|日|周|月|年)(?:余|来|多)?前|(?:19|20)\d{2}年|[零〇一二三四五六七八九]{4}年|(?:几|多|数|若干)年前|前几年|去年|前年|上世纪|小时候|儿童期|青少年时|青年时期|年轻时|大学期间|退休前|很久以前|早些年|早年|既往|曾经|曾|此前|之前|过去|原来|原先|以往|以前|从前|(?:服用过|服过|吃过|用过))/;
const MEDICATION_LIST_DECLARATION = /^(?:目前|当前|现在|现)?\s*(?:用药|服药|药物)(?:情况)?\s*(?:包括|有|为|是)?\s*[：:]?\s*/;
function shortMedicationNegation(clause: string): boolean {
  const body = stripClinicalSectionLabel(clause).replace(MEDICATION_LIST_DECLARATION, "");
  return !NEGATIVE_PREFIX.test(body) && MEDICATION_NEGATIVE_PREFIX.test(body);
}
const MEDICATION_FIRST_REFERENT = /(?:前者|第一种|前一种|第一个|首种)/;
const MEDICATION_LAST_REFERENT = /(?:后者|第二种|后一种|第二个|末种)/;
const MEDICATION_ALL_REFERENT = /(?:两者|二者|均|都|全部|上述(?:药物|用药)?)/;
const MEDICATION_REFERENT = /^(?:前者|后者|第一种|第二种|前一种|后一种|第一个|第二个|首种|末种|两者|二者|均|都|全部|上述(?:药物|用药)?)$/;
const MEDICATION_REPLACEMENT_EVENT = /^(?:后|后来|之后|随后)?\s*(?:改用|换用|替换为|更换为)/;
const MEDICATION_CONTINUATION_ONLY = /^(?:(?:(?:每日|每天|每晚|每次|一日|每晨|每周|每月|早晚|晨起|睡前)\s*)?(?:各\s*)?(?:\d+(?:\.\d+)?|[一二两三四五六七八九十半]+)\s*次(?:\s*(?:服用|口服|使用))?|(?:每周|每月|每隔(?:一|二|三|四|五|六|七|八|九|十|\d+)天)\s*(?:一|二|三|四|五|六|七|八|九|十|\d+)?\s*次|(?:每晨|晨起|睡前)(?:服用|口服|使用)?|(?:饭前|饭后|餐前|餐后|随餐|空腹|必要时|按需)(?:立即|同时|一起)?(?:服用|口服|使用)?)$/i;

export function medicationContinuationOnly(value: string): boolean {
  return MEDICATION_CONTINUATION_ONLY.test(normalizedClinicalText(value));
}

const MEDICATION_NAME_PREFIX = /^(?:(?:患者本人|患者|本人|医生|医师|大夫|医嘱|建议|推荐)\s*|(?:(?:当前用药|现用药|用药|既往用药|药物)(?:情况)?\s*(?:包括|有|为|是)?\s*[：:]?\s*)|(?:在|于|从|自)?\s*(?:约|大约|大概)?(?:\d+(?:\.\d+)?|[零〇一二三四五六七八九十百半两]+|好几|十多|几十|几|多|数|若干)\s*(?:余|来|多)?\s*(?:小时|天|日|周|月|年)(?:余|来|多)?前\s*|(?:在|于|从|自)?\s*(?:19|20)\d{2}年(?:开始|起)?\s*|(?:在|于|从|自)?\s*[零〇一二三四五六七八九]{4}年(?:开始|起)?\s*|(?:几|多|数|若干)年前\s*|前几年\s*|(?:去年|前年|上世纪|小时候|儿童期|青少年时|青年时期|年轻时|大学期间|退休前|很久以前|早些年|早年|既往|曾经|曾|此前|之前|过去|原来|原先|以往|以前|从前|目前|当前|现在|现|后来|之后|随后|后|仍在|仍|继续|续服|接着|正在|长期|规律|持续|一直在|一直|迄今|至今|今日|今天|新启用|重新开始服用|重新开始口服|重新启用|重新服用|再次启用|再次服用|复服|恢复服用|恢复口服|恢复使用|恢复吃|改回服用|改回口服|改回使用|改回吃|又开始服用|又开始口服|现又吃|再服用|再口服|开始服用|开始口服|开始使用|开始|新开|启用|加用|改用|换用|替换为|更换为)\s*|(?:服用过|服过|吃过|用过|服用|续服|服|口服|舌下含服|皮下注射|皮下|肌内注射|肌注|静脉注射|静脉滴注|静滴|注射|外用|吸入|鼻饲|直肠给药|使用|在吃|吃|用)\s*)/;

// 时间与就诊状语只说明用药事件的起点，不是药物身份。这是构词式闭集守卫：
// 既让「发病后未服药」落为明确阴性，也让「发病后服用布洛芬」仍能抽出真正药名。
const MEDICATION_CLINICAL_CONTEXT_PREFIX = /^(?:(?:本次|此次)?(?:发病|起病|症状出现|出现症状|不适出现)(?:后|以来|至今)|(?:本次|此次)?(?:就诊|入院|住院|来诊)(?:前|后|以来)|(?:近|最近)\s*(?:约|大约|大概)?\s*(?:\d+(?:\.\d+)?|[零〇一二三四五六七八九十百半两]+)\s*(?:小时|天|日|周|月|年)(?:以来|内)?|截至目前)\s*/;

/** Canonical drug-name extraction shared by current-medication filtering and audit payloads. */
export function medicationNameFromEventText(value: string): string {
  let candidate = normalizedClinicalText(value).replace(DISCOURSE_PREFIX, "").trim();
  let previous = "";
  while (candidate && candidate !== previous) {
    previous = candidate;
    candidate = candidate
      .replace(MEDICATION_CLINICAL_CONTEXT_PREFIX, "")
      .replace(MEDICATION_NAME_PREFIX, "")
      .trim();
  }
  candidate = candidate
    .replace(NEGATED_MEDICATION_STOP_EVENT, "")
    .replace(MEDICATION_STOP_EVENT, "")
    .replace(/\s*(?:(?:目前|当前|现在)?(?:均|都|仍)?(?:在)?(?:服用|口服|使用)(?:至今)?|至今(?:未|没有|尚未)?(?:停用|停服|停药))\s*$/, "")
    .trim();
  const doseStart = candidate.search(/\s*(?:(?:\d+(?:\.\d+)?\s*\/\s*\d+(?:\.\d+)?)|(?:\d+(?:\.\d+)?\s*(?:-|~|至)\s*\d+(?:\.\d+)?)|\d+(?:\.\d+)?|[零〇一二两三四五六七八九十百千万半]+)\s*(?:毫克|微克|毫升|国际单位|单位|mcg|μg|ug|mg|kg|mL|ml|IU|U|g|克|片|粒|丸|袋|支|喷|揿|滴)/i);
  if (doseStart > 0) candidate = candidate.slice(0, doseStart).trim();
  const result = candidate
    .replace(/\s*(?:每日|每天|每晚|每次|一日|早晚|晨起|睡前|必要时|按需|qd|bid|tid|q\d+h).*$/i, "")
    .replace(/[^\p{L}\p{N}\s]+/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  return MEDICATION_REFERENT.test(result) ? "" : result;
}

/**
 * 剂型后缀与受控别名：药名身份归一的**唯一**来源。
 *
 * 这两张表原本在本文件与 rxaudit.ts 各写一份（连 controlledAliases 都逐字重复），
 * 且已分叉——rxaudit 那份缺「混悬滴剂」「胶囊剂」。实测（2026-08-17）该分叉是 fail-open：
 * 身份归一喂 verifyMedicationSemanticCoverage 的**同药状态冲突**判据，剥不掉后缀就被当成两个药，
 *   「现服阿莫西林胶囊，阿莫西林已停用」   → medication_status_conflict ✓
 *   「现服布洛芬混悬滴剂，布洛芬已停用」   → **静默通过** ✗
 * 后者是真实矛盾、本该转人工复核。混悬滴剂正是儿科布洛芬/对乙酰氨基酚的标准剂型。
 * 顺序有意义：长后缀必须排在短后缀之前（缓释胶囊 先于 胶囊），剥离循环跑到不动点为止。
 */
export const MEDICATION_DOSAGE_FORM_SUFFIXES = [
  "缓释胶囊", "肠溶胶囊", "软胶囊", "薄膜衣片", "糖衣片", "泡腾片", "口腔崩解片",
  "缓释片", "控释片", "肠溶片", "分散片", "咀嚼片", "舌下片", "混悬滴剂",
  "胶囊", "片剂", "颗粒剂", "胶囊剂", "片", "颗粒",
];

const MEDICATION_CONTROLLED_ALIASES: Record<string, string> = {
  盐酸二甲双胍: "二甲双胍",
  华法林钠: "华法林",
  华法令: "华法林",
  硫酸氢氯吡格雷: "氯吡格雷",
  枸橼酸西地那非: "西地那非",
};

/** 剥掉剂型后缀并落到受控别名。调用方各自负责大小写/NFKC 等前置归一。 */
export function canonicalMedicationIdentity(value: string): string {
  let identity = value;
  let previous = "";
  while (identity && identity !== previous) {
    previous = identity;
    const suffix = MEDICATION_DOSAGE_FORM_SUFFIXES.find(
      (item) => identity.endsWith(item) && identity.length > item.length + 1);
    if (suffix) identity = identity.slice(0, -suffix.length);
  }
  return MEDICATION_CONTROLLED_ALIASES[identity] || identity;
}

function medicationEventIdentity(value: string): string {
  return canonicalMedicationIdentity(
    medicationNameFromEventText(value).replace(/[^\p{L}\p{N}]+/gu, "").toLowerCase());
}

function sameMedicationIdentity(left: string, right: string): boolean {
  return left === right;
}

/**
 * 病历里患者自己服用（或外用）过的药名（2026-10-17，甲方标准病历 7「自服“黄连上清丸”及“甲硝唑片”后疼痛略有缓解」）。
 * 只认「服药动作 + 药名」：动作前有否认（未服、否认服用）的小句不算；带引号的取引号里的名字，没有引号的取动作之后到
 *「后/等/治疗」或逗号为止、按「及/和/与/、/或」切开的各段。这里只抽字面上的名字，是不是药由调用方对着说明书目录核。
 */
/**
 * 按「、/及/和/与/或」拆药名列举。连词两边都得是能成名的段（各至少两个字）才拆：商品名里的「和」不是连词
 *（诺和龙、诺和锐、诺和灵——此前拆成「诺」「龙」，糖尿病人的胰岛素与降糖药一个也没取到，2026-10-19 M 集 TCMChat-495、TCM-SD-447858）。
 */
export function splitMedicationList(text: string): string[] {
  const pieces = String(text || "").split(/、|\/|\+|＋/u);
  return pieces.flatMap((piece) => {
    const out: string[] = [];
    let rest = piece;
    for (;;) {
      const hit = [...rest.matchAll(/以及|及|和|与|或/gu)].find((match) =>
        match.index != null && match.index >= 2 && rest.length - match.index - match[0].length >= 2);
      if (!hit || hit.index == null) break;
      out.push(rest.slice(0, hit.index));
      rest = rest.slice(hit.index + hit[0].length);
    }
    out.push(rest);
    return out;
  });
}

/**
 * 药名后面跟着的服药时长、次数（「阿司匹林半年」「二甲双胍两年」「头孢三天」「一段时间」）不是药名的一部分
 *（第一一四轮，真实流量 R0245：「服用一段时间」被当成药名，注意事项写成「正在服用的一段时间请告知医生」；阿拉伯数字此前已截断，只漏了汉字写法）。
 * 前面的「一片、五粒」不裁：五粒回春丸、一粒止痛丸就是药名。
 */
const MEDICATION_COURSE_TAIL = /(?:大?约|近|已|达)?(?:一段时间|一阵子?|[一二三四五六七八九十两半数几多]+[余多来]?个?半?(?:小时|日|天|晚|周|星期|礼拜|月|年|疗程|次)[余多半]?)$/u;
const withoutMedicationCourse = (name: string): string => name.replace(MEDICATION_COURSE_TAIL, "");

/**
 * 药名之后接「期间/时/过程中/出现/发生…」说的是服药时发生了什么，不是药名的一部分，后面的顿号项（皮疹、瘙痒）也不是药
 *（第八十轮：追问作答「既往服用格列美脲片期间从未出现皮疹、瘙痒等过敏表现」交付成「正在服用的瘙痒请告知医生」）。
 * 构词守卫：有限闭集；「时」只在后面接发生、有无类说法时算。
 */
const MEDICATION_COURSE_EVENT_SOURCE = "期间|过程中|出现|发生|时(?=出现|发生|有|无|未|从未|曾|偶|伴|感|觉)";
const SELF_MEDICATION_VERB = /(?:自行|自己|自购|在家)?(?:自服|服用|口服|吃|含服|外用|涂抹|服)/;
const SELF_MEDICATION_NEGATION = /(?:未|否认|没有|无|不曾|从未|未曾)[^，,。；;\n]{0,4}$/;
export function selfTakenMedicationMentions(text: string | null | undefined): string[] {
  const names: string[] = [];
  for (const clause of patientClauses(String(text || "").normalize("NFKC"))) {
    const verb = clause.match(SELF_MEDICATION_VERB);
    if (!verb || verb.index == null) continue;
    if (SELF_MEDICATION_NEGATION.test(clause.slice(0, verb.index))) continue;
    const rest = clause.slice(verb.index + verb[0].length);
    const quoted = [...rest.matchAll(/[“"「《]([^”"」》]{2,20})[”"」》]/g)].map((match) => match[1]);
    const parts = quoted.length > 0
      ? quoted
      : splitMedicationList(rest.split(new RegExp(`(?:后|等|治疗|以后|之后|无效|效果|${MEDICATION_COURSE_EVENT_SOURCE})`, "u"))[0] || "");
    for (const part of parts) {
      // 剂量数字从第一个不跟在字母后的数字起截（「布洛芬0.3g」→ 布洛芬）；「维生素B2片」「维生素B12」「D3」这类紧跟字母的编号是药名的一部分（第六十二轮实链 d091）。
      const name = withoutMedicationCourse(part.replace(/^(?:了|过|用|药物|中成药|西药)/, "").replace(/\s+/g, "").replace(/(?<![A-Za-z\d])\d.*$/u, "").replace(/(?:每[日天晚次周]|一[日天次]|[早晚](?=$)).*$/u, "").trim());
      if (name.length >= 2 && name.length <= 20 && !names.includes(name)) names.push(name);
    }
  }
  return names;
}

/** 药名总表：平常那一份、抗栓药、吸入药合在一起（current-medication-reading.source.json）。 */
const MEDICATION_NAMES: readonly string[] = [...new Set([
  ...currentMedicationReading.names, ...currentMedicationReading.antithrombotics.anticoagulant, ...currentMedicationReading.antithrombotics.antiplatelet,
  ...currentMedicationReading.inhaled.names,
])];
/** 「吸入」后面写的是不是药（「吸入冷空气后咳嗽加重」曾交付成「正在服用的冷空气请告知医生」）：带吸入剂型、激素这类说法，或药名表认得。 */
function inhaledNameIsMedicine(name: string, extraNames: readonly string[] = []): boolean {
  return /(?:气雾|喷雾|粉雾|雾化|吸入)(?:剂|液|溶液|混悬液)|(?:混悬液|溶液|激素)$/u.test(name) ||
    [...MEDICATION_NAMES, ...extraNames].some((known) => name.includes(known));
}

/**
 * 病历里写到的用药（2026-10-19，≥300 条验收注意事项一栏最大的一类：卡托普利、倍博特、拜新同、舒利迭、替米沙坦、
 * 左西替利嗪、「自用药物」……评审判「已自服药物没有相应一条」）。药名是开放的，给药动词是有限闭集：
 * 自服/现服/服用/口服/含服/吸入/外用/外涂/予(以)/给予/使用/应用/注射。动词后到「后/等/治疗/对症…」之前按顿号、及、和拆名。
 * 不收：否认/未用之后的（「未予重视」「未予治疗」）；同一句写了停用的；不像药名的（治疗方式、药物类别、「具体不详」）。
 * 只写了「自服药物」「自行服药」、没写药名的，单独标出（注意事项要提醒把在用的药告诉医生）。
 */
// 「接受」也是给药动词（「既往接受氨氯地平、缬沙坦、阿托伐他汀钙片及利尿药对症治疗」，M 集 RobustSDT-0544 在用西药一条没有）；只认中文药名（「接受PCI治疗」不算）。
// 「再次调整治疗方案为雷公藤多甙片+来氟米特」也是给药（M 集 TCM-SD-423906：现用的来氟米特取不到）。
const RECORDED_MEDICATION_VERB = /(?:自行|自己|自购|在家|长期|规律|平素|平时|目前|现在?)?(?:自服|自用|现服|服用|口服|含服|吸入|外用|外涂|涂抹|予以|给予|给与|予|静滴|注射|加用|改用|换用|接受|(?:调整|改)(?:治疗)?方案为|方案(?:调整|改)为)/u;
/** 动词后面跟的是检查（「给予头部CT示：…未见脑挫裂伤」）：不是在用药，这一小句不取药名（2026-10-19 验收主集 M-TCM-SD-439348）。 */
const RECORDED_EXAM_AFTER_VERB = /^[^，,。；;]{0,8}?(?:CT|MRI|X线|DR|彩超|超声|B超|造影|心电图|胃镜|肠镜|平扫|检查|化验|示[:：]?)/u;
const STOP_VERB = /停(?:用|服|药|止|掉|了)|已停|自停/u;
/** 下一句指回前一句的药说停了（「其后因不能耐受自行停用该药」）。 */
const STOPPED_PREVIOUS_MEDICATION = /(?:停用|停服|停)(?:该|此|上述)(?:药|药物)|(?:该|此|上述)(?:药|药物)[^，,。；;]{0,4}(?:已停|停用|停服)/u;
const RECORDED_MEDICATION_NEGATION = /(?:未|否认|没有|无|不曾|从未|未曾|拒绝)[^，,。；;\n]{0,3}$/u;
// 「口服液／口服溶液／口服乳／口服混悬液」「外用溶液」是剂型不是给药动词，药名不在这里截断：「复方甘草口服溶液」曾被截成「复方甘草」
// （2026-11-28 百例终审 D005；甲方确认的样张病例一注意事项里也是「正在服用的复方甘草」）。
const RECORDED_MEDICATION_CUT = new RegExp(String.raw`(?:后|等|治疗|对症|以后|之后|无效|效果|控制|处理|缓解|改善|好转|口服(?!液|溶液|乳|混悬|散|凝胶|滴剂)|外用(?!溶液|洗液|液|散|膏)|静滴|输液|服用|至今|未见|现在|疼痛|一天|加量|减量|可达|达到|数剂(?=$)|[早晚](?=\d|$)|[（(?？:：]|(?<![A-Za-z\d])\d|每[日天晚次]|qd|bid|tid|qn|${MEDICATION_COURSE_EVENT_SOURCE})`, "iu");
/** 截断词里表示「列举到此为止」的那些（用量数字、括注只截当前药名，后面的顿号项照收）。 */
const RECORDED_MEDICATION_LIST_END = new RegExp(`(?:后|等|治疗|对症|以后|之后|无效|效果|控制|处理|缓解|改善|好转|至今|未见|现在|疼痛|可达|达到|${MEDICATION_COURSE_EVENT_SOURCE})`, "u");
const NOT_A_MEDICATION_NAME = /治|疗|重视|进一步|规范|正规|特殊|系统|处理|休息|观察|手术|术$|理疗|针灸|推拿|输液|输血|营养|对症|消炎|止痛|化痰|止咳|止喘|平喘|降压|降糖|降脂|调脂|抗感染|抗凝|抗聚|溶栓|补液|具体|不详|不清|相关|上述|以上|药物|西药|中成药|中药|汤剂|汤药|膏方|验方|饮食|运动|检查|保守|^药$|^等$|查|示|诊断|就诊|收入|入院|监护|置入|放置|引流|切除|介入|支架|热敷|超声|常规|心电图|核磁|CT|静脉|症状|发作|破溃|帮助|剂量|热水器|中西|^液|^[抗调扩降抑护输]|^补[钾钙铁液]|引导|^(?:促进|增强|升高|保肾|利尿|改善|活血|清热|扶正)|法$|^已(?:经)?(?:完成|结束|停|用完)|^(?:注射|肌注|口服|外用|雾化|吸入)$|购药/u;
// 「口服药物后血压降至正常，具体不详」「长期服用西药控制」也是没写药名的在用药（2026-10-19 M 集 MTCMB-20、RobustSDT-0512）。
const UNNAMED_SELF_MEDICATION = /(?:自服|自用|自行服用|自行服|自购)(?:了|过)?[^，,。；;\n]{0,6}药(?:物|品)?|(?:自行|自己)(?:服药|用药|吃药|买药)|服药(?:控制|治疗)|(?:口服|服用)(?:降压|降糖|降脂)?(?:西)?药(?:物)?(?=后|治疗|控制|$)/u;
/** 病历写着一直在服中药（「后患者一直口服中药治疗」）而没写方名：注意事项请患者把方子带给医生（验收主集 M-TCM-SD-486942）。 */
const ONGOING_UNNAMED_HERBAL = /(?:一直|长期|持续|规律|坚持|间断)(?:口服|服用|服)(?:中药|汤药|中草药)/u;

/**
 * 动词在药名后面、且后面跟的是用途或结果（「格列齐特1粒 bid口服降糖」「复方甘草酸苷片口服后症状稍减轻」）：药名取动词前面那一段——
 * 带剂型或带用量的才算（「患者口服后」不算）；同一句前面紧挨着、只写「（以）药名＋用量」的小句是同一串列举
 *（「近3月来以二甲双胍1粒 bid，格列齐特1粒 bid口服降糖」，2026-10-19 Claude 评审 M 集 TCM-SD-453850、TCM-SD-478843）。
 */
const POSTPOSED_ADMINISTRATION_VERB = /^(?:口服|服用|外用|外涂|吸入|含服)$/u;
const MEDICATION_DOSE_TAIL = /\s*\d+(?:\.\d+)?\s*(?:(?:mg|g|ug|μg|mcg|U|IU|ml)(?![a-z])|片|粒|丸|袋|支|单位|毫克|克)[^，,]*$/iu;
const MEDICATION_DOSE_AFTER_LEAD = /(?:以|用)\s*([\u4e00-\u9fffA-Za-z][\u4e00-\u9fffA-Za-z0-9-]{1,13}?)\s*\d+(?:\.\d+)?\s*(?:(?:mg|g|ug|μg|mcg|U|IU|ml)(?![a-z])|片|粒|丸|袋|支|单位|毫克|克)/iu;
const MEDICATION_DOSE_AT_START = /^\s*([\u4e00-\u9fffA-Za-z][\u4e00-\u9fffA-Za-z0-9-]{1,13}?)\s*\d+(?:\.\d+)?\s*(?:(?:mg|g|ug|μg|mcg|U|IU|ml)(?![a-z])|片|粒|丸|袋|支|单位|毫克|克)/iu;
function postposedVerbMedicationNames(clauses: readonly string[], index: number, verb: RegExpMatchArray): string[] {
  const core = verb[0].replace(/^(?:自行|自己|自购|在家|长期|规律|平素|平时|目前|现在?)/u, "");
  if (!POSTPOSED_ADMINISTRATION_VERB.test(core) || verb.index == null) return [];
  const lead = clauses[index].slice(0, verb.index).trim();
  const hasDose = MEDICATION_DOSE_TAIL.test(lead);
  const head = lead.replace(MEDICATION_DOSE_TAIL, "").replace(/^.*(?:以|用|予)(?=[\u4e00-\u9fffA-Za-z]{2,})/u, "");
  const hasForm = /(?:片|胶囊|颗粒|丸|散|口服液|合剂|糖浆|膏|贴|栓|滴剂|喷雾剂|气雾剂)$/u.test(head);
  const name = (hasDose || hasForm) ? cleanedMedicationNameCandidate(head) : "";
  if (!name || NOT_A_MEDICATION_NAME.test(name) || RECORDED_MEDICATION_NEGATION.test(lead.slice(0, Math.max(0, lead.indexOf(head))))) return [];
  const names = [name];
  for (let at = index - 1; at >= 0; at -= 1) {
    if (RECORDED_MEDICATION_VERB.test(clauses[at])) break;
    const hit = clauses[at].match(MEDICATION_DOSE_AFTER_LEAD) || clauses[at].match(MEDICATION_DOSE_AT_START);
    const earlier = hit ? cleanedMedicationNameCandidate(hit[1] || "") : "";
    if (!earlier || NOT_A_MEDICATION_NAME.test(earlier)) break;
    names.unshift(earlier);
  }
  return names;
}

export function recordedMedicationMentions(text: string | null | undefined, extraDrugNames: readonly string[] = []): { names: string[]; given: string[]; unnamed: boolean; herbal: boolean } {
  const names: string[] = [];
  const given: string[] = [];
  let unnamed = false;
  let herbal = false;
  let previousSentenceNames: string[] = [];
  const source = String(text || "").normalize("NFKC");
  for (const sentence of source.split(/[。；;\n]+/u)) {
    // 下一句说「停用该药」：前一句取到的药都不算在用（2026-10-19 验收主集 M-TCM-SD-484941，吉非替尼）。
    if (STOPPED_PREVIOUS_MEDICATION.test(sentence)) {
      for (const name of previousSentenceNames) {
        names.splice(names.indexOf(name), 1);
        if (given.includes(name)) given.splice(given.indexOf(name), 1);
      }
    }
    const before = names.length;
    // 说家属的分句不取药名、也不算停药（第一一六轮）。
    const allClauses = sentence.split(/[，,]+/u);
    const relative = relativeOwnedClauses(allClauses);
    const sentenceClauses = allClauses.filter((_, index) => !relative[index]);
    const patientSentence = sentenceClauses.join("，");
    if (ONGOING_UNNAMED_HERBAL.test(patientSentence) && !/(?:未|否认|没有|无|不曾)[^，,。；;\n]{0,3}(?:一直|长期|口服|服用)/u.test(patientSentence)) herbal = true;
    // 同一句里写了停用（「其后因不能耐受自行停用该药」），这一句里停用那一小句及之前的药都不算在用。
    // 停要是动词：药名里的「停」（易蒙停）不算（验收主集 RobustSDT-single_0598，「外院曾予蒙脱石散、易蒙停」整句被当成已停）。
    // 只跳到停用那一小句为止，之后的照取（2026-10-19：住院病历整段只用逗号，「…后患者自停益赛普…今年7月…予艾拉莫德+雷公藤多苷+益赛普…
    // 再次予益赛普」整段被跳过，现用的益赛普取不到，M 集 TCM-SD-440006）。
    const lastStopClause = STOPPED_OR_PAST_MEDICATION.test(patientSentence)
      ? sentenceClauses.reduce((last, clause, index) => STOP_VERB.test(clause) ? index : last, -1) : -1;
    if (lastStopClause === sentenceClauses.length - 1) { previousSentenceNames = []; continue; }
    let listContinues = false;
    for (const [clauseIndex, clause] of sentenceClauses.entries()) {
      if (clauseIndex <= lastStopClause) continue;
      if (UNNAMED_SELF_MEDICATION.test(clause) && !/(?:未|否认|没有|无|不曾)[^，,。；;\n]{0,3}(?:自服|自用|自行|服药)/u.test(clause)) unnamed = true;
      // 用药列举用逗号接着写下去（「现规律服用依折麦布片一天1次，一次1片，阿司匹林100mg qd，可定5mg qn」）：
      // 紧跟在取到药名的小句后面、整句就是「药名＋用量」的，也是这一串里的药（2026-10-19 M 集 MTCMB-81）。
      const continued = listContinues && !RECORDED_MEDICATION_VERB.test(clause) ? clause.match(/^\s*([\u4e00-\u9fffA-Za-z][\u4e00-\u9fffA-Za-z0-9-]{1,13}?)\s*\d+(?:\.\d+)?\s*(?:(?:mg|g|ug|μg|mcg|U|IU|ml)(?![a-z])|片|粒|丸|袋|支|单位|毫克|克)/iu) : null;
      if (continued) {
        const name = continued[1].trim();
        // 用法里的「每日2片」「早1片」不是药名。
        if (!NOT_A_MEDICATION_NAME.test(name) && cleanedMedicationNameCandidate(name) && !names.includes(name)) names.push(name);
        continue;
      }
      if (listContinues && medicationContinuationOnly(clause)) continue;
      listContinues = false;
      const verb = clause.match(RECORDED_MEDICATION_VERB);
      if (!verb || verb.index == null) continue;
      if (RECORDED_MEDICATION_NEGATION.test(clause.slice(0, verb.index))) continue;
      const rest = clause.slice(verb.index + verb[0].length);
      if (RECORDED_EXAM_AFTER_VERB.test(rest)) continue;
      const clauseNamesBefore = names.length;
      // 动词后置（「盐酸左西替利嗪片口服」「强力湿痒膏外用」）：动词在句末时，药名在它前面。
      const before = !rest.trim() && /(?:口服|外用|外涂|吸入|含服)$/u.test(verb[0]) ? clause.slice(0, verb.index) : "";
      const quoted = [...rest.matchAll(/[“"「《]([^”"」》]{2,60})[”"」》]/gu)].map((match) => match[1]);
      const parts = splitMedicationList(quoted.length > 0 ? quoted.join("、") : before || rest);
      for (const part of parts) {
        // 列举到截断词（「后」「治疗」「（」…）为止：截断词之后的顿号项是别的内容（「予抗感染治疗后尿频、尿急」）。
        const cut = part.search(RECORDED_MEDICATION_CUT);
        const written = (cut >= 0 ? part.slice(0, cut) : part)
          .replace(/^.*(?:给予|给与|予以)/u, "")
          .replace(/^(?:现在?|目前|正在|长期|规律|平素|平时|自行|使用|应用|了|过(?!氧)|用|以|口服|服用|改用|换用|外擦|外搽|取|舌下含服|含)+/u, "")
          .replace(/[“”"「」《》)）]/gu, "").replace(/泵$/u, "").replace(/[可以的]$/u, (tail, _at, whole: string) => MEDICATION_NAMES.some((known) => whole.endsWith(known)) ? tail : "").replace(/\s+/gu, "").trim();
        const name = withoutMedicationCourse(written);
        const valid = name.length >= 2 && name.length <= 14 && !medicationCandidateFragment(name) && !NOT_A_MEDICATION_NAME.test(name) &&
          (!/吸入/u.test(verb[0]) || inhaledNameIsMedicine(name, extraDrugNames)) &&
          (/接受/u.test(verb[0]) ? /^[\u4e00-\u9fff]{2,}/u.test(name) : /[\u4e00-\u9fff]{2,}|[A-Za-z]{3,}/u.test(name));
        // 前面已取到的药再出现（「予他克莫司加量为早2片晚1片，奥美沙坦1片bid」）也算这一串列举的开头，后面「药名＋用量」的小句照接（M 集 TCM-SD-463912）。
        if (valid) listContinues = true;
        if (valid && !names.includes(name)) {
          names.push(name);
          // 「予/给予」写的是医生给过的药，可能已经用完或停了：注意事项只请患者说明现在是否还在用。
          if (/予|接受/u.test(verb[0])) given.push(name);
        }
        if (cut >= 0 && RECORDED_MEDICATION_LIST_END.test(part.slice(cut, cut + 3))) break;
      }
      if (names.length === clauseNamesBefore) {
        for (const name of postposedVerbMedicationNames(sentenceClauses, clauseIndex, verb)) {
          if (!names.includes(name)) { names.push(name); listContinues = true; }
        }
      }
    }
    previousSentenceNames = names.slice(before);
  }
  // 没有给药动词、只有药名的现用药（与在用药文本同一读法）；药类说法不当药名。
  for (const use of bareCurrentMedicationUses(source, extraDrugNames)) {
    if (currentMedicationReading.classNames.includes(use.name) || names.some((name) => name.includes(use.name) || use.name.includes(name))) continue;
    names.push(use.name);
    if (use.given) given.push(use.name);
  }
  const current = names.filter((name) => medicationOnlyPastMentions(source, name) !== "past");
  return { names: current, given: given.filter((name) => current.includes(name)), unnamed: unnamed && current.length === 0, herbal: herbal && current.length === 0 };
}

/**
 * 病历里写了之后又停掉的药（「…口服吉非替尼治疗。其后因不能耐受自行停用该药。」）：药名所在句的下一句指回它说停了。
 * 注意事项「正在使用的药」一项按它排除——别的取名办法（正式给药词、剂型）各自看一句，看不到下一句。
 */
export function medicationStoppedInNextSentence(text: string, name: string): boolean {
  const sentences = String(text || "").normalize("NFKC").split(/[。；;\n]+/u);
  return sentences.some((sentence, index) => sentence.includes(name) && index + 1 < sentences.length &&
    (STOPPED_PREVIOUS_MEDICATION.test(sentences[index + 1]) || BARE_STOP_SENTENCE.test(sentences[index + 1].trim())) &&
    !sentences.slice(index + 1).some((later) => later.includes(name)));
}
/**
 * 下一句开头就是不带宾语的停药（「半年前自行停药，未再复查」，第四十一轮独立新病历 m06：甲巯咪唑写成「正在服用」）：前面可有时间、「自行/擅自」，
 * 条件写法（「停药则复发」）不算。
 */
const BARE_STOP_SENTENCE = /^(?:(?:近|约|已|于)?(?:\d+|[一二两三四五六七八九十半几]+)\s*(?:个)?(?:天|日|周|星期|月|年)(?:余|多)?前[，,]?\s*)?(?:后|遂|随后|此后|之后)?(?:自行|擅自|自己)?(?:停药|停用|停服)(?!则|即|就|便|复发|反复|加重|发作)/u;

/**
 * 病历里这个药后来停了，或只在「曾…」的往事里出现过（2026-10-19 Claude 评审 M 集）：
 *  · 后面任一句在同一小句里写「停用/停服/停药/停止」这个药（「…后患者因持续血小板降低停用安罗替尼」隔了好几句；
 *    「予以停用阿帕替尼」），而再往后没有重新用上；
 *  · 写到它的每一句，它前面都是「曾接受/曾服用/既往曾…」，所在小句又没有「现/目前/仍/至今/一直/长期/规律/继续/正在」
 *   （「既往曾接受醋酸泼尼松（…口服）及α骨化醇片（…）治疗」——逗号把「曾」和后一个药隔开了，按小句看不到）。
 */
// 「曾换用/曾改用/曾试用」也是往事（H 集 H-tri-5786「曾换用齐拉西酮、丁二酸洛沙平、喹硫平等药物…疗效不明显」写成了正在服用，2026-10-19）。
// 「曾自服左氧氟沙星1周」（第四十一轮 m34）也是往事。
// 「曾于高中时期口服X」：曾与给药动词之间隔着一段已经过去的时期（时期、期间、阶段…），仍是用过的药（第一一四轮盲评：高中时服过的药写成
// 「您正在使用X，服本方前请告知医生」）。「曾自2020年起口服」「曾于1月前因房颤开始口服华法林」说的是从那时开始、可能还在用，不在此列。
const PAST_MEDICATION_CUE = /曾(?:经)?(?:[于在][^，,。；;起始]{1,8}?(?:时期|期间|阶段|时候|岁时))?(?:接受|服用|口服|予|用|使用|应用|多次|间断|换用|改用|试用|加用|自服|自行服用|自行口服)|既往曾/u;
/** 「1周前因急性支气管炎口服阿莫西林克拉维酸钾5天」：N天/周前起、写明服了几天的一个疗程，已经服完（第四十一轮 m24）。 */
const COMPLETED_COURSE = /(?:\d+|[一二两三四五六七八九十半几]+)\s*(?:个)?(?:天|日|周|星期|月)前[^。；;\n]{0,30}(?:口服|服用|服|使用|用)[^。；;\n]{0,24}?(?:\d+|[一二两三四五六七八九十几]+)\s*(?:天|日|周|剂)(?![^。；;\n]{0,6}(?:至今|仍|继续|现))/u;
const CURRENT_MEDICATION_CUE = /现|目前|仍|至今|一直|长期|规律|继续|正在|近期|近来/u;
const RESTART_MEDICATION_CUE = /加用|再次|重新|恢复|又(?:开始)?|继续/u;
/**
 * 紧跟在用药小句后面、说此后没再用的小句（「自行外用“藏药五毒”无明显效果，未再重视」，2026-10-19 Claude 评审 M 集 TCM-SD-488395：
 * 2020 年外用过一次的藏药写成了「正在外用」）。构词式闭集：未再/不再 + 用药、治疗或就诊的动词。
 */
const NOT_CONTINUED_AFTER = /^(?:后|此后|之后|遂)?(?:未再|不再)(?:使用|用药|服药|服用|外用|用|重视|诊治|就诊|治疗|复诊)/u;
function medicationMentionClauses(text: string, name: string) {
  // 按小句排成一列（病历常一整段只用逗号）：停用那一小句可能和用药那一小句在同一个长句里。
  const clauses = String(text || "").normalize("NFKC").split(/[。；;\n]+/u).flatMap((sentence, sentenceIndex) => {
    let offset = 0;
    return sentence.split(/[，,]+/u).map((clause) => {
      const before = sentence.slice(0, offset);
      offset += clause.length + 1;
      return { clause, before, sentenceIndex };
    });
  });
  return { clauses, mentions: clauses.map((item, index) => ({ ...item, index })).filter(({ clause }) => name && clause.includes(name)) };
}

/** 病历写着这个药后来停了（同一小句写停用而此后没有重新用上，或紧跟一小句「未再…」）。 */
export function medicationStopped(text: string, name: string): boolean {
  if (!name) return false;
  const { clauses, mentions } = medicationMentionClauses(text, name);
  if (mentions.length === 0) return false;
  const stoppedIn = (clause: string) => STOP_VERB.test(clause) && !/(?:未|没有|不曾|未曾|不|无|勿)(?:自行|擅自)?停/u.test(clause) && !RESTART_MEDICATION_CUE.test(clause);
  const lastStop = mentions.filter(({ clause }) => stoppedIn(clause)).at(-1);
  if (lastStop && !mentions.some(({ clause, index }) => index > lastStop.index && RESTART_MEDICATION_CUE.test(clause))) return true;
  const last = mentions.at(-1)!;
  const next = clauses[last.index + 1];
  if (next && next.sentenceIndex === last.sentenceIndex && NOT_CONTINUED_AFTER.test(next.clause.trim())) return true;
  // 同一句里药名之后、不点别的药的「停药」「停用（了）」「停服」（2026-10-24 第十八轮基层病例 A032：「曾服天麻钩藤饮、镇肝熄风汤…半年余，
  //（…）因阵发性腹痛、恶心停药」，注意事项写成「正在服用的天麻钩藤饮请告知医生」）。带宾语的「停用二甲双胍」只说那一个药，不算；
  // 之后又写了重新用上的不算。
  // 条件写法（「停药则无法入睡」「停药复发」）说的是规律，不是已经停了（语料回放：「一直服用舒乐安定方能入睡，停药则无法入睡」）。
  return clauses.some((item, at) => item.sentenceIndex === last.sentenceIndex && at > last.index &&
    GENERIC_STOP_CLAUSE.test(item.clause.trim()) && !CONDITIONAL_STOP.test(item.clause) && !/(?:未|没有|不曾|未曾|不|勿)(?:自行|擅自)?停/u.test(item.clause) &&
    !clauses.some((later, laterAt) => laterAt > at && RESTART_MEDICATION_CUE.test(later.clause)));
}
/** 不带宾语的停药小句：「…而停药」「遂停用」「后自行停服了」。 */
const GENERIC_STOP_CLAUSE = /停药|停(?:用|服)(?:了)?$/u;
const CONDITIONAL_STOP = /停(?:药|用|服)(?:则|即|就|便|复发|反复|加重|发作)/u;

/**
 * 写到这个药的每一句，它前面都是「曾…/既往曾…」、所在小句又没有「现/目前/仍…」：返回 "past"（带「既往」，过去的事）
 * 或 "ever"（只有「曾」：这次发病里用过、现在是否还在用不知道——「外院曾予蒙脱石散、易蒙停等药物治疗，症状未能缓解，遂来就诊」，
 * M 集 RobustSDT-0598 评审要求写是否续服）。不是只在往事里出现的返回 undefined。
 */
export function medicationOnlyPastMentions(text: string, name: string): "past" | "ever" | undefined {
  if (!name) return undefined;
  const { mentions } = medicationMentionClauses(text, name);
  if (mentions.length === 0) return undefined;
  if (String(text || "").normalize("NFKC").split(/[。；;\n]+/u).some((sentence) => sentence.includes(name) &&
    (MEDICATION_STILL_TAKING.test(sentence) || MEDICATION_CURRENT_CONTINUATION.test(sentence)))) return undefined;
  const cues = mentions.map(({ clause, before }) => {
    const lead = before + clause.slice(0, clause.indexOf(name));
    // 年前旧疗程且无继续用药事实，不能写「正在服用」；本次近日自服仍保留供核实。
    // 年界复用下方 medicationTimelineStatuses 的 gap>=1 口径，近期已结束疗程仍由 COMPLETED_COURSE 处理。
    const anchor = timelineAnchor(lead);
    if (!CURRENT_MEDICATION_CUE.test(clause) && !ONGOING_MEDICATION_CUE.test(clause) &&
      clinicalEventTemporalScopeAt(lead + name, lead.length, name.length) !== "current" && anchor?.kind === "rel" && anchor.value >= 1) return "既往";
    return PAST_MEDICATION_CUE.test(lead) && !CURRENT_MEDICATION_CUE.test(clause) ? lead.match(PAST_MEDICATION_CUE)![0] : undefined;
  });
  if (cues.some((cue) => !cue)) {
    // 写明服了几天、N天/周前的疗程（已服完）：按用过算，请患者说明现在是否还在用。
    const sentences = String(text || "").normalize("NFKC").split(/[。；;\n]+/u).filter((sentence) => sentence.includes(name));
    if (sentences.length > 0 && sentences.every((sentence) => COMPLETED_COURSE.test(sentence) && !CURRENT_MEDICATION_CUE.test(sentence.replace(/近(?:\d+|[一二两三四五六七八九十半几]+)/gu, "")))) return "ever";
    return undefined;
  }
  return cues.some((cue) => /既往/u.test(cue!)) || mentions.some(({ before }) => /既往(?:曾|接受)/u.test(before.slice(-12))) ? "past" : "ever";
}

export function medicationStoppedOrOnlyPast(text: string, name: string): boolean {
  return medicationStopped(text, name) || Boolean(medicationOnlyPastMentions(text, name));
}

/**
 * 现病史里用药的时间线（2026-10-19 Claude 评审 M 集注意事项一栏：住院病历按年份写了好几轮用药，「正在服用」列的是 2018 年换掉的缬沙坦、
 * 2009–2013 年的旧药，现用的奥美沙坦、益赛普反而漏了——TCM-SD-463912、480964、440006、478843）。
 * 小句开头的时间点（「2018年8月」「2020-4-1」「后于2017年5月」「10天前」「今年6月」「近3月来」，构词式闭集）把现病史分成几段，药名落在哪段就属哪段：
 *  · 后一段重申用药方案——与前一个有药的段有共同的药、且写到共同药的小句不是「再次/加用/联合」这类追加（「予他克莫司加量…，奥美沙坦1片bid」
 *    接着上一段的他克莫司），或写明「调整为/改为/改用/换用/更换/仅口服」（同一句先写了停哪个药的按停药算，不算换方案）——
 *    此前出现过、此后再没提到的药都算换掉了（"superseded"）；
 *  · 两段时间点是同一种写法（都是公历年份，或都是「N年前」）、相隔一年以上、此后再没提到的药，同样算换掉了；那几小句写着
 *   「长期/规律/一直/间断/坚持/维持…」的改为请患者说明现在是否还在用（"ask"）；
 *  · 落在最后一个有药的段里：这一段重申方案、或这个药前面的段也出现过的算正在用（"current"，即便写的是「予」）；否则 "latest"。
 *  「上述药物」一类说法算再提到一次前一个有药的段里的药。只管传入的这段文字（调用方传现病史；既往史里的长期用药不按它判）。
 */
export type MedicationTimelineStatus = "current" | "latest" | "ask" | "superseded";
const TIMELINE_ANCHOR = /^[^\d，,。；;]{0,6}?(?:于|在|至|自|从)?(?:约)?(?:((?:19|20)\d{2})(?:年|[-./](?=\d))(?:(\d{1,2})(?:月|[-./]|(?!\d)))?|(\d+(?:\.\d+)?|[一二两三四五六七八九十半]+)(?:余|多)?(?:个)?(年|月|周|天|日)(?:余|多)?(?:前|以前)|(今年|去年|前年)|近(?:\d+|[一二两三四五六七八九十半]+)?(?:余|多)?(?:个)?(?:年|月|周|天|日)(?:来|以来))/u;
const REGIMEN_REPLACEMENT = /调整为|改为|改用|改服|换用|换为|改成|更换|(?:调整|改)(?:治疗)?方案为|方案(?:调整|改)为|仅(?:口服|服用|用|予|使用)|只(?:口服|服用|用)/u;
const REGIMEN_ADDITION = /再次|加用|联合|另加|重新|恢复|又/u;
const RECALLED_MEDICATIONS = /(?:上述|以上)[一-鿿]{0,4}?(?:药物|药)/u;
const ONGOING_MEDICATION_CUE = /长期|规律|一直|间断|坚持|维持|持续|至今|仍|继续/u;
const INJECTION_ADMINISTRATION = /静滴|静脉滴注|静推|静注|肌注|肌内注射|输液/u;
function chineseCount(value: string): number {
  if (/^\d/u.test(value)) return Number(value);
  if (value === "半") return 0.5;
  const digits: Record<string, number> = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  if (!value.includes("十")) return digits[value] ?? NaN;
  const [tens, ones] = value.split("十");
  return (tens ? digits[tens] ?? NaN : 1) * 10 + (ones ? digits[ones] ?? 0 : 0);
}
function timelineAnchor(clause: string): { kind: "abs" | "rel"; value: number } | undefined {
  const hit = clause.match(TIMELINE_ANCHOR);
  if (!hit) return undefined;
  if (hit[1]) return { kind: "abs", value: Number(hit[1]) + (hit[2] ? (Number(hit[2]) - 1) / 12 : 0) };
  if (hit[3] && hit[4]) {
    const count = chineseCount(hit[3]);
    const perYear: Record<string, number> = { 年: 1, 月: 12, 周: 52, 天: 365, 日: 365 };
    return Number.isFinite(count) ? { kind: "rel", value: count / perYear[hit[4]] } : undefined;
  }
  if (hit[5]) return { kind: "rel", value: hit[5] === "今年" ? 0 : hit[5] === "去年" ? 1 : 2 };
  return { kind: "rel", value: 0 };
}
export function medicationTimelineStatuses(text: string, names: readonly string[]): Map<string, MedicationTimelineStatus> {
  const result = new Map<string, MedicationTimelineStatus>();
  const source = String(text || "").normalize("NFKC");
  const wanted = [...new Set(names.filter((name) => name && source.includes(name)))];
  if (wanted.length === 0) return result;
  const clauses: Array<{ text: string; sentence: number; period: number }> = [];
  const anchors: Array<{ kind: "abs" | "rel"; value: number } | undefined> = [undefined];
  source.split(/[。；;\n]+/u).forEach((sentence, sentenceIndex) => {
    for (const raw of sentence.split(/[，,]+/u)) {
      const clause = raw.trim();
      if (!clause) continue;
      const anchor = timelineAnchor(clause);
      if (anchor) anchors.push(anchor);
      clauses.push({ text: clause, sentence: sentenceIndex, period: anchors.length - 1 });
    }
  });
  const mentions = new Map<string, number[]>(wanted.map((name) => [name, []]));
  clauses.forEach((clause, index) => {
    for (const name of wanted) if (clause.text.includes(name)) mentions.get(name)!.push(index);
  });
  // 「服用上述安眠药物也仍无法入睡」：算再提到一次前一个有药的段里的药（M 集 BEST4SDT-174）。
  clauses.forEach((clause, index) => {
    if (!RECALLED_MEDICATIONS.test(clause.text) || wanted.some((name) => clause.text.includes(name))) return;
    const earlier = wanted.flatMap((name) => mentions.get(name)!.filter((at) => at < index));
    if (earlier.length === 0) return;
    const period = clauses[Math.max(...earlier)].period;
    for (const name of wanted) {
      if (mentions.get(name)!.some((at) => at < index && clauses[at].period === period)) mentions.get(name)!.push(index);
    }
  });
  for (const list of mentions.values()) list.sort((left, right) => left - right);
  const periodsOf = (name: string) => new Set(mentions.get(name)!.map((at) => clauses[at].period));
  const medPeriods = [...new Set([...mentions.values()].flat().map((at) => clauses[at].period))].sort((left, right) => left - right);
  const superseded = new Set<string>();
  const supersedeBefore = (index: number) => {
    for (const name of wanted) {
      const list = mentions.get(name)!;
      if (list.length > 0 && list.every((at) => at < index)) superseded.add(name);
    }
  };
  const restating = new Set<number>();
  medPeriods.forEach((period, order) => {
    if (order === 0) return;
    const previous = medPeriods[order - 1];
    const shared = wanted.filter((name) => periodsOf(name).has(previous) && periodsOf(name).has(period));
    const firstIndex = clauses.findIndex((clause, index) => clause.period === period && wanted.some((name) => mentions.get(name)!.includes(index)));
    // 只看写了给药动词的小句（「现为求进一步益赛普治疗由门诊收入我科」只是提到，不是重申方案）。
    // 写停药的小句（「予以停用阿帕替尼」）也不是重申方案（M 集 TCMChat-test-482：卡瑞丽珠单抗因此被当成换掉了）。
    const regimenClauses = shared.flatMap((name) => mentions.get(name)!.filter((at) => clauses[at].period === period &&
      RECORDED_MEDICATION_VERB.test(clauses[at].text) && !STOP_VERB.test(clauses[at].text)));
    if (regimenClauses.length > 0 && !regimenClauses.every((at) => REGIMEN_ADDITION.test(clauses[at].text))) {
      restating.add(period);
      supersedeBefore(firstIndex);
    }
  });
  clauses.forEach((clause, index) => {
    if (!REGIMEN_REPLACEMENT.test(clause.text)) return;
    // 「停用环磷酰胺，改用利妥昔单抗」：同一小句或紧挨着的前一小句写了停哪个药，按停药算（隔得远的停药说的是别的事）。
    const stoppedFirst = clauses.some((other, at) => at <= index && at >= index - 1 && other.sentence === clause.sentence && STOP_VERB.test(other.text));
    if (stoppedFirst) return;
    restating.add(clause.period);
    supersedeBefore(index);
  });
  const latest = medPeriods.at(-1)!;
  const latestAnchor = anchors[latest];
  // 只在住院静滴、肌注里出现的药（「分别予地塞米松，青霉素静滴3天治疗后症状明显改善」，M 集 TCM-SD-482122）：用完即止，最多请患者说明是否还在用。
  const injectionOnly = (name: string) => mentions.get(name)!.every((at) => INJECTION_ADMINISTRATION.test(clauses[at].text) ||
    INJECTION_ADMINISTRATION.test(clauses[at + 1]?.sentence === clauses[at].sentence ? clauses[at + 1].text : ""));
  for (const name of wanted) {
    const list = mentions.get(name)!;
    if (superseded.has(name)) { result.set(name, "superseded"); continue; }
    const lastPeriod = clauses[list.at(-1)!].period;
    if (lastPeriod === latest) {
      result.set(name, injectionOnly(name) ? "ask" : restating.has(latest) || periodsOf(name).size >= 2 ? "current" : "latest");
      continue;
    }
    const anchor = anchors[lastPeriod];
    if (!anchor || !latestAnchor || anchor.kind !== latestAnchor.kind) continue;
    const gap = anchor.kind === "abs" ? latestAnchor.value - anchor.value : anchor.value - latestAnchor.value;
    if (gap < 1) continue;
    result.set(name, list.some((at) => ONGOING_MEDICATION_CUE.test(clauses[at].text)) ? "ask" : "superseded");
  }
  return result;
}

/** 病历肯定写着饮酒/** 病历肯定写着饮酒（「饮酒30年」「嗜酒」「每日饮白酒」）；「无烟酒嗜好」「否认饮酒」「已戒酒」不算。 */
// 逐小句判（2026-10-19 Claude 评审 M 集 MTCMB-21）：「饮酒30年，以饮用白酒为主，平均5两／日，未戒酒，已经减量」整句因含「戒酒」二字被当成已戒，
// 每日半斤白酒的患者注意事项没有戒酒一条；「每天6瓶啤酒」「白酒半斤」没有「饮」字也是饮酒（数量＋酒类，构词式）。
// 同一句另有「已戒酒/戒酒2年」才算戒了——「未戒酒/没有戒酒」不是。
const ALCOHOL_USE = /(?:饮|喝|嗜|酗)酒|饮(?:用)?[白啤黄红米]酒|[白啤黄红米]酒[^，,。；;]{0,8}(?:两|斤|瓶|杯|听|罐|碗|ml|毫升|克|g|L)|(?:\d+(?:\.\d+)?|[一二两三四五六七八九十半])\s*(?:瓶|杯|听|罐|两|斤|碗)[^，,。；;]{0,2}[白啤黄红米]酒/u;
const ALCOHOL_DENIED_CLAUSE = /不饮|无饮酒|无烟酒|否认|从不(?:饮|喝)|不喝/u;
const ALCOHOL_QUIT = /(?<![未没不无嘱劝议])(?:已经?|现已)?戒(?:烟)?酒(?!史)|已戒/u;
export function recordsAlcoholUse(text: string): boolean {
  return affirmedClinicalSourceClauses(text).some((sentence) => {
    const clauses = sentence.split(/[，,]+/u);
    if (clauses.some((clause) => ALCOHOL_QUIT.test(clause) && !/(?:未|没有|没|不|无)(?:能)?戒/u.test(clause))) return false;
    return clauses.some((clause) => ALCOHOL_USE.test(clause) && !ALCOHOL_DENIED_CLAUSE.test(clause));
  });
}

/** 病历里写自行配制、泡酒、偏方土方服药的那一句（有限闭集的动作词）；否认、未曾的不算（2026-10-19 留出集 S190）。 */
const SELF_PREPARATION = /(?:自行|自己|自制|自配|自采|偏方|土方|民间)[^。；;\n]{0,16}(?:泡酒|泡服|煎服|煎水|研末|冲服|服用|饮用|外敷)|药酒/u;
const SELF_PREPARATION_DENIED = /(?:否认|未|没有|无)[^，,。；;]{0,4}(?:自行|自制|服用|饮用)/u;
export function selfPreparedMedicationSentence(sentence: string): boolean {
  return SELF_PREPARATION.test(sentence) && !SELF_PREPARATION_DENIED.test(sentence);
}

/**
 * 病历写着患者自己停了长期用药（「高血压病史8年，1个月前自行停药」「自行停服降糖药」）：返回同一句里的慢性病名与药名。
 * 否认、遵医嘱停药的不算（2026-10-19 留出集 S178：高血压急症患者一个月前自行停降压药，复诊计划与调护都没提规律服药）。
 */
const SELF_DISCONTINUED = /(?:自行|擅自|自己)(?:停(?:用|服|药)|减(?:量|药))|自停(?:药|服)?|(?:未|没有|不)(?:规律|按时|坚持)(?:服药|用药|服用)/u;
const SELF_DISCONTINUED_CONDITION = /高血压|糖尿病|冠心病|心房颤动|房颤|心力衰竭|心衰|甲状腺功能减退|甲减|甲状腺功能亢进|甲亢|癫痫|哮喘|慢阻肺|抑郁|精神分裂|高脂血症|痛风/u;
export function selfDiscontinuedMedication(text: string): { condition?: string; names: string[]; irregular?: true } | undefined {
  const source = String(text || "").normalize("NFKC");
  for (const sentence of source.split(/[。；;\n]+/u)) {
    // 一句里可能有好几处（住院病历整段只用逗号）：逐处看，只看这一处所在小句与它前面三小句（2026-10-19 M 集 TCM-SD-440006、488395）。
    for (const hit of sentence.matchAll(new RegExp(SELF_DISCONTINUED.source, "gu"))) {
      if (hit.index == null || relativeSubjectAt(sentence, hit.index)) continue;
      const clauseStart = Math.max(sentence.lastIndexOf("，", hit.index - 1), sentence.lastIndexOf(",", hit.index - 1)) + 1;
      const clauseEnd = sentence.slice(hit.index).search(/[，,]/u);
      const hitClause = sentence.slice(clauseStart, clauseEnd < 0 ? sentence.length : hit.index + clauseEnd);
      // 前面几小句只取患者本人的：父亲的病名、药不能当成患者停掉的那一样（第一一六轮）。
      const earlier = sentence.slice(0, clauseStart).split(/[，,]/u);
      const relative = relativeOwnedClauses(earlier);
      const before = earlier.filter((clause, index) => clause && !relative[index]);
      const window = [...before.slice(-3), hitClause].join("，");
      // 病历别处写明是因怀疑过敏、不良反应才停的（现病史「怀疑羟氯喹药物过敏，自行停药」，用药史一栏只写「本次发病后自行停药」）：
      // 同一件事，不能在用药史这一栏按「擅自停药」再算一次（第五十九轮 r1077 P023：对疑似致敏药写「不要再自行停药」）。
      if (/(?:过敏|不良反应|副作用|不(?:能)?耐受)[^。；;\n]{0,16}(?:自行|擅自|自己)?停(?:用|服|药)/u.test(source)) continue;
      // 因不能耐受、不良反应、过敏或无效而停的不在此列：那是该由医生换药的情形，不能写「规律服用」（验收主集吉非替尼一例）。
      if (/否认|遵医嘱|医生(?:嘱|建议)|在医生指导下|耐受|副作用|不良反应|过敏|无效/u.test([before.at(-1) || "", hitClause].join("，"))) continue;
      // 停的药写在后面（「自停益赛普」）就取它；没写（「后自行停药」「未规律服药」）取前面三小句里写到的药。
      const object = cleanedMedicationNameCandidate(sentence.slice(hit.index + hit[0].length).split(/[，,]/u)[0] || "");
      // 引号里的也可能是诊断（「“频发房性早搏”，收入住院治疗」）：按药名候选收一道。
      const quotedNames = [...window.matchAll(/[“"「]([^”"」]{2,20})[”"」]/gu)].map((match) => cleanedMedicationNameCandidate(match[1]))
        .filter((name) => name && !NOT_A_MEDICATION_NAME.test(name));
      // 栏目名不是药名（「用药史：羟氯喹口服，本次发病后自行停药」曾把「药史」当成停掉的药）。
      const notRecordLabel = (name: string) => !/(?:药|病|过敏|用药|既往|个人|家族)史$/u.test(name);
      const names = (object && !NOT_A_MEDICATION_NAME.test(object) && notRecordLabel(object) ? [object]
        : quotedNames.length > 0 ? quotedNames
          : recordedMedicationMentions(before.slice(-3).join("，")).names.map((name) => cleanedMedicationNameCandidate(name)).filter((name) => name && !NOT_A_MEDICATION_NAME.test(name))).filter(notRecordLabel);
      // 后来又用上了的（「自停益赛普…今年7月…再次予益赛普」）不是现在的情况。
      const later = source.slice(source.indexOf(sentence) + (clauseEnd < 0 ? sentence.length : hit.index + clauseEnd));
      if (names.length > 0 && names.every((name) => later.includes(name))) continue;
      const generic = window.match(/降压药|降糖药|胰岛素|抗凝药|抗癫痫药|抗抑郁药/u)?.[0];
      const condition = window.match(SELF_DISCONTINUED_CONDITION)?.[0];
      // 只认能说清停的是治什么慢性病的药：附近写了慢性病、药名或药类。
      if (!condition && !generic && names.length === 0) continue;
      // 「不规律服用」不是停药（2026-10-19 M 集 MTCMB-87：「不规律服用“稳心颗粒”」被写成「您之前自行停用了…」）；
      // 后面紧接着又写了「自行停药」的按停药算。
      const irregular = /(?:未|没有|不)(?:规律|按时|坚持)/u.test(hit[0]) && !/(?:自行|擅自|自己)(?:停(?:用|服|药)|减(?:量|药))|自停/u.test(sentence.slice(hit.index, hit.index + 24));
      return { condition, names: generic && names.length === 0 ? [generic] : names.slice(0, 3), ...(irregular ? { irregular: true } : {}) };
    }
  }
  return undefined;
}

/**
 * 病历只写了药类、没写药名的激素与免疫抑制剂治疗（「经予免疫抑制剂及激素治疗后，肉眼血尿及尿蛋白改善不明显」，
 * 2026-10-19 Claude 评审 M 集 RobustSDT-0530：注意事项没提是否仍在用、不可自行停用）。闭集：激素、糖皮质激素、免疫抑制剂；
 * 要跟在给药动词之后；否认、拒绝的不算（「因拒绝激素治疗」），写了停用的那一句不算，性激素、甲状腺激素、「激素水平」不算。
 */
const SYSTEMIC_THERAPY_CLASS = /(?<![性腺长])(?:糖皮质)?激素(?!水平|检查|测定|六项|替代)|免疫抑制剂/gu;
export function recordedSystemicTherapyClasses(text: string | null | undefined): string[] {
  const found: string[] = [];
  for (const sentence of String(text || "").normalize("NFKC").split(/[。；;\n]+/u)) {
    if (STOP_VERB.test(sentence)) continue;
    for (const clause of patientClauses(sentence)) {
      const verb = clause.match(/予以|给予|给与|予|接受|使用|应用|服用|口服|静滴/u);
      if (!verb || verb.index == null) continue;
      const lead = clause.slice(0, verb.index);
      if (RECORDED_MEDICATION_NEGATION.test(lead) || /拒绝|否认|未/u.test(lead)) continue;
      for (const match of clause.slice(verb.index + verb[0].length).matchAll(SYSTEMIC_THERAPY_CLASS)) {
        const label = match[0].includes("免疫") ? "免疫抑制剂" : "激素";
        if (!found.includes(label)) found.push(label);
      }
    }
  }
  return found;
}

/**
 * 病历写着的行动受限（拄拐、助行器、轮椅、卧床、行走困难、偏瘫…，闭集）：返回病历里的那个说法。运动保健要按它写
 *（2026-10-19 甲方标准病历 5：78 岁股骨骨折术后「现可拄拐缓慢行走」，运动写「以散步、八段锦为主」）。否认的不算。
 */
const MOBILITY_LIMITATION = /拄拐|扶拐|助行器|轮椅|卧床|长期卧床|行走不便|行动不便|行走困难|步行困难|跛行|偏瘫|截瘫|不能行走|不能下床|下肢无力/u;
export function recordedMobilityLimitation(text: string): string | undefined {
  for (const clause of affirmedClinicalSourceClauses(String(text || ""))) {
    const hit = clause.match(MOBILITY_LIMITATION);
    if (hit && hit.index != null && !/(?:否认|无|没有|未)[^，,。；;]{0,3}$/u.test(clause.slice(0, hit.index))) return hit[0];
  }
  return undefined;
}

const FORMAL_ADMINISTRATION_VERB = /(?:服用|口服|皮下注射|静脉注射|肌内注射|注射|吸入|含服)/u;
const STOPPED_OR_PAST_MEDICATION = /(?:曾|既往|此前|以前|已停|停用|停药|自行停|未再|不再)/u;
const GENERIC_MEDICATION_WORD = /^(?:中|西|汤|成|草)?药(?:物|品)?$|^中成药$|^降[压糖脂]药$/u;

/** 跟在正式给药词后面、当前在用的药名（只用于「正在服用的药」这一条注意事项）。 */
/**
 * 从病历里取出来的药名候选再收一道（2026-10-19 Claude 评审 M 集注意事项一栏）：取名的三条路各自切词，切出了
 *「控制」「依折麦布片一天」「α骨化醇片(」「西替利嗪片抗过敏)」「包括甲泼尼龙」「qd+缬沙坦」「bid抑制免疫」「数月」
 *「二甲双胍早」「安罗替尼抗血管生成」「靶向药物出现血压升高」，原样进了「正在服用的…请告知医生」。
 * 这里只做构词式的清理：去掉前面的引导词与用法缩写，在用量、括注、用途短语处截断，时间量词、药物类别、
 * 治疗方式不算药名。返回空串表示这不是一个药名。
 */
const MEDICATION_CANDIDATE_LEAD = /^(?:[+＋、，,\s]|qd|bid|tid|qid|qn|qod|prn|po|iv|ih|im|st|药物包括|用药包括|包括|药物有|药物为|药物|西药|中成药|中药|了|用|以|予|给与|给予|予以|口服|服用|使用|应用|加用|改用|继续|规律|长期|一直|现|自服|自行|自己|新买的|新购的|网购的?|自购的?|购买的|买的|(?:降(?:压|糖|脂)|抗(?:凝|血小板|生素|病毒|菌|过敏)|止痛|镇痛)药(?:物)?)+/iu;
const MEDICATION_CANDIDATE_TAIL = /(?<![A-Za-z\d])\d|[（(\[【“”"「」《》)）\]】?？:：]|[早晚中](?=$|\d)|一[天日次]|每[日天晚次周]|(?:qd|bid|tid|qid|qn|qod|prn|po|iv|ih|im)(?![a-z])|(?<=[\u4e00-\u9fffA-Za-z]{2})(?:抗(?:过敏|感染|血管|凝|血小板|病毒|炎|肿瘤|癫痫|抑郁|焦虑|心律|类风湿)|降(?:压|糖|脂|酶|尿酸)|控制|治疗|对症|保肝|护胃|抑制|调节|改善|预防|止(?:痛|咳|泻|吐|血)|出现|后|等|至今|效果|无效|无明显|好转|可缓解|未缓解|缓解|未见|不显|欠佳|可达|达到|外用|外涂|外敷|口服(?!液)|吸入|间断|间歇|偶用|偶尔|按需|长期|规律|使用|服用|涂抹)/iu;
// 末尾一组：跟药并列写的自行处理动作（「自服感冒药、发汗后」「自服奥美拉唑…及喝热水后」）不是药名（第四十五轮终审复核 n10、n39）。
const NOT_MEDICATION_CANDIDATE = /^控制|^[\u4e00-\u9fff]{1,6}类|中成药|[哪何]|未核实|待核实|使用方法|^器|腧穴|穴位|不能|无法|酒精|^(?:止血|止泻|止吐|消炎|退热|退烧|感冒|安眠|镇静|助眠|促消化|升白|清热解表|消导破瘀|活血化瘀)(?:药物?|治疗)?$|^(?:外敷|外用)?(?:药膏|膏药|药水)$|^(?:[数几多半两一二三四五六七八九十百\d]+)(?:个)?(?:月|天|日|年|周|次|剂|疗程|小时)|^(?:靶向|激素|抗生素|抗菌|降压|降糖|降脂|止痛|镇痛|中西|保肝|护胃|营养|免疫)(?:药物?|治疗)?$|^(?:中|西|汤|成|草)?药(?:物|品)?$|病$|症$|炎$|早搏$|综合征$|衰竭$|不全$|状态$|^(?:好转|缓解|改善|减轻|加重|无效|有效|效可|效差|稍减轻|稍缓解)$|^(?:发汗|出汗|捂汗|喝[\u4e00-\u9fff]{1,4}|饮(?:水|茶)|[热温开凉]水|姜汤|红糖水|热敷|冷敷|刮痧|拔罐|艾灸|按摩|泡脚)$/u;
/**
 * 「用药史」一栏的一项 → 候选药名（2026-11-14 第四十五轮复核：这一栏按顿号、逗号切开后，「偶有漏用」「今日已自行加用数次」「名称」
 * 「后困倦」「近期」也进了注意事项「正在服用的X请告知医生」）。去掉前面的用法、来源修饰（偶用、长期吸入、常备、自行购买、孕期…）
 * 和后面的服用情况（近期不规律、漏服、按医嘱服用、剂量不详…）；写着用过、未用、已停的这一项不算在用（notCurrent）。
 * 这里只做语言学层的切词；是不是药由调用方查药名表、说明书目录与药类词（MEDICATION_HISTORY_CLASS_WORD）决定。
 */
export const MEDICATION_HISTORY_CLASS_WORD = /^(?:(?:复方)?感冒药|降压药|降糖药|安眠药|止痛药|止痛贴|胰岛素|抗凝药|抗癫痫药|抗抑郁药|(?:吸入性)?糖皮质激素|激素|铁剂|钙剂|(?:复合)?维生素|叶酸|抗生素|抗菌药)$/u;
export function medicationHistoryItemCandidate(item: string): { candidate: string; notCurrent: boolean } {
  const text = String(item || "").normalize("NFKC").replace(/\s+/gu, "").replace(/[“”"「」『』]/gu, "");
  // 「用过布洛芬」切栏时「用」已被前面一步去掉，剩下「过布洛芬」：开头的「过」同样是用过。
  const notCurrent = /^过(?!氧)|服过|用过|吃过|曾|既往|尚未|未用|未服|未曾|没有用|没用|停用|已停|停药|停服/u.test(text);
  let candidate = text;
  for (let previous = ""; previous !== candidate;) {
    previous = candidate;
    candidate = candidate.replace(/^(?:长期|规律|平素|目前|现在?|正在|偶尔|偶有|偶|常备|自行|自己|网购的?|购买的?|孕期|外用|吸入(?![性剂])|口服|服用|使用|服|用|饮)/u, "");
  }
  candidate = candidate.replace(/(?:近期|近一?[周月日天]|偶有|偶尔|漏用|漏服|不规律|按[^，,]*(?:医嘱|说明)|服用|使用|治疗|剂量|名称|成分|品牌|处方|服后|后困倦|饮料|[一二两三四五六七八九十\d]+次).*$/u, "");
  // 剂量/名称备注可能先被截去，留下未闭合括号；药类须在清掉边界后再识别，否则「降压药(」会被通用切词删光。
  candidate = candidate.split(/[（(]/u, 1)[0];
  if (!MEDICATION_HISTORY_CLASS_WORD.test(candidate)) candidate = cleanedMedicationNameCandidate(candidate);
  // 「一袋混合药片」「药名不明」：说不出是什么药，不当药名。
  if (/^[一两几][袋盒瓶包]|混合|不明|不详|待核实/u.test(candidate)) candidate = "";
  return { candidate, notCurrent };
}

function medicationCandidateFragment(name: string): boolean {
  // 剂型/调量片段无药物身份；饮食中的肉丸、鱼丸不因末字「丸」成为中成药。
  return /^剂|^(?:吸入剂|气雾剂)(?:加|增)|(?:加至|增至|增加至)$/u.test(name) ||
    /(?:[猪牛羊鸡]肉|肉|鱼)丸$/u.test(name);
}

export function cleanedMedicationNameCandidate(raw: string): string {
  let name = String(raw || "").normalize("NFKC").replace(/\s+/gu, "");
  let previous = "";
  while (name && name !== previous) {
    previous = name;
    name = name.replace(MEDICATION_CANDIDATE_LEAD, "");
  }
  name = withoutMedicationCourse(name);
  // 给药动作后的剂型/调量残片没有药物身份（「吸入剂加至每日4次」）。
  if (medicationCandidateFragment(name)) return "";
  // 「通络止痛类中成药」「降压类药物」：类别说法，截断之前就认（截断会剩下「通络」）。
  if (/^[\u4e00-\u9fff]{1,6}类(?:中成)?(?:药|制剂)/u.test(name)) return "";
  // 「吃点止咳糖浆」切出的「点」（第四十六轮 new45-n18）：「点」后至少两个字再接剂型时去掉（「点舌丸」不动）。
  name = name.replace(/^点(?=[\u4e00-\u9fff]{2,}(?:糖浆|片|丸|颗粒|胶囊|口服液)$)/u, "");
  // 剂型后面紧跟的用途（「予布洛芬混悬液退热」，第四十六轮 new45-n23）：在剂型处截断。只在剂型之后截，「小儿退热颗粒」「消炎利胆片」不动。
  name = name.replace(/(混悬液|口服液|注射液|胶囊|颗粒|糖浆|片|丸|贴)(?:退(?:热|烧)|解热|消炎|止痛|止咳)[\u4e00-\u9fff]{0,4}$/u, "$1");
  const cut = name.search(MEDICATION_CANDIDATE_TAIL);
  if (cut >= 0) name = name.slice(0, cut);
  name = name.replace(/[^\p{L}\p{N}-]+$/u, "").replace(/^[^\p{L}\p{N}]+/u, "");
  if (name.length < 2 || name.length > 14 || !/[\u4e00-\u9fff]{2,}|[A-Za-z]{3,}/u.test(name)) return "";
  // 带成品剂型的是具体药品（止咳糖浆、消炎利胆片），不按「止咳/消炎」这类治疗说法排除。
  if (/(?:片|胶囊|颗粒|丸|散|糖浆|口服液|注射液|贴|膏|水|酊|合剂|滴剂|喷雾剂|气雾剂|栓)$/u.test(name) && name.length >= 3 && !/[哪何]|不能|无法|酒精|^(?:外敷|外用)?(?:药膏|膏药|药水)$|^喝|^[热温开凉]水$|红糖水|姜汤/u.test(name)) return name;
  if (NOT_A_MEDICATION_NAME.test(name) || NOT_MEDICATION_CANDIDATE.test(name) || GENERIC_MEDICATION_WORD.test(name)) return "";
  return name;
}

export function formallyAdministeredMedicationMentions(text: string): string[] {
  return patientClauses(String(text || "").normalize("NFKC")).flatMap((clause) => {
    if (!FORMAL_ADMINISTRATION_VERB.test(clause) || STOPPED_OR_PAST_MEDICATION.test(clause)) return [];
    return selfTakenMedicationMentions(clause).filter((name) => !GENERIC_MEDICATION_WORD.test(name) && /[\u4e00-\u9fffA-Za-z]{2,}/u.test(name));
  });
}

/**
 * 「病人现在在用什么药」的一处读法（第一一四轮）。此前三套读法都按「服用、口服…」动词去找药名，「二甲双胍治疗」「予利伐沙班抗凝」
 * 「平素阿司匹林、他汀维持」一个都读不到，抗凝病人按没用抗凝药开方、肾功能很差时二甲双胍禁用提示不出。改为「认得出是药」（闭集
 * src/data/current-medication-reading.source.json，服务端可另给西药通用名）加「肯定、本人、现在、带在用线索」；
 * 下面三个读者（在用药文本、用药提及、缺项）都经这里。
 */
const bareAlternation = (words: readonly string[]) => [...words].sort((a, b) => b.length - a.length)
  .map((word) => word.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")).join("|");
const BARE_PREFIX_CUE = new RegExp(bareAlternation(currentMedicationReading.prefixCues), "u");
const BARE_SUFFIX_CUE = new RegExp(`^.{0,8}?(?:${bareAlternation(currentMedicationReading.suffixCues)})`, "u");
const BARE_PLAN_CUE = new RegExp(bareAlternation(currentMedicationReading.planCues), "u");
const BARE_NOT_A_DRUG = new RegExp(`^(?:${bareAlternation(currentMedicationReading.notDrugFollowers)})`, "u");
const BARE_PENDING_CUE = new RegExp(bareAlternation(currentMedicationReading.pendingCues), "u");
/** 剂量或频次：说明这个药在按量服；化验单位（mmol、pmol、ng/L…）不算。 */
const BARE_DOSE_OR_FREQUENCY = /^[^，,。；;]{0,8}?(?:\d+(?:\.\d+)?\s*(?:mg|g|μg|ug|mcg|U|IU|片|粒|丸|袋|支|单位)(?![A-Za-z\/／])|每(?:日|天|晚)|(?:qd|bid|tid|qn|q\d{1,2}h)(?![a-z]))/iu;
/** 药名后面紧跟化验单位：是化验值不是在服的药。 */
const LAB_VALUE_AFTER_NAME = /^\s*[:：]?\s*\d+(?:\.\d+)?\s*(?:mU|pmol|nmol|mmol|ng|μIU|mIU|IU\/|U\/)/iu;
/** 讲体质的话（「吃滋补类中药会上火」）：说的是吃了会怎样，不是在吃。带「现/目前/长期…」的另算。 */
const MEDICATION_DISPOSITION = new RegExp(`(?:吃|服)(?![^，,。；;]{0,16}(?:后|时))[^，,。；;后时]{1,16}?(?:会|就会|容易|易)(?:${bareAlternation(currentMedicationReading.dispositionReactions)})`, "u");
/** 写明药吃完了（「1粒止痛药已吃完」）；「吃完饭」「吃完药后胃胀」说的不是这个。 */
const MEDICATION_FINISHED = /(?:(?:药|片|丸|粒|剂|支|瓶|盒)[^，,。；;]{0,6}(?:已经?)?(?:吃|服|用|打)|已经?(?:吃|服|用|打))(?:完|光)(?!饭|后|以后|药后)(?![^，,。；;]*(?:继续|再|仍))/u;
/** 静滴、泵入之后症状已缓解：那次处置已经做完，不是现在在用。 */
const PAST_INFUSION = new RegExp(`(?:${bareAlternation(currentMedicationReading.infusionWords)})[^，,。；;]{0,8}(?:后|治疗)[^，,。；;]{0,6}(?:${bareAlternation(currentMedicationReading.relievedWords)})`, "u");
/** 只是打算用（「建议加用X」「拟予X」），还没在用。 */
const MEDICATION_PLAN_ONLY = new RegExp(`^(?:医生|医师|患者)?(?:${bareAlternation(currentMedicationReading.planCues)})(?:予|给予|加用|改用|换用|服用|启用|口服|使用)`, "u");
const medicationPlanOnly = (clause: string) => MEDICATION_PLAN_ONLY.test(stripClinicalSectionLabel(clause)) && !CURRENT_MEDICATION_CUE.test(clause) && !ONGOING_MEDICATION_CUE.test(clause);
/** 这一小句说的不是正在用药：否认、讲体质、吃完了、过去用过。没读出这些的照旧当现用（宁可多认）。 */
export function medicationClauseNotCurrent(clause: string): boolean {
  if (MEDICATION_FINISHED.test(clause) || PAST_INFUSION.test(clause) || medicationPlanOnly(clause)) return true;
  if (MEDICATION_STOP_EVENT.test(clause) && !NEGATED_MEDICATION_STOP_EVENT.test(clause) && !CONDITIONAL_STOP.test(clause) &&
    !MEDICATION_CURRENT_TRANSITION_CUE.test(clause) && !MEDICATION_RESTART_CUE.test(clause)) return true;
  const useAt = clause.search(/服|用|吃|维持|治疗/u);
  if (useAt >= 0 && clinicalAssertionSubjectAt(clause, useAt) === "non_patient") return true;
  if (MEDICATION_DISPOSITION.test(clause) && !CURRENT_MEDICATION_CUE.test(clause)) return true;
  if (/(?:未|没有|不)(?:规律|按时|坚持)|(?:从未|未曾|没有|未)(?:忘记|漏|中断|间断|停)/u.test(clause)) return false;
  if (clinicalClausePolarity(clause) === "negative") return true;
  // 药名只出现在化验、检查项目里（「空腹胰岛素12.5mU/L」「胰岛素抵抗」「地高辛浓度测定」）。
  const mentioned = MEDICATION_NAMES.flatMap((name) => clause.includes(name) ? [clause.slice(clause.indexOf(name) + name.length)] : []);
  if (mentioned.length > 0 && mentioned.every((rest) => BARE_NOT_A_DRUG.test(rest) || LAB_VALUE_AFTER_NAME.test(rest))) return true;
  return (PAST_MEDICATION_CUE.test(clause) || /曾(?:经)?(?:服|吃)/u.test(clause) || /^(?:既往|以前|之前|过去)/u.test(stripClinicalSectionLabel(clause))) &&
    !CURRENT_MEDICATION_CUE.test(clause) && !ONGOING_MEDICATION_CUE.test(clause);
}

export type BareMedicationUse = { name: string; clause: string; given: boolean };
/** 一句话里，不靠给药动词读出的现用药。extraNames：服务端补充的西药通用名（不打进页面包）。 */
export function bareCurrentMedicationUses(text: string | null | undefined, extraNames: readonly string[] = []): BareMedicationUse[] {
  const source = String(text || "").normalize("NFKC");
  const names = [...new Set([...MEDICATION_NAMES, ...currentMedicationReading.classNames, ...extraNames])]
    .filter((name) => name.length >= 2).sort((a, b) => b.length - a.length);
  const out: BareMedicationUse[] = [];
  let stops: { active: ActiveMedicationEvent[]; removed: string[] } | undefined;
  /** 按时间顺序停掉了（「两者均已停用」「前者已停用」）而之后没再用上的药。 */
  const stoppedByEvents = (name: string) => {
    stops ??= medicationEventState(source);
    return stops.removed.some((item) => item.includes(name)) && !stops.active.some((item) => item.text.includes(name));
  };
  for (const sentence of source.split(/[。；;\n]+/u)) {
    let offset = 0;
    const parts = sentence.split(/[，,]/u);
    const relative = relativeOwnedClauses(parts);
    for (const [partIndex, clause] of parts.entries()) {
      const clauseStart = offset;
      offset += clause.length + 1;
      if (!clause || relative[partIndex] || /过敏|不良反应/u.test(clause)) continue;
      const hits: { name: string; at: number }[] = [];
      for (const name of names) {
        for (let at = clause.indexOf(name); at >= 0; at = clause.indexOf(name, at + name.length)) {
          if (!hits.some((hit) => at < hit.at + hit.name.length && hit.at < at + name.length)) hits.push({ name, at });
        }
      }
      if (hits.length === 0 || medicationClauseNotCurrent(clause)) continue;
      // 同一句后面不点药名的「现已停止」「遂停用」，说的就是前面这味（与在用药事件同一停药读法）。
      const later = sentence.slice(clauseStart + clause.length).split(/[，,]/u);
      const stopAt = later.findIndex((item) => MEDICATION_STOP_EVENT.test(item) && !NEGATED_MEDICATION_STOP_EVENT.test(item) && !names.some((name) => item.includes(name)));
      if (stopAt >= 0 && !later.slice(stopAt + 1).some((item) => MEDICATION_RESTART_CUE.test(item))) continue;
      // 年份、「几年前」起头的旧事（与在用药事件同一判据）。
      if (MEDICATION_HISTORY_ONLY_PREFIX.test(stripClinicalSectionLabel(clause)) && !MEDICATION_CURRENT_TRANSITION_CUE.test(clause) && !MEDICATION_CURRENT_CONTINUATION.test(sentence)) continue;
      for (const { name, at } of hits) {
        const lead = clause.slice(0, at);
        if (RECORDED_MEDICATION_NEGATION.test(lead) || BARE_PENDING_CUE.test(clause) || BARE_PLAN_CUE.test(lead) || STOP_VERB.test(lead)) continue;
        if (clinicalAssertionSubjectAt(sentence, clauseStart + at) === "non_patient") continue;
        // 「利伐沙班、阿司匹林抗栓」：同一小句里后面并列的药名与分隔词不算隔开线索。
        let rest = clause.slice(at + name.length);
        for (let again = true; again;) {
          again = false;
          const joined = rest.match(/^\s*(?:、|和|及|与|\+|\/)\s*/u);
          const next = joined ? names.find((other) => rest.startsWith(other, joined[0].length)) : undefined;
          if (joined && next) { rest = rest.slice(joined[0].length + next.length); again = true; }
        }
        if (BARE_NOT_A_DRUG.test(rest) || /^(?:过敏|类药物)?(?:史|试验)/u.test(rest) || LAB_VALUE_AFTER_NAME.test(rest)) continue;
        if (!BARE_PREFIX_CUE.test(lead) && !BARE_SUFFIX_CUE.test(rest) && !BARE_DOSE_OR_FREQUENCY.test(rest)) continue;
        if (clinicalEventTemporalScopeAt(clause, at, name.length) !== "current" &&
          !CURRENT_MEDICATION_CUE.test(clause) && !ONGOING_MEDICATION_CUE.test(clause)) continue;
        if (medicationStopped(source, name) || medicationStoppedInNextSentence(source, name) || stoppedByEvents(name)) continue;
        // 连剂型一起记（「二甲双胍片」），与按给药动词取到的写法一致，不重复列两遍。
        const form = MEDICATION_DOSAGE_FORM_SUFFIXES.find((suffix) => clause.startsWith(suffix, at + name.length));
        out.push({ name: name + (form || ""), clause: clause.trim(), given: /予|给与|给予|接受/u.test(lead) });
      }
    }
  }
  return out;
}

function medicationEventState(value: string | null | undefined): { active: ActiveMedicationEvent[]; removed: string[] } {
  const normalized = value
    ? normalizedClinicalText(value).replace(new RegExp(`后\\s*(?=${MEDICATION_RESTART_CUE.source})`, "g"), "，")
    : "";
  const removed: string[] = [];
  if (!normalized) return { active: [], removed };
  const activeEvents: ActiveMedicationEvent[] = [];
  let scopedEvents: ActiveMedicationEvent[] = [];
  let listContinuation = false;
  const upsert = (text: string): ActiveMedicationEvent | undefined => {
    const identity = medicationEventIdentity(text);
    if (!identity) return undefined;
    const existing = activeEvents.findIndex((event) => sameMedicationIdentity(event.identity, identity));
    if (existing >= 0) activeEvents.splice(existing, 1);
    const event = { identity, text };
    activeEvents.push(event);
    return event;
  };
  const removeScoped = (events: ActiveMedicationEvent[]) => {
    for (const event of events) {
      for (let index = activeEvents.length - 1; index >= 0; index -= 1) {
        if (sameMedicationIdentity(activeEvents[index].identity, event.identity)) removed.push(...activeEvents.splice(index, 1).map((item) => item.text));
      }
    }
  };
  for (const sentence of normalized.split(/[。；;\n]+/).map((item) => item.trim()).filter(Boolean)) {
    const sentenceKeepsHistoricalMedicationCurrent = MEDICATION_CURRENT_CONTINUATION.test(sentence);
    let lastStoppedEvent: ActiveMedicationEvent | undefined;
    const sentenceHasScopedEvent = /(?:前者|后者|两者|二者|均|都|全部|上述(?:药物|用药)?)[^。；;\n]{0,10}(?:停用|停服|停药|服用|口服|使用)/.test(sentence);
    // Keep the Chinese list delimiter inside a clause so "否认A、B" retains one negation scope.
    const sentenceParts = sentence.split(/[，,]+/).map((item) => item.trim()).filter(Boolean);
    const relativeParts = relativeOwnedClauses(sentenceParts);
    for (const rawClause of sentenceParts.filter((_, index) => !relativeParts[index])) {
      const clause = rawClause.replace(DISCOURSE_PREFIX, "").trim();
      if (medicationContinuationOnly(clause)) {
        const previous = activeEvents.at(-1);
        if (previous) previous.text += `，${clause}`;
        continue;
      }

      const negatedStop = clause.match(NEGATED_MEDICATION_STOP_EVENT);
      if (negatedStop) {
        const refersToAll = MEDICATION_ALL_REFERENT.test(clause);
        const refersToLast = MEDICATION_LAST_REFERENT.test(clause);
        const refersToFirst = MEDICATION_FIRST_REFERENT.test(clause);
        const referred = refersToAll
          ? scopedEvents
          : refersToLast
            ? scopedEvents.slice(-1)
            : refersToFirst
              ? scopedEvents.slice(0, 1)
              : [];
        if (referred.length > 0) {
          for (const event of referred) upsert(event.text);
          continue;
        }
        const residual = clause.replace(negatedStop[0], "").replace(/^(?:从|至今|迄今|暂时|一直)\s*/, "").replace(/过\s*$/, "").trim();
        if (!medicationEventIdentity(residual)) continue;
        const activeClause = clause.replace(negatedStop[0], "仍在服用");
        const event = upsert(activeClause.replace(/^(?:从|暂时)\s*/, ""));
        if (event) scopedEvents = [event];
        continue;
      }

      const stop = clause.match(MEDICATION_STOP_EVENT);
      if (stop) {
        const refersToAll = MEDICATION_ALL_REFERENT.test(clause);
        const refersToLast = MEDICATION_LAST_REFERENT.test(clause);
        const refersToFirst = MEDICATION_FIRST_REFERENT.test(clause);
        const referred = refersToAll
          ? scopedEvents
          : refersToLast
            ? scopedEvents.slice(-1)
            : refersToFirst
              ? scopedEvents.slice(0, 1)
              : [];
        if (referred.length > 0) {
          removeScoped(referred);
          continue;
        }
        const residual = clause
        .replace(stop[0], "")
        .replace(/(?:\d+|[一二两三四五六七八九十半]+)\s*(?:天|日|周|月|年)前/g, "")
        // 停用的时长与「自行/擅自」不是药名：「阿司匹林，已停用半年」「利伐沙班，近一周自行停用」此前把「半年」「近一周自行」
        // 当成被停的药，前一味仍算在用（2026-10-27 C098：自行停用一周的利伐沙班被当成当前抗凝）。
        .replace(/(?:近|约|已经?|有)?(?:\d+|[一二两三四五六七八九十半几]+)\s*(?:个)?\s*(?:天|日|周|星期|月|年)(?:余|多)?(?:来|以来)?/g, "")
        .replace(/(?:自行|擅自|自己|患者)/g, "")
        .replace(/后\s*$/, "")
        .replace(/^(?:此前|之前|当时|现时|目前|当前|现在|后来|之后|随后|后|药物|用药)?\s*/, "")
        .replace(/了\s*$/, "")
        .trim();
        const stoppedIdentity = medicationEventIdentity(residual.replace(/^(?:前者|后者|第一种|第二种|前一种|后一种|两者|二者|均|都|全部)\s*/, ""));
        if (stoppedIdentity) {
          removeScoped([{ identity: stoppedIdentity, text: residual }]);
        } else {
          lastStoppedEvent = activeEvents.pop();
          if (lastStoppedEvent) removed.push(lastStoppedEvent.text);
        }
        continue;
      }

      // 「长期服用阿司匹林，停用1周后再次服用」：没写药名的停用拿掉了前一味，同一句里随后的「再次服用」把它接回来。
      if (lastStoppedEvent && MEDICATION_RESTART_CUE.test(clause) && !medicationEventIdentity(clause.replace(MEDICATION_RESTART_CUE, "").trim())) {
        upsert(`${lastStoppedEvent.text}，${clause}`);
        lastStoppedEvent = undefined;
        continue;
      }

      // 讲体质的话、写明吃完了的那一小句不是在用药（第一一四轮）。
      if (MEDICATION_FINISHED.test(clause) || medicationPlanOnly(clause) || (MEDICATION_DISPOSITION.test(clause) && !CURRENT_MEDICATION_CUE.test(clause))) continue;
      if (clinicalClausePolarity(clause) !== "affirmed" || shortMedicationNegation(clause)) continue;
      if (
        MEDICATION_HISTORY_ONLY_PREFIX.test(clause) &&
        !MEDICATION_CURRENT_TRANSITION_CUE.test(clause) &&
        !sentenceKeepsHistoricalMedicationCurrent
      ) continue;

      const normalizedClause = clause.replace(/^(?:今日|今天)\s*(?=(?:重新(?:启用|服用)|再次(?:启用|服用)|新启用|新开|启用|加用|改用|恢复服用|开始(?:服用|口服|使用)))/, "");
      const declaresList = MEDICATION_LIST_DECLARATION.test(normalizedClause);
      const clauseHasActiveCue = MEDICATION_ACTIVE_CUE.test(normalizedClause) || MEDICATION_CURRENT_TRANSITION_CUE.test(normalizedClause);
      const allowBareMedication = declaresList || listContinuation || sentenceHasScopedEvent || clauseHasActiveCue;
      if (MEDICATION_REPLACEMENT_EVENT.test(normalizedClause)) {
        const previous = activeEvents.at(-1);
        if (previous) removeScoped([previous]);
      }
      const clauseEvents: ActiveMedicationEvent[] = [];
      for (const part of splitMedicationClauseItems(normalizedClause)) {
        const identity = medicationEventIdentity(part);
        if (!identity || !allowBareMedication && !MEDICATION_ACTIVE_CUE.test(part) && !/\d+(?:\.\d+)?\s*(?:mg|g|毫克|克|片|粒|丸|袋|支|IU|U|单位)/i.test(part)) continue;
        const event = upsert(part);
        if (event) clauseEvents.push(event);
      }
      if (clauseEvents.length > 0) scopedEvents = [...scopedEvents, ...clauseEvents];
      listContinuation = declaresList || (listContinuation && clauseEvents.length > 0);
    }
  }
  return { active: activeEvents, removed };
}

export function affirmedCurrentMedicationText(value: string | null | undefined): string | undefined {
  const normalized = value ? normalizedClinicalText(value) : "";
  if (!normalized) return undefined;
  const { active } = medicationEventState(normalized);
  for (const use of bareCurrentMedicationUses(normalized)) {
    if (active.some((event) => event.text.includes(use.name))) continue;
    active.push({ identity: canonicalMedicationIdentity(use.name), text: use.clause });
  }
  const unique = [...new Map(active.filter((event) => !MEDICATION_FINISHED.test(event.text) &&
    !(MEDICATION_DISPOSITION.test(event.text) && !CURRENT_MEDICATION_CUE.test(event.text))).map((event) => [event.identity, event.text])).values()];
  return unique.length > 0 ? unique.join("；") : undefined;
}

/** 并列第一项里可能被后面各项共用的谓语：否定词与「在/为/属/见/有」（m03-patient-claim-check 删并列项时用）。 */
const LIST_HEAD_PREDICATE = /不在|不|无|未|没|非|在|为|属|见|有/u;
export function carriesListPredicate(item: string): boolean {
  return LIST_HEAD_PREDICATE.test(item);
}

/**
 * 病历写着本次月经逾期未至（闭集写法）：「末次月经…至今未至/未来/未潮」「月经推迟/延迟/逾期N天」「停经N天/周/个月」。
 * 「停经N年」「已停经」「绝经」不算（那是绝经）；否认的不算。
 */
// 第四十六轮补「本次月经未按时来潮」这类写法（new45-n17：备孕、末次月经逾期，被写成「备孕期间服药，如月经逾期请先验孕」）。
// 2026-12-23 补妇科病历的正名写法「月经停闭2月」「经闭3月」「闭经2个月」与「月经…至今未潮」（真实流量，36 岁停闭 2 月、没有验孕，方为膈下逐瘀汤）。
const CURRENT_MENSES_OVERDUE = /(?:月经停闭|经水停闭|经闭|闭经)(?:约|已|近)?(?:\d+|[一二两三四五六七八九十半]+)\+?\s*(?:余)?(?:天|日|周|个?月)|月经[^。；;\n]{0,30}(?:至今|迄今)(?:仍|尚)?(?:未至|未来|未潮|未行)|末次月经[^。；;\n]{0,24}(?:至今|迄今|现|目前)(?:仍|尚)?(?:未至|未来|未潮|未行|未转|没来)|(?:本次|这次|此次|本月)?月经(?:未按时|未如期|迟迟未|至今未|过期未)(?:来潮|来|至|行|潮)|月经(?:推迟|延迟|延后|逾期|过期)(?:约)?(?:\d+|[一二两三四五六七八九十]+)?(?:天|日|周|个?月)?(?:未至|未来|未行)?|停经(?:约)?(?:\d+|[一二两三四五六七八九十]+)(?:天|日|周|个月|月)(?!余年)/u;
export function currentMensesOverdue(text: string): boolean {
  return affirmedClinicalSourceClauses(text).some((clause) => CURRENT_MENSES_OVERDUE.test(clause) && !/绝经|(?:停经|停闭|经闭|闭经)\s*(?:约|已|近)?(?:\d+|[一二两三四五六七八九十]+)\s*(?:余)?年|已停经/u.test(clause));
}

/**
 * 回指式鉴别尾句（m03-patient-claim-check 删掉被指的分句后，用它认出没有所指的尾句）：整条分句只有
 * 「（故/因此/所以）（与/同/和）二者/两者/上述各病 …区分/鉴别」。2026-10-19 X-C-0159：「…属产后小便淋痛；故与二者相区分。」
 */
export const ORPHAN_ANAPHORIC_TAIL = /^(?:故|因此|所以|从而|遂)?(?:与|同|和)?(?:二者|两者|此二者|上述各?病|以上各?病)[^，,；;。]{0,6}(?:区分|鉴别|区别)$/u;


/**
 * 病历里记录的药物过敏（2026-10-24 甲方 100 例 C099：过敏史栏写「无」，同时写着阿莫西林后全身荨麻疹；患者要求开消炎药，
 * 注意事项一句没提）。逐小句找「药名 + 用后/过敏 + 过敏反应」，返回病历原文里的那一小段（去掉栏目说明），供注意事项点名。
 * 小句里先出现否定或「不详/未知」的不算；不是药（猫毛、花粉、尘螨、食物）不算——要有给药动词或西药、剂型构词。
 */
const DRUG_ALLERGY_REACTION = "(?:荨麻疹|皮疹|红斑|瘙痒|过敏|喘息|哮喘发作|喉头水肿|血管性水肿|休克|呼吸困难|面唇肿胀)";
const DRUG_NAME_FORM = "[\\u4e00-\\u9fa5]{0,6}?(?:西林|霉素|沙星|头孢[\\u4e00-\\u9fa5]{0,4}|洛芬|匹林|磺胺[\\u4e00-\\u9fa5]{0,3}|普利|沙坦|他汀|硝唑|康唑|卡因|青霉素|造影剂|疫苗|胰岛素)";
// 三种写法：药名后（曾）出现过敏反应 / 药名诱发、引起、致过敏反应；对药名过敏、药名过敏；用、服、注射某药后出现过敏反应或「药物过敏」。
const DRUG_ALLERGY_FORMS = [
  new RegExp(`${DRUG_NAME_FORM}(?:后|诱发|引起|致|导致)[^，,。；;]{0,10}?${DRUG_ALLERGY_REACTION}`, "u"),
  new RegExp(`对?${DRUG_NAME_FORM}(?:类)?(?:药物)?过敏(?!史不详|史未知|不详|未知)`, "u"),
  new RegExp(`(?:服用|使用|口服|注射|输注|输液|(?<![食饮享])用)[^，,。；;]{1,10}(?:后|时)[^，,。；;]{0,8}?${DRUG_ALLERGY_REACTION}|药物过敏(?!史不详|史未知|不详)`, "u"),
];
/**
 * 过敏原文里的药名（「阿司匹林诱发喘息」→ 阿司匹林）：注意事项是否已写到这条过敏，看有没有点到药名，不只看「过敏」二字
 *（2026-10-24 C070：模型写「您有阿司匹林诱发喘息史，请勿再用该药及同类药物」没有「过敏」二字，规则又补了一句同样的话）。
 */
export function drugNamesInAllergyPhrases(phrases: readonly string[]): string[] {
  const form = new RegExp(DRUG_NAME_FORM, "u");
  return Array.from(new Set(phrases.map((phrase) => phrase.match(form)?.[0] || "").filter((name) => name.length >= 2)));
}

export function recordedDrugAllergyPhrases(text: string | null | undefined): string[] {
  const phrases: string[] = [];
  for (const clause of String(text || "").normalize("NFKC").split(/[。；;\n]+/u)) {
    for (const part of clause.split(/(?:但|然而|不过)/u)) {
      const cleaned = part.replace(/^[^，,：:]{0,8}[：:]/u, "").replace(/^[^，,：:]*?(?:注明|记载|记录|写明|提示|显示)/u, "").replace(/^[，,：:\s]+/u, "").trim();
      const match = DRUG_ALLERGY_FORMS.map((form) => cleaned.match(form)).find(Boolean);
      if (!match) continue;
      // 小句里在命中处之前有否定或「不详/未知」：「否认药物过敏」「无青霉素过敏」「青霉素过敏史不详」不算。
      if (/(?:否认|无|未发现|未见|没有|不详|未知|尚未)/u.test(cleaned.slice(0, match.index ?? 0)) || /^(?:否认|无|未发现|没有)/u.test(cleaned)) continue;
      // 表单式「药物过敏史：无」「药物过敏史无」：否定写在命中处后面。前面多一层栏名（「过敏史：药物过敏史：无」）时，上面去栏名去不到它（第一一四轮）。
      if (/^史?\s*[：:]?\s*(?:无|否认|没有|暂无|未见|未诉|不详|未知)/u.test(cleaned.slice((match.index ?? 0) + match[0].length))) continue;
      const phrase = cleaned; // Keep a complete evidence clause; never cut a drug/reaction mid-word.
      if (!phrases.includes(phrase)) phrases.push(phrase);
    }
  }
  return phrases.slice(0, 2);
}

/**
 * 病历写着这味药没有吃（「婆婆建议吃点止咳糖浆，患者担心影响胎儿未服」，第四十六轮 new45-n18）：药名所在那一句里，药名之后有「未服/未用/没吃/没服/没有服用」。
 * 构词式闭集；只用于「正在服用的药」一条不列它。
 */
export function medicationNotTaken(text: string, name: string): boolean {
  if (!name) return false;
  return String(text || "").normalize("NFKC").split(/[。；;\n]+/u).some((sentence) => {
    const at = sentence.indexOf(name);
    return at >= 0 && /(?:未服|未用|未吃|没吃|没服|没有(?:服|吃|用))/u.test(sentence.slice(at + name.length));
  });
}

/** 用药仍在继续的写法（「至今」「仍在服」「继续口服」「目前仍」）：句里写了这类话，前面的停药/疗程结束不作数（required-precautions 的已提及用药）。 */
export const MEDICATION_STILL_TAKING = /至今|仍在|仍服|继续(?:服用|口服|使用)|目前仍/u;
