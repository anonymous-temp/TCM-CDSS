import assert from "node:assert/strict";
import fs from "node:fs";
import {createJiti} from "jiti";

const data = name => JSON.parse(fs.readFileSync(new URL("../src/data/" + name + ".json", import.meta.url)));
const {originalFormulaFor, executableFormulaCompilationReferences, formulaCompilationReferences, governedFormulaCompilationRowInBook, identifyKnownFormulaNames} = await createJiti(import.meta.url).import("../src/lib/tcm-formula-provenance.ts");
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
// 逐首走方名识别、目录解析与实际编译入口；出处采用原载，扶阳所用方另核原书。
const schoolFormulas = [
  ["景岳全书", "五君子煎 毓麟珠 左归丸 右归丸 暖肝煎 济川煎 玉女煎"],
  ["温病条辨", "宣痹汤 三仁汤 增液汤 一加减正气散 五汁饮"],
  ["脾胃论", "升阳益胃汤 橘皮枳术丸"],
  ["内外伤辨惑论", "羌活胜湿汤 升阳散火汤"],
  ["兰室秘藏", "清胃散 当归六黄汤"],
  ["丹溪心法", "越鞠丸 保和丸 二妙散 莲心散"],
  ["医理真传", "潜阳丹 姜桂汤 桂枝龙骨牡蛎汤"],
  ["金匮要略", "桂苓术甘汤 肾着汤 桂枝加龙骨牡蛎汤"],
  ["御药院方", "封髓丹"],
  ["伤寒论", "白通汤 真武汤"],
  ["三因极一病证方论", "附子理中汤"],
];
for (const [book, names] of schoolFormulas) {
  for (const name of names.split(" ")) {
    const cited = name + "（《" + book + "》）";
    const recognized = identifyKnownFormulaNames(name + "加减");
    if (name !== "潜阳丹") assert.ok(recognized.includes(name === "桂苓术甘汤" ? "苓桂术甘汤" : name), name);
    for (const input of [name, cited]) {
      const refs = formulaCompilationReferences([input]);
      if (name === "莲心散") assert.deepEqual(refs, [], input);
      else assert.deepEqual(refs.map(ref => ref.source), ["《" + book + "》"], input);
      const executable = executableFormulaCompilationReferences([input]);
      assert.equal(executable.length, ["莲心散", "五汁饮"].includes(name) ? 0 : 1, input);
    }
  }
}
for (const [name, book, defaultBook] of [
  ["清暑益气汤", "脾胃论", "温热经纬"], ["清暑益气汤", "内外伤辨惑论", "温热经纬"],
  ["润肠丸", "脾胃论", "沈氏尊生书"], ["滋肾丸", "兰室秘藏", "医方集解"],
  ["通关丸", "兰室秘藏", "绛雪园古方选注"],
]) {
  assert.ok(identifyKnownFormulaNames(name + "加减").includes(name), name);
  const original = originalFormulaFor(name, {book});
  assert.ok(original && (original.book === book || original.citedBooks?.includes(book)), name + book);
  const identity = {
    "清暑益气汤": "东垣清暑益气汤",
    "润肠丸": "润肠丸〔《脾胃论》·肠燥便秘〕",
    "滋肾丸": "滋肾通关丸",
    "通关丸": "滋肾通关丸",
  }[name];
  const checkBook = refs => {
    assert.equal(refs.length, 1, name);
    assert.ok(refs[0].source.includes("《" + book + "》"), identity);
  };
  checkBook(executableFormulaCompilationReferences([identity]));
  // 第七十四轮：方名带书名时按那本书取同名方（此前取到的是另一本书的同名方）。
  checkBook(executableFormulaCompilationReferences([name + "（《" + book + "》）"]));
  checkBook(executableFormulaCompilationReferences(["《" + book + "》" + name]));
  assert.equal(executableFormulaCompilationReferences([name + "（《" + book + "》）"])[0].formulaName, name, "基准方名用所问写法");
  assert.throws(() => checkBook([{source: "《" + defaultBook + "》"}]), assert.AssertionError);
  assert.deepEqual(executableFormulaCompilationReferences([name]).map(ref => ref.source), ["《" + defaultBook + "》"], name);
}
// 同名分书后，带书名的编译取东垣原方，裸方名继续取原有目录正选。
const dongyuanBanxia = "半夏白术天麻汤";
const sourceChecks = (references) => {
  assert.deepEqual(references.map(({ source }) => source), ["《脾胃论》"]);
  assert.ok(references[0].ingredients.includes("黄柏"));
};
sourceChecks(executableFormulaCompilationReferences([`${dongyuanBanxia}（《脾胃论》）`]));
const cheng = executableFormulaCompilationReferences([dongyuanBanxia]);
assert.deepEqual(cheng.map(({ source }) => source), ["《医学心悟》"]);
assert.throws(() => sourceChecks(cheng), assert.AssertionError);
assert.throws(() => sourceChecks([{ ...cheng[0], source: "《脾胃论》" }]), assert.AssertionError);
for (const name of ["清胃散", "升阳散火汤"]) {
  const reference = governedFormulaCompilationRowInBook(name, "脾胃论");
  assert.ok(reference, name);
  assert.deepEqual(executableFormulaCompilationReferences([`${name}（《脾胃论》）`]).map((r) => r.source), ["《脾胃论》"]);
}

assert.deepEqual(herbs("大补丸", "丹溪心法"), ["黄柏"]);
assert.ok(herbs("大补阴丸", "丹溪心法").includes("知母"));
const zheng = executableFormulaCompilationReferences(["桂枝龙骨牡蛎汤"])[0];
assert.ok(zheng.ingredients.some(herb => herb.includes("附子")));
console.log("原方出处、组成、剂量编译与原著功用核对通过");
