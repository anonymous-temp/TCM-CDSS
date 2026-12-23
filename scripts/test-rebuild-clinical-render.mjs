import "./test-rebuild-built-page.mjs";
import { createJiti } from "jiti";
import path from "node:path";
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {z} from "zod";
const jiti=createJiti(import.meta.url,{alias:{"@":path.resolve("src"),"server-only":"/dev/null"},fsCache:false});
const types=jiti(path.resolve("src/lib/diagnosis-types.ts"));
const hash=createHash("sha256");
for (const key of ["CompletenessSchema","ReasoningV2Schema","PrescriptionRoleSchema","TcmTreatmentRecommendationSchema"]) {
  hash.update(JSON.stringify(z.toJSONSchema(types[key],{unrepresentable:"any",reused:"ref"})));
}
let count=0;
function capture(value) {
  const v=types.ReasoningV2Schema.safeParse(value);
  hash.update(JSON.stringify(v.success ? v.data : v.error.issues));
  count++;
}
for (const example of Object.values(JSON.parse(readFileSync("scripts/fixtures/pipeline-v2/v1.json","utf8")))) {
  capture(example);
  for (const name of Object.keys(example)) {
    for (const replacement of [undefined,null,124,{},[],"","x".repeat(2126)]) capture({...example,[name]:replacement});
  }
}

// bd75bca8 的 4 份 JSON Schema 与 35 份完整结果逐字段变异后的解析结果，含错误路径。
import assert from "node:assert/strict";
import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
assert.equal(count, 3045);
// 第一〇五轮：v1 快照 v1.json 随节点治法不截（ds.chainTherapy，已删）与饮食栏不删（ds.dietDedupe，已删）重生成，4 份 Schema 未动；
// 用旧快照（d986ecfe）配本轮代码仍得 9319fa93…，指纹变化只来自快照本身。
// 第一一〇轮：v1.json 里 3 份诊断的「典型表现」由空改为模型写的那一句（教材定义取不出主症时不再留空），4 份 Schema 未动；
// 旧快照配本轮代码仍得 f90a8e46…（腾讯机闸门 s1 该套件通过），指纹变化只来自快照本身。
// 第一一四轮：v1.json 里 2 份诊断的辨病依据不再裁掉「起病急」「新病」（ds.tcmRecordAssertions 关闭，只删对不上的数字病程），4 份 Schema 未动；
// 旧快照（e103c19f）配本轮代码仍得 329b1e0a…，指纹变化只来自快照本身。
assert.equal(hash.digest("hex"), "5183323f90bcb5b2a8b54cb6c8510f8dd2450e03da2e3500073380a86b483384");
console.log("4 schemas and 3045 parsing checks match the original Zod contracts");

const {ClinicalMarkdown} = createJiti(import.meta.url,{alias:{"@":path.resolve("src")},fsCache:false,jsx:true})
  (path.resolve("src/app/diagnosis/ClinicalMarkdown.tsx"));
const render = content => renderToStaticMarkup(createElement(ClinicalMarkdown,{content}));
const table = render("## 审方\n\n|项目|说明|\n|---|---:|\n|复查|**本周**|\n|复诊|&lt; 3 天|");
for (const item of ["<h2>审方</h2>", "<thead>", "<tbody>", "overflow-x-auto", "<strong>本周</strong>", "text-align:right", "&lt; 3 天"]) {
  assert.ok(table.includes(item), item);
}
assert.equal((table.match(/<td /g)||[]).length,4);
const list = render("3. 记录\n4. 复诊\n\n- [x] 已完成\n- [ ] 未完成\n\n> ~~旧~~ *新*\n\n---\n\n`<em>`");
for (const item of ['<ol start="3">', "<ul>", "<blockquote>", "<del>旧</del>", "<em>新</em>", "<hr", "<code>&lt;em&gt;</code>"]) {
  assert.ok(list.includes(item), item);
}
assert.equal((list.match(/type="checkbox"/g)||[]).length,2);
assert.equal((list.match(/disabled=""/g)||[]).length,2);
assert.equal((list.match(/checked=""/g)||[]).length,1);
const note = render("见依据[^a]。\n\n[^a]: **文献** 第 1 章");
assert.match(note, /<sup><a href="#[^"]+-note-1">1<\/a><\/sup>/);
assert.match(note, /<strong>文献<\/strong> 第 1 章/);
assert.ok(render("[原文](https://example.org/a?b=1&amp;c=2)").includes('href="https://example.org/a?b=1&amp;c=2"'));
for (const target of ["javascript:alert", "javascript&#58;alert", "jAvAsCript&colon;alert", "data:text/html,a", "//example.org", "java&#10;script:alert"]) {
  const html = render("[说明]("+target+")");
  assert.match(html,/说明/);
  assert.doesNotMatch(html, /href=|src=/);
}
const unsafe = render('![说明](https://example.org/a.png) <img src="x" onerror="foo">\n\n<script>alert(1)</script>');
assert.match(unsafe,/已隐藏外部图片：说明/);
assert.doesNotMatch(unsafe,/<img|<script|<iframe|<link|https:\/\/example/);
assert.ok(unsafe.includes("&lt;script&gt;"));
assert.ok(render("&#x4e2d;&ge;1&#37;").includes("中≥1%"));
assert.ok(render("**未完成的提示").includes("未完成的提示"));
console.log("clinical Markdown controls passed");
