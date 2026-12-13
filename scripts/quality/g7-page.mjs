// 独立打包业务入口，量化逐文件上界与去除未用导出后的差异。发布证据仍需真实 Next.js 构建。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import swc from "next/dist/build/swc/index.js";

const require = createRequire(import.meta.url);
const {webpack} = require("next/dist/compiled/webpack/webpack");
const root = path.resolve(import.meta.dirname,"../..");
const limit = 512 * 1024;
const excluded = new Set();
const compiler = webpack({
  mode:"production",target:"web",devtool:false,cache:false,context:root,
  entry:path.join(root,"src/app/diagnosis/DiagnosisClient.tsx"),
  output:{filename:"doctor.js",library:{name:"Doctor",export:"default",type:"var"},path:import.meta.dirname},
  optimization:{minimize:false,usedExports:true,providedExports:true},
  resolve:{alias:{"@":path.join(root,"src")}, extensions:[".ts",".tsx",".js",".json"]},
  externals:[({request},done)=>{
    // 仅框架由页面宿主提供，业务引用的 npm 模块不能整体排除。
    if (/^(?:next|react|react-dom)(?:\/|$)/.test(request)) {
      excluded.add(request);
      return done(null,"commonjs "+request);
    }
    done();
  }],
  module:{rules:[{test:/\.tsx?$/,loader:path.join(import.meta.dirname,"g7-page-loader.mjs")}]},
});
const assets = new Map();
compiler.hooks.shouldEmit.tap("captureWithoutWriting", compilation => {
  for (const {name,source} of compilation.getAssets()) {
    assert.match(name,/\.js$/,"遇到未计量资源，需核对业务包范围");
    assets.set(name,source.buffer().toString());
  }
  return false;
});
try {
  await new Promise((resolve,reject) => compiler.run((err,stats) => {
    if (err) reject(err);
    else if (stats.hasErrors() || stats.hasWarnings()) reject(new Error(stats.toString({all:false,errors:true,warnings:true})));
    else resolve();
  }));
} finally {
  await new Promise((resolve,reject)=>compiler.close(err=>err?reject(err):resolve()));
}
assert.ok(assets.has("doctor.js"),"没有产出主入口");
await swc.loadBindings();
const scripts = [];
for (const [name,source] of assets) {
  const {code} = await swc.minify(source,{compress:true,mangle:true,module:true});
  assert.ok(code.length>0);
  scripts.push({name,bytes:Buffer.byteLength(code),sha256:createHash("sha256").update(code).digest("hex")});
}
const bytes = scripts.reduce((total,item)=>total+item.bytes,0);
console.log(JSON.stringify({kind:"standalone-web-estimate",next:require("next/package.json").version,
  excluded:[...excluded].sort(),scripts,bytes,limit,withinBudget:bytes<=limit}));
if (process.argv.includes("--strict") && bytes>limit) process.exitCode=1;
