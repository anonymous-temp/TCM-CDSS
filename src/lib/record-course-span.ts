/**
 * 病历里的病程写法（「3月」「半月」「2月余」「数年」）读成天数区间。只读文字，不引用安全闸门：
 * diagnosis-safety（胸痛病程分层）与 western-record-course（西医病程阈值）读同一份（2026-12-15 第一〇四轮从 western-record-course 原样迁出）。
 */
import certaintyPolicy from "../data/western-certainty-policy.source.json";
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

