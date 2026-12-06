import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { buildEntries, detectBorrowing, identificationLinks } from "./lineage-entries/build-entries.mjs";
import { canonicalFormulaBook, data, displayQuote, fixTranscription, formulaKey, isNonFormula, normalizeExtractedFormula, normalizeFormula, normalizeHerb, quoteStream, readJson, root, ts } from "./lineage-entries/normalize.mjs";

const directory = process.env.LINEAGE_TEST_OUTPUT || path.join(root, "src/data/lineage-entries");
const manifest = readJson(path.join(directory, "manifest.json"));
const file = (lineage) => readJson(path.join(directory, `${lineage}.json`));
const enums = {
  aspects: new Set(["方证", "证治", "用药", "禁忌", "纲要", "鉴别", "预后"]),
  parts: new Set(["识证", "治法", "加减", "禁忌", "煎服", "方解", "用药", "论", "鉴别", "预后"]),
  roles: new Set(["一般", "细化", "例外", "相反", "引述"]),
};
const inTemp = async (run) => {
  const temporary = mkdtempSync(path.join(root, "scripts/lineage-entries/.test-"));
  try {
    return await run(temporary);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
};

test("schema, quotes, keys and metadata match the manifest", () => {
  const ids = new Set();
  assert.equal(manifest.schemaVersion, "tcm-lineage-entries-manifest-v1");
  assert.deepEqual(readdirSync(directory).sort(), ["manifest.json", ...Object.keys(manifest.lineages).map((lineage) => `${lineage}.json`)].sort());
  for (const [lineage, counts] of Object.entries(manifest.lineages)) {
    const library = file(lineage);
    assert.equal(library.schemaVersion, "tcm-lineage-entries-v1");
    assert.equal(library.lineage, lineage);
    assert.equal(library.version, createHash("sha256").update(JSON.stringify(library.entries)).digest("hex").slice(0, 16));
    assert.equal(library.version, counts.version);
    assert.equal(library.entries.length, counts.entries);
    assert.equal(library.works.length, counts.works);
    assert.equal(library.entries.reduce((sum, item) => sum + item.positions.length, 0), counts.positions);
    assert.equal(library.entries.filter((entry) => entry.aspect === "方证").length, counts.formulaEntries);
    const declaredWorks = new Set(library.works.map((work) => work.workId));
    assert.equal(declaredWorks.size, counts.works);
    for (const entry of library.entries) {
      assert.match(entry.id, new RegExp(`^L:${lineage}:[a-f0-9]{10}$`, "u"));
      assert.ok(!ids.has(entry.id), entry.id);
      ids.add(entry.id);
      assert.equal(entry.lineage, lineage);
      assert.ok(enums.aspects.has(entry.aspect), entry.aspect);
      assert.ok(entry.title && entry.positions.length && entry.positions.length <= (entry.aspect === "纲要" ? 12 : 14));
      assert.ok(entry.signs.length <= 24);
      assert.equal(entry.tier, entry.support >= 2 ? "domain" : "case");
      assert.equal(entry.kind, entry.positions.some((p) => p.role === "相反") ? "problem" : "insight");
      if (entry.aspect === "方证") {
        assert.equal(entry.formulas.length, 1);
        // 没有识证论断的方不发布；逐首核对过归属的本派方可以只带归属引文（方解）。论及病证多的方按病证拆开后（第七十四轮），
        // 拆出的条目可以只含带条件的治法论断（「劳嗽，宜四物汤…」），运行时同样据以核对。
        assert.ok(entry.positions.some((p) => p.part === "识证" || (p.part === "方解" && p.origin === "curated")
          || (p.part === "治法" && (p.signs.length || p.when.length || p.dz?.length))), entry.title);
      }
      // 今人综述、百科、报刊只留在流派卡字段的来历里，不进方证、证治、鉴别、禁忌条目，也不进适用界限条目。
      if (entry.aspect !== "纲要" || entry.tags?.includes("applicability")) {
        assert.ok(entry.positions.every((p) => !p.workId.startsWith("cited:")), `${entry.title} · 今人材料`);
      }
      for (const position of entry.positions) {
        if (!position.workId.startsWith("cited:")) assert.doesNotMatch(position.book, /维基|百科|博客|网$/u, position.book);
      }
      assert.equal(new Set(entry.positions.map((position) => position.quote)).size, entry.positions.length);
      for (const [index, position] of entry.positions.entries()) {
        assert.equal(position.n, index + 1);
        assert.ok(enums.parts.has(position.part), position.part);
        assert.ok(enums.roles.has(position.role), position.role);
        assert.ok(["extracted", "curated"].includes(position.origin));
        for (const key of ["says", "quote", "book", "workId", "spk"]) assert.ok(position[key]?.trim(), `${entry.id} ${key}`);
        assert.equal(typeof position.sec, "string");
        for (const key of ["signs", "neg", "when", "except", "act"]) assert.ok(Array.isArray(position[key]), `${entry.id} ${key}`);
        const length = [...position.quote].length;
        assert.ok(length >= 8 && length <= 200, position.quote);
        assert.ok(Number.isInteger(position.line) && position.line >= (position.origin === "extracted" ? 1 : 0));
        assert.ok(declaredWorks.has(position.workId), position.workId);
      }
    }
  }
});

test("the same cards and cases reproduce every library byte", async () => {
  await inTemp((outputDir) => {
    buildEntries({ exportDir: process.env.LINEAGE_TEST_EXPORT, outputDir, persistInputs: false });
    assert.deepEqual(readdirSync(outputDir).sort(), readdirSync(directory).sort());
    for (const name of readdirSync(directory)) {
      assert.ok(readFileSync(path.join(outputDir, name)).equals(readFileSync(path.join(directory, name))), name);
    }
  });
});

test("all 103 jingfang records retain their exact source quotations", async () => {
  const library = ts("../../src/lib/lineage-entry-library.server.ts");
  const { patterns } = data("tcm-jingfang-patterns.source");
  assert.equal(patterns.length, 103);
  for (const record of patterns) {
    const entries = await library.lineageFormulaEntries("classical-formula", { name: record.formula });
    for (const clause of record.clauses) {
      const exact = entries.flatMap((entry) => entry.positions).find((row) =>
        row.part === "识证" && row.origin === "curated" && row.book === clause.book
        && row.line === clause.line && row.quote === clause.text);
      assert.ok(exact, `${record.formula} · ${clause.text}`);
      const branch = quoteStream(exact.branch ?? exact.quote);
      const writtenSigns = exact.needsReread ? [] : record.keySymptoms.filter((sign) => branch.includes(quoteStream(sign)));
      const expected = new Map();
      for (const sign of writtenSigns) {
        const term = quoteStream(sign);
        if (!expected.has(term) && !writtenSigns.some((other) => {
          const full = quoteStream(other);
          return full !== term && full.includes(term);
        })) expected.set(term, sign);
      }
      assert.deepEqual(exact.signs, [...expected.values()], `${record.formula} · ${clause.text}`);
    }
  }
});

test("all lineage cards retain applicability wording with a source", async () => {
  const library = ts("../../src/lib/lineage-entry-library.server.ts");
  const { LINEAGE_CARDS } = ts("../../src/lib/tcm-lineages.ts");
  for (const card of LINEAGE_CARDS.filter((card) => card.code !== "unrestricted")) {
    const rows = await library.lineageApplicabilityEntries(card.code);
    assert.ok(rows.some((entry) => entry.positions.some((p) => p.says === card.applicability && p.origin === "curated")), card.code);
    assert.ok(rows.some((entry) => entry.positions.some((p) => p.says === card.cautions.join("；") && p.origin === "curated")), card.code);
  }
});

test("image carries selectable lineages only, and the loader keeps a bounded number in memory", async () => {
  const manifest = data("lineage-entries/manifest");
  const config = readFileSync(new URL("../next.config.ts", import.meta.url), "utf8");
  const excluded = new Set([...config.matchAll(/"src\/data\/lineage-entries\/([a-z0-9-]+)\.json"/gu)].map((match) => match[1]));
  const reserve = Object.entries(manifest.lineages).filter(([, row]) => row.status === "reserve").map(([code]) => code);
  assert.deepEqual([...excluded].sort(), reserve.sort());
  const { LINEAGE_CARDS } = ts("../../src/lib/tcm-lineages.ts");
  for (const card of LINEAGE_CARDS) assert.ok(!excluded.has(card.code), card.code);
  // 依次读四派：最早读的那一派被换出，再读时是新解析的对象；最近读的仍是同一个对象。
  const library = ts("../../src/lib/lineage-entry-library.server.ts");
  const first = await library.loadLineageEntryFile("support-yang");
  const second = await library.loadLineageEntryFile("classical-formula");
  await library.loadLineageEntryFile("nourish-yin-danxi");
  assert.equal(await library.loadLineageEntryFile("support-yang"), first);
  await library.loadLineageEntryFile("spleen-stomach");
  assert.equal(await library.loadLineageEntryFile("support-yang"), first);
  assert.notEqual(await library.loadLineageEntryFile("classical-formula"), second);
});

test("school usage retains the source of each approved quotation", async () => {
  const library = ts("../../src/lib/lineage-entry-library.server.ts");
  const { schoolUsage } = data("tcm-formula-lineage-affinity.source");
  for (const row of schoolUsage.filter(({ status }) => ["evidence_approved", "clinician_approved"].includes(status))) {
    const entries = await library.lineageFormulaEntries(row.lineageCode, { name: row.formulaName, book: row.source });
    const references = (await library.loadLineageEntryFile(row.lineageCode))?.entries.filter((entry) =>
      entry.formulas.some((formula) => formula.unverifiedVariant && !formula.book && formula.name === row.formulaName
        && canonicalFormulaBook(formula.sourceBook) === canonicalFormulaBook(row.source))) ?? [];
    for (const citation of row.evidence) {
      const localLines = row.evidence.filter((source) => source.quote === citation.quote && source.line > 0)
        .map((source) => source.line);
      // 条目里的引文去掉了录文折行与格式标记、按转写订正表订正过（第七十四轮）。
      const quote = displayQuote(fixTranscription(citation.quote));
      const kept = [...entries, ...references].some((entry) => entry.positions.some((p) => p.origin === "curated" && p.quote === quote
        && p.part === "方解" && (localLines.length ? localLines.includes(p.line) : p.line === 0)));
      // 本机录文里的原著引文必须保留；网页来源只有能对上登记著作的才保留（今人综述不进条目，由上一项断言兜住）。
      if (citation.localFile) assert.ok(kept, `${row.lineageCode} · ${row.formulaName} · ${citation.quote}`);
    }
  }
});

function fixtureCard(overrides) {
  return {
    card_id: "card", work_id: "book", title: "测试录文", author: "", era_rank: 100,
    lineages: ["general"], tier: "A", file: "fixture.txt", sec: "测试篇", spk: "本文", kind: "方证",
    pre: ["前提"], dz: [], pt: ["测试证"], sx: ["测试表现"], neg: [], mt: [], fx: ["测试方"], hb: [],
    act: [], cond: ["前提", "条件"], exc: [], st: "测试论断", stance: "主张", ref: "", q: "這是測試用的古籍引文連續文字",
    line: 1, quote_start: 1, quote_end: 15, window_id: "window", ...overrides,
  };
}

test("extraction keeps both schools, discards modern commentary, and counts copied evidence once", async () => {
  const earlier = fixtureCard({ card_id: "earlier", lineages: ["general", "hejian-cold-cool"],
    dz: ["虛構試驗病名"], hb: ["虛構試驗飲片"] });
  const copied = fixtureCard({ card_id: "copied", work_id: "later", era_rank: 200, line: 2,
    q: "這是測試用的古籍引文連續字句" });
  const otherEarly = fixtureCard({ card_id: "short", q: "藥可兼方可以臨證參考" });
  const otherLate = fixtureCard({ card_id: "short-copy", work_id: "later", era_rank: 200, q: "药可兼方可以临证参考" });
  assert.equal(detectBorrowing([copied, otherLate, earlier, otherEarly]).get("copied"), "book");
  assert.ok(!detectBorrowing([otherEarly, otherLate]).has("short-copy"));
  await inTemp((temporary) => {
    const cards = [earlier, copied, fixtureCard({ card_id: "modern", sec: "編者按", q: "編者整理後添加的一條病例論述" }),
      fixtureCard({ card_id: "exception", work_id: "later", era_rank: 200, kind: "禁忌", line: 3,
        exc: ["例外"], act: ["禁：测试"], q: "只能用於另一種特殊的情形不可照用" }),
      fixtureCard({ card_id: "continuation", work_id: "yili-zhenchuan", file: "641-医理真传.txt", sec: "切脉",
        line: 159, q: "沒有獨立標題但是今人按語的後續" })];
    const cases = [
      { case_id: "case", ...earlier },
      { case_id: "modern-case", ...earlier, spk: "按語（今人）" },
    ];
    const outputDir = path.join(temporary, "output");
    for (const [name, rows] of [["cards", cards], ["cases", cases]]) {
      writeFileSync(path.join(temporary, `${name}.jsonl`), rows.map((row) => JSON.stringify(row)).join("\n") + "\n");
    }
    const stats = buildEntries({ exportDir: temporary, outputDir, persistInputs: false });
    const exported = readJson(path.join(outputDir, "manifest.json"));
    const entries = readJson(path.join(outputDir, "general.json")).entries;
    const supplement = readJson(path.join(outputDir, "warm-disease.json")).entries
      .find((entry) => entry.formulas.some((formula) => formula.name === "一加减正气散"));
    assert.ok(supplement?.positions.some((position) => position.part === "识证" &&
      position.book === "温病条辨" && position.line === 1638 && position.signs.includes("大便不爽")));
    assert.equal(exported.lineages.general.status, "reserve");
    assert.equal(exported.lineages["hejian-cold-cool"]?.entries, 1);
    assert.equal(stats.modernCards, 2);
    assert.equal(stats.modernContinuationCards, 1);
    assert.equal(stats.modernCases, 1);
    assert.equal(stats.lineages.general.borrowed, 1);
    assert.equal(stats.borrowedFrom.copied, "book");
    assert.equal(entries[0].cases, 1);
    assert.deepEqual(entries[0].diseases, earlier.dz);
    assert.deepEqual(entries[0].herbs, earlier.hb);
    assert.deepEqual(stats.lineages.general.unknownDiseases, earlier.dz);
    assert.deepEqual(stats.lineages.general.unknownHerbs, earlier.hb);
    assert.deepEqual(entries[0].positions.find((p) => p.role === "引述")?.quote, copied.q);
    assert.deepEqual(entries[0].positions[0].when, [], "前提与条件均未出现于引文");
    assert.equal(entries[0].positions.find((p) => p.part === "禁忌")?.role, "例外");
    assert.ok(!entries[0].positions.some((p) => p.line === 1 && p.quote.includes("編者")));
    const copiedAlone = fixtureCard({ ...cards[3], card_id: "extra", work_id: "book", line: 4,
      fx: ["仅有煎服的测试方"], kind: "煎服" });
    writeFileSync(path.join(temporary, "cards.jsonl"), [earlier, copied, copiedAlone].map((row) => JSON.stringify(row)).join("\n"));
    buildEntries({ exportDir: temporary, outputDir, persistInputs: false });
    const [combined] = readJson(path.join(outputDir, "general.json")).entries;
    assert.equal(combined.support, 1);
  });
});

const signCard = fixtureCard({ card_id: "sign", fx: [], kind: "辨识", dz: ["湿温"], pre: [],
  q: "湿温则胸闷不饥午后身热", quote_start: 0, quote_end: 11, following_separator: "。", window_id: "book#00000" });
const anchorCard = fixtureCard({ card_id: "anchor", fx: ["测试方"], kind: "禁忌", dz: [], pre: ["湿温"],
  q: "若误下则洞泄测试方主之", quote_start: 12, quote_end: 23, window_id: "book#00001", sx: [] });

function links(signs, anchor = anchorCard, cases = []) {
  return identificationLinks([...signs, anchor], new Map([["test", [
    { card: anchor, writtenNames: ["测试方"] },
  ]]]), cases);
}

test("a formula's own indication statement survives the position cap and leads the entry", async () => {
  // 十六条只带前提的提及在前，卷末才是这首方自己的主治句（列了见证）：容量 14 条，主治句必须留下并排第一。
  const mentions = Array.from({ length: 16 }, (_, i) => fixtureCard({ card_id: `mention-${i}`, line: i + 1, quote_start: i * 40 + 1,
    quote_end: i * 40 + 20, fx: ["测试方", "另一方"], sx: [], cond: [`前提${i}`], pre: [],
    q: `第${"一二三四五六七八九十甲乙丙丁戊己"[i]}處提及宜用測試方與另一方之類主之` }));
  const own = fixtureCard({ card_id: "own", line: 900, quote_start: 9000, quote_end: 9030, fx: ["测试方"],
    sx: ["腰酸腿软", "自汗盗汗", "口燥舌干"], q: "治真陰不足腰酸腿軟自汗盜汗口燥舌乾俱宜此方" });
  await inTemp((temporary) => {
    const outputDir = path.join(temporary, "output");
    writeFileSync(path.join(temporary, "cards.jsonl"), [...mentions, own].map((row) => JSON.stringify(row)).join("\n") + "\n");
    writeFileSync(path.join(temporary, "cases.jsonl"), "");
    buildEntries({ exportDir: temporary, outputDir, persistInputs: false });
    const entries = readJson(path.join(outputDir, "general.json")).entries
      .filter((row) => row.aspect === "方证" && row.formulas[0].name === "测试方");
    // 第七十四轮：识证超过 8 条时按病证拆成几条条目，十七条论断都留下；主治句仍在第一条条目里排第一。
    assert.equal(entries.reduce((sum, row) => sum + row.positions.length, 0), 17);
    assert.ok(entries.every((row) => row.positions.length <= 14));
    const first = entries.find((row) => row.positions[0].quote === own.q);
    assert.ok(first, "主治句排在所在条目第一");
    assert.deepEqual(first.signs.slice(0, 3), own.sx);
  });
});

test("identification links consecutive original quotations across adjacent windows", () => {
  assert.deepEqual(links([signCard]).map((row) => [row.source.card_id, row.method]), [["sign", "相邻原句"]]);
});

test("identification requires a punctuated join in text and adjacent windows", () => {
  const target = { ...anchorCard, sec: "下一节" };
  assert.deepEqual(links([{ ...signCard, following_separator: "" }], target), []);
  assert.deepEqual(links([signCard], { ...target, window_id: "book#00002" }), []);
});

test("identification cannot cross an intervening formula", () => {
  const intervening = { ...signCard, card_id: "other", q: "前段另用别方而治之", quote_start: 7, quote_end: 16,
    fx: ["别方"], dz: ["别病"] };
  assert.deepEqual(links([signCard, intervening], { ...anchorCard, sec: "下一节" }), []);
});

test("identification requires a compatible disease", () => {
  assert.deepEqual(links([{ ...signCard, dz: ["伤寒"] }]), []);
});

test("identification with a gap uses a unique same-section disease group", () => {
  const target = { ...anchorCard, quote_start: 29, quote_end: 40 };
  assert.deepEqual(links([signCard], target).map((row) => row.method), ["同篇同病"]);
  const another = { ...signCard, card_id: "separate", quote_start: 15, quote_end: 26 };
  assert.deepEqual(links([signCard, another], target), []);
});

test("identification uses two preceding passages at most", () => {
  const more = Array.from({ length: 3 }, (_, i) => ({ ...signCard,
    card_id: String(i), quote_start: i * 12, quote_end: i * 12 + 11 }));
  const target = { ...anchorCard, quote_start: 36, quote_end: 47 };
  assert.deepEqual(links(more, target).map((row) => row.source.card_id), ["2", "1"]);
});

test("identification excludes a case and an ungrounded formula reference", () => {
  const sameCase = { ...signCard, case_id: "case" };
  assert.deepEqual(links([signCard], anchorCard, [sameCase]), []);
  const caseWithUse = { ...sameCase, window_id: anchorCard.window_id, quote_start: 30, quote_end: 41,
    rx_start: anchorCard.quote_start, rx_end: anchorCard.quote_end };
  assert.deepEqual(links([signCard], anchorCard, [caseWithUse]), []);
  assert.deepEqual(links([signCard], { ...anchorCard, q: "若误下则洞泄不可轻议之" }), []);
});

test("formula abbreviations resolve only to a unique established identity", () => {
  const names = (...values) => new Map(values.map((name) => {
    const formula = { name, book: "试录", compilable: false };
    return [name, new Map([[formulaKey(formula), formula]])];
  }));
  assert.equal(normalizeExtractedFormula("试验简名", "试录", names("试验简名丸")).name, "试验简名丸");
  assert.equal(normalizeExtractedFormula("试验简名", "试录", names("试验简名汤", "试验简名丸")).name, "试验简名");
  assert.equal(normalizeExtractedFormula("试验简名", "试录").name, "试验简名");
  assert.equal(normalizeExtractedFormula("六君", "试录", names("六君子汤")).name, "六君子汤");
  assert.equal(normalizeExtractedFormula("十全大补", "试录", names("十全大补汤")).name, "十全大补汤");
  for (const written of ["承气", "柴胡汤", "建中汤", "大小承气"]) {
    assert.equal(normalizeExtractedFormula(written, "伤寒论", names(written + "丸")).name, written);
  }
});

test("an extracted formula name cannot use a later identity to expand an abbreviation or a book citation", () => {
  const late = { name: "试验简名丸", book: "杂病源流犀烛", compilable: false };
  const early = { ...late, book: "卫生宝鉴" };
  const established = (...formulas) => new Map([[late.name, new Map(formulas.map((row) => [formulaKey(row), row]))]]);
  assert.deepEqual(normalizeExtractedFormula("试验简名", "景岳全书", established(late)),
    { name: "试验简名", book: "", compilable: false });
  assert.equal(normalizeExtractedFormula("试验简名", "景岳全书", established(late, early)).book, early.book);
  assert.equal(normalizeExtractedFormula("试验简名", "医理真传", established(late)).book, late.book);
  assert.equal(normalizeExtractedFormula("续命", "儒门事亲").name, "续命");
  assert.deepEqual(normalizeExtractedFormula("《卫生》润肠丸", "景岳全书"),
    { name: "《卫生》润肠丸", book: "", compilable: false });
  assert.equal(normalizeExtractedFormula("润肠丸", "景岳全书").book, "脾胃论");
});

test("an exact in-book formula keeps its own identity ahead of an alias", () => {
  assert.equal(normalizeExtractedFormula("二妙散", "丹溪心法").name, "二妙散");
});

test("conversion artifacts affect names only and keep the original writing", () => {
  const formula = normalizeExtractedFormula("半夏浓朴汤", "金匮要略");
  assert.equal(formula.name, "半夏厚朴汤");
  assert.deepEqual(formula.written, ["半夏浓朴汤"]);
  assert.equal(normalizeExtractedFormula("野狼牙汤", "金匮要略").name, "狼牙汤");
  assert.equal(normalizeHerb("浓朴"), "厚朴");
  assert.equal(quoteStream("半夏浓朴汤"), "半夏浓朴汤");
});

test("formula names exclude references, books and single herbs, and retain Lei Feng methods", () => {
  for (const label of ["本方", "前方", "原方", "上方", "柴胡", "泽泻", "升麻", "简易方", "《百一选方》"]) {
    assert.ok(isNonFormula(label), label);
  }
  assert.ok(!isNonFormula("柴胡汤"));
  assert.ok(!isNonFormula("辛凉解表法"));
  assert.deepEqual(normalizeExtractedFormula("辛凉解表法", "时病论"),
    { name: "辛凉解表法", book: "时病论", compilable: false });
});

test("built warm disease library retains the exact San Ren Tang identification and its condition", { skip: !process.env.LINEAGE_TEST_EXPORT }, () => {
  const entry = file("warm-disease").entries.find((row) => row.aspect === "方证" && row.formulas.some((f) => f.name === "三仁汤" && f.book === "温病条辨"));
  const position = entry?.positions.find((p) => p.part === "识证" && p.says.startsWith("据相邻原句，") && p.workId === "wenbing-tiaobian");
  assert.match(position?.quote ?? "", /胸闷不饥，午后身热/u);
  assert.ok(position?.when.includes("湿温"));
});

const query = { diseases: [], findings: [], formulaNames: [] };

function fixtureEntry(suffix, changes = {}) {
  return {
    id: `L:fixture:${String(suffix).padStart(10, "0")}`, lineage: "fixture", title: String(suffix),
    aspect: "证治", kind: "insight", formulas: [], signs: [], positions: [],
    herbs: [], diseases: [], patterns: [], methods: [], tier: "case", support: 1, cases: 0,
    ...changes,
  };
}

function fixtureFile(entries, lineage = "fixture") {
  return { schemaVersion: "tcm-lineage-entries-v1", lineage, version: "0123456789abcdef", generatedAt: "", works: [], entries };
}

async function withReader(run) {
  const library = ts("../../src/lib/lineage-entry-library.server.ts");
  await inTemp(async (temporary) => {
    const original = process.cwd();
    const fixture = path.join(temporary, "src/data/lineage-entries");
    mkdirSync(fixture, { recursive: true });
    try {
      process.chdir(temporary);
      await run(library, (name, value) => writeFileSync(path.join(fixture, `${name}.json`), value));
    } finally {
      process.chdir(original);
    }
  });
}

test("files are shared in flight, missing files are empty, and a failed load can retry", async () => {
  await withReader(async (library, write) => {
    assert.equal(await library.loadLineageEntryFile("missing-fixture"), null);
    assert.equal(await library.lineageEntryLibraryVersion("missing-fixture"), "");
    assert.deepEqual(await library.recallLineageEntries("missing-fixture", query), []);
    write("missing-fixture", "corrupt");
    await assert.rejects(library.loadLineageEntryFile("missing-fixture"), SyntaxError);
    write("missing-fixture", JSON.stringify(fixtureFile([], "missing-fixture")));
    const first = library.loadLineageEntryFile("missing-fixture");
    assert.equal(library.loadLineageEntryFile("missing-fixture"), first);
    assert.equal((await first).version, "0123456789abcdef");
    write("missing-fixture", "corrupt");
    assert.equal(await library.lineageEntryLibraryVersion("missing-fixture"), "0123456789abcdef");
  });
});

test("unrestricted is a no-op even with an invalid file at that path", async () => {
  await withReader(async (library, write) => {
    write("unrestricted", "malformed data");
    assert.equal(await library.loadLineageEntryFile("unrestricted"), null);
    assert.equal(await library.lineageEntryLibraryVersion("unrestricted"), "");
    assert.deepEqual(await library.recallLineageEntries("unrestricted", query), []);
    assert.deepEqual(await library.lineageApplicabilityEntries("unrestricted"), []);
    assert.deepEqual(await library.lineageFormulaEntries("unrestricted", { name: "桂枝汤" }), []);
    assert.equal(await library.lineageEntryById("unrestricted", "ignored"), null);
  });
});

test("a work cannot cite a formula from a later book", () => {
  // 目录按裸方名只给一个出处；书里只写方名时取它，但引用者早于出处书时那不可能是所引之方。
  const eastern = normalizeFormula("清暑益气汤", "卫生宝鉴");
  assert.equal(eastern.book, "脾胃论");
  assert.equal(eastern.name, "东垣清暑益气汤");
  assert.ok(eastern.catalogId);
  assert.equal(normalizeFormula("清暑益气汤", "温病条辨").catalogId, eastern.catalogId, "同派的后出书也不例外：原方表另有更早的同名异方");
  const later = normalizeFormula("清暑益气汤", "温热经纬");
  assert.equal(later.book, "温热经纬");
  assert.notEqual(later.catalogId, eastern.catalogId);
  // 原方表没有更早的同名条目、出处书又不是同作者同派的：不认目录身份。
  assert.deepEqual(normalizeFormula("桂枝龙骨牡蛎汤", "金匮要略心典"), { name: "桂枝龙骨牡蛎汤", book: "", compilable: false });
  assert.equal(normalizeFormula("桂枝龙骨牡蛎汤", "医理真传").book, "医理真传");
  // 同一作者后出的书（《金匮钩玄》之于《丹溪心法》）、同派后出的书（薛己之于《景岳全书》）名下的是同一首方，照旧。
  assert.equal(normalizeFormula("保和丸", "金匮钩玄").book, "丹溪心法");
  assert.ok(normalizeFormula("保和丸", "金匮钩玄").catalogId);
  assert.ok(normalizeFormula("独参汤", "内科摘要").catalogId);
  // 《脾胃论》清胃散已按黄连剂量及地黄炮制分书收录；《东垣试效方》可引在先的《脾胃论》条。
  const stomach = normalizeFormula("清胃散", "东垣试效方");
  assert.equal(stomach.book, "脾胃论");
  assert.ok(stomach.catalogId);
  assert.equal(normalizeFormula("清胃散", "兰室秘藏").book, "兰室秘藏");
  // 已建成的现用六派里，不再有早出之书的条文挂在异派后出之书的方名下。
  const works = ["works", "works-web"].flatMap((file) => readJson(new URL(`./lineage-entries/registry/${file}.json`, import.meta.url)).works);
  const byId = new Map(works.map((work) => [work.work_id, work]));
  const byTitle = new Map(works.map((work) => [work.title, work]));
  const offenders = [];
  for (const [lineage, { status }] of Object.entries(manifest.lineages)) {
    if (status === "reserve") continue;
    for (const entry of readJson(path.join(root, "src/data/lineage-entries", `${lineage}.json`)).entries) {
      if (entry.aspect !== "方证") continue;
      const source = byTitle.get(entry.formulas[0].book);
      if (!source) continue;
      for (const position of entry.positions) {
        const citing = position.origin === "extracted" ? byId.get(position.workId) : undefined;
        if (citing && citing.era_rank < source.era_rank && citing.author !== source.author
          && !source.lineages.some((code) => citing.lineages.includes(code))) offenders.push(`${lineage}:${entry.formulas[0].name}《${source.title}》←《${citing.title}》`);
      }
    }
  }
  assert.deepEqual([...new Set(offenders)], []);
});

test("same formula names in different books remain separate", async () => {
  await withReader(async (library, write) => {
    const names = ["全生指迷方", "小儿药证直诀"];
    const formulas = names.map((book) => normalizeFormula("白术散", book));
    assert.deepEqual(formulas.map((formula) => formula.book), names);
    assert.notEqual(formulas[0].catalogId, formulas[1].catalogId);
    const entries = formulas.map((formula, index) => fixtureEntry(index, { aspect: "方证", formulas: [formula] }));
    write("fixture", JSON.stringify(fixtureFile(entries)));
    assert.deepEqual(await library.lineageFormulaEntries("fixture", { name: "白术散" }), entries);
    assert.deepEqual(await library.lineageFormulaEntries("fixture", { name: "白术散", book: "《全生指迷方》" }), [entries[0]]);
    assert.deepEqual(await library.lineageFormulaEntries("fixture", { name: "白术散", book: "《小儿药证直诀》" }), [entries[1]]);
    assert.deepEqual(await library.lineageFormulaEntries("fixture", { name: "白术散", book: "任意书" }), []);
    assert.deepEqual((await library.recallLineageEntries("fixture", { ...query, formulaNames: ["白术散（《全生指迷方》）"] })).map((r) => r.entry), [entries[0]]);
  });
});

test("recall ranks formula, disease, rare signs and breaks ties deterministically", async () => {
  await withReader(async (library, write) => {
    const lineage = "recall-fixture";
    const entries = [
      fixtureEntry(8, { aspect: "方证", formulas: [{ name: "麻黄杏仁甘草石膏汤", book: "伤寒论" }] }),
      fixtureEntry(9, { diseases: ["不寐"] }),
      fixtureEntry(7, { signs: ["胃中嘈杂"] }),
      fixtureEntry(4, { signs: ["发热"], tier: "domain", support: 2 }),
      fixtureEntry(5, { signs: ["发热"], tier: "domain", support: 3 }),
      fixtureEntry(3, { signs: ["发热"], tier: "domain", support: 3 }),
      fixtureEntry(1, { signs: ["发热"] }),
      fixtureEntry(2, { signs: ["发热"], positions: [{ neg: ["胃中嘈杂"] }] }),
      fixtureEntry(10, { signs: ["胃中嘈杂", "发热"] }),
      fixtureEntry(11, { signs: ["舌淡红", "苔白腻", "脉沉细"] }),
      fixtureEntry(12, { signs: ["舌红", "苔黄", "脉浮"] }),
      fixtureEntry(13, { tags: ["applicability"], aspect: "纲要" }),
      fixtureEntry(14, { tags: ["applicability"], aspect: "纲要" }),
      fixtureEntry(15, { tags: ["applicability"], aspect: "纲要" }),
      fixtureEntry(16, { signs: ["大便秘结"] }),
      fixtureEntry(17, { signs: ["手心灼热"] }),
      fixtureEntry(18, { signs: ["头晕"] }),
    ].map((entry) => ({ ...entry, id: entry.id.replace("L:fixture:", `L:${lineage}:`), lineage }));
    write(lineage, JSON.stringify(fixtureFile(entries, lineage)));
    const input = { diseases: ["失眠"], findings: ["午后发热", "胃中嘈杂"], formulaNames: ["麻杏甘石汤"] };
    const recall = await library.recallLineageEntries(lineage, input);
    const titles = recall.map((row) => row.entry.title);
    assert.deepEqual(titles, ["8", "9", "10", "7", "3", "5", "4", "1", "2", "13", "14"]);
    assert.deepEqual(await library.recallLineageEntries(lineage, input), recall);
    assert.deepEqual((await library.recallLineageEntries(lineage, input, { limit: 1 })).map((row) => row.entry.title),
      ["8", "13", "14"]);
    assert.deepEqual((await library.recallLineageEntries(lineage, input, { limit: 1, aspects: ["方证"] })).map((row) => row.entry.title),
      ["8", "13", "14"]);
    assert.deepEqual(recall.find((row) => row.entry.title === "2")?.hits, ["发热", "反:胃中嘈杂"]);
    const denied = await library.recallLineageEntries(lineage, { ...input, negated: ["胃中嘈杂"] });
    const previously = recall.find((row) => row.entry.title === "10");
    const contradicted = denied.find((row) => row.entry.title === "10");
    const unmentioned = (await library.recallLineageEntries(lineage, { ...input, findings: ["发热"] }))
      .find((row) => row.entry.title === "10");
    assert.ok(contradicted.score < unmentioned.score && unmentioned.score < previously.score);
    assert.deepEqual(contradicted.hits, ["反:胃中嘈杂", "发热"]);
    const inspection = await library.recallLineageEntries(lineage,
      { ...query, tongue: "淡红舌，苔腻白", pulse: "脉细而沉" });
    assert.deepEqual(inspection.map((row) => row.entry.title), ["11", "13", "14"]);
    assert.deepEqual(inspection[0].hits, ["舌淡红", "苔质腻", "苔色白", "脉沉", "脉细"]);
    const symptom = await library.recallLineageEntries(lineage,
      { ...query, findings: ["便秘", "手心", "否认头晕"] });
    assert.deepEqual(symptom.map((row) => row.entry.title), ["17", "16", "13", "14"]);
    assert.equal(await library.lineageEntryById(lineage, entries[0].id).then((entry) => entry.title), "8");
    assert.equal(await library.lineageEntryById(lineage, "missing"), null);
  });
});

test("lineage data stays on the server", () => {
  function check(directory) {
    for (const dirent of readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, dirent.name);
      if (dirent.isDirectory()) check(file);
      else if (/\.[cm]?[jt]sx?$/u.test(dirent.name)) {
        const source = readFileSync(file, "utf8");
        const imports = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\(\s*)["']([^"']+)["']/gu;
        for (const [, specifier] of source.matchAll(imports)) {
          assert.doesNotMatch(specifier, /(?:^|\/)data\/lineage-entries\//u, file);
          if (!file.endsWith(".server.ts")) assert.doesNotMatch(specifier, /(?:^|\/)lineage-entry-library\.server(?:\.ts)?$/u, file);
        }
      }
    }
  }
  check(path.join(root, "src"));
});
