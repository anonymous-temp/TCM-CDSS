import { createHash } from "node:crypto";
import { clinicalPermissionPolicy } from "./clinical-permission-policy";
import { deliveryGatePolicy } from "./delivery-gate-policy";
import { pipelineMode } from "./pipeline-policy";
import { m02ConsensusMode, m02FallbackReviewMode, m02NarrowCheckMode } from "./m02-call-budget";
import { m03V2Enabled } from "./m03-v2-policy";
import { m03RetrievalPolicy } from "./m03-knowledge-retrieval";
import { m04CautionMergeWaitMs, m04V2CallBudgetEnabled, m04V2PromptEnabled, m04V2RevisionEnabled } from "./m04-v2-policy";

// 只对已解析的枚举和开关做摘要。完整环境、模型和凭据不得进入响应或指纹。
export function pipelineReleaseProfile(env: Readonly<Record<string, string | undefined>> = process.env) {
  const pipeline = pipelineMode(env);
  const delivery = deliveryGatePolicy(env);
  const features = {
    delivery,
    permissions: clinicalPermissionPolicy(env),
    m02Consensus: m02ConsensusMode(env),
    m02NarrowChecks: m02NarrowCheckMode(env),
    m02RedundancyCheck: env.CDSS_M02_QUESTION_REDUNDANCY_CHECK !== "false",
    m02SinglePointCheck: env.CDSS_M02_QUESTION_SINGLE_POINT_CHECK !== "false",
    m02OptionOverlapCheck: env.CDSS_M02_OPTION_OVERLAP_CHECK !== "false",
    m02FallbackReview: m02FallbackReviewMode(env),
    m03SlimPrompt: m03V2Enabled("slimPrompt", env),
    m03ClosedSchema: m03V2Enabled("closedSchema", env),
    m03Review: m03V2Enabled("review", env),
    m03Retrieval: m03RetrievalPolicy(env),
    m04Prompt: m04V2PromptEnabled(env),
    m04Revision: m04V2RevisionEnabled(env),
    m04CallBudget: m04V2CallBudgetEnabled(env),
    m04CautionMergeWaitMs: m04V2CallBudgetEnabled(env) ? m04CautionMergeWaitMs(env) : 0,
  };
  const pipelineDigest = createHash("sha256").update(JSON.stringify({ pipeline, features })).digest("hex");
  // 显式关闭总闸只允许用于故障排查，不能把这种运行结果计入 v2 发布验收。
  const deliveryReady = pipeline !== "v2" || (delivery.mode === "enforce" &&
    delivery.invariants !== "off" && delivery.ledger === "memory");
  return { pipeline, pipelineDigest, features, deliveryReady };
}
