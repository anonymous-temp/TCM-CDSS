import assert from "node:assert/strict";
import { inspectJs, inspectClosure } from "./quality/assertion-inventory.mjs";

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
assert.deepEqual(inspectJs("expected(state); expectedAttestation(); expect(state); expectKept(dose);","test.mjs").map(x=>x.category),["K3","K1"]);
const example = new Map([
  ["scripts/test-root.mjs", `import "./lib/helper.mjs";
    const x = await import("./test-other.mjs");
    await import("./test-" + x + ".mjs");
    spawnSync("python3", ["-I", "-B", "scripts/test_unit.py"]);
    execFileSync("node", ["-e","scripts/test-ignored.mjs"]);
    const text = 'import "./test-ignored.mjs";';
    import "node:fs";
    import "./test-missing.mjs";
    throw Error("inventory must not execute tests");`],
  ["scripts/lib/helper.mjs", `export * from "../test-other.mjs"; assert.ok(response.status);`],
  ["scripts/test-other.mjs", `require("./test-root.mjs"); assert.ok(safetyGate);`],
  ["scripts/test_unit.py", 'self.assertEqual("权限", "权限"); self.assertTrue(dose > 0)\n'],
  ["scripts/test-ignored.mjs","assert.ok(false)"],
]);
const loaded = new Set();
const { supplement, files } = inspectClosure(["scripts/test-root.mjs","scripts/test-root.mjs"],new Set(example.keys()),file=>{
  assert.ok(!loaded.has(file));
  loaded.add(file);
  return example.get(file);
});
assert.equal(files.size,4);
assert.deepEqual(supplement.indirectTests.map(f=>[f.file,f.rows.length]),[["scripts/test-other.mjs",1],["scripts/test_unit.py",2]]);
assert.equal(supplement.helpers.length,1);
assert.equal(supplement.helpers[0].rows.length,1);
assert.equal(supplement.indirect.K2,0);
assert.equal(supplement.indirect.K1,2);
assert.equal(supplement.references.length,5);
assert.deepEqual(supplement.outside,["scripts/test-ignored.mjs"]);
assert.deepEqual(supplement.unresolved.map(x=>x.target), [null,null,"scripts/test-missing.mjs"]);
assert.ok(!JSON.stringify(supplement).includes("权限"));
const edges = [];
inspectJs(`
  const url = new URL("../regress.mjs", import.meta.url);
  const cli = ["scripts/cli.mjs"];
  const self = fileURLToPath(import.meta.url);
  const args = [fileURLToPath(url)];
  spawnSync(process.execPath, args);
  execFileSync("node", [...cli, "scripts/ignore.mjs"]);
  fork(self);
  let mutable = "scripts/ignore.mjs";
  fork(mutable);
  fork(fileURLToPath(new URL("./unknown.mjs", remote)));
  fork(fileURLToPath(new URL("../../../escape.mjs", import.meta.url)));
`, "scripts/tests/test-root.mjs", v=>edges.push(v.target));
assert.deepEqual(edges,["scripts/regress.mjs","scripts/cli.mjs","scripts/tests/test-root.mjs",null,null]);
console.log("PASS assertion inventory controls");
