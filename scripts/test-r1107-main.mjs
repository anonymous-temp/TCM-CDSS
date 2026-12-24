// 第一〇七轮（2026-12-16）：甲方真实流量复核之后的整改。正式机 12/13–12/16 留存与回放的计数见 CLAUDE.md 第一〇七轮。
//
//   1 输入连续性（case-input-continuity.server.ts）：同一病例此前请求传过、这次漏传的病历栏补回；补回后辨证请求与「不回答」
//     预先算的那份同指纹。对照：现病史不同、租户不同、键在但为空、超过 30 分钟、没有病例编号都不补；服务端自己的预先计算不记。
//   2 预先计算：开方一步带上该诊所上一次开方的味数偏好；作答后的红旗筛查按同一病例记住的流派算。
//   3 红旗读法：静息间隔里的否定与问号、带两个小数点的体温、少量出血的「持续/反复」、腰痛伴一侧下肢麻木、外伤后胸痛、胸痛近 N 月加重。
//   4 复诊计划：事实层判 24/48 小时内专科评估但没进门禁的，复诊第一句照样按这个时限写；3 天、2 周的不写；不进门禁。

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, {
  alias: {
    "@": `${process.cwd()}/src`,
    "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js`,
  },
});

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

const continuity = await jiti.import("../src/lib/case-input-continuity.server.ts");
const types = await jiti.import("../src/lib/diagnosis-types.ts");
const coalesce = await jiti.import("../src/lib/stage-result-coalescing.server.ts");
const pre = await jiti.import("../src/lib/no-answer-precompute.server.ts");
const safety = await jiti.import("../src/lib/diagnosis-safety.ts");
const quiet = (run) => {
  const saved = [console.warn, console.info];
  console.warn = console.info = () => {};
  try { return run(); } finally { [console.warn, console.info] = saved; }
};

const t0 = Date.parse("2026-12-16T02:00:00Z");
const m02Raw = () => ({
  id: "2116000000000000001",
  patient: { sex: "女", age: 32 },
  chiefComplaint: "月经量少3月",
  symptoms: {
    现病史: "患者3月前无明显诱因出现月经量少，色淡，伴乏力。",
    既往史: "体健",
    婚育史: "已婚，G1P1，末次月经2026-12-01",
    体格检查: "T 36.5℃，心肺听诊未见异常",
    辅助检查: "血常规：Hb 105g/L",
  },
  tcmLineagePreference: "classical-formula",
});
const withoutKeys = (raw, ...keys) => {
  const symptoms = { ...raw.symptoms };
  for (const key of keys) delete symptoms[key];
  return { ...raw, symptoms };
};

await check("1.1 漏传的婚育史、体格检查、辅助检查按同一病例前一次请求补回；补回后的辨证请求与按追问病历预先算的那份同指纹", () => quiet(() => {
  continuity.resetCaseInputContinuityForTests();
  const m02 = m02Raw();
  assert.deepEqual(continuity.continueCaseInput(m02, "90000405", { route: "question", now: t0 }), { filledKeys: [] });
  const m03Raw = withoutKeys({ ...m02, conversation: [{ role: "user", content: "本次未能确认，请继续现场评估" }] }, "婚育史", "体格检查", "辅助检查");
  const result = continuity.continueCaseInput(m03Raw, "90000405", { route: "diagnose", now: t0 + 40_000 });
  assert.deepEqual(result.filledKeys.sort(), ["体格检查", "婚育史", "辅助检查"].sort());
  assert.equal(result.patched.symptoms.婚育史, m02.symptoms.婚育史);
  const tenant = { clientId: "c", customerId: "90000405" };
  const precomputed = types.normalizeCaseStateInput(pre.noAnswerCaseState(types.normalizeCaseStateInput({ ...m02, customerId: "90000405" })));
  const filled = types.normalizeCaseStateInput({ ...result.patched, customerId: "90000405" });
  const unfilled = types.normalizeCaseStateInput({ ...m03Raw, customerId: "90000405" });
  assert.equal(coalesce.stageRequestFingerprint("diagnose", tenant, filled), coalesce.stageRequestFingerprint("diagnose", tenant, precomputed));
  assert.notEqual(coalesce.stageRequestFingerprint("diagnose", tenant, unfilled), coalesce.stageRequestFingerprint("diagnose", tenant, precomputed));
}));

await check("1.2 对照：现病史不同、租户不同、病例编号不同、没有编号、超过 30 分钟都不补；键在而为空串不覆盖；已传的不覆盖", () => quiet(() => {
  continuity.resetCaseInputContinuityForTests();
  const m02 = m02Raw();
  continuity.continueCaseInput(m02, "90000405", { route: "question", now: t0 });
  const lost = withoutKeys(m02, "婚育史");
  const fill = (raw, tenant = "90000405", now = t0 + 10_000) => continuity.continueCaseInput(raw, tenant, { route: "diagnose", now }).filledKeys;
  assert.deepEqual(fill({ ...lost, symptoms: { ...lost.symptoms, 现病史: "患者3月前出现月经量少，伴腰酸。" } }), []);
  assert.deepEqual(fill(lost, "90000406"), []);
  assert.deepEqual(fill({ ...lost, id: "other" }), []);
  const noId = { ...lost }; delete noId.id;
  assert.deepEqual(fill(noId), []);
  continuity.resetCaseInputContinuityForTests();
  continuity.continueCaseInput(m02, "90000405", { route: "question", now: t0 });
  assert.deepEqual(fill(lost, "90000405", t0 + 31 * 60_000), [], "超过 30 分钟");
  continuity.resetCaseInputContinuityForTests();
  continuity.continueCaseInput(m02, "90000405", { route: "question", now: t0 });
  assert.deepEqual(fill(lost, "90000405", t0 + 29 * 60_000), ["婚育史"], "30 分钟内照补（对照）");
  continuity.resetCaseInputContinuityForTests();
  continuity.continueCaseInput(m02, "90000405", { route: "question", now: t0 });
  assert.deepEqual(fill({ ...m02, symptoms: { ...m02.symptoms, 婚育史: "" } }), []);
  const edited = { ...m02, symptoms: { ...m02.symptoms, 辅助检查: "复查血常规正常" } };
  continuity.resetCaseInputContinuityForTests();
  continuity.continueCaseInput(m02, "90000405", { route: "question", now: t0 });
  assert.deepEqual(fill(edited), []);
}));

await check("1.3 服务端自己的预先计算请求不补也不记；页面请求（不带令牌）不进连续性（读入处源码）", () => quiet(() => {
  continuity.resetCaseInputContinuityForTests();
  const m02 = m02Raw();
  continuity.continueCaseInput(m02, "90000405", { route: "question", internal: true, now: t0 });
  assert.deepEqual(continuity.continueCaseInput(withoutKeys(m02, "婚育史"), "90000405", { route: "diagnose", now: t0 + 1000 }).filledKeys, [], "预先计算请求不记");
  continuity.continueCaseInput(m02, "90000405", { route: "question", now: t0 + 2000 });
  assert.deepEqual(continuity.continueCaseInput(withoutKeys(m02, "婚育史"), "90000405", { route: "diagnose", internal: true, now: t0 + 3000 }).filledKeys, [], "预先计算请求不补");
  const source = readFileSync("src/lib/diagnosis-request.ts", "utf8");
  assert.match(source, /const apiCaller = Boolean\(req\.headers\.get\("x-cdss-api-token"\)\) \|\| \/\^Bearer\\s\/i\.test/);
  assert.match(source, /continueCaseInput\(apiCaller \? rawCaseState : undefined,/);
  assert.match(source, /internal: req\.headers\.has\(INTERNAL_PRECOMPUTE_HEADER\)/);
}));

await check("1.6 实链形状：追问→「不回答」预先计算发出的回环请求（已归一、现病史在规范槽位）不被补、与调用方随后的辨证请求同指纹；规范槽位已有值时中文键不补", () => quiet(() => {
  continuity.resetCaseInputContinuityForTests();
  const tenant = { clientId: "c", customerId: "90000405" };
  const fp = (raw) => coalesce.stageRequestFingerprint("diagnose", tenant, types.normalizeCaseStateInput({ ...raw, customerId: "90000405" }));
  const m02 = m02Raw();
  continuity.continueCaseInput(m02, "90000405", { route: "question", now: t0 });
  const loopback = JSON.parse(JSON.stringify(pre.noAnswerCaseState(types.normalizeCaseStateInput({ ...m02, customerId: "90000405" }))));
  assert.equal(loopback.symptoms.现病史, undefined, "回环请求里现病史已在规范槽位");
  const internal = continuity.continueCaseInput(loopback, "90000405", { route: "diagnose", internal: true, now: t0 + 30 });
  assert.deepEqual(internal.filledKeys, []);
  const skip = { ...m02, conversation: [{ role: "user", content: "本次未能确认，请继续现场评估" }] };
  const callerSame = continuity.continueCaseInput(skip, "90000405", { route: "diagnose", now: t0 + 40_000 });
  assert.deepEqual(callerSame.filledKeys, []);
  assert.equal(fp(skip), fp(loopback), "不漏栏的病例");
  const dropped = withoutKeys(skip, "婚育史", "体格检查");
  const callerDropped = continuity.continueCaseInput(dropped, "90000405", { route: "prescribe", now: t0 + 50_000 });
  assert.deepEqual(callerDropped.filledKeys.sort(), ["体格检查", "婚育史"].sort());
  assert.equal(fp(callerDropped.patched), fp(loopback), "漏栏补回后的病例");
  const canonical = { ...dropped, symptoms: { presentHistory: m02.symptoms.现病史 }, pastHistory: "体健" };
  assert.deepEqual(continuity.continueCaseInput(canonical, "90000405", { route: "diagnose", now: t0 + 60_000 }).filledKeys.sort(), ["体格检查", "婚育史", "辅助检查"].sort(), "规范槽位已有的现病史、既往史不补，其余照补");
}));

await check("1.4 流派：同一病例最近一次明写的流派；红旗请求不带时取追问里的；记忆里的病历不同则不取", () => quiet(() => {
  continuity.resetCaseInputContinuityForTests();
  const m02 = m02Raw();
  continuity.continueCaseInput(m02, "90000405", { route: "question", now: t0 });
  const redFlags = { ...m02 }; delete redFlags.tcmLineagePreference;
  continuity.continueCaseInput(redFlags, "90000405", { route: "red-flags", now: t0 + 5000 });
  assert.equal(continuity.rememberedCaseLineage(redFlags, "90000405", t0 + 6000), "classical-formula");
  assert.equal(continuity.rememberedCaseLineage({ ...redFlags, chiefComplaint: "头痛2天" }, "90000405", t0 + 6000), undefined);
  assert.equal(continuity.rememberedCaseLineage(redFlags, "90000406", t0 + 6000), undefined);
}));

await check("1.5 味数偏好：按租户记最近一次开方请求的取值，追问、辨证、服务端自己的请求不记；一家都没见过时 undefined", () => quiet(() => {
  continuity.resetCaseInputContinuityForTests();
  assert.equal(continuity.predictedHerbCountPreference("90000405"), undefined);
  continuity.continueCaseInput({ ...m02Raw(), herbCountPreference: "within_10" }, "90000405", { route: "diagnose", now: t0 });
  assert.equal(continuity.predictedHerbCountPreference("90000405"), undefined);
  continuity.continueCaseInput({ ...m02Raw(), herbCountPreference: "between_10_15" }, "90000405", { route: "prescribe", now: t0 });
  continuity.continueCaseInput({ ...m02Raw(), herbCountPreference: "within_10" }, "90000405", { route: "prescribe", internal: true, now: t0 });
  assert.equal(continuity.predictedHerbCountPreference("90000405"), "between_10_15");
  // 第一一一轮：从未开过方的诊所按各诊所当前取值里最多的那个猜（见 test-r1111-main 1.2）。
  assert.equal(continuity.predictedHerbCountPreference("90000406"), "between_10_15");
  continuity.continueCaseInput(m02Raw(), "90000405", { route: "prescribe", now: t0 });
  assert.equal(continuity.predictedHerbCountPreference("90000405"), undefined);
}));

const withPrecomputeEnv = async (run) => {
  const env = { CDSS_STAGE_RESULT_REUSE: "true", CDSS_M02_PRECOMPUTE_NO_ANSWER: "true", CDSS_PIPELINE: "v1",
    REASONING_CONTRACT_SIGNING_KEY: "test-signing-key-for-precompute-0123456789" };
  const saved = Object.keys(env).map((key) => [key, process.env[key]]);
  const previousFetch = globalThis.fetch;
  const bodies = [];
  try {
    Object.assign(process.env, env);
    globalThis.fetch = async (url, init) => {
      bodies.push({ route: new URL(url).pathname.split("/").at(-1), body: JSON.parse(init.body).caseState });
      return new Response(JSON.stringify({ content: '<!-- DIAGNOSIS_JSON_START -->{"stage":"diagnose"}<!-- DIAGNOSIS_JSON_END -->' }) + "\n");
    };
    await run(bodies);
  } finally {
    globalThis.fetch = previousFetch;
    for (const [key, value] of saved) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 80));

await check("2.1 「不回答」预先计算：辨证一步不带味数偏好，开方一步带该诊所上一次的取值（没开过方的按多数诊所的取值）", () => withPrecomputeEnv(async (bodies) => quiet(async () => {
  continuity.resetCaseInputContinuityForTests();
  continuity.continueCaseInput({ ...m02Raw(), herbCountPreference: "between_10_15" }, "90000405", { route: "prescribe" });
  const state = types.normalizeCaseStateInput({ ...m02Raw(), customerId: "90000405", questionRounds: 0, conversation: [] });
  pre.precomputeNoAnswerPath(new Request("http://localhost/api/diagnosis/question", { headers: { "x-cdss-api-token": "t", "x-cdss-customer-id": "90000405" } }), state);
  await settle();
  assert.deepEqual(bodies.map((item) => item.route), ["diagnose", "prescribe"]);
  assert.equal(bodies[0].body.herbCountPreference, undefined);
  assert.equal(bodies[1].body.herbCountPreference, "between_10_15");
  bodies.length = 0;
  const other = types.normalizeCaseStateInput({ ...m02Raw(), id: "x2", customerId: "90000406", questionRounds: 0, conversation: [] });
  pre.precomputeNoAnswerPath(new Request("http://localhost/api/diagnosis/question", { headers: { "x-cdss-api-token": "t", "x-cdss-customer-id": "90000406" } }), other);
  await settle();
  // 第一一一轮：没开过方的诊所按各诊所当前取值里最多的那个猜（这里只有一家，取它的值）。
  assert.equal(bodies[1]?.body.herbCountPreference, "between_10_15");
})));

await check("2.2 作答后预先计算：红旗请求不带流派时按同一病例追问里的流派算，与调用方随后的辨证请求同指纹", () => withPrecomputeEnv(async (bodies) => quiet(async () => {
  continuity.resetCaseInputContinuityForTests();
  const m02 = m02Raw();
  continuity.continueCaseInput(m02, "90000405", { route: "question" });
  const conversation = [{ role: "assistant", content: "经色如何？" }, { role: "user", content: "经色淡红" }];
  const redFlagsRaw = { ...m02, conversation }; delete redFlagsRaw.tcmLineagePreference;
  continuity.continueCaseInput(redFlagsRaw, "90000405", { route: "red-flags" });
  const redFlagsState = types.normalizeCaseStateInput({ ...redFlagsRaw, customerId: "90000405" });
  assert.equal(redFlagsState.tcmLineagePreference, "unrestricted");
  pre.precomputeAnsweredPath(new Request("http://localhost/api/diagnosis/red-flags", { method: "POST", headers: { "x-cdss-api-token": "t", "x-cdss-customer-id": "90000405" } }), redFlagsState);
  await settle();
  const diagnoseBody = bodies.find((item) => item.route === "diagnose")?.body;
  assert.equal(diagnoseBody?.tcmLineagePreference, "classical-formula");
  const tenant = { clientId: "c", customerId: "90000405" };
  const customerDiagnose = types.normalizeCaseStateInput({ ...m02, conversation, customerId: "90000405" });
  assert.equal(coalesce.stageRequestFingerprint("diagnose", tenant, types.normalizeCaseStateInput(diagnoseBody)),
    coalesce.stageRequestFingerprint("diagnose", tenant, customerDiagnose));
})));

const gate = (raw) => quiet(() => safety.withSafetyGate(types.normalizeCaseStateInput({ patient: { age: 45, sex: "女" }, ...raw })).safetyGate);
const red = (raw) => gate(raw).redFlags;
const record = (cc, hpi, extra = {}) => ({ chiefComplaint: cc, symptoms: { 现病史: hpi, ...extra } });

await check("3.1 静息与症状之间写着否定或问号不是静息呼吸困难；「静息时亦感气促」「静息（不活动时）仍有呼吸困难」照报", () => {
  const conv = [{ role: "assistant", content: "目前静息状态下（不活动时）是否仍有呼吸困难、气促？" }, { role: "user", content: "目前静息状态下无呼吸困难、气促" }];
  assert.deepEqual(red({ ...record("气短乏力1月", "患者1月来活动后气短乏力。"), conversation: conv }), []);
  assert.match(red(record("气短乏力1月", "患者1月来活动后气短乏力，静息时亦感气促。")).join(), /呼吸困难/);
  assert.match(red(record("气短1周", "患者1周来静息状态下（不活动时）仍有呼吸困难。")).join(), /呼吸困难/);
});

await check("3.2 「体温43.9.5℃」这种两个小数点的笔误不当读数；结构化体温照用；正常写法的 40.5℃ 照报", () => {
  const typo = gate({ patient: { age: 2, sex: "男" }, ...record("发热2天", "患儿2天前受凉后发热，体温43.9.5℃。"), vitals: { T: "39.5" } });
  assert.ok(!typo.redFlags.some((item) => /43\.9|极高热/.test(item)), JSON.stringify(typo.redFlags));
  const measurements = quiet(() => safety.currentVitalMeasurements(types.normalizeCaseStateInput({ patient: { age: 2, sex: "男" }, ...record("发热2天", "体温43.9.5℃。"), vitals: { T: "39.5" } })));
  assert.equal(measurements.temperature, 39.5);
  assert.match(red({ patient: { age: 30, sex: "男" }, ...record("发热2天", "患者2天前发热，体温42.5℃，伴寒战。"), vitals: { T: "42.5" } }).join(), /体温 42\.5℃/);
});

await check("3.3 写明少量、点滴、淋漓的阴道出血，「持续」「反复」不当量大；量多、不止（无少量写法）、伴头晕照报", () => {
  assert.deepEqual(red(record("经后阴道出血3年", "患者3年前无明显诱因出现经后阴道出血，表现为月经结束后1周阴道少量出血，点滴即净，持续4-5天。")), []);
  assert.deepEqual(red(record("阴道流血淋漓不尽半月", "患者半月前无明显诱因出现阴道流血，呈点滴状，淋漓不尽持续至今。")), []);
  assert.match(red(record("阴道流血3天", "患者3天前出现阴道流血，量多，持续不止，伴头晕乏力。")).join(), /阴道流血/);
  assert.match(red(record("阴道流血3天", "患者3天前出现阴道流血，持续至今。")).join(), /阴道流血/);
});

await check("3.4 腰痛伴一侧下肢麻木不报神经急症；伴言语不清、伴二便失禁、下肢无力、没写腰痛的单侧下肢突发麻木照旧不放", () => {
  assert.deepEqual(red(record("腰痛伴左下肢麻木5天", "患者5天前搬重物后出现腰痛，伴左下肢麻木，左侧下肢疼痛麻木，弯腰加重。")), []);
  assert.equal(safety.radicularLowerLimbSensoryOnly("腰痛伴左下肢麻木，左侧下肢疼痛麻木，伴言语不清。"), false);
  assert.equal(safety.radicularLowerLimbSensoryOnly("腰痛伴左下肢麻木，近日出现小便失禁。"), false);
  assert.equal(safety.radicularLowerLimbSensoryOnly("腰痛，左下肢麻木，左下肢无力。"), false, "下肢无力");
  assert.equal(safety.radicularLowerLimbSensoryOnly("腰痛伴左下肢麻木，乏力。"), true, "全身乏力不算下肢无力（对照）");
  assert.equal(safety.radicularLowerLimbSensoryOnly("左侧下肢麻木2小时。"), false);
  assert.equal(safety.radicularLowerLimbSensoryOnly("腰痛，左侧面部麻木。"), false);
  assert.match(red(record("左下肢麻木2小时", "患者2小时前突然出现左侧下肢麻木，伴言语不清。")).join(), /神经/);
});

await check("3.5 外伤后胸痛不报急性心血管事件，改 24 小时内胸部影像评估；伴大汗气促、与外伤无关的胸痛照报", () => {
  const fall = gate(record("摔伤后胸痛、上肢肿胀3天", "患者3天前摔伤后出现胸痛、上肢肿胀，活动时疼痛加重。"));
  assert.deepEqual(fall.redFlags, []);
  assert.ok(fall.missingItems.some((item) => item.includes("肋骨骨折、气胸") && item.includes("24小时内")), JSON.stringify(fall.missingItems));
  assert.match(red(record("摔伤后胸痛3天", "患者3天前摔伤后出现胸痛，伴大汗、气促。")).join(), /心血管/);
  assert.match(red(record("胸痛2小时", "患者2小时前无诱因出现胸痛。")).join(), /心血管/);
});

await check("3.6 胸痛「近N月加重」照报红旗（理由写近期加重）；胸闷「近N月加重」按业主决定不报；已确诊冠心病的胸闷加重评估收紧到24小时（表）", () => {
  assert.deepEqual(red(record("反复胸痛5年，近1月加重", "患者5年前劳累后出现胸痛，休息后可缓解，近1月来发作较前频繁。")), ["反复发作的胸痛近期加重，需先排除不稳定型心绞痛等急性冠脉综合征"]);
  assert.deepEqual(red(record("反复胸闷5年，近1月加重", "患者5年前劳累后出现胸闷，休息后可缓解，近1月来加重。")), []);
  assert.equal(red(record("发作性胸闷胸痛十余年，加重两个月", "舌质暗红，舌苔薄腻；脉象沉弦。")).length, 1, "第一〇六轮放宽的这一例写着胸痛、加重两个月：照报");
  assert.deepEqual(red(record("胸痛反复发作3年，加重半年", "患者3年前起劳累后胸痛，休息后缓解，近半年来发作增多。")), [], "加重半年：两个月以上，按稳定病程");
  const course = safety.stableChestPainCourse("反复胸闷5年，近3月加重。患者5年前劳累后出现胸闷，休息后可缓解，近3月来加重。");
  assert.equal(course?.gradualWorsening, true);
  assert.equal(safety.stableChestPainCourse("反复胸痛5年，近2月加重。患者5年前劳累后出现胸痛，休息后可缓解，近2月来加重。"), undefined);
  assert.equal(safety.stableChestPainCourse("反复胸痛5年，近3月加重。患者5年前劳累后出现胸痛，休息后可缓解，近3月来加重。")?.gradualWorsening, true);
  const hx = "患者5年来反复胸闷，每次持续数分钟，休息后可缓解，近1月发作较前频繁。";
  const chd = gate(record("胸闷反复发作5年，近1月加重", hx, { 既往史: "冠心病，冠脉支架植入术后2年" }));
  const plain = gate(record("胸闷反复发作5年，近1月加重", hx));
  const denied = gate(record("胸闷反复发作5年，近1月加重", hx, { 既往史: "否认冠心病史" }));
  assert.deepEqual([chd.redFlags, plain.redFlags], [[], []]);
  assert.ok(chd.missingItems.some((item) => item.includes("宜24小时内到心内科")), JSON.stringify(chd.missingItems));
  assert.ok(plain.missingItems.some((item) => item.includes("宜2周内到心内科")), JSON.stringify(plain.missingItems));
  assert.ok(denied.missingItems.some((item) => item.includes("宜2周内到心内科")), "否认冠心病不收紧");
  const table = JSON.parse(readFileSync("src/data/priority-evaluation-windows.source.json", "utf8")).stableChestPainCourse;
  assert.equal(table.knownCoronaryGradualWindow, "within_24h");
  assert.ok(table.knownCoronaryDiseaseTerms.includes("冠心病"));
});

const factsWith = (setting, items) => ({
  semanticStatus: "checked", reviewStatus: "single_pass", redFlags: [], affirmedSymptoms: [], encounterScope: [],
  disposition: { setting, mustNotMiss: items },
});
const followupTarget = (raw, facts) => quiet(() => {
  const state = types.normalizeCaseStateInput({ patient: { age: 40, sex: "女" }, ...raw });
  return safety.priorityEvaluationFollowupTarget({ ...state, clinicalFacts: facts });
});

await check("4.1 事实层 24/48 小时专科评估没进门禁时，复诊计划第一句按这个时限写；3 天、2 周的不写；门禁不变", () => {
  // 出冷汗的那种写法第一一〇轮起直接报红旗（test:r1110-main 5.3），这里用没有出冷汗的。
  const raw = record("头痛3天", "患者3天前出现头痛，近两日大便色深，大便色深时伴头晕、心慌。");
  const item = (timeWindow) => [{ condition: "上消化道出血", plausibility: "possible", evidenceQuotes: ["大便色深时伴头晕、心慌"], timeWindow }];
  const parse = (await_) => await_;
  const facts24 = factsWith("urgent_specialist", item("within_24h"));
  const target = followupTarget(raw, facts24);
  assert.deepEqual(target ? { focus: target.focus, window: target.window } : target, { focus: "上消化道出血", window: "within_24h" });
  assert.equal(followupTarget(raw, factsWith("urgent_specialist", item("within_48h")))?.window, "within_48h");
  assert.equal(followupTarget(raw, factsWith("urgent_specialist", item("within_3d"))), undefined);
  assert.equal(followupTarget(raw, factsWith("urgent_specialist", item("within_2w"))), undefined);
  assert.equal(followupTarget(raw, factsWith("outpatient_ok", [])), undefined);
  const notGrounded = [{ condition: "上消化道出血", plausibility: "possible", evidenceQuotes: ["呕血"], timeWindow: "within_24h" }];
  assert.equal(followupTarget(raw, factsWith("urgent_specialist", notGrounded)), undefined);
  void parse;
});


await check("5.1 补写预热：通读之前先发的补写请求与真正补写时的请求逐字相同（模型调用记忆据此并入，结果不变）；记忆关着或开关关着不预热", async () => {
  const env = { OPENAI_API_KEY: "test-only", OPENAI_BASE_URL: "https://api.deepseek.com", CONTROLLED_TERMINOLOGY_MODEL: "deepseek-flash",
    AI_TEXT_PROVIDER: "bailian-qwen", BAILIAN_QWEN_API_KEY: "test-only", BAILIAN_QWEN_BASE_URL: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    BAILIAN_QWEN_MODEL: "qwen3.8-flash", PRIMARY_STRUCTURED_FALLBACK_MODEL: "qwen3.8-flash", CDSS_M04_FINAL_CONTENT: "true",
    CDSS_M04_MODIFICATION_CLOSED_SET: "off", CDSS_M04_FINAL_ANALYSIS: "off", CDSS_M05_PREFETCH: "false", CDSS_M04_FINAL_CANDIDATE_M05_PREFETCH: "false",
    CDSS_MODEL_CALL_MEMO: "true", CDSS_SMALL_TASK_MEMO: "false", CDSS_M04_TOPUP_WARMUP: "true",
    REASONING_CONTRACT_SIGNING_KEY: "r1107-synthetic-signing-key-more-than-32-characters" };
  const saved = Object.keys(env).map((key) => [key, process.env[key]]);
  const previousFetch = globalThis.fetch;
  const requests = [];
  try {
    Object.assign(process.env, env);
    globalThis.fetch = async (url, init) => {
      const body = JSON.parse(init.body);
      requests.push(JSON.stringify(body.messages));
      return new Response(JSON.stringify({ id: "x", object: "chat.completion", created: 1, model: body.model,
        choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: '{"rows":[],"confirmed":false,"conflicts":[]}' } }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }), { headers: { "content-type": "application/json" } });
    };
    const { wireFixture } = await import("./fixtures/r1064-m04/wire-fixture.mjs");
    const compiler = await jiti.import("../src/lib/m04-proposal-compiler.ts");
    const delivery = await jiti.import("../src/lib/m04-final-delivery.server.ts");
    const binding = await jiti.import("../src/lib/clinical-review-binding.ts");
    const { prior, proposal } = wireFixture(types.ReasoningV2Schema);
    const state = types.normalizeCaseStateInput({ id: "r1107-warm", patient: { age: 45, sex: "男" }, chiefComplaint: "食少倦怠，便溏",
      symptoms: { presentHistory: "食少倦怠，大便溏薄，伴腹胀、口淡。" }, reasoningDiagnose: prior });
    const r = types.ReasoningV2Schema.parse(compiler.compileM04Proposal(structuredClone(proposal), prior, state));
    r.formula.modifications = [];
    const content = `# 候选方药\n<!-- DIAGNOSIS_JSON_START -->\n${JSON.stringify(r)}\n<!-- DIAGNOSIS_JSON_END -->`;
    const ctx = { structuredStage: "prescribe", structuredCaseState: state, structuredPriorReasoning: prior, structuredClinicalContext: "成人；食少倦怠；大便溏薄；腹胀；口淡" };
    const topUp = (list) => list.filter((item) => item.includes("补写随证加减"));
    quiet(() => delivery.warmM04FinalTopUp(content, ctx, undefined, Date.now() + 20_000));
    await new Promise((resolve) => setTimeout(resolve, 400));
    const warmed = topUp(requests);
    assert.ok(warmed.length >= 1, `预热应发出补写请求：${requests.length}`);
    requests.length = 0;
    await quiet(() => delivery.applyM04FinalContent(content, binding.clinicalReviewNotPerformedAttestation(r), ctx, undefined, Date.now() + 20_000, {}));
    assert.deepEqual(topUp(requests), warmed, "真正补写的请求与预热的不同，记忆接不住");
    // 第一〇九轮：预热算过的前置步骤，内容没变时定稿直接用，结果与没有预热时逐字相同；内容变了照旧重算。
    const attestation = binding.clinicalReviewNotPerformedAttestation(r);
    const settle = (value, context) => quiet(() => delivery.applyM04FinalContent(value, attestation, context, undefined, Date.now() + 20_000));
    const cold = await settle(content, { ...ctx });
    const warmContext = { ...ctx };
    quiet(() => delivery.warmM04FinalTopUp(content, warmContext, undefined, Date.now() + 20_000));
    assert.deepEqual(await settle(content, warmContext), cold);
    const edited = structuredClone(r); edited.formula.candidates[0].herbs.at(-1).dose = "5g";
    const changed = content.replace(JSON.stringify(r), JSON.stringify(edited));
    assert.notEqual(changed, content);
    assert.deepEqual(await settle(changed, warmContext), await settle(changed, { ...ctx }));
    assert.notDeepEqual(await settle(changed, warmContext), cold);
    requests.length = 0;
    process.env.CDSS_M04_TOPUP_WARMUP = "false";
    quiet(() => delivery.warmM04FinalTopUp(content, ctx, undefined, Date.now() + 20_000));
    process.env.CDSS_M04_TOPUP_WARMUP = "true"; process.env.CDSS_MODEL_CALL_MEMO = "false";
    quiet(() => delivery.warmM04FinalTopUp(content, ctx, undefined, Date.now() + 20_000));
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.deepEqual(topUp(requests), []);
    const source = readFileSync("src/lib/diagnosis-api.ts", "utf8");
    // 第一一五轮：补写预热按交付用的投影算（与正式定稿同一份内容，前置步骤可直接沿用），放到下一轮事件循环，仍先于通读答完。
    assert.match(source, /setImmediate\(\(\) => void withRewriteLedger\([\s\S]{0,400}warmM04FinalTopUp\(surfaced, opts, upstreamController\.signal, absoluteRunDeadline, true, noteTopUpSent\);[\s\S]{0,120}emissionContent = await reviewEmissionConsistency\(emissionContent\);/);
  } finally {
    globalThis.fetch = previousFetch;
    for (const [key, value] of saved) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
});

console.log(`test:r1107-main ${cases} checks ${process.exitCode ? "FAILED" : "passed"}`);
