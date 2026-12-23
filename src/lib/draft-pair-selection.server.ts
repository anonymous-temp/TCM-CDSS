import "server-only";

import { primaryModelJsonTask } from "./cross-model-small-task.server";
import { decide, type DecisionQuestion } from "./decision-model.server";
import { sanitizeFreeTextForModel } from "./diagnosis-safety";
import { sanitizeAndParseModelJson } from "./model-json-sanitize";
import { textbookRowForSyndrome } from "./tcm-textbook-syndromes";

/**
 * 同一份病历写两稿、选一稿（第一一四轮，2026-12-22）。
 *
 * 为什么：deepseek-flash 12/14 的新快照，同一提示词、温度 0 再抽一次，163 份真实病历里证名 39 份不同、病名 14 份不同；没有锁定成方的开方，
 * 两稿盲评分得出高下的占一半以上。多写一稿、挑好的那稿，比继续往提示词里加规则管用。
 *
 * 怎么选，两个阶段不一样，都是拿两位独立评审（Fable 5.2、Gemini 4 Neon）的盲评对出来的：
 *  · 辨证：先看百炼决策模型（0.13 秒，几乎不花钱），两个次序的平均概率差有偏向就听它的，没有再问 deepseek-flash。判得出高下的 39 份里
 *    选对 36、选错 3；比只出一稿，更好 22 份、更差 0 份，有硬伤的 8→2 份（Fable 5.2）。
 *  · 开方：反过来，先问 deepseek-flash（正反两个次序各一遍，谁写在前面会影响答案），打平再看决策模型。比只出一稿，更好 17:3 与 25:9，
 *    有硬伤的 7→5 份、16→9 份。只听决策模型是 18:6 与 25:15，差一截。
 *
 * 都分不出、超时或没配置就用第一稿——第一稿就是原来的那一稿，所以这一步失败不会比原来差。
 * 只选整稿，不改、不拼两稿的内容；选出来的仍走后面全部校验、安全底线与签名。
 */
export type DraftChoice = { side: "first" | "second"; basis: "flash" | "decision" | "same" | "tie" | "unavailable" | "remembered" | "opinion" | "critical"; flash: number; decision?: number };
type Side = "甲" | "乙" | "平";

const TIMEOUT_MS = 6_000;
const MAX_RECORD_CHARS = 1_800;

type Rubric = {
  task: string;
  system: string;
  question: DecisionQuestion;
  names: readonly [string, string];
  /** 先听谁的；决策模型两个次序的平均概率差超过 margin 才算有偏向。 */
  lead: "decision" | "flash";
  margin: number;
};

const RUBRIC: Record<"diagnose" | "prescribe", Rubric> = {
  diagnose: {
    task: "m03_draft_choice",
    lead: "decision",
    margin: 0.1,
    system: `你是有经验的中医门诊主任，看同一份病历的两份辨病辨证，判断哪一份更站得住、更适合直接用。先逐项列事实，再下结论。
依次看：
1. 病名：能不能解释主诉最前面的问题；把伴随表现、旧病当成本次的病，或者一个主症没有着落，都是毛病。
2. 证名里的寒、热、虚、实、痰、湿、瘀、风，病历里各有没有表现支持；没有支持却写了是毛病，病历里明明有成组表现却没写也是毛病；病历确实分不清时，写中性或只写外感的证名比猜一个更好。
3. 依据、病位病性、病机与证名是不是一致，有没有写病历里没有的表现。
4. 选方方向和证名合不合，有没有偏性过强的方。
两份差不多就写「平」。只输出 JSON，字段按此顺序：
{"甲":{"evidence":"证名里每个性质对应的病历表现，没有就写 无","problems":["确实的问题，短语，可为空"]},"乙":{"evidence":"…","problems":[]},"better":"甲|乙|平"}`,
    question: {
      instructions: "同一份病历的两份中医辨病辨证，哪一份更站得住？先看病名能不能解释主诉最前面的问题，再看证名里的寒热虚实在病历里有没有表现支持，再看分析、治法与证名是否一致。",
      criteria: {
        甲: "甲份更站得住：病名解释了主诉，证名里的寒热虚实在病历里有表现支持，分析与证名一致",
        乙: "乙份更站得住：病名解释了主诉，证名里的寒热虚实在病历里有表现支持，分析与证名一致",
        平: "两份差不多，分不出高下",
      },
    },
    names: ["甲份", "乙份"],
  },
  prescribe: {
    task: "m04_draft_choice",
    lead: "flash",
    margin: 0.2,
    system: `你是有经验的中医门诊主任，看同一份病历的两张处方，判断哪一张更适合直接用。先逐项列事实，再下结论。
依次看：
1. 主诉里每个主症有没有药直接管（写在主方里才算）；病历里其他重要表现照顾到没有。
2. 寒热虚实对不对，有没有明显不对证或偏性过强的药（小儿、老人、孕产更严）。
3. 同一类药是不是堆了四味以上，作用是否重复，味数过多过少。
4. 方义说的药、作用与药味表是否一致。
两张差不多就写「平」。只输出 JSON，字段按此顺序：
{"甲":{"mainSymptom":"每个主症由哪味药管，没有就写 无","problems":["确实的问题，短语，可为空"]},"乙":{"mainSymptom":"…","problems":[]},"better":"甲|乙|平"}`,
    question: {
      instructions: "同一份病历的两张中药处方，哪一张更适合直接用？先看主诉里每个主症有没有药直接管，再看寒热虚实对不对证，再看同类药是否堆砌、方义与药味是否一致。",
      criteria: {
        甲: "甲方更适合直接用：主诉的主症有药直接管、寒热虚实更对证、配伍更精当",
        乙: "乙方更适合直接用：主诉的主症有药直接管、寒热虚实更对证、配伍更精当",
        平: "两张方子差不多，分不出高下",
      },
    },
    names: ["甲方", "乙方"],
  },
};

export type DraftStage = keyof typeof RUBRIC;

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

const names = (value: unknown, ...keys: string[]) => Array.isArray(value)
  ? value.map((item) => typeof item === "string" ? item : keys.map((key) => text((item as Record<string, unknown> | null)?.[key])).find(Boolean) || "").filter(Boolean).join("、")
  : "";
const part = (value: unknown) => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

/** 辨证稿写成给评审看的几行：病名证名、病位病性、两段依据、病机、选方方向、鉴别。没有证名的不算一稿。 */
export function diagnosisDraftText(half: Record<string, unknown> | undefined): string {
  const overview = part(half?.overview), pathogenesis = part(half?.pathogenesis);
  if (!text(overview.primarySyndrome)) return "";
  const nature = part(pathogenesis.natureDifferentiation), secondary = names(overview.secondarySyndromes, "syndrome", "name");
  return [
    `- 病名·证型：${text(overview.tcmDiseaseName)}·${text(overview.primarySyndrome)}${secondary ? `；兼证：${secondary}` : ""}`,
    `- 病位：${names(part(pathogenesis.locationDifferentiation).items)}；病性：${names(nature.items)}（本虚：${names(nature.rootDeficiency)}；标实：${names(nature.branchExcess)}）`,
    `- 辨病依据：${text(overview.tcmDiseaseRationale)}`,
    `- 辨证依据：${text(overview.tcmDiagnosticRationale)}`,
    `- 总体病机：${text(overview.overallPathogenesis)}`,
    `- 选方方向：${text(overview.recommendedFormulaDirection)}`,
    `- 病名鉴别：${names(overview.tcmDiseaseDifferentials, "diseaseName", "name")}；证型鉴别：${names(overview.tcmDifferentials, "syndrome", "name")}`,
  ].join("\n");
}

/**
 * 两稿在同一个病下各定了一个教材证型：返回两行教材原文，交给比较环节判，不直接用会诊意见那一稿（draft-pair.server.ts）。
 *
 * 会诊意见的好处在真实病历的另一类分歧上：第一稿套了笼统的教材证型、意见更贴病情（163 份里 16 胜 3 负）。两边都是同病教材证型的
 * 分歧那一批一份没有；后来遇到的几份都是意见更差：郁证写着「咽中异物梗阻，吞之不下、吐之不出」（只见于痰气郁结证），意见因舌脉平常定成肝气郁结证。
 */
export function contestedTextbookRows(first: Record<string, unknown> | undefined, second: Record<string, unknown> | undefined): readonly [string, string] | undefined {
  const rows = [first, second].map((half) => textbookRowForSyndrome(text(part(half?.overview).tcmDiseaseName), text(part(half?.overview).primarySyndrome)));
  const [a, b] = rows;
  if (!a || !b || a.disease !== b.disease || a.syndromeName === b.syndromeName) return undefined;
  const line = (row: typeof a) => `- 教材「${row.disease}·${row.syndromeName}」的表现：${row.manifestations}`;
  return [line(a), line(b)];
}
/** 只在上面这一类里附给比较环节的一句话。 */
export const CONTESTED_ROWS_NOTE = "两份定的是同一个病下的两个教材证型，各附教材原文。先找只写在其中一型、另一型没有的特征表现：病历写着哪一型的，就偏向哪一型；舌脉平常不能否定它。两型都有的表现不算。";

/** 处方稿写成给评审看的几行：方名、药味（量、角色、功效）、方义。没有药味的不算一稿。 */
export function prescriptionDraftText(candidate: Record<string, unknown> | undefined): string {
  const herbs = Array.isArray(candidate?.herbs) ? candidate.herbs as Array<Record<string, unknown>> : [];
  if (!candidate || herbs.length === 0) return "";
  return [
    `方名：${text(candidate.name)}`,
    `药味：${herbs.map((herb) => `${text(herb.name)}${text(herb.dose)}[${text(herb.role)}]${text(herb.function)}`).join("；")}`,
    `方义：${text(candidate.formulaAnalysis)}`,
  ].join("\n");
}

function parseBetter(content: unknown): Side | undefined {
  if (typeof content !== "string" || !content.trim()) return undefined;
  const parsed = sanitizeAndParseModelJson(content, { allowTrimExtraClosers: true });
  const better = parsed.ok ? (parsed.value as { better?: unknown })?.better : undefined;
  return better === "甲" || better === "乙" || better === "平" ? better : undefined;
}

/** 两个次序的答案合成一个分：正数偏第一稿，负数偏第二稿；一遍没答出来按平算。 */
export function flashScore(forward: Side | undefined, reversed: Side | undefined): number {
  const forFirst = (side: Side | undefined, firstIs: Side) => side === undefined || side === "平" ? 0 : side === firstIs ? 1 : -1;
  return forFirst(forward, "甲") + forFirst(reversed, "乙");
}

export async function chooseDraft(stage: DraftStage, recordText: string, first: string, second: string, signal?: AbortSignal, note?: string): Promise<DraftChoice> {
  if (!first || !second || signal?.aborted) return { side: "first", basis: "unavailable", flash: 0 };
  // 附了教材原文要逐条对照的（contestedTextbookRows），先听 deepseek-flash 的：同一份郁证三次请求，决策模型给出 +0.30 与 −0.18 两种偏向。
  const rubric: Rubric = note ? { ...RUBRIC[stage], lead: "flash" } : RUBRIC[stage];
  const record = sanitizeFreeTextForModel(recordText).slice(0, MAX_RECORD_CHARS);
  const ask = (a: string, b: string) => primaryModelJsonTask(rubric.task, stage, [
    { role: "system", content: rubric.system },
    { role: "user", content: `## 病历\n${record}\n\n【甲】\n${a}\n\n【乙】\n${b}${note ? `\n\n${note}` : ""}` },
  ], { maxTokens: 700, timeoutMs: TIMEOUT_MS }, parseBetter, signal);
  const weigh = (a: string, b: string) => decide(rubric.task, stage, { 病历: record, [rubric.names[0]]: a, [rubric.names[1]]: b, ...(note ? { 说明: note } : {}) }, rubric.question, signal);
  const flash = async () => {
    const [forward, reversed] = await Promise.all([ask(first, second), ask(second, first)]);
    return forward === undefined && reversed === undefined ? undefined : flashScore(forward, reversed);
  };
  /** 正数偏第一稿，负数偏第二稿；没有答案或没到 margin 都算没有偏向。 */
  const odds = async () => {
    const [forward, reversed] = await Promise.all([weigh(first, second), weigh(second, first)]);
    return forward && reversed ? (forward["甲"] - forward["乙"] + reversed["乙"] - reversed["甲"]) / 2 : undefined;
  };
  // 先听的那一方有偏向就定了。决策模型领头时不必同时问 deepseek-flash（多花 1.8 秒的钱）；反过来决策模型只要 0.13 秒，一起问，不多等。
  const decisionEarly = odds();
  const leading = rubric.lead === "decision" ? await decisionEarly : undefined;
  const leans = (value: number | undefined) => value !== undefined && Math.abs(value) > rubric.margin;
  if (leans(leading)) return { side: leading! > 0 ? "first" : "second", basis: "decision", flash: 0, decision: leading };
  const [score, decision] = await Promise.all([flash(), decisionEarly]);
  if (score) return { side: score > 0 ? "first" : "second", basis: "flash", flash: score, decision };
  if (rubric.lead === "flash" && leans(decision)) return { side: decision! > 0 ? "first" : "second", basis: "decision", flash: 0, decision };
  return { side: "first", basis: score === undefined && decision === undefined ? "unavailable" : "tie", flash: 0, decision };
}
