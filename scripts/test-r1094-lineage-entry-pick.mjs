import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { createJiti } from "jiti";
import { withoutRegisteredPromptAdditions } from "./lib/prompt-baseline.mjs";

const jiti = createJiti(import.meta.url, {
  alias: { "@": `${process.cwd()}/src`, "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js` },
});
const { buildDiagnosePrompt, buildQuestionPrompt, buildPrescribePrompt } = await jiti.import("../src/lib/diagnosis-prompts.ts");

const fixture = (chiefComplaint, tcmLineagePreference, presentHistory = "", extra = {}) => ({
  id: "lineage-test", patient: { sex: "女", age: 45 }, chiefComplaint, tcmLineagePreference,
  symptoms: { presentHistory }, conversation: [], questionRounds: 0, maxQuestionRounds: 1,
  phase: "diagnose", completeness: { level: "B" }, ...extra,
});
const fixtures = [
  fixture("头痛2天", undefined, "伴发热"),
  fixture("咳嗽3天", "unrestricted", "无发热"),
  fixture("左踝轻度不适", "warm-disease"),
  fixture("心慌半月", "classical-formula", "偶发心悸，否认胸痛"),
  fixture("胃脘胀满1周", "nourish-yin-danxi", "嗳气，食后腹胀"),
  fixture("乏力3月", "support-yang", "手足冰凉，否认盗汗", { tongue: "舌淡", pulse: "脉沉" }),
];
const digest = (value) => createHash("sha256").update(withoutRegisteredPromptAdditions(value)).digest("hex");
const baseline = [
  [
    "216ff068eebee3a150fcc0d7674ddf0859911743c2cad70f21cedd6f3197fba2",
    "5426170400e017bf56cdbb51099280af9778a11f5f2471a35ec66c62405360b5",
    "73c6376a599cca26f1c69b67011e58ba03ea613cb4606a18e788cbda6545060a"
  ],
  [
    "1a7bea10c5ed2ffad0e2707c150b1e4bf3336f1b092a39c821428c3873647927",
    "351822ac38f479176ccd00abc43858eba9c57246a79470d0b5ddb525713e0ba2",
    "2591af6c536fde41df1d85b45378f7b6e82c329e8bc6adecd0d158172c3818c3"
  ],
  [
    "f0df32effb8d071fc2955aeffacb0ca3dd04bf3625c23644b75af52970af7880",
    "eb1af6f7c9ddaab03c8c2a14294c4d27f3a0608b895d814cbc6e91733410e773",
    "bd3ab49361a0fc582a58d6f4f1bdca071fc9c8d4f02be2de2f99105dc9a8a849"
  ],
  [
    "424ae002b8baac953789fdbdf923b5f6acdac49c5ec710389a1bc7626e9530ec",
    "b9020bbb382ef643f4d294419cd01d3fb168561186e2b0244ea670036bf7e5dc",
    "626a352b953eb6409491497da0bdaa7b84e148bb6008215e43c1444598da09e5"
  ],
  [
    "ef372b6803941ceabbd8bf49b8cda90d3a034c3de11f9b5bacc3a376462c47d5",
    "adfb369fd634bd83f0c2f29ab388bca610cb0f6640b4f2425bff85e8d363059b",
    "4e6a078135a2b1f8c281af1edf60a698c803244ce94482cb0fd046d1e646cfbe"
  ],
  [
    "d262a19bb0f27e252e430967401cd75ce1d90be3499af8999da73d3e0b3520ff",
    "d0164555283d8cbf7af2ac0b9c1705b18a963fd22c4ca95a1a81b04178c5dd2c",
    "64205cc72ca05c4a48caa8ad5338d9318b07c917bdefc57e38616b887d48c1c0"
  ]
];

const probePath = process.argv[2] === "--probe" ? process.argv[3] : undefined;

// 第一〇九轮：追问缺省换成精简输出合同；这里核的是「流派条目不影响不限定病例的提示词」，按原合同比（CDSS_M02_LEAN_OUTPUT=false）。
process.env.CDSS_M02_LEAN_OUTPUT = "false";
if (!probePath) test("六例三段提示词的缺省与空资料逐字节保持", () => {
  assert.deepEqual(fixtures.map((state) => [
    buildQuestionPrompt(state), buildDiagnosePrompt(state), buildPrescribePrompt(state),
  ].map(digest)), baseline);
  assert.deepEqual(fixtures.map((state) => [
    buildQuestionPrompt(state, [], {}, ""),
    buildDiagnosePrompt(state, { lineageEntryPicks: [] }),
    buildPrescribePrompt(state, { lineageFormulaAdvice: "" }),
  ].map(digest)), baseline);
  const spleen = buildDiagnosePrompt(fixture("倦怠3周", "spleen-stomach"));
  assert.match(spleen, /脾胃学派看饮食失节、劳倦与症状起伏/u);
  assert.doesNotMatch(spleen, /经方看六经归属与方证眼目/u);
});

const picker = await jiti.import("../src/lib/lineage-entry-pick.server.ts");
const { lineageEntriesEnabled } = await jiti.import("../src/lib/lineage-entry-policy.ts");
const { loadLineageEntryFile } = await jiti.import("../src/lib/lineage-entry-library.server.ts");
const { runWithModelCallMemo } = await jiti.import("../src/lib/model-call-memo.server.ts");
const { resetSmallTaskMemoForTests } = await jiti.import("../src/lib/small-task-memo.server.ts");
const { formatLineageEntryCandidates, formatLineageFormulaAdvice } = await jiti.import("../src/lib/lineage-entry-prompt.ts");
const { lineageLabel } = await jiti.import("../src/lib/tcm-lineages.ts");

const classical = "classical-formula";
const warm = "warm-disease";
const origin = process.cwd();
const pair = (sign, quote = sign) => ({ sign, quote });
const makePosition = (n, part, signs, quote, more = {}) => ({
  n, part, signs, quote, says: quote, neg: [], when: [], except: [], act: [], book: "伤寒论",
  sec: "辨太阳病", spk: "本文", workId: "fixture", line: n, role: "一般", origin: "curated", ...more,
});
const criteria = ["发热", "头痛", "鼻鸣", "汗出", "恶风", "口渴", "脉细数", "舌淡"];
function makeEntries(lineage, book) {
  return [{
    id: `L:${lineage}:test`, lineage, aspect: "方证", kind: "insight", title: "甲方辨识资料",
    formulas: [{ name: "桂枝汤", book, catalogId: "fixture" }], diseases: ["感冒"], herbs: [],
    patterns: [], methods: [], signs: criteria, tier: "case", support: 1, cases: 0,
    positions: [
      makePosition(1, "识证", criteria, "鼻鸣，干呕", { book }),
      makePosition(2, "加减", ["汗出"], "已见之加减", { book }),
      makePosition(3, "加减", ["肢节疼痛"], "缺条件之加减", { book }),
      makePosition(4, "加减", [], "无条件之加减", { book }),
      makePosition(5, "煎服", [], "煎服资料", { book }),
      makePosition(6, "禁忌", [], "禁忌资料", { book }),
      makePosition(7, "加减", [], "否认条件之加减", { book, when: ["无汗"] }),
      makePosition(8, "加减", [], "命中例外之加减", { book, except: ["鼻鸣"] }),
    ],
  }, {
    id: `L:${lineage}:homonym`, lineage, aspect: "方证", kind: "insight", title: "同名异书资料",
    formulas: [{ name: "桂枝汤", book: "别书" }], diseases: [], herbs: [], patterns: [], methods: [], signs: ["口不知谷味"],
    tier: "case", support: 1, cases: 0, positions: [makePosition(1, "煎服", [], "另一出处煎服", { book: "别书" })],
  }, {
    id: `L:${lineage}:other-formula`, lineage, aspect: "方证", kind: "insight", title: "乙方辨识资料",
    formulas: [{ name: "麻黄汤", book }], diseases: [], herbs: [], patterns: [], methods: [], signs: ["无候选词"],
    tier: "case", support: 1, cases: 0, positions: [makePosition(1, "禁忌", [], "另一方禁忌", { book })],
  }, {
    // 一条目多条论断：第 1 条只列一个具体表现，第 2 条另列两处，第 3 条只列一个泛症。
    id: `L:${lineage}:multi-position`, lineage, aspect: "方证", kind: "insight", title: "丙方辨识资料",
    formulas: [{ name: "半夏厚朴汤", book, catalogId: "fixture-c" }], diseases: [], herbs: [], patterns: [], methods: [],
    signs: ["鼻流清涕不止", "口渴", "恶风", "头痛"], tier: "case", support: 1, cases: 0,
    positions: [
      makePosition(1, "识证", ["鼻流清涕不止"], "鼻流清涕不止", { book }),
      makePosition(2, "识证", ["口渴", "恶风"], "渴而恶风", { book }),
      makePosition(3, "识证", ["头痛"], "头痛者", { book }),
    ],
  }];
}

if (!probePath) test("回归桩覆盖闭集核对、追问、同方资料、降级和缓存", async () => {
  const temporary = mkdtempSync(path.join(origin, "scripts/.lineage-pick-"));
  const env = {
    NODE_ENV: "test", AI_TEXT_PROVIDER: "openai-compatible",
    OPENAI_API_KEY: "fixture-key", OPENAI_BASE_URL: "https://api.deepseek.com",
    OPENAI_MODEL: "deepseek-flash", CONTROLLED_TERMINOLOGY_MODEL: "deepseek-flash",
    CDSS_SMALL_TASK_MEMO: "true", CDSS_MODEL_CALL_MEMO: "false", CDSS_MODEL_CALL_MEMO_PATH: "",
    CDSS_LINEAGE_ENTRY_PICK_TIMEOUT_MS: "3500", CDSS_LINEAGE_ENTRIES: "on",
  };
  const savedEnv = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  const savedFetch = globalThis.fetch;
  const bodies = [];
  let response;
  let indexResponse = (body) => body.messages[1].content.includes("左踝") ? '{"picks":[]}' : '{"picks":[1]}';
  // 「是否同一表现」的核对桩：缺省不答（等同核对失败），用例里按需替换。
  let checkResponse = () => "{非法";
  const checkBodies = [];
  globalThis.fetch = async (url, init) => {
    assert.equal(String(url), "https://api.deepseek.com/chat/completions");
    const body = JSON.parse(init.body);
    bodies.push(body);
    const isIndex = body.messages[0].content.includes("【方证索引】");
    const isCheck = body.messages[0].content.includes("症状对应核对器");
    if (isCheck) checkBodies.push(body);
    const input = isIndex || isCheck ? undefined : JSON.parse(body.messages[1].content);
    const n = input?.条目.find((row) => row.标题 === "甲方辨识资料")?.n;
    const content = isIndex ? await indexResponse(body, init.signal)
      : isCheck ? await checkResponse(JSON.parse(body.messages[1].content).pairs, init.signal) : await response(n, init.signal, input);
    return new Response(JSON.stringify({ choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }] }), {
      headers: { "content-type": "application/json" },
    });
  };
  const state = fixture("发热2天", classical, "头痛，鼻鸣，汗出，恶风，胸闷。");
  const denied = fixture("发热2天", classical, "头痛，鼻鸣，汗出，恶风；否认口渴。");
  const context = { formulaNames: ["桂枝汤"], textbookDiseases: [] };
  const choose = (input = state, signal) => picker.pickLineageEntriesForCase(input, context, signal);
  const modelPicks = (matched, conflicts = [], rel = "direct") => {
    response = (n) => JSON.stringify({ entries: [{ n, rel, matched, conflicts }] });
  };
  const assertRelation = async (relation, input = state) => {
    resetSmallTaskMemoForTests();
    const picks = await choose(input);
    assert.equal(picks[0]?.relation, relation, input.symptoms.presentHistory);
    return picks;
  };
  try {
    Object.assign(process.env, env);
    delete process.env.CDSS_LINEAGE_ENTRIES;
    assert.equal(lineageEntriesEnabled(), false);
    process.env.NODE_ENV = "production";
    assert.equal(lineageEntriesEnabled(), true);
    process.env.NODE_ENV = "test";
    const folder = path.join(temporary, "src/data/lineage-entries");
    mkdirSync(folder, { recursive: true });
    for (const lineage of [classical, warm]) {
      writeFileSync(path.join(folder, `${lineage}.json`), JSON.stringify({
        schemaVersion: "tcm-lineage-entries-v1", lineage, version: "1111111111111111",
        works: [], entries: makeEntries(lineage, lineage === classical ? "伤寒论" : "温病条辨"),
      }));
    }
    process.chdir(temporary);
    modelPicks([pair("鼻鸣"), pair("汗出")]);
    process.env.CDSS_LINEAGE_ENTRIES = "off";
    assert.deepEqual(await choose(), [], "显式关闭");
    process.env.CDSS_LINEAGE_ENTRIES = "on";
    assert.deepEqual(await choose({ ...state, tcmLineagePreference: "unrestricted" }), []);
    assert.deepEqual(await choose({ ...state, tcmLineagePreference: "support-yang" }), []);
    assert.deepEqual(await choose({ ...state, chiefComplaint: "" }), []);
    assert.deepEqual(await choose({ ...state, safetyGate: { status: "red_flag" } }), []);
    assert.equal(bodies.length, 0, "各门槛均不发请求");
    assert.deepEqual(await picker.pickLineageEntriesForCase(fixture("左踝不适", classical), {
      formulaNames: [], textbookDiseases: [],
    }), []);
    assert.equal(bodies.length, 1, "两路均无候选时没有第二次调用");
    assert.match(bodies[0].messages[0].content, /桂枝汤（《伤寒论》、《别书》）.*见：发热/u);
    assert.equal(bodies[0].messages[0].content.split("桂枝汤").length, 2, "同名异书归并成一行");
    assert.doesNotMatch(bodies[0].messages[0].content, /左踝|L:/u);
    assert.match(bodies[0].messages[1].content, /左踝/u);

    const direct = await assertRelation("direct");
    assert.deepEqual(direct[0].positions, [1]);
    assert.deepEqual(direct[0].matched.map(({ sign }) => sign), ["鼻鸣", "汗出"]);
    assert.deepEqual(picker.lineageEntryScopeFromPicks(direct, classical)?.formulas,
      [{ name: "桂枝汤", book: "伤寒论", catalogId: "fixture" }]);
    assert.equal(picker.lineageEntryScopeFromPicks(direct, warm), null);
    // 相符的原话里有主诉主症时给范围里的方打上标记；只重合病程、发作方式或泛称不算。
    assert.equal(picker.lineageEntryScopeFromPicks(direct, classical, "鼻鸣汗出2天")?.formulas[0].coversComplaint, true);
    assert.equal(picker.lineageEntryScopeFromPicks(direct, classical, "发热2天")?.formulas[0].coversComplaint, undefined);
    // 逐条核对时判定这条原著所治就是主诉这件事（古今说法字面对不上）：相符条目据此也算核对过主诉；没有主诉时不算。
    const treats = direct.map((pick) => ({ ...pick, treatsComplaint: true }));
    // 第七十四轮：只凭模型说「所治即主诉」不够，还要有一处相符原话出自主诉或现病史首句。
    assert.equal(picker.lineageEntryScopeFromPicks(treats, classical, "发热2天")?.formulas[0].coversComplaint, undefined);
    assert.equal(picker.lineageEntryScopeFromPicks(treats, classical, "发热2天", "头痛，鼻鸣，汗出")?.formulas[0].coversComplaint, true);
    assert.equal(picker.lineageEntryScopeFromPicks(treats, classical, "")?.formulas[0].coversComplaint, undefined);
    assert.equal(direct[0].treatsComplaint, undefined, "核对模型没说时不带这个标记");
    response = (n) => JSON.stringify({ entries: [{ n, rel: "direct", matched: [pair("鼻鸣"), pair("汗出")], conflicts: [], main: true }] });
    assert.equal((await assertRelation("direct"))[0].treatsComplaint, true);
    response = (n) => JSON.stringify({ entries: [{ n, rel: "direct", matched: [pair("鼻鸣"), pair("汗出")], conflicts: [], main: "是" }] });
    resetSmallTaskMemoForTests();
    assert.deepEqual(await choose(), [], "main 不是布尔值时整份回答作废");
    modelPicks([pair("鼻鸣"), pair("汗出")]);
    resetSmallTaskMemoForTests();
    assert.equal(picker.lineageEntryScopeFromPicks(direct.map((pick) => ({ ...pick, matched: [{ sign: "鼻鸣", recordQuote: "反复发作的疼痛不适" }] })), classical, "胃脘疼痛不适反复发作3月")?.formulas[0].coversComplaint, undefined);
    assert.equal(bodies[0].temperature, 0);
    assert.equal(bodies[0].model, "deepseek-flash");
    assert.deepEqual(bodies[0].response_format, { type: "json_object" });
    const indexBefore = bodies.length;
    indexResponse = () => "{非法";
    assert.equal((await assertRelation("direct"))[0].entry.title, "甲方辨识资料");
    assert.equal(bodies.length, indexBefore + 2, "索引答复非法仍用字面候选核对");
    indexResponse = () => '{"picks":[1]}';
    resetSmallTaskMemoForTests();
    const indexed = [];
    await picker.pickLineageEntriesForCase(state, {
      formulaNames: [], textbookDiseases: [], onIndexResult: (entries) => indexed.push(...entries),
    });
    assert.deepEqual(indexed.map(({ title }) => title), ["甲方辨识资料", "同名异书资料"]);
    await picker.pickLineageEntriesForCase(fixture("屈伸不便", classical), {
      formulaNames: ["麻黄汤"], textbookDiseases: [],
    });
    const verificationInput = JSON.parse(bodies.at(-1).messages[1].content);
    assert.ok(verificationInput.条目.some(({ 标题 }) => 标题 === "甲方辨识资料"), "索引补入字面未召回的方");
    assert.ok(verificationInput.条目.some(({ 标题 }) => 标题 === "乙方辨识资料"), "并入字面召回的另一方");
    resetSmallTaskMemoForTests();
    await choose();
    const combined = JSON.parse(bodies.at(-1).messages[1].content);
    assert.equal(combined.条目.filter(({ 标题 }) => 标题 === "甲方辨识资料").length, 1, "两路去重");
    const block = formatLineageEntryCandidates(direct, lineageLabel(classical));
    assert.match(block, /《伤寒论》辨太阳病「鼻鸣，干呕」/u);
    assert.match(block, /本例相符之处：鼻鸣，病历记「鼻鸣」/u);
    assert.doesNotMatch(block, /L:|\b(?:direct|general|mismatch)\b/u);
    assert.equal(formatLineageEntryCandidates([], "经方"), "");
    const diagnose = buildDiagnosePrompt(state, { lineageEntryPicks: direct });
    assert.ok(diagnose.includes(block));
    assert.ok(diagnose.indexOf("【M03经典方检索", diagnose.indexOf(block)) > diagnose.indexOf(block));

    modelPicks([pair("鼻鸣", "从未写入的话"), pair("汗出")]);
    assert.deepEqual((await assertRelation("general"))[0].matched.map(({ sign }) => sign), ["汗出"]);
    modelPicks([pair("鼻鸣"), pair("胸闷")]);
    assert.deepEqual((await assertRelation("general"))[0].matched.map(({ sign }) => sign), ["鼻鸣"]);
    for (const history of ["母亲有鼻鸣。汗出。", "鼻鸣是否存在尚未询问。汗出。", "既往鼻鸣现已消失。汗出。"]) {
      modelPicks([pair("鼻鸣"), pair("汗出")]);
      assert.deepEqual((await assertRelation("general", fixture("发热2天", classical, history)))[0].matched.map(({ sign }) => sign), ["汗出"]);
    }
    modelPicks([pair("鼻鸣"), pair("脉细数", "细数"), pair("舌淡", "舌象：淡")]);
    const withInspection = await assertRelation("direct", { ...state, pulse: "细数", tongue: "淡" });
    assert.deepEqual(withInspection[0].matched.map(({ sign }) => sign), ["鼻鸣", "脉细数", "舌淡"]);
    modelPicks([pair("鼻鸣"), pair("汗出")], [pair("脉细数", "脉象：细弱")]);
    assert.equal((await assertRelation("direct", { ...state, pulse: "细弱" }))[0].conflicts.length, 0);
    modelPicks([pair("发热"), pair("头痛")]);
    assert.equal(picker.lineageEntryScopeFromPicks(await assertRelation("general"), classical), null);
    // 口语病历对古文表现：字面对不上的对应交给「是否同一表现」的核对，三档里只有 same（及有 same 作伴的 close）算数。
    const colloquial = fixture("发热2天", classical, "鼻子不通气有声响，身上一直出汗，怕吹风。");
    const spoken = [pair("鼻鸣", "鼻子不通气有声响"), pair("汗出", "身上一直出汗"), pair("恶风", "怕吹风")];
    const grade = (values) => (pairs) => JSON.stringify({ verdicts: pairs.map(({ id }, at) => ({ id, match: values[at] ?? "different" })) });
    modelPicks(spoken);
    checkResponse = grade(["same", "same", "same"]);
    checkBodies.length = 0;
    const paraphrased = await assertRelation("direct", colloquial);
    assert.deepEqual(paraphrased[0].matched, spoken.map(({ sign, quote }) => ({ sign, recordQuote: quote })));
    assert.equal(checkBodies.length, 1, "字面对不上的对应合并成一次核对");
    assert.deepEqual(JSON.parse(checkBodies[0].messages[1].content).pairs.map(({ quote, symptom }) => [symptom, quote]), spoken.map(({ sign, quote }) => [sign, quote]));
    assert.doesNotMatch(checkBodies[0].messages[1].content, /桂枝汤|甲方辨识资料|L:/u, "核对只看原话与表现，不给方名与条目");
    assert.ok(picker.lineageEntryScopeFromPicks(paraphrased, classical), "核对通过的口语对应可以形成方证范围");
    checkResponse = grade(["different", "different", "different"]);
    resetSmallTaskMemoForTests();
    assert.deepEqual(await choose(colloquial), [], "核对判不是同一表现的对应不算");
    checkResponse = grade(["close", "close", "close"]);
    resetSmallTaskMemoForTests();
    assert.deepEqual(await choose(colloquial), [], "只有近似、没有 same 或字面对应作伴时不算");
    checkResponse = grade(["same", "close", "different"]);
    assert.deepEqual((await assertRelation("direct", colloquial))[0].matched.map(({ sign }) => sign), ["鼻鸣", "汗出"], "近似只在有 same 作伴时算");
    checkResponse = () => "{非法";
    resetSmallTaskMemoForTests();
    assert.deepEqual(await choose(colloquial), [], "核对失败时只认字面对应");
    checkResponse = () => { throw new Error("核对不可用"); };
    resetSmallTaskMemoForTests();
    assert.deepEqual(await choose(colloquial), [], "核对抛错同样只认字面对应");
    // 进不了核对的三类：原话是否认、原话写的是别人、舌脉换说法。
    checkResponse = grade(["same", "same", "same", "same"]);
    for (const [history, quotes, expected] of [
      ["鼻子不通气有声响，没有出汗，怕吹风。", [pair("鼻鸣", "鼻子不通气有声响"), pair("汗出", "没有出汗"), pair("恶风", "怕吹风")], ["鼻鸣", "恶风"]],
      ["鼻子不通气有声响。母亲身上一直出汗。怕吹风。", [pair("鼻鸣", "鼻子不通气有声响"), pair("汗出", "母亲身上一直出汗"), pair("恶风", "怕吹风")], ["鼻鸣", "恶风"]],
      ["鼻子不通气有声响，怕吹风，脉搏偏快偏细。", [pair("鼻鸣", "鼻子不通气有声响"), pair("恶风", "怕吹风"), pair("脉细数", "脉搏偏快偏细")], ["鼻鸣", "恶风"]],
    ]) {
      modelPicks(quotes);
      checkBodies.length = 0;
      const picks = await assertRelation("direct", fixture("发热2天", classical, history));
      assert.deepEqual(picks[0].matched.map(({ sign }) => sign), expected, history);
      assert.deepEqual(JSON.parse(checkBodies[0].messages[1].content).pairs.map(({ symptom }) => symptom), expected, `不送核对：${history}`);
    }
    // 原话跨两个小句、其中一句写的是别人：整段不送核对。模型列在「相反」里的对应也不当相符送核对。
    checkResponse = grade(["same", "same", "same"]);
    modelPicks([pair("鼻鸣", "鼻子不通气有声响"), pair("汗出", "怕吹风，母亲身上一直出汗")]);
    assert.deepEqual((await assertRelation("general", fixture("发热2天", classical, "鼻子不通气有声响，怕吹风，母亲身上一直出汗。")))[0].matched.map(({ sign }) => sign), ["鼻鸣"], "夹着别人表现的原话不算");
    modelPicks([pair("鼻鸣", "鼻子不通气有声响")], [pair("汗出", "身上一直出汗")]);
    assert.deepEqual((await assertRelation("general", colloquial))[0].matched.map(({ sign }) => sign), ["鼻鸣"], "列在相反里的对应不转成相符");
    checkResponse = () => "{非法";
    // 现病史里带起病时间的现症是本次病情（安全门的时序读法会把「昨日开始…」读成既往，条目对应不沿用）；
    // 已缓解的、句首「既往」的仍不算。
    modelPicks([pair("鼻鸣"), pair("汗出")]);
    for (const history of ["昨日开始鼻鸣，汗出，恶风。", "3天前受凉后出现鼻鸣，汗出。", "半年前开始鼻鸣，近一月汗出。"]) {
      assert.deepEqual((await assertRelation("direct", fixture("发热2天", classical, history)))[0].matched.map(({ sign }) => sign), ["鼻鸣", "汗出"], history);
    }
    for (const history of ["上周鼻鸣3天，服药后好转。汗出。", "既往鼻鸣多年。汗出。"]) {
      assert.deepEqual((await assertRelation("general", fixture("发热2天", classical, history)))[0].matched.map(({ sign }) => sign), ["汗出"], history);
    }
    checkResponse = grade(["same", "same", "same"]);
    modelPicks(spoken);
    assert.equal((await assertRelation("direct", fixture("发热2天", classical, "昨日开始鼻子不通气有声响，身上一直出汗，怕吹风。")))[0].matched.length, 3, "带起病时间的口语现症同样送核对");
    checkResponse = () => "{非法";
    // 「本例相符」逐条论断判：只列一个具体表现的条文对上即可；另一条论断里的相反表现不连坐；只列一个泛症的条文不够。
    const third = (matched, conflicts = []) => {
      response = (_n, _signal, input) => JSON.stringify({ entries: [{
        n: input.条目.find((row) => row.标题 === "丙方辨识资料").n, rel: "direct", matched, conflicts,
      }] });
    };
    const thirdPick = async (history) => {
      resetSmallTaskMemoForTests();
      return (await choose(fixture("流涕1月", classical, history))).find(({ entry }) => entry.title === "丙方辨识资料");
    };
    indexResponse = () => '{"picks":[1,2,3]}';
    third([pair("鼻流清涕不止")]);
    const single = await thirdPick("鼻流清涕不止，否认口渴。");
    assert.equal(single?.relation, "direct", "只列一个具体表现的条文，全部对上即相符");
    assert.ok(single.conflicts.some(({ sign }) => sign === "口渴"), "另一条论断的相反表现照记，但不连坐");
    third([pair("头痛")]);
    assert.equal((await thirdPick("头痛。"))?.relation, "general", "只列一个泛症的条文不够");
    third([pair("恶风")]);
    assert.equal((await thirdPick("恶风，否认口渴。"))?.relation, "mismatch", "同一条论断里有相反表现时不相符");
    indexResponse = () => '{"picks":[1]}';

    modelPicks([pair("口渴")]);
    const opposed = await assertRelation("mismatch", denied);
    assert.equal(opposed[0].matched.length, 0);
    assert.equal(opposed[0].conflicts[0].recordQuote, "否认口渴");
    modelPicks([pair("鼻鸣"), pair("汗出")], [pair("口渴", "否认口渴")]);
    assert.ok((await assertRelation("general", denied))[0].conflicts.length);
    modelPicks([pair("鼻鸣"), pair("鼻鸣", "头痛")]);
    assert.equal((await assertRelation("general"))[0].matched.length, 1);
    // 同一段原话里逐字写着两个表现，各算一处（第七十四轮，与经方方证核对「一句含两个特征症算两处」同口径）。
    modelPicks([pair("鼻鸣", "鼻鸣，汗出"), pair("汗出")]);
    assert.equal((await assertRelation("direct"))[0].matched.length, 2);
    // 原话只是改写、字面不含该表现时，重叠的原话仍只算一次。
    modelPicks([pair("鼻鸣", "鼻鸣，汗出"), pair("恶风", "鼻鸣，汗出")]);
    assert.equal((await assertRelation("general"))[0].matched.length, 1);
    response = (n) => JSON.stringify({ entries: [{ n: n + 100, rel: "direct", matched: [pair("鼻鸣"), pair("汗出")], conflicts: [] }] });
    assert.deepEqual(await assertRelation(undefined), []);
    modelPicks([pair("鼻鸣"), pair("汗出")], [], "off");
    assert.deepEqual(await assertRelation(undefined), []);

    const beforeHints = bodies.length;
    const hintState = fixture("感冒", classical, "发热，头痛，鼻鸣，汗出；否认口渴。");
    const hint = await picker.recallLineageQuestionHints(hintState);
    assert.match(hint, /恶风/u);
    assert.doesNotMatch(hint, /口渴|鼻鸣|汗出|头痛|发热/u);
    assert.ok(buildQuestionPrompt(hintState, [], {}, hint).includes(hint));
    assert.ok(!buildQuestionPrompt({ ...hintState, questionRounds: 1 }, [], {}, hint).includes(hint));
    assert.equal(bodies.length, beforeHints, "M02 只读本地资料");

    const signedPrior = {
      stage: "diagnose", lineageAdaptation: { lineageCode: classical, applicable: "partial" },
      overview: { recommendedFormulaNames: ["桂枝汤"], recommendedFormulaDirection: "《伤寒论》桂枝汤加减" },
    };
    const advice = await picker.lineageFormulaAdviceForCase(state, signedPrior);
    assert.deepEqual(advice.map(({ position }) => position.quote), ["已见之加减", "无条件之加减", "煎服资料", "禁忌资料"]);
    const adviceBlock = formatLineageFormulaAdvice(advice, "经方");
    assert.match(adviceBlock, /【所选流派对本方的加减与宜忌（原著）】/u);
    assert.ok(buildPrescribePrompt(state, { lineageFormulaAdvice: adviceBlock }).includes(adviceBlock));
    assert.deepEqual(await picker.lineageFormulaAdviceForCase({ ...state, tcmLineagePreference: warm }, signedPrior), []);
    assert.deepEqual(await picker.lineageFormulaAdviceForCase(state, {
      ...signedPrior, overview: { ...signedPrior.overview, recommendedFormulaDirection: "《温病条辨》桂枝汤加减" },
    }), [], "同名异书不借用");
    assert.deepEqual(await picker.lineageFormulaAdviceForCase(state, {
      ...signedPrior, lineageAdaptation: { ...signedPrior.lineageAdaptation, applicable: "not-applicable" },
    }), []);

    resetSmallTaskMemoForTests();
    const beforeMemo = bodies.length;
    modelPicks([pair("鼻鸣"), pair("汗出")]);
    const [first, second] = await Promise.all([choose(), choose()]);
    assert.deepEqual(first, second);
    assert.equal(bodies.length, beforeMemo + 2);
    assert.deepEqual(await choose(), first);
    assert.equal(bodies.length, beforeMemo + 2);
    await choose({ ...state, tcmLineagePreference: warm });
    assert.equal(bodies.length, beforeMemo + 4, "换流派");
    const library = await loadLineageEntryFile(classical);
    library.version = "2222222222222222";
    await choose();
    assert.equal(bodies.length, beforeMemo + 6, "库版本进入两步请求的缓存键");

    resetSmallTaskMemoForTests();
    process.env.CDSS_MODEL_CALL_MEMO = "true";
    response = () => "{非法";
    const beforeRetry = bodies.length;
    assert.deepEqual(await runWithModelCallMemo({}, () => choose()), []);
    modelPicks([pair("鼻鸣"), pair("汗出")]);
    assert.equal((await runWithModelCallMemo({}, () => choose()))[0]?.relation, "direct");
    assert.equal(bodies.length, beforeRetry + 3, "第二步非法 JSON 不进两层记忆，第一步成功结果可复用");
    process.env.CDSS_MODEL_CALL_MEMO = "false";

    const waitForAbort = (_input, signal) => new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      const timer = setTimeout(() => reject(new Error("超过测试等待上限")), 3000);
      signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
    });
    resetSmallTaskMemoForTests();
    process.env.CDSS_LINEAGE_ENTRY_PICK_TIMEOUT_MS = "1500";
    indexResponse = waitForAbort;
    assert.equal((await choose())[0]?.relation, "direct", "索引超时仍核对字面候选");
    indexResponse = () => '{"picks":[1]}';

    resetSmallTaskMemoForTests();
    response = waitForAbort;
    const start = performance.now();
    assert.deepEqual(await choose(), []);
    assert.ok(performance.now() - start < 2300, "总时限返回旧路径");
    // 下一次同键调用在在途取消收尾后恢复。机器负载高时收尾要多等几拍（一次 setImmediate 在负载 40 的机器上不够，
    // 2026-12-05 实测偶发失败），所以最多等 1 秒；超时结果若被缓存，等多久都不会变成 direct。
    modelPicks([pair("鼻鸣"), pair("汗出")]);
    let recovered;
    for (let attempt = 0; attempt < 20 && recovered !== "direct"; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, attempt ? 50 : 0));
      recovered = (await choose())[0]?.relation;
    }
    assert.equal(recovered, "direct", "超时不缓存");
  } finally {
    process.chdir(origin);
    rmSync(temporary, { recursive: true, force: true });
    globalThis.fetch = savedFetch;
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

// 排名只用于检索，不给候选下结论。反向论断、待复读和跨标点的字对不得使某行入选。
if (!probePath) test("G7 流派索引按分片核对提名，不漏计尾部和无证据", async () => {
  const { buildLineageSearch, emptyStats, measureLineageRecall, reviewNominations } = await import("./quality/g7-lineage-recall.mjs");
  const entry = (sign,extra={}) => ({
    name:"一",entries:[{diseases:[],patterns:[],positions:[{part:"识证",role:"一般",when:[],signs:[sign],...extra}]}],
  });
  const rows = [entry("春雨"),entry("春雨"),entry("蓝天"),entry("春雨",{role:"相反"}),entry("春雨",{needsReread:true})];
  const rank = buildLineageSearch(rows,[["青天","蓝天"]]);
  assert.deepEqual(rank("春，雨"),[]);
  assert.deepEqual(rank("春雨春雨"),[0,1]);
  assert.deepEqual(rank("青天"),[2]);
  assert.deepEqual(rank("春雨，蓝天"),[2,0,1]);
  const additional = {...rows[0],positions:entry("明月").entries[0].positions};
  assert.deepEqual(buildLineageSearch([additional])("春雨"),[]);
  assert.deepEqual(buildLineageSearch([additional])("明月"),[0]);
  const stats = emptyStats();
  reviewNominations(stats,6,[0,1,2,3,4],[5,5,1,6],2,1000);
  reviewNominations(stats,6,[3,2],[4],4,1000);
  reviewNominations(stats,6,[3,2],[],4,1000);
  assert.deepEqual(stats.thresholds[0],{limit:4,retained:2,all:1,first:1,offered:8});
  assert.deepEqual(stats.thresholds[1],{limit:8,retained:3,all:2,first:2,offered:9});
  assert.equal(stats.nominations,3);
  for (const picks of [null,[true],[0],[7]]) reviewNominations(stats,6,[0],picks,6,700);
  reviewNominations(stats,6,[],[],4,null);
  assert.equal(stats.unobserved,5);
  assert.equal(stats.tokens,3000);
  assert.throws(()=>reviewNominations(stats,6,[1,1],[1],4,700),/invalid_rank/);
  const temp=mkdtempSync(path.join(process.env.TMPDIR || "/tmp","cdss-lineage-"));
  try {
    const group=path.join(temp,"trace");
    mkdirSync(group);
    const file=await loadLineageEntryFile(classical);
    const {shards}=picker.lineagePickInternalsForTests.formulaIndex(file);
    assert.ok(shards.length);
    const data=fixture("发热2天",classical,"头痛，鼻鸣，汗出，恶风，胸闷。");
    const save=(file,object)=>writeFileSync(file,JSON.stringify(object));
    save(path.join(temp,"sample.r1.json"),{key:"sample",run:1,input:data,
      measurement:{traceRequests:shards.map((_,i)=>({id:String(i),stage:"diagnose"}))}});
    const trace = (shard,overrides={})=>({key:"sample",run:1,stage:"diagnose",sys:shard.system.slice(0,160),content:'{"picks":[1]}',status:200,usage:{prompt_tokens:1000},...overrides});
    for(const [i,shard] of shards.entries()) save(path.join(group,i+".json"),trace(shard));
    const report=await measureLineageRecall([temp]);
    assert.equal(report.complete,true);
    assert.equal(report.nominations,shards.length);
    assert.equal(report.cases,1);
    assert.equal(JSON.stringify(report).includes("鼻鸣"),false);
    await assert.rejects(measureLineageRecall([temp,temp]),/invalid_group/);
    const first=path.join(group,"0.json");
    save(first,trace(shards[0],{status:500}));
    assert.equal((await measureLineageRecall([temp])).complete,false);
    save(first,trace(shards[0],{stage:"question"}));
    await assert.rejects(measureLineageRecall([temp]),/unmatched_trace/);
    save(first,trace(shards[0],{replay:true}));
    await assert.rejects(measureLineageRecall([temp]),/invalid_trace/);
    save(first,trace(shards[0],{sys:shards[0].system.slice(0,120)+"?"}));
    await assert.rejects(measureLineageRecall([temp]),/unmatched_shard/);
  } finally { rmSync(temp,{recursive:true,force:true}); }
});

if (probePath) {
  const { normalizeCaseStateInput } = await jiti.import("../src/lib/diagnosis-types.ts");
  const { sanitizeCaseStateForModel, withSafetyGate } = await jiti.import("../src/lib/diagnosis-safety.ts");
  const { retrieveTcmFormulaIndicationCandidates } = await jiti.import("../src/lib/tcm-formula-indications.ts");
  const cases = JSON.parse(readFileSync(probePath, "utf8"));
  for (const item of cases) {
    const normalized = normalizeCaseStateInput({ ...item.caseState, tcmLineagePreference: item.lineage });
    if (!normalized) throw new Error(`病例格式无效：${item.key}`);
    const state = sanitizeCaseStateForModel(withSafetyGate(normalized));
    let index = [];
    const picks = await picker.pickLineageEntriesForCase(state, {
      formulaNames: retrieveTcmFormulaIndicationCandidates(state).map(({ name }) => name), textbookDiseases: [],
      onIndexResult: (entries) => { index = entries.map(({ title, formulas }) => ({ title, formulas: formulas.map(({ name, book }) => ({ name, book })) })); },
    });
    console.log(JSON.stringify({
      病例: item.key, 流派: item.lineage, 索引所选: index,
      核对结果: picks.map(({ entry, relation }) => ({ 标题: entry.title, 关系: { direct: "本例相符", general: "依据不足", mismatch: "表现相反" }[relation] })),
    }));
  }
}
