#!/usr/bin/env node
// 改部署覆盖文件里的开关（第一一五轮 SWITCH，2026-12-23）。
//
// 用法：node scripts/deploy/set-override-switch.mjs <覆盖文件> [--dry-run] [--service tcm-cdss] KEY=VALUE … KEY=
//   KEY=VALUE  在 services.<服务>.environment 下新增或改值（一律写成带引号的字符串，$ 写成 $$ 以免 compose 插值）。
//   KEY=       从覆盖文件删掉这一项（回到 compose / 镜像的值）。没有「写成空串」的用法。
// 只改本地文件，不连任何主机；写之前在同目录留备份 <文件>.bak-<时间>。其余内容与注释原样保留。
// 名字里带 KEY、TOKEN、SECRET、PASSWORD 的变量一律拒绝（整次不写）；差异只打印被改的行，不打印上下文，
// 免得覆盖文件里别的凭据被打到终端上。
//
// 只认本项目覆盖文件用到的写法（映射 `KEY: 值` 或列表 `- KEY=值`）。认不出的结构（行内 {…}、锚点、合并键、
// 多行值、重名键）一律报错退出、不写，宁可让人手改。
import { copyFileSync, chmodSync, existsSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const SECRET_NAME = /KEY|TOKEN|SECRET|PASSWORD/i;
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

class Refusal extends Error {}

export function parseAssignments(args) {
  const changes = new Map();
  args.forEach((arg, index) => {
    const eq = arg.indexOf("=");
    // 报错只说第几个参数：出错的那段可能是误贴进来的凭据。
    if (eq < 0) throw new Refusal(`第 ${index + 1} 个赋值缺少「=」（删除写成 NAME=）`);
    const name = arg.slice(0, eq);
    const value = arg.slice(eq + 1);
    if (!NAME.test(name)) throw new Refusal(`第 ${index + 1} 个赋值的变量名不合法`);
    if (SECRET_NAME.test(name)) throw new Refusal(`拒绝：${name} 的名字像凭据（含 KEY/TOKEN/SECRET/PASSWORD），不经这个工具改`);
    if (changes.has(name)) throw new Refusal(`${name} 在参数里出现了两次`);
    if (/[\r\n]/.test(value)) throw new Refusal(`${name} 的值含换行`);
    changes.set(name, value === "" ? null : value);
  });
  if (!changes.size) throw new Refusal("没有要改的变量");
  return changes;
}

const indentOf = (line) => line.length - line.trimStart().length;
const isBlank = (line) => !line.trim() || line.trim().startsWith("#");

/** 在 lines 里找 [from, to) 内缩进为 indent 的 `name:` 行。 */
function findKey(lines, from, to, indent, name) {
  const pattern = new RegExp(`^ {${indent}}(?:"${name}"|'${name}'|${name}):(.*)$`);
  for (let i = from; i < to; i += 1) {
    const match = pattern.exec(lines[i]);
    if (match) return { index: i, rest: match[1] };
  }
  return undefined;
}

/** 从 start 行起，缩进大于 indent（或空行、注释行）的部分结束在哪。 */
function blockEnd(lines, start, indent) {
  let i = start + 1;
  while (i < lines.length && (isBlank(lines[i]) || indentOf(lines[i]) > indent)) i += 1;
  return i;
}

/** 某一段里第一个实质内容行的缩进。 */
function childIndent(lines, from, to) {
  for (let i = from; i < to; i += 1) if (!isBlank(lines[i])) return indentOf(lines[i]);
  return undefined;
}

/** 值与行尾注释分开。带引号的值按引号找结尾，裸值以「空白 + #」为注释起点。 */
function splitValue(text) {
  const lead = /^\s*/.exec(text)[0];
  const body = text.slice(lead.length);
  if (body.startsWith('"')) {
    const match = /^"(?:\\.|[^"\\])*"/.exec(body);
    if (!match) throw new Refusal("有一个带引号的值没有闭合（多行值不支持）");
    return { value: match[0], comment: body.slice(match[0].length) };
  }
  if (body.startsWith("'")) {
    const match = /^'(?:''|[^'])*'/.exec(body);
    if (!match) throw new Refusal("有一个带引号的值没有闭合（多行值不支持）");
    return { value: match[0], comment: body.slice(match[0].length) };
  }
  const hash = /(^|\s)#/.exec(body);
  if (!hash) return { value: body.trimEnd(), comment: "" };
  const value = body.slice(0, hash.index).trimEnd();
  return { value, comment: body.slice(value.length) };
}

const quote = (value) => JSON.stringify(value.replace(/\$/g, "$$$$"));

/**
 * @returns {{ text: string, diff: string[], absent: string[] }} 改后的全文、逐项差异（只含被改的行）、要删但本来就没有的名字。
 */
export function applyOverrideChanges(source, changes, service = "tcm-cdss") {
  const newline = source.includes("\r\n") ? "\r\n" : "\n";
  const lines = source.split(/\r?\n/);
  const trailing = lines.length && lines[lines.length - 1] === "" ? [lines.pop()] : [];
  if (lines.some((line) => /^ *\t/.test(line))) throw new Refusal("缩进里有制表符");
  const services = findKey(lines, 0, lines.length, 0, "services");
  if (!services || !isBlank(services.rest)) throw new Refusal("找不到顶层 services:（或它写成了一行）");
  const servicesEnd = blockEnd(lines, services.index, 0);
  const serviceIndent = childIndent(lines, services.index + 1, servicesEnd);
  const found = serviceIndent === undefined ? undefined : findKey(lines, services.index + 1, servicesEnd, serviceIndent, service);
  if (!found || !isBlank(found.rest)) throw new Refusal(`覆盖文件里没有 services.${service}（改别的服务名用 --service）`);
  const serviceEnd = blockEnd(lines, found.index, serviceIndent);
  const propertyIndent = childIndent(lines, found.index + 1, serviceEnd) ?? serviceIndent + 2;
  const diff = [];
  const absent = [];
  // 服务上挂着合并键时，environment 可能是合并来的；这里新写一个会整个盖掉它。
  for (let i = found.index + 1; i < serviceEnd; i += 1) {
    if (indentOf(lines[i]) === propertyIndent && lines[i].trimStart().startsWith("<<:")) throw new Refusal("服务上有合并键 <<:，请手改");
  }
  const env = findKey(lines, found.index + 1, serviceEnd, propertyIndent, "environment");

  if (!env) {
    for (const [name, value] of changes) if (value === null) absent.push(name);
    const additions = [...changes].filter(([, value]) => value !== null);
    if (!additions.length) return { text: source, diff, absent };
    let at = serviceEnd;
    while (at > found.index + 1 && isBlank(lines[at - 1])) at -= 1;
    const added = [`${" ".repeat(propertyIndent)}environment:`,
      ...additions.map(([name, value]) => `${" ".repeat(propertyIndent + 2)}${name}: ${quote(value)}`)];
    lines.splice(at, 0, ...added);
    added.forEach((line) => diff.push(`+ ${line}`));
    return { text: [...lines, ...trailing].join(newline), diff, absent };
  }

  const envRest = splitValue(env.rest).value;
  if (envRest && envRest !== "{}" && envRest !== "[]") throw new Refusal("environment 写成了一行（行内映射/列表、锚点），请手改");
  // environment 的子项：缩进大于 environment 的行；列表项允许与 environment 同缩进。
  let end = env.index + 1;
  while (end < serviceEnd && (isBlank(lines[end]) || indentOf(lines[end]) > propertyIndent ||
    (indentOf(lines[end]) === propertyIndent && lines[end].trimStart().startsWith("- ")))) end += 1;
  const itemIndent = childIndent(lines, env.index + 1, end);
  let style = envRest === "[]" ? "list" : "map";
  const entries = new Map(); // name → { index, lines: 占几行 }
  let last;
  for (let i = env.index + 1; i < end; i += 1) {
    if (isBlank(lines[i])) continue;
    if (indentOf(lines[i]) > itemIndent) {
      if (!last) throw new Refusal("environment 下有认不出的缩进");
      last.multiline = true;
      last.end = i;
      continue;
    }
    const trimmed = lines[i].trimStart();
    let name;
    if (trimmed.startsWith("- ")) {
      style = "list";
      const value = splitValue(trimmed.slice(2)).value.replace(/^["']|["']$/g, "");
      name = /^([A-Za-z_][A-Za-z0-9_]*)(?:=|$)/.exec(value)?.[1];
    } else {
      name = /^(?:"([A-Za-z_][A-Za-z0-9_]*)"|'([A-Za-z_][A-Za-z0-9_]*)'|([A-Za-z_][A-Za-z0-9_]*)):(\s|$)/.exec(trimmed)?.slice(1, 4).find(Boolean);
    }
    if (!name) throw new Refusal(`environment 第 ${i + 1} 行认不出（合并键 <<、锚点等请手改）`);
    if (entries.has(name)) throw new Refusal(`environment 里 ${name} 出现了两次`);
    last = { index: i, end: i, multiline: false };
    entries.set(name, last);
  }

  const removals = [];
  const additions = [];
  for (const [name, value] of changes) {
    const entry = entries.get(name);
    if (!entry) {
      if (value !== null) additions.push([name, value]);
      else absent.push(name);
      continue;
    }
    const line = lines[entry.index];
    if (entry.multiline) throw new Refusal(`${name} 是多行值，请手改`);
    const list = line.trimStart().startsWith("- ");
    const prefix = list ? /^\s*- +/.exec(line)[0] : /^\s*(?:"[^"]*"|'[^']*'|[A-Za-z0-9_]+):/.exec(line)[0];
    const old = splitValue(line.slice(prefix.length));
    if (/^[|>&*]/.test(old.value)) throw new Refusal(`${name} 的值是块标量或锚点/别名，请手改`);
    if (value === null) {
      removals.push(entry.index);
      diff.push(`- ${line}`);
      continue;
    }
    const next = list
      ? `${prefix}${JSON.stringify(`${name}=${value.replace(/\$/g, "$$$$")}`)}${old.comment}`
      : `${prefix} ${quote(value)}${old.comment}`;
    if (next === line) continue;
    lines[entry.index] = next;
    diff.push(`- ${line}`, `+ ${next}`);
  }

  if (additions.length) {
    const indent = " ".repeat(itemIndent ?? propertyIndent + 2);
    // 插在最后一项（含它的续行）之后；删除的行号都在插入点之前，插入不会移动它们。
    const after = last ? last.end + 1 : env.index + 1;
    const added = additions.map(([name, value]) => style === "list"
      ? `${indent}- ${JSON.stringify(`${name}=${value.replace(/\$/g, "$$$$")}`)}`
      : `${indent}${name}: ${quote(value)}`);
    lines.splice(after, 0, ...added);
    added.forEach((line) => diff.push(`+ ${line}`));
    if (envRest) lines[env.index] = lines[env.index].replace(/\s*(?:\{\}|\[\])/, "");
  }
  for (const index of removals.sort((a, b) => b - a)) lines.splice(index, 1);
  const remaining = entries.size - removals.length + additions.length;
  // 删到一项不剩时 `environment:` 会是空值，compose 报「must be a mapping」。
  if (!remaining && removals.length) lines[env.index] = lines[env.index].replace(/^(\s*environment:)/, `$1 ${style === "list" ? "[]" : "{}"}`);
  return { text: [...lines, ...trailing].join(newline), diff, absent };
}

function backupPath(file) {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  let path = `${file}.bak-${stamp}`;
  for (let i = 2; existsSync(path); i += 1) path = `${file}.bak-${stamp}-${i}`;
  return path;
}

function main(argv) {
  let dryRun = false;
  let service = "tcm-cdss";
  const rest = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--dry-run") dryRun = true;
    else if (argv[i] === "--service") service = argv[++i] ?? "";
    else if (argv[i].startsWith("--")) throw new Refusal(`不认识的选项 ${argv[i].split("=")[0]}`);
    else rest.push(argv[i]);
  }
  const [file, ...assignments] = rest;
  if (!file || !assignments.length) throw new Refusal("用法：set-override-switch.mjs <覆盖文件> [--dry-run] [--service 名] KEY=VALUE … KEY=");
  if (!/^[A-Za-z0-9_.-]+$/.test(service)) throw new Refusal("服务名不合法");
  const changes = parseAssignments(assignments);
  const target = realpathSync(file);
  const { text, diff, absent } = applyOverrideChanges(readFileSync(target, "utf8"), changes, service);
  for (const name of absent) console.log(`${name}：覆盖文件里本来就没有`);
  if (!diff.length) {
    console.log("无改动：覆盖文件里已经是这样。");
    return;
  }
  console.log(diff.join("\n"));
  if (dryRun) {
    console.log("（--dry-run：未写入）");
    return;
  }
  const mode = statSync(target).mode & 0o777;
  const backup = backupPath(target);
  copyFileSync(target, backup);
  chmodSync(backup, mode);
  const temporary = `${target}.tmp-${process.pid}`;
  writeFileSync(temporary, text, { mode, flag: "wx" });
  chmodSync(temporary, mode);
  renameSync(temporary, target);
  console.log(`已写入 ${target}\n备份 ${backup}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    console.error(error.message);
    process.exit(2);
  }
}
