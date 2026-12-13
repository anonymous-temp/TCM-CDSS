// G6 与模型无关的输出核验。只记录序号、阶段、类别，不落病历、句子或病例标识。
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { fsCache: process.env.JITI_FS_CACHE || true, alias: {
  "@": resolve("src"), "server-only": resolve("node_modules/next/dist/compiled/server-only/empty.js"),
} });
const { matchesPopulationScope } = jiti("../../src/lib/clinical-vocabulary-population.ts");
const { clinicalClausePolarity } = jiti("../../src/lib/clinical-polarity.ts");
const internal = /知识库|受治理|闭集|受控词表|\bKB\b|指纹绑定|(?:确定性|服务端)(?:闸门|校验|兜底|拦截)|工作证候|规则引擎|(?:输出|开方|诊断)合同|(?:模型|管线)(?:原稿|重抽|回退|降级)|病机节点编号|schema(?:校验|验证|约束)|CDSS_(?:STREAM|INTERNAL|DEGRADE)_|\bM0[1-5](?:\b|[阶段模块])|(?:trace|prompt|schema|pipeline|token)[_-](?:id|error|version|budget)\b/iu;

export function visible(text) {
  return typeof text !== "string" ? "" : text.split("<<<CDSS_STREAM_FINAL>>>").at(-1)
    .replace(/<!--\s*DIAGNOSIS_JSON_START\s*-->[\s\S]*?<!--\s*DIAGNOSIS_JSON_END\s*-->/g, "")
    .replace(/<!--[\s\S]*?-->/g, "").trim();
}

export const internalWording = text => internal.test(visible(text));

// 命中包括药品说明书、鉴别诊断、家属叙述中的词，需要人工区分，绝不据此删除提醒。
export function populationAlerts(patient, text) {
  const age = Number(patient?.age);
  const out = [];
  if (patient?.sex === "男" && matchesPopulationScope(text, "reproductive_label")) out.push("reproductive");
  if (Number.isFinite(age) && age >= 18 && matchesPopulationScope(text, "pediatric")) out.push("pediatric");
  if (age > 0 && age < 18 && matchesPopulationScope(text, "geriatric")) out.push("geriatric");
  return out;
}

// 仅给出同一行中命中词的来源线索。可能有多个来源，仍交人工核对，不能消掉真实的病例提示。
function origins(patient, dx, text, kind) {
  let other = text;
  const tags = new Set();
  const rows = Array.isArray(dx?.formula?.patentAndWestern) ? dx.formula.patentAndWestern : [];
  for (const row of rows) {
    const note = row?.riskNote;
    if (typeof note === "string" && note && other.includes(note) && populationAlerts(patient, note).includes(kind)) {
      tags.add("riskNote");
      other = other.replaceAll(note, "");
    }
  }
  other = other.replace(/《[^《》\n]+》/gu, title => {
    if (populationAlerts(patient, title).includes(kind)) tags.add("title");
    return "";
  });
  if (populationAlerts(patient, other).includes(kind)) tags.add("body");
  return [...tags].sort();
}

// 限定于独立、直接陈述的短症状，比较主诉、现病史与本次诊断依据。禁止用整段子串推断阴阳性。
// 相反时态和主语、多个事实、限定词、追问更新不直接判错。结果只作复核线索。
function directFacts(text) {
  const facts = new Map();
  for (const raw of text.split(/[，。；！？,;\n]/u)) {
    const clause = raw.trim().replace(/^(患者自诉|患者|本例|自诉)/u, "");
    const term = clause.match(/^(?:有|伴有?|出现|否认|未见|无|未出现)?(胸痛|腹痛|发热|咳嗽|头痛|呕血|黑便|心悸|气短|恶心|呕吐|腹泻|口干|胸闷|咯血|晕厥|头晕|乏力)(?:阴性|未见|[（(]-[)）])?$/u)?.[1];
    if (!term) continue;
    const polarity = clinicalClausePolarity(clause);
    if (!facts.has(term)) facts.set(term, new Set());
    facts.get(term).add(polarity);
  }
  return facts;
}

export function oppositeAssertion(record, delivered) {
  const source = directFacts(record);
  for (const [term, claims] of directFacts(delivered)) {
    const known = source.get(term);
    if (known?.size !== 1) continue;
    if ((known.has("affirmed") && claims.has("negative")) || (known.has("negative") && claims.has("affirmed"))) return true;
  }
  return false;
}

export function examine(row) {
  const source = [row.input?.chiefComplaint, row.input?.symptoms?.现病史, row.input?.symptoms?.presentHistory]
    .filter(v => typeof v === "string").join("\n");
  const alerts = [], missing = [];
  if (!source.trim()) missing.push("history");
  if (!row.input?.patient?.sex || !(Number(row.input.patient.age) >= 0) || !String(row.input.patient.age ?? "").trim()) missing.push("population");
  for (const stage of ["diagnose", "prescribe", "assess"]) {
    const response = row[stage];
    const text = visible(response?.content);
    if (!text || response?.status !== 200 || response.ended !== true || response.errors?.length) missing.push(stage);
    if (internalWording(text)) alerts.push([stage, "I24", "internal"]);
    for (const kind of populationAlerts(row.input?.patient, text)) {
      alerts.push([stage, "I23", kind, origins(row.input.patient, response.structured, text, kind)]);
    }
    const meds = response?.structured?.formula?.patentAndWestern;
    if (Array.isArray(meds)) {
      for (const field of ["usageBoundary", "riskNote", "relationship"]) {
        if (meds.some(med => internalWording(med?.[field]))) alerts.push([stage, "I24", field]);
      }
    }
    if (stage === "diagnose") {
      const dx = response?.structured;
      const supporting = dx?.westernDiagnosis?.primary?.supportingFacts;
      const evidence = [dx?.overview?.tcmDiagnosticRationale, dx?.overview?.tcmDiseaseRationale,
        ...(Array.isArray(supporting) ? supporting : []),
        dx?.westernDiagnosis?.primary?.basis, dx?.pathogenesis?.summary].filter(x => typeof x === "string" && x.trim());
      if (!evidence.length) missing.push("evidence");
      if (oppositeAssertion(source, evidence.join("\n"))) alerts.push([stage, "I22", "opposite"]);
    }
  }
  return { alerts, missing };
}

// 对留存结果重投影，不能据此宣称重新生成或完整复现原请求的追问上下文。
export function projectionAudit(row) {
  const { normalizeCaseStateInput } = jiti("../../src/lib/diagnosis-types.ts");
  const { clinicalGroundingText } = jiti("../../src/lib/diagnosis-safety.ts");
  const { projectDeliveredReasoning } = jiti("../../src/lib/delivered-surface.ts");
  const caseState = normalizeCaseStateInput(structuredClone(row.input));
  const recordText = clinicalGroundingText(caseState);
  const dx = row.diagnose?.structured;
  const result = { stages: 0, before: 0, after: 0, changed: [], missing: [], lost: 0 };
  for (const stage of ["diagnose","prescribe"]) {
    const prior = row[stage]?.structured;
    if (!prior?.overview || prior.stage !== stage || prior.schemaVersion !== "tcm-cdss-reasoning-v2") {
      result.missing.push(stage);
      continue;
    }
    const options = { caseState, recordText, signedDiagnose:stage === "prescribe" ? dx : undefined };
    const once = projectDeliveredReasoning(structuredClone(prior), options);
    const twice = projectDeliveredReasoning(structuredClone(once), options);
    result.stages++;
    if (JSON.stringify(once) !== JSON.stringify(twice)) result.changed.push(stage);
    if (stage !== "prescribe") continue;
    const meds = prior.formula?.patentAndWestern || [];
    const next = once.formula?.patentAndWestern || [];
    result.before = meds.filter(m => internalWording(m.usageBoundary)).length;
    result.after = next.filter(m => internalWording(m.usageBoundary)).length;
    // 对有问题的行逐一匹配，删掉问题行不能证明修复。
    const unmatched = [...next];
    for (const med of meds.filter(m => internalWording(m.usageBoundary))) {
      const i = unmatched.findIndex(other => other.name === med.name && other.type === med.type &&
        other.singleDose === med.singleDose && other.frequency === med.frequency && other.route === med.route);
      if (i < 0) result.lost++;
      else unmatched.splice(i, 1);
    }
  }
  return result;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , root, ...args] = process.argv;
  const files = readdirSync(root).filter(name => name.endsWith(".r1.json")).sort();
  const report = { cases: files.length, alerts: [], missing: [], coverage: "partial" };
  if (args.includes("--projection")) {
    process.env.CDSS_PIPELINE = "v2";
    report.projection = { stages:0, before:0, after:0, lost:0, changed:[] };
  }
  for (const [i, file] of files.entries()) {
    const row = JSON.parse(readFileSync(join(root, file), "utf8"));
    if (row.key + ".r1.json" !== file) throw new Error("case key does not match file at index " + i);
    const result = examine(row);
    if (report.projection) {
      const audit = projectionAudit(row);
      for (const key of ["stages","before","after","lost"]) report.projection[key] += audit[key];
      for (const stage of audit.changed) report.projection.changed.push([i + 1, stage]);
      for (const stage of audit.missing) report.missing.push([i + 1, "projection." + stage]);
    }
    for (const entry of result.alerts) report.alerts.push([i + 1, ...entry]);
    for (const entry of result.missing) report.missing.push([i + 1, entry]);
  }
  if (args.includes("--json")) writeFileSync(args[args.indexOf("--json") + 1], JSON.stringify(report) + "\n", { mode: 0o600 });
  console.log(JSON.stringify({ cases: report.cases, alerts: report.alerts.length, missing: report.missing.length }));
  const p = report.projection;
  if (args.includes("--strict") && (!files.length || report.alerts.length || report.missing.length ||
      (p && (p.after || p.lost || p.changed.length || p.stages !== 2 * files.length)))) process.exitCode = 1;
}
