/**
 * 浏览器与服务端共用的展示纯函数（2026-12-13 前端包拆分）。
 *
 * 这些函数原样迁自 diagnosis-visible-summary.ts / diagnosis-stage-contract.ts：医生页面只需要它们，
 * 却因此整份引入了上述两个模块（连带方剂目录、教材表、开方合同等约 66MB 知识表进前端包）。
 * 逐字未改，原模块从这里引入并照旧导出，服务端 Markdown 投影与客户端渲染仍共用同一份实现。
 * 本文件不得引入任何知识表或服务端模块（scripts/test-rebuild-bundle.mjs 守着）。
 */

export const GENERIC_CORE_LABELS = /(?:当前|本例|该例|总体|整体|主要|核心|初步|考虑|中医|辨证|诊断|结论|证候|证型|病机|治疗|治法|治则|方向|患者|事实|症状|表现|证据|依据|支持|结果|内容|情况|意见|方案|具体|进一步|重新|仍然?|尚|需|需要|因|为|是|暂)/g;

export function narrativeFingerprint(value: unknown): string {
  return typeof value === "string"
    ? value.normalize("NFKC").replace(GENERIC_CORE_LABELS, "").replace(/[\s，,。；;：:、（）()【】\[\]“”"'‘’]/g, "")
    : "";
}

// 构造级根治(2026-08-03 复盘)：此前非字符串一律静默置空——decoction.dosesPerDay 这类数字
// 字段流经这里就渲染成「每日  剂」空白模板。现在数字在本体内转串,"合法值被清洗器吞掉"
// 这一类从构造上消失;真正的非法类型(对象/数组)仍置空,由行级省略逻辑兜底。
export function markdownCell(value: unknown): string {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return typeof value === "string" ? value.replace(/[|\r\n]+/g, " ").trim() : "";
}

export function recordValue(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/**
 * 甲方评测(2026-08-04) 呈现层第 3 条「病机内容仍存在重复」的**单一去重权威**。
 *
 * 根因：M03 的病机在结构化载荷里天然存在于五个字段——overview.overallPathogenesis、
 * pathogenesis.summary（服务端投影＝chain 病机去重后分号连接）、caseRelationship.relationship、
 * chain[].pathogenesis、therapy.subTherapies[].targetPathogenesis。渲染层此前对每个字段各自
 * 无条件成句，于是同一段病机原文在一页里被医生读到 2–3 次。实测 1340 份归档产出：
 * 33% 的 overallPathogenesis 逐字包含某个 chain 病机，18% 的 subTherapies.targetPathogenesis
 * 与 chain 病机逐字相同，4% 的 caseRelationship.relationship 与两者之一相同。
 *
 * 规则：**一段病机原文在整篇可见正文中最多完整呈现一次**，后续位置改为短引用或整条省略。
 * 服务端 Markdown 投影与客户端结构化渲染共用本账本，避免两条渲染路径各写一套判据后再次分叉。
 */
export function createPathogenesisNarrativeLedger() {
  const shown: string[] = [];
  const fingerprintOf = (value: unknown): string => narrativeFingerprint(markdownCell(value));
  return {
    /** 这段病机是否已在正文别处完整呈现过（逐字相同，或已被更长的一段完整包含）。 */
    isAlreadyShown(value: unknown): boolean {
      const print = fingerprintOf(value);
      if (print.length < 4) return false;
      return shown.some((seen) => seen === print || seen.includes(print));
    },
    /** 登记一段将要完整呈现的病机原文；返回 false 表示调用方应改用短引用。 */
    claim(value: unknown): boolean {
      const print = fingerprintOf(value);
      if (print.length < 4) return true;
      if (shown.some((seen) => seen === print || seen.includes(print))) return false;
      shown.push(print);
      return true;
    },
  };
}

/**
 * Keep the signed Western diagnosis label unchanged for review and downstream contracts, while
 * presenting governed symptom-level labels as an explicit working diagnosis to clinicians.
 */
/**
 * 症状级工作诊断的**非规范括注写法**。
 *
 * 生产实测（2026-08-04，归档 case-966 在生产复跑）：`primary.name = "头痛（症状性）"`，
 * 医生页面逐字显示「诊断倾向：头痛（症状性）」。同一批归档里还有「尿路感染（症状性）」
 * 「多汗症（症状性）」「三叉神经痛（症状性）」——这是一整类写法，不是一个 case 的口误。
 * 「（症状性）」不是临床规范术语（规范用法是「症状性癫痫」这类**病因学**限定，
 * 挂在「头痛」后面反而把「病因不明」说成了「病因已知为症状性」，语义正相反）。
 *
 * 服务端此前只认 `X症状` 这一种形态（模型按提示词写「头痛症状」时能转），
 * 模型改用括注写法就整条漏过去。这里按**形态族**收口，而不是逐个字符串补丁。
 */
/**
 * 末尾的「病因未明」限定形态族。
 *
 * `，病因待查` 也在其中，而它恰恰是本函数**自己产出**的规范写法——收进来是为了让这个转换
 * **幂等**。不收会出事：一份已经规范化过的 `头痛，病因待查` 再过一次时 qualifier 判空，
 * 于是走「编码名称替换」分支，`coding.display="头痛"` 是 core 的子串 ⇒ 整条被塌回「头痛」，
 * 「病因待查」凭空消失，诊断从「病因不明」变成了「已定为头痛」。
 * HIS 写回接上这个唯一权威后，该形态在同一份载荷上会被求值两次，问题即刻显形。
 */
const NON_STANDARD_SYMPTOM_QUALIFIER =
  /(?:症状|[（(](?:症状性|症状|待查|待因|病因待查|病因待鉴别|病因不明)[）)]|待因|[，,]\s*(?:病因待查|病因未明|病因不明))$/u;

/**
 * Keep the signed Western diagnosis label unchanged for review and downstream contracts, while
 * presenting governed symptom-level labels as an explicit working diagnosis to clinicians.
 *
 * 医生可见标签只显示规范诊断核心名；不确定性由 status/confidence/limitations 表达，
 * 不再给每个症状级标签统一追加「病因待查」。它是医生可见标签的唯一权威：
 *   1) 有 ICD-10 编码时以**编码名称**为规范诊断名（编码由服务端确定性关联，不是模型措辞）；
 *   2) 症状性/待查等限定从展示名剥离，签名载荷仍保留原始不确定性语义。
 * 签名载荷里的 primary.name 原样保留，复核与下游契约不变。
 */
export function westernDiagnosisLabelForDisplay(value: unknown, coding?: unknown): string {
  const label = typeof value === "string" ? value.trim() : "";
  if (!label) return "";
  if (/^症状性(?:诊断|问题)[，,]\s*病因待(?:临床)?鉴别$/.test(label)) {
    return "当前未形成可复核的西医工作诊断";
  }
  const codingDisplay = markdownCell(recordValue(coding)?.display);
  const qualifier = label.match(NON_STANDARD_SYMPTOM_QUALIFIER)?.[0] || "";
  const core = qualifier ? label.slice(0, label.length - qualifier.length).trim() : label;
  if (!core) return label;
  // 编码名称只在它确实是本标签的规范化写法时替换（同名或以其为核心），避免编码歧义时改写诊断。
  const standardCore = codingDisplay && (codingDisplay === core || core.includes(codingDisplay))
    ? codingDisplay
    : core;
  return standardCore;
}
