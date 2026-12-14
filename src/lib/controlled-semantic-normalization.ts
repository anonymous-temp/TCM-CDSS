export type ControlledSemanticNamespace =
  | "tcm_syndrome"
  | "tcm_location"
  | "tcm_nature"
  | "tcm_treatment_principle"
  | "tcm_formula"
  | "medicine_clinical_concept"
  | "icd10";

export type ControlledSemanticCandidate = {
  id: string;
  canonical: string;
  aliases: readonly string[];
  metadata?: Readonly<Record<string, string>>;
};

export type ControlledSemanticTarget = {
  key: string;
  namespace: ControlledSemanticNamespace;
  fieldPath: string;
  input: string;
  candidates: ControlledSemanticCandidate[];
};

export type ControlledSemanticDecision = {
  key: string;
  candidateId: string | null;
  confidence: number;
};

export type ControlledTerminologyMapping = {
  namespace: ControlledSemanticNamespace;
  fieldPath: string;
  originalText: string;
  candidateId: string;
  canonical: string;
  resolvedBy: "deepseek_closed_set";
  status: "suggested" | "clinician_confirmed";
  confidence: number;
  model: string;
  /** 仅 2026-09-20 之前的两次一致映射携带；单次调用起不再输出，保留为可选以兼容已签名的旧载荷。 */
  consensus?: true;
  cache: "hit" | "miss";
};

const TERM_PUNCTUATION = /[\s，,。.!！?？；;：:、（）()【】\[\]《》"'“”‘’_\-/\\]+/g;

export function normalizeControlledSemanticText(value: unknown): string {
  return typeof value === "string"
    ? value.normalize("NFKC").replace(TERM_PUNCTUATION, "").toLowerCase().trim()
    : "";
}

// 只索引各命名空间的静态词典，不缓存病例查询。null 表示同一写法对应多个不同 ID。
// v1 保留旧版遇到重复登记时的请求行为，供同输入对照。v2 一旦有歧义，第三次起不能重置。
type TermTable = readonly ControlledSemanticCandidate[];
// 静态目录的规范化写法由精确查找和候选预筛共享。保留原顺序和重复项，
// 以免改变 v1 的重名处理。患者输入不进入这张表。
const dictionaryNames = new WeakMap<TermTable, string[][]>();
function normalizedNames(table: TermTable): string[][] {
  let names = dictionaryNames.get(table);
  if (!names) {
    names = table.map(({ canonical, aliases }) => [canonical, ...aliases].map(normalizeControlledSemanticText));
    dictionaryNames.set(table, names);
  }
  return names;
}

const exactNames = {
  v1: new WeakMap<TermTable, Map<string, string | null>>(),
  v2: new WeakMap<TermTable, Map<string, string | null>>(),
};

export function controlledTermMatch(
  candidates: TermTable,
  input: string,
  mode: "v1" | "v2",
): "unknown" | "exact" | "ambiguous" {
  let names = exactNames[mode].get(candidates);
  if (!names) {
    names = new Map<string, string | null>();
    const entries = normalizedNames(candidates);
    for (let row = 0; row < entries.length; row++) {
      const { id } = candidates[row];
      for (const token of entries[row]) {
        if (!token) continue;
        const previous = names.get(token);
        if (previous === null && mode === "v2") continue;
        names.set(token, previous == null || previous === id ? id : null);
      }
    }
    exactNames[mode].set(candidates, names);
  }
  const match = names.get(normalizeControlledSemanticText(input));
  return match === undefined ? "unknown" : match === null ? "ambiguous" : "exact";
}

function characterSet(value: string): Set<string> {
  return new Set([...value]);
}

function ngrams(value: string, width: number): Set<string> {
  if (!value) return new Set();
  if (value.length <= width) return new Set([value]);
  return new Set(Array.from({ length: value.length - width + 1 }, (_, index) =>
    value.slice(index, index + width)));
}

// 候选表是各命名空间的静态知识库。按词项索引正名和别名，分别计算 Dice 交集，
// 不混用同一候选的多个别名，也不保留查询内容。同分时按原目录名和编号排序。
type Postings = Map<string, number[]>;
type TermIndex = {
  namePrefix: number[];
  values: Array<{ row: number; text: string; chars: number; bigrams: number }>;
  chars: Postings;
  bigrams: Postings;
};
const searchIndexes = new WeakMap<TermTable, TermIndex>();

// 每个词项按顺序写入索引，同一字或字对在本词项内只登记一次。
function register(index: Postings, term: string, value: number): number {
  const indices = index.get(term);
  if (!indices) index.set(term, [value]);
  else if (indices[indices.length - 1] === value) return 0;
  else indices.push(value);
  return 1;
}

function termIndex(candidates: TermTable): TermIndex {
  const cached = searchIndexes.get(candidates);
  if (cached) return cached;
  const index: TermIndex = { namePrefix: [], values: [], chars: new Map(), bigrams: new Map() };
  normalizedNames(candidates).forEach((terms, row) => {
    for (const text of terms.length > 1 ? new Set(terms) : terms) {
      if (!text) continue;
      const i = index.values.length;
      let chars = 0, bigrams = 0;
      // 单字按完整字符，字对按 UTF-16 码元。长度一的词项在旧打分中也是唯一的字对。
      for (const ch of text) chars += register(index.chars, ch, i);
      if (text.length === 1) bigrams = register(index.bigrams, text, i);
      for (let pos = 1; pos < text.length; pos++) bigrams += register(index.bigrams, text.slice(pos - 1, pos + 1), i);
      index.values.push({ row, text, chars, bigrams });
    }
  });
  searchIndexes.set(candidates, index);
  return index;
}

// 只排有机会进入前 size 名的行。缓冲区每满两倍就保留前半，后续比当前末位还差的
// 行不可能进入最终结果。比较器把原行号放在最后，不依赖分批排序的稳定性。
function rankedPrefix(rows: Iterable<number>, size: number, compare: (a: number, b: number) => number): number[] {
  const kept: number[] = [];
  let cutoff: number | undefined;
  for (const row of rows) {
    if (cutoff !== undefined && compare(row, cutoff) >= 0) continue;
    kept.push(row);
    if (kept.length >= size * 2) {
      kept.sort(compare).length = size;
      cutoff = kept[size - 1];
    }
  }
  return kept.sort(compare).slice(0, size);
}

/** 只作词面预筛。分数、并列名次、零分补位均与全表逐名打分保持一致。 */
export function prefilterControlledSemanticCandidates(
  inputValue: unknown,
  candidates: TermTable,
  limit = 24,
): ControlledSemanticCandidate[] {
  const input = normalizeControlledSemanticText(inputValue);
  if (!input) return [];
  const size = Math.min(candidates.length, Math.max(1, Math.trunc(limit)));
  if (!size) return [];
  const index = termIndex(candidates);
  const { values, chars, bigrams } = index;
  const inputChars = characterSet(input);
  const inputBigrams = ngrams(input, 2);
  const charHits = new Uint32Array(values.length);
  const pairHits = new Uint32Array(values.length);
  const matched: number[] = [];
  for (const ch of inputChars) {
    const ids = chars.get(ch);
    if (ids) for (const i of ids) {
      if (charHits[i] === 0) matched.push(i);
      charHits[i]++;
    }
  }
  for (const pair of inputBigrams) {
    const ids = bigrams.get(pair);
    if (ids) for (const i of ids) pairHits[i]++;
  }
  // 原算法的首尾比较和二元组使用 UTF-16 码元。若含代理对，只共享半个字符也
  // 可能得分，这时还要核对未命中完整字符的词项。
  if (/[\uD800-\uDFFF]/.test(input)) {
    for (let i = 0; i < values.length; i++) if (!charHits[i]) matched.push(i);
  }
  const scores = new Float64Array(candidates.length);
  const positive: number[] = [];
  for (const i of matched) {
    const value = values[i];
    const { row, text } = value;
    if (text === input) {
      if (!scores[row]) positive.push(row);
      scores[row] = 100;
      continue;
    }
    const containment = text.includes(input) || input.includes(text)
      ? Math.min(text.length, input.length) / Math.max(text.length, input.length) : 0;
    const charDice = 2 * charHits[i] / (inputChars.size + value.chars);
    const bigramDice = 2 * pairHits[i] / (inputBigrams.size + value.bigrams);
    const ends = Number(input[0] === text[0]) * 0.25 + Number(input.at(-1) === text.at(-1)) * 0.25;
    const score = containment * 8 + bigramDice * 6 + charDice * 3 + ends;
    if (!scores[row] && score > 0) positive.push(row);
    scores[row] = Math.max(scores[row], score);
  }
  const byName = (a: number, b: number) => candidates[a].canonical.localeCompare(candidates[b].canonical) ||
    candidates[a].id.localeCompare(candidates[b].id) || a - b;
  const rows = rankedPrefix(positive, size, (a,b) => scores[b] - scores[a] || byName(a,b));
  if (rows.length < size) {
    // 至多有 rows.length 个正分项占用名称前缀，前 size 名中必然有足够的零分项。
    // 只缓存静态词典的名称顺序，无需记录输入或为所有无关词项预排名。
    if (index.namePrefix.length < size) index.namePrefix = rankedPrefix(candidates.keys(), size, byName);
    for (const row of index.namePrefix) {
      if (!scores[row]) rows.push(row);
      if (rows.length === size) break;
    }
  }
  return rows.map(row => candidates[row]);
}

/**
 * 单次闭集映射的受理判据（2026-09-20 起取代两次一致共识：同一提示词、同一模型、temperature 0
 * 连发两遍只是同一张彩票再买一次）。仍然守住三条：候选必须来自服务端预筛的闭集、置信度不低于
 * 下限、模型弃权（candidateId=null）不形成映射。映射只是待医生确认的召回建议，不静默替换签名结论。
 */
export function validatedClosedSetDecision(
  target: ControlledSemanticTarget,
  decision: ControlledSemanticDecision | undefined,
  minimumConfidence = 0.8,
): { candidate: ControlledSemanticCandidate; confidence: number } | undefined {
  if (!decision || decision.key !== target.key || !decision.candidateId) return undefined;
  if (!Number.isFinite(decision.confidence) || decision.confidence < minimumConfidence) return undefined;
  const candidate = target.candidates.find((item) => item.id === decision.candidateId);
  return candidate ? { candidate, confidence: Math.min(1, Math.max(0, decision.confidence)) } : undefined;
}
