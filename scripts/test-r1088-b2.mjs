import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";

const root = fileURLToPath(new URL("..", import.meta.url));
const jiti = createJiti(import.meta.url, {
  alias: { "@": join(root, "src"), "server-only": join(root, "node_modules/next/dist/compiled/server-only/empty.js") },
  fsCache: false,
  moduleCache: false,
});
const { herbApplicationUses, herbTreatsFinding } = await jiti.import("../src/lib/herb-application-indications.ts");

function check(id, title, body) {
  try {
    body();
    console.log(`✓ ${id} ${title}`);
  } catch (error) {
    process.exitCode = 1;
    console.error(`✗ ${id} ${title}\n${error.message}`);
  }
}

function patterns(herb, finding) {
  return [...new Set(herbTreatsFinding(herb, finding).map(({ pattern }) => pattern))].sort();
}

check("B2-01", "白芍头晕只命中血虚、肝阳上亢", () => {
  assert.deepEqual(patterns("白芍", "头晕"), ["肝阳上亢", "血虚"]);
});
check("B2-02", "白芍眩晕同样保留这两条证型限定", () => {
  assert.deepEqual(patterns("白芍", "眩晕"), ["肝阳上亢", "血虚"]);
});
check("B2-03", "鸡血藤不命中瘙痒", () => {
  assert.deepEqual(herbTreatsFinding("鸡血藤", "瘙痒"), []);
});
check("B2-04", "白芷头痛命中教材的阳明头痛", () => {
  assert.ok(herbTreatsFinding("白芷", "头痛").some(({ pattern, quote }) => pattern === "阳明" && quote === "治疗阳明头痛"));
});
check("B2-05", "白芷头晕无候选", () => {
  assert.deepEqual(herbTreatsFinding("白芷", "头晕"), []);
});
for (const [id, name] of [["B2-06", "炒白芍"], ["B2-07", "酒白芍"], ["B2-08", "夜交藤"]]) {
  const canonical = name === "夜交藤" ? "首乌藤" : "白芍";
  check(id, `${name} 归到 ${canonical}`, () => {
    assert.deepEqual(herbApplicationUses(name).map(({ heading }) => heading),
      herbApplicationUses(canonical).map(({ heading }) => heading));
  });
}
check("B2-09", "分叉药名芍药必须先确定药味", () => {
  assert.deepEqual(herbApplicationUses("芍药"), []);
});
check("B2-10", "空表现返回空结果", () => {
  assert.deepEqual(herbTreatsFinding("白芍", "　"), []);
});
check("B2-11", "头痛的同义写法和带修饰语的写法可复用", () => {
  assert.deepEqual([patterns("白芷", "头疼"), patterns("白芷", "近日头痛加重")],
    [["外感风寒", "阳明"], ["外感风寒", "阳明"]]);
});
check("B2-12", "否认头痛的短句不触发包含匹配", () => {
  assert.deepEqual(herbTreatsFinding("白芷", "无头痛"), []);
});
check("B2-19", "白芍第 4 条仍用【应用】段起始行定位", () => {
  const entry = herbApplicationUses("白芍").find(({ entry }) => entry === 4);
  assert.deepEqual([entry?.heading, entry?.line], ["肝阳上亢，头痛眩晕", 158890]);
});
check("B2-20", "陈皮的湿痰和寒痰是各自独立的用例", () => {
  assert.deepEqual(patterns("陈皮", "咳嗽"), ["寒痰", "湿痰"]);
});
check("B2-21", "生姜感冒用例保留风寒限定", () => {
  assert.deepEqual(patterns("生姜", "感冒"), ["风寒"]);
});
check("B2-22", "有修饰语的头晕沿用眩晕概念匹配", () => {
  assert.deepEqual(patterns("白芍", "今天反复头晕"), ["肝阳上亢", "血虚"]);
});
check("B2-23", "规范名赭石可查教材标题代赭石", () => {
  assert.equal(herbApplicationUses("赭石")[0]?.heading, "肝阳上亢，眩晕耳鸣");
});

const curated = JSON.parse(readFileSync(join(root, "src/data/tcm-herb-application-indications.source.json"), "utf8"));
const work = mkdtempSync(join(tmpdir(), "r1088-b2-"));
try {
  const input = join(work, "curated.json");
  const output = join(work, "output.json");
  const invalidRows = [
    ["B2-13", "heading 非原文子串", (row) => { row.heading = "凭空新增标题"; }, /heading 不是原文子串/u],
    ["B2-14", "pattern 非原文子串", (row) => { row.uses[0].pattern = "凭空新增证型"; }, /pattern 不是原文子串/u],
    ["B2-15", "symptom 非原文子串", (row) => { row.uses[0].symptoms[0] = "凭空新增症状"; }, /symptom .*不是原文子串/u],
    ["B2-16", "同药另一条的 quote 不能串入本条", (row) => {
      row.uses[0] = { pattern: "肝阳上亢", symptoms: ["头痛", "眩晕"], quote: "肝阳上亢，头痛眩晕" };
    }, /quote 不是原文子串/u],
    ["B2-17", "line 偏移一行", (row) => { row.line += 1; }, /行号不符/u],
    ["B2-18", "uses 为空", (row) => { row.uses = []; }, /uses 必须为非空数组/u],
  ];
  for (const [id, title, mutate, expected] of invalidRows) {
    check(id, `生成时拒绝 ${title}`, () => {
      const data = structuredClone(curated);
      mutate(data.herbs.白芍[0]);
      writeFileSync(input, JSON.stringify(data));
      const result = spawnSync("python3", [join(root, "scripts/build-herb-application-indications.py"),
        "--curated", input, "--output", output], { encoding: "utf8" });
      assert.deepEqual([result.status, expected.test(result.stderr ?? ""), existsSync(output)], [1, true, false]);
      rmSync(output, { force: true });
    });
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
