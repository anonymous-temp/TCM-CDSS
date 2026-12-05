import assert from "node:assert/strict";
import fs from "node:fs";
import {createJiti} from "jiti";

const data = name => JSON.parse(fs.readFileSync(new URL("../src/data/" + name + ".json", import.meta.url)));
const {originalFormulaFor, executableFormulaCompilationReferences} = await createJiti(import.meta.url).import("../src/lib/tcm-formula-provenance.ts");
const catalog = data("tcm-formula-governed-catalog").entries;
for (const [name, book, herbs] of [
  ["橘皮枳术丸","脾胃论",["枳实","陈皮","白术"]],
  ["补水汤","医理真传",["西洋参","黄柏","蜂蜜"]],
  ["一加减正气散","温病条辨",["藿香","厚朴","苦杏仁","茯苓皮","陈皮","神曲","麦芽","茵陈","大腹皮"]],
  ["五汁饮","温病条辨",["梨汁","荸荠汁","鲜苇根汁","麦冬汁","藕汁"]],
]) {
  const row = catalog.find(r => r.name === name && r.source === "《" + book + "》");
  const checkComposition = candidate => assert.deepEqual(candidate?.ingredients, herbs, name);
  checkComposition(row);
  assert.throws(() => checkComposition({...row, ingredients: row.ingredients.slice(1)}), assert.AssertionError);
  assert.ok(originalFormulaFor(name, {book}), name);
  assert.equal(originalFormulaFor(name, {book:"金匮要略"}), undefined, name);
  const refs = executableFormulaCompilationReferences([name]);
  if (name === "五汁饮") assert.equal(refs.length, 0, name);
  else assert.ok(refs.some(ref => ref.source === row.source), name);
}
for (const [name, book] of [["姜桂汤","医理真传"], ["滋肾丸","兰室秘藏"], ["通关丸","兰室秘藏"], ["五君子煎","景岳全书"]]) {
  assert.ok(originalFormulaFor(name, {book}), name + book);
}
assert.ok(executableFormulaCompilationReferences(["姜桂汤"]).some(ref => ref.source === "《医理真传》"));
const rows = data("tcm-formula-original-compositions.source").rows;
const herbs = (name, book) => rows.find(r => r.name === name && r.book === book).ingredients.map(i => i.herb);
assert.ok(herbs("桂枝龙骨牡蛎汤", "医理真传").includes("附子"));
assert.ok(!herbs("桂枝加龙骨牡蛎汤", "金匮要略").includes("附子"));
assert.ok(herbs("半夏白术天麻汤", "脾胃论").includes("黄柏"));
assert.ok(!herbs("半夏白术天麻汤", "医学心悟").includes("黄柏"));
for (const [name, term] of [["潜阳丹","纳气归肾"], ["姜附茯半汤","回阳降逆"], ["补坎益离丹","壮君火"], ["姜桂汤〔《医理真传》·扶上阳方〕","扶上阳"]]) {
  const row = catalog.find(r => r.name === name);
  const checkFunction = candidate => {
    assert.ok(candidate.functions?.includes(term), name);
    assert.ok(candidate.verification.some(v => v.title.includes(term)), name);
  };
  checkFunction(row);
  assert.throws(() => checkFunction({...row, functions: []}), assert.AssertionError);
  assert.throws(() => checkFunction({...row, verification: []}), assert.AssertionError);
}
console.log("原方出处、组成、剂量编译与原著功用核对通过");
