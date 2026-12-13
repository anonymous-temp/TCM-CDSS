import { pipelineMode } from "./pipeline-policy";

export function m04V2RevisionEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return pipelineMode(env) === "v2" && env.CDSS_M04_V2_REVISION?.trim().toLowerCase() !== "off";
}

export function m04V2PromptEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  if (pipelineMode(env) !== "v2") return false;
  return env.CDSS_M04_V2_PROMPT?.trim().toLowerCase() !== "off";
}
