import type { ControlledSemanticDecision, ControlledSemanticTarget } from "./controlled-semantic-normalization";

// 国标、方剂和概念索引的散列键/流水号不带临床含义。仅在本次模型传输中用短键，
// 不压缩 ICD 编码、病性等有语义的键。短键在整个请求内唯一，同一候选跨组复用。
// 结果只能在原组还原，随后仍用原始候选集、置信门槛和原 ID 做核验和存储。
export function terminologyTransport(source: readonly ControlledSemanticTarget[], compact: boolean) {
  const unchanged = { targets: source, decode: (decisions: ControlledSemanticDecision[]) => decisions };
  if (!compact || new Set(source.map(t => t.key)).size !== source.length) return unchanged;
  const original = new Set(source.flatMap(t => t.candidates.map(c => c.id)));
  const aliases = new Map<string, string>();
  const byGroup = new Map<string, Map<string,string>>();
  let sequence = 0;
  const targets = source.map(t => {
    const lookup = new Map<string,string>();
    byGroup.set(t.key, lookup);
    const candidates = t.candidates.map(c => {
      let id = c.id;
      if (/^(?:TCM-(?:SYNDROME|THERAPY|FORMULA)-[A-F0-9]{12}|MED-CONCEPT-\d{3})$/.test(id)) {
        const identity = t.namespace + "/" + id;
        if (!aliases.has(identity)) {
          let code;
          do { code = "#" + ++sequence; } while (original.has(code));
          aliases.set(identity,code);
        }
        id = aliases.get(identity)!;
      }
      lookup.set(id,c.id);
      return id === c.id ? c : { ...c, id };
    });
    return { ...t, candidates };
  });
  // 重复候选不能在两个含义间猜测。保留旧传输，不给它分配短键。
  if (!aliases.size || targets.some(t => byGroup.get(t.key)!.size !== t.candidates.length)) return unchanged;
  const decode = (decisions: ControlledSemanticDecision[]) => {
    const counts = new Map<string,number>();
    for (const {key} of decisions) counts.set(key, (counts.get(key) ?? 0) + 1);
    const result: ControlledSemanticDecision[] = [];
    for (const d of decisions) {
      const lookup = byGroup.get(d.key);
      if (!lookup || counts.get(d.key) !== 1 || !Number.isFinite(d.confidence) || d.confidence < 0 || d.confidence > 1) continue;
      if (d.candidateId === null) result.push(d);
      else {
        const candidateId = lookup.get(d.candidateId);
        if (candidateId) result.push({ ...d, candidateId });
      }
    }
    return result;
  };
  return { targets, decode };
}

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

// 只压缩本次请求中的静态候选定义。每个 input 仍单列；同一命名空间重现的
// 候选保留原位的完整 id，不能从其他组扩充本组闭集。不是已知行结构就整批用元组。
function candidateLines(
  targets: readonly ControlledSemanticTarget[],
  shared: ReturnType<typeof sharedMedicineGroups>,
): string[] | undefined {
  if (new Set(targets.map(t => t.key)).size !== targets.length) return;
  const definitions = new Map<string, Map<string, string>>();
  // 多组时把相同的四个字段名放进表头。输入仍单独占一个 JSON 字符串，
  // 病历里面的换行、竖线和引号都不会变成候选或改变分组。
  const tabular = targets.length >= 4;
  const groups = [];
  let referenced = false;
  let mixedLevels = false;
  let nameReference = false;
  for (const target of targets) {
    const { key, namespace, input, candidates } = target;
    if (shared && target === shared.second) {
      const reference = { sameCandidatesAs: shared.first.key, order: shared.order };
      groups.push(tabular ? [key, namespace, input, reference] : { key, namespace, input, ...reference });
      continue;
    }
    const table = definitions.get(namespace) ?? new Map<string, string>();
    definitions.set(namespace, table);
    const firstLevel = namespace === "icd10" ? candidates[0]?.metadata?.level : undefined;
    const level = firstLevel && candidates.every(c => c.metadata?.level === firstLevel) ? firstLevel : undefined;
    const rows: string[] = [];
    const seen = new Set<string>();
    for (const { id, canonical, aliases, metadata } of candidates) {
      if (!id || seen.has(id) || !canonical) return;
      seen.add(id);
      const listed = aliases.slice(0, 8);
      const fields = [id];
      if (namespace === "icd10") {
        // 混合组只省略 diagnosis，不能从编码猜级别。同名不同码仍各占一行。
        // “=”只在别名列引用本行规范名；保留每个别名的位置和重复次数。
        // 未知级别、空别名表或保留字冲突时，整批回到可逐字还原的元组。
        if (!metadata || Object.keys(metadata).length !== 1 ||
            !["diagnosis", "category", "subcategory"].includes(metadata.level) ||
            ["category", "subcategory"].includes(canonical) || !listed.length || listed.includes("=")) return;
        if (!level) mixedLevels = true;
        if (listed.length > 1 && listed.includes(canonical)) nameReference = true;
        fields.push(metadata.level, canonical);
        if (listed.length !== 1 || listed[0] !== canonical) fields.push(...listed.map(n => n === canonical ? "=" : n));
      } else if (namespace === "medicine_clinical_concept") {
        if (!metadata?.axis || Object.keys(metadata).length !== 1 || listed.length) return;
        fields.push(canonical);
        if (metadata.axis !== "problem") fields.push(metadata.axis);
      } else {
        if (metadata) return;
        fields.push(canonical, ...listed);
      }
      if (fields.some(field => typeof field !== "string" || !field || field.includes("|"))) return;
      const line = fields.join("|");
      const prior = table.get(id);
      if (prior === undefined) {
        // 同一个编号可能在同级组和混合组都出现。先按完整定义核对，再提取同级组的公共列。
        table.set(id, line);
        const omitLevel = level || (namespace === "icd10" && metadata?.level === "diagnosis");
        rows.push(omitLevel ? [id, ...fields.slice(2)].join("|") : line);
      } else {
        if (prior !== line) return;
        referenced = true;
        rows.push(id);
      }
    }
    groups.push(tabular
      ? [key, namespace, input, rows, ...(level ? [level] : [])]
      : { key, namespace, input, ...(level ? { level } : {}), candidates: rows });
  }
  return [
    ...(tabular ? ["每组为 [key,namespace,input,candidates]，有公共 level 时追加为第五项。"] : []),
    "candidates 每行是 id|规范名|别名1|别名2…，无别名时省略别名列。各组按自己的 input 独立判断，candidateId 只复制本组完整 id 或填 null。",
    ...(definitions.has("icd10") ? [
      "icd10 同级组在组上写 level。" +
      (mixedLevels ? "混合组在 id 后标 category 或 subcategory，省略时为 diagnosis。" : "") +
      (nameReference ? "别名列的 = 指规范名。" : "") +
      "无别名列表示唯一别名是规范名。",
    ] : []),
    ...(definitions.has("medicine_clinical_concept") ? ["medicine_clinical_concept 无别名，行是 id|规范名|axis，省略的 axis 为 problem。"] : []),
    ...(shared ? ["sameCandidatesAs 引用该 key 的整张表，order 为从 0 起的行序。只交回 id，不用行号。"] : []),
    ...(referenced ? ["仅有 id 的行沿用前面同 namespace、同 id 的完整定义，不沿用其判断。"] : []),
    JSON.stringify(groups),
  ];
}

// false 和 true 分别保留原完整格式与元组格式，lines 在 v2 瘦提示下择短发送。
type CandidateFormat = boolean | "lines";

function candidateInstructions(targets: readonly ControlledSemanticTarget[], format: CandidateFormat): string[] {
  const compact = Boolean(format);
  const shared = compact ? sharedMedicineGroups(targets) : undefined;
  const tuples = [
    ...(compact ? ["candidates 每行为 [id,规范名,别名,metadata]。别名为 0 表示与规范名相同，省略表示无别名。组内共同的 metadata 写在组上。仅复制本行 id，不用行号。"] : []),
    ...(shared ? ["medicine 每行是 [id,规范名,axis]，无别名。sameCandidatesAs 引用该 key 的同一张表，order 是从 0 起的行序。两组各按自己的 input 独立判断，candidateId 只填完整 id 或 null。"] : []),
    JSON.stringify(targets.map(target => {
      const { key, namespace, input } = target;
      if (shared && target === shared.first) return { key, namespace, input, medicine: shared.table };
      if (shared && target === shared.second) return { key, namespace, input, sameCandidatesAs: shared.first.key, order: shared.order };
      return candidateRows(target, compact);
    })),
  ];
  if (format === "lines") {
    const lines = candidateLines(targets, shared);
    if (lines && Buffer.byteLength(lines.join("\n")) < Buffer.byteLength(tuples.join("\n"))) return lines;
  }
  return tuples;
}

// 返回的 ID 仍由 validatedClosedSetDecision 对本组逐项核对。
export function semanticPrompt(targets: readonly ControlledSemanticTarget[], format: CandidateFormat): string {
  return [
    "你是受控临床术语闭集映射器，不负责诊断，不得生成候选集外的术语。",
    "逐项判断 input 是否与候选中的某一项语义等价；只有同义/规范名差异时才能选择，相关但不等价必须弃权。",
    "candidateId 只能复制对应 candidates 中的 id；无法确定时必须为 null。confidence 为 0 到 1。",
    "只输出一个 JSON：{\"decisions\":[{\"key\":\"m1\",\"candidateId\":\"候选ID或null\",\"confidence\":0.0}]}，不要解释。",
    ...candidateInstructions(targets, format),
  ].join("\n");
}
