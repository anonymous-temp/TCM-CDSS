import "server-only";

import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

export type LineageTrace = (event: string, details: object) => void;

/** 本机离线逐例复核文件，内容含脱敏病历短句。跟踪失败不能影响诊断。 */
export function createLineageTrace(lineage: string, requestRef?: string, caseId?: string): LineageTrace | undefined {
  const root = process.env.CDSS_LINEAGE_TRACE_DIR;
  if (!root || lineage === "unrestricted") return undefined;
  const id = randomUUID();
  try {
    mkdirSync(root, { recursive: true, mode: 0o700 });
  } catch {
    return undefined;
  }
  const file = join(root, `${id}.jsonl`);
  let failed = false;
  return (event, details) => {
    if (failed) return;
    try {
      appendFileSync(file, JSON.stringify({ id, requestRef, caseId, lineage, event, ...details }) + "\n", { mode: 0o600 });
    } catch {
      failed = true;
    }
  };
}
