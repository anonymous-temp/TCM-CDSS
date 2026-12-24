import "server-only";

import { decide, type DecisionAnswer, type DecisionQuestion } from "./decision-model.server";
import { decisionRole, shadowCompare, type DecisionRole } from "./decision-shadow.server";
import { sanitizeFreeTextForModel } from "./diagnosis-safety";

/**
 * 决策模型做「第二家复核」（第一一六轮）：提名方与提名内容不变，只换复核的那一家。三区阈值：
 * 高把握成立 → 采纳；高把握不成立 → 否掉；中间区、不适用的条目、决策模型失败超时熔断 → 仍问原来的第二家。
 * 一题一事：一道判断要两个条件时拆成两道并发的原子题，成立取较小概率、不成立取较大概率。
 * off 档不读任何东西；shadow 档只发影子、现行结论照用；on 档记遥测 decision_role（点名与采用与否，不带病历文字）。
 */
export type DecisionStage = "diagnose" | "prescribe";
export type DecisionAsk = { state: Record<string, string>; question: DecisionQuestion };
export type DecisionThresholds = { confirmMin: number; rejectMin: number };
export const SECOND_CHECK_THRESHOLDS: DecisionThresholds = { confirmMin: 0.85, rejectMin: 0.85 };

export type SecondCheckSpec = {
  point: string;
  stage: DecisionStage;
  /** 原子题；返回空数组表示这一条不给决策模型（数值、人群等），走现行做法。 */
  asks: () => readonly DecisionAsk[];
  confirm: readonly string[];
  reject: readonly string[];
  thresholds?: DecisionThresholds;
  role?: DecisionRole;
};

export type SecondCheckHooks = {
  /** on 档：决策模型给得出结论时返回 true/false；给不出返回 undefined（调用方照旧问原来的第二家）。 */
  decide?: (signal?: AbortSignal) => Promise<boolean | undefined>;
  /** shadow 档：原来的第二家结论出来后调用，同一份材料只发不等地另问决策模型。 */
  observe?: (current: boolean | undefined) => void;
};

/** 材料里的文字一律过脱敏。 */
export function sanitizedState(state: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(state).map(([key, value]) => [key, sanitizeFreeTextForModel(value)]));
}

const mass = (answer: DecisionAnswer, keys: readonly string[]) => keys.reduce((sum, key) => sum + (answer[key] || 0), 0);

/** 三区判定；多道原子题：成立取较小、不成立取较大。任一题没答就是没把握。 */
export function decisionVerdict(
  answers: ReadonlyArray<DecisionAnswer | undefined>, confirm: readonly string[], reject: readonly string[], thresholds: DecisionThresholds,
): boolean | undefined {
  if (!answers.length || answers.some((answer) => !answer)) return undefined;
  const answered = answers as DecisionAnswer[];
  if (Math.max(...answered.map((answer) => mass(answer, reject))) >= thresholds.rejectMin) return false;
  if (Math.min(...answered.map((answer) => mass(answer, confirm))) >= thresholds.confirmMin) return true;
  return undefined;
}

export function logDecisionRole(point: string, adopted: boolean, detail: Record<string, string | number | boolean> = {}): void {
  console.info("[tcm-cdss:telemetry] decision_role", JSON.stringify({ point, adopted, ...detail }));
}

function safeAsks(spec: SecondCheckSpec): readonly DecisionAsk[] {
  try {
    return spec.asks().map((ask) => ({ question: ask.question, state: sanitizedState(ask.state) }));
  } catch {
    return [];
  }
}

export function secondCheckHooks(spec: SecondCheckSpec): SecondCheckHooks {
  const role = spec.role ?? decisionRole(spec.point);
  if (role === "off") return {};
  if (role === "shadow") {
    return {
      observe: (current) => {
        if (current === undefined) return;
        safeAsks(spec).forEach((ask, index) => shadowCompare(index === 0 ? spec.point : `${spec.point}_q${index + 1}`, spec.stage,
          () => ask.question, () => [{ state: ask.state, current: current ? spec.confirm[0] : spec.reject[0] }]));
      },
    };
  }
  return {
    decide: async (signal) => {
      const asks = safeAsks(spec);
      if (!asks.length) { logDecisionRole(spec.point, false, { reason: "not_eligible" }); return undefined; }
      const answers = await Promise.all(asks.map((ask) => decide(spec.point, spec.stage, ask.state, ask.question, signal).catch(() => undefined)));
      const verdict = decisionVerdict(answers, spec.confirm, spec.reject, spec.thresholds ?? SECOND_CHECK_THRESHOLDS);
      logDecisionRole(spec.point, verdict !== undefined, verdict === undefined
        ? { reason: answers.some((answer) => !answer) ? "unavailable" : "unsure" } : { verdict });
      return verdict;
    },
  };
}
