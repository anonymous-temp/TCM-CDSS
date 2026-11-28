import fs from "node:fs";
import { checkReviewedDecision, reviewComparisonFacts, reviewDenialScope, recipeHerbQuantities, recipeReviewNote } from "./guards.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";
const root = fileURLToPath(new URL("../../", import.meta.url)).replace(/\/$/, "");
const load = createJiti(import.meta.url, { alias: { "@": root + "/src", "server-only": root + "/node_modules/next/dist/compiled/server-only/empty.js" } });
const { medicineInstructionsForReport } = load(root + "/src/lib/medication-label-usage.ts");
const { treatmentMethodDisplay } = load(root + "/src/lib/treatment-method-display.ts");
const { separateCourseNoteForDisplay } = load(root + "/src/lib/delivered-surface.ts");
const { finalFormulaOpening } = load(root + "/src/lib/formula-original-delivery.ts");
const { reportedHerbDose, patientHerbReviewNotes, medicineSectionTitle, withoutOptionalGuideInstruction } = load(root + "/src/lib/prescription-report-display.ts");
const { orderStoredDecoctionMethod } = load(root + "/src/lib/diagnosis-visible-summary.ts");
const { omitRepeatedNatureComponents } = load(root + "/src/lib/nature-column-classification.ts");
const { authoritativePatientAgeYears, mergePrescriptionReviewItems, prescriptionReviewItemsText } = load(root + "/src/lib/diagnosis-safety.ts");
import {
  Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, ShadingType, HeadingLevel, AlignmentType,
  BorderStyle, Header, Footer, PageNumber, LevelFormat, VerticalAlign,
} from "docx";

// Optional decisions are bound to the exact archived response bytes.
const [archiveDir, target, decisionFile] = process.argv.slice(2);
// REPORT_RAW=1：按甲方确认样张的写法照录接口返回，不加出稿环节自己的提示语（不隐去剂量、不替换食疗卡、不带复核决定）。
const RAW = process.env.REPORT_RAW === "1";
if (RAW && decisionFile) throw new Error("REPORT_RAW=1 照录接口返回，不接受复核决定文件");
if (!archiveDir || !target) throw new Error("用法：node scripts/delivery-report/render.mjs 原始回包目录 新建的.docx [复核决定.json]");
const KEYS = fs.readdirSync(archiveDir).filter(name => /^d\d+\.r1\.json$/u.test(name))
  .map(name => name.split(".")[0]).sort((a,b) => Number(a.slice(1)) - Number(b.slice(1)));
if (!KEYS.length) throw new Error("目录中没有病例回包");
const decisions = decisionFile ? JSON.parse(fs.readFileSync(decisionFile, "utf8")) : null;
if (decisionFile && (!decisions || typeof decisions !== "object" || Array.isArray(decisions) ||
    Object.keys(decisions).length !== KEYS.length || KEYS.some(key => typeof decisions[key]?.withdrawn !== "boolean"))) {
  throw new Error("复核决定的病例集合或撤回状态不符");
}
const readData = name => JSON.parse(fs.readFileSync(path.join(root, "src/data", name), "utf8"));
const labels = new Map(readData("local-patent-medicine-index.json").entries.map(row => [row.fingerprint, row]));
const herbNames = Object.keys(readData("tcm-herb-textbook-references.json").herbs).sort((a,b) => b.length-a.length);
const commonFoods = new Set(readData("tcm-nondrug-web-sources.source.json").commonFoodAllowlist);
const FONT = "微软雅黑";
const WIDTH = 9638; // A4 减两侧 2cm 页边距
const INK = "1F2933", MUTED = "5F6B76", ACCENT = "1F6F6B", SHADE = "EEF3F3", LINE = "C9D2D6", WARN = "9B2C2C";

const font = { ascii: FONT, hAnsi: FONT, eastAsia: FONT, cs: FONT };
const run = (text, o = {}) => new TextRun({ text: String(text ?? ""), font, size: o.size || 21, bold: o.bold, color: o.color || INK, italics: o.italics });
const para = (children, o = {}) => new Paragraph({
  children: Array.isArray(children) ? children : [typeof children === "string" ? run(children, o) : children],
  spacing: { before: o.before ?? 40, after: o.after ?? 60, line: o.line ?? 320 }, alignment: o.align, keepNext: o.keepNext,
  indent: o.indent, numbering: o.bullet ? { reference: "bullets", level: 0 } : undefined, border: o.border,
});
const kv = (label, value, o = {}) => para([run(`${label}：`, { bold: true, color: ACCENT }), run(value || "—", o)], o);
const h1 = (text, pageBreakBefore = false) => new Paragraph({ heading: HeadingLevel.HEADING_1, pageBreakBefore, children: [run(text, { size: 30, bold: true, color: INK })] });
const h2 = (text, pageBreakBefore = false) => new Paragraph({ heading: HeadingLevel.HEADING_2, pageBreakBefore, children: [run(text, { size: 25, bold: true, color: ACCENT })], border: { bottom: { style: BorderStyle.SINGLE, size: 8, color: ACCENT, space: 3 } } });
const h3 = (text) => new Paragraph({ heading: HeadingLevel.HEADING_3, children: [run(text, { size: 22, bold: true, color: INK })] });
const border = { style: BorderStyle.SINGLE, size: 4, color: LINE };
const borders = { top: border, bottom: border, left: border, right: border };
// 炮制规格（processing）没写进药名、也不属于煎服要求的，括注在药名后：「苦杏仁（燀）」。方义里写「燀苦杏仁」时读者才对得上。
function herbDisplayName(herb) {
  const name = String(herb.name || "").trim();
  const processing = String(herb.processing || "").trim();
  if (!processing || name.includes(processing) || String(herb.decoctionRequirement || "").includes(processing)) return name;
  if (/煎|下|兑|冲|烊|包/.test(processing)) return name;
  return `${name}（${processing}）`;
}
function cell(content, width, o = {}) {
  const paragraphs = (Array.isArray(content) ? content : [content]).map((item) => (item instanceof Paragraph ? item : para([run(item, { bold: o.bold, color: o.color, size: o.size || 20 })], { before: 20, after: 20, line: 290, align: o.align, keepNext: o.keepNext })));
  return new TableCell({ children: paragraphs, width: { size: width, type: WidthType.DXA }, borders, verticalAlign: VerticalAlign.CENTER,
    shading: o.shade ? { type: ShadingType.CLEAR, color: "auto", fill: o.shade } : undefined, margins: { top: 50, bottom: 50, left: 100, right: 100 } });
}
function table(widths, rows, o = {}) {
  return new Table({ width: { size: widths.reduce((a, b) => a + b, 0), type: WidthType.DXA }, columnWidths: widths,
    rows: rows.map((cells, index) => new TableRow({ tableHeader: o.header && index === 0 ? true : undefined, cantSplit: true,
      children: cells.map((content, column) => cell(content, widths[column], { ...(o.header && index === 0 || o.labelColumn && column === 0 ? { bold: true, shade: SHADE } : {}), keepNext: o.header && ["辨证备选证候", "鉴别病名"].includes(rows[0][0]) && rows.length <= 7 && index < rows.length - 1 ? true : undefined })) })) });
}
const keyValueTable = (rows) => {
  const populated = rows.filter((row) => row && row[1]);
  return populated.length ? table([1800, WIDTH - 1800], populated, { labelColumn: true }) : para("本次未生成该项内容。");
};
const gap = () => para("", { before: 0, after: 0, line: 160 });

const text = (value) => (Array.isArray(value) ? value.join("") : String(value ?? "")).trim();
const num = (value) => String(value ?? "").replace(/\.0+$/, "");

function inputSection(result) {
  const input = result.input || {};
  const patient = input.patient || {};
  const symptoms = input.symptoms || {};
  const rows = [];
  const who = [patient.sex, patient.age != null ? `${num(patient.age)}岁` : ""].filter(Boolean).join("，");
  rows.push(["性别、年龄", who || "本份病历未提供"]);
  rows.push(["主诉", input.chiefComplaint]);
  for (const key of ["现病史", "既往史", "过敏史", "用药史", "个人史", "家族史", "婚育史", "月经史", "体格检查", "辅助检查"]) if (text(symptoms[key])) rows.push([key, text(symptoms[key])]);
  const vitals = input.vitals && typeof input.vitals === "object" ? input.vitals : {};
  const vitalText = [
    vitals.T && `体温 ${vitals.T}℃`, vitals.P && `脉搏 ${vitals.P}次/分`,
    vitals.R && `呼吸 ${vitals.R}次/分`, vitals.BP && `血压 ${vitals.BP}mmHg`,
    vitals.SpO2 && `血氧饱和度 ${String(vitals.SpO2).replace(/%$/, "")}%`,
  ].filter(Boolean).join("，");
  if (vitalText) rows.push(["生命体征", vitalText]);
  rows.push(["舌象", input.tongue || "本份病历未提供"]);
  rows.push(["脉象", input.pulse || "本份病历未提供"]);
  if (input.faceNote) rows.push(["面色", input.faceNote]);
  const out = [h2("一、输入病历"), keyValueTable(rows)];
  return out;
}

function followupFromAssess(result) {
  const content = String((result.assess || {}).content || "").replace(/<!--[\s\S]*?-->/g, "");
  const pick = (label) => { const match = content.match(new RegExp(`\\*\\*${label}\\*\\*[:：]\\s*(.+)`)); return match ? match[1].trim() : ""; };
  return { first: pick("首次复诊时间"), focus: pick("复诊评估重点"), effect: pick("疗效评价标准"), worse: pick("无效或加重的处置预案") };
}

function outputSection(result) {
  const out = [h2("二、系统输出")];
  const decision = decisions?.[result.key];
  const withdrawn = decision?.withdrawn === true;
  const history = String(result.input?.symptoms?.现病史 || "");
  const age = authoritativePatientAgeYears(result.input);
  const factualBasis = value => reviewDenialScope(history, text(value)).text;
  const comparison = value => reviewComparisonFacts(history, text(value));
  const rd = (result.diagnose || {}).structured || {};
  const rp = (result.prescribe || {}).structured || {};
  const overview = rd.overview || {};
  const gate = (result.redFlags || {}).body ? result.redFlags.body.safetyGate || {} : {};
  const adoptionBlocked = result.redFlags?.body?.prescriptionPermission?.formalAdoption === "blocked";
  // 1 追问
  out.push(h3("1. 追问"));
  const question = ((result.question || {}).questions || [])[0];
  if (question) {
    out.push(kv("系统提问", question.question));
    const options = (question.options || []).filter((option) => !/本次未取得|未能确认|暂未取得/.test(String(option.label || "")) && option.kind !== "unknown" && option.kind !== "unobtained");
    out.push(kv("可选回答", options.map((option) => option.label).join("；")));
    if (result.conversationSource === "skip") out.push(para("以下结果是在未补充这项信息的情况下给出的。"));
  } else if (result.question?.decision === "proceed") out.push(para("本次未生成追问。"));
  else out.push(para("本次未取得追问结果。"));
  // 2 红旗
  out.push(h3("2. 红旗预警"));
  const redFlags = gate.redFlags || [];
  if (gate.status === "red_flag" && redFlags.length) {
    out.push(para([run("发现急危重征象，请先完成急诊或专科评估：", { bold: true, color: WARN })]));
    for (const item of redFlags) out.push(para([run(item, { color: WARN })], { bullet: true }));
    if (adoptionBlocked) out.push(para([run(RAW ? "急危重情况排除前，下列方药不可采纳；完成急诊或专科评估并经医师确认后，再评估是否使用。"
      : withdrawn ? "完成急诊或专科评估并由医生确认解除红旗后，再由医师重新评估方药。" : "完成急诊或专科评估并由医生确认解除红旗后，方可复核下方候选方药。", { color: WARN })]));
  } else if (RAW && gate.status) out.push(para("未发现急危重征象。"));
  else if ((gate.advisories || []).length) out.push(para("本次筛查有需优先评估的情况。"));
  else if (gate.status) out.push(para("本次筛查未触发红旗。"));
  else out.push(para("本次未取得红旗筛查结果。"));
  for (const item of gate.advisories || []) {
    if (item.startsWith("观察：")) out.push(kv("观察", item.slice("观察：".length)));
    else out.push(kv("需优先评估", item));
  }
  // 3 中医诊断
  out.push(h3("3. 中医诊断与依据"));
  const secondary = (overview.secondarySyndromes || []).filter(Boolean);
  out.push(keyValueTable([
    ["病名", overview.tcmDiseaseName], ["证候", `${overview.primarySyndrome || "—"}${secondary.length ? `；兼证：${secondary.join("、")}` : ""}`],
    ["辨病依据", factualBasis(overview.tcmDiseaseRationale)], ["辨证依据", factualBasis(overview.tcmDiagnosticRationale)],
  ]));
  const syndromeRows = overview.tcmDifferentials || [];
  if (syndromeRows.length) {
    out.push(gap());
    out.push(table([1800, 2900, 4938], [["辨证备选证候", "相似表现", "辨证要点"],
      ...syndromeRows.map(item => [item.syndrome, comparison(item.reason), comparison(item.distinguishingPoints)])], { header: true }));
  }
  // 4 西医诊断
  out.push(h3("4. 西医诊断与依据"));
  const western = (rd.westernDiagnosis || {}).primary || {};
  out.push(keyValueTable([["诊断", western.name], ...(western.status ? [["判断状态", western.status]] : []), ["诊断依据", factualBasis(western.clinicalRationale || western.supportingFacts)]]));
  // 5 病机分析
  out.push(h3("5. 病机分析"));
  const pathogenesis = rd.pathogenesis || {};
  const location = pathogenesis.locationDifferentiation || {};
  const nature = structuredClone(pathogenesis.natureDifferentiation || {});
  if (Array.isArray(nature.items)) omitRepeatedNatureComponents(nature);
  const status = { resolved: "已明确", bounded: "初步判断" };
  const locationText = `${(location.items || []).join("、") || "—"}${status[location.resolution] ? `（${status[location.resolution]}）` : ""}` + ((location.details || []).length ? `。依据：${location.details.map((item) => `${item.location}——${item.basis}`).join("；")}` : "") + (location.resolutionReason ? `。${location.resolutionReason}` : "");
  const natureParts = [(nature.items || []).join("、") || "—"];
  if ((nature.rootDeficiency || []).length || (nature.branchExcess || []).length) natureParts.push(`（本虚：${(nature.rootDeficiency || []).join("、") || "无"}；标实：${(nature.branchExcess || []).join("、") || "无"}）`);
  const natureText = natureParts.join("") + (status[nature.resolution] ? `（${status[nature.resolution]}）` : "") + (text(nature.basis) ? `。依据：${text(nature.basis)}` : "") + (nature.resolutionReason ? `。${nature.resolutionReason}` : "");
  out.push(keyValueTable([["总体病机", pathogenesis.summary || pathogenesis.overallPathogenesis || overview.overallPathogenesis], ["病位", locationText], ["病性", natureText]]));
  const chain = pathogenesis.chain || [];
  if (chain.length) {
    out.push(gap());
    out.push(table([3100, 3638, 2900], [["病历表现", "病机", "治法"], ...chain.map((node) => [text(node.patientFact), text(node.pathogenesis), text(node.therapyDirection)])], { header: true }));
  }
  const uncertainties = (pathogenesis.uncertainties || []).filter((item) => item && item.item);
  if (uncertainties.length) {
    out.push(para([run("待核实：", { bold: true, color: ACCENT })], { before: 100 }));
    for (const item of uncertainties) out.push(para(`${item.item}${item.reason ? `——${item.reason}` : ""}`, { bullet: true }));
  }
  // 6 治则治法
  out.push(h3("6. 治则治法"));
  const therapy = rd.therapy || {};
  const method = treatmentMethodDisplay(therapy.overallMethod || overview.overallTherapy || "", overview.tcmDiseaseName || "", overview.primarySyndrome || "");
  const therapyRows = [["治则", therapy.overallPrinciple], ["治法", method.text]];
  if (method.reference) therapyRows.push(["治法说明", method.reference]);
  out.push(keyValueTable(therapyRows));
  // 7 鉴别
  out.push(h3("7. 中医鉴别诊断"));
  const differentials = overview.tcmDiseaseDifferentials || [];
  // 「建议核实」一栏全空时不印这一栏（空栏读起来像漏填）。
  const anyCheck = differentials.some((item) => text(item.nextCheck));
  if (differentials.length) out.push(anyCheck
    ? table([1300, 2700, 3438, 2200], [["鉴别病名", "相似之处", "鉴别要点", "建议核实"], ...differentials.map((item) => [item.diseaseName, comparison(item.reason), comparison(item.distinguishingPoints), text(item.nextCheck) || "—"])], { header: true })
    : table([1500, 3400, 4738], [["鉴别病名", "相似之处", "鉴别要点"], ...differentials.map((item) => [item.diseaseName, comparison(item.reason), comparison(item.distinguishingPoints)])], { header: true }));
  else out.push(para("—"));
  // 8 处方
  out.push(h3("8. 辅助中药饮片"));
  const formula = rp.formula || {};
  const candidate = withdrawn ? undefined : (formula.candidates || [])[0];
  const prescriptionText = String(result.prescribe?.content || "");
  const safetyBoundary = prescriptionText.match(/^(?:处方前请核实以下事项|本候选方药仅依据).+$/m)?.[0];
  if (adoptionBlocked && !RAW) out.push(para([run("候选方药仅供医生参考，红旗解除前不可采纳。", { color: WARN, bold: true })]));
  if (safetyBoundary && !withdrawn && !RAW) {
    const stored = [...new Set([...(gate.missingItems || []), ...(gate.advisories || [])])];
    const notice = items => "处方前请核实以下事项：" + prescriptionReviewItemsText(items) + "。";
    // 归档正文与该例闸门整行相符才按当前规则显示；另有独立确认事项的照录。
    out.push(para(safetyBoundary === notice(stored) ? notice(mergePrescriptionReviewItems(stored, gate.missingItems)) : safetyBoundary));
  }
  if (candidate && (candidate.herbs || []).some((herb) => herb.dose)) {
    const decoction = candidate.decoction || {};
    const pediatricBasis = prescriptionText.match(/^## 儿童用药说明\n- ([^\n]+)/m)?.[1];
    const verification = candidate.herbs.flatMap((herb) => {
      if (herb.verificationTier === "identity_pending") return [`${herbDisplayName(herb)}的药味身份须由医生核对。`];
      if (herb.verificationTier === "unverified_dose") return [`${herbDisplayName(herb)}的剂量须由医生确认。`];
      return [];
    });
    out.push(keyValueTable([["方名", candidate.name], ["出处", (candidate.formulaSource || {}).source]]));
    out.push(gap());
    out.push(table([1900, 1000, 800, 3738, 2200], [["药名", "剂量", "角色", "功效", "煎服要求"],
      ...candidate.herbs.map((herb) => [herbDisplayName(herb), RAW ? text(herb.dose) : reportedHerbDose(herb), herb.role || "", text(herb.function), text(herb.decoctionRequirement)])], { header: true }));
    out.push(gap());
    out.push(keyValueTable([
      ["剂数", decoction.doseCount], ["煎服法", RAW ? orderStoredDecoctionMethod(text(decoction.method), candidate.herbs) : withoutOptionalGuideInstruction(orderStoredDecoctionMethod(text(decoction.method), candidate.herbs))], ["方义", finalFormulaOpening(candidate, formula.modifications)],
      ["儿童用药说明", pediatricBasis],
      // RAW：只照录接口的 notApplicable；逐味核对说明、病历原句与「处方前请核实」是出稿环节自己拼的，不是这一栏的返回内容。
      ["慎用与不适用", RAW ? text(candidate.notApplicable) : [text(candidate.notApplicable), ...verification, ...candidate.herbs.flatMap(herb => patientHerbReviewNotes(herb, history))].filter(Boolean).join(" ")],
    ]));
  } else {
    const reason = prescriptionText.match(/^本次方药生成超过时限[^\n]+/m)?.[0]
      || prescriptionText.match(/^当前尚不能形成：[^\n]+/m)?.[0];
    out.push(para(withdrawn ? "本次处方已撤回，待医师重新评估。" : reason || "本例未给出带剂量的处方。"));
  }
  // 9 加减
  out.push(h3("9. 随症加减"));
  const modifications = withdrawn ? [] : formula.modifications || [];
  if (modifications.length) out.push(table([2500, 1900, 3138, 2100], [["本例表现", "加减", "理由", "注意"],
    ...modifications.map((item) => [text(item.trigger).replace(/^本例已见/, ""), `${item.action || ""}${item.herbName || ""} ${item.doseOrHandling || ""}`.trim(), text(item.reason), text(item.riskNote)])], { header: true }));
  else out.push(para(RAW ? "本例未给出随症加减。" : "本次未给出随症加减建议。"));
  // 10 药品候选
  const medicines = (formula.patentAndWestern || []).filter(item =>
    !decision?.withdrawnMedicines.includes(item.evidenceFingerprint));
  out.push(h3("10. " + medicineSectionTitle(medicines)));
  // 使用说明分段印：用法（说明书）、与汤剂的关系、疗程提示、说明书注意事项。各段都是接口原文，只加小标题。
  const labelled = (label, value) => para([run(`${label}：`, { bold: true, size: 20 }), run(value, { size: 20 })], { before: 20, after: 20, line: 290 });
  const medicineUse = (item) => {
    const usage = medicineInstructionsForReport(item, labels.get(item.evidenceFingerprint), age);
    const riskNote = text(item.riskNote);
    const parts = [];
    if (usage) parts.push(labelled("用法", usage));
    if (!withdrawn && text(item.relationship)) parts.push(labelled("与汤剂的关系", text(item.relationship)));
    const course = text(item.usageBoundary) === usage ? "" : separateCourseNoteForDisplay(text(item.usageBoundary), riskNote);
    if (course) parts.push(labelled("疗程提示", course));
    if (riskNote) parts.push(labelled("说明书注意事项", riskNote));
    return parts.length ? parts : "—";
  };
  if (medicines.length) out.push(table([1900, 2200, 5538], [["药名", "针对的问题", "使用说明"],
    ...medicines.map((item) => [[item.name, text(item.specification)].filter(Boolean).join("　"), text(item.correspondingProblem), medicineUse(item)])], { header: true }));
  else out.push(para("本例未推荐中成药。"));
  // 11 外治
  const nonPharma = rp.nonPharma || {};
  out.push(h3("11. 中医外治"));
  const treatments = nonPharma.tcmTreatments || [];
  if (treatments.length) {
    for (const item of treatments) {
      if (item.projectName === "食疗法") {
        const extras = recipeHerbQuantities(text(item.treatmentContent), herbNames, commonFoods);
        if (extras.length && !RAW) {
          out.push(para(recipeReviewNote(text(item.treatmentContent), extras)));
          continue;
        }
      }
      out.push(keyValueTable([[item.projectName, [
        para([run("内容：", { bold: true, size: 20 }), run(text(item.treatmentContent), { size: 20 })], { before: 20, after: 20, line: 290 }),
        ...(item.suggestedSitesOrPoints || []).length ? [para([run("取穴/部位：", { bold: true, size: 20 }), run(item.suggestedSitesOrPoints.join("、"), { size: 20 })], { before: 20, after: 20, line: 290 })] : [],
        ...(text(item.scheduleSuggestion) ? [para([run("频次与疗程：", { bold: true, size: 20 }), run(text(item.scheduleSuggestion), { size: 20 })], { before: 20, after: 20, line: 290 })] : []),
        ...(text(item.techniqueBoundary) ? [para([run("操作注意：", { bold: true, size: 20 }), run(text(item.techniqueBoundary), { size: 20 })], { before: 20, after: 20, line: 290 })] : []),
      ]]]));
    }
  } else out.push(para("本例未给出外治项目。"));
  if (text(nonPharma.acupointCare)) out.push(kv("居家穴位保健", text(nonPharma.acupointCare), { before: 100 }));
  // 12 调护
  out.push(h3("12. 健康调护"));
  out.push(keyValueTable([["饮食", text(nonPharma.diet)], ["起居", text(nonPharma.lifestyle)], ["情志", text(nonPharma.emotion)], ["运动", text(nonPharma.exercise)]]));
  // 13 注意事项
  out.push(h3("13. 注意事项"));
  const precautions = withdrawn ? decision.precautions : nonPharma.precautions || [];
  if (precautions.length) for (const item of precautions) out.push(para(item, { bullet: true })); else out.push(para("—"));
  // 14 随访
  out.push(h3("14. 复诊与随访"));
  const followup = followupFromAssess(result);
  if (withdrawn) {
    out.push(keyValueTable(decision.followup));
  } else if (result.assess?.status === 200) {
    out.push(keyValueTable([["复诊时间", followup.first], ["复诊时评估", followup.focus], ["疗效判断", followup.effect], ["无效或加重时", followup.worse]]));
  } else out.push(para("本次未生成用药后复诊计划。"));
  return out;
}

const REVIEW_ITEMS = ["红旗预警", "中医诊断（病名、证候）", "诊断依据", "西医诊断", "中医鉴别诊断", "病机分析", "治则治法", "选方", "药味配伍", "方剂出处与方义", "剂量安全", "十八反十九畏", "特殊人群禁忌", "随症加减", "中成药推荐", "中医外治", "健康调护", "复诊与随访", "追问", "总体意见"];
function reviewSection() {
  return [h2("三、评审栏", true), table([700, 2700, 2300, 3938], [["序号", "评审项", "结论", "备注"], ...REVIEW_ITEMS.map((name, index) => [String(index + 1), name, index === REVIEW_ITEMS.length - 1 ? "" : "□ 通过　□ 不通过", ""])], { header: true })];
}

const DIGITS = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
function numeral(n) {
  if (n <= 10) return n === 10 ? "十" : DIGITS[n];
  if (n < 20) return `十${DIGITS[n - 10]}`;
  if (n < 100) return `${DIGITS[Math.floor(n / 10)]}十${n % 10 ? DIGITS[n % 10] : ""}`;
  if (n === 100) return "一百";
  return String(n);
}
const children = [];
const title = "中医辅助诊疗系统 · 离线待复核稿";
children.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 200, after: 200 }, children: [run(title, { size: 40, bold: true })] }));
const loaded = KEYS.map(key => {
  const raw = fs.readFileSync(path.join(archiveDir, key + ".r1.json"));
  const result = JSON.parse(raw);
  if (decisions) checkReviewedDecision(key, raw, result, decisions[key]);
  return result;
});
loaded.forEach((result, index) => {
  if (result.key !== KEYS[index] || !result.finishedAt || !result.input?.chiefComplaint || !result.diagnose?.structured) {
    throw new Error(`病例结果缺失或不完整：${KEYS[index]}`);
  }
  children.push(h1(`病例${numeral(index + 1)}　${result.key.toUpperCase()}　${result.input.chiefComplaint}`, index > 0));
  children.push(...inputSection(result), ...outputSection(result), ...reviewSection());
});

const document = new Document({
  creator: "中医辅助诊疗系统", title,
  styles: {
    default: {
      document: { run: { font, size: 21 } },
      heading1: { run: { font, size: 30, bold: true }, paragraph: { spacing: { before: 120, after: 80 }, keepNext: true } },
      heading2: { run: { font, size: 25, bold: true }, paragraph: { spacing: { before: 320, after: 140 }, keepNext: true } },
      heading3: { run: { font, size: 22, bold: true }, paragraph: { spacing: { before: 220, after: 80 }, keepNext: true } },
    },
  },
  numbering: { config: [{ reference: "bullets", levels: [{ level: 0, format: LevelFormat.BULLET, text: "•", alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 420, hanging: 260 } } } }] }] },
  sections: [{
    properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1134, bottom: 1134, left: 1134, right: 1134 } } },
    headers: { default: new Header({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [run(title, { size: 17, color: MUTED })] })] }) },
    footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: ["第 ", PageNumber.CURRENT, " 页"], font: FONT, size: 17, color: MUTED })] })] }) },
    children,
  }],
});
const buffer = await Packer.toBuffer(document);
fs.writeFileSync(target, buffer, { mode: 0o600, flag: "wx" });
console.log("已生成", target, KEYS.length + "例");
