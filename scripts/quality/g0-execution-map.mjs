// 离线诊断。只保留仓库源码的相对路径、摘要和行号，具体脚本、变量、请求、原始 V8 数据均不落盘。
// 模块初始化和请求分开计数。未加载、未映射及未执行三种情况不能相互替代。
import { Session } from "node:inspector/promises";
import { SourceMap } from "node:module";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, realpathSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const sha = data => createHash("sha256").update(data).digest("hex");
const check = ok => { if (!ok) throw new Error("execution map evidence invalid"); };

function ranges(functions, length) {
  const all = functions.flatMap(f => f.ranges);
  for (const { startOffset, endOffset, count } of all) {
    check([startOffset, endOffset, count].every(Number.isSafeInteger) &&
      startOffset >= 0 && startOffset < endOffset && endOffset <= length && count >= 0);
  }
  all.sort((a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset);
  // 按偏移扫映射点时，函数及块的最内层区间决定是否执行。未走分支覆盖外层的正调用数。
  let i = 0;
  const stack = [];
  return offset => {
    while (i < all.length && all[i].startOffset <= offset) {
      const r = all[i++];
      while (stack.length && stack.at(-1).endOffset <= r.startOffset) stack.pop();
      check(!stack.length || stack.at(-1).endOffset >= r.endOffset);
      stack.push(r);
    }
    while (stack.length && stack.at(-1).endOffset <= offset) stack.pop();
    return stack.at(-1)?.count;
  };
}

export function lineMap(path, source, script, startup, requests) {
  const encoded = /\/\/# sourceMappingURL=data:application\/json[^,\n]*;base64,([A-Za-z0-9+/=]+)\s*\}\);\s*$/.exec(script);
  check(encoded);
  const raw = JSON.parse(Buffer.from(encoded[1], "base64"));
  check(raw.version === 3 && raw.sources.length === 1 && raw.sources[0] === path &&
    raw.sourcesContent.length === 1 && raw.sourcesContent[0] === source);
  const header = /^\((?:async )?function \([^)\n]*\) \{ /.exec(script);
  check(header);
  const map = new SourceMap(raw);
  const generated = script.slice(0, encoded.index).split("\n");
  const original = source.split(/\r?\n/);
  const loadCounter = ranges(startup, script.length);
  const runCounter = ranges(requests, script.length);
  const seen = new Set(), loaded = new Set(), used = new Set(), zero = new Set();
  let beginning = 0;
  for (const [line, text] of generated.entries()) {
    // jiti 仅在首行映射前插入包装函数，V8 的偏移与 JS 字符串一样以 UTF-16 代码单元计。
    const prefix = line === 0 ? header[0].length : 0;
    const entries = [];
    for (let col = text.length - prefix; col >= 0;) {
      const e = map.findEntry(line, col);
      if (!e || e.generatedLine !== line) break;
      check(e.generatedColumn >= 0 && e.generatedColumn <= col);
      col = e.generatedColumn - 1;
      if (e.originalSource === undefined) continue;
      check(e.originalSource === path && Number.isSafeInteger(e.originalLine) && original[e.originalLine] !== undefined);
      entries.push(e);
    }
    // 两个扫描器都只接收递增的绝对偏移。
    for (const entry of entries.reverse()) {
      const offset = beginning + prefix + entry.generatedColumn;
      const src = original[entry.originalLine].trim();
      if (!src || /^(?:\/\/|\/\*|\*)/.test(src)) continue;
      const n = entry.originalLine + 1;
      const init = loadCounter(offset), run = runCounter(offset);
      if (init === undefined && run === undefined) continue;
      seen.add(n);
      if (init > 0) loaded.add(n);
      if (run > 0) used.add(n);
      if (run === 0) zero.add(n);
    }
    beginning += text.length + 1;
  }
  const sort = set => [...set].sort((a,b) => a-b);
  return {
    lines: original.length, mapped: seen.size,
    observed: sort(used),
    partial: sort(used).filter(i => zero.has(i)),
    initializationOnly: sort(loaded).filter(i => !used.has(i)),
    unobserved: sort(seen).filter(i => !used.has(i) && !loaded.has(i)),
  };
}

function sourceFiles(root) {
  const files = new Map();
  for (const dir of ["src/lib", "src/app/api"]) {
    for (const name of readdirSync(join(root, dir), { recursive: true }).sort()) {
      if (!name.endsWith(".ts") || name.endsWith(".d.ts")) continue;
      const path = join(root, dir, name);
      check(path === realpathSync(path));
      files.set(path, { file: relative(root, path), sha256: sha(readFileSync(path)) });
    }
  }
  return files;
}

export async function executionMap(root, prepare) {
  check(!process.env.NODE_V8_COVERAGE && !process.execArgv.some(v=>v.startsWith("--inspect")));
  const files = sourceFiles(realpathSync(root));
  const session = new Session();
  const filter = result => result.flatMap(row => {
    const path = row.url.startsWith("file:") ? fileURLToPath(row.url) : row.url;
    return files.has(path) ? [{...row, path}] : [];
  });
  session.connect();
  try {
    await session.post("Profiler.enable");
    await session.post("Profiler.startPreciseCoverage", { callCount:true, detailed:true });
    const run = await prepare();
    const init = filter((await session.post("Profiler.takePreciseCoverage")).result);
    await run();
    const measured = filter((await session.post("Profiler.takePreciseCoverage")).result);
    await session.post("Profiler.stopPreciseCoverage");
    await session.post("Debugger.enable");
    const byId = new Map(init.map(s => [s.scriptId, s.functions]));
    const during = new Map(measured.map(s => [s.scriptId, s.functions]));
    const ids = new Map([...init, ...measured].map(s => [s.scriptId, s.path]));
    check(ids.size > 0 && during.size > 0);
    for (const [scriptId, path] of ids) {
      const entry = files.get(path);
      check(!entry.coverage);
      const source = readFileSync(path, "utf8");
      check(sha(source) === entry.sha256);
      const {scriptSource} = await session.post("Debugger.getScriptSource", {scriptId});
      entry.coverage = lineMap(path, source, scriptSource, byId.get(scriptId) ?? [], during.get(scriptId) ?? []);
    }
    const entries = [...files.values()];
    const observed = entries.reduce((n,f) => n + (f.coverage?.observed.length ?? 0), 0);
    check(observed > 0);
    return { schema: "cdss-line-map-v1", sourceDigest: sha(JSON.stringify(entries.map(e => [e.file,e.sha256]))),
      loaded: ids.size, observed, files: entries };
  } finally {
    session.disconnect();
  }
}
