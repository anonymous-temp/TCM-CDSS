import assert from "node:assert/strict";

const {
  LINEAGE_CARDS,
  LINEAGE_GROUP_DEFINITIONS,
  LINEAGE_QUESTION_STRATEGIES,
  LINEAGE_SAFETY_OBEDIENCE,
  getLineageCard,
  getLineageQuestionStrategy,
  resolveLineageCode,
} = await import("../src/lib/tcm-lineages.ts");

const LEGACY_ALIASES = {
  unrestricted: ["", "不限定", "循证安全优先"],
  "classical-formula": ["经方", "经方思路", "经典方证", "经典方证对应"],
  "warm-disease": ["温病", "卫气营血", "三焦辨证"],
  "nourish-yin-danxi": ["滋阴", "丹溪", "朱丹溪", "相火", "阴虚"],
  "warm-tonify": ["温补", "温补学派", "温补派", "肾命学派"],
  "support-yang": ["扶阳", "扶阳学派", "扶阳派", "火神", "火神派", "郑钦安"],
  "spleen-stomach": ["脾胃学派", "东垣学派", "补土派", "补土学派", "李东垣", "李杲", "脾胃论", "《脾胃论》"],
};

// 2026-08-07 下线的卡及仍应按默认档处理的旧称。脾胃学派恢复后仍须明确选派。
// 这些名字必须落到默认档，而不是解析出一个卡片表里已经没有的 code。
const RETIRED_LINEAGE_INPUTS = [
  "empirical-formula", "时方", "验方", "临床经验方",
  "脾胃", "补土", "东垣", "脾胃不适", "脾胃虚弱",
  "menghe", "孟河", "孟河医派",
  "lingnan", "岭南", "岭南医派", "暑湿",
  "haipai", "海派", "海派中医",
  "institution-first", "院内", "院内方案优先",
  "gongxie", "攻邪", "攻下",
  "hanliang", "寒凉", "清热解毒",
];

const SEMVER = /^\d+\.\d+\.\d+$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const expectedGroups = ["default", "classic", "school"];

function isRealIsoDate(value) {
  if (!ISO_DATE.test(value)) return false;
  return new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;
}

function assertNonEmptyText(value, path) {
  assert.equal(typeof value, "string", `${path} must be a string`);
  assert.ok(value.trim(), `${path} must not be empty`);
}

assert.deepEqual(Object.keys(LINEAGE_GROUP_DEFINITIONS).sort(), expectedGroups.sort());
for (const group of expectedGroups) {
  assertNonEmptyText(LINEAGE_GROUP_DEFINITIONS[group].label, `group.${group}.label`);
  assertNonEmptyText(LINEAGE_GROUP_DEFINITIONS[group].definition, `group.${group}.definition`);
}

assert.equal(LINEAGE_CARDS.length, Object.keys(LEGACY_ALIASES).length);
assert.equal(new Set(LINEAGE_CARDS.map((card) => card.code)).size, LINEAGE_CARDS.length, "lineage codes must be unique");

for (const card of LINEAGE_CARDS) {
  const prefix = `lineage.${card.code}`;
  assert.ok(expectedGroups.includes(card.group), `${prefix}.group must use the governed axis`);
  assert.ok(["academic_lineage", "source_preference", "operational"].includes(card.cardNature), `${prefix}.cardNature is invalid`);
  assert.deepEqual(card.aliases, LEGACY_ALIASES[card.code], `${prefix}.aliases changed`);

  assert.ok(Array.isArray(card.provenance.representativePhysicians), `${prefix}.provenance.representativePhysicians must be an array`);
  assert.ok(Array.isArray(card.provenance.representativeWorks), `${prefix}.provenance.representativeWorks must be an array`);
  assert.ok(card.provenance.representativeWorks.length > 0, `${prefix} must disclose at least one work, textbook, or governing source`);
  card.provenance.representativePhysicians.forEach((value, index) => assertNonEmptyText(value, `${prefix}.provenance.representativePhysicians[${index}]`));
  card.provenance.representativeWorks.forEach((value, index) => assertNonEmptyText(value, `${prefix}.provenance.representativeWorks[${index}]`));
  assertNonEmptyText(card.provenance.lineageSummary, `${prefix}.provenance.lineageSummary`);

  assert.match(card.governance.schemaVersion, SEMVER, `${prefix}.governance.schemaVersion must be semver`);
  assert.match(card.governance.cardVersion, SEMVER, `${prefix}.governance.cardVersion must be semver`);
  assert.ok(["draft", "in_review", "active", "retired"].includes(card.governance.status), `${prefix}.governance.status is invalid`);
  assertNonEmptyText(card.governance.author.id, `${prefix}.governance.author.id`);
  assertNonEmptyText(card.governance.author.displayName, `${prefix}.governance.author.displayName`);
  assert.ok(card.governance.reviewedBy.length > 0, `${prefix}.governance.reviewedBy must identify a reviewer`);
  for (const reviewer of card.governance.reviewedBy) {
    assertNonEmptyText(reviewer.id, `${prefix}.governance.reviewedBy.id`);
    assertNonEmptyText(reviewer.displayName, `${prefix}.governance.reviewedBy.displayName`);
  }
  assert.ok(isRealIsoDate(card.governance.reviewedAt), `${prefix}.governance.reviewedAt must be a real ISO date`);
  assert.ok(isRealIsoDate(card.governance.effectiveAt), `${prefix}.governance.effectiveAt must be a real ISO date`);
  assert.ok(card.governance.reviewedAt <= card.governance.effectiveAt, `${prefix} cannot take effect before review`);

  assert.equal(card.safetyObedience, LINEAGE_SAFETY_OBEDIENCE, `${prefix} must retain the global safety-obedience declaration`);
  assert.ok(card.cautions.length > 0, `${prefix}.cautions must retain card-specific safety boundaries`);

  if (card.cardNature === "academic_lineage") {
    assert.ok(card.provenance.representativePhysicians.length > 0, `${prefix} academic provenance requires representative physicians`);
    assert.ok(card.provenance.representativeWorks.length > 0, `${prefix} academic provenance requires representative works`);
  }

  assert.equal(resolveLineageCode(card.code), card.code, `${prefix} code no longer resolves`);
  assert.equal(getLineageCard(card.code).code, card.code, `${prefix} card lookup changed`);
  assert.equal(getLineageQuestionStrategy(card.code).lineageCode, card.code, `${prefix} question strategy changed`);
  assert.equal(LINEAGE_QUESTION_STRATEGIES[card.code]?.lineageCode, card.code, `${prefix} strategy registry is incomplete`);

  for (const alias of LEGACY_ALIASES[card.code]) {
    assert.equal(resolveLineageCode(alias), card.code, `${prefix} legacy alias ${JSON.stringify(alias)} no longer resolves`);
  }
}

assert.equal(getLineageCard("classical-formula").cardNature, "source_preference", "经方 must be disclosed as a source preference, not a single school");
assert.deepEqual(getLineageCard("warm-tonify").provenance.representativePhysicians, ["薛己", "孙一奎", "赵献可", "张景岳", "李中梓"]);
assert.deepEqual(getLineageCard("support-yang").provenance.representativeWorks, ["《医理真传》", "《医法圆通》", "《伤寒恒论》"]);
assert.equal(resolveLineageCode("warm-tonify-yang"), "warm-tonify", "旧合并 code 只作输入兼容并迁移到温补，不得继续成为公开卡片");
assert.equal(resolveLineageCode("温补/扶阳思路"), "warm-tonify", "旧合并中文名按同一兼容策略迁移");
assert.equal(resolveLineageCode("扶阳"), "support-yang");
assert.equal(resolveLineageCode("火神派"), "support-yang");
assert.equal(resolveLineageCode("温补学派"), "warm-tonify");
assert.equal(resolveLineageCode("温阳"), "unrestricted", "温阳是治法词，不能单凭该词猜成某一学派");
assert.equal(resolveLineageCode("既想温补又想扶阳"), "unrestricted", "除已发布旧值外，同时声称两派的自由文本不得靠卡片顺序猜选");
for (const ambiguous of ["温补学派 support-yang", "warm-tonify 扶阳学派", "support-yang 温补派"]) {
  assert.equal(resolveLineageCode(ambiguous), "unrestricted", `中英文混合双流派声明不得静默猜选：${ambiguous}`);
}
assert.equal(resolveLineageCode(undefined), "unrestricted");
assert.equal(resolveLineageCode("未知流派"), "unrestricted");

// 归一结果必须落在真实卡片集合内。上一版曾出现「resolveLineageCode 返回 gongxie，
// 而 LINEAGE_CARDS 里已经没有 gongxie，getLineageCard 静默兜回第 0 张卡」的形状——
// 归一出来的 code 和实际生效的卡不是同一个东西，是本项目反复出现的「两处各写各的」。
const CARD_CODES = new Set(LINEAGE_CARDS.map((card) => card.code));
const strayResolutions = [];
for (const input of [...RETIRED_LINEAGE_INPUTS, "未知流派", "随便写点什么", "school", "TCM"]) {
  const resolved = resolveLineageCode(input);
  if (!CARD_CODES.has(resolved)) strayResolutions.push(`${input} → ${resolved}`);
}
assert.deepEqual(strayResolutions, [], `resolveLineageCode 归一出了卡片表里不存在的 code：\n  ${strayResolutions.join("\n  ")}`);

const retiredStillResolving = RETIRED_LINEAGE_INPUTS
  .map((input) => [input, resolveLineageCode(input)])
  .filter(([, resolved]) => resolved !== "unrestricted");
assert.deepEqual(
  retiredStillResolving.map(([input, resolved]) => `${input} → ${resolved}`),
  [],
  "已下线流派必须落到默认档 unrestricted",
);

// 问诊策略注册表不得留下没有卡片的孤儿条目（反向：卡片必须有策略，已在上面逐卡断言）。
assert.deepEqual(
  Object.keys(LINEAGE_QUESTION_STRATEGIES).filter((code) => !CARD_CODES.has(code)),
  [],
  "LINEAGE_QUESTION_STRATEGIES 里有卡片表中已不存在的流派",
);

// ── 2026-10-12：卡面逐字段有出处，审核信息如实 ────────────────────────────────────────
// 卡片曾写着「中医临床安全审核角色 / 药事安全审核角色于 2026-07-12 审核」，但从未有人以这两个角色审过；
// 扶阳卡四个代表方全是仲景/宋代方，丹溪卡四个代表方只有大补阴丸是丹溪方。现在学派卡逐字段按原典与
// 教材核对，出处存在 tcm-lineage-card-evidence.source.json；这里钉住卡面与出处记录逐字一致，改卡面必须同时改出处。
{
  const { readFileSync } = await import("node:fs");
  const evidence = JSON.parse(readFileSync(new URL("../src/data/tcm-lineage-card-evidence.source.json", import.meta.url), "utf8"));
  const catalog = JSON.parse(readFileSync(new URL("../src/data/tcm-formula-governed-catalog.json", import.meta.url), "utf8")).entries;
  const catalogNames = new Set(catalog.flatMap((entry) => [entry.name, entry.displayName].filter(Boolean)));
  const FIELDS = ["representativePhysicians", "representativeWorks", "lineageSummary", "coreTheory", "dxEmphasis", "formulaStyle",
    "representativeFormulas", "herbTendency", "modificationStyle", "applicability", "cautions"];
  const fieldValue = (card, field) => (field in card.provenance ? card.provenance[field] : card[field]);
  const schoolCards = LINEAGE_CARDS.filter((card) => card.code !== "unrestricted");
  assert.deepEqual(Object.keys(evidence.lineages).sort(), schoolCards.map((card) => card.code).sort(), "每张学派卡都要有出处记录");
  for (const card of schoolCards) {
    const record = evidence.lineages[card.code];
    for (const field of FIELDS) {
      const entry = record.fields[field];
      assert.ok(entry, `${card.code}.${field} 缺出处记录`);
      assert.deepEqual(fieldValue(card, field), entry.value, `${card.code}.${field} 卡面与出处记录不一致（改卡面必须同时改出处）`);
      assert.ok(entry.sources.length > 0, `${card.code}.${field} 没有出处`);
      for (const source of entry.sources) {
        assert.ok(typeof source.quote === "string" && source.quote.length >= 4, `${card.code}.${field} 出处缺逐字引文`);
        assert.ok(source.url || (source.localFile && Number.isInteger(source.line)), `${card.code}.${field} 出处缺 url 或 原典文件+行号`);
      }
    }
    const strategy = getLineageQuestionStrategy(card.code);
    for (const key of ["inquiryFocus", "syndromeAnchors", "contraindicationBoundaries"]) {
      assert.deepEqual(strategy[key], record.questionStrategy[key].value, `${card.code} 问诊策略 ${key} 与出处记录不一致`);
      assert.ok(record.questionStrategy[key].sources.length > 0, `${card.code} 问诊策略 ${key} 没有出处`);
    }
    // 代表方会进 M03/M04 提示词：必须是目录里真实存在的单方名，不能写「A合B」这类合方写法。
    for (const formula of card.representativeFormulas) {
      assert.ok(!/合/.test(formula.replace(/[合][欢]/g, "")), `${card.code} 代表方写成了合方：${formula}`);
      assert.ok(catalogNames.has(formula), `${card.code} 代表方不在受治理目录：${formula}`);
    }
  }
  // 丹溪卡曾把非丹溪方当代表方（知柏地黄丸出《医方考》/《医宗金鉴》，滋阴降火汤是同名异方，均非丹溪方）。
  for (const wrong of ["知柏地黄丸", "滋阴降火汤", "二陈汤合越鞠丸"]) {
    assert.ok(!getLineageCard("nourish-yin-danxi").representativeFormulas.includes(wrong), `丹溪卡代表方不得含 ${wrong}`);
  }
  assert.ok(getLineageCard("support-yang").representativeFormulas.includes("潜阳丹"), "扶阳卡代表方必须含郑钦安自制方");
  for (const card of LINEAGE_CARDS) {
    for (const reviewer of card.governance.reviewedBy) {
      assert.ok(!["tcm-clinical-safety-review", "medication-safety-review"].includes(reviewer.id), `${card.code} 仍声称由从未存在的审核角色审核`);
      assert.match(reviewer.displayName, /无执业医师签字/, `${card.code} 审核信息必须如实写明没有执业医师签字`);
    }
  }
}

console.log(JSON.stringify({ cards: LINEAGE_CARDS.length, legacyAliases: Object.values(LEGACY_ALIASES).flat().length, failures: 0 }));
