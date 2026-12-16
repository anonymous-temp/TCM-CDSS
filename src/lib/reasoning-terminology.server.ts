/**
 * 服务端读入、生成、签名与交付用的推理归一（2026-12-13 前端包拆分）。
 *
 * 拆分前 diagnosis-types.normalizeReasoningV2 自己调用 clinical-terminology.withCanonicalClinicalTerminology，
 * 而 diagnosis-types 在浏览器闭包里，于是约 6MB 的术语表（病名词表、教材证型表、证名表…）跟着进了前端包，
 * 浏览器把服务端已经归一过的签名结果再归一一遍。现在归一由本模块传入，三个同名函数与拆分前逐字节相同：
 * 归一发生在 schema 解析之后、派生把握度与说明之前（diagnosis-types 里 terminology 参数的位置）。
 *
 * 服务端凡是读推理、病例或阶段正文的地方都从这里引；浏览器不引（*.server.* 由 scripts/test-rebuild-bundle.mjs
 * 挡在前端包外）。哪些服务端模块可以直接用 diagnosis-types / diagnosis-parse 的同名函数、为什么，
 * 登记在 scripts/test-rebuild-signed-display.mjs，新增调用处不登记即失败。
 *
 * 同日另一处同形的拆分：病例里的语义事实对象（clinicalFacts）由 clinical-facts.parseClinicalFacts 读——含「急症证据下限」
 * 这一步事实判定，连带极性判定与分诊词表。diagnosis-types 不再自己引它；服务端读入病例时由本模块把完整解析传进去，
 * 与拆分前逐字节相同。不经本模块的调用（浏览器、两端共用的显示材料）用结构读取，见 clinical-facts-shape.ts。
 */
import { parseClinicalFacts } from "./clinical-facts";
import { withCanonicalClinicalTerminology } from "./clinical-terminology";
import { parseReasoningV2 as parseReasoningV2Shape } from "./diagnosis-parse";
import { rewriteAllowed } from "./pipeline-policy";
import {
  normalizeCaseStateInput as normalizeCaseStateInputShape,
  normalizeReasoningV2 as normalizeReasoningV2Shape,
  type CaseState,
  type ClinicalReasoningResultV2,
  type ReasoningTerminology,
} from "./diagnosis-types";

const terminology: ReasoningTerminology = (reasoning) => withCanonicalClinicalTerminology(reasoning);

/**
 * 一次开方里同一份结果要归一二三十遍（每道核对、每次签名各读一遍），逐遍过完整结构校验和术语归一。
 * 同一份内容（JSON 逐字相同）只做一次，交出去的是副本（第一〇九轮）。非对象输入、带开关的情形照旧直算。
 */
export function normalizeReasoningV2(value: unknown): ClinicalReasoningResultV2 | undefined {
  if (!value || typeof value !== "object" || process.env.CDSS_PURE_MEMO === "false") return normalizeReasoningV2Shape(value, terminology);
  const key = `${rewriteAllowed("dt.resolutionReasons")}|${JSON.stringify(value)}`;
  const held = normalizedByContent.get(key);
  if (held) normalizedByContent.delete(key);
  const entry = held ?? { result: normalizeReasoningV2Shape(value, terminology) };
  while (normalizedByContent.size >= 48) {
    const oldest = normalizedByContent.keys().next().value;
    if (oldest === undefined) break;
    normalizedByContent.delete(oldest);
  }
  normalizedByContent.set(key, entry);
  return entry.result && structuredClone(entry.result);
}
const normalizedByContent = new Map<string, { result: ClinicalReasoningResultV2 | undefined }>();

export function normalizeCaseStateInput(value: unknown): CaseState | null {
  return normalizeCaseStateInputShape(value, terminology, parseClinicalFacts);
}

export function parseReasoningV2(content: string | Record<string, unknown> | null | undefined): ClinicalReasoningResultV2 | null | undefined {
  return parseReasoningV2Shape(content, terminology);
}
