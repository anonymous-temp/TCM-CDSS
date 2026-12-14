// 重做 G7（2026-12-13）：辨证两半开跑前的知识检索——哪些调用可以不发、哪些可以同乘一次（src/lib/m03-knowledge-retrieval.ts）。
//
// 用法（仓库根目录）：
//   JITI_FS_CACHE=false node scripts/test-rebuild-g7-m03-retrieval.mjs                 轻量检查（只加载纯模块与经方方证表，约 120MB）
//   JITI_FS_CACHE=false node scripts/test-rebuild-g7-m03-retrieval.mjs --counterproof  逐条把实现改坏（只在内存里改，不写文件），每条另起进程必须变红
//   JITI_FS_CACHE=false node scripts/test-rebuild-g7-m03-retrieval.mjs --heavy         另加载检索模块本身（含教材表与安全层，内存远超 210MB），模型全部打桩
//
// 轻量检查核的是：
//   1 开关：trim 只在 v2 缺省开、可关；merge 是试验，只认明确的开启值，v1 与缺省一律不开
//   2 「保留任意一部分能否成立」是逐个子集枚举（判据不单调时全集不成立、子集成立也要答「能」）；与穷举对照逐例相同
//   3 排程：给了合并检索时教材选病、经方方证两项任务函数不再调用、合并检索只调用一次、结果与分开发相同；方名改写照旧单独发，
//     证候重排仍只等否定增补，流派条目不等经方方证；不给时与原先逐步相同
//   4 合并消息：各项规则逐字并入、输入原样并入；合并回答逐项交回原解析器认的形状；不是 JSON、缺键、形状不对各算没有结果
//   5 接线（读源码）：路由与预取走同一个合并入口；经方的跳过在 v2 trim 下、在发核对之前、只返回空；合并另用缓存空间
//   6 经方证据对核对「结论已定」的判据，在真实方证表上与穷举全部核对结果逐例等价（不多跳、也不少跳）。
//     判据函数取自 jingfang-pattern-pick.server.ts 的源码原文（内存里切出来求值，不加载该模块的安全层依赖）
// 这里核不了的：真实模型在合并提示词下两项的结论与分开发时是否一致（只能离线对照）；trim 实际省下多少次调用（要真实病例）。
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";

const ROOT = process.cwd();
const SELF = fileURLToPath(import.meta.url);
const HEAVY = process.argv.includes("--heavy");
const MUTATION = process.env.G7_M03_MUTATION || "";

// 与检索路由分开加载，避免两套提示词模块在同一进程常驻。
if (HEAVY && !MUTATION && !process.argv.includes("--counterproof")) {
  const result = spawnSync(process.execPath, ["--max-old-space-size=1536", "scripts/test-rebuild-g7-textbook-once.mjs"], { stdio: "inherit" });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, "教材排序次数与整份提示词检查失败");
}

const POLICY = "src/lib/m03-knowledge-retrieval.ts";
const SCHEDULE = "src/lib/m03-pre-model-schedule.ts";
const JINGFANG = "src/lib/jingfang-pattern-pick.server.ts";
const MERGED = "src/lib/m03-knowledge-retrieval.server.ts";
const PREFETCH = "src/lib/stage-prefetch.server.ts";
const ROUTE = "src/app/api/diagnosis/diagnose/route.ts";

// 反证：[编号, 文件, 原文, 改成]。原文在文件里找不到时直接报错（变异必须落地）。
const MUTATIONS = [
  ["M1 只看全集，不枚举子集", POLICY, "for (let mask = (1 << items.length) - 1; mask >= 0; mask -= 1) {", "for (let mask = (1 << items.length) - 1; mask >= (1 << items.length) - 1; mask -= 1) {"],
  ["M2 条数超限时答「不可能成立」（会多跳核对）", POLICY, "if (items.length > MAX_ENUMERATED_ITEMS) return true;", "if (items.length > MAX_ENUMERATED_ITEMS) return false;"],
  ["M3 合并试验在 v2 缺省开", POLICY, `merge: ["on", "true", "1"].includes(switchValue(env.CDSS_V2_M03_RETRIEVAL_MERGE)),`, `merge: !["off", "false", "0"].includes(switchValue(env.CDSS_V2_M03_RETRIEVAL_MERGE)),`],
  ["M4 v1 也生效", POLICY, `if (pipelineMode(env) !== "v2") return { trim: false, merge: false };`, ``],
  ["M5 trim 关不掉", POLICY, `trim: !["off", "false", "0"].includes(switchValue(env.CDSS_V2_M03_RETRIEVAL_TRIM)),`, `trim: true,`],
  ["M6 给了合并检索仍单独调用经方方证", SCHEDULE, "const jingfangPick = merged ? merged.jingfangPatternPicks : tasks.jingfangPick();", "void tasks.jingfangPick(); const jingfangPick = merged ? merged.jingfangPatternPicks : tasks.jingfangPick();"],
  ["M7 合并检索调用两次", SCHEDULE, "const jingfangPick = merged ? merged.jingfangPatternPicks : tasks.jingfangPick();", "const jingfangPick = merged ? tasks.mergedRetrieval().jingfangPatternPicks : tasks.jingfangPick();"],
  ["M21 合并检索把方名改写也拿走（不再单独发）", SCHEDULE, "const formulaRecall = tasks.formulaRecall();", "const formulaRecall = tasks.mergedRetrieval ? Promise.resolve(undefined as Recall) : tasks.formulaRecall();"],
  ["M8 给了合并检索时教材选病仍取分开发的结果", SCHEDULE, "const textbookPick = merged ? merged.textbookDiseasePicks : tasks.textbookPick();", "const textbookPick = tasks.textbookPick();"],
  ["M9 不是 JSON 对象的回答也算作答", POLICY, "if (!parsed) return { answered: false, parts: {} };", "if (!parsed) return { answered: true, parts: {} };"],
  ["M10 没问的键也收下", POLICY, "parts: Object.fromEntries(keys.filter((key) => Object.hasOwn(parsed, key)).map((key) => [key, parsed[key]]))", "parts: parsed"],
  ["M11 形状不对的一项也交给解析器", POLICY, `if (value && typeof value === "object" && Array.isArray((value as Record<string, unknown>)[wrapperKey])) return JSON.stringify(value);\n  return undefined;`, `return JSON.stringify(value);`],
  ["M12 只有一项也发合并调用", POLICY, "if (parts.length < 2 || ", "if (parts.length < 1 || "],
  ["M13 规则不逐字并入", POLICY, `"规则：", part.rules, `, `"规则：", part.rules.slice(0, 20), `],
  ["M14 经方判据按「排第二」的更严条数算（会少发本该发的核对）", JINGFANG, "(subset) => jingfangEvidenceSufficient(candidate.pattern, subset, true),", "(subset) => jingfangEvidenceSufficient(candidate.pattern, subset, false),"],
  ["M15 经方判据只看第一个候选", JINGFANG, "return candidates.some((candidate) => someSubsetSatisfies(", "return candidates.slice(0, 1).some((candidate) => someSubsetSatisfies("],
  ["M16 经方跳过不受 trim 开关管（v1 也跳）", JINGFANG, "if (m03RetrievalPolicy().trim && !jingfangEvidenceCheckCanChangeOutcome(candidates)) {", "if (!jingfangEvidenceCheckCanChangeOutcome(candidates)) {"],
  ["M17 预取不走合并入口（同一份输入读两遍）", PREFETCH, "const merged = m03RetrievalPolicy().merge ? startMergedM03Retrieval(safeState) : undefined;", "const merged = undefined as ReturnType<typeof startMergedM03Retrieval> | undefined;"],
  ["M18 合并结果写进经方分开发的缓存键", JINGFANG, `source ? [config.model, messages, "first-answer:merged-retrieval"] : [config.model, messages]`, `[config.model, messages]`],
  ["M19 路由缺省就走合并", ROUTE, "mergedRetrieval: retrievalPolicy.merge ? () => startMergedM03Retrieval(safeState, signal) : undefined,", "mergedRetrieval: () => startMergedM03Retrieval(safeState, signal),"],
  ["M20 trim 关着也不建 v1 提示词", ROUTE, `const originalDiagnoseBasePrompt = slimPrompt && retrievalPolicy.trim ? "" : buildDiagnosePrompt(`, `const originalDiagnoseBasePrompt = slimPrompt ? "" : buildDiagnosePrompt(`],
];

if (process.argv.includes("--counterproof")) {
  const run = (mutation) => spawnSync(process.execPath, [SELF], {
    cwd: ROOT, encoding: "utf8", timeout: 180_000,
    env: { ...process.env, JITI_FS_CACHE: "false", G7_M03_MUTATION: mutation },
  });
  const clean = run("");
  if (clean.status !== 0) {
    console.error(`未变异时就没通过：\n${clean.stdout}\n${clean.stderr}`);
    process.exit(1);
  }
  let missed = 0;
  for (const [name] of MUTATIONS) {
    const result = run(name.split(" ")[0]);
    const landed = !/变异没有落地/u.test(`${result.stdout}${result.stderr}`);
    const caught = result.status !== 0 && landed;
    if (!caught) missed += 1;
    console.log(`${caught ? "✓ 抓到" : landed ? "✗ 没抓到" : "✗ 没落地"} ${name}`);
  }
  console.log(JSON.stringify({ suite: "rebuild-g7-m03-retrieval:counterproof", mutations: MUTATIONS.length, missed }));
  process.exit(missed ? 1 : 0);
}

const mutation = MUTATION ? MUTATIONS.find(([name]) => name.split(" ")[0] === MUTATION) : undefined;
if (MUTATION && !mutation) throw new Error(`未知变异 ${MUTATION}`);
/** 读源码；本进程指定了变异且落在这个文件上时返回改坏后的文本（只在内存里）。 */
function source(file) {
  const text = readFileSync(resolve(ROOT, file), "utf8");
  if (!mutation || mutation[1] !== file) return text;
  if (!text.includes(mutation[2])) throw new Error(`变异没有落地：${mutation[0]}`);
  return text.replace(mutation[2], mutation[3]);
}

const jiti = createJiti(import.meta.url, {
  fsCache: false,
  alias: { "@": `${ROOT}/src`, "server-only": `${ROOT}/node_modules/next/dist/compiled/server-only/empty.js` },
});
/** 把（可能改坏的）源码文本当作该文件求值；相对 import 仍按原文件位置解析。 */
const evaluate = (file, text = source(file)) => jiti.evalModule(text, { filename: resolve(ROOT, file), async: true });

let cases = 0;
const check = async (name, run) => {
  cases += 1;
  try {
    await run();
  } catch (error) {
    console.error(`✗ ${name}\n  ${error instanceof Error ? error.stack || error.message : String(error)}`);
    process.exitCode = 1;
  }
};

const retrieval = await evaluate(POLICY);
const schedule = await evaluate(SCHEDULE);

// ───────────────────────────── 1 开关 ─────────────────────────────
await check("1.1 v1 与未设管线：trim、merge 都不生效（显式开也不生效）", () => {
  for (const env of [{}, { CDSS_PIPELINE: "v1" }, { CDSS_PIPELINE: "v1", CDSS_V2_M03_RETRIEVAL_MERGE: "on", CDSS_V2_M03_RETRIEVAL_TRIM: "on" }, { CDSS_V2_M03_RETRIEVAL_MERGE: "on" }]) {
    assert.deepEqual(retrieval.m03RetrievalPolicy(env), { trim: false, merge: false }, JSON.stringify(env));
  }
});
await check("1.2 v2 缺省：trim 开、merge 关；trim 可关", () => {
  assert.deepEqual(retrieval.m03RetrievalPolicy({ CDSS_PIPELINE: "v2" }), { trim: true, merge: false });
  for (const value of ["off", "false", "0", " OFF "]) {
    assert.equal(retrieval.m03RetrievalPolicy({ CDSS_PIPELINE: "v2", CDSS_V2_M03_RETRIEVAL_TRIM: value }).trim, false, value);
  }
  assert.equal(retrieval.m03RetrievalPolicy({ CDSS_PIPELINE: "v2", CDSS_V2_M03_RETRIEVAL_TRIM: "on" }).trim, true);
});
await check("1.3 merge 是试验：只认 on/true/1，空值、拼错、merged、yes 都不开", () => {
  for (const value of ["on", "true", "1", " ON "]) {
    assert.equal(retrieval.m03RetrievalPolicy({ CDSS_PIPELINE: "v2", CDSS_V2_M03_RETRIEVAL_MERGE: value }).merge, true, value);
  }
  for (const value of ["", "off", "false", "0", "merged", "yes", "enable", "onn"]) {
    assert.equal(retrieval.m03RetrievalPolicy({ CDSS_PIPELINE: "v2", CDSS_V2_M03_RETRIEVAL_MERGE: value }).merge, false, value);
  }
});

// ───────────────────────────── 2 子集枚举 ─────────────────────────────
function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const subsetsOf = (items) => Array.from({ length: 1 << items.length }, (_, mask) => items.filter((_, index) => (mask & (1 << index)) !== 0));

await check("2.1 正例：判据不单调——全集不成立、去掉一条才成立，也答「能成立」", () => {
  // 仿经方条文互证的并列取先：证据里有 x 时先命中只含泛症的那条条文而判不够，去掉 x（核对判否）反而够。
  const satisfies = (subset) => subset.includes("a") && subset.includes("b") && !subset.includes("x");
  assert.equal(satisfies(["a", "b", "x"]), false, "全集不成立");
  assert.equal(retrieval.someSubsetSatisfies(["a", "b", "x"], satisfies), true);
});
await check("2.2 反例：任何保留法都不成立时答「不能」；空集合也照判", () => {
  assert.equal(retrieval.someSubsetSatisfies(["a", "x"], (subset) => subset.includes("a") && subset.includes("b")), false);
  assert.equal(retrieval.someSubsetSatisfies([], () => false), false);
  assert.equal(retrieval.someSubsetSatisfies([], (subset) => subset.length === 0), true, "一条不留也是一种保留法");
});
await check("2.3 子集保持原有先后，每个子集恰好试一次", () => {
  const seen = [];
  retrieval.someSubsetSatisfies(["a", "b", "c"], (subset) => { seen.push(subset.join("")); return false; });
  assert.deepEqual([...seen].sort(), ["", "a", "ab", "abc", "ac", "b", "bc", "c"]);
  assert.equal(seen[0], "abc", "先试全集");
});
await check("2.4 与穷举对照：400 组随机判据（多数不单调）逐例相同", () => {
  const random = mulberry32(20261213);
  let yes = 0;
  for (let round = 0; round < 400; round += 1) {
    const size = Math.floor(random() * 7);
    const items = Array.from({ length: size }, (_, index) => `i${index}`);
    // 随机指定哪些子集「成立」，稀疏（多数判据全不成立或只有个别子集成立）。
    const accepted = new Set(subsetsOf(items).filter(() => random() < 0.04).map((subset) => subset.join(",")));
    const satisfies = (subset) => accepted.has(subset.join(","));
    const expected = accepted.size > 0;
    if (expected) yes += 1;
    assert.equal(retrieval.someSubsetSatisfies(items, satisfies), expected, `round ${round}`);
  }
  assert.ok(yes > 40 && yes < 360, `两种结论都要覆盖到：${yes}/400`);
});
await check("2.5 条数超过枚举上限：不枚举，按「可能成立」（照常发核对）", () => {
  const items = Array.from({ length: retrieval.MAX_ENUMERATED_ITEMS + 1 }, (_, index) => index);
  let calls = 0;
  assert.equal(retrieval.someSubsetSatisfies(items, () => { calls += 1; return false; }), true);
  assert.equal(calls, 0);
  assert.equal(retrieval.someSubsetSatisfies(items.slice(1), () => false), false, "正好等于上限时照常枚举");
});

// ───────────────────────────── 3 排程 ─────────────────────────────
const deferred = () => { let resolvePromise; let rejectPromise; const promise = new Promise((res, rej) => { resolvePromise = res; rejectPromise = rej; }); return { promise, resolve: resolvePromise, reject: rejectPromise }; };
const tick = () => new Promise((resolvePromise) => setTimeout(resolvePromise, 0));

async function runSchedule({ merged, eager }) {
  const order = [];
  const parts = { recall: deferred(), textbook: deferred(), jingfang: deferred(), polarity: deferred() };
  const separate = (name) => () => { order.push(name); return parts[name].promise; };
  const run = schedule.runM03PreModelTasks({
    formulaRecall: separate("recall"), polarity: separate("polarity"), textbookPick: separate("textbook"), jingfangPick: separate("jingfang"),
    rerank: async (negations) => { order.push(`rerank(${negations})`); return `reranked:${negations}`; },
    lineagePicks: async (hint, picks, negations) => { order.push(`lineage(${hint},${picks},${negations})`); return `lineage:${hint}`; },
    onFirstBatchSettled: () => order.push("first-batch"),
    mergedRetrieval: merged ? () => {
      order.push("merged");
      return { textbookDiseasePicks: parts.textbook.promise, jingfangPatternPicks: parts.jingfang.promise };
    } : undefined,
  }, eager);
  const started = [...order];
  parts.polarity.resolve("neg"); await tick();
  const afterPolarity = [...order];
  parts.recall.resolve("hint"); parts.textbook.resolve("picks"); await tick();
  const afterTwo = [...order];
  parts.jingfang.resolve("jf");
  const result = await run;
  return { started, afterPolarity, afterTwo, order, result };
}
const EXPECTED_RESULT = { formulaRecallHint: "hint", assistedNegations: "neg", textbookDiseasePicks: "picks", jingfangPatternPicks: "jf", syndromeHypothesisRerank: "reranked:neg", lineageEntryPicks: "lineage:hint" };

await check("3.1 给了合并检索：教材选病、经方方证的任务函数不再调用，合并检索只调用一次，方名改写照旧单独发，结果与分开发相同", async () => {
  const merged = await runSchedule({ merged: true, eager: true });
  const separate = await runSchedule({ merged: false, eager: true });
  assert.deepEqual(merged.started, ["recall", "polarity", "merged"]);
  assert.equal(merged.order.filter((item) => item === "merged").length, 1);
  assert.equal(merged.order.filter((item) => item === "recall").length, 1, "方名改写不并入，照旧发一次");
  for (const name of ["textbook", "jingfang"]) assert.ok(!merged.order.includes(name), `${name} 不应再单独调用`);
  assert.deepEqual(merged.result, EXPECTED_RESULT);
  assert.deepEqual(separate.result, EXPECTED_RESULT);
});
await check("3.2 合并检索下排程不变：证候重排只等否定增补，流派条目等方名改写与教材选病、不等经方方证", async () => {
  const merged = await runSchedule({ merged: true, eager: true });
  assert.ok(merged.afterPolarity.includes("rerank(neg)"), "合并调用还没回来，证候重排已经发出");
  assert.ok(!merged.afterPolarity.some((item) => item.startsWith("lineage(")));
  assert.ok(merged.afterTwo.includes("lineage(hint,picks,neg)"), "经方方证还没回来，流派条目已经发出");
  assert.ok(!merged.afterTwo.includes("first-batch"));
});
await check("3.3 反例：不给合并检索时与原先逐步相同（v2 提前发、v1 两批）", async () => {
  const eager = await runSchedule({ merged: false, eager: true });
  assert.deepEqual(eager.started, ["recall", "polarity", "textbook", "jingfang"]);
  assert.ok(eager.afterPolarity.includes("rerank(neg)"));
  const batched = await runSchedule({ merged: false, eager: false });
  assert.deepEqual(batched.order, ["recall", "polarity", "textbook", "jingfang", "first-batch", "rerank(neg)", "lineage(hint,picks,neg)"]);
  const batchedMerged = await runSchedule({ merged: true, eager: false });
  assert.deepEqual(batchedMerged.order, ["recall", "polarity", "merged", "first-batch", "rerank(neg)", "lineage(hint,picks,neg)"]);
});
await check("3.4 合并检索的一项失败：整体失败照旧上抛，不留未处理的拒绝", async () => {
  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on("unhandledRejection", onUnhandled);
  const failing = schedule.runM03PreModelTasks({
    formulaRecall: async () => "hint", polarity: async () => "neg", textbookPick: async () => "picks", jingfangPick: async () => "jf",
    rerank: async () => "reranked", lineagePicks: async () => "lineage",
    mergedRetrieval: () => ({
      textbookDiseasePicks: Promise.reject(new Error("textbook failed")),
      jingfangPatternPicks: tick().then(() => { throw new Error("jingfang failed"); }),
    }),
  }, true);
  let message = "";
  try { await failing; } catch (error) { message = error.message; }
  await tick(); await tick();
  process.off("unhandledRejection", onUnhandled);
  assert.equal(message, "textbook failed");
  assert.deepEqual(unhandled, []);
});

// ───────────────────────────── 4 合并消息的拼与拆 ─────────────────────────────
const PARTS = [
  // 第一项用纯文本输入、纯文本输出：拼与拆的通用逻辑两种形状都要认（线上并入的两项都是 JSON 形状）。
  { key: "plainTextPart", rules: "规则甲：只输出术语本身，用「、」分隔。", input: "睡不着觉，老忘事", output: "术语串", maxTokens: 128 },
  { key: "textbookDiseases", rules: "规则乙：只输出 JSON：{\"diseases\":[\"病名\"]}，不要解释。", input: JSON.stringify({ record: "主诉：失眠", textbookDiseaseNames: ["不寐", "健忘"] }), output: "diseases 数组", maxTokens: 120 },
  { key: "jingfangPatterns", rules: "规则丙：只输出 JSON：{\"patterns\":[…]}。", input: JSON.stringify({ record: "主诉：失眠", patterns: [{ pattern: "酸枣仁汤证", symptoms: ["虚烦不得眠"] }] }), output: "patterns 数组", maxTokens: 500 },
];
await check("4.1 各项规则逐字并入系统消息，输入原样并入用户消息（JSON 输入不二次转义，文本输入照原文）", () => {
  const [system, user] = retrieval.buildMergedRetrievalMessages(PARTS);
  assert.equal(system.role, "system");
  assert.equal(user.role, "user");
  for (const part of PARTS) {
    assert.ok(system.content.includes(part.rules), `${part.key} 的规则须逐字出现`);
    assert.ok(system.content.includes(`【任务 ${part.key}】`));
  }
  const input = JSON.parse(user.content);
  assert.deepEqual(Object.keys(input), PARTS.map((part) => part.key));
  assert.equal(input.plainTextPart, "睡不着觉，老忘事");
  assert.deepEqual(input.textbookDiseases, JSON.parse(PARTS[1].input));
  assert.deepEqual(input.jingfangPatterns, JSON.parse(PARTS[2].input));
  assert.match(system.content, /JSON/u, "json_object 模式要求提示词里出现 JSON 字样");
  assert.equal(retrieval.mergedRetrievalMaxTokens(PARTS), 128 + 120 + 500 + 60);
});
await check("4.2 同一组输入拼出的消息逐字相同（缓存键稳定）；换一项输入消息就变", () => {
  const first = retrieval.buildMergedRetrievalMessages(PARTS);
  assert.deepEqual(retrieval.buildMergedRetrievalMessages(PARTS.map((part) => ({ ...part }))), first);
  const changed = retrieval.buildMergedRetrievalMessages(PARTS.map((part, index) => (index === 0 ? { ...part, input: "腰杆子疼" } : part)));
  assert.notEqual(changed[1].content, first[1].content);
  const two = retrieval.buildMergedRetrievalMessages(PARTS.slice(0, 2));
  assert.ok(!two[0].content.includes("规则丙"), "没并进来的项不出现");
});
await check("4.3 反例：只有一项、键重复、键名不合法都不发合并调用（抛错）", () => {
  assert.throws(() => retrieval.buildMergedRetrievalMessages(PARTS.slice(0, 1)));
  assert.throws(() => retrieval.buildMergedRetrievalMessages([]));
  assert.throws(() => retrieval.buildMergedRetrievalMessages([PARTS[0], { ...PARTS[1], key: PARTS[0].key }]));
  assert.throws(() => retrieval.buildMergedRetrievalMessages([PARTS[0], { ...PARTS[1], key: "带空格 的键" }]));
});
await check("4.4 合并回答按键拆开，逐项还原成该项单独发时的输出文本", () => {
  const answer = JSON.stringify({ plainTextPart: "失眠、不寐", textbookDiseases: ["不寐"], jingfangPatterns: { patterns: [{ pattern: "酸枣仁汤证", evidence: [] }] }, 多余的键: 1 });
  const split = retrieval.splitMergedRetrievalAnswer(answer, PARTS.map((part) => part.key));
  assert.equal(split.answered, true);
  assert.deepEqual(Object.keys(split.parts).sort(), ["jingfangPatterns", "plainTextPart", "textbookDiseases"], "没问的键丢弃");
  assert.equal(retrieval.mergedPartAsSeparateAnswer(split.parts.plainTextPart), "失眠、不寐");
  assert.deepEqual(JSON.parse(retrieval.mergedPartAsSeparateAnswer(split.parts.textbookDiseases, "diseases")), { diseases: ["不寐"] });
  assert.deepEqual(JSON.parse(retrieval.mergedPartAsSeparateAnswer(split.parts.jingfangPatterns, "patterns")), { patterns: [{ pattern: "酸枣仁汤证", evidence: [] }] });
});
await check("4.5 反例：不是 JSON 对象的回答各项都没有结果且不算作答；缺键只缺那一项", () => {
  for (const content of ["", "   ", "不是 JSON", "[1,2]", "\"字符串\"", "null", undefined, null, 42]) {
    assert.deepEqual(retrieval.splitMergedRetrievalAnswer(content, ["a", "b"]), { answered: false, parts: {} }, String(content));
  }
  const partial = retrieval.splitMergedRetrievalAnswer(JSON.stringify({ plainTextPart: "失眠" }), PARTS.map((part) => part.key));
  assert.equal(partial.answered, true);
  assert.equal(retrieval.mergedPartAsSeparateAnswer(partial.parts.textbookDiseases, "diseases"), undefined);
  assert.equal(retrieval.mergedPartAsSeparateAnswer(partial.parts.plainTextPart), "失眠");
});
await check("4.6 反例：形状不对的一项算没有结果，不硬塞给解析器", () => {
  for (const value of [undefined, null, 3, true, { other: [] }, { diseases: "不寐" }, "不寐"]) {
    assert.equal(retrieval.mergedPartAsSeparateAnswer(value, "diseases"), undefined, JSON.stringify(value));
  }
  for (const value of [undefined, null, 3, ["失眠"], { terms: "失眠" }]) {
    assert.equal(retrieval.mergedPartAsSeparateAnswer(value), undefined, JSON.stringify(value));
  }
});

// ───────────────────────────── 5 接线（读源码） ─────────────────────────────
await check("5.1 路由：合并检索只在 merge 开着时给出；v1 的四项任务写法原样保留", () => {
  const route = source(ROUTE);
  assert.ok(route.includes("const retrievalPolicy = m03RetrievalPolicy();"));
  assert.ok(route.includes("mergedRetrieval: retrievalPolicy.merge ? () => startMergedM03Retrieval(safeState, signal) : undefined,"));
  for (const task of [
    "formulaRecall: () => normalizeCaseTextForFormulaRecall(safeState, signal),",
    "polarity: () => assistedPolarityDecisions(safeState, signal),",
    "textbookPick: () => pickTextbookDiseasesForCase(safeState, signal),",
    "jingfangPick: () => pickJingfangPatternsForCase(safeState, signal),",
  ]) assert.ok(route.includes(task), task);
});
await check("5.2 路由：只有 v2 瘦提示且 trim 开着才不建 v1 整卷提示词；两处用同一个 slimPrompt 值", () => {
  const route = source(ROUTE);
  assert.ok(route.includes(`const slimPrompt = m03V2Enabled("slimPrompt");`));
  assert.ok(route.includes(`const originalDiagnoseBasePrompt = slimPrompt && retrievalPolicy.trim ? "" : buildDiagnosePrompt(`));
  assert.ok(route.includes("const v2Prompts = slimPrompt ? buildM03V2Prompts({"));
  assert.ok(route.includes("if (v2Prompts) prompt = v2Prompts.full;"), "v2 提示词整体替换 v1 提示词——v1 那份在这条路径上没有读者");
  assert.equal((route.match(/m03V2Enabled\("slimPrompt"\)/gu) || []).length, 1);
});
await check("5.3 预取与路由走同一个合并入口、同一个开关；没人接住预取结果时仍先返回", () => {
  const prefetch = source(PREFETCH);
  const mergedAt = prefetch.indexOf("const merged = m03RetrievalPolicy().merge ? startMergedM03Retrieval(safeState) : undefined;");
  assert.ok(mergedAt > 0);
  const unsharedAt = prefetch.indexOf(`if (pipelineMode() === "v2" && !prefetchedSmallTasksWillBeShared()) {`);
  assert.ok(unsharedAt > 0 && unsharedAt < mergedAt, "没有读者时不预取，这条先于合并入口");
  assert.ok(prefetch.includes("const formulaRecall = normalizeCaseTextForFormulaRecall(safeState);"), "方名改写不并入，预取照旧单独发");
  assert.ok(prefetch.includes("const textbookDiseases = merged ? merged.textbookDiseasePicks : pickTextbookDiseasesForCase(safeState);"));
  assert.ok(prefetch.includes("else void pickJingfangPatternsForCase(safeState).catch(() => undefined);"));
});
await check("5.4 经方：跳过只在 v2 trim 下、在发核对之前、只返回空；合并发法另用缓存键", () => {
  const jingfang = source(JINGFANG);
  const skipAt = jingfang.indexOf("if (m03RetrievalPolicy().trim && !jingfangEvidenceCheckCanChangeOutcome(candidates)) {");
  const checkAt = jingfang.indexOf(`await ask("jingfang_evidence_check"`);
  assert.ok(skipAt > 0 && checkAt > skipAt);
  const skipBlock = jingfang.slice(skipAt, checkAt);
  assert.match(skipBlock, /return \{ value: \[\], cacheable: answered \};/u);
  assert.equal((skipBlock.match(/return /gu) || []).length, 1, "跳过只有一个出口：空结果");
  assert.ok(jingfang.includes(`source ? [config.model, messages, "first-answer:merged-retrieval"] : [config.model, messages]`));
  assert.ok(jingfang.includes("const picked = source ? await source.firstAnswer : await ask(\"jingfang_pattern_pick\", messages, JINGFANG_PICK_MAX_TOKENS);"));
});
await check("5.5 两种合并分别记忆，共用各自的提示、判据和解析，否定增补独立", () => {
  const merged = source(MERGED);
  assert.ok(merged.includes('const task = joint ? "m03_retrieval_joint" : "m03_retrieval_merged"'));
  assert.ok(merged.includes("memoizedSmallTask<MergedAnswer>(task, requestKey,"));
  assert.ok(merged.includes("smallTaskMemoKey(joint ? [config.model, messages, [...(rerank?.ids.values() ?? [])]] : [config.model, messages])"));
  for (const namespace of ['"formula_recall_normalize"', '"textbook_disease_pick"', '"jingfang_pattern_pick"', '"syndrome_rerank"']) {
    assert.ok(!merged.includes(namespace), "不得写进分开发的缓存空间 " + namespace);
  }
  for (const builder of ["buildTextbookDiseasePickRequest(caseState)", "jingfangPickRequest(caseState)",
    "joint && formulaRecallRequest(caseState)", "joint && syndromeRerankRequest(caseState, joint.negations)"]) assert.ok(merged.includes(builder), builder);
  for (const parser of ["parseTextbookDiseasePick(", "pickTextbookDiseasesForCase(caseState, signal, { modelPicks:",
    "pickJingfangPatternsForCase(caseState, signal, { firstAnswer:", "rerank.parse(", "parseFormulaRecall("]) {
    assert.ok(merged.replace(/\s+/gu, " ").includes(parser), parser);
  }
  assert.doesNotMatch(merged, /assistedPolarityDecisions|polarity-negation-assist/u);
  assert.ok(merged.includes("if (parts.length < 2 || !config.configured || signal?.aborted) {"));
  const joint = { CDSS_V2_M03_RETRIEVAL_MERGE: "joint" };
  assert.deepEqual(retrieval.m03RetrievalPolicy({ ...joint, CDSS_PIPELINE: "v2" }), { merge: false, trim: true, joint: true });
  for (const env of [joint, { ...joint, CDSS_PIPELINE: "v1" }, { CDSS_PIPELINE: "v2" }, { CDSS_PIPELINE: "v2", CDSS_V2_M03_RETRIEVAL_MERGE: "on" }]) {
    assert.equal(retrieval.m03RetrievalPolicy(env).joint, undefined);
  }
  assert.ok(source(ROUTE).includes("jointRetrieval: retrievalPolicy.joint ? (negations) => startJointM03Retrieval(safeState, negations, signal) : undefined,"));
  const pref = source(PREFETCH);
  const before = pref.indexOf("if (m03RetrievalPolicy().joint) {");
  assert.ok(before > 0 && before < pref.indexOf("const formulaRecall = normalizeCaseTextForFormulaRecall(safeState);"));
  assert.match(pref.slice(before, pref.indexOf("}", before)), /assistedPolarityDecisions\(safeState\)[\s\S]*return;/u);
});

await check("5.6 等否定增补一次，原流派选择仍读取同一份术语和教材结果", async () => {
  const unexpected = () => { throw Error("多发请求"); };
  const calls = [];
  const tasks = {
    polarity: async () => { calls.push("polarity"); return "neg"; },
    jointRetrieval: neg => {
      assert.equal(neg, "neg");
      assert.deepEqual(calls, ["polarity"]);
      calls.push("joint");
      return { textbookDiseasePicks: Promise.resolve(["a"]), jingfangPatternPicks: Promise.resolve(["b"]),
        formulaRecallHint: Promise.resolve("h"), syndromeHypothesisRerank: Promise.resolve(["c"]) };
    },
    lineagePicks: async (...args) => { calls.push(args); return ["l"]; },
    formulaRecall: unexpected, textbookPick: unexpected, jingfangPick: unexpected, rerank: unexpected,
  };
  const result = await schedule.runM03PreModelTasks(tasks, true);
  assert.deepEqual(calls, ["polarity", "joint", ["h", ["a"], "neg"]]);
  assert.deepEqual(result, { formulaRecallHint: "h", assistedNegations: "neg", textbookDiseasePicks: ["a"],
    jingfangPatternPicks: ["b"], syndromeHypothesisRerank: ["c"], lineageEntryPicks: ["l"] });
  await assert.rejects(schedule.runM03PreModelTasks({ ...tasks, mergedRetrieval: unexpected }, true), /multiple M03/);
});
// ───────────────────────────── 6 经方「核对结论已定」判据（真实方证表） ─────────────────────────────
const jp = await jiti.import(resolve(ROOT, "src/lib/jingfang-patterns.ts"));

/** 从经方模块源码原文里切出一个顶层声明（函数到行首的 `}`，常量到行尾）。切不到就报错。 */
function sliceDeclaration(text, header) {
  const start = text.indexOf(header);
  if (start < 0) throw new Error(`经方模块里找不到 ${header}`);
  if (/^(?:export )?const /u.test(header)) return text.slice(start, text.indexOf("\n", start) + 1);
  const end = text.indexOf("\n}\n", start);
  if (end < 0) throw new Error(`切不出 ${header} 的函数体`);
  return text.slice(start, end + 3);
}
const jingfangSource = source(JINGFANG);
const jingfangLogic = await evaluate("src/lib/__g7_jingfang_evidence_slice__.ts", [
  `import { JINGFANG_GENERIC_SYMPTOMS, JINGFANG_MIN_SPECIFICITY, jingfangClauseCooccurrence, jingfangPatternsCovering, jingfangSymptomSpecificity, type JingfangEvidence, type JingfangPattern, type JingfangPick } from "./jingfang-patterns";`,
  // 判据用的子集枚举同样取本次（可能改坏的）源码，不取磁盘上的模块。
  sliceDeclaration(source(POLICY), "export const MAX_ENUMERATED_ITEMS"),
  sliceDeclaration(source(POLICY), "export function someSubsetSatisfies"),
  sliceDeclaration(jingfangSource, "const MAX_PICKS ="),
  sliceDeclaration(jingfangSource, "const MIN_QUOTES_FOR_SECOND_PICK ="),
  sliceDeclaration(jingfangSource, "const STRONG_EVIDENCE_COUNT ="),
  "export interface JingfangCandidate { pattern: JingfangPattern; evidence: JingfangEvidence[] }",
  ...["jingfangEvidencePairs", "jingfangEvidenceSufficient", "jingfangEvidenceCheckCanChangeOutcome", "finalizeJingfangPicks", "jingfangVerifiedFromGrades", "jingfangMarkApproximate"]
    .map((name) => sliceDeclaration(jingfangSource, `export function ${name}(`)),
].join("\n"));

const finalPicks = (candidates, grades) => jingfangLogic.finalizeJingfangPicks(
  jingfangLogic.jingfangMarkApproximate(candidates, grades),
  jingfangLogic.jingfangVerifiedFromGrades(candidates, grades),
);
/** 全部核对结果（每个证据对 same/close/different）里，有没有一种能留下方证。 */
function someGradingYieldsPick(candidates) {
  const count = jingfangLogic.jingfangEvidencePairs(candidates).length;
  const total = 3 ** count;
  for (let code = 0; code < total; code += 1) {
    const grades = [];
    for (let index = 0, rest = code; index < count; index += 1, rest = Math.floor(rest / 3)) grades.push(rest % 3);
    if (finalPicks(candidates, grades).length > 0) return true;
  }
  return false;
}
const candidateOf = (patternName, symptoms) => {
  const pattern = jp.jingfangPatternByName(patternName);
  assert.ok(pattern, patternName);
  for (const symptom of symptoms) assert.ok(pattern.symptoms.includes(symptom), `${patternName} 的症状清单里没有 ${symptom}`);
  return { pattern, evidence: symptoms.map((symptom, index) => ({ symptom, quote: `原话${index}${symptom}` })) };
};

await check("6.1 正例：桂枝汤证三条证据（汗出、恶风、鼻鸣）——核对能改变结论，照常发", () => {
  const candidates = [candidateOf("桂枝汤证", ["汗出", "恶风", "鼻鸣"])];
  assert.equal(jingfangLogic.jingfangEvidenceCheckCanChangeOutcome(candidates), true);
  assert.deepEqual(finalPicks(candidates, [2, 2, 2]).map((item) => item.patternName), ["桂枝汤证"]);
  assert.deepEqual(finalPicks(candidates, [0, 0, 0]), [], "核对全判否时为空——所以必须发");
});
await check("6.2 反例：证据全是泛化症状时，核对回答什么结论都是空——不必发", () => {
  let found = 0;
  for (const pattern of jp.JINGFANG_PATTERNS) {
    const generic = pattern.symptoms.filter((symptom) => jp.JINGFANG_GENERIC_SYMPTOMS.has(symptom)).slice(0, 2);
    if (generic.length < 2) continue;
    const candidates = [{ pattern, evidence: generic.map((symptom, index) => ({ symptom, quote: `原话${index}` })) }];
    assert.equal(jingfangLogic.jingfangEvidenceCheckCanChangeOutcome(candidates), false, pattern.patternName);
    assert.equal(someGradingYieldsPick(candidates), false, pattern.patternName);
    found += 1;
  }
  assert.ok(found >= 5, `方证表里至少有几个方证带两条泛化症状：${found}`);
});
await check("6.3 与穷举全部核对结果逐例等价：不多跳（留得下方证的一定判「能改变」），也不少跳", () => {
  const random = mulberry32(1213);
  const patterns = jp.JINGFANG_PATTERNS;
  let canChange = 0;
  let decided = 0;
  for (let round = 0; round < 600; round += 1) {
    const candidates = [];
    let pairs = 0;
    const wanted = 1 + Math.floor(random() * 3);
    while (candidates.length < wanted && pairs < 6) {
      const pattern = patterns[Math.floor(random() * patterns.length)];
      if (candidates.some((candidate) => candidate.pattern.id === pattern.id)) continue;
      const size = Math.min(6 - pairs, 1 + Math.floor(random() * 4), pattern.symptoms.length);
      const pool = [...pattern.symptoms];
      const evidence = [];
      for (let index = 0; index < size; index += 1) {
        const [symptom] = pool.splice(Math.floor(random() * pool.length), 1);
        evidence.push({ symptom, quote: `原话${round}-${candidates.length}-${index}` });
      }
      candidates.push({ pattern, evidence });
      pairs += size;
    }
    const predicate = jingfangLogic.jingfangEvidenceCheckCanChangeOutcome(candidates);
    const truth = someGradingYieldsPick(candidates);
    assert.equal(predicate, truth, `round ${round}: ${candidates.map((candidate) => `${candidate.pattern.patternName}[${candidate.evidence.map((item) => item.symptom).join("、")}]`).join(" + ")}`);
    if (truth) canChange += 1; else decided += 1;
  }
  assert.ok(canChange >= 60 && decided >= 60, `两种结论都要覆盖到：能改变 ${canChange}，已定 ${decided}`);
});
await check("6.4 排在后面的候选单独够数也算「能改变」（前一个被核对判否时它就排第一）", () => {
  const weak = (() => {
    const pattern = jp.JINGFANG_PATTERNS.find((item) => item.patternName !== "桂枝汤证" && item.symptoms.filter((symptom) => jp.JINGFANG_GENERIC_SYMPTOMS.has(symptom)).length >= 2);
    return { pattern, evidence: pattern.symptoms.filter((symptom) => jp.JINGFANG_GENERIC_SYMPTOMS.has(symptom)).slice(0, 2).map((symptom, index) => ({ symptom, quote: `弱${index}` })) };
  })();
  const candidates = [weak, candidateOf("桂枝汤证", ["汗出", "恶风", "鼻鸣"])];
  assert.equal(jingfangLogic.jingfangEvidenceCheckCanChangeOutcome([weak]), false);
  assert.equal(jingfangLogic.jingfangEvidenceCheckCanChangeOutcome(candidates), true);
  assert.deepEqual(finalPicks(candidates, [0, 0, 2, 2, 2]).map((item) => item.patternName), ["桂枝汤证"]);
});

// ───────────────────────────── 7 检索模块本身（--heavy；模型打桩，不外联） ─────────────────────────────
if (HEAVY) {
  await check("教材目录按正名、别名及交付名检索，与旧逐行扫描同序，查询不改变索引", async () => {
    // 在测试进程内读取私有教材表，避免把鉴别或患者筛选函数加到生产导出。
    const file = "src/lib/tcm-textbook-syndromes.ts";
    const api = await evaluate(file, source(file) + `
export function inspectSectionLookup() {
  return { SYNDROME_LOOKUP, CANDIDATE_BOOK_PRIORITY, syndromeCore, COMPOSITE_SYNDROME_RULES, elementPromotionSource, elementClosureSource,
    DISEASES, SECTION_INDEX, compact, splitTextbookDiseaseSubtype, subtypeParentDisease,
    diseasesNamed, bookOrderFor, textbookSectionDeliveryName, sectionsDeliveredAs, tcmDifferentialDiseaseFitsPatient };
}`);
    const {DISEASES,SECTION_INDEX:index,compact,splitTextbookDiseaseSubtype,subtypeParentDisease,
      diseasesNamed,bookOrderFor,textbookSectionDeliveryName,sectionsDeliveredAs,tcmDifferentialDiseaseFitsPatient} = api.inspectSectionLookup();
    const all = new Set(), alternatives = new Set(), deliver = new Set();
    const lookup = new Map(DISEASES.map((item,i) => [item,i]));
    const ids = list => list.map(item => lookup.get(item));
    const before = DISEASES.map(item => {
      const name = compact(item.disease), display = compact(textbookSectionDeliveryName(item.disease));
      const keys = [name,...item.aliases.map(compact)];
      for (const key of [item.disease,...item.aliases]) all.add(key);
      for (const key of keys) alternatives.add(key);
      if (display !== name) deliver.add(display);
      return {item,name,display,keys};
    });
    const select = pred => before.filter(pred).map(row => row.item);
    assert.equal(index.names.size, new Set(before.map(r=>r.name)).size);
    assert.equal(index.aliases.size,alternatives.size);
    assert.equal(index.delivered.size,deliver.size);
    for (const key of alternatives) {
      assert.deepEqual(ids(index.names.get(key) ?? []), ids(select(r=>r.name===key)));
      assert.deepEqual(ids(index.aliases.get(key)), ids(select(r=>r.keys.includes(key))));
    }
    assert.ok(deliver.size);
    for (const key of deliver) {
      assert.deepEqual(ids(index.delivered.get(key)), ids(select(r=>r.name!==key && r.display===key)));
      for (const ageYears of [8,14,35]) for (const sex of ["男","女"]) {
        const wanted = compact(splitTextbookDiseaseSubtype(key).disease).replace(/类病$/u, "");
        const old = select(r=>wanted.length>=2 && r.name!==wanted && r.display===wanted &&
          (r.item.bookKey!=="erke" || ageYears<14) &&
          !(sex==="男" && (r.item.bookKey==="fuke" || /妇|产科/u.test(r.item.department))) &&
          tcmDifferentialDiseaseFitsPatient(r.item.disease,{sex}));
        const visited = old.slice(0,1);
        assert.deepEqual(ids(sectionsDeliveredAs(key,[],{sex,ageYears})),ids(old));
        assert.deepEqual(ids(sectionsDeliveredAs(key,visited,{sex,ageYears})),ids(old.slice(1)));
      }
    }
    for (const label of ["","疖","疣","痈","症","类病","血证（鼻衄）","鼻衄","合成病名","  血 证  ","咳嗽类病"]) all.add(label);
    for (const name of [...all].filter(x=>x.length>=2).slice(0,50)) all.add("合成"+name);
    const scan = (name,age) => {
      const split=splitTextbookDiseaseSubtype(name);
      const parent=split.subtype?split.disease:subtypeParentDisease(name);
      const wanted=compact(parent||name).replace(/类病$/u,"");
      if (!wanted) return [];
      const order=bookOrderFor(age);
      const exact=select(r=>r.keys.includes(wanted));
      if (wanted.length<2 && !exact.length) return [];
      const loose=exact.length?exact:select(r=>r.name.length>=2 && (r.name.includes(wanted)||wanted.includes(r.name)));
      const rank=key=>order.includes(key)?order.indexOf(key):order.length;
      return loose.sort((a,b)=>rank(a.bookKey)-rank(b.bookKey)||a.disease.localeCompare(b.disease));
    };
    for (const age of [undefined,13,14,45]) for (const name of all) {
      const found=diseasesNamed(name,age);
      const reference=ids(scan(name,age));
      assert.deepEqual(ids(found),reference);
      found.length=0;
      assert.deepEqual(ids(diseasesNamed(name,age)),reference,"返回数组必须隔离");
    }
    for (const key of alternatives) assert.deepEqual(ids(index.aliases.get(key)),ids(select(r=>r.keys.includes(key))));
    // 用独立逐行谓词核对两个可检索名称、同名歧义和教材范围，比较行本身及顺序。
    const { SYNDROME_LOOKUP:syndromes, CANDIDATE_BOOK_PRIORITY:priority, syndromeCore:core,
      COMPOSITE_SYNDROME_RULES:composites, elementPromotionSource:promotion, elementClosureSource:closure } = api.inspectSectionLookup();
    const eligible = DISEASES.filter(d=>priority[d.bookKey]<=1).flatMap(d=>d.rows);
    const labels = eligible.map(row=>({row, name:core(row.syndromeName), label:core(row.syndrome)}));
    const names = new Set(labels.flatMap(item=>[item.name,item.label]));
    assert.equal(syndromes.owners.size,names.size);
    let ambiguous=0, duplicates=0;
    for (const name of names) {
      const expected=labels.filter(item=>item.name===name || item.label===name).map(item=>item.row);
      const got=syndromes.owners.get(name);
      assert.equal(got.length,expected.length);
      for (const [i,row] of expected.entries()) assert.equal(got[i],row);
      if(new Set(expected.map(row=>row.disease)).size>1) ambiguous++;
      if(expected.some(row=>core(row.syndrome)===core(row.syndromeName))) duplicates++;
    }
    assert.ok(ambiguous>0 && duplicates>0 && eligible.length<DISEASES.flatMap(d=>d.rows).length);
    const rules = [...composites,...promotion.rules];
    const targets = new Set(rules.map(rule=>core(rule.composite)));
    assert.equal(syndromes.primaries.size,targets.size);
    for(const target of targets) {
      const expected=new Set(rules.filter(rule=>core(rule.composite)===target).flatMap(rule=>rule.primary.map(core)));
      assert.deepEqual(syndromes.primaries.get(target),expected);
    }
    const qualified = new Set(closure.qualifiedComposites.map(rule=>core(rule.to)));
    assert.equal(syndromes.qualified.size,qualified.size);
    for(const target of qualified) {
      const first=closure.qualifiedComposites.find(rule=>core(rule.to)===target);
      assert.equal(syndromes.qualified.get(target),core(first.from));
    }
    console.log("证型目录对照",JSON.stringify({rows:eligible.length,keys:names.size,ambiguous,duplicates,composites:targets.size,qualified:qualified.size}));
    console.log("教材目录对照", {sections:DISEASES.length, names:all.size, aliases:alternatives.size, delivered:deliver.size});
  });
  Object.assign(process.env, {
    AI_TEXT_PROVIDER: "openai-compatible",
    OPENAI_API_KEY: "test-key",
    OPENAI_BASE_URL: "https://api.deepseek.com",
    OPENAI_MODEL: "deepseek-flash",
    CONTROLLED_TERMINOLOGY_MODEL: "deepseek-flash",
    CDSS_MODEL_CALL_MEMO: "false",
  });
  for (const key of ["CDSS_PIPELINE", "CDSS_V2_M03_RETRIEVAL_TRIM", "CDSS_V2_M03_RETRIEVAL_MERGE", "CDSS_SMALL_TASK_MEMO", "CDSS_JINGFANG_PATTERN_PICK", "CDSS_TEXTBOOK_DISEASE_PICK"]) delete process.env[key];
  const lib = (name) => jiti.import(resolve(ROOT, `src/lib/${name}.ts`));
  const types = await lib("diagnosis-types");
  const memo = await lib("small-task-memo.server");
  const textbookModule = await lib("textbook-disease-pick.server");
  const jingfangModule = await lib("jingfang-pattern-pick.server");
  const mergedModule = await lib("m03-knowledge-retrieval.server");

  const state = () => types.normalizeCaseStateInput({
    id: "g7-m03-retrieval", chiefComplaint: "怕风、出汗2天", patient: { sex: "男", age: 35 },
    symptoms: { 现病史: "2天前受凉后发热，体温37.8℃，出汗多，一吹风就觉得冷，头痛，鼻子呼呼响，没有咳嗽。" }, pulse: "脉浮缓", conversation: [],
  });
  const redFlagState = () => ({ ...state(), safetyGate: { status: "red_flag", redFlags: ["测试红旗"] } });
  const STRONG = [{ pattern: "桂枝汤证", evidence: [{ quote: "出汗多", symptom: "汗出" }, { quote: "一吹风就觉得冷", symptom: "恶风" }, { quote: "鼻子呼呼响", symptom: "鼻鸣" }] }];
  // 两条都是泛化症状：过得了首问的逐字核对，却凑不够任何方证。
  const WEAK = [{ pattern: "桂枝汤证", evidence: [{ quote: "发热", symptom: "发热" }, { quote: "头痛", symptom: "头痛" }] }];
  const reply = (content) => new Response(JSON.stringify({ id: "t", object: "chat.completion", model: "deepseek-flash", choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }), { headers: { "content-type": "application/json" } });
  // 合并请求的系统消息里逐字带着另两项的规则，所以先认合并。
  const kindOf = (system) => system.startsWith("你在同一次回答里完成下面") ? "merged"
    : system.includes("症状对应核对器") ? "check"
    : system.includes("中医经方方证检索器") ? "jingfang"
    : system.includes("中医教材目录检索器") ? "textbook" : "other";
  /** behavior: { patterns, mergedContent?, fail? }。返回各类请求的先后与请求体。 */
  function stubModel(behavior) {
    const log = { kinds: [], bodies: [] };
    globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(init.body);
      const kind = kindOf(body.messages[0].content);
      log.kinds.push(kind);
      log.bodies.push(body);
      // 上游报错用 400（SDK 对连接错误会自动重试同一请求，400 不重试，计数才是「我们发了几种请求」）。
      if (behavior.fail === kind) return new Response(JSON.stringify({ error: { message: "stub upstream failure" } }), { status: 400, headers: { "content-type": "application/json" } });
      if (kind === "textbook") return reply(JSON.stringify({ diseases: ["感冒"] }));
      if (kind === "jingfang") return reply(JSON.stringify({ patterns: behavior.patterns }));
      if (kind === "check") {
        const input = JSON.parse(body.messages[1].content);
        return reply(JSON.stringify({ verdicts: input.pairs.map((pair) => ({ id: pair.id, match: "same" })) }));
      }
      if (kind === "merged") return reply(behavior.mergedContent ?? JSON.stringify({ textbookDiseases: ["感冒"], jingfangPatterns: behavior.patterns }));
      throw new Error(`unexpected model request: ${body.messages[0].content.slice(0, 40)}`);
    };
    return log;
  }
  const withEnv = async (env, run) => {
    const saved = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
    Object.assign(process.env, env);
    memo.resetSmallTaskMemoForTests();
    try { return await run(); } finally {
      for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    }
  };
  const MERGE_ON = { CDSS_PIPELINE: "v2", CDSS_V2_M03_RETRIEVAL_MERGE: "on" };
  const originalInfo = console.info;
  const SLIM = { CDSS_PIPELINE: "v2", CDSS_V2_M03_SLIM_PROMPT: "on" };
  const OLD = { CDSS_PIPELINE: "v1" };
  const SLIM_OFF = { ...SLIM, CDSS_V2_M03_SLIM_PROMPT: "off" };
  await check("7.0a 检索目录逐格可逆，保留受限人群、教材对照关系、单症标记和全部主症，不解析病历中的分隔符", async () => {
    const { textbookRows, patternRows } = await lib("m03-retrieval-tables");
    assert.equal(textbookRows(["甲"], { 甲: ["乙|丙"] }), undefined);
    assert.equal(patternRows([{ pattern: "甲|乙", symptoms: ["丙"] }]), undefined);
    let oldChars = 0, slimChars = 0;
    for (const age of [5,17,18,40,76]) for (const sex of ["女", "男", undefined]) {
      const value = state();
      value.patient = { ...value.patient, sex, age };
      value.chiefComplaint += "|甲|乙";
      const messages = async () => [
        textbookModule.buildTextbookDiseasePickRequest(value).messages,
        jingfangModule.buildJingfangPickMessages(value, value.chiefComplaint),
      ];
      const original = await withEnv(OLD, messages);
      const compact = await withEnv(SLIM, messages);
      assert.deepEqual(await withEnv(SLIM_OFF, messages), original);
      for (const i of [0,1]) {
        assert.ok(compact[i][0].content.includes("|"));
        const payload = JSON.parse(compact[i][1].content);
        if (!i) {
          const names = [], crosswalk = {};
          for (const row of payload.textbookDiseaseNames) {
            const [name, ...equivalents] = row.split("|");
            names.push(name);
            if (equivalents.length) crosswalk[name] = equivalents;
          }
          payload.textbookDiseaseNames = names;
          payload.westernEquivalents = crosswalk;
        } else {
          payload.patterns = payload.patterns.map(row => {
            const [pattern, note, ...symptoms] = row.split("|");
            return { pattern, ...(note ? {note} : {}), symptoms };
          });
        }
        assert.deepEqual(payload, JSON.parse(original[i][1].content));
        const chars = list => list.map(m => m.content).join("\n").length;
        assert.ok(chars(compact[i]) < chars(original[i]));
        oldChars += chars(original[i]);
        slimChars += chars(compact[i]);
      }
    }
    console.log("检索清单 15 组输入字符数", oldChars, slimChars);
  });
  await check("7.0b 证候重排逐格可逆，拒绝错号、重复号、原编号混入以及分值越界，还原原编号后再排同分", async () => {
    const rerank = await lib("syndrome-hypothesis-rerank.server");
    const current = types.normalizeCaseStateInput({ ...state(), chiefComplaint: "失眠伴心悸、口苦、目赤，头晕头痛，心烦易怒，胸闷，乏力，纳差，腹胀，便溏，畏寒怕冷，腰酸膝软，盗汗" });
    const run = async (env, foreignId) => withEnv({ ...env, SYNDROME_HYPOTHESIS_RERANK: "true" }, async () => {
      let request;
      globalThis.fetch = async (_url, init) => {
        request = JSON.parse(init.body).messages;
        const rows = JSON.parse(request[1].content).candidates;
        const id = i => rows[i].syndromeId ?? rows[i][0];
        return reply(JSON.stringify({rankings:[
          { syndromeId:id(1), relevance:0.9 }, { syndromeId:id(0), relevance:0.9 },
          { syndromeId:id(0), relevance:0.8 }, { syndromeId:"s0", relevance:1 },
          { syndromeId:"s12345", relevance:1 }, { syndromeId:id(2), relevance:1.1 },
          { syndromeId:foreignId ?? "TCM-SYNDROME-invalid", relevance:1 },
        ]}));
      };
      const output = await rerank.rerankSyndromeHypothesesForFormulaRecall(current);
      assert.ok(request);
      return { output, request };
    });
    const a = await run(OLD);
    const foreignId = JSON.parse(a.request[1].content).candidates[2].syndromeId;
    const b = await run(SLIM, foreignId);
    assert.deepEqual(await run(SLIM_OFF), a);
    const big = JSON.parse(a.request[1].content);
    const small = JSON.parse(b.request[1].content);
    assert.ok(small.candidates.length >= 3);
    assert.ok(b.request[1].content.length < a.request[1].content.length / 2);
    console.log("证候重排输入正文字符数",a.request[1].content.length,b.request[1].content.length);
    small.candidates = small.candidates.map(([id, canonical, deterministicMatchedAxes, deterministicCoverage], i) => {
      assert.equal(id, "s" + (i + 1));
      return { syndromeId:big.candidates[i].syndromeId, canonical, deterministicMatchedAxes, deterministicCoverage };
    });
    assert.deepEqual(small, big);
    assert.equal(a.output.length, 2);
    assert.deepEqual(b.output, a.output);
  });

  await check("7.1 v2 trim：首问证据凑不够任何方证时不发核对，结果与 v1 相同（空），v1 照发两次", async () => {
    const v1 = await withEnv({ CDSS_PIPELINE: "v1" }, async () => {
      const log = stubModel({ patterns: WEAK });
      return { picks: await jingfangModule.pickJingfangPatternsForCase(state()), log };
    });
    const skipped = [];
    console.info = (...args) => { if (String(args[0]).includes("jingfang_evidence_check_skipped")) skipped.push(args[1]); };
    const v2 = await withEnv(SLIM_OFF, async () => {
      const log = stubModel({ patterns: WEAK });
      return { picks: await jingfangModule.pickJingfangPatternsForCase(state()), log };
    }).finally(() => { console.info = originalInfo; });
    assert.deepEqual(v1.picks, []);
    assert.deepEqual(v2.picks, v1.picks, "交付结果相同");
    assert.deepEqual(v1.log.kinds, ["jingfang", "check"], "v1 不变");
    assert.deepEqual(v2.log.kinds, ["jingfang"], "v2 少发一次核对");
    assert.deepEqual(skipped, [{ candidates: 1, pairs: 2 }], "只记条数");
    assert.deepEqual(v2.log.bodies[0], v1.log.bodies[0], "首问请求逐字相同");
  });
  await check("7.2 反例：证据够数时 v2 照发核对、照出方证；trim 关着时凑不够也照发", async () => {
    const strong = await withEnv({ CDSS_PIPELINE: "v2" }, async () => {
      const log = stubModel({ patterns: STRONG });
      return { picks: await jingfangModule.pickJingfangPatternsForCase(state()), log };
    });
    assert.deepEqual(strong.log.kinds, ["jingfang", "check"]);
    assert.deepEqual(strong.picks.map((item) => item.patternName), ["桂枝汤证"]);
    const off = await withEnv({ CDSS_PIPELINE: "v2", CDSS_V2_M03_RETRIEVAL_TRIM: "off" }, async () => {
      const log = stubModel({ patterns: WEAK });
      return { picks: await jingfangModule.pickJingfangPatternsForCase(state()), log };
    });
    assert.deepEqual(off.log.kinds, ["jingfang", "check"]);
    assert.deepEqual(off.picks, []);
  });
  const separateRun = (patterns, env = { CDSS_PIPELINE: "v2" }) => withEnv(env, async () => {
    const log = stubModel({ patterns });
    const current = state();
    const [textbookDiseasePicks, jingfangPatternPicks] = await Promise.all([
      textbookModule.pickTextbookDiseasesForCase(current), jingfangModule.pickJingfangPatternsForCase(current),
    ]);
    return { result: { textbookDiseasePicks, jingfangPatternPicks }, log };
  });
  const mergedRun = (behavior, env = MERGE_ON, build = state) => withEnv(env, async () => {
    const log = stubModel(behavior);
    const started = mergedModule.startMergedM03Retrieval(build());
    const result = { textbookDiseasePicks: await started.textbookDiseasePicks, jingfangPatternPicks: await started.jingfangPatternPicks };
    return { result, log };
  });
  await check("7.3 合并发：模型给出同样的两项回答时结果与分开发逐项相同，两次调用变一次，核对照发", async () => {
    const separate = await separateRun(STRONG);
    const merged = await mergedRun({ patterns: STRONG });
    assert.deepEqual(merged.result, separate.result);
    assert.deepEqual([...separate.log.kinds].sort(), ["check", "jingfang", "textbook"]);
    assert.deepEqual(merged.log.kinds, ["merged", "check"]);
    assert.equal(merged.result.jingfangPatternPicks.length, 1);
    // 各项规则逐字并入、输入原样并入
    const current = state();
    const system = merged.log.bodies[0].messages[0].content;
    const user = JSON.parse(merged.log.bodies[0].messages[1].content);
    const textbook = await withEnv(MERGE_ON, async () => textbookModule.buildTextbookDiseasePickRequest(current));
    const jingfang = await withEnv(MERGE_ON, async () => jingfangModule.jingfangPickRequest(current));
    for (const rules of [textbook.messages[0].content, jingfang.messages[0].content]) assert.ok(system.includes(rules));
    assert.deepEqual(Object.keys(user), ["textbookDiseases", "jingfangPatterns"]);
    assert.deepEqual(user.textbookDiseases, JSON.parse(textbook.messages[1].content));
    assert.deepEqual(user.jingfangPatterns, JSON.parse(jingfang.messages[1].content));
    assert.equal(merged.log.bodies[0].temperature, 0);
    assert.equal(merged.log.bodies[0].max_tokens, 120 + 500 + 60, "输出上限是两项各自上限之和");
    assert.deepEqual(merged.log.bodies[1], separate.log.bodies[separate.log.kinds.indexOf("check")], "证据对核对的请求与分开发逐字相同");
  });
  await check("7.4 合并发的闭集与逐字核对照旧：清单外的病名、病历里没有的引文、清单外的方证都被丢弃", async () => {
    const merged = await mergedRun({ patterns: STRONG, mergedContent: JSON.stringify({
      textbookDiseases: ["不在清单里的病", "感冒"],
      jingfangPatterns: [{ pattern: "桂枝汤证", evidence: [{ quote: "病历里没有这句", symptom: "汗出" }, { quote: "一吹风就觉得冷", symptom: "恶风" }] }, { pattern: "清单外方证", evidence: [] }],
    }) });
    assert.ok(!merged.result.textbookDiseasePicks.includes("不在清单里的病"));
    assert.deepEqual(merged.result.jingfangPatternPicks, [], "只剩一条逐字证据，凑不够");
  });
  await check("7.5 合并调用上游报错、不是 JSON：两项一起按没有结果降级，不另补发分开的请求；失败不入缓存", async () => {
    const baseline = await withEnv({ CDSS_PIPELINE: "v2", CDSS_TEXTBOOK_DISEASE_PICK: "false" }, async () => {
      stubModel({ patterns: STRONG });
      return textbookModule.pickTextbookDiseasesForCase(state());
    });
    for (const behavior of [{ patterns: STRONG, fail: "merged" }, { patterns: STRONG, mergedContent: "不是 JSON" }]) {
      const degraded = await mergedRun(behavior);
      assert.deepEqual(degraded.log.kinds, ["merged"], "不补发分开的请求");
      assert.deepEqual(degraded.result.jingfangPatternPicks, []);
      assert.deepEqual(degraded.result.textbookDiseasePicks, baseline, "教材选病退回没有模型结果时的确定性候选");
    }
    await withEnv(MERGE_ON, async () => {
      const failing = stubModel({ patterns: STRONG, fail: "merged" });
      await mergedModule.startMergedM03Retrieval(state()).jingfangPatternPicks;
      const recovered = stubModel({ patterns: STRONG });
      const started = mergedModule.startMergedM03Retrieval(state());
      assert.equal((await started.jingfangPatternPicks).length, 1, "恢复后重新得到结果");
      assert.deepEqual(failing.kinds, ["merged"]);
      assert.deepEqual(recovered.kinds, ["merged", "check"]);
    });
  });
  await check("7.6 两种发法的结果互不回放；同一发法内预取与正式调用并入同一次请求", async () => {
    await withEnv(MERGE_ON, async () => {
      const log = stubModel({ patterns: STRONG });
      const first = mergedModule.startMergedM03Retrieval(state());
      const second = mergedModule.startMergedM03Retrieval(state());
      await Promise.all([first.textbookDiseasePicks, first.jingfangPatternPicks, second.textbookDiseasePicks, second.jingfangPatternPicks]);
      assert.deepEqual(log.kinds, ["merged", "check"], "两次发起只发一组请求");
      // 不清缓存，改用分开发：必须自己发请求，读不到合并发的结果。
      const current = state();
      await Promise.all([textbookModule.pickTextbookDiseasesForCase(current), jingfangModule.pickJingfangPatternsForCase(current)]);
      assert.deepEqual([...log.kinds.slice(2)].sort(), ["check", "jingfang", "textbook"]);
      // 再回到合并发：读得到合并发自己的缓存，不再请求。
      const again = mergedModule.startMergedM03Retrieval(state());
      await Promise.all([again.textbookDiseasePicks, again.jingfangPatternPicks]);
      assert.equal(log.kinds.length, 5);
    });
  });
  await check("7.7 只有一项适用时照旧单独发：红旗病例不选经方，只发教材选病；教材选病关着时只发经方两步", async () => {
    const redFlag = await mergedRun({ patterns: STRONG }, MERGE_ON, redFlagState);
    assert.deepEqual(redFlag.log.kinds, ["textbook"], "请求与分开发相同，不发合并调用");
    assert.deepEqual(redFlag.result.jingfangPatternPicks, []);
    const separateTextbook = await withEnv({ CDSS_PIPELINE: "v2" }, async () => {
      const log = stubModel({ patterns: STRONG });
      await textbookModule.pickTextbookDiseasesForCase(redFlagState());
      return log;
    });
    assert.deepEqual(redFlag.log.bodies[0], separateTextbook.bodies[0], "与不开合并时的教材选病请求逐字相同");
    const jingfangOnly = await mergedRun({ patterns: STRONG }, { ...MERGE_ON, CDSS_TEXTBOOK_DISEASE_PICK: "false" });
    assert.deepEqual(jingfangOnly.log.kinds, ["jingfang", "check"]);
    assert.deepEqual(jingfangOnly.result.jingfangPatternPicks.map((item) => item.patternName), ["桂枝汤证"]);
  });

  const jointEnv = { ...MERGE_ON, CDSS_V2_M03_RETRIEVAL_MERGE: "joint" };
  const recallModule = await lib("formula-recall-normalization.server");
  const rankModule = await lib("syndrome-hypothesis-rerank.server");
  const neg = new Set();
  const allParts = { textbookDiseases: ["感冒"], jingfangPatterns: STRONG, searchTerms: "恶风，汗出",
    syndromeRanking: [{ syndromeId: "s1", relevance: 0.7 }, { syndromeId: "s0", relevance: 1 }, { syndromeId: "s2", relevance: 1.2 }] };
  const jointRun = async (current = state(), signal) => {
    const result = mergedModule.startJointM03Retrieval(current, neg, signal);
    return Object.fromEntries(await Promise.all(Object.entries(result).map(async ([k, v]) => [k, await v])));
  };
  await check("7.8 四项检索读取原始输入，使用原解析器、原始候选 ID 和独立证据复核", async () => {
    const separate = await separateRun(STRONG);
    await withEnv(jointEnv, async () => {
      const log = stubModel({ mergedContent: JSON.stringify(allParts) });
      const current = state();
      const res = await jointRun(current);
      assert.deepEqual(log.kinds, ["merged", "check"]);
      const [system, user] = log.bodies[0].messages.map(m => m.content);
      const input = JSON.parse(user);
      assert.deepEqual(Object.keys(input), ["textbookDiseases", "jingfangPatterns", "searchTerms", "syndromeRanking"]);
      const recall = recallModule.formulaRecallRequest(current);
      const rank = rankModule.syndromeRerankRequest(current, neg);
      for (const msg of [recall.system, rank.messages[0].content]) assert.ok(system.includes(msg));
      assert.equal(input.searchTerms.text, recall.userContent);
      assert.deepEqual(input.syndromeRanking, JSON.parse(rank.messages[1].content));
      assert.equal(log.bodies[0].max_tokens, 120 + 500 + 60 + 128 + 500);
      assert.deepEqual(res.textbookDiseasePicks, separate.result.textbookDiseasePicks);
      assert.deepEqual(res.jingfangPatternPicks, separate.result.jingfangPatternPicks);
      assert.deepEqual(log.bodies[1], separate.log.bodies[separate.log.kinds.indexOf("check")]);
      assert.equal(res.formulaRecallHint, "恶风、汗出");
      assert.deepEqual(res.syndromeHypothesisRerank, [{ syndromeId: rank.ids.get("s1"), relevance: 0.7 }]);
      assert.ok(!rank.ids.has("s0"));
      assert.deepEqual(await jointRun(), res);
      assert.deepEqual(log.kinds, ["merged", "check"]);
      const added = { ...current, conversation: [{ role: "user", content: "又补充了头痛" }] };
      await jointRun(added);
      assert.deepEqual(log.kinds, ["merged", "check", "merged", "check"]);
      assert.notEqual(log.bodies[0].messages[1].content, log.bodies[2].messages[1].content);
      await mergedModule.startMergedM03Retrieval(current).jingfangPatternPicks;
      assert.deepEqual(log.kinds.slice(4), ["merged", "check"]);
    });
  });
  await check("7.9 畸形、缺段与失败不能污染恢复后的同输入，问答间隔离", async () => {
    for (const bad of [{ fail: "merged" }, { mergedContent: "[]" }, { mergedContent: JSON.stringify({
      textbookDiseases: ["不存在的章节"], jingfangPatterns: [], searchTerms: {}, syndromeRanking: [{}],
    }) }]) await withEnv(jointEnv, async () => {
      const log = stubModel(bad);
      const empty = await jointRun();
      assert.deepEqual(log.kinds, ["merged"]);
      assert.equal(empty.formulaRecallHint, "");
      assert.deepEqual(empty.syndromeHypothesisRerank, []);
      assert.deepEqual(empty.jingfangPatternPicks, []);
      assert.ok(!empty.textbookDiseasePicks.includes("不存在的章节"));
      const ok = stubModel({ mergedContent: JSON.stringify(allParts) });
      assert.equal((await jointRun()).jingfangPatternPicks.length, 1);
      assert.deepEqual(ok.kinds, ["merged", "check"]);
    });
  });
  await check("7.10 各项关闭或不适用时，未请求的回答不能注入", async () => {
    await withEnv({ ...jointEnv, CDSS_JINGFANG_PATTERN_PICK: "false", SYNDROME_HYPOTHESIS_RERANK: "false" }, async () => {
      const log = stubModel({ mergedContent: JSON.stringify(allParts) });
      const res = await jointRun();
      assert.deepEqual(log.kinds, ["merged"]);
      assert.deepEqual(Object.keys(JSON.parse(log.bodies[0].messages[1].content)), ["textbookDiseases", "searchTerms"]);
      assert.deepEqual(res.syndromeHypothesisRerank, []);
      assert.deepEqual(res.jingfangPatternPicks, []);
    });
    await withEnv({ ...jointEnv, CDSS_TEXTBOOK_DISEASE_PICK: "false", SYNDROME_HYPOTHESIS_RERANK: "false",
      FORMULA_RECALL_NORMALIZATION: "false" }, async () => {
      const log = stubModel({ patterns: STRONG });
      assert.equal((await jointRun()).jingfangPatternPicks.length, 1);
      assert.deepEqual(log.kinds, ["jingfang", "check"]);
    });
    await withEnv(jointEnv, async () => {
      const log = stubModel({ mergedContent: JSON.stringify(allParts) });
      await jointRun(state(), AbortSignal.abort());
      assert.deepEqual(log.kinds, []);
      const res = await jointRun(redFlagState());
      assert.deepEqual(res.jingfangPatternPicks, []);
      assert.deepEqual(log.kinds, ["merged"]);
      assert.ok(!Object.hasOwn(JSON.parse(log.bodies[0].messages[1].content), "jingfangPatterns"));
    });
  });
}

console.log(JSON.stringify({ suite: "rebuild-g7-m03-retrieval", heavy: HEAVY, mutation: MUTATION || null, cases, failures: process.exitCode ? "see above" : 0 }));
