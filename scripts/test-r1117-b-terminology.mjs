// 第一一七轮 B3：术语归一「几乎每例都答 none」。成因是成药临床概念那两项（结论串、病历原文）——每例独有、进不了缓存、候选是全部概念、
// 题面问的是「语义等价」。本套件钉住：
//   T1 缺省（always）与改动前同一份请求：两项照问、候选是全部概念；开关写别的值与不写相同；每次归一记一行遥测（只有计数）。
//   T2 backstop：概念表从病历肯定的内容里读得出概念时两项都不问；其余术语都命中缓存时一次闭集调用都不发、不回调 onModelRequest。
//   T3 backstop：口语病历（概念表一个都读不出）两项照问，请求与缺省逐字节相同（兜底用途保住）。
//   T4 backstop：概念词只出现在否认里（否认胸痛、无咳嗽）不算读得出，照问。
//   T5 backstop 不动别的术语：主证候、西医主诊断照问照采照缓存（医生确认动作要的两项）；探活照常。
//   T6 判据只有一处：读不读得出概念用 medicine-clinical-concepts 的 caseTextHasMedicineClinicalConcept（与中成药检索病例侧同一判据）。
//   T7 开关登记、遥测不带病历文字。
// 用法：node --max-old-space-size=1536 scripts/test-r1117-b-terminology.mjs
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createJiti } from "jiti";

const origin = process.cwd();
const scratch = mkdtempSync(path.join(os.tmpdir(), "r1117-b3-"));
Object.assign(process.env, {
  NODE_ENV: "test", AI_TEXT_PROVIDER: "openai-compatible", OPENAI_API_KEY: "stub", OPENAI_BASE_URL: "https://api.deepseek.com",
  OPENAI_MODEL: "deepseek-flash", CONTROLLED_TERMINOLOGY_MODEL: "deepseek-flash", BAILIAN_QWEN_API_KEY: "stub",
  CDSS_MODEL_CALL_MEMO: "false", CDSS_SMALL_TASK_MEMO: "false", CDSS_DECISION_MODEL: "off",
  CONTROLLED_TERMINOLOGY_CACHE_PATH: path.join(scratch, "terminology.json"),
});
delete process.env.CDSS_TERMINOLOGY_CONCEPT_TARGETS;
delete process.env.CDSS_DECISION_ROLES;

const jiti = createJiti(import.meta.url, { alias: { "@": `${origin}/src`, "server-only": `${origin}/node_modules/next/dist/compiled/server-only/empty.js` } });
const lib = (name) => jiti.import(`${origin}/src/lib/${name}.ts`);
const terminology = await lib("controlled-semantic-normalization.server");
const concepts = await lib("medicine-clinical-concepts");
const polarity = await lib("clinical-polarity");

const requests = [];
let reply = (targets) => ({ decisions: targets.map((target) => ({ key: target.key, candidateId: null, confidence: 0.2 })) });
globalThis.fetch = async (_url, init) => {
  const body = JSON.parse(init.body);
  const user = body.messages.at(-1).content;
  const targets = JSON.parse(user.slice(user.lastIndexOf("\n") + 1));
  requests.push({ raw: init.body, targets });
  return Response.json({ choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(reply(targets)) }, finish_reason: "stop" }] });
};
const logs = [];
const print = console.log;
console.info = console.warn = (...args) => { logs.push(args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(" ")); };
const telemetry = () => logs.filter((line) => line.startsWith("[tcm-cdss:telemetry] terminology_call ")).map((line) => JSON.parse(line.slice(line.indexOf("{"))));

let passed = 0, failures = 0, serial = 0;
const check = async (name, run) => {
  requests.length = logs.length = 0;
  reply = (targets) => ({ decisions: targets.map((target) => ({ key: target.key, candidateId: null, confidence: 0.2 })) });
  delete process.env.CDSS_TERMINOLOGY_CONCEPT_TARGETS;
  try { await run(); passed += 1; print(`✓ ${name}`); } catch (error) { failures += 1; print(`✗ ${name}\n   ${error?.stack?.split("\n").slice(0, 4).join("\n   ") || error}`); }
  finally { delete process.env.CDSS_TERMINOLOGY_CONCEPT_TARGETS; }
};

/** 每份辨证用不同的术语，免得上一项测试留下的缓存、未映射记忆影响这一项。 */
const diagnose = (overrides = {}) => {
  serial += 1;
  return {
    stage: "diagnose",
    overview: { primarySyndrome: `心肾不交夹痰证${serial}号`, overallPathogenesis: `水火失济第${serial}例，痰扰心神`, tcmDifferentials: [], recommendedFormulaNames: [] },
    pathogenesis: { locationDifferentiation: { items: [] }, natureDifferentiation: { items: [] } },
    therapy: { overallPrinciple: "", overallMethod: `交通心肾第${serial}法` },
    westernDiagnosis: { primary: { name: `睡眠问题${serial}型`, status: "考虑" }, differentials: [] },
    ...overrides,
  };
};
const wrap = (reasoning) => `<!-- DIAGNOSIS_JSON_START -->\n${JSON.stringify(reasoning)}\n<!-- DIAGNOSIS_JSON_END -->`;
const mappingsOf = (content) => JSON.parse(content.match(/<!-- DIAGNOSIS_JSON_START -->\s*([\s\S]*?)\s*<!-- DIAGNOSIS_JSON_END -->/u)[1]).terminologyMappings || [];
const conceptTargets = (request) => request.targets.filter((target) => target.namespace === "medicine_clinical_concept");
const annotate = (reasoning, narrative, onModelRequest) => terminology.annotateM03ControlledTerminology(wrap(reasoning), undefined, narrative, onModelRequest);

const STANDARD = "入睡困难3月，多梦易醒，心悸，偶有头晕。";
const COLLOQUIAL = "心窝子那块儿烧得慌，一天跑五六趟茅房，夜里翻来覆去。";
const DENIED_ONLY = "否认胸痛，无咳嗽，无发热，夜里翻来覆去。";

await check("T0 前提：三段病历的读法（概念表读得出、读不出、只在否认里出现）", () => {
  const states = (text) => concepts.caseTextHasMedicineClinicalConcept(polarity.affirmedClinicalText(text, "affirmed") || "");
  assert.equal(states(STANDARD), true);
  assert.equal(states(COLLOQUIAL), false);
  assert.equal(states(DENIED_ONLY), false);
  assert.equal(concepts.caseTextHasMedicineClinicalConcept(DENIED_ONLY), true, "前提：不看否认时字面上是读得出的");
});

await check("T1 缺省 always：两项照问、候选是全部概念；开关不写、写 always、写不认识的值请求逐字节相同；每次归一记一行遥测", async () => {
  const reasoning = diagnose();
  const bodies = [];
  for (const value of [undefined, "always", "BACKSTOP-typo", ""]) {
    if (value === undefined) delete process.env.CDSS_TERMINOLOGY_CONCEPT_TARGETS; else process.env.CDSS_TERMINOLOGY_CONCEPT_TARGETS = value;
    requests.length = 0;
    // 同一份辨证连问四次：先清掉「未映射」短时记忆带来的差别——每次换一份只差编号的术语不行（请求就不同了），所以用新进程级别的等价办法：
    // 未映射记忆只在模型作答后才记；这里让模型不作答（返回空 decisions），四次都会真的发请求。
    reply = () => ({ decisions: [] });
    await annotate(reasoning, STANDARD);
    assert.equal(requests.length, 1, String(value));
    bodies.push(requests[0].raw);
    const asked = conceptTargets(requests[0]);
    assert.deepEqual(asked.map((target) => target.candidates.length), [concepts.MEDICINE_CLINICAL_CONCEPTS.length, concepts.MEDICINE_CLINICAL_CONCEPTS.length], String(value));
    assert.equal(asked[1].input, STANDARD);
  }
  assert.ok(bodies.every((body) => body === bodies[0]), "四种写法的请求应逐字节相同");
  const [line] = telemetry();
  assert.deepEqual({ mode: line.conceptTargets, states: line.recordStatesConcept, conceptsAsked: line.conceptsAsked, called: line.called, answered: line.answered },
    { mode: "always", states: true, conceptsAsked: 2, called: true, answered: 0 });
  assert.equal(telemetry().length, 4);
});

await check("T2 backstop：概念表读得出概念时两项都不问；其余术语都命中缓存时一次闭集调用都不发、不回调 onModelRequest、正文原样返回映射", async () => {
  const reasoning = diagnose();
  // 先在缺省档让主证候、西医主诊断采纳并进缓存。
  reply = (targets) => ({ decisions: targets.map((target) => ({ key: target.key, candidateId: target.namespace === "medicine_clinical_concept" ? null : target.candidates[0].id, confidence: 0.93 })) });
  const first = mappingsOf(await annotate(reasoning, STANDARD));
  assert.deepEqual(first.map((item) => item.fieldPath).sort(), ["overview.primarySyndrome", "westernDiagnosis.primary.name"]);
  assert.equal(requests.length, 1);

  // 缺省档第二次：术语都命中缓存，但成药概念两项每例独有……这一例输入相同、模型刚答过 null，短时记忆里有，所以也不发。换一份病历原文就又要发。
  requests.length = 0;
  let notified = 0;
  await annotate(reasoning, `${STANDARD}另诉口干。`, () => { notified += 1; });
  assert.equal(requests.length, 1, "缺省档：只为成药概念那一项也要发一次调用");
  assert.deepEqual(requests[0].targets.map((target) => target.namespace), ["medicine_clinical_concept"]);
  assert.equal(notified, 1);

  process.env.CDSS_TERMINOLOGY_CONCEPT_TARGETS = "backstop";
  requests.length = logs.length = 0; notified = 0;
  const lean = mappingsOf(await annotate(reasoning, `${STANDARD}又诉口苦。`, () => { notified += 1; }));
  assert.equal(requests.length, 0, "backstop：一次闭集调用都不发");
  assert.equal(notified, 0);
  assert.deepEqual(lean.map(({ fieldPath, candidateId, cache }) => ({ fieldPath, candidateId, cache })),
    first.map(({ fieldPath, candidateId }) => ({ fieldPath, candidateId, cache: "hit" })));
  const [line] = telemetry();
  assert.deepEqual({ mode: line.conceptTargets, states: line.recordStatesConcept, conceptsAsked: line.conceptsAsked, called: line.called, cacheHits: line.cacheHits },
    { mode: "backstop", states: true, conceptsAsked: 0, called: false, cacheHits: 2 });
});

await check("T3 backstop：口语病历两项照问，请求与缺省逐字节相同；模型给出的概念照采（兜底用途保住）", async () => {
  const reasoning = diagnose();
  reply = () => ({ decisions: [] });
  await annotate(reasoning, COLLOQUIAL);
  const always = requests[0].raw;
  process.env.CDSS_TERMINOLOGY_CONCEPT_TARGETS = "backstop";
  requests.length = 0;
  reply = (targets) => ({ decisions: targets.map((target) => ({
    key: target.key, confidence: 0.9,
    candidateId: target.namespace === "medicine_clinical_concept" && target.input === COLLOQUIAL ? target.candidates.find((candidate) => candidate.canonical === "胃脘痛").id : null,
  })) });
  const mapped = mappingsOf(await annotate(reasoning, COLLOQUIAL));
  assert.equal(requests.length, 1);
  assert.equal(requests[0].raw, always, "兜底时的请求与缺省逐字节相同");
  assert.deepEqual(mapped.map(({ namespace, fieldPath, canonical }) => ({ namespace, fieldPath, canonical })),
    [{ namespace: "medicine_clinical_concept", fieldPath: "retrieval.medicineClinicalConcept.narrative", canonical: "胃脘痛" }]);
});

await check("T4 backstop：概念词只出现在否认里不算读得出，两项照问；没有病历原文时结论那一项照问", async () => {
  process.env.CDSS_TERMINOLOGY_CONCEPT_TARGETS = "backstop";
  await annotate(diagnose(), DENIED_ONLY);
  assert.equal(conceptTargets(requests[0]).length, 2);
  requests.length = 0;
  await annotate(diagnose(), "");
  assert.deepEqual(conceptTargets(requests[0]).map((target) => target.candidates.length), [concepts.MEDICINE_CLINICAL_CONCEPTS.length]);
});

await check("T5 backstop 不动别的术语：主证候、西医主诊断、鉴别、病位病性照问照采；探活照常", async () => {
  process.env.CDSS_TERMINOLOGY_CONCEPT_TARGETS = "backstop";
  const reasoning = diagnose({
    pathogenesis: { locationDifferentiation: { items: [`心肾${serial}区`] }, natureDifferentiation: { items: [`痰热${serial}类`] } },
  });
  reasoning.overview.tcmDifferentials = [{ syndrome: `肝火扰心样证${serial}` }];
  reasoning.westernDiagnosis.differentials = [{ name: `焦虑相关失眠${serial}` }];
  reply = (targets) => ({ decisions: targets.map((target) => ({ key: target.key, candidateId: target.candidates[0].id, confidence: 0.9 })) });
  const mapped = mappingsOf(await annotate(reasoning, STANDARD));
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].targets.map((target) => target.namespace).sort(), ["icd10", "icd10", "tcm_location", "tcm_nature", "tcm_syndrome", "tcm_syndrome"]);
  assert.deepEqual(mapped.map((item) => item.fieldPath).sort(), [
    "overview.primarySyndrome", "overview.tcmDifferentials.0.syndrome", "pathogenesis.locationDifferentiation.items.0",
    "pathogenesis.natureDifferentiation.items.0", "westernDiagnosis.differentials.0.name", "westernDiagnosis.primary.name",
  ]);
  // 探活用自己的题，不读这个开关。
  requests.length = 0;
  reply = (targets) => ({ decisions: targets.map((target) => ({ key: target.key, candidateId: target.candidates.find((candidate) => candidate.canonical === "痰火扰神")?.id ?? null, confidence: 0.95 })) });
  const probe = await terminology.probeControlledTerminologyModel();
  assert.equal(probe.ok, true, JSON.stringify(probe));
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].targets.map((target) => target.namespace), ["tcm_syndrome"]);
});

await check("T6 判据只有一处（性质）：backstop 问不问成药概念 ⇔ 概念表从病历肯定的内容里读不读得出，与中成药检索病例侧同一判据", async () => {
  const source = readFileSync(`${origin}/src/lib/controlled-semantic-normalization.server.ts`, "utf8");
  assert.equal(source.match(/caseTextHasMedicineClinicalConcept\(/gu).length, 1, "归一模块只经一处读概念表");
  assert.doesNotMatch(source, /\.casePattern\b/u, "归一模块不自带一份概念判据");
  process.env.CDSS_TERMINOLOGY_CONCEPT_TARGETS = "backstop";
  const pieces = ["入睡困难", "心窝子疼", "否认胸痛", "无咳嗽", "胃口差", "头晕", "夜里翻来覆去", "一天跑五六趟茅房", "未见皮疹", "口干", "咽痛", "不发热", "腰酸", "心慌"];
  let asked = 0, skipped = 0;
  for (let seed = 0; seed < 60; seed += 1) {
    const narrative = `${Array.from({ length: 2 + (seed % 4) }, (_, index) => pieces[(seed * 5 + index * 3) % pieces.length]).join("，")}。第${seed}份`;
    const affirmed = polarity.affirmedClinicalText(narrative, "affirmed") || "";
    // 与中成药检索病例侧同一读法：medicineIndicationMatcher 的病例侧概念为空 ⇔ 对任何说明书都不命中。
    const readable = concepts.MEDICINE_CLINICAL_CONCEPTS.some((concept) => concepts.matchingMedicineClinicalConcepts(affirmed, concept.key).length > 0 || concept.casePattern.test(affirmed));
    assert.equal(concepts.caseTextHasMedicineClinicalConcept(affirmed), readable, narrative);
    requests.length = 0;
    await annotate(diagnose(), narrative);
    const count = requests.length ? conceptTargets(requests[0]).length : 0;
    assert.equal(count, readable ? 0 : 2, `${narrative} → 问了 ${count} 项`);
    if (count) asked += 1; else skipped += 1;
  }
  assert.ok(asked >= 5 && skipped >= 5, `两种情形都要覆盖到：问 ${asked}、不问 ${skipped}`);
});

await check("T7 开关登记在覆盖文件清单与 .env.example；遥测只有计数，不带病历文字与术语", async () => {
  const registry = JSON.parse(readFileSync(`${origin}/scripts/audit/env-switch-registry.json`, "utf8"));
  assert.ok(registry.override.includes("CDSS_TERMINOLOGY_CONCEPT_TARGETS"));
  assert.match(readFileSync(`${origin}/.env.example`, "utf8"), /需写进覆盖文件 environment。\nCDSS_TERMINOLOGY_CONCEPT_TARGETS=always/u);
  reply = (targets) => ({ decisions: targets.map((target) => ({ key: target.key, candidateId: target.candidates[0].id, confidence: 0.9 })) });
  for (const mode of ["always", "backstop"]) {
    process.env.CDSS_TERMINOLOGY_CONCEPT_TARGETS = mode;
    // 病历原文每次不同（成药概念那一项的输入就是它，相同的会命中缓存）。
    await annotate(diagnose(), `${STANDARD}记录${mode}`);
    await annotate(diagnose(), `${COLLOQUIAL}记录${mode}`);
  }
  const lines = logs.filter((line) => line.includes("terminology_call"));
  assert.equal(lines.length, 4);
  for (const line of lines) assert.ok(!/[\u4e00-\u9fff]/u.test(line), line);
  const parsed = telemetry();
  assert.deepEqual(parsed.map((line) => [line.conceptTargets, line.recordStatesConcept, line.conceptsAsked]),
    [["always", true, 2], ["always", false, 2], ["backstop", true, 0], ["backstop", false, 2]]);
  for (const line of parsed) for (const key of ["targets", "cacheHits", "freshNoMapping", "called", "asked", "answered", "accepted", "candidates", "ms", "conceptsAccepted"]) assert.ok(key in line, key);
});

rmSync(scratch, { recursive: true, force: true });
print(`\nr1117-b-terminology: ${passed} 通过, ${failures} 失败`);
process.exit(failures ? 1 : 0);
