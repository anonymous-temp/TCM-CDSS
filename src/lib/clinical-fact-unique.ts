// 临床事实条目的去重（纯结构：标点归一 + 包含判定）。本文件没有任何依赖。
//
// 2026-12-13 前端包拆分：函数原在 clinical-fact-source.ts，医生页面只为它一个函数引入那份文件，连带极性判定
// （clinical-polarity）与必填字段表。现在页面引这里；clinical-fact-source.ts 从这里再导出同一个函数对象，
// 服务端 Markdown 与西医依据分组照旧用它——两个出口仍是同一份判据。

/**
 * 病历事实去重：剥掉标点后按**包含关系**折叠，保留信息更全的那一条。
 *
 * 本函数原先私有在 diagnosis-visible-summary 里，只服务于服务端 Markdown。
 * 2026-08-11 线上实测暴露出「待查依据」同时出现
 *   · 未提供血常规、CRP等炎症指标   ← limitations
 *   · 血常规、CRP等炎症指标         ← suggestedChecks
 * 两条讲同一件事——因为那一路只用 `new Set` 去重，而 Set 只认逐字节相等。
 * 判据本来就有、而且就在同一个仓库里，只是没接到这一路上；移到这里导出，两侧共用同一个。
 * 不新增任何语义猜测：只做标点归一 + 包含判定，不合并两个不同的临床子句、不改极性。
 */
export function uniqueClinicalFacts(values: readonly string[]): string[] {
  const result: Array<{ key: string; value: string }> = [];
  for (const value of values) {
    const key = value.normalize("NFKC").replace(/[\s，,。；;：:、()（）【】\[\]]+/g, "");
    if (!key || result.some((item) => item.key === key || item.key.includes(key))) continue;
    for (let index = result.length - 1; index >= 0; index -= 1) {
      if (key.includes(result[index].key)) result.splice(index, 1);
    }
    result.push({ key, value });
  }
  return result.map((item) => item.value);
}
