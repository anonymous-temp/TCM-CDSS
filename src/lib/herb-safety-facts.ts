// 药名身份与十八反配对的服务端核对结果（医生页面用；本文件不读任何知识表）。
//
// 2026-12-13 前端减重：药名身份归一（tcm-herb-identity 等约 4MB）与十八反配对（tcm-knowledge 约 3.4MB）不再打进页面，
// 改由受保护的内部路由 /api/tcm-knowledge/herb-safety-facts 用服务端同一份实现算出。约束：
//   1. 结果只认与请求药名清单逐字、逐位一致的响应（名单回显不一致、版本不对、字段多一个少一个都丢弃）；
//   2. 未取到结果、请求失败、断网、响应不合规时一律是「未核对」，不是「无配对」：
//      警示分级按不可执行处理（clinical-warning-core.HERB_PAIR_UNVERIFIED_REASON），工作台不提交审方；
//   3. 缓存按药名清单本身做键，与租户、病例无关（结果只是药名的确定性函数，不含病历内容）。

import type { HerbPairEvidence, HerbPairFinding } from "./clinical-warning-core";
import { UNVERIFIED_HERB_PAIRS } from "./clinical-warning-core";

export const HERB_SAFETY_FACTS_VERSION = "tcm-herb-safety-facts-v1" as const;
export const HERB_SAFETY_FACTS_PATH = "/api/tcm-knowledge/herb-safety-facts";
export const HERB_SAFETY_FACTS_MAX_NAMES = 200;
export const HERB_SAFETY_FACTS_MAX_NAME_CHARS = 64;
const HERB_SAFETY_FACTS_MAX_PAIRS = 1000;
const CACHE_LIMIT = 64;

export type HerbSafetyFacts = {
  version: typeof HERB_SAFETY_FACTS_VERSION;
  names: string[];
  identities: string[];
  pairs: HerbPairFinding[];
};

/** 请求药名清单是否在受理范围内；不在范围内的清单永远拿不到核对结果（保守为「未核对」）。 */
export function herbSafetyFactsNamesAcceptable(names: unknown): names is string[] {
  return Array.isArray(names) && names.length >= 1 && names.length <= HERB_SAFETY_FACTS_MAX_NAMES &&
    names.every((name) => typeof name === "string" && name.length <= HERB_SAFETY_FACTS_MAX_NAME_CHARS);
}

const record = (value: unknown): Record<string, unknown> | undefined =>
  value != null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const exactKeys = (row: Record<string, unknown>, keys: string[]) =>
  Object.keys(row).length === keys.length && keys.every((key) => Object.hasOwn(row, key));
const boundedText = (value: unknown, max: number): value is string => typeof value === "string" && value.length <= max;

/** 严格解析：必须逐字回显请求清单，其余任何偏差都返回 undefined。 */
export function parseHerbSafetyFacts(value: unknown, requestedNames: readonly string[]): HerbSafetyFacts | undefined {
  const row = record(value);
  if (!row || !exactKeys(row, ["version", "names", "identities", "pairs"]) || row.version !== HERB_SAFETY_FACTS_VERSION) return undefined;
  const { names, identities, pairs } = row;
  if (!Array.isArray(names) || names.length !== requestedNames.length ||
    !names.every((name, index) => name === requestedNames[index])) return undefined;
  if (!Array.isArray(identities) || identities.length !== names.length ||
    !identities.every((identity) => boundedText(identity, 200))) return undefined;
  if (!Array.isArray(pairs) || pairs.length > HERB_SAFETY_FACTS_MAX_PAIRS) return undefined;
  const parsedPairs: HerbPairFinding[] = [];
  for (const pair of pairs) {
    const item = record(pair);
    if (!item || !exactKeys(item, ["leftDrug", "rightDrug", "category", "basis"]) ||
      !boundedText(item.leftDrug, 64) || !item.leftDrug || !boundedText(item.rightDrug, 64) || !item.rightDrug ||
      !boundedText(item.category, 200) || !boundedText(item.basis, 600)) return undefined;
    parsedPairs.push({ leftDrug: item.leftDrug, rightDrug: item.rightDrug, category: item.category, basis: item.basis });
  }
  return { version: HERB_SAFETY_FACTS_VERSION, names: [...names], identities: [...identities] as string[], pairs: parsedPairs };
}

const keyOf = (names: readonly string[]) => JSON.stringify(names);
const cache = new Map<string, HerbSafetyFacts>();
const inFlight = new Map<string, Promise<HerbSafetyFacts | undefined>>();
const listeners = new Set<() => void>();

function remember(facts: HerbSafetyFacts): void {
  const key = keyOf(facts.names);
  cache.delete(key);
  cache.set(key, facts);
  while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
  for (const listener of [...listeners]) {
    try { listener(); } catch { /* 订阅方自身异常不影响缓存 */ }
  }
}

export function cachedHerbSafetyFacts(names: readonly string[]): HerbSafetyFacts | undefined {
  return cache.get(keyOf(names));
}

/** 十八反配对：少于两味药不可能成对（与服务端实现一致）；否则只有逐字对应的服务端结果才算核对过。 */
export function verifiedHerbPairs(names: readonly string[]): HerbPairEvidence {
  if (names.length < 2) return [];
  return cachedHerbSafetyFacts(names)?.pairs ?? UNVERIFIED_HERB_PAIRS;
}

/**
 * 药名身份函数：只回答这份已核对清单里的药名，清单外的药名抛错（调用方据此放弃本次写回，
 * 不得退回到「按字面同名」之类的弱判据）。
 */
export function verifiedHerbIdentity(names: readonly string[]): ((name: string) => string) | undefined {
  const facts = cachedHerbSafetyFacts(names);
  if (!facts) return undefined;
  const byName = new Map<string, string>();
  facts.names.forEach((name, index) => byName.set(name, facts.identities[index]));
  return (name: string) => {
    if (!byName.has(name)) throw new Error("herb_identity_unverified");
    return byName.get(name) as string;
  };
}

export function subscribeHerbSafetyFacts(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export type HerbSafetyFactsTransport = (body: string, signal?: AbortSignal) => Promise<{ ok: boolean; body: unknown }>;

/** 取核对结果；失败、超时、响应不合规一律返回 undefined（调用方按「未核对」处理）。 */
export async function requestHerbSafetyFacts(
  names: readonly string[],
  transport: HerbSafetyFactsTransport,
  signal?: AbortSignal,
): Promise<HerbSafetyFacts | undefined> {
  if (!herbSafetyFactsNamesAcceptable(names)) return undefined;
  const requested = [...names];
  const cached = cachedHerbSafetyFacts(requested);
  if (cached) return cached;
  const key = keyOf(requested);
  const pending = inFlight.get(key);
  if (pending && !signal) return pending;
  const run = (async () => {
    try {
      const response = await transport(JSON.stringify({ names: requested }), signal);
      if (!response.ok) return undefined;
      const facts = parseHerbSafetyFacts(response.body, requested);
      if (facts) remember(facts);
      return facts;
    } catch {
      return undefined;
    }
  })();
  if (!signal) {
    inFlight.set(key, run);
    void run.finally(() => { if (inFlight.get(key) === run) inFlight.delete(key); });
  }
  return run;
}

/** 仅测试用：清空页面内缓存。 */
export function resetHerbSafetyFactsForTest(): void {
  cache.clear();
  inFlight.clear();
}
