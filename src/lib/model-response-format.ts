import { createHash } from "node:crypto";
import { pipelineMode } from "./pipeline-mode";
import { rewriteAllowed } from "./pipeline-policy";
import { M04_NON_PHARMA_FIELDS, resolveM04ArrayPlacement } from "./m04-proposal-placement";
import { M03_TCM_CONCLUSION_PROVIDER_SCHEMA } from "./m03-tcm-conclusion";
import { M03_TCM_NARRATIVE_PROVIDER_SCHEMA } from "./m03-tcm-narrative";
import { z } from "zod";
import { ReasoningV2Schema } from "./diagnosis-types";
import { M04_PRECAUTION_LIMIT, M04ProposalSchema, m04PrecautionSafetyIssue, normalizeTextbookEntryId } from "./m04-proposal-compiler";
import { sanitizeAndParseModelJson } from "./model-json-sanitize";
import { textModelCapabilities } from "./text-model-capabilities";
import { withM03V2ClosedSchema } from "./m03-v2-schema";
import { m03V2Enabled } from "./m03-v2-policy";
import { compactM03PromptSchema, M03_SCHEMA_READING } from "./m03-prompt-schema";

export type StructuredOutputTask =
  | "m03_tcm_conclusion"
  | "m03_tcm_narrative"
  | "m03_full"
  | "m03_western"
  | "m03_tcm"
  | "m04_proposal"
  /** M04 定向修复：只重写 candidate，其余字段由服务端从上一版提案逐字拼回（2026-09-20）。 */
  | "m04_candidate_patch";

type JsonSchema = Record<string, unknown>;

function nullableSchema(schema: unknown): unknown {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) {
    return { anyOf: [schema, { type: "null" }] };
  }
  const objectSchema = schema as JsonSchema;
  const nullableEnum = Array.isArray(objectSchema.enum) && !objectSchema.enum.includes(null)
    ? { enum: [...objectSchema.enum, null] }
    : {};
  if (typeof objectSchema.type === "string") {
    return { ...objectSchema, ...nullableEnum, type: [objectSchema.type, "null"] };
  }
  if (Array.isArray(objectSchema.type)) {
    return objectSchema.type.includes("null")
      ? objectSchema
      : { ...objectSchema, ...nullableEnum, type: [...objectSchema.type, "null"] };
  }
  return { anyOf: [objectSchema, { type: "null" }] };
}

/**
 * Qwen strict mode follows the provider's constrained-decoding subset: every
 * object must reject unknown keys and list every property in `required`.
 * Optional application fields stay optional semantically by accepting null;
 * the existing Zod `.catch`/normalization layer then converts those nulls back
 * to their established defaults.
 */
function emptyProviderSchemaFor(propertyName: string | undefined): JsonSchema {
  if (propertyName === "structureRole") {
    return {
      type: ["string", "null"],
      enum: ["middle_jiao_support", "harmonize", "guide", "temper", null],
    };
  }
  if (["decoctionRequirement", "specification", "singleDose", "frequency", "route", "administrationTiming", "course"].includes(propertyName || "")) {
    return { type: ["string", "null"], maxLength: 300 };
  }
  if (propertyName === "targetPathogenesis") {
    return { type: ["string", "null"], maxLength: 600 };
  }
  if (propertyName === "riskNote") {
    return { type: ["string", "null"], maxLength: 1_200 };
  }
  throw new Error(`Unsupported empty JSON schema${propertyName ? ` for ${propertyName}` : ""}`);
}

function strictProviderSchema(value: unknown, propertyName?: string): unknown {
  if (Array.isArray(value)) return value.map((item) => strictProviderSchema(item, propertyName));
  if (!value || typeof value !== "object") return value;

  const source = value as JsonSchema;
  if (Object.keys(source).length === 0) return emptyProviderSchemaFor(propertyName);
  const normalized = Object.fromEntries(
    Object.entries(source).map(([key, child]) => [key, strictProviderSchema(child, key)]),
  ) as JsonSchema;
  if (Array.isArray(normalized.type) && normalized.type.includes("null") &&
      Array.isArray(normalized.enum) && !normalized.enum.includes(null)) {
    normalized.enum = [...normalized.enum, null];
  }
  const rawProperties = source.properties;
  if (!rawProperties || typeof rawProperties !== "object" || Array.isArray(rawProperties)) {
    return normalized;
  }

  const requiredBeforeStrict = new Set(
    Array.isArray(source.required)
      ? source.required.filter((key): key is string => typeof key === "string")
      : [],
  );
  const properties = Object.fromEntries(
    Object.entries(rawProperties as Record<string, unknown>).map(([key, child]) => {
      const strictChild = strictProviderSchema(child, key);
      return [key, requiredBeforeStrict.has(key) ? strictChild : nullableSchema(strictChild)];
    }),
  );
  return {
    ...normalized,
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
}

export function supportsStrictJsonSchema(model: string): boolean {
  return textModelCapabilities(model).strictJsonSchema;
}

let reasoningSchema: JsonSchema | undefined;
let proposalSchema: JsonSchema | undefined;

function fullReasoningSchema(): JsonSchema {
  reasoningSchema ||= z.toJSONSchema(ReasoningV2Schema, {
    unrepresentable: "any",
    reused: "ref",
  }) as JsonSchema;
  return reasoningSchema;
}

function m04ProposalJsonSchema(): JsonSchema {
  proposalSchema ||= z.toJSONSchema(M04ProposalSchema, {
    unrepresentable: "any",
    reused: "ref",
  }) as JsonSchema;
  return proposalSchema;
}

function reasoningHalfSchema(keys: readonly string[]): JsonSchema {
  const full = fullReasoningSchema();
  const properties = full.properties && typeof full.properties === "object"
    ? full.properties as Record<string, unknown>
    : {};
  const selected = Object.fromEntries(keys.flatMap((key) => key in properties ? [[key, properties[key]]] : []));
  const required = Array.isArray(full.required)
    ? full.required.filter((key): key is string => typeof key === "string" && key in selected)
    : [];
  return {
    ...(typeof full.$schema === "string" ? { $schema: full.$schema } : {}),
    ...(full.$defs ? { $defs: full.$defs } : {}),
    type: "object",
    properties: selected,
    required,
    additionalProperties: false,
  };
}

/**
 * C+ready M03 generation must return at least one clinical chain node. Keep this constraint on the
 * provider response schema rather than the shared Zod model: deterministic limited fallbacks
 * intentionally carry an empty chain, while model-generated full/TMC halves never may.
 */
function requireGeneratedM03Chain(schema: JsonSchema): JsonSchema {
  const properties = schema.properties && typeof schema.properties === "object" && !Array.isArray(schema.properties)
    ? schema.properties as Record<string, unknown>
    : undefined;
  const pathogenesis = properties?.pathogenesis && typeof properties.pathogenesis === "object" && !Array.isArray(properties.pathogenesis)
    ? properties.pathogenesis as JsonSchema
    : undefined;
  const pathogenesisProperties = pathogenesis?.properties && typeof pathogenesis.properties === "object" && !Array.isArray(pathogenesis.properties)
    ? pathogenesis.properties as Record<string, unknown>
    : undefined;
  const chain = pathogenesisProperties?.chain && typeof pathogenesisProperties.chain === "object" && !Array.isArray(pathogenesisProperties.chain)
    ? pathogenesisProperties.chain as JsonSchema
    : undefined;
  if (!properties || !pathogenesis || !pathogenesisProperties || !chain) return schema;
  const chainWithoutDefault = { ...chain };
  const pathogenesisWithoutDefault = { ...pathogenesis };
  delete chainWithoutDefault.default;
  delete pathogenesisWithoutDefault.default;
  return {
    ...schema,
    properties: {
      ...properties,
      pathogenesis: {
        ...pathogenesisWithoutDefault,
        properties: {
          ...pathogenesisProperties,
          chain: { ...chainWithoutDefault, minItems: 1 },
        },
      },
    },
  };
}

/**
 * 生成侧「必须有内容」约束（2026-09-19，换回 Qwen strict 的前置条件）。
 *
 * 约束解码对「可空 + 缺省 []」与「必填但允许空数组」的数组一律走最短路径。同一请求体配对重放
 * （3 例 × 2 次，qwen3.8-flash strict）：中医半主证候依据 1/6 有内容、病名鉴别与证候鉴别各 1/6、
 * 病位与病性 2/6、子治法 2/6、待核实信息 0/6——同时把证候/病位/病性的 resolution 写成
 * resolved，即「零依据的已明确」。同一请求体 DeepSeek 全部 6/6。只改成必填不可空仍 0/6，
 * 加 minItems:1 才 6/6。
 *
 * 与 requireGeneratedM03Chain 同一分工：只收紧下发给模型的那份 schema，共享 zod 契约一个字不动
 * ——确定性兜底合法地带空数组。有意不在此列的：recommendedFormulaNames（提示词明定检索短名单
 * 无匹配时为 []）、secondarySyndromes / rootDeficiency / branchExcess / symptomClusters（临床上
 * 可以没有，提示词写 0–6 组）、各 References（只许抄检索结果，强制非空会逼出编造引用）。
 */
const M03_GENERATED_NON_EMPTY_ARRAYS: readonly (readonly string[])[] = [
  ["overview", "primarySyndromeBasis"],
  ["overview", "tcmDiseaseDifferentials"],
  ["overview", "tcmDifferentials"],
  ["pathogenesis", "locationDifferentiation", "items"],
  ["pathogenesis", "locationDifferentiation", "details"],
  ["pathogenesis", "natureDifferentiation", "items"],
  ["pathogenesis", "uncertainties"],
  // therapy.subTherapies 自 2026-10-12 起不再由模型生成（见 M03_SERVER_DERIVED_FIELDS）。
];

function requireGeneratedM03Content(schema: JsonSchema): JsonSchema {
  // reasoningHalfSchema 与缓存的完整 schema 共享嵌套节点，先克隆，免得改到缓存。
  const clone = structuredClone(schema);
  for (const path of M03_GENERATED_NON_EMPTY_ARRAYS) {
    let parent: JsonSchema | undefined = clone;
    for (const key of path.slice(0, -1)) parent = schemaProperties(parent)?.[key];
    const leafKey = path[path.length - 1];
    const leaf = schemaProperties(parent)?.[leafKey];
    if (!parent || !leaf || leaf.type !== "array") continue;
    delete leaf.default;
    leaf.minItems = Math.max(1, typeof leaf.minItems === "number" ? leaf.minItems : 0);
    // 不在 required 里的属性会被 strictProviderSchema 改成可空，模型就能用 null 绕过 minItems。
    const required = Array.isArray(parent.required) ? parent.required as unknown[] : [];
    if (!required.includes(leafKey)) parent.required = [...required, leafKey];
  }
  return clone;
}

/**
 * 生成侧合同裁剪（P2）。
 *
 * 校验用的 `ReasoningV2Schema` **一个字段都不动**——签名载荷、HIS 出口、页面投影、M04 输入
 * 的形状全部保持逐字不变。这里只裁「下发给模型的那份 schema」：把服务端本来就要覆盖或
 * 补齐的字段从生成契约里去掉，模型少写这些 token，解码时间跟着变短。
 * 服务端在校验与签名之前用 `applyServerOwnedM03Fields` 确定性补齐它们。
 *
 * 裁掉的字段与理由（逐字段复证过消费方，见该模块顶部注释）：
 *  · schemaVersion / stage / formula / nonPharma —— 服务端常量，合并层本就强制写死；
 *  · pathogenesis.summary —— 被 normalizeM03PathogenesisSummaryProjection 无条件投影覆盖；
 *  · 各处 evidence —— 模板预填 model_inference，而呈现层第一个排除的就是它
 *    （归档 2280 条里 2177 条是这个值，「指南/文献依据」一栏自诞生起产出 0 条）。
 *
 * $def 按**形状**识别，不按 `__schemaN` 这种自动生成的名字——名字会随 zod 契约任何改动漂移，
 * 按名字写死等于埋一颗静默失效的雷。
 */
const M03_SERVER_OWNED_TOP_LEVEL = ["schemaVersion", "stage", "formula", "nonPharma"] as const;

function schemaProperties(node: unknown): Record<string, JsonSchema> | undefined {
  const record = node && typeof node === "object" ? node as JsonSchema : undefined;
  return record?.properties && typeof record.properties === "object"
    ? record.properties as Record<string, JsonSchema>
    : undefined;
}

/** 从 properties 与 required 中同时删除；strictProviderSchema 要求两者一致。 */
function removeSchemaProperty(node: unknown, key: string): void {
  const record = node && typeof node === "object" ? node as JsonSchema & { required?: unknown } : undefined;
  const properties = schemaProperties(record);
  if (!record || !properties || !(key in properties)) return;
  delete properties[key];
  if (Array.isArray(record.required)) {
    record.required = (record.required as unknown[]).filter((entry) => entry !== key);
  }
}

function hasAllProperties(node: unknown, keys: readonly string[]): boolean {
  const properties = schemaProperties(node);
  return Boolean(properties) && keys.every((key) => key in properties!);
}

/** 从 required 中移除：strictProviderSchema 会把它们投影成「必填 + 可空」，非严格校验时可以省略。 */
function makeSchemaPropertiesOptional(node: unknown, keys: readonly string[]): void {
  const record = node && typeof node === "object" ? node as JsonSchema & { required?: unknown } : undefined;
  if (!record || !Array.isArray(record.required)) return;
  record.required = (record.required as unknown[]).filter((entry) => !keys.includes(entry as string));
}

/**
 * M04 中成药/西药行里由服务端按 evidenceId 从同一说明书条目补齐的字段（2026-10-12 输出瘦身）。
 * 模型只写选哪条（evidenceId）、类别、对应本例什么问题、定位；其余逐字抄说明书的字段
 * 原先占 M04 写出量的 29%，而规划器选中的行本来就会被服务端整行覆盖。
 * 补齐在 m04-proposal-compiler 的 normalizeM04ProposalInput（instruction-record-pool）。
 */
export const M04_MEDICINE_ROW_SERVER_FILLED_FIELDS = [
  "name", "specification", "singleDose", "frequency", "route", "administrationTiming",
  "usageBoundary", "course", "evidenceFingerprint", "evidenceSource", "relationship", "riskNote",
] as const;

/**
 * Only the provider projection is reduced; M04ProposalSchema remains the full legacy parser.
 * normalizeM04ProposalInput owns the version, modification accounting and acupointCare=null.
 * Required doseCount/dosesPerDay determine course; compilation owns therapyMatch via the M03 lock.
 * Keep isToxic: the compiler preserves a model's conservative true flag in addition to KB flags.
 * Keep individualized prose (including method/followUpNode), which the compiler can preserve.
 *
 * 2026-10-12：药味的 targetKind（由 targetRef 推出）、processing/structureRole/decoctionRequirement
 * （无值时省略）与中成药行的说明书字段改为可省略；服务端在编译前补齐。属性本身保留，模型照写也合规。
 */
function stripServerOwnedM04Fields(schema: JsonSchema): JsonSchema {
  const clone = structuredClone(schema);
  const definitions = (clone.$defs || {}) as Record<string, JsonSchema>;
  const resolve = (node: JsonSchema | undefined): JsonSchema | undefined => {
    if (typeof node?.$ref !== "string") return node;
    const name = node.$ref.startsWith("#/$defs/") ? node.$ref.slice("#/$defs/".length) : "";
    return definitions[name];
  };
  for (const key of ["schemaVersion", "modificationReview"]) removeSchemaProperty(clone, key);
  const properties = schemaProperties(clone);
  const candidate = resolve(properties?.candidate);
  removeSchemaProperty(candidate, "therapyMatch");
  removeSchemaProperty(resolve(schemaProperties(candidate)?.decoction), "course");
  removeSchemaProperty(resolve(properties?.nonPharma), "acupointCare");
  // 数组节点本身也可能是 $ref（带 default 的数组会被 zod 提成定义），先解析数组再解析 items。
  const itemsOf = (node: JsonSchema | undefined) => resolve(resolve(node)?.items as JsonSchema | undefined);
  makeSchemaPropertiesOptional(itemsOf(schemaProperties(candidate)?.herbs), ["targetKind", "processing", "structureRole", "isToxic", "decoctionRequirement"]);
  makeSchemaPropertiesOptional(itemsOf(properties?.patentAndWestern), M04_MEDICINE_ROW_SERVER_FILLED_FIELDS);
  return clone;
}

/**
 * M03 里由服务端推出或覆盖、不再让模型写的字段（2026-10-12 输出瘦身，逐字段核过去向）：
 *  · recommendedFormulaNames / formulaSelectionMode —— withDeterministicFormulaReferences 从
 *    recommendedFormulaDirection 重新识别，模型写的值一律作废；
 *  · deferredFormulaSelection —— 服务端锁定检索的留痕。模型写了它，系统锁定那一步会以为已处置而跳过，
 *    所以既不下发、也不容忍（见 SERVER_OWNED_FIELD_NAMES 注释与 m03-parallel-merge）；
 *  · tcmDiseaseReferences / tcmSyndromeReferences / coding / 鉴别项 guidelineReferences ——
 *    服务端按检索记录与 ICD-10 目录无条件重写；
 *  · overallTherapy —— 与 therapy.overallMethod 同义，服务端复制；
 *  · chain[].nodeId —— grounding 重排为 P1..Pn；pathogenesisType / biaoBen / caseRelationship ——
 *    无确定性消费方（页面小标签与「病机联系」随之取消）；
 *  · 病位/病性 resolutionReason —— 服务端按依据条数写定；
 *  · therapy.subTherapies —— 服务端按病机链逐节点投影（applyM03AdvisoryQualityBoundaries）；
 *  · lineageAdaptation.alternativeDirection —— 只在「不适用」时展示，而服务端从不判不适用；
 *  · 指南引用的 citation / url —— 服务端按 evidenceId 反查真条目重写，模型只写 evidenceId + appliesTo。
 */
const M03_OVERVIEW_SERVER_DERIVED = [
  "recommendedFormulaNames", "formulaSelectionMode", "deferredFormulaSelection",
  "tcmDiseaseReferences", "tcmSyndromeReferences", "overallTherapy",
] as const;

function stripServerOwnedM03Fields(schema: JsonSchema): JsonSchema {
  const clone = structuredClone(schema);
  for (const key of M03_SERVER_OWNED_TOP_LEVEL) removeSchemaProperty(clone, key);
  const properties = schemaProperties(clone) || {};
  removeSchemaProperty(properties.overview, "evidence");
  removeSchemaProperty(schemaProperties(properties.westernDiagnosis)?.primary, "evidence");
  const pathogenesis = properties.pathogenesis;
  removeSchemaProperty(pathogenesis, "summary");
  const pathogenesisProperties = schemaProperties(pathogenesis) || {};
  removeSchemaProperty(pathogenesisProperties.locationDifferentiation, "evidence");
  removeSchemaProperty(pathogenesisProperties.natureDifferentiation, "evidence");
  // lineageAdaptation 是 anyOf:[object, null]；对象分支里那几个常量子字段同样由服务端写定。
  // 不裁的话严格 schema 会把它们标成 required，与提示词里「不要输出」直接冲突，
  // 解码器会拒掉整份输出。
  const lineageVariants = Array.isArray((properties.lineageAdaptation as { anyOf?: unknown })?.anyOf)
    ? ((properties.lineageAdaptation as { anyOf: JsonSchema[] }).anyOf)
    : [];
  for (const variant of lineageVariants) {
    // applicable 不在其中（2026-10-13）：流派与本例是否相符是临床判断，此前由服务端恒写 "applicable"，
    // 页面于是出现「本例适用性：适用」配「温病思路与本例方证不符」这样自相矛盾的一栏（实测 20 例里 13 例）。
    for (const key of ["schemaVersion", "lineageCode", "label", "unaffectedBySafety", "safetyDeference"]) {
      removeSchemaProperty(variant, key);
    }
    // 可缺省：非严格首轮漏写这一个枚举时由服务端落到 partial，不为它触发一次整份严格重生成。
    makeSchemaPropertiesOptional(variant, ["applicable"]);
  }
  // 病机节点与子治法各自只有一个引用方（已核），因此在克隆里删属性不会波及别处。
  for (const definition of Object.values((clone.$defs || {}) as Record<string, JsonSchema>)) {
    if (hasAllProperties(definition, ["nodeId", "patientFact", "syndromeEvidence", "therapyDirection"])
      || hasAllProperties(definition, ["therapy", "targetPathogenesis", "priority"])) {
      removeSchemaProperty(definition, "evidence");
    }
    if (hasAllProperties(definition, ["patientFact", "syndromeEvidence", "therapyDirection"])) {
      for (const key of ["nodeId", "pathogenesisType", "biaoBen"]) removeSchemaProperty(definition, key);
    }
    // 西医鉴别项（name/reason/distinguishingPoints/nextCheck）的引用由服务端逐项重写。
    if (hasAllProperties(definition, ["name", "reason", "distinguishingPoints", "nextCheck"])) {
      removeSchemaProperty(definition, "guidelineReferences");
    }
    // 西医主诊断的指南引用：模型只写 evidenceId 与 appliesTo。
    if (hasAllProperties(definition, ["evidenceId", "citation", "appliesTo"])) {
      for (const key of ["citation", "url"]) removeSchemaProperty(definition, key);
    }
  }
  for (const key of M03_OVERVIEW_SERVER_DERIVED) removeSchemaProperty(properties.overview, key);
  const primary = schemaProperties(properties.westernDiagnosis)?.primary;
  removeSchemaProperty(primary, "coding");
  const primaryReferenceItems = (schemaProperties(primary)?.guidelineReferences as JsonSchema | undefined)?.items;
  if (primaryReferenceItems && typeof primaryReferenceItems === "object" && !("$ref" in primaryReferenceItems)) {
    for (const key of ["citation", "url"]) removeSchemaProperty(primaryReferenceItems, key);
  }
  removeSchemaProperty(pathogenesis, "caseRelationship");
  removeSchemaProperty(pathogenesisProperties.locationDifferentiation, "resolutionReason");
  removeSchemaProperty(pathogenesisProperties.natureDifferentiation, "resolutionReason");
  removeSchemaProperty(properties.therapy, "subTherapies");
  for (const variant of lineageVariants) removeSchemaProperty(variant, "alternativeDirection");
  return clone;
}


/**
 * 只保留可达的 `$defs`（P2）。
 *
 * `reasoningHalfSchema` 只裁顶层 properties，`$defs` 原样整份带上：实测 m03_tcm 下发的
 * schema 共 59 个定义、实际可达只有 18 个，41 个死定义占掉约 2 万字符——两个半区各带一份，
 * 每个修复轮再带一份。裁掉它们对解码语义零影响（不可达定义永远不会被引用），
 * 纯粹是体积。
 */
function pruneUnreachableDefs(schema: JsonSchema): JsonSchema {
  const defs = schema.$defs && typeof schema.$defs === "object"
    ? schema.$defs as Record<string, JsonSchema>
    : undefined;
  if (!defs) return schema;
  const reachable = new Set<string>();
  const visit = (node: unknown): void => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const entry of node) visit(entry);
      return;
    }
    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
      // 不从 $defs 容器本身出发，否则每个定义都「可达」，闭包退化成全集。
      if (key === "$defs") continue;
      if (key === "$ref" && typeof value === "string") {
        const name = value.split("/").pop();
        if (name && defs[name] && !reachable.has(name)) {
          reachable.add(name);
          visit(defs[name]);
        }
        continue;
      }
      visit(value);
    }
  };
  visit({ properties: schema.properties, required: schema.required, items: (schema as { items?: unknown }).items });
  if (reachable.size === Object.keys(defs).length) return schema;
  return {
    ...schema,
    $defs: Object.fromEntries(Object.entries(defs).filter(([name]) => reachable.has(name))),
  };
}

function schemaForTask(task: StructuredOutputTask): JsonSchema {
  if (task === "m03_tcm_conclusion") return M03_TCM_CONCLUSION_PROVIDER_SCHEMA;
  if (task === "m03_tcm_narrative") return M03_TCM_NARRATIVE_PROVIDER_SCHEMA;
  if (task === "m03_full") {
    return withM03V2ClosedSchema(task, pruneUnreachableDefs(stripServerOwnedM03Fields(requireGeneratedM03Content(requireGeneratedM03Chain(fullReasoningSchema())))));
  }
  if (task === "m04_proposal") return pruneUnreachableDefs(stripServerOwnedM04Fields(m04ProposalJsonSchema()));
  if (task === "m04_candidate_patch") {
    const full = stripServerOwnedM04Fields(m04ProposalJsonSchema());
    const candidate = schemaProperties(full)?.candidate;
    return pruneUnreachableDefs({ ...full, properties: { candidate }, required: ["candidate"], additionalProperties: false });
  }
  if (task === "m03_western") {
    return pruneUnreachableDefs(stripServerOwnedM03Fields(
      reasoningHalfSchema(["schemaVersion", "stage", "westernDiagnosis", "management"]),
    ));
  }
  // v2 辨证阶段的闭集收紧（m03-v2-schema.ts）；v1 原样返回。
  return withM03V2ClosedSchema(task, pruneUnreachableDefs(stripServerOwnedM03Fields(requireGeneratedM03Content(requireGeneratedM03Chain(reasoningHalfSchema([
    // 先病机（病位、病性逐要素摘依据）后证名：关思考时字段顺序就是模型的推理顺序，先写证名会让后面的病位病性去迁就它
    //（2026-10-20 第十轮联网调研：证素辨证「证候→证素→证名」、TCMEval-SDT「临床信息→病机→证候」；我们的模板正好反过来）。
    "schemaVersion", "stage", "pathogenesis", "overview", "therapy", "formula", "nonPharma", "lineageAdaptation",
  ]))))));
}

/**
 * 任意 zod 契约的严格结构化输出格式（2026-08-25，为 M02 interpret 而设）。
 * interpret 此前用弱一档的 json_object，两轮 model_output_invalid 后整条路由 502——
 * 5 次同一合成回答仅 1 次成功。schema 交给解码器强制后，"字段形状不合契约"这一整类
 * 失败在解码层消失。不支持严格模式的模型自动回落 json_object。
 */
export function responseFormatForZodSchema(model: string, name: string, schema: z.ZodTypeAny): Record<string, unknown> {
  if (!supportsStrictJsonSchema(model)) return { type: "json_object" };
  return {
    type: "json_schema",
    json_schema: { name, strict: true, schema: strictProviderSchema(z.toJSONSchema(schema) as JsonSchema) },
  };
}

export function supportsStrictToolArguments(model: string): boolean {
  return textModelCapabilities(model).strictToolArguments;
}

export function responseFormatForTask(model: string, task: StructuredOutputTask): Record<string, unknown> {
  if (!supportsStrictJsonSchema(model)) return { type: "json_object" };
  return {
    type: "json_schema",
    json_schema: {
      name: task,
      strict: true,
      schema: strictProviderSchema(schemaForTask(task)),
    },
  };
}

/**
 * 非严格供应商（DeepSeek json_object）的同一份结构合同（2026-09-24，提速第三批）。
 *
 * 严格 schema 在百炼上由解码器强制；DeepSeek 只有 json_object，只保证「像 JSON」。9/11–9/19
 * 线上用 DeepSeek 时，西医半把 supportingFactKinds 写成字符串、括号错位，中医半写出枚举外的
 * pathogenesisType——zod 层的 `.catch` 把它们静默换成缺省值，页面上就是少了一块内容，日志里
 * 什么都没有。所以换 DeepSeek 的前提是两件事一起做：
 *  1. 把**下发给严格供应商的那份 schema** 原样写进系统消息（可空字段不列入 required，允许省略，
 *     省掉 DeepSeek 把几十个 null 逐个写出来的 token）。真实提示词配对重放：西医半合规
 *     0/6 → 6/6；
 *  2. 服务端用同一份 schema 逐项校验（下方 providerSchemaViolations）；不合规就交给严格供应商
 *     重生成，而不是让 zod 的缺省值顶替。
 *
 * 两处用的是同一个 providerJsonSchemaForTask，所以「提示里说的」和「校验时查的」不会分叉。
 */
export function providerJsonSchemaForTask(task: StructuredOutputTask): JsonSchema {
  return strictProviderSchema(schemaForTask(task)) as JsonSchema;
}

function schemaAdmitsNull(node: unknown): boolean {
  if (!node || typeof node !== "object") return false;
  const schema = node as JsonSchema;
  if (schema.type === "null") return true;
  if (Array.isArray(schema.type) && schema.type.includes("null")) return true;
  if (Array.isArray(schema.enum) && schema.enum.includes(null)) return true;
  return Array.isArray(schema.anyOf) && schema.anyOf.some(schemaAdmitsNull);
}

/** 严格 schema 把可选字段写成「必填 + 可空」；给非严格供应商看时改回「可省略」。 */
function omittableOptionalProjection(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(omittableOptionalProjection);
  if (!value || typeof value !== "object") return value;
  const source = value as JsonSchema;
  const projected = Object.fromEntries(
    Object.entries(source)
      // default 只是 zod 兜底值的注解，对输出没有约束；写进系统消息反而把服务端占位串
      // （「尚未形成稳定证型」）和已改由服务端推出的键名摆在模型眼前。
      .filter(([key]) => key !== "$schema" && key !== "default")
      .map(([key, child]) => [key, key === "properties" && child && typeof child === "object"
        ? Object.fromEntries(Object.entries(child as JsonSchema).map(([name, node]) => [name, omittableOptionalProjection(node)]))
        : omittableOptionalProjection(child)]),
  ) as JsonSchema;
  const properties = source.properties && typeof source.properties === "object" ? source.properties as JsonSchema : undefined;
  if (properties && Array.isArray(source.required)) {
    projected.required = source.required.filter((key) => typeof key === "string" && !schemaAdmitsNull(properties[key]));
  }
  return projected;
}

/**
 * 哪些阶段给非严格模型附 schema，按实测定（2026-09-24，生产机直连 DeepSeek，同一批真实提示词，
 * 用下方 checkNonStrictStructuredContent 判定）：
 *  · M03 西医半：不附 0/18 合规（supportingFactKinds 写成字符串）→ 附后 18/18；
 *  · M03 中医半：不附 12/18（pathogenesisType 枚举外取值）→ 附后 18/18；
 *  · M04 首轮：不附 14/14 → 附后反而 11/14（括号提前闭合、多出 schema 外的键）。M04 提示词
 *    自带逐字段示例，再叠一份 schema 只会干扰，所以不附；校验与严格兜底照样生效。
 */
const NON_STRICT_SCHEMA_INSTRUCTION_TASKS: ReadonlySet<StructuredOutputTask> = new Set(["m03_full", "m03_western", "m03_tcm", "m03_tcm_conclusion", "m03_tcm_narrative"]);

/**
 * 非严格模型的系统消息附加段；严格模型返回空串（schema 已在 response_format 里，
 * 再写一遍只会多付 token）。内容只随 task 变化，是固定前缀，供应商前缀缓存可以命中。
 */
export function structuredOutputSchemaInstruction(model: string, task: StructuredOutputTask): string {
  if (supportsStrictJsonSchema(model) || !NON_STRICT_SCHEMA_INSTRUCTION_TASKS.has(task)) return "";
  const projected = omittableOptionalProjection(providerJsonSchemaForTask(task));
  const brief = m03V2Enabled("slimPrompt") ? compactM03PromptSchema(projected) : undefined;
  return [
    "【输出 JSON Schema（必须逐项满足）】",
    ...(brief ? [M03_SCHEMA_READING, brief] : [
    "只输出一个满足下列 JSON Schema 的 JSON 对象：required 列出的键一个都不能少；不在 required 里的可选字段没有内容时直接省略该键；",
    "标了 minItems 的数组必须至少给出相应条数的实质内容；enum 字段只能取列出的值之一；不得输出 schema 未定义的键；",
    "数组元素是对象的，必须写成对象（含其 required 键），不能写成字符串。",
    JSON.stringify(projected),
    ]),
    ...(task === "m03_western" || task === "m03_tcm_conclusion" || task === "m03_tcm_narrative" ? [] : [resolutionInstruction(task)]),
  ].join("\n");
}

/**
 * 重申提示词里已有的 resolution 定档规则（diagnosis-prompts 的 M03 合同段）。DeepSeek 在
 * 同一批真实提示词上把证候写成 bounded 16/18（Qwen 18/18 resolved）——临床结论相同，但页面会
 * 给几乎每一例加一行「辨证边界」。在系统消息里重申后 resolved 2/18 → 7/18，结构合规仍 18/18。
 * 只对非严格模型、只对含中医推理的任务附加；不改共享提示词。
 */
function resolutionInstruction(task: StructuredOutputTask): string {
  // 独立判定仍可能恰好同档。不能为了制造差异而把证据充分的一轴写成缺证，反之亦然。
  const independence = (task === "m03_tcm" || task === "m03_full") && pipelineMode() === "v2"
    ? "逐轴判断后可同档" : "不得三个一起填同一个值";
  return `【resolution 定档】证候、病位、病性三轴各自独立定档，${independence}。本轴依据已能从病历逐字摘出、且与舌脉及主要鉴别点相符时填 resolved；bounded 只用于本轴确实缺少会改变结论的关键信息，并在 resolutionReason 写明缺的是什么。`;
}

export type ProviderSchemaViolation = { path: string; keyword: string };

function resolveSchemaRef(root: JsonSchema, node: JsonSchema): JsonSchema {
  if (typeof node.$ref !== "string") return node;
  const name = node.$ref.replace(/^#\/(?:\$defs|definitions)\//, "");
  const defs = (root.$defs || root.definitions || {}) as Record<string, JsonSchema>;
  return defs[name] || {};
}

function jsonTypeMatches(expected: string, value: unknown): boolean {
  if (expected === "null") return value === null;
  if (expected === "array") return Array.isArray(value);
  if (expected === "object") return Boolean(value) && typeof value === "object" && !Array.isArray(value);
  if (expected === "integer") return typeof value === "number" && Number.isInteger(value);
  if (expected === "number") return typeof value === "number" && Number.isFinite(value);
  return typeof value === expected;
}

const compiledSchemaPatterns = new Map<string, RegExp | null>();
function schemaPattern(source: string): RegExp | null {
  if (!compiledSchemaPatterns.has(source)) {
    try {
      compiledSchemaPatterns.set(source, new RegExp(source, "u"));
    } catch {
      compiledSchemaPatterns.set(source, null);
    }
  }
  return compiledSchemaPatterns.get(source) || null;
}

/**
 * 下发 schema 里被裁掉、由服务端确定性覆盖的字段名（stripServerOwnedM03Fields /
 * stripServerOwnedM04Fields）。非严格模型多写了这些键无害——服务端本来就要改写它们，
 * zod 对象也会丢弃未知键——不应为此触发一次严格兜底。其余 schema 外的键照报：
 * 那通常是写错了键名（重放实测 M04 把 decoction 写成 decoctionMethod）。
 */
const SERVER_OWNED_FIELD_NAMES: ReadonlySet<string> = new Set([
  ...M03_SERVER_OWNED_TOP_LEVEL, "evidence", "summary",
  "lineageCode", "label", "unaffectedBySafety", "safetyDeference",
  "modificationReview", "therapyMatch", "course", "acupointCare",
  // M04 相似医案问责说明（2026-09-27，modern-case-exemplars.server）：不进 schema、不进签名载荷，
  // 服务端只读取做遥测；模型写了它不应触发严格兜底。
  "referenceCaseUse",
  // 2026-10-12 输出瘦身：从下发 schema 里拿掉、由服务端推出或覆盖的 M03 字段。模型按旧习惯照写时
  // 不算违规（否则一份写了 3 个节点编号 + 3 个节点类型的中医半就会超过 12 条违规、整份走 24s 的严格兜底），
  // 服务端照常覆盖。**deferredFormulaSelection 故意不在此列**：它是服务端锁定检索的留痕，模型写了
  // 会让锁定那一步以为已处置而跳过——必须当 schema 外键剥掉。
  "recommendedFormulaNames", "formulaSelectionMode", "tcmDiseaseReferences", "tcmSyndromeReferences",
  "overallTherapy", "coding", "citation", "url", "guidelineReferences", "caseRelationship",
  "resolutionReason", "nodeId", "pathogenesisType", "biaoBen", "subTherapies", "alternativeDirection",
]);

function collectSchemaViolations(
  root: JsonSchema,
  rawNode: JsonSchema,
  value: unknown,
  path: string,
  out: ProviderSchemaViolation[],
  limit: number,
  tolerated: ReadonlySet<string> = new Set(),
): void {
  if (out.length >= limit) return;
  const node = resolveSchemaRef(root, rawNode);
  const fail = (keyword: string) => { if (out.length < limit) out.push({ path: path || "/", keyword }); };
  if (Array.isArray(node.anyOf)) {
    const matched = node.anyOf.some((branch) => {
      const trial: ProviderSchemaViolation[] = [];
      collectSchemaViolations(root, branch as JsonSchema, value, path, trial, 1, tolerated);
      return trial.length === 0;
    });
    if (!matched) fail("anyOf");
    return;
  }
  if (node.type !== undefined) {
    const types = Array.isArray(node.type) ? node.type as string[] : [node.type as string];
    if (!types.some((type) => jsonTypeMatches(type, value))) return fail("type");
  }
  if ("const" in node && value !== node.const) return fail("const");
  if (Array.isArray(node.enum) && !node.enum.includes(value as never)) return fail("enum");
  if (typeof value === "string") {
    const length = [...value].length;
    if (typeof node.minLength === "number" && length < node.minLength) fail("minLength");
    if (typeof node.maxLength === "number" && length > node.maxLength) fail("maxLength");
    const pattern = typeof node.pattern === "string" ? schemaPattern(node.pattern) : null;
    if (pattern && !pattern.test(value)) fail("pattern");
    return;
  }
  if (typeof value === "number") {
    if (typeof node.minimum === "number" && value < node.minimum) fail("minimum");
    if (typeof node.maximum === "number" && value > node.maximum) fail("maximum");
    return;
  }
  if (Array.isArray(value)) {
    if (typeof node.minItems === "number" && value.length < node.minItems) fail("minItems");
    if (typeof node.maxItems === "number" && value.length > node.maxItems) fail("maxItems");
    if (node.items && typeof node.items === "object" && !Array.isArray(node.items)) {
      value.forEach((item, index) => collectSchemaViolations(root, node.items as JsonSchema, item, `${path}/${index}`, out, limit, tolerated));
    }
    return;
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const properties = (node.properties || {}) as Record<string, JsonSchema>;
    for (const key of Array.isArray(node.required) ? node.required as string[] : []) {
      // 严格 schema 的「必填 + 可空」= 语义上可选：省略与 null 等价（zod 层同样把 null 还原成缺省）。
      if (!(key in record) && !schemaAdmitsNull(properties[key])) fail(`required:${key}`);
    }
    for (const [key, child] of Object.entries(record)) {
      const childSchema = properties[key];
      if (!childSchema) {
        if (node.additionalProperties === false && !tolerated.has(key)) fail(`additionalProperties:${key}`);
        continue;
      }
      // 可空字符串字段写成空串：zod 契约是 `.min(1).optional().catch(undefined)`，与省略同义。
      if (typeof child === "string" && !child.trim() && schemaAdmitsNull(childSchema)) continue;
      collectSchemaViolations(root, childSchema, child, `${path}/${key}`, out, limit, tolerated);
    }
  }
}

/**
 * 用严格供应商的同一份 schema 校验非严格供应商的输出；返回空数组即合规。
 * 只报路径与关键字，不回显内容（日志里不出现患者文本）。
 */
export function providerSchemaViolations(task: StructuredOutputTask, value: unknown, limit = 12): ProviderSchemaViolation[] {
  const schema = providerJsonSchemaForTask(task);
  const out: ProviderSchemaViolation[] = [];
  collectSchemaViolations(schema, schema, value, "", out, limit);
  return out;
}

/**
 * 根对象被**提前闭合**：多写了一个 `}`/`]`，根在文末之前就闭合了，后面紧跟 `,"下一个键":…`。
 * 2026-09-28 本机 65 例基线 M04 唯一一次 JSON 语法错即此形状（nonPharma 之后多一个 `}`，
 * 随后的 `,"referenceCaseUse":{…}}` 成了「多余内容」），线上同形错误改由 qwen3.8-flash 重生成约 20s。
 *
 * 只删那个让根提前闭合的括号：前提是它后面（去空白）紧跟逗号——JSON 里根闭合之后不可能合法地出现逗号，
 * 所以这个括号必然是多写的。字符串内容一个字符不改；最多删两处；删完必须能完整解析且括号成对。
 * 删的若其实是更里层该闭合的位置（模型把某层提前闭合），键会落到根上，由后面的严格 schema 校验
 * 报 additionalProperties/required 违规、照走兜底，不会静默接受错位结构。
 */
/**
 * 括号种类写错的闭合符（DeepSeek json_object 的另一种语法错，2026-09-29 生产 0059 M04 实测）：
 * 数组末尾该写 `]` 却写成 `}`——`"precautions":["…","…"}},"referenceCaseUse":{…}}`，
 * 于是整份合法内容因「不是合法 JSON」被判违规，同模型重抽也常犯同一个错，最后落到 Qwen 严格兜底
 * （34 秒，M04 总时长 47–85 秒，超出 HIS 30 秒等待）。
 *
 * 只做**语法**修补：遇到与栈顶不符的闭合符时，按栈顶换成它该有的那一个（`}`→`]` 或 `]`→`}`），
 * 其余字节原样；栈里剩下的未闭合括号照旧补齐。**最多换 3 个**，多出的闭合符（栈已空）、
 * 字符串内的括号一律不动；换完之后仍要过严格 schema 校验，结构错位（键落到别的层级）由校验报 required/
 * additionalProperties 违规、照走兜底，不会被这里放过。
 */
export function repairMismatchedClosers(text: string): string | undefined {
  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  let replaced = 0;
  let out = "";
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      out += char;
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === "\"") inString = false;
      continue;
    }
    if (char === "\"") {
      inString = true;
    } else if (char === "{") {
      stack.push("}");
    } else if (char === "[") {
      stack.push("]");
    } else if (char === "}" || char === "]") {
      const expected = stack.pop();
      if (expected === undefined) return undefined;
      if (expected !== char) {
        replaced += 1;
        if (replaced > 3) return undefined;
        out += expected;
        continue;
      }
    }
    out += char;
  }
  if (inString || replaced === 0) return undefined;
  return out + stack.reverse().join("");
}

export function removePrematureRootClosers(text: string): string | undefined {
  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  let removed = 0;
  let out = "";
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      out += char;
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === "\"") inString = false;
      continue;
    }
    if (char === "\"") {
      inString = true;
    } else if (char === "{") {
      stack.push("}");
    } else if (char === "[") {
      stack.push("]");
    } else if (char === "}" || char === "]") {
      const expected = stack.pop();
      if (expected !== char) return undefined;
      if (stack.length === 0 && /^\s*,/.test(text.slice(index + 1))) {
        removed += 1;
        if (removed > 2) return undefined;
        stack.push(expected);
        continue;
      }
    }
    out += char;
  }
  if (inString || stack.length > 0 || removed === 0) return undefined;
  return out;
}

/**
 * 超过 maxItems 的数组截到上限。严格解码器本来就写不出第 9 条；而 zod 契约对超长数组是
 * `.max(8)...catch([])`——整组清空（中医半主证候依据重放 2/18 次）。保留前 N 条严格优于全丢。
 */
function clampArraysToSchemaMaxItems(root: JsonSchema, rawNode: JsonSchema, value: unknown, clamped: string[], path = ""): unknown {
  const node = resolveSchemaRef(root, rawNode);
  if (Array.isArray(node.anyOf)) {
    const branch = node.anyOf.find((candidate) => {
      const resolved = resolveSchemaRef(root, candidate as JsonSchema);
      const types = Array.isArray(resolved.type) ? resolved.type : [resolved.type];
      return types.some((type) => typeof type === "string" && jsonTypeMatches(type, value));
    });
    return branch ? clampArraysToSchemaMaxItems(root, branch as JsonSchema, value, clamped, path) : value;
  }
  if (Array.isArray(value)) {
    const limited = typeof node.maxItems === "number" && value.length > node.maxItems ? value.slice(0, node.maxItems) : value;
    if (limited !== value) clamped.push(path || "/");
    const itemSchema = node.items && typeof node.items === "object" && !Array.isArray(node.items) ? node.items as JsonSchema : undefined;
    return itemSchema ? limited.map((item) => clampArraysToSchemaMaxItems(root, itemSchema, item, clamped, `${path}/N`)) : limited;
  }
  if (value && typeof value === "object") {
    const properties = (node.properties || {}) as Record<string, JsonSchema>;
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, child]) => [
      key,
      properties[key] ? clampArraysToSchemaMaxItems(root, properties[key], child, clamped, `${path}/${key}`) : child,
    ]));
  }
  return value;
}

export type M04PrecautionDrop = {
  index: number;
  reason: NonNullable<ReturnType<typeof m04PrecautionSafetyIssue>> | "max_items";
  digest: string;
};

export type NonStrictStructuredCheck = {
  /** 规范化之后的内容；没有任何修补时与输入逐字相同。 */
  content: string;
  violations: ProviderSchemaViolation[];
  /** 做过的确定性修补（只含路径，不含内容），供遥测。 */
  repairs: string[];
  /** 只含开方原始下标、原因和原值 JSON 的摘要。与被采纳的那一稿一同传递。 */
  precautionDrops?: M04PrecautionDrop[];
  /** 仅当语法解析失败时附带脱敏结构诊断（不含患者正文）。 */
  syntaxDiagnostic?: { errorMessage: string; skeleton: string };
};

/**
 * 非严格供应商结构化输出的入口：统一纯语法清洗 → 无损标量与信封预归一 → 严格 schema 校验。
 * 只修确定性语法与与编译器完全对齐的无损形式差异；多写多余尾括号仅在清洗后通过校验时采纳，
 * 以免放过提前闭合引起的错位结构。
 */
export function checkNonStrictStructuredContent(task: StructuredOutputTask, content: string): NonStrictStructuredCheck {
  const primary = sanitizeAndParseModelJson(content, { allowTrimExtraClosers: false, allowCompleteTruncated: true });
  if (primary.ok) {
    return checkNonStrictStructuredValue(task, primary.value, primary.repairs, content);
  }
  const trimmedExtra = sanitizeAndParseModelJson(content, { allowTrimExtraClosers: true, allowCompleteTruncated: true });
  if (trimmedExtra.ok) {
    const check = checkNonStrictStructuredValue(task, trimmedExtra.value, trimmedExtra.repairs, content);
    if (check.violations.length === 0) return check;
  }
  return {
    content,
    violations: [{ path: "/", keyword: "json" }],
    repairs: [],
    syntaxDiagnostic: { errorMessage: primary.errorMessage, skeleton: primary.skeleton },
  };
}

/** 已解析的值（如西医半经过错位归位之后）走同一套截断与校验。 */
const M04_PROPOSAL_LEVEL_FIELDS = ["patentAndWestern", "modifications", "nonPharma"] as const;
let cachedM04ValidRoles: Set<string> | undefined;

function m04ValidRoles(): Set<string> {
  if (cachedM04ValidRoles) return cachedM04ValidRoles;
  const schema = schemaForTask("m04_proposal");
  const defs = (schema.$defs || {}) as Record<string, JsonSchema>;
  const resolve = (node: JsonSchema | undefined): JsonSchema | undefined =>
    typeof node?.$ref === "string" && node.$ref.startsWith("#/$defs/")
      ? defs[node.$ref.slice("#/$defs/".length)]
      : node;
  const candidate = resolve(schemaProperties(schema)?.candidate);
  const herbs = resolve(schemaProperties(candidate)?.herbs);
  const herbItem = resolve(herbs?.items as JsonSchema | undefined);
  const roleEnum = schemaProperties(herbItem)?.role?.enum;
  cachedM04ValidRoles = new Set(Array.isArray(roleEnum) ? roleEnum.filter((v): v is string => typeof v === "string") : []);
  return cachedM04ValidRoles;
}

/**
 * 与下游编译器 normalizeM04ProposalInput / M04ProposalSchema 对齐的无损预归一：
 * 只补省略的默认空数组、剥除药味角色尾“药”字、统一明确数值型 dose/doseCount 及 textbookEntry 编号格式。
 * 绝不猜测或改写安全语义、药名与剂型边界。
 */
function normalizeLosslessM04ProposalBeforeSchemaCheck(
  task: StructuredOutputTask,
  value: unknown,
  repairs: string[],
  truncated = false,
): unknown {
  if ((task !== "m04_proposal" && task !== "m04_candidate_patch") || !value || typeof value !== "object" || Array.isArray(value)) {
    return value;
  }
  const root = { ...(value as Record<string, unknown>) };
  let rootChanged = false;
  // 文末是补齐括号才解析出来的（输出被截断）时不补默认空数组：缺的键是没写完，不是模型有意留空。
  // 照旧报 required 违规、走严格兜底重生成（第七十八轮 P2-F1：截断在 emotion 之后的提案曾被补成「注意事项、治疗项目为空」放行）。
  if (task === "m04_proposal" && !truncated) {
    for (const key of ["patentAndWestern", "modifications"] as const) {
      if (!(key in root)) {
        root[key] = [];
        repairs.push(`filled_default_array:${key}`);
        rootChanged = true;
      }
    }
    if (root.nonPharma && typeof root.nonPharma === "object" && !Array.isArray(root.nonPharma)) {
      const np = { ...(root.nonPharma as Record<string, unknown>) };
      let npChanged = false;
      for (const key of ["tcmTreatments", "precautions"] as const) {
        if (!(key in np)) {
          np[key] = [];
          repairs.push(`filled_default_array:nonPharma.${key}`);
          npChanged = true;
        }
      }
      if (npChanged) {
        root.nonPharma = np;
        rootChanged = true;
      }
    }
  }
  if (task === "m04_proposal") {
    if (Array.isArray(root.modifications)) {
      let modsChanged = false;
      const nextMods = root.modifications.map((item) => {
        if (!item || typeof item !== "object" || Array.isArray(item)) return item;
        const row = { ...(item as Record<string, unknown>) };
        let rowChanged = false;
        if ("textbookEntry" in row && row.textbookEntry !== null) {
          const normalized = normalizeTextbookEntryId(row.textbookEntry);
          if (normalized !== row.textbookEntry) {
            rowChanged = true;
            repairs.push("normalized_mod_textbook_entry");
            if (normalized && normalized.length <= 8) row.textbookEntry = normalized;
            else delete row.textbookEntry;
          }
        }
        if (typeof row.dose === "number" && Number.isFinite(row.dose) && row.dose > 0) {
          row.dose = `${row.dose}g`;
          rowChanged = true;
          repairs.push("normalized_mod_dose_number");
        }
        if (rowChanged) modsChanged = true;
        return rowChanged ? row : item;
      });
      if (modsChanged) {
        root.modifications = nextMods;
        rootChanged = true;
      }
    }
  }
  if (root.candidate && typeof root.candidate === "object" && !Array.isArray(root.candidate)) {
    const cand = { ...(root.candidate as Record<string, unknown>) };
    let candChanged = false;
    if (Array.isArray(cand.herbs)) {
      let herbsChanged = false;
      const nextHerbs = cand.herbs.map((item) => {
        if (!item || typeof item !== "object" || Array.isArray(item)) return item;
        const row = { ...(item as Record<string, unknown>) };
        let rowChanged = false;
        if (typeof row.role === "string") {
          const cleaned = row.role.trim().replace(/药$/u, "");
          if (cleaned !== row.role && m04ValidRoles().has(cleaned)) {
            row.role = cleaned;
            rowChanged = true;
            repairs.push("normalized_herb_role");
          }
        }
        if (typeof row.dose === "number" && Number.isFinite(row.dose) && row.dose > 0) {
          row.dose = `${row.dose}g`;
          rowChanged = true;
          repairs.push("normalized_herb_dose_number");
        }
        if (rowChanged) herbsChanged = true;
        return rowChanged ? row : item;
      });
      if (herbsChanged) {
        cand.herbs = nextHerbs;
        candChanged = true;
      }
    }
    if (cand.decoction && typeof cand.decoction === "object" && !Array.isArray(cand.decoction)) {
      const dec = { ...(cand.decoction as Record<string, unknown>) };
      let decChanged = false;
      if (typeof dec.doseCount === "number" && Number.isInteger(dec.doseCount) && dec.doseCount > 0) {
        dec.doseCount = `${dec.doseCount}剂`;
        decChanged = true;
        repairs.push("normalized_decoction_dose_count");
      }
      for (const intKey of ["dosesPerDay", "administrationTimesPerDay"] as const) {
        if (typeof dec[intKey] === "string" && /^\d+$/.test(dec[intKey].trim())) {
          dec[intKey] = Number(dec[intKey].trim());
          decChanged = true;
          repairs.push(`normalized_decoction_${intKey}`);
        }
      }
      if (decChanged) {
        cand.decoction = dec;
        candChanged = true;
      }
    }
    if (candChanged) {
      root.candidate = cand;
      rootChanged = true;
    }
  }
  return rootChanged ? root : value;
}

/**
 * M04 提案的确定性归位（2026-10-12）：DeepSeek json_object 偶发把提案级字段写进 candidate 里，或让
 * nonPharma 提前闭合、把其余调护字段落到根上。两种都是**位置**错误，键名本身唯一确定归属：
 *  · patentAndWestern / modifications / nonPharma 只能在根上——编译器 normalizeM04ProposalInput 早就按
 *    「envelope canonicalization」把 candidate 里的这三个键提上来；
 *  · diet / lifestyle / exercise / emotion / tcmTreatments / precautions 只能在 nonPharma 里。
 * 此前入口校验先判违规，整份交给 qwen 严格兜底重生成（10–30s）；本机 113 次 M04 首轮里 7 次是这两种。
 * 只搬家、不改值；目标位置已有同名键时不动（交给校验照报）。
 */
function canonicalizeM04ProposalEnvelope(value: unknown, repairs: string[]): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const root = { ...(value as Record<string, unknown>) };
  const candidate = root.candidate && typeof root.candidate === "object" && !Array.isArray(root.candidate)
    ? { ...(root.candidate as Record<string, unknown>) }
    : undefined;
  if (candidate) {
    for (const key of M04_PROPOSAL_LEVEL_FIELDS) {
      if (!(key in root) && key in candidate) {
        root[key] = candidate[key];
        delete candidate[key];
        repairs.push(`lifted_m04_proposal_field:${key}`);
      }
    }
    root.candidate = candidate;
  }
  const strayNonPharma = M04_NON_PHARMA_FIELDS.some((key) => key in root);
  const nonPharma = root.nonPharma && typeof root.nonPharma === "object" && !Array.isArray(root.nonPharma)
    ? { ...(root.nonPharma as Record<string, unknown>) }
    : root.nonPharma === undefined && strayNonPharma ? {} : undefined;
  if (nonPharma) {
    for (const key of M04_NON_PHARMA_FIELDS) {
      if (key in root && !(key in nonPharma)) {
        nonPharma[key] = root[key];
        delete root[key];
        repairs.push(`lifted_m04_non_pharma_field:${key}`);
      }
    }
    root.nonPharma = nonPharma;
  }
  return root;
}

const VIOLATION_SCAN_LIMIT = 40;

// 非严格模型偶尔写出六条以上。先按同版编译器的安全判据逐行剔除，再由原 schema
// 截断剩余的合规行。两种删除均按原稿下标留证，后者不能当成安全剔除。
// 不用安全规则跳过条目类型或长度校验。格式不符时仍走原来的严格重试路径。
function filterM04PrecautionOverflow(value: unknown, repairs: string[], drops: M04PrecautionDrop[]): unknown {
  if (pipelineMode() !== "v2" || rewriteAllowed("mc.precautionText") ||
      !value || typeof value !== "object" || Array.isArray(value)) return value;
  const root = value as Record<string, unknown>;
  const care = root.nonPharma;
  if (!care || typeof care !== "object" || Array.isArray(care)) return value;
  const lines = (care as Record<string, unknown>).precautions;
  if (!Array.isArray(lines) || lines.length <= M04_PRECAUTION_LIMIT ||
      !lines.every((line): line is string => typeof line === "string" && line.trim().length >= 2 && line.length <= 200)) return value;
  const eligible: string[] = [];
  for (const [index, line] of lines.entries()) {
    const issue = m04PrecautionSafetyIssue(line.trim());
    if (issue || eligible.length >= M04_PRECAUTION_LIMIT) {
      drops.push({ index, reason: issue ?? "max_items",
        digest: createHash("sha256").update(JSON.stringify(line)).digest("hex") });
    }
    if (!issue) eligible.push(line);
  }
  if (eligible.length === lines.length) return value;
  repairs.push("filtered_m04_precautions");
  return { ...root, nonPharma: { ...care, precautions: eligible } };
}

export function checkNonStrictStructuredValue(
  task: StructuredOutputTask,
  value: unknown,
  priorRepairs: readonly string[] = [],
  originalContent?: string,
): NonStrictStructuredCheck {
  const schema = providerJsonSchemaForTask(task);
  const clamped: string[] = [];
  const envelopeRepairs: string[] = [];
  // 括号修复后管理建议可能仍嵌在西医诊断内。先校验归位后的完整对象，
  // 避免把管理建议当成未知键删除。子字段也不允许靠删除或截断通过。
  if (task === "m03_western" && pipelineMode() === "v2" && value && typeof value === "object" && !Array.isArray(value)) {
    const root = value as Record<string, unknown>;
    const western = root.westernDiagnosis;
    if (western && typeof western === "object" && !Array.isArray(western) && Object.hasOwn(western, "management")) {
      const { management, ...diagnosis } = western as Record<string, unknown>;
      if (!Object.hasOwn(root, "management") && management && typeof management === "object" && !Array.isArray(management)) {
        const lifted = { ...root, westernDiagnosis: diagnosis, management };
        const checked = checkNonStrictStructuredValue(task, lifted, [...priorRepairs, "lifted_m03_western_management"]);
        if (!checked.violations.length && JSON.stringify(JSON.parse(checked.content).management) === JSON.stringify(management)) {
          return checked;
        }
      }
      return {
        content: JSON.stringify(value),
        violations: [{ path: "/westernDiagnosis/management", keyword: "conflicting_m03_placement" }],
        repairs: [...priorRepairs],
      };
    }
  }
  let canonical = value;
  if (task === "m04_proposal" && value && typeof value === "object" && !Array.isArray(value)) {
    const placement = resolveM04ArrayPlacement(value as Record<string, unknown>);
    if (placement.conflict) {
      return {
        content: originalContent ?? JSON.stringify(value),
        violations: [{ path: placement.conflict, keyword: "conflicting_m04_placement" }],
        repairs: [...priorRepairs],
      };
    }
    envelopeRepairs.push(...placement.repairs);
    canonical = canonicalizeM04ProposalEnvelope(placement.value, envelopeRepairs);
  }
  const lossless = normalizeLosslessM04ProposalBeforeSchemaCheck(task, canonical, envelopeRepairs, priorRepairs.includes("trailing_closers"));
  const precautionDrops: M04PrecautionDrop[] = [];
  const beforeClamp = task === "m04_proposal" ? filterM04PrecautionOverflow(lossless, envelopeRepairs, precautionDrops) : lossless;
  const normalized = clampArraysToSchemaMaxItems(schema, schema, beforeClamp, clamped);
  const repairs = [...priorRepairs, ...envelopeRepairs, ...clamped.map((path) => `max_items:${path}`)];
  let current = normalized;
  let violations: ProviderSchemaViolation[] = [];
  collectSchemaViolations(schema, schema, current, "", violations, VIOLATION_SCAN_LIMIT, SERVER_OWNED_FIELD_NAMES);
  // 确定性归一（2026-09-27，2026-12-08 扩展到 modifications）：只在它们是**全部**违规时才做。
  // 注意事项不在此列：一条超长或写成对象的注意事项被静默删掉，等于丢了模型写给患者的一句话（可能正是妊娠、急症那一句），
  // 照旧报违规、走严格兜底重生成（第七十八轮 P2-F2）。
  if (violations.length > 0 && violations.length < VIOLATION_SCAN_LIMIT) {
    // 删过提前闭合的括号之后，落到根上的 schema 外键是**错位**的证据（本该在里层），不是多写的元数据：
    // 不得按「多余键」剥掉——否则「西医半 differentials 提前闭合到根上」会被静默删掉整组鉴别诊断。
    const displacedToRoot = priorRepairs.includes("premature_root_close");
    const repairable = violations.every((violation) =>
      (violation.keyword.startsWith("additionalProperties:") && !(displacedToRoot && (violation.path === "" || violation.path === "/"))) ||
      (task === "m04_proposal" && /^\/(?:patentAndWestern|modifications|nonPharma\/tcmTreatments)\/\d+(?:\/|$)/.test(violation.path)));
    if (repairable) {
      const cleaned = JSON.parse(JSON.stringify(current)) as Record<string, unknown>;
      const droppedItems = new Set<number>();
      const droppedModifications = new Set<number>();
      const droppedTreatments = new Set<number>();
      for (const violation of violations) {
        const segments = violation.path.split("/").filter(Boolean);
        if (task === "m04_proposal" && segments[0] === "patentAndWestern" && /^\d+$/.test(segments[1] || "")) {
          droppedItems.add(Number(segments[1]));
          continue;
        }
        if (task === "m04_proposal" && segments[0] === "modifications" && /^\d+$/.test(segments[1] || "")) {
          droppedModifications.add(Number(segments[1]));
          continue;
        }
        if (task === "m04_proposal" && segments[0] === "nonPharma" && segments[1] === "tcmTreatments" && /^\d+$/.test(segments[2] || "")) {
          droppedTreatments.add(Number(segments[2]));
          continue;
        }
        const key = violation.keyword.slice("additionalProperties:".length);
        let target: unknown = cleaned;
        for (const segment of segments) target = target && typeof target === "object" ? (target as Record<string, unknown>)[segment] : undefined;
        if (target && typeof target === "object" && !Array.isArray(target)) delete (target as Record<string, unknown>)[key];
      }
      if (droppedItems.size > 0 && Array.isArray(cleaned.patentAndWestern)) {
        cleaned.patentAndWestern = cleaned.patentAndWestern.filter((_, index) => !droppedItems.has(index));
      }
      if (droppedModifications.size > 0 && Array.isArray(cleaned.modifications)) {
        cleaned.modifications = cleaned.modifications.filter((_, index) => !droppedModifications.has(index));
      }
      const cleanedNonPharma = cleaned.nonPharma as { tcmTreatments?: unknown; precautions?: unknown } | undefined;
      if (droppedTreatments.size > 0 && cleanedNonPharma && Array.isArray(cleanedNonPharma.tcmTreatments)) {
        cleanedNonPharma.tcmTreatments = cleanedNonPharma.tcmTreatments.filter((_, index) => !droppedTreatments.has(index));
      }
      const recheck: ProviderSchemaViolation[] = [];
      collectSchemaViolations(schema, schema, cleaned, "", recheck, VIOLATION_SCAN_LIMIT, SERVER_OWNED_FIELD_NAMES);
      if (recheck.length === 0) {
        const dropTag = (path: string) => {
          if (path.startsWith("/nonPharma/tcmTreatments")) return `dropped_tcm_treatment_item:${path.replace(/\/\d+/g, "/N")}`;
          if (path.startsWith("/modifications")) return `dropped_modification_item:${path.replace(/\/\d+/g, "/N")}`;
          return `dropped_patent_western_item:${path.replace(/\/\d+/g, "/N")}`;
        };
        repairs.push(...violations.map((violation) => violation.keyword.startsWith("additionalProperties:")
          ? `stripped_unknown_key:${violation.path.replace(/\/\d+/g, "/N")}/${violation.keyword.slice("additionalProperties:".length)}`
          : dropTag(violation.path)));
        current = cleaned;
        violations = [];
      }
    }
  }
  return {
    content: repairs.length === 0 && originalContent !== undefined ? originalContent : JSON.stringify(current),
    violations,
    repairs,
    ...(!violations.length && precautionDrops.length ? { precautionDrops } : {}),
  };
}

/**
 * DeepSeek 严格工具调用（strict function calling）重试通道（2026-09-27）。
 *
 * 【为什么不是首轮】两次真实提示词配对重放（9/24、9/27，558e9ea 抓取的 16 例 × 3 个结构化阶段）：
 *  · DeepSeek 的 strict 对这几份大 schema **并不真正约束解码**——参数末尾常多一个 `}`（M03 两半
 *    3–10/16）、偶发把整份 JSON 包进 `{"parameter":"…"}` 字符串、M04 把 patentAndWestern 嵌进
 *    candidate（M04 有效 5–9/16，json_object+schema 现状 15/16）；
 *  · strict 要求所有属性必填，可选字段必须显式写出，输出多 20–30% token，单次慢 1.7–2.5s。
 *  所以 M02/M03/M04 首轮仍走 json_object + 同源 schema + 服务端逐项校验。
 *
 * 【为什么做重试通道】首轮不合规时原先直接交给严格兜底 qwen3.8-flash（约 24s）。同一批重放里，
 * M03 两半走正式端点 strict 工具调用、经下面两项确定性修补后 32/32 通过同一套校验，约 11–14s。
 * 所以 M03 两半「内容不合规」时先用 strict 工具调用重生成一次，仍不合规才交给 Qwen 严格兜底；
 * 传输类失败（连不上、非 2xx）不走这里——那说明 DeepSeek 本身不可用。
 *
 * 【schema 形状】DeepSeek strict 子集：所有属性必填、additionalProperties:false、不支持
 * minLength/maxLength/minItems/maxItems。9/24 的第一版把可空对象写成 anyOf(object|null)，
 * 那一版西医半 management 15/16 不合规、中医半 lineageAdaptation 出现 `::`——所以这里不用带对象/
 * 数组分支的 anyOf：可空对象写成必填对象（全空=null），可空字符串写成字符串（空串=null），
 * 可空枚举追加空串；数值/布尔的可空才保留 anyOf(原类型|null)。回映射见 structuredValueFromToolArguments。
 */
const STRICT_TOOL_RETRY_TASKS: ReadonlySet<StructuredOutputTask> = new Set(["m03_western", "m03_tcm"]);
const STRICT_TOOL_DROPPED_KEYWORDS = new Set([
  "minLength", "maxLength", "minItems", "maxItems", "pattern", "format", "uniqueItems",
  "default", "examples", "minProperties", "maxProperties", "$schema", "$id", "title",
]);

export function supportsStrictToolRetry(model: string, task: StructuredOutputTask): boolean {
  return supportsStrictToolArguments(model) && STRICT_TOOL_RETRY_TASKS.has(task);
}

function nonNullSchemaBranch(root: JsonSchema, node: JsonSchema): JsonSchema {
  if (Array.isArray(node.anyOf)) {
    const branches = (node.anyOf as JsonSchema[]).map((branch) => resolveSchemaRef(root, branch))
      .filter((branch) => branch.type !== "null");
    return branches.length === 1 ? branches[0] : { anyOf: branches };
  }
  if (Array.isArray(node.type)) {
    const types = (node.type as string[]).filter((type) => type !== "null");
    return {
      ...node,
      type: types.length === 1 ? types[0] : types,
      ...(Array.isArray(node.enum) ? { enum: (node.enum as unknown[]).filter((item) => item !== null) } : {}),
    };
  }
  if (Array.isArray(node.enum)) return { ...node, enum: (node.enum as unknown[]).filter((item) => item !== null) };
  return node;
}

function toolSchemaNode(root: JsonSchema, rawNode: JsonSchema): JsonSchema {
  const resolved = resolveSchemaRef(root, rawNode);
  const nullable = schemaAdmitsNull(resolved);
  let node = nullable ? nonNullSchemaBranch(root, resolved) : resolved;
  if (Array.isArray(node.anyOf)) node = resolveSchemaRef(root, (node.anyOf as JsonSchema[])[0]);
  const out: JsonSchema = {};
  for (const [key, value] of Object.entries(node)) {
    if (STRICT_TOOL_DROPPED_KEYWORDS.has(key) || key === "$defs" || key === "definitions" || key === "anyOf") continue;
    if (key === "properties" && value && typeof value === "object") {
      out.properties = Object.fromEntries(Object.entries(value as JsonSchema)
        .map(([name, child]) => [name, toolSchemaNode(root, child as JsonSchema)]));
    } else if (key === "items" && value && typeof value === "object" && !Array.isArray(value)) {
      out.items = toolSchemaNode(root, value as JsonSchema);
    } else {
      out[key] = value;
    }
  }
  if (out.type === "object" || out.properties) {
    out.type = "object";
    out.required = Object.keys((out.properties || {}) as JsonSchema);
    out.additionalProperties = false;
  }
  if (nullable) {
    if (out.type === "string" && Array.isArray(out.enum)) out.enum = [...(out.enum as unknown[]), ""];
    if (out.type === "number" || out.type === "integer" || out.type === "boolean") return { anyOf: [out, { type: "null" }] };
  }
  return out;
}

/** strict 工具参数 schema（DeepSeek 子集，见上方说明）。 */
export function strictToolParametersForTask(task: StructuredOutputTask): JsonSchema {
  const root = providerJsonSchemaForTask(task);
  return toolSchemaNode(root, root);
}

/** strict 工具调用的系统消息附加段：不再附 schema（在工具参数里），只保留中医半的 resolution 定档句。 */
export function strictToolSystemInstruction(task: StructuredOutputTask): string {
  return task === "m03_western" || task === "m03_tcm_conclusion" || task === "m03_tcm_narrative" ? "" : resolutionInstruction(task);
}

function blankToolValue(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "string") return !value.trim();
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === "object") return Object.values(value as Record<string, unknown>).every(blankToolValue);
  return false;
}

function fromToolValue(root: JsonSchema, rawNode: JsonSchema, value: unknown): unknown {
  const resolved = resolveSchemaRef(root, rawNode);
  const nullable = schemaAdmitsNull(resolved);
  if (nullable && (value === "" || (value && typeof value === "object" && !Array.isArray(value) && blankToolValue(value)))) return null;
  const branch = nullable ? nonNullSchemaBranch(root, resolved) : resolved;
  const body = Array.isArray(branch.anyOf)
    ? resolveSchemaRef(root, (branch.anyOf as JsonSchema[]).find((item) => resolveSchemaRef(root, item).type !== "null") || (branch.anyOf as JsonSchema[])[0])
    : branch;
  if (Array.isArray(value)) {
    return body.items && typeof body.items === "object" ? value.map((item) => fromToolValue(root, body.items as JsonSchema, item)) : value;
  }
  if (value && typeof value === "object") {
    const properties = (body.properties || {}) as Record<string, JsonSchema>;
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .map(([key, child]) => [key, properties[key] ? fromToolValue(root, properties[key], child) : child]));
  }
  return value;
}

/**
 * 工具参数文本 → 严格供应商 schema 形状的值。两项确定性修补（重放实测的两类格式噪声，都不改字段取值）：
 *  · 末尾多出的 1–3 个闭合括号；
 *  · 整份结果被包进单键 `parameter(s)`/`arguments`/`input`（字符串或对象）。
 * 之后空串/全空对象按原 schema 的可空位置还原为 null。返回 undefined = 无法解析，交给下一级兜底。
 */
export function structuredValueFromToolArguments(
  task: StructuredOutputTask,
  argumentsText: string,
): { value: unknown; repairs: string[] } | undefined {
  const repairs: string[] = [];
  const text = argumentsText.trim();
  const tryParse = (candidate: string): { ok: true; value: unknown } | { ok: false } => {
    try {
      return { ok: true, value: JSON.parse(candidate) };
    } catch {
      return { ok: false };
    }
  };
  let parsed = tryParse(text);
  for (let cut = 1; cut <= 3 && !parsed.ok; cut += 1) {
    if (!/^[\]}\s]+$/.test(text.slice(-cut))) break;
    parsed = tryParse(text.slice(0, -cut));
    if (parsed.ok) repairs.push("trailing_extra_closers");
  }
  if (!parsed.ok) return undefined;
  let value = parsed.value;
  const keys = value && typeof value === "object" && !Array.isArray(value) ? Object.keys(value) : [];
  if (keys.length === 1 && /^(?:parameters?|arguments|input)$/.test(keys[0])) {
    const inner = (value as Record<string, unknown>)[keys[0]];
    if (typeof inner === "string") {
      const unwrapped = tryParse(inner);
      if (!unwrapped.ok) return undefined;
      value = unwrapped.value;
      repairs.push("unwrapped_string_wrapper");
    } else if (inner && typeof inner === "object") {
      value = inner;
      repairs.push("unwrapped_object_wrapper");
    }
  }
  const root = providerJsonSchemaForTask(task);
  return { value: fromToolValue(root, root, value), repairs };
}
