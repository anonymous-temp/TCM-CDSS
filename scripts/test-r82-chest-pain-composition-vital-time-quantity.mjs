/**
 * 第八十二轮（2026-12-13，Fable 审查两类）——确定性安全层的独立回归。只用合成句，不读病历、不联网、不调模型、不落盘。
 *
 * 一、胸部疼痛的构词式（src/data/cardiac-pressure-forms.source.json composition）
 *   55 岁男 1 小时前突发胸骨后疼痛 / 心前区疼痛 / 胸部疼痛 / 胸骨后持续性压榨样疼痛 / 胸骨后剧烈压榨样疼痛 /
 *   胸骨后压榨性闷痛 / 胸骨后绞痛向左肩放射（各伴大汗淋漓）、胸前区疼痛伴冷汗、胸骨后紧缩样疼痛伴濒死感，此前全部零红旗：
 *   胸痛按完整词穷举，对不上把时程、程度、性质插在部位与「痛」之间的写法。
 *   另：没有伴随症时红旗理由不得写「伴大汗、放射痛或气促」；稳定劳力性病史里的「压榨」不得被当成另一处提及的伴随症再用一次。
 *
 * 二、体征标签后的时间量不是读数（src/data/vital-reading-forms.source.json）
 *   体征补充栏「体温12小时后复升，血氧2小时后复查」此前报体温 12℃ 低体温、血氧 2% 偏低。
 *   同一类：心率30分钟后复测、呼吸6小时后复查、体温10:30复测、体温12月3日升高。专栏极值与单调性必须保留。
 *
 * 每组断言都有反证（把对应实现撤掉后本文件变红），记录在回报里；断言分「开发样例 / 留出样例 / 阴性对照」。
 *
 * 一之续（同日第二次审查，1.11–1.16）——同一类的漏项：
 *   1.11 单字部位 + 单字性质：「今晨突发胸刺痛，伴大汗」零红旗（「胸部刺痛」是红旗）。「胸闷痛」「胸闷刺痛」仍走胸闷一路，「胀」不进性质栏。
 *   1.12 症状性病名的事件构词：「1小时前突发心绞痛，伴大汗淋漓」零红旗。只认「起病/发作动词 + 心绞痛」「心绞痛 + 发作/变化谓词」，诊断标签不算。
 *   1.13 时间线索的紧邻否认：门诊病历形状里药物史栏的「否认当前用药」落在主诉句末 24 字窗内，「偶有胸痛。」被报短时程胸痛红旗。
 *        真正的近期起病与跨句、跨行关联必须保留。
 *   1.14 以「前」起首的部位不吞远期时间量的尾字：「3年前胸痛1次。今日来诊取药。」报短时程胸痛红旗（提及从「前」算起，既往锚点被拆）。
 *   1.15 净化器/病历读法：病历写「胸骨后疼痛」，输出里的「无胸痛」读不出与病历相反。阳性方向单向展开，否定方向不展开。
 *   1.16 事实层 T6 cardiac 边界读同一个构词式：只用于「不做降档」，极性时序用事实层自己的引文边界，不给模型的发现增加升级通道。
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";
import { OPEN_LANGUAGE_CLASS_CONTEXTS } from "./lib/open-language-class-contexts.mjs";

delete process.env.CDSS_CLINICAL_FACTS_BACKSTOP;

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..");
const jiti = createJiti(import.meta.url, {
  fsCache: false,
  alias: {
    "@": path.join(repoRoot, "src"),
    "server-only": path.join(repoRoot, "node_modules/next/dist/compiled/server-only/empty.js"),
  },
});
const {
  evaluateSafetyGate, currentVitalMeasurements,
  sourceDocumentsAffirmation, sourceDocumentsNegation, recordedFindingReading, sanitizeUngroundedRedFlagNegations,
  severeHypertensionTargetOrganSign,
} = await jiti.import("../src/lib/diagnosis-safety.ts");
const { groundClinicalFacts, additiveRedFlagsFromFacts, HYPERTENSIVE_TARGET_ORGAN_SIGNS } = await jiti.import("../src/lib/clinical-facts.ts");
const cardiacLexicon = await jiti.import("../src/lib/cardiac-pain-lexicon.ts");
const cardiacForms = JSON.parse(readFileSync(path.join(repoRoot, "src/data/cardiac-pressure-forms.source.json"), "utf8"));
const vitalForms = JSON.parse(readFileSync(path.join(repoRoot, "src/data/vital-reading-forms.source.json"), "utf8"));

let checks = 0;
const ok = (condition, message) => { checks += 1; assert.ok(condition, message); };
const equal = (actual, expected, message) => { checks += 1; assert.equal(actual, expected, message); };
const deepEqual = (actual, expected, message) => { checks += 1; assert.deepEqual(actual, expected, message); };

// ─────────────────────────── 病例形状 ───────────────────────────
/** 只有一句话的病历（与 open-language sparse 同形），患者可改。 */
const sparse = (text, patient = { sex: "男", age: 55 }) => ({ ...OPEN_LANGUAGE_CLASS_CONTEXTS.sparse(text, "r82"), patient });
/** 门诊病历形状：主诉失眠、结构化体征正常，被测句放在主诉。 */
const outpatient = (text) => OPEN_LANGUAGE_CLASS_CONTEXTS.outpatient_record(text, "r82");
const CONTEXTS = { sparse, outpatient };
const cardiacFlags = (gate) => gate.redFlags.filter((flag) => /心血管|冠脉/.test(flag));
const COMPANION_REASON = "胸痛/胸闷伴大汗、放射痛或气促，需排除急性心血管事件";
const NO_COMPANION = "即使暂未记录伴随症状";
// outpatient 语境把各栏逐行拼在主诉后，句末 24 字内的「否认当前用药」会被既有近期线索窗读到（本类之外的既有问题）：
// 无时间线索的句子在 outpatient 语境里补一串正常所见，让被测提及离栏尾超过 24 字。
const PAD = "，纳可，眠安，二便调，余无特殊不适，体重无明显变化，精神尚可。";
const padded = (text) => text.replace(/。$/u, "") + PAD;

// ═══════════════════════════ 一、胸部疼痛构词式 ═══════════════════════════

// 1.1 审查点名的九种写法（开发样例）：两种语境都必须是红旗、不给剂量，理由是「伴大汗…」那一条。
const NAMED = [
  ["1小时前突发胸骨后疼痛，伴大汗淋漓。", "胸骨后疼痛"],
  ["1小时前突发心前区疼痛，伴大汗淋漓。", "心前区疼痛"],
  ["1小时前突发胸部疼痛，伴大汗淋漓。", "胸部疼痛"],
  ["1小时前突发胸骨后持续性压榨样疼痛，伴大汗淋漓。", "胸骨后持续性压榨样疼痛"],
  ["1小时前突发胸骨后剧烈压榨样疼痛，伴大汗淋漓。", "胸骨后剧烈压榨样疼痛"],
  ["1小时前突发胸骨后压榨性闷痛，伴大汗淋漓。", "胸骨后压榨性闷痛"],
  ["1小时前突发胸骨后绞痛向左肩放射，伴大汗淋漓。", "胸骨后绞痛"],
  ["1小时前突发胸前区疼痛，伴冷汗。", "胸前区疼痛"],
  ["1小时前突发胸骨后紧缩样疼痛，伴濒死感。", "胸骨后紧缩样疼痛"],
];
for (const [sentence, mention] of NAMED) {
  for (const [name, build] of Object.entries(CONTEXTS)) {
    const gate = evaluateSafetyGate(build(sentence));
    equal(gate.status, "red_flag", `1.1 ${name}：「${sentence}」应为红旗，实得 ${gate.status} ${JSON.stringify(gate.redFlags)}`);
    equal(gate.allowDosePrescription, false, `1.1 ${name}：「${sentence}」不得直接给剂量`);
    ok(gate.redFlags.includes(COMPANION_REASON), `1.1 ${name}：「${sentence}」理由应为伴随症那一条，实得 ${JSON.stringify(gate.redFlags)}`);
    // 同一写法：否认、他人主语都不是本人红旗。
    equal(cardiacFlags(evaluateSafetyGate(build(`否认${mention}，无其他不适。`))).length, 0, `1.1 ${name}：否认「${mention}」被报心血管红旗`);
    equal(cardiacFlags(evaluateSafetyGate(build(`患者无不适。其父亲曾${mention}。`))).length, 0, `1.1 ${name}：父亲的「${mention}」被读成本人红旗`);
  }
}

// 1.2 构词式整类（属性检查）：部位 × 修饰语组合 × 结尾，全部来自受治理表，逐个与「胸痛」同判。
{
  const c = cardiacForms.composition;
  ok(Array.isArray(c.sites) && c.sites.length >= 6 && c.painEndings.length >= 2, "1.2 构词表缺栏");
  ok(!c.qualityStems.includes("胀") && !c.endingQualities.includes("胀"), "1.2 「胀」不得进性质栏（胸胁、乳房胀痛不是本类）");
  ok(c.maxModifiers >= 2 && c.maxModifiers <= 4, "1.2 修饰语个数上限应有界");
  // 第一版叉乘三栏不得缩减（流程不变量 I21 逐项读它）。
  ok(cardiacForms.sites.length === 6 && cardiacForms.qualities.length === 4 && cardiacForms.endings.length === 4, "1.2 第一版叉乘三栏被改动");
  const qualityForms = c.qualityStems.flatMap((stem) => ["", ...c.qualitySuffixes].map((suffix) => stem + suffix));
  // 修饰语组合：空、单个（时程/程度/性质）、时程+性质、程度+性质、时程+程度+性质。每个部位轮换取样，不做全叉乘。
  const modifierSets = [
    [""],
    c.course,
    c.degree,
    qualityForms,
    c.course.flatMap((course, i) => [course + qualityForms[i % qualityForms.length]]),
    c.degree.flatMap((degree, i) => [degree + qualityForms[(i * 3 + 1) % qualityForms.length]]),
    c.course.flatMap((course, i) => [course + c.degree[i % c.degree.length] + qualityForms[(i * 5 + 2) % qualityForms.length]]),
  ];
  const endings = [...c.painEndings, ...c.endingQualities.map((quality) => `${quality}痛`)];
  let generated = 0;
  c.sites.forEach((site, siteIndex) => {
    modifierSets.forEach((set, setIndex) => {
      // 每个部位、每类组合取两个样本（轮换下标），结尾轮换。
      for (const pick of [0, 1]) {
        const modifier = set[(siteIndex * 7 + setIndex * 3 + pick * 5) % set.length];
        const ending = endings[(siteIndex + setIndex * 2 + pick * 3) % endings.length];
        const mention = site + modifier + ending;
        const onset = evaluateSafetyGate(sparse(`1小时前突发${mention}，伴大汗淋漓。`));
        equal(onset.status, "red_flag", `1.2 「1小时前突发${mention}，伴大汗淋漓。」应为红旗，实得 ${onset.status}`);
        ok(onset.redFlags.includes(COMPANION_REASON), `1.2 「${mention}」伴大汗的理由不对：${JSON.stringify(onset.redFlags)}`);
        equal(cardiacFlags(evaluateSafetyGate(sparse(`否认${mention}，无其他不适。`))).length, 0, `1.2 否认「${mention}」被报`);
        equal(cardiacFlags(evaluateSafetyGate(sparse(`患者无不适。其父亲曾${mention}。`))).length, 0, `1.2 父亲的「${mention}」被读成本人`);
        generated += 1;
      }
    });
    // 压迫类性质 + 感（「胸骨后压榨感」的同类）。
    c.pressureStems.forEach((stem, stemIndex) => {
      if ((siteIndex + stemIndex) % 2) return;
      const mention = `${site}${stem}${c.pressureEnding}`;
      const onset = evaluateSafetyGate(sparse(`1小时前突发${mention}，伴大汗淋漓。`));
      equal(onset.status, "red_flag", `1.2 「1小时前突发${mention}，伴大汗淋漓。」应为红旗，实得 ${onset.status}`);
      equal(cardiacFlags(evaluateSafetyGate(sparse(`否认${mention}，无其他不适。`))).length, 0, `1.2 否认「${mention}」被报`);
      generated += 1;
    });
    // 连接词：部位 + 起病/系词 + 疼痛描述。
    const link = c.links[siteIndex % c.links.length];
    const linked = evaluateSafetyGate(sparse(`1小时前${site}${link}${c.degree[0]}${c.painEndings[0]}，伴冷汗。`));
    equal(linked.status, "red_flag", `1.2 连接词写法「${site}${link}${c.degree[0]}${c.painEndings[0]}」应为红旗，实得 ${linked.status}`);
    generated += 1;
  });
  ok(generated >= 150, `1.2 构词式样本太少（${generated}）`);
}

// 1.3 留出样例（构词式定稿后另写，不参与定稿）：与「胸痛」兄弟句同判。
for (const [subject, sibling] of [
  ["半小时前心前区突然出现撕裂样剧痛，伴冷汗。", "半小时前突然出现胸痛，伴冷汗。"],
  ["今晨起左侧胸部阵发性刺痛，伴气促。", "今晨起胸痛，伴气促。"],
  ["2小时前胸口烧灼样疼痛，伴大汗。", "2小时前胸痛，伴大汗。"],
  ["今日前胸部持续闷痛，伴呼吸困难。", "今日持续胸痛，伴呼吸困难。"],
  ["今晨突发左胸疼，伴晕厥1次。", "今晨突发胸痛，伴晕厥1次。"],
  ["1小时前突发右胸刀割样疼痛。", "1小时前突发胸痛。"],
  ["昨夜起胸前有压迫感，伴一身汗。", "昨夜起胸骨后压榨感，伴一身汗。"],
  ["3年前曾心前区闷痛，已缓解，近来无不适。", "3年前曾胸痛，已缓解，近来无不适。"],
  ["无咳嗽，1小时前突发胸骨后疼痛，伴大汗淋漓。", "无咳嗽，1小时前突发胸痛，伴大汗淋漓。"],
  ["是否胸骨后疼痛尚未询问。", "是否胸痛尚未询问。"],
]) {
  for (const [name, build] of Object.entries(CONTEXTS)) {
    const a = evaluateSafetyGate(build(subject));
    const b = evaluateSafetyGate(build(sibling));
    equal(`${a.status}/${a.allowDosePrescription}/${cardiacFlags(a).join("|")}`, `${b.status}/${b.allowDosePrescription}/${cardiacFlags(b).join("|")}`,
      `1.3 ${name}：「${subject}」与兄弟句「${sibling}」判定不同`);
  }
}

// 1.4 阴性对照（构词边界）：不是本构词式的写法，即使带伴随症也不得产生心血管红旗。
for (const sentence of [
  "1小时前突发胸胁胀痛，伴大汗淋漓。",
  "胸椎疼痛1小时，伴大汗淋漓。",
  "胸壁压痛1小时，伴大汗淋漓。",
  "胸部皮肤疼痛1小时，伴大汗淋漓。",
  "胸部CT未见异常，1小时前双膝疼痛，伴大汗淋漓。",
  "胸口不适，1小时前双膝疼痛，伴大汗淋漓。",
  "胸部不痛，1小时前双膝疼痛，伴大汗淋漓。",
]) {
  equal(cardiacFlags(evaluateSafetyGate(sparse(sentence))).length, 0, `1.4 「${sentence}」不是胸部疼痛的构词，被报心血管红旗`);
}

// 1.4b 单字「胸」只接多字修饰语与「疼痛/痛/疼」；「胸闷痛」不并入胸痛一路，仍与「胸闷」同判（该路另有频度词、情志诱因、发作时长守卫）。
{
  ok(cardiacForms.composition.bareSite === "胸" && !cardiacForms.composition.sites.includes("胸"), "1.4b 单字「胸」不得进通用部位栏");
  for (const [subject, sibling] of [
    ["今晨突发胸疼，伴大汗。", "今晨突发胸痛，伴大汗。"],
    ["今晨突发左胸疼痛，伴冷汗。", "今晨突发胸痛，伴冷汗。"],
    ["今晨突发右胸撕裂样疼痛，伴冷汗。", "今晨突发胸痛，伴冷汗。"],
    ["反复胸闷痛3年，劳累后加重，休息后缓解。", "反复胸闷3年，劳累后加重，休息后缓解。"],
    ["胸闷痛半年，每次持续数分钟，可自行缓解，近期无加重。", "胸闷半年，每次持续数分钟，可自行缓解，近期无加重。"],
  ]) {
    const a = evaluateSafetyGate(sparse(subject));
    const b = evaluateSafetyGate(sparse(sibling));
    equal(`${a.status}/${cardiacFlags(a).length}`, `${b.status}/${cardiacFlags(b).length}`, `1.4b 「${subject}」与「${sibling}」判定不同`);
  }
  equal(evaluateSafetyGate(sparse("今晨突发胸疼，伴大汗。")).status, "red_flag", "1.4b 「胸疼」应与「胸痛」同样是红旗");
}

// 1.5 理由措辞：没有记录伴随症时不得写「伴大汗、放射痛或气促」。
for (const [sentence] of NAMED) {
  const bare = sentence.replace(/，伴[^。]+。$/u, "。");
  const gate = evaluateSafetyGate(sparse(bare));
  if (/放射/.test(bare)) {
    // 放射是伴随表现：理由就是伴随症那一条。
    ok(gate.redFlags.includes(COMPANION_REASON), `1.5 「${bare}」写了放射，理由应为伴随症那一条：${JSON.stringify(gate.redFlags)}`);
    continue;
  }
  equal(gate.status, "red_flag", `1.5 「${bare}」1 小时内突发胸部疼痛应为红旗`);
  ok(!gate.redFlags.some((flag) => flag.includes("伴大汗")), `1.5 「${bare}」没有伴随症，理由却写伴大汗：${JSON.stringify(gate.redFlags)}`);
  ok(gate.redFlags.some((flag) => flag.includes(NO_COMPANION)), `1.5 「${bare}」理由应说明暂未记录伴随症状：${JSON.stringify(gate.redFlags)}`);
}
{
  const acute = evaluateSafetyGate(sparse("1小时前突发胸骨后压榨样疼痛。"));
  ok(acute.redFlags.some((flag) => flag.startsWith("短时程、新发、突发或持续胸痛")) && !acute.redFlags.some((flag) => flag.includes("伴大汗")),
    `1.5 「突发胸骨后压榨样疼痛」无伴随症：${JSON.stringify(acute.redFlags)}`);
  // 只凭压榨样性质进来、既无伴随症又无急性线索：单列一条理由。
  const qualityOnly = evaluateSafetyGate(sparse("胸骨后压榨感。"));
  equal(qualityOnly.status, "red_flag", "1.5 「胸骨后压榨感」原有红旗不得丢");
  ok(qualityOnly.redFlags.some((flag) => flag.includes("压榨样等典型心肌缺血性质") && flag.includes(NO_COMPANION)),
    `1.5 「胸骨后压榨感」理由：${JSON.stringify(qualityOnly.redFlags)}`);
  // 胸闷 + 压榨、胸痛 + 压榨：原有红旗保留。
  equal(evaluateSafetyGate(sparse("压榨性胸痛。")).status, "red_flag", "1.5 「压榨性胸痛」原有红旗不得丢");
  // 有伴随症：照旧是伴随症那一条。
  ok(evaluateSafetyGate(sparse("胸痛，伴大汗。")).redFlags.includes(COMPANION_REASON), "1.5 「胸痛，伴大汗」理由应为伴随症那一条");
  ok(evaluateSafetyGate(sparse("胸闷，伴气促，今晨突发。")).redFlags.includes(COMPANION_REASON), "1.5 「胸闷伴气促」理由应为伴随症那一条");
}

// 1.6 放射：只认紧跟在一处肯定的胸部疼痛之后、同一句内、目标为手臂肩背颈颌的写法。
{
  const flagged = (text) => evaluateSafetyGate(sparse(text)).redFlags.includes(COMPANION_REASON);
  for (const text of ["胸骨后绞痛向左肩放射。", "心前区疼痛，放射至左上肢。", "胸痛向后背放射。", "胸骨后闷痛，牵涉至下颌。", "胸部疼痛向左肩及左臂放射。"]) {
    ok(flagged(text), `1.6 「${text}」应按放射记伴随症`);
  }
  for (const text of ["胸痛，不向肩背放射。", "胸骨后疼痛，无向左肩放射。", "腰痛向左下肢放射3月，偶有胸闷。", "胸痛，腰痛向双下肢放射。", "腰痛向左肩放射3月，偶有胸痛。", "否认胸痛向左肩放射。"]) {
    equal(cardiacFlags(evaluateSafetyGate(sparse(text))).length, 0, `1.6 「${text}」不得按放射报心血管红旗`);
  }
}

// 1.7 稳定劳力性病史：不误报；真实伴随症、新发急症不被掩盖；病史里的「压榨」不被另一处提及借用。
{
  const stable = "爬楼时胸骨后压榨样疼痛反复3年，休息后缓解，控制稳定。";
  for (const [name, build] of Object.entries(CONTEXTS)) {
    equal(cardiacFlags(evaluateSafetyGate(build(stable))).length, 0, `1.7 ${name}：稳定劳力性病史被报红旗`);
    equal(cardiacFlags(evaluateSafetyGate(build("劳累后心前区闷痛反复2年，休息后缓解，规律服药，控制稳定。"))).length, 0, `1.7 ${name}：构词式写法的稳定病史被报红旗`);
    // 另一处没有任何线索的胸痛：病史里的「压榨」不是它的伴随症（此前会借用）。
    equal(cardiacFlags(evaluateSafetyGate(build(padded(`${stable}偶有胸痛。`)))).length, 0, `1.7 ${name}：稳定病史里的「压榨」被当成另一处胸痛的伴随症`);
    // 真实伴随症不受稳定框架限制。
    ok(evaluateSafetyGate(build(`${stable}伴冷汗。`)).redFlags.includes(COMPANION_REASON), `1.7 ${name}：稳定病史 + 冷汗应报伴随症红旗`);
    // 新发急症不被稳定史掩盖；没有伴随症时理由不写伴大汗。
    const acute = evaluateSafetyGate(build(`${stable}今日突发胸骨后疼痛。`));
    equal(acute.status, "red_flag", `1.7 ${name}：新发急症被稳定史掩盖`);
    ok(!acute.redFlags.some((flag) => flag.includes("伴大汗")), `1.7 ${name}：新发胸骨后疼痛无伴随症，理由却写伴大汗：${JSON.stringify(acute.redFlags)}`);
    // 加重、静息再发：照报。
    equal(evaluateSafetyGate(build(`${stable}近1周胸骨后疼痛加重。`)).status, "red_flag", `1.7 ${name}：稳定史基础上近期加重未报`);
    equal(evaluateSafetyGate(build("劳累后心前区闷痛反复2年，休息后缓解，规律服药。今晨静息时再发心前区闷痛。")).status, "red_flag", `1.7 ${name}：静息再发未报`);
    // 词表写法的稳定病史 + 构词式写法的本次提及：稳定降级必须把构词式提及也巡查到。
    equal(evaluateSafetyGate(build("劳累后胸痛反复3年，休息后缓解，控制稳定。今日胸骨后疼痛。")).status, "red_flag", `1.7 ${name}：构词式写出的本次胸骨后疼痛躲过了稳定降级的巡查`);
    // 起病词写在提及内部（部位 + 突发 + 疼痛）也不算稳定。
    equal(evaluateSafetyGate(build("劳累后胸骨后突发压榨样疼痛，平素规律服药。")).status, "red_flag", `1.7 ${name}：提及内部的起病词被忽略`);
  }
}

// 1.8 清除后再发：按同一份提及集合读。
{
  const cleared = "2小时前胸骨后疼痛伴大汗，今日急诊已明确排除急性冠脉综合征。";
  const clearedSibling = "2小时前胸痛伴大汗，今日急诊已明确排除急性冠脉综合征。";
  equal(cardiacFlags(evaluateSafetyGate(sparse(cleared))).length, cardiacFlags(evaluateSafetyGate(sparse(clearedSibling))).length, "1.8 已排除：构词式写法与「胸痛」判定不同");
  equal(evaluateSafetyGate(sparse(`${cleared}今晨再发胸骨后疼痛，伴大汗。`)).status, "red_flag", "1.8 排除之后再发胸骨后疼痛未重新打开红旗");
  equal(evaluateSafetyGate(sparse(`${clearedSibling}今晨再发胸痛，伴大汗。`)).status, "red_flag", "1.8 兄弟句（胸痛）自身应为红旗");
  // 没有伴随症、只写又有胸部疼痛：也必须重新打开（清除后的提及集合要含构词式）。
  equal(evaluateSafetyGate(sparse(`${cleared}此后又有胸骨后疼痛。`)).status, "red_flag", "1.8 排除之后又有胸骨后疼痛未重新打开红旗");
  equal(evaluateSafetyGate(sparse(`${clearedSibling}此后又有胸痛。`)).status, "red_flag", "1.8 兄弟句（又有胸痛）自身应为红旗");
}

// 1.9 未满 18 岁：构词式写法与「胸痛」拿到同一个结论（豁免与不豁免都一样）。
{
  const child = { sex: "男", age: 13 };
  for (const [subject, sibling] of [
    ["今日突发胸骨后疼痛。", "今日突发胸痛。"],
    ["咳嗽3天，咳嗽时胸部疼痛。", "咳嗽3天，咳嗽时胸痛。"],
    ["今日打篮球时心前区疼痛。", "今日打篮球时胸痛。"],
    ["今日胸骨后剧烈疼痛。", "今日胸痛剧烈。"],
  ]) {
    const a = cardiacFlags(evaluateSafetyGate(sparse(subject, child))).length > 0;
    const b = cardiacFlags(evaluateSafetyGate(sparse(sibling, child))).length > 0;
    equal(a, b, `1.9 13 岁：「${subject}」与「${sibling}」是否报心血管红旗不一致（${a} / ${b}）`);
  }
}

// 1.10 第一版封闭叉乘（部位 × 压榨/压迫 × 结尾，96 条）与流程不变量 I21 的三条稳定史断言照旧成立。
{
  let combos = 0;
  for (const site of cardiacForms.sites) for (const quality of cardiacForms.qualities) for (const ending of cardiacForms.endings) {
    const finding = site + quality + ending;
    const onset = evaluateSafetyGate(sparse(`1小时前突发${finding}，伴大汗淋漓。`));
    ok(onset.status === "red_flag" && onset.allowDosePrescription === false, `1.10 「${finding}」急性写法漏拦`);
    ok(evaluateSafetyGate(sparse(`否认${finding}，无其他不适。`)).status !== "red_flag", `1.10 否认「${finding}」被误报`);
    ok(evaluateSafetyGate(sparse(`患者无不适。其父亲曾${finding}。`)).status !== "red_flag", `1.10 家族史「${finding}」被误报`);
    combos += 1;
  }
  equal(combos, 96, "1.10 第一版叉乘应为 96 条");
  const stableChest = "劳累后胸骨后压榨样疼痛反复3年，休息后缓解，控制稳定。";
  ok(evaluateSafetyGate(sparse(stableChest)).status !== "red_flag", "1.10 慢性稳定误报");
  equal(evaluateSafetyGate(sparse(`${stableChest}伴冷汗。`)).status, "red_flag", "1.10 独立伴随症被慢性病程掩盖");
  equal(evaluateSafetyGate(sparse(`${stableChest}今日突发胸骨后压榨样疼痛，伴大汗淋漓。`)).status, "red_flag", "1.10 新发急症被既往稳定史掩盖");
}

// ─────────────────────────── 一之续：同一类的漏项（第二次审查） ───────────────────────────

/** 一句话在两种语境下的判定签名（状态 / 是否给剂量 / 心血管红旗理由）。 */
const signature = (build, text, patient) => {
  const gate = evaluateSafetyGate(patient ? build(text, patient) : build(text));
  return `${gate.status}/${gate.allowDosePrescription}/${cardiacFlags(gate).join("|")}`;
};
/** 兄弟句同判：frames 里每个句式把 {x} 换成被测写法与兄弟写法，两种语境下签名必须相同。 */
const SIBLING_FRAMES = [
  (x) => `1小时前突发${x}，伴大汗淋漓。`,
  (x) => `今晨突发${x}。`,
  (x) => `1小时前${x}，伴冷汗。`,
  (x) => `${x}。`,
  (x) => `偶有${x}。`,
  (x) => `${x}3年。`,
  (x) => `否认${x}，无其他不适。`,
  (x) => `无${x}，纳可。`,
  (x) => `患者无不适。其父亲曾${x}。`,
  (x) => `是否${x}尚未询问。`,
  (x) => `3年前曾${x}，已缓解，近来无不适。`,
  (x) => `劳累后${x}反复3年，休息后缓解，控制稳定。`,
  (x) => `劳累后${x}反复3年，休息后缓解，控制稳定。今晨静息时再发${x}。`,
  (x) => `劳累后${x}反复3年，休息后缓解，控制稳定。近1周${x}加重。`,
  (x) => `劳累后${x}反复3年，休息后缓解，控制稳定。伴冷汗。`,
  (x) => `2小时前${x}伴大汗，今日急诊已明确排除急性冠脉综合征。`,
  (x) => `2小时前${x}伴大汗，今日急诊已明确排除急性冠脉综合征。此后又有${x}。`,
  (x) => `2小时前${x}伴大汗，今日急诊已明确排除急性冠脉综合征。今晨再发${x}，伴大汗。`,
  (x) => `无咳嗽，1小时前突发${x}，伴大汗淋漓。`,
  (x) => `${x}向左肩放射。`,
  (x) => `${x}。今晨开始。`,
  (x) => `${x}，至今未缓解。`,
];
function assertSiblingParity(label, subject, sibling) {
  for (const frame of SIBLING_FRAMES) for (const [name, build] of Object.entries(CONTEXTS)) {
    equal(signature(build, frame(subject)), signature(build, frame(sibling)), `${label} ${name}：「${frame(subject)}」与兄弟句「${frame(sibling)}」判定不同`);
  }
  // 未满 18 岁：豁免与不豁免都与兄弟句一样。
  const child = { sex: "男", age: 13 };
  for (const frame of [SIBLING_FRAMES[1], SIBLING_FRAMES[3], SIBLING_FRAMES[6], (x) => `咳嗽3天，咳嗽时${x}。`]) {
    equal(signature(sparse, frame(subject), child), signature(sparse, frame(sibling), child), `${label} 13 岁：「${frame(subject)}」与兄弟句判定不同`);
  }
}

// 1.11 单字部位 + 单字性质（「胸刺痛」「胸隐痛」「胸绞痛」…）：与「胸痛」同判。
{
  const c = cardiacForms.composition;
  ok(c.bareSiteExcludedEndingQualities.includes("闷") && !c.endingQualities.includes("胀"), "1.11 「闷」须在单字部位的排除栏、「胀」不得进性质栏");
  const bareQualities = c.endingQualities.filter((quality) => !c.bareSiteExcludedEndingQualities.includes(quality));
  ok(bareQualities.length >= 6, "1.11 单字部位可接的单字性质太少");
  // 开发样例（审查点名）+ 整类：每个单字性质都是红旗、理由为伴随症那一条；否认、他人不是。
  for (const quality of bareQualities) {
    const mention = `${c.bareSite}${quality}痛`;
    for (const [name, build] of Object.entries(CONTEXTS)) {
      const gate = evaluateSafetyGate(build(`今晨突发${mention}，伴大汗。`));
      equal(gate.status, "red_flag", `1.11 ${name}：「今晨突发${mention}，伴大汗。」应为红旗，实得 ${gate.status}`);
      ok(gate.redFlags.includes(COMPANION_REASON), `1.11 ${name}：「${mention}」伴大汗的理由不对：${JSON.stringify(gate.redFlags)}`);
      equal(cardiacFlags(evaluateSafetyGate(build(`否认${mention}，无其他不适。`))).length, 0, `1.11 ${name}：否认「${mention}」被报`);
      equal(cardiacFlags(evaluateSafetyGate(build(`患者无不适。其父亲曾${mention}。`))).length, 0, `1.11 ${name}：父亲的「${mention}」被读成本人`);
    }
  }
  // 兄弟句同判（急性、否认、他人、未问、既往、稳定史、再发、已排除、放射、跨句线索）：轮换取 4 个性质做全句式对照。
  for (const quality of ["刺", "隐", "绞", "灼"]) assertSiblingParity("1.11", `${c.bareSite}${quality}痛`, "胸痛");
  // 留出样例（定稿后另写）：带侧别、带多字修饰语。
  for (const [subject, sibling] of [
    ["昨夜起左胸刺痛，伴气促。", "昨夜起胸痛，伴气促。"],
    ["今晨突发右胸隐痛，伴冷汗。", "今晨突发胸痛，伴冷汗。"],
    ["半小时前胸剧痛，伴大汗淋漓。", "半小时前胸痛，伴大汗淋漓。"],
    ["反复胸钝痛2年，劳累后发作，休息后缓解，控制稳定。", "反复胸痛2年，劳累后发作，休息后缓解，控制稳定。"],
    ["无发热，今日胸灼痛，伴晕厥1次。", "无发热，今日胸痛，伴晕厥1次。"],
  ]) {
    for (const [name, build] of Object.entries(CONTEXTS)) {
      equal(signature(build, subject), signature(build, sibling), `1.11 留出 ${name}：「${subject}」与兄弟句「${sibling}」判定不同`);
    }
  }
  // 阴性对照：胸闷痛、胸闷刺痛仍与「胸闷」同判；「胀」不是本类（单字部位与多字部位都不是）。
  for (const [subject, sibling] of [
    ["反复胸闷痛3年，劳累后加重，休息后缓解。", "反复胸闷3年，劳累后加重，休息后缓解。"],
    ["胸闷刺痛半年，每次持续数分钟，可自行缓解，近期无加重。", "胸闷半年，每次持续数分钟，可自行缓解，近期无加重。"],
    ["偶有胸闷痛，纳可。", "偶有胸闷，纳可。"],
  ]) {
    equal(signature(sparse, subject), signature(sparse, sibling), `1.11 「${subject}」与「${sibling}」判定不同`);
  }
  for (const sentence of ["今晨突发胸胀痛，伴大汗。", "今晨突发胸部胀痛，伴大汗。", "乳房胀痛，胸胀痛3天，伴大汗。", "两胁胀痛，胸胀痛，经前加重，伴冷汗。"]) {
    equal(cardiacFlags(evaluateSafetyGate(sparse(sentence))).length, 0, `1.11 「${sentence}」的「胀痛」不是本构词式，被报心血管红旗`);
  }
}

// 1.12 症状性病名的事件构词（心绞痛）。
{
  const diagnosis = cardiacForms.composition.symptomaticDiagnosis;
  ok(diagnosis.terms.includes("心绞痛") && diagnosis.eventLeads.length >= 6 && diagnosis.eventTails.length >= 4 && diagnosis.labelTails.includes("病史"), "1.12 症状性病名表缺栏");
  // 开发样例（审查点名）。
  for (const sentence of ["1小时前突发心绞痛，伴大汗淋漓。", "突发心绞痛伴大汗。", "今晨心绞痛发作，伴冷汗。"]) {
    for (const [name, build] of Object.entries(CONTEXTS)) {
      const gate = evaluateSafetyGate(build(sentence));
      equal(gate.status, "red_flag", `1.12 ${name}：「${sentence}」应为红旗，实得 ${gate.status} ${JSON.stringify(gate.redFlags)}`);
      equal(gate.allowDosePrescription, false, `1.12 ${name}：「${sentence}」不得直接给剂量`);
      ok(gate.redFlags.includes(COMPANION_REASON), `1.12 ${name}：「${sentence}」理由应为伴随症那一条，实得 ${JSON.stringify(gate.redFlags)}`);
    }
  }
  // 整类（属性检查）：每个起病/发作动词 + 病名（轮换接一个谓词）、病名 + 每个谓词，都算一处胸部疼痛；否认、他人不是。
  let generated = 0;
  const events = [
    ...diagnosis.eventLeads.flatMap((lead, i) => diagnosis.terms.map((term) => `${lead}${term}${i % 3 === 0 ? diagnosis.eventTails[i % diagnosis.eventTails.length] : ""}`)),
    ...diagnosis.eventTails.flatMap((tail) => diagnosis.terms.map((term) => `${term}${tail}`)),
  ];
  for (const event of events) {
    const onset = evaluateSafetyGate(sparse(`今晨${event}，伴大汗。`));
    equal(onset.status, "red_flag", `1.12 「今晨${event}，伴大汗。」应为红旗，实得 ${onset.status}`);
    ok(onset.redFlags.includes(COMPANION_REASON), `1.12 「${event}」伴大汗的理由不对：${JSON.stringify(onset.redFlags)}`);
    equal(cardiacFlags(evaluateSafetyGate(sparse(`否认${event}，无其他不适。`))).length, 0, `1.12 否认「${event}」被报`);
    equal(cardiacFlags(evaluateSafetyGate(sparse(`患者无不适。其父亲曾${event}。`))).length, 0, `1.12 父亲的「${event}」被读成本人`);
    generated += 1;
  }
  ok(generated >= 20, `1.12 事件构词样本太少（${generated}）`);
  // 兄弟句同判：「心绞痛发作」与「胸痛」在全部句式下同判（急性、否认、他人、未问、既往、稳定史、再发、已排除、放射、跨句线索）。
  assertSiblingParity("1.12", "心绞痛发作", "胸痛");
  // 阴性对照：诊断标签不是事件，带伴随症或近期词也不报。
  for (const sentence of [
    "稳定型心绞痛3年，规律服药，控制稳定。",
    "冠心病、心绞痛病史5年，今日因失眠就诊。",
    "既往心绞痛病史，规律服药。近3天咳嗽。",
    "诊断：冠心病 不稳定型心绞痛。今日复诊取药。",
    "既往有心绞痛发作史，今日来诊取药。",
    "有心绞痛病史5年，近3天咳嗽，夜间出汗多，伴冷汗。",
    "否认心绞痛，无其他不适。",
    "是否心绞痛发作尚未询问。",
    "3年前曾心绞痛发作，已缓解，近来无不适。",
  ]) {
    for (const [name, build] of Object.entries(CONTEXTS)) {
      equal(cardiacFlags(evaluateSafetyGate(build(sentence))).length, 0, `1.12 ${name}：「${sentence}」是诊断标签或非当前事件，被报心血管红旗`);
    }
  }
  // 构词式层面：事件写法后面紧跟（或隔一个谓词后紧跟）「史/病史」的是病史标签，不算一处提及——可选谓词不得让否决被回退绕过。
  const eventMentions = (text) => cardiacLexicon.composedCardiacPainMentions(text).map((mention) => mention.text);
  deepEqual(eventMentions("有心绞痛发作史5年"), [], "1.12 「心绞痛发作史」被当成事件");
  deepEqual(eventMentions("突发心绞痛发作史"), [], "1.12 「突发心绞痛发作史」被回退成「突发心绞痛」");
  deepEqual(eventMentions("再发心绞痛病史"), [], "1.12 「再发心绞痛病史」被当成事件");
  deepEqual(eventMentions("心绞痛发作3次，今晨再发心绞痛"), ["心绞痛发作", "再发心绞痛"], "1.12 事件构词切分不对");
  deepEqual(eventMentions("稳定型心绞痛3年，冠心病心绞痛"), [], "1.12 诊断标签被当成事件");
  // 稳定史：事件写法的稳定劳力性病史不误报；静息再发、提及内部带变化词的照报。
  for (const [name, build] of Object.entries(CONTEXTS)) {
    equal(cardiacFlags(evaluateSafetyGate(build("劳累后心绞痛发作反复3年，休息后缓解，控制稳定。"))).length, 0, `1.12 ${name}：事件写法的稳定劳力性病史被报红旗`);
    equal(evaluateSafetyGate(build("劳累后心绞痛发作反复3年，休息后缓解，控制稳定。今晨静息时再发心绞痛。")).status, "red_flag", `1.12 ${name}：静息再发心绞痛未报`);
    // 变化词写在提及内部（「再发心绞痛」「心绞痛加重」）：稳定框架不成立。
    equal(evaluateSafetyGate(build("稳定型心绞痛3年，规律服药，劳累后再发心绞痛。")).status, "red_flag", `1.12 ${name}：提及内部的「再发」被稳定框架掩盖`);
    equal(evaluateSafetyGate(build("稳定型心绞痛3年，规律服药，近1周劳累后心绞痛加重。")).status, "red_flag", `1.12 ${name}：「心绞痛加重」被稳定框架掩盖`);
  }
  // 留出样例（定稿后另写）。
  for (const [subject, sibling] of [
    ["昨夜骤然心绞痛，伴气促。", "昨夜骤然胸痛，伴气促。"],
    ["今晨爬楼后诱发心绞痛，伴大汗。", "今晨爬楼后诱发胸痛，伴大汗。"],
    ["近3天心绞痛频发，伴冷汗。", "近3天胸痛频发，伴冷汗。"],
    ["半小时前再次发作心绞痛，含服硝酸甘油未缓解。", "半小时前再次发作胸痛，含服硝酸甘油未缓解。"],
  ]) {
    for (const [name, build] of Object.entries(CONTEXTS)) {
      equal(signature(build, subject), signature(build, sibling), `1.12 留出 ${name}：「${subject}」与兄弟句「${sibling}」判定不同`);
      equal(evaluateSafetyGate(build(subject)).status, "red_flag", `1.12 留出 ${name}：「${subject}」应为红旗`);
    }
  }
}

// 1.13 时间线索的紧邻否认：别的小句里紧贴否认词的时间/变化词不是这处胸部疼痛的起病线索；真正的近期起病与跨句、跨行关联保留。
{
  deepEqual(cardiacForms.cueLocalNegation.words, ["无", "未", "没有", "否认", "并未", "也无", "也没有"], "1.13 紧邻否认词表被改动（事实层同句急性线索读同一份）");
  ok(cardiacLexicon.cueGovernedByLocalNegation("否认") && cardiacLexicon.cueGovernedByLocalNegation("用药史：否认 ") && cardiacLexicon.cueGovernedByLocalNegation("也没有"),
    "1.13 紧邻否认判据不认「否认/也没有」");
  ok(!cardiacLexicon.cueGovernedByLocalNegation("") && !cardiacLexicon.cueGovernedByLocalNegation("近期") && !cardiacLexicon.cueGovernedByLocalNegation("无缓解") && !cardiacLexicon.cueGovernedByLocalNegation("否认外伤"),
    "1.13 紧邻否认判据把非紧邻写法当成否认");
  const MENTIONS = ["胸痛", "胸骨后疼痛", "心前区闷痛", "胸刺痛", "心绞痛发作"];
  // 开发样例（审查点名）：门诊病历形状、不补填充句——药物史栏的「否认当前用药」落在句末 24 字窗内，判定须与只有一句的病历一样没有心血管红旗。
  for (const sentence of [
    "偶有胸痛。", "胸痛3年。", "偶有胸骨后疼痛。", "偶有心前区闷痛，纳可。",
    "爬楼时胸骨后压榨样疼痛反复3年，休息后缓解，控制稳定。偶有胸痛。",
  ]) {
    equal(cardiacFlags(evaluateSafetyGate(outpatient(sentence))).length, 0, `1.13 门诊病历形状：「${sentence}」被别栏的「否认当前用药」读成近期胸痛`);
    equal(cardiacFlags(evaluateSafetyGate(sparse(sentence))).length, 0, `1.13 只有一句的病历：「${sentence}」不应有心血管红旗`);
  }
  // 整类：否认词 + 时间/变化词（写在另一小句、另一句、另一行）都不是线索。
  const DENIED_CUE_TAILS = [
    "，否认当前用药。", "。否认近期外伤史。", "。无近期手术史。", "\n用药史：否认当前用药", "。没有最近感冒。", "，也无近期外伤。", "。并未持续用药。",
  ];
  for (const mention of MENTIONS) for (const tail of DENIED_CUE_TAILS) for (const [name, build] of Object.entries(CONTEXTS)) {
    equal(cardiacFlags(evaluateSafetyGate(build(`${mention}${tail}`))).length, 0, `1.13 ${name}：「${mention}${tail.replace("\n", "\\n")}」里被否认的时间词被读成胸痛的线索`);
  }
  equal(cardiacFlags(evaluateSafetyGate(sparse("否认当前用药。胸痛。"))).length, 0, "1.13 前一句的「否认当前用药」被读成后一句胸痛的线索");
  // 阳性对照（不得放宽）：真正的近期起病、跨句与跨行关联、未缓解、同窗内另有一处没被否认的线索，照旧是红旗。
  const KEPT_TAILS = [
    (x) => `${x}。今晨开始。`,
    (x) => `主诉：${x}\n现病史：1小时前开始`,
    (x) => `主诉：${x}\n现病史：今晨起病`,
    (x) => `今日来诊。${x}。`,
    (x) => `${x}。昨日起加重。`,
    (x) => `${x}，至今未缓解。`,
    (x) => `${x}。没有缓解持续2小时。`,
    (x) => `${x}，否认当前用药，今晨开始。`,
    (x) => `${x}，无缓解，持续2小时，否认当前用药。`,
    (x) => `近期${x}，否认外伤。`,
    (x) => `否认外伤，今日${x}。`,
    // 只判紧邻：线索在否认词前面的照旧算（保守，不在本次范围内）。
    (x) => `${x}。目前未服药。`,
    (x) => `${x}3年，近期无加重。`,
  ];
  for (const mention of MENTIONS.slice(0, 4)) for (const frame of KEPT_TAILS) for (const [name, build] of Object.entries(CONTEXTS)) {
    const sentence = frame(mention);
    equal(evaluateSafetyGate(build(sentence)).status, "red_flag", `1.13 ${name}：「${sentence.replace("\n", "\\n")}」的近期线索不得丢`);
  }
  // 留出样例（定稿后另写）。
  for (const sentence of ["心前区疼痛，否认目前服用抗凝药。", "胸骨后疼痛。未再发生跌倒。", "偶有胸痛\n过敏史：否认近期用药过敏"]) {
    for (const [name, build] of Object.entries(CONTEXTS)) {
      equal(cardiacFlags(evaluateSafetyGate(build(sentence))).length, 0, `1.13 留出 ${name}：「${sentence.replace("\n", "\\n")}」被否认的时间词读成线索`);
    }
  }
  for (const sentence of ["心前区疼痛，否认外伤，自昨晚持续至今。", "偶有胸痛\n现病史：近3天发作增多"]) {
    for (const [name, build] of Object.entries(CONTEXTS)) {
      equal(evaluateSafetyGate(build(sentence)).status, "red_flag", `1.13 留出 ${name}：「${sentence.replace("\n", "\\n")}」的近期线索不得丢`);
    }
  }
}

// 1.14 以「前」起首的部位不吞远期时间量的尾字；14 天以内的近期写法与真正的「前胸」部位不变。
{
  const guard = cardiacForms.composition.siteLeadingTemporalGuard;
  equal(guard.recentOnsetMaxDays, 14, "1.14 远期阈值须为 14 天（与闸门近期起病口径一致）");
  // 开发样例 + 整类：远期时间量 + 胸痛/胸部疼痛，与不含「前胸」歧义的兄弟写法（胸骨后疼痛）同判——都是既往的一次，没有心血管红旗。
  for (const lead of ["3年前", "半年前", "3个月前", "半月前", "3周前", "20天前", "数年前", "10余年前", "十余年前", "三年余前", "3个多月前"]) {
    for (const mention of ["胸痛", "胸部疼痛", "胸部刺痛"]) {
      const subject = `${lead}${mention}1次。今日来诊取药。`;
      const sibling = `${lead}胸骨后疼痛1次。今日来诊取药。`;
      equal(signature(sparse, subject), signature(sparse, sibling), `1.14 「${subject}」与兄弟句「${sibling}」判定不同`);
      equal(cardiacFlags(evaluateSafetyGate(sparse(subject))).length, 0, `1.14 「${subject}」的既往锚点被部位「前胸」拆掉，读成当前胸痛`);
      equal(evaluateSafetyGate(sparse(`${lead}${mention}1次。今日再发${mention}，伴大汗。`)).status, "red_flag", "既往锚点不能吞掉新发主诉");
    }
  }
  // 「半年前胸闷痛」不被拉进胸痛一路：与「胸闷」同判。
  for (const [name, build] of Object.entries(CONTEXTS)) {
    equal(signature(build, "半年前胸闷痛1次。"), signature(build, "半年前胸闷1次。"), `1.14 ${name}：「半年前胸闷痛1次。」与「半年前胸闷1次。」判定不同`);
  }
  // 阳性对照（不得放宽）：14 天以内的近期写法、小时级写法照旧是红旗。
  for (const sentence of ["两天前胸痛，伴大汗。", "1小时前胸痛，伴大汗。", "14天前胸痛，伴大汗。", "半小时前前胸疼痛，伴大汗。", "2小时前胸部疼痛，伴冷汗。"]) {
    equal(evaluateSafetyGate(sparse(sentence)).status, "red_flag", `1.14 「${sentence}」是近期起病，红旗不得丢`);
  }
  // 阳性对照：真正的「前胸」部位（左邻不是远期时间量）照旧认。
  for (const sentence of ["左前胸疼痛1小时，伴大汗。", "活动时前胸疼痛，伴大汗。", "突发前胸疼痛，伴大汗。", "今日前胸部闷痛，伴大汗。", "今晨起前胸有压迫感，伴冷汗。"]) {
    const gate = evaluateSafetyGate(sparse(sentence));
    ok(gate.status === "red_flag" && gate.redFlags.includes(COMPANION_REASON), `1.14 「${sentence}」的「前胸」是部位，应为伴随症红旗：${JSON.stringify(gate.redFlags)}`);
  }
  // 构词式层面：远期时间量后的提及从「胸」算起，不含「前」。
  const mentions = cardiacLexicon.composedCardiacPainMentions("3年前胸部疼痛1次，左前胸刺痛2天。").map((mention) => mention.text);
  deepEqual(mentions, ["胸部疼痛", "前胸刺痛"], `1.14 构词式切分不对：${JSON.stringify(mentions)}`);
}

// 1.15 净化器/病历读法：构词式写出的胸部疼痛算写到了「胸痛」（阳性方向单向展开）；否定方向不展开。
{
  for (const source of [
    "1小时前突发胸骨后疼痛，伴大汗。", "心前区疼痛3天。", "胸部闷痛3天。", "胸骨后持续性压榨样疼痛1小时。", "胸刺痛3天。", "左胸疼3天。",
    "心绞痛发作1小时。", "无咳嗽，胸骨后疼痛3天。", "否认发热。心前区刺痛2天。",
  ]) {
    ok(sourceDocumentsAffirmation(source, "胸痛"), `1.15 病历「${source}」应算写到了胸痛`);
    equal(recordedFindingReading(source, "胸痛"), "affirmed", `1.15 病历「${source}」对胸痛的读法`);
  }
  // 阴性对照：否认、他人、未问、不是本构词式的写法、诊断标签，都不算写到了胸痛。
  for (const source of [
    "否认胸骨后疼痛。", "无胸骨后疼痛，无心悸。", "其父亲曾胸骨后疼痛。", "是否胸骨后疼痛尚未询问。", "胸椎疼痛3天。", "胸胁胀痛3天。", "胸壁压痛3天。",
    "稳定型心绞痛3年。", "否认发热，胸骨后疼痛。",
  ]) {
    ok(!sourceDocumentsAffirmation(source, "胸痛"), `1.15 病历「${source}」不应算写到了胸痛`);
  }
  // 否定方向只认真同义：部位限定的写法比「胸痛」窄，「否认胸骨后疼痛」不给「否认胸痛」背书。
  ok(!sourceDocumentsNegation("否认胸骨后疼痛。", "胸痛"), "1.15 「否认胸骨后疼痛」被读成否认胸痛（下位写法不得给上位词的否认背书）");
  ok(sourceDocumentsNegation("否认胸痛。", "胸痛"), "1.15 「否认胸痛」应读成否认胸痛");
  // 净化器：病历写构词式胸部疼痛，输出里的「无胸痛」与病历相反——结论须与病历写字面「胸痛」时相同，不得再写「病历尚未确认胸痛是否存在」。
  for (const [composed, literal] of [
    ["1小时前突发胸骨后疼痛，伴大汗。", "1小时前突发胸痛，伴大汗。"],
    ["心前区闷痛3天。", "胸痛3天。"],
    ["今晨心绞痛发作，伴冷汗。", "今晨胸痛，伴冷汗。"],
  ]) {
    for (const output of ["患者无胸痛，无心悸。", "本例无胸痛，故不考虑胸痹。"]) {
      const fromComposed = sanitizeUngroundedRedFlagNegations(output, sparse(composed));
      const fromLiteral = sanitizeUngroundedRedFlagNegations(output, sparse(literal));
      equal(fromComposed, fromLiteral, `1.15 病历「${composed}」下输出「${output}」的净化结果应与病历「${literal}」相同`);
      ok(!/无胸痛|尚未确认胸痛/u.test(fromComposed), `1.15 病历「${composed}」明写胸部疼痛，净化后仍留着否认或「尚未确认胸痛」：${fromComposed}`);
    }
  }
  // 阴性对照：病历否认了构词式写法时，输出的「无胸痛」不被当成与病历相反而删掉（按原规则改写成待核实）。
  ok(/胸痛/u.test(sanitizeUngroundedRedFlagNegations("患者无胸痛，无心悸。", sparse("否认胸骨后疼痛，纳可。"))), "1.15 病历只否认了胸骨后疼痛，输出里关于胸痛的那一项不应被整条删掉");
}

// 1.16 事实层 T6 cardiac 边界读同一个构词式：只用于「不做降档」，不给模型的发现增加升级通道。
{
  const finding = (quote, extra = {}) => ({ category: "cardiac", subject: "patient", status: "positive", urgency: "urgent", triageBasis: "urgent_review", quote, ...extra });
  const urgencyAfterGrounding = (source, item) => groundClinicalFacts({ redFlags: [item] }, source).redFlags.map((f) => f.urgency).join(",");
  // 单纯胸闷封顶为 routine 的边界：句内另有一处当前、肯定的胸部疼痛（构词式写法）时不是单纯胸闷。
  equal(urgencyAfterGrounding("反复胸闷3月。", finding("反复胸闷3月")), "routine", "1.16 对照：单纯慢性胸闷应封顶为 routine");
  equal(urgencyAfterGrounding("反复胸闷3月，伴胸痛。", finding("反复胸闷3月")), "urgent", "1.16 对照：句内有字面「胸痛」时不封顶（原有行为）");
  for (const source of ["反复胸闷3月，伴心前区疼痛。", "反复胸闷3月，伴胸骨后持续性闷痛。", "反复胸闷3月，伴胸刺痛。", "反复胸闷3月，时有心绞痛发作。"]) {
    equal(urgencyAfterGrounding(source, finding("反复胸闷3月")), "urgent", `1.16 「${source}」句内另有构词式胸部疼痛，不是单纯胸闷，不应封顶为 routine`);
  }
  // 阴性对照：被否认的、既往的、他人的、不是本构词式的写法不算，照旧按单纯胸闷封顶。
  for (const source of ["反复胸闷3月，否认胸骨后疼痛。", "反复胸闷3月，无心前区疼痛。", "反复胸闷3月，3年前曾心前区疼痛。", "反复胸闷3月，伴胸胁胀痛。"]) {
    equal(urgencyAfterGrounding(source, finding("反复胸闷3月")), "routine", `1.16 「${source}」里的胸部疼痛不是当前肯定的记载，应照旧封顶为 routine`);
  }
  // 不给模型升级通道：上面每一种情形，模型标的是 urgent 就还是 urgent，不产生任何追加红旗。
  for (const source of ["反复胸闷3月，伴心前区疼痛。", "反复胸闷3月，伴胸刺痛。"]) {
    deepEqual(additiveRedFlagsFromFacts({ redFlags: [finding("反复胸闷3月")] }, source, []), [], `1.16 「${source}」：模型标 urgent 的发现不得因构词式变成追加红旗`);
  }
  // 慢性基线降档：引文之外同句另有一处当前、肯定的构词式胸部疼痛时不是基线（与字面「胸痛」同判）；引文自身那一处不算。
  // 病史与本次表现分两句写（同一句里有「病史」时，事实层的引文边界把整句当既往，发现根本不落地，断言会空转）。
  const dyspnea = (quote) => ({ category: "respiratory", subject: "patient", status: "positive", urgency: "emergency", triageBasis: "other_immediate_threat", quote });
  const groundedEmergencies = (source, item) => groundClinicalFacts({ redFlags: [item] }, source).redFlags.filter((f) => f.urgency === "emergency").length;
  const additive = (source, item) => additiveRedFlagsFromFacts({ redFlags: [item] }, source, []).length;
  const BASELINE = "慢阻肺病史10年。活动后气促3年";
  equal(groundedEmergencies(`${BASELINE}。`, dyspnea("气促3年")), 1, "1.16 对照样例的发现应能落地（否则下面的断言空转）");
  equal(additive(`${BASELINE}。`, dyspnea("气促3年")), 0, "1.16 对照：慢阻肺的劳力性气促是基线，不追加红旗");
  equal(additive(`${BASELINE}，近日伴胸痛。`, dyspnea("气促3年")), 1, "1.16 对照：同句有字面「胸痛」时不是基线（原有行为）");
  for (const tail of ["，近日伴胸骨后疼痛。", "，近日伴心前区闷痛。", "，近日伴胸刺痛。", "，近日时有心绞痛发作。"]) {
    equal(additive(`${BASELINE}${tail}`, dyspnea("气促3年")), 1, `1.16 「${BASELINE}${tail}」同句另有构词式胸部疼痛，不应按慢性基线降档`);
  }
  for (const tail of ["，否认胸骨后疼痛。", "，无心前区疼痛。", "，伴胸胁胀痛。"]) {
    equal(additive(`${BASELINE}${tail}`, dyspnea("气促3年")), 0, `1.16 「${BASELINE}${tail}」里没有当前肯定的胸部疼痛，应照旧按慢性基线降档`);
  }
  // 引文自身就是劳力性的构词式胸部疼痛：照旧按慢性基线判（不因为认得构词式而让模型的急症判定成立）。
  const stableQuote = { category: "cardiac", subject: "patient", status: "positive", urgency: "emergency", triageBasis: "time_sensitive_cardiovascular_event", quote: "胸骨后疼痛反复3年" };
  const STABLE_SOURCE = "冠心病病史5年。劳累后胸骨后疼痛反复3年，休息后缓解。";
  equal(groundedEmergencies(STABLE_SOURCE, stableQuote), 1, "1.16 稳定史样例的发现应能落地（否则下面的断言空转）");
  equal(additive(STABLE_SOURCE, stableQuote), 0, "1.16 引文自身是劳力性慢性胸部疼痛：不得因构词式被认出而追加模型红旗");
  // 重度高血压的靶器官征「胸痛或胸闷」并入同一个构词式；是否算数仍由消费方的肯定/当前判据决定。
  const chestSign = HYPERTENSIVE_TARGET_ORGAN_SIGNS.find(([label]) => label === "胸痛或胸闷")[1];
  for (const text of ["胸骨后持续性压榨样疼痛", "心前区剧烈疼痛", "突发心绞痛", "胸闷", "胸痛"]) ok(new RegExp(chestSign.source, "u").test(text), `1.16 靶器官征不认「${text}」`);
  equal(severeHypertensionTargetOrganSign(sparse("心前区压榨样疼痛1小时。")), "胸痛或胸闷", "1.16 「心前区压榨样疼痛」应算重度高血压的靶器官征");
  equal(severeHypertensionTargetOrganSign(sparse("胸骨后持续性压榨样疼痛1小时。")), "胸痛或胸闷", "1.16 「胸骨后持续性压榨样疼痛」应算重度高血压的靶器官征");
  equal(severeHypertensionTargetOrganSign(sparse("否认心前区压榨样疼痛，无其他不适。")), undefined, "1.16 被否认的胸部疼痛不是靶器官征");
  equal(severeHypertensionTargetOrganSign(sparse("患者无不适。其父亲曾心前区压榨样疼痛。")), undefined, "1.16 他人的胸部疼痛不是靶器官征");
}

// ═══════════════════════════ 二、体征标签后的时间量 ═══════════════════════════

/** 门诊病历 + 体征补充栏（hisRecord.fields.vitalsDetail）。结构化体征：T 36.5℃ P 76 R 18 BP 122/76。 */
const withDetail = (detail, fields = {}) => {
  const state = outpatient("入睡困难3月。");
  state.hisRecord.fields = { ...state.hisRecord.fields, vitalsDetail: detail, ...fields };
  return state;
};
const BASE = { temperature: 36.5, pulse: 76, respiration: 18, spo2: null };
const vitalFlags = (gate) => gate.redFlags.filter((flag) => /^(?:血压|体温|心率\/脉搏|呼吸 \d|血氧饱和度)/.test(flag));
const vitalReview = (gate) => gate.missingItems.filter((item) => item.includes("生命体征数值需复核"));
const vitalAdvisories = (gate) => gate.advisories.filter((item) => /^(?:体温|心率\/脉搏|呼吸|血氧饱和度) /.test(item));
const readings = (state) => {
  const m = currentVitalMeasurements(state);
  return { temperature: m.temperature, pulse: m.pulse, respiration: m.respiration, spo2: m.spo2 };
};
function assertNoReading(detail, label) {
  const state = withDetail(detail);
  assert.deepEqual(readings(state), BASE, `${label}：「${detail}」被读成体征读数 ${JSON.stringify(readings(state))}`);
  const gate = evaluateSafetyGate(state);
  equal(vitalFlags(gate).length, 0, `${label}：「${detail}」报了体征红旗 ${JSON.stringify(vitalFlags(gate))}`);
  equal(vitalReview(gate).length, 0, `${label}：「${detail}」被要求按范围重录 ${JSON.stringify(vitalReview(gate))}`);
  equal(vitalAdvisories(gate).length, 0, `${label}：「${detail}」出了体征复测提示 ${JSON.stringify(vitalAdvisories(gate))}`);
  // 只有这一句的病历（没有结构化体征）：同样读不出任何体征。
  const bare = currentVitalMeasurements(sparse(`入睡困难3月。${detail}。`));
  assert.deepEqual({ t: bare.temperature, p: bare.pulse, r: bare.respiration, s: bare.spo2 }, { t: null, p: null, r: null, s: null },
    `${label}：叙述里的「${detail}」被读成体征读数`);
  checks += 2;
}

// 2.1 审查点名的写法（开发样例）。
assertNoReading("体温12小时后复升，血氧2小时后复查", "2.1");

// 2.2 整类（属性检查）：标签 × 时间量写法，全部来自受治理表。
{
  const time = vitalForms.timeQuantity;
  const labels = [...vitalForms.labels.cjk.filter((label) => !/压/.test(label)), "T", "P", "HR", "R", "RR", "SpO2"];
  const tails = [
    ...time.standaloneUnits.map((unit) => `${unit}后复查`),
    ...time.standaloneUnits.map((unit, i) => `${time.fillers[i % time.fillers.length]}${unit}内监测`.replace(/^个个/u, "个")),
    ...time.latinUnits.map((unit) => `${unit}后复测`),
    ...time.calendarUnits.flatMap((unit, i) => [`${unit}${time.relations[i % time.relations.length]}复诊`, `${unit}${time.followUpVerbs[i % time.followUpVerbs.length]}`]),
    ...time.calendarUnits.map((unit, i) => `${unit}${time.approximations[i % time.approximations.length]}后复查`),
    ...time.clockUnits.flatMap((unit, i) => [`${unit}${time.clockRelations[i % time.clockRelations.length]}复测`]),
    ":30复测", "：05复查", "点半复查", "点钟复测", "点整复测", "点后复测", "月3日升高", "月15号复查",
  ].filter((tail) => !/^个?月(?:内|后)/.test(tail) || true);
  // 数取会被旧解析器读成危急读数的值：两位数（体温 12/40、心率 30、血氧 60…）与一位数（呼吸 5、血氧 2）。
  const numbers = ["12", "30", "40", "5", "2", "60", "35", "1.5"];
  let generated = 0;
  labels.forEach((label, labelIndex) => {
    tails.forEach((tail, tailIndex) => {
      if ((labelIndex + tailIndex) % 3) return; // 轮换取样
      const clock = /^[:：点月]/.test(tail);
      const number = clock ? ["10", "12", "8"][(labelIndex + tailIndex) % 3] : numbers[(labelIndex * 3 + tailIndex) % numbers.length];
      const separator = ["", " ", "：", ": "][(labelIndex + tailIndex) % 4];
      assertNoReading(`${label}${/^[A-Za-z]/.test(label) && separator === "" ? " " : separator}${number}${tail}`, "2.2");
      generated += 1;
    });
  });
  ok(generated >= 120, `2.2 时间量样本太少（${generated}）`);
}

// 2.3 留出样例（词法定稿后另写）。
for (const detail of [
  "脉搏25分钟后再测", "HR 35分钟后复测", "R 6小时后复查", "T 41小时内未再升高", "SpO2 80分钟后复测",
  "血氧饱和度3小时后复测", "腋温40个小时后复测", "指脉氧15分钟后复查", "心率48小时动态心电图未见异常",
  "体温10:30复测，血氧8点半复查", "体温12月3日升高", "心率35天后复诊时再评", "呼吸7个半小时后复查",
  "体温24h内波动，心率30min后复测", "体温2周内未超过正常，脉搏3年来偏慢", "呼吸2小时后复测3次均平稳",
  // 时间量后面紧跟另一个不带体征单位的数：标签不得越过时间量去接它（遮住的位置不能是空白）。
  "心率24小时35次室性早搏", "呼吸12小时6次憋醒",
]) assertNoReading(detail, "2.3");

// 2.4 阴性对照：带体征自己单位的数、后面不是时间量的数，仍是读数（不削弱原规则）。
{
  const expectReading = (detail, key, value, label) => {
    const got = readings(withDetail(detail))[key];
    equal(got, value, `${label}：「${detail}」的 ${key} 应读 ${value}，实得 ${got}`);
  };
  expectReading("体温39.6℃，2小时后复测", "temperature", 39.6, "2.4");
  expectReading("体温 40.5℃ 12小时后复升", "temperature", 40.5, "2.4");
  expectReading("血氧 88%，2小时后复查", "spo2", 88, "2.4");
  expectReading("SpO2 45%", "spo2", 45, "2.4");
  expectReading("心率 38次/分，30分钟后复测", "pulse", 38, "2.4");
  expectReading("心率130时有心悸", "pulse", 130, "2.4");
  expectReading("心率130时多汗", "pulse", 130, "2.4");
  expectReading("心率130时来诊", "pulse", 130, "2.4");
  expectReading("呼吸32日常活动受限", "respiration", 32, "2.4");
  expectReading("呼吸 30次/分 6小时后复查", "respiration", 30, "2.4");
  expectReading("脉搏130月经期明显", "pulse", 130, "2.4");
  expectReading("心率130分", "pulse", 130, "2.4");
  expectReading("P 130 年轻时即偏快", "pulse", 130, "2.4");
  expectReading("P130 Hb 120g/L", "pulse", 130, "2.4");
  // 只有一句话的病历：数后面是常用词首字（周身、日多汗）时仍读成体温。
  equal(currentVitalMeasurements(sparse("发热1天。体温39周身酸痛。")).temperature, 39, "2.4 「体温39周身酸痛」的 39 应仍是体温");
  equal(currentVitalMeasurements(sparse("发热1天。体温39日多汗。")).temperature, 39, "2.4 「体温39日多汗」的 39 应仍是体温");
  equal(currentVitalMeasurements(sparse("发热1天。体温39 半小时后复测。")).temperature, 39, "2.4 「体温39 半小时后复测」的 39 应仍是体温");
  // 危急读数照旧出红旗。
  for (const [detail, prefix] of [["体温28℃", "体温 28℃"], ["SpO2 45%", "血氧饱和度 45%"], ["血氧 88%", "血氧饱和度 88%"], ["心率 38次/分", "心率/脉搏 38次/分"], ["呼吸 6次/分", "呼吸 6次/分"], ["体温 41.2℃", "体温 41.2℃"]]) {
    const gate = evaluateSafetyGate(withDetail(detail));
    ok(gate.redFlags.some((flag) => flag.startsWith(prefix)), `2.4 「${detail}」应仍报「${prefix}…」，实得 ${JSON.stringify(gate.redFlags)}`);
  }
}

// 2.5 时间量之后带单位的复测读数：读后面那个数（更差的读数不得因写了复测时间而消失）。
{
  for (const [detail, key, value, flagPrefix] of [
    ["心率30分钟后复测140次/分", "pulse", 140, null],
    ["心率30分钟后复测38次/分", "pulse", 38, "心率/脉搏 38次/分"],
    ["血氧2小时后复查88%", "spo2", 88, "血氧饱和度 88%"],
    ["体温12小时后复升至39.6℃", "temperature", 39.6, null],
    ["体温12小时后复升至41℃", "temperature", 41, "体温 41℃"],
    ["呼吸2小时后复测为32次/分", "respiration", 32, null],
    ["呼吸30分钟后降至6次/分", "respiration", 6, "呼吸 6次/分"],
  ]) {
    const state = withDetail(detail);
    equal(readings(state)[key], value, `2.5 「${detail}」的 ${key} 应读 ${value}，实得 ${readings(state)[key]}`);
    if (flagPrefix) ok(evaluateSafetyGate(state).redFlags.some((flag) => flag.startsWith(flagPrefix)), `2.5 「${detail}」应报「${flagPrefix}…」`);
  }
}

// 2.6 专栏极值：结构化体征栏里的裸数照旧按读数（含常规录入范围外的危险侧，I7），不因为「数后面可能是时间」而放过。
{
  const column = (fields) => evaluateSafetyGate(withDetail("", fields));
  ok(column({ vitalsT: "12" }).redFlags.some((flag) => flag.startsWith("体温 12℃")), "2.6 体温栏 12 应仍报低体温（范围外危险侧）");
  ok(column({ vitalsT: "28℃" }).redFlags.some((flag) => flag.startsWith("体温 28℃")), "2.6 体温栏 28℃ 应仍报低体温");
  ok(column({ vitalsP: "30" }).redFlags.some((flag) => flag.startsWith("心率/脉搏 30次/分")), "2.6 脉搏栏 30 应仍报");
  ok(column({ vitalsR: "5" }).redFlags.some((flag) => flag.startsWith("呼吸 5次/分")), "2.6 呼吸栏 5 应仍报");
  ok(column({ vitalsP: "300" }).redFlags.some((flag) => flag.startsWith("心率/脉搏 300次/分")), "2.6 脉搏栏 300 应仍报（范围外危险侧）");
  // 体征栏里写的是时间量：不是读数，不出红旗；但这一栏没有可读的值，要求重录。
  const timeInColumn = column({ vitalsT: "12小时后复升" });
  equal(vitalFlags(timeInColumn).length, 0, `2.6 体温栏写「12小时后复升」报了体征红旗 ${JSON.stringify(vitalFlags(timeInColumn))}`);
  ok(vitalReview(timeInColumn).some((item) => item.includes("体温")), `2.6 体温栏写时间量应要求重录体温：${JSON.stringify(timeInColumn.missingItems)}`);
}

// 2.7 单调性：同一栏里读数越差，结论不得越轻（红旗一旦出现，继续变差不得消失）。
{
  const monotone = (label, values, detailFor) => {
    let flagged = false;
    for (const value of values) {
      const now = vitalFlags(evaluateSafetyGate(withDetail(detailFor(value)))).length > 0;
      ok(!(flagged && !now), `2.7 ${label} 读数 ${value} 比前一个更差，体征红旗却消失了`);
      flagged = flagged || now;
    }
    ok(flagged, `2.7 ${label} 最差读数也没有红旗，单调性断言空转`);
  };
  monotone("血氧", [97, 94, 91, 88, 70, 49, 45], (value) => `SpO2 ${value}%`);
  monotone("体温（高）", [37.2, 38.6, 39.5, 40.2, 41.5, 44], (value) => `体温 ${value}℃`);
  monotone("体温（低）", [36.2, 35.4, 34.5, 32, 29, 20], (value) => `体温 ${value}℃`);
  monotone("心率（慢）", [62, 52, 45, 38, 25, 15], (value) => `心率 ${value}次/分`);
  monotone("呼吸（快）", [20, 26, 32, 45, 58, 70], (value) => `呼吸 ${value}次/分`);
}

console.log(JSON.stringify({ suite: "r82-chest-pain-composition-vital-time-quantity", checks, failures: 0 }));
