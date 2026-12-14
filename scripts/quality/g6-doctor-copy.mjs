// 只检查可呈现文案。保留源码行号，避免把正文、患者输入或运行时值写进报告。
// data-* 是浏览器绑定标记，模块名、CSS、注释和正则也不作为文案。
import { createRequire } from "node:module";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

export function screenCopy(name, source, predicate) {
  const ts = createRequire(import.meta.url)("typescript");
  const tree = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  if (tree.parseDiagnostics.length) throw Error("Cannot parse doctor view");
  const matches = new Set();
  let inspected = 0;
  const examine = (node, text) => {
    if (!text.trim()) return;
    inspected++;
    if (predicate(text)) matches.add(tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1);
  };
  function literal(node) {
    if (ts.isStringLiteralLike(node) || ts.isJsxText(node)) return node.text;
    if (ts.isParenthesizedExpression(node)) return literal(node.expression);
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const a = literal(node.left), b = literal(node.right);
      if (a !== undefined && b !== undefined) return a + b;
    }
  }
  function jsxText(text) {
    return text.replace(/&#(?:x([0-9a-f]+)|(\d+));/giu, (token,hex,decimal) => {
      const point = hex ? parseInt(hex,16) : Number(decimal);
      return point <= 0x10ffff ? String.fromCodePoint(point) : token;
    }).replace(/\r?\n\s*/gu,"");
  }
  // 连续的静态行内文案可以跨 JSX 注释、强调标签或字符串表达式，遇到动态值或块元素就分段。
  function inline(node) {
    if (ts.isJsxText(node)) return jsxText(node.text);
    if (ts.isJsxExpression(node)) return node.expression ? literal(node.expression) : "";
    if (ts.isJsxFragment(node) || (ts.isJsxElement(node) &&
        /^(?:em|span|i|b|u|small|strong|mark|code|sup|sub)$/u.test(node.openingElement.tagName.getText(tree)))) {
      const parts = node.children.map(inline);
      if (!parts.includes(undefined)) return parts.join("");
    }
  }
  function checkInline(node) {
    let run = "", size = 0;
    for (const child of node.children) {
      const chunk = inline(child);
      if (chunk !== undefined) {
        run += chunk;
        size++;
      } else {
        if (size > 1) examine(node,run);
        run = ""; size = 0;
      }
    }
    if (size > 1) examine(node,run);
  }
  function visit(node, display = false) {
    if (ts.isJsxElement(node) || ts.isJsxFragment(node)) checkInline(node);
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || ts.isTypeNode(node)) return;
    if (ts.isJsxAttribute(node)) {
      const attr = node.name.getText(tree);
      if (/^(?:data-|contractIds$|id$|href$|src$|className$|key$|style$|target$|role$|type$|rel$)/.test(attr)) return;
      if (node.initializer && ts.isStringLiteral(node.initializer)) examine(node,jsxText(node.initializer.text));
      else if (node.initializer) visit(node.initializer,true);
      return;
    }
    if (ts.isJsxText(node)) { examine(node,jsxText(node.text)); return; }
    if (ts.isJsxExpression(node)) {
      if (node.expression) visit(node.expression,true);
      return;
    }
    if (ts.isConditionalExpression(node)) {
      visit(node.whenTrue,display); visit(node.whenFalse,display); return;
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      visit(node.right,display); return;
    }
    // 布局顺序及临床标签的第一个参数是内容合同键。标签的后续显示文本仍须检查。
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) &&
        ["clinicalOutputLabel","sectionOrder"].includes(node.expression.text)) {
      for (const argument of node.arguments.slice(1)) visit(argument,display);
      return;
    }
    const value = literal(node);
    if (value !== undefined) {
      if (display || /\p{Script=Han}/u.test(value)) examine(node,value);
      return;
    }
    if (ts.isTemplateExpression(node)) {
      for (const part of [node.head,...node.templateSpans.map(s=>s.literal)]) {
        if (display || /\p{Script=Han}/u.test(part.text)) examine(part,part.text);
      }
    }
    ts.forEachChild(node, child => visit(child,display));
  }
  visit(tree);
  return {inspected, lines:[...matches].sort((a,b)=>a-b)};
}

export function doctorCopy(predicate) {
  const root = "src/app";
  const paths = readdirSync(root,{recursive:true}).filter(p=>p.endsWith(".tsx")).sort();
  for (const required of ["page.tsx","diagnosis/DiagnosisClient.tsx","diagnosis/ClinicalMarkdown.tsx","diagnosis/page.tsx"]) {
    if (!paths.includes(required)) throw Error("Missing doctor page");
  }
  return paths.map(path => {
    const name = join(root,path);
    return {name,...screenCopy(name,readFileSync(name,"utf8"),predicate)};
  });
}
