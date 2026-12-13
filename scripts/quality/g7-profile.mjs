// 可选的本地诊断。采样留在进程内，只写仓库源文件和具名函数的聚合计数。
// 不开启调试端口，不记录栈参数或逐次 CPU 轨迹。带采样的运行不得作为冷测验收。
import { Session } from "node:inspector/promises";
import { readFileSync, readdirSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

export function sourceIndex(root) {
  const files = new Map();
  for (const dir of ["src/lib", "src/app/api/diagnosis"]) {
    const folder = path.join(root, dir);
    for (const name of readdirSync(folder, { recursive: true })) {
      if (!/^[a-zA-Z0-9_./-]+\.ts$/.test(name)) continue;
      const file = path.join(folder, name);
      const text = readFileSync(file, "utf8");
      const names = new Set(Array.from(text.matchAll(/\b(?:function|const|let)\s+([A-Za-z_$][\w$]*)/g), m => m[1]));
      const entry = { file: path.relative(root, file), names };
      files.set(file, entry);
      files.set(realpathSync(file), entry);
    }
  }
  return files;
}

export function summarizeProfile(profile, index) {
  const byId = new Map(), samples = new Map();
  const parents = new Map();
  for (const { id, callFrame, children } of profile.nodes) {
    const url = callFrame.url || "";
    const entry = index.get(url.startsWith("file:") ? fileURLToPath(url) : url);
    const name = callFrame.functionName;
    if (entry) byId.set(id, entry.file + "#" + (entry.names.has(name) ? name : "(anonymous)"));
    else if (["(idle)", "(garbage collector)", "(program)"].includes(name)) byId.set(id, name);
    for (const child of children || []) parents.set(child, id);
  }
  // 每个样本只归给栈上最近的一层应用函数，避免把多层递归或调用方重复计费。
  const owner = id => {
    if (byId.has(id)) return byId.get(id);
    const group = parents.has(id) ? owner(parents.get(id)) : "(external)";
    byId.set(id, group);
    return group;
  };
  const counts = { application: 0, external: 0, idle: 0, gc: 0 };
  for (const id of profile.samples || []) {
    const group = owner(id);
    if (group === "(idle)") counts.idle++;
    else if (group === "(garbage collector)") counts.gc++;
    else if (group.startsWith("(")) counts.external++;
    else {
      counts.application++;
      samples.set(group, (samples.get(group) || 0) + 1);
    }
  }
  return { ...counts, hotspots: [...samples].sort((a, b) => b[1] - a[1]).slice(0, 16) };
}

export function cpuSampler(root) {
  const index = sourceIndex(root);
  return async (send, store, route) => {
    const session = new Session();
    session.connect();
    try {
      await session.post("Profiler.enable");
      await session.post("Profiler.setSamplingInterval", { interval: 1000 });
      await session.post("Profiler.start");
      try {
        return await send();
      } finally {
        const { profile } = await session.post("Profiler.stop");
        (store.cpuProfile ??= {})[route] = summarizeProfile(profile, index);
      }
    } finally {
      session.disconnect();
    }
  };
}
