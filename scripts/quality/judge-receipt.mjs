import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { completeVerdict } from "./verdict.mjs";

export function parseJudgeContent(content) {
  return JSON.parse(content.replace(/^```(?:json)?\s*|\s*```$/g, ""));
}

// 只存模型返回的正文、用量和输入摘要，不存凭据、请求头或外发的病例。
// 评审目录和回执目录均属受限材料。回执可重建结果，不接受反向写回。
export function fromJudgeReceipt(raw, {key, model, digest, panel}) {
  const receipt = JSON.parse(raw);
  if (receipt.case !== key || receipt.digest !== digest || receipt.panel !== panel || receipt.model !== model) {
    throw new Error("judge receipt source mismatch");
  }
  const parsed = parseJudgeContent(receipt.content);
  if (!completeVerdict(parsed)) throw new Error("incomplete judge receipt");
  return {...parsed, ...(receipt.usage === undefined ? {} : {usage:receipt.usage}), model, case:key, digest, panel,
    receiptSha256:createHash("sha256").update(raw).digest("hex")};
}
export function matchesJudgeReceipt(raw, binding, verdict) {
  try { return isDeepStrictEqual(fromJudgeReceipt(raw,binding),verdict); }
  catch { return false; }
}
