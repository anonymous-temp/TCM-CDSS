import "server-only";
import { createHash } from "node:crypto";
import { channel } from "node:diagnostics_channel";

// 只在离线核验进程订阅。记录取舍的摘要，正文与病历不进入日志、响应或持久层。
const decisions = channel("cdss.audit.model-adoption");
export function recordModelAdoption(part: "tcm" | "western" | "revision", selected: unknown, fields?: string[]) {
  if (!decisions.hasSubscribers || selected === undefined) return;
  const digest = createHash("sha256").update(JSON.stringify(selected)).digest("hex");
  decisions.publish({ part, digest, ...(fields ? { fields } : {}) });
}
