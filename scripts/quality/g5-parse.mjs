// 只走本地管道。沿用实际两半解析器对 JSON 提前闭合、字段错层的恢复规则。
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createJiti } from "jiti";
const jiti = createJiti(import.meta.url, { alias: {
  "@": resolve("src"), "server-only": resolve("node_modules/next/dist/compiled/server-only/empty.js"),
} });
const { parseM03TcmHalf, parseM03WesternHalf } = await jiti.import("../../src/lib/m03-parallel-merge.ts");
const { sanitizeAndParseModelJson } = await jiti.import("../../src/lib/model-json-sanitize.ts");
const object = value => value && typeof value === "object" && !Array.isArray(value);

const rows = JSON.parse(readFileSync(0, "utf8")).map(({ stage, content, revision, finishReason, base, fields }) => {
  if (stage === "recorded_triggers") {
    // 不从模型意见推断病历事实。只认当例主诉、现病史中逐字出现且判据明确肯定的那一项。
    const { recordedFindingReading } = jiti("../../src/lib/diagnosis-safety.ts");
    if (!Array.isArray(base) || !Array.isArray(fields)) return [];
    const facts = base.filter(s => typeof s === "string");
    const source = facts.join("\n");
    return fields.filter(s => typeof s === "string" && s.trim() && facts.some(text => text.includes(s))
      && recordedFindingReading(source, s) === "affirmed");
  }
  if (!content || typeof content !== "string") return null;
  if (finishReason !== undefined && finishReason !== "stop" && finishReason !== "tool_calls") return null;
  if (stage==="scoped") {
    if (!object(base) || !Array.isArray(fields) || !fields.length || !fields.every(f=>typeof f==="string")) return null;
    const parsed = sanitizeAndParseModelJson(content,{allowTrimExtraClosers:true});
    if (!parsed.ok || !object(parsed.value)) return null;
    const { mergeScopedPatch } = jiti("../../src/lib/m03-v2-revision.ts");
    const { merged,applied } = mergeScopedPatch(base,parsed.value,fields);
    return JSON.stringify(applied) === JSON.stringify(fields) ? merged : null;
  }
  let value = stage === "diagnose" ? parseM03TcmHalf(content) : undefined;
  let recovered = false;
  if (!value) {
    const parsed = sanitizeAndParseModelJson(content, { allowTrimExtraClosers: true });
    if (parsed.ok) value = parsed.value;
    else if (stage === "prescribe" && !revision) {
      // 主生成的非严格入口有文末闭合恢复，核对稿没有。校验通过后只读原始字段，
      // 不把服务端补齐的默认字段或过滤后的数组算作模型原稿。
      const { checkNonStrictStructuredContent } = jiti("../../src/lib/model-response-format.ts");
      const checked = checkNonStrictStructuredContent("m04_proposal", content);
      if (checked.violations.length) return null;
      const raw = sanitizeAndParseModelJson(content, { allowTrimExtraClosers: true, allowCompleteTruncated: true });
      if (raw.ok) { value = raw.value; recovered = true; }
    }
  }
  if (!object(value)) return null;
  let part = revision ? "revision" : "prescribe";
  if (stage === "diagnose") {
    if (object(value.overview)) part = object(value.westernDiagnosis) ? "combined" : "tcm";
    else {
      part = "western";
      value = parseM03WesternHalf(content).value ?? value;
      if (!object(value.westernDiagnosis) && !object(value.management)) return null;
    }
  }
  return { part, value, recovered, digest: createHash("sha256").update(JSON.stringify(value)).digest("hex") };
});
process.stdout.write(JSON.stringify(rows));
