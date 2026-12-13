// G1 接口契约：响应形状的公共工具（只看路径、类型与封闭取值，不看临床内容）。
//
// 路径写法与接口文档一致：对象用「.」，数组元素用「[]」，例如 formula.candidates[].herbs[].name。

export function typeOfValue(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value; // string / number / boolean / object / undefined
}

/**
 * 值 → { types: Map<path, Set<type>>, emptyArrays: Set<path> }。
 * 根对象的路径为 ""；数组元素的路径为「父路径[]」。
 */
export function shapeOf(root) {
  const types = new Map();
  const emptyArrays = new Set();
  const add = (path, type) => {
    if (!types.has(path)) types.set(path, new Set());
    types.get(path).add(type);
  };
  const walk = (value, path) => {
    const type = typeOfValue(value);
    if (type === "undefined") return;
    add(path, type);
    if (type === "array") {
      if (value.length === 0) emptyArrays.add(path);
      for (const element of value) walk(element, `${path}[]`);
    } else if (type === "object") {
      for (const [key, child] of Object.entries(value)) walk(child, path ? `${path}.${key}` : key);
    }
  };
  walk(root, "");
  return { types, emptyArrays };
}

/** 多份样本合成一份形状。 */
export function mergeShapes(shapes) {
  const types = new Map();
  const emptyArrays = new Set();
  for (const shape of shapes) {
    for (const [path, set] of shape.types) {
      if (!types.has(path)) types.set(path, new Set());
      for (const type of set) types.get(path).add(type);
    }
    for (const path of shape.emptyArrays) emptyArrays.add(path);
  }
  return { types, emptyArrays };
}

/** 形状 → 可存进 JSON 的有序对象：{ path: "type|type" }。 */
export function serializeShape(shape) {
  const out = {};
  for (const path of [...shape.types.keys()].sort()) out[path || "<root>"] = [...shape.types.get(path)].sort().join("|");
  return out;
}

export function deserializeShape(serialized) {
  const types = new Map();
  for (const [path, joined] of Object.entries(serialized || {})) types.set(path === "<root>" ? "" : path, new Set(joined.split("|")));
  return { types, emptyArrays: new Set() };
}

/** 按文档路径取全部值：`a[].b` 展开数组每个元素。 */
export function valuesAt(root, path) {
  let nodes = [root];
  if (!path) return nodes;
  for (const raw of path.split(".")) {
    const isArray = raw.endsWith("[]");
    const key = isArray ? raw.slice(0, -2) : raw;
    const next = [];
    for (const node of nodes) {
      if (node === null || typeof node !== "object" || Array.isArray(node)) continue;
      if (!(key in node)) continue;
      const child = node[key];
      if (isArray) {
        if (Array.isArray(child)) next.push(...child);
      } else {
        next.push(child);
      }
    }
    nodes = next;
  }
  return nodes;
}

/** 文档路径上任一层数组为空（或缺失）时，该路径「无从观测」。 */
export function arrayAncestorsEmpty(root, path) {
  const parts = path.split(".");
  for (let i = 0; i < parts.length; i += 1) {
    if (!parts[i].endsWith("[]")) continue;
    const prefix = [...parts.slice(0, i), parts[i].slice(0, -2)].join(".");
    const arrays = valuesAt(root, prefix).filter(Array.isArray);
    if (arrays.length === 0 || arrays.every((array) => array.length === 0)) return true;
  }
  return false;
}

/** 枚举取值比较：文档写 `EVID-INST-*` 时按前缀通配。 */
export function enumAccepts(values, value) {
  return values.some((allowed) => (allowed.endsWith("*") ? String(value).startsWith(allowed.slice(0, -1)) : allowed === value));
}

/**
 * 两份形状比较（冻结口径）：
 *   removed   基线有、现在没有的路径（父数组现在为空时不算，记 unobserved）；
 *   changed   同一路径的类型集合不同（新类型出现即算；基线里有、现在没出现的类型不算——取值可能本次没走到）；
 *   added     现在有、基线没有的路径。
 */
export function diffShapes(baseline, current) {
  const removed = [];
  const unobserved = [];
  const changed = [];
  const added = [];
  for (const [path, baseTypes] of baseline.types) {
    const now = current.types.get(path);
    if (!now) {
      const ancestorEmpty = [...current.emptyArrays].some((arrayPath) => path.startsWith(`${arrayPath}[]`));
      const ancestorNull = [...current.types].some(([p, set]) => p && path.startsWith(`${p}.`) && !set.has("object") && !set.has("array"));
      (ancestorEmpty ? unobserved : ancestorNull ? changed : removed).push(ancestorNull ? { path, baseline: [...baseTypes].sort().join("|"), current: "<parent not object>" } : path);
      continue;
    }
    const extra = [...now].filter((type) => !baseTypes.has(type));
    if (extra.length > 0) changed.push({ path, baseline: [...baseTypes].sort().join("|"), current: [...now].sort().join("|") });
  }
  for (const path of current.types.keys()) if (!baseline.types.has(path)) added.push(path);
  return { removed: removed.sort(), unobserved: unobserved.sort(), changed, added: added.sort() };
}

function observedTypeAllowed(field, value) {
  const type = typeOfValue(value);
  if (!field.types) return true;
  if (field.types.includes(type)) return true;
  if (type === "null" && field.optional) return true;
  return false;
}

/** 文档字段表 × 一组观测值。返回 findings（字符串，稳定可比）与覆盖计数。 */
export function checkFieldsAgainstDoc(sectionId, fields, sources, { completeTop = false, extraTop = [] } = {}) {
  const findings = [];
  const coverage = { documented: fields.length, observed: 0, absentOptional: 0, unobserved: 0, enumChecked: 0 };
  for (const field of fields) {
    const values = sources.flatMap((source) => valuesAt(source, field.path)).filter((value) => value !== undefined);
    if (values.length === 0) {
      if (sources.every((source) => arrayAncestorsEmpty(source, field.path)) && field.path.includes("[]")) { coverage.unobserved += 1; continue; }
      // 父对象为 null 或不存在：本字段无从观测（父对象自己若是必有字段，会在它那一行报出）。
      const parent = field.path.split(".").slice(0, -1).join(".");
      if (parent && sources.every((source) => valuesAt(source, parent.replace(/\[\]$/, "")).every((value) => value === null || value === undefined))) { coverage.unobserved += 1; continue; }
      if (field.optional) { coverage.absentOptional += 1; continue; }
      findings.push(`B-missing §${sectionId} ${field.path}：文档列为必有，真实响应里取不到`);
      continue;
    }
    coverage.observed += 1;
    const badTypes = [...new Set(values.filter((value) => !observedTypeAllowed(field, value)).map(typeOfValue))];
    if (badTypes.length > 0) findings.push(`B-type §${sectionId} ${field.path}：文档 ${field.types.join("|")}，实际 ${badTypes.join("|")}`);
    if (field.enum) {
      coverage.enumChecked += 1;
      const outside = [...new Set(values.filter((value) => typeof value === "string" && !enumAccepts(field.enum, value)))];
      if (outside.length > 0) findings.push(`B-enum §${sectionId} ${field.path}：取值 ${outside.map((v) => JSON.stringify(v.slice(0, 24))).join("、")} 不在文档取值 ${field.enum.join("/")} 内`);
    }
  }
  if (completeTop) {
    const documentedTop = new Set([...fields.map((field) => field.path.split(".")[0].replace(/\[\]$/, "")), ...extraTop]);
    const observedTop = new Set(sources.flatMap((source) => (source && typeof source === "object" ? Object.keys(source) : [])));
    for (const key of [...observedTop].sort()) if (!documentedTop.has(key)) findings.push(`C-undocumented-top §${sectionId} ${key}：响应顶层有、出参表没列`);
  }
  // 已文档化对象下未登记的子键（只计入冻结清单，不单列成失败；新增的由冻结比较报出）。
  const documentedPaths = new Set(fields.map((field) => field.path));
  const documentedObjects = new Set(fields.map((field) => field.path.split(".").slice(0, -1).join(".")).filter(Boolean));
  const undocumentedNested = new Set();
  for (const source of sources) {
    const { types } = shapeOf(source);
    for (const path of types.keys()) {
      if (!path.includes(".")) continue;
      const parent = path.split(".").slice(0, -1).join(".");
      if (documentedObjects.has(parent) && !documentedPaths.has(path) && !documentedPaths.has(`${path}[]`)) undocumentedNested.add(path);
    }
  }
  return { findings, coverage, undocumentedNested: [...undocumentedNested].sort() };
}


/**
 * 按文档字段表合成一份「完全合规」的对象（正对照）：每个字段按文档类型给值，有取值集合的取第一个，
 * 「x[]」路径展开成只有一个元素的数组。值都是占位词，不含任何病历内容。
 */
export function synthesizeFromFields(fields) {
  const root = {};
  const sorted = [...fields].sort((a, b) => a.path.split(".").length - b.path.split(".").length);
  const childPrefixes = new Set(fields.flatMap((field) => {
    const parts = field.path.split(".");
    return parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join("."));
  }));
  const leafValue = (field) => {
    const type = (field.types || ["string"]).find((t) => t !== "null") || "null";
    if (field.enum) return field.enum[0].replace(/\*$/, "X");
    if (type === "string") return "合成占位";
    if (type === "number") return 1;
    if (type === "boolean") return true;
    if (type === "object") return {};
    if (type === "array") return [];
    return null;
  };
  for (const field of sorted) {
    const parts = field.path.split(".");
    let node = root;
    for (let i = 0; i < parts.length; i += 1) {
      const isArray = parts[i].endsWith("[]");
      const key = isArray ? parts[i].slice(0, -2) : parts[i];
      const last = i === parts.length - 1;
      const prefix = parts.slice(0, i + 1).join(".");
      const hasChildren = childPrefixes.has(prefix) || (!last && true);
      if (isArray) {
        if (!Array.isArray(node[key])) node[key] = [];
        if (last && !childPrefixes.has(prefix)) { if (node[key].length === 0) node[key].push(leafValue(field)); break; }
        if (node[key].length === 0 || typeof node[key][0] !== "object" || node[key][0] === null) node[key] = [{}];
        node = node[key][0];
        continue;
      }
      if (last) {
        if (childPrefixes.has(prefix) || childPrefixes.has(`${prefix}[]`)) {
          if (field.types?.includes("array") || childPrefixes.has(`${prefix}[]`)) { if (!Array.isArray(node[key])) node[key] = [{}]; }
          else if (typeof node[key] !== "object" || node[key] === null) node[key] = {};
        } else if (!(key in node)) node[key] = leafValue(field);
        break;
      }
      if (hasChildren && (typeof node[key] !== "object" || node[key] === null || Array.isArray(node[key]))) {
        if (Array.isArray(node[key]) && node[key].length) { node = node[key][0]; continue; }
        node[key] = {};
      }
      node = node[key];
    }
  }
  return root;
}
