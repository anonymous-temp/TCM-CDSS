#!/usr/bin/env node
// 把旧的（未瘦身的）CLAUDE.md 按 `## ` / `### ` 标题切开，原文逐字节搬到 docs/history/。
//
// 用法：
//   node scripts/docs/split-claude-history.mjs [旧 CLAUDE.md 路径] [--out=docs/history] [--dry-run]
//   不给路径时读 `git show HEAD:CLAUDE.md`（先存成临时文件）。HEAD 里已经是瘦身后的版本时会拒绝执行，
//   这时要自己给路径，例如：git show 3c419757:CLAUDE.md > /tmp/old.md && node …/split-claude-history.mjs /tmp/old.md
//
// 切法：文件开头到第一个标题是一段，此后每个 `## ` / `### ` 标题到下一个标题是一段（代码围栏里的 # 不算）。
// 每个字节恰好落进一个文件，文件里不加任何说明。写完从磁盘读回、按编号顺序拼接，与旧文件比 sha256，
// 不同就以非零退出。
//
// 文件名 NNN-<短名>.md，编号规则（保证重跑和多出一节时旧文件不改名）：
//   ① 正文与各轮次节从 001 起顺排；排在所有轮次之后的参考节（从 “Clinical request archive” 起）固定从 900 起。
//      所以新一轮的节（第一一五轮插在第一一四轮之后、参考节之前）拿下一个空号，其余文件名不变。
//   ② 输出目录里已有同一节的文件（按短名的第一截认：r114、deploy …）就沿用它的编号。
//   ③ 新节夹在两个已占用的相邻编号之间时，用前一个编号加字母（084a），顺序仍然成立。
//   ④ 目录里不属于旧文件的历史文件（瘦身以后直接写的轮次记录）不读、不改、不删，也不参与拼接；
//      新节的编号会避开它们。旧文件里没有、目录里却有的那些会列出来，由人确认。
// 短名：NAMES 里有的用表里的；没有的取标题里的轮次号（round 115 → r115），再没有就取标题的英文词。
//
// 索引 docs/history/INDEX.md 由人维护；脚本只给还没有行的文件按编号补一行草稿（日期、轮次取自标题）。
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const TAIL_FIRST_HEADING = "### Clinical request archive";
const TAIL_BASE = 900;
const FILE_NAME = /^(\d{3})([a-z]?)-(.+)\.md$/u;

// 标题开头 → 短名。短名第一截（到第一个 `-`）是这一节的身份，不要改；后面的词只是方便认。
const NAMES = [
  ["## What this is", "what_this_is"],
  ["## Commands", "commands"],
  ["## Architecture", "architecture"],
  ["### Current reality vs. the docs", "docs_vs_reality"],
  ["### Request flow", "request_flow"],
  ["### Model / streaming layer", "model_layer-latency-and-remediation-0927-0929"],
  ["### Deterministic safety is", "safety_layer"],
  ["### Knowledge base", "knowledge_base"],
  ["### Lineage (流派)", "lineage_cards"],
  ["### Customer inventory", "inventory"],
  ["### Output slimming", "output_slimming"],
  ["### Full regression after", "full_regression_1013"],
  ["### 10.12 customer evaluation remediation", "eval1012-remediation"],
  ["### Follow-up to the 10.12", "eval1012_followup"],
  ["### 10.12 delivery round (", "delivery1017-first-pass"],
  ["### 10.12 delivery round, second pass", "delivery1017_second-four-residuals"],
  ["### 10/18 round", "round1018-web-search-acceptance-sets"],
  ["### 10/19 round", "r1_9-eight-review-passes"],
  ["### 10/20 round 10", "r10-abc-conventions"],
  ["### 10/20 round 11", "r11-m02-speedup"],
  ["### 10/21 round 12", "r12-secondary-criteria"],
  ["### 10/21 round 13", "r13-page-fields-reuse-model-pairing"],
  ["### 10/22 round 14", "r14-leftovers"],
  ["### 10/22 round 15", "r15-element-support-evidence-labels"],
  ["### 10/24 round 16", "r16-customer-100-cases"],
  ["### 10/24 round 17", "r17-unknown-pregnancy-status"],
  ["### 10/24 round 18", "r18-lineage-primary-care-records"],
  ["### 10/25 round 19", "r19-record-polarity-visit-reason"],
  ["### 10/25 round 20", "r20-unassessed-mentions"],
  ["### 10/26 round 21", "r21-quote-alignment-red-flag-tables"],
  ["### 10/26 round 22", "r22-decisions-d1-d5"],
  ["### 10/26 round 23", "r23-dose-consistency"],
  ["### 10/26–10/27 round 24", "r24-abruption-eval1026"],
  ["### 10/27 round 25", "r25-home-acupoints"],
  ["### 10/27 round 26", "r26-variance-consensus"],
  ["### 10/27 round 27", "r27-complaint-ledger"],
  ["### 10/28 round 28", "r28-customer-request-shape"],
  ["### 10/29 round 29", "r29-red-banner"],
  ["### 10/29 round 30", "r30-implausible-age-records"],
  ["### 10/29 round 31", "r31-modification-floor"],
  ["### 10/31 round 32", "r32-proposer-verifier"],
  ["### 11/1 round 33", "r33-string-match-rules"],
  ["### 11/1–11/2 round 34", "r34-model-call-memo"],
  ["### 11/2 round 35", "r35-customer-record-acceptance"],
  ["### 11/2 round 36", "r36-golden-baseline"],
  ["### 11/5–11/8 round 37", "r37-eval1105"],
  ["### 11/8 round 38", "r38-leftovers"],
  ["### 11/9 round 39", "r39-western-basis"],
  ["### 11/9 round 40", "r40-reply-leftovers"],
  ["### 11/10 round 41", "r41-ten-classes"],
  ["### 11/11 round 42", "r42-processing-establishment"],
  ["### 11/10–11/11 root cause 1", "original_compositions"],
  ["### 11/11 round 43", "r43-original-compositions-shipped"],
  ["### 11/14 round 44", "r44-present-finding-modifications"],
  ["### 11/14 round 45", "r45-word-by-word-review"],
  ["### 11/15 round 46", "r46-leftovers"],
  ["### 11/15–11/16 round 47", "r47-worker-swarm-regression"],
  ["### 11/16 round 48", "r48-paired-measurement"],
  ["### 11/17 round 49", "r49-p0-lines"],
  ["### 11/18 round 50", "r50-final-rationale-element-closure"],
  ["### 11/18 round 51", "r51-customer-view-scoring"],
  ["### 11/19 round 52", "r52-modification-authoring"],
  ["### 11/20 round 53", "r53-derived-fields-raw-json-audit"],
  ["### 11/21 round 54", "r54-formula-locks"],
  ["### 11/22 delivery check", "delivery_check_1122"],
  ["### 11/22 round 55", "r55-pipeline-vs-raw"],
  ["### 11/23 round 56", "r56-red-flag-over-calls"],
  ["### 11/23 round 57", "r57-salvage-registry"],
  ["### 11/23 round 58", "r58-regeneration-baseline"],
  ["### 11/25 round 59", "r59-real-outpatient-records"],
  ["### 11/26 round 60", "r60-sample-cases"],
  ["### 11/26–11/27 round 62", "r62-100-case-delivery"],
  ["### 11/27 round 63", "r63-one-writer-per-field"],
  ["### 11/28 round 64", "r64-offline-edit-audit"],
  ["### 11/28 round 65", "r65-contract-replay"],
  ["### 11/29 round 66", "r66-stop-patching"],
  ["### 11/30 round 67", "r67-by-class"],
  ["### 12/1 round 71", "r71-team-strict-review"],
  ["### 12/3–12/4 round 72", "r72-cost-tongue-vision"],
  ["### 12/5 round 73", "r73-lineage-entry-library"],
  ["### 12/6 round 74", "r74-lineage-review"],
  ["### 12/6 round 75", "r75-lineage-books-lenses"],
  ["### 12/6–12/7 round 76", "r76-lineage-branches"],
  ["### 12/7 official server", "official_server"],
  ["### 12/8 round 77", "r77-lineage-formula-loss"],
  ["### 12/8 round 78", "r78-aconite-lineage-review"],
  ["### 12/12 rounds 80–81", "r80_81-stop-bleed"],
  ["### Round 79 Step 1", "r79-stop-bleed-property-tests"],
  ["### 12/13–12/15 the middle-layer rebuild", "r82_104-rebuild-not-shipped"],
  ["### 12/15 round 105", "r105-rewrite-ablation"],
  ["### 12/15 round 106", "r106-incompatible-pairs-chest-course"],
  ["### 12/16 round 107", "r107-precompute-misses"],
  ["### 12/16 round 108", "r108-followup-memory"],
  ["### 12/16 round 109", "r109-event-loop-v2-deleted"],
  ["### 12/17 round 110", "r110-decision-model"],
  ["### 12/17 round 111", "r111-latency-by-path"],
  ["### 12/18 round 112", "r112-decision-model-rejected"],
  ["### 12/22–12/23 round 114", "r114-rewrites-off-evidence-outage"],
  ["### Clinical request archive", "request_archive"],
  ["### Auth", "auth"],
  ["### Deploy, and proving", "deploy"],
  ["### 本机执行纪律", "machine_discipline"],
  ["## Conventions", "conventions"],
  ["## Stack", "stack"],
  ["## Deployment basics", "deployment_basics"],
  ["## Environment variables", "environment"],
];

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const outArg = args.find((arg) => arg.startsWith("--out="));
const outDir = path.resolve(repoRoot, outArg ? outArg.slice("--out=".length) : "docs/history");
const unknown = args.filter((arg) => arg.startsWith("--") && arg !== "--dry-run" && arg !== outArg);
if (unknown.length) fail(`不认识的参数：${unknown.join(" ")}`);
const inputArg = args.find((arg) => !arg.startsWith("--"));

function fail(message) {
  console.error(message);
  process.exit(1);
}

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

function defaultInput() {
  const file = path.join(mkdtempSync(path.join(tmpdir(), "claude-history-")), "CLAUDE.old.md");
  writeFileSync(file, execFileSync("git", ["show", "HEAD:CLAUDE.md"], { cwd: repoRoot, maxBuffer: 64 * 1024 * 1024 }));
  return file;
}

/** 按标题切段。全程在字节上操作，标题判断只看行首的 ASCII。 */
function splitSections(bytes) {
  const starts = [{ offset: 0, heading: "" }];
  let fenced = false;
  for (let offset = 0; offset < bytes.length;) {
    const newline = bytes.indexOf(0x0a, offset);
    const end = newline === -1 ? bytes.length : newline + 1;
    const line = bytes.toString("utf8", offset, end).trimEnd();
    if (/^\s*(?:```|~~~)/u.test(line)) fenced = !fenced;
    else if (!fenced && /^#{2,3} /u.test(line)) {
      if (offset === 0) starts[0].heading = line;
      else starts.push({ offset, heading: line });
    }
    offset = end;
  }
  if (fenced) fail("代码围栏没有闭合，标题判断不可靠，先修旧文件。");
  return starts.map(({ offset, heading }, index) => ({
    heading,
    body: bytes.subarray(offset, starts[index + 1]?.offset ?? bytes.length),
  }));
}

function slugFor(heading) {
  if (!heading) return "header";
  const named = NAMES.find(([prefix]) => heading.startsWith(prefix));
  if (named) return named[1];
  const round = heading.match(/\brounds? (\d+)/iu);
  if (round) return `r${round[1]}`;
  const words = heading.replace(/^#+ /u, "").toLowerCase().match(/[a-z0-9]+/gu) ?? [];
  if (!words.length) fail(`标题取不出英文短名，请在 NAMES 里加一行：${heading}`);
  return words.slice(0, 5).join("_");
}

const identity = (slug) => slug.split("-")[0];
const numberKey = (name) => { const match = name.match(FILE_NAME); return `${match[1]}${match[2]}`; };

function assignNames(sections) {
  const existing = existsSync(outDir) ? readdirSync(outDir).filter((name) => FILE_NAME.test(name)).sort() : [];
  const byIdentity = new Map(existing.map((name) => [identity(name.match(FILE_NAME)[3]), name]));
  const taken = new Set(existing.map(numberKey));
  const slugs = sections.map(({ heading }) => slugFor(heading));
  const repeated = slugs.map(identity).filter((id, index, all) => all.indexOf(id) !== index);
  if (repeated.length) fail(`两节取了同一个身份，请在 NAMES 里分开：${[...new Set(repeated)].join("、")}`);
  const tailStart = sections.findIndex(({ heading }) => heading.startsWith(TAIL_FIRST_HEADING));

  const names = [];
  let previous = "000";
  for (const [index, slug] of slugs.entries()) {
    const kept = byIdentity.get(identity(slug));
    let key;
    if (kept) {
      names.push(kept);
      key = numberKey(kept);
    } else {
      // 后面最近一个沿用旧名的节是上界：新号必须小于它。
      const nextKept = slugs.slice(index + 1).map((later) => byIdentity.get(identity(later))).find(Boolean);
      const upper = nextKept ? numberKey(nextKept) : "999z";
      const base = tailStart !== -1 && index >= tailStart ? Math.max(TAIL_BASE, Number(previous.slice(0, 3)) + 1) : Number(previous.slice(0, 3)) + 1;
      const ceiling = tailStart !== -1 && index < tailStart ? TAIL_BASE : 1000;
      for (let number = base; number < ceiling && !key; number += 1) {
        const candidate = String(number).padStart(3, "0");
        if (candidate >= upper) break;
        if (!taken.has(candidate)) key = candidate;
      }
      for (const letter of key ? "" : "abcdefghijklmnopqrstuvwxyz") {
        const candidate = `${previous.slice(0, 3)}${letter}`;
        if (candidate > previous && candidate < upper && !taken.has(candidate)) { key = candidate; break; }
      }
      if (!key) fail(`${slug} 前后没有空号可用。`);
      taken.add(key);
      names.push(`${key}-${slug}.md`);
    }
    if (key <= previous) fail(`编号次序与原文次序不一致：${names.at(-1)} 排在 ${previous} 之后。`);
    previous = key;
  }
  return { names, others: existing.filter((name) => !names.includes(name)) };
}

function addMissingIndexRows(names, sections) {
  const file = path.join(outDir, "INDEX.md");
  if (!existsSync(file)) return [];
  const lines = readFileSync(file, "utf8").split("\n");
  const rowName = (line) => line.match(/^\| (\d{3}[a-z]?-[^ |]+\.md) \|/u)?.[1];
  const added = [];
  for (const [index, name] of names.entries()) {
    if (lines.some((line) => rowName(line) === name)) continue;
    const { heading } = sections[index];
    const date = heading.match(/\((\d{4}-\d{2}-\d{2})\)/u)?.[1] ?? "—";
    const round = heading.match(/\brounds? (\d+(?:[–-]\d+)?)/iu)?.[1] ?? "—";
    const topic = heading.replace(/^#+ /u, "").replaceAll("|", "/") || "file header";
    const row = `| ${name} | ${date} | ${round} | — | ${topic} |`;
    const lastBefore = lines.findLastIndex((line) => rowName(line) !== undefined && rowName(line) < name);
    const separator = lines.findIndex((line) => /^\|(?: ?-+ ?\|)+$/u.test(line));
    lines.splice((lastBefore === -1 ? separator : lastBefore) + 1, 0, row);
    added.push(name);
  }
  if (added.length) writeFileSync(file, lines.join("\n"));
  return added;
}

const inputPath = inputArg ? path.resolve(inputArg) : defaultInput();
const source = readFileSync(inputPath);
const sections = splitSections(source);
if (!sections.some(({ heading }) => heading.startsWith(TAIL_FIRST_HEADING))) {
  fail(`${inputPath} 里没有 “${TAIL_FIRST_HEADING}” 一节，不是瘦身前的 CLAUDE.md。请给出旧文件的路径。`);
}
const { names, others } = assignNames(sections);

const created = [];
const rewritten = []; // 目录里原有、这次内容不同的文件：正常只该是旧文件里改过的那一节
if (dryRun) {
  for (const [index, name] of names.entries()) console.log(`${name}\t${sections[index].body.length}\t${sections[index].heading}`);
} else {
  mkdirSync(outDir, { recursive: true });
  for (const [index, name] of names.entries()) {
    const file = path.join(outDir, name);
    const before = existsSync(file) ? readFileSync(file) : undefined;
    if (before?.equals(sections[index].body)) continue;
    (before ? rewritten : created).push(name);
    writeFileSync(file, sections[index].body);
  }
}
// 自检读磁盘上的结果，并按文件名排序拼接：证明的是「照编号拼回去」，不是内存里的那份。
const joined = Buffer.concat(dryRun
  ? sections.map(({ body }) => body)
  : [...names].sort().map((name) => readFileSync(path.join(outDir, name))));
if (joined.length !== source.length || sha256(joined) !== sha256(source)) {
  fail(`拼回去与旧文件不同：旧 ${source.length} 字节 ${sha256(source)}，拼接 ${joined.length} 字节 ${sha256(joined)}`);
}
const indexRowsAdded = dryRun ? [] : addMissingIndexRows(names, sections);
console.log(JSON.stringify({
  input: inputPath,
  bytes: source.length,
  sha256: sha256(source),
  sections: names.length,
  identical: true,
  created: created.length,
  rewritten,
  ...(others.length ? { notFromThisInput: others } : {}),
  ...(indexRowsAdded.length ? { indexRowsAdded } : {}),
}, null, 2));
