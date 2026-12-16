import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { buildFormulaIndex } from "./lineage-entries/build-formula-index.mjs";
import { distinguishFormula } from "./lineage-entries/formula-chapters.mjs";
import { cleanPosition, evidenceFields, formulaBranch, splitQualifiedSign, validateCorrection } from "./lineage-entries/position-evidence.mjs";
import { data, normalizeExtractedFormula, quoteStream, registry } from "./lineage-entries/normalize.mjs";

const questionSources = new Map(Object.entries(registry("questions")).flatMap(([work, rows]) =>
  rows.map((row) => [work + ":" + row.line, row.quote])));
const manifest = data("lineage-entries/manifest");
const entries = (lineage) => data("lineage-entries/" + lineage).entries;
const positions = (lineage, name) => entries(lineage)
  .filter((entry) => entry.aspect === "方证" && entry.formulas.some((formula) => formula.name === name))
  .flatMap((entry) => entry.positions);
const named = (lineage, name, book, line) => positions(lineage, name)
  .find((position) => position.book === book && position.line === line);

test("all published witnesses occur in their own quotation and branch", () => {
  for (const lineage of Object.keys(manifest.lineages)) {
    for (const entry of entries(lineage)) {
      for (const position of entry.positions) {
        const quote = quoteStream(position.quote);
        const branch = position.branch ? quoteStream(position.branch) : quote;
        assert.ok(branch && quote.includes(branch), entry.id + "#" + position.n);
        for (const field of evidenceFields) for (const term of position[field] ?? []) {
          const literal = quoteStream(term);
          const question = position.question;
          // 第一〇八轮：问句的复合表现拆出的核心词与时间前提（「五更后常梦遗精」→「遗精」「五更后」），仍须逐字在问句原文里。
          const splitFromQuestion = (question?.signs ?? []).some((sign) => {
            const split = splitQualifiedSign(sign);
            return split && (field === "signs" ? split.core === term : field === "when" && split.premises.includes(term));
          });
          const fromQuestion = (question?.[field]?.includes(term) || splitFromQuestion) && question.line < position.line &&
            questionSources.get(position.workId + ":" + question.line) === question.quote && quoteStream(question.quote).includes(literal);
          assert.ok(literal && (branch.includes(literal) || fromQuestion), `${entry.id}#${position.n} ${field} ${term}`);
        }
        if (position.needsReread) assert.ok(evidenceFields.every((field) => !position[field]?.length), entry.id);
      }
    }
  }
});

test("an empty identification title falls back to the formula name", () => {
  for (const lineage of Object.keys(manifest.lineages)) for (const entry of entries(lineage)) {
    assert.ok(entry.title);
    assert.doesNotMatch(entry.title, /undefined/u, entry.id);
  }
});

test("prescription branches keep separate positive and negative observations", () => {
  const cold = named("support-yang", "理中丸", "医法圆通", 116);
  const hot = positions("support-yang", "五苓散").find((p) => p.book === "医法圆通" && p.line === 116 && p.branch?.includes("热多"));
  assert.deepEqual(cold?.signs, ["寒多不饮水"]);
  assert.deepEqual(cold.neg, ["饮水"]);
  assert.equal(cold.spk, "眉批");
  assert.ok(hot?.signs.includes("热多欲饮水"));
  assert.deepEqual(hot.neg, []);
  const quote = "腹痛者，宜理中丸；若烦渴者，宜五苓散";
  assert.equal(formulaBranch(quote, { name: "理中丸" }, ["五苓散"]).branch, "腹痛者，宜理中丸");
  const uncertain = cleanPosition({ part: "识证", quote, signs: ["腹痛", "烦渴"], when: [], neg: [], except: [] },
    { formula: { name: "理中汤" }, peers: ["五苓散"] });
  assert.equal(uncertain.needsReread, true);
  assert.deepEqual(uncertain.signs, []);
});

test("the two Xuanbi formulas follow their source chapters and only one has a catalog lock", () => {
  const library = data("lineage-entries/warm-disease");
  const selected = library.entries.filter((entry) => entry.aspect === "方证"
    && ["宣痹汤", "中焦宣痹汤"].includes(entry.formulas[0].name));
  const upper = selected.find((entry) => entry.formulas[0].variant === "上焦篇");
  const middle = selected.find((entry) => entry.formulas[0].variant === "中焦篇");
  assert.ok(upper && middle && upper.id !== middle.id);
  assert.deepEqual(upper.positions.map(({ line }) => line), [739]);
  assert.equal(upper.formulas[0].sourceBook, "温病条辨");
  assert.equal(upper.formulas[0].book, "");
  assert.equal(upper.formulas[0].catalogId, undefined);
  assert.equal(upper.formulas[0].compilable, false);
  assert.ok(middle.positions.some(({ line }) => line === 1704));
  assert.ok(middle.positions.every(({ line }) => line >= 1704 && line <= 1718));
  assert.ok(middle.formulas[0].compilable && middle.formulas[0].catalogId);
  const index = buildFormulaIndex([library])["warm-disease"];
  assert.deepEqual(JSON.parse(JSON.stringify(index)), data("tcm-lineage-entry-formulas")["warm-disease"]);
  assert.ok(index.referenceFormulas.some((row) => row.variant === "上焦篇" && row.entryIds.includes(upper.id)));
  assert.ok(index.formulas.some((row) => row.variant === "中焦篇" && row.entryIds.includes(middle.id)));
  assert.ok(!index.formulas.some((row) => row.entryIds.includes(upper.id)));
  const unknown = distinguishFormula({ name: "宣痹汤", book: "温病条辨" },
    { workId: "alternate-edition", book: "温病条辨", sec: "湿温", line: 739 });
  assert.equal(unknown.unverifiedVariant, true);
  assert.equal(unknown.book, "");
});

test("formula-source prefixes bind the earlier work or remain unbound", () => {
  const yinchen = normalizeExtractedFormula("《济生》茵陈汤", "丹溪心法");
  assert.equal(yinchen.name, "茵陈汤");
  assert.equal(yinchen.book, "严氏济生方");
  assert.equal(yinchen.catalogId, undefined);
  assert.equal(normalizeExtractedFormula("《三因》散聚汤", "金匮翼").book, "三因极一病证方论");
  assert.equal(normalizeExtractedFormula("《济生》茵陈汤", "伤寒论").book, "");
  assert.equal(normalizeExtractedFormula("《某书》茵陈汤", "丹溪心法").book, "");
});

test("audited source clauses put observations, diseases and mechanisms in separate fields", () => {
  const gingival = named("spleen-stomach", "清胃散", "脾胃论", 1289);
  assert.deepEqual(gingival?.signs, ["上下牙痛不可忍", "牵引头脑满热", "发大痛", "喜寒恶热"]);
  const abdominal = named("warm-disease", "一加减正气散", "温病条辨", 1638);
  assert.equal(abdominal?.part, "识证");
  assert.deepEqual(abdominal.signs, ["脘连腹胀", "大便不爽"]);
  const pulse = named("nourish-yin-danxi", "四物汤", "丹溪心法", 3323);
  assert.deepEqual(pulse?.signs, ["脉数而无力"]);
  assert.deepEqual(pulse?.mech, ["阴虚"]);
  const cough = named("nourish-yin-danxi", "四物汤", "丹溪心法", 1724);
  assert.deepEqual(cough?.dz, ["劳嗽"]);
  assert.deepEqual(cough?.when, []);
  const quote = "阴虚者，脉数而无力，宜四物汤";
  assert.equal(validateCorrection({ quote }, { branch: quote, part: "识证", signs: ["脉数而无力"] }), true);
  for (const field of evidenceFields) {
    assert.equal(validateCorrection({ quote }, { branch: quote, part: "识证", [field]: ["无此字词"] }), false, field);
  }
  assert.equal(validateCorrection({ quote }, { quote: quote + "。另加一句。", branch: quote, part: "识证" }), false);
});

test("medical corpus range and archived variants agree on the two passages", () => {
  const registry = JSON.parse(readFileSync(new URL("./lineage-entries/registry/formula-chapters.json", import.meta.url), "utf8"));
  const [upper, middle] = registry.families[0].variants;
  assert.match(upper.compositionQuote, /枇杷叶.*郁金.*射干.*白通草.*香豆豉/u);
  const row = data("tcm-formula-original-compositions.source").rows.find((item) =>
    item.name === middle.originalName && item.variant === middle.originalVariant);
  assert.equal(row?.ingredients.length, 9);
});
