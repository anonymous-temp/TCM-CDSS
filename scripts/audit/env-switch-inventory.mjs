#!/usr/bin/env node
// 环境开关清单（第一一五轮 R06）：src/ 读了哪些环境变量、docker-compose.yml 透传了哪些、.env.example 说明了哪些。
//
// 用法：node scripts/audit/env-switch-inventory.mjs [输出.tsv]（缺省打到标准输出）。
// test:r1115-env-switches 读同一份结果做断言：compose 透传和 .env.example 写着的开关必须有读者。
//
// 读者按语法树认，不按正则扫文本（注释里写到的开关名不算读者）：
//  · 直接读：process.env.X / process.env["X"] / env.X、settings.X（参数缺省是 process.env 的那几个模块）；
//  · 间接读：名字写成字符串，交给读环境变量的函数（firstEnv([...])、budget("X")、按名字数组取 env[key]、envKey: "X"）。
//    间接读只认开关名前缀在 ENV_PREFIXES 里的字符串，免得把大写的原因码当开关。
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { composeEnvironmentEntries } from "../lib/compose-env.mjs";

const NAME = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$|^PORT$/;
const ENV_PREFIXES = /^(?:CDSS_|PRIMARY_|OPENAI_|BAILIAN_|DASHSCOPE_|QWEN_|DEEPSEEK_|EVIMED_|GLM_|CLINICAL_|M0\d_|CONTROLLED_|STRUCTURED_|TCM_|FORMULA_|POLARITY_|SYNDROME_|MEDICINE_|TONGUE_|AI_TEXT|CASE_SNAPSHOT|REASONING_|NEXT_PUBLIC_|EVIDENCE_|TRACE_DIR)/;
const ENV_OBJECTS = new Set(["process.env", "env", "environment", "settings"]);
// 写法像开关、其实不是环境变量的大写字符串。
const NOT_ENV = new Set(["CDSS_REVIEW_STATUS", "CDSS_SAFETY_ADVISORY", "FORMULA_STRUCTURE"]); // 页面/响应里的标记、处方结构占位

function walk(dir, pattern = /\.(?:ts|tsx|mjs|js)$/, out = []) {
  for (const name of readdirSync(dir)) {
    const file = path.join(dir, name);
    if (statSync(file).isDirectory()) walk(file, pattern, out);
    else if (pattern.test(name)) out.push(file);
  }
  return out;
}

/** 一个源文件里读到的开关名 → { direct: boolean, defaults: Set<string> }。 */
function readsIn(file) {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const found = new Map();
  const add = (name, direct, fallback) => {
    const entry = found.get(name) ?? { direct: false, defaults: new Set() };
    entry.direct ||= direct;
    if (fallback) entry.defaults.add(fallback);
    found.set(name, entry);
  };
  // 从读取点往外看一层（穿过 ?.trim()、toLowerCase()、括号），认出几种写得明白的缺省值。
  const fallbackOf = (node) => {
    let current = node;
    while (current.parent && (ts.isPropertyAccessExpression(current.parent) || ts.isCallExpression(current.parent) || ts.isParenthesizedExpression(current.parent) || ts.isNonNullExpression(current.parent))) {
      current = current.parent;
    }
    const parent = current.parent;
    if (!parent || !ts.isBinaryExpression(parent) || parent.left !== current) return undefined;
    const op = parent.operatorToken.kind;
    const right = parent.right.getText(source);
    if (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken) {
      return /^(?:"[^"]*"|'[^']*'|\d[\d_]*|true|false|[A-Z][A-Z0-9_]+)$/.test(right) ? right : undefined;
    }
    if (op === ts.SyntaxKind.ExclamationEqualsEqualsToken && right === '"false"') return "开（写 false 才关）";
    if (op === ts.SyntaxKind.EqualsEqualsEqualsToken && right === '"true"') return "关（写 true 才开）";
    if (op === ts.SyntaxKind.EqualsEqualsEqualsToken && right === '"on"') return "关（写 on 才开）";
    if (op === ts.SyntaxKind.ExclamationEqualsEqualsToken && right === '"off"') return "开（写 off 才关）";
    return undefined;
  };
  const visit = (node) => {
    if (ts.isPropertyAccessExpression(node) && NAME.test(node.name.text) && ENV_OBJECTS.has(node.expression.getText(source))) {
      add(node.name.text, true, fallbackOf(node));
    } else if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression) && ENV_OBJECTS.has(node.expression.getText(source))) {
      add(node.argumentExpression.text, true, fallbackOf(node));
    } else if (ts.isStringLiteralLike(node) && NAME.test(node.text) && ENV_PREFIXES.test(node.text) && !NOT_ENV.has(node.text)) {
      const parent = node.parent;
      // 出现在数组、函数参数或 envKey: 属性里才算间接读（拼进提示文案、对象键、比较值的不算）。
      const indirect = ts.isArrayLiteralExpression(parent) || (ts.isCallExpression(parent) && parent.arguments.includes(node)) ||
        (ts.isPropertyAssignment(parent) && parent.initializer === node && /env/i.test(parent.name.getText(source)));
      if (indirect) add(node.text, false);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** .env.example 里出现过的开关名（含注释掉的 `# NAME=` 行）。 */
function exampleNames(file = ".env.example") {
  const names = new Set();
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const match = /^\s*#?\s*([A-Z][A-Z0-9_]+)=/.exec(line);
    if (match && NAME.test(match[1])) names.add(match[1]);
  }
  return names;
}

export function envSwitchInventory(root = ".") {
  const at = (...parts) => path.join(root, ...parts);
  const readers = new Map();
  for (const file of walk(at("src"))) {
    for (const [name, info] of readsIn(file)) {
      const entry = readers.get(name) ?? { files: [], direct: false, defaults: new Set() };
      entry.files.push(path.relative(root, file));
      entry.direct ||= info.direct;
      for (const value of info.defaults) if (value !== '""' && value !== "''") entry.defaults.add(value);
      readers.set(name, entry);
    }
  }
  const compose = new Map(composeEnvironmentEntries(at("docker-compose.yml")).map(({ name, value }) => [name, value]));
  const composeText = readFileSync(at("docker-compose.yml"), "utf8");
  const example = exampleNames(at(".env.example"));
  // src 之外的读者：构建配置、镜像、compose 的健康检查命令、部署与构建脚本（测试脚本另算）。
  const outsideFiles = [at("next.config.ts"), at("Dockerfile"), ...walk(at("scripts"), /\.(?:ts|mjs|js|sh)$/).filter((file) => !/\/(?:test-|regress-|fixtures\/|audit\/)/.test(file))];
  const outsideText = outsideFiles.map((file) => [path.relative(root, file), readFileSync(file, "utf8")]);
  const healthcheck = composeText.slice(composeText.indexOf("healthcheck:"));
  const testText = walk(at("scripts")).filter((file) => /\/(?:test-|regress-)/.test(file)).map((file) => readFileSync(file, "utf8")).join("\n");
  const names = new Set([...readers.keys(), ...compose.keys(), ...example]);
  return [...names].sort().map((name) => {
    const entry = readers.get(name);
    const word = new RegExp(`(?<![A-Z0-9_])${name}(?![A-Z0-9_])`);
    const outside = [
      ...outsideText.filter(([, text]) => word.test(text)).map(([file]) => file),
      ...(word.test(healthcheck) && compose.has(name) ? ["docker-compose.yml（healthcheck）"] : []),
      ...(composeText.includes(`\${${name}:`) || composeText.includes(`\${${name}}`) ? ["docker-compose.yml（插值）"] : []),
    ];
    return {
      name,
      srcFiles: entry ? entry.files.length : 0,
      readers: entry?.files ?? [],
      readKind: !entry ? "无" : entry.direct ? "直接" : "间接",
      codeDefault: entry && entry.defaults.size ? [...entry.defaults].join(" / ") : "",
      outside,
      inCompose: compose.has(name),
      composeValue: compose.get(name) ?? "",
      inExample: example.has(name),
      setInTests: word.test(testText),
    };
  });
}

export function toTsv(rows) {
  const header = ["开关", "src 读者文件数", "读法", "代码缺省（静态可见）", "compose 透传", "compose 值", ".env.example 说明", "src 外读者", "测试里出现", "读者文件"];
  return [header, ...rows.map((row) => [row.name, row.srcFiles, row.readKind, row.codeDefault, row.inCompose ? "是" : "否", row.composeValue,
    row.inExample ? "是" : "否", row.outside.join(" "), row.setInTests ? "是" : "否", row.readers.join(" ")])]
    .map((cells) => cells.map((cell) => String(cell).replace(/[\t\n]/g, " ")).join("\t")).join("\n") + "\n";
}

if (process.argv[1] && import.meta.url === `file://${encodeURI(path.resolve(process.argv[1]))}`) {
  const rows = envSwitchInventory();
  const tsv = toTsv(rows);
  if (process.argv[2]) writeFileSync(process.argv[2], tsv);
  else process.stdout.write(tsv);
  const none = rows.filter((row) => !row.srcFiles && (row.inCompose || row.inExample));
  const notPassed = rows.filter((row) => row.srcFiles && !row.inCompose);
  process.stderr.write(`开关 ${rows.length} 个；compose/.env.example 里写着但 src 没有读者 ${none.length} 个；src 有读者但 compose 未透传 ${notPassed.length} 个。\n`);
}
