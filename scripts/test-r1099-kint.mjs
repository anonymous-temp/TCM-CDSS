import assert from "node:assert/strict";
import { test } from "node:test";
import { evidenceIdentity } from "./lineage-entries/formula-chapters.mjs";
import { data, normalizeExtractedFormula, registry, ts } from "./lineage-entries/normalize.mjs";

const {
  bookQualifiedFormulaName, executableFormulaCompilationReferences, governedFormulaCompilationRow, originalFormulaFor,
} = ts("@/lib/tcm-formula-provenance.ts");
const { lineageEntryFormulaMatch } = ts("@/lib/lineage-entry-formulas.ts");
const catalog = data("tcm-formula-governed-catalog").entries;
const additions = data("tcm-formula-catalog-collation.source").entries.filter(
  (row) => row.adjudicationRef === "ADJ-LINEAGE-20261208" && row.action === "add",
);

test("核过的异写按所在书找到指定目录身份", () => {
  const aliases = registry("formula-book-spellings");
  assert.equal(aliases.length, 24);
  for (const { written, extracted, aliasBooks, target } of aliases) {
    const row = catalog.find((candidate) => candidate.name === target.name && candidate.source === `《${target.book}》`);
    for (const book of aliasBooks) {
      for (const spelling of new Set([written, extracted ?? written])) {
        const resolved = normalizeExtractedFormula(spelling, book);
        assert.deepEqual([resolved.name, resolved.book, resolved.catalogId, resolved.compilable],
          [target.name, target.book, row.id, true], `${book}·${spelling}`);
      }
    }
  }
});

test("《医法圆通》的异写不借给别书或裸名，仍可回查原写下的逐句复核", () => {
  const written = "鸡子黄连汤";
  const book = "医法圆通";
  const originalKey = normalizeExtractedFormula(written, "医理真传");
  assert.equal(originalKey.catalogId, undefined);
  assert.equal(governedFormulaCompilationRow(written), undefined);
  assert.deepEqual(evidenceIdentity(normalizeExtractedFormula(written, book)), originalKey);
});

test("本轮自立方走原书限定路径，目录与原方都不进入裸名路径", () => {
  assert.equal(additions.length, 23);
  for (const { name, source } of additions) {
    const row = catalog.find((candidate) => candidate.name === name && candidate.source === source);
    const qualifiedName = bookQualifiedFormulaName(name, source);
    assert.deepEqual([row.scope, row.retrievalEligible, governedFormulaCompilationRow(qualifiedName, true)?.id],
      ["lineage", false, row.id], qualifiedName);
    assert.equal(executableFormulaCompilationReferences([qualifiedName]).length, 1, qualifiedName);
    const bare = name.replace(/〔[^〕]+〕$/u, "");
    assert.notEqual(governedFormulaCompilationRow(bare)?.id, row.id, bare);
    assert.notEqual(originalFormulaFor(bare)?.book, source.slice(1, -1), bare);
    const original = originalFormulaFor(qualifiedName) ?? originalFormulaFor(bookQualifiedFormulaName(bare, source));
    assert.deepEqual([original?.book, original?.tier], [source.slice(1, -1), "original_text"], qualifiedName);
  }
});

test("条目与按书方剂索引保留三首点名方的识证原句及可编译身份", () => {
  for (const { lineage, name, book, work, line, literal } of [
    { lineage: "support-yang", name: "黄连阿胶汤", book: "伤寒论", work: "医法圆通", line: 179, literal: "鸡子黄连汤" },
    { lineage: "support-yang", name: "麻黄附子细辛汤", book: "伤寒论", work: "医法圆通", line: 1970, literal: "麻辛附子汤" },
    { lineage: "spleen-stomach", name: "芍药补气汤", book: "东垣试效方", work: "东垣试效方", line: 1097, literal: "皮肤间麻木" },
  ]) {
    const indexed = lineageEntryFormulaMatch(lineage, { name, book });
    assert.ok(indexed?.catalogId, name);
    const expected = governedFormulaCompilationRow(bookQualifiedFormulaName(name, book), true);
    assert.equal(indexed.catalogId, expected?.id, name);
    const entries = data(`lineage-entries/${lineage}`).entries;
    assert.ok(entries.some((entry) => indexed.entryIds.includes(entry.id)
      && entry.formulas.some((formula) => formula.catalogId === indexed.catalogId && formula.compilable)
      && entry.positions.some((position) => position.part === "识证" && position.book === work
        && position.line === line && position.quote.includes(literal))), `${name}·${work}·${line}`);
  }
});
