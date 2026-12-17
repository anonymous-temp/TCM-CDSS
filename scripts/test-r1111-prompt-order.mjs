// 第一一一轮 A1：提示词「固定内容前置、病例内容后置」（DeepSeek 按前缀缓存，命中 0.04 元/百万、未命中 2 元/百万）。
//
// 实测结论：小任务把长清单挪到病历之前会改变模型的判断，不能为缓存调序。正式机测量容器、真实模型、同一批 154 份病例、
// 新旧顺序各抽两次（同顺序两次之间几乎不变）：
//   1 经方方证选择：给出候选的病例 56→22，30 份稳定地从「有候选」变成「无候选」（甲方 12/16 起 94% 选经方）。
//   2 教材病名选择：8 份稳定改了首选病名（喉痹→感冒 2、厌食→积滞 2、咳嗽→感冒、高热→感冒、腹痛→泄泻、痹证→腰痛）。
//   3 红旗判别项：留出集「怀疑感染」前提项 5/5 漏读（原顺序 0/5）。
//   5 术语闭集映射（全表只放一份）：结构改动，未单独实测，随上面一并撤回。
// 这几处都保持原顺序，这里钉住，防止以后再为缓存调序。只保留第 4 项：M03/M04 主提示词公共前缀的分界（最终字符串逐字节不变）。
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

// ───────────── 1 经方方证选择（实测调序后候选 56→22，保持原顺序） ─────────────
const jingfang = await load("jingfang-pattern-pick.server");
check("1.1", "经方方证选择保持原顺序：病例（patient、record）在前、方证清单在后", () => {
  for (const state of [caseA(), caseB()]) {
    const messages = jingfang.buildJingfangPickMessages(state, "主诉：" + state.chiefComplaint);
    assert.deepEqual(Object.keys(JSON.parse(messages.at(-1).content)), ["patient", "record", "patterns"]);
  }
});

// ───────────── 2 教材病名选择（实测调序后 8/154 首选病名稳定改变，保持原顺序） ─────────────
const pick = await load("textbook-disease-pick.server");
const plainState = (complaint, history, age = 41) => ({ patient: { sex: "男", age }, chiefComplaint: complaint, symptoms: { presentHistory: history }, conversation: [] });
check("2.1", "教材病名选择保持原顺序：病例在前、病名清单与西医对照在后", () => {
  for (const state of [plainState("胃脘胀痛两月", "胃脘胀痛，嗳气反酸。", 41), plainState("咽痛咳嗽三天", "咽痛，咳嗽，发热。", 58)]) {
    const request = pick.buildTextbookDiseasePickRequest(state);
    const keys = Object.keys(JSON.parse(request.messages[1].content));
    assert.deepEqual(keys.slice(0, 4), ["patient", "record", "textbookDiseaseNames", "westernEquivalents"]);
  }
});

// ───────────── 3 红旗判别项核对（安全层：实测调序漏读，保持原顺序） ─────────────
const redflag = await load("redflag-discriminator-screen.server");
const rfFixture = JSON.parse(readFileSync(new URL("./fixtures/redflag-discriminator-screen-set.json", import.meta.url), "utf8")).sets;
check("3.1", "红旗判别项保持原顺序（病例在前、清单在后），不按缓存调序：实测调序后留出集「怀疑感染」前提项 5 次全漏（原顺序 0/5）", () => {
  // 第一一一轮实测（正式机测量容器，真实 deepseek-flash＋qwen3.8-flash，合成夹具 heldOut×5）：清单挪到病历之前后，
  // held-elderly-mottled 的 ctx-infection-suspected 5/5 漏读（原顺序 0/5），其余判定相同、对照零误报。这是安全层，
  // 省下的只是约 4k 字的未命中计费，不值得；这条断言防止以后再为缓存把清单挪到前面。
  for (const patient of [{ ageMonths: 480 }, { ageMonths: 348, pregnant: true }, { ageMonths: 8 }, {}]) {
    const request = redflag.buildRedflagDiscriminatorRequest("主诉：发热2天\n现病史：体温39.2℃。", patient);
    const keys = Object.keys(JSON.parse(request.messages[1].content));
    assert.deepEqual(keys, ["patient", "record", "checklist"], JSON.stringify(patient));
  }
});
check("3.2", "红旗判别项：35 条合成输入的请求逐字节等于改动前钉住的 sha256（清单内容、分桶、措辞、键序一字未动）", () => {
  const inputs = [...rfFixture.development, ...rfFixture.heldOut, ...rfFixture.controls,
    { record: "过敏史：对鸡蛋过敏。", ageMonths: 348, pregnant: true },
    { record: "过敏史：否认鸡蛋过敏。" },
  ];
  const requests = inputs.map(({ record, ageMonths, pregnant }) => redflag.buildRedflagDiscriminatorRequest(record, { ageMonths, pregnant }));
  // 与 scripts/test-rebuild-g7-discriminator.mjs 钉住的哈希同一个：5ba2b781 的原始构造器，35 条合成输入。
  assert.equal(sha(JSON.stringify(requests.map((request) => ({ messages: request.messages, concepts: request.concepts })))), "1b4584bba1353befd77f2ff4d2cd49f5ebb12d5e875e97d9d90a3c38878af692");
  assert.equal(requests.length, 35);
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

// ───────────── 5 术语闭集映射（结构改动未单独实测，随 1–3 一并撤回） ─────────────
const terminology = await load("m03-terminology-prompt");
const semantic = await load("controlled-semantic-normalization");
const { MEDICINE_CLINICAL_CONCEPTS } = await load("medicine-clinical-concepts");
const medicineTable = MEDICINE_CLINICAL_CONCEPTS.map(({ key, axis }, index) => ({
  id: "MED-CONCEPT-" + String(index + 1).padStart(3, "0"), canonical: key, aliases: [], metadata: { axis },
}));
const medicineTarget = (key, input) => ({ key, namespace: "medicine_clinical_concept", fieldPath: "demo." + key, input,
  candidates: semantic.prefilterControlledSemanticCandidates(input, medicineTable, medicineTable.length) });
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
check("5.1", "术语闭集映射保持原写法：两个中成药概念目标照旧各自列出全部候选", () => {
  const targets = [medicineTarget("primary", "感冒发热头痛"), medicineTarget("narrative", "咳嗽咽痛")];
  assert.equal(terminology.semanticPrompt(targets), formerSemanticPrompt(targets));
});

let failed = 0;
for (const { id, title, run } of checks) {
  try { await run(); console.log("通过 " + id + " " + title); } catch (error) { failed++; console.error("失败 " + id + " " + title + "\n  " + (error?.stack || error)); }
}
if (failed) { console.error(failed + " 项失败"); process.exit(1); }
console.log("第一一一轮 A1 提示词顺序：" + checks.length + " 项全部通过");
