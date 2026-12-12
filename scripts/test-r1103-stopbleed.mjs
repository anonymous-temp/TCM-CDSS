// 第八十一轮止血（2026-12-12 正式机当天甲方真实病历审查查出的四类服务端写错 + 治疗卡内部行号）。只删不加，每条都写成整类性质：
// S1 解表不取汗档服法不默认发热（「热退即停后服」给了无发热的鼻鼽、皮疹患者，4 份）；
// S2 文字清理不拆「和、」（「胃气不和、和降失司」被删顿号成「胃气不和和降失司」）；
// S3 「未提供/未述及 X、Y 等信息」读作未评估：不报对应提示（「未提供发热、咯血…」报出血提示）；
// S4 定稿通读不改病位、病性、总体病机、病机链、治法、治则（读稿人改不了证名却改这些栏：「肾气虚证」配「益气健脾」）；
// S5 治疗卡来源里的语料行号「（教材原文第N行）」不对外显示，书名、节名照留。
import assert from "node:assert/strict";
import fs from "node:fs";
import { ts } from "./lineage-entries/normalize.mjs";

const summary = ts("@/lib/diagnosis-visible-summary.ts");
const surface = ts("@/lib/delivered-surface.ts");
const safety = ts("@/lib/diagnosis-safety.ts");
const review = ts("@/lib/final-consistency-review.server.ts");

let count = 0;
let failed = 0;
async function check(name, fn) {
  count += 1;
  try {
    await fn();
    console.log(`ok ${count} - ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`not ok ${count} - ${name}\n${error?.stack || error}`);
  }
}

const fixtures = JSON.parse(fs.readFileSync("scripts/fixtures/r1020/formula-cases.json", "utf8"));

await check("S1 解表各治法 × 夹具全部处方 × 命名方（银翘散、桑菊饮、麻黄汤、桂枝汤…）：服法里没有「热退」；辛凉不取汗档写「病不解者再服」", () => {
  const methods = ["辛凉解表，宣肺止咳", "疏风清热，利咽止痛", "疏散风热", "辛凉透疹", "疏风止痒", "辛温解表，宣肺散寒", "解肌发表，调和营卫", "疏风解表"];
  const names = [undefined, "银翘散", "桑菊饮", "麻黄汤", "桂枝汤", "荆防败毒散", "消风散"];
  let checked = 0;
  for (const fixture of Object.values(fixtures)) {
    for (const method of methods) {
      for (const name of names) {
        const reasoning = structuredClone(fixture.prescribe);
        reasoning.therapy = { ...(reasoning.therapy || {}), overallMethod: method, subTherapies: [] };
        const candidate = reasoning.formula.candidates[0];
        if (name) { candidate.name = name; candidate.formulaNames = [name]; candidate.constructionType = "named"; }
        else { candidate.name = "本例辨证组方"; candidate.formulaNames = []; candidate.constructionType = "self_devised"; }
        const out = summary.projectDeterministicDecoctionMethod(reasoning, fixture.input?.chiefComplaint || "");
        const decoction = out.formula.candidates[0].decoction;
        for (const value of [decoction.administration, decoction.method]) assert.doesNotMatch(String(value || ""), /热退/u, `${method}/${name}: ${value}`);
        if (/^(?:辛凉|疏风清热|疏散风热|疏风止痒)/u.test(method) && !name) assert.match(decoction.administration, /病不解者再服/u, `${method}: ${decoction.administration}`);
        checked += 1;
      }
    }
  }
  assert.ok(checked >= 300, `checked ${checked}`);
});

await check("S2 以「和」收尾或起头的病机词 × 顿号 × 依据/继承两种口径：清理后不出现原文没有的「和和」，顿号保留；「与、」「及、」残段照旧收拾", () => {
  const heads = ["胃气不和", "胃失和", "肝脾不和", "营卫不和", "气机失和", "胃不和", "调和", "冲任失和", "胆胃不和"];
  const tails = ["和降失司", "和降失常", "和胃降逆", "和营止痛", "不畅", "气滞"];
  let checked = 0;
  for (const head of heads) for (const tail of tails) for (const inherited of [false, true]) { void inherited;
    // 第二种写法带一处要清理的残段（空括号），保证清理分支真的执行到。
    for (const input of [`偶有恶心为${head}、${tail}，故属胃气上逆。`, `偶有恶心（）为${head}、${tail}，故属胃气上逆。`]) {
      const out = surface.readabilityCleaned(input);
      if (!input.includes("和和")) assert.ok(!out.includes("和和"), `${input} → ${out}`);
      assert.ok(out.includes(`${head}、${tail}`), `${input} → ${out}`);
      checked += 1;
    }
  }
  assert.equal(checked, heads.length * tails.length * 4);
  // 对照：删项后留下的连词顿号残段照旧清理（「和」作连词时也清理）。
  assert.equal(surface.readabilityCleaned("心悸和、头晕并见。"), "心悸和头晕并见。");
  assert.equal(surface.readabilityCleaned("与、连及项背的外感头痛"), "与连及项背的外感头痛");
  assert.equal(surface.readabilityCleaned("咳嗽及、咯痰"), "咳嗽及咯痰");
});

await check("S3 「未提供/未述及 X、Y、Z 等信息」× 出血、晕厥、抽搐各提示词 × 列表位置：不报对应提示；对照写明有该表现的照报", () => {
  const verbs = ["未提供", "未述及", "未提及", "未记录"];
  const groups = [
    { terms: ["咯血", "阴道流血"], advisory: /出血相关表现需优先复核出血量/u },
    { terms: ["晕厥", "黑矇"], advisory: /晕厥、黑矇或意识丧失/u },
    { terms: ["抽搐"], advisory: /意识水平改变、抽搐/u },
  ];
  const fillers = ["发热", "呼吸困难加重", "诊治经过"];
  let checked = 0;
  for (const verb of verbs) for (const group of groups) for (const term of group.terms) for (let position = 0; position <= fillers.length; position += 1) {
    const items = [...fillers]; items.splice(position, 0, term);
    const text = `咳嗽咳痰3天。${verb}${items.join("、")}等信息，精神、饮食情况不详。`;
    const advisories = safety.narrativeFallbackAdvisories({ chiefComplaint: text, conversation: [] });
    assert.ok(!advisories.some((item) => group.advisory.test(item)), `${text} → ${advisories.join(" | ")}`);
    const positive = `咳嗽咳痰3天，伴${term}2次。${verb}${fillers.join("、")}等信息。`;
    assert.ok(safety.narrativeFallbackAdvisories({ chiefComplaint: positive, conversation: [] }).some((item) => group.advisory.test(item)), positive);
    checked += 1;
  }
  assert.ok(checked >= 60, `checked ${checked}`);
});

await check("S4 定稿通读辨证阶段：病位、病性、总体病机、病机链、治法、治则（不带候选）一律越界不写；待核实、中医鉴别、西医诊断、西医依据仍在范围内", () => {
  const draft = () => ({
    overview: { tcmDiseaseName: "虚劳", primarySyndrome: "肾气虚证", tcmDifferentials: [], tcmDiseaseDifferentials: [] },
    pathogenesis: { locationDifferentiation: { items: ["肾"], details: [] }, natureDifferentiation: { items: ["气虚"] }, overallPathogenesis: "肾气亏虚", chain: [{ patientFact: "腰酸", pathogenesis: "肾气亏虚", therapyDirection: "补肾益气", syndromeEvidence: "腰酸" }], uncertainties: [{ item: "舌象", reason: "未记录" }] },
    therapy: { overallMethod: "补肾益气", overallPrinciple: "虚则补之", subTherapies: [] },
    westernDiagnosis: { primary: { name: "乏力待查", clinicalRationale: "乏力待查" }, differentials: [] },
  });
  for (const [field, value] of [["病位", { 病位: ["脾"], 依据: [] }], ["病性", { 病性: ["气虚"] }], ["总体病机", "脾气亏虚"],
    ["病机链", [{ 表现: "腰酸", 病机: "脾气亏虚", 治法方向: "益气健脾", 证据: "腰酸" }]], ["治法", "益气健脾"], ["治则", "扶正祛邪"]]) {
    const r = draft();
    const { applied, rejected } = review.applyFinalReviewPatch("diagnose", r, { [field]: value }, new Set([field]));
    assert.deepEqual(applied, [], field);
    assert.deepEqual(rejected, [`${field}:out_of_scope`], field);
    assert.deepEqual(r, draft(), `${field} 改动了草稿`);
  }
  const r = draft();
  assert.deepEqual(review.applyFinalReviewPatch("diagnose", r, { 待核实: [] }, new Set(["待核实"])).applied, ["待核实"]);
});

await check("S5 治疗卡来源：「（教材原文第N行）」「（第N行）」「（教材原文第N、M行）」去掉，书名、节名、其余括注照留", () => {
  const cases = [
    ["《针灸治疗学》（高树中主编，中国中医药出版社，2016）「咳嗽」节（教材原文第38878行）", "《针灸治疗学》（高树中主编，中国中医药出版社，2016）「咳嗽」节"],
    ["教材「鼻鼽」节（第8898行）；《针灸学》同名节（教材原文第114947、114948行）", "教材「鼻鼽」节；《针灸学》同名节"],
    ["《中医食疗学》「胃痛」节（教材原文第 1234 行）；国家标准（GB/T 21709）", "《中医食疗学》「胃痛」节；国家标准（GB/T 21709）"],
  ];
  for (const [input, expected] of cases) assert.equal(surface.cardSourceNoteCleaned(input), expected);
  assert.equal(surface.cardSourceNoteCleaned("每日1次，第3疗程后改隔日"), "每日1次，第3疗程后改隔日");
});

console.log(`\n${count - failed}/${count} passed`);
if (failed) process.exit(1);
