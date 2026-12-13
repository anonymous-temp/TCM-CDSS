// 用仓库夹具验证离线回放打包、传输与退出码。真实语料不会进本脚本。
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const values = Object.values(JSON.parse(readFileSync("scripts/fixtures/pipeline-v2/v1.json", "utf8")));
const prescriptions = values.filter(v => v.stage === "prescribe");
const items = values.filter(v => v.stage === "diagnose").map((value, i) => ({
  input: { patient: { sex: "男", age: 40 }, conversation: [], chiefComplaint: "咳嗽3天", symptoms: { 现病史: "三天前开始咳嗽，咽痒" } },
  diagnose: { status: 200, structured: value },
  prescribe: { status: 200, structured: prescriptions[i] },
}));
assert.equal(items.length, 14);
const run = (args, input, mode = "v2") => spawnSync(process.execPath, args, {
  input, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, CDSS_PIPELINE: mode },
});
const build = run(["scripts/quality/build-gate-replay.mjs", ".", "flow"]);
assert.equal(build.status, 0, build.stderr?.toString().slice(-300));
const program = gzipSync(build.stdout, { level: 3 });
const loader = `
  const fs = require("node:fs");
  const data = Buffer.alloc(${program.length});
  for (let i = 0; i < data.length;) {
    const n = fs.readSync(0, data, i, data.length-i, null);
    if (!n) process.exit(3);
    i += n;
  }
  new Function("require", require("node:zlib").gunzipSync(data).toString("utf8"))(require);
`;
function evaluate(cases, status, mode) {
  const result = run(["-e", loader], Buffer.concat([program, Buffer.from(JSON.stringify(cases))]), mode);
  assert.equal(result.status, status, result.stderr?.toString().slice(-300));
  const body = result.stdout.toString("utf8");
  assert.doesNotMatch(body + result.stderr.toString("utf8"), /咳嗽|咽痒|X-private-test/);
  if (status === 2) return assert.equal(body, "");
  const report = JSON.parse(body);
  assert.equal(report.passed, status === 0);
  return report;
}
const good = evaluate(items, 0);
assert.equal(good.cases, items.length);
assert.equal(good.controlI14, items.length * 2);
assert.ok(good.initiallyAccepted > 0 && good.initiallyRejected > 0);
assert.equal(good.initiallyAccepted + good.initiallyRejected, items.length);
assert.equal(good.controlI15, good.initiallyAccepted);
const bad = evaluate([
  { ...items[0], prescribe: null },
  { ...items[1], diagnose: { ...items[1].diagnose, status: 500 } },
  { ...items[2], input: { chiefComplaint: "X-private-test" } },
], 1);
assert.equal(bad.missingPrescription, 1);
assert.equal(bad.missingDiagnosis, 1);
assert.equal(bad.invalid, 1);
assert.equal(bad.complete, false);
evaluate([], 2);
evaluate(items, 2, "v1");
console.log("PASS historical flow replay, controls and data minimization");
