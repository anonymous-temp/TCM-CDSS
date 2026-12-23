import "server-only";

import { chooseDraft, type DraftChoice, type DraftStage } from "./draft-pair-selection.server";
import { memoizedScopeText } from "./model-call-memo.server";
import { withinAttention, type StageAttention } from "./stage-attention";

/**
 * 两稿并行、写到一半就开始选（第一一四轮，2026-12-22）。
 *
 * 医生不多等：病名证名、药味表都写在输出的前半段，两稿的这一段一写完就拿去比，比完时后半段（治法、加减、调护）差不多也写完了。
 * 提前发的小任务（补写鉴别、加减专写、方义核对、随访预热）照旧在第一稿写完主体时就发；选中第二稿时再为第二稿发一次。
 *
 * 第一稿始终是底线：第二稿没写成、比不出来、等超时，都照用第一稿。第一稿断流或不合 Schema 而第二稿已经在写时用第二稿，省一次重生成。
 * 辨证有会诊意见时（consult-opinion.server.ts，2026-12-23），第二稿照意见写，写出来结论不同就用第二稿，不再选；意见没赶上才照旧先写要点、再选。
 * 只有一类分歧照旧要选：两稿在同一个病下各定了一个教材证型（draft-pair-selection contestedTextbookRows）；
 * 红旗病例里第一稿写了脱证、闭证而第二稿没有的，用第一稿（keepFirst）。
 * 没有人在等的预先计算（stage-attention.ts）肯多等意见；有人在等时，第一稿起笔后最多再等 OPINION_WAIT_MS。
 *
 * 用了哪一稿（包括等超时用了第一稿）按两稿内容记住：回放、强制重新生成、换构建重算时照首次的结果，不因为这次答得快就换一稿。
 */
const CHOICE_WAIT_MS = 2_500;
/** 第一稿写完以后一共最多再等这么久：选稿，加上等选中的第二稿写完。 */
const TOTAL_WAIT_MS = 4_000;
/** 第一稿不能用时：第二稿这么久还没出字就不等，交给原来的重生成；已经在写就等它写完（重生成要 7～24 秒），最多等 RESCUE_WAIT_MS。 */
const SECOND_SIGN_MS = 1_500;
const RESCUE_WAIT_MS = 8_000;
/** 会诊意见还没回来：第一稿起笔后，有人在等时最多再等这么久；没人在等时等到 OPINION_QUIET_WAIT_MS。 */
const OPINION_WAIT_MS = 2_000;
const OPINION_QUIET_WAIT_MS = 14_000;
/** 照意见写的第二稿起笔可能晚于第一稿：第一稿写完以后，有人在等、没人在等时各最多再等这么久。 */
const OPINION_DRAFT_WAIT_MS = 6_000;
const OPINION_DRAFT_QUIET_WAIT_MS = 20_000;
/** 正常不用等满；只有回放（第一稿来自记忆、第二稿现写）时要放长，CDSS_DRAFT_PAIR_WAIT_MS 只供离线量测用。 */
const patience = (ms: number) => Math.max(ms, Number(process.env.CDSS_DRAFT_PAIR_WAIT_MS) || 0);
/** 晚起笔的第二稿最多等这么久：第一稿迟迟不出字时照发。 */
const START_AT_LATEST_MS = 1_500;

type Part = Record<string, unknown>;
type Side = "first" | "second";

export type DraftPair = {
  /** 流里每来一截就交一次；只看写完的部分。 */
  observe: (partial: string) => void;
  /** 第一稿写完以后问用哪一稿：返回第二稿全文，或 undefined（用第一稿）。secondUsable 查第二稿的结构，不合格照用第一稿。 */
  settle: (firstUsable: boolean, secondUsable?: (content: string) => boolean) => Promise<string | undefined>;
  /** 本次生成提前结束（异常、断开）：停掉没写完的第二稿与没答完的选稿。收口以后再调没有影响。 */
  abandon: () => void;
};

async function within<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([promise, new Promise<undefined>((resolve) => { timer = setTimeout(() => resolve(undefined), ms); })]);
  } finally {
    clearTimeout(timer);
  }
}

export function startDraftPair(input: {
  stage: DraftStage;
  recordText: string;
  signal: AbortSignal;
  /** 从半截输出里取出已经写完的主体（病机与结论、药味表）；没写完返回 undefined。 */
  body: (partial: string) => Part | undefined;
  /** 同上，取提前发小任务用的那几个字段。 */
  rows?: (partial: string) => Part | undefined;
  render: (body: Part) => string;
  /** 两稿结论相同（病名、证名都一样）就不比，用第一稿。 */
  same?: (first: Part, second: Part) => boolean;
  /** 第二稿丢了第一稿里不能丢的结论（红旗病例的脱证、闭证）：不比，用第一稿。 */
  keepFirst?: (first: Part, second: Part) => boolean;
  /** 照意见写的第二稿与第一稿的这类分歧不直接用意见，交给比较环节：返回附给两稿的各一行对照和一句说明；不是这一类返回 undefined。 */
  contested?: (first: Part, second: Part) => { lines: readonly [string, string]; note: string } | undefined;
  /** opinion：会诊意见（给了就照意见写第二稿）；没有就用原来的第二稿提示词。 */
  write: (onPartial: (partial: string) => void, signal: AbortSignal, opinion?: string) => Promise<string | undefined>;
  /** 会诊意见：答出来的意见，或 undefined（没答出来、不适用）。key 标识这份病历的第一稿提示词：上次有没有用上意见按它记住。 */
  opinion?: { answer: Promise<string | undefined>; key: string };
  attention?: StageAttention;
  /**
   * 第二稿等第一稿写出一截再发。两稿的提示词只差结尾几句时用：第一份请求发出约 0.6 秒后，共有的那一长段已进上游的前缀缓存，
   * 第二稿的输入按缓存价计（约原价的 1/50）；同时发则两份都按原价（2026-12-22 实测：同时发 0/3 命中，晚半秒 4/4 命中 98%）。
   */
  afterFirst?: boolean;
  /** 一稿写完主体、写完小任务所需字段时回调：第一稿写完就回调（与只写一稿时同一时刻），选中第二稿时再为第二稿回调一次。 */
  onBody?: (body: Part) => void;
  onRows?: (rows: Part) => void;
  choose?: typeof chooseDraft;
}): DraftPair {
  const startedAt = Date.now();
  const bodies: Partial<Record<Side, Part>> = {};
  const rows: Partial<Record<Side, Part>> = {};
  const reported = { first: { body: false, rows: false }, second: { body: false, rows: false } };
  let chosen: Side | undefined;
  const report = (side: Side) => {
    if (side === "second" ? chosen !== "second" : chosen === "second") return;
    const body = bodies[side], ready = rows[side], done = reported[side];
    if (body && !done.body) { done.body = true; try { input.onBody?.(body); } catch { /* 预热是纯增益 */ } }
    if (ready && !done.rows) { done.rows = true; try { input.onRows?.(ready); } catch { /* 预热是纯增益 */ } }
  };
  const give = {} as Record<Side, (body: Part | undefined) => void>;
  const closed = (side: Side) => new Promise<Part | undefined>((resolve) => { give[side] = resolve; });
  const firstBody = closed("first");
  const secondBody = closed("second");
  const look = (side: Side, partial: string) => {
    if (!bodies[side]) {
      const body = input.body(partial);
      if (body) { bodies[side] = body; give[side](body); }
    }
    if (bodies[side] && !rows[side] && input.rows) {
      const ready = input.rows(partial);
      if (ready) rows[side] = ready;
    }
    report(side);
  };

  const halt = new AbortController();
  const stop = AbortSignal.any([input.signal, halt.signal]);
  let secondMs: number | undefined;
  let secondWriting = false;
  let moved: () => void = () => undefined;
  const moving = new Promise<void>((resolve) => { moved = resolve; });
  let begin: () => void = () => undefined;
  const begun = new Promise<void>((resolve) => { begin = resolve; });
  const latest = input.afterFirst ? setTimeout(begin, START_AT_LATEST_MS) : undefined;
  if (!input.afterFirst) begin();
  stop.addEventListener("abort", begin, { once: true });
  // 这次照不照意见写：意见赶上了就照；赶没赶上按病历内容记住，回放与强制重新生成照首次的做法。
  let opinionText: string | undefined;
  const plan: Promise<"opinion" | "plain"> = input.opinion ? begun.then(async () => {
    if (stop.aborted) return "plain" as const;
    const { answer, key } = input.opinion!;
    const decided = await memoizedScopeText("draft_pair_opinion", [input.stage, key], async () => {
      opinionText = await withinAttention(answer.catch(() => undefined), input.attention, patience(OPINION_WAIT_MS), patience(OPINION_QUIET_WAIT_MS));
      return opinionText ? "opinion" : "plain";
    });
    if (decided !== "opinion") return "plain" as const;
    opinionText ??= await withinAttention(answer.catch(() => undefined), input.attention, patience(OPINION_WAIT_MS), patience(OPINION_QUIET_WAIT_MS));
    return opinionText ? "opinion" as const : "plain" as const;
  }).catch(() => "plain" as const) : Promise.resolve("plain" as const);
  const second = Promise.all([begun, plan]).then(([, how]) => {
    clearTimeout(latest);
    return stop.aborted ? undefined : input.write((partial) => { secondWriting = true; moved(); look("second", partial); }, stop, how === "opinion" ? opinionText : undefined);
  }).catch(() => undefined).then((content) => {
    if (content && !stop.aborted) { secondMs = Date.now() - startedAt; look("second", content); }
    give.second(bodies.second);
    moved();
    return stop.aborted ? undefined : content;
  });

  let finish: (side: Side) => void = () => undefined;
  let giveUp: () => void = () => undefined;
  const finalSide = new Promise<Side>((resolve, reject) => { finish = resolve; giveUp = () => reject(new Error("draft_pair_abandoned")); });
  finalSide.catch(() => undefined);
  const choice: Promise<DraftChoice | undefined> = Promise.all([firstBody, secondBody]).then(async ([a, b]) => {
    if (!a || !b || chosen || stop.aborted) return undefined;
    if (input.same?.(a, b)) return { side: "first" as const, basis: "same" as const, flash: 0 };
    if (input.keepFirst?.(a, b)) return { side: "first" as const, basis: "critical" as const, flash: 0 };
    const byOpinion = await plan === "opinion";
    const dispute = byOpinion ? input.contested?.(a, b) : undefined;
    const texts = [a, b].map((body, index) => dispute ? `${input.render(body)}\n${dispute.lines[index]}` : input.render(body)) as [string, string];
    let answer: (picked: DraftChoice) => void = () => undefined;
    const answered = new Promise<DraftChoice>((resolve) => { answer = resolve; });
    const preferOpinion = byOpinion && !dispute;
    const remembered = memoizedScopeText("draft_pair", [input.stage, ...texts], async () => {
      const picked = preferOpinion
        ? { side: "second" as const, basis: "opinion" as const, flash: 0 }
        : await Promise.race([(input.choose || chooseDraft)(input.stage, input.recordText, texts[0], texts[1], stop, dispute?.note), finalSide.then(() => undefined)]);
      if (picked) answer(picked);
      return finalSide;
    });
    return Promise.race([answered, remembered.then((side) => ({ side: side === "second" ? "second" as const : "first" as const, basis: "remembered" as const, flash: 0 }))]);
  }).catch(() => undefined).then((picked) => {
    if (picked?.side === "second" && !chosen) { chosen = "second"; report("second"); }
    return picked;
  });

  return {
    observe: (partial) => { begin(); look("first", partial); },
    settle: async (firstUsable, secondUsable = () => true) => {
      const askedAt = Date.now();
      const left = (ms: number) => Math.max(0, patience(ms) - (Date.now() - askedAt));
      give.first(bodies.first);
      begin();
      const how = input.opinion ? await within(plan, patience(input.attention?.waiting() === false ? OPINION_QUIET_WAIT_MS : OPINION_WAIT_MS)) : "plain";
      const byOpinion = how === "opinion";
      const picked = !firstUsable ? undefined : byOpinion
        ? await withinAttention(choice, input.attention, left(OPINION_DRAFT_WAIT_MS), left(OPINION_DRAFT_QUIET_WAIT_MS))
        : await within(choice, left(CHOICE_WAIT_MS));
      if (!firstUsable) await within(moving, left(SECOND_SIGN_MS));
      let basis: string = picked?.basis || (firstUsable ? "not_ready" : "first_unusable");
      const wantSecond = firstUsable ? picked?.side === "second" : secondWriting;
      let content = !wantSecond || stop.aborted ? undefined : firstUsable && byOpinion
        ? await withinAttention(second, input.attention, left(OPINION_DRAFT_WAIT_MS), left(OPINION_DRAFT_QUIET_WAIT_MS))
        : await within(second, left(firstUsable ? TOTAL_WAIT_MS : RESCUE_WAIT_MS));
      if (wantSecond && !content) basis = "second_unfinished";
      if (content && !secondUsable(content)) { content = undefined; basis = "second_unusable"; }
      chosen = content ? "second" : "first";
      report(chosen);
      finish(chosen);
      // 之后才回来的选择不再发小任务；没写完的第二稿真停掉，不写进记忆。
      halt.abort();
      console.info("[tcm-cdss:telemetry] draft_pair", {
        stage: input.stage, used: chosen, firstUsable, basis, ...(input.opinion ? { opinion: how === "opinion", waiting: input.attention?.waiting() ?? true } : {}),
        flash: picked?.flash, decision: picked?.decision === undefined ? undefined : Math.round(picked.decision * 100) / 100,
        secondMs, waitMs: Date.now() - askedAt,
      });
      return content;
    },
    abandon: () => { chosen ??= "first"; giveUp(); halt.abort(); },
  };
}
