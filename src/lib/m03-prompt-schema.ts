// 只负责非严格模型的阅读格式。下发给严格供应商和服务端验证的 Schema 从不进此函数。
// 只内联局部、无兄弟约束的单次引用。任一未知引用形状、循环或未用定义都整份回退。
type Schema = Record<string, unknown>;

function object(value: unknown): value is Schema {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export const M03_SCHEMA_READING = [
  "只输出一个 JSON 对象。下列为 JSON Schema 简写。properties 的键全必填，只有 optional 列出的键无内容可省略。每层都禁止多余键。",
  "string[a..b] 表示字符串长度上下限，缺省一侧不限；string? 还允许 null。enum 只能选所列值，anyOf 满足其中一项。",
  "items 表示数组的每一项，minItems、maxItems 为条数下限、上限。对象项必须按 properties 写成对象，不能写成字符串。不要输出格式说明。",
].join("\n");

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
      const optional = names.filter(k => !required.has(k));
      const properties: Schema = Object.create(null);
      for (const name of names) {
        const field = visit(node.properties[name]);
        if (!field) return;
        properties[name] = field;
      }
      return optional.length ? { properties, optional } : { properties };
    }
    if ("anyOf" in node) {
      if (!Array.isArray(node.anyOf) || Object.keys(node).length !== 1) return;
      const options = node.anyOf.map(visit);
      if (options.every(Boolean)) return { anyOf: options };
      return;
    }
    if ("items" in node) {
      const items = visit(node.items);
      if (items && (node.type === "array" || JSON.stringify(node.type) === '["array","null"]')) return { ...node, items };
      return;
    }
    const nullable = JSON.stringify(node.type) === '["string","null"]';
    if ((node.type === "string" || nullable) && Object.keys(node).every(k => ["type","minLength","maxLength"].includes(k))) {
      const { minLength: min, maxLength: max } = node;
      if ([min, max].some(v => v !== undefined && (!Number.isSafeInteger(v) || Number(v) < 0))) return;
      const range = min === undefined && max === undefined ? "" : `[${min ?? ""}..${max ?? ""}]`;
      return `string${nullable ? "?" : ""}${range}`;
    }
    // 枚举、正则、数值区间保持原样，不用字符串近似替代。
    if (Object.keys(node).every(k => ["type","enum","const","pattern","minLength","maxLength","minimum","maximum"].includes(k))) return node;
  };
  const brief = visit(root);
  if (!brief || seen.size !== Object.keys(defs).length) return;
  const text = JSON.stringify(brief);
  return text.length + M03_SCHEMA_READING.length < JSON.stringify(schema).length ? text : undefined;
}
