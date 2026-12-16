// 第一〇九轮（2026-12-16）：辨证模型写的成方，词面规则判「依据不足」时先交另一家模型核一次，核对通过就不剥成自拟方。
//
// 甲方 303 份真实病历里 139 份交付成自拟方，其中 39 份模型写的是成方（血虚寒凝用当归四逆汤、肠道气滞用六磨汤、咳嗽用止嗽散），
// 被「目录主治里要有本病字样」「功效要抽得出同一个治法词」两条字面判据剥掉。
//   1 哪些方送核：只有字面规则会剥、其余条件都满足的；教材有代表方的、寒热相反的、目录锁不住的不送。
//   2 核对结论怎么用：引文要出自病历；没有相符原文、摘出相反原文、答不可用、答不出来，都不放行。
//   3 放行只对这份病历、这首方生效；寒热相反、本例不宜的方照旧不锁。
//   4 签名核验通过的辨证结果锁的方，后面阶段不按字面重判；签名不对的不登记。
// 每条断言的反证记在 ~/runlogs/cdss-r109-20261216/cp/。

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createJiti } from "jiti";
import { answerNonModelRequest } from "./lib/local-model-endpoint.mjs";

let answer = () => ({}); const asked = [];
const server = createServer(async (req, res) => {
  if (await answerNonModelRequest(req, res)) return;
  let body = ""; for await (const chunk of req) body += chunk;
  const user = JSON.parse(JSON.parse(body).messages.at(-1).content); asked.push(user.formula.name);
  const reply = answer(user);
  if (reply === "fail") { res.writeHead(500); res.end("{}"); return; }
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ id: "x", object: "chat.completion", created: 1, model: "stub", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: typeof reply === "string" ? reply : JSON.stringify(reply) } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const base = `http://127.0.0.1:${server.address().port}/v1`;
Object.assign(process.env, {
  NODE_ENV: "test", CDSS_REQUIRE_API_AUTH: "true", CDSS_API_TOKEN: "synthetic-r1109-access-token",
  CDSS_API_CLIENT_ID: "r1109-client", CDSS_API_CUSTOMER_IDS: "r1109-clinic-a", CDSS_DEFAULT_CUSTOMER_ID: "r1109-clinic-a", CDSS_CUSTOMER_ID: "r1109-clinic-a",
  CDSS_CUSTOMER_JIT_ENABLED: "false", CASE_SNAPSHOT_ENCRYPTION_KEY: "synthetic-r1109-snapshot-key-0123456789", REASONING_CONTRACT_SIGNING_KEY: "synthetic-r1109-reasoning-key-at-least-32-characters",
  AI_TEXT_PROVIDER: "bailian-qwen", BAILIAN_QWEN_API_KEY: "stub", BAILIAN_QWEN_BASE_URL: base, BAILIAN_QWEN_MODEL: "qwen3.8-flash",
  OPENAI_API_KEY: "stub", OPENAI_BASE_URL: base, CDSS_TEXT_MODEL_ALLOWED_HOSTS: "127.0.0.1", CDSS_SMALL_TASK_MEMO: "false", CDSS_MODEL_CALL_MEMO: "false",
});
const jiti = createJiti(import.meta.url, { alias: { "@": `${process.cwd()}/src`, "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js` } });
const lib = (name) => jiti.import(`../src/lib/${name}`);
// 逐个载入：并行载入时 jiti 会把同一模块实例化两份，登记表就不是同一张。
const choice = await lib("m03-formula-choice-check.server.ts"), indications = await lib("tcm-formula-indications.ts"), provenance = await lib("tcm-formula-provenance.ts");
const signature = await lib("reasoning-contract-signature.ts"), safety = await lib("diagnosis-safety.ts"), terminology = await lib("reasoning-terminology.server.ts");

let cases = 0;
const check = async (name, run) => {
  cases += 1; const saved = [console.warn, console.info, console.error]; console.warn = console.info = () => {};
  try { await run(); } catch (error) { saved[2](`✗ ${name}\n  ${error instanceof Error ? error.stack || error.message : String(error)}`); process.exitCode = 1; } finally { [console.warn, console.info, console.error] = saved; }
};
const draft = (disease, syndrome, method, direction, extra = {}) => ({
  schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose",
  overview: { tcmDiseaseName: disease, primarySyndrome: syndrome, primarySyndromeResolution: "bounded", secondarySyndromes: [], recommendedFormulaDirection: direction, recommendedFormulaNames: [], ...extra },
  therapy: { overallMethod: method }, pathogenesis: { chain: [], summary: [] },
});
const COUGH = "主诉：咳嗽1周\n现病史：咳嗽，咽痒，咳少量白痰，无发热。";
const COLD = "主诉：手脚冷痛3年\n现病史：手脚冰凉疼痛，受冷加重，面色淡白。";
const names = (value, text) => choice.formulaChoicesNeedingCheck(value, text).map((item) => item.name);

await check("1.1 字面规则会剥、其余条件都满足的成方送核", () => {
  assert.deepEqual(names(draft("咳嗽", "风邪犯肺证", "疏风宣肺，化痰利咽", "止嗽散加减"), COUGH), ["止嗽散"]);
  assert.deepEqual(names(draft("痹证", "血虚寒凝证", "温经散寒，养血通络", "当归四逆汤加减"), COLD), ["当归四逆汤"]);
  const [question] = choice.formulaChoicesNeedingCheck(draft("痹证", "血虚寒凝证", "温经散寒，养血通络", "当归四逆汤加减"), COLD);
  assert.ok(question.ingredients.length >= 6 && question.source.includes("伤寒论"));
});

await check("1.2 不该送核的不送：教材有代表方、寒热相反、不认识的方、证候未定、字面已支持、三首以上、开关关掉", () => {
  assert.deepEqual(names(draft("咳嗽", "风寒袭肺证", "疏风散寒，宣肺止咳", "杏苏散加减"), COUGH), []);
  assert.deepEqual(names(draft("感冒", "外感风热证", "疏风清热", "桂枝汤加减"), COUGH), []);
  assert.deepEqual(names(draft("咳嗽", "风邪犯肺证", "疏风宣肺", "按已锁定病机与治法辨证组方"), COUGH), []);
  assert.deepEqual(names(draft("咳嗽", "风邪犯肺证", "疏风宣肺", "止嗽散加减", { primarySyndromeResolution: "unresolved" }), COUGH), []);
  assert.deepEqual(names(draft("泄泻", "脾胃不和证", "健脾化湿，理气和中", "参苓白术散加减"), "主诉：腹泻3天\n现病史：大便溏，日3次。"), []);
  assert.deepEqual(names(draft("咳嗽", "风邪犯肺证", "疏风宣肺", "止嗽散、三拗汤、杏苏散任选"), COUGH), []);
  process.env.CDSS_M03_FORMULA_CHOICE_CHECK = "false";
  try { assert.deepEqual(names(draft("咳嗽", "风邪犯肺证", "疏风宣肺，化痰利咽", "止嗽散加减"), COUGH), []); } finally { delete process.env.CDSS_M03_FORMULA_CHOICE_CHECK; }
});

const settled = (value, text) => provenance.withDeterministicFormulaReferences(structuredClone(value), text).overview;
const retained = (value, text) => {
  const content = `<!-- DIAGNOSIS_JSON_START -->${JSON.stringify(provenance.withDeterministicFormulaReferences(structuredClone(value), text))}<!-- DIAGNOSIS_JSON_END -->`;
  return JSON.parse(/START -->([\s\S]*)<!-- DIAGNOSIS_JSON_END/.exec(indications.enforceRetrievedM03FormulaSelection(content, [], text))[1]).overview;
};
const GOOD = { formulaTreats: "血虚寒凝，手足厥寒", matches: ["手脚冰凉疼痛", "受冷加重"], conflicts: [], reason: "病机相符", suitable: true };

await check("2.1 核对通过：方名留下并锁定；只对这份病历、这首方生效", async () => {
  const value = draft("痹证", "血虚寒凝证", "温经散寒，养血通络", "当归四逆汤加减");
  assert.deepEqual(retained(value, COLD).recommendedFormulaNames, []);
  answer = () => GOOD; asked.length = 0;
  await choice.admitModelFormulaChoices(JSON.stringify(value), { recordText: COLD, groundingTexts: [COLD] });
  assert.deepEqual(asked, ["当归四逆汤"]);
  assert.deepEqual(retained(value, COLD).recommendedFormulaNames, ["当归四逆汤"]);
  assert.match(retained(value, COLD).recommendedFormulaDirection, /当归四逆汤/);
  assert.equal(indications.namedFormulaPositiveSufficiencyIssue(retained(value, COLD) && { ...value, overview: retained(value, COLD) }, ["当归四逆汤"], COLD), undefined);
  assert.deepEqual(retained(value, `${COLD}另一份`).recommendedFormulaNames, []);
  assert.deepEqual(retained(draft("痹证", "血虚寒凝证", "温经散寒，养血通络", "活络效灵丹加减"), COLD).recommendedFormulaNames, []);
  asked.length = 0;
  await choice.admitModelFormulaChoices(JSON.stringify(value), { recordText: COLD, groundingTexts: [COLD] });
  assert.deepEqual(asked, [], "核过的不再问");
});

await check("2.2 不放行：答不可用、没有出自病历的相符表现、摘出了相反表现、答不出来、接口出错", async () => {
  const value = draft("咳嗽", "风邪犯肺证", "疏风宣肺，化痰利咽", "止嗽散加减");
  const ok = { formulaTreats: "风邪犯肺咳嗽", matches: ["咽痒"], conflicts: [], reason: "相符", suitable: true };
  const bad = [{ ...ok, suitable: false }, { ...ok, matches: ["痰黄黏稠"] }, { ...ok, matches: [] }, { ...ok, conflicts: ["咳少量白痰"] }, { matches: ["咽痒"] }, "不是JSON", "fail"];
  for (const [index, reply] of bad.entries()) {
    const text = COUGH + "编号" + index; answer = () => reply; asked.length = 0;
    await choice.admitModelFormulaChoices(JSON.stringify(value), { recordText: text, groundingTexts: [text] });
    assert.ok(asked.length >= 1, `第${index}种没有送核`);
    assert.deepEqual(retained(value, text).recommendedFormulaNames, [], `第${index}种`);
  }
  // 编出来的「相反表现」不算数。
  const text = COUGH + "编号虚构"; answer = () => ({ ...ok, conflicts: ["高热神昏"] });
  await choice.admitModelFormulaChoices(JSON.stringify(value), { recordText: text, groundingTexts: [text] });
  assert.deepEqual(retained(value, text).recommendedFormulaNames, ["止嗽散"]);
});

await check("3.1 放行不越过别的核对：寒热相反照旧不锁，本例不宜的方照旧不锁", () => {
  const text = "主诉：发热咽痛2天\n现病史：发热，咽痛，口渴，舌红苔黄。";
  indications.registerVerifiedFormulaChoice([text], ["桂枝汤", "止嗽散"]);
  assert.deepEqual(settled(draft("感冒", "外感风热证", "疏风清热", "桂枝汤加减"), text).recommendedFormulaNames, []);
  const value = draft("咳嗽", "风邪犯肺证", "疏风宣肺，化痰利咽", "止嗽散加减");
  assert.deepEqual(settled(value, text).recommendedFormulaNames, ["止嗽散"]);
  const barred = provenance.withDeterministicFormulaReferences(structuredClone(value), text, undefined, { barredHerb: () => true, activeBleeding: false }).overview;
  assert.deepEqual(barred.recommendedFormulaNames, []);
});

await check("4.1 签名核验通过的辨证结果锁的方，开方不按字面重判；改过内容（签名不对）的不登记", async () => {
  const diagnose = JSON.parse((await import("node:fs")).readFileSync("scripts/fixtures/r1022/case7-signed-m03-drift.json", "utf8")).prior;
  const state = (history) => terminology.normalizeCaseStateInput({ id: `r1109-${history.length}`, customerId: "r1109-clinic-a", chiefComplaint: "手脚冷痛3年", patient: { sex: "女", age: 40 }, symptoms: { 现病史: history }, conversation: [] });
  const base = { ...diagnose, overview: { ...diagnose.overview, tcmDiseaseName: "痹证", primarySyndrome: "血虚寒凝证", secondarySyndromes: [], recommendedFormulaDirection: "当归四逆汤加减", recommendedFormulaNames: ["当归四逆汤"], formulaSelectionMode: "single" }, therapy: { ...diagnose.therapy, overallMethod: "温经散寒，养血通络" } };
  const issue = (value, current) => indications.namedFormulaPositiveSufficiencyIssue(value, ["当归四逆汤"], safety.clinicalGroundingText(current));
  const current = state("手脚冰凉疼痛，受冷加重，面色淡白，冬天更明显。");
  const signed = signature.signDiagnoseReasoning(base, signature.buildDiagnoseContractSignatureContext(current));
  assert.ok(issue(signed, current), "核验前按字面判依据不足");
  const tampered = { ...signed, overview: { ...signed.overview, primarySyndrome: "肝肾亏虚证" } };
  assert.equal(signature.verifyDiagnoseReasoningSignature(tampered, current), false);
  const forged = { ...signed, contractSignature: signed.contractSignature.replace(/.$/u, (last) => (last === "a" ? "b" : "a")) };
  assert.equal(signature.verifyDiagnoseReasoningSignature(forged, current), false);
  assert.ok(issue(signed, current), "签名不对的不登记");
  assert.equal(signature.verifyDiagnoseReasoningSignature(signed, current), true);
  assert.equal(issue(signed, current), undefined);
  assert.ok(issue(signed, state("另一份病历，手脚冷。")), "别的病历不受影响");
});

await new Promise((done) => server.close(done));
if (process.exitCode) console.error("test:r1109-formula 失败"); else console.log(`test:r1109-formula 通过（${cases} 组）`);
