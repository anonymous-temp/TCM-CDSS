/**
 * 辨证两半开跑前的知识检索：哪些调用可以不发、哪些可以同乘一次（2026-12-13 重做 G7）。
 *
 * 现状（v1，也是 v2 的缺省发法）：未选流派的病例两半开跑前最多七次模型调用——方名召回改写 1、否定增补 0–2、
 * 教材选病 1、经方方证 1–2（首问 + 证据对核对）、证候重排 0–1。各自按实际请求内容缓存：M02 预取过、病历没变时辨证零调用；
 * 病历变了（医生答了追问）或没有预取（直调辨证、冷测）时照发。要让整链调用数真的下降，只有两条路，这里各管一条：
 *
 *  · trim（v2 缺省开，CDSS_V2_M03_RETRIEVAL_TRIM=off 关）—— 只去掉「结果已定、发了也不会被读」的工作，交付内容可证明不变：
 *      ① 经方方证的证据对核对只会减少证据（判否的丢、判近似的更严）。首问给出的全部证据无论保留哪一部分都凑不够任何一个
 *         方证时，结论已定为空，不再发核对（someSubsetSatisfies 逐个子集枚举，不假设判据单调）；
 *      ② v2 瘦提示开着时，v1 那份整卷提示词建出来没有读者（随后被 v2 提示词整体替换），不再建。
 *    省多少取决于病例：①只在首问凑出的证据不够数时省一次调用，②省的是进程内计算。本机不调模型、不跑路由，没有量；
 *    遥测 jingfang_evidence_check_skipped 记每次跳过（只有条数），量之前不要写降幅。
 *
 *  · merge（试验，缺省关，CDSS_V2_M03_RETRIEVAL_MERGE=on 才开；不得缺省开）—— 教材选病与经方方证首问是同一个模型、
 *    同一份病历正文（主诉、现病史、经带胎产；各自另带体格检查或舌脉）上互不依赖的两次闭集选择，合成一次调用作答（两次变一次）。
 *    不变的：两项各自的规则正文逐字并入；各自的输入与单独发时相同；模型的每项回答交回该项原来的解析器，闭集、逐字引文、
 *    否认、证据对核对（经方第二次调用）照旧在服务端逐条做；适用条件与单独发时同一组判据（只有一项适用时照旧单独发）。
 *    变的：① 两项的规则在同一份提示词里，模型做其中一项时看得到另一项的清单；② 两项同乘一次调用，这次调用超时、报错或
 *    不是 JSON 时两项一起按「没有结果」降级（分开发时各自独立），不另补发；③ 输出逐项写完才结束，教材选病的结果要等经方首问
 *    那一段也写完才回来——选了流派的病例，流派条目的发出随之推后；④ 输入 token 基本不省（两份清单原样并入，只少一份病历正文
 *    与一份固定开销），省的是调用次数；⑤ 病历后来只改了其中一项的输入（追问答了舌脉、事实层新判出红旗使经方不再适用）时，
 *    分开发只重发变了的那一项，合并发要整份重发或另发单项。
 *    未核验：合并后两项各自的结论与分开发时是否一致，只能用真实模型同批病例两种发法离线对照；量出来不一致就不要开。
 *    两种发法的结果互不回放：合并调用另用缓存空间，经方在合并发法下另用一组缓存键。
 *
 * 两项合并时方名召回改写不并入：它的输入带追问问答，医生答了追问就变；并进来以后答题路径要把两份大清单（经方清单约 8 千字符）整份重发，
 * 分开发时只重发它自己那几百字。
 * 否定增补不并入：它的结论缓存在自己的模块里，开方阶段按同一份病历直接读；并走以后开方要重发。证候重排等否定增补的结果，也不并。
 * joint 单独试验仅在辨证输入齐全之后发一次检索，停掉会因回答改变而白跑的目录预取。保留独立的否定增补和经方证据复核。
 * 只在 CDSS_PIPELINE=v2 时生效；v1 两项一律为 false。纯函数，不读服务端模块。
 */
import { pipelineMode } from "./pipeline-policy";

export type M03RetrievalPolicy = Readonly<{ trim: boolean; merge: boolean; joint?: true }>;

const switchValue = (value: string | undefined): string => (value || "").trim().toLowerCase();

export function m03RetrievalPolicy(env: Readonly<Record<string, string | undefined>> = process.env): M03RetrievalPolicy {
  if (pipelineMode(env) !== "v2") return { trim: false, merge: false };
  return {
    trim: !["off", "false", "0"].includes(switchValue(env.CDSS_V2_M03_RETRIEVAL_TRIM)),
    ...(switchValue(env.CDSS_V2_M03_RETRIEVAL_MERGE) === "joint" ? { joint: true as const } : {}),
    // 试验项只认明确的开启值；空、拼错、其他值一律不开。
    merge: ["on", "true", "1"].includes(switchValue(env.CDSS_V2_M03_RETRIEVAL_MERGE)),
  };
}

/** 超过这个条数不枚举，直接答「可能成立」（保守方向：照常发核对）。经方首问每个方证至多 8 条证据。 */
export const MAX_ENUMERATED_ITEMS = 12;

/**
 * items 保留其中任意一部分（先后不变，可以一条不留），有没有一种保留法让 satisfies 成立。
 * 逐个子集枚举，不假设 satisfies 单调：经方的条文互证在两条条文并列时取先出现的那条，多一条证据反而可能判不够。
 */
export function someSubsetSatisfies<T>(items: readonly T[], satisfies: (subset: T[]) => boolean): boolean {
  if (items.length > MAX_ENUMERATED_ITEMS) return true;
  for (let mask = (1 << items.length) - 1; mask >= 0; mask -= 1) {
    if (satisfies(items.filter((_, index) => (mask & (1 << index)) !== 0))) return true;
  }
  return false;
}

/** 合并调用里的一项。key 既是任务名也是输出键。 */
export type MergedRetrievalPart = Readonly<{
  key: string;
  /** 这一项单独发时的系统提示词，逐字并入。 */
  rules: string;
  /** 这一项单独发时的用户消息。 */
  input: string;
  /** 这一项的结果在合并输出里写成什么（一句）。 */
  output: string;
  /** 这一项单独发时的输出上限。 */
  maxTokens: number;
}>;

export type MergedRetrievalMessages = [{ role: "system"; content: string }, { role: "user"; content: string }];

function parseJsonObject(text: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : undefined;
  } catch {
    return undefined;
  }
}

/** 至少两项才合并；键不得重复。调用方保证，这里再拦一次（写错时抛错，不静默发出半份提示词）。 */
export function buildMergedRetrievalMessages(parts: readonly MergedRetrievalPart[]): MergedRetrievalMessages {
  const keys = parts.map((part) => part.key);
  if (parts.length < 2 || new Set(keys).size !== keys.length || keys.some((key) => !/^[A-Za-z][A-Za-z0-9]*$/u.test(key))) {
    throw new Error("m03-knowledge-retrieval: merged call needs two or more distinct parts");
  }
  const system = [
    `你在同一次回答里完成下面 ${parts.length} 项互不相干的检索任务（${keys.join("、")}），都不负责诊断、处方或安全判断。`,
    "1. 每一项只按它自己的「规则」处理它自己的「输入」（用户消息里与任务名相同的键下的内容），不看其他任务的规则、输入和结果；一项的结论不得影响另一项。",
    "2. 各项规则里写的“只输出……”说的是该项自己的结果。最终只输出一个 JSON 对象，每项的结果放在与任务名相同的键下，按下面的先后写，键一个都不能少，不要解释。",
    "3. 某一项按其规则没有结果时，在它的键下照该项规则写空结果（空字符串或空数组）。",
    ...parts.flatMap((part) => ["", `【任务 ${part.key}】`, "规则：", part.rules, `本项结果：${part.output}`]),
    "",
    `最终输出形如：{${keys.map((key) => `"${key}":…`).join(",")}}`,
  ].join("\n");
  // 原本就是 JSON 的输入以对象并入（不二次转义）；纯文本输入以字符串并入。
  const user = JSON.stringify(Object.fromEntries(parts.map((part) => [part.key, parseJsonObject(part.input) ?? part.input])));
  return [{ role: "system", content: system }, { role: "user", content: user }];
}

export function mergedRetrievalMaxTokens(parts: readonly MergedRetrievalPart[]): number {
  return parts.reduce((total, part) => total + part.maxTokens, 60);
}

/**
 * 合并回答按键拆开。answered：模型确实给出了一个 JSON 对象（可入缓存）；不是 JSON 对象时各项都算没有结果。
 * 只取本次问了的键，其余键丢弃。
 */
export function splitMergedRetrievalAnswer(content: unknown, keys: readonly string[]): { answered: boolean; parts: Record<string, unknown> } {
  const parsed = typeof content === "string" && content.trim() ? parseJsonObject(content) : undefined;
  if (!parsed) return { answered: false, parts: {} };
  return { answered: true, parts: Object.fromEntries(keys.filter((key) => Object.hasOwn(parsed, key)).map((key) => [key, parsed[key]])) };
}

/**
 * 合并回答里的一项 → 该项单独发时模型输出的文本，交回原解析器。
 * wrapperKey 省略：该项单独发时输出纯文本，这里只认字符串。
 * wrapperKey 给出：该项单独发时输出 {"<wrapperKey>":[…]}；合并回答里写成数组或写成同样的对象都认，其余形状算没有结果。
 */
export function mergedPartAsSeparateAnswer(value: unknown, wrapperKey?: string): string | undefined {
  if (!wrapperKey) return typeof value === "string" ? value : undefined;
  if (Array.isArray(value)) return JSON.stringify({ [wrapperKey]: value });
  if (value && typeof value === "object" && Array.isArray((value as Record<string, unknown>)[wrapperKey])) return JSON.stringify(value);
  return undefined;
}
