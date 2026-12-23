import { createHash } from "node:crypto";
import { clinicalPermissionPolicy } from "./clinical-permission-policy";
import { deliveryGatePolicy } from "./delivery-gate-policy";
import { pipelineMode } from "./pipeline-policy";
import { m02ConsensusMode, m02FallbackReviewMode, m02NarrowCheckMode } from "./m02-call-budget";

// 只对已解析的枚举和开关做摘要。完整环境、模型和凭据不得进入响应或指纹。
export function pipelineReleaseProfile(env: Readonly<Record<string, string | undefined>> = process.env) {
  const pipeline = pipelineMode(env);
  const gate = deliveryGatePolicy(env);
  // 两道靠模型的交付核对已删除。下面三项固定为原缺省值（键序同原策略对象），缺省环境下 pipelineDigest 不变。
  const delivery = { version: gate.version, mode: gate.mode, integrity: "off", facts: "off", invariants: gate.invariants,
    ledger: gate.ledger, incremental: true, timeoutMs: gate.timeoutMs };
  const features = {
    delivery,
    permissions: clinicalPermissionPolicy(env),
    m02Consensus: m02ConsensusMode(env),
    m02NarrowChecks: m02NarrowCheckMode(env),
    m02RedundancyCheck: env.CDSS_M02_QUESTION_REDUNDANCY_CHECK !== "false",
    m02SinglePointCheck: env.CDSS_M02_QUESTION_SINGLE_POINT_CHECK !== "false",
    m02OptionOverlapCheck: env.CDSS_M02_OPTION_OVERLAP_CHECK !== "false",
    m02FallbackReview: m02FallbackReviewMode(env),
    // v2 管线已删除。下面几项固定为 v1 原来的取值，/health 的字段与 pipelineDigest 保持不变。
    m03SlimPrompt: false,
    m03ClosedSchema: false,
    m03Review: false,
    m03Retrieval: { trim: false, merge: false },
    m04Prompt: false,
    m04Revision: false,
    m04CallBudget: false,
    m04CautionMergeWaitMs: 0,
  };
  const pipelineDigest = createHash("sha256").update(JSON.stringify({ pipeline, features })).digest("hex");
  return { pipeline, pipelineDigest, features };
}
