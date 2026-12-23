// 对外接口文档里的出参字段路径表。test:api-doc-field-parity 用归档出参核对它，test:r1115-e2e 用现跑出来的出参核对它——
// 「哪些字段必有、哪些只在特定条件下出现」只写这一处。
/** 按文档路径取值：`a.b[].c` 视为取第 0 个元素再往下。 */
export function valueAt(root, path) {
  let node = root;
  for (const raw of path.split(".")) {
    if (node === undefined || node === null) return undefined;
    const isArray = raw.endsWith("[]");
    const key = isArray ? raw.slice(0, -2) : raw;
    node = node[key];
    if (isArray) {
      if (!Array.isArray(node)) return undefined;
      node = node[0];
    }
  }
  return node;
}

// 只在特定条件下出现的字段：取不到属正常，但必须在文档里写明触发条件，否则集成方会当成故障。
// 每一条都要求文档正文里带「可选」二字并说明触发条件——不写清楚等于埋坑。
export const CONDITIONAL = new Map([
  ["westernDiagnosis.primary.coding", "仅当匹配到受控医保 ICD-10 码时输出"],
  ["terminologyMappings[]", "仅当发生国标术语归一时输出，单次最多 20 条"],
  ["lineageAdaptation", "仅当请求指定流派偏好时输出"],
  ["formula.modifications[].substitutions[]", "仅出现在「加某味药」类加减上，且需推得出合规替代药"],
  ["formula.modifications[].substitutions", "同上（不带 [] 的引用形式）"],
  ["formula.candidates[].herbs[].decoctionRequirement", "仅特殊煎法药味有值，其余为 null"],
  ["formula.medicineCandidateStatus", "仅当无匹配中成药候选时输出"],
  ["nonPharma.acupointCare", "可为 null"],
  ["nonPharma.exercise", "V2.26 新增，未生成时为 null"],
  ["formula.candidates[].herbs[].processing", "无特殊炮制要求时为 null"],
  ["formula.patentAndWestern[].singleDose", "西药一律不下发；中成药仅说明书给全时填写"],
  ["formula.patentAndWestern[].frequency", "同 singleDose"],
  ["formula.patentAndWestern[].route", "同 singleDose"],
  ["formula.patentAndWestern[].administrationTiming", "仅当说明书原文载明服药时机时输出"],
  ["formula.modifications[].doseOrHandling", "恒为 null，加减不下发剂量"],
  ["pathogenesis.uncertainties[]", "无待复核项时为空数组"],
  ["overview.secondarySyndromes", "无兼证时为空数组"],
  // 2026-08-10 ⑩：指南/文献依据由服务端按 evidenceId 反查**本轮真检索到**的条目渲染，
  // 本轮 EviMed 未命中就整条不输出——这正是"宁可少一栏，也不让一条编造的指南名出现"的行为。
  ["westernDiagnosis.primary.guidelineReferences[]", "仅当本轮 EviMed 指南/文献检索命中、且模型引用了其条目号时输出"],
  ["westernDiagnosis.differentials[].guidelineReferences[]", "仅当本轮受治理证据命中并绑定到对应鉴别诊断时输出"],
  // 2026-10-22 V2.38：西医诊断依据的位置写进 §5.1（外部复核照旧版文档找 supportingFacts，读到空数组）。
  ["westernDiagnosis.candidates[].keyEvidence", "西医部分列出候选诊断时输出"],
  ["overview.tcmDiseaseReferences[]", "仅在形成中医病名时由服务端绑定受治理辨病标准"],
  ["overview.tcmSyndromeReferences[]", "仅在形成中医证候时由服务端绑定受治理辨证标准"],
  // 2026-08-10 ⑪：protocolGapNote 只在 protocolGap 命中受控映射时下发（HIS 方案出参，
  // 非 M04 原始响应字段；此处登记是为了让文档路径校验通过）。
  // 2026-11-22 第五十五轮交付核对：真实出参里按本例定制的卡片不带 protocolGap，文档原先没写触发条件。
  ["nonPharma.tcmTreatments[].protocolGap", "仅当 protocolStatus 不是按本例定制的方案时输出"],
  ["nonPharma.tcmTreatments[].protocolGapNote", "仅 HIS 方案出参；且仅当 protocolGap 命中受控映射时输出"],
]);

/** 文档里以反引号包裹、看起来像出参字段路径的 token。 */
export function documentedPaths(doc) {
  const roots = /^(overview|westernDiagnosis|pathogenesis|therapy|formula|nonPharma|lineageAdaptation|terminologyMappings|management)\b/;
  const found = new Set();
  for (const match of doc.matchAll(/`([A-Za-z][A-Za-z0-9_.[\]]*)`/g)) {
    const token = match[1];
    if (!roots.test(token)) continue;
    if (!token.includes(".") && !token.endsWith("[]")) continue; // 光秃秃的根对象名不算路径
    found.add(token);
  }
  return [...found].sort();
}
