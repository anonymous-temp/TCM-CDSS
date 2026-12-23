/**
 * 第二稿的提示词（第一一四轮，2026-12-22）：和第一稿是同一份提示词，只让模型在 JSON 最前面先写几行「想法」。
 *
 * 关掉思考以后，字段的先后就是模型想的先后。让它先理清「主诉每个症状归谁管、病历里有没有分寒热虚实的表现」再写结论，写法和第一稿不一样，
 * 正好拿来两稿选一（draft-pair.server.ts、draft-pair-selection.server.ts）。这几行不在 Schema 里，结构校验时自动去掉，不交付。
 *
 * 插入点对不上（提示词改了写法）就返回 undefined，只写第一稿。
 *
 * 实测（正式机真实病历，关思考）：
 *  · 辨证 163 份：同一提示词、温度 0 再抽一次，证名 39 份不同、病名 14 份不同；先写要点的那一稿和原稿不同的 64 份里，硬伤 2 份对 8 份；
 *  · 开方 80 份（没有锁定成方的）：先排方的那一稿和原稿总体打平（57:46，平 57），硬伤 19 份对 23 份。
 */
const occursOnce = (text: string, part: string) => text.indexOf(part) >= 0 && text.indexOf(part) === text.lastIndexOf(part);

const TCM_FIELDS = "按此顺序写：pathogenesis、overview、therapy、lineageAdaptation（先写病位、病性与病机链，再据此写病名与证名）。";
const TCM_FIELDS_NOTES_FIRST = "按此顺序写：caseNotes、pathogenesis、overview、therapy、lineageAdaptation（先理清本例，再写病位、病性与病机链，再据此写病名与证名）。" +
  "caseNotes 不在上面的 Schema 里，是本次唯一允许多写的键，只供你理清思路、不交付，全部用短语、合计不超过 120 字，形如 " +
  '{"chief":"主诉里每个症状各由哪个病名、哪条病机解释，一个都不漏","coldHeat":"病历里能分寒热的表现，没有就写 无","deficiencyExcess":"病历里能分虚实的表现，没有就写 无","notChosen":"最像而不选的一个病名或证型，差在哪一项"}。' +
  "后面的病名、证名、病机与 caseNotes 要一致；caseNotes 里写「无」的，证名不得写成有。";

/** 辨证中医半的第二稿。 */
export function notesFirstTcmHalfPrompt(prompt: string): string | undefined {
  return occursOnce(prompt, TCM_FIELDS) ? prompt.replace(TCM_FIELDS, () => TCM_FIELDS_NOTES_FIRST) : undefined;
}

/** 所选流派的条目里有服务端核对过「本例相符」的方证（lineage-entry-prompt relationLabel）。 */
const LINEAGE_DIRECT_ENTRY = /（本例相符(?:；本派方)?）/u;
const LINEAGE_DIRECT_NOTE = "会诊医师没有看过上面【所选流派的原著依据】：其中标着「本例相符」、又与本例主证一致的方证，用药方向仍按条目写该方。";
/** 辨证中医半照会诊意见写的第二稿（consult-opinion.server.ts）：原提示词一字不动，意见附在最后（前面整段照样命中上游的前缀缓存）。 */
export function consultTcmHalfPrompt(prompt: string, opinion: string): string {
  return `${prompt}\n\n【另一位主任医师的会诊意见】\n${opinion}\n（这是独立看过同一份病历后的意见。逐条和病历核对：有病历依据的采用；与病历不符、或与上面规则冲突的不采用。${LINEAGE_DIRECT_ENTRY.test(prompt) ? LINEAGE_DIRECT_NOTE : ""}不要在输出里提到会诊。）`;
}

const NO_LOCK_SECTION = "【没有锁定成方时怎样组方";
const PROPOSAL_HEAD = '{\n  "candidate": {';
const PROPOSAL_HEAD_PLAN_FIRST = '{\n  "compositionPlan": {"manage":[{"finding":"病历已记录的表现（主诉主症放第一）","herbs":["管它的药"],"why":"为何对证（不超过12字）"}],"sameClass":"同类药计数，如 理气2、祛湿1","unused":"想过又不用的药及原因（可为空）"},\n  "candidate": {';
const LAST_RULE = "但不得改变寒热补泻的方向。";
const PLAN_RULE = "五、先想后写：JSON 的第一个字段 compositionPlan 先列清楚要管哪几个已记录的表现（主诉主症放第一，最多 6 条，每条一两味药）、同类药各几味、想过又不用的药；再照它写 candidate.herbs，两处药味必须一致。compositionPlan 只写短语，只供你自己排方，服务端不交付。";

/** 开方的第二稿：只用在没有锁定成方的病例（约三分之一），锁定方的两稿几乎一样，多写没有意义。 */
export function planFirstPrescribePrompt(prompt: string): string | undefined {
  if (!prompt.includes(NO_LOCK_SECTION) || !occursOnce(prompt, PROPOSAL_HEAD) || !occursOnce(prompt, LAST_RULE)) return undefined;
  return prompt.replace(PROPOSAL_HEAD, () => PROPOSAL_HEAD_PLAN_FIRST).replace(LAST_RULE, () => `${LAST_RULE}\n${PLAN_RULE}`);
}

/** CDSS_DRAFT_PAIR=on|off|diagnose|prescribe；缺省生产两处都开，本机与测试都关（测试按请求次数打桩）。 */
export function draftPairEnabled(stage: "diagnose" | "prescribe"): boolean {
  const flag = process.env.CDSS_DRAFT_PAIR?.trim().toLowerCase();
  if (!flag) return process.env.NODE_ENV === "production";
  return flag === "on" || flag === "true" || flag === stage;
}
