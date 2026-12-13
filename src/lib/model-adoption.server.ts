import "server-only";
import { createHash } from "node:crypto";
import { channel } from "node:diagnostics_channel";

// 只在离线核验进程订阅。记录取舍的摘要，正文与病历不进入日志、响应或持久层。
const decisions = channel("cdss.audit.model-adoption");
const followupSources = new WeakMap<object, string>();
const hash = (text: string) => createHash("sha256").update(text).digest("hex");

// 主稿可能在修复后仍沿用首稿。选择时只持有原始响应摘要，最终正常下发时才发出回执。
// 拼接稿等无法追溯到单条原始响应的情况，G5 按缺证处理，不猜测采用了哪一次请求。
export function prescriptionAdoption(raw: string) {
  if (!decisions.hasSubscribers) return undefined;
  const digest = hash(raw);
  return () => decisions.publish({ part: "prescribe", digest });
}

// 同一条流可能保留首稿、拒收修复稿，最后选择的是已签名的旧快照。
// 来源按快照对象绑定，绝不按到达顺序或相同药味猜测。快照本身不携带核验信息。
const checkpointDrafts = new WeakMap<object, () => void>();
export function rememberCheckpointDraft(checkpoint: object | undefined, source: ReturnType<typeof prescriptionAdoption>) {
  if (checkpoint && source && !checkpointDrafts.has(checkpoint)) checkpointDrafts.set(checkpoint, source);
}
export function carryCheckpointDraft(previous: object | undefined, next: object | undefined) {
  if (previous) rememberCheckpointDraft(next, checkpointDrafts.get(previous));
}
export function publishCheckpointDraft(checkpoint: object) {
  checkpointDrafts.get(checkpoint)?.();
}

// 只有专写稿或补位稿经编译、用药核验和取舍留下的行才有资格成为新来源。核验端还会反查
// 截获的原文、病历与最终各栏；凭据本身不包含病历、药名或模型文字。
const authoredSources = new WeakMap<object, string>();
export function bindModificationDraft(plan: object | undefined, raw: unknown) {
  if (decisions.hasSubscribers && plan && typeof raw === "string") authoredSources.set(plan, hash(raw));
}
type ModificationSource = { trigger: string; herbName: string; dose: string; reason: string; symptomPathogenesis?: string };
export function modificationAdoptions(plan: object, part: "authored_modifications" | "topup_modifications" = "authored_modifications") {
  const digest = authoredSources.get(plan);
  if (!digest || !decisions.hasSubscribers) return undefined;
  const sources = new WeakMap<object, string>();
  return {
    bind(compiled: object, row: ModificationSource) {
      sources.set(compiled, hash(JSON.stringify([row.trigger, row.herbName, row.dose, row.reason, row.symptomPathogenesis ?? ""])));
    },
    record(retained: readonly object[]) {
      const fields = retained.map(row => sources.get(row)).filter(Boolean);
      if (fields.length) decisions.publish({ part, digest, fields });
    },
  };
}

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
