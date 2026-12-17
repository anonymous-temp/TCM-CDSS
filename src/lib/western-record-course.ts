import certaintyPolicy from "../data/western-certainty-policy.source.json" with { type: "json" };
import { SERVER_LABELED_GROUNDING_LINE } from "./diagnosis-safety";
import { courseSpans } from "./record-course-span";
export { courseSpans } from "./record-course-span";
/** 病历主诉那一行：带「主诉」标签的行，否则第一行（甲方传参形状里第一行就是主诉）；太长的不是主诉。 */
/** 主诉末尾的病程（「3月」「1月余」「XXX天」）：甲方模板里病程常写成 XXX。 */
export function withoutTrailingCourse(text: string): string {
  return text.replace(new RegExp(certaintyPolicy.courseRules.trailingPattern, "iu"), "");
}

export function chiefComplaintLine(recordText: string): string {
  const lines = recordText.split(/\n+/u).map((line) => line.trim()).filter(Boolean);
  const labelled = lines.find((line) => /^主诉\s*[:：]/u.test(line));
  const line = labelled ? labelled.replace(/^主诉\s*[:：]\s*/u, "") : lines.find((line) => !SERVER_LABELED_GROUNDING_LINE.test(line)) || "";
  return line.length <= 60 ? line : "";
}

export function recordCourseDays(recordText: string, nonCoursePrefix?: RegExp, presentIllness?: unknown): { lower: number; upper: number; upperExclusive: boolean } | undefined {
  const chief = chiefComplaintLine(recordText);
  // 交付文字核对可排除「孕20周」这类上下文时长；默认调用保持既有判据。
  const eligible = (text: string) => courseSpans(text).filter((span) => !nonCoursePrefix?.test(text.slice(0, span.index)));
  let spans = eligible(chief);
  // 主诉留了占位、但本次现病史有明确病程时，用同一数值读法；不从既往史或用药史补时长。
  if (spans.length === 0 && typeof presentIllness === "string") spans = eligible(presentIllness);
  if (spans.length === 0) return undefined;
  const upper = Math.max(...spans.map((span) => span.upper));
  return {
    lower: Math.max(...spans.map((span) => span.lower)),
    upper,
    upperExclusive: spans.filter((span) => span.upper === upper).every((span) => span.upperExclusive),
  };
}

/** 病程确定够不上门槛（天）：上界取不到时等于门槛也算够不上。 */
export function recordCourseBelowThreshold(course: { upper: number; upperExclusive: boolean }, thresholdDays: number): boolean {
  return course.upperExclusive ? course.upper <= thresholdDays : course.upper < thresholdDays;
}

