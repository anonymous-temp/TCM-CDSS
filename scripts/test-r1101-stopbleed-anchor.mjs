// 第七十九轮止血 G2：辨证锚定不替模型下判断。
// 近似教材行改名（withTextbookSyndromeName -> textbookNearestRow）仅当模型自己写的推荐方向点到了该行代表方之一时才触发；
// 模型未点方（自拟/辨证组方）或点的是别的方，不改证名、不换治法、不锁未点到的方。
import assert from "node:assert/strict";
import { ts } from "./lineage-entries/normalize.mjs";

const provenance = ts("@/lib/tcm-formula-provenance.ts");
const textbook = ts("@/lib/tcm-textbook-syndromes.ts");
const jingfang = ts("@/lib/jingfang-patterns.ts");
const neutralPolicy = ts("@/lib/m03-disease-neutral-policy.ts");

let count = 0;
let failed = 0;
async function check(name, fn) {
  count += 1;
  try {
    await fn();
    console.log(`ok ${count} - ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`not ok ${count} - ${name}\n${error?.stack || error}`);
  }
}

function makeDiagnoseInput({
  disease,
  syndrome,
  method,
  direction,
  basis,
  rationale,
  locations = [],
  principle = "辨证施治",
}) {
  const basisList = basis?.length ? basis : [`${disease}表现`];
  return {
    schemaVersion: "v2",
    stage: "diagnose",
    overview: {
      tcmDiseaseName: disease,
      primarySyndrome: syndrome,
      primarySyndromeResolution: "bounded",
      primarySyndromeBasis: basisList,
      secondarySyndromes: [],
      tcmDiagnosticRationale: rationale ?? `患者见${basisList.join("、")}，属${syndrome}。`,
      recommendedFormulaDirection: direction,
    },
    pathogenesis: {
      locationDifferentiation: { items: locations, details: [] },
      natureDifferentiation: { items: [], rootDeficiency: [], branchExcess: [] },
      chain: [{
        patientFact: basisList[0],
        syndromeEvidence: basisList.join("，"),
        pathogenesis: syndrome,
        therapyDirection: method,
      }],
      uncertainties: [],
    },
    therapy: { overallPrinciple: principle, overallMethod: method, subTherapies: [] },
    westernDiagnosis: { primary: { name: "待查" } },
    formula: {},
    nonPharma: {},
    management: {},
  };
}

const ALL_DISEASES = [...new Set([
  ...textbook.textbookDiseaseNamesForCase({ sex: "女", ageYears: 30 }),
  ...textbook.textbookDiseaseNamesForCase({ sex: "男", ageYears: 30 }),
  ...textbook.textbookDiseaseNamesForCase({ sex: "女", ageYears: 5 }),
  ...textbook.textbookDiseaseNamesForCase({ sex: "男", ageYears: 5 }),
])].sort((a, b) => a.localeCompare(b, "zh-Hans-CN"));

const BIZHENG_REPRO_INPUT = {
  schemaVersion: "v2",
  stage: "diagnose",
  overview: {
    tcmDiseaseName: "痹证",
    primarySyndrome: "经络痹阻证",
    primarySyndromeResolution: "bounded",
    primarySyndromeBasis: ["右膝关节疼痛", "伴行走受限"],
    secondarySyndromes: [],
    tcmDiagnosticRationale: "右膝关节疼痛、行走受限，为膝部经络气血痹阻、不通则痛，故属经络痹阻证；寒热喜恶、舌象脉象均未记录，寒热虚实待四诊补充后确定。",
    recommendedFormulaDirection: "按已锁定病机与治法辨证组方",
  },
  pathogenesis: {
    locationDifferentiation: { items: ["经络", "膝"], details: [] },
    natureDifferentiation: { items: [], rootDeficiency: [], branchExcess: [] },
    chain: [{
      patientFact: "右膝关节疼痛",
      syndromeEvidence: "伴行走受限",
      pathogenesis: "膝部经络气血痹阻，不通则痛",
      therapyDirection: "通络止痛",
    }],
    uncertainties: [],
  },
  therapy: { overallPrinciple: "实则泻之", overallMethod: "通络止痛，蠲痹和络", subTherapies: [] },
  westernDiagnosis: { primary: { name: "膝关节痛待查" } },
  formula: {},
  nonPharma: {},
  management: {},
};
const BIZHENG_REPRO_RECORD = "主诉：右膝关节疼痛3年\n现病史：患者3年前出现右膝关节疼痛，伴行走受限。\n患者年龄：70岁\n患者性别：女";

// ───── 1 真实流量最小复现（痹证·经络痹阻证） ─────
await check("1.1 最小复现：痹证·经络痹阻证自拟方向不被改成着痹、不换治法、不锁薏苡仁汤、病名不带（着痹）", () => {
  const out = provenance.withDeterministicFormulaReferences(BIZHENG_REPRO_INPUT, BIZHENG_REPRO_RECORD, "unrestricted");
  assert.equal(out.overview.tcmDiseaseName, "痹证");
  assert.equal(out.overview.primarySyndrome, "经络痹阻证");
  assert.equal(out.therapy.overallMethod, "通络止痛，蠲痹和络");
  assert.equal(out.overview.recommendedFormulaDirection, "按已锁定病机与治法辨证组方");
  assert.deepEqual(out.overview.recommendedFormulaNames, []);
  assert.equal(out.overview.tcmDiagnosticRationale, BIZHENG_REPRO_INPUT.overview.tcmDiagnosticRationale);
  assert.equal(textbook.diseaseNameWithRecordSubtype(out.overview.tcmDiseaseName, BIZHENG_REPRO_RECORD), "痹证");
  assert.equal(textbook.subtypeImpliedBySyndrome(out.overview.tcmDiseaseName, out.overview.primarySyndrome, out.overview.recommendedFormulaDirection), undefined);
  assert.equal(textbook.withTextbookSubtypeSyndromeNames(out.overview, BIZHENG_REPRO_RECORD).tcmDiseaseName, "痹证");
});

await check("1.2 对照：同一痹证输入若模型自己点了薏苡仁汤加减，两个独立信号一致才归一到着痹", () => {
  const withRowFormula = {
    ...BIZHENG_REPRO_INPUT,
    overview: { ...BIZHENG_REPRO_INPUT.overview, recommendedFormulaDirection: "薏苡仁汤加减" },
  };
  const out = provenance.withDeterministicFormulaReferences(withRowFormula, BIZHENG_REPRO_RECORD, "unrestricted");
  assert.equal(out.overview.primarySyndrome, "着痹");
  assert.ok(out.overview.recommendedFormulaNames.includes("薏苡仁汤"));
});

// ───── 2 同方异写、合方行、否定与自拟守卫 ─────
await check("2.1 栝蒌/瓜蒌/栝楼异写与合方行（A合B点到任一首即算）", () => {
  const row = textbook.textbookRowForSyndrome("胸痹", "痰浊闭阻证");
  assert.ok(row && row.formulas.includes("栝蒌薤白半夏汤") && row.formulas.includes("涤痰汤"));
  const syn = "痰浊内阻证";
  const basis = ["胸闷重而心痛微", "痰多气短", "肢体沉重"];
  const record = `主诉：胸闷3天\n现病史：${basis.join("，")}。`;
  assert.equal(textbook.textbookRowForSyndrome("胸痹", syn), undefined);
  assert.equal(textbook.textbookNearestRow("胸痹", syn, row.therapy, basis.join("，"), [])?.id, row.id);

  for (const dir of [
    "栝蒌薤白半夏汤加减",
    "瓜蒌薤白半夏汤加减",
    "栝楼薤白半夏汤加减",
    "涤痰汤加减",
    "瓜蒌薤白半夏汤合涤痰汤加减",
  ]) {
    const out = provenance.withDeterministicFormulaReferences(
      makeDiagnoseInput({ disease: "胸痹", syndrome: syn, method: row.therapy, direction: dir, basis }),
      record,
      "unrestricted",
    );
    assert.equal(out.overview.primarySyndrome, "痰浊闭阻证", `方向「${dir}」应归一`);
  }

  for (const dir of ["按已锁定病机与治法辨证组方", "血府逐瘀汤加减", "不宜用瓜蒌薤白半夏汤，按已锁定病机与治法辨证组方", "自拟涤痰汤"]) {
    const out = provenance.withDeterministicFormulaReferences(
      makeDiagnoseInput({ disease: "胸痹", syndrome: syn, method: row.therapy, direction: dir, basis }),
      record,
      "unrestricted",
    );
    assert.equal(out.overview.primarySyndrome, syn, `方向「${dir}」不应改证名`);
    assert.equal(out.therapy.overallMethod, row.therapy, `方向「${dir}」不应改治法`);
  }
});

await check("2.2 汤/丸/散异写与目录同方别名（知柏地黄汤↔知柏地黄丸/散、四妙散↔四妙丸）", () => {
  const koumi = textbook.textbookRowForSyndrome("经行口糜", "阴虚火旺证");
  assert.ok(koumi && koumi.formulas.includes("知柏地黄汤"));
  const koumiSyn = "阴虚热盛证";
  const koumiBasis = ["经行口舌生疮", "五心烦热", "口燥咽干"];
  assert.equal(textbook.textbookNearestRow("经行口糜", koumiSyn, koumi.therapy, koumiBasis.join("，"), [])?.id, koumi.id);
  for (const dir of ["知柏地黄汤加减", "知柏地黄丸加减", "知柏地黄散加减"]) {
    const out = provenance.withDeterministicFormulaReferences(
      makeDiagnoseInput({ disease: "经行口糜", syndrome: koumiSyn, method: koumi.therapy, direction: dir, basis: koumiBasis }),
      `主诉：经行口疮\n现病史：${koumiBasis.join("，")}。`,
      "unrestricted",
    );
    assert.equal(out.overview.primarySyndrome, "阴虚火旺证", `方向「${dir}」应归一`);
  }

  const strain = textbook.textbookRowForSyndrome("慢性腰肌劳损", "湿热蕴结");
  assert.ok(strain && strain.formulas.includes("四妙散"));
  const strainSyn = "热湿蕴结证";
  const strainBasis = ["腰部重着疼痛", "局部灼热", "小便短赤"];
  assert.equal(textbook.textbookNearestRow("慢性腰肌劳损", strainSyn, strain.therapy, strainBasis.join("，"), [])?.id, strain.id);
  for (const dir of ["四妙散加减", "四妙丸加减"]) {
    const out = provenance.withDeterministicFormulaReferences(
      makeDiagnoseInput({ disease: "慢性腰肌劳损", syndrome: strainSyn, method: strain.therapy, direction: dir, basis: strainBasis }),
      `主诉：腰痛2周\n现病史：${strainBasis.join("，")}。`,
      "unrestricted",
    );
    assert.equal(out.overview.primarySyndrome, strain.syndromeName, `慢性腰肌劳损方向「${dir}」应归一`);
  }

  const lumbago = textbook.textbookRowForSyndrome("腰痛", "湿热腰痛");
  assert.ok(lumbago && lumbago.formulas.includes("四妙丸"));
  const lumbagoSyn = "热湿腰痛证";
  const lumbagoBasis = ["腰部弛痛", "痛处伴有热感", "小便短赤"];
  assert.equal(textbook.textbookNearestRow("腰痛", lumbagoSyn, lumbago.therapy, lumbagoBasis.join("，"), [])?.id, lumbago.id);
  for (const dir of ["四妙丸加减", "四妙散加减"]) {
    const out = provenance.withDeterministicFormulaReferences(
      makeDiagnoseInput({ disease: "腰痛", syndrome: lumbagoSyn, method: lumbago.therapy, direction: dir, basis: lumbagoBasis }),
      `主诉：腰痛2周\n现病史：${lumbagoBasis.join("，")}。`,
      "unrestricted",
    );
    assert.equal(out.overview.primarySyndrome, lumbago.syndromeName, `腰痛方向「${dir}」应归一`);
  }
});

// ───── 3 既有分支不变（exactRow、经方方证、中性白名单、textbookNearestRow 本体） ─────
await check("3.1 exactRow（只差证/型后缀）即使模型自拟也照旧锚定；经方方证与 textbookNearestRow 默认行为不变", () => {
  const exactOut = provenance.withDeterministicFormulaReferences(
    makeDiagnoseInput({
      disease: "头痛",
      syndrome: "血虚头痛证",
      method: "养血和络止痛",
      direction: "按已锁定病机与治法辨证组方",
      basis: ["头痛隐隐", "面色苍白"],
    }),
    "主诉：头痛2月\n现病史：头痛隐隐，面色苍白。",
    "unrestricted",
  );
  assert.equal(exactOut.overview.primarySyndrome, "血虚头痛");
  assert.equal(exactOut.overview.recommendedFormulaDirection, "加味四物汤加减");
  assert.equal(exactOut.therapy.overallMethod, "滋阴养血，和络止痛");

  const exactLocked = provenance.withDeterministicFormulaReferences(
    makeDiagnoseInput({
      disease: "痹证",
      syndrome: "着痹",
      method: "除湿通络",
      direction: "按已锁定病机与治法辨证组方",
      basis: ["肢体关节重着酸痛", "痛有定处"],
    }),
    "主诉：右膝关节重着酸痛3年",
    "unrestricted",
  );
  assert.ok(exactLocked.overview.recommendedFormulaNames.includes("薏苡仁汤"));

  const jfpOut = provenance.withDeterministicFormulaReferences(
    makeDiagnoseInput({
      disease: "感冒",
      syndrome: "太阳中风证",
      method: "解肌发表，调和营卫",
      direction: "桂枝汤加减",
      basis: ["恶风", "发热", "汗出"],
    }),
    "主诉：发热恶风汗出2天",
    "unrestricted",
  );
  assert.equal(jfpOut.overview.primarySyndrome, "太阳中风证");

  const directNearest = textbook.textbookNearestRow(
    "痹证",
    "经络痹阻证",
    "通络止痛，蠲痹和络",
    "右膝关节疼痛，伴行走受限",
    ["经络", "膝"],
  );
  assert.equal(directNearest?.syndromeName, "着痹", "textbookNearestRow 本体打分与默认行为未改动");
});

// ───── 4 属性测试 P5（不替模型选方改证） ─────
await check("4.1 P5 属性测试：全教材 370 病 × 3 种证名扰动 × 2 种未点该行代表方的方向，均不改证名/治法、不锁未点到的方", () => {
  const natureRe = /寒|热|火|湿|痰|瘀|燥|毒|虚|亏|不足|衰|阴|阳|血|食|饮|风/gu;
  const neutralHeads = ["经络", "气机", "脉络"];
  const neutralTails = ["痹阻", "不和", "失调"];
  const fallbackFormulas = ["二陈汤", "四君子汤", "保和丸", "逍遥散"];

  const stripNature = (name) => {
    const core = name.replace(/(?:证候|证型|证|型)$/u, "").replace(natureRe, "");
    return core.length >= 2 ? `${core}证` : null;
  };
  const makeNeutral = (idx) => `${neutralHeads[idx % neutralHeads.length]}${neutralTails[Math.floor(idx / neutralHeads.length) % neutralTails.length]}证`;
  const swapPrefix = (rows, idx) => {
    if (rows.length < 2) return null;
    const cur = rows[idx].syndromeName;
    if (cur.length < 3) return null;
    for (let offset = 1; offset < rows.length; offset += 1) {
      const other = rows[(idx + offset) % rows.length].syndromeName;
      if (other.length >= 2 && other.slice(0, 2) !== cur.slice(0, 2)) {
        const candidate = `${other.slice(0, 2)}${cur.slice(2)}`;
        if (candidate !== cur && candidate !== other) return candidate;
      }
    }
    return null;
  };
  const pickOtherFormula = (rows, row, excludedFormulas) => {
    const isExcluded = (f) => excludedFormulas.some((ex) => provenance.sameGovernedFormula(f, ex));
    for (const other of rows) {
      if (other.id === row.id) continue;
      for (const f of other.formulas) {
        if (f && !isExcluded(f)) return f;
      }
    }
    return fallbackFormulas.find((f) => !isExcluded(f)) || "二陈汤";
  };

  let checked = 0;
  let diseaseCovered = 0;
  const violations = [];

  // 先核对最小真实复现例，反证时保证首例即含痹证例。
  {
    checked += 1;
    const out = provenance.withDeterministicFormulaReferences(BIZHENG_REPRO_INPUT, BIZHENG_REPRO_RECORD, "unrestricted");
    if (
      out.overview.primarySyndrome !== "经络痹阻证" ||
      out.therapy.overallMethod !== "通络止痛，蠲痹和络" ||
      (out.overview.recommendedFormulaNames || []).length > 0
    ) {
      violations.push({
        disease: "痹证",
        kind: "real_repro",
        modelSyndrome: "经络痹阻证",
        direction: "按已锁定病机与治法辨证组方",
        outSyndrome: out.overview.primarySyndrome,
        outMethod: out.therapy.overallMethod,
        outLocked: out.overview.recommendedFormulaNames || [],
      });
    }
  }

  for (const disease of ALL_DISEASES) {
    const seen = new Set();
    const rows = textbook.textbookFormulaRowsForDisease(disease).filter((r) => !seen.has(r.id) && seen.add(r.id));
    if (!rows.length) continue;
    diseaseCovered += 1;
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      const manifests = String(row.manifestations || "").split(/[，,。；;]/u).map((s) => s.trim()).filter(Boolean).slice(0, 3);
      const evidence = manifests.join("，") || `${disease}表现`;
      const record = `主诉：${manifests[0] || disease}1周\n现病史：${evidence}。\n患者年龄：45岁\n患者性别：女`;
      const variants = [
        { kind: "strip_nature", syndrome: stripNature(row.syndromeName), method: row.therapy },
        { kind: "neutral", syndrome: makeNeutral(i), method: "通络止痛，调和气血" },
        { kind: "swap_prefix", syndrome: swapPrefix(rows, i), method: row.therapy },
      ];
      for (const variant of variants) {
        if (!variant.syndrome) continue;
        if (textbook.textbookRowForSyndrome(disease, variant.syndrome)) continue;
        if (textbook.textbookSubtypeSyndromeDisplay(disease, variant.syndrome, record)?.display) continue;
        const nearest = textbook.textbookNearestRow(disease, variant.syndrome, variant.method, evidence, []);
        const excluded = [...(row.formulas || []), ...(nearest?.formulas || [])];
        const otherFormula = pickOtherFormula(rows, row, excluded);
        const directions = [
          { dirKind: "self_devised", direction: "按已锁定病机与治法辨证组方", named: [] },
          { dirKind: "other_formula", direction: `${otherFormula}加减`, named: [otherFormula] },
        ];
        for (const item of directions) {
          if (textbook.settledTextbookSyndromeName(disease, variant.syndrome, record, item.direction) !== variant.syndrome) continue;
          checked += 1;
          const input = makeDiagnoseInput({
            disease,
            syndrome: variant.syndrome,
            method: variant.method,
            direction: item.direction,
            basis: manifests.length ? manifests : [evidence],
          });
          const out = provenance.withDeterministicFormulaReferences(input, record, "unrestricted");
          const locked = out.overview.recommendedFormulaNames || [];
          const extraLocked = locked.filter((name) => !item.named.some((f) => provenance.sameGovernedFormula(name, f)));
          if (
            out.overview.primarySyndrome !== variant.syndrome ||
            out.therapy.overallMethod !== variant.method ||
            extraLocked.length > 0
          ) {
            violations.push({
              disease,
              kind: variant.kind,
              dirKind: item.dirKind,
              modelSyndrome: variant.syndrome,
              direction: item.direction,
              outSyndrome: out.overview.primarySyndrome,
              outMethod: out.therapy.overallMethod,
              inMethod: variant.method,
              extraLocked,
            });
          }
        }
      }
    }
  }

  assert.ok(diseaseCovered >= 350, `应覆盖全部教材病节，实际 ${diseaseCovered}`);
  assert.ok(checked >= 5000, `P5 生成器样本量过小：${checked}`);
  if (violations.length > 0) {
    const preview = violations.slice(0, 5).map((v) => JSON.stringify(v)).join("\n  ");
    assert.fail(`P5 违规 ${violations.length}/${checked} 条；最小反例：\n  ${preview}`);
  }
  console.log(`  # P5 覆盖 ${diseaseCovered} 个教材病节，共验证 ${checked} 例，违规 0 条`);
});

// ───── 5 属性测试 P6（近义写法 + 方向点到该行代表方时仍然归一） ─────
await check("5.1 P6 属性测试：经典近义例 + 全教材程序化近义证名在方向点到该行代表方时仍归一到教材证名", () => {
  // 5.1a 既有测试中的经典近义写法
  const explicitPairs = [
    { disease: "阳痿", modelSyndrome: "肾阳亏虚证", expected: "命门火衰证", method: "温肾壮阳", basis: ["阳事不举", "腰膝酸软", "畏寒肢冷"], direction: "赞育丹加减" },
    { disease: "胃痛", modelSyndrome: "瘀血停胃证", expected: "瘀血停滞证", method: "化瘀通络，理气和胃", basis: ["胃脘刺痛", "痛有定处"], direction: "失笑散加减" },
    { disease: "胃痛", modelSyndrome: "瘀血停胃证", expected: "瘀血停滞证", method: "化瘀通络，理气和胃", basis: ["胃脘刺痛", "痛有定处"], direction: "丹参饮加减" },
    { disease: "眩晕", modelSyndrome: "湿浊中阻证", expected: "痰湿中阻证", method: "化痰祛湿，健脾和胃", basis: ["眩晕", "头重昏蒙", "胸闷恶心"], direction: "半夏白术天麻汤加减" },
    { disease: "胃痞", modelSyndrome: "湿浊中阻证", expected: "痰湿中阻证", method: "除湿化痰，理气和中", basis: ["脘腹痞满", "闷塞不舒", "痰多"], direction: "二陈平胃散加减" },
  ];
  for (const item of explicitPairs) {
    assert.equal(textbook.textbookRowForSyndrome(item.disease, item.modelSyndrome), undefined, `${item.disease}·${item.modelSyndrome} 不应走 exactRow`);
    const out = provenance.withDeterministicFormulaReferences(
      makeDiagnoseInput({
        disease: item.disease,
        syndrome: item.modelSyndrome,
        method: item.method,
        direction: item.direction,
        basis: item.basis,
      }),
      `主诉：${item.basis[0]}1周\n现病史：${item.basis.join("，")}。`,
      "unrestricted",
    );
    assert.equal(out.overview.primarySyndrome, item.expected, `${item.disease}·${item.modelSyndrome}+${item.direction} 应归一为 ${item.expected}`);
  }

  // 5.1b 全教材程序化生成非 exactRow 近义写法（每个病每行测该行代表方及合方拆首）
  const synonymPairs = [
    ["亏虚", "不足"], ["不足", "亏虚"],
    ["停滞", "内停"], ["内停", "停滞"],
    ["痰湿", "湿浊"], ["湿浊", "痰湿"],
    ["气滞", "气郁"], ["气郁", "气滞"],
    ["血瘀", "瘀血"], ["瘀血", "血瘀"],
    ["炽盛", "亢盛"], ["亢盛", "炽盛"],
    ["蕴结", "内蕴"], ["内蕴", "蕴结"],
    ["阻滞", "停滞"], ["痹阻", "阻络"],
    ["阻络", "痹阻"], ["上扰", "上攻"],
    ["上攻", "上扰"], ["闭阻", "阻滞"],
    ["束表", "袭表"], ["袭表", "束表"],
    ["犯胃", "乘胃"], ["不固", "失固"],
    ["火旺", "热盛"], ["湿热", "热湿"],
    ["风寒", "寒风"], ["气血", "血气"],
  ];

  let checked = 0;
  let rowsCovered = 0;
  let compoundCovered = 0;
  const diseasesCovered = new Set();
  const failures = [];

  for (const disease of ALL_DISEASES) {
    const seen = new Set();
    const rows = textbook.textbookFormulaRowsForDisease(disease).filter((r) => !seen.has(r.id) && seen.add(r.id));
    for (const row of rows) {
      if (!row.formulas.length) continue;
      const manifests = String(row.manifestations || "").split(/[，,。；;]/u).map((s) => s.trim()).filter(Boolean).slice(0, 3);
      const evidence = manifests.join("，") || `${disease}表现`;
      const record = `主诉：${manifests[0] || disease}1周\n现病史：${evidence}。\n患者年龄：45岁\n患者性别：女`;
      let syn = null;
      for (const [from, to] of synonymPairs) {
        if (!row.syndromeName.includes(from)) continue;
        const cand = row.syndromeName.replace(from, to);
        if (cand === row.syndromeName) continue;
        if (textbook.textbookRowForSyndrome(disease, cand)) continue;
        if (textbook.textbookSubtypeSyndromeDisplay(disease, cand, record)?.display) continue;
        if (neutralPolicy.supportedDiseaseNeutralName(disease, record) === cand) continue;
        const near = textbook.textbookNearestRow(disease, cand, row.therapy, evidence, []);
        if (near && near.id === row.id) {
          syn = cand;
          break;
        }
      }
      if (!syn) continue;
      rowsCovered += 1;
      diseasesCovered.add(disease);
      if (row.formulas.length >= 2) compoundCovered += 1;
      const dirs = row.formulas.map((f) => `${f}加减`);
      if (row.formulas.length >= 2) dirs.push(`${row.formulas[0]}合${row.formulas[1]}加减`);
      for (const dir of dirs) {
        if (jingfang.jingfangPatternForSignedSyndrome(syn, dir)) continue;
        if (textbook.settledTextbookSyndromeName(disease, syn, record, dir) !== syn) continue;
        checked += 1;
        const out = provenance.withDeterministicFormulaReferences(
          makeDiagnoseInput({
            disease,
            syndrome: syn,
            method: row.therapy,
            direction: dir,
            basis: manifests.length ? manifests : [evidence],
          }),
          record,
          "unrestricted",
        );
        if (out.overview.primarySyndrome !== row.syndromeName) {
          failures.push({ disease, rowId: row.id, expected: row.syndromeName, syn, dir, got: out.overview.primarySyndrome });
        }
      }
    }
  }

  assert.ok(rowsCovered >= 400, `P6 程序化近义行覆盖过少：${rowsCovered}`);
  assert.ok(compoundCovered >= 100, `P6 合方行覆盖过少：${compoundCovered}`);
  if (failures.length > 0) {
    assert.fail(`P6 失败 ${failures.length}/${checked} 条；前 5 例：\n  ${failures.slice(0, 5).map((f) => JSON.stringify(f)).join("\n  ")}`);
  }
  console.log(`  # P6 覆盖 ${diseasesCovered.size} 个病、${rowsCovered} 个教材行（含 ${compoundCovered} 个合方行），共验证 ${checked + explicitPairs.length} 例，失败 0 条`);
});

if (failed > 0) {
  console.error(`FAILED: ${failed}/${count} checks failed.`);
  process.exit(1);
}
console.log(`PASS: ${count}/${count} checks passed.`);
