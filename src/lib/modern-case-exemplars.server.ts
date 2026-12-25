import { readFileSync } from "node:fs";
import path from "node:path";
import { BigramPostings as Postings } from "./bigram-postings";
import type { CaseState } from "./diagnosis-types";
import { diagnoseReasoningFromState } from "./diagnosis-parse";
import { decisionRole } from "./decision-shadow.server";
import { caseFactsOf, selectSimilarCases, shadowSimilarCases, SIMILAR_CASE_POOL } from "./decision-retrieval.server";

/**
 * 相似现代医案参考（2026-09-27）。
 *
 * 甲方确认 1.7 万例现代名医医案语料全部版权可在运行时使用。文献里证据最强的「外挂」是相似病例
 * 作示例（retrieve-then-select / 病例推理），而 9/27 本机实测：把「本病现代医案常用药」统计表被动地
 * 塞进 M04 长提示词，处方几乎不变（落在表内的药 45% vs 基线 46–52%）——模型不取用被动上下文。
 *
 * 所以这里做两件事：
 *  1. 按本例病历（M04 另加已签名的病名、证候、治法）检索最相似的 3 例，以完整的
 *     「主诉四诊 → 病机 → 治法 → 方药」示例呈现，而不是统计表；
 *  2. 「引导 + 问责」而非「强制采纳」：M04 须在 referenceCaseUse 里说明借鉴了哪一例的哪一点，
 *     或都不适用及其原因（见 m04-proposal-compiler 的 referenceCaseUse）。不要求必须采纳——强制采纳会让
 *     模型为凑数加入不对证的药味（组成合同与配伍风险随之上升、修复轮变多、响应变慢）；也不另起一次
 *     模型调用（串行再加 1.5–3s）。
 *
 * 纪律：只呈现辨证与组方思路（不含剂量与疗程），明确标注「参考，不是处方依据」；处方仍须通过全部
 * 确定性合同与剂量/配伍核验。检索是确定性的字符二元组 TF-IDF，不调用模型。
 * `CDSS_SIMILAR_CASES=false` 关闭（回滚开关，也是 A/B 基线臂）。
 */
type Exemplar = {
  id: string;
  dxW?: string;
  dxT?: string;
  cc: string;
  ex: string;
  pa: string;
  tp?: string;
  fm: string[];
  hb: string[];
};

export type SimilarModernCase = Exemplar & { label: string; score: number };

/**
 * 评测卫生（只在本机离线评测时设置，生产不设）：CDSS_SIMILAR_CASES_EXCLUDE_FILE 指向一个 JSON 数组（医案 id），
 * 这些医案不进入检索。用于排除与评测金标准同一医家、或药味高度相近（Jaccard≥0.4）的医案，
 * 防止「模仿同一位名医的其他医案」把对照金标准的分数抬高。仓库内的构建期排除名单
 * （tcm-modern-case-exemplar-exclusions.source.json）只排除近似重复，口径更宽。
 */
function evaluationExclusions(): Set<string> {
  const file = process.env.CDSS_SIMILAR_CASES_EXCLUDE_FILE;
  if (!file) return new Set();
  try {
    const ids = JSON.parse(readFileSync(file, "utf8")) as unknown;
    return new Set(Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}
const EVALUATION_EXCLUDED = evaluationExclusions();

/**
 * 运行时读取（不走静态 import）：7.7MB 的医案索引若静态 import，会被 webpack 打进 diagnose 与
 * prescribe 两条路由的服务端产物、并在 terser 阶段抬高构建内存（本机 7.7GB 机器上预编译两次被
 * OOM 杀掉）。路径用 process.cwd() 拼：standalone 的 server.js 先 chdir 到自身目录，src/data 整目录
 * 已被文件追踪收进产物。**不要**写成 new URL("../data/…", import.meta.url)：webpack 会把它改写成
 * 资产模块 + RelativeURL 对象，fs 不认，生产构建里静默读不到（2026-09-27 本机 standalone 实测）。
 * 读不到时功能关闭并打一行告警，不影响诊断链路。
 */
let exemplarCache: Exemplar[] | undefined;
function exemplars(): Exemplar[] {
  if (exemplarCache) return exemplarCache;
  try {
    const raw = readFileSync(path.join(process.cwd(), "src", "data", "tcm-modern-case-exemplars.json"), "utf8");
    const parsed = JSON.parse(raw) as { exemplars?: Exemplar[] };
    exemplarCache = (parsed.exemplars || []).filter((item) => !EVALUATION_EXCLUDED.has(item.id));
  } catch {
    console.warn("[tcm-cdss:knowledge] modern-case exemplars unavailable; similar-case reference disabled");
    exemplarCache = [];
  }
  return exemplarCache;
}
const SIMILAR_CASE_LIMIT = 3;

export function similarModernCasesEnabled(): boolean {
  return process.env.CDSS_SIMILAR_CASES !== "false";
}

/** 问责模式：accountable（默认，M04 须填 referenceCaseUse）/ guided（只呈现）/ mandatory（须至少采纳一例；仅供对照评测）。 */
export function similarCaseUseMode(): "accountable" | "guided" | "mandatory" {
  const raw = (process.env.CDSS_SIMILAR_CASES_MODE || "").trim();
  return raw === "guided" || raw === "mandatory" ? raw : "accountable";
}

// 原分词以 JS 的两个 UTF-16 码元为一项。高低位各占 16 位，保留代理项、空码元和原来的相邻关系。
// 跳过的字符沿用同一表达式。查表只覆盖字符范围，与任何查询或病历无关。
const skipUnit = new Uint8Array(65536);
const separator = /[\s，,。；;：:、（）()【】\[\]“”"'!！?？…·\-—\d]/;
for (let i = 0; i < skipUnit.length; i++) skipUnit[i] = Number(separator.test(String.fromCharCode(i)));

// 目录按 docId 单调扫描，某个字对的最后一个编号已等于本例时就不再追加。
// 这样不用为每条医案同时构造大批子串、去重集合和第二份倒排表。
function indexDocument(postings: Postings, text: string, docId: number): number {
  let previous = -1;
  let size = 0;
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (skipUnit[unit]) continue;
    if (previous !== -1) {
      const gram = (previous << 16) | unit;
      size += postings.add(gram, docId);
    }
    previous = unit;
  }
  return size;
}

function bigrams(text: string): Set<number> {
  const out = new Set<number>();
  let previous = -1;
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (skipUnit[unit]) continue;
    if (previous !== -1) out.add((previous << 16) | unit);
    previous = unit;
  }
  return out;
}

type Index = {
  postings: Postings;
  lengths: Float64Array;
  averageLength: number;
  chiefPostings: Postings;
  chiefLengths: Uint32Array;
  diseases: string[];
  signatures: string[];
};
let index: Index | undefined;

function exemplarText(item: Exemplar): string {
  return [item.dxW, item.dxT, item.cc, item.ex, item.pa, item.tp].filter(Boolean).join("；");
}

function buildIndex(): Index {
  const EXEMPLARS = exemplars();
  const postings = new Postings(EXEMPLARS.length * 16);
  const lengths = new Float64Array(EXEMPLARS.length);
  const chiefPostings = new Postings(EXEMPLARS.length * 2);
  const chiefLengths = new Uint32Array(EXEMPLARS.length);
  const diseases: string[] = [];
  const signatures: string[] = [];
  EXEMPLARS.forEach((item, docId) => {
    lengths[docId] = indexDocument(postings, exemplarText(item), docId);
    chiefLengths[docId] = indexDocument(chiefPostings, item.cc, docId);
    diseases.push([item.dxW, item.dxT].filter(Boolean).join("；"));
    signatures.push(`${item.fm[0] || ""}|${item.hb.slice(0, 4).join(",")}`);
  });
  postings.seal();
  chiefPostings.seal();
  const averageLength = lengths.reduce((sum, value) => sum + value, 0) / Math.max(1, lengths.length);
  return { postings, lengths, averageLength, chiefPostings, chiefLengths, diseases, signatures };
}

function queryTextFor(caseState: CaseState, stage: "diagnose" | "prescribe"): { text: string; chiefComplaint: string; diseaseNames: string[] } {
  const fields = caseState.hisRecord?.fields;
  const symptoms = caseState.symptoms && typeof caseState.symptoms === "object" ? Object.values(caseState.symptoms).map(String) : [];
  const chiefComplaint = String(fields?.zhushu || caseState.chiefComplaint || "").slice(0, 120);
  const base = [
    chiefComplaint,
    fields?.xianbingshi,
    ...symptoms,
    fields?.tcmTongue || caseState.tongue,
    fields?.tcmPulse || caseState.pulse,
  ];
  if (stage === "diagnose") return { text: base.filter(Boolean).join("；").slice(0, 1200), chiefComplaint, diseaseNames: [] };
  const reasoning = diagnoseReasoningFromState(caseState);
  const overview = reasoning?.overview as { primarySyndrome?: string; secondarySyndromes?: unknown; tcmDiseaseName?: string; overallPathogenesis?: string } | undefined;
  const secondary = Array.isArray(overview?.secondarySyndromes) ? overview?.secondarySyndromes.map(String) : [];
  const western = reasoning?.westernDiagnosis?.primary?.name;
  const tcmDisease = overview?.tcmDiseaseName;
  return {
    text: [
      western, tcmDisease, overview?.primarySyndrome, ...secondary, overview?.overallPathogenesis,
      reasoning?.therapy?.overallMethod, ...base,
    ].filter(Boolean).join("；").slice(0, 1600),
    chiefComplaint,
    diseaseNames: [western, tcmDisease].filter((name): name is string => typeof name === "string" && name.trim().length >= 2)
      .map((name) => name.replace(/[（(].*$/, "").trim()),
  };
}

/** 确定性检索：字符二元组 BM25 式打分 + 病名一致加权 + 同方同药去重。 */
export function retrieveSimilarModernCases(caseState: CaseState, stage: "diagnose" | "prescribe", limit = SIMILAR_CASE_LIMIT): SimilarModernCase[] {
  if (!similarModernCasesEnabled()) return [];
  const EXEMPLARS = exemplars();
  if (EXEMPLARS.length === 0) return [];
  const { text, chiefComplaint, diseaseNames } = queryTextFor(caseState, stage);
  // 主诉是全案锚点（与 M03 提示词「主诉主症是全案锚点」同一口径）：主诉里的字对权重加倍，
  // 并按主诉相似度再加权，避免长病史里的旁支信息（月经、既往病）把检索带偏。
  const chiefGrams = bigrams(chiefComplaint);
  const queryGrams = bigrams(text);
  if (queryGrams.size < 4) return [];
  index ||= buildIndex();
  const scores = new Float64Array(EXEMPLARS.length);
  const hits: number[] = [];
  const k1 = 1.2;
  const b = 0.75;
  for (const gram of queryGrams) {
    const docs = index.postings.get(gram);
    if (!docs) continue;
    const idf = Math.log(1 + (EXEMPLARS.length - docs.length + 0.5) / (docs.length + 0.5));
    const weight = idf * (chiefGrams.has(gram) ? 2 : 1);
    for (let p = 0; p < docs.length; p++) {
      const docId = docs[p];
      const norm = k1 * (1 - b + b * index.lengths[docId] / index.averageLength);
      if (scores[docId] === 0) hits.push(docId);
      scores[docId] += weight * (k1 + 1) / (1 + norm);
    }
  }
  const shared = new Uint16Array(EXEMPLARS.length);
  for (const gram of chiefGrams) {
    const docs = index.chiefPostings.get(gram);
    if (docs) for (let p = 0; p < docs.length; p++) shared[docs[p]]++;
  }
  // 保留原始浮点运算顺序。同一签名只留得分最高者，同分取原目录中靠前者。
  // 每增加一项，前 limit 名的下限只会上升，已淘汰的签名无需另存；取得多时，前几名与取得少时相同。
  const ranked: number[] = [];
  const outranks = (a: number, b: number) => scores[a] > scores[b] || (scores[a] === scores[b] && a < b);
  const { signatures, diseases } = index;
  for (const docId of hits) {
    if (chiefGrams.size) {
      scores[docId] *= 1 + shared[docId] / Math.max(chiefGrams.size, index.chiefLengths[docId], 1);
    }
    if (diseaseNames.length) {
      const named = diseases[docId];
      const dxT = EXEMPLARS[docId].dxT;
      if (diseaseNames.some((name) => named.includes(name) || (dxT && name.includes(dxT)))) scores[docId] *= 1.25;
    }
    if (ranked.length === limit && !outranks(docId, ranked[ranked.length - 1])) continue;
    const duplicate = ranked.findIndex(id => signatures[id] === signatures[docId]);
    if (duplicate >= 0) {
      if (!outranks(docId, ranked[duplicate])) continue;
      ranked.splice(duplicate, 1);
    }
    let position = ranked.length;
    while (position > 0 && outranks(docId, ranked[position - 1])) position--;
    ranked.splice(position, 0, docId);
    if (ranked.length > limit) ranked.pop();
  }
  return ranked.map((id, position) => ({
    ...EXEMPLARS[id], label: `MC-${position + 1}`, score: Number(scores[id].toFixed(2)),
  }));
}

function renderCaseLine(item: SimilarModernCase, withHerbs: boolean): string {
  const disease = [item.dxT, item.dxW].filter(Boolean).join("／");
  return [
    `[${item.label}] 病名：${disease || "未记"}`,
    `主诉与四诊：${item.cc}${item.ex ? `；${item.ex}` : ""}`,
    `病机：${item.pa}`,
    item.tp ? `治法：${item.tp}` : "",
    item.fm.length > 0 ? `方：${item.fm.join("合")}` : "方：自拟",
    withHerbs ? `药味：${item.hb.join("、")}` : "",
  ].filter(Boolean).join("｜");
}

export function buildSimilarModernCaseContext(caseState: CaseState, stage: "diagnose" | "prescribe"): { context: string; cases: SimilarModernCase[] } {
  return renderSimilarModernCases(retrieveSimilarModernCases(caseState, stage), stage);
}

/**
 * 路由用的入口（第一一六轮，点名 similar_case_relevance，缺省 off 时与上面逐字相同）。返回一个取结果的函数：
 * on 档调用时就开始（与其他写前小任务并行，不另占时间），多取几例由决策模型逐例判能不能参考，取前三，够不上最低分的不给；有一题没答就用检索前三；
 * off、shadow 在取结果时才检索，与原来同一时刻。
 */
export function startSimilarModernCases(caseState: CaseState, stage: "diagnose" | "prescribe", signal?: AbortSignal): () => Promise<{ context: string; cases: SimilarModernCase[] }> {
  const role = decisionRole("similar_case_relevance");
  if (role === "off") return async () => buildSimilarModernCaseContext(caseState, stage);
  const run = async () => {
    const pool = retrieveSimilarModernCases(caseState, stage, SIMILAR_CASE_POOL);
    // 只给病历事实：开方阶段的检索词带着已签名的病机、治法，不放进这道题。
    const facts = caseFactsOf(caseState);
    if (role === "shadow") shadowSimilarCases(facts, pool, SIMILAR_CASE_LIMIT, stage);
    const selected = role === "on" ? await selectSimilarCases(facts, pool, SIMILAR_CASE_LIMIT, stage, signal) : undefined;
    const cases = (selected ?? pool.slice(0, SIMILAR_CASE_LIMIT)).map((item, position) => ({ ...item, label: `MC-${position + 1}` }));
    return renderSimilarModernCases(cases, stage);
  };
  if (role === "shadow") return run;
  // 检索是同步计算：让出一次，先让调用方把并行的模型请求发出去。
  const started = new Promise<void>((resolve) => setImmediate(resolve)).then(run).catch(() => buildSimilarModernCaseContext(caseState, stage));
  return () => started;
}

/**
 * 上一阶段的预取（第一一七轮；similar_case_relevance=on 才做事）：追问阶段按辨证将用的病历、辨证交付时按开方将用的病历，把逐例判断先问一遍。
 * 答案进模型调用记忆，下一阶段同一份材料直接回放。此前这一步只在本阶段开头才发：别的写前小任务都已被预取、几毫秒就返回时，
 * 写提示词前要单等它这一次往返（第一一六轮记的「辨证前多 0.3 秒」）。记忆关着时只是白问一遍，不影响结果。
 */
export function prefetchSimilarModernCaseDecisions(caseState: CaseState, stage: "diagnose" | "prescribe"): void {
  if (decisionRole("similar_case_relevance") !== "on") return;
  void startSimilarModernCases(caseState, stage)().catch(() => undefined);
}

function renderSimilarModernCases(cases: SimilarModernCase[], stage: "diagnose" | "prescribe"): { context: string; cases: SimilarModernCase[] } {
  if (cases.length === 0) return { context: "", cases };
  const header = "【相似现代医案参考（现代名医验案，按本例病历检索；只作辨证与组方思路参考，不是金标准，也不是处方依据）】";
  if (stage === "diagnose") {
    return {
      cases,
      context: [
        header,
        ...cases.map((item) => renderCaseLine(item, false)),
        "使用纪律：先按本例病历独立辨证，再对照上列医案检验自己的主证与兼证是否遗漏关键病机；只有本例病历里能逐字找到对应阳性事实时才可借鉴其辨证思路，病机不符的不得套用。",
      ].join("\n"),
    };
  }
  const mode = similarCaseUseMode();
  const rule = mode === "guided"
    ? "使用纪律：可参考上列医案的选方与随证加减思路；只采用与本例已锁定证候、治法相符且本例病历有对应事实的药味，不得照搬剂量。"
    : mode === "mandatory"
      ? "使用纪律（必须执行）：必须从上列医案中至少采纳一例的选方或随证加减思路，并在输出 JSON 顶层增加 referenceCaseUse 字段写明采纳的编号，形如 {\"adoptedCaseIds\":[\"MC-1\"]}；所采药味仍须与本例已锁定证候、治法相符，不得照搬剂量。"
      : "使用纪律：逐例判断上列医案与本例是否对证。对证的，可借鉴其选方或随证加减药味（仍须符合本例已锁定证候与治法，不得照搬剂量）；不对证的不要采用。无论是否采用，都必须在输出 JSON 顶层增加 referenceCaseUse 字段交代：adoptedCaseIds 列出实际借鉴的编号（都不适用则为 []），形如 {\"adoptedCaseIds\":[]}。";
  return { cases, context: [header, ...cases.map((item) => renderCaseLine(item, true)), rule].join("\n") };
}
