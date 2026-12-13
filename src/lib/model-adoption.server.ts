import "server-only";
import { createHash } from "node:crypto";
import { channel } from "node:diagnostics_channel";

// 只在离线核验进程订阅。记录取舍的摘要，正文与病历不进入日志、响应或持久层。
const decisions = channel("cdss.audit.model-adoption");
const followupSources = new WeakMap<object, string>();
const hash = (text: string) => createHash("sha256").update(text).digest("hex");

export function bindAuthoredFollowup(result: object, raw: string) {
  if (decisions.hasSubscribers) followupSources.set(result, hash(raw));
}

// 仅离线核验时额外计算一份无模型的结果，记录固定模板的逐句摘要及被选中的确切回复。
// 不能把未选中的同案例其他模型调用当作来源。缺失原文摘要由审计工具判为证据缺失。
type FollowupWire = () => { visibleMarkdown: string; timelineItems: unknown[] };
export function recordFollowupAdoption(authored: object | null, output: FollowupWire, template: FollowupWire) {
  if (!decisions.hasSubscribers) return;
  const source = authored ? followupSources.get(authored) ?? "missing" : null;
  const { visibleMarkdown, timelineItems } = output();
  const fixed = template();
  const sentences = fixed.visibleMarkdown.replace(/<!--[\s\S]*?-->/g, "").split(/[。；;！!？?\n]/u)
    .map(s => s.trim()).filter(Boolean).map(hash);
  const digest = hash(JSON.stringify([visibleMarkdown, timelineItems]));
  const templateTimeline = hash(JSON.stringify(fixed.timelineItems));
  decisions.publish({part:"followup",digest,source,sentences,templateTimeline});
}
export function recordModelAdoption(part: "tcm" | "western" | "revision", selected: unknown, fields?: string[], patch?: string) {
  if (!decisions.hasSubscribers || selected === undefined) return;
  const digest = createHash("sha256").update(JSON.stringify(selected)).digest("hex");
  decisions.publish({ part, digest, ...(fields ? { fields } : {}), ...(fields && patch ? {source:hash(patch)} : {}) });
}
