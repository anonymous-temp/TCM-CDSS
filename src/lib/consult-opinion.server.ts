import "server-only";

import type { CaseState } from "./diagnosis-types";
import { buildM03KnowledgeSections, m03PatientSections } from "./diagnosis-prompts";
import { memoizedSmallTask, smallTaskMemoKey } from "./small-task-memo.server";
import { createTextModelClient, getControlledTerminologyModelConfig, textModelRequestTuning } from "./text-model";
import { observeModelTask } from "./cdss-model-task-telemetry";
import { draftPairEnabled } from "./second-draft-prompts";

/**
 * 辨证的会诊意见（2026-12-23 第一一四轮）：同一个模型，提示词只有两千来字、开低档思考，先把「哪个病、什么证、怎么治」想清楚；
 * 写整份辨证的第二稿时把这份意见附在提示词末尾（draft-pair.server.ts）。
 *
 * 为什么要这一步：写整份辨证的提示词有两万多字、关着思考，字段的先后就是想的先后；这里把「想」和「写」分开。真实病历 163 份、
 * 盲评只看结论：这份意见对 131、可以 24、错 6；原来两稿选一的结果对 104、可以 41、错 16，逐份比 47 胜 17 负。
 * 思考压到四五百 token 就没有这个好处（36 胜 35 负），所以不限思考长度，靠提前发、和事实抽取并行来不占时间。
 *
 * 边界：只看脱敏病历与教材候选；不进安全门、不定剂量、不写进交付内容；写第二稿时逐条和病历核对后才采用。没答出来、超时都当没有。
 * 开关 CDSS_CONSULT_OPINION=on|off，缺省跟两稿选一一起只在生产开（测试按请求次数打桩）。
 */
const CONSULT_TIMEOUT_MS = 28_000;
const CONSULT_MAX_TOKENS = 8_000;
const FIELDS = ["病名", "证名", "兼证", "寒热", "虚实", "关键依据", "治法", "主药方向", "不选", "先办"] as const;

export function consultOpinionEnabled(): boolean {
  const flag = process.env.CDSS_CONSULT_OPINION?.trim().toLowerCase();
  if (flag) return flag === "on" || flag === "true";
  return process.env.NODE_ENV === "production" && draftPairEnabled("diagnose");
}

const CONSULT_SYSTEM = `你是三甲医院中医内科主任医师。先把这份病历想清楚，再给出辨病辨证的结论，供另一位医师写病历时参考。
要求：
1. 病名解释这次来看的主要问题；一个病能解释全部表现时用这个病。急性水样泻、发热这类全身病，不因为身痛就定痹证。
2. 证名只写病历有依据的病位病性。分不清寒热虚实时用中性证名（如「风邪袭表证」「气机失调证」），并说明差哪一项。
3. 病历没有任何不适（只写检查、用药、术后或要开药）时，"病名"写「无」，"证名"写「无」。
4. 出血、停经、急腹症、高热婴幼儿等要先处理的，写进"先办"。
只输出 JSON：{"病名":"","证名":"","兼证":"","寒热":"","虚实":"","关键依据":["≤4条，抄病历原话"],"治法":"四字词1–3个","主药方向":"≤20字","不选":"最像而不选的一个及差在哪，≤30字","先办":"没有就空"}`;

export function consultMessages(state: CaseState, textbookDiseasePicks: readonly string[]): Array<{ role: "system" | "user"; content: string }> {
  const { textbookCandidateContext } = buildM03KnowledgeSections(state, { textbookDiseasePicks: [...textbookDiseasePicks] });
  return [
    { role: "system", content: CONSULT_SYSTEM },
    { role: "user", content: [m03PatientSections(state, false), textbookCandidateContext].filter(Boolean).join("\n\n") },
  ];
}

/** 读意见：病名、证名都要有；其余字段照抄，过长的截断。写「无」的（病历没有不适）也返回，由调用方决定怎么用。 */
export function parseConsultOpinion(content: unknown): string | undefined {
  if (typeof content !== "string") return undefined;
  let parsed: Record<string, unknown>;
  try { parsed = JSON.parse(content) as Record<string, unknown>; } catch { return undefined; }
  if (!parsed || typeof parsed !== "object") return undefined;
  const text = (value: unknown): string | string[] => Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string").slice(0, 4).map((item) => item.trim().slice(0, 80))
    : typeof value === "string" ? value.trim().slice(0, 120) : "";
  const kept = Object.fromEntries(FIELDS.map((field) => [field, text(parsed[field])]));
  return typeof kept.病名 === "string" && kept.病名 && typeof kept.证名 === "string" && kept.证名 ? JSON.stringify(kept) : undefined;
}

/** 意见说病历没有任何不适：没有可写的证，第二稿照原来的写法。 */
export function consultFoundNoComplaint(opinion: string): boolean {
  const { 病名, 证名 } = JSON.parse(opinion) as Record<string, string>;
  return 病名 === "无" || 证名 === "无";
}

export async function consultOpinionForDiagnose(state: CaseState, textbookDiseasePicks: readonly string[], signal?: AbortSignal): Promise<string | undefined> {
  if (!consultOpinionEnabled() || signal?.aborted || !(state.chiefComplaint || "").trim()) return undefined;
  const config = getControlledTerminologyModelConfig();
  if (!config.configured) return undefined;
  const messages = consultMessages(state, textbookDiseasePicks);
  return memoizedSmallTask<string | undefined>("m03_consult_opinion", smallTaskMemoKey([config.model, messages]), async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CONSULT_TIMEOUT_MS);
    try {
      const response = await observeModelTask({ task: "m03_consult_opinion", stage: "diagnose", model: config.model }, () => createTextModelClient(config).chat.completions.create({
        model: config.model,
        max_tokens: CONSULT_MAX_TOKENS,
        stream: false,
        response_format: { type: "json_object" },
        ...textModelRequestTuning(config.model, { reasoningEffort: "low", thinkingEnabled: true }),
        messages,
      }, { signal: controller.signal }));
      const value = parseConsultOpinion(response.choices[0]?.message?.content);
      return { value, cacheable: value !== undefined };
    } catch {
      return { value: undefined, cacheable: false };
    } finally {
      clearTimeout(timer);
    }
  }, undefined, signal);
}
