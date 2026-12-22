/**
 * 生命体征字段读不出时，从同一病例最近一次请求补回（用户 2026-10-26 决定 D2）。
 *
 * 为什么：甲方两个诊所调用红旗检查接口时，caseState.vitals 每一项都是 .NET 的序列化残留 {"ValueKind":3}
 * （System.Text.Json 的 JsonElement 被另一个序列化器当普通对象输出，数值本身没有传来）。10/13 起 34 次，
 * 同一病例几秒前的追问请求、之后的辨证/开方请求里生命体征都是正常数值。这些红旗检查等于没有体温、心率。
 *
 * 做法：
 * - 每个带可读生命体征的临床请求，按「租户 + 调用方病例编号」记住最近一次的数值（只在进程内，30 分钟过期，有上限）；
 * - 某次请求的生命体征有读不出的项时，只补这些项，已读到的不覆盖；补回的数值与来源记遥测（不含内容）；
 * - 补不回的项写进 state.inputDiagnostics.unreadableVitals，安全门据此在 advisories 里提示「这几项未能读取」。
 * 没有调用方病例编号时不补（无法确认是同一病人）。
 *
 * 病例号相同也要核对是不是同一份病历（2026-12-22 第一一四轮）：医院把同一个病例号用到另一位病人身上时，
 * 会把上一位的体温、血压补到这一位头上。记住数值时一并记主诉、性别、年龄；性别、年龄两边都有且不一致，
 * 或主诉明显不同，就不补（按「未能读取」处理），记忆也按这一位重新开始。
 * 不沿用 case-input-continuity 的 recordKeyOf：那里补的是整段病历文字，要求主诉与现病史逐字相同；这里同一病人
 * 改两个字的主诉（「咳嗽2天」→「咳嗽、咳痰2天」）必须照补，只能按相近程度判。
 */
import type { CaseState } from "./diagnosis-types";
import { authoritativePatientAgeYears, patientSexText } from "./diagnosis-safety";
import { courseSpans } from "./record-course-span";

const TTL_MS = 30 * 60_000;
const MAX_ENTRIES = 5_000;
type RecordIdentity = { chiefComplaint: string; sex: string; ageYears?: number };
const memo = new Map<string, RecordIdentity & { vitals: Record<string, string | number>; at: number }>();

/** 年龄按岁比较的容差（约一周）：「8个月」与「8个月」相等，差一岁、差两个月都算不同。 */
const AGE_TOLERANCE_YEARS = 0.02;

function identityOf(state: CaseState): RecordIdentity {
  const ageYears = authoritativePatientAgeYears(state);
  return {
    chiefComplaint: typeof state.chiefComplaint === "string" ? state.chiefComplaint : "",
    sex: patientSexText(state),
    ...(ageYears !== undefined ? { ageYears } : {}),
  };
}

function plain(text: string): string {
  return text.replace(/[\p{P}\p{S}\s]/gu, "");
}

/** 去掉病程长短（「3天」「2月余」）：短主诉里时长占一半字数，会让「头痛3天」「腹痛3天」看起来重合过半，
 * 也会让同一病人把「2天」改成「3天」看起来完全不同。 */
function withoutCourse(text: string): string {
  let out = text;
  for (const span of [...courseSpans(text)].sort((left, right) => right.index - left.index)) {
    out = out.slice(0, span.index) + out.slice(span.index + span.length);
  }
  return plain(out);
}

function bigrams(text: string): Set<string> {
  const chars = [...text];
  return new Set(chars.slice(0, -1).map((char, index) => char + chars[index + 1]));
}

/** 两条主诉是不是同一份病历：相同、一方包含另一方、或去掉时长后连续两字片段过半重合（按较短一方计）。任一为空时不作判断（视为相同）。 */
export function sameChiefComplaint(left: string, right: string): boolean {
  const [a, b] = [left, right].map((value) => value.normalize("NFKC"));
  const [fullA, fullB] = [plain(a), plain(b)];
  if (!fullA || !fullB || fullA.includes(fullB) || fullB.includes(fullA)) return true;
  const [restA, restB] = [withoutCourse(a), withoutCourse(b)];
  if (!restA || !restB) return false;
  if (restA.includes(restB) || restB.includes(restA)) return true;
  const [gramsA, gramsB] = [bigrams(restA), bigrams(restB)];
  const smaller = Math.min(gramsA.size, gramsB.size);
  return smaller > 0 && [...gramsA].filter((gram) => gramsB.has(gram)).length / smaller > 0.5;
}

/** 与记住的那份不是同一病历的原因（只给遥测用，不含内容）；是同一份时 undefined。 */
function mismatchReason(previous: RecordIdentity, current: RecordIdentity): "sex" | "age" | "chief_complaint" | undefined {
  if (previous.sex && current.sex && previous.sex !== current.sex) return "sex";
  if (previous.ageYears !== undefined && current.ageYears !== undefined &&
    Math.abs(previous.ageYears - current.ageYears) > AGE_TOLERANCE_YEARS) return "age";
  return sameChiefComplaint(previous.chiefComplaint, current.chiefComplaint) ? undefined : "chief_complaint";
}

function memoKey(tenant: string, caseId: string): string {
  return `${tenant}\u0000${caseId}`;
}

/** 调用方 vitals 里传来但读不出的项：值是对象或数组（序列化残留），sourceConflicts 除外。 */
export function unreadableVitalKeys(rawVitals: unknown): string[] {
  if (!rawVitals || typeof rawVitals !== "object" || Array.isArray(rawVitals)) return [];
  return Object.entries(rawVitals as Record<string, unknown>)
    .filter(([key, value]) => key !== "sourceConflicts" && value != null && typeof value === "object")
    .map(([key]) => key);
}

function readableVitals(vitals: CaseState["vitals"]): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(vitals || {})) {
    if (key === "sourceConflicts" || key === "detail") continue;
    if ((typeof value === "string" && value.trim()) || (typeof value === "number" && Number.isFinite(value))) out[key] = value;
  }
  return out;
}

function prune(now: number): void {
  if (memo.size <= MAX_ENTRIES) return;
  for (const [key, entry] of memo) {
    if (now - entry.at > TTL_MS || memo.size > MAX_ENTRIES) memo.delete(key);
    if (memo.size <= MAX_ENTRIES * 0.9) break;
  }
}

export function recoverUnreadableVitals(
  state: CaseState,
  rawCaseState: unknown,
  tenant: string,
  now = Date.now(),
): CaseState {
  const raw = rawCaseState && typeof rawCaseState === "object" && !Array.isArray(rawCaseState)
    ? rawCaseState as Record<string, unknown>
    : {};
  const rawVitals = Object.entries(raw).find(([key]) => key.toLowerCase() === "vitals")?.[1];
  const rawId = Object.entries(raw).find(([key]) => key.toLowerCase() === "id")?.[1];
  const caseId = typeof rawId === "string" || typeof rawId === "number" ? String(rawId).trim() : "";
  const unreadable = unreadableVitalKeys(rawVitals);
  const readable = readableVitals(state.vitals);
  const key = caseId ? memoKey(tenant, caseId) : undefined;
  let next = state;
  const identity = identityOf(state);
  const remembered = key ? memo.get(key) : undefined;
  const live = remembered && now - remembered.at <= TTL_MS ? remembered : undefined;
  const mismatch = live ? mismatchReason(live, identity) : undefined;
  const fresh = mismatch ? undefined : live;
  const missing = unreadable.filter((name) => readable[name] === undefined);
  if (missing.length > 0) {
    if (mismatch && missing.some((name) => live?.vitals[name] !== undefined)) {
      console.warn("[tcm-cdss:telemetry] input_vitals_recovery_skipped_mismatch", { reason: mismatch, keys: missing });
    }
    const recovered = Object.fromEntries(missing.flatMap((name) => fresh?.vitals[name] !== undefined ? [[name, fresh.vitals[name]]] : []));
    const stillMissing = missing.filter((name) => recovered[name] === undefined);
    if (Object.keys(recovered).length > 0) {
      next = { ...next, vitals: { ...(next.vitals || {}), ...recovered } };
      console.warn("[tcm-cdss:telemetry] input_vitals_recovered", {
        keys: Object.keys(recovered), source: "same_case_recent_request", ageMs: fresh ? now - fresh.at : undefined,
      });
    }
    if (stillMissing.length > 0) {
      next = { ...next, inputDiagnostics: { ...(next.inputDiagnostics || {}), unreadableVitals: stillMissing } };
      console.warn("[tcm-cdss:telemetry] input_vitals_unreadable", { keys: stillMissing, hasCaseId: Boolean(caseId) });
    }
  }
  if (key && Object.keys(readable).length > 0) {
    // 换了一位病人时不与上一位的数值合并；同一份病历而这次缺主诉、性别、年龄的，沿用记住的。
    const ageYears = identity.ageYears ?? fresh?.ageYears;
    memo.delete(key);
    memo.set(key, {
      chiefComplaint: identity.chiefComplaint || fresh?.chiefComplaint || "",
      sex: identity.sex || fresh?.sex || "",
      ...(ageYears !== undefined ? { ageYears } : {}),
      vitals: { ...(fresh?.vitals || {}), ...readable },
      at: now,
    });
    prune(now);
  }
  return next;
}

/** 测试用。 */
export function resetVitalsRecoveryForTests(): void {
  memo.clear();
}
