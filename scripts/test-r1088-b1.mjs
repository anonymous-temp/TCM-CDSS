import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { syndromeMechanismForRow, syndromeMechanismForName } = await jiti.import("../src/lib/tcm-syndrome-mechanisms.ts");
const generator = fileURLToPath(new URL("./build-tcm-syndrome-mechanisms.py", import.meta.url));
const coldId = "neike|感冒|风寒束表";
const chills = {
  finding: "恶寒发热",
  mechanism: "外邪袭表，正邪相争，阻遏卫气的宣发、温煦功能",
  line: 82375,
};

test("B1.1 感冒风寒束表取同病同证的食疗证机概要", () => {
  const { mechanism, source } = syndromeMechanismForRow(coldId);
  assert.deepEqual({ mechanism, source }, {
    mechanism: "风寒外束，腠理闭塞，肺气失宣。",
    source: { book: "中医食疗学", line: 38075, kind: "证机概要" },
  });
});

test("B1.2 感冒风寒束表保留指定的恶寒对应及原文行号", () => {
  assert.deepEqual(syndromeMechanismForRow(coldId)?.findings, [chills]);
});

test("B1.3 痛经气滞血瘀优先保留妇科本行分析", () => {
  const { mechanism, source, findings } = syndromeMechanismForRow("fuke|痛经|气滞血瘀证");
  assert.deepEqual({ mechanism, source, finding: findings.find(pair => pair.finding === "经行不畅") }, {
    mechanism: "肝失条达，冲任气血郁滞，经血不利，“不通则痛”",
    source: { book: "中医妇科学", line: 177272, kind: "证候分析" },
    finding: { finding: "经行不畅", mechanism: "冲任气滞血瘀", line: 177272 },
  });
});

test("B1.4 诊断学表证切出恶寒发热的病机", () => {
  assert.deepEqual(syndromeMechanismForName("表证")?.findings.find(pair => pair.finding === "恶寒发热"), chills);
});

test("B1.5 生成校验拒绝栏内未出现的引文", () => {
  const trial = spawnSync("python3", ["-B", "-c", `
import runpy, sys
g = runpy.run_path(sys.argv[1])
lines = ["【证候分析】肺气失宣，故咳嗽。"]
passage = g["read_passage"](lines, 0, 1, "证候分析")
entry = {"line": 1, "mechanism": "肺气失宣", "findings": [
    {"line": 1, "mechanism": "肺气失宣", "finding": "咳嗽"},
]}
clear = g["validate_entry"]
clear(lines, entry, passage, [passage], "测试")
for container, field, replacement in [
    (entry, "mechanism", "气郁化火"),
    (entry["findings"][0], "mechanism", "风热犯表"),
    (entry["findings"][0], "finding", "胸闷"),
]:
    original = container[field]
    container[field] = replacement
    try:
        clear(lines, entry, passage, [passage], "测试")
    except ValueError:
        print(field)
    finally:
        container[field] = original
`, generator], { encoding: "utf8" });
  assert.deepEqual([trial.status, trial.stdout.trim().split("\n"), trial.stderr], [
    0, ["mechanism", "mechanism", "finding"], "",
  ]);
});

test("B1.6 食疗有同证但病名及已有别名均不匹配时留空", () => {
  assert.equal(syndromeMechanismForRow("waike|瘾疹|风寒束表证"), undefined);
});

test("B1.7 食疗有同病但证型未匹配时留空", () => {
  assert.equal(syndromeMechanismForRow("neike|感冒|阳虚感冒"), undefined);
});

test("B1.8 儿科从同一小节回取证候分析", () => {
  assert.deepEqual(syndromeMechanismForRow("erke|硬肿症|寒凝血涩")?.source, {
    book: "中医儿科学", line: 164885, kind: "证候分析",
  });
});

test("B1.9 血证同名证型按原书分组定位", () => {
  assert.deepEqual([
    syndromeMechanismForRow("neike|血证|阴虚火旺|齿衄")?.source.line,
    syndromeMechanismForRow("neike|血证|阴虚火旺|紫斑")?.source.line,
  ], [39868, 40008]);
});

test("B1.10 按诊断学已有别名查证名", () => {
  assert.equal(syndromeMechanismForName("（肝气郁结）")?.line, 83007);
});

test("B1.11 按诊断学既有虚证后缀变体查证名", () => {
  assert.equal(syndromeMechanismForName("肺气不足证")?.line, 82813);
});

test("B1.12 气分证的错位分析按本证取回", () => {
  assert.equal(syndromeMechanismForName("气分证")?.line, 83310);
});

test("B1.13 无独立原文分析的合成证和总类留空", () => {
  assert.deepEqual([
    syndromeMechanismForName("痰湿证"),
    syndromeMechanismForName("血分证"),
  ], [undefined, undefined]);
});

test("B1.14 逐字引文须完整落在行号 ±20 行内", () => {
  const trial = spawnSync("python3", ["-B", "-c", `
import runpy, sys
g = runpy.run_path(sys.argv[1])
lines = ["原文"] * 21 + ["咳嗽"]
g["validate_substring"](lines, 2, "咳嗽", "表现")
try:
    g["validate_substring"](lines, 1, "咳嗽", "表现")
except ValueError:
    print("超出窗口")
`, generator], { encoding: "utf8" });
  assert.deepEqual([trial.status, trial.stdout.trim(), trial.stderr], [0, "超出窗口", ""]);
});

test("B1.15 同名诊断学引文须在两处证候栏均有对应表现", () => {
  assert.deepEqual(syndromeMechanismForRow("neike|眩晕|肝阳上亢")?.findings.map(pair => [pair.finding, pair.line]), [
    ["急躁易怒", 83021],
  ]);
});

test("B1.16 食疗回填接受诊断学已有证型别名", () => {
  assert.equal(syndromeMechanismForRow("neike|颤证|气血亏虚")?.source.line, 40475);
});

test("B1.17 食疗回填可按教材行的病名别名匹配", () => {
  const trial = spawnSync("python3", ["-B", "-c", `
import runpy, sys
g = runpy.run_path(sys.argv[1])
row = {"disease": "原病名", "diseaseAliases": ["别名"], "syndrome": "同证", "syndromeName": "同证", "group": ""}
foods = {"别名": [("同", "", None, "")]}
match, reason = g["matching_food"](row, foods, {})
print(match[0] if match else reason)
`, generator], { encoding: "utf8" });
  assert.deepEqual([trial.status, trial.stdout.trim(), trial.stderr], [0, "别名", ""]);
});
