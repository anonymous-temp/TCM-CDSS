// 辨证输出的两组钉子（v2 的闭集核对、瘦提示与按字段修订已删除，2026-12-16）：
// provider schema 的鉴别下限与治则取值；红旗否认净化对鉴别行、辨证依据的改写。
import assert from "node:assert/strict";
import { createJiti } from "jiti";

globalThis.fetch = async () => { throw new Error("Unexpected network request"); };
const jiti = createJiti(import.meta.url, { alias: {
  "@": `${process.cwd()}/src`,
  "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js`,
} });
const lib = (name) => jiti.import(`../src/lib/${name}.ts`);
const responseFormat = await lib("model-response-format");
const { normalizeCaseStateInput } = await lib("diagnosis-types");
const { sanitizeUngroundedRedFlagNegations } = await lib("diagnosis-safety");

let checks = 0;
const check = (name, fn) => { fn(); checks += 1; console.log(`  ✓ ${name}`); };
const node = (schema, ...path) => path.reduce((value, key) => value?.properties?.[key], schema);
const diarrhea = normalizeCaseStateInput({
  id: "rebuild-dx-diarrhea", patient: { age: 42, sex: "男" },
  chiefComplaint: "食少便溏两周", symptoms: { presentHistory: "食少倦怠，大便溏薄，餐后腹胀。" },
  tongue: "舌淡白，苔薄白", pulse: "脉细弱", medicationHistory: "否认用药", allergyHistory: "否认过敏",
});
const block = (value) => "<!-- DIAGNOSIS_JSON_START -->\n" + JSON.stringify(value) + "\n<!-- DIAGNOSIS_JSON_END -->";
const parse = (content) => JSON.parse(content.split("<!-- DIAGNOSIS_JSON_START -->")[1].split("<!-- DIAGNOSIS_JSON_END -->")[0]);

check("鉴别 minItems 1、治则无 enum、病位病性无 resolutionReason", () => {
  const schema = responseFormat.providerJsonSchemaForTask("m03_tcm");
  assert.equal(node(schema, "overview", "tcmDiseaseDifferentials").minItems, 1);
  assert.equal(node(schema, "overview", "tcmDifferentials").minItems, 1);
  assert.equal(node(schema, "therapy", "overallPrinciple").enum, undefined);
  assert.equal(node(schema, "pathogenesis", "locationDifferentiation", "resolutionReason"), undefined);
});

check("鉴别行里无依据的否认拦下，其余原句保留（逗号并作分号）", () => {
  for (const [parent, list] of [["overview", "tcmDifferentials"], ["overview", "tcmDiseaseDifferentials"], ["westernDiagnosis", "differentials"]]) {
    for (const key of ["reason", "distinguishingPoints"]) {
      const originals = ["大便溏薄，但需要结合病程判断", "大便溏薄,仍需结合病程判断", "大便溏薄；另有腹痛，伴有乏力"];
      const value = { stage: "diagnose", [parent]: { [list]: [...originals, "大便溏薄，但本例无胸痛"].map((s) => ({ [key]: s })) } };
      // 第一一四轮：西医鉴别要点里病历没写到的否认留模型原文（真实病历配对盲评 11:2），用开关打开后照旧拦下。
      const keptByDefault = parent === "westernDiagnosis" && key === "distinguishingPoints";
      if (keptByDefault) {
        assert.ok(sanitizeUngroundedRedFlagNegations(block(value), diarrhea).includes("本例无胸痛"));
        process.env.CDSS_V1_REWRITE_ON = "vs.westernNegativeAssertions";
      }
      const result = sanitizeUngroundedRedFlagNegations(block(value), diarrhea);
      if (keptByDefault) delete process.env.CDSS_V1_REWRITE_ON;
      assert.ok(!result.includes("本例无胸痛"));
      for (const sentence of originals) assert.ok(result.includes(sentence.replace(/[，,]/gu, "；")));
    }
  }
});

check("辨证论据的净化：分句并作分号、幂等，无关字段不动，病历否认过的照留", () => {
  const sources = ["大便溏薄，但仍需结合病程判断", "大便溏薄,仍需结合病程判断", "大便溏薄；另有腹痛，伴有乏力",
    "大便溏薄，同时食量减少，仍需结合病程判断"];
  function checkText(stage, text, record = diarrhea) {
    const obj = {
      stage,
      overview: { tcmDiseaseRationale: text, tcmDiagnosticRationale: text },
      pathogenesis: { uncertainties: [{ item: "病程", reason: text, affects: "病性" }] },
      westernDiagnosis: { primary: { clinicalRationale: text } },
      unrelated: { reason: text, clinicalRationale: text },
    };
    const sanitize = (content) => sanitizeUngroundedRedFlagNegations(content, record);
    const after = sanitize(block(obj));
    const fields = (content) => {
      const result = parse(content);
      return [result.overview.tcmDiseaseRationale, result.overview.tcmDiagnosticRationale,
        result.pathogenesis.uncertainties[0]?.reason, result.westernDiagnosis.primary.clinicalRationale];
    };
    return { fields: fields(after), twice: () => fields(sanitize(after)), other: parse(after).unrelated };
  }
  for (const text of sources) {
    const separated = text.replace(/[，,]/gu, "；");
    for (const stage of ["diagnose", "prescribe"]) {
      const result = checkText(stage, text);
      assert.deepEqual(result.fields, Array(4).fill(separated));
      assert.deepEqual(result.twice(), result.fields);
      assert.deepEqual(result.other, { reason: separated, clinicalRationale: separated });
    }
  }
  for (const text of ["大便溏薄，但本例无胸痛", "腹泻，仍有腹痛，但本例无胸痛"]) {
    const result = checkText("diagnose", text);
    for (const value of result.fields) assert.ok(!value?.includes("本例无胸痛"), "不得为还原逗号恢复无据否认");
  }
  const negated = normalizeCaseStateInput({ ...diarrhea, symptoms: { presentHistory: "腹泻，否认胸痛。" } });
  assert.ok(checkText("diagnose", "大便溏薄，但本例无胸痛", negated).fields.every((value) => value.includes("本例无胸痛")));
});
console.log(JSON.stringify({ suite: "rebuild-diagnose", checks, failures: 0 }));
