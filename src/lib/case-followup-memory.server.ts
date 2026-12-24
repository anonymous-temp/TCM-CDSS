import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from "node:crypto";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import type { CaseState } from "./diagnosis-types";
import { normalizeCaseStateInput } from "./reasoning-terminology.server";
import { FOLLOWUP_MEMORY_RECORD_CHANGED_NOTE, followupConversationView } from "./followup-conversation";

export { FOLLOWUP_MEMORY_RECORD_CHANGED_NOTE };
import { parseM02PlanFromContent, removeM02PlanQuestions } from "./m02-question-contract";
import { stageResultReuseEnabled } from "./stage-result-coalescing.server";

/**
 * 同一病例的追问问答记忆（2026-12-16 第一〇八轮，甲方《线上问题反馈》第 2 条：「多次推理，补充追问相同」）。
 *
 * 正式机 12/11–12/16 留存：553 份病例里 124 份点过不止一次「推理」，共 193 次再推理，没有一次带回上次的问答
 *（甲方每次推理都从追问重新调起，conversation 为空）。71 次（37%）问了上一次同一句题，19 次是医生答过的；
 * 29 次辨证丢了上一次的回答（甲方点名病例第三次推理丢了「有汗出」，桂枝汤变成自拟方）。
 * 甲方的「跳过」只是一条 user 消息（不带题干），所以「问过什么」只能记服务端自己发出的题。
 *
 * 做法（接口不变、甲方不需改；只对接口调用方，服务端自己的预先计算请求既不补也不记）：
 * - 键：租户 + 调用方病例编号 + 主诉（去空白与全半角差异）。主诉变了就是另一个问题，不沿用。保留 12 小时，
 *   进程内 + 加密落盘（与阶段结果同一目录、同一密钥派生方式），容器重启后仍在。
 * - 记：每次请求里医生作答的「题干 + 回答」（新回答覆盖同一题的旧回答），与追问接口实际发出的题干（答过或跳过都算问过）。
 * - 补：后续请求（追问、红旗、辨证、开方、评估）把记忆里的回答按原样排在本次 conversation 之前补回；本次已带同一题的
 *   回答时以本次为准。病历与当时记下回答时不同（病历被改过）时，补回的题干前加一句「与当前病历记载不一致时以病历为准」，
 *   病历未改时原样补回——同一份病历再推理与第一次的辨证、开方输入逐字相同，直接复用第一次的结果。
 * - 追问：补回了回答的病例，conversation 里已有一轮作答，追问接口按既有口径直接 proceed；只问过、没答过（跳过）时，
 *   病历未改就直接 proceed（不再出题、不再调模型），病历改过才照常出题，但不再出已问过的题（priorFollowupQuestions）。
 * 开关：CDSS_FOLLOWUP_MEMORY=true|false；缺省跟随结果复用（生产开、测试与本地关，免得同一病例号的重复测量互相串）。
 */

const PERSIST_CONTEXT = "tcm-cdss-followup-memory-v1";
const MAX_ENTRIES = 20_000;
const MAX_ANSWERS = 8;
const MAX_ASKED = 12;


type RememberedAnswer = { question: string; answer: string; stem: string; recordHash: string; at: number };
type RememberedAsked = { stem: string; question: string; recordHash: string; at: number };
type MemoryEntry = { answers: RememberedAnswer[]; asked: RememberedAsked[]; at: number };

const memory = new Map<string, MemoryEntry>();

export function followupMemoryEnabled(): boolean {
  const flag = process.env.CDSS_FOLLOWUP_MEMORY?.trim().toLowerCase();
  if (flag === "false" || flag === "0" || flag === "off") return false;
  if (flag === "true" || flag === "1" || flag === "on") return true;
  return stageResultReuseEnabled();
}

function ttlMs(): number {
  const hours = Number(process.env.CDSS_FOLLOWUP_MEMORY_HOURS);
  return (Number.isFinite(hours) && hours > 0 && hours <= 72 ? hours : 12) * 3_600_000;
}

function compact(value: unknown): string {
  return typeof value === "string" || typeof value === "number"
    ? String(value).normalize("NFKC").replace(/[\s，,。.!！?？；;：:、“”"'‘’（）()【】[\]]+/gu, "")
    : "";
}

/** 题干的比较形：去掉补回时加的说明与常见标点，只比文字。 */
export function followupStem(question: string): string {
  const firstLine = (question || "").trim().split("\n", 1)[0] || "";
  return compact(firstLine.replace(/^\*\*问题\d+[：:]\*\*\s*/u, ""));
}

function plainObject(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function caseIdOf(raw: Record<string, unknown>): string {
  const key = Object.keys(raw).find((name) => name.toLowerCase() === "id");
  const id = key === undefined ? undefined : raw[key];
  return typeof id === "string" || typeof id === "number" ? String(id).trim() : "";
}

function memoryKey(tenant: string, caseId: string, chiefComplaint: string): string {
  return createHash("sha256").update(`${tenant}\u0000${caseId}\u0000${compact(chiefComplaint)}`).digest("hex");
}

/**
 * 只按租户 + 病例编号记「问过哪些题」（第一一一轮）。回答仍按主诉分开记（主诉变了，上次的回答不一定还适用）；
 * 但问过的题，医生改了主诉再推理时也不该原样再问一遍——正式机 12/16 晚—12/17 再推理 13 次里 2 次问了同一题，
 * 两次都是主诉改过、按「主诉」键找不到上次的记忆。这一份只用来删重复题，病历当作改过（照常出题）。
 */
function caseAskedKey(tenant: string, caseId: string): string {
  return createHash("sha256").update(`${tenant}\u0000${caseId}\u0000asked`).digest("hex");
}

/** 病历内容（不含对话与流程字段）的指纹：判断「病历改过没有」。 */
export function followupRecordHash(state: CaseState): string {
  const record = {
    patient: { sex: state.patient?.sex || "", age: state.patient?.age ?? null },
    chiefComplaint: state.chiefComplaint || "",
    symptoms: state.symptoms || {},
    tongue: state.tongue || "", pulse: state.pulse || "", faceNote: state.faceNote || "",
    vitals: state.vitals || {},
    pastHistory: state.pastHistory || "", medicationHistory: state.medicationHistory || "", allergyHistory: state.allergyHistory || "",
  };
  return createHash("sha256").update(canonical(record)).digest("hex").slice(0, 32);
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value as Record<string, unknown>).sort().map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(",")}}`;
  }
  return JSON.stringify(typeof value === "string" ? value.normalize("NFKC").replace(/\s+/gu, "") : value ?? null);
}

// ---- 加密落盘（与 clinical-facts-store 同一模式；目录在阶段结果目录下） ----
function storeDir(): string | undefined {
  const dir = process.env.CDSS_STAGE_RESULT_STORE_PATH?.trim();
  return dir ? join(dir, "followup-memory") : undefined;
}

function storeSecret(): Buffer | undefined {
  const secret = process.env.CASE_SNAPSHOT_ENCRYPTION_KEY || "";
  if (secret.length < 16) return undefined;
  return createHmac("sha256", createHash("sha256").update(secret).digest()).update(PERSIST_CONTEXT).digest();
}

function storePath(dir: string, key: string): string {
  return join(dir, key.slice(0, 2), `${key}.bin`);
}

async function readPersisted(key: string): Promise<MemoryEntry | undefined> {
  const dir = storeDir();
  const secret = storeSecret();
  if (!dir || !secret) return undefined;
  try {
    const path = storePath(dir, key);
    const info = await stat(path);
    if (Date.now() - info.mtimeMs > ttlMs()) return undefined;
    const raw = await readFile(path);
    const decipher = createDecipheriv("aes-256-gcm", secret, raw.subarray(0, 12));
    decipher.setAAD(Buffer.from(`followup-memory|${key}`, "utf8"));
    decipher.setAuthTag(raw.subarray(12, 28));
    const parsed = JSON.parse(gunzipSync(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()])).toString("utf8")) as MemoryEntry;
    return parsed && Array.isArray(parsed.answers) && Array.isArray(parsed.asked) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function writePersisted(key: string, entry: MemoryEntry): void {
  const dir = storeDir();
  const secret = storeSecret();
  if (!dir || !secret) return;
  void (async () => {
    try {
      const path = storePath(dir, key);
      await mkdir(join(dir, key.slice(0, 2)), { recursive: true, mode: 0o700 });
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", secret, iv);
      cipher.setAAD(Buffer.from(`followup-memory|${key}`, "utf8"));
      const body = Buffer.concat([cipher.update(gzipSync(Buffer.from(JSON.stringify(entry), "utf8"))), cipher.final()]);
      const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
      await writeFile(tmp, Buffer.concat([iv, cipher.getAuthTag(), body]), { mode: 0o600 });
      await rename(tmp, path);
    } catch {
      // 落盘失败只影响重启后的记忆，不影响本次请求。
    }
  })();
}

async function loadEntry(key: string, now: number): Promise<MemoryEntry | undefined> {
  const cached = memory.get(key);
  const entry = cached ?? await readPersisted(key);
  if (!entry) return undefined;
  const ttl = ttlMs();
  const fresh: MemoryEntry = {
    answers: entry.answers.filter((item) => now - item.at <= ttl),
    asked: entry.asked.filter((item) => now - item.at <= ttl),
    at: entry.at,
  };
  if (!fresh.answers.length && !fresh.asked.length) return undefined;
  return fresh;
}

function storeEntry(key: string, entry: MemoryEntry): void {
  memory.delete(key);
  memory.set(key, entry);
  if (memory.size > MAX_ENTRIES) {
    const oldest = memory.keys().next().value;
    if (oldest !== undefined) memory.delete(oldest);
  }
  writePersisted(key, entry);
}

export type FollowupMemoryRef = { key: string; recordHash: string; caseKey?: string };

export type FollowupMemoryResult = {
  /** 补回了回答时为补完的原始病例（调用方据此重新归一）；没补时 undefined。 */
  patched?: Record<string, unknown>;
  mergedAnswers: number;
  /** 追问接口用：本病例此前已发出的题（答过或跳过都算），与「病历是否与当时相同」。 */
  priorQuestions?: { stems: string[]; recordUnchanged: boolean; answeredBefore?: true };
  /** 记「本次发出的题」用（追问接口交付后调 rememberIssuedFollowupQuestions）。 */
  ref?: FollowupMemoryRef;
};

/**
 * 读入一次临床请求时调用：先把记忆里的回答补回 conversation，再把本次请求里医生的回答记下。
 * rawCaseState 是调用方原始病例（已补过漏传的病历栏）。病历指纹按去掉对话后的归一结果算：作答里的舌脉会被归一补进舌脉栏，
 * 不去掉对话时，同一份病历「带着回答」与「不带回答」的指纹不同，补回的回答就会被误当成病历改过。
 */
export async function continueFollowupMemory(
  rawCaseState: unknown,
  tenant: string,
  opts: { internal?: boolean; route?: string; now?: number } = {},
): Promise<FollowupMemoryResult> {
  const none: FollowupMemoryResult = { mergedAnswers: 0 };
  if (opts.internal || !followupMemoryEnabled()) return none;
  const raw = plainObject(rawCaseState);
  if (!raw) return none;
  const caseId = caseIdOf(raw);
  const normalized = normalizeCaseStateInput(raw);
  const conversationKey = Object.keys(raw).find((name) => name.toLowerCase() === "conversation") ?? "conversation";
  const recordBasis = normalizeCaseStateInput({ ...raw, [conversationKey]: [] });
  const chief = normalized?.chiefComplaint || "";
  if (!caseId || !normalized || !recordBasis || !compact(chief)) return none;
  const now = opts.now ?? Date.now();
  const key = memoryKey(tenant, caseId, chief);
  const recordHash = followupRecordHash(recordBasis);
  const entry = await loadEntry(key, now);
  const current = followupConversationView(normalized.conversation).answers;
  const currentStems = new Set(current.map((item) => followupStem(item.question)).filter(Boolean));

  let patched: Record<string, unknown> | undefined;
  const toMerge = (entry?.answers || []).filter((item) => item.stem && !currentStems.has(item.stem));
  if (toMerge.length > 0) {
    const existing = Array.isArray(raw[conversationKey]) ? raw[conversationKey] as unknown[] : [];
    const merged = toMerge.flatMap((item) => [
      { role: "assistant", content: item.question },
      { role: "user", content: item.recordHash === recordHash ? item.answer : `${item.answer}${FOLLOWUP_MEMORY_RECORD_CHANGED_NOTE}` },
    ]);
    patched = { ...raw, [conversationKey]: [...merged, ...existing] };
    console.warn("[tcm-cdss:telemetry] followup_memory_answers_merged", {
      route: opts.route, count: toMerge.length, recordChanged: toMerge.some((item) => item.recordHash !== recordHash),
    });
  }

  // 这次请求之前，已发出的题都收到过回答（病历与当时相同）：追问这一轮已经走完，再来追问只是重新推理。
  const answeredBefore = Boolean(entry?.asked.length) && entry!.asked.every((asked) =>
    entry!.answers.some((item) => item.stem === asked.stem && item.recordHash === recordHash && asked.recordHash === recordHash));
  const caseKey = caseAskedKey(tenant, caseId);
  const caseAsked = opts.route === "question" && !entry?.asked.length ? (await loadEntry(caseKey, now))?.asked : undefined;
  const priorQuestions = opts.route === "question" && entry?.asked.length
    ? {
        stems: entry.asked.map((item) => item.stem),
        recordUnchanged: entry.asked.every((item) => item.recordHash === recordHash),
        ...(answeredBefore ? { answeredBefore: true as const } : {}),
      }
    : caseAsked?.length
      ? { stems: caseAsked.map((item) => item.stem), recordUnchanged: false }
      : undefined;

  // 只记本次请求自己带来的回答；同一题的新回答覆盖旧的。
  if (current.length > 0) {
    const fresh = current
      .map((item) => ({ question: item.question, answer: item.answer, stem: followupStem(item.question), recordHash, at: now }))
      .filter((item) => item.stem && item.answer.trim());
    const freshStems = new Set(fresh.map((item) => item.stem));
    const kept = (entry?.answers || []).filter((item) => !freshStems.has(item.stem));
    const answers = [...kept, ...fresh].slice(-MAX_ANSWERS);
    const same = (entry?.answers || []).length === answers.length && answers.every((item, index) => {
      const old = entry?.answers[index];
      return old && old.stem === item.stem && old.answer === item.answer && old.recordHash === item.recordHash;
    });
    if (!same) storeEntry(key, { answers, asked: entry?.asked || [], at: now });
  }
  return {
    ...(patched ? { patched } : {}),
    mergedAnswers: toMerge.length,
    ...(priorQuestions ? { priorQuestions } : {}),
    ref: { key, recordHash, caseKey },
  };
}

/** 追问接口实际交付的题（答过或跳过都算问过）。 */
export async function rememberIssuedFollowupQuestions(
  ref: FollowupMemoryRef | undefined,
  questions: readonly string[],
  now = Date.now(),
): Promise<void> {
  if (!ref || !followupMemoryEnabled()) return;
  const stems = questions.map((question) => ({ question: question.slice(0, 300), stem: followupStem(question) })).filter((item) => item.stem);
  if (!stems.length) return;
  for (const key of ref.caseKey ? [ref.key, ref.caseKey] : [ref.key]) {
    const entry = await loadEntry(key, now) ?? { answers: [], asked: [], at: now };
    const asked = [
      ...entry.asked.filter((item) => !stems.some((next) => next.stem === item.stem)),
      ...stems.map((item) => ({ ...item, recordHash: ref.recordHash, at: now })),
    ].slice(-MAX_ASKED);
    storeEntry(key, { answers: entry.answers, asked, at: now });
  }
}

/** 追问正文里删掉此前已问过的题（比较题干的比较形）；删空即 proceed（removeM02PlanQuestions 的既有行为）。 */
export function withoutPriorFollowupQuestions(content: string, stems: readonly string[] | undefined): string {
  if (!stems?.length) return content;
  const prior = new Set(stems);
  const plan = parseM02PlanFromContent(content);
  const repeated = plan?.decision === "ask"
    ? plan.questions.filter((question) => prior.has(followupStem(question.question))).map((question) => question.id)
    : [];
  return repeated.length
    ? removeM02PlanQuestions(content, repeated, "本病例此前推理时已问过这一题，按现有信息继续辨病辨证。")
    : content;
}

/** 测试用。 */
export function resetFollowupMemoryForTests(): void {
  memory.clear();
}
