import ts from "typescript";
import { readFileSync, readdirSync } from "node:fs";

// Only literal call arguments count, never comments or registration strings.
export function pipelineRewriteCalls() {
  const used = new Set();
  for (const file of readdirSync("src", { recursive: true })) {
    if (!/\.[cm]?[jt]sx?$/.test(file)) continue;
    const source = readFileSync(`src/${file}`, "utf8");
    if (!source.includes("rewriteAllowed")) continue;
    const visit = (node) => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "rewriteAllowed") {
        const id = node.arguments[0];
        if (id && ts.isStringLiteralLike(id)) used.add(id.text);
      }
      ts.forEachChild(node, visit);
    };
    visit(ts.createSourceFile(file, source, ts.ScriptTarget.Latest));
  }
  return used;
}
