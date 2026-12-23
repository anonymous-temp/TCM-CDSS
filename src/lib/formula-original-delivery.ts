import { originalFormulaNameKey, originalFormulasNamed } from "./formula-original-composition";
import { deriveFormulaDelta } from "./m04-final-snapshot";
import { isEquivalentFormulaOpening, withOpeningMatchingFormulaName } from "./formula-analysis-review";
import { asRecord, asRecords, asText, type FormulaDelta } from "./m04-final-content-types";
import { originalHerbMatches } from "./tcm-formula-provenance";
import { SPECIAL_DECOCTION_ORDER } from "./herb-decoction-rules";
import { governedHerbPreparationPrefixes, preparedHerbNameBase } from "./tcm-herb-identity";

function verifiedEditNames(delta: FormulaDelta, finalHerbs: string[]) {
  const removed = new Set<string>();
  const added = new Set<string>();
  for (const base of delta.bases) {
    const original = originalFormulasNamed(base.name, base.book).find(entry => entry.book === base.book && entry.variant === base.variant);
    for (const change of delta.changes) {
      if (change.baseKey !== base.key || change.kind !== "removed" || !change.from) continue;
      removed.add(change.from);
      const ingredient = original?.herbs.find(herb => herb.written === change.from);
      // 原方行明确配对的原文名和基础名可指同一项删减。保留炮制差异，以及方中另有同类饮片的说明。
      if (ingredient && !ingredient.preparation && !finalHerbs.some(name => originalHerbMatches(ingredient.herb, name))) {
        removed.add(ingredient.herb);
      }
    }
  }
  for (const change of delta.changes) if (change.kind === "added" && change.to) added.add(change.to);
  return { removed, added };
}

const isDoseOrPrepAnnotation = (inner: string): boolean =>
  /\d|[克g两钱分]/iu.test(inner) ||
  /[捣打]碎/u.test(inner) ||
  SPECIAL_DECOCTION_ORDER.some((rule) => rule.pattern.test(inner)) ||
  governedHerbPreparationPrefixes().some((prefix) => inner.includes(prefix));

const stripParenAlias = (token: string): string =>
  token.replace(/[（(]([^（）()]{1,10})[）)]/gu, (match, inner: string) => (isDoseOrPrepAnnotation(inner) ? match : "")).trim();

function repeatsVerifiedChanges(sentence: string, names: ReturnType<typeof verifiedEditNames>): boolean {
  return sentence.split(/[，,]/u).every(clause => {
    const mention = /^[并另]?([去加])([^，,。；;]+)$/u.exec(clause.trim());
    if (!mention) return false;
    const verified = mention[1] === "去" ? names.removed : names.added;
    return mention[2].replace(/一味$/u, "").split("、").every(herb => {
      const raw = herb.trim();
      return verified.has(raw) || verified.has(stripParenAlias(raw));
    });
  });
}

/** Bind the public opening to the final name and versioned original composition. */
export function finalFormulaOpening(candidate: Record<string, unknown>, modifications: unknown = []): string {
  const name = asText(candidate.name);
  const analysis = withOpeningMatchingFormulaName(asText(candidate.formulaAnalysis), name).text;
  const label = originalFormulaNameKey(name);
  if (!analysis || label === name || !asRecords(candidate.herbs).length) return analysis;
  const declared = asRecords(candidate.baseFormulas);
  const source = asText(asRecord(candidate.formulaSource).source);
  const bases = declared.length ? declared : source.startsWith(`${label}：《`) ? [{ name: label, source }] : [];
  if (!bases.length || bases.map((base) => asText(base.name)).join("合") !== label) return analysis;
  // 开头只对照药味增删；药引的现用与否由煎服法交代。
  const delta = deriveFormulaDelta({ ...candidate, baseFormulas: bases, _formula: { modifications } }, { record: "", prior: {}, decoctionGuideNames: [] });
  if (delta.status !== "known") return analysis;
  // 去掉的药用现行药名写（原方表的原书写法「黄耆」「桑皮」照录会让人以为是另一味药；第六十五轮总指挥审查）。
  const entries = delta.bases.flatMap((base) => originalFormulasNamed(base.name, base.book)
    .filter((entry) => entry.book === base.book && (entry.variant || "") === (base.variant || "")));
  // 原书写法本就含现行名的（七孔猪蹄、酒大黄）照原书写，更具体；写法不同的旧名才换现行名。
  const currentName = (written: string | undefined) => {
    const herb = entries.flatMap((entry) => entry.herbs).find((item) => item.written === written)?.herb;
    return herb && written && !written.includes(herb) ? herb : written || "";
  };
  // 同一味药换了炮制规格（原方何首乌、本方制何首乌）：生制在知识库里分作两个身份，差量记成一去一加；开头写成「去何首乌，加制何首乌」，
  // 再投影一次时炮制改名又把「去…何首乌」改成「去…制何首乌」，与药表相反（第六十五轮百例 d077）。写成括注「原方作X，本方用Y」，与原方说明同一写法。
  const removedNames = delta.changes.filter((change) => change.kind === "removed").map((change) => currentName(change.from));
  const addedNames = delta.changes.filter((change) => change.kind === "added").flatMap((change) => change.to ? [change.to] : []);
  const preparationPairs: Array<[string, string]> = [];
  for (const added of addedNames) {
    const base = preparedHerbNameBase(added)?.base;
    const removed = base ? removedNames.find((name) => name === base && !preparationPairs.some(([taken]) => taken === name)) : undefined;
    if (removed) preparationPairs.push([removed, added]);
  }
  const parts = [
    ["去", removedNames.filter((name) => !preparationPairs.some(([removed]) => removed === name))],
    ["加", addedNames.filter((name) => !preparationPairs.some(([, added]) => added === name))],
  ] as const;
  const preparationNote = preparationPairs.length
    ? `（原方作${preparationPairs.map(([removed]) => removed).join("、")}，本方用${preparationPairs.map(([, added]) => added).join("、")}）`
    : "";
  if (!parts.some(([, names]) => names.length) && !preparationNote) return analysis;
  const names = verifiedEditNames(delta, asRecords(candidate.herbs).map(herb => asText(herb.name)));
  // 开头要列的这几味本身就算核过的：原方写「熟地」、开头写现行名「熟地黄」，方里另有生地黄时上面那一步不认「熟地黄」，
  // 模型接着写的「去熟地黄、枸杞子，加…」就跟在同一份清单后面又说一遍（第一一四轮，左归饮加减）。
  for (const item of removedNames) names.removed.add(item);
  for (const item of addedNames) names.added.add(item);
  const identity = `本方以${label}为基础加减`;
  let rest = analysis;
  const editsText = parts.flatMap(([verb, list]) => list.length ? [verb + [...new Set(list)].join("、")] : []).join("，");
  const fullOpening = `本方以${label}为基础${editsText ? `，${editsText}` : ""}${preparationNote}。`;
  const based = `本方以${label}为基础`;
  if (rest.startsWith(fullOpening)) rest = rest.slice(fullOpening.length);
  else if (rest.startsWith(identity)) rest = rest.slice(identity.length).replace(/^[，,。；;：:]\s*/u, "");
  // 已经是本函数写过的开头（「本方以X为基础，去…」）：去掉前缀再核一遍，不叠两层（幂等）。
  else if (rest.startsWith(`${based}，`) || rest.startsWith(`${based}。`)) rest = rest.slice(based.length + 1);
  // 核过的原方与药表共同决定加去。旧草稿只复述这份清单、或说明为何改投自拟方的首句不能跟在成方之后。
  // 逐句保留有配伍依据的加减解释，以及单独的用药注意事项。
  for (let leading; (leading = /^([^。；;]+)(?:[。；;]|$)/u.exec(rest));) {
    const sentence = leading[1].trim();
    if (sentence !== `本方以${name}` && sentence !== `本方用${label}原方` && sentence !== `参照${label}化裁` &&
      !isEquivalentFormulaOpening(sentence, label) &&
      !repeatsVerifiedChanges(sentence, names) && !/改[以为用]自拟方$|^(?:加味|加减|化裁)$/u.test(sentence)) break;
    rest = rest.slice(leading[0].length);
  }
  // 模型接着那一句已经写了某味的加或去和理由（「加枸杞子以增养肝明目之力」）：开头不再列这一味，免得同一加减说两遍
  //（第六十五轮：开头改写放宽到只有出处时也触发后，补肝汤一例成了「…为基础，加枸杞子。加枸杞子以增…」）。
  // 只在那一句本身就是加去说明、且开头要列的每一味都被它原样交代时合并（只留模型那句，剂量、理由照留）；
  // 有一味对不上（写了炒白术而药表是白术、带「若便溏」条件、加去方向相反）就两句都留，照第六十二轮口径保住差别。
  const head = /^[^。；;]*/u.exec(rest)?.[0] || "";
  const listedBy = (verb: string) => head.split(/[，,]/u).map((clause) => clause.trim().replace(/^[并另]/u, "")).filter((clause) => clause.startsWith(verb))
    .flatMap((clause) => clause.slice(verb.length).split("、").map((name) => stripParenAlias(name.replace(/[以（(为之而].*$/u, "").trim())));
  // 同一味的原书写法与现行名都算（模型写「去猪蹄」即交代了原方的「七孔猪蹄」）。
  const baseOf = (name: string) => entries.flatMap((entry) => entry.herbs).find((item) => item.written === name)?.herb || name;
  const allRestated = /^[并另]?[加去]/u.test(head) && parts.every(([verb, list]) => list.every((herb) => listedBy(verb).some((name) => name === herb || name === baseOf(herb))));
  if (allRestated && !preparationNote) return `本方以${label}为基础，${rest.replace(/^[并另]/u, "")}`;
  return `${fullOpening}${rest}`;
}

