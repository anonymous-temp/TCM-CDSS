/**
 * v2 辨证阶段的按病知识包（2026-12-13 重做阶段四）。
 *
 * v1 让模型先写、写完由代码改：改证名（教材名、国标名）、重算治则、补鉴别、按诊断标准把西医名改成待查。v2 不再事后改字，
 * 改为写之前把本例用得上的知识挑给模型：
 *   · 中医：教材病证候选（与 v1 同一个函数 buildM03KnowledgeSections 选出，表中各列原文不变）、本例可用的规范证名、治则闭集、经典方检索；
 *   · 西医：本例候选病名的诊断标准要点（受治理要点表 western-diagnostic-criteria.source.json）、病历写明的既往确诊病与本次主诉的对应。
 * 只挑知识、不读模型输出、不改任何结论。闭集的判据与核对（m03-v2-review.server.ts）用同一组导出函数，不另写一份。
 */
import { NATIONAL_TREATMENT_PRINCIPLES, UMBRELLA_TREATMENT_PRINCIPLES } from "./diagnosis-visible-summary";
import { GOVERNED_NEUTRAL_SYNDROME_NAMES, governedSyndromeName } from "./clinical-terminology";
import { textbookPromptCandidates, textbookDiseaseWesternEquivalents, type TextbookCaseInput, type TextbookCandidateDisease } from "./tcm-textbook-syndromes";
import { westernCriteriaEntry, type WesternCriteriaEntry } from "./western-criteria-table";
import type { HistoryStatedTextbookDisease } from "./history-stated-textbook-disease";

/** 国标治则（GB/T 16751.3 第 3 章）里可以单独下给本例的条目：去掉类目名「正治法」「反治法」和只作总纲的预防、三因条目（调理阴阳保留，中性证名用它）。 */
const CATEGORY_HEADINGS: ReadonlySet<string> = new Set(["正治法", "反治法"]);
export function v2TreatmentPrincipleTerms(): readonly string[] {
  return NATIONAL_TREATMENT_PRINCIPLES.filter((term) => !CATEGORY_HEADINGS.has(term) && (!UMBRELLA_TREATMENT_PRINCIPLES.has(term) || term === "调理阴阳"));
}

/**
 * 接口文档 V2.35：治则只写国标术语，一条为主、至多两条，不带括号。下发 schema 收成一条（enum，两种严格模式都认），
 * 核对按文档口径认一到两条（两条之间用中文逗号）。
 */
export function principleWithinClosedSet(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const terms = value.trim().split("，");
  const allowed = new Set(v2TreatmentPrincipleTerms());
  return terms.length >= 1 && terms.length <= 2 && new Set(terms).size === terms.length && terms.every((term) => allowed.has(term));
}

/**
 * 证名闭集：受治理来源（国标、教材各证、《中医诊断学》、合称证名、经方方证）里的整名（governedSyndromeName，与 v1 证名规范同一判据）。
 * 挂「倾向/可能」、加括号、并列两证的写法都不是受治理整名，同一判据就不认。
 */
export function syndromeWithinClosedSet(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const name = value.normalize("NFKC").trim();
  return name.length >= 2 && governedSyndromeName(name);
}

/** 本例教材候选下的证名（与【教材病证候选】同一次选出），不含病名分型行。 */
export function candidateSyndromeNames(input: TextbookCaseInput, selected = textbookPromptCandidates(input)): string[] {
  return [...new Set(selected
    .flatMap((item) => item.rows.map((row) => row.syndromeName))
    .filter((name) => syndromeWithinClosedSet(name)))];
}

export function candidateDiseaseNames(input: TextbookCaseInput, selected = textbookPromptCandidates(input)): string[] {
  return selected.map((item) => item.disease);
}

/** 中医知识包里的闭集说明段（证名、治则）。证名只列本例候选与中性名；其余国标、教材规范证名同样可用，由核对按整名认。 */
export function v2TcmClosedSetSection(input: TextbookCaseInput, selected?: readonly TextbookCandidateDisease[]): string {
  const candidates = candidateSyndromeNames(input, selected).slice(0, 30);
  return [
    "【可用证名】primarySyndrome 与 secondarySyndromes 只写规范证名本身：",
    candidates.length ? `- 本例教材候选证名：${candidates.join("、")}` : "",
    `- 中性证名（只记录了主症、没有能区分证型的表现时用；有【本病基本病机与中性证名】时优先用同病、有本例证据的具体名）：${GOVERNED_NEUTRAL_SYNDROME_NAMES.join("、")}`,
    "- 两脏或两种病理因素各有成组表现时可用国标、教材的合称证名（如肺脾两虚证、气阴两虚证）。不自造近义写法，不挂“倾向/可能”，不加括号。",
    `【可用治则】overallPrinciple 只从下列术语中选 1 条，不带括号、不写治法：${v2TreatmentPrincipleTerms().join("、")}。`,
  ].filter(Boolean).join("\n");
}

function criteriaLine(name: string, entry: WesternCriteriaEntry): string {
  const tests = entry.requiredTests.filter((test) => test.trim().length > 0 && test.trim().length <= 24).slice(0, 3);
  const parts = [
    entry.clinicallyDiagnosable ? "可凭典型临床表现诊断" : tests.length ? `确诊需：${tests.join("、")}` : "需客观检查确诊",
    entry.durationThreshold ? `病程：${entry.durationThreshold.slice(0, 40)}` : "",
    entry.definingFeatures.length ? `要点：${entry.definingFeatures.slice(0, 2).map((item) => item.slice(0, 30)).join("；")}` : "",
  ].filter(Boolean);
  return `- ${name}：${parts.join("｜")}`;
}

/**
 * 西医知识包：本例候选中医病的教材西医对应病名、既往确诊病，取要点表里有的（至多 8 条）。
 * 只给医学知识，不是患者事实，也不是要模型从中选。
 */
export function v2WesternKnowledgeSection(
  input: TextbookCaseInput,
  historyStated?: HistoryStatedTextbookDisease,
  selected?: readonly TextbookCandidateDisease[],
): string {
  const fromTcm = Object.values(textbookDiseaseWesternEquivalents(candidateDiseaseNames(input, selected))).flat();
  const names = [...new Set([historyStated?.western, ...fromTcm].filter((name): name is string => Boolean(name && name.trim())))];
  const lines: string[] = [];
  const seen = new Set<string>();
  for (const name of names) {
    const entry = westernCriteriaEntry(name);
    if (!entry || seen.has(entry.name)) continue;
    seen.add(entry.name);
    lines.push(criteriaLine(entry.name, entry));
    if (lines.length >= 8) break;
  }
  const history = historyStated
    ? `【既往确诊病与本次主诉】既往史「${historyStated.quote}」：${historyStated.western}在教材中对应「${historyStated.disease}」，本次主诉的「${historyStated.chiefSymptom}」正是它的主症。先判断本次主诉能否由该病解释（是否本次加重须另有当前证据）：能解释时 primary.name 写该病（或该病的本次发作），依据里交代既往史与本次表现；不能解释时依据里说明为何不是。`
    : "";
  return [
    history,
    lines.length ? `【西医诊断标准要点】（本例相关病种的诊断要点，供定名与写依据；不是患者事实）\n${lines.join("\n")}\n病历缺少某病确诊所需的检查或病程时，不下该病的确定诊断：写有依据的上一层病名，或写「该病名＋待查」，依据里点明缺哪一项；病历写明既往已确诊的病不受此限。` : "",
  ].filter(Boolean).join("\n");
}
