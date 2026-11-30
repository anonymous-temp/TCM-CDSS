// 确定性闸门的执行器：按登记顺序跑套件，可并行、可不中断，带内存守卫。
//
// 为什么拆出来（2026-11-30）：一轮从开改到上线约 4 小时，闸门串行 375 个套件实测 15.7 分钟、
// 2 路并行 8.7 分钟零失败（单套件内存峰值 ≤1.4GB，本机 4 核 7GB）。闸门第一遍 53 分钟里一半是
// 与测量任务抢机器；fail-fast 又让「旧套件钉着旧行为」这类失败一次只暴露一个、改一个重跑一遍。
// 执行逻辑放在这里以便用假 spawn 单测（test:deterministic-runner），CLI 只负责参数与自检。
//
// 约定：
//  - jobs=1 且不 keepGoing：与原闸门完全一致——逐个跑、输出直通、首个失败即停。
//  - jobs>1：子进程输出先缓存，成功只打一行，失败时整段打印；结果按登记顺序汇总。
//  - keepGoing：跑完全部再汇总所有失败；否则首个失败后不再启动新套件（已在跑的跑完）。
//  - 内存守卫：已有套件在跑时，可用内存低于 minFreeMb 不启动下一个，等到够了或前一个跑完
//    （没有在跑的套件时照常启动，所以最坏退化成串行，不会卡死）。共享机上并发跑闸门曾被
//    内存回收直接杀掉、日志为空、无退出码，看起来像跑完了。
//  - 每个套件拿到的运行态目录按登记序号区分（由调用方的 envForIndex 决定），并行时互不串。
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";

export function parseJobs(value) {
  if (value === undefined) return 1;
  if (!/^[1-9]\d*$/.test(value)) return null;
  const jobs = Number(value);
  return jobs <= 16 ? jobs : null;
}

export function readMemAvailableMb() {
  try {
    const line = readFileSync("/proc/meminfo", "utf8").split("\n").find((row) => row.startsWith("MemAvailable:"));
    const kb = Number(line?.match(/(\d+)/)?.[1]);
    return Number.isFinite(kb) ? Math.floor(kb / 1024) : Infinity;
  } catch {
    return Infinity;
  }
}

// 真实执行：npm run <script>。buffered 时收集输出，否则直通到当前终端。
export function spawnNpmSuite({ script, cwd, env, buffered }) {
  return new Promise((resolve) => {
    const child = spawn("npm", ["run", script], {
      cwd,
      env,
      stdio: buffered ? ["ignore", "pipe", "pipe"] : "inherit",
    });
    const chunks = [];
    if (buffered) {
      child.stdout.on("data", (chunk) => chunks.push(chunk));
      child.stderr.on("data", (chunk) => chunks.push(chunk));
    }
    child.on("error", (error) => resolve({ status: 1, signal: null, output: `${error.stack || error}\n` }));
    child.on("close", (status, signal) => resolve({ status, signal, output: Buffer.concat(chunks).toString("utf8") }));
  });
}

const formatSeconds = (ms) => `${(ms / 1000).toFixed(1)}s`;

export async function runSuites({
  selected,
  jobs = 1,
  keepGoing = false,
  minFreeMb = 1600,
  envForIndex = () => ({}),
  spawnSuite,
  memAvailableMb = readMemAvailableMb,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now = () => Date.now(),
  log = (line) => process.stderr.write(`${line}\n`),
  writeOutput = (text) => process.stderr.write(text),
  memoryPollMs = 2000,
}) {
  const buffered = jobs > 1;
  const results = new Array(selected.length);
  const running = new Set();
  let next = 0;
  let stopLaunching = false;

  const launch = (index) => {
    const script = selected[index];
    const startedAt = now();
    if (!buffered) log(`[deterministic] ${index + 1}/${selected.length} ${script}`);
    const task = Promise.resolve()
      .then(() => spawnSuite({ script, index, env: envForIndex(index), buffered }))
      .catch((error) => ({ status: 1, signal: null, output: `${error?.stack || error}\n` }))
      .then((outcome) => {
        const result = { script, index, status: outcome.status, signal: outcome.signal ?? null, ms: now() - startedAt };
        results[index] = result;
        if (result.status !== 0) {
          if (buffered) {
            log(`[deterministic] ${index + 1}/${selected.length} ✗ ${script} ${formatSeconds(result.ms)}`);
            if (outcome.output) writeOutput(outcome.output.endsWith("\n") ? outcome.output : `${outcome.output}\n`);
          }
          log(JSON.stringify({ script, status: result.status, signal: result.signal }));
          if (!keepGoing) stopLaunching = true;
        } else if (buffered) {
          log(`[deterministic] ${index + 1}/${selected.length} ✓ ${script} ${formatSeconds(result.ms)}`);
        }
      })
      .finally(() => running.delete(task));
    running.add(task);
  };

  while (next < selected.length && !stopLaunching) {
    if (running.size >= jobs) {
      await Promise.race(running);
      continue;
    }
    if (running.size > 0 && memAvailableMb() < minFreeMb) {
      // 内存不够：等前一个跑完或内存回升，二者先到为准。
      await Promise.race([...running, sleep(memoryPollMs)]);
      continue;
    }
    launch(next);
    next += 1;
  }
  await Promise.all(running);

  const finished = results.filter(Boolean);
  const failed = finished.filter((result) => result.status !== 0);
  return {
    results: finished,
    failed: failed.map((result) => result.script),
    skipped: selected.slice(next),
    exitCode: failed.length ? (failed[0].status || 1) : 0,
  };
}
