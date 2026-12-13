import assert from "node:assert/strict";
import { inspectJs } from "./quality/assertion-inventory.mjs";

const sample = `import a from "node:assert/strict";
import { equal as same } from "node:assert";
const api = readFileSync(new URL("../src/lib/foo.ts", import.meta.url),"utf8");
const body = api.slice(2);
const fixture = JSON.parse(readFileSync("scripts/fixtures/case.json"));
test("status", () => {
  a.equal(response.status,200);
  same(limit.dose,fixture.value);
  assert.match(body,/signature/);
});
assert.ok(quality);
if (!dose) fails.push({reason:"missing"});
// assert.equal(status,500)
`;
const rows = inspectJs(sample, "scripts/test-example.mjs");
assert.deepEqual(rows.map(r=>r.category), ["K2","K1","M","K3","K1"]);
assert.deepEqual(rows.map(r=>r.line), [7,8,9,11,12]);
assert.ok(rows.every(r => r.column>0 && /^[0-9a-f]{64}$/.test(r.digest)));
assert.equal(rows[2].basis, "source-variable");
assert.ok(rows[2].requiresReview && rows[3].requiresReview);
assert.ok(!JSON.stringify(rows).includes("missing"));
assert.deepEqual(inspectJs("\n"+sample, "test.mjs").map(r=>r.digest), rows.map(r=>r.digest));
assert.notEqual(inspectJs(sample.replace("!dose","dose"), "test.mjs").at(-1).digest, rows.at(-1).digest);
assert.throws(()=>inspectJs("const x = (","bad.mjs"));
console.log("PASS assertion inventory controls");
