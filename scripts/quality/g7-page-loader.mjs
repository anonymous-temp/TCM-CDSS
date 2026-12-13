import swc from "next/dist/build/swc/index.js";

// 保留 ESM 导出，由整个入口的 webpack 依赖图决定哪些函数最终被发往浏览器。
export default async function transform(source) {
  await swc.loadBindings();
  const tsx = this.resourcePath.endsWith(".tsx");
  const result = await swc.transform(source, {
    filename:this.resourcePath,
    jsc:{
      parser:{syntax:"typescript",tsx}, target:"es2020",
      transform:{react:{runtime:"automatic"}},
    },
    module:{type:"es6"},
  });
  return result.code;
}
