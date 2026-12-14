import "server-only";

import source from "../data/redflag-discriminators.source.json";
import { quoteHasCurrentOccurrence } from "./clinical-facts";
import { clauseLocalMentionPolarityAt, currentMedicationQuoteName } from "./diagnosis-safety";
import { observeModelTask } from "./cdss-model-task-telemetry";
import { DISCRIMINATOR_WEAK_ANCHORS, discriminatorTextConceptsForPatient, isFatigueFramed, type DiscriminatorPatient, type DiscriminatorScreen } from "./redflag-discriminators";
import { memoizedSmallTask, smallTaskMemoKey } from "./small-task-memo.server";
import { alignQuoteToSource } from "./source-quote-alignment";
import { allergenScreenConcepts } from "./allergen-profile";
import { createTextModelClient, getControlledTerminologyModelConfig, textModelConfigForModel, textModelRequestTuning, type TextModelConfig } from "./text-model";

/**
 * 指南红旗判别项的读病历小任务（2026-10-26 第二十一轮；判别项表与闸门处置见 redflag-discriminators.ts）。
 *
 * 只做一件事：给出这一年龄段要判的判别项（每项带中文定义与「不算」的写法），模型逐项判病历里有没有，有的给逐字引文。
 * 两家模型同时发（deepseek-flash 与 qwen3.8-flash，不同厂商），有一家答了就算完成，阳性取并集——一家超时或漏读，另一家补上；
 * 两家都失败才是 unavailable，闸门据此给医生列当面核对清单。引文要能对回病历原文，而且是患者本人此刻的肯定提及，否则丢弃。
 * 结果只会让闸门多报红旗或多一项当天评估，从不撤销任何已有判断。开关 CDSS_REDFLAG_DISCRIMINATOR_SCREEN=false。
 */
const SCREEN_TIMEOUT_MS = (() => {
  const value = Number(process.env.REDFLAG_DISCRIMINATOR_SCREEN_TIMEOUT_MS || 9_000);
  return Number.isFinite(value) && value >= 2_000 && value <= 20_000 ? Math.round(value) : 9_000;
})();
const SECOND_MODEL = (process.env.REDFLAG_DISCRIMINATOR_SECOND_MODEL || "qwen3.8-flash").trim();

export function redflagDiscriminatorScreenEnabled(): boolean {
  return process.env.CDSS_REDFLAG_DISCRIMINATOR_SCREEN !== "false";
}

type ConceptDefinition = { conceptId: string; labelZh: string; definitionZh: string; notCountZh?: string };
const DEFINITIONS = (() => {
  const map = new Map<string, ConceptDefinition>();
  for (const item of [...source.contextConcepts, ...source.observationConcepts]) map.set(item.conceptId, item);
  for (const row of (source as { discriminators: Array<ConceptDefinition & { kind: string }> }).discriminators) {
    if (row.kind !== "text" || map.has(row.conceptId)) continue;
    map.set(row.conceptId, { conceptId: row.conceptId, labelZh: row.labelZh, definitionZh: row.definitionZh, notCountZh: row.notCountZh });
  }
  return map;
})();

type QuoteAnchorSource = { byConcept?: Record<string, string[]>; normalStatementWords?: string[]; minDurationDays?: Record<string, number> };
const QUOTE_ANCHOR_SOURCE = ((source as { quoteAnchors?: QuoteAnchorSource }).quoteAnchors || {}) as QuoteAnchorSource;
const QUOTE_ANCHORS = new Map(Object.entries(QUOTE_ANCHOR_SOURCE.byConcept || {}));
const NORMAL_STATEMENT_WORDS = QUOTE_ANCHOR_SOURCE.normalStatementWords || [];
const MIN_DURATION_DAYS = new Map(Object.entries(QUOTE_ANCHOR_SOURCE.minDurationDays || {}));

/** 引文里写的病程天数（「发热4d余」「热程1周」「反复发热6天」）；写不出数字时 undefined。纯函数，供测试。 */
export function quotedDurationDays(quote: string): number | undefined {
  const text = quote.normalize("NFKC");
  const numerals: Record<string, number> = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
  const match = text.match(/(\d+(?:\.\d+)?|[一二两三四五六七八九十]+)\s*(?:个)?\s*(天|日|d|周|星期|月)/iu);
  if (!match) return undefined;
  const raw = match[1];
  const value = /^\d/u.test(raw) ? Number(raw) : raw === "十" ? 10 : raw.length === 2 && raw[0] === "十" ? 10 + (numerals[raw[1]] || 0) : raw.length === 2 && raw[1] === "十" ? (numerals[raw[0]] || 0) * 10 : numerals[raw] || NaN;
  if (!Number.isFinite(value)) return undefined;
  const unit = match[2].toLowerCase();
  return unit === "周" || unit === "星期" ? value * 7 : unit === "月" ? value * 30 : value;
}

/**
 * 引文里每一处规定字样所在的分句都写着正常、阴性一类结论（「三凹征阴性」「前囟平软」「瞳孔等大，对光反射正常」）时不采信（第七十轮）。
 * 只看字样所在的分句：同一段引文里别的分句写「正常」不影响（「面色苍白，血压正常」照旧采信）。纯函数，供测试。
 */
export function anchorClausesStateNormal(span: string, anchors: readonly string[], normalWords: readonly string[] = NORMAL_STATEMENT_WORDS): boolean {
  if (!normalWords.length) return false;
  const clauses = span.split(/[，,。；;：:]/u);
  const anchored = clauses.filter((clause) => anchors.some((anchor) => clause.includes(anchor)));
  return anchored.length > 0 && anchored.every((clause) => normalWords.some((word) => clause.includes(word)));
}
// 弱字样与疲乏写法读精简表（与闸门兜底提示同一份，redflag-discriminators.ts）。
const WEAK_ANCHORS = DISCRIMINATOR_WEAK_ANCHORS;
/** 引文里写的体温读数（℃）；没有返回 undefined。 */
function quotedTemperature(quote: string): number | undefined {
  const match = quote.normalize("NFKC").match(/(\d{2}(?:\.\d)?)\s*(?:℃|°C|度)/u);
  return match ? Number(match[1]) : undefined;
}
const NEGATION_INTRINSIC = new Set((source as { negationIntrinsicConcepts?: { conceptIds?: string[] } }).negationIntrinsicConcepts?.conceptIds || []);

// 仅供 G7 隔离试验显式传入。正常调用始终发送完整清单。
type ChecklistMode = "full" | "anchored";

export function buildRedflagDiscriminatorRequest(recordText: string, patient: DiscriminatorPatient, mode: ChecklistMode = "full"): {
  messages: Array<{ role: "system" | "user"; content: string }>;
  concepts: string[];
} | undefined {
  if (!recordText.trim()) return undefined;
  // 同一次读病历顺带读过敏（患者约束档案，第二十一轮）：每类一个「对X过敏」概念，不另开一次模型调用。
  const allergyConcepts = allergenScreenConcepts();
  const concepts = [...discriminatorTextConceptsForPatient(patient).filter((id) => DEFINITIONS.has(id)), ...allergyConcepts.map((item) => item.id)];
  const items = [
    ...concepts.filter((id) => {
      if (!DEFINITIONS.has(id)) return false;
      if (mode !== "anchored") return true;
      // alignQuoteToSource 的四条路径都返回 recordText 的连续原文。若整篇都找不到
      // 引文必需字样，下游按 aligned.span 逐字核对时必定丢弃该项。不得预判极性或时序。
      const anchors = QUOTE_ANCHORS.get(id);
      return !anchors?.length || anchors.some((anchor) => recordText.includes(anchor));
    }).map((id) => {
      const item = DEFINITIONS.get(id)!;
      return { id, 名称: item.labelZh, 算: item.definitionZh, ...(item.notCountZh ? { 不算: item.notCountZh } : {}) };
    }),
    ...allergyConcepts.map((item) => ({ id: item.id, 名称: item.labelZh, 算: item.definitionZh, 不算: item.notCountZh })),
  ];
  const messages = [
    {
      role: "system" as const,
      content: [
        "你是门诊病历的判别项核对器，只判断清单里每一项在病历里有没有，不做诊断、不给建议。",
        "规则：",
        "1. 只看患者本人、本次病程中此刻存在的情况；被否认的（无、否认、未见）、既往已好的、只是问过还没回答的（是否…、有无…、尚未询问）、别人的情况，都不算有。家属、家长或陪诊者转述的患者情况（家属诉患者…、家长说孩子…）算患者本人的。",
        "2. 舌象、脉象是中医四诊记录：舌有瘀斑、舌边瘀点、舌质紫暗不算皮肤的瘀斑瘀点或发绀。",
        "3. 「算」「不算」按清单里写的定义判；病历没写到或写得不足以判断的，不要列出。",
        "4. 列出的每一项都给 quote：从病历里逐字复制最短的一段连续原文，能单独说明这一项。",
        "5. observe- 项另给 basisQuote，逐字引用支持非急性解释的用药、查体或检查依据，与异常表现分别引用。缺少独立依据不列。",
        "只输出 JSON：{\"present\":[{\"id\":\"清单里的 id\",\"quote\":\"病历原文\"}]}；一项都没有时 present 为空数组。不要解释。",
      ].join("\n"),
    },
    {
      role: "user" as const,
      content: JSON.stringify({
        patient: { ageMonths: patient.ageMonths ?? null, pregnant: Boolean(patient.pregnant) },
        record: recordText,
        checklist: items,
      }),
    },
  ];
  return { messages, concepts };
}

/** 解析并落地：id 必须在清单里；引文对回病历原文、是患者本人此刻的肯定提及。 */
export function parseRedflagDiscriminatorScreen(content: unknown, concepts: readonly string[], recordText: string): Array<{ conceptId: string; quote: string }> | undefined {
  if (typeof content !== "string" || !content.trim()) return undefined;
  let parsed: unknown;
  try { parsed = JSON.parse(content); } catch { return undefined; }
  const list = parsed && typeof parsed === "object" ? (parsed as { present?: unknown }).present : undefined;
  if (!Array.isArray(list)) return undefined;
  const allowed = new Set(concepts);
  const out: Array<{ conceptId: string; quote: string }> = [];
  for (const raw of list.slice(0, 30)) {
    const item = raw && typeof raw === "object" ? raw as { id?: unknown; quote?: unknown } : undefined;
    const conceptId = typeof item?.id === "string" ? item.id.trim() : "";
    const quote = typeof item?.quote === "string" ? item.quote.trim() : "";
    if (!allowed.has(conceptId) || quote.length < 2 || quote.length > 120) continue;
    // 语境判在引文终点（中文短语的中心词在尾部：「家属诉患者此刻仍在抽搐」判「抽搐」，不判「家属」），只看所在分句。
    // 「无尿」「叫不醒」「对呼唤无反应」这类本身就是「没有」的发现，否认词是发现的一部分：源表 negationIntrinsicConcepts 里的只排除未问及与他人。
    const absenceFinding = NEGATION_INTRINSIC.has(conceptId);
    const aligned = alignQuoteToSource(quote, recordText);
    if (!aligned) continue;
    if (conceptId.startsWith("medication-") && !currentMedicationQuoteName(recordText, aligned.span, conceptId)) continue;
    // 界限能落在字面上的判别项（源表 quoteAnchors）：引文须出现规定字样之一。
    const anchors = QUOTE_ANCHORS.get(conceptId);
    if (anchors && !anchors.some((anchor) => aligned.span.includes(anchor))) continue;
    if (anchors && anchorClausesStateNormal(aligned.span, anchors)) continue;
    // 以病程天数为界的判别项（发热持续 5 天及以上）：引文写出的天数不到界限的不采信（「发热4d余」）。
    const minDays = MIN_DURATION_DAYS.get(conceptId);
    if (minDays !== undefined) {
      const days = quotedDurationDays(aligned.span);
      if (days === undefined || days < minDays) continue;
    }
    // 只靠弱字样（嗜睡）成立、而引文是疲乏写法（神疲嗜睡）时不采信；体温读数正常的「发热」引文不采信（源表 quoteAnchors 说明，第三十七轮）。
    const weak = WEAK_ANCHORS.get(conceptId) || [];
    if (anchors && weak.length > 0 && !anchors.some((anchor) => !weak.includes(anchor) && aligned.span.includes(anchor)) &&
      isFatigueFramed(aligned.span)) continue;
    if (conceptId === "ctx-fever") {
      const temperature = quotedTemperature(aligned.span);
      if (temperature !== undefined && temperature < 37.3) continue;
    }
    const polarity = clauseLocalMentionPolarityAt(recordText, Math.max(aligned.start, aligned.end - 1));
    if (polarity === "excluded" || (polarity === "negated" && !absenceFinding)) continue;
    if (!absenceFinding && !quoteHasCurrentOccurrence(recordText, aligned.span)) continue;
    if (out.some((existing) => existing.conceptId === conceptId)) continue;
    if (conceptId.startsWith("observe-")) {
      const basis = (raw as { basisQuote?: unknown }).basisQuote;
      if (typeof basis !== "string" || basis.length < 2 || basis.length > 120 || quote.includes(basis) || basis.includes(quote)) continue;
      const supported = alignQuoteToSource(basis, recordText);
      if (!supported || clauseLocalMentionPolarityAt(recordText, supported.end - 1) === "excluded") continue;
      out.push({ conceptId: conceptId + "-basis", quote: supported.span });
    }
    out.push({ conceptId, quote: aligned.span });
  }
  return out;
}

async function screenWithModel(
  config: TextModelConfig,
  request: NonNullable<ReturnType<typeof buildRedflagDiscriminatorRequest>>,
  recordText: string,
  signal?: AbortSignal,
): Promise<Array<{ conceptId: string; quote: string }> | undefined> {
  if (!config.configured) return undefined;
  return memoizedSmallTask<Array<{ conceptId: string; quote: string }> | undefined>(
    "redflag_discriminator_screen",
    smallTaskMemoKey([config.model, request.messages]),
    async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), SCREEN_TIMEOUT_MS);
      const abort = () => controller.abort();
      signal?.addEventListener("abort", abort, { once: true });
      try {
        const response = await observeModelTask({ task: "redflag_discriminator_screen", stage: "shared", model: config.model }, () =>
          createTextModelClient(config).chat.completions.create({
            model: config.model,
            temperature: 0,
            max_tokens: 400,
            stream: false,
            response_format: { type: "json_object" },
            ...textModelRequestTuning(config.model, { reasoningEffort: "low", thinkingEnabled: false }),
            messages: request.messages,
          }, { signal: controller.signal }));
        const value = parseRedflagDiscriminatorScreen(response.choices[0]?.message?.content, request.concepts, recordText);
        return { value, cacheable: value !== undefined };
      } catch {
        return { value: undefined, cacheable: false };
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
      }
    },
    undefined,
  );
}

/** 两家同发、取并集。recordText 用事实层同一份投影（已脱敏）。 */
export async function runRedflagDiscriminatorScreen(
  recordText: string,
  patient: DiscriminatorPatient,
  signal?: AbortSignal,
  mode: ChecklistMode = "full",
): Promise<DiscriminatorScreen | undefined> {
  if (!redflagDiscriminatorScreenEnabled()) return undefined;
  const request = buildRedflagDiscriminatorRequest(recordText, patient, mode);
  if (!request) return undefined;
  const configs = [getControlledTerminologyModelConfig(), textModelConfigForModel(SECOND_MODEL)]
    .filter((config, index, all) => config.configured && all.findIndex((other) => other.model === config.model) === index);
  if (configs.length === 0) return { status: "unavailable", present: [] };
  const results = await Promise.all(configs.map((config) => screenWithModel(config, request, recordText, signal)));
  const answered = results.filter((value): value is Array<{ conceptId: string; quote: string }> => value !== undefined);
  if (answered.length === 0) return { status: "unavailable", present: [], models: configs.map((config) => config.model) };
  const present: Array<{ conceptId: string; quote: string }> = [];
  for (const item of answered.flat()) {
    if (!present.some((existing) => existing.conceptId === item.conceptId)) present.push(item);
  }
  console.info("[tcm-cdss:telemetry] redflag_discriminator_screen", {
    models: configs.map((config) => config.model),
    answered: answered.length,
    present: present.map((item) => item.conceptId),
  });
  return { status: "checked", present, models: configs.map((config) => config.model) };
}
