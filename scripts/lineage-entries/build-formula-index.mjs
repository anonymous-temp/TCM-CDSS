import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const input = new URL("../../src/data/lineage-entries/", import.meta.url);
const output = new URL("../../src/data/tcm-lineage-entry-formulas.json", import.meta.url);

// 三字以上、以剂型字收尾的才当方名（「理中」「回阳」这类简称会撞上普通词）。
const FORMULA_NAME_SHAPE = /^[\p{Script=Han}]{2,12}[汤丸散饮丹膏煎方剂子酒]$/u;

export function buildFormulaIndex(files) {
  return Object.fromEntries(files.sort((a, b) => a.lineage.localeCompare(b.lineage)).map(({ lineage, works, entries }) => {
    const formulas = new Map();
    // 目录对不上出处的方名（原著里的写法，如《医理真传》「桂苓术甘汤」）：不参与锁方，只供识别「说明里点了这首方」。
    const otherNames = new Set();
    const referenceFormulas = new Map();
    for (const entry of entries) {
      if (entry.aspect !== "方证") continue;
      for (const { name, book, catalogId, variant, sourceBook, unverifiedVariant, written = [] } of entry.formulas) {
        for (const spelling of [name, ...written]) {
          if ((!book || spelling !== name) && FORMULA_NAME_SHAPE.test(spelling ?? "")) otherNames.add(spelling);
        }
        if (name && !book && sourceBook && variant) {
          const key = JSON.stringify([name, sourceBook, variant]);
          const row = referenceFormulas.get(key) ?? { name, book: sourceBook, variant,
            ...(unverifiedVariant ? { unverifiedVariant } : {}), entryIds: [] };
          row.entryIds.push(entry.id);
          referenceFormulas.set(key, row);
        }
        if (!name || !book) continue;
        const key = JSON.stringify(variant ? [name, book, variant] : [name, book]);
        const row = formulas.get(key) ?? { name, book, ...(variant ? { variant } : {}), ...(catalogId ? { catalogId } : {}), entryIds: [],
          support: 0, tier: "case", curated: false };
        if (row.catalogId && catalogId && row.catalogId !== catalogId) throw new Error(`方名和出处对应多个目录条目：${name}《${book}》`);
        row.catalogId ??= catalogId;
        row.entryIds.push(entry.id);
        row.support = Math.max(row.support, entry.support);
        if (entry.tier === "domain") row.tier = "domain";
        row.curated ||= entry.positions.some((position) => position.origin === "curated");
        formulas.set(key, row);
      }
    }
    for (const key of formulas.keys()) otherNames.delete(JSON.parse(key)[0]);
    return [lineage, {
      books: [...new Set(works.map((work) => work.title))].sort(),
      otherNames: [...otherNames].sort(),
      ...(referenceFormulas.size ? { referenceFormulas: [...referenceFormulas.values()].map((row) => ({
        ...row, entryIds: [...new Set(row.entryIds)].sort(),
      })) } : {}),
      formulas: [...formulas].sort(([a], [b]) => a.localeCompare(b)).map(([, row]) => ({
        ...row, entryIds: [...new Set(row.entryIds)].sort(),
      })),
    }];
  }));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  // 这份索引随代码打包；尚未开放选择的流派（manifest 里 status=reserve）运行时用不到，不收。
  const { lineages } = JSON.parse(readFileSync(new URL("manifest.json", input), "utf8"));
  const files = readdirSync(input).filter((name) => name.endsWith(".json") && name !== "manifest.json"
    && lineages[name.replace(/\.json$/u, "")]?.status !== "reserve")
    .map((name) => JSON.parse(readFileSync(new URL(name, input), "utf8")));
  writeFileSync(output, `${JSON.stringify(buildFormulaIndex(files))}\n`);
}
