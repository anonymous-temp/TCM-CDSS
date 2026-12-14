import "server-only";
import { createHash } from "node:crypto";
import { channel } from "node:diagnostics_channel";
import type { M04PrecautionDrop } from "./model-response-format";

// 只在离线核验进程订阅。记录取舍的摘要，正文与病历不进入日志、响应或持久层。
const decisions = channel("cdss.audit.model-adoption");
const followupSources = new WeakMap<object, string>();
const hash = (text: string) => createHash("sha256").update(text).digest("hex");

// 规划器模型原稿、通过说明书核验的候选与最终采用顺序分开绑定。旧缓存或缺失原稿不能补签。
type WesternSelection = { genericName: string; correspondingProblem: string };
type WesternReceipt = { draft: string; index: number; binding: string };
const plannerDrafts = new WeakMap<WesternSelection, { draft: string; index: number }>();
const verifiedWestern = new WeakMap<object, WesternReceipt>();

export function rememberPlannerDraft(raw: string, choices: readonly WesternSelection[]) {
  if (!decisions.hasSubscribers || !raw) return;
  const draft = hash(raw);
  choices.forEach((choice, index) => plannerDrafts.set(choice, { draft, index }));
}

export function bindVerifiedWestern(
  choice: WesternSelection,
  index: number,
  row: { type: string; name: string; evidenceId: string; evidenceFingerprint: string; correspondingProblem: string },
) {
  if (!decisions.hasSubscribers) return;
  const draft = plannerDrafts.get(choice);
  if (!draft || index !== draft.index || row.type !== "西药" || row.evidenceId !== `EVID-INST-${101 + index}`
    || choice.correspondingProblem !== row.correspondingProblem) return;
  const binding = hash(JSON.stringify([draft.draft, index, choice.genericName, choice.correspondingProblem,
    row.type, row.name, row.evidenceId, row.evidenceFingerprint]));
  verifiedWestern.set(row, { ...draft, binding });
}

// fields 只绑定固定安全句。西药问题另有与原稿同一行的回执，不能凭 fields 认定来源。
export function recordMedicinePlan(rows: readonly {
  type: string; name: string; evidenceId: string; evidenceFingerprint: string; relationship: string;
}[]) {
  if (!decisions.hasSubscribers || rows.length === 0) return;
  const fields = rows.map(row => hash(JSON.stringify([row.type, row.name, row.evidenceId, row.evidenceFingerprint, row.relationship])));
  const source = rows.map(row => verifiedWestern.get(row) ?? null);
  decisions.publish({ part: "medicine_plan", digest: hash(JSON.stringify(fields)), fields,
    ...(source.some(Boolean) ? { source } : {}) });
}

// 主稿可能在修复后仍沿用首稿。选择时只持有原始响应摘要，最终正常下发时才发出回执。
// 定向修复的拼接稿另存底稿、修复响应和产物三份摘要。G5 必须从原始响应重新拼出相同字节。
export function prescriptionRepairProof(base: string, patch: string, result: string, doseIndex?: number) {
  if (!decisions.hasSubscribers) return undefined;
  return { base: hash(base), patch: hash(patch), result: hash(result), doseIndex: doseIndex ?? null };
}
type RepairProof = NonNullable<ReturnType<typeof prescriptionRepairProof>>;
type DraftChain = { initial: string; normalized?: string; steps: RepairProof[]; precautionDrops?: M04PrecautionDrop[] };
const draftChains = new WeakMap<() => void, DraftChain>();
// 清洗前的摘要才能与模型回执对应。格式修复后的文本须由核验方用同一份 schema 重放。
export function prescriptionAdoption(raw: string, step?: RepairProof, previous?: () => void, checked = raw,
  precautionDrops?: readonly M04PrecautionDrop[]) {
  if (!decisions.hasSubscribers) return undefined;
  const digest = hash(raw);
  const prior = step && previous ? draftChains.get(previous) : undefined;
  const chain: DraftChain = step
    ? { ...prior, initial: prior?.initial ?? "", steps: [...(prior?.steps ?? []), step] }
    : { initial: digest, ...(checked === raw ? {} : { normalized: hash(checked),
      ...(precautionDrops?.length ? { precautionDrops: precautionDrops.map(({index,reason,digest}) => ({index,reason,digest})) } : {}),
    }), steps: [] };
  const publish = () => decisions.publish({ part: "prescribe", digest, ...(step || chain.normalized ? { source: chain } : {}) });
  draftChains.set(publish, chain);
  return publish;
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

// 只在确定性过滤产生的新对象上继承这份原稿的摘要。未登记的副本保持缺证。
// 回执只表明选用了哪一稿，逐句改动仍由 G5 另行核对。
export function retainFollowupSource(original: object, filtered: object) {
  if (!decisions.hasSubscribers || original === filtered || followupSources.has(filtered)) return;
  const source = followupSources.get(original);
  if (source) followupSources.set(filtered, source);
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
