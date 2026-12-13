// 反证：逐条把「按字段修订」与排程的判据改坏，scripts/test-rebuild-m03-scoped-revision.mjs 必须变红；每条在临时目录里跑，不动工作区。
// 只复制两个纯模块与测试本身（几十 KB），不复制仓库。用法：node scripts/test-rebuild-m03-scoped-revision.cp.mjs
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const REVISION = "src/lib/m03-v2-revision.ts";
const SCHEDULE = "src/lib/m03-pre-model-schedule.ts";
const TEST = "scripts/test-rebuild-m03-scoped-revision.mjs";
const mutations = [
  ["M1 类型不同的修订值也并回", REVISION, `if (original !== undefined && original !== null && patch !== null && kindOf(original) !== kindOf(patch)) return { value: original, applied: false };`, ``],
  ["M2 逐项字段不要求数组等长", REVISION, `if (!Array.isArray(originalChild) || !Array.isArray(patchChild) || originalChild.length !== patchChild.length) return { value: original, applied: false };`, `if (!Array.isArray(originalChild) || !Array.isArray(patchChild)) return { value: original, applied: false };`],
  ["M3 并回时改动上一稿", REVISION, `return next.applied ? { value: { ...base, [segment.key]: next.value }, applied: true } : { value: original, applied: false };`, `return next.applied ? { value: Object.assign(base, { [segment.key]: next.value }), applied: true } : { value: original, applied: false };`],
  ["M4 不在可改字段里的路径也并回", REVISION, `  for (const target of new Set(targets)) {\n    const segments = parseRevisionTarget(target);`, `  for (const target of new Set([...targets, "overview.tcmDiseaseName", "therapy.overallMethod"])) {\n    const segments = parseRevisionTarget(target);`],
  ["M5 整体字段在路径中间也放行带下标的改动", REVISION, `return at === wanted.length - 1 || actual.index === undefined;`, `return true;`],
  ["M6 逐项字段不要求路径带下标", REVISION, `if (segment.each) return actual.index !== undefined;`, `if (segment.each) return true;`],
  ["M7 下标字段放行别的下标", REVISION, `if (segment.index !== undefined) return actual.index === segment.index;`, `if (segment.index !== undefined) return actual.index !== undefined;`],
  ["M8 采用条件不看改动是否越界", REVISION, `if (!input.changed.every((path) => pathWithinTargets(path, input.targets))) return { accepted: false, reason: "outside_targets" };`, ``],
  ["M9 采用条件不看 schema 新增违规", REVISION, `if (input.violationsAfter.some((violation) => !known.has(violation))) return { accepted: false, reason: "new_schema_violation" };`, ``],
  ["M10 没有改动也采用", REVISION, `if (input.changed.length === 0) return { accepted: false, reason: "unchanged" };`, ``],
  ["M11 问题条数相同也算变少", REVISION, `if (after.length >= before.length) return "findings_not_fewer";`, `if (after.length > before.length) return "findings_not_fewer";`],
  ["M12 新问题种类也放行", REVISION, `if (at < 0) return "new_finding_kind";`, `if (at < 0) continue;`],
  ["M13 数组长度变了不报改动", REVISION, `if (before.length !== after.length) return [prefix];`, `if (before.length !== after.length) return [];`],
  ["M14 任何 schema 违规都先按字段修订", REVISION, `if (violation.path === "/therapy/overallPrinciple") return true;`, `return true;`],
  ["M15 鉴别栏的其他违规也算可修订", REVISION, `if (violation.keyword === "minItems" && (violation.path`, `if ((violation.path`],
  ["M16 可改字段不去重", REVISION, "`【可改字段】\\n${[...new Set(input.targets)].map((item) => `- ${item}`).join(\"\\n\")}`", "`【可改字段】\\n${input.targets.map((item) => `- ${item}`).join(\"\\n\")}`"],
  ["M17 v2 排程不提前发证候重排", SCHEDULE, `const eagerRerank = eagerDependents ? polarity.then((negations) => tasks.rerank(negations)) : undefined;`, `const eagerRerank = undefined as Promise<Rerank> | undefined;`],
  ["M18 v2 排程不提前发流派条目", SCHEDULE, `const eagerLineage = eagerDependents\n    ? Promise.all`, `const eagerLineage = !eagerDependents\n    ? Promise.all`],
  ["M19 v1 排程也提前发（v1 次序被改）", SCHEDULE, `const eagerRerank = eagerDependents ? polarity.then`, `const eagerRerank = true ? polarity.then`],
  ["M20 提前发出的失败没人接", SCHEDULE, `  void eagerRerank?.catch(() => undefined);\n  void eagerLineage?.catch(() => undefined);\n`, ``],
];

const root = process.cwd();
const sandbox = mkdtempSync(join(tmpdir(), "cdss-m03-revision-cp-"));
process.on("exit", () => rmSync(sandbox, { recursive: true, force: true }));
for (const dir of ["src/lib", "scripts"]) mkdirSync(join(sandbox, dir), { recursive: true });
for (const file of [REVISION, SCHEDULE, TEST]) cpSync(resolve(root, file), join(sandbox, file));
symlinkSync(resolve(root, "node_modules"), join(sandbox, "node_modules"), "dir");
const run = () => spawnSync(process.execPath, [TEST], { cwd: sandbox, encoding: "utf8", timeout: 120_000 });
const clean = run();
if (clean.status !== 0) {
  console.error(`未变异的套件就没通过：\n${clean.stdout}\n${clean.stderr}`);
  process.exit(1);
}
let missed = 0;
for (const [name, file, from, to] of mutations) {
  const path = join(sandbox, file);
  const original = readFileSync(path, "utf8");
  if (original.split(from).length !== 2) {
    console.error(`? ${name}: 变异点不唯一或不存在`);
    missed += 1;
    continue;
  }
  try {
    writeFileSync(path, original.replace(from, to));
    const result = run();
    const caught = result.status !== 0;
    if (!caught) missed += 1;
    console.log(`${caught ? "caught" : "MISSED"} ${name}`);
  } finally {
    writeFileSync(path, original);
  }
}
console.log(missed ? `${missed} not caught` : `all ${mutations.length} mutations caught`);
process.exit(missed ? 1 : 0);
