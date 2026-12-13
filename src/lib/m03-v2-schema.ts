/**
 * v2 辨证阶段下发给模型的 schema 收紧（2026-12-13 重做阶段四，「取值范围进 schema」）。
 *
 * 只改下发给模型、也用于非严格输出校验的那份 provider schema（model-response-format.ts schemaForTask）；共享 zod 契约一字不动，
 * 签名载荷、HIS 出口与 M04 输入的形状不变。v1 原样返回。
 *   · therapy.overallPrinciple：enum 取国标治则（m03-v2-knowledge v2TreatmentPrincipleTerms）。v1 由服务端按证名重算治则（vs.methodRecompute，
 *     v2 已关），v2 由模型从闭集里选；DeepSeek 首轮看到 enum，不合规时走既有的 strict 工具重试与 Qwen 严格兜底（两种严格模式都执行 enum）。
 *   · overview.tcmDiseaseDifferentials / tcmDifferentials：minItems 2（甲方验收「至少两个病名鉴别、两个证候鉴别」；v1 由补位小任务补，v2 已关）。
 *   · 病位、病性的 resolutionReason：v1 由服务端写定（dt.resolutionReasons，v2 已关，交付缺这一条件字段）；v2 让模型在定 bounded 时自己写缺的是什么。
 */
import { m03V2Enabled } from "./m03-v2-policy";
import { v2TreatmentPrincipleTerms } from "./m03-v2-knowledge";

type JsonSchema = Record<string, unknown>;

function child(node: unknown, key: string): JsonSchema | undefined {
  const properties = node && typeof node === "object" ? (node as JsonSchema).properties : undefined;
  const value = properties && typeof properties === "object" ? (properties as Record<string, unknown>)[key] : undefined;
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonSchema : undefined;
}

export function withM03V2ClosedSchema(task: string, schema: JsonSchema, env: Readonly<Record<string, string | undefined>> = process.env): JsonSchema {
  if ((task !== "m03_tcm" && task !== "m03_full") || !m03V2Enabled("closedSchema", env)) return schema;
  const clone = structuredClone(schema);
  const overview = child(clone, "overview");
  for (const key of ["tcmDiseaseDifferentials", "tcmDifferentials"]) {
    const list = child(overview, key);
    if (list && list.type === "array") list.minItems = Math.max(2, typeof list.minItems === "number" ? list.minItems : 0);
  }
  const principle = child(child(clone, "therapy"), "overallPrinciple");
  if (principle) {
    delete principle.default;
    principle.enum = [...v2TreatmentPrincipleTerms()];
  }
  const pathogenesis = child(clone, "pathogenesis");
  for (const axis of ["locationDifferentiation", "natureDifferentiation"]) {
    const node = child(pathogenesis, axis);
    const properties = node?.properties as Record<string, unknown> | undefined;
    if (properties && !("resolutionReason" in properties)) properties.resolutionReason = { type: "string", maxLength: 120 };
  }
  return clone;
}
