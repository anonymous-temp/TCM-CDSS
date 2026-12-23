/**
 * 交付时把闸门与事实层的系统句式改写成给医生看的临床写法（第六十五轮，r1087 D 包）。
 *
 * 为什么在交付时改、不在生成处改：这些句子同时是内部数据。「原文依据：“…”」里的引文被开方编译读去判活动性出血
 *（m04-proposal-compiler、diagnosis-safety），「需优先复核，建议优先评估」与「；处方前需完成评估」两种写法靠逐字配对
 *（clinical-facts urgentPrescriptionItemForAdvisory），「需排除：X」被复诊首句解析（exclusionFocusIn）。生成处一改，
 * 这些读者都要跟着改，且事实层结果是签过名的。各路由每次都按病历重算闸门（withSafetyGate），不读调用方回传的闸门文字，
 * 所以只改交付出去的那一份是安全的。
 *
 * 甲方评审（r1086 verdicts3，74 例里 26 处）判过错的写法：「原文依据」「相关患者原文」「开方前处置去向」「处方前需完成评估」
 * 是系统用语；「需优先复核，建议优先评估」同义反复。
 *
 * 只认本系统自己写出的句式（clinical-facts TRIAGE_ADVISORY_MESSAGE、处置去向三档、redflag-discriminators），
 * 不认的原样返回。幂等。
 */

const QUOTE = "“([^”]*)”";

function quoted(text: string): string {
  return `「${text.trim()}」`;
}

/** 事实层升级说明的尾巴「。理由。相关患者原文：A、B」：理由留下，原文清单去掉（引文前面已写）。 */
function withoutPatientQuoteTail(text: string): string {
  return text.replace(/[。；;]?\s*相关患者原文[：:][^。；;）\n]*[。]?/gu, "。");
}

function tidy(text: string): string {
  return text
    .replace(/。{2,}/gu, "。")
    .replace(/[，,；;]。/gu, "。")
    .replace(/。）/gu, "）")
    // 几条用「；」并成一句时，前一条自己带着句号：「…需紧急评估。；腹部急症…」。
    .replace(/。(?=[；;，,、])/gu, "")
    .replace(/（\s*）/gu, "")
    .replace(/^[，,；;。\s]+/u, "")
    .trim();
}

export function deliveredGateText(value: string): string {
  let text = String(value || "");
  if (!/原文依据|开方前处置去向|处方前需完成评估|处方前需澄清|相关患者原文|建议优先评估|现场复核并按复核结果处置/u.test(text)) return text;
  text = withoutPatientQuoteTail(text);
  // 处置去向三档（clinical-facts dispositionPriorityItemsFromFacts 一带）。
  text = text.replace(new RegExp(`开方前处置去向[：:]现有资料提示需立即急诊评估（需排除：([^）]*(?:（[^）]*）[^）]*)*)）；需立即现场复核并完成相应处置后再评估处方。原文依据：${QUOTE}`, "gu"),
    (_m, conditions: string, quote: string) => `${quoted(quote)}，需立即急诊评估，排除${conditions}`);
  text = text.replace(new RegExp(`开方前处置去向[：:]宜先由西医相关专科尽快评估（需排除：([^）]*(?:（[^）]*）[^）]*)*)）；处方前需完成评估。原文依据：${QUOTE}`, "gu"),
    (_m, conditions: string, quote: string) => `${quoted(quote)}，宜尽快到相关专科评估，排除${conditions}`);
  text = text.replace(new RegExp(`开方前处置去向[：:]需先澄清(「[^」]*」|关键信息)以排除([^；;。]*)；处方前需澄清。原文依据：${QUOTE}`, "gu"),
    (_m, info: string, conditions: string, quote: string) => `${quoted(quote)}，需先问清${info}以排除${conditions}`);
  text = text.replace(new RegExp(`现有资料提示需立即急诊评估（需排除：([^）]*(?:（[^）]*）[^）]*)*)），原文依据：${QUOTE}`, "gu"),
    (_m, conditions: string, quote: string) => `${quoted(quote)}，需立即急诊评估，排除${conditions}`);
  text = text.replace(new RegExp(`建议补问(「[^」]*」|关键信息)，以排除([^。]*)。原文依据：${QUOTE}`, "gu"),
    (_m, info: string, conditions: string, quote: string) => `${quoted(quote)}，建议补问${info}，以排除${conditions}`);
  // 类目提示：「X需优先复核，建议优先评估。原文依据：“Q”」及处方前项「X需优先复核；处方前需完成评估。原文依据：“Q”」。
  text = text.replace(new RegExp(`(^|[（、；;。])([^（、；;。]{2,24}?)(需优先复核|需优先复测并结合症状评估)(?:，建议优先评估|；处方前需完成评估)。原文依据：${QUOTE}`, "gu"),
    (_m, before: string, lead: string, verb: string, quote: string) =>
      `${before}${lead}：${quoted(quote)}，${verb === "需优先复测并结合症状评估" ? "需尽快复测并结合症状评估" : "需尽快评估"}`);
  // 紧急档：提示写「建议立即由接诊医生现场复核并按复核结果处置」，处方前项写「；需立即现场复核并完成相应处置后再评估处方」。
  text = text.replace(new RegExp(`(^|[（、；;。])([^（、；;。]{2,24}?)(需优先复核|需优先复测并结合症状评估)；需立即现场复核并完成相应处置后再评估处方。原文依据：${QUOTE}`, "gu"),
    (_m, before: string, lead: string, _verb: string, quote: string) => `${before}${lead}：${quoted(quote)}，需接诊医生立即当面评估并处置`);
  text = text.replace(new RegExp(`(^|[（、；;。])([^（、；;。]{2,24}?)需优先复核，建议立即由接诊医生现场复核并按复核结果处置。原文依据：${QUOTE}`, "gu"),
    (_m, before: string, lead: string, quote: string) => `${before}${lead}：${quoted(quote)}，需接诊医生立即当面评估并处置`);
  text = text.replace(new RegExp(`(^|[（、；;。])(生命体征异常需优先复测并结合症状评估)，建议立即由接诊医生现场复核并按复核结果处置。原文依据：${QUOTE}`, "gu"),
    (_m, before: string, _lead: string, quote: string) => `${before}生命体征异常：${quoted(quote)}，需接诊医生立即当面复测并处置`);
  // 指南征象（redflag-discriminators）：「X（来源红色征象），需立即急诊评估。原文依据：“Q”」「…（需排除：脓毒症）；处方前需完成评估。原文依据：“Q”」。
  text = text.replace(new RegExp(`，需立即急诊评估。原文依据：${QUOTE}`, "gu"), (_m, quote: string) => `：${quoted(quote)}，需立即急诊评估`);
  text = text.replace(new RegExp(`；处方前需完成评估。原文依据：${QUOTE}`, "gu"), (_m, quote: string) => `；病历记载${quoted(quote)}`);
  // 余下的通用写法。
  text = text.replace(new RegExp(`[。，,；;]\\s*原文依据[：:]\\s*${QUOTE}`, "gu"), (_m, quote: string) => `（病历记载${quoted(quote)}）`);
  text = text.replace(/[；;，,]\s*处方前需(?:完成评估|澄清)/gu, "");
  text = text.replace(/正式采纳前需优先完成临床评估/gu, "使用本方前需先完成临床评估");
  return tidy(text);
}

export function deliveredGateList(values: readonly unknown[] | undefined): string[] {
  if (!Array.isArray(values)) return [];
  const out: string[] = [];
  for (const value of values) {
    if (typeof value !== "string") continue;
    const text = deliveredGateText(value);
    if (text && !out.includes(text)) out.push(text);
  }
  return out;
}

type GateLike = {
  redFlags?: string[];
  advisories?: string[];
  missingItems?: string[];
  semanticTriage?: { findings?: string[] };
};

/**
 * 红旗接口交付出去的闸门：红旗、提示、缺项、语义分诊各条按上面改写；状态、剂量授权、缺项代码、reasons 不动
 *（reasons 原文是对接方读的，见 CLAUDE.md「Reason text unchanged」）。
 */
export function deliveredSafetyGateView<T extends GateLike | undefined>(gate: T): T {
  if (!gate || typeof gate !== "object") return gate;
  const view = { ...gate } as GateLike;
  if (Array.isArray(gate.redFlags)) view.redFlags = deliveredGateList(gate.redFlags);
  if (Array.isArray(gate.advisories)) view.advisories = deliveredGateList(gate.advisories);
  if (Array.isArray(gate.missingItems)) view.missingItems = deliveredGateList(gate.missingItems);
  if (gate.semanticTriage && typeof gate.semanticTriage === "object" && Array.isArray(gate.semanticTriage.findings)) {
    view.semanticTriage = { ...gate.semanticTriage, findings: deliveredGateList(gate.semanticTriage.findings) };
  }
  return view as T;
}
