// 临床词表生成逻辑（纯函数，不写盘）。scripts/build-clinical-vocabulary.mjs 写盘，
// scripts/test-clinical-vocabulary-slices.mjs 用同一函数核对盘上产物——生成规则只此一份。
//
// 产物：
//   clinical-vocabulary-derived.json           全量（病位/病性/证候轴 + 下列三组），语义与 2026-08-04 起不变；
//   clinical-vocabulary-populations.json       人群限定词（全量里 populations 段的逐字切片）；
//   clinical-vocabulary-blanket-answers.json   M02 整句总括回答形态（blanketAnswerForms 段的逐字切片）；
//   clinical-vocabulary-patient-prohibitions.json 患者随访/调护文本禁述词（patientInstructionProhibitions 段的逐字切片）。
//
// 为什么切片（2026-12-13 G7）：医生页面只用到人群词与总括回答，却因整份全量（~1MB，其中证候轴 ~650KB）
// 被打进前端包。切片不是另一份规则：三个小文件的内容直接取自同一个 output 对象的同名字段，
// 测试逐字段核对切片 ≡ 全量对应段。

/** 词条的全部可匹配写法:规范名 + 别名。去空去重,长词在前(避免短词吃掉长词)。 */
function surfaceForms(row) {
  return [...new Set([row.canonical, row.standardTerm, ...(row.aliases || [])].filter(
    (value) => typeof value === "string" && value.trim().length > 0,
  ))].sort((a, b) => b.length - a.length);
}

const rowsOf = (doc) => (Array.isArray(doc) ? doc : doc.entries || doc.terms || Object.values(doc).find(Array.isArray) || []);

function groupedTerms(source) {
  return Object.fromEntries(
    Object.entries(source.groups).map(([group, spec]) => [
      group,
      [...new Set((spec.terms || []).filter((t) => typeof t === "string" && t.trim()))]
        .sort((a, b) => b.length - a.length),
    ]),
  );
}

export const CLINICAL_VOCABULARY_FILE = "clinical-vocabulary-derived.json";

/**
 * 切片登记：文件名 → 取自全量 output 的字段与计数前缀。只登记字段名，不登记内容。
 */
export const CLINICAL_VOCABULARY_SLICES = Object.freeze({
  "clinical-vocabulary-populations.json": Object.freeze({
    slice: "populations",
    sourceKey: "populations",
    fields: Object.freeze(["populations", "populationSourceNote"]),
    countPrefix: "population_",
  }),
  "clinical-vocabulary-blanket-answers.json": Object.freeze({
    slice: "blanketAnswerForms",
    sourceKey: "blanketAnswerForms",
    fields: Object.freeze(["blanketAnswerForms", "blanketAnswerFormNote"]),
    countPrefix: "blanket_",
  }),
  "clinical-vocabulary-patient-prohibitions.json": Object.freeze({
    slice: "patientInstructionProhibitions",
    sourceKey: "patientInstructionProhibitions",
    fields: Object.freeze(["patientInstructionProhibitions", "patientInstructionProhibitionNote"]),
    countPrefix: "prohibition_",
  }),
});

/** 由全量 output 取出一个切片对象（纯投影，不改写任何词）。 */
export function clinicalVocabularySlice(output, spec) {
  return {
    schemaVersion: "tcm-cdss-clinical-vocabulary-slice-v1",
    slice: spec.slice,
    derivedFrom: CLINICAL_VOCABULARY_FILE,
    generatedFrom: { [spec.sourceKey]: output.generatedFrom[spec.sourceKey] },
    counts: Object.fromEntries(Object.entries(output.counts).filter(([key]) => key.startsWith(spec.countPrefix))),
    ...Object.fromEntries(spec.fields.map((field) => [field, output[field]])),
  };
}

const serialize = (value) => `${JSON.stringify(value, null, 1)}\n`;

/**
 * @param {(name: string) => any} read 读取 src/data 下的受治理 JSON
 * @returns {{ output: object, files: Record<string, string> }} files: 文件名 → 应写入的完整文本
 */
export function buildClinicalVocabulary(read) {
  const locations = rowsOf(read("tcm-location-lexicon.json"));
  const natures = rowsOf(read("tcm-nature-lexicon.json"));
  const syndromes = rowsOf(read("tcm-syndrome-lexicon.json"));

  const locationForms = locations.map((row) => ({ id: row.id, canonical: row.canonical, system: row.system || null, forms: surfaceForms(row) }));
  const natureForms = natures.map((row) => ({ id: row.id, canonical: row.canonical, kind: row.kind || null, forms: surfaceForms(row) }));

  // 证候 → 轴分解。词表里 2060 条证候每条都带 locations/natures,这正是各模块手写
  // 「气血亏虚 → {气虚,血虚}」这类映射时重复造的轮子。只收录真正带轴的条目。
  const syndromeAxes = {};
  for (const row of syndromes) {
    const locs = (row.locations || []).filter(Boolean);
    const nats = (row.natures || []).filter(Boolean);
    if (locs.length === 0 && nats.length === 0) continue;
    for (const form of surfaceForms(row)) {
      // 同名冲突时保留轴更具体(轴数更多)的那条:粗粒度类目词不应覆盖具体证候。
      const existing = syndromeAxes[form];
      if (existing && existing.locations.length + existing.natures.length >= locs.length + nats.length) continue;
      syndromeAxes[form] = { id: row.id, locations: locs, natures: nats };
    }
  }

  // 人群限定词。受治理证候/治则词表按**术语分类学**组织(病因/脏腑/气血…),不含科别与生理
  // 阶段维度,人群词无法从它们派生;因此它有一份专属的受治理源文件——集中、带 basis、可审核,
  // 代码内不得再手写(守卫测试拦截)。
  const populationSource = read("tcm-population-scope.source.json");
  const populationForms = groupedTerms(populationSource);

  // 患者随访/调护文本的禁述词。M05 临床内容交给模型撰写后，「不得变成第二张处方」这条边界
  // 必须可审核——它的失败方向不安全（漏收一个词等于放行，而不是回落模板），不能写在代码里。
  const prohibitionSource = read("tcm-patient-instruction-prohibitions.source.json");
  const patientInstructionProhibitions = groupedTerms(prohibitionSource);

  // M02 整句总括回答形态（语言学构词层）。整句枚举集合按判据分层走确定性映射，
  // 词表不得写在代码里（2026-08-26，守卫测试拦截后迁入）。
  const blanketSource = read("tcm-blanket-answer-forms.source.json");
  const blanketAnswerForms = groupedTerms(blanketSource);

  const output = {
    schemaVersion: "tcm-cdss-clinical-vocabulary-v1",
    generatedFrom: {
      locations: "tcm-location-lexicon.json",
      natures: "tcm-nature-lexicon.json",
      syndromes: "tcm-syndrome-lexicon.json",
      populations: "tcm-population-scope.source.json",
      patientInstructionProhibitions: "tcm-patient-instruction-prohibitions.source.json",
      blanketAnswerForms: "tcm-blanket-answer-forms.source.json",
    },
    counts: {
      locations: locationForms.length,
      natures: natureForms.length,
      syndromeAxes: Object.keys(syndromeAxes).length,
      ...Object.fromEntries(Object.entries(populationForms).map(([k, v]) => [`population_${k}`, v.length])),
      ...Object.fromEntries(Object.entries(patientInstructionProhibitions).map(([k, v]) => [`prohibition_${k}`, v.length])),
      ...Object.fromEntries(Object.entries(blanketAnswerForms).map(([k, v]) => [`blanket_${k}`, v.length])),
    },
    locations: locationForms,
    natures: natureForms,
    syndromeAxes,
    populations: populationForms,
    populationSourceNote: populationSource.note,
    patientInstructionProhibitions,
    patientInstructionProhibitionNote: prohibitionSource.note,
    blanketAnswerForms,
    blanketAnswerFormNote: blanketSource.note,
  };

  const files = { [CLINICAL_VOCABULARY_FILE]: serialize(output) };
  for (const [file, spec] of Object.entries(CLINICAL_VOCABULARY_SLICES)) {
    files[file] = serialize(clinicalVocabularySlice(output, spec));
  }
  return { output, files };
}
