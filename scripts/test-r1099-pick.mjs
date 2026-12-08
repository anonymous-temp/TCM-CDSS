// 第七十七轮（r1099）：流派条目「逐句核对」的三处口径。
//  ① 口语里用「没/不」说出的表现（「人没精神」＝少神）不在程序里丢掉，交给小模型判，且只认「同一表现」一档；
//  ② 原著前提分三态：成立、与病历相反、病历未载。「男子」「妇人」「小儿」「老人」按登记的性别年龄判；
//     未载的前提不挡路须同时满足：无一相反、不是须明载的孕产状态、不是问答分支的必要条件、模型自己判了相符、同一句两处表现对上；
//  ③ 提示词：前提明确不具备的不能判相符；判「所治即主诉」时第一对要取主诉或现病史首句原话。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createJiti } from "jiti";

const root = process.cwd();
const jiti = createJiti(import.meta.url, {
  alias: { "@": `${root}/src`, "server-only": `${root}/node_modules/next/dist/compiled/server-only/empty.js` },
});
const { lineagePickInternalsForTests: { verifyPicks, prepareLensContext, pickMessages, lineageEvidenceCheckMessages, formulaIndex },
  lineageEntryScopeFromPicks, lineageFormulasNamedOutsideScope } = await jiti.import("../src/lib/lineage-entry-pick.server.ts");
const { buildJingfangEvidenceCheckMessages } = await jiti.import("../src/lib/jingfang-pattern-pick.server.ts");
const { formatLineageEntryCandidates } = await jiti.import("../src/lib/lineage-entry-prompt.ts");
const lexicon = JSON.parse(readFileSync("src/data/lineage-entry-recall-lexicon.source.json", "utf8"));

const position = (overrides = {}) => ({
  n: 1, part: "识证", role: "一般", origin: "extracted", signs: [], neg: [], when: [], except: [], act: [],
  quote: "", sec: "", book: "原著", says: "", spk: "本文", workId: "fixture", line: 1, ...overrides,
});
const entryOf = (pos) => ({
  id: "fixture:pick", lineage: "support-yang", aspect: "方证", kind: "insight", title: "原著条目",
  formulas: [{ name: "例方", book: pos.book }], patterns: [], diseases: [], methods: [], herbs: [], signs: pos.signs,
  positions: [pos], tier: "case", support: 1, cases: 0,
});
const pair = (sign, quote = sign) => ({ sign, quote });
const rows = (matched, rel = "general", main = true) => [{ n: 1, rel, matched, main, conflicts: [] }];
const gradeAll = (value, seen) => async (pairs) => { seen?.push(...pairs); return pairs.map(() => value); };
const verify = (entry, record, reply, grade = gradeAll(0), demographics = {}) =>
  verifyPicks(reply, [entry], [], record, grade, undefined, undefined, undefined,
    prepareLensContext([entry], [], [], record), undefined, undefined, demographics);
const relation = async (...args) => (await verify(...args))[0]?.relation;

test("1.1 口语里带「没」的表现交给小模型判：判为同一表现才算，判近似不算", async () => {
  const entry = entryOf(position({ signs: ["少神", "两足冷"], quote: "其人少神，两足冷" }));
  const record = "主诉：人没精神半年。\n现病史：人没精神，两足冷，晚上尤其明显。";
  const reply = rows([pair("少神", "人没精神"), pair("两足冷")]);
  const seen = [];
  assert.equal(await relation(entry, record, reply, gradeAll(2, seen)), "direct");
  assert.deepEqual(seen.map(({ sign, strict }) => [sign, strict]), [["少神", true]]);
  // 只判到「近似」：肯否拿不准的一对不算数，只剩一处字面对应，不成立。
  assert.equal(await relation(entry, record, reply, gradeAll(1)), "general");
  assert.equal(await relation(entry, record, reply, gradeAll(0)), "general");
});

test("1.2 病历明确否认该表现的，不送小模型、不算对应", async () => {
  const entry = entryOf(position({ signs: ["发热", "两足冷"], quote: "发热，两足冷" }));
  const record = "主诉：两足冷一月。\n现病史：两足冷，没有发热。";
  const seen = [];
  // 病历否认了条目的一处表现：记作相反，不是「同一表现」。
  assert.equal(await relation(entry, record, rows([pair("发热", "没有发热"), pair("两足冷")]), gradeAll(2, seen)), "mismatch");
  assert.equal(seen.length, 0);
});

test("1.2b 条目表现是肯定式、原话是否认的，不送小模型（「汗出」对「没有出汗」）；缺失式的表现才送", async () => {
  const record = "主诉：鼻塞三天。\n现病史：鼻子不通气，没有出汗，人没精神。";
  const positive = entryOf(position({ signs: ["汗出", "鼻塞"], quote: "汗出，鼻塞" }));
  const seen = [];
  await verify(positive, record, rows([pair("汗出", "没有出汗"), pair("鼻塞", "鼻子不通气")]), gradeAll(2, seen));
  assert.ok(!seen.some(({ sign }) => sign === "汗出"));
  const deficit = entryOf(position({ signs: ["少神", "鼻塞"], quote: "少神，鼻塞" }));
  const sent = [];
  await verify(deficit, record, rows([pair("少神", "人没精神"), pair("鼻塞", "鼻子不通气")]), gradeAll(2, sent));
  assert.ok(sent.some(({ sign, strict }) => sign === "少神" && strict === true));
  for (const key of ["paraphraseDeficitMarkers", "paraphraseNegationMarkers"]) assert.ok(lexicon[key].length >= 5, key);
});

test("1.3 判「同一表现」的提示词多一条肯否口径；经方方证那一份不变", () => {
  const pairs = [{ quote: "人没精神", symptom: "少神" }];
  const base = buildJingfangEvidenceCheckMessages(pairs)[0].content;
  const mine = lineageEvidenceCheckMessages(pairs)[0].content;
  assert.ok(!base.includes("肯否要一致"));
  assert.ok(mine.includes("肯否要一致") && mine.includes("判 different") && mine.includes("判 same"));
  assert.equal(mine.split("\n").at(-1), base.split("\n").at(-1)); // 输出格式那一行仍在最后
  assert.equal(mine.split("\n").length, base.split("\n").length + 1);
});

const twoSigns = (when, extra = {}) => entryOf(position({ signs: ["腰重如带五千钱", "腰以下冷痛"], when, quote: "腰以下冷痛，腰重如带五千钱", ...extra }));
const loinRecord = "主诉：腰部发沉发凉两月。\n现病史：腰以下冷痛，腰重如带五千钱，活动后稍减。";
const loinReply = (rel) => rows([pair("腰以下冷痛"), pair("腰重如带五千钱")], rel);

test("2.1 人群前提按登记的性别年龄判，不到病历文字里找这几个字", async () => {
  for (const word of lexicon.populationPremises.male) {
    const entry = twoSigns([word]);
    assert.equal(await relation(entry, loinRecord, loinReply("general"), gradeAll(0), { sex: "male" }), "direct", word);
    // 性别相反：模型判相符也不成立。
    assert.equal(await relation(entry, loinRecord, loinReply("direct"), gradeAll(0), { sex: "female" }), "general", word);
  }
  for (const word of lexicon.populationPremises.female) {
    assert.equal(await relation(twoSigns([word]), loinRecord, loinReply("general"), gradeAll(0), { sex: "female" }), "direct", word);
    assert.equal(await relation(twoSigns([word]), loinRecord, loinReply("direct"), gradeAll(0), { sex: "male" }), "general", word);
  }
  const child = twoSigns([lexicon.populationPremises.child[0]]);
  assert.equal(await relation(child, loinRecord, loinReply("general"), gradeAll(0), { ageYears: 6 }), "direct");
  assert.equal(await relation(child, loinRecord, loinReply("direct"), gradeAll(0), { ageYears: 40 }), "general");
  const elderly = twoSigns([lexicon.populationPremises.elderly[0]]);
  assert.equal(await relation(elderly, loinRecord, loinReply("general"), gradeAll(0), { ageYears: 72 }), "direct");
  assert.equal(await relation(elderly, loinRecord, loinReply("direct"), gradeAll(0), { ageYears: 30 }), "general");
  // 年龄在两头之间不判；性别没登记不判——都按「未载」处理。
  assert.equal(await relation(elderly, loinRecord, loinReply("general"), gradeAll(0), { ageYears: 52 }), "general");
  assert.equal(await relation(twoSigns(["男子"]), loinRecord, loinReply("general"), gradeAll(0), {}), "general");
});

test("2.2 病历未载的前提：模型自己判了相符、同一句两处表现对上，才不挡路", async () => {
  const entry = twoSigns(["久居湿地"]);
  assert.equal(await relation(entry, loinRecord, loinReply("direct")), "direct");
  assert.equal(await relation(entry, loinRecord, loinReply("general")), "general"); // 模型没判相符
  const oneHit = rows([pair("腰以下冷痛")], "direct");
  assert.equal(await relation(entry, loinRecord, oneHit), "general"); // 只对上一处
});

test("2.3 前提与病历相反的，模型判相符也不成立", async () => {
  const entry = twoSigns(["汗出"]);
  const record = `${loinRecord}\n无汗出。`;
  assert.equal(await relation(entry, record, loinReply("direct")), "general");
});

test("2.4 妊娠、产后须病历明载：未载不放行，明载才成立", async () => {
  for (const word of ["产后", "妊娠"]) {
    assert.ok(lexicon.recordedStatePremises.includes(word));
    const entry = twoSigns([word]);
    assert.equal(await relation(entry, loinRecord, loinReply("direct"), gradeAll(0), { sex: "female" }), "general", word);
    assert.equal(await relation(entry, `${loinRecord}\n${word}两月。`, loinReply("direct"), gradeAll(0), { sex: "female" }), "direct", word);
  }
});

test("2.5 问答分支的必要条件未载不放行；病历有对应原话才成立", async () => {
  const entry = twoSigns(["阳虚之人"], { question: { requiredPremises: ["阳虚之人"] } });
  assert.equal(await relation(entry, loinRecord, loinReply("direct")), "general");
  const paired = rows([pair("腰以下冷痛"), pair("腰重如带五千钱"), pair("阳虚之人")], "direct");
  assert.equal(await relation(entry, `${loinRecord}\n素来阳虚之人。`, paired), "direct");
  // 同一条目去掉必要条件标记，按一般未载前提处理（对照）。
  assert.equal(await relation(twoSigns(["阳虚之人"]), loinRecord, loinReply("direct")), "direct");
});

test("3.1 逐条核对的提示词写明：前提不具备不能判相符；所治即主诉时第一对取主诉原话", () => {
  const entry = twoSigns([]);
  const system = pickMessages("扶阳", "v", loinRecord, { findings: [], negated: [] }, [entry])[0].content;
  assert.ok(system.includes("设有前提") && system.includes("本例明确不具备的，不能判 direct"));
  assert.ok(system.includes("matched 的第一对要取主诉或现病史首句里的原话"));
});

test("4.1 论断多于八条的方另起索引行、单独成片并行读；头一片不变长", () => {
  const many = { ...entryOf(position()), id: "fixture:many", formulas: [{ name: "甲汤", book: "医理真传" }],
    positions: Array.from({ length: 20 }, (_, i) => position({ n: i + 1, signs: [`表现第${i + 1}项`], book: "医理真传" })) };
  const few = { ...entryOf(position()), id: "fixture:few", formulas: [{ name: "乙汤", book: "医理真传" }],
    positions: [position({ n: 1, signs: ["乙汤的表现"], book: "医理真传" })] };
  const file = { schemaVersion: "t", lineage: "support-yang", version: "fixture-1", generatedAt: "",
    works: [{ workId: "w", title: "医理真传", sourceType: "classic" }], entries: [many, few] };
  const { rows, shards } = formulaIndex(file);
  assert.deepEqual(rows.map(({ name, part }) => [name, part ?? 0]), [["甲汤", 0], ["甲汤", 1], ["甲汤", 2], ["乙汤", 0]]);
  assert.equal(shards.length, 2);
  // 头一片：每首方一行，只列前八条论断。
  assert.deepEqual(shards[0].rows.map(({ name }) => name), ["甲汤", "乙汤"]);
  assert.ok(shards[0].system.includes("表现第8项") && !shards[0].system.includes("表现第9项"));
  assert.ok(!shards[0].system.includes("另几条论断"));
  // 另一片：排在后面的论断，一行最多八条，行上标明是同一首方的另几条论断；选中它得到的仍是这首方的条目。
  assert.deepEqual(shards[1].rows.map(({ name, part }) => [name, part]), [["甲汤", 1], ["甲汤", 2]]);
  assert.ok(shards[1].system.includes("表现第9项") && shards[1].system.includes("表现第20项") && shards[1].system.includes("〔另几条论断〕"));
  assert.ok(shards[1].rows.every(({ entries }) => entries.length === 1 && entries[0].id === "fixture:many"));
  // 论断不多的方只有一行，不进另一片。
  assert.ok(!shards[1].system.includes("乙汤"));
});

test("5.1 进辨证提示词：医生选了流派且本派方已核对相符时用该方；所治即主诉的条目有标注", () => {
  const entry = twoSigns([]);
  const pick = (overrides) => ({ label: "①", entry, relation: "direct", matched: [], conflicts: [], positions: [1], ...overrides });
  const text = formatLineageEntryCandidates([pick({ ownSchool: true, treatsComplaint: true })], "扶阳");
  assert.ok(text.includes("（本例相符；本派方；所治即本例主诉）"));
  assert.ok(text.includes("医生已选定该流派") && text.includes("方向就写该条目的方") && text.includes("不改用教材代表方"));
  assert.ok(text.includes("寒热虚实明显相反时才另选") && text.includes("没有「本例相符」的方证时照常选方"));
  // 只是方向相合的条目不标「所治即本例主诉」。
  const general = formatLineageEntryCandidates([pick({ relation: "general", treatsComplaint: true })], "扶阳");
  assert.ok(!general.includes("所治即本例主诉）"));
  // 没有条目时整段不出（不选流派、或挑选无结果）。
  assert.equal(formatLineageEntryCandidates([], "扶阳"), "");
});

// —— 辨证模型点名的本派方（第七十七轮后半）——
const twoStatements = () => ({
  ...entryOf(position({ n: 1, signs: ["牙疼"], when: ["邪不能解"], quote: "阳明火盛，邪不能解，牙疼" })),
  formulas: [{ name: "例方", book: "原著", catalogId: "TCM-FORMULA-FIXTURE" }],
  positions: [
    position({ n: 1, signs: ["牙疼"], when: ["邪不能解"], quote: "阳明火盛，邪不能解，牙疼" }),
    position({ n: 2, signs: ["烦热", "干渴"], quote: "水亏火盛，烦热干渴" }),
  ],
  signs: ["牙疼", "烦热", "干渴"],
});
const verifyWithChief = (entry, record, reply, chief, grade = gradeAll(0)) =>
  verifyPicks(reply, [entry], [], record, grade, undefined, undefined, undefined,
    prepareLensContext([entry], [], [], record), chief, undefined, {});

test("6.1 同一条目另一句论断对上主诉主症：挑选阶段不算覆盖（须同一支成立），模型点名后复核才算", async () => {
  const entry = twoStatements();
  const chief = "牙疼一周";
  const lead = "牙疼，午后烦热，干渴想喝凉水";
  const record = `主诉：${chief}。\n现病史：${lead}。`;
  const reply = rows([pair("牙疼"), pair("烦热"), pair("干渴")], "direct", false);
  const [pick] = await verifyWithChief(entry, record, reply, chief);
  assert.equal(pick.relation, "direct");
  assert.deepEqual(pick.positions, [2]);
  assert.equal(pick.complaintSupported, true);
  // 挑选阶段：判相符的那一句（烦热、干渴）不含主诉，另一句的「牙疼」不借用。
  assert.equal(lineageEntryScopeFromPicks([pick], "support-yang", chief, lead).formulas[0].coversComplaint, undefined);
  // 模型点名这首方后复核：另一句对上主诉主症也算覆盖。
  assert.equal(lineageEntryScopeFromPicks([pick], "support-yang", chief, lead, { chosen: true }).formulas[0].coversComplaint, true);
  // 对照：主诉里没有这首方任何一句论断的表现时，不给这条依据。
  const other = "口渴一周";
  const [plain] = await verifyWithChief(entry, `主诉：${other}。\n现病史：午后烦热，干渴想喝凉水。`, rows([pair("烦热"), pair("干渴")], "direct", false), other);
  assert.equal(plain.relation, "direct");
  assert.equal(plain.complaintSupported, undefined);
  assert.equal(lineageEntryScopeFromPicks([plain], "support-yang", other, "午后烦热", { chosen: true }).formulas[0].coversComplaint, undefined);
  // 对照：对上主诉的那一句前提与本例相反（原著说「妇人」，患者是男性）时不算；前提只是病历未载的照算。
  const womenOnly = { ...entry, positions: [position({ n: 1, signs: ["牙疼"], when: ["妇人"], quote: "妇人牙疼" }), entry.positions[1]] };
  const forSex = async (sex) => (await verifyPicks(reply, [womenOnly], [], record, gradeAll(0), undefined, undefined, undefined,
    prepareLensContext([womenOnly], [], [], record), chief, undefined, { sex }))[0];
  assert.equal((await forSex("male")).complaintSupported, undefined);
  assert.equal((await forSex("female")).complaintSupported, true);
});

test("6.1b 同一表现两种字形（牙痛／牙疼）：模型按另一句的写法列了对应，这一句的同一表现也算对上", async () => {
  const entry = { ...twoStatements(), positions: [
    position({ n: 1, signs: ["牙痛"], when: ["邪不能解"], quote: "邪不能解，牙痛" }),
    position({ n: 2, signs: ["烦热", "干渴", "牙疼"], quote: "烦热干渴，头痛牙疼" }),
  ], signs: ["牙痛", "烦热", "干渴", "牙疼"] };
  const chief = "牙痛一周";
  const lead = "牙痛，午后烦热，干渴想喝凉水";
  const [pick] = await verifyWithChief(entry, `主诉：${chief}。\n现病史：${lead}。`, rows([pair("牙痛"), pair("烦热"), pair("干渴")], "direct", false), chief);
  assert.equal(pick.relation, "direct");
  assert.ok(pick.matched.some(({ sign }) => sign === "牙痛"));
  // 判相符的那一句自己就有「牙疼」：挑选阶段即有覆盖主诉的依据。
  assert.equal(lineageEntryScopeFromPicks([pick], "support-yang", chief, lead).formulas[0].coversComplaint, true);
  assert.deepEqual(lexicon.signSpellingVariants, [["疼", "痛"]]);
});

test("6.2 模型点名的方：该派书里这首方有一句论断对上主诉主症且无相反之处，即可进许可范围；挑选阶段不放宽", async () => {
  const entry = { ...twoStatements(), positions: [position({ n: 1, signs: ["牙疼", "齿衄"], quote: "牙疼齿衄" })], signs: ["牙疼", "齿衄"] };
  const chief = "牙疼一周";
  const record = `主诉：${chief}。\n现病史：牙疼，夜间明显。`;
  const [pick] = await verifyWithChief(entry, record, rows([pair("牙疼")], "general", true), chief);
  assert.equal(pick.relation, "general");
  assert.equal(pick.complaintSupported, true);
  // 挑选阶段（缺省）：只判到「方向相合」的方不进范围。
  assert.equal(lineageEntryScopeFromPicks([pick], "support-yang", chief, ""), null);
  // 模型点名后复核：进范围并带「覆盖主诉」。
  const scope = lineageEntryScopeFromPicks([pick], "support-yang", chief, "", { chosen: true });
  assert.deepEqual(scope.formulas, [{ name: "例方", book: "原著", catalogId: "TCM-FORMULA-FIXTURE", coversComplaint: true }]);
  // 有与病历相反的表现、或没有对上主诉的，点名了也不进。
  assert.equal(lineageEntryScopeFromPicks([{ ...pick, conflicts: [{ sign: "齿衄", recordQuote: "无齿衄" }] }], "support-yang", chief, "", { chosen: true }), null);
  assert.equal(lineageEntryScopeFromPicks([{ ...pick, complaintSupported: undefined }], "support-yang", chief, "", { chosen: true }), null);
  assert.equal(lineageEntryScopeFromPicks([{ ...pick, relation: "mismatch" }], "support-yang", chief, "", { chosen: true }), null);
});

test("6.3 方向里点名、且不在许可范围内的该派条目库方名才去复核", () => {
  process.env.CDSS_LINEAGE_ENTRIES = "on";
  assert.deepEqual(lineageFormulasNamedOutsideScope("潜阳丹加减", "support-yang", null), ["潜阳丹"]);
  assert.deepEqual(lineageFormulasNamedOutsideScope("潜阳丹加减", "support-yang", { lineage: "support-yang", formulas: [{ name: "潜阳丹", book: "医理真传", coversComplaint: true }], entryIds: [] }), []);
  // 已在范围内但没有覆盖主诉依据的，也再核一次。
  assert.deepEqual(lineageFormulasNamedOutsideScope("潜阳丹加减", "support-yang", { lineage: "support-yang", formulas: [{ name: "潜阳丹", book: "医理真传" }], entryIds: [] }), ["潜阳丹"]);
  // 不是这一派条目库里的方、或方向里没有方名：不复核。
  assert.deepEqual(lineageFormulasNamedOutsideScope("按本例病机与治法自拟组方", "support-yang", null), []);
  assert.deepEqual(lineageFormulasNamedOutsideScope("潜阳丹加减", "unrestricted", null), []);
  process.env.CDSS_LINEAGE_ENTRIES = "off";
  assert.deepEqual(lineageFormulasNamedOutsideScope("潜阳丹加减", "support-yang", null), []);
  delete process.env.CDSS_LINEAGE_ENTRIES;
});

test("6.4 辨证路由：许可范围对象在选了流派时始终传给锁方，点名方的复核与其余收口并行", () => {
  const route = readFileSync("src/app/api/diagnosis/diagnose/route.ts", "utf8");
  assert.match(route, /admitChosenLineageFormulas\(completed, transformSignal\)/u);
  assert.match(route, /lineageEntryScopeFromPicks\(picks, lineageCode, [^)]*\{ chosen: true \}\)/u);
  assert.match(route, /lineageCode && lineageCode !== "unrestricted" && lineageEntriesEnabled\(\)/u);
});
