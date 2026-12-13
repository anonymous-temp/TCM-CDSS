/**
 * 流派代码、下拉选项与流派适配段的展示判据。本文件不引 tcm-lineages.ts。
 *
 * 为什么单列（2026-12-13 前端包拆分）：医生页面只用流派下拉选项（LINEAGE_OPTIONS）和流派适配段的展示判据
 * （displayableLineageAdaptation），病例状态归一只用流派代码归一（resolveLineageCode）。这三样此前都在
 * tcm-lineages.ts 里，页面因此带上七张流派卡的全文、追问策略与各派判据文字（压缩后约 32 KiB），一处也不显示。
 *
 * 与 tcm-lineages.ts 的关系：
 *   · resolveLineageCode、displayableLineageAdaptation、LineageAdaptationDisplay 是从 tcm-lineages.ts 原样迁来的，
 *     那边现在从这里再导出（同一个函数对象），服务端引用处不用改。
 *   · LINEAGE_CODE_INDEX 是七张卡的 code / label / group / aliases 四个字段。卡片正文仍在 tcm-lineages.ts；
 *     那边加载时调用 assertLineageCodeIndexMatchesCards 逐字段核对，两份不一致即加载失败，不会带着不一致运行。
 *     改卡片的这四个字段时，两处一起改。
 *   · 本文件以 .ts 后缀引依赖，是因为 tcm-lineages.ts 由 node --experimental-strip-types 直接加载
 *     （test:lineage-governance）。
 */
import { SAFETY_DEFERENCE_TEXT } from "./cdss-vocab.ts";
import type { LineageCard } from "./tcm-lineages.ts";

export type LineageCodeEntry = Pick<LineageCard, "code" | "label" | "group" | "aliases">;

export const LINEAGE_CODE_INDEX: readonly LineageCodeEntry[] = [
  { code: "unrestricted", label: "不限定：循证安全优先", group: "default", aliases: ["", "不限定", "循证安全优先"] },
  { code: "classical-formula", label: "经方思路", group: "classic", aliases: ["经方", "经方思路", "经典方证", "经典方证对应"] },
  { code: "warm-disease", label: "温病思路", group: "classic", aliases: ["温病", "卫气营血", "三焦辨证"] },
  { code: "nourish-yin-danxi", label: "滋阴/丹溪思路", group: "school", aliases: ["滋阴", "丹溪", "朱丹溪", "相火", "阴虚"] },
  { code: "warm-tonify", label: "温补学派思路", group: "school", aliases: ["温补", "温补学派", "温补派", "肾命学派"] },
  { code: "support-yang", label: "扶阳学派思路", group: "school", aliases: ["扶阳", "扶阳学派", "扶阳派", "火神", "火神派", "郑钦安"] },
  { code: "spleen-stomach", label: "脾胃学派思路（东垣）", group: "school", aliases: ["脾胃学派", "东垣学派", "补土派", "补土学派", "李东垣", "李杲", "脾胃论", "《脾胃论》"] },
];

/** tcm-lineages.ts 加载时调用：索引与卡片的四个身份字段必须逐字段、按同一顺序相同。 */
export function assertLineageCodeIndexMatchesCards(cards: readonly LineageCodeEntry[]): void {
  const identity = (list: readonly LineageCodeEntry[]) =>
    JSON.stringify(list.map(({ code, label, group, aliases }) => ({ code, label, group, aliases })));
  if (identity(cards) !== identity(LINEAGE_CODE_INDEX)) {
    throw new Error("tcm-lineage-codes: LINEAGE_CODE_INDEX 与 LINEAGE_CARDS 的 code/label/group/aliases 不一致");
  }
}

export const LINEAGE_OPTIONS = LINEAGE_CODE_INDEX.map(({ code, label, group }) => ({ value: code, label, group }));

export function resolveLineageCode(raw?: string): string {
  const text = (raw || "").trim();
  if (!text) return "unrestricted";
  // 旧版公开 code 曾把温补/扶阳误并为一档。为避免既有客户端突然失效，仅保留输入兼容；
  // 其历史方剂归属绝大多数来自《景岳全书》，故明确迁移到温补学派。新接口不得再回显该旧 code。
  if (text === "warm-tonify-yang" || text === "温补/扶阳思路" || text === "温补／扶阳思路") {
    return "warm-tonify";
  }
  // 除上述已发布旧值外，同时声称两个流派的自由文本没有唯一语义，不能靠卡片顺序猜选。
  // code、中文标签与别名必须同口径；否则中英文混写会被下面的首个 fuzzy 命中静默选错。
  const normalized = text.toLowerCase();
  const claimsWarmTonify = /warm-tonify|温补|肾命/i.test(normalized);
  const claimsSupportYang = /support-yang|扶阳|火神|郑钦安/i.test(normalized);
  if (claimsWarmTonify && claimsSupportYang) return "unrestricted";
  const exact = LINEAGE_CODE_INDEX.find((card) =>
    card.code === text ||
    card.label === text ||
    card.aliases.some((alias) => alias && alias === text)
  );
  if (exact) return exact.code;

  // 本派的医家名和书名也会出现在病历叙述里，只接受其完整值。
  const fuzzy = LINEAGE_CODE_INDEX.find((card) =>
    card.code !== "spleen-stomach" && (
      card.aliases.some((alias) => alias && normalized.includes(alias.toLowerCase())) ||
      normalized.includes(card.label.toLowerCase())
    ));
  if (fuzzy) return fuzzy.code;

  if (/温病|卫气营血|三焦/.test(text)) return "warm-disease";
  if (/扶阳|火神|郑钦安/.test(text)) return "support-yang";
  if (/温补|肾命/.test(text)) return "warm-tonify";
  if (/滋阴|丹溪|相火/.test(text)) return "nourish-yin-danxi";
  if (/经方|方证/.test(text)) return "classical-formula";
  // 已下线的流派（时方验方/孟河/岭南/海派/院内优先/攻邪/寒凉）在此不做映射，
  // 落到默认档。**不要**在这里返回一个 LINEAGE_CARDS 里已经没有的 code——
  // getLineageCard 会静默兜回第 0 张卡，于是"归一结果"和"实际生效的卡"从此不是同一个东西。
  return "unrestricted";
}

/** 流派标签：与 tcm-lineages.ts 的 getLineageCard(code).label 相同（代码归一后按卡片顺序取，认不出落到第 0 张）。 */
export function lineageLabel(codeOrLegacy?: string): string {
  const code = resolveLineageCode(codeOrLegacy);
  return (LINEAGE_CODE_INDEX.find((card) => card.code === code) || LINEAGE_CODE_INDEX[0]).label;
}

/**
 * 流派适配记录的「可展示」判据——Markdown 摘要、医生页面、HIS 方案三个出口共用的唯一实现
 * （甲方基线 §10.2 要求报告说明流派特征；同一判据两处各写各的是本仓库头号缺陷形状，故收敛于此）。
 *
 * 返回 null 表示三个出口都不出现该段：未选具体流派（unrestricted）、模型未产出、
 * 或产出内容为空壳（无适配说明且无受影响决策）。safetyBoundary 永不为空——
 * 模型没写就用 SAFETY_DEFERENCE_TEXT 固定词条，流派段永远带着安全让位声明出现。
 */
export interface LineageAdaptationDisplay {
  label: string;
  applicability: "适用" | "部分适用" | "不适用";
  reason?: string;
  influencedDecisions: Array<{ aspect: string; detail: string }>;
  alternativeDirection?: string;
  safetyBoundary: string;
}

export function displayableLineageAdaptation(adaptation: unknown): LineageAdaptationDisplay | null {
  if (!adaptation || typeof adaptation !== "object") return null;
  const record = adaptation as Record<string, unknown>;
  const lineageCode = typeof record.lineageCode === "string" ? record.lineageCode.trim() : "";
  if (!lineageCode || lineageCode === "unrestricted") return null;
  const label = typeof record.label === "string" && record.label.trim()
    ? record.label.trim()
    : lineageLabel(lineageCode);
  if (!label) return null;
  const reason = typeof record.applicabilityReason === "string" ? record.applicabilityReason.trim() : "";
  const influencedDecisions = (Array.isArray(record.influencedDecisions) ? record.influencedDecisions : [])
    .flatMap((item) => {
      if (!item || typeof item !== "object") return [];
      const aspect = typeof (item as Record<string, unknown>).aspect === "string"
        ? ((item as Record<string, unknown>).aspect as string).trim()
        : "";
      const detail = typeof (item as Record<string, unknown>).detail === "string"
        ? ((item as Record<string, unknown>).detail as string).trim()
        : "";
      return aspect && detail ? [{ aspect, detail }] : [];
    });
  if (!reason && influencedDecisions.length === 0) return null;
  const applicable = record.applicable === "applicable"
    ? "适用"
    : record.applicable === "not-applicable"
      ? "不适用"
      : "部分适用";
  const alternativeDirection = typeof record.alternativeDirection === "string" && record.alternativeDirection.trim()
    ? record.alternativeDirection.trim()
    : undefined;
  const safetyDeference = typeof record.safetyDeference === "string" ? record.safetyDeference.trim() : "";
  return {
    label,
    applicability: applicable,
    reason: reason || undefined,
    influencedDecisions,
    alternativeDirection: applicable === "不适用" ? alternativeDirection : undefined,
    safetyBoundary: safetyDeference || SAFETY_DEFERENCE_TEXT,
  };
}
