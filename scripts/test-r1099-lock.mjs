import assert from "node:assert/strict";
import { test } from "node:test";
import { createJiti } from "jiti";

process.env.CDSS_LINEAGE_ENTRIES = "on";
const root = process.cwd();
const jiti = createJiti(import.meta.url, {
  alias: { "@": `${root}/src`, "server-only": `${root}/node_modules/next/dist/compiled/server-only/empty.js` },
});
const { bindVerifiedLineagePreference } = await jiti.import("../src/lib/lineage-entry-formulas.ts");
const { compileM04JsonObjectContent } = await jiti.import("../src/lib/m04-proposal-compiler.ts");
const { normalizeCaseStateInput } = await jiti.import("../src/lib/diagnosis-types.ts");
const { clinicalGroundingText } = await jiti.import("../src/lib/diagnosis-safety.ts");
const { projectDeliveredReasoning } = await jiti.import("../src/lib/delivered-surface.ts");
const provenance = await jiti.import("../src/lib/tcm-formula-provenance.ts");
const summary = await jiti.import("../src/lib/diagnosis-visible-summary.ts");
const safety = await jiti.import("../src/lib/m04-modification-safety.ts");
const { m04SafetyContractIssue } = await jiti.import("../src/lib/diagnosis-stage-contract.ts");

// 裁剪自 classical-formula-h05.r1 与 nourish-yin-danxi-h01.r2 的 M03 与 M04 首轮提案。
const [jingfang, danxi] = [
  {
    input: {
      chiefComplaint: "口渴爱喝水，尿也特别多，半年了",
      patient: {"sex": "男", "age": 55},
      symptoms: {"现病史": "近半年天天口渴，一天要喝很多水，喝多少尿多少，夜里要起两三次，腰有点酸，人也瘦了一点，吃饭还正常。", "既往史": "无糖尿病史，未做过血糖检查", "过敏史": "无", "个人史": "吸烟，少量饮酒", "家族史": "父亲有糖尿病", "婚育史": "已婚已育", "辅助检查": "尚未做血糖检查"},
      tongue: "舌淡红，苔薄白",
      pulse: "脉沉弱",
      tcmLineagePreference: "classical-formula",
      id: "classical-formula-h05",
    },
    prior: {
      stage: "diagnose",
      overview: {"tcmDiseaseName": "消渴", "primarySyndrome": "肾阳不足证", "primarySyndromeResolution": "resolved", "primarySyndromeBasis": ["近半年天天口渴，一天要喝很多水", "喝多少尿多少", "夜里要起两三次", "腰有点酸", "脉沉弱"], "overallPathogenesis": "肾阳不足，气化失司，津不上承则口渴多饮；固摄无权则尿多夜频，精微下泄而消瘦腰酸", "recommendedFormulaNames": ["肾气丸"], "recommendedFormulaDirection": "肾气丸加减", "formulaSelectionMode": "single", "overallTherapy": "补肾助阳，化生肾气"},
      pathogenesis: { chain: [
        {"nodeId": "P1", "patientFact": "近半年天天口渴，一天要喝很多水", "syndromeEvidence": "近半年天天口渴，一天要喝很多水", "pathogenesis": "肾阳不足，气化失司，津液不能上承", "therapyDirection": "温补肾阳，化气生津"},
        {"nodeId": "P2", "patientFact": "喝多少尿多少", "syndromeEvidence": "喝多少尿多少", "pathogenesis": "肾虚固摄无权，水液直趋下焦", "therapyDirection": "补肾固涩，缩尿止遗"},
      ] },
      therapy: {"overallPrinciple": "虚则补之", "overallMethod": "补肾助阳，化生肾气"},
      lineageAdaptation: {"lineageCode": "classical-formula", "applicable": "applicable"},
    },
    proposal: {
      candidate: {
        name: "肾气丸加减",
        herbs: [
          {"name": "附子", "dose": "6g", "role": "君", "targetRef": "P1", "function": "温肾助阳，化气生津", "processing": "制附子", "decoctionRequirement": "先煎、久煎", "isToxic": true},
          {"name": "桂枝", "dose": "6g", "role": "臣", "targetRef": "P1", "function": "温通阳气，助化气行水"},
          {"name": "地黄", "dose": "15g", "role": "臣", "targetRef": "P1", "function": "滋阴填精，寓阴中求阳"},
          {"name": "山茱萸", "dose": "10g", "role": "臣", "targetRef": "P2", "function": "补肾固涩，助缩尿止遗"},
          {"name": "山药", "dose": "15g", "role": "佐", "targetRef": "P2", "function": "补脾固肾，助固摄水液"},
          {"name": "泽泻", "dose": "8g", "role": "佐", "targetRef": "P1", "function": "泄肾浊，助气化通利"},
          {"name": "茯苓", "dose": "12g", "role": "佐", "targetRef": "P1", "function": "健脾渗湿，助水液输布"},
          {"name": "牡丹皮", "dose": "8g", "role": "使", "targetRef": "FORMULA_STRUCTURE", "structureRole": "temper", "function": "制约温药之燥，调和药性"},
        ],
        decoction: {"doseCount": "7剂", "dosesPerDay": 1, "administrationTimesPerDay": 2},
        formulaAnalysis: "本方以肾气丸为基础加减。附子辛热，为君温补肾阳、化气生津，直对肾阳不足、气化失司、津不上承；桂枝为臣温通阳气，地黄滋阴填精，寓阴中求阳，使阳得阴助而源泉不竭；山茱萸为臣固肾涩精，与山药相配固摄下焦，针对尿多之肾虚失固。泽泻、茯苓为佐，渗泄水浊、健脾输布，使补而不滞；牡丹皮为使，制约温药之燥并调和诸药。全方温而不燥、补中寓泻，共奏补肾助阳、化生肾气之功，与温补肾阳、化气生津及补肾固涩、缩尿止遗两法相合。",
      },
      nonPharma: {"diet": "饮食清淡易消化，少辛辣油腻，戒酒；主食可配燕麦、杂粮饭，少食甜食与含糖饮料。", "lifestyle": "起居规律，早睡不熬夜，注意腰腹及足部保暖，避免久坐与过度劳累。", "emotion": "保持心情平稳，避免焦虑紧张，可听舒缓音乐或与家人交流放松。"},
    },
  },
  {
    input: {
      chiefComplaint: "烧心泛酸，口苦，两胁发胀，三周",
      patient: {"sex": "男", "age": 40},
      symptoms: {"现病史": "三个星期来经常烧心反酸，口里发苦，两边肋骨下发胀，爱生闷气，一生气就更厉害，吃饭一般。", "既往史": "无特殊", "过敏史": "无", "个人史": "吸烟，常应酬", "家族史": "无", "婚育史": "已婚已育", "辅助检查": "胃镜：慢性浅表性胃炎"},
      tongue: "舌红，苔薄黄",
      pulse: "脉弦数",
      tcmLineagePreference: "nourish-yin-danxi",
      id: "nourish-yin-danxi-h01",
    },
    prior: {
      stage: "diagnose",
      overview: {"tcmDiseaseName": "吐酸", "primarySyndrome": "热证", "primarySyndromeResolution": "resolved", "primarySyndromeBasis": ["经常烧心反酸", "口里发苦", "两边肋骨下发胀", "爱生闷气，一生气就更厉害", "舌红", "苔薄黄", "脉弦数"], "overallPathogenesis": "情志不遂致肝气郁结，气郁化火，肝火犯胃，胃失和降，酸水上逆而烧心泛酸；胆热上蒸则口苦；肝络不畅则两胁发胀", "recommendedFormulaNames": ["左金丸"], "recommendedFormulaDirection": "左金丸加减", "formulaSelectionMode": "single", "overallTherapy": "清泄肝火，和胃降逆，疏肝理气"},
      pathogenesis: { chain: [
        {"nodeId": "P1", "patientFact": "经常烧心反酸", "syndromeEvidence": "舌红；苔薄黄；脉弦数", "pathogenesis": "肝火犯胃，胃失和降，酸水上泛", "therapyDirection": "清泄肝火，和胃降逆"},
        {"nodeId": "P2", "patientFact": "两边肋骨下发胀", "syndromeEvidence": "爱生闷气，一生气就更厉害", "pathogenesis": "情志不遂，肝气郁结，胁络不畅", "therapyDirection": "疏肝理气"},
        {"nodeId": "P3", "patientFact": "口里发苦", "syndromeEvidence": "舌红；苔薄黄；脉弦数", "pathogenesis": "肝郁化火，胆热上蒸，胆汁上溢", "therapyDirection": "清肝利胆，降火泄热"},
      ] },
      therapy: {"overallPrinciple": "热者寒之", "overallMethod": "清泄肝火，和胃降逆，疏肝理气"},
      lineageAdaptation: {"lineageCode": "nourish-yin-danxi", "applicable": "partial"},
    },
    proposal: {
      candidate: {
        name: "左金丸加减",
        herbs: [
          {"name": "黄连", "dose": "5g", "role": "君", "targetRef": "P1", "function": "清肝泻火，和胃降逆"},
          {"name": "吴茱萸", "dose": "2g", "role": "佐", "targetRef": "P1", "function": "辛开肝郁，制黄连之寒", "isToxic": true},
          {"name": "黄芩", "dose": "10g", "role": "臣", "targetRef": "P3", "function": "清胆泄热，降火"},
          {"name": "栀子", "dose": "9g", "role": "臣", "targetRef": "P3", "function": "清泄肝经郁火"},
          {"name": "香附", "dose": "10g", "role": "臣", "targetRef": "P2", "function": "疏肝理气，解胁胀"},
          {"name": "佛手", "dose": "9g", "role": "佐", "targetRef": "P2", "function": "理气和胃，缓胁胀"},
          {"name": "乌贼骨", "dose": "15g", "role": "佐", "targetRef": "P1", "function": "制酸护胃，止泛酸"},
          {"name": "煅瓦楞子", "dose": "15g", "role": "佐", "targetRef": "P1", "function": "制酸止痛，降逆"},
        ],
        decoction: {"doseCount": "7剂", "dosesPerDay": 1, "administrationTimesPerDay": 2},
        formulaAnalysis: "本方以左金丸为基础加减。重用黄连为君，清肝泻火、和胃降逆，直折肝火犯胃之泛酸烧心；吴茱萸辛热少量为佐，辛开肝郁、苦降胃逆，并制黄连苦寒伤胃，引药入肝。黄芩、栀子为臣，清胆泄热以降口苦；香附为臣，疏肝理气以解两胁发胀。佛手佐助理气和胃，乌贼骨、煅瓦楞子佐制酸护胃，专止泛酸。全方寒温相配，共奏清泄肝火、和胃降逆、疏肝理气之功，切合热者寒之之旨。",
      },
      nonPharma: {"diet": "饮食清淡，忌辛辣温燥、烟酒及肥甘；可常食小米粥、冬瓜、绿叶蔬菜，少食多餐，避免过饱。", "lifestyle": "规律作息，避免熬夜；睡前2小时不进食，睡觉时适当抬高床头，减少夜间反流。", "emotion": "保持心情舒畅，遇事少生闷气，可通过深呼吸、听音乐等方式缓解情绪，避免情绪激动诱发反酸。"},
    },
  },
];

const start = "<!-- DIAGNOSIS_JSON_START -->";
const end = "<!-- DIAGNOSIS_JSON_END -->";
const wrap = (value) => `${start}\n${JSON.stringify(value)}\n${end}`;
const unwrap = (content) => JSON.parse(content.split(start)[1].split(end)[0]);
const candidate = (value) => value.formula.candidates[0];
const herbNames = (value) => candidate(value).herbs.map(({ name }) => name);
const identity = (value) => {
  const first = candidate(value);
  return [first.name, first.formulaNames, first.formulaSource.source, Boolean(first.identityDeclassified)];
};

function replay(fixture, { book, pregnancy = false, withoutReferences = false } = {}) {
  const { input, prior, proposal } = structuredClone(fixture);
  if (book) prior.overview.recommendedFormulaNames[0] = provenance.bookQualifiedFormulaName(prior.overview.recommendedFormulaNames[0], book);
  if (pregnancy) {
    input.patient = { age: 32, sex: "女" };
    input.symptoms["现病史"] += "目前妊娠12周。";
  }
  const state = normalizeCaseStateInput(input);
  const context = clinicalGroundingText(state);
  bindVerifiedLineagePreference(prior, state.tcmLineagePreference);
  const compiled = wrap(compileM04JsonObjectContent(JSON.stringify(proposal), prior, state));
  let content = provenance.applyRestoredGovernedFormulaIdentity(compiled, prior, { clinicalSourceText: context });
  content = provenance.applyDeterministicFormulaReferences(content, context, state.tcmLineagePreference, undefined, undefined, prior);
  content = summary.applyDeterministicHerbTargets(content, prior);
  content = summary.applyDeterministicCandidateTherapyMatch(content, prior);
  content = summary.applyDeterministicHerbDecoctionRequirements(content);
  content = summary.applyDeterministicHerbFunctions(content);
  content = summary.applyDeterministicHerbPrescriptionRoles(content);
  content = summary.applyDeterministicFormulaAnalysis(content);
  content = summary.applyDeterministicDecoctionMethod(content, context);
  content = summary.applyDeterministicFollowUpNode(content);
  content = safety.dropUnsupportedM04ModificationDirections(content, prior);
  content = safety.dropSafetyConflictingM04CandidateHerbs(content, context);
  if (withoutReferences) {
    const draft = unwrap(content);
    candidate(draft).formulaNames = [];
    content = wrap(draft);
  }
  content = safety.declassifyAndDropOpposingM04CandidateHerbs(content, prior);
  content = provenance.enrichPrescriptionProvenance(content, context, undefined, prior);
  content = safety.declassifyAndDropOpposingM04CandidateHerbs(content, prior);
  const named = unwrap(content);
  const delivered = projectDeliveredReasoning(named, { recordText: context, signedDiagnose: prior });
  return { named, delivered, prior, context, compiled };
}

test("目录锁定的肾气丸保留八味、方名与金匮出处", () => {
  const { named, delivered, prior, context } = replay(jingfang);
  assert.deepEqual([
    herbNames(delivered), identity(named), identity(delivered),
    provenance.formulaCompilationContractIssue(named, prior, false, false),
    m04SafetyContractIssue(named, prior, { clinicalContext: context, waiveTherapyCoverageAnnotated: true }),
  ], [
    ["附子", "桂枝", "地黄", "山茱萸", "山药", "泽泻", "茯苓", "牡丹皮"],
    ["肾气丸加减", ["肾气丸"], "肾气丸：《金匮要略》", false],
    ["肾气丸", ["肾气丸"], "肾气丸：《金匮要略》", false],
    undefined, undefined,
  ]);
});

test("按书锁定时同样保留原方药味与出处", () => {
  const { delivered } = replay(jingfang, { book: "金匮要略" });
  assert.deepEqual([herbNames(delivered).length, identity(delivered)], [
    8, ["肾气丸", ["肾气丸（《金匮要略》）"], "肾气丸：《金匮要略》", false],
  ]);
});

test("左金丸去掉方向不合的加味，且吴茱萸与丹溪出处都保留", () => {
  const { named, delivered, prior, context } = replay(danxi);
  assert.deepEqual([
    herbNames(delivered), identity(delivered),
    provenance.formulaCompilationContractIssue(named, prior, false, false),
    m04SafetyContractIssue(named, prior, { clinicalContext: context, waiveTherapyCoverageAnnotated: true }),
  ], [
    ["黄连", "吴茱萸", "黄芩", "栀子", "香附", "佛手", "海螵蛸"],
    ["左金丸加减", ["左金丸"], "左金丸：《丹溪心法》", false],
    undefined, undefined,
  ]);
});

test("结构化出处尚未补入时仍按验签方名核对原方组成", () => {
  const { delivered } = replay(danxi, { withoutReferences: true });
  assert.deepEqual([
    herbNames(delivered).filter((name) => ["吴茱萸", "瓦楞子"].includes(name)),
    identity(delivered),
  ], [["吴茱萸"], ["左金丸加减", ["左金丸"], "左金丸：《丹溪心法》", false]]);
});

test("同名异书不能冒领验签的原方组成", () => {
  const { compiled, prior } = replay(jingfang);
  const first = candidate(unwrap(compiled));
  first.name = "肾气丸（《严氏济生方》）加减";
  assert.deepEqual(provenance.signedLineageCandidateFormulaNames(first, prior), []);
});

test("妊娠安全剔除先于方向保留，方底不足撤出处", () => {
  const { delivered } = replay(jingfang, { pregnancy: true });
  assert.deepEqual([
    herbNames(delivered).filter((name) => ["桂枝", "牡丹皮"].includes(name)),
    candidate(delivered).formulaNames,
    candidate(delivered).baseFormulas,
  ], [[], [], []]);
});
