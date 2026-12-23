/**
 * 候选方「不适用情形」里由服务端追加的逐味提示：毒性与特殊人群用药边界。
 *
 * 2026-10-13 全面回归：这段文字此前是规则表的原样拼接——「麻黄（孕期/妊娠:MEDIUM/麻黄；心血管病:MEDIUM/麻黄）」，
 * 内部等级枚举和规则原文片段直接进了签名载荷，红旗/妊娠等非剂量页还把它印给医生（185 例里 14 例）。
 * 另一处缺陷：候选每重新编译一次（修复轮、终审），上一次追加的尾段先被叙述净化削成
 * 「；；；；。命中相应人群或状态时…复核。」再追加一遍新的，残段逐轮累积（瘦身前后都是约四分之一病例）。
 * 生成与剥离放在同一个文件里：尾段长什么样只有这里知道，编译器与出处富化都调同一个剥离函数。
 */
import labelPopulationSubjects from "../data/label-population-subjects.source.json" with { type: "json" };
import modificationRelevanceJson from "../data/tcm-modification-relevance.source.json";
import { HERB_BOUNDARY_MARKER } from "./herb-boundary-marker";
import { chpPregnancyLabel } from "./conception-herb-policy";
import { getTcmHerbFunctionCategories } from "./tcm-knowledge";

export type HerbBoundaryRule = { population: string; severity: "LOW" | "MEDIUM" | "HIGH"; basis?: string; rule?: string };
export type HerbBoundaryProfile = { herb: string; isToxic: boolean; toxicity: readonly string[]; populationRules: readonly HerbBoundaryRule[] };

const HERB_BOUNDARY_TRAILER = "相应人群或状态请停用、替换，或经医生/药师复核后使用。";
/** 旧版写法：已签名的历史载荷与浏览器快照里还有，剥离时必须认得。 */
const LEGACY_HERB_BOUNDARY_MARKER = "逐味生成前安全边界：";
const LEGACY_HERB_BOUNDARY_TRAILER = "命中相应人群或状态时按规则停用、替换或由医生/药师复核。";

const SEVERITY_WORDING = [
  ["HIGH", "禁用或须强复核"],
  ["MEDIUM", "慎用"],
] as const;

/**
 * 本例可能属于哪些人群（2026-10-17）。逐味提示原先对每位患者都列全部人群：30 岁男性的处方写着「石菖蒲（孕期/妊娠禁用）」，
 * 合成集里男性、儿童与 60 岁以上患者的处方 96% 都带孕期或哺乳期提示——甲方 10.12 测评「内容冗余」一类。
 * 只按人群本身能否适用过滤（性别与年龄）；病情类人群（心血管病、肝肾功能不全、出血倾向/月经期/抗凝状态、运动员…）
 * 病历未必写全，一律保留。孕哺是否适用用 reproductiveAdviceRelevant 的同一判据（育龄女性；年龄不详按适用）。
 */
/** reproductive：月经、带下类（reproductiveAdviceRelevant）；pregnancy：孕哺类（pregnancyAdviceRelevant），缺省同 reproductive。 */
export type HerbBoundaryAudience = { reproductive: boolean; pregnancy?: boolean; lactation?: boolean; ageYears: number | null; sexKnown?: boolean; male?: boolean };

export function herbBoundaryPopulationRelevant(population: string, audience?: HerbBoundaryAudience): boolean {
  if (!audience) return true;
  // 知识库的人群标签是一个小闭集（孕期/妊娠、哺乳期、儿童/婴幼儿、老年人…），按标签里的字判断即可，不另立词表。
  if (population.includes("哺乳")) return audience.lactation ?? audience.pregnancy ?? audience.reproductive;
  if (population.includes("孕")) return audience.pregnancy ?? audience.reproductive;
  if (population.includes("儿童") || population.includes("婴幼儿")) return audience.ageYears == null || audience.ageYears < 18;
  if (population.includes("老年")) return audience.ageYears == null || audience.ageYears >= 60;
  return true;
}

/**
 * 病情类合写标签里只对育龄女性成立的那一段（「出血倾向/月经期/抗凝状态」的「月经期」）：本例不可能属于时去掉这一段，其余照列
 *（第二十七轮：男性、儿童、60 岁以上患者的处方写着「川芎（出血倾向/月经期/抗凝状态慎用）」，今日回放 49 份）。
 */
export function herbBoundaryPopulationLabel(population: string, audience?: HerbBoundaryAudience): string {
  if (!audience || audience.reproductive || !population.includes("/")) return population;
  return population.split("/").filter((part) => !part.includes("月经") && !part.includes("经期")).join("/") || population;
}

/**
 * 不经本文件写出的逐味人群提示（模型照知识库写的「枳壳（孕期/妊娠慎用）」「川芎（孕期/妊娠、出血倾向慎用）」）：括注里只留本例可能属于的人群，
 * 一个都不剩时整条连同分隔号去掉（第六十二轮回归 p100c C090：41 岁男性的处方写着「枳壳（孕期/妊娠慎用）」）。人群判据与本文件写出的尾段同一个。
 */
export function withoutIrrelevantPopulationCautions(text: string, audience?: HerbBoundaryAudience): string {
  if (!audience || !text) return text;
  const result = text.replace(/([\u4e00-\u9fff]{1,8})（([^（）]{2,40}?)(慎用|禁用|忌用)）([；;，,、]?)/gu, (whole, herb: string, populations: string, verb: string, separator: string) => {
    const parts = populations.split(/[、，,]/u).map((part) => part.trim()).filter(Boolean);
    const kept = parts.filter((part) => herbBoundaryPopulationRelevant(part, audience)).map((part) => herbBoundaryPopulationLabel(part, audience));
    if (kept.length === parts.length) return whole;
    return kept.length > 0 ? `${herb}（${kept.join("、")}${verb}）${separator}` : "";
  });
  return result === text ? text : result.replace(/[；;，,、]\s*$/u, "").trim();
}

/**
 * 说明书注意事项里以人群开头、句首人群本例一个都不可能属于的句子去掉（「哺乳期妇女慎用。」「儿童、年老体弱者应在医师指导下服用。」对 39 岁男性）。
 * 人群写法与对应标签见 label-population-subjects.source.json。同句另有警示分句时保留整句，避免误删独立禁忌。
 */
export function withoutIrrelevantPopulationSentences(text: string, audience?: HerbBoundaryAudience): string {
  if (!audience || !text) return text;
  const subjects = labelPopulationSubjects.subjects as Record<string, string>;
  const names = Object.keys(subjects).sort((a, b) => b.length - a.length);
  const head = new RegExp(`^((?:${names.join("|")})(?:[、及和与或](?:${names.join("|")}))*)(?=${(labelPopulationSubjects.predicates as string[]).join("|")})`, "u");
  const sentences = text.split(/(?<=[。；;])/u);
  const kept = sentences.filter((sentence) => {
    const clause = sentence.trim();
    const match = clause.match(head);
    if (!match) return true;
    if (/[、，,:：]/u.test(clause.slice(match[0].length))) return true;
    const populations = match[1].split(/[、及和与或]/u).filter(Boolean).map((name) => subjects[name]).filter(Boolean);
    return populations.some((population) => population === "月经期"
      ? !audience.sexKnown || audience.reproductive
      : herbBoundaryPopulationRelevant(population, audience));
  });
  return kept.length === sentences.length ? text : kept.join("").trim();
}

/** 文本里有本文件写出的尾段（新写法）。 */
export function hasHerbBoundaryTail(text: string): boolean {
  return String(text || "").includes(HERB_BOUNDARY_MARKER);
}

/** 本例已确认的安全说明放在可重建的逐味尾注之前，避免尾注重写把它一起删掉。 */
export function appendCaseSafetyNote(text: string, note: string): string {
  if (!note || text.includes(note)) return text;
  const at = [HERB_BOUNDARY_MARKER, LEGACY_HERB_BOUNDARY_MARKER].map((marker) => text.indexOf(marker)).filter((index) => index >= 0).sort((a, b) => a - b)[0];
  const head = (at == null ? text : text.slice(0, at)).trim().replace(/[。；;]+$/u, "");
  return [head, note, at == null ? "" : text.slice(at)].filter(Boolean).join("；");
}

/** 单味药的提示；没有毒性也没有中高等级人群规则时返回 undefined。给了 audience 时只列本例可能属于的人群。 */
/**
 * 慎用级的孕哺提示只列有药典依据的（第四十一轮 r1054 回顾：孕妇方写「砂仁、木香、陈皮属孕期慎用药」，安胎止呕的方子自相矛盾）：
 * 孕期一档按《中国药典》2020 一部孕妇禁用/慎用名单（tcm-chp-pregnancy-herb-labels）或规则依据写明药典；哺乳期一档依据写明药典。
 * 依据只是功效分类、关键词、TCMSP 抽取的慎用条不在给医生的提示里列。禁用级（HIGH）照列。
 * 止血药（《中药学》止血药一章：蒲黄、三七、仙鹤草…）的「出血倾向」一段不列：它就是用来止血的；「抗凝状态」照列（相互作用）。
 */
export function boundaryRuleShown(herb: string, rule: HerbBoundaryRule): boolean {
  if (rule.severity !== "MEDIUM") return true;
  const population = rule.population;
  const basis = String(rule.basis || "");
  // 「中药数据规范（药典、中华本草、中药学）功效归类」只是功效分类的出处说明，不算药典【注意】原文。
  const pharmacopoeiaText = /中国药典|药典\s*20\d\d|【注意】/u.test(basis);
  if (population.includes("孕") || population.includes("妊娠")) return Boolean(chpPregnancyLabel(herb)) || pharmacopoeiaText;
  if (population.includes("哺乳")) return pharmacopoeiaText;
  return true;
}
/**
 * 孕期一档写「禁用」还是「慎用」按药典名单：药典写「孕妇慎用」的（附子、桃仁、红花、益母草），或药典没有孕妇注意项、只因归入毒性药一类
 * 带上「禁用/高风险强确认」这条类别缺省的（苦杏仁、蒺藜），写慎用。此前同一页注意事项写「炮附子为孕妇慎用药」、药表写「附子（孕期/妊娠禁用）」
 *（第一一〇轮终审）。只改给医生看的字，已孕患者不进方的规则仍按知识库原来的档。
 */
function boundaryDisplaySeverity(herb: string, rule: HerbBoundaryRule): string {
  if (rule.severity !== "HIGH" || !/孕|妊娠/u.test(rule.population)) return rule.severity;
  const label = chpPregnancyLabel(herb);
  if (label) return label.level === "prohibited" ? "HIGH" : "MEDIUM";
  return /高风险强确认|强复核/u.test(String(rule.rule || "")) ? "MEDIUM" : "HIGH";
}
function populationLabelForHerb(herb: string, population: string): string {
  if (!population.includes("出血倾向") || !getTcmHerbFunctionCategories(herb).some((category) => category === "止血药" || category.endsWith("止血药"))) return population;
  return population.split("/").filter((part) => !part.includes("出血倾向")).join("/");
}

export function herbBoundaryNote(profile: HerbBoundaryProfile, audience?: HerbBoundaryAudience): string | undefined {
  const populationRules = profile.populationRules;
  const parts = [
    ...(profile.isToxic && profile.toxicity.length > 0 ? [`毒性：${profile.toxicity.join("、")}`] : []),
    ...SEVERITY_WORDING.flatMap(([severity, wording]) => {
      const populations = [...new Set(populationRules
        .filter((rule) => boundaryDisplaySeverity(profile.herb, rule) === severity && herbBoundaryPopulationRelevant(rule.population.trim(), audience) && boundaryRuleShown(profile.herb, rule))
        .map((rule) => herbBoundaryPopulationLabel(populationLabelForHerb(profile.herb, rule.population.trim()), audience))
        .filter(Boolean))];
      return populations.length > 0 ? [`${populations.join("、")}${wording}`] : [];
    }),
  ];
  return parts.length > 0 ? `${profile.herb}（${parts.join("；")}）` : undefined;
}

/** 整段尾注；没有任何一味需要提示时返回空串。 */
export function herbBoundaryTail(profiles: readonly HerbBoundaryProfile[], audience?: HerbBoundaryAudience): string {
  const notes = profiles.flatMap((profile) => herbBoundaryNote(profile, audience) ?? []);
  return notes.length > 0 ? `${HERB_BOUNDARY_MARKER}${notes.join("；")}。${HERB_BOUNDARY_TRAILER}` : "";
}

/**
 * 尾段以外的同药逐味提示（模型照知识库抄的、或上一轮交付留下的）：尾段按本例人群重写后以尾段为准，前面同一味药的提示去掉，
 * 不并排出现两条（第七十八轮腾讯机探针 tx14：「制川乌（毒性：有毒心血管病慎用）；制川乌（毒性：有毒；心血管病慎用）」）。
 * 只认本文件的两种写法「药名（毒性：…）」「药名（…慎用/禁用/忌用）」，且只动尾段确实会写到的药；去药说明「X（原因）」、医生另写的话不动。
 */
export function withoutHerbNotesSupersededByTail(head: string, profiles: readonly HerbBoundaryProfile[], audience?: HerbBoundaryAudience, writtenNames: readonly string[] = []): string {
  if (!head) return head;
  let result = head;
  const names = new Set<string>();
  profiles.forEach((profile, index) => {
    if (!herbBoundaryNote(profile, audience)) return;
    names.add(profile.herb);
    if (writtenNames[index]) names.add(writtenNames[index]);
  });
  for (const name of [...names].sort((a, b) => b.length - a.length)) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    result = result.replace(new RegExp(`(?<![\\u4e00-\\u9fff])${escaped}（(?:毒性：[^（）]*|[^（）]{2,40}(?:慎用|禁用|忌用))）[；;，,、。]?`, "gu"), "");
  }
  return result === head ? head : result.replace(/\s{2,}/g, " ").replace(/^[；;。\s]+/u, "").replace(/[；;]+$/u, "").trim();
}

/**
 * 去掉服务端此前追加的尾段（新旧两种写法），以及旧尾段被叙述净化削剩的残段。
 * 只认本文件自己写出去的标记与结尾句；模型写的正文不动。
 */
export function stripHerbBoundaryTail(text: string): string {
  let head = String(text || "");
  for (const marker of [HERB_BOUNDARY_MARKER, LEGACY_HERB_BOUNDARY_MARKER]) {
    const at = head.indexOf(marker);
    if (at >= 0) head = head.slice(0, at);
  }
  for (const trailer of [HERB_BOUNDARY_TRAILER, LEGACY_HERB_BOUNDARY_TRAILER]) head = head.split(trailer).join("");
  // 连着的分号是上游净化删掉一句后留下的：夹在两句之间的并成一个（后面跟句号时只留句号），不整段删掉——整段删会把前后两句
  // 接成一句（「有毒；；心血管病慎用」→「有毒心血管病慎用」，第七十八轮）。前面已是句末或开头的（「…不适用。；；；；。」）是整条被删空的残段，照旧清掉。
  return head
    .replace(/(^|[。！？\s])[；;]{2,}。?/gu, "$1")
    .replace(/[；;]{2,}(。?)/g, (_whole, end: string) => end || "；")
    .replace(/^[；;。\s]+/u, "")
    .replace(/(?<=[（：:])[；;]+/gu, "")
    .replace(/\s{2,}/g, " ")
    .trim()
    .replace(/[；;]+$/u, "");
}

/**
 * 复诊提示、急症表现里写给患者的「出现…请就医」项目，只留本例患者可能出现的（2026-10-19，Claude 评审 M-TCM-RobustSDT-single_0516：
 * 61 岁女性的复诊提示写着「月经量骤增」）。注意事项、随证加减、逐味人群提示早已按同一判据收口（reproductiveAdviceRelevant：
 * 男性、12 岁以下、60 岁及以上、已绝经者没有此可能），模型自己写的复诊提示一直没有过这道判据。
 * 词表不另立：月经/带下类取 tcm-modification-relevance 的 femaleReproductiveTerms（随证加减的触发条件用的是同一份），
 * 孕哺类取同文件的 pregnancyLactationTerms。audience.reproductive 为 false 时，含这些词的那一项（按顿号、逗号、分号切）整项去掉，
 * 其余项照旧；去掉后前一项改用被去项的收尾标点，开头的「若/出现」转给下一项；整句只剩「若出现X，请立即就医」这一个项目时整句去掉。
 * 按本例可能性过滤，不改任何临床判断：audience 缺省或 reproductive 为 true（育龄女性、年龄不详）时原样返回。
 */
const FEMALE_REPRODUCTIVE_SIGN_TERMS: readonly string[] = (modificationRelevanceJson as { femaleReproductiveTerms: string[] }).femaleReproductiveTerms;
// 只对男性去掉的部位词（「阴道异常出血」）：绝经后的女性仍须留着，所以不并进上面那份（第一一四轮，62 岁男性的急诊提示写着「腹痛伴阴道异常出血」）。
const FEMALE_ANATOMY_SIGN_TERMS: readonly string[] = (modificationRelevanceJson as { femaleAnatomyTerms: string[] }).femaleAnatomyTerms;
const PREGNANCY_LACTATION_SIGN_TERMS: readonly string[] = (modificationRelevanceJson as { pregnancyLactationTerms: string[] }).pregnancyLactationTerms;
const SIGN_ITEM_DELIMITER = /(?<=[、，,；;。！？!?]|或者)|(?<=或)(?!者)/u;
// 引导词与「说怎么办」的起头词是句式功能词（不是临床词表），放在数据文件里（tcm-modification-relevance.source.json 的 followupSignGrammar），
// 长的在前，这里只拼正则。
const SIGN_GRAMMAR = (modificationRelevanceJson as { followupSignGrammar: { conditionLeads: string[]; eventLeads: string[]; actionStarts: string[] } }).followupSignGrammar;
const SIGN_LEAD = new RegExp(`^(?:${SIGN_GRAMMAR.conditionLeads.join("|")})?(?:${SIGN_GRAMMAR.eventLeads.join("|")})?`, "u");
/** 紧接在症状项后面、说怎么办的小句（请…就医、须…、立即…）：症状项被去光时，这一句失去了条件，整句去掉。 */
const SIGN_ACTION_START = new RegExp(`^(?:${SIGN_GRAMMAR.actionStarts.join("|")})`, "u");

export function followupSignOutsidePopulation(item: string, audience?: HerbBoundaryAudience): boolean {
  if (!audience) return false;
  const text = String(item || "");
  return (!audience.reproductive && FEMALE_REPRODUCTIVE_SIGN_TERMS.some((term) => text.includes(term))) ||
    (audience.male === true && FEMALE_ANATOMY_SIGN_TERMS.some((term) => text.includes(term))) ||
    PREGNANCY_LACTATION_SIGN_TERMS.some((term) => text.includes(term) &&
      !(term.includes("哺乳") ? audience.lactation ?? audience.pregnancy ?? audience.reproductive : audience.pregnancy ?? audience.reproductive));
}

export function followupSignsForPopulation(text: string, audience?: HerbBoundaryAudience): string {
  const original = String(text || "");
  if (!audience || !followupSignOutsidePopulation(original, audience)) return original;
  const sentences = original.split(/(?<=[。！？!?])/u).map((sentence) => {
    let items = sentence.split(SIGN_ITEM_DELIMITER).map((piece) => {
      const match = piece.match(/^([\s\S]*?)(或者|或|[、，,；;。！？!?])?$/u);
      return { body: match?.[1] ?? piece, delimiter: match?.[2] ?? "" };
    });
    for (let guard = 0; guard < 20; guard += 1) {
      const at = items.findIndex((item) => followupSignOutsidePopulation(item.body, audience));
      if (at < 0) break;
      const removed = items[at];
      const next = items[at + 1];
      const previous = items[at - 1];
      if (at === 0 && (!next || SIGN_ACTION_START.test(next.body))) return "";
      const rest = items.filter((_, index) => index !== at);
      if (at > 0) {
        // 被去项在句末（后面没有别的项）时，前一项接上被去项的收尾标点；否则也承接被去项的标点（「黑便、月经量骤增，或头晕」→「黑便，或头晕」）。
        rest[at - 1] = { ...previous, delimiter: removed.delimiter };
      } else {
        const lead = removed.body.match(SIGN_LEAD)?.[0] ?? "";
        if (lead && !next.body.startsWith(lead)) rest[0] = { ...next, body: `${lead}${next.body}` };
      }
      items = rest;
    }
    return items.map((item) => `${item.body}${item.delimiter}`).join("");
  });
  const result = sentences.join("");
  return result.trim() ? result : original;
}

/** 条目列表（急症表现、观察指标…）里去掉本例不可能出现的项。 */
export function signListForPopulation(items: readonly string[] | undefined, audience?: HerbBoundaryAudience): string[] {
  return (items || []).filter((item) => !followupSignOutsidePopulation(item, audience));
}

/** 旧签名页缺少尾段标记。只迁移本模块可逐字重建的提示，保留医生另写的说明。 */
export function migrateDeliveredHerbCautions(text: string, profiles: readonly HerbBoundaryProfile[], audience: HerbBoundaryAudience): string {
  let result = text;
  const cautions = new Map<string, Set<string>>();
  for (const profile of [...profiles].sort((a, b) => b.herb.length - a.herb.length)) {
    const escaped = profile.herb.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    const old = new RegExp(escaped + "([^；;。，（）]{1,25})慎用；本例有\\1记录，使用前请医生确认[；;]?", "gu");
    result = result.replace(old, (_match, population: string) => `${profile.herb}在${population}情况下须慎用，请医生核对后使用；`);
    const current = herbBoundaryNote(profile, audience)?.replaceAll("禁用或须强复核", "禁用");
    if (!current || !result.includes(current)) continue;
    const unknownAge = herbBoundaryNote(profile, { ...audience, ageYears: null })?.replaceAll("禁用或须强复核", "禁用");
    if (unknownAge && unknownAge !== current) {
      for (const obsolete of [unknownAge, unknownAge.replace(/(毒性：[^；（）]+)；/u, "$1")]) {
        result = result.replace(obsolete + "。", "");
      }
    }
  }
  const matched = new Map(profiles.map((profile) => [profile.herb, herbBoundaryNote(profile, audience)]));
  result = result.replace(/(?<![^；;。\s])([^；;。，（）\s]+)在([^；;。，（）\s]+)情况下须慎用，请医生核对后使用[；;。]?/gu,
    (_match, herbs: string, population: string) => {
      if (!herbBoundaryPopulationRelevant(population, audience)) return "";
      for (const name of herbs.split("、")) {
        const rule = matched.get(name);
        const covered = population.split("/").every((member) => rule?.includes(member));
        if (!covered || !result.includes(rule!.replaceAll("禁用或须强复核", "禁用"))) {
          const names = cautions.get(population) ?? new Set<string>();
          names.add(name);
          cautions.set(population, names);
        }
      }
      return "";
    });
  if (result === text) return text;
  const uncovered = [...cautions].map(([population, names]) => `${[...names].join("、")}（${population}慎用）`);
  return [...uncovered, result.trim().replace(/^[；;。]+/u, "")].filter(Boolean).join("；");
}
