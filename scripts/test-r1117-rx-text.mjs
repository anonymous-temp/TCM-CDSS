// 第一一七轮 A1、A3（2026-12-25）：加减理由不拿总治法充当单味药功效；汤剂旁不推荐同方、同组成的中成药。确定性，不外联。
//  A1 理由：判据（reasonWithoutBorrowedTherapy）→ 两个出生处（compileM04Proposal 首轮行、topUpModificationRow 专写与补写行）→ 复核后定理由（modificationReasonText）。
//  A3 成药：组成查找的药名写法 → 同一味药的规格写法 → 「替代方案」要替得了汤剂 → 同名方 → 给药途径。
// 反证（逐条改回去各自会红）见 docs/history 第一一七轮记录。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { alias: { "@": `${process.cwd()}/src`, "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js` } });
const lib = (name) => jiti.import(`../src/lib/${name}.ts`);
const grounding = await lib("modification-reason-grounding"), display = await lib("herb-function-display-source"), compiler = await lib("m04-proposal-compiler");
const authoring = await lib("m04-modification-authoring.server"), duplication = await lib("patent-medicine-duplication.server"), labels = await lib("local-patent-medicine-candidates");
let failures = 0;
const check = async (name, run) => {
  try { await run(); console.log(`✓ ${name}`); } catch (error) { failures += 1; console.error(`✗ ${name}\n  ${error?.stack || error}`); }
};

// ── A1 ──
const HERBS = Object.keys(JSON.parse(readFileSync("src/data/tcm-herb-textbook-references.json", "utf8")).herbs);
/** 药、治法首项：这味药没有这一作用。前四对是线上被扫描器点名的写法，其余为同类的留出例。 */
const BORROWED = [["山药", "益气固表"], ["白茅根", "清泄肝火"], ["茯苓", "疏肝解郁"], ["陈皮", "滋阴清热"],
  ["防风", "益气固表"], ["芦根", "清泄肝火"], ["麦芽", "清热解毒"], ["车前子", "活血化瘀"], ["神曲", "温肾助阳"], ["薄荷", "滋补肝肾"], ["生姜", "平肝潜阳"]];
const OWN = [["黄芪", "益气固表"], ["龙胆", "清泄肝火"], ["柴胡", "疏肝解郁"], ["白术", "益气固表"], ["浮小麦", "益气固表"], ["夏枯草", "清泄肝火"], ["牡丹皮", "清泄肝火"],
  ["香附", "疏肝解郁"], ["合欢皮", "疏肝解郁"], ["知母", "滋阴清热"], ["首乌藤", "养心安神"], ["牛膝", "滋补肝肾"], ["茯苓", "健脾化湿"], ["当归", "活血化瘀"], ["天麻", "平肝潜阳"]];

await check("A1.1 判据：不是这味药的作用判为搬来，是的不动（正反例各一组）", () => {
  for (const [herb, item] of BORROWED) assert.equal(grounding.reasonWithoutBorrowedTherapy(herb, item, `${item}，调和诸药`), "", `${herb}「${item}」`);
  for (const [herb, item] of OWN) assert.equal(grounding.reasonWithoutBorrowedTherapy(herb, item, `${item}，调和诸药`), item, `${herb}「${item}」`);
});
await check("A1.2 性质：每味药自己的教材功效，治法里恰好也这样写时，一条都不去（全库逐条）", () => {
  let clauses = 0;
  for (const herb of HERBS) for (const source of display.herbFunctionSourceClauses(herb)) {
    clauses += 1;
    assert.equal(grounding.reasonWithoutBorrowedTherapy(herb, source.text, source.text), source.text, `${herb}「${source.text}」`);
  }
  assert.ok(clauses > 1_400, `${clauses}`);
});
await check("A1.3 性质：全库每味药配十一种治法，写出来的理由不再带搬来的说法，也不为空，再做一遍不变", () => {
  const methods = [...new Set(BORROWED.map(([, item]) => item))];
  let replaced = 0;
  for (const herb of HERBS) for (const therapy of methods) {
    const once = grounding.groundedModificationReason({ herbName: herb, reason: therapy, trigger: "本例已见乏力", therapy });
    assert.ok(once, `${herb}/${therapy}`);
    if (once !== therapy) replaced += 1;
    if (display.herbFunctionSourceClauses(herb).some((source) => !/毒$/u.test(source.text))) assert.equal(grounding.therapyClaimBorrowed(herb, once, therapy), false, `${herb}/${therapy} → ${once}`);
    assert.equal(grounding.groundedModificationReason({ herbName: herb, reason: once, trigger: "本例已见乏力", therapy }), once);
  }
  assert.ok(replaced > 1_000, `${replaced}`);
});
await check("A1.4 只去搬来的那一项，其余原样；治法里没写的说法不归这里管；教材没有的药不动", () => {
  assert.equal(grounding.reasonWithoutBorrowedTherapy("山药", "益气固表，补脾止泻", "益气固表，健脾止泻"), "补脾止泻");
  assert.equal(grounding.reasonWithoutBorrowedTherapy("山药", "补脾养胃、益气固表", "益气固表"), "补脾养胃");
  assert.equal(grounding.reasonWithoutBorrowedTherapy("白茅根", "清泄肝火", "健脾益气"), "清泄肝火");
  assert.equal(grounding.reasonWithoutBorrowedTherapy("并无此药", "益气固表", "益气固表"), "益气固表");
});
await check("A1.5 换上的是对着这个条件的教材原句，不是随便一条", () => {
  const of = (herbName, trigger, therapy) => grounding.groundedModificationReason({ herbName, reason: therapy, trigger, therapy });
  assert.equal(of("白茅根", "本例已见小便不利", "清泄肝火"), "清热利尿");
  assert.equal(of("茯苓", "本例已见心神不宁", "疏肝解郁"), "宁心安神");
  assert.equal(of("陈皮", "本例已见咳痰", "滋阴清热"), "燥湿化痰");
});

const caseState = { chiefComplaint: "反复自汗2月", patient: { age: 43, sex: "女" }, symptoms: { 现病史: "反复自汗，动则尤甚，乏力，食少便溏，时有腹胀。" }, conversation: [] };
const prior = {
  schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose",
  overview: { tcmDiseaseName: "自汗", primarySyndrome: "肺卫不固证", primarySyndromeBasis: ["反复自汗，动则尤甚"], recommendedFormulaNames: [], formulaSelectionMode: "self_devised" },
  pathogenesis: { chain: [{ nodeId: "P1", patientFact: "反复自汗，动则尤甚，乏力，食少便溏", pathogenesis: "肺脾气虚，卫表不固", therapyDirection: "益气固表" }] },
  therapy: { overallMethod: "益气固表，健脾止汗", overallPrinciple: "虚则补之" },
  westernDiagnosis: { primary: { name: "多汗症待查", supportingFacts: [] }, differentials: [] },
};
const topUpRow = (herbName, trigger, reason) => compiler.topUpModificationRow({ trigger, herbName, dose: "10g", reason }, { prior, caseState, candidateHerbNames: ["黄芪", "防风"], existingTriggers: [] });
await check("A1.6 出生处一（专写、补写的行）：山药「益气固表」交付时是山药自己的功效；说得对的理由逐字不变", () => {
  const row = topUpRow("山药", "便溏", "益气固表");
  assert.ok(row, "夹具：这一行能进");
  assert.doesNotMatch(row.reason, /固表/u);
  assert.ok(display.herbFunctionSourceClauses("山药").some((source) => source.text === row.reason), row.reason);
  assert.equal(topUpRow("山药", "便溏", "补脾止泻").reason, "补脾止泻");
});
await check("A1.7 出生处二（首轮编译的行）：同一判据；教材加减条目的理由照留", () => {
  const candidate = { name: "自拟方", applicable: "适用", notApplicable: "无", formulaAnalysis: "黄芪为君，益气固表。防风为臣，祛风解表。",
    herbs: [["黄芪", "君", "15g", "补气升阳，固表止汗"], ["防风", "臣", "6g", "祛风解表"], ["白术", "臣", "10g", "健脾益气"], ["浮小麦", "佐", "15g", "固表止汗"]].map(([name, role, dose, fn]) => ({ name, role, dose, function: fn, targetKind: "pathogenesis_node", targetRef: "P1", structureRole: null, processing: null, isToxic: false, decoctionRequirement: null })),
    decoction: { doseCount: "5剂", dosesPerDay: 1, administrationTimesPerDay: 2, method: "每日一剂，煎服", followUpNode: "5日复诊" } };
  let rejected;
  const compiled = compiler.compileM04Proposal({ candidate, patentAndWestern: [], nonPharma: { diet: "清淡饮食。", lifestyle: "规律作息。", emotion: "调畅情志。", precautions: ["观察便溏变化。"], tcmTreatments: [] },
    modifications: [{ trigger: "便溏", actionType: "add", targetRef: "P1", herbName: "山药", dose: "10g", reason: "益气固表" }] }, prior, caseState, [], undefined, (why) => { rejected = why; });
  const row = compiled?.formula?.modifications.find((item) => item.herbName === "山药");
  assert.ok(row, `夹具：首轮行编译得进来 ${rejected} ${JSON.stringify(compiled?.formula?.modificationReview)}`);
  assert.doesNotMatch(row.reason, /固表/u);
});
await check("A1.8 复核后定理由：带上治法时同一判据；教材条目（kb_entry）与没给治法时照旧", () => {
  const row = { trigger: "本例已见便溏", herbName: "山药", reason: "益气固表" };
  assert.doesNotMatch(authoring.modificationReasonText(row, "补脾养胃", {}, "益气固表，健脾止汗"), /固表/u);
  assert.equal(authoring.modificationReasonText({ ...row, evidence: { evidenceLevel: "kb_entry" } }, "补脾养胃", {}, "益气固表"), "益气固表");
  assert.equal(authoring.modificationReasonText({ trigger: "本例已见自汗", herbName: "黄芪", reason: "益气固表" }, "补气升阳", {}, "益气固表"), "益气固表");
});
await check("A1.9 补写提示词不再叫模型用治法里的说法写理由，与专写同一口径", () => {
  const fit = readFileSync("src/lib/m04-modification-fit.server.ts", "utf8");
  assert.doesNotMatch(fit, /用治法 method 里有的说法/u);
  assert.match(fit, /不把总治法 method 里的说法写成单味药功效/u);
});

// ── A3 ──
const med = (name, extra = {}) => ({ type: "中成药", name, route: "口服", positioning: "需医生评估", ...extra });
const decoction = (...rows) => rows.map(([name, role = "臣"]) => ({ name, role }));
const dup = (medicine, herbs, { self = [], mods = [], names = [] } = {}) => duplication.patentMedicineDuplication(medicine, herbs, self, mods, names)?.reason;
const LIUWEI = decoction(["熟地黄", "君"], ["山茱萸"], ["山药"], ["泽泻"], ["牡丹皮"], ["茯苓"]);

await check("A3.1 同一个产品名的几种写法查到同一份组成：剂型括注、牌号、浓缩丸、水蜜丸；括注写组成的照原名先查", () => {
  for (const [plain, ...written] of [["六味地黄丸", "六味地黄丸(浓缩丸)", "六味地黄丸（水丸）", "同仁堂牌六味地黄丸", "六味地黄浓缩丸"], ["补中益气丸", "补中益气丸（浓缩丸）", "补中益气丸[水丸]", "补中益气水蜜丸"], ["归脾丸", "归脾丸(大蜜丸)", "归脾丸（浓缩丸）"]]) {
    const own = labels.patentMedicineCompositionIdentities(plain).toSorted();
    assert.ok(own.length >= 6, plain);
    for (const name of written) assert.deepEqual(labels.patentMedicineCompositionIdentities(name).toSorted(), own, name);
  }
  assert.equal(dup(med("六味地黄丸(浓缩丸)"), LIUWEI), "decoction_emperor_herb");
  // 提取物制剂不当成同名丸剂：丹参滴丸的说明书查不到时仍按药名判（现用药重复的旧口径）。
  assert.deepEqual(labels.patentMedicineCompositionIdentities("丹参滴丸"), []);
});
await check("A3.2 经典名方制剂（说明书成份只写「每袋相当于饮片…」）按方名查组成", () => {
  for (const [name, herbs] of [["芍药甘草汤颗粒", decoction(["白芍", "君"], ["甘草"])], ["当归补血汤颗粒", decoction(["黄芪", "君"], ["当归"])], ["苓桂术甘汤颗粒", decoction(["茯苓", "君"], ["桂枝"], ["白术"], ["甘草"])]]) {
    assert.ok(labels.patentMedicineCompositionIdentities(name).length >= 2, name);
    assert.ok(dup(med(name), herbs), name);
  }
});
await check("A3.3 同一味药的规格与误写并为一味（红参＝人参、田七＝三七、淫羊霍＝淫羊藿）；不同的药不并（党参、熟地黄）", () => {
  assert.equal(dup(med("生脉饮"), decoction(["人参", "君"], ["黄芪"], ["白术"])), "decoction_emperor_herb");
  assert.equal(dup(med("人参口服液"), decoction(["党参", "君"], ["白术"])), undefined);
  const table = JSON.parse(readFileSync("src/data/local-patent-medicine-composition.json", "utf8")).entries;
  const variants = JSON.parse(readFileSync("src/data/patent-label-ingredient-variants.source.json", "utf8")).forms;
  for (const [written, name] of Object.entries(variants)) {
    const product = Object.keys(table).find((key) => table[key].ingredients.includes(written));
    if (product) assert.ok(labels.patentMedicineCompositionIdentities(product).includes(name), `${product}：${written}`);
  }
});
await check("A3.4 「替代方案」要替得了汤剂：同方照留；只是共有几味的照查；与患者自服药的重复不因定位放过", () => {
  const alternative = { positioning: "替代方案" };
  assert.equal(dup(med("六味地黄丸", alternative), LIUWEI), undefined);
  const qingre = decoction(["石膏", "君"], ["知母", "君"], ["大黄"], ["黄芩"], ["栀子"], ["连翘"], ["薄荷"]);
  assert.equal(dup(med("三黄片"), qingre), "decoction_shared_herbs");
  assert.equal(dup(med("三黄片", alternative), qingre), "decoction_shared_herbs");
  const self = [{ name: "黄连上清丸", identities: labels.patentMedicineCompositionIdentities("黄连上清丸") }];
  assert.equal(dup(med("三黄片", alternative), LIUWEI, { self }), "self_medication");
});
await check("A3.5 同名同方：理中汤（人参）旁的理中丸（党参、炮姜）判重复；同名异方不判；组成查不到只在同名时判", () => {
  const lizhong = decoction(["人参", "君"], ["干姜", "君"], ["白术"], ["甘草"]);
  assert.equal(dup(med("理中丸"), lizhong), undefined, "对照：只看药味对不上");
  assert.equal(dup(med("理中丸"), lizhong, { names: ["理中汤"] }), "same_formula");
  assert.equal(dup(med("理中丸", { positioning: "替代方案" }), lizhong, { names: ["理中汤"] }), undefined);
  assert.equal(dup(med("清胃丸"), decoction(["黄连", "君"], ["生地黄"], ["牡丹皮"], ["当归"], ["升麻"]), { names: ["清胃散"] }), undefined, "清胃散与清胃丸一味不共");
});
await check("A3.6 性质：受治理方剂目录里每张方配同名成药，共有非调和药味的一律判重复，一味不共的一律不判", async () => {
  const provenance = await lib("tcm-formula-provenance");
  const catalog = JSON.parse(readFileSync("src/data/tcm-formula-governed-catalog.json", "utf8")).entries;
  const products = Object.keys(JSON.parse(readFileSync("src/data/local-patent-medicine-composition.json", "utf8")).entries);
  const stem = (name) => labels.patentMedicineBaseName(name).replace(/[汤煎方]$/u, "");
  const byStem = new Map();
  for (const product of products) if (stem(product).length >= 2) byStem.set(stem(product), [...(byStem.get(stem(product)) || []), product]);
  let judged = 0, apart = 0;
  for (const name of new Set(catalog.map((row) => row.name))) {
    const herbs = provenance.catalogSharedComposition(name);
    if (herbs.length < 2) continue;
    for (const product of byStem.get(stem(name)) || []) {
      const rows = herbs.map((herb) => ({ name: herb, role: "臣" }));
      const own = labels.patentMedicineCompositionIdentities(product);
      if (own.length === 0) continue;
      const reason = dup(med(product), rows, { names: [name] });
      const alone = rows.some((row) => dup(med(product), [row], { names: [name] }));
      assert.equal(Boolean(reason), alone, `${name}—${product}`);
      if (reason) judged += 1; else apart += 1;
    }
  }
  assert.ok(judged > 400 && apart > 50, `${judged}/${apart}`);
});
await check("A3.7 给药途径：外用不判；写着口服兼外用的照内服判；没写途径的膏贴按药名认外用", () => {
  const herbs = decoction(["三七", "君"], ["当归"], ["川芎"]);
  assert.equal(dup(med("六味地黄丸", { route: "外用" }), LIUWEI), undefined);
  assert.ok(dup(med("六味地黄丸", { route: "口服或外用" }), LIUWEI));
  assert.equal(dup(med("伤湿止痛膏", { route: "" }), herbs), undefined);
});
await check("A3.8 接线：编译、专写、补写与交付投影五处过滤都带上本方方名，理中汤加减旁的理中丸替代方案在交付投影后仍保留", async () => {
  const compilerSource = readFileSync("src/lib/m04-proposal-compiler.ts", "utf8");
  assert.equal([...compilerSource.matchAll(/patentMedicineDuplication\(item, [^\n]*decoctionFormulaNames\)\)/gu)].length, 2);
  for (const file of ["src/lib/m04-modification-authoring.server.ts", "src/lib/m04-modification-fit.server.ts", "src/lib/delivered-surface.ts"]) {
    assert.match(readFileSync(file, "utf8"), /patentMedicineDuplication\([^\n]*[fF]ormulaName/u, file);
  }
  // 专写理由回退开关同样生效：CDSS_V1_REWRITE_OFF=mc.borrowedTherapyReason 时 modificationReasonText 不去治法说法
  const authoring = await lib("m04-modification-authoring.server");
  const prev = process.env.CDSS_V1_REWRITE_OFF;
  try {
    process.env.CDSS_V1_REWRITE_OFF = "mc.borrowedTherapyReason";
    assert.equal(authoring.modificationReasonText({ herbName: "山药", trigger: "本例已见乏力", reason: "益气固表" }, "补脾养胃", {}, "益气固表"), "益气固表");
  } finally {
    if (prev === undefined) delete process.env.CDSS_V1_REWRITE_OFF; else process.env.CDSS_V1_REWRITE_OFF = prev;
  }
});
await check("A3.9 交叉复核补强（A1 P2-7 / A3 P1 / P2-4 / P2-5 / P2-6）：高覆盖替代方案、带括号党参方、外用自服重复与半保留线索", async () => {
  const grounding = await lib("modification-reason-grounding");
  // A1 真实回放防误伤：黄芪【应用】写脾气虚证/中气下陷，「补气健脾」是本药正当功效，不得被去掉
  assert.equal(grounding.therapyClaimBorrowed("黄芪", "补气健脾", "健脾益气，化湿止泻"), false);
  // A1 P2-7：生地黄「滋阴补肾」在治法「滋阴补肾」下被去掉整项时，保留「滋阴」作线索选「养阴生津」而非「清热凉血」
  const rehmannia = grounding.groundedModificationReason({ herbName: "生地黄", reason: "滋阴补肾", trigger: "本例已见口干咽燥", therapy: "滋阴补肾" });
  assert.match(rehmannia, /养阴|生津/u, `生地黄不应落回清热凉血：${rehmannia}`);
  // A3 P1：香砂六君子汤（人参为君）配香砂六君丸（党参，覆盖 6/7 药味，定位替代方案）应保留
  const alt = { positioning: "替代方案" };
  const xslj = decoction(["人参", "君"], ["白术"], ["茯苓"], ["半夏"], ["陈皮"], ["木香"], ["砂仁"], ["甘草"]);
  assert.equal(dup(med("香砂六君丸", alt), xslj), undefined, "香砂六君子汤+香砂六君丸替代方案应保留");
  const ljz = decoction(["人参", "君"], ["白术"], ["茯苓"], ["半夏"], ["陈皮"], ["甘草"]);
  assert.equal(dup(med("香砂六君丸", alt), ljz), undefined, "六君子汤+香砂六君丸替代方案应保留");
  const sjz = decoction(["人参", "君"], ["白术"], ["茯苓"], ["甘草"]);
  assert.equal(dup(med("六君子丸", alt), sjz), undefined, "四君子汤+六君子丸替代方案应保留");
  // 复核 P2-2：替代方案豁免仅限人参↔党参平替，不含君药且叠峻药的三黄片、附子理中丸必须仍拦住
  assert.equal(dup(med("三黄片", alt), decoction(["石膏", "君"], ["大黄"], ["黄芩"])), "decoction_shared_herbs", "缺君药石膏的三黄片不得放过");
  assert.equal(dup(med("附子理中丸", alt), decoction(["熟地黄", "君"], ["附子"], ["干姜"])), "decoction_shared_herbs", "缺君药熟地黄的附子理中丸不得放过");
  // A3 P2-4：生脉饮(党参方) 优先命中生脉饮党参方（含党参，不含人参）而非红参版生脉饮
  const dangshenIds = labels.patentMedicineCompositionIdentities("生脉饮(党参方)");
  assert.ok(dangshenIds.includes("党参") && !dangshenIds.includes("人参"), `生脉饮(党参方)组成应含党参不含人参：${JSON.stringify(dangshenIds)}`);
  // A3 P2-6 & 复核 P2-1：外用成药与同品同剂型自服判 self_medication（含全 8 种外用剂型），但不得被内服自服药误删
  const selfTopical = [{ name: "云南白药气雾剂", identities: [] }];
  assert.equal(dup(med("云南白药气雾剂", { route: "" }), LIUWEI, { self: selfTopical }), "self_medication");
  for (const name of ["麝香壮骨膏", "双料喉风散", "冰硼散", "锡类散", "正骨水", "康复新液", "云南白药", "麝香痔疮栓"]) {
    assert.equal(dup(med(name, { route: "外用" }), LIUWEI, { self: [{ name, identities: [] }] }), "self_medication", `外用同品重复应拦：${name}`);
  }
  const selfOralYunnan = [{ name: "云南白药胶囊", identities: labels.patentMedicineCompositionIdentities("云南白药胶囊") }];
  assert.equal(dup(med("云南白药膏", { route: "外用" }), LIUWEI, { self: selfOralYunnan }), undefined, "外用云南白药膏不应因内服云南白药胶囊被删");
  const selfOralDahuoluo = [{ name: "大活络丸", identities: labels.patentMedicineCompositionIdentities("大活络丸") }];
  assert.equal(dup(med("麝香壮骨膏", { route: "外用" }), LIUWEI, { self: selfOralDahuoluo }), undefined, "外用麝香壮骨膏不应因内服大活络丸被删");
  const selfOralNiuhuang = [{ name: "牛黄解毒片", identities: labels.patentMedicineCompositionIdentities("牛黄解毒片") }];
  assert.equal(dup(med("双料喉风散", { route: "外用" }), LIUWEI, { self: selfOralNiuhuang }), undefined, "外用双料喉风散不应因内服牛黄解毒片被删");
});
if (failures) { console.error(`${failures} failed`); process.exit(1); }
console.log("test-r1117-rx-text: all passed");
