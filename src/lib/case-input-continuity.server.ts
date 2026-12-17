/**
 * 同一病例前后几次请求之间的输入连续性（2026-12-16 第一〇七轮，接口不变、甲方不需改）。
 *
 * 为什么（正式机 12/13–12/16 留存实测）：
 * - 甲方追问（M02）请求里传了婚育史、体格检查、辅助检查，随后同一病例号、同一现病史的红旗/辨证/开方请求里，
 *   184 份病例中有 66 份把这几栏整组漏掉（键不存在）。妊娠、查体与检查结果因此没进安全闸门和辨证，
 *   跳过追问后的辨证也因病历不同而用不上「不回答」预先算好的结果（41 次）。
 * - 红旗筛查请求从不带流派（tcmLineagePreference）：选了经方的病例作答后，按红旗请求预先算的辨证与调用方
 *   随后的辨证请求对不上（28 次里 23 次重算）。
 * - 饮片味数偏好（herbCountPreference）只在开方请求里出现（403 次里 213 次，206 次是 between_10_15），
 *   预先算的开方不知道这个值，151 次未命中里 119 次因此重算。按该诊所上一次开方的取值猜，352 次里 312 次猜对。
 *
 * 做法（与 input-vitals-recovery.server.ts 同一模式：只在进程内、按「租户 + 调用方病例编号」、30 分钟过期、有上限）：
 * - 病历栏补回：当前请求 symptoms 里**不存在**的键，用同一病例最近请求里同名键的非空值补上。只在主诉与现病史
 *   都与记住的那份逐字相同（去空白与全半角差异）时补；键存在但为空串的不补（那是调用方明写的空），已传的不覆盖。
 *   补回发生在归一之前，补完的病历照旧走同一套归一、闸门与结果复用指纹。没有调用方病例编号时不补。
 * - 流派：只给「作答后预先计算」用（红旗请求本身不读流派），取同一病例最近一次带了流派的请求。
 * - 味数偏好：只给预先计算的开方一步用，取该租户最近一次开方请求的取值；从未见过时按不带处理。
 * 服务端自己发起的预先计算请求（带内部标记头）既不补也不记：它是服务端从已补过、已归一的病例构造的，
 * 现病史、既往史等已在规范槽位（presentHistory、pastHistory…），按 symptoms 的中文键看是「不存在」；
 * 第一版对它也补，结果现病史在 symptoms 里出现两份，预先算的指纹与调用方随后的请求再也对不上（腾讯测试机实链测出）。
 * 同理，判断「键不存在」按规范槽位：symptoms 或顶层已有同一槽位的值时不补。
 */
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { RECORD_SYMPTOM_KEY_SLOTS } from "./followup-conversation";

const TTL_MS = 30 * 60_000;
const MAX_ENTRIES = 5_000;
const MAX_TENANTS = 50_000;

type CaseEntry = {
  recordKey: string;
  symptoms: Record<string, string>;
  lineage?: string;
  at: number;
};

const caseMemo = new Map<string, CaseEntry>();
const herbCountByTenant = new Map<string, string | null>();

function ownKey(record: Record<string, unknown>, name: string): string | undefined {
  const lower = name.toLowerCase();
  return Object.keys(record).find((key) => key.toLowerCase() === lower);
}

function field(record: Record<string, unknown>, name: string): unknown {
  const key = ownKey(record, name);
  return key === undefined ? undefined : record[key];
}

function plainObject(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function compactText(value: unknown): string {
  return typeof value === "string" || typeof value === "number" ? String(value).normalize("NFKC").replace(/\s+/gu, "") : "";
}

function caseIdOf(raw: Record<string, unknown>): string {
  const id = field(raw, "id");
  return typeof id === "string" || typeof id === "number" ? String(id).trim() : "";
}

const TOP_LEVEL_SLOTS = ["pastHistory", "allergyHistory", "medicationHistory", "tongue", "pulse", "chiefComplaint"] as const;
const SLOT_NAMES = new Set<string>(Object.values(RECORD_SYMPTOM_KEY_SLOTS));

/** 病历栏所属的规范槽位：中文键按 RECORD_SYMPTOM_KEY_SLOTS，规范键名本身也是槽位；其余（婚育史、体格检查…）没有槽位。 */
function slotOf(name: string): string | undefined {
  const trimmed = name.trim();
  return RECORD_SYMPTOM_KEY_SLOTS[trimmed] ?? (SLOT_NAMES.has(trimmed) ? trimmed : undefined);
}

/** 当前请求里已有值的槽位：symptoms 下任一写法有非空值，或顶层同名槽位有非空值。 */
function presentSlots(raw: Record<string, unknown>, symptoms: Record<string, unknown>): Set<string> {
  const slots = new Set<string>();
  for (const [name, value] of Object.entries(symptoms)) {
    const slot = slotOf(name);
    if (slot && compactText(value)) slots.add(slot);
  }
  for (const slot of TOP_LEVEL_SLOTS) if (compactText(field(raw, slot))) slots.add(slot);
  return slots;
}

/** 主诉 + 现病史：两者都相同才算同一份病历的同一时刻。 */
function recordKeyOf(raw: Record<string, unknown>, symptoms: Record<string, unknown> | undefined): string {
  const present = symptoms ? field(symptoms, "现病史") ?? field(symptoms, "presentHistory") : undefined;
  return createHash("sha256").update(`${compactText(field(raw, "chiefComplaint"))}\u0000${compactText(present)}`).digest("hex");
}

function prune(now: number): void {
  if (caseMemo.size <= MAX_ENTRIES) return;
  for (const [key, entry] of caseMemo) {
    if (now - entry.at > TTL_MS || caseMemo.size > MAX_ENTRIES) caseMemo.delete(key);
    if (caseMemo.size <= MAX_ENTRIES * 0.9) break;
  }
}

function textValues(symptoms: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(symptoms)) {
    if (typeof value === "string" && value.trim()) out[key] = value;
  }
  return out;
}

export type CaseInputContinuity = {
  /** 补过病历栏时为补完的原始病例（调用方据此重新归一）；没补时为 undefined。 */
  patched?: Record<string, unknown>;
  filledKeys: string[];
};

/**
 * 读入一次临床请求时调用：先按记忆补回漏传的病历栏，再把本次（补完后）的病历栏、流派记进记忆。
 * internal=true（服务端自己的预先计算请求）只补不记。
 */
export function continueCaseInput(
  rawCaseState: unknown,
  tenant: string,
  opts: { internal?: boolean; route?: string; now?: number } = {},
): CaseInputContinuity {
  const now = opts.now ?? Date.now();
  const raw = plainObject(rawCaseState);
  if (!raw) return { filledKeys: [] };
  const caseId = caseIdOf(raw);
  if (opts.route === "prescribe" && !opts.internal) rememberHerbCountPreference(tenant, field(raw, "herbCountPreference"));
  if (!caseId) return { filledKeys: [] };
  const symptomsKey = ownKey(raw, "symptoms");
  const symptoms = symptomsKey ? plainObject(raw[symptomsKey]) : undefined;
  const recordKey = recordKeyOf(raw, symptoms);
  const key = `${tenant}\u0000${caseId}`;
  const previous = caseMemo.get(key);
  const fresh = previous && now - previous.at <= TTL_MS && previous.recordKey === recordKey ? previous : undefined;

  let patched: Record<string, unknown> | undefined;
  const filledKeys: string[] = [];
  if (fresh && symptoms && symptomsKey && !opts.internal) {
    const additions: Record<string, string> = {};
    const slots = presentSlots(raw, symptoms);
    for (const [name, value] of Object.entries(fresh.symptoms)) {
      if (ownKey(symptoms, name) !== undefined) continue;
      const slot = slotOf(name);
      if (slot && slots.has(slot)) continue;
      additions[name] = value;
      filledKeys.push(name);
    }
    if (filledKeys.length > 0) {
      patched = { ...raw, [symptomsKey]: { ...symptoms, ...additions } };
      console.warn("[tcm-cdss:telemetry] input_record_fields_recovered", {
        keys: filledKeys, route: opts.route, source: "same_case_recent_request", ageMs: now - fresh.at,
      });
    }
  }

  if (!opts.internal) {
    const finalSymptoms = plainObject((patched ?? raw)[symptomsKey ?? "symptoms"]);
    const lineageValue = field(raw, "tcmLineagePreference");
    const lineage = typeof lineageValue === "string" && lineageValue.trim() ? lineageValue.trim() : fresh?.lineage;
    caseMemo.delete(key);
    caseMemo.set(key, {
      recordKey,
      symptoms: { ...(fresh?.symptoms || {}), ...(finalSymptoms ? textValues(finalSymptoms) : {}) },
      ...(lineage ? { lineage } : {}),
      at: now,
    });
    prune(now);
  }
  return { ...(patched ? { patched } : {}), filledKeys };
}

/** 同一病例最近一次带了流派的请求里的流派（预先计算用；记忆里没有时 undefined）。 */
export function rememberedCaseLineage(rawOrState: unknown, tenant: string, now = Date.now()): string | undefined {
  const raw = plainObject(rawOrState);
  if (!raw) return undefined;
  const caseId = caseIdOf(raw);
  if (!caseId) return undefined;
  const entry = caseMemo.get(`${tenant}\u0000${caseId}`);
  if (!entry || now - entry.at > TTL_MS) return undefined;
  const symptoms = plainObject(field(raw, "symptoms"));
  return entry.recordKey === recordKeyOf(raw, symptoms) ? entry.lineage : undefined;
}

// 味数偏好记忆落盘（第一一一轮）。正式机 12/16 晚—12/17：带味数偏好的诊所，重启后第一张方 5/5 都没用上预先算好的结果
//（进程内记忆随发版清空，每家诊所第一单必然猜不到）。记忆只有「诊所号 → 取值」，不含病例内容；与阶段结果同一目录
//（CDSS_STAGE_RESULT_STORE_PATH），未设置即不落盘、行为与此前相同。
const HERB_COUNT_FILE = "precompute-hints/herb-count-by-tenant.json";
let herbCountLoaded = false;
let herbCountSaveTimer: ReturnType<typeof setTimeout> | undefined;

function herbCountPath(): string | undefined {
  const dir = process.env.CDSS_STAGE_RESULT_STORE_PATH?.trim();
  return dir ? join(dir, HERB_COUNT_FILE) : undefined;
}

function loadHerbCountMemory(): void {
  if (herbCountLoaded) return;
  herbCountLoaded = true;
  const path = herbCountPath();
  if (!path) return;
  try {
    const stored = JSON.parse(readFileSync(path, "utf8")) as { tenants?: Record<string, unknown> };
    for (const [tenant, value] of Object.entries(stored.tenants || {})) {
      if (herbCountByTenant.has(tenant)) continue;
      herbCountByTenant.set(tenant, typeof value === "string" && value ? value : null);
    }
  } catch {
    // 文件不存在或读不出：按空记忆处理。
  }
}

/** 立即把味数偏好记忆写盘（定时写盘与测试共用）。 */
export function saveHerbCountMemoryNow(): void {
  if (herbCountSaveTimer) clearTimeout(herbCountSaveTimer);
  herbCountSaveTimer = undefined;
  const path = herbCountPath();
  if (!path) return;
  try {
    mkdirSync(join(path, ".."), { recursive: true, mode: 0o700 });
    const temporary = `${path}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
    writeFileSync(temporary, JSON.stringify({ tenants: Object.fromEntries(herbCountByTenant) }), { mode: 0o600 });
    renameSync(temporary, path);
  } catch (error) {
    console.warn("[tcm-cdss:telemetry] herb_count_memory_persist", { ok: false, reason: error instanceof Error ? error.name : "unknown" });
  }
}

function scheduleHerbCountSave(): void {
  if (!herbCountPath() || herbCountSaveTimer) return;
  herbCountSaveTimer = setTimeout(saveHerbCountMemoryNow, 2_000);
  herbCountSaveTimer.unref?.();
}

function rememberHerbCountPreference(tenant: string, value: unknown): void {
  loadHerbCountMemory();
  const band = typeof value === "string" && value.trim() ? value.trim() : null;
  const changed = herbCountByTenant.get(tenant) !== band || !herbCountByTenant.has(tenant);
  herbCountByTenant.delete(tenant);
  herbCountByTenant.set(tenant, band);
  if (herbCountByTenant.size > MAX_TENANTS) {
    const oldest = herbCountByTenant.keys().next().value;
    if (oldest !== undefined) herbCountByTenant.delete(oldest);
  }
  if (changed) scheduleHerbCountSave();
}

/**
 * 该租户最近一次开方请求的味数偏好。从未见过该租户时取各诊所当前取值里最多的那一个（第一一一轮：79 家诊所里
 * 40 家每单都带同一偏好、19 家从不带；新诊所第一单按「不带」猜，带偏好的诊所第一单全部白算）；一家都没见过时 undefined。
 */
export function predictedHerbCountPreference(tenant: string): string | undefined {
  loadHerbCountMemory();
  if (herbCountByTenant.has(tenant)) return herbCountByTenant.get(tenant) ?? undefined;
  const counts = new Map<string | null, number>();
  for (const value of herbCountByTenant.values()) counts.set(value, (counts.get(value) || 0) + 1);
  let best: string | null = null;
  let bestCount = 0;
  for (const [value, count] of counts) if (count > bestCount) { best = value; bestCount = count; }
  return best ?? undefined;
}

/** 测试用（只清进程内记忆，不删盘上文件：用于验证重启后从盘上读回）。 */
export function resetCaseInputContinuityForTests(): void {
  caseMemo.clear();
  herbCountByTenant.clear();
  herbCountLoaded = false;
  if (herbCountSaveTimer) clearTimeout(herbCountSaveTimer);
  herbCountSaveTimer = undefined;
}
