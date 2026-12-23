// 合成病例（自编，不含任何真实病历）：模型写出来、还没过服务端整理的辨证和开方稿。
// 仓库里别的夹具多是已经投影过的结果，规则很少再动它；这里每份都故意带上几种模型常写的毛病，让规则有东西可改。
// 不用 .json：test:rebuild-flow-invariants 会把 JSON 夹具全部收进冻结快照。
const evidence = { evidenceLevel: "model_inference", source: "本例四诊资料", confidence: "中" };

function diagnosis({ disease, diseaseRationale, syndrome, secondary = [], basis, rationale, overall, principle = "", method, direction, formulaNames = [], western, locations, nature, chain, uncertainties = [], differentials = [], syndromeDifferentials = [], lineage }) {
  return {
    schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose",
    overview: {
      tcmDiseaseName: disease, primarySyndrome: syndrome, primarySyndromeResolution: "resolved", primarySyndromeBasis: basis,
      tcmDiseaseRationale: diseaseRationale, tcmDiagnosticRationale: rationale, tcmDifferentials: syndromeDifferentials, tcmDiseaseDifferentials: differentials,
      secondarySyndromes: secondary, overallPathogenesis: overall, overallTherapy: method, recommendedFormulaDirection: direction, recommendedFormulaNames: formulaNames, evidence,
    },
    westernDiagnosis: {
      primary: { name: western.name, status: "考虑", confidence: "中", supportingFacts: western.facts, clinicalRationale: western.rationale, limitations: ["缺少检查"], suggestedChecks: ["血常规"], evidence },
      differentials: western.differentials ?? [], candidates: western.candidates ?? [],
    },
    pathogenesis: {
      summary: overall, chain: chain.map((node, index) => ({ nodeId: `P${index + 1}`, patientFact: node[0], syndromeEvidence: node[1], pathogenesis: node[2], therapyDirection: node[3], evidence })),
      locationDifferentiation: { items: locations.map(([name]) => name), details: locations.map(([location, text]) => ({ location, basis: text })), resolution: "resolved", evidence },
      natureDifferentiation: { ...nature, resolution: nature.resolution ?? "resolved", evidence },
      symptomClusters: [{ symptoms: basis.slice(0, 3), mechanism: overall }], uncertainties,
    },
    therapy: { overallPrinciple: principle, overallMethod: method, subTherapies: chain.map((node, index) => ({ therapy: node[3], targetPathogenesis: node[2], priority: index ? "次要" : "主要" })) },
    management: { followupSafetyNet: "请服完本次的药后复诊，如症状加重请及时就诊。", redFlagLoop: "目前无急危重征象" },
    ...(lineage ? { lineageAdaptation: lineage } : {}),
  };
}

const herb = ([name, dose, role, targetRef, fn, processing = null]) => ({
  name, dose, role, processing, function: fn, isToxic: false, decoctionRequirement: null,
  ...(targetRef ? { targetKind: "pathogenesis_node", targetRef, structureRole: null } : { targetKind: "formula_structure", targetRef: "FORMULA_STRUCTURE", structureRole: "harmonize" }),
});
function proposal({ name, herbs, analysis, modifications = [], diet, precautions, exercise = "饭后慢走二十分钟。", treatments = [] }) {
  return {
    schemaVersion: "tcm-cdss-m04-proposal-v1",
    candidate: { name, herbs: herbs.map(herb), formulaAnalysis: analysis, decoction: { doseCount: "7剂", dosesPerDay: 1, administrationTimesPerDay: 2, method: "水煎服，每日一剂，分两次温服", course: "7天", followUpNode: "7日复诊" } },
    patentAndWestern: [], modifications: modifications.map(([trigger, targetRef, herbName, dose, reason, actionType = "add", textbookEntry]) => ({ trigger, targetRef, herbName, dose, reason, actionType, ...(textbookEntry ? { textbookEntry } : {}) })),
    nonPharma: { diet, lifestyle: "规律作息，避免熬夜。", emotion: "保持心情舒畅。", exercise, precautions, tcmTreatments: treatments },
  };
}
const state = (id, sex, age, chiefComplaint, present, extra = {}) => ({
  id: `synthetic-${id}`, patient: { sex, age }, chiefComplaint, symptoms: { 现病史: present, 既往史: extra.past ?? "既往体健", 过敏史: extra.allergy ?? "否认药物及食物过敏史", ...(extra.exam ? { 辅助检查: extra.exam } : {}) },
  tongue: extra.tongue, pulse: extra.pulse, vitals: { T: "36.5", P: "78", R: "18", BP: "118/76" }, ...(extra.medication ? { medicationHistory: extra.medication } : {}), conversation: [],
});

export function syntheticCases() {
  const rows = [];
  const add = (key, caseState, m03, m04Proposal) => rows.push({ key: `合成/${key}`, raw: true, caseState, m03, m04Proposal });

  add("心悸贫血",
    state("anemia", "女", "42", "心悸乏力2月", "2月前起心悸、神疲乏力，活动后明显，面色萎黄，头晕，食欲差，大便溏薄，每日2次，睡眠多梦。月经量多3年。无胸痛，无黑便。家属说已经不舒服半年，与本人对时间的描述不一致。", { tongue: "舌淡，苔薄白", pulse: "细弱", exam: "血常规：Hb 92g/L" }),
    diagnosis({
      disease: "心悸", diseaseRationale: "心悸2月，活动后明显，故诊断为心悸。", syndrome: "心血不足证", secondary: ["脾气虚证"],
      basis: ["心悸、神疲乏力", "面色萎黄", "食欲差，大便溏薄", "睡眠多梦"], rationale: "心悸、面色萎黄、多梦为心血不足，心神失养；食欲差、大便溏薄为脾气虚，运化无力；舌淡脉细弱为气血不足之象，故辨为心血不足证，兼脾气虚证。",
      overall: "脾气虚弱，气血化生不足，心失所养。", method: "补血养心，益气安神，健脾益气", direction: "归脾汤加减", formulaNames: ["归脾汤"],
      western: { name: "重度贫血", facts: ["心悸、神疲乏力", "面色萎黄", "Hb 92g/L"], rationale: "心悸乏力，面色萎黄，血红蛋白92g/L，符合重度贫血，病因需查铁代谢。", differentials: [{ name: "甲状腺功能亢进症", reason: "可见心悸", distinguishingPoints: "多有怕热、手抖，本例无怕热手抖", nextCheck: "甲状腺功能" }] },
      locations: [["心", "心悸、神疲乏力"], ["脾", "食欲差，大便溏薄"]], nature: { items: ["血虚", "气虚"], rootDeficiency: ["血虚", "气虚"], branchExcess: [], basis: "面色萎黄；神疲乏力" },
      chain: [["心悸、神疲乏力", "睡眠多梦", "心血不足，心神失养", "补血养心"], ["食欲差，大便溏薄", "舌淡，苔薄白", "脾气虚弱，运化无力", "健脾益气"]],
      uncertainties: [{ item: "舌脉", reason: "未记录舌脉", affects: "证候" }, { item: "月经量", reason: "需了解每次月经用量", affects: "病因" }],
      differentials: [{ diseaseName: "奔豚", reason: "同有心胸躁动", distinguishingPoints: "奔豚为上下冲逆，发自少腹，本例心悸不自少腹起", nextCheck: null }],
    }),
    proposal({
      name: "归脾汤加减", analysis: "本方以归脾汤为基础加减。黄芪、党参补气健脾，使气血化生而，当归、龙眼肉养血补心为臣。。白术、茯苓健脾，酸枣仁、远志安神，川芎？不，方中不用川芎。木香理气醒脾，炙甘草调和诸药。",
      herbs: [["黄芪", "15g", "君", "P2", "补气升阳"], ["党参", "12g", "君", "P2", "健脾益肺，养血生津"], ["当归", "10g", "臣", "P1", "补血活血，滋阴"], ["龙眼肉", "10g", "臣", "P1", "补益心脾，养血安神"], ["白术", "10g", "臣", "P2", "健脾益气，燥湿"], ["茯神", "10g", "佐", "P1", "宁心安神，调和诸药"], ["酸枣仁", "12g", "佐", "P1", "养心补肝，宁心安神"], ["远志", "6g", "佐", "P1", "安神益智"], ["木香", "6g", "佐", "P2", "行气止痛，健脾消食"], ["炙甘草", "6g", "使", "", "补脾和胃，调和诸药"]],
      modifications: [["头晕", "P1", "熟地黄", "10g", "补血滋阴"], ["大便溏薄", "P2", "山药", "15g", "健脾止泻"], ["大便溏薄", "P2", "山药", "15g", "健脾止泻"], ["复诊时症状变化", "P2", "黄连", "3g", "清热燥湿"]],
      diet: "清淡饮食，少食生冷。可吃红枣、瘦肉。", precautions: ["避免生冷食物。", "注意事项", "服药期间勿停用已服的铁剂，间隔1小时服用。", "若出现胸痛、晕厥，须立即就诊。"],
    }));

  add("带下湿困",
    state("leukorrhea", "女", "36", "带下量多1月", "带下量多色白，质稀，无异味1月，神疲乏力，四肢困重，食欲不振，大便溏薄。无外阴瘙痒，无腹痛。", { tongue: "舌淡胖，苔白腻", pulse: "濡缓" }),
    diagnosis({
      disease: "带下过多", diseaseRationale: "带下量多色白质稀1月，属带下过多。", syndrome: "脾虚证", basis: ["带下量多色白，质稀", "神疲乏力，四肢困重", "大便溏薄"],
      rationale: "带下量多质稀为脾虚水湿下注；神疲乏力、大便溏薄为脾失健运；四肢困重、苔白腻为水湿内停，证属脾虚证。", overall: "脾虚失运，水湿内停，下注任带。", method: "健脾渗湿，止带", direction: "完带汤加减", formulaNames: ["完带汤"],
      western: { name: "阴道炎", facts: ["带下量多色白，质稀"], rationale: "带下量多1月，符合阴道炎，尚缺白带常规检查确认。", differentials: [{ name: "宫颈炎", reason: "可见带下增多", distinguishingPoints: "多见接触性出血", nextCheck: "妇科检查" }] },
      locations: [["脾", "神疲乏力，四肢困重"], ["任带", "带下量多色白，质稀"]], nature: { items: ["气虚"], rootDeficiency: ["气虚"], branchExcess: [], basis: "神疲乏力" },
      chain: [["带下量多色白，质稀", "四肢困重", "脾虚失运，水湿下注", "健脾渗湿"], ["大便溏薄", "食欲不振", "脾失健运", "健脾渗湿，止带"]],
      differentials: [{ diseaseName: "白浊", reason: "同有分泌物增多，以免漏诊", distinguishingPoints: "白浊出自尿道，病历未记录尿道流脓，需问诊核实", nextCheck: "null" }, { diseaseName: "漏下", reason: "同为阴道流液", distinguishingPoints: "漏下为血性，本例色白", nextCheck: null }],
    }),
    proposal({
      name: "完带汤", analysis: "本方用完带汤加减。白术、山药健脾祛湿为君，党参、苍术为臣，陈皮、车前子理气利湿，柴胡、荆芥升阳，白芍柔肝，甘草调和。",
      herbs: [["白术", "15g", "君", "P1", "健脾燥湿"], ["山药", "15g", "君", "P1", "补脾养胃，固精止带"], ["党参", "10g", "臣", "P2", "补中益气"], ["苍术", "9g", "臣", "P1", "燥湿健脾"], ["白芍", "10g", "佐", "P1", "柔肝"], ["车前子", "9g", "佐", "P1", "利水渗湿"], ["陈皮", "6g", "佐", "P2", "理气健脾"], ["柴胡", "3g", "佐", "P1", "升举阳气"], ["荆芥", "3g", "佐", "P1", "祛风胜湿"], ["甘草", "3g", "使", "", "调和诸药"]],
      modifications: [["四肢困重", "P1", "薏苡仁", "20g", "健脾渗湿"], ["若带下日久不止", "P1", "芡实", "15g", "固涩止带"], ["食欲不振", "P2", "黄芩", "10g", "清热燥湿"]],
      diet: "少食肥甘。可用薏苡仁煮粥。", precautions: ["忌食生冷。", "方中有黄柏，脾胃虚寒者慎用。", "保持外阴清洁干燥。"],
    }));

  add("肛裂便血",
    state("fissure", "男", "35", "大便时肛门疼痛伴便血1周", "1周来大便干结，排便时肛门疼痛，便后滴鲜血少量，口干，小便黄。暂未接受肛门检查。无腹痛，无发热。", { tongue: "舌红，苔黄燥", pulse: "数" }),
    diagnosis({
      disease: "肛裂", diseaseRationale: "便时肛门疼痛伴便血，属肛裂。", syndrome: "血热肠燥证", basis: ["大便干结", "便后滴鲜血少量", "口干，小便黄"], rationale: "大便干结、口干为热盛伤津；便后滴血为血热迫血；舌红苔黄燥、脉数为热象，故辨为血热肠燥证。",
      overall: "燥热内结，灼伤肠络。", method: "泻热通便，滋阴凉血，凉血止血", direction: "凉血地黄汤加减", formulaNames: ["凉血地黄汤"],
      western: { name: "肛裂", facts: ["排便时肛门疼痛"], rationale: "便时疼痛伴少量鲜血，符合肛裂；尚需肛门视诊确认。", differentials: [{ name: "前列腺炎", reason: "不适用", distinguishingPoints: "本例无尿频，不适用", nextCheck: null }, { name: "内痔出血", reason: "可见便血", distinguishingPoints: "内痔出血多无疼痛，本例疼痛明显", nextCheck: "肛门镜" }] },
      locations: [["大肠", "大便干结"]], nature: { items: ["热", "燥"], rootDeficiency: [], branchExcess: ["热", "燥"], basis: "口干，小便黄" }, chain: [["大便干结", "舌红，苔黄燥", "燥热内结", "泻热通便"], ["便后滴鲜血少量", "数", "血热伤络", "凉血止血"]],
      differentials: [{ diseaseName: "内痔", reason: "同有便血", distinguishingPoints: "内痔便血多无疼痛", nextCheck: null }],
    }),
    proposal({
      name: "凉血地黄汤加减", analysis: "生地黄、当归养血凉血为君，地榆、槐角止血为臣，黄芩、黄连清热，天花粉生津，枳壳行气，荆芥止血，甘草调和。",
      herbs: [["地黄", "15g", "君", "P1", "清热凉血，养阴生津"], ["当归", "10g", "君", "P2", "养血润肠"], ["地榆", "10g", "臣", "P2", "凉血止血"], ["槐角", "9g", "臣", "P2", "清热泻火，凉血止血"], ["黄芩", "9g", "佐", "P1", "清热燥湿"], ["黄连", "3g", "佐", "P1", "清热燥湿"], ["天花粉", "12g", "佐", "P1", "清热泻火，生津止渴"], ["枳壳", "9g", "佐", "P1", "理气宽中"], ["荆芥", "6g", "佐", "P2", "止血"], ["蜂蜜", "20g", "佐", "P1", "润肠通便"], ["甘草", "3g", "使", "", "调和诸药"]],
      modifications: [["大便干结", "P1", "火麻仁", "10g", "润肠通便"], ["便后滴鲜血少量", "P2", "干姜", "9g", "温中止血"]],
      diet: "少食辛辣，多吃蔬菜水果。", precautions: ["忌食辛辣。", "若便血增多，应及时就诊。"],
    }));

  add("痹证乌头",
    state("bi", "男", "56", "双膝关节冷痛3月", "3月前受寒后双膝关节疼痛剧烈，屈伸不利，遇寒加重，得热减轻，局部皮色不红。无发热。", { tongue: "舌淡，苔白", pulse: "弦紧", past: "慢性胃炎5年" }),
    diagnosis({
      disease: "痹证类病", diseaseRationale: "关节疼痛、屈伸不利3月，属痹证。", syndrome: "寒湿痹阻证", basis: ["双膝关节疼痛剧烈", "遇寒加重，得热减轻"], rationale: "关节疼痛剧烈、遇寒加重为寒邪凝滞；苔白、脉弦紧为寒象，故辨为寒湿痹阻证。不另立兼证。",
      overall: "寒湿痹阻经络，气血不通。", method: "温经散寒，祛风除湿", direction: "乌头汤加减", formulaNames: ["乌头汤"],
      western: { name: "双膝疼痛症状待查", facts: ["双膝关节疼痛剧烈"], rationale: "双膝疼痛3月，考虑膝骨关节炎可能，诊断尚不能确立，尚缺膝关节X线检查。" },
      locations: [["膝", "双膝关节疼痛剧烈"], ["经络", "屈伸不利"]], nature: { items: ["寒", "湿"], rootDeficiency: [], branchExcess: ["寒", "湿"], basis: "遇寒加重，得热减轻" },
      chain: [["双膝关节疼痛剧烈", "遇寒加重，得热减轻", "寒湿痹阻，气血不通", "温经散寒，祛风除湿"]], uncertainties: [{ item: "寒热喜恶未记录", reason: "未记录寒热喜恶", affects: "病性" }],
    }),
    proposal({
      name: "乌头汤加减", analysis: "本方以乌头汤为基础加减。麻黄、桂枝散寒通络为君，黄芪益气，白芍、甘草缓急止痛，独活祛湿。",
      herbs: [["桂枝", "10g", "君", "P1", "温通经脉"], ["麻黄", "6g", "臣", "P1", "散寒"], ["独活", "10g", "臣", "P1", "祛风除湿，通痹止痛"], ["黄芪", "15g", "佐", "P1", "益气固表"], ["白芍", "12g", "佐", "P1", "缓急止痛"], ["桂枝", "6g", "佐", "P1", "发汗解肌"], ["甘草", "6g", "使", "", "调和诸药"]],
      modifications: [["屈伸不利", "P1", "伸筋草", "10g", "舒筋活络"], ["遇寒加重", "P1", "石膏", "30g", "清热泻火"]],
      diet: "忌食生冷。", precautions: ["注意膝部保暖。", "暂无"],
    }));

  add("风热咳嗽流派",
    { ...state("cough", "女", "28", "咳嗽3天", "3天前受风后咳嗽，痰黄稠不易咳出，咽痛，口微渴，微恶风，身热。无气喘，无胸痛。", { tongue: "舌尖红，苔薄黄", pulse: "浮数" }), tcmLineagePreference: "warm-disease" },
    diagnosis({
      disease: "咳嗽", diseaseRationale: "咳嗽3天，痰黄稠，新病起病急，属咳嗽。", syndrome: "风热犯肺证", secondary: ["痰热郁肺证"], basis: ["咳嗽，痰黄稠不易咳出", "咽痛，口微渴", "微恶风，身热"],
      rationale: "痰黄稠、咽痛为热；微恶风、身热、脉浮数为风热在表；从卫气营血看，病在卫分，未见入营之象。故辨为风热犯肺证，痰热为伴随，非独立兼证。", overall: "风热犯肺，肺失清肃，炼液为痰。",
      method: "疏风清热，宣肺止咳，清热化痰", direction: "桑菊饮加减", formulaNames: ["桑菊饮"],
      western: { name: "急性支气管炎待查", facts: ["咳嗽，痰黄稠不易咳出"], rationale: "急性起病，咳嗽咳痰3天，符合急性支气管炎；舌尖红脉浮数。", differentials: [{ name: "肺炎", reason: "可见咳嗽发热", distinguishingPoints: "多有高热、肺部湿啰音，本例无气喘", nextCheck: "胸片" }] },
      locations: [["肺", "咳嗽，痰黄稠不易咳出"], ["卫表", "微恶风，身热"]], nature: { items: ["风", "热", "痰"], rootDeficiency: [], branchExcess: ["风", "热", "痰"], basis: "痰黄稠；咽痛" },
      chain: [["微恶风，身热", "浮数", "风热犯表，肺卫不和", "疏风清热"], ["咳嗽，痰黄稠不易咳出", "苔薄黄", "热灼津液，炼液为痰", "清热化痰"]],
      differentials: [{ diseaseName: "感冒", reason: "同有外感表证，避免误诊", distinguishingPoints: "感冒以鼻塞流涕、恶寒为主，本例以咳嗽为主", nextCheck: null }, { diseaseName: "肺痈", reason: "同有咳嗽痰黄", distinguishingPoints: "肺痈咳吐腥臭脓血痰，本例无", nextCheck: null }],
      lineage: { lineageCode: "warm-disease", applicable: "applicable", applicabilityReason: "风热外感初起，合于温病卫分", influencedDecisions: [{ aspect: "选方", detail: "选桑菊饮，不用银翘散" }], safetyDeference: "安全优先" },
    }),
    proposal({
      name: "桑菊饮加减", analysis: "桑叶、菊花疏散风热为君，桔梗、苦杏仁宣降肺气为臣，连翘、薄荷透热，芦根生津，甘草调和。浙贝母化痰。",
      herbs: [["桑叶", "10g", "君", "P1", "疏散风热"], ["菊花", "6g", "君", "P1", "疏散风热"], ["桔梗", "6g", "臣", "P2", "宣肺祛痰"], ["苦杏仁", "9g", "臣", "P2", "降气止咳"], ["连翘", "9g", "佐", "P1", "清热解毒"], ["薄荷", "3g", "佐", "P1", "疏散风热"], ["芦根", "15g", "佐", "P2", "清热生津"], ["浙贝母", "9g", "佐", "P2", "清热化痰"], ["甘草", "3g", "使", "", "调和诸药"]],
      modifications: [["痰黄稠不易咳出", "P2", "瓜蒌", "10g", "清热化痰"], ["咽痛", "P1", "牛蒡子", "9g", "利咽"], ["若咳嗽加重", "P2", "附子", "9g", "温阳散寒"]],
      diet: "清淡饮食，少食辛辣。", precautions: ["忌食辛辣。", "苦杏仁有小毒，不可过量。", "孕期、哺乳期慎用。"],
    }));

  const stomach = {
    disease: "胃痛", diseaseRationale: "胃脘胀痛连及两胁半月，属胃痛。", syndrome: "肝气犯胃证", basis: ["胃脘胀痛，痛连两胁", "情绪不好时加重", "泛酸、嗳气"],
    rationale: "胃脘胀痛连及两胁、情绪不好时加重为肝气横逆犯胃；泛酸、嗳气为胃气上逆；脉弦主肝，故辨为肝气犯胃证。", overall: "肝气郁结，横逆犯胃，胃失和降。", principle: "实则泻之", method: "疏肝解郁",
    direction: "柴胡疏肝散加减", formulaNames: ["柴胡疏肝散"], western: { name: "消化不良待查", facts: ["胃脘胀痛，痛连两胁"], rationale: "胃脘胀痛半月伴泛酸嗳气，考虑消化不良可能，尚缺胃镜检查。" },
    locations: [["肝", "情绪不好时加重"], ["胃", "胃脘胀痛，痛连两胁"]], nature: { items: ["气滞"], rootDeficiency: [], branchExcess: ["气滞"], basis: "胃脘胀痛，痛连两胁" },
    chain: [["胃脘胀痛，痛连两胁", "弦", "肝气郁结，横逆犯胃", "疏肝解郁"], ["泛酸、嗳气", "苔薄白", "胃气上逆", "和胃降逆"]],
    // 一项中医鉴别也没写：由教材鉴别兜底补齐。
    differentials: [],
  };
  const stomachState = state("stomach", "女", "45", "胃脘胀痛半月", "胃脘胀痛，痛连两胁，情绪不好时加重，泛酸、嗳气半月。无黑便，无呕血，无消瘦。", { tongue: "舌淡红，苔薄白", pulse: "弦" });
  add("胃痛教材两味条目", stomachState, diagnosis(stomach), proposal({
    name: "柴胡疏肝散加减", analysis: "本方以柴胡疏肝散为基础加减。柴胡疏肝解郁为君，香附、川芎行气止痛为臣，陈皮、枳壳理气和胃，白芍、生地黄养阴柔肝，炙甘草调和。",
    herbs: [["柴胡", "6g", "君", "P1", "疏肝解郁"], ["香附", "9g", "臣", "P1", "疏肝理气"], ["川芎", "6g", "臣", "P1", "行气止痛"], ["陈皮", "9g", "佐", "P2", "理气健脾"], ["枳壳", "6g", "佐", "P2", "理气宽中"], ["白芍", "10g", "佐", "P1", "柔肝止痛"], ["生地黄", "10g", "佐", "P1", "养阴"], ["炙甘草", "3g", "使", "", "调和诸药"]],
    // 泛酸：教材一条两味，模型只写一味；调整「地黄」而方中写的是「生地黄」。
    modifications: [["泛酸", "P2", "海螵蛸", "10g", "制酸止痛", "add", "E3"], ["嗳气", "P2", "地黄", "15g", "加重养阴", "adjust"]],
    diet: "少食辛辣、浓茶、咖啡。", precautions: ["按时吃饭，避免生气。"],
  }));
  // 已成形、直接交付的辨证：治法只有教材两项里的第一项。
  rows.push({ key: "合成/胃痛治法缺项", caseState: stomachState, m03: diagnosis(stomach) });

  // 已成形的开方结果直接过交付面：缓存、补写之后的行才会带的毛病（出处写教材、方名承载药不在、组方规则的话、泛称条件、重复行、病历没有的药名）。
  const bi = diagnosis({
    disease: "痹证", diseaseRationale: "关节冷痛3月，属痹证。", syndrome: "寒湿痹阻证", basis: ["双膝冷痛", "遇寒加重"], rationale: "双膝冷痛、遇寒加重为寒湿痹阻，故辨为寒湿痹阻证。", overall: "寒湿痹阻，气血不通。", method: "温经散寒，祛风除湿", direction: "乌头汤加减", formulaNames: ["乌头汤"],
    western: { name: "膝骨关节炎待查", facts: ["双膝冷痛"], rationale: "双膝冷痛3月，考虑膝骨关节炎可能。" }, locations: [["膝", "双膝冷痛"]], nature: { items: ["寒", "湿"], rootDeficiency: [], branchExcess: ["寒", "湿"], basis: "遇寒加重" }, chain: [["双膝冷痛", "遇寒加重", "寒湿痹阻", "温经散寒"]],
  });
  const row = (trigger, action, herbName, reason) => ({ trigger, targetPathogenesis: "寒湿痹阻", action, herbName, doseOrHandling: action === "减" ? null : "10g", reason, riskNote: "", evidence: { evidenceLevel: "model_inference", source: "患者原文：双膝冷痛", confidence: "中" } });
  rows.push({
    key: "合成/交付面兜底", recordText: "患者年龄：56岁\n患者性别：男\n主诉：双膝冷痛3月\n现病史：双膝冷痛，遇寒加重，屈伸不利，夜间疼痛。\n过敏史：否认", patient: { sex: "男", age: "56" }, options: { requiredPrecautions: [] },
    prescribe: {
      ...bi, stage: "prescribe",
      formula: {
        candidates: [{
          name: "乌头汤加减", formulaNames: ["乌头汤"], constructionType: "single_base", baseFormulas: [{ name: "乌头汤", source: "《中医内科学》" }], formulaSource: { source: "《中医内科学》", evidenceLevel: "kb_entry", confidence: "中" },
          applicable: "寒湿痹阻，双膝冷痛者", notApplicable: "湿热者不宜", therapyMatch: "温经散寒，祛风除湿",
          herbs: [["麻黄", "6g", "君", "散寒"], ["黄芪", "15g", "臣", "补气固表"], ["白芍", "12g", "佐", "柔肝止痛"], ["炙甘草", "6g", "使", "调和诸药"]].map(([name, dose, role, fn]) => ({ name, dose, role, function: fn, prescriptionRole: `${role}药：温经散寒`, targetPathogenesis: "寒湿痹阻", processing: null, isToxic: false, evidence: { evidenceLevel: "model_inference", source: "《中医内科学》", confidence: "中" } })),
          formulaAnalysis: "本方以乌头汤为基础加减。因组成身份下限需保留四味，余药从简。麻黄散寒为君，黄芪益气为臣，白芍缓急止痛，炙甘草调和诸药。",
          decoction: { doseCount: "7剂", dosesPerDay: 1, administrationTimesPerDay: 2, method: "水煎服，分两次温服", course: "7天", followUpNode: "7日复诊", followUpAfterDoses: 7, followUpAfterDays: 7 },
        }],
        modifications: [row("屈伸不利", "加", "伸筋草", "舒筋活络"), row("屈伸不利", "加", "伸筋草", "舒筋活络"), row("若临床", "加", "木瓜", "舒筋"), row("夜间疼痛", "减", "独活", "祛风除湿")],
        patentAndWestern: [],
      },
      nonPharma: {
        diet: "忌食生冷。", lifestyle: "注意保暖。", emotion: "放松心情。", exercise: "适度活动膝关节。", precautions: ["服本方期间不要再服连翘败毒丸，以免寒热相混。", "皮损局部暂不施针，注意膝部保暖。"],
        tcmTreatments: [{ projectCode: "acupuncture", projectName: "针刺", suggestedSitesOrPoints: ["阿是穴", "犊鼻"], techniqueBoundary: "平补平泻", scheduleSuggestion: "隔日一次", treatmentContent: "取阿是穴围刺" }],
      },
    },
  });
  return rows;
}
