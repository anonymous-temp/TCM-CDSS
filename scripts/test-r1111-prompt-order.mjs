// 第一一一轮 A1：提示词「固定内容前置、病例内容后置」。只改顺序（与固定内容挪到病例之前），模型收到的信息逐字不变。
//
// DeepSeek 按前缀自动缓存（命中 0.04 元/百万，未命中 2 元/百万）。此前五处把病例写在大段固定清单之前，固定清单每次都按未命中付费：
//   1 经方方证选择（方证清单 ~9k 字）  2 教材病名选择（病名清单+西医对照；system 里还按细分候选数动态插一句）
//   3 红旗判别项核对（清单 ~5.9k 字，安全层，只许调顺序）  4 M03 固定规范里织进了随流派变化的括号示例；M04 的静态结构说明写在后缀里
//   5 术语闭集映射：中成药临床概念全表被主结论、病历原文两个目标各塞一遍
// 断言口径：(a) 两份不同病例的固定前缀逐字相同且覆盖整段固定清单；(b) 同一病例里所有内容片段都还在（用改动前的原样重建，逐字比对）。
// 不发任何模型调用。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createJiti } from "jiti";

globalThis.fetch = async () => { throw new Error("unexpected network request"); };
const root = process.cwd();
const jiti = createJiti(import.meta.url, { fsCache: false, alias: {
  "@": resolve(root, "src"), "server-only": resolve(root, "node_modules/next/dist/compiled/server-only/empty.js"),
} });
const load = (name) => jiti.import(resolve(root, "src/lib", name + ".ts"));
const sha = (text) => createHash("sha256").update(text).digest("hex");
const commonPrefixLength = (a, b) => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i; };
const checks = [];
const check = (id, title, run) => checks.push({ id, title, run });

const { createInitialCaseState } = await load("diagnosis-types");
const makeState = (overrides) => {
  const state = createInitialCaseState();
  Object.assign(state, overrides);
  state.patient = { ...state.patient, ...overrides.patient };
  return state;
};
// 两份差异很大的病例：年龄、性别、主诉、病史、舌脉、流派都不同。
const caseA = () => makeState({
  chiefComplaint: "反复胃脘胀痛两月", patient: { age: 41, sex: "男" },
  symptoms: { presentHistory: "胃脘胀痛，嗳气反酸，饭后加重，纳差。" }, tongue: "舌淡红，苔薄白", pulse: "脉弦",
});
const caseB = () => makeState({
  chiefComplaint: "咳嗽咳痰五天，伴咽痛发热", patient: { age: 47, sex: "男" },
  symptoms: { presentHistory: "咳嗽痰黄，咽痛，发热，口渴。" }, tongue: "舌红，苔黄", pulse: "脉浮数", tcmLineagePreference: "spleen-stomach",
});

// ───────────── 1 经方方证选择 ─────────────
const jing = await load("jingfang-pattern-pick.server");
const jingPatterns = await load("jingfang-patterns");
check("1.1", "经方方证选择：清单在前、病例在后；两份病例的 user 固定前缀逐字相同且覆盖整段清单", () => {
  const messagesOf = (state) => jing.buildJingfangPickMessages(state, jing.jingfangRecordText(state));
  const [a, b] = [messagesOf(caseA()), messagesOf(caseB())];
  assert.equal(a[0].content, b[0].content, "system 跨病例逐字相同");
  const closed = jingPatterns.jingfangClosedSetForPick();
  const patterns = closed.map((item) => {
    const pattern = jingPatterns.jingfangPatternByName(item.pattern);
    return { pattern: item.pattern, ...(pattern?.minQuotes === 1 ? { note: "单症" } : {}), symptoms: item.symptoms };
  });
  const prefix = `{"patterns":${JSON.stringify(patterns)},"patient":`;
  assert.ok(prefix.length > 5000, "方证清单应是一大段（约 9k 字）：" + prefix.length);
  assert.ok(a[1].content.startsWith(prefix) && b[1].content.startsWith(prefix), "清单在病例之前");
  assert.ok(commonPrefixLength(a[1].content, b[1].content) >= prefix.length, "两份病例的公共前缀覆盖整段清单");
  console.log("  经方 user 固定前缀字符数：" + prefix.length);
});
check("1.2", "经方方证选择：信息集合不变——按改动前的键序重建，与旧写法逐字相同", () => {
  const state = caseA();
  const record = jing.jingfangRecordText(state);
  const [, user] = jing.buildJingfangPickMessages(state, record);
  const parsed = JSON.parse(user.content);
  assert.deepEqual(Object.keys(parsed), ["patterns", "patient", "record"]);
  assert.equal(parsed.record, record);
  assert.deepEqual(parsed.patient, { sex: "男", age: 41 });
  assert.equal(parsed.patterns.length, jingPatterns.jingfangClosedSetForPick().length);
  parsed.patterns.forEach((row, index) => {
    const source = jingPatterns.jingfangClosedSetForPick()[index];
    assert.equal(row.pattern, source.pattern);
    assert.deepEqual(row.symptoms, source.symptoms, "清单每一行的症状逐项都在");
  });
  const former = JSON.stringify({ patient: parsed.patient, record: parsed.record, patterns: parsed.patterns }); // 改动前的写法
  assert.equal(JSON.stringify({ patient: parsed.patient, record, patterns: parsed.patterns }), former);
  assert.equal(former.length, user.content.length, "只是键序不同，长度一字不差");
  assert.equal([...former].sort().join(""), [...user.content].sort().join(""), "字符多重集相同");
});
check("1.3", "经方证据核对（第二步）：user 里只有证据对，没有静态清单，system 固定——无需调序", () => {
  const first = jing.buildJingfangEvidenceCheckMessages([{ quote: "胃脘胀痛", symptom: "心下痞" }]);
  const second = jing.buildJingfangEvidenceCheckMessages([{ quote: "咽痛", symptom: "咽痛" }, { quote: "发热", symptom: "发热" }]);
  assert.equal(first[0].content, second[0].content);
  assert.deepEqual(Object.keys(JSON.parse(first[1].content)), ["pairs"]);
});

// ───────────── 2 教材病名选择 ─────────────
const pick = await load("textbook-disease-pick.server");
const refinementState = () => ({
  patient: { sex: "男", age: 60 }, chiefComplaint: "反复咳痰", pastHistory: "已诊断COPD。", symptoms: { presentHistory: "近来咳痰，活动后气促。" }, conversation: [],
});
const plainState = (complaint, history, age = 41) => ({ patient: { sex: "男", age }, chiefComplaint: complaint, symptoms: { presentHistory: history }, conversation: [] });
check("2.1", "教材病名选择：清单与西医对照在前、病例在后；同桶两份病例的 user 固定前缀逐字相同且覆盖整段清单", () => {
  const a = pick.buildTextbookDiseasePickRequest(plainState("胃脘胀痛两月", "胃脘胀痛，嗳气反酸。", 41));
  const b = pick.buildTextbookDiseasePickRequest(plainState("咽痛咳嗽三天", "咽痛，咳嗽，发热。", 58));
  assert.deepEqual([...a.allowed], [...b.allowed], "两例同属一个性别/年龄桶");
  const parsedA = JSON.parse(a.messages[1].content);
  const prefix = `{"textbookDiseaseNames":${JSON.stringify(parsedA.textbookDiseaseNames)},"westernEquivalents":${JSON.stringify(parsedA.westernEquivalents)},"patient":`;
  assert.ok(prefix.length > 3000, "病名清单应是一大段：" + prefix.length);
  assert.ok(a.messages[1].content.startsWith(prefix) && b.messages[1].content.startsWith(prefix));
  assert.ok(commonPrefixLength(a.messages[1].content, b.messages[1].content) >= prefix.length);
  assert.equal(a.messages[0].content, b.messages[0].content, "system 跨病例逐字相同");
  console.log("  教材选病 user 固定前缀字符数：" + prefix.length);
});
check("2.2", "教材病名选择：信息集合不变——键序还原后与旧写法逐字相同；字段内容都在", () => {
  const request = pick.buildTextbookDiseasePickRequest(plainState("胃脘胀痛两月", "胃脘胀痛，嗳气反酸。", 41));
  const parsed = JSON.parse(request.messages[1].content);
  assert.deepEqual(Object.keys(parsed), ["textbookDiseaseNames", "westernEquivalents", "patient", "record"]);
  assert.deepEqual(parsed.patient, { sex: "男", age: 41 });
  assert.match(parsed.record, /^主诉：胃脘胀痛两月\n现病史：胃脘胀痛，嗳气反酸。/u);
  assert.deepEqual(new Set(parsed.textbookDiseaseNames), request.allowed);
  const former = JSON.stringify({ patient: parsed.patient, record: parsed.record, textbookDiseaseNames: parsed.textbookDiseaseNames, westernEquivalents: parsed.westernEquivalents });
  assert.equal(former.length, request.messages[1].content.length);
  assert.equal([...former].sort().join(""), [...request.messages[1].content].sort().join(""));
});
check("2.3", "教材病名选择：system 不再随细分候选数变化；那句话改写在 user 里，与细分候选同时出现", () => {
  const sentence = "有已印证的细分候选时，按其原病历短引文与本次就诊原因比较同部位的相近病。";
  const withRefinement = pick.buildTextbookDiseasePickRequest(refinementState());
  const without = pick.buildTextbookDiseasePickRequest({ ...refinementState(), pastHistory: "否认COPD。" });
  const parsedWith = JSON.parse(withRefinement.messages[1].content);
  assert.ok(parsedWith.supportedRefinements?.length > 0, "本例应命中细分候选（COPD→肺胀）");
  assert.equal(withRefinement.messages[0].content, without.messages[0].content, "system 与是否有细分候选无关");
  assert.ok(!withRefinement.messages[0].content.includes("细分候选"), "system 里不再含这句话");
  assert.equal(parsedWith.supportedRefinementsRule, sentence, "这句话逐字写在 user 里");
  assert.deepEqual(Object.keys(parsedWith).slice(-2), ["supportedRefinements", "supportedRefinementsRule"], "细分候选及其规则在最后");
  const parsedWithout = JSON.parse(without.messages[1].content);
  assert.equal(parsedWithout.supportedRefinements, undefined);
  assert.equal(parsedWithout.supportedRefinementsRule, undefined, "没有细分候选时不带这句话（与改动前 system 不含该句一致）");
  // 改动前的 system = 固定行 + 该句（插在最后一行「只输出 JSON」之前）：从现 system 还原，逐字相同。
  const lines = withRefinement.messages[0].content.split("\n");
  const former = [...lines.slice(0, -1), sentence, lines.at(-1)].join("\n");
  assert.ok(former.indexOf(sentence) < former.indexOf("只输出 JSON"));
  assert.equal(former.split("\n").length, lines.length + 1);
});

// ───────────── 3 红旗判别项核对（安全层：只许调顺序） ─────────────
const redflag = await load("redflag-discriminator-screen.server");
const rfFixture = JSON.parse(readFileSync(new URL("./fixtures/redflag-discriminator-screen-set.json", import.meta.url), "utf8")).sets;
check("3.1", "红旗判别项：清单在前、病例在后；同一年龄/孕期桶内两份病例的 user 固定前缀逐字相同且覆盖整段清单", () => {
  const adultA = redflag.buildRedflagDiscriminatorRequest("主诉：发热2天\n现病史：体温39.2℃，咳嗽，咽痛。", { ageMonths: 480 });
  const adultB = redflag.buildRedflagDiscriminatorRequest("主诉：腹痛1天\n现病史：脐周阵痛，伴呕吐2次，无发热。", { ageMonths: 360 });
  assert.deepEqual(adultA.concepts, adultB.concepts, "同一桶清单相同");
  const parsed = JSON.parse(adultA.messages[1].content);
  assert.ok(parsed.checklist.length > 10);
  const prefix = `{"checklist":${JSON.stringify(parsed.checklist)},"patient":`;
  assert.ok(prefix.length > 4000, "清单应是一大段（约 5.9k 字）：" + prefix.length);
  assert.ok(adultA.messages[1].content.startsWith(prefix) && adultB.messages[1].content.startsWith(prefix));
  assert.ok(commonPrefixLength(adultA.messages[1].content, adultB.messages[1].content) >= prefix.length);
  assert.equal(adultA.messages[0].content, adultB.messages[0].content);
  // 孕期、婴儿是另外的桶：各自清单在前，病例在后。
  for (const patient of [{ ageMonths: 348, pregnant: true }, { ageMonths: 8 }, {}]) {
    const request = redflag.buildRedflagDiscriminatorRequest("主诉：发热2天\n现病史：体温39.2℃。", patient);
    const keys = Object.keys(JSON.parse(request.messages[1].content));
    assert.deepEqual(keys, ["checklist", "patient", "record"], JSON.stringify(patient));
  }
  console.log("  红旗核对 user 固定前缀字符数：" + prefix.length);
});
check("3.2", "红旗判别项：35 条合成输入的请求按旧键序还原后，逐字节等于改动前钉住的 sha256（清单内容、分桶、措辞一字未动）", () => {
  const inputs = [...rfFixture.development, ...rfFixture.heldOut, ...rfFixture.controls,
    { record: "过敏史：对鸡蛋过敏。", ageMonths: 348, pregnant: true },
    { record: "过敏史：否认鸡蛋过敏。" },
  ];
  const requests = inputs.map(({ record, ageMonths, pregnant }) => redflag.buildRedflagDiscriminatorRequest(record, { ageMonths, pregnant }));
  const former = requests.map((request) => {
    const { checklist, patient, record } = JSON.parse(request.messages[1].content);
    return { messages: [request.messages[0], { role: "user", content: JSON.stringify({ patient, record, checklist }) }], concepts: request.concepts };
  });
  // 与 scripts/test-rebuild-g7-discriminator.mjs 改动前钉住的哈希同一个：5ba2b781 的原始构造器，35 条合成输入。
  assert.equal(sha(JSON.stringify(former)), "1b4584bba1353befd77f2ff4d2cd49f5ebb12d5e875e97d9d90a3c38878af692");
  assert.equal(former.length, 35);
});
check("3.3", "红旗判别项：判定逻辑不变——按年龄/孕期选清单、解析模型回答、引文门槛，对同一输入的结果与改动前逐项一致", () => {
  // 期望值是改动前（caa80dbe）代码在同一组输入上的输出哈希：33 条合成病例的清单概念 id 与解析结果。
  const results = [];
  let positives = 0;
  for (const item of [...rfFixture.development, ...rfFixture.heldOut, ...rfFixture.controls]) {
    const request = redflag.buildRedflagDiscriminatorRequest(item.record, { ageMonths: item.ageMonths });
    const ids = item.present || item.absent || [];
    const line = item.record.split("\n").at(-1);
    const answer = JSON.stringify({ present: ids.map((id) => ({ id, quote: line.replace(/^现病史：/, "").slice(0, 30), basisQuote: line.replace(/^现病史：/, "").slice(-20) })) });
    const parsed = redflag.parseRedflagDiscriminatorScreen(answer, request.concepts, item.record);
    positives += parsed?.length || 0;
    results.push({ id: item.id, concepts: request.concepts, parsed });
  }
  assert.equal(results.length, 33);
  assert.equal(positives, 29);
  assert.equal(sha(JSON.stringify(results)), "8550d57703fae06184ff329c8129bf190ea6fd8f34efc8cefeb04b1cebf27af1");
});

// ───────────── 4 M03 / M04 固定前缀 ─────────────
const prompts = await load("diagnosis-prompts");
const cache = await load("model-prompt-cache");
const cacheConfig = { provider: "bailian-qwen", model: "qwen3.8-flash" };
const withExplicitCache = (run) => {
  const saved = process.env.CDSS_EXPLICIT_PROMPT_CACHE;
  process.env.CDSS_EXPLICIT_PROMPT_CACHE = "true";
  try { return run(); } finally { if (saved === undefined) delete process.env.CDSS_EXPLICIT_PROMPT_CACHE; else process.env.CDSS_EXPLICIT_PROMPT_CACHE = saved; }
};
/** 取出该提示词登记的公共前缀：显式缓存把它放进 system 的第二块；前缀被判不稳定（或没登记）时不拆，返回 undefined。 */
const publicPrefixOf = (prompt) => withExplicitCache(() => {
  const messages = cache.explicitPromptCacheMessages("SYS", prompt, cacheConfig);
  return Array.isArray(messages[0].content) ? messages[0].content[1].text : undefined;
});
const lineageState = (lineage, complaint) => makeState({
  chiefComplaint: complaint, patient: { age: lineage === "spleen-stomach" ? 67 : 33, sex: lineage === "spleen-stomach" ? "女" : "男" },
  symptoms: { presentHistory: complaint + "，近日加重，纳差乏力。" }, tcmLineagePreference: lineage,
});
const LENS_GENERIC = "（经方看六经归属与方证眼目，温病看卫气营血或三焦层次与津液存亡，丹溪看气血痰郁或阴虚相火，温补看脾肾命门与阴阳互济，扶阳看神色、口渴、舌脉与二便能否说明阳虚）";
check("4.1", "M03：公共前缀对所有病例与流派逐字相同（只截到随流派变化的眼目示例之前），且 m03-diagnose 不被判为前缀不稳定", () => {
  const lineages = ["unrestricted", "classical-formula", "warm-disease", "spleen-stomach", "support-yang"];
  const prompts5 = lineages.map((lineage, index) => prompts.buildDiagnosePrompt(lineageState(lineage, ["胃脘胀痛两月", "咳嗽咳痰五天", "发热恶寒两天", "纳差乏力半年", "畏寒肢冷三月"][index])));
  const prefixes = prompts5.map(publicPrefixOf);
  prefixes.forEach((prefix, index) => assert.ok(typeof prefix === "string" && prefix.length > 9000, "m03-diagnose 应被登记为稳定前缀：" + lineages[index]));
  assert.equal(new Set(prefixes).size, 1, "五个流派/五份病例的前缀逐字相同");
  assert.ok(prefixes[0].endsWith("按该派的辨证眼目看本例"), "前缀恰好截在随流派变化的眼目示例之前");
  assert.ok(!prefixes[0].includes("经方看六经归属") && !prefixes[0].includes("脾胃学派看"), "前缀里没有任何一个流派的示例");
  // 示例（脾胃流派写脾胃示例，其余写通用示例）从后缀开头起，仍在原来的位置。
  prompts5.forEach((prompt, index) => {
    const suffix = prompt.slice(prefixes[index].length);
    assert.ok(suffix.startsWith(lineages[index] === "spleen-stomach" ? "（脾胃学派看" : LENS_GENERIC), lineages[index]);
  });
  console.log("  M03 公共前缀字符数：" + prefixes[0].length);
});
check("4.2", "M03：整段提示词对不限定、脾胃及其他流派都与改动前逐字相同（sha256 为改动前代码的输出）——只挪了前缀/后缀的分界", () => {
  const stateA = makeState({ chiefComplaint: "反复胃脘胀痛两月", patient: { age: 41, sex: "男" }, symptoms: { presentHistory: "胃脘胀痛，嗳气反酸，饭后加重，纳差。" }, tongue: "舌淡红，苔薄白", pulse: "脉弦" });
  const stateB = makeState({ chiefComplaint: "咳嗽咳痰五天", patient: { age: 67, sex: "女" }, symptoms: { presentHistory: "咳嗽痰黄，咽痛，发热。" }, tcmLineagePreference: "spleen-stomach" });
  const stateC = makeState({ chiefComplaint: "咳嗽咳痰五天", patient: { age: 67, sex: "女" }, symptoms: { presentHistory: "咳嗽痰黄，咽痛，发热。" }, tcmLineagePreference: "classical-formula" });
  const built = [stateA, stateB, stateC].map((state) => prompts.buildDiagnosePrompt(state));
  assert.deepEqual(built.map(sha), [
    "1bb7ba621d41c26b0ea4b5f35df86a0edc10bb6d7c34d465626bef1cdd5df382", // 不限定
    "684168ed16ae205b4370de47e4c1aa0ee07404b237d3223bad10ebf4674b2474", // 脾胃（东垣）
    "297f5517e883a0a234970e881c9050348efd1ab72e7fa34c82eed588a8d3940c", // 经方
  ]);
  assert.ok(built[1].includes("（脾胃学派看") && !built[1].includes("经方看六经归属与方证眼目"), "脾胃流派只看到脾胃示例");
  assert.ok(built[0].includes(LENS_GENERIC) && !built[0].includes("脾胃学派看"), "未限定流派只看到通用示例");
});
check("4.3", "M04：静态的 reasoningV2Instruction(prescribe) 在公共前缀里，前缀对所有病例逐字相同；整段提示词与改动前逐字相同", () => {
  const states = [
    makeState({ chiefComplaint: "反复胃脘胀痛两月", patient: { age: 41, sex: "男" }, symptoms: { presentHistory: "胃脘胀痛，嗳气反酸，饭后加重，纳差。" }, tongue: "舌淡红，苔薄白", pulse: "脉弦" }),
    makeState({ chiefComplaint: "咳嗽咳痰五天", patient: { age: 67, sex: "女" }, symptoms: { presentHistory: "咳嗽痰黄，咽痛，发热。" }, tcmLineagePreference: "spleen-stomach" }),
    makeState({ chiefComplaint: "咳嗽咳痰五天", patient: { age: 67, sex: "女" }, symptoms: { presentHistory: "咳嗽痰黄，咽痛，发热。" }, tcmLineagePreference: "classical-formula" }),
  ];
  const built = states.map((state) => prompts.buildPrescribePrompt(state));
  const prefixes = built.map(publicPrefixOf);
  assert.ok(prefixes.every((prefix) => typeof prefix === "string" && prefix.length > 5000));
  assert.equal(new Set(prefixes).size, 1);
  const marker = "## M04最小处方提案（必须输出）";
  assert.ok(prefixes[0].includes(marker), "结构说明在前缀里");
  built.forEach((prompt, index) => assert.ok(!prompt.slice(prefixes[index].length).includes(marker), "不再出现在逐例后缀里"));
  // 改动前后只是前缀/后缀分界挪动，拼接起来的整段不变：三份病例的 sha256 都是改动前代码的输出。
  assert.deepEqual(built.map(sha), [
    "d27478b0fddc4bfa2a26a5d5c62572f5a853fe83a14ae9d6aebe723de4c1f42b",
    "5b05a05fb31aa0db9e6b9f082d2387ec68d34ca1f827f473c2538e070dc76c74",
    "76486a869c3eb147811ceb4abd258c193724ef70a8abf83a8f643d5a7b462941",
  ]);
  console.log("  M04 公共前缀字符数：" + prefixes[0].length);
});

// ───────────── 5 术语闭集映射：概念表只放一份 ─────────────
const terminology = await load("m03-terminology-prompt");
const semantic = await load("controlled-semantic-normalization");
const { MEDICINE_CLINICAL_CONCEPTS } = await load("medicine-clinical-concepts");
const medicineTable = MEDICINE_CLINICAL_CONCEPTS.map(({ key, axis }, index) => ({
  id: "MED-CONCEPT-" + String(index + 1).padStart(3, "0"), canonical: key, aliases: [], metadata: { axis },
}));
const medicineTarget = (key, input, candidates = semantic.prefilterControlledSemanticCandidates(input, medicineTable, medicineTable.length)) =>
  ({ key, namespace: "medicine_clinical_concept", fieldPath: "demo." + key, input, candidates });
const syndromeTarget = { key: "m1", namespace: "tcm_syndrome", fieldPath: "demo.m1", input: "痰热蒙扰心神", candidates: [
  { id: "S1", canonical: "痰热扰心", aliases: ["痰火扰神"] }, { id: "S2", canonical: "热扰心神", aliases: [] },
] };
/** 改动前的 semanticPrompt（逐字复制 caa80dbe）：每个目标自带全部候选。 */
const formerSemanticPrompt = (targets) => [
  "你是受控临床术语闭集映射器，不负责诊断，不得生成候选集外的术语。",
  "逐项判断 input 是否与候选中的某一项语义等价；只有同义/规范名差异时才能选择，相关但不等价必须弃权。",
  "candidateId 只能复制对应 candidates 中的 id；无法确定时必须为 null。confidence 为 0 到 1。",
  "只输出一个 JSON：{\"decisions\":[{\"key\":\"m1\",\"candidateId\":\"候选ID或null\",\"confidence\":0.0}]}，不要解释。",
  JSON.stringify(targets.map(({ key, namespace, input, candidates }) => ({
    key, namespace, input,
    candidates: candidates.map(({ id, canonical, aliases, metadata }) => ({ id, canonical, aliases: aliases.slice(0, 8), ...(metadata ? { metadata } : {}) })),
  }))),
].join("\n");
check("5.1", "术语闭集：全表只写一份，放在目标 JSON 之前；两个中成药概念目标改为引用，写明引用方式", () => {
  const targets = [syndromeTarget, medicineTarget("m2", "胃癌术后化疗期间的恶心呕吐"), medicineTarget("m3", "心窝子疼")];
  const prompt = terminology.semanticPrompt(targets);
  const lines = prompt.split("\n");
  assert.equal(lines.length, 7, "四行指令 + 引用说明 + 共享表 + 目标");
  assert.match(lines[4], /^共享候选表 medicine_clinical_concept_table.*candidatesRef.*candidateId 同样只能复制这张表里的 id/u);
  const shared = JSON.parse(lines[5]).medicine_clinical_concept_table;
  assert.equal(shared.length, medicineTable.length);
  for (const row of medicineTable) assert.equal(prompt.split(`"canonical":${JSON.stringify(row.canonical)}`).length - 1, 1, "概念「" + row.canonical + "」整篇只出现一次");
  const rows = JSON.parse(lines[6]);
  assert.deepEqual(rows.map((row) => row.key), ["m1", "m2", "m3"]);
  assert.deepEqual(rows[1], { key: "m2", namespace: "medicine_clinical_concept", input: "胃癌术后化疗期间的恶心呕吐", candidatesRef: "medicine_clinical_concept_table" });
  assert.equal(rows[2].candidatesRef, "medicine_clinical_concept_table");
  assert.ok(prompt.length < formerSemanticPrompt(targets).length - medicineTable.length * 20, "比改动前短一份表");
  // 表在目标 JSON 之前、指令之后：从最后一行（目标 JSON）前面的全部内容是固定前缀。
  const other = terminology.semanticPrompt([syndromeTarget, medicineTarget("m2", "完全不同的另一条输入：眩晕耳鸣"), medicineTarget("m3", "口干口苦")]);
  assert.ok(commonPrefixLength(prompt, other) >= lines.slice(0, 6).join("\n").length, "不同病例的提示词，表之前的部分逐字相同");
  console.log("  术语闭集 固定前缀字符数：" + lines.slice(0, 6).join("\n").length);
});
check("5.2", "术语闭集：每个目标原来能选的集合不变；共享表条目逐项等于旧写法里的候选；入参不被改动", () => {
  const targets = [medicineTarget("m1", "胃癌术后化疗期间的恶心呕吐"), medicineTarget("m2", "心窝子疼")];
  const before = JSON.stringify(targets);
  const prompt = terminology.semanticPrompt(targets);
  assert.equal(JSON.stringify(targets), before, "不改入参（服务端 validatedClosedSetDecision 仍按原 candidates 受理）");
  const [, table] = prompt.split("\n").slice(4, 6);
  const shared = JSON.parse(table).medicine_clinical_concept_table;
  const sortedFormer = [...JSON.parse(formerSemanticPrompt([targets[0]]).split("\n").at(-1))[0].candidates].sort((a, b) => (a.id < b.id ? -1 : 1));
  assert.deepEqual(shared, sortedFormer, "共享表逐项（id、名称、别名、axis）等于旧写法里该目标的候选");
  for (const target of targets) assert.deepEqual(new Set(target.candidates.map((row) => row.id)), new Set(shared.map((row) => row.id)), "两个目标原来能选的 id 集合都等于共享表");
  // 两个目标候选的预筛排列顺序不同，但集合相同——共享表按 id 排序，与排列顺序无关。
  assert.notDeepEqual(targets[0].candidates.map((row) => row.id), targets[1].candidates.map((row) => row.id));
});
check("5.3", "术语闭集：没有两个同候选集的中成药概念目标时，提示词与改动前逐字相同；有时只改同集合的目标，其余照旧逐项列出", () => {
  const sub = medicineTarget("m2", "心窝子疼", medicineTable.slice(0, 10));
  const lone = medicineTarget("m1", "胃痛");
  for (const targets of [[], [syndromeTarget], [syndromeTarget, sub], [syndromeTarget, lone], [lone, sub]]) assert.equal(terminology.semanticPrompt(targets), formerSemanticPrompt(targets));
  // 混合：两个全表目标 + 一个子集目标：全表目标改为引用，子集目标保持逐项列出。
  const mixed = terminology.semanticPrompt([medicineTarget("m1", "胃痛"), sub, medicineTarget("m3", "咳嗽")]);
  const rows = JSON.parse(mixed.split("\n").at(-1));
  assert.equal(rows[0].candidatesRef, "medicine_clinical_concept_table");
  assert.equal(rows[2].candidatesRef, "medicine_clinical_concept_table");
  assert.equal(rows[1].candidates.length, 10);
  assert.equal(rows[1].candidatesRef, undefined);
});

check("5.4", "术语闭集：共享表里的别名、metadata 与旧写法逐项相同（别名只取前 8 个，metadata 原样保留）", () => {
  const aliases = Array.from({ length: 10 }, (_, i) => "别名" + i);
  const synthetic = [
    { id: "X-2", canonical: "乙", aliases, metadata: { axis: "symptom" } },
    { id: "X-1", canonical: "甲", aliases: [] },
  ];
  const targets = ["输入一", "输入二"].map((input, index) => ({ key: "m" + (index + 1), namespace: "medicine_clinical_concept", fieldPath: "demo", input, candidates: index ? [...synthetic].reverse() : synthetic }));
  const lines = terminology.semanticPrompt(targets).split("\n");
  assert.deepEqual(JSON.parse(lines[5]).medicine_clinical_concept_table, [
    { id: "X-1", canonical: "甲", aliases: [] },
    { id: "X-2", canonical: "乙", aliases: aliases.slice(0, 8), metadata: { axis: "symptom" } },
  ]);
  assert.equal(JSON.parse(lines[6]).every((row) => row.candidatesRef === "medicine_clinical_concept_table" && row.candidates === undefined), true);
});

let failed = 0;
for (const { id, title, run } of checks) {
  try { await run(); console.log("通过 " + id + " " + title); } catch (error) { failed++; console.error("失败 " + id + " " + title + "\n  " + (error?.stack || error)); }
}
if (failed) { console.error(failed + " 项失败"); process.exit(1); }
console.log("第一一一轮 A1 提示词顺序：" + checks.length + " 项全部通过");
