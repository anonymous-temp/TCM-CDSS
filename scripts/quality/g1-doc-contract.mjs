// G1 接口契约：从对外接口文档解析出每条接口的「出参字段表」（路径、类型、可选、枚举）与错误码表。
//
// 只读文档文本，不读代码。解析规则对应文档现有写法：
//   · 「接口地址」行或附录标题里的 `METHOD /api/...` 定位接口；
//   · 「**出参…」之后、下一个「###」之前的字段表算出参（入参表、受控取值表在它之前，不收）；
//   · 分组标题 `**中文 \`a.b[]\`**`、表前说明行 `` `a.b[]` 中文 `` 设定组前缀，「**顶层**」或不带路径的加粗标题清空前缀；
//   · 字段格内多个名字以「/」并列（`cursor` / `nextCursor`、`items[].inventoryName` / `goodsId`），后者不带点时继承前者的父路径；
//   · 类型列取表头「类型」那一列；该列缺失或写法不像类型时，在其余格里找第一个像类型的；
//   · 枚举只从字符串字段的说明里取：「固定 `x`」「恒为 `x`」，或至少两个反引号值以「/」相连的第一串；
//   · 说明里出现 可选 / 仅当 / 仅在 / 仅出现 / 为 null / 不出现 / 空数组 等字样，记为「条件出现」。
//
// 命令行：node scripts/quality/g1-doc-contract.mjs [docPath] [--json]
import { readFileSync } from "node:fs";

export const DEFAULT_DOC = "docs/中医CDSS-对外接口文档.md";

const TYPE_WORDS = new Map([
  ["string", "string"], ["number", "number"], ["integer", "number"], ["boolean", "boolean"], ["object", "object"],
  ["array", "array"], ["null", "null"], ["enum", "string"],
]);

/** 拆表格行，尊重 `\|` 转义。 */
export function splitRow(line) {
  const cells = [];
  let cell = "";
  const body = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  for (let i = 0; i < body.length; i += 1) {
    if (body[i] === "\\" && body[i + 1] === "|") { cell += "|"; i += 1; continue; }
    if (body[i] === "|") { cells.push(cell.trim()); cell = ""; continue; }
    cell += body[i];
  }
  cells.push(cell.trim());
  return cells;
}

/** 「string / null」「number \| null」「string[]，可选」→ { types:Set, optional } ；不像类型返回 null。 */
export function parseTypeCell(cell) {
  if (!cell) return null;
  const optional = /可选/.test(cell);
  const head = cell.replace(/[，,].*$/, "").replace(/（.*$/, "").trim();
  if (!head) return null;
  const parts = head.split(/\s*[/|]\s*/).map((part) => part.trim().toLowerCase()).filter(Boolean);
  if (parts.length === 0) return null;
  const types = new Set();
  for (const part of parts) {
    if (/^[a-z]+\[\]$/.test(part) && TYPE_WORDS.has(part.slice(0, -2))) { types.add("array"); continue; }
    if (!TYPE_WORDS.has(part)) return null;
    types.add(TYPE_WORDS.get(part));
  }
  return { types, optional };
}

const CONDITIONAL_WORDS = /可选|仅当|仅在|仅出现|仅\s*HIS|为\s*`?null`?|可为\s*null|不出现|空数组|未生成时|不带标签|未接库存/;

/** 按「/」切说明格，反引号内的「/」不切。 */
function splitOutsideBackticks(text) {
  const segments = [];
  let segment = "";
  let quoted = false;
  for (const ch of text) {
    if (ch === "`") quoted = !quoted;
    if (ch === "/" && !quoted) { segments.push(segment); segment = ""; continue; }
    segment += ch;
  }
  segments.push(segment);
  return segments;
}

/**
 * 说明格里的枚举：
 *   · 「固定 `x`」「恒为 `x`」→ [x]（`null` 记为固定 null，不算枚举）；
 *   · 否则按「/」切段，以反引号值开头的段依次收为取值；中间夹着的不以值开头、也不含句号分号的段当注释跳过；
 *   · 说明里写了对象字面量（`{a, b}`）的视为对象字段，不收枚举。
 */
export function extractEnum(description) {
  if (!description) return undefined;
  if (/`\{[^`]*\}`/.test(description)) return undefined;
  const fixed = description.match(/(?:^|\*\*|[。；]\s*)(?:[^`。；]{0,8})?(?:固定|恒为|新写入固定为)\s*`([^`]+)`/);
  if (fixed) return fixed[1] === "null" ? undefined : [fixed[1]];
  const values = [];
  let started = false;
  for (const raw of splitOutsideBackticks(description)) {
    const segment = raw.trim().replace(/^\*\*/, "");
    const lead = segment.match(/^`([^`]+)`/);
    if (lead) { values.push(lead[1]); started = true; continue; }
    if (!started) continue;
    if (/[。；;]/.test(segment)) break;
  }
  if (values.length < 2) return undefined;
  if (values.some((value) => value.length > 48)) return undefined;
  return values;
}

/** 说明里写了「恒为 `null`」。 */
export function fixedNull(description) {
  return /(?:固定|恒为)\s*`null`/.test(description || "");
}

function isFieldPath(token) {
  return /^[A-Za-z_][A-Za-z0-9_]*(\[\])?(\.[A-Za-z_][A-Za-z0-9_]*(\[\])?)*$/.test(token);
}

function joinPrefix(prefix, name) {
  if (!prefix) return name;
  if (name === prefix || name.startsWith(`${prefix}.`) || name.startsWith(`${prefix}[`)) return name;
  // 组标题是 `formula.candidates[]`，行里写成 `formula.candidates[].x` 以外的绝对路径（含点且首段与前缀首段相同）时按绝对路径收。
  const head = prefix.split(".")[0].replace(/\[\]$/, "");
  if (name.includes(".") && name.split(".")[0].replace(/\[\]$/, "") === head) return name;
  return `${prefix}.${name}`;
}

function parentOf(path) {
  const at = path.lastIndexOf(".");
  return at < 0 ? "" : path.slice(0, at);
}

/** 文档 → { routes:[{ section, title, endpoints:[{method,path}], fields:[...], errors:[...] }], version } */
export function parseDocContract(docText) {
  const lines = docText.split("\n");
  const version = docText.match(/\|\s*文档版本\s*\|\s*(V[\d.]+)/)?.[1];
  const sections = [];
  let current;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const heading = line.match(/^###\s+(\S+)\s+(.*)$/);
    if (heading) {
      current = { section: heading[1], title: heading[2].trim(), startLine: index + 1, lines: [] };
      sections.push(current);
      continue;
    }
    if (/^##\s/.test(line)) { current = undefined; continue; }
    if (current) current.lines.push({ text: line, lineNo: index + 1 });
  }
  const routes = [];
  for (const section of sections) {
    const endpointText = [section.title, ...section.lines.filter((l) => /接口地址/.test(l.text)).map((l) => l.text)].join("\n");
    const endpoints = [...endpointText.matchAll(/`(GET|POST|PUT|DELETE)\s+(\/api\/[^`?\s]*)(?:\?[^`]*)?`/g)].map((m) => ({ method: m[1], path: m[2] }));
    if (endpoints.length === 0) continue;
    const route = { section: section.section, title: section.title, startLine: section.startLine, endpoints, fields: [], errors: [] };
    let inOutput = false;
    let inErrors = false;
    let prefix = "";
    let header;
    for (const { text, lineNo } of section.lines) {
      if (/^\*\*[^*]*出参/.test(text) || /^\*\*字段\*\*\s*$/.test(text)) { inOutput = true; inErrors = false; prefix = ""; header = undefined; }
      if (/^\*\*错误码\*\*/.test(text)) { inErrors = true; inOutput = false; header = undefined; continue; }
      if (/^\*\*(调用示例|响应示例)/.test(text)) { inErrors = false; header = undefined; continue; }
      if (inErrors && text.startsWith("|")) {
        const cells = splitRow(text);
        const status = cells[0]?.match(/^`?(\d{3})`?$/)?.[1];
        if (status) {
          const code = cells.slice(1).map((cell) => cell.match(/^`([a-z_]+)`$/)?.[1]).find(Boolean);
          const body = cells.slice(1).map((cell) => cell.match(/^`(\{.*\})`$/)?.[1]).find(Boolean);
          route.errors.push({ status: Number(status), code, body, line: lineNo, condition: cells.slice(1).join(" | ") });
        }
        continue;
      }
      if (!inOutput) continue;
      const bold = text.match(/^\*\*(.*?)\*\*(（[^）]*）)?\s*$/);
      if (bold) {
        const token = bold[1].match(/`([^`]+)`/)?.[1];
        if (token && isFieldPath(token)) prefix = token;
        else if (token && /^type=\w+$/.test(token)) prefix = "items[]";
        else prefix = "";
        header = undefined;
        continue;
      }
      const caption = text.match(/^`([^`]+)`\s+(\S.{0,30})$/);
      if (caption && isFieldPath(caption[1]) && !caption[2].includes("`")) { prefix = caption[1]; header = undefined; continue; }
      if (/^\|\s*字段/.test(text)) { header = splitRow(text); continue; }
      if (/^\|[-\s|]+\|?$/.test(text)) continue;
      if (!header || !text.startsWith("| `")) continue;
      const cells = splitRow(text);
      const names = [...cells[0].matchAll(/`([^`]+)`/g)].map((m) => m[1]).filter(isFieldPath);
      if (names.length === 0) continue;
      const typeIndex = header.findIndex((cell) => cell === "类型");
      let typeInfo = typeIndex > 0 ? parseTypeCell(cells[typeIndex]) : null;
      let typeCellIndex = typeInfo ? typeIndex : -1;
      if (!typeInfo) {
        for (let i = 1; i < cells.length; i += 1) {
          const parsed = parseTypeCell(cells[i]);
          if (parsed) { typeInfo = parsed; typeCellIndex = i; break; }
        }
      }
      const description = cells.slice(1).filter((_, i) => i + 1 !== typeCellIndex).join(" | ");
      const firstPath = joinPrefix(prefix, names[0]);
      const paths = names.map((name, i) => {
        if (i === 0) return firstPath;
        if (name.includes(".")) return joinPrefix(prefix, name);
        return parentOf(firstPath) ? `${parentOf(firstPath)}.${name}` : joinPrefix(prefix, name);
      });
      const typeParen = typeCellIndex > 0 ? cells[typeCellIndex].match(/（(.*`.*)）/)?.[1] : undefined;
      const lastCell = typeParen || cells[cells.length - 1];
      const objectLiteral = /`\{[^`]*\}`/.test(lastCell);
      const enumValues = (!typeInfo || typeInfo.types.has("string")) && !typeInfo?.types.has("object") && !typeInfo?.types.has("array") && !objectLiteral
        ? extractEnum(lastCell) : undefined;
      for (const path of paths) {
        route.fields.push({
          path,
          types: typeInfo ? [...typeInfo.types].sort() : objectLiteral ? ["object"] : fixedNull(lastCell) ? ["null"] : undefined,
          optional: Boolean(typeInfo?.optional) || CONDITIONAL_WORDS.test(description) || Boolean(typeInfo?.types.has("null")),
          enum: paths.length === 1 ? enumValues : undefined,
          line: lineNo,
        });
      }
    }
    routes.push(route);
  }
  return { version, routes };
}

/** §2 接口总表：序号、方法、路径。 */
export function parseRouteTable(docText) {
  const start = docText.indexOf("## 2. 接口总表");
  const end = docText.indexOf("\n## 3.", start);
  const table = docText.slice(start, end).split("\n").filter((line) => /^\|\s*\d+[a-z]?\s*\|/.test(line));
  return table.map((line) => {
    const cells = splitRow(line);
    return { no: cells[0], group: cells[1], name: cells[2], method: cells[3], path: cells[4].replace(/`/g, "") };
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const docPath = process.argv.slice(2).find((arg) => !arg.startsWith("--")) || DEFAULT_DOC;
  const text = readFileSync(docPath, "utf8");
  const contract = parseDocContract(text);
  const table = parseRouteTable(text);
  if (process.argv.includes("--json")) {
    console.log(JSON.stringify({ table, ...contract }, null, 2));
  } else {
    console.log(`文档 ${contract.version}：总表 ${table.length} 行，含接口定义的小节 ${contract.routes.length} 个`);
    for (const route of contract.routes) {
      const endpoints = route.endpoints.map((e) => `${e.method} ${e.path}`).join(" / ");
      console.log(`§${route.section} ${endpoints}：出参字段 ${route.fields.length}，枚举 ${route.fields.filter((f) => f.enum).length}，错误码 ${route.errors.length}`);
    }
  }
}
