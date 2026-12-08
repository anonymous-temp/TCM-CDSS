/**
 * Shared pure-syntax JSON extraction, sanitization, and PII-safe structural diagnostics for model outputs.
 * Strictly transforms deterministic syntax/delimiter mistakes only — never guesses truncated string interiors,
 * clinical facts, herb names, doses, or safety judgements.
 */

export type ModelJsonSanitizeResult =
  | { ok: true; value: unknown; text: string; repairs: string[] }
  | { ok: false; errorMessage: string; errorOffset?: number; skeleton: string };

/**
 * Some Chinese models occasionally use a typographic quote for a JSON delimiter while keeping
 * the rest of the object valid. Canonicalize only quotes whose surrounding token position proves
 * that they open or close a JSON key/value. Curly quotes used inside clinical prose remain intact.
 */
export function normalizeJsonDelimiterQuotes(value: string, opts?: { pairedOnly?: boolean }): string {
  const chars = [...value];
  let inString = false;
  // pairedOnly：只有用弯引号开头的字符串才可能用弯引号收尾，直引号开头的字符串里弯引号是正文
  //（「服药期间忌食“生冷”,“油腻”」：不分开头的写法见到 ”, 就当作字符串结束，一条注意事项被拆成两条——第七十八轮 P2-F5）。
  // r1100 新接入本函数的两处（sanitizeAndParseModelJson、parseWithExtraTrailingClosers）用 pairedOnly；
  // M03/M04 定稿修复（diagnosis-structured-repair，自 2026-08 起）沿用不分开头的旧口径：「…养血安神”}」这类
  // 直引号开头、弯引号收尾的输出一直按可修复处理（test:stream-safety 钉着），那里整段还要过 schema 与阶段校验。
  const pairedOnly = opts?.pairedOnly === true;
  let openedByCurly = false;
  let escaped = false;
  const previousNonWhitespace = (index: number) => {
    for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
      if (!/\s/.test(chars[cursor])) return chars[cursor];
    }
    return "";
  };
  const nextNonWhitespace = (index: number) => {
    for (let cursor = index + 1; cursor < chars.length; cursor += 1) {
      if (!/\s/.test(chars[cursor])) return chars[cursor];
    }
    return "";
  };
  for (let index = 0; index < chars.length; index += 1) {
    const char = chars[index];
    if (inString) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (char === "\\") {
        escaped = true;
        continue;
      }
      if (char === '"') {
        inString = false;
        continue;
      }
      if ((openedByCurly || !pairedOnly) && char === "”" && /[:,}\]]/.test(nextNonWhitespace(index))) {
        chars[index] = '"';
        inString = false;
      }
      continue;
    }
    if (char === '"') {
      inString = true;
      openedByCurly = false;
      continue;
    }
    if ((char === "“" || char === "”") && /^(?:|[\[{,:])$/.test(previousNonWhitespace(index))) {
      chars[index] = '"';
      inString = true;
      openedByCurly = true;
    }
  }
  return chars.join("");
}

function stripMarkdownFenceAndProseEdges(raw: string): { text: string; repairs: string[] } {
  const repairs: string[] = [];
  let text = raw.replace(/^\uFEFF/, "").trim();
  const fenceMatch = text.match(/^```(?:json|JSON)?\s*([\s\S]*?)\s*```$/);
  if (fenceMatch) {
    text = fenceMatch[1].trim();
    repairs.push("markdown_fence");
  }
  if (!text.startsWith("{") && !text.startsWith("[")) {
    const firstObj = text.indexOf("{");
    const firstArr = text.indexOf("[");
    const first = firstObj === -1 ? firstArr : firstArr === -1 ? firstObj : Math.min(firstObj, firstArr);
    if (first > 0) {
      const prefix = text.slice(0, first);
      // Only strip leading prose when it has no structural JSON tokens or unmatched quotes.
      if (!/[{}\[\]":]/.test(prefix)) {
        text = text.slice(first).trim();
        repairs.push("leading_prose");
      }
    }
  }
  if (text.startsWith("{") || text.startsWith("[")) {
    const expectedClose = text.startsWith("{") ? "}" : "]";
    const lastClose = text.lastIndexOf(expectedClose);
    if (lastClose >= 0 && lastClose < text.length - 1) {
      const suffix = text.slice(lastClose + 1);
      if (!/[{}\[\]":]/.test(suffix)) {
        text = text.slice(0, lastClose + 1).trim();
        repairs.push("trailing_prose");
      }
    }
  }
  return { text, repairs };
}

function stripTrailingCommasOutsideStrings(text: string): { text: string; changed: boolean } {
  let out = "";
  let inString = false;
  let escaped = false;
  let changed = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      out += char;
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      out += char;
      continue;
    }
    if (char === ",") {
      let lookahead = index + 1;
      while (lookahead < text.length && /\s/.test(text[lookahead])) lookahead += 1;
      if (lookahead < text.length && (text[lookahead] === "}" || text[lookahead] === "]")) {
        changed = true;
        continue;
      }
    }
    out += char;
  }
  return { text: out, changed };
}

function removePrematureRootClosersSafe(text: string): string | undefined {
  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  let removed = 0;
  let out = "";
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      out += char;
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
    } else if (char === "{") {
      stack.push("}");
    } else if (char === "[") {
      stack.push("]");
    } else if (char === "}" || char === "]") {
      const expected = stack.pop();
      if (expected !== char) return undefined;
      if (stack.length === 0 && /^\s*,/.test(text.slice(index + 1))) {
        removed += 1;
        if (removed > 2) return undefined;
        stack.push(expected);
        continue;
      }
    }
    out += char;
  }
  if (inString || removed === 0) return undefined;
  return out;
}

function repairMismatchedClosersSafe(text: string): string | undefined {
  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  let replaced = 0;
  let out = "";
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      out += char;
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
    } else if (char === "{") {
      stack.push("}");
    } else if (char === "[") {
      stack.push("]");
    } else if (char === "}" || char === "]") {
      const expected = stack.pop();
      if (expected === undefined) return undefined;
      if (expected !== char) {
        replaced += 1;
        if (replaced > 3) return undefined;
        out += expected;
        continue;
      }
    }
    out += char;
  }
  if (inString || replaced === 0) return undefined;
  return out + stack.reverse().join("");
}

function completeTrailingClosersSafe(text: string): string | undefined {
  const trimmed = text.trimEnd();
  if (!trimmed || !/(?:["}\]\d]|true|false|null)$/.test(trimmed)) return undefined;
  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  for (const char of trimmed) {
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === "{") stack.push("}");
    else if (char === "[") stack.push("]");
    else if (char === "}" || char === "]") {
      if (stack.pop() !== char) return undefined;
    }
  }
  if (inString || stack.length === 0 || stack.length > 3) return undefined;
  return trimmed + stack.reverse().join("");
}

function trimExtraTrailingClosersSafe(text: string): { text: string; trimmed: number } | undefined {
  let current = text.trimEnd();
  let trimmed = 0;
  while (trimmed < 3 && (current.endsWith("}") || current.endsWith("]"))) {
    // Verify balance fails only at/near trailing extra closers before popping.
    const stack: string[] = [];
    let inString = false;
    let escaped = false;
    let underflowIndex = -1;
    for (let i = 0; i < current.length; i += 1) {
      const ch = current[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === "{") stack.push("}");
      else if (ch === "[") stack.push("]");
      else if (ch === "}" || ch === "]") {
        if (stack.length === 0) {
          underflowIndex = i;
          break;
        }
        if (stack.pop() !== ch) return undefined;
      }
    }
    if (inString || underflowIndex === -1) return trimmed > 0 ? { text: current, trimmed } : undefined;
    if (!/^[\s}\]]+$/.test(current.slice(underflowIndex))) return undefined;
    current = current.slice(0, -1).trimEnd();
    trimmed += 1;
  }
  return trimmed > 0 ? { text: current, trimmed } : undefined;
}

function extractSyntaxErrorOffset(message: string): number | undefined {
  const posMatch = /position\s+(\d+)/i.exec(message);
  if (posMatch) return Number(posMatch[1]);
  return undefined;
}

/**
 * Produces a PII-safe punctuation/structure skeleton (never echoes patient prose, herb names,
 * or literal string contents) so logs reveal the exact JSON grammar failure pattern.
 */
export function redactJsonSyntaxSkeleton(raw: string, errorOffset?: number): string {
  const maxSpan = 100;
  const start = errorOffset != null
    ? Math.max(0, errorOffset - 60)
    : Math.max(0, raw.length - maxSpan);
  const end = errorOffset != null
    ? Math.min(raw.length, errorOffset + 40)
    : raw.length;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < start; i += 1) {
    const ch = raw[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
    } else if (ch === '"') {
      inString = true;
    }
  }
  let skel = "";
  let emittedTokenInWindow = false;
  for (let i = start; i < end; i += 1) {
    const ch = raw[i];
    if (inString) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = false;
        skel += '"';
        emittedTokenInWindow = false;
      } else if (!emittedTokenInWindow) {
        skel += "T";
        emittedTokenInWindow = true;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      skel += '"';
      emittedTokenInWindow = false;
    } else if ("{}[],:".includes(ch)) {
      skel += ch;
      emittedTokenInWindow = false;
    } else if (/\s/.test(ch)) {
      // Collapse whitespace cleanly
    } else if (ch === "“" || ch === "”") {
      skel += ch === "“" ? "<LQ>" : "<RQ>";
      emittedTokenInWindow = false;
    } else if (!emittedTokenInWindow) {
      skel += "T";
      emittedTokenInWindow = true;
    }
  }
  return `len=${raw.length};pos=${errorOffset ?? "?"};skel=${skel}`;
}

/**
 * allowCompleteTruncated：文末缺闭合括号时是否补齐后采纳。缺省不补——补齐等于把截断的输出当成完整输出：
 * 小任务（定稿通读、依据提纲、随访撰写、流派核对…）的回复被长度截断后补上括号，「只许删」的清单就成了「模型删掉了后面几条」
 *（第七十八轮 P2-F3）。只有 M03/M04 主生成的非严格出口沿用旧口径（补至多三层、补完仍过 schema 与 finishReason 检查），显式传 true。
 */
export function sanitizeAndParseModelJson(
  raw: string,
  opts?: { allowTrimExtraClosers?: boolean; allowCompleteTruncated?: boolean },
): ModelJsonSanitizeResult {
  const trimmedRaw = raw.trim();
  if (!trimmedRaw) {
    return {
      ok: false,
      errorMessage: "Unexpected end of JSON input",
      errorOffset: 0,
      skeleton: redactJsonSyntaxSkeleton(raw, 0),
    };
  }
  // Fast path: unchanged valid JSON returns immediately with empty repairs.
  try {
    const value = JSON.parse(trimmedRaw);
    return { ok: true, value, text: raw, repairs: [] };
  } catch {
    // Proceed to deterministic syntax repairs.
  }

  const { text: stripped, repairs } = stripMarkdownFenceAndProseEdges(raw);
  let current = stripped;

  const tryParse = (candidate: string, currentRepairs: string[]): ModelJsonSanitizeResult | undefined => {
    try {
      const value = JSON.parse(candidate);
      return { ok: true, value, text: candidate, repairs: currentRepairs };
    } catch {
      return undefined;
    }
  };

  let hit = tryParse(current, repairs);
  if (hit) return hit;

  // Deterministic pre-parse syntax passes (quotes -> trailing commas).
  const quotesFixed = normalizeJsonDelimiterQuotes(current, { pairedOnly: true });
  if (quotesFixed !== current) {
    current = quotesFixed;
    repairs.push("curly_delimiter_quotes");
    hit = tryParse(current, repairs);
    if (hit) return hit;
  }

  const commaFixed = stripTrailingCommasOutsideStrings(current);
  if (commaFixed.changed) {
    current = commaFixed.text;
    repairs.push("trailing_comma");
    hit = tryParse(current, repairs);
    if (hit) return hit;
  }

  // Chainable structural closer passes (up to 3 rounds).
  for (let round = 0; round < 3; round += 1) {
    const premature = removePrematureRootClosersSafe(current);
    if (premature && premature !== current) {
      current = premature;
      if (!repairs.includes("premature_root_close")) repairs.push("premature_root_close");
      hit = tryParse(current, repairs);
      if (hit) return hit;
      continue;
    }

    const mismatched = repairMismatchedClosersSafe(current);
    if (mismatched && mismatched !== current) {
      current = mismatched;
      if (!repairs.includes("mismatched_closer")) repairs.push("mismatched_closer");
      hit = tryParse(current, repairs);
      if (hit) return hit;
      continue;
    }

    const completed = opts?.allowCompleteTruncated ? completeTrailingClosersSafe(current) : undefined;
    if (completed && completed !== current) {
      current = completed;
      if (!repairs.includes("trailing_closers")) repairs.push("trailing_closers");
      hit = tryParse(current, repairs);
      if (hit) return hit;
      continue;
    }

    if (opts?.allowTrimExtraClosers) {
      const extraTrimmed = trimExtraTrailingClosersSafe(current);
      if (extraTrimmed && extraTrimmed.text !== current) {
        current = extraTrimmed.text;
        if (!repairs.includes("trailing_extra_closers")) repairs.push("trailing_extra_closers");
        hit = tryParse(current, repairs);
        if (hit) return hit;
        continue;
      }
    }

    break;
  }

  let errorMessage = "invalid_json";
  let errorOffset: number | undefined;
  try {
    JSON.parse(current);
  } catch (err) {
    if (err instanceof Error) {
      errorMessage = err.message;
      errorOffset = extractSyntaxErrorOffset(err.message);
    }
  }
  return {
    ok: false,
    errorMessage,
    errorOffset,
    skeleton: redactJsonSyntaxSkeleton(current, errorOffset),
  };
}
