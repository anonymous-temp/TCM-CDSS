import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Module from "node:module";
import { test } from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, {
  alias: { "@": `${process.cwd()}/src`, "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js` },
});
const {
  lineagePickInternalsForTests: { verifyPicks, prepareLensContext, pickMessages },
  lineageEntryScopeFromPicks, pickLineageEntriesForCase,
} = await jiti.import("../src/lib/lineage-entry-pick.server.ts");
const { compileLineageLensRows, loadLineageLenses } = await jiti.import("../src/lib/lineage-lens.ts");
const { formatLineageEntryCandidates } = await jiti.import("../src/lib/lineage-entry-prompt.ts");
const fixtures = JSON.parse(readFileSync(new URL("./fixtures/r1097-describe.json", import.meta.url)));

function sample({ school, disease, pattern, formula }, via = "dz") {
  const [name, book, sec, line] = disease;
  const position = {
    n: 1, part: "识证", signs: [], dz: via === "dz" ? [name] : [], mech: [], neg: [], when: [], except: [], act: [],
    quote: `${name}，宜${formula}`, book, sec, line, role: "一般", spk: "本文", origin: "extracted", workId: book, says: formula,
  };
  const entry = {
    id: `fixture:${school}`, lineage: school, aspect: "方证", kind: "insight", title: formula, formulas: [{ name: formula, book }],
    diseases: [], patterns: [], methods: [], herbs: [], signs: [], positions: [position], tier: "case", support: 1, cases: 0,
  };
  const row = ([concept, book, section, line, quote, findings], kind) => ({
    id: `${school}:${kind}`, kind, concept, aliases: [concept], minFindings: 2,
    ...(kind === "disease" ? { sections: [sec] } : {}),
    criteria: [{ book, section, line, quote, findings }], necessaryPremises: [], opposingGroups: [],
  });
  return { entry, position, rows: [row(disease, "disease"), row(pattern, "pattern")] };
}
const record = (chief, history = []) => `主诉：${chief}\n现病史：${history.join("。")}。`;
const reply = (n, matched = [], rel = "general") => ({ n, rel, matched, main: true, conflicts: [] });
const gradeNone = async (pairs) => pairs.map(() => 0);
const pairs = (signs, quotes = signs) => signs.map((sign, i) => ({ sign, quote: quotes[i] }));
const verify = (entries, rows, text, opts = {}) => verifyPicks(
  opts.replies ?? entries.map((_, i) => reply(i + 1)), entries, [], text, opts.grade ?? gradeNone,
  undefined, undefined, undefined, prepareLensContext(entries, compileLineageLensRows(rows), [], text), undefined, opts.trace,
);
const notDirect = (picks, message) => assert.ok(picks.every(({ relation }) => relation !== "direct"), message);
const last = (array) => array.at(-1);

for (const [i, example] of fixtures.entries()) {
  test(`${example.school} 病与证两条路径`, async () => {
    const { disease, pattern, school } = example;
    const via = i % 2 ? "section" : "dz";
    const { entry, position, rows } = sample(example, via);
    const basic = await verify([entry], rows, record(disease[0], disease[5]));
    assert.equal(basic[0]?.relation, "direct");
    const [evidence] = basic[0].viaDescription;
    assert.equal(evidence.source, via);
    assert.equal(evidence.readings[0].quote, disease[4]);
    assert.equal(evidence.readings[0].kind, "disease");
    assert.equal(lineageEntryScopeFromPicks(basic, school, disease[0]).formulas[0].coversComplaint, true);
    if (i % 3 === 0) position.when = [pattern[0]];
    if (i % 3 === 1) position.mech = [pattern[0]];
    if (i % 3 === 2) position.quote += `，若${pattern[0]}者。`;
    const positive = await verify([entry], rows, record(disease[0], pattern[5]));
    assert.equal(positive[0]?.relation, "direct");
    assert.deepEqual(positive[0].viaDescription[0].readings.map(({ concept, kind, section }) =>
      [concept, kind, section]), [[pattern[0], "pattern", pattern[2]]]);
    notDirect(await verify([entry], rows, record(disease[0], disease[5])));
    const withoutDiseaseDescription = await verify([entry], rows.slice(1), record(disease[0], pattern[5]));
    if (via === "dz") assert.equal(withoutDiseaseDescription[0]?.relation, "direct");
    else notDirect(withoutDiseaseDescription);
  });
}

test("病名同义、首句主病和原话独立", async () => {
  const example = last(fixtures);
  const { entry, rows } = sample(example);
  const disease = example.disease[0];
  const findings = example.disease[5];
  const texts = [
    record(disease),
    record([disease, ...findings].join("，")),
    record("夜间不适", [[disease, ...findings].join("，")]),
    record("足跟疼痛", findings),
    record("足跟疼痛", ["足跟痛反复发作", disease, ...findings]),
    record("足跟疼痛", [`足跟痛伴${disease}`, ...findings]),
  ];
  for (const text of texts) notDirect(await verify([entry], rows, text));
  const history = record("夜间不适", [disease, ...findings]);
  const result = await verify([entry], rows, history);
  assert.equal(result[0]?.viaDescription[0].mainEvidence.recordQuote, disease);
  const danxi = fixtures[2];
  const sameDisease = sample(danxi);
  const equivalent = await verify([sameDisease.entry], sameDisease.rows, record("腹泻", danxi.disease[5]));
  assert.equal(equivalent[0]?.viaDescription[0].mainEvidence.recordQuote, "腹泻");
});

test("家属、否认、未问及和近似改写均不能凑数", async () => {
  const example = last(fixtures);
  const { entry, position, rows } = sample(example);
  position.when = [example.pattern[0]];
  const [one, two] = example.pattern[5];
  const chief = example.disease[0];
  for (const findings of [
    [one, `患者母亲${two}`], [one, `否认${two}`], [one, `${two}未问及`],
  ]) notDirect(await verify([entry], rows, record(chief, findings), { replies: [reply(1, pairs([one, two]))] }), findings.join("、"));
  const original = "四肢软而抬举困难";
  const opts = { replies: [reply(1, pairs([one, two], [one, original]))] };
  const text = record(chief, [one, original]);
  notDirect(await verify([entry], rows, text, { ...opts, grade: async () => [1] }));
  assert.equal((await verify([entry], rows, text, { ...opts, grade: async () => [2] }))[0]?.relation, "direct");
});

test("篇名须属本病，别病、别支和已有见证不借描述", async () => {
  const example = last(fixtures);
  const text = record(example.disease[0], example.disease[5]);
  const { entry, position, rows } = sample(example, "section");
  position.sec = "用药意解";
  notDirect(await verify([entry], rows, text));
  position.sec = example.disease[2];
  position.quote = "喘病，宜某方";
  entry.diseases = ["喘病"];
  notDirect(await verify([entry], rows, text));
  position.dz = ["喘病"];
  notDirect(await verify([entry], rows, text));
  position.dz = [];
  entry.diseases = [];
  position.quote = "头痛者，宜某方";
  notDirect(await verify([entry], rows, record(example.disease[0], ["头痛", ...example.disease[5]])));
  position.quote = "头痛者，宜某方";
  position.branch = "宜某方";
  assert.equal((await verify([entry], rows, text))[0]?.relation, "direct");
  position.needsReread = true;
  notDirect(await verify([entry], rows, text));
  position.needsReread = false;
  position.signs = ["额外表现"];
  notDirect(await verify([entry], rows, text));
});

test("复合脉象只计一次，表现不得跨原著描述分支", async () => {
  const example = fixtures[1];
  const { entry, position, rows } = sample(example);
  position.mech = [example.pattern[0]];
  const criterion = rows[1].criteria[0];
  const [pulse, thirst] = criterion.findings;
  const make = (findings) => ({ ...criterion, findings });
  rows[1].criteria = [make([pulse, "脉滑数"])];
  notDirect(await verify([entry], rows, record(example.disease[0], [pulse])));
  rows[1].criteria = [make([pulse]), make([thirst])];
  notDirect(await verify([entry], rows, record(example.disease[0], [pulse, thirst])));
});

test("病与证的原著前提、相斥和本条前提都须核对", async () => {
  const example = last(fixtures);
  const { entry, position, rows } = sample(example);
  const [one, two] = example.pattern[5];
  position.mech = [example.pattern[0]];
  position.when = ["夜间发作"];
  const criterion = rows[1].criteria[0];
  rows[0].necessaryPremises = [{ context: "前提夹具", evidence: { ...criterion, findings: ["劳后加重"] } }];
  rows[1].opposingGroups = [{ context: "相斥夹具", evidence: { ...criterion, findings: ["口渴饮冷", "脉有力"] } }];
  const chief = example.disease[0];
  const required = ["夜间发作", "劳后加重"];
  for (const history of [[one, two, required[0]], [one, two, required[1]], [one, two, ...required, "口渴饮冷", "脉有力"]]) {
    notDirect(await verify([entry], rows, record(chief, history)));
  }
  assert.equal((await verify([entry], rows, record(chief, [one, two, ...required, "口渴饮冷"])))[0]?.relation, "direct");
});

test("同病三首不同方统一降级，两首及证描述不受影响", async () => {
  const example = last(fixtures);
  const { entry, rows } = sample(example);
  const second = { ...structuredClone(entry), id: "second", formulas: [{ name: "二号方", book: "原著" }] };
  const duplicate = { ...structuredClone(second), id: "same-formula" };
  const third = { ...structuredClone(second), id: "third", formulas: [{ name: "三号方", book: "原著" }] };
  const pattern = { ...structuredClone(second), id: "pattern", formulas: [{ name: "证方", book: "原著" }] };
  pattern.positions[0].mech = [example.pattern[0]];
  const text = record(example.disease[0], [...example.disease[5], ...example.pattern[5]]);
  const trace = [];
  const opts = { trace: (event, details) => trace.push({ event, ...details }) };
  const good = await verify([entry, second, duplicate], rows, text);
  assert.equal(good.filter(({ relation }) => relation === "direct").length, 3);
  const downgraded = await verify([entry, second, duplicate, third, pattern], rows, text, opts);
  assert.equal(downgraded.filter(({ relation }) => relation === "general").length, 4);
  assert.deepEqual(lineageEntryScopeFromPicks(downgraded, example.school).formulas.map(({ name }) => name), ["证方"]);
  assert.equal(trace.filter(({ event, reason, formulaCount }) =>
    event === "description_downgrade" && reason === "shared_disease_description" && formulaCount === 3).length, 4);
  assert.equal(trace.filter(({ event, source, recordField, supports }) =>
    event === "description" && source === "dz" && recordField === "chiefComplaint" && supports).length, 5);
});

test("自身表现、证描述、病描述顺序；提示分开引用", async () => {
  const example = last(fixtures);
  const { entry, rows } = sample(example);
  const pattern = { ...structuredClone(entry), id: "pattern" };
  const ownSigns = { ...structuredClone(entry), id: "ordinary" };
  pattern.positions[0].mech = [example.pattern[0]];
  const observations = ["夜间盗汗", "右胁胀痛"];
  ownSigns.positions[0].signs = observations;
  const text = record(example.disease[0], [...example.disease[5], ...example.pattern[5], ...observations]);
  const entries = [entry, pattern, ownSigns];
  const picks = await verify(entries, rows, text, { replies: [reply(1), reply(2), reply(3, pairs(observations))] });
  assert.deepEqual(picks.map(({ entry }) => entry.id), ["ordinary", "pattern", entry.id]);
  const prompt = formatLineageEntryCandidates(picks, "扶阳");
  assert.match(prompt, /《医法圆通》咳嗽「咳嗽，宜姜桂茯半汤」[\s\S]*据本派对「阳虚」的证描述核对：[^\n]*病历「困倦懒言」↔ 原著「困倦懒言」[^\n]*《医法圆通》·咳嗽第72行/u);
  assert.match(prompt, /据本派对「咳嗽」的病描述核对/u);
  const query = { findings: [], negated: [] };
  const messages = pickMessages("扶阳", "fixture", text, query, entries, prepareLensContext(entries, compileLineageLensRows(rows), [], text));
  assert.ok(JSON.parse(messages[1].content).条目[1].病证描述表现?.includes("困倦懒言"));
});

test("未选流派不读条目库和描述表", async () => {
  const old = process.env.CDSS_LINEAGE_ENTRIES;
  process.env.CDSS_LINEAGE_ENTRIES = "on";
  const load = Module._load;
  const loaded = [];
  Module._load = function (path, ...args) {
    if (path.includes("lineage-lens-criteria.source.json")) loaded.push(path);
    return load.call(this, path, ...args);
  };
  const events = [];
  try {
    const state = { chiefComplaint: "咳嗽", tcmLineagePreference: "unrestricted" };
    assert.deepEqual(await pickLineageEntriesForCase(state, { trace: (event) => events.push(event) }), []);
    assert.deepEqual(await loadLineageLenses("unrestricted"), []);
    assert.deepEqual(loaded, []);
    assert.deepEqual(events, []);
  } finally {
    Module._load = load;
    if (old === undefined) delete process.env.CDSS_LINEAGE_ENTRIES;
    else process.env.CDSS_LINEAGE_ENTRIES = old;
  }
});
