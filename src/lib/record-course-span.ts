/**
 * 病历里的病程写法（「3月」「半月」「2月余」「数年」）读成天数区间。只读文字，不引用安全闸门：
 * diagnosis-safety（胸痛病程分层）与 western-record-course（西医病程阈值）读同一份（2026-12-15 第一〇四轮从 western-record-course 原样迁出）。
 */
import certaintyPolicy from "../data/western-certainty-policy.source.json" with { type: "json" };
const COURSE_SPAN = new RegExp(certaintyPolicy.courseRules.spanPattern, "gu");
const COURSE_UNIT_DAYS: Record<string, number> = certaintyPolicy.courseRules.unitDays;
const CHINESE_DIGITS: Record<string, number> = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };

function courseNumber(token: string): number | undefined {
  if (/^\d+(?:\.\d+)?$/u.test(token)) return Number(token);
  if (CHINESE_DIGITS[token]) return CHINESE_DIGITS[token];
  const tens = token.match(/^([一二两三四五六七八九])?十([一二三四五六七八九])?$/u);
  if (tens) return (tens[1] ? CHINESE_DIGITS[tens[1]] : 1) * 10 + (tens[2] ? CHINESE_DIGITS[tens[2]] : 0);
  return undefined;
}

/**
 * upperExclusive：「2月余」「10余天」「3个多月」是「满 N、不到 N+1」——上界本身取不到（2026-10-29 甲方「失眠…2月余」：上界 90 天
 * 与慢性失眠障碍的 90 天门槛相等，按「上界 < 门槛」判成够不上未满，交付了「慢性失眠障碍」）。确数（「3个月」）上界就是它本身。
 */
export type CourseSpan = { lower: number; upper: number; upperExclusive: boolean; index: number; length: number };

export function courseSpans(text: string): CourseSpan[] {
  const spans: CourseSpan[] = [];
  for (const match of text.normalize("NFKC").matchAll(COURSE_SPAN)) {
    const [whole, amount, before, , middle, unit, after] = match;
    const days = COURSE_UNIT_DAYS[unit];
    if (!days) continue;
    // 「每3天1次」「3天一行」是频次，不是病程。
    const tail = text.normalize("NFKC").slice((match.index || 0) + whole.length, (match.index || 0) + whole.length + 2);
    if (/^(?:1|一)次|^一行/u.test(tail)) continue;
    const approx = Boolean(before || middle || after);
    let lower: number;
    let upper: number;
    if (amount === "半") {
      lower = upper = 0.5 * days;
    } else if (amount === "数" || amount === "几" || amount === "多") {
      // 「多年」「多月」与「数年」同读（第七十轮：「失眠多年」读不出病程，依据写成「病程未满3个月」）。
      lower = 2 * days;
      upper = 9 * days;
    } else {
      const value = courseNumber(amount);
      if (value == null || value <= 0) continue;
      lower = value * days;
      upper = approx ? (value >= 10 && value % 10 === 0 ? value + 10 : value + 1) * days : lower;
    }
    spans.push({ lower, upper, upperExclusive: approx && amount !== "半" && amount !== "数" && amount !== "几" && amount !== "多", index: match.index || 0, length: whole.length });
  }
  return spans;
}


const SPAN_LOOKS_FORWARD = new RegExp(certaintyPolicy.courseRules.spanLooksForward, "u");
const GENERIC_COURSE_WORDS = new RegExp(certaintyPolicy.courseRules.genericCourseWords, "gu");

/** 一处病程说的是哪件事：「咽痛2天」看前面，「10天前出现手部疼痛」「近半年月经量多」连后面一起看；只取到相邻的另一处病程或句末。 */
function courseFacts(text: string, spans: readonly CourseSpan[], at: number): Set<string> {
  const span = spans[at];
  const end = span.index + span.length;
  const sentenceStart = Math.max(...["。", "；", ";", "\n"].map((mark) => text.lastIndexOf(mark, span.index - 1))) + 1;
  const stops = ["。", "；", ";", "\n"].map((mark) => text.indexOf(mark, end)).filter((index) => index >= 0);
  const before = text.slice(Math.max(sentenceStart, at > 0 ? spans[at - 1].index + spans[at - 1].length : 0), span.index);
  const after = text.slice(end, Math.min(text.length, ...stops, at + 1 < spans.length ? spans[at + 1].index : text.length));
  const grams = (value: string) => new Set((value.replace(GENERIC_COURSE_WORDS, "，").match(/[\u4e00-\u9fff]{2,}/gu) || []).flatMap((run) => Array.from({ length: run.length - 1 }, (_, index) => run.slice(index, index + 2))));
  if (SPAN_LOOKS_FORWARD.test(after) || /近$/u.test(before)) return new Set([...grams(before.slice(before.search(/[^，,]*$/u))), ...grams(after)]);
  const facts = grams(before);
  return facts.size > 0 ? facts : grams(after);
}

/**
 * 成句里的病程有没有安错地方：病历里没有这个时长，或成句说的这件事在病历里是另一个时长（「近半年月经量多，头晕乏力4月」写成「月经量多4月」）。
 * 换了说法、病历里对不上字的不算错。
 */
export function misplacedCourse(sentence: string, recordText: string, allowed: string): boolean {
  const [said, source, limits] = [sentence, recordText, allowed].map((value) => value.normalize("NFKC"));
  const same = (left: CourseSpan, right: CourseSpan) => left.lower <= right.upper && right.lower <= left.upper;
  const recorded = courseSpans(source);
  const thresholds = courseSpans(limits);
  const spans = courseSpans(said);
  return spans.some((span, at) => {
    if (thresholds.some((limit) => same(limit, span))) return false;
    if (!recorded.some((item) => same(item, span))) return true;
    const facts = courseFacts(said, spans, at);
    const shared = (index: number) => [...courseFacts(source, recorded, index)].some((gram) => facts.has(gram));
    return !recorded.some((item, index) => same(item, span) && shared(index)) && recorded.some((item, index) => !same(item, span) && shared(index));
  });
}
