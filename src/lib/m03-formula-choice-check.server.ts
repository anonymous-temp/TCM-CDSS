import "server-only";

import { crossVendorJsonTask } from "./cross-model-small-task.server";
import { textbookRowForSyndrome } from "./tcm-textbook-syndromes";
import { formulaChoiceLackingLexicalSupport, registerVerifiedFormulaChoice } from "./tcm-formula-indications";
import { executableFormulaCompilationReferences, formulaThermallyOpposesSyndrome, identifyKnownFormulaNames } from "./tcm-formula-provenance";
import { quoteGroundedInText } from "./verbatim-quote";

/**
 * 辨证模型写的成方，词面规则判「依据不足」时，先交另一家模型核一次再决定要不要剥（第一〇九轮，甲方真实流量复核）。
 *
 * 303 份真实病历里 139 份交付成「自拟方」，其中 39 份模型写的是成方：血虚寒凝的痹证写当归四逆汤、肠道气滞的便秘写六磨汤、
 * 风邪犯肺的咳嗽写止嗽散。服务端要求「目录主治里出现本病或主诉的字样」「功效与治法抽得出同一个受控治法词」，这几首方的原文是
 * 「手足厥寒，脉细欲绝」「疏表宣肺」，字面对不上就剥成自拟方，开方再从零拼药。方对不对证是临床判断，不是字面匹配，交模型核。
 *
 * 只核词面规则要剥的那几首：教材有代表方可锚定的、方名不在可锁定目录里的、寒热与证名相反的，都不进这一步。
 * 核对方（qwen3.8-flash）先写方治什么，再摘病历里相符和相反的原文，最后才下结论；服务端核引文出自病历，没有相符的原文或
 * 摘出了相反的原文都不放行。放行只登记「这份病历用这首方核过」，剂量、配伍、人群、出血等核对一条不少。
 * 失败、超时按原规则处理（剥成自拟方）。开关：CDSS_M03_FORMULA_CHOICE_CHECK=false 关闭。
 */
const TIMEOUT_MS = 6_000;
type Json = Record<string, unknown>;
const object = (value: unknown): Json | undefined => value && typeof value === "object" && !Array.isArray(value) ? value as Json : undefined;
const text = (value: unknown): string => typeof value === "string" ? value.trim() : "";

export function formulaChoiceCheckEnabled(): boolean {
  return process.env.CDSS_M03_FORMULA_CHOICE_CHECK !== "false";
}

export type FormulaChoiceQuestion = { name: string; source: string; ingredients: string[]; functions: string[]; indications: string[]; disease: string; syndromes: string[] };

/** 辨证半写的方向里，词面规则会剥掉、而其余条件都满足的成方。 */
export function formulaChoicesNeedingCheck(draft: unknown, recordText: string): FormulaChoiceQuestion[] {
  const view = object(object(draft)?.overview);
  if (!formulaChoiceCheckEnabled() || !view || !object(object(draft)?.pathogenesis)) return [];
  const disease = text(view.tcmDiseaseName), syndrome = text(view.primarySyndrome);
  if (!syndrome || view.primarySyndromeResolution === "unresolved") return [];
  // 对得上教材一行且写了代表方的，锚定那一步会换成教材代表方，不在这里核。
  if (textbookRowForSyndrome(disease, syndrome)?.formulas.length) return [];
  const names = identifyKnownFormulaNames(text(view.recommendedFormulaDirection));
  if (names.length === 0 || names.length > 2) return [];
  const syndromes = [syndrome, ...(Array.isArray(view.secondarySyndromes) ? view.secondarySyndromes.map(text).filter(Boolean) : [])];
  const reasoning = { ...object(draft), stage: "diagnose", overview: { ...view, recommendedFormulaNames: names } };
  return names.flatMap((name) => {
    const reference = executableFormulaCompilationReferences([name])[0];
    if (!reference || formulaThermallyOpposesSyndrome(syndromes, name)) return [];
    const entry = formulaChoiceLackingLexicalSupport(reasoning, name, recordText);
    return entry ? [{ name, source: reference.source, ingredients: [...reference.ingredients], functions: entry.functions, indications: entry.indications, disease, syndromes }] : [];
  });
}

const SYSTEM = `你是中医临床与方剂学专家。医生辨证后打算用一首成方作底方，再随证加减。给你病历 record、病名 disease、证名 syndromes 和这首方 formula（出处、组成、功效、主治）。请核对它能不能作本例的底方。
按顺序做：
1. formulaTreats：看组成和主治，写这首方主要针对什么病机、什么主症。
2. matches：摘病历里与之相符的表现，逐字照抄原文短句，最多4条；只摘病人现在有的，不摘否认的、没问的、别人的、已经好了的。
3. conflicts：摘病历里与这首方明显相反的表现（寒热相反、虚实相反、方里主药明显不宜的情况），逐字照抄；没有就空着。次要表现没被这首方顾到不算相反，那由加减处理。
4. suitable：方的主要作用对得上本例证候和主诉的主要不适、没有明显相反的表现，就写 true。方书原文与病历用词不同没有关系，看病机和主症。方主要治的是本例没有的病情，或者寒热、虚实与本例相反，写 false。病历很少、看不出寒热虚实时，药性平和、针对主诉的方可以写 true，大寒大热、峻下、破血、大补的方写 false。
只输出 JSON：{"formulaTreats":"不超过30字","matches":["原文短句"],"conflicts":["原文短句"],"reason":"不超过40字","suitable":true}`;

export type FormulaChoiceVerdict = { name: string; suitable: boolean; matches: number; conflicts: number };

function parseVerdict(question: FormulaChoiceQuestion, recordText: string) {
  return (content: unknown): FormulaChoiceVerdict | undefined => {
    if (typeof content !== "string") return undefined;
    try {
      const parsed = object(JSON.parse(content));
      if (typeof parsed?.suitable !== "boolean") return undefined;
      const grounded = (value: unknown) => (Array.isArray(value) ? value : []).map(text)
        .filter((quote) => quoteGroundedInText(quote, recordText, { minChars: 2, maxChars: 80, minPartChars: 2 })).length;
      const matches = grounded(parsed.matches), conflicts = grounded(parsed.conflicts);
      return { name: question.name, matches, conflicts, suitable: parsed.suitable && matches > 0 && conflicts === 0 };
    } catch {
      return undefined;
    }
  };
}

export async function checkFormulaChoice(question: FormulaChoiceQuestion, recordText: string, signal?: AbortSignal): Promise<FormulaChoiceVerdict | undefined> {
  const formula = { name: question.name, source: question.source, composition: question.ingredients.join("、"), functions: question.functions.join("；"), indications: question.indications.join("；").slice(0, 600) };
  return crossVendorJsonTask("m03_formula_choice_check", "diagnose", [
    { role: "system", content: SYSTEM },
    { role: "user", content: JSON.stringify({ record: recordText.slice(0, 4_000), disease: question.disease, syndromes: question.syndromes, formula }) },
  ], { maxTokens: 420, timeoutMs: TIMEOUT_MS }, parseVerdict(question, recordText), signal);
}

/**
 * 核对辨证半写的成方，放行的登记到这份病历名下（registerVerifiedFormulaChoice），其后的锚定、选方核验读到登记就不再按字面剥。
 * 两首合用时逐首核；只登记核对通过的那首。
 */
export async function admitModelFormulaChoices(tcmContent: string, context: { recordText: string; groundingTexts: readonly string[] }, signal?: AbortSignal): Promise<void> {
  if (!formulaChoiceCheckEnabled()) return;
  let draft: Json | undefined;
  try { draft = object(JSON.parse(tcmContent)); } catch { return; }
  const questions = formulaChoicesNeedingCheck(draft, context.groundingTexts[0] || context.recordText);
  if (!questions.length) return;
  const verdicts = await Promise.all(questions.map((question) => checkFormulaChoice(question, context.recordText, signal).catch(() => undefined)));
  const admitted = verdicts.flatMap((verdict) => verdict?.suitable ? [verdict.name] : []);
  registerVerifiedFormulaChoice(context.groundingTexts, admitted);
  console.info("[tcm-cdss:telemetry] m03_formula_choice_check", {
    formulas: questions.map((question) => question.name), admitted, answered: verdicts.filter(Boolean).length,
    matches: verdicts.map((verdict) => verdict?.matches ?? null), conflicts: verdicts.map((verdict) => verdict?.conflicts ?? null),
  });
}
