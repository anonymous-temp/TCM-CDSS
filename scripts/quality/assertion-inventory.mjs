// 对指定 Git 提交的 npm test:* 入口做只读登记。只解析已提交脚本，绝不执行它们。
// 每处保留稳定的表达式摘要和源码坐标。自动分组只用于规划复核，不能据此删规则。
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { posix as path } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const safety = /red.?flag|safety|permission|formalAdoption|contraindicat|dose|allerg|toxicit|emergency|triage|pediatric|pregnan|lactation|anticoag|vitals?|hard.?stop|红旗|禁忌|剂量|药典|相反|相畏|配伍|毒性|采纳|急症|妊娠|孕妇|出血|安全闸|高危|过敏|生命体征/i;
const contract = /(?:status(?:Code)?|headers|response|content-type|endpoint|ndjson|api\b|request|tenant|customerId|signature|auth(?:ori[sz]ation)?|contract|schema|export|签名|契约|授权|租户|接口|响应|入参|出参|字段类型|下发帧)/i;
const literalPin = /(?:\b(?:function|const|let|import|export)\s+[A-Za-z_$]|\b[a-zA-Z_$][\w$]+(?:\.[\w$]+)*\s*\\?\(|(?:src|scripts)\/[\w.-]+\/)/;
const sha = text => createHash("sha256").update(text).digest("hex");
// expected(...) 和 expectedAttestation(...) 构造期望值，自身不作判断。
const assertions = /^(?:assert(?:\.(?:strict\.)?\w+)?|check(?:Async)?|ok|equal|deepEqual|expect(?:[A-Z]\w*)?|assert[A-Z]\w*|verify[A-Z]\w*)$/;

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

export function inspectJs(source, file, onReference) {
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
  function literalOrConst(expr) {
    if (!expr || !ts.isIdentifier(expr)) return expr;
    const definitions = vars.get(expr.text);
    if (definitions?.length !== 1) return expr;
    const value = definitions[0];
    const list = value.parent.parent;
    return ts.isVariableDeclarationList(list) && (list.flags & ts.NodeFlags.Const) &&
      ts.isVariableStatement(list.parent) && list.parent.parent === tree ? value : expr;
  }
  function programPath(specifier) {
    const node = literalOrConst(specifier);
    if (!node) return;
    if (ts.isStringLiteralLike(node)) return node.text;
    if (!ts.isCallExpression(node) || node.expression.getText(tree) !== "fileURLToPath") return;
    const url = literalOrConst(node.arguments[0]);
    if (url?.getText(tree) === "import.meta.url") return file;
    if (!url || !ts.isNewExpression(url) || url.expression.getText(tree) !== "URL" ||
      url.arguments?.[1]?.getText(tree) !== "import.meta.url" || !ts.isStringLiteralLike(url.arguments[0])) return;
    const value = url.arguments[0].text;
    if (value.startsWith("./") || value.startsWith("../")) return path.join(path.dirname(file),value);
  }
  function reference(node, kind, specifier) {
    if (!onReference) return;
    const line = tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1;
    const value = kind === "process" ? programPath(specifier)
      : specifier && ts.isStringLiteralLike(specifier) ? specifier.text : undefined;
    if (value === undefined) {
      onReference({line, kind, target:null});
      return;
    }
    if (kind !== "process" && !value.startsWith(".")) return;
    const target = path.join(kind === "process" ? "." : path.dirname(file), value);
    if (target.startsWith("scripts/") && /\.(?:mjs|cjs|js|py)$/.test(target)) onReference({line, kind, target});
  }
  function visit(node, label = "") {
    if (ts.isImportDeclaration(node) || (ts.isExportDeclaration(node) && node.moduleSpecifier)) {
      reference(node, "import", node.moduleSpecifier);
    }
    if (ts.isCallExpression(node)) {
      const name = node.expression.getText(tree);
      const args = [...node.arguments];
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword || name === "require") {
        reference(node, "module", args[0]);
      }
      if (/^(?:[\w$]+\.)?(?:spawn|spawnSync|execFile|execFileSync|fork)$/.test(name)) {
        if (name.endsWith("fork")) reference(node, "process", args[0]);
        else if (args[0] && (args[0].getText(tree) === "process.execPath" ||
            (ts.isStringLiteralLike(args[0]) && /^(?:node|python3?)$/.test(args[0].text)))) {
          // 只读可以确认的脚本位置。-c/-e 的后一个参数是程序正文，不能当文件名。
          const list = literalOrConst(args[1]);
          const argv = list && ts.isArrayLiteralExpression(list) ? list.elements : [];
          let entry = argv.find(arg => !ts.isStringLiteralLike(arg) || !/^(?:-[IBu]|--test|--test-concurrency=\d+|--max-old-space-size=\d+)$/.test(arg.text));
          if (entry && ts.isSpreadElement(entry)) {
            const prefix = literalOrConst(entry.expression);
            if (ts.isArrayLiteralExpression(prefix)) entry = prefix.elements[0];
          }
          reference(node, "process", entry && ts.isStringLiteralLike(entry) && entry.text.startsWith("-") ? null : entry);
        }
      }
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
    unit = isinstance(n,ast.Call) and isinstance(n.func,ast.Attribute) and isinstance(n.func.value,ast.Name) and n.func.value.id == 'self' and (n.func.attr.startswith('assert') or n.func.attr=='fail')
    if unit or isinstance(n,ast.Assert) or (isinstance(n,ast.Call) and isinstance(n.func,ast.Name) and n.func.id in ('check','expect','require','ok')):
        rows.append((n.lineno,n.col_offset+1,segment(n)))
print(json.dumps(sorted(rows)))`;
  return JSON.parse(execFileSync("python3", ["-I","-B","-c",program], {input:source,encoding:"utf8"}))
    .map(([line,column,s]) => ({line,column,digest:sha(s),...classify(s,file,"",/read_text\(|read_bytes\(/.test(s) ? "source-read" : null)}));
}

const testFile = /(?:^|\/)test[-_][^/]+\.(?:mjs|cjs|js|py)$/;

// 独立列出间接测试及其他辅助模块，不将静态可达当成实际执行。
// 入口可以复用同一文件。辅助模块只读一次，保留每一条入边以便核对归属。
export function inspectClosure(roots, tracked, read) {
  const direct = new Set(roots);
  const pending = new Set(direct);
  const files = new Map(), references = [], unresolved = [];
  const indirect = {K1:0, K2:0, K3:0, M:0, review:0};
  for (const file of pending) {
    const source = read(file);
    const trace = edge => {
      if (!edge.target || !tracked.has(edge.target)) {
        unresolved.push({file,...edge});
        return;
      }
      references.push({file,...edge});
      pending.add(edge.target);
    };
    const rows = file.endsWith(".py") ? inspectPython(source,file) : inspectJs(source,file,trace);
    files.set(file,{file,sourceDigest:sha(source),rows});
    if (!direct.has(file) && testFile.test(file)) {
      for (const row of rows) {
        indirect[row.category]++;
        if (row.requiresReview) indirect.review++;
      }
    }
  }
  const additional = [...files.values()].filter(x => !direct.has(x.file));
  const indirectTests = additional.filter(x => testFile.test(x.file));
  const helpers = additional.filter(x => !testFile.test(x.file));
  const outside = [...tracked].filter(f => testFile.test(f) && !pending.has(f)).sort();
  return {files, supplement:{references, unresolved, indirect, indirectTests, helpers, outside}};
}

const git = (...args) => execFileSync("git",args,{encoding:"utf8",maxBuffer:8*1024*1024});
export function inventory(revision) {
  if (!/^(?:HEAD|[0-9a-f]{7,40})$/.test(revision)) throw Error("Use a commit hash or HEAD");
  const commit = git("rev-parse","--verify",revision+"^{commit}").trim();
  const scripts = JSON.parse(git("show",commit+":package.json")).scripts;
  const entries = [], counts = {K1:0,K2:0,K3:0,M:0};
  const types = { runner:0, live:0, suite:0 };
  let files = 0, unlocated = 0, review = 0;
  const targetsOf = command => [...new Set(command.match(/scripts\/test-[\w.-]+\.(?:mjs|py)\b/g) || [])];
  const roots = Object.keys(scripts).sort().filter(name=>name.startsWith("test:")).flatMap(name=>targetsOf(scripts[name]));
  const tracked = new Set(git("ls-tree","-r","--name-only","-z",commit,"--","scripts/").split("\0").filter(Boolean));
  const { files: scanned, supplement } = inspectClosure(roots, tracked, file=>git("show",commit+":"+file));
  for (const [name, command] of Object.entries(scripts).sort()) {
    if (!name.startsWith("test:")) continue;
    const kind = /^test:deterministic(?::|$)/.test(name) ? "runner" : name === "test:primary-care-red-flags-live" ? "live" : "suite";
    types[kind]++;
    const targets = targetsOf(command);
    if (!targets.length && kind !== "runner") throw Error("Unresolved test entry " + name);
    const entry = { name, kind, files: [] };
    for (const file of targets) {
      const { rows } = scanned.get(file);
      for (const row of rows) {
        counts[row.category]++;
        if (row.requiresReview) review++;
      }
      files++;
      if (!rows.length) unlocated++;
      entry.files.push(scanned.get(file));
    }
    entries.push(entry);
  }
  return {commit, counts, review, unlocated, types, files, entries, supplement};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = inventory(process.argv[2] || "HEAD");
  if (process.argv.includes("--summary")) {
    const {indirect, indirectTests, helpers, outside, references, unresolved} = result.supplement;
    result.supplement = {
      indirect, indirectTests:indirectTests.map(x=>[x.file,x.rows.length]), helpers:helpers.length,
      helperChecks:helpers.filter(x=>x.rows.length).map(x=>[x.file,x.rows.length]),
      outside, references:references.length, unresolved:unresolved.length,
      missing:unresolved.filter(x=>x.target !== null),
    };
    result.emptyFiles = result.entries.flatMap(e=>e.files.filter(f=>!f.rows.length).map(f=>f.file));
    delete result.entries;
  }
  process.stdout.write(JSON.stringify(result) + "\n");
}
