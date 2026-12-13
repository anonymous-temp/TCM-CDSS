// 对指定 Git 提交的 npm test:* 入口做只读登记。只解析已提交脚本，绝不执行它们。
// 每处保留稳定的表达式摘要和源码坐标。自动分组只用于规划复核，不能据此删规则。
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const safety = /red.?flag|safety|permission|formalAdoption|contraindicat|dose|allerg|toxicit|emergency|triage|pediatric|pregnan|lactation|anticoag|vitals?|hard.?stop|红旗|禁忌|剂量|药典|相反|相畏|配伍|毒性|采纳|急症|妊娠|孕妇|出血|安全闸|高危|过敏|生命体征/i;
const contract = /(?:status(?:Code)?|headers|response|content-type|endpoint|ndjson|api\b|request|tenant|customerId|signature|auth(?:ori[sz]ation)?|contract|schema|export|签名|契约|授权|租户|接口|响应|入参|出参|字段类型|下发帧)/i;
const literalPin = /(?:\b(?:function|const|let|import|export)\s+[A-Za-z_$]|\b[a-zA-Z_$][\w$]+(?:\.[\w$]+)*\s*\\?\(|(?:src|scripts)\/[\w.-]+\/)/;
const sha = text => createHash("sha256").update(text).digest("hex");
const assertions = /^(?:assert(?:\.(?:strict\.)?\w+)?|check(?:Async)?|ok|equal|deepEqual|expect\w*|assert[A-Z]\w*|verify[A-Z]\w*)$/;

function classify(expression, file, title, pin) {
  const evidence = [expression, title, file].map(s => [safety.test(s), contract.test(s)]);
  const signal = evidence.findIndex(([a,b]) => a || b);
  const [s,c] = evidence[signal] ?? [false,false];
  const category = pin ? "M" : s ? "K1" : c ? "K2" : "K3";
  return {
    category,
    basis: pin || (signal < 0 ? "output-review" : ["expression", "case-label", "entrypoint"][signal]),
    requiresReview: !!pin || signal !== 0 || (s && c),
  };
}

export function inspectJs(source, file) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  if (tree.parseDiagnostics.length) throw new Error("Syntax error in " + file);
  const vars = new Map(), aliases = new Set(["assert"]);
  function declarations(node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const name = node.name.text;
      if (!vars.has(name)) vars.set(name, []);
      vars.get(name).push(node.initializer);
    }
    if (ts.isImportDeclaration(node) && /^(?:node:)?assert(?:\/strict)?$/.test(node.moduleSpecifier.text)) {
      if (node.importClause?.name) aliases.add(node.importClause.name.text);
      const bindings = node.importClause?.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings)) aliases.add(bindings.name.text);
      if (bindings && ts.isNamedImports(bindings)) bindings.elements.forEach(x => aliases.add(x.name.text));
    }
    ts.forEachChild(node, declarations);
  }
  declarations(tree);
  // 区分读源文件比对实现与读夹具比对输出。对变量名复用的情况保留人工复核标记。
  const sourceVars = new Set();
  const codeRead = /(?:\breadFile(?:Sync)?\s*\(|\b(?:readSource|sourceOf|sourceText)\s*\()[\s\S]{0,220}(?:\/src\/|\.tsx?\b|\.mjs\b|\.tsx?["'`])/;
  for (let pass = 0; pass < 5; pass++) {
    const old = sourceVars.size;
    for (const [key, defs] of vars) {
      if (sourceVars.has(key)) continue;
      if (defs.some(expr => {
        const value = expr.getText(tree);
        return codeRead.test(value) || (value.length < 500 && sourceVars.has(value.match(/^([\w$]+)\b/)?.[1]));
      })) sourceVars.add(key);
    }
    if (sourceVars.size === old) break;
  }
  const rows = [];
  function visit(node, label = "") {
    if (ts.isCallExpression(node)) {
      const name = node.expression.getText(tree);
      const args = [...node.arguments];
      const wrapper = ["test", "it", "describe", "check", "checkAsync", "section"].includes(name)
        && args.some(a => ts.isArrowFunction(a) || ts.isFunctionExpression(a));
      if (wrapper) label = args.filter(ts.isStringLiteralLike).map(a => a.text).join(" ");
      const failureList = /^(?:fails|failures)\.push$/.test(name);
      if (!wrapper && (assertions.test(name) || aliases.has(name.split(".")[0]) || failureList)) {
        let condition = node.parent;
        while (condition && !ts.isIfStatement(condition) && !ts.isFunctionLike(condition)) condition = condition.parent;
        const expression = (failureList && condition && ts.isIfStatement(condition) ? condition.expression.getText(tree) + "\n" : "") + node.getText(tree);
        const line = tree.getLineAndCharacterOfPosition(node.getStart(tree));
        const direct = args.some(arg => codeRead.test(arg.getText(tree)));
        const variable = (expression.match(/[\w$]+/g) || []).some(k => sourceVars.has(k));
        const pin = direct ? "source-read" : variable ? "source-variable"
          : args.some(arg => (ts.isStringLiteralLike(arg) || ts.isRegularExpressionLiteral(arg)) && literalPin.test(arg.text))
            ? "code-literal" : null;
        rows.push({ line:line.line+1, column:line.character+1, digest:sha(expression),
          ...classify(expression, file, label, pin) });
      }
    }
    ts.forEachChild(node, child => visit(child, label));
  }
  visit(tree);
  return rows;
}

function inspectPython(source, file) {
  const program = `import ast,sys,json
text=sys.stdin.read()
tree=ast.parse(text)
lines=text.splitlines(keepends=True)
def segment(n):
    return ''.join(lines[n.lineno-1:n.end_lineno]).encode()[n.col_offset:len(''.join(lines[n.lineno-1:n.end_lineno-1]).encode())+n.end_col_offset].decode()
rows=[]
for n in ast.walk(tree):
    if isinstance(n,ast.Assert) or (isinstance(n,ast.Call) and isinstance(n.func,ast.Name) and n.func.id in ('check','expect','require','ok')):
        rows.append((n.lineno,n.col_offset+1,segment(n)))
print(json.dumps(sorted(rows)))`;
  return JSON.parse(execFileSync("python3", ["-I","-B","-c",program], {input:source,encoding:"utf8"}))
    .map(([line,column,s]) => ({line,column,digest:sha(s),...classify(s,file,"",/read_text\(|read_bytes\(/.test(s) ? "source-read" : null)}));
}

const git = (...args) => execFileSync("git",args,{encoding:"utf8",maxBuffer:8*1024*1024});
export function inventory(revision) {
  if (!/^(?:HEAD|[0-9a-f]{7,40})$/.test(revision)) throw Error("Use a commit hash or HEAD");
  const commit = git("rev-parse","--verify",revision+"^{commit}").trim();
  const scripts = JSON.parse(git("show",commit+":package.json")).scripts;
  const entries = [], counts = {K1:0,K2:0,K3:0,M:0};
  const types = { runner:0, live:0, suite:0 };
  let files = 0, unlocated = 0, review = 0;
  for (const [name, command] of Object.entries(scripts).sort()) {
    if (!name.startsWith("test:")) continue;
    const kind = /^test:deterministic(?::|$)/.test(name) ? "runner" : name === "test:primary-care-red-flags-live" ? "live" : "suite";
    types[kind]++;
    const targets = [...new Set(command.match(/scripts\/test-[\w.-]+\.(?:mjs|py)\b/g) || [])];
    if (!targets.length && kind !== "runner") throw Error("Unresolved test entry " + name);
    const entry = { name, kind, files: [] };
    for (const file of targets) {
      const source = git("show",commit+":"+file);
      const rows = file.endsWith(".py") ? inspectPython(source, file) : inspectJs(source,file);
      for (const row of rows) {
        counts[row.category]++;
        if (row.requiresReview) review++;
      }
      files++;
      if (!rows.length) unlocated++;
      entry.files.push({file,sourceDigest:sha(source),rows});
    }
    entries.push(entry);
  }
  return {commit, counts, review, unlocated, types, files, entries};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = inventory(process.argv[2] || "HEAD");
  if (process.argv.includes("--summary")) {
    result.emptyFiles = result.entries.flatMap(e=>e.files.filter(f=>!f.rows.length).map(f=>f.file));
    delete result.entries;
  }
  process.stdout.write(JSON.stringify(result) + "\n");
}
