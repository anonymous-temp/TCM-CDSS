/**
 * 开方尾段预发的记账（第一一五轮）：每类请求预发过哪几份、真正执行时用的那一份在不在里面。
 * 只在一次开方的流里用；比的是发给模型的用户消息原文，汇总只有份数与是否命中，不含任何病例内容。
 */
type Task = "review" | "functions" | "topUp";

/** 通读与功效请求读的只有方药部分（辨证结论每次相同）：方药逐字相同时，两类请求必然相同。 */
function formulaPart(content: string): string | undefined {
  const start = content.lastIndexOf("<!-- DIAGNOSIS_JSON_START -->");
  const end = content.indexOf("<!-- DIAGNOSIS_JSON_END -->", start);
  if (start < 0 || end < start) return undefined;
  try {
    const { formula } = JSON.parse(content.slice(start + "<!-- DIAGNOSIS_JSON_START -->".length, end)) as { formula?: unknown };
    return formula ? JSON.stringify(formula) : undefined;
  } catch { return undefined; }
}

export function createM04TailWarmLedger() {
  const warmed: Record<Task, Set<string>> = { review: new Set(), functions: new Set(), topUp: new Set() };
  const hit: Partial<Record<Task, boolean>> = {};
  const executed: Partial<Record<Task, string>> = {};
  const formulas = new Set<string>();
  return {
    /** 这份内容的方药部分是不是第一次见；读不出方药时按第一次处理（照常预发）。 */
    firstSeen(content: string): boolean {
      const formula = formulaPart(content);
      if (!formula) return true;
      if (formulas.has(formula)) return false;
      formulas.add(formula);
      return true;
    },
    /** 真正执行已经发过的那一份，预热随后才轮到时不算预发（两处并入同一次请求）。 */
    sent(task: Task, message: string): void { if (executed[task] !== message) warmed[task].add(message); },
    used(task: Task, message: string): void { executed[task] ??= message; hit[task] = warmed[task].has(message); },
    /** sent＝预发的不同请求份数，hit＝真正用的那一份预发过没有（没执行到这一步时为 null）；白发份数 = sent − (hit ? 1 : 0)。 */
    summary() {
      const row = (task: Task) => ({ sent: warmed[task].size, hit: hit[task] ?? null });
      // 多数处方不走最终补写：没预发也没真正补写时不列这一项。预发了却没用上（复核或逐条筛改了行数）记为 hit null。
      return { review: row("review"), functions: row("functions"), ...(warmed.topUp.size || hit.topUp !== undefined ? { topUp: row("topUp") } : {}) };
    },
  };
}
