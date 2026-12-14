// 反证：逐条把开方调用减量（G7）的改动改坏，独立测试必须变红；改动只落在临时副本里，原树不动（单进程、串行）。
// 用法：JITI_FS_CACHE=false node scripts/test-rebuild-g7-m04-call-budget.cp.mjs [M1,M5]
import { readFileSync, writeFileSync, mkdtempSync, rmSync, cpSync, mkdirSync, symlinkSync, realpathSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";

const CAUTION = "src/lib/herb-caution-check.server.ts";
const AUTHORING = "src/lib/m04-modification-authoring.server.ts";
const FIT = "src/lib/m04-modification-fit.server.ts";
const DELIVERY = "src/lib/m04-final-delivery.server.ts";
const ROUTE = "src/app/api/diagnosis/prescribe/route.ts";
const POLICY = "src/lib/m04-v2-policy.ts";
const ONCE = "src/lib/m04-request-once.ts";
const TEST = "scripts/test-rebuild-g7-m04-call-budget.mjs";

// [名称, 只跑哪些检查, [[文件, 原文, 改成], ...]]
const mutations = [
  ["M1 使用注意只要一家说适用就算（双模型要求失效）", "A5", [[CAUTION,
    `if (!second.has(finding.id) || !herbCautionFindingGrounded(finding, recordText)) continue;`,
    `if (!herbCautionFindingGrounded(finding, recordText)) continue;`]]],
  ["M2 引文不必落在病历上", "A5", [[CAUTION,
    `if (!finding.applies || finding.quote.length < 2 || finding.quote.length > 160 || finding.mention.length < 2 || !finding.quote.includes(finding.mention)) return false;`,
    `if (finding.applies) return true;`]]],
  ["M3 没答出来的条目记成「不适用」（失败被当成结论）", "A6", [[CAUTION,
    `      if (!result || batch.signal?.aborted) return;`,
    `      if (!result || batch.signal?.aborted) { for (const condition of conditions) answers.set(condition.key, { applies: false }); return; }`]]],
  ["M4 再问一次没命中就撤销已判适用的条目", "A4", [[CAUTION,
    `= previous?.applies ? previous`,
    `= finding && previous?.applies ? previous`]]],
  ["M5 药表变了也沿用旧的取舍建议", "A4", [[CAUTION,
    `planKey: needsPlan ? planKeyOf(condition.herbs, regimen, therapy) : ""`,
    `planKey: ""`]]],
  ["M6 条件名相同就并成一条（丢掉另一味药的教材原句）", "A10", [[CAUTION,
    "const conditionKey = (condition: string, raw: string) => `${condition}\\u0000${raw}`;",
    "const conditionKey = (condition: string, raw: string) => condition || raw;"]]],
  ["M7 不带 defer 的核对不放行攒着的那一批", "A7", [[CAUTION,
    `    else if (!deferMs) release();`,
    `    else if (!deferMs) void 0;`]]],
  ["M8 合批时限形同虚设（一直等）", "A7", [[CAUTION,
    `batch.timer = setTimeout(release, deferMs);`,
    `batch.timer = setTimeout(release, deferMs * 100);`]]],
  ["M9 不同病历共用一个会话", "A8", [[CAUTION,
    `let session = sessions.get(recordText);`,
    `let session = sessions.values().next().value as HerbCautionSession | undefined;`]]],
  ["M10 合批时把主方那一批的条目挤掉", "A2", [[CAUTION,
    `      else batch.rows.set(group.key, { condition: group.condition, raw: group.raw, herbs: [...group.herbs] });`,
    `      else { if (batch.checks > 1) batch.rows.clear(); batch.rows.set(group.key, { condition: group.condition, raw: group.raw, herbs: [...group.herbs] }); }`]]],
  ["M11 问过的条件不复用（每次重问）", "A3", [[CAUTION,
    `      if (answered(group)) { counters.reused += 1; continue; }`,
    `      if (false) { counters.reused += 1; continue; }`]]],
  ["M12 v1 也开减量（v1 行为被改）", "A9,B2,B5", [[POLICY,
    `return pipelineMode(env) === "v2" && env.CDSS_M04_V2_CALL_BUDGET?.trim().toLowerCase() !== "off";`,
    `return env.CDSS_M04_V2_CALL_BUDGET?.trim().toLowerCase() !== "off";`]]],
  ["M13 减量开关关不掉", "A9,B2", [[POLICY,
    `return pipelineMode(env) === "v2" && env.CDSS_M04_V2_CALL_BUDGET?.trim().toLowerCase() !== "off";`,
    `return pipelineMode(env) === "v2";`]]],
  ["M14 专写：前面的行没过也不补问备选（少交付）", "B1,B2", [[AUTHORING,
    `  for (let wave = 0; wave <= compiledNew.length + 1; wave += 1) {`,
    `  for (let wave = 0; wave < 1; wave += 1) {`]]],
  ["M15 专写：开着减量仍全部复核（减量失效）", "B2", [[AUTHORING,
    `(callBudget ? selectDelivered(standing()).rows : compiledNew).filter(`,
    `(compiledNew).filter(`]]],
  ["M16 专写：没复核过的行也交付", "B1,B2", [[AUTHORING,
    `  const newRows = withoutCautionHits(compiledNew.filter((row) => verdicts.get(row) === true), cautionResult.hits || []);`,
    `  const newRows = withoutCautionHits(compiledNew.filter((row) => verdicts.get(row) !== false), cautionResult.hits || []);`]]],
  ["M17 专写：新行不再核教材使用注意", "B2", [[AUTHORING,
    `  const newRows = withoutCautionHits(compiledNew.filter((row) => verdicts.get(row) === true), cautionResult.hits || []);`,
    `  const newRows = compiledNew.filter((row) => verdicts.get(row) === true);`]]],
  ["M18 专写：预排时不看使用注意（被拦的行占着名额，接替的行没人问）", "B1", [[AUTHORING,
    `  const standing = () => withoutCautionHits(compiledNew.filter((row) => !verdicts.has(row) || verdicts.get(row) === true), cautionResult.hits || []);`,
    `  const standing = () => compiledNew.filter((row) => !verdicts.has(row) || verdicts.get(row) === true);`]]],
  ["M19 补位：前面的提名没过也不补核备选", "B4", [[FIT,
    `    for (let wave = 0; wave <= eligible.length + 1; wave += 1) {`,
    `    for (let wave = 0; wave < 1; wave += 1) {`]]],
  ["M20 补位：使用注意命中的提名照样交付", "B4", [[FIT,
    `verdicts.get(row) === true && Boolean(cautionResult.kept?.includes(row))`,
    `verdicts.get(row) === true`], [FIT,
    `(!cautionResult.kept || cautionResult.kept.includes(row))`,
    `true`]]],
  ["M21 补位：v1 也走按需复核（v1 调用序列被改）", "B5", [[FIT,
    `  if (m04V2CallBudgetEnabled()) {\n    // v2 调用减量：两次提名照旧`,
    `  if (true) {\n    // v2 调用减量：两次提名照旧`]]],
  ["M22 补位：过不了编译判据的提名仍送复核与使用注意核对（减量失效）", "B4,B5", [[FIT,
    `      && Boolean(topUpModificationRow(row, { triggerQuotes: context.triggerQuotes, prior: context.prior!, caseState: context.caseState, candidateHerbNames: standaloneTaken, baseHerbNames: herbs, existingTriggers: existing })));`,
    `      && Boolean(row));`]]],
  ["M23 补位：不用本次请求共用的会话（主方问过的条件重问）", "B6", [[FIT,
    `const session = herbCautionSessionFor(context.prior, context.recordText);`,
    `const session = herbCautionSessionFor({}, context.recordText);`]]],
  ["M24 路由：主方那一批不等专写（不合批）", "C author-4-rows", [[ROUTE,
    `{ deferMs: m04ModificationAuthoringExpected(content) ? m04CautionMergeWaitMs() : 0 }`,
    `{ deferMs: 0 }`]]],
  ["M25 路由：会话归属对不上（专写的新加味另起一批）", "C author-4-rows", [[ROUTE,
    `const cautionSession = callBudget ? herbCautionSessionFor(signedPriorReasoning, structuredClinicalContext) : undefined;`,
    `const cautionSession = callBudget ? herbCautionSessionFor({}, structuredClinicalContext) : undefined;`]]],
  ["M26 专写落定后不放行（主方那一批白等到时限）", "C 合批不拖慢", [[DELIVERY,
    `    if (m04V2CallBudgetEnabled()) void authoring.then(() => herbCautionSessionFor(context.prior, context.recordText).release());`,
    ``], [ROUTE,
    `        if (cautionSession) void work.then(() => cautionSession.release(), () => cautionSession.release());`,
    ``], [AUTHORING,
    `compiledNew.length || callBudget ? cautions(`,
    `compiledNew.length ? cautions(`]]],
  ["M27 路由：开着减量时不再核主方的使用注意", "C caution-hits,C main-2-conditions", [[ROUTE,
    `          ? cautionSession.check(content, transformSignal, { deferMs: m04ModificationAuthoringExpected(content) ? m04CautionMergeWaitMs() : 0 })`,
    `          ? Promise.resolve([])`]]],
  ["M28 没算出来的结果也留着（失败被当成结论）", "A11", [[ONCE,
    `void started.then((result) => { if (result === undefined) forget(); }, forget);`,
    `void started.then(() => {}, forget);`]]],
  ["M29 失败的留着不重算", "A11", [[ONCE,
    `void started.then((result) => { if (result === undefined) forget(); }, forget);`,
    `void started.then((result) => { if (result === undefined) forget(); }, () => {});`]]],
  ["M30 不按键区分（内容不同也复用）", "A11", [[ONCE,
    `  const known = memo.get(key);`,
    `  const known = memo.values().next().value as Promise<T | undefined> | undefined;`]]],
  ["M31 关掉减量也复用治疗项目核对（v1 行为被改）", "A11", [[ROUTE,
    `return callBudget ? onceInRequest(cardReviewsByCards, JSON.stringify(cards), review) : review();`,
    `return onceInRequest(cardReviewsByCards, JSON.stringify(cards), review);`]]],
];

const selected = process.argv[2]?.split(",");
const sandbox = mkdtempSync(join(tmpdir(), "cdss-mutation-"));
process.on("exit", () => rmSync(sandbox, { recursive: true, force: true }));
// 只复制要改坏的源码、测试及其夹具；大表和依赖只读挂进去（与 scripts/lib/rebuild-test-copy.mjs 同一做法）。
mkdirSync(join(sandbox, "src"));
for (const name of ["src/lib", "src/app", "src/components", "src/proxy.ts", "scripts/fixtures/r1064-m04", TEST, "tsconfig.json", "package.json"]) {
  mkdirSync(dirname(join(sandbox, name)), { recursive: true });
  cpSync(name, join(sandbox, name), { recursive: true });
}
for (const name of ["src/data", "node_modules"]) symlinkSync(realpathSync(name), join(sandbox, name), "dir");
process.chdir(sandbox);
// 本机内存紧：每次起子进程前等可用内存回到 3GiB 以上（最多等 15 分钟），等不到就停，不硬跑。
const availableMb = () => Number(/MemAvailable:\s+(\d+)/u.exec(readFileSync("/proc/meminfo", "utf8"))?.[1] || 0) / 1024;
function waitForMemory() {
  for (let waited = 0; availableMb() < 3_100; waited += 10) {
    if (waited >= 900) { console.error(`可用内存 ${Math.round(availableMb())}MB 不足 3GiB，已等 15 分钟，停止（已跑的结果见上）`); process.exit(2); }
    spawnSync("sleep", ["10"]);
  }
}
const runTest = (only) => {
  waitForMemory();
  return spawnSync(process.execPath, ["--max-old-space-size=1536", TEST, ...(only ? [`--only=${only}`] : [])],
    { encoding: "utf8", timeout: 900_000, env: { ...process.env, JITI_FS_CACHE: "false" } });
};

let missed = 0;
for (const [name, only, edits] of mutations) {
  if (selected && !selected.some((id) => name.startsWith(`${id} `))) continue;
  const originals = new Map();
  try {
    let applicable = true;
    for (const [file, from, to] of edits) {
      const current = readFileSync(file, "utf8");
      if (!originals.has(file)) originals.set(file, current);
      if (current.split(from).length !== 2) { applicable = false; console.error(`? ${name}: 变异点不唯一或不存在（${file}）`); break; }
      writeFileSync(file, current.replace(from, to));
    }
    if (!applicable) { missed += 1; continue; }
    const run = runTest(only);
    const output = run.stdout + run.stderr;
    const caught = run.status !== 0 && /✗|AssertionError/u.test(output);
    if (!caught) missed += 1;
    const failed = output.split("\n").filter((line) => line.startsWith("✗")).map((line) => line.slice(2, 26)).join(" | ");
    console.log(`${caught ? "caught" : "MISSED"} ${name}  ${failed.slice(0, 120)}${caught ? "" : `  (exit ${run.status}${run.error ? `, ${run.error.message}` : ""})`}`);
  } finally {
    for (const [file, original] of originals) writeFileSync(file, original);
  }
}
// 还原后在副本里跑同一组检查应全绿（确认红是变异造成的，不是副本本身）。
if (!selected) {
  const clean = runTest("A,B0,B2,B5");
  if (clean.status !== 0) { missed += 1; console.error(`副本未变异时不绿：\n${(clean.stdout + clean.stderr).slice(-1500)}`); }
}
console.log(missed ? `${missed} not caught` : "all mutations caught");
process.exit(missed ? 1 : 0);
