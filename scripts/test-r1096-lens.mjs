import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { test } from "node:test";
import { createJiti } from "jiti";
import { withoutRegisteredPromptAdditions } from "./lib/prompt-baseline.mjs";

const root = process.cwd();
const jiti = createJiti(import.meta.url, {
  alias: { "@": `${root}/src`, "server-only": `${root}/node_modules/next/dist/compiled/server-only/empty.js` },
});
const { lineagePickInternalsForTests: { verifyPicks, prepareLensContext, pickMessages } } = await jiti.import("../src/lib/lineage-entry-pick.server.ts");
const { loadLineageLenses, distinctLensMatches } = await jiti.import("../src/lib/lineage-lens.ts");
const { createLineageTrace } = await jiti.import("../src/lib/lineage-trace.server.ts");
const { buildDiagnosePrompt } = await jiti.import("../src/lib/diagnosis-prompts.ts");
const { formatLineageEntryCandidates } = await jiti.import("../src/lib/lineage-entry-prompt.ts");
const table = JSON.parse(readFileSync("src/data/lineage-lens-criteria.source.json", "utf8"));

const examplePosition = (overrides = {}) => ({
  n: 1, part: "识证", role: "一般", origin: "extracted", signs: [], neg: [], when: [], except: [], act: [],
  quote: "", sec: "", book: "", says: "", spk: "本文", workId: "fixture", line: 1, ...overrides,
});
const exampleEntry = (lineage, position) => ({
  id: `fixture:${lineage}`, lineage, aspect: "方证", kind: "insight", title: "原著条目",
  formulas: [{ name: "例方", book: position.book }], patterns: [], diseases: [], methods: [], herbs: [], signs: position.signs,
  positions: [position], tier: "case", support: 1, cases: 0,
});
const reply = (matched = [], main = false) => [{ n: 1, rel: "general", matched, main, conflicts: [] }];
const pair = (sign, quote = sign) => ({ sign, quote });
const zero = async (pairs) => pairs.map(() => 0);
const verify = (entry, record, rows, lenses = [], grade = zero, trace) =>
  verifyPicks(rows, [entry], [], record, grade, undefined, undefined, undefined,
    prepareLensContext([entry], lenses, [], record), undefined, trace);
const notDirect = (picks) => assert.notEqual(picks[0]?.relation, "direct");

test("有前提仍须有本条可观察的表现", async () => {
  const position = examplePosition({ when: ["腹中冷痛"], quote: "腹中冷痛" });
  const entry = exampleEntry("classical-formula", position);
  const record = "主诉：腹中冷痛。\n现病史：鼻流清涕不止。";
  assert.equal((await verify(entry, record, reply([pair("腹中冷痛")])))[0].relation, "general");
  const wit = exampleEntry("classical-formula", { ...position, signs: ["鼻流清涕不止"] });
  assert.equal((await verify(wit, record, reply([pair("鼻流清涕不止")])))[0].relation, "direct");
  notDirect(await verify(wit, "主诉：鼻流清涕不止", reply([pair("鼻流清涕不止")])));
});

const examples = [
  {
    school: "classical-formula", concept: "cf-taiyang-wind", branch: "cf-taiyang-wind-2", alias: "太阳病",
    disease: "头痛", chief: "头痛", history: ["脉浮", "发热", "恶风"], oppose: "无汗", sibling: ["体痛", "呕逆"],
  },
  {
    school: "warm-disease", concept: "wd-qi", branch: "wd-qi-2", alias: "气分",
    disease: "太阴温病", chief: "太阴温病", history: ["渴甚", "大汗"], oppose: "舌绛苔少", sibling: ["烦热", "舌心干"],
  },
  {
    school: "nourish-yin-danxi", concept: "dy-yu-food", branch: "dy-yu-food-1", alias: "食郁",
    disease: "胃痛", chief: "胃痛", history: ["嗳酸", "气口脉繁盛"], oppose: "能食", sibling: ["四肢无力", "便红"],
  },
  {
    school: "warm-tonify", concept: "jt-fakeheat", branch: "jt-fakeheat-1", alias: "假热",
    disease: "腹痛", chief: "腹痛", history: ["大便不实", "小水清频"], oppose: "滑实有力", sibling: ["身热发厥", "神气昏沉"],
  },
  {
    school: "spleen-stomach", concept: "ss-inner", branch: "ss-inner-10", alias: "内伤",
    disease: "喘病", chief: "喘病", premise: ["劳役所伤"], history: ["四肢无力以动", "短气少气"],
    oppose: "声壮厉而有力", sibling: ["手心热", "手背不热"],
  },
  {
    school: "support-yang", concept: "sy-yang", branch: "sy-yang-1", alias: "阳虚",
    disease: "腹痛", chief: "腹痛", history: ["口吐清水", "饮食无味"], oppose: "口渴饮冷", sibling: ["安静", "懒言"],
  },
];
const record = (chief, history) => `主诉：${chief}。\n现病史：${history.join("。")}。`;
function fromExample({ school, concept, branch, alias, disease }) {
  const source = table.schools[school].find(({ id }) => id === concept).criteria.find(({ id }) => id === branch);
  return exampleEntry(school, examplePosition({
    dz: [disease], mech: [alias], quote: source.quote, line: source.line, book: source.book, sec: source.section,
  }));
}

for (const item of examples) test(`${item.school} 同支成立及四类反事实`, async () => {
  const { school, chief, history, premise = [], oppose, sibling } = item;
  const entry = fromExample(item);
  const lenses = await loadLineageLenses(school);
  const relevantHistory = [...premise, ...history];
  const rows = reply(history.map((term) => pair(term)));
  const positive = await verify(entry, record(chief, relevantHistory), rows, lenses);
  assert.equal(positive[0]?.relation, "direct", JSON.stringify(positive[0]?.lensReadings));
  assert.equal(positive[0].lensReadings.some(({ supports }) => supports), true);
  notDirect(await verify(entry, record("鼻衄", relevantHistory), reply(rows[0].matched, true), lenses));
  notDirect(await verify(entry, record(chief, [...relevantHistory, oppose]), rows, lenses));
  notDirect(await verify(entry, record(chief, [...premise, `母亲有${history.join("，")}`]), rows, lenses));
  notDirect(await verify(entry, record(chief, [...premise, ...sibling]), reply(sibling.map((term) => pair(term))), lenses));
});

test("病名和病机独立核实，来自生成内容、近似改写或重复原话的证据不计", async () => {
  const item = examples[2];
  const entry = fromExample(item);
  const lenses = await loadLineageLenses(item.school);
  const rows = reply(item.history.map((term) => pair(term)));
  const matched = await verify(entry, record(item.chief, item.history), rows, lenses);
  assert.equal(matched[0]?.mainEvidence?.sign, item.disease);
  const solelyDisease = structuredClone(entry);
  solelyDisease.positions[0].quote = "胃痛";
  solelyDisease.positions[0].mech = [];
  assert.equal((await verify(solelyDisease, record(item.chief, ["辨证：食郁", ...item.history]), rows, lenses))[0]?.relation, "general");
  notDirect(await verify(entry, record(item.chief, [item.history[0]]), rows, lenses));
  const paraphrase = "饭后老反上来";
  const two = reply(item.history.map((term) => pair(term, paraphrase)));
  notDirect(await verify(entry, record(item.chief, [paraphrase]), two, lenses, async (pairs) => pairs.map(() => 2)));
  assert.equal(distinctLensMatches([
    { sign: "下肢沉困", recordQuote: "下肢沉困" },
    { sign: "下肢无力", recordQuote: "下肢沉困无力" },
  ], (x) => [x]).length, 1);
});

test("M03 适用判定、同一次核对的要点和不限流派字节", async () => {
  const saved = process.env.CDSS_LINEAGE_ENTRIES;
  process.env.CDSS_LINEAGE_ENTRIES = "on";
  try {
    const state = {
      id: "lineage-test", patient: { sex: "女", age: 45 }, chiefComplaint: "咳嗽3天", tcmLineagePreference: "unrestricted",
      symptoms: { presentHistory: "无发热" }, conversation: [], questionRounds: 0, maxQuestionRounds: 1,
      phase: "diagnose", completeness: { level: "B" },
    };
    const item = examples[1];
    const entry = fromExample(item);
    const lenses = await loadLineageLenses(item.school);
    const text = record(item.chief, item.history);
    const ctx = prepareLensContext([entry], lenses, [], text);
    const query = { findings: [], negated: [], diseases: [], tongue: "", pulse: "", formulaNames: [] };
    const messages = pickMessages("温病", "fixture", text, query, [entry], ctx);
    assert.ok(JSON.parse(messages[1].content).条目[0].辨识要点.includes("大汗"));
    assert.doesNotMatch(messages[1].content, /满口津液/u);
    const opposed = await verify(entry, record(item.chief, [...item.history, item.oppose]), reply(), lenses);
    const prompt = buildDiagnosePrompt({ ...state, tcmLineagePreference: "warm-disease" }, { lineageEntryPicks: opposed });
    assert.match(prompt, /内伤虚寒、饮证或虚损.*填写不适用/u);
    assert.match(prompt, /部分适用须写出一项本派已能解释的主病事实及仍缺的辨别表现/u);
    assert.match(formatLineageEntryCandidates(opposed, "温病"), /已见大汗「大汗」[\s\S]*相反：舌绛苔少/u);
    const unrestricted = buildDiagnosePrompt(state, { lineageEntryPicks: opposed });
    assert.equal(createHash("sha256").update(withoutRegisteredPromptAdditions(unrestricted)).digest("hex"), "351822ac38f479176ccd00abc43858eba9c57246a79470d0b5ddb525713e0ba2");
  } finally {
    if (saved === undefined) delete process.env.CDSS_LINEAGE_ENTRIES;
    else process.env.CDSS_LINEAGE_ENTRIES = saved;
  }
});

test("本机逐例记录只在开关开启且选择流派时写", async () => {
  const base = mkdtempSync(path.join(os.tmpdir(), "lineage-trace-"));
  const saved = process.env.CDSS_LINEAGE_TRACE_DIR;
  try {
    delete process.env.CDSS_LINEAGE_TRACE_DIR;
    assert.equal(createLineageTrace("warm-disease", "request"), undefined);
    assert.deepEqual(readdirSync(base), []);
    process.env.CDSS_LINEAGE_TRACE_DIR = base;
    assert.equal(createLineageTrace("unrestricted", "request"), undefined);
    const trace = createLineageTrace("classical-formula", "request");
    assert.ok(trace);
    trace("index", { entries: ["example"] });
    const item = examples[0];
    const entry = fromExample(item);
    const lenses = await loadLineageLenses(item.school);
    await verify(entry, record(item.chief, item.history), reply([pair("恶风")]), lenses, zero, trace);
    trace("m03_signed", { direction: "例方", locked: [{ name: "例方", book: "伤寒论" }] });
    const [file] = readdirSync(base);
    const rows = readFileSync(path.join(base, file), "utf8").trim().split("\n").map(JSON.parse);
    assert.equal(rows.every(({ requestRef }) => requestRef === "request"), true);
    for (const event of ["index", "pairs", "paraphrase", "concept", "relation", "retained", "m03_signed"]) {
      assert.ok(rows.some((row) => row.event === event), event);
    }
  } finally {
    if (saved === undefined) delete process.env.CDSS_LINEAGE_TRACE_DIR;
    else process.env.CDSS_LINEAGE_TRACE_DIR = saved;
    rmSync(base, { recursive: true, force: true });
  }
});

test("辨识要点原著逐字核验及核验器反证", (t) => {
  const run = spawnSync("python3", ["scripts/lineage-entries/verify-lens.py", "--counterexamples"], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr || String(run.error));
  if (run.stdout.includes("跳过古籍逐字核验")) t.skip(run.stdout.trim());
  else {
    assert.match(run.stdout, /全部通过：71 概念，186 条 criteria，773 项 findings，45 个相斥组，515 处引文校验/u);
    assert.equal(run.stdout.match(/^反证通过/gmu)?.length, 24);
    // r1097 病证描述：本派原著、同段够阈值、逐字在录文。
    assert.match(run.stdout, /病证描述全部通过：\d+ 概念/u);
    assert.equal(run.stdout.match(/^描述反证通过/gmu)?.length, 6);
  }
});
