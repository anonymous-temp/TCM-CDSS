// 回退开关怎么设才生效（第一一五轮 SWITCH，2026-12-23）。
//
// 一、compose 里写成 ${X:-} 的开关，没设时容器里是空串。各读处必须把空串当没设，否则「compose 透传」这一步
//     自己就改了行为。这里对导出了判据的开关逐个比较「没设」与「空串」；其余读法由 test:r1115-env-switches
//     按语法树查（?? 非空缺省、与 undefined 比较、Number、typeof、in、指纹串里的数组元素）。
// 二、scripts/deploy/set-override-switch.mjs：改覆盖文件里的开关（见该脚本头部说明）。
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { alias: { "@": `${process.cwd()}/src`, "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js` } });
let failures = 0;
const check = async (name, run) => {
  try { await run(); } catch (error) { failures += 1; console.error(`✗ ${name}\n  ${error instanceof Error ? error.stack || error.message : String(error)}`); }
};

/** 在「没设」与「空串」两种进程环境下各算一次，返回两个结果。环境用完复原。 */
function unsetAndEmpty(name, run) {
  const before = process.env[name];
  try {
    delete process.env[name];
    const unset = run();
    process.env[name] = "";
    const empty = run();
    return [unset, empty];
  } finally {
    if (before === undefined) delete process.env[name]; else process.env[name] = before;
  }
}
const same = (name, run, label = name) => {
  const [unset, empty] = unsetAndEmpty(name, run);
  assert.deepEqual(empty, unset, `${label}：空串与没设应是同一行为`);
  return unset;
};

await check("导出了判据的开关：空串与没设同一行为", async () => {
  const { m02FallbackReviewMode, m02ConsensusMode, m02NarrowCheckMode } = await jiti.import("../src/lib/m02-call-budget.ts");
  const { v1DisabledRewrites } = await jiti.import("../src/lib/pipeline-policy.ts");
  const { m04FinalParallelEnabled, m04TailWarmupEnabled } = await jiti.import("../src/lib/m04-final-content-policy.ts");
  const { m03ReviewPrefetchEnabled } = await jiti.import("../src/lib/final-consistency-review.server.ts");
  const { generalFormulaBaseEnabled } = await jiti.import("../src/lib/general-formula-base.ts");
  const { followupMemoryEnabled } = await jiti.import("../src/lib/case-followup-memory.server.ts");
  const { decisionModelEnabled } = await jiti.import("../src/lib/decision-model.server.ts");
  const { clinicalItemScreenEnabled } = await jiti.import("../src/lib/clinical-item-screen.server.ts");

  // 纯函数读 env 参数：直接给两份对象比。
  for (const [name, fn] of [
    ["CDSS_M02_FALLBACK_REVIEW", m02FallbackReviewMode],
    ["CDSS_M02_QUESTION_CONSENSUS", m02ConsensusMode],
    ["CDSS_M02_NARROW_CHECKS", m02NarrowCheckMode],
    ["CDSS_M04_FINAL_PARALLEL", m04FinalParallelEnabled],
    ["CDSS_M04_TAIL_WARMUP", m04TailWarmupEnabled],
    ["CDSS_M03_REVIEW_PREFETCH", m03ReviewPrefetchEnabled],
  ]) assert.deepEqual(fn({ [name]: "" }), fn({}), name);
  assert.deepEqual([...v1DisabledRewrites({ CDSS_V1_REWRITE_OFF: "", CDSS_V1_REWRITE_ON: "" })].sort(),
    [...v1DisabledRewrites({})].sort(), "CDSS_V1_REWRITE_OFF/ON");
  // 读 process.env 的判据。
  assert.equal(same("CDSS_M04_GENERAL_FORMULA_BASE", generalFormulaBaseEnabled), true);
  same("CDSS_FOLLOWUP_MEMORY", followupMemoryEnabled);
  same("CDSS_DECISION_MODEL", decisionModelEnabled);
  same("CDSS_DECISION_MODEL_BASE_URL", decisionModelEnabled);
  same("CDSS_CLINICAL_ITEM_SCREEN", clinicalItemScreenEnabled);
});

await check("阶段结果复用指纹：追问核对开关只设了一个时，另外两个是空串还是没设得到同一指纹", async () => {
  const { stageRequestFingerprint } = await jiti.import("../src/lib/stage-result-coalescing.server.ts");
  const tenant = { clientId: "c", customerId: "t" };
  const state = { chiefComplaint: "胃痛两周" };
  const names = ["CDSS_M02_FALLBACK_REVIEW", "CDSS_M02_QUESTION_CONSENSUS", "CDSS_M02_NARROW_CHECKS"];
  const saved = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  const fingerprint = (values) => {
    for (const name of names) if (values[name] === undefined) delete process.env[name]; else process.env[name] = values[name];
    return stageRequestFingerprint("question", tenant, state);
  };
  try {
    for (const set of names) {
      const others = names.filter((name) => name !== set);
      const unset = fingerprint({ [set]: "merged" });
      const empty = fingerprint({ [set]: "merged", ...Object.fromEntries(others.map((name) => [name, ""])) });
      assert.equal(empty, unset, `只设 ${set}`);
      // 控制：设了的那一个确实进指纹（否则上一条在「开关根本没进指纹」时也成立）。
      assert.notEqual(unset, fingerprint({}), `${set} 应改变指纹`);
    }
    assert.equal(fingerprint(Object.fromEntries(names.map((name) => [name, ""]))), fingerprint({}), "三个都是空串等于都没设");
  } finally {
    for (const name of names) if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name];
  }
});

const TOOL = "scripts/deploy/set-override-switch.mjs";
const yaml = createRequire(import.meta.url)("js-yaml"); // 只用来确认改出来的还是合法 YAML、值读得回来
const OVERRIDE = `# 发布目录覆盖文件（假）
services:
  tcm-cdss:
    environment:
      # 模型分档
      PRIMARY_DIAGNOSE_MODEL: deepseek-flash   # 行尾注释
      CDSS_M02_PROCEED_WHEN_SETTLED: "true"
      OPENAI_API_KEY: sk-fake-should-never-print
      CDSS_STALE_FLAG: 'on'
    cpus: 3

volumes:
  tcm-cdss-runtime:
`;
const work = mkdtempSync(path.join(tmpdir(), "r1115-switch-"));
const fresh = (text = OVERRIDE, mode = 0o600) => {
  const dir = mkdtempSync(path.join(work, "case-"));
  const file = path.join(dir, "official.override.yml");
  writeFileSync(file, text);
  chmodSync(file, mode);
  return { dir, file };
};
const run = (...args) => spawnSync(process.execPath, [TOOL, ...args], { encoding: "utf8", env: { PATH: process.env.PATH } });
const envOf = (file) => yaml.load(readFileSync(file, "utf8")).services["tcm-cdss"].environment;
const backups = (dir) => readdirSync(dir).filter((name) => name.includes(".bak-"));

await check("增改删：只动 environment 里的目标项，注释与其它内容原样，先留备份", () => {
  const { dir, file } = fresh();
  const result = run(file, "CDSS_M04_TAIL_WARMUP=false", "PRIMARY_DIAGNOSE_MODEL=qwen3.8-flash", "CDSS_STALE_FLAG=");
  assert.equal(result.status, 0, result.stderr);
  const after = readFileSync(file, "utf8");
  assert.equal(after, OVERRIDE
    .replace("PRIMARY_DIAGNOSE_MODEL: deepseek-flash   # 行尾注释", 'PRIMARY_DIAGNOSE_MODEL: "qwen3.8-flash"   # 行尾注释')
    .replace("      CDSS_STALE_FLAG: 'on'\n", '      CDSS_M04_TAIL_WARMUP: "false"\n'));
  assert.equal(envOf(file).CDSS_M04_TAIL_WARMUP, "false");
  assert.ok(!("CDSS_STALE_FLAG" in envOf(file)));
  assert.equal(backups(dir).length, 1);
  assert.equal(readFileSync(path.join(dir, backups(dir)[0]), "utf8"), OVERRIDE, "备份是改动前原文");
  assert.equal(statSync(file).mode & 0o777, 0o600, "保留原权限");
  assert.equal(statSync(path.join(dir, backups(dir)[0])).mode & 0o777, 0o600, "备份同权限");
  // 差异只列被改的行；覆盖文件里别的凭据不得打到终端上。
  assert.match(result.stdout, /^\+ {7}CDSS_M04_TAIL_WARMUP: "false"$/m);
  assert.match(result.stdout, /^- {7}CDSS_STALE_FLAG: 'on'$/m);
  assert.ok(!(result.stdout + result.stderr).includes("sk-fake"), "打出了没改的行");
});

await check("--dry-run 只打印不写、不留备份；重复执行没有改动时也不写", () => {
  const { dir, file } = fresh();
  const dry = run(file, "--dry-run", "CDSS_X=false");
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /\+ +CDSS_X: "false"/);
  assert.equal(readFileSync(file, "utf8"), OVERRIDE);
  assert.equal(backups(dir).length, 0);
  assert.equal(run(file, "CDSS_M02_PROCEED_WHEN_SETTLED=true", "CDSS_NOT_THERE=").status, 0);
  const unchanged = run(file, "CDSS_M02_PROCEED_WHEN_SETTLED=true", "CDSS_NOT_THERE=");
  assert.match(unchanged.stdout, /CDSS_NOT_THERE：覆盖文件里本来就没有/);
  assert.match(unchanged.stdout, /无改动/);
  assert.equal(backups(dir).length, 0);
});

await check("名字像凭据的一律拒绝，整次不写，报错不回显取值", () => {
  for (const name of ["OPENAI_API_KEY", "CDSS_API_TOKEN", "REASONING_SECRET", "DB_PASSWORD", "x_password"]) {
    for (const assignment of [`${name}=sk-fake-typed`, `${name}=`]) {
      const { dir, file } = fresh();
      const result = run(file, "CDSS_OK=1", assignment);
      assert.equal(result.status, 2, `${assignment} 应拒绝：${result.stdout}`);
      assert.equal(readFileSync(file, "utf8"), OVERRIDE, "被拒绝时不得写任何一项");
      assert.equal(backups(dir).length, 0);
      assert.ok(!(result.stdout + result.stderr).includes("sk-fake"), "报错回显了取值");
    }
  }
  const { file } = fresh();
  const bad = run(file, "sk-fake-typed");
  assert.equal(bad.status, 2);
  assert.ok(!(bad.stdout + bad.stderr).includes("sk-fake"));
});

await check("值里的 $ 写成 $$（compose 不插值），特殊字符按字符串写", () => {
  const { file } = fresh();
  assert.equal(run(file, "CDSS_A=a$b", 'CDSS_B=x: y # "z"', "CDSS_C=on", "CDSS_D=1").status, 0);
  const env = envOf(file);
  assert.equal(env.CDSS_A, "a$$b");
  assert.equal(env.CDSS_B, 'x: y # "z"');
  assert.equal(env.CDSS_C, "on");
  assert.equal(env.CDSS_D, "1");
});

await check("没有 environment、空映射、删光、列表写法、--service", () => {
  const none = fresh("services:\n  tcm-cdss:\n    cpus: 3\n  other:\n    cpus: 1\n");
  assert.equal(run(none.file, "CDSS_A=1").status, 0);
  assert.deepEqual(envOf(none.file), { CDSS_A: "1" });
  assert.equal(yaml.load(readFileSync(none.file, "utf8")).services.other.cpus, 1);
  assert.equal(run(none.file, "CDSS_A=").status, 0);
  assert.deepEqual(envOf(none.file), {}, "删光后仍是合法映射（compose 不接受空的 environment）");
  assert.equal(run(none.file, "CDSS_B=2").status, 0);
  assert.deepEqual(envOf(none.file), { CDSS_B: "2" });

  const list = fresh('services:\n  app:\n    environment:\n    - CDSS_A=1\n    - "CDSS_B=2" # b\n    - PASSTHROUGH\n');
  assert.equal(run(list.file, "--service", "app", "CDSS_A=3", "CDSS_B=", "CDSS_C=4").status, 0);
  assert.deepEqual(yaml.load(readFileSync(list.file, "utf8")).services.app.environment, ["CDSS_A=3", "PASSTHROUGH", "CDSS_C=4"]);
});

await check("认不出的写法报错退出、不写", () => {
  const cases = {
    "找不到服务": "services:\n  web:\n    environment:\n      A: 1\n",
    "行内映射": "services:\n  tcm-cdss:\n    environment: {A: \"1\"}\n",
    "合并键": "x: &env\n  A: 1\nservices:\n  tcm-cdss:\n    environment:\n      <<: *env\n",
    "服务上的合并键": "x: &svc\n  environment:\n    A: 1\nservices:\n  tcm-cdss:\n    <<: *svc\n",
    "多行值": "services:\n  tcm-cdss:\n    environment:\n      CDSS_A: >\n        x\n",
    "重名键": "services:\n  tcm-cdss:\n    environment:\n      CDSS_A: 1\n      CDSS_A: 2\n",
    "锚点值": "services:\n  tcm-cdss:\n    environment:\n      CDSS_A: &a 1\n",
    "折行的裸值": "services:\n  tcm-cdss:\n    environment:\n      CDSS_A: abc\n        def\n",
  };
  for (const [label, text] of Object.entries(cases)) {
    const { dir, file } = fresh(text);
    const result = run(file, "CDSS_A=3");
    assert.equal(result.status, 2, `${label} 应拒绝：${result.stdout}`);
    assert.equal(readFileSync(file, "utf8"), text, label);
    assert.equal(backups(dir).length, 0, label);
  }
});

await check("多行值的下一项新增插在续行之后，不插进多行值中间", () => {
  const { file } = fresh("services:\n  tcm-cdss:\n    environment:\n      CDSS_LONG: |\n        line1\n        line2\n");
  assert.equal(run(file, "CDSS_B=2").status, 0);
  const env = envOf(file);
  assert.equal(env.CDSS_LONG, "line1\nline2\n");
  assert.equal(env.CDSS_B, "2");
});

rmSync(work, { recursive: true, force: true });

console.log(failures ? `test-r1115-switch: ${failures} failed` : "test-r1115-switch: all passed");
process.exit(failures ? 1 : 0);
