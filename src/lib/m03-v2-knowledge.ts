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
import { GOVERNED_NEUTRAL_SYNDROME_NAMES, governedSyndromeName, textbookSectionDeliveryName } from "./clinical-terminology";
import { textbookPromptCandidates, textbookDiseaseWesternEquivalents, type TextbookCaseInput, type TextbookCandidateDisease } from "./tcm-textbook-syndromes";
import { westernCriteriaEntry, type WesternCriteriaEntry } from "./western-criteria-table";
import type { HistoryStatedTextbookDisease } from "./history-stated-textbook-disease";
import { m03V2Enabled } from "./m03-v2-policy";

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

/**
 * 教材的节名、鉴别索引可含西医别名。复核时这些别名不能直接填进鉴别病名。
 * 只给已经过人群和分型过滤的表头补上同一张对照表里的名称。教材、顺序和原文照发。
 */
export function m03TextbookNameHint(table: string): string {
  if (!table.startsWith("【教材病证候选】")) return "";
  const labels = new Set<string>();
  for (const line of table.split("\n").slice(1)) {
    if (line.startsWith("【")) break;
    if (!line.startsWith("◆ ")) continue;
    const title = line.indexOf("（《");
    if (title <= 2 || line.indexOf("》）", title) < 0) continue;
    labels.add(line.slice(2, title));
    const differentials = line.split("｜教材鉴别病名：")[1]?.split("、") ?? [];
    for (const name of differentials) labels.add(name);
  }
  const mappings: string[] = [];
  for (const label of labels) {
    const canonical = textbookSectionDeliveryName(label);
    if (canonical && canonical !== label) mappings.push(`${label}→${canonical}`);
  }
  return mappings.length ? "教材对照（若选用，病名及鉴别用右侧中医名）：" + mappings.join("，") : "";
}

/** 中医知识包里的闭集说明段（证名、治则）。证名只列本例候选与中性名；其余国标、教材规范证名同样可用，由核对按整名认。 */
export function v2TcmClosedSetSection(input: TextbookCaseInput, selected?: readonly TextbookCandidateDisease[]): string {
  const candidates = candidateSyndromeNames(input, selected).slice(0, 30);
  return [
    "【可用证名】primarySyndrome 与 secondarySyndromes 只写规范证名本身：",
    candidates.length ? `- 本例教材候选证名：${candidates.join("、")}` : "",
    `- 中性名（仅有主症时优先【本病基本病机与中性证名】同病有据者）：${GOVERNED_NEUTRAL_SYNDROME_NAMES.join("、")}`,
    "- 两脏或两种病理因素各成组才可用国标或教材合称。禁自造、挂倾向/可能或括注。",
    // 中医半与完整请求共用 overallPrinciple 枚举。严格模型在 response_format 收到，
    // 其余模型在系统消息收到。关闭此约束必须恢复全部术语，不能依赖不存在的枚举。
    m03V2Enabled("closedSchema")
      ? "【可用治则】overallPrinciple 只选 schema 枚举中 1 条，不带括号、不写治法。"
      : `【可用治则】overallPrinciple 只从下列术语中选 1 条，不带括号、不写治法：${v2TreatmentPrincipleTerms().join("、")}。`,
  ].filter(Boolean).join("\n");
}

/**
 * 仅当教材表第一列能按原顺序重建整份规范证名清单时，才以该列作为索引。
 * 不能从全表臆测哪行是病名分型、哪行被治理表排除、是否经过了 30 项上限。
 * 这些情况及任何混排均保持明列，索引无论如何都不改教材数据行。
 */
export function compactM03SyndromeIndex(section: string, table: string): string {
  const prefix = "- 本例教材候选证名：";
  const line = section.split("\n")[1];
  if (!line?.startsWith(prefix) || line.length < 48 || !table.startsWith("【教材病证候选】")) return section;
  const names = new Set<string>();
  for (const row of table.split("\n")) {
    if (row.startsWith("  - ") && row.includes("｜主症：")) return section;
    if (!row.startsWith("  · ")) continue;
    const cells = row.slice(4).split("｜");
    if (![4, 5].includes(cells.length) || !cells[0] || cells[0].includes("、")) return section;
    names.add(cells[0]);
  }
  const ordered = [...names];
  if (!ordered.length || prefix + ordered.join("、") !== line) return section;
  const index = prefix + ordered[0] + "等" + ordered.length + "项，见上表·行首列（依次去重）";
  return index.length < line.length ? section.replace(line, () => index) : section;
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
    ? `【既往确诊病与本次主诉】既往史「${historyStated.quote}」：${historyStated.western}对应教材「${historyStated.disease}」，主症「${historyStated.chiefSymptom}」见于本次主诉。若能解释主诉则 primary.name 写该病，本次发作须有当前证据。依据联系既往史与本次表现，若不能解释则说明原因。`
    : "";
  return [
    history,
    // 西医核心已写明检查/病程不足时选上位病名或待查。此处保留依据要求和既往确诊例外。
    lines.length ? `【西医诊断标准要点】（供定名与写依据，非患者事实）\n${lines.join("\n")}\n缺必需检查或病程时不作确定诊断，依据写明缺项。病历写明既往已确诊的病不受此限。` : "",
  ].filter(Boolean).join("\n");
}

/**
 * 西医半只让模型引用 evidenceId。服务端仍按路由持有的完整 evidenceContext 核对并回填题名和链接。
 * 这里只在检索器的标准段中省略检索词（已脱敏病历的再拼接）和条目行末的传输地址。
 * 条目编号、顺序、机构、年份、标识及全部临床内容原样保留。未知段、断行、重复编号均不压缩。
 */
export function compactWesternReferences(context: string): string {
  const ids = [...context.matchAll(/\[(EVID-(?:GUIDE|PAPER)-\d{3})\]/gu)].map(match => match[1]);
  if (!ids.length || new Set(ids).size !== ids.length) return context;
  return context.split(/\n(?=## )/u).map(section => {
    const lines = section.split("\n");
    const local = lines[0] === "## 诊断参考依据";
    const guide = lines[0] === "## EviMed 指南/共识检索";
    const paper = lines[0] === "## EviMed 文献/全文证据检索";
    if (local) {
      if (lines[1] !== "以下条目仅用于与当前症状相关的诊断评估或鉴别，不替代患者事实与现场检查：") return section;
    } else if (!(guide || paper) || !/^检索词：.{1,200}$/u.test(lines[1] || "")
        || lines[2] !== (guide ? "用途：诊断、治疗原则、随访与转诊依据" : "用途：临床研究、系统评价、病例/疗效证据补充")
        || lines[3] !== "命中证据摘要（仅引用下列真实题名、机构、年份和URL；不得编造未列出的资料；引用时使用方括号ID）：") {
      return section;
    }
    const start = local ? 2 : 4;
    if (lines.slice(0, start).some(line => line.includes("[EVID-"))) return section;
    // 本地目录 9xx 同时包含指南与论文。外部两段各自只允许该段的编号。
    const marker = local ? /^\[EVID-(?:GUIDE|PAPER)-9\d{2}\] \S/u
      : paper ? /^\[EVID-PAPER-\d{3}\] \S/u : /^\[EVID-GUIDE-\d{3}\] \S/u;
    if (!lines[start]) return section;
    for (let i = start; i < lines.length; i++) {
      const line = lines[i];
      if (!line && i === lines.length - 1) break;
      if (!marker.test(line) || line.indexOf("[EVID-", 1) >= 0) return section;
      // 只收单个规范尾字段。摘要中的 URL、未识别协议、断开的地址都留在原行。
      const at = line.indexOf(" URL:");
      if (at < 0) continue;
      const url = line.slice(at + 5);
      if (!/^https?:\/\/[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(?:\/[a-zA-Z0-9/?#&=_~+.%:-]*)?$/u.test(url)
          || /%(?![a-fA-F0-9]{2})/u.test(url)) return section;
      lines[i] = line.slice(0, at);
    }
    if (!local) {
      lines[3] = "仅按下列方括号ID引用，不编造资料。";
      lines.splice(1, 1);
    }
    return lines.join("\n");
  }).join("\n");
}
