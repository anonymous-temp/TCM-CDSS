import assert from "node:assert/strict";
import { test } from "node:test";
import { distinguishFormula } from "./lineage-entries/formula-chapters.mjs";
import { isNonFormula } from "./lineage-entries/normalize.mjs";

const previousLinks = [
  ["金匮翼", "茯神散", 156, "茯神散", "医宗金鉴", "TCM-FORMULA-27737DF968FB"],
  ["丹溪治法心要", "定志丸", 1582, "定志丸", "审视瑶函", "TCM-FORMULA-223FF2BC2466"],
  ["丹溪治法心要", "消积丸", 2860, "消积丸", "圣济总录", "TCM-FORMULA-149924F9E258"],
  ["丹溪治法心要", "桂苓甘露饮", 612, "桂苓甘露饮", "医方考", "TCM-FORMULA-9BB90006B0B5"],
  ["活法机要", "当归散", 155, "当归散", "金匮要略", "TCM-FORMULA-CA1EEB50B94E"],
  ["东垣试效方", "柴胡升麻汤", 211, "柴胡升麻汤", "太平惠民和剂局方", "TCM-FORMULA-20623701F790"],
  ["伤寒瘟疫条辨", "柴胡陷胸汤", 217, "柴胡陷胸汤", "重订通俗伤寒论", "TCM-FORMULA-37F5BD3CFC4D"],
  ["景岳全书", "神授散", 18413, "神授散", "洪氏集验方", "TCM-FORMULA-C64F5381781E"],
  ["景岳全书", "和胃二陈煎", 30020, "和胃二陈煎", "医方简义", "TCM-FORMULA-7FC114EE64AC"],
  ["景岳全书", "加减金匮肾气丸", 10083, "加减金匮肾气丸", "医方简义", "TCM-FORMULA-72CFC5910586"],
  ["景岳全书", "明目地黄丸", 14149, "明目地黄汤", "审视瑶函", "TCM-FORMULA-E23C4843F392"],
  ["景岳全书", "橘皮汤", 11202, "橘皮汤", "备急千金要方", "TCM-FORMULA-CA84A2FAE0D3"],
  ["景岳全书", "润下丸", 16169, "润下丸", "医方集解", "TCM-FORMULA-54C2F15E383C"],
  ["医宗必读", "金匮肾气丸", 3283, "金匮肾气丸", "金匮要略", "TCM-FORMULA-728E4C7E5315"],
  ["医宗必读", "白薇散", 3399, "白薇散", "丹溪心法", "TCM-FORMULA-8EB3B2A9C3C7"],
  ["医宗必读", "蜘蛛散", 3135, "蜘蛛散", "三因极一病证方论", "TCM-FORMULA-2DD41938DDA7"],
  ["内科摘要", "搜风顺气丸", 1160, "搜风顺气丸", "成方切用", "TCM-FORMULA-7F693FA04907"],
  ["景岳全书", "麦门冬汤", 9935, "麦门冬汤", "景岳全书", "TCM-FORMULA-9C17D53E6B3D"],
  ["孙文垣医案", "葛根汤", 255, "葛根汤", "伤寒论", "TCM-FORMULA-EBE7BEF7A33E"],
];

for (const [book, written, line, name, oldBook, catalogId] of previousLinks) {
  test(`《${book}》${written}第${line}行不继承旧组成`, () => {
    const result = distinguishFormula({ name, written: [written], book: oldBook, catalogId }, { book, line });
    assert.notEqual(result.catalogId, catalogId);
  });
}

for (const name of ["茹", "参汤", "香豆豉"]) {
  test(`药名残片 ${name}`, () => assert.ok(isNonFormula(name)));
}

import { inheritQuestion } from "./lineage-entries/question-evidence.mjs";

function answer(line, quote, name) {
  return inheritQuestion({ part: "识证", workId: "yili-zhenchuan", line, quote,
    signs: [], when: [], says: quote }, { name });
}

test("鼻证问句提供表现、既往处置和原文位置", () => {
  const result = answer(402, "即姜桂汤亦可", "姜桂汤");
  assert.deepEqual([result.signs, result.when, result.question?.line, result.says.includes("问句原文")],
    [["忽鼻流清涕不止", "忿嚏不休"], ["病后", "服一切外感解散药不应而反甚"], 396, true]);
});

for (const [quote, name, required] of [
  ["阳虚之人，得此者多，方宜白通汤、三才、潜阳诸方", "白通汤", "阳虚之人"],
  ["阴虚之人，火旺太甚，宜滋肾丸、六味丸、五苓散之类，解见上", "滋肾丸", "阴虚之人"],
]) {
  test(name + "继承问句时保留本支条件", () => {
    const result = answer(854, quote, name);
    assert.deepEqual([result.signs, result.when], [["小便便时痛甚", "口渴饮冷"], [required]]);
  });
}

test("反胃问病因只作病名", () => {
  const result = answer(986, "有食而即吐者，胃气不降，因火上冲也，法宜清胃、降逆，如人参白虎重加半夏之类是也", "人参白虎汤");
  assert.deepEqual([result.signs, result.dz, result.when], [[], ["反胃"], ["食而即吐"]]);
});

test("同段所引他案不能沿用问证", () => {
  const result = answer(792, "余以白通汤，一服而愈", "白通汤");
  assert.equal(result.question, undefined);
});

test("同一问证的两个答支按病历所见择一", async () => {
  const { data, ts } = await import("./lineage-entries/normalize.mjs");
  const { lineagePickInternalsForTests: { verifyPicks } } = ts("../../src/lib/lineage-entry-pick.server.ts");
  const entries = data("lineage-entries/support-yang").entries;
  const names = ["白通汤", "滋肾丸"];
  const offered = names.map((name) => {
    const entry = entries.find((item) => item.formulas[0]?.name === name &&
      item.positions.some((p) => p.question?.line === 848));
    const position = entry.positions.find((p) => p.question?.line === 848);
    return { ...entry, positions: [position], signs: position.signs };
  });
  const findings = ["小便便时痛甚", "口渴饮冷"];
  const replies = offered.map((_, i) => ({ n: i + 1, rel: "direct", main: true, conflicts: [],
    matched: findings.map((sign) => ({ sign, quote: sign })) }));
  const matched = async (premise) => {
    const record = `主诉：小便便时痛甚。\n现病史：口渴饮冷。${premise}`;
    const picks = await verifyPicks(replies, offered, [], record, async (pairs) => pairs.map(() => 0));
    return picks.filter((p) => p.relation === "direct").map((p) => p.entry.formulas[0].name).sort();
  };
  assert.deepEqual(await Promise.all(["", "阳虚之人", "阴虚之人"].map(matched)), [[], ["白通汤"], ["滋肾丸"]]);
});

test("只有他书异方时保留叶案所用桂枝白虎汤", () => {
  const formula = {"name": "桂枝白虎汤", "book": "医方简义", "catalogId": "TCM-FORMULA-F06B26593DBD", "compilable": true};
  assert.equal(distinguishFormula(formula, { book: "临证指南医案", line: 1 }).catalogId, formula.catalogId);
});

test("《医法圆通》脏腑分支的条件进入本方前提", async () => {
  const { cleanPosition } = await import("./lineage-entries/position-evidence.mjs");
  const quote = "伤于心者，可与桂枝龙牡汤。伤于肝者，可与乌梅丸";
  const p = { quote, part: "识证", signs: [], when: [], neg: [], except: [] };
  const choices = ["桂枝龙牡汤", "乌梅丸"].map((name) =>
    cleanPosition(p, { formula: { name }, peers: ["桂枝龙牡汤", "乌梅丸"], lineage: "support-yang" }));
  assert.deepEqual(choices.map((c) => c.when), [["伤于心者"], ["伤于肝者"]]);
});

test("未进目录的七气汤仍须撤回不符的书名", () => {
  const formula = { name: "《深师》七气汤", written: ["七气汤"], book: "医方考", compilable: false };
  const cited = distinguishFormula(formula, { book: "景岳全书", line: 14701 });
  assert.deepEqual([cited.name, cited.book, cited.sourceBook], ["七气汤", "", "景岳全书"]);
});

test("没有方名的首答识证句也可追到问句", () => {
  const p = { workId: "yili-zhenchuan", line: 459, part: "识证", signs: [], when: [],
    quote: "此阴盛而真气上脱，已离乎根，危之甚者也", says: "此阴盛而真气上脱" };
  const result = inheritQuestion(p);
  assert.deepEqual([result.question?.line, result.signs], [457, ["忽喉痛甚", "上身大热", "下身冰冷", "人事昏沉"]]);
});
