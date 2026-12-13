// 将指定源码树的纯确定性检查器写到标准输出，供没有构建工具的隔离环境执行。
// 不访问病例、密钥或网络，不写磁盘。两臂共用锁文件中的依赖。
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
const {webpack} = createRequire(import.meta.url)("next/dist/compiled/webpack/webpack");
const dir = path.dirname(fileURLToPath(import.meta.url));
const source = path.resolve(process.argv[2] || ".", "src");
const kind = process.argv[3] ?? "gate";
if (!["gate", "flow", "surface"].includes(kind)) throw new Error("Unknown replay mode");
const compiler = webpack({
  mode:"none", target:"node22", devtool:false, cache:false,
  entry:path.join(dir,kind + "-replay.mjs"),
  output:{filename:"gate.cjs", path:path.join(dir,"unused")},
  optimization:{minimize:false,splitChunks:false},
  resolve:{
    alias:{"@":source,"server-only":false},
    extensions:[".ts",".js",".mjs",".json"],
    modules:[path.resolve(dir,"../../node_modules")],
  },
  module:{rules:[
    {test:/\.tsx?$/,loader:path.join(dir,"gate-replay-loader.mjs")},
    // 历史交付要加载全量方药表。将原始字节打包，运行时按需解析，防止构建时展开大表。
    ...(kind === "flow" ? [{test:/\.json$/,include:source,type:"javascript/auto",
      loader:path.join(dir,"flow-replay-json-loader.mjs")}] : []),
  ]},
});
let bundle;
compiler.hooks.shouldEmit.tap("inMemoryOnly", compilation => {
  if (!compilation.errors.length) {
    const files = compilation.getAssets();
    if (files.length!==1 || files[0].name!=="gate.cjs") throw new Error("Unexpected dynamic replay dependency");
    bundle = files[0].source.buffer();
  }
  return false;
});
compiler.run((error, stats) => {
  if (error || stats.hasErrors() || !bundle) {
    console.error(error || stats.toString({all:false,errors:true}));
    process.exitCode = 1;
  } else {
    console.error("replay code sha256", createHash("sha256").update(bundle).digest("hex"), "bytes",bundle.length);
    process.stdout.write(bundle);
  }
  compiler.close(err => { if (err) throw err; });
});
