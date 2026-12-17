// 合成的多个核对目标共用受治理词表：请求正文逐字节钉住（v2 的紧凑传输已删除，2026-12-16）。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { semanticPrompt } from "../src/lib/m03-terminology-prompt.ts";
import { prefilterControlledSemanticCandidates } from "../src/lib/controlled-semantic-normalization.ts";
import { MEDICINE_CLINICAL_CONCEPTS } from "../src/lib/medicine-clinical-concepts.ts";
import syndrome from "../src/data/tcm-syndrome-lexicon.json" with { type: "json" };
import nature from "../src/data/tcm-nature-lexicon.json" with { type: "json" };
import location from "../src/data/tcm-location-lexicon.json" with { type: "json" };
import icd from "../src/data/icd10-diagnosis-index.json" with { type: "json" };

const canonical = table => table.entries.filter(row => row.termClass !== "category_heading")
  .map(({ id, canonical, aliases = [] }) => ({ id, canonical, aliases }));
const coded = ({ code, name, aliases = [], level }) => ({ id: code, canonical: name, aliases, metadata: { level } });
const medicine = MEDICINE_CLINICAL_CONCEPTS.map(({ key, axis }, i) => ({
  id: "MED-CONCEPT-" + String(i + 1).padStart(3,"0"), canonical: key, aliases: [], metadata: { axis },
}));
const requests = [];
const groups = (namespace, dictionary, inputs, limit) => {
  for (const input of inputs) {
    const key = "m" + (requests.length + 1);
    requests.push({ key, namespace, fieldPath: "demo." + key, input,
      candidates: prefilterControlledSemanticCandidates(input, dictionary, limit) });
  }
};
groups("tcm_syndrome", canonical(syndrome), ["痰热蒙扰心神","痰气交阻不宁","阴虚火旺偏气滞"], 24);
groups("tcm_nature", canonical(nature), ["阴虚气滞","气虚血瘀","上火燥热"], 18);
groups("tcm_location", canonical(location), ["中焦脾胃","脾胃失调"], 18);
groups("icd10", icd.entries.filter(x => x.code.startsWith("J")).map(coded), ["呼吸道炎症待查","一般性鼻炎","慢阻肺疑发"], 24);
groups("medicine_clinical_concept", medicine, ["痰热蒙扰心神", "含分隔符|换行\n和引号\"的输入"], medicine.length);
const longAliases = Array.from({ length: 10 }, (_, i) => "别名" + i);
requests.push({ key: "m14", namespace: "tcm_formula", fieldPath: "demo.m14", input: "合成候选|引号\"\n换行",
  candidates: [{ id: "TCM-FORMULA-ABCDEF123456", canonical: "甲", aliases: longAliases }] });

// v1 文本与 885060cf 的固定指令摘要及原始字段逐字相同。
const plain = semanticPrompt([]);
assert.equal(createHash("sha256").update(plain).digest("hex"), "10ffbf5629c18e5e5f951ffae83232d6b064140df6b7648d6c9082648e0b68d5");
const expected = requests.map(({ key, namespace, input, candidates }) => ({
  key, namespace, input, candidates: candidates.map(c => ({ ...c, aliases: c.aliases.slice(0,8) })),
}));
assert.equal(semanticPrompt(requests), plain.slice(0,-2) + JSON.stringify(expected));
console.log(JSON.stringify({ groups: requests.length }));
