/**
 * 同一判据两处各写各的——本仓头号缺陷形状。本套件钉住已收敛的两处，并守住收敛方向。
 *
 * 【① L4 确定性阻断：两条正则只差「严禁|禁止使用」】
 * 药味级 classifyHerbWarning 与病例级 deriveCaseWarningProfile 各写一条阻断正则，
 * 病例级少了 `严禁|禁止使用` 两个词——而这恰恰是最直白的禁用表述。实测：
 *   「本品严禁与含乌头类药材同用」 药味级 L4（阻断） / 病例级 **L0（常规信息，仅展示）**
 *   「禁止使用于孕妇」             药味级 L4         / 病例级 **L0**
 *   「配伍禁忌：十八反」「风险等级 CRITICAL」两级一致（L4/L4）
 * 差 4 个档位：一条明确禁用语在病例级被当成常规信息。已收敛为 L4_DETERMINISTIC_BLOCKING。
 *
 * 【② 心血管慢性稳定降级：只巡查 6 个受治理症状里的 3 个】
 * hasChronicStableExertionalCardiacOnly 的契约是「**所有**心血管提及都是慢性稳定」才降级，
 * 却只手抄了 胸痛/心前区痛/胸闷，缺 胸口压迫/胸骨后压榨感/胸口疼。两头都会错：
 *   · 漏检向：「胸痛3年劳累诱发（慢性稳定）」+「今日胸骨后压榨感（急性）」并存时，
 *     循环只看到胸痛、判定全部慢性稳定 ⇒ 降级生效，那个急性症状**从未被检查过**；
 *   · 误报向：纯口语「胸口疼3年、劳累诱发、休息缓解」不在枚举内 ⇒ 不降级，
 *     稳定性心绞痛病人每次复诊都弹红旗。
 * 已收敛为读 GOVERNED_CARDIAC_SYMPTOMS。
 *
 * 【口径】既钉住共享判据来源，也验证完整调用链：仅检查共享 helper 和调用点，
 * 会漏掉后续重复规则再次覆盖共享判断、删掉临床事实的缺陷。
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..");
const jiti = createJiti(import.meta.url, {
  jsx: true,
  interopDefault: true,
  alias: {
    "@": path.join(repoRoot, "src"),
    "server-only": path.join(repoRoot, "node_modules/next/dist/compiled/server-only/empty.js"),
  },
});
const { classifyHerbWarning, deriveCaseWarningProfile } = await jiti.import("../src/lib/clinical-warning-tier.ts");
const { deriveOwnedCaseWarningProfile } = await jiti.import("../src/lib/clinical-warning-projection.server.ts");
const { adviceText, joinWarningText } = await jiti.import("../src/lib/warning-text-projection.ts");
const { buildTcmHerbPairAdvisory } = await jiti.import("../src/lib/tcm-knowledge.ts");

const CASE_BASE = {
  id: "warn", phase: "prescribe", patient: { sex: "男", age: 50 },
  chiefComplaint: "胃脘痛", symptoms: { general: "胃脘痛", tcmFourExams: "" },
  tongue: "", pulse: "", vitals: "", labs: "",
  pastHistory: "", medicationHistory: "", allergyHistory: "",
  questionRounds: 1, maxQuestionRounds: 1, conversation: [],
  diagnosis: "", prescription: "", riskAssessment: "",
};

// ── 1. 两级对同一条风险语必须给出同一档位 ──────────────────────────────────
const BLOCKING_LINES = [
  "本品严禁与含乌头类药材同用",
  "禁止使用于孕妇",
  "配伍禁忌：十八反",
  "风险等级 CRITICAL",
  "审方结论：BLOCK",
  "绝对禁忌：孕妇忌服",
  "## 甘草与海藻存在十八反禁忌",
];
for (const line of BLOCKING_LINES) {
  const herb = classifyHerbWarning({ drug: "附子", safety: line });
  const caseLevel = deriveCaseWarningProfile({ ...CASE_BASE, riskAssessment: line });
  assert.equal(
    herb.level, "L4",
    `药味级应判 L4 阻断：「${line}」，实得 ${herb.level}`,
  );
  assert.equal(
    caseLevel.level, "L4",
    `病例级必须与药味级同档：「${line}」药味级=L4 而病例级=${caseLevel.level}。`
    + "两处各写一份阻断词表时，「严禁」「禁止使用」曾只在药味级命中，病例级把它当常规信息（L0）。",
  );
}

// ── 2. 否定式风险语不得被误判为阻断（收敛不得放宽既有排除）────────────────
const NEGATED_LINES = [
  "未发现十八反十九畏配伍禁忌",
  "已排除绝对禁忌",
  "未见配伍冲突",
];
for (const line of NEGATED_LINES) {
  const herb = classifyHerbWarning({ drug: "附子", safety: line });
  const caseLevel = deriveCaseWarningProfile({ ...CASE_BASE, riskAssessment: line });
  assert.notEqual(herb.level, "L4", `否定式不得判阻断（药味级）：「${line}」`);
  assert.notEqual(caseLevel.level, "L4", `否定式不得判阻断（病例级）：「${line}」`);
}

// ── 3. 源码级：判据只允许有一份来源 ────────────────────────────────────────
for (const [heading, prose] of [
  ["## 随证加减建议", "拟替换药同样受十八反配伍禁忌规则约束，采用前复核。"],
  ["##   随证加减建议", "备选药需核对绝对禁忌；尚未应用于当前候选。"],
]) {
  const projection = joinWarningText(["## 中药饮片处方", "黄芪15g，当归10g", heading, adviceText(prose), "## 用药风险提示", "未发现明确禁忌"]);
  const prescription = projection.markdown;
  assert.equal(deriveOwnedCaseWarningProfile({ ...CASE_BASE, prescription }, { prescription: projection }).executable, true,
    "unapplied modification advice must not become a current-prescription L4 finding");
  assert.equal(deriveOwnedCaseWarningProfile({ ...CASE_BASE, prescription: `${prescription}\n配伍禁忌：十八反` }, { prescription: projection }).level, "L4",
    "current risk after the modification section remains visible to classification");
  assert.equal(deriveCaseWarningProfile({ ...CASE_BASE, prescription }).level, "L4", "an unowned legacy heading cannot grant a projection exemption");
}
for (const line of ["丁香—郁金：命中十九畏（提示档）。请复核是否确需同用。", "人参—五灵脂：十九畏，需医生复核。"] ) {
  const herb = classifyHerbWarning({ drug: "丁香", safety: line });
  const current = deriveCaseWarningProfile({ ...CASE_BASE, riskAssessment: `## 十八反十九畏与配伍禁忌\n${line}` });
  assert.equal(herb.level, "L3", "governed nineteen-fears remains the review tier");
  assert.equal(current.level, "L3", "a category heading is not a current eighteen-clashes finding");
  assert.equal(current.executable, true);
}

const pairState = (names, riskAssessment = "") => ({
  ...CASE_BASE, riskAssessment,
  reasoningPrescribe: { stage: "prescribe", formula: { candidates: [{ herbs: names.map((name) => ({ name })) }] } },
});
for (const names of [["丁香", "郁金"], ["人参", "五灵脂"]]) {
  for (const prose of [buildTcmHerbPairAdvisory(names), `${names.join("—")}属十九畏，须复核；十八反属于另一风险类目。`]) {
    const profile = deriveCaseWarningProfile(pairState(names, prose));
    assert.equal(profile.level, "L3", "real governed caution pair and comparison prose stay advisory");
    assert.equal(profile.executable, true);
    assert.equal(classifyHerbWarning({ drug: names[0], safety: prose }).level, "L3",
      "a comparison or category citation is not an explicit herb contraindication");
  }
}
for (const names of [["甘草", "海藻"], ["丁香", "郁金", "甘草", "海藻"]]) {
  assert.equal(deriveCaseWarningProfile(pairState(names)).level, "L4",
    "actual selected HIGH pair determines severity even when prose is absent");
}
const applied = pairState(["甘草", "当归"], "");
assert.equal(deriveCaseWarningProfile(applied).executable, true);
applied.reasoningPrescribe.formula.candidates[0].herbs[1].name = "海藻";
assert.equal(deriveCaseWarningProfile(applied).executable, false,
  "applying an unsafe substitution re-evaluates current herbs, never inherits prior eligibility");

{
  // 2026-12-13 判据实现迁到 clinical-warning-core.ts（clinical-warning-tier 只剩服务端配对包装）。
  const source = readFileSync(path.join(repoRoot, "src/lib/clinical-warning-core.ts"), "utf8");
  assert.ok(
    /const L4_DETERMINISTIC_BLOCKING\s*=/.test(source),
    "L4 阻断判据必须是单一常量",
  );
  const inlineCopies = (source.match(/十八反禁忌\|配伍禁忌/g) || []).length;
  assert.equal(
    inlineCopies, 1,
    `阻断词表只允许出现一次（常量定义处）；实得 ${inlineCopies} 处。多一处就是又分叉了。`,
  );
}

// ── 4. 心血管慢性稳定降级必须读受治理词表，不得手抄 ────────────────────────
{
  const safety = readFileSync(path.join(repoRoot, "src/lib/diagnosis-safety.ts"), "utf8");
  const start = safety.indexOf("function hasChronicStableExertionalCardiacOnly");
  assert.ok(start >= 0, "找不到心血管慢性稳定降级判据");
  const body = safety.slice(start, safety.indexOf("\n}", start));
  assert.ok(
    /for \(const term of GOVERNED_CARDIAC_SYMPTOMS\)/.test(body),
    "必须遍历受治理 cardiac.symptoms 全集——手抄子集会让未枚举的急性症状无法否决降级",
  );
  assert.ok(
    !/\["胸痛", "心前区痛", "胸闷"\]/.test(body),
    "不得再出现手抄的三项子集",
  );
  // 受治理表确有 6 条，若表被缩减到 3 条，本条守卫会失效——一并钉住规模
  const lexicon = JSON.parse(readFileSync(path.join(repoRoot, "src/data/redflag-triage-lexicon.json"), "utf8"));
  const cardiac = lexicon.categoryRules.find((rule) => rule.id === "cardiac");
  assert.ok(
    cardiac.symptoms.length >= 6,
    `受治理 cardiac.symptoms 应至少 6 条（含胸口压迫/胸骨后压榨感/胸口疼），实得 ${cardiac.symptoms.length}`,
  );
}

// ── 5. PHI 抬头姓名：两侧必须走同一判据，且不得误伤临床措辞 ────────────────
// 【背景】服务端 scrubPhi 与浏览器 scrubPersistentPhiText 各自在共享的
// scrubQuasiIdentifierText 之上叠了一套自己的姓名规则：服务端走上下文模式、
// 浏览器走百家姓枚举。行为实测（2026-08-16）：
//   「张伟，男，45岁」「欧阳明月，女，32岁」 服务端脱敏 / 浏览器**留存**
//     ——浏览器保护的是 localStorage 里的静态 PHI，而这正是标准 HIS 抬头格式。
// 而服务端那条只有「句首 2-4 字 + 性别/年龄」一个条件，靠「不该脱敏的词」黑名单兜底
// （患者/病人/患儿/本例…），黑名单挡不住临床措辞，实测把主诉开头整段吃掉：
//   「反复咳嗽，男，45岁」→「[已脱敏]，男，45岁」；「患者男，45岁」连「男」都被吃。
//   这是**送模型路径上的临床信息丢失**，不是显示问题。
// 【修法】共享 scrubRecordHeaderName 取「姓氏枚举 ∩ 上下文」正向交集，两侧共用。
{
  const { scrubRecordHeaderName } = await jiti.import("../src/lib/phi-sanitizer.ts");
  // 姓名必须脱敏（含复姓——单字姓枚举覆盖不到，两侧原本都漏）
  const headerNames = [["张伟，男，45岁，主诉胃脘痛3天", "张伟"],
    ["欧阳明月，女，32岁，头痛", "欧阳明月"], ["李娜，女，28岁", "李娜"]];
  for (const [input, name] of headerNames) {
    const out = scrubRecordHeaderName(input);
    assert.ok(!out.includes(name), `抬头姓名必须脱敏：「${input}」实得 ${out}`);
  }
  // 临床措辞必须逐字保留——这一半和上一半同等重要，缺了就会把主诉吃掉
  const headerClinicalControls = ["反复咳嗽，男，45岁", "患者男，45岁，主诉胃脘痛", "初诊，女，32岁",
    "复诊 男 50岁", "既往体健，男，60岁", "胃脘痛3天，男，45岁"];
  for (const input of headerClinicalControls) {
    assert.equal(
      scrubRecordHeaderName(input), input,
      `非姓名抬头必须逐字保留：「${input}」——误吃它等于在送模型路径上丢临床信息`,
    );
  }
  // 中点姓名：外籍译名与维吾尔/藏/蒙姓名的标准写法，百家姓枚举对它们结构上无效，
  // 实测（2026-08-17）两侧都留存。中点在本领域高频（书名与朝代作者引注、目录点线），
  // 但从不出现在「抬头 + 性别/年龄」位置——该正则对仓内 74 个数据文件、8 万余处中点误报 0。
  const { scrubSubjectPrefixedName, scrubRelationPrefixedName } = await jiti.import("../src/lib/phi-sanitizer.ts");
  const dottedNames = [["麦克·约翰逊，男，50岁，主诉咳嗽", "麦克·约翰逊"],
    ["玛丽·史密斯，女，32岁，头痛", "玛丽·史密斯"],
    ["阿依古丽·买买提，女，28岁", "阿依古丽·买买提"]];
  for (const [input, name] of dottedNames) {
    assert.ok(
      !scrubRecordHeaderName(input).includes(name),
      `中点姓名必须脱敏：「${input}」实得 ${scrubRecordHeaderName(input)}`,
    );
  }

  // 主语前缀（本例X）：原服务端规则无姓氏判定，在**送模型路径**上吃掉临床文本。
  // 「既往」被吃会把 historical 读成 positive——本系统整套临床状态词汇建立在这个区分上。
  assert.ok(
    !scrubSubjectPrefixedName("本例赵敏既往有高血压").includes("赵敏"),
    "主语前缀后的姓名必须脱敏：「本例赵敏既往有高血压」",
  );
  const subjectClinicalControls = ["本例患者既往有高血压", "本例患儿出现发热", "该患者既往有糖尿病",
    "病人自诉头痛3天", "本例舌红苔黄，脉弦数"];
  for (const input of subjectClinicalControls) {
    assert.equal(
      scrubSubjectPrefixedName(input), input,
      `主语前缀后的临床措辞必须逐字保留：「${input}」——`
      + "「患儿」被吃丢的是儿科信号，「既往」被吃会把既往史读成现症",
    );
  }

  // 关系前缀（家属X）：原规则两个方向都错——误吃主诉、又漏掉「代述/签字」。
  const relationNames = [["家属王强代述病情", "王强"], ["监护人张伟签字", "张伟"],
    ["患者李娜诉头痛", "李娜"], ["家属王强反映病情", "王强"],
    ["联系人李四称症状加重。", "李四"], ["陪同者王五表示已服药。", "王五"],
    ["医生赵六记录舌淡。", "赵六"], ["医师陈明建议复查。", "陈明"],
    ["患者欧阳明月诉头痛", "欧阳明月"]];
  for (const [input, name] of relationNames) {
    assert.ok(
      !scrubRelationPrefixedName(input).includes(name),
      `关系前缀后的姓名必须脱敏：「${input}」实得 ${scrubRelationPrefixedName(input)}`,
    );
  }
  const relationClinicalControls = ["家属代述，患者昨夜失眠", "患者自诉头痛，家属补充夜间加重",
    "家属陪同就诊", "患者否认过敏史", "医生建议复查", "监护人签字确认", "家属诉患者食欲差"];
  for (const input of relationClinicalControls) {
    assert.equal(
      scrubRelationPrefixedName(input), input,
      `关系前缀后的临床措辞必须逐字保留：「${input}」——`
      + "「患者自诉头痛，…」曾被整段吃成「患者[已脱敏]，…」，主诉在送模型前就没了",
    );
  }

  // 两侧必须共用同一判据，不得再各写一份
  const safety = readFileSync(path.join(repoRoot, "src/lib/diagnosis-safety-text.ts"), "utf8");
  const safetyEntry = await jiti.import("../src/lib/diagnosis-safety.ts");
  const safetyText = await jiti.import("../src/lib/diagnosis-safety-text.ts");
  assert.equal(typeof safetyText.sanitizeFreeTextForExternalClinicalService, "function");
  assert.equal(safetyEntry.sanitizeFreeTextForExternalClinicalService, safetyText.sanitizeFreeTextForExternalClinicalService);
  const engine = readFileSync(path.join(repoRoot, "src/lib/diagnosis-engine.ts"), "utf8");
  const persistence = readFileSync(path.join(repoRoot, "src/lib/browser-case-persistence.ts"), "utf8");
  for (const [label, src] of [["服务端", safety], ["浏览器共享持久化边界", persistence]]) {
    for (const shared of ["scrubRecordHeaderName", "scrubSubjectPrefixedName", "scrubRelationPrefixedName"]) {
      assert.ok(
        new RegExp(`${shared}\\(`).test(src),
        `${label}必须调用共享的 ${shared}——四条姓名规则两侧各写各的是本缺口的成因`,
      );
    }
  }
  assert.match(engine, /export\s*\{[^}]*scrubPersistentPhiText[^}]*sanitizeCaseStateForBrowserPersistence[^}]*\}\s*from\s*["']\.\/browser-case-persistence["']/,
    "客户端引擎必须重导出同一持久化实现，不能恢复私有副本");
  const browser = await jiti.import("../src/lib/browser-case-persistence.ts");
  const engineExports = await jiti.import("../src/lib/diagnosis-engine.ts");
  assert.equal(engineExports.scrubPersistentPhiText, browser.scrubPersistentPhiText);
  assert.equal(engineExports.sanitizeCaseStateForBrowserPersistence, browser.sanitizeCaseStateForBrowserPersistence);
  // 2026-12-13：恢复快照的状态转换主体迁到 followup-display-state-core.ts（服务端入口与页面入口共用同一段代码）。
  for (const consumer of ["src/app/diagnosis/DiagnosisClient.tsx", "src/lib/followup-display-state-core.ts", "src/lib/warning-display-receipt.server.ts"]) {
    const source = readFileSync(path.join(repoRoot, consumer), "utf8");
    assert.match(source, /sanitizeCaseStateForBrowserPersistence\(/, `${consumer} 必须调用共享持久化边界`);
    assert.doesNotMatch(source, /function\s+(?:scrubPersistentPhiText|sanitizeCaseStateForBrowserPersistence)\s*\(/,
      `${consumer} 不得复制持久化脱敏实现`);
  }
  const { sanitizeFreeTextForExternalClinicalService } = await jiti.import("../src/lib/diagnosis-safety.ts");
  for (const input of ["张伟，男，45岁，主诉胃脘痛3天", "欧阳明月，女，32岁，头痛", "本例赵敏既往有高血压", "家属王强代述病情"]) {
    assert.equal(engineExports.scrubPersistentPhiText(input), browser.scrubPersistentPhiText(input));
    for (const sanitize of [browser.scrubPersistentPhiText, sanitizeFreeTextForExternalClinicalService]) {
      assert.doesNotMatch(sanitize(input), /张伟|欧阳明月|赵敏|王强/, "模型发送与浏览器保存路径均不得残留已识别姓名");
    }
  }
  for (const input of ["反复咳嗽，男，45岁", "患儿发热3天，体温39℃", "既往体健，男，60岁", "患者否认过敏史"]) {
    for (const sanitize of [browser.scrubPersistentPhiText, sanitizeFreeTextForExternalClinicalService]) {
      assert.equal(sanitize(input), input, "两条实际脱敏路径均须保留临床原话与否定极性");
    }
  }

  // 2026-09-10：浏览器调用共享关系前缀判据后，旧宽泛回调仍会把「自诉头痛」删除。
  // 同一组正反例必须穿过整条脱敏链及实际恢复入口，不能只验证 helper 正确。
  // 全部为合成测试资料；姓名隐私与临床事实保留分别断言，任一方向失败均报告。
  const { sanitizeFreeTextForModel, sanitizeCaseStateForModel } = await jiti.import("../src/lib/diagnosis-safety.ts");
  const { createInitialCaseState } = await jiti.import("../src/lib/diagnosis-types.ts");
  const { restoreWarningDisplayCase } = await jiti.import("../src/lib/followup-display-state.ts");
  const clinicalControls = [...headerClinicalControls, ...subjectClinicalControls, ...relationClinicalControls];
  const nameControls = [...headerNames, ...dottedNames, ...relationNames,
    ["本例赵敏既往有高血压", "赵敏"], ["Alice Wang 昨夜失眠三周", "Alice Wang"],
    ["患者：Alice Wang，昨夜失眠三周", "Alice Wang"]];
  const canonicalMarker = (text) => text.replaceAll("[姓名已脱敏]", "[已脱敏]");
  const clinicalFields = (state) => ({
    chiefComplaint: state.chiefComplaint,
    symptoms: state.symptoms,
    conversation: state.conversation.map(({ role, content }) => ({ role, content })),
  });
  const makeClinicalCase = (text) => ({
    ...createInitialCaseState(), id: "synthetic-phi-parity", phase: "question",
    patient: { sex: "女", age: 32 }, chiefComplaint: text,
    symptoms: { presentHistory: text }, conversation: [{ role: "user", content: text }],
  });
  const failures = [];
  const check = (label, assertion) => {
    try { assertion(); } catch (error) { failures.push({ label, message: error.message }); }
  };
  const assertCaseRoundTrip = (state, expectedText) => {
    const firstSaved = browser.sanitizeCaseStateForBrowserPersistence(state);
    const restored = restoreWarningDisplayCase(JSON.parse(JSON.stringify(firstSaved)));
    assert.ok(restored, "a complete synthetic case must restore");
    const secondSaved = browser.sanitizeCaseStateForBrowserPersistence(restored);
    for (const [phase, current] of [["first save", firstSaved], ["restore", restored], ["second save", secondSaved]]) {
      assert.deepEqual(clinicalFields(current), {
        chiefComplaint: expectedText, symptoms: { presentHistory: expectedText },
        conversation: [{ role: "user", content: expectedText }],
      }, `${phase} must retain every clinical field and redact the same identities`);
      assert.equal(current.patient.name, undefined);
      assert.equal(current.hisRecord?.fields.patientName, undefined);
    }
    assert.deepEqual(browser.sanitizeCaseStateForBrowserPersistence(secondSaved), secondSaved,
      "a subsequent save must be idempotent across the complete restored case");
  };
  for (const input of clinicalControls) {
    for (const [label, sanitize] of [["model text", sanitizeFreeTextForModel], ["browser text", browser.scrubPersistentPhiText]]) {
      check(`${label}: ${input}`, () => assert.equal(sanitize(input), input, "clinical narrative must be retained verbatim"));
    }
    const state = makeClinicalCase(input);
    check(`model case: ${input}`, () => assert.deepEqual(clinicalFields(sanitizeCaseStateForModel(state)), clinicalFields(state)));
    check(`browser save/restore: ${input}`, () => assertCaseRoundTrip(state, input));
  }
  for (const [input, name] of nameControls) {
    const expected = input.replaceAll(name, "[已脱敏]");
    for (const [label, sanitize] of [["model text", sanitizeFreeTextForModel], ["browser text", browser.scrubPersistentPhiText]]) {
      check(`${label} identity: ${input}`, () => {
        const output = sanitize(input);
        assert.ok(!output.includes(name), "a recognized name must not survive the full chain");
        assert.equal(canonicalMarker(output), expected, "clinical context after the name must survive");
      });
    }
    const state = makeClinicalCase(input);
    check(`model case identity: ${input}`, () => {
      const output = clinicalFields(sanitizeCaseStateForModel(state));
      assert.ok(!JSON.stringify(output).includes(name));
      assert.equal(output.chiefComplaint, expected);
      assert.equal(output.symptoms.presentHistory, expected);
      assert.equal(output.conversation[0].content, expected);
    });
    check(`browser identity save/restore: ${input}`, () => assertCaseRoundTrip(state, input.replaceAll(name, "[姓名已脱敏]")));
  }
  // 显式姓名字段不依赖叙述上下文；分别验证 patient.name 与 HIS patientName 的既有兜底。
  for (const identitySource of ["patient", "hisRecord"]) {
    const name = "赵小明";
    const input = `${name}的补充病史：患者自诉头痛，家属补充夜间加重`;
    const state = makeClinicalCase(input);
    if (identitySource === "patient") state.patient.name = name;
    else state.hisRecord = {
      schemaVersion: "his-record-v1", source: "manual", caseId: state.id,
      updatedAt: "2026-09-10", tongueImageUploaded: false, fields: { patientName: name }, rawText: "",
    };
    check(`model explicit ${identitySource}`, () => {
      const output = sanitizeCaseStateForModel(state);
      assert.ok(!JSON.stringify(output).includes(name));
      assert.equal(output.chiefComplaint, input.replaceAll(name, "[已脱敏]"));
    });
    check(`browser explicit ${identitySource}`, () => assertCaseRoundTrip(state, input.replaceAll(name, "[姓名已脱敏]")));
  }
  assert.deepEqual(failures, [], "full model/browser PHI parity must protect identities and retain clinical facts");
  console.log("full PHI parity: OK", { clinicalControls: clinicalControls.length, nameControls: nameControls.length, explicitIdentitySources: 2 });
  // 行内副本不得复活
  assert.ok(
    !/\(本例\|该患者\|病例\|病人\|患儿\)\\s\*\[\\u4e00-\\u9fa5\]\{2,4\}/.test(safety),
    "服务端不得再保留行内的主语前缀姓名正则——它没有姓氏正向判定，会吃掉「患儿」「既往」",
  );
  assert.ok(
    !/\^\(\[\\u4e00-\\u9fa5\]\{2,4\}\)\(\?=\[，,；。/.test(safety),
    "服务端不得再保留自己那份句首姓名正则——它没有姓氏正向判定，会吃掉临床措辞",
  );
}

console.log("test-duplicated-safety-predicates: OK", {
  blockingLines: BLOCKING_LINES.length,
  negatedControls: NEGATED_LINES.length,
});
