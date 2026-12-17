import policy from "../data/tcm-aconite-family-policy.source.json" with { type: "json" };
import { preparedHerbNameBase, resolveGovernedTcmHerbIdentity } from "./tcm-herb-identity";

/**
 * 乌头类（川乌、草乌、附子及其炮制品）的同一份判据（第七十八轮，审查包 P1）。
 *
 * 2026-12-08 制川乌、制草乌从「须医生单独定量」改为按药典用量随成方基准自动给剂量。放开之前它们进不了处方，所以下面三件事
 * 从来不用管；放开之后都要有人管，而且要是同一个人管——加减、定稿、提示各写各的就会漏：
 *  · 加减不新增放开的这两味；处方里已有乌头类时也不再加同类（毒性按合计量累加，药典的上限是单味的）。
 *  · 同一张处方只留一味乌头类。
 *  · 未成年人不由系统给这两味定量。
 * 数据在 tcm-aconite-family-policy.source.json；这里不放词表。
 */
const FAMILY_BASES: ReadonlySet<string> = new Set(policy.familyBases);
const BASE_FORMULA_ONLY: ReadonlySet<string> = new Set(policy.baseFormulaOnly);
/** 身份目录解析不到原药的规格名（淡附片、熟附子…）。 */
const EXTRA_MEMBERS: Readonly<Record<string, string>> = policy.extraMembers;

/** 这味药属于乌头类时返回它的原药名（川乌/草乌/附子/乌头）；不是则 undefined。白附子（独角莲）、乌药、何首乌不是。 */
export function aconiteFamilyBase(name: string): string | undefined {
  const raw = String(name || "").trim();
  if (!raw) return undefined;
  const seen = new Set<string>();
  const canonical = (value: string) => {
    const resolved = resolveGovernedTcmHerbIdentity(value);
    return resolved.status === "ambiguous" ? "" : resolved.canonicalName || "";
  };
  const queue = [raw, canonical(raw)];
  while (queue.length) {
    const current = queue.shift()!;
    if (!current || seen.has(current)) continue;
    seen.add(current);
    if (FAMILY_BASES.has(current)) return current;
    if (EXTRA_MEMBERS[current]) return EXTRA_MEMBERS[current];
    const base = preparedHerbNameBase(current)?.base;
    if (base) queue.push(base, canonical(base));
  }
  return undefined;
}

/**
 * 这次放开的两味（制川乌、制草乌）：由主方带入——锁定成方的编制基准，或模型拟定的主方药味表（选项 B 按监管表放开，
 * 与制附子同样可由模型写入主方，剂量按药典上限核对）。随证加减不新增它们（aconiteAdditionBlocked）。
 */
export function isBaseFormulaOnlyAconite(name: string): boolean {
  const raw = String(name || "").trim();
  if (BASE_FORMULA_ONLY.has(raw)) return true;
  const resolved = resolveGovernedTcmHerbIdentity(raw);
  return resolved.status !== "ambiguous" && Boolean(resolved.canonicalName) && BASE_FORMULA_ONLY.has(resolved.canonicalName!);
}

/** 随证加减拟加这味药时该不该拦：放开的两味一律不经加减新增；处方里已有乌头类时不再加同类。 */
export function aconiteAdditionBlocked(herbName: string, candidateHerbNames: readonly string[]): boolean {
  if (isBaseFormulaOnlyAconite(herbName)) return true;
  return Boolean(aconiteFamilyBase(herbName)) && candidateHerbNames.some((name) => Boolean(aconiteFamilyBase(name)));
}

/** 未成年人（年龄已知且小于阈值）不由系统给放开的两味定量。年龄未知按成人。 */
export function aconiteWithheldForAge(herbName: string, ageYears: number | undefined): boolean {
  return typeof ageYears === "number" && Number.isFinite(ageYears) && ageYears < policy.minAutoDoseAgeYears && isBaseFormulaOnlyAconite(herbName);
}

/** 病历记有本人的这几类病时，放开的两味同样不由系统定量（人群代号与开方核对的人群表同一份）。 */
export const ACONITE_WITHHELD_POPULATIONS: readonly string[] = policy.withheldPopulations;

/** 放开的两味沿用附子的哪几类人群慎用提示（知识库里这两味只有妊娠、哺乳规则，同源的附子另有心血管病、老年人）。 */
export const ACONITE_INHERITED_CAUTION = { from: policy.inheritCautionsFrom, populations: policy.inheritCautionPopulations as readonly string[] };
