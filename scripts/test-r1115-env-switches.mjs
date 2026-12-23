// R06：环境开关对账（第一一五轮，2026-12-23）。只判「写着的开关有没有人读」，不删、不改任何开关。
//
// 立这道闸的原因：compose 透传一份、.env.example 说明一份、代码读一份，三处各写各的；一个开关在代码里删掉以后，
// compose 和说明里还留着，运维照着改它什么也不发生。清单由 scripts/audit/env-switch-inventory.mjs 按语法树生成
// （注释里提到的名字不算读者）。
//
// 第一一五轮 SWITCH 加三条：① 每个 src 读的开关登记在 env-switch-registry.json 里，写明改法是 compose 透传还是
// 只能经覆盖文件（改主机运行环境文件不生效），新增开关没登记即失败；② .env.example 里不能经运行环境文件改的项
// 必须带「需写进覆盖文件 environment」的注释；③ compose 里写成 ${X:-} 的项（没设即空串）都登记了核对结论，且
// 读处没有把空串与没设当两回事的写法（导出判据的行为比较在 test:r1115-switch）。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { composeEnvironmentEntries } from "./lib/compose-env.mjs";
import { envSwitchInventory } from "./audit/env-switch-inventory.mjs";

const rows = envSwitchInventory();
const byName = new Map(rows.map((row) => [row.name, row]));
let failures = 0;
const check = (name, run) => {
  try { run(); } catch (error) { failures += 1; console.error(`✗ ${name}\n  ${error instanceof Error ? error.message : String(error)}`); }
};

// 不由 src 读、但确实有读者的开关。新增一项要写清谁读它；读者没了就从这里删掉。
const READ_OUTSIDE_SRC = new Map([
  ["CDSS_HEALTHCHECK_LIVE_PROBES", "docker-compose.yml 的健康检查命令读（决定探活带不带 ?strict=1）"],
]);

check("清单本身扫得到东西（解析失效时不许空着通过）", () => {
  assert.ok(rows.length > 150, `只扫到 ${rows.length} 个开关`);
  for (const name of ["AI_TEXT_PROVIDER", "OPENAI_API_KEY", "CDSS_M02_PROCEED_WHEN_SETTLED", "BAILIAN_QWEN_MODEL"]) {
    assert.ok(byName.get(name)?.srcFiles > 0, `${name} 应有读者（直接读与按数组名间接读两种写法都要认得出）`);
  }
  assert.ok(byName.get("CDSS_M04_MODIFICATION_AUTHORING")?.srcFiles > 0, "经参数 env 读的开关没认出来");
  assert.ok(!byName.get("CDSS_SAFETY_ADVISORY"), "页面标记不是开关");
});

check("docker-compose.yml 透传的每个开关在 src 里有读者", () => {
  const orphan = rows.filter((row) => row.inCompose && !row.srcFiles && !READ_OUTSIDE_SRC.has(row.name)).map((row) => row.name);
  assert.deepEqual(orphan, [], `compose 里写着、代码没人读（改它不生效）：${orphan.join("、")}`);
});

check(".env.example 里说明的每个 CDSS_* 开关在 src 里有读者", () => {
  const orphan = rows.filter((row) => row.inExample && row.name.startsWith("CDSS_") && !row.srcFiles && !READ_OUTSIDE_SRC.has(row.name)).map((row) => row.name);
  assert.deepEqual(orphan, [], `.env.example 里写着、代码没人读：${orphan.join("、")}`);
});

check("例外名单里的开关确实还由 src 之外读着", () => {
  for (const [name, reason] of READ_OUTSIDE_SRC) {
    const row = byName.get(name);
    assert.ok(row && row.srcFiles === 0 && row.outside.length > 0, `${name}（${reason}）已经不需要列在例外里`);
  }
});

const registry = JSON.parse(readFileSync("scripts/audit/env-switch-registry.json", "utf8"));
const switches = rows.filter((row) => row.srcFiles > 0 || READ_OUTSIDE_SRC.has(row.name));

check("每个开关都登记了改法，且与 compose 实际写法一致", () => {
  const listed = [...registry.compose, ...registry.override];
  assert.equal(new Set(listed).size, listed.length, "登记里有重复名字");
  const actual = new Map(switches.map((row) => [row.name, row.channel]));
  const unregistered = switches.filter((row) => !listed.includes(row.name)).map((row) => `${row.name}（应进 ${row.channel}）`);
  assert.deepEqual(unregistered, [], `新开关没登记到 scripts/audit/env-switch-registry.json：${unregistered.join("、")}`);
  const stale = listed.filter((name) => !actual.has(name));
  assert.deepEqual(stale, [], `登记着但已经没人读：${stale.join("、")}`);
  const moved = [
    ...registry.compose.filter((name) => actual.get(name) !== "compose"),
    ...registry.override.filter((name) => actual.get(name) !== "override"),
  ];
  assert.deepEqual(moved, [], `改法与 compose 实际写法不一致：${moved.join("、")}`);
});

check(".env.example 里改运行环境文件不生效的项都带覆盖文件注释", () => {
  const overrideOnly = new Set(rows.filter((row) => row.inExample && row.channel !== "compose").map((row) => row.name));
  assert.ok(overrideOnly.size > 10, "扫不到任何项，多半是判法失效");
  const lines = readFileSync(".env.example", "utf8").split("\n");
  const bare = [];
  lines.forEach((line, index) => {
    const name = /^\s*#?\s*([A-Z][A-Z0-9_]+)=/.exec(line)?.[1];
    if (!name || !overrideOnly.has(name)) return;
    // 紧挨着的注释段（到上一个赋值行或空行为止）里要有那句话。
    let marked = false;
    for (let i = index - 1; i >= 0 && lines[i].startsWith("#") && !/^#\s*[A-Z][A-Z0-9_]+=/.test(lines[i]); i -= 1) {
      if (lines[i].includes("需写进覆盖文件 environment")) { marked = true; break; }
    }
    if (!marked) bare.push(`${name}（第 ${index + 1} 行）`);
  });
  assert.deepEqual(bare, [], `这些项 compose 不透传，缺注释「需写进覆盖文件 environment」：${bare.join("、")}`);
});

check("compose 里写成 ${X:-} 的项：都有核对结论，读处不把空串与没设当两回事", () => {
  const empty = composeEnvironmentEntries().filter(({ name, value }) => value === `\${${name}:-}`).map(({ name }) => name).sort();
  assert.ok(empty.length > 20, `只扫到 ${empty.length} 个空缺省项`);
  assert.deepEqual(Object.keys(registry.emptyDefault).sort(), empty, "compose 的空缺省项与 emptyDefault 核对结论对不上（新增一项要先核对读法）");
  const unsafe = empty.flatMap((name) => byName.get(name).unsafeEmpty.map((where) => `${name} @ ${where}`));
  assert.deepEqual(unsafe, [], `没设时容器里是空串，这些读法会与没设走出不同结果：${unsafe.join("、")}`);
});

console.log(failures ? `test-r1115-env-switches: ${failures} failed` : `test-r1115-env-switches: all passed（${rows.length} 个开关）`);
process.exit(failures ? 1 : 0);
