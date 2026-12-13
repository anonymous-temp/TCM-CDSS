// T12 的浏览器投影。完整证据、项目选择和操作参数仍由服务端读取。
import {readFileSync,writeFileSync} from "node:fs";
import assert from "node:assert/strict";
const file = name => new URL("../src/data/"+name,import.meta.url);
const catalog = JSON.parse(readFileSync(file("tcm-nondrug-treatment-evidence-catalog.json"),"utf8"));
const index = catalog.entries.map(({projectCode:code,projectName:name,aliases,planTemplates})=>({
  code, name, aliases, pointFree:planTemplates.length>0 && planTemplates.every(template=>template.sitesOrPoints.length===0),
}));
const output = file("tcm-treatment-display-index.json");
const content = JSON.stringify(index,null,2)+"\n";
if (process.argv.includes("--check")) {
  assert.equal(readFileSync(output,"utf8"),content,"T12 display index out of date");
} else {
  writeFileSync(output,content);
}
