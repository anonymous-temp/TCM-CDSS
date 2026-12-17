import "server-only";

import { unfitClinicalItems } from "./clinical-item-screen.server";
import { canonicalTcmSyndromeTerm } from "./clinical-governance-tables";
import { memoizedSmallTask, smallTaskMemoKey } from "./small-task-memo.server";
import { createTextModelClient, getControlledTerminologyModelConfig, textModelRequestTuning } from "./text-model";
import { observeModelTask } from "./cdss-model-task-telemetry";
import { crossVendorJsonTask } from "./cross-model-small-task.server";
import { quoteGroundedInText } from "./verbatim-quote";
import { MIN_TCM_DIFFERENTIALS, WESTERN_DISEASE_FORM, resolveTcmDiseaseDifferentialName, tcmDifferentialDiseaseKey } from "./tcm-disease-differential-normalization";
import { textbookSectionDeliveryName } from "./clinical-terminology";
import { modelTypicalManifestation, textbookDiseaseTypicalManifestation, textbookDifferentialSharesAffirmedFinding, textbookDifferentialSharesChiefComplaint, diseaseNameWithRecordSubtype, splitTextbookDiseaseSubtype, tcmDifferentialDiseaseFitsPatient, textbookCandidatesForCase, textbookDiseaseNamesForCase, textbookDifferentialFitsSubtype, textbookDifferentialsForDisease, tcmDifferentialSelfDeclaredUnrelated, differentialIsCurrentSubtypeForm } from "./tcm-textbook-syndromes";

/**
 * 中医鉴别（病名级、证候级）不足两项时，只补写缺的那几项（2026-10-14 起补写病名级为空的；2026-10-19 第九轮改为补到两项）。
 *
 * 甲方验收「鉴别诊断覆盖率 ≥90%：存在明显需鉴别病种/证候时，至少各有 2 条，遗漏判负」。第八轮 1081 份输出里病名鉴别不足两条的有三成：
 * 提示词原先写「每例 1–2 项」，模型写一条就算守约；教材对 331 个病名只有 123 个列有两个以上能留在交付结果里的中医病证名。
 *
 * 做法承袭 10.12 整改方案的「只重写这一项」：模型已写的、能留下的鉴别原样保留，缺几项就补几项；补写的小任务对着本例病历写区分要点，
 * 教材所列的鉴别病证是闭集候选（教材原文只作知识来源，不再直接贴给医生）。服务端只核对：病名过同一个归一判据
 *（resolveTcmDiseaseDifferentialName：只收中医病名，西医病名丢掉）、不重复、区分要点确实在说本例。
 * 证候鉴别同理：候选取教材该病下的其他证型，教材没有时由模型提出、并要过受治理证候词表。
 *
 * 边界：
 *  · 只在保留下来的鉴别少于两项时调用，其余病例不多一次调用；病名与证候两项并行，各自超时互不影响；
 *  · 教材所列的鉴别病证不足时，由模型提出中医病名补足，名字仍过同一个归一函数；
 *  · 证候鉴别只在模型已经写了至少一项时补（模型整栏留空并写明「资料不足以鉴别」的，不替它改口）；
 *  · 只写 overview.tcmDiseaseDifferentials / tcmDifferentials 这两项，不动病名、证候与其余字段；之后照常走既有的归一、接地与签名；
 *  · 超时、未配置、输出非法都原样返回——交付面的教材原文兜底仍在。
 * 开关：CDSS_TCM_DIFFERENTIAL_AUTHORING=false 关闭。
 */
const TIMEOUT_MS = (() => {
  const value = Number(process.env.TCM_DIFFERENTIAL_AUTHORING_TIMEOUT_MS || 6_000);
  return Number.isFinite(value) && value >= 2_000 && value <= 12_000 ? Math.round(value) : 6_000;
})();
const MAX_RECORD_CHARS = 1_800;
/** 单次补写最多几项（病名、证候都一样）。 */
const MAX_ENTRIES = MIN_TCM_DIFFERENTIALS;
/** 给模型看的教材候选个数上限。 */
const MAX_CANDIDATES = 4;

function enabled(): boolean {
  return process.env.CDSS_TCM_DIFFERENTIAL_AUTHORING !== "false";
}

/** 教材所列不够时，给模型一份规范中医病名的闭集（教材病名）供选，而不是让它凭记忆写；CDSS_TCM_DIFFERENTIAL_NAME_LIST=false 关闭。 */
function nameListEnabled(): boolean {
  return process.env.CDSS_TCM_DIFFERENTIAL_NAME_LIST !== "false";
}

export type AuthoredTcmDiseaseDifferential = {
  diseaseName: string;
  reason: string;
  typicalManifestation: string;
  distinguishingPoints: string;
  nextCheck: string | null;
};

export type AuthoredTcmSyndromeDifferential = {
  syndrome: string;
  reason: string;
  typicalManifestation: string;
  distinguishingPoints: string;
  nextCheck: string | null;
};

const text = (value: unknown) => typeof value === "string" ? value.trim().replace(/\s+/g, "") : "";

/** 模型输出 → 可用的鉴别条目：名字过 accept，区分要点以「本例」起头、确实在说本例，各栏长度合规。 */
function parseAuthoredEntries<K extends "diseaseName" | "syndrome">(
  content: unknown,
  nameKey: K,
  accept: (name: string) => string | undefined,
  max: number,
): Array<Record<K, string> & { reason: string; typicalManifestation: string; distinguishingPoints: string; nextCheck: string | null }> {
  if (typeof content !== "string" || !content.trim()) return [];
  let parsed: unknown;
  try { parsed = JSON.parse(content); } catch { return []; }
  const list = parsed && typeof parsed === "object" ? (parsed as { differentials?: unknown }).differentials : undefined;
  if (!Array.isArray(list)) return [];
  const out: Array<Record<K, string> & { reason: string; typicalManifestation: string; distinguishingPoints: string; nextCheck: string | null }> = [];
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    const name = accept(text(item[nameKey])) || "";
    const distinguishingPoints = text(item.distinguishingPoints);
    const typicalManifestation = text(item.typicalManifestation);
    const reason = text(item.reason);
    const nextCheck = text(item.nextCheck);
    if (!name || out.some((entry) => nameKey === "diseaseName"
      ? tcmDifferentialDiseaseKey(entry[nameKey]) === tcmDifferentialDiseaseKey(name)
      : entry[nameKey] === name)) continue;
    if (!/^本例/.test(distinguishingPoints) || distinguishingPoints.length < 8 || distinguishingPoints.length > 70) continue;
    if ((nameKey === "syndrome" && typicalManifestation.length < 4) || typicalManifestation.length > 600) continue;
    if (reason.length < 2 || reason.length > 30) continue;
    if (/教材|原文|定义为/.test(`${distinguishingPoints}${reason}`)) continue;
    out.push({
      [nameKey]: name, reason, typicalManifestation, distinguishingPoints, nextCheck: nextCheck && nextCheck.length <= 30 ? nextCheck : null,
    } as Record<K, string> & { reason: string; typicalManifestation: string; distinguishingPoints: string; nextCheck: string | null });
    if (out.length >= max) break;
  }
  return out;
}

export function parseAuthoredTcmDiseaseDifferentials(
  content: unknown,
  allowedNames: readonly string[] | ((name: string) => string | undefined),
  max = MAX_ENTRIES,
  recordText?: string,
): AuthoredTcmDiseaseDifferential[] {
  const allowed = typeof allowedNames === "function" ? undefined : new Set(allowedNames);
  const accept = (name: string) => allowed ? (allowed.has(name) ? name : undefined) : (allowedNames as (name: string) => string | undefined)(name);
  return parseAuthoredEntries(content, "diseaseName", (name) => {
    const resolved = accept(name);
    // 传入判定函数时由它决定收不收（authorTcmDiseaseDifferentials：教材列出、规范病名清单或与主症相交），这里不再按交集筛第二遍——
    // 筛第二遍时清单里的病名一个也进不来（第四十七轮终测鉴别不足 2 项的来源之一）。
    return resolved && (typeof allowedNames === "function" || !recordText || textbookDifferentialSharesChiefComplaint(resolved, recordText)) ? resolved : undefined;
  }, max).map((entry) => recordText ? { ...entry, typicalManifestation: textbookDiseaseTypicalManifestation(entry.diseaseName) || modelTypicalManifestation(entry.typicalManifestation) } : entry);
}

export function parseAuthoredTcmSyndromeDifferentials(
  content: unknown,
  accept: (name: string) => string | undefined,
  max = MAX_ENTRIES,
): AuthoredTcmSyndromeDifferential[] {
  return parseAuthoredEntries(content, "syndrome", accept, max);
}

type Json = Record<string, unknown>;
const record = (value: unknown): Json | undefined => value && typeof value === "object" && !Array.isArray(value) ? value as Json : undefined;

/**
 * 模型写的病名鉴别里能留在交付结果里的行：病名归一得了（不是西医病名）、不与本病同名，按归一后的病名去重。
 * 与 normalizeM03TcmDiseaseDifferentialNames 同一个判据，所以这里数出来的就是交付时留下的。
 */
export function retainableDiseaseDifferentialRows(rows: unknown, diseaseName: string, patient?: { sex?: string }, recordText?: string, unrelatedCheckText?: string): Array<{ row: Json; name: string }> {
  const seen = new Set<string>([tcmDifferentialDiseaseKey(diseaseName)]);
  const out: Array<{ row: Json; name: string }> = [];
  for (const raw of Array.isArray(rows) ? rows : []) {
    const row = record(raw);
    const name = text(row?.diseaseName);
    if (!row || !name) continue;
    const resolved = resolveTcmDiseaseDifferentialName(name, diseaseName);
    if (resolved.action === "drop" || seen.has(tcmDifferentialDiseaseKey(resolved.name)) || !tcmDifferentialDiseaseFitsPatient(resolved.name, patient) ||
      // 本例分型的另一写法（血证（紫斑）与紫癜）交付时去掉，补写时同样不算一项（第七十轮，封存集 PC-A029）。
      differentialIsCurrentSubtypeForm(resolved.name, diseaseName) ||
      (recordText && !textbookDifferentialSharesChiefComplaint(resolved.name, recordText)) ||
      (unrelatedCheckText && tcmDifferentialSelfDeclaredUnrelated(resolved.name, `${text(row.reason)}；${text(row.distinguishingPoints)}`, unrelatedCheckText, diseaseName, text(row.reason)))) continue;
    // 分型病只数讲到本型的（交付面同一个判据 textbookDifferentialFitsSubtype）：血证（鼻衄）不数紫斑段的温病发斑、丹毒。
    const { disease: base, subtype } = splitTextbookDiseaseSubtype(diseaseName);
    if (subtype && !textbookDifferentialFitsSubtype(base, subtype, resolved.name)) continue;
    seen.add(tcmDifferentialDiseaseKey(resolved.name));
    out.push({ row, name: resolved.name });
  }
  return out;
}

const syndromeCore = (value: string) => text(value).replace(/(?:证候|证型|证|型)$/u, "");

/** 证候鉴别里有名字的行（与主证候同名的不算一项），按去掉「证/型」后的名字去重。 */
export function retainableSyndromeDifferentialRows(rows: unknown, primarySyndrome: string): Array<{ row: Json; name: string }> {
  const seen = new Set<string>([syndromeCore(primarySyndrome)]);
  const out: Array<{ row: Json; name: string }> = [];
  for (const raw of Array.isArray(rows) ? rows : []) {
    const row = record(raw);
    const name = text(row?.syndrome);
    if (!row || !name || seen.has(syndromeCore(name))) continue;
    seen.add(syndromeCore(name));
    out.push({ row, name });
  }
  return out;
}

type SmallTaskInput = { recordText: string; diseaseName: string; syndrome: string };

async function runAuthoringTask<T>(
  task: string,
  messages: Array<{ role: "system" | "user"; content: string }>,
  parse: (content: unknown) => T[],
  maxTokens: number,
  signal?: AbortSignal,
): Promise<T[]> {
  const config = getControlledTerminologyModelConfig();
  if (!config.configured || signal?.aborted) return [];
  return memoizedSmallTask<T[]>(task, smallTaskMemoKey([config.model, messages]), async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await observeModelTask({ task, stage: "diagnose", model: config.model }, () => createTextModelClient(config).chat.completions.create({
        model: config.model,
        temperature: 0,
        max_tokens: maxTokens,
        stream: false,
        response_format: { type: "json_object" },
        ...textModelRequestTuning(config.model, { reasoningEffort: "low", thinkingEnabled: false }),
        messages,
      }, { signal: controller.signal }));
      const value = parse(response.choices[0]?.message?.content);
      return { value, cacheable: value.length > 0 };
    } catch {
      return { value: [] as T[], cacheable: false };
    } finally {
      clearTimeout(timer);
    }
  }, [], signal);
}

const OUTPUT_FORMAT_DISEASE = "只输出 JSON：{\"differentials\":[{\"diseaseName\":\"…\",\"typicalManifestation\":\"…\",\"reason\":\"…\",\"distinguishingPoints\":\"本例…\",\"nextCheck\":\"…\"}]}";
const OUTPUT_FORMAT_SYNDROME = "只输出 JSON：{\"differentials\":[{\"syndrome\":\"…\",\"typicalManifestation\":\"…\",\"reason\":\"…\",\"distinguishingPoints\":\"本例…\",\"nextCheck\":\"…\"}]}";

/**
 * 补写病名级鉴别。existing 是已经保留下来的（归一后的）病名；candidates 是教材对本病所列、且过得了归一判据的鉴别病名。
 *  · 候选够补（≥ need）：闭集，病名只能取自候选；
 *  · 候选不够（含没有）：优先取候选，其余由模型另提中医病名，名字过 resolveTcmDiseaseDifferentialName。
 */
export async function authorTcmDiseaseDifferentials(
  input: SmallTaskInput & { candidates: ReadonlyArray<{ name: string; text: string }>; existing?: readonly string[]; need?: number; nameList?: readonly string[];
    patient?: TopUpContext["patient"];
    /** 测试注入：替代另一家模型的核对。 */
    sharedFeatureConfirm?: (request: { recordText: string; diseaseName: string; differential: string; reason: string }, signal?: AbortSignal) => Promise<SharedFeatureVerdict | undefined> },
  signal?: AbortSignal,
): Promise<AuthoredTcmDiseaseDifferential[]> {
  if (!enabled() || signal?.aborted) return [];
  const existing = [...(input.existing || [])];
  const need = Math.min(MAX_ENTRIES, Math.max(1, input.need ?? MIN_TCM_DIFFERENTIALS - existing.length));
  const recordText = input.recordText.slice(0, MAX_RECORD_CHARS);
  if (!recordText.trim()) return [];
  const taken = new Set([...existing, input.diseaseName].map(tcmDifferentialDiseaseKey));
  const unused = input.candidates.filter((item) => !taken.has(tcmDifferentialDiseaseKey(item.name)));
  const sharing = unused.filter((item) => textbookDifferentialSharesAffirmedFinding(item.name, input.recordText));
  const closed = sharing.length >= need;
  const proposalLimit = closed ? need : MAX_ENTRIES;
  const candidates = (closed ? sharing : [...sharing, ...unused.filter((item) => !sharing.includes(item))]).slice(0, MAX_CANDIDATES);
  const names = candidates.map((item) => item.name);
  const { disease: base, subtype } = splitTextbookDiseaseSubtype(input.diseaseName);
  const resolveName = closed
    ? (name: string) => names.includes(name) ? name : undefined
    : (name: string) => {
      if (names.includes(name)) return name;
      // 模型另提的名字：过归一判据，并且不是西医构词的名字（教材有的节以西医病名立节，如骨关节炎、接触性皮炎；教材明确列为本病鉴别的才可用，
      // 那条路走上面的候选；这里是模型自行提出的，只收中医病名——甲方 9.24：中医鉴别只列中医病名）。
      const resolved = resolveTcmDiseaseDifferentialName(name, input.diseaseName);
      return resolved.action === "drop" || WESTERN_DISEASE_FORM.test(resolved.name) ? undefined : resolved.name;
    };
  // 名单入参也再核一次肯定表现交集，调用方或旧缓存不能绕过。
  const governedNames = new Set((input.nameList || []).filter((name) => textbookDifferentialSharesAffirmedFinding(name, input.recordText)));
  const eligibleName = (name: string) => {
    const resolved = resolveName(name);
    return resolved && !taken.has(tcmDifferentialDiseaseKey(resolved)) && tcmDifferentialDiseaseFitsPatient(resolved, input.patient) &&
      textbookDifferentialFitsSubtype(base, subtype, resolved) ? resolved : undefined;
  };
  const locallySupported = (name: string) => names.includes(name) || governedNames.has(name) || textbookDifferentialSharesChiefComplaint(name, input.recordText);
  const task = existing.length === 0
    ? `请写出 ${need} 项：临床上最需要与本病鉴别的中医病名，并对着本例病历写出据以区分的要点。`
    : `已写的病名鉴别（alreadyListed：${existing.join("、")}）不足两项。请再补 ${need} 项：临床上最需要与本病鉴别、且不在 alreadyListed 里的中医病名，并对着本例病历写出据以区分的要点。`;
  const nameList = closed ? [] : (input.nameList || []).filter((name) => !taken.has(tcmDifferentialDiseaseKey(name)) && !names.includes(name));
  const fromList = nameList.length > 0 ? "优先参考 tcmDiseaseNameList；不相干的条目可跳过，也可另提规范中医病名。" : "";
  const source = closed
    ? "textbookDifferentials 是教材对本病列出的鉴别病证及原文，请从中选出本例最需要鉴别的；diseaseName 只能逐字取自其中。"
    : candidates.length > 0
      ? `textbookDifferentials 是教材对本病列出的鉴别病证及原文，优先从中选（diseaseName 逐字取用）。它们不够时，${fromList || "另提临床上确实容易与本病混淆的中医病名。"}`
      : nameList.length > 0
        ? `教材没有列出可用的中医鉴别病名。${fromList}`
        : "教材没有列出可用的中医鉴别病名，请自行提出临床上确实容易与本病混淆的中医病名。";
  const messages = [
    {
      role: "system" as const,
      content: [
        "你是中医鉴别诊断的整理者，不负责诊断，也不改变已定的病名和证候。",
        `任务：本例已定中医病名。${task}`,
        source,
        "规则：",
        `1. diseaseName 必须是中医病名${closed ? "" : "（如对咳嗽写喘证、肺痨，对胁痛写胃脘痛、黄疸）"}，不得写西医病名、证型或症状堆砌，不得与本病同名，不得是本病的别名、异名或亚型，不得与 alreadyListed 重复。`,
        "2. typicalManifestation：候选带教材定义的逐字用；没有定义的用一句话写该病通常的主症（不超过25字），写这个病本身的样子，不写本例。",
        "3. distinguishingPoints 以“本例”开头，先写本例有鉴别价值的阳性所见、部位或病程，再与对方典型表现对照。未询及写“未诉”，明确阴性才写“无”；未做检查不能当作阴性，不能凭未诉排除。只写推理，核实动作留在 nextCheck。不超过40字。",
        "4. reason 写该病本身也会出现、本例确有的临床表现（即 typicalManifestation 与本例共有的），不超过15字；不得把只属于本例的表现（如本例的特征性皮损、体征）说成两者共有。仅同一科别、部位、人群、发作时期或伴随症状不能解释为何容易混淆。不要用并无相应背景的产后、妊娠等病名凑数。",
        "5. nextCheck 只写确能区分两病的一项问诊、查体或检查，不超过15字；没有就写空字符串。急重症方向写相应的急症排查。",
        `${OUTPUT_FORMAT_DISEASE}（至多 ${proposalLimit} 项；优先写足 ${need} 项${proposalLimit > need ? "，若另一项同样成立可在末尾作备选" : ""}）`,
      ].join("\n"),
    },
    {
      role: "user" as const,
      content: JSON.stringify({
        tcmDisease: input.diseaseName,
        syndrome: input.syndrome || null,
        record: recordText,
        alreadyListed: existing,
        ...(candidates.length > 0 ? { textbookDifferentials: candidates.map((item) => ({ diseaseName: item.name, textbook: item.text.slice(0, 260), definition: textbookDiseaseTypicalManifestation(item.name) })) } : {}),
        ...(nameList.length > 0 ? { tcmDiseaseNameList: nameList } : {}),
      }),
    },
  ];
  // 模型另提的规范中医病名（归一判据认得、不是西医构词）而教材里没有它的定义、本地核不了「与本例有无相似处」的：
  // 不直接丢，请另一家模型核一次——要它逐字摘出病历里两病都可见的那一项表现，摘句对得上病历才收（第六十二轮回归：
  // 带下过多、口疮、胬肉攀睛这类教材鉴别少的病，模型提的白淫、舌岩、赤脉传睛全被本地判据挡掉，病名鉴别不足两项）。
  const acceptOrDefer = (name: string) => {
    const resolved = eligibleName(name);
    return resolved && (locallySupported(resolved) || (!closed && differentialCrossCheckEnabled())) ? resolved : undefined;
  };
  let proposedNames: string[] = [];
  const parseAndRecord = (content: unknown) => {
    proposedNames = proposedDifferentialNames(content);
    return parseAuthoredTcmDiseaseDifferentials(content, acceptOrDefer, proposalLimit, input.recordText);
  };
  const authored = await runAuthoringTask("tcm_disease_differential_authoring", messages, parseAndRecord, proposalLimit > 1 ? 420 : 260, signal);
  const deferred = new Set(authored.map((item) => item.diseaseName).filter((name) => !locallySupported(name)));
  const verified = await crossVerifiedDifferentials(authored, deferred, { recordText: input.recordText, diseaseName: input.diseaseName }, input.sharedFeatureConfirm || confirmSharedFeature, signal);
  if (verified.length >= need || closed || signal?.aborted) return verified.slice(0, need);
  // 第一稿提的病名不能用或不够时再要一次，并说明哪些不能用（第六十五轮 p100c C045：漏肩风的补写只提了肩痹——本病异名——与颈肩痛——
  // 不是中医病名，两项都被挡掉，鉴别只剩一项）。只在仍不足时多这一次调用；同样过归一判据与跨厂商核对。
  const accepted = new Set(verified.map((item) => tcmDifferentialDiseaseKey(item.diseaseName)));
  const refused = proposedNames.filter((name) => !accepted.has(tcmDifferentialDiseaseKey(name)));
  const stillNeed = need - verified.length;
  const retryMessages = [...messages, {
    role: "user" as const,
    content: JSON.stringify({
      ...(refused.length > 0 ? { notUsable: refused, why: "与本病是同一个病或其异名、不是规范中医病名、或与本例没有共有的表现" } : {}),
      alreadyListed: [...existing, ...verified.map((item) => item.diseaseName)],
      instruction: `请另补 ${stillNeed} 项不在 alreadyListed、也不在 notUsable 里的规范中医病名鉴别，要求同上。`,
    }),
  }];
  const retried = await runAuthoringTask("tcm_disease_differential_authoring", retryMessages, (content) => parseAuthoredTcmDiseaseDifferentials(content, acceptOrDefer, proposalLimit, input.recordText)
    .filter((item) => !accepted.has(tcmDifferentialDiseaseKey(item.diseaseName))), proposalLimit > 1 ? 420 : 260, signal);
  const retriedDeferred = new Set(retried.map((item) => item.diseaseName).filter((name) => !locallySupported(name)));
  const retriedVerified = await crossVerifiedDifferentials(retried, retriedDeferred, { recordText: input.recordText, diseaseName: input.diseaseName }, input.sharedFeatureConfirm || confirmSharedFeature, signal);
  return [...verified, ...retriedVerified].slice(0, need);
}

/** 模型这一稿提了哪些病名（不管收没收），给第二次补写说明哪些不能用。 */
function proposedDifferentialNames(content: unknown): string[] {
  if (typeof content !== "string") return [];
  try {
    const list = (JSON.parse(content) as { differentials?: unknown })?.differentials;
    return Array.isArray(list)
      ? [...new Set(list.map((item) => text((item as Record<string, unknown>)?.diseaseName)).filter(Boolean))].slice(0, 6)
      : [];
  } catch { return []; }
}

/**
 * 留下的鉴别里，模型自提、本地核不了的那几项（deferred）逐项请另一家核：判成立、且摘出的共有表现逐字对得上病历才收；
 * 相近之处写成摘出的那项（模型原来写的相近之处里没有病历原话时）。其余原样保留。
 */
export async function crossVerifiedDifferentials<T extends { diseaseName: string; reason: string }>(
  authored: readonly T[],
  deferred: ReadonlySet<string>,
  context: { recordText: string; diseaseName: string },
  confirm: (request: { recordText: string; diseaseName: string; differential: string; reason: string }, signal?: AbortSignal) => Promise<SharedFeatureVerdict | undefined>,
  signal?: AbortSignal,
): Promise<T[]> {
  if (!authored.some((item) => deferred.has(item.diseaseName))) return [...authored];
  const verdicts = await Promise.all(authored.map((item) => deferred.has(item.diseaseName)
    ? confirm({ recordText: context.recordText.slice(0, MAX_RECORD_CHARS), diseaseName: context.diseaseName, differential: item.diseaseName, reason: item.reason }, signal).catch(() => undefined)
    : Promise.resolve(null)));
  const kept = authored.flatMap((item, index) => {
    const verdict = verdicts[index];
    if (verdict === null) return [item];
    if (!verdict?.confirmed || !verdict.shared || !quoteGroundedInText(verdict.shared, context.recordText, { minChars: 2 })) return [];
    return [{ ...item, reason: item.reason && context.recordText.includes(item.reason) ? item.reason : `均可见${verdict.shared}`.slice(0, 24) }];
  });
  console.info("[tcm-cdss:telemetry] tcm_disease_differential_cross_check", { deferred: deferred.size, confirmed: kept.filter((item) => deferred.has(item.diseaseName)).length });
  return kept;
}

function differentialCrossCheckEnabled(): boolean {
  return process.env.CDSS_TCM_DIFFERENTIAL_CROSS_CHECK !== "false";
}

export type SharedFeatureVerdict = { shared: string; confirmed: boolean };
/** 另一家模型核一条模型自提的中医病名鉴别：两病都可见、本例病历也记录了的一项表现（逐字摘自病历）。失败、超时返回 undefined。 */
function confirmSharedFeature(
  request: { recordText: string; diseaseName: string; differential: string; reason: string },
  signal?: AbortSignal,
): Promise<SharedFeatureVerdict | undefined> {
  const messages = [
    {
      role: "system" as const,
      content: [
        "你核对一条中医病名鉴别是否成立，不改变本例诊断。",
        "成立的条件：differential 是规范的中医病名，临床上确实可能与本病（tcmDisease）混淆，并且本例病历里记录了一项它本身也会出现的表现。",
        "先写 shared：逐字摘自病历的那一项表现（只摘病历原文，不改写；病历里没有就写空串）；再写 confirmed。",
        "只输出 JSON：{\"shared\":\"…\",\"confirmed\":true|false}。",
      ].join("\n"),
    },
    { role: "user" as const, content: JSON.stringify({ tcmDisease: request.diseaseName, differential: request.differential, proposedReason: request.reason, record: request.recordText }) },
  ];
  return crossVendorJsonTask("tcm_disease_differential_shared_feature", "diagnose", messages, { maxTokens: 160, timeoutMs: CROSS_CHECK_TIMEOUT_MS }, (content) => {
    if (typeof content !== "string") return undefined;
    try {
      const value = JSON.parse(content) as { shared?: unknown; confirmed?: unknown };
      return typeof value.confirmed === "boolean" ? { shared: typeof value.shared === "string" ? value.shared.trim() : "", confirmed: value.confirmed } : undefined;
    } catch {
      return undefined;
    }
  }, signal);
}
// 3 秒 → 5 秒（第六十五轮）：本机配对臂里两条核对在 3001ms 被掐断（同一提示词单独调用 0.5–1.4 秒），候选随之丢掉，
// d032/d062 的病名鉴别只剩一项。补写是在辨证中医半流式期间预取的，多等的部分大都被流式时间盖住。
const CROSS_CHECK_TIMEOUT_MS = 5_000;

/**
 * 补写证候鉴别。候选取教材该病下的其他证型（名字逐字取用）；教材没有或不够时由模型另提，名字要过受治理证候词表。
 */
export async function authorTcmSyndromeDifferentials(
  input: SmallTaskInput & { candidates: ReadonlyArray<{ name: string; text: string }>; existing?: readonly string[]; need?: number },
  signal?: AbortSignal,
): Promise<AuthoredTcmSyndromeDifferential[]> {
  if (!enabled() || signal?.aborted) return [];
  const existing = [...(input.existing || [])];
  const need = Math.min(MAX_ENTRIES, Math.max(1, input.need ?? MIN_TCM_DIFFERENTIALS - existing.length));
  const recordText = input.recordText.slice(0, MAX_RECORD_CHARS);
  if (!recordText.trim() || !input.syndrome.trim()) return [];
  const candidates = input.candidates.slice(0, MAX_CANDIDATES);
  const names = candidates.map((item) => item.name);
  const closed = candidates.length >= need;
  const takenCores = new Set([...existing, input.syndrome].map(syndromeCore));
  const acceptName = (name: string) => {
    if (!name || takenCores.has(syndromeCore(name))) return undefined;
    if (names.includes(name)) return name;
    return !closed && canonicalTcmSyndromeTerm(name) ? name : undefined;
  };
  const messages = [
    {
      role: "system" as const,
      content: [
        "你是中医证候鉴别的整理者，不负责诊断，也不改变已定的病名和证候。",
        `任务：本例已定中医病名和主证候，已写的证候鉴别（alreadyListed）不足两项。请再补 ${need} 项：临床上最需要与主证候鉴别、且不在 alreadyListed 里的证候，并对着本例病历写出据以区分的要点。`,
        closed
          ? "textbookSyndromes 是教材对本病列出的其他证型及主症；syndrome 只能逐字取自其中，选与主证候最容易混淆或治法相反的。"
          : candidates.length > 0
            ? "textbookSyndromes 是教材对本病列出的其他证型及主症，优先从中选（syndrome 逐字取用）；它们不够时，另提同一病下临床上确实容易与主证候混淆的中医证候名。"
            : "教材没有列出本病的其他证型，请自行提出同一病下临床上确实容易与主证候混淆的中医证候名。",
        "规则：",
        "1. syndrome 必须是中医证候名（如肝郁气滞证），不得写病名或症状堆砌，不得与主证候（syndrome 字段）同名，不得与 alreadyListed 重复。",
        "2. typicalManifestation：该证候的典型表现（症状加舌脉），不超过30字。",
        "3. distinguishingPoints：本例哪一点对不上主证候以外的这个证候，必须以“本例”开头，只引用病历已记录的表现；病历没有提到的表现写“未诉…”，不要写“无…”；不超过40字。",
        "4. reason：两者相近之处，只写该证候本身就有、本例病历也记录了的表现，不超过15字；不得把只属于本例的表现说成两者共有。",
        "5. nextCheck：必要时需要核实的一项四诊内容，不超过15字；没有就写空字符串。",
        `${OUTPUT_FORMAT_SYNDROME}（恰好 ${need} 项）`,
      ].join("\n"),
    },
    {
      role: "user" as const,
      content: JSON.stringify({
        tcmDisease: input.diseaseName,
        syndrome: input.syndrome,
        record: recordText,
        alreadyListed: existing,
        ...(candidates.length > 0 ? { textbookSyndromes: candidates.map((item) => ({ syndrome: item.name, textbook: item.text.slice(0, 200) })) } : {}),
      }),
    },
  ];
  return runAuthoringTask("tcm_syndrome_differential_authoring", messages, (content) => parseAuthoredTcmSyndromeDifferentials(content, acceptName, need), need > 1 ? 420 : 260, signal);
}

/** 教材对本病列出的鉴别病名里，能留在交付结果里的（过同一个归一判据）、不在 taken 里的。 */
function textbookDiseaseCandidates(diseaseName: string, taken: ReadonlySet<string>, recordText: string, patient?: { sex?: string }): Array<{ name: string; text: string }> {
  return textbookDifferentialsForDisease(diseaseName, 50)
    .filter((item) => !taken.has(tcmDifferentialDiseaseKey(item.name)) && resolveTcmDiseaseDifferentialName(item.name, diseaseName).action === "keep" &&
      tcmDifferentialDiseaseFitsPatient(item.name, patient))
    // 与主诉主症有交集的排在前面；交集筛选与补足在 authorTcmDiseaseDifferentials 里做（同一个判据）。
    .sort((a, b) => Number(textbookDifferentialSharesChiefComplaint(b.name, recordText)) - Number(textbookDifferentialSharesChiefComplaint(a.name, recordText)))
    .map((item) => ({ name: item.name, text: item.text }));
}

const nameListCache = new Map<string, string[]>();
/**
 * 规范中医病名闭集：本例可选的教材病名（按科别：男性不取妇科，未成年取儿科等），去掉本病与归一判据不收的（同一病的别名、被改名后与本病同名的）。
 * 只是名字清单，不含病例信息；同一个（病名, 年龄段, 性别）只算一次。
 */
function governedDiseaseNameList(diseaseName: string, patient?: { sex?: string; age?: number }): string[] {
  const key = `${diseaseName}|${patient?.sex || ""}|${typeof patient?.age === "number" ? patient.age : ""}`;
  const cached = nameListCache.get(key);
  if (cached) return cached;
  const list = textbookDiseaseNamesForCase({ sex: patient?.sex, ageYears: patient?.age })
    .filter((name) => name !== diseaseName && !WESTERN_DISEASE_FORM.test(name) && resolveTcmDiseaseDifferentialName(name, diseaseName).action === "keep");
  if (nameListCache.size > 200) nameListCache.clear();
  nameListCache.set(key, list);
  return list;
}

/** 补鉴别的规范名单只收与本次任一肯定表现共享教材概念的病名；交集不足时保持不足。 */
export function governedNameListForTopUp(diseaseName: string, recordText: string, patient: TopUpContext["patient"], _short: number): string[] {
  void _short;
  return governedDiseaseNameList(diseaseName, patient).filter((name) => textbookDifferentialSharesAffirmedFinding(name, recordText));
}

/** 教材该病下的其他证型（按与本例表现的相近程度排序），不含 taken 里的。 */
function textbookSyndromeCandidates(diseaseName: string, recordText: string, taken: ReadonlySet<string>): Array<{ name: string; text: string }> {
  const disease = textbookCandidatesForCase({ diseaseName, chiefComplaint: "", presentHistory: recordText }, { maxDiseases: 6, maxRowsPerDisease: 12 })
    .find((item) => text(item.disease) === text(diseaseName).replace(/类病$/u, ""));
  if (!disease) return [];
  return disease.rows
    .filter((row) => row.syndromeName && !taken.has(syndromeCore(row.syndromeName)))
    .map((row) => ({ name: row.syndromeName, text: [row.manifestations, row.tongue, row.pulse].filter(Boolean).join("；") }));
}

type TopUpContext = { recordText: string; patient?: { sex?: string; age?: number } };
type TopUpPlan = {
  diseaseName: string;
  primary: string;
  diseaseRows: Array<{ row: Json; name: string }>;
  syndromeRows: Array<{ row: Json; name: string }>;
  needDisease: number;
  needSyndrome: number;
  diseaseInput?: Parameters<typeof authorTcmDiseaseDifferentials>[0];
  syndromeInput?: Parameters<typeof authorTcmSyndromeDifferentials>[0];
};

/**
 * 看中医半的 overview 缺几项、该向小任务要什么。收口与流式预取走同一个函数：两边发出的请求逐字相同，预取的结果才会被收口命中
 *（memoizedSmallTask 按请求内容合流，在途的也合）。
 */
function planTopUp(overview: Json | undefined, context: TopUpContext, dropped: readonly string[] = []): TopUpPlan | undefined {
  // 补写按交付病名找教材鉴别、排除本病（肩关节周围炎交付为漏肩风；第六十五轮 C045 补写补进了漏肩风本身）。
  const diseaseName = diseaseNameWithRecordSubtype(textbookSectionDeliveryName(text(overview?.tcmDiseaseName)), context.recordText);
  if (!overview || !diseaseName) return undefined;
  const primary = text(overview.primarySyndrome);
  // 模型自己写的鉴别病不按「与主诉主症有交集」过滤（第四十七轮：那一条只管服务端补入的病；用在模型写的鉴别上，
  // 200 份回放里鉴别不足 2 个的从 4 份涨到 162 份，违背甲方「至少两个鉴别」）。
  const diseaseRows = retainableDiseaseDifferentialRows(overview.tcmDiseaseDifferentials, diseaseName, context.patient, undefined, context.recordText);
  const syndromeRows = retainableSyndromeDifferentialRows(overview.tcmDifferentials, primary);
  const needDisease = Math.max(0, MIN_TCM_DIFFERENTIALS - diseaseRows.length);
  // 证候鉴别：模型已经写了至少一项才补；整栏留空的（常伴「资料不足以鉴别」的说明）不替它改口。
  const needSyndrome = primary && syndromeRows.length > 0 && overview.primarySyndromeResolution !== "unresolved"
    ? Math.max(0, MIN_TCM_DIFFERENTIALS - syndromeRows.length)
    : 0;
  const plan: TopUpPlan = { diseaseName, primary, diseaseRows, syndromeRows, needDisease, needSyndrome };
  const recordText = context.recordText;
  if (needDisease > 0) {
    // 刚筛掉的不再补回来。
    const taken = new Set([diseaseName, ...diseaseRows.map((item) => item.name), ...dropped].map(tcmDifferentialDiseaseKey));
    const candidates = textbookDiseaseCandidates(diseaseName, taken, recordText, context.patient);
    plan.diseaseInput = {
      recordText, diseaseName, syndrome: primary, candidates, existing: diseaseRows.map((item) => item.name), need: needDisease, patient: context.patient,
      nameList: nameListEnabled() ? governedNameListForTopUp(diseaseName, recordText, context.patient, needDisease).filter((name) => dropped.length === 0 || !taken.has(tcmDifferentialDiseaseKey(name))) : [],
    };
  }
  if (needSyndrome > 0) {
    const taken = new Set([primary, ...syndromeRows.map((item) => item.name)].map(syndromeCore));
    plan.syndromeInput = {
      recordText, diseaseName, syndrome: primary, candidates: textbookSyndromeCandidates(splitTextbookDiseaseSubtype(diseaseName).disease, recordText, taken),
      existing: syndromeRows.map((item) => item.name), need: needSyndrome,
    };
  }
  return plan;
}

function runTopUp(plan: TopUpPlan, signal?: AbortSignal): Promise<[AuthoredTcmDiseaseDifferential[], AuthoredTcmSyndromeDifferential[]]> {
  return Promise.all([
    plan.diseaseInput ? authorTcmDiseaseDifferentials(plan.diseaseInput, signal) : Promise.resolve([] as AuthoredTcmDiseaseDifferential[]),
    plan.syndromeInput ? authorTcmSyndromeDifferentials(plan.syndromeInput, signal) : Promise.resolve([] as AuthoredTcmSyndromeDifferential[]),
  ]);
}

/**
 * 模型写的病名鉴别逐条筛（第一一〇轮）：与本例没有相似处、要点与病历矛盾的去掉，再由补写补足两项
 *（「泄泻」配「呕吐」而病历没有呕吐、「蛲虫病」配「便血」、「闭经」配「崩漏」）。没去掉时返回同一对象，补写请求逐字不变。
 */
async function withoutUnfitDifferentials(overview: Json | undefined, context: TopUpContext, signal?: AbortSignal): Promise<{ overview: Json | undefined; dropped: string[]; droppedRows?: Json[] }> {
  const rows = Array.isArray(overview?.tcmDiseaseDifferentials) ? (overview.tcmDiseaseDifferentials as unknown[]).map(record) : [];
  const entries = rows.flatMap((row, index) => {
    const name = text(row?.diseaseName) || text(row?.name);
    return row && name ? [{ index, item: { kind: "differential" as const, judged: `中医鉴别一条：${name}；典型表现 ${text(row.typicalManifestation)}；要点 ${text(row.distinguishingPoints)}；理由 ${text(row.reason)}` } }] : [];
  });
  if (!overview || entries.length === 0) return { overview, dropped: [] };
  const unfit = await unfitClinicalItems("diagnose", { recordText: context.recordText, conclusion: `${text(overview.tcmDiseaseName)}·${text(overview.primarySyndrome)}` }, entries.map((entry) => entry.item), signal);
  if (unfit.size === 0) return { overview, dropped: [] };
  const gone = new Set([...unfit].map((at) => entries[at].index));
  return {
    overview: { ...overview, tcmDiseaseDifferentials: rows.filter((_, index) => !gone.has(index)) },
    dropped: [...gone].map((index) => text(rows[index]?.diseaseName) || text(rows[index]?.name)),
    droppedRows: [...gone].map((index) => rows[index]).filter((row): row is Json => Boolean(row)),
  };
}

/**
 * 流式预取（2026-10-19）：中医半的 overview 一闭合（约在全文三成到四成处，其后还有病机链、治法、随访几大段要写），
 * 就按已写出的鉴别预先发出补写请求；中医半写完、收口时同一请求直接命中，补写不占 M03 的关键路径。
 * 请求内容与收口逐字相同才命中，不相同（模型后文改了什么、重写了一轮）只是多发一次小请求，结果不会被误用。
 * 纯增益：任何失败都吞掉。CDSS_SMALL_TASK_MEMO=false 时没有合流，预取不发。
 */
export function prefetchTcmDifferentialTopUp(overview: unknown, context: TopUpContext): void {
  if (!enabled() || process.env.CDSS_SMALL_TASK_MEMO === "false") return;
  void withoutUnfitDifferentials(record(overview), context).then(({ overview: kept, dropped }) => {
    const plan = planTopUp(kept, context, dropped);
    if (!plan || (plan.needDisease === 0 && plan.needSyndrome === 0)) return;
    console.info("[tcm-cdss:telemetry] tcm_disease_differential_prefetch", { need: plan.needDisease, syndromeNeed: plan.needSyndrome });
    return runTopUp(plan);
  }).catch(() => undefined); // 预取是纯增益。
}

/**
 * 中医半返回后的收口：病名鉴别、证候鉴别保留下来的少于两项时，补到两项。其余情况与任何失败都原样返回。
 */
export async function completeTcmDiseaseDifferentials(
  tcmContent: string,
  context: TopUpContext,
  signal?: AbortSignal,
): Promise<string> {
  if (!enabled()) return tcmContent;
  let root: Json | undefined;
  try { root = record(JSON.parse(tcmContent)); } catch { return tcmContent; }
  const written = record(root?.overview);
  const { overview, dropped, droppedRows = [] } = await withoutUnfitDifferentials(written, context, signal);
  const plan = planTopUp(overview, context, dropped);
  if (!root || !overview || !plan) return tcmContent;
  const changed = overview !== written;
  if (changed) root.overview = overview;
  console.info("[tcm-cdss:telemetry] tcm_disease_differential_count", {
    written: Array.isArray(overview.tcmDiseaseDifferentials) ? overview.tcmDiseaseDifferentials.length : 0,
    retainable: plan.diseaseRows.length,
    syndromes: plan.syndromeRows.length,
  });
  if (plan.needDisease === 0 && plan.needSyndrome === 0) return changed ? JSON.stringify(root) : tcmContent;
  const waitStarted = Date.now();
  const [diseaseAuthored, syndromeAuthored] = await runTopUp(plan, signal);
  console.info("[tcm-cdss:telemetry] tcm_disease_differential_authoring", {
    candidates: plan.diseaseInput?.candidates.length ?? 0,
    open: (plan.diseaseInput?.candidates.length ?? 0) < plan.needDisease,
    need: plan.needDisease,
    retained: plan.diseaseRows.length,
    authored: diseaseAuthored.length,
    syndromeNeed: plan.needSyndrome,
    syndromeAuthored: syndromeAuthored.length,
    // 收口在这里等了多久（预取命中时接近 0；这才是补写加在 M03 关键路径上的时间）。
    waitMs: Date.now() - waitStarted,
  });
  // 筛掉之后没补上、不足两项时放回筛掉的（甲方验收：病名鉴别至少两项）。
  const restored = droppedRows.slice(0, Math.max(0, MIN_TCM_DIFFERENTIALS - plan.diseaseRows.length - diseaseAuthored.length));
  if (diseaseAuthored.length === 0 && syndromeAuthored.length === 0 && restored.length === 0) return changed ? JSON.stringify(root) : tcmContent;
  if (diseaseAuthored.length > 0 || restored.length > 0) overview.tcmDiseaseDifferentials = [...plan.diseaseRows.map((item) => item.row), ...diseaseAuthored, ...restored];
  if (syndromeAuthored.length > 0) overview.tcmDifferentials = [...plan.syndromeRows.map((item) => item.row), ...syndromeAuthored];
  return JSON.stringify(root);
}
