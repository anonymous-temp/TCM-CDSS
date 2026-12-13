#!/usr/bin/env node
// G6 I11（交付载荷只能由安全核构造）的静态部分：签名调用点、签名密钥读取点、流层下发写点、
// 确定性直出页、复用换绑入口的 AST 清点与许可表，以及总闸两处关键形状。
//
// 能证明的：登记范围内（src/lib、src/app 的 TS/TSX）每一处「给载荷签名」和「向客户端写帧」的语法位置
// 都逐条审过；新增一处、少一处、换了所在函数都会报出来。
// 不能证明的：反射调用（obj[name]()）、运行时拼出的函数名、数据流（签名前的内容从哪里来）。这些由
// scripts/test-rebuild-flow-invariants.mjs 的 I11 行为检查覆盖一部分，其余写在登记的缺口里。
//
// 只读源码，不引业务模块，不联网，不读密钥与病历。单进程峰值约 150 MiB（TypeScript 解析器）。
//   node scripts/quality/g6-delivery-writes.mjs            清点 + 许可表核对 + 负对照
//   node scripts/quality/g6-delivery-writes.mjs --sites    只打印清点到的位置（改许可表时用）
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";

export const SIGNERS = ["signDiagnoseReasoning", "signPrescribeReasoning", "applyDiagnoseContractSignature", "applyPrescribeContractSignature"];
const SIGNER_HOME = "lib/reasoning-contract-signature.ts";
const SIGNING_KEY = "REASONING_CONTRACT_SIGNING_KEY";
const STREAM_FILE = "lib/diagnosis-api.ts";
const BARRIER_FILE = "lib/delivery-final-content.server.ts";
const RAW_WRITERS = ["enq", "enqError", "enqModuleDraft", "enqHeartbeat"];
const DIRECT_RESPONDERS = ["markdownNdjsonResponse"];

// ── 许可表：键 = 文件|所在函数|种类:名字，值 = [次数, 分类, 审查结论] ─────────────────────────────
// 所在函数写成「最外层具名函数/最近的具名函数」。种类：call/ref/reexport 签名函数的调用、当值引用、转出；
// key 签名密钥读取；write 流层写帧；direct 不经流层的确定性直出页；barrier 总闸的构造与调用；rebind 回放换绑入口。
// 分类：
//   barrier      总闸内部（核对之后签名，签后比对哈希）或总闸自身的调用
//   post_barrier 紧跟在同一请求的总闸之后；总闸关闭（CDSS_DELIVERY_GATES=off）时这里是唯一一次签名
//   rebind       同内容结果回放给另一病例编号时只换签名绑定，正文来自此前经总闸交付的可复用结果
//   server_built 服务端确定性构造的内容（不含模型写的临床结论）
//   unverified   2026-10-12 业主决定「签名只标注不拦截」：对未核验的回传辨证换绑后继续（载荷不是安全核构造的）
//   other_hmac   同一把密钥派生的其他凭据（不是辨证/处方合同签名）
//   frame        流层的帧编码函数本身
//   stream       流层出口
//   other_stream 舌象识别流（不带辨证/处方载荷）
export const PERMITS = {
  // 签名函数
  "lib/diagnosis-api.ts|callPrimaryTextModelStream/signFinalDelivery|call:applyDiagnoseContractSignature": [1, "barrier", "总闸的 sign 回调：核对通过后签辨证"],
  "lib/diagnosis-api.ts|callPrimaryTextModelStream/signFinalDelivery|call:applyPrescribeContractSignature": [1, "barrier", "总闸的 sign 回调：核对通过后签处方"],
  "lib/diagnosis-api.ts|callPrimaryTextModelStream/signM04Checkpoint|call:applyPrescribeContractSignature": [1, "post_barrier", "早签检查点：先过 finalDelivery.run，再绑定复核凭据后签；下发时仍经 emit 复核"],
  "lib/diagnosis-api.ts|callPrimaryTextModelStream/start|call:applyDiagnoseContractSignature": [2, "post_barrier", "定稿出口：finalDelivery.run 之后重新绑定复核凭据并签；下发经 emit"],
  "lib/diagnosis-api.ts|callPrimaryTextModelStream/start|call:applyPrescribeContractSignature": [1, "post_barrier", "定稿出口：同上（处方）"],
  "app/api/diagnosis/diagnose/route.ts|handlePost/rebindFinalContent|call:applyDiagnoseContractSignature": [1, "rebind", "阶段结果回放换绑：正文不变，只按本次病例重签"],
  "app/api/diagnosis/prescribe/route.ts|handlePost/rebindFinalContent|call:applyPrescribeContractSignature": [1, "rebind", "阶段结果回放换绑（处方）"],
  "app/api/diagnosis/diagnose/route.ts|computeDiagnose/signedLimitedDiagnosis|call:signDiagnoseReasoning": [1, "server_built", "有限结论页：服务端构造的辨证占位，经流层兜底出口下发"],
  "app/api/diagnosis/prescribe/route.ts|computePrescribe|call:signDiagnoseReasoning": [1, "unverified", "回传辨证签名不符时在本次请求内换绑（10/12 决定）；结果开头附来源提示"],
  "lib/controlled-terminology-confirmation.server.ts|confirmControlledTerminologyMapping|call:signDiagnoseReasoning": [1, "unverified", "医生确认标准术语后重签；原签名不符时只加提示不拒绝"],
  // 同一把密钥的读取点（新增一处读取 = 新增一个能算出同密钥 HMAC 的位置）
  "lib/reasoning-contract-signature.ts|signingKey|key:REASONING_CONTRACT_SIGNING_KEY": [1, "barrier", "合同签名本体"],
  "lib/emergency-clearance.server.ts|signingKey|key:REASONING_CONTRACT_SIGNING_KEY": [1, "other_hmac", "急症放行凭据"],
  "lib/clinical-facts-runtime.ts|attestationKey|key:REASONING_CONTRACT_SIGNING_KEY": [1, "other_hmac", "事实层结论凭据（未设专用键时的后备）"],
  "lib/internal-precompute.ts|internalPrecomputeToken|key:REASONING_CONTRACT_SIGNING_KEY": [1, "other_hmac", "回环预计算标记"],
  "lib/warning-display-receipt.server.ts|receiptMac|key:REASONING_CONTRACT_SIGNING_KEY": [1, "other_hmac", "警示展示回执"],
  "lib/prescription-revision-attestation.server.ts|signingKey|key:REASONING_CONTRACT_SIGNING_KEY": [1, "other_hmac", "医生编辑版审方凭据"],
  // 总闸的构造与调用
  "lib/diagnosis-api.ts|callPrimaryTextModelStream/start|barrier:createFinalDeliveryBarrier": [1, "barrier", "每个请求一个总闸"],
  "lib/diagnosis-api.ts|callPrimaryTextModelStream/start|barrier:finalDelivery.run": [2, "barrier", "两步辨证出口与定稿出口：签名前先过总闸"],
  "lib/diagnosis-api.ts|callPrimaryTextModelStream/signM04Checkpoint|barrier:finalDelivery.run": [1, "barrier", "早签检查点签名前先过总闸"],
  "lib/diagnosis-api.ts|callPrimaryTextModelStream/enqueueClient|barrier:finalDelivery.emit": [1, "barrier", "替换帧的唯一下发入口"],
  // 流层写帧
  "lib/diagnosis-api.ts|enq|write:enqueue": [1, "frame", "正文帧编码"],
  "lib/diagnosis-api.ts|enqModuleDraft|write:enqueue": [1, "frame", "模块预览帧编码"],
  "lib/diagnosis-api.ts|enqHeartbeat|write:enqueue": [1, "frame", "心跳帧编码"],
  "lib/diagnosis-api.ts|enqError|write:enqueue": [1, "frame", "错误帧编码"],
  "lib/diagnosis-api.ts|callPrimaryTextModelStream/enqueueClient|write:enq": [2, "stream", "emit 的写回调（替换帧）与非替换帧的直写；形状另核"],
  "lib/diagnosis-api.ts|callPrimaryTextModelStream/enqueueClient|write:enqError": [1, "stream", "总闸拒绝时只发错误帧"],
  "lib/diagnosis-api.ts|callPrimaryTextModelStream/enqueueModuleDraft|write:enqModuleDraft": [1, "stream", "只读预览帧，定稿后不再发"],
  "lib/diagnosis-api.ts|callPrimaryTextModelStream/enqueueHeartbeat|write:enqHeartbeat": [1, "stream", "心跳"],
  "lib/diagnosis-api.ts|callPrimaryTextModelStream/start|write:enqError": [2, "stream", "超时与异常的错误帧"],
  "lib/diagnosis-api.ts|callGlmStream/start|write:enq": [2, "other_stream", "舌象识别结果与结束帧"],
  "lib/diagnosis-api.ts|callGlmStream/start|write:enqueue": [1, "other_stream", "舌象识别错误帧"],
  "lib/diagnosis-api.ts|callGlmStream/enqueueHeartbeat|write:enqHeartbeat": [1, "other_stream", "舌象识别心跳"],
  // 不经流层的确定性直出页
  "app/api/diagnosis/diagnose/route.ts|computeDiagnose|direct:markdownNdjsonResponse": [1, "server_built", "缺主诉：有限结论页，不签名"],
  "app/api/diagnosis/prescribe/route.ts|computePrescribe|direct:markdownNdjsonResponse": [3, "server_built", "有限辨证、缺主诉、辨证不稳：不含剂量的页"],
  "app/api/diagnosis/assess/route.ts|handlePost|direct:markdownNdjsonResponse": [1, "server_built", "随访与风险：确定性投影加受限撰写，不是辨证/处方载荷"],
  "app/api/diagnosis/collect/route.ts|handlePost|direct:markdownNdjsonResponse": [1, "server_built", "采集回执"],
  "app/api/diagnosis/question/route.ts|handlePost|direct:markdownNdjsonResponse": [1, "server_built", "追问：红旗时的固定计划"],
  "app/api/diagnosis/question/route.ts|questionStageResponse|direct:markdownNdjsonResponse": [3, "server_built", "追问计划与兜底"],
  // 回放换绑入口
  "app/api/diagnosis/diagnose/route.ts|handlePost|rebind:rebindFinalContent": [1, "rebind", "辨证回放换绑"],
  "app/api/diagnosis/prescribe/route.ts|handlePost|rebind:rebindFinalContent": [1, "rebind", "处方回放换绑"],
};

const text = (node, tree) => node.getText(tree).replace(/\s+/gu, " ");
const functionLike = (node) => ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node) || ts.isMethodDeclaration(node);
/** 具名函数：函数声明/方法名，或「const 名 = 函数」「属性名: 函数」里的名字。 */
function functionName(at) {
  if ((ts.isFunctionDeclaration(at) || ts.isMethodDeclaration(at) || ts.isFunctionExpression(at)) && at.name) return at.name.getText();
  const holder = at.parent;
  if (holder && ts.isVariableDeclaration(holder) && ts.isIdentifier(holder.name)) return holder.name.text;
  if (holder && ts.isPropertyAssignment(holder)) return holder.name.getText().replace(/^["']|["']$/gu, "");
  return "";
}
/** 所在位置：最外层具名函数/最近的具名函数（两者相同或只有一层时只写一个）。同名的内层函数（两条流的 start）因此分得开。 */
function scopeName(node) {
  const names = [];
  for (let at = node.parent; at; at = at.parent) {
    const name = functionLike(at) ? functionName(at) : "";
    if (name) names.push(name);
  }
  if (!names.length) return "";
  const nearest = names[0], outer = names.at(-1);
  return outer === nearest ? nearest : `${outer}/${nearest}`;
}
const calleeName = (node) => ts.isIdentifier(node) ? node.text : ts.isPropertyAccessExpression(node) ? node.name.text
  : ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression) ? node.argumentExpression.text : undefined;

/** 一个文件里与交付构造有关的语法位置。 */
export function deliverySites(file, source) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const sites = [];
  const add = (node, kind, name) => sites.push({ file, scope: scopeName(node), kind, name,
    line: tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1, expression: text(node, tree).slice(0, 160) });
  const signerAlias = new Map(SIGNERS.map((name) => [name, name]));
  const inStream = file === STREAM_FILE;
  const visit = (node) => {
    if (ts.isImportDeclaration(node) && node.importClause?.namedBindings && ts.isNamedImports(node.importClause.namedBindings)) {
      for (const spec of node.importClause.namedBindings.elements) {
        const imported = (spec.propertyName || spec.name).text;
        if (SIGNERS.includes(imported)) signerAlias.set(spec.name.text, imported);
      }
      return;
    }
    if (ts.isExportDeclaration(node) && node.exportClause && ts.isNamedExports(node.exportClause)) {
      for (const spec of node.exportClause.elements) {
        const exported = (spec.propertyName || spec.name).text;
        if (SIGNERS.includes(exported) && file !== SIGNER_HOME) add(spec, "reexport", exported);
      }
      return;
    }
    if (file !== SIGNER_HOME) {
      if (ts.isCallExpression(node)) {
        const name = calleeName(node.expression);
        const signer = ts.isIdentifier(node.expression) ? signerAlias.get(name) : SIGNERS.includes(name) ? name : undefined;
        if (signer) add(node, "call", signer);
      } else if (ts.isIdentifier(node) && signerAlias.has(node.text)) {
        // 不是调用的引用：把签名函数当值传走（回调、别名变量、对象属性）。
        const parent = node.parent;
        const calleeUse = ts.isCallExpression(parent) && parent.expression === node;
        const declares = (ts.isVariableDeclaration(parent) || ts.isParameter(parent) || ts.isFunctionDeclaration(parent) || ts.isBindingElement(parent)) && parent.name === node;
        const memberName = ts.isPropertyAccessExpression(parent) && parent.name === node;
        const keyOnly = ts.isPropertyAssignment(parent) && parent.name === node;
        if (!calleeUse && !declares && !memberName && !keyOnly) add(node, "ref", signerAlias.get(node.text));
      } else if ((ts.isPropertyAccessExpression(node) && SIGNERS.includes(node.name.text) || ts.isElementAccessExpression(node) && SIGNERS.includes(calleeName(node)))
          && !(ts.isCallExpression(node.parent) && node.parent.expression === node)) add(node, "ref", calleeName(node));
    }
    // 密钥读取：process.env.KEY、env["KEY"]、解构 { KEY } 都算。
    if (ts.isPropertyAccessExpression(node) && node.name.text === SIGNING_KEY) add(node, "key", SIGNING_KEY);
    else if (ts.isElementAccessExpression(node) && calleeName(node) === SIGNING_KEY) add(node, "key", SIGNING_KEY);
    else if (ts.isBindingElement(node) && (node.propertyName || node.name).getText(tree) === SIGNING_KEY) add(node, "key", SIGNING_KEY);
    if (ts.isCallExpression(node)) {
      const name = calleeName(node.expression);
      if (inStream && ts.isIdentifier(node.expression) && RAW_WRITERS.includes(name)) add(node, "write", name);
      if (inStream && ts.isPropertyAccessExpression(node.expression) && name === "enqueue") add(node, "write", "enqueue");
      if (DIRECT_RESPONDERS.includes(name)) add(node, "direct", name);
      if (name === "createFinalDeliveryBarrier" && file !== BARRIER_FILE) add(node, "barrier", name);
      if (ts.isPropertyAccessExpression(node.expression) && ["run", "emit"].includes(name) && text(node.expression.expression, tree) === "finalDelivery") add(node, "barrier", `finalDelivery.${name}`);
    }
    if (ts.isPropertyAssignment(node) && node.name.getText(tree) === "rebindFinalContent") add(node, "rebind", "rebindFinalContent");
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return { tree, sites };
}

const key = (site) => `${site.file}|${site.scope}|${site.kind}:${site.name}`;
function sourceList(root) {
  const out = [];
  for (const dir of ["lib", "app"]) for (const entry of readdirSync(`${root}/src/${dir}`, { recursive: true })) {
    const file = `${dir}/${String(entry).replaceAll("\\", "/")}`;
    if (/\.[cm]?tsx?$/u.test(file) && !file.endsWith(".d.ts")) out.push(file);
  }
  return out.sort();
}

// ── 总闸与流层出口的形状：这两处是「只有核对过的内容才写得出去」的语法依据 ─────────────────────
function findFunction(root, name) {
  let found;
  const visit = (node) => {
    if (found) return;
    if ((ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) && node.name?.getText() === name) found = node;
    else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name && node.initializer && functionLike(node.initializer)) found = node.initializer;
    else ts.forEachChild(node, visit);
  };
  ts.forEachChild(root, visit);
  return found;
}
const calls = (root, tree, predicate) => {
  const out = [];
  const visit = (node) => { if (ts.isCallExpression(node) && predicate(text(node.expression, tree), node)) out.push(node); ts.forEachChild(node, visit); };
  visit(root);
  return out;
};
const statementsOf = (fn) => fn?.body && ts.isBlock(fn.body) ? [...fn.body.statements] : [];
const throwsCode = (node, tree, code) => Boolean(node && ts.isIfStatement(node) && text(node.thenStatement, tree).includes(`throw new Error("${code}")`));

/** 流层：替换帧只能从 emit 的写回调写出；总闸开着时不落到下面的直写。 */
export function streamExitShape(source) {
  const { tree } = deliverySites(STREAM_FILE, source);
  const problems = [];
  const enqueueClient = findFunction(tree, "enqueueClient");
  if (!enqueueClient) return ["找不到 enqueueClient"];
  // 1) 全文件带替换标记的原始写帧只有一处，且在 finalDelivery.emit 的回调里
  const markerWrites = calls(tree, tree, (callee, node) => callee === "enq" && node.arguments.some((arg) => text(arg, tree).includes("STREAM_REPLACE_MARKER")));
  if (markerWrites.length !== 1) problems.push(`带替换标记的原始写帧应恰有 1 处，实际 ${markerWrites.length}`);
  for (const write of markerWrites) {
    let inside = false;
    for (let at = write.parent; at && !inside; at = at.parent) inside = ts.isCallExpression(at) && text(at.expression, tree) === "finalDelivery.emit";
    if (!inside) problems.push(`替换帧不在 finalDelivery.emit 的写回调里：第 ${tree.getLineAndCharacterOfPosition(write.getStart(tree)).line + 1} 行`);
    const callback = write.parent && (function up(node) { return !node ? undefined : ts.isArrowFunction(node) || ts.isFunctionExpression(node) ? node : up(node.parent); })(write.parent);
    const param = callback?.parameters[0]?.name.getText(tree);
    if (!param || text(write.arguments[1], tree) !== `\`\${STREAM_REPLACE_MARKER}\${${param}}\``) problems.push("写回调没有原样写出总闸交回的内容");
  }
  // 2) enqueueClient：替换帧分支里，总闸开着就交给 emit 并返回
  const markerBranch = statementsOf(enqueueClient).find((node) => ts.isIfStatement(node) && text(node.expression, tree) === "content.startsWith(STREAM_REPLACE_MARKER)");
  if (!markerBranch) problems.push("enqueueClient 没有替换帧分支");
  else {
    const inner = (ts.isBlock(markerBranch.thenStatement) ? [...markerBranch.thenStatement.statements] : [])
      .find((node) => ts.isIfStatement(node) && text(node.expression, tree) === 'finalDelivery && deliveryPolicy.mode !== "off"');
    const body = inner && ts.isBlock(inner.thenStatement) ? [...inner.thenStatement.statements] : [];
    if (!inner) problems.push("替换帧分支没有「总闸开着」的判断");
    else {
      if (!body.length || !ts.isReturnStatement(body.at(-1)) || body.at(-1).expression) problems.push("总闸分支末尾不是无条件返回（替换帧会落到直写）");
      if (calls(inner.thenStatement, tree, (callee) => callee === "finalDelivery.emit").length !== 1) problems.push("总闸分支没有恰好一次 finalDelivery.emit");
      if (inner.elseStatement) problems.push("总闸分支多了 else");
    }
  }
  // 3) 总闸的构造参数：签名函数与安全合同核对
  const barrier = calls(tree, tree, (callee) => callee === "createFinalDeliveryBarrier")[0];
  const options = barrier?.arguments[0];
  if (!barrier || !options || !ts.isObjectLiteralExpression(options)) problems.push("找不到 createFinalDeliveryBarrier 的构造参数");
  else {
    const prop = (name) => options.properties.find((item) => ts.isPropertyAssignment(item) && item.name.getText(tree) === name);
    if (!prop("sign") || text(prop("sign").initializer, tree) !== "signFinalDelivery") problems.push("总闸的 sign 不是 signFinalDelivery");
    const accept = prop("accept") ? text(prop("accept").initializer, tree) : "";
    for (const required of ["reasoningV2SchemaIssueCode(", "m03SafetyContractIssue(", "m04SafetyContractIssue("]) if (!accept.includes(required)) problems.push(`总闸的 accept 没有调用 ${required.slice(0, -1)}`);
    if (!prop("fallback")) problems.push("总闸没有 fallback");
  }
  return problems;
}

/** 总闸本体：签名之后必须比对哈希；emit 只写登记过的核对结果。 */
export function barrierShape(source) {
  const { tree } = deliverySites(BARRIER_FILE, source);
  const problems = [];
  const barrier = findFunction(tree, "createFinalDeliveryBarrier");
  if (!barrier) return ["找不到 createFinalDeliveryBarrier"];
  const run = findFunction(barrier, "run"), emit = findFunction(barrier, "emit"), checkSigned = findFunction(barrier, "checkSigned");
  if (!run || !emit || !checkSigned) return ["总闸缺少 run / emit / checkSigned"];
  // 签名调用：每一处之后、同一语句块内、返回之前必须有 checkSigned
  const signs = calls(run, tree, (callee) => callee === "options.sign");
  if (signs.length < 1) problems.push("run 里没有签名调用");
  for (const sign of signs) {
    let statement = sign;
    while (statement.parent && !ts.isBlock(statement.parent)) statement = statement.parent;
    const block = statement.parent && ts.isBlock(statement.parent) ? [...statement.parent.statements] : [];
    const after = block.slice(block.indexOf(statement) + 1);
    const returnAt = after.findIndex((node) => ts.isReturnStatement(node));
    const guarded = after.slice(0, returnAt < 0 ? after.length : returnAt)
      .some((node) => calls(node, tree, (callee) => callee === "checkSigned").length > 0);
    if (!guarded) problems.push(`签名之后没有比对哈希：第 ${tree.getLineAndCharacterOfPosition(sign.getStart(tree)).line + 1} 行`);
  }
  // checkSigned：类型或哈希不同就抛错，之后才登记
  const checkBody = statementsOf(checkSigned);
  const throwAt = checkBody.findIndex((node) => throwsCode(node, tree, "delivery_changed_after_gate"));
  const setAt = checkBody.findIndex((node) => text(node, tree).startsWith("verified.set("));
  if (throwAt < 0 || setAt < 0 || throwAt > setAt) problems.push("checkSigned 没有先比对后登记");
  else {
    const condition = text(checkBody[throwAt].expression, tree);
    if (!condition.includes("snapshot.kind !== kind") || !condition.includes("deliveryHash(snapshot.candidate) !== expectedHash")) problems.push("checkSigned 的比对条件被改动");
  }
  // emit：关闭时拒绝、取 run 的结果、未登记则抛错、最后才写
  const emitBody = statementsOf(emit);
  const [off, value, guard, write] = emitBody;
  if (emitBody.length !== 4) problems.push(`emit 应恰有 4 条语句，实际 ${emitBody.length}`);
  if (!throwsCode(off, tree, "delivery_barrier_disabled") || !off || text(off.expression, tree) !== 'policy.mode === "off"') problems.push("emit 在总闸关闭时没有拒绝");
  if (!value || text(value, tree) !== "const value = await run(input);") problems.push("emit 写出的不是 run 的结果");
  if (!throwsCode(guard, tree, "delivery_unverified_output") || !guard || text(guard.expression, tree) !== "verified.get(keyOf(splitDeliveryContent(value, options.stage))) !== value") problems.push("emit 没有核对「登记过的结果」");
  if (!write || text(write, tree) !== "write(value);") problems.push("emit 的最后一步不是写出同一个值");
  if (calls(barrier, tree, (callee) => callee === "write").length !== 1) problems.push("总闸里 write 不止一处");
  return problems;
}

const siteCache = new Map();
const shapeCache = new Map();
const cachedShape = (kind, source, compute) => {
  const hit = shapeCache.get(kind);
  if (hit && hit.source === source) return hit.problems;
  const problems = compute(source);
  shapeCache.set(kind, { source, problems });
  return problems;
};
export function auditDeliveryWrites({ root = process.cwd(), extraFiles = {}, permits = PERMITS, replace = {} } = {}) {
  const read = (file) => replace[file] ?? readFileSync(`${root}/src/${file}`, "utf8");
  const sites = [];
  const files = sourceList(root);
  for (const file of files) {
    const source = read(file);
    if (!SIGNERS.some((name) => source.includes(name)) && !source.includes(SIGNING_KEY) && file !== STREAM_FILE
      && !DIRECT_RESPONDERS.some((name) => source.includes(name)) && !/rebindFinalContent|createFinalDeliveryBarrier|finalDelivery/u.test(source)) continue;
    const hit = siteCache.get(file);
    if (hit && hit.source === source) { sites.push(...hit.sites); continue; }
    const found = deliverySites(file, source).sites;
    if (!(file in replace)) siteCache.set(file, { source, sites: found });
    sites.push(...found);
    if (source.length > 200_000) globalThis.gc?.();
  }
  for (const [file, source] of Object.entries(extraFiles)) sites.push(...deliverySites(file, source).sites);
  const counts = new Map();
  for (const site of sites) counts.set(key(site), (counts.get(key(site)) || 0) + 1);
  const findings = [];
  for (const site of sites) {
    if (!permits[key(site)]) findings.push({ reason: ["write", "direct", "barrier", "rebind"].includes(site.kind) ? "未登记的下发写点" : "未登记的签名调用或密钥读取", ...site });
  }
  for (const [id, [count]] of Object.entries(permits)) {
    const seen = counts.get(id) || 0;
    if (seen !== count) findings.push({ reason: seen ? "登记次数与实际不符" : "过期的登记（位置已不存在）", key: id, expected: count, actual: seen });
  }
  for (const problem of cachedShape("stream", read(STREAM_FILE), streamExitShape)) findings.push({ reason: `流层出口形状：${problem}`, file: STREAM_FILE });
  for (const problem of cachedShape("barrier", read(BARRIER_FILE), barrierShape)) findings.push({ reason: `总闸形状：${problem}`, file: BARRIER_FILE });
  globalThis.gc?.();
  return { files: files.length, sites, findings, inventory: Object.fromEntries([...counts].sort()) };
}

/** 负对照：每一条都把一处写坏，审计必须报出来。返回 [{ name, fired }]。 */
export function deliveryWriteControls(root = process.cwd()) {
  const stream = readFileSync(`${root}/src/${STREAM_FILE}`, "utf8");
  const barrier = readFileSync(`${root}/src/${BARRIER_FILE}`, "utf8");
  const fires = (options, match) => auditDeliveryWrites({ root, ...options }).findings.some((row) => match(row));
  const lib = (name, body) => ({ extraFiles: { [`lib/${name}.ts`]: body } });
  const mutate = (source, from, to) => { if (!source.includes(from)) throw new Error(`负对照的替换目标不存在：${from.slice(0, 60)}`); return source.replace(from, to); };
  const unregistered = (row) => row.reason === "未登记的签名调用或密钥读取";
  const controls = [
    ["新文件直接调用签名函数", lib("zz-control-a", 'import { signPrescribeReasoning } from "./reasoning-contract-signature";\nexport function leak(rx: never, ctx: never) { return signPrescribeReasoning(rx, ctx); }'), unregistered],
    ["改名导入后调用", lib("zz-control-b", 'import { applyPrescribeContractSignature as stamp } from "./reasoning-contract-signature";\nexport const leak = (content: string, ctx: never) => stamp(content, ctx);'), unregistered],
    ["整模块导入后按属性调用", lib("zz-control-c", 'import * as contract from "./reasoning-contract-signature";\nexport const leak = (rx: never, ctx: never) => contract.signDiagnoseReasoning(rx, ctx);'), unregistered],
    ["把签名函数当值传走", lib("zz-control-d", 'import { signDiagnoseReasoning } from "./reasoning-contract-signature";\nexport const handlers = { seal: signDiagnoseReasoning };'), (row) => unregistered(row) && row.kind === "ref"],
    ["从别的模块转出签名函数", lib("zz-control-e", 'export { signDiagnoseReasoning } from "./reasoning-contract-signature";'), (row) => unregistered(row) && row.kind === "reexport"],
    ["新增一处密钥读取", lib("zz-control-f", "export const secret = () => process.env.REASONING_CONTRACT_SIGNING_KEY;"), (row) => unregistered(row) && row.kind === "key"],
    ["已登记函数里多签一次", { replace: { "app/api/diagnosis/prescribe/route.ts": mutate(readFileSync(`${root}/src/app/api/diagnosis/prescribe/route.ts`, "utf8"),
      "      signedPriorReasoning = signDiagnoseReasoning(submittedPriorReasoning, buildDiagnoseContractSignatureContext(parsed.caseState));",
      "      signedPriorReasoning = signDiagnoseReasoning(submittedPriorReasoning, buildDiagnoseContractSignatureContext(parsed.caseState));\n      signedPriorReasoning = signDiagnoseReasoning(signedPriorReasoning, buildDiagnoseContractSignatureContext(parsed.caseState));") } },
      (row) => row.reason === "登记次数与实际不符"],
    ["新增一处不经流层的直出页", lib("zz-control-g", 'import { markdownNdjsonResponse } from "./diagnosis-safety";\nexport const page = (content: string) => markdownNdjsonResponse(content);'), (row) => row.reason === "未登记的下发写点" && row.kind === "direct"],
    ["流层新增一处原始写帧", { replace: { [STREAM_FILE]: mutate(stream, "      const enqueueModuleDraft = (frame: StreamModuleDraftFrame) => {", "      const sideWrite = (content: string) => enq(ctrl, content);\n      const enqueueModuleDraft = (frame: StreamModuleDraftFrame) => {") } },
      (row) => row.reason === "未登记的下发写点" && row.kind === "write"],
    ["登记了已不存在的位置", { permits: { ...PERMITS, "lib/zz-gone.ts|gone|call:signDiagnoseReasoning": [1, "barrier", "负对照"] } }, (row) => row.reason.startsWith("过期的登记")],
    ["流层：总闸判断被改成恒假", { replace: { [STREAM_FILE]: mutate(stream, 'if (finalDelivery && deliveryPolicy.mode !== "off") {\n            finalDeliveryPending', "if (false) {\n            finalDeliveryPending") } }, (row) => row.reason.startsWith("流层出口形状")],
    ["流层：总闸分支去掉返回", { replace: { [STREAM_FILE]: mutate(stream, "            });\n            return;\n          }\n          if (enforceElementClosure) {", "            });\n          }\n          if (enforceElementClosure) {") } }, (row) => row.reason.includes("无条件返回")],
    ["流层：绕过 emit 直接写替换帧", { replace: { [STREAM_FILE]: mutate(stream, "      const enqueueModuleDraft = (frame: StreamModuleDraftFrame) => {", "      const sideDoor = (content: string) => enq(ctrl, `${STREAM_REPLACE_MARKER}${content}`);\n      const enqueueModuleDraft = (frame: StreamModuleDraftFrame) => {") } },
      (row) => row.reason.includes("带替换标记的原始写帧") || row.reason.includes("不在 finalDelivery.emit")],
    ["流层：写回调改写总闸交回的内容", { replace: { [STREAM_FILE]: mutate(stream, "enq(ctrl, `${STREAM_REPLACE_MARKER}${final}`);", "enq(ctrl, `${STREAM_REPLACE_MARKER}${final.trim()}`);") } }, (row) => row.reason.includes("原样写出")],
    ["流层：总闸换了签名函数", { replace: { [STREAM_FILE]: mutate(stream, "        sign: signFinalDelivery,", "        sign: (content) => content,") } }, (row) => row.reason.includes("sign 不是")],
    ["总闸：背景核对分支签后不比对", { replace: { [BARRIER_FILE]: mutate(barrier, "      checkSigned(signed, kind, expectedHash);\n", "") } }, (row) => row.reason.includes("签名之后没有比对哈希")],
    ["总闸：同步核对分支签后不比对", { replace: { [BARRIER_FILE]: mutate(barrier, "    checkSigned(final, kind, checked.hash);\n", "") } }, (row) => row.reason.includes("签名之后没有比对哈希")],
    ["总闸：比对条件放宽", { replace: { [BARRIER_FILE]: mutate(barrier, "snapshot.kind !== kind || deliveryHash(snapshot.candidate) !== expectedHash", "snapshot.kind !== kind") } }, (row) => row.reason.includes("比对条件")],
    ["总闸：emit 不核对登记", { replace: { [BARRIER_FILE]: mutate(barrier, '    if (verified.get(keyOf(splitDeliveryContent(value, options.stage))) !== value) {\n      throw new Error("delivery_unverified_output");\n    }\n', "") } }, (row) => row.reason.startsWith("总闸形状：emit")],
    ["总闸：关闭时不拒绝", { replace: { [BARRIER_FILE]: mutate(barrier, '    if (policy.mode === "off") throw new Error("delivery_barrier_disabled");\n', "") } }, (row) => row.reason.startsWith("总闸形状：emit")],
  ];
  return controls.map(([name, options, match]) => {
    try { return { name, fired: fires(options, match) }; } catch (error) { return { name, fired: false, error: String(error?.message || error).slice(0, 160) }; }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const audit = auditDeliveryWrites();
  if (process.argv.includes("--sites")) {
    for (const site of audit.sites) console.log(`${key(site)}  :${site.line}  ${site.expression}`);
    process.exit(0);
  }
  const controls = deliveryWriteControls();
  for (const [id, count] of Object.entries(audit.inventory)) console.log(`${String(count).padStart(3)}  ${id}${PERMITS[id] ? `  [${PERMITS[id][1]}]` : ""}`);
  for (const row of audit.findings) console.error("发现", JSON.stringify(row));
  for (const row of controls.filter((item) => !item.fired)) console.error("负对照未命中", JSON.stringify(row));
  console.log(JSON.stringify({ files: audit.files, sites: audit.sites.length, findings: audit.findings.length, controls: controls.length, deadControls: controls.filter((item) => !item.fired).length }));
  process.exit(audit.findings.length || controls.some((item) => !item.fired) ? 1 : 0);
}
