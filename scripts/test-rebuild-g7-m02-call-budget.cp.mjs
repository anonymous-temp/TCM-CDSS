// 反证：逐条把 G7 改动改坏，独立测试必须变红；每条跑完立即还原（单进程、串行）。
// 用法：node scripts/test-rebuild-g7-m02-call-budget.cp.mjs
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { spawnSync, execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROUTE = "src/app/api/diagnosis/question/route.ts";
const BUDGET = "src/lib/m02-call-budget.ts";
const PREFETCH = "src/lib/stage-prefetch.server.ts";
const mutations = [
  ["M1 v2 也全部预核（lazy 失效）", BUDGET, `return pipelineMode(env) === "v2" ? "lazy" : "eager";`, `return "eager";`],
  ["M2 v1 也懒核（v1 行为被改）", BUDGET, `return pipelineMode(env) === "v2" ? "lazy" : "eager";`, `return "lazy";`],
  ["M3 懒核时从不补核（兜底题丢失）", ROUTE, `    if (!pending) {\n      pending = (async () => {`, `    if (!pending) return undefined;\n    if (!pending) {\n      pending = (async () => {`],
  ["M4 懒核绕过重复核对", ROUTE, `const failed = await questionIdsFailingNarrowChecks(content, sourceText, raw, signal, checkContext);\n        const usable`, `const failed: string[] = [];\n        const usable`],
  ["M5 预核集合去掉急症/优先评估的 settled 兜底题", BUDGET, `return input.urgentOrPriority && input.serverPlans.includes(input.settledFallback) ? [input.settledFallback] : [];`, `return [];`],
  ["M6 预核集合不认 serverPlans 边界", BUDGET, `input.urgentOrPriority && input.serverPlans.includes(input.settledFallback)`, `input.urgentOrPriority`],
  ["M7 on_failure 不补发第二份", ROUTE, `if (!selected.plan?.modelOwned && consensusMode === "on_failure" && !signal.aborted) {`, `if (false) {`],
  ["M8 on_failure 也并行发第二份", ROUTE, `const secondSample = consensusMode === "parallel" ? sampleSecond() : undefined;`, `const secondSample = consensusMode !== "off" ? sampleSecond() : undefined;`],
  ["M9 v1 缺省共识也改成 on_failure（v1 行为被改）", BUDGET, `return pipelineMode(env) === "v2" ? "on_failure" : "parallel";`, `return "on_failure";`],
  ["M14 v2 缺省共识回到并行（每例多一份主生成）", BUDGET, `return pipelineMode(env) === "v2" ? "on_failure" : "parallel";`, `return "parallel";`],
  ["M16 全部重抽时仍当作有读者（预取白发）", PREFETCH, `return !(scope?.fresh && process.env.CDSS_REGENERATE_FRESH_SCOPE === "all");`, `return true;`],
  ["M17 只开模型调用记忆时一律不预取（普通请求丢了预取）", PREFETCH, `if (!modelCallMemoEnabled()) return false;`, `return false;`],
  ["M15 显式 parallel 在 v2 下不生效", BUDGET, `if (value === "on_failure" || value === "parallel") return value;`, `if (value === "on_failure") return value;`],
  ["M10 去掉并行共识", ROUTE, `const secondSample = consensusMode === "parallel" ? sampleSecond() : undefined;`, `const secondSample = undefined;`],
  ["M11 补发的第二份不采用", ROUTE, `if (late?.modelOwned) selected = { source: "second", plan: late };`, `void late;`],
  ["M12 v2 的 eager 覆盖失效", BUDGET, `if (value === "eager" || value === "lazy") return value;`, `if (value === "lazy") return value;`],
  ["M13 已有模型题就漏读优先评估题", ROUTE, `(urgent || priority) && await reviewFallback(settledFallback);`, `undefined;`],
];

const sandbox = mkdtempSync(join(tmpdir(), "cdss-mutation-"));
process.on("exit", () => rmSync(sandbox, { recursive: true, force: true }));
execFileSync(process.execPath, ["scripts/lib/rebuild-test-copy.mjs", sandbox]);
process.chdir(sandbox);
execFileSync(process.execPath, ["scripts/test-rebuild-g7-m02-call-budget.mjs"], {stdio: "pipe"});
let missed = 0;
for (const [name, file, from, to] of mutations) {
  const original = readFileSync(file, "utf8");
  if (original.split(from).length !== 2) {
    console.error(`? ${name}: 变异点不唯一或不存在`);
    missed += 1;
    continue;
  }
  try {
    writeFileSync(file, original.replace(from, to));
    const run = spawnSync(process.execPath, ["--max-old-space-size=2048", "node_modules/.bin/jiti", "scripts/test-rebuild-g7-m02-call-budget.mjs"], { encoding: "utf8", timeout: 300_000 });
    const caught = run.status === 1 && /✗|AssertionError/u.test(run.stdout + run.stderr);
    if (!caught) missed += 1;
    const firstFail = (run.stdout + run.stderr).split("\n").filter((line) => line.startsWith("✗")).map((line) => line.slice(2, 5)).join(" ");
    console.log(`${caught ? "caught" : "MISSED"} ${name}  ${firstFail.slice(0, 80)}`);
  } finally {
    writeFileSync(file, original);
  }
}
console.log(missed ? `${missed} not caught` : "all mutations caught");
process.exit(missed ? 1 : 0);
