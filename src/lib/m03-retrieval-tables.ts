import type { SyndromeHypothesis } from "./tcm-syndrome-hypothesis";

// 只整理受治理的候选目录。病历仍是独立的 JSON 字段，不参与分列。
// 分隔符出现在任何单元格时整张表退回原对象，不截断、不换字。
function packRows(rows: string[][]) {
  if (rows.some(row => row.some(cell => cell.includes("|")))) return undefined;
  return rows.map(row => row.join("|"));
}

export function textbookRows(names: readonly string[], equivalents: Record<string, string[]>) {
  return packRows(names.map(name => [name, ...(equivalents[name] ?? [])]));
}

export function patternRows(patterns: ReadonlyArray<{ pattern: string; note?: string; symptoms: readonly string[] }>) {
  return packRows(patterns.map(row => [row.pattern, row.note ?? "", ...row.symptoms]));
}

// 排序前恢复真正的 ID，以免同分时按短号排序。调用方使用原闭集解析器先拒绝越界、重复及非法分值。
// 短号只绑定本次目录，缓存必须同时绑定原 ID 序列，即使另一个目录恰好有同名同分的条目。
export function rerankTable(hypotheses: readonly SyndromeHypothesis[], compact: boolean) {
  const ids = new Map<string, string>();
  const candidates = hypotheses.map((h, i) => {
    const id = compact ? "s" + (i + 1) : h.syndromeId;
    ids.set(id, h.syndromeId);
    const coverage = Number(h.coverage.toFixed(4));
    return compact ? [id, h.canonical, h.matchedAxes, coverage] : {
      syndromeId: id, canonical: h.canonical, deterministicMatchedAxes: h.matchedAxes, deterministicCoverage: coverage,
    };
  });
  return { candidates, ids };
}
