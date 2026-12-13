// G1 接口契约（冻结）的套件：对外接口文档 × 真实路由 × 冻结基线，以及每道检查的正对照与负对照。
//
// 跑法：node scripts/test-rebuild-interfaces.mjs        （单进程，约 30 秒，峰值约 0.7 GB；不联网、不调模型）
//       G1_SKIP_LIVE=1 node scripts/test-rebuild-interfaces.mjs   （只跑解析与对照，不调真实路由，约 1 秒）
// 管线口径跟随 CDSS_PIPELINE（缺省 v1）；v2 下真实路由应同样通过冻结基线（新增路径只记 additive）。
//
// 覆盖口径（以文档为准，不虚报）：§2 总表 14 行（13 个路径，库存导入/查询同一路径两种方法）+ 附录 A 两个接口 = 16 个 METHOD+路径；
// 16 个全部真实调用；其中 14 个拿到正常业务响应。M03/M04 正常结论需模型，本机只探到失败兜底与错误码，其出参由
// g1-arm-shape.mjs 用两臂真实输出核对（M04 出参表也由合成正/负对照覆盖）。
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createJiti } from "jiti";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseDocContract, parseRouteTable, extractEnum, parseTypeCell, splitRow } from "./quality/g1-doc-contract.mjs";
import { shapeOf, serializeShape, deserializeShape, diffShapes, synthesizeFromFields, checkFieldsAgainstDoc } from "./quality/g1-shape.mjs";
import { runContract, compareWithBaseline, checkErrorProbe, checkNdjsonProbe, documentedFrames, baselineFromReport, SECTION_SOURCES, DEFAULT_BASELINE } from "./quality/g1-interface-contract.mjs";
import { loadArm, checkArm, compareArms } from "./quality/g1-arm-shape.mjs";
import { auditModificationSources, compareModificationSources } from "./quality/g1-modification-sources.mjs";

const DOC_PATH = "docs/中医CDSS-对外接口文档.md";
const doc = readFileSync(DOC_PATH, "utf8");
const contract = parseDocContract(doc);
const section = (id) => contract.routes.find((route) => route.section === id);
const clone = (value) => JSON.parse(JSON.stringify(value));

const failures = [];
const passed = [];
async function check(name, fn) {
  try { await fn(); passed.push(name); } catch (error) { failures.push(`${name}: ${error.message}`); }
}

// ── 1 解析器 ──
await check("G1-01 表格行拆分尊重 \\| 转义", () => {
  assert.deepEqual(splitRow("| `cursor` / `nextCursor` | number \\| null | 说明 |"), ["`cursor` / `nextCursor`", "number | null", "说明"]);
});
await check("G1-02 类型格：可空、数组、可选、非类型", () => {
  assert.deepEqual([...parseTypeCell("string / null").types].sort(), ["null", "string"]);
  assert.deepEqual([...parseTypeCell("string[]，可选").types], ["array"]);
  assert.equal(parseTypeCell("string[]，可选").optional, true);
  assert.deepEqual([...parseTypeCell("number / string，可选").types].sort(), ["number", "string"]);
  assert.equal(parseTypeCell("院内药名"), null);
  assert.equal(parseTypeCell("—"), null);
});
await check("G1-03 枚举抽取：串、注释夹段、固定值、对象字面量与普通说明不收", () => {
  assert.deepEqual(extractEnum("`ask`（需追问）/ `proceed`（无需追问）。**V2.36 起**…"), ["ask", "proceed"]);
  assert.deepEqual(extractEnum("`verified` 本次数值对应 / `unverified_dose` 待核对 / 普通药高于上限时判为 `verified`，原值写在 `verificationReasons` 首条 / `identity_pending` 药名待确认"), ["verified", "unverified_dose", "identity_pending"]);
  assert.deepEqual(extractEnum("固定 `tcm-cdss-m02-plan-v1`"), ["tcm-cdss-m02-plan-v1"]);
  assert.equal(extractEnum("**V2.14 起恒为 `null`**"), undefined);
  assert.equal(extractEnum("`{kind, sourceRef, sourceQuote}`，`a` / `b`"), undefined);
  assert.equal(extractEnum("如 `归脾汤加减`；无受治理方名时为 `本例辨证组方`"), undefined);
});
await check("G1-04 文档路由清单：总表 14 行、含出参定义的接口小节齐全", () => {
  const table = parseRouteTable(doc);
  assert.equal(table.length, 14, `§2 总表应为 14 行，实际 ${table.length}`);
  const endpoints = new Set(contract.routes.flatMap((route) => route.endpoints.map((e) => `${e.method} ${e.path}`)));
  for (const row of table) {
    if (row.method === "GET" && row.path === "/api/drug-inventory") continue; // §4.11 无「接口地址」行，与 §4.10 同一节
    assert.ok(endpoints.has(`${row.method} ${row.path}`), `§2 #${row.no} ${row.method} ${row.path} 在 §4 没有接口地址`);
  }
  for (const appendix of ["POST /api/diagnosis/his-scheme", "GET /api/diagnosis/health"]) assert.ok(endpoints.has(appendix), `附录缺 ${appendix}`);
  const fieldCounts = Object.fromEntries(contract.routes.map((route) => [route.section, route.fields.length]));
  for (const [id, min] of Object.entries({ "4.3": 8, "4.4": 50, "4.5": 110, "4.6": 6, "4.7": 16, "4.8": 5, "4.9": 12, "4.10": 15, "4.10.1": 11, "A.1": 38 })) {
    assert.ok((fieldCounts[id] || 0) >= min, `§${id} 出参表只解析出 ${fieldCounts[id] || 0} 个字段（应 ≥${min}），文档写法变了或解析器坏了`);
  }
  const enums = contract.routes.flatMap((route) => route.fields.filter((field) => field.enum));
  assert.ok(enums.length >= 30, `只解析出 ${enums.length} 个枚举字段`);
  assert.deepEqual(section("4.7").fields.find((f) => f.path === "safetyGate.status").enum, ["red_flag", "needs_information", "ready"]);
  assert.deepEqual(section("4.5").fields.find((f) => f.path === "formula.candidates[].herbs[].role").enum, ["君", "臣", "佐", "使"]);
});
await check("G1-05b 两阶段顶层字段逐项与结构合同核对，禁止用同数量的陌生字段替换", async () => {
  const jiti = createJiti(import.meta.url, { alias: { "@": join(process.cwd(), "src") } });
  const { ReasoningV2Schema } = await jiti.import("../src/lib/diagnosis-types.ts");
  const keys = Object.keys(ReasoningV2Schema.shape).sort();
  assert.ok(keys.includes("clinicalReview") && keys.includes("contractSignatureVersion"));
  const verify = fields => assert.deepEqual(fields.filter(f => !f.path.includes(".")).map(f => f.path).sort(), keys);
  for (const id of ["4.4", "4.5"]) {
    const fields = section(id).fields;
    verify(fields);
    assert.throws(() => verify(fields.map(f => f.path === "clinicalReview" ? {...f,path:"debug"} : f)), assert.AssertionError);
    const sample = synthesizeFromFields(fields);
    for (const [key,bad] of [["clinicalReview", true],["completeness", []],["contractSignatureVersion", 3],
      ...(id === "4.4" ? [["formula", {}],["nonPharma", {}]] : [["overview", []],["therapy", ""]])]) {
      const result = checkFieldsAgainstDoc(id, fields, [{...sample, [key]:bad}], {completeTop:true});
      assert.ok(result.findings.some(x=>x.startsWith(`B-type §${id} ${key}：`)), id+" "+key);
    }
  }
});
await check("G1-05 §3.5 帧模板：四种 type 帧与 content/error", () => {
  const frames = documentedFrames(doc);
  assert.deepEqual([...frames.typed.keys()].sort(), ["followup_timeline", "heartbeat", "module_draft", "warning_profile"]);
  assert.deepEqual([...frames.typed.get("followup_timeline")].sort(), ["timelineItems", "type"]);
});

// ── 2 文档字段检查：正对照与负对照（合成对象，不含病历） ──
const SYNTH_SECTIONS = ["4.3", "4.4", "4.5", "4.6", "4.7", "4.8", "4.9", "4.10.1", "A.1"];
await check("G1-06 正对照：按文档合成的对象在各节零不一致", () => {
  for (const id of SYNTH_SECTIONS) {
    const route = section(id);
    const result = checkFieldsAgainstDoc(id, route.fields, [synthesizeFromFields(route.fields)], { completeTop: true });
    assert.deepEqual(result.findings, [], `§${id} 合规合成对象报了不一致`);
    assert.equal(result.coverage.observed, route.fields.length, `§${id} 合成对象有字段没观测到`);
  }
});
await check("G1-07 负对照：删必有字段 / 改类型 / 越界枚举 / 多出顶层键 / 可选字段缺失不报", () => {
  const route = section("4.4");
  const base = synthesizeFromFields(route.fields);
  const run = (mutate) => { const value = clone(base); mutate(value); return checkFieldsAgainstDoc("4.4", route.fields, [value], { completeTop: true }).findings; };
  assert.ok(run((v) => { delete v.overview.primarySyndrome; }).some((f) => f.startsWith("B-missing §4.4 overview.primarySyndrome")), "删字段未抓到");
  assert.ok(run((v) => { v.overview.tcmDiseaseName = 7; }).some((f) => f.startsWith("B-type §4.4 overview.tcmDiseaseName")), "改类型未抓到");
  assert.ok(run((v) => { v.overview.primarySyndromeResolution = "mostly"; }).some((f) => f.startsWith("B-enum §4.4 overview.primarySyndromeResolution")), "越界枚举未抓到");
  assert.ok(run((v) => { v.debugTrace = {}; }).some((f) => f.startsWith("C-undocumented-top §4.4 debugTrace")), "多出顶层键未抓到");
  assert.ok(run((v) => { v.pathogenesis.chain = [{ ...v.pathogenesis.chain[0], nodeId: null }]; }).some((f) => f.startsWith("B-type §4.4 pathogenesis.chain[].nodeId")), "数组元素改类型未抓到");
  assert.deepEqual(run((v) => { delete v.terminologyMappings; delete v.westernDiagnosis.primary.coding; }), [], "可选字段缺失不该报");
  assert.deepEqual(run((v) => { v.pathogenesis.chain = []; }), [], "数组为空时子字段应记未观测而不是缺失");
});
await check("G1-08 负对照：文档删掉一行，实现照旧出这个键 → 报文档漏登记", () => {
  const mutated = doc.replace(/^\| `latencyMs` \|.*$/m, "");
  assert.notEqual(mutated, doc);
  const route = parseDocContract(mutated).routes.find((r) => r.section === "4.7");
  const body = synthesizeFromFields(section("4.7").fields);
  const findings = checkFieldsAgainstDoc("4.7", route.fields, [body], { completeTop: true }).findings;
  assert.ok(findings.includes("C-undocumented-top §4.7 latencyMs：响应顶层有、出参表没列"), findings.join("\n"));
});
await check("G1-09 负对照：文档改了取值集合，实现仍出旧值 → 报越界", () => {
  const mutated = doc.replace("`red_flag`（有红旗）/ `needs_information`", "`red_alert`（有红旗）/ `needs_information`");
  const route = parseDocContract(mutated).routes.find((r) => r.section === "4.7");
  const body = synthesizeFromFields(section("4.7").fields);
  const findings = checkFieldsAgainstDoc("4.7", route.fields, [body], { completeTop: true }).findings;
  assert.ok(findings.some((f) => f.startsWith("B-enum §4.7 safetyGate.status")), findings.join("\n"));
});

// ── 3 错误码与流协议 ──
const general = { statuses: new Set([400, 401, 403, 409, 413, 415, 422, 429, 503, 304]), codes: new Map([["idempotency_conflict", 409], ["invalid_m03_signature", 409]]), text: "" };
await check("G1-10 错误码负对照：未列状态码 / 未登记 code / code 状态码不符 / 响应体与文档不符", () => {
  const route = section("4.2");
  const probe = (status, body) => ({ id: "x", variant: "y", status, body, kind: "json" });
  assert.ok(checkErrorProbe(probe(418, { error: "x" }), route, general, "").some((f) => f.startsWith("D-status")));
  assert.ok(checkErrorProbe(probe(400, { error: "x", code: "brand_new_code" }), route, general, "").some((f) => f.startsWith("D-code ")));
  assert.ok(checkErrorProbe(probe(400, { error: "x", code: "idempotency_conflict" }), route, general, "").some((f) => f.startsWith("D-code-status")));
  assert.ok(checkErrorProbe(probe(400, { error: "userInput missing" }), route, general, "").some((f) => f.startsWith("D-body")));
  assert.deepEqual(checkErrorProbe(probe(400, { error: "userInput required" }), route, general, ""), [], "正对照：与文档一致不该报");
});
await check("G1-11 流协议负对照：未列帧类型 / 帧多键 / 无 [END] / 无 type 帧带怪键", () => {
  const frames = documentedFrames(doc);
  const probe = (signatures, ended = true) => ({ id: "assess", variant: "y", status: 200, kind: "ndjson", ended, streamErrors: [], frameSignatures: signatures });
  const ok = [{ type: null, keys: ["content"] }, { type: "followup_timeline", keys: ["timelineItems", "type"] }, { type: "warning_profile", keys: ["observation", "type"] }];
  assert.deepEqual(checkNdjsonProbe(probe(ok), frames), [], "正对照不该报");
  assert.ok(checkNdjsonProbe(probe([...ok, { type: "debug_dump", keys: ["type", "x"] }]), frames).some((f) => f.startsWith("E-frame-type")));
  assert.ok(checkNdjsonProbe(probe([{ type: "followup_timeline", keys: ["timelineItems", "type", "caseId"] }]), frames).some((f) => f.startsWith("E-frame ")));
  assert.ok(checkNdjsonProbe(probe(ok, false), frames).some((f) => f.startsWith("E-no-end")));
  assert.ok(checkNdjsonProbe(probe([{ type: null, keys: ["content", "trace"] }]), frames).some((f) => f.startsWith("E-frame ")));
});

// ── 4 冻结比较：对已提交基线做变异 ──
const baseline = JSON.parse(readFileSync(DEFAULT_BASELINE, "utf8"));
const reportFromBaseline = (b) => ({ findings: [...b.findings], undocumentedRoutes: [...b.undocumentedRoutes], undocumentedNested: clone(b.undocumentedNested), probeShapes: clone(b.probeShapes) });
await check("G1-12 基线自洽：基线覆盖 16 个接口、每个用例都有状态码", () => {
  const endpoints = new Set(Object.keys(baseline.probeShapes).map((key) => key.split(" :: ")[0]));
  assert.ok(endpoints.size >= 16, `基线只覆盖 ${endpoints.size} 个接口：${[...endpoints].join("、")}`);
  for (const [key, entry] of Object.entries(baseline.probeShapes)) assert.equal(typeof entry.status, "number", `${key} 没有状态码`);
  assert.deepEqual(compareWithBaseline(reportFromBaseline(baseline), baseline).failures, [], "基线与自身比较不该报");
});
await check("G1-13 冻结负对照：删路径 / 改类型 / 改状态码 / 新不一致 / 新增未登记路由均失败；新增路径仅 --strict 失败", () => {
  const key = "POST /api/diagnosis/red-flags :: ordinary";
  const run = (mutate, options) => { const report = reportFromBaseline(baseline); mutate(report); return compareWithBaseline(report, baseline, options); };
  assert.ok(run((r) => { delete r.probeShapes[key].shape["safetyGate.status"]; }).failures.some((f) => f.includes("删了路径 safetyGate.status")));
  assert.ok(run((r) => { r.probeShapes[key].shape["safetyGate.status"] = "number"; }).failures.some((f) => f.includes("类型变了 safetyGate.status")));
  assert.ok(run((r) => { r.probeShapes[key].status = 500; }).failures.some((f) => f.includes("status 200 → 500")));
  assert.ok(run((r) => { r.probeShapes[key].contentType = "text/plain"; }).failures.some((f) => f.includes("contentType")));
  assert.ok(run((r) => { r.findings.push("B-missing §4.7 safetyGate.status：x"); }).failures.some((f) => f.startsWith("新增不一致")));
  assert.ok(run((r) => { r.undocumentedRoutes.push("POST /api/debug"); }).failures.some((f) => f.includes("POST /api/debug")));
  assert.ok(run((r) => { delete r.probeShapes[key]; }).failures.some((f) => f.includes("基线用例本次没有")));
  const added = run((r) => { r.probeShapes[key].shape["safetyGate.newField"] = "string"; });
  assert.deepEqual(added.failures, []);
  assert.ok(added.notes.some((n) => n.includes("新增路径 safetyGate.newField")));
  assert.ok(run((r) => { r.probeShapes[key].shape["safetyGate.newField"] = "string"; }, { strict: true }).failures.some((f) => f.includes("新增路径")));
  if (baseline.findings.length > 0) assert.ok(run((r) => { r.findings.shift(); }).notes.some((n) => n.startsWith("已消除")), "消除已知不一致应记 note");
});
await check("G1-14 形状差异：父数组变空记未观测，父对象变 null 记改类型", () => {
  const before = shapeOf({ a: [{ b: 1 }], c: { d: "x" } });
  assert.deepEqual(diffShapes(before, shapeOf({ a: [], c: { d: "y" } })).removed, []);
  assert.deepEqual(diffShapes(before, shapeOf({ a: [], c: { d: "y" } })).unobserved, ["a[]", "a[].b"]);
  const toNull = diffShapes(before, shapeOf({ a: [{ b: 2 }], c: null }));
  assert.ok(toNull.changed.some((c) => c.path === "c"));
  assert.deepEqual(serializeShape(deserializeShape(serializeShape(before))), serializeShape(before));
});

// ── 5 两臂核对（合成两臂，regress-customer-shape.mjs 的输出格式） ──
function withFact(proposal) {
  proposal.overview.primarySyndromeBasis = ["已记录甲","已记录乙"];
  Object.assign(proposal.formula.modifications[0],{trigger:"本例已见甲",triggerSource:{
    kind:"primary_syndrome_basis",sourceRef:"overview.primarySyndromeBasis[0]",sourceQuote:"甲",
  }});
  return proposal;
}

await check("G1-14a 加减逐行核实出处，禁止跨行、错节点或借用其他引文", () => {
  const p = withFact(synthesizeFromFields(section("4.5").fields));
  const original = p.formula.modifications[0];
  p.pathogenesis.chain=[{nodeId:"A",patientFact:"已记录乙"}];
  p.westernDiagnosis.primary={supportingFacts:["已记录丙"]};
  const second = {...original,trigger:"本例已见乙",triggerSource:{kind:"pathogenesis_patient_fact",sourceRef:"pathogenesis.chain[0].patientFact:A",sourceQuote:"乙"}};
  const third = {...original,trigger:"丙",triggerSource:{kind:"western_supporting_fact",sourceRef:"westernDiagnosis.primary.supportingFacts[0]",sourceQuote:"丙"}};
  const entry = rows => ({key:"n#1",stageStatus:{prescribe:{status:200,ended:true}},prescribe:{...p,formula:{...p.formula,modifications:rows}}});
  const inspect = rows => auditModificationSources(entry(rows).prescribe);
  assert.equal(inspect([original,second,third]).supported,3);
  const missing = {...second};
  delete missing.triggerSource;
  assert.equal(inspect([original,missing]).missingObserved,1);
  assert.equal(inspect([{...missing,trigger:"其他记录"}]).missingOther,1);
  assert.equal(inspect([{...missing,trigger:"若有乙"}]).conditional,1);
  assert.equal(inspect([{...original,triggerSource:third.triggerSource}]).unrelated,1);
  const corrupt = change => ({...second,triggerSource:{...second.triggerSource,...change}});
  assert.equal(inspect([corrupt({sourceQuote:"已记录乙"})]).supported,1);
  for (const trigger of ["本例已见甲乙","本例已见无乙","本例已见：甲乙"]) {
    assert.equal(inspect([{...second,trigger}]).unrelated,1);
  }
  assert.equal(inspect([{...second,trigger:"本例已见："}]).invalid,1);
  for (const change of [{sourceQuote:"丙"},{sourceQuote:""},{sourceRef:"pathogenesis.chain[0].patientFact:B"},
    {sourceRef:"formula.modifications[0].trigger"},{sourceRef:"pathogenesis.chain[9].patientFact"},{kind:"western_supporting_fact"}]) {
    assert.equal(inspect([original,corrupt(change)]).invalid,1);
  }
  assert.equal(inspect([{...original,triggerSource:null}]).invalid,1);
  const contract = parseDocContract(doc);
  const good = entry([original,second]);
  const partial = entry([original,missing]);
  const added = entry([original,missing,missing]);
  const removedDoc = structuredClone(contract);
  const section45 = removedDoc.routes.find(r=>r.section==="4.5");
  section45.fields=section45.fields.filter(f=>f.path!=="formula.modifications[].triggerSource");
  assert.throws(()=>checkArm([good],removedDoc),/文档缺少.*triggerSource/);
  const changes = (a,b)=>compareModificationSources(a.prescribe,b.prescribe);
  assert.equal(changes(partial,entry([second,original])).restoredObserved,1);
  assert.equal(changes(good,partial).lost,1);
  assert.equal(changes(added,good).ambiguousBefore,2);
  assert.equal(changes(added,good).restoredObserved,0);
  assert.equal(changes(partial,entry([original])).unmatchedBefore,1);
  assert.equal(changes(partial,entry([original])).restoredObserved,0);
  for (const key of ["trigger","herbName","doseOrHandling","action"]) {
    const altered = entry([original,{...second,[key]:"其他"}]);
    assert.equal(changes(partial,altered).unmatchedAfter,1);
    assert.equal(changes(partial,altered).restoredObserved,0);
  }
  const diff = (a,b)=>compareArms([a],[b],contract).regressions.map(r=>r.finding);
  assert.ok(diff(good,partial).some(s=>s.endsWith("missingObserved #1")));
  assert.ok(diff(partial,added).some(s=>s.endsWith("missingObserved #2")));
  assert.deepEqual(diff(added,partial),[]);
  assert.deepEqual(diff(partial,entry([missing,original])),[]);
  assert.ok(diff(good,entry([{...missing,trigger:"如果有乙"}])).some(s=>s.endsWith("conditional #1")));
});

await check("G1-15 两臂：同形状零失败；B 臂删字段 / 越界枚举 / 状态码变化被抓到", async () => {
  const root = mkdtempSync(join(tmpdir(), "g1-arms-"));
  try {
    const m03 = synthesizeFromFields(section("4.4").fields);
    const m04 = withFact(synthesizeFromFields(section("4.5").fields));
    const dirA = mkdtempSync(join(root, "armA-"));
    const dirB = mkdtempSync(join(root, "armB-"));
    const put = (dir, key, diagnose, prescribe, status) => {
      const out = { key, run: 1, question: { status: 200, decision: "ask", questions: [{ id: "q1", question: "合成问题", options: [] }] },
        diagnose: { status: status ?? 200, ended: true, structured: diagnose }, prescribe: { status: 200, ended: true, structured: prescribe } };
      writeFileSync(join(dir, `${key}.r1.json`), JSON.stringify(out));
    };
    for (const key of ["s1", "s2", "s3"]) { put(dirA, key, m03, m04); put(dirB, key, m03, m04); }
    // 在候选目录外验证另一个版本的接口文档，防止拼错路径或静默回退到候选的默认文档。
    const alternate = join(root,"alternate.md");
    const reportFile = join(root,"test-report.json");
    writeFileSync(alternate, doc.replace(/(\| 文档版本 \| )V[.\d]+/u, "$1V9.99"));
    execFileSync(process.execPath, ["scripts/quality/g1-arm-shape.mjs",dirA,"--doc",alternate,"--json",reportFile]);
    const sampleReport = JSON.parse(readFileSync(reportFile,"utf8"));
    assert.equal(sampleReport.docVersion, "V9.99");
    assert.deepEqual(sampleReport.findings, []);
    assert.equal((await runContract({docPath:alternate,probes:[]})).docVersion,"V9.99");
    const contractNow = parseDocContract(doc);
    const same = compareArms(loadArm(dirA), loadArm(dirB), contractNow);
    assert.equal(same.commonCases, 3);
    assert.deepEqual(same.regressions, []);
    for (const diff of Object.values(same.shape)) { assert.deepEqual(diff.removed, []); assert.deepEqual(diff.changed, []); }
    assert.deepEqual(checkArm(loadArm(dirA), contractNow).byFinding.size, 0, "合规合成臂不该有不一致");
    const broken03 = clone(m03); delete broken03.overview.primarySyndrome; broken03.westernDiagnosis.primary.status = "确诊";
    const broken04 = clone(m04); broken04.formula.candidates[0].herbs[0].dose = 9;
    put(dirB, "s1", broken03, broken04);
    put(dirB, "s2", m03, m04, 500);
    const diff = compareArms(loadArm(dirA), loadArm(dirB), contractNow);
    const text = diff.regressions.map((r) => r.finding).join("\n");
    assert.ok(text.includes("B-missing §4.4 overview.primarySyndrome"), text);
    assert.ok(text.includes("B-enum §4.4 westernDiagnosis.primary.status"), text);
    assert.ok(text.includes("B-type §4.5 formula.candidates[].herbs[].dose"), text);
    assert.ok(diff.shape.prescribe.changed.some((c) => c.path === "formula.candidates[].herbs[].dose"), "两臂合成形状未报改类型");
    assert.ok(diff.statusChanges.some((s) => s.includes("diagnose 状态码 200 → 500")), diff.statusChanges.join("\n"));
    put(dirA, "s3", broken03, m04);
    const moved = compareArms(loadArm(dirA), loadArm(dirB), contractNow);
    assert.ok(moved.regressions.some(r => r.finding.includes("primarySyndrome") && r.examples.includes("s1#1")));
    assert.ok(moved.resolved.some(r => r.finding.includes("primarySyndrome") && r.examples.includes("s3#1")));
    const partial = loadArm(dirB);
    delete partial[0].stageStatus.prescribe;
    delete partial[0].stageStatus.diagnose.ended;
    partial[0].diagnose = null;
    const missing = compareArms(loadArm(dirA), partial, contractNow);
    for (const what of ["整个阶段缺失", "流未收尾", "结构化结果缺失"]) {
      assert.ok(missing.statusChanges.some(item => item.includes(what)), what);
    }
    assert.throws(() => compareArms(loadArm(dirA), [...partial,partial[0]], contractNow), /重复/);
    writeFileSync(join(dirB, "s1.r1.json"), "{");
    assert.throws(() => loadArm(dirB), /无法解析/);
    writeFileSync(join(dirB, "s1.r1.json"), JSON.stringify({key:"s2",run:1}));
    assert.throws(() => loadArm(dirB), /不一致/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ── 6 真实路由（本机无模型、无网络）对冻结基线 ──
if (process.env.G1_SKIP_LIVE !== "1") {
  const { probeRoutes, readRepoFixtures } = await import("./quality/g1-route-probe.mjs");
  const original = { log: console.log, info: console.info, warn: console.warn, error: console.error };
  for (const name of Object.keys(original)) console[name] = () => {};
  let probes;
  try { probes = await probeRoutes({ slowStages: true, fixtures: readRepoFixtures() }); }
  finally { Object.assign(console, original); }
  const report = await runContract({ docPath: DOC_PATH, probes, fixtures: readRepoFixtures() });
  await check("G1-16 真实路由：无探测报错；文档 16 个接口全部调到；M03/M04 以外的 14 个拿到正常业务响应", () => {
    assert.deepEqual(report.probeErrors, []);
    assert.deepEqual(report.probedEndpoints, report.documentedEndpoints, "探到的接口与文档接口不一致");
    assert.equal(report.probedEndpoints.length, 16);
    const normal = new Set(probes.filter((p) => !p.error && p.status >= 200 && p.status < 300 && !["diagnose", "prescribe"].includes(p.id)).map((p) => `${p.method} ${p.path}`));
    assert.equal(normal.size, 14, `拿到正常业务响应的接口 ${normal.size} 个：${[...normal].join("、")}`);
  });
  await check("G1-17 真实路由对冻结基线零失败（新增路径只记 additive）", () => {
    const { failures: f } = compareWithBaseline(report, baseline);
    assert.deepEqual(f, [], f.join("\n"));
  });
  await check("G1-18 真实路由负对照：改动一个真实响应的形状必被冻结比较抓到", () => {
    const probe = probes.find((p) => p.id === "red-flags" && p.variant === "critical_vitals");
    const tampered = probes.map((p) => (p === probe ? { ...p, body: { ...clone(p.body), safetyGate: { ...p.body.safetyGate, status: undefined, candidateMode: 3 } } } : p));
    return runContract({ docPath: DOC_PATH, probes: tampered, fixtures: readRepoFixtures() }).then((r) => {
      const { failures: f } = compareWithBaseline(r, baseline);
      assert.ok(f.some((x) => x.includes("critical_vitals 删了路径 safetyGate.status")), f.join("\n"));
      assert.ok(f.some((x) => x.includes("类型变了 safetyGate.candidateMode")), f.join("\n"));
      assert.ok(f.some((x) => x.startsWith("新增不一致：B-type §4.7 safetyGate.candidateMode")), f.join("\n"));
    });
  });
  await check("G1-19 基线由同一工具写出（baselineFromReport 与已提交基线形状一致）", () => {
    const fresh = baselineFromReport(report);
    assert.deepEqual(Object.keys(fresh.probeShapes).sort(), Object.keys(baseline.probeShapes).sort());
    assert.ok(SECTION_SOURCES["4.7"].probes.length === 2);
  });
}

if (failures.length > 0) {
  console.error("rebuild-interfaces FAILED:");
  for (const failure of failures) console.error(` - ${failure}`);
  process.exit(1);
}
console.log(JSON.stringify({ suite: "rebuild-interfaces", pipeline: (process.env.CDSS_PIPELINE || "v1").toLowerCase(), checks: passed.length, live: process.env.G1_SKIP_LIVE !== "1", failures: 0 }));
