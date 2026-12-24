import "server-only";
import { smallTaskMemoEnabled } from "./small-task-memo.server";
import type { CaseState, ClinicalReasoningResultV2 } from "./diagnosis-types";
import { deliveryHash } from "./delivery-trusted-record.server";
import { primaryModelJsonTask } from "./cross-model-small-task.server";
import { buildFinalRationaleContext, finalRationaleMessages, type FinalRationaleContext } from "./m03-final-rationale-context.server";
import { FINAL_RATIONALE_VERSION, finalRationaleMode, finalRationaleSparseRecordsEligible, type FinalRationaleMode } from "./m03-final-rationale-policy";
import { parseRationaleOutline, type RationaleRejection } from "./m03-final-rationale-outline.server";
import { checkFinalRationaleClaims, type RationaleClaimCheck } from "./m03-final-rationale-claims.server";
import { softRationaleReason, validateRationalePair, type RationalePair, type RationaleTolerance, type RationaleVerdict } from "./m03-final-rationale-validation.server";
import { decisionRole } from "./decision-shadow.server";
import { pickNewDraft } from "./decision-draft-pick.server";
import { withRewriteLedger } from "./delivery-rewrite-ledger.server";
import { withoutNegationScopeSeparators } from "./diagnosis-safety";

export const FINAL_RATIONALE_TIMEOUT_MS = 8000;
const FINAL_RATIONALE_MAX_TOKENS = 900; // 700 时真链路约 5% 的回复被截断成非法 JSON
const SIGNING_RESERVE_MS = 250;
const MIN_START_MS = 1000;
const MIN_REVISION_MS = 4000;

type Messages = ReturnType<typeof finalRationaleMessages>;
type TransportOptions = {
  signal: AbortSignal; timeoutMs: number;
  onNetworkAttempt: () => void;
  onUsage: (usage: { promptTokens: number; completionTokens: number } | undefined) => void;
};
export type RationaleTransport = (messages: Messages, options: TransportOptions) => Promise<unknown>;
type AuthorOptions = {
  state: CaseState; scope: string; signal: AbortSignal; deadline: () => number;
  mode?: FinalRationaleMode; transport?: RationaleTransport; timeoutMs?: number; claimCheck?: RationaleClaimCheck;
  caseRef?: string; requestRef?: string; observe?: (event: RationaleEvent) => void;
};
type RationaleRequest = { key: string; context: FinalRationaleContext; controller: AbortController; reply: Promise<unknown> };

/**
 * 预取稿的快照与定稿不同（对齐重写、闭合改了病机栏或待核实）时，病名、证名、病历、舌脉与流派都没变，预取稿仍按定稿的快照完整核对一遍，
 * 合格就用（第五十一轮时延：此前快照一变就作废重写，M03 多等 3 秒；线上预取 30 命中、11 作废）。核对不过才用并行发出的新稿。
 */
export function finalRationaleConclusionUnchanged(draft: FinalRationaleContext, final: FinalRationaleContext): boolean {
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  return draft.recordText === final.recordText &&
    draft.input.conclusion.disease === final.input.conclusion.disease && same(draft.input.conclusion.names, final.input.conclusion.names) &&
    same(draft.input.tongue, final.input.tongue) && same(draft.input.pulse, final.input.pulse) &&
    (draft.input.lineage?.code || null) === (final.input.lineage?.code || null);
}
type Delivery = "new" | "old" | "limited" | "cache" | "none";
type SkipReason = "off" | "no_chief" | "cache" | "unavailable" | "limited" | "cancelled" | "projection";
type RationaleEvent = {
  mode: FinalRationaleMode; version: string; caseRef?: string; requestRef?: string; snapshot?: string;
  bounded?: boolean; lineage?: boolean; secondaries?: number;
  eligible: boolean; launched: boolean; requests: number; physicalCalls: number; validReplies: number;
  verified: boolean; signed: boolean; adopted: boolean; delivery: Delivery; prefetch: "none" | "hit" | "stale" | "revalidated" | "cancelled";
  retried: boolean; softAccepted: boolean; softReasons: Pick<RationaleRejection, "code" | "field">[]; reasons: Pick<RationaleRejection, "code" | "field">[]; skip?: SkipReason;
  claimCheck: "skipped" | "checked" | "unavailable"; claimCalls: number; claimRemovals: number;
  promptTokens: number; completionTokens: number; modelMs: number; validationMs: number; waitMs: number;
};

const emptyEvent = (mode: FinalRationaleMode): RationaleEvent => ({
  mode, version: FINAL_RATIONALE_VERSION, eligible: false, launched: false, requests: 0, physicalCalls: 0, validReplies: 0, verified: false, signed: false,
  adopted: false, delivery: "none", prefetch: "none", retried: false, softAccepted: false, softReasons: [], reasons: [], promptTokens: 0, completionTokens: 0,
  claimCheck: "skipped", claimCalls: 0, claimRemovals: 0, modelMs: 0, validationMs: 0, waitMs: 0,
});
const log = (event: RationaleEvent) => console.info("[tcm-cdss:telemetry] m03_final_rationale", event);

export function logSkippedFinalRationale(skip: SkipReason, delivery: Delivery, correlation?: { caseRef?: string; requestRef?: string }) {
  log({ ...emptyEvent(finalRationaleMode()), ...correlation, delivery, skip });
}

const transport: RationaleTransport = (messages, options) => primaryModelJsonTask(
  "m03_final_rationale", "diagnose", messages,
  { maxTokens: FINAL_RATIONALE_MAX_TOKENS, timeoutMs: options.timeoutMs,
    requestOwned: { model: "deepseek-flash", onNetworkAttempt: options.onNetworkAttempt, onUsage: options.onUsage } },
  (content) => typeof content === "string" && content.trim() ? content : undefined,
  options.signal,
);

export function rationalePairFrom(root: ClinicalReasoningResultV2 | undefined): RationalePair | undefined {
  const overview = root?.overview;
  if (typeof overview?.tcmDiseaseRationale !== "string" || typeof overview.tcmDiagnosticRationale !== "string") return undefined;
  return { tcmDiseaseRationale: overview.tcmDiseaseRationale, tcmDiagnosticRationale: overview.tcmDiagnosticRationale };
}

/**
 * 采纳前的核对：净化后的定稿两段与模型写的两段一致才采纳。只差净化为划否认作用域换进来的分号（「，但」→「；但」）
 * 不算改过内容（第八十轮：此前一个标点就让整份定稿依据被弃用，交付的是带残句的旧稿）。
 */
export function sameRationalePairAfterSanitizing(sanitized: RationalePair | undefined, proposed: RationalePair | undefined): boolean {
  if (!sanitized || !proposed) return sanitized === proposed;
  return withoutNegationScopeSeparators(sanitized.tcmDiseaseRationale) === withoutNegationScopeSeparators(proposed.tcmDiseaseRationale) &&
    withoutNegationScopeSeparators(sanitized.tcmDiagnosticRationale) === withoutNegationScopeSeparators(proposed.tcmDiagnosticRationale);
}

/**
 * 两稿取一（第一一六轮，点名 final_rationale_pick）：新稿只因软原因被拒时，放行软原因把硬校验跑全，再交决策模型正反两序比旧稿。
 * off 档不算；shadow 档只发影子、返回 undefined；on 档决策模型高把握选新稿才返回放行后的稿子。
 * 复验会再做一次交付投影，放在改写记账关闭的作用域里，不进本次记录。
 */
async function softDraftVerdict(
  raw: unknown, context: FinalRationaleContext, signal: AbortSignal,
): Promise<Extract<RationaleVerdict, { ok: true }> | undefined> {
  if (decisionRole("final_rationale_pick") === "off") return undefined;
  try {
    const { value: relaxed } = await withRewriteLedger({ requestId: "m03-final-rationale-pick", stage: "diagnose" },
      () => validateRationalePair(raw, context, { tolerate: softRationaleReason }), "off");
    const old = rationalePairFrom(context.root);
    if (!relaxed.ok || !relaxed.tolerated?.length || !old) return undefined;
    const paragraphs = (pair: RationalePair) => `辨病依据：${pair.tcmDiseaseRationale}\n辨证依据：${pair.tcmDiagnosticRationale}`;
    const names = context.input.conclusion.names;
    const picked = await pickNewDraft({
      point: "final_rationale_pick",
      facts: {
        定稿病名: context.input.conclusion.disease, 定稿证名: names.join("、"),
        病历: context.lines.filter((line) => line.current).map((line) => line.context).join("\n"),
      },
      oldDraft: paragraphs(old), newDraft: paragraphs(relaxed.pair),
    }, "diagnose", signal);
    return picked ? relaxed : undefined;
  } catch {
    return undefined;
  }
}

/** Stable comparison after normalization and signing. Metadata is bound after authoring. */
export function finalRationaleDeliveryHash(root: ClinicalReasoningResultV2) {
  // 按 JSON 视图比较：一侧来自内存对象（可能带显式 undefined 键，如 guidelineReferences），另一侧来自解析回来的交付内容。
  const content = JSON.parse(JSON.stringify(root)) as ClinicalReasoningResultV2;
  delete content.clinicalReview;
  delete content.contractSignature;
  delete content.contractSignatureVersion;
  return deliveryHash(content);
}

export function createFinalRationaleAuthor(options: AuthorOptions) {
  const mode = options.mode ?? finalRationaleMode();
  const event = { ...emptyEvent(mode), caseRef: options.caseRef, requestRef: options.requestRef };
  const invoke = options.transport ?? transport;
  const timeout = options.timeoutMs ?? FINAL_RATIONALE_TIMEOUT_MS;
  let draft: RationaleRequest | undefined;
  let active: RationaleRequest | undefined;
  let finished = false;
  let proposing = false;
  let warmClaimCalls = 0;

  const remaining = () => options.deadline() - Date.now() - SIGNING_RESERVE_MS;
  const reason = (code: string) => { event.reasons.push({ code, field: "$" }); };
  const contextFor = (root: ClinicalReasoningResultV2) => {
    const context = buildFinalRationaleContext(root, options.state, options.scope);
    // 舌、脉缺一的病历不重写（依据见 finalRationaleSparseRecordsEligible）。
    if (context && !finalRationaleSparseRecordsEligible() && !(context.input.tongue.length && context.input.pulse.length)) return undefined;
    return context;
  };

  const start = (context: FinalRationaleContext, revise: RationaleRejection[] = []): RationaleRequest | undefined => {
    const timeoutMs = Math.min(timeout, remaining());
    if (event.requests >= 2 || options.signal.aborted || finished ||
      timeoutMs < Math.min(timeout, revise.length ? MIN_REVISION_MS : MIN_START_MS)) return undefined;
    const startedAt = Date.now();
    const controller = new AbortController();
    const abort = () => controller.abort(options.signal.reason);
    options.signal.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(() => controller.abort("timeout"), timeoutMs);
    event.requests++;
    event.launched = true;
    let settle: (value: unknown) => void = () => {};
    const aborted = new Promise<undefined>((resolve) => controller.signal.addEventListener("abort", () => {
      if (controller.signal.reason === "timeout") reason("fallback_timeout");
      resolve(undefined);
    }, { once: true }));
    const reply = Promise.race([aborted, new Promise((resolve) => { settle = resolve; })]).finally(() => {
      clearTimeout(timer);
      options.signal.removeEventListener("abort", abort);
      event.modelMs += Date.now() - startedAt;
    });
    const request = { key: context.key, context, controller, reply };
    active = request;
    void Promise.resolve().then(() => {
      if (controller.signal.aborted) return undefined;
      return invoke(finalRationaleMessages(context, revise), {
        signal: controller.signal, timeoutMs,
        onNetworkAttempt: () => { event.physicalCalls++; },
        onUsage: (usage) => {
          if (finished || controller.signal.aborted) return;
          event.promptTokens += usage?.promptTokens || 0;
          event.completionTokens += usage?.completionTokens || 0;
        },
      });
    }).then((value) => {
      if (!controller.signal.aborted && value !== undefined) {
        const parsed = parseRationaleOutline(value);
        if (parsed.outline || parsed.reasons?.[0]?.code === "evidence_gap") event.validReplies++;
        else if (parsed.syntaxDiagnostic) {
          console.warn("[tcm-cdss:model] m03_final_rationale invalid_json", {
            caseRef: options.caseRef,
            requestRef: options.requestRef,
            rawChars: parsed.syntaxDiagnostic.rawChars,
            errorMessage: parsed.syntaxDiagnostic.errorMessage,
            syntaxSkeleton: parsed.syntaxDiagnostic.skeleton,
          });
        }
      }
      settle(value);
    }).catch(() => {
      if (!controller.signal.aborted) reason("transport_error");
      settle(undefined);
    });
    return request;
  };

  const prefetch = (projection: () => ClinicalReasoningResultV2 | undefined) => {
    if (mode === "off" || draft || finished || options.signal.aborted) return;
    try {
      const root = projection();
      const context = root && contextFor(root);
      if (context) draft = start(context);
      // Prime only the exact-message caches. The eventual winner still undergoes
      // validation, both claim passes, deletion and revalidation in its own context.
      if (draft && !options.claimCheck && smallTaskMemoEnabled() &&
          process.env.CDSS_PREFETCH_RATIONALE_CLAIMS === "true") {
        const pending = draft;
        void pending.reply.then(async raw => {
          if (raw === undefined || finished || proposing || options.signal.aborted || pending.controller.signal.aborted) return;
          const validated = validateRationalePair(raw, pending.context);
          const budget = remaining();
          if (!validated.ok || budget <= 0) return;
          const signal = AbortSignal.any([options.signal, pending.controller.signal, AbortSignal.timeout(budget)]);
          const checked = await checkFinalRationaleClaims(validated, pending.context, signal);
          warmClaimCalls += checked.claimCalls;
        }).catch(() => undefined);
      }
    } catch { /* The ordinary terminal candidate may still be valid. */ }
  };

  const waitFor = async (request: RationaleRequest) => {
    const started = Date.now();
    try { return await request.reply; }
    finally { event.waitMs += Date.now() - started; }
  };

  const propose = async (root: ClinicalReasoningResultV2) => {
    if (mode === "off" || finished || options.signal.aborted) return undefined;
    proposing = true;
    try {
      const context = contextFor(root);
      if (!context) return undefined;
      event.eligible = true;
      event.snapshot = context.key;
      event.bounded = context.input.conclusion.resolution === "bounded";
      event.lineage = Boolean(context.input.lineage);
      event.secondaries = context.input.conclusion.names.length - 1;
      let request = draft;
      let fallback: RationaleRequest | undefined;
      if (draft) {
        const hit = draft.key === context.key;
        event.prefetch = hit ? "hit" : "stale";
        if (!hit) {
          if (finalRationaleConclusionUnchanged(draft.context, context)) {
            // 病名证名病历都没变：预取稿留着按定稿快照核对，同时发新稿备用。
            fallback = start(context);
          } else {
            draft.controller.abort("stale");
            request = undefined;
          }
        }
      }
      request ??= start(context);
      if (!request) { reason("budget_unavailable"); return undefined; }
      const validateRaw = (value: unknown, revision = false) => {
        const started = Date.now();
        try { return validateRationalePair(value, context, { revision }); }
        finally { event.validationMs += Date.now() - started; }
      };
      let raw: unknown;
      let result: ReturnType<typeof validateRaw> | undefined;
      if (fallback) {
        // 两稿谁先回来且按定稿快照合格就用谁，不为陈旧的预取稿多等（预取稿挂住时不拖到它超时）。
        const pending = new Map<RationaleRequest, Promise<{ from: RationaleRequest; value: unknown }>>(
          [request, fallback].map((item) => [item, waitFor(item).then((value) => ({ from: item, value }))]));
        while (pending.size) {
          const settled = await Promise.race(pending.values());
          pending.delete(settled.from);
          if (options.signal.aborted || finished) return undefined;
          const checked = settled.value === undefined || settled.from.controller.signal.aborted ? undefined : validateRaw(settled.value);
          raw = settled.value; result = checked; request = settled.from;
          if (checked?.ok) break;
        }
        if (result?.ok) {
          if (request === draft) event.prefetch = "revalidated";
          for (const other of [draft, fallback]) if (other && other !== request) other.controller.abort("finished");
        }
      } else {
        raw = await waitFor(request);
        if (options.signal.aborted || finished) return undefined;
        result = raw === undefined || request.controller.signal.aborted ? undefined : validateRaw(raw);
      }
      if (request.controller.signal.aborted && !result?.ok) return undefined;
      if (raw === undefined || !result) { reason("no_reply"); return undefined; }
      const validate = (revision = false) => validateRaw(raw, revision);
      let picked: Extract<RationaleVerdict, { ok: true }> | undefined;
      if (!result.ok) {
        event.reasons.push(...result.reasons.map(({ code, field }) => ({ code, field })));
        if (result.reasons.some((item) => item.code === "evidence_gap")) return undefined;
        picked = await softDraftVerdict(raw, context, options.signal);
        if (options.signal.aborted || finished) return undefined;
        if (picked) result = picked;
      }
      if (!result.ok) {
        // 第五十轮实测：退修把 M03 的九成位多拖 4–5 秒，换来约 15 个百分点的采纳率；缺省不退修，首稿不合格即沿用旧两段。
        if (process.env.CDSS_M03_FINAL_RATIONALE_RETRY !== "true") return undefined;
        const retry = start(context, result.reasons);
        if (!retry) return undefined;
        event.retried = true;
        raw = await waitFor(retry);
        if (options.signal.aborted || finished || retry.controller.signal.aborted) return undefined;
        if (raw === undefined) { reason("no_reply"); return undefined; }
        result = validate(true);
        if (!result.ok) {
          for (const { code, field } of result.reasons) event.reasons.push({ code, field });
          return undefined;
        }
      }
      if (result.softAccepted) {
        event.softAccepted = true;
        event.softReasons = (result.reasons || []).map(({ code, field }) => ({ code, field }));
      }
      const claimBudget = remaining();
      const claimSignal = claimBudget > 0
        ? AbortSignal.any([options.signal, AbortSignal.timeout(claimBudget)])
        : AbortSignal.abort();
      // 选中的软原因稿：核对删改后的复验只放行选之前已放行的那几条；核对做不成就不采纳（硬校验要全过）。
      const passed = picked?.tolerated;
      const tolerate: RationaleTolerance | undefined = passed
        ? (reason) => passed.some((item) => item.code === reason.code && item.field === reason.field) : undefined;
      const { verdict, claimCheck, claimCalls, claimRemovals } = await checkFinalRationaleClaims(result, context, claimSignal, options.claimCheck, tolerate);
      Object.assign(event, { claimCheck, claimCalls, claimRemovals });
      if (options.signal.aborted || finished) return undefined;
      if (picked && claimCheck !== "checked") return undefined;
      if (!verdict.ok) {
        event.reasons.push(...verdict.reasons.map(({ code, field }) => ({ code, field })));
        return undefined;
      }
      event.verified = true;
      return { pair: verdict.pair, context, adopt: mode === "on" };
    } catch {
      reason("validation_error");
      return undefined;
    }
  };

  const finish = (delivery: Delivery, signed = false, skip?: SkipReason) => {
    if (finished) return;
    finished = true;
    if (event.prefetch === "none" && draft) event.prefetch = "cancelled";
    draft?.controller.abort("finished");
    active?.controller.abort("finished");
    event.delivery = delivery;
    event.signed = signed;
    event.adopted = delivery === "new" && signed;
    event.skip = skip ?? (mode === "off" ? "off" : options.signal.aborted ? "cancelled" : undefined);
    // A stale/aborted reply can settle after final delivery. Logging a copy freezes the counters.
    (options.observe || log)({ ...event, claimCalls: event.claimCalls + warmClaimCalls, reasons: [...event.reasons], softReasons: [...event.softReasons] });
  };

  const rejectTransaction = (detail?: string) => {
    event.verified = false;
    reason(detail ? `transaction_${detail}` : "transaction_rejected");
  };
  return { enabled: mode !== "off", prefetch, propose, finish, reason, rejectTransaction };
}
