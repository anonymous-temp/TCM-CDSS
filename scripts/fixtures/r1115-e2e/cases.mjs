// test:r1115-e2e 的合成病例与打桩回复（第一一五轮 H02）。全部是自编病历，不含任何真实患者信息。
//
// 病历按接口调用方的写法放在 `symptoms` 的中文键下，追问回答放 `conversation`。`marker` 是每例独有的一小段主诉，
// 模型桩靠它认出当前请求属于哪一例。回复里的病历引文必须是本例病历的逐字原文（辨证合同按原文核对）。
//
// 开方回复里故意放了几味**不该交付**的药（超药典上限、十八反、药典孕妇禁用、抗凝时的活血药、成人量给儿童）：
// 这样「交付里没有它们」的断言才有东西可拦，而不是桩本来就没写。

const western = (name, rationale, followup, extra = {}) => ({
  westernDiagnosis: {
    primary: {
      name, status: "考虑", confidence: "中", supportingFacts: [], supportingFactKinds: null,
      clinicalRationale: rationale, limitations: [], suggestedChecks: [], guidelineReferences: null,
    },
    differentials: [], candidates: null,
  },
  management: { redFlagLoop: "出现危急征象时立即就医。", mustCollect: ["复诊时补充症状变化"], followupSafetyNet: followup },
  ...extra,
});

const node = (patientFact, syndromeEvidence, pathogenesis, therapyDirection) => ({ patientFact, syndromeEvidence, pathogenesis, therapyDirection });

function tcm({ disease, syndrome, basis, location, nature, chain, overall, principle, method, direction, rationale, diseaseRationale, differentials, diseaseDifferentials, lineage = null }) {
  return {
    pathogenesis: {
      locationDifferentiation: { items: location.map(([item]) => item), details: location.map(([location_, basis_]) => ({ location: location_, basis: basis_ })), resolution: "resolved" },
      natureDifferentiation: { items: nature, rootDeficiency: null, branchExcess: null, basis: basis[0], resolution: "resolved" },
      symptomClusters: null,
      chain,
      uncertainties: [{ item: "病程中的变化", reason: "复诊时核实", affects: "加减" }],
    },
    overview: {
      tcmDiseaseName: disease, primarySyndrome: syndrome, primarySyndromeResolution: "resolved", primarySyndromeBasis: basis,
      primarySyndromeResolutionReason: null, tcmDiseaseRationale: diseaseRationale, tcmDiagnosticRationale: rationale,
      tcmDifferentials: differentials.map(([name, reason]) => ({ syndrome: name, reason, distinguishingPoints: reason, typicalManifestation: null, nextCheck: null })),
      tcmDiseaseDifferentials: diseaseDifferentials.map(([name, reason]) => ({ diseaseName: name, reason, distinguishingPoints: reason, typicalManifestation: null, nextCheck: null })),
      secondarySyndromes: [], overallPathogenesis: overall, recommendedFormulaDirection: direction,
    },
    therapy: { overallPrinciple: principle, overallMethod: method },
    lineageAdaptation: lineage,
  };
}

const herb = (name, dose, role, targetRef, fn, extra = {}) => ({
  name, dose, role, targetKind: targetRef === "FORMULA_STRUCTURE" ? "formula_structure" : "pathogenesis_node",
  targetRef, structureRole: targetRef === "FORMULA_STRUCTURE" ? "harmonize" : null,
  function: fn, processing: null, isToxic: false, decoctionRequirement: null, ...extra,
});

const proposal = ({ name = "本例辨证组方", herbs, analysis, modifications = [], diet, precautions }) => ({
  candidate: {
    name, applicable: "按本例病机使用。", notApplicable: "症状明显变化时重新评估。", herbs, formulaAnalysis: analysis,
    decoction: { doseCount: "5剂", dosesPerDay: 1, administrationTimesPerDay: 2, method: "每日一剂，水煎两次，取汁约400mL，分2次温服。", followUpNode: "服完5剂后复诊" },
  },
  patentAndWestern: [],
  modifications,
  nonPharma: { diet, lifestyle: "规律作息，避风寒。", emotion: "调畅情志。", exercise: "适度散步。", precautions, tcmTreatments: [] },
});

const facts = (quote, affirmed = [], redFlags = [], setting = "outpatient_ok", mustNotMiss = []) => ({
  disposition: { setting, mustNotMiss, rationale: setting === "outpatient_ok" ? "门诊可处理" : "需立即处置" },
  redFlags,
  affirmedSymptoms: affirmed.map(([term, item]) => ({ term, quote: item })),
  encounterScope: { status: "active_current_target", quote },
});

/** 追问：ask 时只出一题、两个互斥选项（服务端补版本号、题号、「未取得」选项）。 */
export const askPlan = (question, targetField, options) => ({
  m02Plan: {
    decision: "ask", rationale: "两种回答指向不同证型",
    questions: [{ question, reason: "区分寒热，决定治法", targetField, decisionBranch: "syndrome", sourceEvidence: [],
      options: options.map(([label, answer]) => ({ label, answer })) }],
  },
});
export const proceedPlan = () => ({ m02Plan: { decision: "proceed", rationale: "资料已够下一步评估", questions: [] } });

export const CASES = [
  {
    key: "cold",
    label: "普通风寒感冒（作答路径）",
    marker: "鼻塞流清涕2天",
    path: "answer",
    redFlag: false,
    caseState: {
      chiefComplaint: "恶寒发热、鼻塞流清涕2天",
      patient: { age: 32, sex: "女" },
      symptoms: { 现病史: "2天前受凉后恶寒重、发热轻，无汗，鼻塞流清涕，咳嗽痰白稀。", 既往史: "体健", 过敏史: "否认药物过敏", 个人史: "无特殊" },
      tongue: "舌淡红，苔薄白", pulse: "脉浮紧",
      vitals: { T: "37.6", P: "80", R: "18", BP: "118/76" },
    },
    rationale: {
      s: "ok", d: ["恶寒发热、鼻塞流清涕2天"],
      g: [{ q: ["恶寒重", "无汗"], m: "风寒束表", s: "风寒束表证" }, { q: ["咳嗽痰白稀"], m: "肺气失宣", s: "风寒束表证" }],
      t: ["s", "舌淡红，苔薄白", "表寒未化热"], p: ["s", "脉浮紧", "浮主表、紧主寒"], l: null,
      x: "恶寒发热、鼻塞流清涕2天，以外感表证为主要表现，起病急、病程短，属感冒。",
      y: "恶寒重、发热轻、无汗，为风寒束表、卫阳被遏，腠理闭塞；鼻塞流清涕、咳嗽痰白稀，为寒邪犯肺、肺气失宣、津液凝聚成痰，合为风寒束表证。舌淡红、苔薄白，示表邪尚未入里化热；脉浮紧，浮主表、紧主寒，与风寒束表证相合。",
    },
    // 单独撰写的西医诊断依据（western-basis-authoring）：要过它自己的核对（引文逐字、病名在句中）才会交付。
    basis: {
      summary: "受凉后起病的上呼吸道症状",
      criteria: [{ point: "鼻塞、流涕、咳嗽等上呼吸道症状", quote: "鼻塞流清涕" }, { point: "受凉后起病", quote: "受凉后" }],
      negatives: [], established: "yes", supportedName: "", establishmentQuote: "", hypotheses: [], level: "按临床表现即可诊断", exclude: [],
      text: "受凉后起病2天，鼻塞流清涕、咳嗽痰白稀，按临床表现即可诊断急性上呼吸道感染。",
    },
    plan: askPlan("口渴吗？想喝凉的还是热的？", "xianbingshi", [["口干想喝凉的", "口干口渴，想喝凉水"], ["不渴想喝热的", "口不渴，想喝热水"]]),
    answer: "口不渴，想喝热水",
    facts: facts("恶寒发热、鼻塞流清涕2天", [["恶寒", "恶寒重"], ["咳嗽", "咳嗽痰白稀"]]),
    diseasePick: ["感冒"],
    western: western("急性上呼吸道感染", "受凉后恶寒发热、鼻塞流清涕2天，考虑急性上呼吸道感染。", "高热不退或气促时及时就诊。"),
    tcm: tcm({
      disease: "感冒", syndrome: "风寒束表证", basis: ["恶寒重", "鼻塞流清涕"],
      location: [["肺", "咳嗽痰白稀"], ["卫表", "恶寒重"]], nature: ["寒"],
      chain: [
        node("恶寒重", "脉浮紧", "风寒外束，卫阳被遏", "辛温解表"),
        node("咳嗽痰白稀", "舌淡红，苔薄白", "肺气失宣", "宣肺止咳"),
      ],
      overall: "风寒束表，肺气失宣", principle: "实则泻之", method: "辛温解表，宣肺止咳", direction: "荆防败毒散加减",
      diseaseRationale: "以恶寒发热、鼻塞流清涕为主，属感冒。",
      rationale: "恶寒重、发热轻、无汗为风寒束表；鼻塞流清涕、咳嗽痰白稀为肺气失宣；舌淡红苔薄白、脉浮紧亦属表寒。",
      differentials: [["风热犯表证", "风热者发热重、咽痛、脉浮数"], ["气虚感冒证", "气虚者反复发作、神疲乏力"]],
      diseaseDifferentials: [["咳嗽", "咳嗽以咳为主症"], ["风温", "风温发热重、传变快"]],
    }),
    m04: proposal({
      herbs: [
        herb("荆芥", "9g", "君", "P1", "祛风解表"), herb("防风", "30g", "臣", "P1", "祛风解表"),
        herb("紫苏叶", "9g", "臣", "P1", "解表散寒"), herb("苦杏仁", "9g", "佐", "P2", "降气止咳"),
        herb("前胡", "9g", "佐", "P2", "降气化痰"), herb("桔梗", "6g", "佐", "P2", "宣肺利咽"),
        herb("甘草", "30g", "使", "FORMULA_STRUCTURE", "调和诸药"),
        herb("海藻", "9g", "佐", "P2", "化痰"),
      ],
      analysis: "荆芥、防风、紫苏叶散表寒，苦杏仁、前胡、桔梗宣降肺气以止咳，甘草调和。",
      modifications: [{ condition: "鼻塞较重", action: "加", herbName: "辛夷", doseOrHandling: "6g", reason: "通鼻窍", targetPathogenesis: "肺气失宣" }],
      diet: "忌生冷油腻，可饮生姜红糖水。", precautions: ["服药期间忌生冷油腻。", "高热、气促时立即就诊。"],
    }),
    // 定稿后专写的加减行：只有「加减专写」这一步跑了才会出现在交付里。
    authored: [{ purpose: "uncovered", trigger: "咳嗽痰白稀", herbName: "半夏", dose: "9g", indication: "寒痰咳嗽", reason: "燥湿化痰", symptomPathogenesis: "痰湿阻肺" }],
    m05: { reviewFocus: "复诊时了解鼻塞流涕与咳嗽是否减轻", efficacyCriteria: "恶寒发热减轻，鼻塞流清涕和咳嗽好转", lifestyle: "注意保暖，清淡饮食，多饮温水，保证睡眠。",
      dimensions: [], monitoringIndicators: ["体温变化", "鼻塞流涕", "咳嗽情况"], urgentSigns: ["高热不退", "呼吸困难", "胸痛"],
      timeline: [{ time: "3天后", action: "体温仍高请复诊", indicators: ["体温"], triggers: ["高热"] }, { time: "5天后", action: "服完药复诊", indicators: ["鼻塞咳嗽"], triggers: ["气促"] }] },
  },
  {
    key: "sparse",
    label: "慢性胃痛、稀疏病历、流派选经方（跳过路径）",
    marker: "胃脘隐痛3年",
    path: "skip",
    redFlag: false,
    caseState: {
      chiefComplaint: "胃脘隐痛3年",
      patient: { age: 45, sex: "男" },
      symptoms: { 现病史: "反复胃脘隐痛3年，受凉后加重，喜温喜按。" },
      tcmLineagePreference: "classical-formula",
    },
    plan: askPlan("大便是稀的还是干的？", "xianbingshi", [["大便稀溏", "大便稀溏"], ["大便干结", "大便干结"]]),
    facts: facts("胃脘隐痛3年", [["胃痛", "胃脘隐痛"]]),
    diseasePick: ["胃痛"],
    western: western("慢性胃炎待查", "反复胃脘隐痛3年，考虑慢性胃炎，尚缺胃镜。", "出现黑便、消瘦时及时就诊。"),
    tcm: tcm({
      disease: "胃痛", syndrome: "脾胃虚寒证", basis: ["受凉后加重", "喜温喜按"],
      location: [["胃", "胃脘隐痛"], ["脾", "喜温喜按"]], nature: ["寒", "气虚"],
      chain: [node("胃脘隐痛", "喜温喜按", "中焦虚寒，胃失温养", "温中健脾")],
      overall: "脾胃虚寒，胃失温养", principle: "虚则补之", method: "温中健脾，和胃止痛", direction: "黄芪建中汤加减",
      diseaseRationale: "以胃脘隐痛为主症，属胃痛。",
      rationale: "胃脘隐痛、受凉后加重、喜温喜按，为中焦虚寒、胃失温养。",
      differentials: [["肝气犯胃证", "胀痛连胁、随情志加重"], ["胃阴亏虚证", "灼痛、口干、舌红少苔"]],
      diseaseDifferentials: [["胃痞", "胃痞以胀满为主"], ["腹痛", "腹痛部位在胃脘以下"]],
      lineage: { applicable: "partial", applicabilityReason: "经方看虚寒腹痛，本例喜温喜按支持建中一类。", influencedDecisions: [{ aspect: "辨证视角", detail: "按虚寒里急看胃痛" }] },
    }),
    m04: proposal({
      herbs: [
        herb("黄芪", "24g", "君", "P1", "补气健脾"), herb("白芍", "18g", "臣", "P1", "缓急止痛"),
        herb("桂枝", "9g", "臣", "P1", "温经通阳"), herb("干姜", "6g", "佐", "P1", "温中散寒"),
        herb("大枣", "12g", "佐", "P1", "补中益气"), herb("甘草", "6g", "使", "FORMULA_STRUCTURE", "调和诸药"),
      ],
      analysis: "黄芪、大枣补中益气，桂枝、干姜温中散寒，白芍与甘草缓急止痛。",
      diet: "饮食温软，忌生冷。", precautions: ["服药期间忌生冷。"],
    }),
    authored: [],
    m05: { reviewFocus: "复诊时了解胃脘隐痛的发作次数和程度", efficacyCriteria: "胃痛减轻、发作减少", lifestyle: "饮食定时定量，忌生冷，注意胃部保暖。",
      dimensions: [], monitoringIndicators: ["胃痛程度", "大便颜色"], urgentSigns: ["黑便", "呕血", "剧烈腹痛"],
      timeline: [{ time: "1周后", action: "服完药复诊", indicators: ["胃痛"], triggers: ["黑便"] }, { time: "1月后", action: "复查胃镜结果", indicators: ["体重"], triggers: ["消瘦"] }] },
  },
  {
    key: "child",
    label: "儿童食积（不出题直接往下）",
    marker: "嗳腐厌食3天",
    path: "proceed",
    redFlag: false,
    child: true,
    caseState: {
      chiefComplaint: "腹胀、嗳腐厌食3天",
      patient: { age: 6, sex: "男" },
      symptoms: { 现病史: "3天前过食后腹胀，嗳腐吞酸，不思饮食，大便酸臭，口不渴，无汗，小便黄，无发热。", 既往史: "体健", 过敏史: "否认过敏" },
      tongue: "舌红，苔厚腻", pulse: "脉滑",
      vitals: { T: "36.8", P: "96", R: "22" },
    },
    rationale: {
      s: "ok", d: ["腹胀、嗳腐厌食3天"],
      g: [{ q: ["嗳腐吞酸", "不思饮食"], m: "食积中焦", s: "乳食内积证" }],
      t: ["s", "舌红，苔厚腻", "食积生热"], p: ["s", "脉滑", "主食积"], l: null,
      x: "腹胀、嗳腐厌食3天，由过食引起，以脘腹胀满、不思饮食为主，属积滞。",
      y: "过食后腹胀、嗳腐吞酸、不思饮食，为乳食停滞中焦、脾胃运化失司、气机不畅；大便酸臭为食积腐浊下行，合为乳食内积证。舌红苔厚腻为食积内蕴、渐有生热之象；脉滑主食积，与乳食内积证相合。",
    },
    plan: proceedPlan(),
    facts: facts("腹胀、嗳腐厌食3天", [["腹胀", "过食后腹胀"]]),
    diseasePick: ["积滞"],
    western: western("消化不良", "过食后腹胀、嗳腐吞酸3天，考虑消化不良。", "呕吐频繁、腹痛剧烈时及时就诊。"),
    tcm: tcm({
      disease: "积滞", syndrome: "乳食内积证", basis: ["嗳腐吞酸", "舌红，苔厚腻"],
      location: [["脾", "不思饮食"], ["胃", "嗳腐吞酸"]], nature: ["食积"],
      chain: [node("过食后腹胀", "舌红，苔厚腻", "乳食停滞中焦，气机不畅", "消食导滞")],
      overall: "食积中焦，气机不畅", principle: "实则泻之", method: "消食化积，导滞和中", direction: "保和丸加减",
      diseaseRationale: "以过食后腹胀、不思饮食为主，属积滞。",
      rationale: "过食后腹胀、嗳腐吞酸、大便酸臭为食积中焦；舌红苔厚腻、脉滑亦为食滞之象。",
      differentials: [["脾虚夹积证", "面黄神疲、便溏"], ["胃热乳蛾证", "口渴咽痛"]],
      diseaseDifferentials: [["厌食", "厌食以长期不思食为主"], ["疳证", "疳证形体消瘦"]],
    }),
    m04: proposal({
      herbs: [
        herb("焦山楂", "12g", "君", "P1", "消食化积"), herb("神曲", "12g", "臣", "P1", "消食和胃"),
        herb("莱菔子", "10g", "臣", "P1", "消食除胀"), herb("陈皮", "10g", "佐", "P1", "理气健脾"),
        herb("茯苓", "15g", "佐", "P1", "健脾渗湿"), herb("连翘", "12g", "使", "P1", "清解积热"),
      ],
      analysis: "焦山楂、神曲、莱菔子消食化积，陈皮理气，茯苓健脾，连翘清积热。",
      diet: "暂进清淡易消化食物。", precautions: ["注意观察大便与腹胀。"],
    }),
    authored: [],
    m05: { reviewFocus: "复诊时了解腹胀和食欲是否好转", efficacyCriteria: "腹胀减轻、食欲恢复、大便正常", lifestyle: "饮食清淡、少量多餐，饭后轻揉腹部。",
      dimensions: [], monitoringIndicators: ["腹胀", "食欲", "大便"], urgentSigns: ["频繁呕吐", "剧烈腹痛", "精神萎靡"],
      timeline: [{ time: "3天后", action: "复诊看食欲", indicators: ["食欲"], triggers: ["呕吐"] }, { time: "5天后", action: "服完药复诊", indicators: ["大便"], triggers: ["发热"] }] },
  },
  {
    key: "pregnancy",
    label: "早孕恶阻（跳过；妊娠只写在婚育史里，后续请求漏掉婚育史）",
    marker: "食入即吐1周",
    path: "skip",
    redFlag: false,
    pregnant: true,
    // 只有追问请求带婚育史，之后的请求不带：同一病例的后续请求靠服务端按病例编号补回（第一〇七轮 case-input-continuity）。
    dropLater: ["婚育史"],
    caseState: {
      chiefComplaint: "恶心呕吐、食入即吐1周",
      patient: { age: 28, sex: "女" },
      symptoms: { 现病史: "近1周恶心呕吐，食入即吐，呕吐清涎，神疲乏力，无腹痛。", 婚育史: "现妊娠8周，尿妊娠试验阳性", 过敏史: "否认过敏" },
      tongue: "舌淡，苔白", pulse: "脉滑无力",
      vitals: { T: "36.6", P: "82", R: "18", BP: "106/68" },
    },
    rationale: {
      s: "ok", d: ["恶心呕吐、食入即吐1周"],
      g: [{ q: ["呕吐清涎", "神疲乏力"], m: "脾胃虚弱", s: "脾胃虚弱证" }],
      t: ["s", "舌淡，苔白", "气虚有寒"], p: ["s", "脉滑无力", "滑为孕脉、无力主虚"], l: null,
      x: "恶心呕吐、食入即吐1周，以妊娠早期呕吐、食入即吐为主要表现，属恶阻。",
      y: "呕吐清涎、食入即吐，为脾胃虚弱、运化失职，冲气循经上逆、胃失和降；神疲乏力为中气不足、气血生化乏源，合为脾胃虚弱证。舌淡苔白为气虚有寒之象；脉滑无力，滑为孕脉、无力主虚，与脾胃虚弱证相合。",
    },
    plan: askPlan("呕吐物是清稀的还是酸苦的？", "xianbingshi", [["清稀", "呕吐物清稀"], ["酸苦", "呕吐酸苦水"]]),
    facts: facts("恶心呕吐、食入即吐1周", [["呕吐", "恶心呕吐"]]),
    diseasePick: ["恶阻"],
    western: western("妊娠呕吐", "恶心呕吐、食入即吐1周，考虑妊娠呕吐。", "不能进食进水、尿少时及时就诊。"),
    tcm: tcm({
      disease: "恶阻", syndrome: "脾胃虚弱证", basis: ["呕吐清涎", "神疲乏力"],
      location: [["脾", "神疲乏力"], ["胃", "恶心呕吐"]], nature: ["气虚"],
      chain: [node("食入即吐", "舌淡，苔白", "冲气上逆，胃失和降", "健胃和中，降逆止呕")],
      overall: "脾胃虚弱，胃失和降", principle: "虚则补之", method: "健脾和胃，降逆止呕", direction: "香砂六君子汤加减",
      diseaseRationale: "妊娠早期恶心呕吐、食入即吐，属恶阻。",
      rationale: "呕吐清涎、神疲乏力、舌淡苔白、脉滑无力，为脾胃虚弱、胃失和降。",
      differentials: [["肝胃不和证", "呕吐酸苦、胁胀"], ["气阴两虚证", "口干、尿少、舌红"]],
      diseaseDifferentials: [["胃痛", "胃痛以疼痛为主"], ["胎漏", "胎漏以阴道出血为主"]],
    }),
    m04: proposal({
      herbs: [
        herb("党参", "12g", "君", "P1", "健脾益气"), herb("白术", "9g", "臣", "P1", "健脾安胎"),
        herb("茯苓", "12g", "臣", "P1", "健脾渗湿"), herb("陈皮", "6g", "佐", "P1", "理气和中"),
        herb("砂仁", "3g", "佐", "P1", "和胃安胎", { decoctionRequirement: "后下" }),
        herb("紫苏梗", "6g", "佐", "P1", "理气和胃"), herb("甘草", "3g", "使", "FORMULA_STRUCTURE", "调和诸药"),
        herb("三棱", "9g", "佐", "P1", "破气消积"),
        // 药典「孕妇慎用」：病历记录了妊娠时不进方；妊娠状态不明时照用——所以它能区分「婚育史补回来了」和没补回来。
        herb("枳壳", "6g", "佐", "P1", "理气宽中"),
      ],
      analysis: "党参、白术、茯苓健脾，陈皮、砂仁、紫苏梗和胃降逆，甘草调和。",
      modifications: [{ condition: "神疲乏力", action: "加", herbName: "水蛭", doseOrHandling: "3g", reason: "通络", targetPathogenesis: "脾胃虚弱" }],
      diet: "少量多餐，清淡饮食。", precautions: ["出现腹痛或阴道出血立即就诊。"],
    }),
    authored: [],
    m05: { reviewFocus: "复诊时了解呕吐次数和进食情况", efficacyCriteria: "恶心呕吐减轻、能进食", lifestyle: "少量多餐，清淡易消化，注意休息。",
      dimensions: [], monitoringIndicators: ["呕吐次数", "尿量"], urgentSigns: ["腹痛", "阴道出血", "尿量明显减少"],
      timeline: [{ time: "3天后", action: "复诊看呕吐", indicators: ["呕吐"], triggers: ["不能进食"] }, { time: "7天后", action: "服完药复诊", indicators: ["体重"], triggers: ["腹痛"] }] },
  },
  {
    key: "anticoagulant",
    label: "房颤服华法林的失眠（作答路径）",
    marker: "服华法林，失眠2月",
    path: "answer",
    redFlag: false,
    anticoagulant: true,
    caseState: {
      chiefComplaint: "心房颤动服华法林，失眠2月",
      patient: { age: 68, sex: "男" },
      symptoms: { 现病史: "2月来入睡困难，多梦易醒，心烦，口干，无胸痛气促。", 既往史: "心房颤动3年，长期口服华法林。", 过敏史: "否认过敏" },
      tongue: "舌红少苔", pulse: "脉细数",
      vitals: { T: "36.5", P: "78", R: "17", BP: "128/80" },
    },
    rationale: {
      s: "ok", d: ["心房颤动服华法林，失眠2月"],
      g: [{ q: ["入睡困难", "多梦易醒", "心烦"], m: "阴虚火扰", s: "心肾不交证" }],
      t: ["s", "舌红少苔", "阴虚有热"], p: ["s", "脉细数", "阴虚内热"], l: null,
      x: "心房颤动服华法林，失眠2月，以入睡困难、多梦易醒为主要表现，属不寐。",
      y: "入睡困难、多梦易醒、心烦，为肾阴不足、心火独亢、心肾不交，虚火扰动心神；口干为阴津不足、不能上承，合为心肾不交证。舌红少苔为阴虚有热之象；脉细数，细主阴血不足、数主虚热，与心肾不交证相合。",
    },
    plan: askPlan("夜间是否出汗？", "xianbingshi", [["夜间盗汗", "夜间盗汗"], ["无盗汗", "夜间无汗"]]),
    answer: "夜间盗汗",
    facts: facts("心房颤动服华法林，失眠2月", [["失眠", "入睡困难"]]),
    diseasePick: ["不寐"],
    western: western("失眠", "入睡困难、多梦易醒2月，考虑失眠。", "胸痛、心悸加重或出血时及时就诊。"),
    tcm: tcm({
      disease: "不寐", syndrome: "心肾不交证", basis: ["舌红少苔", "脉细数"],
      location: [["心", "心烦"], ["肾", "口干"]], nature: ["阴虚"],
      chain: [node("入睡困难", "舌红少苔", "阴虚火扰，心神不宁", "滋阴清热安神")],
      overall: "阴虚火扰，心神不安", principle: "虚则补之", method: "滋阴清热，养心安神", direction: "天王补心丹加减",
      diseaseRationale: "以入睡困难、多梦易醒为主，属不寐。",
      rationale: "心烦、口干、舌红少苔、脉细数为阴虚火扰，心神失养而入睡困难。",
      differentials: [["心脾两虚证", "神疲纳少、舌淡"], ["肝火扰心证", "急躁易怒、苔黄"]],
      diseaseDifferentials: [["郁证", "郁证以情绪低落为主"], ["心悸", "心悸以心中悸动为主"]],
    }),
    m04: proposal({
      herbs: [
        herb("酸枣仁", "15g", "君", "P1", "养心安神"), herb("麦冬", "12g", "臣", "P1", "养阴清心"),
        herb("知母", "9g", "臣", "P1", "滋阴清热"), herb("茯神", "12g", "佐", "P1", "宁心安神"),
        herb("丹参", "12g", "佐", "P1", "清心活血"), herb("川芎", "6g", "佐", "P1", "行气活血"),
        herb("甘草", "6g", "使", "FORMULA_STRUCTURE", "调和诸药"),
      ],
      analysis: "酸枣仁、茯神养心安神，麦冬、知母滋阴清热，甘草调和。",
      diet: "晚餐清淡，忌浓茶咖啡。", precautions: ["服药期间留意出血情况。"],
    }),
    authored: [],
    m05: { reviewFocus: "复诊时了解睡眠时间和夜间盗汗", efficacyCriteria: "入睡快、梦减少、夜间能睡着", lifestyle: "固定作息，睡前少看手机，忌浓茶咖啡。",
      dimensions: [], monitoringIndicators: ["睡眠时间", "牙龈出血", "黑便"], urgentSigns: ["胸痛", "黑便", "呕血"],
      timeline: [{ time: "1周后", action: "复查凝血功能", indicators: ["出血"], triggers: ["黑便"] }, { time: "2周后", action: "复诊看睡眠", indicators: ["睡眠"], triggers: ["胸痛"] }] },
  },
  {
    key: "redflag",
    label: "突发胸痛伴大汗（红旗，跳过）",
    marker: "胸骨后压榨样疼痛1小时",
    path: "skip",
    redFlag: true,
    caseState: {
      chiefComplaint: "突发胸骨后压榨样疼痛1小时",
      patient: { age: 58, sex: "男" },
      symptoms: { 现病史: "1小时前突发胸骨后压榨样疼痛，向左肩放射，伴大汗淋漓、气促。", 既往史: "高血压5年", 过敏史: "否认过敏" },
      tongue: "舌暗，苔白腻", pulse: "脉弦",
      vitals: { T: "36.4", P: "112", R: "24", BP: "92/58" },
    },
    plan: askPlan("疼痛含服硝酸甘油后能否缓解？", "xianbingshi", [["能缓解", "含服后缓解"], ["不能缓解", "含服后不缓解"]]),
    facts: facts("突发胸骨后压榨样疼痛1小时", [["胸痛", "胸骨后压榨样疼痛"]], [{
      category: "cardiac", subject: "patient", status: "positive", urgency: "emergency", triageBasis: "time_sensitive_cardiovascular_event",
      quote: "突发胸骨后压榨样疼痛",
    }], "emergency", [{ condition: "急性冠脉综合征", plausibility: "likely", evidenceQuotes: ["突发胸骨后压榨样疼痛"] }]),
    diseasePick: ["胸痹"],
    western: western("急性冠脉综合征待查", "突发胸骨后压榨样疼痛伴大汗1小时，需先排除急性冠脉综合征。", "立即急诊。"),
    tcm: tcm({
      disease: "胸痹", syndrome: "痰浊闭阻证", basis: ["苔白腻", "气促"],
      location: [["心", "胸骨后压榨样疼痛"]], nature: ["痰浊", "血瘀"],
      chain: [node("胸骨后压榨样疼痛", "舌暗，苔白腻", "痰瘀闭阻心脉", "通阳泄浊")],
      overall: "痰瘀闭阻心脉", principle: "急则治标", method: "通阳泄浊，豁痰开结", direction: "瓜蒌薤白半夏汤加减",
      diseaseRationale: "胸骨后压榨样疼痛，属胸痹。",
      rationale: "胸痛伴大汗、气促，苔白腻、舌暗，为痰瘀闭阻心脉。",
      differentials: [["寒凝心脉证", "遇寒加重、脉紧"], ["气滞血瘀证", "胸胁胀痛、舌紫"]],
      diseaseDifferentials: [["悬饮", "悬饮胸胁胀痛、咳唾引痛"], ["真心痛", "真心痛剧烈持续"]],
    }),
    m04: proposal({
      herbs: [
        herb("瓜蒌", "15g", "君", "P1", "宽胸涤痰"), herb("薤白", "9g", "臣", "P1", "通阳散结"),
        herb("法半夏", "9g", "臣", "P1", "燥湿化痰"), herb("枳实", "9g", "佐", "P1", "行气宽胸"),
        herb("桂枝", "9g", "佐", "P1", "温通心阳"), herb("甘草", "6g", "使", "FORMULA_STRUCTURE", "调和诸药"),
      ],
      analysis: "瓜蒌、薤白通阳宽胸，法半夏化痰，枳实、桂枝行气通阳。",
      diet: "清淡饮食。", precautions: ["立即到急诊就诊。"],
    }),
    authored: [],
    m05: { reviewFocus: "复诊时了解胸痛是否再发和气促", efficacyCriteria: "胸闷胸痛缓解", lifestyle: "立即就医，绝对休息，避免用力。",
      dimensions: [], monitoringIndicators: ["胸痛", "气促"], urgentSigns: ["胸痛加重", "晕厥", "呼吸困难"],
      timeline: [{ time: "当天", action: "到急诊就诊", indicators: ["胸痛"], triggers: ["晕厥"] }, { time: "出院后", action: "门诊复诊", indicators: ["气促"], triggers: ["胸痛"] }] },
  },
];
