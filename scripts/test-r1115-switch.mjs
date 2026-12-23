// 回退开关怎么设才生效（第一一五轮 SWITCH，2026-12-23）。
//
// 一、compose 里写成 ${X:-} 的开关，没设时容器里是空串。各读处必须把空串当没设，否则「compose 透传」这一步
//     自己就改了行为。这里对导出了判据的开关逐个比较「没设」与「空串」；其余读法由 test:r1115-env-switches
//     按语法树查（?? 非空缺省、与 undefined 比较、Number、typeof、in、指纹串里的数组元素）。
// 二、scripts/deploy/set-override-switch.mjs：改覆盖文件里的开关（见该脚本头部说明）。
import assert from "node:assert/strict";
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

console.log(failures ? `test-r1115-switch: ${failures} failed` : "test-r1115-switch: all passed");
process.exit(failures ? 1 : 0);
