// R06：环境开关对账（第一一五轮，2026-12-23）。只判「写着的开关有没有人读」，不删、不改任何开关。
//
// 立这道闸的原因：compose 透传一份、.env.example 说明一份、代码读一份，三处各写各的；一个开关在代码里删掉以后，
// compose 和说明里还留着，运维照着改它什么也不发生。清单由 scripts/audit/env-switch-inventory.mjs 按语法树生成
// （注释里提到的名字不算读者）；它同时列出「有读者但 compose 没透传」的开关，那是清单的事，不在这里断言。
import assert from "node:assert/strict";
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

console.log(failures ? `test-r1115-env-switches: ${failures} failed` : `test-r1115-env-switches: all passed（${rows.length} 个开关）`);
process.exit(failures ? 1 : 0);
