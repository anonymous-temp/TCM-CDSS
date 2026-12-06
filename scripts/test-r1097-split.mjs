import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanPosition, formulaBranch } from "./lineage-entries/position-evidence.mjs";

const pickBranch = (quote, name, peers, written) => formulaBranch(quote, { name, written }, peers);
const treatment = "腹痛者，可与理中丸；烦渴者，可用五苓散、白虎汤";
const peers = ["理中丸", "五苓散", "白虎汤"];

test("分治句只把各自的前提交给同一方串", () => {
  for (const [name, expected] of [
    ["理中丸", "腹痛者，可与理中丸"],
    ["五苓散", "烦渴者，可用五苓散、白虎汤"],
    ["白虎汤", "烦渴者，可用五苓散、白虎汤"],
  ]) assert.deepEqual(pickBranch(treatment, name, peers), { branch: expected });
});

test("方宜、诸方和书中简称归在所列条件，逗号后的新条件另起", () => {
  const quote = "阳虚之人，得此者多，方宜白通汤、三才、潜阳诸方，阴虚之人，火旺太甚，宜滋肾丸、六味丸之类；寒盛者，宜四逆汤";
  assert.deepEqual(pickBranch(quote, "潜阳丹", ["白通汤", "三才", "潜阳", "滋肾丸", "六味丸", "四逆汤"], ["潜阳"]),
    { branch: "阳虚之人，得此者多，方宜白通汤、三才、潜阳诸方" });
});

test("紧邻的或某方亦可沿用同一前提", () => {
  const quote = "阳虚之人，得此者多，方宜白通汤、三才、潜阳诸方。阴虚之人，火旺太甚，宜滋肾丸、六味丸、五苓散之类，解见上。或附子泻心汤亦可";
  const names = ["白通汤", "三才", "潜阳", "滋肾丸", "六味丸", "五苓散", "附子泻心汤"];
  assert.deepEqual(pickBranch(quote, "附子泻心汤", names),
    { branch: "阴虚之人，火旺太甚，宜滋肾丸、六味丸、五苓散之类，解见上。或附子泻心汤亦可" });
  assert.deepEqual(pickBranch(quote.replace("解见上。", "解见上。前证另详。"), "附子泻心汤", names),
    { needsReread: true });
});

test("无处方引导词的者字句只取自身前提与原文并列方名", () => {
  const quote = "命门阴分不足者，左归饮、左归丸。命门阳分不足者，右归饮、右归丸";
  assert.deepEqual(pickBranch(quote, "右归饮", ["左归饮", "左归丸", "右归丸"]),
    { branch: "命门阳分不足者，右归饮、右归丸" });
});

test("长方名完整匹配，不能把短方名算成另一处处方", () => {
  const quote = "胸闷者，可投加味清宫汤、紫雪丹；烦渴者，可服清宫汤、白虎汤";
  assert.deepEqual(pickBranch(quote, "清宫汤", ["加味清宫汤", "紫雪丹", "白虎汤"]),
    { branch: "烦渴者，可服清宫汤、白虎汤" });
});

test("同一方同时出现在两支时，单支输出保留复读标志", () => {
  const quote = "元气亏者，可与潜阳丹；湿气滞者，可与肾着汤；由感寒者，可与麻黄附子细辛汤；肾虚者，可与滋肾丸、封髓丹、潜阳丹";
  assert.deepEqual(pickBranch(quote, "潜阳丹", ["肾着汤", "麻黄附子细辛汤", "滋肾丸", "封髓丹"]),
    { needsReread: true });
});

test("问答、辨析、误治和疑难引方仍交回复读", () => {
  for (const prefix of ["问曰：", "仲景云：", "此论两证相似。", "误用则病剧。", "前方屡用。"]) {
    assert.deepEqual(pickBranch(prefix + treatment, "五苓散", peers), { needsReread: true }, prefix);
  }
});

test("治疗结果引出的另一种情形不能算作同一前提", () => {
  const quote = "间有汗出不彻，而热不退者，宜白虎汤；斑出不透，而热不退者，宜举斑汤；有斑汗并行而愈者，若斑出不透，汗出不彻而热不除者，宜白虎合举斑汤";
  assert.deepEqual(pickBranch(quote, "白虎合举斑汤", ["白虎汤", "举斑汤"]), { needsReread: true });
});

test("未分清的旁支点到别方时不截取看似完整的一支", () => {
  const quote = treatment + "。大青龙汤与其证辨";
  assert.deepEqual(pickBranch(quote, "五苓散", [...peers, "大青龙汤"]), { needsReread: true });
});

test("清洗后论断的证据只来自分支，转述与未开设流派仍留待复读", () => {
  const position = { part: "识证", quote: treatment, signs: ["腹痛", "烦渴"], neg: [], when: [], except: [] };
  const options = { lineage: "support-yang", formula: { name: "五苓散" }, peers };
  const cleaned = cleanPosition(position, options);
  assert.deepEqual(cleaned.signs, ["烦渴"]);
  assert.deepEqual(cleanPosition({ ...position, role: "引述" }, options).signs, []);
  assert.deepEqual(cleanPosition(position, { ...options, lineage: "general" }).signs, []);
});
