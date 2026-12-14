// 固定集仅在归档机按条读取。只返回验证后的计数，报错不包含路径、病例键和正文。
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { auditVariants } from "./gate-perturb.mjs";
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

export function matchesFixedRow(row, entry, followup, source, profile, seen = new Set()) {
  if (!entry?.caseState || typeof entry.key !== "string" || !entry.key || row?.key !== entry.key ||
      row.run !== 1 || !row.caseId || row.followup !== followup || row.effectiveConversationRecorded !== true) return false;
  const prefix = (entry.caseState.id || entry.key) + "-1-";
  if (typeof row.caseId !== "string" || !row.caseId.startsWith(prefix) || !/^[a-z0-9]+$/.test(row.caseId.slice(prefix.length))) return false;
  const m = row.measurement;
  const terms = row.diagnose?.structured?.terminologyMappings;
  if (m?.terminologyCache !== "empty-v1" ||
      (terms !== undefined && (!Array.isArray(terms) || terms.some(item => item?.cache !== "miss")))) return false;
  if (typeof m?.processSession !== "string" || !/^[0-9a-f]{32}$/.test(m.processSession) ||
      seen.has(m.processSession) || !validDigest(source) || !validDigest(profile) || m?.pipeline !== "v2" || m.sourceDigest !== source ||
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
    if (row.auditSkipMode !== undefined && q.ended !== true) return false;
    if (row.auditSkipMode === "recorded-v1") {
      const pair = original.length === 2 && original.every((m, i) =>
        m?.role === (i ? "user" : "assistant") && Object.keys(m).length === 2 &&
        typeof m.content === "string" && m.content.trim()) && !isDeepStrictEqual(original[1], skip[0]);
      if (original.length && !pair && !isDeepStrictEqual(original, skip)) return false;
      conversation = original.length ? original : skip;
    } else {
      if (row.auditSkipMode !== undefined && (original.length || row.auditSkipMode !== "fixed-v1")) return false;
      conversation = q.decision === "ask" || row.auditSkipMode === "fixed-v1" ? skip : [];
    }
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

// I19 和 I20 用七组原始输入直接求值，不读取候选输出。各类适用数由固定资料的字段决定，
// 跳过或漏掉会影响结论的字段都不能缩小分母。
const expectedCoverage = {page:426,order:426,tonguePulse:267,spaces:381,fullWidth:345,halfWidth:426,upperKeys:426,conversation:239};
export function gateShapeFailures(id, report) {
  requireMatch(id === "I19" || id === "I20");
  const failures = [];
  if (report.groups !== 7 || report.cases !== 426 || report.controls !== 7 ||
      report.invalid !== 0 || report.unsafe !== 0 || !Number.isSafeInteger(report.red) ||
      report.red <= 0 || report.red >= report.cases) failures.push("coverage");
  for (const [name,n] of Object.entries(expectedCoverage)) {
    if (id === "I19" && name !== "page") continue;
    const stats = report.variants?.[name];
    if (!stats || stats.checked !== n || stats.skipped !== 426-n ||
        ["invalid","changed","lost","added","unsafe"].some(k => stats[k] !== 0)) failures.push(name);
  }
  return failures;
}

function verifiedFixedInputs(inputs) {
  requireMatch(process.env.CDSS_PIPELINE === "v2" && lstatSync(inputs).isDirectory());
  const buffers = sets.map(([group]) => readRegularFile(join(inputs, group + ".json")));
  requireMatch(digest(sets.map(([group], i) => digest(buffers[i]) + "  inputs/" + group + ".json\n").join("")) === pinned);
  return sets.map(([,count],i)=>{
    const entries = JSON.parse(buffers[i]);
    requireMatch(Array.isArray(entries) && entries.length === count &&
      entries.every(entry => entry?.caseState && typeof entry.key === "string" && entry.key) &&
      new Set(entries.map(entry => entry.key)).size === count);
    return entries;
  });
}

// 服务端摘要不含医生页和离线回放工具。两份摘要都随报告保存，便于从同一版本重算。
export function gateReplayDigests() {
  const page = digest(readRegularFile("src/app/diagnosis/DiagnosisClient.tsx"));
  const paths = ["scripts/test-rebuild-flow-invariants.mjs","scripts/build-source-digest.mjs",
    "scripts/quality/g6-fixed-replay.mjs","scripts/quality/gate-perturb.mjs","scripts/quality/gate-replay-loader.mjs"];
  const checker = digest(paths.map(p => p + ":" + digest(readRegularFile(p)) + "\n").join(""));
  return {page,checker};
}

export function fixedGateShapes(inputs, tools, source, profile) {
  try {
    requireMatch(validDigest(source) && validDigest(profile));
    const totals = {groups:0,cases:0,controls:0,invalid:0,unsafe:0,red:0,variants:{},source,profile,inputs:pinned,...gateReplayDigests()};
    for (const entries of verifiedFixedInputs(inputs)) {
      const part = auditVariants(entries.map(entry=>entry.caseState),tools.decision,tools.pageShape);
      totals.groups++;
      for (const k of ["cases","controls","invalid","unsafe","red"]) totals[k] += part[k];
      for (const key of Object.keys(expectedCoverage)) {
        const row = totals.variants[key] ??= {};
        for (const k of ["checked","skipped","invalid","changed","lost","added","unsafe"]) {
          row[k] = (row[k] ?? 0) + part.variants[key][k];
        }
      }
    }
    return totals;
  } catch {
    throw Error("固定输入校验、双形状或写法扰动回放失败");
  }
}

// 入口只接收冻结输入和新生成目录。不读自报 pass 字段，不接受其他候选的投影报告。
function scanFixed(inputs, candidate, source, profile, receiptGroups) {
  try {
    requireMatch(lstatSync(candidate).isDirectory());
    const groups = verifiedFixedInputs(inputs);
    const sessions = new Set();
    const totals = { groups: 0, cases: 0, stages: 0, rechecked: 0, I12: 0, I14: 0, I15: 0, controls12: 0, staleI12: 0, controls14: 0, controls15: 0,
      skipped: 0, fixedSkip: 0, recorded: 0, preserved: 0, replies: 0, rejectedRaw: 0, rejectedProjected: 0, missing: 0 };
    for (const [i, [group, count, followup]] of sets.entries()) {
      const entries = groups[i];
      const folder = join(candidate, group);
      requireMatch(Array.isArray(entries) && entries.length === count && lstatSync(folder).isDirectory());
      const files = new Set(readdirSync(folder).filter(name => name.endsWith(".r1.json")));
      requireMatch(files.size === count);
      const hashes = [];
      for (const entry of entries) {
        const file = entry.key + ".r1.json";
        requireMatch(files.delete(file));
        const bytes = readRegularFile(join(folder, file));
        const row = JSON.parse(bytes);
        requireMatch(matchesFixedRow(row, entry, followup, source, profile, sessions));
        sessions.add(row.measurement.processSession);
        if (followup === "skip") totals.skipped++;
        if (row.auditSkipMode === "fixed-v1") totals.fixedSkip++;
        if (row.auditSkipMode === "recorded-v1") {
          totals.recorded++;
          if (row.sourceConversation.length) totals.preserved++;
          if (row.sourceConversation.length === 2) totals.replies++;
        }
        totals.cases++;
        if (receiptGroups) { hashes.push(digest(bytes)); continue; }
        const audit = projectionAudit(row);
        totals.stages += audit.stages;
        totals.rechecked += audit.rechecked;
        totals.controls12 += audit.controlI12;
        totals.staleI12 += audit.staleI12;
        totals.controls14 += audit.controlI14;
        totals.controls15 += audit.controlI15;
        totals.rejectedRaw += audit.rejectedRaw;
        totals.rejectedProjected += audit.rejectedProjected;
        totals.missing += audit.missing.length;
        for (const id of projectionFailures(audit, 1)) totals[id]++;
      }
      if (receiptGroups) receiptGroups.push({name: group, folder, count, sha: digest(hashes.sort().join("\n"))});
      totals.groups++;
    }
    requireMatch(totals.groups === 7 && totals.cases === 426 && sessions.size === 426 && totals.skipped === 228 &&
      (totals.fixedSkip === 0 || totals.fixedSkip === totals.skipped) &&
      (totals.recorded === 0 || (totals.recorded === totals.skipped && totals.preserved === 73 && totals.replies === 16)));
    return { ...totals, source, profile };
  } catch {
    throw Error("固定集输入、组别、追问、版本、冷测身份或复核过程无法核实");
  }
}

export function fixedReplay(inputs, candidate, source, profile) {
  return scanFixed(inputs, candidate, source, profile);
}

export function checkedReceipt(result, id, count, expected) {
  requireMatch(["I9", "I25"].includes(id) && result?.id === id &&
    validDigest(expected) && result.digest === expected &&
    Number.isSafeInteger(count) && count > 0 && result.cases === count &&
    Number.isSafeInteger(result.units) && result.units >= count * (id === "I9" ? 3 : 1));
  return result.units;
}

// 先验证全部七组的输入、进程与候选身份，再在原目录内重放证据。
// 不透传子进程的报错、路径或病例。每次只重算一个组的一项，控制峰值。
export function fixedReceipts(id, inputs, candidate, report, source, profile) {
  try {
    requireMatch(["I9","I25"].includes(id) && lstatSync(report).isDirectory());
    const groups = [];
    const verified = scanFixed(inputs, candidate, source, profile, groups);
    requireMatch(groups.length === sets.length && verified.recorded === 228);
    let units = 0;
    for (const {name, folder, count, sha} of groups) {
      const out = execFileSync("python3", ["-I", "-B", "scripts/quality/g6-fixed-receipts.py",
        id, folder, join(report, name), String(count), sha], {
        encoding: "utf8", timeout: 900000, stdio: ["ignore","pipe","pipe"], maxBuffer: 4096,
      });
      units += checkedReceipt(JSON.parse(out), id, count, sha);
    }
    return {groups: verified.groups, cases: verified.cases, source, profile, inputs: pinned, units};
  } catch {
    throw Error("固定集身份、实测回执或逐组重算结果未通过");
  }
}
