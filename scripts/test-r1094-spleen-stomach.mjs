import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, {
  alias: {
    "@": `${process.cwd()}/src`,
    "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js`,
  },
});
const {
  LINEAGE_OPTIONS, getLineageCard, getLineageQuestionStrategy, resolveLineageCode, lineageLensSubject,
} = await jiti.import("../src/lib/tcm-lineages.ts");
const { buildQuestionPrompt, buildDiagnosePrompt, buildPrescribePrompt } = await jiti.import("../src/lib/diagnosis-prompts.ts");
const { lineageAffinityForFormula } = await jiti.import("../src/lib/tcm-formula-lineage-affinity.ts");
const { withoutForeignLineageLensSentence } = await jiti.import("../src/lib/tcm-formula-provenance.ts");
const readData = (name) => JSON.parse(readFileSync(new URL(`../src/data/${name}.json`, import.meta.url), "utf8"));
const code = "spleen-stomach";
const label = "脾胃学派思路（东垣）";
const card = getLineageCard(code);
const evidence = readData("tcm-lineage-card-evidence.source").lineages[code];

function check(name, run) {
  try {
    run();
    console.log(`✓ ${name}`);
  } catch (error) {
    console.error(`✗ ${name}\n${error.message}`);
    process.exitCode = 1;
  }
}

check("发布选项、代码、可读名和完整别名可选东垣学派", () => {
  assert.deepEqual(LINEAGE_OPTIONS.filter((option) => option.value === code), [{ value: code, label, group: "school" }]);
  for (const input of [code, label, "脾胃学派", "东垣学派", "补土派", "补土学派", "李东垣", "李杲", "脾胃论", "《脾胃论》"]) {
    assert.equal(resolveLineageCode(input), code, input);
  }
});

check("病情描述、引书叙述和混指两派的输入仍按默认档处理", () => {
  for (const input of [
    "脾胃", "脾胃不适", "脾胃虚弱", "自诉脾胃虚弱两年", "曾读《脾胃论》",
    "既往按李东垣脾胃学派思路治过", "东垣学派或补土派", "温补学派 扶阳学派",
  ]) {
    assert.equal(resolveLineageCode(input), "unrestricted", input);
  }
  assert.equal(resolveLineageCode("拟按经方思路"), "classical-formula");
});

check("辨证依据可识别明确的脾胃学派视角，普通病机不带派别", () => {
  assert.equal(lineageLensSubject("脾胃学派看饮食劳倦与中气升降"), "脾胃学派");
  const { lineageAliases, lineageAttributionTail } = readData("m03-final-rationale-policy.source");
  const value = lineageAliases[code];
  const matches = (sentence) => value.some((subject) =>
    lineageLensSubject(sentence, [subject]) === subject ||
    new RegExp(`^(?:从|按)?${subject}${lineageAttributionTail}`, "u").test(sentence));
  for (const sentence of ["脾胃学派看内伤外感", "东垣学派看饮食劳倦", "从李东垣脾胃学派看", "按补土学派辨中气升降"]) {
    assert.ok(matches(sentence), sentence);
  }
  assert.equal(matches("脾胃虚弱，纳差乏力"), false);
  const clinicalBasis = "纳差乏力，脉弱。";
  const withLens = {
    stage: "diagnose",
    overview: { tcmDiagnosticRationale: `${clinicalBasis}脾胃学派看饮食劳倦。` },
  };
  assert.equal(withoutForeignLineageLensSentence(withLens, code), withLens);
  for (const preference of ["unrestricted", "warm-disease"]) {
    assert.equal(withoutForeignLineageLensSentence(withLens, preference).overview.tcmDiagnosticRationale, clinicalBasis);
  }
});

check("卡面十一项与问诊策略各项同出处记录逐字一致", () => {
  const cardFields = [
    "representativePhysicians", "representativeWorks", "lineageSummary", "coreTheory", "dxEmphasis", "formulaStyle",
    "representativeFormulas", "herbTendency", "modificationStyle", "applicability", "cautions",
  ];
  for (const field of cardFields) {
    assert.deepEqual(card.provenance[field] ?? card[field], evidence.fields[field].value, field);
  }
  const strategy = getLineageQuestionStrategy(code);
  for (const field of ["inquiryFocus", "syndromeAnchors", "contraindicationBoundaries", "templates"]) {
    assert.deepEqual(strategy[field], evidence.questionStrategy[field].value, field);
  }
  assert.match(card.governance.reviewedBy[0].displayName, /原典与教材逐字段核对.*无执业医师签字/u);
});

const books = ["脾胃论", "内外伤辨惑论", "兰室秘藏"];
const catalog = readData("tcm-formula-governed-catalog").entries;
const affinity = readData("tcm-formula-lineage-affinity.source");
const rules = affinity.bookRules.filter((rule) => rule.lineageCode === code);
const adjudications = affinity.formulaAdjudications.filter((row) => row.lineageCode === code);
const approved = adjudications.filter((row) => row.status === "evidence_approved");

check("代表方均为单方，目录出处在东垣三书内且逐首核对", () => {
  assert.ok(card.representativeFormulas.length > 0);
  for (const name of card.representativeFormulas) {
    assert.doesNotMatch(name, /合/u);
    assert.ok(catalog.some((entry) => entry.name === name && books.some((book) => entry.source === `《${book}》`)), name);
    assert.ok(approved.some((row) => row.formulaName === name && lineageAffinityForFormula(name, row.source)?.adjudicated), name);
  }
});

check("东垣三书须逐首核对，归属绑定目录方名和出处", () => {
  assert.deepEqual(rules.map((rule) => rule.book), books);
  for (const rule of rules) {
    assert.equal(rule.confirmationMode, "per_formula", rule.book);
    assert.equal(rule.matchFormulaSource, true, rule.book);
  }
  for (const row of approved) {
    assert.ok(catalog.some((entry) => entry.name === row.formulaName && entry.source === row.source), row.formulaName);
    assert.equal(lineageAffinityForFormula(row.formulaName, row.source)?.adjudicated, true, row.formulaName);
  }
  assert.equal(lineageAffinityForFormula("补中益气汤", "《脾胃论》")?.adjudicated, false);
  assert.equal(lineageAffinityForFormula("清胃散", "《兰室秘藏》")?.adjudicated, false);
  assert.equal(lineageAffinityForFormula("清暑益气汤", "《温热经纬》")?.lineageCode, "warm-disease");
});

check("卡片、问诊和已核对方剂的引文逐字命中所记原文行", () => {
  const files = new Map([
    ["614-脾胃论.txt", ["TCM-Ancient-Books-master/614-脾胃论.txt", "gb18030"]],
    ["232-内外伤辨.txt", ["TCM-Ancient-Books-master/232-内外伤辨.txt", "gb18030"]],
    ["581-兰室秘藏.txt", ["TCM-Ancient-Books-master/581-兰室秘藏.txt", "gb18030"]],
    ["578-医学启源.txt", ["TCM-Ancient-Books-master/578-医学启源.txt", "gb18030"]],
    ["灵丹GitHub/TCM Educational Materials.txt", ["灵丹GitHub/TCM Educational Materials.txt", "utf-8"]],
  ]);
  const originals = new Map();
  for (const [name, [path, encoding]] of files) {
    const url = new URL(`../中医补充数据/${path}`, import.meta.url);
    if (existsSync(url)) {
      originals.set(name, new TextDecoder(encoding, { fatal: true }).decode(readFileSync(url)).split(/\r?\n/u));
    }
  }
  const groups = [
    ...Object.entries(evidence.fields).map(([name, entry]) => [name, entry.sources]),
    ...Object.entries(evidence.questionStrategy).map(([name, entry]) => [name, entry.sources]),
    ["源流参考", evidence.relatedReading],
    ...approved.map((row) => [row.formulaName, row.evidence]),
  ];
  const normalize = (value) => value.normalize("NFKC").replace(/[\p{P}\p{Z}\s]/gu, "");
  let verified = 0;
  for (const [name, sources] of groups) {
    assert.ok(sources?.length > 0, `${name} 缺原文依据`);
    for (const { localFile, line, quote } of sources) {
      assert.ok(files.has(localFile) && Number.isInteger(line) && line > 0 && typeof quote === "string" && quote.length >= 4, name);
      const original = originals.get(localFile);
      if (!original) continue;
      const start = line - 1;
      const firstLine = normalize(original[start] ?? "");
      const text = normalize(original.slice(start, start + 20).join(""));
      const index = text.indexOf(normalize(quote));
      assert.ok(index >= 0 && index < firstLine.length, `${name} ${localFile}:${line} 引文未命中`);
      verified++;
    }
  }
  console.log(`  从 ${originals.size}/${files.size} 份本地原文逐字核对 ${verified} 条引文`);
});

const state = {
  patient: { sex: "女", age: 42 },
  chiefComplaint: "饮食减少伴乏力两周",
  symptoms: { 纳差: "饭后脘胀", 乏力: "劳作后加重" },
  tongue: "舌淡苔薄白",
  pulse: "脉弱",
  conversation: [],
};

check("选东垣学派后，问诊用内外伤鉴别要点，辨证与开方都带本派卡面", () => {
  const input = { ...state, tcmLineagePreference: code };
  assert.ok(buildQuestionPrompt(input).includes("核对手心手背热感、脉象、声息强弱及鼻塞流涕"));
  for (const prompt of [buildDiagnosePrompt(input), buildPrescribePrompt(input)]) {
    assert.ok(prompt.includes(label));
    assert.ok(prompt.includes(card.applicability));
  }
});

// 8d2f6791 的输出，依次为卡片、问诊策略、M02、M03、M04 的 UTF-8 SHA-256。
const baseline = {
  unrestricted: [
    "3d84ad168d257fc03f3e39ae2187a440e71c96d0793c10bd864e112dbd6ee514",
    "f64cb932f11c6e48b3450773a1c6ad158cc851fb659d3855a2c6e69cd550fc54",
    "2aca3ba3f90d5028abfa4036f3750e7f68ea212170f9ccf4186b7b44fb2056e8",
    "7f7954cab90d4b4ae0429b9fffc68a5276964d0ee569e17d3b662a8426066141",
    "865d58db228dee1b4a3f88a12087e086ad33b8b2fd8c624ad7dada0314124529",
  ],
  "classical-formula": [
    "ddffc64df6a177619519a4e543eea886ce4e1ed8bab3beb8cfaba597c3c49b09",
    "60d79e3a15c36c9eb410e25b6778b4e09499622c3351ff3467cb61ce11f0483d",
    "8e04f56dfcdefb1d050158983e49e8948be4a78930a1a0505b5636d8cbcbbff2",
    "de48c27daf6e90cfd12c0667ba98fa0fc8fd8dfaa45806f692b6316650c7dd9e",
    "f7b0d7e7e8d9997af50a4fdc3dfd4d75ef8dbedca74b7cdb4d3dcdcad5301366",
  ],
  "warm-disease": [
    "d0d8d945fa871162e4838428842ab8abb204cf026d237fb28bf33f857b30e8d7",
    "febe65b93943b0d1a35579eb9a4e73e10797a7a2941ae4bee8956d51d44d2f2c",
    "75626e9688c43358989e905a758a1d377bb01c30e3def0e48808e13e8f4a1caf",
    "291a9dca17a9b32e4a555e07f3b3fcd0337644106799c4ca64276bd71370354d",
    "c180e62c9da91b735c0c35a642df88a5ac2e4910cf21c1926a9bcce69f224965",
  ],
  "nourish-yin-danxi": [
    "49cc346a89803040838d4a04f4efbac7df6a42b82e4831c80ba4b7a4c6d252a7",
    "1fe51f71ee6017de826c804f479d13bf589c69797bc53e1c317a1f9a5a74f927",
    "050d601efca80e96a0997fe7327cd0c4cc49d20f2364a2235ba36dabaa5919f0",
    "52553606a94d145ef8b84726239069b9bb1d277c019e306e5680607be0481909",
    "dcd22d95f2563b663b46e43de2809f3945a8cc7cfd91bc1f0229e2cf513ec072",
  ],
  "warm-tonify": [
    "bece8199c8e9d64b82a51660182f1955233a042dbd2f7943d66bc82c30afa4df",
    "6727557040149f812111d599d759468a7b2c9cfef897c7c700786f9e9fa8151f",
    "6470d199353e5120c40d3aa17209b0ace64de865e9c94b8a1fe8c8f4ed7afe1d",
    "ec3abb1cfb108ac30d1b2adbf8c9258df023c25fb12c4996668f876966b43a97",
    "1619a467a532c1667463abf1380bdc5cc1470aa13c82b23319ddfd12c3bb88c6",
  ],
  "support-yang": [
    "f33cc9de625915a8ccd204ad977953ac1f6cc4ad18d407a3e0b4f4bd0e662d58",
    "274d7d58322a2f9663371a37a229d425d02b3342b6b7c86e9643d0ed2c47b6a6",
    "5a8f5473e0e5aa071d023e7f914049d51825c62a57b21a43b5ac31d43a544257",
    "1b47d5f896bbf96d8a0e36fce25d4e1deddd84f5632ec80752da1cfc3ae8e9ef",
    "20b8c250d74dddd0aa08d96c4deafcfaa0f971cb9501a55be10bafc88a652cc9",
  ],
};
const sha256 = (value) => createHash("sha256").update(value).digest("hex");

// 第一〇九轮：追问缺省换成精简输出合同，这里比的是流派卡不影响提示词，按原合同比。
process.env.CDSS_M02_LEAN_OUTPUT = "false";
check("缺省、显式不限定和旧五派的卡、策略及 M02/M03/M04 提示逐字节一致", () => {
  for (const preference of [undefined, ...Object.keys(baseline)]) {
    const input = preference === undefined ? state : { ...state, tcmLineagePreference: preference };
    const outputs = {
      card: JSON.stringify(getLineageCard(preference)),
      strategy: JSON.stringify(getLineageQuestionStrategy(preference)),
      M02: buildQuestionPrompt(input),
      M03: buildDiagnosePrompt(input),
      M04: buildPrescribePrompt(input),
    };
    const expected = baseline[preference ?? "unrestricted"];
    Object.entries(outputs).forEach(([name, value], index) =>
      assert.equal(sha256(value), expected[index], `${preference ?? "缺省"} ${name}`));
  }
});
