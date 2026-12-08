export interface DelimitedClause {
  body: string;
  delimiter: string;
}

/**
 * Collapse duplicate or conflicting trailing punctuation and close dangling
 * clause separators (`；`, `，`, `、`, `;`, `,`, `：`, `:`) with a Chinese period `。`.
 */
export function closeDanglingTerminalPunctuation(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return "";
  const collapsed = trimmed
    .replace(/。+[；;，,、：:]+$/g, "。")
    .replace(/[；;，,、：:]+\s*[。]+$/g, "。")
    .replace(/[。]{2,}$/g, "。")
    .replace(/[；;，,、：:]{2,}$/g, "；");
  return /[；;，,、：:]$/.test(collapsed)
    ? collapsed.replace(/[；;，,、：:]+$/g, "。")
    : collapsed;
}

/**
 * Split prose into clauses while preserving each clause's original trailing
 * delimiter so callers can filter individual clauses without losing punctuation.
 */
export function splitDelimitedClauses(
  text: string,
  delimiterPattern = /([，,；;。：:])/g,
): DelimitedClause[] {
  const tokens = text.split(delimiterPattern);
  const out: DelimitedClause[] = [];
  for (let i = 0; i < tokens.length; i += 2) {
    const body = (tokens[i] ?? "").trim();
    const delimiter = tokens[i + 1] ?? "";
    if (!body && !delimiter) continue;
    out.push({ body, delimiter });
  }
  return out;
}

/**
 * Re-join surviving delimited clauses, transferring any terminal `。` if the
 * last surviving clause ended with a non-final separator or dropped a period,
 * and closing dangling terminal punctuation.
 */
export function joinDelimitedClauses(
  clauses: readonly DelimitedClause[],
  hadTerminalPeriod = false,
): string {
  const kept = clauses.filter((clause) => clause.body.length > 0);
  if (kept.length === 0) return "";
  const joined = kept
    .map((clause, index) => {
      if (index < kept.length - 1) {
        return `${clause.body}${clause.delimiter || "，"}`;
      }
      if (hadTerminalPeriod && clause.delimiter !== "。" && clause.delimiter !== "！" && clause.delimiter !== "？") {
        return `${clause.body}。`;
      }
      return `${clause.body}${clause.delimiter}`;
    })
    .join("");
  return closeDanglingTerminalPunctuation(joined);
}
