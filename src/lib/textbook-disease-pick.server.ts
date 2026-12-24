import "server-only";

import type { CaseState } from "./diagnosis-types";
import { evaluateSafetyGate, sanitizeFreeTextForModel, trustedInputText } from "./diagnosis-safety";
import { trueHeartPainSignal, withTrueHeartPainFirst } from "./true-heart-pain";
import { emergencyTextbookCandidates, withEmergencyDiseasesFirst } from "./tcm-emergency-candidates";
import { REPRODUCTIVE_RECORD_KEYS } from "./followup-conversation";
import { memoizedSmallTask, parsesAsJson, smallTaskMemoKey } from "./small-task-memo.server";
import { knowledgeGapPreferredDiseases, textbookCandidatesForCase, textbookDiseaseDefinition, textbookDiseaseNamesForCase, textbookDiseaseWesternEquivalents } from "./tcm-textbook-syndromes";
import { createTextModelClient, getControlledTerminologyModelConfig, textModelRequestTuning } from "./text-model";
import { observeModelTask } from "./cdss-model-task-telemetry";
import { decisionRole } from "./decision-shadow.server";
import { caseFactsOf, DISEASE_CANDIDATES_MAX, diseasesByDecision, preferredDiseaseByDecision, shadowDiseasePick, type DiseaseCandidate } from "./decision-retrieval.server";
import { diseaseRecordContext, textbookDiseaseRefinementMatches } from "./tcm-disease-defining-findings";
import { chiefComplaintLeadProblem, leadDiseaseVerdict } from "./visit-lead-problem.server";
import { withoutTrailingCourse } from "./western-record-course";
import { historyStatedDiseasesForCase, withHistoryStatedDiseaseFirst } from "./history-stated-textbook-disease";

/**
 * 教材病名闭集选择（2026-10-13，甲方 10.12 测评整改）。
 *
 * 做什么：把病例的主诉与现病史对到规划教材里的病名（最多 3 个），供辨证提示词取这几个病的教材证型行。
 *
 * 为什么用模型：主诉的说法是开放的——「胃脘刺痛」「腰部冷痛」「不爱吃饭」「便后滴血」「排尿费力」。
 * 词表桥接（tcm-textbook-syndromes 的 COMPLAINT_DISEASE_BRIDGE）在 172 例带教材答案的合成病例上只把 79% 对到了
 * 正确的教材病名；对不上时模型看不到该病的教材证型，证名、治法、方名就由它自由书写，与教材字面不一致。
 *
 * 边界：
 *  · 只在闭集里选——输出的名字必须逐字等于清单里的教材病名，其余丢弃；
 *  · 结果只决定「把哪几个病的教材行写进提示词」，不产生诊断，不写病历，不参与任何安全判断；
 *  · 超时、未配置、输出非法都返回空数组，候选退回词表检索（与改动前一致）；
 *  · temperature 0，按实际请求内容缓存（M02 预取，M03 命中），同一份病历取到的候选相同。
 * 开关：CDSS_TEXTBOOK_DISEASE_PICK=false 关闭。
 */
const PICK_TIMEOUT_MS = (() => {
  const value = Number(process.env.TEXTBOOK_DISEASE_PICK_TIMEOUT_MS || 6_000);
  return Number.isFinite(value) && value >= 2_000 && value <= 15_000 ? Math.round(value) : 6_000;
})();
const MAX_RECORD_CHARS = 700;
const MAX_PICKS = 3;

function prioritizedNames(
  refined: readonly { section: string }[], gaps: readonly string[], picks: readonly string[],
): string[] {
  return [...new Set([...refined.map((item) => item.section), ...gaps, ...picks])].slice(0, MAX_PICKS);
}

function enabled(): boolean {
  return process.env.CDSS_TEXTBOOK_DISEASE_PICK !== "false";
}

/** 只保留清单里有的名字，去重，按模型给出的先后，最多 MAX_PICKS 个。 */
export function parseTextbookDiseasePick(content: unknown, allowed: ReadonlySet<string>): string[] {
  if (typeof content !== "string" || !content.trim()) return [];
  let parsed: unknown;
  try { parsed = JSON.parse(content); } catch { return []; }
  const list = parsed && typeof parsed === "object" ? (parsed as { diseases?: unknown }).diseases : undefined;
  if (!Array.isArray(list)) return [];
  const out: string[] = [];
  for (const item of list) {
    const name = typeof item === "string" ? item.trim() : "";
    if (name && allowed.has(name) && !out.includes(name)) out.push(name);
    if (out.length >= MAX_PICKS) break;
  }
  return out;
}

function recordText(caseState: CaseState): string {
  const present = [caseState.hisRecord?.fields?.xianbingshi, caseState.symptoms?.presentHistory]
    .find((value): value is string => typeof value === "string" && Boolean(value.trim())) || "";
  // 妇科病名要看经带胎产（「恶心呕吐」在停经 50 天的病历里是妊娠恶阻）：病历带月经史/婚育史时一并给出。
  const reproductive = Object.entries(caseState.symptoms || {})
    .filter(([key, value]) => REPRODUCTIVE_RECORD_KEYS.includes(key) && typeof value === "string" && value.trim())
    .map(([key, value]) => `${key}：${String(value).slice(0, 120)}`)
    .join("\n");
  // 体征也定病名（扁桃体肿大即喉核肿大，属乳蛾；第三十七轮甲方 11.05 病历2 的「扁桃体肿大」只写在体格检查里，选病看不到）。
  const examValue = (caseState.symptoms as Record<string, unknown> | undefined)?.["体格检查"];
  const exam = typeof examValue === "string" && examValue.trim() ? `体格检查：${examValue.trim().slice(0, 120)}` : "";
  return sanitizeFreeTextForModel(
    [`主诉：${caseState.chiefComplaint || ""}`, `现病史：${present}`.slice(0, MAX_RECORD_CHARS), exam, reproductive].filter(Boolean).join("\n"),
  );
}

/** 调用参数。运行时与离线探针共用。 */
export function textbookDiseasePickCallParams(model: string) {
  return {
    model,
    temperature: 0,
    max_tokens: 120,
    stream: false as const,
    response_format: { type: "json_object" as const },
    ...textModelRequestTuning(model, { reasoningEffort: "low", thinkingEnabled: false }),
  };
}

/**
 * 选择请求的消息与闭集清单。运行时与离线探针（~/runlogs/r1018/work/r1021/diseasepick/probe.mjs）共用这一处，避免探针测的不是线上提示词。
 *
 * 2026-10-19 第九轮量过、没有采用的提示词改法（离线探针 deepseek-flash，112 例：甲方 10 + 留出 29 + X 集 26 + M 集 48）：
 *  · 清单每项附教材定义（「病名｜定义」）+ 「按整组表现、西医病名只作旁证、教材必备表现已否认则不选」：S151 排第一的由肺炎喘嗽变咳嗽，
 *    但「上腹不适伴反酸」这类主诉被定义里的词带走（胃痞 → 吐酸，胃痞掉出前三个 2 例）；
 *  · 名字清单 + 「主诉为起点、整组表现归病、既往史/辅助检查只作旁证、多系统慢性虚损考虑虚劳」：S078 虚劳排第一，
 *    但甲方病历 3（头痛，产后）排到产后身痛之后、S032（头晕 3 月，气血亏虚）虚劳排第一；
 *  · 只加既往史/辅助检查：前三含 gold 49 → 48，第一 42 → 42，没有收益。
 * 基线（本提示词）前三含 gold 107/112、第一 96/112；剩下的未命中多是数据集自身的出院诊断写法（头晕记 中风、胸闷记 心衰），
 * 不是提示词能修的。S078、S151 这一类改在候选一侧：tcm-textbook-syndromes 的 promoteBestFitPickedDisease 与候选里的教材定义、诊断依据。
 */
export function buildTextbookDiseasePickRequest(caseState: CaseState): {
  messages: Array<{ role: "system" | "user"; content: string }>;
  allowed: ReadonlySet<string>;
} | undefined {
  if (!(caseState.chiefComplaint || "").trim()) return undefined;
  const ageYears = typeof caseState.patient?.age === "number" ? caseState.patient.age : undefined;
  const names = textbookDiseaseNamesForCase({ sex: caseState.patient?.sex, ageYears });
  if (names.length === 0) return undefined;
  const allowed = new Set(names);
  const context = diseaseRecordContext(caseState);
  const refinements = textbookDiseaseRefinementMatches(context, names);
  const westernEquivalents = textbookDiseaseWesternEquivalents(names);
  const messages = [
    {
      role: "system" as const,
      content: [
        "你是中医教材目录检索器，不负责诊断、处方或安全判断。",
        "任务：根据病例的主诉与现病史，从给定的教材病名清单里选出本次就诊最可能归入的病名。",
        "规则：",
        "1. 只能逐字复制清单里的病名，不得改写、不得给出清单外的名字。",
        "2. 以主诉（本次就诊的主要不适）为准选病名；伴随症状不单独立病。",
        `3. 最多 ${MAX_PICKS} 个，最可能的排在最前；只有一个明确归属时只给一个；清单里确实没有合适的就返回空数组。`,
        "4. 清单里的西医病名与中医病名都可以选，优先选中医病名；westernEquivalents 给出部分中医病名对应的西医病名，病历用西医说法写的表现（如扁桃体肿大）据此对到中医病名。",
        "5. 「反复感冒、容易感冒」而本次没有恶寒发热、鼻塞流涕等外感表现的，说的是体质虚弱，选虚劳，不选感冒。",
        ...(refinements.length ? ["有已印证的细分候选时，按其原病历短引文与本次就诊原因比较同部位的相近病。"] : []),
        "只输出 JSON：{\"diseases\":[\"病名\"]}，不要解释。",
      ].join("\n"),
    },
    {
      role: "user" as const,
      content: JSON.stringify({
        patient: { sex: caseState.patient?.sex || null, age: ageYears ?? null },
        record: recordText(caseState),
        // 清单里部分病名在教材里写明的西医对应病名，只作对照（病历用西医说法写的表现据此对到中医病名）；输出仍只写清单里的病名。
        textbookDiseaseNames: names, westernEquivalents,
        ...(refinements.length ? { supportedRefinements: refinements.map((item) => ({
          name: item.section, definition: item.definition, evidence: item.evidence.map(sanitizeFreeTextForModel),
        })) } : {}),
      }),
    },
  ];
  return { messages, allowed };
}

/**
 * 闭集选病，再按既往确诊病对照排序（第三十八轮）：既往史写明的西医病对到的教材病名、本次主诉正是它的主症时排在最前。
 * 选病请求本身只看主诉与现病史（只加既往史在 112 例上没有收益，见上），这一条只用教材写明的西医对应病名，不是开放判断。
 */
export async function pickTextbookDiseasesForCase(
  caseState: CaseState,
  signal?: AbortSignal,
): Promise<string[]> {
  const modelPicks = await withDecisionPreferredDiseaseFirst(await pickTextbookDiseasesOrFallback(caseState, signal), caseState, signal);
  const picks = withHistoryStatedDiseaseFirst(modelPicks, historyStatedDiseasesForCase(caseState));
  const gaps = knowledgeGapPreferredDiseases({ chiefComplaint: caseState.chiefComplaint, recordText: trustedInputText(caseState) });
  const context = diseaseRecordContext(caseState);
  const refined = textbookDiseaseRefinementMatches(context, textbookDiseaseNamesForCase({ sex: caseState.patient?.sex, ageYears: context.ageYears }));
  const retrieved = await withLeadProblemDiseaseFirst(prioritizedNames(refined, gaps, picks), caseState, signal);
  return withEmergencyDiseasesFirst(withTrueHeartPainFirst(retrieved, trueHeartPainSignal(trustedInputText(caseState), (caseState.safetyGate || evaluateSafetyGate(caseState)).redFlags || [])), emergencyTextbookCandidates(caseState));
}

/** 只按主诉最前面的问题选病。 */
export async function pickDiseasesForLeadProblem(caseState: CaseState, signal?: AbortSignal): Promise<string[]> {
  return pickTextbookDiseasesByModel({
    ...caseState, chiefComplaint: chiefComplaintLeadProblem(caseState.chiefComplaint || ""), symptoms: {}, conversation: [], tongue: "", pulse: "", pastHistory: "", hisRecord: undefined,
  }, signal);
}

/**
 * 主诉写了几个问题时，选病第一个要对着最前面那个（第一一〇轮）：辨证跟着选病第一个走，等写完再发现对着伴随问题，
 * 整半要重写一遍，多等十来秒。在这里先核一次（决策模型 0.2 秒），不对着就把对着它的病提到最前。只有一个问题的不问。
 */
async function withLeadProblemDiseaseFirst(picks: string[], caseState: CaseState, signal?: AbortSignal): Promise<string[]> {
  const chiefComplaint = (caseState.chiefComplaint || "").trim();
  const lead = chiefComplaintLeadProblem(chiefComplaint);
  if (picks.length === 0 || lead === withoutTrailingCourse(chiefComplaint.normalize("NFKC")).trim()) return picks;
  const verdict = await leadDiseaseVerdict({
    chiefComplaint, lead, disease: picks[0], picks, recordText: recordText(caseState),
    ageYears: typeof caseState.patient?.age === "number" ? caseState.patient.age : undefined,
    pickForLead: () => pickDiseasesForLeadProblem(caseState, signal),
  }, signal);
  if (!verdict?.better) return picks;
  console.info("[tcm-cdss:telemetry] textbook_pick_lead_reordered", { first: picks[0], better: verdict.better });
  return [verdict.better, ...picks.filter((name) => name !== verdict.better)].slice(0, MAX_PICKS);
}

/** 兜底与影子对照要问的病名：字面候选前几个（它们正是选病落空时会进提示词的那些），影子另加现行选中的。 */
function lexicalDiseaseCandidates(caseState: CaseState, extra: readonly string[] = []): DiseaseCandidate[] {
  const ageYears = typeof caseState.patient?.age === "number" ? caseState.patient.age : undefined;
  const lexical = textbookCandidatesForCase({
    chiefComplaint: caseState.chiefComplaint, sex: caseState.patient?.sex, ageYears, tongue: caseState.tongue, pulse: caseState.pulse,
    presentHistory: caseState.hisRecord?.fields?.xianbingshi || (typeof caseState.symptoms?.presentHistory === "string" ? caseState.symptoms.presentHistory : ""),
  }, { maxDiseases: DISEASE_CANDIDATES_MAX, maxRowsPerDisease: 1 }).map(({ disease }) => disease);
  return [...new Set([...extra, ...lexical])].map((name) => ({ name, definition: textbookDiseaseDefinition(name, ageYears) }));
}

/**
 * 决策模型兜底（第一一六轮，点名 textbook_disease_fallback，缺省 off）：只在小任务超时、出错或输出读不懂时用，
 * 小任务正常答了（包括答「清单里没有合适的」）一律照用。shadow 档只记对照。
 */
async function pickTextbookDiseasesOrFallback(caseState: CaseState, signal?: AbortSignal): Promise<string[]> {
  const { picks, answered } = await textbookDiseasePickOutcome(caseState, signal);
  const role = decisionRole("textbook_disease_fallback");
  if (role === "off" || signal?.aborted) return picks;
  if (role === "shadow" && answered && picks.length > 0) shadowDiseasePick(caseFactsOf(caseState), picks, () => lexicalDiseaseCandidates(caseState, picks));
  return role === "on" && answered === false ? diseasesByDecision(caseFactsOf(caseState), lexicalDiseaseCandidates(caseState), MAX_PICKS, signal) : picks;
}

/**
 * 小任务选完病后，决策模型高把握另选一个时把它排到最前（第一一六轮，点名 textbook_disease_prefer，判题通过后缺省 on）。
 * 候选与影子对照用的是同一份：字面候选前几个加小任务选中的。只换先后；小任务没答、没选出病时不问。
 */
async function withDecisionPreferredDiseaseFirst(picks: string[], caseState: CaseState, signal?: AbortSignal): Promise<string[]> {
  if (picks.length === 0 || signal?.aborted || decisionRole("textbook_disease_prefer") !== "on") return picks;
  const preferred = await preferredDiseaseByDecision(caseFactsOf(caseState), picks, lexicalDiseaseCandidates(caseState, picks), signal).catch(() => undefined);
  return preferred ? [preferred, ...picks.filter((name) => name !== preferred)].slice(0, MAX_PICKS) : picks;
}

async function pickTextbookDiseasesByModel(caseState: CaseState, signal?: AbortSignal): Promise<string[]> {
  return (await textbookDiseasePickOutcome(caseState, signal)).picks;
}

/** answered：true 小任务答了可用的结果；false 发了请求但没有；undefined 没有发（开关关、未配置、没有主诉、已中止）。 */
type PickOutcome = { picks: string[]; answered?: boolean };

/** 点了名却没有一个在清单里，等于没答；明确给出空名单是答了。 */
function usablePickReply(content: unknown, picks: readonly string[]): boolean {
  if (picks.length > 0) return true;
  try {
    const list = (JSON.parse(String(content)) as { diseases?: unknown } | null)?.diseases;
    return Array.isArray(list) && list.length === 0;
  } catch {
    return false;
  }
}

async function textbookDiseasePickOutcome(caseState: CaseState, signal?: AbortSignal): Promise<PickOutcome> {
  if (!enabled() || signal?.aborted) return { picks: [] };
  const config = getControlledTerminologyModelConfig();
  if (!config.configured) return { picks: [] };
  const request = buildTextbookDiseasePickRequest(caseState);
  if (!request) return { picks: [] };
  const { messages, allowed } = request;
  return memoizedSmallTask<PickOutcome>("textbook_disease_pick", smallTaskMemoKey([config.model, messages]), async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PICK_TIMEOUT_MS);
    try {
      const response = await observeModelTask({ task: "textbook_disease_pick", stage: "diagnose", model: config.model }, () => createTextModelClient(config).chat.completions.create({
        ...textbookDiseasePickCallParams(config.model),
        messages,
      }, { signal: controller.signal }));
      const content = response.choices[0]?.message?.content;
      const picks = parseTextbookDiseasePick(content, allowed);
      return { value: { picks, answered: usablePickReply(content, picks) }, cacheable: parsesAsJson(content) };
    } catch {
      return { value: { picks: [], answered: false }, cacheable: false };
    } finally {
      clearTimeout(timer);
    }
  }, { picks: [] }, signal);
}
