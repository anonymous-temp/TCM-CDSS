import type { ControlledSemanticCandidate, ControlledSemanticTarget } from "./controlled-semantic-normalization";

type CandidateRow = { id: string; canonical: string; aliases: string[]; metadata?: Readonly<Record<string, string>> };

function candidateRow({ id, canonical, aliases, metadata }: ControlledSemanticCandidate): CandidateRow {
  return { id, canonical, aliases: aliases.slice(0, 8), ...(metadata ? { metadata } : {}) };
}

function candidateRows(target: ControlledSemanticTarget) {
  const { key, namespace, input, candidates } = target;
  return { key, namespace, input, candidates: candidates.map(candidateRow) };
}

/**
 * 临床概念表的共享写法（第一一一轮 A1）。
 * 「中成药临床概念」这一命名空间的候选就是整张概念表（预筛上限等于表长，预筛只改排列顺序，不删项），
 * 主结论一条、病历原文一条，两个目标各带一份相同的全表，约占请求的大半。现在整张表只在提示词前部写一份（按 id 排序，
 * 跨病例逐字相同，可被前缀缓存命中），这些目标改为引用它：candidatesRef 指向这张表，其候选就是表里的全部条目。
 * 只有候选 id 集合与共享表完全相同、且这样的目标至少有两个时才改写为引用；其余目标的候选照原样逐项列出，每个目标能选的集合不变。
 */
const SHARED_TABLE_NAMESPACE = "medicine_clinical_concept";
const SHARED_TABLE_NAME = "medicine_clinical_concept_table";

function idSetKey(target: ControlledSemanticTarget): string {
  return target.candidates.map((candidate) => candidate.id).sort().join("\u0001");
}

function sharedTableOf(targets: readonly ControlledSemanticTarget[]): { rows: ControlledSemanticCandidate[]; ids: ReadonlySet<string> } | undefined {
  // 候选 id 集合完全相同的目标至少有两个，才值得共享（只有一个时没有重复，原样逐项列出）；有多组时取候选最多的一组。
  // 这里不依赖概念表本身，所以本文件只含类型导入，可被不带转译的 node 直接加载。
  const groups = new Map<string, ControlledSemanticTarget[]>();
  for (const target of targets) {
    if (target.namespace !== SHARED_TABLE_NAMESPACE || target.candidates.length === 0) continue;
    const key = idSetKey(target);
    groups.set(key, [...(groups.get(key) || []), target]);
  }
  const best = [...groups.values()].filter((group) => group.length >= 2).sort((a, b) => b[0].candidates.length - a[0].candidates.length)[0];
  if (!best) return undefined;
  // 以它的候选为表，按 id 排序（与候选在各目标里的排列顺序无关）。
  const rows = [...best[0].candidates].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { rows, ids: new Set(rows.map((row) => row.id)) };
}

function usesSharedTable(target: ControlledSemanticTarget, table: { ids: ReadonlySet<string> }): boolean {
  if (target.namespace !== SHARED_TABLE_NAMESPACE || target.candidates.length !== table.ids.size) return false;
  const seen = new Set(target.candidates.map((candidate) => candidate.id));
  return seen.size === table.ids.size && target.candidates.every((candidate) => table.ids.has(candidate.id));
}

/** 提示词里「共享候选表」那两行（没有可共享的目标时为空）。 */
function sharedTableLines(targets: readonly ControlledSemanticTarget[]): string[] {
  const table = sharedTableOf(targets);
  return table ? [
    `共享候选表 ${SHARED_TABLE_NAME}（下一行）：下文带 candidatesRef 的目标没有逐项列出 candidates，它的候选就是这张表里的全部条目；candidateId 同样只能复制这张表里的 id。`,
    JSON.stringify({ [SHARED_TABLE_NAME]: table.rows.map(candidateRow) }),
  ] : [];
}

function targetRows(targets: readonly ControlledSemanticTarget[]) {
  const table = sharedTableOf(targets);
  return targets.map((target) => {
    if (!table || !usesSharedTable(target, table)) return candidateRows(target);
    const { key, namespace, input } = target;
    return { key, namespace, input, candidatesRef: SHARED_TABLE_NAME };
  });
}

// 返回的 ID 仍由 validatedClosedSetDecision 对本组逐项核对。
export function semanticPrompt(targets: readonly ControlledSemanticTarget[]): string {
  return [
    "你是受控临床术语闭集映射器，不负责诊断，不得生成候选集外的术语。",
    "逐项判断 input 是否与候选中的某一项语义等价；只有同义/规范名差异时才能选择，相关但不等价必须弃权。",
    "candidateId 只能复制对应 candidates 中的 id；无法确定时必须为 null。confidence 为 0 到 1。",
    "只输出一个 JSON：{\"decisions\":[{\"key\":\"m1\",\"candidateId\":\"候选ID或null\",\"confidence\":0.0}]}，不要解释。",
    ...sharedTableLines(targets),
    JSON.stringify(targetRows(targets)),
  ].join("\n");
}
