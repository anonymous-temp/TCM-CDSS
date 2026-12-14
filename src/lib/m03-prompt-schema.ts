// 只负责非严格模型的阅读格式。下发给严格供应商和服务端验证的 Schema 从不进此函数。
// 只内联局部、无兄弟约束的单次引用。任一未知引用形状、循环或未用定义都整份回退。
type Schema = Record<string, unknown>;

function object(value: unknown): value is Schema {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export const M03_SCHEMA_READING = [
  "JSON Schema 简写。按键和层级只输出一个 JSON 对象。?、nullable 或允许 null 的字段可空可省，其余必填，禁多余键。",
  "str 为字符串。array 后的值是单项结构，须输出数组，对象项禁写成字符串。[a..b] 限字数或条数，缺边不限，给足实质内容。enum 选一，anyOf 满足一项。勿输出这些格式标记。",
].join("\n");

// 严格 schema 经 omittableOptionalProjection 后，可空与可省略一一对应。只有逐项证实这一点，
// 才能省去第二遍键名。对象直接显示业务键，保留原顺序。关键字撞名、不同的约束形状整份回退。
function admitsNull(node: unknown): boolean {
  if (typeof node === "string") return node.startsWith("str?");
  if (!object(node)) return false;
  return node.type === "null" || "nullable" in node || Object.keys(node).some(k => k.startsWith("array?"))
    || (Array.isArray(node.type) && node.type.includes("null"))
    || (Array.isArray(node.enum) && node.enum.includes(null))
    || (Array.isArray(node.anyOf) && node.anyOf.some(admitsNull));
}

function bounded(type: "str" | "array", nullable: boolean, min: unknown, max: unknown): string | undefined {
  if ([min, max].some(v => v !== undefined && (!Number.isSafeInteger(v) || Number(v) < 0))) return;
  if (typeof min === "number" && typeof max === "number" && min > max) return;
  const range = min === undefined && max === undefined ? "" : `[${min ?? ""}..${max ?? ""}]`;
  return type + (nullable ? "?" : "") + range;
}

export function compactM03PromptSchema(schema: unknown): string | undefined {
  if (!object(schema)) return undefined;
  const { $defs: defs = {}, ...root } = schema;
  if (!object(defs)) return undefined;
  const seen = new Set<string>();
  const visit = (node: unknown): Schema | string | undefined => {
    if (!object(node) || "$defs" in node || "$id" in node) return;
    if ("$ref" in node) {
      const name = typeof node.$ref === "string" && /^#\/\$defs\/([a-zA-Z0-9_-]+)$/u.exec(node.$ref)?.[1];
      if (!name || Object.keys(node).length !== 1 || seen.has(name) || !Object.hasOwn(defs, name)) return;
      seen.add(name);
      return visit(defs[name]);
    }
    if ("properties" in node) {
      if (node.type !== "object" || node.additionalProperties !== false || !object(node.properties)
          || !Array.isArray(node.required) || Object.keys(node).length !== 4) return;
      const required = new Set(node.required);
      const names = Object.keys(node.properties);
      if (JSON.stringify(names.filter(k => required.has(k))) !== JSON.stringify(node.required)) return;
      const properties: Schema = Object.create(null);
      for (const name of names) {
        if (["type", "anyOf", "nullable", "enum", "pattern", "const", "minimum", "maximum", "minLength", "maxLength"].includes(name)
            || name === "array" || name.startsWith("array[") || name.startsWith("array?")) return;
        const field = visit(node.properties[name]);
        const optional = !required.has(name);
        if (!field || admitsNull(field) !== optional) return;
        properties[name] = field;
      }
      return properties;
    }
    if ("anyOf" in node) {
      if (!Array.isArray(node.anyOf) || !node.anyOf.length || Object.keys(node).length !== 1) return;
      const options = node.anyOf.map(visit);
      // 只折叠严格的 X | null。反序、其他分支或 null 上另有约束的联合保持原样。
      if (options.length === 2 && options[0] && JSON.stringify(options[1]) === '{"type":"null"}') {
        return { nullable: options[0] };
      }
      if (options.every(Boolean)) return { anyOf: options };
      return;
    }
    if ("items" in node) {
      if (!Object.keys(node).every(key => ["type", "items", "minItems", "maxItems"].includes(key))) return;
      const nullable = JSON.stringify(node.type) === '["array","null"]';
      if (node.type !== "array" && !nullable) return;
      const type = bounded("array", nullable, node.minItems, node.maxItems);
      const items = visit(node.items);
      if (type && items) return { [type]: items };
      return;
    }
    const nullable = JSON.stringify(node.type) === '["string","null"]';
    if ((node.type === "string" || nullable) && Object.keys(node).every(k => ["type","minLength","maxLength"].includes(k))) {
      return bounded("str", nullable, node.minLength, node.maxLength);
    }
    // 只有字符串枚举完全决定 type 时才省掉它。治则还有 maxLength，保留完整节点。
    if (Array.isArray(node.enum) && node.enum.length && Object.keys(node).length === 2
        && node.enum.every(v => typeof v === "string" || v === null)
        && JSON.stringify(node.type) === JSON.stringify(node.enum.includes(null) ? ["string", "null"] : "string")) {
      return { enum: node.enum };
    }
    // 其他枚举、正则、数值区间保持原样，不用字符串近似替代。
    const types = Array.isArray(node.type) ? node.type : [node.type];
    if (types.length && types.every(value => ["string","number","integer","boolean","null"].includes(value))
        && Object.keys(node).every(k => ["type","enum","const","pattern","minLength","maxLength","minimum","maximum"].includes(k))) return node;
  };
  const brief = visit(root);
  if (!brief || seen.size !== Object.keys(defs).length) return;
  const text = JSON.stringify(brief);
  return text.length + M03_SCHEMA_READING.length < JSON.stringify(schema).length ? text : undefined;
}
