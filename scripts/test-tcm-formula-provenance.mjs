import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const {
  applyDeterministicFormulaReferences,
  enrichPrescriptionProvenance,
  executableFormulaCompilationReferences,
  formulaCompilationContractIssue,
  formulaCompilationReferences,
  formulaManualDoseIngredients,
  formulaNamesWithoutExecutableDoseCompilation,
  identifyKnownFormulaNames,
  resolveFormulaSources,
  verifyFormulaCompilationComponents,
  bookQualifiedFormulaName,
} = await import("../src/lib/tcm-formula-provenance.ts");
const {
  buildTcmFormulaIndicationContext,
  buildTcmFormulaReasoningContext,
  enforceRetrievedM03FormulaSelection,
  namedFormulaPositiveSufficiencyIssue,
  retrieveTcmFormulaCandidatesForReasoning,
  retrieveTcmFormulaIndicationCandidates,
} = await import("../src/lib/tcm-formula-indications.ts");
const { highImpactHerbDirectionIssue } = await import("../src/lib/diagnosis-stage-contract.ts");
const { getTcmHerbFunctionText } = await import("../src/lib/tcm-knowledge.ts");
const { buildDeterministicFormulaReferenceFallback } = await import("../src/lib/m04-deterministic-fallback.ts");

const herbs = (...names) => names.map((name) => ({ name }));
const formulaCatalog = JSON.parse(readFileSync(new URL("../src/data/tcm-formula-sources.json", import.meta.url), "utf8"));
const governedFormulaCatalog = JSON.parse(readFileSync(new URL("../src/data/tcm-formula-governed-catalog.json", import.meta.url), "utf8"));
const herbFunctionCatalog = JSON.parse(readFileSync(new URL("../src/data/tcm-herb-function-categories.json", import.meta.url), "utf8"));
const tcmKnowledgeCatalog = JSON.parse(readFileSync(new URL("../src/data/tcm-knowledge.json", import.meta.url), "utf8"));

const formulaCase = (chiefComplaint) => ({ chiefComplaint, symptoms: {}, conversation: [] });
const insomniaCandidates = retrieveTcmFormulaIndicationCandidates(
  formulaCase("反复失眠，入睡困难，伴心悸、神疲食少"),
);
// 古今用词落差：受控主治语料多为古文（酸枣仁汤的主治原文是「虚劳虚烦不得眠」，不含「失眠」），
// 目录扩到 1800 后，仅凭现代词的字面召回已排不进前 5。这不是缺陷而是语料事实，
// 由召回改写层补古语变体解决（formula-recall-normalization 的 SYSTEM_PROMPT 已要求古今双写）。
assert.ok(
  insomniaCandidates.some((item) => ["归脾汤", "人参归脾丸", "交泰丸", "酸枣仁汤"].includes(item.name)),
  `失眠病例必须召回治不寐的受控方，实际：${insomniaCandidates.map((item) => item.name).join("、")}`,
);
// 古今双写的召回桥必须守住:古语变体「不得眠」命中酸枣仁汤主治原文「虚劳虚烦不得眠」,
// 把它救回候选池——这条能力断言不变。
// 但「必须排进前 5」的排位钉在 2699 方语料下不再成立,也不该成立:本例阳性事实是
// 失眠+心悸+神疲食少,血府逐瘀汤(心悸/失眠/不寐 三概念三词全中)、人参归脾丸等同样是
// 可锁定的治不寐经典方且与本例证据更密——它们排在酸枣仁汤之前是**正确排序**,不是噪声。
// 项目惯例(见上方 line36 与 retrieveTcmFormulaIndicationCandidates 注释):目录增长导致
// 共享症状病例的排位漂移属语料事实。
// 已知治理欠账(不属本测试断言,记录待下一轮裁定):酸枣仁汤的证型标签是心脾两虚,
// 其经典主证「肝血不足、虚热内扰」无 T1 标签——标签补齐前排位不会倾向它,属预期行为。
const insomniaHinted = retrieveTcmFormulaIndicationCandidates(formulaCase("反复失眠，入睡困难，伴心悸、神疲食少"), 8, "失眠、不寐、不得眠、心悸、食少");
assert.ok(
  insomniaHinted.some((item) => item.name === "酸枣仁汤"),
  `补上古语变体「不得眠」后必须召回酸枣仁汤进候选池——这条守住召回改写层的古今双写要求，实际：${insomniaHinted.map((item) => item.name).join("、")}`,
);
assert.ok(insomniaCandidates.every((item) => item.id.startsWith("TCM-FORMULA-")), "every M03 formula candidate must carry a stable evidence ID");
assert.deepEqual(
  retrieveTcmFormulaIndicationCandidates(formulaCase("否认失眠、心悸，食欲正常")),
  [],
  "negated findings must never retrieve a classic formula candidate",
);
const banxiaCandidates = retrieveTcmFormulaIndicationCandidates(
  formulaCase("心下痞满，呕吐，肠鸣下利，舌苔黄腻"),
);
assert.equal(banxiaCandidates[0]?.name, "半夏泻心汤", "dense defining facts must rank the source-matched classic formula first");
assert.match(buildTcmFormulaIndicationContext(formulaCase("心下痞满，呕吐，肠鸣下利，舌苔黄腻")), /半夏泻心汤[\s\S]*《伤寒论》/);
assert.ok(banxiaCandidates.every((item) => item.governanceStatus && typeof item.prescriptionLockEligible === "boolean"), "T8 governance metadata must accompany every runtime retrieval candidate");
const heartSpleenCase = formulaCase("入睡困难、多梦易醒3个月，伴心悸健忘、食欲欠佳、便溏，舌淡有齿痕，脉细弱");
const heartSpleenCandidates = retrieveTcmFormulaIndicationCandidates(heartSpleenCase);
assert.ok(heartSpleenCandidates.some((item) => item.name === "归脾汤"), "T8's data-owned memory/cognition concept must retrieve 归脾汤 inside the default model-visible shortlist");
// 供给/锁定对齐：这份 pre-generation 短名单只按症状重叠打分，而身份锁要求主证候直接关联，
// 因此无 syndromeTags 的方剂永远锁不上。此前 天王补心丹（阴虚火旺、不可锁）仅凭症状重叠压过
// 归脾汤，模型选中后被剥离并降级为自拟方。可锁定候选必须排在不可锁定候选之前；不可锁定的方剂
// 仍应保留在名单内作为鉴别参照，不得直接隐藏。
const firstUnlockable = heartSpleenCandidates.findIndex((item) => (item.syndromeTags || []).length === 0);
const lastLockable = heartSpleenCandidates.map((item) => (item.syndromeTags || []).length > 0).lastIndexOf(true);
assert.ok(
  firstUnlockable === -1 || firstUnlockable > lastLockable,
  `不可锁定的方剂排在了可锁定方剂之前：${heartSpleenCandidates.map((item) => `${item.name}(${(item.syndromeTags || []).length > 0 ? "锁" : "不可锁"})`).join("、")}`,
);
assert.equal(
  heartSpleenCandidates[0]?.name,
  "归脾汤",
  "心脾两虚 典型病例的首选候选必须是可锁定的归脾汤，而不是仅症状重叠的不可锁方剂",
);
assert.ok(heartSpleenCandidates.find((item) => item.name === "归脾汤")?.matchedConcepts.includes("记忆认知"), "the retrieval trace must expose the governed concept responsible for recall");
assert.match(buildTcmFormulaIndicationContext(heartSpleenCase), /归脾汤[\s\S]*T1\/T3\/T4关联索引：经核验证候:心脾两虚/);
assert.doesNotMatch(buildTcmFormulaIndicationContext(heartSpleenCase), /关联索引：[^\n]*自动推荐/, "standard-term relations remain retrieval evidence rather than an automatic formula verdict");

// 主治原文倒排索引：概念表（39 条正则）覆盖不到的常见主诉必须仍能召回受控方剂。
// 这些病例在接入索引前全部返回「未命中受控经典方主治索引」＝零候选，医生一个方也拿不到。
for (const [complaint, expected] of [
  ["腰痛3个月，遇冷加重，腰膝酸软", "右归丸"],
  ["耳鸣2个月，夜间明显，头晕", "耳聋左慈丸"],
  ["双膝关节疼痛，遇寒加重，屈伸不利", "桂枝芍药知母汤"],
  ["双下肢水肿1个月，小便不利", "五苓散"],
]) {
  const recalled = retrieveTcmFormulaIndicationCandidates(formulaCase(complaint), 6);
  assert.ok(recalled.length > 0, `主治原文索引必须为「${complaint}」召回受控方剂，而不是零候选`);
  assert.ok(
    recalled.some((item) => item.name === expected),
    `「${complaint}」应召回 ${expected}，实际：${recalled.map((item) => item.name).join("、")}`,
  );
}
// 扩召回不得破坏极性：否定式主诉仍然一个方都不给。
assert.deepEqual(
  retrieveTcmFormulaIndicationCandidates(formulaCase("否认腰痛、耳鸣、水肿，二便调")),
  [],
  "negated findings must not be recalled through the indication-term index either",
);

// 口语召回提示（formula-recall-normalization.server 的输出）只参与候选召回：
// 口语主诉在受控主治语料里匹配不到术语，靠提示补齐；但提示绝不能变成患者事实。
const colloquial = formulaCase("睡不着觉，老忘事，心里发慌");
// 接入确定性证候假设层（L1a）之后，口语主诉**不再依赖模型**也能召回：症状词族先映射到
// 病位/病性轴，再按轴一致性走「证候→方」索引。这条断言从「口语必然零候选」改成
// 「口语必须能召回且方向正确」——前者曾是 recall 改写层存在的唯一理由，现在那层降级为增补：
// flash 调用失败（fail-open）时口语病例不再掉到零候选。
const colloquialWithoutHint = retrieveTcmFormulaIndicationCandidates(colloquial, 4);
assert.ok(colloquialWithoutHint.length > 0, "口语主诉必须能被确定性证候假设层召回，不得依赖模型改写");
assert.ok(
  colloquialWithoutHint.some((item) => item.name === "归脾汤"),
  `口语「睡不着觉、老忘事、心里发慌」应确定性召回归脾汤，实际：${colloquialWithoutHint.map((item) => item.name).join("、")}`,
);
const hinted = retrieveTcmFormulaIndicationCandidates(colloquial, 4, "失眠、健忘、心悸");
assert.ok(hinted.length > 0, "召回提示必须能把口语主诉带回受控候选");
assert.ok(hinted.some((item) => item.name === "归脾汤"), `失眠健忘心悸应召回归脾汤，实际：${hinted.map((item) => item.name).join("、")}`);
for (const item of hinted) {
  for (const fact of item.matchedPatientFacts || []) {
    assert.doesNotMatch(fact, /失眠|健忘|心悸/, "召回提示不得进入 matchedPatientFacts——它不是病历事实");
  }
}
// 提示不得凭空造出候选。
//
// 判据从「表外提示 ⇒ 恒空」改为「表外提示 ⇒ 不新增候选」(2026-08-04)。
// 原判据借「周身不适 + 表外提示」召回恒空来验证,但它同时依赖了一个**会过期**的前提:
// 主诉本身也召不回。现代医案索引接入后「周身不适」正是真实病历语言,理应能召回——
// 前提失效了,而被测的不变量没变。恒空断言测的是语料覆盖度,不是提示的凭空造词能力;
// 语料每扩一次它就假红一次,于是要么改测试要么退功能,两条路都错。
//
// 现判据直接对准原意:同一主诉下,加不加表外提示,候选集必须完全一致——提示词若能
// 无中生有,差集立刻非空。它不依赖任何语料覆盖前提,语料再扩也不会假红。
const oovBaseline = retrieveTcmFormulaIndicationCandidates(formulaCase("周身不适"), 4);
const oovHinted = retrieveTcmFormulaIndicationCandidates(formulaCase("周身不适"), 4, "泽维尔、克罗诺斯");
assert.deepEqual(
  oovHinted.map((item) => item.name),
  oovBaseline.map((item) => item.name),
  "受控语料外的提示词不得改变候选集（不得凭空造出、也不得挤掉原有候选）",
);
// 纯表外主诉 + 表外提示:两侧都无受控语料支撑,必须恒空。
assert.deepEqual(
  retrieveTcmFormulaIndicationCandidates(formulaCase("泽维尔克罗诺斯"), 4, "泽维尔、克罗诺斯"),
  [],
  "主诉与提示均为受控语料外术语时不得召回任何方剂（测试用词不得含任何真实中医术语子串）",
);

const postM03Reasoning = {
  overview: {
    tcmDiseaseName: "不寐", // 第四十七轮：正例须同时具备病种覆盖上下文。
    primarySyndrome: "思虑伤脾证",
    overallPathogenesis: "思虑伤脾",
    tcmDifferentials: [],
  },
  pathogenesis: {
    summary: "思虑伤脾，心神失养",
    locationDifferentiation: { items: ["心", "脾"], details: [] },
    natureDifferentiation: { items: ["气虚", "血虚"], rootDeficiency: "气虚", branchExcess: "无" },
    chain: [{ pathogenesis: "思虑伤脾", therapyDirection: "健脾养心" }],
  },
};
const postM03Candidates = retrieveTcmFormulaCandidatesForReasoning(postM03Reasoning, 8);
assert.ok(postM03Candidates.some((item) => item.name === "归脾汤"), "signed M03 syndrome/pathogenesis may drive the separate post-generation T8 retrieval phase");
assert.match(buildTcmFormulaReasoningContext(postM03Reasoning), /M03后方剂精确检索[\s\S]*归脾汤[\s\S]*经核验证候:思虑伤脾/);

const unrelatedFormula = [
  "<!-- DIAGNOSIS_JSON_START -->",
  JSON.stringify({ stage: "diagnose", overview: { recommendedFormulaDirection: "归脾汤加减", recommendedFormulaNames: ["归脾汤"], formulaSelectionMode: "single" } }),
  "<!-- DIAGNOSIS_JSON_END -->",
].join("\n");
const declassifiedFormula = enforceRetrievedM03FormulaSelection(unrelatedFormula, ["半夏泻心汤"]);
assert.match(declassifiedFormula, /按已锁定病机与治法辨证组方/);
assert.match(declassifiedFormula, /"recommendedFormulaNames": \[\]/);
const allowedFormula = enforceRetrievedM03FormulaSelection(unrelatedFormula, ["归脾汤"]);
assert.match(allowedFormula, /"recommendedFormulaNames": \[\]/, "pre-M03 symptom recall alone must never lock a named formula");
const postM03Formula = [
  "<!-- DIAGNOSIS_JSON_START -->",
  JSON.stringify({ stage: "diagnose", ...postM03Reasoning, overview: { ...postM03Reasoning.overview, recommendedFormulaDirection: "归脾汤加减", recommendedFormulaNames: ["归脾汤"], formulaSelectionMode: "single" } }),
  "<!-- DIAGNOSIS_JSON_END -->",
].join("\n");
assert.match(enforceRetrievedM03FormulaSelection(postM03Formula, []), /"recommendedFormulaNames":\s*\[\s*"归脾汤"/, "post-M03 governed retrieval can authorize a lock even when pre-M03 literal symptoms did not retrieve the classical wording");
const officialIdentity = unrelatedFormula.replaceAll("归脾汤", "龙胆泻肝汤");
const liverFireReasoning = {
  overview: {
    tcmDiseaseName: "不寐",
    primarySyndrome: "肝火扰心",
    overallPathogenesis: "肝火上扰心神",
    tcmDifferentials: [],
    recommendedFormulaDirection: "龙胆泻肝汤加减",
    recommendedFormulaNames: ["龙胆泻肝汤"],
    formulaSelectionMode: "single",
  },
  pathogenesis: {
    summary: "肝火上扰心神",
    locationDifferentiation: { items: ["肝", "心"], details: [] },
    natureDifferentiation: { items: ["火热"], rootDeficiency: "", branchExcess: "肝火" },
    chain: [{ nodeId: "P1", pathogenesis: "肝火上扰心神", therapyDirection: "清肝泻火，安神" }],
  },
  therapy: { overallPrinciple: "清肝泻火，安神", overallMethod: "清肝泻火，安神", subTherapies: [] },
};
const officialIdentityLocked = enforceRetrievedM03FormulaSelection([
  "<!-- DIAGNOSIS_JSON_START -->",
  JSON.stringify({ stage: "diagnose", ...liverFireReasoning }),
  "<!-- DIAGNOSIS_JSON_END -->",
].join("\n"), ["龙胆泻肝汤"]);
assert.match(officialIdentityLocked, /"recommendedFormulaNames":\s*\[\s*"龙胆泻肝汤"/, "official formula identity may lock independently of patient-level dose compilation and audit");
const liverFireCandidates = retrieveTcmFormulaCandidatesForReasoning(liverFireReasoning, 8);
assert.equal(liverFireCandidates[0]?.name, "龙胆泻肝汤");
assert.equal(liverFireCandidates[0]?.positiveSufficiency, true);
// 玉女煎（胃热阴虚）在这里是**阴性对照**：它不该获得正向充分性。
// 但它是否出现在前 8 名取决于目录规模——目录 1877→2699 后它被挤出候选，这不是缺陷。
// 断言因此只管「若出现则必须为 false」，真正的门禁由下一行的 namedFormulaPositiveSufficiencyIssue 承担。
const yunvjianCandidate = liverFireCandidates.find((item) => item.name === "玉女煎");
if (yunvjianCandidate) assert.equal(yunvjianCandidate.positiveSufficiency, false);
assert.match(namedFormulaPositiveSufficiencyIssue(liverFireReasoning, ["玉女煎"]) || "", /玉女煎/);
const weakLiverFireLock = enforceRetrievedM03FormulaSelection(
  officialIdentity.replaceAll("龙胆泻肝汤", "玉女煎"),
  ["玉女煎"],
);
assert.match(weakLiverFireLock, /"recommendedFormulaNames": \[\]/, "nature-only score=2 retrieval must not lock 玉女煎 for 肝火扰心");
const phlegmDampLungReasoning = {
  overview: { tcmDiseaseName: "咳嗽", primarySyndrome: "痰湿蕴肺", overallPathogenesis: "痰湿蕴肺，肺失宣降", tcmDifferentials: [] },
  pathogenesis: {
    summary: "痰湿蕴肺，肺失宣降",
    locationDifferentiation: { items: ["肺"], details: [] },
    natureDifferentiation: { items: ["痰湿"], rootDeficiency: "", branchExcess: "痰湿" },
    chain: [{ nodeId: "P1", pathogenesis: "痰湿蕴肺", therapyDirection: "燥湿化痰，宣肺止咳" }],
  },
  therapy: { overallPrinciple: "燥湿化痰，宣肺止咳", overallMethod: "燥湿化痰，宣肺止咳", subTherapies: [] },
};
const phlegmDampLungCandidates = retrieveTcmFormulaCandidatesForReasoning(phlegmDampLungReasoning, 8);
assert.equal(phlegmDampLungCandidates[0]?.name, "二陈汤");
assert.equal(phlegmDampLungCandidates[0]?.positiveSufficiency, true);
assert.ok(phlegmDampLungCandidates[0]?.score >= 10);
assert.equal(formulaCompilationReferences(["龙胆泻肝汤"]).length, 1);
assert.deepEqual(retrieveTcmFormulaCandidatesForReasoning({
  overview: { primarySyndrome: "无可映射证候", overallPathogenesis: "无可映射病机", tcmDifferentials: [] },
  pathogenesis: { summary: "无可映射", locationDifferentiation: { items: [], details: [] }, natureDifferentiation: { items: [], rootDeficiency: "", branchExcess: "" }, chain: [] },
}), [], "T8 retrieval must safely abstain when governed tags and clinical concepts do not match");
for (const formula of governedFormulaCatalog.entries) {
  const identity = formula.scope === "lineage" ? bookQualifiedFormulaName(formula.name, formula.source) : formula.name;
  assert.equal(
    executableFormulaCompilationReferences([identity]).length === 1,
    formula.doseCompilationEligible,
    `T8 dose-compilation flag must equal the M04 runtime gate: ${formula.name}`,
  );
}
// 历史记录（保留以说明取舍变更）：曾二次验真确认所引《北京市中药饮片调剂规程》只出现粳米
// 药名/应付规则、没有 6～30g 通用边界，白虎汤因此恢复 fail-closed。
// 2026-08-01 甲方决策改变了前提：系统**不再替医师定量**，改为标注核验级别 + 医师确定用量 +
// 灵犀审方复核。原判断成立的前提（系统声称自己知道剂量）已不存在，因此白虎汤转为可编译，
// 粳米在处方里以 unverified_dose 呈现。禁止倒退的那条不变量改由下方分级断言承担：
// 豁免不得使成分被当作「有药典边界」呈现。
assert.deepEqual(
  formulaNamesWithoutExecutableDoseCompilation(["白虎汤"]),
  [],
  "剂量豁免层启用后白虎汤可编译；粳米以待核验剂量呈现，用量由医师确定",
);
// 监管轴的边界从「整方作废」改为「扣除该味」：系统始终不为雄黄编制用量（处方权与专用处方
// 载体不是审方能替代的），但也不再因此让医生连其余四味都拿不到。雄黄退出可编译组成与 80%
// 基准线，进 manualDoseIngredientNames，由医师单独开具并经审方复核。
// 原口径的代价是实测出来的：天王补心丹因古方组成含朱砂被整方作废，病例锁到方仍 0 味。
assert.deepEqual(formulaNamesWithoutExecutableDoseCompilation(["古方蜡矾丸"]), []);
assert.deepEqual(formulaManualDoseIngredients("古方蜡矾丸"), ["雄黄"],
  "雄黄必须以「医师单独确定用量」身份可见，而不是被静默丢弃");
assert.ok(!formulaCompilationReferences(["古方蜡矾丸"])[0].ingredients.includes("雄黄"),
  "扣除味不得留在可编译组成里——留着模型会照写，随后被剂量门禁拒绝");
assert.ok(formulaCompilationReferences(["古方蜡矾丸"])[0].minimumPreservedIngredientCount <= 4,
  "80% 基准线必须按扣除后的组成计算，否则少一味就变成「组成不符」");
// 方义本身落在毒性味上的（安宫牛黄丸：牛黄/麝香/犀角/雄黄/朱砂），扣完不成方，仍整方阻断。
assert.deepEqual(formulaNamesWithoutExecutableDoseCompilation(["安宫牛黄丸"]), ["安宫牛黄丸"]);
assert.deepEqual(formulaNamesWithoutExecutableDoseCompilation(["归脾汤"]), []);

for (const [name, entry] of Object.entries(formulaCatalog.officialClassicFormulas)) {
  const resolved = resolveFormulaSources(name, herbs(...entry.ingredients));
  // 第四十六轮：教材（《方剂学》等）所引原书与国家目录所据之书不同、处方又覆盖了教材那本书的原方组成时，出处写教材的原书并注明目录所据
  //（一贯煎《续名医类案》，目录据《医方絜度》；textbookCitedOriginalSource）。目录条目仍是解析到的那一条。
  const official = String(entry.source).replace(/[。．.]+$/u, "");
  assert.ok(resolved[0]?.source === entry.source || String(resolved[0]?.source || "").endsWith(`（国家古代经典名方目录据${official}）`),
    `official classic must resolve against its own governed composition: ${name} (${resolved[0]?.source})`);
}

for (const phrase of [
  "建议优先采用归脾汤",
  "推荐方为归脾汤",
  "可考虑归脾汤",
  "拟归脾汤",
  "推荐以归脾汤加减为主",
]) {
  assert.deepEqual(identifyKnownFormulaNames(phrase), ["归脾汤"], `natural-language direction must resolve by catalog: ${phrase}`);
}
assert.deepEqual(identifyKnownFormulaNames("归脾汤合参苓白术散加减"), ["归脾汤", "参苓白术散"]);
assert.deepEqual(identifyKnownFormulaNames("归脾汤或酸枣仁汤酌选"), ["归脾汤", "酸枣仁汤"]);
assert.deepEqual(identifyKnownFormulaNames("自拟归脾安神方"), [], "self-devised labels must not inherit a classic identity by substring");
assert.deepEqual(identifyKnownFormulaNames("首选归脾汤加减，若疗效欠佳再自拟安神方"), ["归脾汤"], "a later self-devised fallback must not erase the governed first choice");
assert.deepEqual(identifyKnownFormulaNames("不建议使用归脾汤，改按病机辨证组方"), [], "a negated classic must not become the governed formula");
assert.deepEqual(identifyKnownFormulaNames("禁用四逆汤，建议急诊评估"), [], "a prohibited classic must not become the governed formula");
assert.deepEqual(identifyKnownFormulaNames("归脾汤仅作鉴别，建议使用酸枣仁汤"), ["酸枣仁汤"], "an identification-only formula must not override the positively recommended formula");
assert.deepEqual(identifyKnownFormulaNames("禁用归脾汤，改用酸枣仁汤"), ["酸枣仁汤"], "formula polarity must follow the positive branch after a switch");
for (const phrase of ["严禁使用归脾汤，改用酸枣仁汤", "不得使用归脾汤，改予酸枣仁汤", "不可采用归脾汤，首选酸枣仁汤", "禁忌使用归脾汤，建议采用酸枣仁汤"]) {
  assert.deepEqual(identifyKnownFormulaNames(phrase), ["酸枣仁汤"], `prohibited formula must never become a governed candidate: ${phrase}`);
}
for (const phrase of ["归脾汤为本例禁忌，改用酸枣仁汤", "归脾汤应避免使用，改用酸枣仁汤", "本例不予选用归脾汤，改用酸枣仁汤", "归脾汤不应继续使用，改用酸枣仁汤", "归脾汤属于禁忌方，改用酸枣仁汤"]) {
  assert.deepEqual(identifyKnownFormulaNames(phrase), ["酸枣仁汤"], `postposed prohibition must control formula polarity: ${phrase}`);
}
for (const phrase of ["归脾汤在本例为禁忌，改用酸枣仁汤", "归脾汤对该患者属于禁忌，改用酸枣仁汤", "归脾汤存在使用禁忌，改用酸枣仁汤", "归脾汤当前不予使用，改用酸枣仁汤", "归脾汤暂停使用，改用酸枣仁汤", "归脾汤，本例禁用；改用酸枣仁汤"]) {
  assert.deepEqual(identifyKnownFormulaNames(phrase), ["酸枣仁汤"], `contextual postposed prohibition must control polarity: ${phrase}`);
}
for (const phrase of ["补汤药调理", "采用膏药外敷", "红油样分泌物", "考虑食疗炒面"]) {
  assert.deepEqual(identifyKnownFormulaNames(phrase), [], `short common-noun catalog entry must not become a formula identity: ${phrase}`);
}
// 白散（桔梗、贝母、巴豆，《绛雪园古方选注》）已入 verified 治理目录并可追溯出处——身份识别应命中；
// 巴豆属高危药由 M04 安全层另行处置，与方名身份治理是两件事。
assert.deepEqual(identifyKnownFormulaNames("白散"), ["白散"], "a governed two-character formula name must resolve to its verified identity");
const guipiCompilation = formulaCompilationReferences(["归脾汤"]);
assert.equal(guipiCompilation.length, 1, "a governed M03 formula must provide one deterministic M04 compilation anchor");
assert.equal(guipiCompilation[0].formulaName, "归脾汤");
assert.match(guipiCompilation[0].source, /济生/);
assert.ok(["人参", "黄芪", "白术", "茯苓"].every((name) => guipiCompilation[0].ingredients.includes(name)), "归脾汤 compilation anchor must preserve its canonical core tonic composition");
// 基准已修订为《校注妇人良方》通行十味（薛己补当归、远志；初出《济生》八味见血统 verification）。
// 依据：治理条目自身 indications 第 4 句即十味方解（“茯神远志枣仁龙眼补心，当归养血”），而旧
// ingredients 只收八味初方，模型按教材写十味即组成漂移 declassify——实测 flash 三例锁定命名方
// 全部降级自拟。80% 保留阈值随之 10×0.8=8。
assert.ok(["当归", "远志"].every((name) => guipiCompilation[0].ingredients.includes(name)), "归脾汤 compilation anchor must carry the canonical ten-herb 校注妇人良方 composition (当归/远志)");
assert.equal(guipiCompilation[0].minimumPreservedIngredientCount, 8, "归脾汤 compilation anchor must expose the same 80% preservation threshold enforced after generation");
assert.ok(guipiCompilation[0].requiredIngredients.includes("白术"), "归脾汤 compilation anchor must expose its identity anchor to the model repair contract");
const xiaoyaoCompilation = formulaCompilationReferences(["逍遥散"]);
assert.equal(xiaoyaoCompilation.length, 1, "a governed 逍遥散 must resolve to one controlled 局方 baseline");
assert.match(xiaoyaoCompilation[0].source, /局方.*卷九/);
assert.ok(["柴胡", "白芍", "当归", "白术"].every((name) => xiaoyaoCompilation[0].ingredients.includes(name)));
assert.deepEqual(formulaCompilationReferences(["不存在方"]), [], "unknown names must never acquire a fabricated compilation anchor");
const siwuCompilation = formulaCompilationReferences(["四物汤"]);
assert.equal(siwuCompilation.length, 1, "SZJG/T 38.2-2011 must replace first-row workbook guessing with one governed 四物汤 baseline");
assert.equal(siwuCompilation[0].origin, "local_formula_catalog");
assert.ok(["熟地黄", "酒当归", "白芍", "川芎"].every((name) => siwuCompilation[0].ingredients.includes(name)));
const dangguiLiuhuangCompilation = executableFormulaCompilationReferences(["当归六黄汤"]);
assert.equal(dangguiLiuhuangCompilation.length, 1, "当归六黄汤 must be executable after historical relative-dose text is removed from the herb identity");
assert.ok(dangguiLiuhuangCompilation[0].ingredients.includes("黄芪"));
assert.ok(!dangguiLiuhuangCompilation[0].ingredients.some((name) => /加一倍|如鸡子大/.test(name)));
const canonicalGancao = identifyKnownFormulaNames("甘草汤");
assert.deepEqual(canonicalGancao, ["甘草汤"]);
assert.deepEqual(identifyKnownFormulaNames(canonicalGancao[0]), canonicalGancao, "formula canonicalization must be idempotent");

const referencedDiagnose = applyDeterministicFormulaReferences([
  "<!-- DIAGNOSIS_JSON_START -->",
  JSON.stringify({
    schemaVersion: "tcm-cdss-reasoning-v2",
    stage: "diagnose",
    overview: { tcmDiseaseName: "不寐", recommendedFormulaDirection: "归脾汤或酸枣仁汤酌选", recommendedFormulaNames: ["伪造方"], formulaSelectionMode: "combined" },
  }),
  "<!-- DIAGNOSIS_JSON_END -->",
].join("\n"));
const referencedDiagnoseJson = JSON.parse(referencedDiagnose.split("<!-- DIAGNOSIS_JSON_START -->")[1].split("<!-- DIAGNOSIS_JSON_END -->")[0]);
assert.deepEqual(referencedDiagnoseJson.overview.recommendedFormulaNames, ["归脾汤", "酸枣仁汤"]);
assert.equal(referencedDiagnoseJson.overview.formulaSelectionMode, "alternatives");

const governedStandardDirection = applyDeterministicFormulaReferences([
  "<!-- DIAGNOSIS_JSON_START -->",
  JSON.stringify({ schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose", overview: { tcmDiseaseName: "虚劳", recommendedFormulaDirection: "四物汤加减" } }),
  "<!-- DIAGNOSIS_JSON_END -->",
].join("\n"));
const governedStandardDirectionJson = JSON.parse(governedStandardDirection.split("<!-- DIAGNOSIS_JSON_START -->")[1].split("<!-- DIAGNOSIS_JSON_END -->")[0]);
assert.deepEqual(governedStandardDirectionJson.overview.recommendedFormulaNames, ["四物汤"]);
assert.equal(governedStandardDirectionJson.overview.formulaSelectionMode, "single");
assert.equal(governedStandardDirectionJson.overview.recommendedFormulaDirection, "四物汤加减");

const combinedWithUnrelatedOr = applyDeterministicFormulaReferences([
  "<!-- DIAGNOSIS_JSON_START -->",
  JSON.stringify({ schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose", overview: { tcmDiseaseName: "不寐", recommendedFormulaDirection: "归脾汤合酸枣仁汤加减，或根据症状调整剂量" } }),
  "<!-- DIAGNOSIS_JSON_END -->",
].join("\n"));
const combinedWithUnrelatedOrJson = JSON.parse(combinedWithUnrelatedOr.split("<!-- DIAGNOSIS_JSON_START -->")[1].split("<!-- DIAGNOSIS_JSON_END -->")[0]);
assert.equal(combinedWithUnrelatedOrJson.overview.formulaSelectionMode, "combined");

const trailingAlternative = applyDeterministicFormulaReferences([
  "<!-- DIAGNOSIS_JSON_START -->",
  JSON.stringify({ schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose", overview: { tcmDiseaseName: "不寐", recommendedFormulaDirection: "归脾汤与酸枣仁汤酌情选用" } }),
  "<!-- DIAGNOSIS_JSON_END -->",
].join("\n"));
const trailingAlternativeJson = JSON.parse(trailingAlternative.split("<!-- DIAGNOSIS_JSON_START -->")[1].split("<!-- DIAGNOSIS_JSON_END -->")[0]);
assert.equal(trailingAlternativeJson.overview.formulaSelectionMode, "alternatives");

const referencedPrescribe = applyDeterministicFormulaReferences([
  "<!-- DIAGNOSIS_JSON_START -->",
  JSON.stringify({
    schemaVersion: "tcm-cdss-reasoning-v2",
    stage: "prescribe",
    overview: { tcmDiseaseName: "不寐" },
    formula: { candidates: [{ name: "建议采用归脾汤加减", formulaNames: ["伪造方"] }] },
  }),
  "<!-- DIAGNOSIS_JSON_END -->",
].join("\n"));
const referencedPrescribeJson = JSON.parse(referencedPrescribe.split("<!-- DIAGNOSIS_JSON_START -->")[1].split("<!-- DIAGNOSIS_JSON_END -->")[0]);
assert.deepEqual(referencedPrescribeJson.formula.candidates[0].formulaNames, ["归脾汤"]);

const official = resolveFormulaSources(
  "旋覆代赭汤",
  herbs("旋覆花", "人参", "代赭石", "甘草", "半夏", "生姜", "大枣"),
);
assert.equal(official.length, 1);
assert.equal(official[0].source, "《伤寒论》");
assert.equal(official[0].origin, "official_classic_catalog");

assert.deepEqual(
  resolveFormulaSources("旋覆代赭汤", herbs("黄芪", "白术", "茯苓", "甘草")),
  [],
  "same-name, wrong-composition formula must not receive a classic source",
);
const modernGuipi = resolveFormulaSources(
  "归脾汤加减",
  herbs("人参", "黄芪", "白术", "龙眼肉", "酸枣仁", "茯苓", "木香", "甘草", "山药", "白扁豆"),
);
assert.equal(modernGuipi[0]?.formulaName, "归脾汤", "modern 黄芪 spelling plus a clinically explicit modification must retain the governed 归脾汤 identity");
assert.match(modernGuipi[0]?.source || "", /济生/);
const inferredModernGuipi = resolveFormulaSources(
  "归脾汤",
  herbs("白术", "茯苓", "黄芪", "龙眼肉", "酸枣仁", "人参", "木香", "甘草", "生姜", "大枣"),
);
assert.equal(inferredModernGuipi[0]?.formulaName, "归脾汤", "composition-preserving additions must infer a modified formula even when the model omits 加减 in the label");
const fushenModifiedGuipi = resolveFormulaSources(
  "归脾汤加减",
  herbs("人参", "白术", "黄耆", "龙眼肉", "酸枣仁", "茯神", "木香", "甘草", "山药", "夜交藤"),
);
assert.equal(fushenModifiedGuipi[0]?.formulaName, "归脾汤", "a clearly labeled 归脾汤 modification may retain provenance when the remaining governed identity floor and anchors are present");
assert.equal(fushenModifiedGuipi[0]?.exactComposition, false, "茯神 must never be treated as an exact 茯苓 composition match");
assert.deepEqual(
  resolveFormulaSources("自拟安神方", herbs("酸枣仁", "茯神", "夜交藤", "远志")),
  [],
  "explicit self-devised formulas must never be attributed by name",
);
const verifiedSuanzaoren = resolveFormulaSources(
  "酸枣仁汤加减",
  herbs("酸枣仁", "川芎", "知母", "茯苓", "甘草", "夜交藤", "合欢皮"),
);
assert.equal(verifiedSuanzaoren[0]?.source, "《金匮要略》");
assert.equal(verifiedSuanzaoren[0]?.origin, "verified_reference_catalog");
const modifiedSuanzaoren = resolveFormulaSources(
  "酸枣仁汤加减",
  herbs("酸枣仁", "川芎", "知母", "甘草", "夜交藤", "合欢皮", "白芍", "当归"),
);
assert.equal(modifiedSuanzaoren[0]?.source, "《金匮要略》", "a verified modified formula may omit one base herb while retaining at least 80% of its core");
const annotatedSuanzaoren = resolveFormulaSources(
  "酸枣仁汤加减（《金匮要略》）",
  herbs("酸枣仁", "川芎", "知母", "甘草", "夜交藤", "合欢皮"),
);
assert.equal(annotatedSuanzaoren[0]?.source, "《金匮要略》", "a model-added source annotation must not contaminate formula-name matching");
assert.deepEqual(
  resolveFormulaSources("酸枣仁汤", herbs("酸枣仁", "知母", "川芎", "甘草", "夜交藤")),
  [],
  "an unmodified classic formula name must not inherit the source when any core herb is missing",
);
assert.deepEqual(
  resolveFormulaSources("酸枣仁汤加减", herbs("酸枣仁", "知母", "甘草", "夜交藤", "合欢皮", "白芍", "当归", "远志")),
  [],
  "a named modified formula missing more than 20% of its verified core must not inherit the classic source",
);
const sameNameVariant = resolveFormulaSources(
  "酸枣仁汤",
  herbs("酸枣仁", "人参", "石膏", "赤茯苓", "知母", "甘草"),
);
assert.equal(sameNameVariant[0]?.source, "《圣济总录》卷三十二。");
assert.equal(sameNameVariant[0]?.origin, "local_formula_catalog");
assert.notEqual(sameNameVariant[0]?.source, "《金匮要略》", "a verified common formula must not overwrite a better same-name variant");
const verifiedXiangsha = resolveFormulaSources(
  "香砂六君子汤加减",
  herbs("人参", "白术", "茯苓", "炙甘草", "陈皮", "半夏", "砂仁", "木香", "生姜"),
);
assert.equal(verifiedXiangsha[0]?.source, "《古今名医方论》卷一引柯韵伯方。");
assert.equal(verifiedXiangsha[0]?.origin, "local_formula_catalog", "unsupported supplemental URL must not be promoted as a verified reference");
assert.deepEqual(
  resolveFormulaSources("香砂六君子汤加减", herbs("人参", "白术", "茯苓", "炙甘草", "陈皮")),
  [],
  "a partial formula missing 半夏、砂仁、木香 must not inherit the verified classic source",
);
const xiangshaKouchi = resolveFormulaSources(
  "香砂六君子汤",
  herbs("人参", "白术", "茯苓", "半夏", "陈皮", "藿香", "甘草", "宿砂仁"),
);
assert.equal(xiangshaKouchi[0]?.source, "《口齿类要》。", "an exact same-name local variant must outrank a less similar verified supplement");
const xiangshaMingyi = resolveFormulaSources(
  "香砂六君子汤",
  herbs("人参", "白术", "茯苓", "甘草", "陈皮", "半夏", "香附", "藿香", "砂仁"),
);
assert.equal(xiangshaMingyi[0]?.source, "《明医杂著》卷六。", "all same-name variants must participate in one global ranking");

const combined = resolveFormulaSources(
  "旋覆代赭汤合温胆汤加减",
  herbs("旋覆花", "人参", "代赭石", "甘草", "半夏", "生姜", "大枣", "竹茹", "枳实", "陈皮", "茯苓"),
);
assert.equal(combined.length, 2, "a combined formula must verify every named base formula");
assert.deepEqual(combined.map((item) => item.source), ["《伤寒论》", "《三因》卷九。"], "combined-formula provenance follows the closest composition, not catalog prestige alone");

// 同名方的署名：受治理目录里这首方自己也是候选，组成同样贴近时由它署名（2026-10-13 全面回归）。
// 改前实测：处方与受治理组成逐味相同，出处却是名录里的后世转载——263 个候选里 20 个。
for (const [name, herbList, expected, before] of [
  ["补中益气汤加减", ["黄芪", "白术", "防风", "人参", "当归", "陈皮", "升麻", "柴胡", "炙甘草"], "《内外伤辨惑论》", "《幼科金针》卷下。"],
  ["八珍汤加减", ["人参", "白术", "茯苓", "熟地黄", "当归", "白芍", "川芎", "炙甘草"], "《瑞竹堂经验方》", "《元戎》。"],
  ["逍遥散加减", ["柴胡", "白芍", "当归", "白术", "茯苓", "香附", "甘草"], "《太平惠民和剂局方》卷九", "《局方》卷九。"],
  ["五苓散加味", ["附子", "茯苓", "白术", "猪苓", "桂枝", "泽泻", "大腹皮", "生姜", "炙甘草"], "《伤寒论》", "《履霜集》。"],
]) {
  const resolved = resolveFormulaSources(name, herbs(...herbList));
  assert.equal(resolved[0]?.source, expected, `${name} 的出处应是受治理目录里的原书（改前：${before}）`);
}
// 反证：「最贴近的组成优先」没有被改掉——上面的温胆汤带茯苓仍归《三因》卷九，不因为受治理条目是《备急千金要方》就改署它；
// 国家经典名方目录条目在并列时仍排最前（见上文 升降散《伤寒瘟疫条辨》）。
assert.ok(
  combined.every((item) =>
    item.verificationStatus === "verified_individually" &&
    item.matchedIngredientCount >= item.minimumPreservedIngredientCount &&
    item.matchedRequiredIngredientCount === item.requiredIngredientCount),
  "every combined-formula source row must expose its own passed composition floor and required anchors",
);
const fullyVerifiedComponents = verifyFormulaCompilationComponents(
  ["旋覆代赭汤", "温胆汤"],
  herbs("旋覆花", "人参", "代赭石", "甘草", "半夏", "生姜", "大枣", "竹茹", "枳实", "陈皮", "茯苓"),
  true,
  true,
);
assert.deepEqual(
  fullyVerifiedComponents.map((item) => item.verified),
  [true, true],
  "combined-formula verification must produce one independent verdict for each governed base",
);
const xuanfuOnlyComponents = verifyFormulaCompilationComponents(
  ["旋覆代赭汤", "温胆汤"],
  herbs(...formulaCompilationReferences(["旋覆代赭汤"])[0].ingredients),
  true,
  true,
);
assert.equal(xuanfuOnlyComponents[0]?.verified, true, "the first base may pass its own governed identity");
assert.equal(xuanfuOnlyComponents[1]?.verified, false, "the second base must still fail independently when its own composition is absent");
assert.deepEqual(
  resolveFormulaSources(
    "旋覆代赭汤合温胆汤",
    herbs("旋覆花", "人参", "代赭石", "甘草", "半夏", "生姜", "竹茹", "陈皮", "茯苓"),
  ),
  [],
  "an unmodified combined formula must contain every base ingredient and no unexplained additions",
);
assert.deepEqual(
  resolveFormulaSources("旋覆代赭汤合温胆汤加减", herbs("旋覆花", "人参", "代赭石", "甘草")),
  [],
  "a partially matched combined formula must not be presented as verified",
);
assert.deepEqual(
  resolveFormulaSources("六半汤", herbs("芍药", "白芍药")),
  [],
  "two candidate aliases must not consume the same canonical ingredient twice",
);
assert.deepEqual(
  resolveFormulaSources("麻黄汤合不存在方", herbs("麻黄", "桂枝", "甘草", "杏仁")),
  [],
  "an unknown combined-formula segment must reject the whole provenance claim",
);
assert.deepEqual(
  resolveFormulaSources("麻黄汤", herbs("黄", "桂", "草", "杏")),
  [],
  "single-character substrings must not impersonate canonical herb names",
);
assert.deepEqual(
  resolveFormulaSources("清胃散", herbs("当归", "黄连", "熟地黄", "牡丹皮", "升麻")),
  [],
  "生地黄换为熟地黄属于药味变更，不能继承未标加减的经典出处",
);
assert.deepEqual(
  resolveFormulaSources("真武汤加减", herbs("茯苓", "芍药", "生姜", "白术")),
  [],
  "经典加减方缺少安全核心药附子时不得继承出处",
);
assert.deepEqual(
  resolveFormulaSources("半夏泻心汤加减", herbs("黄芩", "干姜", "人参", "甘草", "黄连", "大枣")),
  [],
  "经典加减方缺少方名核心药半夏时不得继承出处",
);
const lily = resolveFormulaSources("百合地黄汤", herbs("百合", "生地黄汁"));
assert.equal(lily[0]?.source, "《金匮要略》");
assert.deepEqual(
  resolveFormulaSources("百合地黄汤", herbs("生地黄汁")),
  [],
  "a formula missing 百合 must not match after quantity parsing",
);
const lilyCombined = resolveFormulaSources(
  "百合地黄汤合桃核承气汤",
  herbs("百合", "生地黄汁", "桃仁", "大黄", "桂枝", "甘草", "芒硝"),
);
assert.equal(lilyCombined.length, 2, "formula names containing 合 must survive combined-formula tokenization");
const juyuan = resolveFormulaSources("举元煎", herbs("人参", "黄芪", "炙甘草", "升麻", "白术"));
assert.equal(juyuan[0]?.source, "《景岳全书》", "wrapped herb names and quantity ranges must not corrupt official classics");

function reasoning(candidate) {
  // 第四十七轮：这些组成/出处合成夹具补齐各自的适应病种，仍逐条检验旧身份断言。
  const fixtureDisease = [
    ["旋覆代赭汤", "呕吐"], ["清骨散", "内伤发热"], ["清胃散", "牙痛"], ["甘草汤", "咽痛"],
  ].find(([name]) => candidate.name.startsWith(name))?.[1] || "不寐";
  return {
    schemaVersion: "tcm-cdss-reasoning-v2",
    stage: "prescribe",
    overview: { tcmDiseaseName: fixtureDisease },
    formula: { candidates: [candidate], patentAndWestern: null, modifications: [] },
  };
}

function candidate(name, names) {
  return {
    name,
    positioning: "首选",
    formulaSource: { evidenceLevel: "insufficient", source: "内部证据缺口", confidence: "低" },
    therapyMatch: "测试",
    applicable: "测试",
    notApplicable: "测试",
    herbs: names.map((name) => ({
      name, processing: null, dose: "6g", role: "佐", prescriptionRole: "测试",
      targetPathogenesis: "测试", function: "测试",
      evidence: { evidenceLevel: "insufficient", source: "内部证据缺口", confidence: "低" },
    })),
    formulaAnalysis: "测试",
    decoction: { doseCount: "3剂", method: "水煎服", course: "3日", followUpNode: "3日复诊" },
  };
}

function render(value) {
  return [
    `### 候选处方1：${value.formula.candidates[0].name}`,
    "**方剂出处或依据**：证据不足/待检索",
    "<!-- DIAGNOSIS_JSON_START -->",
    JSON.stringify(value),
    "<!-- DIAGNOSIS_JSON_END -->",
  ].join("\n");
}

function parsedReasoning(content) {
  return JSON.parse(content.split("<!-- DIAGNOSIS_JSON_START -->")[1].split("<!-- DIAGNOSIS_JSON_END -->")[0]);
}

const enrichedOfficial = enrichPrescriptionProvenance(render(reasoning(candidate(
  "旋覆代赭汤加减",
  ["旋覆花", "人参", "代赭石", "甘草", "半夏", "生姜", "大枣"],
))));
assert.match(enrichedOfficial, /\*\*参考基础方及出处\*\*[：:]旋覆代赭汤：《伤寒论》/);
assert.doesNotMatch(enrichedOfficial, /证据不足|待检索/);
const officialJson = JSON.parse(enrichedOfficial.split("<!-- DIAGNOSIS_JSON_START -->")[1].split("<!-- DIAGNOSIS_JSON_END -->")[0]);
assert.equal(officialJson.formula.candidates[0].constructionType, "single_base");
assert.equal(officialJson.formula.candidates[0].formulaSource.confidence, "中");
assert.equal(officialJson.formula.candidates[0].baseFormulas[0].matchedIngredientCount, 7);
assert.equal(officialJson.formula.candidates[0].baseFormulas[0].totalIngredientCount, 7);

const inferredModifiedGuipi = enrichPrescriptionProvenance(render(reasoning(candidate(
  "归脾汤",
  ["白术", "茯苓", "黄芪", "龙眼肉", "酸枣仁", "人参", "木香", "甘草", "生姜", "大枣"],
))));
const inferredModifiedGuipiJson = JSON.parse(inferredModifiedGuipi.split("<!-- DIAGNOSIS_JSON_START -->")[1].split("<!-- DIAGNOSIS_JSON_END -->")[0]);
assert.equal(inferredModifiedGuipiJson.formula.candidates[0].name, "归脾汤加减", "server display must expose composition-inferred modification instead of calling a changed formula canonical");
assert.equal(inferredModifiedGuipiJson.formula.candidates[0].modificationStatus, "modified");
assert.deepEqual(inferredModifiedGuipiJson.formula.candidates[0].formulaNames, ["归脾汤"]);
const guipiPrior = { schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose", overview: { recommendedFormulaNames: ["归脾汤"], formulaSelectionMode: "single" } };
assert.equal(formulaCompilationContractIssue(inferredModifiedGuipiJson, guipiPrior), undefined, "the final formula must match the exact governed compilation baseline");
// 2026-10-12 线上：旋覆代赭汤加减 7/7 核验通过，因 M03 备选里有小半夏汤（法半夏、生姜——本就是
// 旋覆代赭汤组成的子集）3 次判 composition_drift、剥成自拟方。子集备选不算改换方剂；
// 真正凑成另一张未选方（加丁香、柿蒂凑成丁香柿蒂汤）仍判漂移。
{
  const altPrior = (names) => ({ schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose",
    overview: { primarySyndrome: "胃虚痰阻证", recommendedFormulaNames: names, formulaSelectionMode: "alternatives" },
    pathogenesis: { chain: [{ nodeId: "P1", patientFact: "嗳气频作", syndromeEvidence: "嗳气", pathogenesis: "胃虚痰阻", therapyDirection: "降逆化痰" }] },
    therapy: { overallPrinciple: "降逆化痰", overallMethod: "降逆化痰，益气和胃" } });
  const xfdz = (extra) => ({ schemaVersion: "tcm-cdss-reasoning-v2", stage: "prescribe",
    formula: { candidates: [{ name: "旋覆代赭汤加减", formulaNames: ["旋覆代赭汤"],
      herbs: ["旋覆花", "代赭石", "人参", "生姜", "法半夏", "炙甘草", "大枣", ...extra]
        .map((name) => ({ name, dose: "10g", role: "臣", targetKind: "pathogenesis_node", targetRef: "P1", prescriptionRole: "降逆化痰" })) }] } });
  assert.equal(formulaCompilationContractIssue(xfdz(["陈皮"]), altPrior(["旋覆代赭汤", "小半夏汤"])), undefined,
    "备选小半夏汤是已选旋覆代赭汤组成的子集：候选完整包含它不是改换方剂");
  assert.equal(formulaCompilationContractIssue(xfdz(["丁香", "柿蒂"]), altPrior(["旋覆代赭汤", "丁香柿蒂汤"])), "formula_compilation_composition_drift",
    "阴性对照：加味凑成另一张未被覆盖的备选方仍判漂移");
}
const preparedGuipi = resolveFormulaSources("归脾汤加减", [
  ...["白术", "当归", "茯苓", "黄芪", "龙眼肉", "人参", "木香", "远志"].map((name) => ({ name })),
  { name: "酸枣仁", processing: "捣碎" },
  { name: "甘草", processing: "炙" },
]);
assert.match(preparedGuipi[0]?.source || "", /校注妇人良方/, "physical preparation such as crushing must not change the herb identity used for formula provenance");
assert.equal(preparedGuipi[0]?.matchedIngredientCount, 10, "a separately recorded processed candidate may inherit an unprocessed base-formula identity");
// 血统兼容：目录仍独立收载《济生》卷四八味初方，按初方书写的候选照旧获得身份，不因通行十味
// 基准入库而失去出处——两个变体各自成立，模型写哪一版都不会被判组成漂移。
const jishengGuipi = resolveFormulaSources("归脾汤", ["白术", "茯苓", "黄芪", "龙眼肉", "酸枣仁", "人参", "木香", "甘草"].map((name) => ({ name })));
assert.match(jishengGuipi[0]?.source || "", /济生/, "《济生》卷四八味初方必须保留可追溯身份");
const processedSuanzaoren = resolveFormulaSources("酸枣仁汤", [
  { name: "酸枣仁", processing: "炒" },
  ...["知母", "茯苓", "川芎", "甘草"].map((name) => ({ name })),
]);
assert.match(processedSuanzaoren[0]?.source || "", /金匮要略/, "炒酸枣仁 keeps its dispensing identity while matching the source formula's 酸枣仁 base identity");
const declassifiedGuipi = structuredClone(inferredModifiedGuipiJson);
declassifiedGuipi.formula.candidates[0] = {
  ...declassifiedGuipi.formula.candidates[0],
  name: "本例辨证组方",
  formulaNames: [],
  constructionType: "self_devised",
  baseFormulas: [],
  formulaSource: {
    evidenceLevel: "model_inference",
    source: "本例证候、病机、治法与药味功效的结构化匹配（模型推断，需医生复核）",
    confidence: "中",
  },
};
assert.equal(formulaCompilationContractIssue(declassifiedGuipi, guipiPrior), undefined, "a composition that cannot inherit the M03 classic identity must remain usable after transparent self-devised declassification");
// 本 fixture 的组成与上一行 inferredModifiedGuipiJson 完全相同，而那一行断言它**满足**归脾汤
// 基准（8/10 ≥ 最低保留 8，另加生姜大枣）。同一份达标组成仅因标签降级就在 provider 阶段被驳回，
// 会与修复提示的「路径二：放弃方名身份」直接冲突，模型无论走哪条路径都被拒（实测麻黄汤 fixpoint
// 整方 0 味）。因此达标组成放行；「靠改名自拟绕过组成核验」的防护由文件末尾组成不达标的用例
// （1/4 无关组成、3/4 低于保留数）继续承担，锚点药与最低保留数门槛一条未减。
assert.equal(
  formulaCompilationContractIssue(declassifiedGuipi, guipiPrior, false, false),
  undefined,
  "a declassified label over a composition that verifiably matches the governed baseline must stay usable",
);
const falselyNamedDeclassifiedGuipi = structuredClone(declassifiedGuipi);
falselyNamedDeclassifiedGuipi.formula.candidates[0].name = "归脾汤加减";
assert.match(formulaCompilationContractIssue(falselyNamedDeclassifiedGuipi, guipiPrior) || "", /formula_reference_selection_drift/, "a declassified composition must never retain a classic name or source");
assert.deepEqual(formulaCompilationReferences(["龙齿安神丹"]), [], "a historical-workbook-only formula cannot bypass the T8 lock-eligibility authority");
const qingguReference = formulaCompilationReferences(["清骨散"])[0];
assert.ok(qingguReference && qingguReference.ingredients.length === 8 && qingguReference.minimumPreservedIngredientCount === 7, "T8 governed formula fixture must expose an 8-herb baseline with a 7-herb identity floor");
const qingguPrior = { schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose", overview: { recommendedFormulaNames: ["清骨散"], formulaSelectionMode: "single" } };
const compiledQinggu = (names) => parsedReasoning(enrichPrescriptionProvenance(render(reasoning(candidate("清骨散加减", names)))));
const assertSafelyDeclassified = (result, prior, message) => {
  const declassified = result.formula.candidates[0];
  assert.equal(declassified.name, "本例辨证组方", `${message}: display name`);
  assert.deepEqual(declassified.formulaNames, [], `${message}: classic identity`);
  assert.equal(declassified.formulaSource.evidenceLevel, "model_inference", `${message}: source level`);
  assert.equal(formulaCompilationContractIssue(result, prior), undefined, `${message}: usable candidate`);
};
const removableQingguIngredient = qingguReference.ingredients.find((name) => !qingguReference.requiredIngredients.includes(name));
assert.ok(removableQingguIngredient, "T8 formula fixture must have a non-anchor ingredient for the 80% acceptance boundary");
const qingguAt80 = compiledQinggu(qingguReference.ingredients.filter((name) => name !== removableQingguIngredient));
assert.equal(formulaCompilationContractIssue(qingguAt80, qingguPrior), undefined, "a modified T8 formula at or above the 80% floor with every anchor must retain its governed identity");
const qingguWithReasonableAdditions = compiledQinggu([
  ...qingguReference.ingredients.filter((name) => name !== removableQingguIngredient),
  "当归", "白术", "茯苓",
]);
assert.equal(formulaCompilationContractIssue(qingguWithReasonableAdditions, qingguPrior), undefined, "retrieval ranking must not reject a single governed formula that satisfies the authoritative 80% floor, anchors, and addition precision boundary");
const qingguBelow80 = compiledQinggu(qingguReference.ingredients.slice(0, 6));
assertSafelyDeclassified(qingguBelow80, qingguPrior, "a 75% T8-formula match must not inherit the governed name or source");
const qingguWithoutAnchor = compiledQinggu(qingguReference.ingredients.filter((name) => !qingguReference.requiredIngredients.includes(name)));
assertSafelyDeclassified(qingguWithoutAnchor, qingguPrior, "a formula missing a T8 identity anchor must be declassified even when its overall overlap is otherwise high");
const xuanfuReference = formulaCompilationReferences(["旋覆代赭汤"])[0];
assert.ok(xuanfuReference.requiredIngredients.includes("代赭石"), "raw-name anchor detection must preserve 代赭 as canonical 代赭石 in 旋覆代赭汤");
const xuanfuPrior = { schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose", overview: { recommendedFormulaNames: ["旋覆代赭汤"], formulaSelectionMode: "single" } };
const partialCombinedCandidate = candidate("旋覆代赭汤合温胆汤加减", xuanfuReference.ingredients);
partialCombinedCandidate.formulaNames = ["旋覆代赭汤", "温胆汤"];
partialCombinedCandidate.constructionType = "combined";
const partialCombinedReasoning = reasoning(partialCombinedCandidate);
const combinedPrior = {
  schemaVersion: "tcm-cdss-reasoning-v2",
  stage: "diagnose",
  overview: { recommendedFormulaNames: ["旋覆代赭汤", "温胆汤"], formulaSelectionMode: "combined" },
};
assert.equal(
  formulaCompilationContractIssue(partialCombinedReasoning, combinedPrior),
  "formula_component_1_unverified",
  "a passing first base must not cause the second missing base to inherit verified status",
);
const xuanfuWithoutAnchor = parsedReasoning(enrichPrescriptionProvenance(render(reasoning(candidate(
  "旋覆代赭汤加减",
  xuanfuReference.ingredients.filter((name) => name !== "代赭石"),
)))));
assertSafelyDeclassified(xuanfuWithoutAnchor, xuanfuPrior, "deleting canonical 代赭石 must remove the classic identity");
for (const formulaName of ["代赭扶脾汤", "加减代赭旋覆花汤", "增减旋覆代赭汤"]) {
  assert.deepEqual(formulaCompilationReferences([formulaName]), [], `${formulaName} is historical-workbook-only and cannot acquire a compilation baseline outside T8`);
}
for (const [formulaName, expectedCanonicalAnchor] of [["三味黄耆丸", "黄芪"], ["加味茯神散", "茯神"]]) {
  assert.deepEqual(formulaCompilationReferences([formulaName]), [], `${formulaName}/${expectedCanonicalAnchor} cannot use an alias-correct historical row without T8 governance`);
}
const qingweiReference = formulaCompilationReferences(["清胃散"])[0];
assert.ok(qingweiReference.ingredients.includes("当归身") && !qingweiReference.ingredients.includes("当归"), "formula provenance must preserve medicinal-part identity for 当归身");
const qingweiPrior = { schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose", overview: { recommendedFormulaNames: ["清胃散"], formulaSelectionMode: "single" } };
const qingweiWholeDanggui = parsedReasoning(enrichPrescriptionProvenance(render(reasoning(candidate(
  "清胃散加减",
  qingweiReference.ingredients.map((name) => name === "当归身" ? "当归" : name),
)))));
// 2026-08-11 口径收敛：药用部位差异不再「整条不给出处」，改为**给身份、不给逐字一致**。
//
// 原断言要求整当归代当归身时 resolveFormulaSources 返回 []，方名剥成「本例辨证组方」。
// 但同一个组成在**身份判官** verifyFormulaCompilationComponent 那里是 verified 的——受治理目录
// 自己就把「当归身」记为 autoResolvable→「当归」（药典无当归身饮片条目）。两个判官对同一问题
// 给相反答案的后果实测可见：签名载荷与 HIS 走身份判官显示「清胃散加减」，医生页面走出处判官
// 显示「自拟方」，同一份响应两个答案。50 例基层实测里这一族让页面可追溯率停在 5/39。
//
// 收敛方向取「身份判官」，因为它才是授予方名与合同放行的权威；但受控解析表只授予身份，
// **不授予 exactComposition**：方名必须挂「加减」、置信度封顶为中，药用部位差异不被抹平。
// 原断言保护的「不得冒充逐字一致的经典原方」由下面的 exactComposition=false 继续承担；
// 炮制身份（炙甘草 vs 甘草）与锚点缺失两族一字未放宽，见紧邻的三甲复脉汤与清骨散用例。
const qingweiWholeDangguiCandidate = qingweiWholeDanggui.formula.candidates[0];
assert.equal(qingweiWholeDangguiCandidate.name, "清胃散加减", "a medicinal-part substitution keeps the governed identity but must be marked as modified");
assert.equal(qingweiWholeDangguiCandidate.modificationStatus, "modified", "a medicinal-part substitution can never be a canonical original formula");
assert.equal(qingweiWholeDangguiCandidate.formulaSource.confidence, "中", "a medicinal-part substitution must never reach high source confidence");
assert.equal(formulaCompilationContractIssue(qingweiWholeDanggui, qingweiPrior), undefined, "whole 当归 over the 当归身 baseline must stay a usable candidate");
const qingweiWholeDangguiSources = resolveFormulaSources("清胃散", herbs(...qingweiReference.ingredients.map((name) => name === "当归身" ? "当归" : name)));
assert.equal(qingweiWholeDangguiSources.length, 1, "a medicinal-part substitution resolves through the governed compilation baseline");
assert.equal(qingweiWholeDangguiSources[0].exactComposition, false, "a medicinal-part substitution must not inherit an exact classic formula source");
const sanjiaReference = formulaCompilationReferences(["三甲复脉汤"])[0];
assert.ok(sanjiaReference.ingredients.includes("炙甘草") && !sanjiaReference.ingredients.includes("甘草"), "formula provenance must preserve processing identity for 炙甘草");
assert.deepEqual(resolveFormulaSources("三甲复脉汤", herbs(...sanjiaReference.ingredients.map((name) => name === "炙甘草" ? "甘草" : name))), [], "an unlabelled processing substitution must not inherit an exact classic formula source");
const structuredSanjiaHerbs = sanjiaReference.ingredients.map((name) => name === "炙甘草" ? { name: "甘草", processing: "炙" } : { name });
assert.equal(resolveFormulaSources("三甲复脉汤", structuredSanjiaHerbs)[0]?.exactComposition, true, "structured 炙 processing must reconstruct the complete 炙甘草 identity");
const wuhuReference = formulaCompilationReferences(["五虎汤"])[0];
const wuhuWithProcessedGancao = wuhuReference.ingredients.map((name) => name === "甘草" ? { name: "甘草", processing: "炙" } : { name });
assert.equal(resolveFormulaSources("五虎汤加减", wuhuWithProcessedGancao)[0]?.exactComposition, false, "adding 炙 processing must not remain an exact 五虎汤 composition");
assert.deepEqual(formulaCompilationReferences(["七味活命饮"]), [], "a historical alias-normalized row still cannot become executable outside T8");
assert.deepEqual(formulaCompilationReferences(["人参薯蓣丸"]), [], "a historical workbook row cannot acquire a public formula floor outside T8");
const suanzaorenNamedGuipiComposition = parsedReasoning(enrichPrescriptionProvenance(render(reasoning(candidate(
  "酸枣仁汤加减",
  ["白术", "茯苓", "黄芪", "龙眼肉", "酸枣仁", "人参", "木香", "甘草"],
)))));
const suanzaorenPrior = { schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose", overview: { recommendedFormulaNames: ["酸枣仁汤"], formulaSelectionMode: "single" } };
assert.equal(formulaCompilationContractIssue(suanzaorenNamedGuipiComposition, suanzaorenPrior), "formula_compilation_composition_drift", "a same-name historical variant cannot replace the signed M03 compilation baseline");
const guipiBaseline = formulaCompilationReferences(["归脾汤"])[0];
const suanzaorenBaseline = formulaCompilationReferences(["酸枣仁汤"])[0];
const alternativeBaselinePrior = {
  schemaVersion: "tcm-cdss-reasoning-v2",
  stage: "diagnose",
  overview: { recommendedFormulaNames: ["归脾汤", "酸枣仁汤"], formulaSelectionMode: "alternatives" },
};
const selectedFormulaWithHerbs = (name, ingredientNames) => parsedReasoning(enrichPrescriptionProvenance(render(reasoning(candidate(`${name}加减`, ingredientNames)))));
assert.equal(formulaCompilationContractIssue(selectedFormulaWithHerbs("归脾汤", guipiBaseline.ingredients), alternativeBaselinePrior), undefined, "selected 归脾汤 accepts only its governed baseline");
assert.equal(formulaCompilationContractIssue(selectedFormulaWithHerbs("酸枣仁汤", suanzaorenBaseline.ingredients), alternativeBaselinePrior), undefined, "selected 酸枣仁汤 accepts only its governed baseline");
assert.equal(formulaCompilationContractIssue(selectedFormulaWithHerbs("酸枣仁汤", guipiBaseline.ingredients), alternativeBaselinePrior), "formula_compilation_composition_drift", "selected 酸枣仁汤 rejects the unselected 归脾汤 composition");
const guipiNamedSuanzaorenComposition = selectedFormulaWithHerbs("归脾汤", suanzaorenBaseline.ingredients);
assert.equal(guipiNamedSuanzaorenComposition.formula.candidates[0].name, "本例辨证组方", "a 归脾汤 label with 酸枣仁汤 composition is declassified before display");
assert.deepEqual(guipiNamedSuanzaorenComposition.formula.candidates[0].formulaNames, []);
assert.equal(formulaCompilationContractIssue(guipiNamedSuanzaorenComposition, alternativeBaselinePrior), undefined, "the declassified reverse mismatch remains usable without a false classic identity");
const weakShortVariantClaim = parsedReasoning(enrichPrescriptionProvenance(render(reasoning(candidate(
  "酸枣仁汤加减",
  ["酸枣仁", "腊茶", "黄芪", "龙眼肉", "木香", "远志", "夜交藤", "合欢皮"],
)))));
assertSafelyDeclassified(weakShortVariantClaim, suanzaorenPrior, "a short same-name variant must not lend its classic identity to a mostly unrelated larger composition");

const selfDevisedCandidate = candidate(
  "自拟安神方",
  ["酸枣仁", "茯神", "夜交藤", "远志"],
);
selfDevisedCandidate.therapyMatch = "归脾汤加减以补益心脾，香砂六君子汤健脾和胃";
selfDevisedCandidate.formulaAnalysis = "原方按归脾汤结构加减";
selfDevisedCandidate.applicable = "纳差便溏阴性史待核实";
selfDevisedCandidate.notApplicable = "潮热盗汗未在本次病历中明确记录，待核实";
// 方名换占位是旧机制（第一一四轮起缺省关：换完只剩「以本方为底方加减」），打开开关测；缺省的写法见 test:r1114-nature 第 6 节。
const rewriteOnBefore = process.env.CDSS_V1_REWRITE_ON;
process.env.CDSS_V1_REWRITE_ON = "fp.selfDevisedPlaceholders";
const enrichedSelfDevised = enrichPrescriptionProvenance(render(reasoning(selfDevisedCandidate)).replace(
  "<!-- DIAGNOSIS_JSON_START -->",
  "**方剂定位**：归脾汤加减。原方以补益心脾为主，本例再作化裁。\n\n<!-- DIAGNOSIS_JSON_START -->",
));
if (rewriteOnBefore === undefined) delete process.env.CDSS_V1_REWRITE_ON; else process.env.CDSS_V1_REWRITE_ON = rewriteOnBefore;
assert.doesNotMatch(enrichedSelfDevised, /\*\*(?:参考依据|组方依据)\*\*/, "clinical inference must not be presented as an external reference");
assert.match(enrichedSelfDevised, /本例辨证组方/);
assert.match(enrichedSelfDevised, /本方案/);
assert.doesNotMatch(enrichedSelfDevised, /证据不足|待检索|《[^》]+》|归脾汤|原方/);
const selfJson = JSON.parse(enrichedSelfDevised.split("<!-- DIAGNOSIS_JSON_START -->")[1].split("<!-- DIAGNOSIS_JSON_END -->")[0]);
assert.equal(selfJson.formula.candidates[0].constructionType, "self_devised");
assert.equal(selfJson.formula.candidates[0].formulaSource.evidenceLevel, "model_inference");
assert.doesNotMatch(JSON.stringify(selfJson.formula.candidates[0]), /归脾汤|香砂六君子汤|原方|待核实|未在本次病历/);
assert.match(selfJson.formula.candidates[0].notApplicable, /重新辨证/);

const lexicalTherapyCandidate = candidate(
  "自拟鼻鼽方",
  ["桂枝", "白芍", "生姜", "大枣"],
);
lexicalTherapyCandidate.therapyMatch = "疏风散寒，调和营卫，宣通鼻窍";
lexicalTherapyCandidate.formulaAnalysis = "以疏风散寒与调和营卫为组方方向";
const lexicalTherapyContent = enrichPrescriptionProvenance(render(reasoning(lexicalTherapyCandidate)).replace(
  "<!-- DIAGNOSIS_JSON_START -->",
  "**治法**：疏风散寒，调和营卫，宣通鼻窍。\n\n<!-- DIAGNOSIS_JSON_START -->",
));
const lexicalTherapyJson = parsedReasoning(lexicalTherapyContent);
assert.equal(lexicalTherapyJson.formula.candidates[0].therapyMatch, "疏风散寒，调和营卫，宣通鼻窍", "formula governance must not split a treatment phrase at the 散 character");
assert.equal(lexicalTherapyJson.formula.candidates[0].formulaAnalysis, "以疏风散寒与调和营卫为组方方向", "formula governance must preserve lexical treatment text in structured fields");
assert.match(lexicalTherapyContent, /治法\*\*[：:]疏风散寒，调和营卫，宣通鼻窍/, "formula governance must preserve lexical treatment text in visible narrative");
assert.match(lexicalTherapyContent, /^### 候选处方1：本例辨证组方/m, "the visible heading must retain the existing self-devised declassification");

const enrichedSingleClassic = enrichPrescriptionProvenance(render(reasoning(candidate("甘草汤", ["甘草"]))));
assert.match(enrichedSingleClassic, /\*\*方剂资料收载来源\*\*/);
const singleJson = JSON.parse(enrichedSingleClassic.split("<!-- DIAGNOSIS_JSON_START -->")[1].split("<!-- DIAGNOSIS_JSON_END -->")[0]);
assert.equal(singleJson.formula.candidates[0].constructionType, "single_base");
assert.equal(singleJson.formula.candidates[0].formulaSource.evidenceLevel, "kb_entry");
const annotatedGancao = resolveFormulaSources("甘草汤（《伤寒论》）", herbs("甘草"));
assert.equal(annotatedGancao[0]?.source, "《伤寒论》。", "normalized aliases must retain every exact variant and honor an explicit source annotation");

const enrichedVerified = enrichPrescriptionProvenance(render(reasoning(candidate(
  "酸枣仁汤加减（《金匮要略》）",
  ["酸枣仁", "川芎", "知母", "茯苓", "甘草", "夜交藤"],
))));
assert.match(enrichedVerified, /\*\*参考基础方及出处\*\*[：:]酸枣仁汤：《金匮要略》/);
const verifiedJson = JSON.parse(enrichedVerified.split("<!-- DIAGNOSIS_JSON_START -->")[1].split("<!-- DIAGNOSIS_JSON_END -->")[0]);
assert.equal(verifiedJson.formula.candidates[0].formulaSource.evidenceLevel, "classic_text");
assert.equal(verifiedJson.formula.candidates[0].formulaSource.confidence, "中");
assert.equal(verifiedJson.formula.candidates[0].name, "酸枣仁汤加减");

const unverifiedHeadingVariant = render(reasoning(candidate("升栀逍遥散化裁", ["柴胡", "白芍", "茯苓"])))
  .replace("### 候选处方1：", "#### 候选方药一：");
const sanitizedUnknown = enrichPrescriptionProvenance(unverifiedHeadingVariant);
assert.match(sanitizedUnknown, /#### 候选方药一：本例辨证组方/);
assert.doesNotMatch(sanitizedUnknown, /升栀逍遥散|《伤寒论》/);

// ─── P0-5 prompt 层断言：经典方优先、出处纪律、君药去偏、角色差异化方义、非空随证加减、治法→药味映射 ───
const { buildDiagnosePrompt, buildPrescribePrompt } = await import("../src/lib/diagnosis-prompts.ts");

function promptM03Reasoning({ syndrome, therapy, method, chain, formulaNames = [] }) {
  return {
    schemaVersion: "tcm-cdss-reasoning-v2",
    stage: "diagnose",
    overview: {
      primarySyndrome: syndrome,
      overallPathogenesis: "测试总病机",
      overallTherapy: therapy,
      recommendedFormulaDirection: formulaNames.length ? `${formulaNames[0]}加减` : "按已锁定病机与治法辨证组方",
      recommendedFormulaNames: formulaNames,
      formulaSelectionMode: formulaNames.length ? "single" : "self_devised",
    },
    pathogenesis: {
      chain: chain.map(([nodeId, pathogenesis, therapyDirection]) => ({
        nodeId, patientFact: "测试患者事实", syndromeEvidence: "测试证候证据", pathogenesis, therapyDirection,
      })),
    },
    therapy: { overallPrinciple: therapy, overallMethod: method, subTherapies: [] },
  };
}

function prescribePromptFor(m03) {
  return buildPrescribePrompt({ patient: {}, chiefComplaint: "测试主诉", conversation: [], reasoningDiagnose: m03 });
}

// 路由传给 buildPrescribePrompt 的是 sanitizeCaseStateForModel 之后的状态（prescribe/route.ts），不是原始状态。
// 2026-09-28 前通用脱敏规则把键名含 name 的字段整键丢弃：recommendedFormulaNames/tcmDiseaseName 在提示词里
// 消失，「服务端方剂目录编译基准」段恒为「M03 未锁定命名方」，而组成合同按锁定方驳回——本机基线 64 次 M04 里
// 11 次白跑修复轮。上面的提示词断言都直接喂原始状态，所以一直没抓到。这里走真实接缝。
{
  const { sanitizeCaseStateForModel } = await import("../src/lib/diagnosis-safety.ts");
  const locked = promptM03Reasoning({
    syndrome: "心脾两虚证",
    therapy: "益气补血、健脾养心",
    method: "益气补血、健脾养心",
    chain: [["P1", "心脾两虚，气血不足", "益气补血、健脾养心"]],
    formulaNames: ["归脾汤"],
  });
  locked.overview.tcmDiseaseName = "不寐";
  const raw = { id: "c", patient: { name: "张三", sex: "女", age: 45 }, chiefComplaint: "失眠多梦", conversation: [],
    symptoms: {}, completeness: { level: "C" }, questionRounds: 1, maxQuestionRounds: 1, reasoningDiagnose: locked };
  const safe = sanitizeCaseStateForModel(raw);
  assert.deepEqual(safe.reasoningDiagnose.overview.recommendedFormulaNames, ["归脾汤"], "signed reasoning keeps the locked formula names");
  assert.equal(safe.reasoningDiagnose.overview.tcmDiseaseName, "不寐", "signed reasoning keeps the TCM disease name");
  assert.equal(safe.patient.name, undefined, "the patient's own name is still removed");
  const sanitizedPrompt = buildPrescribePrompt(safe);
  assert.match(sanitizedPrompt, /- 方名：归脾汤/, "the M04 prompt built from the sanitized state shows the lock");
  assert.match(sanitizedPrompt, /组成身份下限：至少保留上述/);
  assert.doesNotMatch(sanitizedPrompt, /（M03 未锁定命名方/, "a locked formula is never announced as unlocked");
  assert.doesNotMatch(sanitizedPrompt, /张三/);
  // 值照常脱敏：签名载荷里混进的患者姓名仍被抹掉。
  const leaky = sanitizeCaseStateForModel({ ...raw, reasoningDiagnose: { ...locked, overview: { ...locked.overview, primarySyndromeBasis: ["张三诉失眠多梦"] } } });
  assert.doesNotMatch(JSON.stringify(leaky.reasoningDiagnose), /张三/, "string values inside signed reasoning are still PHI-scrubbed");
  // 非签名的未知嵌套对象维持原有的键名规则。
  const other = sanitizeCaseStateForModel({ ...raw, tongueDx: { contactName: "李四", note: "舌淡" } });
  assert.equal(other.tongueDx.contactName, undefined, "identifying keys outside signed reasoning are still dropped");
}

const xinmaiPrompt = prescribePromptFor(promptM03Reasoning({
  syndrome: "心脉瘀阻证",
  therapy: "活血化瘀、通脉止痛",
  method: "活血化瘀、通脉止痛",
  chain: [["P1", "瘀血阻滞心脉", "活血化瘀、通脉止痛"], ["P2", "气机郁滞", "理气行滞"]],
}));
// 第一一〇轮：没有锁定成方的病例改给组方次序，不再列与本例无关的检索方；证名写明瘀阻的不给通治底方，方名只能写「本例辨证组方」。
assert.ok(!xinmaiPrompt.includes("【M03后方剂精确检索记录"), "a self-devised case is not shown unrelated retrieved formulas");
assert.ok(xinmaiPrompt.includes("【没有锁定成方时怎样组方") && xinmaiPrompt.includes("没有合适的通治方作底，candidate.name 写「本例辨证组方」"), "an M03 self-devised direction must not acquire a classic identity in M04");

const piweiPrompt = prescribePromptFor(promptM03Reasoning({
  syndrome: "脾胃虚弱证",
  therapy: "健脾益气、和胃助运",
  method: "健脾益气、和胃助运",
  chain: [["P1", "脾胃虚弱、运化无力", "健脾益气"], ["P2", "湿浊内生", "化湿和中"]],
}));
assert.ok(piweiPrompt.includes("辨证阶段没有锁定成方"), "M04 must retain self-devised identity when M03 did not lock a governed formula");

// 以下核的是完整药味名单的排序与过滤、原提示词文字：没有锁定方的病例缺省只举例（第一一〇轮，test:r1110-main 4 组），这里到文件末尾都关掉那个开关。
process.env.CDSS_M04_GENERAL_FORMULA_BASE = "false";
const descendingPrompt = prescribePromptFor(promptM03Reasoning({
  syndrome: "胃气上逆",
  therapy: "和胃降逆",
  method: "和胃降逆",
  chain: [["P1", "胃气上逆", "和胃降逆"]],
}));
// 短名单分两行：君药面按最严口径（含合并功用文本）核验，配伍面按受治理身份口径核验。
// 温里作用只写在功用文本里的药（乌药/九香虫/刀豆/土木香）只能落到配伍面。
const descendingLine = descendingPrompt.match(/- 理气方向（君臣佐使均可选）：([^\n]+)/)?.[1] || "";
assert.ok(descendingLine.includes("佛手"), "the descending shortlist must retain a KB-covered gentle 和胃 herb");
assert.ok(descendingLine.indexOf("佛手") < descendingLine.indexOf("枳壳"), "a direct 和胃 function hit must rank ahead of a generic common 理气 herb");
assert.doesNotMatch(descendingLine, /乌药|九香虫|刀豆|土木香/, "M03-unsupported warming herbs must be filtered before emperor selection");
const descendingCombinationLine = descendingPrompt.match(/- 理气方向（仅可作臣佐使配伍，不得为君）：([^\n]+)/)?.[1] || "";
assert.match(descendingCombinationLine, /乌药/, "配伍面必须真的接住被君药面挡下的同方向药味——否则这条放宽等于没做");
assert.ok(
  !descendingCombinationLine.includes("黄连") && !descendingCombinationLine.includes("附子") && !descendingCombinationLine.includes("大黄"),
  "配伍面放宽的只是伴随作用，主要方向未成立的清热/温里/攻下药仍须挡下",
);
assert.ok(
  !descendingPrompt.includes("朱砂") && !descendingPrompt.includes("川楝子"),
  "配伍面是广度备选面，毒性药与 HIGH 特殊人群限制药不得靠充实层次被顺手选中",
);

const fenghanPrompt = prescribePromptFor(promptM03Reasoning({
  syndrome: "风寒表证",
  therapy: "辛温解表",
  method: "辛温解表、宣肺散寒",
  chain: [["P1", "风寒束表、卫阳被遏", "辛温解表、发散风寒"], ["P2", "肺气失宣", "宣肺散寒"]],
}));
assert.ok(fenghanPrompt.includes("M04 不得临时附会方名"), "M04 must never infer a formula name from therapy alone");

const lockedGuipiPrompt = prescribePromptFor(promptM03Reasoning({
  syndrome: "心脾两虚证",
  therapy: "补益心脾、养血安神",
  method: "补益心脾、养血安神",
  chain: [["P1", "心脾两虚、心神失养", "补益心脾、养血安神"]],
  formulaNames: ["归脾汤"],
}));
assert.ok(lockedGuipiPrompt.includes("- 方名：归脾汤"), "a locked M03 formula must keep its deterministic compilation baseline in M04");
assert.ok(lockedGuipiPrompt.includes("M04 只能承接 M03 已锁定"), "the candidate stage must explicitly preserve the M03 formula identity");

for (const [label, needle] of [
  ["M03 formula identity boundary", "经典方身份在 M03 完成"],
  ["server-owned provenance citation", "方剂出处一律由服务端按目录"],
  // 2026-10-12 输出瘦身：适用/暂停边界（含自拟方「经典方未形成完整匹配」的说明）改由编译器确定性生成，
  // 页面与 HIS 均不展示模型原文；提示词改为明确不让模型写这两个字段。
  ["server-owned applicability boundary", "candidate.applicable、candidate.notApplicable"],
  ["jun-herb de-bias rule", "山药、党参、黄芪、甘草等通用补益或调和药只有在 P1 病机本身就是其主治的虚损证型"],
  ["jun-herb rationale template ban", "不得把同一条君药理由模板复用到不同病例"],
  ["role-differentiated fangyi rule", "臣药必须引用与君药不同的次级病机节点"],
  ["repetitive rationale mechanism", "重复引用会产生重复方义"],
  ["therapy-to-herb mapping rule", "治法→药味映射"],
  ["therapy coverage rule", "必须覆盖 M03 therapy.subTherapies 中每个“主要”治法方向"],
  // 需求6：随证加减改成主动给建议。原措辞「可给出0–3条」+「没有合格当前伴随症状时输出空数组即可」
  // 把模型推向了空数组：既然 trigger 必须是**已记录的当前表现**，那味药就该在主方里，
  // 于是「加减」这件事在语义上无处安放。改为「针对主方未直接针对的兼症」并要求有兼症就给建议，
  // 同时保留上限与反编造守卫。下面的断言相应改为检查这两条性质，而不是旧的字面措辞。
  // 第四十九轮 A1：首轮3–4备选，现症反编造守卫仍保留。
  ["modification bounded count", "3–4 条不同条件的加减备选"],
  // 2026-10-13：加减优先照教材该证的加减写（条件句），其次才是病历已记录、主方未直接针对的伴随症状；
  // 由主病直接引起的伴随症状不另加药（甲方 10.12 测评：见「睡眠差」就加酸枣仁）。
  ["modification targets uncovered accompanying symptom", "主方未直接针对的伴随症状"],
  // 第四十四轮：教材加减只用条件所说的表现本例已有的条目（备用加减不交付，见 test:r1060-main）；有这样的条目时仍优先照教材选药。
  ["modification prefers textbook additions", "优先照教材选药"],
  ["no reflexive herb for a symptom caused by the main disease", "由主病直接引起的伴随症状不另加药"],
  // 2026-10-13：触发条件的合格写法是三种——教材条件、已记录表现、教材没有加减时的「若＋具体症状」；流程话仍不接受。
  ["modification trigger forms", "trigger 的合格写法"],
  ["no process phrases as triggers", "不得写“复诊时出现、症状变化时、必要时、效果不佳时”这类流程话"],
  // 第四十四轮：随证加减这次就用，不写备用加减（替代 10/13 的「有【教材加减】时不得为空」；那一条逼出了备用「若…」行）。
  ["no standby modifications", "**不写备用加减**"],
  ["modification action field", "动作（actionType=add/remove/adjust 加 herbName）"],
  ["modification risk note field", "风险说明由服务端统一附加，模型不得自行输出"],
  ["no fabricated modification", "不得编造病历没有的症状"],
]) {
  assert.ok(xinmaiPrompt.includes(needle), `M04 prompt must contain ${label}: ${needle}`);
}
assert.ok(xinmaiPrompt.length < 60_000, `M04 prompt must stay within the PRIMARY_TEXT_MAX_PROMPT_CHARS discipline, got ${xinmaiPrompt.length}`);

const diagnosePrompt = buildDiagnosePrompt({ patient: {}, chiefComplaint: "心下痞满，呕吐，肠鸣下利，舌苔黄腻", conversation: [], symptoms: {} });
assert.ok(diagnosePrompt.includes("推荐主方方向坚持经典方优先"), "M03 must require classical-formula-first direction");
assert.ok(diagnosePrompt.includes("确无方证匹配的经典方时才按已锁定病机与治法自拟"), "M03 must constrain self-devised directions to a catalog-free label");
assert.ok(diagnosePrompt.includes("therapyDirection 必须逐节点具体且互不重复"), "M03 must forbid duplicated therapyDirection sentences that flatten downstream fangyi");
assert.ok(diagnosePrompt.includes("【M03统一临床推理权威合同】"), "M03 generation must use the same inference authority as independent review");
assert.ok(diagnosePrompt.includes("逐字接地要求只适用于第一层患者事实"), "M03 generation must distinguish chart facts from supported clinical inference");
assert.doesNotMatch(diagnosePrompt, /\bL\d\b/, "推理层号不得以 L0/L1/L3 形态进入 M03 生成上下文（否则会被回声进方义解析）");
assert.match(diagnosePrompt, /\[TCM-FORMULA-[A-F0-9]+\] 半夏泻心汤[\s\S]*《伤寒论》/, "M03 must receive the case-bound governed classic formula card");

// ─── P0-5 跟进（ES04 类失败）：君药知识库覆盖硬规则、覆盖药味短名单、专属修复提示 ───
const xiaokeReasoning = promptM03Reasoning({
  syndrome: "阴虚内热证",
  therapy: "滋阴清热、生津止渴",
  method: "滋阴清热、生津止渴",
  chain: [["P1", "阴虚内热、津液亏耗", "滋阴清热、生津止渴"], ["P2", "燥热伤津", "清热生津"]],
});
const xiaokePrompt = prescribePromptFor(xiaokeReasoning);
assert.ok(xiaokePrompt.includes("君药知识库覆盖"), "M04 prompt must state the emperor KB-coverage hard rule");
assert.ok(xiaokePrompt.includes("完全无功能收载的药味不得为君"), "the hard rule must forbid emperors without any KB function coverage");
assert.ok(xiaokePrompt.includes("改用同一治法方向上最近的有覆盖药味"), "the prompt must steer an uncovered ideal emperor to the closest covered herb in the same direction");
// 固定规范里有对两个段落标题的**文字引用**（"后附【…】"），必须用行首形式定位真实段落，
// 否则 indexOf 会命中前缀里的引用而不是段落本体。
const shortlistStart = xiaokePrompt.indexOf("\n【本例治法方向的知识库覆盖药味短名单");
const shortlistEnd = xiaokePrompt.indexOf("\n【M04药味可引用病机节点】");
assert.ok(shortlistStart >= 0 && shortlistEnd > shortlistStart, "M04 prompt must inject the KB-covered herb shortlist for a 消渴/阴虚内热-type case");
const shortlistSection = xiaokePrompt.slice(shortlistStart, shortlistEnd);
assert.ok(shortlistSection.includes("- 补阴方向（"), "the shortlist must group covered herbs by the 补阴 direction");
assert.ok(shortlistSection.includes("- 清热方向（"), "the shortlist must group covered herbs by the 清热 direction");
for (const herb of ["知母", "天花粉"]) {
  assert.ok(shortlistSection.includes(herb), `KB-covered 消渴-direction herb ${herb} must appear in the shortlist`);
}
assert.ok(/- 补阴方向（[^\n]*(?:石斛|玉竹|百合|黄精|天冬|女贞子)/.test(shortlistSection), "at least one covered 补阴 herb must appear in the 补阴 group");
assert.ok(shortlistSection.includes("生地黄"), "生地黄's governed 清热凉血/养阴生津 coverage must make it eligible for the matching direction");
assert.ok(shortlistSection.includes("麦冬"), "麦冬's 补阴 category now maps to yin_nourish on both sides, so the canonical 养阴 emperor must be offered");
const commonYinHerbs = tcmKnowledgeCatalog.commonHerbs
  .map((item) => item.name)
  .filter((name) => (herbFunctionCatalog.categories[name] || []).some((category) => category.includes("补阴")));
assert.ok(commonYinHerbs.length <= 16, "the governed common 补阴 subset must fit the per-direction shortlist cap");
const eligibleCommonYinHerbs = commonYinHerbs.filter((herb) =>
  !highImpactHerbDirectionIssue(herb, getTcmHerbFunctionText(herb), xiaokeReasoning),
);
for (const herb of eligibleCommonYinHerbs) {
  assert.ok(shortlistSection.includes(herb), `the capped 补阴 shortlist must retain governed common herb ${herb}`);
}
assert.ok(shortlistSection.includes("玉竹"), "玉竹 must remain eligible through its governed 养阴润燥 identity");
assert.ok(!shortlistSection.includes("鳖甲"), "a 软坚散结 herb must not be shortlisted when signed M03 lacks that high-impact direction");

// ─── 有边界的功能性工作证候短名单覆盖：功能性治法文本也必须能导出 KB 覆盖短名单 ───
const neutralXiaokePrompt = prescribePromptFor(promptM03Reasoning({
  syndrome: "津液输布失常候",
  therapy: "调畅气机，助津液输布",
  method: "调畅气机，助津液输布",
  chain: [["P1", "津液输布与气化功能失调", "调畅气机"]],
}));
const neutralShortlistStart = neutralXiaokePrompt.indexOf("\n【本例治法方向的知识库覆盖药味短名单");
assert.ok(neutralShortlistStart >= 0, "the bounded functional syndrome shape must still get a KB-covered shortlist via the functional therapy vocabulary");
const neutralShortlistEnd = neutralXiaokePrompt.indexOf("\n【M04药味可引用病机节点】");
assert.ok(neutralShortlistEnd > neutralShortlistStart, "the shortlist block must be well-formed for the neutral shape");
const neutralShortlistSection = neutralXiaokePrompt.slice(neutralShortlistStart, neutralShortlistEnd);
assert.ok(neutralShortlistSection.includes("- 理气方向（"), "调畅气机 must map to the 理气 direction group on the prompt side as it does on the contract side");
assert.ok(/- 理气方向（[^\n]*(?:陈皮|厚朴|木香|香附|枳壳)/.test(neutralShortlistSection), "the 理气 group must list KB-covered regulating herbs");

const { buildM04ClinicalRepairHint, m04KnowledgeShortlistFromPrompt } = await import("../src/lib/structured-clinical-repair.ts");
const repairedPromptShortlist = m04KnowledgeShortlistFromPrompt(piweiPrompt);
assert.match(repairedPromptShortlist, /^【本例治法方向的知识库覆盖药味短名单/);
assert.match(repairedPromptShortlist, /补气方向/);
assert.doesNotMatch(repairedPromptShortlist, /【M04药味可引用病机节点】/);
assert.equal(m04KnowledgeShortlistFromPrompt("无短名单的提示"), "");
const emperorKnowledgeHint = buildM04ClinicalRepairHint("m04_candidate_0_herb_1_emperor_knowledge_missing");
assert.ok(emperorKnowledgeHint.includes("知识库"), "the repair hint must explain the KB-coverage cause");
assert.ok(emperorKnowledgeHint.includes("不得再次使用"), "the repair hint must explicitly forbid reusing the rejected emperor herb");
assert.ok(emperorKnowledgeHint.includes("短名单"), "the repair hint must point at the injected KB-covered shortlist");
assert.ok(emperorKnowledgeHint.includes("同一治法方向"), "the repair hint must require a same-direction replacement");
assert.ok(buildM04ClinicalRepairHint("m04_candidate_0_herb_1_emperor_not_primary").includes("君药数量或 P1 归属不合法"), "adjacent emperor branches must remain unchanged");
assert.ok(buildM04ClinicalRepairHint("m04_candidate_0_emperor_missing").includes("君药数量或 P1 归属不合法"), "adjacent emperor branches must remain unchanged");
const doseRangeHint = buildM04ClinicalRepairHint("m04_candidate_0_herb_2_dose_outside_conservative_range");
assert.ok(doseRangeHint.includes("药典用量范围"), "the dose-range repair hint must name the pharmacopoeia range as the cause");
// 下限也会触发（山药 12g < 药典 15g）：提示不得只说「下调」，否则模型把低于下限的剂量再往下改。
assert.ok(doseRangeHint.includes("低于下限就上调"), "the dose-range repair hint must cover doses below the floor, not only above the ceiling");
assert.ok(doseRangeHint.includes("其余已通过校验的药味"), "the dose-range repair hint must scope the edit to the offending herb only");
assert.ok(doseRangeHint.includes("中低段"), "the dose-range repair hint must steer toward the conservative part of the interval");
const highImpactHint = buildM04ClinicalRepairHint("m04_candidate_0_herb_5_unsupported_high_impact_heat_clear");
assert.ok(highImpactHint.includes("高影响治疗方向"), "the high-impact repair hint must name the unsupported-direction cause");
assert.ok(highImpactHint.includes("直接删除这味药"), "the high-impact repair hint must require dropping the flagged herb");
assert.ok(highImpactHint.includes("恰有 1–2 味君药"), "the high-impact repair hint must keep the emperor cardinality invariant");
const emperorMismatchHint = buildM04ClinicalRepairHint("m04_candidate_0_herb_0_emperor_therapy_mismatch");
assert.ok(emperorMismatchHint.includes("治疗方向与 P1 治法方向不一致"), "the emperor-mismatch hint must name the direction-inconsistency cause");
assert.ok(emperorMismatchHint.includes("只重选君药"), "the emperor-mismatch hint must scope the edit to emperor reselection");
assert.ok(emperorMismatchHint.includes("短名单"), "the emperor-mismatch hint must point at the injected KB-covered shortlist");
const unknownHerbHint = buildM04ClinicalRepairHint("m04_candidate_0_herb_5_unknown");
assert.ok(unknownHerbHint.includes("不在服务端药味知识库中"), "the unknown-herb hint must state the herb is not in the server KB");
assert.ok(unknownHerbHint.includes("不得再次使用"), "the unknown-herb hint must forbid reusing the rejected name");
assert.ok(unknownHerbHint.includes("替代药味"), "the unknown-herb hint must require a KB-known same-direction replacement");
const declassifiedHint = buildM04ClinicalRepairHint("m04_formula_reference_declassified");
assert.ok(declassifiedHint.includes("未通过核验的方名"), "the declassified hint must forbid keeping the unverified formula identity");
assert.ok(declassifiedHint.includes("governedFormulaBaselines"), "the declassified hint must reference the injected KB baselines");
assert.ok(declassifiedHint.includes("本例辨证组方"), "the declassified hint must offer the explicit self-devised path");
assert.ok(declassifiedHint.includes("formulaNames 置空"), "the declassified hint must require empty formulaNames on the self-devised path");

// ─── 经典条文必须真的到达结构化载荷（前端面板的入参） ───
// 222,338 条古籍证据长期只在服务端解析、随流下发，前端零渲染。现在前端有了
// ClassicEvidencePanel，这里补上服务端这一端的行为断言：条文要真的进 candidate.classicEvidence，
// 条数不得超过 contract 上限（超限时 .catch([]) 会**整段清空**而不是截断），
// 且每条都要带前端渲染必需的字段。只断言源码里有那行赋值是不够的——
// 本次就因为夹具不全（缺 notApplicable）触发 enrichPrescriptionProvenance 的 try/catch
// 静默返回原文，表现为「0 条」，而源码断言完全看不出来。
// 直接调核心函数并注入同一个 resolver：tcm-formula-provenance.server.ts 只是把
// classicEvidenceForFormulaNames 作为第三个参数转发进来的薄壳，它 import "server-only"，
// jiti CLI 下加载不了。测核心 + 同一 resolver = 测同一条路径。
const { classicEvidenceForFormulaNames } = await import("../src/lib/tcm-classic-evidence.server.ts");
const enrichWithClassicEvidence = (content, context) =>
  enrichPrescriptionProvenance(content, context, classicEvidenceForFormulaNames);
const guipiIngredients = governedFormulaCatalog.entries.find((entry) => entry.name === "归脾汤")?.ingredients || [];
assert.ok(guipiIngredients.length > 0, "归脾汤必须在受控目录内，否则本条断言失去意义");
const classicEvidenceEnriched = enrichWithClassicEvidence(
  render(reasoning(candidate("归脾汤", guipiIngredients))), "心脾两虚，思虑伤脾");
const classicEvidencePayload = JSON.parse(
  classicEvidenceEnriched.match(/<!-- DIAGNOSIS_JSON_START -->\s*([\s\S]*?)\s*<!-- DIAGNOSIS_JSON_END -->/)[1],
);
const classicEvidenceItems = classicEvidencePayload.formula.candidates[0].classicEvidence || [];
assert.ok(classicEvidenceItems.length > 0,
  "归脾汤候选必须携带经典条文，否则前端面板永远拿不到数据（古籍语料等于没接）");
assert.ok(classicEvidenceItems.length <= 6,
  `条数不得超过 contract 上限 6（实际 ${classicEvidenceItems.length}），超限会被 .catch([]) 整段清空`);
for (const item of classicEvidenceItems) {
  assert.ok(item.citation && item.excerpt && item.tier,
    `每条条文都要带前端渲染必需字段（citation/excerpt/tier）：${JSON.stringify(item).slice(0, 120)}`);
}

console.log(JSON.stringify({ cases: 328, classicEvidencePerCandidate: classicEvidenceItems.length, failures: 0 }));

// ─── 降级标签 + 组成实测达标：放行而非驳回 ──────────────────────────────────────
// 类问题：修复提示给模型两条合法路径（采用基准组成／放弃方名身份），但 provider 验证阶段对
// 路径二无条件返回 formula_reference_declassified，模型无论走哪条都被拒 → identical-guidance
// fixpoint → 整方 0 味。实测（感冒-风寒束表，M03 锁麻黄汤，flash）：第一轮 compositionDiff
// 麻黄汤(1/4≥4 缺:麻黄、桂枝、杏仁) 正确驳回；第二轮改出完整四味并按提示降级标签，仍被驳回。
// 方名身份归服务端裁定：基准核验由服务端自己跑通时应放行并在渲染阶段确定性补回方名/出处。
{
  const priorMahuang = { schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose", overview: { recommendedFormulaNames: ["麻黄汤"], formulaSelectionMode: "single" } };
  const declassifiedCandidate = (herbNames) => ({
    schemaVersion: "tcm-cdss-reasoning-v2", stage: "prescribe",
    formula: { candidates: [{
      name: "本例辨证组方", constructionType: "self_devised", formulaNames: [], modificationStatus: "modified",
      herbs: herbNames.map((name) => ({ name, dose: "9g", role: "臣", targetKind: "pathogenesis_node", targetRef: "P1" })),
    }] },
  });
  assert.equal(
    formulaCompilationContractIssue(declassifiedCandidate(["麻黄", "桂枝", "杏仁", "甘草"]), priorMahuang, false, false),
    undefined,
    "降级标签但组成实测满足锁定基准时必须放行——服务端自己核验出的身份比模型声称的更可靠",
  );
  assert.equal(
    formulaCompilationContractIssue(declassifiedCandidate(["麻黄", "桂枝", "杏仁", "甘草", "生姜"]), priorMahuang, false, false),
    undefined,
    "基准齐全 + 有依据加减仍应放行",
  );
  assert.equal(
    formulaCompilationContractIssue(declassifiedCandidate(["甘草", "川芎", "荆芥", "防风"]), priorMahuang, false, false),
    "formula_reference_declassified",
    "组成与基准无关时照旧驳回——放行条件是核验通过，不是标签形态",
  );
  assert.equal(
    formulaCompilationContractIssue(declassifiedCandidate(["麻黄", "杏仁", "甘草"]), priorMahuang, false, false),
    "formula_reference_declassified",
    "低于最低保留数（麻黄汤 4/4）照旧驳回，锚点药与保留数门槛一条未减",
  );
}

// ─── 剂量豁免层：不阻断出方，但必须如实分级 ─────────────────────────────────
// 甲方 2026-08-01 决策：降低门禁、由灵犀审方兜底。此前 fail-closed 的代价是
// 1352/2915 的受控方一旦被 M03 锁定就只能返回非剂量结果，医生连自拟方都拿不到。
// 责任不是消失而是移交：系统不替医师定量，改为标注核验级别 + 医师确定 + 审方复核。
// 因此这里钉住三件事：①目录与运行时同口径；②豁免不是免检——分级必须如实；
// ③管制毒性与法律禁用成分仍按最高级别标注（它们的问题不是「算不出量」而是「谁有资格开」）。
{
  const { clinicianDoseHerbClass } = await import("../src/lib/tcm-knowledge.ts");
  const policy = JSON.parse(readFileSync(new URL("../src/data/tcm-herb-dose-clinician-policy.source.json", import.meta.url), "utf8"));
  const catalog = JSON.parse(readFileSync(new URL("../src/data/tcm-formula-governed-catalog.json", import.meta.url), "utf8"));
  // ① 目录与运行时同口径：分叉会让 M04 拿到自相矛盾的基准。
  for (const name of ["镇肝熄风汤", "黄连阿胶汤", "白虎汤", "归脾汤"]) {
    const row = catalog.entries.find((entry) => entry.name === name);
    assert.ok(row?.doseCompilationEligible, `${name} 目录侧应可编译（数据缺口类已豁免）`);
    assert.ok(executableFormulaCompilationReferences([name]).length > 0,
      `${name} 运行时必须与目录同口径`);
  }
  // 监管轴：不为该味编制用量的责任不变，但改由**扣除该味**承担，而不是作废整方。
  // 两侧仍必须同口径——分叉会让 M04 拿到自相矛盾的基准。
  for (const name of ["天王补心丹", "古方蜡矾丸"]) {
    const row = catalog.entries.find((entry) => entry.name === name);
    assert.ok(row?.doseCompilationEligible, `${name} 扣除管制毒性味后应可编译其余组成`);
    assert.ok((row?.manualDoseIngredientNames || []).length > 0,
      `${name} 的管制毒性味必须以「医师单独确定用量」身份可见`);
    const reference = executableFormulaCompilationReferences([name])[0];
    assert.ok(reference, `${name} 运行时必须与目录同口径`);
    for (const manual of row.manualDoseIngredientNames) {
      assert.ok(!reference.ingredients.includes(manual),
        `${name} 的扣除味 ${manual} 不得留在可编译组成里`);
    }
  }
  // 方义落在毒性/濒危味上的（扣完不成方，或身份都定不下来）仍整方阻断。
  for (const name of ["安宫牛黄丸"]) {
    const row = catalog.entries.find((entry) => entry.name === name);
    assert.equal(row?.doseCompilationEligible, false, `${name} 扣除后不成方，必须保持阻断`);
    assert.equal(executableFormulaCompilationReferences([name]).length, 0,
      `${name} 运行时必须与目录同口径地阻断`);
  }
  // ② 分级如实：三类成分各自归位。
  assert.equal(clinicianDoseHerbClass("朱砂"), "controlled_or_toxic");
  assert.equal(clinicianDoseHerbClass("雄黄"), "controlled_or_toxic");
  assert.equal(clinicianDoseHerbClass("麝香"), "endangered_or_banned");
  assert.equal(clinicianDoseHerbClass("犀角"), "endangered_or_banned");
  assert.equal(clinicianDoseHerbClass("羚羊角"), "endangered_or_banned",
    "羚羊角虽有药典剂量，仍仅限定点医院依法使用，不得掉出监管轴");
  assert.equal(executableFormulaCompilationReferences(["羚羊角汤"]).length, 0,
    "药典数值边界不得覆盖羚羊角的定点使用监管限制");
  assert.ok(formulaNamesWithoutExecutableDoseCompilation(["羚羊角汤"]).includes("羚羊角汤"),
    "含羚羊角的锁定方必须降级为不可自动编译剂量");
  const antelopeFallback = buildDeterministicFormulaReferenceFallback(
    { patient: { age: 80 }, chiefComplaint: "视力骤降", conversation: [] },
    { overview: { recommendedFormulaNames: ["羚羊角汤"], primarySyndrome: "肝阳上亢证" }, therapy: { overallMethod: "平肝潜阳" } },
  ) || "";
  assert.doesNotMatch(antelopeFallback, /\|\s*羚羊角(?:片)?\s*\|[^\n]*\d+(?:\.\d+)?[–-]\d+(?:\.\d+)?g/,
    "确定性兜底页不得把羚羊角药典区间呈现成可参考定量");
  assert.equal(clinicianDoseHerbClass("龙骨"), "pharmacopoeia_not_listed");
  assert.equal(clinicianDoseHerbClass("粳米"), "food_or_vehicle");
  // 有法定药典边界的常用药不得被误归入豁免层——那会让它们的剂量校验被跳过。
  for (const name of ["黄芪", "当归", "柴胡", "白芍", "甘草"]) {
    assert.equal(clinicianDoseHerbClass(name), undefined,
      `${name} 有药典剂量边界，不得进入豁免层（否则其剂量校验会被跳过）`);
  }
  // ③ HIS 载荷侧必须把管制/禁用成分升到 toxic_regulated。
  const hisSource = readFileSync(new URL("../src/lib/his-scheme.ts", import.meta.url), "utf8");
  assert.match(hisSource, /clinicianDoseTier\(herb\.name\)/,
    "HIS 载荷必须对豁免成分标注核验级别，否则医生看到的是所有药味同等可信的处方");
  assert.match(hisSource, /clinicianClass === "controlled_or_toxic" \|\| clinicianClass === "endangered_or_banned"\s*\n?\s*\? "toxic_regulated"/,
    "管制毒性与法律禁用动物药必须标为 toxic_regulated");
  // 政策表：数据缺口类已豁免，监管轴两类必须保持阻断——这条分界不得被后续改动抹平。
  const REGULATORY = new Set(["controlled_or_toxic", "endangered_or_banned"]);
  for (const [name, rule] of Object.entries(policy.policies)) {
    assert.equal(rule.blocksDoseCompilation, REGULATORY.has(name),
      REGULATORY.has(name)
        ? `${name} 的门槛来自法规（处方权/专用处方载体/法律禁用），审方兜底替代不了，必须保持阻断`
        : `${name} 属数据缺口类，应已转为不阻断`);
    assert.ok(rule.verificationTier, `${name} 必须声明其处方核验级别`);
  }
  // 运行时豁免查询必须排除监管两类，否则数据表的分界形同虚设。
  const kbSource = readFileSync(new URL("../src/lib/tcm-knowledge.ts", import.meta.url), "utf8");
  assert.match(kbSource, /REGULATORY_BLOCKED_CLASSES/,
    "运行时豁免必须显式排除监管轴类别");
  assert.ok(policy.decisionRecord, "豁免是产品决策，必须在数据表里留下决策记录与代价说明");
}
