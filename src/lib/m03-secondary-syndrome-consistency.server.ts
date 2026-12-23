import textConsistency from "../data/diagnosis-text-consistency.source.json";
import "server-only";
import { recordAnemiaGrade } from "./delivered-surface";
import { rewriteAllowed } from "./pipeline-policy";
import secondaryStructureJson from "../data/tcm-secondary-syndrome-structure.source.json" with { type: "json" };

import { affirmedClinicalSourceClauses } from "./clinical-polarity";
import { withoutDanglingConclusionLeads } from "./analysis-element-closure";
import { memoizedSmallTask, parsesAsJson, smallTaskMemoKey } from "./small-task-memo.server";
import { isTextbookDiseaseName, textbookManifestationTerms, textbookRowForSyndrome, textbookRowsNamed, type TextbookSyndromeRow } from "./tcm-textbook-syndromes";
import { createTextModelClient, getControlledTerminologyModelConfig, textModelRequestTuning } from "./text-model";
import { observeModelTask } from "./cdss-model-task-telemetry";
import { DECLARES_ACCOMPANYING_PATTERN, PATHOGEN_ELEMENT_IN_SYNDROME_NAME, claimsSecondaryPattern, declaresSecondaryMechanism, deniesSeparateSecondaryPattern, mechanismClaimsUncoveredBy, ruleOutCueIndex, therapyItemsOnlyFor, withoutRedundantTherapyPhrases } from "./tcm-therapy-phrasing";
import criteriaJson from "../data/tcm-diagnostics-syndrome-criteria.json" with { type: "json" };

/**
 * 辨证依据与兼证栏一致（2026-10-19）。
 *
 * ≥300 条验收 M 集：360 例里只有 3 例写了兼证，66 例在辨证依据或病机里写了「兼脾虚之象」「夹瘀」「本虚标实」而兼证栏为空，
 * 评审判「前后矛盾」69 例，是中医诊断最大的一类不合格。提示词早就要求两者一致、输出前自查，模型照样两头都留。
 *
 * 做法是窄核对：中医半返回后先用确定性规则找「兼/夹 + 病性字」这类说法，兼证栏为空、又找到了，才发一次小任务（约 1 秒），
 * 让它二选一——病历里该病机另有至少两条相互印证的表现，就补成兼证并并列治法；不够，就指出依据和病机里要删的分句。
 * 服务端只核对：兼证名是证名、不是主证本身；支持表现逐字出自病历、且不在否认句里；要删的分句逐字在原文里。其余情况原样返回。
 * 开关：CDSS_M03_SECONDARY_CONSISTENCY=false 关闭。
 *
 * 第二条路：独立成组证据核对（2026-10-19 晚，第九轮 WP9-C）。
 * M 集（真实医案）中医诊断 183 例不合格里，参考为复合证、病历里第二组表现确实成组（舌脉各自有支撑）、系统却只给了单证的约占两成：
 * 模型在辨证依据里常已写到那一组（「舌淡暗边有齿痕、脉细为脾运不健」「腰酸畏寒、夜尿频示肾阳亦不足」），却既没有「兼」「夹」字样（第一条路碰不到），
 * 也没立兼证。第一条路只在依据里自称兼夹时才核对。
 * 做法与它同一风格：兼证栏为空时，按病历另发一次小任务，让模型先分组再下结论（每组逐字摘录、标判断），采信后再发一次否决式复核
 * （保留须有至少两条是该兼证的特异表现），两次都过，才补兼证。服务端只做三件事：摘录逐字出自病历肯定句且不少于两条；兼证名不是主证本身；
 * 教材吻合度闸门（见 GROUP_CHECK_FIT_CEILING）。
 * 为什么不是「看到第二组就立」：同一套提示词在甲方标准病历（教材式单证，标准答案无兼证）上也会找到「第二组」——病历 4（肝气犯胃）的
 * 「大便溏结不调、饮食欠佳」、病历 3（血虚头痛）的「食欲下降、大便稀溏」——模型自己分不出哪些是应立的兼证，复核提示词也分不出（离线对照：
 * 复核保留了所有 4 个甲方病例的候选中的 3 个）。能把两类病例分开的只有一个与临床内容无关的量：病历对主证教材证型的吻合度。
 * 开关：CDSS_M03_SECONDARY_GROUP_CHECK=false 关闭第二条路。
 */
const TIMEOUT_MS = (() => {
  const value = Number(process.env.M03_SECONDARY_CONSISTENCY_TIMEOUT_MS || 5_000);
  return Number.isFinite(value) && value >= 1_500 && value <= 10_000 ? Math.round(value) : 5_000;
})();
const MAX_RECORD_CHARS = 1_800;

function broadTrigger(): "markers" | "all" | "off" {
  const value = process.env.CDSS_M03_SECONDARY_BROAD_TRIGGER;
  return value === "false" ? "off" : value === "all" ? "all" : "markers";
}

function enabled(): boolean {
  return process.env.CDSS_M03_SECONDARY_CONSISTENCY !== "false";
}

function groupCheckEnabled(): boolean {
  return process.env.CDSS_M03_SECONDARY_GROUP_CHECK !== "false";
}

function criteriaCheckEnabled(): boolean {
  return process.env.CDSS_M03_SECONDARY_CRITERIA !== "false";
}

/**
 * 模型自己写的兼证按《中医诊断学》辨证要点条数撤，默认关（第一一四轮，orch.secondaryCriteria）。这一步从第五十轮起多半没读成（回序号对不上），
 * 恢复读数后在 106 份没见过的真实病历上撤掉 11 份，两家盲评 22 票里 19 票更愿意用不撤的：夜尿频、手足腹凉、腰痛成组的肾阳虚，
 * 乳胀痛经成组的肝郁气滞，都因「凑不齐要点条数」被撤。结构上不成立的（寒热相反、主证已包含、依据自己说不独立）照旧撤。
 * 服务端自己补的兼证照旧要过条数（下面补兼证那一支）：不过也补时，甲方 100 例补出的多是硬加（只凭舌淡暗立血瘀），9 份盲评 6:12，还多出两票不能用。
 */
function criteriaWithdrawModelSecondary(enforced: boolean): boolean {
  return criteriaCheckEnabled() && (enforced || rewriteAllowed("orch.secondaryCriteria"));
}

type Json = Record<string, unknown>;
const record = (value: unknown): Json | undefined => value && typeof value === "object" && !Array.isArray(value) ? value as Json : undefined;
const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
const compact = (value: string) => value.normalize("NFKC").replace(/[\s，,。．.；;：:、（）()“”"'‘’！!？?]/gu, "");

// 「兼/夹」后 8 字内出现病性字（兼脾虚之象、夹瘀、兼有湿浊内蕴、兼有肺气不足）见 tcm-therapy-phrasing 的 claimsSecondaryPattern；
// 兼顾/兼治/兼以 与否定（无兼、不夹）不算。
const DEFICIENCY_EXCESS_MIX = /本虚标实|虚实夹杂/u;

const DEFICIENT_HOST_EXCESS_EVIL = /正虚邪实/u;

/** 辨证依据与病机里指向主证以外另一证候的说法（逐个分句）。 */
export function secondaryPatternClaims(...values: string[]): string[] {
  const clauses = values.flatMap((value) => value.split(/[，,。；;]/u)).map((clause) => clause.trim()).filter(Boolean);
  return clauses.filter((clause) =>
    claimsSecondaryPattern(clause) || DEFICIENCY_EXCESS_MIX.test(clause) || DEFICIENT_HOST_EXCESS_EVIL.test(clause));
}

export type SecondaryConsistencyDecision =
  | { decision: "add"; secondarySyndrome: string; method: string; evidence: string[] }
  | { decision: "remove"; clauses: string[] }
  | { decision: "none" };

/** item 的字在 clause 里按顺序出现，且首尾跨度不超过 maxSpan。 */
function orderedWithin(clause: string, item: string, maxSpan: number): boolean {
  for (let start = clause.indexOf(item[0]); start >= 0; start = clause.indexOf(item[0], start + 1)) {
    let at = start;
    let ok = true;
    for (const char of item.slice(1)) {
      at = clause.indexOf(char, at + 1);
      if (at < 0 || at - start + 1 > maxSpan) { ok = false; break; }
    }
    if (ok) return true;
  }
  return false;
}

/** 小任务输出 → 可用的决定。不合格一律 undefined（原样返回）。 */
export function parseSecondaryConsistencyDecision(
  content: unknown,
  context: { recordText: string; primarySyndrome: string; editableText: string },
): SecondaryConsistencyDecision | undefined {
  if (typeof content !== "string" || !content.trim()) return undefined;
  let parsed: Json | undefined;
  try { parsed = record(JSON.parse(content)); } catch { return undefined; }
  if (!parsed) return undefined;
  const decision = text(parsed.decision);
  if (decision === "none") return { decision: "none" };
  if (decision === "add") {
    const name = text(parsed.secondarySyndrome).replace(/\s+/gu, "");
    const method = text(parsed.method).replace(/\s+/gu, "");
    if (!/^[一-鿿]{2,10}证$/u.test(name)) return undefined;
    const primary = compact(context.primarySyndrome);
    const core = name.replace(/证$/u, "");
    if (!primary || primary === compact(name) || primary.includes(core)) return undefined;
    if (!/^[一-鿿]{2,8}$/u.test(method)) return undefined;
    const evidence = Array.isArray(parsed.evidence)
      ? parsed.evidence.map((item) => compact(text(item))).filter((item) => item.length >= 2 && item.length <= 16)
      : [];
    // 支持表现要出自病历的肯定小句（「无腹胀」里的「腹胀」不算）。允许病历写法里夹着几个字（「苔黄腻」对「舌苔黄、质腻」）：
    // 同一个小句里按顺序找得到这几个字、跨度不超过引文长度加 3 即算（2026-10-19，M 子集 13 例补兼证被逐字比对挡掉）。
    const affirmedClauses = affirmedClinicalSourceClauses(context.recordText).flatMap((clause) => clause.split(/[，,]/u)).map(compact).filter(Boolean);
    const grounded = [...new Set(evidence)].filter((item) => affirmedClauses.some((clause) => clause.includes(item) || orderedWithin(clause, item, item.length + 3)));
    if (grounded.length < 2) return undefined;
    return { decision: "add", secondarySyndrome: name, method, evidence: grounded };
  }
  if (decision === "remove") {
    const editable = context.editableText;
    // 只删兼夹说法本身（2026-10-19 甲方标准病历 1 两次：小任务让删「恶寒重、发热轻、无汗、鼻塞流清涕」这类主症分句，
    // 辨证依据只剩「咳嗽，…」，风寒鉴别投影又把主症补在句末）。要删的分句自己必须是一条兼夹说法。
    const clauses = Array.isArray(parsed.clauses)
      ? parsed.clauses.map((item) => text(item)).filter((item) => item.length >= 2 && editable.includes(item) &&
        // 能删的只有自称兼夹的分句（兼夹说法，或「之兼象」「兼见」「同病」这类标记）。只用病机词解释某个表现的分句
        //（「易疲劳为气血不足」）可以据此补兼证，不删——删了等于把这个表现的解释拿掉。
        (secondaryPatternClaims(item).length > 0 || declaresSecondaryMechanism(item)))
      : [];
    return clauses.length > 0 ? { decision: "remove", clauses } : undefined;
  }
  return undefined;
}

/** 从一段话里删掉指定分句，连带它前面（或句首时后面）的逗号；句子删空时连句末标点一起去掉。 */
export function withoutClauses(value: string, clauses: readonly string[]): string {
  let out = value;
  for (const clause of clauses) {
    if (!clause || !out.includes(clause)) continue;
    const at = out.indexOf(clause);
    const before = out.slice(0, at);
    const after = out.slice(at + clause.length);
    if (/[，,]$/u.test(before)) out = `${before.slice(0, -1)}${after}`;
    else if (/^[，,]/u.test(after)) {
      // 删掉的是这一句的头一个分句、后面只剩一个没有主语的短续句（「…为脾肾阳虚，温煦失职；」删前半剩「温煦失职；」，
      // 第四十六轮复核 C043；同类「仍阻于筋脉」「痰湿因之不化」）：续句说的是被删的那一层，一并去掉。
      // 构词守卫：续句 ≤8 字、不带顿号逗号、没有归属词（故/属/为/示/见/乃/系/致），也不以病位、病性、病机开头。
      const rest = after.slice(1);
      const head = rest.split(/[。；;]/u)[0];
      const dangling = (!before || /[。；;]\s*$/u.test(before)) && head.length > 0 && head.length <= 8 && !/[、，,]/u.test(head) &&
        ((!/[故属为示见乃系致]/u.test(head) && !/^病[位性机]/u.test(head)) || textConsistency.danglingAttributionOpeners.some((opener) => head.startsWith(opener)));
      out = dangling ? `${before}${rest.slice(head.length).replace(/^[。；;]/u, before ? "" : "")}` : `${before}${rest}`;
    } else out = `${before}${after.replace(/^[。；;]/u, before && !/[。；;]$/u.test(before) ? "。" : "")}`;
  }
  // 删掉结论小句后只剩一个结论引语的残句（「…之外候。诸症合参。发声费力…」，第四十六轮重跑 n36）整句去掉。
  return withoutDanglingConclusionLeads(out.replace(/^[，,。；;]+/u, "").replace(/([。；;])[，,]+/gu, "$1").trim());
}

// ───── 第二条路：独立成组证据核对 ─────

/**
 * 教材吻合度闸门：病历对主证教材证型的主症吻合度（病历肯定句里出现的教材主症短语占比）达到此值，主证已解释了主要表现，不再另找第二组。
 * 数值阈值，取自离线分布（2026-10-19，deepseek-flash 找组 + 否决复核，同一份提示词）：
 *   甲方标准病历 10 例吻合度 0.20–0.50（病历 3 血虚头痛 0.43、病历 4 肝气犯胃 0.50、牙痛 胃火上炎有教材行，找组都找到了「第二组」）；
 *   留出（教材式单证）10 例 0.10–0.44；
 *   验收 M 集参考为复合证、人工判「第二组确实成组」的 18 例 0.00–0.27（RobustSDT-0614/0617/0621/0631 四例 0.00–0.10，0530/0541 最高 0.27）。
 * 取 0.30：教材式病历（写病历时照着教材证型的主症写）几乎都在其上；真实医案对教材证型只是部分吻合。吻合度未知（模型证名对不上教材行）时不设闸。
 */
export const GROUP_CHECK_FIT_CEILING = 0.3;
/** 教材主症短语至少这么多条，吻合度才有意义（只有两三条的证型，一条之差就是三成）。 */
const FIT_MIN_ITEMS = 4;
const FIT_BIGRAM_SHARE = 0.6;

const bigramsOf = (value: string): Set<string> => {
  const grams = new Set<string>();
  for (let index = 0; index + 1 < value.length; index += 1) grams.add(value.slice(index, index + 2));
  return grams;
};

/**
 * 病历对教材证型主症的吻合度（0–1）：教材主症按标点切成短语，病历肯定句里整句包含，或二字组至少 FIT_BIGRAM_SHARE 出现在病历里，算对上一条。
 * 教材证型的主症短语不足 FIT_MIN_ITEMS 条时返回 undefined。
 */
export function textbookPatternFit(row: Pick<TextbookSyndromeRow, "manifestations">, recordText: string): number | undefined {
  const items = textbookManifestationTerms(row).map(compact).filter((phrase) => phrase.length >= 2);
  if (items.length < FIT_MIN_ITEMS) return undefined;
  const record = compact(affirmedClinicalSourceClauses(recordText).join("，") || recordText);
  const recordGrams = bigramsOf(record);
  const covered = items.filter((item) => {
    if (record.includes(item)) return true;
    const grams = bigramsOf(item);
    if (grams.size === 0) return false;
    let shared = 0;
    for (const gram of grams) if (recordGrams.has(gram)) shared += 1;
    return shared / grams.size >= FIT_BIGRAM_SHARE;
  }).length;
  return covered / items.length;
}

const GROUP_FINDER_SYSTEM = [
  "你是中医主治医师，复核一份辨证结论有没有漏掉“第二个成组的证候”。主证已定，不改主证。",
  "",
  "先分组，再判断。把病历里主证没有包含的表现，按脏腑或病性分成最多两组，每组写：",
  "- syndrome：国标规范证名（以“证”结尾）；",
  "- items：逐字摘自病历的表现 2–4 条（每条不超过12字；只摘病历肯定存在的，否认的不摘）；",
  "- verdict：independent（独立成组）/ merged（并入主证）/ single（只有一条或顺带提到）。",
  "",
  "一组判 independent，须同时满足：",
  "1. 至少两条相互印证的表现（症状、舌象、脉象均可）；",
  "2. 属于与主证不同的脏腑，或不同的病性（例：主证肝气郁结，另一组是脾气虚；主证湿热中阻，另一组是脾胃气虚；主证脾阳虚，另一组是肾阳虚）；",
  "3. 这些表现不是主证本身的典型表现（primaryManifestations 里列出的），也不是主证病机的直接结果。",
  "不算第二组：只有一条表现；睡眠欠佳、纳差、乏力这类顺带提到的单项；年龄、病程、检查指标本身；病历没写的。",
  "",
  "decision=add 当且仅当有一组判 independent；多组满足时只取对治法影响最大的一组，secondarySyndrome 与 method（2–8字治法）取该组。其余 decision=none。",
  "只输出 JSON：{\"groups\":[{\"syndrome\":\"…证\",\"items\":[\"…\",\"…\"],\"verdict\":\"independent|merged|single\"}],\"decision\":\"add|none\",\"secondarySyndrome\":\"…证\",\"method\":\"…\"}",
].join("\n");

const GROUP_VERIFIER_SYSTEM = [
  "你是资深中医，复核“第二个证候能否立为兼证”。系统已定主证；另一位医生认为病历里还有第二个成组证候，想立为兼证（proposedSecondary，支持表现 proposedEvidence）。",
  "",
  "判断标准是“特异性”：",
  "- 特异表现 = 对这个兼证有定性意义的表现，如脾虚的舌淡胖有齿痕、大便溏薄、食后腹胀；肾阳虚的畏寒肢冷、腰膝冷痛、夜尿频多；湿热的苔黄腻、口苦口黏、小便黄赤；血瘀的舌质紫暗或瘀斑、刺痛固定、脉涩；气虚的气短懒言、动则汗出、脉弱；阴虚的舌红少苔、五心烦热、盗汗。",
  "- 非特异表现 = 乏力、纳差、睡眠差、口干、烦躁、轻度便秘或便溏、轻微头晕这类几乎任何证候都会伴有的表现，以及主证自己的典型表现（primaryManifestations）。",
  "保留（keep）：proposedEvidence 里至少有两条是这个兼证的特异表现，且与主证不是同一个病机的不同说法。",
  "否决（drop）：支持表现多数是非特异表现，或本来就是主证的典型表现，或兼证与主证是同脏同类（如同为肾虚、同为痰湿）。",
  "只输出 JSON：{\"specific\":[\"特异的那几条原文\"],\"verdict\":\"keep|drop\"}",
].join("\n");

/** 找组小任务的输出 → 可用的兼证决定。只认被选中的那一组判 independent；摘录的逐字核对与通常的补兼证同一口径。 */
export function parseGroupFinderDecision(
  content: unknown,
  context: { recordText: string; primarySyndrome: string; editableText: string },
): Extract<SecondaryConsistencyDecision, { decision: "add" }> | undefined {
  if (typeof content !== "string" || !content.trim()) return undefined;
  let parsed: Json | undefined;
  try { parsed = record(JSON.parse(content)); } catch { return undefined; }
  if (!parsed || text(parsed.decision) !== "add") return undefined;
  const name = text(parsed.secondarySyndrome).replace(/\s+/gu, "");
  const groups = Array.isArray(parsed.groups) ? parsed.groups.map(record).filter((item): item is Json => Boolean(item)) : [];
  const chosen = groups.find((group) => text(group.syndrome).replace(/\s+/gu, "") === name);
  if (!name || !chosen || text(chosen.verdict) !== "independent") return undefined;
  const decision = parseSecondaryConsistencyDecision(JSON.stringify({
    decision: "add", secondarySyndrome: name, method: text(parsed.method), evidence: Array.isArray(chosen.items) ? chosen.items : [],
  }), context);
  return decision?.decision === "add" ? decision : undefined;
}

/** 否决式复核的输出：只有明确 keep 才算保留（缺字段、乱写一律当否决）。 */
export function parseGroupVerifierVerdict(content: unknown): boolean {
  if (typeof content !== "string" || !content.trim()) return false;
  try { return text(record(JSON.parse(content))?.verdict) === "keep"; } catch { return false; }
}

async function smallJsonTask<T>(
  namespace: string,
  messages: Array<{ role: "system" | "user"; content: string }>,
  maxTokens: number,
  parse: (content: unknown) => T | undefined,
  signal?: AbortSignal,
): Promise<T | undefined> {
  if (signal?.aborted) return undefined;
  const config = getControlledTerminologyModelConfig();
  if (!config.configured) return undefined;
  return memoizedSmallTask<T | undefined>(namespace, smallTaskMemoKey([config.model, messages]), async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await observeModelTask({ task: namespace, stage: "diagnose", model: config.model }, () => createTextModelClient(config).chat.completions.create({
        model: config.model,
        temperature: 0,
        max_tokens: maxTokens,
        stream: false,
        response_format: { type: "json_object" },
        ...textModelRequestTuning(config.model, { reasoningEffort: "low", thinkingEnabled: false }),
        messages,
      }, { signal: controller.signal }));
      const content = response.choices[0]?.message?.content;
      const value = parse(content);
      // 复核解析器读不懂时返回 false 而不是 undefined，另按正文判一次。
      return { value, cacheable: value !== undefined && parsesAsJson(content) };
    } catch {
      return { value: undefined, cacheable: false };
    } finally {
      clearTimeout(timer);
    }
  }, undefined, signal);
}

/** 找组 → 否决式复核，两次都过才返回兼证决定。任何失败都是 undefined（原样返回）。 */
async function decideIndependentGroup(
  input: { recordText: string; primarySyndrome: string; method: string; textbookRow?: TextbookSyndromeRow; editableText: string },
  signal?: AbortSignal,
): Promise<Extract<SecondaryConsistencyDecision, { decision: "add" }> | undefined> {
  const recordText = input.recordText.slice(0, MAX_RECORD_CHARS);
  if (!recordText.trim()) return undefined;
  const primaryManifestations = input.textbookRow
    ? [input.textbookRow.manifestations, input.textbookRow.tongue, input.textbookRow.pulse].filter(Boolean).join("；")
    : undefined;
  const context = { recordText: input.recordText, primarySyndrome: input.primarySyndrome, editableText: input.editableText };
  const proposal = await smallJsonTask("m03_secondary_group_find", [
    { role: "system", content: GROUP_FINDER_SYSTEM },
    { role: "user", content: JSON.stringify({ primarySyndrome: input.primarySyndrome, method: input.method, ...(primaryManifestations ? { primaryManifestations } : {}), record: recordText }) },
  ], 500, (content) => parseGroupFinderDecision(content, context), signal);
  if (!proposal) return undefined;
  const keep = await smallJsonTask("m03_secondary_group_verify", [
    { role: "system", content: GROUP_VERIFIER_SYSTEM },
    { role: "user", content: JSON.stringify({ primarySyndrome: input.primarySyndrome, ...(primaryManifestations ? { primaryManifestations } : {}), proposedSecondary: proposal.secondarySyndrome, proposedEvidence: proposal.evidence, record: recordText }) },
  ], 200, (content) => parseGroupVerifierVerdict(content), signal);
  return keep ? proposal : undefined;
}

async function decideSecondaryConsistency(
  input: { recordText: string; primarySyndrome: string; rationale: string; pathogenesis: string; method: string; claims: string[] },
  signal?: AbortSignal,
): Promise<SecondaryConsistencyDecision | undefined> {
  if (signal?.aborted) return undefined;
  const config = getControlledTerminologyModelConfig();
  if (!config.configured) return undefined;
  const recordText = input.recordText.slice(0, MAX_RECORD_CHARS);
  if (!recordText.trim()) return undefined;
  const messages = [
    {
      role: "system" as const,
      content: [
        "你是中医主治医师，核对一份辨证结论的前后一致性，不改主证。",
        "辨证依据或病机里写到了主证以外的兼夹病机（见 claims），但兼证栏是空的。请按本例病历二选一：",
        "A. 病历里该兼夹病机另有至少两条相互印证、主证解释不了的表现（症状或舌脉）时，补成兼证：给出国标规范证名（以“证”结尾，如“脾气虚证”“血瘀证”“湿热内蕴证”“气阴两虚证”）、它的治法（2–8字，如“健脾益气”“活血化瘀”），以及逐字摘自病历的支持表现 2–4 条（每条不超过12字，只摘病历原文里肯定存在的表现，不摘否认的）。",
        "B. 只有一条表现、只是顺带提到、或主证本身已能解释时，不立兼证：列出辨证依据或病机里需要删去的分句（逐字摘录，以逗号分句为单位），删去后其余文字仍通顺。",
        "主证名里已经包含该病机（如主证“肝郁脾虚证”已含脾虚）时，返回 none。",
        "只输出 JSON：{\"decision\":\"add\",\"secondarySyndrome\":\"…证\",\"method\":\"…\",\"evidence\":[\"…\",\"…\"]} 或 {\"decision\":\"remove\",\"clauses\":[\"…\"]} 或 {\"decision\":\"none\"}",
      ].join("\n"),
    },
    {
      role: "user" as const,
      content: JSON.stringify({
        primarySyndrome: input.primarySyndrome,
        method: input.method,
        tcmDiagnosticRationale: input.rationale,
        overallPathogenesis: input.pathogenesis,
        claims: input.claims,
        record: recordText,
      }),
    },
  ];
  const editableText = `${input.rationale}\n${input.pathogenesis}`;
  return memoizedSmallTask<SecondaryConsistencyDecision | undefined>("m03_secondary_consistency", smallTaskMemoKey([config.model, messages]), async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await observeModelTask({ task: "m03_secondary_consistency", stage: "diagnose", model: config.model }, () => createTextModelClient(config).chat.completions.create({
        model: config.model,
        temperature: 0,
        max_tokens: 300,
        stream: false,
        response_format: { type: "json_object" },
        ...textModelRequestTuning(config.model, { reasoningEffort: "low", thinkingEnabled: false }),
        messages,
      }, { signal: controller.signal }));
      const value = parseSecondaryConsistencyDecision(response.choices[0]?.message?.content, {
        recordText: input.recordText,
        primarySyndrome: input.primarySyndrome,
        editableText,
      });
      return { value, cacheable: Boolean(value) };
    } catch {
      return { value: undefined, cacheable: false };
    } finally {
      clearTimeout(timer);
    }
  }, undefined, signal);
}

// ───── 兼证判据：《中医诊断学》辨证要点（2026-10-21 第十二轮） ─────
//
// 不论兼证从哪来（依据里自称兼夹、独立成组核对、模型自己写进兼证栏），立之前都按教材的【辨证要点】数一遍：
// 该证的特异表现至少 2 条（要点只列 1 条时那 1 条 + 共见类症状 2 条），要点写了「与X症状共见」的再要至少 1 条 X 类症状；
// 要点只是一串表现（「以……为主要表现」）的，要至少 3 条、其中 2 条是要点里的。主证教材证型自己的表现（主症、舌、脉）不算——
// 这就是「独立成组」：S161 燥热便秘补的「津亏证」（口干、便干就是热秘本身）、S128 胃肠湿热补的「风邪证」（风团瘙痒就是瘾疹本身）
// 因此不立；L 集心血瘀阻证病历里心悸气短、动则益甚、倦怠乏力、易汗出成组，心气虚证照立。
// 病历表现与教材条目的对应由小任务做（只许从给定条目里选、病历逐字摘录，同义写法算，如「食欲差」之于「纳少」），条数由服务端数。
// 查不到这个证名、或小任务失败：判 unknown，照旧（不因判据缺失而增删兼证）。开关 CDSS_M03_SECONDARY_CRITERIA=false。

export type CriteriaEntry = {
  name: string;
  line: number;
  keyPointsText: string;
  specific: string[];
  category: string | null;
  categoryEntries: string[];
  manifestations: string[];
  /** 组合证（湿热、痰热、痰湿、寒湿）：由这几个证的证候表现合成，判定时每个组成证至少对上 1 条。 */
  components?: string[];
};
const CRITERIA_ENTRIES = new Map<string, CriteriaEntry>((criteriaJson.entries as CriteriaEntry[]).map((entry) => [entry.name, entry]));
const CRITERIA_ALIASES = criteriaJson.aliases as Record<string, string>;
const CRITERIA_SUFFIX_VARIANTS = criteriaJson.nameSuffixVariants as string[];

/** 证名 → 《中医诊断学》条目：原名、受治理的同义名，或「X不足证/X亏虚证」→「X虚证」。 */
export function diagnosticsCriteriaFor(name: string): CriteriaEntry | undefined {
  const clean = compact(name);
  if (!clean) return undefined;
  const withSuffix = clean.endsWith("证") ? clean : `${clean}证`;
  const lookup = (value: string) => CRITERIA_ENTRIES.get(value) ?? CRITERIA_ENTRIES.get(CRITERIA_ALIASES[value] || "");
  const direct = lookup(withSuffix);
  if (direct) return direct;
  for (const suffix of CRITERIA_SUFFIX_VARIANTS) {
    if (withSuffix.endsWith(suffix)) {
      const entry = lookup(`${withSuffix.slice(0, -suffix.length)}虚证`);
      if (entry) return entry;
    }
  }
  return undefined;
}

function criteriaCategoryItems(entry: CriteriaEntry): string[] {
  return [...new Set(entry.categoryEntries.flatMap((name) => {
    const category = CRITERIA_ENTRIES.get(name);
    return category ? [...category.specific, ...category.manifestations] : [];
  }))];
}

export function criteriaItemsFor(entry: CriteriaEntry): string[] {
  return [...new Set([...entry.specific, ...criteriaCategoryItems(entry), ...entry.manifestations])].slice(0, 40);
}

const sharesPrimaryManifestation = (quote: string, primaryTerms: readonly string[]): boolean => {
  const value = compact(quote);
  if (!value) return false;
  const grams = bigramsOf(value);
  return primaryTerms.some((raw) => {
    const term = compact(raw);
    if (term.length < 2) return false;
    if (value.includes(term) || term.includes(value)) return true;
    // 两三个字的摘录，每个字都在主证这条表现里（「头晕」之于「头痛而晕」）：同一表现的不同写法。
    if (value.length <= 3 && [...value].every((char) => term.includes(char))) return true;
    const termGrams = bigramsOf(term);
    let shared = 0;
    for (const gram of grams) if (termGrams.has(gram)) shared += 1;
    return grams.size > 0 && shared / grams.size >= FIT_BIGRAM_SHARE;
  });
};

/** quotes：计入判定的病历摘录（去重、已排除主证同一表现），证素核对给证据标签用。 */
/** strict：不靠证素宽路径（breadth）也够数，即按辨证要点成组（第四十六轮：证名带上分析里的证素要按这一档，立兼证同一判据）。 */
export type CriteriaVerdict = { verdict: "pass" | "fail" | "unknown"; entry?: string; specific: number; category: number; listed: number; distinct: number; quotes?: string[]; observedQuotes?: string[]; strict?: boolean; evidenceDomains?: number; sharedQuotes?: string[] };

/** 小任务给出的对应 → 判定。纯函数，供测试。 */
export function evaluateCriteriaMatches(
  entry: CriteriaEntry,
  matches: ReadonlyArray<{ item: string; quote: string | null }>,
  context: { recordText: string; primaryTerms: readonly string[]; breadth?: boolean },
): CriteriaVerdict {
  const specificSet = new Set(entry.specific);
  const categorySet = new Set(criteriaCategoryItems(entry));
  const manifestSet = new Set(entry.manifestations);
  const affirmedClauses = affirmedClinicalSourceClauses(context.recordText).flatMap((clause) => clause.split(/[，,]/u)).map(compact).filter(Boolean);
  const seenQuotes = new Set<string>();
  // 成组计数可扣除主证共有表现；文字不能把已见的共有表现写成「未见」。
  const observedQuotes = new Set<string>();
  const usedItems = new Set<string>();
  const componentHits = new Map<string, number>();
  let specific = 0;
  // 特异表现病历里有、但与主证同脏同一表现而扣掉的条数（主证心血瘀阻、兼证心阳虚：心悸、胸闷两边都有）。
  let sharedSpecific = 0;
  let category = 0;
  let listed = 0;
  for (const match of matches) {
    const quote = compact(match.quote || "");
    if (quote.length < 2 || quote.length > 20 || seenQuotes.has(quote)) continue;
    if (!affirmedClauses.some((clause) => clause.includes(quote) || orderedWithin(clause, quote, quote.length + 3))) continue;
    if (!specificSet.has(match.item) && !categorySet.has(match.item) && !manifestSet.has(match.item)) continue;
    if (usedItems.has(match.item) || [...observedQuotes].some(other => other !== quote && (other.includes(quote) || quote.includes(other)))) continue;
    if (observedQuotes.has(quote)) continue;
    observedQuotes.add(quote);
    usedItems.add(match.item);
    if (sharesPrimaryManifestation(quote, context.primaryTerms)) {
      if (specificSet.has(match.item)) sharedSpecific += 1;
      continue;
    }
    if (specificSet.has(match.item)) specific += 1;
    else if (categorySet.has(match.item)) category += 1;
    else if (manifestSet.has(match.item)) listed += 1;
    else continue;
    seenQuotes.add(quote);
    for (const component of entry.components || []) {
      if (CRITERIA_ENTRIES.get(component)?.manifestations.includes(match.item)) componentHits.set(component, (componentHits.get(component) || 0) + 1);
    }
  }
  // 血虚：病历记录本次血红蛋白低于正常（recordAnemiaGrade 同一读法）算一条独立的客观表现（2026-11-14 第四十五轮：甲方 100 例 C087 Hb108、
  // new40 m20 Hb96、m25 Hb93，面白、舌淡、脉细都在，仍判「血虚的辨证要点未成组出现」）。
  const anemiaSupports = /血虚/u.test(entry.name) && recordAnemiaGrade(context.recordText, undefined) !== undefined;
  if (anemiaSupports) seenQuotes.add("血红蛋白偏低");
  const distinct = seenQuotes.size;
  let pass: boolean;
  if (entry.components?.length) pass = distinct >= 3 && entry.components.every((component) => (componentHits.get(component) || 0) >= 1);
  else if (!entry.keyPointsText) pass = distinct >= 3;
  else if (entry.categoryEntries.length > 0) {
    const needSpecific = Math.min(2, entry.specific.length);
    const needCategory = entry.specific.length >= 2 ? 1 : 2;
    // 与主证同脏：该脏的特异表现两边共有（扣掉了），兼的其实是病性（阳虚、气虚…）。病性那一类症状至少 3 条、
    // 特异表现病历里确实有（独立的加共有的够数）时立——心血瘀阻兼心阳虚，阳虚是另一组证据。
    // 特异表现三条以上都写到了（脾气虚证的纳少、腹胀、便溏）：要点说的就是这一组，不再要求另有共见类（第三十三轮 C02 兼脾虚被撤，治法却留着健脾）。
    pass = (specific >= needSpecific && category >= needCategory) ||
      (specific + sharedSpecific >= needSpecific && category >= 3) ||
      (entry.specific.length >= 3 && specific >= 3);
  } else if (entry.category) pass = specific >= Math.min(2, entry.specific.length) && distinct >= 2;
  // 没有共见类的要点（血虚证「面、睑、唇、舌色淡白，脉细」）：与主证共有的那一条（脾气虚证也有「舌淡」）不另算独立表现，但要点本身是写着的，
  // 特异表现连同共有的够三条也算成组（第四十五轮 C087：面色略白、脉细，舌淡与主证共有）。
  else pass = specific >= Math.min(2, entry.specific.length) && (distinct >= 3 || specific + sharedSpecific >= 3);
  // 证素核对的宽路径（2026-10-31，甲方 10.29 测评：面色萎黄、爪甲色淡、头晕目眩、毛发枯槁「明确的气血两虚表现」被判血虚不够数）：
  //《中医诊断学》血虚证辨证要点只列「面、睑、唇、舌色淡白，脉细」，萎黄、爪甲色淡、头晕眼花都在它的【证候表现】里。证候表现独立成组三条以上，
  // 这一证素就算有据。只用于证素（虚性要素是否有病历支持），立兼证仍按辨证要点。
  // 主证解释不了的独立表现 4 条以上、其中至少 1 条对上要点或共见类，也按辨证要点成组算（见下）；宽路径之前先记下这一档。
  const strict = pass || (!entry.components?.length && distinct >= 4 && specific + category >= 1);
  if (!pass && context.breadth && !entry.components?.length && distinct >= 3) pass = true;
  // 要点是教材的一句话，切出来的条目常对不上写法（血瘀证的要点切成「疼痛」「舌色青紫等」）：第三十三轮刺痛固定、舌有瘀点、脉涩、经血块 6 条独立表现，因为要点只对上 1 条被撤。
  // 主证解释不了的独立表现有 4 条以上、其中至少 1 条对上要点或共见类，算成组。
  if (!pass && !entry.components?.length && distinct >= 4 && specific + category >= 1) pass = true;
  return { verdict: pass ? "pass" : "fail", entry: entry.name, specific, category, listed, distinct, quotes: [...seenQuotes], observedQuotes: [...observedQuotes], strict };
}

const CRITERIA_MATCH_SYSTEM = [
  "你是中医主治医师。下面是教材对某一证候列出的辨证条目（items）。逐条看病历里有没有这一表现。",
  "病历原文肯定写着这一表现时，给出病历里的逐字摘录（不超过16字）；意思相同的写法也算（如“食欲差”之于“纳少”，“大便时稀”之于“便溏”，“动则气短”之于“气短”）。",
  "病历否认的、没写到的、要靠推断的，quote 给 null。一处摘录只对应一条最贴切的条目。",
  "只输出 JSON：{\"matches\":[{\"item\":\"条目原文\",\"quote\":\"病历逐字摘录或null\"}]}",
].join("\n");

function parseCriteriaMatches(content: unknown, items: readonly string[]): Array<{ item: string; quote: string | null }> | undefined {
  if (typeof content !== "string" || !content.trim()) return undefined;
  let parsed: Json | undefined;
  try { parsed = record(JSON.parse(content)); } catch { return undefined; }
  if (!parsed || !Array.isArray(parsed.matches)) return undefined;
  const allowed = new Set(items);
  return parsed.matches.map(record).flatMap((item) => {
    const name = text(item?.item);
    if (!allowed.has(name)) return [];
    const quote = item?.quote == null ? null : text(item.quote);
    return [{ item: name, quote: quote && quote !== "null" ? quote : null }];
  });
}

const CRITERIA_ORGAN_CHARS = /[心肝脾肺肾胃胆肠]/gu;

/**
 * 判据表里没有的合称（肺胃热盛证、心肝火旺证）按脏腑拆开：每个脏腑取表里同时写这个脏腑和这种病性的条目（肺热炽盛证、胃热炽盛证），取最短的一条。
 * 此前查不到条目就跳过核对，模型写什么留什么（2026-10-31 甲方 10.29 测评：肾阴亏虚证兼肺胃热盛证，舌红少津、苔薄、脉细数无力，「虚热之象」）。
 */
export function compoundCriteriaEntries(name: string): CriteriaEntry[] {
  const clean = compact(name).replace(/证$/u, "");
  const organs = [...new Set(clean.match(CRITERIA_ORGAN_CHARS) || [])];
  const natureChars = [...new Set(clean.replace(CRITERIA_ORGAN_CHARS, "").replace(/[盛炽壅蕴]/gu, ""))];
  if (organs.length === 0 || natureChars.length === 0) return [];
  // 按共有的病性字数取条目，其次取多余字最少的（「痰热郁肺」取痰热壅肺证、「肺胃热盛」取肺热炽盛证，不再因为最短和共有一个「热」字落到风热犯肺证）。
  const need = Math.ceil(natureChars.length / 2);
  const pick = (organ: string) => [...CRITERIA_ENTRIES.values()]
    .filter((entry) => entry.name.includes(organ))
    .map((entry) => {
      const core = entry.name.replace(/证$/u, "").replace(CRITERIA_ORGAN_CHARS, "").replace(/[盛炽壅蕴]/gu, "");
      return { entry, shared: natureChars.filter((char) => core.includes(char)).length, extra: [...core].filter((char) => !natureChars.includes(char)).length };
    })
    .filter((item) => item.shared >= need)
    .sort((left, right) => right.shared - left.shared || left.extra - right.extra || left.entry.name.length - right.entry.name.length)[0]?.entry;
  const entries = organs.map(pick);
  return entries.every(Boolean) ? entries as CriteriaEntry[] : [];
}

/**
 * 没有脏腑、判据表也没有的证名（交付证名 241 次里 126 次查不到）按证素合成一个条目：气阴两虚 = 气虚 + 阴虚，痰瘀互结 = 痰 + 血瘀，寒凝血瘀 = 寒 + 血瘀，
 * 风热犯表 = 风 + 热（第三十三轮）。判法与判据表自带的组合证（湿热、痰热）相同：至少 3 条独立表现，每个组成证素至少 1 条。证素对应表在 secondary-structure 数据里。
 */
const ELEMENT_ENTRIES = (secondaryStructureJson as unknown as { criteriaElements?: ReadonlyArray<{ pattern: string; entry: string }> }).criteriaElements || [];
const ELEMENT_TWO_DEFICIENT = new RegExp((secondaryStructureJson as unknown as { criteriaTwoDeficientPattern: string }).criteriaTwoDeficientPattern, "u");
export function elementCompositeCriteriaEntry(name: string): CriteriaEntry | undefined {
  let rest = compact(name).replace(/证$/u, "").replace(CRITERIA_ORGAN_CHARS, "");
  // 「气阴两虚」「气血两亏」：两字各带虚。
  const twoDeficient = rest.match(ELEMENT_TWO_DEFICIENT);
  if (twoDeficient) rest = `${twoDeficient[1]}虚${twoDeficient[2]}虚`;
  const components: string[] = [];
  for (const { pattern, entry } of ELEMENT_ENTRIES) {
    const regex = new RegExp(pattern, "u");
    if (regex.test(rest)) {
      rest = rest.replace(regex, "");
      if (!components.includes(entry) && CRITERIA_ENTRIES.has(entry)) components.push(entry);
    }
  }
  if (components.length === 0) return undefined;
  if (components.length === 1) return CRITERIA_ENTRIES.get(components[0]);
  return {
    name: compact(name),
    line: 0,
    keyPointsText: "",
    specific: [],
    category: null,
    categoryEntries: [],
    manifestations: [...new Set(components.flatMap((component) => CRITERIA_ENTRIES.get(component)?.manifestations || []))],
    components,
  };
}

/** 证名在教材证型表里的行（任一病）：判据表和证素都对不上时，用这一证自己的表现当条目，至少 3 条独立表现才算。 */
function textbookCriteriaEntry(name: string): CriteriaEntry | undefined {
  const row = textbookRowsNamed(name)[0];
  const manifestations = row ? textbookManifestationTerms(row) : [];
  return row && manifestations.length >= 3
    ? { name: row.syndromeName, line: 0, keyPointsText: "", specific: [], category: null, categoryEntries: [], manifestations }
    : undefined;
}

type CriteriaContext = { recordText: string; primaryTerms: readonly string[]; breadth?: boolean };
export type SecondaryCriteriaVerifier = (name: string, context: CriteriaContext, signal?: AbortSignal) => Promise<CriteriaVerdict>;
export type CriteriaMatches = ReadonlyArray<{ item: string; quote: string | null }>;

export function secondaryCriteriaTargets(name: string): CriteriaEntry[] {
  const direct = diagnosticsCriteriaFor(name);
  if (direct && (direct.specific.length > 0 || direct.manifestations.length > 0)) return [direct];
  const parts = compoundCriteriaEntries(name);
  if (!parts.length) {
    const fallback = elementCompositeCriteriaEntry(name) || textbookCriteriaEntry(name);
    return fallback ? [fallback] : [];
  }
  const element = elementCompositeCriteriaEntry(name);
  if (parts.length === 1 && element && element.name !== parts[0].name && !element.components?.includes(parts[0].name) && PATHOGEN_ELEMENT_IN_SYNDROME_NAME.test(compact(name))) {
    const elementNames = element.components?.length ? element.components.filter((item) => !/虚证$/u.test(item)) : [element.name];
    if (elementNames.length > 0 && !/虚证$/u.test(elementNames[0])) return [{
      name: compact(name), line: 0, keyPointsText: "", specific: [], category: null, categoryEntries: [],
      manifestations: [...new Set([parts[0], ...elementNames.map((item) => CRITERIA_ENTRIES.get(item)).filter((item): item is CriteriaEntry => Boolean(item))].flatMap((item) => [...item.specific, ...item.manifestations]))],
      components: [parts[0].name, ...elementNames],
    }];
  }
  return parts;
}

const GROUPED_CRITERIA_SYSTEM = [
  "你是中医主治医师，逐组核对教材辨证条目。每组是教材对一个证候列出的条目（items）。逐条看病历里有没有这一表现。",
  "病历原文肯定写着这一表现时才算，意思相同的写法也算（如“食欲差”之于“纳少”，“大便时稀”之于“便溏”）；既往史、否认的、没写到的、要靠推断的、治疗本身都不算。",
  "先看要点（keyPoints），再看其余条目；一处摘录在一组里只对应一条最贴切的条目。摘录按病历逐字写，2至16字。",
  "只输出 JSON 对象：键是组编号（从0起），值是 [\"该组 items 里的条目原文\",\"病历逐字摘录\"] 的数组，例如 {\"0\":[[\"便溏\",\"大便时稀\"]],\"1\":[]}。条目照抄 items 里的文字，不写序号；没有对上的输出空数组；每组都要有。",
].join("\n");

/**
 * 合并核对的回复 → 每组的条目与摘录。第五十轮起回的是「条目下标」，模型常写条目文字、自己的序号或不套外层数组，整组作废后当「未知」放行：
 * 739 份里核对补上的 25 条兼证全是「未知」，模型自写的兼证 31 条有 22 条没真正核过（第一一四轮）。改成照抄条目原文；
 * 写了却一条都对不上条目的组当没核对，不当「一条都没有」。纯函数，供测试。
 */
export function parseGroupedCriteriaMatches(content: unknown, entries: ReadonlyArray<{ name: string; items: readonly string[] }>): Map<string, CriteriaMatches> | undefined {
  let value: Json | undefined;
  try { value = typeof content === "string" ? record(JSON.parse(content)) : undefined; } catch { return undefined; }
  if (!value) return undefined;
  const reply = value;
  const matches = new Map<string, CriteriaMatches>();
  entries.forEach(({ name, items }, index) => {
    const group = reply[String(index)];
    if (!Array.isArray(group)) return;
    const allowed = new Set(items);
    // 只有一条时模型有时不套外层数组：["脉弦","弦"]。
    const pairs: unknown[] = group.length === 2 && group.every((part) => typeof part === "string") ? [group] : group;
    const read = pairs.flatMap((pair) => Array.isArray(pair) && allowed.has(text(pair[0])) && typeof pair[1] === "string" ? [{ item: text(pair[0]), quote: pair[1] }] : []);
    if (pairs.length > 0 && read.length === 0) return;
    matches.set(name, read);
  });
  return matches;
}

/** Same task name, timeout and output budget as the single-entry verifier. */
export async function requestGroupedSecondaryCriteria(
  targets: readonly CriteriaEntry[], recordText: string, signal?: AbortSignal, primary?: { name: string; secondaryNames: readonly string[]; manifestations: readonly string[] },
): Promise<Map<string, CriteriaMatches>> {
  if (!targets.length || !criteriaCheckEnabled()) return new Map();
  const entries = targets.map(target => ({ name: target.name, keyPoints: target.keyPointsText, items: criteriaItemsFor(target) }));
  const parsed = await smallJsonTask("m03_secondary_criteria", [
    { role: "system", content: primary?.secondaryNames.length ? GROUPED_CRITERIA_SYSTEM + "\n对已列兼证，只摘主证与其教材表现不能充分解释的独立表现。两证共有的症状不计入兼证。" : GROUPED_CRITERIA_SYSTEM },
    { role: "user", content: JSON.stringify({ entries, primary, record: recordText.slice(0, MAX_RECORD_CHARS) }) },
  ], 1_000, (content) => parseGroupedCriteriaMatches(content, entries), signal);
  // 核对没读成的组数进遥测：这一步曾静默失效六十多轮。
  console.info("[tcm-cdss:telemetry] m03_secondary_criteria_grouped", { groups: entries.length, read: parsed?.size ?? 0 });
  return parsed || new Map();
}

export const sharesPrimaryCriteriaManifestation = sharesPrimaryManifestation;

/** 一个兼证名按辨证要点核一遍。查不到条目或小任务失败为 unknown。breadth：证素核对用的宽路径（见 evaluateCriteriaMatches）。 */
export async function verifySecondaryByCriteria(
  name: string,
  context: { recordText: string; primaryTerms: readonly string[]; breadth?: boolean },
  signal?: AbortSignal,
): Promise<CriteriaVerdict> {
  const unknown: CriteriaVerdict = { verdict: "unknown", specific: 0, category: 0, listed: 0, distinct: 0 };
  const verifyEntry = async (target: CriteriaEntry): Promise<CriteriaVerdict> => {
    const items = criteriaItemsFor(target);
    const recordText = context.recordText.slice(0, MAX_RECORD_CHARS);
    const matches = await smallJsonTask("m03_secondary_criteria", [
      { role: "system", content: CRITERIA_MATCH_SYSTEM + (context.primaryTerms.length ? "\n主证表现能够解释的条目不计为兼证独立证据。" : "") },
      { role: "user", content: JSON.stringify({ syndrome: target.name, keyPoints: target.keyPointsText, primaryManifestations: context.primaryTerms, items, record: recordText }) },
    ], 700, (content) => parseCriteriaMatches(content, items), signal);
    return matches ? evaluateCriteriaMatches(target, matches, context) : { ...unknown, entry: target.name };
  };
  const targets = secondaryCriteriaTargets(name);
  if (targets.length === 0) {
    console.info("[tcm-cdss:telemetry] m03_secondary_criteria_miss", { name: compact(name).slice(0, 12) });
    return unknown;
  }
  const verdicts = await Promise.all(targets.map(verifyEntry));
  if (verdicts.length === 1) return verdicts[0];
  if (verdicts.some((item) => item.verdict === "unknown")) return unknown;
  const failing = verdicts.find((item) => item.verdict === "fail");
  return failing ?? verdicts[0];
}

/** 主证教材证型自己的表现（主症短语 + 舌 + 脉），用来判兼证的支持表现是否独立。 */
export function primaryManifestationTerms(row: TextbookSyndromeRow | undefined): string[] {
  if (!row) return [];
  return [...textbookManifestationTerms(row), ...[row.tongue, row.pulse].flatMap((value) => String(value || "").split(/[，,、；;。]/u))]
    .map((item) => item.trim()).filter((item) => item.length >= 2);
}

// 证名寒热字样（受治理来源：src/data/tcm-secondary-syndrome-structure.source.json）。
const anyOf = (terms: readonly string[]) => new RegExp(terms.join("|"), "u");
const wholeNameOf = (terms: readonly string[]) => new RegExp(`^(?:${terms.join("|")})证?$`, "u");
const HEAT_SYNDROME = anyOf(secondaryStructureJson.heatSyndromeTerms);
const COLD_SYNDROME = anyOf(secondaryStructureJson.coldSyndromeTerms);
const MIXED_COLD_HEAT = anyOf(secondaryStructureJson.mixedColdHeatTerms);
const DEFICIENT_HEAT_SECONDARY = wholeNameOf(secondaryStructureJson.deficientHeatSecondaryNames);
const DEFICIENT_COLD_SECONDARY = wholeNameOf(secondaryStructureJson.deficientColdSecondaryNames);
const YIN_DEFICIENT_PRIMARY = anyOf(secondaryStructureJson.yinDeficiencyPrimaryTerms);
const YANG_DEFICIENT_PRIMARY = anyOf(secondaryStructureJson.yangDeficiencyPrimaryTerms);
const NO_SEPARATE_SECONDARY = anyOf(secondaryStructureJson.noSeparateSecondaryPhrases);
/**
 * 模型自写的兼证与主证在结构上不成立（第二十四轮，甲方 10/26 K04「风热犯肺证」兼「风寒表证」、治法里还加了「散寒」；甲方标准病历 6
 * 一次生成「肾阴虚证」兼「虚热证」）：
 *   · 寒热相反：主证属热、兼证属寒（或反过来），而证名与依据都没有写成寒热错杂的那几种（表寒里热、寒包火、上热下寒…）；
 *   · 主证已经包含：兼证去掉「证」字后是主证名的一部分，或阴虚主证下的「虚热/虚火」、阳虚主证下的「虚寒」。
 * 证名词是封闭的病性字样（不靠模型），与辨证要点核对（verifySecondaryByCriteria）互不替代：这里只拦结构上自相矛盾或重复的。
 */
/**
 * 依据自己否认了这一兼证（定稿后重写的依据也用同一判据，第七十轮）：
 *   · 一句说没有独立的兼证（「属兼湿而非独立兼证」，第三十六轮甲方 11/2），不点名也算：兼证栏写的就是它；
 *   · 说这组表现「非独立病证」「不另立」，那一分句说到兼证名里至少两个字（「火热扰心」对「心火亢盛」，2026-10-26 甲方测评病历 10）；
 *   · 排除了这一型（「故不归寒凝或湿热」，第二十七轮 C061）：排除语之后说到兼证名里连续两个字，或兼证名末字加「证」的类名
 *    （「故暂不属脱证」对「心阳暴脱证」，第七十轮交付 100 例 D096）。只看排除语之后，前半句讲别的不算。
 */
export function rationaleDeniesSecondary(secondary: string, rationaleText: string): boolean {
  const s = compact(secondary).replace(/证$/u, "");
  if (!s || !rationaleText) return false;
  if (NO_SEPARATE_SECONDARY.test(rationaleText.normalize("NFKC"))) return true;
  const secondaryChars = new Set([...s].filter((character) => /[\u4e00-\u9fff]/u.test(character)));
  if (rationaleText.split(/[。；;\n]/u).some((clause) => deniesSeparateSecondaryPattern(clause) &&
    [...secondaryChars].filter((character) => clause.includes(character)).length >= 2)) return true;
  const corePairs = [...new Set([...s].slice(0, -1).map((character, index) => `${character}${s[index + 1]}`))].filter((pair) => /^[\u4e00-\u9fff]{2}$/u.test(pair));
  const categoryName = /[\u4e00-\u9fff]$/u.test(s) ? `${s.slice(-1)}证` : "";
  return rationaleText.split(/[。；;\n]/u).some((clause) => {
    const at = ruleOutCueIndex(clause);
    const tail = at >= 0 ? clause.slice(at) : "";
    return at >= 0 && (corePairs.some((pair) => tail.includes(pair)) || (categoryName !== "" && tail.includes(categoryName)));
  });
}

export function secondaryStructurallyInvalid(primary: string, secondary: string, rationaleText = "", disease = ""): "cold_heat_conflict" | "entailed_by_primary" | "declared_not_independent" | "not_a_syndrome" | "sibling_textbook_type" | undefined {
  const p = compact(primary).replace(/证$/u, "");
  const sRaw = compact(secondary);
  const s = sRaw.replace(/证$/u, "");
  if (!p || !s) return undefined;
  // 兼证是同一教材病下与主证并列的另一型（乳蛾：风热外袭证与肺胃热盛证是轻重两型）：教材分型是互为替代的，一主一兼等于两型并存
  //（2026-11-08 第三十七轮，甲方 11.05 病历2 复测）。教材专设的「兼证」组（感冒夹湿、夹暑这类）不在此列。
  if (disease) {
    const primaryRow = textbookRowForSyndrome(disease, primary);
    const secondaryRow = textbookRowForSyndrome(disease, secondary);
    if (primaryRow && secondaryRow && primaryRow !== secondaryRow &&
      !/兼|夹/u.test(String(secondaryRow.group || ""))) return "sibling_textbook_type";
  }
  // 兼证栏写的是病名不是证（第三十三轮：便秘·阴虚秘兼「月经先期」）：别的病由鉴别或加减说，不是证候。
  if (!sRaw.endsWith("证") && isTextbookDiseaseName(s)) return "not_a_syndrome";
  if (rationaleDeniesSecondary(secondary, rationaleText)) return "declared_not_independent";
  if (s.length >= 2 && p.includes(s)) return "entailed_by_primary";
  if (YIN_DEFICIENT_PRIMARY.test(p) && DEFICIENT_HEAT_SECONDARY.test(sRaw)) return "entailed_by_primary";
  if (YANG_DEFICIENT_PRIMARY.test(p) && DEFICIENT_COLD_SECONDARY.test(sRaw)) return "entailed_by_primary";
  if (MIXED_COLD_HEAT.test(`${p}${s}${rationaleText}`)) return undefined;
  // 病性字样按完整证名读（「肺热证」的「热证」去掉「证」字就认不出）。
  const pRaw = compact(primary);
  const primaryHeat = HEAT_SYNDROME.test(pRaw) && !COLD_SYNDROME.test(pRaw);
  const primaryCold = COLD_SYNDROME.test(pRaw) && !HEAT_SYNDROME.test(pRaw);
  const secondaryHeat = HEAT_SYNDROME.test(sRaw) && !COLD_SYNDROME.test(sRaw);
  const secondaryCold = COLD_SYNDROME.test(sRaw) && !HEAT_SYNDROME.test(sRaw);
  if ((primaryHeat && secondaryCold) || (primaryCold && secondaryHeat)) return "cold_heat_conflict";
  return undefined;
}

/**
 * 要补的兼证与模型自写兼证过同一道结构判据（寒热相反、主证已包含、依据自称非独立；secondaryStructurallyInvalid）。
 * 此前只有模型自写的那一栏过这一道，补兼证这条路（依据里的兼夹说法、找第二组）没有：甲方接口病例「风热犯肺证」被补成「兼风寒表证」、
 * 治法末尾多出「辛温解表」（第二十七轮 qwen 评审 api-641286fcfcbf）。不成立时与辨证要点不够数同样处理：依据里自称兼夹的那几句删掉，否则不动。
 */
export function structurallyAdmissibleSecondaryDecision(
  decision: SecondaryConsistencyDecision | undefined,
  claimDecision: SecondaryConsistencyDecision | undefined,
  context: { primarySyndrome: string; rationale: string; pathogenesis: string; claims: readonly string[]; disease?: string },
): { decision: SecondaryConsistencyDecision | undefined; rejected?: ReturnType<typeof secondaryStructurallyInvalid> } {
  if (decision?.decision !== "add") return { decision };
  const rejected = secondaryStructurallyInvalid(context.primarySyndrome, decision.secondarySyndrome, `${context.rationale}${context.pathogenesis}`, context.disease);
  if (!rejected) return { decision };
  const removable = context.claims.filter((clause) => secondaryPatternClaims(clause).length > 0 || declaresSecondaryMechanism(clause));
  return {
    decision: claimDecision?.decision === "remove" ? claimDecision : removable.length > 0 ? { decision: "remove", clauses: removable } : undefined,
    rejected,
  };
}

/** 撤下模型自写的兼证：兼证栏去掉它，治法里只属于它的项去掉，依据与病机里「兼X」的字样去掉。纯函数，供测试。 */
/**
 * 兼证与证候鉴别互相否定（团队 2026-12-01 审核，交付百例 D096：兼证「心阳暴脱证」，同一份证候鉴别写「与心阳欲脱证鉴别……故暂不属脱证」）。
 * 第六十七轮只查了辨证依据，这句在证候鉴别里。兼证可由几个环节加上（模型自写、依据里的兼夹说法、证素闭合把脱证提为兼证），
 * 各环节手里的文字不同，所以在它们都跑完之后再查一遍：鉴别的那个证与兼证是同一类（证名相同，或末字相同且另有两个字相同：
 * 心阳欲脱—心阳暴脱），而它的鉴别要点按 rationaleDeniesSecondary 的同一判据排除了这一类时，撤下兼证连同只为它写的治法。
 * 返回撤下的个数。
 */
export function withoutSecondariesDeniedByDifferentials(root: Json): number {
  const overview = record(root.overview);
  if (!overview || !Array.isArray(overview.secondarySyndromes) || !Array.isArray(overview.tcmDifferentials)) return 0;
  const core = (name: string) => compact(name).replace(/证$/u, "");
  const sameClass = (left: string, right: string) => {
    const a = core(left), b = core(right);
    if (!a || !b) return false;
    if (a === b) return true;
    if (a.slice(-1) !== b.slice(-1)) return false;
    const rest = new Set([...b.slice(0, -1)]);
    return [...new Set([...a.slice(0, -1)])].filter((character) => rest.has(character)).length >= 2;
  };
  const rows = (overview.tcmDifferentials as unknown[]).map((item) => record(item)).filter((item): item is Json => Boolean(item));
  const primary = text(overview.primarySyndrome);
  const therapy = textbookRowForSyndrome(text(overview.tcmDiseaseName), primary)?.therapy || "";
  let withdrawn = 0;
  for (const name of (overview.secondarySyndromes as unknown[]).map((item) => text(item)).filter(Boolean)) {
    const denied = rows.some((row) => sameClass(name, text(row.syndrome)) &&
      rationaleDeniesSecondary(name, `${text(row.distinguishingPoints)}。${text(row.reason)}`));
    if (denied && withdrawSecondarySyndrome(root, name, therapy)) withdrawn += 1;
  }
  if (withdrawn > 0) console.info("[tcm-cdss:telemetry] m03_secondary_denied_by_differential", { withdrawn });
  return withdrawn;
}

export function withdrawSecondarySyndrome(root: Json, name: string, primaryTextbookMethod = ""): boolean {
  const overview = record(root.overview);
  if (!overview || !Array.isArray(overview.secondarySyndromes)) return false;
  const current = overview.secondarySyndromes as unknown[];
  const remaining = current.filter((item) => compact(text(item)) !== compact(name));
  if (remaining.length === current.length) return false;
  overview.secondarySyndromes = remaining;
  const primary = text(overview.primarySyndrome);
  const therapy = record(root.therapy);
  const method = text(therapy?.overallMethod);
  if (therapy && method) {
    const only = therapyItemsOnlyFor(method, name, primary, primaryTextbookMethod);
    const items = method.split(/[，,、；;]/u).map((item) => item.trim()).filter(Boolean);
    const kept = items.filter((item) => !only.includes(item));
    if (kept.length > 0 && kept.length < items.length) therapy.overallMethod = kept.join("，");
  }
  const core = compact(name).replace(/证$/u, "");
  if (core.length >= 2) {
    const escaped = core.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // 「…为肝木乘脾，故兼脾虚湿滞。」连「故」一起去掉，只去「兼…」会留下「…，故。」（第三十三轮 C02、W33、W39、W46）。
    const claim = new RegExp(`(?:[，,；;]?(?:故|因而|因此|遂))?[，,；;]?(?:兼|夹)(?:有|见|夹)?[\\u4e00-\\u9fff]{0,4}?${escaped}(?:之象|之候|之证|证)?`, "gu");
    for (const key of ["tcmDiagnosticRationale", "overallPathogenesis"] as const) {
      const value = text(overview[key]);
      const next = value.replace(claim, "").replace(/^[，,；;]+/u, "");
      if (next !== value && next.length >= (key === "tcmDiagnosticRationale" ? 20 : 10)) overview[key] = next;
    }
  }
  return true;
}

/** 把决定落到中医半上：补兼证（并列治法）或删分句。纯函数，供测试。 */
export function applySecondaryConsistencyDecision(root: Json, decision: SecondaryConsistencyDecision): boolean {
  const overview = record(root.overview);
  if (!overview) return false;
  if (decision.decision === "add") {
    overview.secondarySyndromes = [decision.secondarySyndrome];
    const therapy = record(root.therapy);
    const method = text(therapy?.overallMethod);
    // 并列治法后去掉同义重复（「和血通络，活血通络」SD-451922）。
    if (therapy && method && !compact(method).includes(compact(decision.method))) therapy.overallMethod = withoutRedundantTherapyPhrases(`${method}，${decision.method}`);
    // 依据与病机里「不另立兼证/主证可释」的分句与补上的兼证相抵，去掉（MTCMB-21、MTCMB-90）；去掉后太短就不动。
    for (const key of ["tcmDiagnosticRationale", "overallPathogenesis"] as const) {
      const value = text(overview[key]);
      const denials = value.split(/[，,。；;]/u).map((clause) => clause.trim()).filter((clause) => clause && deniesSeparateSecondaryPattern(clause));
      if (denials.length === 0) continue;
      const next = withoutClauses(value, denials);
      if (next.length >= (key === "tcmDiagnosticRationale" ? 20 : 10)) overview[key] = next;
    }
    return true;
  }
  if (decision.decision === "remove") {
    const rationale = text(overview.tcmDiagnosticRationale);
    const pathogenesis = text(overview.overallPathogenesis);
    // 只删自称兼夹的那一小句（「故兼有血虚」），解释表现的那一小句（「为营血亏虚、血脉不充」）留着：它有没有依据由证素核对判（m03-element-support），
    // 此前一并删掉，留下「面色少华、月经量少、脉沉细，合为痛痹」（第三十五轮 A16，证素核对其实是通过的）。一句都认不出兼夹字样时按原样删。
    const declaring = decision.clauses.filter((clause) => DECLARES_ACCOMPANYING_PATTERN.test(clause));
    const clauses = declaring.length > 0 ? declaring : decision.clauses;
    const nextRationale = withoutClauses(rationale, clauses);
    const nextPathogenesis = withoutClauses(pathogenesis, clauses);
    // 删到只剩寥寥几字就不删（依据空了比矛盾更糟）。
    if (rationale && nextRationale.length < 20) return false;
    if (pathogenesis && nextPathogenesis.length < 10) return false;
    if (nextRationale === rationale && nextPathogenesis === pathogenesis) return false;
    overview.tcmDiagnosticRationale = nextRationale;
    overview.overallPathogenesis = nextPathogenesis;
    return true;
  }
  return false;
}

/**
 * 中医半返回后的收口：兼证栏为空、而辨证依据或病机写了兼夹病机时，补兼证或删说法。其余情况与任何失败都原样返回。
 */
export async function reconcileSecondarySyndromes(
  tcmContent: string,
  context: { recordText: string },
  signal?: AbortSignal,
  verify: SecondaryCriteriaVerifier = verifySecondaryByCriteria,
  strictAdd = false,
): Promise<string> {
  if (!enabled()) return tcmContent;
  let root: Json | undefined;
  try { root = record(JSON.parse(tcmContent)); } catch { return tcmContent; }
  const overview = record(root?.overview);
  if (!root || !overview) return tcmContent;
  const secondary = Array.isArray(overview.secondarySyndromes) ? overview.secondarySyndromes.filter((item) => text(item)) : [];
  const primarySyndrome = text(overview.primarySyndrome);
  const rationale = text(overview.tcmDiagnosticRationale);
  const pathogenesis = text(overview.overallPathogenesis);
  if (!primarySyndrome) return tcmContent;
  const textbookRow = textbookRowForSyndrome(text(overview.tcmDiseaseName), primarySyndrome);
  const primaryTerms = primaryManifestationTerms(textbookRow);
  // 模型自己写进兼证栏的：先撤结构上不成立的（寒热相反、主证已包含，secondaryStructurallyInvalid），再按辨证要点逐个核
  //（evaluateCriteriaMatches），不够数的撤下（连同只为它写的治法与「兼X」字样）；后一步默认关，见 criteriaWithdrawModelSecondary。
  if (secondary.length > 0) {
    let structural = 0;
    const structuralReasons: string[] = [];
    for (const name of secondary) {
      const reason = secondaryStructurallyInvalid(primarySyndrome, text(name), `${rationale}${pathogenesis}`, text(overview.tcmDiseaseName));
      if (reason && withdrawSecondarySyndrome(root, text(name), textbookRow?.therapy || "")) {
        structural += 1;
        structuralReasons.push(reason);
      }
    }
    if (structural > 0) console.info("[tcm-cdss:telemetry] m03_secondary_structural", { withdrawn: structural, reasons: structuralReasons });
    const remainingSecondary = Array.isArray(overview.secondarySyndromes) ? overview.secondarySyndromes.filter((item) => text(item)) : [];
    if (remainingSecondary.length === 0 || !criteriaWithdrawModelSecondary(strictAdd)) return structural > 0 ? JSON.stringify(root) : tcmContent;
    const verdicts = await Promise.all(remainingSecondary.map((name) => verify(text(name), { recordText: context.recordText, primaryTerms }, signal)));
    let withdrawn = structural;
    remainingSecondary.forEach((name, index) => {
      const verdict = verdicts[index];
      if ((verdict.verdict === "fail" || (strictAdd && verdict.verdict === "pass" && verdict.strict === false)) &&
          withdrawSecondarySyndrome(root!, text(name), textbookRow?.therapy || "")) withdrawn += 1;
    });
    console.info("[tcm-cdss:telemetry] m03_secondary_criteria", {
      source: "model", candidates: secondary.length, withdrawn,
      verdicts: verdicts.map((item) => `${item.entry || "?"}:${item.verdict}:${item.specific}/${item.category}/${item.distinct}`),
    });
    return withdrawn > 0 ? JSON.stringify(root) : tcmContent;
  }
  // 自称兼夹的分句（「为X之兼象」「心脾同病」）也算；只用病机词解释某个伴随表现的分句（「纳差便溏为脾运不健」）默认不算——
  // 2026-10-19 离线量：宽判据在验收主集新触发 157 例、52 例补了兼证，其中有甲方标准病历 4（肝气犯胃证补成兼肝郁脾虚证，
  // 甲方标准答案无兼证，10/13 起的口径是伴随症状进加减、不进主方）。CDSS_M03_SECONDARY_BROAD_TRIGGER=all 打开宽判据，=false 只留兼/夹说法。
  const trigger = broadTrigger();
  const claims = [...new Set([
    ...secondaryPatternClaims(rationale, pathogenesis),
    ...(trigger === "off" ? [] : mechanismClaimsUncoveredBy(primarySyndrome, rationale, pathogenesis)
      .filter((clause) => trigger === "all" || declaresSecondaryMechanism(clause))),
  ])].slice(0, 6);
  const method = text(record(root.therapy)?.overallMethod);
  // 第二条路的闸门：主证对得上教材证型、且病历对它的吻合度达到 GROUP_CHECK_FIT_CEILING 时不另找第二组；对不上教材行时不设闸。
  // 未定主证（unresolved）不找。
  const fit = textbookRow ? textbookPatternFit(textbookRow, context.recordText) : undefined;
  const groupCheck = groupCheckEnabled() && text(overview.primarySyndromeResolution) !== "unresolved" &&
    (fit === undefined || fit < GROUP_CHECK_FIT_CEILING);
  if (claims.length === 0 && !groupCheck) return tcmContent;
  // 两条路并行（找组与依据里的兼夹说法核对各发一次小任务，互不等待）；第一条路补兼证优先，其次第二条路，最后才是第一条路的「删说法」。
  const [claimDecision, groupDecision] = await Promise.all([
    claims.length > 0
      ? decideSecondaryConsistency({ recordText: context.recordText, primarySyndrome, rationale, pathogenesis, method, claims }, signal)
      : Promise.resolve(undefined),
    groupCheck
      ? decideIndependentGroup({ recordText: context.recordText, primarySyndrome, method, textbookRow, editableText: `${rationale}\n${pathogenesis}` }, signal)
      : Promise.resolve(undefined),
  ]);
  let decision: SecondaryConsistencyDecision | undefined = claimDecision?.decision === "add" ? claimDecision : groupDecision || claimDecision;
  const structural = structurallyAdmissibleSecondaryDecision(decision, claimDecision, { primarySyndrome, rationale, pathogenesis, claims, disease: text(overview.tcmDiseaseName) });
  decision = structural.decision;
  const structurallyInvalidAddition = structural.rejected;
  // 立之前按辨证要点核一遍（两条路同一判据），过了才立：模型没写、服务端自己要加的，没核成（查不到条目、任务失败）也不立。
  // 不够数：依据里自称兼夹的那几句删掉（第一条路原本的「删说法」）；没核成的不删话。
  let criteria: CriteriaVerdict | undefined;
  if (decision?.decision === "add" && criteriaCheckEnabled()) {
    criteria = await verify(decision.secondarySyndrome, { recordText: context.recordText, primaryTerms }, signal);
    if (criteria.verdict !== "pass" || (strictAdd && !criteria.strict)) {
      const removable = criteria.verdict === "unknown" ? [] : claims.filter((clause) => secondaryPatternClaims(clause).length > 0 || declaresSecondaryMechanism(clause));
      decision = claimDecision?.decision === "remove" ? claimDecision : removable.length > 0 ? { decision: "remove", clauses: removable } : undefined;
    }
  }
  const applied = decision ? applySecondaryConsistencyDecision(root, decision) : false;
  console.info("[tcm-cdss:telemetry] m03_secondary_consistency", {
    claims: claims.length,
    decision: decision?.decision || "unavailable",
    applied,
    ...(groupCheck ? { group: groupDecision ? "add" : "none", fit: fit === undefined ? null : Math.round(fit * 100) / 100 } : {}),
    ...(criteria ? { criteria: `${criteria.entry || "?"}:${criteria.verdict}:${criteria.specific}/${criteria.category}/${criteria.distinct}` } : {}),
    ...(structurallyInvalidAddition ? { structural: structurallyInvalidAddition } : {}),
  });
  return applied ? JSON.stringify(root) : tcmContent;
}
