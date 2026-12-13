/**
 * M04 中成药/西药行的说明书字段由服务端按 evidenceId 补齐（2026-10-12 输出瘦身）。
 *
 * 为什么：模型原先在每一行里逐字抄写说明书的药名、规格、用法、禁忌/相互作用和 64 位条目指纹，
 * 15 例实测占 M04 写出量的 29%（约 680 token、4 秒）。这些内容服务端手里本来就有——它们就是
 * 提示词里注入的那几条说明书记录——规划器选中的行还会被服务端整行覆盖。现在模型每行只写
 * type / evidenceId / correspondingProblem / positioning，其余字段从**模型看到的同一条记录**补齐。
 *
 * 记录来源是本次 M04 提示词本身（不是另取一份检索结果）：模型只能选它看到的条目，
 * 预算压缩时被截掉的条目它选不到，这里也补不出来——两边天然一致。
 * 记录行格式见 local-patent-medicine-candidates.ts（LOCAL-INST）与 evimed-guide.ts 的
 * formatInstructionEvidenceRecord（EVID-INST）：一条一行，`[ID] 标签：值｜标签：值｜…｜条目指纹：sha256:…`。
 * 没有条目指纹的行不进池：无法与说明书条目绑定的药不能出现在候选里。
 *
 * 补出的行仍要过既有的说明书绑定校验（evidence-source-validation 的 medicineEvidenceBindingValid：
 * 指纹、药名、规格在同一条目内，对应问题落在适应证段内）和病历核验，门槛一处都没放松。
 */
import type { EvidenceBoundMedicineProposal } from "./m04-proposal-compiler";
import { LABEL_MATCHED, LABEL_MATCHED_FOR_DISCUSSION } from "./medicine-usage-origin";
import labelOwnName from "../data/medicine-label-own-name.source.json";
import { medicationLabelUsageForPatient, parseMedicationLabelUsage } from "./medication-label-usage";

export type InstructionRecordPool = ReadonlyMap<string, EvidenceBoundMedicineProposal>;

const RECORD_LINE = /\[((?:EVID|LOCAL)-INST-\d{3})\]\s*(.+)$/;
const FALLBACK_RISK_NOTE = "采用前核对完整说明书禁忌、注意事项、特殊人群和相互作用。";

function compact(value: string | undefined, max: number): string {
  return (value || "").replace(/\s+/g, " ").trim().slice(0, max);
}

function recordFields(body: string): Map<string, string> {
  const fields = new Map<string, string>();
  for (const part of body.split("｜")) {
    const match = part.match(/^\s*([^：:]{1,12})[：:]\s*([\s\S]*)$/);
    if (!match) continue;
    const label = match[1].trim();
    if (!fields.has(label)) fields.set(label, match[2].trim());
  }
  return fields;
}

/**
 * 说明书字段里「尚不明确」「未载明」这类占位（禁忌一栏写「尚不明确」，与注意事项拼在一起成了「尚不明确。1、忌辛辣…」，
 * 第四十四轮回看 10 份风险说明以「尚不明确。」开头）：去掉占位那一段，余下照原文。整段只是占位时返回空。
 */
const LABEL_PLACEHOLDER = /(?:尚不明确|尚不清楚|不明确|尚未明确|未载明|暂无|尚无)/u;
const LABEL_PLACEHOLDER_SEGMENT = new RegExp(`(?:^|(?<=[。；;]))\\s*${LABEL_PLACEHOLDER.source}(?=[。；;，,]|$)[。；;，,]?`, "gu");
export function withoutLabelPlaceholders(value: string | undefined): string | undefined {
  if (!value) return value;
  return value.replace(LABEL_PLACEHOLDER_SEGMENT, "").replace(/^[；;，,\s]+/u, "").trim();
}

/**
 * 中成药注意事项的说明书原文收口（第六十轮，r1077 样张 R008「风寒感冒者禁用可可康双黄连口服液」）：
 *  · 来源站把「本品」换成了「商品名＋通用名」，这里把本药自己的通用名连同前面的商品名写回「本品」。商品名只认两种位置：
 *    紧跟在引导词后面的 2–8 个字（「使用仁和丁香风油精」），或同一段文字里已这样认出过的商品名（句首「可可康双黄连口服液性状改变时」）；
 *    「商品名＋通用名」本身是目录里另一个药名的不动（丹栀逍遥丸里的「逍遥丸」）。
 *  · 禁忌、注意事项两栏各自从 1 编号，拼在一起成了「1.…2.…1.…」：条目编号去掉；逐句去重（相互作用一栏常与注意事项末条重复）。
 * 只改写法，不增删内容。
 */
const OWN_NAME = labelOwnName as { leadWords: string[]; maxBrandLength: number; minBrandLength: number };
export function tidiedMedicineLabelNote(value: string, name: string, isOtherProductName: (name: string) => boolean = () => false): string {
  let text = String(value || "");
  const own = String(name || "").trim();
  if (own.length >= 2 && text.includes(own)) {
    const occurrences: Array<{ at: number; run: string; cut: number }> = [];
    for (let at = text.indexOf(own); at >= 0; at = text.indexOf(own, at + own.length)) {
      const run = text.slice(0, at).match(/[\u4e00-\u9fffA-Za-z·]*$/u)?.[0] || "";
      let cut = -1;
      for (const lead of OWN_NAME.leadWords) {
        const index = run.lastIndexOf(lead);
        if (index >= 0 && index + lead.length > cut) cut = index + lead.length;
      }
      occurrences.push({ at, run, cut });
    }
    const brandOk = (brand: string) => brand.length >= OWN_NAME.minBrandLength && brand.length <= OWN_NAME.maxBrandLength && !isOtherProductName(`${brand}${own}`);
    const brands = new Set(occurrences.filter((item) => item.cut >= 0).map((item) => item.run.slice(item.cut)).filter(brandOk));
    let out = "", cursor = 0;
    for (const item of occurrences) {
      const after = item.cut >= 0 ? item.run.slice(item.cut) : item.run;
      const known = [...brands].filter((brand) => item.run.endsWith(brand)).sort((a, b) => b.length - a.length)[0];
      // 引导词后面紧跟通用名、或前面没有别的字：只把通用名写回「本品」；认得出商品名的连商品名一起；其余（可能是别的药名的一部分）不动。
      const drop = after === "" ? 0 : item.cut >= 0 && brandOk(after) ? after.length : known ? known.length : -1;
      if (drop < 0) { out += text.slice(cursor, item.at + own.length); cursor = item.at + own.length; continue; }
      out += `${text.slice(cursor, item.at - drop)}本品`;
      cursor = item.at + own.length;
    }
    text = out + text.slice(cursor);
  }
  // 条目编号：句首或句读之后的「1.」「2、」「10．」，以及前后都是汉字、中间没有句读的「…地方11.如与…」。
  text = text.replace(/(^|[。；;])\s*\d{1,2}\s*[.．、]\s*(?=[^\d\s])/gu, "$1").replace(/(^|[。；;])\s*\d{1,2}\s+(?=[\u4e00-\u9fff])/gu, "$1").replace(/(?<=[\u4e00-\u9fff])\s*\d{1,2}[.．]\s*(?=[\u4e00-\u9fff])/gu, "。");
  const seen = new Set<string>();
  const sentences = text.split(/(?<=。)/u).map((sentence) => sentence.trim()).filter(Boolean).filter((sentence) => {
    const key = sentence.replace(/[。；;，,\s]/gu, "");
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return sentences.join("");
}

/** 从提示词文本解析模型可选的全部说明书条目。同一 ID 出现多次时取第一次（与模型读到的顺序一致）。 */
export function instructionRecordPoolFromText(text: string, patient?: { age?: number }): InstructionRecordPool {
  const pool = new Map<string, EvidenceBoundMedicineProposal>();
  for (const line of text.split("\n")) {
    const match = line.match(RECORD_LINE);
    if (!match) continue;
    const [, evidenceId, body] = match;
    if (pool.has(evidenceId)) continue;
    const fields = recordFields(body);
    const fingerprint = (fields.get("条目指纹") || "").match(/^sha256:[a-f0-9]{64}/)?.[0];
    const name = compact(fields.get("药名"), 300);
    if (!fingerprint || !name) continue;
    const local = evidenceId.startsWith("LOCAL-INST-");
    const labelText = fields.get("用法") || fields.get("用法用量");
    const specification = compact(fields.get("规格"), 300) || null;
    const usage = patient ? medicationLabelUsageForPatient(labelText, patient.age, name, specification) : parseMedicationLabelUsage(labelText);
    const risk = compact([fields.get("禁忌/注意"), fields.get("特殊人群"), fields.get("相互作用")]
      .map((value) => withoutLabelPlaceholders(value))
      .filter((value): value is string => Boolean(value && value.trim())).join("；"), 800);
    pool.set(evidenceId, {
      // LOCAL-INST 只收中成药；EVID-INST 两类都有，以模型写的 type 为准（见 fillMedicineRowFromInstructionRecord）。
      type: local ? "中成药" : "西药",
      name,
      specification,
      singleDose: usage.singleDose || null,
      frequency: usage.frequency || null,
      route: usage.route || null,
      administrationTiming: usage.administrationTiming || null,
      usageBoundary: "review" in usage && typeof usage.review === "string" ? usage.review : local
        ? LABEL_MATCHED
        : LABEL_MATCHED_FOR_DISCUSSION,
      course: usage.course || null,
      positioning: "需医生评估",
      correspondingProblem: compact(fields.get("本例命中") || fields.get("适应证"), 100) || name,
      evidenceId,
      evidenceFingerprint: fingerprint,
      relationship: local
        ? "由医生根据病情选择中成药或汤剂，如需合用须由医生或药师审核，请勿自行合用。"
        : "是否与当前中药饮片方案联用或替代，须由医生结合完整用药史和治疗目标决定。",
      riskNote: risk || FALLBACK_RISK_NOTE,
    });
  }
  return pool;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/**
 * 模型行 → 完整行。说明书字段一律取池中记录（即使模型照旧写了也以记录为准）；模型只决定
 * 类别、对应本例什么问题和定位。池里没有该 ID 时原样返回，交给既有校验（多半因缺字段或绑定不上被删）。
 */
export function fillMedicineRowFromInstructionRecord(
  raw: Record<string, unknown>,
  pool: InstructionRecordPool | undefined,
): Record<string, unknown> {
  const evidenceId = text(raw.evidenceId);
  const record = pool && evidenceId ? pool.get(evidenceId) : undefined;
  if (!record) return raw;
  // type / positioning 的取值合法性由下游 PatentAndWesternProposalSchema 判（非严格入口已先删掉枚举越界的行），
  // 这里不再手写一份枚举。
  return {
    ...record,
    type: text(raw.type) || record.type,
    positioning: text(raw.positioning) || record.positioning,
    correspondingProblem: text(raw.correspondingProblem) || record.correspondingProblem,
  };
}
