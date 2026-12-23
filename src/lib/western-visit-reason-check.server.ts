import "server-only";

import { parseConfirmed, proposeThenVerify } from "./cross-model-small-task.server";
import { chiefComplaintLeadProblem, LEAD_EXPLAINS_MIN, LEAD_MISMATCH_MIN, LEAD_SETTLED_MIN, leadProblemVerdict } from "./visit-lead-problem.server";
import { primaryModelJsonTask } from "./cross-model-small-task.server";
import { isCleanWesternDiagnosisName, listedWesternDiagnosisNames } from "./western-name-evidence-check.server";

/**
 * 西医主诊断要能解释本次就诊（2026-11-02 第三十六轮，甲方 11/2：主诉「肌肉拉伤」，过敏史写柳絮过敏、查体写鼻腔黏膜充血，
 * 三次生成主诊断都是「过敏性鼻炎」）。提示词早有「primary 必须优先解释本次主诉」，模型还是被写得最详细的那段带走。
 *
 * 做法同治法核对：deepseek-flash 提名、qwen3.8-flash 只对这一条答对错，两边都说解释不了才改；与病名核对并行，不增加串行等待。
 *  · 只问主诉和主诊断的关系，「常见原因、并发症、后果」都算解释得了（高血压解释头晕，第三十二轮的口径）；
 *  · 改成西医半自己列的能解释主诉的病，没有就用主诉本身的说法；原诊断留在鉴别里，写明是主诉之外另记录的情况；
 *  · 红旗病例不改（急危重的首要考虑不换）；主诉里写了病名本身或已是「待查」的不问；任何失败保持原样。
 * 开关：CDSS_WESTERN_VISIT_REASON_CHECK=false 关闭。
 */
const TIMEOUT_MS = 5_000;
type Json = Record<string, unknown>;
const record = (value: unknown): Json | undefined => value && typeof value === "object" && !Array.isArray(value) ? value as Json : undefined;
const compact = (value: string) => value.normalize("NFKC").replace(/\s+/gu, "");

function sharesTwoCharacters(left: string, right: string): boolean {
  const a = compact(left);
  for (let index = 0; index + 2 <= a.length; index += 1) if (compact(right).includes(a.slice(index, index + 2))) return true;
  return false;
}

export function visitReasonCheckApplies(primaryName: string, chiefComplaint: string, redFlag?: boolean): boolean {
  if (process.env.CDSS_WESTERN_VISIT_REASON_CHECK === "false" || redFlag) return false;
  const lead = chiefComplaintLeadProblem(chiefComplaint);
  if (lead.length < 2 || !primaryName.trim() || /待查$/u.test(primaryName.trim())) return false;
  return !sharesTwoCharacters(lead, primaryName);
}

const PROPOSE_SYSTEM = `你只判断一件事：西医主诊断能不能解释病人这次来看的问题。给你 chiefComplaint（主诉）、current（主诊断）、listed（候选与鉴别）和 record（病历）。
先写 relation：主诉的问题和这个诊断是什么关系（是它的表现、并发症、后果，或它是主诉的常见原因，就写出来）。
是这几种关系之一的，explains 为 true，哪怕诊断还不确定；主诉有几个问题时，能解释其中一个就算解释得了。只有主诉的问题和这个诊断毫无关系、这个诊断解释的是病历别处的内容（过敏史、既往史、别的部位的查体）时，explains 才为 false。
explains 为 false 时，在 listed 里找能解释主诉的病名写进 betterName，没有就写空字符串。不要写 listed 以外的病名。
只输出 JSON：{"relation":"≤30字","explains":true|false,"betterName":""}`;

const VERIFY_SYSTEM = `给你主诉 chiefComplaint 和西医诊断 current。判断：这个诊断确实解释不了这个主诉吗？该诊断的表现、并发症或后果里包含主诉的问题，或它是主诉的常见原因，就算解释得了，答 false；主诉有几个问题时，能解释其中一个也答 false；两者毫无关系才答 true。先写理由。只输出 JSON：{"why":"≤30字","confirmed":true|false}`;

export type WesternVisitReasonDecision = { checkedName: string; name: string; lead: string };

function parseProposal(listed: readonly string[]) {
  return (content: unknown): { betterName: string } | null | undefined => {
    if (typeof content !== "string") return undefined;
    try {
      const parsed = record(JSON.parse(content));
      if (parsed?.explains === true) return null;
      if (parsed?.explains !== false) return undefined;
      const better = typeof parsed.betterName === "string" ? parsed.betterName.trim() : "";
      return { betterName: listed.some((item) => compact(item) === compact(better)) ? better : "" };
    } catch {
      return undefined;
    }
  };
}

/**
 * 主诊断对着主诉后面的伴随问题时换成什么（第一一〇轮）：在西医半自己列的候选里挑一个能解释最前面那个问题的病，没有就写这个问题本身待查。
 * 现诊断针对的是更急的问题（咯血、胸痛、呼吸困难、消化道出血、意识改变）时不换：急的排在前面。
 */
const LEAD_SYSTEM = `病人这次主要来看 lead（主诉写在最前面的问题），西医主诊断 current 却对着后面的伴随问题。给你 chiefComplaint、listed（候选与鉴别）和 record（病历）。
先写 urgent：current 针对的是不是比 lead 更急的问题（咯血、胸痛胸闷、呼吸困难、消化道出血、意识改变、疑似中风），是就写 true。
再在 listed 里找能解释 lead 的病名写进 betterName，逐字照抄；没有就写空字符串。listed 里只是顺带提到、病历没有支持的病不选。
最后把 lead 写成规范的症状诊断名 symptomName（4–12字，以“待查”结尾，如“失眠待查”“颈痛待查”“手部麻木疼痛待查”），只说这个问题本身，不加病因。
只输出 JSON：{"why":"≤30字","urgent":true|false,"betterName":"","symptomName":""}`;

async function leadMismatchDecision(
  current: string, listed: readonly string[], context: { recordText: string; chiefComplaint: string }, signal?: AbortSignal,
): Promise<{ settled: boolean; decision?: WesternVisitReasonDecision }> {
  const lead = chiefComplaintLeadProblem(context.chiefComplaint);
  const verdict = await leadProblemVerdict("western", { chiefComplaint: context.chiefComplaint, lead, diagnosis: current, recordText: context.recordText }, signal);
  if (!verdict) return { settled: false };
  if (verdict.other < LEAD_MISMATCH_MIN) return { settled: verdict.explains >= LEAD_SETTLED_MIN };
  const choice = await primaryModelJsonTask<{ urgent: boolean; betterName: string; symptomName: string }>("western_visit_lead", "diagnose", [
    { role: "system", content: LEAD_SYSTEM },
    { role: "user", content: JSON.stringify({ chiefComplaint: context.chiefComplaint, lead, current, listed, record: context.recordText.slice(0, 2_400) }) },
  ], { maxTokens: 160, timeoutMs: TIMEOUT_MS }, (content) => {
    try {
      const parsed = record(JSON.parse(String(content)));
      return typeof parsed?.urgent === "boolean" ? { urgent: parsed.urgent, betterName: typeof parsed.betterName === "string" ? parsed.betterName.trim() : "", symptomName: typeof parsed.symptomName === "string" ? parsed.symptomName.trim() : "" } : undefined;
    } catch { return undefined; }
  }, signal);
  if (!choice || choice.urgent) return { settled: true };
  const listedName = listed.find((item) => compact(item) === compact(choice.betterName) && compact(item) !== compact(current));
  // 换上去的名字也要对着最前面的问题：先写这个问题的规范症状名加「待查」，写不成时用西医半自己列过的病，再不成照主诉写。
  // 试过先用列过的病：换成了「胃食管反流病」「慢性肝病待查」「甲状腺疾病待查」，都比病历里的检查说得具体。
  const explainsLead = async (diagnosis: string) =>
    ((await leadProblemVerdict("western", { chiefComplaint: context.chiefComplaint, lead, diagnosis, recordText: context.recordText }, signal))?.explains ?? 0) >= LEAD_EXPLAINS_MIN;
  const symptomName = /待查$/u.test(choice.symptomName) && choice.symptomName.length <= 14 && isCleanWesternDiagnosisName(choice.symptomName) ? choice.symptomName : "";
  const name = (symptomName && await explainsLead(symptomName) ? symptomName : "") || (listedName && await explainsLead(listedName) ? listedName : "") ||
    [lead, lead.split("、")[0]].map((item) => `${item}待查`).find(isCleanWesternDiagnosisName) || "";
  if (!isCleanWesternDiagnosisName(name) || compact(name) === compact(current)) return { settled: true };
  console.info("[tcm-cdss:telemetry] western_visit_reason_check", { currentName: current.slice(0, 30), name: name.slice(0, 30), by: "lead" });
  return { settled: true, decision: { checkedName: current, name, lead } };
}

export async function westernVisitReasonDecision(
  westernContent: string,
  context: { recordText: string; chiefComplaint: string; redFlag?: boolean },
  signal?: AbortSignal,
): Promise<WesternVisitReasonDecision | undefined> {
  let current = "";
  let listed: string[] = [];
  try {
    const western = record(record(JSON.parse(westernContent))?.westernDiagnosis);
    current = String(record(western?.primary)?.name || "").trim();
    listed = listedWesternDiagnosisNames(western);
  } catch {
    return undefined;
  }
  if (process.env.CDSS_WESTERN_VISIT_REASON_CHECK === "false" || context.redFlag || !current) return undefined;
  const byLead = await leadMismatchDecision(current, listed, context, signal);
  if (byLead.settled) return byLead.decision;
  if (!visitReasonCheckApplies(current, context.chiefComplaint, context.redFlag)) return undefined;
  const lead = chiefComplaintLeadProblem(context.chiefComplaint);
  const proposal = await proposeThenVerify<{ betterName: string } | null>("western_visit_reason", "diagnose", {
    messages: [
      { role: "system", content: PROPOSE_SYSTEM },
      { role: "user", content: JSON.stringify({ chiefComplaint: context.chiefComplaint, current, listed, record: context.recordText.slice(0, 2_400) }) },
    ],
    maxTokens: 120,
    parse: parseProposal(listed),
  }, () => ({
    messages: [
      { role: "system", content: VERIFY_SYSTEM },
      { role: "user", content: JSON.stringify({ chiefComplaint: context.chiefComplaint, current }) },
    ],
    maxTokens: 80,
    parse: parseConfirmed,
  }), TIMEOUT_MS, signal);
  if (!proposal) return undefined;
  const name = proposal.betterName || lead;
  if (!isCleanWesternDiagnosisName(name) || compact(name) === compact(current)) return undefined;
  console.info("[tcm-cdss:telemetry] western_visit_reason_check", { currentName: current.slice(0, 30), name: name.slice(0, 30) });
  return { checkedName: current, name, lead };
}

/** 并行的病名核对可能给原诊断加上或去掉「待查」，仍是同一个诊断。 */
const sameHypothesis = (left: string, right: string) => compact(left).replace(/待查$/u, "") === compact(right).replace(/待查$/u, "");

/** 落到最终内容上：核对的那个病名已被别的核对改掉时不动。 */
export function applyWesternVisitReasonDecision(westernContent: string, decision: WesternVisitReasonDecision | undefined): string {
  if (!decision) return westernContent;
  try {
    const root = record(JSON.parse(westernContent));
    const western = record(root?.westernDiagnosis);
    const primary = record(western?.primary);
    if (!root || !western || !primary || !sameHypothesis(String(primary.name || ""), decision.checkedName)) return westernContent;
    const previous = String(primary.name || "").trim();
    // 列入鉴别的理由写模型当初举的那几条表现（「鼻黏膜苍白、既往过敏史提示过敏性鼻炎」），没有举才写泛指的一句。
    const cited = (Array.isArray(western.candidates) ? western.candidates as unknown[] : []).map(record).find((item) => sameHypothesis(String(item?.name || ""), previous))?.keyEvidence;
    const findings = (Array.isArray(cited) && cited.length > 0 ? cited : Array.isArray(primary.supportingFacts) ? primary.supportingFacts : [])
      .map((item) => String(item || "").trim().replace(/[。；;，,]+$/u, "")).filter((item) => item.length >= 2 && item.length <= 30 && !item.includes(decision.lead)).slice(0, 2);
    primary.name = decision.name;
    // 这一句随后由依据定稿按诊断要点重写；写不成时医生看到的就是它（第一一四轮按临床说法改写，原句「先按此诊断；它解释不了本次主诉，单独考虑」像系统话）。
    primary.clinicalRationale = `本次主诉为${decision.lead}，${decision.name === decision.lead || decision.name.endsWith("待查") ? "病因尚待检查明确" : `考虑${decision.name}`}；${previous}不能解释这一主诉，列入鉴别。`;
    const others = (key: string) => (Array.isArray(western[key]) ? western[key] as unknown[] : [])
      .filter((item) => { const name = record(item)?.name; return name !== previous && name !== decision.name; });
    const adopted = (Array.isArray(western.candidates) ? western.candidates as unknown[] : []).find((item) => record(item)?.name === decision.name);
    western.candidates = [
      adopted || { name: decision.name, likelihood: "中", keyEvidence: [], againstEvidence: [] },
      { name: previous, likelihood: "低", keyEvidence: [], againstEvidence: [] },
      ...others("candidates"),
    ].slice(0, 3);
    western.differentials = [
      { name: previous, reason: findings.length > 0 ? `病历另有${findings.join("、")}，提示${previous.replace(/待查$/u, "")}` : "病历中另有提示该病的表现", distinguishingPoints: `不能解释${decision.lead}，需按其自身表现另行评估`, nextCheck: "必要时相关专科评估" },
      ...others("differentials"),
    ].slice(0, 8);
    return JSON.stringify(root);
  } catch {
    return westernContent;
  }
}
