// 只复制要改坏的源码、测试及其夹具。大表和依赖只读挂到临时目录。
import { cpSync, mkdirSync, realpathSync, symlinkSync } from "node:fs";
import { resolve, join } from "node:path";
import { tmpdir } from "node:os";

const dir = process.argv[2];
if (!dir || !resolve(dir).startsWith(resolve(tmpdir(), "cdss-mutation-")) || realpathSync(dir) !== resolve(dir)) {
  throw new Error("Expected a private cdss-mutation-* directory");
}
mkdirSync(join(dir, "src"));
for (const name of ["src/lib", "src/app", "src/components", "src/proxy.ts", "scripts/fixtures/r1064-m04",
  "scripts/test-rebuild-prescribe.mjs", "scripts/test-rebuild-g7-m02-call-budget.mjs",
  "scripts/test-rebuild-g7-m02-narrow-merge.mjs", "scripts/test-rebuild-g7-discriminator.mjs",
  "scripts/quality/g7-discriminator.mjs", "scripts/fixtures/redflag-discriminator-screen-set.json",
  "tsconfig.json", "package.json"]) {
  cpSync(name, join(dir, name), { recursive: true, errorOnExist: true, force: false });
}
for (const name of ["src/data", "node_modules"]) symlinkSync(realpathSync(name), join(dir, name), "dir");
