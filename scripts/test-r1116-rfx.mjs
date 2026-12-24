/**
 * 第一一六轮 RFX：真实流量里几类红旗过度预警的降级（开关 CDSS_REDFLAG_PRECISION=on，缺省关）。只用合成句，不联网、不调模型。
 *
 * 1. 开关关着时与改动前同判，且 /health 的 permissions 不多出键（pipelineDigest 不变）。
 * 2. 只舒张压到线（收缩压>90、平均压≥65、无灌注不足表现）→ 复测提示，不报低血压/休克红旗。
 * 3. 旧发作（N 年前…经治疗后症状消失）里的伴随不算本次胸闷；短暂胸痛且心电图正常的年轻人 → 稳定胸痛门诊评估。
 * 4. 腹痛：别的部位的程度词不借给腹痛（只可能降级）；只凭停止排气排便时理由照实写肠梗阻。
 * 5. 性质（不只样例）：开关打开后，任何一条输入的红旗规则集合都是关着时的子集——只降级、不新增。
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";
import { OPEN_LANGUAGE_CLASS_CONTEXTS } from "./lib/open-language-class-contexts.mjs";

delete process.env.CDSS_CLINICAL_FACTS_BACKSTOP;
delete process.env.CDSS_REDFLAG_PRECISION;

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..");
const jiti = createJiti(import.meta.url, {
  fsCache: false,
  alias: {
    "@": path.join(repoRoot, "src"),
    "server-only": path.join(repoRoot, "node_modules/next/dist/compiled/server-only/empty.js"),
  },
});
const { normalizeCaseStateInput } = await jiti.import("../src/lib/diagnosis-types.ts");
const safety = await jiti.import("../src/lib/diagnosis-safety.ts");
const { clinicalPermissionPolicy } = await jiti.import("../src/lib/clinical-permission-policy.ts");

let checks = 0;
function withSwitch(on, fn) {
  const saved = process.env.CDSS_REDFLAG_PRECISION;
  process.env.CDSS_REDFLAG_PRECISION = on ? "on" : "off";
  try { return fn(); } finally {
    if (saved === undefined) delete process.env.CDSS_REDFLAG_PRECISION;
    else process.env.CDSS_REDFLAG_PRECISION = saved;
  }
}
function caseOf({ cc = "不适", hpi = "", age = 60, sex = "男", vitals, conversation = [] }) {
  return normalizeCaseStateInput({
    chiefComplaint: cc,
    patient: { chiefComplaint: cc, ...(age == null ? {} : { age }), gender: sex },
    symptoms: { presentHistory: hpi },
    ...(vitals ? { vitals } : {}),
    conversation,
  });
}
const run = (on, input) => withSwitch(on, () => safety.withSafetyGate(caseOf(input)));
const flags = (state) => state.safetyGate.redFlags;
const ruleIds = (state) => new Set((state.safetyGate.redFlagFindings || []).map((item) => item.ruleId));

// 1. 开关与缺省
// 缺省开（总指挥按正式机真实输入回放定：只降级被复核判为过度的 3 例，另 1,418 份 0 变化）；off 回退，回退时不带这个键。
assert.equal(clinicalPermissionPolicy({}).redFlagPrecision, true, "1.1 缺省开");
assert.equal("redFlagPrecision" in clinicalPermissionPolicy({ CDSS_REDFLAG_PRECISION: " Off " }), false, "1.2 off 关闭且不带键");
assert.equal(clinicalPermissionPolicy({ CDSS_REDFLAG_PRECISION: " On " }).redFlagPrecision, true, "1.3 on 打开");
assert.equal(clinicalPermissionPolicy({ CDSS_REDFLAG_PRECISION: "whatever" }).redFlagPrecision, true, "1.4 认不得的值按缺省（开）");
checks += 4;

// 2. 只舒张压低
const lowDiastolic = { cc: "发热咳嗽2天", hpi: "2天前受凉后发热、咳嗽咳痰，服药后体温下降。", age: 74, vitals: { BP: "118/44" } };
{
  const off = run(false, lowDiastolic);
  assert.ok(flags(off).some((flag) => flag.includes("低血压")), "2.1 关着时照旧报");
  const on = run(true, lowDiastolic);
  assert.deepEqual(flags(on), [], "2.2 打开后不报红旗");
  assert.ok(on.safetyGate.advisories.some((item) => item.startsWith("血压 118/44mmHg 需立即规范复测")), "2.3 改为复测提示，不是放过");
  assert.notEqual(withSwitch(true, () => safety.derivePrescriptionPermission(on)).formalAdoption, "blocked", "2.4 不锁采纳");
  const tachy = run(true, { ...lowDiastolic, vitals: { BP: "118/44", P: "104" } });
  assert.ok(flags(tachy).some((flag) => flag.includes("低血压")), "2.5 心率快照旧报");
  const lowMap = run(true, { ...lowDiastolic, vitals: { BP: "95/42" } });
  assert.ok(flags(lowMap).some((flag) => flag.includes("低血压")), "2.6 平均压<65 照旧报");
  checks += 6;
}

// 3. 胸部症状
const resolved = { cc: "反复胸闷3年", age: 52, hpi: "3年余前受寒后首次出现胸闷，并有活动时气促，经用药处理后诸症消失。现仅劳累后偶有胸闷，每次数分钟，休息后缓解。" };
const fleeting = { cc: "左胸刺痛半年", age: 30, sex: "女", hpi: "半年来左胸阵发刺痛并气促，每次约持续15秒，多在快走或激动后出现，歇息即缓解。门诊心电图及胸片未见异常。" };
for (const [label, input] of [["3.1 旧发作", resolved], ["3.2 短暂胸痛", fleeting]]) {
  assert.ok(flags(run(false, input)).some((flag) => flag.includes("心血管")), `${label}: 关着时照旧报`);
  const on = run(true, input);
  assert.deepEqual(flags(on), [], `${label}: 打开后不报红旗`);
  const target = withSwitch(true, () => safety.priorityEvaluationFollowupTarget(on));
  assert.equal(target?.pathway, "stable_chest_pain", `${label}: 改为稳定胸痛门诊评估`);
  assert.equal(target?.window, "within_2w", `${label}: 病程数月两周内`);
  assert.ok(on.safetyGate.missingItemCodes.includes("priority_evaluation_required"), `${label}: 有优先评估项`);
  assert.equal(withSwitch(true, () => safety.derivePrescriptionPermission(on)).candidateMode, "limited_dose", `${label}: 剂量照常给出`);
  assert.notEqual(withSwitch(true, () => safety.derivePrescriptionPermission(on)).formalAdoption, "blocked", `${label}: 不锁采纳`);
  checks += 6;
}
{
  const text = "3年余前胸闷伴大汗，经用药处理后诸症消失。";
  assert.equal(safety.withoutResolvedPastCardiacEpisodes(text), text, "3.3 旧发作带大汗的整句不抹");
  const cad = "3年余前心肌梗死后胸闷，经用药处理后诸症消失。";
  assert.equal(safety.withoutResolvedPastCardiacEpisodes(cad), cad, "3.4 冠心病病史不抹");
  const short = "半月前胸闷气促，经用药处理后诸症消失。";
  assert.equal(safety.withoutResolvedPastCardiacEpisodes(short), short, "3.5 不足30天的不抹");
  const kept = "现胸闷。";
  assert.equal(safety.withoutResolvedPastCardiacEpisodes(`3年余前胸闷气促，经用药处理后诸症消失。${kept}`), `。${kept}`, "3.6 旧发作整句抹掉、其余保留");
  checks += 4;
}

// 4. 腹部
const obstruction = { cc: "便秘", age: 40, hpi: "大便秘结多年。", conversation: [
  { role: "assistant", content: "近两天有无排气排便？" }, { role: "user", content: "近两天停止排气排便，中腹胀痛" }] };
{
  const off = flags(run(false, obstruction));
  const on = run(true, obstruction);
  assert.ok(off.some((flag) => flag.startsWith("急性、突发或剧烈")), "4.1 关着时原措辞");
  assert.ok(flags(on).some((flag) => flag.startsWith("停止排气排便")), "4.2 打开后照实写肠梗阻征象");
  assert.equal(on.safetyGate.status, "red_flag", "4.3 照旧是红旗");
  assert.ok(ruleIds(on).has("acute-abdomen-emergency"), "4.4 仍归急腹症一类");
  assert.equal(safety.redFlagNeedsImmediateCare(flags(on)), true, "4.5 仍是立即就医");
  const tender = flags(run(true, { ...obstruction, hpi: "便秘多年，腹部压痛、反跳痛。" }));
  assert.ok(tender.some((flag) => flag.startsWith("急性、突发或剧烈")), "4.6 同时有腹膜刺激征时措辞不变");
  checks += 6;
}
const borrowed = [
  { cc: "头晕数日", age: 45, hpi: "头晕眼花，坐起时明显加重，食欲不振，胃脘不适，腹胀，消瘦。" },
  { cc: "胸闷身痛1月", age: 52, hpi: "腰部及臀部剧烈疼痛，伴胸腹部疼痛，纳差。" },
  { cc: "头痛1周", age: 52, hpi: "头痛明显加重，腹胀，纳差。" },
];
for (const [index, input] of borrowed.entries()) {
  assert.ok(flags(run(false, input)).some((flag) => flag.includes("急腹症")), `4.7.${index} 关着时照旧报`);
  const on = run(true, input);
  assert.ok(!flags(on).some((flag) => flag.includes("急腹症")), `4.7.${index} 别的部位的程度词不借给腹痛`);
  checks += 2;
}
for (const [index, hpi] of [
  "呕吐剧烈呈喷射状，伴腹痛。", "大汗淋漓，腹痛。", "突然明显加重，伴腹胀。", "腹痛，疼痛剧烈。", "腹部剧烈疼痛。",
  "上腹胀痛，明显加重，持续不缓解。", "头晕大汗淋漓，腹痛。", "呕吐伴腰背剧烈疼痛，腹胀。",
].entries()) {
  const input = { cc: "腹痛1天", age: 45, hpi };
  assert.ok(flags(run(false, input)).some((flag) => flag.includes("急腹症")), `4.8.${index} 前提：关着时报`);
  assert.ok(flags(run(true, input)).some((flag) => flag.includes("急腹症")), `4.8.${index} 照旧报（${index}）`);
  checks += 2;
}

// 5. 只降级、不新增（性质）。输入取全部开放语言夹具里的句子与本文件的病例，逐条比较两档的红旗规则集合。
const texts = new Set();
const collect = (value) => {
  if (typeof value === "string") { if (/[一-鿿]{4,}/u.test(value)) texts.add(value); return; }
  if (Array.isArray(value)) value.forEach(collect);
  else if (value && typeof value === "object") Object.values(value).forEach(collect);
};
const fixtureDir = path.join(here, "fixtures/open-language-classes");
for (const file of readdirSync(fixtureDir).filter((name) => name.endsWith(".json"))) {
  const entry = JSON.parse(readFileSync(path.join(fixtureDir, file), "utf8"));
  collect(entry.parity);
  collect(entry.controls);
  collect(entry.sets);
  collect(entry.downgrade);
  collect(entry.mustStillFlag);
}
let compared = 0;
let downgraded = 0;
for (const text of texts) {
  for (const context of ["outpatient_record", "sparse"]) {
    const gate = (on) => withSwitch(on, () => safety.evaluateSafetyGate(OPEN_LANGUAGE_CLASS_CONTEXTS[context](text, "r1116-rfx")));
    const off = gate(false);
    const on = gate(true);
    const offIds = new Set((off.redFlagFindings || []).map((item) => item.ruleId));
    for (const item of on.redFlagFindings || []) {
      assert.ok(offIds.has(item.ruleId), `5: 打开后新增了红旗 ${item.ruleId}（${context}: ${text.slice(0, 60)}）`);
    }
    assert.ok(on.redFlags.length <= off.redFlags.length, `5: 打开后红旗条数变多（${context}: ${text.slice(0, 60)}）`);
    if (on.redFlags.length < off.redFlags.length) downgraded += 1;
    compared += 1;
  }
}
assert.ok(compared > 1000, `5: 只比了 ${compared} 条，夹具没有读到`);
checks += 1;

console.log(JSON.stringify({ suite: "r1116-rfx", checks, compared, downgraded, failures: 0 }));
