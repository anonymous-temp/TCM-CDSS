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

// —— 辨证模型点名的本派方（第七十七轮后半）——
// 问答体分支：两处表现在问句里，分支条件（病机）是必要前提，病历不会照写。
const branchStatement = (overrides = {}) => position({ n: 1, signs: ["牙疼", "齿衄"], when: ["胃寒"], quote: "胃寒者，可与例方",
  question: { line: 1, quote: "问曰：牙疼齿衄者，何故？", signs: ["牙疼", "齿衄"], when: [], dz: [], requiredPremises: ["胃寒"] }, ...overrides });
const chosenEntry = (positions) => ({
  ...entryOf(positions[0]), formulas: [{ name: "例方", book: "原著", catalogId: "TCM-FORMULA-FIXTURE" }],
  positions, signs: [...new Set(positions.flatMap(({ signs }) => signs))],
});
const verifyWithChief = (entry, record, reply, chief, grade = gradeAll(0), demographics = {}) =>
  verifyPicks(reply, [entry], [], record, grade, undefined, undefined, undefined,
    prepareLensContext([entry], [], [], record), chief, undefined, demographics);

test("6.1 模型点名的方：该派书里这首方有一句论断两处表现对上且含主诉主症、无相反之处，即可进许可范围；挑选阶段不放宽", async () => {
  const entry = chosenEntry([branchStatement()]);
  const chief = "牙疼一周";
  const record = `主诉：${chief}。\n现病史：牙疼，刷牙时齿衄。`;
  const reply = rows([pair("牙疼"), pair("齿衄")], "general", true);
  const [pick] = await verifyWithChief(entry, record, reply, chief);
  // 分支的必要前提病历未载：挑选阶段只判到「方向相合」。
  assert.equal(pick.relation, "general");
  assert.equal(pick.complaintSupported, true);
  assert.equal(lineageEntryScopeFromPicks([pick], "support-yang", chief, ""), null);
  // 模型点名后复核：进范围并带「覆盖主诉」。
  const scope = lineageEntryScopeFromPicks([pick], "support-yang", chief, "", { chosen: true });
  assert.deepEqual(scope.formulas, [{ name: "例方", book: "原著", catalogId: "TCM-FORMULA-FIXTURE", coversComplaint: true }]);
  // 有与病历相反的表现、没有对上主诉的、或判为不符的，点名了也不进。
  assert.equal(lineageEntryScopeFromPicks([{ ...pick, conflicts: [{ sign: "齿衄", recordQuote: "无齿衄" }] }], "support-yang", chief, "", { chosen: true }), null);
  assert.equal(lineageEntryScopeFromPicks([{ ...pick, complaintSupported: undefined }], "support-yang", chief, "", { chosen: true }), null);
  assert.equal(lineageEntryScopeFromPicks([{ ...pick, relation: "mismatch" }], "support-yang", chief, "", { chosen: true }), null);
});

test("6.2 只对上一处主诉主症不算；两处都对上但主诉不在其中不算；前提与本例相反或须明载的孕产状态未载不算", async () => {
  const chief = "牙疼一周";
  const supported = async (entry, record, matched, complaint = chief, demographics = {}, main = true) =>
    (await verifyWithChief(entry, record, rows(matched, "general", main), complaint, gradeAll(0), demographics))[0]?.complaintSupported;
  const entry = chosenEntry([branchStatement()]);
  // 只对上「牙疼」一处（留出集：干咳一处对上就放行了麻杏石甘汤）。
  assert.equal(await supported(entry, `主诉：${chief}。\n现病史：牙疼，夜间明显。`, [pair("牙疼")]), undefined);
  // 两处对上，但主诉是别的事（原话与主诉没有共同的主症，模型也没说这句所治就是主诉）。
  assert.equal(await supported(entry, "主诉：口渴一周。\n现病史：近来口渴。牙疼，刷牙时齿衄。", [pair("牙疼"), pair("齿衄")], "口渴一周", {}, false), undefined);
  // 前提「妇人」而患者是男性：相反，不算；女性照算。
  const womenOnly = chosenEntry([branchStatement({ when: ["妇人"], question: undefined })]);
  const record = `主诉：${chief}。\n现病史：牙疼，刷牙时齿衄。`;
  assert.equal(await supported(womenOnly, record, [pair("牙疼"), pair("齿衄")], chief, { sex: "male" }), undefined);
  // 须病历明载的孕产状态（产后）未载：不算。
  const postpartum = chosenEntry([branchStatement({ when: ["产后"], question: undefined })]);
  assert.equal(await supported(postpartum, record, [pair("牙疼"), pair("齿衄")]), undefined);
  assert.equal(await supported(postpartum, `${record}\n婚育史：产后两月。`, [pair("牙疼"), pair("齿衄")]), true);
});

test("6.2b 同一表现两种字形（牙痛／牙疼）：模型按另一句的写法列了对应，这一句的同一表现也算对上", async () => {
  const entry = chosenEntry([
    position({ n: 1, signs: ["牙痛"], when: ["邪不能解"], quote: "邪不能解，牙痛" }),
    position({ n: 2, signs: ["烦热", "干渴", "牙疼"], quote: "烦热干渴，头痛牙疼" }),
  ]);
  const chief = "牙痛一周";
  const lead = "牙痛，午后烦热，干渴想喝凉水";
  const [pick] = await verifyWithChief(entry, `主诉：${chief}。\n现病史：${lead}。`, rows([pair("牙痛"), pair("烦热"), pair("干渴")], "direct", false), chief);
  assert.equal(pick.relation, "direct");
  assert.ok(pick.matched.some(({ sign }) => sign === "牙痛"));
  // 判相符的那一句自己就有「牙疼」：挑选阶段即有覆盖主诉的依据。
  assert.equal(lineageEntryScopeFromPicks([pick], "support-yang", chief, lead).formulas[0].coversComplaint, true);
  assert.deepEqual(lexicon.signSpellingVariants, [["疼", "痛"]]);
});

test("6.2c 已判相符、而覆盖主诉的依据在同条目另一句：挑选阶段不借用（须同一支成立），模型点名后复核才算", async () => {
  const entry = chosenEntry([branchStatement(), position({ n: 2, signs: ["烦热", "干渴"], quote: "烦热干渴" })]);
  const chief = "牙疼一周";
  const lead = "牙疼，刷牙时齿衄，午后烦热，干渴";
  const [pick] = await verifyWithChief(entry, `主诉：${chief}。\n现病史：${lead}。`,
    rows([pair("牙疼"), pair("齿衄"), pair("烦热"), pair("干渴")], "direct", false), chief);
  assert.equal(pick.relation, "direct");
  assert.deepEqual(pick.positions, [2]);
  assert.equal(pick.complaintSupported, true);
  assert.equal(lineageEntryScopeFromPicks([pick], "support-yang", chief, lead).formulas[0].coversComplaint, undefined);
  assert.equal(lineageEntryScopeFromPicks([pick], "support-yang", chief, lead, { chosen: true }).formulas[0].coversComplaint, true);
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
