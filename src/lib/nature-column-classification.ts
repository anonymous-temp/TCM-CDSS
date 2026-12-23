import natureJson from "../data/tcm-nature-lexicon.json";
import policy from "../data/pathogenesis-columns.source.json";

const ROOT = new RegExp(policy.classification.rootPattern, "u");
const BRANCH = new RegExp(policy.classification.branchPattern, "u");
const EMPTY = new Set(policy.classification.emptyLabels);
const entries = natureJson.entries;
const SINGLE_NATURE_TERMS = new Set(entries.filter((entry) => entry.canonical.length === 1 &&
  (entry.kind === "pathogen" || entry.kind === "pathological_product")).map((entry) => entry.canonical));

/** 总览只去掉已被同栏复合词完整列出的单字；分栏单独列出的病性保留。 */
export function omitRepeatedNatureComponents(nature: Record<string, unknown>): void {
  if (!Array.isArray(nature.items)) return;
  const columns = new Set([
    ...(Array.isArray(nature.rootDeficiency) ? nature.rootDeficiency : []),
    ...(Array.isArray(nature.branchExcess) ? nature.branchExcess : []),
  ]);
  const covered = new Set<string>();
  for (const item of nature.items) {
    if (typeof item === "string" && item.length > 1 && columns.has(item) && [...item].every((char) => SINGLE_NATURE_TERMS.has(char))) {
      for (const char of item) covered.add(char);
    }
  }
  nature.items = [...new Set(nature.items)].filter((item) => !covered.has(item) || columns.has(item));
}

const STANDALONE = new Set([...policy.classification.standaloneLabels, ...entries.flatMap((entry) => [entry.canonical, ...entry.aliases])]);
export function natureItemDeficiencyOrExcess(item: string): "root" | "branch" | undefined {
  const value = String(item || "").normalize("NFKC").trim();
  if (!value || EMPTY.has(value)) return undefined;
  if (ROOT.test(value) || policy.classification.rootExactNames.includes(value)) return "root";
  const hits = entries.filter((entry) => [entry.canonical, ...entry.aliases].some((name) => value.includes(name)))
    .sort((a, b) => b.canonical.length - a.canonical.length);
  if (hits.some((entry) => entry.kind === "deficiency" || policy.classification.rootIds.includes(entry.id))) return "root";
  return BRANCH.test(value) || hits.some((entry) => policy.classification.branchKinds.includes(entry.kind)) ? "branch" : undefined;
}

/** Preserve authored labels, including column-only labels; move every recognized item to its governed side. */
export function classifyNatureColumns(nature: Record<string, unknown>): void {
  const list = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && Boolean(item.trim()) && !EMPTY.has(item.trim())).map((item) => item.trim()) : [];
  const authoredItems = list(nature.items);
  const roots = list(nature.rootDeficiency), branches = list(nature.branchExcess);
  const columns = [...roots, ...branches];
  const items = [...new Set([...authoredItems, ...columns])];
  // A detailed column phrase (风寒外束) may cover an item (寒); it must not become a mechanism sentence in items.
  nature.items = [...new Set([...authoredItems, ...columns.filter((item) => STANDALONE.has(item))])];
  nature.rootDeficiency = [...new Set([...roots.filter((item) => natureItemDeficiencyOrExcess(item) === "root"), ...items.filter((item) => natureItemDeficiencyOrExcess(item) === "root")])].filter((item, _, all) => !all.some((other) => other !== item && other.includes(item)));
  nature.branchExcess = [...new Set([...branches.filter((item) => natureItemDeficiencyOrExcess(item) === "branch"), ...items.filter((item) => natureItemDeficiencyOrExcess(item) === "branch")])].filter((item, _, all) => !all.some((other) => other !== item && other.includes(item)));
  nature.rootDeficiency = withoutDerivedRootItems(nature.rootDeficiency as string[]);
}

const DERIVED_ROOT_ITEMS = (policy.classification.derivedRootItems || []) as Array<{ item: string; parents: string[] }>;
/** 本虚栏里由同栏另一条派生的病性（虚火、虚热←阴虚；虚寒←阳虚）不单列：数据与依据见 pathogenesis-columns.source.json。 */
export function withoutDerivedRootItems(roots: readonly string[]): string[] {
  return roots.filter((item) => !DERIVED_ROOT_ITEMS.some((row) => row.item === item &&
    roots.some((other) => other !== item && row.parents.some((parent) => other.includes(parent)))));
}

const MECHANISM_ITEM = new RegExp(policy.classification.mechanismItemPattern, "u");
const EXTERIOR_ITEM = new RegExp(policy.classification.exteriorPathogenPattern, "u");
const EXTERIOR_SYNDROME_NAME = new RegExp(policy.classification.exteriorSyndromeNamePattern, "u");
const EXTERIOR_LABEL: string = policy.classification.exteriorPathogenLabel;
const ELEMENT_KINDS = new Set<string>([...policy.classification.branchKinds, "deficiency"]);

type MechanismItemLabel = { pattern: string; label: string; onlyWhenAlone?: boolean };
type ConvertedNatureItems = { labels: string[]; whenAlone: string[]; unrecognized: string[] };

/** keepDetailed：本虚、标实两栏用——句子里写着具体病性、又分得清虚实的（「风寒外束」「湿郁化热」）照模型写的留着，不拆成单字。 */
function convertedNatureItems(items: readonly string[], keepDetailed = false): ConvertedNatureItems {
  const out: string[] = [];
  const whenAlone: string[] = [];
  const unrecognized: string[] = [];
  const push = (value: string) => { if (value && !out.includes(value)) out.push(value); };
  for (const raw of items) {
    const item = String(raw || "").normalize("NFKC").trim();
    if (!item) continue;
    if (!MECHANISM_ITEM.test(item)) { push(item); continue; }
    // 词表里收为别名的机理说法（「气机不畅」「气机郁滞」是气滞的别名）写成规范名；规范名、独立条目照留。
    if (STANDALONE.has(item)) { push(entries.find((entry) => entry.canonical !== item && entry.aliases.includes(item))?.canonical || item); continue; }
    if (EXTERIOR_ITEM.test(item)) { push(EXTERIOR_LABEL); continue; }
    const named = entries.filter((entry) => ELEMENT_KINDS.has(entry.kind) && [entry.canonical, ...entry.aliases].some((name) => item.includes(name)))
      .map((entry) => entry.canonical).filter((label, _, all) => !all.some((other) => other !== label && other.includes(label)));
    // 词表认不出的单字写法（「痰瘀痹阻」的瘀）按证名用的同一张表补，不能换着换着把血瘀丢了。
    const labels = [...named, ...natureLabelsNamedBySyndromeMissingFrom(item, named)];
    if (labels.length > 0) { (keepDetailed && natureItemDeficiencyOrExcess(item) ? [item] : labels).forEach(push); continue; }
    // 病性词表认不出、但句子本身就是一种气机失常的（「肺气上逆」「胃气上逆」）：按闭集写成对应的病性词（气逆）。
    // 第五十九轮生产重测 R025：病性栏只有「肺气上逆」，本虚、标实两栏都是空的。
    const mapped = (policy.classification.mechanismItemLabels as MechanismItemLabel[]).find((row) => new RegExp(row.pattern, "u").test(item));
    if (!mapped) unrecognized.push(item);
    else if (!mapped.onlyWhenAlone) push(mapped.label);
    else if (!whenAlone.includes(mapped.label)) whenAlone.push(mapped.label);
  }
  // 已有具体的邪气（风、寒、湿、热…）时不再并列笼统的「外邪」。
  const specific = out.filter((item) => item !== EXTERIOR_LABEL && natureItemDeficiencyOrExcess(item) === "branch");
  return { labels: specific.length > 0 ? out.filter((item) => item !== EXTERIOR_LABEL) : out, whenAlone, unrecognized };
}

/**
 * 病性栏里写成机理句的条目换成它所含的病性词（第五十九轮，r1077 百例阅卷「病性栏写的不是病性、标实为无」）：
 * 「外邪袭表」「外邪犯胃」「外感」→「外邪」；「湿郁化热」→「湿」「热」；规范病性词与本虚类短语不动。
 * 认不出病性词的机理句（「心神不宁」）：栏里还有别的条目时去掉，否则原样留着，不让病性栏变空。
 */
export function natureItemsWithoutMechanismPhrases(items: readonly string[]): string[] {
  const { labels, whenAlone, unrecognized } = convertedNatureItems(items);
  return labels.length > 0 ? labels : whenAlone.length > 0 ? whenAlone : unrecognized;
}

/** 病性、本虚、标实三栏一起换：「经络不通」「气机失调」只在三栏都没有具体病性时才写成气滞，免得一栏有、另一栏没有（第一一四轮）。 */
export function natureColumnsWithoutMechanismPhrases(nature: Record<string, unknown>): void {
  const columns = (["items", "rootDeficiency", "branchExcess"] as const).filter((key) => Array.isArray(nature[key]))
    .map((key) => ({ key, ...convertedNatureItems((nature[key] as unknown[]).filter((item): item is string => typeof item === "string"), key !== "items") }));
  const anyLabel = columns.some((column) => column.labels.length > 0);
  for (const { key, labels, whenAlone, unrecognized } of columns) {
    nature[key] = labels.length > 0 ? labels : !anyLabel && whenAlone.length > 0 ? whenAlone : unrecognized;
  }
}

/** 证名自带、病性栏却没有的病性词（证名寒湿而病性只列湿；兼证肺脾气虚而本虚为无）。existing 是病性栏现有的全部条目。 */
export function natureLabelsNamedBySyndromeMissingFrom(syndromeNames: string, existing: readonly string[]): string[] {
  const names = String(syndromeNames || "").normalize("NFKC");
  const out: string[] = [];
  for (const row of policy.classification.syndromeNameNatureElements as Array<{ chars: string[]; label: string; deficiencyContextPattern?: string; deficiencyLabel?: string }>) {
    if (!row.chars.some((char) => names.includes(char))) continue;
    if (existing.some((item) => row.chars.some((char) => item.includes(char)))) continue;
    out.push(row.deficiencyContextPattern && row.deficiencyLabel && new RegExp(row.deficiencyContextPattern, "u").test(names) ? row.deficiencyLabel : row.label);
  }
  return out;
}

/** 证名写的是外感表证（犯表、束表、表证、外感、外邪…；受治理写法见 pathogenesis-columns.source.json）。 */
export function exteriorSyndromeName(syndromeName: string): boolean {
  return EXTERIOR_SYNDROME_NAME.test(String(syndromeName || ""));
}

/** 证名是外感表证而没有点名风寒湿热的（外邪犯肺证、外感表证）：病性栏为空时按「外邪」写。 */
export function exteriorSyndromeNatureLabel(syndromeNames: string): string | undefined {
  return EXTERIOR_SYNDROME_NAME.test(String(syndromeNames || "")) ? EXTERIOR_LABEL : undefined;
}

/** 名称里没有写着寒热虚实、痰湿瘀这类病性（肺气上逆、气机郁滞、胃气不和）；脾虚气滞、寒凝气滞、气滞血阻都不算。 */
function namesNoOtherNature(names: string): boolean {
  return natureItemDeficiencyOrExcess(names) !== "root" && natureLabelsNamedBySyndromeMissingFrom(names, []).length === 0 && !exteriorSyndromeName(names);
}

/**
 * 只说了气机失常的证名或病性词对应的病性（气机失调→气滞，肺气上逆→气逆）；另写着别的病性的返回 undefined，免得只补出半边（第一一四轮）。
 * 病性三栏都空时按证名写回，见 withAxisBookkeepingFromFinalContent。
 */
export function functionalSyndromeNatureLabel(name: string): string | undefined {
  const value = String(name || "").normalize("NFKC");
  if (!namesNoOtherNature(value)) return undefined;
  return (policy.classification.functionalSyndromeNatureLabels as Array<{ pattern: string; label: string }>).find((row) => new RegExp(row.pattern, "u").test(value))?.label;
}

/**
 * 撤证素把整栏撤空时照留的功能失常词：模型写了气滞、气逆，而证名没有别的病性可写（「胃气不和证」配一个空病性栏自相矛盾）。
 * 证名自带病性的（风寒袭肺、肺气虚）返回空，由交付前收口按证名写；合写条目（气滞血瘀、痰气郁结）里已判不成立的痰、瘀不带回来。
 */
export function functionalNatureItemsToKeep(syndromeNames: string, items: readonly string[]): string[] {
  if (!namesNoOtherNature(String(syndromeNames || "").normalize("NFKC"))) return [];
  return [...new Set(items.map((item) => functionalSyndromeNatureLabel(item)).filter((label): label is string => Boolean(label)))];
}

/** 分析里写明了外感邪气：病性列着外邪、风一类，或有一小句说外邪、风邪、犯表（否认、待定、拿来区分的不算）。 */
export function statesExteriorPathogen(natures: readonly string[], analysis: string): boolean {
  const modality = new RegExp(`${policy.assertionModalityPattern}|无|非|除外|排除|区分|鉴别`, "u");
  return natures.some((item) => EXTERIOR_ITEM.test(item) || /^风[寒热湿燥邪]?$/u.test(item.trim())) ||
    String(analysis || "").split(/[，,；;。]/u).some((clause) => exteriorSyndromeName(clause) && !modality.test(clause));
}

/** 证名自带、病位栏却没有的脏腑（证名脾肾阳虚而病位只列脾、肠）。 */
export function organsNamedBySyndromeMissingFrom(syndromeNames: string, existing: readonly string[]): string[] {
  const names = String(syndromeNames || "").normalize("NFKC");
  return (policy.classification.syndromeNameOrgans as string[]).filter((organ) => names.includes(organ) && !existing.some((item) => item.includes(organ)));
}

/** Resolve a bare temperature label only when the authored mechanism qualifies it and no named syndrome requires an independent pathogen. */
export function qualifyDeficiencyTemperature(nature: Record<string, unknown>, syndrome: string, mechanism: string): void {
  const roots = Array.isArray(nature.rootDeficiency) ? nature.rootDeficiency : [];
  const branches = Array.isArray(nature.branchExcess) ? nature.branchExcess : [];
  for (const row of policy.classification.syndromeNameNatureElements) {
    if (!row.deficiencyLabel || !row.deficiencyContextPattern || !roots.length) continue;
    const virtual = row.deficiencyLabel;
    const qualifier = new RegExp(row.deficiencyContextPattern, "u");
    const forms = policy.nonExcessForms.filter(form => row.chars.some(char => form.includes(char)) && qualifier.test(form));
    const explains = [mechanism, ...roots.filter((label): label is string => typeof label === "string")].some(source => source.split(/[。；，、]/u).some(clause =>
      !new RegExp(policy.assertionModalityPattern, "u").test(clause) && forms.some(form => clause.includes(form))));
    const otherNamed = syndrome.split("、").some(name => row.chars.some(char => name.includes(char)) && !qualifier.test(name));
    if (!explains || otherNamed) continue;
    const generic = branches.filter(label => typeof label === "string" && [...label].every(char => row.chars.includes(char)));
    if (!generic.length) continue;
    nature.branchExcess = (nature.branchExcess as unknown[]).filter(label => !generic.includes(label));
    nature.items = [...new Set([...(Array.isArray(nature.items) ? nature.items : []).filter(label => !generic.includes(label)), virtual])];
    classifyNatureColumns(nature);
  }
}
