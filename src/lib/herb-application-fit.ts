import indicationsJson from "../data/tcm-herb-application-indications.json" with { type: "json" };
import { getTcmHerbDoseLimit, getTcmHerbGenerationSafetyProfile, isCommonTcmHerbName } from "./tcm-knowledge";
import { canonicalTcmHerbIdentity } from "./diagnosis-stage-contract";
import natureJson from "../data/tcm-nature-lexicon.json";
import fitJson from "../data/herb-application-fit.source.json";
import { governedTcmLocationsInText } from "./clinical-governance-tables";
import { herbApplicationUses, herbTreatsFinding, usesForFinding, type HerbApplicationUse } from "./herb-application-indications";

/**
 * 随证加减的药是不是教材写明治这个表现、且用在相符的证候下（2026-11-29 第六十六轮 B2 接线）。
 *
 * 甲方点名过的错（「头晕目眩加白芍」「瘙痒加鸡血藤」「头晕加白芷」）都是把一味药的通用功效安到一个它在《中药学》【应用】里不治的表现上，
 * 或在不相符的证候下用（白芍治的是肝阳上亢之头痛眩晕、血虚之眩晕心悸）。【应用】已离线拆成「证候/病机 + 症状」
 *（tcm-herb-application-indications.json，逐字出自教材），这里只回答两件事：
 *  · 这味药的哪些用法治这个表现（herbTreatsFinding）；
 *  · 这些用法写明的证候与本例的证名、病性、病位是否相符：用法写了病性（血虚、风寒…），本例的病性都要有；写了脏腑（肝、肺…），本例要涉及其一。
 *    用法没写证候的（教材未限定）算相符。合称病性（气血两虚）按数据表拆成单项再比。
 * 不判断药症以外的事（剂量、禁忌、十八反、重复用药都在编译层）。
 */

type NatureEntry = { id: string; canonical: string; aliases: string[] };
const NATURE_FORMS = [
  ...(natureJson.entries as NatureEntry[]).flatMap((entry) => [entry.canonical, ...entry.aliases].map((form) => ({ form, id: entry.id }))),
  ...fitJson.extraNatureForms,
]
  .filter(({ form }) => form)
  .sort((a, b) => b.form.length - a.form.length);
const GENERIC_NATURE_IDS = new Set(["deficiency", "excess"]);
const COMPOUNDS = fitJson.compoundDeficiency.slice().sort((a, b) => b.form.length - a.form.length);

function expanded(text: string): string {
  let value = String(text || "");
  for (const { form, parts } of COMPOUNDS) value = value.split(form).join(`${form}（${parts.join("、")}）`);
  return value;
}

/** 文字里出现的病性（受治理病性表的规范 id），最长匹配优先，已匹配的字不再参与短匹配。 */
export function natureIdsInText(text: string): Set<string> {
  let value = expanded(text);
  const ids = new Set<string>();
  for (const { form, id } of NATURE_FORMS) {
    if (!value.includes(form)) continue;
    ids.add(id);
    value = value.split(form).join("　");
  }
  return ids;
}

function locationIdsInText(text: string): Set<string> {
  return new Set(governedTcmLocationsInText(text).map((entry) => entry.canonical));
}

export type CaseSyndromeContext = { syndromeText: string };

/** 用法写明的证候与本例是否相符。 */
export function usePatternFitsCase(pattern: string | null, context: CaseSyndromeContext): boolean {
  if (!pattern) return true;
  // 泛称的「虚」「实」不作要求：用法写「实热」时本例写「胃热炽盛」也算相符。
  const natures = new Set([...natureIdsInText(pattern)].filter((id) => !GENERIC_NATURE_IDS.has(id)));
  const locations = locationIdsInText(pattern);
  if (!natures.size && !locations.size) return true;
  const caseNatures = natureIdsInText(context.syndromeText);
  const caseLocations = locationIdsInText(context.syndromeText);
  if ([...natures].some((id) => !caseNatures.has(id))) return false;
  if (locations.size && ![...locations].some((id) => caseLocations.has(id))) return false;
  return true;
}

export type HerbFindingVerdict =
  | { status: "indicated"; uses: readonly HerbApplicationUse[] }
  | { status: "pattern_mismatch"; uses: readonly HerbApplicationUse[] }
  | { status: "not_indicated" }
  | { status: "unknown_herb" };

/**
 * 这味药治不治这个表现、证候合不合（unknown_herb：教材表里没有这味药，不作判断）。只供离线统计与测试：在上一轮 913 条交付加减上回放，
 * not_indicated 占 69%（多是写法不同：纳差／食少、大便溏薄／溏泻），pattern_mismatch 的 95 条里大半是字面比不上（胃热／胃火、
 * 脾胃虚弱／脾胃气滞、脾阳虚／气虚），所以服务端不据此删行，只把教材用法交给写加减与复核的模型（herbApplicationUsesText）。
 */
export function herbIndicatedForFinding(herbName: string, finding: string, context: CaseSyndromeContext): HerbFindingVerdict {
  if (!herbApplicationUses(herbName).length) return { status: "unknown_herb" };
  return applicationsVerdict(herbTreatsFinding(herbName, finding), context);
}

function applicationsVerdict(uses: readonly HerbApplicationUse[], context: CaseSyndromeContext): HerbFindingVerdict {
  if (!uses.length) return { status: "not_indicated" };
  const fitting = uses.filter((use) => usePatternFitsCase(use.pattern, context));
  return fitting.length ? { status: "indicated", uses: fitting } : { status: "pattern_mismatch", uses };
}

// ─── 候选清单：给写加减的模型看的「治这个表现、证候相符」的药 ───────────────────────────────────

const TABLE_HERBS = Object.keys((indicationsJson as { herbs: Record<string, unknown> }).herbs);

export type FindingCandidates = { finding: string; herbs: Array<{ herb: string; pattern: string | null; quote: string }> };

/**
 * 每个表现列出教材【应用】写明治它、证候与本例相符的药（至多 perFinding 味）：方中已有的（同一身份）不列，没有药典用量的、有毒的不列，常用药在前。
 * 只作写加减时的参考与核对依据，不替模型选药。
 */
export function textbookModificationCandidates(findings: readonly string[], context: CaseSyndromeContext, formulaHerbs: readonly string[], perFinding = 5): FindingCandidates[] {
  const terms = [...new Set(findings.map((item) => String(item || "").trim()).filter(Boolean))];
  if (!terms.length) return [];
  const present = new Set(formulaHerbs.map((name) => canonicalTcmHerbIdentity(name)));
  // 主方排重、用量和毒性只由药名与治理表决定，保留原始表序。各病历的匹配结果仅在本次查找内复用。
  const eligible = TABLE_HERBS.filter(herb => !present.has(canonicalTcmHerbIdentity(herb)) &&
    getTcmHerbDoseLimit(herb) && !getTcmHerbGenerationSafetyProfile(herb).isToxic);
  const out: FindingCandidates[] = [];
  for (const finding of terms) {
    const herbs: FindingCandidates["herbs"] = [];
    const matching = usesForFinding(finding);
    for (const herb of eligible) {
      const verdict = applicationsVerdict(matching(herb), context);
      if (verdict.status !== "indicated") continue;
      herbs.push({ herb, pattern: verdict.uses[0].pattern, quote: verdict.uses[0].quote });
    }
    herbs.sort((a, b) => Number(isCommonTcmHerbName(b.herb)) - Number(isCommonTcmHerbName(a.herb)));
    if (herbs.length) out.push({ finding, herbs: herbs.slice(0, perFinding) });
  }
  return out;
}

/** 这味药在《中药学》【应用】里的用法，按「证候：症状」逐条写（证候未写的只列症状），供模型核对药症与证候；表里没有返回空数组。 */
export function herbApplicationUsesText(herbName: string, max = 12): string[] {
  const lines = herbApplicationUses(herbName).flatMap((entry) => entry.uses.map((use) => `${use.pattern ? `${use.pattern}：` : ""}${use.symptoms.join("、")}`));
  return [...new Set(lines)].slice(0, max);
}
