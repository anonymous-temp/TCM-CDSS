/**
 * v2 辨证阶段（M03）的补偿开关（2026-12-13 重做阶段四，设计 artifacts/rebuild-brief/DESIGN.md「v2 比 v1 差的地方往哪里去」）。
 *
 * v2 关掉了 v1 在模型写完之后改结论、改文字的环节；辨证上随之退步的项按四个去处补回，这里只管辨证阶段：
 *   · slimPrompt   —— 知识包 + 核心瘦提示（写之前按病例挑知识：教材病证行、诊断要点、鉴别病名、治则闭集、西医诊断标准要点、既往确诊病）；
 *   · closedSchema —— 取值范围进 schema（治则 1–2 条国标术语、病名/证候鉴别各至少 2 条、有界病位病性由模型写 resolutionReason）；
 *   · review       —— 检得出改不了的，把发现交还模型、请它重写这一半一次（不改模型的字）；重写后发现没有变少就用原稿。
 *
 * 只在 CDSS_PIPELINE=v2 时生效；v1 一律 false（行为与上线版逐字节一致）。每项可单独关（=off），供同日配对对照量净改善。
 * 浏览器可用：不读服务端模块。
 */
import { pipelineMode } from "./pipeline-policy";

export type M03V2Feature = "slimPrompt" | "closedSchema" | "review";

const FEATURE_ENV: Readonly<Record<M03V2Feature, string>> = {
  slimPrompt: "CDSS_V2_M03_SLIM_PROMPT",
  closedSchema: "CDSS_V2_M03_CLOSED_SCHEMA",
  review: "CDSS_V2_M03_REVIEW",
};

export function m03V2Enabled(feature: M03V2Feature, env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  if (pipelineMode(env) !== "v2") return false;
  const value = env[FEATURE_ENV[feature]]?.trim().toLowerCase();
  return value !== "off" && value !== "false" && value !== "0";
}
