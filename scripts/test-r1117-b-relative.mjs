// 第一一七轮 B2：亲属自述（「丈夫诉自己胸痛」「母亲说自己一直吃华法林」）才是亲属本人的事；拿不准一律按患者本人。
//
//   A 判据本身（relativeSelfReportEnd）：称谓 × 讲述动词 × 时间副词 × 自己/本人/自身 的整类成立；每一种「不算」的写法整类不成立；
//   B 表现的主体（clinicalAssertionSubjectAt）与闸门：亲属自述的胸痛、呕血不立患者的红旗；
//     陪同下诉自己…、代诉自己…、诉患者自己…、泛称家属、向丈夫诉自己…、去掉「自己」、自己发现其…、自己停药后… 一律是患者的，
//     闸门结果与去掉亲属的写法逐项相同；
//   C 用药的主体（relativeSubjectAt）与抗凝边界：亲属自述在用的药不算患者在用；上面那些写法与一次性的「吃了」「服过」照旧算患者在用；
//   D 原有读法一条不变；没有称谓的句子判据从不成立；
//   E 两处读法共用一个判断，词表只在受治理数据里。
// 反证（改坏判据后本套件必须失败）见 docs/history 第一一七轮记录。
// 用法：node --max-old-space-size=1536 scripts/test-r1117-b-relative.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createJiti } from "jiti";

process.env.NODE_ENV = "test";
const origin = process.cwd();
const jiti = createJiti(import.meta.url, { alias: { "@": `${origin}/src`, "server-only": `${origin}/node_modules/next/dist/compiled/server-only/empty.js` } });
const polarity = await jiti.import(`${origin}/src/lib/clinical-polarity.ts`);
const safety = await jiti.import(`${origin}/src/lib/diagnosis-safety.ts`);
const types = await jiti.import(`${origin}/src/lib/diagnosis-types.ts`);
const reading = JSON.parse(readFileSync("src/data/current-medication-reading.source.json", "utf8")).relativeSubject;
const lists = reading.selfReport;

let passed = 0;
let failures = 0;
async function check(name, run) {
  try { await run(); passed += 1; console.log(`✓ ${name}`); } catch (error) { failures += 1; console.log(`✗ ${name}\n   ${error?.message || error}`); }
}

// 「老伴」不在主语称谓表里（只在讲述人表里），本来就一律按患者读，不在此列。
const KIN = ["丈夫", "妻子", "母亲", "父亲", "儿子", "女儿", "奶奶", "姐姐", "其父", "患者丈夫"];
const VERBS = lists.reportVerbs;
const REFLEXIVES = lists.reflexives;
const subjectAt = (text, word) => polarity.clinicalAssertionSubjectAt(text, text.indexOf(word));
const selfReport = (text, kin) => polarity.relativeSelfReportEnd(text, text.indexOf(kin), text.indexOf(kin) + kin.length);
const gate = (text) => safety.evaluateSafetyGate(types.normalizeCaseStateInput({ patient: { age: 52, sex: "女" }, chiefComplaint: text }));
const signature = (text) => { const result = gate(text); return `${result.status}/${result.allowDosePrescription ? "dose" : "no-dose"}/redFlags=${result.redFlags.length}`; };
const antithrombotic = (text) => safety.highRiskDoseBoundaryReasons(types.normalizeCaseStateInput({ chiefComplaint: "头晕", symptoms: { presentHistory: text }, patient: { age: 60, sex: "女" } }))
  .some((reason) => reason.includes("抗凝"));
const drugAt = (text) => text.search(/华法林|阿司匹林|氨氯地平|利伐沙班/u);

// ── A 判据本身 ───────────────────────────────────────────────────────────────
await check("A1 整类成立：具体称谓 × 讲述动词 × （时间副词）× 自己/本人/自身，返回「自己」连同其后副词结束的位置", () => {
  let count = 0;
  for (const kin of KIN) for (const verb of VERBS) for (const reflexive of REFLEXIVES) for (const [lead, tail] of [["", ""], ["近日", ""], ["", "昨日"], ["也", "一直"]]) {
    const text = `${kin}${verb}${lead}${reflexive}${tail}胸痛2小时`;
    assert.equal(selfReport(text, kin), text.indexOf("胸痛"), text);
    assert.equal(subjectAt(text, "胸痛"), "non_patient", text);
    count += 1;
  }
  assert.equal(count, KIN.length * VERBS.length * REFLEXIVES.length * 4);
});

/** 每一种「不算亲属自述」的写法：由一条成立的句子改一处得到。 */
const BREAKERS = {
  "称谓与动词之间有陪同": (kin, verb, reflexive, rest) => [`${kin}陪同下${verb}${reflexive}${rest}`, `${kin}陪同就诊时${verb}${reflexive}${rest}`, `${kin}搀扶来诊，${verb}${reflexive}${rest}`],
  "代诉、代述": (kin, _verb, reflexive, rest) => [`${kin}代诉${reflexive}${rest}`, `${kin}代述${reflexive}${rest}`, `${kin}代诉：${reflexive}${rest}`],
  "动词与自己之间写了患者": (kin, verb, reflexive, rest) => ["患者", "其", "病人", "患儿", "她", "他"].map((patient) => `${kin}${verb}${patient}${reflexive}${rest}`),
  "动词后面是冒号": (kin, verb, reflexive, rest) => [`${kin}${verb}：${reflexive}${rest}`],
  "没有自己": (kin, verb, _reflexive, rest) => [`${kin}${verb}${rest}`, `${kin}${verb}突发${rest}`],
  "称谓前是对象介词": (kin, verb, reflexive, rest) => ["向", "对", "跟", "和", "与", "同", "给", "据", "听"].map((before) => `${before}${kin}${verb}${reflexive}${rest}`),
};

await check("A2 整类不成立：陪同下诉、代诉、诉患者自己、冒号、没有自己、对象介词；泛称家属；自己的、自己孩子", () => {
  let count = 0;
  for (const kin of ["丈夫", "母亲", "女儿"]) for (const verb of ["诉", "说", "称", "反映"]) for (const reflexive of REFLEXIVES) {
    for (const [name, build] of Object.entries(BREAKERS)) for (const text of build(kin, verb, reflexive, "胸痛2小时")) {
      assert.equal(selfReport(text, kin), undefined, `${name}：${text}`);
      assert.equal(subjectAt(text, "胸痛"), "patient", `${name}：${text}`);
      count += 1;
    }
    for (const other of lists.otherPersonStarts) {
      const text = `${kin}${verb}${reflexive}${other}人胸痛2小时`;
      assert.equal(selfReport(text, kin), undefined, text);
      count += 1;
    }
    for (const person of ["妻子", "母亲", "患者", "父亲", "儿子"]) assert.equal(selfReport(`${kin}${verb}${reflexive}${person}胸痛`, kin), undefined, `${kin}${verb}${reflexive}${person}胸痛`);
  }
  for (const generic of lists.genericInformants) for (const verb of VERBS) for (const reflexive of REFLEXIVES) {
    const text = `${generic}${verb}${reflexive}胸痛2小时`;
    assert.equal(selfReport(text, generic), undefined, text);
    // 「家属自述…」「家属自诉…」不是讲述人写法，原本就按最近称谓读，本轮不动、这里不钉。
    if (!/^自[述诉]$/u.test(verb)) assert.equal(subjectAt(text, "胸痛"), "patient", text);
    count += 1;
  }
  assert.ok(count > 400, `样例数 ${count}`);
});

await check("A3 「自己」到所述表现之间隔着别的事：自己发现其…、自己停药后…、自己外出时…、自己吃了药后… 都按患者本人", () => {
  for (const [text, word] of [
    ["女儿诉自己发现其意识不清1小时", "意识不清"], ["丈夫称自己回家时见其倒地，意识不清", "倒地"], ["儿子说自己早上叫不醒她", "叫不醒"],
    ["丈夫诉自己停药后胸痛加重", "胸痛"], ["妻子诉自己停用华法林后呕血", "呕血"], ["儿子称自己外出时老人跌倒后呕血", "呕血"],
    ["丈夫诉自己吃了阿司匹林后胸痛缓解", "胸痛"], ["母亲诉自己喂药后患儿呕血", "呕血"], ["丈夫诉自己左侧胸痛", "胸痛"], ["女儿说自己不知道何时开始胸痛", "胸痛"],
    ["丈夫诉自己能自行进食但胸痛", "胸痛"], ["母亲称自己在家测血压时胸痛", "胸痛"],
  ]) assert.equal(subjectAt(text, word), "patient", text);
});

await check("A4 「自己」到所述表现之间只隔起病、程度引语和一个服药动词时成立", () => {
  for (const bridge of ["", ...lists.bridgeWords, "近日突发", "也有", "昨日出现剧烈", "一直反复"]) {
    const text = `丈夫诉自己${bridge}胸痛`;
    assert.equal(subjectAt(text, "胸痛"), "non_patient", text);
  }
  for (const use of lists.useVerbs) assert.equal(subjectAt(`母亲说自己一直${use}华法林`, "华法林"), "non_patient", use);
  for (const use of lists.useVerbs) for (const aspect of lists.eventAspects) assert.equal(subjectAt(`母亲说自己${use}${aspect}华法林`, "华法林"), "patient", `${use}${aspect}`);
});

// ── B 闸门 ───────────────────────────────────────────────────────────────────
const EMERGENCIES = ["胸痛2小时，伴大汗淋漓", "突发胸痛3小时，伴大汗、左肩放射痛", "今晨呕血2次，量约200ml"];

await check("B1 亲属自述的急症不立患者的红旗；去掉亲属与「自己」的同一句照报（断言不空转）", () => {
  for (const emergency of EMERGENCIES) {
    assert.ok(gate(`${emergency}。`).redFlags.length > 0, `前提：「${emergency}」自身报警`);
    for (const kin of ["丈夫", "母亲", "儿子"]) for (const verb of ["诉", "称", "说", "反映"]) {
      const text = `${kin}${verb}自己${emergency}。`;
      assert.equal(gate(text).redFlags.length, 0, `${text} → ${JSON.stringify(gate(text).redFlags)}`);
    }
  }
});

await check("B2 拿不准的写法闸门结果与去掉亲属的写法逐项相同（状态、剂量、红旗条数）", () => {
  let count = 0;
  for (const emergency of EMERGENCIES) for (const kin of ["丈夫", "女儿"]) for (const verb of ["诉", "称"]) {
    const plain = signature(`${emergency}。`);
    assert.match(plain, /redFlags=[1-9]/, emergency);
    for (const [name, build] of Object.entries(BREAKERS)) for (const text of build(kin, verb, "自己", emergency)) {
      assert.equal(signature(`${text}。`), plain, `${name}：${text}`);
      count += 1;
    }
    for (const generic of lists.genericInformants) { assert.equal(signature(`${generic}${verb}自己${emergency}。`), plain, `${generic}${verb}自己${emergency}`); count += 1; }
  }
  assert.ok(count > 200, `样例数 ${count}`);
});

await check("B3 任务书点名的每一句", () => {
  for (const [text, word] of [["丈夫诉自己胸痛2小时", "胸痛"], ["丈夫称自己昨日突发胸痛", "胸痛"], ["母亲说自己一直吃华法林", "华法林"], ["妻子反映自己近日心悸", "心悸"]]) {
    assert.equal(subjectAt(text, word), "non_patient", text);
  }
  for (const [text, word] of [
    ["丈夫诉突发胸痛2小时", "胸痛"], ["丈夫陪同下诉突发胸痛2小时", "胸痛"], ["丈夫陪同下诉自己胸痛2小时", "胸痛"], ["丈夫诉患者自己胸痛", "胸痛"],
    ["家属诉其自己停药", "停药"], ["家属代诉自己胸痛", "胸痛"], ["家属发现其意识不清", "意识不清"], ["据家属介绍呕血", "呕血"],
  ]) assert.equal(subjectAt(text, word), "patient", text);
  for (const [text, word] of [["母亲长期服用华法林", "华法林"], ["丈夫近日胸痛", "胸痛"]]) assert.equal(subjectAt(text, word), "non_patient", text);
});

// ── C 用药 ───────────────────────────────────────────────────────────────────
await check("C1 亲属自述在用的药不算患者在用，也不立抗凝边界；本人句照读（断言不空转）", () => {
  for (const drug of ["华法林", "利伐沙班"]) {
    assert.equal(antithrombotic(`一直吃${drug}。`), true, `前提：本人在用 ${drug} 立抗凝边界`);
    for (const kin of ["母亲", "丈夫", "其父"]) for (const verb of ["说", "诉", "称", "反映", "自述"]) for (const reflexive of REFLEXIVES) {
      for (const statement of [`一直吃${drug}`, `长期服用${drug}`, `有房颤，长期口服${drug}`, `也在服${drug}`]) {
        const text = `${kin}${verb}${reflexive}${statement}。`;
        assert.equal(polarity.relativeSubjectAt(text, drugAt(text)), true, text);
        assert.equal(antithrombotic(text), false, text);
      }
    }
  }
});

await check("C2 拿不准的写法照旧算患者在用，抗凝边界照立", () => {
  let count = 0;
  for (const kin of ["母亲", "丈夫"]) for (const verb of ["说", "诉"]) {
    for (const [name, build] of Object.entries(BREAKERS)) for (const text of build(kin, verb, "自己", "一直吃华法林")) {
      assert.equal(polarity.relativeSubjectAt(`${text}。`, drugAt(text)), false, `${name}：${text}`);
      assert.equal(antithrombotic(`${text}。`), true, `${name}：${text}`);
      count += 1;
    }
    for (const generic of lists.genericInformants) {
      const text = `${generic}${verb}自己一直吃华法林。`;
      assert.equal(polarity.relativeSubjectAt(text, drugAt(text)), false, text);
      assert.equal(antithrombotic(text), true, text);
      count += 1;
    }
    // 一次性的服药、自己去做的事、自己的另一个人。
    for (const text of [`${kin}${verb}自己吃了华法林。`, `${kin}${verb}自己服过华法林。`, `${kin}${verb}自己给其服用华法林。`, `${kin}${verb}自己停药后改服华法林。`,
      `${kin}${verb}自己的孩子长期服用华法林。`, `${kin}${verb}自己孩子有房颤，长期服用华法林。`, `${kin}${verb}自己发现其血压高，给予口服氨氯地平。`]) {
      assert.equal(polarity.relativeSubjectAt(text, drugAt(text)), false, text);
      count += 1;
    }
  }
  assert.ok(count > 60, `样例数 ${count}`);
});

await check("C3 承接：亲属自述患病之后只有用药接续的分句仍是亲属的；写到患者、就诊、近期起病就换回患者", () => {
  const own = "母亲说自己有房颤，一直吃华法林。";
  assert.deepEqual(polarity.relativeOwnedClauses(own.replace("。", "").split("，")), [true, true]);
  assert.equal(antithrombotic(own), false);
  for (const text of ["母亲说自己有房颤，患者长期服用华法林。", "母亲说自己有房颤，本次因头晕就诊，长期服用华法林。", "母亲说自己有房颤，头晕3天，长期服用华法林。"]) {
    assert.equal(polarity.relativeSubjectAt(text, drugAt(text)), false, text);
    assert.equal(antithrombotic(text), true, text);
  }
  // 自述的是表现而不是病史、用药：后面分句的药拿不准，按患者。
  const symptom = "丈夫诉自己胸痛，长期服用阿司匹林。";
  assert.equal(polarity.relativeSubjectAt(symptom, drugAt(symptom)), false);
});

// ── D 原有读法不变 ───────────────────────────────────────────────────────────
await check("D1 原有读法一条不变", () => {
  for (const [text, word, expected] of [
    ["母亲长期服用华法林", "华法林", "non_patient"], ["丈夫近日胸痛伴大汗", "胸痛", "non_patient"], ["丈夫本人胸痛2小时", "胸痛", "non_patient"],
    ["丈夫自己胸痛2小时", "胸痛", "non_patient"], ["丈夫自诉胸痛2小时", "胸痛", "non_patient"], ["患者诉自己胸痛2小时", "胸痛", "patient"],
    ["诉自己胸痛2小时", "胸痛", "patient"], ["与丈夫发生争吵时突然出现剧烈头痛", "头痛", "patient"], ["丈夫陪同就诊时诉长期服用华法林", "华法林", "patient"],
    ["女儿送来就诊时呼吸困难明显", "呼吸困难", "patient"], ["按家属要求来诊时突发胸痛", "胸痛", "patient"], ["家族史：母亲有呕血史", "呕血", "non_patient"],
  ]) assert.equal(subjectAt(text, word), expected, text);
  const at = (text) => text.search(/归脾丸|氨氯地平|阿司匹林|华法林|布洛芬|硝苯地平/u);
  for (const text of ["氨氯地平按家属说明每日1次", "丈夫陪同就诊时诉长期服用阿司匹林", "家属代诉患者长期服用华法林", "家属诉患者长期服用华法林", "母亲代诉：长期服华法林",
    "患儿母亲自行给患儿服用布洛芬", "母亲自己吃的降压药给患者吃了氨氯地平", "母亲有糖尿病史，自述近2年血糖升高，口服阿司匹林", "丈夫自诉长期服用阿司匹林"]) {
    assert.equal(polarity.relativeSubjectAt(text, at(text)), false, text);
  }
  for (const text of ["母亲自服归脾丸", "母亲自行服用归脾丸", "母亲自己有高血压，长期吃氨氯地平", "父亲患高血压，长期口服硝苯地平", "母亲房颤，服华法林"]) {
    assert.equal(polarity.relativeSubjectAt(text, at(text)), true, text);
  }
});

await check("D1b 交叉复核留出反例（P0-1/P0-2/P1-1/P1-2）：听话人亲属、「本人」指患者、口语称谓闺女/媳妇/太太、药名清单切分与讲述动词对称", () => {
  // P0-1: 亲属作听话人 + 「本人」指患者，绝不能抹红旗或丢抗凝边界
  for (const text of [
    "患者告诉丈夫说自己突发剧烈胸痛2小时，伴大汗。",
    "患者打电话告知女儿称自己突发剧烈胸痛2小时，伴大汗。",
    "患者叫醒丈夫说自己突发剧烈胸痛2小时，伴大汗。",
    "今晨患者找女儿说自己呕血约200ml。",
    "女儿诉本人突发剧烈胸痛2小时，伴大汗。",
    "儿子称本人突发意识不清1小时。",
  ]) {
    assert.ok(gate(text).redFlags.length > 0, `红旗不得被抹：${text}`);
  }
  for (const text of [
    "患者告诉女儿说自己长期服用华法林。",
    "女儿诉本人有房颤，长期服用华法林。",
    // P0-2: 口语称谓不得走 6 字通配丢抗凝边界
    "母亲诉自己闺女有房颤，长期服用华法林。",
    "丈夫诉自己媳妇有房颤，长期服用华法林。",
    "丈夫诉自己太太有房颤，长期服用华法林。",
    // P1-2: 讲述动词两处读法对称
    "家属表示有房颤，长期服用华法林。",
    "女儿反映有房颤，长期服用华法林。",
  ]) {
    assert.equal(antithrombotic(text), true, `抗凝边界不得丢失：${text}`);
  }
  // P1-1: 左侧已有药名或右侧为含称谓药名（妈富隆/妈咪爱）时，和/与照切分，停药准确生效
  assert.equal(antithrombotic("口服华法林和母亲给的钙片，现已停用华法林。"), false, "已停华法林不应再立抗凝边界");
  assert.equal(antithrombotic("口服华法林和妈富隆，现已停用华法林。"), false, "妈富隆不是亲属，已停华法林不应立抗凝边界");
  const active = polarity.affirmedCurrentMedicationText("口服华法林和妈富隆，现已停用妈富隆。") || "";
  assert.ok(active.includes("华法林") && !active.includes("妈富隆"), `应只留华法林，实际：${active}`);
  assert.equal(antithrombotic("和母亲一起服用华法林。"), true, "前置同伴介词仍保护患者抗凝边界");
  // 复核 P0：时间/地点/原因前缀 + 和/与 + 亲属 + 说/称自己 或 一起/一同服用 或 母亲给的华法林，抗凝边界绝不丢失
  for (const text of [
    "患者昨日和女儿说自己长期服用华法林。",
    "患者因胸闷与丈夫说自己长期服用利伐沙班。",
    "患者早上和女儿说自己长期服用华法林。",
    "患者电话中和丈夫称自己一直吃华法林。",
    "患者多次在家中与女儿说自己长期服用华法林。",
    "头晕和母亲一起服用华法林。",
    "因房颤与丈夫一同服用华法林。",
    "术后与丈夫一同服用华法林。",
    "口服阿托伐他汀和母亲给的华法林。",
    // 复核 P1：自己 + 有/因/用药 + 非医疗对象不得判成亲属病史/用药
    "女儿诉自己因工作忙无法陪诊，长期服用华法林。",
    "儿子诉自己有事未能陪同，长期服用华法林。",
    "女儿说自己有药单，长期服用华法林。",
    "女儿诉自己用药盒分药，长期服用华法林。",
    // 复核二轮 P0：双亲属听话人（、/及/以及）绝不切分
    "患者昨日和女儿、丈夫说自己长期服用华法林。",
    "患者昨日和丈夫及女儿说自己长期服用华法林。",
    "患者和女儿、丈夫称自己长期服用利伐沙班。",
    "患者和儿子、女儿说自己一直吃华法林。",
    "患者告诉儿子、女儿说自己长期服用华法林。",
    "患者向儿子及女儿诉自己长期服用华法林。",
    "患者对女儿、丈夫说自己长期服用华法林。",
    // 复核二轮 P1：非完整病史句或非药动词不得承接到下一逗号分句
    "女儿诉自己有病历本，长期服用华法林。",
    "女儿诉自己有病历资料，长期服用华法林。",
    "女儿诉自己有血压记录，长期服用华法林。",
    "女儿说自己有病历，现服华法林。",
    "女儿诉自己因病无法陪同，长期服用华法林。",
    "女儿诉自己因手术排班无法陪诊，长期服用华法林。",
    "女儿诉自己因公司病假规定未能陪同，长期服用华法林。",
    "女儿诉自己使用轮椅送诊，长期服用华法林。",
    "女儿诉自己使用血压计测量血压偏高，长期服用华法林。",
    "女儿诉自己服侍起居，长期服用华法林。",
    "女儿诉自己吃住在医院，长期服用华法林。",
    "女儿诉自己确诊单未带，长期服用华法林。",
    // 复核三轮 P1：监测/测量血压血糖、手术排班与使用/应用泛动词不判亲属在用
    "女儿诉自己有监测血压，长期服用华法林。",
    "女儿诉自己有定期测血糖，长期服用华法林。",
    "女儿诉自己有按时测血压，规律服用利伐沙班。",
    "儿子说自己今天有手术，长期服用华法林。",
    "女儿诉自己有急诊手术，长期服用华法林。",
    "女儿诉自己使用药盒分装华法林。",
    "女儿诉自己应用手机提醒服用华法林。",
  ]) {
    assert.equal(antithrombotic(text), true, `复核留出例抗凝边界不得丢失：${text}`);
  }
  // reflexives 永不含「本人」
  assert.ok(!lists.reflexives.includes("本人"), "病历中「本人」常指患者，不得作亲属自指");
});

await check("D2 没有称谓的句子判据从不成立：随机拼的分句，主体与承接读法都是患者", () => {
  const clauses = ["诉自己胸痛2小时", "自述近日心悸", "自己一直吃华法林", "称自己昨日突发胸痛", "说自己停药", "本人长期服用阿司匹林", "反映自己头晕", "自诉自己胸闷",
    "自己发现血压高", "告知自己已停药", "伴大汗淋漓", "既往房颤", "现服华法林"];
  for (let seed = 0; seed < 400; seed += 1) {
    const sample = Array.from({ length: 1 + (seed % 4) }, (_, index) => clauses[(seed * 5 + index * 3) % clauses.length]);
    assert.deepEqual(polarity.relativeOwnedClauses(sample), sample.map(() => false), sample.join("，"));
    const text = sample.join("，");
    for (let index = 0; index < text.length; index += 3) assert.equal(polarity.clinicalAssertionSubjectAt(text, index), "patient", `${text}@${index}`);
  }
});

// ── E 一处判断、词表在数据里 ─────────────────────────────────────────────────
await check("E1 两处读法共用 relativeSelfReportEnd；词表只在 current-medication-reading.source.json", () => {
  const source = readFileSync("src/lib/clinical-polarity.ts", "utf8");
  assert.equal(source.match(/relativeSelfReportEnd\(/gu).length, 3, "定义一处、两处读法各用一次");
  assert.equal(source.match(/SELF_REPORT_AFTER_RELATIVE\.|\.match\(SELF_REPORT_AFTER_RELATIVE\)/gu).length, 1, "构词式只在判据里用");
  for (const key of ["reportVerbs", "reflexives", "adverbs", "bridgeWords", "useVerbs", "genericInformants", "otherPersonStarts", "eventAspects"]) {
    assert.ok(Array.isArray(lists[key]) && lists[key].length > 0, key);
    assert.match(source, new RegExp(`RELATIVE_SELF_REPORT\\.${key}`, "u"), key);
  }
  // 讲述动词（自述、自诉除外）都得是讲述人写法：不带「自己」时亲属只是讲述人（「丈夫表示突发胸痛」是患者的）。
  for (const verb of lists.reportVerbs.filter((item) => !item.startsWith("自"))) {
    assert.ok(reading.informantAfter.some((word) => verb.startsWith(word)), `${verb} 不在讲述人写法里`);
    assert.equal(subjectAt(`丈夫${verb}突发胸痛2小时`, "胸痛"), "patient", verb);
  }
  // 讲述动词里不得有「代诉」「代述」，也不得有陪同、送诊一类词：那是替患者说、陪患者来。
  for (const verb of lists.reportVerbs) assert.doesNotMatch(verb, /代|陪|送|带|介绍|发现/u, verb);
  // 起病、程度引语里不得有感知别人的动词与停换药动作。
  for (const word of [...lists.bridgeWords, ...lists.adverbs]) assert.doesNotMatch(word, /发现|看|见|听|停|换|减|买|给|喂/u, word);
});

console.log(`\nr1117-b-relative: ${passed} 通过, ${failures} 失败`);
process.exit(failures ? 1 : 0);
