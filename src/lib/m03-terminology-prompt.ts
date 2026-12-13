import type { ControlledSemanticTarget } from "./controlled-semantic-normalization";

// 同一组内的重复字段只写一次。别名恰为规范名时用 0 表示，空数组和其他别名仍区分。
// 只在元数据逐字相同时提取到组级。行序和真正的候选 ID 保持不变。
function candidateRows(target: ControlledSemanticTarget, compact: boolean) {
  const { key, namespace, input, candidates } = target;
  const first = candidates[0]?.metadata;
  const same = compact && candidates.length > 1 && first && candidates.every(row =>
    row.metadata && JSON.stringify(row.metadata) === JSON.stringify(first));
  return {
    key, namespace, input,
    ...(same ? { metadata: first } : {}),
    candidates: candidates.map(({ id, canonical, aliases, metadata }) => {
      const listed = aliases.slice(0, 8);
      if (!compact) return { id, canonical, aliases: listed, ...(metadata ? { metadata } : {}) };
      const names = listed.length === 1 && listed[0] === canonical ? 0 : listed;
      if (metadata && !same) return [id, canonical, names, metadata];
      return listed.length ? [id, canonical, names] : [id, canonical];
    }),
  };
}

// 结论与主诉各查一次同一份中成药检索概念。只在两组一一对应时共享表，
// 另一组保留按其输入排出的完整次序。输入、裁决和候选 ID 的核验仍各自独立。
function sharedMedicineGroups(targets: readonly ControlledSemanticTarget[]) {
  const medicine = targets.filter(target => target.namespace === "medicine_clinical_concept");
  if (medicine.length !== 2 || new Set(targets.map(target => target.key)).size !== targets.length) return;
  const [first, second] = medicine;
  if (first.candidates.length < 12 || first.candidates.length !== second.candidates.length) return;
  const index = new Map(first.candidates.map((row, i) => [row.id, i]));
  if (index.size !== first.candidates.length) return;
  const table: string[][] = [];
  for (const { id, canonical, aliases, metadata } of first.candidates) {
    if (aliases.length || !metadata || Object.keys(metadata).length !== 1 || !metadata.axis) return;
    table.push([id, canonical, metadata.axis]);
  }
  const order: number[] = [];
  for (const { id, canonical, aliases, metadata } of second.candidates) {
    const i = index.get(id);
    if (i === undefined || aliases.length || !metadata || Object.keys(metadata).length !== 1 ||
        table[i][1] !== canonical || table[i][2] !== metadata.axis) return;
    order.push(i);
  }
  if (new Set(order).size !== table.length) return;
  return { first, second, table, order };
}

function candidateInstructions(targets: readonly ControlledSemanticTarget[], compact: boolean): string[] {
  const shared = compact ? sharedMedicineGroups(targets) : undefined;
  return [
    ...(compact ? ["candidates 每行为 [id,规范名,别名,metadata]。别名为 0 表示与规范名相同，省略表示无别名。组内共同的 metadata 写在组上。仅复制本行 id，不用行号。"] : []),
    ...(shared ? ["medicine 每行是 [id,规范名,axis]，无别名。sameCandidatesAs 引用该 key 的同一张表，order 是从 0 起的行序。两组各按自己的 input 独立判断，candidateId 只填完整 id 或 null。"] : []),
    JSON.stringify(targets.map(target => {
      const { key, namespace, input } = target;
      if (shared && target === shared.first) return { key, namespace, input, medicine: shared.table };
      if (shared && target === shared.second) return { key, namespace, input, sameCandidatesAs: shared.first.key, order: shared.order };
      return candidateRows(target, compact);
    })),
  ];
}

// 返回的 ID 仍由 validatedClosedSetDecision 对本组逐项核对。
export function semanticPrompt(targets: readonly ControlledSemanticTarget[], compact: boolean): string {
  return [
    "你是受控临床术语闭集映射器，不负责诊断，不得生成候选集外的术语。",
    "逐项判断 input 是否与候选中的某一项语义等价；只有同义/规范名差异时才能选择，相关但不等价必须弃权。",
    "candidateId 只能复制对应 candidates 中的 id；无法确定时必须为 null。confidence 为 0 到 1。",
    "只输出一个 JSON：{\"decisions\":[{\"key\":\"m1\",\"candidateId\":\"候选ID或null\",\"confidence\":0.0}]}，不要解释。",
    ...candidateInstructions(targets, compact),
  ].join("\n");
}
