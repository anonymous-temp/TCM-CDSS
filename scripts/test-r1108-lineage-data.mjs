// 第一〇八轮（r1108）：流派条目库两类数据缺口——模型挑对了条目，服务端逐字核对却对不上病历。
//  ① 「耳鸣」这类既是病名又是症状的词只进了病名列表，不在 signs；
//  ② 「五更后常梦遗精」这类带时间、频度、诱因的复合表现，病历写「梦遗」「遗精」对不上。
// 引文指纹与类计数按本轮条目库钉住；重建库的输入（cards）有变时按实核对后更新。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { createJiti } from "jiti";

const root = process.cwd();
const jiti = createJiti(import.meta.url, {
  alias: { "@": `${root}/src`, "server-only": `${root}/node_modules/next/dist/compiled/server-only/empty.js` },
});
const { lineagePickInternalsForTests: { verifyPicks, prepareLensContext } } = await jiti.import("../src/lib/lineage-entry-pick.server.ts");
const { normalizeObservationSigns, presentedInText, splitQualifiedSign } = await import("./lineage-entries/position-evidence.mjs");
const { normalizeDisease } = await import("./lineage-entries/normalize.mjs");
const words = JSON.parse(readFileSync("scripts/lineage-entries/registry/observation-words.json", "utf8"));

const libraryDir = "src/data/lineage-entries";
const library = readdirSync(libraryDir).filter((name) => name.endsWith(".json") && name !== "manifest.json").sort()
  .map((name) => JSON.parse(readFileSync(`${libraryDir}/${name}`, "utf8")));
const entryById = (id) => library.flatMap((file) => file.entries).find((entry) => entry.id === id);
const positionAt = (id, work, line) => entryById(id).positions.find((p) => p.workId === work && p.line === line);

const QICONG = [["L:spleen-stomach:37a7518c1f", "dongyuan-shixiaofang", 698], ["L:warm-tonify:37a7518c1f", "neike-zhaiyao", 1098]];
const GUIZHI = ["L:support-yang:c8cbc3e6f0", "yili-zhenchuan", 874];

test("1.1 益气聪明汤的识证陈述 signs 含「耳鸣」，且没有被 dz 剔出可核对表现", () => {
  for (const [id, work, line] of QICONG) {
    const position = positionAt(id, work, line);
    assert.ok(position.signs.includes("耳鸣"), id);
    assert.ok(!(position.dz ?? []).includes("耳鸣"), id);
    assert.ok(entryById(id).signs.includes("耳鸣"), id);
  }
});

test("1.2 桂枝龙骨牡蛎汤的识证陈述 signs 含「梦遗」或「遗精」；问句的时间修饰不加给自带分支条件的答句", () => {
  const position = positionAt(...GUIZHI);
  assert.ok(position.signs.some((sign) => sign === "梦遗" || sign === "遗精"), JSON.stringify(position.signs));
  assert.ok(!position.signs.some((sign) => sign.includes("五更")), JSON.stringify(position.signs));
  assert.ok(position.when.includes("病于上半夜者"));
  assert.ok(!position.when.includes("五更后"), JSON.stringify(position.when));
  assert.equal(position.question.signs[0], "五更后常梦遗精"); // 问句原样留作追溯
});

const pair = (sign, quote = sign) => ({ sign, quote });
const verify = async (entry, record, matched) => verifyPicks(
  [{ n: 1, rel: "direct", matched, main: true, conflicts: [] }], [entry], [], record,
  async (pairs) => pairs.map(() => 2), undefined, undefined, undefined, prepareLensContext([entry], [], [], record));

test("2.1 端到端：病历写「耳鸣」能和益气聪明汤核对上", async () => {
  const record = "主诉：耳鸣、视物昏花半年。\n现病史：耳鸣，视物昏花，劳累后明显。";
  const [pick] = await verify(entryById(QICONG[0][0]), record, [pair("耳鸣"), pair("目昏暗", "视物昏花")]);
  assert.ok(pick.matched.some(({ sign }) => sign === "耳鸣"), JSON.stringify(pick.matched));
  assert.equal(pick.relation, "direct");
});

test("2.2 端到端：病历写「遗精」「梦遗」能和桂枝龙骨牡蛎汤核对上", async () => {
  for (const [written, quote] of [["遗精", "遗精"], ["梦遗", "梦遗"]]) {
    const record = `主诉：${written}两月。\n现病史：${written}，多在上半夜，伴心烦。`;
    const [pick] = await verify(entryById(GUIZHI[0]), record, [pair("遗精", quote)]);
    assert.ok(pick?.matched.some(({ sign }) => sign === "遗精"), `${written}: ${JSON.stringify(pick?.matched)}`);
  }
});

const inScope = (p) => ["识证", "治法"].includes(p.part) && p.origin !== "curated" && !p.needsReread;
const symptomDiseases = new Set(Object.keys(words.symptomDiseases));

test("3.1 整类：症状兼病名词保留在 signs 里的论断数，且没有一条同时写在 dz 里被运行时剔掉", () => {
  const counts = {};
  let withWord = 0;
  const clashes = [];
  for (const file of library) for (const entry of file.entries) for (const p of entry.positions.filter(inScope)) {
    const hit = p.signs.filter((sign) => symptomDiseases.has(sign));
    if (hit.length) withWord += 1;
    for (const sign of hit) counts[sign] = (counts[sign] ?? 0) + 1;
    if (hit.some((sign) => (p.dz ?? []).includes(sign))) clashes.push(`${entry.id}#${p.n}`);
  }
  assert.deepEqual(clashes, []);
  assert.ok(withWord >= 5596, `${withWord}`);
  for (const [word, floor] of [["耳鸣", 82], ["头痛", 722], ["咳嗽", 444], ["下利", 401]]) {
    assert.ok(counts[word] >= floor, `${word} ${counts[word]}`);
  }
});

test("3.2 整类：库里不再有纯频度复合表现，也不再有「只此一个表现」的复合写法", () => {
  const frequency = [];
  const sole = [];
  for (const file of library) for (const entry of file.entries) for (const p of entry.positions.filter(inScope)) {
    for (const sign of p.signs) {
      const split = splitQualifiedSign(sign);
      if (split && !split.premises.length) frequency.push(`${entry.id}#${p.n} ${sign}`);
    }
    if (p.signs.length === 1 && splitQualifiedSign(p.signs[0])) sole.push(`${entry.id}#${p.n} ${p.signs[0]}`);
  }
  assert.deepEqual(frequency, []);
  assert.deepEqual(sole, []);
});

test("3.3 拆分与补词不改任何论断的条目、序号、出处行和引文", () => {
  const hash = createHash("sha256");
  for (const file of library) for (const entry of file.entries) for (const p of entry.positions) {
    hash.update(`${JSON.stringify([file.lineage, entry.id, p.n, p.workId, p.line, p.quote])}\n`);
  }
  assert.equal(hash.digest("hex").slice(0, 16), "8518757a54e83008");
});

test("4.1 复合表现拆成核心症状与时间、诱因；频度不记前提；核心词须受治理", () => {
  assert.deepEqual(splitQualifiedSign("五更后常梦遗精"), { core: "遗精", premises: ["五更后"] });
  assert.deepEqual(splitQualifiedSign("夜则谵语"), { core: "谵语", premises: ["夜"] });
  assert.deepEqual(splitQualifiedSign("劳则遗精"), { core: "遗精", premises: ["劳则"] });
  assert.deepEqual(splitQualifiedSign("昼夜发热"), { core: "发热", premises: ["昼夜"] });
  assert.deepEqual(splitQualifiedSign("时时恶风"), { core: "恶风", premises: [] });
  for (const sign of ["时疫", "夜啼", "时流黄水", "日晡所发潮热", "寅卯时即发热", "头痛"]) {
    assert.equal(splitQualifiedSign(sign), undefined, sign);
  }
});

const position = (overrides) => ({ n: 1, part: "识证", origin: "extracted", signs: [], when: [], quote: "", ...overrides });

test("4.2 时间与诱因只在论断仅此一个表现时拆出记入前提；多表现时只拆纯频度", () => {
  const sole = normalizeObservationSigns(position({ signs: ["夜发热"], quote: "夜发热" }));
  assert.deepEqual([sole.signs, sole.when], [["发热"], ["夜"]]);
  const several = normalizeObservationSigns(position({ signs: ["动则气喘", "时时烦躁"], quote: "痰郁者动则气喘；时时烦躁" }));
  assert.deepEqual([several.signs, several.when], [["动则气喘", "烦躁"], []]);
  const framed = normalizeObservationSigns(position({ signs: ["五更后常梦遗精"], quote: "病于上半夜者",
    question: { signs: ["五更后常梦遗精"], quote: "问曰：五更后常梦遗精", requiredPremises: ["病于上半夜者"] } }));
  assert.deepEqual([framed.signs, framed.when], [["遗精"], []]);
});

test("4.3 补病名词：原句里作为所见出现才补；否定、预防、预判、定义句不补", () => {
  const add = (quote, diseases, signs = ["目昏暗"]) => normalizeObservationSigns(position({ signs, quote }), diseases).signs;
  assert.deepEqual(add("脾胃不足，得内障耳鸣，或多年目昏暗", ["内障", "耳鸣"]), ["目昏暗", "耳鸣"]);
  assert.deepEqual(add("目昏暗，久服无内外障、耳鸣耳聋之患", ["耳鸣"]), ["目昏暗"]);
  assert.deepEqual(add("目昏暗，身当发黄", ["发黄"]), ["目昏暗"]);
  assert.deepEqual(add("食久则吐谓之反胃", ["反胃"], ["食久则吐"]), ["食久则吐"]);
  assert.deepEqual(add("怔忡之病，心胸筑筑振动", ["怔忡"], ["心胸筑筑振动"]), ["心胸筑筑振动"]);
  assert.deepEqual(add("太阳头痛，头脑痛而连项脊", ["头痛"], ["头脑痛而连项脊"]), ["头脑痛而连项脊"]);
  assert.equal(presentedInText("风温咳嗽已愈", "咳嗽"), false);
});

test("4.4 没有表现的论断与人工核对的方证卡不动；补进去的词不留在 dz", () => {
  const bare = position({ quote: "耳鸣者，用某丸", when: ["耳鸣"] });
  assert.equal(normalizeObservationSigns(bare, ["耳鸣"]), bare);
  const curated = position({ origin: "curated", signs: ["起则头眩"], quote: "起则头眩" });
  assert.equal(normalizeObservationSigns(curated), curated);
  const moved = normalizeObservationSigns(position({ signs: ["腹满"], dz: ["耳鸣", "内障"], quote: "得内障耳鸣，腹满" }), ["耳鸣"]);
  assert.deepEqual([moved.signs, moved.dz], [["腹满", "耳鸣"], ["内障"]]);
});

test("5.1 症状兼病名词表的标准写法都受治理（病名解析或症状—病位表）", () => {
  const axis = new Set(JSON.parse(readFileSync("src/data/tcm-symptom-axis-map.source.json", "utf8")).entries.flatMap((e) => e.terms));
  const ungoverned = [...new Set(Object.values(words.symptomDiseases))]
    .filter((name) => !normalizeDisease(name) && !axis.has(name));
  assert.deepEqual(ungoverned, []);
});

// 第一〇九轮：数据补齐后模型挑中的条目变多，两例经方不该适用的病例写成「适用」、依据却是三仁汤、补中益气汤。口径写进所选流派的那一段。
test("6.1 选了流派时写明：推荐的方不出自本派著作的至多写部分适用；不限定时没有这一段", async () => {
  const { lineageAdaptationGuidance } = await jiti.import("../src/lib/tcm-lineages.ts");
  for (const code of ["classical-formula", "warm-disease", "nourish-yin-danxi", "spleen-stomach", "warm-tonify", "support-yang"]) {
    assert.match(lineageAdaptationGuidance(code), /最终推荐的方不出自本派著作的，至多填写部分适用/, code);
  }
  assert.equal(lineageAdaptationGuidance("unrestricted"), "");
});
