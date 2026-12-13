// 临床词表单一来源生成器(2026-08-04 根治「硬编码词表」元问题)。
//
// 问题:临床语义判断所需的词表——病位词、病性词、人群限定词、证候→轴分解——长期由各模块
// **手写**在 TS 常量里(实测 src/lib 下 4207 处中文字面量/正则)。手写表与受治理词表必然漂移,
// 而漂移的表现就是一个个临床缺陷:方向判错、人群误伤、等价判 0 分。逐个修永远修不完,
// 因为下一个人还会手写下一张表。
//
// 根治:所有临床判断词表由本脚本从**受治理词表**生成,运行时只读生成物
// (src/lib/clinical-vocabulary.ts 及其按词组拆出的小入口提供访问器);新增手写词表由
// scripts/test-clinical-vocabulary-single-source.mjs 守卫在回归里拦截。
//
// 数据来源(全部为受治理产物,不含任何手写临床词):
//   tcm-location-lexicon.json      36 条病位(id/canonical/aliases/system)
//   tcm-nature-lexicon.json        31 条病性(id/canonical/aliases/kind)
//   tcm-syndrome-lexicon.json    2060 条证候(每条自带 locations[]/natures[] 轴分解)
//   tcm-population-scope.source.json / tcm-patient-instruction-prohibitions.source.json /
//   tcm-blanket-answer-forms.source.json
//
// 生成规则在 scripts/lib/clinical-vocabulary-build.mjs(全量 + 三个逐字切片，见该文件说明)。
//
// 用法: npm run build:clinical-vocabulary          写盘
//       node scripts/build-clinical-vocabulary.mjs --check   只核对盘上产物是否与生成结果逐字节一致
import fs from "node:fs";
import path from "node:path";
import { buildClinicalVocabulary } from "./lib/clinical-vocabulary-build.mjs";

const DATA = path.join(process.cwd(), "src/data");
const read = (name) => JSON.parse(fs.readFileSync(path.join(DATA, name), "utf8"));
const { output, files } = buildClinicalVocabulary(read);

if (process.argv.includes("--check")) {
  const stale = Object.entries(files)
    .filter(([name, text]) => !fs.existsSync(path.join(DATA, name)) || fs.readFileSync(path.join(DATA, name), "utf8") !== text)
    .map(([name]) => name);
  if (stale.length > 0) {
    console.error(`临床词表生成物与生成结果不一致，请运行 npm run build:clinical-vocabulary：\n  ${stale.join("\n  ")}`);
    process.exit(1);
  }
  console.log(JSON.stringify({ checked: Object.keys(files) }, null, 2));
} else {
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(DATA, name), text);
  console.log(JSON.stringify({ written: Object.keys(files).map((name) => `src/data/${name}`), ...output.counts }, null, 2));
}
