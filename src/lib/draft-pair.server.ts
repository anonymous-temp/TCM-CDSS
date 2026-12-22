import "server-only";

import { chooseDraft, type DraftChoice, type DraftStage } from "./draft-pair-selection.server";

/**
 * 两稿并行、写到一半就开始选（第一一四轮，2026-12-22）。
 *
 * 医生不多等：病名证名、药味表都写在输出的前半段，两稿的这一段一写完就拿去比，比完时后半段（治法、加减、调护）差不多也写完了。
 * 提前发的小任务（补写鉴别、加减专写、方义核对、随访预热）等选定以后只为选中的那一稿发，不两边都花。
 *
 * 第一稿始终是底线：第二稿没写成、比不出来、等超时，都照用第一稿。反过来第一稿断流或不合 Schema 时直接用第二稿，省一次重生成。
 */
const CHOICE_WAIT_MS = 2_500;
const SECOND_WAIT_MS = 3_500;
/** 两稿同时起笔，正常不用等满；只有回放（第一稿来自记忆、第二稿现写）时要放长，CDSS_DRAFT_PAIR_WAIT_MS 只供离线量测用。 */
const patience = (ms: number) => Math.max(ms, Number(process.env.CDSS_DRAFT_PAIR_WAIT_MS) || 0);
/** 晚起笔的第二稿最多等这么久：第一稿迟迟不出字时照发。 */
const START_AT_LATEST_MS = 1_500;

type Part = Record<string, unknown>;
type Side = "first" | "second";

export type DraftPair = {
  /** 流里每来一截就交一次；只看写完的部分。 */
  observe: (partial: string) => void;
  /** 第一稿写完以后问用哪一稿：返回第二稿全文，或 undefined（用第一稿）。 */
  settle: (firstUsable: boolean) => Promise<string | undefined>;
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
  write: (onPartial: (partial: string) => void, signal: AbortSignal) => Promise<string | undefined>;
  /**
   * 第二稿等第一稿写出一截再发。两稿的提示词只差结尾几句时用：第一份请求发出约 0.6 秒后，共有的那一长段已进上游的前缀缓存，
   * 第二稿的输入按缓存价计（约原价的 1/50）；同时发则两份都按原价（2026-12-22 实测：同时发 0/3 命中，晚半秒 4/4 命中 98%）。
   */
  afterFirst?: boolean;
  /** 选定的那一稿写完主体、写完小任务所需字段时各回调一次。 */
  onChosenBody?: (body: Part) => void;
  onChosenRows?: (rows: Part) => void;
  choose?: typeof chooseDraft;
}): DraftPair {
  const startedAt = Date.now();
  const bodies: Partial<Record<Side, Part>> = {};
  const rows: Partial<Record<Side, Part>> = {};
  let chosen: Side | undefined;
  let bodyReported = false;
  let rowsReported = false;
  const report = () => {
    if (!chosen) return;
    const body = bodies[chosen];
    const ready = rows[chosen];
    if (body && !bodyReported) { bodyReported = true; try { input.onChosenBody?.(body); } catch { /* 预热是纯增益 */ } }
    if (ready && !rowsReported) { rowsReported = true; try { input.onChosenRows?.(ready); } catch { /* 预热是纯增益 */ } }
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
    report();
  };
  let secondMs: number | undefined;
  const writing = new AbortController();
  const stop = AbortSignal.any([input.signal, writing.signal]);
  let begin: () => void = () => undefined;
  const begun = new Promise<void>((resolve) => { begin = resolve; });
  const latest = input.afterFirst ? setTimeout(begin, START_AT_LATEST_MS) : undefined;
  if (!input.afterFirst) begin();
  stop.addEventListener("abort", begin, { once: true });
  const second = begun.then(() => {
    clearTimeout(latest);
    return stop.aborted ? undefined : input.write((partial) => look("second", partial), stop);
  }).catch(() => undefined).then((content) => {
    if (content) look("second", content);
    give.second(bodies.second);
    secondMs = Date.now() - startedAt;
    return content;
  });
  const choice: Promise<DraftChoice | undefined> = Promise.all([firstBody, secondBody]).then(([a, b]) =>
    !a || !b ? undefined : input.same?.(a, b) ? { side: "first" as const, basis: "same" as const, flash: 0 }
      : (input.choose || chooseDraft)(input.stage, input.recordText, input.render(a), input.render(b), input.signal),
  ).catch(() => undefined).then((picked) => {
    chosen ??= picked?.side || "first";
    report();
    return picked;
  });
  return {
    observe: (partial) => { begin(); look("first", partial); },
    settle: async (firstUsable) => {
      const askedAt = Date.now();
      begin();
      give.first(bodies.first);
      const picked = firstUsable ? await within(choice, patience(CHOICE_WAIT_MS)) : undefined;
      const wantSecond = !firstUsable || picked?.side === "second";
      const content = wantSecond && !input.signal.aborted ? await within(second, patience(SECOND_WAIT_MS)) : undefined;
      // 等不到就定用第一稿：之后才回来的选择不能再去为第二稿发小任务；没写完的第二稿停掉——写完存进记忆，同一份病历下次就可能换成第二稿。
      if (!content) { chosen = "first"; report(); if (secondMs === undefined) writing.abort(); }
      console.info("[tcm-cdss:telemetry] draft_pair", {
        stage: input.stage, used: content ? "second" : "first", firstUsable, basis: picked?.basis || (firstUsable ? "not_ready" : "first_unusable"),
        flash: picked?.flash, decision: picked?.decision === undefined ? undefined : Math.round(picked.decision * 100) / 100,
        secondMs, waitMs: Date.now() - askedAt,
      });
      return content;
    },
  };
}
