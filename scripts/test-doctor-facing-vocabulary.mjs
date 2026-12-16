// 内部口径词不得出现在医生看得到的文案里（甲方 2026-08-12）。
//
// 甲方原话：「页面仍显示『剂量来源：受治理知识库边界校验』…你要求知识库不对用户展示，
// 这句话也应删除或改为『剂量已完成规则校验』」。
//
// 上一轮只改了甲方点名的那一句是不够的：全仓扫下来有 7 处会渲染给医生看的串带着
// 知识库 / 受治理 / 闭集 / 受控 这类内部口径词，分布在三个出口，而且各写各的——
// 服务端 Markdown 有一道净化器在改写这类词，但它归一到的目标恰恰还是「中药知识库」；
// 医生页面上那几处是写死的字符串，从来不经过那道净化器。
//
// 判据落在**源码的字符串字面量**上，而不是某一次输出的抽样：注释先剥掉（注释里必须
// 能自由讨论内部机制，那正是本仓库的记录方式），剩下的引号内文本一个都不许带这些词。
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// 顶层 await import：与其余套件同一写法，交给 jiti 解析 TS 与无扩展名的相对导入。
// （result-display-policy 的剂量来源中文名已随页面精简删除，2026-10-21。）

const failures = [];
let checks = 0;
const check = (name, fn) => {
  checks++;
  try { fn(); } catch (error) { failures.push({ name, message: error?.message || String(error) }); }
};

// 判据的范围本身错过一次（2026-08-12 部署后线上实测）：上一版只列了 4 个「我认为是出口」的
// 文件，于是 m04-proposal-compiler 写进 verificationReasons 的
// 「受治理剂量边界 2-10g 已用于生成后校验」照样印到了医生面前，闸门全绿。
// 判据改成**扫全部应用源码**，再显式豁免「这份字符串是喂给模型的提示词，不是给人看的」。
// 豁免必须逐个文件写清理由——新文件默认被扫到，红了就得有人做一次分类，
// 而不是像上一版那样默认漏掉。
const SCAN_ROOTS = ["src/lib", "src/app"];

/**
 * 提示词专用模块：这些文件里的中文串是发给模型的指令与上下文，医生看不到。
 * 内部口径词在这里是**必要的**——它正是在告诉模型「这条数据的治理边界是什么」。
 */
const PROMPT_ONLY_FILES = new Set([
  // M1 实跑后逐串核读：S2 新模块的中文仅为内部模型提示词，未进入医生文案。
  "src/lib/m03-tcm-conclusion.ts",                       // 首步结论记录的闭集/引文指令
  "src/lib/m03-tcm-check-adapters.server.ts",             // 结论核对的提议/确认指令
  "src/lib/diagnosis-prompts.ts",                        // M01–M05 提示词本体
  "src/lib/structured-clinical-repair.ts",               // 修复轮指导语
  "src/lib/controlled-semantic-normalization.server.ts", // 术语归一提示词
  "src/lib/drug-inventory.server.ts",                    // 院内库存提示词上下文
  "src/lib/tcm-clinical-decision-cards.ts",              // 决策卡片提示词上下文
  "src/lib/diagnosis-api.ts",                            // 结构化合同提示词
  "src/lib/cdss-evidence-context.ts",                    // 证据上下文提示词
  "src/lib/syndrome-hypothesis-rerank.server.ts",        // 证候候选重排提示词
  // 内部口径词**检测器**：它必须含有这些词才能把它们从可见正文里找出来。
  "src/lib/m03-therapy-lock.ts",
  // R47: 已先跑旧断言；这两处命中均为内部两步提案/核对提示词，W11另钉提案不能进入NDJSON。
  "src/lib/m03-tcm-conclusion.ts",
  "src/lib/m03-tcm-check-adapters.server.ts",
]);

// 内部口径词。这些是我们自己的实现语汇，医生不需要、也不该在结论里读到。
const INTERNAL_VOCABULARY = /知识库|受治理|闭集|受控词表|\bKB\b/;

/**
 * 剥掉注释后取出所有字符串字面量。
 *
 * 不做完整 TS 解析——判据只需要「引号里的中文文案」，而正则替换里的中文
 * （净化器的 /…/ 模式）不在引号内，天然不会被扫到。
 */
function stringLiteralsOf(source) {
  const withoutComments = source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .map((line) => line.replace(/(^|[^:"'`\\])\/\/.*$/, "$1"))
    .join("\n");
  const literals = [];
  const patterns = [/"((?:[^"\\\n]|\\.)*)"/g, /'((?:[^'\\\n]|\\.)*)'/g, /`((?:[^`\\]|\\.)*)`/g];
  for (const pattern of patterns) {
    let match;
    while ((match = pattern.exec(withoutComments))) literals.push(match[1]);
  }
  return literals;
}

function sourceFilesUnder(rootRelative) {
  const root = fileURLToPath(new URL(`../${rootRelative}`, import.meta.url));
  const found = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      if (/\.tsx?$/.test(entry.name)) found.push(full);
    }
  };
  walk(root);
  return found;
}

// 术语映射提示从服务端调用方拆出。只认该函数直接返回数组的首句，每个模块最多一次。
// 同一句在别处出现、同一文件另加文案或页面引入提示词仍应失败。
const terminologyModule = "src/lib/m03-terminology-prompt.ts";
const terminologyCaller = "src/lib/controlled-semantic-normalization.server.ts";
const instruction = "你是受控临床术语闭集映射器，不负责诊断，不得生成候选集外的术语。";
function vocabularyFindings(relative, source) {
  const findings = [];
  if (/(?:^|\/)m03-terminology-prompt(?:\.ts)?["'`]/m.test(source) &&
      (relative !== terminologyCaller || !/role:\s*"user",\s*content:\s*semanticPrompt\(targets\)/.test(source))) {
    findings.push(`${relative}：术语提示词被非预期出口引用`);
  }
  if (relative === terminologyModule) {
    source = source.replace(/(export function semanticPrompt\([^{}]+\): string\s*\{\s*return\s*\[\s*)"([^"\n]*)"/,
      (full, start, first) => first === instruction ? start + '""' : full);
  }
  if (!PROMPT_ONLY_FILES.has(relative)) {
    for (const literal of stringLiteralsOf(source)) {
      if (/[一-鿿]/.test(literal) && INTERNAL_VOCABULARY.test(literal)) findings.push(`${relative}：「${literal.slice(0, 60)}」`);
    }
  }
  return findings;
}

check("术语映射指令只允许出现在服务端模型入口", () => {
  const source = readFileSync(fileURLToPath(new URL("../" + terminologyModule, import.meta.url)), "utf8");
  assert.ok(source.includes(instruction));
  assert.deepEqual(vocabularyFindings(terminologyModule, source), []);
  const screen = "src/app/diagnosis/DiagnosisClient.tsx";
  for (const [file, text] of [
    [screen, source],
    [screen, 'import { semanticPrompt } from "@/lib/m03-terminology-prompt"'],
    [terminologyCaller, 'export { semanticPrompt } from "./m03-terminology-prompt"'],
    [terminologyModule, source + '\nexport const label = "知识库";'],
    [terminologyModule, source + '\nexport const label = "' + instruction + '";'],
    [terminologyModule, source.replace("semanticPrompt(", "label(")],
  ]) assert.ok(vocabularyFindings(file, text).length > 0, file);
});

check("① 医生可见文案里不得出现内部口径词", () => {
  const repoRoot = fileURLToPath(new URL("..", import.meta.url));
  const offenders = [];
  for (const absolute of SCAN_ROOTS.flatMap(sourceFilesUnder)) {
    const relative = absolute.slice(repoRoot.length).replace(/\\/g, "/");
    const source = readFileSync(absolute, "utf8");
    offenders.push(...vocabularyFindings(relative, source));
  }
  assert.deepEqual(offenders, [], `以下文案会渲染给医生，但带着内部口径词：\n  ${offenders.join("\n  ")}`);
});

// ② doseSource 可见中文名：2026-10-21 医生页面不再逐味列剂量来源，doseSourceLabelForDisplay 无出口而删除
// （src/lib/clinician-page-view.ts）。若以后哪个出口重新显示剂量来源，先把统一投影加回来，不得内联三元映射。
check("② 页面不显示剂量来源，也没有内联一份 doseSource → 中文名的映射", () => {
  const client = readFileSync(fileURLToPath(new URL("../src/app/diagnosis/DiagnosisClient.tsx", import.meta.url)), "utf8");
  assert.ok(!/herb\.doseSource/.test(client), "医生页面又在逐味显示剂量来源");
  assert.ok(!/doseSource\s*===\s*"governed_boundary"\s*\?/.test(client), "医生页面又内联了一份 doseSource → 中文名的映射");
});

check("③ 机器取值不得被改动：doseSource 枚举是 HIS 出参契约", () => {
  const his = readFileSync(fileURLToPath(new URL("../src/lib/his-scheme.ts", import.meta.url)), "utf8");
  for (const value of ["governed_boundary", "classical_source"]) {
    assert.ok(his.includes(`"${value}"`), `HIS 出参丢了机器取值 ${value}——改可见文案不得改枚举`);
  }
});

if (failures.length > 0) {
  console.error(JSON.stringify({ suite: "doctor-facing-vocabulary", failures }, null, 2));
  process.exit(1);
}
console.log(JSON.stringify({ suite: "doctor-facing-vocabulary", checks, failures: 0 }));
