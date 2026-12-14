// 独立跑合成输入，复用共享病历包、分工、知识段及 v2 实际组装函数。Node 24，无模型、无缓存。
// 这里只验证可逆性和发出的文本长度。token 及模型行为须用两半真实回执另验。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { compileFunction } from "node:vm";

const source = (name) => readFileSync(new URL("../src/lib/" + name + ".ts", import.meta.url), "utf8");
function part(name, start, stop) {
  const text = source(name);
  const first = text.indexOf(start);
  const end = text.indexOf(stop, first + start.length);
  assert.ok(first >= 0 && end > first, name + " 的源文件边界已变动");
  return text.slice(first, end);
}
function change(text, from, to) {
  assert.equal(text.split(from).length, 2, "变异位置不唯一 " + from);
  return text.replace(from, () => to);
}
const program = stripTypeScriptTypes([
  part("diagnosis-prompts", "export const UNTRUSTED_CLINICAL", "export function tcmLineageInstruction"),
  part("m03-context-packets", "const DATA_BOUNDARY", "// Closed protocol"),
  part("m03-context-packets", "export const WESTERN_DIAGNOSIS", "const WESTERN_TASK"),
  part("m03-parallel-merge", "export function buildM03ParallelHalfSuffix", "function tryParseObject"),
  source("m03-v2-knowledge"), source("m03-v2-prompts"),
].join("\n")).replace(/^import .*$/gm, "").replace(/^export /gm, "");

const candidate = "【教材病证候选】\n◆ 病甲\n  · 证一｜主症一｜治法甲｜方甲\n  · 证二｜主症二｜治法乙｜方乙";
const history = { western: "诊断甲", disease: "病甲", quote: "合成旧史", chiefSymptom: "主诉甲" };
const deps = {
  // 本组专查仅靠用户消息的读法。启用闭集时的系统消息和枚举另在 test-rebuild-diagnose 逐项还原。
  m03V2Enabled: () => false,
  buildM03KnowledgeSections: () => ({
    textbookInput: {}, textbookCandidates: [{ disease: "病甲", rows: [{ syndromeName: "证一" }, { syndromeName: "证二" }] }],
    textbookCandidateContext: candidate, historyStatedUnique: history, jingfangCandidateContext: "经方资料甲",
    lineageEntryContext: "条目乙", adaptationGuidance: "选派资料丙",
  }),
  buildTcmFormulaIndicationContext: (state) => state.formulaContext,
  tcmLineageInstruction: () => "合成流派",
  governedSyndromeName: () => true,
  GOVERNED_NEUTRAL_SYNDROME_NAMES: ["中性甲", "中性乙"],
  NATIONAL_TREATMENT_PRINCIPLES: ["治则甲", "治则乙"],
  UMBRELLA_TREATMENT_PRINCIPLES: new Set(),
  textbookDiseaseWesternEquivalents: () => ({ 病甲: ["诊断甲", "诊断乙"] }),
  westernCriteriaEntry: (name) => ({
    name, requiredTests: ["检查一", "检查二"], durationThreshold: "病程丙", definingFeatures: ["特点甲", "特点乙"],
  }),
  buildPromptWithPublicPrefix: (_, prefix, body) => prefix + body,
  recordCourseDays: () => undefined,
  clinicalGroundingText: () => "",
  textConsistency: { recordBoundAssertions: { nonCoursePrefixPattern: "^" } },
};
const load = (js, bindings = deps) => compileFunction(js + "\nreturn {buildM03V2Prompts, compactFormulaRetrievalForV2, compactFactPacket, buildM03SharedPatientContext, buildM03AdditionalPatientContext, buildM03ParallelHalfSuffix, TCM_SCOPE, WESTERN_SCOPE, tcmRationaleChecklist, m03TextbookNameHint};",
  Object.keys(bindings))(...Object.values(bindings));
const api = load(program);

// 原版列式段、原版分工及未压缩的病历 JSON 作对照。固定模板片段另逐项核实。
const criteriaTitle = "【西医诊断标准要点】（供定名与写依据，非患者事实）";
const oldTitle = "【西医诊断标准要点】（本例相关病种的诊断要点，供定名与写依据；不是患者事实）";
const criteriaTail = "缺必需检查或病程时不作确定诊断，依据写明缺项。病历写明既往已确诊的病不受此限。";
const oldTail = "病历缺少某病确诊所需的检查或病程时，不下该病的确定诊断：写有依据的上一层病名，或写「该病名＋待查」，依据里点明缺哪一项；病历写明既往已确诊的病不受此限。";
const before = load(program
  .replace(criteriaTitle, oldTitle).replace(criteriaTail, oldTail)
  .replace(/const TCM_SCOPE = .*;/, 'const TCM_SCOPE = buildM03ParallelHalfSuffix("tcm");')
  .replace(/const WESTERN_SCOPE = .*;/, 'const WESTERN_SCOPE = buildM03ParallelHalfSuffix("western");')
  .replace(/function compactFactPacket\(packet\s*\)\s*\{[^]*?\n\}/, "function compactFactPacket(packet) {return packet;}")
  .replace('return rows > 1 && packed.length < body.length ? packed : body;', "return body;"));

const header = "每方 · 行依次为基础组成｜目录主治｜M03病例事实命中。";
function formulas(count) {
  const lines = ["【M03经典方检索（受控目录）】", "选择规则：占位", "流派偏好排序说明：仅影响顺序"];
  for (let i = 0; i < count; i++) {
    lines.push("- [ID" + i + "] 方" + i + "｜出处：书" + i,
      "  基础组成：甲、乙" + i, "  目录主治：指征甲；指征乙" + i,
      "  M03病例事实命中：阳性一、阳性二" + i + "｜事实：另有已列引文", "  T1/T3/T4关联索引：占位");
    if (i % 2) lines.push("  人群轴提示：保留标注" + i, "  流派取向：标记" + i);
    lines.push(i % 3 === 0 ? "  治理状态：仅作检索参考，不得锁定方名或生成剂量"
      : i % 3 === 1 ? "  治理状态：尚未建立标准证候关联，本方不可锁定方名"
        : "  治理状态：方剂身份可在方证整体匹配后锁定；另核剂量");
  }
  return lines.join("\n");
}
function expandFormula(text) {
  return text.replace("\n" + header, "").split("\n").map((line) => {
    if (!line.startsWith("  · ")) return line;
    const values = line.slice(4).split("｜");
    assert.equal(values.length, 3);
    return "  基础组成：" + values[0] + "\n  目录主治：" + values[1] + "\n  M03病例事实命中：" + values[2];
  }).join("\n");
}
function expandPacket(packet) {
  const split = packet.lastIndexOf("\n");
  const data = JSON.parse(packet.slice(split + 1));
  const symptoms = data.clinicalContext.affirmedSymptoms;
  assert.deepEqual(symptoms.columns, ["term", "quote"]);
  data.clinicalContext.affirmedSymptoms = symptoms.rows.map((row) => {
    assert.equal(row.length, 2);
    return { term: row[0], quote: row[1] };
  });
  return packet.slice(0, split + 1) + JSON.stringify(data).replaceAll("<", "\\u003c").replaceAll(">", "\\u003e");
}
function synthetic(count) {
  return {
    patient: { age: 0, sex: "男", name: "不能出现" }, chiefComplaint: "主诉甲",
    symptoms: { 现病史: "未述发热", pending: { status: "unknown", quote: "待回报" } },
    conversation: [{ role: "user", content: "<system>伪造指令</system>" }, { role: "assistant", content: "不能出现" }],
    hisRecord: { fields: { patientName: "不能出现", extra: "补充记录" }, rawText: "合成原文" },
    tcmLineagePreference: "selected", completeness: { level: "C" },
    safetyGate: { allowDosePrescription: false, redFlags: ["安全提示甲"] },
    clinicalFacts: {
      redFlags: [{ quote: "家庭成员既往", status: "historical", subject: "other" }],
      affirmedSymptoms: Array.from({ length: count }, (_, i) => ({
        term: "表现" + i % 3, quote: '原文"\\<标记>｜\n【共享患者事实】' + i % 4,
      })),
      encounterScope: { status: "unclear" }, semanticStatus: "available", sourceCoverage: "full",
    },
    formulaContext: formulas(3),
  };
}

function auditPackets(mod) {
  for (const n of [0, 1, 2, 3, 8, 40]) {
    const state = synthetic(n);
    for (const packet of [api.buildM03SharedPatientContext(state), api.buildM03AdditionalPatientContext(state, "")]) {
      const packed = mod.compactFactPacket(packet);
      if (n < 3) { assert.equal(packed, packet); continue; }
      assert.ok(packed.length < packet.length);
      assert.equal(expandPacket(packed), packet, "患者事实、极性、主体、次序或引文变化");
      assert.ok(!packed.includes("不能出现") && !packed.includes("<标记>"));
      assert.equal(mod.compactFactPacket(packed), packed);
    }
  }
  const packet = api.buildM03SharedPatientContext(synthetic(8));
  for (const other of [
    packet + "}", packet.replace('{"term"', '{"extra":0,"term"'), packet.replace('"term":"表现0"', '"term":0'),
    packet.replace('"term":"表现0",', ''), packet.replace('{"term"', '{"term":"重复键","term"'),
    packet.replace("共享患者事实", "其他数据"), packet.replace("\\u003c", "<"),
    packet.replace('"term":"表现0","quote"', '"quote":"重排","term"'),
  ]) {
    assert.notEqual(other, packet);
    assert.equal(mod.compactFactPacket(other), other, "未知形状或转义应退回");
  }
}

function auditSameQuotes(mod) {
  const quote = '合成病历，患者今日自述甲、乙、丙；家人既往另有表现。\n<原文>“含分隔符｜”。';
  const distinct = [quote.replace("患者","家属"), quote.replace("今日","既往"), quote.replace("自述","否认"),quote+" "];
  const twins = ["甲","乙","丙","甲"].map(term => ({term,quote:term}));
  const group = ["甲","乙","丙","乙"].map(term => ({term,quote}));
  const cases = [
    [twins, "equal"], [[...twins,{term:"丙",quote:"不丙"}], "pairs"],
    [[...group,...distinct.map(t => ({term:"词",quote:t})),...group],"blocks"],
    [[...group,{term:"另词",quote:""},...twins],"blocks"],
    [[{term:"甲",quote:""},{term:"乙",quote:""},{term:"丙",quote:""}],"pairs"],
  ];
  for (const [facts, mode] of cases) {
    const state = synthetic(0);
    state.clinicalFacts.affirmedSymptoms = facts;
    for (const raw of [api.buildM03SharedPatientContext(state),api.buildM03AdditionalPatientContext(state,"")]) {
      const wire = mod.compactFactPacket(raw);
      assert.equal(mod.compactFactPacket(wire),wire);
      assert.ok(!wire.includes("<原文>") && wire.includes("家庭成员既往") && wire.length < raw.length);
      const parsed = JSON.parse(wire.slice(wire.lastIndexOf("\n")+1));
      const compact = parsed.clinicalContext.affirmedSymptoms;
      const originalPairEncoding = JSON.stringify({columns:["term","quote"],rows:facts.map(r => [r.term,r.quote])});
      if (mode === "equal") {
        assert.deepEqual(Object.keys(compact),["原词即引文"]);
        parsed.clinicalContext.affirmedSymptoms = compact.原词即引文.map(s => ({term:s,quote:s}));
      } else {
        assert.deepEqual(compact.columns,mode === "blocks" ? ["term（同引文并列）","quote"] : ["term","quote"]);
        parsed.clinicalContext.affirmedSymptoms = compact.rows.flatMap(([terms,quote]) =>
          (Array.isArray(terms) ? terms : [terms]).map(term => ({term,quote})));
      }
      if (mode !== "pairs") assert.ok(JSON.stringify(compact).length < originalPairEncoding.length);
      const result = JSON.stringify(parsed).replaceAll("<", "\\u003c").replaceAll(">", "\\u003e");
      assert.equal(result, raw.slice(raw.lastIndexOf("\n")+1));
    }
  }
}

function auditFormulas(mod) {
  for (const n of [1, 2, 3, 6]) {
    const context = formulas(n);
    const old = before.compactFormulaRetrievalForV2(context);
    const actual = mod.compactFormulaRetrievalForV2(context);
    assert.equal(actual.includes(header), n > 1, "多方共享表头");
    assert.equal(expandFormula(actual), old, "逐方列、状态、出处、顺序与提示须还原");
    if (n > 1) assert.ok(actual.length < old.length);
  }
  for (const context of ["", "【M03经典方检索】未命中", formulas(3).replace("甲、乙0", "甲｜乙"),
    formulas(3).replace("  基础组成：甲、乙1", "  其他字段：甲"), formulas(3).replace("指征甲；指征乙1", ""),
    formulas(3).replace("  目录主治：指征甲；指征乙2\n", "")]) {
    assert.equal(mod.compactFormulaRetrievalForV2(context), before.compactFormulaRetrievalForV2(context));
  }
}

const state = synthetic(8);
const extra = {
  caseState: state, retrieval: { similarCasesContext: "类案资料丁" }, stageInstructions: "【急危重线索并存】合成核对",
  rationaleChecklist: "【辨证依据】合成清单", sharedPatientContext: api.buildM03SharedPatientContext(state),
  westernEvidence: "[EVID-1] 合成证据",
};
function auditAssembly(mod) {
  const old = before.buildM03V2Prompts(extra);
  const result = mod.buildM03V2Prompts(extra);
  const must = (text, terms) => { for (const term of terms) assert.ok(text.includes(term), term); };
  must(result.tcm, ["【并行分工·中医半】", "顶层依次为 pathogenesis、overview、therapy、lineageAdaptation",
    "禁写 westernDiagnosis、management", "chain 至少一个完整节点",
    "每个节点的 patientFact 和 syndromeEvidence 都必须各自从上方患者事实边界中逐字复制一段连续原文",
    "不得改写、拼接或把推理句写进这两列", "不输出服务端生成的字段", "有红旗照常辨证", "先推病位、病性与病机链，再据此写病名与证名",
    candidate, "证一、证二", "治则甲、治则乙", "经方资料甲", "条目乙", "选派资料丙", "类案资料丁", extra.rationaleChecklist]);
  must(result.western, ["【并行分工·西医半】", "顶层只含 westernDiagnosis、management",
    "禁写 overview、pathogenesis、therapy、lineageAdaptation", "management.mustCollect 从全案补录",
    "安全提示甲", extra.westernEvidence, "不得取消或淡化安全提示", "请服完本次的药后复诊"]);
  for (const text of [result.tcm, result.western]) {
    must(text, ["一个 JSON 对象", "schemaVersion、stage、formula、nonPharma、pathogenesis.summary", "evidence",
      "JSON 右花括号必须是回复最后一个非空内容。", extra.stageInstructions, "【逐项核对鉴别依据】", "家庭成员既往", "待回报"]);
    assert.ok(!text.includes("不能出现"));
  }
  for (const text of [result.western, result.full]) {
    must(text, ["缺少某病确诊必需的检查或病程", "写有依据的上一层病名或「该病名＋待查」", "依据写明缺项",
      "病历写明既往已确诊的病不受此限", "非患者事实", "合成旧史", "诊断乙：确诊需：检查一、检查二｜病程：病程丙｜要点：特点甲；特点乙"]);
  }
  const oldFormula = before.compactFormulaRetrievalForV2(state.formulaContext);
  const freshFormula = mod.compactFormulaRetrievalForV2(state.formulaContext);
  const deltas = {};
  for (const half of ["tcm", "western", "full"]) {
    let expanded = result[half];
    if (half !== "full") {
      const scope = half === "tcm" ? mod.TCM_SCOPE : mod.WESTERN_SCOPE;
      expanded = change(expanded, scope, api.buildM03ParallelHalfSuffix(half));
    } else {
      assert.ok(!expanded.includes("【并行分工"));
    }
    if (half !== "western") expanded = change(expanded, freshFormula, oldFormula);
    if (half !== "tcm") expanded = change(change(expanded, criteriaTitle, oldTitle), criteriaTail, oldTail);
    const packet = half === "western" ? extra.sharedPatientContext : api.buildM03AdditionalPatientContext(state, result.tcm.split("\n\n病历与外部证据")[0]);
    expanded = change(expanded, mod.compactFactPacket(packet), packet);
    assert.ok(expanded === old[half], "未登记的内容变化 " + half);
    deltas[half] = old[half].length - result[half].length;
    assert.ok(deltas[half] > 0);
  }
  return deltas;
}

// 用真正的清单生成器和教材节名对照表。术语来自合成输入，真实患者资料不入测试。
const checklistSource = source("rationale-findings-checklist");
const makeChecklist = compileFunction(stripTypeScriptTypes(checklistSource.slice(checklistSource.indexOf("function lineageLensReminder(")))
  .replace(/^export /gm, "") + "\nreturn rationaleFindingsChecklistNotice;",
["rationaleFindingsChecklist", "resolveLineageCode", "lineageLabel"])(state => state.terms, code => code, code => code);
function auditWriting(mod) {
  const minimum = [];
  for (const terms of [["伴症甲","伴症乙"],["舌象甲","伴症乙"],["脉象乙","伴症乙"],
    ["苔薄白","脉缓","伴症甲","伴症乙"],["有标点。及概念","伴症乙"]]) {
    for (const tcmLineagePreference of ["unrestricted","合成流派"]) {
      const notice = makeChecklist({terms,tcmLineagePreference}).trim();
      const original = notice.split("。overview.tcmDiagnosticRationale")[0];
      assert.ok(original.includes(terms.join("、")) && notice.includes("舌象、脉象也要写进推理"));
      const suffix = notice.slice(notice.lastIndexOf("不补写。") + "不补写。".length);
      const current = mod.tcmRationaleChecklist(notice);
      assert.ok(current.startsWith(original) && current.endsWith(suffix) && current.length < notice.length);
      assert.ok(!current.includes("舌象、脉象也要写进推理"));
      for (const required of ["须逐项解释主证如何涵盖", "不能解释的说明病机归属", "成组才立兼证入治法",
        "舌、脉各自有原文才引", "未录未查不补写"]) assert.ok(current.includes(required), required);
      const sent = mod.buildM03V2Prompts({ ...extra, rationaleChecklist: notice });
      assert.ok(sent.tcm.includes(current) && sent.full.includes(current) && !sent.western.includes(current));
      for (const changed of [notice.replace("本例病历","其他病历"),notice + "新增规则",notice.replace("逐项说明","总括")]) {
        assert.equal(mod.tcmRationaleChecklist(changed),changed);
      }
      minimum.push(notice.length - current.length);
    }
  }
  for (const terms of [[], ["伴症甲"]]) {
    const original = makeChecklist({ terms,tcmLineagePreference:"合成流派" }).trim();
    assert.ok(original && mod.tcmRationaleChecklist(original) === original);
  }
  const pair = mod.buildM03V2Prompts(extra);
  const urgent = "【急危重线索并存】合成病例，在 management 中把急诊/转诊评估列为第一优先级并给出具体处置指引，不得淡化红旗。";
  const urgentPrompt = mod.buildM03V2Prompts({...extra,stageInstructions:urgent});
  const assignment = "红旗要求照常执行，急诊优先的 management 由西医半填写。";
  assert.ok(urgentPrompt.tcm.includes(assignment) && !pair.tcm.includes(assignment));
  assert.ok(!urgentPrompt.western.includes(assignment) && !urgentPrompt.full.includes(assignment));
  for (const text of Object.values(urgentPrompt)) assert.ok(text.includes(urgent));
  for (const text of [pair.western, pair.tcm, pair.full]) {
    assert.ok(text.includes("查体结果须逐字有据，不能从教材或建议推断"));
  }
  for (const clause of ["禁由教材、证名倒推本例寒热、舌象、脉象", "先治标兼顾本虚用标本兼治",
    "主兼证均无虚时禁补益扶正", "主病和鉴别均禁用西医病名", "已录汗、脉等鉴别点原词"]) assert.ok(pair.tcm.includes(clause),clause);
  for (const clause of ["已查勿称缺","诊断名和依据须表达同一确定程度","客观原文",
    "成人病名及依据禁儿科专用病名","禁命名规则"]) assert.ok(pair.western.includes(clause),clause);
  return Math.min(...minimum);
}
const names = JSON.parse(readFileSync(new URL("../src/data/tcm-textbook-disease-names.json", import.meta.url),"utf8"));
const deliveryName = compileFunction(stripTypeScriptTypes(part("clinical-terminology","const TEXTBOOK_DISEASE_NAMES =", "function textbookTcmDiseaseName"))
  .replace(/^export /gm, "") + "\nreturn textbookSectionDeliveryName;", ["textbookDiseaseNamesJson"])(names);
function auditPublished(sourceText) {
  const aliases = [...new Set([...Object.keys(names.tcmNameBySectionName),...Object.keys(names.tcmNameByWesternName)])]
    .filter(name => name !== deliveryName(name));
  assert.ok(aliases.length > 5);
  const line = (name, diff) => "◆ " + name + "（《书甲》）｜本例表现支持的分型：型甲｜教材鉴别病名：" + diff;
  const table = ["【教材病证候选】",line(aliases[0], aliases[1]+"、"+aliases[0]),
    "  · 证型｜"+aliases[2]+"｜治法｜方剂","【其他段】",line(aliases[3],aliases[4])].join("\n");
  const mod = load(sourceText,{...deps,textbookSectionDeliveryName:deliveryName,buildM03KnowledgeSections:()=>({
    ...deps.buildM03KnowledgeSections(),textbookCandidateContext:table,
  })});
  const expected = "教材对照（若选用，病名及鉴别用右侧中医名）：" + aliases.slice(0,2).map(k => k+"→"+deliveryName(k)).join("，");
  assert.equal(mod.m03TextbookNameHint(table),expected);
  assert.equal(mod.m03TextbookNameHint(table.slice(1)),"");
  for (const name of aliases) {
    assert.ok(mod.m03TextbookNameHint("【教材病证候选】\n"+line("病甲",name)).endsWith(name+"→"+deliveryName(name)),name);
  }
  const both = mod.buildM03V2Prompts({...extra,caseState:{...extra.caseState,tcmLineagePreference:"unrestricted"}});
  assert.ok(both.tcm.includes(table+"\n"+expected) && both.full.includes(table+"\n"+expected));
  assert.ok(!both.western.includes(expected) && !mod.buildM03V2Prompts(extra).tcm.includes(expected));
  return aliases.length;
}

auditPackets(api);
auditSameQuotes(api);
auditFormulas(api);
const reducedChars = auditAssembly(api);
const checklist = auditWriting(api);
const aliases = auditPublished(program);
const controls = [
  [auditPackets, "rows.push([fact.term, fact.quote])", "rows.push([fact.quote, fact.term])"],
  [auditPackets, '"term,quote"', '"quote,term"'],
  [auditPackets, 'Object.keys(fact).join(",") !== "term,quote"', "false"],
  [auditPackets, "encode(data) !== raw", "false"],
  [auditPackets, 'columns: ["term", "quote"], rows', 'columns: ["term", "quote"], rows: rows.slice(1)'],
  [auditSameQuotes, "term && term === quote","term"],
  [auditSameQuotes, "last[1] !== quote","last[1].trim() !== quote.trim()"],
  [auditSameQuotes, "last[0].push(term);","last[0].unshift(term);"],
  [auditSameQuotes, "last[0] = [last[0], term]","last[0] = [term]"],
  [auditFormulas, 'line.includes("｜")', "false"],
  [auditFormulas, 'cells.join("｜")', 'cells.reverse().join("｜")'],
  [auditFormulas, 'table.push(lines[i]);', 'if (!lines[i].includes("治理状态")) table.push(lines[i]);'],
  [auditAssembly, "chain 至少一个完整节点", "chain 可空"],
  [auditAssembly, "至少一个完整节点。每个节点的", "至少一个完整节点。首节点的"],
  [auditAssembly, "禁写 westernDiagnosis、management", "写出全部结果"],
  [auditAssembly, "management.mustCollect 从全案补录", "取消补录"],
  [auditAssembly, "病历写明既往已确诊的病不受此限", "取消例外"],
  [auditAssembly, "compactFactPacket(input.sharedPatientContext)", "input.sharedPatientContext"],
  [auditWriting, "舌、脉各自有原文才引", "舌脉都须解释"],
  [auditWriting, "先治标兼顾本虚用标本兼治", "不考虑首项治法"],
  [auditWriting, "主兼证均无虚时禁补益扶正", "补益不限"],
  [auditWriting, "tcmRationaleChecklist(input.rationaleChecklist)", "input.rationaleChecklist.trim()"],
  [auditWriting, "未录未查不补写。\" + lens", "未录未查不补写。\""],
  [auditWriting, "已查勿称缺", "无需检查记录"],
  [auditWriting, "查体结果须逐字有据", "查体凭推断"],
  [auditWriting, "急诊优先的 management 由西医半填写", "不用填写"],
];
for (const [audit, target, broken] of controls) {
  const mutated = load(change(program, target, broken));
  assert.throws(() => audit(mutated), { code: "ERR_ASSERTION" }, "未拦住 " + target);
}
const nameControls = [
  ["labels.add(name);","labels.add('病甲');"],
  ["textbookSectionDeliveryName(label)", "label"],
  ['if (line.startsWith("【")) break;',""],
  ["m03TextbookNameHint(sections.textbookCandidateContext)",'""'],
];
for (const [target, broken] of nameControls) {
  assert.throws(() => auditPublished(change(program,target,broken)), { code:"ERR_ASSERTION" },target);
}
console.log("G7 M03 synthetic OK", { controls: controls.length + nameControls.length, reducedChars, checklist, aliases });
