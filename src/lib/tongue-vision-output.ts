/**
 * 舌象识别输出的格式兜底（第七十二轮）。
 *
 * 舌象提示词要求模型只输出 `<!-- DIAGNOSIS_JSON_START -->…<!-- DIAGNOSIS_JSON_END -->` 包着的 JSON，
 * 调用方（页面与接口）按这对标记取结果。deepseek-flash 实测 54 张里有 1 张把同样的 JSON 包在
 * ```json 代码块里、没写标记，调用方会当成「没有识别结果」。这里只做格式补齐：
 *  - 已有标记：原样返回；
 *  - 没有标记、能解析出带 tongue 或 tongueDx 的 JSON 对象：补上标记；
 *  - 其余：原样返回（不猜内容，调用方照旧按无结果处理）。
 * 不改 JSON 里的任何字段。
 */
const SENTINEL_START = "<!-- DIAGNOSIS_JSON_START -->";
const SENTINEL_END = "<!-- DIAGNOSIS_JSON_END -->";

export function normalizeTongueVisionContent(content: string): string {
  if (content.includes(SENTINEL_START) && content.includes(SENTINEL_END)) return content;
  const fenced = content.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = (fenced ? fenced[1] : content).trim();
  const first = body.indexOf("{");
  const last = body.lastIndexOf("}");
  if (first < 0 || last <= first) return content;
  let parsed: unknown;
  try {
    parsed = JSON.parse(body.slice(first, last + 1));
  } catch {
    return content;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return content;
  const record = parsed as Record<string, unknown>;
  if (!("tongue" in record) && !("tongueDx" in record)) return content;
  return `${SENTINEL_START}\n${JSON.stringify(record, null, 2)}\n${SENTINEL_END}`;
}
