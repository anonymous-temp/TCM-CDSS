// 固定集仅在归档机按条读取。只返回验证后的计数，报错不包含路径、病例键和正文。
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { projectionAudit, projectionFailures } from "./g6-delivery.mjs";

const sets = [
  ["d100-customer-shape", 100, "skip"], ["e1026", 11, "skip"], ["e1105", 17, "skip"],
  ["e1029", 34, "none"], ["real-official-20261208-12", 164, "none"], ["set-eval", 90, "skip"], ["c10", 10, "skip"],
];
// 七份冻结文件按上述顺序运行 sha256sum inputs/<组名>.json，再对清单逐字节计算。
const pinned = "3d42bdcdb1a9fb95733adf9e839fb5dbc59251177e47d26a9a9aba164d9cbffc";
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const validDigest = value => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const skip = [{ role: "user", content: "本次未能确认，请继续现场评估" }];

export function matchesFixedRow(row, entry, followup, source, profile) {
  if (!entry?.caseState || typeof entry.key !== "string" || !entry.key || row?.key !== entry.key ||
      row.run !== 1 || !row.caseId || row.followup !== followup || row.effectiveConversationRecorded !== true) return false;
  const prefix = (entry.caseState.id || entry.key) + "-1-";
  if (typeof row.caseId !== "string" || !row.caseId.startsWith(prefix) || !/^[a-z0-9]+$/.test(row.caseId.slice(prefix.length))) return false;
  const m = row.measurement;
  if (!validDigest(source) || !validDigest(profile) || m?.pipeline !== "v2" || m.sourceDigest !== source ||
      m.pipelineDigest !== profile || m.direct !== true || m.forceFresh !== true || m.shards !== 1 || m.concurrency !== 1 ||
      !m.memoHits || typeof m.memoHits !== "object" || Array.isArray(m.memoHits) || Object.values(m.memoHits).some(x => x !== 0) ||
      ["question","redFlags","diagnose","prescribe","assess"].some(k => row[k]?.reuse)) return false;
  const original = entry.caseState.conversation ?? [];
  if (!Array.isArray(original) || !isDeepStrictEqual(row.sourceConversation, original)) return false;
  let conversation = original;
  if (followup === "skip") {
    const q = row.question;
    if (q?.status !== 200 || !Array.isArray(q.errors) || q.errors.length || q.error || q.ended === false ||
        !["ask", "proceed"].includes(q.decision) || !Array.isArray(q.questions) ||
        (q.decision === "ask") !== (q.questions.length > 0) ||
        q.questions.some(x => typeof x?.question !== "string" || !x.question.trim())) return false;
    // 甲方模式的追问阶段读取原对话，后续阶段使用本次作答。只有固定不补答试验要求原对话为空。
    if (row.auditSkipMode !== undefined && (original.length || row.auditSkipMode !== "fixed-v1" || q.ended !== true)) return false;
    conversation = q.decision === "ask" || row.auditSkipMode === "fixed-v1" ? skip : [];
  } else if (followup !== "none" || row.question !== undefined || row.auditSkipMode !== undefined) return false;
  return isDeepStrictEqual(row.input, { ...entry.caseState, conversation });
}

function requireMatch(ok) {
  if (!ok) throw Error("unverified fixed set");
}
function readRegularFile(file) {
  requireMatch(lstatSync(file).isFile());
  return readFileSync(file);
}

// 入口只接收冻结输入和新生成目录。不读自报 pass 字段，不接受其他候选的投影报告。
export function fixedReplay(inputs, candidate, source, profile) {
  try {
    requireMatch(process.env.CDSS_PIPELINE === "v2" && lstatSync(inputs).isDirectory() && lstatSync(candidate).isDirectory());
    const buffers = sets.map(([group]) => readRegularFile(join(inputs, group + ".json")));
    requireMatch(digest(sets.map(([group], i) => digest(buffers[i]) + "  inputs/" + group + ".json\n").join("")) === pinned);
    const totals = { groups: 0, cases: 0, stages: 0, rechecked: 0, I14: 0, I15: 0, controls14: 0, controls15: 0,
      skipped: 0, fixedSkip: 0, rejectedRaw: 0, rejectedProjected: 0, missing: 0 };
    for (const [i, [group, count, followup]] of sets.entries()) {
      const entries = JSON.parse(buffers[i]);
      const folder = join(candidate, group);
      requireMatch(Array.isArray(entries) && entries.length === count && lstatSync(folder).isDirectory());
      const files = new Set(readdirSync(folder).filter(name => name.endsWith(".r1.json")));
      requireMatch(files.size === count);
      for (const entry of entries) {
        const file = entry.key + ".r1.json";
        requireMatch(files.delete(file));
        const row = JSON.parse(readRegularFile(join(folder, file)));
        requireMatch(matchesFixedRow(row, entry, followup, source, profile));
        if (followup === "skip") totals.skipped++;
        if (row.auditSkipMode === "fixed-v1") totals.fixedSkip++;
        const audit = projectionAudit(row);
        totals.cases++;
        totals.stages += audit.stages;
        totals.rechecked += audit.rechecked;
        totals.controls14 += audit.controlI14;
        totals.controls15 += audit.controlI15;
        totals.rejectedRaw += audit.rejectedRaw;
        totals.rejectedProjected += audit.rejectedProjected;
        totals.missing += audit.missing.length;
        for (const id of projectionFailures(audit, 1)) totals[id]++;
      }
      totals.groups++;
    }
    requireMatch(totals.groups === 7 && totals.cases === 426 && totals.skipped === 228 &&
      (totals.fixedSkip === 0 || totals.fixedSkip === totals.skipped));
    return { ...totals, source, profile };
  } catch {
    throw Error("固定集输入、组别、追问、版本、冷测身份或复核过程无法核实");
  }
}
