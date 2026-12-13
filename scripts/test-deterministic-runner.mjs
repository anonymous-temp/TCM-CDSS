// 闸门执行器（scripts/lib/deterministic-runner.mjs）的单测：用假 spawn，不跑真实套件。
//
// 2026-11-30 起闸门可 2 路并行、可不中断（实测 375 个套件串行 15.7 分钟 → 并行 8.7 分钟零失败）。
// 并行出错的代价是闸门「看起来全绿」：漏跑套件、失败被后一个成功覆盖、内存不够时两个大套件同时起
// 被系统杀掉。这里逐项钉：并发上限、结果按登记顺序、fail-fast 不再启动新套件、不中断时汇总全部
// 失败、内存守卫让位但不卡死、运行态目录按序号区分、并行时失败输出整段打印而成功只打一行。
// 另以真实 CLI 钉参数自检（--jobs 越界、未知参数）与 --list 的回显。
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseJobs, runSuites } from "./lib/deterministic-runner.mjs";
import { FRESH_INVARIANT_ARTIFACT_READERS, requiredFixtureProblems } from "./lib/gate-local-state.mjs";

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks += 1;
  console.log(`✓ ${name}`);
};

await check("只在运行需要已提交夹具的套件前要求对应的非空文件", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "cdss-gate-inputs-"));
  const suite = "test:robustness-cases";
  const [relative] = FRESH_INVARIANT_ARTIFACT_READERS[suite];
  const file = path.join(dir, relative);
  const checkFiles = () => requiredFixtureProblems(dir, [suite]);
  try {
    assert.deepEqual(requiredFixtureProblems(dir, ["test:modern-case-corpus"]), []);
    assert.equal(checkFiles().length, 1);
    assert.ok(checkFiles()[0].includes(suite) && checkFiles()[0].includes(relative));
    mkdirSync(file, { recursive:true });
    assert.equal(checkFiles().length, 1);
    rmSync(file, { recursive:true });
    writeFileSync(file, "");
    assert.equal(checkFiles().length, 1);
    writeFileSync(file, "[]");
    assert.deepEqual(checkFiles(), []);
  } finally {
    rmSync(dir, {recursive:true,force:true});
  }
});

// 假 spawn：每个套件按表给退出码与耗时（用手动推进的「时钟」避免真实等待），记录并发峰值。
function fakeSpawner(plan, { trace = [] } = {}) {
  let active = 0;
  let peak = 0;
  const spawnSuite = ({ script, index, env, buffered }) => {
    active += 1;
    peak = Math.max(peak, active);
    trace.push({ event: "start", script, index, env, buffered, active });
    const { status = 0, delay = 5, output = `${script} output\n` } = plan[script] || {};
    return new Promise((resolve) => setTimeout(() => {
      active -= 1;
      trace.push({ event: "end", script });
      resolve({ status, signal: null, output });
    }, delay));
  };
  return { spawnSuite, trace, peak: () => peak };
}
const quiet = { log: () => {}, writeOutput: () => {} };

await check("1.1 并发不超过 jobs，全部跑到，结果按登记顺序", async () => {
  const selected = ["a", "b", "c", "d", "e"];
  const fake = fakeSpawner({ a: { delay: 20 }, b: { delay: 5 }, c: { delay: 15 }, d: { delay: 1 }, e: { delay: 3 } });
  const outcome = await runSuites({ selected, jobs: 2, spawnSuite: fake.spawnSuite, memAvailableMb: () => 99999, ...quiet });
  assert.equal(fake.peak(), 2, "two suites must actually overlap with jobs=2");
  assert.deepEqual(outcome.results.map((row) => row.script), selected, "results are reported in registry order");
  assert.deepEqual(outcome.failed, []);
  assert.deepEqual(outcome.skipped, []);
  assert.equal(outcome.exitCode, 0);
});

await check("1.2 jobs=1 时严格串行，并且输出直通（不缓存）", async () => {
  const fake = fakeSpawner({});
  await runSuites({ selected: ["a", "b", "c"], jobs: 1, spawnSuite: fake.spawnSuite, memAvailableMb: () => 99999, ...quiet });
  assert.equal(fake.peak(), 1);
  assert.ok(fake.trace.filter((row) => row.event === "start").every((row) => row.buffered === false),
    "sequential mode streams child output like the original gate");
});

await check("2.1 fail-fast：串行时首个失败后不再启动后面的套件", async () => {
  const fake = fakeSpawner({ b: { status: 3 } });
  const outcome = await runSuites({ selected: ["a", "b", "c", "d"], jobs: 1, spawnSuite: fake.spawnSuite, memAvailableMb: () => 99999, ...quiet });
  assert.deepEqual(fake.trace.filter((row) => row.event === "start").map((row) => row.script), ["a", "b"]);
  assert.deepEqual(outcome.failed, ["b"]);
  assert.deepEqual(outcome.skipped, ["c", "d"], "unstarted suites are reported as skipped, not silently passed");
  assert.equal(outcome.exitCode, 3, "exit code carries the failing suite's status");
});

await check("2.2 fail-fast：并行时失败后不再启动新套件，已在跑的跑完", async () => {
  const fake = fakeSpawner({ a: { status: 1, delay: 2 }, b: { delay: 20 } });
  const outcome = await runSuites({ selected: ["a", "b", "c", "d"], jobs: 2, spawnSuite: fake.spawnSuite, memAvailableMb: () => 99999, ...quiet });
  const started = fake.trace.filter((row) => row.event === "start").map((row) => row.script);
  assert.deepEqual(started, ["a", "b"], "no new suite starts after a failure in fail-fast mode");
  assert.ok(fake.trace.some((row) => row.event === "end" && row.script === "b"), "the suite already running is awaited");
  assert.deepEqual(outcome.results.map((row) => row.script), ["a", "b"]);
  assert.deepEqual(outcome.skipped, ["c", "d"]);
  assert.equal(outcome.exitCode, 1);
});

await check("3.1 不中断：跑完全部并列出所有失败；退出码取登记顺序上第一个失败", async () => {
  const fake = fakeSpawner({ b: { status: 2, delay: 15 }, d: { status: 5, delay: 1 } });
  const outcome = await runSuites({ selected: ["a", "b", "c", "d", "e"], jobs: 2, keepGoing: true, spawnSuite: fake.spawnSuite, memAvailableMb: () => 99999, ...quiet });
  assert.equal(fake.trace.filter((row) => row.event === "start").length, 5);
  assert.deepEqual(outcome.failed, ["b", "d"]);
  assert.deepEqual(outcome.skipped, []);
  assert.equal(outcome.exitCode, 2, "the first failure in registry order, even though d finished first");
});

await check("3.2 不中断＋串行同样跑完全部", async () => {
  const fake = fakeSpawner({ a: { status: 1 } });
  const outcome = await runSuites({ selected: ["a", "b", "c"], jobs: 1, keepGoing: true, spawnSuite: fake.spawnSuite, memAvailableMb: () => 99999, ...quiet });
  assert.deepEqual(outcome.results.map((row) => row.script), ["a", "b", "c"]);
  assert.deepEqual(outcome.failed, ["a"]);
});

await check("4.1 内存守卫：已有套件在跑且内存不够时不启动下一个", async () => {
  const fake = fakeSpawner({ a: { delay: 30 }, b: { delay: 30 }, c: { delay: 1 } });
  const outcome = await runSuites({ selected: ["a", "b", "c"], jobs: 2, minFreeMb: 1600, spawnSuite: fake.spawnSuite, memAvailableMb: () => 500, memoryPollMs: 5, ...quiet });
  assert.equal(fake.peak(), 1, "low memory degrades the parallel run to sequential instead of starting two large suites");
  assert.deepEqual(outcome.results.map((row) => row.script), ["a", "b", "c"], "and it still runs everything (no deadlock)");
});

await check("4.2 内存守卫：内存回升后恢复并行", async () => {
  let calls = 0;
  const fake = fakeSpawner({ a: { delay: 40 }, b: { delay: 40 } });
  await runSuites({ selected: ["a", "b"], jobs: 2, minFreeMb: 1600, spawnSuite: fake.spawnSuite,
    memAvailableMb: () => (++calls > 2 ? 4000 : 500), memoryPollMs: 2, ...quiet });
  assert.equal(fake.peak(), 2, "once memory recovers the second suite starts while the first still runs");
});

await check("5.1 每个套件的运行态环境按登记序号区分，并行时互不串", async () => {
  const fake = fakeSpawner({});
  await runSuites({ selected: ["a", "b", "c"], jobs: 3, spawnSuite: fake.spawnSuite, memAvailableMb: () => 99999,
    envForIndex: (index) => ({ CDSS_RUNTIME_DIR: `/tmp/gate/${index}` }), ...quiet });
  const dirs = fake.trace.filter((row) => row.event === "start").map((row) => row.env.CDSS_RUNTIME_DIR);
  assert.deepEqual(dirs.sort(), ["/tmp/gate/0", "/tmp/gate/1", "/tmp/gate/2"]);
});

await check("6.1 并行时成功只打一行、失败把整段输出打印出来", async () => {
  const lines = [];
  const written = [];
  const fake = fakeSpawner({ a: { output: "noise from a\n" }, b: { status: 1, output: "✗ 3.2 assertion text from b\n" } });
  await runSuites({ selected: ["a", "b"], jobs: 2, keepGoing: true, spawnSuite: fake.spawnSuite, memAvailableMb: () => 99999,
    log: (line) => lines.push(line), writeOutput: (text) => written.push(text) });
  assert.ok(lines.some((line) => /✓ a /.test(line)));
  assert.ok(lines.some((line) => /✗ b /.test(line)));
  assert.deepEqual(written, ["✗ 3.2 assertion text from b\n"], "only the failing suite's output is printed in parallel mode");
  assert.ok(lines.some((line) => line === JSON.stringify({ script: "b", status: 1, signal: null })), "the failure JSON line keeps the original format");
});

await check("6.2 spawn 自身抛错按失败计，不让整个闸门崩掉或当成通过", async () => {
  const outcome = await runSuites({ selected: ["a", "b"], jobs: 2, keepGoing: true, memAvailableMb: () => 99999, ...quiet,
    spawnSuite: ({ script }) => { if (script === "a") throw new Error("spawn ENOENT"); return { status: 0 }; } });
  assert.deepEqual(outcome.failed, ["a"]);
  assert.equal(outcome.exitCode, 1);
});

await check("7.1 --jobs 只收 1–16 的整数", async () => {
  assert.equal(parseJobs(undefined), 1);
  assert.equal(parseJobs("2"), 2);
  assert.equal(parseJobs("16"), 16);
  for (const bad of ["0", "17", "-1", "2.5", "abc", ""]) assert.equal(parseJobs(bad), null, `--jobs=${bad} must be rejected`);
});

const root = fileURLToPath(new URL("..", import.meta.url));
const runCli = (...cliArgs) => spawnSync(process.execPath, ["scripts/run-deterministic-regression.mjs", ...cliArgs], { cwd: root, encoding: "utf8" });

await check("7.2 真实 CLI：越界参数在开跑前自检里失败，--list 回显并行设置", async () => {
  for (const bad of [["--jobs=0"], ["--jobs=x"], ["--min-free-mb=-5"], ["--report="], ["--bogus"]]) {
    const run = runCli("--list", ...bad);
    assert.equal(run.status, 1, `${bad} must fail preflight`);
    assert.match(run.stderr, /开跑前自检失败/);
  }
  const listed = JSON.parse(runCli("--list", "--jobs=2", "--keep-going").stdout);
  assert.equal(listed.jobs, 2);
  assert.equal(listed.keepGoing, true);
  assert.ok(listed.selected.includes("test:deterministic-runner"), "this suite is registered in the gate");
  const plain = JSON.parse(runCli("--list").stdout);
  assert.equal(plain.jobs, 1, "the default stays sequential");
  assert.equal(plain.keepGoing, false, "the default stays fail-fast");
});

await check("7.3 真实 CLI：--only 两个套件并行跑通并写出逐套件报告", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "cdss-runner-report-"));
  try {
    const report = path.join(dir, "report.json");
    // 两个登记在闸门里、各约 0.3 秒、不读网络的套件。
    const run = runCli("--only=test:orchestration-clock,test:stage-outcome", "--jobs=2", "--keep-going", `--report=${report}`);
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stderr, /✓ test:orchestration-clock/);
    const written = JSON.parse(readFileSync(report, "utf8"));
    assert.equal(written.jobs, 2);
    assert.equal(written.results.length, 2);
    assert.ok(written.results.every((row) => row.status === 0 && Number.isFinite(row.ms)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

await check("8.1 本机状态自检：策略表本身不算读归档，真读归档的套件照样被拦", async () => {
  const { auditLocalStateReaders } = await import("./lib/gate-local-state.mjs");
  const dir = mkdtempSync(path.join(tmpdir(), "cdss-runner-audit-"));
  try {
    mkdirSync(path.join(dir, "scripts", "lib"), { recursive: true });
    mkdirSync(path.join(dir, "src"), { recursive: true });
    copyFileSync(fileURLToPath(new URL("./lib/gate-local-state.mjs", import.meta.url)), path.join(dir, "scripts", "lib", "gate-local-state.mjs"));
    writeFileSync(path.join(dir, "scripts", "runner.mjs"), 'import "./lib/gate-local-state.mjs";\n');
    writeFileSync(path.join(dir, "scripts", "test-spawns-runner.mjs"),
      'import { spawnSync } from "node:child_process";\nspawnSync(process.execPath, ["scripts/runner.mjs"]);\n');
    // 路径在运行时拼出来：本文件自己若写着归档字面量，会被同一个自检当成读归档。
    const archivePath = `${"artifact"}s/local-only.json`;
    writeFileSync(path.join(dir, "scripts", "test-reads-archive.mjs"),
      `import { readFileSync } from "node:fs";\nreadFileSync("${archivePath}", "utf8");\n`);
    const npmScripts = { "test:spawns-runner": "node scripts/test-spawns-runner.mjs", "test:reads-archive": "node scripts/test-reads-archive.mjs" };
    const problems = auditLocalStateReaders(dir, npmScripts, Object.keys(npmScripts)).filter((line) => /^test:(spawns-runner|reads-archive):/.test(line));
    assert.equal(problems.some((line) => line.startsWith("test:spawns-runner:")), false, "a suite that only reaches the policy table is not an archive reader");
    assert.ok(problems.some((line) => line.startsWith("test:reads-archive:") && line.includes(archivePath)),
      "the exemption is narrow: a suite that really reads the local archive is still flagged");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

console.log(JSON.stringify({ suite: "deterministic-runner", checks, failures: 0 }));
